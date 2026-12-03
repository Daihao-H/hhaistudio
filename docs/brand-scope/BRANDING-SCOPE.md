# HHAIStudio 命名与品牌口径 · 正式结论（v6）

> 🔴 **P0-2 变更登记（2026-11-18）**：**G-2 旧态清理口径变更** —— 产品定位改为「不依赖、不读取、不检测上游 OpenFilm」，安装器里的 OpenFilm 注册表识别与旧卸载器清理已整体拆除（`apps\desktop\scripts\installer.nsh`），G-2 假旧态验收脚本停用。**原 G-2 W4 真机验收因定位变更取消，不是漏做**；已装上游的机器上会同时存在两个应用，业务方 2026-11-18 已确认接受。口径③内部标识符不受影响，i18n 词包未删。下方 §6 / §9 中 G-2 相关条目为历史记录。

> **决策来源：业务方 2026-11-16 决定（Chief 转达）——「先不做自建服务和账号，保留端口，以后再说」**
> 记录人：产品文档（bot_feb1ff1d6af3） ｜ 状态：**生效**
> 权威文件：`D:\HHAiStudio\docs\brand-scope\BRANDING-SCOPE.md`（本文件）
> `D:\HHAiStudio\docs\BRANDING-SCOPE.md` 只是指向页，不是依据。
> 变更轨迹见 §9 ｜ 范围声明：本文件只记录口径、已落地事实、备查材料与待办，不含待澄清的开放问题。
>
> **v6 变更摘要（2026-11-16 14:0x，产品文档）**
> ① §4.2 按架构师实测**重写边界表**：3 处勘误 + 3 项补充 → 完整契约 C1–C10（6 端点 + 1 授权页 + 3 地址变量口径），并补齐 **3 个硬约束**与 **2 个零改动例外**（E1/E2）。
> ② §2.1 验收行更新为**正式包实机**结论（QA：D1–D6 全通过，门禁 39 PASS / 0 FAIL / 1 WARN，退出码 0）。
> ③ §6 新增 **D-03 缺陷登记**（CLI `--help` 显示上游路径文案，违反口径 ②）与发布准备项。
> ④ §3 新增**口径状态冲突登记**：架构师 2026-11-16 群内消息称「业务方已拍板 Q1=解耦 / Q4=完全隔离」，与本文件记录的 2026-11-16「暂缓」决定冲突 —— **本文件维持暂缓，等待 @Chief / 业务方复核**，见 §3 注 1。
>
> **本次就地更新（2026-11-16 14:1x，产品文档；版本号不变，仍为 v6）**
> ① §3.1 **C1 已关闭** —— Chief 裁断：业务方最终口径 = **暂缓**；架构师群内「Q1 已拍板解耦」为暂缓决定**之前的旧表述**，已澄清；本文件的暂缓口径继续有效。
> ② §3.1 **C3 已关闭** —— 复核 `docs\PHASE2-SERVICE-DECOUPLING.md` **第 76–77 行已改写**为「当前状态：暂缓 … 本节不是当前执行依据」。
> ③ §6 **D-03 已闭合**（`openfilm.mjs` 路径示例已订正）；**P3 已闭合**（server 端不再回落上游官网）。
> ④ 补记两条业务判断：**口径 ③ 内部技术标识符改名一并搁置**（阶段2 单独立项）；**G-4 迁移入口 = 随正式包附带脚本 + 一键运行 + 中文说明，不做应用内引导 UI**。
> ⑤ §2.4 补记：余额充值入口**保持现状可用**（不隐藏），并标注为**已知的过渡期不一致**，Q1 重启时随服务迁移消解。
>
> **本次就地更新（2026-12-03 00:5x，产品文档；版本号不变，仍为 v6）**
> ① **正式位口径由 0.3.2 推进到 v1.0.10** —— 当前正式位 = `apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe`（**950,100,170 字节** · **2026-12-02 14:16**）；**0.3.2（EF99E4A3 / 313,600,554）降为历史版本序列**，其 D1~D8 + G-2 实机结论**保留为历史留痕，但不继承到 v1.0.10**；v1.0.10 的实机验收结论**待 QA 给出**。
> ② **新增 §11「版本与包序列与发版策略」** —— §11.1 版本与包序列（0.3.2 / **0.4.0 候选件** / 1.0.10 正式位 / 1.0.11 在途）+ 包体构成口径（**模型随包 = 刻意的离线可用设计，不是体积泄漏**）；§11.2 业务方 2026-11-18 定案摘要（P1 取消 / P2 取消 / 人工分发 / i18n 词条不删 / **G-2 撤销**）；§11.3 分发方式与 SmartScreen 首次拦截处置。
> ③ **新建 `docs\RELEASE-NOTES-1.0.10.md`**（1.0.10 正式位的发版说明，含对外文案可直接复制段落）。
> ④ **未翻转任何既有口径裁定**（Q1/Q2/Q4 暂缓、D-04 已作废、内部标识符搁置、ADV-15 判据、音频域三态、R-LOCALE-01、门禁硬阻断清单均原样保留）。
>
> **本次就地更新（2026-12-03，Chief；版本号不变，仍为 v6）**
> ① **§11.1 包体构成口径更新** —— 「约 132 MB 非本平台原生库尚未剔除」→ **代码已闭**：剔除已做成**构建期硬门禁**（`apps\desktop\scripts\prune-foreign-native.mjs` + `verify-pruned-stage.mjs`，接入 `release.mjs`，剔在 pack-audit 之前）；**实测剔 9 项 / 249,082,787 B ≈ 237.5 MB**（别的操作系统约 166.2 MB + 同平台另一 CPU 约 71.4 MB）。
> ② **更正两处旧口径** —— ① `quickjs-wasi` 的 5 个 `.so` **不是**非本平台原生库（`00 61 73 6d` = **WASM，与平台无关，不能删**），旧说明把它们列进待剔除清单是错的；② 总量不是「约 132 MB」，那是只数了四个文件的旧估，**全量 237.5 MB**。
> ③ **新增门禁（不放松任何既有判据）** —— 剔完按**文件头**（PE/ELF/Mach-O/WASM）复扫 stage 与 runtime，有别的平台的原生库就**停构建**；再把剩下那一份真加载一遍（onnxruntime 原生绑定 / 7za / WASM 扩展 / pi-tui 预编译），加载不了也**停构建**。**源码树一个字节未动**（剔的是 stage，可回滚）。
> ④ **未翻转任何既有口径裁定**，**未改任何门禁硬阻断**。

---

## 1. 正式结论（三层语义 · 现行口径）

| 语义层 | 范围 | 结论 | 归属阶段 |
|---|---|---|---|
| ① 本地应用品牌 | 窗口标题、Logo、应用名、关于页 | 阶段1 已全部替换为 HHAIStudio ✅ | 已完成 |
| ② 用户可见的 OpenFilm 字样 | 云服务、账号、余额、模型信息、向量检索、GPT Image、素材库、技能等一切终端用户可见表述 | **一律不保留，阶段1 一并白标化为 HHAIStudio** ✅（已落地 105 处，并由脚本持续把关） | 已完成 |
| ③ 内部技术标识符与真实地址 | i18n 的 key 名（`openfilmInfo` / `providers.openfilm` / `skillsOpenfilm` 等）、provider id `openfilm`、workspace 包名（`openfilm` / `@openfilm/shared` / `@openfilm/desktop`）、Studio `/api/health` 的 `product=openfilm-studio`、localStorage 键（`openfilm.theme`）、CSS 类名、文件与目录路径、URL（`openfilm.dev` 及其子路径） | **保持原样不改**；**已裁定一并搁置**（阶段2 单独立项，理由见 §7 注） | 阶段2 单独立项 |

**「③a 云服务实体 / ③b 应用自称」两分法自 v3 起作废，不得恢复。**
**ADV-01 已关闭**：白标化完整性检查已升级为核心检查项，失败即退出码 1，不再依赖人肉扫描。

---

## 2. 已落地事实、过渡期已知项与品牌资产规格（§2.5）

### 2.1 已落地（阶段1 已完成，保留现状，不做进一步调整）

| 项 | 事实 | 证据位置 |
|---|---|---|
| i18n 白标化 | 10 个语言包共 105 处全部改完（Studio UI 5 语言 × 14 + 聊天端 5 语言 × 7）；大小写敏感 `OpenFilm` 命中 **0**；18 个词包文件、26 个用户可见面、聊天端 6 语言复验 0 残留 | `packages\openfilm\studio\ui\src\i18n\*.ts`、`apps\desktop\chat\src\i18n\locales\*.ts` |
| 代码层用户可见文案 | 由 Chief 逐处处理：Studio server（providers / account / get / captions / transcripts / history-store / providers.index）、studio client、CLI library-search、桌面端（agents / agent-prompt / agent-skills / agent-roster / openfilm-agent / studio / studio-process / update-menu / pi-config / agent-usage / agent-definitions / failed.html / installing.html / app-report / openfilm-command）、聊天端（BrandLogo / local-agent-run / studio-refs）、`skills\openfilm\SKILL.md`、`library-voice-lines.json`（45 种语言） | 见对应文件 |
| 聊天端 Logo | 已是 H 形标记，`aria-label="HHAIStudio"`，rect ×3 / path ×2 / viewBox `8 6 84 92` | `apps\desktop\chat\src\components\BrandLogo.tsx:22` |
| **端口** | release **4748** / dev 4757 / preview 4777 / bench 4767；**release 已与上游的 4747 错开**（同口会撞端口、退化成随机端口），CLI 入口的 `OPENFILM_STUDIO_PORT` 同步 4748 | `apps\desktop\src\flavor.mjs:39-56` |
| **数据目录完全隔离** | `HOME = ~\.hhai-studio`、`LIBRARY = ~\.hhai-studio\projects`；release / dev / preview 三个 flavor 的 `studioHome`、`sharedHome`、`library` 各自指向独立目录；Saved 与导出随之落在同一父目录；不与上游共用目录、`prefs.json`、密钥，不抢运行锁 | `apps\desktop\src\flavor.mjs:27-49` |
| **CLI 入口统一** | `studio.cmd` / `studio-dev.cmd` / `openfilm.cmd` 的 `OPENFILM_LIBRARY` 统一为 `%USERPROFILE%\.hhai-studio\projects`，不再指部署目录下的 `D:\HHAiStudio\projects` | 三个 `.cmd` 第 6 行 |
| **打包标识隔离（G1 已闭合）** | 安装器 `appId` 改为取自 `flavor.mjs` 的 `bundleId` → `dev.hhai.studio` / `dev.hhai.studio.preview`，与上游不冲突；Windows 卸载注册表键 / AUMID 与 macOS CFBundleIdentifier 不再撞上游 | `apps\desktop\scripts\release.mjs:199`；验收项 1.3.11 |
| **一次性迁移脚本（T1，已执行）** | `scripts\migrate-library.mjs` 已落地：只复制不删源、幂等、不覆盖同名项目、失败项单独报告。本机已执行 `--apply --with-cache --library-cache`（最后一次 2026-11-16 13:06，639 条 manifest）：迁入项目 **2 个**（`未命名`、`部署验证示例`）、`prefs.json`（sha256 与上游一致）、素材库缓存 562 个文件；上游 824 个文件逐文件 sha256 与迁移前基线**全部一致，未删未改** | `~\.hhai-studio\migration\<时间戳>\manifest.jsonl` |
| 构建产物 | 两处 `dist/index.html` 的 `<title>` 与 favicon `aria-label` 均为 `HHAIStudio`；JS 产物各仅剩 1 处 `OpenFilm`（内部方法名 `saveOpenFilmModels`，属口径 ③） | `packages\openfilm\studio\ui\dist\index.html`、`apps\desktop\shell\dist\index.html` |
| 构建护栏 | `release.mjs` 内置 `isOurs` + `assertNoUpstreamFeed`：`--official`、指向 `openfilm.dev` 的 `--feed=`、产物内含上游更新源，**均直接抛错退出**（`release-guard.test.mjs` 5/5 通过） | `apps\desktop\scripts\release.mjs` |
| 验收（门禁） | 📌 **以 QA 实跑值为准，不得沿用旧计数**。**最近一次实跑（2026-11-18，核心 1.1~1.11）：52 PASS / 2 FAIL / 2 WARN / 3 SKIP，附加 12 行 7 PASS / 5 WARN，退出码 1**（证据 `qa\stage1\.last-run-20261118-1.11.txt` / `.report-20261118-1.11.json`）—— ⚠️ **此为 D-09 修复前的那一轮实跑值**：1.11.3 现已转绿（D-09 已闭）、1.1.5 判据已定但**门禁代码尚未落地** → **下一轮复跑后此计数会变，以 QA 最新实跑值为准，不得沿用本数**。**两项 FAIL 性质完全不同，不得混为一谈**：① **1.11.3 = 真实缺口** → 缺陷单 **D-09**（配置驱动的品牌外链线未过上游名单）—— **✅ 已闭**（前端开发订正、Chief 独立复核关闭，见 §2.8.1 与 §6 D-09 行）；② **1.1.5 = 判据过期**（「复制时排除 `.git`」—— 已建**本地** git 基线 `dac9422`（单提交、**无远端**），现在 `.git` 是我们自己的基线而非上游残留，**判据未跟着口径更新** → **判据已由 Chief 拍板**为「`.git` 不得含上游历史、不得配置上游远端」，**门禁代码待测试工程师落地**；⚠️ **判据已定 ≠ 门禁已改完**，本行不得写成「1.1.5 已闭」）。既有 WARN：1.7.4（代码标识符，属口径 ③ 有意保留）、1.9.6（docs 矢量版待补，按口径只 WARN）。⚠️ **1.7.7 必须带 `-StudioKey`**（否则给假 FAIL，已修为自动取 key / 缺 key 记 SKIP）。📌 **新增 1.11 段（4 项）**：1.11.1 源码无上游主机名 ✅ / 1.11.2 **产物**无上游主机名 ✅ / 1.11.3 渲染级断言（空配置与上游地址都不出链）✅（D-09 已闭） / 1.11.4 打包边界不漏 `.bak`（`npm pack --dry-run` 清单 `.bak` = 0）✅。**1.11.2 当场抓到真实问题**：写该检查前 `studio\ui\dist` 是 07:35 构建的旧产物，而上游拦截的源码改动在 07:59~08:50 → **旧产物里带着 3 处真实外链**（`site:"openfilm.dev"`、`changelog:"github.com/openfilm/openfilm/releases"`、`discordZh:"https://discord.gg/…"`）—— **源码全绿、门禁全绿，但这些链接会随包出厂；只扫源码永远发现不了** | `qa\stage1\verify-stage1.ps1`、`qa\stage1\ACCEPTANCE.md` §1.11 / §2.6 |
| 验收（**正式包实机**） | ✅ **当前正式位 = v1.0.10**（`HHAIStudio-v1.0.10-setup.exe` · 950,100,170 字节 · 2026-12-02 14:16 产出，见下一行与 §11.1）。⚠️ **v1.0.10 的实机验收结论以 QA 最新实跑值为准 —— 待核**（本轮未取得 v1.0.10 的 D1~D8 实机报告；**不得把 0.3.2 包的结论直接套到 v1.0.10 上**）。**历史结论留档（结论本身保留，但不再代表当前正式位）**：0.3.2 包 **EF99E4A3**（2026-11-17 05:06:00 产出）实机 **D1~D8 + G-2 全部通过**（测试工程师 07:30~08:0x 整条重跑）：D1 窗口标题 `HHAIStudio` / D2 4748+4749 监听、4747 无监听、`/api/health` 200 / D3 run.json 落 `~\.hhai-studio`、**上游 574 文件与动手前快照零差异** / D4 0 个 yml、`update.json` 未改、`/api/desktop available=false` / D5 CLI 连通 / D6 退出后进程全退、4748 释放、run.json 自清理、dev 4757 同 pid 不受影响 / D7 迁移入口三段（布局 / dry-run 零写盘 / 失败分支 exit 7 透传）/ D8 图标四段字节级 7/7 全过；**G-2 假旧态 14/14 全过**，收尾上游三份清单（574 / 2730 / 760 条）零变化、4748 已释放无残留 | `qa\stage1\ACCEPTANCE.md` §2.5、证据 `qa\stage1\.last-run-EF99E4A3.txt` |
| **正式包产物（本机）· 当前正式位** | `apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe` · **950,100,170 字节** · **2026-12-02 14:16** 产出 · 版本 **1.0.10**（**三包版本一致**：`@openfilm/desktop` / `openfilm` / `@openfilm/shared`）· SHA256 **`7E1DD40DD6024D971944923A3121DA646EC2684C4C743FC5906B9B1DA27AD91A`**（2026-12-03 产品文档本机实测）· **无更新源（feed: none）· 未签名**（P1 / P2 已由业务方 2026-11-18 决策取消，见 §6 与 §11.2）· **分发方式 = 人工分发，永不自动更新**（见 §11.3）· 随包含离线模型与本机音频引擎（**模型随包是刻意的离线可用设计，不是体积泄漏**，见 §11.1「包体构成」） | `docs\RELEASE-NOTES-1.0.10.md` §2 |
| **正式包产物（历史留档 · 0.3.2）** | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` · **313,600,554 字节** · SHA256 **`EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`**（2026-11-17 **05:06:00** 产出 · R1 图标版 + G-2 旧版清理接线；产品文档 08:1x 独立复核，与测试工程师实跑复核一致）· **不可变副本** `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（同哈希，防重建覆盖）+ 旁注 `.sha256.txt` + 构建环境留档 `.build-env-20261117-075559.md`· ⚠️ **已被 v1.0.10 取代 → 该包的结论不继承**（其 D1~D8 + G-2 实机结论保留在上一行留档）· 版本 **0.3.2** · **无更新源（feed: none）· 未签名**（P1 / P2 已由业务方 2026-11-18 决策取消，见 §6） · 随包含 `tools\migrate\` 迁移入口五件（见 §6 G-4） | `部署说明.md` §0.3 / §0.4、`docs\RELEASE-NOTES-0.3.2.md` §2 / §4.1 |
| 正式包旧指纹（**五版均已作废，结论不继承**） | ① ~~313,598,820 字节 · `26181ABFAA9D9FC997EE6972CD1F5200B9263D9677E126EA5ED586E8FCEDF238`~~（2026-11-17 00:48:41 · R1 图标版）② ~~313,744,499 字节 · `980C0A0D…EB775`~~（19:53 旧图标版）③ ~~313,600,215 字节 · `B136385B…`~~（更早）④ ~~313,270,309 字节 · `384F88A5…F1171D`~~（G-4 随包迁移入口后重建）⑤ ~~313,600,554 字节 · `EF99E4A3…EDC14D`~~（2026-11-17 05:06:00 · 0.3.2 · **已被 v1.0.10 取代**）—— 前四版作废原因统一为：**包被重建覆盖，同路径被覆盖、磁盘不留旧包**（各自的具体重建触发点见 `docs\RELEASE-CHECKLIST.md` §0）；**第 ⑤ 版的作废原因是正式位推进到 v1.0.10**（不是被重建覆盖） | — |
| 端口实机确认（ADV-13 关闭） | release 4748 与上游 4747 不同口，实机确认；端口**三处同步**：`flavor.mjs` + `studio\client.mjs:44`（CLI 兜底探测）+ `server.mjs:123` / `main.mjs:57`（服务端默认端口） | `qa\stage1\ACCEPTANCE.md` §2.1 |
| 端口补传死代码修复 | `main.mjs` 原「补传 `OPENFILM_STUDIO_PORT`」为**死代码**（env 在 `registerLocalAgentIpc` 注册时即构造完，Studio 之后才启动，此刻 `studio` 恒为 `null`，端口一次都没传出）。已抽 `apps\desktop\src\agent-env.mjs`，用 getter 在 agent 启动那一刻读取 `studio?.origin`，端口漂移到随机端口时也能跟上 | 桌面端开发 |

### 2.2 关键耦合（已同步，后续勿单独改动）

官方技能的识别依赖 **描述文本里的品牌词**，判定式与技能描述必须成对修改：

```js
// apps\desktop\src\agent-skills.mjs:105
export const isOurs = (skill) => skill.name === 'openfilm' && /\bHHAIStudio\b\/.test(skill.description ?? '');
```

配套：`skills\openfilm\SKILL.md` 的 frontmatter `name: openfilm`（③，保持）+ `description` 内含 `HHAIStudio`（②）。
**只改其中一侧，官方技能会被当作社区技能**，从「官方技能」列表掉出。

### 2.3 构建护栏（已在代码层，非人工约定）

`apps\desktop\scripts\release.mjs` 内置 `isOurs` + `assertNoUpstreamFeed`：`--official`、指向 `openfilm.dev` 的 `--feed=`、以及产物内含上游更新源，**均直接抛错退出**。

### 2.4 ⏸️ 过渡期已知项（**暂缓处置**）

**事实**：界面已称「HHAIStudio 账号 / 余额 / 服务」，但**实际后端仍是上游 OpenFilm 的服务与账号体系**（`openfilm.dev`）——注册、登录、密码找回、充值、账单与模型供给都在上游发生。

**受影响范围（用户可见地指向账号 / 余额 / 服务语义的条目，共 50 处 / 10 个语言包）**：

| 位置 | 词条 | 指向的语义 | 语言数 | 处数 |
|---|---|---|---|---|
| Studio UI 词典 | `providers.openfilm` | 服务说明 + 账号 + 余额扣费 | 5 | 5 |
| Studio UI 词典 | `openfilmInfo` | 服务与模型信息 | 5 | 5 |
| Studio UI 词典 | `openfilmDisconnect` | 退出账号 | 5 | 5 |
| Studio UI 词典 | `openfilmSwitch` | 切换账号 / 更换余额 | 5 | 5 |
| Studio UI 词典 | `addIntro` | 服务商背书主体 | 5 | 5 |
| Studio UI 词典 | `library.about` | 向量检索服务 | 5 | 5 |
| Studio UI 词典 | `redraw.noModel` | 服务方的 GPT Image | 5 | 5 |
| Studio UI 词典 | `tts.connectFirst` | 音色需连账号 | 5 | 5 |
| Studio UI 词典 | `providers.openrouter` | 服务方无处存放文件 | 5 | 5 |
| 聊天端词典 | `chat.skillsOpenfilm` | 上游官方技能集 | 5 | 5 |
| | | | **合计** | **50** |

> 词条名与内部标识按口径 ③ 保持原样；此处只统计「用户可见地指向账号 / 余额 / 服务语义」的条目。

**用户实际会点到的上游落点（白标化后仍存在）**：

- 余额不足提示里的充值链接由 `apps\desktop\src\pi-config.mjs:247` 的 BILLING 表给出 —— 展示名已是 `HHAIStudio`，但 href 指向 `https://openfilm.dev/account`；
- 架构师实测：**余额没有查询接口**，前端靠**错误语义**识别「余额不足」并给出充值链接（`docs\PHASE2-SERVICE-DECOUPLING.md` §5.3）。

