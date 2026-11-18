# 任务包 T6 · 音效库补齐 UCS 分类（数据表 + 筛选 + 面板）

> **给执行 agent 的话**：本文件是完整任务说明，**不需要任何额外上下文**。所有事实、行号、源文件路径均已核对。直接按步骤执行即可。
>
> 仓库根：`D:\HHAiStudio`
> 源参考仓：`F:\HHAiAudio`（**只读，禁止修改**）
> 任务独立性与并行关系：本任务与 T4（残留外链）、T5（常驻 AI 引擎）**无任何文件交集**，可完全并行。
>
> 前置状态：T2（本地音效库 + AI 生成）已落地。本任务**只补 UCS 分类这一条线**，不动存储面、不动 AI 生成。

---

## 0. 任务目标

T2 落地了音效库的存储面、扫描、API 与前端面板，但**UCS 分类（Universal Category System，通用音效分类体系）这条线只做了一半**：

- 分类的**数据结构与索引**有了（`buildUcsIndex` / `ucsLabel`）
- **分类数据表**没有 → 永远匹配不到任何一条分类
- **赋值入口**没有 → 素材永远不会被归类
- **筛选维度**没有 → 面板里按分类浏览不出来

本任务把这三块补齐，让音效库能「按分类浏览」和「按名字自动归类」。

**用户可见的价值**：音效库从「一堆按文件名排的文件」变成「可按 82 个专业分类浏览的素材库」。

---

## 1. 现状事实（已逐行核对）

### 1.1 目标仓现在有什么

| 文件 | 有什么 | 缺什么 |
|---|---|---|
| `packages/openfilm/studio/ui/src/components/library/sfx/lib/ucs.ts`（4.5KB） | `UcsEntry` / `UcsCategoryNode` / `UcsIndex` 类型、`buildUcsIndex(raw)`、`ucsLabel(index, catId)`、`UCS_UNCATEGORIZED` | **缺** `loadUcs` / `ucsAvailable` / `ucsOrdinalMap` / `matchUcsByTextScored` / `matchUcsByText` / `topScoreTies` |
| `packages/openfilm/studio/server/sfx-library.mjs` | `assets.json` 的行里有 `ucsCatId` 字段（`:171`）；`setAssetsUcs(items)`（`:667`）已实现并导出（`:1416`） | **`setAssetsUcs` 全仓无调用点，也没有 HTTP 路由** |
| 同上 | `libraryPage(query)`（`:1248`）支持 `offset` / `limit` / `q` / `folder` / `tag` | **不认 `ucs=` 参数** |

**`ucs.ts` 头部注释里的原话**（这是 T2 的判断）：
> 为什么**不**带数据表过来：官方 753 条 / 82 个顶层分类的 json 是原项目随包分发的静态数据，目标项目没有这套分类树，也不该在这里凭空引入一份。

**这个判断在 T2 时是对的**（数据表、赋值入口、筛选三缺一不可，只补数据表会得到「筛出来永远是空集」的半成品）。**本任务就是补齐另外两块。**

### 1.2 源仓有什么（可照抄）

| 源文件 | 大小 | 内容 |
|---|---|---|
| `F:\HHAiAudio\HSFX\src\renderer\data\ucs_v8_2_1.json` | **358,037 B** | 分类数据表，**`"public_domain": true`** |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucs.ts` | 11.5KB | 完整实现 |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucs.test.ts` | 8.0KB | 单测 |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucsTagging.ts` | 6.9KB | 自动归类 |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucsTagging.test.ts` | 7.4KB | 单测 |
| `F:\HHAiAudio\HSFX\src\renderer\panels\UcsTree.tsx` | 4.9KB | 分类树 UI |

**源仓 `ucs.ts` 的导出清单**（照这些函数名移植，便于逐个核对）：
```
UcsEntry / UcsCategoryNode / UcsIndex / UcsMatchHit   （接口）
UCS_UNCATEGORIZED
buildUcsIndex(raw)            :93
ucsOrdinalMap(index)          :144
loadUcs()                     :166   ← 读数据表并缓存
ucsAvailable(index)           :186
ucsLabel(index, catId)        :191
matchUcsByTextScored(index, text, limit=3)  :234
matchUcsByText(index, text, limit=3)        :254
topScoreTies(hits)            :264
__resetUcsCacheForTest()       :294
```

**源仓 `ucsTagging.ts` 的导出**：
```
UcsTagPlanItem / UcsPlanResult   （接口）
UCS_WRITE_CHUNK = 100
UCS_TIE_SCAN_LIMIT = 50
ucsTextFromName(name)            :44
planUcsTags(...)                 :118
```

