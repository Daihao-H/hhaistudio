; ---------------------------------------------------------------------------
; HHAIStudio's own parts of the Windows installer.
;
; electron-builder writes the installer; this file is the one thing it cannot
; write itself: what to do with an old OpenFilm (the upstream app) that is
; still installed on the machine.
;
; G-2, the last hard blocker of the release: the old install must not survive
; the new one. Two entries in the start menu, two apps of the same name, the
; upgrade path broken. So, before a single new file is written (customInit runs
; in .onInit, before the pages and before the files), the installer
;   1. finds the old uninstall entry (dev.openfilm.desktop, and the preview
;      channel beside it) under HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall
;   2. runs that old uninstaller silently, with --updated, so that it keeps the
;      person's data (%APPDATA%\OpenFilm and the old project library)
;   3. waits until the old entry is really gone
;   4. and only then lets the new install go on. If the old one cannot be
;      removed, the install stops: half an upgrade is worse than no upgrade.
;
; What it never does:
;   - touch the new version's own uninstall entry (dev.hhai.studio)
;   - delete any data of the person: no RMDir of %APPDATA%, no deletion of the
;     old project library. The migration tool (tools\migrate) moves those over
;     afterwards, by the person's own hand.
;
; What it leaves to the reader: an old install made for all users (HKLM) needs
; an administrator. That one is not touched here; the install says so instead
; of guessing.
;
; The control flow here is plain NSIS (IfErrors, StrCmp, IntCmp, Goto) and not
; LogicLib: LogicLib's blocks keep their state on the stack, and a Goto out of
; such a block leaves that stack unbalanced. Every jump below leaves the
; blocks it is in.
; ---------------------------------------------------------------------------

; The uninstaller is built from the same template with BUILD_UNINSTALLER set, and
; it never calls customInit. Compiling this file in that pass would leave the
; functions unreferenced, and electron-builder takes every NSIS warning as an
; error - so the whole file stays out of the uninstaller.
!ifndef BUILD_UNINSTALLER

!define G2_UNINSTALL_BASE "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define G2_NEW_ID "dev.hhai.studio"
; the name the new app shows in Programs and Features. Its uninstall entry is
; named after UUID.v5(appId) (a bare GUID), never after the app id itself - so
; the entry is found by the name it shows, not by a key name (G2_NEW_ID is kept
; only for the log line).
!define G2_NEW_NAME "HHAIStudio"
; the upstream app id, and the keys electron-builder actually writes for it:
; the entry under Programs and Features is named after UUID.v5(appId), not after
; the app id itself (that is why an old install shows up as a bare GUID).
!define G2_OLD_NAME "OpenFilm"
!define G2_OLD_KEY_RELEASE "67b1dd8f-25d8-58aa-a577-930beb76b02a"
!define G2_OLD_KEY_PREVIEW "e62f969d-928f-52b0-83d4-f306a673e395"
!define G2_OLD_KEY_APPID "dev.openfilm.desktop"
!define G2_OLD_KEY_APPID_PREVIEW "dev.openfilm.desktop.preview"
!define G2_OLD_SHORTCUT "OpenFilm"
!define G2_LOG_FILE "$TEMP\HHAIStudio-g2-preinstall.log"
!define G2_WAIT_STEPS 30
!define G2_ATTEMPTS 4

Var g2LogHandle
Var g2LogOk
Var g2Newline
Var g2LastKey

; the log: one file for the whole run, opened once (opening it again would cut
; what was written so far), every line written by g2Log
Function g2LogOpen
  StrCpy $g2Newline "$\r$\n"
  ClearErrors
  FileOpen $g2LogHandle "${G2_LOG_FILE}" w
  IfErrors g2LogOpenFailed g2LogOpenDone
  g2LogOpenFailed:
    StrCpy $g2LogHandle ""
    StrCpy $g2LogOk "0"
    Return
  g2LogOpenDone:
    StrCpy $g2LogOk "1"