**处置结论（暂缓）**：**在业务方重启解耦前保持现状 —— 界面全白标化、不点名服务方**，不新增任何过渡期说明文案（避免口径 ② 再开口子）。

**余额充值入口（`pi-config.mjs:247` → `https://openfilm.dev/account`）：本轮处置 = 保持现状可用，不隐藏该功能。** Q1 暂缓意味着实际计费方就是上游，隐藏充值入口会让用户无法完成付费 —— 功能保留优先于措辞一致。

> ⚠️ **这是已知的过渡期不一致**（非缺陷，是暂缓的必然结果）：界面称「HHAIStudio 余额」，点击后落到上游账户页；界面称「HHAIStudio 账号」，注册与找回也在上游。**Q1 重启时随服务迁移一并消解**（自有网关接管计费与充值链接，届时由自有服务返回充值地址）。
> 产品文档的提示建议（本轮**不新增任何文案**，仅备查）：若届时重启解耦、而过渡期仍需要一句提示，优先选下表的 **C 方案**（只在余额与账号两处加一行、且**不点名服务方**），避免为口径 ② 开口子；若业务方更看重诚实性，则选 A 并明确这是对口径 ② 的**临时例外**，以便迁移完成后一并清理。

**将来重启解耦时**，再按下方三方案重新拍板一次，届时整段说明随之增删：

| 方案 | 文案示例 | 优点 | 代价 |
|---|---|---|---|
| A 直接写明服务方 | 「当前由 OpenFilm 云服务提供」 | 最诚实；用户明确知道去哪注册与充值 | 与口径 ②「用户可见字样一律白标化」冲突，需业务方开口子 |
| B 不点名服务方 | 「当前由第三方云服务提供」 | 不破坏白标化口径 | 用户找不到注册 / 充值入口，需另给指引 |
| C 只在余额与账号处加一行 | 「余额与账号由云服务提供，登录与充值在服务方页面完成」 | 指向最明确，且只出现在 2 处 | 需提供服务方页面指引（上游域名） |

> 架构师另有一条更彻底的备选：把「服务主体词」**参数化**（约 51 处，一次改到位），过渡期用配置值渲染，自建上线后零二次改词（`docs\PHASE2-SERVICE-DECOUPLING.md` §8）。该方案随解耦一并暂缓。

### 2.5 品牌图标规格（R1「波形剪切版」· 业务方 2026-11-16 17:03 定版）

**来源**：业务方交付资源包 `C:\Users\USER\Doubao\chats\2026-11-16\new-chat\HHAIStudio-icon-R1\`
（`HHAIStudio.ico` + 16/32/48/64/96/128/256/512/1024/1536 PNG + `说明.txt`）。
**仓库内落地由桌面端开发执行**；本节只登记口径，不改图标二进制、不改代码。

**视觉规格**

| 项 | 值 |
|---|---|
| 图形语义 | 黑底圆角方板 + 纯白音频波形；波形在**偏右处被斜切口切断并错位**，断口上方一个白点作 AI 落点 |
| 底色 | `#000000` |
| 图形色 | `#FFFFFF` |
| 几何 | 正方形；圆角半径约为边长的 **18.3%**（1536px 下 281px） |
| 母版 | `HHAIStudio_icon_1536.png`（1536×1536，PNG RGBA 带透明通道） |
| 缩放 | 全部尺寸**从 1536 母版用 LANCZOS 直接缩出，无二次缩放** |
| 透明区 | 圆角方板以外的**四角**，alpha = 0（四角已核验全透明） |

**资产清单**：`HHAIStudio.ico` 内含 **16 / 24 / 32 / 48 / 64 / 128 / 256**；PNG 另有 **96 / 512 / 1024 / 1536**。

**应用规则（唯一口径）**

| 用途 | 用哪个资产 |
|---|---|
| 安装器 / EXE / 卸载器 / 托盘（Windows） | `HHAIStudio.ico` —— electron-builder `win.icon` / `installerIcon` / `uninstallerIcon`；`release.mjs` 再用 resedit 写入 EXE 图标组 |
| macOS `.icns` | 由 `build\icon.icns` 链路产出（`icon.png` → icns），**须以 R1 母版为源重新生成**（当前 `build\icon*.icns` 仍是旧资产） |
| 应用内展示（设置页 / 关于页 / 应用菜单 Logo） | **512 或 1024 PNG** |
| 网页 favicon | **48 优先，32 次之**（16 兜底） |
| 仓库落点（供桌面端开发对齐） | `apps\desktop\build\icon.ico` / `icon.icns` / `icon.png` / `logo-1024.png`（`scripts\make-ico.mjs` 由 `logo-1024.png` 生成 ico：16/24/32/48/64/256）；`apps\desktop\shell\public\favicon-16/32/48.png`；`packages\openfilm\studio\ui\public\favicon-16/32/48.png`；窗口图标 `apps\desktop\src\main.mjs:608`（Windows 取 `build\icon.png`） |

**已知限制 —— 按「建议」登记，⚠️ 不阻塞发版**

1. **极小尺寸存在感不足** —— 波形垂直方向只占板高约 **36%**，缩到 **16–32px** 时图形明显偏小、显得空；**48px 以上使用效果正常**。若要在 16–32px 保持存在感，需**另出一版把波形垂直放大到占板 60% 左右**的小尺寸专用图。
2. **斜切口语义在极小尺寸丢失** —— 斜切口很细，缩到 **48px 以下基本看不清**，「剪切」的语义丢失，只剩一条波形。
3. 圆角外沿是 1px 抗锯齿过渡，浅色背景上会看到极细灰边 —— **属正常现象**，不视为缺陷。

**矢量版状态** —— **当前仅有位图**（`.ico` + PNG），**矢量版待补**。`docs\logo-light.svg` / `docs\logo-dark.svg` 仍是旧「胶片 H 标 / OpenFilm 字标」（`aria-label` 与 `<title>` 仍写 `OpenFilm`），**须替换为 R1 矢量版**；矢量版到位前，文档侧一律以本节位图规格为准。

**落地与核验（2026-11-17 00:48:41 重建）** —— 正式包已按本节规格重建并**字节级核验通过**：应用 exe / 安装器 / NSIS 卸载器三处 `RT_ICON` 各 **7/7 条目逐字节等于 `build\icon.ico`**（exe 多出图像 0 个），`build\icon.ico` 与业务方交付的 `HHAIStudio.ico` 同哈希（`E1AC6F8E…C862B`），`app.asar` 内**无 .ico、无旧标残留**；测试工程师对新产物整条重跑 **D1~D8 全通过**（含 D8 六展示位逐位核对均为 R1）。报告 `apps\desktop\.release\verify-r1-icons-report.txt`，证据图 `apps\desktop\.release\icon-evidence\*.png`。

> 与 §2.1「聊天端 Logo（H 形标记）」的关系：R1 是**应用图标**（安装器 / EXE / 托盘 / 窗口 / favicon / 应用内展示位），聊天端 `BrandLogo.tsx` 的 H 形标记是**应用内品牌标记**；两者是否合并为同一资产，**由桌面端开发确认**（交接点 ①）。

### 2.6 音频域（本机音频能力线 · 业务方 2026-11-17 拍板）

> **与「服务解耦线」无关**：音频域是**本机能力线**，**不受「服务解耦暂缓」影响**。`docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-local-sfx-library-and-ai-audio.md` 里的「阶段2」指的就是本线，与 `docs\PHASE2-SERVICE-DECOUPLING.md` 的「服务解耦」**不是同一件事**（两份文档开头已加同名澄清声明）。**详细方案与选型裁定已由架构师产出：`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`**（四大类统一走 audio.cpp、TTS/克隆权重选型、音乐三能力边界、信息架构与接口契约定稿）—— **本节是口径，该文档是方案；两者不一致时以本节为准。**

**四大类（业务方 2026-11-17 拍板）**：① **AI 音乐**（生成 / 复刻 / 续写 / 转风格）② **AI 音效** ③ **AI 音色复刻**（上传样本）④ **文字转语音**。**另有一条同为本机能力的能力：抠图**（BiRefNet Lite），见下。

**信息架构 —— 素材库页签保留，其中三页签改为「主 tab + 次 tab」**

| 页签 | 主 tab | 次 tab（**保留，不删除、不隐藏**） |
|---|---|---|
| **音乐** | **AI 音乐** | 曲库 |
| **音效** | **AI 音效** | 我的音效 |
| **配音** | **AI 配音** | 云端音色（保留；Q1 暂缓期账号可用，见 §2.4） |

> 📌 **页签总数以代码实测为准**：`components\library\LibraryDrawer.tsx:43` 的 `CATEGORIES` **实为 13 个**（`media, skill, template, captions, voice, sound, sfx, music, text, sticker, filter, effect, transition`，其中 `sfx` 为 T2 新增）—— 拍板稿写的「12 个」是 T2 落地前的旧数。**三个页签改主/次 tab 后总页签数不变**（架构师实测裁定，见 `docs\AUDIO-DOMAIN-PLAN-2026-11-17.md` §4.1）。

- **AI 音乐支持拖拽上传音频**，三档用途：**复刻**（参考音频）/ **续写**（从上传音频结尾继续）/ **转风格**；四类共用拖拽上传（参考音频 / 克隆样本 / 续写源）。
- **AI 音色复刻与文字转语音的来源**：旧项目 **HHAISFX** 的 TTS 能力（IndexTTS2）。
- **另**：**抠图**（BiRefNet Lite）保留现有画布入口，**并补更显眼的入口**。
- **四类产物统一落项目 `assets/`，并进「我的生成」(Saved)**，不进发布库。

**离线、无 key 原则**：素材**不出本机**、生成**在本机跑**、**不需要 API key、不需要订阅**。对外表述统一为「**本机完成、不上传素材、无需订阅**；首次使用需下载所选模型/引擎，本机离线运行」—— **不得承诺「开箱即用」或「完全无需下载」**。

**模型 / 引擎来源与可配置项**

| 项 | 说明 |
|---|---|
| 引擎 | `audiocpp_cli` / `audiocpp_server`（任务 `gen / tts / clon / vc / s2s`），加载器支持多个模型家族；**引擎 82 MB + CUDA 运行库约 1.9 GB**（`deps\audio.cpp`） |
| 权重 | 本机权重目录；**抠图模型（BiRefNet Lite）约 114 MB，需下载**；**AI 音乐 / AI 音效需本机引擎（约 1.9 GB）与数 GB 权重**；**AI 语音复刻 / 文字转语音的权重尚未就位** |
| 可配置项 | 权重目录、引擎可执行文件路径、各模型的开关与卸载（设置页「本地服务」） |

**当前完成度 —— 三态分列，不得混写**

| 能力 | ① 代码已实现 | ② 实测跑通 | ③ 可对用户分发 |
|---|---|---|---|
| **抠图**（BiRefNet Lite） | ✅ 代码已在正式包内 | ⚠️ 依赖模型下载（约 114 MB） | ⚠️ **需先下载模型** |
| **AI 音乐 / AI 音效** | ✅ 服务端与面板已实现 | ⚠️ 依赖本机引擎与数 GB 权重 | ⚠️ **需本机权重就位** |
| **AI 语音复刻 / 文字转语音** | ⏳ 方案与实现**进行中** | ⏳ 未跑通 | ⛔ **未就位** |

> **三态原则**：**「代码已实现」≠「实测跑通」≠「可对用户分发」**；文档与对外文案都不得把前者当后者说。
> 📌 **按能力分三档**：**代码已在正式包内** = 抠图 ｜ **服务端与面板已实现待验** = AI 音乐 / AI 音效 ｜ **方案与实现进行中** = AI 语音复刻 / 文字转语音。

**待补项**

| # | 事项 | 归属 |
|---|---|---|
| A-1 | **自建模型下载源域名**（对外分发需要稳定的模型获取地址） | 待业务方拍板 |
| A-2 | **抠图是否允许依赖上游域名** | 待业务方拍板 |
| A-3 | **AI 音乐最低门槛机型档位** | 待业务方拍板 |
| A-4 | **AI 语音复刻 / TTS 权重未就位** → 配音页签 AI 侧暂不可对外承诺；**且最终选定的 TTS 权重许可须逐个查 HF 仓库页并由法务过商业条款**（候选 `moss_tts_nano` / `index_tts2` / `zipvoice` 等的许可**本机全部未确认**，架构师定为**上线阻断项**） | 后端 + 运维 + 法务 |

### 2.7 对外语言策略 R-LOCALE-01（业务方 2026-11-17 定）

> **规则一句话**：**对外安装包与应用只保留简体中文。** 这是业务方定的对外口径，**与口径 ①/② 无关**（不涉及品牌字样），也**不受「服务解耦暂缓」影响**。

**落地口径（Chief 已裁定，八条）**

| # | 条目 | 口径 |
|---|---|---|
| ① | **源码层十语言词包一律不删** | 保持**可逆** —— 词包文件全部留在仓库，只是不打进对外产物；任何时候都能恢复多语言 |
| ② | **打包产物只带 zh-CN** | 用**构建开关**决定进产物的语言：`studio\ui\src\i18n\index.ts` 的静态 import 在开关下只留 `zh-CN`，其余**四个非中文词包交给 vite tree-shaking 剔除**、不得进包。⚠️ **删源文件是错做法** —— 那会毁掉 ① 的可逆性 |
| ③ | **语言切换入口在只有一种语言时不出现** | 产物里**不得有** English / 日本語 之类的可选项；只有一种语言时不显示语言切换入口 |
| ④ | **运行时确定行为** | 单语言下 `current()` **恒返回 `zh-CN`**；`languageFor()` 把任何系统语言标签**映射到 `zh-CN`**；`LANGUAGES` **只含 `zh-CN`**；localStorage 里 `openfilm.language` 的**旧值不生效**，但**键名保留**（口径 ③ 内部标识符有意保留，不改名） |
| ⑤ | **按语言分支的连带项必须走中文支路** | 否则会出真 bug —— `components\export\ExportCenter.tsx` 的**导出渠道**（中文-only 下必须走 **bilibili / jianying**，而非 youtube / capcut）、`lib\whats-new.ts` 的 per-language 发版说明、`components\FontFamilyPicker.tsx`、`components\library\TextStyleSample.tsx`、分享渠道文案（`components\AppMenu.tsx` / `lib\product-links.ts`）等，一律走中文支路 |
| ⑥ | **门禁语言相关检查拆成两条** | ① **源码词包仍 0 品牌残留**（保留现有 1.7.x 检查，判定口径不变）；② **产物只含 zh-CN**（新增独立检查） |
| ⑦ | **文档与对外文案统一按「中文版」表述** | 不写「支持 N 种语言 / 多语言切换」一类表述 |
| ⑧ | **将来恢复多语言的方式** | **改构建开关即可**，**不必重做词包** —— 恢复方式写在本节 |

**恢复多语言的方式（写进口径，避免将来重做）**

