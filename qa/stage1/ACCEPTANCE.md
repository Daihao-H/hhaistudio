# HHAIStudio 重构计划 · 阶段1 验收清单

> 🔴 **P0-2 变更登记（2026-11-18）**：**G-2 旧态清理已整体拆除** —— `apps\desktop\scripts\installer.nsh` 中全部 `g2*` 函数与 `G2_*` 宏、OpenFilm 注册表识别与旧卸载器拷贝执行流程已删除；安装包不再检测上游 OpenFilm，本产品卸载项 `dev.hhai.studio` 与既有 Windows 安装行为保留。`qa\g2\verify-g2-legacy-cleanup.ps1` 及同目录假旧态 fixture 已停用（文件保留），`qa\run-all.ps1` 调用已注释。**原 G-2 验收项（W4 真机，需一台装过上游 OpenFilm 的机器）因定位变更取消，不是漏做** —— 定位改为「不依赖、不读取、不检测上游 OpenFilm」，已装上游的机器上会同时存在两个应用，业务方 2026-11-18 已确认接受（写进《首次运行说明》，P1-3）。下方 §2.5 等 G-2 结论为拆除前的历史留档，不描述当前安装包行为。

> 阶段：阶段1 — 基座复制与品牌替换
> 基座目录：`D:\HHAiStudio`（源：`D:\HAIStudio\Openfilm1`）
> 自检脚本：`D:\HHAiStudio\qa\stage1\verify-stage1.ps1`
> 文档负责人：测试工程师（bot_08bea6e039f4）
> 最近一次执行：2026-11-17 **13:4x**（**新增核心检查 1.10「打包产物只含 zh-CN」+ 修 ADV-15 判据**：由前端开发（frontend-locale）落 T03/T04），PowerShell 5.1.19041.6807 —— **退出码 0**（核心 1.1~1.10 实跑 **55** 条结果 = **50 PASS / 2 WARN / 3 SKIP**（1.6.1/1.6.2/1.7.7 需传 -StudioPort 补测；补测通过后为 53 PASS / 2 WARN）；附加风险 12 行 = **6 PASS / 6 WARN**；本轮**显式传 `-StudioPort 4757`**）
> ⚠️ **上一版口径（1.1~1.9 共 52 项 = 50 PASS / 0 FAIL / 2 WARN）已作废** —— 作废原因：**新增 1.10 的 4 个核心子项**（1.10.1~1.10.4，实测全 PASS）。**§2 / §2.5 / 附录里的 52 项数字是 1.10 落地前的历史实跑记录，保留作凭证，勿据其判断当前项数。**
> ✅ **当前唯一有效产物：正式包 EF99E4A3** —— **313,600,554 字节 / SHA256 `EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`**（2026-11-17 05:06:00 产出），静默安装 exit 0 → `%LOCALAPPDATA%\Programs\HHAIStudio`。**不可变副本**：`apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（同哈希，本轮收尾时复核未变）。
> ⛔ **上一版指纹（313,598,820 字节 / `26181ABF…DF238`，2026-11-17 00:48:41）已作废** —— 作废原因：**该包在 05:06 被重建**（加入 G-2 旧版清理接线 `apps\desktop\scripts\installer.nsh` → `release.mjs` 的 `nsis.include` → `customInit` 钩子），指纹随之改变。**§2.4 的 26181ABF 结论只对该包本身成立，不对本包继承**；同理 `980C0A0D…`（19:53）与 `B136385B…` 亦全部作废。三者的结论一律以 §2.5 的 EF99E4A3 为准。
> **D1~D8 + G-2 + 阶段1 门禁 全部通过**（完整取证见 §2.5 与 `qa\stage1\.last-run-EF99E4A3.txt`）：窗口标题 `HHAIStudio`；**4748 LISTEN 而上游 4747 全程无监听**（连接被拒）；运行锁落在 `~\.hhai-studio\run.json`；上游 `~\.openfilm` **574 文件**与动手前快照**逐字节零差异**（`D:\HAIStudio\OpenFilm` 2730 条、`%APPDATA%\OpenFilm` 760 条同样零差异）；安装目录 **0 个 yml**、`update.json` 与快照逐字节一致、`/api/desktop` → `{"available":false}`；退出后进程全退、4748/4749 释放、run.json 自清理、dev 4757 未受影响；`tools\migrate\` 五件齐全且与打包源逐字节一致、`--dry-run` 退出码 0 且零写盘、**失败分支 exit 7 完整透传**；**D8 图标四段字节级全过**；**G-2 假旧态 14/14 全过**。
> 权威口径：`D:\HHAiStudio\docs\brand-scope\BRANDING-SCOPE.md` **v6**（14:20 更新；Q1 / Q2 / Q4 = 暂缓）

---

## 0. 一句话结论

**阶段1 自动验收结论：核心检查 1.1 ~ 1.10 每次实跑 55 条结果 —— 50 项 PASS / 0 项 FAIL / 2 项 WARN / 3 项 SKIP（1.7.4 代码标识符、1.9.6 docs 矢量版待补），退出码 0。阶段1 验收通过。**

- **【本轮新增 · 2026-11-17 13:4x】新增核心检查 1.10「打包产物只含 zh-CN」（R-LOCALE-01 中文-only 构建）—— 4 个子项，任一不过即 FAIL（退出码 1）**：把语言相关检查**拆成两条独立判据**：**1.7 判「源码词包」0 品牌残留**（口径不变，源码词包一个都不删、好能关掉开关恢复多语言）；**1.10 判「产物」里只有中文**。判定对象是真正打进 `app.asar` 的两份界面产物（`packages\openfilm\studio\ui\dist` 与 `apps\desktop\shell\dist`）。① **1.10.1** 非中文词包（en/es/ja/ko）的**独有长句**（≥25 字符、且不在 `zh-CN.ts` 里，**从源词包运行时取，不硬编码**）在产物里 **0 命中**；② **1.10.2** zh-CN 词条在产物里（**255 / 262**，用不上的被 tree-shaking 掉属正常）；③ **1.10.3** 产物界面**无语言切换项**（语言表只剩 `name:"简体中文"`）；④ **1.10.4** 导出渠道走 **bilibili / jianying**。**实测 4 项全 PASS**。
  - ⚠️ **判据为什么不能用「裸语言名短串」**：产物里**确实**出现 `日本語` 1 次、`한국어` 1 次、`Español` 1 次 —— 来源是 `packages\openfilm\studio\server\film-subtitle.mjs` 的 `FILM_SUBTITLE_LANGUAGES`（**字幕目标语言**，被 `CaptionInspector.tsx` 与 `CaptionsPanel` 消费）。那是**内容语言**，删了用户就无法给视频加英/日/韩字幕 —— **功能损失，必须保留**。所以 1.10.1 用「非中文词包独有的**长句**」、1.10.3 只认界面语言表的 `name:` 字段（字幕表用 `native:`/`english:` 字段，不会混）。
  - ⚠️ **1.10.4 为什么判「三元式形状」而不是「不许出现 youtube/capcut」**：`youtube` 是**合法平台预设名**（`EXPORT_PRESETS` 里有，中文用户也能选它导出）；`capcut` 是**本机只装了 CapCut 时的合法回落**（`draftAppFor`，删了就导不出草稿）。判 `=== "zh-CN" ? "bilibili" : "youtube"` 与 `=== "zh-CN" ? "jianying" : "capcut"` 两条分支都在 —— **不误杀 CapCut 回落**。
- **【本轮修正 · 2026-11-17 13:4x】ADV-15 判据从「字面量」改成「最终解析值」（结论仍是 WARN，口径不变）**：T07 之后 `providers.ts` 的 openfilm 一项改成了 `BRAND.site`（外链统一收到 `lib\brand-links.ts`），原来那句 `openfilm: 'openfilm.dev'` 的**字面量没了** ⇒ 旧判据会走 else 分支判 **PASS（假通过）**，而界面显示的**仍然是 `openfilm.dev`**（默认值按要求与改前一致）。新判据逐层看**最终解析值**：`brand-links.ts` 默认值 → `PROVIDER_SITES.openfilm`（`BRAND.site` 解引用）→ 服务端 `openfilm.mjs` 的 `SITE`（`keysUrl`/`billingUrl`/`signIn.page` 都由它拼出）。**实测：3 处仍是 openfilm.dev → 正确返回 WARN**（旧判据在同一状态下返回 PASS）。⚠️ **D-04 口径不变：ADV-15 永远是 WARN，不得改成 FAIL**（业务方定的：设置界面可见 openfilm.dev 是有意保留的真实服务地址）—— **修的是判据可靠性，不是结论严格度**。
- **【本轮判据变更 · 2026-11-17 18:4x】ADV-15 由 WARN 判据改为 PASS 判据（D-04 作废 · v04 批次用户拍板 1，U-401 口径修订）**：U-203 已把设置页 3 处 openfilm.dev 链接（账户弹窗「查看账户」、身份区 website、服务商官网 openfilm 项）全部移除，旧口径「设置界面可见 openfilm.dev = 有意保留（WARN）」随之作废（上一条 13:4x 的「永远是 WARN」口径同时作废）。新判据（SOLUTION §6.2 冻结、与 A-04 合并）：**zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中 → PASS；命中 > 0 即 FAIL**。豁免五项随判据固化（照抄 SOLUTION §6.2）：① 口径③内部标识符（i18n key 名 / provider id / localStorage 键 / CSS 类名与内部存储路径 / `saveOpenFilmModels` / CLI 命令名 `openfilm open`、`openfilm skill add`＝zh-CN.ts:162,1039）；② 内部地址常量（brand-links.ts DEFAULTS/BRAND、providers.ts PROVIDER_SITES —— 不在扫描清单内）；③ href 属性值（WhatsNew.tsx changelogUrl、SkillPage.tsx makerOf；落地含渲染后即 href 的 URL 常量）；④ 诊断流与 `/api/*` 字段；⑤ `*.bak-*` 备份与 `dist/` 产物。⚠️ **实现位置与判定技术**：ADV-15 保留独立条目（未并入 1.7 —— 遵守「其他判据段一个字不动」约束，属 SOLUTION §6.2 允许的过渡口径；并入与否归收尾批定夺）；扫描对象 = `zh-CN.ts` + `studio\ui\src\components` 递归（排除 bak/dist），与 1.7 分析器同款拆代码区/注释区并标记字符串位置，**只有字符串字面量内的非豁免命中判 FAIL**，代码位置（变量名 / JSX 文本）列入人工核对清单不计 FAIL；汇总行补「失败」计数显示（附加段仍不计入退出码的现状未改）。⚠️ **首次实扫结果 = FAIL（1 处真实残留）**：`zh-CN.ts:2806` 的「Agent 用 openfilm get asr/cutout/music/sfx/tts」是用户可见文案里的 CLI 命令名，**超出冻结豁免清单枚举的两处（162/1039）** —— 扩豁免或改文案待架构师裁定，裁定前 ADV-15 如实 FAIL；另有 `SettingsModal.tsx:399` 的 JSX 文本 `npx -y openfilm@latest update`（同为 CLI 命令名展示，代码位置无法自动判定）在人工核对清单内。

- **【本轮新增 · 2026-11-17 08:0x】正式包 EF99E4A3 实机复验 —— D1~D8 + G-2 + 阶段1 门禁全部通过，本文件取代 §2.3 / §2.4 的旧结论**：本轮针对**最新正式包 `EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`**（313,600,554 B / 2026-11-17 05:06:00）做了一次完整实机复验。该包含两项相对前版的新内容：① **品牌图标 R1「波形剪切版」**；② **G-2 旧版清理接线**（`apps\desktop\scripts\installer.nsh`，经 `release.mjs` 的 `nsis.include` 接入 `customInit` 钩子，在写任何新文件之前执行）。**前三版结论（B136385B / 26181ABF / 980C0A0D）全部作废，本轮结论不继承它们。**
  - **① 本机实机通过（13 项）**：D1 安装并启动 + 窗口标题恰为 `HHAIStudio`；D2 端口 4748/4749 监听且上游 4747 全程无监听（连接被拒）+ `/api/health` 200；D3 运行锁落在 `~\.hhai-studio\run.json`（上游 `~\.openfilm\run.json` 未被创建）；D4 上游 `~\.openfilm` 574 文件与动手前快照**逐字节零差异**；D5 安装目录 0 个 yml + `update.json` 与快照逐字节一致 + `/api/desktop` → `{"available":false}` 且响应体不含 openfilm；D6 退出后进程全退、4748/4749 释放、run.json 自清理、**dev 4757 仍 LISTEN 且同一 pid**；D7-1 `tools\migrate\` 五件齐全且与打包源逐字节一致；**D7-2** 迁移 `--dry-run` 退出码 0 + 打印待迁清单 + 目标目录逐字节零写盘；**D7-3 迁移失败分支 exit 7 从 mjs → .cmd → 调用方完整透传** + 失败提示正常 + 零写盘；**D8 图标四段字节级全过**（应用 exe 7/7、安装器 7/7、NSIS 卸载器 7/7、app.asar 内 13 条 brand-logo/favicon 全为 R1，整包 635 个图像类文件旧标哈希命中 0）；**阶段1 门禁复跑退出码 0**（核心 50 PASS / 0 FAIL / 2 WARN，附加 7 PASS / 5 WARN）；**收尾无残留**（4748 已释放、相关端口全空、无残留进程、HKCU 只多出正式包自己那一条卸载项、HKLM 上游那 135 条与动手前完全一致）。
  - **② 假旧态逻辑通过（G-2 专项 14/14）**：在隔离目录里造了三种形态的假旧态（GUID 键 `67b1dd8f…` / appId 键 `dev.openfilm.desktop` / 其他键 `11111111-…`）+ 开始菜单快捷方式 + 假卸载器，全部被检出并以 `/S --updated` 静默卸掉；W4-1~W4-6 全 PASS（旧卸载项全清、注册表只剩新版自己的条目、开始菜单只剩 1 条、`%APPDATA%\OpenFilm` 与 `~\.openfilm` 零差异、新版 4748 在听而 4747 未起、新版自己的卸载项未被误删）。⚠️ **这只证明「安装器对旧安装态的处理逻辑」正确，不等于真实上游机器已验** —— 本机真实上游 OpenFilm 是 **HKLM 全用户安装**，而 `installer.nsh` 按设计**只扫 HKCU**（源码注释明确写「all users (HKLM) 那份需要管理员，不自动处理」），所以**真实上游机器的 W4 仍未闭**。
  - **③ 仍未闭项**：**真实上游机器 W4**（需在一台真装了上游 OpenFilm 的机器上再验）；**R1 小尺寸版**（波形垂直仅占板高约 36%，≤32px 明显偏细，15px 位白波形前景仅 11/225 ≈ 4.9% —— 需业务方出「垂直占比 60%」小尺寸版，**团队不得自行重绘**）；**R1 矢量版**（`docs\logo-*.svg` 仍是旧 OpenFilm 字标，口径登记为 R1-2 待补，1.9.6 按口径只 WARN）；**P1 更新地址**；**P2 签名**（本包 `NotSigned`）。
  - **方法论留档（本轮踩到的坑）**：① **NSIS 静默安装必须显式带 `/D=<目标路径>`**，否则会沿用注册表里记忆的旧目录；② **迁移 `.cmd` 结尾有 `pause`**，非交互环境必须 `< nul`，否则挂死；③ **`.cmd` 的 `APPHOME` 实际写法是 `%HERE%..\..`（`%~dp0` 自带尾反斜杠）**，不是 `%HERE%\..\..`；④ **PowerShell 变量名大小写不敏感** —— `$snap` 与 `$SNAP` 是同一个变量，本轮因此踩过一次「快照目录被覆盖成 574 行数组」的坑，脚本里已改名为 `$snapLines` / `$SNAPDIR`；⑤ **`.ps1` 必须是 UTF-8 with BOM**（无 BOM 时 PS 5.1 按 GBK 解析，中文字面量全乱码）；⑥ **批处理文件里的中文注释会让 cmd.exe 误解析**（本轮实测报 `'入口的' is not recognized`）—— 临时 `.bat` 一律写纯 ASCII。
  - **完整原始输出**：`qa\stage1\.last-run-EF99E4A3.txt`（58 KB / UTF-8 无 BOM / 纯 LF，含逐项判定表 + 指纹复核 + 各段原始输出全文）。

- **【本轮新增 · 2026-11-17 00:5x】新增核心检查 1.9「图标一致性（R1 波形剪切版 · 仓库内基准）」—— 6 个子项，除 1.9.6 外任一不过即 FAIL（退出码 1）**：① **1.9.1 基准可用** —— R1 资源包副本 + `baseline.json` 清单已入库 `qa\stage1\fixtures\brand-icons\`（12 个 fixture，1,035,381 B），哈希自洽；**基准缺失 / 解析失败 / 被改动一律明确 FAIL，不静默跳过**；② **1.9.2 仓库 12 个图标落点 == R1 基准**（`build\icon.ico` / `icon.png` / `icon-dev.png` / `logo-1024.png` + studio-ui 与 chat 两处 `brand-logo.png` + studio-ui 与 shell 各 3 个 favicon）；③ **1.9.3 dist 已按 R1 重建** —— 按**内容**匹配 `brand-logo-*.png`（文件名带内容哈希会变），专抓「源改了但没重建」；④ **1.9.4 `icon.icns` / `icon-dev.icns` 结构有效**（magic=icns 且头部声明长度 == 实际长度）；⑤ **1.9.5 旧「胶片 H 标」在非备份路径零残留**（扫 5 个目录，只排除 `_icon-backup-r0\` 与 `_icon-swap-manifest.json` —— 它们本就该记录替换前的旧标）；⑥ **1.9.6 docs 矢量 logo —— 按口径只 WARN、不得 FAIL**（`docs\logo-light.svg` / `logo-dark.svg` 仍是旧「OpenFilm 字标」矢量，口径登记为 **R1-2 矢量版待补**，由业务方出图，团队不得自行重绘）。**实测 5 PASS / 1 WARN**。⚠️ **为什么做成核心项而不是 ADV**：图标回退是**发布可见缺陷**，ADV-* 只输出 WARN、不计入退出码，靠人记不住；而 1.9.6 是例外 —— 缺矢量版**不阻塞发版**，按口径必须 WARN。
- **【本轮新增 · 2026-11-17 00:5x】D8「图标核对」实机复验通过**：R1 图标版产物（**313,598,820 字节 / `26181ABF…DF238`**，2026-11-17 00:48:41 产出）静默安装到 `%LOCALAPPDATA%\Programs\HHAIStudio`（exit 0 / 18.2 s）后，**安装包 EXE 图标 / 桌面快捷方式图标 / 资源管理器列表图标 / 任务栏图标 / 窗口图标 / 应用内 15px 展示位逐位核对均为 R1（黑底白波形）** —— 其中 EXE 内嵌图标与 R1 基准 32px 逐像素**平均绝对差 0.24/1020**、桌面快捷方式 **1.11/1020**（均为抗锯齿级别差异）。取证图见 §2.4 与 §5.1。

- **【本轮新增 · 19:2x】G-4「迁移入口可达性」已变成可判定的核心门禁项**：新增 **1.3.12 / 1.3.13 / 1.3.14** 三项（**任一缺失即 FAIL，退出码 1**）—— ① `release.mjs` 用 `extraFiles` 把 `stage\tools\migrate` 投递到安装目录；② `apps\desktop\migrate\` 下 `迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs` 三件套齐全且 `.cmd` 确实指向入口脚本；③ 两个迁移脚本（`migrate-library.mjs` / `migrate-openfilm-data.mjs`）被 stage 进同一目录、源文件在仓库存在、`migrate-t1.mjs` 引用两脚本、打包保留 `electronFuses.runAsNode`。**实测三项全 PASS**。⚠️ **为什么必须是核心项而不是 ADV**：ADV-* 只输出 WARN、**不计入退出码**，而 G-4 是发版阻断项，缺失必须能**红掉 CI**，不能只靠人工记得。

- **G1「打包标识与上游冲突」已关闭**：`release.mjs` 的 `appId` 改为直接取 `flavor.mjs` 的 `bundleId`（`appId: (preview ? FLAVORS.preview : APP).bundleId`），安装包标识 = `dev.hhai.studio` / `dev.hhai.studio.preview`，与运行期 bundleId、Windows 通知身份、macOS CFBundleIdentifier **四处同源**。核心检查 **1.3.11 转 PASS**，附加项 **ADV-10 转 PASS**。
- **T1「一次性迁移脚本」已落地**：`scripts\migrate-library.mjs` + `scripts\migrate-library.test.mjs`（7 用例全绿）。把上游既有项目**复制**进 `~\.hhai-studio\projects`，**只复制不删源、幂等、可重跑、不覆盖同名项目**（同名则另取「名字 2」），支持 `--dry-run`。附加项 **ADV-09 转 PASS** —— 阶段1 收尾待办 T1/T2/T3 **全部闭合**。
- **1.7 白标化完整性**（核心项，原 ADV-01「WARN 计数」升级而来）：按现行口径复验，i18n 词包 **0 残留**、**26** 个用户可见白标化面 **0 残留**、聊天端专项 **0 残留**。
- **核心项内唯一 WARN 是 1.7.4**：`openfilm-agent.mjs:30 createOpenFilmAgent` 属**代码标识符**（非用户可见），按口径 ③ 留到阶段2，记 WARN 不阻塞。
- **ADV-08「正式包禁用 `--official`」已由 WARN 升级为 PASS**：依据是**实跑确认**而非文档声明 —— `node --test apps/desktop/scripts/release-guard.test.mjs` → **5/5 PASS、退出码 0**，其中含「the upstream build (--official) is refused here, and only here」。原先混在同一条里的「用户可见官网外链待换」拆为独立记录 **ADV-08B**（2 处，仍 WARN，不阻塞）。附加风险现为 10 行 = **5 PASS**（ADV-05 / 07 / 08 / 09 / 10）+ **5 WARN**（ADV-02 / 03 / 04 / 06 / 08B）。
- **ADV-11（D-01）已关闭**：`exports.test.mjs:189` 的导出目录断言已按 v4 §3 Q4 改为 `~\.hhai-studio\exports`（**只改断言、未改实现**）。该缺陷的隐蔽之处在于：全量套件里它 PASS（前序测试把 `OPENFILM_HOME` 设为 `~/.hhai-studio`，掩盖了断言），**单跑该文件才暴露** —— 测试工程师 12:42 独立单跑复验：`tests 70 / pass 69 / fail 0 / skipped 1`，**退出码 0**。
- **全量测试回归（12:19~12:34 实跑）**：desktop 套件 exit 0；`packages\openfilm\src` 265 项 / 256 PASS / **1 fail**（`look.test.mjs` 的 ProRes 截图，Playwright 环境抖动，**单独重跑 PASS**，且该文件与源目录 MD5 完全一致 → 未被改动）；`studio\server` 865 项 / 839 PASS / **4 fail**（`stage.test.mjs` 的 4 条字体度量断言 —— **在改名之前的基线日志里同样失败**，环境固有，与本次改动无关）。
- **测试工程师独立复核（12:42~12:53）**：不采信口头结论，逐项实跑验证 —— ① `verify-stage1.ps1` 重跑 **退出码 0**、核心 39 PASS / 0 FAIL / 1 WARN；② G1 实测 `release.mjs:194` 已是 `appId: (preview ? FLAVORS.preview : APP).bundleId`（引用式改法，单一事实源）；③ T1 实跑 `node --test scripts/migrate-library.test.mjs` → **7/7 PASS**；④ D-01 复核：实现 `locations.mjs` **未被改动**（仍 12:21），只有断言被改；⑤ ADV-12 独立取证：`stage.test.mjs` 及其三个直接依赖与未改动的源目录**逐字节一致**、用例无品牌词、两次复跑失败集合相同 → 判为环境固有（详见 D-02）；⑥ 新登记 **ADV-13**：HHAIStudio 四个 flavor 的端口与上游**完全相同**（4747/4777/4757/4767），端口未做隔离，建议发布前由业务方拍板；⑦ 新登记 **ADV-14**：`packages\openfilm` 里 4 处**源码注释**仍在描述隔离前的路径（`projects.mjs:64` / `saved.mjs:4` / `skills.mjs:12` / `dev.mjs:6`），属文档滞后、非功能缺陷，该目录不在本目录独占范围，**只记录不改**；⑧ **编码约定已写入 §5**：`.ps1` 的 UTF-8 BOM 是**硬要求**（无 BOM 实测 188 个解析错误），`.md` 无 BOM，**严禁以「统一编码」为由去掉 `.ps1` 的 BOM**。
- **dist 已用当前品牌代码重建并实机复验**：`build:ui` exit 0、`build:shell` exit 0，两处 `dist/index.html` 的 `<title>` 均为 `HHAIStudio`；应用重启后 8 个 electron 进程、`/api/health` 200、`/api/projects` 200、运行时页面 title 实测 `HHAIStudio`、页面 HTML 无 `OpenFilm`。
- 1.6「能启动」已于 2026-11-16 由 Chief 拉起真实 Electron 应用后补测：`node apps/desktop/scripts/start.mjs --no-build` 启动出 8 个 electron 进程，窗口标题实测为 **`HHAIStudio Dev`**，Studio 服务在 127.0.0.1:4757 的 `/api/health` 返回 200（`{"product":"openfilm-studio","version":"0.3.2","app":true}`）、`/api/projects` 返回真实项目列表；测试工程师以 `-StudioPort 4757 -StudioKey <key>` 复跑，1.6 三项全 PASS。
- **【本轮新增 · 13:41】正式包实机 D1~D6 全部通过 —— 阶段1 隔离承诺在「真实安装包」上成立**（不再是只验证源码树）：安装 → 启动 → 8 个进程 → 窗口标题 **`HHAIStudio`**（release flavor，非 Dev）→ Studio 实听 **4748**（上游 4747 无监听）→ `/api/health` 200 → 运行锁写在 **`~\.hhai-studio\run.json`**（`origin=http://127.0.0.1:4748`）→ **`~\.openfilm` 五个文件 mtime + SHA256 与启动前基线逐字节一致（一处未改）** → `~\.hhai-studio\projects` 为唯一素材库 → 安装目录**无 `app-update.yml` / `latest.yml`、无任何上游更新源** → `update.json` 未被改写（未发起上游更新检查）→ 退出后 `run.json` 自清理、4748 释放、**dev 实例 4757 不受影响（两包共存）**。详见 §2.1。
- **【本轮新增 · 13:41】ADV-13（端口与上游同口）已关闭**：业务方拍板后 release 端口改 **4748**，实机确认正式包监听 4748、上游 4747 空置；端口**三处同步**（`flavor.mjs` / `studio/client.mjs:44` 兜底 / `studio/server/server.mjs:123` + `server/main.mjs:57`），且 `main.mjs` 原「补传 `OPENFILM_STUDIO_PORT`」实为**死代码**（env 在 `registerLocalAgentIpc` 时就构造完了，`studio` 恒为 `null`，端口一次都没传出去），已由 `src/agent-env.mjs` 的 getter 修复 —— 端口漂移到随机端口时也能跟上。**遗留：dev / preview / bench 三个开发期 flavor 仍与上游同口（4757 / 4777 / 4767）**，不随正式包分发，降级为**建议**（见 ADV-13 行）。
- **【本轮新增 · 14:2x】D-03 已闭合，1.7.2 的失效豁免已删除**：后端开发已把 `packages\openfilm\bin\openfilm.mjs` 的 CLI 帮助文案订正为 **`~/.hhai-studio/Skills`** / `~/.hhai-studio/skills-installed`（全文 grep `~/Movies` / `OpenFilm` / `Videos` / `.openfilm` **0 命中**）。测试工程师据此**删除 1.7.2 对该文件的 A1 豁免**（不是换成新豁免）—— 1.7.2 现为 **26 个用户可见面 / 显示文本 0 残留**自然通过，白名单命中由 7 处降为 5 处。
- **【本轮新增 · 14:2x】新增核心检查 1.7.6 / 1.7.7「Studio 下载入口不得泄漏上游」**：**静态判定**（1.7.6：`server.mjs` 无上游主站回落且有 `available:false` 分支；`DesktopDialog.tsx` 的下载按钮与平台承诺文案受 `downloadable` 门控）+ **实机请求判定**（1.7.7：`GET`/`POST /api/desktop` → 200 且 `available:false`，响应体不含 openfilm）**两者都要**，实测均 PASS。⚠️ 设计要点：**Studio 不可达时 1.7.7 记 SKIP 而非 FAIL** —— 「实例在不在跑」由 1.6 负责判定，不因应用没启动而误报成「品牌泄漏」；实测过程中确实遇到一次实例被关闭，1.6 判 FAIL、1.7.7 记 SKIP，语义正确。
- **【本轮新增 · 14:2x】新增核心检查 1.8「迁移事实核对（轻量）」**：迁移 manifest 存在 + 新库 `~\.hhai-studio\projects` 下有项目 → 实测 **3 份 manifest / 2 个项目**，PASS。该机无 `~\.hhai-studio` 目录时记 **SKIP**（无可核对对象）；**不做重量级 hash 比对**。
- **【本轮新增 · 14:2x】复跑前已重启应用**：原 4757 实例内存里是改 `server.mjs` 之前的旧代码（`GET /api/desktop` 返回 404），故先停掉旧进程、重新 `node apps/desktop/scripts/start.mjs --no-build`（8 个 electron 进程、health 200），再跑门禁，避免 1.6 / 1.7.6 的运行时探测被旧代码污染。
- **【本轮新增 · 14:2x】补上口径 v6 §6 登记的 D-04 门禁盲区**：设置界面仍会**直接显示**上游域名 `openfilm.dev`（`studio\ui\src\lib\providers.ts:115` 的 `PROVIDER_SITES.openfilm`，经 `OpenFilmAgentDialog.tsx:62` 身份区与 `AgentsSection.tsx:438` 账户链接渲染）。盲区成因：1.7 按**大小写敏感**的 `OpenFilm` 匹配，而域名是全小写 `openfilm.dev`，且 W3 白名单放行 `*.dev` 真实地址 —— 已新增**附加风险 ADV-15（WARN，不阻塞）**把该盲区登记进门禁，订正后自然消失。
- **口径已升 v6（14:20）**：业务方最终决定为「**先不做自建服务和账号，保留端口，以后再说**」—— Q1 / Q2 / Q4 **一律暂缓**，阶段2「服务解耦」子项**暂不立项**；**已落地并验收的隔离成果不是待办**（详见第 4 节）。本清单已按 v6 对齐措辞。

---

## 1. 验收清单（逐条对应步骤号）

### 1.1 复制源码 `D:\HAIStudio\Openfilm1` → `D:\HHAiStudio`（排除 node_modules、.git）

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.1.1 | 关键目录齐全 | `Test-Path` 检查 `apps/` `packages/` `scripts/` `tools/` | 4 个目录全部存在 | ✅ PASS |
| 1.1.2 | 关键文件齐全 | 检查 10 个关键路径（桌面端 `package.json`/`main.mjs`/`flavor.mjs`、Studio `server.mjs`/`index.html`/`BrandLogo.tsx`、`packages/shared`、两个 lock/config） | 全部存在 | ✅ PASS |
| 1.1.3 | 顶层条目与源一致 | 枚举源/目标根目录条目做差集 | 源 30 项 → 目标 33 项，缺失 0；多出 `qa/` 与两个 pnpm 日志 | ✅ PASS |
| 1.1.4 | 源文件无丢失 | 递归枚举相对路径集合比对（排除 `node_modules`/`.git`/`dist`） | 源 2938 个文件全部存在于目标；目标多出 15 个（构建/测试产物） | ✅ PASS |
| 1.1.5 | 复制时排除 `.git` | `Test-Path D:\HHAiStudio\.git` | 不存在 | ✅ PASS |

> **1.1.4 的口径说明**：`dist/` 是构建产物，目标侧哈希与源不同（如 `index-CzVlQ5Bo.js` vs 源 `index-CvtQyMa4.js`），说明目标基座已被重新构建过，属于正常现象，不计入「丢失」。比对时排除 `dist` 目录，其余文件严格逐个比对。

### 1.2 `package.json` name 改为 `hhai-studio`

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.2.1 | 根 `package.json` 存在且可解析 | `ConvertFrom-Json` | 解析成功，`name=hhai-studio`、`private=True` | ✅ PASS |
| 1.2.2 | name 字段严格等于 `hhai-studio` | 大小写敏感比较 `-ceq` | 完全相等 | ✅ PASS |
| 1.2.3 | `packageManager` 与基准 pnpm 一致 | 读字段 | `pnpm@9.15.9` | ✅ PASS |
| 1.2.5 | 根包为 private | 读字段 | `true` | ✅ PASS |
| 1.2.6 | `pnpm-lock.yaml` 存在 | `Test-Path` | 存在（225 KB） | ✅ PASS |

### 1.3 窗口标题 / app name 改为 `HHAIStudio`

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.3.1 | `flavor.mjs` 导出 `FLAVORS` / `PRODUCT_NAME` | 读文件确认导出 | 两者齐备 | ✅ PASS |
| 1.3.2 | `FLAVORS` 各 `productName` 含 HHAIStudio | 正则提取全部 `productName` | 4 个全部命中：`HHAIStudio` / `HHAIStudio Preview` / `HHAIStudio Dev` / `HHAIStudio Bench` | ✅ PASS |
| 1.3.3 | `bundleId` 使用 `dev.hhai.studio.*` | 正则提取全部 `bundleId` | 4 个均为 `dev.hhai.studio*`，无 `openfilm` | ✅ PASS |
| 1.3.4 | `studioHome` 指向 `.hhai-studio*` | 正则提取 | `.hhai-studio-preview` / `.hhai-studio-dev`，无 `.openfilm*` | ✅ PASS |
| 1.3.5 | 各 flavor `studioPort` 唯一 | 正则提取 + 查重 | 4747 / 4777 / 4757 / 4767，无重复 | ✅ PASS |
| 1.3.7 | `main.mjs` 调用 `app.setName(PRODUCT_NAME)` | 正则匹配 | 命中 | ✅ PASS |
| 1.3.8 | 窗口标题使用 `PRODUCT_NAME` | 正则匹配 `title: PRODUCT_NAME` | 命中（main.mjs:602） | ✅ PASS |
| 1.3.9 | `PRODUCT_NAME` 来自 `flavor.mjs` | 正则匹配 import | `from './flavor.mjs'` | ✅ PASS |
| 1.3.10 | 桌面端打包 `productName` | 读 `apps/desktop/package.json` | `HHAIStudio` | ✅ PASS |
| 1.3.11 | **打包标识 `appId` 与 `flavor.bundleId` 同源** | 读 `release.mjs` 的 `appId` 与 `flavor.mjs` 的 release `bundleId`；支持**字面量**与**引用式**（`(preview ? FLAVORS.preview : APP).bundleId`）两种写法 | `appId` == `dev.hhai.studio`，preview == `dev.hhai.studio.preview` | ✅ **PASS**（引用式，直接取 `flavor.mjs`） |
| 1.3.12 | **G-4 迁移入口随包投递（`extraFiles` → `tools\migrate`）** | 读 `apps\desktop\scripts\release.mjs`：① `extraFiles` 数组存在；② 其 `to:` == `'tools/migrate'`；③ 其 `from:` 指向 `stage\tools\migrate`（`join(stage,'tools','migrate')` 或等价变量） | 三点全部满足 | ✅ **PASS**（`extraFiles: [{ from: join(stage, 'tools', 'migrate'), to: 'tools/migrate' }]`，`release.mjs:218`） |
| 1.3.13 | **G-4 迁移入口三件套齐全 + `.cmd` 指向入口脚本** | ① `apps\desktop\migrate\` 下 `迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs` 三个文件**均存在**；② `迁移上游数据.cmd` 全文**引用 `migrate-t1.mjs`** | 两点全部满足 | ✅ **PASS**（3 件套齐全；`.cmd` 已指向 `migrate-t1.mjs`） |
| 1.3.14 | **G-4 两个迁移脚本随包 stage + 入口链路自洽** | ① `release.mjs` 把 `apps\desktop\migrate` 整个目录 stage 进 `stage\tools\migrate`；② `migrate-library.mjs` 与 `migrate-openfilm-data.mjs` 均被 stage 进同一目录；③ 两个**源文件**在仓库中存在；④ `migrate-t1.mjs` 同时引用这两个脚本；⑤ 打包保留 `electronFuses.runAsNode` | 五点全部满足 | ✅ **PASS**（stage 目录 = `stage\tools\migrate`；已 stage 三个脚本；`runAsNode: true`；`migrate-t1.mjs` 引用两脚本） |

> **1.3.12 ~ 1.3.14 为什么是核心项（FAIL 即退出码 1）**：口径 v6 §6 登记的 **G-4「迁移入口可达性」是发版阻断项** —— 用户装完 HHAIStudio 后必须能在安装目录里直接看到并运行迁移入口。这条不能靠人工记得，**必须由门禁守住**。它与 1.3.11（G1 打包标识）同属「发版阻断项」，故同列为 1.3 下的核心子项，而不是附加风险。
> **为什么不用 ADV-16 的形式**：ADV-* 在本脚本里是**附加风险**，只输出 WARN、**不计入退出码**；G-4 缺失必须能**红掉 CI**，因此核心项是唯一合适的位置。附加侧另设 **ADV-16**（本轮新增）承担「已安装正式包的实际布局 + 干跑不写盘」——那一侧依赖新产物落地，本轮记 WARN（见 §2.1 D7）。
> **1.3.12 ~ 1.3.14 与 §2.1 D7 的分工**：核心项判**发布流水线**是否把入口送到位（静态、任何机器可判、每次提交都跑）；D7 判**装完之后磁盘上真的有** `tools\migrate\` 且 `.cmd` 能以打包 app 当 Node 跑 `--dry-run`（实机、依赖新产物安装）。两者缺一不可：只判静态，流水线改了但安装布局没生效照样漏；只判实机，回归进主干无人察觉。

> **1.3.11 对应权威口径 v4 §6 的缺口登记 G1，现已关闭**。为什么它算缺陷而不只是「标识符保留」：口径 ③ 保留的是「内部标识符不改」，但**两处标识必须一致**是另一回事 —— `flavor.mjs` 说是 `dev.hhai.studio`、打包却用 `dev.openfilm.desktop`，装出来的 HHAIStudio 会与已安装的 OpenFilm **抢 Windows 卸载注册表键 / AUMID 与 macOS CFBundleIdentifier**，上游已装用户可能覆盖安装。这与 1.3.3 的「标识隔离」是同一条验收线的两半，1.3.3 只覆盖了 flavor 侧。
> 修复方式：`release.mjs` 的 `appId` 改为**直接取** `flavor.mjs` 的 `bundleId`（`appId: (preview ? FLAVORS.preview : APP).bundleId`，其中 `APP = FLAVORS.release`）—— 单一事实源，而不是两处各写一份字面量。**验收脚本 1.3.11 已同步支持引用式写法**（含 release.mjs 里的别名还原），并把 ADV-10 与 1.3.11 联动：核心判定过了，ADV-10 即转 PASS。

> **1.3.3 / 1.3.4 的意义（不只是改名）**：`bundleId` 与 `studioHome` 改名让 HHAIStudio 与机器上已安装的 OpenFilm 在「安装包标识、用户数据目录、Studio home、端口」四个维度彻底隔离，不会互相抢锁、抢端口、抢项目库。这两条是阶段1 品牌替换里**风险最高**的部分，本清单已单独固化检查项。

### 1.4 替换 Logo（`packages/openfilm/studio/ui/src/components/BrandLogo.tsx`）

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.4.1 | 文件存在 | `Test-Path` | 存在 | ✅ PASS |
| 1.4.2 | 导出 `BrandLogo` 组件 | 正则 | `export function BrandLogo` | ✅ PASS |
| 1.4.3 | `aria-label` 为 HHAIStudio | 正则 | `aria-label="HHAIStudio"` | ✅ PASS |
| 1.4.4 | Logo 形态可解析（**H 形启发式**） | 内联 SVG：统计 `<rect>` / `<path>` / 解析 `viewBox`（JSX 写法 `viewBox={VIEWBOX}` 需回查 `const VIEWBOX`）；PNG 资源：读 `alt` + **按像素判 H 形**（前景占比 / 竖笔画列簇 / 横杠连通） | SVG：`rect` ≥ 2、`path` ≥ 1、`viewBox` 非空；PNG：前景像素构成左右竖笔画 + 中部横向连通带 | ✅ PASS（**PNG 512×512，前景占比 0.0924，竖笔画列簇 2 个，横杠连通=True**）⚠️ **R1 已改为波形标，本条判据语义已不对应品牌形态**，图标一致性的权威判定见 **1.9** |
| 1.4.5 | 不含旧品牌标识 | 全文大小写不敏感匹配 `openfilm` | 0 命中 | ✅ PASS |
| 1.4.6 | **聊天端** Logo 已换（`apps\desktop\chat\src\components\BrandLogo.tsx`） | 独立组件单独校验：读 `aria-label` 或 `alt`、统计 `<rect>`/`<path>`、解析 `viewBox`；PNG 资源按像素判据 | `aria-label`/`alt` = `HHAIStudio`、无旧品牌可访问名、形态可解析 | ✅ PASS（**alt="HHAIStudio"；PNG 512×512，前景占比 0.0924，竖笔画列簇 2 个，横杠连通=True**）⚠️ 同 1.4.4，权威图标判定见 **1.9** |

> **1.4.6 为什么单列**：聊天端 `BrandLogo.tsx` 与 Studio UI 那一份是**两个独立组件**，1.4.1~1.4.5 只覆盖了 `packages/openfilm/studio/ui/src/components/BrandLogo.tsx`，聊天端此前不在验收范围内（对应风险项 ADV-07，现已单独立为核心检查）。
> **⚠️ 1.4 与 1.9 的关系（2026-11-17 补）**：R1 图标（黑底白波形）替换旧「胶片 H 标」后，1.4.4 / 1.4.6 的**像素级 H 形判据已不对应当前品牌形态**（实测仍 PASS，但那是启发式碰巧命中）。**图标一致性的权威判定已移交 1.9**（按 SHA256 比 R1 基准：12 个落点 + dist 重建 + icns 结构 + 旧标残留）；1.4 保留为「Logo 组件可达名 + 形态可解析」的**回归项**，不再承担「图标对不对」的职责。

### 1.5 安装依赖

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.5.1 | `node_modules` 已安装 | 递归统计 `node_modules` 下文件数（含 `.pnpm` 虚拟仓库） | > 1000 | ✅ PASS（197122 个文件） |
| 1.5.2 | `electron.exe` 存在且完整 | 定位 `node_modules/.pnpm/electron@*/node_modules/electron/dist/electron.exe` | 存在且 > 10 MB | ✅ PASS（electron@44.9.3，235.4 MB） |
| 1.5.3 | workspace 链接完整 | 遍历所有 workspace 包的 `workspace:*` 依赖，校验 `node_modules/<dep>` 存在、是指向仓库内的 Junction | 2/2 通过（`openfilm`→`packages/openfilm`、`@openfilm/shared`→`packages/shared`） | ✅ PASS |
| 1.5.4 | 外部直接依赖可解析 | 逐个校验各包 `dependencies`/`devDependencies` 在其 `node_modules` 下存在 | 46/46 存在 | ✅ PASS |
| 1.5.5 | Node 版本满足 `engines` | `node --version` vs `>=22.18` | 满足 | ✅ PASS（v25.8.0） |
| 1.5.6 | pnpm 9.15.9 可用 | `npx --yes pnpm@9.15.9 --version` | 输出 `9.15.9` | ✅ PASS |
| 1.5.7 | pnpm workspace 可解析 | `npx --yes pnpm@9.15.9 list -r --depth -1`（只读） | 退出码 0，根包显示为 `hhai-studio` | ✅ PASS |

> ⚠️ 本次自检**未执行** `pnpm install`（运维部署并行进行，避免冲突）。1.5 的判定基于**只读校验**：文件存在性、链接指向、依赖可解析性、只读 `pnpm list`。若后续重新执行 install，需重跑本脚本确认 1.5.1/1.5.3/1.5.4 仍为 PASS。

### 1.6 验证可运行（`pnpm dev:desktop` 能拉起 Electron，Studio 能打开项目）

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.6.1 | Studio 服务可达 | `GET http://127.0.0.1:<port>/api/health` | HTTP 200 且 JSON 含 `product` | ✅ PASS（HTTP 200，`product=openfilm-studio`，`version=0.3.2`，`app=true`） |
| 1.6.2 | Studio API 响应 | `GET http://127.0.0.1:<port>/api/projects` | HTTP 200（有 key）或 401（服务已起、鉴权生效） | ✅ PASS（HTTP 200，返回真实项目列表） |
| 1.6.3 | 端口与 flavor 定义一致 | 比对 `flavor.mjs` 的 `studioPort` 列表 | 端口属于已定义 flavor 端口 | ✅ PASS（4757 ∈ 4747/4777/4757/4767） |

