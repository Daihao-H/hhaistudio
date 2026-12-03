# 音效库组件与接口契约（第二、三批）

- **日期**：2026-12-03
- **适用范围**：`OPTIMIZATION-1.0.11-PLAN-2026-12-02.md` §3.3 的 **P0-5 / P0-6**（第二批）与 **P1-5 / P1-6 / P1-7**（第三批）
- **性质**：**组件与接口契约**。本文件只定口径，**不包含任何源码改动**。三路开发照此实现即可，不必再互相询问。
- **写作人**：契约（架构口径）。服务端由 @后端开发 落地，前端由 @前端开发 落地，面板拆分由 @桌面端开发 落地。

## 路径缩写

| 缩写 | 实际路径 |
|---|---|
| `UI/sfx/lib/` | `packages/openfilm/studio/ui/src/components/library/sfx/lib/` |
| `UI/sfx/` | `packages/openfilm/studio/ui/src/components/library/sfx/` |
| `SRV` | `packages/openfilm/studio/server/sfx-library.mjs` |
| `SRV/lib/` | `packages/openfilm/studio/server/lib/` |
| `PLAN` | `docs/plans/OPTIMIZATION-1.0.11-PLAN-2026-12-02.md` |

> **行号基准**：本文所有 `文件:行号` 依据 **2026-12-03 的工作区快照**（未提交状态）。该快照下 `sfx-library.mjs`、`libraryFilter.ts`、`libraryOrder.ts`、`query.ts`、`types.ts` 均有**他人并行改动**（`git status` 实测），行号可能随后续提交漂移 —— **以「函数名 + 判定顺序 + 语义」为准，行号仅作定位辅助**。

---

## 0. 结论速览（先看这 20 条）

| # | 结论 | 依据 |
|---|---|---|
| 1 | **筛选 / 排序 / 布尔检索 / 相似度一律在服务端求值**。客户端只持有「条件形状」，不持有「条件求值」。 | `UI/sfx/SfxLibraryPanel.tsx:465-475`（每次只取 80 条）、`SRV:1559-1560`（`PAGE_DEFAULT=80`/`PAGE_MAX=200`）、`UI/sfx/lib/api.ts:10-31`（`SfxAsset` 无 `meta` 字段） |
| 2 | **`LibraryFilter` 是唯一的筛选状态形状**，已存在，**不许造第二套**；字段一字不改。 | `UI/sfx/lib/libraryFilter.ts:30-64` |
| 3 | **`EMPTY_LIBRARY_FILTER` 必须保持冻结**（含内层数组），任何一方不得就地 mutate。 | `UI/sfx/lib/libraryFilter.ts:108-137` |
| 4 | `quick` 是**唯一互斥维度**，与搜索叠加；`folder` **搜索态豁免**；`colors/shapes/ratings/formats` 内部 OR 且**不受** `matchAllTags` 影响；`matchAllTags` **只作用于 `tags`**；维度之间 AND。 | `UI/sfx/lib/libraryFilter.ts:14-21`、`:198-291` |
| 5 | `quick === 'random'` **不改变集合**，只改排序（服务端用 seed 打乱后再分页）。 | `UI/sfx/lib/libraryFilter.ts:206`、`:343-361` |
| 6 | 依赖分析结果的维度（采样率/声道/RMS/峰值位置）**没有分析结果就不通过**（不假装符合）。 | `UI/sfx/lib/libraryFilter.ts:266-288` |
| 7 | **筛选与排序正交：先筛后排，再分页**。排序键 8 个，取自 `LibrarySort`。 | `UI/sfx/lib/libraryFilter.ts:181-292`、`UI/sfx/lib/libraryOrder.ts:33-78`、`UI/sfx/lib/types.ts:31` |
| 8 | **翻页时条件存在面板 state 里，不在页上**；页缓存 key 必须扩到全维度，否则改了条件会命中旧缓存。 | `UI/sfx/lib/pageCache.ts:15-21`、`:31-46` |
| 9 | 「筛选改变列表不闪回顶部」**已由 `filterResetKey` 解决，不重写**；它是数组维度**顺序无关**的。 | `UI/sfx/lib/libraryFilter.ts:294-334` |
| 10 | `saved-filters.json` 应落在 **`<sharedHome>/sfx-library/data/library/saved-filters.json`**（与 `tags.json`/`ai-tags.json`/`analyses.json` 同级）。**PLAN:345 写的 `OPENFILM_HOME\library\saved-filters.json` 是错的**。 | `SRV:114-119`、`:126-132`、`:2358-2360`、`packages/openfilm/src/locations.mjs:19,25` |
| 11 | saved-filters 走**服务端**（`GET/POST/DELETE /api/sfx-library/saved-filters`），因为它是「要跨会话持久化的用户资产」。 | §4.1 |
| 12 | 搜索历史走**前端 localStorage**（`openfilm.sfx.searchHistory`），因为它是「瞬时输入轨迹」，不值得一次网络往返。 | `PLAN:350`、`UI/sfx/lib/preview-prefs.ts:16-28` |
| 13 | 搜索建议词表 = **服务端已有的 `GET /api/sfx-library/tags`**（已含人工标签 + AI 标签），前端不另造词表；前缀匹配、不做 inline 自动补全。 | `SRV:1450-1466`、`:1377`、`UI/sfx/lib/api.ts:199-208` |
| 14 | 相似音效走**服务端新接口** `GET /api/sfx-library/similar?id=&limit=`；**客户端 `findSimilarAssets` 这条路在现架构下不成立**（它要全量 assets+analyses+tags）。 | `UI/sfx/lib/similarity.ts:33-39`、`SRV:1559-1560` |
| 15 | 相似结果**必须逐条标 `mode: 'fingerprint' | 'fallback'`**，退化结果不得伪装成指纹相似度。 | `UI/sfx/lib/similarity.ts:48-53,64-81` |
| 16 | `SfxFilterBar` 是**受控组件**：父持有 `LibraryFilter`，子只渲染 + 上抛 patch；**单向数据流**。 | §2 |
| 17 | 面板拆分**先行**：桌面端先拆并合入，前端再在拆分后的结构上接线；两边不同时改 `SfxLibraryPanel.tsx`。 | `PLAN:337`、`§8` |
| 18 | **收藏（`favoritesOnly`）、最近使用（`quick='recent'` / `sort='lastUsed'`）、UCS 分类、评分、颜色、形状** 在本音效库**没有数据来源或没有分类树**，本轮**先留字段、不渲染控件**。 | §3.5「未找到证据」清单 |
| 19 | 服务端**需要新增**：筛选/排序求值、`facets`、布尔求值、`saved-filters`、`similar` 五块；**既有路由语义一律不改**。 | §4、§5 |
| 20 | 三方文件**零重叠**：后端只碰 `studio/server/**`，前端只碰 `studio/ui/**`，桌面端只碰 `UI/sfx/Sfx*.tsx`。 | §7 |

---

## 1. 现状取证（地基）

### 1.1 已有代码结构

```
packages/openfilm/studio/ui/src/components/library/sfx/
├── AiGeneratePanel.tsx      22,647 B
├── LazyWaveform.tsx          5,431 B
├── SfxLibraryPanel.tsx      90,439 B   ← 面板（待拆）
├── SfxRow.tsx               11,719 B
├── VirtualList.tsx           3,246 B
└── lib/
    ├── api.ts               13,664 B   ← 请求封装
    ├── assetFolderTree.ts   11,655 B   ← 目录归属（assetFolders / assetInFolder）
    ├── assetMeta.ts         12,887 B   ← meta 取值窄化（format/colors/shapes/rating/lastUsedAt）
    ├── audioModelDefault.ts    926 B
    ├── colors.ts             8,578 B   ← 颜色桶
    ├── libraryFilter.ts     11,957 B   ← 筛选模型（地基）
    ├── libraryOrder.ts       4,357 B   ← 排序模型
    ├── match.ts              2,963 B
    ├── pageCache.ts          3,001 B   ← 页缓存
    ├── peaksLoader.ts       11,889 B
    ├── query.ts              9,102 B   ← 布尔检索
    ├── scan-coordinator.ts   5,238 B
    ├── similarity.ts         2,797 B   ← 相似音效
    ├── types.ts              1,968 B
    └── ucs.ts                4,505 B
```

