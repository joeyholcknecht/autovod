$ErrorActionPreference = 'Stop'
$spec = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'windows-media.json') -Raw | ConvertFrom-Json
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('autovod-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
    $zip = Join-Path $tmp 'media.zip'
    & curl.exe -q --fail --location --retry 3 --output $zip $spec.url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $spec.sha256) {
        throw 'Download failed or FFmpeg archive checksum mismatch.'
    }
    & tar.exe -xf $zip -C $tmp
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract FFmpeg.' }
    $base = Join-Path $tmp $spec.folder
    $bin = Join-Path $PSScriptRoot 'bin'
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    foreach ($file in 'ffmpeg.exe','ffprobe.exe') {
        Copy-Item -LiteralPath (Join-Path $base "bin\$file") -Destination $bin -Force
    }
    Copy-Item -LiteralPath (Join-Path $base LICENSE) -Destination (Join-Path $bin 'FFmpeg-LICENSE.txt') -Force
    Write-Host 'Media tools installed. Start autovod.exe directly next time.'
} finally {
    if ((Split-Path $tmp -Leaf) -match '^autovod-[0-9a-f]{32}$' -and
        [IO.Path]::GetFullPath((Split-Path $tmp -Parent)).TrimEnd('\') -eq [IO.Path]::GetTempPath().TrimEnd('\')) {
        Remove-Item -LiteralPath $tmp -Recurse -Force
    }
}
