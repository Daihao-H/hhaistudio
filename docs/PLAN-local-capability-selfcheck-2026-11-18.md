# O4 · 本机能力自检页方案

- 日期：2026-11-18
- 状态：方案稿（**不含业务代码改动，不触发正式构建**）
- 依据：`docs\REVIEW-2026-11-18.md:215` 的 O4 建议行
- 目标入口：**设置 → 本机能力**
- 依赖：O3（`docs\PLAN-model-source-abstraction-2026-11-18.md`）提供统一清单与统一状态机

---

## 0. 一句话

把「点了没反应」这类工单，变成**一页自检、一键修复**：六项能力各占一行，
说清**引擎从哪来、模型/权重在不在、多大、什么版本、缺了怎么办**。

**核心判断：不重写现有的模型管理页。**
`LocalModels.tsx` 已经是「按模型维度」的管理页（安装 / 启停 / 卸载 / 进度 / 失败态齐全）。
O4 要加的是**按能力维度**的**聚合视图** —— 同一能力的「引擎 + 权重 + 运行时」揉成一行，
给出**一个**结论和**一个**修复动作。两者并存，不是替换。

---

## 1. 事实基线：今天用户看到什么、看不到什么

### 1.1 设置页结构（实测）

`packages\openfilm\studio\ui\src\components\settings\SettingsModal.tsx`：

- `:28` —— `export type SettingsSection = 'general' | 'agents' | 'models' | 'developer' | 'shortcuts' | 'advanced';`
- `:176` —— 标题取 `t('settings.sections.' + showing)`
- `:177-182` —— 各 section 的渲染分支

**「本机能力」应作为一个新的 section**（如 `'capability'`），而不是塞进 `models` 里的一个卡片。
理由：自检页是**诊断页**，不是配置页；`ModelsSection` 的语义是「选服务」。

### 1.2 今天已有的三块「局部真相」

| 界面 | 文件 | 显示 | 缺什么 |
|---|---|---|---|
| 设置 → 服务 → 本地服务 | `components\settings\LocalModels.tsx:61` `LocalModelsDialog` | 按 `kind` 分组（`:128`）逐模型一行；状态 `Status`（`:43-58`）；详情页 `ModelPage`（`:161`） | **按模型列**，用户问「抠图能用吗」要自己脑内归并；**没有引擎来源**；**没有一行一个结论** |
| 语义检索 | `studio\server\sfx-semantic.mjs:73` `semanticState()` | 四态最完整（`absent/downloading/failed/ready`） | 只在语义库面板里，**不在设置页** |
| 语音引擎 | `studio\ui\src\lib\local-models.ts:194` `useVoiceEngines()` | 只有 `available` 布尔 + `code`（`weights-missing`/`engine-missing`/`runtime-missing`） | **没有下载状态、没有进度、没有失败原因** |

### 1.3 六项能力今天各自「是什么、从哪来、多大」

以下体积为**实测**（逐文件 `bytes` 求和）：

| 能力 | kind | 引擎来源 | 模型/权重 | 实测体积 | 清单 |
|---|---|---|---|---|---|
| **抠图** | `cutout` | onnxruntime-web（**随包**） | `birefnet-lite` | **113.4 MB**（4 文件） | `library\local-models.json` |
| **音乐** | `music` | audiocpp（**本机引擎**） | `ace-step-1.5-turbo` | **6,185,468,096 B ≈ 6.19 GB** | `studio\server\weights-manifest.json` |
| **音效** | `sfx` | audiocpp（**本机引擎**） | `stable-audio-3-small-sfx` | **1,683,576,512 B ≈ 1.68 GB** | 同上 |
| **TTS** | `tts` | audiocpp + 语音引擎（**本机**） | `moss_tts_nano` / `index_tts2` / `qwen3_tts` / `voxtral_tts` / `kugelaudio` / `inflect_v2` | 193 MB / 3.63 GB / 1.99 GB / … | 同上 + `src\local-engines.mjs:47` `MODELS` |
| **克隆音色** | `clon` | audiocpp + 语音引擎（**本机**） | `cosyvoice3` / `fish_audio` | `cosyvoice3` 2,257,658,336 B ≈ 2.26 GB | 同上 |
| **语义检索** | `semantic` | onnxruntime-web（**随包**） | `multilingual-e5-small` | **138.8 MB**（5 文件） | `library\models.json` |

