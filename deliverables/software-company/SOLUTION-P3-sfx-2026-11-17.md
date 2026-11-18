# 技术方案 · HHAIStudio P3 音效库管理器 + 时间轴框选匹配音效

> **变更记录**：v1 初稿（本日早些，冻结 8 条接口契约 + 38 键）。**v2（本日，冻结线变更）**：主理人/用户拍板 §9 三项残留——**R-1 采纳**（`GET /api/sfx-library` 加 `sec`）、**R-3 采纳**（38 键为准）、**R-2 推翻**（"判 N/A/另立项"改为**本期接通真语义检索**）。v2 保留 v1 全部实测结论与 8 条接口契约，仅**增补**语义检索契约（§4.7 / API-NEW-02）并同步修正受影响的 §0.3/§1/§3.3/§6/§7/§8/§9/§10；由架构师本人执行并书面通知下游开发（§10 变更流程）。语义方案的实测前提修正见 §4.7.0。

## 0-v3 备案：开发期已裁定偏差（v3 · 文档一致性收口）

> 11 张开发卡全部完成并通过主理人独立核验。以下 7 笔偏差由主理人逐一裁定**接受**，由架构师按 §10 变更流程备案入册——备案即冻结，后续以本节为准；除备案 4 已就地修正 §4.4 笔误外，其余 v2 冻结内容不动，**与本节冲突处以本节为准**。

| # | 卡/来源 | 备案内容（裁定后口径） | 涉及冻结条款 |
|---|---|---|---|
| 备案 1 | U-302 赋能改动 | `sfx-library.mjs` 三处最小改动：① `writeDetailMany` 识别 `textEmbedding` 并**合并既有 detail**（互斥不覆盖音色指纹 `embedding`）——原 `setMany` 整条替换会丢弃/抹掉字段；② `readAnalysesByIds` 增加可选 `withTextEmbedding`（默认关闭，老调用零影响）；③ backfill 用 `upsertAnalyses`（同一 `writeAnalyses` 通路，批量） | §4.7.2 实现前提 |
| 备案 2 | passageOfLocal 前缀口径 | `passageOfLocal(asset)` 输出**自带 `passage: sound:` 前缀**，直接 embed **不再叠加**（与既有 `passageOf`→embed 惯例一致）。§4.7.2 中 `embed('passage: '+passageOfLocal(asset))` 的字面表述**以本备案为准** | §4.7.2 字面修正 |
| 备案 3 | U-303 实现细节 | ① `libraryPage` 保持同步，新增 async `libraryPageSemantic` + 路由分派（`semantic==='1' && q` 时走语义路径）——同一 GET、同参数、同响应，**0 新路由不变**；② 语义候选池 `readAnalysesByIds` **不带** `withEmbedding:true`（音色指纹不参与计算，等价且省内存）；③ 降级竞速超时 `SEMANTIC_WAIT_MS=2000`（热缓存实测 ~0.8s 内返回语义，冷下载本请求降级、后续请求自动恢复）；④ 语义测试 harness hermetic 化（`OPENFILM_HOME`/`OPENFILM_LIBRARY_CACHE` 指向 temp + 假 embedder，防止单测向真实用户目录发起 139MB 下载——必要的测试隔离，与 v0.4 方案 A 同理） | §4.7.2/§4.7.5 |
| 备案 4 | §4.4 契约笔误澄清 | §4.4 插入步骤原文 `mode:'place'` 在冻结的 `EditMode = 'insert'|'overwrite'`（`lib/timeline-edit.ts:791`）中不存在——属方案笔误；实际实现省略 mode 参数，交由既有 `switchesOf(readTimelinePrefs())` 决定（与 `addMedia`/`dropAsset` 全部既有插入路径一致）。**已就地修正 §4.4，勿扩枚举** | §4.4（已修正） |
| 备案 5 | U-202 浮层 props 补齐 | `SfxMatchPopover` 冻结 prop 表补 3 个可选 props（均向后兼容）：`selRect?: SelBox\|null`（选区视口像素矩形，缺省退化 anchor 定位）、`onRetry?: ()=>void`（缺省不显示重试）、`hearing?: {id, failed?}\|null`（缺省不亮播放态） | §5 公共模块表 |
| 备案 6 | 语义开关口径 | U-102（面板搜索）与 U-203（框选匹配）统一：**q 非空才传 `semantic:1`**；q 空走纯关键词+sec（避免空查询惊动 139MB 模型下载）。§4.7.5 的 `semantic` 参数口径以本备案为准 | §4.7.5 |
| 备案 7 | 真机证据入库 | U-302 真实下载 138,816,885 B / 180 s / cos=0.8886；U-303 真模型端到端语义排序反转（cos 0.9166）；U-203 真实栈插入帧对齐 4.733 s = 142×1/30 + 撤销 + 锁轨失败可恢复（17 条断言）。作为 §7 验收证据引用 | §7 |
| 备案 8 | 独立评审 MINOR · 降级条空结果判定 | `degraded` 判定用 `items.some(m => m.matchSource === 'keyword')`；**空结果页不显示降级条**（服务端确实降级了但列表为空）——裁定接受为已知边界，空态文案已含"换用关键词检索"引导，不另加逻辑 | §4.7.4 / P-003 浮层状态 |
| 备案 9 | 独立评审 MINOR · bootstrap 落点确认 | bootstrap 在 **ProjectView 内**（项目列表页不扫、进工程才扫），与 §4.6"渲染 `<ProjectView>` 的顶层组件"字面一致——**备案确认此即冻结口径**，项目级触发是预期行为 | §4.6 |
| 备案 10 | 独立评审 MINOR · sfxMatch.hint 死键 | `audioWork.sfxMatch.hint`（框选引导文案）按冻结键集落盘但暂无组件渲染位——按口径③风格**保留**（键留不渲染，动态派生门禁不受影响，39 键基数不变），后续接提示位时启用 | §6.2 键集 |
| 备案 11 | 复评 M-1 残留 · 扫描落定 30s 兜底 | 协调器为"轮询落定 + 30s 兜底"；仅"超大库 + 内容有变化 + 走库 >30s"的窄组合下兜底收口可能误报不可达——**接受为已知边界**。根治 = `GET /roots` 响应携带 scanning 状态（在"0 新增路由"冻结线内不做），**列为下批次契约修订候选**。无变化刷新经快速路径 touch 后首个 500ms 轮询即落定，不受影响 | §4.6 / E-P3-06 |
| 备案 12 | 复评 · sec=0 注释口径 | `match.ts:40` 注释称"≤0 拦 0 走边界公式不会 400"与事实不符（服务端 `sec<=0` 仍 400）；该路径当前不可达（Timeline `dMs>0` 门保证 `dMs≥1`，即便触发也由 `genericError` 兜底）。**裁定为注释级待办，不改代码**：下游以"sec≤0 会 400、由 genericError 兜底、上游已拦"为准 | §4.7.3 边界 / API-NEW-01 |