服务端：`packages/openfilm/studio/server/sfx-library.mjs`，路由表见 `SRV:8-28`，落盘结构见 `SRV:35-43`。
挂载：`packages/openfilm/studio/server/server.mjs:75`（import）、`:425`（`parts[0]==='sfx-library'` 分发）。

### 1.2 面板现在怎么取数据（决定一切的前提）

- 面板的过滤相关状态**全是组件内 `useState`，没有全局 store**：`folder`(`:168`)、`typed`(`:169`)、`query`(`:170`)、`page`(`:171`)、`tagFilter: string[]`(`:222`)、`tagQuery`(`:223`)、`tagsOpen`(`:224`)、`view`(`:182`)。
- 列表数据**按页从服务端取**：`SfxLibraryPanel.tsx:465-475`（首屏 `offset:0, limit:PAGE`）、`:487-490`（第二页预取）、`:511-519`（翻页）。页大小由 `SRV:1559-1560` 限制为 80（默认）/ 200（上限）。
- `SfxAsset`（`UI/sfx/lib/api.ts:10-31`）**不含 `meta`** —— 客户端拿不到 `colors` / `shapes` / `star` / `format` / `lastUsedAt`。
- 客户端分析数据只有**当前页**的 peaks（`api.ts:286-290` `loadPeaksOf`），且 `AssetAnalysis`（`UI/sfx/lib/types.ts:34-49`）里的 `embedding` 只有在显式请求时才带。
- 仓库里**没有 zustand**：`UI/src` 全目录检索 `zustand` 仅命中 `libraryFilter.ts` 的注释（`:70`、`:112`）。既有共享状态范式是**模块级单例 + `useSyncExternalStore`**（`UI/sfx/lib/scan-coordinator.ts:15-30,109,114`；`UI/src/lib/preview-prefs.ts:10-45`）。
- `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` **尚不存在**（全目录 glob 0 命中）。

### 1.3 服务端现在能做什么

| 能力 | 现状 | 依据 |
|---|---|---|
| 列表 | `GET /api/sfx-library?offset&limit&q&folder&tag&sec&semantic` | `SRV:8-28`、`:2429-2436`、`:1590-1627` |
| 目录筛选 | 倒排索引，**含子目录**（祖先也建键） | `SRV:1367-1387`（`:1375`） |
| 标签筛选 | 精确匹配、**原样不转小写**、人工+AI 标签合并 | `SRV:1377`、`:1364-1365` |
| 全文检索 | 词加权（名称 > 标签=目录 > 路径），全部词命中 | `SRV:1264-1298` |
| 语义融合 | `score=0.55*dur+0.20*kw+0.25*sem` | `SRV:1638-1699` |
| 标签清单 | `GET /tags` → `{tags:[{tag,count}]}`，上限 5000 | `SRV:1443-1466` |
| 分析数据 | `analyses.json` 有 `duration/sampleRate/channels/rms/peakOffset`；`detail/*.json` 有 `peaks`/`embedding` | `SRV:35-43`、`:535-566` |
| 素材元数据 | `assets.json` 每行带 `meta` 与 `ucsCatId` | `SRV:196-200`、`:35-43` |
| **筛选参数** | **只有 `q`/`folder`/`tag`** —— 没有 duration/rate/channels/rms/color/shape/star/ucs/sort/quick | `SRV:8-28` |
| **排序** | 只有默认 `createdAt→name` 与 `sec` 距离序 | `SRV:373`、`:1614-1619` |
| **收藏** | 无（`/api/library/favorites` 是技能库的，与音效库无关） | `server.mjs:555` |
| **评分读写口** | 无 | `SRV:8-28`（路由表内无） |

---

## 2. 裁决 1：求值在哪一侧（这是三路撞车的根源）

### 2.1 结论

> **筛选、排序、布尔检索、相似度的「求值」一律在服务端；客户端只持有「条件形状」。**
> `LibraryFilter` 既是 UI 状态，也是序列化格式，还是请求参数的唯一来源。

### 2.2 为什么（必须先认下来，否则三路各按各的假设写）

1. **客户端没有全量素材**。列表是服务端分页的，前端一次只有 80 条（`SfxLibraryPanel.tsx:465-475`；`SRV:1559-1560`）。如果在前端接 `buildLibraryFilter`，筛选只会作用在「已经取回的那 80 条」上 → 面板会显示「80 条里筛出 3 条」，而真实命中是几千条，**`total` 直接是错的**。
2. **客户端没有筛选需要的字段**。`SfxAsset`（`api.ts:10-31`）没有 `meta`，所以颜色 / 形状 / 评分 / 格式 / 最近使用**在客户端根本无法判定**；`AssetAnalysis` 只在请求 peaks 时才到齐（`api.ts:286-290`）。
3. **客户端没有全量 embedding**。`findSimilarAssets`（`similarity.ts:33-39`）签名要求 `assets: Asset[]` + `analyses: Record<string, AssetAnalysis>` + `tags: Record<string, string[]>` 三份**全量**；面板只有一页，`analysisOf` 只覆盖当前页（`libraryFilter.ts:99` 的注入点就是这个意思）。
4. **排序必须在服务端做**。`orderLibraryAssets`（`libraryOrder.ts:33-78`）是对「整个集合」排序后再分页；前端排序只能重排当前页，分页会乱。
5. **服务端已经在做同类事**。目录/标签倒排（`SRV:1367-1387`）、加权检索（`:1264-1298`）、语义融合打分（`:1638-1699`）都在服务端。把新的维度也放服务端，是**同一层**，不是新架构。

### 2.3 那客户端那套模型层（`libraryFilter.ts` / `libraryOrder.ts` / `query.ts` / `similarity.ts`）怎么办

**不删、不改语义、不重写。** 它们的角色调整为三件事：

1. **语义的参考实现**：客户端版是逐字可读、带注释、已锁单测的口径说明书（`libraryFilter.test.ts` / `libraryOrder.test.ts` 等 6 个 `.test.ts`）。
2. **一致性 fixture 的来源**：服务端求值器必须用**同一份 fixture**（同一批 asset/meta/analysis）跑出**同一个命中集合**。差一个用例就是红灯。
3. **纯前端用途仍成立的部分**（这些**继续由前端直接调用**，不受本裁决影响）：
   - `filterResetKey`（`libraryFilter.ts:307-334`）—— 纯字符串计算，与数据无关，**继续在前端用**，且它是列表回顶部的唯一判据。
   - `EMPTY_LIBRARY_FILTER`（`:118-137`）—— 前端状态初值 / 「清空」的目标值。
   - `shuffleBySeed`（`:343-361`）—— 服务端随机视角需要同样的算法（同一 seed 同一顺序），**两端各实现一次，行为必须一致**，由 fixture 锁。
   - `sortKeyHasData`（`libraryOrder.ts:86-90`）—— 「某个排序项在这批数据上有没有意义」的判定，前端用它决定**要不要暴露该排序项**（facets 已给出结论时以 facets 为准）。
   - `assetFormat` / `assetColors` / `assetShapes` / `assetRating` / `assetLastUsedAt`（`assetMeta.ts:150-220`）—— **口径定义在这里**，服务端按同口径实现。

### 2.4 一致性怎么保证（不是口号）

**要求新增一条跨端 fixture 测试**（前端 + 后端各跑一遍同一份 JSON fixture）：

- fixture：一组素材（覆盖：有/无 meta、有/无分析、有/无指纹、有/无标签、跨目录、不同评分/颜色/形状/格式/时长/采样率/声道/RMS/峰值位置）。
- 对同一组 `LibraryFilter` 样本（≥ 12 条，覆盖每个维度单独生效、维度组合、边界值），两端算出的**命中 id 集合必须逐条相等**。
- fixture 文件**放仓库里共享**（例如 `packages/openfilm/studio/shared/sfx-filter-fixture.json`），前后端各引一份，**不允许各写各的**。
- 这是**唯一允许「同一语义写两遍」的场景**，因此必须有这条测试兜底。测试不过 = 语义漂移 = 契约违约。

