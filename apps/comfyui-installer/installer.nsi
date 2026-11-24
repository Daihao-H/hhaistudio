; HHAIStudio ComfyUI Runtime - standalone installer (built by
; apps/desktop/scripts/pack-comfyui-installer.mjs).
;
; Fixed install location: %USERPROFILE%\.hhai-studio\runtime\comfyui (no admin needed).
; The runtime is shipped as runtime.7z embedded in this exe (stored uncompressed so the build
; does not re-compress 1.7 GB of already-compressed data). On install the bundled 7za.exe
; extracts it into the install folder, so the app finds ComfyUI there directly (mossFolder()).
; Existing ComfyUI\models / output / user are never deleted, so the user's weights survive
; reinstall. The total exe must stay below the NSIS 2 GB limit, hence the slim archive.
;
; Command line definitions:
;   /DARCHIVE=<runtime.7z> /DSEVENZIP=<7za.exe> /DVERSION=0.6.8 /DOUTFILE=<setup.exe>

!ifndef ARCHIVE
  !error "ARCHIVE is not defined: pass /DARCHIVE=<runtime.7z>"
!endif
!ifndef SEVENZIP
  !error "SEVENZIP is not defined: pass /DSEVENZIP=<7za.exe>"
!endif
!ifndef VERSION
  !define VERSION "0.6.8"
!endif
!ifndef OUTFILE
  !define OUTFILE "HHAIStudio-ComfyUI-${VERSION}-setup.exe"
!endif

Unicode true
Name "HHAIStudio ComfyUI Runtime"
OutFile "${OUTFILE}"
RequestExecutionLevel user
InstallDir "$PROFILE\.hhai-studio\runtime\comfyui"
InstallDirRegKey HKCU "Software\HHAIStudio\ComfyUI" "InstallDir"
; 非 solid 模式：SetCompress off 才能对单个文件生效（solid 模式会忽略它，白白 lzma 压缩 1.7 GB 已压缩数据）
SetCompressor lzma
ShowInstDetails show
ShowUninstDetails show
BrandingText "HHAIStudio"

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section "ComfyUI Runtime"
  InitPluginsDir
  CreateDirectory "$INSTDIR"

  SetOutPath "$PLUGINSDIR"
  File "${SEVENZIP}"

  ; 归档本身已是 7z 压缩数据，再走一遍 lzma 只会拖长构建时间，这里直接存储
  SetCompress off
  File "/oname=runtime.7z" "${ARCHIVE}"
  SetCompress auto

  DetailPrint "正在解压 ComfyUI 运行环境（约 4 GB，需要几分钟，请勿关闭窗口）…"
  nsExec::ExecToLog '"$PLUGINSDIR\7za.exe" x "$PLUGINSDIR\runtime.7z" -o"$INSTDIR" -y'
  Pop $0
  DetailPrint "解压完成（7za 退出码 $0）。"
  Delete "$PLUGINSDIR\runtime.7z"

  ; 安装日志留在用户临时目录，解压失败时用它排查（不随卸载删除）
  FileOpen $9 "$TEMP\HHAIStudio-ComfyUI-install.log" w
  FileWrite $9 "exe=$EXEPATH$\r$\n"
  FileWrite $9 "dir=$INSTDIR$\r$\n"
  FileWrite $9 "7za=$0$\r$\n"
  FileClose $9

  ; 解压只覆盖运行时文件，用户放在 ComfyUI\models 里的权重不受影响
  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "Software\HHAIStudio\ComfyUI" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\HHAIStudio\ComfyUI" "Version" "${VERSION}"

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "DisplayName" "HHAIStudio ComfyUI Runtime"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "Publisher" "HHAIStudio"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI" "NoRepair" 1
SectionEnd

Section "Uninstall"
  ; 交互式卸载先确认：模型文件也在运行环境目录里，删掉就无法恢复
  IfSilent slim
  MessageBox MB_YESNO|MB_ICONEXCLAMATION "卸载会删除 ComfyUI 运行环境，ComfyUI\models 里的模型文件也会一起删除。$\r$\n如需保留模型，请先取消并手动移出。$\r$\n$\r$\n确定要卸载吗？" IDYES slim
  Abort

  slim:
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\HHAIStudio\ComfyUI"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HHAIStudioComfyUI"
SectionEnd
