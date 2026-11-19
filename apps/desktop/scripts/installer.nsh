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
; ---------------------------------------------------------------------------

!ifndef BUILD_UNINSTALLER
; 本产品自己的 appId / 卸载项标识；口径③，保持不变
!define HHAI_APP_ID "dev.hhai.studio"
!endif ; BUILD_UNINSTALLER