---

## 3. 裁决 2：`LibraryFilter` 的形状与语义

### 3.1 字段表（**一字不改，照抄 `UI/sfx/lib/libraryFilter.ts:30-64`**）

| 字段 | 类型 | 类别 | 组内关系 | 行号 |
|---|---|---|---|---|
| `quick` | `'all'｜'uncategorized'｜'untagged'｜'recent'｜'random'` | **视角（互斥）** | 与搜索叠加，不与其它维度互斥 | `:32`（类型定义 `:27`） |
| `folder` | `string｜null` | 单值 | — | `:34` |
| `colors` | `ColorBucket[]` | 多选 | **OR** | `:36` |
| `shapes` | `string[]` | 多选 | **OR** | `:38` |
| `ratings` | `number[]`（0..5） | 多选 | **OR**（`0` 是合法档位＝未评分） | `:40`、`:238` |
| `formats` | `string[]` | 多选 | **OR** | `:42` |
| `tags` | `string[]` | 多选 | 由 `matchAllTags` 决定 OR/AND | `:44`、`:244-250` |
| `matchAllTags` | `boolean` | 开关 | **只作用于 `tags`** | `:46`、`:19` |
| `ucs` | `string[]` | 多选 | **OR**（`''` ＝「未分类」虚拟键） | `:48`、`:253` |
| `favoritesOnly` | `boolean` | 开关 | — | `:50` |
| `durationMin` / `durationMax` | `number｜null` | **区间**（秒） | min/max 各自可空＝不限 | `:52-53` |
| `sampleRate` | `number｜null` | 单值（Hz） | — | `:55` |
| `channels` | `number｜null` | 单值 | — | `:57` |
| `rmsMin` / `rmsMax` | `number｜null` | **区间**（RMS） | — | `:59-60` |
| `peakOffsetMin` / `peakOffsetMax` | `number｜null` | **区间**（秒） | — | `:62-63` |

**维度之间一律 AND**（`libraryFilter.ts:20`、`:198-291` 的判定顺序 ①→⑭）。

### 3.2 判定顺序（服务端求值器必须逐条对齐 `libraryFilter.ts:198-291`）

| 步 | 判定 | 依据 | 关键细节 |
|---|---|---|---|
| ① | 搜索命中集（`hitIds`） | `:200` | 不在命中集 → 直接淘汰 |
| ② | `quick` 视角 | `:202-206` | `uncategorized`＝无目录归属；`untagged`＝无**用户**标签（`ucs:` 前缀不算，`libraryFilter.ts:140-145`）；`recent`＝`meta.lastUsedAt` 可解析且不在未来（容差 24 h，`:106,153-158`）；`random` **不改集合** |
| ③ | `folder` | `:209` | **搜索态豁免**（`searching` 时不看目录）；**含子目录**（`assetFolderTree.ts:133`） |
| ④ | `colors` OR | `:211-222` | 色桶由 `meta.colors` 分桶（`colors.ts:23-43`） |
| ⑤ | `shapes` OR | `:224-235` | trim + 去点 + 小写 |
| ⑥ | `ratings` OR | `:237-238` | `0` ＝ 未评分，是合法档位 |
| ⑦ | `formats` OR | `:240-241` | `meta.format` 优先，否则按扩展名（`assetMeta.ts:150-159`） |
| ⑧ | `tags` | `:243-250` | **唯一**受 `matchAllTags` 影响的维度 |
| ⑨ | `ucs` OR | `:252-253` | `''` ＝ 未分类 |
| ⑩ | `favoritesOnly` | `:255-256` | |
| ⑪ | 时长区间 | `:258-264` | `analysis.duration` 优先，回落 `asset.duration` |
| ⑫ | 采样率 / 声道 | `:266-272` | **没有分析 → 不通过** |
| ⑬ | RMS 区间 | `:274-280` | **没有分析 → 不通过** |
| ⑭ | 峰值位置区间 | `:282-288` | **没有分析 → 不通过** |

**服务端必须额外遵守的三条**：

1. **「全部维度都空」≠「筛出空集」**。服务端现有 `filterAssetIds` 在「目录和标签都不给」时返回 `[]`，注释明写「『全部』不是一种筛选」（`SRV:1392-1403`）。新求值器必须区分：**无条件 → 走全库路径**（`sortedAssets()`，`SRV:373`），**有条件但无一命中 → 返回空列表 + `total:0`**。
2. **标签匹配是精确、原样、不转小写**（`SRV:1364-1365`），客户端 `owned.includes(tag)` 同口径（`libraryFilter.ts:247-248`）。两边一致，不要「服务端顺手转小写」。
3. **目录维度只有「含子目录」一种口径**，不提供「仅本层」开关 —— 服务端倒排已按祖先建键（`SRV:1375`），客户端 `assetInFolder` 同语义（`assetFolderTree.ts:133`）。`PLAN:328` 说的「含子目录选项」= **沿用既有行为**，不是新增开关。

### 3.3 筛选与排序怎么同时生效

**先筛后排，再分页。三步正交，排序键与筛选条件互不覆盖。**

1. 筛选：服务端按 §3.2 求出**命中 id 集合**（受 `FILTER_LIMIT_MAX = 100000` 约束，`SRV:1311`）。
2. 排序：对命中集合排序。
3. 分页：`offset`/`limit` 切页。

**排序键**（`UI/sfx/lib/types.ts:31`，共 8 个）：

| 键 | 规则 | 依据 | 本轮是否开放 |
|---|---|---|---|
| `name` | `localeCompare('zh-Hans-CN')` | `libraryOrder.ts:41` | ✅ |
| `duration` | 降序 | `:42` | ✅ |
| `createdAt` | 倒序；**字典序**（`toISOString` 定长 UTC 串，字典序即时间序；6 万条约 5 ms vs localeCompare 约 75 ms） | `:63-68` | ✅（默认） |
| `star` | 降序，同星按名称 | `:53-57` | ❌ 无数据，见 §3.5 |
| `size` | 降序，同体积按名称 | `:58-62` | ❌ 无数据 |
| `ucs` | 分类树序；**没有 `ucsRankOf` 就降级按名称** | `:43-52` | ❌ 无分类树，见 §3.5 |
| `lastUsed` | `meta.lastUsedAt` 倒序，解析失败排末尾 | `libraryFilter.ts:161-168` | ❌ 无数据 |
| `loudness` | RMS | — | ⚠️ 有数据（`analyses.json` 有 `rms`），本轮可开放 |

**「置顶」不实现**：音效库没有置顶功能（`UI/sfx/` 下 `pinned` 只出现在 `libraryOrder.ts` 与其测试里），`orderLibraryAssets` 的二次稳定排序（`:71-77`）在本库等价于 no-op，服务端不必实现。

### 3.4 翻页时条件存哪 / 列表不闪回顶部

| 问题 | 结论 | 依据 |
|---|---|---|
| 条件存在哪 | **面板组件 state**（收敛成**一个** `LibraryFilter` 对象），不进 URL、不进服务端 | §2 |
| 翻页时条件 | **不变**（条件与页无关，翻页只改 `offset`） | `SfxLibraryPanel.tsx:511-519` |
| 页缓存 key | **必须扩到全维度**：现在只有 `folder/tags/query/offset/limit`（`pageCache.ts:15-21,31-46`），只改一半维度会命中旧缓存显示错数据。**改法：缓存键 = 归一化后的 `LibraryFilter` + scope + offset + limit**，归一化直接复用 `filterResetKey` 的数组排序口径（`libraryFilter.ts:294-299`），不要自造第二套 | `pageCache.ts:31-46` |
| 列表不闪回顶部 | **已解决，不重写**：虚拟列表的回顶键 = `filterResetKey(filter, {view, columns, randomSeed})`（`libraryFilter.ts:307-334`）。数组维度**顺序无关** → 先勾红再勾蓝与反过来是同一个键，列表不会跳 | `libraryFilter.ts:294-334` |
| `random` 视角 | 集合不变、顺序变。**服务端用 seed 打乱后再分页**（`shuffleBySeed` 同一算法，`libraryFilter.ts:343-361`）；seed 由前端持有并随请求下发，「重新随机」= 换 seed | `libraryFilter.ts:206,336-361` |