> 产出：技术方案架构师 高见远 ｜ 日期：2026-11-17 ｜ 状态：**已冻结，作为开发冻结线（G-03）**
> 依据：`deliverables/software-company/REQ-P3-sfx-2026-11-17.md`（F-P3-01～12 / E-P3-01～16 / A-P3-01～14 / §8）、`deliverables/software-company/DESIGN-P3-sfx-2026-11-17.md`（入口双 tab / 4 页面 / 字段规格 / 文案 / §10 风险）
> 实测基线：全部结论均来自源码实读（文件:行号），未臆断。工程根 `D:\HHAiStudio`（Git Bash `/d/HHAiStudio`）。
> 硬约束：不触发正式构建、不动正式包（313,600,554 字节 / SHA256 `EF99E4A3…EDC14D`）；不改 `~\.hhai-studio\`、`~\.openfilm\` 与用户真实素材目录；`.md/.mjs/.ts/.tsx` = UTF-8 无 BOM + 纯 LF。

---

## 0. 三处"待定位"的实测结论（先收口，再冻结）

> 需求与设计都把这三点列为方案收口前置。以下为源码实读后的**定死结论**，下游照此施工，不再二次判断。

### 0.1 时间轴框选组件定位（REQ §2-S6 / DESIGN §10.2-7）

| 项 | 实测结论（含文件:行号） |
|---|---|
| 组件 | 单体组件 `packages/openfilm/studio/ui/src/components/Timeline.tsx`（约 5000 行）。**没有独立的 TimelineMarquee 组件**——框选逻辑已内建在该组件里 |
| 纯逻辑 | `packages/openfilm/studio/ui/src/lib/timeline-drag.ts`：`Marquee` 接口（:401-411）、`marqueeHits(lanes, box): string[]`（:418-433）、`DRAG_THRESHOLD_PX = 5`（:13） |
| 框选状态 | `Timeline.tsx:1789` `const [marquee, setMarquee] = useState<{fromMs,toMs,fromLane,toLane,fromY,toY} \| null>(null)` |
| 触发函数 | `startMarquee(e: React.PointerEvent)`，`Timeline.tsx:1872-1944`；挂载于**空白轨道区** `onPointerDown={startMarquee}`（:4372） |
| 如何拿 `[start,end]` | `fromMs = msAtClientX(e.clientX)`（:1876）、`toMs = msAtClientX(ev.clientX)`（:1893/:1922）；`msAtClientX` 定义于 :2298-2301 = `Math.max(0, (clientX − rect.left + scrollLeft) / pxPerMs)`。**时间单位是毫秒（ms）**，全工程 film time 一律 ms |
| 拖拽判定 | `if (!dragged && Math.abs(ev.clientX − startX) < DRAG_THRESHOLD_PX) return;`（:1907）——5px 阈值天然对应 E-P3-08 的"d=0 不触发" |
| 命中素材 | `marqueeHits(tracks, {fromMs, toMs, fromLane, toLane})`（:1921/:1849），返回相交 clip 的 `id[]`；`tracks[].blocks[]` 为 `TimelineBlock`（`lib/timeline-layout.ts:349`），含 `title`、`words?`、`cue?`、`startMs/endMs`、`kind` |
| **Ctrl 冲突（关键）** | `startMarquee:1880` 现为 `const additive = e.shiftKey \|\| e.metaKey \|\| e.ctrlKey;`——**Ctrl 当前是"追加选择"修饰键**。F-P3-08 要求 Ctrl+左键 = 音效框选，必须改：从 `additive` 移除 `ctrlKey`，新增 `sfxMode = e.ctrlKey && !e.shiftKey && !e.metaKey` 分支 |
| 不劫持普通拖拽 | 分支只在 `sfxMode === true` 生效；普通左键（无修饰）仍走原 marquee 选择；Shift/Meta 仍走追加选择；`referKeyHeld`（:200）在标尺上用 Ctrl（非 Mac）做聊天引用，与轨道区空白框选是**不同元素**，不冲突；在 clip 上按下 Ctrl+拖拽仍走既有"带链接移动"（:3204），本功能只从**空白轨道区**起手 |
| 插入音效（既有 API） | `ProjectView.tsx` 的 `addMedia(file, {atPlayhead})`（:1771-1785）→ `placeMedia(editModel(), {file, range, target, at, …})`（`lib/media-place.ts:52`，`at` 为 ms 或 `'end'`）→ `edit(plan.ops, 'history.stepDrop')`（:985/:1776）即**一次写入 = 一个撤销步**；`api.bring(projectId, paths, 'assets')`（`src/api.ts:163`）把库外文件拷入工程（v0.4 备份 `LibraryDrawer.tsx.bak-20261117-1305:415-417` 的 `addSfx` 正是用它） |
| 区间模型 | 已有 `FilmRange = {startMs, endMs}`（`lib/studio-refs.ts:17`）；Timeline 已有 `range?`/`flashRange?` props，可复用做区间高亮 |

**裁定**：不新建 `TimelineMarquee` 组件（会重复实现、徒增劫持风险）。在既有 `startMarquee` 内加 `sfxMode` 分支，新增一个可选回调 prop `onSfxMarquee` 向上抛区间。详见 §4.4 / §5.2。

### 0.2 SfxLibraryPanel 硬编码英文的真实范围

实读 `SfxLibraryPanel.tsx` + `SfxRow.tsx`，grep 全部用户可见英文（已排除注释、CSS 类、`'button'`/`'failed'`/`copyMove`/`currentColor`/图标名等技术标识符）：

| 文件 | 用户可见硬编码英文（行号） | 数量 |
|---|---|---|
| SfxLibraryPanel.tsx | `Walking your folders…`(:175)、`Choose a sound folder`(:203)、`Picking a folder needs Studio…`(:207)、`Search your sounds`(:230/231)、`Clear the search`(:235)、`Scan the folders again`(:240×2)、`Add a sound folder`(:244×2)、`D:\Sounds`(:251)、`The folder's path`(:251)、`Add`(:253)、`Close`(:254)、`Sound folders`(:265)、`All sounds`(:266×2)、`Loading…`(:277)、`No sound folders yet…`(:279)、`Add a sound folder`(:279 action)、`Nothing matches “{q}”.`(:281)、`No sounds in these folders yet.`(:282)、`Scan the folders`(:282 action)、`{n} of {m}` 中的 `of`(:305)、`Remove this folder`(:325×2)、`Something went wrong`(:342) | **22 处 / 约 27 个字面量** |
| SfxRow.tsx | `Pause`/`Play`(:62)、`Add to the film`(:77×2)、`This file could not be played`(:86) | **3 处 / 4 个字面量** |

> 设计文档 §10.2-1 估算"约 10 处"偏保守；真实为 **25 处可见字符串**。全部纳入替换范围。
> 另有一处隐性风险：`why(e)`（:341-343）直接展示服务端 `Error.message`，而后端 `sfx-library.mjs` 返回的是**英文**消息（如 `no such folder` / `the folder's full path, please`，:1346-1350）。E-P3-02/03 要求中文提示，故需**前端预校验 + 兜底中文**，见 §4.3。

### 0.3 框选"内容/上下文"来源与量化（REQ §8-A2 / A-P3-10）

实读 `packages/openfilm/src/library-search.mjs` 与 `packages/openfilm/studio/server/sfx-library.mjs` 后，必须纠正需求的一处前提：

| 事实 | 证据 | 影响 |
|---|---|---|
| `searchLibrary(kind, query, {duration})` 是 **Node-only 模块**，查的是**内置 CC0 库** `packages/openfilm/library/search.json`，不是用户本地索引 | `library-search.mjs:17,82,267-285`；`builtInRoot()` = `packages/openfilm/library`（`studio/server/library.mjs:45`） | UI 无 HTTP 可达路径；全仓 grep `searchLibrary` 仅命中自身 + CLI `libraryGet`(:372)，**UI 零调用** |
| 其 `duration` 只在 `tooShort()` 里对 **`cat==='music'`** 生效，对 `sound` 无效 | `library-search.mjs:249`：`Boolean(duration && item.cat === 'music' && …)` | "`--sec` 对 sound 时长优先"的既有语义**实际不成立**；不能作为"复用即达标"的依据 |
| 用户本地库只有关键词过滤：`GET /api/sfx-library?q=` → `searchAssets('', q, …)`（name/tags/folder/path 打分），**无 semantic、无 sec 参数** | `sfx-library.mjs:1007-1036,1256`；`lib/api.ts:50-57,81-85` | F-P3-09 的"时长为主"在本地库路径上没有现成能力 |

**定死（首版采用）**：
- **内容来源 = ①选区内已有素材的 `title`**（`marqueeHits` 命中 clip → `tracks[].blocks[].title`）。理由：这是时间轴上唯一**本地、零 I/O、零新契约**即可取得的内容信号；字幕/text 轨道（`block.words`/`block.cue`）需解析字幕文件，手动补词需新增输入控件——两者都超出"最小可用"，进 Out of Scope。
- **量化**：`dMs = |toMs − fromMs|`（ms）→ `dSec = dMs/1000`；`query = 去重后的命中 title 以空格连接（≤8 个、单个截断 24 字符）`；调用**扩展后的** `GET /api/sfx-library?…&q=<query>&sec=<dSec>&limit=12`（`sec` 为本次唯一新增参数，见 §4.2 API-NEW-01），服务端按 `|duration − sec|` 升序（时长为主）+ 关键词分次级排序。
- **降级路径**：无命中 title → `q=''`、`sec` 仍生效（纯时长匹配）；检索失败/空结果 → 中文空态 + 错误条。
- ~~本地库无语义服务，v1 判 N/A~~ → **v2 已推翻**：本期接通真语义检索（方案见 §4.7），E-P3-11/12 判为**适用**（需显示中文降级条）。§0.3 上表关于 `searchLibrary` 不可达/内置库/duration 对 sound 无效的实测结论**依旧成立**；语义检索改走"用户本地库**文本向量 `textEmbedding`** + 本地 WASM e5 模型算查询向量"的新路径，**不依赖 `searchLibrary`**，也不能拿既有音色指纹 `embedding` 当文本向量（§4.7.0）。

---

## 1. 技术选型

