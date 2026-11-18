# AI 抠图与 AI 音乐 · 移植与完善方案（2026-11-17）

> **本文只做方案，不改源码、不改配置、不下载 5GB 级权重。** 文中所有结论来自对 `D:\HHAiStudio`（当前工程）、`F:\HHAiAudio\HSFX` + `F:\HHAiAudio\haisfx-concat`（旧项目，只读）、`F:\HHAiAudio\deps\audio.cpp`（引擎，只读）的**实际读取与实跑**，引用一律给 `文件:行号`；实验记录见 §5 与 §9。
> **口径约束**：口径③（设置界面可见的 `openfilm.dev` 真实地址、内部 `openfilm-*` 标识符）**有意保留**，本文不建议改名。但「模型文件要从上游域名下载」是**分发与可靠性问题**，本文正面处理（§4）。
> **阶段 2「服务解耦」已暂缓不立项**，本文不涉及账号与服务自建，也不建议任何需要 API key 的云服务替代本地能力。
> 另一份文档 `docs\AUDIO-DOMAIN-PLAN-2026-11-17.md` 是音频域四大类的**定稿与选型裁定**，本文的 §5–§8 是它的实测输入。

---

## 0. 结论速览

| 议题 | 结论 | 一句话理由 |
|---|---|---|
| 抠图「完美实现」 | **补 5 项，其中 3 项必须做** | 旧项目抠图不在 HSFX 的 TS/Electron 树里，而在同仓 Rust 引擎 `haisfx-concat`；它比当前工程多的不是「模型」，是**进度、羽化、非破坏回填、对比预览** |
| 抠图模型取源 | **改为「可配置 + 多镜像 + 自有源优先」** | `library.mjs:60` 唯一回退是 `https://openfilm.dev/library`；上游域名一挂，抠图对所有用户同时失效 |
| AI 音乐三能力 | **① 复刻：原生支持；② 续写：只支持部分，需应用层拼接；③ 转风格：部分，风格靠文本而非风格参考音频** | 实跑四条 route 全部成功，但数值比对证明 `cover`/`complete` 是**整段重生成**（差异 98%+），**唯一保真的局部编辑是 `repaint`**（未改区差异 0.66%） |
| 当前工程的硬阻断 | **`local-audio.mjs:92` 把 ace_step 的 route 写死 `text2music`** | 现状下复刻/续写/转风格**在代码层就不可达**，不是「引擎不支持」 |
| 权重与引擎分发 | **不能随包；必须「用户自带 + 应用内下载 + 缺什么说清楚」** | 引擎+CUDA 约 1.9 GB、ace-step 权重 5.76 GB；随包不现实，而对外口径是「离线、免费、无需 key」 |

---

# 第一部分 · 抠图

## 1. 当前工程现状（实测链路）

### 1.1 完整调用链（行号级）

```
用户点图片卡的 Eraser 图标
  └─ studio\ui\src\components\canvas\panels.tsx:136
      └─ studio\ui\src\components\canvas\CanvasView.tsx:968-975
          api.make(folder, 'cutout', { src, out: '<name>-cutout' })   → POST /api/get
              └─ studio\server\providers\local.mjs:105-113   （cutout verb）
                  ├─ :107  landing('image', args.out, 'png')   ← 产物是「新 PNG 素材」
                  ├─ :109  ctx.say('Taking the background out…')
                  ├─ :110  runLocal(['cutout', model.id, src, out], ctx.signal)
                  └─ :112  kept < 0.01 → notes「几乎什么都没留下」
                      └─ packages\openfilm\src\local-run.mjs:44-46
                          └─ packages\openfilm\src\local-cutout.mjs:25-57
```

### 1.2 引擎内部（`packages\openfilm\src\local-cutout.mjs`）

| 行号 | 内容 | 评价 |
|---|---|---|
| `:16` | `SIDE = 512` | 固定 512×512 输入 |
| `:17-18` | ImageNet `MEAN`/`STD` | 与 BiRefNet 预处理一致 ✅ |
| `:26-28` | `ffprobe` 取宽高，取不到就报错 | **有输入校验**（比旧项目还严，见 §2） |
| `:29-30` | `ffmpeg` 缩到 512×512 `rgb24` 原始帧 | bicubic 缩放 |
| `:32-37` | `onnxruntime-web`（WASM），`wasmPaths = runtimeFolder()`，`numThreads = threads()` | 纯 WASM，**不占显存** |
| `:39-41` | NCHW float32 + 归一化 | ✅ |
| `:44-50` | sigmoid → 0–255 掩码，累计 `kept` | **无羽化、无去色边** |
| `:51-56` | `ffmpeg … alphamerge` 合成 PNG | 直接写 alpha，不改颜色 |
| `:57` | 返回 `{width, height, kept}` | `kept` 是唯一的结果反馈量 |

### 1.3 模型与取源（**硬风险所在**）

| 项 | 位置 | 事实 |
|---|---|---|
| 模型清单 | `packages\openfilm\library\local-models.json` | `birefnet-lite` = onnxruntime-web 16.3 MB + `model.onnx` 98.4 MB（合计约 114 MB） |
| 取源地址 | `studio\server\library.mjs:60` | `OPENFILM_LIBRARY_URL` 或 **`https://openfilm.dev/library`**（**唯一回退，无镜像列表**） |
| 缓存目录 | `library.mjs:63` | `OPENFILM_LIBRARY_CACHE` 或 `sharedHome()/library` |
| 下载与校验 | `library.mjs:99-124`、`:130-161` | `.part-<pid>` 临时文件后 rename；模型 30 分钟超时、其它 60 s；并发去重 |
| 完整性校验 | `src\local-models.mjs:169-186` | **sha256 校验，不符即删** ✅ |
| 目录索引缓存 | `library.mjs:200-213` | 按 mtime 缓存 JSON |
| 就绪判定 | `src\local-models.mjs:56-62`、`studio\server\local-models.mjs:44-60` | `installed/on/builtIn/installing.bytes/failed` |

### 1.4 交互现状（缺口清单的基线）

| 能力 | 现状 | 证据 |
|---|---|---|
| 进度反馈 | **只有一句文案「正在抠图…」** | `CanvasView.tsx:970` |
| 失败提示 | 有（红字/notice） | `CanvasView.tsx:974` |
| 取消 | 底层有 signal（`providers\local.mjs:110` 传 `ctx.signal`），**UI 未暴露** | 同上 |
| 结果回填 | **生成新 PNG 素材 + 新节点**（非破坏） | `providers\local.mjs:107`、`CanvasView.tsx:971-973` |
| 撤销 | 只有画布通用「删除节点」，**没有「撤销抠图」** | `CanvasView.tsx:976` |
| 原图/结果对比 | **无** | — |
| 羽化/边缘处理 | **无** | `local-cutout.mjs:44-56` |
| 批量 | **无** | — |
| 空结果保护 | 有（`kept<0.01` 提示） | `providers\local.mjs:112` |

---

## 2. 旧项目对照（含一条前提更正）

### 2.1 前提更正：抠图不在 HSFX 的 TS/Electron 树里

在 `F:\HHAiAudio\HSFX` 全树 grep `cutout|matting|removebg|remove_bg|rembg|birefnet|抠图|去背|背景移除`（含 `*.ts,tsx,cjs,js,mjs,json`）→ **零命中**；`alpha` 的命中全是画布 `globalAlpha`（例 `src\renderer\timeline\paintClips.ts:164`）。用户点名的 `electron\commands\media-probe.cjs`、`src\renderer\panels\{Inspector,Timeline,Preview}Panel.tsx`、`src\renderer\store\studio.ts`、`src\renderer\timeline\paintClips.ts` **均不含抠图逻辑**。