### 3.5 本轮**先留字段、不渲染控件**的维度（重要，避免造假功能）

| 维度 | 现状 | 证据等级 |
|---|---|---|
| `favoritesOnly` | 音效库**没有收藏数据源**（`/api/library/favorites` 是技能库的，`server.mjs:555`） | **已核实** |
| `quick='recent'` / `sort='lastUsed'` | `meta.lastUsedAt` **只有读、没有写**（全目录检索只有 `assetMeta.ts`/`libraryFilter.ts`/测试命中，无写入点） | **已核实** |
| `ratings`（评分） | 服务端**没有评分读写口**（`SRV:8-28` 路由表无）；`PLAN:332` 自己写了「后端要有读写口」= **新增工作项**，本轮不做 | **已核实** |
| `colors` / `shapes` | 这两个字段是 **Eagle 导入产物**（`assetMeta.ts:81-93` 说明写入方有多路）。**音效库里有多少数据：未找到证据** | **未找到证据** |
| `ucs` | 仓库内**没有 UCS 分类数据表**（`ucs.ts:7-11` 明说「目标项目没有这套分类树」）。服务端虽有 `ucsCatId` 字段（`SRV:198`）与写入口 `setAssetsUcs`（`SRV:802-827`），但**没有分类表 → 没有可展示的分类名**，也无法按分类树排序 | **已核实** |

**规则**：facets 里某维度计数为 0 → **不渲染该控件**（与 `sortKeyHasData` 的既有思路一致，`libraryOrder.ts:80-89`）。绝不渲染「点了没反应」的空维度。

---

## 4. 裁决 3：saved-filters 接口契约（P1-5）

### 4.1 存储位置（**纠错**）

| 项 | 值 |
|---|---|
| **正确路径** | `<sharedHome>/sfx-library/data/library/saved-filters.json` |
| 默认展开 | `~/.hhai-studio/sfx-library/data/library/saved-filters.json` |
| **PLAN:345 写的** | `OPENFILM_HOME\library\saved-filters.json` → **错，不要用** |

**依据**：
- `SRV:114-119`：`dataRoot = root/data`；`library = dataRoot/library`；`detail = library/detail`。
- `SRV:126-132`：`assets.json` / `tags.json` / `ai-tags.json` / `analyses.json` / `failures.json` / `roots.json` **全部落在 `library/` 下**。
- `SRV:2358-2360`：`ensureInit()` → `init(path.join(sharedHome(), 'sfx-library'))`。
- `packages/openfilm/src/locations.mjs:19,25`：`studioHomeDir() = OPENFILM_HOME || ~/.hhai-studio`；`sharedHome() = OPENFILM_SHARED_HOME || studioHomeDir()`。

