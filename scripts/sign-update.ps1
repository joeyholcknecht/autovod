# Run after the final installer (including any Windows publisher signature) is ready.
param([string]$KeyDirectory = "$env:LOCALAPPDATA\autovod-signing")
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$version = (Get-Content "$root/package.json" -Raw | ConvertFrom-Json).version
$file = 'autovod-setup-x64.exe'
$exe = "$root/release/$file"
if ((Get-Item $exe).VersionInfo.ProductVersion -ne $version) { throw 'Incorrect installer version.' }
$expected = (Get-Content "$root/src-tauri/tauri.windows.conf.json" -Raw | ConvertFrom-Json).plugins.updater.pubkey
if ((Get-Content "$KeyDirectory/updater.key.pub" -Raw).Trim() -cne $expected) { throw 'Unexpected update key.' }
$secret = Get-Content "$KeyDirectory/password.dpapi" -Raw | ForEach-Object { ConvertTo-SecureString $_.Trim() }
$previous = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
try {
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [pscredential]::new('signer',$secret).GetNetworkCredential().Password
    & "$root/node_modules/.bin/tauri.cmd" signer sign -f "$KeyDirectory/updater.key" --app-version $version $exe | Out-Null
    if ($LASTEXITCODE) { throw 'Updater signing failed.' }
} finally {
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $previous
}
$signature = (Get-Content "$exe.sig" -Raw).Trim()
$feed = @{
    version = $version
    pub_date = [datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    platforms = @{
        'windows-x86_64' = @{
            signature = $signature
            url = "https://github.com/joeyholcknecht/autovod/releases/download/v$version/$file"
        }
    }
}
[IO.File]::WriteAllText("$root/release/latest.json",($feed | ConvertTo-Json -Depth 6))
$hash = (Get-FileHash $exe).Hash.ToLowerInvariant()
"$hash  $file" | Set-Content "$exe.sha256" -Encoding ascii
