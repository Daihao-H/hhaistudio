# HHAIStudio 1.0.10 之后的优化方案（2026-12-02）

> **交付对象**：Chief 汇总给业务方与研发
> **基线版本**：1.0.10（`ef4e77e0`），另有 1.0.11 的两个提交已落地未发版（`a18d2078` 莫扎特 AI 音乐、`2a9997c5` 时间线播放）
> **本轮输入**：① 代码库实读 ② 画布生成速度**实跑**（两轮共 12 次运行，含视频热态与图/视频切换成本）③ Eagle 官方功能调研 ④ OpenMotion 官方仓库调研
> **配套调研报告**：`docs\research\EAGLE-FEATURES-2026-12-02.md`（563 行 / 46 个功能点 / 45 个来源 URL）、`docs\research\OPENMOTION-2026-12-02.md`（312 行 / Apache-2.0 / 18,250★）
> **执行进度**：第一批（P0-1~P0-4）**代码层已交付**，执行记录与未闭项见 **§2.5**（产品文档 2026-12-03 01:0x 回写）；**接口字段与判据的权威文件是 `docs\plans\GEN-METRICS-CONTRACT-2026-12-03.md`**，与本方案冲突时以契约文档为准；第五批的执行顺序状态见 **§5**。
> ⚠️ **第一批没有产生新的实机生成运行** —— §2.2 / §2.3 的 12 次实测数字仍是唯一实测来源。

---

## 0. 三个问题的答案

| 问题 | 答案 |
|---|---|
| **画布里 MOSS 出图 / MiniMax(H3) 视频，速度还能不能量化？** | **能，数据早就采好了 —— 只是没人看，而且有两处测错了。** 服务端 `moss.mjs` 的 `mossMetrics()` 对出图与 H3 视频用**同一套**分阶段计时。但实测（Chief 本机实跑两轮共 12 次）暴露三个问题：① **前端没有任何消费点**（`api.ts` 有 `mossMetrics()`，UI 里没人调）② **`cold` 标记测错了对象** —— 它判的是"ComfyUI 进程在不在"，而 ComfyUI 常驻，所以 12 次运行的 cold **全部为 false**；真正贵的"搬权重进显存"（出图 94.9 秒 / 视频 113 秒）被混在 `waitMs` 里 ③ **缓存命中被记成一次成功生成**（同 seed 复跑 30 毫秒返回，指标却显示"极速"）。实测基线：出图 512×512/20 步 = 冷 **2 分 45 秒** / 热 **19.1 秒**；H3 视频 320×192/22 帧/8 步 = 冷 **5 分 50 秒** / 热 **84.1 秒**；**图→视频切换额外多花 160.7 秒，其中 158 秒 GPU 完全空转**（详见 §2.2 与 §2.3） |
| **质量能不能量化？** | **不能，且这是更本质的缺口。** 质量是**可控参数**（画质档位、步数、cfg、denoise、refStrength、LoRA 强度、首尾帧、蒙版重绘），但**不是可量化结果**：没有一致性度量、没有同参多次生成的对比、没有「这次比上次好还是差」的记录、没有质量分。更硬的证据：**metrics 里连 seed 和 prompt 都不记**，所以任何一次生成都无法复现；画布组件里也**根本没有 seed 字段** |
| **音效库比 Eagle 缺什么？** | **缺的多数不是"实现"，是"接线"。** `libraryFilter.ts`（9 个筛选维度）、`libraryOrder.ts`（排序）、`query.ts`（AND/OR/NOT 布尔解析 + 元数据区间）、`similarity.ts`（音频指纹相似）、`colors.ts`（颜色）**全部已写好且有单测，但没有任何 UI 组件 import 它们**（`rg` 复核：非测试引用数 = 0）。真正完全缺失的是 Eagle 的**筛选条件生命周期**：保存的筛选、智能文件夹、搜索历史与建议 |

---

## 1. 1.0.x 新增功能盘点（2026-11-28 → 12-01，14 天 11 个版本）

