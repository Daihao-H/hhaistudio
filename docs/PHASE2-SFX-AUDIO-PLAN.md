# 阶段2 执行方案 · 音效库 / AI音效 / AI音乐本地模型 + 画布隐藏 + 外链下线

> ## ⚠️ 命名澄清（2026-11-17 · 产品文档）
>
> **本文件标题里的「阶段2」指的是「本机音频能力线」（音效库 / AI 音效 / AI 音乐 / 隐藏画布 / 外链下线），不是「服务解耦」。**
> - **服务解耦线**（`docs\PHASE2-SERVICE-DECOUPLING.md`，也曾被称作「阶段2」）已由业务方 2026-11-16 决定**暂缓、不立项**，口径见权威文件 `docs\brand-scope\BRANDING-SCOPE.md` §3.1 与 §4。
> - **本文件属于本机能力线，不受该暂缓影响**；本文件内容**保留为历史依据，不删除、不改写**。
> - **当前口径与落地状态以权威口径文件为准** —— 见 `docs\brand-scope\BRANDING-SCOPE.md` **§2.6「音频域（本机音频能力线）」**（业务方 2026-11-17 拍板的四大类、页签主/次结构、产物落点、离线无 key 原则、模型与引擎来源、完成度三态与待补项）；**音频域的详细方案文档由架构师按该口径产出（待补）**。
> - 本文件写于 2026-11-16，其中若干结论已被业务方 2026-11-17 的拍板取代（例如素材库音乐/音效页签改为「主 tab = AI」、新增 AI 语音复刻与文字转语音），**以权威口径文件 §2.6 为准**。

> 制定时间：2026-11-16
> 目标仓库：`D:\HHAiStudio`
> 源参考仓：`F:\HHAiAudio`（15 个子仓，只读）
> 依据：产品 2026-11-16 拍板的三项决策（下表「已定口径」一节）
> 阶段1 状态：**已完成并验收通过**（核心检查 40 项：39 PASS / 0 FAIL / 1 WARN，退出码 0）

---

## 0. 一句话结论

三件事的技术路径都已探明、可行性已实测：

| # | 事项 | 路径 | 可行性 | 工作量 |
|---|---|---|---|---|
| 1 | 去掉上游官网外链 | 删 2 处定义 + 3 处消费点 | **零风险**（无悬空引用） | 0.5 人日 |
| 2 | 本地音效库（扫描用户音效目录建索引） | 移植源仓 `library-store` + `media-files` 到 Node 侧，新增独立存储面 | 中 | 6–8 人日 |
| 3 | AI音效 + AI音乐本地模型 | `audiocpp_cli.exe` / `audiocpp_server.exe` 出口，**不需要 Rust** | **已实测可用** | 8–10 人日 |
| 4 | 隐藏画布（只隐藏 UI 入口） | 关 5 个前端入口 | 低 | 1 人日 |

**最大的一块（#3）的关键发现**：`F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe` 与 `audiocpp_server.exe` 自带 **HTTP/SSE 接口**，目标项目（Electron+Node）**无需移植任何 Rust 代码**，只要 `spawn` 进程 + 打 `POST /v1/tasks/run` 即可获得与源仓同等的音乐/音效生成能力，且自带模型常驻上限、空闲自动卸载、最低空闲显存保护三个护栏。

---

## 1. 已定口径（业务方 2026-11-16 拍板）

| # | 决策点 | 拍板结果 |
|---|---|---|
| D1 | 「方案音效库」是什么 | **本地音效库**：扫描用户自己的音效目录建索引（源仓 6.5 万条那套），不是「预制包(Preset)」 |
| D2 | AI 生成物落到哪 | **落项目 `assets/`，并自动进「我的生成」列表，不进发布库** |
| D3 | 画布隐藏程度 | **只隐藏 UI 入口，保留后端与代码**（便于将来恢复） |
| D4 | 上游官网外链 | **不做保留接口**，本阶段下线 |

> D2 的连带影响：目标项目的素材库 `libraryIndex()` 是**只读**的（`packages/openfilm/studio/server/library.mjs:27` 明确「Nothing here is ever written」）。既然生成物不进发布库，就**不需要**给只读库加写入能力 —— 这是 D2 带来的最大减负。原方案里「改造 libraryIndex 支持写入」的最大一块工作**取消**。

---

## 2. 事实基础（已实测，非推测）

### 2.1 目标项目现状（`D:\HHAiStudio`）

