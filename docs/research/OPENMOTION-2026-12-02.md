# OpenMotion 调研报告 —— 可借鉴能力清单

- **调研对象**：OpenMotion（主目标仓库 `nexu-io/openmotion`）
- **调研日期 / 访问日期**：2026-12-02（所有 URL 均于该日访问）
- **对照对象**：HHAIStudio（Electron + React + Node 的桌面视频剪辑软件）
- **对照口径**：HHAIStudio 一侧的能力清单来自任务简报（未由本次调研核实）；OpenMotion 一侧全部结论均来自官方一手资料，并在正文标注 URL。
- **文档约定**：所有"OpenMotion 有什么"均为**文档中明确写出的已实现能力**；找不到明确证据的条目一律进入第 6 节「未找到证据的条目清单」，不做推测性补全。

---

## 1. 项目确认

### 1.1 同名项目辨析

网络上存在多个名为 OpenMotion / open-motion 的项目，经逐一核实 GitHub API 与官方文档，结果如下：

| 仓库 / 项目 | 实际是什么 | 语言 / 许可证 | 数据（2026-12-02） | 与本次场景相关性 | 来源 |
| --- | --- | --- | --- | --- | --- |
| **`nexu-io/openmotion`（本次主目标）** | OpenDesign 团队的"全栈 agentic 视频工作室"，开源的 Claude Motion / CapCut 替代品。上传参考视频或粘贴社交视频链接，Agent 拆解镜头后用你的品牌套件重建为可编辑 HTML/CSS/JS 工程，在 Studio 时间轴编辑后导出 MP4 | TypeScript / Apache-2.0 | 18,250 stars、1,816 forks、147 open issues、创建于 2026-05-11、最近推送 2026-12-02T09:19:34Z | **高度相关**：桌面/本地视频剪辑 + Agent 驱动 + 多模态生成 | https://api.github.com/repos/nexu-io/openmotion ；https://github.com/nexu-io/openmotion |
| `Yuan-ManX/open-motion` | "AI 原生的动效运行时 / 动效设计平台"，活的 Web 画布 + 自研动效图形引擎（动态模糊、空对象、路径修剪、重复器、运动拖尾、时间重映射），面向**网页内动效**，非视频剪辑 | TypeScript / MIT | 258 stars、43 forks、最近推送 2026-12-01 | 中等相关（动效引擎思路可参考，非同类产品） | https://api.github.com/repos/Yuan-ManX/open-motion ；https://github.com/Yuan-ManX/open-motion |
| `jsongo/open-motion`（`straygizmo/open-motion` 是其 fork） | Remotion 的开源替代：用 React 组件 + hooks 编程化渲染 MP4，Playwright 采集引擎 | TypeScript / MIT | 11 stars、4 forks、最近推送 2026-08-07 | 低（纯渲染引擎，无素材生成/剪辑工作台） | https://api.github.com/repos/jsongo/open-motion ；https://api.github.com/repos/straygizmo/open-motion |
| `SaxonRah/OpenMotion` | Unreal Engine 4 插件（全身/手臂逆向运动学 IK），与视频创作无关 | C++ / 无 LICENSE | 25 stars、最近推送 2026-06-09 | 无关 | https://api.github.com/repos/SaxonRah/OpenMotion |
| `Ashref-dev/openmotion` | 用 Remotion 把截图转成动画视频的小工具 | TypeScript / 无 LICENSE | 7 stars、最近推送 2026-03-20 | 无关 | https://api.github.com/repos/Ashref-dev/openmotion |
| Open-Motion（Openwater Health） | 光学血流监测硬件平台（控制台 + 传感器 + 固件），**仅限研究用途，未获 FDA 批准** | 硬件 / 固件 | 官方文档站 | 无关 | https://docs.openwater.health/openmotion/developer-quickstart/ |

**选定依据**：任务要求"先确认它是哪个项目"。`nexu-io/openmotion` 是唯一同时满足以下全部条件的项目——(a) 官方仓库自述为开源视频工作室/剪辑器；(b) 拥有完整的素材生成（图片/视频/音乐/语音）、时间轴、素材库、版本历史、导出校验链路；(c) 提供公开的 MCP 与 Skills 扩展面；(d) 主分支与官方文档在调研当日仍在高频更新。其余同名项目均不涉及 AI 视频剪辑工作台。

### 1.2 仓库与官网

- 仓库：https://github.com/nexu-io/openmotion
- 官网（homepage 字段）：https://open-design.ai/motion/
- 中文 README：https://github.com/nexu-io/openmotion/blob/main/README.zh-CN.md
- 文档中心：https://github.com/nexu-io/openmotion/blob/main/docs/README.md
- 许可证：**Apache-2.0**（GitHub License API 字段 `spdx_id: Apache-2.0`；仓库根目录存在 LICENSE 文件）——https://api.github.com/repos/nexu-io/openmotion

### 1.3 活跃度

| 指标 | 数值 | 来源 |
| --- | --- | --- |
| Stars / Forks | 18,250 / 1,816 | https://api.github.com/repos/nexu-io/openmotion |
| 最近推送 | 2026-12-02T09:19:34Z（调研当日） | 同上 |
| 创建时间 | 2026-05-11 | 同上 |
| 未关闭 issue / PR | 147 | 同上 |
| GitHub Releases | v0.1.0（2026-11-17）、v0.1.1（2026-11-18）、v0.2.0（2026-11-20）、v0.2.1（2026-11-21） | https://api.github.com/repos/nexu-io/openmotion/releases |
| 版本号体系 | 使用手册记为 "openmotion 0.6.2"；官方 CHANGELOG 说明"当前版本序列重置为 0.0.1，历史 0.6.x 版本仍可用"——GitHub Release 标签与 npm 应用版本是两套编号 | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；https://github.com/nexu-io/openmotion/blob/main/docs/CHANGELOG/README.md |
| 第三方活跃度佐证 | 2026-11-14 快照 16.7k★、354 commits/4 周、40 contributors | https://olud.ai/project/nexu-io-openmotion.html（第三方，仅佐证） |

