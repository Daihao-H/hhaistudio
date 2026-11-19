# O3 · 模型来源统一抽象方案

- 日期：2026-11-18
- 状态：方案稿（**不含业务代码改动，不触发正式构建**）
- 依据：`docs\REVIEW-2026-11-18.md:214` 的 O3 建议行
- 适用范围：`packages\openfilm` 全域（Studio 服务端 + 前端 + `src` 运行层）

---

## 0. 一句话

把今天**四套各说各话的模型取源逻辑**，收敛成**一份清单 schema + 一个取源器 + 一个下载器 + 一套状态机 + 一个接口**；
新增一个模型只加一条清单，不再新写下载代码、不再新写报错文案。

**核心判断：下载器已经写好了，不要重写。**
`packages\openfilm\studio\server\library.mjs` 里已有的断点续传、分片并发、心跳超时、体积预算、多源回落、sha256 校验、
残片清理，**只服务于「从资料库取回一个文件」这一个语义**。四类模型里已经有两类（语义模型、TTS/克隆权重）
走的是同一条路的变体，真正需要统一的不是下载器，而是**清单、取源、状态、UI**。

---

## 1. 事实基线：今天到底有几套逻辑

以下行号均为本轮实读核对，非转述。

### 1.1 四类模型来源

| 编号 | 来源 | 清单文件 | 取源与下载 | 状态判定 | 现状 |
|---|---|---|---|---|---|
| **A** | 内置模型（ASR / 抠图） | `packages\openfilm\library\local-models.json` | `src\local-models.mjs:169` `fetchModel()` → `library.mjs:678` `fetchLibrary()` | `src\local-models.mjs:95` `modelState()` → `ready/fetching/off` | 有独立子进程 + 标记文件 |
| **B** | 语义检索模型（e5） | `packages\openfilm\library\models.json` | `studio\server\sfx-semantic.mjs:42` `modelFiles()` → `library.mjs:678` | `studio\server\sfx-semantic.mjs:73` `semanticState()` → `absent/downloading/failed/ready` | 四态最完整 |
| **C** | TTS / 克隆权重 | `packages\openfilm\studio\server\weights-manifest.json` | `library.mjs:596` `fetchWeight()` → `library.mjs:521` `downloadTo()` | **无下载状态**，只有「文件在不在」（`src\local-weights.mjs:170` `externalModels()`） | 多源 `sources[]` 最规范 |
| **D** | audiocpp 引擎 + 用户自带权重 | **无清单**（`src\local-weights.mjs:30-33` 写死路径） | `src\local-weights.mjs:121` `engine()` / `:134` `weightFor()` 本机扫描 | 同上，**无下载状态** | 引擎不下载，只能本机找 |

### 1.2 三份清单，形状互不相同

**`packages\openfilm\library\local-models.json`**（实测 `version:1`，`models` 共 3 条）：

```jsonc
{ "version": 1, "models": [
  { "id": "whisper-small",            "files": [ { "path": "...", "bytes": 0, "sha256": "..." } ] }, // 11 个文件
  { "id": "whisper-large-v3-turbo",   "files": [ ... ] },                                            // 11 个文件
  { "id": "birefnet-lite",            "files": [ ... ] }                                             // 4 个文件
] }
```

- **没有 `kind` 字段**：用途来自服务端硬编码表 `studio\server\local-models.mjs:63-80` 的 `ABOUT`。
- **没有来源地址**：默认只能从 `libraryHosts()` 拿。

**`packages\openfilm\library\models.json`**（实测）：

```jsonc
{ "version": 1, "model": "multilingual-e5-small", "dims": 384,
  "runtime":  "models/onnxruntime-web-1.31.1/ort.wasm.min.mjs",
  "onnx":     "models/multilingual-e5-small/model_quantized.onnx",
  "tokenizer":"models/multilingual-e5-small/vocab.bin",
  "files": [ /* 5 条，含上述 3 条 + 2 个 wasm 伴生文件 */ ] }
```

- 五个文件逐字节合计 **138,816,885 B ≈ 139 MB**（onnx 118,308,185 + vocab 5,581,385 + ort.wasm.min.mjs 53,725 + ort-wasm-simd-threaded.mjs 24,738 + ort-wasm-simd-threaded.wasm 14,848,852）。
- 顶层是**单个模型**，不是数组 —— 与 A 的 `models[]` 形状不兼容。
- `onnx` / `tokenizer` / `runtime` 三个顶层字段与 `files[]` **内容重复**（见 `studio\server\sfx-semantic.mjs:47` 的 `new Set([...files.map(path), runtime, onnx, tokenizer])`）。

**`packages\openfilm\studio\server\weights-manifest.json`**（实测 `models` 共 7 条）：

