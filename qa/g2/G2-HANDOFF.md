# G-2 旧版清理：实现说明、验证边界与 macOS 口径草案

> 面向产品文档 / 测试工程师 / 桌面端开发。运维（构建侧）产出，改动只落在
> `apps\desktop\scripts\installer.nsh`（新增）、`apps\desktop\scripts\release.mjs`（接线一处）、
> `qa\g2\`（验证脚本）。**口径 / 发版 / 部署三份文档的正文未改**，下面的口径文字请产品文档自行同步。

---

## 1. 一句话结论

| 平台 | 状态 |
| --- | --- |
| Windows | 已实现「装新版前先静默卸掉旧版」，并在本机用**假的旧安装态**自证通过（6 步全过）。**真实上游机器上的复核仍未做，不得标为已闭。** |
| macOS | 口径定为「**先卸载旧版，再装新版**」，由发布说明/部署说明写明。清理脚本已实现（`apps\desktop\scripts\remove-old-openfilm-app.sh`，只移 `.app` 进废纸篓、不碰 `~/.openfilm`），**未在 macOS 验证**，首启自动调用尚未接线。见 §5 与 `scripts\macos-legacy-cleanup.md` |

---

## 2. Windows 侧实现了什么

| 项 | 内容 |
| --- | --- |
| 代码位置 | `apps\desktop\scripts\installer.nsh`（新增，NSIS include 脚本）<br>`apps\desktop\scripts\release.mjs`（`nsis.include` 接线一处，指向该文件） |
| 触发时机 | NSIS `customInit` 宏，即 `.onInit` —— 早于安装向导、早于写任何一个新文件 |
| **旧卸载项的真实键名** | ⚠️ **不是** `dev.openfilm.desktop`。electron-builder 把"程序和功能"里的条目按 `UUID.v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3)` 命名，所以上游正式通道的条目键名是 **`67b1dd8f-25d8-58aa-a577-930beb76b02a`**（预览通道 `e62f969d-928f-52b0-83d4-f306a673e395`），我们自己的是 `3a001937-0365-5e5f-b76f-9e0bda403bae`。只按 appId 去查会**一个都找不到**——这一点在 QA 实跑时才发现 |
| 检测方式 | 四路并行：① 上游正式通道的 GUID 键 ② 上游预览通道的 GUID 键 ③ 拿 appId 当键名的旧构建 ④ **扫描整个 Uninstall 根**，按"程序和功能"里显示的名字（前 8 个字符是 `OpenFilm`）找——更老的、键名不一样的上游构建也逃不掉 |
| 处理动作 | 读旧卸载项的 `UninstallString`（缺则用 `QuietUninstallString`）→ 取出旧卸载器路径 → 把旧卸载器**复制一份到 `$PLUGINSDIR` 再执行**（卸载器删不掉自己，复制一份执行，旧文件夹才能被彻底清空；只有在旧卸载项写明了 `InstallLocation` 时才这么做，否则原地执行，避免它按自己的位置误删）→ 静默执行 `/S --updated` → 轮询注册表直到旧卸载项消失 → 之后才继续装新版 |
| 失败处理 | 四种参数组合都试过仍卸不掉时：静默安装以**退出码 2** 中止；交互安装弹窗让人选择重试或取消。**不留下半升级状态** |
| 残留清理 | 旧卸载项消失后，再兜底删一次旧版开始菜单/桌面快捷方式（`OpenFilm.lnk`），只删快捷方式，不碰别的东西 |
| 交互 | 交互安装时会先问一句「检测到旧版 OpenFilm，是否继续（数据会保留）」；静默安装（`/S`）不问，直接做 |
| 日志 | `%TEMP%\HHAIStudio-g2-preinstall.log`（安装器自己写，QA 脚本据此取证） |
| 实现风格 | 纯 NSIS 控制流（`IfErrors` / `StrCmp` / `IntCmp` / `EnumRegKey` / `Goto`），**不用 LogicLib**：LogicLib 的块状态在栈上，块内 `Goto` 跳出会把栈弄乱（第一版就是这么翻车的：日志内容错乱、检测结果被误判） |

### 明确**没有**做的事

- **不碰新版自己的卸载项** `dev.hhai.studio`：代码里先读它、只写日志，绝不删。
- **不删任何用户数据**：`%APPDATA%\OpenFilm`、旧项目库 `~\.openfilm` 一律不动。旧卸载器用 `--updated` 调用 —— 这是 electron-builder 自己的升级路径用的同一个标志，含义是「这次是升级，别删用户数据」。
- **不碰上游目录**、不改端口、不改版本号。

---

## 3. 本机自证：6 步分别证明了什么

验证脚本：`qa\g2\verify-g2-legacy-cleanup.ps1`（可重复执行，跑完自动清理）。

本机没装过上游 OpenFilm，所以脚本在 HKCU 下造了一个**假的旧安装态**：注册表卸载项 + 开始菜单快捷方式 + 一个按 electron-builder 行为写的假卸载器 exe + 旧数据目录里的探针文件（假卸载器在没有 `--updated` 时会删掉它，等于检验我们真的传了 `--updated`）。

| 步 | 检验 | 本机假态自证结论 |
| --- | --- | --- |
| W4-1 | 旧版被检出并静默卸掉 | 旧卸载项消失、假卸载器日志显示它真的跑过、安装器自己的日志写了「the old uninstall entry is gone」、旧文件夹已清空 |
| W4-2 | 注册表只剩 `dev.hhai.studio` | 卸载项根下只剩新版的键，旧的 `dev.openfilm.desktop` 不见了 |
| W4-3 | 开始菜单只有一个条目 | 没有 `OpenFilm*.lnk`，只有 `HHAIStudio*.lnk` |
| W4-4 | 旧数据逐字节未变 | `%APPDATA%\OpenFilm`（26 项）与 `~\.openfilm`（574 文件 / 35 MB）逐文件 sha256 + mtime 与基线一致；探针文件仍在 |
| W4-5 | 新版起来并监听 4748 | 装完的 `HHAIStudio.exe` 启动后 4748 在听、上游 4747 无监听；退出后端口释放 |
| W4-6 | 新版自己的卸载项没被误删 | `dev.hhai.studio` 卸载项在，`UninstallString` 指向新版的卸载器 |

---

## 4. 仍需**真实上游机器**复核的（不得标为已闭）

自证用的是**仿造的**旧安装态和**仿造的**旧卸载器。以下只能在真装了 OpenFilm 0.3.2 的机器上验：

1. **真实旧卸载器**（上游 electron-builder 产物）能被 `/S --updated` 正常驱动，并把它的卸载项（键名是 `67b1dd8f-25d8-58aa-a577-930beb76b02a`，**不是** `dev.openfilm.desktop`）、`Software\dev.openfilm.desktop` 键、开始菜单条目一并清掉。
2. **真实旧卸载器对 `--updated` 的反应**：确认它真的保留 `%APPDATA%\OpenFilm` 与旧项目库（上游配置是 `deleteAppDataOnUninstall: false`，理论上保留，但要在真包上确认）。
3. **旧版正在运行时**装新版：上游卸载器在静默模式下会自行关闭旧进程（electron-builder 的 `checkAppRunning` 行为），要确认不会出现弹窗挂起。
4. **全用户安装态**（HKLM 下的旧条目）：本实现只处理 HKCU（上游是 per-user 安装，perMachine=false）。若有人装过全用户版，需管理员手动卸一次。
5. **旧版预览通道**（`e62f969d-928f-52b0-83d4-f306a673e395`）在真机器上的表现。
6. **混合态残留**：真机器上装完后，开始菜单、"程序和功能"、桌面、`%APPDATA%` 四处是否真的只剩新版的痕迹。
7. **真机上旧卸载项到底叫什么**：在真机上先看一眼 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall` 里旧版那条叫什么、显示名是什么——本机是照着 electron-builder 的规则算出来的，只有真机能作数。