> 注：GitHub Releases 的正文由 bot 生成、含大量 PR 链接，属官方渠道但偏营销文案；本报告中凡引用 release 正文的能力，均与 docs/ 下的技术文档交叉核对后才采用。

---

## 2. 技术栈与架构速览

### 2.1 分层

OpenMotion 自身的定位是**编排层**，不是全部能力的原创者。官方文档明确：工程格式、时间轴语义与渲染使用上游 **HyperFrames 0.9.7**（HeyGen 出品，Apache-2.0），OpenMotion 维护自己的 Studio 前端外壳、Model Gateway（生成网关）、本地资产库、MCP/Skills 扩展面与会话/工程组织。
来源：https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；https://github.com/heygen-com/hyperframes

| 层 | 技术 | 说明与来源 |
| --- | --- | --- |
| 编辑器前端 | React + TypeScript，位于 `studio/`，代码在 `studio/src/`；自有设计系统包 `packages/design-system/`；支持浅/深双主题 | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；目录清单 https://api.github.com/repos/nexu-io/openmotion/contents/studio/src/motion |
| 工程/场景格式 | **HTML + CSS + JS** 描述合成，clip 时间与轨道位置写在 HTML 属性上（`data-start` / `data-duration` / `data-track-index` / `data-media-start`），动画用可 seek 的 GSAP timeline | https://github.com/nexu-io/openmotion/blob/main/docs/product/edit-core.md ；https://github.com/heygen-com/hyperframes |
| 渲染底座 | 上游 HyperFrames：`hyperframes lint` + `hyperframes render`，headless Chrome 逐帧 seek 捕获 + FFmpeg 编码 + 混音 | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；https://github.com/heygen-com/hyperframes |
| 生成层 | 统一 **Model Gateway**：`gateway/agents.ts`（本机 Codex CLI 生图）、`gateway/providers.ts`（Atlas Cloud / fal / WaveSpeedAI 提交与轮询）、`gateway/catalog.ts`（目录发现）、`gateway/service.ts`（路由/幂等/并发/工程绑定） | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md |
| 本地服务 | Node.js 服务进程（`server.ts`）同时服务 Studio 页面、MCP 与后台导出任务；HTTP 走 `/motion-api`（别名 `/design-api`），带本机 Host / 同源校验 | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md ；https://github.com/nexu-io/openmotion/blob/main/docs/project-workspace.md |
| Agent 接口 | stdio MCP，一期 18 个注册 Tool 名（`openmotion_*`）；`openmotion://workflow/...` 资源读取 Skill 正文；四个宿主薄适配器（Codex / Claude Code / DeepSeek Harness / WorkBuddy） | https://github.com/nexu-io/openmotion/blob/main/docs/skills.md ；https://github.com/nexu-io/openmotion/blob/main/docs/motion-extension-scope.md |
| 依赖锁定 | HyperFrames 0.9.7、GSAP 3.15.0，提交 lockfile；安装包首次启动在 `MOTION_DATA_DIR/runtime/<lock-hash>/` 安装同一套依赖 | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md |
| 数据目录 | `MOTION_DATA_DIR` 下分 `project/`、`projects/<id>/`、`projects.json`、`sessions/`、`exports/`、`jobs/<id>/render.log`、`model-gateway/`、`asset-library/`、`transcripts/` | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；https://github.com/nexu-io/openmotion/blob/main/docs/assets.md |

### 2.2 两条重要的"事实边界"

1. **OpenMotion 不在本地跑视频/图像扩散模型**。除本机 Codex CLI 的生图外，图片/视频/音乐/语音全部通过用户自带的云供应商 Key 调用（Atlas Cloud / fal / WaveSpeedAI / OpenDesign Cloud / 账号体系）。因此"模型常驻显存管理、int8/fp8/4bit 量化、seed 级参数缓存"这些维度，**OpenMotion 本身没有可借鉴的实现**（见第 5 节）。
   来源：https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md
2. **时间轴/画布的绝大多数交互来自上游 HyperFrames Studio**，OpenMotion 做的是在其上叠加生成入口、资产库、版本与 Agent 面。凡本报告标注"上游底座"的能力，借鉴时需同时评估 HyperFrames 的许可与集成成本（Apache-2.0，可商用）。
   来源：https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；https://github.com/heygen-com/hyperframes

---

## 3. 能力对比表

> 差距大小：**大** = 我们没有且是其核心竞争力；**中** = 我们部分具备但形态不同；**小** = 差异很小；**无（OpenMotion 亦无）** = 该维度双方都没有，不构成借鉴点。
> 借鉴价值：高 / 中 / 低 / 不适用。

