# 达芬奇页面化工作区 · 设计笔记

> 日期：2026-11-24
> 用途：HHAIStudio 工作区 / 页面 / 多屏架构参考，不是要照搬达芬奇，而是提炼它的“角色切换”设计。

## 1. 可借鉴的六条

1. **一个工程，多个页面。** 媒体池、时间线、选区、播放头、撤销栈共享；页面只改变工具、面板层级、快捷键和视觉重心。
2. **快剪和精剪是两种哲学。** Cut 页放大动作、源素材带、同步仓、多机位、安全修剪；Edit 页才放双检视器、Inspector、关键帧/曲线、字幕。
3. **音频页值得独立。** Fairlight 把视频缩到一角，把主区域让给轨道、波形、调音台、电平表；不是“剪辑页旁边开个音频抽屉”。
4. **跨页状态不能割裂。** 页面化最怕变成几个小软件；同一时间线、同一选区、同一播放头是底线。
5. **面板显隐交给用户。** 每个面板有自己的布尔开关，用户按需显示/隐藏并保存布局；不再提供全局的「简洁/完整」密度模式。
6. **用视觉语言区分工作流。** 剪辑、音频、调色各有强调色和面板气质，让用户一眼知道自己在哪。

## 2. 达芬奇的面板与多屏事实

- 达芬奇原生**不是每个面板都能自由独立成窗**。每个页面有一套预定义的固定布局，面板可以显示/隐藏、调整大小、在同一个区域里切换（如 Media Pool / Effects），但不是任意拖拽停靠。
- 支持双屏布局的页面：Media、Edit、Color、Fairlight；有双屏布局、全屏时间线、全屏 Viewer、Video Clean Feed 等整页级方案。
- 原生可独立成窗/移到第二屏的元素是有限的：
  - Media Pool 的 bin 可以 “Open As New Window”；
  - Video Scopes 可以浮动；
  - Audio Mixer 和 Video Scopes 在单屏模式下可以移到第二块显示器；
  - Fairlight 的 Viewer 可以 Floating / Dock。
- 可以保存/复位每个页面的自定义屏幕布局，但仍在页面预定义结构内。
- 2026 年有第三方工具 “Unbound” 给 Resolve 加面板 undock 按钮，支持 Edit/Color/Fairlight 的部分面板，这恰好说明原生面板自由度有限。

结论：**达芬奇是“页面级分屏 + 少量面板独立窗”，不是“全面板自由多窗”。**

## 3. HHAIStudio 当前底座（已读代码）

- `packages/openfilm/studio/ui/src/lib/workspaces.ts`
  - `WorkspaceMode = 'edit' | 'canvas'`，目前只有两套页面 profile。
  - `WorkspaceLayout` 含 `tree: DockNode | null`，以及 assets / layers / timeline / inspector / chat / stage 的显隐、宽度、停靠方向。
  - 已支持保存工作区：`SavedWorkspace`，上限 24；预设 `standard` / `library` / `focus`。
- `packages/openfilm/studio/ui/src/lib/workspace-dock.ts`
  - 面板枚举：`viewer`、`canvas`、`chat`、`library`、`layers`、`inspector`、`timeline`。
  - 面板可以组成任意 `x/y` 分割树；支持拖拽重停靠、同区域换位、拖动分割线、最小尺寸约束。
- `ProjectView.tsx`
  - 已用 `dockFrames` 把面板树算成实际矩形；有 free frames、PaneDivider、布局编辑器。
- `apps/desktop/src/main.mjs`
  - 已有独立的 `stage` 窗口：只显示 Viewer，跨窗口同步播放头；支持第二屏位置记忆、拔屏回迁。
- 现状总结：
  - **面板自由度高于达芬奇**：同窗口内任意分割/停靠/保存布局，达芬奇做不到。
  - **页面语义弱于达芬奇**：只有 edit/canvas 两种模式，面板内容还是通用的；没有真正的 Audio / Color / Deliver 页面工具集。
  - **跨屏能力弱于达芬奇**：目前只有 Viewer 能出主窗口；Mixer、Scopes、Library 还不能做卫星窗。

## 4. 真正的差异