| 层 | 技术 | 版本/现状 | 选型理由 |
|---|---|---|---|
| 桌面壳 | Electron（工程既有） | 现状 | 不新增壳；不触发构建 |
| 前端 | React + TypeScript + Vite | 现状 | 全部复用现有 UI 骨架；`LOCALE_ONLY` 常量折叠实现中文产物 |
| 前端状态 | React hooks + 模块级 ref（`generation`/`asking`/`live`，`SfxLibraryPanel:52-57`） | 现状 | 分页竞态已解决，照搬；不引入状态库 |
| 后端（音效库） | Node `.mjs` 原生 http 路由 `packages/openfilm/studio/server/sfx-library.mjs` | 现状 | 6 类端点齐备；只做**一个可选参数扩展**，不加服务 |
| 本地索引 | `assets.json` / `analyses.json` / `detail/*.json`（文件索引） | 现状 | 是文件索引非业务库 → **不新增数据库表** |
| 检索 | 本地关键词 `searchAssets` + `sec` 时长排序 + **v2 本地语义（e5 WASM 查询向量 + 文本向量余弦 + 融合排序）** | 扩展 | `searchLibrary` 不可达/查内置库（§0.3）；语义走本地库自有 `textEmbedding`（§4.7），零新依赖、无 NVIDIA |
| 试听/波形 | `<audio>` + `fileUrl()` + `loadPeaksOf()` | 现状 | 分页一次取波形，不整库拉 |
| 国际化 | `i18n/{en,es,ja,ko,zh-CN}.ts` + `useT()/t()` | 现状 | 5 包键集一致；产物仅中文 |
| 门禁 | `qa/locale/audit-keys.mjs`（动态派生） | 现状 | 新增词条无需改探针 |
| 测试 | 既有 `node --test` / vitest + dev 浏览器手测 | 现状 | 不引入新测试框架 |

**取舍说明**：坚持 G-01，能复用绝不新增。唯一"新契约面"是给既有只读路由加一个可选 `sec` 参数（§4.2），这是达成 A-P3-10"时长为主"的最小代价，且完全向后兼容。

---

## 2. 目录结构（只标注本次触及处）

```
packages/openfilm/studio/ui/src/
├─ components/
│  ├─ Timeline.tsx                       〔改〕startMarquee 加 sfxMode 分支 + onSfxMarquee prop（§4.4）
│  ├─ ProjectView.tsx                    〔改〕启动自动扫描钩子、insertSfxAt、SfxMatchPopover 挂载
│  └─ library/
│     ├─ LibraryDrawer.tsx               〔改〕恢复 sfx 双 tab（6 处，§4.5）
│     └─ sfx/
│        ├─ SfxLibraryPanel.tsx          〔改〕英文→t()、StatusNote、路径预校验、接 scan coordinator（§4.3）
│        ├─ SfxRow.tsx                   〔改〕英文→t()、候选模式扩展（§5.2）
│        ├─ VirtualList.tsx              〔复用·不改〕
│        ├─ LazyWaveform.tsx             〔复用·不改〕
│        ├─ lib/api.ts                   〔改〕LibraryPageParams 加 sec?/semantic?，libraryPage 透传；新增 matchSfx
│        ├─ lib/match.ts                  〔新增·纯函数〕buildMatchQuery / toCandidates / rankFallback / fuseScore
│        └─ lib/scan-coordinator.ts      〔新增〕单例在途 Promise + 订阅（启动/手动合并，E-P3-05）
├─ components/library/StatusNote.tsx     〔新增〕统一状态条（扫描中/完成/语义加载/降级/错误）
├─ components/library/SfxMatchPopover.tsx〔新增〕匹配候选浮层（含 SfxRow 候选模式，不再单独建 SfxMatchCard）
├─ i18n/{en,es,ja,ko,zh-CN}.ts          〔改〕5 包同步新增 39 键（§6，v2 加 semanticLoading）
└─ lib/timeline-drag.ts                  〔复用·不改〕Marquee / marqueeHits / DRAG_THRESHOLD_PX

packages/openfilm/studio/server/
├─ sfx-library.mjs                       〔改〕libraryPage 支持 sec+semantic 排序；detail 分片加 textEmbedding；后台补向量（§4.7）
└─ sfx-semantic.mjs                      〔v2新增·进程内胶水〕LIB-02：embedder 单例(libraryFileFetched)、passageOfLocal、backfillTextEmbeddings、融合排序（§4.7）

packages/openfilm/src/
├─ sentence-model.mjs                    〔复用·不改〕loadEmbedder（WASM e5，返回归一化 384 维）
└─ library-semantic.mjs                  〔微改〕embedder() 取文件改 libraryFileFetched（缺则下载）；passageOf/nearest 不用于本地库

qa/locale/audit-keys.mjs                 〔不改〕动态派生，自动覆盖新键
```

---

## 3. 数据模型

### 3.1 实体关系

```
SfxRoot（登记根目录，roots.json）  1 ──── *  SfxAsset（索引条目，assets.json）
                                                │ id
                                                ├──*  AssetAnalysis 摘要（analyses.json：duration…）
                                                └──*  详情分片（detail/*.json：peaks / embedding〔音色指纹〕/ textEmbedding〔v2新增·384维e5文本向量〕）
视图：SfxRange（框选区间，内存） ──产生──> query(q) + sec(dSec) + semantic(开关) ──> SfxCandidate[]（内存）
```
全部为**文件索引 + 内存视图模型**，无业务库、无新表、无新外键。

### 3.2 复用既有模型（`sfx/lib/api.ts`，字段逐字冻结）

- `SfxAsset { id, name, path, folder, kind, duration(秒), size(字节), tags:string[], ext }`（:10-24）
- `SfxRoot { id(=path), path, recursive, lastScanAt, lastRootMtime, createdAt? }`（:27-39）
- `SfxPage { version, roots, items, total }`（:42-47）
- `LibraryPageParams { offset?, limit?, q?, folder?, tag? }`（:50-57）→ **本次扩展 `sec?: number`**
- `AssetAnalysis`（`lib/types.ts`）：`duration / peaks / embedding`，由 `loadPeaks*` 惰性取。

### 3.3 新增视图模型（仅两个，对齐 DESIGN §5.4/§5.5）

```ts
/** 框选区间：内存态，不持久化。时间一律 ms，秒由 dSec 给出。 */
export interface SfxRange {
  startMs: number;      // min(fromMs, toMs)，已钳制到 [0, extentMs]
  endMs: number;        // max(fromMs, toMs)
  dMs: number;          // endMs - startMs，> 0 才提交（E-P3-08）
  fromLane: number;     // 起止行，仅用于绘制/避让
  toLane: number;
  hitIds: string[];     // marqueeHits(tracks, …) 的返回
  hitTitles: string[];  // hitIds → tracks[].blocks[].title，内容辅词来源
  anchor: { clientX: number; clientY: number }; // pointerup 坐标，浮层定位/避让用
}

/** 匹配候选：由 SfxAsset + 派生量组成，不新增后端字段。 */
export interface SfxCandidate {
  asset: SfxAsset;
  durationDiff: number;               // |asset.duration − dSec|，秒
  rank: number;                       // 0-based，服务端返回序
  /** v2：语义可用='semantic'；降级或未启用='keyword'；两者都保留时长主导排序 */
  matchSource: 'semantic' | 'keyword';
  /** v2新增：语义余弦相似度 −1~1；降级时为 null */
  semanticScore: number | null;
}
```

> v2 修正：恢复 DESIGN §5.5 的 `matchSource: 'semantic'|'keyword'`（本期已接通语义）。`'duration'` 不再作为 matchSource 值——时长主导由排序公式（§4.7.3）保证，而非冒充一种检索来源。

### 3.4 建表 SQL

**无表。** 本地音效库是文件索引（`assets.json` / `analyses.json` / `roots.json` / `detail/*.json`），不是关系库；本次不新增表。**v2 唯一落盘变化**：在既有 detail 分片的分析条目里新增可选字段 `textEmbedding: number[]|undefined`（384 维 e5 文本向量），与既有 `embedding`（**音色指纹**，另一向量空间，见 §4.7.0）并存；由扫描/首用回填写入，`readAnalysesByIds(..., {withEmbedding:true})` 顺便读出。`sec`/语义融合是查询期行为，不落库。此条为冻结项：任何人不得在 P3 引入数据库迁移。

---

## 4. 接口契约（核心 · 冻结）

### 4.1 通用约定

- ** Base**：`/api/sfx-library`；`fetch` 封装在 `sfx/lib/api.ts:59-67`，`cache:'no-store'`；非 2xx 抛 `Error(data.error ?? 'HTTP '+status)`。
- **统一响应**：无统一 envelope；端点各自返回 JSON（`{roots}` / `{started}` / `{analyses}` / `SfxPage`）。错误体 `{ "error": string }`。
- **鉴权**：单机桌面应用，无用户态鉴权；沿用既有（无 token）。
- **幂等/并发**：只读端点幂等；`POST /scan` 服务端有 `scanning` 标志去重（:1364-1372），客户端另有在途单例（§4.6）；`DELETE /roots/<path>` 以 path 为 id，重复删返回 200 + 当前 roots。
- **错误码**：400 参数非法 / 404 资源不存在 / 500 内部；本次 `sec` 非法 → 400。
- **命名**：时间字段一律 `*Ms`（毫秒）或 `duration`（秒，仅 SfxAsset）；路径 id 用 `encodeURIComponent`。
- **注释**：新增代码注释只在关键处用中文（G-02）。

### 4.2 接口清单

