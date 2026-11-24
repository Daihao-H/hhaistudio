; HHAIStudio CUDA Runtime - standalone installer (run by makensis from
; apps/desktop/scripts/pack-cuda-installer.mjs).
;
; Fixed install location: %LOCALAPPDATA%\HHAIStudio\cuda\<arch> (no admin needed).
; The folder holds cuda.json (read by the app), the engine audiocpp_cli.exe and the
; CUDA DLLs; at startup the app looks for it, probes it, and falls back to Vulkan / CPU.
;
; Command line definitions:
;   /DSOURCE=<engine folder (with cuda.json)> /DARCH=sm86 /DVERSION=0.6.0 /DOUTFILE=<setup.exe>

!ifndef SOURCE
  !error "SOURCE is not defined: pass /DSOURCE=<engine folder>"
!endif
!ifndef ARCH
  !define ARCH "sm86"
!endif
!ifndef VERSION
  !define VERSION "0.6.0"
!endif
!ifndef OUTFILE
  !define OUTFILE "HHAIStudio-CUDA-${ARCH}-${VERSION}-setup.exe"
!endif

Unicode true
Name "HHAIStudio CUDA Runtime (${ARCH})"
OutFile "${OUTFILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\HHAIStudio\cuda\${ARCH}"
InstallDirRegKey HKCU "Software\HHAIStudio\CUDA" "InstallDir"
SetCompressor /SOLID lzma
ShowInstDetails show
ShowUninstDetails show
BrandingText "HHAIStudio"

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section "CUDA Runtime (${ARCH})"
  ; Wipe the previous copy first so old and new DLLs never mix
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}\*.*"

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "Software\HHAIStudio\CUDA" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\HHAIStudio\CUDA" "Version" "${VERSION}"

  ; Entry in Control Panel > Programs (current user)
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "DisplayName" "HHAIStudio CUDA Runtime (${ARCH})"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "Publisher" "HHAIStudio"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\HHAIStudio\CUDA"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioCUDA-${ARCH}"
SectionEnd
