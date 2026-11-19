# P0-6 · D1~D8 安装包实机验收报告（0.4.0 终版包）

- **验收人**：g2-install-qa（测试验证工程师 · 独立实机验收，fresh eyes，不采信构建方结论）
- **验收时间**：2026-11-18 11:36 ~ 12:05（UTC+8）
- **被测产物**：`D:\HHAiStudio\.release\build-040\out\HHAIStudio-Setup-x64.exe`
- **证据目录**：`D:\HHAiStudio-evidence\20261118-d1d8\`

## 0. 一句话结论

> 🔴 **不通过（FAIL）**。安装本身成功（exit 0 / ProductVersion 0.4.0），但**装完启动后 Studio 服务端进程必崩**（`ERR_MODULE_NOT_FOUND`），4748 永不监听、`run.json` 从未生成、CLI 连不上 —— 内测用户打开只会看到错误页。**建议本批不进内测**。
>
> 缺陷 1 条阻断（BUG-001），另有 1 条判据口径修正、3 条观察项。图标（D8）、无自动更新（D4）、迁移工具（D7）三项**静态与脚本级验证全部通过**，说明本轮改动大部分是好的，问题集中在**一处打包未覆盖的跨树引用**。

## 1. 被测对象指纹（独立核验，开工前）

| 项 | 期望 | 实测 | 判定 |
|---|---|---|---|
| 路径 | `.release\build-040\out\HHAIStudio-Setup-x64.exe` | 同 | ✅ |
| 字节数 | 491,935,238 | **491,935,238** | ✅ |
| SHA256 | `cb588f8d…c472c72` | **`CB588F8DE9D8CDA56E258ADB8403D6D8C34954D6F7DA887711BFA5BE8C472C72`** | ✅ |
| mtime | 2026-11-18 11:25:27 | `2026-11-18T03:25:27.883Z` = 本地 **11:25:27** | ✅ |
| 版本资源 | 0.4.0 | FileVersion=0.4.0 / ProductVersion=0.4.0 / ProductName=HHAIStudio / CompanyName=HHAIStudio | ✅ |
| 签名 | — | `NotSigned` | ⚠️ 已知（口径 P2） |
| 作废包 | 不得使用 | 同目录 `artifacts` 内 `VOID-crash-a511faea` **未触碰** | ✅ |

证据：`baseline\installer-fingerprint.txt`

## 2. 开工前基线（用于证明「零改动」）

| 对象 | 文件数 | 聚合 SHA256（relpath|size|mtimeTicks|sha256，按路径排序） |
|---|---|---|
| `~\.openfilm` | **574** | `a8bd76499d3d9dcbbb6c2464f41c20b06ff38c08e651a6340c904961b1169e07` |
| `~\.hhai-studio` | 1840 | `9f6ee6c943804c4a1ac006c5f43b2d77d4a7724746713d0fabb8a0310859e314` |
| HKCU Uninstall | 27 键 | 仅 `HHAISFX`（与本批无关，全程未触碰） |
| HKLM / WOW6432Node Uninstall | 134 / 195 键 | — |

证据：`baseline\openfilm-files.csv`、`baseline\hhai-studio-files.csv`、`baseline\registry-uninstall.txt`

## 3. 两个必须记录的环境陷阱（否则会误判）

1. **`ELECTRON_RUN_AS_NODE=1` 被注入到本机自动化 shell**（WorkBuddy 沙箱运行时；User/Machine 级为空，仅 Process 级）。用它启动 `HHAIStudio.exe` 会以 **Node 模式**运行、读 stdin 立即 EOF → **exit 0、无日志、无窗口**。我最初两次「秒退」全是这个假象。**任何后续实机验收都必须先清掉它再启动。**
2. **本机安全策略黑名单拦截 `reg.exe`**，而应用启动会 `cmd /c chcp … reg query`（`environment.mjs:238`、`windows-apps.mjs:40` 读注册表环境变量/已装应用）。从我的 shell 启动时，该拦截会连带终止我的进程树，**导致无法稳定观察到窗口画面**。这与 BUG-001 **无关**（BUG-001 用纯 Node 同样复现）。

## 4. 安装结果

| 项 | 实测 |
|---|---|
| 命令 | `Start-Process Setup.exe '/S' '/D=%LOCALAPPDATA%\Programs\HHAIStudio' -Wait` |
| 退出码 / 用时 | **exit 0 / 276.7 秒** |
| 安装目录 | `C:\Users\USER\AppData\Local\Programs\HHAIStudio`（**装前不存在**，全新安装） |
| 文件数 | **2795** |
| 主程序 | `HHAIStudio.exe` 246,822,912 B / **ProductVersion 0.4.0** / ProductName=HHAIStudio |
| 布局 | `tools\migrate\`（5 件）、`tools\diagnostics\`（3 件）、`resources\{app.asar, app.asar.unpacked, runtime, elevate.exe}` |
| `app.asar` | 108,913,573 B / **14,389** 条目；`app.asar.unpacked` **2384** 文件 |
| 快捷方式 | 开始菜单 `HHAIStudio.lnk` + 桌面 `HHAIStudio.lnk`，目标均为安装目录 exe |
| 注册表 | HKCU Uninstall 27 → **28**（新增 `3a001937-0365-5e5f-b76f-9e0bda403bae` = `HHAIStudio 0.4.0`）；HKLM 134 → 134、WOW 195 → 195 **无增删** |

> ⚠️ **路径口径修正（OBS-004）**：任务书写的 `resources\tools\migrate\` **不存在**；实际在 **`<安装目录>\tools\migrate\`**，与 `release.mjs:344` 的 `{ from: stage/tools/migrate, to: 'tools/migrate' }` 一致。后续所有判据请按 `tools\migrate`。

---

## 5. BUG-001 🔴 打包后 Studio 服务端无法启动（阻断）

- **关联单元**：P3 音效库/语义检索（`sfx-semantic.mjs`）× P0-6 打包（`release.mjs`）
- **严重度**：🔴 阻断（装完即不可用，内测用户 100% 命中）
- **复现步骤**：
  1. 全新安装 `HHAIStudio-Setup-x64.exe`（`/S /D=%LOCALAPPDATA%\Programs\HHAIStudio`）→ exit 0；
  2. 清掉 `ELECTRON_RUN_AS_NODE` 后启动 `<安装目录>\HHAIStudio.exe`；
  3. 主进程 fork Studio 子进程 → 子进程 exit 1；主窗口显示 `failed.html` 错误页（`main.mjs:836-843`，**不会自动退出**）；
  4. 等待 15 秒：**4748 无监听**、`~\.hhai-studio\run.json` 不存在。
- **期望结果**：Studio 在 4748 提供 `GET /api/health` → 200，`version=0.4.0`；正常进入项目页。
- **实际结果**：Studio 100% 起不来。`%APPDATA%\HHAIStudio\logs\studio.log`（11:49:01）原文：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
 'C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar\node_modules\openfilm\studio\ui\src\components\library\sfx\lib\similarity.ts'
 imported from 'C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar\node_modules\openfilm\studio\server\sfx-semantic.mjs'
Node.js v24.22.0

Studio did not start: Error: Studio stopped as it started (1)
    at ForkUtilityProcess.<anonymous> (.../resources/app.asar/src/studio.mjs:121:14)
```