**为什么 PLAN 的路径不行**：写成 `OPENFILM_HOME\library\` 会造出**第二个**音效库数据目录 —— 它不在 `init()` 的管辖范围内（`SRV:114-119`），不参与 `JsonFile` 的落盘/flush 机制（`SRV/lib/json-store.mjs:106-171`），也不随 `OPENFILM_SHARED_HOME` 走。等于造出一个「没人维护、跨机器不同步」的孤儿目录。

**落地方式**：用 `JsonFile` 落盘（与 `roots.json` 同机制，`SRV:131`），自动防抖 + 原子写（`json-store.mjs:89-93,151-171`）。**不用**手写 `fs.writeFileSync`。

### 4.2 路由与形状

挂载在既有 `/api/sfx-library` 下（`SRV:2575-2577` 的 `sfxLibraryRoute`），新增三段：

```
GET    /api/sfx-library/saved-filters
POST   /api/sfx-library/saved-filters
DELETE /api/sfx-library/saved-filters      body: { id }
```

> DELETE 用 **body 传 id**，不用路径参数 —— id 由用户命名派生，可能含中文/斜杠，路径编码会踩坑。既有 `DELETE /folders` 也是 body（`SRV:2517-2523`）。

**条目形状**：

```jsonc
{
  "id": "f_7a3c1b2d",        // 服务端生成，稳定不重复
  "name": "雨夜城市 5-30s",  // 用户命名
  "filter": { /* 完整 LibraryFilter 对象，19 个字段 */ },
  "createdAt": "2026-12-03T10:11:12.000Z",
  "updatedAt": "2026-12-03T10:11:12.000Z"
}
```

**`filter` 字段就是 `LibraryFilter` 的原样 JSON**（`libraryFilter.ts:30-64`），字段名**一字不改**、**不另造外层**。这正是 `PLAN:344` 说的「`LibraryFilter` 已经是这个形状，直接存」。

**响应体**：

| 路由 | 请求体 | 成功响应 |
|---|---|---|
| `GET` | — | `{ "filters": [ 条目… ], "skipped": 0 }`（`skipped`＝本次读取被跳过的坏条目数，见 §4.4） |
| `POST` | `{ "name": "…", "filter": {…}, "id": "可选" }` | `{ "ok": true, "saved": { 条目… }, "replaced": false }` |
| `DELETE` | `{ "id": "f_…" }` | `{ "ok": true, "removed": "f_…" }` |

**POST 的 `id` 语义**：`id` 缺省 = 新建（服务端生成）；给了 `id` = 更新该条（名字变了也更新）；**名字已存在但 `id` 不同 = 视为更新那一条**（保留原 id，`replaced: true`）—— 同名覆盖，不报 409。理由：用户重复保存同一套条件是常态，报错反而要求用户先查重。

### 4.3 错误语义

| 情况 | 状态码 | `error` 文案（服务端 `HttpError` + `json`，`SRV:72`） |
|---|---|---|
| `name` 缺失 / 非字符串 / 空 | 400 | `请给这条筛选起个名字` |
| `name` 超长（> 64 字符） | 400 | `名字太长了（最多 64 个字符）` |
| `filter` 不是对象 | 400 | `筛选条件不是一个对象` |
| `filter` 含未知字段 | 400 | `筛选条件里有不认识的字段：<字段名>`（**只允许前端写入，服务端拒绝**；读取旧文件时才宽容，见 §4.4） |
| `filter` 某字段类型错（如 `colors` 不是数组） | 400 | `筛选条件里的 colors 应该是数组` |
| 已存满 100 条 | 409 | `保存的筛选最多 100 条` |
| `DELETE` 的 id 不存在 | 404 | `没有这条保存的筛选` |

**约定**：错误响应体一律 `{ "error": "<可读中文>" }`；前端 `call()` 已经按 `data.error` 抛错（`api.ts:93-95`），前端直接 `catch` 展示即可，不需要再解析。

### 4.4 坏条目处理口径（**逐字段宽容、逐条严格**）

**读取时**（服务端 `JsonFile.load()` 已有的兜底继续生效：文件不是 JSON 或不是数组 → 隔离 + 回落空数组，`SRV/lib/json-store.mjs:126-131`）：

| 坏法 | 处置 | 计入 `skipped` |
|---|---|---|
| `filter` 不是对象 | **跳过整条** | ✅ |
| `name` 缺失或空串 | **跳过整条**（无名条目没法在下拉里显示） | ✅ |
| `id` 缺失 | 服务端补生成 | ❌ |
| `filter` 里有**未知键** | **丢弃该键，保留条目**（前向兼容：新版本加字段时旧版本读得懂） | ❌ |
| `filter.colors` 不是数组 | **丢弃该字段**（回落「不限」），保留条目 | ❌ |
| `filter.durationMin` 不是数字 | **丢弃该字段**，保留条目 | ❌ |
| `filter.colors` 里有不认识的色桶名（如 `chartreuse`） | **丢弃该值**，保留条目 | ❌ |
| `filter.tags` 里的标签在库里不存在 | **保留**（标签以后可能重新加上） | ❌ |

**服务端另记一行 warn 日志**（含 id 与原因），便于定位手改坏的文件。

**写入时**：一律严格（§4.3），因为写入方是我们自己的前端。

### 4.5 前端消费入口

| 入口 | 行为 |
|---|---|
| 筛选栏右侧「保存当前筛选」 | 打开命名输入 → `POST` → 成功后下拉里出现该条 |
| 筛选栏的「已保存筛选」下拉 | 列出全部条目（按 `updatedAt` 倒序）；点一条 → **整对象替换**当前 `LibraryFilter`（**不是 patch 合并**，避免残留旧条件）→ 重新请求第一页 |
| 每条右侧 × | `DELETE` |
| 「面板记住上一次」 | `localStorage` 存**最近一次的完整 `LibraryFilter`**，key = `openfilm.sfx.lastFilter`；面板挂载时恢复。key 前缀沿用既有约定 `openfilm.`（`UI/src/lib/preview-prefs.ts:16`）；无 localStorage 时按 `preview-prefs.ts:18-28` 的内存兜底 |
| 「一键清空」 | 把当前 `LibraryFilter` 换成一个**新的**等价于 `EMPTY_LIBRARY_FILTER` 的对象（**不能直接用冻结的常量当 state**，否则后续 patch 会撞冻结）—— 对应 `PLAN:347` 的「一条记录能一键清空」 |

**「记住上一次」与「已保存筛选」是两件事**：前者是「我刚才用的条件」（本地、单机、会话级便利），后者是「我存起来的条件」（服务端、跨会话、跨机器可见）。两者**不合并**。

---

## 5. 裁决 4：搜索历史与建议（P1-6）

### 5.1 历史存哪：**前端 localStorage**

**结论**：`localStorage`，key = `openfilm.sfx.searchHistory`，**服务端不存**。

**理由**：
1. `PLAN:350` 已写明「最近 10 条搜索词（**本地存**）」。
2. 它是**单人单机的高频瞬时态**：写一次 = 一次网络往返，而收益只是「回选一个词」。
3. 它是「这台机器上这个人的输入习惯」，不随工程走、不需要被服务端承认。音效库本身也是本机目录 + 本机索引（`roots.json` 在本地）。
4. **分界原则**：**要跨会话持久化、要在别的机器上也看得到的用户资产 → 服务端**（saved-filters）；**瞬时输入轨迹 → 本地**（搜索历史）。P1-5 走服务端、P1-6 走本地，不是口径不一致，是两类东西。

**具体口径**：

| 项 | 规则 |
|---|---|
| 条数上限 | **10 条**（`PLAN:350`） |
| 去重 | 同词再次搜索 → **移到最前**，不追加重复 |
| 去重键 | `trim()` 后**转小写**（与检索口径一致，`SRV:1235-1240` 全部转小写） |
| 保存值 | `trim()` 后的**原样文本**（展示用） |
| 空串 | 不记 |
| 何时记 | **只要真正发起了检索就记**（`query` 生效那一刻），**不记中间态** —— 面板有 200 ms 防抖（`SfxLibraryPanel.tsx:259-263`），防抖期间不写 |
| 结果为空 | **也记**（用户意图已表达，没结果不代表没搜过） |
| 何时展示 | 搜索框**获得焦点**时，在输入框下方展示历史（最多 10 条 + 「清空历史」） |
| 清除 | 提供「清空历史」按钮，一键清空 |

### 5.2 建议词表从哪来：**服务端已有的 `GET /api/sfx-library/tags`**

- 路由已存在（`SRV:2498-2499` → `listTags()`，`SRV:1450-1466`），返回 `{ tags: [{ tag, count }] }`。
- 该清单**已包含人工标签 + AI 标签**（`SRV:1377` 同时索引 `state.tags` 与 `state.aiTags`），上限 5000 条（`SRV:1443`）。
- 前端已有封装 `listTags()`（`api.ts:205-208`），**直接复用，不另造词表**。
- 计数与筛选同源（`SRV:1445-1448`）→ 建议里点一个词去搜，结果条数与词表上的数字必然一致。

### 5.3 前缀补全规则（写死，别自由发挥）

| 项 | 规则 |
|---|---|
| 匹配方式 | **前缀匹配**：`tag.toLowerCase().startsWith(prefix.toLowerCase())`。**不做子串匹配** |
| 大小写 | 两侧都转小写比较（与检索一致，`SRV:1235`） |
| 触发 | 输入长度 ≥ 1 才补全；**空输入**时展示「历史 + 热门标签」 |
| 排序 | `count` 降序 → 同 count 按 `localeCompare('zh-Hans-CN')`（与 `SRV:1462`、`libraryOrder.ts:41` 同一口径） |
| 条数 | 最多 **10 条**（与历史同量级） |
| 排除 | **过滤掉 `ucs:` 前缀的标签**（`UCS_TAG_PREFIX`，`libraryFilter.ts:103`；服务端 `cleanTags` 也把 `ucs:` 排除在手动标签外，`SRV:829-839`）—— 它们是分类 id 不是人类可读的词 |
| 交互 | **下拉候选，不做 inline 自动补全**。理由：inline 会与用户正在输入的内容打架，且中文输入法组合期（IME）会持续改写文本导致补全抖动。下拉里点候选 = 用候选词**整体替换**输入框内容并发起检索 |

### 5.4 P0-6 Boolean 检索接线（顺带定死，因为同一路前端）

**结论**：布尔语法**在服务端求值**（理由同 §2.2：客户端只有一页素材，且服务端已有加权全文检索 `SRV:1264-1298`，改成客户端朴素子串匹配等于**把现有检索质量改差**）。

**语法（逐字照抄 `UI/sfx/lib/query.ts`，服务端必须实现同一套）**：

- 操作符（大小写不敏感）：`AND`/`&&`/`且`/`并且`、`OR`/`||`/`或`、`NOT`/`!`/`非`/`不含`（`query.ts:31-33`）。
- 括号 `(` `)`（`query.ts:69-78`）。
- 引号 `"` `“` `”` 包住含空格的词（`query.ts:61-64`）。
- **相邻词之间隐式 AND**（`query.ts:85-97`）：`转场 重击` ≡ `转场 AND 重击`。
- 优先级：`NOT` > `AND` > `OR`（`query.ts:108`）。
- 命中范围：名称 / 路径 / 标签 / **目录名**（`query.ts:227-234`，目录也算命中是刻意为之，`query.ts:231-233`）。
- 非法语法：`parseQuery` 返回 `null` → `buildQuery` 返回 `{ valid:false }`（`query.ts:257-263`）。

**接口**：复用 `GET /api/sfx-library?q=<表达式>`。服务端识别到布尔语法时走布尔求值，否则走现有加权检索（**老行为不变**）。响应里回 `mode: 'boolean' | 'keyword' | 'semantic'` 供前端提示。

**错误提示（前端）**：`buildQuery(...).valid === false` 时，在搜索框下方给一行可读提示（例：`语法有误：括号没有闭合`），**不弹窗、不清空输入**。判定必须用 `query.ts` 的 `buildQuery`，不要自己写正则判断。

---

## 6. 裁决 5：相似音效（P1-7）

### 6.1 结论：**服务端新接口**，不另开算法

```
GET /api/sfx-library/similar?id=<assetId>&limit=5
```

**为什么不能直接用前端的 `findSimilarAssets`**：它要求全量 `assets: Asset[]` + 全量 `analyses: Record<string, AssetAnalysis>` + 全量 `tags: Record<string, string[]>`（`similarity.ts:33-39`），而面板一次只有 80 条（`SRV:1559-1560`），且 `SfxAsset` 没有 `meta`（`api.ts:10-31`）。**这条路在现架构下不成立**。

**但算法口径不许另写**：服务端实现必须逐字对齐 `similarity.ts`（见 §6.3），并纳入 §2.4 的 fixture 一致性测试。

### 6.2 候选池（性能边界，必须写死）

- 候选池 = **当前筛选条件下的命中集合**（服务端内存里已有 id 列表），**不是全库**。
- **上限 2000 条**：按当前排序取前 2000。超过时响应带 `candidatesTruncated: true`，前端提示「相似结果在当前筛选的前 2000 条内计算」。
- 理由：相似度要读 embedding，embedding 在 `detail/*.json` 分片里（`SRV:35-43`、`:562`），分片按需换入、常驻上限 24 片（`SRV:257-259`）。不限候选池 = 一次请求可能换入几十个分片。
- 若实测单请求 > 2 s，把上限降到 500（**参数可调，不锁死**）。
- **候选池随筛选联动**：在「雨夜城市」筛选下问「这条像谁」，得到的是该筛选内的相似条目 —— 这是符合直觉的，也让 P1-7 与 P0-5 天然共享上下文。