| 事实 | 位置 | 对方案的意义 |
|---|---|---|
| 素材库界面 = `LibraryDrawer`，12 个分类页签 | `packages/openfilm/studio/ui/src/components/library/LibraryDrawer.tsx:36-46` | 新增的音效库作为**独立面板**挂进素材界面（用户明确要求「可新建 ui 窗口」） |
| 素材库 `sound` / `music` 页签已有 UI | 同上 `:572-579`（SoundRow 列表）/ `:580-587`（MusicCard 网格） | 新面板的同类 UI 有现成参考 |
| 素材库索引**只读** | `studio/server/library.mjs:27`、`:230-248` | D2 下无需改动 |
| 本地模型 = 下载器 + 状态机，**只有 asr/cutout 两种** | `packages/openfilm/src/local-models.mjs`（172 行） | AI音效/AI音乐沿用同一机制，扩 kind 即可 |
| 模型的 kind 硬编码在服务端常量 | `studio/server/local-models.mjs:27-31`（`ABOUT`）、`providers/local.mjs:21-24`（`ALL`） | 两张表都要扩，否则「装了但看不见」 |
| **已有 `Local services` provider** | `studio/server/providers/local.mjs:52-97` | AI音效/AI音乐的**天然插槽**：provider → run → 产物落 `assets/` |
| 契约层已有 `sfx` / `music` 两个 Verb | `studio/server/providers/contract.mjs:28` | 无需扩契约 |
| `local-run.mjs` 只有 asr/cutout 两个 runner | `packages/openfilm/src/local-run.mjs:12-25` | 需加 sfx/music runner |
| 生成物落点：provider 走 `landing()` → `assets/` | `providers/common.mjs` | 与 D2 一致，无需新机制 |
| 「我的」存储层 = Saved（`~/.hhai-studio/Saved`） | `packages/openfilm/src/locations.mjs:67`、`studio/server/saved.mjs:60-64` | 「我的生成」列表的落点 |
| 素材库有 `mediaScope: 'project' | 'saved'` 切换 | `LibraryDrawer.tsx:99`、`:461-462` | 「我的生成」作为 Saved 的一个子区 |
| `music` 页签当前是**空态**，生成入口走 agent | `LibraryDrawer.tsx:569-570`（`assetDrawer.musicSoon`） | AI音乐要替换的正是这里 |

### 2.2 源仓现状（`F:\HHAiAudio`）

| 事实 | 位置 | 结论 |
|---|---|---|
| **「方案音效库」在源仓无同名模块** | 全 renderer 搜「方案」仅 3 处注释命中 | D1 拍板的「本地音效库」= 源仓 `LibraryPanel` + `library-store` 那套 |
| 本地音效库 = 用户磁盘音效的索引（6.5 万条） | `HSFX/electron/lib/library-store.cjs:1-25` | **可移植**（纯 Node） |
| 索引落盘结构 | `library-store.cjs:5-12`（assets/tags/ai-tags/analyses/failures/roots + `detail/00.json…ff.json`） | 照抄结构 |
| **peaks 不塞进 analyses.json 的理由** | 同上 `:17-21`：6.5 万条波形 66.7MB，JSON 数字数组膨胀到 400MB+，故 base64 分 256 片 | 移植时必须保留这个设计 |
| 全文检索用**线性扫描**而非 FTS5 倒排 | 同上 `:23-25`：6.5 万条约 20–50ms | 照抄，省掉倒排表与重建风险 |
| 窗口化分页（**不整份持有列表**） | `haisfx-library.slint:4-11` | 移植为 React 虚拟列表 |
| 非素材库面板关闭全量库加载 | `HSFX/src/renderer/QtPanelRoot.tsx:130-135` | 必保留 |
| **AI 音效 = ThinkSound（Python gRPC）** | `HSFX/ai-service/proto/thinksound.proto:12-78`（Health/Generate/Unload 三方法，返回 WAV 字节） | 契约可照抄；Node 侧代理**已写好** |
| Node 侧 gRPC 代理（零依赖，手写 protobuf） | `HSFX/electron/commands/_media-thinksound.cjs:1-10` | **可直接移植** |
| AI 音效落点：生成 → 落盘 → 注册素材 → 落时间轴 | `HSFX/src/renderer/panels/TimelinePanel.tsx:2266-2300` | 四步语义照抄 |
| **AI 音乐 = Rust 进程内 FFI** | `haisfx-concat/src/crates/concat-audiocpp/src/engine.rs` | 不可移植 → 走 CLI/HTTP 出口 |
| **audio.cpp 自带 HTTP 服务** | `deps/audio.cpp/audiocpp_server.exe --help` | **本次移植的命门** |
| 权重枚举规则 | `haisfx-concat/src/crates/concat/src/audio_gen.rs:726`（`scan_weights`）/ `:894`（`scan_library`） | 照抄规则，Node 重写 |
| 家族识别靠文件名 needle | 同上 `:998-1006` | 照抄 |
| 显存准入（Rust NVML FFI） | `concat-audiocpp/src/vram.rs`（42KB） | **可省** —— server 已内置 `--min-free-memory-mb` |

### 2.3 本次会话的实测证据