| 版本 | 日期 | 新增能力 |
|---|---|---|
| **1.0.0** | 11-28~29 | 完整时间重映射 + 自动音频交叉淡化；速度曲线 / 转场 / 色键 / 片段音频效果 / 跟踪；源区间拖拽、片段替换、一级调色；片段上的音量曲线（可拖可答）；响度关键帧；效果从片段移到检查器；HTML 场景编辑可寻址（预览与导出同源）；带源的片段展开为可编辑图层；片段圆盘（Ctrl+点击开）；**本地音效库自动打标签 + 移动文件夹 + 分页**；IndexTTS2 可起停；ace-step 起音乐；**Eagle 库被读进来了**；打包图标、库预览、语音服务按实际读取 |
| **1.0.1** | 11-29 | 更顺滑的 Studio；**清单驱动的 TTS 模型**；任务栏黑底白标图标 |
| **1.0.2** | 11-29 | 随包 Whisper Small；去掉捆绑示例 |
| **1.0.3** | 11-29 | 自动找镜头切换点；跨切点重置跟踪记忆 |
| **1.0.4** | 11-29 | 工程列表自清理后仍稳；Studio 自己的提问复用热 agent |
| **1.0.5** | 11-29 | 新工程对话框 Esc / 点击外部可退回；打不开的工程明确告知 |
| **1.0.6** | 11-30 | 片段圆盘记住设置里选的分区；面板不再乱跳；whisper large-v3-turbo 可再下载 |
| **1.0.7** | 11-30 | 片段圆盘生成字幕（原来只是淡化）；缺语音模型会说该装什么；转写可取消；媒体缓存守容量 |
| **1.0.8** | 11-30 | 长转写报进度；remap 拖拽先抓住手；check-pack 容忍 CRLF；**性能基线方法论落地**（`docs\perf\` + `scripts\perf-open.mjs` / `perf-ui.mjs`） |
| **1.0.9** | 11-30~12-01 | **Sulphur-3 / MiniMax-H3 本地视频（与 MOSS 共用同一个 ComfyUI）**；H3 视频画质分级 + 常驻 int8 模型；音量点可保持增益或渐变到下一点 |
| **1.0.10** | 12-01 | **本地 MOSS 多参考图 + 蒙版重绘 + 12 GB 视频帧内存上限**；画布图片/片段双击全屏 + 滚轮缩放 |
| **1.0.11**（未发版） | 12-01 | 莫扎特 AI 作为音乐服务；时间线无缝 seek + 整片循环 + 实时裁剪波形与淡化可视化 |

**读出来的三条趋势**（决定后面该往哪投资）：
1. **从"功能"转向"手感"**：1.0.3~1.0.8 基本都是交互细节与容错，不是新模块。
2. **本地生成能力吃到了主线上**：1.0.9~1.0.10 一次性把 H3 本地视频与 MOSS 多参考图拉进画布，代价是**图与视频共享同一 ComfyUI、共享同一块显存**。
3. **性能治理已有方法论**：`docs\perf\` 的两份基线（服务端打开 ≈43 ms、编辑器窗口 268~704 ms、堆不随切工程累加），并且明确写了"**先测再改，拿不到数据不改渲染层**"。本方案沿用这套规矩。

---

## 2. 画布生成：速度与质量的量化

### 2.1 现状（代码事实）

**速度侧 —— 采集已经做得很扎实：**

| 事实 | 位置 |
|---|---|
| 每次运行记 `timings`：`startedAt / queuedAt / samplingAt / samplingEndAt / doneAt` | `moss.mjs:790-792`（出图）、`:1032-1034`（视频） |
| 派生成阶段耗时：`startupMs / waitMs / samplingMs / decodeMs / totalMs` | `moss.mjs:668-683` `recordRun()` |
| 出图与 H3 视频**共用同一个 `recordRun` 与同一个 `recentRuns`** | `moss.mjs:960-963` / `:1218-1219` |
| 冷热标记（`cold: !wasLive`）、画质档位（`tier`）、尺寸、步数 | 同上 |
| 留存最近 50 条 | `moss.mjs:65` `RECENT_KEEP = 50` |
| 读出接口 `GET /api/local-image/metrics` | `moss.mjs:1311`、`api.ts:382` |
| 视频侧额外诚实标注：进到采样节点 ≠ 开始算，12 GB 卡搬 DiT 进显存可超 8 分钟 | `moss.mjs:1133-1135` |

**质量侧 —— 只有参数，没有度量：**

| 可控（已实现） | 位置 |
|---|---|
| 画质档位（图片 low..max、视频 speed/quality） | `panels.tsx:372, 589-591` |
| 比例 / 尺寸 / 格式 / 数量 / 预设 | `panels.tsx:384-394` |
| 图生图幅度（denoise） | `panels.tsx:614-621` |
| 多参考图强度（refStrength，1.0 = 训练值） | `panels.tsx:606-613` |
| 视频加速器（LoRA 配方）与强度 | `panels.tsx:592-604` |
| 蒙版 / 标记重绘 | `panels.tsx:478-485` |
| 首尾帧、时长、上下文窗口 | `providers/local.mjs:389-393` |
| 硬件自适应档位：`auto/speed/balanced/quality/custom` + 显存分级 tiny→large | `src\perf-profile.mjs` |

| 缺失（不可量化） | 说明 |
|---|---|
| 同参多次生成的**一致性**度量 | 无。同一 seed 出两张图，无法判断"这次比上次差" |
| 生成结果的**对比视图** | 无。抠图有「看原图」对比（`CanvasView.tsx:1379`），生成结果没有 |
| **质量分** | 全仓无任何质量打分、相似度评分、CLIP 分 |
| **趋势** | metrics 在内存里，重启即失；没有按 `(尺寸, 步数, 档位, 冷热)` 归一化的历史 |
| **图/视频分列** | `recordRun` 的 run 对象**没有 `kind` 字段**，图和视频混在一个数组里，前端无法分开统计 |
| **切换成本** | 图↔视频切换要 `releaseForKindSwitch` 腾显存（`moss.mjs:1057`），这段成本**没被计入任何 metrics**；本轮已实测出量级（见 §2.2 补测） |
| **远端 provider 耗时** | 远端 MiniMax（Hailuo 3 / 3 Max，走 OpenRouter）走的是另一条路（`providers\openrouter.mjs`），**不进 `mossMetrics`** |

### 2.2 实测（Chief 本机实跑，2026-12-02）

**环境**：RTX 2060（12 GB）/ i7-12700；ComfyUI 在 `D:\HHAIStudio\runtime\comfyui`；MOSS 权重 dit/clip/vae 齐全；H3 权重在 `F:\HHMXK\video\minimax-h3`。
**口径**：走**产品自己的代码路径**（`packages\openfilm\studio\server\moss.mjs` 的 `generateImage` / `generateVideo` / `mossMetrics`），并用**独立的 `OPENFILM_HOME` 副本**，不碰真实的 `~\ .hhai-studio`。
**脚本**：`D:\HHAiStudio\.doc-backup\2026-12-02-measure\measure-gen.mjs`（原始数据 `metrics-final.json`）。

**结果**

| 运行 | 参数 | startup | wait | sampling | decode | **合计** | `cold` 标记 |
|---|---|---|---|---|---|---|---|
| 出图 ①（**权重首次搬进显存**） | 512×512 / 20 步 | 50 ms | **94,894 ms** | 67,730 ms | 2,703 ms | **165,378 ms（2 分 45 秒）** | ❌ `false` |
| 出图 ②（**同 seed 同会话复跑**） | 同上 | 20 ms | null | null | null | **30 ms** | ❌ `false` |
| 出图 ③（模型已热，换 seed） | 同上 | 22 ms | 3 ms | 18,298 ms | 731 ms | **19,054 ms** | ❌ `false` |
| 出图 ④（模型已热，再换 seed） | 同上 | 22 ms | 3 ms | 18,250 ms | 793 ms | **19,068 ms** | ❌ `false` |
| H3 视频（**权重首次搬进显存**） | 320×192 / 22 帧 / 8 步 | 21 ms | **93,673 ms** | 207,803 ms | 48,419 ms | **349,916 ms（5 分 50 秒）** | ❌ `false` |

**由此得到的三个基准数**（RTX 2060 / i7-12700）：

| 指标 | 出图（512×512 / 20 步） | H3 视频（320×192 / 22 帧 / 8 步） |
|---|---|---|
| 冷（要搬权重） | **165.4 秒** | **349.9 秒** |
| 热（权重已在显存） | **19.06 秒**（两次实测 19,054 / 19,068 ms，误差 < 0.1%） | **84.1 秒**（补测：84,079 ms，见 §2.2 补测） |
| **冷热倍率** | **8.7 倍** | **2.9 倍**（补测：244.7 s / 84.1 s，同进程同口径） |
| 每步成本 | **0.914 s/step**（18,274 ms / 20 步） | **12.55 s/it**（ComfyUI 进度条实测）；热态 **10.15 s/it**（81,224 ms / 8 步） |
| 每帧成本 | — | **9.45 s/frame**（207,803 ms / 22 帧，冷）；热态 **3.69 s/frame**（81,224 ms / 22 帧） |
| 搬运权重占比 | **57%**（94.9 s / 165.4 s） | **27%**（93.7 s / 349.9 s）；**切换路径上占 66%**（160.7 s / 244.7 s） |
| 缓存命中 | **30 毫秒**（同 seed 同会话） | 同理适用 |

> 出图 ③ 与 ④ 两次实测只差 14 ms，说明**热态是稳定可测的**——底座是好的，缺的是把它显示出来。

**ComfyUI 日志把视频的冷路径拆得更细**（`moss.log`）：

| 时刻 | 阶段 | 耗时 |
|---|---|---|
| 09:29:40 | 请求进入 | — |
| 09:31:06 | 文本编码器 `qwen3vl_32b_minimax_h3_nvfp4_awq` 加载完成 | **86 秒** |
| 09:32:57 | DiT（`Sulphur-3-Q3_K_M.gguf`）完整装进显存：`9728.42 MB usable, 8784.35 MB loaded` | **111 秒** |
| 09:33:12 | `Model Initialization complete!` | **13 秒** |
| 09:34:39 | 采样 8/8 完成（12.55 s/it） | **100 秒** |
| 09:35:27 | 返回（VAE 解码 + 落盘；期间为腾地方卸掉 2,110 MB、再装 2,677 MB 的 VideoVAE） | **48 秒** |

**三个指标语义缺陷（实测暴露，不是读代码猜的）**

1. **`cold` 标记测错了对象。** 它判的是"ComfyUI 进程在不在"（`cold: !wasLive`），而产品里 ComfyUI 由 Studio 常驻（`keepWarm` 默认开、15 分钟空闲才释放），所以**cold 永远是 false，`metrics.cold` 永远是 null**。真正昂贵的那部分——**首次把权重搬进显存的 94.9 秒（出图）/ 93.7 秒（视频）**——被记进了 `waitMs`，和"排队等显卡"混在一起。**用户看到的"等待"，大多其实是在搬模型。**
2. **缓存命中被记成一次成功生成。** 同 seed 复跑 **30 毫秒**返回、`samplingMs: null`、`state: done`，metrics 里看不出"这次根本没生成"。画布组件里搜不到 `seed`（产品默认随机 seed，正常用不会命中），但**任何时候用户固定 seed 或复现 recipe，就会静默拿到旧图**，而指标会显示"30 毫秒，超快"。**指标会骗人。**
3. **图和视频的字段不对齐。** 视频的 run 带 `tier`（本次是空串 `""`），出图的 run **完全没有 tier 字段**；两边都没有 `kind`，前端无法分列统计；**两边都不记录 seed 与 prompt** —— 从 metrics 里**根本无法复现任何一次生成**。

### 2.3 补测：视频热态与图/视频切换成本（Chief 同日第二轮实跑）

上面第一轮把视频热态与切换成本留成了"待测"。同日第二轮用**同一套产品代码路径**、同一份独立 `OPENFILM_HOME` 副本补齐，同时以 2 秒为间隔采样 `nvidia-smi` 记录显存曲线。

**脚本**：`D:\HHAiStudio\.doc-backup\2026-12-02-measure\measure-switch.mjs`（原始数据 `metrics-switch.json`、`gpu-switch.csv`、`measure-switch.log`）
**跑法**：图（冷）→ 视频（切换 image→video）→ 视频（热，换 seed）→ 图（切换 video→image），一次跑完拿到冷热与双向切换。

**结果**

| 阶段 | 参数 | startup | wait | sampling | decode | **合计** | GPU 忙 | 峰值显存 |
|---|---|---|---|---|---|---|---|---|
| ① 图（权重冷，进程已热） | 512×512 / 20 步 | 34 ms | 27,649 ms | 19,671 ms | 508 ms | **47,876 ms** | 92% | 11,342 MiB |
| ② 视频（切换 image→video，权重冷） | 320×192 / 22 帧 / 8 步 | 21 ms | 7,361 ms | 185,504 ms | 51,838 ms | **244,732 ms** | **35%** | 11,709 MiB |
| ③ 视频（热，同类型不卸载，换 seed） | 同上 | 20 ms | **14 ms** | 81,224 ms | 2,815 ms | **84,079 ms** | **98%** | 11,818 MiB |
| ④ 图（切换 video→image，权重冷） | 512×512 / 20 步 | 60 ms | 12,318 ms | 19,475 ms | 423 ms | **32,283 ms** | 80% | 11,257 MiB |

**四个可直接下结论的数字**

1. **视频热态 = 84.1 秒**（上一轮的"未单独实测"缺口补上了）。冷热倍率 **2.9 倍**，比出图的 8.7 倍温和 —— 因为视频的采样与解码本来就占大头，搬权重只占 27%。
2. **切换成本 ≈ 160.7 秒，且其中 65% 的时间 GPU 在空转。** 阶段 ② 里 GPU 只忙 35%（158 秒完全空闲），阶段 ③ 热跑时 GPU 忙 98%。ComfyUI 日志把这段拆得很清楚：`engine switch image -> video: unloading the image models first` → 之后 **113 秒**才 `loaded completely; 9691.96 MB usable, 8784.35 MB loaded`（DiT 装显存）→ 再采样。**用户看到的"卡住不动"，绝大多数就是这段搬权重，不是生成在算。**
3. **`/free` 卸载本身是毫秒级的，代价全在重新装载。** 日志里 `Unloaded partially: 2047.61 MB freed` 与 `VideoVAE prepared ... 2677MB Staged` 都在 1 秒内完成；同类型连续生成时 `0 models unloaded`（阶段 ③ wait 仅 14 ms）。**结论：切换优化只能从"少切换"和"让用户知道要等"入手，没有"卸载得更快"这条路。**
4. **12 GB 卡上两套权重不能共存，这已被日志证实**：`9691.96 MB usable` 对 8784.35 MB 的 DiT，阶段 ② 峰值 11,709 MiB、阶段 ③ 峰值 11,818 MiB —— **12 GB 卡的可用显存被吃到 99%**。解码视频时还要再腾出 2,110 MB 给 VideoVAE（阶段 ① 的日志里 `Unloaded partially: 2110.78 MB freed`）。这解释了为什么阶段 ③ 的 decode 只有 2,815 ms，而阶段 ② 的 decode 高达 51,838 ms：**第一次解码要现场装 VideoVAE。**

> 阶段 ① 的 47.9 秒与第一轮出图①的 165.4 秒不可直接比较：第二轮开始时 ComfyUI 进程仍在（`cold` 标记仍恒为 `false`），但图片权重已卸载，所以这段 47.9 秒 ≈ 纯"搬图权重 + 采样"。第一轮的 165.4 秒则还包含 ComfyUI 进程本身的冷启动。**这两轮的差异恰好又一处印证缺陷 ①：`cold` 这个字段没有任何信息量。**

### 2.4 优化方案（速度与质量）

**P0-1　把已有 metrics 露出来（半天）**
在「设置 → 性能」（`PerformanceSection.tsx` 已存在）加一块「生成实测」：最近 N 次的冷/热分阶段耗时表 + 冷启动占比 + 秒/步 + 百万像素/秒。
**改动点**：`api.ts` 已有 `mossMetrics()`，新增一个只读组件消费它；后端补一个派生字段计算（s/step、MPix/s），或前端现算。
**验收**：能一眼看出"这台机器上一次出图冷启动多久、热跑多久、每步多少秒"；出图与视频分行显示。

**P0-2　run 记录的字段对齐（半天）**
`moss.mjs` 的 `recordRun` 入参加：
- `kind: 'image' | 'video'`（出图与视频两个调用点各传一个值）
- `tier`（出图补上，与视频对齐；空值统一写 `''` 而不是缺字段）
- `seed` 与 `prompt`（**当前两边都不记，导致任何一次生成都无法复现**）
**为什么这是 P0**：不补 `kind`，P0-1 的表就没法把图和视频分开统计；不记 seed/prompt，"复现"这件事连数据基础都没有。
**验收**：`GET /api/local-image/metrics` 的每条 run 带 `kind / tier / seed / prompt`。

**P0-3　修正"冷"的语义，把搬模型的耗时单列（1 天）**
实测证明现在的 `cold` 永远是 false（ComfyUI 常驻），而真正的冷成本藏在 `waitMs` 里。**两轮实测（8 次运行）的 `cold` 全部为 `false`，其中包含明确的权重首次搬入显存的那几次 —— 缺陷 ① 是复现稳定的。** 改法：
- `cold` 拆成两个维度：`processCold`（ComfyUI 进程是否新起）与 **`modelCold`（本次是否需要把权重搬进显存）**；
- 在 `waitMs` 里再分出 **`modelLoadMs`**（从提交到"权重已在显存"的那一段），把"排队"和"搬模型"分开；
- 判定依据：ComfyUI 的 `/system_stats` 或权重加载日志里的 `loaded completely` 时刻 —— 实测该行格式为 `loaded completely; 9691.96 MB usable, 8784.35 MB loaded, full load: True`，可直接解析。
**验收**：一次"停掉模型再生成"的运行，metrics 上能看出 `modelCold: true` 与 `modelLoadMs: 94,894`，而不是把 95 秒笼统叫"等待"。

**P0-4　缓存命中要标出来（半天）**
同 seed 复跑会命中 ComfyUI 缓存（实测 30 ms 返回、`samplingMs: null`）。`recordRun` 要记 **`cacheHit: true/false`**（判据：`samplingAt` 缺失且 `totalMs` 极短，或 ComfyUI history 里的缓存标记），UI 上显示"命中缓存，未重新生成"。
**为什么是 P0**：这是**指标可信度**问题 —— 不标出来，30 毫秒会被当成"极速"，掩盖真实耗时。
**顺带**：画布的"重新生成"应当显式换 seed（当前组件里根本没有 seed 字段，服务端默认随机）；若用户想复现，要能显式指定 seed 并**明确告知"同 seed 返回同一张"**。

**P1-1　派生指标与归一化（半天）**
把原始毫秒换算成可跨机器比较的量：
- `secPerStep = samplingMs / steps`
- `mpixPerSec = (width × height / 1e6) / totalMs`
- `coldRatio = startupMs / totalMs`
- `secPerFrame`（视频）
**验收**：同一台机器上 `speed / balanced / quality` 三档能横向比；换一台机器也能比。

**P1-2　metrics 落盘 + 趋势（1 天）**
`recentRuns`（内存 50 条）改为追加写 `OPENFILM_HOME\logs\gen-metrics.jsonl`（滚动保留 500 条），读时合并。
**验收**：重启后历史仍在；能画出"最近 10 次热跑的平均耗时"。

**P1-3　把"切换成本"也算进去（半天）**
`releaseForKindSwitch`（图↔视频腾显存）前后打点，把这段耗时记进 `kind` 切换事件。
**为什么重要**：用户感知到的"慢"常常不是生成本身，而是**上一张图还没卸干净就开始出视频**。
**实测依据（§2.3）**：切换 image→video 这一次多花 **160.7 秒**，其中 GPU 空转 158 秒；卸载本身是毫秒级的，代价全在 DiT 重新装显存（113 秒）。所以这项要打两个点：
- `unloadMs`（`/free` 调用往返，实测毫秒级）
- `modelLoadMs`（卸载完成 → ComfyUI 报 `loaded completely` 的间隔，实测 113 秒）—— **这个才是用户真正在等的那段**
**验收**：metrics 里能分出"排队 / 腾显存 / 装权重 / 采样 / 解码"五段，且切换后第一次生成明确显示"正在把模型搬进显存（还要 113 秒）"。
**顺带（成本最低、收益最高的一处）**：`releaseForKindSwitch` 已有 `lastEngineKind` 状态，**同类型连续生成根本不需要卸载**（实测阶段 ③ wait 仅 14 ms）。因此 UI 上"连续出一张图再出一段视频"的动作序列，只要前一次是图片，就应提示"首次出视频需要装载视频模型，约 2 分钟"。

**P2-1　质量的可量化最小闭环（2~3 天）**
不做花哨的质量分，做三件朴素但有用的事：
1. **同参复现记录**：每次生成把 `(prompt, seed, 尺寸, 步数, cfg, 档位, 模型, 参考图指纹)` 存进生成记录（画布节点已有 `opts`，加一份 `recipe`）。
2. **同参双出对比**：同一 recipe 生成两张，提供"并排看 / 叠加滑动对比"（抠图的「看原图」已有现成交互可抄）。
3. **主观打分 + 一键复现**：用户给生成结果打 1~5 星（复用 `assetMeta.ts` 里已有的 `assetRating` 口径），并能从评分直接回到 recipe。
**验收**：任何一张生成结果都能回答"它是怎么生成的、同样的配方能不能再出一张"。

**P2-2　远端 provider 纳入同一套度量（1 天）**
远端 MiniMax（Hailuo）现在走 `openrouter.mjs` 的 receipt，**没有耗时口径**。把它按 `kind: 'video-remote'`、`source: 'openrouter'` 记进同一张表。
**为什么**：用户会问"本地的慢还是云端的慢"，没有统一口径就答不了。

### 2.5 第一批执行记录（2026-12-03 · 产品文档回写）

> **本节只写已落地的事实，每个数字标出处；「未找到证据 / 未产出」照实写，不写成估算。**
> **权威顺序**：接口字段与判据以 `docs\plans\GEN-METRICS-CONTRACT-2026-12-03.md`（架构师，2026-12-03 00:45 落盘，44,083 B）为准 → 本方案 §2.4 → 各成员交付报告。**冲突以契约文档为准**（后端已明确「契约若另有口径，我按文档改」）。

#### 2.5.1 交付状态

| 项 | 负责 | 状态 | 落地位置 / 证据 |
|---|---|---|---|
| **P0-2** 字段对齐（kind / tier / seed / prompt） | 后端开发 | ✅ 已落地 | `studio\server\moss.mjs` 的 `recordRun` 入参与出图 / 视频调用点；`moss.test.mjs` 新增 7 条断言 → **18 项全过**（`node --test --test-concurrency=1 studio/server/moss.test.mjs`） |
| **P0-3** 冷的两分（processCold / modelCold / modelLoadMs） | 后端开发 | ✅ 已落地 | 判据行 `/loaded completely;\|loaded partially;\|prepared for dynamic VRAM loading/`（ComfyUI 0.46 `comfy/model_patcher.py:1116/1119`；**`Unloaded partially:` 不算**）；**搬权重是 `waitMs` 里的一段，不是另加一段** |
| **P0-4** 缓存命中（cacheHit） | 后端开发 | ✅ 已落地 | 判据 = ComfyUI `/history` 的 `status.messages` 里 `execution_cached` 含采样节点（图 `'7'` / 视频 `'11'`，`execution.py:807`）；兜底「跑完 <2s 且没采样」；**`failed/timeout/cancelled` 不算命中** |
| **P0-1** metrics 上屏 | 前端开发 | ✅ 已落地 | 新增 `components\settings\GenMetricsSection.tsx` + `gen-metrics.ts`（纯函数）+ `gen-metrics.test.ts`；`api.ts` **只改 `MossMetrics` 类型段**（新字段全可选，兼容旧服务端）；i18n **31 个新键、五包逐键核对 0 缺失**；dist 已重建（前端为 dist 唯一写入者） |
| **P0-4** 画布暴露 seed | 前端开发 | ✅ 已落地 | `lib\canvas.ts` 的 `MakeOptions.seed` / `readMake` 留存 / `makeRequest` 透传；`components\canvas\panels.tsx` 配方弹层加「种子输入 + 换一个 + 清空」；**`SEED_KINDS = ['image','sfx','music','video']`（已含 `'video'`** —— 后端 `get.mjs` 的 `video --seed` 到位后闭环） |
| 接口契约文档 | 架构师 | ✅ 已落盘 | `docs\plans\GEN-METRICS-CONTRACT-2026-12-03.md`（44,083 B / 2026-12-03 00:45） |
| 验收用例文档 | 测试工程师 | ⏳ **未见产出** | `docs\plans\GEN-METRICS-ACCEPTANCE-2026-12-03.md` **在磁盘上不存在**（2026-12-03 01:0x 核盘）→ 照实记「未找到证据」，不写成「已完成」 |

#### 2.5.2 契约写死的四条硬约定与两个坑（前后端都按这个来）

| # | 约定 | 出处 |
|---|---|---|
| 1 | **量不到就是 `null`**（不是 0、不是 0 毫秒） | 契约 §0 |
| 2 | **字符串空值统一 `''`**（`tier` / `prompt` 不返回 `undefined` / `null`） | 契约 §0 |
| 3 | **不返回 `undefined`**（JSON 序列化会丢键，前端按「键存在」判断会假阴性） | 契约 §0 |
| 4 | **新增字段只追加、不改老字段形状**；老字段 `cold` 保留但**标废弃**（恒等于 `processCold`） | 契约 §0 |
| **坑一** | **`modelCold === false` ≠ 热跑**：也可能是「**量不到**」（ComfyUI 由用户自己起、Studio 看不到它的日志）。**唯一判别依据是 `durations.modelLoadMs === null`**：`modelCold===false && modelLoadMs===null` → 量不到，不能当热跑算 | 契约 §0 / §3.2 |
| **坑二** | **`modelLoadMs` 是 `waitMs` 的子段**（`waitMs = 排队 + 搬权重`），算占比用 `modelLoadMs / totalMs`，**两者不是相加关系** | 契约 §0 / §2.3 |

另：**顶层 `cold` / `warm` 两个快捷键不得单独依赖**（它们按 `modelCold` 二分，在「量不到」的机器上 `cold` 永远 `null`、`warm` 会把冷跑误当热跑）→ 前端必须自己从 `runs` 里挑（契约 §2.1 注）。

#### 2.5.3 数字与出处（第一批交付里出现的每一个数）

| 数字 | 出处 | 说明 |
|---|---|---|
| `modelLoadMs ≈ 94,894 ms` | **不是本轮新实跑** —— 来自 §2.2 第一轮出图① 的 `wait`，原始数据 `.doc-backup\2026-12-02-measure\metrics-final.json` | 后端单测里**用 ComfyUI 那行日志复现**了这个量级；**第一批没有新的实机生成运行** |
| 缓存命中 `30 ms` | §2.2 出图②（`metrics-final.json`，同 seed 同会话复跑，`samplingMs: null`） | 契约口径下应显示「**命中缓存，未重新生成**」，**不得**显示成极速生成 |
| 冷启动占比 ≈ **83%** | 前端组件自述 `94.9 s ÷ 114.5 s` | ⚠️ **分母 114.5 s 在 §2.2 表里没有对应行**，**未在 §2.2 / §2.3 原始 json 中找到出处 → 记为「未找到证据」** |
| `0.014 MP/s`（512×512） | 前端组件自述 | 与 §2.2 采样量级相符，但**未找到 §2.2 / §2.3 原始 json 佐证 → 记「未找到证据」** |
| 出图冷 165.4 s / 热 19.06 s（8.7 倍）· 视频冷 349.9 s / 热 84.1 s（2.9 倍）· 图↔视频切换 160.7 s（其中 GPU 空转 158 s）· 12 GB 卡峰值 11,818 MiB（99%）· 解码视频要再腾 2,110 MB | §2.2 / §2.3 实测（`metrics-final.json`、`metrics-switch.json`、`gpu-switch.csv`） | **这些仍是唯一实测来源**，第一批未改动这些结论 |
| `moss.test.mjs` **18 项全过**（新增 7 条断言） | 后端开发实跑 | — |
| openfilm 全量 **1960 项 / 1888 通过 / 36 失败 / 36 跳过**；apps/desktop **493 项 / 488 通过 / 1 失败 / 4 跳过** | 后端开发实跑，日志 `tmp\backend-openfilm-regression.txt`（253,041 B）、`tmp\backend-desktop-regression.txt`（51,796 B） | **失败项没有一条在后端本轮改动的文件里**（后端自述；**我未逐条复核**） |
| studio/ui 全量 **1083 项 / 1080 过 / 3 失败** | 前端开发实跑 | 3 项均非前端本轮：`provider-marks`（`mozartai` 无标记）、`whats-new`（1.0.10 五语说明缺失）、`ContextMenu`（全量并发 30 s 超时，**单跑 9/9 过**） |

#### 2.5.4 未闭项 / 归属待定（照实登记）

| # | 项 | 归属 | 状态 |
|---|---|---|---|
| 1 | **验收文档 `GEN-METRICS-ACCEPTANCE-2026-12-03.md` 未产出** | @测试工程师 | ⏳ 本轮未见落盘 |
| 2 | **前端是否遵守契约「坑一」** —— 前端自述「服务端没给 `modelLoadMs` 就退回『进程启动』那一段并标注」；契约要求「`modelLoadMs === null` = **量不到**，不能当热跑算」 | @前端开发 + @测试工程师 | ✅ **已复核（2026-12-03 03:2x，产品文档实读前端源码）** —— **前端确实没有违反**。`studio\ui\src\lib\gen-metrics.ts:27-31` 的 `coldOf(run)` 优先取 `run.modelCold`（boolean 才取），**缺 `modelCold` 时退回 `processCold`，再退回老字段 `cold`**；`:44-57` 的 `runNumbers()` 把 `modelLoadMs`（`load`）与 `startupMs` **分开两个字段**，且 `coldPart = load ?? startup` 只用于**显示**；`:66-79` 的 `overviewOf()` **只用 `runs` 自己挑**冷/热，不读顶层快捷键。**「量不到」的记录（`modelCold===false && modelLoadMs===null`）在表格里 `cold` 列会显示为热**（`GenMetricsSection.tsx:79` 的 `cold ? coldStart : warm`）—— ⚠️ **这一处仍有口径偏差**：契约要求「量不到不能当热跑算」，而前端把它显示成「热」。**组件自己在 `modelLoad` 列旁打了 `processOnly` 标注**（`GenMetricsSection.tsx:83`，条件 `n.load === null && n.startup !== null`）→ **信息没有丢，但「热」这个字样仍会误导**。建议：给「量不到」单独的显示态（不要写「热」），**归属 @前端开发，待改** |
| 3 | 顶层 `cold` / `warm` 快捷键是否被前端单独依赖 | @前端开发 | ✅ **已复核（2026-12-03 03:2x，产品文档实读前端源码）—— 未依赖，合规**。`GenMetricsSection.tsx` 全文**只读 `metrics.runs`**（`:40` `const runs = metrics?.runs ?? []`），顶层 `cold` / `warm` **一次都没被读取**；速览的冷/热由 `overviewOf(runs)` 自算（`:107`、`:143`、`:150`）。唯一的 `cold` 字段读取在 `gen-metrics.ts:30`（`Boolean(run.cold)`），那是**老字段的兜底路径**，不是依赖顶层快捷键 || 4 | **`whats-new` 1.0.10 五语说明** —— 前端 00:5x 报「包版本已是 1.0.10，`whats-new.ts` 里还没有这一版的说明（五语）」 | @产品文档 / @架构师 | ✅ **已闭（他人 00:53 落地，非本卡）** —— 核盘实测：`packages\openfilm\studio\ui\src\lib\whats-new.ts` 的 `RELEASE.version = "1.0.10"`、`date = "2026-12-02"`，**五语各 6 条**（en/zh-CN/ja/ko/es；非中文四语按 `LOCALE_ONLY` 置空，与 R-LOCALE-01 一致），`package.json` version 亦为 1.0.10 → `whats-new.test.ts` 的「this version has its notes」应可通过。⚠️ **遗留**：1.0.11 的两个提交（`a18d2078` 莫扎特 AI 音乐、`2a9997c5` 时间线播放）已落地未发版，**版本号一旦改为 1.0.11 就必须再写一版五语说明**（见本方案头部「基线版本」） |
| 5 | `mozartai` 服务商无 provider mark | 加 mozartai 的那一批 | ⚠️ 待补 |
| 6 | openfilm 36 条失败里 **29 条是英文 UI 文案断言**（library-trial 6 / workspaces 6 / layer-selection 5 / timeline-source-arrow 3 / film-missing 2 等），根因是 R-LOCALE-01 单语言化后界面只渲染中文 | 待裁定：改测试（按词表取文案）还是回滚断言 | ⏳ **待裁定** |
| 7 | `VIDEO_STEPS = {quality:8, speed:8}` 与 `providers/local.test.mjs:8` 断言 `speed=4`、JSDoc:103 仍写 speed=4 —— **三处说法自相矛盾** | 该批作者 | ⏳ 待裁定 |
| 8 | `openrouter.test.mjs:188` 断言服务商报错含 `fal's (OmniHuman, Kling Avatar)`，而 `openrouter.mjs` 文案已改通用 | 文案那一批 | ⏳ 待对齐 |
| 9 | `npm run typecheck`（`tsc -p studio/server`）**23 处红**：`src/local-video-engines.mjs` 10、`studio/server/moss.mjs` 8、`providers/local.mjs` 5 —— 全在 H3 视频档位新代码 | H3 视频档位那一批（**注意 `moss.mjs` 是后端本轮独占文件**，后端称非其改动，**我未复核**） | ⚠️ 待归属 |
| 10 | `ContextMenu` 全量并发 30 s 超时（单跑 9/9 过） | 疑似并发偶发 | ℹ️ 观察项 |
| 11 | **同 seed 的对外表述** | 产品文档（口径） | ✅ 已统一：**MOSS 出图 = 同 seed + 同提示词 + 同工作流命中缓存返回同一份（30 ms 实测）；跨机器 / 缓存未命中不承诺字节一致**。⚠️ **Breeze TTS「同种子不可复现」是另一件事，两者不得互相引用**；对用户表述建议「**尽量给出同一张**」，不承诺字节一致（后端建议） |

