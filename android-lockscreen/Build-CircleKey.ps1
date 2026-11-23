param(
    [Parameter(Mandatory = $true)][string]$Zig,
    [string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen')
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$output = Join-Path $OutputDirectory 'lx04-circle-key'
& $Zig cc -target arm-linux-musleabi -mcpu=cortex_a7 -static -Os -s -Wall -Wextra -Werror (
    Join-Path $PSScriptRoot 'native\circle-key.c'
) -o $output
if ($LASTEXITCODE -ne 0) { throw "Zig exited with code $LASTEXITCODE" }
Write-Output $output