| 实测 | 结果 |
|---|---|
| `audiocpp_cli.exe --list-loaders --json` | exit 0，返回 ~130 个 loader。**`ace_step`（音乐）、`stable_audio`（音效）、`controlfoley`（视频条件音效）、`yue2`（音乐）全部在列**，且都标注 `api_endpoints: ["/v1/tasks/run"]` |
| `audiocpp_server.exe --help` | exit 0，端点齐全：`GET /health`、`GET /v1/models`、`GET /v1/recipes`、`POST /v1/models/load`、`POST /v1/models/unload`、`POST /v1/tasks/run`、`POST /v1/tasks/batch`、`POST /v1/tasks/stream`（SSE）、`POST /v1/recipes/run`；护栏参数 `--max-loaded-models` / `--idle-unload-ms` / `--min-free-memory-mb` / `--busy-timeout-ms` |
| `audiocpp_server.exe` 直接启动 | **失败**：`missing required --config argument`（HTTP 模式需 server.json；Rust 侧走 FFI 不用 HTTP）→ **方案改用 CLI 为主、HTTP 为可选**（见 §5.3） |
| GPU | `NVIDIA GeForce RTX 2060, 12288 MiB`（已用 1053 MiB） |
| 权重 | `ace-step-1.5-turbo-q8_0.gguf` 5.76GB、`stable-audio-3-small-sfx-q8_0.gguf` 1.57GB、`controlfoley-large-44k-q8_0.gguf` 11.69GB、`yue2-3b-{q4,q8_0}.gguf` 2.48/3.97GB + VAE 0.25GB，**全部在位** |

---

## 3. 任务一：下线上游官网外链（0.5 人日）

**目标**：不留任何指向上游主站的入口；不留悬空常量。

| # | 文件 | 改动 |
|---|---|---|
| 1.1 | `packages/openfilm/studio/ui/src/components/settings/SettingsModal.tsx:38-43` | 删除 `LINKS` 常量 |
| 1.2 | 同上 `:174-178` | 删除 `LINKS.map(...)` 渲染块 |
| 1.3 | 同上 `:5-6` | 头部注释「where OpenFilm lives: its code, the examples and the website」同步删除 |
| 1.4 | `packages/openfilm/studio/ui/src/lib/product-links.ts:4-8` | 删除 `PRODUCT_LINKS` 常量。**保留** `communityChannels` / `CREATOR_CHANNELS` / `CREATOR_HANDLE`（`AppMenu.tsx:8` 在用） |
| 1.5 | `packages/openfilm/studio/ui/src/components/AppMenu.tsx:161-162` | 删除 feedback / star 两行（引用了 `PRODUCT_LINKS`） |
| 1.6 | 同上 `:8` | import 改为只取 `communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE` |
| 1.7 | `packages/openfilm/studio/ui/src/i18n/{en,zh-CN,ja,ko,es}.ts` | 清理死词条 `settings.links.{github,examples,site}`、`appMenu.feedback`、`appMenu.star`（先实测 `t()` 缺词条回退行为再决定是否删） |

**验收**：
- 全仓 grep `openfilm.dev` / `github.com/openfilm` → 用户可见面 0 处（内部标识符与真实服务地址按口径 ③ 保留，见 §7）
- `build:ui` exit 0；Settings 底部无链接、App 菜单无 feedback/star
- 回归：`node --test` 跑 `packages/openfilm/studio/ui/src` 全部测试

> **注意**：`PRODUCT_LINKS.docs`（`openfilm.dev/docs/`）**本来就无任何消费方**（全仓 grep 仅 4 处命中：定义 + import + feedback + github），删除零风险。

---

## 4. 任务二：本地音效库（扫描用户音效目录建索引）（6–8 人日）

### 4.1 定位

在**素材界面里新建一个独立面板**（用户明确要求「素材界面里可新建 ui 窗口」），面板内是用户自己音效目录的索引，与现有「发布库」并列而非混在一起。

### 4.2 后端：新增一个独立存储面（**不污染现有 library**）

新增 `packages/openfilm/studio/server/sfx-library.mjs`（照抄源仓 `library-store.cjs` 的结构与决策）：

```
<sharedHome>/sfx-library/
  assets.json       { assetId: { id, name, path, kind, duration, meta, createdAt, size, mtime } }
  tags.json         { assetId: ["标签", ...] }
  analyses.json     { assetId: { duration, sampleRate, channels, rms, peakOffset, analyzedAt } }
  failures.json     { assetId: { error, failedAt } }
  roots.json        [{ path, recursive, lastScanAt, lastRootMtime, createdAt }]
  detail/00.json … ff.json   { assetId: { peaks: base64(f32) } }
```

**必须照抄的三个设计决策**（源仓 `library-store.cjs:17-25` 的注释已说明理由）：
1. **peaks 不进 analyses.json** —— 6.5 万条波形 66.7MB，JSON 数组会膨胀到 400MB+；base64 分 256 片，按需读片
2. **全文检索用线性扫描，不用 FTS5 倒排** —— 6.5 万条约 20–50ms，省掉倒排表与 80 分钟级重建风险
3. **增量扫描** —— `roots.json` 记 `lastRootMtime`，目录没变则跳过

移植清单（照抄 `.cjs` → `.mjs` 机械改写）：

| 源 | → 目标 | 说明 |
|---|---|---|
| `HSFX/electron/lib/library-store.cjs` | `packages/openfilm/studio/server/sfx-library.mjs` | 主存储 |
| `HSFX/electron/lib/json-store.cjs` | `packages/openfilm/studio/server/lib/json-store.mjs` | JournaledMap/JsonFile |
| `HSFX/electron/lib/media-files.cjs` | `packages/openfilm/studio/server/lib/media-files.mjs` | walkMediaFiles/isAudioPath |
| Rust `audio_gen.rs:726/894/841` | `packages/openfilm/studio/server/sfx-weights.mjs` | 权重扫描规则（Node 重写，见 §5.2） |