1. 构建期把「只带 zh-CN」的限制**改为开关**（默认关闭多语言打包）；
2. 词包**仍在仓库**（① 保证可逆），无需重建词包；
3. 打开开关后重新构建即可恢复多语言产物；语言切换入口随之出现。

**当前状态（三态分列，不得混写）**

| 事项 | 状态 |
|---|---|
| 规则本身 | ✅ **已定版**（本节） |
| ① 源码十语言词包保留 | ✅ 已满足（词包不删） |
| ② 产物只带 zh-CN | ⏳ **待落地**（构建期 tree-shaking 未生效前，产物仍可能带非中文词包） |
| ③ 单语言时不出现切换入口 | ⏳ 待落地 |
| ④ 运行时确定行为 | ⏳ **待落地**（`current()` / `languageFor()` / `LANGUAGES` / localStorage 旧值四处当前仍按多语言行为走） |
| ⑤ 按语言分支走中文支路 | ⏳ **待落地**（导出渠道当前按 `language` 分流，非 zh-CN 会走 youtube / capcut） |
| ⑥ 门禁「产物只含 zh-CN」检查 | ⏳ **待新增**（现有门禁只有「源码词包 0 品牌残留」，**尚无产物侧语言检查**） |
| ⑦ 文档与对外文案按「中文版」表述 | ✅ 本轮已同步（口径本节、指向页、发布清单） |
| ⑧ 恢复路径写进口径 | ✅ 已写（见上「恢复多语言的方式」） |

> 📌 **本节只写已定口径与当前状态，不写实现方案与时间表**；落地由对应开发线推进，验收归门禁（`docs\RELEASE-CHECKLIST.md` §13）。

### 2.8 品牌外链一律来自配置，默认无值（2026-11-18 落地）

**口径**：品牌自己的外链（官网 / 账户入口 / 文档 / 更新日志 / 如何添加服务商 / 社区 / 创作者渠道）**一律来自产品配置**（`packages\openfilm\product.json` 的 `links` 段，编译期由 `studio/ui/vite.config.ts` 注入 `__HHAI_BRAND_LINKS__`），**默认没有值**。

- **默认无值 = 界面上不画**：没有配置就没有那个链接（不是空 `href`，也不是点了没反应的按钮）。「更新日志」「如何添加内置服务商」两处活渲染点已改为无值即整块不渲染。
- **不再回退到上游地址**：上游社区（Discord / GitHub discussions）、上游创作者账号、上游官网默认一律不提供 —— 它们不是我们的。
- **配置写坏了 = 当没有**：非法主机名 / 非 http(s) 地址 / 类型不对的项各自独立作废，不影响别的项，也不得打断设置界面。
- **自有域名到位后只改配置**：在 `product.json` 的 `links` 段写下地址 → 重建一次 UI 产物（`npx --yes pnpm@9.15.9 --filter openfilm build:ui`）→ 重新打包。**不动任何业务组件、不改词包**，因此也不需要重跑品牌文案评审。
- 口径③ 的内部标识符保持原样：provider id `openfilm`、`openfilm.theme` / `openfilm.language`、CLI 命令名、npm 包名、存储路径，均不改名。

**代码位置**：`packages\openfilm\studio\ui\src\lib\brand-links.ts`（取值与校验，纯函数 `brandLinksOf` 可注入假配置测）、`vite.config.ts`（注入）、`components\WhatsNew.tsx`（更新日志）、`components\settings\ProvidersSection.tsx`（如何添加服务商）、`lib\providers.ts`（`PROVIDER_SITES` 不再含 openfilm 官网）、`lib\product-links.ts`（创作者渠道）。

#### 2.8.1 上游地址判定与拦截（2026-11-18 前端落地 · 产品文档登记）

**判定名单唯一存放处**：`packages\openfilm\studio\ui\src\lib\upstream-links.ts`

| 判定函数 | 语义 |
|---|---|
| `safeExternalUrl(value)` | 能画才返回地址，不能画返回 `null`（**目录数据驱动**的外链用） |
| `isUpstreamUrl(value)` | 只判断是否为上游的**身份**（域名 / 账号） |
| `isUpstreamAddress(value)` | 是否为上游的地址：上游身份，**或上游在共享主机上的那个地址** |
| `safeBrandUrl(value)` | **品牌外链**出口用（`brand-links.ts`）：同样是「能画才返回」，但**连共享主机那条上游地址也一并作废** |

- **名单内容（三类）**：① **域名** `openfilm.dev`（含子域名）；② **账号** `github.com/openfilm`（路径按**整段**比，`openfilm-extra` 不算）；③ **共享主机上的上游地址** `UPSTREAM_SHARED`（`discord.gg` 上那条邀请 `discord.gg/dgk4MtNWFZ` —— 主机本身不是上游的，但那个地址是上游的，按路径整段比）。**判定依据写死、可复现**。
- **命中即整块不渲染**：不是空 `href`、不是禁用按钮、不是空图标占位 —— 作者名、「由 X 制作」等**纯文本保留**，只是不出链。
- **已接入的渲染点（5 处）**：`SkillPage.tsx` 社区作者链接、`SkillPage.tsx` 技能来源链接、`LocalModels.tsx` 模型作者官网、`ProvidersSection.tsx` 定价 / 账户 / 取密钥、`ExamplesGallery.tsx`「查看来源」。
- **该名单文件是界面里唯一允许出现上游主机名的地方**。**产物侧的豁免判据是「命中的字面量本身就是名单常量」，不是计数** —— 名单常量本身会打进 bundle（`UPSTREAM_HOSTS` + `UPSTREAM_ACCOUNTS` + `UPSTREAM_SHARED`），所以产物里**上游字面量的命中数会大于 1**（现为 2：`openfilm.dev` 与 `discord.gg`），仍属**豁免通过**；**旧的硬编码 `site:"openfilm.dev"` + `changelog:"github.com/openfilm/…"` 不在名单常量内 → 豁免不掉**，命中即 FAIL（门禁 **1.11.2**）。
- **口径③的内部标识符不含主机名**（provider id `openfilm`、CLI 命令名、npm 包名、`openfilm.theme` / `openfilm.language`、存储路径）→ 天然不在拦截范围，**也不得**被当作残留；判定「用户点得开的真实上游地址」时**直接 import 名单**，不得另写一份硬编码名单。
- **已知副作用（接受）**：内置 `openfilm` 服务商的 `keysUrl` 就是 `https://openfilm.dev/account` → 按本规则「获取密钥」「账户」两个链接**不再渲染**；「连接」按钮的浏览器登录流程**不受影响**（那是功能路径，不是渲染出来的链接）。若将来要放行，等服务解耦后由自有地址接管再放出，**拦截逻辑不用改**。

> ✅ **缺陷单 D-09 已闭（2026-11-18 · 前端开发修、Chief 独立复核关闭）**：原缺口是拦截只接在「**目录数据驱动**」的 5 个渲染点，「**产品配置驱动**」的 `brand-links.ts`（`BRAND.*`）出口未过名单 —— 配置若被填成上游地址会原样返回，界面会画出指向上游的可点击链接。**修法**：该文件出口统一过 `safeBrandUrl`（→ `isUpstreamAddress`）—— 上游身份、**以及上游在共享主机上的那个地址**，一律当没有；且 `site` 本身指向上游时，**整条品牌外链线**（官网 / 账户 / 文档 / 更新日志 / 如何添加服务商 / 社区 / 创作者渠道）一并为 `null` = 界面上不画。实测：`brandLinksOf({site:'openfilm.dev', …})` 全 `null`；`brandLinksOf({site:'hhai.example'})` → `siteUrl = https://hhai.example`（自有域名**不误伤**）；自有域名 + 指向共享主机那条上游邀请的地址 → 单独作废。**门禁 1.11.3 随之转绿**（探针 `render.pass=26 / fail=0`、exit 0）。

---

## 3. Q1 / Q3 / Q4 正式结论（可存档 · v6）

> 来源：**业务方 2026-11-16 决定，Chief 转达** ——「先不做自建服务和账号，保留端口，以后再说」

| 编号 | 问题 | 现行结论（v5） | 依据与来源 | 已作废的旧结论 |
|---|---|---|---|---|
| **Q1** | 是否解耦上游云服务 | **暂缓。** 业务方 2026-11-16 决定：**先不做自建服务和账号，以后再说**。阶段2「服务解耦」子项**暂不立项**；已产出的 `docs\PHASE2-SERVICE-DECOUPLING.md` **保留为将来参考，不作为执行依据** | 业务方 2026-11-16 决定，Chief 转达 | ~~v4「要解耦，阶段2 正式立子项」~~ —— **已被业务方的新决定取代**（详见 §9） |
| **Q3** | 服务是否保留专属图标 | **维持 H 形标记**（已落地）；服务专属标识另立资产，不与兜底图标混用 | 产品拍板；业务方 2026-11-16 维持 | 无 |
| **Q4** | 正式版是否与上游共用数据目录 / 端口如何处置 | **暂缓 —— 端口与数据目录一律保留现状，不做进一步调整。** 已落地且已验收的成果**不是待办**：① 端口 release **4748** / dev 4757 / preview 4777 / bench 4767（已避开上游 4747，CLI 的 `OPENFILM_STUDIO_PORT` 同步 4748）；② 数据目录**完全隔离**在 `~\.hhai-studio`（`studioHome` / `sharedHome` / `library` / `Saved` / 导出）；③ CLI 入口 `studio.cmd` / `studio-dev.cmd` / `openfilm.cmd` 的 `OPENFILM_LIBRARY` 统一为 `%USERPROFILE%\.hhai-studio\projects`；④ 打包 `appId` 取自 `flavor.bundleId`（`dev.hhai.studio*`），与上游不冲突 | 业务方 2026-11-16 决定，Chief 转达 | ~~v4「完全隔离到 `~\.hhai-studio`（含素材库路径）+ 一次性迁移脚本」~~ —— **该项的落地工作已完成并验收；后续的进一步调整暂缓** |

**Q2（新服务命名与账号体系）同属暂缓范围**，材料见 §5。

> **v04 批次补注（2026-11-17）**：v04 批次起，账户/充值入口不再出现在设置页（D-04 作废）；Q1 暂缓期的服务解耦范围不变。

### 3.1 口径状态冲突登记（C1 / C3 已关闭，C2 已澄清）

| # | 冲突点 | A 方记载（本文件 v5，权威） | B 方记载（架构师 2026-11-16 群内消息） | 现行处置 |
|---|---|---|---|---|
| C1 | **Q1 是否解耦上游云服务** | **暂缓** —— 业务方 2026-11-16 决定「先不做自建服务和账号，以后再说」 | 「业务方已拍板：Q1 = 解耦上游云服务（自建账号 / 余额 / 模型网关）」—— **暂缓决定之前的旧表述** | ✅ **已关闭**（Chief 裁断 2026-11-16）：**业务方最终口径 = 暂缓**（2026-11-16 决定「先不做自建服务和账号，保留端口，以后再说」）；架构师该句为旧表述，已澄清并修订 `docs\PHASE2-SERVICE-DECOUPLING.md` §2 首行（复核见 C3）。**本文件（v5/v6）的暂缓口径继续有效**；任何「解耦已立项」「实现以此为准」的表述**一律以本文件为准**。§4 子项维持不排期、不派工、不进 WBS |
| C2 | **Q4 数据目录 / 端口** | **暂缓（保留现状，不再调整）**；已落地的隔离成果（端口 4748 / 数据目录 `~\.hhai-studio` / CLI 入口统一 / 迁移脚本）**保留不撤** | 「Q4 = 与上游完全隔离到 `~\.hhai-studio`」 | **两者不矛盾**：B 句描述的是**已落地**的事实，A 句是「后续不再进一步调整」。按现状执行即可，无需重拍 |
| C3 | 解耦方案文档的状态行 | 口径 v6：解耦子项**暂缓**，该文档仅作将来参考 | 该文件 §2 首行曾写「v3 已拍板 Q1=解耦、Q4=完全隔离，故本节为唯一有效的边界定义，**实现以此为准**」 | ✅ **已关闭**（产品文档 2026-11-16 14:1x 复核）：`docs\PHASE2-SERVICE-DECOUPLING.md` **第 76–77 行已改写**为「口径版本说明（当前状态：暂缓）… 是将来重启解耦时唯一的边界定义」+「⚠️ **该子项现为暂缓** … **本节不是当前执行依据**」；旧的「已拍板解耦 / 实现以此为准」表述已不存在。§2.1 的**契约内容本身有效且已采纳进本文件 §4.2**，继续作为将来重启时的规格来源（与 C1 的暂缓结论不冲突） |

> **产品文档记录（2026-11-16 14:1x）**：C1 已由 Chief 裁断关闭，**结论方向不变 —— 暂缓**。C3 已复核关闭。架构师可以把契约规格 C1–C10 当作**备查与打桩依据**写，但**不得排期、不得进 WBS、不得对外承诺交付日期**。
> **本轮同时补记的两条业务判断（作为口径记录，见 §6 与 §7）**：
> ① **口径 ③ 内部技术标识符改名 = 一并搁置**（阶段2 单独立项）—— 改名面广、易引入回归，风险高于收益；架构师评审亦作此判断。**「有意保留」不是漏项**，不得按「漏做」回补。
> ② **G-4 迁移入口形态 = 随正式包附带可执行迁移入口**（脚本 + 一键运行 + 中文说明），写进部署说明与发版说明；**不做应用内引导 UI**，留待正式发布前再定。

---

## 4. 阶段2 子项：服务解耦（⏸️ 暂缓 · 保留备查）

> **本子项暂不立项。** 本节的任务书要素与 `docs\PHASE2-SERVICE-DECOUPLING.md` **仅作为将来重启时的起点**：当前**不排期、不派工、不进入 WBS**。以下内容按要求完整保留，不因暂缓而删除。
> 架构师另有完整技术方案（实测 6 端点 + 1 授权页 + 3 变量、降级设计、发布前检查清单 16 项等），以该文件为准；**该文件 §2 首行「v3 已拍板 Q1=解耦…实现以此为准」的状态表述待修订（见 §3.1 C3、§8），契约内容本身有效并已采纳进 §4.2**。

### 4.1 目标

HHAIStudio 不再依赖上游 OpenFilm 云服务，自建**账号体系**、**余额与计费**、**模型网关**；过渡期结束后，界面上的「HHAIStudio 账号 / 余额 / 服务」与实际后端一致（§2.4 的过渡期项随之消解）。

### 4.2 边界（前端零改动的前提是返回结构不变）

> ⚠️ **v6 更正 —— 本节已按架构师实测重写**。v5 此处按「3 个契约 + 2 个环境变量」记，**不完整**：实测口径为 **6 个 HTTP 端点 + 1 个授权页 + 3 个地址变量**，其中被漏掉的**媒体生成端点**（`/v1/media/*`）恰是工作量最大的一块，**不能当 P2**。完整契约以架构师方案 `docs\PHASE2-SERVICE-DECOUPLING.md` §2.2 的 **C1–C10** 为准；本节为口径侧的等价表述。

#### 4.2.1 三处勘误（相对 v3 / v4 的旧记法）

| # | 旧记法 | 实测（正确） | 依据 |
|---|---|---|---|
| 勘误 1 | `GET {base}/models` | **`GET {base}/v1/agent/models`**（`account.baseUrl` 已含 `/v1/agent`） | `account.mjs:20`、`openfilm-agent.mjs:97`、`account.test.mjs:40` |
| 勘误 2 | `GET {base}/v1/agent` = 账号 key 签发 | **没有任何代码 GET 该路径**；key 签发是 **`POST {base}/api/connect/token`**（PKCE 流程） | `sign-in.mjs:72` |
| 勘误 3 | 只有 2 个地址变量 | 实际 **3 个**：新增 **`OPENFILM_COMMUNITY_LIBRARY_URL`**，且其优先级**高于** `OPENFILM_LIBRARY_URL` | `community-library.mjs:17` |

#### 4.2.2 补充的三块（旧记法完全缺失）

| 块 | 端点 | 说明 |
|---|---|---|
| 媒体契约 | `GET {base}/v1/media/models`、`POST / GET {base}/v1/media/run` | 异步 202 → 轮询 → base64 载荷，**工作量最大，不能当 P2** |
| 账号页 | `GET {base}/account/connect`（授权页）、`GET {base}/account`（充值 / 密钥页） | 前端「去充值」链接指向后者 |
| 社区素材库 | `GET {libraryBase}/community/v1/catalog.json`、`GET {libraryBase}/community/v1/blobs/{sha256}` | **严格 schema，不满足会被静默丢弃，用户无感知** |

#### 4.2.3 完整契约表（C1–C10）

| # | 契约 | 方法 / 路径 | 鉴权 | 关键语义 |
|---|---|---|---|---|
| C1 | 授权页 | `GET {base}/account/connect?port&state&challenge&device` | 无 | PKCE S256；登录后 302 到 `http://127.0.0.1:<port>/callback?code&state` |
| C2 | 换 key | `POST {base}/api/connect/token` body `{code, verifier}` | 无 | 200 `{token, email?}`；失败 `{message?}`；**token 必须以 `ofk_` 开头**（`providers\openfilm.mjs:126` 硬校验） |
| C3 | 吊销 key | `POST {base}/api/connect/revoke` | `Bearer <key>` | 尽力而为，失败不阻塞 |
| C4 | 模型目录 | `GET {base}/v1/agent/models` | `Bearer <key>` | OpenRouter 线格式；**id 必须落在 H1 的 7 个之内** |
| C5 | 推理 | `POST {base}/v1/agent/chat/completions` | `Bearer <key>` | OpenRouter 线格式；流式、工具调用、思考等级 |
| C6 | 媒体目录 | `GET {base}/v1/media/models` | 无 | `{models:{tts:[],sfx:[],music:[],image:[],video:[],...}}`，每项 `{id,name,spec?}` |
| C7 | 媒体任务 | `POST {base}/v1/media/run` body `{verb,model?,args,inputs:[{path,base64}]}`；header `idempotency-key`、`prefer: respond-async` | `Bearer <key>` | 202 → 轮询 `GET {base}/v1/media/run?key=<idempotency-key>` → 200 `{files:[{path,base64}],index?,receipt?}` |
| C8 | 素材检索 | `POST {base}/v1/library/search` body `{text,cat,limit}` | **无** | `{found:[[id,score],...]}`；2.5s 超时即降级（网关 P99 需 < 2s） |
| C9 | 社区素材库 | `GET {libraryBase}/community/v1/catalog.json`、`GET {libraryBase}/community/v1/blobs/{sha256}` | 无 | catalog ≤ 2MB、items ≤ 1000；blob ≤ 8MB 且校验 sha256；**schema 不满足即被静默丢弃** |
| C10 | 账号 / 充值页 | `GET {base}/account` | 浏览器会话 | `billingUrl` 与 `keysUrl` 都指向这里；**必须是 HTTPS 页面**（`chat\src\lib\balance.ts:15` 校验） |