| 接口ID | 功能ID | Method | Path | 说明 | 变更 | 鉴权 |
|---|---|---|---|---|---|---|
| API-01 | F-P3-02 | GET | `/api/sfx-library/roots` | 已登记目录 `{roots}` | 复用 | 无 |
| API-02 | F-P3-02 | POST | `/api/sfx-library/roots` | 登记 `{path, recursive}` → `{roots}` | 复用 | 无 |
| API-03 | F-P3-02 | DELETE | `/api/sfx-library/roots/<path>` | 移除登记 → `{roots}` | 复用 | 无 |
| API-04 | F-P3-03/04 | POST | `/api/sfx-library/scan` | 后台扫描 → `{started:true}` | 复用 | 无 |
| API-05 | F-P3-05 | GET | `/api/sfx-library` | 分页/关键词/目录/标签 | 复用 | 无 |
| **API-NEW-01** | F-P3-09/10 | GET | `/api/sfx-library?…&sec=` | **扩展**：`sec` 触发时长优先排序 | **新增可选参数** | 无 |
| **API-NEW-02** | F-P3-05/09 | GET | `/api/sfx-library?…&q=&sec=&semantic=1` | **v2扩展**：`semantic` 开关 + 语义融合排序（详见 §4.7.5） | **新增可选参数** | 无 |
| API-06 | F-P3-06 | GET | `/api/sfx-library/file?path=` | 试听字节（支持 range） | 复用 | 无 |
| API-07 | F-P3-06 | GET | `/api/sfx-library/peaks?id=`/`?ids=` | 波形（单条/一批，一批 ≤500） | 复用 | 无 |
| LIB-01 | F-P3-05/09 | 进程内 | `searchLibrary('sound', query, {duration,limit})` | **UI 不调用**（Node-only、查内置库、duration 对 sound 无效） | 不走 | — |
| LIB-02 | F-P3-09 | 进程内 | `sentence-model.mjs loadEmbedder` + `sfx/lib/semantic` 胶水 | **v2新增**：本地 WASM 模型查询向量化（§4.7.1） | 新增本地模块 | 无 |

> **是否新增接口（v2 修正）**：仍为 **0 新增路由、0 新增表**；既有只读路由 `GET /api/sfx-library` 上的**可选参数扩展由 1 处增至 2 处**（`sec` + `semantic`，合称 API-NEW-01/02，见 §4.7.5），另新增**本地进程内语义胶水模块**（LIB-02，非 HTTP 契约）。F-P3-05 基础浏览仍走原 API-05；语义为显式开关 `semantic=1` 才启用，A-P3-06"浏览流程无新增后端契约"继续成立。

#### API-NEW-01 `GET /api/sfx-library` 的 `sec` 扩展（时长契约，v1 冻结未变）

- **请求参数**（在既有 `offset/limit/q/folder/tag` 之外新增）：`sec?: number` —— 目标时长（秒），合法区间 `0 < sec ≤ 3600`（对齐 `library-search.mjs:368` 的 `--sec` 校验口径）。
- **服务端行为**（`sfx-library.mjs:1248-1270, libraryPage()`）：
  1. `sec` 缺省或为空 → **完全保持既有行为**（老调用方零影响）。
  2. `sec` 存在但非有限数 / ≤0 / >3600 → `400 {"error":"sec must be seconds between 0 and 3600"}`。
  3. `sec` 合法 → 在既有 `q/folder/tag` 过滤得到的 id 集合上，按 `|duration − sec|` **升序**排序；`duration <= 0`（未知时长）的条目排末尾；同差值时按既有关键词分/名称序作次级排序；再按 `offset/limit` 切片。
- **响应**：既有 `SfxPage { version, roots, items:SfxAsset[], total }`，结构不变。
- **前端封装**：`LibraryPageParams` 加 `sec?: number`；`libraryPage()` 的 `query()` 透传 `sec`（:69-85）；新封装 `matchSfx(q, sec, limit=12): Promise<SfxPage>` 置于 `lib/api.ts`（或 `lib/match.ts`）。
- **错误码**：400 参数非法（同上）；其余沿用既有 500/404。
- **幂等/并发**：只读、无副作用、天然幂等；可被多次并发调用，无需去重。
- **为何既有不够**：`q` 只能关键词过滤；`searchLibrary` 不可从 UI 到达且查的是内置库；客户端无法在不整库拉取的前提下做全局时长排序（会破坏 A-P3-11 分页/虚拟化约束）。

#### 既有端点契约详情（复用，参数/响应逐字冻结）

- **API-01/02/03**：`listRoots(): Promise<SfxRoot[]>`、`addRoot(path, recursive): Promise<SfxRoot[]>`（`POST {path,recursive}`）、`removeRoot(id): Promise<SfxRoot[]>`（`DELETE /roots/<encodeURIComponent(id)>`）。服务端 `POST /roots` 校验：空 path→400 `path: a folder on this computer`；非绝对路径→400 `the folder's full path, please`；不存在→400 `no such folder`（:1344-1352）。`upsertLibraryRoot` 按 `path.resolve` 归一化去重（E-P3-04）。
- **API-04**：`scanNow(): Promise<{started:boolean}>`；服务端 `if (!scanning) { scanning = true; setImmediate(() => { indexLibrary() … finally scanning = false }) }`（:1364-1372），返回 `{started:true}` 即表示"已受理"（含正在扫描的情形）。
- **API-05**：`libraryPage({offset,limit,q,folder,tag})`；`limit` 默认 80、上限 200（`PAGE_DEFAULT=80/PAGE_MAX=200`，:1218-1219）；`q` 由 `searchAssets('', q, 100000)` 打分；空 q 走 `sortedAssets()`。
- **API-06**：`fileUrl(path)` = `/api/sfx-library/file?path=<enc>`，`sendMedia(..., fileInRoots(path), {check:true})`——**路径必须在已登记 root 内**（非法路径=404），天然防越权。
- **API-07**：`loadPeaks(id)` / `loadPeaksOf(ids[])`；后者 `/peaks?ids=<逗号分隔>`，服务端 `slice(0,500)`（:1380）；`withEmbedding:false`（不把向量下发 UI）。

### 4.3 入口与面板行为契约（F-P3-01～07 / E-P3-01～07、13、15）

- **空目录/无结果**（E-P3-01/07）：存在 `Empty` 三态——无目录 / 无结果（含 `{q}`）/ 无音效；不白屏。
- **路径校验（E-P3-02/03/04）**：`keep(path)` 在调用 `addRoot` **前**用纯函数校验：
  - 非空、`path.isAbsolute` 语义（Windows 盘符/UNC 判定）、非 UNC（`\\` 开头）、长度 ≤ 260、无 `<>:"|?*` 非法字符；
  - 与 `roots[].path` 归一化后（去尾斜杠、大小写不敏感）比较，重复 → `duplicate` 提示；
  - 不通过 → `pathInvalid` 中文提示，不发请求；
  - `addRoot` 失败时**不直接展示 `e.message`**（英文），统一映射为 `genericError` 中文兜底（§0.2 隐性风险）。
- **扫描中/完成**（E-P3-05/06）：`StatusNote` 单条承载；扫描态由 §4.6 的共享在途单例驱动；完成用 `round++` 触发重取（沿用 `SfxLibraryPanel:178-179,90-105`）。
- **失败文件**（E-P3-13）：`play()` catch → `hearing.state='failed'` → `SfxRow` 显示 `playFailed`（带文件名）。
- **删除登记**（E-P3-14）：`drop(path)` → `removeRoot` → `roots` 更新、若当前 `folder===path` 则回落 `''`、`round++`；服务端后续扫描不再读该目录；已入库条目**保留**（不连带删索引，避免不可逆）。
- **拖拽**：`SfxRow` 的 `resource-drag` 数据（path/bring/name/kind/durationMs/size）不动；拖到非时间线区域由既有 `resource-drag` 消费方保证无副作用（E-P3-15）。

### 4.4 时间轴框选契约（F-P3-08～11 / E-P3-08～10）

**Timeline 新增 prop（冻结签名）**：
```ts
onSfxMarquee?: (r: SfxRange) => void;   // 仅在 sfxMode && dragged && dMs > 0 时抛出
```
**`startMarquee` 分支逻辑（冻结）**：
1. `e.button !== 0 || !playable` → return（保留）。
2. 计算 `sfxMode = !!onSfxMarquee && e.ctrlKey && !e.shiftKey && !e.metaKey`；`additive = e.shiftKey || e.metaKey`（**移除 ctrlKey**）。
3. 绘制选区沿用既有 `setMarquee`（同一套 5px 阈值、RAF 节流、边缘自动滚动）。
4. pointerup：
   - `!dragged` → 若 `sfxMode`，保持既有"追加点击 no-op"（不移动播放头、不清选择，E-P3-08）；否则原逻辑不变。
   - `dragged && sfxMode`：算 `startMs = Math.min(fromMs, toMs)`、`endMs = Math.max(...)`、`dMs = endMs − startMs`；
     - `dMs <= 0` → 不抛、不检索（E-P3-08）；
     - 越界（负/超 `extentMs`）→ 钳制到 `[0, extentMs]`；仍非法则取消并给中文提示（E-P3-09）；
     - 合法 → `hitIds = marqueeHits(tracks, {fromMs, toMs, fromLane, toLane})`；`hitTitles = hitIds.map(id => block由id查tracks).map(b=>b.title).filter(Boolean)`；`onSfxMarquee({startMs, endMs, dMs, fromLane, toLane, hitIds, hitTitles, anchor:{clientX:ev.clientX, clientY:ev.clientY}})`；**不调用 `setSelected`**（避免与原选择混叠）。
   - `dragged && !sfxMode` → 原 `setSelected(...)` 分支逐字保留。