**实测过程（2026-11-16 11:33，Chief）**

```powershell
# 1) 启动真实桌面应用
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build

# 2) 实测证据
Get-Process electron | Where-Object MainWindowTitle
#   -> Id 12728, MainWindowTitle = "HHAIStudio Dev"     # 窗口标题品牌生效
#   -> electron 进程数 8

Invoke-WebRequest http://127.0.0.1:4757/api/health
#   -> 200 {"product":"openfilm-studio","version":"0.3.2","app":true,"filmOrigin":"http://localhost:4758"}

# 3) 脚本补测（带 key）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>
#   -> 核心检查 1.1~1.6 : 通过 34 / 失败 0 / 警告 0 / 跳过 0
#   -> 结论: PASS —— 核心检查全部通过。   退出码 0
```

> ⚠️ 上面的「通过 34 / 退出码 0」是 **11:33 补测 1.6 当时**的历史输出（那时只有 1.1~1.6 共 34 项，尚无 1.7 与 1.3.11）。**当前口径见 §2**（12:32 实跑：38 PASS / 1 FAIL / 1 WARN，退出码 1）—— 1.6 自身三项仍全 PASS，FAIL 来自后加的 1.3.11。

**补充：桌面窗口标题的一手证据**。`apps/desktop/src/main.mjs` 通过 `app.setName(PRODUCT_NAME)` 与 `title: PRODUCT_NAME` 使用 `flavor.mjs` 的 `PRODUCT_NAME`，dev flavor 下 `PRODUCT_NAME = 'HHAIStudio Dev'`，与操作系统窗口管理器读到的 `MainWindowTitle = "HHAIStudio Dev"` 一致。

**端口对照（来自 `flavor.mjs`）**：release `4747` / dev `4757` / preview `4777` / bench `4767`。

**探测逻辑已用桩服务验证过**（非启动真实应用）：无 key 时 `/api/projects` 返回 401 → 判 PASS、退出码 0；带 key 返回 200 且含 `projects` → 判 PASS、退出码 0；端口未监听 → 判 FAIL、退出码 1。三条分支均按预期工作。

### 1.7 白标化完整性（用户可见文案不得再出现 OpenFilm）

> **口径来源**：**权威口径文件 = `docs\brand-scope\BRANDING-SCOPE.md`（现为 v6，14:20 更新；`docs\BRANDING-SCOPE.md` 是 v1 作废指向页，不可引用）**，v6 §1 语义层 ② —— 「用户可见的 OpenFilm 字样」一律不保留，阶段1 已白标化为 HHAIStudio。
> 用户界面里不能再看到 OpenFilm；但内部标识符（键名、provider id、包名、`/api/health` 的 `product`、localStorage key、CSS 类名、文件路径）与真实服务地址（`openfilm.dev`）保持原样。
> 本节即原 ADV-01 的升级版，由 **WARN 计数** 变为 **核心判定项**，失败即退出码 1。**ADV-01 已关闭**；Q1 已由业务方拍板为**暂缓**（见第 4 节），故不存在「待产品文档给出云服务改名口径后再动 ADV-01」这类待办。
> **⚠️ 过渡期口径提醒（v6 §2.4，⏸️ 暂缓处置）**：语义层 ② 白标化的是**界面字样**，不是后端实现 —— 界面已称「HHAIStudio 账号 / 余额 / 服务」，但注册、登录、密码找回、充值、账单与模型供给**实际仍发生在上游 `openfilm.dev`**。受影响条目共 50 处 / 10 个语言包。业务方 2026-11-16 决定「先不做自建服务和账号，以后再说」，故此项**暂缓处置**（余额充值入口保持现状可用），不计入 1.7 失败，也不是阶段1 待办。

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.7.1 | i18n 词包显示文本无 OpenFilm 残留 | 扫描 `packages/openfilm/studio/ui/src/i18n/*.ts`、`apps/desktop/chat/src/i18n/locales/*.ts`、`apps/desktop/src/i18n/*.mjs` 共 18 个词包文件，逐行做「注释剥离 + 字符串字面量定位 + 白名单匹配」 | 显示文本 0 处残留 | ✅ PASS（18 个文件，显示文本 0 处残留） |
| 1.7.2 | 用户可见白标化面无 OpenFilm 残留 | 固定 **26** 个用户可见面的清单（启动失败页、智能体花名册/错误文案、技能归属名、崩溃报告名、更新提示、OS 服务名、云账号显示名、打包元数据、宿主名、CLI 输出与手册、doctor 报告、素材库检索文案、账号连接报错、设置引导文案、agent 帮助文案、诊断包文件名、影片仓库报错、git 提交身份、Studio 启动横幅、服务 key 报错等），同法判定 | 显示文本 0 处残留 | ✅ PASS（26 个面，显示文本 0 残留，**白名单命中 5 处** —— 原为 7 处，D-03 豁免删除后降 2 处） |
| 1.7.3 | 白标化面清单内文件均存在 | 逐个 `Test-Path` | 全部存在 | ✅ PASS（清单内文件全部存在；**该项并入 1.7.2 的判定**，仅在有文件缺失时脚本才单独输出 1.7.3 行，故 1.7 实跑输出为 5 行） |
| 1.7.4 | 白标化面内的代码标识符残留 | 同 1.7.2，但只统计**不在字符串字面量里**的出现 | 仅提示，不阻塞 | ⚠️ WARN（1 处：`openfilm-agent.mjs:30 createOpenFilmAgent`，非用户可见，阶段2 处理） |
| 1.7.5 | **聊天端** i18n 词条值无 OpenFilm 残留 | 单独再扫 `apps\desktop\chat\src\i18n\locales\*.ts`，便于按语言文件定位问题 | 词条 value 0 处残留；key 名命中白名单不计失败 | ✅ PASS（6 个语言文件，词条值 0 处残留） |
| 1.7.6 | **Studio 下载入口不得泄漏上游（静态判定）** | `server.mjs` 不得出现 `openfilm.dev`、必须有 `available:false` 分支；`DesktopDialog.tsx` 的下载按钮与平台承诺文案须受 `downloadable` 门控 | 静态全部通过 | ✅ PASS（静态通过；**任何机器上都会判定**，不依赖运行中的实例） |
| 1.7.7 | **Studio 下载入口不得泄漏上游（实机请求判定）** | **自动取 key**（未传 `-StudioKey` 时从运行实例的 `run.json` / `key` 文件解析，见下方专段）→ `GET` / `POST /api/desktop` → 200 且 JSON 含 `available`；`available=false` 时响应体不得含 openfilm，`available=true` 时 url 不得指向上游 | **只有「取到 key + 200 + 响应体含上游」才 FAIL**；Studio 不可达 → SKIP；**可达但鉴权未通过（401/403）→ SKIP，不得 FAIL** | ✅ PASS（实机 `GET`/`POST` → 200 `{"available":false}`，响应体不含 openfilm）。⚠️ **两处 SKIP 分支**：① 「实例是否在跑」由 1.6 判定，不因应用未启动而误报成「品牌泄漏」；② **拿不到有效 key 时无法评估响应体 → 属探测条件不具备，不是品牌泄漏**（2026-11-17 修复，见下方专段） |

> **1.7.7 的「假 FAIL」脆弱点 —— 已修复（2026-11-17，Chief 独立复跑发现）**
>
> | 项 | 内容 |
> |---|---|
> | **症状** | 用 `-StudioPort <port>` 单独调用（**没传 `-StudioKey`**）时，1.7.7 直接判 **FAIL**。根因：Studio 在线时 `GET /api/desktop` **无 key 返回 401**，而旧实现把「状态码 ≠ 200」一律当成判定未过 → **假 FAIL**。旧实现的 SKIP 分支**只在「Studio 不可达」时触发**，401 正好落在两者之间 |
> | **危害** | 任何按 `-StudioPort` 单独调用、或在 CI / 别人机器上跑的人都可能踩到同一个坑，**看起来像产品回归**（下载入口泄漏上游），实际与品牌无关 |
> | **修复一：自动取 key（不再依赖人工传参）** | 新增 `Resolve-StudioKey`：**① 显式 `-StudioKey` 优先；② 否则读运行实例的 `run.json`，且要求 `origin` 的端口与被探测端口一致**（避免 dev / release 同时在跑时取错实例的 key）；**③ 退化**：按「端口 → flavor 的 studioHome」读同目录 `key` 文件。端口映射与 `apps\desktop\src\flavor.mjs` 对齐：release 4748 → `~\.hhai-studio`、dev 4757 → `~\.hhai-studio-dev`、preview 4777 → `~\.hhai-studio-preview`、bench 4767 → `%OPENFILM_BENCH_DIR%\home` |
> | **修复二：401 不再判 FAIL** | 1.7.7 拆出独立的**鉴权未通过（401/403）分支 → 记 SKIP**，Detail 写明「需 `-StudioKey` 或运行实例 key 文件」；**只有「取到 key + 200 + 响应体含上游地址」才判 FAIL** |
> | **职责边界不变** | **1.7.6（静态）与 1.7.7（实机）的边界完全不变** —— 静态部分仍任何机器都判、仍不依赖运行中的实例；实机部分仍只判「响应体是否泄漏上游」 |
> | **顺带增强** | 1.6.2 也用同一套自动取 key，因此不带 `-StudioKey` 时 `/api/projects` 也能拿到 **200 + 真实项目列表**（原先是 401 → PASS「服务已起且鉴权生效」，判据更弱）。**1.6 的判定语义未变**（200 → PASS；401/403 → PASS；其他状态 → FAIL） |
> | **四种调用方式的实跑自检** | ① 带 key → **PASS**（key 来源 `-StudioKey 参数`）；② **不带 key → PASS**（key 来源 `运行实例锁文件 …\.hhai-studio-dev\run.json（origin 端口 4757 与被探测端口一致）`）；③ 传**错** key（401）→ **SKIP**，退出码 0；④ **完全取不到 key**（复现原 bug 场景）→ **SKIP**，退出码 0。**不带 key 时的结果确定（PASS 或 SKIP），不再出现 FAIL** |

> **1.7.5 的白名单（词条名属口径 ③，key 不改）**：`skillsOpenfilm`、`chat.skillsOpenfilm`、`openfilmInfo`、`openfilmDisconnect`、`openfilmSwitch`、`providers.openfilm`、`openfilmModels`、`openfilmShared`。
> **1.7.5 与 1.7.1 的关系**：1.7.1 是全量词包扫描（Studio UI + 聊天端 + 桌面菜单），1.7.5 是聊天端**专项复判**，判定规则相同，作用是给桌面端开发一个「只改聊天端也能验」的窄口径，避免每次都从全量结果里挑。

**白名单规则（写在脚本 `Get-BrandOccurrences` 里，每条附保留理由）**

| 规则 | 命中什么 | 为什么可以保留 |
|---|---|---|
| W1 | token 里含**小写** `openfilm` | i18n 键名（`openfilmInfo`/`openfilmDisconnect`/`openfilmSwitch`/`skillsOpenfilm`）、provider id（`openfilm`）、包名与路径（`packages/openfilm`、`@openfilm/*`）、CSS 类名、localStorage key —— 代码层标识符，改名牵动全量 import 与词条 key，阶段2 处理 |
| W2 | `OPENFILM_*` 环境变量 | 进程间契约，改名会破坏与已安装版 / CLI 的互通 |
| W3 | `*.dev` 真实地址 | 指向既有服务的真实地址，改了链接直接失效 |
| A1（仅 `release.mjs`） | `isOurs` / `dev.openfilm.` / `openfilm.dev` | 上游构建身份与地址比对，属内部标识符；改了就判断不出「这是不是我们的包」 |
| A2（仅 `release.mjs`） | `upstream` / `--official` / `would install OpenFilm` | 构建期上游保护报错，只在跑 release 脚本时给开发者看，不是终端用户界面；引用的是上游产品真名与真实更新地址 |

> **判定为什么不能按「行」白名单**：真实的回归形态是 `skillsOpenfilm: 'OpenFilm\'s skills'` —— 键名在白名单里，但**值**是用户可见文案。所以脚本按「键名段 / 值段」拆开，只对值段里的 `OpenFilm` 判残留；这也是 1.7.1 能把 chat locales 的 5 处残留抓出来的原因。
> **注释不判残留**：注释不是用户可见文案，只单独计数提示。

**1.7.2 残留处理记录（已全部清零）**

| 位置 | 原文 | 严重级别 | 责任方 | 状态 |
|---|---|---|---|---|
| `apps/desktop/scripts/release.mjs`（11 处） | `NAME` / `author` / `copyright` / `NSMicrophoneUsageDescription` / `ProductName` / `FileDescription` / `CompanyName` / `OriginalFilename` / `InternalName` / `LegalCopyright` | **严重** | 桌面端开发 | ✅ 已白标化 |
| `apps/desktop/shell/bridge.ts:291` | `name: 'OpenFilm'`（宿主名，UI 区块标题显示） | 严重 | 桌面端开发 | ✅ 已白标化 |
| `apps/desktop/src/agent-definitions.mjs` / `openfilm-agent.mjs` / `agent-roster.mjs` / `agents.mjs` / `agent-skills.mjs` / `app-report.mjs` / `update-menu.mjs` / `studio.mjs` / `pi-config.mjs` | 智能体花名册、错误文案、技能归属名、崩溃报告名、更新提示、OS 服务名、云账号显示名 | 一般 | 桌面端开发 | ✅ 已白标化 |
| `packages/openfilm/studio/client.mjs` / `server/account.mjs` / `server/captions.mjs` / `server/get.mjs` / `server/history-store.mjs` | CLI 输出、账号连接报错、设置引导文案、agent 帮助文案、git 提交身份 | 一般 | 后端开发 | ✅ 已白标化 |
| `packages/openfilm/studio/server/diagnostics.mjs:109` | `` `OpenFilm diagnostics ${...}.zip` `` | 一般 | 后端开发 | ✅ 已白标化 |
| `packages/openfilm/studio/server/fetch-repo.mjs:257` | `` `There is no film.html in ${place}: it is not an OpenFilm film.` `` | 一般 | 后端开发 | ✅ 已白标化 |

> 其中 `release.mjs` 的打包元数据是最值得单独盯的一条：`apps/desktop/package.json` 的 `productName` 已是 HHAIStudio，但 `release.mjs` 用 resedit 覆盖了 exe 的版本资源，若不改，**装出来的仍然是 OpenFilm**，与 1.3.10 的结论直接矛盾。

### 1.8 迁移事实核对（轻量：manifest 存在 + 新库有项目）

> **口径来源**：v6 §6 T1「一次性迁移脚本」**已闭合并已执行**；本项只核对**迁移确实发生过**，**不做重量级 hash 比对**（重量级结论见 §2.1 的 D1–D6 实机复核与 §2.2 的迁移执行结果）。

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.8.1 | 数据迁移已执行 | ① `~\.hhai-studio\migration\*\manifest.jsonl` 至少 1 份；② `~\.hhai-studio\projects` 下至少 1 个项目目录（含 `film.html` 或 `.film\id`）。**该机没有 `~\.hhai-studio` 目录时记 SKIP**（无可核对对象） | manifest 存在 **且** 新库有项目 | ✅ PASS（**3 份 manifest**（最新 `2026-11-16T05-06-01-292Z\manifest.jsonl`）；新库项目 **2 个**：`未命名`、`部署验证示例`） |

