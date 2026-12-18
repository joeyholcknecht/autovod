$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$version = (Get-Content "$root/package.json" -Raw | ConvertFrom-Json).version
$media = Get-Content "$PSScriptRoot/windows-media.json" -Raw | ConvertFrom-Json
$zip = "$root/release/autovod-$version-windows-x64.zip"
if ((Get-FileHash $zip).Hash -ne ((Get-Content "$zip.sha256") -split ' ')[0]) { throw 'Rebuild the portable ZIP first.' }
$stage = "$root/release/installer-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory $stage | Out-Null
tar.exe -xf $zip -C $stage
if ($LASTEXITCODE) { throw 'Could not unpack portable ZIP.' }
$compiler = (Get-ChildItem "$env:LOCALAPPDATA\tauri\NSIS-*\makensis.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
if (!$compiler) { $compiler = (Get-Command makensis.exe).Source }
& $compiler /V2 "/DFFMPEG_HASH=$($media.ffmpeg)" "/DFFPROBE_HASH=$($media.ffprobe)" "/DVERSION=$version" "/DSTAGE=$stage" "/DMEDIA_URL=$($media.url)" "/DMEDIA_FOLDER=$($media.folder)" "/DMEDIA_HASH=$($media.sha256)" "$PSScriptRoot\windows-installer.nsi"
if ($LASTEXITCODE) { throw 'Installer build failed.' }
$file = 'autovod-setup-x64.exe'
$hash = (Get-FileHash "$root/release/$file").Hash.ToLowerInvariant()
"$hash  $file" | Set-Content "$root/release/$file.sha256" -Encoding ascii