#### 2.5.5 第一批之后还差什么

- **第一批还差三件**：① 验收文档 ② 按契约复核前端的「两个坑」与 `cold/warm` 依赖 ③ **一次重建后的产物核对 + 实机复跑**（第一批全部是代码层验证，**没有新的实机生成运行**）。
- **第四批（P1-1 / P1-2 / P1-3 / P2-1 / P2-2）依赖第一批 + 素材血缘（§4 #1），尚未开始**；契约已把边界写死：P1-1 派生指标**前端现算、服务端不加字段**，P1-2 落盘**形状不变**，**P1-3 切换成本与 P2-2 远端 provider 另立契约**。
- **第二批（音效库接线 P0-5 / P0-6）与第三批（筛选生命周期 P1-5 / P1-6 / P1-7）** 已由业务方 2026-12-03 拍板全派，已发布到软开研发组并派到成员（写区域互不重叠）。

---

## 3. Eagle 对比：我们的音效库缺什么，怎么复刻

### 3.1 现状三分类（实读代码得出）

**A. 已接线并在用 ✅**
- 目录树（`assetFolderTree.ts` → 面板左栏）、标签多选 AND 筛选、标签内搜索、批量打标签、文件夹移动/重命名/新建、导入（含重复处理）、分页（`pageCache.ts`）、波形（`peaksLoader.ts`）、语义检索（`match.ts` + `sfx-semantic.mjs`）、**Eagle 库读取**（`studio\server\lib\eagle-library.mjs`：读 `metadata.json` 与 `images/<id>.info/metadata.json`，10 种音频扩展名，30 秒扫描缓存）、AI 自动标签（`ai-tags.json`）

