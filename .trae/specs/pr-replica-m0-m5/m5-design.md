# M5 设计说明：文档格式升级 → 一次性重做写回 → 落实 M4-7 导出口径

> 状态：草案（等待三项落点决策确认后定稿）。基线：master `f879c34`，分支 `feat/m5`，工作树 `D:\HHAiStudio\.worktrees\m5`。
> 本文件是 M5 的实现契约；子任务按本文件分工，实现细节以各模块的文档注释为准。

## 0. 为什么要有 M5（M4 的根因）

M4 的写回路径在第五～八轮独立 QA 中连续 FAIL，根因归纳在 `tasks.md` 的 Q-M4 段：**「把模型层状态整张写回旧文档」这一做法本身**有问题。
旧 `overrides` 是一个**有硬上限的有损容器**（列表 ≤200 条、`style` ≤24 项、值 ≤2000 字、`attrs` ≤32 项、`text` ≤2000 字），运行时**按列表顺序「后者覆盖前者」**，
而模型层**没有容量概念、自带层序、且不持有动画与元素属性**——投影必然有损。五类缺陷：

| 类别 | 内容 | 第五～八轮出处 |
| --- | --- | --- |
| A 容量/闸门边界 | 整份 `film.html` 不可读，或静默丢弃 | 五轮 D-1/D-2、六轮 D-1、八轮 D-5/D-6 |
| B 覆盖顺序/层叠语义 | 写回本身改了画面 | 七轮 D-1/D-5、八轮 D-1/D-7 |
| C 模型不持有旧文档字段 | `anim` / `attrs` / 空词丢失 | 八轮 D-2/D-3（即 Q-M4-⑨） |
| D 外观编译 | 预览与写回不同源、文字环只一项带色 | 五轮 D-1、六轮 D-2 |
| E notes 真实性 | 谎报 / 指错层 / 静默 | 七轮 D-2、八轮 D-4/D-5 |

M5 的做法：**先给文档一个新的、能无损承载模型的通道（新的容量口径），再对着新通道一次性重做写回**；写不下的不是「丢掉」，而是**明确拒绝**。

## 1. 新通道：承载模型的场景段（scene）

### 1.1 段里有什么

一段 = 一个页面片段（page clip）的图形场景。每个图层两个部分：

- **模型（model）**：图层的语义，无损。`id` / `target` / `type` / `name` / `visible` / `locked` / `transform` / `appearance`（fill、strokes[]、shadows[]、background、textMask）/
  `text`（含 content 与排版属性）/ `resource` / `extra`（模型不拥有的 CSS）/ `styleRef` / `responsive` / `templateBindings`，
  **加上 M5 新增的 `anim`（元素的动画通道）与 `attrs`（元素上除名字/样式名外的属性）**——后两者正是 Q-M4-⑨ 登记的「模型不持有旧文档字段」。
- **画面（picture）**：这一层**画出来**的样子，形状就是运行时 `overrides` 的条目（`at`/`n`/`t`/`s`/`r`/`style`/`text`/`src`/`attrs`/`anim`）。
  它由**预览用的同一个编译函数**产出（`graphics/dom.ts` + `graphics/appearance.ts`），所以**预览画的就是文档里存的那份 CSS**。

> **模型是真相，画面是它的渲染。** 两者在同一次写入里由同一个模型生成，因此不会互相矛盾；引擎只画画面，编辑器读写模型。

### 1.2 为什么画面也进文档（而不是引擎自己编译）

1. **文本蒙版只能在编辑期算准**：蒙版的 SVG 要用**实测的盒子**（蒙版层自己的盒子、被切层自己的盒子）定位字形；导出时页面在浏览器里重新布局，
   引擎自己量出来的盒子与编辑器量出来的不是同一套坐标，字的字号相对盒子会变 → **预览与导出不同形**。把画面在编辑期算好、随文档走，两边就是同一份 CSS
   （这正是 M4-7 B7 ① 已获用户认可的口径：「预览与导出用同一份 CSS」）。
