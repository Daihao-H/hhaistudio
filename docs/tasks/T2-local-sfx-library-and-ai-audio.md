# 任务包 T2 · 本地音效库 + AI 音效 / AI 音乐本地模型

> ## ⚠️ 命名澄清（2026-11-17 · 产品文档）
>
> **本任务包里的「阶段2」指的是「本机音频能力线」（音效库 / AI 音效 / AI 音乐），不是「服务解耦」。**
> - **服务解耦线**（`docs\PHASE2-SERVICE-DECOUPLING.md`）已由业务方 2026-11-16 决定**暂缓、不立项**；**本任务包属于本机能力线，不受该暂缓影响**。
> - 本任务包**保留为历史依据，不删除、不改写**；其中若干结论已被业务方 2026-11-17 的拍板取代（音乐/音效页签改为「主 tab = AI」、新增 AI 语音复刻与文字转语音、四类产物统一落 `assets/` 并进「我的生成」）。
> - **当前口径与落地状态以权威口径文件为准** —— 见 `docs\brand-scope\BRANDING-SCOPE.md` **§2.6「音频域（本机音频能力线）」**；**音频域的详细方案文档由架构师按该口径产出（待补）**。

> **给执行 agent 的话**：本文件是完整任务说明，**不需要任何额外上下文**。所有事实、行号、代码片段、实测命令均已核对当前仓库与本机状态。直接按步骤执行即可。
>
> 仓库根：`D:\HHAiStudio`
> 源参考仓：`F:\HHAiAudio`（**只读，禁止修改**）
> 任务独立性与并行关系：本任务与 T1（外链下线）、T3（隐藏画布）**无任何文件交集**，可完全并行。
>
> 工作量：**14–18 人日**，是三个任务包里最大的一块。**建议拆成两批**：
> - **批次 A（T2-A，后端与模型，约 7–9 人日）**：§2–§7 —— 音效库存储面、扫描器、API 路由、本地权重发现、AI 生成后端链路。
> - **批次 B（T2-B，前端面板与 UI，约 6–8 人日）**：§8–§10 —— 音效库面板、AI 生成面板、设置页、我的生成列表。
>
> 两批之间**只通过 §7.6 与 §8.1 定义的 HTTP 契约耦合**，可由两个 agent 并行执行。

---

## 0. 任务目标

把 `F:\HHAiAudio`（HHAiSFX）项目里「本地音效库 + AI 音效 + AI 音乐本地模型」的加载与使用逻辑，移植进 HHAIStudio：

1. **本地音效库**：用户指定自己的音效目录 → 后端扫描建索引 → 素材界面里出现一个**独立面板**浏览、试听、搜索、拖进项目。与现有「发布库」**完全独立**（独立数据源、独立索引、独立存储目录）。
2. **AI 音效**：用本机 Stable Audio 3 small 权重生成音效，产物落项目 `assets/audio/sfx/`。
3. **AI 音乐**：用本机 ACE-Step 1.5 turbo 权重生成音乐，产物落项目 `assets/audio/music/`。
4. **生成物自动进「我的生成」列表**（Saved），不进发布库。
5. Settings → Services → Local services 能看到新模型、能开关、能卸载。

**不要做的事**：
- 不要移植任何 Rust 代码（`haisfx-concat` 整个仓、`concat-audiocpp-sys`、`engine.rs`、`vram.rs`）。
- 不要移植 Qt 壳 / Slint UI / FastAPI gateway。
- 不要把权重文件复制进目标仓库（7.5GB+）。
- 不要动 `openfilm` 系列的内部技术标识符（包名、provider id `local`、`/api/health` 的 `product` 值、CSS 类名、localStorage 键）。
- 不要修改 `D:\HAIStudio\Openfilm1`（只读参考）与 `D:\H Cat Ai`。

---

## 1. 现状事实（已逐行核对）

### 1.1 目标仓已有的三个「插槽」——本任务就是扩它们

| 插槽 | 文件 | 现状 |
|---|---|---|
| 本地模型清单 | `packages/openfilm/library/local-models.json` | 3 个模型：`whisper-small`、`whisper-large-v3-turbo`、`birefnet-lite` |
| 模型状态机 | `packages/openfilm/src/local-models.mjs`（172 行） | 清单读取 + sha256 校验 + `.ok`/`.off` 标记 + 独立进程下载。**与 kind 无关**，天然可复用 |
| 模型 kind 表 | `packages/openfilm/studio/server/local-models.mjs:27-31`（`ABOUT`） | 只有 `asr`、`cutout` 两个 kind |
| provider 模型表 | `packages/openfilm/studio/server/providers/local.mjs:21-24`（`ALL`） | 只有 `asr`、`cutout` 两组 |
| runner 分发 | `packages/openfilm/src/local-run.mjs:12-25` | 只有 `asr`、`cutout` 两个分支 |

**契约层无需改动**：
- `packages/openfilm/studio/server/providers/contract.mjs:28` 的 `Verb` 联合类型**已经包含** `'sfx'` 与 `'music'`。
- `packages/openfilm/studio/server/providers/index.mjs:52` 的 `USE_VERBS` **已经包含** `'music'`、`'sfx'`。

> ⚠️ 这两处**不要动**。它们已经就绪，是本任务不需要改契约的原因。

### 1.2 产物落点（D2 口径）

| 项 | 值 | 依据 |
|---|---|---|
| provider 产物落点 | `assets/audio/sfx/<name>.wav` / `assets/audio/music/<name>.wav` | `providers/common.mjs:124` 的 `landing(dir, out, ext)` → `assets/${dir}/${name}.${ext}`；`dir` 可含斜杠 |
| 现有 sfx/music provider 的先例 | `providers/elevenlabs.mjs:63` 用 `landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', args.out, 'mp3')` | **照抄这个落点命名**，本地版只把扩展名换成 `wav` |
| 落盘由谁做 | `studio/server/get.mjs:493-505` 的 `land()`：遍历 `result.files`，写 `join(root, file.path)` | provider 只需返回 `{ files: [{path, bytes}], index, receipt }`，**不要自己写文件** |
| 「我的生成」存储层 | `~/.hhai-studio/Saved`（`packages/openfilm/src/locations.mjs:67` 的 `savedRoot()`） | 与项目素材库并列，`studio/server/saved.mjs` 的 `saveFile(root, rel, o)` 可把项目文件存进 Saved |
| 发布库是只读的 | `packages/openfilm/studio/server/library.mjs:27` 注释「Nothing here is ever written」 | **生成物不进发布库 → 不需要给只读库加写入能力**（D2 省掉的最大一块工作） |

### 1.3 素材界面（前端落点）

文件：`packages/openfilm/studio/ui/src/components/library/LibraryDrawer.tsx`（861 行）

| 位置 | 内容 | 本任务的关系 |
|---|---|---|
| `:39` | `export const CATEGORIES: Category[] = ['media', 'skill', 'template', 'captions', 'voice', 'sound', 'music', 'text', 'sticker', 'filter', 'effect', 'transition']` | **新增 `'sfx'` 分类**，与 `'sound'`（发布库音效）并列 |
| `:36` | `type Category = 'media' \| 'skill' \| 'voice' \| 'captions' \| LibraryCategory` | 扩一个 `'sfx'` |
| `:564-571` | 空态分支：`cat === 'music'` 时显示 `Empty icon="music" text={t('assetDrawer.musicSoon')}` + 「让 agent 生成一段」按钮 | **AI 生成入口替换点**（见 §9） |
| `:572-579` | `cat === 'sound'` → `SoundRow` 列表 | 新面板的音效行有现成参考（`components/library/AudioList.tsx` 的 `SoundRow`） |
| `:580-587` | `cat === 'music'` → `MusicCard` 网格 | 新面板的音乐卡有现成参考 |
| `:99` / `:461-462` | `mediaScope: 'project' \| 'saved'` 切换 | 「我的生成」作为 Saved 的一区 |
| `:45` | `const PAGE = 80` | 新面板**不要整份持有列表**（见 §8.3） |

前端库层：`packages/openfilm/studio/ui/src/lib/library.ts`（`useLibraryIndex` / `libraryUrl` / `toggleFavorite` 等）。新面板**独立**，不复用发布库的 index。

### 1.4 Settings → Local services（模型管理页）