> **注意体积口径**：`local-models.json` 与 `models.json` 里**三个能力共用同一批 onnxruntime 运行时文件**
> （`models/onnxruntime-web-1.31.1/ort.wasm.min.mjs` 53,725 B + `ort-wasm-simd-threaded.mjs` 24,738 B +
> `ort-wasm-simd-threaded.wasm` 14,848,852 B ≈ **14.9 MB**）。
> 自检页显示「已占体积」时**必须去重**，否则四个能力各算一遍 14.9 MB，虚增 45 MB。

### 1.4 引擎来源怎么判定（实测三处）

| 判定 | 代码 | 事实 |
|---|---|---|
| 引擎在不在 | `src\local-weights.mjs:121` `engine()` | 扫 `engineCandidates()`（`:107`），找到 `audiocpp_cli.exe`（`:23`） |
| 引擎是 CUDA 还是 Vulkan | `src\local-weights.mjs:124` | 目录里有 `ggml-cuda.dll` / `libggml-cuda.so` / `ggml-cuda.so`（`:25`）即为 CUDA |
| 引擎路径优先级 | `src\local-weights.mjs:33` `DEFAULT_ENGINES` | `F:\HHAiAudio\deps\audio.cpp\cuda12.4` → `F:\HHAiAudio\deps\audio.cpp`（CUDA 优先）；`HHAI_AUDIOCPP_DIR`（`:21`）可覆盖 |
| 权重在不在 | `src\local-weights.mjs:134` `weightFor()` / `:148` `familyWeights()` | 扫 `weightRoots()`（`:95`）：`HHAI_SFX_WEIGHTS`（`:19`）→ prefs → `DEFAULT_ROOTS`（`:30`）→ 模型根目录 `F:\HHMXK`（`:32`） |