2. **只写一份编译器**：外观编译只有一处实现（UI 侧），引擎不另写一份——本仓库的规矩是「一份真相，不得有第二份微妙不同的实现」（见 `export-jobs.ts` 里 fxCss 的注释）。
3. 画面是 `overrides` 条目的形状，**预览与导出用同一套应用代码**（`src/overrides.mjs` 的 `override()`），不需要新的运行时语义。

### 1.3 容量口径（新通道的硬上限）

| 项 | 旧通道（`overrides`） | **新通道（scene）** | 理由 |
| --- | --- | --- | --- |
| 一个图层的 `style` 属性数 | ≤ 24 | **≤ 64** | 模型自己的声明 + `extra` 都要放得下 |
| 一个属性值的长度 | ≤ 2000 字 | **≤ 16384 字** | 蒙版 SVG（data URL）随字数增长，2000 字放不下长句的蒙版 |
| 一个图层的 `text` | ≤ 2000 字 | **≤ 16384 字** | 同上 |
| 一个图层的 `attrs` 条数 | ≤ 32 | **≤ 64** | 元素自己的属性 |
| 一个 `attrs` 值 | ≤ 4096 字 | ≤ 4096 字（不变） | 与运行时 `overrides.mjs` 一致 |
| 动画通道 / 关键点 | ≤ 8 / ≤ 64 | ≤ 8 / ≤ 64（不变） | 与运行时 `overrides.mjs` 一致 |
| 一个片段的图层数 | ≤ 200（列表上限） | **≤ 256** | 新段是每片段一份，不再与 `overrides` 列表抢名额 |
| 整段大小 | — | **≤ 1 MiB** | 闸门据此拒收超大的段 |

**旧通道的上限一个都不动**：旧文档、旧 `overrides` 列表、旧工程照旧读写。

### 1.4 迁移与兼容

- **旧文档零改动**：没有新段的片段继续走旧通道，行为与今天**逐字节一致**。
- **迁移是显式且幂等的**：把旧片段的 `overrides` 读成场景（`upgradeScene`）→ 写进新段（同时**移除**该场景已建模的旧条目）→
  再读回来是同一个场景；**重复迁移结果相同**（tasks.md M5-1 的 TR-M5-1.1 要求）。
- **新段是唯一可写通道**：模型写回只写新段；旧 `overrides` 里**场景没有建模的条目**（人手改的）原样留在原位，片段自己的淡入淡出条目也留着。

## 2. 一次性重做写回（对着新通道）

### 2.1 算法

1. **编译画面**：按模型顺序逐层编译成 `picture` 条目（新通道的上限，不是旧的 24/2000）。
2. **重排旧列表**：删除**场景已建模**的旧条目（场景是这些图层存在与否的真相）；保留场景没建模的条目与其相对位置；保留片段自己的条目。
3. **写新段**：`{ version, layers: [ {模型字段…, picture} ] }`。
4. **要么全写，要么拒绝**：任何一项超出新通道的上限 → **不写**，返回**拒绝清单**（见 §3）。

### 2.2 五条不变量（独立复核逐条验）

| 编号 | 不变量 | 挡住哪类缺陷 |
| --- | --- | --- |
| I1 无损 | 场景 → 文档 → 场景 是恒等：模型的每个字段（含 `anim`、`attrs`）都回来，画面重编译结果一致 | C |
| I2 画面一致 | 文档里存的画面 == 预览画的那份 CSS（同一个编译函数、同一批输入） | D |
| I3 顺序 | 画面条目按模型顺序；引擎先应用旧列表、再应用画面 → 同一元素上模型说了算，模型内部后画的层压前面的 | B |
| I4 不静默丢 | 写不下就**拒绝并点名**，不丢、不谎报 | E |
| I5 可读 | 写回产物过闸门（`readFilm` 无 problems） | A |

### 2.3 逐类缺陷怎么被消掉

- **A 容量/闸门边界**：新通道有明确上限，**写前**逐项检查；写不下不丢而是拒绝；闸门按新上限校验新段（超限的段让整份 `film.html` 不可读，这必须挡住）。
- **B 覆盖顺序**：旧列表里被场景建模的条目**被移除**，不再存在「两个来源争同一个元素」；场景的层序 = 画面条目序 = 应用顺序，一次应用，不做逐元素合并。
- **C 模型不持有旧文档字段**：模型新增 `anim` 与元素 `attrs`（Q-M4-⑨），旧条目里的这些字段读进来就带得走。
- **D 外观编译**：只有一个编译函数；预览与文档同一份 CSS；蒙版在编辑期算一次。
- **E notes 真实性**：没有「部分丢弃」这回事——要么全写，要么拒绝并说清哪一项、超多少、怎么改。