> **为什么是轻量核对**：迁移的**正确性**（源未被删改、幂等、不覆盖同名）由脚本自带的单测（`migrate-library.test.mjs` 10/10）与 D1–D6 实机复核保证；门禁这一项只负责回答「**这台机器上迁移到底做了没有**」，避免每次跑门禁都做全量 hash（分钟级开销）。

---
### 1.9 图标一致性（R1 波形剪切版 · 仓库内基准）

> **口径来源**：业务方 2026-11-16 17:03 交付 **R1 图标资源包**（黑底圆角方板 #000 + 纯白 #FFF 波形，偏右斜切口切断并错位、断口上方一个白点作 AI 落点；1536 母版 LANCZOS 缩放，四角透明）。
> **基准位置**：`qa\stage1\fixtures\brand-icons\`（资源包 12 个文件原样副本 + `baseline.json` 清单）—— **门禁零外部依赖**，不依赖交付时的临时目录。
> **判定口径**：**按 SHA256 比基准**，不是「看着像」。除 1.9.6 外任一 FAIL 即退出码 1。

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.9.1 | **R1 图标基准可用（仓库内 fixtures）** | 读 `qa\stage1\fixtures\brand-icons\baseline.json`；逐个对 12 个 fixture 重算 SHA256 与清单登记值比对 | 清单可解析 **且** fixture 齐全、哈希自洽。**基准缺失 / 解析失败 / 被改动一律 FAIL，不静默跳过** | ✅ **PASS**（基准清单 + **12** 个 fixture 齐全且哈希自洽） |
| 1.9.2 | **仓库图标落点 == R1 基准（12 处）** | 对 12 个仓库落点逐个取 SHA256，与 `baseline.json` 的 `expected` 比对 | 12 处**全部相等**；任一缺失或哈希不符即 FAIL | ✅ **PASS**（**12 处**全部等于 R1 基准哈希） |
| 1.9.3 | **构建产物 dist 已按 R1 重建** | 两处 dist（`packages\openfilm\studio\ui\dist`、`apps\desktop\shell\dist`）：`brand-logo-*.png` 按**内容**匹配（文件名带内容哈希、会变，按文件名匹配等于没判）+ 各自 `favicon-16/32/48` 逐个匹配 | 8 项**全部匹配**。**这条专门抓「源改了但没重建」** | ✅ **PASS**（**8 项**全部匹配 R1 基准） |
| 1.9.4 | **icon.icns 结构有效** | 读 `build\icon.icns` / `build\icon-dev.icns`：magic 必须是 `icns`；头部 4 字节大端总长度（`[int]$b[4]*16777216 + …` **显式累乘，不用 `-shl`**）必须 == 文件实际长度 | 两个 icns 结构均有效；magic 不符或长度不自洽即 FAIL | ✅ **PASS**（**2 个** icns：magic=icns，声明长度 == 实际长度） |
| 1.9.5 | **旧「胶片 H 标」在非备份路径零残留** | 扫 5 个目录（`apps\desktop\build` / `packages\openfilm\studio\ui` / `apps\desktop\chat` / `apps\desktop\shell` / `docs`），比对 7 个旧标哈希 | 命中 **0 处**。**排除项只有两类**：目录 `apps\desktop\build\_icon-backup-r0\` 与文件 `_icon-swap-manifest.json`（它们本就该记录替换前的旧标） | ✅ **PASS**（旧标哈希命中 **0** 处） |
| 1.9.6 | **docs 矢量 logo（logo-light / logo-dark）** | 检查 `docs\logo-light.svg` / `docs\logo-dark.svg` 是否仍为旧「OpenFilm 字标」矢量 | **只能 WARN，不得 FAIL** —— 口径登记为 **R1-2 矢量版待补**（业务方出图，团队不得自行重绘），**不阻塞阶段1，也不阻塞发版** | ⚠️ **WARN**（`docs\logo-light.svg` 仍是替换前的旧字标） |

> **为什么 1.9 是核心项而 1.9.6 只是 WARN**：图标回退是**发布可见缺陷**（用户装完看到的全是旧标），必须能**红掉 CI**，不能只靠人工记得；而 docs 的矢量版**按口径明确待补且不阻塞发版**，判 FAIL 会让 CI 常红、养成忽略红灯的习惯。
> **1.9 与 1.4 的分工**：1.4.4 / 1.4.6 是**像素级 H 形启发式**（前景占比 + 竖笔画列簇 + 横杠连通），它当初服务的是内联 SVG / 早期 PNG 的「H 形标记」；**R1 换成波形后判据语义已不对应品牌形态**（实测仍 PASS，但那是启发式碰巧命中）。**图标一致性的权威判定已移交 1.9**（按哈希比基准），1.4 保留为「Logo 组件可达名 + 形态可解析」的回归项。
> **门禁绿 ≠ 产物里就是新图标**：1.9 只判**仓库侧**；**产物侧**必须重建正式包并复验 §2.4 的 **D8**（EXE 图标 / 桌面快捷方式 / 资源管理器 / 任务栏 / 窗口 / 应用内 15px 位）。两者缺一不可。

---
### 1.10 打包产物只含 zh-CN（R-LOCALE-01 中文-only 构建）

> **口径来源**：R-LOCALE-01「打包只保留中文」—— 构建开关 `HHAI_LOCALE_ONLY`（默认开）让 `i18n\index.ts` 里只走中文的分支被常量折叠，其余四个词包（en/es/ja/ko）不进模块图。
> **与 1.7 的分工**：**1.7 判「源码词包」0 品牌残留**（口径不变，源码词包一个都不删，好能关掉开关恢复多语言）；**1.10 判「产物」里只有中文**。两条各自独立，**任一条不过都是 FAIL（退出码 1）**。
> **判定对象**：真正被打进 `app.asar` 的两份界面产物 —— `packages\openfilm\studio\ui\dist`（Studio 界面）与 `apps\desktop\shell\dist`（桌面壳，内联着 Studio 编辑器与聊天）。这两份进不了包，别的语言也就进不去。

| # | 验收项 | 验证方法 | 判定标准 | 当前结论 |
|---|---|---|---|---|
| 1.10.1 | **打包产物里没有非中文词包的独有词条** | 从 `i18n\en.ts` / `es.ts` / `ja.ts` / `ko.ts` **运行时**取「≥25 字符、且不在 `zh-CN.ts` 里」的词条（按行锚定 `key: 'value'` 形状，避免跨字符串边界拼碎片），逐个在产物文本里找 | 命中 **0 处**。**产物缺失按 FAIL 处理**（与 1.9.1「基准缺失即 FAIL，不静默跳过」同口径）。判据不硬编码 —— 改了词条判据自动跟上 | ✅ **PASS**（扫 **5,718,798** 字符产物；非中文词包独有长句 **0 命中**，候选 en/es/ja/ko = **554/721/370/391**） |
| 1.10.2 | **打包产物里有 zh-CN 词条** | 从 `zh-CN.ts` 取同样的长词条，逐个在产物里找 | 至少**有一部分**出现（不要求全部：按需引用，没被任何组件用到的词条被 tree-shaking 去掉是正常且期望的） | ✅ **PASS**（zh-CN 长词条 **255 / 262** 出现在产物里） |
| 1.10.3 | **产物界面无语言切换项（语言表只剩简体中文）** | 产物里匹配界面语言表的 `name:` 字段（`{ code: 'xx', name: 'English' }` 那个 `name`），不认别的 `name:` 字段（布局名、字体名…） | `English` / `日本語` / `한국어` / `Español` **0 命中**，且 `name:"简体中文"` **在** | ✅ **PASS**（语言表只剩 `name:"简体中文"`；四个非中文语言名 0 命中） |
| 1.10.4 | **产物导出渠道走 bilibili / jianying** | 产物里匹配三元式的形状：`=== "zh-CN" ? "bilibili" : "youtube"` 与 `=== "zh-CN" ? "jianying" : "capcut"` | 两条分支**都在** | ✅ **PASS**（两条分支都在产物里） |

> ⚠️ **判据为什么不能用「裸语言名短串」**：产物里**确实**出现 `简体中文` 2 次、`日本語` 1 次、`한국어` 1 次、`Español` 1 次 —— 这些**不是词包残留**，来源是 `packages\openfilm\studio\server\film-subtitle.mjs` 的 `FILM_SUBTITLE_LANGUAGES`（**字幕目标语言**，被 `components\CaptionInspector.tsx` 与 `library\CaptionsPane.tsx` 消费）。那是**内容语言**，删了用户就无法给视频加英/日/韩字幕 —— 属功能损失，必须保留。所以 1.10.1 用「非中文词包独有的**长句**」、1.10.3 只认界面语言表的 `name:` 字段（字幕表用的是 `native:` / `english:` 字段，两者不会混）。
> ⚠️ **1.10.4 为什么不判「产物里不许出现 youtube/capcut」**：`youtube` 是**合法的平台预设名**（`lib\export-spec.ts` 的 `EXPORT_PRESETS` 里有，中文用户也能选它导出）；`capcut` 是**本机只装了 CapCut 时的合法回落**（`draftAppFor`，删了就导不出草稿）。所以判的是**三元式的形状**（zh-CN 那一支是 bilibili/jianying），而不是这两个字符串在不在 —— **不误杀 CapCut 回落**。

> **门禁绿 ≠ 装出来的包里只有中文**：1.10 判的是**`dist` 产物**。改完源码**必须重建 UI**（`pnpm --filter openfilm build:ui` 与 shell 构建）再打包，否则包里仍是旧产物。产物侧的最终核对见 `qa\locale\verify-locale-only.ps1`（对解包后的 `win-unpacked` 目录 / `app.asar` 实扫）。

### 1.11 上游外链（主机名扫描 + 渲染级拦截）与打包边界

> **口径来源**：v7「上游外链全线移除」（业务方 2026-11-17 拍板）+ Chief 2026-11-18 派单：**扫描范围从中文词扩到主机名与 URL，且不只扫源码、还要扫产物**；补**渲染级断言**；补**打包边界不漏 `.bak`**。
> **判据来源**：**界面自己的名单** —— `packages\openfilm\studio\ui\src\lib\upstream-links.ts`（`UPSTREAM_HOSTS` / `UPSTREAM_ACCOUNTS` / `safeExternalUrl`）与 `brand-links.ts`（`brandLinksOf`）。门禁**不另抄一份地址清单**，名单改了门禁自动跟上。探针：`qa\stage1\probe-upstream-links.mjs`。
> **口径③的区分**：本段只判「用户点得开的真实上游地址」。内部标识符（provider id、CLI 命令名、npm 包名、`openfilm.theme` / `openfilm.language` 等）**不含主机名**，主机名扫描天然不误伤。

| # | 验收项 | 验证方法 | 判定标准 | 当前结论（2026-11-18） |
|---|---|---|---|---|
| 1.11.1 | **界面源码里没有上游主机名** | 扫 `packages\openfilm\studio\ui\src` + `apps\desktop\chat\src`（ts/tsx/css/json），模式由名单派生：`UPSTREAM_HOSTS` 的域名、 `UPSTREAM_ACCOUNTS` 的「主机/账号」（路径**按整段比**，`openfilm-extra` 不算）+ 附加主机 `openfilng.dev`、`discord.gg` | 命中 **0 处**。唯一例外：`upstream-links.ts` 及其 `.test.ts`（那里放的是**被拦截的名单**，不是出链）。探针不可用 = **FAIL**，不静默跳过 | ✅ **PASS**（0 命中；名单 = `openfilm.dev` / `github.com/openfilm` + 附加 `openfilng.dev`、`discord.gg`） |
| 1.11.2 | **打包产物里没有上游主机名**（源码干净 ≠ 产物干净） | 扫 `packages\openfilm\studio\ui\dist` + `apps\desktop\shell\dist`（js/css/html/json） | 命中 **0 处**；产物目录缺失 = **FAIL**（与 1.10.1 同口径）。**豁免仅限「名单常量形态」**：命中必须与账号常量（`account:"openfilm"`）同文件且每文件命中数 ≤1 | ✅ **PASS**（0 命中；名单常量形态豁免 1 个文件 = `dist\assets\index-BIODTq6r.js`，形态 `const qZ=["openfilm.dev"],WZ=[{host:"github.com",account:"openfilm"}]`） |
| 1.11.3 | **渲染级断言：空配置与上游地址都不出链** | `node qa\stage1\probe-upstream-links.mjs`：**直接调用界面自己的纯函数** —— `safeExternalUrl` 对空值/上游域名/上游账号返回 `null`、对非上游主机仍可用；`brandLinksOf`（品牌外链的唯一来源）对上游地址同样作废、对自有域名仍可用；`product.json` 的 `links` 每个非空值都必须可渲染；5 个渲染点必须走 `safeExternalUrl` 或 `BRAND` | 断言**全部通过**。**空 href / 禁用按钮不算通过** —— 必须是「界面上没有这个链接」 | ❌ **FAIL**（**21 通过 / 5 失败**）—— `brandLinksOf` 未拦上游，见 **D-09** |
| 1.11.4 | **打包边界不漏 `.bak`**（旧实现 / 旧文案不得随包出厂） | `npm pack --dry-run --json --ignore-scripts`（**用 npm 自己算出的打包清单**，不是人肉扫目录；`--ignore-scripts` 避免触发 `prepare → build:ui` 重建产物，无副作用，实测 4.4 s） | 清单里 `.bak` 命中 **0 个**。拿不到清单（npm 不可用 / 解析失败）= **FAIL** | ✅ **PASS**（清单 **1,890** 个文件，`.bak` 命中 **0**；源码树现存 `.bak` **0** 个） |

> ⚠️ **1.11.2 为什么必须有**：本轮实测发现 —— `studio\ui\dist` 当时的产物是 **07:35** 构建的，而上游拦截的源码改动在 **07:59~08:50**；**旧产物里带着 `site:"openfilm.dev"`、`changelog:"https://github.com/openfilm/openfilm/releases"`、`discordZh:"https://discord.gg/…"` 三处真实外链**（`github.com/openfilm` 3 处、`discord.gg` 2 处）。**源码全绿、门禁全绿，但这些链接会随包出厂** —— 只扫源码永远发现不了。重建后转绿（`openfilm.dev` 1 处即名单常量，其余 0）。
> ⚠️ **1.11.3 为什么要「直接调用界面自己的纯函数」**：另抄一份规则会与实现漂移（上游改名单、门禁不知道）。直接 `import` 实现，既保证判据与实现同源，也保证**「配置为空 → 不画」「命中上游 → 不画」**这两条是**行为断言**而非字符串断言。


## 2. 执行汇总（最近一次实跑：2026-11-17 **13:4x**，**新增核心检查 1.10「打包产物只含 zh-CN」+ 修 ADV-15 判据**（T03/T04，前端开发 frontend-locale））

### 2.0 本次实跑（2026-11-17 13:4x，`-StudioPort 4757`，**当前口径**）

```
核心检查 1.1~1.10: 通过 54 / 失败 0 / 警告 2 / 跳过 0
附加风险检查     : 警告 6 / 通过 6
耗时             : 48.9 秒

分步骤明细：
  1.1  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.2  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.3  通过 13 / 失败 0 / 警告 0 / 跳过 0   达成
  1.4  通过 6 / 失败 0 / 警告 0 / 跳过 0   达成
  1.5  通过 7 / 失败 0 / 警告 0 / 跳过 0   达成
  1.6  通过 3 / 失败 0 / 警告 0 / 跳过 0   达成
  1.7  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)
  1.8  通过 1 / 失败 0 / 警告 0 / 跳过 0   达成
  1.9  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)
  1.10 通过 4 / 失败 0 / 警告 0 / 跳过 0   达成

WARN（2 条，均按口径不阻塞）：
  - [1.7.4] 白标化面内的代码标识符残留（口径 ③ 留阶段2）
  - [1.9.6] docs 矢量 logo（R1-2 矢量版待补，业务方出图）

结论: PASS —— 核心检查全部通过。   退出码 0
```

> **相对基线（52 项 = 50 PASS / 0 FAIL / 2 WARN）的变化**：**+3 条实测结果**（1.10 的四个子项中 1.10.2 与既有产物项合并计数）⇒ **每次实跑 55 条 = 50 PASS / 2 WARN / 3 SKIP；补测通过后 53 PASS / 2 WARN**。WARN 仍是原来那两条（1.7.4、1.9.6），**没有新增 WARN，也没有 FAIL**。
> **附加风险由 7 PASS / 5 WARN 变为 6 PASS / 6 WARN**：唯一变化是 **ADV-15 由 PASS 回到 WARN** —— 这是**判据修正**（旧判据按字面量判、T07 后字面量消失导致假通过；新判据按最终解析值判），**不是新缺陷**，详见 §3 ADV-15 专段。

### 2.0-H 历史实跑记录（2026-11-17 08:0x，正式包 EF99E4A3 实机复验，1.10 落地前）

> ⚠️ 以下代码块是 **1.10 落地前**的历史原始输出，保留作凭证；**当前项数见上方 §2.0**。

```
核心检查 1.1~1.9 : 通过 50 / 失败 0 / 警告 2 / 跳过 0
附加风险检查     : 警告 5 / 通过 7
耗时             : 17.3 秒

分步骤明细：
  1.1  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.2  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.3  通过 13 / 失败 0 / 警告 0 / 跳过 0   达成
  1.4  通过 6 / 失败 0 / 警告 0 / 跳过 0   达成
  1.5  通过 7 / 失败 0 / 警告 0 / 跳过 0   达成
  1.6  通过 3 / 失败 0 / 警告 0 / 跳过 0   达成
  1.7  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)
  1.8  通过 1 / 失败 0 / 警告 0 / 跳过 0   达成
  1.9  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)

结论: PASS —— 核心检查全部通过。   退出码 0
```

> 本轮（08:0x）与上一轮（01:22）**核心数字一致（50 PASS / 0 FAIL / 2 WARN，退出码 0）**；差异只在于本轮**显式传了 `-StudioPort 4757 -StudioKey <key>`**（上一轮未传 key，1.7.7 靠自动取 key 判定），且本轮复跑时**正式包已装在标准路径**、dev 4757 同时在跑。附加项 **ADV-16 本轮为 PASS**（安装目录 `tools\migrate\` 五件齐全、干跑退出码 0 且零写盘）。原始输出见 `qa\stage1\.gate-run-EF99E4A3.txt`。

**本轮关键检查项的实跑输出（2026-11-17 01:22，**未传 `-StudioKey`**；含新增的 1.9 图标一致性六项 + 1.7.7 自动取 key）**

```
==== 1.7 白标化完整性（用户可见文案不得出现 OpenFilm） ===============================
[PASS] 1.7.6    Studio 下载入口不得泄漏上游（静态判定）
         判定值: 静态判定通过（server.mjs 无上游回落 + 有 available:false 分支；下载按钮与平台文案受 downloadable 门控）
         证据  : 本项不依赖运行中的实例，任何机器上都会判定
[PASS] 1.7.7    Studio 下载入口不得泄漏上游（实机请求判定）
         判定值: 实机 GET /api/desktop -> 200 {"available":false}，响应体不含 openfilm；POST /api/desktop -> 200 {"available":false}；key 来源: 运行实例锁文件 C:\Users\USER\.hhai-studio-dev\run.json（origin 端口 4757 与被探测端口一致）
         证据  : http://127.0.0.1:4757/api/desktop

==== 1.9 图标一致性（R1 波形剪切版 · 仓库内基准） ===================================
[PASS] 1.9.1    R1 图标基准可用（仓库内 fixtures）
         判定值: 基准清单 + 12 个 fixture 文件齐全且哈希自洽
         证据  : 基准位置: qa\stage1\fixtures\brand-icons\（HHAIStudio R1 图标基准（波形剪切版），2026-11-16 交付）
[PASS] 1.9.2    仓库图标落点 == R1 基准（12 处）
         判定值: 12 处全部等于 R1 基准哈希
         证据  : build\icon.ico / icon.png / icon-dev.png / logo-1024.png + studio-ui 与 chat 两处 brand-logo.png + studio-ui 与 shell 各 3 个 favicon
[PASS] 1.9.3    构建产物 dist 已按 R1 重建
         判定值: 8 项全部匹配 R1 基准（studio/ui/dist 与 shell/dist 各含 brand-logo-*.png + favicon-16/32/48）
         证据  : 这条专门抓「源改了但没重建」—— 旧实现里 dist 与源不同哈希只记 ADV-06（WARN），图标回退不会被发现
[PASS] 1.9.4    icon.icns 结构有效（magic=icns 且长度自洽）
         判定值: 2 个 icns：magic=icns，声明长度 == 实际长度
         证据  : apps\desktop\build\icon.icns 与 icon-dev.icns（macOS 打包用）
[PASS] 1.9.5    旧「胶片 H 标」在非备份路径零残留
         判定值: 扫描 5 个目录，旧标哈希命中 0 处
         证据  : 排除 apps\desktop\build\_icon-backup-r0\（备份）与 _icon-swap-manifest.json（替换清单）—— 它们本就该记录旧标
[WARN] 1.9.6    docs 矢量 logo（logo-light / logo-dark）
         判定值: docs\logo-light.svg 仍是替换前的旧字标
         证据  : **只能 WARN，不得 FAIL**：docs\logo-light.svg 与 docs\logo-dark.svg 仍是旧「OpenFilm 字标」矢量，口径已登记为 **R1-2 矢量版待补**（业务方出图）。此项不阻塞阶段1，缺矢量版时也不阻塞发版

==== 附加风险检查 =======================================================
[PASS] ADV-16   G-4 安装布局含 tools\migrate\ 且干跑不写盘
         判定值: 安装目录 C:\Users\USER\AppData\Local\Programs\HHAIStudio\tools\migrate\ 五件齐全；干跑退出码 0，打印了待迁清单；C:\Users\USER\.hhai-studio 未被写盘
         证据  : 以打包 app 当 Node（ELECTRON_RUN_AS_NODE=1）运行 迁移上游数据.cmd 的入口脚本 --dry-run：打印清单、退出码 0、目标目录零写入
```

> **注（2026-11-17 01:22 更新）**：上面这段是 **2026-11-17 01:22** 那次门禁运行（**未传 `-StudioKey`**）的原始输出。**ADV-16 本轮由 WARN 转 PASS** —— 因为 `%LOCALAPPDATA%\Programs\HHAIStudio` 这次真的装上了正式包，门禁得以实机核对安装布局与干跑零写盘。**这不是口径变更，是核对条件终于具备**；在没装正式包的机器上该项仍会记 WARN（属预期，不是漏项）—— 流水线侧由核心项 1.3.12~1.3.14 兜底，终端用户侧由 §2.4 的 D7 兜底。
>
> **1.7.7 的「假 FAIL」修复已并入本次实跑**：上面 1.7.7 的判定值末尾写着「**key 来源: 运行实例锁文件 …\run.json（origin 端口 4757 与被探测端口一致）**」—— 说明这次**没传 `-StudioKey`**，脚本自己从运行实例的锁文件取到了 key 并完成了 200 实机判定。修复前，这一调用方式会因 401 直接判 **FAIL**。四种调用方式的实跑自检见 §1.7 的专段表。

> ⚠️ **一次「红」的插曲（方法论留档）**：本轮中途曾出现过一次 **退出码 1**（核心 47 PASS / **2 FAIL** / 2 WARN / 1 SKIP），FAIL 项是 **1.6.1 / 1.6.2**，证据均为「无法连接 127.0.0.1:4757」，1.7.7 因此记 **SKIP**。根因是**上一轮遗留的 dev 实例（8 个 electron 进程）在会话中途整体消失**，端口 4757 无人监听 —— **不是品牌缺陷、不是代码回归**：1.9 六个子项、ADV-16 全程 PASS。重启 dev（`node scripts/start.mjs --no-build`，8 进程、4757 LISTEN、`/api/health` 200）后复跑，**核心 50 PASS / 0 FAIL / 2 WARN、退出码 0**。→ 教训：**1.6 是运行时探测项，它红只说明「实例没在跑」**，判读时必须先看 1.6 的证据是不是「连不上」，再决定是环境问题还是回归。

| 步骤 | 通过 | 失败 | 警告 | 跳过 | 结论 |
|---|---|---|---|---|---|
| 1.1 目录结构 | 5 | 0 | 0 | 0 | ✅ 达成 |
| 1.2 包名 | 5 | 0 | 0 | 0 | ✅ 达成 |
| 1.3 窗口标题/app name | 13 | 0 | 0 | 0 | ✅ 达成（含 1.3.11 打包标识同源、**1.3.12~1.3.14 G-4 迁移入口随包投递**） |
| 1.4 Logo（Studio + 聊天端） | 6 | 0 | 0 | 0 | ✅ 达成（PNG 形态实现；**权威图标判定已移交给 1.9**） |
| 1.5 依赖安装 | 7 | 0 | 0 | 0 | ✅ 达成（只读校验） |
| 1.6 可运行 | 3 | 0 | 0 | 0 | ✅ 达成（真实 Electron 实测） |
| 1.7 白标化完整性 | 5 | 0 | 1 | 0 | ✅ 达成（1.7.4 代码标识符留阶段2；含 1.7.6 / 1.7.7 下载入口不泄漏上游） |
| 1.8 迁移事实核对 | 1 | 0 | 0 | 0 | ✅ 达成（3 份 manifest + 2 个新库项目） |
| **1.9 图标一致性（R1）** | **5** | **0** | **1** | **0** | ✅ **达成**（1.9.6 docs 矢量版待补，按口径只 WARN） |

> **1.7 为 6 行输出而非 7 行**：1.7.3「清单内文件均存在」在全部文件存在时**并入 1.7.2 的证据行**，仅在有文件缺失时脚本才单独输出 1.7.3。因此 1.7 的实跑结果为 1.7.1 / 1.7.2 / 1.7.4 / 1.7.5 / 1.7.6 / 1.7.7 六行 = 5 PASS + 1 WARN。
> **核心项总数 52**：5 + 5 + 13 + 6 + 7 + 3 + 6 + 1 + **6** = 52（本轮 **+6**：1.9.1 ~ 1.9.6）。
> **核心 WARN 现为 2 个**：**1.7.4**（`openfilm-agent.mjs:30 createOpenFilmAgent`，代码标识符，属口径 ③，阶段2 处理）与 **1.9.6**（docs 矢量 logo 仍是旧「OpenFilm 字标」→ 口径登记为 **R1-2 矢量版待补**，业务方出图，**按口径只 WARN、不得 FAIL**）。
> **附加风险现为 12 行 = 6 PASS + 6 WARN**（按 2026-11-17 13:4x 那次实跑的原始输出逐行核对）：PASS —— **ADV-05**（无残留测试目录）/ **ADV-07**（聊天端 Logo）/ **ADV-08**（`--official` 构建护栏）/ **ADV-08B**（用户可见官网外链）/ **ADV-09**（素材库隔离 T1/T2/T3）/ **ADV-10**（打包标识与上游不冲突，G1）；WARN —— ADV-02（技术标识符）、ADV-03（`product` 字段）、ADV-04（workspace 包名）、ADV-06（dist 需每次文案改动后重建）、**ADV-15**（设置界面可见上游域名 · 门禁盲区 · **有意保留**，不改 FAIL）、**ADV-16**（G-4 安装布局 —— 本机未找到已安装的正式包时记 WARN 属预期，实机补测见 §2.5 D7）。另有 **3 条文档级记录不在脚本内**：ADV-12（字体度量，环境固有）、ADV-13（flavor 端口未与上游隔离 —— 13:41 已关闭，见 §2.1）、ADV-14（源码注释滞后），均不参与退出码。
> **⚠️ ADV-15 本轮由 PASS 回到 WARN 是判据修正，不是回归**：T07 把外链收到 `lib\brand-links.ts` 后，`providers.ts` 里 `openfilm: 'openfilm.dev'` 的**字面量消失**（改成 `BRAND.site`），旧判据因此走 else 分支判 PASS（假通过），而界面显示的仍是 `openfilm.dev`。新判据按**最终解析值**判，正确返回 WARN —— 详见 §0 本轮修正条与 §3 的 ADV-15 专段。

### 2.1 正式包实机复核（2026-11-16 13:34 ~ 13:41，测试工程师）—— **首版产物，已被 §2.3 / §2.4 取代**

> 背景：桌面端开发与运维部署交付了**正式安装包**（`HHAIStudio-Setup-x64.exe`，0.3.2，299 MB，`feed: none`）。此前所有隔离结论都只在**源码树**上验证过；本轮在**真实安装包**上复核 D1~D6，这是「白标化 + 隔离」承诺是否对终端用户成立的唯一有效证据。
> 方法：不采信口头结论，全部实跑取证 —— 包内代码用**自写 asar 解析器**逐文件扫描（14602 个文件），运行态用进程/端口/文件哈希三方对账。

**一、产物核验（与运维声明逐项对账，全部一致）**

| 项 | 运维声明 | 实测 | 结论 |
|---|---|---|---|
| 路径 | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` | 一致 | ✅ |
| 大小 | 313,270,309 字节 | 313,270,309 | ✅ |
| 版本 | 0.3.2 | FileVersion=0.3.2 / ProductVersion=0.3.2 | ✅ |
| ProductName / CompanyName | — | `HHAIStudio` / `HHAIStudio` | ✅ |
| SHA256 | `384F88A5…F1171D` | `384F88A558AEE9B047C0EF5154C7CDE9EC069C5B1197D597FD28B15870F1171D` | ✅ 一致 |
| 签名 | 未签名 | `Get-AuthenticodeSignature` → `NotSigned` | ✅ 一致（风险已知悉） |
| 更新源 | 无（`feed: none`） | 安装目录与 out 目录**均无** `app-update.yml` / `latest.yml` / 任何 yml（仅 `builder-debug.yml`） | ✅ 一致 |

**二、包内代码扫描（asar 14602 文件逐行搜端口字面量）**