| 能力维度 | OpenMotion 有什么 | HHAIStudio 现状（据任务简报） | 差距大小 | 借鉴价值 | 来源 URL |
| --- | --- | --- | --- | --- | --- |
| 定位与形态 | 本地优先、BYOA/BYOK 的 agentic 视频工作室；视频即代码（HTML/CSS/JS），Agent 与人在同一工程上协作 | 桌面剪辑软件，本地 AI 能力为主 | 中 | 中（形态不同，可借其"源码即工程"理念） | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md |
| 渲染底座 | 上游 HyperFrames 0.9.7：headless Chrome 逐帧 + FFmpeg，确定性渲染（同样输入同样帧） | Electron 自带 Chromium + 音频引擎 audiocpp | 小 | 中（可借"预览与导出同一份工程"原则） | https://github.com/heygen-com/hyperframes |
| 就地生成入口 | 从**空时间轴 / 素材库 / 时间轴选区**三个入口打开生成面板，选区入口自动带入时间、时长、轨道、参考图；面板贴近触发目标浮层 | 画布上放置图片/视频片段，MOSS 本地生图 | **大** | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/product/media-generation-design.md |
| 候选与采用分离 | 生成结果先落为"候选素材"，用户显式"放入时间轴/替换"才改合成；撤销编辑不删除生成文件、不撤销供应商费用 | 生成即用 | 中 | 高 | https://github.com/nexu-io/openmotion/blob/main/docs/product/media-generation-design.md |
| 多参考图 | 图片编辑模型按目录声明 `max_input_images`：OpenDesign Cloud 图片模型可多张；本机 Codex 与账号模型限 1 张；视频模型 1 张作首帧 | MOSS 已支持多参考图 | 小（我们更强） | 低 | https://github.com/nexu-io/openmotion/blob/main/docs/assets.md |
| 蒙版 / 遮罩重绘 | **未在 OpenMotion 文档中找到"蒙版编辑器/遮罩重绘"能力**；0.2.0 release 提到供应商侧的去背景、重打光、角色一致性（模型能力透传） | 已有蒙版重绘 | 无（OpenMotion 亦无） | 不适用 | https://github.com/nexu-io/openmotion/releases/tag/v0.2.0 |
| 姿态 / 深度控制 | **未找到证据** | 未提供 | 无（OpenMotion 亦无） | 不适用 | — |
| 首帧 / 尾帧控制 | 支持"首帧图生视频"（视频模型 1 张参考图作首帧）；尾帧控制未见 | 未提供 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md |
| 生成参数暴露度 | 每个端点维护**独立参数画像**：比例、分辨率、时长、比例、数量、格式、seed、音频开关、比特率、思考级别、负面提示、提示词扩展；常用参数用控件，供应商专有字段走高级 JSON；未知模型 ID 不猜参数 | H3 画质分级 + 常驻 int8；参数暴露未在简报中说明 | 中 | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/generation-options.md |
| 步数（steps）暴露 | **未找到证据**（文档中无 steps 字段） | 未提供 | 无 | 不适用 | — |
| 候选数量 | 一次生成 1–4 个独立候选请求；批量提交中途失败可复用幂等键重试 | 未提供 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/product/media-generation-design.md |
| seed 暴露与复用 | 部分模型暴露 seed（nano-banana-2、flux schnell、wan v2.2-a14b）；**OpenMotion 自身无 seed 级结果缓存**（复用发生在供应商侧） | 未提供 | 中 | 中（值不值得做取决于本地模型能否复现） | https://github.com/nexu-io/openmotion/blob/main/docs/generation-options.md |
| 生成输入固定（快照） | 排队前复制参考图并记录路径 / SHA-256 / 字节数；原文件后续变动不影响已排队任务 | 未在简报中体现 | 中 | **高**（正好可套到 MOSS 蒙版重绘） | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md ；https://github.com/nexu-io/openmotion/blob/main/docs/product/media-generation-design.md |
| 替换目标二次校验 | 采用结果时重新校验工程 / 合成 / 元素 / 原路径；原图已被替换、片段被删、合成切换则明确失败，不覆盖新选择 | 未在简报中体现 | 中 | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/product/media-generation-design.md |
| 模型常驻 / 显存管理 | **OpenMotion 不在本地跑生成模型**，无此机制 | 本地 H3 常驻 int8 + 12GB 帧内存上限 | 无（我们是其上限） | 不适用 | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md |
| 量化（int8/fp8/4bit） | **未找到证据** | 已用 int8 | 无 | 不适用 | — |
| 批处理 / 队列 | 生成队列最多 20 个待处理/执行，**同时执行 2 个**；单任务总超时 15 分钟（Cloud 视频 30 分钟），Codex 子进程 10 分钟 | 未在简报中体现并发上限 | 中 | 高 | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md |
| 幂等与不重复扣费 | 同工程 + 同幂等键 + 相同输入返回原任务，不同输入拒绝；失败/中断**绝不自动重投**；`retry_save` 只重试入库不重新调用模型；`resume` 复查原远端任务不重新提交 | 本地模型无扣费问题，但有重复排队风险 | 中 | 高（同一 payload 重试不重复排队） | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md ；https://github.com/nexu-io/openmotion/blob/main/docs/assets.md |
| 素材库组织 | 独立于工程的**全局资产库**：All/Image/Video/Audio 分类 + 来源筛选 + 搜索 + 排序 + 回收站（可撤销）；详情页含左侧胶片条、中部预览、右侧**来源/版本检视器** | 12 页签素材库（含 AI 音乐/音效/配音） | **大**（组织维度与版本检视） | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/assets.md |
| 素材版本与血缘 | 每个版本记录原始名、MIME、字节数、SHA-256、尺寸/时长、来源、**prompt、模型、请求参数、参考图、父版本、任务/会话 ID**；参考图永远是 `{assetId, versionId}`；可选旧版本为 current 而不删后续；编辑时固定父版本与参考版本 | 自研音效库有目录登记 + 扫描索引 + 关键词检索 | **大** | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/assets.md |
| 生成历史 / 任务面板 | 统一 Tasks 浮层：直接模型任务 + Agent 对话合一，带搜索/类型筛选/状态；待办与进行中置顶；取消与结果跳转；选中任务可恢复其 prompt/模型/参数/参考图 | 无对应面板 | **大** | 高 | https://github.com/nexu-io/openmotion/blob/main/docs/assets.md |
| 时间线吸附 | 明确数值：clip 边缘吸附半径 **40 px**；音乐节拍吸附 5 px；裁剪边 5 px 吸附 / 7 px 释放；Cmd/Ctrl 临时绕过吸附 | 简报未提及吸附 | 中 | 中（数值可直接抄） | https://github.com/nexu-io/openmotion/blob/main/docs/transcripts.md |
| 插入与主轨磁吸 | 指针落在相邻 clip 中点之间可插入并推移后续 clip；占用行时保留时间并找空行；**主轨磁吸默认关闭**（可设偏好） | 简报未提及 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/transcripts.md |
| 多选与批量属性编辑 | edit-core 支持"对选中的一组 ID 发一次属性编辑（文本/字号/颜色）"，批量操作有序、逐条可见前序变更、缺目标即拒绝 | 简报未提及多选 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/product/edit-core.md |
| 关键帧 | **OpenMotion 自身文档未描述关键帧 UI**；上游 HyperFrames 浏览器编辑器标注为"canvas, timeline, keyframes（Available, evolving）" | 未在简报中体现 | 中 | 低（证据不足，建议先评估 HyperFrames） | https://github.com/heygen-com/hyperframes |
| 蒙版轨 | **未找到证据** | 未提供 | 无 | 不适用 | — |
| 变换（移动/缩放元素） | 可对已挂载的文本/容器元素就地改 `left/top/width/height` 像素值并保留运行中的动画；限制是文件版本差异仅限这四个内联属性 | 画布可放置图片/视频，双击全屏、滚轮缩放 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/product/edit-core.md |
| 字幕 / 转写 | 完整 Transcript + Captions 双面板：ASR（词级时间戳 / 段落 / 说话人）、人工纠错、字幕样式（6 种原生样式 × 3 位置 × 尺寸）、词高亮、**SRT/VTT 导入导出**、按 `timelineStart + (sourceTime - sourceStart) / playbackRate` 显式映射到时间轴 | 有 AI 配音（audiocpp TTS）与音色克隆，无字幕/转写层 | **大** | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/transcripts.md |
| 多平台画幅预设 | 16:9 / 9:16 / 1:1 / 4:3 / 3:4 预设，contain（letterbox）/ cover（裁切填充）两种适配；也提供按平台+语言生成多版本工作流 | 未提供 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/transcripts.md |
| 版本历史 / 检查点 | Studio 右侧「版本历史」标签：全部记录 + 保留版本、查看修改文件、保留当前版本、取消保留、恢复历史版本（恢复前等待保存并建立检查点）；每次保存产生不可变版本；一个工程一条跨编辑器与 Agent 的**按时间排序的持久撤销/重做历史** | 简报未提及版本历史 | **大** | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md ；https://github.com/nexu-io/openmotion/blob/main/docs/product/edit-core.md |
| 并发写入冲突处理 | 所有编辑携带 `expectedRevision` / `expectedVersionId`；冲突拒绝而非覆盖；补丁式写入（字节偏移三元组），64 KiB 以上要求整份内容；一次批量原子提交 | 未在简报中体现 | 中 | 高（多入口/多窗口/Agent 并发时必需） | https://github.com/nexu-io/openmotion/blob/main/docs/product/edit-core.md |
| 导出快照与自动技术校验 | 导出使用**任务开始时的源快照**；自动校验 MP4/H.264/yuv420p、尺寸/帧率/时长、AAC 音轨策略、完整视频与音频解码、首中尾 seek、文件哈希；缺工具则标记 blocked 而非"完成" | 简报未提及导出技术校验 | 中 | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/usage.md |
| 工程可分享（离线） | 导出可编辑工程 ZIP（含源码、媒体、字体与授权、Studio 清单），`openmotion-projects.json` 记录每个文件的字节数与 SHA-256；导入独立副本、逐项校验、失败不影响既有工程 | 未提供 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/project-archives.md |
| 插件 / 扩展机制 | Skill 体系：5 个核心创作入口 Skill + 104 个 Library Skill（Brandkit、Design Styles、96 个单风格配方等）+ 7 个 Studio（Game/Cinema/Design…）；安装走 `npx skills add`，可用 `scripts/install-library-skill.mjs` 单装且拒绝覆盖被改过的目录 | 无 Skill/插件体系 | **大** | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/skills.md ；https://github.com/nexu-io/openmotion/releases/tag/v0.2.1 |
| Agent / MCP 表面 | 18 个注册 Tool + `openmotion://` 资源；同一业务层同时暴露给 Studio UI 与外部 Agent；明确定位"Studio 与 MCP 共用 Model Gateway" | 无 MCP 表面 | **大** | **高** | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md ；https://github.com/nexu-io/openmotion/blob/main/docs/mcp-phase1-tools.md |
| 模型市场 / 预设体系 | `shared/provider-presets.json` 供应商预设目录 + `shared/provider-directory.ts` 注册表（ID、setup 链接、端点策略、凭据环境变量名）；模型目录缓存 + 失败回退 + 显式 Sync 绕过冷却 | 有本地模型页（四态） | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md |
| 模板 / 预设市场 | 287 模板 + 895 条目录条目（555 条带真实封面），三源（仓库 / R2 CDN / CMS）+ `catalogVersion` 快照缓存 + 每文件 SHA-256 校验 + 最多 4 并发下载 + 损坏缓存自动重下；152 套 Brand Kit | 无模板市场 | **大** | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/template-catalog.md ；https://github.com/nexu-io/openmotion/releases/tag/v0.2.1 |
| 评审评论 | 代码含 `shared/review-comments.ts`；0.1.1 release 记载"review comments 在编辑时保持对齐" | 未提供 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/shared/review-comments.ts ；https://github.com/nexu-io/openmotion/releases/tag/v0.1.1 |
| 性能与资源上限 | 下载仅公共 HTTPS、逐跳校验 DNS、禁内网/本机目标、单文件 256 MB（Codex 另限 80 MB）、校验文件签名；上传 ≤500 MB/文件；浏览器 Tab ≤30 且无观察者 30 分钟回收；导出任务单工作区同时只跑 1 个、最长 30 分钟 | 12 GB 视频帧内存上限保护 | 小（各有各的边界） | 低 | https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md ；https://github.com/nexu-io/openmotion/blob/main/docs/browser-runtime.md ；https://github.com/nexu-io/openmotion/blob/main/docs/usage.md |
| 转写性能工程 | 每个 10 分钟音频块解码为**单声道 16 kHz WAV** 只发一次；provider 单次上传 ≤25 MB；每工作区同时仅 1 个转写任务；最长 6 小时 / 20,000 段 / 200 万字符 | 无 | 中 | 中 | https://github.com/nexu-io/openmotion/blob/main/docs/transcripts.md |