## 3. M4-7 导出口径：导出前明确拒绝 + 用户可见提示

### 3.1 拒绝清单长什么样

每一项说清：**哪个片段 → 哪个图层 → 哪个属性 → 实际多大 → 上限多少 → 怎么改**。
例：`“标题” 的 maskImage 是 24,318 字，上限 16,384 字：把文字缩短到约 13,000 字以内，或改用形状做蒙版。`

### 3.2 三道闸

1. **写前**（编辑器/模型层）：超限 → 不写，给拒绝清单（I4）。
2. **导出前**（服务端，读取工程里的新段）：超限 → **拒绝这次导出**，抛 `ExportError`，消息就是上面的清单 → 导出对话框的报错区**原样显示**（`ExportCenter.tsx` 既有路径）→ **用户侧可见**。
3. **程序内的 note** 仍可保留（`maskNotes` 那一类），但**不再拿它当终态**——用户侧一定有可见提示。

## 4. 子任务分工（文件所有权不重叠）

| 子任务 | 文件 | 说明 |
| --- | --- | --- |
| A 格式模块（主会话） | `packages/openfilm/src/graphic-scene.mjs`（+`.d.mts`、测试） | 版本、上限、校验、`paint` 顺序、`graphicSceneList` |
| B 模型与写回（主会话） | `studio/ui/src/lib/graphics/{scene,appearance,typography,upgrade,dom,layers}.ts`（+ 测试） | 模型加 `anim`/`attrs`；画面不裁剪；`writeScene` / `readSceneSection` / `sceneOfClip` |
| C 闸门与模块服务（主会话） | `packages/openfilm/src/film-doc.mjs`、`src/host.mjs`（+ 闸门测试） | 新段校验；`__film/graphic-scene.mjs` 进浏览器端白名单（`film-doc.mjs` 现在依赖它，不补则播放器加载失败） |
| D 引擎消费（子任务） | `packages/openfilm/src/{overrides,timeline,look}.mjs`、`studio/server/{pageframes,closure}.mjs`（+ `src/scene-paint.test.mjs`） | 引擎/缩略图/告警/导出闭包按新段绘制与读取 |
| E 导出口径（子任务） | `studio/server/exports.mjs`（+ 路由如需、`studio/server/exports-scene.test.mjs`） | 导出前拒绝 + 用户可见提示 |
| F 独立复核（全新上下文 verifier） | 只读 | 无损性、覆盖顺序、闸门与导出口径 |

## 5. 口径登记（tasks.md）

- M4-7 的「2000 字 / 属性数上限」→ M5 扩的容量项：**已在本文件 §1.3 定口径**，写回 `tasks.md` 的 M4-7 B7 与 M5 章节。
- Q-M4-①（阴影/边框换通道）：M5 写回时按**原通道**写回（`box-shadow` / `text-shadow` / `border` 记住所属通道），不再统一换成 `filter`/`outline`。
- Q-M4-⑨（模型不持有 `anim` 与元素属性）：**M5 修**（模型加字段）。
- Q-M4-②（无生产调用方）：本阶段**仍不接生产**（写回侧），等独立复核通过再议。

## 6. 通道契约（实现口径，2026-12-08 定稿）

本节是**实现与复核的唯一依据**：引擎、闸门、导出、编辑器写回都按这里写。

### 6.1 段落落点与形状

- 落点：**片段元素上的 `data-graphic-scene` 属性**（沿 `chart-spec.mjs` 的 `data-chart` 范式；`film-doc.mjs` 的 `KEPT_ATTRIBUTE` 已收 `data-*`，`clipTag` 已通用写出片段属性）。
- 值：JSON 文本，整段 ≤ `GRAPHIC_SCENE_LIMITS.bytes`（1 MiB）。
- 形状：

