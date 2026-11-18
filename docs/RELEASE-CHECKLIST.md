# HHAIStudio 发布前检查清单（Release Checklist）

> **性质：发布流程项 —— 与「服务解耦暂缓」无关，不随暂缓搁置。**
> 负责人：架构师（bot_3feb9e0dcb66）｜日期：2026-11-16
> 适用范围：HHAIStudio 第一个正式版（release 渠道，flavor = `release`）
> 依据：`docs/PHASE2-SERVICE-DECOUPLING.md` §13（安装器身份隔离）、§13.4（回归 16 项）、§13.5（旧 appId 迁移策略）、§13.7（验收 8 处）；`docs/PHASE2-RELEASE-ISOLATION-REVIEW.md` §0.2（洞的状态）；口径文件 `docs/brand-scope/BRANDING-SCOPE.md` §2.5 / §6（R1 图标规格）
> **范围**：本清单只管**发布流程**，**不含阶段2「服务解耦」的任何排期** —— 该子项按业务方决定**维持暂缓**（不立项、不排期），口径以口径文件 §3.1 的澄清为准。
> **用法**：每项都要有**执行人 + 证据**（构建日志 / 命令输出 / 截图）才算勾选；**未勾选的 ❌ 阻断项不得发版**。
> **行号说明**：本清单的行号是 **2026-11-16 20:1x 重新核对当前文件**的结果。`release.mjs` 被并行编辑过多次 —— 解耦方案 §13.7 记的 `appId:191/194`、本清单上一版的 `:199` **均已作废**，现为 **`:207`** —— **以本清单为准**。

---

## 0. 结论：现在能不能发版

**不能。** 4 个洞已全部闭合、阶段1 隔离主线已收口、**G-4 迁移入口已闭环**、**G-8（R1 图标重建）已完成**，但发布流程上**还剩 1 个发版硬阻断（G-2 旧 appId 清理 —— Windows 工程实现已闭、真实上游机器 W4 待复核）**，外加若干发版前必办项，以及业务方待办（P1/P2/P3，**不是工程阻断**）：