```jsonc
{ "version": 1,
  "sourcePlaceholder": "https://<自有源>",
  "licenseSourceHeader": { "Accept": "application/vnd.github.raw" },
  "models": [ { "id": "moss-tts-nano-100m", "family": "moss_tts_nano", "fileName": "...", "path": "...",
                "bytes": 193343328, "sha256": "...", "license": "...", "commercialUse": "...",
                "minVramMiB": 0, "status": "...", "attribution": "...",
                "licenseFiles": [ { "name": "...", "sources": [...] } ],
                "sources": [ /* 4 条 */ ] } ] }
```

- **字段最全**：`sources[]` 多源、`licenseFiles[]` 许可文件、`minVramMiB` 显存、`commercialUse` 商用标记。
- 但 `sourcePlaceholder`（`https://<自有源>`）里的占位符要靠 `library.mjs:522` 的正则 `/<[^>]*>/` 过滤掉 —— 占位符处理是**隐式的**，没有显式约定。

**结论：没有任何两份清单形状相同。** 三份清单的字段并集约为 20 个字段，交集只有 `id` 和 `bytes/sha256` 概念。

### 1.3 两套取源器

| | `library.mjs:62` `libraryHosts()` | `library.mjs:560` `weightEntry()` |
|---|---|---|
| 形式 | 环境变量 `OPENFILM_LIBRARY_URL`，逗号分隔多主机 | 清单内 `sources[]` 数组 |
| 缺省 | `https://openfilm.dev/library` | **无缺省**（必须清单写全） |
| 占位符 | 无占位符概念 | `https://<自有源>` 占位符靠正则跳过 |
| 回落 | `downloadTo`（`:521`）逐个源尝试 | 同一条 `downloadTo` |

**好消息**：两者**最终都汇到同一个 `downloadTo()`**（`library.mjs:521-531`），该函数已经是「多源逐个尝试 + 失败换源」。
所以取源器不需要新写下载部分，只需要**把「源从哪来」这件事统一**。

### 1.4 三套状态语义

| 位置 | 取值 | 存储方式 | 缺陷 |
|---|---|---|---|
| `src\local-models.mjs:95` `modelState()` | `ready` / `fetching` / `off` | 标记文件 `<id>.json` / `<id>.<digest>.ok` / `<id>.off`（`:44-50`） | **失败与「没装」都返回 `off`**，前端无法区分 |
| `studio\server\sfx-semantic.mjs:73` `semanticState()` | `absent` / `downloading` / `failed` / `ready` | 内存态 + `library.mjs:641` `libraryFileState()` | 最完整，但**只在服务端内存里**，进程重启后下载中的状态丢失 |
| `src\local-weights.mjs:170` `externalModels()` | **无状态** | 每次现扫文件是否存在 | 用户自带权重**没有下载进度、没有失败原因、没有重试** |

`library.mjs:641` `libraryFileState()` 返回的 `FileState`（typedef 在 `:633`）是**四态**：
`{ state: 'absent'|'downloading'|'failed'|'ready', bytes, total, error }` —— **这是全仓最完整的状态定义，应当成为统一口径**。

### 1.5 三个 UI 落点

| 落点 | 文件 | 展示什么 |
|---|---|---|
| 设置 → 服务 → 本地服务 | `studio\ui\src\components\settings\LocalModels.tsx:61` `LocalModelsDialog` | 按 `kind` 分组（`:128`），每模型一行（`:134-149`），状态组件 `Status`（`:43-58`） |
| 语义库面板 | `studio\ui\src\lib\local-models.ts` + 语义接口 | 独立的四态文案 |
| 语音引擎 | `studio\ui\src\lib\local-models.ts:194` `useVoiceEngines()` | 只有 `available` 布尔 |

`LocalModels.tsx:54` 的状态渲染已经把三种情形折叠成两行文案：
`model.external || model.failed` → 红色「本机没找到权重 / 上次下载没成功」，否则灰色「未安装」。
**「失败」与「没装」在 UI 上就已经区分了文案，但服务端状态把它们合并成 `off`**，靠 `modelFailed()`（`:87`）单独再判一次 ——
这正是统一状态机要消灭的**双份真相**。

---

## 2. 统一模型清单 schema

### 2.1 设计原则

1. **能力（capability）为第一层**，模型/权重/引擎为第二层。一个能力可能由「引擎 + 权重 + 运行时」多件组成。
2. **来源类型显式三档**（对齐 O7 的「随包 / 按需 / 用户自带」）：
   - `bundled` —— 随安装包出厂，本机必有，不需要下载。
   - `ondemand` —— 从清单的 `sources[]` 下载。
   - `user` —— 用户自带，本机扫描，**Studio 不得删除、不得承诺安装**。