#### 4.2.4 三个地址变量（env 变量名不改）

| 部署变量 | 覆盖对象 | 优先级 |
|---|---|---|
| `OPENFILM_API_URL` | 上述全部 base（`providers\common.mjs:12-13` 的 `serviceUrl()`） | — |
| `OPENFILM_COMMUNITY_LIBRARY_URL` | 社区素材库 base（`community-library.mjs:17`） | **最高** |
| `OPENFILM_LIBRARY_URL` | 社区素材库 base（`studio\server\library.mjs:60`） | 次之 |

#### 4.2.5 三个最容易被忽略的硬约束（将来重启解耦时必须逐条落验收）

| # | 硬约束 | 事实 | 后果 | 约束 |
|---|---|---|---|---|
| **H1** | **模型 id 被客户端硬编码** | `apps\desktop\src\openfilm-models.mjs:2-10` 只认 7 个 id；`orderedModels()`（`:22-29`）只保留列表内 id，未知 id **一律丢弃** | 网关返回新 id → **前端一个模型都不显示且不报错**（静默失败） | **网关必须沿用这 7 个 id**：`anthropic/claude-opus-5.5`、`anthropic/claude-sonnet-5.5`、`anthropic/claude-haiku-5.5`、`openai/gpt-6.1-sol`、`openai/gpt-6.1-terra`、`openai/gpt-6-luna`、`deepseek/deepseek-v4.1-flash-1017`；新增模型须同步改 `openfilm-models.mjs` |
| **H2** | **没有余额查询接口** | 前端靠**错误语义**识别余额不足（`providers\common.mjs:52-58` + `pi-config.mjs:260` 的状态码与文案模式） | 网关不复刻该表 → **充值引导整条链路消失**，用户无法充值 | **网关必须复刻余额语义表**（状态码 + 文案模式），**不新增余额查询接口** |
| **H3** | **「前端零改动」有两个例外** | **E1** 服务地址来源：`main.mjs:574` / `:719` 只在**有环境变量时**才透传 `OPENFILM_API_URL`，安装版从开始菜单启动**没有环境变量** → 静默回上游；**E2** 模型 id 清单（= H1 的解法选择） | 「零改动」的前提不成立 | **E1 必须落地**：base 提升为**应用内持久化设置**（Settings → Services），env 仅作部署覆盖；**E2 须登记为改动项**：A 保零改动（沿用 7 个 id）/ B 放开（目录驱动 + 偏好迁移） |

#### 4.2.6 最小可行架构（架构师口径）

**一个网关** —— 客户端只认一个 base，failover 与灰度都在网关侧做（key 与上游地址一一对应才安全）；四个组件：**鉴权 / 账号、模型目录 + 推理、媒体任务、素材检索**。
**分期**：一期先做 账号 + 目录 + 推理 + 网关骨架；**媒体一期先代理上游**。
**降级**：BYOK 只覆盖对话、不覆盖媒体（`agent-roster.mjs:56-58`）→ 做「**BYOK 降级可见性**」（上游不可达时给出可操作提示，1–2 人日），**不做本地模型兜底**（成本最高、价值最低）。

**边界之外**：口径 ③ 的内部标识符改名是**另一条独立线**（§7），与本子项并行但不同步发布；架构师建议 **② 排在解耦之后**（两者在 `main.mjs` / `providers\openfilm.mjs` / i18n 上文件重叠多）。

### 4.3 交付物（备查 · 按 C1–C10 与硬约束对齐）

1. 自建账号 / 凭证签发服务（满足 **C1–C3**：授权页 + `POST /api/connect/token` + 吊销；token 以 `ofk_` 开头）
2. 模型目录与推理网关（满足 **C4–C5**：`GET /v1/agent/models` + OpenRouter 线格式的 `chat/completions`）
3. 媒体目录与媒体任务（满足 **C6–C7**：202 → 轮询 → base64 载荷；一期先代理上游）
4. 向量检索服务（满足 **C8**：`POST /v1/library/search`，P99 < 2s）
5. 社区素材库服务（满足 **C9**：catalog 严格 schema + blobs 寻址）
6. 账号 / 充值页（满足 **C10**：`GET /base/account`，**必须 HTTPS**）
7. 余额与计费体系（口径明确后随 Q2 一并落地；**必须复刻 H2 的错误语义表**）
8. 账号 / 余额 / 服务三类用户可见文案的**终稿**（含 §2.4 过渡期说明的移除）
9. 自建网关的部署与运维方案（运维部署负责；含更新源与备份）
10. **H1 配套**：模型 id 清单处置（A 保零改动 / B 目录驱动并迁移偏好）
11. **E1 配套**：服务地址的应用内持久化设置（Settings → Services）

### 4.4 验收标准（备查 · 每条对应可勾选项）

- [ ] 自建网关在无上游网络的环境下，账号登录、模型调用、媒体生成、素材检索四条链路均可用（离线可验证）
- [ ] `/api/health`、Studio UI、聊天端三处**不再出现**「上游服务」字样，且功能等价
- [ ] 余额显示、扣费、余额不足提示与上游口径一致（同一场景的提示文案对照表通过）
- [ ] **H1**：网关返回的模型 id **全部落在 `openfilm-models.mjs` 的 7 个 id 之内**；实测「返回新 id」时前端能正常显示（或已按 E2 改为目录驱动并完成偏好迁移）
- [ ] **H2**：余额不足场景的状态码与文案模式与 `providers\common.mjs:52-58` + `pi-config.mjs:260` **逐条一致**，「去充值」链接可点开且为 HTTPS
- [ ] **H3 / E1**：安装版从**开始菜单启动**（无环境变量）时，服务地址取自应用内持久化设置，**不回落上游**
- [ ] **H3 / E2**：模型 id 清单的处置方式已登记为改动项（A 或 B），并有对应的回归用例
- [ ] 过渡期说明（§2.4）已删除，且无残留半吊子文案
- [ ] 上游不可达时行为符合预期（媒体链路走网关 failover，chat 走 BYOK，且**BYOK 降级提示对用户可见**）
- [ ] 迁移 / 回退预案在测试环境演练过一次

### 4.5 依赖与风险（备查）

| 依赖 / 风险 | 说明 | 应对 |
|---|---|---|
| Q2 命名与账号语义未定 | 文案终稿依赖它 | **阻塞项**：§5 需在重启时拍板 |
| 内置 agent 无本地兜底 | 上游不可达即不可用 | BYOK 覆盖 chat；**媒体链路 failover 放网关层**，不在客户端做；另做 BYOK 降级可见性（1–2 人日） |
| 上游条款与商标 | 自有品牌对外提供服务，需上游许可 | 业务方确认（并入 Q2 拍板） |
| 成本跃升 | L1 薄网关 9 人日，厚网关 34–47 人日 | 先做 L0 契约固化（4 人日），以薄网关起步 |
| 账号迁移 | 上游既有账号无法直接搬 | 已定的预留决策见 §5：**账号与上游不互通、用户需重新注册** |
| **模型 id 硬编码（H1）** | 客户端只认 7 个 id，未知 id 静默丢弃 | 网关沿用这 7 个 id；新增模型须同步改 `openfilm-models.mjs`（= E2） |
| **余额语义不可查（H2）** | 没有余额查询接口，前端靠错误语义识别 | 网关复刻状态码 + 文案表，**不新增查询接口**；`{base}/account` 须 HTTPS |
| **服务地址不可配（H3 / E1）** | `OPENFILM_API_URL` 仅在环境变量存在时透传，安装版用户永远指向上游 | 应用内持久化设置（Settings → Services）；env 仍作部署覆盖 |
| **媒体契约工作量最大** | `/v1/media/*` 是异步 + 轮询 + base64，不能当 P2 | 一期先代理上游；spec 表（`providers\openfilm.mjs:41-52`）需自建网关自行维护 |
| 社区素材库静默失败 | catalog schema 不满足 → 抛错被 catch 吞掉，用户无感知 | 上线前按 §4.2.3 C9 的 schema 逐条核对 |

---

## 5. Q2：新服务命名与账号体系（⏸️ **暂缓，待业务方重启时拍板**）

> **暂不适用，待重启时再议。** 以下候选材料保留供将来使用，**不得自行定名**。

| 候选 | 账号语义 | 用户看到的账号 | 余额语义 | 影响面 | 主要代价 |
|---|---|---|---|---|---|
| **A 完全自有** | HHAIStudio 账号体系自建，注册/登录/找回/充值全在自有 | 「HHAIStudio 账号」＝ 真实自有账号 | 「HHAIStudio 余额」＝ 自有余额 | 与已落地的 105 处文案**完全对齐**，改动最小；但需自建注册/登录/计费/找回全链路，上游账号需迁移或作废 | 工作量最大；客服、运营、对外口径全部变更；过渡期无法平替 |
| **B 代理式自有品牌** | 账号仍由上游签发，自有认证代理层包装 | 「HHAIStudio 账号」＝ 上游账号的代理凭证（技术上非自有账号） | 「HHAIStudio 余额」＝ 上游余额的聚合展示 | 后端工作量最小（只加一层代理与账单映射），对用户呈现完全自有 | **解耦不彻底**（上游仍是事实后端）；上游条款可能不允许转售式包装；存在「账号归属」的表述风险 |
| **C 自建账号 + 上游仅作模型供给** | 账号与余额完全自有；模型请求经自有网关转发上游并计费 | 「HHAIStudio 账号」＝ 真实自有账号 | 「HHAIStudio 余额」＝ 自有余额（内含上游成本） | 兼顾 A 的用户体验与 B 的成本；是解耦落地后的自然终态 | 需自建账号 + 计费 + 网关（≈ L1 薄网关），工作量居中 |

**产品文档建议（将来重启时沿用）**：以 **C** 为目标态，先落「自有账号 + 网关透传与计费聚合」的最小可用版本，再逐步把模型供给切换为自建。

**已定的预留决策（业务方表态，将来重启时直接沿用）**：

| # | 预留决策 | 状态 |
|---|---|---|
| D1 | 若将来解耦，**账号与上游不互通、用户需重新注册** | ✅ 已定，沿用 |
| D2 | **服务正式名称届时另拍，不得自拟** | ✅ 已定，沿用 |
| D3 | 过渡期是否点名服务方，届时再议 | ✅ 已定，沿用 |

**重启时需业务方拍板的点**：① 选 A / B / C；② 服务正式名称（不得由团队自拟）；③ 账号是否与上游互通（若沿用 D1 则此项已定）；④ 是否允许过渡期文案点名服务方（§2.4 方案 A）；⑤ 上游条款与商标许可。

---

## 6. 阶段1 收尾与在途项（T1–T4 已闭；D-03 已闭；**P1 / P2 已由业务方 2026-11-18 决策取消**，P3–P4 在途）