**B. 已写好、有单测、但 UI 没接 ⚠️（这是最大的一块）**

| 模块 | 已实现的能力 | 被谁引用 |
|---|---|---|
| `libraryFilter.ts`（11.7 KB） | 6 个视角 + 目录 + 格式 + 评分 + 颜色 + 形状 + 标签 + 最近使用 + 随机，共 9 个维度；`buildLibraryFilter()` 闭包优化、数组维度闭包外转 Set；`filterResetKey()` 决定何时不重置列表；`shuffleBySeed()` | 只有 `assetFolderTree` / `assetMeta` / `colors` 互相引用，**面板不引用** |
| `libraryOrder.ts`（4.3 KB） | 排序规则 | 同上，**未接** |
| `query.ts`（8.9 KB） | AND / OR / NOT 布尔解析 + 元数据区间查询 | 只被 `assetFolderTree` 引用，**未接** |
| `similarity.ts`（2.7 KB） | 音频指纹相似（找相似音效） | **未接** |
| `colors.ts`（8.4 KB） | 颜色分桶 | 只被 `libraryFilter` 引用，**未接** |
| `assetMeta.ts`（12.6 KB） | `assetRating` / `assetColors` / `assetShapes` / `assetFormat` / `assetLastUsedAt` | 被上面几个引用，**未接** |