### 1.3 数据表的结构（实测头部）

```json
{
  "schema": "vault-ucs-taxonomy/v1",
  "version": "8.2.1",
  "source": "https://universalcategorysystem.com/",
  "source_workbook": "UCS v8.2.1 Full List.xlsx",
  "public_domain": true,
  "entries": [
    {
      "category": "AIR",
      "subcategory": "BLOW",
      "cat_id": "AIRBlow",
      "cat_short": "AIR",
      "explanation": "Steady air blows, like from a compressed can of air.",
      "synonyms": "Aerate, Aerosol, Air, Airhose, Balloon, Beat, Bellows, Blast, Blow, ..."
    }
    ...
  ]
}
```

> **字段名是 snake_case**（`cat_id` / `cat_short`），**不经过 camelCase 转换**。目标仓的 `ucs.ts` 已经处理了这两种写法（以 snake_case 为准），**照抄即可**。
> `synonyms` 是**逗号分隔的字符串**（不是数组）—— 目标仓的 `toSynonyms()` 已经处理。

**数据表的三份副本**（内容相同，选一份）：
```
F:\HHAiAudio\HSFX\src\renderer\data\ucs_v8_2_1.json   ← 源仓主副本
F:\HHAiAudio\SFXAi\dist\ucs\ucs_v8_2_1.json
F:\HHAiAudio\SFXAi\public\ucs\ucs_v8_2_1.json
```

> **许可**：数据表自己声明 `"public_domain": true`，且源仓注明可随产品分发。**可以复制进目标仓库。**

### 1.4 源仓的自动归类口径（T2 报告里提到）

> 并列即放弃 —— 源仓实测的「宁缺勿错」口径。

`topScoreTies(hits)` 的作用：**当最高分有并列时，不给分类**（宁可留空也不猜错）。

---

## 2. 执行步骤

### 步骤 1：把数据表与两个源文件搬过来