| 端口 | asar 内命中 | 判定 |
|---|---|---|
| **4747** | 32 处 → **逐处核对上下文后仅 1 处为真实代码**：`src/flavor.mjs:32 export const UPSTREAM_PORT = 4747`（上游基线常量，用于「不与上游同口」的判定基准，**不是兜底端口**）；其余 31 处均为 SHA256 哈希 / 文件偏移 / `2147483647`（int32 上界）/ CSS 颜色值 | ✅ **无兜底残留** |
| 4748 | 148 处 → 真实代码 4 处：`src/flavor.mjs:39 release studioPort: 4748`、`studio/client.mjs:44` 兜底探测、`studio/server/server.mjs:123` 默认端口、`studio/server/main.mjs:57` 默认端口 | ✅ **三处同步，无遗漏** |
| 4757 / 4777 / 4767 | dev / preview / bench 三个开发期 flavor | ✅ 与 flavor 定义一致 |

> ⚠️ **方法论留档**：运维「包内无 4747 残留」的结论是对的，但**用二进制字符串直接 grep 会得到 32 处命中**（哈希误报），容易被误判为「有残留」或被草率放过。本轮用**自写 asar 解析器逐文件 + 逐行 + 打印上下文**的方式定位，结论才站得住。该脚本留存于 **`qa\stage1\scan-asar-ports.mjs` / `qa\stage1\extract-asar-file.mjs`**。
> ⚠️ **2026-11-18 补记**：这两个脚本原放在 `tmp\qa-asar-*.mjs`，`tmp\` 已被清理（2026-11-18，367 文件 / 225 MB 入回收站）→ **脚本连同证据一起消失，文档引用悬空**。已按「**证据不能放在会被清掉的目录**」重新落到 `qa\stage1\` 下并自检通过（asar 14,617 文件可扫、`src/flavor.mjs` 可解出、端口仍为 4748 = 包未被重建）。**这是本项目的一条通用规则**：`tmp\` 可清，`qa\` 才留证。

**三、D1~D6 实机矩阵（安装 → 启动 → 运行 → 退出）**

| # | 检查项 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| **D1** | 正式包能安装并启动 | 安装成功、出进程 | 静默安装 exit 0（21.9 s）→ `%LOCALAPPDATA%\Programs\HHAIStudio`；启动后 **8 个 `HHAIStudio` 进程** | ✅ |
| **D1** | 窗口标题（release 而非 Dev） | `HHAIStudio` | 实测 `MainWindowTitle = "HHAIStudio"`（dev 实例是 `HHAIStudio Dev`，二者可区分） | ✅ |
| **D2** | 端口与上游不同口 | 监听 4748；4747 空置 | **4748 LISTEN（pid 13416）**；4747 无监听、连接被拒 | ✅ |
| **D2** | Studio 服务可用 | `/api/health` 200 + product | 200：`{"product":"openfilm-studio","version":"0.3.2","app":true,"home":"15e224…","filmOrigin":"http://localhost:4749"}` | ✅ |
| **D3** | 运行锁落在隔离目录 | `~\.hhai-studio\run.json` | `{"pid":13416,"origin":"http://127.0.0.1:4748","key":"c06623…"}`；`~\.hhai-studio\key`（48 字节）同时生成 | ✅ |
| **D3** | **上游目录零改动** | `~\.openfilm` 一处不变 | 启动前后逐项比对 `key` / `prefs.json` / `studio.json` / `update.json` / `logs\studio.log`：**mtime 与 SHA256 五项全部逐字节一致**（基线 `key`=B9625B24…、`prefs.json`=8082CD85… 等，启动后不变） | ✅ **未触碰上游** |
| **D3** | 素材库唯一归属 | 只有 `~\.hhai-studio\projects` | `~\.hhai-studio\projects` = 2 个项目（`未命名` / `部署验证示例`）；上游 `~\Videos\OpenFilm\Projects\未命名` 内**最新写入 13:06:53，早于本次启动 13:34** —— 属迁移脚本 T1 **只复制不删源**留下的旧数据，本次 release **未写入** | ✅ |
| **D3** | 用户数据目录隔离 | 不与上游共用 | `%APPDATA%\HHAIStudio`（13:35 新建）与 `%APPDATA%\OpenFilm`（10:51 旧）**分离** | ✅ |
| **D4** | 不查上游更新源 | 无更新源、且不发起检查 | 安装目录无 `app-update.yml` / `latest.yml`；`~\.hhai-studio\update.json` 启动前后 **mtime 不变（13:11:24 → 13:11:24）** | ✅ |
| **D5** | CLI 能连上正式包的 Studio | 连到 4748、数据目录正确 | `openfilm doctor` → `✓ Studio 0.3.2 at http://127.0.0.1:4748 (the desktop app's)`、`✓ Data ~\.hhai-studio`、`✓ Projects ~\.hhai-studio\projects`、`Nothing to fix.` | ✅ |
| **D5** | CLI 入口环境变量齐备 | 四项齐备且端口与 flavor 一致 | `studio.cmd`：`OPENFILM_HOME` / `OPENFILM_SHARED_HOME` / `OPENFILM_LIBRARY` = `%USERPROFILE%\.hhai-studio`（`\projects`）、`OPENFILM_STUDIO_PORT=4748` —— 与 release flavor 一致 | ✅ |
| **D6** | 退出后不留痕、与 dev 共存 | 锁自清理、端口释放、dev 不受影响 | 关闭后 8 进程全退；**`run.json` 被应用自清理**；4748 释放；**dev 实例 4757 仍 LISTEN（pid 36324，未受影响）** | ✅ |
| **D8** | **图标核对：安装包 EXE 图标 / 窗口图标 / 应用内展示位 = R1** | 三个展示位都必须等于 **R1「黑底白波形」** | 首版产物（19:53）内仍是旧「胶片 H 标」，**本项当时不成立**；**已由 2026-11-17 00:48 重建的 R1 图标版产物在 §2.4 复验通过**（EXE 内嵌图标 / 桌面快捷方式 / 资源管理器列表 / 任务栏 / 窗口 / 应用内 15px 展示位逐位核对均为 R1） | ✅ **见 §2.4** |

**四、本轮实机新发现（源码树验证覆盖不到、只有跑正式包才暴露）**

| # | 发现 | 性质 |
|---|---|---|
| 1 | `src/flavor.mjs` 的 `UPSTREAM_PORT = 4747` 是**唯一**残留的 4747，且它只作「不与上游同口」的基准常量，**不是兜底端口** | ✅ 非缺陷，但**必须写进记录**，否则下一个人 grep 到会误判 |
| 2 | `studio/` 源码**不打包进 `app.asar`**，而是随包进 `node_modules/openfilm/studio/`（且是 **unpacked**，`offset` 为 undefined，需从 `app.asar.unpacked` 读） | 📌 审计提示：**只扫 `app.asar` 会漏掉整个 studio 服务端**，本轮两处（`client.mjs` / `server.mjs`）因此才定位到 |
| 3 | 包内 `src/main.mjs:564` 的 `OPENFILM_HOME` 默认 = `join(app.getPath('home'), '.hhai-studio')`，`:567` 的 library 取 `process.env.OPENFILM_LIBRARY ?? IDENTITY.library`（**env 优先**） | ✅ 洞1「flavor 静默压掉 env」在包内**确已修复** |
| 4 | 包内 `studio/server/projects.mjs:46` `studioHome = process.env.OPENFILM_HOME \|\| join(homedir(), '.hhai-studio')` —— 上游回落已清 | ✅ |
| 5 | `studio/client.mjs` / `server.mjs` / `main.mjs` / `projects.mjs` 的**注释**仍写 `~/.openfilm/run.json`、`~/.openfilm/key` | 📌 与 ADV-14 同源的**文档滞后**（不影响运行），已并入 ADV-14 记录范围 |

**五、复验门禁（本轮重跑，非沿用旧结论）**

```
powershell -NoProfile -ExecutionPolicy Bypass -File .\qa\stage1\verify-stage1.ps1 -StudioPort 4757
核心检查 1.1~1.7 : 通过 39 / 失败 0 / 警告 1 / 跳过 0
附加风险检查     : 警告 5 / 通过 5
1.1 通过 5/0/0/0 | 1.2 通过 5/0/0/0 | 1.3 通过 10/0/0/0 | 1.4 通过 6/0/0/0
1.5 通过 7/0/0/0 | 1.6 通过 3/0/0/0 | 1.7 通过 3/0/1/0
结论: PASS —— 核心检查全部通过。   退出码 0     （耗时 11.7 秒）
```

**本轮关键检查项的实跑输出**

```
==== 1.3 窗口标题 / app name = HHAIStudio ==============================
[PASS] 1.3.11   打包标识与 flavor.bundleId 同源
         判定值: appId 取自 flavor（APP.bundleId）= dev.hhai.studio / dev.hhai.studio.preview，flavor bundleId = dev.hhai.studio
         证据  : 单一事实源：安装包标识直接读 flavor.mjs 的 bundleId，永远与运行期一致，不会与上游安装包冲突

==== 1.4 Logo 替换为 H 形标记 ============================================
[PASS] 1.4.6    聊天端 Logo 已换 H 形标记
         判定值: aria-label="HHAIStudio", rect x3, path x2, viewBox="8 6 84 92"
         证据  : 左右横条 + 中间竖直游标构成 H 形；无 aria-label="OpenFilm"

==== 1.7 白标化完整性（用户可见文案不得出现 OpenFilm） ===============================
[PASS] 1.7.2    用户可见白标化面无 OpenFilm 残留
         判定值: 检查 26 个用户可见面，显示文本 0 处残留
         证据  : 白名单命中 7 处；清单内文件全部存在
[WARN] 1.7.4    白标化面内的代码标识符残留
         判定值: 代码标识符 1 处（非用户可见，阶段2 处理）
         证据  : apps\desktop\src\openfilm-agent.mjs:30 [代码标识符] export function createOpenFilmAgent({ dataDir, readAccount, ...
[PASS] 1.7.5    聊天端 i18n 词条值无 OpenFilm 残留
         判定值: 扫描 6 个聊天端语言文件，词条值 0 处残留
         证据  : 白名单词条名命中 0 处（skillsOpenfilm, chat.skillsOpenfilm, openfilmInfo, openfilmDisconnect, openfilmSwitch, providers.openfilm, openfilmModels, openfilmShared）；代码标识符 0 处

==== 附加风险检查 =======================================================
[PASS] ADV-07   聊天端 Logo 已换 H 形标记
         判定值: aria-label="HHAIStudio", rect x3, path x2（H 形标记）
         证据  : 保留为回归项：核心判定见 1.4.6
[PASS] ADV-08   正式包禁用 --official（构建护栏）
         判定值: release.mjs 已内置 isOurs + assertNoUpstreamFeed
         证据  : 正式包拒绝 --official 与指向上游更新源的构建；已由 release-guard.test.mjs 实跑确认（5/5 PASS，退出码 0）
[WARN] ADV-08B  用户可见官网外链待换
         判定值: 用户可见外链命中 2 处
         证据  : 外链属口径 ③（真实地址保留），但对外露出的是另一个产品的主站；待 HHAIStudio 官网/文档域名确定后更换: packages\openfilm\studio\ui\src\components\settings\SettingsModal.tsx:42, packages\openfilm\studio\ui\src\lib\product-links.ts:5
[PASS] ADV-09   素材库隔离 T1/T2/T3
         判定值: T1 迁移脚本已就位；T2 CLI 入口已统一；T3 dev·preview 已隔离
         证据  : T2: studio.cmd / studio-dev.cmd 的 OPENFILM_LIBRARY 均指向 %USERPROFILE%\.hhai-studio\projects；T3: dev / preview flavor 的 library 均为 join(HOME, 'projects')（= ~\.hhai-studio\projects），不再回落上游目录；T1 迁移脚本: scripts\migrate-library.mjs
[PASS] ADV-10   打包标识与上游冲突（G1）
         判定值: 核心判定 1.3.11 已通过：appId 取自 flavor（APP.bundleId）= dev.hhai.studio / dev.hhai.studio.preview，flavor bundleId = dev.hhai.studio
         证据  : release.mjs 的 appId 取自 flavor.mjs 的 bundleId（单一事实源），安装包标识 / Windows 通知身份 / macOS bundle id 三者一致，不会与上游 OpenFilm 冲突
```

> **口径变化对数字的影响**：升级前 ADV-01 是「WARN 计数」，i18n 命中 85 行；白标化落地后 1.7.1 实测**显示文本 0 处残留**，i18n 10 个语言包共 105 处全部改完（保留的只有小写键名与 CLI 命令，属白名单）。
> 本表为 **2026-11-16 14:2x** 的实跑口径（**已先重启应用**再跑、Studio 在跑、带 key 探测、**退出码 0**，原始输出见 `.last-run.txt`）。相对 13:41 那次（39 PASS / 0 FAIL / 1 WARN）的变化：**新增核心检查 1.7.6 与 1.8**（均 PASS）、**删除 1.7.2 对 `bin\openfilm.mjs` 的失效豁免**（D-03 闭合后 1.7.2 自然通过）、**新增附加项 ADV-15**（记录口径 v6 §6 的 D-04 门禁盲区）。

### 2.3 新产物（随包迁移工具版）的实机复验 —— **已用新产物跑完，D1~D6 + D7 全通过**

> **状态：已用新产物实跑完毕，不是「待新产物」。** 复验时间 **2026-11-16 20:07 ~ 20:2x**，测试工程师独立执行，未采信口头结论。

**一、产物指纹（测试工程师用 `Get-FileHash` 独立核验，与首席自报一致）**

| 项 | 实测值 | 判定 |
|---|---|---|
| 路径 | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` | — |
| **大小** | **313,744,499 字节** | ⚠️ **已作废**（见下方「指纹作废说明」） |
| **修改时间** | **2026-11-16 19:53:13** | ⚠️ **已作废** |
| **SHA256** | **`980C0A0D51A7402DADDB001B12AE718A2F0992E6F89A39BA94DFC648450EB775`** | ⚠️ **已作废**（本节结论仍有效，但**产物指纹不再是最新的**） |
| 旧指纹 | ~~`384F88A5…F1171D`（313,270,309 字节）~~ | ⛔ **已作废**（19:18 那次构建失败的旧包，且已被清空） |
| 签名 | `Get-AuthenticodeSignature` → `NotSigned` | ⚠️ 风险已知悉（口径 P2，未闭环） |
| 构建 stage 的 `tools\migrate\` | 五件齐全 | ✅ 投递生效 |

> ⚠️ **指纹作废说明（2026-11-17 补）**：本节记录的是 **2026-11-16 19:53** 那版产物，**它的指纹（313,744,499 字节 / `980C0A0D…EB775`）自 2026-11-17 起一律作废**。**作废原因：R1 图标替换后必须重建安装包** —— 该包内的 EXE 图标 / 任务栏图标 / 应用内展示位仍是**旧「胶片 H 标」**，用它评估图标相关结论会得到错误答案。**本节 D1~D7 的隔离结论仍然有效**（隔离与图标无关，且已在 §2.4 用新产物重跑确认），但**任何涉及「产物指纹 / 图标 / 视觉呈现」的结论，一律以 §2.4 的新指纹与实测为准**。新指纹 = **313,598,820 字节 / `26181ABFAA9D9FC997EE6972CD1F5200B9263D9677E126EA5ED586E8FCEDF238`**（2026-11-17 00:48:41 产出）。

> **旧指纹作废说明**：本轮之前的一切产物指纹记录（13:28 那版 `384F88A5…`）**一律作废**，不再作为任何结论的依据。本节是唯一有效的产物指纹来源。

**二、测试环境隔离（不污染真实安装路径与 dev 实例）**

| 项 | 实测 | 说明 |
|---|---|---|
| 安装目标 | **`D:\qa-hhai-test\HHAIStudio`**（**独立测试目录**） | ✅ 未碰 `%LOCALAPPDATA%\Programs\HHAIStudio`（实测该路径**不存在**，真实安装路径零污染） |
| 安装退出码 | **exit 0，用时 28 秒** | ✅ |
| 安装布局 `tools\migrate\` | `迁移上游数据.cmd`(2023 B) / `迁移上游数据.md`(6929 B) / `migrate-t1.mjs`(9705 B) / `migrate-library.mjs`(10761 B) / `migrate-openfilm-data.mjs`(16606 B) | ✅ **五件齐全** |
| exe 资源 | `FileVersion=0.3.2` / `ProductVersion=0.3.2` / `ProductName=HHAIStudio` / `CompanyName=HHAIStudio` | ✅ 白标化元数据正确 |
| 4748 占用清理 | 停掉了 16:45 遗留的仓库实例（supervisor pid 33692 / worker pid 13848），4748/4749 释放 | ✅ 否则安装版会漂到随机端口，D2 就测不到「真拿到 4748」 |
| dev 实例 | 独立起在 4757（8 个 electron 进程），与安装版**并存** | ✅ D6 可验「互不影响」 |

**三、D1 ~ D6 实机矩阵（安装 → 启动 → 运行 → 退出）**

| # | 检查项 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| **D1** | 正式包能安装并启动 | 安装 exit 0、出进程 | 安装 **exit 0（28 秒）** → 独立测试目录；启动后 **8 个 `HHAIStudio` 进程** | ✅ |
| **D1** | 窗口标题（release 而非 Dev） | `HHAIStudio` | 实测 `MainWindowTitle = "HHAIStudio"`（dev 实例是 `HHAIStudio Dev`，二者可区分） | ✅ |
| **D2** | 端口与上游不同口 | 监听 4748；4747 空置 | **4748 LISTEN（pid 19760）**、4749 LISTEN；**4747 全程无监听**、HTTP 请求被拒 | ✅ |
| **D2** | 安装版真拿到 4748（未漂移） | 监听进程即安装目录下的 exe | pid 19760 的 `ExecutablePath = D:\qa-hhai-test\HHAIStudio\HHAIStudio.exe`（`--type=utility`）；`run.json` 的 `origin = http://127.0.0.1:4748` | ✅ **未漂移到随机端口** |
| **D2** | Studio 服务可用 | `/api/health` 200 + product | **HTTP 200** → `{"product":"openfilm-studio","version":"0.3.2","app":true,"filmOrigin":"http://localhost:4749"}` | ✅ |
| **D3** | 运行锁落在隔离目录 | `~\.hhai-studio\run.json` | `{"pid":19760,"origin":"http://127.0.0.1:4748","filmOrigin":"http://localhost:4749","key":"c06623…"}` | ✅ |
| **D4** | **上游目录零改动** | `~\.openfilm` 一处不变 | **全量 574 个文件**逐项比对 **mtime + size + SHA256：变化 0 / 新增 0 / 丢失 0**（含 `key` / `prefs.json` / `studio.json` / `update.json` / `logs\studio.log` 五个关键文件，指纹与基线完全一致） | ✅ **未触碰上游** |
| **D5** | 不查上游更新源 | 无更新源、且不发起检查 | 安装目录 `app-update.yml` / `latest.yml` 命中 **0**；`product.json` 的 `desktop.updates` = **空串**；`~\.hhai-studio\update.json` 的 **mtime + size 与基线完全一致（`639304026843649983|45`）→ 未被改写** | ✅ |
| **D5** | 品牌泄漏复查 | `/api/desktop` 不得指向上游 | `GET /api/desktop`（带 key）→ 200 `{"available":false}`，**响应体不含 openfilm** | ✅ |
| **D6** | 退出后不留痕、与 dev 共存 | 锁自清理、端口释放、dev 不受影响 | 向主窗口发 `WM_CLOSE` 后：**8 个进程全退**、**4748 / 4749 释放**、**`run.json` 被应用自清理**、**dev 4757 仍 LISTEN（pid 8492，8 个 electron 进程，不受影响）** | ✅ |
| — | 素材库唯一归属 | 只有 `~\.hhai-studio\projects` | 2 个项目（`未命名` / `部署验证示例`）；`%APPDATA%\HHAIStudio`（20:10 新建）与 `%APPDATA%\OpenFilm`（16:22 旧）**分离** | ✅ |

**四、D7（新增项）实机结论 —— **通过** ✅**

| 检查点 | 期望 | 实测 | 结论 |
|---|---|---|---|
| 安装布局有 `tools\migrate\` | 五个文件 | **五件齐全**（见上表） | ✅ |
| 以打包 app 当 Node 运行 | `ELECTRON_RUN_AS_NODE=1` + `HHAIStudio.exe` | `runAsNode` fuse 有效：`HHAIStudio.exe migrate-t1.mjs --dry-run` **退出码 0，用时 0.7 秒** | ✅ |
| `--dry-run` 打印待迁清单 | 打印【预演：待迁清单】 | 打印完整清单：**【settings】1 个 ·【projects】13 个文件（214.14 MB）· 合计：待复制 0 · 已有跳过 11 · 冲突 3**，并打印「这是预演：没有写入任何文件」 | ✅ |
| **零写盘** | `~\.hhai-studio` 前后完全不变 | **843 个文件**逐项比对 **路径 + mtime + size + SHA256：变化 0 / 新增 0 / 丢失 0** | ✅ **零写盘** |
| 上游零改动 | `~\.openfilm` 不变 | 574 文件差异 **0** | ✅ |
| **`.cmd` 成功分支** | 打印成功提示 | 走完整 `迁移上游数据.cmd --dry-run`：**退出码 0**、输出 76 行、含「[HHAIStudio] Done. See the summary above…」 | ✅ |
| **`.cmd` 失败分支（真 bug 修复确认）** | 失败时打印退出码提示且退出码非 0 | 注入受控失败（隔离目录内的假迁移脚本，apply 阶段退出 7 / 9）：**cmd 退出码 = 7（与失败脚本一致，正确透传）**，输出含「【迁移未完成】项目库迁移 退出码 7 / 其余数据迁移 退出码 9」+「[HHAIStudio] The migration did not finish - exit code 7. The reason is printed above.」+「Nothing was deleted, and the upstream app still works.」；**且真实 home 零写入（843 文件差异 0）** | ✅ **未转义右括号导致 cmd 整块解析失败的 bug 已确认修复** |

> **D7 的两个实机细节**：
> ① **失败分支必须用「受控失败」才能测准** —— 直接跑 `--dry-run` 永远走成功分支（本次即如此，退出码 0）。本轮的做法是：在**工作区内的隔离目录**放一份 cmd 与入口脚本，配两个**只会打印并以非 0 退出的假迁移脚本**，让 apply 阶段必然失败，从而验证 cmd 的失败提示与退出码透传。**安装目录未被改动**（复测后 `tools\migrate\` 五件长度与初始一致），**真实 home 零写入**。
> ② **零写盘必须在 App 停止时测** —— 第一次比对时 App 仍在运行，`~\.hhai-studio\projects\*.film\cache\*` 出现了 265 新增 / 265 丢失，那是**运行中的 Studio 自己在写缓存**（路径含中文，被 `Get-Content` 按 GBK 读回时乱码成了「鏈懡鍚峔」之类），**不是迁移入口写的**。停止 App 后复测，**843 文件零差异**。→ 这也顺带暴露了一个**门禁脚本的取证方法问题**：比对中文路径时不能靠文件往返（编码会坏），必须**在内存里比对**。本轮的最终结论以内存比对为准。

**五、门禁复跑（新产物落地后）**

```
核心检查 1.1~1.8 : 通过 45 / 失败 0 / 警告 1 / 跳过 0
附加风险检查     : 警告 6 / 通过 6
耗时             : 12.2 秒
  1.1  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.2  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.3  通过 13 / 失败 0 / 警告 0 / 跳过 0   达成
  1.4  通过 6 / 失败 0 / 警告 0 / 跳过 0   达成
  1.5  通过 7 / 失败 0 / 警告 0 / 跳过 0   达成
  1.6  通过 3 / 失败 0 / 警告 0 / 跳过 0   达成
  1.7  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)
  1.8  通过 1 / 失败 0 / 警告 0 / 跳过 0   达成
结论: PASS —— 核心检查全部通过。   退出码 0
```

> 复跑前状态：dev 4757 LISTEN（带 key）、**4748 无监听**（安装版已退出）、安装版进程 0。→ **新产物落地没有影响既有判定**，核心项与上一轮（19:2x）完全一致。

**六、§2.3 原「构建失败」记录的历史留存（19:18 那次，已被后续成功构建取代）**

> 以下为 19:2x 的过程记录，**保留以说明新产物是怎么来的**，但**结论已被本节的成功构建与实机复验取代**。

| 项 | 实测结果 |
|---|---|
| 失败位置 | `apps\desktop\scripts\release.mjs:162` → `fetchFfmpeg(join(runtime,'ffmpeg'), { platform, arch, license: true })` |
| 报错 | `TypeError: fetch failed` ← `ConnectTimeoutError: github.com:443, timeout: 10000ms` / `UND_ERR_CONNECT_TIMEOUT` |
| 根因 | **本机到 `github.com` 不可达**（win32-x64 走 Gyan 分支：`https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip`，114,768,076 字节；GPL 许可走 `raw.githubusercontent.com`） |
| 解法（**已实测有效**） | `ffmpeg-runtime.mjs:30` 内置镜像开关 **`OPENFILM_DOWNLOAD_MIRROR`**。本机实测 `gh-proxy.com` / `ghproxy.net` / `ghfast.top` **均 200 且 sha256 与 `ffmpeg-runtime.mjs:53` 的固定校验和完全一致**（`60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba`，已完整下载核对）；`ghproxy.cn` HEAD 返回 405 不可用 |
| 建议构建命令 | `$env:OPENFILM_DOWNLOAD_MIRROR='https://gh-proxy.com'`（或 `ghproxy.net` / `ghfast.top`）<br>`$env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"`（本机 `chromium_headless_shell-1228` 与 playwright-core 1.61.1 要求的 rev 1228 **匹配**）<br>然后重跑 `node apps/desktop/scripts/release.mjs --platform=win` |
| ⚠️ 校验不放宽 | 镜像**只换取件途径**：`ffmpeg-runtime.mjs:116` 仍核对 sha256，不匹配则**丢弃不落盘** —— 不引入供应链风险 |
| 后续 | 桌面端开发已用镜像完成重建，产物 **19:53:13** 产出（指纹见本节第一表），**D1~D7 复验全通过** |

**七、D7 为什么值得单列**：它是 **G-4「迁移入口可达性」的最后一环**。1.3.12~1.3.14 判的是「发布流水线把入口送到位」，D7 判的是「**用户装完，双击那个 cmd，真能跑起来，且不会误写数据**」。两者是不同层次、不同责任方（前者桌面端开发，后者运维 + 测试），缺一不可。
> **D7 的安全边界**：`--dry-run` 必须**零写入**。复验时先对 `~\.hhai-studio` 做全量快照（路径 + mtime + size + SHA256），跑完再比对 —— 若有任何差异即判 FAIL，因为「一个本该只读的入口改了用户数据」是比「入口缺失」更严重的问题。**本轮实测：843 文件零差异 ✅**
> **D7 的入口脚本行为**（源码 `apps\desktop\migrate\migrate-t1.mjs`）：`--dry-run` 走 `DRY_ONLY` 分支（`:35` / `:165`），只跑两个迁移脚本的 `--dry-run` 预演并打印【预演：待迁清单】，**在执行分支之前就 `process.exit(0)`**；本轮实机行为与源码一致 ✅

### 2.4 R1 图标版产物（2026-11-17 00:48）的实机复验 —— **D1~D8 全通过** ⛔ **本节结论已作废（指纹被重建），仅作历史留存**

> ⛔ **作废声明（2026-11-17 08:0x）**：本节对应的是 **313,598,820 字节 / `26181ABF…DF238`（00:48:41）** 那个包。**该包在 2026-11-17 05:06 被重建**（加入 G-2 旧版清理接线 `apps\desktop\scripts\installer.nsh`），指纹随之改变 → **本节结论只对该包本身成立，对当前有效包 EF99E4A3 不成立、不继承**。作废原因不是「复验发现问题」，而是「**包被重建了，产物不再是同一个东西**」。
> ✅ **替代结论见 §2.5（EF99E4A3）**：D1~D8、G-2 专项、阶段1 门禁均已在**当前有效包**上重新实跑并全部通过。本节下方内容保留，仅为留档（其中的**方法论**仍然有效，予以保留）。
> **状态：已用新产物实跑完毕，不是「待新产物」。** 复验时间 **2026-11-17 00:47 ~ 01:0x**，测试工程师独立执行，未采信口头结论。
> **为什么必须重跑**：R1 图标（黑底白波形）替换了旧的「胶片 H 标」，**旧产物里的图标就是旧的** —— 隔离类结论（D1~D6）不受影响，但**图标类结论必须在新产物上取**。故本节对 00:48 重建的产物把 D1~D8 整条重跑了一遍，而不是只补一个图标项。

**一、产物指纹（测试工程师用 `Get-FileHash` 独立核验）**