**⚠️ 已知坑（本机实测）**：`F:\HHAiAudio\deps\audio.cpp\` **根目录**那份 `audiocpp_cli.exe` 是 **Vulkan 构建**，
实跑 9.4 秒内崩在 `0xC0000409`；**必须用 `cuda12.4` 子目录那份**。
自检页的「引擎来源」显示必须**把实际路径与后端一并显示**，否则用户看到「引擎在」却跑不起来。

### 1.5 语音引擎的能力判定（实测）

`src\local-engines.mjs`：

- `:47` `MODELS` —— 语音引擎清单
- `:60` `KINDS = ['tts','clon']`
- `:145` `voiceModels(kind)` —— 服务端用
- `:158` `pickModel(kind, wanted)` —— 按 kind 选引擎
- `:250` `loaderCan(family, kind)` —— **某个 family 的权重能不能跑这个 kind**
- `:390` `speak(o)` / `:427` `cloneVoice(o)`

语音引擎的「能用」是**引擎 + 权重 + loader** 三者同时成立，不是单一文件存在。

---

## 2. 页面设计

### 2.1 入口与布局

```
设置
├── 通用
├── 智能体
├── 模型          ← 现有：选服务 / 连服务
├── 本机能力  ★新增 ← 自检页
├── 快捷键
├── 高级
└── 开发者
```

- 入口：`SettingsModal.tsx:28` 的 `SettingsSection` 联合类型加 `'capability'`；
  `:177-182` 的渲染分支加一行；标题词条走 `settings.sections.capability`。
- 页面组件：新建 `components\settings\CapabilitySelfCheck.tsx`。

### 2.2 一行一项的骨架

```
┌──────────────────────────────────────────────────────────────────────┐
│ 本机能力                                                              │
│ 这台电脑上能做哪些事，缺什么一目了然。点「修复」按提示补齐即可。      │
│                                        [全部检查]  [复制诊断报告]      │
├──────────────────────────────────────────────────────────────────────┤
│ ✂ 抠图                                    引擎 随包 onnxruntime-web   │
│   BiRefNet Lite · 113.4 MB · MIT            ● 已就绪                 │
│   位置：资料库缓存 models/birefnet-lite/     [查看详情]                │
├──────────────────────────────────────────────────────────────────────┤
│ ♪ 音乐                                    引擎 本机 audiocpp (CUDA)   │
│   ACE-Step 1.5 Turbo · 6.19 GB              ○ 未安装                  │
│   缺：权重文件（约 6.19 GB）                 [安装]                    │
├──────────────────────────────────────────────────────────────────────┤
│ 🔊 音效                                    引擎 本机 audiocpp (CUDA)   │
│   Stable Audio 3 Small · 1.68 GB            ✗ 缺少引擎                │
│   原因：没找到 audiocpp_cli.exe               [定位引擎]                │
├──────────────────────────────────────────────────────────────────────┤
│ 🎙 文字转语音（TTS）                        引擎 本机 audiocpp (CUDA)   │
│   MOSS-TTS-Nano · 193 MB · 许可待确认        ◐ 下载中 42%              │
│   已下载 81 MB / 193 MB                     [取消]                    │
├──────────────────────────────────────────────────────────────────────┤
│ 👥 音色复刻                                引擎 本机 audiocpp (CUDA)   │
│   CosyVoice3 · 2.26 GB · 许可待确认          ● 已就绪                  │
│   位置：F:\HHAiAudio\HHSFXMX\…              [管理权重目录]            │
├──────────────────────────────────────────────────────────────────────┤
│ 🔎 语义检索                                引擎 随包 onnxruntime-web   │
│   multilingual-e5-small · 138.8 MB          ✗ 上次下载没成功          │
│   原因：连接被重置（错误码 10054）            [重试]                    │
└──────────────────────────────────────────────────────────────────────┘
```

### 2.3 每行必须回答的 6 个问题

| # | 问题 | 数据来源 | 展示形态 |
|---|---|---|---|
| 1 | **能不能用** | 统一状态机（O3 §5） | 状态点 + 一句话结论 |
| 2 | **引擎从哪来** | `local-weights.mjs:121` `engine()`；`local-engines.mjs:145` `voiceModels()` | 「随包」/「本机 <名字> (<CUDA\|Vulkan>)」 |
| 3 | **模型/权重在不在** | `modelReady()` / `weightFor()` / `familyWeights()` | 状态点 + 「在 <路径>」 |
| 4 | **版本与大小** | 清单 `bytes`；引擎版本从 `engine.exe` 的文件版本或清单声明 | 「113.4 MB」「onnxruntime-web 1.31.1」 |
| 5 | **失败原因** | 统一状态机持久化的 `problem.code` + `problem.detail` | 一行中文原因 |
| 6 | **怎么办** | `problem.hint` | 一个主按钮（安装 / 修复 / 重试 / 定位引擎） |

### 2.4 六项能力的具体判定规则

| 能力 | 「就绪」的判定 | 「缺什么」的判定 | 修复动作 |
|---|---|---|---|
| **抠图** | `birefnet-lite` 4 个文件全部在且 sha256 过 | 缺任一文件 → `missing`；下过失败 → `failed` | `install` / `repair` |
| **音乐** | audiocpp 引擎在 **且** `ace_step` family 权重在 | 引擎缺 → `engineMissing`；权重缺 → `missing` | 引擎缺→「定位引擎」；权重缺→`install` |
| **音效** | 同上，family `stable_audio` | 同上 | 同上 |
| **TTS** | **任一**可用引擎：`voiceModels('tts')` 里有 `available === true` 的 | 全不可用 → 看 `code`：`weights-missing` / `engine-missing` / `runtime-missing` | `weights-missing`→`install`；其余→「定位引擎/运行库」 |
| **克隆音色** | 同上，kind `clon` | 同上 | 同上 |
| **语义检索** | e5 的 5 个文件全部 `libraryFileState() === 'ready'` | 任一 `absent`→`missing`；任一 `failed`→`failed`（带该文件的错误） | `install` / `repair` |

**TTS/克隆音色的多选语义**：一行只能给**一个**结论。规则：
> 有可用引擎 → 就绪（并显示用的是哪个引擎）；
> 无可用引擎但**有**权重 → 「权重在，但没找到能跑的引擎」；
> 两者皆无 → 「缺引擎 + 缺权重」，主按钮是权重安装（引擎需人工放置）。

### 2.5 引擎来源的三档显示

| 档 | 判定 | 显示 |
|---|---|---|
| `bundled` | 随包（onnxruntime-web 的 wasm 三件套） | 「随包 · onnxruntime-web 1.31.1」 |
| `engine` | 本机找到 audiocpp_cli.exe | 「本机 · audiocpp（CUDA）」+ 路径 tooltip |
| `user` | 权重在用户目录/模型根目录 | 「用户自带 · <路径>」 |

### 2.6 「复制诊断报告」

一键把六项能力的完整状态复制成纯文本，供用户发给支持人员。**内容全部来自服务端已给的字段**，
前端不做任何推断，避免报告与实际状态不一致。

```
HHAIStudio 本机能力自检
生成时间：2026-11-18 14:03:22
引擎：F:\HHAiAudio\deps\audio.cpp\cuda12.4\audiocpp_cli.exe（CUDA）
抠图：已就绪 — birefnet-lite 113.4 MB
音乐：未安装 — 缺权重 ace_step（约 6.19 GB）
音效：缺少引擎 — 没找到 audiocpp_cli.exe
文字转语音：下载中 42% — MOSS-TTS-Nano 193 MB，已下载 81 MB
音色复刻：已就绪 — cosyvoice3 2.26 GB，位于 F:\HHAiAudio\HHSFXMX\...
语义检索：下载失败 — 0004：连接被重置（10054）
```

---

## 3. 接口草案

### 3.1 路由

新增 `packages\openfilm\studio\server\capabilities.mjs`（O3 已定义同名文件，此处补路由细节）：

```
GET    /api/capabilities                    全部能力及其状态（自检页主数据）
GET    /api/capabilities/<id>               单个能力详情（含逐件状态与引擎信息）
POST   /api/capabilities/<id>/install       安装/下载（异步，立即返回）
POST   /api/capabilities/<id>/repair        修复：重下失败件 + 重校已就绪件
POST   /api/capabilities/<id>/verify        只校验，不下载
POST   /api/capabilities/<id>/cancel        取消正在下的
```

**与现有接口的关系**：

| 现有 | 处置 |
|---|---|
| `GET /api/local-models`（`studio\server\local-models.mjs:626` `localModelsRoute`） | **保留**，字段形状不变 |
| `POST /api/local-models/<id>/install` | **保留**，内部转发 |
| `GET /api/local-models/voices`（`:636`） | **保留**，自检页的 TTS/克隆行由它供给 |
| `GET /api/sfx-library/semantic`（`sfx-library.mjs:1493`） | **保留**，语义行由它供给（或由新接口统一给） |
| `POST /api/sfx-library/semantic/cancel`（`sfx-library.mjs:1494-1496`） | **保留** |

### 3.2 `GET /api/capabilities` 响应

```jsonc
{
  "checkedAt": "2026-11-18T14:03:22.000Z",
  "engine": {
    "kind": "engine",                       // bundled | engine | user
    "name": "audiocpp",
    "backend": "cuda",                      // cuda | vulkan | null
    "version": "…",
    "path": "F:\\HHAiAudio\\deps\\audio.cpp\\cuda12.4\\audiocpp_cli.exe",
    "candidates": [ "…", "…" ]              // 扫过但没命中的，便于诊断
  },
  "capabilities": [
    {
      "id": "cutout.birefnet-lite",
      "kind": "cutout",
      "title": "抠图",
      "state": "ready",                     // idle|checking|ready|missing|downloading|failed
      "summary": "BiRefNet Lite · 113.4 MB · MIT",
      "sourceType": "ondemand",             // bundled | ondemand | user
      "engine": { "kind": "bundled", "name": "onnxruntime-web", "version": "1.31.1", "path": null },
      "model": {
        "id": "birefnet-lite",
        "bytes": 113379264,
        "have": 113379264,
        "version": null,
        "at": "…\\library\\models\\birefnet-lite\\model.onnx",
        "license": { "spdx": "MIT", "commercialUse": "allow" }
      },
      "artifacts": [
        { "id": "birefnet-lite.onnx", "state": "ready", "bytes": 98451949, "total": 98451949, "error": null }
      ],
      "problem": null                        // 或 { "code", "detail", "hint" }
    }
  ]
}
```

### 3.3 `problem` 的 code 集合（稳定码，前端据此取词包）

| code | 含义 | 主按钮 |
|---|---|---|
| `notInstalled` | 从没下过 | 安装 |
| `downloadFailed` | 下过，失败 | 重试 |
| `verifyFailed` | 文件在但 sha256 不符 | 修复 |
| `engineMissing` | 没找到引擎可执行文件 | 定位引擎 |
| `runtimeMissing` | 引擎在，缺运行库（如 ggml-cuda.dll） | 定位引擎 |
| `weightsMissing` | 引擎在，权重不在 | 安装权重 |
| `userModelMissing` | 用户自带来源，但本机没放 | 打开模型目录 |
| `sourcePending` | 自有源未配置（`https://<自有源>`） | 不可用，说明原因 |

