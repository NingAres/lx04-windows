"""Check extracted LX04 scatter packages offline. This program cannot flash a device."""

import argparse
import hashlib
import re
import struct
from pathlib import Path


FIELD = re.compile(r"^\s*(?:-\s*)?([a-zA-Z_][\w-]*)\s*:\s*(.*?)\s*$")
SPARSE_MAGIC = 0xED26FF3A


def scatter_file(path):
    if path.is_file():
        return path.resolve()
    choices = sorted(p for p in path.rglob("*scatter*.txt") if p.is_file())
    if len(choices) != 1:
        raise ValueError(f"{path}：找到 {len(choices)} 个 scatter 清单，请指定其中一个实际文件。")
    return choices[0].resolve()


def parse_scatter(path):
    raw = path.read_bytes()
    try:
        lines = raw.decode("utf-8-sig").splitlines()
    except UnicodeError:
        lines = raw.decode("gb18030").splitlines()
    platform = None
    current = None
    partitions = []
    for line in lines:
        match = FIELD.match(line)
        if not match:
            continue
        field, value = match.groups()
        value = value.strip().strip("'\u0022")
        if field == "platform" and current is None:
            platform = value
        elif field == "partition_index":
            current = {"partition_index": value}
            partitions.append(current)
        elif current is not None:
            current[field] = value
    if not platform or not partitions:
        raise ValueError(f"{path}：缺少平台或分区字段。")
    if platform.casefold() != "mt8167":
        raise ValueError(f"{path}：平台是 {platform}，预期为 LX04 的 MT8167。")
    return partitions


def image_size_and_hash(path):
    digest = hashlib.sha256()
    length = 0
    with path.open("rb") as file:
        head = file.read(28)
        digest.update(head)
        length += len(head)
        while chunk := file.read(1024 * 1024):
            digest.update(chunk)
            length += len(chunk)
    size = length
    if head[:4] == struct.pack("<I", SPARSE_MAGIC):
        if len(head) != 28:
            raise ValueError("Android 稀疏镜像头不完整。")
        _, major, _, header, chunk_header, block, blocks, chunks, _ = struct.unpack("<I4H4I", head)
        if (major != 1 or header < 28 or chunk_header < 12 or block == 0 or
                blocks == 0 or header + chunks * chunk_header > length):
            raise ValueError("Android 稀疏镜像头无效。")
        size = block * blocks
    return size, digest.hexdigest()


def inspect(label, root):
    scatter = scatter_file(root)
    package = scatter.parent
    partitions = parse_scatter(scatter)
    print(f"{label} | {scatter}")
    layout = {}
    errors = []
    count = 0
    for partition in partitions:
        name = partition.get("partition_name") or partition["partition_index"]
        if name in layout:
            errors.append(f"{name}：清单中重复。")
        try:
            capacity = int(partition["partition_size"], 0)
            start = int(partition["linear_start_addr"], 0)
            if capacity < 0 or start < 0:
                raise ValueError("分区地址或容量无效。")
            layout[name] = (partition.get("region"), start, capacity)
            allowed = partition.get("is_download", "").casefold()
            if allowed == "false":
                continue
            if allowed != "true":
                raise ValueError("缺少有效的 is_download 标记。")
            filename = partition.get("file_name", "")
            if not filename or filename.casefold() == "none":
                raise ValueError("要写入的分区没有指定镜像。")
            image = (package / filename).resolve()
            if not image.is_relative_to(package):
                raise ValueError("镜像路径指向包目录之外。")
            image_size, sha256 = image_size_and_hash(image)
            if image_size == 0 or image_size > capacity:
                raise ValueError(f"镜像大小 {image_size} 字节超出有效范围（分区 {capacity} 字节）。")
            count += 1
            print(f"  {name}: {image_size} bytes, SHA-256 {sha256}")
        except (OSError, KeyError, ValueError) as exc:
            errors.append(f"{name}：{exc}")
    if not count:
        errors.append("没有成功核对的镜像。")
    for error in errors:
        print(f"  未通过 | {error}")
    return layout, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True, type=Path, help="改版包目录或 scatter 文件")
    parser.add_argument("--recovery", required=True, type=Path, help="恢复包目录或 scatter 文件")
    args = parser.parse_args()
    try:
        target, bad_target = inspect("改版包", args.target)
        recovery, bad_recovery = inspect("恢复包", args.recovery)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"检查失败：{exc}\n")
    different = sorted(name for name in target.keys() | recovery.keys() if target.get(name) != recovery.get(name))
    if different:
        print("两包分区布局不一致，需核对：" + "、".join(different))
    if bad_target or bad_recovery or different:
        return 1
    print("本地文件和清单通过基础检查。结果不能验证来源、本机兼容性或恢复能力。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
