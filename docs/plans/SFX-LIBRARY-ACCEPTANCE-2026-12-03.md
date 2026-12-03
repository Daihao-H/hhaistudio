# 音效库第二、三批 · 验收用例（2026-12-03）

> 范围：`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md` §3 的**第二批**（P0-5 筛选栏+排序 / P0-6 Boolean 检索 / 先拆面板）与**第三批**（P1-5 保存的筛选 / P1-6 搜索历史与建议 / P1-7 相似音效）。
> 本文只写验收口径与可执行用例，**不改产品源码**；本轮唯一动过的产品文件是实现方自己在写的那些（我这边只读）。
> 脚本与原始数据：`.doc-backup\2026-12-03-sfx-acceptance\`。

---

## 0. 结论先行

**接线后复核实跑（2026-12-03）：82 条断言，80 条通过，0 条失败（0 个缺陷），2 条记「待实现」。**

| 组 | 用例 | 通过 / 失败 / 待实现 | 判定 |
|---|---|---|---|
| AC-1 | 面板拆分没有改变行为 | 14 / 0 / 0 | PASS |
| AC-2 | 筛选与排序叠加、翻页保持、不闪回顶部 | 17 / 0 / 0 | PASS |
| AC-3 | Boolean 检索与可读报错 | 15 / 0 / 0 | PASS |
| AC-4 | 保存的筛选（保存→重启→清空→坏数据） | 9 / 0 / 0 | PASS |
| AC-5 | 搜索历史与建议 | 15 / 0 / 2 | PASS（两条 PENDING 见下） |
| AC-6 | 相似音效与退化行为 | 10 / 0 / 0 | PASS |

**本轮转绿的 7 条接线**：A1-03（面板 ≤ 900 行，实测 900 行 / 41,057 字节）、A1-04（新组件全部被面板引用）、A2-15（`buildLibraryFilter`）、A2-16（`orderLibraryAssets`）、A3-13（`buildQuery`）、A3-14（`describeQueryError` 渲染报错）、A5-17（历史回选与补全）。A2-17（`filterResetKey`）更早已接，本轮仍绿。

**仍记 PENDING 的 2 条（不是缺陷，是提醒）**：

- **A5-15**：历史仍只在**本机 localStorage** 一份（键 `openfilm.sfx.searchHistory`），服务端没有另存；探测 `/search-history` `/history` `/recent-searches` 仍全 404 —— 现状即计划口径，将来若另存服务端一份，两边必须一致。
- **A5-16**：补全仍由**前端**按前缀计算（词表来自 `/api/sfx-library/tags`），服务端没有 `/suggest`；现状即计划口径。

**接线后仍要盯的口径**（不是验收 FAIL，是维护风险）：

1. **颜色分桶 / `meta.format` 是客户端与服务端各一份镜像**：筛选在服务端算（`filterSpecOf`），面板显示校验又用 `buildLibraryFilter` 复核；两边的 HSL 档位与格式覆盖必须同改。
2. **`favoritesOnly` 在服务端没有收藏索引**：面板里不启用（给空集会让「只看收藏」变成空列表）。
3. **A5-15 / A5-16 的探测记 PENDING 而不是 PASS**：后端确实没有这两个接口，验收不把它们写成通过。

另外两条**口径问题**（该改计划书，不是改代码）：

- 计划 §3.3 P1-5 写的落盘路径 `OPENFILM_HOME\library\saved-filters.json` **与代码实际布局不符**。实际是 `<OPENFILM_HOME>\sfx-library\data\library\saved-filters.json`（与 `tags.json` / `roots.json` 同级）。实现方按代码实际布局做的，**是对的**；计划书那句话该改成实际路径。
- 计划 §3.3 P0-5 说的三个组件名 `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` **都已拆出**（另有 `SfxFolderRail`、`SfxSearchSuggest`、`SfxSimilarPanel` 与 `lib/` 下的 4 个模块）：命名与职责都对上了。

---

## 1. 怎么跑

```powershell
# 六组一起跑（约 30 秒；AC-1 会顺带跑音效库纯函数单测与前端类型检查）
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac-all.mjs

# 单跑一组
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac1-split-regression.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac2-filter-sort.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac3-boolean-query.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac4-saved-filters.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac5-search-history.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac6-similar.mjs