| 源 | → 目标 |
|---|---|
| `F:\HHAiAudio\HSFX\src\renderer\data\ucs_v8_2_1.json` | `packages/openfilm/studio/ui/src/components/library/sfx/lib/ucs_v8_2_1.json` |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucs.ts` 的缺失部分 | 合并进 `packages/openfilm/studio/ui/src/components/library/sfx/lib/ucs.ts` |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucsTagging.ts` | `packages/openfilm/studio/ui/src/components/library/sfx/lib/ucsTagging.ts` |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucs.test.ts` | `packages/openfilm/studio/ui/src/components/library/sfx/lib/ucs.test.ts` |
| `F:\HHAiAudio\HSFX\src\renderer\data\ucsTagging.test.ts` | `packages/openfilm/studio/ui/src/components/library/sfx/lib/ucsTagging.test.ts` |

**移植要点**：
- 源仓用 **vitest**（`describe` / `it` / `expect`）→ 目标仓用 **`node:test` + `node:assert/strict`**。**照 T2 已做过的移植方式改**（T2 把 128 个 vitest 用例改成了 `node:test`，参考 `sfx/lib/libraryFilter.test.ts` 的写法）。
- 源仓 `ucs.ts` 的 `loadUcs()` 大概是 `fetch()` 一个静态资源 → 目标仓是本地文件，改成**内联 import**（`import raw from './ucs_v8_2_1.json'`）或 `readFileSync`。
  - ⚠️ **注意 JSON 的导入方式**：目标仓的 vite/tsconfig 是否支持 `resolveJsonModule` 要先确认。**如果不支持，就用 `readFileSync` + `JSON.parse`**（更保险）。
  - **服务端也要用**（步骤 3 要在 Node 侧匹配分类）→ 那就放在**服务端**更合适，或者前后端各放一份（**不要重复 358KB 的数据**）。
- **建议把数据表放在服务端**：Node 侧读文件，前端通过 API 拿分类树。理由：自动归类在服务端做（步骤 3），前端只需要展示。

> **重新考虑一下放置位置**（这一步决定后面所有步骤）：
> - **自动归类（赋值）必须在服务端** —— 它要写 `assets.json` 的 `ucsCatId`，那是服务端的存储。
> - **分类树给前端看** —— 可以由服务端 API 提供。
> → **所以数据表放服务端**：`packages/openfilm/studio/server/sfx-ucs.json`，前端通过 `/api/sfx-library/ucs` 拿。
> → 纯函数（`matchUcsByTextScored` / `topScoreTies` / `ucsOrdinalMap`）**服务端前端都要用** → 放一个**共享位置**：`packages/openfilm/src/sfx-ucs.mjs`（`src/` 目录前后端都能 import，见 `packages/openfilm/src/local-models.mjs` 被 `studio/server/local-models.mjs` import 的先例）。

**你可以在这一步做不同的选择，只要自洽即可** —— 但**必须在报告里说明你选了什么、为什么**。

### 步骤 2：补齐 `ucs.ts` 的缺失函数

照源仓 `:144`–`:294` 移植：`ucsOrdinalMap` / `loadUcs` / `ucsAvailable` / `matchUcsByTextScored` / `matchUcsByText` / `topScoreTies` / `__resetUcsCacheForTest`。

**移植时要注意的差异**：
- 源仓的 `loadUcs()` 走 `fetch()`（浏览器）→ 目标仓要改成读本地文件。
- 源仓 `ucsLabel` 的实现与目标仓现有的**同名函数**可能略有差异 → **以目标仓现有的为准**（T2 已经写好且有测试覆盖），**不要覆盖它**。源仓版本可以对照，但**目标仓现有的那份优先**。
- 目标仓的 `buildUcsIndex` 已经存在 → **不要重写**，只补缺的。

### 步骤 3：服务端的自动归类（赋值入口）

**目标**：扫描完素材后，按文件名给每条素材猜一个分类，写进 `assets.json` 的 `ucsCatId`。

**照抄源仓 `ucsTagging.ts` 的口径**：
- `ucsTextFromName(name)` —— 从文件名提取用于匹配的文本
- `planUcsTags(...)` —— 给出「哪些素材归到哪个分类」的**计划**（不直接写）
- `UCS_WRITE_CHUNK = 100` —— 批量写入的块大小
- `UCS_TIE_SCAN_LIMIT = 50` —— 扫描的条数上限
- **并列即放弃**（`topScoreTies`）：最高分并列 → 不分类

**写入用已存在的 `setAssetsUcs(items)`**（`studio/server/sfx-library.mjs:667`）：
```js
// items: [{ assetId, catId }]
```
> `setAssetsUcs` 会同时维护 `tags` 里的 `ucs:<catId>` 前缀标签（见 `:673-677`），**这个联动已经写好了，直接用**。

**调用时机**：建议接在**扫描完成之后**（不是每次请求都跑）。
- 扫描是后台任务 → 扫描结束后调一次 `planUcsTags` + `setAssetsUcs`。
- **只对还没分类的素材做**（`ucsCatId` 为空的），已分类的不重算。

**增量口径**：素材多了之后只给新的算。

### 步骤 4：服务端筛选维度 `ucs=`

改 `studio/server/sfx-library.mjs` 的 `libraryPage(query)`（`:1248`）：
- 现在只认 `q` / `folder` / `tag` → **加 `ucs`**（catId，可以是逗号分隔的多个）。
- 复用它**已有的倒排**（源仓的 `bump()` 机制在 `sfx-library.mjs` 里已有）。
- `setAssetsUcs` 已经把 `ucs:<catId>` 写进了 tags → **最省事的实现**：`ucs` 筛选走 `filterAssetIds({ tag: 'ucs:' + catId })`。
  - 但这样**筛不出「未分类」** → 要额外处理 `ucs=__none__` 之类。
  - **更干净**：加一个按 `asset.ucsCatId` 的倒排（照源仓 `libraryFilter` 的 `ucs` 维度）。
  - **你选哪种都行**，但**必须能筛出「未分类」**（面板上「未分类」是常用视角）。

### 步骤 5：新增 API

在 `studio/server/sfx-library.mjs` 的路由里加：

| 方法 | 路径 | 返回 |
|---|---|---|
| GET | `/api/sfx-library/ucs` | `{ available: boolean, tree: [{ category, count, children: [...] }] }` |
| POST | `/api/sfx-library/ucs/plan` | `{ items: [{ assetId, catId, score }] }` —— 只算不写（供预览） |

> 路由挂在 `sfx-library.mjs` 自己的路由函数里（`server.mjs` 已有 `parts[0] === 'sfx-library'` 的注册，**不要改 `server.mjs`**）。

### 步骤 6：前端 —— 分类树 + 面板入口

**照抄源仓 `F:\HHAiAudio\HSFX\src\renderer\panels\UcsTree.tsx`（4.9KB）** 到
`packages/openfilm/studio/ui/src/components/library/sfx/UcsTree.tsx`。

**接进面板**：`packages/openfilm/studio/ui/src/components/library/sfx/SfxLibraryPanel.tsx`
- 侧栏加「按分类浏览」区块（82 个顶层分类，**要能折叠/搜索**，不能一屏铺 82 项）。
- 「全部 / 未分类 / 最近 / 随机」这类快捷视角区加一项「未分类」。
- 选中一个分类 → 请求带 `ucs=<catId>` → 服务端分页返回。
- **面板走服务端分页，不要在前端过滤**（§1.3 的性能铁律）。

**i18n**：新增词条**必须 5 语言包同步**（`packages/openfilm/studio/ui/src/i18n/{en,zh-CN,ja,ko,es}.ts`）。

> **⚠️ 并行冲突须知**：T5 也会改这 5 个 i18n 文件（它只改 `aiAudio.firstRun` 一行的数值）。
> **你的改动是新增一个 `sfxUcs: { ... }` 命名空间**，位置放在 `aiAudio` 段**之后**。
> **不要动 `aiAudio` 段里的任何东西。**
> **编辑前必须重新读一遍文件**（另一个 agent 可能刚改过）。

**建议的词条命名**（全部挂在 `sfxUcs` 下，避免与任何现有键冲突）：
```
sfxUcs: {
  title: 'By category',
  uncategorized: 'Uncategorized',
  all: 'All categories',
  search: 'Search categories',
  count: '{n} sounds',
  plan: 'Name a category for these',
  apply: 'Save the categories',
  empty: 'No sound in this category yet',
}
```

### 步骤 7：测试

| 测试 | 要求 |
|---|---|
| `sfx/lib/ucs.test.ts` | 从源仓 `ucs.test.ts` 移植，**用例数不得减少**（照 T2 的做法：vitest → node:test，断言不放宽） |
| `sfx/lib/ucsTagging.test.ts` | 同上 |
| 服务端 | 新增 `studio/server/sfx-library.test.mjs` 的用例：`ucs=` 筛选能筛出、未分类能筛出、并发写入不丢数据 |

> **别忘了** `packages/openfilm/package.json` 的 `test` 脚本 —— T2 已经追加过一条 sfx 相关的 glob。**确认你的新测试文件被包含在内**（这是 T2 踩过的坑：测试放在 `sfx/lib/` 下，默认 glob 是单层目录）。

---

## 3. 验收标准

### 3.1 静态检查

```powershell
Set-Location D:\HHAiStudio