**`detail`（服务端原话）与 `hint`（可读建议）分离**：
`detail` 保留原始错误（含数字错误码，如 10054），`hint` 是给普通用户的一句话。
前端**只显示 `hint` + 可选的折叠 `detail`**，不把原始异常直接怼到用户脸上。

### 3.4 轮询策略

沿用今天 `studio\ui\src\lib\local-models.ts:52-56` 的做法：**只有存在 `downloading` 状态时才每秒轮询**，否则不轮询。
自检页额外加一条：**首次进入时轮询一次**，拿到初始状态。

---

## 4. 前端落点

### 4.1 文件级改动清单

| 文件 | 动作 | 说明 |
|---|---|---|
| `components\settings\SettingsModal.tsx` | **改** | `:28` 联合类型加 `'capability'`；`:177-182` 加渲染分支；section 列表加一项 |
| `components\settings\CapabilitySelfCheck.tsx` | **新增** | 自检页主体：六行 + 顶栏两个动作 |
| `lib\capabilities.ts` | **新增** | 类型 + `useCapabilities()` hook（仿 `lib\local-models.ts:47` `useLocalModels()` 的轮询写法） |
| `i18n\en.ts` / `es.ts` / `ja.ts` / `ko.ts` / `zh-CN.ts` | **改** | 新增词条（见 §6） |
| `components\settings\LocalModels.tsx` | **不改** | 现有模型管理页原样保留 |
| `components\settings\ModelFolderSection.tsx` | **不改** | 权重目录块原样保留 |