# 现有的 Playwright E2E 底线（单独跑；多语言产物构建到临时目录，不碰出货的 dist）
cd D:\HHAiStudio\packages\openfilm
npm run test:e2e
```

**退出码**：0 = 没有算缺陷的失败；2 = 有算缺陷的失败（PENDING 不影响退出码）。

**不碰的东西**：全部脚本都在隔离的 `OPENFILM_HOME`（`.doc-backup\2026-12-03-sfx-acceptance\home\`）上跑，不读写真实的 `C:\Users\USER\.hhai-studio\`；不跑 `npm run build:ui`；不出货产物；E2E 由 `scripts\e2e.mjs` 自己构建到 `%TEMP%` 再删掉。

---

## 2. 三种判定口径（为什么分三种）

这批东西正在并行开工，所以验收必须能区分「**还没做**」和「**做歪了**」：

| 判定 | 含义 | 算不算缺陷 |
|---|---|---|
| **PASS** | 期望已满足 | — |
| **FAIL** | 该行为已经实现，但行为不对 | **算缺陷**（`defectOnFail: 'yes'` 的那些；`'conditional'` 的要人工裁定） |
| **PENDING** | 功能还没接线 / 还没落地 | **不算缺陷**，但**实现后必须转绿** |

实现方式：每条断言带一个 `pendingIf` 条件。比如「排序用上了 `orderLibraryAssets`」——**还没接**时记 PENDING；**接上了**的那一刻，这条立刻变成硬判据，接歪了就红。

> 脚本不复制产品文件当快照（会漂移）；AC-1 的「拆之前」用的是 **git 基线 commit `2a9997c5`**（2026-12-02 的面板原样），谁都能复现同一组对照。

---

## 3. 产物清单

| 物 | 路径 |
|---|---|
| 六组用例脚本 | `.doc-backup\2026-12-03-sfx-acceptance\ac1..ac6-*.mjs` |
| 串跑器 | `.doc-backup\2026-12-03-sfx-acceptance\ac-all.mjs` |
| 共用脚手架 | `.doc-backup\2026-12-03-sfx-acceptance\lib\harness.mjs`（断言收集 / 源码扫描 / git 基线 / 单测与类型检查） |
| 固定素材集 | `.doc-backup\2026-12-03-sfx-acceptance\lib\fixtures.mjs`（13 条素材 + 标签 + 分析 + 指纹） |
| 后端接口调用器 | `.doc-backup\2026-12-03-sfx-acceptance\lib\server.mjs`（隔离 home + 直接调 `sfxLibraryRoute`） |
| 交互层对照清单 | `.doc-backup\2026-12-03-sfx-acceptance\ui-behavior-checklist.md`（18 条人工项） |
| 每组结果 | `.doc-backup\2026-12-03-sfx-acceptance\results\<case>.json` |
| 最近一次全量跑的原始输出 | `.doc-backup\2026-12-03-sfx-acceptance\results\ac-all-last-run.log` |
| 总表 | `.doc-backup\2026-12-03-sfx-acceptance\results\summary.json` |
| 原始数据 | `.doc-backup\2026-12-03-sfx-acceptance\raw\*.json`（本文每个数字都能在这些文件里找到字段） |
| E2E 基线 | `.doc-backup\2026-12-03-sfx-acceptance\raw\e2e-baseline.json` |

---

## 4. 六组用例

### AC-1 · 面板拆分没有改变行为

**造场景**：以 git 基线 `2a9997c5`（拆分之前的面板，1745 行 / 90,439 字节）为「拆之前」，以当前工作区的 `studio\ui\src\components\library\sfx\` 为「拆之后」，逐条比对行为标记。拆组件最容易翻车的地方不是「拆得对不对」，而是**某个状态、某个副作用、某句文案在搬的时候掉了**，所以比对的是标记而不是长相。

| # | 断言 | 期望值 | 失败算不算缺陷 | 本次实测 |
|---|---|---|---|---|
| A1-01 | 基线可取 | git 里有 1745 行的面板源码 | 算 | ✅ 1745 行 |
| A1-02 | 面板被拆成子组件 | 本轮新组件 ≥ 3 个 | **人工裁定**（命名是约定；标签轨/素材网格有没有被拆出去要人看） | ✅ 10 个新文件：`SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` / `SfxFolderRail` / `SfxSearchSuggest` / `SfxSimilarPanel` + `lib/rootPath` / `lib/sfxDrag` / `lib/useSfxImport` / `lib/searchHistory`；计划点名的三块都已拆出 |
| A1-03 | 面板体量下降 | ≤ 900 行 | 人工裁定 | ✅ 900 行 / 41,057 字节（基线 1745 / 90,439；`wc -l` 为 899，验收脚本按 `split` 计 900） |
| A1-04 | 拆出来的组件被面板真的用上 | 每个新组件都被 import | **算** | ✅ 全部被面板 import / 渲染 |
| A1-05 | 接口动作守恒 | 基线 15 个动作一个不少：`addRoot` `createFolder` `deleteAssets` `deleteFolder` `importAssets` `libraryPage` `listFolders` `listRoots` `listTags` `moveAsset` `moveFolder` `moveMany` `removeRoot` `renameFolder` `setAssetTags` | **算** | ✅ 丢了 0 个 |
| A1-06 | i18n 文案守恒 | 基线 78 个文案键仍被引用 | **算** | ✅ 丢了 0 个（`audioWork.sfxLib.folderMoving` 已随状态条恢复引用） |
| A1-07 | 状态守恒 | 基线 42 个状态名仍出现（本地 state / props / 解构） | **算** | ✅ 丢了 0 个 |
| A1-08 | 分页参数守恒 | `libraryPage` 实参名仍是 `folder` `limit` `offset` `q` `semantic` `tags` | **算** | ✅ 一致 |
| A1-09 | 布尔解析只有一份 | `lib\query.ts` 之外不得再有 `parseQuery` / `tokenizeQuery` | **算** | ✅ |
| A1-10 | 颜色分桶只有一份 | `lib\colors.ts` 之外不得再有 `bucketOfRgb` | **算** | ✅ |
| A1-11 | 目录窄化只有一份 | `lib\assetFolderTree.ts` 之外不得再有第二个 `assetFolders` | **算** | ✅ |
| A1-12 | 音效库纯函数单测全绿 | 0 失败 | **算** | ✅ 147 过 / 0 失败（390 ms；脚本跑 8 个核心纯函数文件；全目录 `sfx/lib/*.test.ts` 为 236 过 / 0 失败） |
| A1-13 | 前端类型检查通过 | `tsc -p studio/ui` 无错 | **算** | ✅ 通过（12.9 s；另跑 `tsc -p studio/server` 也通过） |
| A1-14 | 现有 Playwright E2E 全绿 | 0 失败 | **算** | ✅ 79 条：73 过 / 0 失败 / 6 跳过（263.6 s；存档于 `raw\e2e-baseline.json`，本轮未重跑；该套 E2E 不含本机音效库场景） |

**为什么 A1-05~A1-08 是硬判据**：它们直接把「拆之前用过的接口/文案/状态/分页参数」逐个点名。少一个就说明某个行为在搬的时候掉了（打标签、移动、导入、删除、重扫、翻页），而这种丢失肉眼极难发现。

**交互层**（试听、拖入时间线、多选、框选、网格/列表切换、加载更多…）**没有 E2E 覆盖**，逐条对照表见 `ui-behavior-checklist.md`（18 条，含操作步骤与判定口径）。`library-trial.test.mjs` 测的是**随包音效列表**，不是本机音效库，两者不是一回事。

---

### AC-2 · 筛选与排序同时生效且可叠加；组合条件翻页后保持；筛选改变不闪回顶部

**造场景**：用产品自己的纯函数 `buildLibraryFilter` / `orderLibraryAssets` / `pageKey` / `filterResetKey` + 固定素材集（13 条），在 node 里直接跑，不依赖浏览器、不依赖真实素材库。

| # | 断言 | 期望值 | 失败算不算缺陷 | 本次实测 |
|---|---|---|---|---|
| A2-01 | 只选标签「雨」 | 命中 `a1 a2 a6 a10 a13`（5 条） | 算 | ✅ |
| A2-02 | 筛选与排序**同时**生效 | 先筛「雨」再按时长降序 → `a6(60s) a10(22s) a1(12s) a13(6s) a2(4s)` | 算 | ✅ |
| A2-03 | 多维度叠加是 AND | 目录「环境」+ 标签「雨」+ 颜色 cyan + 评分 3\|4 → `a1 a2 a10` | 算 | ✅ |
| A2-04 | 同维度内部是 OR | 颜色 cyan+red → 7 条（不受 `matchAllTags` 影响） | 算 | ✅ 7 |
| A2-05 | 评分 0 是合法档位 | 评分 0\|4 → 7 条（未评分 ≠ 没选这一维） | 算 | ✅ 7 |
| A2-06 | 标签多选 AND/OR | OR → 6 条；AND → `a1 a13` | 算 | ✅ |
| A2-07 | 目录：搜索态豁免 | 非搜索态 7 条；搜索态 13 条 | 算 | ✅ 7 / 13 |
| A2-08 | 排序键有数据才暴露 | star/size 全 0 时排序下拉里不得出现这两项 | 算 | ✅ |
| A2-09 | 缓存键与勾选顺序无关 | 标签 `[雨,街道]` 与 `[街道,雨]` 同一个键 | 算 | ✅ 同一键 |
| A2-10 | 缓存键与页码/条件有关 | 换页 → 不同键；换条件 → 不同键 | 算 | ✅ |
| A2-11 | **翻页请求带上同一组条件** | 至少一处 `libraryPage({offset…})` 同时带 `folder`+`tags`+`q` | 算 | ✅ |
| A2-12 | 条件实质不变 → 列表不重置 | 颜色勾选顺序不同 → `filterResetKey` 相同 | 算 | ✅ 同一键 |
| A2-13 | 条件实质变化 → 列表回顶部 | 加一个颜色 → `filterResetKey` 变化 | 算 | ✅ |
| A2-14 | 随机视角可复现 | 同 seed 同顺序；不修改入参 | 算 | ✅ |
| A2-15 | 接线：筛选用上 `buildLibraryFilter` | 界面引用到它 | 算（接上后） | ✅ 已接：面板 `guard`（`SfxLibraryPanel.tsx` L400）用它复核这一页；全部条件经 `lib/api.ts` 发服务端 `filterSpecOf`（`sfx-library.mjs` L1873） |
| A2-16 | 接线：排序用上 `orderLibraryAssets` | 界面引用到它 | 算（接上后） | ✅ 已接：面板 `ordered`（L417）做浏览态本地排序；服务端 `sortRows`（L2062）同键 |
| A2-17 | 接线：滚动用上 `filterResetKey` | 界面引用到它 | 算 | ✅ 已接（`filterKey` L165 / `resetKey` L167，页缓存与虚拟列表共用） |

**接线后服务端口径补齐（本轮实测）**：`filterSpecOf` 读单数参数（`quick color shape rating format ucs matchAll durationMin/Max sampleRate channels rmsMin/Max peakOffsetMin/Max`）；`ucs=`（空串）表示「未分类」；`matchAll=0` 表示标签「包含任一」（OR）；布尔表达式非法（含引号未闭合）HTTP 400 `invalid boolean query`，不再静默降级成普通词搜索。以上由 `studio\server\sfx-library.test.mjs` 的 35 条单测覆盖。

**A2-11 是「翻页后组合条件保持」的落点**：翻页那次请求若丢了 `folder`/`tags`/`q`，用户滚两页就被清空了筛选——这正是「拆组件把副作用漏掉」的典型症状。

---

### AC-3 · Boolean 检索

**造场景**：产品自己的 `query.ts`（`tokenizeQuery` / `parseQuery` / `buildQuery` / `describeQueryError` / `hasBooleanSyntax`）+ 固定素材集。

| # | 断言 | 期望值 | 失败算不算缺陷 | 本次实测 |
|---|---|---|---|---|
| A3-01/02 | 认得 `雨 AND (街道 OR 巷) NOT 音乐` | 能分词、能解析 | 算 | ✅ |
| A3-03 | 求值正确 | 命中 `a1 a2`（`a13`「雨夜街道配乐」带「音乐」被 NOT 排除） | 算 | ✅ |
| A3-04 | OR/AND/NOT 单独用 | OR → `a1 a2 a3 a4 a13`；AND → `a1 a13`；NOT → `a1 a2 a6 a10` | 算 | ✅ |
| A3-05 | 空格默认 AND | `雨 街道` ≡ `雨 AND 街道` | 算 | ✅ |
| A3-06 | 中文操作符 | `且` / `或` / `非` 与英文等价 | 算 | ✅ |
| A3-07 | 引号里的短语当一个词 | `"雨夜 街道"` → 0 条（对照：不加引号 → `a1 a13`） | 算 | ✅ |
| A3-08 | 错误语法被识别 | 6 种错法全部 `valid=false`：缺右括号 / 多右括号 / 操作符开头 / 两个操作符连写 / NOT 后面没词 / 引号没闭合 | 算 | ✅ 6/6 |
| A3-09 | **说清错在哪** | 每种错都给出 `{ kind, at, word }`（错在哪一类、错在第几个字符） | 算 | ✅ |
| A3-10 | 出错位置指得准 | `at` 落在表达式长度内，且附近确实是操作符/括号/引号 | 算 | ✅ |
| A3-11 | 不误报 | 合法表达式不得被报错 | 算 | ✅ |
| A3-12 | 分得清普通词与布尔写法 | `雨` → false；完整表达式 → true | 算 | ✅ |
| A3-13 | 接线：搜索框走 `buildQuery` | 界面引用到 `buildQuery` | 算（接上后） | ✅ 已接：`queryInvalid`（`SfxLibraryPanel.tsx` L159）先验合法性，布尔写法原样发服务端 |
| A3-14 | 接线：非法时界面显出提示 | 界面引用到 `describeQueryError` 并渲染提示（不得静默降级成普通搜索） | 算（接上后） | ✅ 已接：非法表达式**不发请求**，`SfxSearchSuggest` 在搜索框下方按 `describeQueryError` 的结构化结果渲染；服务端同样 400 |

**A3-08~A3-12 就是「错误语法给出可读提示」这条验收**：光有 `valid=false` 不算「说清错在哪」；实现方给的 `describeQueryError` 正好补上了这一层——它返回**结构化的**错误（类别 + 字符下标 + 出错的词），具体那句话由界面按 i18n 词条拼（界面有多语言，库里不给中文句子是对的）。

---

### AC-4 · 保存的筛选

**造场景**：隔离 `OPENFILM_HOME` 上直接调产品的 `sfxLibraryRoute`（`studio\server\sfx-library.mjs`），不启动整个 Studio。

| # | 断言 | 期望值 | 失败算不算缺陷 | 本次实测 |
|---|---|---|---|---|
| A4-01 | 有读取接口 | `GET /api/sfx-library/saved-filters` → 200 + 列表 | 算 | ✅ 200 |
| A4-02 | 保存 | `POST /api/sfx-library/saved-filters {name, filter}` → 2xx | 算 | ✅ 200，返回 `{id,name,filter,createdAt}` |
| A4-03 | 读回 | 列表里能找到刚存的那条 | 算 | ✅ |
| A4-04 | **存的是 LibraryFilter 形状** | 10 个字段齐：`quick folder colors shapes ratings formats tags matchAllTags ucs favoritesOnly` | 算 | ✅ 齐 |
| A4-05 | 落盘位置说得出来 | 音效库数据目录里有一个含 filter/saved/preset 的 json | 算 | ✅ `saved-filters.json`（547 B） |
| A4-06 | **重启后条件还在** | **另一个进程**读同一个 home 仍能读到 | 算 | ✅（`probeInFreshProcess` 读到同一条） |
| A4-07 | 一键清空 | `DELETE /saved-filters/<id>` → 列表里不再有它 | 算 | ✅ `{"ok":true,"removed":true}` |
| A4-08 | 坏数据不炸 | 三种坏数据（非法 JSON / 顶层是字符串 / 条目缺字段）都不 5xx，且服务仍活着 | 算 | ✅ 三种都 200，后续请求也 200 |
| A4-09 | 坏条目不连坐 | 坏的那条被跳过，其余照常读出 | 人工裁定 | ✅ |

**落盘位置（实测）**：`<OPENFILM_HOME>\sfx-library\data\library\saved-filters.json`，与 `tags.json` / `roots.json` 同级；音乐库另存 `music-saved-filters.json`。**计划 §3.3 写的 `OPENFILM_HOME\library\saved-filters.json` 与代码实际布局不符**（代码是 `init(path.join(sharedHome(), 'sfx-library'))` 再往下 `data/library/`）。

---

### AC-5 · 搜索历史与建议

**造场景**：模块层直接调产品自己的 `lib\searchHistory.ts`（存储注入为内存版，node 下可直接跑）；接口层在隔离 home 上造一条真 wav 进扫描目录（`POST /roots` → `POST /scan` → `POST /tags`），让标签词表里真的有词。

| # | 断言 | 期望值 | 失败算不算缺陷 | 本次实测 |
|---|---|---|---|---|
| A5-01 | 新搜的词放最前 | `['巷子','街道','雨夜']` | 算 | ✅ |
| A5-02 | 去重 | 同词（忽略大小写）只留一条，保留最新写法 | 算 | ✅ |
| A5-03 | 最多 10 条 | 记 15 条 → 只留 10 条，最旧的被丢 | 算 | ✅ 10 |
| A5-04 | 空串不记 | 记 `'   '` → 数量不变 | 算 | ✅ |
| A5-05 | 写进去读回来还在 | 换个存储实例（= 重开面板）读出同样的内容 | 算 | ✅ |
| A5-06 | 坏数据不炸 | 存的不是 JSON / 不是数组 → 当空历史 | 算 | ✅ |
| A5-07 | 能清空 | 清空后读到 `[]` | 算 | ✅ |
| A5-08 | **前缀补全** | 词表 `雨 / 雨夜街道 / 雨天 / 雨滴 / ucs:AIRBlow / 街道` + 前缀 `雨` → `['雨夜街道','雨天','雨滴']` | 算 | ✅ |
| A5-09 | 空前缀不补全 | `''` → `[]` | 算 | ✅ |
| A5-10 | 系统标签不进补全 | 结果里不得有 `ucs:` 开头 | 算 | ✅ |
| A5-11 | 半截词 | `雨 AND (街` 的半截词是 `街` | 算 | ✅ |
| A5-12 | 补全不动前面 | `雨 AND (街` + `街道` → `雨 AND (街道` | 算 | ✅ |
| A5-13 | 词表来源可用 | `GET /api/sfx-library/tags` → 200 + 数组 | 算 | ✅ |
| A5-14 | 隔离库造得出素材与标签 | `total ≥ 1` 且标签里有「雨」 | 人工裁定 | ✅ 1 条素材「雨滴」+ 2 个标签（雨 / 雨夜街道） |
| A5-15 | 后端**不另存**一份历史 | 若另存，两边口径要一致 | 人工裁定 | ⏳ PENDING（历史只在 localStorage 一份，服务端无接口——现状即计划口径） |
| A5-16 | 后端**不另存**一份建议 | 同上 | 人工裁定 | ⏳ PENDING（补全在前端算，服务端无 `/suggest`——现状即计划口径） |
| A5-17 | 接线：面板能回选、能补全 | 面板引用到 `searchHistory` / `SfxSearchSuggest` | 算（接上后） | ✅ 已接：回车记一条（`pushSearchHistory` L362）、`SfxSearchSuggest`（L733）回选历史 + 前缀补全 |

**口径说明**：实现把历史放在**本机 localStorage**（键 `openfilm.sfx.searchHistory`，跨会话、跨库），把补全放在**前端**（词表来自 `/api/sfx-library/tags`，补全按前缀算）。这与计划 §3.3 P1-6「本地存」「基于已有 tags.json / ai-tags.json 词表做前缀补全」一致。A5-15/A5-16 只是防止将来又存一份、两边口径打架。

---

### AC-6 · 相似音效

**造场景**：产品自己的 `similarity.ts`（`findSimilarAssets`）+ 固定素材集与固定指纹。

| # | 断言 | 期望值 | 失败算不算缺陷 | 本次实测 |
|---|---|---|---|---|
| A6-01 | 给一条素材能看到 5 条相似 | 5 条 | 算 | ✅ |
| A6-02 | 按相似度降序 | score 单调不增 | 算 | ✅ |
| A6-03 | 不含自己、不含非音频 | 不含 `a1`、不含图片 `a12` | 算 | ✅ |
| A6-04 | 最像的两条确实最像 | 构造上最接近的 `a10` / `a2` 在前两名 | 算 | ✅ `a10 100% · a2 100% · a6 100% · a13 99% · a4 57%` |
| A6-05 | 相似度口径 | 相同指纹 100%、正交 50%、相反 0%（余弦 −1~1 → 0~100） | 算 | ✅ 100 / 50 / 0 |
| A6-06 | **没有指纹时退化** | 不报错，退回「标签 + 时长」 | 算 | ✅ |
| A6-07 | 退化排序正确 | 标签重合多 + 时长接近的在前：`f5 > f2 > f3 > f4` | 算 | ✅ 0.66 / 0.45 / 0.354 / 0.21 |
| A6-08 | 退化也按降序 | score 单调不增 | 算 | ✅ |
| A6-09 | 候选不足 5 条 | 返回实际条数（2），不补空、不报错 | 算 | ✅ |
| A6-10 | 接线 | 界面引用到 `findSimilarAssets` | 算（接上后） | ✅ 已接（`SfxSimilarPanel.tsx`） |

---

## 5. 本次实测总表（每个数字都能在 raw json 里找到字段）

| 数字 | 值 | 在哪 |
|---|---|---|
| 面板行数 / 字节（接线后） | 900 行 / 41,057 字节（基线 1745 行 / 90,439 字节） | `results\ac1-split-regression.json` → `context.panelLines` / `panelBytes` |
| 基线标记数 | 15 接口动作 / 78 i18n 键 / 42 状态名 / 6 分页参数 | 同上 → `baselineMarkers.*` |
| 本轮新文件 | `lib\rootPath.ts` `lib\sfxDrag.ts` `lib\useSfxImport.ts` `lib\searchHistory.ts` `SfxFilterBar.tsx` `SfxTagRail.tsx` `SfxAssetGrid.tsx` `SfxFolderRail.tsx` `SfxSearchSuggest.tsx` `SfxSimilarPanel.tsx` | 同上 → `context.newFiles` |
| 音效库单测（验收脚本选的 8 个核心文件） | 147 过 / 0 失败 / 390 ms | `results\ac1-split-regression.json` → `context.tests` |
| 音效库单测（`sfx/lib/*.test.ts` 全目录） | 236 过 / 0 失败 / 1.3 s | 本轮手工复跑输出 |
| 服务端音效库单测 | 35 过 / 0 失败 / 2.5 s（筛选 / 排序 / 布尔 / 路由 / meta=1） | `studio\server\sfx-library.test.mjs` 本轮实跑 |
| 类型检查 | UI 通过 / 12.9 s；server 也通过 | 同上 → `context.typecheck` |
| E2E | 79 条：73 过 / 0 失败 / 6 跳过 / 263,602 ms（基线存档，本轮未重跑） | `raw\e2e-baseline.json` → `summary` |
| 筛选「雨」命中 | `a1 a2 a6 a10 a13` | `raw\ac2-filter-sort.json` → `filterResults.rainOnly` |
| 时长降序后 | `a6 a10 a1 a13 a2` | 同上 → `filterResults.rainSorted` |
| 四维交集 | `a1 a2 a10` | 同上 → `filterResults.stacked` |
| 颜色 OR / 评分 OR | 7 / 7 | 同上 → `filterResults.colorsOr` / `ratingsOr` |
| 标签 OR / AND | 6 条 / `a1 a13` | 同上 → `filterResults.tagOr` / `tagAnd` |
| 目录：非搜索 / 搜索 | 7 / 13 | 同上 → `filterResults.folderNotSearching` / `folderSearching` |
| 缓存键四组 | 同键 / 同键 / 不同 / 不同 | 同上 → `pageKeys.*` |
| 重置键三组 | 同键 / 同键 / 不同 | 同上 → `resetKeys.*` |
| Boolean 命中 | `a1 a2` | `raw\ac3-boolean-query.json` → `hits` |
| OR / AND / NOT | `a1 a2 a3 a4 a13` / `a1 a13` / `a1 a2 a6 a10` | 同上 → `or` / `and` / `not` |
| 六种错语法 | 全部 `valid=false` | 同上 → `badExpressions` |
| 错误位置 | 每种错都有 `kind`/`at`/`word` | 同上 → `describedErrors` |
| 保存的筛选落盘 | `saved-filters.json`（547 B） | `results\ac4-saved-filters.json` → `context.libraryFiles` |
| 存下来的形状 | 10 个 LibraryFilter 字段齐 | `raw\ac4-saved-filters.json` → `save` |
| 重启后重读 | 200 且找得到同一条 | 同上 → `fresh` |
| 坏数据三种 | 都 200 / 服务仍 200 | 同上 → `badData` |
| 历史 | `['巷子','街道','雨夜']` / 上限 10 | `raw\ac5-search-history.json` → `history` / `many` |
| 补全 | `['雨夜街道','雨天','雨滴']` | 同上 → `suggested` |
| 半截词 / 补全 | `街` / `雨 AND (街道` | 同上 → `partial` / `applied` |
| 隔离库 | 1 条素材「雨滴」+ 2 个标签 | 同上 → `seed` |
| 5 条相似 | `a10 100% a2 100% a6 100% a13 99% a4 57%` | `raw\ac6-similar.json` → `similar` |
| 相似度口径 | 100 / 50 / 0 | 同上 → `percent` |
| 退化排序 | `f5 .66 > f2 .45 > f3 .354 > f4 .21` | 同上 → `fallback` |

---

## 6. 跑不通的地方与错误原文（一字不改）

### 6.1 中途抓到过一次类型检查红（拆分文件刚落地时，已由实现方自己改掉）

第一次跑 AC-1 时 `tsc -p studio/ui` 报：

```
studio/ui/src/components/library/sfx/SfxFilterBar.tsx(113,5): error TS2503: Cannot find namespace 'JSX'.
studio/ui/src/components/library/sfx/SfxFilterBar.tsx(139,5): error TS2503: Cannot find namespace 'JSX'.
studio/ui/src/components/library/sfx/SfxFilterBar.tsx(166,60): error TS2503: Cannot find namespace 'JSX'.
studio/ui/src/components/library/sfx/SfxFilterBar.tsx(170,57): error TS2503: Cannot find namespace 'JSX'.
studio/ui/src/components/library/sfx/SfxSearchSuggest.tsx(69,65): error TS2503: Cannot find namespace 'JSX'.
```

（首跑时是前 5 行，第二次跑变成 6 行——文件在落地的过程中。现在再跑已全绿。）

**记它的理由**：这正是「拆组件最容易漏的就是类型」那条判据要抓的东西。React 19 的类型里 `JSX` 命名空间搬进了 `React` 命名空间，新写的文件里写 `JSX.Element` 会报这个错。**这是实现方自己代码的问题，本文档不改它。**

### 6.2 未实现接口的探测结果（保留作证据）

在保存筛选的接口落地之前，AC-4 探测到的都是：

```
GET /api/sfx-library/saved-filters  →  404  {"error":"no such thing"}
GET /api/sfx-library/filters         →  404  {"error":"no such thing"}
GET /api/sfx-library/saved-filters/list → 404  {"error":"no such thing"}
GET /api/sfx-library/filter-presets  →  404  {"error":"no such thing"}
```

AC-5 的历史/建议接口同理（`/search-history` `/history` `/recent-searches` `/suggest` `/tags/suggest` `/search/suggest` 全是 404 `{"error":"no such thing"}`）——**这不是缺陷**：历史与补全按计划放在前端（localStorage + `/tags` 词表），后端本来就不该有这两个接口。

### 6.3 我这边自己的两处工具错误（不是产品缺陷，但影响读结果的人）

1. **对 `Map` 用了 `Object.keys` / `Object.entries`**：会让「接线」类断言恒为假阴性（看上去「还没接」，其实是脚本读不到）。已改成 `[...map.entries()]`。
2. **一条 PowerShell 批量替换把 `c` 批量替成了 `o`**：ac2 / ac3 / ac5 / ac6 四个脚本被写坏（`const` → `oonst`、`packages` → `paokages`）。已按正确内容整体重写并重跑；本文所有数字都来自重写后的结果。

---

## 7. 给实现方的落点清单（现在只剩 2 条 PENDING）

| # | 落点 | 归属 | 现状 / 转绿条件 |
|---|---|---|---|
| A5-15 | 后端不另存一份历史 | 后端开发 | PENDING 是提醒：保持只有前端 localStorage 一份（现状即达标）；将来若另存，两边口径必须一致 |
| A5-16 | 后端不另存一份建议 | 后端开发 | PENDING 是提醒：补全留在前端按 `/tags` 词表算；若移到服务端，须与前端同一口径 |

其余 7 条原 PENDING 已转绿并留在了硬判据里：A1-03（面板 900 行）、A1-04（新组件全被引用）、A2-15（筛选）、A2-16（排序）、A3-13（`buildQuery`）、A3-14（报错提示）、A5-17（历史回选 + 补全）。A2-17 更早已接。

---

## 8. 怎么复核

```powershell
# 1) 跑六组，看总表
node D:\HHAiStudio\.doc-backup\2026-12-03-sfx-acceptance\ac-all.mjs
#    → results\summary.json：cases[] / totals / failed[] / pending[]

# 2) 逐条看某一组（含期望值、实际值、缺陷口径、备注）
#    → results\ac4-saved-filters.json

# 3) 对原始数据（本文每个数字的出处）
#    → raw\ac1..ac6-*.json 与 raw\e2e-baseline.json

# 4) 交互层的人工项（18 条：试听/拖入时间线/多选/分页/空态/错误态…）
#    → .doc-backup\2026-12-03-sfx-acceptance\ui-behavior-checklist.md

# 5) 现有 E2E 底线
cd D:\HHAiStudio\packages\openfilm; npm run test:e2e
```

**改代码后要重跑**：验收脚本读的是**当前工作区**的源码与接口，不是快照，所以实现方每改一次，重跑一次就出新结论；`results\` 与 `raw\` 下的 json 就是那一次的结论存档。

---

## 9. 本文不放的东西（明确划界）

- **不替实现方改代码**：本轮没有动过任何产品文件；抓到的类型错误（§6.1）只记录原文。
- **不改判据迁就实现**：判据按**行为守恒**（接口动作 / 文案键 / 状态名 / 分页参数）判，不按组件命名判；计划点名的 `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` 现在都已拆出，另有 `SfxFolderRail` 等（§0、AC-1 A1-02）。
- **不复制产品文件当快照**：AC-1 的「拆之前」用 git commit `2a9997c5`，任何人都能复现同一组对照。
- **不碰真实 home、不出货产物**：全部脚本在隔离 `OPENFILM_HOME` 上跑；E2E 的多语言产物由 `scripts\e2e.mjs` 构建到 `%TEMP%` 后即删。