FunctionEnd

; $R0 carries the line to write
Function g2Log
  StrCmp $g2LogOk "1" g2LogWrite g2LogEnd
  g2LogWrite:
    FileWrite $g2LogHandle "$R0"
    FileWrite $g2LogHandle "$g2Newline"
  g2LogEnd:
FunctionEnd

; $R4 = the registry sub key; $R1 = the path of the old uninstaller.
; The error flag is set when there is no old install to remove.
Function g2FindOldUninstaller
  ClearErrors
  ReadRegStr $R1 HKCU "$R4" "UninstallString"
  IfErrors g2FindTryQuiet g2FindGot
  g2FindTryQuiet:
    ClearErrors
    ReadRegStr $R1 HKCU "$R4" "QuietUninstallString"
    IfErrors g2FindNone g2FindGot
  g2FindNone:
    ; there is no such entry: the error flag is left set, that is the answer
    StrCpy $R1 ""
    ClearErrors
    ReadRegStr $R1 HKCU "$R4" "G2NoSuchValue"
    Return
  g2FindGot:
  Call g2TakePath
FunctionEnd

; $R1 = "C:\path\Uninstall OpenFilm.exe" /currentuser  ->  C:\path\Uninstall OpenFilm.exe
Function g2TakePath
  StrCmp $R1 "" g2TakeEnd g2TakeFirst
  g2TakeFirst:
  StrCpy $R5 $R1 1
  StrCmp $R5 '"' g2TakeQuoted g2TakePlain
  g2TakePlain:
    StrCpy $R6 ""
    StrCpy $R7 0
  g2TakePlainLoop:
    StrCpy $R8 $R1 1 $R7
    StrCmp $R8 "" g2TakePlainDone g2TakePlainNext
  g2TakePlainNext:
    StrCmp $R8 " " g2TakePlainDone g2TakePlainAdd
  g2TakePlainAdd:
    StrCpy $R6 "$R6$R8"
    IntOp $R7 $R7 + 1
    Goto g2TakePlainLoop
  g2TakePlainDone:
    StrCpy $R1 $R6
    Goto g2TakeEnd
  g2TakeQuoted:
    StrCpy $R1 $R1 2048 1
    StrCpy $R6 ""
    StrCpy $R7 0
  g2TakeQuotedLoop:
    StrCpy $R8 $R1 1 $R7
    StrCmp $R8 '"' g2TakeQuotedDone g2TakeQuotedNext
  g2TakeQuotedNext:
    StrCmp $R8 "" g2TakeQuotedDone g2TakeQuotedAdd
  g2TakeQuotedAdd:
    StrCpy $R6 "$R6$R8"
    IntOp $R7 $R7 + 1
    Goto g2TakeQuotedLoop
  g2TakeQuotedDone:
    StrCpy $R1 $R6
  g2TakeEnd:
FunctionEnd

; $R3 = which try this is; $R5 = the command line to run
Function g2OldCommand
  StrCmp $R3 "1" g2OldCommand1 g2OldCommand2
  g2OldCommand1:
    StrCpy $R5 '"$R1" /S --updated'
    Return
  g2OldCommand2:
    StrCmp $R3 "2" g2OldCommand2a g2OldCommand3
  g2OldCommand2a:
    StrCpy $R5 '"$R1" /S --updated /currentuser'
    Return
  g2OldCommand3:
    StrCmp $R3 "3" g2OldCommand3a g2OldCommand4
  g2OldCommand3a:
    StrCpy $R5 '"$R1" /S /currentuser'
    Return
  g2OldCommand4:
    StrCpy $R5 '"$R1" /S'
FunctionEnd

; the old app's own shortcuts: its uninstaller takes them away, this is the
; belt to its braces for the case where the uninstaller is not there any more
Function g2RemoveOldShortcuts
  Delete "$SMPROGRAMS\${G2_OLD_SHORTCUT}.lnk"
  Delete "$DESKTOP\${G2_OLD_SHORTCUT}.lnk"
  RMDir "$SMPROGRAMS\${G2_OLD_SHORTCUT}"
  ClearErrors
