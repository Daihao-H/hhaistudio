# 产品设计说明 · HHAIStudio v04 批次（视频复刻白标深化 + 音频域删减 + 本地模型管理）

> 产出：产品设计师 简宜用 ｜ 日期：2026-11-17 ｜ 状态：**已按用户 5 项拍板定稿**
> 依据：`deliverables\software-company\REQ-v04-batch-2026-11-17.md`（F-001~F-201、异常场景 21 条、A-01~A-13）
> 拍板执行口径：① OpenFilm 字样全线移除（含设置页 3 处账户链接，上一批 D-04 作废）② steps 报错仅写提交前钳制规则、无新增界面 ③ `F:\HHMXK` 为出厂默认值可改、可添加任意文件夹 ④ 删分类=删前端入口与词条引用、底层组件/API 保留在代码但不被引用（服务端 API 本体去留标记给 Phase 3 架构师裁定）⑤ 纯音乐 = 单选「纯音乐/带人声」，纯音乐时隐藏歌词框、请求不带 lyrics 字段，默认「带人声」
> 本文档只定义界面与交互，不定技术方案、不写代码。所有位置均经 grep/通读核实（文件:行号以当前工作区为准；`*.bak-*` 备份文件一律不在改动范围）。

---

## 1. 信息架构变化总览

| 模块 | 变化 | 涉及文件 | 对应功能 |
|---|---|---|---|
| 素材库抽屉 · 音乐页签 | 曲库次 tab 删除，只剩 AI 音乐工作台；新增「纯音乐/带人声」单选 | `LibraryDrawer.tsx:159-160`、`sfx/AiGeneratePanel.tsx:209-220` | F-104 |
| 素材库抽屉 · 侧栏分类 | 13 分类删【音效】【本地音效】两条 → 11 分类 | `LibraryDrawer.tsx:43` | F-105 |
| 素材库抽屉 · 音效页签 | 整个音效分类入口删除（连带次 tab「我的音效」） | `LibraryDrawer.tsx:39,88,158-162,591-604` | F-105 |
| AI 音效工作台 | 右侧/顶部模式条中【复刻】选项删除，音效只剩「生成」 | `audio/AudioWorkbench.tsx:69,346` | F-106 |
| 转场栏目 | 侧栏【社区】分组行、【投稿素材】链接、来源 chips 中的【社区】chip 删除 | `LibraryDrawer.tsx:567,568-569,637` | F-102 |
| Logo 弹窗 · 菜单 | 设置菜单下方【社区】入口（含二级弹层）整块删除 | `AppMenu.tsx:150-155,157-169` | F-103 |
| 设置 · 智能体 / 服务 | HHAIStudio 账户弹窗 2 处 openfilm.dev 链接 + 服务商官网链接删除 | `settings/AgentsSection.tsx:438`、`settings/OpenFilmAgentDialog.tsx:61-62`、`settings/ProvidersSection.tsx:136,146` | F-107 |
| 视频复刻技能页/列表 | 文案中 OpenFilm 字样渲染层覆写为 Replicate 表述 | `components/SkillPage.tsx:31-37`（useSkillWords 覆写点）；文案源 `~/.hhai-studio/skill-catalog/openfilm/replicate@eef1ee5e…/openfilm.json:15-26` | F-101 |
| 设置 → 服务 → 本地服务卡片 | 新增「模型根目录」区块（根目录 + 添加文件夹 + 已添加列表 + 模型下拉） | `settings/LocalModels.tsx`（LocalModelsDialog 卡片顶部新 section） | F-201 |
| AI 音效面板 steps | 无新增界面；提交前钳制规则固化 | `sfx/AiGeneratePanel.tsx:96,228-233` | F-002 |

页面树不变：无新增页面、无页面消失，全部改动发生在抽屉/弹窗/面板内部。

---

## 2. 用户流程

### 流程 1：AI 音乐生成（F-104 + 拍板 5）
主路径：素材库抽屉 → 音乐页签 →（直接进入 AI 工作台，无次 tab）→ 选「带人声/纯音乐」→（带人声：可选填歌词）填描述 → 点生成 → 运行态提示 → 完成 → 试听/加入时间线
异常分支：
- 未打开项目 → 生成按钮禁用 + 「先打开一个项目」提示（沿用现有 `aiAudio.noFolder` 逻辑，`AiGeneratePanel.tsx:249`）
- localStorage / 会话残留次 tab 旧值 `'library'` → 一律按 `'ai'` 渲染（渲染条件只认 `'ai'`，见 §4.2 P-001）
- 选「纯音乐」后歌词框隐藏、请求体不含 `lyrics` 键；style 必填提示不变（Yue2 引擎要求，前端不代填）
- 生成失败 → 失败态面板显示错误原文（现状 `AiGeneratePanel.tsx:280-284`），可改参数重试