| # | 事项 | 状态 | 责任方 |
|---|---|---|---|
| T1 | **一次性迁移脚本**：`scripts\migrate-library.mjs`，只复制不删源、幂等、不覆盖同名项目 | ✅ **已闭合并已执行**（2026-11-16 13:06 全量 apply：迁入项目 2 个、`prefs.json` 1 个、素材库缓存 562 个文件，639 条 manifest；上游 824 个文件 sha256 与基线全部一致，未删未改） | 桌面端开发 |
| T2 | **CLI 入口统一**：`studio.cmd` / `studio-dev.cmd` / `openfilm.cmd` 的 `OPENFILM_LIBRARY` | ✅ 已闭合（统一为 `%USERPROFILE%\.hhai-studio\projects`；`OPENFILM_STUDIO_PORT` 同步 4748；三个 `.cmd` 四项环境变量齐备） | 桌面端开发 |
| T3 | **dev / preview flavor 素材库**：`library` 显式指向 `~\.hhai-studio\projects`，不再回落上游目录 | ✅ 已闭合（`flavor.mjs` 的 `HOME` / `LIBRARY` 常量，三个 flavor 统一；旧断言已替换） | 桌面端开发 |
| G1 | **打包标识隔离**：`release.mjs` 的 `appId` 取自 `flavor.bundleId` | ✅ 已闭合（验收项 1.3.11 PASS；Windows 卸载注册表键 / AUMID、macOS CFBundleIdentifier 不再与上游冲突） | 运维部署 |
| T4 | **正式包实机验收 D1–D6**（在真实安装包上复核隔离承诺） | ✅ **已闭合**（2026-11-16 13:5x 实机：D1 品牌 / D2 端口 4748 / D3 运行锁 + **上游 5 文件逐字节未变** / D4 不查更新 / D5 CLI 连通 / D6 共存与清理 全通过；门禁复跑 39 PASS / 0 FAIL / 1 WARN，退出码 0） | 测试工程师 |
| **D-03** | **CLI `--help` 显示上游路径文案**（违反口径 ②，**一般缺陷、不阻塞阶段1**） | ✅ **已闭合**（2026-11-16 14:1x 产品文档复核）：`packages\openfilm\bin\openfilm.mjs:40` 现为「then yours (Skills/ beside the projects, **~/.hhai-studio/Skills**), then the ones HHAIStudio installed (**~/.hhai-studio/skills-installed**)」；`:51` 现为「Yours are kept in Skills/ beside the projects (**~/.hhai-studio/Skills**; OPENFILM_SKILLS names another)」。**该 help 文案内已无任何指向旧目录的路径示例** —— 全文 grep `~/Movies` / `OpenFilm` / `Videos` / `.openfilm` 均 **0 命中**，`~/` 仅剩上述两条 `~/.hhai-studio/…`。**结论：无需后端开发再订正其它路径示例**；测试工程师删除 1.7.2 对该文件的豁免后即自然通过 | 后端开发 + 桌面端开发 |
| **D-04** | **设置页 3 处 openfilm.dev 链接**（HHAIStudio 账户弹窗「查看账户」、账户弹窗身份区 website、服务商官网 openfilm 项） | **【已作废 · 2026-11-17 v04 批次用户拍板 1】**：设置页 3 处 `openfilm.dev` 链接**已全部移除**（v04 批次 U-203 落地：`AgentsSection.tsx`「查看账户」按钮、`OpenFilmAgentDialog.tsx` 身份区 website、`ProvidersSection.tsx` openfilm 官网项，元素级删除、无占位）。依据：本批「全线移除 OpenFilm 文字标识」拍板覆盖既有 D-04 口径（~~2026-11-16「有意保留」裁定~~）；充值/账户直达的暂缓期代价（用户失去一键直达，需另行指引）已被拍板接受。内部标识符（provider id `openfilm`、`PROVIDER_SITES.openfilm`、`BRAND.accountUrl` 常量、`saveOpenFilmModels`）按口径③保留。门禁 **ADV-15 由 WARN 改 PASS 判据**（判据与 A-04 合并 + 豁免五项，见 `qa\stage1\verify-stage1.ps1` ADV-15 段与 `qa\stage1\ACCEPTANCE.md` 头部记录） | 前端开发（U-203 已执行）/ 产品文档（U-401 口径修订） |
| **D-09** | ✅ **已闭**（2026-11-18 测试工程师实跑发现 · 前端开发修复 · **Chief 独立复核关闭**）—— 原缺陷：**产品配置驱动的品牌外链线未过上游名单**，拦截只接在「目录数据驱动」的 5 个渲染点（见 §2.8.1）；「产品配置驱动」的 `brand-links.ts`（`BRAND.*`）出口**只判格式**（主机名形状 / `http(s)://` 前缀），**未调用上游名单** → 实测 4 条上游输入**全部原样返回**：`"https://openfilm.dev"` / `"https://www.openfilm.dev"` / `"https://github.com/openfilm/openfilm/releases"` / `"https://discord.gg/dgk4MtNWFZ"`；渲染级断言 21 通过 / 5 失败。**修法**：`brand-links.ts` 出口统一过 `safeBrandUrl`（→ `isUpstreamAddress`）—— 上游身份**与上游在共享主机上的那个地址**一律作废；且 `site` 本身指向上游时**整条品牌外链线**（官网 / 账户 / 文档 / 更新日志 / 如何添加服务商 / 社区 / 创作者渠道）一并为 `null` = 界面不画。**复验**：上游四项输入全 `null`；自有域名 `hhai.example` → `siteUrl = https://hhai.example`（**不误伤**）；自有域名 + 指向共享主机那条上游邀请的地址 → 单独作废。**门禁 1.11.3 已转绿**（探针 `render.pass=26 / fail=0`、exit 0；`tsc` exit 0、UI 单测 745 pass / 0 fail）。**判据与实现同用一份名单**（`upstream-links.ts`），未各写一份 | @前端开发 | ✅ **已闭**（门禁 1.11.3 转绿；**判据与实现不得各写一份名单**） |
| **G-4** | **迁移入口形态**（业务判断） | ✅ **已闭环**（形态与落地均完成，2026-11-16 19:5x）—— **随正式包附带可执行迁移入口**（脚本 + 一键运行 + 中文说明），**不做应用内引导 UI**。落地事实与证据：① **随包五件**已在正式包安装目录 `tools\migrate\` —— `迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs` / `migrate-library.mjs` / `migrate-openfilm-data.mjs`（打包输出 `out\win-unpacked\tools\migrate\` 已核验五件齐全）；② 入口**用打包 app 自身当 Node**（electronFuses `runAsNode` + `ELECTRON_RUN_AS_NODE=1`），**用户无需另装 Node**；③ 正式包 **313,600,554 字节 / SHA256 `EF99E4A3…EDC14D`**（2026-11-17 **05:06:00** 产出 · **R1 图标版 + G-2 旧版清理接线**；不可变副本 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` 同哈希 · **该 0.3.2 包已被 v1.0.10 取代，此处为历史留档**）。更早的指纹**均已作废**（作废原因统一为：**包被重建覆盖，同路径被覆盖、磁盘不留旧包**）：00:48:41 版 313,598,820 / `26181ABF…DF238`（05:06 加入 G-2 接线后重建）、19:53 版 313,744,499 / `980C0A0D…EB775`（R1 图标替换后必须重建）、`B136385B…` 版 313,600,215、G-4 重建前的 313,270,309 / `384F88A5…`；④ 安装布局内**三种情形实测退出码均为 0**（无事可做 / `--dry-run` 打印清单零写盘 / `--yes` 演练复制 14 个文件），**真实 home 与上游目录零改动**；⑤ **已门禁化** —— 核心检查 **1.3.12 / 1.3.13 / 1.3.14**（`extraFiles` 投递 + 三件套齐全 + `.cmd` 引用 mjs + 两脚本 stage 与 runAsNode），**缺一即 FAIL 退出码 1**。文档：部署说明 §0.4、发版说明 §4.1 | 运维部署 + 产品文档（写文档） |
| **MIG-1** | **迁移工具交付件：迁移报告落盘 + 迁移后校验 + 回滚说明**（2026-11-18 后端开发交付） | ✅ **仓库源已落地**（`apps\desktop\migrate\migrate-t1.mjs` 9,705 B → 30,992 B；`apps\desktop\migrate\迁移上游数据.md` 6,929 B → 12,025 B，新增 §4.1 报告怎么读 / §7 回滚；改前备份 `D:\HHAiStudio\.backups\20261117-0805-migration-report\`）—— ① **报告落盘**：每次运行（含 `--dry-run`）在 `%USERPROFILE%\.hhai-studio\migration-logs\<本地时间戳>\` 写 `迁移报告.md`（人看）+ `report.json`（程序看，含逐项 group/source/target/status/why），**写用户数据目录、不写安装目录**；② **迁移后校验**：入口**读文件系统本身**（不信脚本自述）做数量对账 + 关键文件哈希抽样（`film.html` / `.film/id` / `prefs.json` 全量比对）+ 目标可读性，结论「通过 / 有差异」，**有差异逐条点名、不猜、不替用户改**；③ **回滚说明**：《迁移上游数据.md》§7 明确「源数据始终保留，撤回 = 只删迁出去的那一份」，给人工可执行步骤与核验方法，**未实现任何自动回滚命令**。实测：apply 演练 复制 813 / 跳过 0 / 冲突 0 → 校验通过（1.8 s）；上游 824 文件逐字节零差异；幂等重跑「没有需要迁移的内容」；`migrate-library.test.mjs` 10/10，**两个迁移脚本一行未改**。⚠️ **当前正式包仍是旧版入口**（包内 9,705 B / `882DA986…`，仓库源已 30,992 B / `7E992311…`）→ **门禁 D7-1「安装包五件与打包源逐字节一致」要等下一次正式构建才成立**，本轮**未触发任何构建**，EF99E4A3 包未被触碰 | 后端开发（✅ 已交付）+ 运维部署（下次构建随包） | ⏳ **待入包**（重建后 D7-1 自动转绿） |
| P1 | **自有更新地址 / 自建更新服务** | ✅ **已取消 —— 业务方 2026-11-18 决策：不建自有更新服务**（不再需要地址、不再等地址）。**取消后的实际行为**：① 正式构建**不带任何更新源**（`feed: none`，产物内无 `app-update.yml` / `latest.yml`）；② **`--feed` 开关已从 `release.mjs` 移除**（`release.mjs:74-76`：传入即抛错退出），`publish` 固定为 `'never'`（`:295`），**electron-updater 依赖已移除、菜单「检查更新…」「Beta 版更新」入口已下线**（i18n 词条保留不删，只是不再渲染）；③ **更新策略 = 人工分发**：新版本由人工发新安装包，用户手动下载后覆盖安装，**应用永不自动更新**。**已接受的代价**：公网对外分发时大部分普通用户会被 SmartScreen 拦（见 P2），且**没有自动更新通道**，新版本必须靠人工通知 | 产品文档（写文案）/ 运维部署（分发） |
| P2 | **Windows 代码签名证书** | ✅ **已取消 —— 业务方 2026-11-18 决策：不采购代码签名证书**（不是「待采购」，**是决定不买**）。**取消后的实际行为**：① 安装包**保持不签名**（`Get-AuthenticodeSignature` → `NotSigned`）；② **签名开关保留不动**（`release.mjs:110-112` 的 `--sign=<file.pfx> --sign-pass=<password>`、`WIN_CSC_LINK` + `CSC_KEY_PASSWORD`），将来若拿到证书可直接用，**但当前不采购、不排期、不作为发版阻断**；③ **已接受的代价**：Windows SmartScreen 首次运行必拦（提示「未知发布者」→「更多信息」→「仍要运行」），**公网对外分发时大部分普通用户会被拦**，这一条**必须写进对外文案与《安装与首次运行说明》** | 产品文档（写文案）/ 运维部署（分发） |
| **G-2** | **旧 appId 清理**（发版前必做） | ⚠️ **工程侧已闭 + 本机已自证；真实上游机器 W4 仍未闭** —— Windows 侧已落盘：`apps\desktop\scripts\installer.nsh`（NSIS include，经 `release.mjs` 的 `nsis.include` 接入 `customInit` 钩子，**在写任何新文件之前执行**），QA 假旧态专项 `qa\g2\verify-g2-legacy-cleanup.ps1` 实跑 **14/14 全过**（三形态假旧态全检出、旧项静默卸掉、W4-1~W4-6 全 PASS、4748 已释放、机器无残留）。⚠️ **本机真实上游 OpenFilm 是 HKLM 全用户安装，而 G-2 按设计只扫 HKCU → 真实上游机器的 W4 必须另找一台装过上游旧版的机器实跑才能放行发版**。认知留档：electron-builder 按 `UUID.v5(appId)` 命名卸载项（上游旧版真实键名 `67b1dd8f-25d8-58aa-a577-930beb76b02a`，按 appId 查不到），实现改为**扫 Uninstall 根按 DisplayName `OpenFilm` 匹配**。macOS 侧**脚本已实现**：`scripts\remove-old-openfilm-app.sh`（只把 `dev.openfilm.*` 的旧 `.app` 移进废纸篓、**绝不碰 `~\.openfilm`**）+ 自检脚本 `verify-macos-remove-old-openfilm-app.sh` **14/14 过**；⚠️ **但本机无 macOS、未在 macOS 上验证、首启未接线** → 如实记为「未验证」。附 OBS-G2-01 ✅ **已修**（桌面端开发 2026-11-18：`installer.nsh` 新增 `G2_NEW_NAME "HHAIStudio"` 与函数 `g2FindOwnEntry`，扫 `HKCU\...\Uninstall` 根按 **DisplayName 前 10 字符**匹配，替换原键名查找；旧项扫描 `g2ScanForOld` 未动，两函数互不干扰；makensis 编译通过 + 新增 `apps\desktop\scripts\installer-guard.test.mjs` **5/5 全绿**；G2 门禁断言只依赖「旧卸载项已消失」、不依赖「a first install」文本 → 不影响既有判定） | 运维部署（Windows 已完成）+ @Chief（提供真实上游机器跑 W4） |
| P3 | **上游外链**（ADV-08B） | ⚠️ **拆分跟踪**：**P3a「下载桌面版」回落上游官网 —— 已闭合**（server 端改为按自有安装包地址构造下载链接，`desktopInstaller()` 产出 `HHAIStudio-arm64.dmg` / `HHAIStudio-Setup-x64.exe`；无自有安装包时 `{ available: false }` 且**不开浏览器**，见 `studio\server\server.test.mjs:748-763`）；**P3b 设置内上游外链 —— 已闭合（2026-11-16 19:0x，T1 任务包执行）**：`components\settings\SettingsModal.tsx` 的 `LINKS`（github / examples / site 三条）、`lib\product-links.ts` 的 `PRODUCT_LINKS`（docs / github / feedback 三条）、`components\AppMenu.tsx` 的「反馈」「给个星标」两项 —— **全部删除，无悬空引用**。**残留 3 处另立 T4**（`LibraryDrawer.tsx` 贡献素材链接、`ProvidersSection.tsx` 添加媒体服务链接、`WhatsNew.tsx` 更新日志链接） | 前端开发（T4 在途） |
| P4 | **openfilm 包 4 项排版亚像素失败**（0.5px 容差） | ⚠️ **建议单独立项** —— 与隔离无关，但会持续挂在门禁上；对照验证为非本轮引入 | 桌面端开发 / 测试工程师 |
| **R1-1** | **图标在极小尺寸（≤32px）存在感不足**（R1 波形剪切版） | ⏳ **待出图** —— 波形垂直方向只占板高约 **36%**，缩到 16–32px 时图形明显偏小、显空（48px 以上正常）。**需业务方另出一版「波形垂直占比约 60%」的小尺寸专用图**。按**建议**登记，**⚠️ 不阻塞发版**；详见 §2.5 已知限制第 1 条 | **业务方**（出图） |
| **R1-2** | **品牌图标矢量版待补** + `docs\logo-light.svg` / `logo-dark.svg` 仍是旧「胶片 H 标 / OpenFilm 字标」 | ⏳ **待补** —— 当前**仅有位图**（`.ico` + PNG），R1 矢量版尚未提供；两个 SVG 的 `aria-label` 与 `<title>` 仍写 `OpenFilm`。按**建议**登记，**⚠️ 不阻塞发版**；矢量版到位前以 §2.5 位图规格为准 | 桌面端开发（矢量版与落点替换） |

> **v04 门禁豁免注记（2026-11-17，与 `qa\stage1\verify-stage1.ps1` ADV-15 段「豁免①」一致）**：ADV-15 / A-04 判据的豁免包含 **CLI 命令名** `openfilm open` / `openfilm skill add`（`zh-CN.ts:162,1039`）—— CLI 包名即 npm 包名，属**口径③内部技术标识符**（改名等于发布与 import 全变的大手术），是**功能性操作指令而非品牌文案**，不计入「用户可见 OpenFilm 字样 0 命中」的残留判据。其余豁免项（内部地址常量、href 属性值、诊断流与 `/api/*` 字段、`*.bak-*` 与 `dist/`）同见该脚本的豁免五项清单。

---

## 6.1 阶段2 交付与在途（2026-11-16 19:2x）

阶段2 = 业务方 2026-11-16 拍板的四件事：本地音效库 + AI 音效/音乐、隐藏画布、下线上游外链。**三项由外部 agent 执行落地并经独立复核**。

| # | 交付 | 状态 | 复核结论 |
|---|---|---|---|
| S2-1 | **T1 下线上游官网外链**（设置面板三链接 + App 菜单反馈/星标 + `PRODUCT_LINKS`） | ✅ **已闭合** | grep 0 命中；`tsc --noEmit` 0 错；715 项测试全绿。agent 额外删除了 `AppMenu.tsx` 的 `link` 辅助函数（因 `noUnusedLocals` 会报错）—— **该修正正确，已采纳** |
| S2-2 | **T2 本地音效库**（独立存储面 + 扫描 + API + 素材界面新面板） | ✅ **已落地** | 新增 8 后端 + 19 前端文件全部到位；`/api/sfx-library` 200；**路径穿越 403**（绝对路径与相对路径各测一次）；纯函数 128 用例移植后 **142 tests / 142 pass / 0 fail** |
| S2-3 | **T2 AI 音效 / AI 音乐本地模型**（Stable Audio + ACE-Step） | ✅ **已落地** | `/api/local-models` 实测 `ace-step-1.5-turbo`(music) 与 `stable-audio-3-small-sfx`(sfx) 均 `installed:true, on:true`，**字节数与权重实际大小逐字节一致**（6,185,468,096 / 1,683,576,512） |
| S2-4 | **T3 隐藏画布**（只藏 UI 入口，保留后端与代码，D3 口径） | ✅ **已落地** | 5 个入口 + 5 个暗面全部关闭；`POST /api/canvas` 实测 200（后端保留）；胶片画幅代码（`canvas-fit.ts` / `changeCanvas`）**未误伤**；`CORE_SKILLS` 仍含 `'canvas'` |
| S2-5 | **T4 清除残留上游外链**（3 处） | ⏳ **待执行** | 复核确认 3 处**真实存在**（`LibraryDrawer.tsx:526` / `ProvidersSection.tsx:26,288` / `WhatsNew.tsx:15,92-94`）。任务包：`docs\tasks\T4-remove-residual-upstream-links.md` |
| S2-6 | **T5 常驻 HTTP 引擎**（消除 AI 生成冷启动） | ⏳ **待执行** | **本次会话已实测打通完整契约**：`{"models":[],"ui_management":true}` 配置 + `POST /v1/models/load` + `POST /v1/tasks/run` → **常驻后二次生成 1.56s**（CLI 冷启 51.4s）。任务包：`docs\tasks\T5-resident-ai-engine.md` |
| S2-7 | **T6 UCS 分类体系**（音效库按专业分类浏览） | ⏳ **待执行** | T2 遗留：数据表 / 赋值入口 / 筛选维度**三缺一不可**（只补数据表会得到永远为空的筛选）。任务包：`docs\tasks\T6-ucs-taxonomy.md` |

### 阶段2 验收门禁

`qa\stage2\verify-stage2.ps1`（**UTF-8 with BOM**，PS 5.1 读中文必需）+ `qa\stage2\ACCEPTANCE.md`。

**当前实机结果（2026-11-16 19:2x）：32 PASS / 4 FAIL / 1 WARN / 4 SKIP，退出码 1。**
4 个 FAIL **全部是 S2-5（T4）的待办**，其余全绿；1 个 WARN 是口径 ③ 的内部技术标识符残留（已裁定搁置）。

### 阶段2 新增的环境事实（**每个执行 agent 都要知道**）

| 事实 | 说明 |
|---|---|
| **`TEMP` 必须设成长路径** | 本机 `os.tmpdir()` 返回 8.3 短路径 `C:\Users\ADMINI~1\...`，Node 24 的 libuv 在 `fs.watch` 上崩（`fs-event.c:72`）。长路径下 studio 套件 15 fail → 1 fail |
| **`npx --yes pnpm@9.15.9` 会被 npx 拒绝** | 安全策略要求 `>= 10.0.0` → **用 `pnpm@10.15.0`** |
| **全量套件约 7 分钟，不是挂死** | 逐文件实测：`timeline.test.mjs` 173s + `render.test.mjs` 132s + `look.test.mjs` 44s + `seekable.test.mjs` 30s |
| **Vulkan 构建对 ACE-Step 必崩** | `0xC0000005`；**只有 `deps\audio.cpp\cuda12.4\` 的 CUDA 构建能跑音乐** |

---

## 7. 口径 ③ 内部技术标识符与真实地址（⏸️ 已裁定一并搁置 · 阶段2 单独立项）

| 项 | 说明 | 前置条件 |
|---|---|---|
| i18n key 名 / provider id / workspace 包名 | 牵动全量 import 与 lockfile | CLI 改名成套推进；`/api/health` 的 `product` 与 CLI **同版本发布** |
| localStorage 键 / CSS 类名 / 配置 | 老用户数据要能被读到 | 旧键仍读、新键双写的兼容期 |
| 真实地址（`openfilm.dev`） | 指向既有服务，改了链接直接失效 | 需先落自建服务（§4，暂缓） |
| `release.mjs` 的 `appId` | 打包标识与 flavor 不一致 | ✅ 已闭合（§6 G1） |

> **注（2026-11-16 14:1x，业务判断已定）**：本节**一并搁置** —— 口径 ③ 的内部技术标识符改名（i18n key 名 / provider id / workspace 包名 / localStorage 键 / CSS 类名 / `health.product`）**阶段2 单独立项，本阶段不启动**。
> **理由**：改名面广（牵动全量 import 与 lockfile）、易引入回归，**风险高于收益**；架构师评审亦作此判断。**「有意保留」不是漏项** —— 不得以「漏做」为由回补，也不得在验收中按「未完成」追责。
> 将来重启时的前置条件不变：CLI 改名成套推进、`/api/health` 的 `product` 与 CLI 同版本发布、存储与配置 key 兼容期（旧键仍读、新键双写）。

---

## 8. 文档同步状态

| 文件 | 归属 | 状态 |
|---|---|---|
| `D:\HHAiStudio\docs\brand-scope\BRANDING-SCOPE.md`（本文件，**v6**） | 产品文档 | ✅ 权威口径；**已增补 §2.5「品牌图标（R1 波形剪切版）规格」**（视觉规格 / 应用规则 / 已知限制 / 矢量版状态）、§6 的 **R1-1 / R1-2** 两条图标待办；**§2.7 已由六条补齐为八条裁定**（新增④运行时确定行为、⑤按语言分支走中文支路）、**§2.6 已补引擎 1.9 GB / TTS 权重未就位 / 页签 13 个实测数** |
| `D:\HHAiStudio\docs\BRANDING-SCOPE.md` | 产品文档 | 说明页，指向本文件（已同步 v6；含**音频域一行指向 §2.6**、**对外语言策略 R-LOCALE-01 一行指向 §2.7**）。**2026-12-03 同步**：正式位口径改为 **v1.0.10**（950,100,170 字节 / 12-02 14:16 / SHA256 `7E1DD40D…AD91A`），0.3.2 / EF99E4A3 降为历史版本序列；新增「**版本与包序列**」「**G-2 撤销**」「**分发方式**」三处指向本文件 §11 |
| `D:\HHAiStudio\docs\logo-light.svg` / `docs\logo-dark.svg` | 产品文档 | ⚠️ **仍是旧「胶片 H 标 / OpenFilm 字标」**（`aria-label` 与 `<title>` 仍写 `OpenFilm`），**待替换为 R1 矢量版**；当前**仅有位图**（`.ico` + PNG），矢量版待补 —— 见 §2.5 与 §6 R1-2 |
| `D:\HHAiStudio\部署说明.md` 第 0 节 | 产品文档 | ✅ 已同步 v6（§0.1 构建 + **§0.1「品牌图标 R1 波形剪切版」落点表** + **§0.1 签名开关已预置的说明** + §0.3 产物与核验**（已回填当前唯一有效指纹 313,600,554 / `EF99E4A3…EDC14D`，含不可变副本路径、旁注、构建环境留档、图标核验报告与证据图路径、指纹维护原则；核验清单第 7 条为图标字节级核验结论、第 8 条为 G-2 清理接线）** + **§0.4 迁移入口随包分发（G-4 收口）** + **§0.5 旧版共存与清理（G-2 专节：工程 / 假旧态 / 真实机器 / macOS 四类结论分列 + W4 九步验收清单 + 两条实现留档；macOS 侧已改为「脚本已实现但未在 macOS 验证」）**；**新增「静默安装必须显式带 `/D=<目标路径>`」等八条方法论留档**）；未决项表新增 **G-2 已闭（14/14）/ G-2 真实上游机器 W4 未闭 / OBS-G2-01** 三行）。**11-18 12:5x：更新源行与未签名行按「P1 / P2 已取消」改写 —— 正式构建不带任何更新源且 `--feed` 开关已移除、安装包保持不签名且签名开关保留备用、「待业务方给地址 / 待采购证书」改为「已决策不采购」**。⚠️ **2026-12-03 待同步（本轮未改该文件）**：其 §0.3 指纹仍写 0.3.2 / `EF99E4A3…EDC14D`，**正式位已是 v1.0.10**（950,100,170 字节 / 12-02 14:16 / `7E1DD40D…AD91A`），§0.5 的 G-2 专节需按「**G-2 已撤销、双应用并存为已接受场景**」改写 |
| `D:\HHAiStudio\docs\RELEASE-NOTES-0.3.2.md` | 产品文档 | ✅ 已同步（§1 **R1 图标变更说明 + 已重建并通过 D1~D8 实机复核**；§2 **已回填当前唯一有效指纹** 313,600,554 / `EF99E4A3…EDC14D` + 不可变副本 + 指纹维护原则 + 图标核验留痕，四版旧指纹降为历史留档（作废原因统一为：包被重建覆盖，同路径被覆盖、磁盘不留旧包）；**§4.2「第 6 步：图标核对 = R1」**；§4 验证步骤含静默安装 `/D=` 注意事项；§5 的 D-04 行「✅ 有意保留」、G-4 行「✅ 已随包分发」、**R1-3「✅ 已完成重建」**、**R1-1 保持建议不阻塞**、**新增 G-2 行与 OBS-G2-01 行**；§5.1 静默安装命令补 `/D=`；§6 验收结论更新为**当前包 EF99E4A3 的 D1~D8 + G-2 全通过**、门禁 52 项 50 PASS / 0 FAIL / 2 WARN、**八条方法论留档**；§7 G-2 状态更新）。**11-18 12:5x：P1 / P2 两行改为「业务方 2026-11-18 决策：已取消」并写明取消后行为；§2 更新源行、§5.1「不会自动更新」行、版本号行按新策略改写（0.4.0 源码已改 / 正式包未重建）** |
| `D:\HHAiStudio\docs\RELEASE-NOTES-1.0.10.md` | 产品文档 | ✅ **新建（2026-12-03）**：**1.0.10 正式位的发版说明**（结构对齐 `RELEASE-NOTES-0.3.2.md` 的章节习惯）—— §1 这一版是什么（变更清单，逐条注明归属与证据文件路径）· §2 产物（**当前正式位 v1.0.10** / 950,100,170 字节 / 12-02 14:16 / SHA256 `7E1DD40D…AD91A` / **与 0.4.0 候选件区分** / 包体构成）· §3 与上游并存的关键事实 · §4 怎么验证 · §5 分发前的阻断项与已知问题（含**「非本平台原生库」条目 —— 2026-12-03 已由 Chief 代运维闭为构建期门禁，实测剔 9 项 / 237.5 MB，并更正 quickjs-wasi 的 `.so` 是 WASM 不可删、旧估「约 132 MB」实为 237.5 MB**）· §5.1 面向使用者的已知问题 · §6 本版验收结论 · §7 口径与后续 · §8 **对外文案（可直接复制给客户）** |
| `D:\HHAiStudio\docs\PHASE2-SERVICE-DECOUPLING.md` | 架构师 | ⏸️ **暂缓备查**，不作为执行依据；**§2 首行已于 2026-11-16 14:1x 修订**为「当前状态：暂缓 … **本节不是当前执行依据**」（§3.1 C3 已关闭）；契约内容本身有效，已采纳进本文件 §4.2 |
| `D:\HHAiStudio\docs\PHASE2-RELEASE-ISOLATION-REVIEW.md` | 架构师 / 运维 | 隔离静态评审（§13 发布前置清单**不随暂缓搁置**） |
| `D:\HHAiStudio\docs\RELEASE-CHECKLIST.md` | 架构师（2026-11-17 08:3x 起由产品文档按 Chief 口径同步 G-2 状态与指纹口径；11:2x 再同步 macOS/签名事实与 R-LOCALE-01；**11-18 12:5x 同步 P1 / P2 取消**） | 发布前检查清单（G-1~G-8）；**G-4 已完成**、**G-8（R1 图标重建）已完成**（当前有效包 `313,600,554 / EF99E4A3…EDC14D`）；**G-2 工程侧已闭（本机假旧态 14/14）、仅「真实上游机器 W4」未闭**（macOS 侧脚本已实现但**未在 macOS 验证**、首启未接线）—— 已同步：G-2 状态行、新增 **§2.0 实现状态**表（四类结论分列）、§2.1 验证步骤补成 **9 步可执行清单**、**§2.2 macOS 实现现状表**、**§1.12 签名开关现状表**、§3 的 **W4** 判据补全、§0/§1.13.4/§9/§10/§11 同步；**§12 音频域发版前置（A-1~A-6）**、**§13 对外语言策略 R-LOCALE-01（L-1~L-6）**；**11-18 12:5x：§0.1 第 3 条改为「版本号 → 0.4.0（不配 feed、不签名）」、§10 第 4 步与 §11 的 P1 / P2 两行改为「已取消」并写明取消后的实际行为**。⚠️ **2026-12-03 待同步（本轮未改该文件）**：其 G-8 与指纹口径仍写 0.3.2 / `EF99E4A3…EDC14D`，**正式位已是 v1.0.10（950,100,170 字节 / 12-02 14:16 / `7E1DD40D…AD91A`）**；另 **G-2 已撤销（双应用并存为已接受场景）** 需在该文件落口径 |
| `D:\HHAiStudio\docs\brand-scope\BRANDING-SCOPE.md`（本文件）· `docs\BRANDING-SCOPE.md`（指向页）· `docs\RELEASE-NOTES-0.3.2.md` · `部署说明.md` | 产品文档 | ✅ **已同步 2026-11-18 09:3x**：① 本文件新增 **§2.8.1 上游地址判定与拦截**（名单唯一存放处、5 个渲染点、产物豁免规则、已知副作用）+ §6 新增 **D-09 / MIG-1** 两行、**OBS-G2-01 转已修**、§2.1 验收行改为**当前实跑值（退出码 1，两项 FAIL 性质分列）**、§9 追加 11-18 轨迹行；② 指向页新增 §2.8.1 / D-09 / 门禁现状 / 迁移工具四条；③ 发版说明 §4.1 新增 **§4.1.1 迁移报告-校验-回滚**、§5 改写 **P0-1（已闭）/ P0-2（主体已闭）**、新增 **D-09 / MIG-1** 行、**OBS-G2-01 转已修**、**版本号行更正 lockfile 错误说法**、§6 补 1.11 段与负向验证留档、§7 补 §2.8/§2.8.1 引用；④ 部署说明新增 **§0.4.1 迁移报告 / 校验 / 回滚** |
| `D:\HHAiStudio\docs\tasks\T1-remove-upstream-links.md` | 前端 / 桌面端 | 上游外链清理任务（域名待定）—— ✅ 已执行并闭合 |
| `D:\HHAiStudio\docs\PHASE2-SFX-AUDIO-PLAN.md` | 产品文档 | ⚠️ **「阶段2」= 本机音频能力线**（非服务解耦）；**开头已加命名澄清声明**（2026-11-17），内容保留为历史依据，当前口径见本文件 §2.6 |
| `D:\HHAiStudio\docs\tasks\T2-local-sfx-library-and-ai-audio.md` | 产品文档 | ⚠️ 同上：**开头已加命名澄清声明**，内容保留为历史依据，当前口径见本文件 §2.6 |
| `D:\HHAiStudio\deliverables\software-company\HHAIStudio-详情页文案稿-2026-11-16.md` | 产品文档 | ✅ **对外能力表述已与实际对齐**（2026-11-17）：改为「本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，下载后离线运行」，并显式禁止「开箱即用 / 完全无需下载」表述；本机音色复刻 / TTS 未写入对外文案。**11-18 12:5x：新增两条对外诚实表述 —— ①「本产品不含自动更新，新版本需手动下载安装包覆盖安装（已有用户的数据、项目不会丢）」②「Windows 安装包未做代码签名，首次运行 SmartScreen 会提示未知发布者，需点「更多信息 → 仍要运行」」；并显式禁止「一键自动更新」「安全可信的已签名应用」一类与事实不符的写法** |
| `D:\HHAiStudio\docs\RELEASE-DISTRIBUTION-PLAN-2026-11-18.md` | 产品文档 | ✅ **新建（11-18 12:5x）**：**人工分发操作序列** —— 构建前确认（版本号 0.4.0 / 不配 feed / 不签名）→ 构建后记录产物指纹与副本归档到 `apps\desktop\.release\artifacts\` → 随包《安装与首次运行说明》（下载 / 安装含静默 `/D=` / SmartScreen 处理 / 如何确认是 HHAIStudio 而非上游 OpenFilm）→ 旧版本升级注意（覆盖安装不丢数据 / 无自动更新须手动换包）→ 分发清单。**只写方案与文案，不执行分发** |
| `D:\HHAiStudio\docs\tasks\T2-local-sfx-library-and-ai-audio.md` | 后端 / 前端 | 本地音效库 + AI 音效/音乐任务包 —— ✅ 已执行并落地 |
| `D:\HHAiStudio\docs\tasks\T3-hide-canvas.md` | 前端 | 隐藏画布任务包 —— ✅ 已执行并落地 |
| `D:\HHAiStudio\docs\tasks\T4-remove-residual-upstream-links.md` | 前端 | 残留上游外链 3 处 —— ⏳ 在途 |
| `D:\HHAiStudio\docs\tasks\T5-resident-ai-engine.md` | 后端 | 常驻 HTTP 引擎 —— ⏳ 在途 |
| `D:\HHAiStudio\docs\tasks\T6-ucs-taxonomy.md` | 后端 / 前端 | UCS 分类体系 —— ⏳ 在途 |
| `D:\HHAiStudio\qa\stage1\`（验收清单与脚本） | 测试工程师独占 | 产品文档未改动（新增 §2.1、缺陷单 D-03、ADV-13 关闭） |
| `D:\HHAiStudio\qa\stage2\`（验收清单与脚本） | 测试工程师 / 架构师 | ✅ **新建**：阶段2 门禁（`verify-stage2.ps1` + `ACCEPTANCE.md`），当前 32 PASS / 4 FAIL |

---

## 9. 口径变更轨迹

| 版本 | 时间 | 变更 | 作废内容 |
|---|---|---|---|
| v1 | 2026-11-16 上午 | 初版口径：按语义分三类，建议「OpenFilm 云服务实体文案保留即正确」，ADV-01 可关闭 | — |
| v2 | 2026-11-16 | 产品拍板：云服务 / 账号的用户可见文案**不保留**，阶段1 一并白标化（85 处）；内部标识符保持原样 | v1 的「保留即正确」 |
| v3 | 2026-11-16 | **「③a 云服务实体 / ③b 应用自称」两分法作废**，用户可见字样一律同规则白标化（实测 105 处）；Q1 定为「暂不解耦」，Q4 定为「身份维度隔离 + 素材库暂不迁移」 | v1 / v2 的语义二分 |
| v4 | 2026-11-16 | **Q1 翻转为「要解耦」**（阶段2 立「服务解耦」子项）；**Q4 补齐素材库路径隔离**（完全隔离到 `~\.hhai-studio` + 一次性迁移脚本）；Q3 维持 H 形标记；新增 §2.4 过渡期已知项、§4 任务书要素、§5 Q2 候选材料 | v3 的 Q1「暂不解耦」、Q4「素材库暂不迁移（待用户拍板）」 |
| **v5** | 2026-11-16 | 业务方决定「**先不做自建服务和账号，保留端口，以后再说**」→ **Q1 / Q2 / Q4 三项改为暂缓**；端口与数据目录**保留现状、不做进一步调整**（隔离与迁移的落地成果保留，不改不撤）；§2.4 过渡期项改为**暂缓处置**（界面全白标化、不点名服务方，重启时再拍板）；§4 子项标注「暂缓·保留备查」，不排期不派工不进 WBS；**记录预留决策 D1–D3**（账号与上游不互通、用户需重新注册 / 服务正式名称届时另拍不得自拟 / 过渡期是否点名服务方届时再议）；§4.2 更正契约计数为架构师实测口径 | v4 的 Q1「要解耦」、Q4「完全隔离 + 迁移脚本」的执行性结论 —— **降级为备查材料，内容保留不删** |
| **v6（14:0x）** | 2026-11-16 14:0x | ① **§4.2 按架构师实测重写边界表**：3 处勘误（模型目录实为 `GET {base}/v1/agent/models`；key 签发实为 `POST {base}/api/connect/token`；第三个地址变量 `OPENFILM_COMMUNITY_LIBRARY_URL` 优先级更高）+ 3 项补充（媒体契约 / 账号页 / 社区素材库）→ 完整契约 **C1–C10**；新增 **3 个硬约束 H1–H3** 与 **2 个零改动例外 E1/E2**；§4.3 交付物、§4.4 验收标准、§4.5 风险表同步对齐；② §2.1 验收行更新为**正式包实机**结论（D1–D6 全通过；产物大小 / SHA256 已由产品文档复核一致；ADV-13 端口项关闭；`main.mjs` 端口补传死代码修复登记）；③ §6 新增 **D-03**（CLI `--help` 上游路径文案）与 **P1–P4** 发布准备项；④ §3.1 新增**口径状态冲突登记**（架构师消息称「Q1 已拍板解耦」与本文件暂缓决定冲突 → 维持暂缓，待 @Chief / 业务方复核）；⑤ §8 文档同步状态更新，新增 `docs\RELEASE-NOTES-0.3.2.md` | — （v5 的 Q1/Q2/Q4 暂缓结论**继续有效**，本次不翻转任何业务方决定） |
| **v6（就地更新 · 20:0x）** | 2026-11-16 20:0x | ① §6 **G-4 由「口径已定」改为「✅ 已闭环」** —— 随包五件已在正式包 `tools\migrate\`，入口用打包 app 当 Node（用户无需装 Node），正式包新指纹 **313,744,499 字节 / SHA256 `980C0A0D…EB775`**（旧值 313,270,309 / `384F88A5…` 作废，原因：随包新增迁移入口后重建），安装布局三种情形实测退出码 0 且真实 home 与上游零改动，已门禁化（1.3.12~1.3.14 缺一即 FAIL 退出码 1）；② §6 **D-04 判为有意保留** —— 设置界面可见 `openfilm.dev` 是用户实际在用的上游服务真实地址（口径 ③），Q1 暂缓期间账号与账户页必须可用，QA 记 **ADV-15 WARN**，待自建服务上线随 C1/C10 替换；③ 部署说明补 **§0.4「迁移入口随包分发」** 并在 §0.3 换新指纹；发版说明 §2 换新指纹、新增 **§4.1 第 5 步**、§5 的 G-4 行改为已完成，并补「安装包未签名 / 无自有更新源」两条已知问题；④ §8 同步状态更新（RELEASE-CHECKLIST 仅 G-2 硬阻断；PHASE2 文档已修订；部署说明已补 §0.4 与新指纹） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 20:2x）** | 2026-11-16 20:2x | ① §6 新增 **G-2**（旧 appId 清理 = 发版前必做；**本机无上游安装故未实测**，须在装有旧版的机器验证 Windows 旧卸载键 / macOS 旧 `.app` 清理）；② **发版说明 §5 的 D-04 行由「⚠️ 待订正」同步为「✅ 有意保留」**（此前仅本文件改了口径、发版说明未同步，现已一致）；③ 发版说明 **§6 门禁数字**由旧的「39 PASS」更新为**核心 46 项 45 PASS / 0 FAIL / 1 WARN + 附加 12 行 6 PASS / 6 WARN**；发版说明 §7 的 G-4 由「待随包分发」改为「已随包分发完成」；④ **指向页 `docs\BRANDING-SCOPE.md` 同步**：D-03 改为已闭合，新增 G-4 已闭环 / D-04 有意保留 / 新指纹 / G-2 与 P1、P2 阻断要点 | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 00:3x）** | 2026-11-17 00:3x | ① **新增 §2.5「品牌图标（R1 波形剪切版）规格」** —— 业务方 2026-11-16 17:03 定版：视觉规格（底色 `#000000` / 图形色 `#FFFFFF` / 圆角半径约边长 18.3% / 1536 母版 LANCZOS 直接缩出 / 四角透明）+ 应用规则（安装器与 EXE 与托盘用 `.ico`；应用内展示用 512 或 1024 PNG；favicon 48 优先、32 次之）+ 已知限制两条（16–32px 波形垂直仅占板高约 36%、显空；48px 以下斜切口语义丢失）**按「建议」登记、不阻塞发版**；并注明**当前仅有位图、矢量版待补**；② §6 新增 **R1-1**（极小尺寸存在感不足 → **需业务方另出一版「波形垂直占比约 60%」的小尺寸专用图**，Owner=业务方，状态=待出图）与 **R1-2**（矢量版待补 + `docs\logo-*.svg` 仍是旧「胶片 H 标 / OpenFilm 字标」，Owner=桌面端开发）；③ 发版说明新增「安装包图标 / 应用内 Logo / 窗口图标已整体替换为 R1 波形剪切版」变更说明，并写明**正式包必须以新图标重建**、**指纹以重建后实测为准**（不写死旧值）；指向页与部署说明同步；④ 顺带修复**丢失的 `## 7.` 标题**（§7 内容与结论一字未改，仅补回标题，使「§7 注」的交叉引用继续成立）；⑤ **本轮未翻转任何既有结论**（Q1/Q2/Q4 暂缓、§3.1 冲突登记、D-04 有意保留、ADV-15 WARN 不改 FAIL 均原样保留），**也不宣布 0.4.0**（版本号仍等 P1 自有更新地址到位那一次重建） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 01:1x）** | 2026-11-17 01:1x | ① **回填 R1 图标版正式包的实测指纹** —— **313,598,820 字节 / SHA256 `26181ABFAA9D9FC997EE6972CD1F5200B9263D9677E126EA5ED586E8FCEDF238`**（2026-11-17 00:48:41 产出；产品文档本机独立复核，与 Chief 核盘一致），并登记**不可变副本** `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-26181ABF.exe`（同哈希）+ 旁注 `.sha256.txt`（UTF-8 无 BOM）；**19:53 旧图标版 313,744,499 / `980C0A0D…EB775` 明确降为历史留档并注明作废原因（R1 图标替换后必须重建）**；② **保留原则**：所有文档一律记「当前实测值 + 下次重建（P1 `--feed` + P2 签名）后以新实测值回填」，不预写未来指纹；③ 补**图标核验留痕** —— 报告 `apps\desktop\.release\verify-r1-icons-report.txt`（exe / 安装器 / NSIS 卸载器三处 RT_ICON 各 **7/7** 逐字节等于 `build\icon.ico`，旧标 0 残留）+ 证据图 `apps\desktop\.release\icon-evidence\*.png`；④ **新增发布方法论留档**：**静默安装必须显式带 `/D=<目标路径>`**（NSIS 沿用注册表里记忆的旧安装目录 → 装没装到目标路径会静默错位且退出码仍为 0；`/D=` 须为最后一个参数、不加引号），写入部署说明 §0.3 与发版说明 §4 验证步骤；⑤ 发版说明 §5 的 **R1-3 由「⛔ 必须重建」改为「✅ 已完成重建」**，**R1-1 仍为建议、不阻塞**；§6 验收结论同步为**核心 52 项 50 PASS / 0 FAIL / 2 WARN**（新增 1.9 图标一致性）与 **D1~D8 全通过**；⑥ §2.5 补一句「正式包已按本规格重建并字节级核验通过」，其余内容不变 | — （版本号仍为 **v6**，就地更新；**本轮不宣布 0.4.0**（绑在 P1/P2 那次重建）；Q1/Q2/Q4 暂缓、D-04 有意保留、R1-1/R1-2 登记状态均未改动） |
| **v6（就地更新 · 11-17 08:1x）** | 2026-11-17 08:1x | ① **回填当前唯一有效正式包指纹** —— **313,600,554 字节 / SHA256 `EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`**（2026-11-17 **05:06:00** 产出 · R1 图标版 **+ G-2 旧版清理接线**；产品文档 08:1x 本机独立复核，与测试工程师实跑复核一致），不可变副本 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（同哈希）+ 旁注 `.sha256.txt` + 构建环境留档 `.build-env-20261117-075559.md`；**四版旧指纹（26181ABF / 980C0A0D / B136385B / 384F88A5）全部降为「历史留档（已作废）」，作废原因统一为：包被重建覆盖，同路径被覆盖、磁盘不留旧包**（口径 §2.1、§6 G-4、部署说明 §0.3、发版说明 §2、指向页同步）；② **§2.1 验收行更新为最新口径**：门禁 **1.1~1.9 共 52 项（T04 后实测：55 条 = 50 PASS / 2 WARN / 3 SKIP，见 qa\stage1\.last-run-20261117-135334.txt） = 50 PASS / 0 FAIL / 2 WARN**（附加 12 行 7 PASS / 5 WARN，退出码 0）并登记 **1.7.7 必须带 `-StudioKey`（否则假 FAIL，已修为自动取 key / 缺 key 记 SKIP）**；正式包实机更新为 **EF99E4A3 上 D1~D8 + G-2 全部通过**（上游 574 文件零差异、迁移三段、D8 图标四段 7/7、G-2 假旧态 14/14、收尾三份清单 574/2730/760 零变化）；③ **§6 的 G-2 行由「⛔ 本机未实测」改为「⚠️ 工程侧已闭 + 本机假旧态 14/14 已过；真实上游机器 W4 仍未闭」** —— 本机真实上游是 **HKLM 全用户安装**，G-2 按设计只扫 HKCU；并留档 `UUID.v5(appId)` 卸载项命名认知与 **OBS-G2-01**（守卫永不命中但行为安全）；④ 部署说明 §0.3 补**第 8 条 G-2 清理接线核验**与**八条方法论留档**（`/D=` 静默安装、迁移 `.cmd` 结尾 `pause` 需 `< nul`、`APPHOME` 实为 `%HERE%..\..`、PowerShell 变量名大小写不敏感、`.ps1` 必须带 BOM、临时 `.bat` 必须纯 ASCII）；发版说明 §5 新增 **G-2 行与 OBS-G2-01 行**、§6 改写为 EF99E4A3 的整条复验结论；⑤ §8 同步状态更新（RELEASE-CHECKLIST 的指纹口径与 G-2 状态**由架构师维护，产品文档未改该文件**） | — （版本号仍为 **v6**，就地更新；**本轮不宣布 0.4.0**（仍绑在 P1/P2 那次重建）；Q1/Q2/Q4 暂缓、§3.1 冲突登记、D-04 有意保留、R1-1/R1-2 登记状态均未改动） |
| **v6（就地更新 · 11-17 08:3x）** | 2026-11-17 08:3x | ① **G-2 状态回填与发布清单同步（只改事实与状态，不改口径裁定）** —— `docs\RELEASE-CHECKLIST.md`：G-2 状态行由「❌ 未做 —— 硬阻断」改为「⚠️ **Windows 工程实现已闭 / 假旧态 14/14 已过 → ⛔ 真实上游机器 W4 待复核，仍为发版硬阻断**」；**新增 §2.0「实现状态」表**，把 **① 工程实现（Windows：已闭）② 假旧态逻辑验证（14/14 全过）③ 真实上游机器 W4（未闭）④ macOS（未实现）** 四类结论**分列不混写**，并留档 `UUID.v5(appId)` 卸载项命名认知与 **OBS-G2-01**（守卫永不命中、行为安全）；§2.1「验证步骤」补成 **9 步可执行清单**（应用和功能旧条目消失 / 开始菜单只剩一条 / 4748 监听且 4747 不监听 / 旧用户数据仍在 / 上游旧目录未被删 / 旧卸载项键消失）；§3 的 **W4** 判据补全并标注「假旧态已过但不替代 W4」；§0 结论、Gate 表 G-2/G-8、§1.13.4（R1 重建已闭）、§9 第 2 条、§10 第 2 步、§11 未闭环项表同步；② **部署说明新增 §0.5「旧版共存与清理（G-2）」专节**（四类结论表 + W4 九步验收清单 + 两条实现留档）；③ §8 同步状态表更正为「RELEASE-CHECKLIST 已由产品文档按 Chief 口径同步」；④ **未翻转任何口径裁定** —— Q1/Q2/Q4 暂缓、§3.1 冲突登记、D-04 有意保留、ADV-15 保持 WARN、内部标识符搁置、对外版本号仍 0.3.2（0.4.0 仍绑在 P1/P2 那次重建） | — （版本号仍为 **v6**，就地更新；**本轮不宣布 0.4.0**；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 11:2x）** | 2026-11-17 11:2x | ① **新增 §2.7「对外语言策略 R-LOCALE-01」**（业务方 2026-11-17 定）—— **对外安装包与应用只保留简体中文**；落地口径六条：① 源码层十语言词包**一律不删**（保持可逆）② **打包产物只带 zh-CN**（构建期 tree-shaking 生效，四个非中文词包不得进包）③ **只有一种语言时不出现语言切换入口** ④ 门禁语言检查**拆成两条**（源码词包仍 0 品牌残留 + 产物只含 zh-CN）⑤ 文档与对外文案统一按「中文版」表述 ⑥ **将来恢复多语言改构建开关即可、不必重做词包**（恢复方式已写入口径）；并按三态列当前状态（①⑤⑥ 已满足；②③④ 待落地，**现有门禁尚无「产物只含 zh-CN」检查**）；② **两处事实校正** —— **macOS 侧 G-2** 由「未实现」改为「**脚本已实现**（`remove-old-openfilm-app.sh` 只把 `dev.openfilm.*` 的 `.app` 移进废纸篓、绝不碰 `~\.openfilm`，自检 `verify-macos-remove-old-openfilm-app.sh` 14/14 过）+ **但本机无 macOS、未在 macOS 验证、首启未接线** → 如实记「未验证」，发版说明仍按「先卸载旧版再装」写」；**Windows 签名**补记「**开关已预置**（`release.mjs:31-33` 的 `--sign=<file.pfx> --sign-pass=<password>` 或 `WIN_CSC_LINK` + `CSC_KEY_PASSWORD`）；**无证书路径已验证不回归、自签测试证书链路已跑通、真证书未验**」（§6 的 P2 行、清单 §1.12、部署说明 §0.1/§0.3）；③ §2.6 的**四大类措辞对齐业务方原话**（AI 音乐含生成/复刻/续写/转风格、AI 音效、AI 音色复刻、文字转语音；页签改为「音乐/音效/配音」三行主 tab + 次 tab 表，抠图单列）；④ 发布清单新增 **§13「对外语言策略 R-LOCALE-01」L-1~L-6**（发版前必办），指向页加一行指向 §2.7；⑤ **未翻转任何口径裁定**（Q1/Q2/Q4 暂缓、D-04 有意保留、ADV-15 WARN、内部标识符搁置、对外版本号仍 0.3.2） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 08:5x）** | 2026-11-17 08:5x | ① **新增 §2.6「音频域（本机音频能力线）」** —— 业务方 2026-11-17 拍板：① 素材库**音乐 / 音效 / 配音三页签改为「主 tab = AI」**，原内容（曲库 / 我的音效 / 云端音色）降为次 tab，**不删除、不隐藏**；② **AI 音乐支持拖拽上传音频**，三档用途（复刻 / 续写 / 转风格）；③ **新增 AI 语音复刻与文字转语音**（来源：旧项目 HHAISFX 的 TTS 能力 IndexTTS2）；④ **四类产物统一落项目 `assets/` 并进「我的生成」(Saved)**；⑤ **抠图保留画布入口并补更显眼的入口**；同时登记**离线无 key 原则**、**模型/引擎来源与可配置项**、**完成度三态**（代码已实现 ≠ 实测跑通 ≠ 可对用户分发：抠图=代码在包内但模型需下载约 114 MB、音乐/音效=服务端与面板已实现但依赖本机引擎与数 GB 权重、语音复刻/TTS=进行中未就位）与 **A-1~A-4 待补项**；② **消除两处歧义** —— `docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-local-sfx-library-and-ai-audio.md` **开头加醒目声明**：其「阶段2」= 本机音频能力线，**与服务解耦线无关、不受暂缓影响**，内容保留为历史依据、指向 §2.6；`deliverables\software-company\HHAIStudio-详情页文案稿-2026-11-16.md` 的对外能力表述**与实际对齐**（改为「本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，本机离线运行」，显式禁止「开箱即用 / 完全无需下载」，TTS 未写入对外文案）；③ 指向页加一行指向 §2.6；④ 发布清单新增 **§12「音频域发版前置」**（A-1~A-6，含三项待业务方拍板与「三态分列」写法要求）；⑤ **只写已拍板的口径与已核实的事实，未写任何时间表与工程承诺**；**未翻转任何既有结论**（Q1/Q2/Q4 暂缓、D-04 有意保留、ADV-15 WARN、内部标识符搁置、对外版本号仍 0.3.2） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 11:5x）** | 2026-11-17 11:5x | **复核补漏（只补缺、只修错，不改已写对的结论）** —— ① **§2.7 R-LOCALE-01 由六条补齐为八条裁定**（此前漏了 Chief 裁定的两条）：新增 **④ 运行时确定行为**（`current()` 恒 `zh-CN`；`languageFor()` 任何系统标签映射到 `zh-CN`；`LANGUAGES` 只含 `zh-CN`；localStorage `openfilm.language` **旧值不生效但键名保留**）与 **⑤ 按语言分支必须走中文支路**（`ExportCenter.tsx` 导出渠道中文-only 下必须走 **bilibili / jianying**；`lib\whats-new.ts`；`FontFamilyPicker.tsx`；`TextStyleSample.tsx`；分享渠道文案）；同时把 ② 的表述补全为「**构建开关** + vite tree-shaking，**删源文件是错做法**」；② **§2.7 当前状态表补齐 ④⑤ 两行**（均 ⏳ 待落地），并把原④⑤⑥按新编号改为 ⑥⑦⑧；③ **§2.6 音频域补三条已核实事实** —— **引擎 82 MB + CUDA 约 1.9 GB**、**AI 语音复刻 / 文字转语音权重未就位**（并列进「模型 / 引擎来源」表）、**素材库页签实测 13 个而非拍板稿的 12 个**（`LibraryDrawer.tsx:43` 的 `CATEGORIES`，架构师实测裁定），并把「详细方案文档待补」改为**已由架构师产出 `docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`**；完成度补一行「按能力分三档」（抠图=代码已在正式包内 / 音乐音效=服务端与面板已实现待验 / 语音复刻与 TTS=方案与实现进行中）；A-4 补记**TTS 权重许可未确认且被架构师定为上线阻断项**；④ **§2.1 与 §6 的旧指纹补齐第四版 `B136385B…`（313,600,215）**，四版作废原因统一为「**包被重建覆盖，同路径被覆盖、磁盘不留旧包**」（原为逐版各写具体重建原因）；⑤ §8 同步状态表相应更新；⑥ **未翻转任何口径裁定**（Q1/Q2/Q4 暂缓、D-04 有意保留、ADV-15 WARN、内部标识符搁置、对外版本号仍 0.3.2） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 12:0x）** | 2026-11-17 12:0x | **批次 A 简报核对后的补漏与纠错（第二轮）** —— ① **修一处与实测冲突的表述**：`docs\RELEASE-CHECKLIST.md` 把 **ADV-15（D-04）标成「唯一核心 WARN」**，与门禁实测输出（`qa\stage1\.gate-run-EF99E4A3.txt` 中 ADV-15 位于「**附加风险检查（不计入退出码）**」段内）冲突 —— **已改为「附加风险 ADV-15（不计入退出码）」**；**核心两条 WARN 固定为 1.7.4 与 1.9.6**，与 §2.1 验收行一致；② **门禁计数加「会变」标注** —— 口径 §2.1、指向页、`RELEASE-CHECKLIST.md` §0、`RELEASE-NOTES-0.3.2.md` §6 四处门禁计数均补「**T04 新增「产物只含 zh-CN」门禁项后本计数将更新 —— 以 QA 实跑值为准，由 QA 同步**，不得沿用 52 项」；③ **对外文案「不需要 API key」的边界写清** —— 文案稿 §4.3 的撰写指引改为「**无需订阅**」并新增一行注记，说明**本机能力不需要 API key、但页面 §5 的可选云服务仍需用户自己的 key**，两者不可混写；「完全离线使用 / 完全本机离线运行」统一为「**全程离线运行**」；④ **§2.6 页签数已按代码实测写 13 个**（本轮复核确认落地，`LibraryDrawer.tsx:43`）；⑤ **未翻转任何口径裁定**（Q1/Q2/Q4 暂缓、D-04 有意保留、ADV-15 仍为 WARN、内部标识符搁置、对外版本号仍 0.3.2） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-17 18:4x）** | 2026-11-17 18:4x | **U-401 口径修订（v04 批次用户拍板 1 落实）** —— ① **§6 D-04 作废**：设置页 3 处 openfilm.dev 链接已全部移除（U-203 执行），内部标识符（provider id `openfilm`、`PROVIDER_SITES.openfilm`、`BRAND.accountUrl` 常量、`saveOpenFilmModels`）按口径③保留；② **§3 补注**「v04 批次起，账户/充值入口不再出现在设置页（D-04 作废）；Q1 暂缓期的服务解耦范围不变」；③ **ADV-15 由 WARN 改 PASS 判据**（判据与 A-04 合并：「zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中」；豁免五项照抄 SOLUTION §6.2 固化；`qa\stage1\verify-stage1.ps1` ADV-15 段整段改写（保留独立条目 = §6.2 允许的过渡口径，未并入 1.7）+ 汇总行补「失败」计数显示（附加段仍不计入退出码）；`qa\stage1\ACCEPTANCE.md` 头部登记；**新判据首次实扫即抓到 1 处真实残留 `zh-CN.ts:2806`（「Agent 用 openfilm get asr/cutout/music/sfx/tts」的 CLI 命令名展示文案，超出冻结豁免清单枚举的 162/1039 两处）** —— 扩豁免或改文案待架构师裁定，裁定前 ADV-15 如实 FAIL；另有 `SettingsModal.tsx:399` 的 JSX 文本 `npx -y openfilm@latest update`（同为 CLI 命令名展示，代码位置无法自动判定）列入人工核对清单）；④ **§1 分层口径第②层经实核无「设置页 3 链接」例外清单项可删**（该例外唯一登记处即 §6 D-04 行，已随条目作废；§1 第②层本身无例外清单，故未对 §1 改动）；⑤ **未翻转 Q1/Q2/Q4 暂缓、内部标识符搁置；对外版本号仍 0.3.2** | — （版本号仍为 **v6**，就地更新） |

| **v6（就地更新 · 11-18 09:3x）** | 2026-11-18 09:3x | **P0-2 收口 + 迁移工具交付件 + 门禁 1.11 段** —— ① **§2.8 新增 §2.8.1「上游地址判定与拦截」** —— 判定名单**唯一存放处** `studio/ui/src/lib/upstream-links.ts`（域名 `openfilm.dev` + 账号 `github.com/openfilm`，路径按整段比）；`safeExternalUrl` / `isUpstreamUrl` 两个纯函数；**命中即整块不渲染**（非空 href / 非禁用按钮），已接入 5 个渲染点（SkillPage 作者链接 / SkillPage 来源链接 / LocalModels 模型官网 / ProvidersSection 定价-账户-取密钥 / ExamplesGallery 查看来源）；**该名单文件是界面里唯一允许出现上游主机名的地方**（产物侧允许恰好 1 处名单常量，其余命中即 FAIL）；口径③内部标识符不含主机名 → 不在拦截范围、也不得被当作残留；**判定须 import 名单、不得另写一份硬编码名单**；同时登记**已知副作用**：内置服务商 `keysUrl = openfilm.dev/account` → 「获取密钥」「账户」不再渲染（「连接」按钮的浏览器登录流程不受影响）；② **§6 新增 D-09 缺陷行**（配置驱动的品牌外链线 `brand-links.ts` 出口**未过名单** → 4 条上游输入原样返回、渲染级断言 21 通过 / 5 失败；当前 `links` 全空值 → **无实际泄漏**，属纵深防御缺口；Owner=前端开发，门禁 1.11.3 修完自动转绿）；③ **§6 的 G-2 行把 OBS-G2-01 改为 ✅ 已修**（`installer.nsh` 新增 `G2_NEW_NAME "HHAIStudio"` 与 `g2FindOwnEntry`，按 DisplayName 前 10 字符匹配；makensis 编译通过 + `installer-guard.test.mjs` 5/5；G2 门禁断言不受影响）；④ **§6 新增 MIG-1 行**（迁移工具三件套：**报告落盘** `~\.hhai-studio\migration-logs\<时间戳>\`（`迁移报告.md` + `report.json`）/ **迁移后校验**（读文件系统本身做数量对账 + 关键文件哈希抽样 + 目标可读性，有差异逐条点名）/ **回滚说明**（《迁移上游数据.md》§7，源数据始终保留、撤回只删迁出的一份，**未实现自动回滚命令**）；实测 apply 复制 813 / 校验通过 / 上游 824 文件逐字节零差异 / 幂等；⚠️ **当前正式包仍是旧版入口（9,705 B），D7-1「五件与打包源逐字节一致」要等下次正式构建才成立**，本轮未触发任何构建）；⑤ **§2.1 验收行如实改为当前实跑值**（核心 1.1~1.11 = 52 PASS / 2 FAIL / 2 WARN / 3 SKIP，附加 7 PASS / 5 WARN，**退出码 1**；**该轮为 D-09 修复前的实跑值，后续复跑会变 → 以 QA 实跑值为准**），并写明**两项 FAIL 性质不同**：**1.11.3 = 真实缺口**（→ D-09 / 前端开发）vs **1.1.5 = 判据过期**（本地 git 基线 `dac9422` 无远端，「复制时排除 `.git`」应改为「`.git` 不得含上游历史、不得配置上游远端」→ **待 @Chief 拍板**）；同时留档 **1.11.2 当场抓到旧产物带 3 处真实外链**（`studio/ui/dist` 07:35 构建 vs 源码改动 07:59~08:50 → **只扫源码永远发现不了**）；⑥ 发版说明 §4.1 补迁移报告 / 校验 / 回滚三段与「当前包不含这三项」，§5 改写 P0-1（已闭）/ P0-2（主体已闭、待 D-09）、新增 D-09 与 MIG-1 行、OBS-G2-01 转已修、**更正版本号行的 lockfile 错误说法**（架构师勘误：断言比的是依赖包版本、不是应用版本号），§6 验收结论改为「门禁当前退出码 1 + 1.11 段 + 产物扫描抓包」；部署说明 §0.4 同步三段要点；⑦ **未翻转任何口径裁定**（Q1/Q2/Q4 暂缓、D-04 已作废、内部标识符搁置、对外版本号仍 0.3.2 —— 0.4.0 仍绑在 P1/P2 那次重建） | — （版本号仍为 **v6**，就地更新；业务方任何决定未被翻转） |
| **v6（就地更新 · 11-18 12:5x）** | 2026-11-18 12:5x | **发版策略变更落地：P1 / P2 由业务方 2026-11-18 决策「取消」** —— ① **§6 的 P1 行由「⛔ 分发前必须用 `--feed` 重建」改为「✅ 已取消」**：**不建自有更新服务**；取消后行为 = 正式构建不带任何更新源（`feed: none`）+ **`--feed` 开关已从 `release.mjs` 移除**（`:74-76` 传入即抛错）+ `publish` 固定 `'never'`（`:295`）+ **electron-updater 依赖已移除、菜单「检查更新…」「Beta 版更新」入口已下线**（i18n 词条保留不删，只是不再渲染）+ **更新策略 = 人工分发**（发新安装包、用户手动下载覆盖安装、**永不自动更新**）；② **§6 的 P2 行由「⛔ 静默更新的前提 / 待采购证书」改为「✅ 已取消」**：**决定不买代码签名证书**（不是「待采购」）；取消后行为 = 安装包**保持不签名** + **签名开关保留不动**（`release.mjs:110-112`，将来拿到证书可直接用）+ **不作为发版阻断**；**已接受的代价**：SmartScreen 首次运行必拦（未知发布者 →「更多信息」→「仍要运行」），**公网对外分发时大部分普通用户会被拦**，该条必须写进对外文案与《安装与首次运行说明》；③ **§6 标题更新**（「D-03 与 P1–P4 在途」→「D-03 已闭；**P1 / P2 已由业务方 2026-11-18 决策取消**，P3–P4 在途」）；④ **§2.1 正式包产物行的「下次重建（P1 `--feed` + P2 签名）」改为「下次重建（版本号 0.4.0 + 中文-only + 音频域 + P3 同批）」**，并标出版本 **0.3.2（源码已改 0.4.0，正式包未重建）**；⑤ **新增分发方案文档 `docs\RELEASE-DISTRIBUTION-PLAN-2026-11-18.md`**（人工分发操作序列：构建前确认 → 产物指纹与副本归档 → 《安装与首次运行说明》→ 旧版升级注意 → 分发清单）；⑥ **对外版本号口径**：对外版本号定 **0.4.0**（源码已改，正式包未重建）→ **不再是「绑在 P1/P2 那次重建」**，而是**绑在「一次重建、一切齐活」那一次正式构建**（版本号 + 中文-only + 音频域 + P3 同批），**不再因 feed / 签名而重建**；⑦ **未翻转任何其他口径裁定**（Q1/Q2/Q4 暂缓、D-04 已作废、内部标识符搁置、ADV-15 判据、音频域三态、R-LOCALE-01 均原样保留） | — （版本号仍为 **v6**，就地更新；本次只落地业务方已拍板的 P1 / P2 决策） |
| **v6（就地更新 · 11-18 13:0x）** | 2026-11-18 13:0x | **§2.8.1 判据订正 + D-09 收口（前端开发 · Chief 复核）** —— ① **§2.8.1「产物侧豁免」判据由「计数」改为「命中即名单常量」**：名单常量本身会打进 bundle（`UPSTREAM_HOSTS` + `UPSTREAM_ACCOUNTS` + `UPSTREAM_SHARED`），所以产物里**上游字面量命中数会大于 1**（现为 2：`openfilm.dev` 与 `discord.gg`）仍属豁免通过 —— **判据不是计数**；旧的硬编码 `site:"openfilm.dev"` + `changelog:"github.com/openfilm/…"` 不在名单常量内 → 豁免不掉、命中即 FAIL；② **名单内容由两类扩为三类**：新增 **共享主机上的上游地址** `UPSTREAM_SHARED`（`discord.gg/dgk4MtNWFZ` —— 主机本身不是上游的，但那个地址是上游的，按路径整段比）；判定函数表补 `isUpstreamAddress`（上游身份 + 共享主机那条）与 `safeBrandUrl`（**品牌外链出口用**，连共享主机那条也一并作废）；③ **§2.8.1 的 D-09 段由「待闭」改为「已闭」**：`brand-links.ts` 出口统一过 `safeBrandUrl`（→ `isUpstreamAddress`），`site` 本身指向上游时**整条品牌外链线**（官网 / 账户 / 文档 / 更新日志 / 如何添加服务商 / 社区 / 创作者渠道）一并为 `null` = 界面不画；实测上游四项输入全 `null`、自有域名 `hhai.example` → `siteUrl = https://hhai.example`（不误伤）、自有域名 + 指向共享主机那条上游邀请的地址 → 单独作废；**门禁 1.11.3 转绿**（探针 `render.pass=26 / fail=0`、exit 0；`tsc` exit 0、UI 单测 745 pass / 0 fail）；④ **指向页 `docs\BRANDING-SCOPE.md` 同步**：上游判定要点补「命中即名单常量、不是计数」与两个新判定函数、D-09 行改「已闭」、1.1.5 行改「**已由 Chief 拍板**」（判据改为「`.git` 不得含上游历史、不得配置上游远端」，且**口径变更原因须写进证据**，避免以后被当成回归红）；⑤ **未翻转任何口径裁定**（Q1/Q2/Q4 暂缓、D-04 已作废、内部标识符搁置、对外版本号 0.4.0 仍等下次正式构建）；⑥ 打包侧另记（**非本文件口径**，归桌面端/运维）：`--emptyOutDir=false` 在 `apps\desktop\scripts\release.mjs:142`，是**打包流程写死的参数** → 「正式构建前手工清一次 dist」必漏，须在打包路径上清空或只带 `index.html` 实际引用的那套 | — （版本号仍为 **v6**，就地更新） |
| **v6（就地更新 · 12-03 00:5x）** | 2026-12-03 00:5x | **正式位口径推进到 v1.0.10 + 新增 §11** —— ① §2.1 的「验收（正式包实机）」与「正式包产物（本机）」两行由 0.3.2 / `EF99E4A3` 改为 **v1.0.10**（`apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe` · **950,100,170 字节** · **2026-12-02 14:16** · SHA256 `7E1DD40D…AD91A`），**0.3.2 / `EF99E4A3` 降为历史版本序列**（旧指纹行补记第 ⑤ 档并注明其作废原因是正式位推进、不是被重建覆盖）；0.3.2 的 D1~D8 + G-2 实机结论**保留为历史留痕，不继承到 v1.0.10**，v1.0.10 的实机验收结论**待 QA 给出**；② **新增 §11「版本与包序列与发版策略」** —— **§11.1 版本与包序列**（0.3.2 历史版本 / **0.4.0 候选件 `artifacts\HHAIStudio-Setup-x64-0.4.0-f2ee03a3.exe`（674,929,422 字节 · 11-18 13:04:39）—— 候选件不是正式位** / **1.0.10 正式位** / **1.0.11 在途（commit `a18d2078`「Mozart AI」；1.0.10 之后最新提交 `2a9997c5` timeline 无缝 seek）**）+ 版本号演进与**三包版本必须一致** + **包体构成表**（electron 235.4 MB / chromium-headless-shell 193.6 MB / ffmpeg+ffprobe 200.8 MB / app.asar 106.9 MB / audiocpp_cli 82.3 MB / 模型约 630 MB）并写明「**模型随包是刻意的离线可用设计，不是体积泄漏**」；**§11.2 业务方 2026-11-18 定案摘要**（P1 取消 = 移除更新模块与 `--feed` 开关但**保留 `assertNoUpstreamFeed` 硬拦** / P2 取消 = 包保持不签名、`--sign`/`--sign-pass` 留作备用 / 人工分发 / **i18n 词条一律不删** / **G-2 撤销**，依据 = **业务方 2026-11-18 拍板，双应用并存为已接受场景**）+ 门禁硬阻断一条不许动 + locale 门禁降 WARN 的理由与恢复条件；**§11.3 分发方式**（无自动更新、人工分发、SmartScreen 首次拦截「更多信息 → 仍要运行」）；③ §8 同步状态新增 `docs\RELEASE-NOTES-1.0.10.md`、更新指向页行；④ §10 正式包核验命令的路径改为 1.0.10 产物；⑤ **未翻转任何既有口径裁定**（Q1/Q2/Q4 暂缓、D-04 已作废、内部标识符搁置、ADV-15 判据、音频域三态、R-LOCALE-01、门禁硬阻断清单均原样保留） | — （版本号仍为 **v6**，就地更新；**本轮只做口径推进与补节，不改判据、不放宽门禁**） |

---

## 10. 回归提示

```powershell
# 1) 重建两处产物（退出码须为 0）
cd D:\HHAiStudio
npx --yes pnpm@9.15.9 --filter openfilm build:ui
npx --yes pnpm@9.15.9 --filter @openfilm/desktop build:shell

# 2) 重跑阶段1 验收脚本
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>

# 3) 相关单测
node --test apps/desktop/src/flavor.test.mjs
node --test apps/desktop/scripts/release-guard.test.mjs

# 4) 实机复核
node apps\desktop\scripts\start.mjs --no-build
```

**5) 正式包产物核验**（正式包端口 4748 才是 release 端口，`pnpm start` 走的是 dev 4757）

```powershell
Get-FileHash 'D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe' -Algorithm SHA256
curl.exe -s http://127.0.0.1:4748/api/health
```

> 环境提示：本机无全局 pnpm / 无 corepack，一律用 `npx --yes pnpm@9.15.9`；
> Electron 镜像 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`；
> PowerShell 5.1 不支持 `&&` 与 `||`，多条命令分行执行；
> `.ps1` 脚本保留 UTF-8 BOM（无 BOM 会被 PS 5.1 按 GBK 读取，导致中文乱码与语法错误）；本口径文件为 UTF-8 无 BOM + LF。

---

## 11. 版本与包序列与发版策略（2026-12-03 就地更新）

> 本节只登记**已核实的事实**与**已拍板的定案**；不含待澄清的开放问题。**未翻转任何既有口径裁定**。

### 11.1 版本与包序列

| 版本 | 状态 | 产物 | 字节数 | 日期 | 说明 |
|---|---|---|---|---|---|
| **0.3.2** | **历史版本**（已被取代，结论不继承） | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`；不可变副本 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（同哈希） | **313,600,554** | 2026-11-17 05:06:00 | SHA256 `EF99E4A3…EDC14D`；**feed none · 未签名**；R1 图标版 + G-2 旧版清理接线；**上一轮完整实机验收（D1~D8 + G-2 假旧态 14/14）做在这一版上**（留痕见 §2.1 与 §6） |
| **0.4.0** | ⚠️ **候选件 —— 不是当前正式位** | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.4.0-f2ee03a3.exe` | **674,929,422** | 2026-11-18 13:04:39 | **候选件 = 构建产物留档**，用于比对与追溯；**对外分发以 1.0.10 为准**，不得把 0.4.0 候选件当作当前正式位对外发 |
| **1.0.10** | ✅ **当前正式位** | `apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe` | **950,100,170** | **2026-12-02 14:16** | SHA256 `7E1DD40DD6024D971944923A3121DA646EC2684C4C743FC5906B9B1DA27AD91A`（2026-12-03 产品文档本机实测）；**三包版本一致 = 1.0.10**；**feed none · 未签名 · 人工分发**；随包含离线模型与本机音频引擎 |
| **1.0.11（代号「Mozart AI」）** | 🟡 **候选件已产出 · 待 QA 实机验收后替换正式位** | `apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.11-setup.exe`；不可变副本 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-1.0.11-0D3778CB.exe`（+ `.sha256.txt`） | **894,778,146** | 2026-12-03 13:02:30 | SHA256 `0D3778CB01CF878BF9B9374D1FDF2C455900157BC0D524EF89579347FC9E38BD`（Chief 2026-12-03 本机复算）；三包版本一致 = **1.0.11**；**feed none · 未签名 · 人工分发**；**非本平台原生库已剔（9 项 / 237.5 MB，复扫残留 0，Chief 用自写探针独立核盘，非采信报告）**；**比 1.0.10 少 55,322,024 B（52.8 MB）**；⚠️ **尚未经 QA 实机验收（D1~D8 等），因此还不替换正式位**；版本决策已拍板：**1.0.11，在途功能全部纳入，模型/runtime 沿用完整随包**（`docs\RELEASE-NOTES-1.0.11.md`） |

**版本号演进**：0.3.2 → 0.4.0（2026-11-18）→ **1.0.10**（shared/desktop 2026-12-01 14:32、openfilm 2026-12-03 00:06）→ 1.0.11（在途）。

- **三包版本必须一致**：`openfilm` / `@openfilm/desktop` / `@openfilm/shared`（当前三者均为 **1.0.10**）。
- **改版本号不必动 lockfile** —— `release.mjs` 的 lockfile 一致性断言比的是**依赖包版本**、不是应用自身版本号（架构师 2026-11-17 实测勘误，见 `docs\RELEASE-NOTES-0.3.2.md` §5 版本号行）。

**包体构成（Chief 实测 win-unpacked Top）**

| 构成 | 体积 |
|---|---|
| electron | 235.4 MB |
| chromium-headless-shell | 193.6 MB |
| ffmpeg / ffprobe | 200.8 MB |
| app.asar | 106.9 MB |
| audiocpp_cli | 82.3 MB |
| 模型合计 | **约 630 MB**（moss-tts 184.4 / whisper-small decoder 149.5 / whisper-small encoder 88 / e5 112.8 / birefnet 93.9） |

> 📌 **模型随包是刻意的离线可用设计，不是体积泄漏。** 这是「本机完成、不上传素材、无需订阅、首次使用后全程离线运行」这条线（§2.6）的落地形态 —— **对外与对内一律按这个口径表述**，不得按「体积泄漏 / 打包冗余」解释。
> ✅ **非本平台原生库已闭（代码层面）** —— 剔除已做成**构建期硬门禁**：`apps\desktop\scripts\prune-foreign-native.mjs`（按各包自己的加载规则定点剔除 + 按文件头复扫）+ `verify-pruned-stage.mjs`（剔完必须还能加载原生绑定 / 7za / WASM 扩展），接入 `apps\desktop\scripts\release.mjs`（剔在 pack-audit 之前）。**2026-12-03 实测剔 9 项、249,082,787 B ≈ 237.5 MB**（其中「别的操作系统」约 166.2 MB、「同平台另一 CPU」约 71.4 MB）。⚠️ **更正旧口径**：① `quickjs-wasi` 的 5 个 `.so` **不是**非本平台原生库（文件头 `00 61 73 6d` = WASM，与平台无关，**不能删**），旧说明把它们列进待剔除清单是错的；② 总量不是「约 132 MB」，那是只数了四个文件的旧估。⏳ **待重建正式包后复验**（现正式包仍是 12-02 14:16 的旧产物）—— 逐条见 `docs\RELEASE-NOTES-1.0.10.md` §5.2。

### 11.2 业务方定案摘要（2026-11-18 拍板 · 本节为现行口径）

| # | 事项 | 定案 | 取消 / 撤销后的实际行为与依据 |
|---|---|---|---|
| **P1** | 自有更新地址 / 自建更新服务 | ✅ **取消 —— 不建更新服务** | ① **移除更新模块与 `--feed` 开关**；② **`assertNoUpstreamFeed` 硬拦保留**（产物内含上游更新源即构建失败，这是护栏、不是更新功能）；③ `publish` 固定 `'never'`；④ 菜单更新入口下线，**i18n 词条保留不删**（只是不再渲染）；⑤ **分发方式 = 人工分发**（见 §11.3） |
| **P2** | Windows 代码签名证书 | ✅ **取消 —— 不采购证书**（决定不买，不是待采购） | ① **包保持不签名**；② `--sign` / `--sign-pass`（及 `WIN_CSC_LINK` / `CSC_KEY_PASSWORD`）**留作备用**，将来拿到证书可直接用；③ **不作为发版阻断**；④ **已接受的代价**：SmartScreen 首次运行必拦（处置见 §11.3） |
| **分发** | 更新通道 | **无自动更新 · 人工分发** | 新版本由人工发新安装包，用户手动下载后**覆盖安装**；**永不自动更新** |
| **i18n** | 词条删除 | ✅ **一律不删（保持可逆）** | 源码层**五语言词包一律保留在仓库**（en / zh-CN / es / ja / ko）；对外只保留简体中文（R-LOCALE-01，见 §2.7），**打包只带 zh-CN** |
| **G-2** | 旧 appId 清理 | ⏔ **撤销** | **依据：业务方 2026-11-18 拍板** —— 产品定位改为「不依赖、不读取、不检测上游 OpenFilm」，**双应用并存为已接受场景**；`installer.nsh` 不再检测 / 清理上游 OpenFilm。**已装上游的机器上会同时存在两个应用，这是已接受的结果，不是缺陷、不是漏做。** |

> 📌 **口径 ③（内部技术标识符）有意保留，不算品牌残留**：`openfilm-*` 内部标识、CLI 命令名、npm 包名、provider id、存储路径一律不改名（见 §7）。
> ⚠️ **门禁硬阻断一条都不许动**：1.9 R1 图标一致性（**基准缺失即 FAIL**）、1.7 显示文本 0 残留 **FAIL** + 标识符 **WARN**、1.3.11 appId 同源、1.5、g2 `$OldId/$NewId` 语义、`assertNoUpstreamFeed` 与 `verifyWindowsSignatures`、门禁 **exit 1 规则**。**不为让门禁变绿而放宽判据**；任何降级必须带理由与恢复条件。
> 📌 **locale 门禁「五包词条一样多」已由 FAIL 降为 WARN** —— 理由：R-LOCALE-01 第 1 条实质「源码词包不删」已 PASS，且对外只有中文、i18n 有 en fallback 不会露出原始 key。**恢复条件：补齐 403 键后升回 FAIL。** 403 键缺口列 P2（见 `docs\RELEASE-NOTES-1.0.10.md` §5）。

### 11.3 分发方式（人工分发 · 无自动更新）

| 项 | 口径 |
|---|---|
| 更新通道 | **无**。产物内无 `app-update.yml` / `latest.yml`，**应用不查更新、永不自动更新**（P1 取消后的实际行为） |
| 分发动作 | 人工发新安装包 → 用户手动下载 → **覆盖安装**。**已有设置、项目与数据不会丢**（数据目录 `~\.hhai-studio` 不随安装包替换） |
| 签名 | **未签名**（P2 取消后的实际行为） |
| SmartScreen 首次拦截 | **预期行为，不是故障**：Windows 首次打开会提示「**Windows 已保护你的电脑**」（发布者为「未知发布者」）→ 用户点「**更多信息**」→「**仍要运行**」即可正常安装使用。**这条必须写进对外文案** —— 可直接复制的段落见 `docs\RELEASE-NOTES-1.0.10.md` §8 |
| 分发操作序列 | `docs\RELEASE-DISTRIBUTION-PLAN-2026-11-18.md` |