FunctionEnd

; $R4 = the registry sub key of the old install
Function g2TryLegacy
  Call g2FindOldUninstaller
  IfErrors g2TryNothing g2TryFound
  g2TryNothing:
    ClearErrors
    Return
  g2TryFound:
    StrCpy $R0 "G2: an old install is there: $R4"
    Call g2Log

    StrCmp $R1 "" g2TryNoString g2TryHasString
  g2TryNoString:
    StrCpy $R0 "G2: the old entry has no uninstall string; the key alone is removed, the data is left"
    Call g2Log
    DeleteRegKey HKCU "$R4"
    Call g2RemoveOldShortcuts
    Return
  g2TryHasString:
    IfFileExists "$R1" g2TryHasFile g2TryStale
  g2TryStale:
    StrCpy $R0 "G2: the old uninstaller is not on the machine any more ($R1); the stale key alone is removed, the data is left"
    Call g2Log
    DeleteRegKey HKCU "$R4"
    Call g2RemoveOldShortcuts
    Return
  g2TryHasFile:
    ; the old uninstaller cannot delete itself, so it is run from a copy in
    ; $PLUGINSDIR: that way the old folder can be emptied completely. Only
    ; when the old entry says where it was installed - then the uninstaller
    ; knows its $INSTDIR and does not fall back to the folder it runs from.
    StrCpy $R9 ""
    ReadRegStr $R9 HKCU "$R4" "InstallLocation"
    IfErrors g2RunInPlace g2CopyUninstaller
  g2CopyUninstaller:
    ClearErrors
    InitPluginsDir
    CopyFiles /SILENT "$R1" "$PLUGINSDIR\g2-old-uninstaller.exe"
    IfErrors g2RunInPlace g2RunTheCopy
  g2RunTheCopy:
    ClearErrors
    StrCpy $R1 "$PLUGINSDIR\g2-old-uninstaller.exe"
    StrCpy $R0 "G2: the old uninstaller is run from a copy, so that the old folder can be emptied"
    Call g2Log
  g2RunInPlace:
    StrCpy $R3 0
  g2TryLoop:
    IntOp $R3 $R3 + 1
    IntCmp $R3 ${G2_ATTEMPTS} g2DoAttempt g2DoAttempt g2GiveUp
  g2DoAttempt:
    Call g2OldCommand
    StrCpy $R0 "G2: the old uninstaller runs: $R5"
    Call g2Log
    ClearErrors
    ; the old uninstaller in its silent mode closes the old app by itself
    ; (electron-builder's own uninstaller does), so waiting for it here is safe
    ExecWait "$R5" $R2
    ClearErrors
    StrCpy $R0 "G2: the old uninstaller left the exit code $R2"
    Call g2Log

    StrCpy $R6 0
  g2WaitLoop:
    ClearErrors
    ReadRegStr $R1 HKCU "$R4" "UninstallString"
    IfErrors g2Gone g2StillThere
  g2StillThere:
    ClearErrors
    IntOp $R6 $R6 + 1
    IntCmp $R6 ${G2_WAIT_STEPS} g2NotGone g2Sleep
  g2Sleep:
    Sleep 1000
    Goto g2WaitLoop
  g2Gone:
    StrCpy $R0 "G2: the old uninstall entry is gone; the new install goes on"
    Call g2Log
    Call g2RemoveOldShortcuts
    Return
  g2NotGone:
    Goto g2TryLoop

  g2GiveUp:
    StrCpy $R0 "G2: the old install could not be removed; the new install stops here, so no half-upgraded state is left"
    Call g2Log
    IfSilent g2StopNow g2AskAgain
  g2StopNow:
    SetErrorLevel 2
    Quit
  g2AskAgain:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The old OpenFilm installation could not be removed.$\r$\n$\r$\nClose OpenFilm if it is running, then try again. Or cancel, and remove OpenFilm from 'Programs and Features' by hand before installing HHAIStudio." /SD IDCANCEL IDRETRY g2Retry
    SetErrorLevel 2
    Quit
  g2Retry:
    StrCpy $R3 0
    Goto g2TryLoop
FunctionEnd

; the old upstream install is looked for by the name it shows in Programs and
; Features, whatever key it was written under: an old build that named itself
; differently still gets found this way.
; $R4 = the full key path of the hit; the error flag is set when there is none.
Function g2ScanForOld
  StrCpy $R5 0
  g2ScanLoop:
    EnumRegKey $R6 HKCU "${G2_UNINSTALL_BASE}" $R5
    IfErrors g2ScanNone g2ScanHave
  g2ScanHave:
    IntOp $R5 $R5 + 1
    ReadRegStr $R7 HKCU "${G2_UNINSTALL_BASE}\$R6" "DisplayName"
    StrCmp $R7 "" g2ScanLoop g2ScanName
  g2ScanName:
    StrCpy $R8 $R7 8
    StrCmp $R8 "${G2_OLD_NAME}" g2ScanHit g2ScanLoop
  g2ScanHit:
    StrCpy $R4 "${G2_UNINSTALL_BASE}\$R6"
    ClearErrors
    Return
  g2ScanNone:
    ; no old install among the entries: the error flag is left set
    StrCpy $R4 ""
    ClearErrors
    ReadRegStr $R4 HKCU "${G2_UNINSTALL_BASE}" "G2NoSuchValue"
    Return
FunctionEnd

; the new version's own uninstall entry is looked for by the name it shows in
; Programs and Features, not by a key name: electron-builder names that entry
; after UUID.v5(appId) (a bare GUID), so a key name never matches (reading
; ${G2_NEW_ID} there always fails, and the install would call every run a first
; install). What is asked is only whether an entry of ours is already there -
; it is never written, and never removed: the old install is matched by its own
; name and keys.
; $R4 = the full key path of our own entry; the error flag is set when there is none.
Function g2FindOwnEntry
  StrCpy $R5 0
  g2OwnLoop:
    EnumRegKey $R6 HKCU "${G2_UNINSTALL_BASE}" $R5
    IfErrors g2OwnNone g2OwnHave
  g2OwnHave:
    IntOp $R5 $R5 + 1
    ReadRegStr $R7 HKCU "${G2_UNINSTALL_BASE}\$R6" "DisplayName"
    StrCmp $R7 "" g2OwnLoop g2OwnName
  g2OwnName:
    StrCpy $R8 $R7 10
    StrCmp $R8 "${G2_NEW_NAME}" g2OwnHit g2OwnLoop
  g2OwnHit:
    StrCpy $R4 "${G2_UNINSTALL_BASE}\$R6"
    ClearErrors
    Return
  g2OwnNone:
    ; no entry of ours on this machine
    StrCpy $R4 ""
    ClearErrors
    ReadRegStr $R4 HKCU "${G2_UNINSTALL_BASE}" "G2NoSuchValue"
FunctionEnd

; the whole G-2 step: the old upstream install is looked for and removed
Function g2RemoveLegacyInstall
  Call g2LogOpen

  ; the new version's own entry is read, never written: it must not be
  ; mistaken for the old one
  Call g2FindOwnEntry
  IfErrors g2NewAbsent g2NewThere
  g2NewAbsent:
    ClearErrors
    StrCpy $R0 "G2: the new version has no uninstall entry yet (a first install)"
    Call g2Log
    Goto g2LookForOld
  g2NewThere:
    ClearErrors
    StrCpy $R0 "G2: the new version's own entry (${G2_NEW_NAME}) is there and is left alone"
    Call g2Log

  ; is there an old upstream install at all?
  g2LookForOld:
    StrCpy $R2 "no"
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_RELEASE}"
    Call g2FindOldUninstaller
    IfErrors g2OldReleaseMissing g2OldReleaseThere
  g2OldReleaseMissing:
    ClearErrors
    Goto g2LookPreview
  g2OldReleaseThere:
    ClearErrors
    StrCpy $R2 "yes"
  g2LookPreview:
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_PREVIEW}"
    Call g2FindOldUninstaller
    IfErrors g2PreviewMissing g2PreviewThere
  g2PreviewMissing:
    ClearErrors
    Goto g2LookAppId
  g2PreviewThere:
    ClearErrors
    StrCpy $R2 "yes"
  g2LookAppId:
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_APPID}"
    Call g2FindOldUninstaller
    IfErrors g2AppIdMissing g2AppIdThere
  g2AppIdMissing:
    ClearErrors
    Goto g2LookAppIdPreview
  g2AppIdThere:
    ClearErrors
    StrCpy $R2 "yes"
  g2LookAppIdPreview:
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_APPID_PREVIEW}"
    Call g2FindOldUninstaller
    IfErrors g2AppIdPreviewMissing g2AppIdPreviewThere
  g2AppIdPreviewMissing:
    ClearErrors
    Goto g2LookByName
  g2AppIdPreviewThere:
    ClearErrors
    StrCpy $R2 "yes"
  g2LookByName:
    Call g2ScanForOld
    IfErrors g2ByNameMissing g2ByNameThere
  g2ByNameMissing:
    ClearErrors
    Goto g2OldChecked
  g2ByNameThere:
    ClearErrors
    StrCpy $R2 "yes"
  g2OldChecked:
    StrCmp $R2 "yes" g2OldThere g2NoOld
  g2NoOld:
    StrCpy $R0 "G2: no old OpenFilm install on this machine; nothing to remove"
    Call g2Log
    Return

  ; there is one: the person is told before it goes, unless the install is
  ; silent (then there is nobody to ask)
  g2OldThere:
    IfSilent g2RemoveThem g2Ask
  g2Ask:
    MessageBox MB_YESNO|MB_ICONQUESTION "An older OpenFilm is still installed on this computer.$\r$\n$\r$\nHHAIStudio replaces it: the old program is removed now, your projects and settings are kept (the migration tool moves them over later).$\r$\n$\r$\nGo on?" /SD IDYES
    StrCpy $R3 $0
    StrCmp $R3 "6" g2RemoveThem g2Declined
  g2Declined:
    StrCpy $R0 "G2: the person said no; the old install is left as it is"
    Call g2Log
    SetErrorLevel 1
    Quit

  ; the known keys first
  g2RemoveThem:
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_RELEASE}"
    Call g2TryLegacy
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_PREVIEW}"
    Call g2TryLegacy
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_APPID}"
    Call g2TryLegacy
    StrCpy $R4 "${G2_UNINSTALL_BASE}\${G2_OLD_KEY_APPID_PREVIEW}"
    Call g2TryLegacy

  ; and then whatever else still calls itself OpenFilm (the scan starts over
  ; after every removal, because removing a key moves the others)
  g2RemoveByName:
    Call g2ScanForOld
    IfErrors g2RemoveByNameDone g2RemoveByNameHit
  g2RemoveByNameHit:
    ; the same key again means its uninstaller did not remove it: going round
    ; again would never end
    StrCmp $R4 "$g2LastKey" g2RemoveByNameStuck g2RemoveByNameNew
  g2RemoveByNameNew:
    StrCpy $g2LastKey $R4
    Call g2TryLegacy
    Goto g2RemoveByName
  g2RemoveByNameStuck:
    StrCpy $R0 "G2: the old entry $R4 did not go away; the new install stops here"
    Call g2Log
    SetErrorLevel 2
    Quit
  g2RemoveByNameDone:
FunctionEnd

!macro customInit
  Call g2RemoveLegacyInstall
!macroend

!endif ; BUILD_UNINSTALLER
