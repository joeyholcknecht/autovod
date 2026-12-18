@echo off
setlocal
cd /d "%~dp0"
if exist "src-tauri\target\debug\autovod.exe" (
  start "" "src-tauri\target\debug\autovod.exe" %*
  exit /b
)
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
call npm.cmd run desktop
if errorlevel 1 pause