### 4.3 路由（挂在现有 server.mjs 路由表）

| 方法 | 路径 | 返回 |
|---|---|---|
| GET | `/api/sfx-library` | `{version, roots, items}`（分页/窗口化） |
| GET | `/api/sfx-library/roots` | 扫描根目录 |
| POST | `/api/sfx-library/roots` | 加一个根目录 |
| DELETE | `/api/sfx-library/roots/:id` | 去一个根目录 |
| POST | `/api/sfx-library/scan` | 立即扫描（后台任务，进度事件） |
| GET | `/api/sfx-library/file?path=` | 文件流（试听） |
| GET | `/api/sfx-library/peaks?id=` | 波形峰值（分片） |

### 4.4 前端：素材界面里的新面板

新增 `packages/openfilm/studio/ui/src/components/library/sfx/`：

| 源（可照抄） | → 目标 | 说明 |
|---|---|---|
| `HSFX/src/renderer/panels/library/LibrarySidebar.tsx` | `sfx/LibrarySidebar.tsx` | 文件夹树 + 快捷视角 |
| `HSFX/src/renderer/panels/library/LibraryToolbar.tsx` | `sfx/LibraryToolbar.tsx` | 搜索 + 筛选 |
| `HSFX/src/renderer/panels/library/{FilterPopover,FolderTreeRow,LibraryInspector,AssetInspector}.tsx` | `sfx/*` | 原样 |
| `HSFX/src/renderer/components/{AudioCard,AssetRow,AssetCover,VirtualList,LazyWaveform}.tsx` | `sfx/*` | 卡片/行/虚拟列表/波形 |
| `HSFX/src/renderer/lib/{libraryFilter,libraryOrder,query,assetFolderTree,assetMeta,similarity,peaksLoader}.ts` | `sfx/lib/*` | 纯函数，**连同其 `.test.ts` 一并带**（源仓这些纯函数都有测试） |
| `HSFX/src/renderer/panels/library/library.css` | `sfx/library.css` | 样式 |

**关键约束**：面板**不能整份持有列表**（源仓 `QtPanelRoot.tsx:130-135` 的教训：三个面板各载一份 = 白吃内存）。必须用虚拟列表 + 服务端窗口化分页。

**入口**：在 `LibraryDrawer` 的侧栏新增一个入口（与现有 12 个分类页签并列），例如「本地音效」。

### 4.5 与现有素材库的关系

- 现有 `sound` 页签（发布库）**不动**
- 新面板**独立**：独立数据源、独立索引、独立存储目录
- 用户从新面板把音效**拖进项目**时，走现成的 `files.mjs` 导入机制 → 落 `assets/`

### 4.6 验收

- 扫描一个含 ≥1000 个音频文件的目录，索引建立成功、耗时可接受
- 面板滚动流畅（虚拟列表，内存不随条数线性增长）
- 波形按需加载、分片正确
- 重复扫描幂等（增量生效，不重复建索引）
- 单元测试：源仓那批纯函数测试（libraryFilter/libraryOrder/query/assetFolderTree/assetMeta）移植后全绿

---

## 5. 任务三：AI音效 + AI音乐本地模型（8–10 人日）★ 本方案的重点

### 5.1 总体形态

**不移植 Rust**。目标项目通过**子进程**调用 `audiocpp_cli.exe` / `audiocpp_server.exe`：

```
HHAIStudio UI
   │  POST /api/local-models/generate  { verb: 'sfx' | 'music', prompt, seconds, ... }
   ▼
Studio server (Node)
   │  providers/local.mjs  ← 沿用现有 Local services provider 范式
   ▼
src/local-run.mjs  ← 新增 sfx / music runner
   │  spawn audiocpp_cli.exe --task gen --family <family> --model <gguf> --text <prompt> --duration-seconds <n> --out <wav>
   ▼
audio.cpp 引擎（GPU 推理）→ WAV → 落项目 assets/audio/{sfx,music}/
   │
   └─→ 同时写入 Saved 的「我的生成」（D2）
```

### 5.2 模型管理：沿用 local-models 机制，扩 kind

`packages/openfilm/src/local-models.mjs` 的机制**完全够用**（清单 + 下载 + sha256 校验 + `.ok/.off` 状态标记 + 独立进程下载），只需扩两处硬编码：

| 文件 | 改动 |
|---|---|
| `studio/server/local-models.mjs:27-31`（`ABOUT`） | 新增 `ace-step-1.5-turbo`（kind `music`）、`stable-audio-3-small-sfx`（kind `sfx`）、`yue2-3b`（kind `music`，可选）等条目：name/by/site/license/memoryMb |
| `studio/server/providers/local.mjs:21-24`（`ALL`） | 新增 `music: [...]`、`sfx: [...]` |
| `packages/openfilm/library/local-models.json` | 新增条目 `{id, files:[{path,bytes,sha256}]}`（由 `scripts/local-models-list.mjs` 生成） |

> **注意**：`library/local-models.json`（本地模型，可安装/启停）≠ `library/models.json`（语义检索句向量模型，只用于生成向量、检索在远端）。接本地 AI 音效时**不能**用后者那套机制，否则会得到「模型下载了但检索仍走远端」的结果。

