param([ValidateSet('Protect', 'Unprotect')][string]$Mode)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$data = $reader.ReadToEnd()
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Mode -eq 'Protect') {
    $bytes = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($data), $null, $scope)
    [Console]::Write([Convert]::ToBase64String($bytes))
} else {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($data), $null, $scope)
    $output = [Console]::OpenStandardOutput()
    $output.Write($bytes, 0, $bytes.Length)
}