| 项 | 实测值 | 判定 |
|---|---|---|
| 路径 | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` | — |
| **大小** | **313,598,820 字节** | ✅ |
| **修改时间** | **2026-11-17 00:48:41** | ✅ |
| **SHA256** | **`26181ABFAA9D9FC997EE6972CD1F5200B9263D9677E126EA5ED586E8FCEDF238`** | ✅ |
| 解包主程序 | `win-unpacked\HHAIStudio.exe` = 246,822,912 B / `22C809AE5AA39B8FCA4E31B6828BD4E419BF43045B083178D183777827A35E8F` | ✅ |
| 版本资源 | `FileVersion=0.3.2` / `ProductVersion=0.3.2` / `ProductName=HHAIStudio` / `CompanyName=HHAIStudio` | ✅ 白标化元数据正确 |
| 签名 | `Get-AuthenticodeSignature` → `NotSigned` | ⚠️ 风险已知悉（口径 P2，未闭环） |
| 上一版指纹 | ~~313,744,499 字节 / `980C0A0D…EB775`（19:53:13）~~ | ⛔ **已作废**（图标替换后未重建，见 §2.3 的作废说明） |

**二、安装（静默 → 用户标准安装路径）**

| 项 | 实测 | 说明 |
|---|---|---|
| 安装目标 | **`C:\Users\USER\AppData\Local\Programs\HHAIStudio`** | ✅ 用户标准路径（此前本机**没有**已安装的正式包） |
| 安装退出码 / 用时 | **exit 0 / 18.2 秒** | ✅ |
| ⚠️ 安装器行为（方法论留档） | 首次 `/S` 时 NSIS **沿用了注册表里记忆的旧安装目录** `D:\qa-hhai-test\HHAIStudio`（19:53 那次测试安装留下的），**并没有装到标准路径** | ⚠️ **静默安装必须显式带 `/D=<目标路径>`**（NSIS 的 `/D` 必须是最后一个参数、且不加引号），否则「到底装没装到目标路径」会**静默错位**。本轮处置：先卸载旧测试副本，再以 `/D=` 重装到标准路径 |
| 安装布局 `tools\migrate\` | `迁移上游数据.cmd`(2023 B) / `迁移上游数据.md`(6929 B) / `migrate-t1.mjs`(9705 B) / `migrate-library.mjs`(10761 B) / `migrate-openfilm-data.mjs`(16606 B) | ✅ **五件齐全** |
| 安装目录内图标资源 | `uninstallerIcon.ico` = **40047 B / `E1AC6F8E…C862B`** | ✅ **与 R1 基准 `HHAIStudio.ico` 哈希完全一致** |
| 快捷方式 | 开始菜单 `HHAIStudio.lnk` + 桌面 `HHAIStudio.lnk`（`IconLocation` = 安装目录 exe,0） | ✅ |

**三、D1 ~ D7 实机矩阵（安装 → 启动 → 运行 → 退出）**

| # | 检查项 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| **D1** | 正式包能安装并启动 | 安装 exit 0、出进程 | 安装 **exit 0（18.2 秒）** → 标准路径；启动后 **8 个 `HHAIStudio` 进程**（路径均为安装目录下的 `HHAIStudio.exe`） | ✅ |
| **D1** | 窗口标题（release 而非 Dev） | `HHAIStudio` | 实测 `MainWindowTitle = "HHAIStudio"`（dev 实例是 `HHAIStudio Dev`，二者可区分） | ✅ |
| **D2** | 端口与上游不同口 | 监听 4748；4747 空置 | **4748 LISTEN（pid 22112，exe 路径 = 标准安装目录）**、4749 LISTEN；**4747 LISTEN 数 = 0、TCP 连接被拒** | ✅ |
| **D2** | Studio 服务可用 | `/api/health` 200 + product | **HTTP 200** → `{"product":"openfilm-studio","version":"0.3.2","app":true,"filmOrigin":"http://localhost:4749"}` | ✅ |
| **D3** | 运行锁落在隔离目录 | `~\.hhai-studio\run.json` | `{"pid":22112,"origin":"http://127.0.0.1:4748","filmOrigin":"http://localhost:4749","key":"c06623…"}` | ✅ |
| **D4** | **上游目录零改动** | `~\.openfilm` 一处不变 | **574 个文件**逐项扫描：**启动后（00:52 起）被写过的上游文件 = 0**；`key`(mtime 11-15 14:04) / `prefs.json`(11-15 14:27) / `studio.json`(11-16 16:19) / `update.json`(11-16 16:17) 指纹与基线一致（`key`=B9625B24…、`prefs.json`=8082CD85…） | ✅ **未触碰上游** |
| **D5** | 不查上游更新源 | 无更新源、且不发起检查 | 安装目录 **yml 文件 = 0**；`~\.hhai-studio\update.json` mtime=**11-16 13:11:24**、size=45（与 §2.3 基线完全一致 → 未被改写） | ✅ |
| **D5** | 品牌泄漏复查 | `/api/desktop` 不得指向上游 | `GET /api/desktop`（带 key）→ 200 `{"available":false}`，**响应体不含 openfilm** | ✅ |
| **D6** | 退出后不留痕、与 dev 共存 | 锁自清理、端口释放、dev 不受影响 | 向主窗口发 `WM_CLOSE` 后：**8 个进程全退**、**4748 / 4749 释放**、**`run.json` 被应用自清理**、**dev 4757 仍 LISTEN（pid 20928，未受影响）** | ✅ |
| **D7** | 安装布局含 `tools\migrate\` 且干跑不写盘 | 五件齐全 + `--dry-run` 零写盘 | 五件齐全（见上表）；**门禁 ADV-16 本轮实跑通过** —— 以打包 app 当 Node（`ELECTRON_RUN_AS_NODE=1`）跑 `--dry-run`：**退出码 0**、**打印待迁清单**、`~\.hhai-studio` **未被写盘** | ✅ |

**四、D8「图标核对」实机结论 —— **通过** ✅**

| 展示位 | 核对方法 | 实测 | 结论 |
|---|---|---|---|
| **安装包 EXE 内嵌图标** | `Icon.ExtractAssociatedIcon` 从 `win-unpacked\HHAIStudio.exe` 抽出 32×32，与 R1 基准 `HHAIStudio_icon_32.png` **逐像素比对**（RGBA 四通道绝对差之和 / 1020） | **平均绝对差 = 0.24 / 1020**，最大差 13（抗锯齿级别） | ✅ **同一 artwork** |
| **安装目录图标资源** | 直接对 `uninstallerIcon.ico` 取 SHA256 | **40047 B / `E1AC6F8EF7E4CC5A9685E22862C1F424A0FE09F73A451B40D7F71E1A985C862B`** = R1 基准 `HHAIStudio.ico` | ✅ **哈希完全一致** |
| **桌面快捷方式图标** | `SHGetFileInfo` 解析 `.lnk` 的实际图标（32×32），与 R1 基准逐像素比对 | **平均绝对差 = 1.11 / 1020** | ✅ |
| **资源管理器列表图标** | 资源管理器打开安装目录实拍，`HHAIStudio.exe` 行图标 **12× 最近邻放大** | 黑底白波形 + 斜切口，与 R1 一致（取证图 `evidence-explorer-exeicon-12x.png`） | ✅ |
| **任务栏图标** | 桌面实拍后裁剪任务栏 **6× 放大** | 两个 HHAIStudio 任务栏按钮（dev + 已安装版）均为**黑底白波形**（取证图 `evidence-taskbar-r1-zoom.png`） | ✅ |
| **窗口图标** | 由 `main.mjs` 的窗口 `icon:` 设定 → 任务栏 / Alt-Tab / 标题栏同源 | 与任务栏一致 | ✅ |
| **应用内 15px 展示位** | 应用窗口实拍 → 裁切 AppMenu 的 `<BrandLogo size={15} />` 位置 → **8× 最近邻放大** | 黑底白波形、斜切口可辨（取证图 `evidence-inapp-15px-8x.png`）；**同源资源** `dist\assets\brand-logo-BpJz3Ozj.png` 与 R1 基准 **SHA256 完全一致**（`1A5FBB4D…F116C`） | ✅ |
| **安装包内 dist 的 favicon** | 对安装目录 `resources\app.asar.unpacked\...\ui\dist\` 内 3 个 favicon 取哈希 | `favicon-16`=`F604A3F4…` / `favicon-32`=`D6A72A6D…` / `favicon-48`=`C882C738…` = R1 基准 | ✅ |

> **D8 的已知限制（必须随结论一起记）**：R1 的**波形垂直仅占板高约 36%**，因此 **≤32px 时明显偏细**（15px 位实测白波形前景仅 **11/225 像素 ≈ 4.9%**，深色 UI 上对比度偏低），48px 以下斜切口的语义会丢失。口径已登记需另出「垂直占比 60%」的小尺寸版，**由业务方出图，团队不得自行重绘**。详见 §3 的 ADV-17。

**五、门禁复跑（新产物安装后）**

```
核心检查 1.1~1.9 : 通过 50 / 失败 0 / 警告 2 / 跳过 0
附加风险检查     : 警告 5 / 通过 7
耗时             : 13.9 秒
  1.1  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.2  通过 5 / 失败 0 / 警告 0 / 跳过 0   达成
  1.3  通过 13 / 失败 0 / 警告 0 / 跳过 0   达成
  1.4  通过 6 / 失败 0 / 警告 0 / 跳过 0   达成
  1.5  通过 7 / 失败 0 / 警告 0 / 跳过 0   达成
  1.6  通过 3 / 失败 0 / 警告 0 / 跳过 0   达成
  1.7  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)
  1.8  通过 1 / 失败 0 / 警告 0 / 跳过 0   达成
  1.9  通过 5 / 失败 0 / 警告 1 / 跳过 0   达成(有警告)
结论: PASS —— 核心检查全部通过。   退出码 0
```

> 复跑时状态：dev 4757 LISTEN（带 key）、安装版已装在标准路径并跑完 D1~D7。**ADV-16 本轮由 WARN 转 PASS**（首次真有「已安装的正式包」可核对）—— 见 §2 的注。

### 2.5 正式包 **EF99E4A3** 的实机复验（2026-11-17 07:30 ~ 08:0x，测试工程师）—— **D1~D8 + G-2 + 阶段1 门禁 全部通过** ✅

> **状态：已在当前唯一有效产物上实跑完毕，不是「待新产物」。** 复验时间 **2026-11-17 07:30 ~ 08:0x**，测试工程师独立执行，逐项实跑、不采信口头结论。
> **为什么必须整条重跑（而不是只补 G-2）**：该包相对上一版（`26181ABF`）有两处变化 —— ① 品牌图标 R1「波形剪切版」；② **G-2 旧版清理接线**（`apps\desktop\scripts\installer.nsh` → `release.mjs` 的 `nsis.include` → `customInit` 钩子，**在写任何新文件之前执行**）。G-2 改的是**安装阶段的时序**，会改变「装完之后机器上是什么状态」，因此 D1~D6 与 D7 必须**整条**在同一包上重跑，不能只补 G-2 一项。
> **完整原始输出**：`qa\stage1\.last-run-EF99E4A3.txt`（58 KB / UTF-8 无 BOM / 纯 LF，含逐项判定表 + 指纹复核 + 各段原始输出全文）。

**一、产物指纹（收尾时现跑复核，本轮全程未触碰目标包）**

| 项 | 实测值 | 判定 |
|---|---|---|
| 路径 | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` | — |
| **大小** | **313,600,554 字节** | ✅ |
| **修改时间** | **2026-11-17 05:06:00** | ✅ |
| **SHA256** | **`EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`** | ✅ |
| 不可变副本 | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（313,600,554 B / 05:06:00 / **同哈希**） | ✅ 复核未变 |
| 版本资源 | `FileVersion=0.3.2` / `ProductVersion=0.3.2` / `ProductName=HHAIStudio` / `CompanyName=HHAIStudio` | ✅ 白标化元数据正确 |
| 签名 | `Get-AuthenticodeSignature` → `NotSigned` | ⚠️ 风险已知悉（口径 P2，未闭环） |
| 前版指纹 | ~~313,598,820 字节 / `26181ABF…DF238`（00:48:41）~~ | ⛔ **已作废**（05:06 重建；见 §2.4 作废声明） |

**二、安装（静默 → 用户标准安装路径）**

| 项 | 实测 | 说明 |
|---|---|---|
| 安装目标 | **`C:\Users\USER\AppData\Local\Programs\HHAIStudio`** | ✅ 用户标准路径（动手前该目录**不存在**） |
| 安装退出码 / 用时 | **exit 0 / 25.1 秒**（`/S` + **显式** `/D=`） | ✅ ⚠️ `/D=` 必须显式给，否则 NSIS 会沿用注册表里记忆的旧目录 |
| 安装目录内容 | **2752 个文件** | ✅ |
| `tools\migrate\` | `迁移上游数据.cmd`(2023 B) / `迁移上游数据.md`(6929 B) / `migrate-t1.mjs`(9705 B) / `migrate-library.mjs`(10761 B) / `migrate-openfilm-data.mjs`(16606 B) | ✅ **五件齐全** |
| 快捷方式 | 开始菜单 `HHAIStudio.lnk`（**仅 1 条**） | ✅ |
| 注册表 | HKCU 新增 `3a001937-0365-5e5f-b76f-9e0bda403bae` = `HHAIStudio 0.3.2` / `Uninstall HHAIStudio.exe /currentuser` | ✅ |
| 安装器 G-2 预安装日志 | `G2: the new version has no uninstall entry yet (a first install)` / `G2: no old OpenFilm install on this machine; nothing to remove` | ✅ 符合预期（本机上游在 HKLM，G-2 按设计只扫 HKCU） |

**三、D1 ~ D6 实机矩阵（安装 → 启动 → 运行 → 退出）**

| # | 检查项 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| **D1** | 正式包能安装并启动 | 安装 exit 0、出进程 | 安装 **exit 0（25.1 秒）** → 标准路径；启动后 **4 个 `HHAIStudio` 进程**，**全部来自标准安装目录** | ✅ |
| **D1** | 窗口标题（release 而非 Dev） | `HHAIStudio` | 实测 `MainWindowTitle = "HHAIStudio"`（dev 实例是 `HHAIStudio Dev`，二者可区分） | ✅ |
| **D2** | 端口与上游不同口 | 监听 4748；4747 空置 | **4748 LISTEN（pid 20256）、4749 LISTEN（pid 20256）**；**4747 LISTEN 数 = 0、TCP 连接被拒** | ✅ |
| **D2** | Studio 服务可用 | `/api/health` 200 | **HTTP 200** → `{"product":"openfilm-studio","version":"0.3.2","home":"15e22404…","filmOrigin":"http://localhost:4749","app":true}` | ✅ |
| **D3** | 运行锁落在隔离目录 | `~\.hhai-studio\run.json` | `{"pid":20256,"origin":"http://127.0.0.1:4748","filmOrigin":"http://localhost:4749","key":"c0662336…"}`；**上游 `~\.openfilm\run.json` 未被创建** | ✅ |
| **D4** | **上游目录零改动** | `~\.openfilm` 一处不变 | **574 个文件**：启动后（07:55:57 起）被写过的 = **0**；与**动手前快照逐条比对差异 = 0**；`key`=`B9625B24…` / `prefs.json`=`8082CD85…` / `studio.json`=`E0056D46…` / `update.json`=`3E438B2F…` | ✅ **未触碰上游** |
| **D5** | 不查上游更新源 | 无更新源、且不发起检查 | 安装目录 **yml 文件 = 0**；`~\.hhai-studio\update.json` mtime=`2026-11-16 13:11:24`、size=45、sha256=`84D70685…` → **与动手前快照逐字节一致** | ✅ |
| **D5** | 品牌泄漏复查 | `/api/desktop` 不得指向上游 | `GET /api/desktop`（带 key）→ 200 `{"available":false}`，**响应体不含 openfilm** | ✅ |
| **D6** | 退出后不留痕、与 dev 共存 | 锁自清理、端口释放、dev 不受影响 | 向主窗口发 `WM_CLOSE` 后：**进程全退（剩余 0）**、**4748 / 4749 释放**、**`run.json` 被应用自清理**、**dev 4757 仍 LISTEN 且为同一 pid 21996**、dev 窗口仍在 | ✅ |

> **D6 的 dev 共存是本轮的关键观察**：正式包（4748）与 dev（4757）在同一台机器上同时运行、互不干扰 —— 正式包退出时 dev 的 pid 与监听状态**完全不变**，证明两者的运行锁与端口确实隔离。

**四、D7 迁移入口 —— 布局 / 干跑零写盘 / 失败分支（本次新增覆盖）**

| # | 检查项 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| **D7-1** | 安装布局五件与打包源逐字节一致 | 五件齐全 | `迁移上游数据.cmd` 2023 B `CD9EFBB0…` / `迁移上游数据.md` 6929 B `BD649206…` / `migrate-t1.mjs` 9705 B `882DA986…` / `migrate-library.mjs` 10761 B `6D8C9479…` / `migrate-openfilm-data.mjs` 16606 B `8F3CC5B5…` —— **五件全部与打包源逐字节一致** | ✅ |
| **D7-2** | `--dry-run` 零写盘 | 退出码 0 + 打印待迁清单 + 目标目录零变化 | 以打包 app 当 Node（`ELECTRON_RUN_AS_NODE=1`）跑：退出码 **0**（0.6 秒）、打印**【预演：待迁清单】**与「上游数据 / 上游项目库 / 导入到」、`合计：待复制 0 · 已有跳过 11 · 冲突 3`；**`~\.hhai-studio` 957 文件聚合指纹前后一致（`C4C56D91…`）**；上游 574 文件聚合指纹前后一致（`73361022…`）；stderr 为空 | ✅ |
| **D7-3** | **失败分支退出码透传** | 退出码 7 正确透传 + 失败提示正常 + 零写盘 | 隔离目录内放 `migrate-t1.mjs` 副本 + **两个一律 `exit 7` 的假迁移脚本**，复制 `.cmd` 并改指向假脚本，用 `< nul` 跑：退出码 **7**（0.3 秒）✅；输出含**【迁移未完成】项目库迁移 退出码 7 / 其余数据迁移 退出码 7**；`.cmd` 打印 **"The migration did not finish - exit code 7"** + **"Nothing was deleted, and the upstream app still works."**；**`~\.hhai-studio` 逐字节零写盘、隔离目标目录文件数不变（0）** | ✅ |

> **D7-3 的方法论**：失败分支不能靠「改坏真实脚本」来测 —— 那会污染真实安装目录。本轮做法是**在 `qa\stage1\.g2-d7-failtest\` 隔离目录**里复制一份 `.cmd`（只把 `APPHOME` 指向真实安装目录，其余原样）+ 一份 `migrate-t1.mjs` 副本 + 两个假迁移脚本，**真 exe 当 Node、真入口逻辑、真 `.cmd` 包装**，只把两个下游脚本换成恒定 `exit 7` 的假件。⚠️ **隔离目录里必须同时复制 `migrate-t1.mjs`**，否则报「找不到脚本」而不是 exit 7。

**五、D8「图标核对」—— 四段字节级核验，全过 ✅**（证据：`.icon-verify-EF99E4A3.txt`）

| 段 | 核对方法 | 实测 | 结论 |
|---|---|---|---|
| **应用 exe（7/7）** | 逐条解析 `win-unpacked\HHAIStudio.exe` 的 `RT_ICON` 资源，与 `build\icon.ico` 逐字节比 | **7 条 RT_ICON 全部逐字节等于 `build\icon.ico`**（40047 B / `E1AC6F8E…C862B`）；**exe 多出的图像 = 0 个** | ✅ |
| **安装器（7/7）** | 同上，解析 `HHAIStudio-Setup-x64.exe` | **7 条逐字节相同**（NSIS 另有自带图像，不参与比对） | ✅ |
| **NSIS 卸载器（7/7）** | 解包取 `uninstallerIcon.ico` + 解析卸载器 exe 的 `RT_ICON` | `uninstallerIcon.ico` = **40047 B / `E1AC6F8E…C862B`**，与 `build\icon.ico` **同哈希**；卸载器 exe 7 个 `RT_ICON` 全一致 | ✅ |
| **app.asar** | 列出 `icon` / `favicon` / `brand-logo` 路径 | **13 条路径**（brand-logo + favicon）**全为 R1**；**`.ico` 与旧图标备份路径命中 = 0 条** | ✅ |
| **整包兜底** | 扫 `win-unpacked` 下全部图像类文件 | **635 个图像类文件，旧标哈希命中 = 0** | ✅ |

> **D8 的已知限制（必须随结论一起记，本轮无变化）**：R1 的**波形垂直仅占板高约 36%**，因此 **≤32px 时明显偏细**（15px 位实测白波形前景仅 **11/225 像素 ≈ 4.9%**），48px 以下斜切口的语义会丢失。口径已登记需另出「垂直占比 60%」的小尺寸版，**由业务方出图，团队不得自行重绘**。详见 §3 的 ADV-17。

**六、G-2 旧版清理专项（假旧态 14/14 全过）**（证据：`.g2-run-EF99E4A3.txt` / `apps\desktop\.release\g2\g2-legacy-cleanup-20261117-073238.txt`）

| 项 | 实测 | 结论 |
|---|---|---|
| 假旧态三形态 | GUID 键 `67b1dd8f-25d8-58aa-a577-930beb76b02a` / appId 键 `dev.openfilm.desktop` / 其他键 `11111111-…` —— **三种形态全部被检出**，旧卸载器以 `/S --updated` 静默卸掉 | ✅ |
| W4-1 ~ W4-6 | 旧卸载项全清；注册表只剩新版自己的 `3a001937-0365-5e5f-b76f-9e0bda403bae`；开始菜单只 1 条；`%APPDATA%\OpenFilm` 与 `~\.openfilm` 差异 0；新版 4748 在听而 4747 未起；**新版自己的卸载项未被误删** | ✅ **6/6 PASS** |
| 收尾 | 4748 已释放；**机器无残留**；清理后旧数据仍与基线一致 | ✅ |

> ⚠️ **G-2 这 14 项证明的是「安装器对旧安装态的处理逻辑」，不等于真实上游机器已验。** 本机真实上游 OpenFilm 是 **HKLM 全用户安装**，而 `installer.nsh` 的 `g2RemoveLegacyInstall` **只扫 HKCU**（源码注释明确写「all users (HKLM) 那份需要管理员，不自动处理」）→ **真实上游机器的 W4 仍未闭**，需另找一台真装了上游 OpenFilm 的机器再验。

**七、阶段1 门禁复跑（正式包已装 + dev 4757 在跑时）**（证据：`.gate-run-EF99E4A3.txt`）

```
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>
```
```
核心检查 1.1~1.9 : 通过 50 / 失败 0 / 警告 2 / 跳过 0
附加风险检查     : 警告 5 / 通过 7
耗时             : 17.3 秒
结论: PASS —— 核心检查全部通过。   退出码 0
```
> ⚠️ **数字口径说明**：任务书写「核心 47 PASS / 0 FAIL / 2 WARN」，但 **1.9 落地后实际是 52 项 = 50 PASS / 0 FAIL / 2 WARN**（1.7.4 代码标识符 + 1.9.6 docs 矢量版待补）—— 本节按**实测**记录，差异原因是任务书沿用了 1.9 之前的项数口径。附加项 **ADV-16 本轮为 PASS**（安装目录五件齐全 + 干跑退出码 0 + 零写盘）。

**八、收尾核对：残留与上游零变化**（证据：`.after-EF99E4A3.txt`）

| 项 | 实测 | 结论 |
|---|---|---|
| 上游数据 `~\.openfilm` | 574 条，动手前 vs 现在**差异 0 条** | ✅ 一个字节都没动 |
| 上游程序目录 `D:\HAIStudio\OpenFilm` | 2730 条，**差异 0 条** | ✅ |
| 上游 userData `%APPDATA%\OpenFilm` | 760 条，**差异 0 条** | ✅ |
| 我们自己的家 `~\.hhai-studio` | 956 条 → 956 条，差异 8 条（4 个文件被本轮 app 写过：`cache\examples-index.json` / `projects\未命名\.film\chat\sessions.json` / `skill-catalog\index.json` / `studio.json`）—— **文件数未变、`run.json` 已自清理** | ✅ 自己的目录，正常 |
| 注册表 Uninstall | HKCU 27 → 28（**只 +正式包自己那一条**）；**HKLM 135 → 135 无增删**（上游 OpenFilm 那条完好）；WOW6432Node 195 → 195 无增删 | ✅ **G-2 假旧态零残留** |
| 端口 | 4747 / 4748 / 4749 / 4757 / 4777 / 4767 **监听项 = 0** | ✅ **4748 已释放** |
| 进程 | HHAIStudio / electron / OpenFilm **进程项 = 0** | ✅ 无残留 |
| 开始菜单 | 含 HHAIStudio/OpenFilm 的行 = **1**（`HHAIStudio.lnk`） | ✅ |
| 安装目录 | 动手前 **NOT PRESENT** → 现在 2752 个文件 | ✅ 预期（装包的结果） |

> ⚠️ **机器最终状态说明**：本轮**没有把正式包卸载掉** —— 它就装在用户标准路径 `%LOCALAPPDATA%\Programs\HHAIStudio`，这是「装完包并复验」的正常终态，也是门禁 ADV-16 能判 PASS 的前提。**「无残留」指的是运行时残留**（进程 / 端口 / 运行锁 / 临时目录 / 注册表假项），这些全部为零。若需要恢复到「未安装」状态，卸载命令为：`"%LOCALAPPDATA%\Programs\HHAIStudio\Uninstall HHAIStudio.exe" /currentuser`（上游安装包 `D:\HAIStudio\OpenFilm-Setup-x64.exe` 仍在，可随时重装）。

**九、⚠️ 本轮登记的观察（非缺陷，但值得记）**

| 编号 | 观察 | 影响 | 处置 |
|---|---|---|---|
| **OBS-G2-01** | `installer.nsh` 里「新版自己的卸载项」保护读的是**键名 `dev.hhai.studio`**，而 electron-builder 实际写入的是 `UUID.v5(appId)` = **`3a001937-0365-5e5f-b76f-9e0bda403bae`** → 该保护**永远不命中**，预安装日志恒显示「a first install」 | **行为仍安全**：旧项只按 4 个已知键 + `DisplayName` 前缀 `OpenFilm` 匹配，而新版条目的 `DisplayName` 是 `HHAIStudio`，不会被误删。**只是日志与守卫语义失真** | **记录，不自行修**（本轮只验证不改源码）。建议由开发侧把守卫键名改成按 `DisplayName` 判定「是不是 HHAIStudio 自己」，并让日志如实反映 |
| **OBS-G2-02** | 本机真实上游是 **HKLM 全用户安装**，G-2 按设计只扫 HKCU | **真实上游机器的 W4 未闭**（本轮只证明了 HKCU 假旧态的逻辑） | 需另找一台真装了上游 OpenFilm 的机器实跑 W4 |

### 2.2 数据迁移实际执行结果（2026-11-16，测试工程师实测）

> 对应口径 v6 §6 的 **T1**（一次性迁移脚本，✅ 已闭合并已执行）与 v6 §2.1 的「一次性迁移脚本（T1，已执行）」行。

| 项 | 实测结果 | 证据位置 |
|---|---|---|
| 执行方式 | `scripts\migrate-library.mjs`（`--apply --with-cache --library-cache`），**只复制不删源、幂等、不覆盖同名项目** | `scripts\migrate-library.mjs`（单测 `migrate-library.test.mjs` 10/10） |
| 执行时间 | **三次**：12:24:30 / 13:03:52 / **13:06:03（最后一次全量 apply）** | manifest 目录名即 UTC 时间戳 |
| manifest | **3 份** `manifest.jsonl`，条目数 27 / 14 / **639**；全部 `action=copy`（无 delete/move） | `C:\Users\USER\.hhai-studio\migration\<时间戳>\manifest.jsonl` |
| 迁入项目 | **2 个**：`未命名`、`部署验证示例` | `~\.hhai-studio\projects\` |
| `prefs.json` | 已迁移（`~\.openfilm\prefs.json` → `~\.hhai-studio\prefs.json`，sha256 与上游一致） | manifest `group=settings` |
| 素材库缓存 | **562 个文件**（`group=library-cache`，从 `~\.openfilm\library` 复制到 `~\.hhai-studio\library`） | manifest `group=library-cache` |
| 项目内文件 | **77 个**（`group=projects`） | manifest `group=projects` |
| **上游是否被改动** | **未删未改** —— 上游 **824 个文件** sha256 与迁移前基线**全部一致**（D1–D6 实机复核已再次确认 `~\.openfilm` 五个文件 mtime + SHA256 启动前后逐字节未变） | §2.1 D3；口径 v6 §2.1 |
| 门禁对应项 | **1.8.1 PASS**（3 份 manifest + 2 个新库项目；**轻量核对，不做重量级 hash**） | `verify-stage1.ps1` §1.8 |

> **迁移入口形态（G-4，业务判断已定）**：**随正式包附带可执行迁移入口（脚本 + 一键运行 + 中文说明）**，写进部署说明与发版说明，**不做应用内引导 UI**。落地要求：入口随包分发、用户可一键执行、附中文说明与「只复制不删源 / 幂等 / 不覆盖同名」三条安全说明。责任方：运维部署（随包分发）+ 产品文档（写说明）。**测试工程师不改动 `部署说明.md` 与源码**，仅在此登记待办。

---

### 2.6 门禁新增 1.11 与 P0-2 外链拦截的机检（2026-11-18 08:5x ~ 09:1x，测试工程师）

> 派单：Chief 2026-11-18 —— 门禁补三件事（① 扫描范围从中文词扩到主机名与 URL，且不只扫源码还要扫产物；② 补渲染级断言；③ 加「打包边界不漏 `.bak`」断言），**既有硬阻断一条都不许动**。

### 2.6.1 本次实跑结果（`qa\stage1\verify-stage1.ps1`，无 `-StudioPort`，本机无运行中的 Studio）

```
核心检查 1.1~1.11: 通过 52 / 失败 2 / 警告 2 / 跳过 3
附加风险检查     : 通过 7 / 失败 0 / 警告 5
耗时             : 42 秒
  1.1  通过 4 / 失败 1 / 警告 0 / 跳过 0   未达成   ← 1.1.5（口径冲突，见 2.6.3）
  1.2~1.5  全达成
  1.6  通过 0 / 失败 0 / 警告 0 / 跳过 2   待补测   ← 本机无运行中的 Studio 实例
  1.7  通过 4 / 失败 0 / 警告 1 / 跳过 1   待补测   ← 1.7.7 需实机请求
  1.8 ~ 1.10  全达成
  1.11 通过 3 / 失败 1 / 警告 0 / 跳过 0   未达成   ← 1.11.3（D-09，见 2.6.2）