**权重来源的两种模式**（都要支持）：
- **本地已有**（本机现状）：路径扫描。照抄源仓 `audio_gen.rs:726`（`scan_weights`：只认 `.gguf`、递归深度 ≤8、跳过隐藏目录/符号链接/reparse point、**返回相对路径**）与 `:894`（`scan_library`：6 种扩展名 `gguf/pth/ckpt/pt/safetensors/onnx`、排除 venv/缓存/日志目录）；家族识别照抄 `:998-1006` 的 needle 表（`ace-step`/`ace_step`/`acestep` → `ace_step`；`stable_audio`/`stable-audio` → `stable_audio`；…）
- **从库下载**（发版给普通用户）：走 `library.mjs` 的 `fetchLibrary` + 清单 sha256 校验，与现有 Whisper/BiRefNet 同一条路

### 5.3 推理出口：CLI 优先，HTTP 可选

**实测结论**：`audiocpp_server.exe` 需要 `--config <server.json>`，而源仓走的是 Rust FFI、**没有现成的 server.json**。因此：

| 出口 | 命令 | 评价 |
|---|---|---|
| **CLI（主）** | `audiocpp_cli.exe --task gen --family ace_step --model <gguf路径> --backend cuda --text <prompt> --duration-seconds <n> --num-inference-steps <n> --seed <n> --out <out.wav>` | ✅ 实测 `--help` 与 `--list-loaders` 均 exit 0；无需额外配置；**一次调用一个任务**，模型加载/卸载由进程生命周期承担 |
| HTTP（可选，二期） | `audiocpp_server.exe --config <server.json>` + `POST /v1/tasks/run` / `POST /v1/tasks/stream`(SSE) | 端点已实测存在；**需要先造一份 server.json**（源仓没有，需按 `audiocpp.h` 的配置结构推导）→ 二期做，因为 SSE 进度是长时生成体验的关键 |

**模型常驻的取舍**（CLI 模式的代价）：每次 CLI 调用都是新进程 → 每次都要重新加载权重（5.76GB 的 ACE-Step 加载耗时可观）。三个应对：
1. **服务端常驻一个 CLI 模式的服务进程**（Node 侧 spawn 一次、复用），只把 `--text/--duration/--seed` 变化
2. 改用 HTTP 模式（`--max-loaded-models` / `--idle-unload-ms` 自带常驻与空闲卸载）—— 二期
3. 保留 `local-models.mjs` 的「模型开着/关了」语义：关的模型不加载

### 5.4 生成参数与产物落点（D2）

| 项 | 值 |
|---|---|
| 音效 | `verb: 'sfx'`、`family: 'stable_audio'`（Stable Audio 3 small，1.57GB）、`--task gen` |
| 音乐 | `verb: 'music'`、`family: 'ace_step'`（ACE-Step 1.5 turbo，5.76GB）、`--task gen` |
| 视频条件音效（可选） | `family: 'controlfoley'`（11.69GB，**超 RTX 2060 的 12GB 显存余量，需谨慎**） |
| 产物落点 | 走 `providers/common.mjs` 的 `landing()` → 项目 `assets/audio/sfx|music/` |
| 「我的生成」 | 同时写入 `savedRoot()`（`~/.hhai-studio/Saved`）下的一个 `generated/` 区，素材界面可查 |

### 5.5 前端：素材界面里的 AI 生成入口

替换 `LibraryDrawer.tsx:569-570` 现有的空态提示（当前是「音乐库正在准备中」+「让 agent 生成一段」→ 走 agent/外部 provider）：

| 改动 | 说明 |
|---|---|
| `LibraryDrawer.tsx:569-570` | `music` 页签空态 → 「用本地模型生成」按钮，调 `POST /api/local-models/generate` |
| `sound` 页签 | 同理加一个「用本地模型生成音效」入口（当前 sound 页签有发布库内容，但也可生成） |
| 新增 `components/library/sfx/AiGeneratePanel.tsx` | 参数表单：提示词、时长、步数、种子、模型选择、显存提示 |
| `components/settings/LocalModels.tsx` + `lib/local-models.ts` | `LOCAL_KINDS` 加 `music` / `sfx`，展示模型大小、显存需求、开关 |
| `packages/openfilm/src/library-search.mjs:323-340` | `LIBRARY_VERBS` 的 `music-search` / `sfx-search` 的 `makes` 提示文案改为指向本地生成 |

### 5.6 进度回传

源仓 ThinkSound **没有逐步生成进度**，只有服务状态轮询（`useAiService.ts:18-23`：15s/30s/5s 三档）。CLI 模式同理。

**建议**：CLI 模式下用**阶段化状态**而非假进度：
`准备模型 → 加载权重 → 推理中 → 写出文件 → 完成`
其中「加载权重」阶段耗时最长（5.76GB），UI 必须能显示「正在加载模型，首次会慢一些」。

### 5.7 验收