- **根因（定位到行）**：
  - `packages/openfilm/studio/server/sfx-semantic.mjs:14`
    `import { cosineSimilarity } from '../ui/src/components/library/sfx/lib/similarity.ts';`
    —— **server 侧静态 import 了 UI 的 TypeScript 源码**。
  - 打包只带 `studio/ui/dist`：解析 `app.asar` 头，`node_modules/openfilm/studio/ui/src/**` = **0** 条；磁盘 `app.asar.unpacked\...\studio\ui\` 下**只有 `dist`，无 `src`**。
  - 调用链**无条件**：`server.mjs` → `sfx-library.mjs:63` → `sfx-semantic.mjs:14`。**与语义模型是否随包无关**，只要 server 起来就崩。
- **独立复现（不依赖 GUI / 不依赖我的环境）**：
  1. `node -e "import('file:///<unpacked>/server/sfx-semantic.mjs')"` → `ERR_MODULE_NOT_FOUND`；
  2. `node "<unpacked>/node_modules/openfilm/studio/server/main.mjs"`（隔离 `OPENFILM_HOME`、端口 4798）→ **EXIT=1**，同一错误。
- **证据**：`logs\repro-server-main.txt`、`logs\repro-sfx-semantic.txt`、`logs\asar-import-audit.txt`、`%APPDATA%\HHAIStudio\logs\studio.log`
- **为什么自测是绿的**：dev 树里 `ui/src` 存在，`node --test`／tsc 都在源码树内解析成功；**只有装包才暴露** —— 与上次 `launch.dismiss()` 同类（构建期工具抓不到的「打包后语义变化」）。
- **建议修复方向（不代改代码）**：
  1. 把 `cosineSimilarity` 落到 **server 侧 `.mjs`**（或 server/ui 共享的 `.mjs`），UI 也从它引，避免两份实现漂移；**server 不得 import `ui/src`**。
  2. **加打包期断言（根治）**：构建后扫描分包内每个 `.mjs` 的**静态**相对 import 是否可解析，任一不通即构建失败。用 **`tools\asar-import-audit-v2.mjs`**（已在坏包上验证有效）：
     ```
     node --experimental-vm-modules asar-import-audit-v2.mjs <安装目录>\resources\app.asar
     → ASAR_FILES=14389 UNPACKED_ENTRIES=2384 AUDITED_MODULES=203 STATIC_RELATIVE_IMPORTS=516
       MISSING=1  node_modules/openfilm/studio/server/sfx-semantic.mjs -> ../ui/src/components/library/sfx/lib/similarity.ts
       RESULT=FAIL   （退出码 1）
     ```
     > ⚠️ **自我更正（2026-11-18，由 g2-update 复核指出）**：本报告初稿推荐的 v1 脚本 `asar-import-audit.mjs` **有假阴性，不能用**。它只从 asar 归档里按 `offset` 切内容，而 `node_modules/openfilm/**` 是 **`unpacked:true`（无 offset，内容在 `app.asar.unpacked/` 磁盘）** → 这批模块被静默跳过，对本次坏包也报 `MISSING=0`（实测 v1：203 模块 / 仅 72 条 import；v2：516 条）。v2 修了两点：① unpacked 条目读磁盘（`SKIPPED_NO_CONTENT=0`）；② 用 `vm.SourceTextModule` **真解析**取 `dependencySpecifiers`，天然排除注释/模板字符串里的 `import` 字样（v2 在坏包上零误报、零解析错误）。**请以 v2 为准**。
  3. 顺带评估：`studio/server/*.mjs` 里的跨树 `.ts` 引用是否还有别处（当前**仅此一处**非测试代码）。

---

## 6. D1 ~ D8 逐条结论

| # | 检查项 | 判据 | 实测 | 结论 |
|---|---|---|---|---|
| **D1** | 安装并启动 | 安装 exit 0；出进程；窗口标题 = `HHAIStudio`；启动后 10 秒进程不消失 | 安装 **exit 0** ✅；主进程能起（已在 11:56 走到生成 `openfilm.cmd`、可加载 `failed.html`）；**Studio 子进程 exit 1**；主进程留在错误页；**未能稳定观察到窗口标题**（reg.exe 拦截导致进程树被终止，见 §3） | 🔴 **FAIL**（Studio 起不来，功能不可用） |
| **D2** | 端口与服务 | 4748、4749 LISTEN；4747 全程无监听；`/api/health` 200 且 `version=0.4.0` | **4748 LISTEN=0、4749 LISTEN=0**（全程）；4747 LISTEN=0 ✅；`/api/health` **无法请求**（无监听） | 🔴 **FAIL** |
| **D3** | 运行锁与隔离 | `~\.hhai-studio\run.json` 存在；`~\.openfilm` 逐字节不变；素材库指向 `~\.hhai-studio\projects` | `run.json` **从未生成** ❌；**`~\.openfilm` 574 文件聚合 SHA256 前后完全一致** ✅；素材库路径已由 doctor 证实为 `~\.hhai-studio\projects` ✅ | 🔴 **FAIL**（锁项不成立）／上游隔离 ✅ |
| **D4** | 无自动更新 | 无 `app-update.yml`/`latest.yml`；`update.json` mtime 不变；无对外版本检查 | 安装目录 `*.yml/*.yaml` = **0** ✅；`update.json` 与启动前**逐字节一致**（45 B / mtime `2026-11-17T09:26:02.757Z` / sha `ECC0A6EC…`）✅；包内 `electron-updater`/`latest.yml` 条目 = **0**、二进制无 `autoUpdater` 字样 ✅ | ✅ **PASS**（抓包级证据缺，见注） |
| **D5** | CLI 与入口 | CLI 能连上 4748；入口环境变量齐备 | 🟠 **入口不在安装目录**：由应用首次运行写进 `%APPDATA%\HHAIStudio\bin\openfilm.cmd`（本次 11:56 生成）；`openfilm doctor` 可跑、**exit 0**，但输出 **`Studio not running`** → **连不上 4748** ❌；`Data ~\.hhai-studio`、`Projects ~\.hhai-studio\projects`、ffmpeg/ffprobe 8.1.1 均正常 | 🔴 **FAIL**（连不上 Studio） |
| **D6** | 退出清理 | 进程全退；端口释放；`run.json` 自清理 | 进程 = 0 ✅、4747/4748/4749/4757 LISTEN = 0 ✅，但 **`run.json` 从未生成，「自清理」无从验证** | ⏸ **不可验证**（随 D1 阻断） |
| **D7-1** | 迁移工具布局 | 五件齐全且与打包源逐字节一致 | `tools\migrate\` **5 件**，与源（`apps\desktop\migrate\` + `apps\desktop\scripts\migrate-openfilm-data.mjs` + `scripts\migrate-library.mjs`）**SHA256 全部一致**：`迁移上游数据.cmd` 2023 B `CD9EFBB0…` / `迁移上游数据.md` 12025 B `CD4AC884…` / `migrate-t1.mjs` 31043 B `88E45D1B…` / `migrate-openfilm-data.mjs` 16606 B `8F3CC5B5…` / `migrate-library.mjs` 10761 B `6D8C9479…` | ✅ **PASS** |
| **D7-2** | `--dry-run` 零写盘 | exit 0 + 打印待迁清单 + 目标目录零写盘 | 以打包 app 当 Node 跑 `migrate-t1.mjs --dry-run`：**exit 0 / 1.5 s**；打印【预演：待迁清单】与「合计：待复制 0 · 已有跳过 11 · 冲突 3」；`~\.hhai-studio` 1750 → **1752**（仅 +`migration-logs\2026-11-18_11-58-14\{report.json, 迁移报告.md}`，**已有文件 0 变更 / 0 删除**）；`~\.openfilm` 574 文件 **0 变化** | ✅ **PASS**（见注 BUG-002 口径） |
| **D7-3** | 失败分支退出码透传 | 下游 exit 7 → 入口 exit 7 + 提示 + 零写盘 | 隔离目录（真 `migrate-t1.mjs` + 真 `.cmd` 包装 + 两个「预演报待迁／执行 exit 7」的假下游）：**EXIT=7**（0.3 s）；输出【迁移未完成】两条均「退出码 7」；写入仅落在 `--target` 指定的**隔离目录**，真实 `~\.hhai-studio` 零变化（1752 文件聚合 `ef95a25b…3d2` 前后一致） | ✅ **PASS** |
| **D8** | 图标四段 | EXE / 安装器 / 卸载器 / asar 内 brand-logo+favicon 均等于 R1 | ① **应用 EXE**：7 条 `RT_ICON` **逐条字节等于**基准 `HHAIStudio.ico`（16/24/32/48/64/128/256，PE 多出图像 0）✅ ② **安装器 EXE**：7 条全等 ✅ ③ **卸载器**：`Uninstall HHAIStudio.exe` 7 条全等 + `uninstallerIcon.ico` 图像集合完全一致 ✅ ④ **asar 内**：8 条品牌资源（`studio/ui/dist` 与 `shell/dist` 各 4）**全部命中 R1 哈希**（brand-logo `1A5FBB4D…`、favicon-16 `F604A3F4…`、favicon-32 `D6A72A6D…`、favicon-48 `C882C738…`），**旧图标命中 0** ✅ | ✅ **PASS（字节级四段全过）**；视觉位受环境限制，见注 D8 |

**注 D4**：判据里的「启动后无对外版本检查请求」我**无法给抓包级证据** —— 应用未正常运行到那一步，且本机无法做透明代理抓包。现有替代证据：安装目录 0 个 yml、包内 0 条 `electron-updater`/`latest.yml` 条目、二进制不含 `autoUpdater` 字样、`update.json` 未被改写、`openfilm.cmd` 带 `OPENFILM_NO_UPDATE_CHECK=1`。若验收要求抓包级，请另安排。

**注 D8 判定口径（team-lead 2026-11-18 最终裁定）**：
- **计入证据并判 PASS 的部分**：四段**字节级**全过（应用 EXE 7/7、安装器 7/7、卸载器 7/7 + `uninstallerIcon.ico`、asar 内品牌资源全命中 R1、旧标命中 0），**加上**桌面/开始菜单快捷方式实测指向同一个已证 R1 的 exe。**字节级一致是比肉眼更强的证据**，故 D8 判 **PASS**。
- **视觉四位**（桌面 / 资源管理器 / 任务栏 / 窗口 / 应用内 15px）：记为「**环境限制（本机 `reg.exe` 黑名单）无法自动取证**」，**不判 FAIL、也不写成"已验证"**。该项由用户在出包回执里**目视确认一次**（双击装好的应用看一眼图标即可）完成最后一眼。
- 理由备案：`reg.exe` 被拦截是**本机自动化环境策略，不是产品缺陷**（真实用户机上应用可正常 `reg query`），**不作为缺陷登记**，也不得为取证去绕安全策略。

---

## 7. 铁律核对（全项）

| 铁律 | 实测 | 判定 |
|---|---|---|
| 只装到 `%LOCALAPPDATA%\Programs\HHAIStudio` | 装前不存在 → 现 2795 文件；未装 Program Files / 系统目录 | ✅ |
| `~\.openfilm` 逐字节零变化 | **574 文件 / 聚合 SHA256 `a8bd7649…1169e07`**，基线 = 收尾 = dry-run 前后，四次一致 | ✅ **零改动** |
| `~\.hhai-studio` 不破坏既有数据 | 见 §8 的 90 文件变化说明（**非本包所为**）；本次所有测试的写入只有 dry-run 的 2 份设计内报告 | ✅（附说明） |
| 不动旧包 `.release\win-x64\out\` | 全程未读未写未执行；313,600,554 B 包未触碰 | ✅ |
| 不卸载其他软件 | `HHAISFX` 键全程未动；HKLM 134 → 134、WOW 195 → 195 | ✅ |
| 装完保留安装 | **已保留**，未卸载。位置 `%LOCALAPPDATA%\Programs\HHAIStudio`；卸载命令 `"%LOCALAPPDATA%\Programs\HHAIStudio\Uninstall HHAIStudio.exe" /currentuser` | ✅ |
| 不触发构建、不改产品代码 | 未运行任何 build/release 脚本；未改任何源码 | ✅ |

## 8. `~\.hhai-studio` 文件数变化的完整解释（诚实记录）

| 时点 | 文件数 | 变化 | 归因（证据） |
|---|---|---|---|
| 基线 11:36 | 1840 | — | — |
| dry-run 前 11:57 | 1750 | **−90** | 全部位于 `projects\部署验证示例\.film\cache\**`（渲染缓存）。**归因：11:34~11:39 运行的 dev 实例**——`flavor.mjs` 中 dev 与 release **共享同一项目库** `~\.hhai-studio\projects`，dev 运行时会清理渲染缓存。**不是本安装包所为**（本包 Studio 从未启动，`cache` 只由 Studio 写）。 |
| dry-run 后 11:58 | 1752 | +2 | `migration-logs\2026-11-18_11-58-14\{report.json, 迁移报告.md}` —— dry-run 的设计内报告 |
| 收尾 12:04 | 1752 | 0 | 聚合 SHA256 `ef95a25b…3d2` 与 11:58 完全一致（D7-3 未污染真实 home） |

> 顺带登记（**非本批缺陷，但值得记**）：dev 与 release **共享项目库**，同机并行时 dev 会动 release 的缓存。D6 的「隔离」只覆盖端口/运行锁/userData，**不覆盖项目库缓存**。

## 9. 其它观察项

| 编号 | 观察 | 影响 | 处置 |
|---|---|---|---|
| **BUG-002** 🟡 | `--dry-run` 会写 `migration-logs\<时间戳>\{report.json,迁移报告.md}`（源码 `migrate-t1.mjs:14-17,24` **明确写「每次运行（预演也是）都会留报告」**） | 判据「目标目录零写盘」按字面不成立；但**用户数据/项目零写入**，报告落在自己的 `migration-logs`，且源码有文档 | 建议把判据改为「**不写用户数据与项目，只写自身 `migration-logs`**」，而不是简单判 FAIL（本轮我按「无用户数据变更」判 PASS） |
| **OBS-003** 🟡 | 本次生成的 `%APPDATA%\HHAIStudio\bin\openfilm.cmd` 只带 `PLAYWRIGHT_BROWSERS_PATH` / `PATH` / `ELECTRON_RUN_AS_NODE` / `OPENFILM_NO_UPDATE_CHECK`，**没有** 0.3.2 轮判据列的 `OPENFILM_HOME`/`OPENFILM_SHARED_HOME`/`OPENFILM_LIBRARY`/`OPENFILM_STUDIO_PORT=4748` | 但 `openfilm doctor` 正确解析出 `Data ~\.hhai-studio`、`Projects ~\.hhai-studio\projects`，说明端口/home 已改为运行时解析 | 判据口径需 solution-architect 确认后更新，**不得**据此判缺陷 |
| **OBS-004** 🟡 | 任务书的 `resources\tools\migrate\` 与实际 `tools\migrate\` 不符 | 若后续按任务书路径核验会误判「五件缺失」 | 已在本报告 §4 修正 |
| **OBS-005** 🟡 | dev 与 release 共享 `~\.hhai-studio\projects` | 同机并行时互相影响缓存（见 §8） | 记录，不修 |

## 10. 回归要求（修完 BUG-001 后）

**第 0 步（新增，装上之前先判死活）**：拿到新包先跑「包体检」，**不通过就不要装、不要进 D1~D8**：

```
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio-evidence\20261118-d1d8\tools\preflight-package.ps1 `
  -Setup "<新包路径>\HHAIStudio-Setup-x64.exe" `
  -ToolsDir "D:\HHAiStudio-evidence\20261118-d1d8\tools" `
  -IconBaseline "D:\HHAiStudio\qa\stage1\fixtures\brand-icons\HHAIStudio.ico" `
  -ExpectSize <字节数> -ExpectSha <SHA256> -ExpectMTime "<yyyy-MM-dd HH:mm:ss>"
```
五项：① 指纹 ② **分包静态导入可达性**（v2 审计，BUG-001 同类缺陷在此被抓）③ 无更新残留 ④ 迁移五件 ⑤ EXE 图标。
> 该脚本已在**本报告的坏包实体**上做过端到端验证：`[3/5]` 精确报出 `sfx-semantic.mjs -> ../ui/src/…/similarity.ts` 并 `RESULT=FAIL / exit 1`，`[4/5][5/5]` PASS —— 即它对该红的地方会红、对该绿的地方不误伤（日志 `logs\preflight-on-bad-package.txt`）。

1. 由 `g2-update` **重建后再验**，指纹**重新核对**（新包 ≠ 本包，D1~D8 结论不继承）。
2. **必须重跑全量 D1~D8**，不得只补 D1/D2。重点补：
   - D1 窗口标题 + 10 秒存活（用**干净环境**启动，先清 `ELECTRON_RUN_AS_NODE`）；
   - D2 `/api/health` 的 `version=0.4.0` + `product`；
   - D3 `run.json` 的 pid/origin/key；
   - D5 `openfilm doctor` 出现 `✓ Studio 0.4.0 at http://127.0.0.1:4748 (the desktop app's)`；
   - D6 `run.json` 自清理 + 端口释放（可顺带验「dev 4757 共存」）；
   - D8：**字节级四段在新包上重跑比对**（新 exe / 新安装器 / 卸载器 / 新 `app.asar` 内品牌资源）；视觉四位按 team-lead 裁定记为「环境限制，待用户目视」，**不阻塞判定**。
3. D7 与 D4 本轮已通过且与本次改动无耦合，回归时**仍需重跑**（保持「同一包上整条复验」的原则）。
4. 强烈建议把 `asar-import-audit.mjs` 接进 `release.mjs` 的打包后断言，**让这类缺陷在构建期就红**。

## 11. 证据清单

```
D:\HHAiStudio-evidence\20261118-d1d8\
├─ baseline\   installer-fingerprint.txt, install-result.txt,
│               openfilm-files.csv, hhai-studio-files.csv, registry-uninstall.txt,
│               prelaunch-log-sizes.json
├─ after\      openfilm-files.csv, openfilm-files-final.csv, hhai-studio-files.csv,
│               registry-uninstall.txt
├─ logs\       repro-server-main.txt        ← 最小复现：包内 server 入口 EXIT=1
│               repro-sfx-semantic.txt      ← 最小复现：单模块 import 失败
│               asar-import-audit.txt       ← v1 审计（⚠️ 有假阴性，仅留作对照，勿用）
│               asar-import-audit-v2.txt    ← v2 审计（unpacked+AST，坏包上抓到真实缺失 MISSING=1）
│               d7-1-byte-compare.txt       ← 五件逐字节比对
│               d7-2-dryrun-output.txt      ← 预演输出全文
│               d7-2-hhai-{before,after}.csv, d7-2-openfilm-{before,after}.csv
│               d7-3-failbranch-output.txt  ← 失败分支 exit 7
│               d5-openfilm-doctor.txt      ← CLI doctor 输出
│               d8-4-asar-brand.txt         ← asar 品牌资源哈希
│               preflight-on-bad-package.txt ← 包体检在坏包上的端到端验证（该红处红）
│               app-stdout.txt / app-stderr.txt / launch2-*.txt
├─ d7-3-failtest\ , d7-3-target\            ← D7-3 隔离件（假下游脚本）
└─ tools\      snapshot.ps1, reg-snapshot.ps1, launch.ps1,
                asar-scan.mjs, asar-import-audit.mjs(v1,勿用), asar-import-audit-v2.mjs,
                asar-brand-check.mjs, ico-compare.mjs, peek.mjs
```

---

## 12. 重建包 **7d1e6e84** 复验 · 阶段一：可继承项取证（2026-11-18 12:22 ~ 12:45）

> **背景**：BUG-001（§5）由 dev-semantic 修复（`cosine.mjs` 落 server 侧）、g2-update 重建为 `7d1e6e84`。team-lead 裁定：7d1e6e84 因 whats-new 旧文案被标 `VOID-copy-7d1e6e84` 不能作交付包，但其**与文案零耦合的取证结论可继承**到最终包（两者源码差异仅 `whats-new.ts` 15 条文案字面量）。本节即该批可继承证据；**最终判定等新指纹的增量复验**（见 §13 计划）。

### 12.0 被测对象与安装（覆盖安装，同时验了升级路径）

| 项 | 实测 | 判定 |
|---|---|---|
| 指纹 | 491,935,510 B / `7D1E6E84A028C299A057CAD152C8CCAA1D57ACE2F6906F3454E61EAFAD6AF8F1` / 2026-11-18 12:16:57（.918）——**与任务书逐项一致** | ✅ |
| **preflight 五项** | 指纹 3/3、**分包静态导入可达性 PASS（ASAR_FILES=14390 / UNPACKED=2385 / 204 模块 / 516 条静态相对导入 / MISSING=0 / 零跳过 / 零解析错误）**、yml=0、迁移五件、EXE 图标 7/7 → **RESULT=PASS exit 0**（`logs\preflight-7d1e6e84.txt`） | ✅ **闸门绿，放行安装** |
| 覆盖安装 | `INSTALL_EXIT=0 / 111.2 s`；文件数 2795 → **2796**（+1 = `cosine.mjs`）；asar 108,913,573 → **108,913,825**（+252 B）；exe mtime 11:25:20 → **12:16:50**、sha `B3E870CD…` → `43D98381…`；yml=0（`baseline\install-result-7d1e6e84.txt`） | ✅ 升级路径正确替换 |

### 12.1 D1 / D2 / D3 / D5（功能基线证据，12:39 实跑）

> 取证方式说明：本机 `reg.exe` 黑名单会在应用启动 ~5 s 时打断我的进程树（§3），故在**单次调用内**抢时间窗完成测量（12:39:04 起）。

| # | 检查项 | 实测 | 结论 |
|---|---|---|---|
| **D1** | 启动出进程 / 窗口标题 | **t=600 ms 即 4 个进程、主窗口标题恰为 `HHAIStudio`**（不是 Dev）；随后 5 进程；**在调用量测窗口内存活 9 s**（第 10 秒被本机策略中断，非应用退出） | ✅（10 s 完整计时待最终包补，判据见 §13） |
| **D2** | 4748 服务 | 4748 LISTEN=1；`GET /api/health` → **200** `{"product":"openfilm-studio","version":"0.4.0","home":"15e22404…","filmOrigin":"http://localhost:4749","app":true}` —— **`app:true` 证明这是应用自己 fork 的 Studio**（非我手起的独立进程）；4747 全程拒绝 | ✅ **version=0.4.0 进了包** |
| **D3** | 运行锁 | `~\.hhai-studio\run.json` = `{"pid":46960,"origin":"http://127.0.0.1:4748","filmOrigin":"http://localhost:4749","key":"c0662336…"(48 字符)}`；`~\.openfilm` 五次快照聚合 SHA256 全部 `a8bd7649…1169e07` **零改动** | ✅ |
| **D5** | CLI | `openfilm doctor`（包内 CLI）→ `✓ HHAIStudio 0.4.0`、`✓ Studio 0.4.0 at http://127.0.0.1:4748`、`✓ Data ~\.hhai-studio`、`✓ Projects ~\.hhai-studio\projects`（`logs\d5-openfilm-doctor-7d1e6e84.txt`） | ✅ |
| — | **BUG-001 关闭确认** | 装包启动**不再出现** `ERR_MODULE_NOT_FOUND`（对照 §5 日志）；`server/cosine.mjs` 随包（+1 文件） | ✅ 修复在包内生效 |

### 12.2 D4 / D7 / D8（与文案零耦合，team-lead 裁定可继承）

| # | 结论 | 关键证据 |
|---|---|---|
| **D4** | ✅ PASS | 安装目录 `*.yml/*.yaml` = **0**；`app.asar` 14390 条目中 `electron-updater / latest.yml / app-update` 命中 **0**（`logs\d4-updater-scan-7d1e6e84.txt`）；`~\.hhai-studio\update.json` len=45 / mtime `2026-11-17T09:26:02Z` / sha `ECC0A6EC…` **与动手前逐字节一致** |
| **D7-1** | ✅ PASS | 新包 `tools\migrate\` 五件与源 SHA256 全等（`logs\d7-1-byte-compare-7d1e6e84.txt`：`CD9EFBB0…`/`CD4AC884…`/`88E45D1B…`/`8F3CC5B5…`/`6D8C9479…`） |
| **D7-2** | ✅ PASS（修正口径） | `--dry-run` exit 0 / 2 s / 打印待迁清单与 3 处冲突清单；`~\.hhai-studio` 1761 → **1763**：**added=2（全部 `migration-logs\2026-11-18_12-38-16\{report.json,迁移报告.md}`）removed=0 changed=0**；`~\.openfilm` 574 文件聚合 `a8bd7649…` 前后一致。**用户项目/素材数据零写入**（判据见 §9 BUG-002） |
| **D7-3** | ✅ PASS | 隔离件（真入口 + 假下游 exit 7）：**EXIT=7**（0.6 s）+【迁移未完成】两行；写入仅落在 `--target` 隔离目录；真实 home 保持 1763（`logs\d7-3b-failbranch-output.txt`） |
| **D8** | ✅ PASS（字节级四段） | ① 安装目录 `HHAIStudio.exe` 7 条 `RT_ICON` 逐条字节 = R1 ② **安装器（artifacts 副本，先验 sha=7d1e6e84 后比对）** 7 条全等 ③ 卸载器 exe 7 条全等 + `uninstallerIcon.ico` 图像集合一致 ④ `app.asar` 内 8 条品牌资源全命中 R1、旧标 0（`logs\d8-7d1e6e84.txt`）。视觉四位按 §6 注 D8 的裁定记「环境限制，待用户目视」 |

### 12.3 P0-5 附加验证（TTS 能力实况）

| 项 | 实测 | 判定 |
|---|---|---|
| 引擎随包 | `resources\runtime\audiocpp\` = **22 文件**（`audiocpp_cli.exe` 86,267,392 B + ggml/vcruntime DLL），与 P0-5 自测清单一致 | ✅ |
| `/api/local-models`（带 key） | 200：`birefnet-lite installed:true on:true builtIn:true`；`ace-step-1.5-turbo installed:true`；`stable-audio-3-small-sfx installed:true`；whisper×2 未装（`logs\p05-local-models.json`） | ✅ 抠图/音乐/音效可用 |
| **`/api/voices`** | 200 → **`{"voices":[]}`**；安装目录与 `~\.hhai-studio` **均无 .gguf**；包内 `library\models\` 只有 birefnet-lite / multilingual-e5-small / onnxruntime —— **MOSS-TTS-Nano 权重未随包**（193,343,328 B 的 gguf 只在仓库 `packages/openfilm/library/models/`，release.mjs:184-204 只搬 cutout 模型） | ⚠️ **TTS「开箱可用」在本包不成立**：首次使用需先下载权重。是否为预期设计（对标 e5 的按需下载）请 team-lead/g2-tts 拍板 —— **不判 P0-6 阻断**，已单独登记为 OBS-P05-01 |
| 附注 | `moss_tts_nano` 不出现在 `/api/local-models` 是**设计使然**（`local-models.mjs:22`：tts/clon 属「本机引擎」另列 voices 线，不在库模型列表）——不是缺陷 | — |

### 12.4 工具链更新（随本节交付）

- `preflight-package.ps1`：新增 mtime **秒级容差**比较（v1 用 `-eq` 精确到 tick，把 12:16:57.918 误判为不等——本节首跑就误红过一次好包，已修并复跑为 PASS）。`.ps1` 必须 UTF-8 with BOM。
- `updater-scan.mjs`：包内 updater 条目扫描（D4 断言用）。
- 报告 §13 的回归判据保持不变；**最终判定 = §13 增量复验通过后改为 PASS**。



---

## 13. 最终交付包增量复验计划（等新指纹）

**最终交付包 = 下一轮重建的新指纹**（源码含新 whats-new 文案）。增量复验只做：

1. preflight 五项（新包）→ 绿才装；
2. 覆盖安装（再验一次升级路径）；
3. **D1**：清 `ELECTRON_RUN_AS_NODE` 后启动，进程 10 秒不消失 + 窗口标题 `HHAIStudio`；
4. **D2**：`/api/health` 200 且 `version=0.4.0`；
5. **文案比对**：新产物 `app.asar` 含 `四类音频能力开箱即用`、不含 `四类音频能力开箱可用`；
6. locale 门禁 `-Product <新 win-unpacked>` → 0；
7. **D3**：`~\.openfilm` 与基线逐字节一致（第六次快照）；
8. 报告写明：**D4/D7/D8（及 D1/D2/D3/D5 的功能基线）继承 §12 结论**，唯一差异为 3 条 whats-new 文案，由产物字符串比对 + locale 门禁证明。

**当前验收状态：🟠 未定案 —— 等新指纹增量复验；7d1e6e84 上功能基线已全绿（§12），原 BUG-001 已关闭。**

---

## 14. **f2ee03a3 终验（2026-11-18 13:05 ~ 13:30）—— 最终交付包** ✅

> 源码 delta（相对 7d1e6e84，共两处）：① `whats-new.ts` 3 条文案改简短（15 处字面量）；② moss 权重随包（`release.mjs` 2e3 段 + `local-weights.mjs` `weightRoots()` 链尾加包内根）。两处均由产物级比对与门禁证明（team-lead 构建期已验，本节在**装到用户盘的那份**上复验）。
> **整体判定：🟢 PASS（有条件）** —— 条件项：① D6 应用优雅退出、② D8 视觉四位，均按裁定列为**用户目视/操作项**（见 §14.6）。

### 14.1 指纹核对与 preflight（第 1、2 项）

| 项 | 实测 | 判定 |
|---|---|---|
| 指纹 | **674,929,422 B / `F2EE03A30C12CC62A5CFA1F6BF177F469CADCA856D9106804A49372CF48A8289` / 2026-11-18 13:03:39（.753）** 与任务书逐项一致 | ✅ |
| **preflight 五项** | 指纹 3/3、**MISSING=0**（ASAR_FILES=14395 / UNPACKED=2390 / 204 模块 / 516 条静态导入 / 零跳过零解析错误）、yml=0、迁移五件、EXE 图标 7/7 → **RESULT=PASS exit 0** | ✅ 闸门放行 |

### 14.2 覆盖安装（第 3 项升级路径，第三次验证）

`INSTALL_EXIT=0 / 242.6 s`；文件数 2796 → **2801**；exe mtime → **13:03:30**；asar 108,913,825 → **108,920,959**；**`moss-tts-nano-100m-q8_0.gguf` 随包落位**（`app.asar.unpacked\node_modules\openfilm\library\models\moss-tts-nano-100m\`，**193,343,328 B / sha `823B0DE6…`** 与清单一致）；yml=0。（`baseline\install-result-f2ee03a3.txt`）

### 14.3 D1 / D2 / 文案 / 门禁 / D3（第 4、5、6、7 项）

| # | 结果 | 证据 |
|---|---|---|
| **D1** | ✅ 清 `ELECTRON_RUN_AS_NODE` 后启动：**t=600ms 主窗口标题恰为 `HHAIStudio`**（9 进程峰值）；**10.2s 时仍存活**（i=34/34 循环跑满，未中途消失）；4748 LISTEN | `logs\d1-f2ee03a3.txt` |
| **D2** | ✅ `/api/health` **200** `{"product":"openfilm-studio","version":"0.4.0","home":"15e22404…","filmOrigin":"http://localhost:4749","app":true}`；4747 全程拒绝 | `logs\d2-health-f2ee03a3.txt` |
| **文案比对（装后那份 asar）** | ✅ 新句 `四类音频能力开箱即用` = **1** 处；旧句 `四类音频能力开箱可用` = **0**；旧句式开头 `AI 音乐、AI 音效` = **0** | `logs\whats-new-check-f2ee03a3.txt` |
| **stage1 门禁** | ✅ 仓库侧全量复跑：**PASS exit 0**（核心全过，1.6/1.7.7 三项待外部补测 = 无运行实例的正常跳过）；产物级 locale=0 由 team-lead 构建期已验 + 本节装后 asar 字符串比对双重覆盖（注：`verify-stage1.ps1` 无 `-Product` 参数，产物级以字符串比对为准） | `logs\stage1-gate-f2ee03a3.txt` |
| **D3** | ✅ `~\.openfilm` **第七次快照**：574 文件 / 聚合 `a8bd7649…1169e07` —— 七次全部一致，**逐字节零改动** | `after\openfilm-files-f2ee03a3.csv` |

### 14.4 TTS 开箱（第 8 项，P0-5 收口）✅

> 前置：不设 `HHAI_SFX_WEIGHTS` / `HHAI_AUDIOCPP_DIR`（实测均为空）；权重由 `weightRoots()` 链尾的**包内根**命中；引擎由 `engineCandidates()[0] = <resources>\runtime\audiocpp` 命中。运行形态：打包 exe（`ELECTRON_RUN_AS_NODE=1` 跑包内 `server/main.mjs`，`process.resourcesPath` 指向安装目录 —— 与应用 fork 的 Studio 同包同代码同权重；GUI 侧 D1/D2 已在 14.3 单独证明）。

| 步骤 | 结果 |
|---|---|
| `GET /api/voices`（前） | `{"voices":[]}` |
| **`POST /api/local-models/generate`** `{folder:<qa-tts-test 项目>, verb:'tts', text:'你好，这是 HHAIStudio 零点四点零的开箱语音合成测试。', reference:'assets/voice-ref.wav', model:'moss_tts_nano'}` | **200 / 5.7 s** → `{engine:'audiocpp', model:'moss_tts_nano', seconds:5.76, path:'assets/audio/vo/vo-20261118-1317.wav', saved:'saved/generated/vo-20261118-1317.wav'}` |
| **ffprobe 产物**（`~\.hhai-studio\saved\generated\vo-20261118-1317.wav`，1,105,964 B） | `pcm_s16le / **48000 Hz** / **2 channels** / 5.76 s` |
| **非静音判定** | `mean_volume=-24.8 dB / max_volume=-3.4 dB` → **非静音** ✅ |
| 判定 | ✅ **「装完即用，不需要用户手动放引擎或权重」在真实包上成立**（P0-5 验收标准达成） |

> 口径备注：① `moss_tts_nano` 不在 `/api/local-models` 列表是设计使然（`local-models.mjs:22`：tts/clon 走 voices 线）；② 纯 `tts` 不产生音色，`/api/voices` 保持空列表**不是缺陷**；③ TTS 必须带 `voice` 或项目内 `reference`（错误码 `voice-missing` 的提示正确引导）—— 本次用项目内 6.16 s 参考音频（复用 g2-tts 自测样本）走通零样本路径；④ 测试项目 `qa-tts-test` 验后已删除，`saved/generated` 产物保留作证据。

### 14.5 D8（最终包字节级四段）✅

安装目录 exe / **安装器（不可变副本）** / 卸载器 exe + `uninstallerIcon.ico` / `app.asar` 品牌资源 —— **全部逐字节等于 R1**，旧标命中 0（`logs\d8-f2ee03a3.txt`）。视觉四位：按裁定记「环境限制，待用户目视」。

### 14.6 D6 与条件项

- **优雅退出（server 级）已证**：`POST /api/quit` → 200 → 进程全退、4748 释放、**`run.json` 被自清理**（`Test-Path` = False）。**应用级**优雅退出（用户点 × 关窗）+ **D8 视觉四位** = **用户目视/操作项**（出包回执写明：装完双击启动看一眼图标；关一次窗口确认无残留）。
- 终态残留核查：进程 0、4747/4748/4749/4757 LISTEN=0、run.json 不存在；注册表 HKCU Uninstall **28**（只多本产品一条 `HHAIStudio 0.4.0`）、HKLM **134**、WOW **195** 无增删，`HHAISFX` 未触碰。
- 安装**已保留**：`%LOCALAPPDATA%\Programs\HHAIStudio`（ProductVersion 0.4.0）；卸载命令 `"%LOCALAPPDATA%\Programs\HHAIStudio\Uninstall HHAIStudio.exe" /currentuser`。

---

## 最终验收结论

> **🟢 PASS（有条件）—— 最终交付包 = `f2ee03a3`（674,929,422 B / SHA256 f2ee03a3…8289）**
> - D1 ✅（启动 10s 存活 + 标题 HHAIStudio）／ D2 ✅（4748/4749、health 200 version=0.4.0、4747 拒绝）／ D3 ✅（run.json、上游七次快照零改动）／ D4 ✅（无更新残留）／ D5 ✅（doctor 连 4748）／ D7 ✅（布局/干跑/失败分支）／ D8 ✅（字节级四段）／ **TTS 开箱 ✅（48kHz 立体声非静音）**
> - 条件项（不阻塞出包，转用户目视/操作）：① D6 应用优雅退出（server 级自清理已证）② D8 视觉四位（字节级四段已证）
> - 历史轨迹：BUG-001（cb588f8d 阻断）→ 修复 → 7d1e6e84（功能基线全绿，因文案 VOID）→ **f2ee03a3（终验 PASS）**。
