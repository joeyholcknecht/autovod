param([switch]$ForInstalledApp)
$ErrorActionPreference='Stop'
$release=Invoke-RestMethod https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest
$asset=$release.assets | Where-Object name -eq 'yt-dlp.exe'
if ($asset.digest -notmatch '^sha256:[a-f0-9]{64}$') {throw 'Missing release checksum'}
$dir=if ($ForInstalledApp) { Join-Path $env:LOCALAPPDATA 'app.autovod.desktop\downloader\bin' } else { Join-Path $PSScriptRoot 'bin' }
New-Item -ItemType Directory -Force $dir | Out-Null
$tmp=Join-Path $dir 'yt-dlp.partial'
curl.exe -q -fLsS --retry 3 $asset.browser_download_url -o $tmp
if ($LASTEXITCODE -ne 0 -or "sha256:$((Get-FileHash $tmp).Hash)" -ne $asset.digest) {throw 'yt-dlp download or verification failed'}
Move-Item -LiteralPath $tmp -Destination (Join-Path $dir 'yt-dlp.exe') -Force
& (Join-Path $dir 'yt-dlp.exe') --version