---

## 4. 值得借鉴项的实现方案建议

### 4.1 【高】就地生成（contextual generation）入口

- **目标**：让用户在画布/时间轴的**具体位置**发起生成，而不是从工具栏开一个空白生成面板。
- **做法**：
  1. 在现有 Canvas 上增加"选中片段 → 浮出操作条"模式，浮条锚定在选中对象附近（随滚动与面板尺寸调整，超界时自动避让）。
  2. 浮条同时提供两类入口：**"生成一个"**（补内容）与 **"修改这张图"**（以原图为参考重绘），两者语义必须分开。
  3. 选中状态携带上下文：目标片段 ID、时间点、时长、原素材路径、原合成 ID，作为 `MediaRequest` 传给生成面板。
  4. 生成面板复用现有模型与参数面板，仅追加"目标时段"回显。
- **涉及模块**：Canvas 选中态、生成面板（本地 H3 / MOSS / 远端 MiniMax 统一入口）、时间线落位 API。
- **工作量**：**M**。
- **风险**：浮层与画布手势冲突（播放/拖动/右键菜单时必须隐藏浮条）；需先定义"选中"与"已确认采用"两个状态。

### 4.2 【高】生成输入快照 + 替换目标二次校验

- **目标**：解决"用户改了原图后，生成结果却覆盖了新内容"这类竞态（对 MOSS 蒙版重绘尤其危险）。
- **做法**：
  1. 提交生成时对参考图/蒙版做**不可变快照**：复制到任务暂存目录，记录路径、SHA-256、字节数；任务只读快照。
  2. 采用结果时重新校验：工程 ID、合成 ID、元素 ID、原素材路径 + 原图哈希；任一不符即拒绝写入并提示"目标已变更，请重新选择"。
  3. 校验通过后**只改引用**（如 `src`），不重建片段结构，保留原时长、动画与样式，且可撤销。