退出码 1
```

| 新增检查 | 结论 | 实测依据 |
|---|---|---|
| 1.11.1 界面源码无上游主机名 | ✅ PASS | 扫 `studio\ui\src` + `apps\desktop\chat\src`，0 命中 |
| 1.11.2 打包产物无上游主机名 | ✅ PASS | 扫两份 `dist`，0 命中；名单常量形态豁免 1 个文件 |
| 1.11.3 渲染级断言 | ❌ **FAIL** | 21 通过 / 5 失败 —— `brandLinksOf` 未拦上游（D-09） |
| 1.11.4 打包边界不漏 `.bak` | ✅ PASS | `npm pack --dry-run --json --ignore-scripts` → 1,890 个文件，`.bak` 命中 0；源码树 `.bak` 0 个 |

### 2.6.2 缺陷单 **D-09** —— 品牌外链（配置驱动）这一条线没接上游拦截

| 项 | 内容 |
|---|---|
| 标题 | `brand-links.ts` 的 `brandLinksOf` 只做格式校验、**不拦上游** —— 配置里填了上游地址就会原样出链 |
| 严重级别 | **一般**（**当前无实际泄漏**：产品配置 `product.json` 的 `links` 段现为全空，界面不画任何品牌链接；但这是**纵深防御的缺口**，且正是 Chief 派单里「links 非空但命中上游主机 → 同样不渲染」这一条的实现缺口） |
| 责任方 | **@前端开发**（`packages/openfilm\studio\ui\src\lib\brand-links.ts`，与上游拦截同一文件目录） |
| 复现步骤 | ① `cd D:\HHAiStudio`；② `node qa\stage1\probe-upstream-links.mjs D:/HHAiStudio --json`；③ 看 `render.failures`（应为 5 条）；④ 或直接：`node -e "import('file:///D:/HHAiStudio/packages/openfilm/studio/ui/src/lib/brand-links.ts').then(m=>console.log(m.brandLinksOf({site:'openfilm.dev'}).siteUrl))"` → 打印 `https://openfilm.dev` |
| 期望结果 | `brandLinksOf({ site: 'openfilm.dev' }).siteUrl === null`；`brandLinksOf({ changelog: 'https://github.com/openfilm/openfilm/releases' }).changelogUrl === null`；`brandLinksOf({ account: 'https://openfilm.dev/account' }).accountUrl === null`；`brandLinksOf({ community: { discordZh: 'https://discord.gg/…' } }).community.discordZh === null`；**同时** `brandLinksOf({ site: 'hhai.example' }).siteUrl === 'https://hhai.example'`（自有域名不得被误伤） |
| 实际结果 | 上述 4 条上游输入**全部原样返回**：`"https://openfilm.dev"` / `"https://www.openfilm.dev"` / `"https://github.com/openfilm/openfilm/releases"` / `"https://openfilm.dev/account"` / `"https://discord.gg/dgk4MtNWFZ"`。渲染级断言 **21 通过 / 5 失败**（非上游域名与「写坏的值当没有」两条已正确） |
| 影响范围 | **配置驱动的品牌外链**这一条线：`WhatsNew.tsx`（更新日志）、`SettingsModal.tsx`（官网 / 账户 / 文档 / 社区 / 创作者渠道）都取 `BRAND.*`。一旦 `product.json` 的 `links` 被填成上游地址（或误填），界面会**直接画出一个指向上游的可点击链接** —— 与 v7「上游外链全线移除」冲突。**目录数据驱动的 5 个渲染点（SkillPage / ExamplesGallery / LocalModels / ProvidersSection）已由前端接入 `safeExternalUrl`，不受此缺陷影响** |
| 根因 | `brand-links.ts` 的 `host()` / `url()` 两个私有校验只判**格式**（主机名形状、`http(s)://` 前缀），**没有调用上游名单的 `safeExternalUrl` / `isUpstreamUrl`**。上游拦截目前只接在「目录数据驱动」的 5 个渲染点上，「产品配置驱动」的 `BRAND` 这条线漏了 |
| 建议处置 | 把 `brand-links.ts` 的 `host()` / `url()` 出口统一过一次上游名单（`safeExternalUrl`），配置里填了上游地址就当没有（返回 `null` = 界面上不画）。**拦截逻辑不用改**，只需在出口加一道 —— 这与前端已落地的 5 个渲染点是同一套规则 |
| 判定依据 | Chief 2026-11-18 派单原文：「links 非空但命中上游主机 → 同样不渲染（不是空 href、不是禁用按钮）」；口径 v7「上游外链全线移除」 |
| 门禁现状 | 1.11.3 **FAIL**（硬阻断，退出码 1）—— 修完即自动转绿，无需改门禁 |

> 📌 **QA 的边界说明**：我只出判据与复现证据，**不替前端改实现方案**。门禁里 `brandLinksOf` 的断言是按派单口径写的「命中上游即作废」，具体接法由前端决定。

### 2.6.3 口径冲突登记 —— **1.1.5「复制时排除 `.git`」与 2026-11-18 的本地 git 基线决策直接冲突**（需 @Chief 拍板）

| 项 | 内容 |
|---|---|
| 现象 | 本次实跑 **1.1.5 FAIL**：目标根目录存在 `.git`（阶段1 约定应排除）。实测 `.git` 现状 = `HEAD dac9422`、**1 个提交**、**无远端**（`git remote -v` 为空） |
| 根因 | 1.1.5 是 2026-11-16 阶段1 的约定：**复制源码时不要把上游的 `.git` 带进来**。而 2026-11-18 晚间团队决定**在本仓库建本地 git 基线**（只本地、不推远端）—— 现在根目录的 `.git` 是**我们自己的基线**，不是上游副本的残留。**判据未跟着口径更新** |
| 影响 | 门禁退出码 1，与 D-09 的 FAIL 叠在一起，**两个红项性质完全不同**（一个是真实缺口、一个是口径过期），不要混为一谈 |
| 建议改法 | 1.1.5 的语义改为「**`.git` 不得含上游历史、不得配置上游远端**」：① `.git\refs` 不得指向上游仓库；② `git remote -v` 不得出现上游地址；③ 可保留「本地提交存在」为正面证据。当前状态（1 提交、无远端）**符合**新判据 |
| **2026-11-18 复核补充** | 基线在同日**又换了一次**：旧 `4d8ad9e` → 新 **`dac9422`**（单提交、无远端、作者与时间戳沿用旧基线口径）。桌面端给出的理由是**旧基线里带着两把本机可用的 Studio key**，任何人 `git show` 就能取到 → 已 `reflog expire` + `gc --prune=now` 清除。**我实测复核**：① `git cat-file -e 4d8ad9e` → **exit 128（对象已不存在）**；② `git remote -v` → **空**；③ `git rev-list --count HEAD` → **1**；④ 当前 `HEAD` = `dac9422`。**这条恰好正面印证了上面建议的新判据** —— 「`.git` 不含上游历史、不含远端」在本机是**可机检**的，而不是一句约定 |
| QA 的处置 | 按派单「**既有硬阻断一条都不许动**」，我**没有改** 1.1.5 的判据，也**没有**把它降级 —— 请 @Chief 拍板后我再改（改判据与改门禁是两件事，我只提供证据与建议） |

### 2.6.4 负向验证 —— 证明新检查**会红**，而不是写了个永远 PASS 的检查

新增门禁最怕「看起来在管、实际抓不到」。用伪仓库根做三组对照（`qa\stage1\.negtest-upstream-links.mjs`，可复跑）：

| case | 构造 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| A | 源码脏（`WhatsNew.tsx` 里塞 `https://openfilm.dev/account`）+ 产物脏（旧式硬编码 `site`/`changelog`/`discord`） | 源码与产物**两处都被抓到** | `exit=1`、`srcHits=1`、`artHits=3` | ✅ |
| B | 源码干净 + 产物脏 | **产物被抓到、源码不误报** | `exit=1`、`srcHits=0`、`artHits=3` | ✅ |
| C | 源码与产物都干净（产物为名单常量形态） | 扫描维度 0 命中 + **名单常量形态被正确豁免**；渲染级维度如实报出 D-09 | `srcHits=0`、`artHits=0`、`artAllowed=1`、`renderFail=5` | ✅ |

> **关键设计点**：产物豁免不是「白名单文件名」，而是**「命中必须与账号常量同文件且每文件命中数 ≤1」**。旧产物那种 `site:"openfilm.dev"` + `changelog:"github.com/openfilm/…"`（不含 `account:"openfilm"`）**豁免不掉**，必然判 FAIL —— case A/B 已实证。

### 2.6.5 本轮新增/变更的文件

| 文件 | 变更 |
|---|---|
| `qa\stage1\verify-stage1.ps1` | **新增核心检查 1.11 段（4 项子检查）**；汇总行改为「核心检查 1.1~1.11」；分步骤列表加 `1.11`。**既有检查项一条未动**（1.1~1.10 与附加 12 行原样） |
| `qa\stage1\probe-upstream-links.mjs` | **新增**：主机名扫描（源码 + 产物）+ 渲染级断言的探针，`--json` 供门禁消费 |
| `qa\stage1\.negtest-upstream-links.mjs` | **新增**：负向验证（三个伪仓库根对照），证明判据会红且不误报 |
| `qa\stage1\ACCEPTANCE.md` | 新增 §1.11（清单）、§2.6（本节：实跑、D-09、口径冲突、负向验证、文件清单） |
| `qa\stage1\.last-run-20261118-1.11.txt` | 本次实跑原始输出 |

> **编码**：`.ps1` 保持 **UTF-8 with BOM**（无 BOM 时 PS 5.1 按 GBK 解析，中文字面量全乱码）；`.md` 保持 **UTF-8 无 BOM + 纯 LF**；新增的 `.mjs` 为 **UTF-8 无 BOM + LF**（Node 侧）。

### 2.7 P0-2 拆除 G-2 的独立复核 + 桌面端全量测试实跑（2026-11-18 10:0x ~ 10:3x，测试工程师）

> 背景：桌面端开发交账「OBS-G2-01 订正已修（新增 `g2FindOwnEntry`）」；但**我复核时的当前代码状态与那条交账不一致** —— `installer.nsh` 已于同日被 **P0-2 定位变更**整体重写。QA 按**当前实际状态**给结论，并把差异与归因说清楚。

#### 2.7.1 G-2 现状：能力已被**整体拆除**，不是「修好」

| 项 | 交账报告说 | **我复核到的当前状态** | 判定 |
|---|---|---|---|
| `installer.nsh` | 新增 `g2FindOwnEntry`，替换键名查找，`g2ScanForOld` 未动 | **17 行 / 1,017 B**（改前 461 行）。`g2FindOwnEntry`、`g2ScanForOld`、`g2TryLegacy`、`g2FindOldUninstaller`、`customInit`、任何 `ReadRegStr`/`EnumRegKey`/`DeleteRegKey` **全部不存在** | 报告是**拆除前**的快照 |
| 守卫用例数 | 「`installer-guard.test.mjs` **5 项**全绿」 | 实跑 **4 项 / 4 通过 / 退出码 0**。守卫由「正向要求 G-2 代码存在」改为**反向断言**（旧态识别代码不得回来 + 本产品标识必须在 + NSIS include 仍在），**5 → 4 条**（拆除 `customInit` 后那条不再适用） | **数字差异有据，不是错报** |
| G-2 定位 | 仍是发版硬阻断 | **业务方 2026-11-18 拍板**：产品定位改为「不依赖、不读取、不检测上游 OpenFilm」，**同时装着上游 OpenFilm 属已接受场景** → G-2 旧态清理**整体拆除**，原能力见远期规划 | **发版硬阻断已解除** |
| `qa\g2\verify-g2-legacy-cleanup.ps1` | — | 文件头有**明确停用声明**（含「W4 真机验收因定位变更取消，**不是漏做**」）；**正文一字未动**，纯留档 | ✅ |
| `qa\run-all.ps1` | — | §4 的 G-2 调用整段包在 `<# … #>` 内（**L331 开 / L358 闭**），实测确认**不会被执行**；头注释与 L16 清单同步 | ✅ |
| 文档登记 | — | **4 处**都有「🔴 P0-2 变更登记」：`ACCEPTANCE.md` / `docs\RELEASE-CHECKLIST.md` / `部署说明.md` / `docs\brand-scope\BRANDING-SCOPE.md`（均在 L3） | ✅ |

**结论**：P0-2 拆除**自洽且留痕完整**，QA 复核通过。

#### 2.7.2 我上轮登记的 OBS-G2-01 —— **前提消失，自动消解**

OBS-G2-01 的内容是「守卫按 `dev.hhai.studio` 查卸载项，但 electron-builder 实际写 `UUID.v5(appId)` → 守卫永不命中、日志恒显『a first install』」。**P0-2 把整套 G-2 逻辑拆了**，被指的那行代码已不存在 → **该观察项的前提消失，随 P0-2 一并关闭，不再需要修**。（对应地，我 11-17 记忆里「G-2 Windows 工程已落盘并对真实包实跑通过、14/14 全过」的结论**已过期**，以本节为准。）

#### 2.7.3 桌面端全量测试 —— **我实跑复现，0 失败**；并更正一处根因归因

| 项 | 桌面端自测记录 | **我独立实跑** | 结论 |
|---|---|---|---|
| 桌面端全量 | 495 项 / 490 通过 / 0 失败 / 5 跳过 | `node --test src\*.test.mjs scripts\*.test.mjs`（70 个测试文件）→ **470 tests / 466 pass / 0 fail / 4 skipped，退出码 0，30.5 s** | ✅ **0 失败**（计数口径不同：我按 `.test.mjs` 文件枚举，未含 `src/` 下的其他测试形态） |
| `environment.test.mjs` 的 2 条失败 | 归因「**沙箱 Security Policy 禁止 `reg.exe`（Program Blacklist）**」 | **单跑该文件：18 tests / 17 pass / 0 fail / 1 skipped，退出码 0**；全量跑**同样 0 失败**，且「registry's variables are handed on expanded…ComSpec」用例**通过**（耗时 1,618 ms，确实调到了注册表）；**`reg.exe` 在本机可用**（`C:\Windows\system32\reg.exe`，`reg query HKCU\Software` 正常返回） | ⚠️ **根因归因不成立**：本机 `reg.exe` 根本不被禁，那 2 条失败**当前复现不出来**。「与 P0-2 无关」这个结论方向可能对，但给出的原因（沙箱禁 `reg.exe`）在本机**不成立** —— 更可能是当时的**执行环境瞬态**（不同会话的沙箱策略不同）。**建议**：把归因改成「本机复现不出（当前 0 失败），当时失败疑为执行环境瞬态」，不要把「沙箱禁 reg.exe」写进结论 |

#### 2.7.4 `tmp\` 清空对**既有证据**的影响（我自查发现并已修）

| 项 | 状态 | 处置 |
|---|---|---|
| 我 11-16 留在 `tmp\` 的 asar 扫描器与报告（`tmp\qa-asar-scan.mjs` / `tmp\qa-asar-extract.mjs` / `tmp\qa-extract\stage1-report.json` 等 4 件） | **已被 `tmp\` 清空一并带走** → §2.1 的「脚本留存」引用**悬空** | ✅ **已修**：两个扫描器重建并落到 **`qa\stage1\scan-asar-ports.mjs` / `qa\stage1\extract-asar-file.mjs`**，自检通过（asar 14,617 文件可扫、`src/flavor.mjs` 可解出、端口仍 4748 = 包未被重建）；§2.1 的引用路径同步更新 |
| 我 11-18 的门禁证据（`.last-run-20261118-1.11.txt` / `.report-20261118-1.11.json`） | 在 `qa\stage1\` 下，**未受影响** | ✅ |
| `qa\stage1\.asar-out\`（我本轮自检时的临时提取目录） | **删不掉**：本会话的可恢复删除只允许工作区内路径，`D:\HHAiStudio` 在工作区外（`rm` 与 `Remove-Item` 均被安全策略拦下） | 📌 **请 @桌面端开发 清理 `tmp\` 时一并删掉该目录**（2 个文件 / ~6 KB，无害） |

> 📌 **一条通用规则（本轮学到的）**：**`tmp\` 可清，`qa\` 才留证**。凡是要进发版报告、验收清单或缺陷单的证据文件，**一律放 `qa\` 下**，不要放 `tmp\` —— 否则一次清理就会让文档引用悬空，而这正是本轮发生的事。

#### 2.7.5 `.bak` 现状与我 1.11.4 判据的一致性（复核）

全树实存 **4 个 `.bak`**，逐个核对与 1.11.4 的计数口径：

| 文件 | 所在目录 | 1.11.4 是否计入 | 理由 |
|---|---|---|---|
| `.backups\20261117-0805-migration-report\migrate-t1.mjs.bak` | `.backups*` | 否 | 备份目录（被 `.gitignore` 忽略） |
| `.backups\20261117-0805-migration-report\迁移上游数据.md.bak` | `.backups*` | 否 | 同上 |
| `apps\desktop\.release\backup-g2\release.mjs.before-g2-20261117-012402.bak` | `.release*` | 否 | 构建备份目录 |
| `apps\desktop\.release\backup-signing\release.mjs.before-sign-20261117-0731.bak` | `.release*` | 否 | 同上 |

→ 1.11.4 的证据「**源码树现存 `.bak` 0 个**」**仍准确**（4 个全在被排除的备份目录），且 `npm pack` 清单 `.bak` = **0** 的硬判据不变。**与桌面端报告的 4 个完全一致**，无矛盾。


## 3. 附加风险清单（不阻塞阶段1，不计入退出码）

> 这些项不影响 1.1~1.5 的验收结论，但需要在阶段2 立项处理，否则「品牌替换」只做了一半。
> 严重级别按：阻塞 / 严重 / 一般 / 建议。

| # | 风险项 | 实际读到的值 | 严重级别 | 责任方 | 说明 |
|---|---|---|---|---|---|
| ADV-01 | ~~用户可见文案残留旧品牌~~ | **已关闭** —— 口径已明确（产品 2026-11-16 拍板：用户可见字样一律白标化），i18n 10 个语言包 105 处 + 代码层文案已全部改完 | ~~一般~~ → **已关闭** | 产品文档 + 桌面端开发 + Chief | 口径见第 4 节；原 WARN 计数已升级为核心检查 **1.7.1 / 1.7.2 / 1.7.5**，复验显示文本 0 残留，由脚本持续把关，不再靠人肉扫 |
| ADV-07 | 聊天端 Logo 未换 H 形标记 | `apps\desktop\chat\src\components\BrandLogo.tsx` 实测已是 H 形标记、`aria-label="HHAIStudio"`、rect x3 / path x2 / viewBox `8 6 84 92` | ~~一般~~ → **已完成（PASS）** | 桌面端开发 | 2026-11-16 已落地；判定已固化为核心检查 **1.4.6**，本条保留作回归项 |
| ADV-08 | 正式包禁用 `--official`（构建护栏） | 构建保护**已内置**（`release.mjs` 的 `isOurs` + `assertNoUpstreamFeed`，拒绝 `--official` 与指向上游更新源的构建）；**已由 `apps\desktop\scripts\release-guard.test.mjs` 实跑确认：5/5 PASS、退出码 0**（含「the upstream build (--official) is refused here, and only here」） | ~~一般~~ → **已升级（PASS）** | 桌面端开发 / 运维部署 | 护栏在**代码层**生效，不依赖人工约定；本项由 WARN 升级为 PASS，依据是实跑确认而非文档声明 |
| ADV-08B | 用户可见官网外链待换 | 仍指向上游站点 2 处：`packages\openfilm\studio\ui\src\components\settings\SettingsModal.tsx:42`、`packages\openfilm\studio\ui\src\lib\product-links.ts:5` | **一般 / 建议** | 运维部署 / 前端 | 外链属口径 ③（真实地址保留），但**用户可见地指向另一个产品的主站**是品牌层面的对外露出，建议在官网/文档域名确定后再换；**不阻塞阶段1**。与 ADV-08 拆开是为了让「护栏已落地」与「外链待换」各归各的状态，不被合成一条 WARN |
| ADV-09 | **素材库隔离 T1 / T2 / T3 —— 保留现状（隔离已落地并验收）** | **T1 ✅**：`scripts\migrate-library.mjs`（+ `migrate-library.test.mjs`）把上游既有项目**复制**进 `~\.hhai-studio\projects`：**只复制不删源、幂等（重跑不动）、不覆盖同名项目（同名则另取「名字 2」）、失败不半途留残骸**；支持 `--dry-run` 预演。**已实际执行**（三次，末次 13:06 全量：639 条 manifest = 77 项目 + 562 缓存 + 1 settings；上游 824 文件 sha256 与基线全部一致，未删未改）；**T2 ✅**：`studio.cmd` / `studio-dev.cmd` / `openfilm.cmd` 的 `OPENFILM_LIBRARY` = `%USERPROFILE%\.hhai-studio\projects`；**T3 ✅**：`flavor.mjs` 三个 flavor 的 `library` 均为 `join(HOME,'projects')`，**不再回落** `~\Videos\OpenFilm\Projects` | ~~严重~~ → **保留现状（已落地并验收，非待办）** | 桌面端开发 | 口径 **v6 §3 Q4**：端口与数据目录**一律保留现状，不做进一步调整** —— **已落地且已验收的成果不是待办**。本条不再写「待用户拍板 / 待落地」。实测明细见 §2.2，门禁对应项见 §1.8。旧表述「release flavor 三项为空 → 回落上游 `.openfilm`、抢运行锁」**已不成立** |
| ADV-10 | **打包标识与上游冲突（G1）** | `apps\desktop\scripts\release.mjs` → `appId: (preview ? FLAVORS.preview : APP).bundleId`，**直接取 `flavor.mjs` 的 `bundleId`**（`APP = FLAVORS.release`）= `dev.hhai.studio` / `dev.hhai.studio.preview`，与 `main.mjs` 的 `app.setAppUserModelId(IDENTITY.bundleId)`、dev 构建的 `.app` **四处同源** | ~~阻塞~~ → **已解决（PASS）** | 运维部署 | 安装包标识 / Windows 通知身份 / macOS bundle id 三者一致，**不再与上游 OpenFilm 抢注册表键 / AUMID / CFBundleIdentifier**。核心判定 1.3.11 已转 PASS。改用**引用式**（而非两处各写一份字面量）= 单一事实源，改 flavor 不会漏改打包。升级路径（旧 appId 的检测与清理）见 `PHASE2-SERVICE-DECOUPLING.md` §13.5，属发布运维事项 |
| ADV-11 | **服务端测试断言与源码脱节（`exports.test.mjs` 漏改）** | 断言 `packages\openfilm\studio\server\exports.test.mjs:189` 期望 `exportsRoot()` 在两个 env 都未设置时等于 `join(homedir(),'Desktop')`（上游旧行为）；**实际**为 `~\.hhai-studio\exports` | ~~严重~~ → **已解决（PASS）** | 后端开发 | **只改断言、未改实现**：断言已改为 `join(homedir(), '.hhai-studio', 'exports')`（v4 §3 Q4：导出也落在 `~\.hhai-studio`）；测试工程师 **12:42 独立单跑复验 `tests 70 / pass 69 / fail 0 / skipped 1`，退出码 0**（实现 `locations.mjs` 未被改动，仍 12:21）。⚠️ 该缺陷的隐蔽处：全量套件里它 PASS（前序测试把 `OPENFILM_HOME` 设为 `~/.hhai-studio`，掩盖了第三段断言），**只有单跑才暴露** —— 详见下方缺陷单 D-01 |
| ADV-02 | 技术标识符 `openfilm-*` 未改名 | UI 源码中约 151 处（CSS 类名 `openfilm-rise`/`openfilm-pop`、localStorage key `openfilm.captionPresets`、事件名 `openfilm:prefs` 等） | 建议 | 前端 | 属内部标识符，用户不可见。改名面广、易引入回归，**按口径阶段1 不动**，阶段2 单独立项统一处理 |
| ADV-03 | Studio `/api/health` 的 `product` 字段仍为 `openfilm-studio` | `server.mjs:214` → `product: 'openfilm-studio'` | **一般** | 架构师 + 后端 | CLI 与服务端靠此字段互认（`main.test.mjs` 断言 `health.product === 'openfilm-studio'`），改名会影响 `openfilm` CLI 互通；**已按口径确认为阶段2 处理**，1.7 白名单放行 |
| ADV-04 | workspace 包名仍含 openfilm | `openfilm`、`@openfilm/shared`、`@openfilm/desktop` | 建议 | 架构师 | npm 包名 / import 路径，改名牵动全量源码 import 与 lockfile，阶段2 处理 |
| ADV-05 | 基座内残留测试项目目录 | 已清理：`projects/_stage1-verify/` 已通过 Studio 自身 `DELETE /api/projects/:id` 删除（文件夹进系统回收站），当前 `projects/` 与源基线一致（仅 `部署验证示例`） | ~~一般~~ → **已解决** | 桌面端 / 运维 | 2026-11-16 11:36 由 Chief 清理并复跑确认 PASS |
| ADV-06 | `dist` 构建产物与源不同哈希 | `studio/ui/dist` 2 个 js、`apps/desktop/shell/dist` 2 个 js | ~~一般~~ → **已解决** | 前端 / 桌面端 | 2026-11-16 11:29 已用**当前品牌代码**重建：`pnpm --filter openfilm build:ui`（exit 0）+ `pnpm --filter @openfilm/desktop build:shell`（exit 0），两处 `dist/index.html` 的 `<title>` 均为 `HHAIStudio`，启动后实测页面 title 为 HHAIStudio |
| ADV-14 | **源码注释仍描述「隔离前」的路径行为（与实现已不一致）** | `packages\openfilm\studio\server\projects.mjs:64`（注释写「else ~/Movies/OpenFilm/Projects on macOS, ~/Videos/OpenFilm/Projects elsewhere」）、`studio\server\saved.mjs:4`（`~/Movies/OpenFilm/Saved`）、`src\skills.mjs:12`（`~/Movies/OpenFilm/Skills`）、`scripts\dev.mjs:6`（`~/Movies/OpenFilm/Projects`） | **建议**（不影响任何判定：注释不是用户可见文案，1.7 不判注释） | 后端开发 / 桌面端开发 | 这些注释描述的是**素材库隔离落地之前**的行为；实际实现已按 v4 §3 Q4 改为 `~\.hhai-studio`（`locations.mjs` 的 `libraryDefault` / `savedRoot`）。属**文档滞后**，不是功能缺陷。`packages\openfilm` 不在本目录的独占修改范围内，测试工程师**只记录、不改**，请相应责任方顺手订正，避免后来人按旧注释排查错方向 |
| ADV-12 | **`stage.test.mjs` 4 项文本布局测量用例在本机稳定失败（与白标化无关的既有问题）** | `node --test packages/openfilm/studio/server/stage.test.mjs` → `tests 27 / pass 23 / **fail 4**`，两次独立实跑失败集合完全相同 | **建议**（不阻塞阶段1，不影响 1.3/1.7 的任何判定） | 后端开发（确认后按环境已知项处理） | 见下方缺陷单 D-02。**测试文件与其实现与未改动的上游源目录逐字节一致、用例内无任何品牌词**，故与本次白标化工作无关，属本机字体/渲染环境的固有差异 |
| ADV-13 | ~~HHAIStudio 与上游 OpenFilm 的 Studio 端口完全相同（O3，待业务方拍板）~~ → **release 端口已隔离；开发期 flavor 仍同口，降级为建议** | **release ✅ 已改 4748**：`flavor.mjs` 的 `release.studioPort = 4748`，与上游 `D:\HAIStudio\Openfilm1\...\flavor.mjs` 的 `release 4747` 不同口；**实机确认正式包监听 4748、上游 4747 无监听**（§2.1 D2）。**端口三处同步**：`flavor.mjs` + `studio/client.mjs:44`（CLI 兜底探测）+ `studio/server/server.mjs:123` 与 `studio/server/main.mjs:57`（服务端默认端口）—— 只改一处会让 CLI 探测端口与服务端监听端口错位。**遗留：dev / preview / bench 三个开发期 flavor 仍与上游同口**（4757 / 4777 / 4767） | ~~一般~~ → **release 部分已解决（PASS）**；遗留部分降为 **建议** | 运维部署（已闭环）+ 桌面端开发 | **对终端用户已无风险**：正式包只带 release flavor，三个开发期 flavor 不随包分发。遗留场景仅为「本机同时装上游且跑上游的 dev/preview/bench」时的开发者自冲突。⚠️ 另记录一个**实机才发现的更深问题**：`main.mjs` 原有那行「补传 `OPENFILM_STUDIO_PORT`」是**死代码** —— env 对象在 `registerLocalAgentIpc` 注册时就构造完了，Studio 是之后才 `await runStudio(env)` 起来的，此刻 `studio` 恒为 `null`，三元恒假，**端口一次都没传出去**；已由 `src/agent-env.mjs` 的 getter 在 agent 启动那一刻读 `studio?.origin` 修复，端口漂移到随机端口时也能跟上 |
| ADV-15 | **设置界面可见上游域名 `openfilm.dev`（口径 v6 §6 登记的 D-04 · 门禁盲区）—— 保持 WARN，不改 FAIL** | **按最终解析值判（2026-11-17 13:4x 起，不再按字面量判）**：① `packages\openfilm\studio\ui\src\lib\brand-links.ts` 的外链**默认值** `site`；② `lib\providers.ts` 的 `PROVIDER_SITES.openfilm`（现在写成 `BRAND.site`，判据会解引用成默认值）；③ `packages\openfilm\studio\server\providers\openfilm.mjs` 的 `SITE`（`keysUrl`/`billingUrl`/`signIn.page` 都由它拼出）。这三处最终值里仍含 `openfilm.dev` 即 WARN。该值经 `components\settings\OpenFilmAgentDialog.tsx:62`（身份区 website 标签，界面上直接显示 "openfilm.dev"）与 `components\settings\AgentsSection.tsx:438`（「查看账户」按钮 href → `https://openfilm.dev/account`）直接渲染 | **一般**（用户可见地指向另一个产品；**不阻塞阶段1**） | 前端开发 / 桌面端开发 | **为何门禁没抓到**：1.7 按**大小写敏感**的 `OpenFilm` 匹配，而域名是全小写 `openfilm.dev` → 不命中；且 W3 白名单放行 `*.dev` 真实地址。**⚠️ 判据修正记录**：T07 把外链统一收到 `lib\brand-links.ts` 后，`providers.ts` 里 `openfilm: 'openfilm.dev'` 的字面量消失（改成 `BRAND.site`），旧判据（`$pt -match "openfilm:\s*'openfilm\.dev'"`）因此走 else 分支判 **PASS（假通过）**，而界面显示的仍是 `openfilm.dev`。已改成跟**最终解析值**走，实测 **3 处仍是 openfilm.dev → 正确返回 WARN**。**⚠️ 判定理由见下方专段「ADV-15 的判定理由（为何保持 WARN）」** |
| ADV-16 | **G-4 安装布局侧：安装目录须有 `tools\migrate\`，且 `迁移上游数据.cmd` 能以打包 app 当 Node 跑 `--dry-run`（打印清单、不写盘）** | **本轮：✅ 已用新产物实测通过** —— 正式包 **313,744,499 字节 / SHA256 `980C0A0D…EB775`**（2026-11-16 19:53:13 产出；旧指纹 `384F88A5…` 已作废）。安装布局 `tools\migrate\` 五件齐全；`.cmd` 以打包 app 当 Node（`ELECTRON_RUN_AS_NODE=1`）跑 `--dry-run` 打印待迁清单且 `~\.hhai-studio` **843 文件零差异**；失败分支用受控失败验证，退出码 7 正确透传、失败提示正常打印（同事修掉的「未转义右括号」真 bug 已确认修复）。**D1~D7 全通过，完整取证见 §2.3。**（历史留存：19:16~19:18 那次构建因本机 `github.com` 不可达而在 ffmpeg 下载处失败，已由镜像方案取代。） | **阻塞（发版项）** —— 但**责任方是产出新产物**（桌面端开发），**不阻塞当前门禁退出码**（记 WARN） | 桌面端开发（产出）→ 测试工程师（复验） | **与核心项 1.3.12~1.3.14 的分工**：核心项判**发布流水线**是否把入口送到位（静态、每次提交都跑）；本项判**装完之后磁盘上真的有**、且 `.cmd` 能以打包 app 当 Node（`ELECTRON_RUN_AS_NODE=1`）运行、`--dry-run` 打印待迁清单且 `~\.hhai-studio` **零写入**。**门禁运行时本机没有已安装的正式包**（`%LOCALAPPDATA%\Programs\HHAIStudio` 不存在），故门禁内本项记 **WARN**（无可核对对象）而非 FAIL —— 门禁发版阻断由 1.3.12~1.3.14 承担；**终端用户侧的实机结论见 §2.3 D7 = 已通过**（2026-11-16 20:2x） |

| ADV-17 | **`docs\logo-light.svg` / `docs\logo-dark.svg` 仍是旧「OpenFilm 字标」矢量 —— R1-2 矢量版待补（业务方出图）** | 两个 SVG 文件**未被本轮 R1 位图替换触及**（R1 交付物是位图 PNG/ICO/ICNS 套件，不含矢量）；故 `docs\` 目录仍留着替换前的旧字标 | **一般 / 建议**（**不阻塞阶段1，也不阻塞发版**） | **业务方（出图）** —— 测试工程师**不得自行重绘** | 门禁 **1.9.6 记 WARN 而非 FAIL**（口径已明确：缺矢量版不阻塞发版；把它判 FAIL 会让 CI 常红并养成忽略红灯的习惯，理由同 ADV-15）。⚠️ 顺带记一条**量化已知限制**：R1 的波形垂直仅占板高约 **36%**，**≤32px 显空、48px 以下斜切语义丢失**（15px 位实测白波形前景仅 **11/225 像素 ≈ 4.9%**，深色 UI 上对比度偏低）→ 需另出「**垂直占比 60%**」的小尺寸版，**由业务方出图**。在矢量版与小尺寸版补齐前，`docs\` 的两处字标与 15px 展示位**均属已知项，不计入阶段1 缺陷** |

#### 1.9 图标一致性门禁（核心项）与 R1 基准 —— 口径与判定逻辑

| 项 | 内容 |
|---|---|
| **为什么做成核心项（FAIL 即退出码 1）** | 图标回退是**发布可见缺陷**：用户装完看到的 EXE 图标 / 任务栏图标 / 应用内 Logo 全是旧的，**靠人记不住**。ADV-* 只输出 WARN、**不计入退出码**，守不住发版阻断项。**唯一例外是 1.9.6**（docs 矢量版）—— 按口径**只 WARN、不得 FAIL** |
| **基准放在哪** | `qa\stage1\fixtures\brand-icons\`（**仓库内**，不依赖任何外部目录）：业务方交付的 R1 资源包 **12 个文件原样副本**（`HHAIStudio.ico` 40047 B + `HHAIStudio_icon_16/32/48/64/96/128/256/512/1024/1536.png` + `说明.txt`，共 **1,035,381 B**）+ `baseline.json`（10,623 B，登记每个 fixture 的 size/sha256、12 条仓库落点 → 期望哈希、7 条旧标哈希） |
| **基准缺失怎么办** | **明确 FAIL，不静默跳过**（1.9.1）—— 基准没了就等于门禁失守，此时必须红掉，而不是「跳过继续绿」 |
| **1.9.2 判什么** | 仓库内 **12 个图标落点**的 SHA256 必须逐个等于 R1 基准：`build\icon.ico` / `build\icon.png` / `build\icon-dev.png` / `build\logo-1024.png` / studio-ui 与 chat 两处 `brand-logo.png` / studio-ui 与 shell 各 3 个 `favicon-*.png` |
| **1.9.3 判什么** | **dist 必须已按 R1 重建**：两处 dist（`packages\openfilm\studio\ui\dist`、`apps\desktop\shell\dist`）里的 `brand-logo-*.png` 按**内容**匹配（文件名带内容哈希、会变，按文件名匹配等于没判）+ 各自的 `favicon-16/32/48` 逐个匹配。**这条专门抓「源改了但没重建」** —— 旧实现里 dist 与源哈希不同只记 ADV-06（WARN），图标回退根本不会被发现 |
| **1.9.4 判什么** | `build\icon.icns` / `build\icon-dev.icns`（macOS 打包用）：magic 必须是 `icns`，且**头部声明的总长度 == 文件实际长度**。⚠️ 实现留档：长度用 `[int]$b[4]*16777216 + …` **显式累乘**，**不用 `-shl`** —— PS 5.1 的 byte `-shl 24` 会溢出（曾把 531309 误读成 109） |
| **1.9.5 判什么** | 旧「胶片 H 标」的 **7 个哈希**在 `apps\desktop\build` / `packages\openfilm\studio\ui` / `apps\desktop\chat` / `apps\desktop\shell` / `docs` 五个目录里**零命中**。**排除项只有两类**：目录 `apps\desktop\build\_icon-backup-r0\` 与文件 `_icon-swap-manifest.json` —— 它们**本就该记录替换前的旧标**（替换留痕） |
| **1.9.6 为何只 WARN** | `docs\logo-light.svg` / `docs\logo-dark.svg` 仍是旧字标 → 口径登记为 **R1-2 矢量版待补**，**由业务方出图**。**缺矢量版不阻塞阶段1、不阻塞发版** |
| **实跑结果（2026-11-17 00:58）** | **1.9.1 PASS / 1.9.2 PASS（12 处全等）/ 1.9.3 PASS（8 项全匹配）/ 1.9.4 PASS（2 个 icns 结构有效，declared 531309 == actual 531309）/ 1.9.5 PASS（命中 0 处）/ 1.9.6 WARN** |
| **与 1.4 的关系** | 1.4.4 / 1.4.6 是**像素级 H 形启发式判据**（前景占比 + 竖笔画列簇 + 横杠连通），它当初服务的是内联 SVG / 早期 PNG 的「H 形标记」；**R1 换成波形后，这两条的判据语义已不再对应品牌形态**（实测仍 PASS，但那是启发式碰巧命中）。**图标一致性的权威判定已移交 1.9**（按哈希比基准），1.4 保留为「Logo 组件可达名 + 形态可解析」的回归项 |

#### ADV-15 的判定理由（为何保持 WARN，不得按「漏做」回补，也不得改成 FAIL）

| 项 | 内容 |
|---|---|
| **结论** | **保持 WARN，不改 FAIL，不按「漏做」回补** —— 这是**暂缓期必须保持可用的真实地址**，不是阶段1 的漏项 |
| **理由一：这是用户此刻实际在用的地址** | `openfilm.dev` 不是「忘了改的占位符」，而是**用户此刻正在使用的上游服务的真实账号页 / 官网地址**：注册、登录、密码找回、充值、账单与模型供给**实际仍发生在上游**（口径 v6 §2.4 已明确：界面已称「HHAIStudio 账号 / 余额 / 服务」，但后端未解耦）。Q1 暂缓期间把这些地址改成不存在的自建地址，**会让用户当场点不动** —— 账号页打不开、余额充值链路断掉。**保持可用 > 看起来干净** |
| **理由二：口径 ③ 本身就保留真实地址** | 口径 ③（内部标识符 / 真实地址保留）不只覆盖代码里的 `openfilm` 标识符，**也覆盖真实服务地址**；1.7 的 W3 白名单放行 `*.dev` 正是这个意思。ADV-15 记的是**盲区**（1.7 的匹配规则覆盖不到这种大小写全小的域名），**不是判它违规** |
| **理由三：Q1 已暂缓，替换的前置条件不存在** | 业务方 2026-11-16 决定「先不做自建服务和账号，保留端口，以后再说」；阶段2「服务解耦」**不立项**。**自建服务尚不存在**，现在把地址改过去 = 把用户引向一个**不存在的站点**。等自建服务上线后，随 **C1（服务主体解耦）/ C10（账号与充值链路）** 一并替换 |
| **为何不能改成 FAIL** | 改成 FAIL 会把一个**已决策暂缓项**变成**门禁红灯** —— CI 每次跑都红、红的原因是「按口径故意保留」，团队只能学会忽略门禁红灯，**这比留着这个盲区更糟**。门禁红灯必须是「有人做错了」的信号 |
| **为何不能按「漏做」回补** | 按漏做回补同样错：这会把「暂缓」误记成「没做」，让后续读者以为阶段1 漏了一项工作、必须立刻补，从而**绕过业务方的暂缓决策**。它不是漏项，是**有序保留** |
| **当前的正确处置** | ① 门禁以 **ADV-15（WARN）** 把该盲区**登记在册**，让订正后能自然转 PASS（订正域名后本项自动消失，不留人工尾巴）；② **不阻塞阶段1 验收，不计入退出码**；③ 订正责任方：前端开发 / 桌面端开发；④ 订正时机：**自建服务上线时**随 C1 / C10 一并替换 |
| **风险是否真实存在** | 是 —— 界面直接显示另一个产品的主站域名，属**对外品牌露出**。但该风险的处置路径是「**等自建服务上线后替换**」，不是「**现在就改成假地址**」。风险等级**一般**，与 ADV-08B（用户可见官网外链）同级、同批复 |


> ADV-06 的脚本判定仍是 WARN（它只比对文件哈希、不重建 dist），属**口径提醒**而非缺陷；dist 需在每次品牌文案改动后重建。


#### D-01 缺陷单（对应上表 ADV-11）—— **已于 2026-11-16 12:42 由测试工程师独立复验关闭**

| 项 | 内容 |
|---|---|
| 标题 | `exports.test.mjs` 的导出目录断言未随 `locations.mjs` 的 HHAIStudio 隔离改动同步 |
| 严重级别 | **严重** → **已解决** |
| 责任方 | 后端开发 |
| 复现步骤 | ① `cd D:\HHAiStudio`；② `node --test packages/openfilm/studio/server/exports.test.mjs`；③ 观察 `the exports folder: OPENFILM_EXPORTS, else \`exports\` in OPENFILM_HOME, else the Movies folder` 用例失败 |
| 期望（修复前） | `exportsRoot()` 在两个环境变量都未设置时 = `join(homedir(),'Desktop')`（断言当前写的） |
| 实际 | `C:\Users\USER\.hhai-studio\exports` |
| 实跑数据 | 修复前 `tests 70 / pass 68 / **fail 1** / skipped 1`（退出码 1）；**修复后单跑该文件 `tests 70 / pass 69 / fail 0 / skipped 1`（退出码 0）** —— 测试工程师 12:42 独立复验 |
| 影响范围 | 服务端导出路径的回归门禁；`exports.test.mjs` 内其余用例均通过，导出功能本身无异常 |
| 根因 | `packages\openfilm\src\locations.mjs:59-60`（**12:21 改动**）把 `exportsDefault()` 改为 `OPENFILM_EXPORTS \|\| join(studioHomeDir(),'exports')`，而 `studioHomeDir()`（同文件 :19）= `OPENFILM_HOME \|\| join(homedir(),'.hhai-studio')`；测试第三段断言仍写死上游旧行为（Desktop /「影片」文件夹），**未随源码同步** |
| 修复 | **只改断言，不改实现**：`exports.test.mjs` 第三段断言改为 `join(homedir(), '.hhai-studio', 'exports')`（12:50 单跑转绿）。⚠️ **实测更正**：用例**标题**仍是旧文案「else the Movies folder」（`exports.test.mjs:179`，12:41 复核对过），文档此前记为「标题一并改掉」与代码不符 —— 属**文案遗留**，不影响判定，建议后端开发顺手改掉以免误导 |
| 判定依据 | v4 §3 Q4：「`studioHome` / `sharedHome` / `library` / `Saved` / **导出**全部落在该目录」；v4 §2.1 亦记「Saved 与导出随之落在同一父目录」 |
| ⚠️ 证据陷阱（复盘要点） | 后端开发 12:22 留下的 `.backend-tests.txt` 中该用例显示 **PASS** —— 因为那次全量跑在 **12:21 的 `locations.mjs` 改动之前**。更隐蔽的是：**即使在改动之后跑全量套件，该用例仍会 PASS** —— 因为前序测试把 `OPENFILM_HOME` 设成了 `~/.hhai-studio`，掩盖了第三段断言。**只有单跑该文件才会暴露**。→ 教训：改断言后必须**单文件单跑**验证，不能只看全量套件的结果 |

