param(
    [Parameter(Mandatory = $true)][string]$BuildTools,
    [Parameter(Mandatory = $true)][string]$AndroidJar,
    [string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen'),
    [string]$LanConfig = (Join-Path $env:LOCALAPPDATA 'LX04-Windows\status-screen\lan.json')
)

$ErrorActionPreference = 'Stop'

function Invoke-BuildTool {
    param([string]$Path, [string[]]$Arguments)
    & $Path @Arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "$Path exited with code $LASTEXITCODE" }
}

New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$output = (Resolve-Path -LiteralPath $OutputDirectory).Path
$work = Join-Path $output ([Guid]::NewGuid().ToString())
$classes = Join-Path $work 'classes'
$dex = Join-Path $work 'dex'
New-Item -ItemType Directory -Path $classes, $dex | Out-Null
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$keystore = Join-Path $output 'status-screen.jks'
$apk = Join-Path $output 'lx04-status-screen.apk'

$lanHost = ''
$lanToken = ''
if (Test-Path -LiteralPath $LanConfig) {
    $pairing = Get-Content -Raw -LiteralPath $LanConfig | ConvertFrom-Json
    $address = [Net.IPAddress]::Parse($pairing.host)
    if ($address.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork -or
        $pairing.token -cnotmatch '^[0-9a-f]{64}$') {
        throw 'Invalid LX04 LAN pairing configuration.'
    }
    $lanHost = $address.ToString()
    $lanToken = $pairing.token
}
$generated = Join-Path $work 'StatusLanConfig.java'
@"
package local.lx04.statusscreen;
final class StatusLanConfig {
    static final String HOST = "$lanHost";
    static final String TOKEN = "$lanToken";
}
"@ | Set-Content -LiteralPath $generated -Encoding ASCII

try {
    Invoke-BuildTool (Get-Command javac).Source (@(
        '--release', '8', '-encoding', 'UTF-8', '-classpath', $AndroidJar, '-d', $classes, $generated
    ) + @(Get-ChildItem (Join-Path $PSScriptRoot 'src') -Filter '*.java' | ForEach-Object FullName))
} finally {
    Remove-Item -LiteralPath $generated
}
Invoke-BuildTool (Join-Path $BuildTools 'd8.bat') (@(
    '--min-api', '26', '--lib', $AndroidJar, '--output', $dex
) + @(Get-ChildItem $classes -Filter '*.class' -Recurse | ForEach-Object FullName))
Invoke-BuildTool (Join-Path $BuildTools 'aapt.exe') @(
    'package', '-f', '-M', (Join-Path $PSScriptRoot 'AndroidManifest.xml'),
    '-S', (Join-Path $PSScriptRoot 'res'), '-I', $AndroidJar, '-F', $unsigned
)
Push-Location $dex
try { Invoke-BuildTool (Join-Path $BuildTools 'aapt.exe') @('add', $unsigned, 'classes.dex') }
finally { Pop-Location }
Invoke-BuildTool (Join-Path $BuildTools 'zipalign.exe') @('-f', '4', $unsigned, $aligned)
if (!(Test-Path -LiteralPath $keystore)) {
    Invoke-BuildTool (Get-Command keytool).Source @(
        '-genkeypair', '-keystore', $keystore, '-storepass', 'android', '-keypass', 'android',
        '-alias', 'lx04-status', '-dname', 'CN=LX04 Local Build', '-keyalg', 'RSA', '-validity', '10000'
    )
}
Invoke-BuildTool (Join-Path $BuildTools 'apksigner.bat') @(
    'sign', '--ks', $keystore, '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
    '--out', $apk, $aligned
)
Invoke-BuildTool (Join-Path $BuildTools 'apksigner.bat') @('verify', $apk)
Write-Output $apk