- **涉及模块**：生成任务表、素材引用写入层、撤销栈。
- **工作量**：**M**。
- **风险**：快照占盘（需纳入 12 GB 帧内存之外的独立预算与清理策略）；需要给"元素"引入稳定 ID（当前画布片段可能只有索引）。

### 4.3 【高】素材版本与血缘（asset version + provenance）

- **目标**：让"生成出来的这张图"可以追溯到"哪次任务、什么 prompt、什么模型、什么参数、参考了哪些图"，并支持以旧版本为基准再生成一版（变体）。
- **做法**：
  1. 在素材库引入 `asset`（逻辑素材）与 `version`（不可变版本）两级；版本行至少存：原始名、MIME、字节数、SHA-256、宽高/时长、来源（本地导入 / 本地生成 / 远端生成）、prompt、模型 ID、实际提交参数、参考图引用集合、父版本 ID、任务 ID。
  2. 参考图引用统一为 `{assetId, versionId}`，杜绝"引用了一个会被改写的路径"。
  3. 允许把任意历史版本设为 current 而**不删除**后续版本；"以某版本为基础再生成"写入新版本并记录 parentVersion。
  4. 现有 12 个页签（AI 音乐 / AI 音效 / 我的音效 / AI 配音…）共用这一套版本模型。
- **涉及模块**：素材库数据层、生成任务落盘、素材详情页的"来源/版本检视器"（右侧栏）。
- **工作量**：**M–L**（数据模型迁移 + UI）。
- **风险**：历史数据回填成本；现有音效库"目录登记 + 扫描索引"模型需与版本模型对齐，避免两套 ID 体系。

### 4.4 【高】统一任务面板（Tasks）与幂等键