**浮层避让（A-P3-10 硬约束）**：`SfxMatchPopover` 由 ProjectView 渲染于 studio 根 overlay，位置由 `anchor` + 选区像素框（`startMs*pxPerMs`/`endMs*pxPerMs` + 轨道区 rect）推算，默认置于选区上方/下方，空间不足则吸附到可视区边缘；**任何情况下不覆盖选区矩形**。

**插入（F-P3-11 / E-P3-16）**：`ProjectView` 新增 `insertSfxAt(asset, startMs)`：
1. `api.bring(projectId, [asset.path], 'assets')` 取回工程内路径 `landed[0]`（失败→中文提示，终止）；
2. `placeMedia(editModel(), { file:{path:landed[0], name:asset.name, kind:'audio', durationMs:Math.round(asset.duration*1000), …}, target: 选区起点所在/最近音轨, at: snapToFrame(startMs), ...switchesOf(readTimelinePrefs()) })`；`target==null` 时落到默认音轨。（v3 备案 4 修正：原文误写 `mode:'place'`，该值不在冻结的 `EditMode = 'insert'|'overwrite'`（`lib/timeline-edit.ts:791`）中；实现省略 mode，由既有 `switchesOf(readTimelinePrefs())` 决定，与 `addMedia`/`dropAsset` 全部既有插入路径一致；**不扩枚举**。）
3. `edit(plan.ops, 'history.stepDrop')` —— 一次写入 = 一个撤销步，`history.step('undo')` 可撤销；
4. `plan.error==='locked'` 或写入失败 → 中文提示（`sfxMatch.insertFailed`），**浮层与候选保留**，无半插入（E-P3-16）。
   > "+"（F-P3-07）复用同一 helper，`startMs` 传播放头；拖拽入轨保持既有 `resource-drag` 路径，不改。

### 4.5 入口恢复实现路径（F-P3-01 / A-P3-01/02）

`LibraryDrawer.tsx` 的**确切改动点**（v0.4 删前形态见 `LibraryDrawer.tsx.bak-20261117-1305`，可直接对照恢复）：

| # | 位置（现文件行号） | 现状 | 冻结改法 |
|---|---|---|---|
| 1 | :30-36 imports | 无 SfxLibraryPanel | 加 `import { SfxLibraryPanel } from './sfx/SfxLibraryPanel';`（备份 :36） |
| 2 | :86 `SHOWN.audio` | `sfx: 'ai' as 'ai'` | `sfx: 'ai' as 'ai' \| 'mine'`（备份 :88） |
| 3 | :160-166 `audioTabs` | sfx 仅 `[['ai',…]]` | `[['ai', t('audioWork.tab.sfxAi')], ['mine', t('audioWork.tab.sfxMine')]]`（备份 :160） |
| 4 | :228-232 `pickAudioTab` | `sfx` 恒置 `'ai'` | `SHOWN.audio.sfx = tab as 'ai' \| 'mine'`（备份 :226） |
| 5 | :574-583 tab bar | `audioTabs.length>1` 条件 | **不改**——变成 2 项后自动绘制 |
| 6 | :586 渲染分支 | `cat==='sfx' ? <AudioWorkbench …/>` | `cat==='sfx' && audioTab.sfx==='ai' ? <AudioWorkbench …/> : cat==='sfx' && audioTab.sfx==='mine' ? <SfxLibraryPanel onAdd={…}/> : …`（备份 :585-596） |

- **白名单回落（防白屏）**：读取 `SHOWN.audio.sfx` 时只认 `'ai'|'mine'`，其它历史值（如 `'library'`）回落 `'ai'`；`cat` 兜底 `shownCat === 'sfx'` 放行（:146）**保持不动**；快捷入口 `['music','sfx','tts']` 与 `toWorkbench('sfx')` **零改动**（仍进 `ai` tab，不顶替）。
- **不带回已删项**：`CATEGORIES` 仍 11 类（:41），不动侧栏；不引入社区/曲库/OpenFilm 字样。
- **全宽布局**：`cat==='sfx'` 时左侧 rail 不绘制（`data-studio-host-panel` 传 undefined，:571），`SfxLibraryPanel` 自带目录 rail 全宽显示，符合设计。

### 4.6 启动自动扫描与防并发（F-P3-03/04 / E-P3-05/06）

- **落点**：在**应用根、常驻挂载处**（渲染 `<ProjectView>` 的顶层组件）加一次性 `useEffect`，调用 `sfx/lib/scan-coordinator.ts` 的 `bootstrap()`；**不放在 `SfxLibraryPanel`**（抽屉未打开时也要扫）。
- **流程**：`bootstrap()` → `listRoots()` → 空则静默跳过（不发 POST /scan、不提示）→ 非空则 `scanOnce()` → `POST /api/sfx-library/scan`（API-04，可观测）。
- **单例防并发（E-P3-05）**：`scan-coordinator` 持有模块级 `inFlight: Promise<{started:boolean}> | null` 与订阅集合：
  - `scanOnce()`：若 `inFlight` 存在直接返回它（启动扫描与手动刷新**合并为一次**）；否则 `inFlight = scanNow().finally(() => { inFlight = null; notify(false); })`，并 `notify(true)`；
  - 面板「立即刷新」按钮与状态条订阅 `scanning`，扫描中禁用按钮（图标旋转），结束 `round++` 重取 + "扫描完成，已更新 {n} 个音效"；
  - 服务端 `scanning` 标志为第二道去重，双层保证不产生并发写坏索引。
- **不可访问目录（E-P3-06）**：扫描前快照 `roots[].lastScanAt`，扫描完成后重取 `listRoots()`；对 `lastScanAt` 未推进的 root，按 `baseName(path)` 显示 `folderUnreachable`；其余目录正常，不整体失败。

### 4.7 语义检索（v2 新增契约 · F-P3-05/09 / E-P3-11/12 / A-P3-10）

> 用户拍板：本期接通真语义检索。以下为实测后定死的实现路径，开发照此写。核心原则：**复用本地已存的资产向量 + 本地 WASM 模型算查询向量 + 服务端余弦与融合排序**；0 新表、0 新路由（复用 `GET /api/sfx-library` 加开关）。

#### 4.7.0 实测前提修正（推翻"只需一段胶水"的假设，务必先读）

| # | team-lead 假设 | 实测结论（文件:行号） | 对方案的影响 |
|---|---|---|---|
| P1 | "扫描时已存 embedding，缺的只是查询向量化+余弦" | 存储位存在（`sfx-library.mjs:254/264/:476`），但**全仓无任何 producer 给本地资产写 embedding**：`indexLibrary`（:1188-1214）只写 name/path/duration/meta，`analysisMap` 来源（:497）在 P3 代码里没有调用方写入向量。`similarity.ts:43` 明确 `embedding` 是"音色指纹（audio fingerprint）"，是**另一个向量空间** | **不能**把 e5 文本查询向量直接对 `embedding` 做余弦（跨空间，结果无意义）。语义检索须用**另一条独立字段/路径** |
| P2 | "现成向量模型可直接用" | `sentence-model.mjs:135 loadEmbedder` 是现成的、返回 L2 归一化 384 维、Node/WASM 可跑（无 NVIDIA）；**但模型文件不在本机**：`models.json` 列 `model_quantized.onnx`=118,308,185 B、`vocab.bin`=5,581,385 B、runtime wasm=14,848,852 B+2 个 mjs，磁盘实测 `library/models/` 下**只有 birefnet-lite 与 onnxruntime**，无 multilingual-e5-small 目录 | 需**首用按需下载 ≈139 MB**（`libraryFileFetched`→`fetchLibrary` 从 `openfilm.dev/library`，:636/:496-524），有中文加载态；不可假定"零下载、离线即刻可用" |
| P3 | "library-semantic 现成 API 可用" | `library-semantic.mjs:37 embedder()` 用 `libraryFile()`（**只查本地、不下载**，:629-633），本地缺文件会拿到 null → 加载失败；`passageOf`(:52) 面向内置库 item 结构（cat/name/energy/bpm），**不适用**本地 SfxAsset；`nearest()`(:71) 走远程服务并返回内置库 id，与本地库无关 | 不能原样调 `embedder()`/`nearest()`。须新增**本地语义胶水模块**（§4.7.1），并把 `embedder()` 的取文件改为 `libraryFileFetched()` |
| P4 | "内置 vectors.i8 可复用" | `vectors.i8`/`vectors.json` 本机存在（3.3MB/0.5MB），但 id 是内置 CC0 目录项，非本地资产 | 不复用；本地向量存在 sfx 自己的 detail 分片里 |