---

## 5. macOS 侧：口径与实现位置建议

> **状态（2026-11-17 07:4x 更新）：清理脚本已实现，未在 macOS 验证。**
> 脚本：`apps\desktop\scripts\remove-old-openfilm-app.sh`（只把旧 `.app` 移进废纸篓，绝不碰 `~/.openfilm`）
> 自检脚本：`apps\desktop\scripts\verify-macos-remove-old-openfilm-app.sh`（14 项，本机用 Git Bash 跑通，**不是 macOS**）
> 接线说明：`apps\desktop\scripts\macos-legacy-cleanup.md`（含首启接线代码片段、口径、真实 Mac 复核清单）
> **首启自动调用尚未接线**（需要真 Mac 验证后再接）；当前是随包脚本 + 手动/首启接线片段。

### 5.1 口径（请产品文档写进发版说明与部署说明）

> **macOS 升级路径**：HHAIStudio 与上游 OpenFilm（bundle id `dev.openfilm.desktop`）不共用应用目录，
> 也不共用 bundle id，macOS 的 .dmg 是拖拽安装、没有安装期钩子可以自动清理旧版。
> 因此 macOS 的口径是：**先卸载旧版，再装新版** ——
> 安装 HHAIStudio 前，先把 `/Applications/OpenFilm.app` 拖到废纸篓（或在访达里选「移到废纸篓」），
> 再把 HHAIStudio.app 拖进「应用程序」。
> **不要两版并存**：两版同时存在时，两边的 Studio 都要占端口（上游 4747 / HHAIStudio 4748），
> 数据目录也各是一份（上游 `~/.openfilm` / HHAIStudio `~/.hhai-studio`），
> 容易让人以为「项目丢了」。旧数据用随包带的迁移工具（`tools/migrate`）导入。
> Windows 与 macOS 的做法不同，这是有意的：Windows 有安装期钩子，能自动做；macOS 没有，就说实话。

