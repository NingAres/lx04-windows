#!/system/bin/sh
# Runs from a detached Android shell. The program file is root-readable only.

home=/data/local/tmp/lx04-ai
supervisor="$home/supervisor.pid"
child=
logger=

stop_child() {
    if [ -n "$child" ]; then
        kill "$child" 2>/dev/null
        wait "$child" 2>/dev/null
        child=
    fi
}

cleanup() {
    stop_child
    if [ -n "$logger" ]; then
        kill "$logger" 2>/dev/null
        wait "$logger" 2>/dev/null
    fi
    rm -f "$supervisor"
}

umask 077
trap 'exit 0' TERM INT
trap cleanup EXIT
printf '%s\n' "$$" > "$supervisor"
logcat -b main -v threadtime -f "$home/route.log" -r 32 -n 1 LX04AI:I '*:S' &
logger=$!

while [ -f "$home/enabled" ]; do
    launcher=$(pidof com.xiaomi.micolauncher)
    if [ -n "$launcher" ]; then
        "$home/frida-inject" -p "$launcher" -s "$home/program.js" </dev/null \
            > "$home/device-voice.log" 2>&1 &
        child=$!
        wait "$child"
        child=
    fi
    sleep 2
done