旧项目的抠图实际在**同仓的 Rust 引擎** `F:\HHAiAudio\haisfx-concat`：
`docs\plans\concat-code-merge-plan.md:57`「Rust 引擎层（时间轴/解码/GPU 合成/导出/特效/字幕/**抠图**）← 保留 Concat 原样」；`src\crates\concat-haisfx\src\ai_placement.rs:4` 自陈是 HSFX `src\renderer\store\placement.ts::assignTracks` 的 1:1 移植 ⇒ **Rust 树是 HSFX 的引擎后继**。

### 2.2 能力点对照表

| 能力 | 旧项目 `文件:行号` | 旧项目实现要点 | 当前工程 |
|---|---|---|---|
| 本地 ONNX 抠图引擎 | `concat-vision\src\models.rs:63-104`、`segment.rs:33` | 5 个模型（RVM-MobileNetV3 人像 / IS-Net 物体 / SlimSAM 笔刷编解码 / Real-ESRGAN 增强），全本地 ORT；`segment.rs:33` 内置 `selfie-segmentation.onnx` 作**无网降级** | 有（BiRefNet Lite，`local-cutout.mjs:32-37`） |
| **进度百分比** | `concat-host\src\cutout.rs:56-68`、`concat\src\studio.rs:8847-8864`、`13789-13790` | `Progress::{Fetching{received,total}, Analysing(f32)}`，每 ≥1% 上报 UI；下载阶段按**字节百分比** | **无**（仅一句文案） |
| **非破坏性回填** | `concat-project\src\commands\mod.rs:570-576`、`commands\properties.rs:173-178`、`concat-vision\src\store.rs:42-48` | **clip 属性**（`SetClipCutout`），遮罩缓存到 `project/cache/masks/<fnv1a16>-<subject>/`，逐帧 PNG（`store.rs:264-269`）；不换素材、不加图层、可重算 | **产出新 PNG 素材**（`providers\local.mjs:107`） |
| **边缘羽化** | `concat-project\src\model.rs:545-551`、`concat-vision\src\store.rs:235-236` | `feather` 0–0.1（图宽比例），`painted.blurred(radius)` 作用于遮罩 | **无** |
| **原图/结果对比预览** | `concat-vision\src\apply.rs:116-138`、`concat\src\studio.rs:4032-4046` | `highlight()` 把保留部分染色叠回整幅画面 | **无** |
| 批量 + 队列 | `cutout.rs:161-199`、`studio.rs:8805-8836`、`8875` | 按「媒体×subject」排队；`SingleFlight` 一次一个，完成自动接下一个 | **无** |
| 取消 | `cutout.rs:99-101`、`341-344` | 每帧检查 `job.cancelled()` | 部分（底层 signal 已有，UI 未暴露） |
| 下载重试 | `cutout.rs:411-433`、`models.rs:55-57` | **自有镜像 → upstream 两源**，`.part` 断点续传，sha256 通过才改名 | 单源、无重试（`library.mjs:60`） |
| 崩溃保护 | `cutout.rs:208-210`、`254`、`studio.rs:8825-8831` | `Tripwire`：上次崩过的媒体跳过并提示 | 无 |
| 主体选择 | `model.rs:477-491`、`cutout.rs:15-20`、`351-365` | Auto/Person/Object，先试人像模型，空则物体模型 | 只有单一模型 |
| 智能笔刷/手工修正 | `model.rs:509-542`、`concat-host\src\brush.rs:187-341`、`concat\ui\inspector\clip-inspector.slint:1648-1718` | 四支笔（SmartBrush/Brush/SmartEraser/Eraser）+ SlimSAM 区域读取与逐帧跟踪 | 无 |
| 视频逐帧抠图 | `concat-vision\src\lib.rs:77`（`MASK_RATE=10`）、`cutout.rs:311-376` | 10 fps 遮罩网格，人像模型带帧间状态（`segment.rs:208-218`） | 无（仅静态图） |
| 去色边/spill | `concat-vision\src\apply.rs:70-110` | **只乘 alpha、不动颜色**（注释明说颜色留给合成器）⇒ **旧项目也没有** | 同样没有 ⇒ **不是差距** |
| 输入校验 | `cutout.rs:273-308` | 无格式/尺寸白名单，只靠 ffmpeg 解码报错 | **现状更严**（`local-cutout.mjs:26-28`） |
| 与色键互斥 | `clip-inspector.slint:1226-1243` | removal 0/1/2/3，chroma key 与 cutout 互斥 | 无（UI 无 keyer） |

### 2.3 「旧项目有、当前工程没有」的能力清单（按价值排序）

| # | 能力 | 定级 | 为什么 |
|---|---|---|---|
| 1 | **进度百分比（下载字节 % + 分析 %）** | **必须做** | 现状只有「正在抠图…」，模型 114 MB + WASM 推理，用户无法判断是在下载、还是在跑、还是卡住 |
| 2 | **羽化 / 边缘柔化** | **必须做** | BiRefNet 的 512×512 掩码直接放大到原图（`local-cutout.mjs:53` `scale=WxH:flags=bicubic`），边缘必然生硬；旧项目用遮罩模糊解决 |
| 3 | **非破坏性结果（遮罩可复用、可重算、可撤销参数）** | **必须做** | 现状每抠一次产出一个新 PNG 素材；换羽化参数就得再抠一次，素材库越堆越多，且**无法撤销**（`CanvasView.tsx:976` 只有删除节点） |
| 4 | **原图/结果对比预览** | **必须做** | 抠图是「破坏性」操作，用户在替换素材前必须能一眼确认抠得对不对 |
| 5 | 批量 + 队列 | 强烈建议 | 素材库里一次选 20 张是常态；旧项目有 `SingleFlight` 队列模型可参照 |
| 6 | 取消（UI 暴露）+ 下载多源重试 | 强烈建议 | 底层 signal 已有（`providers\local.mjs:110`），UI 侧补一个按钮即可；下载多源重试是 §4 的直接配套 |
| 7 | 主体选择（人像/物体/自动） | 可后置 | 当前只有一个 BiRefNet Lite 通用模型，加主体选择要先加第二个模型 |
| 8 | 智能笔刷 / 手工修正 | 可后置 | 需要 SlimSAM 级别的第二模型与一套笔刷交互，成本最高 |
| 9 | 视频逐帧抠图 | 不做（本轮） | 业务方本轮要求是图片；且逐帧 + 遮罩缓存的存储成本要重新算 |
| 10 | 与色键互斥 | 不做（本轮） | 当前 UI 根本没有 keyer，无从互斥 |

---

## 3. 抠图改动清单（文件 + 行号 + 建议改法）

> 均为**建议**，本轮不改代码。

### 3.1 必须做

| # | 文件:行号 | 建议改法 | 验收 |
|---|---|---|---|
| C1 | `packages\openfilm\src\local-cutout.mjs:25-57` | `cutout()` 增加两个入参：`onProgress?: (phase: 'download'\|'analyse', pct: number) => void` 与 `feather?: number`（0–0.1，按图宽比例）。`:44-50` 掩码生成后，若 `feather>0` 用 ffmpeg `gblur` 对掩码做模糊（`local-cutout.mjs:52-55` 的 filter_complex 增加 `[1:v]gblur=sigma=…`），再 `alphamerge` | 传 `feather=0.05` 时，输出 PNG 边缘 8 像素内无硬阶跃（可测：alpha 通道相邻像素跳变 < 阈值） |
| C2 | `packages\openfilm\src\local-cutout.mjs:32-37` | 模型文件到位后回调进度：`modelFile(models/${id}/model.onnx)` 命中前发 `download` 阶段、`readFileSync` 完成后发 `analyse` 阶段 0→100 | 上传一张大图，进度从 0 到 100 单调递增且不倒退 |
| C3 | `packages\openfilm\src\local-models.mjs:169-186` | 下载改为**多源依次尝试**：`fetchModel()` 支持候选地址数组（自有源 → `OPENFILM_LIBRARY_URL` → `https://openfilm.dev/library`），任一源成功即 sha256 校验通过后采用；全部失败才 `modelFailed()` | 断掉自有源仍能回落到 openfilm.dev 成功；断掉全部源时 `failed` 状态给出「所有源都不可达」的文案 |
| C4 | `packages\openfilm\studio\server\providers\local.mjs:105-113` | cutout verb 增加 `feather` 参数透传（`args.feather`），并把 `kept`/进度透传到 receipt | `POST /api/get` 传 `feather` 后产物边缘柔化；receipt 含进度事件 |
| C5 | `packages\openfilm\studio\ui\src\components\canvas\CanvasView.tsx:968-975` | ① 换成**非破坏**语义：不再新建 PNG 节点，改为在源节点上挂 `cutout` 属性 + 遮罩路径；② 加**对比预览**开关（按住/点击在「原图」与「抠图结果」间切换）；③ 加**撤销**（复用画布通用 undo 栈，回退 `cutout` 属性）；④ 加**取消**按钮（绑 `ctx.signal`） | 抠图后节点数不变；对比开关能切换；撤销能还原；取消能在推理中途终止 |
| C6 | `packages\openfilm\studio\ui\src\components\canvas\panels.tsx:136` | 在 Eraser 图标旁加一个「羽化」小控件（0 / 0.02 / 0.05 / 0.1 四档即可），默认 0.02 | 四档可见、可选、随抠图生效 |

### 3.2 强烈建议 / 可后置

| # | 文件:行号 | 建议改法 |
|---|---|---|
| C7 | `packages\openfilm\studio\server\providers\local.mjs:105-113` + `packages\openfilm\src\local-run.mjs:44-46` | 批量：cutout verb 接受 `srcs[]`，服务端串行 + 单并发（参照旧项目 `SingleFlight`），每张独立回报进度 |
| C8 | `packages\openfilm\studio\ui\src\components\canvas\CanvasView.tsx:968-975` | 批量入口：素材池多选 → 「批量抠图」→ 队列面板（排队中 / 进行中 / 成功 / 失败） |
| C9 | `packages\openfilm\studio\ui\src\components\canvas\panels.tsx:136` | 「主体」下拉：自动 / 人像 / 物体（需先在 `library\local-models.json` 增加第二个模型条目）——**依赖 C12 先落地** |
| C10 | `packages\openfilm\studio\ui\src\components\canvas\CanvasView.tsx:968-975` | 抠图结果可**重新计算**（复用已缓存遮罩，只改羽化参数，不再跑模型） |

### 3.3 不做（本轮）

- 智能笔刷 / SlimSAM 手工修正（需第二模型 + 笔刷交互，成本最高）
- 视频逐帧抠图（业务本轮只要求图片；逐帧遮罩缓存的存储/性能要另算）
- 色键（当前 UI 无 keyer）

---

## 4. 硬风险：模型取源写死在上游域名

### 4.1 事实

`packages\openfilm\studio\server\library.mjs:60` 的回退地址是 **`https://openfilm.dev/library`**，**没有镜像列表、没有第二源**。抠图模型 `birefnet-lite`（onnxruntime-web 16.3 MB + `model.onnx` 98.4 MB）必须从那里取。

后果：
1. **上游域名一旦不可达 / 被墙 / 改路径，所有用户的抠图同时失效**，而应用其余部分（本机推理）完全正常 —— 这是一个「域名单点」，不是「功能点」。
2. 分发层面：**产品要交付一个「离线、免费、无需 key」的本地抠图，却让它的模型来自别人的域名**，这句话对外说不圆。
3. 口径③说的是「设置界面里显示 `openfilm.dev` 这个**账号/官网地址**」——那是**有意保留**的（用户实际在用的上游服务入口），**与「模型二进制从哪个域名下载」是两件事**。本文的处理方式：**保留前者，改掉后者**，并明确说清区别。

### 4.2 三个可选方案

| 方案 | 做法 | 体积 | 离线承诺 | 白标化影响 | 可靠性 |
|---|---|---|---|---|---|
| **A. 可配置 + 多镜像 + 自有源优先** | 新增 `OPENFILM_LIBRARY_MIRRORS`（逗号分隔，优先自有源），`library.mjs:60` 的回退从单值改为**数组**；`src\local-models.mjs:169-186` 逐源尝试、sha256 校验通过才采用 | 0 | **首次需要联网一次**，之后走本地缓存 | 保留口径③的地址可见；**模型下载源单独配置**，UI 上不暴露上游域名即可 | 高：自有源优先 + 多级回落 |
| **B. 随包预置** | 把 onnxruntime-web 16.3 MB + `model.onnx` 98.4 MB 打进安装包（`resources/runtime` 或 `library`） | **+114 MB 安装包**（当前 313.6 MB → 约 428 MB，+36%） | **完全离线**，开箱即用 | 无影响 | 最高 |
| **C. 启动时按需下载 + 镜像** | 首次进「本地服务」时后台拉模型，进度可见，失败可重试 | 0 | 首次联网 | 同 A | 中：依赖网络可用性 |

### 4.3 推荐

**推荐 A 为主 + B 为可选开关，C 的交互形态并入 A。**

- **A 是必做项**：把单点变成可配置的多源，成本 ≈ 0.5 人日（`library.mjs:60` 改数组 + `local-models.mjs:169-186` 改逐源尝试 + 一份镜像配置文件），且它同时是 §3 C3 的实现前提。
- **B 作为可选的「离线安装包」**：面向**完全离线/内网**的用户，用一个开关把模型打进包或让运维预置到缓存目录；不作为默认，因为 +114 MB（+36% 安装包体积）换来的只是少数场景。
- **C 的交互并入 A**：用户看到的是「本地服务 → 模型 → 下载中 xx% / 已安装 / 下载失败（换一个源）」，而不是「去 openfilm.dev 下载」。

**待业务方拍板**：自有模型下载源域名（记忆里的开放项，本次未变）。

---

# 第二部分 · AI 音乐

## 5. 实测记录（本轮真的跑了引擎）

### 5.1 环境事实

| 项 | 实测值 | 来源 |
|---|---|---|
| GPU | NVIDIA GeForce RTX 2060，12288 MiB，compute capability 7.5 | `nvidia-smi`；`audiocpp_cli.exe --list-devices` |
| 引擎 | audio.cpp **0.9.3**，git `41c1f8ff`（2026-10-26），MSVC 19.44 | `audiocpp_cli.exe --version` |
| **可用后端** | 根目录那份 `audiocpp_cli.exe`（82.3 MB）= **`cpu,vulkan`**；`cuda12.4\audiocpp_cli.exe`（26.5 MB）= **`cpu,cuda`** | `--version` |
| ⚠️ 实跑教训 | **跑根目录那份（Vulkan）会崩**（exit `0xC0000409`，9.4 s 内崩在权重装载），日志显示 `planner.weights.buffer_mb 2276.9 Vulkan0` | `exp\t2m.log` |
| 加载器总数 | **130 个 family**、17 类 task | `--list-loaders --json`（= `out\loaders-20261117.json`） |
| 官方用例 | **228 例**（path 191 / longform tts-clon 25 / longform music 2 / vibevoice 3 / personaplex 3 / source-sep 4） | `tools\audiocpp_cli\*.json` |
| 内置 recipe | 2 个：`any-tts`（任意离线 TTS 生成 → 用 Tone Color VC 克隆参考音色）、`cross-language-dubbing` | `--list-recipes` |
| 引擎许可 | **Apache-2.0（ShugoAI LLC）** | `F:\HHAiAudio\deps\audio.cpp\LICENSE:1-3` |

### 5.2 本机权重实况（全盘 `*.gguf` 扫描）

| 文件 | 字节 | 位置 |
|---|---|---|
| `controlfoley-large-44k-q8_0.gguf` | 12,545,561,600（11.69 GiB） | `F:\HHAiAudio\HHSFXMX\ControlFoley-GGUF\` |
| `ace-step-1.5-turbo-q8_0.gguf` | 6,185,468,096（5.76 GiB） | `F:\HHAiAudio\HHSFXMX\ACE-Step1.5-GGUF\turbo\` 与 `deps\audio.cpp\gguf\`（两份） |
| `yue2-3b-q8_0.gguf` / `q4_0` | 4.26 / 2.60 GB | `F:\HHAiAudio\HHSFXMX\Yue2-3B-GGUF\` |
| `yue2-vae-f16.gguf` | 268 MB | 同上 |
| `stable-audio-3-small-sfx-q8_0.gguf` | 1,683,576,512（1.57 GiB） | `deps\audio.cpp\gguf\` 与 `HHSFXMX\StableAudio-GGUF\` |
| `Qwen3-4B-Instruct-2507-Q4_K_M.gguf` | 2.33 GB | `deps\llm\models\`（LLM 侧，与音频线无关） |
| `Qwen2-VL-2B`（mmproj-f16 / Q4_K_M） | 1.24 / 0.92 GB | `deps\llm\models-vlm\` |

**⇒ 本机没有任何 TTS / 克隆 / 音色复刻权重。** 音乐与音效权重齐备，TTS 侧是空的。

### 5.3 实验一：text2music 基线（跑通）

```
F:\HHAiAudio\deps\audio.cpp\cuda12.4\audiocpp_cli.exe --task gen --family ace_step ^
  --model F:\HHAiAudio\deps\audio.cpp\gguf\ace-step-1.5-turbo-q8_0.gguf --backend cuda ^
  --task-route text2music --text "cinematic synth pop, warm female vocal…" ^
  --lyrics "[Verse]…" --duration-seconds 10 --seed 42 ^
  --out exp\t2m.wav --out-format pcm16 --metrics
```

实测输出：
```
metrics.wall_ms=29373.7   metrics.rtf=2.93737   metrics.x_realtime=0.340441
metrics.memory.peak_rss_mb=4199   metrics.memory.peak_footprint_mb=12959
metrics.audio_duration_ms=10000   metrics.sample_rate=48000   metrics.channels=2
产物 exp\t2m.wav = 1,920,044 B
```
⇒ **10 秒音乐，墙钟 29.4 s（RTF 2.94，约 3× 实时慢），峰值 RSS 4.2 GB，Windows commit 峰值 12.9 GB**，输出 48 kHz 立体声。

### 5.4 实验二：四个编辑路由（一次会话，模型只装一次）

按官方用例 `audiocpp_cli_path_cases.json` 的字段形状构造 `--request-sequence`（格式 `{"requests":[…]}`，字段映射见 `tools\audiocpp_cli\run_audiocpp_cli_path_tests.py:169-242`），输入音频用实验一产出的 `t2m.wav`（10 s）：

| 请求 | route | 实测 | 产物 |
|---|---|---|---|
| `cover_nofsq` | `cover-nofsq` | 成功 | `cover_nofsq.wav` 1,920,044 B |
| `complete` | `complete` | wall 4466.92 ms，RTF 0.447，x_realtime 2.24 | `complete.wav` 1,920,044 B |
| `repaint_middle` | `repaint`（start 3 / end 8 / balanced / 0.6） | wall 1182.24 ms，RTF 0.118，x_realtime 8.46 | `repaint_middle.wav` 1,920,044 B |
| `lego_guitar` | `lego`（track_name=guitar） | wall 5042.72 ms，RTF 0.504，x_realtime 1.98 | `lego_guitar.wav` 1,920,044 B |

**四个全部成功，整场 22.5 s**（含模型装载一次）。

### 5.5 实验三：数值级比对（决定性）

用 ffmpeg 解到 s16le 后逐样本比对（`exp\tmp-cmp*.mjs`）：

| 比对 | meanAbsDiff | 差异 > 2 LSB 占比 | 判定 |
|---|---|---|---|
| `repaint` 0–3 s（**未重绘区**）vs 源 | 7.86 | **0.66 %** | 基本原样 |
| `repaint` 3–8 s（**重绘区**）vs 源 | 2983.23 | **99.94 %** | 已重写 |
| `repaint` 8–10 s（**未重绘区**）vs 源 | 15.22 | **1.00 %** | 基本原样 |
| `complete` 整段 0–10 s vs 源 | 4433.04 | **98.46 %** | **整段重生成** |
| `cover_nofsq` 整段 0–10 s vs 源 | 1331.88 | **98.34 %** | **整段重生成** |
| `ace_step complete`（指定 duration 20，源 10 s）前 10 s vs 源 | 5452.94 | **99.97 %** | **前 10 s 也不是原音频** |
| `sa_continue`（stable_audio init_audio，源 10 s → 出 20 s）前 10 s vs 源 | 3531.41 | 99.89 % | 前段不是原音频 |
| `sa_inpaint`（stable_audio 遮罩 5–8 s）0–5 s vs 源 | 597.80 | 99.49 % | 整段重渲染（比遮罩区轻 8 倍） |
| `sa_inpaint` 5–8 s（遮罩区）vs 源 | 4588.60 | 99.95 % | 遮罩区改得最狠 |
| `sa_inpaint` 8–10 s vs 源 | 307.33 | 96.87 % | 同上 |

### 5.6 实验四：时长能否延长

| 试验 | 源 | 指定时长 | 实测输出时长 |
|---|---|---|---|
| `ace_step complete` | 10 s | 20 s | **20000 ms**（可延长） |
| `stable_audio init_audio` | 10 s | 20 s | **20000 ms**（可延长） |

但两者的**前 10 s 都不是原音频**（差异 99.97% / 99.89%）⇒ **「可延长」≠「保留原音频再续」**。

---

## 6. 音乐三能力定级（裁定 ③ 的结论）

| 业务能力 | 定级 | 证据化结论 |
|---|---|---|
| **复刻**（上传参考音频，复刻风格/音色） | **① 引擎原生支持** | ACE-Step `cover` / `cover-nofsq` 路由，有官方用例（`ace_step_cover_nofsq`，`text="make a bright pop cover with a new vocal tone"`）且**本轮实跑成功**。语义 = **以参考音频为条件，重生成一条新曲**（整段 98.34% 差异）。强度由 `audio_cover_strength`（默认 1.0）/ `cover_noise_strength`（默认 0.0）控制。**没有独立的「风格参考」参数**：`--inspect` 实测 `supports_style_condition=0`、`supports_speaker_reference=0`；`style_ref` 仅 `vevo2` 一个 loader 声明 |
| **续写**（从上传音频的结尾继续） | **② 只支持部分** | 引擎**没有「保留原音频 + 物理续接」的语义**。`complete` 是「以源音频为条件、按指定时长重新生成一条完整音乐」（实测 duration 20 → 20 s 出，但前 10 s 与源差异 99.97%）。stable_audio 的 `init_audio` 同理（可延长，但前段不是原音频）。**真正的物理续接必须由应用层做**：原音频 + 引擎生成的新段拼接（§7 的 M2 方案）。若业务方的「续写」实际含义是「用一段前奏补成完整一首」，则 `complete` 可直接满足 |
| **转风格**（同一内容换风格） | **② 只支持部分** | 两条可用路径：① `cover` + 文本描述新风格（官方 `cover_nofsq` 用例就是这个语义）；② `repaint` **局部换段**（保真，§5.5）。**没有「风格参考音频」入口** —— 风格只能靠文本描述 + `audio_cover_strength` 这类强度参数间接控制 |

### 6.1 一个必须写进契约的副作用

`repaint` 是**唯一实测到保真的局部编辑**（未重绘区差异 0.66%–1.00%，重绘区 99.94%）。这意味着：
- 「转风格（局部）」可以做成「保留原曲 90%，只把某 5 秒换成新风格」——**这是产品上最像「转风格」的形态**。
- 但它**不是**逐字节拼接（float→pcm16 重编码有量化差），契约里不能承诺「未修改段落与源完全一致」。

### 6.2 与「官方用例可能过期」的风险

官方用例里用了 `options.lm_cfg_scale` 与 `load_options.ace_step.lm_model_path`，而**现行 spec 里这两个键不存在**（现行是 `lm_guidance_scale`、`dit_model_path`）⇒ **官方用例与当前 spec 版本存在漂移，部分用例可能已跑不通**。本轮实跑**没有使用** `lm_cfg_scale`，用的是现行 spec 名，全部成功 ⇒ 结论成立。

另外，官方用例用的是 **base 模型 + `guidance_scale=7` + `num_inference_steps=50` + `weight_type=f32`**，而本机只有 **turbo q8_0**（spec 明写 turbo 把 steps 封顶 8、**忽略 CFG**）⇒ **本机条件下的编辑质量弱于官方用例条件**，这一点必须写进风险。

---

## 7. AI 音乐改动清单（文件 + 行号 + 建议改法）

### 7.1 必须做

| # | 文件:行号 | 建议改法 | 验收 |
|---|---|---|---|
| **M1** | `packages\openfilm\src\local-audio.mjs:92` | **去掉写死的 `--task-route text2music`**，改为由入参 `route` 决定；`GenerateOptions`（`:24-36`）增加 `route?: 'text2music'\|'cover'\|'cover-nofsq'\|'complete'\|'repaint'\|'lego'` 与 `audio?: string`（参考音频绝对路径）、`repaint?: {start,end,mode,strength}` | `route='cover'` 时命令行含 `--task-route cover` 与 `--audio <ref>`；`route='text2music'` 时行为与今天完全一致（回归） |
| **M2** | `packages\openfilm\src\local-audio.mjs:81-93` | 参数拼装补齐：`--audio`、`--task-route`、`--repaint-start/end/mode/strength`、`--track-name`；并支持 `--request-option audio_cover_strength=…` | 四条 route 各产出一个非空 wav，退出码 0 |
| **M3** | `packages\openfilm\src\local-audio.mjs:72-101` | 新增**应用层物理续接**：`generate()` 增 `appendTo?: string`（已有音频路径）与 `appendSeconds?: number`；先让引擎按 `appendSeconds` 生成新段，再用 ffmpeg `concat` 把原音频 + 新段拼成一条 | 传入 10 s 原音频 + `appendSeconds=10` → 输出 20 s，且**前 10 s 与原音频数值一致**（差异 > 2 LSB 占比 < 1%） |
| **M4** | `packages\openfilm\studio\server\providers\local.mjs:115-119` + `src\local-run.mjs:37-60` | music verb 的参数透传增加 `route`/`referenceAudio`/`repaint`/`appendSeconds`；`local-run.mjs` 的 argv 分发（`:37-60`）同步 | `POST /api/local-models/generate` 传 `mode:'clone'` 能走 `cover` 路由 |
| **M5** | `packages\openfilm\studio\server\local-models.mjs:89-126` | 请求体扩展（详见另一份文档的契约表）；`folder`/`verb`/`prompt` 保持必填语义，新增字段全部可选 | 旧调用（不传新字段）行为不变 |
| **M6** | `packages\openfilm\studio\ui\src\components\library\sfx\AiGeneratePanel.tsx:50`、`:192-241`、`:258` | ① 加 `mode` 分段控件（生成/复刻/续写/转风格）；② 加**拖拽上传区**（`lib\resource-drag.ts:190` 已有 `isComputerFileDrag` 可复用；`MediaPool.tsx:799/856/917`、`CanvasView.tsx:1032-1051`、`Timeline.tsx:2444-2452` 有现成拖入范式，**工程内没有通用 DropZone 组件**）；③ 传 `route`/`referenceAudio`；④ **模型未安装时按钮禁用并给一键跳转设置**（现状是按钮不禁用，点了才报错，见 `:258`） | 拖一个 wav 进面板 → 提示与预览出现 → 生成走对应 route；模型缺失时按钮为禁用态并显示「去设置」 |
| **M7** | `packages\openfilm\studio\ui\src\components\library\LibraryDrawer.tsx:604-624`（音乐空态按钮）、`:43`（`CATEGORIES` 实为 **13 个**，含 `sfx`） | 空态按钮改为**常驻顶部入口**（素材库「音乐」页签顶部常驻「AI 音乐」按钮，空态保留同一个按钮），避免用户必须先「什么都没有」才看得到入口 | 从任意页签进音乐页签，顶部都能看到「AI 音乐」按钮 |
| **M8** | `packages\openfilm\src\local-weights.mjs:30-31` | 默认目录写死 `F:\HHAiAudio\HHSFXMX` / `F:\HHAiAudio\deps\audio.cpp\gguf` —— **普通用户机器上必然不存在**。改为：① 保留 env `HHAI_SFX_WEIGHTS` 与 prefs `sfxWeightRoots`（`:41-48`）；② 增加**应用内设置页**可填目录（已是 prefs 机制，只需 UI）；③ 引擎与权重**分列两个字段**（用户可能只有引擎没有权重） | 未配置时给出「缺什么、去哪配」的可执行文案，而不是一句「权重不在本机」 |

### 7.2 依赖治理（这一节是本部分的核心风险）

| 依赖 | 体积 | 能不能随包 | 怎么治理 |
|---|---|---|---|
| `onnxruntime-web` WASM（抠图用） | 16.3 MB | ✅ 可以 | 已在随包 `runtime/`（`local-cutout.mjs:33` `runtimeFolder()`） |
| `ffmpeg` / `ffprobe`（抠图用） | 200.96 MB | ✅ 已在随包 | `release.mjs:185-196` 已随包 |
| **`audiocpp_cli.exe` + CUDA DLL** | **82 MB + 约 1.9 GB**（`ggml-cuda.dll` 1.09 GB、`cublasLt64_12.dll` 452 MB、`cufft64_11.dll` 278 MB、`cublas64_12.dll` 95 MB） | ❌ 不行 | **必须「按需下载」或「用户自带」**：应用内「本地服务 → 引擎」下载项，下载后校验版本（`0.9.3` / git `41c1f8ff`），失败给多镜像 |
| **`ace-step-1.5-turbo-q8_0.gguf`** | **5.76 GiB** | ❌ 不行 | 同上，按模型分项下载；`local-weights.mjs` 的目录发现机制已能认领外部权重，但要有「去下载」入口 |
| `stable-audio-3-small-sfx-q8_0.gguf` | 1.57 GiB | ❌ | 同上 |
| `controlfoley-large-44k-q8_0.gguf` | 11.69 GiB | ❌ | 高级用户项，默认不展示 |
| **TTS / 克隆权重** | 本机**没有** | ❌ | 见另一份文档 §裁定② |

**产品口径必须改**：当前对外文案称「完全本机完成无需下载」，而实际上模型、引擎、权重都要下载。**建议口径**：*「抠图与转写在你的电脑上跑，不上传任何素材；首次使用需要下载一次模型（≈120 MB），之后离线可用。」* AI 音乐/音效还要额外说明引擎与权重的体积与显卡门槛。

### 7.3 硬件门槛（实测推导）

| 场景 | 实测数据 | 门槛建议 |
|---|---|---|
| ace_step turbo 文本生成音乐 | RTF 2.94（**比实时慢约 3 倍**），峰值 commit 12.9 GB | 需要独立显卡；建议对外写「建议 8 GB 显存以上独立显卡」 |
| ace_step 编辑路由（complete/lego/repaint） | RTF 0.12–0.50（**快于实时**） | 同上，但编辑比生成快得多 |
| stable_audio init/inpaint | RTF 0.065（**15× 实时**），峰值 commit 8.1–8.6 GB | 门槛更低 |
| 抠图（onnxruntime-web WASM） | 不占显存，512×512 | **无显卡门槛** |

⇒ **最低门槛机型档位**（记忆里的待拍板项）实测依据：抠图无门槛；AI 音乐编辑类 ≥ 6 GB 显存；AI 音乐文本生成 ≥ 8 GB 显存。

---

## 8. AI 音乐验收标准（可测断言）

| # | 断言 | 判定方式 |
|---|---|---|
| A1 | `route='text2music'` 生成 10 s，退出码 0，产物存在且 ≥ 44.1 kHz | 断言产物文件存在 + `ffprobe` 时长 10 s ± 0.5 s |
| A2 | `route='cover'` + 参考音频 → 产物存在，且**与参考音频整段差异 > 90 %**（证明是重生成而非透传） | ffmpeg 解 s16le 逐样本比对，> 2 LSB 占比 > 90 % |
| A3 | `route='repaint'`（start 3 / end 8）→ **未重绘区与源差异 < 3 %**，重绘区 > 90 % | 同上，分段比对 |
| A4 | `route='complete'` + `duration=20` → 产物 20 s ± 0.5 s | `ffprobe` |
| A5 | **物理续接**（M3）→ 输出 20 s，**前 10 s 与原音频差异 < 1 %** | 分段比对 |
| A6 | 缺权重 → HTTP 400 + 可执行文案；缺引擎 → HTTP 500 + 可执行文案；引擎崩溃（`0xC0000005`）→ HTTP 500 + 「换用 CUDA 版引擎」提示 | 三种情况各造一次，断言状态码与文案 |
| A7 | 模型未安装时，UI 按钮为**禁用态**并显示「去设置」，点击不发起请求 | UI 断言 + 网络面板无请求 |
| A8 | 旧调用（不传新字段）行为不变 | 回归 `POST /api/local-models/generate` 原用例 |

---

## 9. 决策表与第一步

### 9.1 抠图

| 事项 | 定级 | 第一步落地点 |
|---|---|---|
| 进度百分比（下载 % + 分析 %） | **必须做** | `src\local-cutout.mjs:32-37` 加 `onProgress` 回调 → `providers\local.mjs:105-113` 透传 → `CanvasView.tsx:968-975` 接进度条 |
| 羽化 | **必须做** | `local-cutout.mjs:44-56`：`alphamerge` 前给掩码加 `gblur`；`feather` 由 `panels.tsx:136` 旁边的四档控件传入 |
| 非破坏回填 + 撤销 | **必须做** | `CanvasView.tsx:971-973` 改为在源节点挂 `cutout` 属性（遮罩文件落 `项目\cache\masks\`），不再新建 PNG 节点；撤销走画布通用 undo |
| 原图/结果对比 | **必须做** | `CanvasView.tsx` 加对比开关（切 `cutout` 属性 on/off） |
| 模型多源 + 自有源 | **必须做** | `library.mjs:60` 改多源数组；`local-models.mjs:169-186` 逐源尝试 |
| 批量 + 队列 / 取消 / 主体选择 | 强烈建议 / 可后置 | `providers\local.mjs:105-113` 接受 `srcs[]` |
| 智能笔刷 / 视频逐帧 / 色键 | 不做（本轮） | — |

### 9.2 AI 音乐

| 事项 | 定级 | 第一步落地点 |
|---|---|---|
| `route` 参数化（解掉写死的 `text2music`） | **必须做** | `src\local-audio.mjs:92` 改为按 `o.route` 取值；`GenerateOptions`（`:24-36`）加字段 |
| 应用层物理续接 | **必须做** | `local-audio.mjs:72-101` 加 `appendTo`/`appendSeconds` + ffmpeg concat |
| 拖拽上传区（复刻/续写/转风格共用） | **必须做** | `AiGeneratePanel.tsx` 新增上传区，复用 `lib\resource-drag.ts:190` 的 `isComputerFileDrag` 与 `MediaPool.tsx:799/856/917` 的拖入范式 |
| 模型缺失时按钮禁用 + 跳设置 | **必须做** | `AiGeneratePanel.tsx:258` 改为按 `modelReady` 禁用 |
| 入口显性化（顶部常驻按钮） | **必须做** | `LibraryDrawer.tsx:604-624` |
| 引擎/权重「应用内下载」入口 | **必须做** | `src\local-weights.mjs:30-31` 默认目录不再写死；`studio\server\local-models.mjs:44-60` 增加「可下载」条目与下载端点 |
| 「风格靠文本而非风格参考」的 UI 说明 | 建议 | `AiGeneratePanel.tsx` 的 mode 说明文案（i18n 五语） |
| 主体选择 / 笔刷 | 不做 | — |

---

## 10. 取证方式说明（全部只读 + 本机实跑）

| 用途 | 方式 |
|---|---|
| 当前工程现状 | 逐文件精读 `packages\openfilm\src\{local-cutout,local-audio,local-weights,local-models,local-run}.mjs`、`studio\server\{local-models,library}.mjs`、`studio\server\providers\local.mjs`、`studio\ui\src\components\library\{LibraryDrawer.tsx,sfx\AiGeneratePanel.tsx}`、`components\canvas\{panels.tsx,CanvasView.tsx}` |
| 旧项目抠图 | `F:\HHAiAudio\HSFX` 全树 grep + `F:\HHAiAudio\haisfx-concat` 的 `concat-vision` / `concat-host` / `concat-project` crate 精读 |
| 引擎能力 | `audiocpp_cli.exe --help / --version / --list-loaders --json / --list-recipes / --list-pipelines / --inspect`（均只读自省）；`model_specs\*.json`（130 个 spec）解析；`tools\audiocpp_cli\*.json`（228 例官方用例）解析 |
| **实跑验证** | `audiocpp_cli.exe`（**`cuda12.4\` 版**）跑 text2music 1 次 + `--request-sequence` 4 route 1 次 + stable_audio 2 route 1 次 + ace_step complete 1 次；产物用 ffmpeg 解 s16le **逐样本数值比对** |
| 权重实况 | `Get-ChildItem F:\HHAiAudio -Recurse -Filter *.gguf` 全盘扫描 |

**未做的事**：未修改任何源码/配置；未下载任何权重；未启动正式构建/重建；未触碰 `apps\desktop\.release\out\` 下已产出的安装包（正式包指纹 `EF99E4A3…EDC14D` 未变）。

---

# 附录 B · 其它可用能力边界：`vc` / `s2s` / `sep` 能否为「复刻 / 转风格」提供替代路径（T12 补录，2026-11-17）

> **本附录是 T12（`docs\AI-AUDIO-DISTRIBUTION-PLAN.md`）复核时补上的 T11 遗留项**，对应批次 A 简报 §5 T11 第 4 条：「顺带记录其它可用能力边界：`vc`（变声）、`s2s`（语音到语音）、`sep`（分离）能否为『复刻/转风格』提供替代路径」。
> **不改写 §0~§10 的任何定级**，只补这一节；补录前已备份原文为 `AI-AUDIO-CUTOUT-PORT-PLAN.md.bak-20261117-1230`。
> **范围**：只出方案，**不改源码**。`F:\HHAiAudio` 是只读旧项目源仓，本轮对它**只读不写**（官方用例文件一个都没改）。

## B.1 引擎能力全景（`--list-loaders --json`，133 个加载器 × 17 类 task）

| task | 加载器数 | 加载器 |
|---|---|---|
| `tts` | **56** | audio8_tts, auk, breeze_tts, chatterbox, chatterbox_turbo, confucius4_tts, cosyvoice3, dots_tts, dramabox, echo_tts, f5_tts, fireredtts3, fish_audio, fish_drama3, glm_tts, gradium_phonon, higgs_audio_tts, index_tts2, inflect_v2, irodori_tts, kitten_tts, kitten_tts2, kokoro_tts, kugelaudio, lfm2_audio, magpie_tts, maya1, ming3_audio, ming3_tts, minimax_h3, miotts, mira_tts, moss_tts_local, **moss_tts_nano**, moss_tts_v15, moss_ttsd, neutts, omnivoice, outetts, plapre, pocket_tts, qwen3_tts, sanotts, soprano_tts, sopro_tts, supertonic, vevo2, vibevoice, vieneu_v3_turbo, voxcpm1, **voxcpm2**, voxtral_tts, xtts_v2, zipvoice |
| `clon` | **36** | （含 moss_tts_nano / index_tts2 / cosyvoice3 / kitte_tts2 / zipvoice / voxcpm1 / voxcpm2 / xtts_v2 …） |
| `asr` | 33 | … |
| `gen` | 12 | ace_step, auk, controlfoley, firered_audio, heartmula, latentsync, liveavatar, midashenglm_gen, minimax_h3, minimax_music3, stable_audio, yue2 |
| **`s2s`** | **12** | apollo, audiosr, builtin_audio_utils, lfm2_audio, ming3_audio, miocodec, personaplex, reuse, sam_audio, sidon, universr, vevo2 |
| `vdes` | 11 | … |
| **`vc`** | **7** | chatterbox, meanvc2, miocodec, rvc, seed_vc, **tone_color_vc**, vevo2 |
| **`sep`** | **6** | bs_roformer, htdemucs, htdemucs_6stems, mel_band_roformer, mossformer2, tf_gridnet |
| `vad` | 5 | … |
| `align` / `diar` / `wake` | 各 3 | … |
| `cls` / `midi` / `svc` | 各 2 | … |
| `turn` | 1 | smart_turn |
| **`spk`** | **0** | CLI 的 `--task` 列表里有 `spk`，但**没有任何加载器实现它** —— 别在契约里承诺说话人识别 |

> ⚠️ **加载器总数 133，family 133**（`model_specs\*.json` 是 130 个，差额来自 3 个只在加载器表里、不在 spec 目录里的条目）。T10/T11 写的「130 个 family」指 spec 文件数，两边口径不同、**都成立**。

---

## B.2 `vc`（变声）—— **能为「音色复刻」提供替代路径** ✅

### 事实

| 项 | 内容 |
|---|---|
| 加载器（7） | `tone_color_vc`、`meanvc2`、`seed_vc`、`rvc`、`miocodec`、`vevo2`、`chatterbox` |
| **runtime 标签** | **全部是 `gguf`**（逐个读 `model_specs\*.json` 核过）⇒ **与音乐/音效/TTS 走同一个 spawn 出口**，不引入第二套护栏 |
| 官方用例（7） | `tone_color_vc_vc`、`miocodec_voice_conversion`、`rvc_packaged_voice_vc`、`seed_vc_v2_vc_long_bigvgan`、`seed_vc_v1_whisper_bigvgan_vc`、`seed_vc_v1_xlsr_hift_vc`、`vevo2_vc_routes` |
| **引擎内置 recipe** | **`any-tts`**：「Generate speech with any offline TTS model, then clone a reference voice with **Tone Color VC**」 |
| 另一个 recipe | `cross-language-dubbing`（ASR 翻译 → 目标语言 TTS 配音） |
| `--batch-audio-role` | 支持 `audio` / `voice_ref` / `source_audio` / `target_voice` / `prosody_ref` / `style_ref` —— **`target_voice` 与 `prosody_ref` 就是 VC 的输入角色** |

### 许可（audio.cpp 官方 `docs/model_licenses.md`）

> **出处可核实**：上游 GitHub 仓 **`0xShug0/audio.cpp`** 的 `docs/model_licenses.md`，**钉提交 `8ac02f32172e`**，**blob SHA `ff9e60857671791aa97f738a35d9ada7cbd79406`**，**36,436 B**。⚠️ **这张表不在 `deps\audio.cpp\` 分发包里**（那儿是二进制发行包，无 `docs\` 目录），只在上游源码仓。详见 `docs\AI-AUDIO-DISTRIBUTION-PLAN.md` §2.1.1。

| 加载器 | 原始模型 | 许可 | 商用 | 备注 |
|---|---|---|---|---|
| **`tone_color_vc`** | `myshell-ai/OpenVoiceV2` | **MIT** | **Yes** | 「Standalone V2 converter」 |
| `meanvc2` | `ASLP-lab/MeanVC2` | **Apache-2.0** | **Yes** | |
| `miocodec` | `Aratako/MioCodec-25Hz-44.1kHz-v2` | MIT | Yes | |
| `chatterbox` | `ResembleAI/chatterbox` | MIT | Yes | |
| `seed_vc` | `Plachta/Seed-VC` | **GPL-3.0** | Yes | **copyleft**：与 Apache-2.0 的引擎并包分发要注意传染性 |
| `rvc` | `lj1995/VoiceConversionWebUI` | MIT | **Unclear** | 打包音色（manthos/chocola/fraise）**无出处无许可** ⇒ 不建议分发 |
| `vevo2` | `RMSnow/Vevo2` | **CC-BY-NC-ND-4.0** | **No** | **不可商用** |

### 权重体积（HF LFS 元信息）

| 文件 | 字节 | 换算 |
|---|---|---|
| **`tone-color-vc-f16.gguf`** | 65,644,736 | **62.6 MiB** ⭐ |
| `tone-color-vc-f32.gguf` | 131,036,736 | 125.0 MiB |
| `htdemucs-q8_0.gguf`（sep） | 61,940,768 | 59.1 MiB |
| `mossformer2-ss-16k-f16.gguf`（sep） | 112,087,204 | 106.9 MiB |
| `meanvc2-120ms-40ms-q4_k.gguf` | 342,368,032 | 326.5 MiB |
| `rvc-f16.gguf` | 1,260,187,648 | 1.17 GiB |
| `meanvc2-120ms-40ms-fp32.gguf` | 1,629,326,784 | 1.52 GiB |

### 结论（对「复刻 / 转风格」的意义）

**`vc` 是「音色复刻」的一条独立技术路线，且是引擎官方 recipe 明确给出的那条**：

- **TTS 克隆**（`clon`）：参考音频 → **模型直接生成**目标音色。缺点：克隆质量取决于 TTS 模型本身（`moss_tts_nano` 只有 1 亿参数，**中文克隆音质未实测**，见 T12 §8 R1）。
- **VC 变声**（`vc`）：任意 TTS 先生成中性语音 → **Tone Color VC 把参考音频的音色搬过去**。优点：① **与 TTS 模型无关**，哪怕 TTS 模型完全不会克隆也能做音色复刻；② **引擎内置 recipe 现成**（`any-tts`）；③ **权重只要 62.6 MiB**。
- ⇒ **建议**：把 `vc` 作为「音色复刻」的**第二实现**，与 `clon` 并列。若 R1 的盲听评测判定 `moss_tts_nano` 中文克隆音质不达标，**VC 路线是低成本的兜底**（多一个 62.6 MiB 的权重，而不是多一个 3.38 GiB 的 `index_tts2`）。
- ⚠️ **但 VC 不等于 TTS**：`vc` 是「把音色搬到已有语音上」，**不能凭空生成内容**。所以它必须**配一个 TTS**，`any-tts` recipe 正是这个组合 ⇒ **分发上要算两个权重**（`moss_tts_nano` 184.4 MiB + `tone_color_vc` 62.6 MiB ≈ 247 MiB），不是 62.6 MiB。

---

## B.3 `s2s`（语音到语音）—— **不能**为复刻/转风格提供替代路径 ❌

### 事实

| 加载器（12） | 用途 | 官方用例 |
|---|---|---|
| `audiosr` | **音频超分辨率**（提升采样率/清晰度） | `audiosr_basic_short_super_resolution` |
| `personaplex` | NVIDIA 的语音助手（可打断的对话） | `personaplex_packaged_voice_assistant`、`personaplex_raw_voice_prompt_wav`、`personaplex_warmed_all_paths_perf` |
| `vevo2` | 语音到语音 | `vevo2_s2s_routes` |
| `lfm2_audio` | 语音到语音 | `lfm2_audio_en_q8_s2s` |
| `miocodec` / `ming3_audio` | 语音编解码器（作为 s2s 的中间表示） | — |
| `apollo` / `reuse` / `sam_audio` / `sidon` / `universr` / `builtin_audio_utils` | 各自的 s2s 形态 | — |

### 结论

**`s2s` 的语义是「语音进、语音出」**，官方用例全部是**同一个人/同一段话的变换**（超分、对话、内容编辑），**没有一条是「A 的内容 + B 的音色」**。

⇒ **`s2s` 不是复刻或转风格的替代路径**。它真正的产品价值在别处：
- **`audiosr`（超分）** = **给 AI 音乐的产物做画质提升**（AI 音乐常见毛病：高频发毛、采样率不足）。⇒ 建议列入「AI 音乐产物后处理」的候选，**与复刻/转风格无关**。
- `personaplex`（NVIDIA 语音助手）= 交互式语音助手，**需要常驻服务 + 实时流**，与「四大类统一走 audio.cpp 同一 spawn 出口」的模型**不兼容**（常驻 + 流式），**不建议进本轮范围**。

---

## B.4 `sep`（分离）—— **不是**复刻路径，但是**「复刻 / 转风格」的前处理** ✅

### 事实

| 加载器（6） | 分离什么 | 官方用例 | 权重 |
|---|---|---|---|
| `mossformer2` | **语音**分离（人声/背景） | `mossformer2_separation` + `mossformer2_longform_speech` | `mossformer2-ss-16k-f16.gguf` 106.9 MiB |
| `tf_gridnet` | 语音分离 | `tf_gridnet_separation` + `tf_gridnet_longform_speech` | 见仓库 |
| `htdemucs` / `htdemucs_6stems` | **歌曲**分轨（4/6 轨） | `htdemucs_long_source_separation` + `htdemucs_pd_song_source_separation` | `htdemucs-q8_0.gguf` 59.1 MiB |
| `mel_band_roformer` | **人声**分离 | `mel_band_roformer_vocal` + `mel_band_roformer_pd_song_vocal` | 见仓库 |
| `bs_roformer` | 分离 | — | 见仓库 |

**另外：`ace_step` 自己有一个官方的抽人声路由** —— `ace_step_extract_vocals`（path cases），**不需要额外的分离权重**。

### 结论

`sep` **不是**复刻/转风格的实现路径（它不改变风格、也不做音色搬运），但它是**这两条路径的输入质量前置**：

- **复刻（`cover`）**：参考音频若混着伴奏/混响/环境音，模型会把这些**一起当风格学**，复刻出来的味道会跑偏。⇒ **先用 `sep`（或 `ace_step_extract_vocals`）抽出干净人声，再喂 `cover`** ⇒ 复刻质量显著提升。
- **转风格**：同理，先分离出「原曲的人声轨」再转，比拿整条混音去转更可控。
- ⇒ **建议（只建议，不实现）**：在 AI 音乐的「复刻 / 转风格」流程里，**加一个可选的前置「提取人声」步骤**，权重从 59.1 MiB 起。这条**独立于 T10 §3.3 的三能力定级**（定级不变），只是**提升已有能力的效果**。

---

## B.5 对 T10 §3.3「音乐三能力定级」的三处补正（不改定级，只补原因）

| # | T10 §3.3 原话 | 补正 |
|---|---|---|
| **B-1** | 「**没有独立的风格参考音频入口**（`--inspect` 实测 `supports_style_condition=0`、`supports_speaker_reference=0`；`style_ref` 仅 `vevo2` 声明）」 | **补上许可这一层**：CLI 的 `--batch-audio-role` **确实有 `style_ref` 这个角色**，且 `vevo2` 声明支持 —— 但 **`vevo2` 的许可是 CC-BY-NC-ND-4.0（不可商用）**（audio.cpp 官方许可表）。⇒ **商用路径上确实没有可用的风格参考入口**：不是「引擎没有」，而是「有的那个不能商用」。**结论不变，原因更完整了。** |
| **B-2** | 「`vevo2` 声明 `style_ref`」 | 同上：**`vevo2` 整族不可商用**（`tts` / `music` / `vc` / `edit` / `svc` / `s2s` 全覆盖）。⇒ 若曾考虑用 `vevo2` 做「一条命令覆盖四类」，**这条路在商用上走不通**，需在选型表里标红。 |
| **B-3** | 「续写 = ② 只支持部分」 | **补一条工程侧的低成本改善**：`sep` + `ace_step_extract_vocals` 可先把源音频的**人声轨**提取出来，再作为 `complete` / `cover` 的条件 —— **不是物理续接**，但比整条混音当条件的可控性好。**不改变「引擎无物理续接语义」这个定级。** |

---

## B.6 对「官方用例」的补正（一个重要的事实澄清）

批次 A 简报 §2.7 的情报：「官方范例 `audiocpp_cli_longform_music_gen_cases.json` 里 `ace_step` **只有 text2music**」—— **该文件属实**，实测它只有 **2 例**：`heartmula_music_generation_over_max_length` 与 `ace_step_turbo_text2music_600s_lyrics_truncation`，`ace_step` 那例确实是 text2music。

**但用例并不是「没人写过」** —— 编辑路由的官方用例在**另一个文件** `audiocpp_cli_path_cases.json`，`ace_step` 共 **7 例**：

| 用例 id | 路由 |
|---|---|
| `ace_step_turbo_text2music_long_chunk` | text2music |
| `ace_step_base_cfg_text2music` | text2music |
| **`ace_step_complete_source_audio`** | **complete** |
| **`ace_step_lego_guitar_from_piano`** | **lego** |
| **`ace_step_extract_vocals`** | **extract** |
| **`ace_step_cover_nofsq`** | **cover-nofsq** |
| **`ace_step_repaint_middle`** | **repaint** |

⇒ **修正 T10 §3.3 的根因表述**：

- T10 §3.3 的实测结论（复刻=① 原生支持、续写/转风格=②）**成立且被加强** —— 编辑路由**有官方用例**，不是野生用法。
- 但「`local-audio.mjs:92` 写死 `text2music`」的**根因**应表述为：**官方用例是有的，但写在 `path_cases` 这个「路径测试」文件里（228 例中 path 类 191 例），而工程侧只按「生成」用例去找**，所以没人把 `cover`/`repaint`/`complete`/`lego` 接进产品。
- ⇒ **对工程量的影响**：阶段 1 的接线工作**比「从零发明用法」轻** —— 直接照 `audiocpp_cli_path_cases.json` 的 `requests` 形状照抄即可（T11 §5.4 实跑的 `--request-sequence` 就是照它构造的，字段映射见 `tools\audiocpp_cli\run_audiocpp_cli_path_tests.py:169-242`）。

---

**本附录的取证方式**：`audiocpp_cli.exe --list-loaders --json`（133 个加载器，只读自省）；`model_specs\*.json` 逐个解析 `tasks` / `runtime.tags` / `status` / `ui.tags`；`tools\audiocpp_cli\audiocpp_cli_path_cases.json`（191 例）与 `audiocpp_cli_longform_music_gen_cases.json`（2 例）逐条解析；`audiocpp_cli.exe --list-recipes`（2 个内置 recipe）；audio.cpp 官方 `docs/model_licenses.md`（许可与商用结论）；HF LFS 元信息（权重字节与 sha256）。

**本附录未做的事**：未改任何源码；**未改 `F:\HHAiAudio` 下的任何文件**（官方用例文件一个都没动）；未新增官方用例；未下载任何 5 GB 级权重；未触发正式构建/重建。