| 文件 | 关键行 | 内容 |
|---|---|---|
| `packages/openfilm/studio/ui/src/lib/local-models.ts` | `:9-10` | `export type LocalKind = 'asr' \| 'cutout';` + `export const LOCAL_KINDS: LocalKind[] = ['asr', 'cutout'];` |
| 同上 | `:12-31` | `interface LocalModel { id, kind, name, by, site, license, bytes, memoryMb, installed, on, builtIn, installing?, failed? }` |
| 同上 | `:33-41` | `call(path, method, body)` → `fetch('/api/local-models' + path)` |
| 同上 | `:44-62` | `useLocalModels()` → `{ models, problem, install, turn, remove }` |
| `packages/openfilm/studio/ui/src/components/settings/LocalModels.tsx` | `:16` | `const KIND_ICON: Record<LocalKind, ...> = { asr: Captions, cutout: Scissors }` |
| 同上 | `:75` | `LOCAL_KINDS.filter((kind) => models.some((m) => m.kind === kind)).map(...)` —— **新增 kind 自动出现分组**，无需改这里 |

i18n：`packages/openfilm/studio/ui/src/i18n/{en,zh-CN,ja,ko,es}.ts`，`settings.local.kinds` 词条在 `en.ts:2788`：
```ts
kinds: { asr: 'Transcription', cutout: 'Remove background' },
```
> 5 个语言包都要改。**新增词条必须 5 语言包同步**（不要只改 en）。

### 1.5 源仓可照抄件

**后端（纯 Node，机械改写为 `.mjs`）**：

| 源 | → 目标 | 大小 |
|---|---|---|
| `F:\HHAiAudio\HSFX\electron\lib\library-store.cjs` | `packages/openfilm/studio/server/sfx-library.mjs` | 41KB |
| `F:\HHAiAudio\HSFX\electron\lib\json-store.cjs` | `packages/openfilm/studio/server/lib/json-store.mjs` | 13KB |
| `F:\HHAiAudio\HSFX\electron\lib\media-files.cjs` | `packages/openfilm/studio/server/lib/media-files.mjs` | 3.8KB |

**`library-store.cjs` 的导出清单**（照抄这些函数名，便于逐个核对）：
```
init, dataDir, readLibrary, readLibraryPage, readAssetsByIds, readAnalysesByIds,
readFailures, readLibraryRoots, readLibraryFileIndex, readSearchSignatures,
searchAssets, filterAssetIds, counts, upsertLibrary, writeAnalysis, upsertAnalyses,
patchAssetsMeta, updateAssetDurations, recordAnalysisFailures, clearAnalysisFailures,
setAssetsUcs, deleteLibraryAssets, deleteLibraryAssetsByPaths, upsertLibraryRoot,
deleteLibraryRoot, syncLibraryRoots, _state, folderText, folderList, signatureOf
```

**`json-store.cjs` 的导出**：`JsonFile, JournaledMap, flushAll, registerStoreProvider, readJsonSync, writeJsonAtomicSync`

**`media-files.cjs` 的导出**：
`AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, extensionOf, isAudioPath, isVideoPath, fileFingerprint, walkMediaFiles, parseExtensions, belongsToRoot`

其中 `AUDIO_EXTENSIONS = ['wav','mp3','flac','aac','m4a','ogg','oga','opus','aiff','aif']`，
`VIDEO_EXTENSIONS = ['mp4','mov','mkv','avi','webm','m4v','mpg','mpeg']`。

**前端（照抄移植）**：

| 源 | → 目标 |
|---|---|
| `F:\HHAiAudio\HSFX\src\renderer\panels\library\{LibrarySidebar,LibraryToolbar,LibraryInspector,FilterPopover,FolderTreeRow,AssetInspector,FolderInspector}.tsx` + `library.css` + `inspector.css` | `packages/openfilm/studio/ui/src/components/library/sfx/*` |
| `F:\HHAiAudio\HSFX\src\renderer\components\{AudioCard,AssetRow,AssetCover,VirtualList,LazyWaveform}.tsx` | 同上 |
| `F:\HHAiAudio\HSFX\src\renderer\lib\{libraryFilter,libraryOrder,query,assetFolderTree,assetMeta,similarity,peaksLoader}.ts` **及其 `.test.ts`** | `packages/openfilm/studio/ui/src/components/library/sfx/lib/*` |

> 前端纯函数**连同测试一起搬**：`libraryFilter.test.ts`(12.8KB)、`libraryOrder.test.ts`(6.4KB)、`query.test.ts`(7.6KB)、`assetFolderTree.test.ts`(16KB)、`assetMeta.test.ts`(10.7KB)、`peaksLoader.test.ts`(4.7KB)。

### 1.6 源仓的三个设计决策（**必须照抄，不要"优化"掉**）

来自 `F:\HHAiAudio\HSFX\electron\lib\library-store.cjs:17-25` 的注释原文：

1. **peaks 不进 analyses.json**
   > 65,136 条素材的波形是 66.7MB 二进制，JSON 数字数组会膨胀到 400MB+；转 base64 分 256 片存，每次只读用得到的那几片（约 0.5MB/片）。

   实现：`const DETAIL_SHARDS = 256`（每片约 254 条）、`const DETAIL_CACHE_LIMIT = 24`（常驻内存的分片上限，LRU 淘汰）。

2. **全文检索用线性扫描，不用 FTS5 倒排**
   > 素材库本来就整份在内存里，直接做「全词命中 + 字段加权」的线性扫描（6.5 万条约 20~50ms），省掉了原来 6.5 万行的索引表与 80 分钟级的重建风险。

3. **目录 / 标签筛选走两张记忆化倒排**
   > 这里按 revision 记忆化两张倒排（目录 → id、标签 → id，目录含每一级祖先），筛选变成一次 id 取回；失效口径与检索缓存同一个（`bump()`）。

另有一条**性能铁律**（源仓 `HSFX/src/renderer/QtPanelRoot.tsx:130-135`）：
> 非素材库面板关闭全量库加载 —— 三个面板各载一份 = 白吃内存。

目标仓的对应做法：**面板打开时才拉数据，关闭时释放；用服务端窗口化分页 + 虚拟列表。**

### 1.7 权重扫描规则（Rust → Node 重写）

源：`F:\HHAiAudio\haisfx-concat\src\crates\concat\src\audio_gen.rs`

| 源位置 | 规则 | Node 重写要点 |
|---|---|---|
| `:759` | `const SCAN_MAX_DEPTH: usize = 8;` —— 根目录是第 0 层，第 8 层下的 `.gguf` 仍列出，第 9 层不列 | 递归深度上限 8，**防止误选盘符根目录扫全盘** |
| `:761-838` `scan_weights` | 只认 `.gguf`；**返回相对路径**（模型根目录下的权重在 `ACE-Step1.5-GGUF/turbo/…`，平铺文件名会让 `dir.join(&self.weight)` 找不到） | 相对路径用 `/` 分隔 |
| `:841-845` `is_gguf` | `.gguf` 后缀**不区分大小写**（`x.GGUF` 也是权重） | `ext.toLowerCase() === 'gguf'` |
| `:894-916` `scan_library` | 6 种扩展名：`gguf/pth/ckpt/pt/safetensors/onnx` —— 给人看整个模型库用的 | 与 `scan_weights` 并行 |
| `:918-940` `collect_library` | 最多 8 层；**跳过隐藏目录**；**符号链接与 reparse point 永不跟随**；相对路径；读不了的目录 = 空列表而非报错；排序后去重 | Windows 上 reparse point 即 junction，**必须跳过** |
| `:884-892` | 排除目录名含 `node_modules`、`__pycache__` 等 | 照抄排除名单 |
| `:990-1013` `library_family` | 家族识别 needle 表（**顺序敏感**，先匹配先赢）：`hunyuan`→hunyuan_foley、`thinksound`→thinksound、`song_generation`/`songgeneration`/`songgen`→songgeneration、`controlfoley`→controlfoley、`ace-step`/`ace_step`/`acestep`→ace_step、`stable_audio`/`stable-audio`→stable_audio、`yue2`→yue2，未命中→`unknown` | 照抄这张表（含顺序） |

### 1.8 ★ 本次会话的实测证据（**最重要的一节，请先读**）

**机器**：Windows / NVIDIA GeForce RTX 2060（12288 MiB）/ i7-12700 / 驱动 581.94（CUDA 13.0）