> 结论：语义检索**可做且不需 NVIDIA**，但工作量 = "模型首用下载 + 本地 passage 构造与向量落盘 + 查询向量化 + 余弦 + 融合排序 + 降级"六段，不是一段胶水。已计入拆卡。

#### 4.7.1 查询向量化（模型来源 / 下载 / 文本）

- **模型**：`multilingual-e5-small` int8（384 维），复用 `src/sentence-model.mjs:135 loadEmbedder({runtime,onnx,tokenizer})`；manifest 取 `src/library-semantic.mjs:29 manifest()`（`library/models.json`）。**不另选模型、不依赖 NVIDIA**（onnxruntime-web WASM，`env.wasm.numThreads=1`，:136-139）。
- **文件获取（首用下载口径）**：把 `embedder()`（:37-41）的取文件从 `libraryFile()` 改为 `await libraryFileFetched()`（:636），使缺失时经 `fetchLibrary()` 从 `openfilm.dev/library` 下载并缓存到 library cache（:62/:496-524 有 30s 超时、SHA 清单与并发去重 `fetching` map）。下载总量 ≈ **139 MB**（onnx 118.3 + vocab 5.6 + wasm 14.8 + mjs 0.08）。**用户可见面**：加载期在面板/浮层显示中文状态条 `audioWork.sfxLib.semanticLoading`（"正在准备语义检索，首次使用需下载模型（约 139 MB）…"）；下载失败/文件校验失败 → 走 §4.7.4 降级。产物**不打包模型、不触发正式构建**。
- **加载 singleton**：server 侧模块级 `let embedPromise: Promise<Embed> | null`（仿 `library-semantic.mjs:34 loading`），失败时置回 null 允许重试，避免每次查询重复加载。
- **查询文本（定死）**：用 **`query`**（即 §0.3 量化的"命中选区 title 拼接串"；无命中时用搜索框 `q`），**不**额外拼接别的字段。送入模型时加 E5 前缀：`embed('query: ' + query)`（`sentence-model.mjs:128-130` 要求 `query: `/`passage: ` 前缀）。命中 title 为空且 `q` 为空 → 跳过语义，仅 `sec` 时长排序（无查询向量）。

#### 4.7.2 相似度计算（对哪些 embedding 算余弦 · 范围策略）

- **资产侧向量字段（新）**：detail 分片分析条目新增 `textEmbedding?: number[]`（384）。**与既有 `embedding`（音色指纹）严格区分，互不覆盖**。用 `embed('passage: ' + passageOfLocal(asset))` 生成；`passageOfLocal(asset)` = `passage: sound: <name>（<folder>）. <tags 中文+英文>`（参考 `library-semantic.mjs:52 passageOf` 结构，但输入是 `SfxAsset` 的 name/folder/tags，**不依赖内置库词表**）。
- **落盘时机（异步、不阻塞扫描）**：`POST /scan`（或启动自动扫描）完成 asset 索引后，新增一个**后台补向量阶段** `backfillTextEmbeddings()`：对 `textEmbedding` 缺失的资产批量算向量，经 `writeAnalysis()` 写入 detail 分片（`sfx-library.mjs:605-613`）。分批（如每批 32）让出事件循环；进度不影响主列表可用性。首用未补齐时，语义只对"已有向量"的子集生效，子集为空 → 降级（§4.7.4）。
- **余弦范围（定死，兼顾 1000+ 规模与 A-P3-11）**：**只对"关键词预筛候选池"算余弦，不对全库**。
  1. 先用现有 `searchAssets('', q, FILTER_LIMIT_MAX)`（:1007-1036）按 `q` 取候选 id（若 `q` 为空则取全库 id）；
  2. 再叠加 `folder/tag` 过滤（复用 `filterAssetIds`，:1125）；
  3. 在候选池上用 `readAnalysesByIds(ids, {withEmbedding:true, withTextEmbedding:true})`（:449，一次读多片）批量取向量；
  4. 对每个有 `textEmbedding` 的候选算 `cos(queryVec, textEmbedding)`（复用现成 `sfx/lib/similarity.ts:4 cosineSimilarity`，**但传入的是文本向量不是指纹**）。
  - 规模：候选池上限由既有 `FILTER_LIMIT_MAX=100000` 与服务端分页护栏约束；实测量级 1000~数万条 × 384 维纯数值余弦在 Node 侧毫秒级，且只取所需分片，不整库拉波形（A-P3-11 波形仍 `withPeaks:false`，:1380）。
  - 语义可"捞回"关键词不命中的项：当 `semantic=1` 且 `q` 命中很少时，用 `passageOfLocal` 的向量与 query 比较可让"语义相关但无共词"的资产进入前列——这是 §7 非恒真测试的核心。

#### 4.7.3 融合排序（确定性公式 · 时长主导硬指标）

对候选池每个资产计算三项，均为 `[0,1]`：

```
dur  = 1 / (1 + |asset.duration − sec|)          // 时长项，sec>0 时；完全相等=1
kw   = 关键词归一化分（searchAssets 打分 / 池内最高分）；无 q 时 kw=0
sem  = (cos(queryVec, asset.textEmbedding) + 1) / 2   // 余弦 −1~1 映射到 0~1；无向量=0
```
**最终排序分（定死权重，时长主导）**：
```
score = 0.55 * dur + 0.20 * kw + 0.25 * sem        （semantic=1 且语义可用）
score = 0.70 * dur + 0.30 * kw                      （降级：无语义）
```
- 排序：`score` 降序；同分按 `|duration−sec|` 升序 → `sem` 降序 → `id` 升序（确定性，便于测试）。
- **A-P3-10 硬指标保证**：`dur` 权重 0.55 为最大单项，且同分第一 tiebreak 也是时长差；故"同一内容、不同框选时长 → 相近时长者更靠前"恒成立。语义只影响 0.25 的次级项，**不得**通过调权重让语义压过时长的主导性——此为冻结约束。
- 边界：`sec<=0` 或无时长信息（`duration=0`）时 `dur=0`，退化为 `0.45*kw+0.55*sem`（语义可用）/纯 `kw`（降级）。
- `rank` = 排序后 0-based 序号；`durationDiff=|duration−sec|`；`matchSource` = 语义可用 `'semantic'`，降级 `'keyword'`；`semanticScore` = cos 原值（降级填 null）。

#### 4.7.4 降级路径（E-P3-11/12 判"适用"）

触发任一条件即降级到关键词+时长：`readSettings().libraryOff === true`（:71-73 现成开关）、模型文件下载失败或校验不符、`backfill` 尚无向量、查询向量化抛错/超时。
- 行为：`score = 0.70*dur + 0.30*kw`，`matchSource='keyword'`，`semanticScore=null`；结果与流程继续可用，核心浏览/关键词/试听/拖拽不受影响（E-P3-12 无 NVIDIA 不崩溃——WASM 路径本身无 GPU 依赖）。
- **中文提示（必显）**：P-002 面板与 P-003 浮层均显示降级条 `audioWork.sfxLib.semanticFallback` = "语义检索暂不可用，已使用关键词检索"（**既有 key，无需新增**，见 §6）。模型就绪后下次查询自动恢复语义，无需重装。
- 与 `searchLibrary` 内置库的远程降级区分：本路径**不依赖** `POST /v1/library/search`（`library-semantic.mjs:77`），即使离线也可本地计算（模型已缓存时）。

#### 4.7.5 契约变更：复用 `GET /api/sfx-library` 加语义开关（API-NEW-02）

- **形态**：不新增路由。在 API-05/API-NEW-01 基础上新增查询参数：

| 参数 | 类型 | 说明 |
|---|---|---|
| `q` | string | 关键词 + 语义查询文本（= 选区 title 串或搜索框词）；语义用 |
| `sec` | number | 目标时长秒（API-NEW-01，0<sec≤3600） |
| `semantic` | `0\|1` | 默认 `0`；`1` 表示启用语义（走 §4.7 融合排序） |
| `offset`/`limit`/`folder`/`tag` | — | 既有，不变 |

- **响应**：仍为 `SfxPage { version, roots, items, total }`，**结构不变**；`items[]` 在语义模式下按 `score` 排序，每项 `SfxAsset` 附加只读字段 `match?: { score:number; durationDiff:number; matchSource:'semantic'\|'keyword'; semanticScore:number\|null }`（前端 `SfxCandidate` 直接取用，避免二次算分）。非语义模式无此字段。
- **错误码**：沿用既有 400（`sec` 非法）/404/500；语义降级**不是错误**，返回 200 + `match.matchSource='keyword'` + 前端降级条。模型下载中返回 200 + 关键词结果（不阻塞请求）；下载态由前端按 `semanticLoading` 状态条表达。
- **幂等/并发**：只读、幂等；`backfillTextEmbeddings()` 与扫描共用 `scanning` 守护，不并发写坏分片；embedder 单例去重加载。
- **为何不新增端点**：语义排序是对既有分页查询的排序策略扩展，`q/sec/semantic` 三个参数足够表达；新增路由只会扩大契约面而无功能收益（符合 G-01 与"0 新路由"原则）。

