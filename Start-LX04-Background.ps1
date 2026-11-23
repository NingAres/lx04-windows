$ErrorActionPreference = 'Stop'
$dataDirectory = Join-Path $env:LOCALAPPDATA 'LX04-Windows'
New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null

if (Test-Path -LiteralPath (Join-Path $dataDirectory 'status-screen\enabled')) {
    & (Join-Path $PSScriptRoot 'android-lockscreen\Connect-StatusScreen.ps1') -StartWatch
}

try {
    $reply = Invoke-RestMethod 'http://127.0.0.1:8477/api/voice' -TimeoutSec 2
    if ($reply.settings_port) { return }
} catch {
    # The server has yet to start.
}

$python = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
$server = Join-Path $PSScriptRoot 'windows_host.py'
Start-Process $python -WindowStyle Hidden -WorkingDirectory $PSScriptRoot -ArgumentList "`"$server`"" `
    -RedirectStandardOutput (Join-Path $dataDirectory 'host-startup.log') `
    -RedirectStandardError (Join-Path $dataDirectory 'host-startup-error.log')