### 流程 2：AI 音效生成（F-002 + F-106）
主路径：素材库抽屉 →（音效分类已删，音效 AI 工作台仅可从既有调用点进入）→ 模式条只剩「生成」→ 填描述/时长/steps → 生成
异常分支：steps 空白/非数字 → 提交前钳制为 8（1–8 区间钳制，见 §4.5）；无本地模型 → 「没有可用模型」引导去设置（现状 `aiAudio.noModel`/`aiAudio.goSettings`，`AiGeneratePanel.tsx:243-248`）

### 流程 3：本地模型选择（F-201）
主路径：设置 → 服务 → 本地服务卡片 → 模型根目录区块 → 查看/修改根目录 →（可选）添加文件夹 → 扫描入列 → 模型下拉选中某模型 → 在音乐/音效面板生成时使用该模型
异常分支（对应 REQ §7.3）：
- 根目录不存在/盘符不存在/无权限 → 下拉空 + 「根目录不可访问，请检查路径」；不白屏不静默
- 根目录存在但无合法模型 → 下拉空 + 引导文案（如何放置模型/如何添加文件夹）
- 添加的文件夹不含合法模型 → 行内报错「该文件夹不含可用模型」，不加入列表、已选状态不变
- 路径非法/超长/网络盘 → 拦截 + 明确提示，无未捕获异常
- 添加同一文件夹两次 → 列表去重，同路径只出现一条
- 生成时模型文件被移动/删除 → 生成失败 + 中文错误（含模型名），可重新选择，无僵尸任务
- 重启后 → 根目录/已添加文件夹/所选模型持久化；所选模型目录消失时回落默认并提示

### 流程 4：配音（F-003，无界面变化）
主路径：素材库抽屉 → 配音页签 → 「AI 配音」→ `AudioWorkbench domain="tts"` 渲染（`LibraryDrawer.tsx:608` 条件已在）。设计无改动；`SHOWN.audio` 补全 `voice` 默认值 `'ai'` 的兜底由 Phase 3 按 REQ F-003 执行。

---

## 3. 页面清单（本轮涉及面）

| 页面ID | 页面名 | 对应功能ID | 入口 | 跳转目标 |
|---|---|---|---|---|
| P-001 | 素材库抽屉 · 音乐页签（AI 工作台） | F-104 | 左侧抽屉 → 音乐分类 | 生成结果 → 时间线/试听 |
| P-002 | 素材库抽屉 · 侧栏分类（11 分类） | F-105 | 左侧抽屉常驻侧栏 | 各分类面板 |
| P-003 | AI 音效工作台 | F-002/F-106 | 既有调用点（音效分类删除后为保留组件） | 同 P-001 |
| P-004 | 素材库抽屉 · 转场栏目 | F-102 | 侧栏 → 转场 | 转场加入时间线 |
| P-005 | Logo 弹窗菜单 | F-103 | 左上角 Logo | 设置弹窗 |
| P-006 | 设置 · 智能体/服务弹窗 | F-107/F-201 | P-005 → 设置 | 账户/服务卡片 |
| P-007 | 视频复刻技能页/发现列表 | F-101 | 素材库抽屉 → 技能 → Discover/已安装 | 技能详情页 |
| P-008 | 设置 → 本地服务卡片（模型根目录区块） | F-201 | P-006 → 服务 → 本地服务 | 模型下拉 → 生成面板 |

---

## 4. 页面详情（逐页）

### 4.1 删除项清单（精确到组件与入口）

#### D-01 视频复刻文案 OpenFilm 字样（F-101）

先说结论：**前端组件 SkillPage.tsx / SkillsPane.tsx 中 grep 到的 OpenFilm 全部是代码注释**（SkillsPane.tsx:3、7、43、95、101；SkillPage.tsx:6、20、148、156、188），**用户可见面 0 命中**，注释不属判据范围、不强制改。真正的用户可见 OpenFilm 文案在技能目录元数据里：