**audiocpp 位置**：`F:\HHAiAudio\deps\audio.cpp\`
- 根目录的 `audiocpp_cli.exe`（86MB）是 **Vulkan 构建**
- `cuda12.4\audiocpp_cli.exe`（27.8MB）是 **CUDA 构建**（同目录还有 `ggml-cuda.dll` 1.14GB、`cublas64_12.dll` 等）
- `model_specs\`（130 个 JSON）与 `gguf\`（两个权重）已解压在根目录
- `tools\audiocpp_cli\audiocpp_cli_longform_music_gen_cases.json` —— **官方音乐生成调用范例**（含 `ace_step` 的 `text2music` 路由与参数名）

**权重（全部在位）**：
```
F:\HHAiAudio\deps\audio.cpp\gguf\ace-step-1.5-turbo-q8_0.gguf           5.76 GB
F:\HHAiAudio\deps\audio.cpp\gguf\stable-audio-3-small-sfx-q8_0.gguf     1.57 GB
F:\HHAiAudio\HHSFXMX\ControlFoley-GGUF\controlfoley-large-44k-q8_0.gguf 11.69 GB
F:\HHAiAudio\HHSFXMX\Yue2-3B-GGUF\yue2-3b-q4_0.gguf                   2.48 GB
F:\HHAiAudio\HHSFXMX\Yue2-3B-GGUF\yue2-3b-q8_0.gguf                   3.97 GB
F:\HHAiAudio\HHSFXMX\Yue2-3B-GGUF\yue2-vae-f16.gguf                    0.25 GB
```

**★ 关键发现 1：后端必须选对构建**

| 构建 | 家族 | 结果 | 墙钟 | 说明 |
|---|---|---|---|---|
| Vulkan（根目录 exe） | `stable_audio` | ✅ **成功**，3 秒音频 | **15.4s** | 含 Vulkan 后端初始化 |
| Vulkan（根目录 exe） | `ace_step` | ❌ **崩溃**，`exit 0xC0000005`（访问违例） | 192.7s | 模型加载完才崩 |
| Vulkan（根目录 exe） | `ace_step` + `--task-route text2music` | ❌ **崩溃**，`exit 0xC0000005` | 5.1s | 崩得更早 |
| CUDA（`cuda12.4\` exe） | `ace_step` | ✅ **成功**，10 秒音频 | **41.6s** | `wall_ms=40569.6`，`rtf=4.05696` |
| CUDA（`cuda12.4\` exe） | `stable_audio`（**首次**） | ✅ **成功**，3 秒音频 | **51.4s** | **冷启动**：加载 1.14GB `ggml-cuda.dll` + 473MB `cublasLt64_12.dll` |
| CUDA（`cuda12.4\` exe） | `stable_audio`（**二次**） | ✅ **成功**，3 秒音频 | **1.8s** | `wall_ms=1081.91`，`rtf=0.360635` —— **比 Vulkan 还快** |

> **「CUDA 首次 51.4s」不是模型慢，是 DLL 冷加载慢。** 第二次跑同一个 exe 只要 1.8s。
> 推论：**UI 的「加载权重」阶段提示在 CUDA 构建首次会额外背上 ~50s 的 DLL 加载**，这个阶段也要显示出来，不要让用户对着空白等待。

**结论**：
- **音效（stable_audio）**：两个构建都能跑，**CUDA 更快**（热态 1.8s vs Vulkan 15.4s）。推荐统一用 CUDA 构建。
- **音乐（ace_step）**：**只有 CUDA 构建可用**，Vulkan 构建必崩。崩溃点在模型加载成功之后（`runtime.load.phase loaded` 已打印，weights buffer 2277MB 分配完毕），是 Vulkan 后端的算子问题，不是显存不足。
- **实现要求**：后端**必须探测并优先使用 CUDA 构建**，不能硬编码某一个路径。推荐探测顺序：
  1. 环境变量 `HHAI_AUDIOCPP_DIR`（显式指定）
  2. `F:\HHAiAudio\deps\audio.cpp\cuda12.4\`（CUDA 构建）
  3. `F:\HHAiAudio\deps\audio.cpp\`（Vulkan 构建）
  4. `PATH` 上的 `audiocpp_cli.exe`
  探测方式：目录里有 `ggml-cuda.dll` → CUDA 构建；只有 `ggml.dll` → Vulkan 构建。

**★ 关键发现 2：`--backend` 参数必须与构建匹配**
- Vulkan 构建传 `--backend cuda` → 报错退出：`CUDA backend requested but it is not registered in this build (available: Vulkan:0 "NVIDIA GeForce RTX 2060" [GPU], CPU:0 ...)`
- CUDA 构建传 `--backend cuda` → 正常（日志 `ggml_cuda_init: found 1 CUDA devices (Total VRAM: 12287 MiB)`）
- 后端参数应**由探测结果自动决定**，不要让用户填。

**★ 关键发现 3：`--list-loaders --json` 的家族能力**

`audiocpp_cli.exe --list-loaders --json` 返回 `{"schema_version":1,"loaders":{...}}`，结构为
`loaders.<name>.tasks` / `.instructions_policy` / `.api_endpoints`。相关条目：

```
ace_step      => tasks: gen[offline] ; endpoints: /v1/tasks/run ; policy: none
stable_audio  => tasks: gen[offline] ; endpoints: /v1/tasks/run ; policy: none
controlfoley  => tasks: gen[offline] ; endpoints: /v1/tasks/run ; policy: none
yue2          => tasks: gen[offline] ; endpoints: /v1/tasks/run ; policy: none
```
（`--list-loaders --json` 共 ~130 个 loader；`--list-recipes` 只有 2 个 TTS recipe，`--list-pipelines` 为 0 —— **音乐/音效生成不走 recipe，走 `--task gen`**。）

**★ 关键发现 4：可用 CLI 参数**（`audiocpp_cli.exe --help` 摘录，与本任务相关的）

```
--task gen                     生成音乐/音效
--family <name>                家族名（ace_step / stable_audio / yue2 / controlfoley）
--model <path>                 GGUF 权重路径
--backend cpu|cuda|hip|rocm|vulkan|metal|best
--task-route <name>            例如 text2music
--text <text>                  提示词
--lyrics <text>                歌词（ace_step / yue2）
--duration-seconds <float>     时长
--seed <n>                     随机种子
--num-inference-steps <n>      去噪步数（turbo checkpoint 上限 8）
--guidance-scale <float>
--temperature <float>
--top-k <n> / --top-p <float>
--out <file>                   输出 WAV
--out-format pcm16|pcm24|float32  默认 pcm16
--metrics                      打印墙钟/RTF/显存摘要
--log                          流式打印阶段日志（--load-progress 1 加载进度）
--request-option key=value     透传 model_spec 里的 request 选项
--load-option key=value        透传 load 选项
--session-option key=value
```

**★ 关键发现 5：ACE-Step 的参数要求（来自 `model_specs\ace_step.json`）**
- `route` 默认 `text2music`；`lyrics` 可选（`text2music` 路由下不给歌词也可以）
- `duration_sec` 默认 `-1.0`（由 planner 自选）；`num_inference_steps` 默认 8（turbo 上限 8）
- `guidance_scale` 默认 1（turbo 忽略）、`sampler_mode` 默认 euler、`shift` 默认 1
- `seed` 可选、`language` 默认回退到 text 的语言再回退 en、`bpm`/`keyscale`/`timesignature` 可覆盖 planner 的元数据

**★ 关键发现 6：yue2 的参数要求（来自 `model_specs\yue2.json`）**
- **`style` 是 required**！不给会直接报错：`audiocpp_cli failed: Yue2 requires non-empty style`
  → 必须用 `--request-option style=...` 或 `--style-tag` 传
- `lyrics` 可选（留空 = 纯器乐）
- `cot` 默认 `full`（ABC 规划）、`stop_after` 默认 `audio`

**★ 关键发现 7：性能与显存（ACE-Step，CUDA，10 秒音频）**
```
metrics.wall_ms=40569.6
metrics.memory.peak_rss_mb=2602
metrics.memory.peak_footprint_mb=12921   ← windows_commit，已超 12GB 物理显存
metrics.audio_duration_ms=10000
metrics.rtf=4.05696                       ← 实时率 4.06：1 秒音频要 4.06 秒
metrics.x_realtime=0.24649
metrics.sample_rate=48000
metrics.channels=2
```
> **RTF ≈ 4** 意味着用户等一段 30 秒音乐要 **约 2 分钟**。UI 必须显示进度状态（阶段化，不是假进度条）。
> `peak_footprint_mb=12921` 是 **windows_commit**（提交内存），不等于独占显存，但仍说明**不能同时常驻两个模型**。

**★ 关键发现 8：HTTP 模式需要 config，本轮不做**
`audiocpp_server.exe` 缺 `--config` 直接退出（`missing required --config argument`），源仓走 Rust FFI 没有现成 `server.json`。**本任务只做 CLI 模式**；HTTP 模式列为二期，不要在本次实现。

---

## 2. 阶段 A-1：后端存储面（音效库）

### 2.1 目录结构

新建独立存储面，**放在 shared home 下，不动现有只读发布库**：

```
<sharedHome>/sfx-library/
  assets.json       { assetId: { id, name, path, kind, duration, meta, createdAt, ucsCatId, size, mtime } }
  tags.json         { assetId: ["标签", ...] }
  ai-tags.json      { assetId: ["AI 标签", ...] }
  analyses.json     { assetId: { duration, sampleRate, channels, rms, peakOffset, analyzedAt } }
  failures.json     { assetId: { error, failedAt } }
  roots.json        [{ path, recursive, lastScanAt, lastRootMtime, createdAt }]
  detail/00.json … ff.json   { assetId: { peaks: base64(f32) } }