- **目标**：把本地生成、远端生成、导出三类长任务收进一个可搜索、可取消、可重试的面板；并保证"同一请求重试不会排两次队"。
- **做法**：
  1. 任务表统一字段：`id / 类型 / 状态（queued、running、completed、failed、cancelled）/ 阶段 / 进度 / 输入快照 / 输出 / 错误 / requestId`。
  2. 所有提交入口（UI、命令行、未来的 Agent 接口）必须携带 `requestId`；同 `requestId` + 同输入 → 返回原任务；同 `requestId` + 不同输入 → 拒绝。
  3. 面板顶部显示"进行中 / 等待中"计数，任务可取消；失败任务提供"重试入库"与"查看原始任务"两类**不重复扣费**的重试路径（本地模型对应"复用快照参数重跑"）。
  4. 中断（进程被杀）的运行中任务标记为"已中断"，**不自动重放**。
- **涉及模块**：任务队列、生成服务、UI 任务浮层。
- **工作量**：**M**。
- **风险**：本地模型重跑会再次占用显存与时间；需要明确"中断任务是否值得自动重试"的策略。

### 4.5 【高】生成参数画像（per-endpoint profile）

- **目标**：让每个模型暴露自己**真实支持**的参数，而不是给一个通用表单让用户填错字段。
- **做法**：
  1. 为每个已接入模型写一份参数画像：字段名、原生类型、取值范围、默认值、是否高级项；类型必须与供应商原生协议一致（如时长是整数、音频是布尔、帧数与时长不可互换）。
  2. 常用参数用控件（比例、分辨率、时长滑块/离散药丸、音频开关、数量 1–4、seed），其余进"高级 JSON"，且 JSON 与控件之间有覆盖优先级（控件 > 高级项 > 请求参数 > 模型默认值）。
  3. 未在画像中的模型不猜参数，直接展示"该模型仅支持默认参数"。
  4. 未知模型 ID 不套用任何画像（避免"看起来能设、实际被忽略"）。
- **涉及模块**：模型管理页、生成面板参数区、本地 H3/远端 MiniMax 的适配层。
- **工作量**：**S–M**（以现有四态模型页为挂载点）。
- **风险**：画像与供应商接口漂移；建议把画像做成可版本化的声明文件，而非散落在代码里。

### 4.6 【高】字幕/转写层（Transcript + Captions）

- **目标**：把"AI 配音 / 视频原声"变成可编辑、可导出的字幕资产，而不是只有一条音频轨。
- **做法**：
  1. 新增 Transcript 面板：导入视频/音频 → 转写（沿用 audiocpp 或远端 ASR）→ 分段/逐词时间戳 → 人工纠错 → 保存文档（保留源哈希与原文）。
  2. Captions 面板：6 种样式 × 3 位置 × 尺寸；句级字幕与词高亮两种节奏；"按选中媒体片段自动映射"，映射公式固定为 `timelineStart + (sourceTime - sourceStart) / playbackRate`，越界裁剪。
  3. 字幕落到时间轴上成为**原生可编辑片段**（可改文字、拖边裁剪、在播放头 Split），并纳入版本历史与导出。
  4. 支持 SRT/VTT 导入与导出；无时间戳的纯文本不得直接当字幕。
- **涉及模块**：音频引擎（audiocpp）、素材库字幕页签、时间线文本轨、导出器。
- **工作量**：**L**。
- **风险**：ASR 供应商/本地模型的词级时间戳质量差异大；映射错误会静默错位，需要可视化校验。

### 4.7 【中–高】版本历史、检查点与不可变版本

- **目标**：让每次保存可回溯、每次破坏性操作可撤销，并支持"导出用的是哪个版本"。
- **做法**：
  1. 每次保存产生一个不可变版本（内容快照 + 摘要 + 来源）；连续同用户的一次手势合并为一个撤销步。
  2. 提供"版本历史"面板：查看某版本改了哪些文件、保留/取消保留、恢复（恢复生成新版本，不删后续记录）。
  3. 破坏性操作（删除、批量替换）前自动建立检查点。
  4. 导出时固定版本号，成片与版本一一对应。
- **涉及模块**：工程存储层、撤销栈、UI 版本面板、导出队列。
- **工作量**：**L**。
- **风险**：快照存储成本（可只对素材引用与工程元数据做结构化快照，媒体文件用内容寻址复用）。

### 4.8 【中–高】编辑并发保护（expectedRevision / expectedVersionId）

- **目标**：多个窗口、画布与时间线、未来的 Agent 入口同时改一个工程时不互相覆盖。
- **做法**：
  1. 所有写入携带期望版本；服务端在锁内比对，不匹配即拒绝（"过期的请求不能覆盖较新的工作"）。
  2. 冲突提示明确指出"谁在什么时候改了什么"，并提供"读取最新后重试"路径。
  3. 局部改动用字节偏移补丁（删除长度 + 插入文本），超出预算则退化为整份内容。
- **涉及模块**：工程读写 API、渲染进程 ↔ 主进程通信。
- **工作量**：**M**。
- **风险**：Electron 架构下 IPC 与磁盘写入的原子性需要专门设计；补丁在文件被外部工具改动后必须拒绝套用。

### 4.9 【中–高】导出快照 + 自动技术校验

- **目标**：导出成片必须"可验证"，而不是"命令返回 0"。
- **做法**：
  1. 导出任务开始时冻结工程版本与本地素材快照（后续编辑不影响在途任务）。
  2. 导出后自动校验：容器/编码、分辨率、帧率、时长、音轨策略、完整音视频解码、首/中/尾 seek、文件哈希。
  3. 缺工具（如 ffprobe）时把任务标记为 `blocked` 而不是"完成"。
  4. 校验失败可读取渲染日志重试；保留最近若干次导出历史。