### 6.3 算法口径（照抄 `UI/sfx/lib/similarity.ts`）

| 步骤 | 规则 | 依据 |
|---|---|---|
| 跳过 | 自己、非 `audio` 种类 | `similarity.ts:46` |
| 有指纹 | 双方都有 `embedding` → `cosineSimilarity`（**长度不等直接 0**） | `:48-51`、`:4-16` |
| 无指纹 | 退化为 `fallbackScore`：共同标签 `min(1, shared*0.35)` + 时长比 `*0.2` + 响度差 `max(0, 0.15-loudnessDelta)`，整体 `*0.6` | `:64-81` |
| 加分 | 共同标签每多一个 `+0.03` | `:55-56` |
| 排序 | 按 `score` 降序取前 `limit` | `:61` |
| 展示值 | `percent = similarityPercent(score)`（-1~1 → 0~100） | `:19-21` |

### 6.4 **退化必须显式标注**（硬要求）

响应逐条带 `mode`：

```jsonc
{ "id": "a_1", "score": 0.83, "percent": 91, "mode": "fingerprint" }
{ "id": "a_2", "score": 0.41, "percent": 70, "mode": "fallback" }
```

- `mode: 'fallback'` 的条目，前端**不得**显示成「音色相近 70%」，必须显示「基于标签与时长的近似」。
- 理由：`fallbackScore` 的量纲和指纹相似度**不是一回事**（`:64-81` vs `:4-16`），混在一起展示会误导用户 —— 这是 `PLAN:354-356` 说「音频指纹」时最容易出的事故。

**顶层响应**：

```jsonc
{
  "ok": true,
  "id": "a_0",
  "mode": "mixed",              // 整批：fingerprint / fallback / mixed
  "candidatesTruncated": false,
  "items": [ … ]
}
```

### 6.5 前端呈现

- 面板里给一条音效一个「相似」入口 → 打开一个分组（面板现有「分组」形态，`PLAN:355`）。
- 组内每条显示：名称 + 时长 + `mode` 提示文案 + 试听。
- **不把 embedding 下发到浏览器**。

---

## 7. 裁决 6：`SfxFilterBar` 的 props 与状态接口

### 7.1 数据流（单向）

```
面板（SfxLibraryPanel）
  │  持有 LibraryFilter state（唯一真相）
  │  计算 facets / sortKeys / dirty
  ├──────────────► SfxFilterBar（受控组件）
  │                    │  只渲染 + 上抛 patch
  │                    └──────────► onChange(patch) / onClear() / onSortChange(sort)
  │
  ├──────────────► 服务端 GET /api/sfx-library?<filter 参数>
  └──────────────► 列表 / 虚拟列表（回顶键 = filterResetKey(...)）
```

- **父持有、子受控**：`SfxFilterBar` **不持有**筛选条件，**不发请求**，**不改语义**。
- **单向数据流**：父 → 子是 props，子 → 父是事件回调。**不做双向绑定**。
- **理由**：
  1. 单一真相，避免「面板一份条件、筛选栏一份条件」的经典漂移。
  2. `filterResetKey` 需要**全量**条件才能算（`libraryFilter.ts:307-334`），子组件拿不全就画不出正确状态。
  3. saved-filters 序列化与「记住上一次」要读全量条件。
  4. 面板现在的过滤状态**分散在 7 个 `useState`**（`SfxLibraryPanel.tsx:168-171,222`），接线时要**一次性收敛成一个 `LibraryFilter` 对象**，不做增量双写。

### 7.2 Props

```ts
import type { LibraryFilter } from './lib/libraryFilter.ts';
import type { LibrarySort } from './lib/types.ts';
import type { ColorBucket } from './lib/colors.ts';

/** 当前库有哪些维度有数据（计数为 0 的维度不渲染控件） */
export interface SfxFilterFacets {
  ratings: number[];                      // 有素材的评分档
  colors: ColorBucket[];                  // 有素材的色桶（COLOR_BUCKETS 的顺序）
  shapes: string[];
  formats: string[];
  ucs: { id: string; label: string; count: number }[];
  durations: number[];                    // 预设档（0.5 / 2 / 5 / 30）
  sampleRates: number[];
  channels: number[];
  sortKeys: LibrarySort[];                // 已经按 sortKeyHasData 过滤过的可选项
}

export interface SfxSavedFilter {
  id: string;
  name: string;
  filter: LibraryFilter;
  createdAt: string;
  updatedAt: string;
}

export interface SfxFilterBarProps {
  /** 当前生效的筛选条件（唯一真相） */
  value: LibraryFilter;
  /** 改条件：只传要改的字段，父组件负责合并成一个新对象 */
  onChange: (patch: Partial<LibraryFilter>) => void;
  /** 一键清空 */
  onClear: () => void;
  /** 是否有生效条件（决定「清空」按钮可用态） */
  dirty: boolean;

  /** 可用维度清单 */
  facets: SfxFilterFacets;

  /** 排序（与筛选正交，物理上住在同一根栏里） */
  sort: LibrarySort;
  onSortChange: (sort: LibrarySort) => void;

  /** 已保存的筛选（P1-5）；未实现时传 undefined */
  savedFilters?: SfxSavedFilter[];
  onSaveCurrent?: () => void;
  onApplySaved?: (id: string) => void;
  onDeleteSaved?: (id: string) => void;

  /** 窄栏折叠态：折叠时只留视角切换 + 搜索 + 排序 */
  compact?: boolean;
}
```

### 7.3 状态归属表（**一条判据**）

> **「关掉面板再打开就该消失」= 控件态（归 `SfxFilterBar` 自己）；
> 「切走再切回还该在」= 筛选条件（归 `LibraryFilter`）。**

| 状态 | 归属 | 说明 |
|---|---|---|
| 19 个筛选字段 | **`LibraryFilter`**（面板持有） | 进 `filterResetKey`、进 saved-filters、进「记住上一次」 |
| 排序键 | 面板持有（**不放在 `LibraryFilter` 里**） | `LibraryFilter` 里**没有** sort 字段（`libraryFilter.ts:30-64`）→ 不许往里加，否则 `filterResetKey` 与序列化都要改 |
| `random` 的 seed | 面板持有 | `filterResetKey` 的 `extra.randomSeed`（`libraryFilter.ts:309,332`） |
| 标签下拉展开/收起、标签输入草稿、时长区间展开态、面板折叠态 | **`SfxFilterBar` 内部** | 控件态，不进 `filterResetKey`、不序列化 |
| 视图模式 `view` / 列数 `columns` | 面板持有（`filterResetKey` 的 extra） | `SfxLibraryPanel.tsx:182` |

### 7.4 「谁拥有过滤语义」

- **语义的定义**：本文档 §3.2 的判定顺序表（与 `libraryFilter.ts:198-291` 一一对应）。
- **语义的执行**：服务端求值器（§2）。
- **客户端的角色**：持有形状、算 `filterResetKey`、把条件翻译成请求参数、渲染。
- **客户端的 `buildLibraryFilter` 不接进列表链路**，但**保留并保持单测全绿** —— 它是 fixture 一致性测试的**参考实现**。

### 7.5 `LibraryFilter` 的状态放哪（仓库里没有 zustand）

本仓库**没有 zustand**（§1.2）。沿用既有范式：**模块级单例 + `useSyncExternalStore`**。

- 新建 `UI/sfx/lib/sfx-filter-store.ts`：持有当前 `LibraryFilter`、`sort`、`seed`、`view`、`columns`，暴露 `useSfxFilter()` / `useSfxSort()` 等。
- 范式照抄 `UI/sfx/lib/scan-coordinator.ts:15-30,109,114`（发布订阅 + `useSyncExternalStore`）。
- 依赖注入照抄 `libraryFilter.ts:74-100` 的 `FilterDeps` 思路：**模型层零 store 依赖**（`libraryFilter.ts:66-73`）。
- **不新建 zustand**：会引入仓库里不存在的依赖与第二种状态范式。