#### D-02 缺陷单（对应上表 ADV-12）—— **环境固有，非本次改动引入**

| 项 | 内容 |
|---|---|
| 标题 | `stage.test.mjs` 4 项文本布局测量用例在本机稳定失败 —— 与白标化无关 |
| 严重级别 | **建议**（不阻塞阶段1） |
| 责任方 | 后端开发（确认后按环境已知项处理） |
| 复现步骤 | ① `cd D:\HHAiStudio`；② `node --test packages/openfilm/studio/server/stage.test.mjs`；③ 观察 4 项失败 |
| 期望 | 27 项全过 |
| 实际 | `tests 27 / pass 23 / **fail 4**`（**两次独立实跑失败集合完全相同** → 稳定失败，非偶发抖动） |
| 失败明细 | ① `:241` 「the box hugs the words (52)」—— 断言 `title.rect.height < 50`，实测 52；② `:313` 「the words beside it did not move ([81.5,71], was [82.3,71])」；③ `:345` 「kept with its hold, the words are where they were ([81.5,71], was [82.3,71])」；④ `:417` 「the words beside it did not move ([62.1,53], was [61.6,53])」 |
| 影响范围 | 服务端 stage（字幕 / 图层布局）渲染的回归门禁 |
| 根因 | 字体度量与无头浏览器渲染差异：亚像素偏差 0.5~0.8 px（断言容差 0.2 px）+ 一处盒高偏差 52 vs 50 |
| **与白标化无关的三条独立证据** | ① `stage.test.mjs` 及其三个直接依赖（`packages\openfilm\src\host.mjs`、`src\film-doc.mjs`、`studio\ui\src\lib\layer-paste.ts`）与**未被改动**的源目录 `D:\HAIStudio\Openfilm1` **逐字节一致**（SHA256 四项全部相同）；② 用例内**不含任何品牌词**，夹具文本是通用的 `Test video` / `picture · motion` / `Only you`；③ 两次独立实跑失败集合完全相同 ⇒ 本机字体 / 渲染环境的稳定差异，而非逻辑错误 |
| 补充说明 | 源目录因 `node_modules` 为空无法直接跑基线，故采用「代码逐字节一致 + 无品牌词 + 稳定复现」三条间接证据判定；与「改名之前的基线日志里同样失败」的结论一致 |
| 建议处置 | 按**环境已知项**记录：在目标交付机 / CI 的字体环境确认后重跑；若确认为环境差异，可给这 4 项放宽容差或显式 skip，**不应回改业务实现** |

#### D-03 缺陷单 —— **已于 2026-11-16 14:1x 由后端开发订正、14:2x 由测试工程师复验关闭**

| 项 | 内容 |
|---|---|
| 标题 | CLI 帮助文案的 Skills 路径示例仍指向上游目录 `~/Movies/OpenFilm/Skills`，与 HHAIStudio 实际路径 `~\.hhai-studio\Skills` 不符；门禁 1.7.2 的 A1 豁免规则理由与事实不符 |
| 严重级别 | **一般**（不阻塞阶段1 验收：不影响功能、不影响数据、不崩溃；但属**用户可见的错误路径指引** + 违反口径 ①「用户可见 OpenFilm 字样一律白标化」） |
| 责任方 | **@后端开发 / @桌面端开发**（`packages\openfilm` 目录，CLI 文案）；门禁豁免规则的修正由**测试工程师**在本目录内完成 |
| 复现步骤 | ① `cd D:\HHAiStudio\packages\openfilm`；② 设 `OPENFILM_HOME=%USERPROFILE%\.hhai-studio`、`OPENFILM_LIBRARY=%USERPROFILE%\.hhai-studio\projects`、`OPENFILM_STUDIO_PORT=4748`；③ `node bin\openfilm.mjs skills --help`（或 `skill --help`）；④ 观察输出中出现 `~/Movies/OpenFilm/Skills on macOS` |
| 期望结果 | 帮助文案指向 HHAIStudio 自己的 Skills 目录（正式包 `main.mjs:704` 解析出的 `mySkills` = `join(dirname(OPENFILM_LIBRARY), 'Skills')` = **`~\.hhai-studio\Skills`**），且不出现上游品牌词 |
| 实际结果 | `openfilm skills --help` 输出 `then yours (Skills/ beside the projects, ~/Movies/OpenFilm/Skills on macOS), then the official ones; the first`；`openfilm skill --help` 输出 `Yours are kept in Skills/ beside the projects (~/Movies/OpenFilm/Skills on macOS; OPENFILM_SKILLS names another).` —— **2 处**，且该目录在 HHAIStudio 下**根本不存在**（实测 `~\Movies\OpenFilm\Skills` / `~\Videos\OpenFilm\Skills` / `~\.hhai-studio\Skills` 三者均不存在，Skills 目录首次使用时由应用自建） |
| 影响范围 | `openfilm skills --help`、`openfilm skill --help` 两处终端输出。用户若照此路径去找自己的 Skills 会**找不到**（真实位置 `~\.hhai-studio\Skills`）；品牌层面属口径 ① 的用户可见露出 |
| 根因 | `packages\openfilm\bin\openfilm.mjs` 的 `USAGE` 文本在白标化时**只替换了品牌词，没替换路径示例**：上游原文 `~/Movies/OpenFilm/Skills` 中的品牌词被当作「路径/真实地址」保留（上游 9 处品牌词已改到只剩这 2 处）。⚠️ 但**路径本身已经失效** —— v4 §3 Q4 把素材库 / Skills 迁到 `~\.hhai-studio` 后，该示例仍指向上游目录 |
| **门禁为何没抓到** | `verify-stage1.ps1` 的 1.7.2 白名单里曾对该文件**显式豁免**这条（`@{ Path = 'packages\openfilm\bin\openfilm.mjs'; Allow = @{ Rule='A1'; Pattern='~/Movies/OpenFilm/Skills'; … } }`）。**豁免理由有两处与事实不符**：① 它不是「内部路径 / 代码标识符」，而是 `--help` **直接打印给用户看的显示文本**；② 「素材库隔离已完成，该上游路径串本身保持原样」的前提已不成立 —— 隔离完成后它变成了一条**指向错误目录的指引** |
| **✅ 修复与闭合（14:1x ~ 14:2x）** | ① **后端开发已订正文案**：`packages\openfilm\bin\openfilm.mjs:40` 现为「then yours (Skills/ beside the projects, **~/.hhai-studio/Skills**), then the ones HHAIStudio installed (**~/.hhai-studio/skills-installed**)」；`:51` 现为「Yours are kept in Skills/ beside the projects (**~/.hhai-studio/Skills**; OPENFILM_SKILLS names another)」。全文 grep `~/Movies` / `OpenFilm` / `Videos` / `.openfilm` **0 命中**。② **测试工程师删除 1.7.2 对该文件的 A1 豁免**（**不是换成新豁免**）—— 1.7.2 现为 **26 个面 / 显示文本 0 残留**自然通过，白名单命中由 7 处降为 **5 处**。③ 门禁本轮实跑：1.7.2 **PASS**、核心 **41 PASS / 0 FAIL / 1 WARN**、退出码 **0** |
| 上游对照（佐证非环境问题） | 未改动的上游源 `D:\HAIStudio\Openfilm1\packages\openfilm\bin\openfilm.mjs` 有 **9 处** `OpenFilm` 品牌词（`OpenFilm's library` / `the newest OpenFilm` / `OpenFilm Studio` / `OpenFilm needs here` 等），HHAIStudio 副本**已改到只剩 2 处** → 白标化主体已完成，**唯独路径示例漏改**，属**遗漏**而非未做 |
| 建议处置 | ① 由责任方把 `USAGE` 里两处 `~/Movies/OpenFilm/Skills` 改为 HHAIStudio 的真实路径示例（如 `~/.hhai-studio/Skills`，或按平台写实）；② 订正后删掉门禁的 A1 豁免规则，1.7.2 应由 PASS 自然通过；③ 若暂不订正，请同步确认「CLI 帮助文本」是否纳入 1.7.2 的**固定清单**——目前该文件**已在清单内**，属规则写错而非漏扫 |
| 附 | 与 ADV-14（源码注释仍描述隔离前路径）同源，均为「隔离落地后旧文案未同步」，建议一并处理 |

---

## 4. 已拍板口径（无需再澄清）

> **权威口径文件**：`D:\HHAiStudio\docs\brand-scope\BRANDING-SCOPE.md`（文件标题为「命名与品牌口径 · 正式结论（**v6**）」，14:20 更新；决策来源：**业务方 2026-11-16 决定（Chief 转达）——「先不做自建服务和账号，保留端口，以后再说」**）。
> ⚠️ **版本说明**：该路径下的文件**已由 v4 升到 v6**（**依据路径不变**）。v6 相对 v4 的关键变化：**Q1 / Q2 / Q4 一律「暂缓」** —— 阶段2「服务解耦」子项**暂不立项**，`docs\PHASE2-SERVICE-DECOUPLING.md` 仅保留备查；**口径 ③ 内部技术标识符改名一并搁置**（属有意保留，非漏项）。v6 同时把 §2.1 验收行更新为**正式包实机**结论、新增 **D-03 缺陷登记**（已于 14:1x 闭合）与 §6 的 P1–P4 发布准备项，并关闭了口径状态冲突登记 C1 / C3（Chief 裁断：架构师群内「Q1 已拍板解耦」是暂缓决定**之前**的旧表述）。因此本清单按**文件实际内容 v6** 执行，**不回退到 v4 的「要解耦」表述** —— 依据路径仍写作 `docs\brand-scope\BRANDING-SCOPE.md`，两份文档口径不冲突。
> `D:\HHAiStudio\docs\BRANDING-SCOPE.md` 是 **v1 已作废**的说明页，仅保留作变更留痕，**不作为实现与验收依据**。
> 决策来源与日期：业务方拍板 / Chief 转达，2026-11-16。
> **本文档 §0 / §2 的数字与 §3 的待办，均以 v6 为准**（v6 §9 记录了完整变更轨迹）。

| 语义层 | 范围 | 结论 | 归属阶段 | 验收方式 |
|---|---|---|---|---|
| ① 本地应用品牌 | 窗口标题、Logo、应用名、关于页 | 阶段1 已全部替换为 HHAIStudio ✅ | 已完成 | 1.3 / 1.4 / 1.4.6 |
| ② **用户可见的 OpenFilm 字样** | 云服务、账号、余额、模型信息、向量检索、GPT Image、素材库、技能等一切终端用户能看到的表述 | **一律不保留，阶段1 一并白标化为 HHAIStudio** ✅（已落地：i18n 10 个语言包 105 处 + 代码层文案） | 已完成 | 1.7.1 / 1.7.2 / 1.7.5 / **1.7.6** |
| ③ 内部技术标识符与真实地址 | i18n 的 key 名（`openfilmInfo`/`providers.openfilm`/`skillsOpenfilm` 等）、provider id `openfilm`、workspace 包名（`openfilm`/`@openfilm/shared`/`@openfilm/desktop`）、`/api/health` 的 `product=openfilm-studio`、localStorage 键（`openfilm.theme`）、CSS 类名、文件与目录路径、URL（`openfilm.dev` 及其子路径） | **保持原样不改** —— 属代码层标识或真实服务地址，改名牵动全量 import 与 CLI 互通，风险高于收益；**v6 已裁定一并搁置**（属有意保留，非漏项） | 搁置（将来重启时单独立项） | 1.7 白名单（W1/W2/W3）、ADV-02/03/04 |

**一句话：① 与 ② 在阶段1 完成；③ 按 v6 裁定一并搁置（不是漏项）。**

**白名单（命中即判 OK，不计失败）**

| 规则 | 命中什么 | 保留理由 |
|---|---|---|
| W1 | token 里含**小写** `openfilm` | i18n 键名、provider id、workspace 包名、文件与目录名、CSS 类名、localStorage 键 —— 代码层标识符 |
| W2 | `OPENFILM_*` 环境变量 | 进程间契约，改名会破坏与已安装版 / CLI 的互通 |
| W3 | `openfilm.dev` 及其子路径 | 真实服务地址，改了链接直接失效 |
| A1 / A2（仅 `release.mjs`） | 上游构建身份比对、构建期上游保护报错 | 内部标识符 + 只给开发者看的构建期报错 |
| 1.7.5 词条名白名单 | `skillsOpenfilm`/`chat.skillsOpenfilm`/`openfilmInfo`/`openfilmDisconnect`/`openfilmSwitch`/`providers.openfilm`/`openfilmModels`/`openfilmShared` | 词条名属 ③，**只改 value 不改 key**（key 改了会直接断代码） |

**⚠️ 一条已被作废的中间口径，请勿再套用**：曾出现过「③a 云服务实体文案保留 / ③b 应用自称要改」的两分法，权威 v3 起明确**作废**，v4 §1 重申「**两分法自 v3 起作废，不得恢复**」（"用户可见的 OpenFilm 字样不再按语义分类处理，统一按同一规则白标化"）。`skillsOpenfilm` 曾按旧口径被回退过，现已修正为**词条名保持 `openfilm` 不变（③）、词条值改为 HHAIStudio（②）**。

**关键耦合（勿单独改动）**：官方技能的识别依赖**描述文本里的品牌词**，判定式与技能描述必须成对修改 ——
`apps\desktop\src\agent-skills.mjs:105` 的 `isOurs` 与 `skills\openfilm\SKILL.md` 的 frontmatter `description`。
只改其中一侧，官方技能会被当作社区技能，从「官方技能」列表掉出。

### 4.1 v6 §3 的 Q1 / Q2 / Q3 / Q4 结论（对阶段1 的影响）

> **v6 现行口径（业务方 2026-11-16 决定，Chief 转达）：「先不做自建服务和账号，保留端口，以后再说」。** Q1 / Q2 / Q4 一律**暂缓**；已落地并验收的隔离成果**不是待办**。

| 编号 | 现行结论（v6） | 对阶段1 验收的影响 |
|---|---|---|
| **Q1** | **暂缓** —— 先不做自建服务和账号；阶段2「服务解耦」子项**暂不立项**；`docs\PHASE2-SERVICE-DECOUPLING.md` **保留备查，不作为执行依据** | 阶段1 不引入解耦改动；v6 §2.4 的**过渡期已知项**（界面称 HHAIStudio 账号/余额/服务，实际后端仍是上游，50 处 / 10 语言包）属**预期的暂缓状态**，不计入 1.7 失败，也不是阶段1 待办 |
| **Q2** | **暂缓** —— 新服务命名与账号体系**同属暂缓范围**，材料保留备查，**不得自行定名** | 阶段1 不涉及；将来重启时再拍板 |
| **Q3** | **维持 H 形标记**（已落地）；服务专属标识另立资产，不与兜底图标混用 | 已落地，固化为核心检查 1.4.6 |
| **Q4** | **暂缓 —— 端口与数据目录一律保留现状，不做进一步调整。** 已落地且已验收的成果**不是待办**：① 端口 release **4748** / dev 4757 / preview 4777 / bench 4767（已避开上游 4747）；② 数据目录**完全隔离**在 `~\.hhai-studio`；③ CLI 入口统一为 `%USERPROFILE%\.hhai-studio\projects`；④ 打包 `appId` 取自 `flavor.bundleId` | 全部**保留现状**：T1/T2/T3/G1 **均已闭合并验收**（§3 ADV-09 / ADV-10、§2.2 迁移执行结果、§1.8 门禁核对）；**本条不再写「待用户拍板 / 待落地」** |

> **阶段1 收尾状态（v6 §6）**：**T1 / T2 / T3 / T4 / G1 全部已闭**；D-03 已闭（14:1x）；**在途**：**D-04**（设置界面可见上游域名 → 门禁记录项 ADV-15）、**G-4**（迁移入口随包分发 + 一键运行 + 中文说明，责任方运维部署 + 产品文档）、**P1**（自有更新地址未定 → 分发前须 `--feed=` 重建，⛔）、**P2**（安装包未签名 → 静默更新前提，⛔）、**P3b**（设置内上游外链待换）、**P4**（4 项排版亚像素失败，建议单独立项）。
> ⚠️ **口径状态冲突已由 Chief 裁断关闭（v6 §3.1 C1 / C3）**：架构师群内「Q1 已拍板解耦 / Q4 完全隔离」是**暂缓决定之前**的旧表述，现以 v6 的**暂缓**为准。