# 1. 数据表到位且是合法 JSON
$j = Get-Content 'packages\openfilm\studio\server\sfx-ucs.json' -Raw -Encoding UTF8 | ConvertFrom-Json
"schema=$($j.schema) version=$($j.version) entries=$($j.entries.Count) public_domain=$($j.public_domain)"

# 2. 缺失函数都补上了
Select-String -Path 'packages\openfilm\src\sfx-ucs.mjs' -Pattern 'export function (ucsOrdinalMap|ucsAvailable|matchUcsByTextScored|matchUcsByText|topScoreTies|buildUcsIndex|ucsLabel)'

# 3. setAssetsUcs 有调用点了
Select-String -Path 'packages\openfilm\studio\server\*.mjs' -Pattern 'setAssetsUcs'

# 4. libraryPage 认 ucs 参数
Select-String -Path 'packages\openfilm\studio\server\sfx-library.mjs' -Pattern 'query\.ucs|ucs:'

# 5. 5 语言包同步
Select-String -Path 'packages\openfilm\studio\ui\src\i18n\*.ts' -Pattern 'sfxUcs'
```

### 3.2 类型检查与构建

```powershell
Set-Location D:\HHAiStudio\packages\openfilm
npx --yes pnpm@10.15.0 typecheck
npx --yes pnpm@10.15.0 build:ui
```
都必须是 exit 0。

### 3.3 回归测试

```powershell
$env:TEMP='C:\Users\USER\AppData\Local\Temp'
$env:TMP=$env:TEMP
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/ui/src/components/library/sfx/lib/*.test.ts"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/server/sfx-library.test.mjs"
```

> `TEMP` **必须设成长路径**（短路径会让 Node 24 的 libuv 在 `fs.watch` 上崩，与你无关）。
> **`TEMP` 设了以后再 `Set-Location`**（反了会被安全策略拦）。

### 3.4 实机验证

```powershell
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build
```

| # | 检查 | 判定 |
|---|---|---|
| A1 | 音效库面板侧栏出现「按分类浏览」，展开是 82 个顶层分类 | 实机 |
| A2 | 点一个分类（如「AIR」）→ 列表只显示该分类的素材 | 实机 |
| A3 | 「未分类」视角能筛出还没归类的素材 | 实机 |
| A4 | 扫描一批音效后，**部分**素材自动带上了分类（**不是 100%** —— 「宁缺勿错」是设计） | 实机 |
| A5 | 已分类的素材，分类名显示为「分类 · 子类」（如 `AIR · BLOW`） | 实机 |
| A6 | 分类树能搜索（82 个分类不能一屏铺开） | 实机 |
| A7 | **素材库原有功能没坏**（搜索、目录筛选、标签筛选、试听、拖拽入库、波形） | 实机 |
| A8 | 页面无 JS 错误 | 实机 |

> **A4 特别说明**：不是所有素材都能归类。源仓的口径是「并列即放弃，宁缺勿错」。**如果你的实现给 100% 的素材都分了类，那多半是阈值太松了** —— 要检查。

---

## 4. 边界与注意事项

### 4.1 不要动的东西

| 不动 | 原因 |
|---|---|
| `sfx-library.mjs` 的存储面（`assets.json` / `tags.json` / `detail/` 分片） | T2 已验收 |
| `sfx-library.mjs` 的 `libraryPage` 的既有参数（`offset`/`limit`/`q`/`folder`/`tag`） | 只**加** `ucs`，不改既有语义 |
| `studio/server/server.mjs` 的路由注册 | `sfx-library` 已经注册好了 |
| `providers/local.mjs` / `local-audio.mjs` | T5 的地盘 |
| `LibraryDrawer.tsx` 的 `sfx` 分类 | T2 已加，别动 |
| `F:\HHAiAudio` 全部 | **只读** |
| `D:\HAIStudio\Openfilm1` | **只读** |

### 4.2 编码与行尾

- **UTF-8 无 BOM + LF**（新文件照此；JSON 数据表从源仓复制时确认行尾）。
- ⚠️ **358KB 的 JSON 数据表**：确认目标仓的 `.gitignore` **没有**排除它（它是要进包的分发数据）。
- 别用 `Set-Content -Encoding UTF8`（PS 5.1 会写 BOM）。

### 4.3 已知风险

| # | 风险 | 级别 | 对策 |
|---|---|---|---|
| RK1 | **数据表放错位置** → 服务端/前端有一边读不到 | 中 | 步骤 1 决定后**先跑通一个最小 import** 再往下写 |
| RK2 | **只补数据表不补赋值** → 筛出来永远是空集（T2 踩过） | **高** | 三步（数据表 / 赋值 / 筛选）**必须一起做完** |
| RK3 | 并列时乱猜分类 → 用户看到错分类 | 中 | 照抄 `topScoreTies` 的「并列即放弃」 |
| RK4 | 82 个分类一屏铺开 → 面板难用 | 中 | 折叠 + 搜索 |
| RK5 | 前端过滤全量 → 内存爆 | **高** | 服务端分页，前端**不要**持有全量 |
| RK6 | 自动归类跑在每次请求上 → 慢 | 中 | 只在扫描后跑一次；只处理未分类的 |
| RK7 | JSON import 方式与目标仓构建不兼容 | 中 | 先验证；不行就用 `readFileSync` |
| RK8 | 5 语言包不同步 | 中 | 每个新词条 5 个包都改 |

### 4.4 PowerShell 5.1 注意事项

- `&&` / `||` 不支持。
- **先写文件再 `Set-Location`**（反了会被安全策略拦）。
- `Get-Content` 读无 BOM UTF-8 要加 `-Encoding UTF8`。

---

## 5. 完成后请报告

请按以下格式回报（**中文**）：

1. **改了什么**：逐文件列出（新增 / 修改 / 删除）+ 一句话说明。
2. **放置位置的决策**：数据表放在哪、共享纯函数放哪、为什么。
3. **移植的用例数**：源仓 `ucs.test.ts` + `ucsTagging.test.ts` 一共多少个 `it` → 目标仓多少个，**断言有没有放宽**。
4. **实测数据**：
   - 分类数据表的 `entries` 条数、顶层分类数
   - 拿一个真实音效目录试：多少条素材被自动归类、多少条保持未分类（**比例是多少**）
   - 按分类筛选的耗时
5. **验证结果**：静态检查 / typecheck / build / 测试 / 实机 A1–A8 逐条。
6. **没做的部分**。
7. **新发现的风险**。