### 4.2 复用现有组件

- `components\settings\ui.tsx` —— `SettingsPage` / `SettingsGroup` / `SettingsItem` / `SettingsButton` / `SettingsSwitch` / `settingsError`。
- `components\settings\LocalModels.tsx:19-21` `KIND_ICON` —— **已经包含全部六类所需图标**：
  `asr: Captions, cutout: Scissors, music: Music, sfx: AudioWaveform, tts: Mic, clon: Users`。
  语义检索需**新增一个**图标（如 `Search` / `ScanSearch`）。
- `lib\local-models.ts:169` `sizeText()` —— 体积格式化（`139 MB` / `1.2 GB`），**直接复用**。

### 4.3 组件骨架

```tsx
// 伪代码骨架（新增文件）
export function CapabilitySelfCheck() {
  const t = useT();
  const { data, problem, run } = useCapabilities();

  return (
    <SettingsPage note={t('settings.capability.intro')}>
      <div className="flex justify-end gap-2">
        <SettingsButton onClick={() => void run('verify-all')}>{t('settings.capability.recheck')}</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void copyReport(data)}>{t('settings.capability.copyReport')}</SettingsButton>
      </div>
      {CAPABILITY_ORDER.map((kind) => {
        const cap = data?.capabilities.find((c) => c.kind === kind);
        return <CapabilityRow key={kind} cap={cap} onAct={run} />;
      })}
      {problem ? <p className={settingsError}>{problem}</p> : null}
    </SettingsPage>
  );
}
```