### 5.2 实现位置（脚本已落地，首启接线待真 Mac 验证）

| 方案 | 位置 | 状态 |
| --- | --- | --- |
| A（推荐，已做一半） | `apps\desktop\scripts\remove-old-openfilm-app.sh`：检测 bundle id 为 `dev.openfilm.*` 的 `.app`，**移到废纸篓**（不 `rm -rf`），绝不碰 `~/.openfilm`；由 `release.mjs` 的 `extraResources` 随 mac 包分发到 `HHAIStudio.app/Contents/Resources/scripts/` | ✅ 脚本已实现 + 随包接线已完成；**首启调用未接**（代码片段见 `scripts\macos-legacy-cleanup.md` 第 4 节，等真 Mac 验证后再接） |
| B | `packages\openfilm\...\migrate-t1.mjs` 增一个 `--remove-old-app` 开关：先迁数据，再提示删旧 app | 暂不做（把「迁数据」和「删应用」耦合，逻辑更绕） |
| C | 应用首启检查（`apps\desktop\src\main.mjs`）：首启时探测旧 bundle id，发现就提示「先卸旧版」，但**不代删** | 作为补充方案，暂不做；接线点已写进 `scripts\macos-legacy-cleanup.md` |

**与 Windows 的差别是有意的**：Windows 有安装期钩子（NSIS `customInit`），装新版前就能自动卸旧版；
macOS 没有，所以是「随包脚本 + 首启提示 + 口径写明」，而不是偷偷替用户删东西。

---

## 6. 需要产品文档 / 测试工程师接手的三件事

1. **文档回填**：部署说明 §0.3 的指纹表（大小 / SHA256 / 时间戳）、发版说明的产物段 —— 以本次实测为准，旧指纹作废。
2. **RELEASE-CHECKLIST 的 G-2 状态**：请写成「**本机假态自证通过；真实上游机器复核未做**」，不要写「已闭」。
3. **真实上游机器复核**：按 §4 的 6 条，在一台真装了 OpenFilm 0.3.2 的机器上跑一遍（可用 `qa\g2\verify-g2-legacy-cleanup.ps1` 的检查项，但**不造假态**，而是直接看真实旧安装态被不被清掉）。