> 复核方式：`rg "from '.*(libraryFilter|libraryOrder|query|similarity|colors)" --glob '!**/*.test.*'` → **非测试引用数 = 0**（Chief 2026-12-02 实测）。面板里搜 `sort|rating|color` → **0 命中**，只有目录树、标签筛选、搜索框、网格/列表切换、分页。

**C. 完全没有 ❌**
- 保存的筛选（Saved Filter）
- 智能文件夹（Smart Folder）
- 搜索历史与搜索建议
- 组合筛选的持久化（跨会话记住"我常看的那一批"）
- 标签层级 / 分组 / 颜色标签
- 批量重命名
- 相似 / 重复检测的用户可见入口

### 3.2 Eagle 真正的领先点在哪（调研结论）

**不是"维度多"，是"筛选条件的生命周期"。** Eagle 的领先集中在三件事：
1. **Saved Filter** —— 一套筛选条件保存下来、命名、随时切回
2. **Smart Folder** —— 筛选条件本身就是虚拟文件夹，随内容自动变化
3. **搜索历史与建议** —— 搜过的词能找回，且提示同类词

这恰好是音效库里**最高频**的场景："找那批'雨夜城市环境音'、只带'环境'标签、时长 5~30 秒的素材"—— 用户会把同一组条件用几十次。**而我们目前每次都要重新点一遍。**

另一条结论：**Eagle 的维度清单是图像中心的，不能照抄。** 它的"大小 / 宽高比 / 形状 / EXIF / URL"对音频无意义。音效真正该有的维度是：**时长、采样率、声道、是否可循环、响度（RMS/LUFS）、峰值、首/最近使用、来源库、UCS 分类**。这些里，**时长、采样率、声道、RMS、峰值我们已经在索引里**（`analyses.json` 存了 `duration / sampleRate / channels / rms / peakOffset`），**只是没有拿来当筛选维度**。

### 3.3 复刻方案

**P0-5　把 B 类接上线（3~5 天，投入产出比最高）**
在音效库面板加一条**筛选栏**，直接消费已有模型层：
- 视角切换（全部 / 未分类 / 无标签 / 最近用 / 随机）→ `libraryFilter.quick`
- 目录 → 已有（左栏），把"含子目录"选项接上 `assetFolderTree`
- 时长区间（0.5s / 2s / 5s / 30s+）→ `analyses.json` 已有 `duration`
- 采样率 / 声道 → 同上
- 响度（RMS / 峰值）区间 → 同上
- 评分（1~5）→ `assetMeta.assetRating`（后端要有读写口）
- 颜色 → `assetMeta.assetColors`
- 标签（多选 AND / 任意）→ 已有，扩展成 OR
- 排序（最近用 / 时长 / 名称 / 响度）→ `libraryOrder`
**验收**：筛选与排序同时生效且可叠加；组合条件在翻页后保持；筛选改变时列表不闪回顶部（`filterResetKey` 已解决）。
**风险**：面板 88 KB、`SfxLibraryPanel.tsx` 已经很大，**接线前先把它拆成 `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` 三个子组件**，否则这个改动会变成不可维护。

**P0-6　Boolean 检索接线（1 天）**
`query.ts` 的 AND/OR/NOT 解析器接到搜索框：`雨 AND (街道 OR 巷) NOT 音乐`。
**验收**：搜索框支持括号与 AND/OR/NOT；错误语法给出可读提示。

**P1-5　保存的筛选（2 天）**
- 筛选条件序列化成一个 JSON（`LibraryFilter` 已经是这个形状，直接存）
- 存哪：`OPENFILM_HOME\library\saved-filters.json`（跟随音效库数据目录）
- 入口：筛选栏右侧「保存当前筛选」→ 命名 → 出现在一个下拉里；面板上记住上一次（`localStorage`）
**验收**：保存 → 重启 → 条件还在；一条记录能一键清空。

**P1-6　搜索历史与建议（1 天）**
- 历史：最近 10 条搜索词（本地存），搜索框下拉可回选
- 建议：基于**已有**的 `tags.json` / `ai-tags.json` 词表做前缀补全
**验收**：搜过的词能找回；输入已有标签前缀能补全。

**P1-7　相似音效（1 天，接 `similarity.ts`）**
对一条音效找相似（音频指纹），面板里给"相似"分组。
**验收**：给一条素材能看到 5 条相似。

**P2-8　智能文件夹（3 天）**
保存的筛选升级成虚拟文件夹：出现在左侧目录树里，随内容自动变化。
**为什么放 P2**：它依赖 P1-5 的序列化，且价值在"筛选用得多"之后才显现。

**P2-9　批量重命名（1 天）**
`POST /api/sfx-library/move-many` 已有批量移动，缺批量改名。

**P2-10　标签层级与颜色标签（2 天）**
`tags.json` 现在是 `assetId → string[]` 的平铺结构，改成支持 `父标签/子标签` 与颜色，需要迁移已有标签。

### 3.4 音效场景相对 Eagle 的"我们更强"的地方（别丢）
- **AI 自动标签**（`ai-tags.json`，语义模型生成）—— Eagle 没有
- **语义检索**（e5 嵌入 + 指纹匹配）—— Eagle 是关键词为主
- **本地波形 + 试听 + 拖入时间线 + 资源拖出到 Explorer（Alt 拖）** —— Eagle 没有剪辑器语境
- **能直接读 Eagle 库** —— 互操作已经打通

### 3.5 第二、三批执行记录（2026-12-03 03:2x · 产品文档回写）

> **本节只写已落地的事实，每个数字标出处；「未找到证据 / 未产出」照实写，不写成估算。**
> **核盘方法**：读工作区实况（`git status` + 文件 mtime + 源码实读 + 本机实跑测试），**不采信任何自报**。
> ⚠️ **工作区未提交**（`git status` 共 118 项变更，本批相关文件均在其中）→ 下文的「已落地」= **文件在磁盘上且内容符合**，**不等于已提交、已合并、已发版**。

#### 3.5.1 结论先行

| 批 | 项 | 结论 | 证据 |
|---|---|---|---|
| 第二批 | **P0-5** 筛选栏 + 排序（接线 UI） | 🟡 **库层已扩维，UI 未接线** | 库层 `libraryFilter.ts` / `libraryOrder.ts` / `types.ts` 已在 2026-12-03 03:22~03:26 改动；**UI 侧非测试引用数仍为 0**（下表） |
| 第二批 | **P0-6** Boolean 检索接线 | 🟡 **解析器已写，UI 未接线** | `query.ts` 新增 `describeQueryError` / 结构化错误 / 布尔写法判定（git diff +230 行）；**搜索框尚未调用** |
| 第二批 | **前置：面板拆三块** | 🔴 **未拆** | `SfxFilterBar.tsx` / `SfxTagRail.tsx` / `SfxAssetGrid.tsx` **三个文件在磁盘上不存在** |
| 第三批 | **P1-5** 保存的筛选 | ⬜ **未开始** | 磁盘上无 `saved-filters.json`；源码无 `savedFilters` 引用 |
| 第三批 | **P1-6** 搜索历史与建议 | ⬜ **未开始** | 源码无 `searchHistory` 引用；`~\.hhai-studio` 下无历史落盘物 |
| 第三批 | **P1-7** 相似音效 | ⬜ **未开始** | `similarity.ts` 仍是 2026-11-16 的原文件（2,797 B，未改）；面板未引用 |