---

## 8. 裁决 7：谁拥有哪个文件

| 文件 | 归属 | 本轮动作 | 硬约束 |
|---|---|---|---|
| `UI/sfx/SfxLibraryPanel.tsx` | **@桌面端开发** | **先拆**成三块，行为不变 | 拆分期间**不碰筛选语义** |
| `UI/sfx/SfxFilterBar.tsx`（新建） | **@桌面端开发**（拆） | 受控组件骨架 + 控件态 | **不持有** `LibraryFilter`；不发请求 |
| `UI/sfx/SfxTagRail.tsx`（新建） | @桌面端开发（拆） | 现有标签侧栏 | — |
| `UI/sfx/SfxAssetGrid.tsx`（新建） | @桌面端开发（拆） | 现有网格/列表 | — |
| `UI/sfx/lib/sfx-filter-store.ts`（新建） | **@前端开发** | 筛选状态单例 | 模块级单例 + `useSyncExternalStore` |
| `UI/sfx/lib/sfx-search-history.ts`（新建） | @前端开发 | localStorage 历史 | key `openfilm.sfx.searchHistory` |
| `UI/sfx/lib/libraryFilter.ts` | @前端开发 | **不改语义**；可加类型/工具函数 | 语义改动必须先改本契约 |
| `UI/sfx/lib/libraryOrder.ts` | @前端开发 | 不改语义 | `sortKeyHasData` 复用 |
| `UI/sfx/lib/query.ts` | @前端开发 | 不改语义 | 布尔语法来源 |
| `UI/sfx/lib/similarity.ts` | @前端开发 | 不改语义 | 相似口径来源 |
| `UI/sfx/lib/api.ts` | @前端开发 | 加 filter 参数编码 + `listFacets` / `listSavedFilters` / `saveFilter` / `deleteSavedFilter` / `similarAssets` | 既有导出函数**不改签名** |
| `UI/sfx/lib/pageCache.ts` | @前端开发 | **key 扩到全维度** | 用 `filterResetKey` 同源归一化 |
| `UI/sfx/lib/types.ts` | @前端开发 | 加 `SfxFacet` / `SfxSavedFilter` / `SfxSimilarItem` | 既有类型不改 |
| `UI/sfx/lib/assetMeta.ts` `colors.ts` `ucs.ts` | @前端开发 | 只读引用 | 不改 |
| `SRV`（`sfx-library.mjs`） | **@后端开发** | 新增 filter/sort/facets/boolean/saved-filters/similar | **既有路由语义一律不改** |
| `SRV/lib/sfx-filter.mjs`（新建） | @后端开发 | 筛选/排序求值 | 口径对齐 §3.2 |
| `SRV/lib/sfx-boolean.mjs`（新建） | @后端开发 | 布尔求值 | 口径对齐 §5.4 |
| `SRV/lib/sfx-similar.mjs`（新建） | @后端开发 | 相似求值 | 口径对齐 §6.3 |
| `SRV/lib/sfx-saved-filters.mjs`（新建） | @后端开发 | saved-filters 读写 | 落盘 §4.1 |
| `packages/openfilm/studio/shared/sfx-filter-fixture.json`（新建） | @后端开发起草，**@前端开发共同维护** | 一致性 fixture | 前端**不得**另写一份 |
| `docs/plans/SFX-LIBRARY-CONTRACT-2026-12-03.md` | 契约（本文件） | — | 只读 |

**三方零重叠**：`studio/server/**` ↔ `studio/ui/**` ↔ `UI/sfx/Sfx*.tsx`。唯一需要人工串行的是 `SfxLibraryPanel.tsx`（见 §9）。

> **开工前的对齐动作**：`git status` 实测，`SRV`（`sfx-library.mjs`）与 `UI/sfx/lib/{libraryFilter,libraryOrder,query,types}.ts` 在本契约写作时**已有他人并行改动**（未提交）。后端与前端动手前**先与当前工作区对齐**（rebase 或确认改动不重叠），不要覆盖他人内容。

---

## 9. 依赖关系与顺序

### 9.1 依赖图

```
        ┌──────────────── @桌面端开发：拆面板（不改行为） ────────────────┐
        │                                                                  │
        ▼                                                                  │
@前端开发：LibraryFilter 收敛 + sfx-filter-store + SfxFilterBar 接线 ◄──────┘
        │                     │                        │
        │                     │                        └──▶ @后端开发：saved-filters（P1-5）
        │                     └──▶ @后端开发：filter/sort/facets（P0-5）
        │                     └──▶ @后端开发：boolean 求值（P0-6）
        │
        ├──▶ @前端开发：搜索历史 + 建议（P1-6）★ 无依赖，可立即开工
        │
        └──▶ @后端开发 + @前端开发：similar（P1-7）★ 弱依赖 P0-5（候选池口径）
```

### 9.2 硬依赖 / 可并行

| 项 | 依赖 | 理由 |
|---|---|---|
| P1-5（saved-filters） | **必须等** P0-5 的 `LibraryFilter` 定稿 | 存的就是这个对象；形状没定不能定序列化格式 |
| P1-7（similar） | **弱依赖** P0-5 | 候选池 = 筛选结果集。P0-5 未完成时按「无筛选 ＝ 全库」先实现，**接口不变** |
| P1-6（历史/建议） | **无依赖** | 词表来自既有 `/tags`；历史纯本地 → **可立即开工** |
| P0-6（Boolean） | 与 P0-5 **共用服务端求值层** | 两者的服务端实现要在同一个 `sfx-filter.mjs` 里落，**接口必须先定**（本契约已定） |
| P2-8（智能文件夹） | 必须等 P1-5 | `PLAN:358-360` 已写明 |
| P2-9（批量重命名） | 无依赖 | `SRV:2528-2531` 已有 `move-many` |

### 9.3 建议执行顺序

| 序 | 做什么 | 谁 | 完成标志 |
|---|---|---|---|
| **T0** | 拆 `SfxLibraryPanel.tsx` → `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid`，**行为零变化** | @桌面端开发 | 面板可用，列表行为与拆分前一致 |
| **T1a** | 服务端：filter/sort/facets/boolean 求值 + fixture | @后端开发 | fixture 一致性测试全绿 |
| **T1b** | 前端：`sfx-filter-store` + `LibraryFilter` 收敛 + `SfxFilterBar` 接线 + `pageCache` key 扩展 | @前端开发 | 筛选栏可用 |
| **T2** | P0-5 联调 | 前后端 | **验收**：筛选与排序同时生效且可叠加；组合条件翻页后保持；筛选改变不闪回顶部（`filterResetKey`） |
| **T3** | P0-6 Boolean 联调 | 前后端 | 验收：`雨 AND (街道 OR 巷) NOT 音乐` 可用；错误语法给可读提示（`PLAN:341`） |
| **T4** | P1-6 历史 + 建议 | @前端开发 | 验收：搜过的词能找回；输入已有标签前缀能补全（`PLAN:352`） |
| **T5** | P1-5 saved-filters | 后端 + 前端 | 验收：保存 → 重启 → 条件还在；一条记录能一键清空（`PLAN:347`） |
| **T6** | P1-7 similar | 后端 + 前端 | 验收：给一条素材能看到 5 条相似（`PLAN:356`），且退化结果有标注 |

### 9.4 三处会撞车的地方（必须串行）

1. **`SfxLibraryPanel.tsx`**：桌面端拆分 vs 前端接线。
   → **拆分先行、拆分合入后再接线**。前端的接线改动落在 `SfxFilterBar.tsx` 与新建的 store 文件里，**不与拆分同时改同一个文件**。
2. **`UI/sfx/lib/pageCache.ts` 的 key 形状**：只有前端改，但它必须与服务端 filter 参数**同步**。
   → 前端改 key 时**必须**用 `filterResetKey` 的同源归一化（`libraryFilter.ts:294-299`），**不自造第二套**；否则「改了条件命中旧页」会显示错数据，而且这种错**肉眼很难发现**。
3. **`SRV`**：后端独占。
   → 前端**不得**改服务端任何文件；需要新接口就在本契约里提，后端实现。

---

## 10. 接口一览（后端照抄）