3. **来源地址不写死在代码里**（今天 `src\local-weights.mjs:30-33` 写死了 `F:\HHAiAudio\...`、`F:\HHMXK`）。
4. **占位符显式**：`<自有源>` 这类未定的域名在 schema 里是 `{ "type": "pending", "placeholder": "https://<自有源>" }`，
   运行时按「未配置」处理并给专门文案，**不再靠正则隐式过滤**。
5. **每个条目自带失败文案键**，不再由各模块各自拼字符串。

### 2.2 Schema（v1）

```jsonc
{
  "schemaVersion": 1,
  "generated": "2026-11-18",

  "capabilities": [
    {
      "id": "cutout.birefnet-lite",
      "kind": "cutout",                       // asr|cutout|music|sfx|tts|clon|semantic
      "title": "BiRefNet Lite",
      "publisher": { "name": "Nankai University", "site": "https://github.com/ZhengPeng7/BiRefNet" },

      /* 本能力由什么撑起来：引擎 + 权重 + 运行时，逐件声明 */
      "runtime": [
        { "id": "onnxruntime", "engine": "onnxruntime-node", "engineVersion": "1.x",
          "sourceType": "bundled", "required": true }
      ],
      "artifacts": [
        {
          "id": "birefnet-lite.onnx",
          "rel":  "models/birefnet-lite/model.onnx",   // 资料库内相对位置（bundled/ondemand）
          "bytes": 119537000,
          "sha256": "…",
          "verify": "sha256",                        // sha256 | size | none
          "required": true,
          "unpack": null                             // null | { "format": "zip", "strip": 1, "into": "models/birefnet-lite" }
        }
      ],

      /* 来源：按优先级排，第一个可用者胜 */
      "sources": [
        { "type": "library", "url": null, "note": "走 OPENFILM_LIBRARY_URL 主机链" },
        { "type": "mirror", "url": "https://ghfast.top/https://github.com/…/model.onnx" },
        { "type": "pending", "placeholder": "https://<自有源>", "note": "自有域名未定" },
        { "type": "user",    "hint": "把权重放进模型根目录", "root": "modelRoot" }
      ],

      "license": { "spdx": "MIT", "commercialUse": "allow",
                   "files": [ { "name": "LICENSE", "sources": [ "…" ] } ] },

      "budget": { "bytes": 119537000, "minVramMiB": 2600 },

      /* 失败文案键：走词包，不写死中英文字符串 */
      "messages": {
        "downloadFailed": "capability.cutout.downloadFailed",
        "verifyFailed":   "capability.cutout.verifyFailed",
        "engineMissing":  "capability.cutout.engineMissing",
        "userMissing":    "capability.cutout.userMissing"
      }
    }
  ]
}
```

### 2.3 三份旧清单的映射表

| 旧来源 | 新位置 | 迁移动作 |
|---|---|---|
| `local-models.json` 的 `models[]` | `capabilities[].artifacts[]`（每个 `models[i]` → 一个 capability，`kind` 从 `ABOUT` 表补进来） | 纯数据转换 |
| `models.json` 的顶层 | 一个 capability `semantic.multilingual-e5-small`；顶层 `onnx/tokenizer/runtime` **下沉进 `artifacts[]`**，删掉重复 | 纯数据转换 + 改 `sfx-semantic.mjs:47` 读法 |
| `weights-manifest.json` 的 `models[]` | 每个 → 一个 capability，`kind` 由 `family` 经 `src\local-weights.mjs:44` `FAMILY_OF` 映射；`sources[]` 原样搬入 | 纯数据转换 |
| `src\local-weights.mjs:30-33` 的写死路径 | `sources[].root` 的 `modelRoot` + 环境变量 `HHAI_SFX_WEIGHTS` / `HHAI_AUDIOCPP_DIR`（`:19` `:21`） | **拆成「用户来源」而非代码常量** |

### 2.4 解压目标（`unpack`）

今天**没有任何一处**解压模型包（全部是裸文件直取）。schema 预留 `unpack` 字段是为了将来模型以 `.zip`/`.tar.gz` 分发时不必再改 schema。
**本轮实现 `unpack: null` 的通路，`unpack != null` 的通路留 TODO**（见 §11 未定项）。

---

## 3. 统一取源器

### 3.1 职责

给一个 capability，**按优先级产出一个有序的候选 URL 列表 + 每个源的期望校验信息**，交给已有的 `downloadTo()`。

不负责：下载、重试、并发、进度、断点、清理 —— 那些已经在 `library.mjs` 里了。

### 3.2 规则