```json
{
  "version": 2,
  "modelVersion": 1,
  "templateId": "可选",
  "layers": [ { "id": "#title", "…模型字段…": "…", "picture": { "at": "#title", "…": "…" } } ],
  "paint":  [ { "layer": 0 }, { "keep": 1 }, { "layer": 1 } ]
}
```

- `version` = **通道版本**（`GRAPHIC_SCENE_VERSION = 2`）；`modelVersion` = **模型版本**（UI 的 `SCENE_VERSION = 1`）。两者不是一回事，闸门只校验通道版本。
- `layers[i]` = 模型（`id/target/type/name/visible/locked/transform/appearance/text/resource/extra/styleRef/responsive/templateBindings/anim/attrs`）+ `picture`（overrides 条目形状：`at/n/t/s/r/style/text/src/lock/attrs/anim`）。
- `picture.at` **必填**（没有 `at` 的是片段自身条目，不是图层）。

### 6.2 `paint`：绘制顺序（缺陷 B 的正解）

运行时按列表顺序绘制，**后者覆盖前者**；所以「场景的图层画在片段自有条目的什么位置」必须由文档自己说，不能由读的人猜。

- `paint` 每一项**恰好**是 `{ "layer": i }`（场景第 i 层的画面，0 起）或 `{ "keep": k }`（片段 `overrides` 列表第 k 条，0 起）。
- **每个图层恰好出现一次**；**片段列表里每一条带 `at` 的条目恰好出现一次**；片段自身条目（`fade`，无 `at`）可出现可不出现（它不画任何元素）。
- 缺 `paint`、越界、重复、漏画 → **拒绝**（`sceneRefusals`）。
- 一份列表由**同一个函数**产出：`graphicSceneList(scene, own)`（在 `src/graphic-scene.mjs`，引擎/缩略图/编辑器测试共用一份真相）。
- 没有场景的片段：`graphicSceneList` 原样返回片段自己的列表 → **旧文档逐字节不变**。

### 6.3 容量（`GRAPHIC_SCENE_LIMITS`）

层 ≤256、`style` 属性 ≤64、值 ≤16384 字、`text` ≤16384 字、`attrs` ≤64（值 ≤4096）、anim ≤8 通道×≤64 键、整段 ≤1 MiB。**旧通道上限一个都不动。**

### 6.4 校验分工

| 谁 | 调什么 | 结论 |
| --- | --- | --- |
| 闸门 `film-doc.mjs` | `sceneRefusals(text, clip.overrides)` | 有拒绝 → 该片段有问题 → 文档读不出来（与其它闸门问题一致） |
| 导出 `exports.mjs` | 读工程 → 每个带新段的片段跑 `sceneRefusals` | 有拒绝 → 抛 `ExportError`，消息 = `refusalText` 清单（**用户可见**） |
| 编辑器写回 | 写前自己跑 `sceneRefusals` | 有拒绝 → **不写**，返回拒绝清单（I4） |
| 运行时 | `readGraphicSceneAttr(clip.attrs)` + `graphicSceneList` | 只读；段落读不懂就不画（闸门已拒绝过） |

### 6.5 画面不裁剪

`picture` 由编辑器编译器**照模型说的全写**（不跳过、不填房间）；写不下由通道校验拒绝。旧通道那条「写不下的就不写，留个 note」的路子（`dom.ts` 的 `styleOf` 房间逻辑）**只留在旧通道路径**（`writeBack`/`sceneToOld`，M4 那 86 项用例原样保留）。

### 6.6 重复地址

旧列表里两条条目指向同一地址 → 场景里就是两个图层（同 id），各写各的画面，按 `paint` 顺序绘制（后者胜），**不丢**。`writeScene` 不做「按地址合并」，因此不存在 M4 `writeBackOf` 里 `index` 只留第一条、另一条被静默丢掉的问题。

### 6.7 通道校验边界与拒绝清单（2026-12-09 补，独立复核 #1 的 D/E/F）