```

`sharedHome()` 在 `packages/openfilm/src/locations.mjs:25`（`OPENFILM_SHARED_HOME` 或 `studioHomeDir()`）。

> 源仓的 `library-store.cjs` 用 `init(appDir)` 参数化根目录；移植时把 `init()` 改成接收根目录路径，**不要引入 electron 依赖**（源仓 `electron-stub.cjs` 不要搬）。

### 2.2 移植 `json-store.cjs` → `studio/server/lib/json-store.mjs`

四个设计目标（源文件 `:8-17` 注释）**必须保留**：
1. **原子写**：先写 `<file>.tmp-<pid>` 再 rename，崩溃不留半个文件
2. **追加日志**：大表每次改动只往 `.journal.jsonl` 追加一行，避免改一条重写 45MB；重放幂等
3. **合并落盘**：连续改动合并成一次整文件重写（`DEBOUNCE_MS=250` / `MAX_WAIT_MS=3000` / `BULK_DEBOUNCE_MS=5000` / `BULK_MAX_WAIT_MS=30000` / `COMPACT_BYTES=16MB`）
4. **损坏隔离**：解析失败改名成 `.corrupt-<时间戳>` 保留现场，再以空数据继续

`registerStoreProvider` 的旁路**必须保留**（源 `:36-49` 注释）：分片被淘汰时 `dispose()` 会把自己从 `stores` 摘掉，退出收尾 `flushAll()` 就再也收不到它 → journal 跨会话只增不减。`library-store.cjs` 里 `init()` 调 `registerStoreProvider(() => [...state.detailStores.values()])` 是配套的。

### 2.3 移植 `media-files.cjs` → `studio/server/lib/media-files.mjs`

机械改写：`require` → `import`，`module.exports` → `export`。逻辑一行不改（扩展名表、垃圾目录表、`walkMediaFiles` 的 `visitedCap`/`fileCap`、`fileFingerprint`、`belongsToRoot`）。

### 2.4 移植 `library-store.cjs` → `studio/server/sfx-library.mjs`

同样机械改写，**并额外做三件事**：

1. `init(appDir)` → `init(root)`（root 由调用方传 `join(sharedHome(), 'sfx-library')`）
2. `folderText` / `folderList` 的窄化规则**必须保留导出**（源仓注释：与渲染层 `assetFolders` 逐字一致，值得被逐条锁死）
3. `signatureOf` 的签名公式**必须保留导出**（源仓注释：跨侧黄金用例，cjs ↔ ts 两侧必须能直接互调才测得动）

### 2.5 增量扫描

`roots.json` 记 `lastRootMtime`；目录 mtime 没变则跳过该 root 的扫描（源仓 `syncLibraryRoots` 的语义）。**重复扫描必须幂等**：不重复建索引、不重复写文件。

---

## 3. 阶段 A-2：后端 API 路由

### 3.1 新文件 `packages/openfilm/studio/server/sfx-library.mjs` 的路由函数

在 `studio/server/server.mjs` 里注册（参考 `:337` 的 `local-models` 写法：`if (parts[0] === 'xxx') return xxxRoute(req, res, parts.slice(1));`）。

| 方法 | 路径 | 返回 |
|---|---|---|
| GET | `/api/sfx-library` | `{ version, roots, items, total }` —— **窗口化分页**，参数 `?offset=&limit=&q=&folder=&tag=` |
| GET | `/api/sfx-library/roots` | `{ roots }` |
| POST | `/api/sfx-library/roots` | `{ path, recursive }` → 加一个扫描根目录 |
| DELETE | `/api/sfx-library/roots/:id` | 去一个根目录 |
| POST | `/api/sfx-library/scan` | 立即扫描（**后台任务**，返回 `{ started: true }`，进度走事件或轮询） |
| GET | `/api/sfx-library/file?path=` | 文件流（试听） |
| GET | `/api/sfx-library/peaks?id=` | 波形峰值（**分片**，一次一片） |

### 3.2 路由注意事项

- **文件流必须做路径校验**：只允许读 `roots.json` 里登记的根目录下的文件（源仓 `belongsToRoot` 的语义）。**不能有任何路径穿越**。
- 复用目标仓已有的 `sendMedia(req, res, file, { check: true })`（`studio/server/server.mjs` 里已在用，见 `:436`、`:413`）。
- 错误用 `HttpError`（`studio/server/http.mjs:7`）。

---

## 4. 阶段 A-3：本地权重发现（Node 重写 Rust 规则）

新建 `packages/openfilm/studio/server/sfx-weights.mjs`：

| 导出 | 语义 |
|---|---|
| `scanWeights(root)` | 只认 `.gguf`，深度 ≤ 8，**返回相对路径**，跳过隐藏目录/符号链接/reparse point |
| `scanLibrary(root)` | 6 种扩展名 `gguf/pth/ckpt/pt/safetensors/onnx`，同上规则，排序去重 |
| `familyOf(relPath)` | §1.7 的 needle 表（**顺序敏感**） |
| `weightRoots()` | 权重根目录列表：环境变量优先 |

**权重根目录的来源（按优先级）**：
1. 环境变量 `HHAI_SFX_WEIGHTS`（逗号分隔）
2. `F:\HHAiAudio\HHSFXMX`（本机现状）
3. `F:\HHAiAudio\deps\audio.cpp\gguf`

> **不要把 `F:\...` 硬编码进业务代码**。写一个 `packages/openfilm/src/local-weights.mjs` 暴露「候选根目录」，把默认候选放在配置里（读 `prefs.json` 或环境变量），便于发版时改。

**必须实现的三个设计决策**：
- 只认 `.gguf`（`scanWeights`）
- **返回相对路径**（`scan_weights` 的注释明确要求：模型根目录下的权重在子目录里，平铺文件名会让下游 `dir.join(&self.weight)` 找不到）
- **跳过 reparse point**（Windows junction），否则会跟着链接跑到盘外

---

## 5. 阶段 A-4：AI 生成后端链路

### 5.1 架构（沿用目标仓 `Local services` provider 范式）

```
UI  →  POST /api/local-models/generate  { verb: 'sfx'|'music', prompt, seconds, ... }
   ▼
Studio server (Node)
   │  providers/local.mjs   ← 扩 ALL 表 + run 分支
   ▼
src/local-run.mjs          ← 新增 sfx / music runner
   │  spawn audiocpp_cli.exe --task gen --family <family> --model <gguf> ...
   ▼
