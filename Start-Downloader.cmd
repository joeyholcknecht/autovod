@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1 || goto missing
if not exist "downloader\VOD-Downloader.exe" goto missing
if not exist "downloader\bin\yt-dlp.exe" goto missing
if not exist "src-tauri\bin\ffprobe.exe" goto missing
if not exist "src-tauri\bin\ffmpeg.exe" goto missing
start "" "downloader\VOD-Downloader.exe"
exit /b
:missing
echo A downloader dependency is missing. See downloader\README.md for setup.
pause