1. `library` 型源：展开成 `libraryHosts()`（`library.mjs:62`）× `rel` 的笛卡尔积，**主机顺序即优先级**。
2. `mirror` 型源：URL 原样，但**必须过一遍 `library.mjs:522` 的占位符过滤**（`/<[^>]*>/`）。
3. `pending` 型源：**跳过**，但记一条 `pendingSources[]` 给上层出文案（「自有源未配置」），**不当作失败源去试**（今天的占位符行为已是如此，保留）。
4. `user` 型源：**不产生 URL**，产生一条「请把权重放到 <root>」的提示，交给 O4 的自检页显示。
5. **源去重**：同一 artifact 的候选 URL 按首次出现顺序去重。

### 3.3 现状与目标对照

| | 今天的 A（内置模型） | 今天的 C（权重） | 统一后 |
|---|---|---|---|
| 主机链 | 有（`libraryHosts()`） | 无 | 有（`library` 型源） |
| 清单内多源 | 无 | 有（`sources[]`，4 条） | 有（全部能力统一） |
| 占位符 | 无 | 有（`sourcePlaceholder`） | 有（`pending` 型源，显式） |
| 用户自带 | 隐式（`external` 标记） | 隐式（`externalModels()`） | 有（`user` 型源） |

---

## 4. 统一下载器（复用，不重写）

### 4.1 结论

**不动 `library.mjs` 的下载核心。** 已有的能力直接满足统一需求：

| 能力 | 位置 | 说明 |
|---|---|---|
| 断点续传 | `library.mjs:421` `fromOne()` + `:185-186` `.part-download` / `.part.json` | 进程重启可续 |
| 分片并发 | `library.mjs:138` `laneSize()` + `:131` `laneCount()`（默认 4 条） | Range + pwrite + Content-Range 回执校验 |
| 心跳超时 | `library.mjs:129` `idleMs()`（默认 60s 无新字节判死） | **不是**总时长超时 |
| 体积预算 | `library.mjs:170` `downloadBudget()` + `:155` `TARGET_RATE`（1 MiB/s）+ `:157` `BASE_BUDGET_MS`（30s）+ `:159` `LARGE_FILE_BYTES`（64 MiB） | ≥64 MiB 不设总时长上限 |
| 残片过期清理 | `library.mjs:178` `STALE_PART_MS`（24h） | 半成品过期回收 |
| 校验 | `library.mjs:396` `matches()` + `:406` `settle()` | 字节数先判、sha256 后算；不符则丢弃半成品 |
| 多源回落 | `library.mjs:521` `downloadTo()` | 逐源尝试 |
| 可取消 | `library.mjs:671` `cancelLibraryFetch()` | 取消后半成品留着 |
| 许可文件 | `library.mjs:575` `licence()` | 取不到许可**不**判权重失败 |

### 4.2 统一层要做的**唯一**下载改动

新增一个薄入口，把「capability + artifact」翻译成 `downloadTo()` 的调用：

```js
// 伪代码（新增，不改 library.mjs）
async function downloadArtifact(cap, art) {
  const urls = resolveSources(cap, art);          // §3 的取源器
  if (!urls.length) throw new Error('no source to download ' + art.id);
  const at = inside(libraryCache(), art.rel);
  await mkdir(dirname(at), { recursive: true });
  await downloadTo(at, urls, { bytes: art.bytes, sha256: art.sha256 }, { signal });
  return at;
}
```

**风险最低的边界**：`downloadTo` / `fromOne` / `settle` / `matches` **一行不改**。

---

## 5. 统一状态机

### 5.1 目标状态集（对齐 O4）

```
idle → checking → ready
                 ↘ missing → downloading → ready
                              ↘ failed → downloading（重试）
```

| 状态 | 含义 | 判定来源 |
|---|---|---|
| `idle` | 还没查过 | 首次进入 |
| `checking` | 正在核对文件/引擎 | 扫描中 |
| `ready` | 可用 | 必需件全部就位且校验通过 |
| `missing` | 缺件 | 必需件不在本机 |
| `downloading` | 在下 | 有活动下载 |
| `failed` | 下过但失败 | 上次下载失败且未重试 |

### 5.2 与现有三套的收敛

| 现有 | 现值 | 收敛后 |
|---|---|---|
| `modelState()`（`src\local-models.mjs:95`） | `ready` / `fetching` / `off` | `ready` / `downloading` / `missing` / `failed`（`off` 拆成 `missing`+`failed`，新增「用户停用」单独标记） |
| `semanticState()`（`studio\server\sfx-semantic.mjs:73`） | `absent` / `downloading` / `failed` / `ready` | **直接采用**（已是最接近目标的一套） |
| `externalModels()`（`src\local-weights.mjs:170`） | 无 | `missing`（且 `sourceType: 'user'`）或 `ready` |

