; A fake "old OpenFilm" uninstaller, for the G-2 check on a machine where the
; real upstream app has never been installed (this one has not).
;
; One exe per key shape: the key electron-builder writes for the upstream app
; id (a bare GUID), a key named after the app id itself, and a key of any
; other name that still calls itself OpenFilm. The key it removes is given at
; compile time (FAKE_KEY), like a real uninstaller knows only its own.
;
; It behaves like electron-builder's own uninstaller:
;   - it removes its own uninstall entry and its start menu link
;   - it keeps the person's data when it is called with --updated (that is how
;     electron-builder keeps the app data on an upgrade), and takes the probe
;     file away otherwise
;
; The line it writes to the log is the evidence that the old uninstaller really
; ran, and with which flags.
;
; Built by qa\g2\verify-g2-legacy-cleanup.ps1 (makensis), not part of a build.

!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifndef FAKE_KEY
  !define FAKE_KEY "67b1dd8f-25d8-58aa-a577-930beb76b02a"
!endif
!ifndef FAKE_OUT
  !define FAKE_OUT "Uninstall OpenFilm.exe"
!endif

Name "OpenFilm Uninstaller"
OutFile "${FAKE_OUT}"
InstallDir "$TEMP\HHAIStudio-g2-fake-old"
RequestExecutionLevel user

Var updatedFlag
Var oldDir
Var probeFile
Var newline

Function .onInit
  StrCpy $newline "$\r$\n"
  StrCpy $R0 ""
  ${GetParameters} $R0
  ${GetOptions} $R0 "--updated" $R1
  ${If} ${Errors}
    StrCpy $updatedFlag "no"
  ${Else}
    StrCpy $updatedFlag "yes"
  ${EndIf}

  ReadRegStr $oldDir HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${FAKE_KEY}" "InstallLocation"
  ${If} $oldDir == ""
    StrCpy $oldDir "$INSTDIR"
  ${EndIf}
  StrCpy $probeFile "$APPDATA\OpenFilm\g2-data-probe.txt"

  FileOpen $R3 "$TEMP\HHAIStudio-g2-fake-uninstaller-${FAKE_KEY}.log" a
  FileWrite $R3 "the fake old uninstaller ran; key: ${FAKE_KEY} ; parameters: $R0 ; --updated: $updatedFlag ; old folder: $oldDir"
  FileWrite $R3 $newline
  FileClose $R3
FunctionEnd

Section
  ; the old app's data: electron-builder's uninstaller keeps it when it is
  ; called with --updated, and takes it away otherwise. The fake does the same,
  ; so the check can tell whether the new installer passed --updated.
  ${If} $updatedFlag == "no"
    Delete "$probeFile"
  ${EndIf}

  ; the old app's own shortcuts and its entry in Programs and Features
  Delete "$SMPROGRAMS\OpenFilm.lnk"
  Delete "$DESKTOP\OpenFilm.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${FAKE_KEY}"
  DeleteRegKey HKCU "Software\dev.openfilm.desktop"

  ; the old app's folder
  RMDir /r "$oldDir"
SectionEnd