#### 3.5.2 「UI 未接线」的逐项证据（非测试引用数）

**核盘方法**：在 `packages\openfilm\studio\ui\src` 下按 `from '.*<模块名>'` 搜，**排除 `*.test.*`** —— 这与 §3.1 用的方法一致（同一把尺子，才能前后对比）。

| 模块 | 非测试引用文件数 | 面板 `SfxLibraryPanel.tsx` 是否 import |
|---|---|---|
| `libraryFilter` | **0** | ❌ 否 |
| `libraryOrder` | **0** | ❌ 否 |
| `query` | **0** | ❌ 否 |
| `similarity` | **0** | ❌ 否 |
| `colors` | **0** | ❌ 否 |
| `assetMeta` | **0** | ❌ 否 |
| `savedFilters` | **0** | ❌ 否 |
| `searchHistory` | **0** | ❌ 否 |

> **与 §3.1 的对比**：§3.1（2026-12-02）记的是「已写好、有单测、UI 没接」，**六项全 0**。本节（2026-12-03 03:2x）**仍是全 0** → **第二批的库层动完了，接线这一步还没开始**。
> **`SfxLibraryPanel.tsx` 现在只 import 三个库层模块**：`./lib/api`（`:29`）、`./lib/pageCache`（`:30`）、`./lib/scan-coordinator`（`:31`）—— **筛选、排序、布尔检索一个都没进**。

#### 3.5.3 已落地的部分（数字带出处）

| 项 | 出处 | 事实 |
|---|---|---|
| **P0-5 库层：分析维度已扩** | `git diff`：`libraryFilter.ts` +70 行、`libraryOrder.ts` +14 行、`types.ts` +5 行、`query.ts` +144 行，**合计 +230 / -3** | `LibraryFilter` 新增 8 个可选维度：`durationMin` / `durationMax` / `sampleRate` / `channels` / `rmsMin` / `rmsMax` / `peakOffsetMin` / `peakOffsetMax`；`FilterDeps` 新增 `analysisOf?: (assetId) => AssetAnalysis \| undefined`。**与 §3.2 的判断一致**：这些量正是 `analyses.json` 里已有、此前没被当维度用的 `duration / sampleRate / channels / rms / peakOffset` |
| **P0-5 库层的诚实缺省** | `libraryFilter.ts` 的 `analysisOf` 注释原文 | 「没给（undefined）时，**依赖分析的维度一律视为『该素材不符合』** —— 拿不到分析就不假装它符合」 |
| **P0-6 库层：结构化错误** | `query.ts` diff | 新增 `QueryErrorKind` / `QueryError`（带**字符下标**）/ `describeQueryError(input)` / 布尔写法判定函数；错误分四类（引号未闭合 / 括号未闭合 / 多一个右括号 / 括号里空的）+ 操作符缺 operand。**界面提示语交给 i18n 词条拼**（不把中文写进库层） |
| **库层测试** | 本机实跑 `node --experimental-strip-types --test libraryFilter.test.ts libraryOrder.test.ts query.test.ts` | **tests 69 / pass 69 / fail 0 / skipped 0**（18 个 suite，110 ms） |
| **面板体积** | `Get-Item SfxLibraryPanel.tsx` | **90,439 字节**（§3.3 / §6 风险 1 写的「88 KB」是 2026-12-02 的数，**现已涨到 88.3 KiB**） |

#### 3.5.4 未找到证据 / 未产出的（照实登记）