- **通道只校验「编辑器读回会丢或改写的东西」**（`modelRefusals`，2026-12-09 扩）：`id`、`target{at,n}`、`type`、`name`、`visible`、`locked`、`transform`、`appearance`（`fill`/`background` 需非空字符串 `color`、`opacity` 需有限数；`strokes`/`shadows` 须为对象数组；`textMask` 须为 `true`）、`text`（需字符串 `content`，各属性类型与读回一致，不接受编辑器不读的键）、`resource`、`styleRef`、`anim`、`responsive`、`templateBindings`、`attrs` 值、`extra` 值，以及图层上编辑器不读的键。**没写出的字段（缺省或 `null`）不拒**；外观与文字的**含义**仍由编辑器读，通道不重复校验语义——只保证「闸门收下的段落，编辑器能整段读回」。
- **段落顶层键同样按读回能力校验**（2026-12-09 补，独立复核 #2 的应修-2）：`layers` 必须是数组（缺或不是数组 → 编辑器整段读回为 `null`，故拒）；`modelVersion` 写出时须为有限数（否则读回会换成当前版本）；`templateId` 写出时须为非空字符串（否则读回会丢）；编辑器不持有的顶层键一律拒。`version` 与 `paint` 是**通道自己的字段**（编辑器不读，由通道自己校验）；缺省或 `null` 仍不拒。
- **拒绝清单取并集**：`pictureRefusals` 对每个读到的图层都跑；`paint` 校验在每层都读到时（`read.whole`）才跑。一次把话说完，不让人修完一处又撞下一处。
- **层级命名用场景里的原始下标**：每层带 `index`，拒绝文案写 `layers[3] (#id)` 用的是场景里的位置，不是「读到的第几个」。
- **整段容量按字节**：`new TextEncoder().encode(text).length`（不是字符数）；拒绝文案带 `unit`（默认 `characters`，整段是 `bytes`）。

### 6.8 写回：重复地址按出现次序配对（阻断 B 的修法）

`writeScene` 用 `layerIndexesOfKey`（地址 → 下标数组）+ `placeOfHeld`（第 k 条同址条目 ↔ 场景里第 k 个同址图层）配对，不再「每个地址只记第一个图层」。`[twin, hand, twin]` 写回后画出来仍是 `[twin, hand, twin]`。

### 6.9 外观编译：`values` 是唯一真相（阻断 A 的修法）

`appearance.ts` 的 `compile` 删掉收尾的「已有属性就跳过」循环，`declarations` 直接由 `values`（按属性 join 后的值）产出：同通道的环与阴影在同一个值里，两个都画。`exportSteps` 走同一个 `compile`，语义不改（step 仍是「该条目自己画的 CSS」，同属性的 step 不合并）。

### 6.10 画面蒙版不预裁（应修 C）

`scenePictures` 传 `Number.POSITIVE_INFINITY`，蒙版不再被 `maskFits` 预裁后跳过 + note；写不下由通道拒绝。`sceneNotes` 用同一口径（`whole = Number.POSITIVE_INFINITY`），不谎报「未画」。

### 6.11 引擎：绘制列表与 `keep` 基准

- 运行时实际绘制的列表 = `graphicSceneList(scene, clip.overrides)`；`window.__filmOverrides` 报告的也是它，`look` 的告警按它说。
- **`keep` 的基准永远是文档里的 `clip.overrides`**。预览列表（`c.preview`）只有在 `standsInFor(list, own)`（同长且逐位 `at` 相同）时才顶替基准；否则按文档所写绘制——绝不把 `keep` 指到别的条目。
- `drawnListOf(clip)`（`studio/server/film.mjs`）是「运行时实际绘制的列表」的一份函数，`pageClipLook` 与 `clipPoster` 共用；缩略图（`pageframes.mjs`）用运行时 `paintList`。

### 6.12 导出：拒绝与列表对齐

- **导出前拒绝**：`refuseScene(root)` 在 `start` 与 `startAll` 入队前调用；三条路径——闸门 problems 兜底 / 文档可读时逐片段复算 / 文档读不出时自带标记读取器取片段（闸门已让 `value`/`doc` 为 null）。消息 = `refusalText` 清单，经 `ExportError` → `ExportCenter` 报错区原样显示（**用户可见**）。
- **导出自己造的列表必须重指**：`withFade`（fade 放第 0 位）与 `sourceClipFilm`（去掉 fade）用 `sceneAttrsFor(clip, to)` 按对象同一性把 `paint` 的 `keep` 重新指向新列表；找不到的条目抛 `ExportError`，不画别的条目。
- **读法复用闸门**：`markup` / `srcPath` 从 `src/film-doc.mjs` 导出，导出侧不再自带一份标记读取器（去掉重复实现与 `<style>`/`<script>` 原文误读的隐患）。