- AI音乐：在项目里生成一段 ≤30s 的 BGM，产物落 `assets/audio/music/`，可在时间线上播放
- AI音效：生成一段音效，落 `assets/audio/sfx/`，可在时间线上播放
- 「我的生成」列表能看到历史生成物，可再次取用
- Settings → Services → Local services 能看到新模型、能开关、能卸载
- 模型缺失时**明确报错**（不是静默失败）：提示权重不在本机 + 去哪下载
- 显存不足时明确报错（RTX 2060 12GB 是真实约束，ACE-Step 5.76GB 可行，ControlFoley 11.69GB 边缘）
- CLI 调用失败时把 stderr 关键行透出来（源仓 `audiocpp_cli` 的错误信息在 stderr）
- 回归：`providers/local.mjs` 的 asr/cutout 两个既有能力**不受影响**（这是本任务最容易踩的坑：`ALL` 表扩了 kind 后，`usable()` 与 `localModelsChanged()` 的联动要验）

---

## 6. 任务四：隐藏画布（只隐藏 UI 入口，保留后端与代码）（1 人日）

### 6.1 必须关掉的 5 个前端入口

| # | 入口 | 位置 | 处理 |
|---|---|---|---|
| M1 | 工具栏「画布/剪辑」切换按钮 | `packages/openfilm/studio/ui/src/components/ProjectView.tsx:4592-4596` | 条件渲染，隐藏时不渲染 |
| M2 | ⌘E / Ctrl+E 快捷键 | `lib/keymap.ts:85`（`{ id: 'work-mode', keys: ['mod+e'] }`）+ `ProjectView.tsx:507-517` | 从 keymap 的 `ACTIONS` 过滤掉，否则 Settings › Keyboard shortcuts 仍显示该项、⌘E 触发空动作 |
| M3 | agent 事件自动打开 | `ProjectView.tsx:483`（`projectEvents` 收到 `type === 'canvas'`） | 忽略该事件 |
| M4 | chat 引用节点打开画布 | `ProjectView.tsx:3011`（`command.type === 'show-node'`） | 忽略该命令 |
| M5 | 示例库「Use this canvas」 | `components/ExamplesGallery.tsx:20`（`CanvasPreview` 懒加载）、`:289-292` | 去掉预览块与懒加载 |

### 6.2 三个「会自己冒出来」的暗面（**必须一起处理**）

| # | 暗面 | 位置 | 处理 |
|---|---|---|---|
| H1 | **localStorage 记忆**：上次开着 → 再进项目自动打开 | `ProjectView.tsx:191-192`（`CANVAS_KEY = 'openfilm.canvas.open'`）、`:467`（初值）、`:476-479`（写回） | 隐藏时**强制 `canvasOpen = false`**，且不写回 |
| H2 | **URL 参数直达**：`?canvas=<board>` 直接开指定板 | `components/canvas/CanvasView.tsx:136` | 在 ProjectView 层拦截该参数 |
| H3 | **画布容器仍挂载** | `ProjectView.tsx:5001-5015` | 不渲染 `<CanvasView>`（否则仍会懒加载 21 个 canvas 模块） |

### 6.3 不动的东西（D3：保留后端与代码）

- 后端路由 `server.mjs:360-364`、`:719-731`（`/api/canvas` 等）—— **保留可用**
- `studio/server/canvas*.mjs` 四个文件 —— **保留**
- `packages/openfilm/src/skills.mjs:381-382`（`CORE_SKILLS = ['edit','media','canvas']`）—— **保留**，agent 仍能用 `openfilm canvas`
- CLI `openfilm canvas` —— **保留**
- `components/canvas/*`（21 个文件）+ `lib/canvas-*.ts`（5 个）—— **保留**，便于将来恢复

> **但要接受一个后果**：agent 执行 `openfilm canvas apply` 时，后端会写板并发 `type: 'canvas'` 事件，前端因 M3 忽略该事件 → **agent 的画布操作不会自动显示**。这是 D3（只隐藏 UI）的直接结果。若业务上不可接受，需回头改成「停用 skill + CLI」方案。

### 6.4 i18n 与文案露出

| 词条 | 位置 | 处理 |
|---|---|---|
| `mode_canvas` | `i18n/en.ts:1636` | 布局预设名，隐藏后仍可见 → 需处理 |
| `preset_canvas` | `i18n/en.ts:1638` | 同上 |
| `canvasHint` | `i18n/en.ts:1641` | 同上 |
| `work-mode` | `i18n/en.ts:2779`（"Switch between edit and canvas"） | 随 M2 一并移除 |
| `canvas.*` 大段 | `i18n/en.ts:1669-1967` | **词条保留**（不做删除，避免破坏 i18n 完整性），只是没有 UI 引用 |

> ⚠️ **「canvas」一词在代码里有两种含义**：`lib/canvas-fit.ts` 的 `canvasFor`/`fitToCanvas` 与 `ProjectView.tsx:4052-4103` 的 `changeCanvas` 指的是**胶片画幅/尺寸**，与画布功能无关。**全局替换 "canvas" 会误伤这两处** —— 只能定点改。

### 6.5 验收