### 10.1 扩展：`GET /api/sfx-library`

**新增查询参数**（扁平、可重复、名字与 `LibraryFilter` 字段一一对应）：

| 参数 | 对应字段 | 取值 | 缺省 | 备注 |
|---|---|---|---|---|
| `quick` | `quick` | `all`/`uncategorized`/`untagged`/`recent`/`random` | `all` | |
| `folder` | `folder` | 路径 | 不限 | **含子目录** |
| `color` | `colors[]` | 色桶名，**可重复** | 不限 | 内部 OR |
| `shape` | `shapes[]` | 名，**可重复** | 不限 | 内部 OR |
| `star` | `ratings[]` | `0..5`，**可重复** | 不限 | `0` ＝ 未评分 |
| `fmt` | `formats[]` | 扩展名，**可重复** | 不限 | 内部 OR |
| `tag` | `tags[]` | 标签，**可重复** | 不限 | 精确、原样、不转小写 |
| `tagAll` | `matchAllTags` | `1` | `0` | 只作用于 `tag` |
| `ucs` | `ucs[]` | catId，**可重复** | 不限 | `__none__` ＝ 未分类 |
| `fav` | `favoritesOnly` | `1` | `0` | 本库无数据源，暂不开放 |
| `durMin` / `durMax` | `durationMin/Max` | 秒 | 不限 | |
| `rate` | `sampleRate` | Hz | 不限 | |
| `ch` | `channels` | 声道数 | 不限 | |
| `rmsMin` / `rmsMax` | `rmsMin/Max` | RMS | 不限 | |
| `pkMin` / `pkMax` | `peakOffsetMin/Max` | 秒 | 不限 | |
| `sort` | （排序，不在 `LibraryFilter` 内） | `name`/`duration`/`createdAt`/`star`/`size`/`ucs`/`lastUsed`/`loudness` | `createdAt` | |
| `seed` | （random 视角） | 整数 | `0` | 只在 `quick=random` 时有意义 |

**规则**：
- **未知参数一律忽略**（前向兼容，老客户端不受影响）。
- **已知参数的非法值一律 400**（快速失败，不静默降级）：`{ "error": "…" }`。
- `ucs` 的「未分类」用哨兵 `__none__`（空串会被 URL 参数层丢弃，`api.ts:101-104`）。
- **响应体只追加不改**：现有 `{ version, roots, items, total }`（`api.ts:60-65`）**不变**，新增：

```jsonc
{
  "version": 42, "roots": [...], "items": [...], "total": 1234,
  "filter": { /* 归一化后的 LibraryFilter：服务端真正生效的条件 */ },
  "sort": "createdAt",
  "mode": "list"        // list | boolean | semantic
}
```

`filter` 回显的作用：前端能核对「我发的条件」与「服务端认的条件」是否一致（归一化会去掉空值、去重、排序数组），避免静默降级。

### 10.2 新增：`GET /api/sfx-library/facets`

返回「哪些维度有数据、有什么取值、每个取值多少条」：

```jsonc
{
  "ratings": [0, 3, 5],
  "colors": ["blue", "red"],
  "shapes": ["circle"],
  "formats": ["wav", "mp3"],
  "ucs": [],
  "durations": [0.5, 2, 5, 30],
  "sampleRates": [48000],
  "channels": [1, 2],
  "sortKeys": ["name", "duration", "createdAt", "loudness"]
}
```

- `sortKeys` 已按 `sortKeyHasData` 过滤（`libraryOrder.ts:86-89`）。
- 空维度 → 空数组 → **前端不渲染该控件**（§3.5）。

### 10.3 新增：saved-filters（§4.2）

### 10.4 新增：`GET /api/sfx-library/similar?id=&limit=5`（§6.1、§6.4）

---

## 11. 未找到证据清单（照实登记）

| # | 事项 | 结论 | 证据状态 |
|---|---|---|---|
| 1 | 音效库里 `meta.colors` / `meta.shapes` 有多少数据 | 未知 | **未找到证据**（这两个字段是 Eagle 导入产物，写入方多路，`assetMeta.ts:81-93`；`libraryOrder.ts:6-9` 实测 Eagle 库 `star` 100% 为 0） |
| 2 | 本仓库是否存在 UCS 分类数据表 | **不存在** | `ucs.ts:7-11` 明说「目标项目没有这套分类树」；`PLAN:328` 也没提分类树 |
| 3 | 服务端是否有评分（star）读写口 | **没有** | `SRV:8-28` 路由表内无；`PLAN:332` 自己写了「后端要有读写口」 |
| 4 | 音效库有没有收藏数据源 | **没有** | `server.mjs:555` 的 `/api/library/favorites` 是技能库的 |
| 5 | 谁写 `meta.lastUsedAt` | **没找到写入点** | 全目录检索只有读方（`assetMeta.ts:213-220`、`libraryFilter.ts:153-168`）与测试 |
| 6 | 服务端 `listTags()` 是否含 AI 标签 | **含** | `SRV:1377` 同时索引 `state.tags` 与 `state.aiTags`；注释 `SRV:1446` |
| 7 | 音效库里的 `semantic` 融合与新筛选的交互 | 未验证 | 语义融合只在 `q` 非空时启用（`SRV:2433-2435`）；与筛选叠加未实测 |

---

## 12. 验收清单（三路各一句「照这份就能实现」）

### @后端开发
> 照 §10 实现 `GET /api/sfx-library` 的 filter/sort 参数、§10.2 的 `facets`、§5.4 的布尔求值、§4 的 saved-filters、§6 的 similar，并把 §3.2 的判定顺序与 §6.3 的相似口径逐条对齐客户端实现，用 §2.4 的共享 fixture 让前后端命中集合逐条相等 —— 落盘路径必须是 `<sharedHome>/sfx-library/data/library/saved-filters.json`，**不是** `OPENFILM_HOME\library\`。

### @前端开发
> 照 §7 把面板的 7 个散落 `useState` 收敛成一个 `LibraryFilter`（放进 `sfx-filter-store` 的模块级单例），把 `SfxFilterBar` 做成受控组件（只渲染 + 上抛 patch），照 §10.1 编码请求参数并把 `pageCache` 的 key 换成 `filterResetKey` 同源归一化，照 §5 做 localStorage 搜索历史与前缀建议 —— 客户端**不做**筛选求值，只做形状、编码与 `filterResetKey`。

### @桌面端开发
> 照 §8 把 `SfxLibraryPanel.tsx`（90,439 B）拆成 `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` 三个子组件，**行为零变化**，`SfxFilterBar` 按 §7.2 做成受控组件（不持有筛选条件、不发请求），拆完合入后前端再在它上面接线 —— **拆分与接线不要同时改 `SfxLibraryPanel.tsx`**。

---

## 附：本契约与方案原文的差异登记

| 方案原文 | 本契约的裁决 | 原因 |
|---|---|---|
| `PLAN:345` 存 `OPENFILM_HOME\library\saved-filters.json` | 存 `<sharedHome>/sfx-library/data/library/saved-filters.json` | 原文路径会造出第二个没人维护的数据目录（§4.1） |
| `PLAN:326` 「直接消费已有模型层」 | **条件形状**消费（客户端），**求值**在服务端 | 客户端只有一页素材、且 `SfxAsset` 无 `meta`（§2.2） |
| `PLAN:328` 「把『含子目录』选项接上 `assetFolderTree`」 | 目录维度**只有含子目录一种口径**，不新增开关 | 服务端倒排已按祖先建键（`SRV:1375`） |
| `PLAN:332` 「评分（1~5）→ 后端要有读写口」 | 本轮**不开放**评分维度 | 读写口不存在，属新增工作项（§3.5） |
| `PLAN:337` 「面板 88 KB」 | 实际 **90,439 B** | 实测文件大小 |
| `PLAN:354-356` P1-7「音频指纹」 | 服务端接口 + **逐条标 fingerprint/fallback** | 前端算不了（§6.1）；退化结果必须标注（§6.4） |
| `PLAN:350` 「历史本地存」 | **确认**：`localStorage` + key `openfilm.sfx.searchHistory` | 与 §5.1 的分界原则一致 |
