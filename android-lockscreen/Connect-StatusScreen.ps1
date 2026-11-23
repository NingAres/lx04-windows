param(
    [string]$Adb = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\platform-tools\adb.exe'),
    [string]$Apk = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen\lx04-status-screen.apk'),
    [switch]$Reconnect,
    [switch]$Watch,
    [switch]$StartWatch
)

$ErrorActionPreference = 'Stop'
$service = 'local.lx04.statusscreen/.LauncherLockService'
$activity = 'local.lx04.statusscreen/.StatusActivity'
$enabledMarker = Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen\enabled'
$circleMarker = Join-Path (Split-Path -Parent $enabledMarker) 'circle-key-enabled'

function Invoke-LxAdb {
    & $Adb -d @args
    if ($LASTEXITCODE -ne 0) { throw "ADB failed with code $LASTEXITCODE" }
}

function Start-UsbWatch {
    Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"",
        '-Adb', "`"$Adb`"", '-Watch'
    )
}

function Enable-LockListener {
    param([string]$Current, [switch]$Rebind)
    $enabled = @($Current.Trim() -split ':' | Where-Object { $_ -and $_ -ne 'null' })
    $other = @($enabled | Where-Object { $_ -ne $service })
    if ($Rebind -and $enabled -contains $service) {
        if ($other.Count) {
            Invoke-LxAdb shell settings put secure enabled_accessibility_services ($other -join ':')
        } else {
            Invoke-LxAdb shell settings delete secure enabled_accessibility_services
        }
    }
    Invoke-LxAdb shell settings put secure enabled_accessibility_services (($other + $service) -join ':')
    Invoke-LxAdb shell settings put secure accessibility_enabled 1
}

if ($StartWatch) {
    Start-UsbWatch
    return
}

if ($Watch) {
    if (!(Test-Path -LiteralPath $Adb)) { return }
    $ErrorActionPreference = 'Continue'
    $mutex = [Threading.Mutex]::new($false, 'Local\LX04StatusScreenUsb')
    try {
        if (!$mutex.WaitOne(0)) { return }
        while ($true) {
            $routes = & $Adb -d reverse --list 2>$null
            if ($LASTEXITCODE -eq 0) {
                $device = & $Adb -d shell getprop ro.product.device 2>$null
                if ($device -eq 'mi_lx04' -and (Test-Path -LiteralPath $enabledMarker)) {
                    $installed = & $Adb -d shell pm path local.lx04.statusscreen 2>$null
                    if ($installed -like 'package:*') {
                        & $Adb -d shell 'if [ -x /data/local/tmp/lx04-night.sh ] && ! pgrep -f ''^/system/bin/sh /data/local/tmp/lx04-night[.]sh$'' >/dev/null; then nohup /data/local/tmp/lx04-night.sh </dev/null >/data/local/tmp/lx04-night.log 2>&1 & fi' 2>$null
                        if (Test-Path -LiteralPath $circleMarker) {
                            & $Adb -d shell 'if [ -x /data/local/tmp/lx04-circle-key ] && ! pidof lx04-circle-key >/dev/null; then nohup /data/local/tmp/lx04-circle-key </dev/null >/data/local/tmp/lx04-circle-key.log 2>&1 & fi' 2>$null
                        }
                        if (($routes -join "`n") -notmatch 'tcp:8477\s+tcp:8477') {
                            & $Adb -d reverse tcp:8477 tcp:8477 2>$null
                        }
                        $runtime = & $Adb -d shell dumpsys activity services local.lx04.statusscreen 2>$null
                        if ($LASTEXITCODE -eq 0 -and ($runtime -join "`n") -notmatch 'ServiceRecord\{[^}]*LauncherLockService') {
                            try {
                                $power = Invoke-LxAdb shell 'timeout 4 dumpsys power | grep "mWakefulness="'
                                if ($power -match 'mWakefulness=Awake') {
                                    $current = (Invoke-LxAdb shell settings get secure enabled_accessibility_services) -join ''
                                    Invoke-LxAdb shell am start -n $activity
                                    Enable-LockListener -Current $current -Rebind
                                }
                            } catch {
                                # USB can drop while the listener is being restored.
                            }
                        }
                    }
                }
            }
            Start-Sleep -Seconds 3
        }
    } finally {
        $mutex.Dispose()
    }
}

$model = (Invoke-LxAdb shell getprop ro.product.device).Trim()
if ($model -ne 'mi_lx04') { throw "Expected a USB-connected LX04, found $model" }

if (!$Reconnect) {
    Invoke-LxAdb install -r $Apk
    Invoke-LxAdb push (Join-Path $PSScriptRoot 'native\lx04-night.sh') /data/local/tmp/lx04-night.new
    Invoke-LxAdb shell 'chmod 755 /data/local/tmp/lx04-night.new && mv /data/local/tmp/lx04-night.new /data/local/tmp/lx04-night.sh'
    Invoke-LxAdb shell 'pkill -f ''^/system/bin/sh /data/local/tmp/lx04-night[.]sh$'' || true'
}
Invoke-LxAdb reverse tcp:8477 tcp:8477
if (!$Reconnect) {
    $current = (Invoke-LxAdb shell settings get secure enabled_accessibility_services).Trim()
    Invoke-LxAdb shell cmd package set-home-activity local.lx04.statusscreen/.HomeSwitchActivity
    Invoke-LxAdb shell am start -n $activity
    Enable-LockListener -Current $current -Rebind
    New-Item -ItemType Directory -Path (Split-Path -Parent $enabledMarker) -Force | Out-Null
    New-Item -ItemType File -Path $enabledMarker -Force | Out-Null
    Start-UsbWatch
}