**`CAPABILITY_ORDER` 的六项固定顺序**（与 `docs\REVIEW-2026-11-18.md:215` 的列举顺序一致）：
`cutout → music → sfx → tts → clon → semantic`。

> **ASR（语音转写）不在本轮六项内**：今天 `LOCAL_KINDS`（`lib\local-models.ts:10`）是
> `asr|cutout|music|sfx|tts|clon`，**含 asr**；而 O4 的六项里没有它。
> 本方案**按业务方给定的六项实现**；`whisper-small`（267.3 MB）/ `whisper-large-v3-turbo`（1.10 GB）
> 仍在「本地服务」页正常显示，**不受影响**。
> 页面由清单驱动，**将来加 ASR 只需在配置里加一行** —— 见 §9 未定项 U3。

---

## 5. 状态机与验收口径

### 5.1 六态

```
idle ──► checking ──► ready
   │          │
   │          ├──► missing ──► downloading ──► ready
   │          │                     │
   │          │                     └──► failed ──► downloading（重试）
   │          └──► failed
   └──► missing
```

| 状态 | 触发 | 用户看到的 | 主按钮 |
|---|---|---|---|
| `idle` | 还没查 | 「检查中…」 | — |
| `checking` | 正在核对文件/引擎 | 「检查中…」 | — |
| `ready` | 必需件全在且校验过 | 「已就绪」 | 查看详情 / 修复 |
| `missing` | 必需件不在 | 「未安装」 | 安装 |
| `downloading` | 有活动下载 | 「下载中 42%」 | 取消 |
| `failed` | 下过但失败 | 「上次下载没成功」+ 原因 | 重试 |

### 5.2 验收口径（逐条可判）

| # | 判定项 | 怎么验 | 期望 |
|---|---|---|---|
| B1 | 六行齐 | 打开「设置 → 本机能力」 | **恰好六行**：抠图/音乐/音效/TTS/克隆音色/语义检索，顺序固定 |
| B2 | 引擎来源 | 每行第二列 | 抠图/语义显示「随包」；音乐/音效/TTS/克隆显示「本机 audiocpp（CUDA\|Vulkan）」 |
| B3 | 引擎后端不骗人 | 在装有 Vulkan 版引擎的机器上打开 | 显示「Vulkan」，**不显示 CUDA** |
| B4 | 模型在不在 | 权重就位 / 不就位各测一次 | 「在 <路径>」/「未安装」 |
| B5 | 版本与大小 | 对抠图 | 显示 `113.4 MB`（不是 114.4，不是 113 MB 之外的数） |
| B6 | 体积不重复计 | 抠图 + 语义同时就位 | 顶部「已占体积」**不重复算** onnxruntime 运行时 14.9 MB |
| B7 | 失败原因 | 断网后点安装 | 显示**具体原因**（如「连接被重置 10054」）+ **一条建议**，不是笼统「不可用」 |
| B8 | 一键修复 | `missing` 态点「安装」 | 状态变 `downloading`，进度更新，完成后变 `ready` |
| B9 | 一键修复（已就绪但损坏） | 手动改坏一个 onnx 文件后点「修复」 | 只重下损坏件，**不重下全部** |
| B10 | 取消 | 下载中点「取消」 | 变 `failed`（可重试），**半成品保留** |
| B11 | 轮询不空转 | 无下载时打开页面静置 60 秒 | **不产生请求**（只有首次一次） |
| B12 | 诊断报告 | 点「复制诊断报告」 | 内容与服务端状态**逐字一致** |
| B13 | 语音能力正确降级 | 删掉引擎只留权重 | 显示「权重在，但没找到能跑的引擎」，**不是**「未安装」 |
| B14 | 旧页面不受影响 | 「设置 → 服务 → 本地服务」 | 原样，字段与行为不变 |
| B15 | 词包齐全 | 切 5 种语言 | 无裸键名，无英文兜底串 |