| # | 项 | 状态 | 说明 |
|---|---|---|---|
| 1 | **面板三子组件拆分**（`SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid`） | 🔴 **未拆** —— 三个文件在磁盘上不存在 | 这是 §6 风险 1 的**前置条件**（原文：「接线前先拆组件，否则接线本身会变成新的技术债」）。**第二批尚未满足该前置** |
| 2 | **P0-5 / P0-6 的 UI 接线** | ⬜ 未开始 | 见 §3.5.2 的非测试引用表（全 0） |
| 3 | **第三批三项**（P1-5 / P1-6 / P1-7） | ⬜ 未开始 | `savedFilters` / `searchHistory` 非测试引用 = 0；`similarity.ts` 自 2026-11-16 未改 |
| 4 | **`saved-filters.json` 的落盘位置与实际文件** | ⬜ 未产出 | `~\.hhai-studio` 下检索 `saved-filters*` → **无命中**（第三批才做，正常） |
| 5 | **第二、三批的成员交付报告** | ⬜ **未见落盘** | `docs\plans\` 下只有 `VOICE-TRANSFORM-PLAN-2026-12-02.md`、`GEN-METRICS-CONTRACT-2026-12-03.md`、`OPTIMIZATION-1.0.11-PLAN-2026-12-02.md`（本文件）—— **没有第二/三批的专项报告**；故本节的「已落地」全部来自**源码实读与本机实跑**，不引任何自报 |
| 6 | **音效库面板的实测 / 截图证据** | ⬜ 未找到证据 | 本轮**没有**跑过音效库面板的真机交互（未构建、未起服务、未截图）→ 「筛选与排序同时生效且可叠加 / 组合条件翻页后保持 / 筛选改变时列表不闪回顶部」（§3.3 P0-5 的验收口径）**一条都未验证** |

#### 3.5.5 本批的两条产品口径（业务方 2026-12-03 拍板）

**① `breeze_tts` 权重不进产品分发清单**

| 项 | 内容 | 出处 |
|---|---|---|
| **决定** | `breeze_tts`（**非商用权重**）**暂不进**产品自带的权重下载清单；产品与 IndexTTS 2 服务**同形态** —— **只调用使用者自己装的引擎**，权重在谁机器上、责任在谁 | `docs\AI-AUDIO-LICENSES.md` §2.7「决定记录：`breeze_tts` 暂不进分发清单（2026-12-03，业务方拍板）」 |
| **为什么** | 许可 = BreezeBlue Research and **Non-Commercial** License（HF `BreezeBlue/Breeze-TTS-2` 的 `LICENSE`），**商用结论是 No**（许可审计表 §2.4） | `docs\AI-AUDIO-LICENSES.md` §2.4 / §2.5 的排除清单 |
| **代码侧已落实** | 产品权重下载清单 `packages\openfilm\studio\server\weights-manifest.json` 的 `models` 数组共 **7 项**：`moss-tts-nano-100m` / `index-tts2` / `cosyvoice3` / `qwen3-tts-0.6b-base` / `ace-step-1.5-turbo` / `stable-audio-3-small-sfx` / `tone-color-vc-f16` —— **无 `breeze_tts`**（全文 grep `breeze` → 0 命中） | 本机核盘（2026-12-03 03:2x） |
| **要改这个结论的前提** | **先拿到授权**。这与 §2.6「非商用风险由业务方承担」是**两条不同的线**：前者是**分发权**，后者是**使用方式** | `docs\AI-AUDIO-LICENSES.md` §2.7 |

**② Playwright E2E 的构建约定已固化**

| 项 | 内容 | 出处 |
|---|---|---|
| **为什么需要多语言产物** | E2E **断言英文文案**，而产品出货产物按 R-LOCALE-01 只带 zh-CN → E2E 必须有英文才跑得起来 | `packages\openfilm\scripts\e2e.mjs:8`（引 `docs/FX-T00-decisions-2026-11-24.md` 的 D-6）、`:13-17` |
| **产物构建到临时目录** | `OUT_DIR = join(tmpdir(), 'openfilm-e2e-<pid>')`（`:31`），构建走 `vite build --outDir <OUT_DIR> --emptyOutDir` 且 `HHAI_LOCALE_ONLY=0`（`:36-39`）；**出货的 `studio/ui/dist` 一个字节都不动** | `e2e.mjs:31-48` |
| **跑法** | `OPENFILM_TEST_EDITOR_DIR=<OUT_DIR>` 指向那份临时产物，跑 `studio/` 顶层的全部 Playwright E2E（`:74`）；**跑完删掉临时目录**（`:82` `rmSync(OUT_DIR, {recursive:true, force:true})`） | `e2e.mjs:74-82` |
| **npm 脚本** | `packages\openfilm\package.json`：`"test:e2e": "node scripts/e2e.mjs"`（`:85`）；**`npm test`（`:84`）已不含 E2E** —— E2E 改为单独跑 | `packages\openfilm\package.json:84-85` |
| **CI 加一步** | `.github\workflows\ci.yml` 新增 `- run: pnpm --filter openfilm run test:e2e`，带 `OPENFILM_TEST_ARTIFACTS: ${{ runner.temp }}/test-artifacts` | `git diff .github/workflows/ci.yml` |
| **发版门禁加一步** | `.github\workflows\release.yml` 新增 `- run: pnpm --filter openfilm run test:e2e` | `git diff .github/workflows/release.yml` |
| **本机实跑（2026-12-03 03:2x）** | `node scripts/e2e.mjs` → **tests 79 / pass 73 / fail 0 / skipped 6 / duration 234,964 ms**；6 项跳过是条件跳过（环境缺件），**0 失败** | 本机实跑日志（前台输出） |
| **出货产物未被这一轮改动** | `studio/ui/dist` 的 mtime 仍是 **2026-12-03 00:38:48**（早于本次实跑）、`git status` 对该目录**无变更**；临时目录 `openfilm-e2e-*` 实跑后**已清空**（`Get-ChildItem $env:TEMP -Filter 'openfilm-e2e-*'` → 无命中） | 本机核盘 + `git status` |

> ⚠️ **一处要写清的口径**：`e2e.mjs:13` 的注释说的是「**多语言**产物」（`HHAI_LOCALE_ONLY=0`），**不是**「只带英文」—— 五个语言包都在，E2E 按语言挑。**出货产物保持仅中文**（R-LOCALE-01 不变），两者靠「临时目录」隔开，**不存在「构建完再换回来」这一步**。

---

## 4. OpenMotion：可借鉴什么

**项目确认**：`nexu-io/openmotion`（OpenDesign 团队的 agentic 视频工作室），Apache-2.0，18,250★ / 1,816 fork，调研当日仍有推送。另有 5 个同名项目已辨析排除（Yuan-ManX/open-motion 动效运行时、jsongo/open-motion 的 Remotion 替代、SaxonRah/OpenMotion 的 UE4 IK 插件、Ashref-dev/openmotion 截图转视频、Openwater Open-Motion 血流检测硬件）。

### 4.1 关键判断

**OpenMotion 不在本地跑生成模型**（除本机 Codex 生图外全走云供应商）。因此在四个我们最关心的维度上**它没有可借鉴对象**：

| 维度 | OpenMotion | 我们 |
|---|---|---|
| 模型常驻 / 显存管理 | 不适用（云端） | **我们更强**（ComfyUI 常驻、热加载、15 分钟空闲释放、12 GB 帧上限） |
| 量化（int8/fp8/4bit） | 不适用 | **我们更强**（1.0.9 已有常驻 int8 模型） |
| seed 级缓存 | 无 | 我们可做 |
| 分块 / 流式解码 | 无 | 我们可做 |

**它真正值得我们学的是工程治理**，而不是模型工程。

### 4.2 值得借鉴的 13 项（按我们的适配度排序）

| # | 借鉴项 | 为什么对我们有用 | 落点 | 工作量 |
|---|---|---|---|---|
| 1 | **素材版本与血缘**（prompt / 模型 / 参数 / 参考图 / 父版本） | 我们的画布节点有 `opts`，但没有"这张图是从哪张改的、用的什么配方"的完整血缘。补上后，**"复现"和"对比"才有依据**（与 §2 的 P2-1 天然合并） | `canvas` 节点模型 + `CanvasMade` | M |
| 2 | **生成输入快照 + 替换目标二次校验** | 我们多参考图 / 蒙版重绘时，"到底替换了哪一张"容易错 | 画布面板 + 服务端 | S |
| 3 | **统一任务面板 + 幂等键** | 出图、视频、转写、抠图现在各自有状态，没有一个总账 | 新组件 + 服务端任务表 | L |
| 4 | **per-endpoint 参数画像** | 每个模型的能力（比例/尺寸/步数/档位）现在是散在各处的 spec，缺少统一画像层 | `model-registry` / `local-models` | M |
| 5 | **版本历史与不可变版本** | 画布上的生成结果覆盖后找不回来 | 画布 + 项目存储 | L |
| 6 | **revision 并发保护** | 多人/多会话改同一工程时的冲突 | 服务端 | M |
| 7 | **字幕 / 转写层** | 1.0.7 已经做了片段圆盘出字幕，但转写层是散的 | 音频域 | M |
| 8 | **导出快照 + 自动技术校验** | 导出后自动核对分辨率/帧率/色彩空间，减少"导出完才发现不对" | 导出链路 | M |
| 9 | **就地生成入口** | 在画布上直接右键生成，不必跳走 | 画布 | S |
| 10 | **画幅预设** | 现有预设偏"比例"，缺"用途"预设（竖屏短视频 / 电影感） | 预设表 | S |
| 11 | **吸附数值规则** | 时间线的帧吸附已经很好，但**数值输入**没有吸附规则 | 数值控件 | S |
| 12 | **MCP / Skill 表面** | 让外部 agent 能直接调我们的生成能力 | 服务端 | M |
| 13 | **模板市场** | 音效/视频模板的复用与分发 | 后续 | L |

### 4.3 明确不建议借鉴

| 不借鉴 | 理由 |
|---|---|
| 视频即代码（HTML/GSAP 工程格式） | 与我们的画布 + 时间线双模型冲突，改动面过大 |
| 多 Studio 平台化 | 我们只做桌面端 |
| 整体引入上游 HyperFrames | 供应链与体积成本不对等 |
| 本地浏览器会话 | 我们是 Electron 常驻 |
| OpenDesign 账号 / 订阅体系 | 与内测独立版定位冲突 |
| 像素级吸附半径照抄 | 必须按我们的时间线工具键位重新设计（OpenMotion 的 `T`/`C`/`1~5`/`Space` 与我们时间轴工具**按键冲突**） |

---

## 5. 建议的执行顺序

| 阶段 | 内容 | 工作量 | 依赖 | 状态（2026-12-03 03:2x · 产品文档回写） |
|---|---|---|---|---|
| **第一批（能立刻看见）** | P0-2（字段对齐：kind/tier/seed/prompt）→ P0-4（缓存命中标记 + 画布暴露 seed）→ P0-1（metrics 上屏）→ P0-3（修正"冷"语义、拆出 modelLoadMs） | 约 3 天 | 无 | 🟡 **代码层已落地**（后端 P0-2/3/4、前端 P0-1 与画布 seed）；接口契约文档已出（`GEN-METRICS-CONTRACT-2026-12-03.md`）；**验收文档未产出**（`docs\plans\GEN-METRICS-ACCEPTANCE-2026-12-03.md` 在磁盘上不存在）、**未做重建后的产物核对与实机复跑**；本轮实跑回归：后端 `moss.test.mjs` **18/18 过**、前端 `gen-metrics.test.ts` **9/9 过**、`canvas-seed-kinds.test.ts` **2/2 过** → 详见 §2.5 |
| **第二批（音效库接线）** | P0-6（Boolean 检索接线）→ P0-5（筛选栏 + 排序，**先把 88 KB 的面板拆成三块**） | 约 5 天 | 无 | 🟡 **库层已扩维、UI 未接线** —— P0-5 库层（`libraryFilter.ts` / `libraryOrder.ts` / `types.ts`）与 P0-6 库层（`query.ts`）已落地且有单测（**69/69 过**），但**八个库层模块的非测试引用数全为 0**，面板只 import `api` / `pageCache` / `scan-coordinator` 三个模块 → **接线一步未开始**；**§6 风险 1 的前置（三子组件拆分）也未做**，按 §5.1 口径 ①，接线**不得开工** → 详见 §3.5 |
| **第三批（筛选生命周期）** | P1-5（保存的筛选）→ P1-6（搜索历史与建议）→ P1-7（相似音效） | 约 4 天 | 第二批 | ⬜ **未开始** —— `savedFilters` / `searchHistory` 非测试引用 = 0，`similarity.ts` 自 2026-11-16 未改；本轮**未找到任何第三批的代码或报告证据** → 详见 §3.5.4 |
| **第四批（可量化闭环）** | P2-1（配方记录 + 同参双出对比 + 主观打分）→ P1-1（派生指标）→ P1-2（落盘趋势）→ P1-3（切换/卸载成本）→ P2-2（远端 provider 纳入同一张表） | 约 6 天 | **第一批 + 第二批（本批）+ 素材血缘（§4 #1）** | ⬜ **尚未开始** —— 依赖**本批**：第一批（代码已交付、**验收未闭**、缺实机复跑）+ 第二批（接线前置未满足，见 §5.1 口径 ①），外加素材血缘（§4 #1）；契约已定边界：P1-1 前端现算、P1-2 形状不变、**P1-3 与 P2-2 另立契约**；其中 P2-2 需**先改契约 §2.2 / §3.5** 才允许开工 |
| **第五批（治理借鉴）** | OpenMotion #1 素材血缘、#3 统一任务面板、#4 参数画像、#8 导出快照与技术校验 | 约 1~2 周 | 第四批 | ⬜ 尚未开始 |

**总计约 5 周**。前两批（8 天）解决两件最亏的事：**速度看不见 + 指标测错了**，以及**音效库筛选模型没接线**。

> **实际节奏提示（2026-12-03）**：第一批的**代码层**交付用时约 1 天（三方并行，写区域互不重叠），但**不含**接口验收文档、重建后的产物核对与实机复跑 —— 折算工作量仍按原方案的 3 天计。**第一批没有产生任何新的实机生成运行**；§2.2 / §2.3 的 12 次实测数字仍是唯一实测来源。

### 5.1 口径变更记录（2026-12-03）

本节是**写死的口径**，不是观察记录。凡与本节冲突的做法，一律以本节为准；本节与既有章节冲突时，以本节为准。

**① 音效库面板接线的前置条件：必须先拆成三个子组件**

| 项 | 内容 |
|---|---|
| **决定** | 第二批（P0-5 筛选栏 + 排序 / P0-6 Boolean 检索）的 **UI 接线不得在拆组件之前开工**。面板必须先拆成三个独立子组件：`SfxFilterBar`（筛选栏）、`SfxTagRail`（标签轨）、`SfxAssetGrid`（素材网格） |
| **为什么** | §6 风险 1 已写明「接线前先拆组件，否则接线本身会变成新的技术债」。本轮核盘面板实际已 **90,439 字节（88.3 KiB）**，比 §3.3 记的数还大 —— 越晚拆，接线越难拆 |
| **落实方式** | 这是 §6 风险 1 的**可执行前置**，不是建议项：拆完三个组件先各自过单测，再接线；接线 PR 与拆分 PR 分开提，便于回退 |
| **当前状态（2026-12-03 03:2x）** | 🔴 **未拆** —— `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` 三个文件在磁盘上不存在（§3.5.4 第 1 项）→ **第二批接线暂不具备开工条件** |
| **出处** | §6 风险 1（本文件）；`Get-Item studio\ui\src\components\library\sfx\SfxLibraryPanel.tsx` → 90,439 字节 |

**② `breeze_tts` 权重不进产品分发清单**

| 项 | 内容 |
|---|---|
| **决定** | `breeze_tts`（非商用权重）**不进**产品自带的权重下载清单；产品与 IndexTTS 2 服务**同形态** —— 只调用使用者自己装的引擎 |
| **理由** | 许可为 BreezeBlue Research and **Non-Commercial** License，商用结论 **No**（许可审计 §2.4 / §2.5 排除清单） |
| **后续条件** | **先拿到授权**才能把该结论改成「进清单」；在拿到授权之前，权重在谁机器上、责任在谁。注意这与 §2.6「非商用风险由业务方承担」是**两条不同的线**：前者是**分发权**，后者是**使用方式** |
| **代码侧已落实** | `packages\openfilm\studio\server\weights-manifest.json` 的 `models` 共 **7 项**，**无 `breeze_tts`**（全文 grep `breeze` → 0 命中） |
| **出处** | `docs\AI-AUDIO-LICENSES.md` §2.7（决定记录，2026-12-03 业务方拍板）、§2.4 / §2.5；清单本机核盘 |

**③ Playwright E2E 的构建约定已固化**

| 项 | 内容 |
|---|---|
| **决定** | E2E 的测试产物**构建到临时目录**（`join(tmpdir(), 'openfilm-e2e-<pid>')`），**出货的 `studio/ui/dist` 一个字节都不动**；跑完**删掉临时目录**；`npm test` **不再包含 E2E**，E2E 改为独立脚本 `npm run test:e2e` |
| **为什么** | E2E 断言英文文案，而出货产物按 R-LOCALE-01 只带 zh-CN → E2E 需要**多语言**产物（`HHAI_LOCALE_ONLY=0`，五个语言包都在，**不是只带英文**）；出货产物保持仅中文不变，两者靠临时目录隔开，**不存在「构建完再换回来」这一步** |
| **门禁** | CI（`.github\workflows\ci.yml`）与发版门禁（`.github\workflows\release.yml`）**各加一步** `pnpm --filter openfilm run test:e2e` |
| **本机实跑（2026-12-03 03:2x）** | `node scripts/e2e.mjs` → **tests 79 / pass 73 / fail 0 / skipped 6 / duration 234,964 ms**（6 项为条件跳过，**0 失败**）；出货 `studio/ui/dist` 的 mtime 仍是 **2026-12-03 00:38:48**，`git status` 对该目录无变更 |
| **出处** | `packages\openfilm\scripts\e2e.mjs:8/13-17/31-48/74-82`、`packages\openfilm\package.json:84-85`、`git diff .github/workflows/ci.yml`、`git diff .github/workflows/release.yml`；完整证据表见 §3.5.5 |

> **本节三条的共同性质**：①是**开工前置**，②是**授权前置**，③是**构建隔离前置** —— 三条都不是「可以顺手做」的建议，而是**不满足就不能往下走**的闸门。

---

## 6. 风险与不做

| # | 风险 / 不做 | 说明 |
|---|---|---|
| 1 | **不重写音效库面板** | `SfxLibraryPanel.tsx` 已 88 KB（2026-12-03 03:2x 核盘为 **90,439 字节 / 88.3 KiB**，比 §3.3 记的数还大）。接线前先拆组件，否则接线本身会变成新的技术债 —— **拆成 `SfxFilterBar` / `SfxTagRail` / `SfxAssetGrid` 三个子组件是接线的硬前置，见 §5.1 口径 ①（当前未拆）** |
| 2 | **不删任何词包** | 新增筛选维度的文案要走 i18n 词包，zh-CN 与其它语言同步补 |
| 3 | **不引入质量分黑盒** | 质量量化先做"可复现 + 可对比 + 可主观打分"，不做一个说不清依据的综合分 |
| 4 | **不动本地模型调度** | ComfyUI 常驻、空闲释放、int8 常驻都已在生产路径，实测前不改 |
| 5 | **不照抄 Eagle 的图像维度** | 尺寸/宽高比/形状/EXIF 对音频无意义；用时长/采样率/声道/响度/可循环性替代 |
| 6 | **不照抄 OpenMotion 的键位** | 快捷键必须避开我们时间轴工具已占用的键 |
| 7 | 调研结论有时效性 | OpenMotion 日更极快（调研当日仍在推送），动工前对其第 4 节 13 项逐条复核当前 `main` |
| 8 | 两处未找到证据 | Eagle 的 `tag:`/`type:` 字段前缀检索语法、以及音频侧的响度/可循环/时长筛选**未在官方文档中找到**；若要做，属于我们的原创，不是移植 |
| 9 | **不追求"切换更快"** | 实测已证明 `/free` 卸载是毫秒级，代价 100% 在重新装载（DiT 113 秒）。**没有"卸载得更快"这条路**，只能靠"少切换"（同类型连续生成已实测只花 14 ms）和"提前告知用户要等多久" |
| 10 | **不在 12 GB 卡上同时常驻两套权重** | 实测峰值 11,818 MiB / 12,288 MiB = **99%**，且解码视频还要再腾 2,110 MB。强行常驻两套必然 OOM，`releaseForKindSwitch` 的现有策略是对的，不要动 |
| 11 | **metrics 字段一改，验收用例必须同批改** | 本次把「指标上屏」从内部调试信息变成了**用户可见的产品承诺** —— 指标一旦不可信，不再是数据问题，而是**产品缺陷**。因此：**以后任何对 metrics 字段的改动，必须在同一批次内同步更新验收用例**；验收用例未产出前（`docs\plans\GEN-METRICS-ACCEPTANCE-2026-12-03.md` 在磁盘上不存在），**「metrics 上屏」不得判定为完成**。反过来说：只改字段、不动验收用例的提交，视为**破坏产品承诺**，不接受 |

---

## 7. 附：本轮产出的可复现物

| 物 | 路径 |
|---|---|
| Eagle 功能调研报告（46 个功能点 / 45 个来源 URL） | `D:\HHAiStudio\docs\research\EAGLE-FEATURES-2026-12-02.md` |
| OpenMotion 调研报告（13 项借鉴 / 5 项同名辨析 / 14 条未找到证据） | `D:\HHAiStudio\docs\research\OPENMOTION-2026-12-02.md` |
| 画布生成速度实测脚本 | `D:\HHAiStudio\.doc-backup\2026-12-02-measure\measure-gen.mjs` |
| 视频热态与切换成本实测脚本（第二轮） | `D:\HHAiStudio\.doc-backup\2026-12-02-measure\measure-switch.mjs` |
| 实测原始数据 | `D:\HHAiStudio\.doc-backup\2026-12-02-measure\metrics-*.json`（含 `metrics-switch.json`） |
| **生成实测指标 · 接口契约**（第一批，权威字段与判据） | `D:\HHAiStudio\docs\plans\GEN-METRICS-CONTRACT-2026-12-03.md`（44,083 B） |
| 生成实测指标 · 验收用例（第一批） | `docs\plans\GEN-METRICS-ACCEPTANCE-2026-12-03.md` —— ⏳ **未产出**（2026-12-03 03:2x 核盘：文件不存在） |
| 第一批服务端回归日志 | `D:\HHAiStudio\tmp\backend-openfilm-regression.txt`（253,041 B）、`tmp\backend-desktop-regression.txt`（51,796 B） |
| 第一批改动备份 | `D:\HHAiStudio\.backups\20261203-moss-metrics\`（后端）、`.backups\20261202-frontend\`（前端，13 个文件 + `manifest.sha256.txt`） |
| 显存曲线原始采样（2 秒间隔） | `D:\HHAiStudio\.doc-backup\2026-12-02-measure\gpu-switch.csv` |
| **Playwright E2E 入口脚本** | `D:\HHAiStudio\packages\openfilm\scripts\e2e.mjs`（构建到临时目录 `join(tmpdir(),'openfilm-e2e-<pid>')`，跑完 `rmSync` 删除） |
| **E2E 的 npm 入口** | `D:\HHAiStudio\packages\openfilm\package.json:85` → `"test:e2e": "node scripts/e2e.mjs"`；同文件 `:84` 的 `npm test` **不含 E2E** |
| **E2E 本机实跑结果（2026-12-03 03:2x）** | `node scripts/e2e.mjs` → **tests 79 / pass 73 / fail 0 / skipped 6 / duration 234,964 ms**（6 项条件跳过，**0 失败**）；出货 `studio/ui/dist` mtime 仍为 **2026-12-03 00:38:48**、`git status` 无变更 |
| **E2E 的 CI 与发版门禁接线** | `D:\HHAiStudio\.github\workflows\ci.yml`、`D:\HHAiStudio\.github\workflows\release.yml`（各加一步 `pnpm --filter openfilm run test:e2e`） |
| **权重分发清单（breeze_tts 口径）** | `D:\HHAiStudio\packages\openfilm\studio\server\weights-manifest.json`（`models` 共 **7 项**，**无 `breeze_tts`**）；口径依据 `D:\HHAiStudio\docs\AI-AUDIO-LICENSES.md` §2.7 |
| **第二批库层文件** | `studio\ui\src\components\library\sfx\lib\{libraryFilter,libraryOrder,query,types}.ts`（本轮 diff 合计 **+230 / -3**） |
| **第二批库层测试** | `studio\ui\src\components\library\sfx\lib\{libraryFilter,libraryOrder,query}.test.ts` → 本机实跑 **tests 69 / pass 69 / fail 0 / skipped 0**（18 suite / 110 ms） |
| **第一批测试（本轮实跑）** | 后端 `studio\server\moss.test.mjs` → **18/18 过**；前端 `studio\ui\src\lib\gen-metrics.test.ts` → **9/9 过**；`studio\ui\src\lib\canvas-seed-kinds.test.ts` → **2/2 过** |
| 本方案 | `D:\HHAiStudio\docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md` |