### 5.3 关键改造点：**状态必须持久化**

今天 `modelState()` 的三态靠标记文件持久化（`src\local-models.mjs:44-50`），
而 `semanticState()` 靠**进程内内存**（`library.mjs:102-103` 的 `fetchFailures` Map）。

统一后**以标记文件为准**，内存只作为加速缓存：
- `<capabilityId>.state.json` —— `{ state, at, pid, error }`，与今天 `<id>.json` 同构（`:46`）。
- `<capabilityId>.<digest>.ok` —— 校验通过标记，与今天 `:48` 同构。
- **新增**：`<capabilityId>.failed.json` —— 失败原因与时间，替代今天只记 `failed` 时间戳（`:87`）的做法，让 UI 能说清「为什么失败」。

**这一条是 O3 与 O4 的公共地基**：O4 的「失败原因与可读建议」没有它就无从谈起。

---

## 6. 三态 UI 契约

用户只关心三件事：**没装 / 在下 / 失败**。其余（校验中、引擎缺失、用户自带）都归入这三态的说明文案。

| UI 态 | 触发条件 | 主文案 | 副文案 | 主操作 |
|---|---|---|---|---|
| 未装 | `missing` | 「未安装」 | 「约 114 MB · MIT」 | 安装 |
| 下载中 | `downloading` | 「正在下载 42%」 | 「已下载 48 MB / 114 MB」 | 取消 |
| 失败 | `failed` | 「上次下载没成功」 | **失败原因 + 可读建议** | 重试 |
| 已就绪 | `ready` | 「已就绪」 | 「版本 · 引擎来源 · 大小」 | 修复 |

「失败原因 + 可读建议」由服务端给**结构化 code**，前端用词包翻译（**不新建词包**，在现有 5 个词包中同步补齐，见 §10.6）。

---

## 7. 接口草案

### 7.1 服务端函数签名（新增 `packages\openfilm\src\model-registry.mjs`）

```js
/** 读清单并建索引；清单缺失/损坏返回空 registry 而不是抛错。 */
export function loadRegistry(): Registry

/** 按能力 id 取一条。 */
export function capabilityById(id: string): Capability | null

/** 按用途取一组（cutout / tts / semantic…）。 */
export function capabilitiesByKind(kind: string): Capability[]

/** 解析候选源：产出有序 URL + pendingSources + userHints。 */
export function resolveSources(cap: Capability, art: Artifact): {
  urls: string[]; pendingSources: { placeholder: string; note?: string }[]; userHints: { root: string; hint: string }[];
}

/** 单件状态（复用 library.mjs:641 的四态）。 */
export function artifactState(cap: Capability, art: Artifact): FileState

/** 能力总状态：聚合 runtime + artifacts。 */
export function capabilityState(cap: Capability): CapabilityState

/** 引擎来源（O4 要显示的「引擎来源」）：bundled / enginePath / userProvided */
export function capabilityEngine(cap: Capability): { kind: 'bundled'|'engine'|'user'; name: string; version: string|null; path: string|null }

/** 一键安装：逐件下载 + 校验；返回聚合后的状态。 */
export function installCapability(id: string, opts?: { signal?: AbortSignal }): Promise<CapabilityState>

/** 取消正在下的。 */
export function cancelCapability(id: string): boolean

/** 修复：重下失败件 / 重校校验，保留已就绪的件。 */
export function repairCapability(id: string, opts?: { signal?: AbortSignal }): Promise<CapabilityState>

/** 只校验不下载：重算 sha256，逐件给结论。 */
export function verifyCapability(id: string): Promise<{ ok: boolean; checked: { id: string; ok: boolean; reason?: string }[] }>
```

### 7.2 HTTP 路由（新增 `packages\openfilm\studio\server\capabilities.mjs`）

对齐现有路由风格（参考 `studio\server\local-models.mjs:8-16` 的表头注释）：

```
GET    /api/capabilities                    全部能力及其状态
GET    /api/capabilities/<id>               单个能力的详情（含逐件状态）
POST   /api/capabilities/<id>/install       开始安装（异步，返回初始状态）
POST   /api/capabilities/<id>/cancel        取消正在下的
POST   /api/capabilities/<id>/repair        修复（重下失败件 + 重校）
POST   /api/capabilities/<id>/verify        只校验
```

**响应形状（草案）**：