---

## 5. 公共模块清单（复用 vs 新增）

| 模块 | 处置 | 用途/引用方 | 落地时机 |
|---|---|---|---|
| `sfx/lib/api.ts`（6 类封装） | 复用+微扩 | 全部功能；加 `sec?` 与 `matchSfx` | 最先（其它模块依赖） |
| `timeline-drag.ts` 的 `Marquee`/`marqueeHits`/`DRAG_THRESHOLD_PX` | 复用·不改 | F-P3-08/09 | 已有 |
| `VirtualList` / `LazyWaveform` / `Empty` / `AudioWorkbench` | 复用·不改 | F-P3-05/06、入口 | 已有 |
| `edit()` / `placeMedia()` / `api.bring()` / `history.stepDrop` | 复用·不改 | F-P3-07/11 插入与撤销 | 已有 |
| `i18n t()` / `useT()` / `audit-keys.mjs` | 复用·不改 | F-P3-12 | 最先（键集先行） |
| `SfxRow`（扩展候选模式） | 复用+扩展 | P-002 列表 + P-003 候选，**避免两套行组件** | 与浮层同批 |
| **`StatusNote`** | 新增（轻量） | P-002/P-003 统一状态条：`{tone:'info'\|'warn'\|'error', text:string}` | 第一批（面板改文案时） |
| **`SfxMatchPopover`** | 新增 | P-003 候选浮层：`{range:SfxRange, candidates:SfxCandidate[], loading:boolean, error:string\|null, anchor, onPlay(a), onInsert(a), onClose()}`；避让选区 | 与 Timeline 分支同批 |
| `sfx/lib/scan-coordinator.ts` | 新增 | `bootstrap()` / `scanOnce()` / `useScanning()` | 第一批 |
| `sfx/lib/match.ts` | 新增（纯函数） | `buildMatchQuery` / `toCandidates` / `rankFallback` / **`fuseScore(§4.7.3)`** | 与 API-NEW-01/02 同批 |
| **`sfx-semantic.mjs`（server, LIB-02）** | v2 新增 | `ensureEmbedder()`（`libraryFileFetched` 下载+单例）、`passageOfLocal()`、`backfillTextEmbeddings()`、`cos()`；复用 `sentence-model.mjs loadEmbedder` 与 `similarity.ts cosineSimilarity` | 语义线先行（其它依赖它） |
| `library-semantic.mjs` | 复用+微改 | `manifest()` 复用；`embedder()` 取文件 `libraryFile`→`libraryFileFetched`（缺则下载）；`passageOf/nearest` **不使用** | 与 LIB-02 同批 |
| ~~SfxMatchCard~~ | **取消独立组件** | 并入 `SfxRow` 候选模式（新增可选 props `candidate?:{durationDiff:number, semanticScore?:number|null, matchSource?:string}`、`onInsert?:()=>void`、播放失败传 `asset.name`） | — |
| ~~TimelineMarquee 新组件~~ | **取消独立组件** | 逻辑落在既有 `startMarquee` 的 `sfxMode` 分支 | — |

> 收敛依据（G-01）：`SfxMatchCard` 与 `TimelineMarquee` 若各建新文件，会与既有 `SfxRow`/`startMarquee` 形成双实现；冻结为"扩展复用"。

---

## 6. 中文可见面方案（F-P3-12 / A-P3-13 / §8-A5）

### 6.1 裁定：**走 i18n key，不用裸中文字符串**

理由：
1. 全仓 UI 文案统一走 `t()/useT()`；`SfxLibraryPanel` 现有裸英文正是"绕过 i18n"造成 F-P3-12 失败的根因，若改回裸中文等于延续反模式。
2. `audit-keys.mjs:90-98` 用正则收集组件中 `audioWork.*` 字面 key 并校验 zh-CN 覆盖；**用 key 才能让新增文案纳入门禁审计**，裸字符串是门禁盲区。
3. 中文-only 白标：`LOCALE_ONLY` 构建把 en/es/ja/ko 折叠出模块图、回退表为 zh-CN（`i18n/index.ts:29-50`）；因此 5 包同步键集 + zh-CN 写中文值 = **源码一致、产物仅中文**，两全。
4. 设计 §8.2 已给出建议 key，照单落地即可，不需另起命名体系。

### 6.2 冻结键集（5 包同步，v2 共 **39** 键）

沿用设计 §8.2 全部建议键（`audioWork.sfxLib.*` 26 条 + `audioWork.sfxMatch.*` 9 条 = 35），**补齐设计表未覆盖的 3 条可见串**：
`audioWork.sfxLib.pathAriaLabel`='文件夹路径'、`audioWork.sfxLib.foldersAriaLabel`='音效文件夹'、`audioWork.sfxLib.genericError`='出了点问题，请重试'。
→ v1 共 38 键。**v2 新增 1 键**：`audioWork.sfxLib.semanticLoading`='正在准备语义检索，首次使用需下载模型（约 139 MB）…'（§4.7.1 首用下载态）。
- 语义**降级**提示复用**既有** `audioWork.sfxLib.semanticFallback`（设计表已有，无需新增）。
→ **v2 合计 39 键**；每个键在 `en/es/ja/ko` 写对应译文（仅源码一致，不进中文产物），`zh-CN` 写简体中文。

可见串→键映射（冻结，确保 zh-CN 渲染面英文 0 命中）：
`Walking your folders…`→`scanning`｜`Choose a sound folder`→`addFolder`｜`Picking a folder needs…`→`pickFallback`｜`Search your sounds`→`searchPlaceholder`｜`Clear the search`→`clearSearch`｜`Scan the folders again`→`refresh`｜`Add a sound folder`→`addFolder`｜`D:\Sounds`→`pathPlaceholder`｜`The folder's path`→`pathAriaLabel`｜`Add`→`add`｜`Close`→`cancel`｜`Sound folders`→`foldersAriaLabel`｜`All sounds`→`allSounds`｜`Loading…`→`loading`｜`No sound folders yet…`→`emptyNoFolder`｜`Nothing matches…`→`emptyNoMatch`｜`No sounds in these folders yet.`→`emptyNoSound`｜`Scan the folders`→`emptyScanAction`｜`{n} of {m}`→`count`｜`Remove this folder`→`removeFolder`｜`Something went wrong`→`genericError`｜`Pause`/`Play`→`pause`/`play`｜`Add to the film`→`addToTimeline`｜`This file could not be played`→`playFailed`（`SfxRow` 传 `asset.name` 填 `{name}`）。
服务端英文错误消息按 §4.3 用预校验 + `genericError` 兜底，**不得把 `e.message` 直接渲染**。

### 6.3 门禁影响（动态派生，不改探针）

- `audit-keys.mjs:34-40` 定义 5 包；`:47-75` 动态 `flatten` 后比对叶子数与键集；`:90-98` 动态收集组件字面 key 校验 zh-CN。**没有写死 143/143 或 3043/3043**。
- 现状 5 包各 **3043** 叶（`node qa/locale/audit-keys.mjs --json` 实测 `ok:true, counts 全 3043`）。v2 新增 39 键并把新 `t('audioWork.*')` 字面量写进组件后：各包变 **3082**，`counts` 仍相等、键集仍一致、字面 key 全部命中 zh-CN → **`ok:true` 不变，无新增 FAIL**。
  - 复核记录（v2 定稿时）：`node qa/locale/audit-keys.mjs --json` → `ok:true`，`counts` 五包全 `3043`（词条尚未由开发写入，属预期；写入 39 键后应为 `3082`，判据不变）。
- **探针改动：零**。新增中文词条"基数自动从 3043 变 3082"是动态派生的自然结果，`verify-locale-only.ps1` 第 ⑤ 条无需改判据。

---

## 7. 测试与验收策略（每个冻结点可证明）