audio.cpp 引擎 → WAV → provider 返回 files[] → get.mjs 的 land() 写进项目 assets/
```

### 5.2 `packages/openfilm/src/local-run.mjs` 加两个分支

现有结构（`:12-25`）：
```js
const [verb, id, ...rest] = process.argv.slice(2);
try {
  if (verb === 'asr') { ... } else if (verb === 'cutout') { ... }
  else throw new Error(`no such run: ${verb}`);
} catch (e) { console.log(JSON.stringify({ error: ... })); process.exitCode = 1; }
```

新增 `sfx` / `music` 两个分支，**必须遵循既有约定**：
- 输出一行 JSON（`JSON.stringify(...)`），成功时无 `error` 字段
- 失败时输出 `{ error: "一句话" }` 且 `exitCode = 1`
- 大量 stderr（日志）**不能污染 stdout 的最后一行** —— `providers/local.mjs:43` 取的是 `stdout.trim().split('\n').at(-1)`，所以 **stdout 只输出那一行 JSON，其余全走 stderr**

> 参考 `packages/openfilm/src/local-asr.mjs` / `local-cutout.mjs` 的组织方式（两个文件都存在，照抄结构）。

### 5.3 推理出口：CLI 子进程

**实现要求（对照 §1.8 的实测结论）**：

1. **exe 路径探测**（顺序固定）：
   - `HHAI_AUDIOCPP_DIR` 环境变量
   - `F:\HHAiAudio\deps\audio.cpp\cuda12.4\audiocpp_cli.exe`（**CUDA 构建，优先**）
   - `F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe`（Vulkan 构建）
   - `PATH` 上的 `audiocpp_cli.exe`
   同目录的 `audiocpp_server.exe`、`model_specs\`、`gguf\` 相对该目录定位。

2. **后端参数由探测结果决定**：目录里有 `ggml-cuda.dll` → `--backend cuda`；否则 → `--backend vulkan`。
   **不要让用户在 UI 里选后端** —— 选错就是 `CUDA backend requested but it is not registered in this build`。

3. **模型进程要常驻复用，不要每次重开**
   实测显示：同一 exe 的**第二次**调用只要 1.8s（vs 首次 51.4s），因为 CUDA DLL 已被 Windows 缓存。
   → 实现上应当**保持一个常驻的 engine 进程**（或至少缓存 DLL 加载），不要每次生成都 spawn 一个全新进程后立刻退出。
   → 若坚持「每次一个进程」，至少要接受「首次约 50s」的冷启动，并在 UI 明示。

3. **家族 → 参数映射**（照 §1.8 的实测 + model_specs）：

   | 家族 | 权重 | 必需参数 | 可选参数 |
   |---|---|---|---|
   | `stable_audio`（音效） | `stable-audio-3-small-sfx-q8_0.gguf` | `--task gen --family stable_audio --text <prompt> --duration-seconds <n>` | `--seed`、`--guidance-scale`、`--temperature`、`--top-k`、`--top-p` |
   | `ace_step`（音乐） | `ace-step-1.5-turbo-q8_0.gguf` | `--task gen --family ace_step --text <prompt> --duration-seconds <n>` | `--lyrics`、`--seed`、`--num-inference-steps`（≤8）、`--task-route text2music`、`--request-option bpm=` |
   | `yue2`（音乐，二期） | `yue2-3b-q4_0.gguf` | `--task gen --family yue2` + **`--request-option style=<风格>`**（缺了直接报错） | `--lyrics`、`--request-option cot=off`（跳过 ABC，快很多）、`--request-option stop_after=audio` |
   | `controlfoley`（二期，慎） | `controlfoley-large-44k-q8_0.gguf` | 视频条件音效，**11.69GB，RTX 2060 的 12GB 装不下** | 本次不做 |

4. **输出**：`--out <tmp>/xxx.wav`，`--out-format pcm16`（默认）。产物 48kHz / 2ch（实测）。

5. **日志**：`--log` 走 stderr；`--metrics` 的输出也走 stderr。**stdout 只留那一行 JSON**。

6. **stderr 关键行要透出给用户**（源仓经验：`audiocpp_cli` 的错误信息在 stderr）。

7. **崩溃要能识别**：Vulkan 构建对 ace_step 会 `exit 0xC0000005`（不是普通错误码）。捕获到时给一句人话，例如：
   > 「这个模型在当前后端上跑不起来。换用 CUDA 版引擎，或改用 Yue2 家族。」

### 5.4 `providers/local.mjs` 扩 `ALL` 表与 `run`

`ALL` 表（`:21-24`）加两组：
```js
music: [{ id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo' }],
sfx:   [{ id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small' }],
```
> `id` 是**目标仓清单 `local-models.json` 里的 id**（见 §6.1），不是 GGUF 文件名。

`run(verb, args, ctx)` 加两个分支，**照抄 `cutout` 分支的结构**（`:83-92`）：

```js
if (verb === 'sfx' || verb === 'music') {
  const prompt = needed(args, 'prompt');
  const sec = number(args.sec);
  const path = landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', args.out, 'wav');
  const model = models.find((m) => m.id === ctx.model) ?? models[0];
  ctx.say(`...on this computer with ${model.name}…`);
  const bytes = await runLocal([verb, model.id, prompt, String(sec ?? '')], ctx.signal);
  return {
    files: [{ path, bytes: new Uint8Array(bytes) }],
    index: [{ src: path, kind: 'audio', dur: seconds, from: { mode: 'generate', prompt, provider: 'local', model: model.id } }],
    receipt: { provider: 'local', model: model.id, src: path, dur: seconds },
  };
}
```

**关键**：
- **不要自己写文件** —— 返回 `files[]` 即可，`studio/server/get.mjs:493-505` 的 `land()` 负责落盘（它会做 `mkdir` + `writeFile`，并处理同名覆盖）。
- `landing()` 的第二个参数是 `--out`（一个名字，不是路径）。`landing` 自己会做校验（`common.mjs:125-127`）。
- 时长从 WAV 头读（`common.mjs` 的 `wavSeconds(bytes)` 已存在，`common.mjs:228`）—— **别用 `mp3Seconds`**，那是给 mp3 的。
- `ctx.say(...)` 报进度（既有 asr/cutout 分支都这么做）。
- `ctx.signal` 要传给子进程（既有 `runLocal` 已经用 `execFile` 的 `signal` 选项）。

### 5.5 「我的生成」：生成物同时进 Saved（D2）

产品口径：**AI 生成物落项目 `assets/`，并自动进「我的生成」列表，不进发布库**。

实现要点：
- 生成物**已经**落在项目的 `assets/audio/{sfx,music}/`（§1.2）。
- 「我的生成」= Saved 里的一个区。用 `studio/server/saved.mjs` 的 `saveFile(root, rel, o)`（`:331`）把项目文件存进 Saved 的 `generated/` 下。
- `saveFile` 对非 page 的文件走 `importFile(lib, `${into}/${basename(rel)}`, createReadStream(source))` —— **它是从项目文件复制**，所以必须在 `land()` 落盘**之后**再调。
- **注意**：`saveFile` 返回的是 `saved/<rel>` 路径（如 `saved/generated/xxx.wav`）。「我的生成」列表就是 Saved 列表按 `generated/` 前缀过滤。

> **发布库不要碰**。`library.mjs` 的 index 是只读的，`libraryIndex()` 不用改。

### 5.6 生成 API 路由

在 `studio/server/local-models.mjs` 的 `localModelsRoute` 里加一条：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/local-models/generate` | `{ verb, prompt, seconds, out?, seed?, model? }` → 生成 |

- 走 provider 链路（`providers/local.mjs` 的 `run`），**不要另起一条平行实现** —— 这样 `openfilm get sfx --via local` 也能用。
- 响应：`{ files: [...], index: [...], receipt: {...} }`
- 失败时返回**人话错误**（`HttpError(400/500, message)`）：模型不在本机 → 「权重不在本机，去哪找」；显存/后端不兼容 → 「换 CUDA 引擎或换家族」。

---

## 6. 阶段 A-5：本地模型清单扩 kind

### 6.1 `packages/openfilm/library/local-models.json`

新增两个条目（`{ id, files: [{ path, bytes, sha256 }] }`）：
```json
{ "id": "ace-step-1.5-turbo", "files": [ { "path": "models/...", "bytes": 0, "sha256": "..." } ] }
{ "id": "stable-audio-3-small-sfx", "files": [ ... ] }
```

> ⚠️ **重要现实**：权重文件 **7.5GB**，**不能进 git、不能进发布库**。
> 因此这两个条目**不应**走 `library/local-models.json` 的「从发布库下载」机制。
>
> **推荐做法**：把「本地权重」做成**独立于 `local-models.json` 的第二类本地模型**：
> - 在 `packages/openfilm/src/local-models.mjs` 里新增一个「外部权重」概念：模型 id → 本机绝对路径（由 §4 的扫描器发现）。
> - `studio/server/local-models.mjs` 的 `localModels()` 把两类合并输出（下载的 + 外部找到的），字段名沿用现有 `LocalModel`（`installed` / `on` / `bytes` / `memoryMb` …），**前端不用改结构**。
> - `installed` 对外部权重 = 「在本机找到了」。
> - `on` 用现有的 `.off` 标记机制（`local-models.mjs:43` 的 `offFile`）—— 复用即可。
>
> 如果你判断「先让本地权重也走 `local-models.json` 清单」更省事，也可以，但必须处理「文件不在发布库里，下载必然失败」的情况，**并在 UI 上明确标注「本机已找到 / 未找到」而不是「未安装」**。

### 6.2 `studio/server/local-models.mjs` 的 `ABOUT` 表

```js
const ABOUT = {
  'whisper-small': {...}, 'whisper-large-v3-turbo': {...}, 'birefnet-lite': {...},
  /* 新增 */
  'ace-step-1.5-turbo': { kind: 'music', name: 'ACE-Step 1.5 Turbo', by: 'ACE-Step', site: 'github.com/ace-step', license: 'Apache-2.0', memoryMb: 2600 },
  'stable-audio-3-small-sfx': { kind: 'sfx', name: 'Stable Audio 3 Small', by: 'Stability AI', site: 'stability.ai', license: 'Stability AI Community License', memoryMb: 1600 },
};
```
- `kind` 的类型注解要扩：`'asr' | 'cutout'` → `'asr' | 'cutout' | 'music' | 'sfx'`（`:23` 的 `@typedef`）。
- `memoryMb` 用实测值：ACE-Step 峰值 RSS 2602MB → 填 **2600**；Stable Audio 1.57GB 权重 → 填 **1600**。

### 6.3 `providers/local.mjs` 的 `ALL` 表
见 §5.4。**两个表必须同步扩**，否则会出现「装了但 provider 看不见」或「provider 报没有模型」。

### 6.4 ⚠️ 最容易踩的坑：`usable()` 与 `localModelsChanged()` 的联动

`providers/local.mjs:27-32` 的 `usable()` 按 kind 过滤「已装且开着」的模型；`providers/index.mjs:109-118` 的 `localModelsChanged()` 在模型状态变化后把 `settings.use` 里指向 `local` 但 `local` 已不能做的 verb 删掉。

**扩了 kind 之后必须验证**：
1. `asr` / `cutout` 两个既有能力**完全不受影响**（这是本任务最容易踩的坑）。
2. `sfx` / `music` 出现在 Settings → Services 的「用什么做音效/音乐」下拉里。
3. 用户把音乐模型关掉后，`use.music` 会正确回落到别的 provider 或被清掉。
4. `localModelsChanged()` 里 `if (!providerKey(local, next))` 的分支**不能**因为多了 kind 而误判 —— `providerKey` 对 `local` 的判定走 `provider.ready?.()`。

**回归命令**（必须全绿）：
```powershell
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/server/*.test.mjs" "D:/HHAiStudio/packages/openfilm/studio/server/providers/*.test.mjs"
```

---

## 7. 阶段 A-6：AI 生成入口的前端契约（供批次 B 使用）

### 7.1 新增 API

| 方法 | 路径 | 请求体 | 响应 |
|---|---|---|---|
| POST | `/api/local-models/generate` | `{ verb: 'sfx' \| 'music', prompt: string, seconds?: number, out?: string, seed?: number, model?: string }` | `{ files: [{ path, bytes? }], index: [...], receipt: {...} }` |
| GET | `/api/sfx-library` | query: `offset, limit, q, folder, tag` | `{ version, roots, items, total }` |
| GET/POST/DELETE | `/api/sfx-library/roots[...]` | — | `{ roots }` |
| POST | `/api/sfx-library/scan` | — | `{ started: true }` |
| GET | `/api/sfx-library/file?path=` | — | 音频流 |
| GET | `/api/sfx-library/peaks?id=` | — | 峰值 JSON |

### 7.2 「我的生成」列表

- 现有 Saved 列表 API：`GET /api/saved/files`（`server.mjs:387`）返回 `{ files, folders, ... }`
- 「我的生成」= 其中 `path` 以 `saved/generated/` 开头的项
- **不需要新 API**，前端过滤即可。

---

## 8. 阶段 B-1：音效库面板（前端）

### 8.1 新增目录

```
packages/openfilm/studio/ui/src/components/library/sfx/
  LibraryPanel.tsx          ← 面板外壳（入口）
  LibrarySidebar.tsx        ← 文件夹树 + 快捷视角
  LibraryToolbar.tsx        ← 搜索 + 筛选
  LibraryInspector.tsx
  FilterPopover.tsx
  FolderTreeRow.tsx
  AssetInspector.tsx
  AudioCard.tsx
  AssetRow.tsx
  AssetCover.tsx
  VirtualList.tsx
  LazyWaveform.tsx
  library.css
  inspector.css
  lib/
    libraryFilter.ts + .test.ts
    libraryOrder.ts  + .test.ts
    query.ts         + .test.ts
    assetFolderTree.ts + .test.ts
    assetMeta.ts     + .test.ts
    similarity.ts
    peaksLoader.ts   + .test.ts
    api.ts           ← 新增：本面板自己的 fetch 封装
```

### 8.2 移植原则

- **纯函数连同测试一起搬**，测试文件里的断言也要一起改（路径、类型可能不同）。
- 源仓这些 `.tsx` 依赖源仓的 `store/studio`、`drag/dragStore`、`components/ui/Kit`、`components/icons` —— **这些依赖要剥离**，替换成目标仓的等价物（`@/lib/*`、`components/library/AudioList.tsx` 的 `SoundRow`/`MusicCard`、`lucide-react` 图标）。
- 源仓是 React + 自研 Kit；目标仓同样是 React + Tailwind + lucide-react。**视觉上靠目标仓的 CSS 变量**（`--text`、`--text-muted`、`--text-faint`、`--border`、`--accent`、`--bg-field`、`--bg-hover`、`--bg-pressed`、`--ok`、`--err`）。

### 8.3 性能铁律（**必须遵守**）

1. **面板不整份持有列表** —— 服务端窗口化分页（`offset`/`limit`）+ `VirtualList`。
2. **面板关闭时释放数据**（源仓 `QtPanelRoot.tsx:130-135` 的教训：三个面板各载一份 = 白吃内存）。
3. **波形按需加载** —— `LazyWaveform` 滚进视口才拉 peaks，且走**分片**（源仓 `peaksLoader.ts` 的三个能力：**中断 / 暂停 / 插队**优先级队列 —— 快速滚动时按需重排加载顺序，别让已经滚出屏幕的项占着通道）。
4. 源仓 `peaksLoader.ts` 的注释里的设计依据值得照抄：
   > 波形是可弃置重建的派生缓存，不塞主库全量加载。

### 8.4 入口挂载（`LibraryDrawer.tsx`）

| 位置 | 改动 |
|---|---|
| `:36` | `type Category = ... \| 'sfx'` |
| `:39` | `CATEGORIES` 加 `'sfx'`（**放在 `'sound'` 后面** —— 用户看到「音效（发布库）」紧邻「本地音效」最自然） |
| `:564-571` 的分支区 | 加 `cat === 'sfx'` 的渲染分支 → `<SfxLibraryPanel />` |
| 图标 | `components/library/icons.tsx` 的 `CategoryIcon` 要给 `'sfx'` 一个图标（用 lucide 的 `FolderAudio`/`Library` 之类） |

> `CATEGORIES` 是**用户可排序**的（`lib/library-categories.ts` 的 `arrangedCategories`），新增分类会自动出现在 Settings → Advanced 的分类排序里。**这是好事，不用额外处理。**

### 8.5 把音效拖进项目

用目标仓现成的导入机制：
- 前端：`@/lib/resource-drag` 的 `setResourceDragData` / `dragPicture`（`LibraryDrawer.tsx:21` 已 import）
- 后端：`studio/server/files.mjs:608` 的 `bringIn(root, into, paths, mode, {...})`

> 源仓的 `library-store.cjs` **不负责导入**（它是只读的索引），导入是另一个通道。**照这个分工做**：索引只读，导入走 `files.mjs`。

---

## 9. 阶段 B-2：AI 生成面板

### 9.1 替换 `music` 页签的空态（`LibraryDrawer.tsx:569-570`）

现有：
```tsx
: cat === 'music' ? <Empty icon="music" text={t('assetDrawer.musicSoon')} action={askMusic ? t('assetDrawer.musicMake') : undefined}
  onAction={() => askMusic?.({ text: t('assetDrawer.musicAsk'), refs: [] })} />
```

改成：**优先**显示「用本地模型生成」按钮（本地模型可用时），**否则**保留原来的 agent 入口。

> ⚠️ 不要删掉 `askMusic` 通路 —— 装了本地模型的人用本地，没装的人仍然要走 agent。**两个入口并存。**

### 9.2 新增 `components/library/sfx/AiGeneratePanel.tsx`

参数表单：
| 字段 | 说明 |
|---|---|
| 提示词 | 必填 |
| 时长（秒） | 音效 0.5–30；音乐 3–600 |
| 歌词 | 音乐可选（ACE-Step / Yue2） |
| 风格标签 | 音乐可选（Yue2 **必填**） |
| 种子 | 可选，留空随机 |
| 步数 | 可选，默认 8（turbo 上限 8） |
| 模型 | 下拉（`ace-step-1.5-turbo` / `stable-audio-3-small-sfx`），带显存提示 |

### 9.3 进度状态（**不要假进度条**）

源仓 ThinkSound **没有逐步生成进度**，只有服务状态轮询。CLI 模式同理。

**用阶段化状态**（对照 `audiocpp_cli --log` 打印的阶段）：
```
准备模型 → 加载权重 → 推理中 → 写出文件 → 完成
```
其中「加载权重」最长（ACE-Step 5.76GB），UI **必须**能显示「正在加载模型，首次会慢一些」。

**冷启动提示**：CUDA 构建首次要额外背上 ~50s 的 CUDA DLL 加载（实测 51.4s vs 热态 1.8s）。这个时间落在「准备模型」阶段里，UI 要能说明「首次启动引擎较慢」。

**RTF ≈ 4 的现实**：ACE-Step 30 秒音乐要等约 2 分钟。UI 要给出**预估时间**（`seconds × 4`），并允许**取消**（取消要真的杀掉子进程 —— `execFile` 的 `signal` 已支持）。

> 参考：Stable Audio 的 RTF 是 **0.36**（3 秒音频 1.08s），音效基本是即时返回的。**只有音乐慢**，UI 可以按 kind 给不同的等待预期。

### 9.4 `settings.local.kinds` 词条扩（5 语言包）

`packages/openfilm/studio/ui/src/i18n/{en,zh-CN,ja,ko,es}.ts`：
```ts
kinds: { asr: '...', cutout: '...', music: 'Music', sfx: 'Sound effects' },
```
> `LocalModels.tsx:16` 的 `KIND_ICON` 也要加两个图标（lucide：`Music`、`AudioWaveform` 之类）。
> `LocalModels.tsx:75` 那行 `LOCAL_KINDS.filter(...)` **不用改** —— 新 kind 自动出现分组。

### 9.5 `packages/openfilm/src/library-search.mjs:323-340`

`LIBRARY_VERBS` 里 `music-search` / `sfx-search` 的 `makes` 字段目前是 `'music'` / `'sfx'`（指向 agent 用外部 provider 生成）。**可选**：把 `makes` 的语义指向本地生成。

> 这一处**改动风险较高**（影响 `openfilm get` 的帮助文案与 agent 行为）。**本任务可以不改**，但改了要同步 5 语言包与 `get.mjs` 的相关测试。**建议先不改**。

---

## 10. 验收标准

### 10.1 静态检查

```powershell
# 1. 新增/修改的文件清单符合预期
git -C D:\HHAiStudio status --short

# 2. 三个 kind 表都扩了（ABOUT / ALL / LOCAL_KINDS）
Select-String -Path D:\HHAiStudio\packages\openfilm\studio\server\local-models.mjs -Pattern "music|sfx"
Select-String -Path D:\HHAiStudio\packages\openfilm\studio\server\providers\local.mjs -Pattern "music|sfx"
Select-String -Path D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\local-models.ts -Pattern "music|sfx"

# 3. 没有把 Rust / Qt / 权重搬进来
Get-ChildItem D:\HHAiStudio -Recurse -Include *.gguf,*.ckpt,*.pth,*.safetensors -ErrorAction SilentlyContinue | Measure-Object
# 期望：0

# 4. 没有硬编码 F:\ 路径（除了集中的候选根目录配置）
Select-String -Path D:\HHAiStudio\packages\openfilm\src\*.mjs,D:\HHAiStudio\packages\openfilm\studio\server\*.mjs -Pattern 'F:\\\\?HHAiAudio'
# 期望：只在「候选根目录 / 引擎探测」的那一两个文件里出现

# 5. 5 语言包词条同步
Select-String -Path D:\HHAiStudio\packages\openfilm\studio\ui\src\i18n\*.ts -Pattern 'kinds: \{'
# 期望：5 个文件都有 music / sfx
```

### 10.2 构建

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
Set-Location D:\HHAiStudio
npx --yes pnpm@9.15.9 install --frozen-lockfile
npx --yes pnpm@9.15.9 --filter openfilm build:ui
npx --yes pnpm@9.15.9 --filter @openfilm/desktop build:shell
```
两个都必须是 **exit 0**。

### 10.3 回归测试（**必须全绿，不能只看「大部分通过」**）

```powershell
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/src/*.test.mjs"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/server/*.test.mjs" "D:/HHAiStudio/packages/openfilm/studio/server/providers/*.test.mjs"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/apps/desktop/src/*.test.mjs" "D:/HHAiStudio/apps/desktop/scripts/*.test.mjs"
```

> **UI 测试的 glob 注意**（`packages/openfilm/package.json` 的 `test` 脚本）：
> `studio/ui/src/editor/*.test.ts studio/ui/src/lib/*.test.ts studio/ui/src/components/*.test.ts`
> —— 是**单层目录**，不是 `**` 递归。所以新面板的测试若放在
> `studio/ui/src/components/library/sfx/lib/*.test.ts`，**默认的 test 脚本不会跑到它**。
> → 两种处理：① 把新测试放到 `studio/ui/src/lib/` 或 `studio/ui/src/components/` 下；
> ② 在 `packages/openfilm/package.json` 的 `test` 脚本里补上新的路径。
> **推荐 ②**（更整齐），但**别忘了改**，否则「测试全绿」是假的。

也可以直接跑整包（会带上 UI 测试）：
```powershell
Set-Location D:\HHAiStudio\packages\openfilm
node --test --test-concurrency=1 --test-timeout=600000 src/*.test.mjs scripts/*.test.mjs studio/*.test.mjs studio/server/*.test.mjs studio/server/providers/*.test.mjs studio/ui/src/editor/*.test.ts studio/ui/src/lib/*.test.ts studio/ui/src/components/*.test.ts
```
（注意：`Set-Location` 后再写文件会被安全策略拦，**先写文件再切目录**。）

**已知基线失败（与本任务无关，别去追）**：
- `packages/openfilm/src/look.test.mjs` 的 ProRes 截图用例：全量套件里 fail、单跑 PASS
- `studio/server/stage.test.mjs` 的字体度量 4 条：基线日志里同样失败，环境固有
> ⚠️ **改完断言必须单文件单跑验证** —— 全量套件里 PASS 不代表断言正确（前序测试的 `OPENFILM_HOME` 会掩盖）。

### 10.4 实机验证

```powershell
# 启动
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build

# 健康检查（key 从 run.json 取）
$run = Get-Content (Join-Path $env:USERPROFILE '.hhai-studio-dev\run.json') -Raw | ConvertFrom-Json
Invoke-WebRequest ($run.origin + '/api/health') -UseBasicParsing
Invoke-WebRequest ($run.origin + '/api/local-models') -Headers @{ 'x-studio-key' = $run.key } -UseBasicParsing
Invoke-WebRequest ($run.origin + '/api/sfx-library?limit=10') -Headers @{ 'x-studio-key' = $run.key } -UseBasicParsing
```

**必查项**：

| # | 检查 | 判定 |
|---|---|---|
| A1 | 素材界面出现「本地音效」分类，点开是空态 + 「加一个音效目录」按钮 | 实机 |
| A2 | 加一个含 ≥1000 个音频文件的目录 → 扫描成功、索引建立 | 实测（用 `F:\HHAiAudio` 下的音乐目录试） |
| A3 | 重复扫描**幂等**（不重复建索引） | 实测 |
| A4 | 面板滚动流畅，内存不随条数线性增长（虚拟列表生效） | 实测 |
| A5 | 波形按需加载、分片正确 | 实测 |
| A6 | 音效拖进项目 → 落 `assets/` | 实测 |
| A7 | AI 音效生成成功 → 落 `assets/audio/sfx/*.wav`，时间线上可播 | 实测 |
| A8 | AI 音乐生成成功 → 落 `assets/audio/music/*.wav`，时间线上可播 | 实测 |
| A9 | 「我的生成」列表能看到历史生成物，可再次取用 | 实测 |
| A10 | Settings → Local services 能看到新模型、能开关、能卸载 | 实机 |
| A11 | 模型缺失时**明确报错**（不静默失败）：提示权重不在本机 + 去哪下载 | 实测 |
| A12 | 显存不足 / 后端不兼容时**明确报错**（不是崩溃无提示） | 实测 |
| A13 | CLI 失败时 stderr 关键行透出来 | 实测 |
| A14 | **asr / cutout 既有能力无回归** | `node --test` 全绿 + 实机各跑一次 |
| A15 | 发布库（`/api/library`）**未被写入** | 实测 |

### 10.5 AI 生成的命令行自测（不经 UI，先跑通）

```powershell
# 音效（CUDA 构建）
& 'F:\HHAiAudio\deps\audio.cpp\cuda12.4\audiocpp_cli.exe' --task gen --family stable_audio `
  --model 'F:\HHAiAudio\deps\audio.cpp\gguf\stable-audio-3-small-sfx-q8_0.gguf' --backend cuda `
  --text 'a heavy metal impact hit' --duration-seconds 3 --out "$env:TEMP\sfx.wav" --metrics
# 期望：exit 0，$env:TEMP\sfx.wav 存在（约 529KB，44.1kHz 立体声）
#   首次 wall_ms ≈ 51000（CUDA DLL 冷加载）；第二次 ≈ 1100（rtf 0.36）

# 音乐（**只能用 CUDA 构建**，Vulkan 构建必崩 0xC0000005）
& 'F:\HHAiAudio\deps\audio.cpp\cuda12.4\audiocpp_cli.exe' --task gen --family ace_step `
  --model 'F:\HHAiAudio\deps\audio.cpp\gguf\ace-step-1.5-turbo-q8_0.gguf' --backend cuda `
  --text 'cinematic synth pop with clear vocals, wide drums' `
  --lyrics '[Verse] we follow every spark across the wire [Chorus] we are singing over waves' `
  --duration-seconds 10 --out "$env:TEMP\music.wav" --metrics
# 期望：exit 0，$env:TEMP\music.wav 存在（约 1.9MB，48kHz 立体声），wall_ms ≈ 40000，rtf ≈ 4.06

# 权重扫描自测（Node 侧）
node -e "import('D:/HHAiStudio/packages/openfilm/studio/server/sfx-weights.mjs').then(m=>console.log(m.scanLibrary('F:/HHAiAudio/HHSFXMX')))"
# 期望：列出 6 个权重，family 分别为 ace_step / controlfoley / stable_audio / yue2×3
```

---

## 11. 边界与注意事项

### 11.1 不要动的东西

| 不动 | 原因 |
|---|---|
| `providers/contract.mjs` | `Verb` 已含 `sfx`/`music` |
| `providers/index.mjs:52` 的 `USE_VERBS` | 已含 `music`/`sfx` |
| `studio/server/library.mjs` | 发布库只读，生成物不进发布库 |
| `packages/openfilm/src/local-models.mjs` 的下载机制 | 机制与 kind 无关，原样复用 |
| `providers/local.mjs` 的 asr / cutout 分支 | 既有能力，零改动 |
| `F:\HHAiAudio` 全部 | **只读参考仓** |
| `D:\HAIStudio\Openfilm1` | **只读** |
| `openfilm` 系列的内部标识符 | 产品口径：内部标识符保留到后续阶段 |

### 11.2 编码与行尾

- 目标仓：**UTF-8 无 BOM + LF**。
- **保持每个文件原有的编码与行尾**，新文件用 UTF-8 无 BOM + LF。

### 11.3 已知风险与对策

| # | 风险 | 级别 | 对策 |
|---|---|---|---|
| RK1 | **Vulkan 构建对 ace_step 必崩**（0xC0000005） | **高** | 引擎探测**优先 CUDA 构建**；捕获异常退出码并给「换引擎或换家族」的人话提示 |
| RK2 | **RTF ≈ 4**（音乐），30 秒音乐要等 2 分钟 | **高** | 阶段化进度 + 预估时间 + 可取消；不承诺速度 |
| RK2b | **CUDA 冷启动 ~50s**（DLL 加载），用户会以为卡死 | 中 | 常驻 engine 进程复用；UI 明示「首次启动引擎较慢」 |
| RK2c | 每次生成都新开进程 → 每次都付冷启动成本 | 中 | 见 RK2b；至少要做到「同一次 Studio 会话内复用已加载的引擎」 |
| RK3 | `peak_footprint_mb=12921`（windows_commit） | 中 | **不同时常驻两个模型**；一次只跑一个 |
| RK4 | 权重 7.5GB 进不了发布库 | 中 | 走「本地权重扫描」的第二类模型（§6.1），不进 git |
| RK5 | 源仓 `clap.cjs:48-51` 有硬编码路径 `F:/SFXAi/ai-service/.venv/...` | 中 | **本任务不移植 CLAP 检索**；若移植，所有硬编码路径改环境变量 |
| RK6 | 源仓 `library-store.cjs` 是 CommonJS 且带 electron 依赖 | 低 | 机械改写 `.mjs`；`appDir` → `sharedHome()`；**不要搬 `electron-stub.cjs`** |
| RK7 | 面板整份持有列表 → 内存爆炸 | 中 | 服务端窗口化 + 虚拟列表 + 关闭即释放 |
| RK8 | 路径穿越（音效库文件流） | **高** | 只允许读 `roots.json` 登记的根目录下的文件；用 `belongsToRoot` 的语义 |
| RK9 | 扩 kind 后 `usable()` / `localModelsChanged()` 联动出错 | 中 | 回归 asr/cutout；专测「关掉音乐模型 → `use.music` 回落」 |
| RK10 | i18n 只改了 en，5 语言包不同步 | 中 | 每个新增词条 5 语言包同步（`en/zh-CN/ja/ko/es`） |

### 11.4 PowerShell 5.1 注意事项

- 不支持 `&&` / `||`，用分号 + 显式检查 `$LASTEXITCODE`。
- `Join-Path` 不接受数组 ChildPath，要嵌套调用。
- `Get-Content` 读无 BOM UTF-8 会乱码 → 加 `-Encoding UTF8`。
- 写文件用 `Set-Content -Encoding UTF8` 会加 BOM → **优先用编辑工具改文件**。

---

## 12. 完成后请报告

请按以下格式回报（**中文**）：

1. **改了什么**：按「后端 / 前端 / 配置 / 测试」分组，列出文件路径与一句话说明。
2. **实测结果**：把 §10.4 的 A1–A15 逐条给出「通过 / 失败 / 未测」+ 证据（命令输出片段、API 响应、日志行）。
3. **AI 生成的性能数据**：音效与音乐各跑一次，报告 `wall_ms`、`rtf`、输出文件大小与采样率。
4. **回归结果**：四条 `node --test` 命令各自的「总数 / 通过 / 失败」；**已知基线失败要单独标注**，不要混进你的失败里。
5. **没做的部分**：明确列出哪些没做、为什么。
6. **新发现的风险**：执行过程中发现的、本文档没写的问题。
7. **建议的后续**：二期该做什么（HTTP 常驻模式、SSE 进度、CLAP 语义检索、ControlFoley 等）。

> **不要提交 git**（除非明确要求）。**不要改源仓 `F:\HHAiAudio`**。