```jsonc
// GET /api/capabilities
{
  "capabilities": [
    {
      "id": "cutout.birefnet-lite",
      "kind": "cutout",
      "title": "BiRefNet Lite",
      "state": "missing",              // idle|checking|ready|missing|downloading|failed
      "sourceType": "ondemand",        // bundled|ondemand|user
      "bytes": { "total": 119537000, "have": 0 },
      "engine": { "kind": "bundled", "name": "onnxruntime", "version": "1.x", "path": null },
      "license": { "spdx": "MIT", "commercialUse": "allow" },
      "version": null,
      "artifacts": [
        { "id": "birefnet-lite.onnx", "state": "absent", "bytes": 0, "total": 119537000, "error": null }
      ],
      "problem": {
        "code": "downloadFailed",      // 稳定码，前端据此取词包文案
        "detail": "…",                 // 服务端原始原因（中文一句话 + 英文原文）
        "hint": "…"                    // 可读建议（中文）
      }
    }
  ]
}
```

**状态轮询**：沿用今天 `studio\ui\src\lib\local-models.ts:52-56` 的做法 —— **只在有 `downloading` 状态时**每秒轮询一次，其余时间不轮询。
新接口沿用同一节奏，不引入新的轮询机制。

### 7.3 与现有接口的关系

| 现有 | 处置 |
|---|---|
| `GET /api/local-models`（`studio\server\local-models.mjs:626` `localModelsRoute`） | **保留**，内部改为读 registry；字段名与形状**不变**（前端不受影响） |
| `POST /api/local-models/<id>/install` | **保留**，内部转发到 `installCapability()` |
| `GET /api/sfx-library/semantic` | **保留**，状态口径改为统一状态机输出 |
| `POST /api/sfx-library/semantic/cancel` | **保留** |
| `GET /api/local-models/voices` | **保留**（语音引擎是 `user` 型来源，不进下载流） |

**原则：先加后删。** 新接口是聚合视图，旧接口是模型维度视图，二者并存直到前端切换完成。

---

## 8. 迁移计划（分步，每步可独立验证与回滚）

> **全程不改业务行为**：每一步结束时代码行为应与之前等价，只是实现位置变了。

### 第 0 步 · 建立基线与护栏（不改业务代码）

- 建立 `packages\openfilm\library\model-registry.json`（**新 schema 的空壳**，`capabilities: []`），并加一个只读校验脚本。
- 加**双读对比器**：同一台机器上，同时用旧逻辑和 registry 逻辑计算状态，输出差异。
- **验收**：旧逻辑输出的每个模型，在 registry 中都能找到一条对应记录；差异为 0。

### 第 1 步 · 清单转换（纯数据）

