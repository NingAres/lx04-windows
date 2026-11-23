param(
    [string]$Adb = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\platform-tools\adb.exe'),
    [string]$Binary = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen\lx04-circle-key'),
    [switch]$Disable
)

$ErrorActionPreference = 'Stop'
$folder = Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen'
$marker = Join-Path $folder 'circle-key-enabled'

function Invoke-LxAdb {
    & $Adb -d @args
    if ($LASTEXITCODE -ne 0) { throw "ADB failed with code $LASTEXITCODE" }
}

if ($Disable -and (Test-Path -LiteralPath $marker)) {
    Remove-Item -LiteralPath $marker
}
if ((Invoke-LxAdb shell getprop ro.product.device).Trim() -ne 'mi_lx04') {
    throw 'Expected a USB-connected LX04'
}
if ($Disable) {
    Invoke-LxAdb shell 'if pidof lx04-circle-key >/dev/null; then kill $(pidof lx04-circle-key); fi'
    return
}

$app = Invoke-LxAdb shell pm path local.lx04.statusscreen
if ($app -notlike 'package:*') { throw 'Install and configure LX04 Status Screen first' }

Invoke-LxAdb push $Binary /data/local/tmp/lx04-circle-key.new
Invoke-LxAdb shell 'chmod 755 /data/local/tmp/lx04-circle-key.new && mv /data/local/tmp/lx04-circle-key.new /data/local/tmp/lx04-circle-key'
Invoke-LxAdb shell 'if ! pidof lx04-circle-key >/dev/null; then nohup /data/local/tmp/lx04-circle-key </dev/null >/data/local/tmp/lx04-circle-key.log 2>&1 & fi'
Start-Sleep -Seconds 1
$log = Invoke-LxAdb shell cat /data/local/tmp/lx04-circle-key.log
if ($log -notcontains 'circle key relay ready') { throw "Circle key relay did not start: $log" }
New-Item -ItemType Directory -Path $folder -Force | Out-Null
New-Item -ItemType File -Path $marker -Force | Out-Null
& (Join-Path $PSScriptRoot 'Connect-StatusScreen.ps1') -Adb $Adb -StartWatch