> **G-4 已闭环**（2026-11-16 19:53 实测通过）：随正式包在安装目录 `tools\migrate\` 分发五件 —— `迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs` / `migrate-library.mjs` / `migrate-openfilm-data.mjs`；入口用**打包 app 自身当 Node**（`electronFuses.runAsNode` + `ELECTRON_RUN_AS_NODE=1`，用户无需另装 Node）；安装布局内三种情形实测**退出码 0**（无事可做 / `--dry-run` 零写盘 / `--yes` 演练），**真实 home 与上游目录零改动**。
>
> **产物指纹口径：以每次重建后实测为准，不在本清单写死。**
> - 当前磁盘实测（2026-11-17 **05:06:00** 产出，R1 图标 + G-2 接线）：`313,600,554 / EF99E4A3…EDC14D`，副本 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（+ 同目录 `…-g2.sha256.txt` 旁注）。
> - 已作废：`313,598,820 / 26181ABF…DF238`（R1 图标但未接 G-2）、`313,744,499 / 980C0A0D…EB775`（旧图标）、`313,600,215 / B136385B…`（更早）、`313,270,309 / 384F88A5…`（更早）。**作废原因统一为：包被重建覆盖，同路径被覆盖、磁盘不留旧包。**
> - **下次重建后**：重新回填指纹，并让 QA 对新包复跑 D1~D8（旧包结论**不自动继承**）。
>
> **阶段1 门禁当前计数（2026-11-17 08:0x 实跑，`qa\stage1\verify-stage1.ps1`，退出码 0）**：核心 **1.1~1.9 共 52 项（T04 后实测：55 条 = 50 PASS / 2 WARN / 3 SKIP，见 qa\stage1\.last-run-20261117-135334.txt） = 50 PASS / 0 FAIL / 2 WARN**；附加风险 **12 行 = 7 PASS / 5 WARN**。
> - **两条核心 WARN 是预期的，不得改成 FAIL**：**1.7.4**（代码标识符，属口径 ③ 有意保留）、**1.9.6**（docs 矢量字标待补，按口径只 WARN、不阻塞发版）。
> - ⚠️ **1.7.7 必须带 `-StudioKey`**：Studio 在线而未传 key 时 `/api/desktop` 返 401，该项只在「Studio 不可达」时才 SKIP → 会给出**假 FAIL**；已修（脚本自动从 `run.json` 取 key 并校验 `origin` 端口一致，缺失记 SKIP 不记 FAIL）。
> - 📌 **T04 新增「产物只含 zh-CN」门禁项后，本计数将更新** —— **以 QA 实跑值为准，由 QA 同步回填**，**不得沿用 52 项**（对应本清单 §13 的 L-4②）。
>
> **G-2 仍是唯一的发版硬阻断，但性质已变。** **Windows 侧工程实现已闭** —— `apps\desktop\scripts\installer.nsh`（NSIS include，`customInit` 钩子，**写任何新文件之前**执行）+ `release.mjs` 的 `nsis.include` 接线；QA 以**假旧态**实跑 **14/14 全过**（三形态假旧卸载项全检出、旧项静默卸载且保数据、W4-1~W4-6 全 PASS、4748 已释放、机器无残留）。**但真实装过上游 OpenFilm 的机器上的 W4 仍未复核** → **状态不得标已闭，仍为发版硬阻断，直至 W4 验通**（执行步骤见 §2.1 与 §3 的 W4）。**macOS 侧脚本已实现但未在 macOS 验证**（`remove-old-openfilm-app.sh` + 自检 14/14 过；本机无 macOS、首启未接线）→ 如实记为「未验证」，发版说明仍按「先卸载旧版再安装新版」写。
>
> **另有一组「发版前置」（非硬阻断）**：**音频域**（本机音频能力线，**不随「服务解耦暂缓」搁置**）—— 模型下载源域名、抠图是否可依赖上游域名、AI 音乐最低机型档位三项待业务方拍板，另有 TTS 权重未就位与「三态分列」的写法要求 → 见 **§12**。

| Gate | 内容 | 当前状态 | 责任人 |
|---|---|---|---|
| **G-1** | 安装器身份隔离闭环（§13.7 的 4 项未闭项） | ⚠️ **4 项未闭** | 运维部署 / 产品文档 |
| **G-2** | **旧 appId 清理**（§13.5：Windows 旧卸载项 + macOS 旧 .app） | ⚠️ **Windows 工程实现已闭**（`installer.nsh` + `nsis.include` 接线；QA 假旧态实跑 14/14 全过）→ **⛔ 真实上游机器 W4 待复核，仍为发版硬阻断**；macOS 侧**脚本已实现但未在 macOS 验证**（`remove-old-openfilm-app.sh` + 自检 14/14 过；本机无 macOS、首启未接线） | 运维部署 + 桌面端开发 |
| **G-3** | 发布地址与更新源（`--feed`、Studio「下载桌面版」链接） | ⚠️ **当前口径：不带 `--feed` 即合规**（自有更新地址尚未确定，产物 `feed: none`，源码构建不查更新）；**将来要提供自动更新/下载入口时才必须带 `--feed=<自有地址>`** —— 对应业务方待办 **P1**（§11） | 运维部署 |
| **G-4** | **数据迁移对终端用户可达** | ✅ **已闭**（2026-11-16 19:53 实测通过）：随包分发 `tools\migrate\` 五件；入口用打包 app 自身当 Node（无需另装 Node）；安装布局内三种情形实测**退出码 0**、真实 home 与上游目录**零改动**（详见 §6.3） | — |
| **G-5** | 白标化 0 残留 + 官网外链下线 | ⚠️ 主体已完成；**Studio 下载入口已闭**（无地址即 `available:false` 且不开浏览器）；剩余 D-04（ADV-15 WARN，真实服务商地址）+ P3b/P4 | 前端 / 后端开发 |
| **G-6** | §13.4 回归 16 项 | ⬜ 待执行 | 运维部署 + 桌面端开发 + 架构师 |
| **G-7** | 迁移脚本 4 项发布前硬化 | ✅ **已闭**（2026-11-16 13:5x 落地；架构师源码级 + 实跑复验通过） | — |
| **G-8** | **R1「波形剪切版」品牌图标** | ✅ **仓库侧已闭 + 正式包已重建**（2026-11-17 05:06:00，`313,600,554 / EF99E4A3…EDC14D`；QA 已在新包上整条复跑 D1~D8 通过，图标四段字节级 7/7 全过）；⚠️ 极小尺寸专用图与矢量版待补（**不阻塞**，见 §1.13） | 业务方出图（余项） |

---

## 0.1 发版前必办（8 条 · 2026-11-18 更新 · **本节为发版放行的权威清单**）

> 📌 **本节取代**原「发版前必办」4 条写法（原 4 条见 `deliverables\software-company\总回执单-18项任务及v04-P3新增删减-2026-11-18.md` §6，该节已改为指向本节）。
> **新增条目的来源**：`docs\REVIEW-2026-11-18.md`（独立复核：2 个 P0 / 3 个 P1 / 4 个 P2）+ 三批回执单的签收口径问题。
> **用法**：每条都要有**执行人 + 证据**才算完成；标 ⛔ 的**未完成不得发版**。

| # | 发版前必办 | 当前状态 | 判据 / 证据 | 责任人 | 阻断性 |
|---|---|---|---|---|---|
| **1** | **备份文件不随包出厂**（复核 P0-1）—— `packages\openfilm\package.json` 的 `files` 增补 `!src/**/*.bak-*`、`!studio/server/**/*.bak-*`、`!src/**/*.test.mjs.bak-*`；备份迁出仓库并留索引 | ⛔ **未处理** —— 全仓 **139 个** `.bak-*`，其中 **105 个在 `packages\openfilm\` 内**；`files` 只列了 `src` + `!src/*.test.mjs`，`src\*.mjs.bak-*` 会被 `npm pack` 带走 → 进安装包 | `npm pack --dry-run`（在 `packages/openfilm` 下）文件列表中 `*.bak-*` 计数 = **0**；安装包 `app.asar` 内 `*.bak-*` 计数 = **0**；仓库内 `.bak-*` = 0（迁移清单 `qa\backups\<日期>-backup-index.md`） | 运维部署 | ⛔ 阻断 |
| **2** | **品牌链接常量层白标化 + 更新日志外链**（复核 P0-2）—— `studio\ui\src\lib\brand-links.ts:12` 的 `site:'openfilng.dev'` 与 `changelogUrl` 指上游 GitHub 为**活渲染点**；`WhatsNew.tsx:92`「更新日志」按钮直达上游 GitHub | ⛔ **未处理** —— ADV-15 判据只扫中文词、**扫不到 URL 字面量**（盲区）；去 `.bak` 后全仓仍有 20+ 处 `openfilng.dev` 命中 | 新增门禁项「用户可见 href 域名白名单」：**故意植入一个上游域名 → 门禁 FAIL**，移除 → PASS；白名单门禁 0 命中 | 前端开发 + 测试工程师 | ⛔ 阻断 |
| **3** | **一次重建正式包**（一切齐活，同一次内完成）—— 版本号 → **0.4.0**（`apps\desktop\package.json` + lockfile 同步，`release.mjs` 的 lockfile 断言要过；**不用 prerelease**，会让 electron-updater 稳定通道失效）+ **P1** `--feed=<自有更新地址>` + **P2** 签名 + 中文-only 构建开关 + 音频域 + P3 音效库/语义检索 | ⛔ **未重建** —— 当前包 `EF99E4A3…EDC14D`（2026-11-17 05:06:00）**不含 v0.4 与 P3 任何改动** | 新产物指纹实测值（字节 + SHA256 + 时间戳）；构建日志显示 `feed:` 指向自有地址；`app-update.yml` 内 `publisherName` 存在 | 运维部署 | ⛔ 阻断 |
| **4** | **重建后全套复验** —— D1~D8（**D8 含图标六位核对**）+ G-2 假旧态 14 项 + 阶段1 门禁 `qa\stage1\verify-stage1.ps1`（`-StudioPort` + **`-StudioKey`**）+ 中文-only `qa\locale\verify-locale-only.ps1`（新包下 8 项冻结产物提示应归零）+ 抠图 / 语义 / e5 自检 | ⛔ **待执行** | **只引机器可读快照路径 + 时间戳**（`qa\stage1\.last-run-<yyyyMMdd-HHmmss>.txt` 等），**不在正文手抄 PASS/FAIL 计数**；旧包结论**不自动继承** | 测试工程师 + 运维部署 | ⛔ 阻断 |
| **5** | **G-2 真实上游机器 W4**（9 步，= §3 的 W4） | ⛔ **待复核 —— 唯一发版硬阻断** | 须在**真装过上游 OpenFilm 的机器**上执行 §2.1「验证步骤」9 步；本机上游是 **HKLM 全用户安装**，G-2 按设计只扫 HKCU → **本机测不了**；假旧态 14/14 全过**不替代** W4 | 运维部署 + 桌面端开发（需 @Chief 提供机器） | ⛔ **硬阻断** |
| **6** | **真机补测清单**（每轮发版前人工过一遍并留证）—— P3 四项（插入失败态中文提示与 UI 恢复 / 不可达目录浮层提示目视 / 桌面宿主原生选目录 / 断网后已缓存语义可用）+ AI 音乐·音效实机生成；**并覆盖门禁长期 SKIP 的 1.6.1 / 1.6.2 / 1.7.7**（需外部启动 Studio） | ⬜ **未做** | 复用 `deliverables\software-company\U401-P3-closure-acceptance-2026-11-17.md` §4.2 格式；每项回填「已验证 / 未验证 + 日期 + 验证人 + 证据路径」，**未留证一律记未验证** | 测试工程师 + 产品文档 | ⚠️ 建议发版前完成 |
| **7** | **发布库语义检索的远端能力**（复核 P1-3）—— 对**发布库**的可选远端语义检索会把**搜索词**发往 `openfilng.dev`，与对外「素材不上传」的表述有张力；**「我的音效」走本地 e5，不受影响** | ⛔ **未处理** —— 默认配置下存在到 `openfilng.dev` 的请求 | 默认配置下**无到 `openfilng.dev` 的请求**（开关显式化 + 地址可配置）；对外文案写明「发布库语义检索为可选远端能力，**会发送搜索词**，默认关闭」 | 后端开发 + 产品文档 | ⚠️ 对外表述须同批闭环 |
| **8** | **文档回填 + 对外文案口径** —— 重建后把新指纹回填四份文档 + 本清单，旧指纹（`26181ABF` / `980C0A0D` / `B136385B` / `384F88A5`）转「**历史留档（已作废）**」并注明原因（包被重建覆盖）；发版说明写明**抠图模型（约 114 MB）与语义检索模型（约 139 MB）不随安装包发布、首用需下载** | ⬜ **待重建后回填** | 新指纹实测值出现在：`docs\RELEASE-NOTES-0.3.2.md` §2、`docs\部署说明.md` §0.3、本清单 §0、`docs\BRANDING-SCOPE.md`；对外文案两句已落 `deliverables\software-company\HHAIStudio-详情页文案稿-2026-11-16.md` §4.3 / §4.2 | 产品文档 + 运维部署 | ⚠️ 口径项 |

> **仍未闭、不许标完成**（见 §11）：macOS 侧旧 .app 清理（未在 macOS 验证）、真证书（TTS/克隆权重未就位）、R1 小尺寸专用图（业务方出图，团队不得重绘）、自有官网/文档域名（未给）、`product.official.json` 仍在仓库。

### 0.2 签收口径机制（2026-11-18 已落地 · 非发版阻断项，但每轮回执单都要遵守）

| 机制 | 内容 | 落点 |
|---|---|---|
| **回执单模板** | 新建统一模板；**代补录必须标 ③ + 写明来源，不得计入「独立验收通过」**；总览表**必须有「证据等级」列** | `docs\deliverables\TEMPLATE-acceptance-receipt.md` |
| **本轮三份回执单补列** | 总回执单（T01~T18 逐条）、U-401（14 条汇总表）、U-402（五项总览表）均已补「证据等级」列；**T09 = ③ 代补录**（来源 `qa\ai-audio-cutout\HEALTH-REPORT-2026-11-17.md`，**未经独立复跑**），其余 17 项 = ② 独立复检 | 本轮已改（见各回执单 §0/§1.0/§5） |
| **门禁计数只引快照** | 门禁结论**引用机器可读快照路径 + 时间戳**，**不手抄 PASS/FAIL 计数**；门禁计数存在主理人口径与 QA 口径两套，**以快照文件为准** | 模板 §0.2；各回执单 §2.1 引用口径说明 |
| **「可对用户分发」不写在回执单里** | 回执单只回答「代码已实现」与「实测跑通」；**能否对用户分发由本节与发版说明决定** | 模板 §0.3 |

---

## 1. 安装器身份与构建（§13）

| # | 检查项 | 判据 | 位置 | 状态 |
|---|---|---|---|---|
| 1.1 | 安装器 `appId` 与 flavor 同源 | = `dev.hhai.studio`（preview = `dev.hhai.studio.preview`），**不再是上游的 `dev.openfilm.desktop`** | `apps/desktop/scripts/release.mjs:207` | ✅ 已闭 |
| 1.2 | 运行时 AUMID 与安装器一致 | `app.setAppUserModelId(IDENTITY.bundleId)`，Windows 通知恢复 | `apps/desktop/src/main.mjs:67` | ✅ 已闭 |
| 1.3 | Windows EXE 资源全部为 HHAIStudio | ProductName / FileDescription / CompanyName / OriginalFilename / InternalName | `release.mjs:293` | ⬜ 待验 |
| 1.4 | 产物名不含 OpenFilm | `HHAIStudio-Setup-x64.exe` / `HHAIStudio-<version>-<arch>-mac.*` | `release.mjs:188, 202, 236, 246` | ⬜ 待验 |
| 1.5 | 卸载时**不删用户数据** | `deleteAppDataOnUninstall: false` | `release.mjs:201` | ✅ 已闭 |
| 1.6 | 构建护栏：`--official` 与 ours 互斥 | 带 `--official` 构建我们的源码 → 直接 fail | `release.mjs:64, 76-83` | ✅ 已闭 |
| 1.7 | 构建护栏：更新地址不得指向 `openfilm.dev` | `isOurs && updates && UPSTREAM_HOST.test(updates)` → fail | `release.mjs:71, 73, 88-93` | ✅ 已闭 |
| 1.8 | 构建护栏：产物级扫描上游更新源 | `assertNoUpstreamFeed(stage, out)`：扫 staged `product.json` 与 out 下的 yml / product.json，命中即 fail | `release.mjs:269`（调用）、`:307-324`（实现） | ✅ 已闭 |
| 1.9 | `product.official.json` 仍在仓库 | 仍写死上游更新源（护栏能拦住误用） | `release.mjs:85` | ⚠️ **未闭** —— 移出仓库或改名 + 顶部注释「上游遗留，禁止用于本项目」 |
| 1.10 | 协议注册 / 文件关联 | 全仓库无 `setAsDefaultProtocolClient` / `fileAssociations` → 无缺口 | — | ✅ 已闭 |

### 1.11 macOS 未签名构建路径：ShipIt 递归签名（§13.7 第 1 项，**未闭**）

- **问题**：未签名路径下 `adHocSign` 用 `codesign --force --deep --sign -` 递归签整个 `.app`。**`--deep` 对嵌套 bundle 的签名标识符不可靠**（Apple 不建议用 `--deep` 处理嵌套代码）→ 嵌套的 ShipIt helper 签名不完整会在启动时报 "Code Signature Invalid"。
  - 位置：`release.mjs:183`（`afterSign` 钩子）、`:275-277`（`adHocSign` 实现）
- **改法**：先单独签 `Contents/Resources/ShipIt.app`，再签外层。
- **判据**：未签名构建产物启动后**不报** "Code Signature Invalid"。
- 责任：运维部署；验收点 M4。

### 1.12 Windows 安装包未签名（§13.7 第 3 项，**未闭**）

- **事实**：`release.mjs` 注释写明 Windows 尚无代码签名证书 → SmartScreen 首次会拦。
- **不影响**身份隔离，**影响首装体验** → 需产品与法务知情，写进发版说明（见 §9.4）。
- 责任：产品文档。

**签名开关现状（2026-11-17）—— 开关已预置，缺的是真证书**

| 项 | 状态 | 说明 |
|---|---|---|
| 开关 | ✅ **已预置** | `release.mjs:31-33`：构建参数 `--sign=<file.pfx> --sign-pass=<password>`，或环境变量 `WIN_CSC_LINK` + `CSC_KEY_PASSWORD`；签应用 exe 与安装器本身（做法见 `scripts\windows-signing.md`） |
| **无证书路径** | ✅ **已验证不回归** | 不给证书时产物保持未签名、构建不失败，行为与现状一致 |
| **自签测试证书** | ✅ **链路已跑通** | 用自签测试证书走通签名流程 |
| **真证书** | ⛔ **未验** | 真实代码签名证书**尚未采购、尚未用真证书跑过**；`electron-updater` 要在 `app-update.yml` 出现 `publisherName` 后才校验签名 → **静默更新必须先有真证书**（对应 §11 的 **P2**） |

### 1.13 品牌图标 R1「波形剪切版」（业务方 2026-11-16 17:03 交付）

> 规格已登记进口径文件（§2.5「品牌图标规格（R1 波形剪切版）」、§6 的 R1-1 / R1-2）。资源包在业务方目录，仓库侧落点与可回退资产如下。

| # | 类别 | 项 | 判据 | 状态 |
|---|---|---|---|---|
| 1.13.1 | ✅ **已闭** | **仓库侧 10 类落点全部替换** | `build\icon.ico`、`icon.png` / `icon-dev.png`、`logo-1024.png`、studio/ui 与 chat 两处 `brand-logo.png`、6 个 favicon、`icon.icns` / `icon-dev.icns` —— 哈希全部等于 R1 源 | ✅ |
| 1.13.2 | ✅ **已闭** | **dist 重建 + 旧标零残留** | `studio/ui` 与 `shell` 的 dist 已重建；旧「胶片 H 标」零残留；桌面端单测 0 失败 | ✅ |
| 1.13.3 | ✅ **已闭** | **可回退 + 机器可读清单** | 备份 `apps\desktop\build\_icon-backup-r0\`（15 件）+ `_icon-swap-manifest.json`；代码指针一行未改 | ✅ |
| 1.13.4 | ✅ **已闭** | **正式包已以 R1 新图标重建** | 2026-11-17 **05:06:00** 重建：`313,600,554 / EF99E4A3…EDC14D`（副本 `…-r1icon-g2-EF99E4A3.exe`）；旧指纹 `26181ABF… / 980C0A0D… / B136385B… / 384F88A5…` **四版全部作废**（作废原因统一为：包被重建覆盖，同路径被覆盖、磁盘不留旧包）；**QA 已在新包上整条复跑 D1~D8 全通过**（旧包结论不继承） | ✅ |
| 1.13.5 | ⚠️ **建议不阻塞** | **极小尺寸（≤32px）波形垂直仅占板高约 36%**，显空；48px 以下斜切语义丢失 | 需业务方另出一版「**波形垂直占比约 60%**」的**小尺寸专用图**（**团队不得自行重绘**） | ⚠️ 业务方出图 |
| 1.13.6 | ⚠️ **建议不阻塞** | **R1 矢量版待补** | `docs\logo-light.svg` 与 `docs\logo-dark.svg` 仍是旧「OpenFilm 字标」矢量，且 aria-label / title 仍为 OpenFilm（口径 R1-2） | ⚠️ 补矢量版 |

---

## 2. §13.5 旧 appId 清理（**硬阻断 G-2**，用户点名项）

> 背景：安装器 appId 已从上游的 `dev.openfilm.desktop` 换成 `dev.hhai.studio`（`release.mjs:207`）→ **旧版与新版在系统里不再互认**，升级路径会断。

### 2.0 实现状态（2026-11-17 08:0x）—— **Windows 已实现，W4 未闭**

| 维度 | 状态 | 证据 |
|---|---|---|
| **工程实现（Windows）** | ✅ **已闭** | `apps\desktop\scripts\installer.nsh`（NSIS include，`customInit` 钩子，**在写任何新文件之前**执行）+ `release.mjs` 的 `nsis.include` 接线。实现为**纯 NSIS 控制流**（LogicLib 块内 `Goto` 会弄乱栈，第一版翻车过，已修） | 
| **假旧态逻辑验证** | ✅ **14/14 全过** | `qa\g2\verify-g2-legacy-cleanup.ps1`：三种形态的假旧卸载项**全部检出**并静默卸载（**保用户数据**）、旧文件夹清空、注册表只剩我们那一个、开始菜单一条、旧数据 760+574 文件未变、4748 已释放且 4747 未起、机器无残留 |
| **真实上游机器（W4）** | ⛔ **未复核 —— 仍为发版硬阻断** | 本机未装上游 OpenFilm；G-2 按设计只扫 `HKCU`，而真实上游安装可能是 `HKLM` 全用户安装 → **必须在一台真装过上游的机器上跑 §2.1 的验证步骤才算闭环** |
| **macOS** | ⚠️ **脚本已实现，未在 macOS 验证** | `scripts\remove-old-openfilm-app.sh`（只把 `dev.openfilm.*` 的旧 `.app` 移进**废纸篓**、**绝不碰 `~\.openfilm`**）+ 自检 `verify-macos-remove-old-openfilm-app.sh` **14/14 过**；⚠️ **本机无 macOS → 从未在真实 macOS 上执行过**，且**首启未接线** → 如实记为「未验证」，发版说明按「先卸载旧版再安装新版」写（详见 §2.2） |

> ⚠️ **一条已知实现瑕疵（OBS-G2-01，待开发侧订正，不影响行为安全）**：`installer.nsh` 里「新版自己卸载项」的守卫读键名 `dev.hhai.studio`，而 electron-builder 实际写的是 `UUID.v5(appId)`（`3a001937-0365-5e5f-b76f-9e0bda403bae`）→ 该守卫永不命中、日志恒显示「a first install」。**行为仍安全**（旧项只按 4 个已知键 + DisplayName 前缀 `OpenFilm` 匹配；新版 DisplayName 是 `HHAIStudio`，不会误删）。
> 📌 **一条实现认知**：electron-builder 按 `UUID.v5(appId)` 命名卸载项，上游旧版真实键名是 `67b1dd8f-25d8-58aa-a577-930beb76b02a`（**按 appId 查不到**）→ 实现改为**扫 Uninstall 根、按显示名 `OpenFilm` 找**。

### 2.1 Windows：安装器内置"检测并卸载旧版"

| # | 步骤 | 判据 |
|---|---|---|
| 2.1.1 | 新安装器在**安装前**读 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\dev.openfilm.desktop` | 能定位到旧卸载器（NSIS 支持 pre-install 脚本 / 自定义 include 脚本） |
| 2.1.2 | 静默执行旧卸载器 | 旧版目录 `%LOCALAPPDATA%\Programs\HHAIStudio` 被清干净 |
| 2.1.3 | 装新版后检查卸载注册表 | 存在 `dev.hhai.studio`；**不存在** `dev.openfilm.desktop`（除非机器确实装了上游 OpenFilm） |
| 2.1.4 | 检查「应用和功能」 | **只有 HHAIStudio 一条**，没有 OpenFilm |
| 2.1.5 | 升级路径不得断 | 安装目录相同，不做清理就会**覆盖出混合态**（新版文件 + 旧卸载器）→ 2.1.1–2.1.2 必须生效 |

> ⚠️ **本机测不了这条真实路径**：本机没装上游 OpenFilm，**无法在本机实测** —— 因此**它仍不能被标成已闭**，它是发版前的**硬阻断**（**假旧态逻辑已过 ≠ 真实路径已闭**）。
>
> **验证步骤（必须在一台真装过上游 OpenFilm 的机器上执行；这是 W4，见 §3）**：
>
> | 步 | 动作 | 判据（逐条打勾） |
> |---|---|---|
> | ① | 先装**旧版**（`dev.openfilm.desktop`）并确认装上 | 旧版能启动；卸载注册表里有旧条目（键名可能是 `UUID.v5(appId)` 形式，`67b1dd8f-25d8-58aa-a577-930beb76b02a`，**按 appId 查不到**）；「应用和功能」里有一条 **OpenFilm** |
> | ② | **不要卸载**，直接装新版（HHAIStudio） | 安装器在写任何新文件之前静默执行旧卸载器 → 安装过程**不报「目录被占用」**，**不产生混合态**（新版文件 + 旧卸载器） |
> | ③ | 查「**程序和功能 / 应用和功能**」 | **旧 OpenFilm 条目消失**，只剩 **HHAIStudio 一条** |
> | ④ | 查**开始菜单** | **只剩一条**（不能同时看到 HHAIStudio 与 OpenFilm 两个入口） |
> | ⑤ | 查**卸载注册表** | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\` 下**只剩我们那一个**（`UUID.v5(dev.hhai.studio)`），**旧 OpenFilm 键已消失** |
> | ⑥ | 查**端口** | 启动新版后 **4748 监听**（release 端口）、**4747 不监听**（上游旧版已不再占用）；退出后 4748 释放 |
> | ⑦ | 查**旧用户数据** | `%APPDATA%\OpenFilm`、`~\.openfilm`、`~\Videos\OpenFilm`（旧项目库）**仍在** —— 卸载旧版**不得删除用户数据**；同时新版读的是 `~\.hhai-studio`（两套数据互不干扰） |
> | ⑧ | 查**上游旧目录** | 旧安装目录**未被删除**（除旧卸载器自己清的部分外，用户数据一律不动），且**没有混合态残留** |
> | ⑨ | 跑新版 | 新版正常启动；项目库与设置读的是 `~\.hhai-studio`；迁移入口 `tools\migrate\` 五件齐全且 `--dry-run` 零写盘 |
>
> 该机同时是回归项 **W4**（§3）的执行环境：**W4 不通过就不能发版**。**若目标机器的上游是 `HKLM` 全用户安装**，G-2 按设计只扫 `HKCU` → 需人工先卸载旧版，并在发版说明里写明。

### 2.2 macOS：旧 bundle id 的 .app 无法被新版原地更新

| # | 步骤 | 判据 |
|---|---|---|
| 2.2.1 | 发版说明明确「**先删除旧版再安装**」 | 文案见 §9.1 |
| 2.2.2 | 或提供一次性迁移脚本 | 二选一；但**必须有其中之一** |
| 2.2.3 | LaunchServices 视为两个应用 | 旧 `dev.openfilm.desktop` 的 .app 与新 `dev.hhai.studio` 的 .app 共存，各自可启动（回归项 M7） |
| 2.2.4 | 旧 .app 的更新链路 | 两代并存期各走各的 ShipIt（id 不同）→ 两代更新链路要**各自验证** |

**macOS 侧实现现状（2026-11-17 07:3x）—— 脚本已实现，但未在 macOS 验证**

| 项 | 状态 | 说明 |
|---|---|---|
| 清理脚本 | ✅ **已实现** | `apps\desktop\scripts\remove-old-openfilm-app.sh`：只把 `dev.openfilm.*` 的旧 `.app` 移进**废纸篓**，**绝不碰 `~\.openfilm`**（用户数据不动） |
| 自检脚本 | ✅ **14/14 过** | `apps\desktop\scripts\verify-macos-remove-old-openfilm-app.sh`（与说明 `macos-legacy-cleanup.md`） |
| **在 macOS 上实跑** | ⚠️ **未验证** | **本机无 macOS** → 脚本**从未在真实 macOS 上执行过** |
| 首启接线 | ⚠️ **未接线** | 尚未接入安装/首启流程；**发版说明仍按「先卸载旧版再安装新版」写**（§9.1），**不得对外承诺「macOS 会自动清理」** |

### 2.3 不碰用户数据

- 旧版数据在 `~\.openfilm` / `%APPDATA%\OpenFilm`（上游的账号与密钥）**保持不动**，卸载器不删除。
- **不要把 appId 用作数据目录名**（当前不是）→ 否则换 id 会丢数据。
- HHAIStudio 自己的数据在 `~\.hhai-studio`（release）→ 与旧版数据目录天然分离。

---

## 3. §13.4 回归测试清单（16 项，**待执行 G-6**）

> **本轮复核范围更新**：正式包将以 **R1 图标**重建 → 隔离结论的 **diff + 实机 D1–D6** 复核**把「图标变更」一并纳入范围**。
> - 图标**不应影响隔离**（数据目录、端口、迁移入口、appId、安装器身份都与图标无关）→ **隔离结论不应因图标改动而回退**；
> - 但**必须以重建后的包复核**，旧包结论不自动继承；
> - 与 §1.13.4（⛔ 必须重建）、§1.13.5 / §1.13.6（⚠️ 建议不阻塞）同批处理；责任人：架构师（见 §10 第 11 步）。

### Windows

| # | 用例 | 判据 | 结果 |
|---|---|---|---|
| W1 | 安装后在「应用和功能」查看 | 只有 HHAIStudio 一个条目，无 OpenFilm 条目；卸载项键名 = 新 appId | ☐ |
| W2 | 开始菜单快捷方式 | 存在、名称与图标正确、可启动 | ☐ |
| W3 | 触发一次 Windows 通知 | 显示正确的应用名与图标（验证 AUMID 一致） | ☐ |
| W4 | **从旧版（`dev.openfilm.desktop`）升级安装** | 旧 OpenFilm 卸载项消失、「应用和功能」只剩 HHAIStudio、开始菜单只剩一条、**4748 监听 / 4747 不监听**、**旧用户数据仍在**、**上游旧目录未被删**、新版可正常启动（**必须在真装过上游的机器上跑；假旧态逻辑已 14/14 通过，但不能替代本项**） | ☐ **待真实上游机器复核** |
| W5 | 卸载 | 目录与快捷方式清除；`%APPDATA%\HHAIStudio` **保留**（`deleteAppDataOnUninstall: false`） | ☐ |
| W6 | 与上游 OpenFilm **共存安装** | 两者独立启动、独立卸载，互不影响 | ☐ |

### macOS

| # | 用例 | 判据 | 结果 |
|---|---|---|---|
| M1 | 核对产物 Info.plist | `CFBundleIdentifier = dev.hhai.studio`（与上游不同） | ☐ |
| M2 | 首次启动 | 无「无法验证开发者」提示（公证 + stapling 生效） | ☐ |
| M3 | 自动更新：下载 → 应用 → 重启 | 成功（ShipIt 生效，嵌套 helper 签名完整） | ☐ |
| M4 | 未签名构建路径（`afterSign` ad-hoc） | 递归覆盖 ShipIt 后启动**不报** "Code Signature Invalid"（对应 §1.11） | ☐ |
| M5 | 升级后的通知授权 | 系统重新询问 → 可授权（bundle id 变化的预期行为） | ☐ |
| M6 | 升级后的 TCC / 钥匙串 | 桌面文件夹等权限需重新授予（预期行为，写入发版说明） | ☐ |
| M7 | 与上游 .app 共存 | LaunchServices 视为两个应用，各自可启动与更新 | ☐ |

### 通用

| # | 用例 | 判据 | 结果 |
|---|---|---|---|
| G1 | appId 与 bundleId 同源 | 构建日志或产物 Info.plist / 安装包属性核对一致 | ☐ |
| G2 | CI 产物名 | 安装包 artifact 名不变（下游脚本不破） | ☐ |
| G3 | 验收脚本断言 | 若 qa 脚本对 appId 有断言，同步更新（**`qa\stage1` 由测试工程师独占，改前须协调**） | ☐ |

### macOS 签名与公证链（官方签名路径，核对用）

| 步骤 | 命令 / 位置 | 结果 |
|---|---|---|
| 校验整体签名 | `codesign --verify --deep --strict <app>`（`release.mjs:242`） | ☐ |
| 校验公证票据 | `xcrun stapler validate <app>`（`release.mjs:243`） | ☐ |
| .dmg 签名 | `codesign --sign "Developer ID Application: …" --timestamp <dmg>`（`release.mjs:246`） | ☐ |
| 提交公证 | `xcrun notarytool submit <dmg> --keychain-profile <profile> --wait`（`release.mjs:247`） | ☐ |
| stapling | `xcrun stapler staple <dmg>`（`release.mjs:248`） | ☐ |
| Gatekeeper 放行 | `spctl -a -t open --context=context:primary-signature -v <dmg>`（`release.mjs:249`） | ☐ |
| feed 与签名后的 .dmg 一致 | feed 里的 sha512/大小 = 签名后 .dmg（`release.mjs:251-256`） | ☐ |

> CI 的 `OPENFILM_SIGN_IDENTITY` / notary profile 名与 appId 无关，**不需改**。签名身份不变，**被签名的对象身份变了** → 公证票要重新申请与 stapling。

---

## 4. §13.7 验收：8 处看哪里

| # | 看哪里 | 判据 | 结果 |
|---|---|---|---|
| 1 | 产物 `.release\win-x64\out\HHAIStudio-Setup-x64.exe` | 资源里 ProductName / CompanyName / OriginalFilename 全为 HHAIStudio；文件名不含 OpenFilm | ☐ |
| 2 | 安装后注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\` | 存在 `dev.hhai.studio`；**不存在** `dev.openfilm.desktop`（除非机器确实装了上游） | ☐ |
| 3 | 开始菜单 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\HHAIStudio\` | 快捷方式存在、名称与图标正确；其 AUMID 与 2 一致 | ☐ |
| 4 | 控制面板「应用和功能」 | 只有 HHAIStudio 一条，没有 OpenFilm | ☐ |
| 5 | macOS 产物 `HHAIStudio.app\Contents\Info.plist` | `CFBundleIdentifier = dev.hhai.studio`；`codesign -dv --verbose=4` 的 Identifier 一致 | ☐ |
| 6 | macOS 嵌套 helper `HHAIStudio.app\Contents\Resources\ShipIt.app` | bundle id 随主 app；`codesign -dv` 签名完整；`stapler validate` 通过 | ☐ |
| 7 | 产物与 staged 配置：`app-update.yml` / `latest.yml` / `latest-mac.yml` / staged `product.json` | 不含 `openfilm.dev`（构建已断言，人工再核一次） | ☐ |
| 8 | 仓库内 `dev.openfilm.` 残留 | 只应出现在 `qa\stage1` 的白名单规则与历史文档里 | ☐ |

---

## 5. 发布地址与更新源（G-3）

| # | 检查项 | 判据 | 状态 |
|---|---|---|---|
| 5.1 | **当前口径：正式构建不带 `--feed`** | 自有更新地址尚未确定 → 产物 `feed: none`，**不查更新**即预期行为（`release.mjs:95`；`packages/openfilm/product.json` 的 `desktop.updates` 为空串）。口径见 `部署说明.md` §0.1「更新源口径」 | ✅ 口径已定 |
| 5.1b | **将来提供自动更新/下载入口时，必须带 `--feed=<自有更新地址>`** | `--feed` 会写进 `app-update.yml`（`release.mjs:230`）；护栏拒绝指向 `openfilm.dev`（`:88-93`）；不带则 `FEED = null`（`:95`） | ⬜ 将来 |
| 5.2 | Studio 的「下载桌面版」链接 | Studio 服务读 staged `product.json` 的 `desktop.updates`（`release.mjs:145-149` 写入）→ **当前为空串 = 无下载入口**（与「不查更新」一致）；带 `--feed` 时写入我们的地址 | ✅ 当前一致（将来随 5.1b） |
| 5.3 | `FEED` 目录结构 | `FEED = <updates>/<win\|mac>/<arch>`（`release.mjs:95`）；发布配置 = `provider: 'generic'`（`release.mjs:230`） | ⬜ 待验 |
| 5.4 | feed 文件齐备 | 构建结束检查 `latest.yml`（Win）/ `latest-mac.yml`（mac）存在，否则 `exitCode = 1`（`release.mjs:272`） | ⬜ 待验 |
| 5.5 | 正式构建不走 `--official` | `--official` 是上游构建，带上直接 fail（`release.mjs:64, 76-83`） | ✅ 已闭 |
| 5.6 | Beta 通道 | `src/update-channel.mjs` 读 `latest(-mac).yml` 或 `beta(-mac).yml`；发布时同一 feed 目录按名放（`release.mjs:228-229` 注释） | ⬜ 待验 |

---

## 6. 数据目录隔离与迁移（G-4 / G-7）

### 6.1 隔离事实（已闭，供验收复核）

| 落点 | release 实际值 | 位置 |
|---|---|---|
| studioHome | `~\.hhai-studio` | `apps/desktop/src/flavor.mjs:40` |
| sharedHome | `~\.hhai-studio` | `flavor.mjs:40` |
| library（项目库） | `~\.hhai-studio\projects` | `flavor.mjs:29, 40` |
| dev / preview / bench | 各自 studioHome & sharedHome；library 同为 `~\.hhai-studio\projects`（bench 为 benchDir） | `flavor.mjs:44, 48, 54-55` |
| CLI 入口 | `studio.cmd:4-7`、`openfilm.cmd:4-7`、`studio-dev.cmd:4-7` 四个 env 齐全 | 三条 `.cmd` |

### 6.2 迁移脚本 4 项发布前硬化（G-7，**✅ 已闭** · 2026-11-16 13:5x）

> 派工 `task_8cddf08b5551` 已完成，架构师**逐处读源码 + 实跑复验**通过（证据见「验收证据」列）。

| # | 项 | 落地后的源码事实 | 验收证据 |
|---|---|---|---|
| 7.1 | 脚本② 补 `projectsFolder` 防御（剔除 + 报告提示） | `migrate-openfilm-data.mjs:86-93` 新增 `readPrefs()`；`:174-187` 源含该键 → `delete stripped.projectsFolder` + `addContent()` 写改写内容 + 记 highlight；源不含 → 走原逐字节 `add()`；`:230-234` 报告打印「注意：」块；`:245` 清单标注「（写过去的是改写后的内容：剔除了 projectsFolder）」；`:271-281` `copyOne()` 写改写内容（sha/manifest 按写出去的内容算，回滚校验仍成立） | 假 upstream prefs（含 `projectsFolder`）→ 报告出现该提示、目标 prefs **只剩 `proxies`**；不含该键 → 目标 prefs 与源**逐字节 sha 相同**、无提示 |
| 7.2 | 脚本① 修 `:152` 的无条件 `rmSync(at, …)` | `migrate-library.mjs:164-180`：`rmSync(at, …)` **整行删除** → 落位前 `existsSync(at)` 判定，真有东西就**抛错并保留**（进 `failed`、退出码 1）；`takenNames` 收目标里**每一个**名字（`:131-142`，排除自己的 `.migrating`）→ 被占用一律改名绕开；staging 改到 `<库>\.migrating\<项目名>`，只删自己那份残留 | 单测「同名但不是项目的目录不被删」通过（10/10 全绿） |
| 7.3 | 脚本① 默认动作改为 dry-run | `migrate-library.mjs:206` `const dryRun = !flag('--apply')`（`--dry-run` 仍接受、语义相同）；`:213` 首行输出「Dry run — nothing is copied (add --apply to do it):」 | 实跑：默认运行前后 `~\.hhai-studio` **840 个文件、0 变化**；单测「run without --apply it writes nothing」通过 |
| 7.4 | 对外只暴露一条命令 | 固定顺序 **① 迁项目 → ② 迁其余**；两个脚本的 `--target` 同义（HHAIStudio 的 home，库落在 `<home>\projects`）；命令块写进 `docs/PHASE2-MIGRATION-T1.md` §3 与 `部署说明.md` §0.2 | 口径文档与部署文档**只引用这一条**；**19:5x 已补齐统一 wrapper `apps/desktop/migrate/migrate-t1.mjs`**（自检 → 询问确认 → 执行 → 摘要，支持 `--yes` / `--dry-run`），并随包分发（见 §6.3） |

> **分工不变**：脚本① = 项目级（带改名策略 + 非 ASCII 逐文件复制），脚本② = prefs / run-lock / saved / exports /（可选）skills /（可选）keys /（可选）library-cache。**不以「以脚本②为唯一入口」收口**；对外只暴露一条命令即可。
>
> **一处需知情（非缺陷）**：`migrate()` 的**函数默认值**仍是 `dryRun = false`（`migrate-library.mjs:122`）→ 只有 **CLI 入口**默认预演；以编程方式直接调用 `migrate({from,to})` 仍会写盘。对外唯一入口是 CLI，测试均显式传参，故不阻断，但**新增调用方时须显式传 `dryRun`**。

### 6.3 迁移入口对终端用户可达（G-4，**✅ 已闭** · 2026-11-16 19:53）

> **Chief 裁断（2026-11-16）**：**不做应用内引导 UI**，采用**最小实现** —— **随正式包附带可执行的迁移入口**（迁移脚本 + 一键运行入口 + 中文说明），并写进 `部署说明.md` 与 `RELEASE-NOTES-0.3.2.md`；**应用内引导留待正式发布前再决定**（不在本轮范围）。

**落地事实**：正式包在安装目录 `tools\migrate\` 分发**五件** —— `迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs` / `migrate-library.mjs` / `migrate-openfilm-data.mjs`（入包逻辑：`release.mjs:113-119` 的 stage 拷贝 + `:218` 的 `extraFiles`，不进 `extraResources` 的 runtime）。入口用**打包 app 自身当 Node**（`release.mjs:221` 的 `electronFuses.runAsNode` + `.cmd` 里的 `ELECTRON_RUN_AS_NODE=1`）→ **用户无需另装 Node**。
**产物指纹**：**以每次重建后实测为准**；当前磁盘唯一有效包实测 **`313,600,554 / EF99E4A3…EDC14D`**（2026-11-17 05:06:00 · R1 图标 + G-2 接线，详见 §0）。更早的四版 —— `313,598,820 / 26181ABF…DF238`（R1 图标但未接 G-2）、`313,744,499 / 980C0A0D…EB775`（旧图标）、`313,600,215 / B136385B…`（更早）、`313,270,309 / 384F88A5…`（更早）—— **均已作废，结论不继承**（作废原因统一为：**包被重建覆盖，同路径被覆盖、磁盘不留旧包**）。

| # | 交付物 | 判据 | 责任人 | 状态 |
|---|---|---|---|---|
| 6.3.1 | 迁移脚本随正式包附带 | 两个脚本 + 统一入口 + 中文说明进入安装包独立目录 `tools\migrate\` | 桌面端开发 | ✅ **已完成** |
| 6.3.2 | **一键运行入口**（默认只预演） | `迁移上游数据.cmd` → 以 `ELECTRON_RUN_AS_NODE=1` 调用打包 app 自身跑 `migrate-t1.mjs`（自检 → 询问确认 → 执行 → 摘要；`--yes` / `--dry-run`）；主程序 / Preview / Dev **各跑各自的 exe** | 桌面端开发 | ✅ **已完成** |
| 6.3.3 | **中文说明** | `迁移上游数据.md`，与入口同目录：何时跑、跑什么、会改什么、怎么回滚、常见问题（上游未关闭 / 库仍为空 / 想撤销） | 产品文档 + 桌面端开发 | ✅ **已完成** |
| 6.3.4 | 写进 `部署说明.md` | §0.4 已写（含新指纹） | 桌面端开发 / 运维部署 | ✅ **已完成** |
| 6.3.5 | 写进 `RELEASE-NOTES-0.3.2.md` | §4.1 已写（含新指纹） | 产品文档 | ✅ **已完成** |
| 6.3.6 | 执行前置（上游须已关闭） | 迁移在**上游 OpenFilm 已关闭**的前提下执行（文件占用会导致复制失败）；脚本已能识别 `run.json` 指向活进程并**不迁运行锁** | 桌面端开发 | ✅ **能力已具备** |
| 6.3.7 | 迁移后校验 | 安装布局内三种情形实测**退出码 0**：①无事可做 ②`--dry-run` **零写盘** ③`--yes` 演练；**真实 home 与上游目录零改动** | 桌面端开发 / 测试工程师 | ✅ **已实测通过** |

**判定**：G-4 **已闭环**，从发版阻断列表中移除（见 §11）。
**应用内引导 UI 不在本轮范围，不阻塞发版。**

### 6.4 迁移执行与回滚

| # | 项 | 判据 |
|---|---|---|
| 6.4.1 | 预演先行 | 先 dry-run 并人工看报告（冲突清单与 `projectsFolder` 提示），再 apply |
| 6.4.2 | 幂等 | 目标 sha 相同 → `skip`；重复跑不重复复制 |
| 6.4.3 | 只复制不删源 | apply 前后源目录文件数与 sha 全一致 |
| 6.4.4 | 冲突不覆盖 | 目标已存在且内容不同 → 记 conflict、目标内容不变 |
| 6.4.5 | 可回滚 | manifest + `--rollback` 只删本次创建且 sha 未变的条目 |
| 6.4.6 | 未迁项知情 | 凭据（`providers.json`）默认不迁 → 老用户需重新签到（见 §9.6） |

---

## 7. 白标化与外链（G-5）

| # | 检查项 | 判据 | 状态 |
|---|---|---|---|
| 7.1 | 用户可见 "OpenFilm" 0 残留 | 18 个词包文件 + 26 个用户可见面 + 聊天端 6 语言，大小写敏感命中 **0** | ✅ 已闭 |
| 7.2 | 白标化完整性检查升级为核心门禁 | 失败即退出码 1（ADV-01 已关闭） | ✅ 已闭 |
| 7.3 | `--official` 禁用 | release-guard 测试实跑 5/5 通过 | ✅ 已闭 |
| 7.4 | **Studio「下载桌面版」入口回落上游官网**（原 ADV-08B） | ✅ **已闭**：`packages/openfilm/studio/server/server.mjs:96` 的 `DESKTOP_FILES` **只读 `product.json` 的 `desktop.updates`（当前空串）**，无 homepage 回落；`:356-358` 无地址时返回 `{ available: false }` 且 **POST 不开浏览器** → 用户不会被引到上游官网 | ✅ 已闭 |
| 7.4b | **D-04 设置界面可见 `openfilm.dev`**（QA 登记为**附加风险 ADV-15**） | 来源 `packages/openfilm/studio/ui/src/lib/providers.ts:115`（provider→域名映射）。**这是真实服务商地址、不是品牌字样** → 白标化门禁不拦。**暂缓期间登记为已知 WARN，不要盲改**（改域名会破坏真实地址语义）；正解是显示措辞决策，随 §8 主体词参数化一并搁置 | ⚠️ 已知 WARN（产品定口径，暂缓期间不动） |
| 7.4c | 设置内上游外链 2 处（P3b）、排版亚像素 4 项（P4） | 团队侧在途 | 前端 / 后端开发 |
| 7.5 | 内部标识符**保持原样**（有意保留，不是漏项） | i18n key 名、provider id `openfilm`、包名、`/api/health` 的 `product=openfilm-studio`、localStorage 键、路径、`openfilm.dev` 真实地址 | ✅ 有意保留（口径 v6 §1③）→ 内部标识符改名**随解耦暂缓搁置** |

---

## 8. 端口事实表（避免撞端口）

| flavor | 端口 | 数据目录 | sharedHome | 位置 |
|---|---|---|---|---|
| release | **4748** | `~\.hhai-studio` | `~\.hhai-studio` | `flavor.mjs:39-40` |
| preview | 4777 | `~\.hhai-studio-preview` | `~\.hhai-studio-preview` | `flavor.mjs:43-44` |
| dev | 4757 | `~\.hhai-studio-dev` | `~\.hhai-studio-dev` | `flavor.mjs:47-48` |
| bench | 4767 | `benchDir\home` | `null` | `flavor.mjs:54-55` |
| **上游 OpenFilm** | 4747 | — | — | `flavor.mjs:32`（`UPSTREAM_PORT`） |

> 四处端口兜底已同步 4748：`packages/openfilm/studio/client.mjs:44`、`studio/server/main.mjs:57`、`studio/server/server.mjs:123`、`apps/desktop/src/main.mjs:725`（agent env getter）。
> **观察项（不阻塞）**：`packages/openfilm/scripts/dev.mjs:27` 的 `OPENFILM_STUDIO_PORT` 兜底值仍是 `4848`，与 dev flavor 的 4757 不同 —— 但**源仓同款**（上游 flavor dev 同样是 4757），属上游同源既有怪异，非本次改造引入；经 `studio-dev.cmd` 时被 env 覆盖为 4757。

---

## 9. 发版说明必须写的 7 条

1. **macOS：先删除旧版再安装**（bundle id 变更 → 无法原地更新）。
2. **Windows：安装器会自动检测并卸载旧版**（`dev.openfilm.desktop`），无需手动操作。 ⚠️ **本条以 G-2 的 W4 验通为前提** —— Windows 侧工程已实现、假旧态 14/14 已过，但**真实上游机器 W4 未复核前不得写「自动」**；W4 未验通时此条必须改成「请先在『应用和功能』里卸载旧版 OpenFilm 再安装」。
3. **macOS：通知 / TCC / 钥匙串需重新授权一次**（bundle id 变化的预期行为）。
4. **Windows：首次安装会被 SmartScreen 拦截**（安装包尚未签名）—— 给出放行说明。
5. **项目库位置请在新应用里重新确认一次**（Settings → General；迁移后默认是 `~\.hhai-studio\projects`）。
6. **需要重新连接一次服务**（`providers.json` 默认不迁 → 老用户要重新签到）。
7. **把上游既有项目导入 HHAIStudio**：安装后在安装目录 `tools\migrate\` 双击 **`迁移上游数据.cmd`**（先看同目录的 `迁移上游数据.md`）；默认只预演、确认后才写入，**只复制不删源**。

---

## 10. 分工与执行顺序

> 📌 **发版放行顺序以 §0.1「发版前必办（8 条）」为准**：第 1、2 条（打包边界与外链判据）**必须在第 3 条「重建正式包」之前闭掉** —— 否则重建出来的包照样带旧代码、旧链接出厂。本表是 §0.1 的执行分工展开。

| 顺序 | 事项 | 责任人 | 证据 |
|---|---|---|---|
| 1 | §1.11 ShipIt 递归签名（先签 ShipIt.app 再签外层） | 运维部署 | M4 通过 |
| 2 | §2.1 Windows 旧卸载项检测清理（NSIS `installer.nsh` + `customInit`） | 运维部署 + 桌面端开发 | **W4 通过（真实上游机器，9 步）** —— 假旧态 14/14 已过但不替代 W4 |
| 3 | §2.2 macOS 旧 .app 卸载口径 / 迁移脚本 | 产品文档 + 运维部署 | 发版说明 §9.1 |
| 4 | **P1**（业务方待办）将来提供自动更新时补 `--feed=<自有地址>`（**当前不阻断**） | 业务方定地址 → 运维部署重建 | 构建日志 + feed 校验 |
| 5 | §6.3 迁移入口随包交付（脚本 + 一键入口 + 中文说明 + 写进 `部署说明.md` / `RELEASE-NOTES-0.3.2.md`） | 桌面端开发 + 产品文档 | ✅ 已闭环（19:53 实测：三种情形退出码 0、零写盘、真实 home 与上游零改动） |
| 6 | §6.2 迁移脚本 4 项硬化 | 桌面端开发 | ✅ 已闭环（`task_8cddf08b5551` done，已通过架构师独立验收） |
| 7 | §1.9 `product.official.json` 移出仓库 | 运维部署 | 仓库检索无命中 |
| 8 | §7.4 Studio 下载入口复验（**已闭**）+ D-04 / P3b / P4 | 后端 / 桌面端开发 | 门禁脚本通过 |
| 9 | §3 回归 16 项 + §4 验收 8 处 | 运维部署 + 桌面端开发 + 架构师 | 逐项勾选 |
| 10 | §9 发版说明 7 条（含第 7 条：迁移入口 `tools\migrate\迁移上游数据.cmd`） | 产品文档 | 发版说明定稿 |
| 11 | **架构师差异复核（diff + 实机 D1–D6）：把「图标变更」纳入范围** —— 在以 R1 图标重建后的包上复核隔离结论**未因图标改动而回退**（数据目录 / 端口 / 迁移入口 / appId / 安装器身份均与图标无关），并复核 §1.13 的图标落点 | 架构师 | diff 记录 + D1–D6 实机逐项勾选 + 图标四段字节级核验 |

---

## 11. 未闭环项汇总（发版判定）

| # | 未闭环项 | 影响 | 谁能解 |
|---|---|---|---|
| 1 | **旧 appId 清理 —— Windows 工程已闭，真实上游机器 W4 未复核**（macOS 侧**脚本已实现但未在 macOS 验证、首启未接线**，发版说明按「先卸载旧版再装」写） | **升级路径断**，混合态安装 —— **Windows 侧 `installer.nsh` 已实现、QA 假旧态 14/14 全过；仍须在真装过上游的机器上跑 §2.1 的 9 步（= W4）才算闭环** | 运维部署 + 桌面端开发（W4 待跑） |
| 2 | ✅ **已闭** —— 正式包已以 R1 图标重建（§1.13.4） | 2026-11-17 05:06:00 重建，`313,600,554 / EF99E4A3…EDC14D`；旧指纹全部作废；QA 已在新包上整条复跑 D1~D8 通过 | —（余项：P1/P2 搭车重建时再回填） |
| 3 | ShipIt 递归签名（`--deep` 不可靠） | 未签名构建 mac 启动报 "Code Signature Invalid" | 运维部署 |
| 4 | `product.official.json` 仍在仓库 | 误用风险（护栏能拦） | 运维部署 |
| 5 | D-04 设置界面可见 `openfilm.dev`（**附加风险 ADV-15**，不计入退出码）+ 设置内上游外链 2 处（P3b）+ 排版亚像素 4 项（P4） | D-04 是**真实服务商地址**而非品牌字样 → 暂缓期间**不盲改**（改域名会破坏真实地址语义）；P3b/P4 为在途项 | 产品定口径 + 前端 / 后端开发 |
| 6 | ⚠️ **R1 极小尺寸图标**（≤32px 波形垂直仅占板高约 36%，显空；48px 以下斜切语义丢失）+ **R1 矢量版待补**（`docs\logo-*.svg` 仍是旧 OpenFilm 字标，aria-label/title 仍为 OpenFilm） | 小尺寸辨识度与矢量资产缺口 | **业务方出「垂直占比约 60%」小尺寸图** + 补矢量版（**团队不得自行重绘**） |
| 7 | 部署文档是否仍指向上游官网 | 运维文档误导 | 运维部署 |
| 8 | ⛔ **备份文件不随包出厂**（复核 P0-1）—— 全仓 139 个 `.bak-*`，105 个在 `packages\openfilm\` 内，`src\` 下的会被 `npm pack` 带走 → 旧实现与旧文案随包出厂 | **旧代码/旧文案进到用户机器**，与「白标化已闭环」的结论冲突 | 运维部署（§0.1 第 1 条） |
| 9 | ⛔ **品牌链接常量层未白标化 + 更新日志外链**（复核 P0-2）—— `brand-links.ts:12` 与 `WhatsNew.tsx:92` 为活渲染点，ADV-15 判据扫不到 URL 字面量 | 用户可见处仍指向 `openfilng.dev` / 上游 GitHub | 前端开发 + 测试工程师（§0.1 第 2 条） |

**发版阻断 —— 1 条硬阻断 + 2 条打包/外链阻断**：
- **硬阻断（第 1 条）**：旧 appId 清理（Windows 旧卸载项 + macOS 旧 .app）。**Windows 工程实现已闭**（`installer.nsh` + `nsis.include` 接线），**QA 假旧态实跑 14/14 全过**；但**本机没装上游 OpenFilm，真实路径无法在本机实测** → **不得因假态通过就标成已闭**；必须在**真装过上游的机器**上执行 §2.1「验证步骤」（9 步，= 回归项 **W4**），**W4 不通过就不能发版**。**macOS 侧脚本已实现但未在 macOS 验证、首启未接线** → 发版说明按「先卸载旧版再装」写，**不得承诺 macOS 自动清理**。
- **分发前置（第 2 条）已闭**：正式包已以 R1 图标重建（`313,600,554 / EF99E4A3…EDC14D`），QA 已在新包上整条复跑 D1~D8。**下次重建（P1 更新地址 + P2 签名搭车）后须再次回填指纹并让 QA 复跑。**
- **打包/外链阻断（第 3、4 条）**：**P0-1**（备份文件随包出厂）与 **P0-2**（品牌链接常量层 + 更新日志外链）为 **2026-11-18 独立复核新发现**，两条**均未处理**，须在重建前闭掉 —— 否则重建出来的包照样带旧代码旧链接出厂。详见 **§0.1 第 1、2 条**。

**业务方待办（不是工程阻断）**

| # | 待办 | 说明 | 谁来解 |
|---|---|---|---|
| **P1** | 自有更新地址未定 | 分发前须以 `--feed=<自有更新地址>` **重建**正式包；`--official` 仍被代码层硬拦（`release.mjs:64, 76-83`）；不带 feed 时产物 `feed: none`、不查更新（§5.1） | 业务方定地址 → 运维部署重建 |
| **P2** | 安装包未签名 | Windows SmartScreen 首次会拦 → 需产品与法务知情，并写进发版说明（§9.4） | 产品 + 法务 |
| **P3** | R1 小尺寸专用图（波形垂直占比约 60%） | ≤32px 显空、48px 以下斜切语义丢失 | **业务方出图**（团队不得重绘） |

**已闭项（不再计入）**

- 迁移脚本 4 项发布前硬化 —— 2026-11-16 13:5x 交付，已通过架构师独立验收（§6.2）。
- **G-4 迁移入口可达性** —— 2026-11-16 19:53 实测通过：随包分发 `tools\migrate\` 五件、入口用打包 app 当 Node（免装 Node）、三种情形退出码 0、真实 home 与上游目录零改动（§6.3）。
- **R1 图标仓库侧替换** —— 10 类落点哈希全等于 R1 源、dist 已重建、旧标零残留、单测 0 失败、备份 `build\_icon-backup-r0\`（15 件）+ `_icon-swap-manifest.json`（§1.13.1–1.13.3）。

---

## 12. 音频域发版前置（业务方 2026-11-17 拍板 · **本机能力线，不随「服务解耦暂缓」搁置**）

> **口径**：`docs\brand-scope\BRANDING-SCOPE.md` **§2.6「音频域（本机音频能力线）」**。**方案与选型裁定已由架构师产出：`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`**（四大类统一走 audio.cpp、TTS/克隆权重选型、音乐三能力边界、信息架构与接口契约定稿）—— **口径与方案不一致时以 §2.6 为准**。本节只登记**发版前置**，不改口径裁定、不写时间表。
> 📌 **命名提醒**：`docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-...md` 里的「阶段2」= **本机音频能力线**，与服务解耦线不是一回事（两份文档开头已加澄清声明）。

| # | 发版前置 | 状态 | 判据 / 证据 | 责任人 |
|---|---|---|---|---|
| A-1 | **自建模型下载源域名** | ⛔ **待业务方拍板** | 对外分发需要稳定的模型获取地址；未定前本地模型的下载来源不明确 | 业务方拍板 → 运维部署 |
| A-2 | **抠图是否允许依赖上游域名** | ⛔ **待业务方拍板** | 抠图模型（BiRefNet Lite 约 114 MB）的下载来源是否可用上游域名 | 业务方拍板 |
| A-3 | **AI 音乐最低门槛机型档位** | ⛔ **待业务方拍板** | 需明确支持的最低机型/显存档位，才能在详情页与发版说明里写清预期 | 业务方拍板 |
| A-4 | **AI 语音复刻 / 文字转语音权重未就位** | ⏳ **进行中** | 来源为旧项目 HHAISFX 的 TTS 能力（IndexTTS2）；**权重未就位 → 配音页签的 AI 侧暂不可对外承诺**，本版对外文案不写该能力。⚠️ **另：最终选定的 TTS 权重许可须逐个查 HF 仓库页并由法务过商业条款**（候选 `moss_tts_nano` / `index_tts2` / `zipvoice` 等的许可**本机全部未确认**，架构师定为**上线阻断项**） | 后端 + 运维 + 法务 |
| A-5 | **本地模型/引擎就位状态须在发版说明中写清** | ⚠️ **必须写** | **三态分列**：「代码已实现」≠「实测跑通」≠「可对用户分发」——抠图代码已在正式包内但**模型需下载（约 114 MB）**；音乐/音效服务端与面板已实现但**依赖本机引擎（82 MB + CUDA 约 1.9 GB）与数 GB 权重**；语音复刻/TTS 方案与实现进行中、**权重未就位**；对外表述统一为「本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎」 | 产品文档（写发版说明） |
| A-6 | **页签主/次结构变更** | ⏳ **随音频域方案落地** | 音乐/音效/配音三页签改为「主 tab = AI」，原内容降为次 tab（**不删除、不隐藏**）；四类产物统一落项目 `assets/` 并进「我的生成」。📌 **页签总数以代码实测为准 = 13 个**（`LibraryDrawer.tsx:43` 的 `CATEGORIES`，其中 `sfx` 为 T2 新增）—— 拍板稿写的「12 个」是 T2 落地前的旧数；**改主/次 tab 后总页签数不变** | 前端 + 后端 |
| A-7 | **语义检索模型不随包发布 + 发布库语义检索会发送搜索词** | ⛔ **发版说明必须写清**（对外口径已定，代码待收口） | ① **模型不随包**：语义检索用的 e5 模型约 **139 MB**（与抠图模型约 **114 MB** 同样）**首用需下载**，之后可离线；② **远端能力**：对**发布库**的语义检索为**可选远端能力**，启用后**会把搜索词发往远端**（当前指向 `openfilng.dev/library`），**默认关闭**；③「**我的音效**」走**本地 e5**，不发送搜索词。对外文案**不得**把「全部本机」说过头 | 后端（开关 + 地址可配置）+ 产品文档 |

> **不属于本清单的**：音频域内部的实现与实测验收由各线自行推进；**本清单只管「发版前必须说清 / 必须拍板」的部分**。

---

## 13. 对外语言策略 R-LOCALE-01（业务方 2026-11-17 定 · **发版前必办**）

> **规则**：**对外安装包与应用只保留简体中文**（口径全文见 `docs\brand-scope\BRANDING-SCOPE.md` **§2.7**）。**与品牌白标化无关，也不随「服务解耦暂缓」搁置。**

| # | 必办项 | 判据 | 状态 | 责任人 |
|---|---|---|---|---|
| L-1 | **源码层十语言词包一律不删** | `packages\openfilm\studio\ui\src\i18n`、`apps\desktop\chat\src\i18n\locales`、`apps\desktop\src\i18n` 的**各语言词包文件仍在仓库**（保持可逆） | ✅ **已满足** | 桌面端开发 |
| L-2 | **打包产物只带 zh-CN** | **构建开关**让 `studio\ui\src\i18n\index.ts` 的静态 import 只留 `zh-CN`，其余四个非中文词包交给 vite tree-shaking 剔除 → **四个非中文词包不得进包**（产物内扫描非 zh-CN 语言文件 = 0）。⚠️ **删源文件是错做法**（毁掉 L-1 的可逆性） | ⏳ **待落地** | 桌面端开发（构建期） |
| L-3 | **只有一种语言时不出现语言切换入口** | 产物内**不得有** English / 日本語 等可选项；单语言时不显示语言切换入口 | ⏳ **待落地** | 前端 + 桌面端开发 |
| L-4 | **门禁语言检查拆成两条** | ① **源码词包仍 0 品牌残留**（现有 1.7.x 检查，判定口径不变）；② **产物只含 zh-CN**（新增独立检查） | ⚠️ **第 ① 条已在跑**；**第 ② 条待新增**（现有门禁**尚无产物侧语言检查**） | 测试工程师（门禁）+ 桌面端开发 |
| L-5 | **文档与对外文案统一按「中文版」表述** | 不写「支持 N 种语言 / 多语言切换」一类表述 | ✅ **本轮已同步**（口径 §2.7、指向页、本清单） | 产品文档 |
| L-6 | **恢复多语言的方式写进口径** | **改构建开关即可，不必重做词包** | ✅ **已写入口径 §2.7** | 产品文档（留档） |
| L-7 | **运行时确定行为** | 产物内 `current()` **恒返回 `zh-CN`**；`languageFor()` 把任何系统标签**映射到 `zh-CN`**；`LANGUAGES` **只含 `zh-CN`**；localStorage 里 `openfilm.language` 的**旧值不生效**（**键名保留**，口径 ③ 内部标识符不改名） | ⏳ **待落地** | 桌面端开发 |
| L-8 | **按语言分支必须走中文支路** | `components\export\ExportCenter.tsx` 的**导出渠道**中文-only 下必须走 **bilibili / jianying**（而非 youtube / capcut）；`lib\whats-new.ts` 的 per-language 发版说明；`components\FontFamilyPicker.tsx`；`components\library\TextStyleSample.tsx`；分享渠道文案（`components\AppMenu.tsx` / `lib\product-links.ts`）等，**一律走中文支路** | ⏳ **待落地** | 前端 + 桌面端开发 |

> 📌 **L-2 / L-3 / L-4② / L-7 / L-8 属发版前必办**：产物若仍带非中文词包、或仍出现语言切换入口、或按语言分支仍可能走非中文支路（导出渠道会落到 youtube / capcut），即**违反业务方 2026-11-17 定的对外口径**。**恢复多语言只需打开构建开关**，词包不必重做（§2.7 ⑧）。