- 写一个**一次性转换脚本**（放 `apps\desktop\scripts\`，不进包），把三份旧清单转成 `model-registry.json`。
- 脚本内置**断言**：
  - 转换前后模型**总数一致**（3 + 1 + 7 = 11 条 capability，D 类的引擎与用户自带权重另计）；
  - 每个旧 `bytes` / `sha256` **逐字段相等**；
  - `weights-manifest.json` 的 `licenseFiles[]` / `minVramMiB` / `commercialUse` **一个不丢**；
  - 旧清单里**没有的字段**在转换后**不得凭空出现**（例如 `kind` 只能从 `ABOUT` 表补，不能猜）。
- **验收**：转换产物与三份旧清单做**字段级 diff**，允许的差异只有「结构归位」。

### 第 2 步 · 取源器上线（旁挂，不接管）

- 实现 `resolveSources()`，**先只用于「打印候选源」**，不改任何下载调用点。
- 加一个诊断接口/脚本：列出每个 artifact 的候选 URL 列表、pending 源、user 提示。
- **验收**：A 类（内置模型）的候选源与今天 `libraryHosts()` 展开结果**完全一致**；
  C 类（权重）的候选源与今天 `weights-manifest.json` 的 `sources[]` **顺序一致**。

### 第 3 步 · 统一状态机落地（持久化优先）

- 引入 `<capabilityId>.state.json` / `.failed.json` 标记文件（§5.3）。
- `modelState()`（`src\local-models.mjs:95`）改为**读标记文件**得出四态。
- `semanticState()`（`studio\server\sfx-semantic.mjs:73`）改为读同一套标记，**内存 Map 只做缓存**。
- **验收**：杀进程再启动，「下载中」状态仍能正确恢复为「下载中」（或按 `.part` 实际大小转为「未装·可续」）。

### 第 4 步 · 新接口上线（不切前端）

- 实现 `GET /api/capabilities` 与 `POST /api/capabilities/<id>/{install,cancel,repair,verify}`。
- 安装动作**内部仍然调旧路径**（`fetchModel` / `fetchLibrary` / `fetchWeight`），只是入口换成了 registry。
- **验收**：新旧两个接口对同一能力返回的**状态、字节数、失败原因一致**。

### 第 5 步 · 切换下载入口

- `fetchModel()`（`src\local-models.mjs:169`）、`fetchWeight()`（`library.mjs:596`）、
  `sfx-semantic.mjs:42` `modelFiles()` 改为走 `downloadArtifact()`。
- **护栏**：保留环境变量开关 `OPENFILM_SOURCE_LEGACY=1` 走旧路径；出现异常立刻回退。
- **验收**：实测下载三种模型 —— 抠图（114MB，≥64MiB 走不限时路径）、语义模型（139MB，多文件）、权重（单文件多源），
  全部**断点续传可用、sha256 校验通过、取消后能续**。

### 第 6 步 · 前端切换

- O4 的自检页改读 `GET /api/capabilities`；`LocalModels.tsx` 保持原样（仍读 `/api/local-models`）。
- 验收：两处显示的同一模型状态**不打架**（由第 4 步的一致性保证）。

### 第 7 步 · 下线旧逻辑

- 删除三份旧清单、旧的 `modelState`/`semanticState` 分支代码，保留 `library.mjs` 的下载核心。
- **验收**：`grep` 确认无残留引用；全量测试通过。

---

## 9. 风险点与回滚策略

| # | 风险 | 影响 | 概率 | 回滚 |
|---|---|---|---|---|
| **R1** | 下载器被「统一」时改坏 | 下载全面回归 | 中 | 第 5 步有 `OPENFILM_SOURCE_LEGACY=1` 开关；下载核心 `downloadTo/fromOne/settle/matches` **一行不改** |
| **R2** | 状态从内存迁到文件，语义漂移 | UI 显示错状态 | 中 | 第 3 步双读对比器持续跑；差异非 0 即阻断 |
| **R3** | 转换脚本丢字段（尤其 `licenseFiles` / `minVramMiB` / `commercialUse`） | 合规信息丢失 | 中 | 第 1 步断言；原始三份清单**不删**，直到第 7 步 |
| **R4** | 大文件下载变慢或超时 | 首次使用体验差 | 低 | 已有 `downloadBudget()`（`library.mjs:170`）体积预算；`OPENFILM_LIBRARY_RATE` / `_IDLE_MS` / `_LANES` 可调 |
| **R5** | 用户自带权重被误删 | 丢用户 7GB 数据 | 低 | `removeModel()`（`src\local-models.mjs:119-126`）对 `external` **已有保护**，迁移时**不得放宽** |
| **R6** | 新文案需 5 个词包同步，漏一个 | 某语言显示键名原文 | 中 | §10.6 的同步检查；`locale-only` 门禁只查中文，**需另加词包键一致性检查**（见 §11） |
| **R7** | 统一层成为单点，牵一发动全身 | 大范围回归 | 中 | 新旧接口并存期（第 4~6 步），旧路径**不删** |
| **R8** | `pending` 源（`https://<自有源>`）被当成真实源去试 | 下载白等一轮 | 低 | `resolveSources()` 显式跳过 `pending`；`library.mjs:522` 的正则过滤**保留双保险** |

### 回滚总策略

- **每一步独立提交**，不合并成一个大提交（仓库已有 git 基线 `4d8ad9e`）。
- 每一步的回滚 = `git revert` 该步的一个提交。
- **第 7 步之前，三份旧清单与旧代码路径都还在**，任何时候可整体退回今天的形态。

---

## 10. 落地约束（必须遵守的既有规则）

### 10.1 不动的产物

- `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`
  （SHA256 `EF99E4A3…EDC14D`，313,600,554 B）—— **本方案不涉及、不覆盖**。
- `~\.hhai-studio` / `~\.openfilm` —— 只读，不动。

### 10.2 文档与编码