---

## 6. i18n 词条

### 6.1 落点与约束

- 词条落在现有 `settings.local.*` 块**旁的新块** `settings.capability.*`（`zh-CN.ts:2784` 是 `settings.local` 块的起点）。
- **不新建词包**；在现有 5 个词包（`en.ts` / `es.ts` / `ja.ts` / `ko.ts` / `zh-CN.ts`）中**同步补齐**。
- 源码十语言词包**一律不删**。

### 6.2 词条清单（草案）

```ts
capability: {
  name: '本机能力',                    // settings.sections.capability
  intro: '这台电脑上能做哪些事，缺什么一目了然。',
  recheck: '重新检查',
  copyReport: '复制诊断报告',
  reportCopied: '诊断报告已复制',

  state: {
    idle: '还没检查',
    checking: '检查中…',
    ready: '已就绪',
    missing: '未安装',
    downloading: '下载中 {n}%',
    failed: '上次下载没成功',
  },

  source: {
    bundled: '随包',
    engine: '本机 {name}',
    user: '用户自带',
  },

  engine: {
    label: '引擎',
    backend: { cuda: 'CUDA', vulkan: 'Vulkan' },
    missing: '没找到 {name}',
    runtimeMissing: '缺 {name} 的运行库',
  },

  kinds: {
    cutout: '抠图',
    music: '音乐',
    sfx: '音效',
    tts: '文字转语音',
    clon: '音色复刻',
    semantic: '语义检索',
  },

  actions: {
    install: '安装',
    repair: '修复',
    retry: '重试',
    cancel: '取消',
    verify: '校验',
    locateEngine: '定位引擎',
    openModelDir: '打开模型目录',
    details: '查看详情',
  },

  problem: {
    notInstalled: '还没装上',
    downloadFailed: '下载没成功',
    verifyFailed: '文件校验不过',
    engineMissing: '本机没有能跑的引擎',
    runtimeMissing: '本机没有引擎的运行库',
    weightsMissing: '本机没找到权重',
    userModelMissing: '模型目录里没找到模型',
    sourcePending: '自有下载源还没配置',
    weightsPresentNoEngine: '权重在，但没找到能跑的引擎',
    networkHint: '检查网络或代理后重试',
    diskHint: '确认磁盘空间足够后重试',
  },
}
```

**词条数量**：约 40 条 × 5 语言 = **200 条**。
这正是 O3 §10.6 说的「手抄必漏」——建议同批做**键一致性检查**（本轮只出方案）。

---

## 7. 实施步骤

> 与 O3 的迁移步骤**并行推进**：O3 第 4 步交付 `GET /api/capabilities` 后，O4 才能开工前端。

| 步 | 内容 | 产出 | 验收 |
|---|---|---|---|
| **O4-0** | 服务端聚合层：把六项能力的判定写成一个 `capabilityState()` 聚合器（**纯读，不改下载**） | `studio\server\capabilities.mjs` 初版 | 六项都能给出状态，无一个是 `unknown` |
| **O4-1** | `GET /api/capabilities` 上线（**旧接口不动**） | 路由 | 响应字段齐全，体积去重正确 |
| **O4-2** | `install/repair/verify/cancel` 四个动作接上（转发旧路径） | 路由 | 与旧接口行为一致 |
| **O4-3** | 前端页骨架 + 六行 + 状态点 | `CapabilitySelfCheck.tsx` + `lib\capabilities.ts` | 六行齐，顺序对 |
| **O4-4** | 引擎来源 / 版本 / 大小 / 路径 | 同上 | B2/B3/B5/B6 过 |
| **O4-5** | 失败原因 + 建议 + 一键修复 | 同上 | B7/B8/B9/B10 过 |
| **O4-6** | 诊断报告 | 同上 | B12 过 |
| **O4-7** | 词包 5 语言补齐 | 5 个 i18n 文件 | B15 过 |

