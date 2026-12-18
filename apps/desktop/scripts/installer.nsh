; ---------------------------------------------------------------------------
; HHAIStudio's own parts of the Windows installer.
;
; 2026-11-18 定位变更（P0-2）：本产品独立单机运行，不依赖、不读取、不检测
; 上游 OpenFilm。原先挂在 customInit 上的「旧版识别与清理」已整体拆除：
; 不再枚举 / 读取任何 Uninstall 注册表键，也不再拷贝或运行任何上游卸载器。
; 机器上同时装着上游 OpenFilm 属已接受的场景（业务方 2026-11-18 拍板），
; 见《首次运行说明》（P1-3）。原能力见远期规划。
;
; 只保留本产品自己的卸载项标识（口径③内部标识符，不改名）与 electron-builder
; 既有的 Windows 安装行为；不改其他注册表行为。
;
; 2026-12-18 安装器"应用无法关闭"死循环（本机实测根因）：
;   安装包文件名是 HHAIStudio-v1.1.7-setup.exe，其中含产品名 HHAIStudio。
;   electron-builder 26.x 自带的 CHECK_APP_RUNNING 在判断"应用是否在运行"时
;   会命中安装器自己 → 它去 taskkill 自己 → 关不掉 → 弹「HHAIStudio 无法关闭，
;   请手动关闭它，然后单击重试」并无限重试，用户根本进不了安装向导。
;   实证：同一个安装包字节，复制成 hhs117.exe / HHAI_Studio-v1.1.7-setup.exe
;   都能直接进入「安装选项」页；只有原名会卡住。
;   修法：用 electron-builder 提供的 customCheckAppRunning 钩子整体替换该检测，
;   改成"镜像名完全等于应用 exe 名"才算应用在运行（tasklist + findstr /B 锚定
;   行首整串），安装器/卸载器自身文件名里带产品名也不会再误判。
; ---------------------------------------------------------------------------

!ifndef BUILD_UNINSTALLER
; 本产品自己的 appId / 卸载项标识；口径③，保持不变
!define HHAI_APP_ID "dev.hhai.studio"
!endif ; BUILD_UNINSTALLER

; 只在镜像名完全相等时判定"应用正在运行"，并在用户确认后强杀它。
; 不使用 $pid / ${GetProcessInfo}：本文件在脚本头部被 include，早于
; allowOnlyOneInstallerInstance.nsh，那两个符号此时尚未声明。
!macro customCheckAppRunning
  nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop $R9
  StrCmp $R9 "0" 0 hhaiRunningDone
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK hhaiRunningKill
    Quit
  hhaiRunningKill:
    DetailPrint "$(appClosing)"
    nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"`
    Sleep 800
  hhaiRunningDone:
!macroend
