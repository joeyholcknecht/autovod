$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /win32icon:..\src-tauri\icons\icon.ico /out:VOD-Downloader.exe /reference:System.Web.Extensions.dll Window.cs
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