| # | 位置 | 现文案（zh-CN） | 处理 |
|---|---|---|---|
| 1 | `~/.hhai-studio/skill-catalog/openfilm/replicate@eef1ee5e…/openfilm.json:16`（summary.zh-CN） | 「给它一条视频，在 OpenFilm 里重做一遍：可以逐帧一模一样，也可以换成你的内容。」 | 渲染层覆写（见下） |
| 2 | 同文件 `:22`（details.zh-CN） | 「…它会：在 OpenFilm 里把它重新做出来，每个时刻都对上（实测，不是估）；做出来的每一部分你都能再改。」 | 渲染层覆写（见下） |
| 3 | 同文件 `:15,17-19,23-26`（en/ja/ko/es 的 summary/details） | 各语言含 "OpenFilm" | 不改（中文-only 产品，zh-CN 为主判据；其他语言词面留存于数据层，用户不可见） |

**覆写方案（设计裁定）**：文案源来自上游 GitHub 技能目录，随目录刷新会被覆盖；且铁律不删改 `~\.hhai-studio\`。因此在渲染层覆写——`useSkillWords`（`SkillPage.tsx:31-37`，SkillsPane 与 SkillPage 共用）对 `uid === 'openfilm/replicate'` 应用覆写表，zh-CN 词面替换为：

- summary：`给它一条视频，用 Replicate 视频复刻重做一遍：可以逐帧一模一样，也可以换成你的内容。`
- details：`适合：看到一条喜欢的视频，想做一条一模一样的，或者做一条自己的同款。\n它会：用 Replicate 视频复刻把它重新做出来，每个时刻都对上（实测，不是估）；做出来的每一部分你都能再改。`

标题（zh-CN「视频复刻」）已是干净表述，不动。uid/repo 等内部标识符按口径③不改。
⚠️ **标记给 Phase 3 架构师**：若架构师选择在服务端 catalog 读取层覆写（`skill-catalog.mjs`），前端覆写表可下沉，二选一；设计按前端覆写表执行。

**连带影响**：无死键（覆写不经过 i18n 词包）；`skill-catalog.test.mjs:91` 断言 uid `openfilm/replicate` 不受影响（不改 uid）。

#### D-02 转场栏目【社区】【投稿素材】（F-102）

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| 1 | `LibraryDrawer.tsx:567`（SideLine） | 当转场库存在 `community` 分组时渲染「社区」行（文案 `assetDrawer.source_community`，zh-CN.ts:1052） | 转场分类下过滤 `g.id === 'community'` 分组 |
| 2 | `LibraryDrawer.tsx:568-569`（a 链接） | 选中社区分组时显示「投稿素材」链接（`assetDrawer.contributeAssets`，zh-CN.ts:1053；指向 github.com/openfilm/library/CONTRIBUTING.md） | 转场分类下不渲染（条件加 `cat !== 'transition'`） |
| 3 | `LibraryDrawer.tsx:637`（`<SourceChips>`） | 来源 chips：官方/社区/我的（社区 chip 文案 `assetDrawer.source_community`） | 转场分类下传入的 `sources` 过滤掉 `'community'` → 只剩官方一种来源 → `SourceChips.tsx:17`（`sources.length < 2 return null`）整行自动消失，**无需空态** |

删除后转场栏剩余：侧栏「收藏」行 + 「库」分组树（官方全部分组）+ 列表 + 试听；无占位说明（三个入口都是辅助过滤，主列表不受影响）。
**范围边界**：本条只删**转场分类**内的社区入口；文字/贴纸/特效等其他分类的社区分组与 chips **保留不动**（D6 默认推进方式：按"转场页签内"判定）。`SourceChips.tsx` / `SourceBadge.tsx` 组件本体保留（其他分类仍在用，词条 `assetDrawer.source_community`/`contributeAssets` 不变死键）。
**连带影响**：无死键、无 unused import（组件与词条仍有其他引用面）；转场项角落的社区来源角标（SourceBadge）不在用户点名范围，保留。

#### D-03 Logo 弹窗设置菜单下【社区】入口（F-103）

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| 1 | `AppMenu.tsx:150-155` | 菜单第二行【社区】按钮（`appMenu.community`，zh-CN.ts:22；Users 图标 + ChevronRight） | 整行删除 |
| 2 | `AppMenu.tsx:157-169` | 社区二级弹层（官方社区 `appMenu.officialCommunity` zh-CN.ts:26 + 社交图标 + 微信复制） | 整块删除 |

删除后菜单只剩【设置】一行（`AppMenu.tsx:147-149`），无空态、无占位——菜单本来就是两行，剩一行不空。
**连带清理（noUnusedLocals，上一批 S2-1 教训）**：
- `AppMenu.tsx` 内：`Users`、`ChevronRight`、`SocialLogo` 图标 import；`communityTrigger`/`openCommunity`/`hideCommunitySoon`/`closeCommunity`/`position`/`community` 状态与 handlers；`communityChannels`、`CREATOR_HANDLE`、`socials`、`weChat`、`chinese`（仅社区弹层引用，需开发逐一核实是否仍被其他分支引用）。
- `lib/brand-links.ts`：`communityChannels`、`community.discussions`、`CREATOR_HANDLE` 等导出若变 0 引用 → 删除导出（`brand-links.ts:17-20,77` 附近）。
- **测试用例失效**：`brand-links.test.ts:17`（community.discussions 断言）、`:25`（communityChannels 断言）→ 同步删除或改写断言。
- `zh-CN.ts:22`（appMenu.community）、`:26`（appMenu.officialCommunity）变死键；`appMenu.social.*`、`appMenu.weChat*`、`assetDrawer.byCommunity`（zh-CN.ts:38）为**死键候选**（以 Phase 3 实际 grep 引用为准）。

#### D-04 AI 音乐页曲库 tab 与曲库列表（F-104）

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| 1 | `LibraryDrawer.tsx:159-160` | music 分支次 tab `[['ai', musicAi], ['library', musicLibrary]]` | 只留 `[['ai', musicAi]]` |
| 2 | `LibraryDrawer.tsx:578-587` | 次 tab 条渲染 | 单元素时不渲染整条 tab 条（加 `length > 1` 或 music 分支返回 null）——AI 音乐页签不再显示 tab 条 |
| 3 | `LibraryDrawer.tsx:610-622` | music 非 ai 分支：曲库列表 + 「AI 生成」按钮 + 未开项目提示 | 随分支删除成死代码 → 连带清理 |
| 4 | `LibraryDrawer.tsx:88`（SHOWN.audio.music）、`:227`（pickAudioTab） | `'ai' \| 'library'` | 类型收窄为 `'ai'`；渲染与 pick 只认 `'ai'`，残留 `'library'` 值一律按 `'ai'` 表现（回落兜底） |

删除后音乐页签：直接渲染 `AudioWorkbench domain="music"`（`LibraryDrawer.tsx:606` 不变）。
**死键**：`audioWork.tab.musicLibrary`（zh-CN.ts:3022）→ **保留词包不删**（拍板 4：词条保留、门禁 143 基数不动）。
**连带影响**：`audioWork.openProject`（zh-CN）在 `:620` 的引用随死代码清理——需核实该词条是否仍被别处引用（候选死键）；曲库列表数据层（lib/library music 索引）不动，仅渲染路径断开。

#### D-05 素材库侧栏【音效】【本地音效】分类（F-105）

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| 1 | `LibraryDrawer.tsx:43` | `CATEGORIES` 13 条：media, skill, template, captions, voice, **sound, sfx**, music, text, sticker, filter, effect, transition | 删 `sound`、`sfx` → 11 条 |
| 2 | `LibraryDrawer.tsx:39` | `type Category = … \| 'sfx' \| LibraryCategory` | 收窄（'sfx' 移除；'sound' 来自 LibraryCategory，需同步核实 lib/library-categories 侧的类型与排列配置） |
| 3 | `LibraryDrawer.tsx:88`（SHOWN.audio.sfx）、`:158`（audioCat）、`:161-162`（sfx 次 tab）、`:226-229`（pickAudioTab）、`:576`（data-studio-host-panel 条件）、`:591-604`（sfx 渲染分支） | 音效整套次 tab + 面板 | 全部清理成死代码 → 连带清理 |
| 4 | `LibraryDrawer.tsx:36`（SfxLibraryPanel import） | 我的音效面板引用 | **import 必删**（noUnusedLocals）；组件文件本体 `sfx/SfxLibraryPanel.tsx` **保留不删**（拍板 4：保留在代码里但不被引用） |

删除后侧栏 11 分类：媒体、技能、模板、字幕、配音、音乐、文字、贴纸、滤镜、特效、转场。
**回落兜底（REQ §7.2 已核实路径）**：`shownCat` 残留 `sound`/`sfx` → `LibraryDrawer.tsx:146`（`categories.includes(shownCat) ? shownCat : 'media'`）自动回落媒体，不报错不白屏；`SHOWN.audio.sfx` 残留值无渲染面。
**死键**：`audioWork.tab.sfxAi`（zh-CN.ts:3023）、`audioWork.tab.sfxMine`（zh-CN.ts:3024）→ 保留词包。
**标记给 Phase 3 架构师**：服务端 `/api/sfx-library` API 本体与 `local-models` 音效 verb 均不动（底层保留）；若架构师裁定 API 一并下线，需同步更新 REQ Out-of-Scope 行，设计不阻塞。

#### D-06 AI 音效面板【复刻】选项（F-106）

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| 1 | `AudioWorkbench.tsx:69` | `MODES.sfx` 含 `{ id: 'remix', word: 'remix', kind: 'sfx', purpose: 'reference', verb: 'sfx', mode: 'clone', live: true }` | 删除该行 → 音效模式条只剩「生成」（面板模式条在顶部，音效域内即用户所说"右侧选项"，同一控件） |
| 2 | `AudioWorkbench.tsx:346` | `mode.id === 'remix' && domain === 'sfx' ? 'sfxRemix' : mode.id` 特判 | 随删 → 清理 |

**回落兜底**：`LAST_MODE`（`AudioWorkbench.tsx:78`，模块级）残留 `'remix'` → `:125`（`modes.find(...) ?? modes[0]`）自动回落「生成」，无残留问题。
**范围边界**：音乐域的复刻/续写/转风格（`AudioWorkbench.tsx:63-65`）**保留**（用户只点名音效面板）。
**死键**：`audioWork.about.sfxRemix`（zh-CN.ts:3057）→ 保留词包；`audioWork.mode.remix`（zh-CN.ts:3030）仍被音乐域使用，**不是死键**。

#### D-07 设置页 3 处 openfilm.dev 链接（F-107，拍板 1：D-04 作废）

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| 1 | `settings/AgentsSection.tsx:438` | HHAIStudio 账户弹窗操作区「查看账户」按钮（`SettingsLinkButton href={BRAND.accountUrl}`，label `settings.providers.account`） | 整按钮删除 |
| 2 | `settings/OpenFilmAgentDialog.tsx:61-62` | 账户弹窗身份区网站标签（`website={{ href: BRAND.siteUrl, label: BRAND.site }}`） | `website` prop 传 `undefined`——`DialogIdentity.tsx:9,18` 已是可选 prop，不传即整行不渲染，无空态 |
| 3 | `settings/ProvidersSection.tsx:136,146` | 服务商卡片官网链接（`PROVIDER_SITES[provider.id]`，openfilm 项 = openfilm.dev，`brand-links.ts:12`） | `provider.id === 'openfilm'` 时不传 website；**其他服务商官网链接保留** |

**空态方案（拍板要求明确）**：三处均为**元素级删除、不留占位、无空态**。理由：三处都是辅助链接，各自区块的主操作（连接/断开、模型排序、服务商连接状态）完整保留，删除后不产生空白区块；充值/账户直达不保留是拍板接受的 Q1 暂缓期代价，不设替代指引文案（避免自创需求）。
**连带影响**：`BRAND.accountUrl`、`BRAND.site`/`siteUrl` 若变 0 引用 → `lib/brand-links.ts:12` 附近导出连带清理（测试 `brand-links.test.ts:10-12,22` 断言同步处理）；`settings.providers.account` 词条为**死键候选**；ADV-15 门禁 WARN 口径随 D-04 作废（门禁判据更新由 Phase 5 QA 按 F-107 豁免清单执行）。`ProviderMark id="openfilm"` 图标、provider id、`saveOpenFilmModels` 等内部标识符按口径③不改。

### 4.2 P-001 音乐页签（AI 工作台）

- 布局：顶部模式条（生成/复刻/续写/转风格，`AudioWorkbench.tsx:354-359`）+ 模型条 `AudioModelBar`；主体为生成表单（`AiGeneratePanel`，`AudioWorkbench.tsx:371-373` panel 分支复用）。
- **新增：纯音乐/带人声单选**（拍板 5）：

| 项 | 规格 |
|---|---|
| 位置 | `AiGeneratePanel.tsx`，`verb === 'music'` 分支内，置于「生成时长」行（:196-207）之后、「歌词」标签（:211）之前 |
| 控件形态 | 单选组：两枚 pill 按钮（样式沿用 `AudioWorkbench.tsx:354-359` 模式条 pill 风格），互斥，`role="radiogroup"` + `aria-checked` |
| 字段 | `vocalMode: 'vocal' \| 'instrumental'`；默认 `'vocal'`（带人声，与现状一致、老用户无感）；不持久化，面板卸载即复位默认 |
| 两态文案 | 「带人声」（vocal）/「纯音乐」（instrumental） |

**联动状态表**：

| 选中态 | 歌词输入框 | 请求体 lyrics 字段 | style 字段 |
|---|---|---|---|
| 带人声（默认） | 显示（可选填；空则不带 lyrics，维持 `AiGeneratePanel.tsx:149` 现状） | 歌词非空时携带 `lyrics` | 用户填写时携带（Yue2 必填提示文案 `aiAudio.styleNeeds` 不变） |
| 纯音乐 | **隐藏（不渲染，非禁用置灰）** | **不携带（键不存在，非空值）** | 同上，仍显示仍可填 |

请求参数对照（可观测变化，对应 A-08）：纯音乐请求体 `JSON.stringify(body)` 中无 `lyrics` 键；带人声 + 歌词非空则有。引擎侧无 instrumental 专用参数（主理人已实测 `--help`），本设计不加任何新参数。
- 操作：生成（禁用条件：无描述或无项目，`AiGeneratePanel.tsx:258` 不变）、取消（运行中）。
- 状态：加载（模型列表未读时下拉显示唯一默认模型，`:28-32` ALONE 机制不变）/ 空（`absent` 无模型引导，:243-248）/ 错误（失败面板 :280-284）/ 运行中（阶段提示 :266-273）。

### 4.3 P-002 素材库侧栏

- 布局：常驻侧栏分类列表（渲染 `arrangedCategories(CATEGORIES, …)`，`LibraryDrawer.tsx:143`）。
- 字段：11 分类（删 sound/sfx 后），用户自定义排序（`useLibraryArrangement`）含被删分类时自动过滤（`arrangedCategories` 过滤 + `:146` 回落，REQ §7.2 已实测兜底路径）。
- 状态：无新增状态；被删分类的持久化值回落「媒体」不报错（A-09）。

### 4.4 P-004 转场栏目 / P-005 Logo 弹窗 / P-007 视频复刻页

- P-004：见 D-02，无其他字段变化。
- P-005：见 D-03，菜单剩【设置】一行，键盘导航（ArrowUp/Down，`AppMenu.tsx:100-106`）在单行时自然退化，无需特判。
- P-007：技能卡与详情页照常渲染 `useSkillWords` 结果；覆写表命中 `openfilm/replicate` 时展示 Replicate 表述；Discover 目录刷新后覆写仍生效（覆写在渲染层，不依赖缓存内容）。

### 4.5 P-003 音效工作台 steps 提交前钳制（拍板 2，无新增界面）

- 输入框：`AiGeneratePanel.tsx:228-233`（type=number，min=1 max=8）；onBlur 钳制已在（:231）。
- **提交前兜底规则（固化）**：点击生成时按 `Math.min(8, Math.max(1, Math.round(Number(stepsText) || 8)))` 计算提交值——空字符串/非数字/NaN 一律按 8 提交，永不发送空白 steps 字符串（现状 `:96` 计算已满足，设计将其确认为提交路径唯一取值点：请求体 `:147` 只允许用该钳制结果）。服务端 VERBS default 补齐由 Phase 3 承担（REQ F-001/002 动作①），前端不感知。
- 报错呈现：引擎/服务端错误原文显示在失败面板（:280-284），不新增文案。

### 4.6 P-006 / P-008 设置 → 服务 → 本地服务卡片（模型根目录区块，F-201）

**位置**：`LocalModelsDialog` 卡片（`settings/LocalModels.tsx:65-105`），新 section 置于卡片介绍语（:76）之后、按用途分组的模型列表（:77-102）之前。复用现有 `Card`/`SettingsButton`/`settingsError` 样式体系。

**字段规格**：

| 字段 | 类型 | 必填 | 校验/取值 | 默认值 |
|---|---|---|---|---|
| 模型根目录路径 | 只读文本展示 + 「修改」按钮 | 是 | 系统文件夹选择对话框选定的绝对路径；非法/超长/不可读 → 报错不保存 | `F:\HHMXK`（出厂默认；用户可改，**不锁子目录**，拍板 3） |
| 添加文件夹按钮 | 按钮 | — | 追加任意本地文件夹（`api.pickFolder`，`api.ts:160`，已有能力）；与根目录重复 → 提示已存在；与已添加项重复 → 去重 | 无 |
| 已添加文件夹列表 | 路径行 × N + 「移除」 | — | 每行展示绝对路径；移除即时生效并重扫下拉 | 空 |
| 模型下拉选择器 | select（分组） | 是 | 分组 A「内置与已下载」= 现有 `useLocalModels` 列表；分组 B「本地文件夹」= 扫描根目录 + 已添加文件夹所得合法模型 | 根目录扫描结果第一项；重启后恢复上次选择（持久化），所选目录消失回落默认并提示 |

**与现有 local-models 下载机制的关系（并存）**：现有 `LocalModel` 已有 `external` 语义（权重在本机找到、无需下载，`lib/local-models.ts:26-27`）。本地文件夹模型走同一通道呈现：下拉内以来源后缀区分——已下载模型显示「已下载」，文件夹模型显示「本地文件夹」+ 所在文件夹名；选中文件夹模型后，生成请求（`/api/local-models/generate` 的 `model` 参数，`AiGeneratePanel.tsx:147`）指向该目录模型，服务端日志可观测（对应 A-11③）。已下载模型的「安装/开关/卸载」交互（`LocalModels.tsx:90-99`）完全不变。

**交互状态表**：

| 状态 | 呈现 |
|---|---|
| 加载中（扫描根目录/文件夹） | 下拉显示「正在扫描模型…」占位项；「添加文件夹」按钮进入忙碌态（不可连点） |
| 空目录 / 目录不存在 / 盘符不存在 / 无权限 | 下拉空 + 灰字「根目录不可访问，请检查路径」；添加文件夹按钮仍可用 |
| 有值（扫描出 ≥1 模型） | 下拉列出全部（分组 A/B），当前选中项高亮 |
| 添加的文件夹不含合法模型 | 行内红字「该文件夹不含可用模型」，不加入列表，已选状态不变 |
| 路径非法/超长/网络盘 | 拦截 + 红字提示，无未捕获异常 |
| 生成时所选模型被移动/删除 | 生成失败 + 中文错误（含模型名），可重新选择，无僵尸任务（沿用生成失败面板） |
| 服务端整体异常 | 卡片底部 `hook.problem` 红字（`LocalModels.tsx:103` 现有机制） |

---

## 5. 公共组件清单

| 组件名 | 用途 | 复用页面 | 关键 Props / 备注 |
|---|---|---|---|
| AiGeneratePanel | 音乐/音效 AI 生成表单（含新增 vocalMode 单选） | P-001、P-003 | `verb`；新增内部态 `vocalMode`，仅 music 分支渲染 |
| AudioWorkbench | 音频工作台框架（模式条 + 模型条 + 表单 + 结果） | P-001、P-003、配音页签 | `domain`；MODES.sfx 删 remix |
| AudioModelBar | 模型状态条 | 三个音频域 | 不变 |
| AudioDropZone | 参考音频拖放 | 音乐复刻/续写/转风格、配音 | 不变 |
| SourceChips / SourceBadge | 来源过滤 chips / 角标 | 转场等分类 | 不改组件本体，转场入参过滤 |
| Card / SettingsButton / SettingsSwitch / SettingsLinkButton / settingsError | 设置页样式体系 | P-006、P-008 | 新区块复用；SettingsLinkButton 在 AgentsSection 的用例删除后若无他处引用 → 连带清理 import（候选） |
| DialogIdentity | 弹窗身份区 | P-006 各弹窗 | `website?:` 已可选，不传即不渲染 |
| **RadioPills（新增）** | 两态/多态互斥单选 pill 组 | P-001（纯音乐单选）；后续可复用 | `options: {id,label}[]`、`value`、`onChange`、`role="radiogroup"`；样式取 AudioWorkbench 模式条 pill（`AudioWorkbench.tsx:357`） |
| **ModelFolderSection（新增）** | 设置-服务模型根目录区块（路径展示/修改 + 添加文件夹 + 列表 + 下拉） | P-008 | `rootPath`、`extraFolders[]`、`onPickRoot`、`onAddFolder`、`onRemoveFolder`、`models`（分组 A/B）、`selectedId`、`onSelect`；内部状态表见 §4.6 |
| api.pickFolder | 系统文件夹选择（服务端已有） | P-008 | `api.ts:160`，SfxLibraryPanel/StorageGroup 已有同款用法可参照 |

---

## 6. 文案规范

### 6.1 新增界面文案（键名建议 + 中文值）

| 键名建议 | 中文值 | 用于 |
|---|---|---|
| `aiAudio.vocal.label` | 人声 | 单选组标签（可省，组前不加标签时用 aria-label） |
| `aiAudio.vocal.withVocals` | 带人声 | 单选项 1 |
| `aiAudio.vocal.instrumental` | 纯音乐 | 单选项 2 |
| `settings.local.rootDir.title` | 模型根目录 | 区块标题 |
| `settings.local.rootDir.change` | 修改 | 根目录修改按钮 |
| `settings.local.rootDir.addFolder` | 添加文件夹 | 添加按钮 |
| `settings.local.rootDir.remove` | 移除 | 列表行移除按钮 |
| `settings.local.rootDir.scanning` | 正在扫描模型… | 加载态 |
| `settings.local.rootDir.unreachable` | 根目录不可访问，请检查路径 | 根目录不存在/无权限 |
| `settings.local.rootDir.empty` | 根目录下暂无可用模型。把模型文件夹放进根目录，或点「添加文件夹」选择模型所在文件夹。 | 空目录引导 |
| `settings.local.rootDir.noModel` | 该文件夹不含可用模型 | 添加非法文件夹 |
| `settings.local.rootDir.duplicate` | 该文件夹已在列表中 | 重复添加 |
| `settings.local.rootDir.badPath` | 路径无效，请重新选择 | 非法/超长/网络盘 |
| `settings.local.rootDir.groupDownloaded` | 内置与已下载 | 下拉分组 A |
| `settings.local.rootDir.groupFolder` | 本地文件夹 | 下拉分组 B |
| `settings.local.rootDir.folderTag` | 本地文件夹 · {folder} | 文件夹模型条目来源标注（{folder}=文件夹名） |
| `settings.local.rootDir.missingAfterRestart` | 上次选择的模型所在文件夹已不存在，已恢复默认模型 | 重启回落提示 |

### 6.2 视频复刻覆写文案（不经 i18n 词包，渲染层覆写表）

见 §4.1 D-01：summary 与 details 两条 zh-CN 覆写值。

### 6.3 死键清单（保留词包不删，门禁 143 基数不动——拍板 4）

| 死键 | 原位置 | 成因 |
|---|---|---|
| `audioWork.tab.musicLibrary` | zh-CN.ts:3022 | D-04 曲库 tab 删除 |
| `audioWork.tab.sfxAi` | zh-CN.ts:3023 | D-05 音效分类删除 |
| `audioWork.tab.sfxMine` | zh-CN.ts:3024 | D-05 音效分类删除 |
| `audioWork.about.sfxRemix` | zh-CN.ts:3057 | D-06 音效复刻删除 |
| `appMenu.community` | zh-CN.ts:22 | D-03 社区入口删除 |
| `appMenu.officialCommunity` | zh-CN.ts:26 | D-03 社区弹层删除 |
| 死键候选（以 Phase 3 grep 引用定谳） | `appMenu.social.*`、`appMenu.weChat*`、`assetDrawer.byCommunity`（zh-CN.ts:38）、`settings.providers.account`、`audioWork.openProject` | D-03 / D-07 连带 |

明确**不是**死键：`audioWork.mode.remix`（音乐域在用）、`assetDrawer.source_community` 与 `assetDrawer.contributeAssets`（非转场分类仍在用）、全部 `settings.local.*` 现有词条。

---

## 7. 验收对照速查

| 设计条目 | 支撑验收 |
|---|---|
| D-01 覆写表 | A-04（zh-CN 词包 + 可见面 grep=0，豁免清单含 CLI 命令名 `openfilm open`/`openfilm skill add`——zh-CN.ts:162、:1039 属口径③豁免）、A-05 |
| D-02/D-03/D-07 | A-06、A-07、A-04 |
| D-04/D-05/D-06 + vocalMode | A-08、A-09、A-10 |
| ModelFolderSection | A-11（§7.3 六条异常逐一有状态定义） |
| steps 钳制固化 | A-01、A-02 的前端侧 |

## 8. 移交 Phase 3 的裁定项

1. **服务端 `/api/sfx-library` API 本体去留**（设计按"前端入口全清 + 组件/API 保留但不被引用"执行）。
2. **视频复刻文案覆写层级**：前端 `useSkillWords` 覆写表（本设计默认）vs 服务端 catalog 读取层覆写（`skill-catalog.mjs`）。
3. `SHOWN.audio.voice` 兜底补全（F-003 防御修复）与 `lib/library-categories` 侧 sound 排列配置的类型/清理核实。
4. `brand-links.ts` 无引用导出清理的最终清单（含测试断言改写）。