- 新增/修改的 `.md`：**UTF-8 无 BOM + 纯 LF**。
- 改既有文档前先备份到 `D:\HHAiStudio\.backups\20261118-x09\`。

### 10.3 i18n

- 新文案**走词包**，不在代码里写中英文字符串。
- **不新建英文以外的新词包**。
- zh-CN 必须在**现有 5 个词包**（`studio\ui\src\i18n\en.ts` / `es.ts` / `ja.ts` / `ko.ts` / `zh-CN.ts`）中**同步补齐**。
- 源码十语言词包**一律不删**。
- 新增键的落点建议：`settings.local.capabilities.*`（与现有 `settings.local.*` 块并列，见 `zh-CN.ts:2784`）。

### 10.4 口径约束

- **不改口径③内部标识符**（如 `grp_f95476b43e7c` 这类内部 ID）。

### 10.5 已落地、不得重复设计

以下能力**已在 `library.mjs` 落地**，本方案**只复用不重写**：

- 按体积预算的下载时限（`library.mjs:170`）
- 心跳超时（`:129`）
- 可取消（`:671`）
- 断点续传（`:185-186` `:421`）
- 残片清理（`:178`）

以及 `sfx-semantic.mjs` 已落地的：
- 四态语义（`:73`）
- 取消（`:102`）
- `GET /api/sfx-library/semantic` 与 `POST /api/sfx-library/semantic/cancel` 两个接口。

### 10.6 词包同步检查（本方案新增的验收项）

现有 `qa\locale\verify-locale-only.ps1`（328 行）**只查产物里的中文-only**，**不查 5 个词包之间的键一致性**。
统一后新增词条有 4~6 个能力 × 约 10 个状态/文案键 × 5 种语言，
**手抄极易漏**。建议新增一个**纯只读**的键一致性检查（放 `qa\i18n\`），本轮**只出方案、不实现**。

---

## 11. 未定项与本轮不做的事

| # | 未定项 | 影响 | 本轮处置 |
|---|---|---|---|
| **U1** | **自有源域名未给**（`weights-manifest.json` 的 `sourcePlaceholder` = `https://<自有源>`） | 权重类来源只能是镜像 | schema 用 `pending` 型源显式表达；**不猜域名** |
| **U2** | **audiocpp 引擎（约 1.9GB）随包还是按需** | D 类能力的 `sourceType` | schema 支持 `bundled` / `ondemand` / `user` 三档；**本轮不定档**，等 O7 的体积账 |
| **U3** | **解压目标 `unpack` 的实际格式** | 是否需要解压器 | schema 预留字段；`unpack != null` 的实现**留 TODO** |
| **U4** | **TTS/克隆权重许可逐个确认** | `ABOUT` 表 7 项 license 仍是「待确认」（`studio\server\local-models.mjs:72-79`） | 统一层**如实透传**「待确认」，**不美化**；确认动作属业务方 |
| **U5** | **5 词包键一致性门禁** | 长期防漏 | 方案已写（§10.6），**本轮不实现** |
| **U6** | **macOS 侧未验证** | 统一层跨平台 | 本方案只针对本轮 Windows 发版路径；macOS 另算 |

---

## 12. 验收口径（O3 完成的判定）

| # | 判定项 | 怎么验 | 期望 |
|---|---|---|---|
| A1 | 清单统一 | `model-registry.json` 存在且覆盖全部 11 条 capability | 转换脚本断言全过 |
| A2 | 取源统一 | §3.3 对照表逐行核 | 旧行为**等价**，无新增/丢失源 |
| A3 | 下载器未被改写 | `git diff` 确认 `downloadTo/fromOne/settle/matches` **零改动** | 零改动 |
| A4 | 状态统一 | 三类能力（内置/语义/权重）状态集合一致 | 均为 `idle/checking/ready/missing/downloading/failed` |
| A5 | 状态持久化 | 杀进程重启，下载中状态可恢复 | 可恢复 |
| A6 | 三态 UI | 抠图/语义/权重各走一遍「未装→下载中→失败→重试→就绪」 | 五态文案正确，失败**有原因和建议** |
| A7 | 断点续传 | 下载中途杀进程，重启后续传 | 字节数不倒退，sha256 通过 |
| A8 | 取消可续 | 下载中点取消，再点安装 | 从断点继续，不从零 |
| A9 | 用户自带不被删 | 对 `external` 权重点卸载 | **不删文件**（保持 `src\local-models.mjs:122-126` 行为） |
| A10 | 旧接口不回归 | `GET /api/local-models` / 语义接口输出不变 | 字段与形状不变 |
| A11 | 词包齐 | 5 个词包新键齐全 | 一致性检查通过 |

---

## 13. 附：今天「四类来源」的能力速查（供迁移时对照）

| 能力 | 内置模型 A | 语义模型 B | 权重 C | 引擎/自带 D |
|---|---|---|---|---|
| 清单 | `library\local-models.json` | `library\models.json` | `studio\server\weights-manifest.json` | 无 |
| 下载 | ✅ 子进程 | ✅ 同进程 | ✅ 同进程 | ❌ 本机找 |
| 断点续传 | ✅ | ✅ | ✅ | — |
| 多源 | ❌ | ❌ | ✅ | — |
| 许可文件 | ❌ | ❌ | ✅ | — |
| 进度 | ✅ `.part` 大小 | ✅ | ❌ | — |
| 取消 | ❌ | ✅ | ❌ | — |
| 失败原因 | ⚠️ 只有时间戳 | ✅ | ❌ | ⚠️ code |
| 状态持久化 | ✅ | ❌ 内存 | ❌ | — |

**这张表就是 O3 的全部工作量所在**：把 A/B/C/D 的能力对齐到最右列的交集，其余交给已有的 `library.mjs`。