- 项目页无画布切换按钮
- ⌘E 无反应，Settings › Keyboard shortcuts 无该条目
- chat 引用画布节点不再跳转
- 示例库无画布预览
- 直接改 URL 加 `?canvas=xxx` 不进画布
- 刷新项目页后画布不自动打开（localStorage 不作妖）
- 后端 `/api/canvas` 仍返回 200（agent 侧能力保留）
- 回归：`apps/desktop/bench/workspaces.test.mjs:142,155,176,183-188` 依赖 `[data-studio-canvas]` / `[data-workspace-canvas]` / `[data-work-mode="canvas"]` → **这些 bench 测试会红，需同步更新或标记 skip**

---

## 7. 三件事之外：阶段1 遗留（不属本次，但需登记）

| 项 | 状态 | 备注 |
|---|---|---|
| ADV-02 技术标识符 `openfilm-*`（~151 处） | 阶段2 | 本次任务一**只删用户可见外链**，内部标识符按口径 ③ 保留 |
| ADV-03 `product=openfilm-studio` | 阶段2 | CLI 与服务端互认字段 |
| ADV-04 workspace 包名 | 阶段2 | `openfilm` / `@openfilm/shared` / `@openfilm/desktop` |
| ADV-08 官网外链 | **本次任务一关闭** | 本方案 §3 |
| 旧 appId 清理 / 升级路径 | 发布前 | `docs/PHASE2-SERVICE-DECOUPLING.md` §13.5：macOS 旧 `.app` 无法原地更新（bundle id 变了），需先卸载旧版 |

---

## 8. 排期与依赖

```
第 1 批（可并行，互不依赖）
├─ 任务一：外链下线                    0.5 人日   ← 最小、最独立，先做掉
└─ 任务四：画布隐藏（只隐藏 UI）        1 人日     ← 需同步改 bench 测试

第 2 批（任务三的前置）
└─ 任务三-步骤1：audiocpp CLI 打通最小闭环   2 人日
   └─ 手工验证：audiocpp_cli.exe --task gen --family ace_step --model <gguf>
      --text "..." --duration-seconds 10 --out <wav>  → 出 WAV
   （先验证 12GB 显存 + 5.76GB 权重在 RTX 2060 上真能跑，再写代码）

第 3 批（任务三主体）
├─ 任务三-步骤2：local-models 扩 kind + 权重扫描  2 人日
├─ 任务三-步骤3：local-run 加 sfx/music runner    1.5 人日
├─ 任务三-步骤4：providers/local.mjs 扩 ALL + run  1.5 人日
├─ 任务三-步骤5：前端 AI 生成面板 + 设置页        2 人日
└─ 任务三-步骤6：「我的生成」列表                  1 人日

第 4 批（任务二，可与第 3 批并行）
├─ 任务二-步骤1：后端存储 + 扫描 + 路由           2.5 人日
├─ 任务二-步骤2：前端面板（照抄移植）             3 人日
└─ 任务二-步骤3：性能与增量优化                   1 人日
```

**总计约 16–19 人日**（不含任务二的规模化调优与三块任务的联调）。

**关键路径**：任务三-步骤1（CLI 最小闭环）。若 12GB 显存放不下 ACE-Step 5.76GB + Stable Audio 1.57GB 的组合，需要调整策略（如只常驻一个、或走 CPU）→ 这一步的结果会直接影响后续设计，**必须先做**。

---

## 9. 风险登记

| # | 风险 | 级别 | 应对 |
|---|---|---|---|
| RK1 | **RTX 2060 12GB 显存可能不够** | 高 | 步骤1 先实测；不够则降级（只留一个模型常驻 / 换更小的权重如 `yue2-3b-q4` 2.48GB / CPU） |
| RK2 | **CLI 每次调用重新加载 5.76GB 权重** | 高 | 步骤1 一并测加载耗时；必要时转 HTTP 模式（需先造 server.json） |
| RK3 | 源仓 `clap.cjs:48-51` 等**硬编码路径**（`F:/SFXAi/ai-service/.venv/...`） | 中 | 移植时全部改为环境变量/配置 |
| RK4 | **Python venv 不可跨机复制** | 中 | 目标侧重建（`requirements-clap.txt`）；或本次只做 audiocpp 路线（纯 exe，无 Python 依赖） |
| RK5 | 目标素材库是**只读**的 | 低 | D2 已定「生成物不进发布库」，无需改造 |
| RK6 | 源仓 `HSFX/ai-service/models/clap/` **权重未随仓迁移**（回退到 `F:/SFXAi`） | 低 | 本方案不依赖 CLAP 检索；若后续要做语义检索，权重需另行获取 |
| RK7 | 隐藏画布后 **agent 的画布操作不显示** | 中 | D3 的直接后果，已在 §6.3 写明；若不可接受需改方案 |
| RK8 | 源仓 `library-store.cjs` 的索引是**用户私有数据**（6.5 万条在 `%APPDATA%\com.sfxai.desktop`） | 低 | 不迁移；目标侧让用户自己指定扫描目录 |
| RK9 | 「canvas」一词歧义导致**误伤胶片画幅代码** | 中 | 只定点改，不用全局替换（§6.4） |
| RK10 | 新增 kind 后 `providers/local.mjs` 的 `usable()` 与 `localModelsChanged()` 联动可能出错 | 中 | 步骤4 完成后必须回归 asr/cutout 两个既有能力 |
| RK11 | 源仓 `library-store.cjs` 是 CommonJS 且带 `electron` 依赖 | 低 | 机械改写为 `.mjs`；`appDir` 换成目标 `sharedHome()` |