### 6.13 本轮如实登记的遗留（不掩盖）

- `kind: 'project'`（打包工程本身、不渲染画面）：**场景超限时与其它 kind 一样拒绝，不豁免**（`refuseScene` 在 `start`/`startAll` 入队前调用，不看 kind）；**场景合规时不拒**——项目包把工程的 `film.html` 整份带走，段落不丢，没有可拒的东西。2026-12-09 主对话按用户授权拍板（独立复核 #2 的口径-1）：**不改实现，改口径措辞**；若日后要「超限时也放行 project」，改 `refuseScene` 的调用点一行即可。
- **带着段落重写时，同址的手工条目会被静默吞掉**（2026-12-09 登记；独立复核 #3 死前留下的 W11，主对话复现取证）：`writeScene` 按**出现次序**配对（第 k 条同址条目 ↔ 场景第 k 个同址图层），而写回会把场景已建模的条目**从列表里移除**——于是下一次写入时，列表里剩下的手工条目下标前移，被当成「场景那一层的条目」收进段落：`removed=[]`、`notes=[]`、段落文本也变了（不幂等）。证据：`apps/desktop/.release/artifacts/probe-r5-rewrite.mjs`（首次写入 `overrides=["#twin|second","fade"]` 正确保留；重写后 `overrides=["fade"]`、`removed=[]`、`notes=[]`）；全部条目都被建模时重写幂等（列表为空，无可吞）。**这是既有缺陷的延续，不是 `1cb6bc7` 引入的回归**：修复前同址手工条目在**第一次**写入就被静默丢掉（`probe-r4-old.mjs` 的 OLD W2），`1cb6bc7` 把窗口从「首次写入」收窄到「带段落重写」，这一类尚未关掉。
  - **建议改法（待下一轮按 TDD 实施并复核）**：`writeScene` 增加 `previousSection`（片段此前携带的段落文本）；**片段已带段落时，列表里的条目一律不被当成场景的图层**（场景已建模的条目早已不在列表里，列表里的都是被留下的），并按**此前段落的 `paint`** 还原每条被留下条目的位置（`{ keep: k }` 之后最近的 `{ layer: i }` 作锚点），以保持重写幂等与画序不变；不带段落（首次写入 / 旧文档）时仍按出现次序配对。
- 预览 API `timeline.preview(id, overrides)` 只能带列表、不能带新 section → 面板无法预览「场景图层本身的改动」；本轮只做 `standsInFor` 守卫，不扩 API（面板里程碑的遗留项）。
- `studio/ui/src/lib/dropped-overrides.ts` 不认识 `data-graphic-scene`：Agent 整份重写 `film.html` 时可能静默丢掉整段。
- `exportSteps` 的 step 是该条目自己的 CSS（同属性的 step 不合并）；接 ffmpeg 步骤导出时须按 `appearanceCss` 的方式合并。
- `writeScene` / `sceneOfClip` / `readSceneSection` 仍无生产调用方（写回不接生产，Q-M4-② 仍开放）。

### 6.14 三项落点决策（2026-12-09 主对话按用户授权拍板确认）

- ① **段落落在 clip 的 `data-graphic-scene` 属性**（每片段一份场景 JSON，见 §6.1）。
- ② **旧文档零改动 + 显式幂等迁移**（不自动迁移；新段是模型写回的唯一可写通道，见 §1.4）。
- ③ **本阶段引擎消费新段**（运行时、缩略图、海报、导出都按 `paint` 绘制，见 §6.11–6.12）。
- **理由**：与 M4-7 B7 已获用户认可的两条口径一致——「预览与导出用同一份 CSS」「超限即拒绝、不静默丢弃」；旧文档逐字节不变，可回退。
- **拍板方式**：主对话按用户「需要拍板确认的先按推荐执行」的授权确认；如需改，改点见 §6.1 与 §1.4。
