@echo off
setlocal
cd /d "%~dp0"
echo This downloads FFmpeg and FFprobe from gyan.dev and verifies the archive.
echo Your footage and saved reviews are not changed.
powershell.exe -NoProfile -File "%~dp0Setup.ps1"
if errorlevel 1 (
  echo Setup failed. Check your connection and PowerShell policy.
  pause
  exit /b 1
)
start "" "%~dp0autovod.exe"