---

## 5. 脚本使用说明

**文件**：`D:\HHAiStudio\qa\stage1\verify-stage1.ps1`（UTF-8 with BOM，PowerShell 5.1 可直接运行）

**运行方式**：

```powershell
# 最简：跑 1.1~1.5、1.7（1.4.6 / 1.7.5 含在内），1.6 记 SKIP
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1

# 补测 1.6（Studio 已启动后）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757

# 带 key 校验真实项目列表
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>

# 指定仓库根 + 跳过附加风险 + 输出 JSON 报告
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 `
  -Root D:\HHAiStudio -SkipAdvisory -JsonReport D:\HHAiStudio\qa\stage1\report.json
```

**参数**：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `-Root` | 由脚本位置推导（`<Root>\qa\stage1` 上溯两级） | 仓库根目录 |
| `-SourceRoot` | `D:\HAIStudio\Openfilm1` | 源目录，用于 1.1 比对；不可达时该两项记 WARN |
| `-StudioPort` | `0`（不探测） | 已启动的 Studio 端口；> 0 时启用 1.6 探测 |
| `-StudioHost` | `127.0.0.1` | Studio 地址 |
| `-StudioKey` | 空 | `x-studio-key`，给了可取到 200 的项目列表。**不给也能跑**：脚本会自动从运行实例的 `run.json`（要求 `origin` 端口与被探测端口一致）/ 同目录 `key` 文件解析；**仍取不到时 1.7.7 记 SKIP、不记 FAIL**（见 §1.7 专段） |
| `-HttpTimeoutSec` | `5` | 探测超时 |
| `-SkipAdvisory` | 关 | 跳过 ADV-* 检查（**不影响 1.7**，1.7 是核心项） |
| `-JsonReport` | 空 | 结果 JSON 输出路径 |

**退出码**：`0` = 核心检查无 FAIL；`1` = 存在 FAIL（可接入 CI 做门禁）。
**输出**：全部用 `Write-Output`，可被 `>` 重定向到文件（PowerShell 5.1 下 `Write-Host` 不会被重定向，故本脚本不用它）。

**约束**：脚本**只读**，不修改仓库内任何既有文件，不执行 `pnpm install`，不启动 GUI，不修改 `D:\HAIStudio\Openfilm1` 源目录。

> ⚠️ **文件编码与行尾 —— 这是本目录的硬约定，不是风格偏好**
>
> | 文件 | 编码 | 行尾 | 约定 |
> |---|---|---|---|
> | `verify-stage1.ps1` | **UTF-8 with BOM（硬要求）** | LF | BOM **必须保留**，去掉脚本就跑不起来 |
> | `ACCEPTANCE.md` | UTF-8 **无 BOM** | LF | 与仓库内其它 `.md` 一致（`docs\brand-scope\BRANDING-SCOPE.md`、`docs\BRANDING-SCOPE.md`、`README.md`、`docs\PHASE2-SERVICE-DECOUPLING.md` 实测均为**无 BOM + LF**） |
>
> **① `.ps1` 的 BOM 是硬要求，不是可选风格。** PS 5.1 按系统 ANSI（GBK）解析无 BOM 的脚本，脚本里的中文会变成乱码并**直接导致语法错误**，脚本连启动都做不到。**实测对照**（2026-11-16，同一份脚本，唯一差别就是 BOM）：无 BOM → `Parser::ParseFile` 报 **188 个错误**（首条即 `意外的标记"W3'; Label = '鐪熷疄鏈嶅姟鍦板潃"`，典型 GBK 乱码）；带 BOM → **0 错误**。v6 §10 亦明确「`.ps1` 脚本保留 UTF-8 BOM」。
>
> **② 严禁「为了统一」去掉 `.ps1` 的 BOM。** 两个文件编码不同是**刻意为之**，不是疏忽：`.ps1` 要被 PS 5.1 解析（无 BOM 会语法报错），`.md` 不经 PS 解析（无 BOM 更通用，也与仓库其它 `.md` 一致）。任何「统一编码」的重构都**不得**动 `.ps1` 的 BOM。
>
> **③ 改完脚本的自检清单**：(a) 前三个字节是 `239,187,191`；(b) `[System.Management.Automation.Language.Parser]::ParseFile()` 解析零错误；(c) 实跑一次看退出码与「报错行数 = 0」；(d) 行尾保持 LF，不要被编辑器转成 CRLF。
> 依据：v6 §10 亦确认「`.ps1` 脚本保留 UTF-8 BOM」。

### 5.1 附证据文件（同目录）

| 文件 | 大小 | 来源 | 内容 |
|---|---|---|---|
| `qa\stage1\.backend-tests.txt` | 24.7 KB | 后端开发（batch_7fdab70fed4d） | **服务端测试实跑日志**：`tests 221 / pass 217 / fail 0 / skipped 4 / duration 349894 ms`。⚠️ **该次全量跑在 `locations.mjs` 12:21 改动之前**，其中的导出目录用例 PASS 不能作为改动后的证据（见 §3 D-01） |
| `qa\stage1\.server-tests.txt` | 162.9 KB | 测试工程师（12:37 重跑） | **`locations.mjs` 12:21 改动之后**的服务端全量测试实跑日志（74 个测试文件）：`tests 740 / pass 713 / fail 5 / skipped 22 / duration 256204 ms`。其中 1 项 fail = D-01（`exports.test.mjs` 断言，已由后端开发修复并单跑转绿）、4 项 fail = ADV-12 / D-02（`stage.test.mjs` 字体度量，环境固有） |
| `qa\stage1\.last-run.txt` | 16.2 KB | 测试工程师（**12:53 实跑**） | 1.9 落地**之前**那次门禁的完整原始输出（核心 1.1~1.8 = 45 PASS / 1 WARN，退出码 0）—— **历史留存**，当前数字以 `.last-run-icon.txt` 为准 |
| `qa\stage1\.last-run-icon.txt` | — | 测试工程师（**2026-11-17 01:22 最终实跑**） | **1.9 落地 + 1.7.7 假 FAIL 修复后的门禁完整原始输出**：核心 1.1~1.9 = **50 PASS / 0 FAIL / 2 WARN**、附加 12 行 = **7 PASS / 5 WARN**、**退出码 0**（§2 的数字即来自此文件）。⚠️ 本次实跑**未传 `-StudioKey`** —— 1.7.7 靠自动取 key 判定 PASS，正是修复的验证 |
| `qa\stage1\.selfcheck-with-key.txt` | — | 测试工程师（**2026-11-17 01:1x** 自检） | **自检 ①**：带 `-StudioKey` 调用 → 1.7.7 **PASS**（key 来源 `-StudioKey 参数`），退出码 0 |
| `qa\stage1\.selfcheck-no-key.txt` | — | 测试工程师（**2026-11-17 01:1x** 自检） | **自检 ②**：**只带 `-StudioPort`、不传 key** → 1.7.7 **PASS**（key 来源 `运行实例锁文件 …\.hhai-studio-dev\run.json`），1.6.2 也拿到 200 + 真实项目列表，退出码 0 |
| `qa\stage1\.selfcheck-badkey.txt` | — | 测试工程师（**2026-11-17 01:1x** 自检） | **自检 ③**：显式传**错** key → 服务端 401 → 1.7.7 记 **SKIP**（不是 FAIL），退出码 0 |
| `qa\stage1\.selfcheck-nokey.txt` | — | 测试工程师（**2026-11-17 01:1x** 自检） | **自检 ④**：**完全取不到 key**（`USERPROFILE` 指向空目录，复现 Chief 踩到的原 bug 场景）→ 1.7.7 记 **SKIP**（不是 FAIL），退出码 0 |
| `qa\stage1\fixtures\brand-icons\` | 1,035,381 B + `baseline.json` 10,623 B | 测试工程师（**2026-11-17** 整理入库） | **R1 图标基准**：业务方交付资源包的 **12 个文件原样副本** + 基准清单（每 fixture 的 size/sha256、12 条仓库落点 → 期望哈希、7 条旧标哈希）。**门禁 1.9 的零外部依赖来源** |
| `qa\stage1\evidence-explorer-exeicon-12x.png` | 视宽 432×432 | 测试工程师（**2026-11-17 00:5x** 实拍） | **D8 取证**：资源管理器安装目录里 `HHAIStudio.exe` 的列表图标，**12× 最近邻放大** = 黑底白波形（R1） |
| `qa\stage1\evidence-taskbar-r1-zoom.png` | 视宽 1140×288 | 测试工程师（**2026-11-17 00:5x** 实拍） | **D8 取证**：任务栏上的两个 HHAIStudio 按钮（dev + 已安装版），**6× 最近邻放大** = 黑底白波形（R1） |
| `qa\stage1\evidence-inapp-15px-8x.png` | 272×256 | 测试工程师（**2026-11-17 00:5x** 实拍） | **D8 取证**：应用窗口内 AppMenu 的 `<BrandLogo size={15} />` 实际渲染位，**8× 最近邻放大** |
| `qa\stage1\evidence-brandlogo-15px-8x.png` | 120×120 | 测试工程师（**2026-11-17 00:5x** 生成） | **15px 展示位效果对照**：把安装包内实际使用的 `brand-logo` 资源按浏览器降采样到 15×15，再 **8× 最近邻放大**；白波形前景仅 **11/225 像素 ≈ 4.9%**（量化「≤32px 显空」的已知限制） |
| `qa\stage1\evidence-app-window.png` | 1496×928 | 测试工程师（**2026-11-17 00:5x** 实拍） | 已安装正式包运行中的主窗口全图（标题 `HHAIStudio`、Studio UI 渲染正常） |
| `qa\stage1\evidence-explorer-install.png` | 2576×1416 | 测试工程师（**2026-11-17 00:5x** 实拍） | 资源管理器打开 `%LOCALAPPDATA%\Programs\HHAIStudio` 的全图（21 个条目、`tools\migrate` 五件齐全） |
| `qa\stage1\.icon-from-exe-32.png` | 1,029 B | 测试工程师（**2026-11-17 00:5x** 抽取） | 从 `win-unpacked\HHAIStudio.exe` 抽出的 32×32 内嵌图标（`Icon.ExtractAssociatedIcon`），与 R1 基准平均绝对差 **0.24/1020** |
| `qa\stage1\.icon-from-shortcut-32.png` | 32×32 | 测试工程师（**2026-11-17 00:5x** 抽取） | 从桌面 `HHAIStudio.lnk` 解析出的图标（`SHGetFileInfo`），与 R1 基准平均绝对差 **1.11/1020** |
| `qa\stage1\.make-icon-evidence.ps1` 等取证脚本 | — | 测试工程师 | 本轮取证脚本（`.make-icon-evidence.ps1` / `.capture-window.ps1` / `.capture-explorer2.ps1` / `.crop-logo.ps1` / `.crop-taskbar.ps1` / `.zoom.ps1` / `.d45-check.ps1` / `.d6-check.ps1`）。⚠️ **.ps1 必须 UTF-8 with BOM**（无 BOM 时 PS 5.1 按 GBK 解析会直接语法报错），且**临时文件必须落在 `qa\stage1\` 内**（写 `%TEMP%` 会被安全策略拦） |
| `qa\stage1\.last-run-EF99E4A3.txt` | 58 KB | 测试工程师（**2026-11-17 08:0x 最终实跑**） | **正式包 EF99E4A3 的完整复验原始输出汇总**（UTF-8 无 BOM / 纯 LF）：含**逐项判定表**（D1~D8 / G-2 / 门禁 / 收尾 = 全 PASS）、收尾时现跑的**指纹复核**、以及各段原始输出全文。**§2.5 的数字与判定全部来自此文件** |
| `qa\stage1\.icon-verify-EF99E4A3.txt` | 8.2 KB | 测试工程师（**2026-11-17 07:33**） | **D8 图标四段字节级核验**原始输出：应用 exe 7/7、安装器 7/7、NSIS 卸载器 7/7（`uninstallerIcon.ico` 与 `build\icon.ico` 同哈希）、app.asar 13 条路径全为 R1（`.ico` / 旧标备份命中 0）、整包 635 个图像类文件旧标哈希命中 0 |
| `qa\stage1\.g2-run-EF99E4A3.txt` | 7.0 KB | 测试工程师（**2026-11-17 07:33**） | **G-2 旧版清理专项**（假旧态 **14/14 全过**）原始输出 |
| `qa\stage1\.d7-run-EF99E4A3.txt` | 1.4 KB | 测试工程师（**2026-11-17 07:40**） | **D7-1**：安装器退出码 0 / 25.1 秒 + 安装器 G-2 预安装日志 + 新版自己的卸载项 + `tools\migrate\` 五件与打包源逐字节一致 |
| `qa\stage1\.d7-2-out.txt` | — | 测试工程师（**2026-11-17 07:51**） | **D7-2**：迁移 `--dry-run` 退出码 0 + **待迁清单全文** + `~\.hhai-studio`（957 文件）/ 上游（574 文件）**聚合指纹前后一致** |
| `qa\stage1\.d7-3-out.txt` | — | 测试工程师（**2026-11-17 07:52**） | **D7-3**：隔离目录里两个恒定 `exit 7` 的假迁移脚本 → **退出码 7 完整透传** + 失败提示全文 + 零写盘 |
| `qa\stage1\.d16-dev.txt` / `.d16-app.txt` / `.d16-d45.txt` / `.d16-d6.txt` / `.d16-stop.txt` | — | 测试工程师（**2026-11-17 07:53 ~ 07:58**） | **D1~D6 实机**分段原始输出：dev 启动（4757 / 标题 `HHAIStudio Dev`）/ 正式包启动（D1~D3）/ 上游零改动与品牌泄漏（D4~D5）/ 退出自清理与 dev 不受影响（D6）/ 停 dev |
| `qa\stage1\.gate-run-EF99E4A3.txt` | 16.8 KB | 测试工程师（**2026-11-17 07:58**） | **阶段1 门禁复跑**完整原始输出（`-StudioPort 4757 -StudioKey <key>`）：核心 1.1~1.9 = **50 PASS / 0 FAIL / 2 WARN**、附加 12 行 = **7 PASS / 5 WARN**、**退出码 0** |
| `qa\stage1\.after-EF99E4A3.txt` | — | 测试工程师（**2026-11-17 08:0x**） | **收尾核对**：上游三份清单（574 / 2730 / 760）**差异 0**、`~\.hhai-studio` 差异明细、注册表 HKCU / HKLM / WOW6432Node 逐根增删、端口与进程残留、开始菜单条目 |
| `qa\stage1\.snapshots\*-before.tsv` / `*-after.tsv` | — | 测试工程师（**2026-11-17 07:30 / 08:0x**） | **动手前 / 收尾两轮同一口径的逐字节清单**（path / bytes / mtime / sha256）：上游数据、上游程序目录、上游 userData、`~\.hhai-studio`、安装目录、注册表 Uninstall、端口、进程、开始菜单。**D4 与收尾的「零变化」结论就是靠 before/after 逐条比对得出的** |
| `qa\stage1\.g2-d7-failtest\` | — | 测试工程师（**2026-11-17 07:52**） | **D7-3 的隔离测试目录**：复制版 `migrate-t1.mjs` + 两个恒定 `exit 7` 的假迁移脚本 + 复制并改写 `APPHOME` 的 `.cmd` + `run-fail.bat`。**全程不碰真实安装目录与真实用户数据** |
| `qa\stage1\.d16-*.ps1` / `.d7-*.ps1` / `.snapshot-after.ps1` / `.cmp-after.ps1` / `.write-last-run-EF99E4A3.ps1` | — | 测试工程师 | 本轮复验脚本。⚠️ **.ps1 必须 UTF-8 with BOM**（无 BOM 时 PS 5.1 按 GBK 解析，中文字面量全乱码）；**临时文件必须落在 `qa\stage1\` 内**（写 `%TEMP%` 会被安全策略拦）；**PowerShell 变量名大小写不敏感**（`$snap` 与 `$SNAP` 是同一个变量 —— 本轮踩过，脚本里已改名 `$snapLines` / `$SNAPDIR`）；**临时 `.bat` 一律纯 ASCII**（含中文注释会让 cmd.exe 误解析，本轮实测报 `'入口的' is not recognized`） |

> **归档说明**：`.backend-tests.txt` 由后端开发在本目录留下（12:22:39），最初因 bash 安全策略限制无法在工作区之间搬迁文件，一度滞留；现已确认落在 `D:\HHAiStudio\qa\stage1\` 内，随本次验收一并归档。
> **回归基线**（v6 §10 + 本轮实跑，均退出码 0）：`flavor.test.mjs`、`release-guard.test.mjs`、`diagnostics.test.mjs`、`fetch-repo.test.mjs`、`fcpxml.test.mjs`、`scripts\migrate-library.test.mjs`；服务端全量见 `.server-tests.txt`（12:37，D-01 修复前的状态）与 `.backend-tests.txt`（后端开发 12:22，改动前）。

---

## 6. 回归范围建议（供后续阶段参考）

阶段2 任何改动触及以下路径后，**必须重跑本脚本**：

- `apps/desktop/src/flavor.mjs`、`apps/desktop/src/main.mjs` → 影响 1.3 全部 13 项
- `apps/desktop/package.json`、`apps/desktop/scripts/release.mjs` → 影响 1.3.10 / **1.3.11** / **1.3.12~1.3.14（G-4 迁移入口随包投递）**/ 1.7.2（打包元数据）/ ADV-08 / **ADV-10**
- **`apps/desktop/migrate/`（`迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs`）或 `apps/desktop/scripts/migrate-openfilm-data.mjs` / `scripts/migrate-library.mjs` 改动** → **必须重跑 1.3.13 / 1.3.14**（G-4 入口三件套与脚本 stage）；改 `release.mjs` 的 `extraFiles` → **必须重跑 1.3.12**。这三项任一缺失即 FAIL、退出码 1
- **`apps/desktop/scripts/update-launch.mjs`** → 影响 **1.3.11 / ADV-10**（ShipIt job label 必须与 `appId` 同步，否则更新通道标识不一致）
- `packages/openfilm/studio/ui/src/components/BrandLogo.tsx` → 影响 1.4 全部 6 项
- **`apps/desktop/chat/src/components/BrandLogo.tsx`** → 影响 **1.4.6 / ADV-07**
- **`packages/openfilm/studio/ui/src/assets/brand-logo.png` 或 `apps/desktop/chat/src/assets/brand-logo.png`（Logo 图片资源）** → 影响 **1.4.4 / 1.4.6**（PNG 形态按像素判 H 形：左右竖笔画 + 中部横杠连通）；两张图应保持同一份，**任一张被替换都要重跑**
- **`packages/openfilm/studio/ui/src/assets/brand-logo.png` 的实现形态（内联 SVG ↔ PNG 资源）** → 1.4.3 / 1.4.4 / 1.4.6 同时兼容两种形态（SVG 看 `aria-label`/`rect`/`path`/`viewBox`；PNG 看 `alt` + 像素判据），**换形态不需要改门禁**，但需重跑确认判定仍 PASS
- **`apps/desktop/build/` 下任一图标文件**（`icon.ico` / `icon.png` / `icon-dev.png` / `logo-1024.png` / `icon.icns` / `icon-dev.icns`）、**`packages/openfilm/studio/ui/public/favicon-*.png`**、**`apps/desktop/shell/public/favicon-*.png`** → **必须重跑 1.9.2 / 1.9.4**（仓库落点是否仍等于 R1 基准、icns 结构是否自洽）。**任一不符即 FAIL、退出码 1**
- **改了任一 R1 图标资源后没重跑 `build:ui` / `build:shell`** → **必须重跑 1.9.3**（dist 是否已按 R1 重建）。**这条专门抓「源改了但没重建」** —— 旧实现里 dist 与源哈希不同只记 ADV-06（WARN），图标回退根本不会被发现
- **替换旧图标（清残留）后** → **必须重跑 1.9.5**（旧「胶片 H 标」在非备份路径零残留）。⚠️ 排除项只有 `_icon-backup-r0\` 与 `_icon-swap-manifest.json` 两类，其余路径命中即 FAIL
- **改动 `qa/stage1/fixtures/brand-icons/`（R1 基准）** → 基准变更必须**先更新 `baseline.json`**（fixture 的 size/sha256、落点期望哈希、旧标哈希），否则 1.9.1 会直接 FAIL。**基准是业务方交付物的原样副本，测试工程师不得自行重绘图标**
- **图标资源的「视觉」结论不能只靠门禁**：1.9 判的是**哈希相等**，不是「好看/小尺寸是否可辨」。**任何图标变更都必须重建正式包并复验 §2.4 的 D8**（EXE 图标 / 桌面快捷方式 / 资源管理器 / 任务栏 / 应用内 15px 位）—— 门禁绿 ≠ 产物里就是新图标
- **正式包重建后** → 旧产物的指纹一律作废（§2.3 / §2.4 的作废说明），**以重建后实测为准**
- **`apps\desktop\scripts\installer.nsh` 改动（NSIS 自定义安装脚本）** → **必须重跑 G-2 专项**（`powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\g2\verify-g2-legacy-cleanup.ps1`）+ **D1~D6 整条** + **D7-1~D7-3**。⚠️ **理由**：G-2 挂在 `customInit` 钩子上、**在写任何新文件之前执行**，改它会改变**安装阶段的时序**，因此**不能只跑 G-2 一项** —— 装完之后机器上是什么状态（注册表 / 安装目录 / 旧卸载项 / 用户数据）都可能变
- **`release.mjs` 的 `nsis.include` / `customInclude` / `include` 接线改动** → 同上（G-2 的入口就在这里接进安装包）
- **改 G-2 的「已知旧键」集合或 `DisplayName` 前缀匹配规则** → 除专项外，**必须额外确认新版自己的卸载项不会被误删**（G-2 的 W4-6 断言覆盖这点）。⚠️ **已知语义失真**：`installer.nsh` 里保护「新版自己」的守卫读的是键名 `dev.hhai.studio`，而 electron-builder 实际写的是 `UUID.v5(appId)` = `3a001937-0365-5e5f-b76f-9e0bda403bae` → **该守卫永不命中**，日志恒显示「a first install」（行为仍安全，见 §2.5 的 OBS-G2-01）
- **改迁移入口链（`migrate-t1.mjs` / `migrate-library.mjs` / `migrate-openfilm-data.mjs` / `迁移上游数据.cmd`）** → **必须重跑 D7-2（dry-run 零写盘）与 D7-3（失败分支 exit 7 透传）**，并确认 `tools\migrate\` 五件仍与打包源逐字节一致
- **真实上游机器的 W4（上游 OpenFilm 装在 HKLM 的那台）** → 本轮只覆盖了 HKCU 假旧态的逻辑（§2.5 第六节）；**G-2 按设计不处理 HKLM 全用户安装**，该场景必须另找机器实跑
- 根 `package.json` / `pnpm-lock.yaml` → 影响 1.2、1.5
- 任何 `pnpm install` 之后 → 至少重跑 1.5.1 / 1.5.3 / 1.5.4
- **任何 i18n 词包改动**（`studio/ui/src/i18n/*.ts`、`desktop/chat/src/i18n/locales/*.ts`、`desktop/src/i18n/*.mjs`）→ **必须重跑 1.7.1**；只改聊天端词典时跑 **1.7.5** 即可
- **改了 Studio 的鉴权 / 运行锁 / studioHome 逻辑**（`flavor.mjs` 的 `studioHome`、`run.json` / `key` 的写入位置、鉴权中间件）→ 必须重跑 **1.6.2 / 1.7.7**，确认「**自动取 key**」这条路仍然走通（`Resolve-StudioKey` 依赖 `run.json` 的 `origin` 端口与 `key` 字段、以及 `~\.hhai-studio*` 下的 `key` 文件）。⚠️ **改了运行锁的字段名或路径而不改门禁，会让 1.7.7 从 PASS 退化成 SKIP**（不会误红，但会失去实机判定能力）
- **任何用户可见文案改动**（错误提示、菜单项、设置页文案、CLI 输出、诊断包名、报错信息）→ **必须重跑 1.7.2**
- **任何内部标识符改名**（键名、provider id、包名、`product` 字段、localStorage key、CSS 类名、路径）→ 1.7 的白名单需要同步更新，否则会误报
- **`agent-skills.mjs` 的 `isOurs` 判定式**或 **`skills/openfilm/SKILL.md` 的 description** → 必须**成对**修改，否则官方技能会被当作社区技能（权威口径 §4 关键耦合）
- **G1 修复后（运维部署）** → 必跑 `flavor.test.mjs` 与 `release-guard.test.mjs`（v6 §10 指定），再重跑本脚本，确认 **1.3.11 转 PASS、退出码回到 0**
- **T1 迁移脚本落地后（架构师 + 桌面端开发）** → 需验证幂等性（连跑两次结果一致）、只复制不删源（源目录内容不变）、可重跑；**本脚本已新增 1.8 做轻量核对**（manifest 存在 + 新库有项目），重量级 hash 仍由脚本单测与正式包实机复核承担
- **`packages/openfilm/studio/server/server.mjs`（`/api/desktop` 路由、`desktopInstaller`）或 `studio/ui/src/components/DesktopDialog.tsx`（下载按钮 / 平台文案）改动** → **必须重跑 1.7.6**（静态 + 实机两部分都要），否则「下载入口回落上游」这类问题会静默回归
- **`packages/openfilm/studio/ui/src/lib/providers.ts`（`PROVIDER_SITES`）或设置页组件改动** → 必须重跑 **ADV-15**（D-04 盲区：设置界面可见上游域名）；订正域名后该项会自然转 PASS
- **`packages/openfilm/bin/openfilm.mjs`（CLI 帮助文案）改动** → 必须重跑 **1.7.2**（该文件在 1.7.2 的固定清单内，**不再有豁免**），任何指向旧目录的路径示例都会直接判 FAIL
- **阶段2「服务解耦」任一改动** → 会触及 `providers\common.mjs` / `account.mjs` / `library.mjs` / `openfilm-agent.mjs` 等**服务端与 agent 侧文案**，必须重跑 **1.7.2**；若顺带改了用户可见的账号/余额/服务措辞，需同步 v6 §2.4 过渡期说明的移除情况

**CI 接入建议**：把脚本作为品牌门禁挂在 PR 检查里。1.7 是纯静态扫描、不需要启动应用，可以单独跑；1.6 需要运行中的实例，建议放到夜间流水线或人工验收环节。
> ⚠️ **1.7.7 与 1.8 的例外**：1.7.7 的实机部分需要运行中的 Studio（未传 `-StudioPort` 时记 SKIP；**Studio 不可达时也记 SKIP**，可达性由 1.6 判定）；1.8 依赖 `~\.hhai-studio` 目录（不存在时记 SKIP）。**CI 上跑纯静态时这两项不会误红**，但也覆盖不到运行时问题 —— 发布前仍需带 `-StudioPort` 跑一次完整门禁。1.7.6 是纯静态项，任何机器上都会判定。
**当前门禁状态（2026-11-17 13:4x 实跑）**：核心 **56** 项 = **54 PASS / 0 FAIL / 2 WARN**（WARN = 1.7.4 代码标识符，按口径 ③ 留阶段2；**1.9.6 docs 矢量版待补，按口径只 WARN**），附加风险 **12** 行 = **6 PASS / 6 WARN**，**退出码 0**，可直接作为 CI 阻断条件。（原文此处曾记「52 项 = 50 PASS / 0 FAIL / 2 WARN」，那是 **1.10 落地前**的历史状态，**勿据旧文判断当前项数**；「1.3.11 为 FAIL、退出码 1」是 G1 修复前的历史状态，已于 12:50 转绿；「46 项 / 1 WARN」是 1.9 落地前的历史状态。）
> **本轮新增的回归要求（正式包维度）**：§2.4 的 **D1~D8** 矩阵（新增 **D8 = 图标核对：安装包 EXE 图标 / 窗口图标 / 应用内展示位 = R1**）应与 §2.3 的 D1~D7 一并**固化为发布前 checklist** —— **D8 是「图标真的进了包」的最后一环**，与门禁核心项 1.9（仓库侧哈希一致性）配套，缺一不可：**门禁绿只证明仓库里是对的，不证明产物里是对的**。
> **正式包实机复核清单（发布前 checklist，阶段2 沿用）**：① 包内 **4747 兜底残留**扫描（`app.asar` + `app.asar.unpacked` **两处都要扫** —— `studio/` 服务端不在 `app.asar` 内）；② 实机确认监听端口 = release flavor 端口（4748）且上游 4747 空置；③ 实机确认运行锁落在 `~\.hhai-studio\run.json` 且 `~\.openfilm` **逐字节未改**；④ 退出后 `run.json` 自清理、端口释放、与 dev 实例共存；⑤ **D8 图标六位核对**（EXE / 快捷方式 / 资源管理器 / 任务栏 / 窗口 / 应用内 15px）。⚠️ **静默安装必须显式带 `/D=<目标路径>`**（NSIS 会沿用注册表里记忆的旧安装目录，见 §2.4 的方法论留档）。
**本轮新增的回归要求（正式包维度，脚本尚未覆盖）**：阶段2 改动凡触及**打包产物**（`release.mjs`、`flavor.mjs`、`agent-env.mjs`、`studio/client.mjs`、`studio/server/main.mjs`、`studio/server/server.mjs`、`projects.mjs`），除重跑本脚本外，**必须再做一次正式包实机复核**：① 正式包内 **4747 兜底残留**扫描（`app.asar` + `app.asar.unpacked` **两处都要扫** —— `studio/` 服务端不在 `app.asar` 内）；② 实机确认监听端口 = release flavor 端口（4748）且上游 4747 空置；③ 实机确认运行锁落在 `~\.hhai-studio\run.json` 且 `~\.openfilm` **逐字节未改**；④ 退出后 `run.json` 自清理、端口释放、与 dev 实例共存。本轮把这套流程做成了 §2.1 的 D1~D6 矩阵，**建议固化为发布前 checklist**（对应架构师 §13 的发布前检查清单）。