---

## 10. 验收总口径

本次三件事完成后，验收沿用阶段1 的脚本化门禁思路，但**新增**以下检查项（建议并入 `qa/stage1/verify-stage1.ps1` 或新建 `qa/stage2/verify-stage2.ps1`）：

| # | 检查项 | 判定 |
|---|---|---|
| S1 | 用户可见面无上游官网/仓库外链 | 全量 grep 0 处 |
| S2 | 素材界面可打开本地音效库面板 | 实机截图 + API 200 |
| S3 | 本地音效库扫描 ≥1000 文件成功、增量幂等 | 实测 |
| S4 | AI音乐生成成功并落 `assets/audio/music/` | 实测 |
| S5 | AI音效生成成功并落 `assets/audio/sfx/` | 实测 |
| S6 | 「我的生成」列表可查、可取用 | 实测 |
| S7 | Settings → Local services 能看到/开关/卸载新模型 | 实机 |
| S8 | asr/cutout 既有能力无回归 | `node --test` 全绿 |
| S9 | 画布 5 个入口 + 3 个暗面全关 | 实机 |
| S10 | 后端 `/api/canvas` 仍 200（agent 能力保留） | 实测 |

---

## 附录 A：关键文件索引（源仓 → 目标）

**可照抄（A 类）**

| 源 | → 目标 |
|---|---|
| `HSFX/electron/lib/{library-store,json-store,media-files}.cjs` | `packages/openfilm/studio/server/sfx-library.mjs` + `lib/{json-store,media-files}.mjs` |
| `HSFX/src/renderer/panels/library/*.tsx` + `library.css` | `packages/openfilm/studio/ui/src/components/library/sfx/*` |
| `HSFX/src/renderer/components/{AudioCard,AssetRow,AssetCover,VirtualList,LazyWaveform}.tsx` | 同上 |
| `HSFX/src/renderer/lib/{libraryFilter,libraryOrder,query,assetFolderTree,assetMeta,similarity,peaksLoader}.ts`（+ 其测试） | `components/library/sfx/lib/*` |

**需重写但保留契约（B 类）**

| 源 | → 目标 | 契约保留点 |
|---|---|---|
| `HSFX/electron/commands/clap.cjs` | `studio/server/clap.mjs`（若做 CLAP 检索） | 命令名与出入参逐字保留；**硬编码路径必改** |
| `HSFX/electron/commands/_media-thinksound.cjs` | `studio/server/thinksound.mjs`（备选 AI音效路线） | `AiGenerateParams` / `AiGenerateResult` 字段逐字保留 |
| Rust `audio_gen.rs:726/894/841/998` | `studio/server/sfx-weights.mjs` | 扫描规则照抄：`.gguf` only / 6 扩展名 / 深度 8 / **相对路径** / 跳 reparse point / needle 家族表 |
| Rust `concat-audiocpp/src/vram.rs` | **省掉** | `audiocpp_server --min-free-memory-mb` 已内置同类护栏 |
| Rust `concat-audiocpp/src/engine.rs` | **省掉** | 走 CLI / HTTP 出口 |
| `HSFX/src/renderer/panels/TimelinePanel.tsx:2266-2300` | `components/library/sfx/AiGenerateButton.tsx` | 四步：生成 → 落盘 → 注册 → 落时间线 |

**不可移植（C 类）**

| 源 | 处置 |
|---|---|
| `haisfx-concat/src/crates/concat-audiocpp-sys/` + `engine.rs` | 用 `audiocpp_cli.exe` / `audiocpp_server.exe` |
| `haisfx-concat/src/crates/concat/ui/workspace/*.slint` | 不搬；仅参考「窗口化分页」语义 |
| `HSFX/qt/src/**`（Qt 外壳、C++ QWebChannel） | 不搬；目标已是 Electron |
| `HSFXAI/services/gateway/**`（~200 文件 FastAPI） | 不整套搬；只取 `woosh.py` 的契约（如需要） |
| 权重文件（7.5GB GGUF + 590MB CLAP + 5.73GB ThinkSound ckpt） | **不复制进仓库**；代码侧只做「路径发现 + 缺失时明确报错」；发版时走 library 的下载机制 |
| 用户数据 `%APPDATA%\com.sfxai.desktop` | 不迁移 |

## 附录 B：实测命令

```powershell
# audio.cpp 的 loader 清单（AI音乐/音效家族都在里面）
& 'F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe' --list-loaders --json

# audio.cpp 的 CLI 参数
& 'F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe' --help

# HTTP 服务的端点与护栏参数
& 'F:\HHAiAudio\deps\audio.cpp\audiocpp_server.exe' --help
# 注意：HTTP 模式需 --config <server.json>，源仓走 Rust FFI 故无现成配置

# GPU 与权重
nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv
Get-ChildItem 'F:\HHAiAudio\deps\audio.cpp\gguf','F:\HHAiAudio\HHSFXMX' -Recurse -Include *.gguf
```
