param([Parameter(Mandatory=$true)][string]$File)
$ErrorActionPreference = 'Stop'
$thumb = $env:AUTOVOD_SIGN_CERT
if ($thumb -notmatch '^[a-fA-F0-9]{40}$') { throw 'Invalid certificate thumbprint.' }
if ($env:AUTOVOD_TIMESTAMP_URL -notmatch '^https://[^\s]+$') { throw 'Supply an HTTPS timestamp service.' }
$cert=Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Thumbprint -eq $thumb -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) }
if (!$cert) { throw 'No current code-signing certificate with a private key.' }
& signtool.exe sign /sha1 $thumb /fd SHA256 /tr $env:AUTOVOD_TIMESTAMP_URL /td SHA256 $File
if ($LASTEXITCODE) { throw 'Signing failed.' }
& signtool.exe verify /pa $File
if ($LASTEXITCODE) { throw 'Signature verification failed.' }
