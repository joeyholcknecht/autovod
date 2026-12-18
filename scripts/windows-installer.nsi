Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Var Updating
Name "autovod"
VIProductVersion "${VERSION}.0"
VIFileVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "autovod"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "FileDescription" "autovod Windows installer"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright (c) 2026 Joey Holcknecht"
OutFile "..\release\autovod-setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\autovod"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\autovod"
!define MUI_ICON "..\src-tauri\icons\icon.ico"
!define MUI_WELCOMEPAGE_TEXT "Install autovod for your Windows account. Close any running copies first.$\r$\n$\r$\nSetup downloads about 120 MB of media tools from gyan.dev and verifies the download. Keep your internet connection active. The app checks GitHub for updates on launch and every six hours. Turn off checks in Updates.$\r$\n$\r$\nMicrosoft Edge WebView2 is required to run autovod."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\autovod.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  IfErrors +2
    StrCpy $Updating "1"
FunctionEnd

Function .onInstSuccess
  StrCmp $Updating "1" 0 done
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\autovod.exe"'
  done:
FunctionEnd

Section
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "This installer requires Windows x64." /SD IDOK
    Abort
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  ${DisableX64FSRedirection}
  StrCpy $4 "download"
  IfFileExists "$INSTDIR\bin\FFmpeg-LICENSE.txt" 0 download
  SetOutPath "$INSTDIR\bin"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "function hash($$file) { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::OpenRead($$file))).Replace($\'-$\',$\'$\') }; if ((hash $\'ffmpeg.exe$\') -ne $\'${FFMPEG_HASH}$\' -or (hash $\'ffprobe.exe$\') -ne $\'${FFPROBE_HASH}$\') { exit 1 }"'
  Pop $0
  StrCmp $0 "0" 0 download
  StrCpy $4 "reuse"
  Goto app
  download:
  SetOutPath "$PLUGINSDIR"
  StrCpy $2 11
  DetailPrint "Downloading FFmpeg and FFprobe (about 120 MB)..."
  nsExec::ExecToLog '"$SYSDIR\curl.exe" -q -fsSL --retry 2 --max-time 600 -o media.zip "${MEDIA_URL}"'
  Pop $0
  StrCmp $0 "0" +2
    Goto failed
  StrCpy $2 12
  DetailPrint "Verifying SHA-256..."
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "if ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::OpenRead($\'media.zip$\'))).Replace($\'-$\',$\'$\') -ne $\'${MEDIA_HASH}$\') { exit 1 }"'
  Pop $0
  StrCmp $0 "0" +2
    Goto failed
  StrCpy $2 13
  DetailPrint "Extracting media tools..."
  nsExec::ExecToLog '"$SYSDIR\tar.exe" -xf media.zip "${MEDIA_FOLDER}/bin/ffmpeg.exe" "${MEDIA_FOLDER}/bin/ffprobe.exe" "${MEDIA_FOLDER}/LICENSE"'
  Pop $0
  StrCmp $0 "0" +2
    Goto failed
  app:
  ${EnableX64FSRedirection}
  SetOutPath "$INSTDIR"
  File "${STAGE}\autovod.exe"
  File "${STAGE}\LICENSE"
  File "${STAGE}\SIGNING.md"
  File "${STAGE}\NOTICES.txt"
  File "${STAGE}\THIRD_PARTY.md"
  File "${STAGE}\GUIDE.md"
  SetOutPath "$INSTDIR\downloader"
  File "${STAGE}\downloader\Update.ps1"
  File "${STAGE}\downloader\README.md"
  StrCmp $4 "reuse" register
  CreateDirectory "$INSTDIR\bin"
  ClearErrors
  CopyFiles /SILENT "$PLUGINSDIR\${MEDIA_FOLDER}\bin\ffmpeg.exe" "$INSTDIR\bin"
  CopyFiles /SILENT "$PLUGINSDIR\${MEDIA_FOLDER}\bin\ffprobe.exe" "$INSTDIR\bin"
  CopyFiles /SILENT "$PLUGINSDIR\${MEDIA_FOLDER}\LICENSE" "$INSTDIR\bin\FFmpeg-LICENSE.txt"
  IfErrors failed
  SetOutPath "$INSTDIR"
  register:
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\autovod.lnk" "$INSTDIR\autovod.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "autovod"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\autovod.exe"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  Goto done
  failed:
    StrCmp $Updating "1" 0 +2
      MessageBox MB_ICONSTOP|MB_OK "autovod could not update its media tools. Check your internet connection and reopen autovod to retry."
    MessageBox MB_ICONSTOP|MB_OK "Media setup failed. Close autovod, check your connection and available disk space, then retry setup." /SD IDOK
    SetErrorLevel $2
    Abort
  done:
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\autovod.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\SIGNING.md"
  Delete "$INSTDIR\NOTICES.txt"
  Delete "$INSTDIR\THIRD_PARTY.md"
  Delete "$INSTDIR\GUIDE.md"
  Delete "$INSTDIR\downloader\Update.ps1"
  Delete "$INSTDIR\downloader\README.md"
  Delete "$INSTDIR\bin\ffmpeg.exe"
  Delete "$INSTDIR\bin\ffprobe.exe"
  Delete "$INSTDIR\bin\FFmpeg-LICENSE.txt"
  RMDir "$INSTDIR\bin"
  RMDir "$INSTDIR\downloader"
  Delete "$SMPROGRAMS\autovod.lnk"
  DeleteRegKey HKCU "${KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