- **涉及模块**：导出器、任务队列、日志。
- **工作量**：**M**。
- **风险**：Electron 环境需随包携带 ffmpeg/ffprobe 或明确依赖系统安装。

### 4.10 【中】时间线吸附与插入的数值化规则

- **目标**：让时间线手感稳定、可预期、可配置。
- **做法**：直接采用其**被文档化的数值**——clip 边缘吸附半径 40 px、音乐节拍吸附 5 px、裁剪边 5 px 吸附 / 7 px 释放、Cmd/Ctrl 临时绕过；指针落在相邻 clip 中点之间时插入并推移后续 clip；占用行时保留时间并寻找空行；主轨磁吸做成**默认关闭**的偏好项。
- **涉及模块**：时间线拖拽层、吸附辅助线绘制、偏好存储。
- **工作量**：**S–M**。
- **风险**：数值来自另一产品（其吸附半径明写为"采用 OpenReel 的 40 像素规则"），需按 HHAIStudio 的缩放/缩放级别重新标定——像素半径在缩放下会漂移，建议改为时间域半径。

### 4.11 【中】多平台画幅预设与适配策略

- **目标**：一次素材，多种投放比例。
- **做法**：提供 16:9 / 9:16 / 1:1 / 4:3 / 3:4 预设，适配分 `contain`（letterbox 保留完整画幅）与 `cover`（裁切填充）；切换保持片段时间与音频不变。
- **涉及模块**：画布、合成配置、导出规格。
- **工作量**：**S–M**。
- **风险**：这是几何裁切，不解决主体被裁掉的构图问题——不应被表述为"自动适配平台"。

### 4.12 【中】Agent / MCP 表面与 Skill 体系

- **目标**：让外部 Agent（以及未来的自动剪辑）能安全地操作 HHAIStudio。
- **做法**：
  1. 先把"读"接口暴露为 MCP（读取工程、素材、时间轴、任务状态），写接口在第二阶段开放。
  2. 写接口一律携带 `projectId + requestId + expectedRevision + expectedVersionId`；工程与素材分离 ID。
  3. 参考其"同一业务层同时服务 UI 与 Agent"的做法：Studio 与 MCP 共用任务服务，而不是两套实现。
  4. Skill 分层：少量核心 Skill（新建/修改/导出/复刻）+ 可选社区 Skill；安装时拒绝覆盖用户已改写的目录。
- **涉及模块**：MCP server、任务/工程服务、Skill 目录规范。
- **工作量**：**L**（写接口部分）。
- **风险**：开放写接口等于开放任意工程改动，必须先落地 4.8 的并发保护与 4.7 的版本历史。

### 4.13 【中】模板 / 预设市场

- **目标**：提供"一键套用"的成片模板与品牌套件，而不是让用户从零搭。
- **做法**：模板包 = 工程源 + 素材 + 授权 + 清单文件；每个文件记录字节数与 SHA-256；下载最多 4 并发；校验通过才落地，损坏缓存自动重下；本地目录与远程 CDN 双源，远程不可用时用上次有效快照并给出警告。
- **涉及模块**：模板存储、模板库 UI、素材库联动。
- **工作量**：**L**。
- **风险**：模板内素材的授权与品牌套件的商标使用是法务问题；OpenMotion 自身也在文档中保留了大量第三方素材的授权与归属声明（见 README 的 Acknowledgements 段）。

---

## 5. 明确不建议借鉴的项与理由

| 不建议项 | 理由 |
| --- | --- |
| **照搬"视频即代码（HTML/CSS/JS 工程）"作为工程格式** | HHAIStudio 已经是时间线 + 片段模型的应用；OpenMotion 的可编辑性来自"源码即工程"，这要求用户与 Agent 都能读写 HTML/GSAP。它在**动效图形**场景是优势，但与 HHAIStudio 的"素材 + 轨道"心智模型冲突，改造成本极高且会让普通用户界面变复杂。可借鉴的是它的**理念**（工程可 diff、可被 Agent 读写），不是它的具体格式。来源：https://github.com/nexu-io/openmotion/blob/main/docs/usage.md |
| **引入"重走参考视频"（reverse-any-video）工作流** | 该能力高度依赖上游 HyperFrames 的逐帧重建与多轮测量工具链，是其复刻路线的核心资产，且官方文档明确"保真度 95%+"属于团队自述未经第三方验证。与 HHAIStudio 的"生成 + 剪辑"定位不同，投入产出比低。来源：https://github.com/nexu-io/openmotion/blob/main/docs/skills.md ；https://www.thereelstack.com/lab/openmotion-open-source-claude-motion-capcut-alternative-motion-md（第三方） |
| **多 Studio / 多模式并行（Cinema / Game / Design / 3D）** | 0.2.1 release 显示它同时扩到游戏、网页设计、幻灯片等多个 Studio。这是其平台化战略，与 HHAIStudio 的桌面剪辑定位无关，属于明显的资源分散。来源：https://github.com/nexu-io/openmotion/releases/tag/v0.2.1 |
| **上游 HyperFrames 的整体引入** | 它是完整渲染引擎 + Studio + 商业闭源服务（HeyGen Pro 订阅、credits 体系），且其 Studio 的部分能力在官方 README 中被标注为 "Available, evolving"。引入等于把产品核心交给第三方路线；OpenMotion 自身也只是把它**锁定在 0.9.7** 使用。来源：https://github.com/heygen-com/hyperframes ；https://github.com/nexu-io/openmotion/blob/main/docs/usage.md |
| **本地浏览器会话 / 网页浏览 Tab** | 与剪辑软件的核心价值无关，且引入本地 Chromium 多上下文、30 分钟回收、SSE 帧传输等额外复杂度（其文档自己列出了大量当前限制）。来源：https://github.com/nexu-io/openmotion/blob/main/docs/browser-runtime.md |
| **OpenDesign 账号 / 订阅 / 权益体系** | 与本地优先的 HHAIStudio 冲突；OpenMotion 自己的文档也把跨供应商计费、自动付费重试、跨供应商故障转移列为"未实现"。来源：https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md |
| **"用像素单位定义的吸附半径"直接照抄** | 其 40 px / 5 px 是以另一产品的时间线缩放为前提的像素值，直接抄到 HHAIStudio 会在不同缩放级别下产生不同的实际吸附时间。抄数值前需改为时间域阈值（见 4.10）。来源：https://github.com/nexu-io/openmotion/blob/main/docs/transcripts.md |