---

## 8. 风险与回滚

| # | 风险 | 影响 | 回滚 |
|---|---|---|---|
| C1 | 依赖 O3 未完成 | O4 阻塞 | O4-0~O4-2 可在**旧接口之上**先做聚合（读 `modelReady()` / `semanticState()` / `voiceModels()`），**不硬依赖 registry** |
| C2 | 「引擎在」但跑不起来（Vulkan/CUDA 坑） | 用户被误导 | 引擎行**必须显示实际路径与后端**（B3）；「全部检查」额外做一次**最小实跑探针**（见 §9 U2） |
| C3 | 体积重复计数 | 用户以为占了更多空间 | 服务端**按 artifact id 去重**后再汇总 |
| C4 | 自检页扫描拖慢启动 | 设置页变卡 | 扫描**异步**，首屏先出 `idle`/`checking`；引擎扫描（`engineCandidates()` 逐个 `statSync`）**限并发** |
| C5 | 词条漏一个语言 | 某语言显示裸键名 | 5 语言同步补齐 + 键一致性检查 |
| C6 | 与「本地服务」页状态打架 | 用户困惑 | 两页读**同一个聚合器**；模型页仍读旧接口，但旧接口内部也换成聚合器 |

**回滚**：新页是**新增 section**，删掉 `SettingsModal.tsx` 的三处改动 + 两个新文件即可完全回退，**不触碰现有页面**。

---

## 9. 未定项

| # | 未定项 | 影响 | 本轮处置 |
|---|---|---|---|
| **U1** | **自有源域名未定**（`weights-manifest.json` 的 `sourcePlaceholder` = `https://<自有源>`） | 权重类能力的「安装」按钮点下去无源可用 | 权重行显示 `problem.code = 'sourcePending'`，**主按钮置灰**并说明原因；**不猜域名** |
| **U2** | **是否做最小实跑探针**（真的跑一次 audiocpp / 抠图，验证「能跑」而非「文件在」） | 「已就绪」的可信度 | 建议**做**，但耗时与显存开销需业务方拍板；本轮**只出方案**，默认**不做**，仅做静态检查 |
| **U3** | **ASR（语音转写）是否入列** | 六项 vs 七项 | 按业务方给定的**六项**实现；清单驱动，将来加 ASR 一行配置即可 |
| **U4** | **TTS/克隆音色的许可仍是「待确认」**（`studio\server\local-models.mjs:72-79`） | 自检页显示什么许可 | **如实显示「待确认」**，不美化；确认动作属业务方（见 O3 §11 U4） |
| **U5** | **audiocpp 引擎 1.9GB 随包还是按需** | 「引擎来源」档位 | 本轮按「本机引擎」显示；O7 的体积账出来后再定 |
| **U6** | **macOS 侧未验证** | 自检页跨平台 | 本轮只覆盖 Windows；macOS 的引擎路径与后端判定需另做 |
| **U7** | **「复制诊断报告」的落点/权限** | 是否写文件、是否含路径隐私 | 默认**只复制到剪贴板**，不落盘；路径按需可脱敏（**待业务方定**） |

---

## 10. 附：与 O3 的依赖关系

```
O3 §5 统一状态机  ──┐
                    ├──► O4 §3 GET /api/capabilities ──► O4 §4 前端自检页
O3 §7 统一接口    ──┘
```

**O4 可以在 O3 未完成时先做 O4-0/O4-1**（读旧接口做聚合），
这样两页在切换期**不会打架**（C6 的前提）。