| 维度 | 达芬奇 | HHAIStudio 现状 | 差异本质 |
|---|---|---|---|
| 页面模型 | 固定页面 + 角色工具集 | edit/canvas 两套布局 profile | 达芬奇是“工作流页面”，我们目前是“布局模式” |
| 面板自由度 | 低，页面内显隐/缩放/少量独立窗 | 高，任意分割/停靠/保存 | 达芬奇用约束换清晰，我们用自由换适配 |
| 多屏 | 双屏布局 + 少量浮动面板 | 仅 Viewer 独立窗 | 达芬奇是“整页/卫星窗”策略，我们是“单查看器外置” |
| 默认答案 | 每个角色打开就能干活 | 用户要自己搭工作区 | 达芬奇降低上手成本，我们降低长期束缚 |
| 内容差异 | 专业后期全链路 | AI Agent + 本地 Eagle 资产 + Canvas | 我们不该做“达芬奇克隆”，该做“AI 内容工作台” |

一句话：**达芬奇强在“默认答案”，我们强在“可编程布局”；下一步不是把面板做得更自由，而是把页面做得更有语义。**

## 5. 建议的混合模型（三层）

### 第一层：工作流页面（Page）

建议页面（先做 4 个，不要一次铺满）：

1. **编排 / Canvas**：现有画布，做预生产、分镜、生成、素材关系。
2. **剪辑 / Edit**：粗剪+精剪合一，先不做 Cut/Edit 双页；面板显隐由各自的开关控制。
3. **音频 / Audio**：Fairlight 式布局，左 Eagle 库/轨道索引，中波形时间线，右 Inspector/FX，下调音台。
4. **导出 / Deliver**：渲染队列、格式预设、产物落点、失败重试。

每个页面不是“换布局”，而是换一套：
- 默认面板树；
- 允许出现的面板集合；
- 工具栏与 Inspector 默认页；
- 页面级快捷键；
- 强调色/波形颜色；
- Agent 角色（剪辑助手 / 音频助手 / 导出管家）。

### 第二层：页面内自由工作区

- 保留现有 `DockNode` 任意分割、拖拽停靠、保存布局。
- 每个页面记住自己的最后一次布局，而不是全局一套。
- 提供 2–3 个页面预设：标准 / 专注 / 素材优先。
- 高级用户可完全重排；普通用户永远有“复位本页”。

### 第三层：卫星窗（Satellite Windows）

不要做“全面板自由浮动”，优先做高频、状态简单的卫星窗：

- **Viewer**：已有 stage 窗口，继续保留。
- **Audio Mixer**：音频页第二屏最刚需。
- **Scopes**：调色/看片时第二屏。
- **Library / Eagle 浏览器**：素材多时独立窗。

原则：
- 每个项目每种卫星窗最多一个；
- 卫星窗共享工程、选区、播放头，不复制工程状态；
- 有“召回主窗口”按钮；
- 位置按显示器记忆，拔屏自动回迁（stage 已有先例）；
- 不做任意面板弹窗，否则 IPC/状态同步成本会快速失控。

## 6. HHAIStudio 的差异化，不是复制达芬奇

达芬奇服务的是专业后期工种；HHAIStudio 服务的是内容创作者 + AI 生产链路。差异点应落在：

1. **AI Agent 进驻每个页面**：Agent 不是侧边聊天，而是能读当前页面上下文、操作当前页面工具的角色助手。
2. **本地 Eagle 资产图**：素材库不是 Media Pool 的仿品，而是可语义检索、可分类、可直接拖入时间线的本地资产网络。
3. **Canvas → Timeline 的生成闭环**：画布上生成/编排，时间线上精修，这是达芬奇没有的。
4. **轻量而不是全深度**：不追 2,000 轨 DAW；先做“音频剪辑 / 混音 / 修复”三个子模式。
5. **页面可编程**：保留面板自由，但用页面预设提供“默认答案”；专业用户可改，普通用户不用改。

## 7. 不要做

- 不要为了“像达芬奇”把每个面板都做成独立窗口；Electron 能做，但状态同步和 UX 成本高。
- 不要把“页面”只做成布局预设；那只是 workspace，不是 workflow。
- 不要让每个页面各自维护一份时间线/工程状态。
- 不要一次做 8 个页面；先把 Canvas / Edit / Audio / Deliver 四条主线跑通。

## 参考

- DaVinci Resolve 官方功能页：https://www.blackmagicdesign.com/products/davinciresolve/
- DaVinci Resolve 20 参考手册（界面/双屏/Undocking）：https://documents.blackmagicdesign.com/UserManuals/DaVinciResolveReferenceManual.pdf
- Fairlight 官方指南（Floating Viewer）：https://documents.blackmagicdesign.com/UserManuals/DaVinciResolveFairlightAudioPost.pdf
- 第三方 Unbound 面板浮动工具讨论：https://forum.blackmagicdesign.com/viewtopic.php?f=21&p=1238232&t=240898