---

## 6. 未找到证据的条目清单

以下条目在 OpenMotion 的官方仓库（README、docs/、CHANGELOG、releases、源码目录）中**未找到明确证据**，本报告不做推测。它们同时也是"HHAIStudio 是否需要自研"的开放问题：

1. **蒙版 / 遮罩重绘编辑器**（画布上的蒙版绘制、蒙版羽化、蒙版作为生成输入）——未找到证据；0.2.0 release 只提到供应商侧的去背景/重打光/角色一致性。https://github.com/nexu-io/openmotion/releases/tag/v0.2.0
2. **姿态控制（pose）/ 深度控制（depth）/ 尾帧控制（last frame）**——未找到证据。https://github.com/nexu-io/openmotion/blob/main/docs/generation-options.md
3. **生成步数（steps）暴露**——未找到证据。https://github.com/nexu-io/openmotion/blob/main/docs/generation-options.md
4. **本地模型常驻 / 显存管理 / int8·fp8·4bit 量化**——OpenMotion 不在本地跑生成模型，无相关实现。https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md
5. **seed 级结果缓存 / 参数级命中复用**——未找到证据；seed 仅作为供应商参数透传，复用发生在供应商侧。https://github.com/nexu-io/openmotion/blob/main/docs/generation-options.md
6. **分块 / 流式解码生成结果**——未找到证据；其媒体处理是"下载完整文件 → 校验签名 → 入库"。https://github.com/nexu-io/openmotion/blob/main/docs/model-gateway.md
7. **关键帧 UI（OpenMotion 自有）**——未找到证据；仅上游 HyperFrames README 提到浏览器编辑器含 keyframes（标注 evolving）。https://github.com/heygen-com/hyperframes
8. **蒙版轨 / 效果轨（effect track）**——未找到证据。
9. **画布多选框选 + 框选后批量变换**——edit-core 提到"对选中的一组 ID 发一次属性编辑"，但未找到"框选"这一交互本身的描述。https://github.com/nexu-io/openmotion/blob/main/docs/product/edit-core.md
10. **渲染期帧缓存上限 / 内存保护**——未找到证据；其渲染委托给 HyperFrames + FFmpeg。https://github.com/nexu-io/openmotion/blob/main/docs/usage.md
11. **可变体（variant）概念的一等公民建模**——最接近的是素材"父子版本"链与工程"复刻模板"路由，但没有名为 variant 的对象。https://github.com/nexu-io/openmotion/blob/main/docs/assets.md
12. **模型市场的开放上架流程（第三方提交市场条目）**——模板目录有 CMS 发布流程与贡献清单（`library/ENTRY_TEMPLATE.md`），但不是面向任意第三方的模型市场。https://github.com/nexu-io/openmotion/blob/main/docs/template-catalog.md ；https://github.com/nexu-io/openmotion/blob/main/docs/template-repository.md
13. **时间轴评论（timeline comment）的产品化行为**——源码存在 `shared/review-comments.ts`，0.1.1 release 提到"review comments 在编辑时保持对齐"，但本次未获得评论锚定/线程的产品文档细节。https://github.com/nexu-io/openmotion/blob/main/shared/review-comments.ts ；https://github.com/nexu-io/openmotion/releases/tag/v0.1.1
14. **本报告未展开阅读的官方文档**（存在但未逐段核实）：`docs/product/platform-export.md`、`docs/media-kit.md`、`docs/fonts.md`、`docs/inline-video.md`、`docs/i18n.md`、`docs/mcp-phase1-tools.md`（95 KB）、`docs/session-architecture.md`、`docs/provider-settings.md`、`docs/CHANGELOG/**`。如需对其中某项做结论，建议单独复核。https://api.github.com/repos/nexu-io/openmotion/contents/docs

---

## 7. 一句话结论

OpenMotion 是一个**"Agent 驱动的本地视频工作室"**，其不可替代的价值集中在**工程治理**（不可变版本 + revision 冲突保护 + 导出快照与自动技术校验）、**素材血缘**（版本化的资产 + prompt/模型/参数/参考图记录）、**生成任务治理**（幂等键 + 明确不重复计费的重试路径 + 就地生成入口 + 参数画像）以及**字幕/转写层**这四块；这些恰好是 HHAIStudio 目前最薄弱的环节，建议优先借鉴。反过来，OpenMotion 在**本地模型性能工程**（常驻、量化、缓存、分块解码）上基本是空白，其生成能力几乎全部外置给云供应商，因此这一维度**没有可借鉴对象**；而它的"视频即代码"范式与上游 HyperFrames 绑定很深，不建议整体引入。