| 冻结契约点 | 测试类型 | 判据/证明"非恒真" |
|---|---|---|
| API-01～07 复用 | dev 冒烟 + net 面板 | 目录增删/去重/非法拦截；试听发 `GET /file`、波形 `GET /peaks?ids=`（非整库）；断言无新增路由 |
| API-NEW-01 `sec` | **单测**（`sfx-library.mjs` 同款 node test） | 固定 `q`、两组 `sec=1.0` 与 `sec=5.0` → 首条候选时长不同/顺序反转；证明排序**非常真**；`sec` 缺省行为与改动前逐字段一致（回归） |
| 入口双 tab（§4.5） | dev 手测 + grep | 快捷入口→`ai` tab；切 `mine`→渲染 `SfxLibraryPanel`；两者互不顶替；`SHOWN.audio.sfx='library'` 注入后回落 `ai` 不白屏；`tsc --noEmit` 0 错；grep 社区/曲库/OpenFilm = 0 |
| 启动自动扫描（§4.6） | dev + net 计数 | 有登记目录启动 → 日志中 `POST /scan` **1 次**；无目录 → **0 次**；启动期同时点刷新 → 仍 **1 次**（在途单例）；`lastScanAt` 未推进的目录出中文跳过提示 |
| 路径校验（E-P3-02/03/04） | 单测（纯函数）+ dev | UNC/超长/非法字符/重复（大小写+尾斜杠）逐条被拦截且发请求数 = 0；提示为中文 |
| Ctrl 框选（F-P3-08 / E-P3-09/10 / A-P3-09） | **浏览器手测 + 临时计数器** | **非恒真**：同一空白轨道区，普通拖拽 → 选 clip（计数 0）；Ctrl+拖拽 → `onSfxMarquee` 计数 1 且弹出浮层；Ctrl+单击（d=0）→ 计数 0、无网络请求；拖出边界 → 区间被钳制在 `[0, extentMs]`；Shift/Meta 拖拽仍为追加选择 |
| 内容来源量化（F-P3-09 / A-P3-10） | 单测（`lib/match.ts`）+ dev | 选区内放 2 个已知 title → 断言 `q` 为二者拼接、`sec=dMs/1000`；空选区 → `q=''`；候选 `durationDiff` 单调不减 |
| 浮层避让（A-P3-10） | 浏览器手测（截图） | 浮层 rect 与选区 rect 无交集；贴左/右/上边缘时吸附且不压盖 |
| 插入/撤销（F-P3-11 / E-P3-16） | dev 手测 | 点插入 → 落点在 `startMs`（帧对齐）、`history.stepDrop` 出现一步、⌘Z 撤销后 clip 消失；锁定轨道 → 中文提示且浮层候选仍在 |
| 虚拟化/分页（A-P3-11） | dev + net | ≥1000 条库上单次请求 `limit≤200`、无整库拉取；DOM 行数 ≤ `VirtualList` 可视+缓冲 |
| 中文可见面（A-P3-13） | grep + `audit-keys --json` | SfxLibraryPanel/SfxRow 可见英文 = 0（白名单除外）；门禁 `ok:true`、`counts` 3082×5、`missing:[]`；语义加载/降级态均为中文 key |
| **语义检索非恒真（§4.7 / E-P3-11/12）** | **单测（融合排序纯函数）+ dev 对照** | ① 造一个"语义相关但**零关键词共词**"的资产（如名 `doom_impact.wav` 配 tag 中文"沉重撞击"、query `沉重的关门声`）→ `semantic=1` 时它进前列、`semantic=0` 时不在/靠后，**证明语义非常真**；② 模型未就绪/`libraryOff=true` → `matchSource='keyword'`、中文降级条出现、结果仍按 `0.70dur+0.30kw` 返回（E-P3-11）；③ 断网但模型已缓存 → 语义仍可用（不依赖远程服务）；④ 融合公式单测：固定 `q/sec`，改 `sec` → 相近时长项排名上升（时长主导 0.55，A-P3-10）；⑤ `passageOfLocal` / 向量字段与音色指纹 `embedding` 不互相覆盖（落盘断言） |
| 铁律/可逆（A-P3-14） | 交付核对 | 不动正式包（字节/SHA256 不变）；`~\.hhai-studio\`/`~\.openfilm\`/素材目录未改；底层 API/面板/词条未删；`tsc --noEmit` 0 错、相关测试全绿、门禁无新增 FAIL |

---

## 8. 风险与难点

| 风险 | 影响 | 应对 |
|---|---|---|
| `searchLibrary` 前提错误（Node-only / 内置库 / duration 对 sound 无效） | 若照 REQ 直连会完全搜不到用户本地音效 | §0.3 已纠正；语义走 §4.7 本地路径，不依赖它 |
| Ctrl 原为"追加选择"修饰键 | 直接加 Ctrl 分支会破坏既有追加选择 | §4.4 从 `additive` 移除 ctrlKey；Shift/Meta 保留追加；Ctrl 仅在**空白轨道区**生效 |
| 浮层遮挡选区（硬约束） | A-P3-10 不通过 | 由 `anchor`+选区像素框定位，默认上/下方，边缘吸附；截图验证无交集 |
| 服务端错误英文外泄 | E-P3-02/03、A-P3-13 不通过 | 前端预校验 + `genericError` 兜底，禁渲染 `e.message` |
| 5 包漏同步一个 key | 门禁 FAIL | v2 共 39 键一次性 5 包同步；`audit-keys --json` 常驻验证；CI 门禁兜底 |
| 1000+ 库全局时长排序 | 客户端做会破坏分页/性能 | 排序下推到服务端 `sec`（API-NEW-01），客户端只接收 `limit=12` |
| **e5 模型文件不在本机（≈139 MB 首用下载）** | 首次语义查询若离线/下载失败会卡住或无结果 | `libraryFileFetched` 按需下载+缓存+并发去重（§4.7.1）；下载期中文 `semanticLoading` 条；失败即降级 §4.7.4，不阻塞列表 |
| **音色指纹 `embedding` 与文本向量混淆** | 拿文本 query 对指纹做余弦 → 结果无意义、A-P3-10 语义测试失败 | 独立字段 `textEmbedding`（§3.4/§4.7.2），`passageOfLocal` 生成；单测断言两字段不互相覆盖；禁止复用 `findSimilarAssets` 的 `embedding` |
| **语义权重压过时长** | A-P3-10"时长为主"硬指标失守 | 冻结 `dur` 权重 0.55 为最大项 + 同分首要 tiebreak 为时长差（§4.7.3）；单测固定 q 改 sec 验证 |
| 插入 bring-in 失败/轨道锁定 | E-P3-16 半插入 | 先 bring 后 place，`edit()` 单次写入；失败保留浮层与候选 |

---

## 9. 残留决策（v2：**三项均已拍板关闭，无待决项**）

- **R-1 ✅ 已采纳**：`GET /api/sfx-library` 加可选 `sec` 参数（API-NEW-01），0 新路由 / 0 新表、向后兼容。
- **R-2 ✅ 用户拍板推翻 v1 保守建议**：**本期接通真语义检索**，不接受 N/A/另立项。实现路径见 §4.7（本地库 `textEmbedding` + 本地 WASM e5 + 余弦/融合排序 + 降级）；不依赖 `searchLibrary`/远程服务。E-P3-11/12 判**适用**。
- **R-3 ✅ 已采纳**：v1 以 38 键为准；v2 因语义加载态再增 1 键 `semanticLoading`，**合计 39 键 × 5 包**（降级条复用既有 `semanticFallback`，不另增）。

---

## 10. 方案冻结声明

- **冻结范围（v2）**：① 数据模型（§3，`SfxRoot/SfxAsset/LibraryPageParams` + 2 视图模型 + detail 分片新增 `textEmbedding` 可选字段，**0 新表**）；② 接口契约（§4，**9 条**：7 复用 API + `sec` + `semantic` 两处参数扩展〔API-NEW-01/02〕+ 本地语义胶水 LIB-02 + 6.2/6.4/4.7 的组件与交互契约）；③ 中文键集（§6，**39 键 ×5 包**）；④ 公共模块处置（§5，含 v2 语义模块）；⑤ 入口恢复 6 处改动点（§4.5）；⑥ **语义检索全契约（§4.7：模型首用下载、textEmbedding 落盘、候选池余弦范围、融合公式 0.55/0.20/0.25、降级、API 开关）**。
- **变更流程**：任何偏离必须更新本文件、重新跑 `audit-keys --json` 与相关单测，并由架构师**书面通知全部受影响开发**；禁止口头约定（G-03）。**本次 v2 由架构师本人执行（R-2 用户拍板），即视为已履行的书面变更通知**。
- **不冻结**：具体 JS 实现细节、CSS 像素值、`VirtualList` 缓冲行数、e5 模型下载的具体 CDN 域名（沿用 `openfilm.dev/library` 的既有机制）。
- **落盘**：`deliverables/software-company/SOLUTION-P3-sfx-2026-11-17.md`（UTF-8 无 BOM + 纯 LF）。

> 开发可据此拆任务卡并开工。冻结线一经确认，并行开发各写各的不会冲突，五条线互不重叠：① 面板/入口（P-002）；② 时间轴框选（P-003）；③ 后端 `sec` + 语义融合排序与 `textEmbedding` 补向量（API-NEW-01/02、§4.7，服务端）；④ 本地语义胶水模块 LIB-02（模型下载/查询向量化/passage 构造，可并入③或独立）；⑤ i18n 39 键集（纯词包，零代码冲突）。
> **v2 提示**：语义线（③④）依赖模型首用下载（≈139 MB）与向量回填，建议由同一开发串行负责以共享 embedder 单例状态；面板/框选线不依赖语义，可先行开工，语义以 `semantic=0` 缺省关闭、就绪后再开。
