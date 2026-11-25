# HHAIStudio 对照达芬奇的两项优化方案

> 版本：v0.1 · 2026-11-24
> 范围：页面化工作区（Page）+ 面板分屏 / 卫星窗策略
> 关联：`docs/design/DAVINCI-PAGE-WORKSPACE.md`（启发笔记）
> 目标读者：产品、前端、桌面端、QA

---

## 0. 结论摘要

这两项优化不是“把达芬奇的界面抄过来”，而是把它背后的两层设计拆开：

1. **页面化工作区**：切换页面时，不只是换布局，而是换一套“角色上下文”——默认面板、工具、快捷键、强调色、Agent 角色都跟着变。工程、时间线、播放头、选区、撤销栈始终共享。
2. **面板分屏 / 多屏**：保留 HHAIStudio 现有的自由 Dock 能力；不追“全面板独立浮动”，只做少量高频“卫星窗”。达芬奇原生也不是全面板自由分屏，而是“页面固定布局 + 少量面板可独立成窗”。

最终建议形态：

> **四套默认驾驶舱 + 页面内自由拆装 + 少量卫星窗 + 每页一个 Agent 角色。**

先做四页：**Canvas / Edit / Audio / Deliver**。不做 8 页，不一次性复刻 Color / Fusion / Photo。音频页是这一轮的重点，因为它最能体现“页面不是布局，而是工作流”。

---

## 1. 达芬奇与 HHAIStudio 的现状对照

### 1.1 达芬奇的真实面板模型

| 能力 | 达芬奇原生 |
|---|---|
| 同窗口分区 | 可以。每个页面有固定分区，面板可显示/隐藏、调整大小、在同一区域切换 |
| 整页双屏 | 可以。Media / Edit / Color / Fairlight 有 Dual Screen 布局；Edit 有全屏时间线、全屏 Viewer、Video Clean Feed |
| 任意面板独立成窗 | **不可以**。只有少数元素能独立：Media Pool bin、Video Scopes、Audio Mixer/Scopes 移到第二屏、Fairlight Viewer Floating |
| 保存布局 | 可以保存/复位每个页面的屏幕布局，但仍在页面预定义结构内 |
| 页面切换 | 换的是整套工具语境，不只是面板位置 |

第三方工具 **Unbound** 在 2026 年专门给 Resolve 加面板 undock 按钮，支持 Edit / Color / Fairlight 的部分面板——这恰好说明原生面板自由度是有限的。

### 1.2 HHAIStudio 当前底座

| 能力 | 现状 |
|---|---|
| 面板树 | `WorkspaceLayout.tree: DockNode`，支持任意 `x/y` 分割 |
| 面板 | `viewer / canvas / chat / library / layers / inspector / timeline` |
| 面板操作 | 拖拽重停靠、同区域换位、拖动分割线、最小尺寸约束 |
| 保存布局 | `SavedWorkspace`，上限 24 个；预设 standard / library / focus |
| 页面模式 | 只有 `edit` / `canvas` 两套 profile |
| 跨屏 | 只有 `stage` 独立 Viewer 窗口，带播放头同步、位置记忆、拔屏回迁 |
| 缺口 | 没有真正的 Audio / Deliver 页面；没有页面级工具集；Mixer / Scopes / Library 不能独立成窗 |

### 1.3 差异判断

| 维度 | 达芬奇 | HHAIStudio | 本质 |
|---|---|---|---|
| 页面模型 | 固定页面 + 角色工具集 | 两套布局 profile | 达芬奇是“工作流页面”，我们是“布局模式” |
| 面板自由度 | 低，页面内显隐/缩放/少量独立窗 | 高，任意分割/停靠/保存 | 达芬奇用约束换清晰，我们用自由换适配 |
| 多屏 | 双屏布局 + 少量浮动面板 | 仅 Viewer 外置 | 达芬奇是“整页/卫星窗”，我们是“单查看器外置” |
| 默认答案 | 打开就能按角色干活 | 用户要自己搭 | 达芬奇降低上手成本，我们降低长期束缚 |
| 产品定位 | 专业后期全链路 | AI Agent + 本地 Eagle 资产 + Canvas | 我们不该做“达芬奇克隆” |

核心判断：

> **达芬奇强在“默认答案”，我们强在“可编程布局”。下一步不是把面板做得更自由，而是把页面做得更有语义。**

---

## 2. 需求 A：页面化工作区

### A1. 目标体验

用户打开项目后，顶部有一组页面标签：

`Canvas（编排）` · `Edit（剪辑）` · `Audio（音频）` · `Deliver（交付）`

切页时：

- 工程、时间线、播放头、选区、撤销栈不丢；
- 页面加载自己的默认面板树、工具栏、Inspector 默认页、快捷键语境、强调色；
- 页面记住自己最后一次布局，不强制回到默认；
- 用户可以“复位本页”，但不影响其他页面；
- 页面内仍然可以任意分割、拖拽停靠、保存命名布局；
- 高级用户可以把 Audio 页改成自己的样子，但普通用户打开就是一套能干的布局。

### A2. 页面定义

| 页面 | 基础 mode | 默认可见面板 | 核心工具 | Agent 角色 | 强调色 |
|---|---|---|---|---|---|
| **Canvas** | canvas | canvas、library、chat | 画布、素材关系、生成、分镜 | 导演 / 创意助手 | 暖色（沿用现有 canvas token） |
| **Edit** | edit | viewer、timeline、library、inspector、chat | 粗剪、精剪、字幕、转场、关键帧 | 剪辑助手 | 蓝色 |
| **Audio** | edit | viewer（小）、timeline（音频聚焦）、library、inspector、mixer | 波形、clip gain、淡入淡出、轨道、混音、Eagle 音效 | 音频助手 | 绿色 |
| **Deliver** | edit | viewer、timeline、exportQueue、inspector | 渲染队列、格式预设、产物落点、失败重试 | 交付管家 | 中性 / 琥珀 |

初始新增面板类型：

- `mixer`：复用 `components/mix/MixConsole.tsx`，从 modal 抽成可嵌入面板；
- `scopes`：复用 `components/scopes/ScopesPanel.tsx`，从 portal 抽成可嵌入面板（可后置）；
- `exportQueue`：复用现有 `ExportTray` / 导出任务，新增队列面板。

**不要一次做 8 页。** 这一轮只做四页；Color / Fusion / Photo 留到后续，避免把“页面化”变成大重构。

### A3. 页面不是布局预设

要避免“Audio 页只是把现有面板换个位置”。每页必须至少有三样不同：

1. **默认面板集合不同**：Audio 页默认出现 `mixer`，Edit 页没有；Deliver 页默认出现 `exportQueue`。
2. **面板内容不同**：Audio 页的 `library` 显示 Eagle 音效库 / AudioWorkbench；Edit 页的 `library` 显示项目素材；Deliver 页的 `inspector` 显示导出设置。
3. **页面级快捷键 / Agent 角色不同**：Audio 页的 Agent 能操作音频轨、混音链、音效检索；Edit 页的 Agent 能操作剪辑、字幕、转场。

### A4. 页面切换行为

- **一个项目只保留一个 player、一条时间线、一个撤销栈。** 页面切换不重建工程。
- 切页时保存当前页布局，加载目标页布局；播放头、选区、当前 clip 保持不变。
- Canvas 首次进入后保持挂载（现有 `canvasKept` 逻辑），切回编辑器不丢画布状态。
- 从 Canvas 切回编辑器时，回到“上一次的编辑器页面”（Edit / Audio / Deliver），而不是固定回 Edit。
- 每个项目记住最后页面：`openfilm.workspacePage:<projectId>`；默认 `edit`。
- 命名布局属于某个页面；应用跨页布局时，先切页再应用，或提示“该布局属于 Audio 页”。

### A5. 简单 / 高级密度

每个页面有 `density: 'simple' | 'advanced'`：

- **Simple**：只留主画面；辅助面板（时间线、资料库、图层、Inspector、混音台、Scopes、导出队列）全部收起。
  这是**渲染层的有效可见性**：各面板自己的布尔开关原样保留，切回 Advanced 立即恢复原布局；不写持久化、不改布局树。
  画布页不参与密度切换；聊天是宿主原生面板，不写其 open 状态。
- **Advanced**：展开当前页配置的全部允许面板与高级控件。
- 密度不是新页面，是页面内的一档显示策略；切换不影响布局树。
- 简洁模式下点击被收起面板的显隐开关会提示切回完整，而不是改一个用户看不到的开关。

### A6. 需求 A 验收标准

- [x] 顶部四页标签可点击、可键盘切换，当前页有明确高亮（四页文字常显、尺寸加大，与密度开关视觉分离）；
- [ ] 切页后播放头、选区、当前 clip、撤销栈不变；
- [ ] 每个页面有独立默认布局，首次打开不是空白或错位；
- [ ] 每个页面记住最后一次布局，重启应用后仍保留；
- [ ] “复位本页”只重置当前页；
- [ ] 命名布局保存时带页面；切页后布局菜单只显示当前页布局；
- [ ] Audio 页默认出现 mixer，Edit 页默认没有；
- [ ] Deliver 页默认出现 exportQueue；
- [x] Simple / Advanced 可切换，不破坏布局树（有效可见性在渲染层覆盖，面板开关与 density 均不被批量改写）；
- [ ] 旧版 edit / canvas 布局完整迁移，无视觉回归。

---

## 3. 需求 B：面板分屏 / 卫星窗

### B1. 三层策略

1. **同窗口自由 Dock（保留现状）**
   - 任意 `x/y` 分割、拖拽重停靠、换位、缩放、保存布局。
   - 这是 HHAIStudio 相对达芬奇的优势，不要收掉。

2. **页面级整屏布局（新增）**
   - 每个页面有自己的默认树，但仍是同一主窗口。
   - 不做“整页搬到第二屏”的重复编辑器，避免两份工程状态。

3. **卫星窗（新增，少量）**
   - 只把高频、状态简单、需要第二屏的面板独立出去。
   - 卫星窗是“同一工程的控制面”，不是独立编辑器。

### B2. 卫星窗范围与优先级

| 卫星窗 | 优先级 | 理由 | 状态复杂度 |
|---|---|---|---|
| **Viewer** | P0，已有 `stage` | 第二屏看片最刚需 | 低：播放头、playing、filmRev |
| **Audio Mixer** | P1 | 音频页第二屏调音最刚需 | 中：mix chain、当前轨道、电平 |
| **Scopes** | P2 | 看片/调色第二屏 | 中：当前帧、色彩空间、示波器模式 |
| **Library / Eagle 浏览器** | P2 | 大素材库、双屏选素材 | 低：查询、选中、拖拽 |

**不做**：Inspector、Timeline、Layers 的任意独立窗。它们和主编辑器耦合太深，复制一份会带来选区、撤销、拖拽、焦点同步的大量边界问题。

### B3. 卫星窗生命周期

- 每个项目、每种卫星窗最多一个。
- 主窗口关闭 → 关闭全部卫星窗并退出；卫星窗关闭 → 不影响主窗口。
- 卫星窗位置按显示器记忆；显示器拔掉后回迁到主屏，并提示“已召回”。
- 卫星窗有“召回主窗口”按钮；召回后恢复为主窗口面板。
- 卫星窗标题明确：`HHAIStudio · 音频混音 · 项目名`。
- 卫星窗不做完整菜单栏，只保留必要标题栏、召回、关闭。

### B4. 卫星窗同步契约

最小状态包：

```ts
type SatelliteState = {
  projectId: string;
  page: WorkspacePage;
  playheadMs: number;
  playing: boolean;
  filmRev: number;
  selection: string[];
};
```

按面板追加：

- Mixer：`mixChainRev`、`currentTrackId`、`meterTick`；
- Scopes：`sourcePath`、`sourceStyle`、`colorSpace`、`scopeMode`；
- Library：`query`、`selectedAssetId`、`rootId`。

原则：

- 卫星窗只读/回写“面板级状态”，不复制工程文档；
- 高频状态（电平、示波器）按 30–60Hz 节流；窗口隐藏时暂停；
- 拖拽/选中通过 IPC 回主窗口，不在卫星窗内直接改工程文件；
- 主窗口是唯一写入方，卫星窗是控制面。

### B5. 为什么不做“全面板浮动”

- 达芬奇原生也限制面板浮动，不是技术做不到，而是状态和体验成本高；
- Electron 多窗口能做，但每个窗口都是独立 renderer，状态同步、焦点、快捷键、撤销、拖拽都要重新设计；
- 全面板浮动会让“页面化”退化回“用户自己拼窗口”，和本轮目标相反；
- 先做 3–4 个卫星窗，收益最高，边界最清楚。

### B6. 需求 B 验收标准

- [ ] 同窗口 Dock 能力不回归：任意分割、拖拽、换位、保存仍可用；
- [ ] Viewer 卫星窗仍支持播放头同步、位置记忆、拔屏回迁；
- [ ] Mixer 卫星窗可独立调音，改动写回 `.film/mix.json`；
- [ ] Scopes 卫星窗可独立显示当前帧，切页/切应用不消失（与达芬奇的 temporary 行为不同）；
- [ ] 每个项目每种卫星窗最多一个，重复打开是聚焦而不是新建；
- [ ] 主窗口关闭时全部卫星窗关闭；卫星窗关闭不影响主窗口；
- [ ] 卫星窗隐藏时停止高频刷新，不空转。

---

## 4. 技术方案

### 4.1 数据模型

新增页面类型，保留 `mode` 作为“基础几何模式”，避免大范围改现有代码：

```ts
export type WorkspacePage = 'canvas' | 'edit' | 'audio' | 'deliver';
export type WorkspaceBaseMode = 'edit' | 'canvas';

export type DockPanel =
  | 'viewer' | 'canvas' | 'chat' | 'library'
  | 'layers' | 'inspector' | 'timeline'
  | 'mixer' | 'scopes' | 'exportQueue';

export interface WorkspaceLayout {
  page: WorkspacePage;
  mode: WorkspaceBaseMode;
  density: 'simple' | 'advanced';
  tree: DockNode | null;
  assets: boolean; layers: boolean; timeline: boolean; inspector: boolean; chat: boolean;
  mixer: boolean; scopes: boolean; exportQueue: boolean;
  stage: boolean;
  libraryDock: LibraryDock;
  chatSide: PanelSide; layersSide: PanelSide; inspectorSide: PanelSide;
  timelineEdge: 'top' | 'bottom';
  assetsWidth: number; libraryHeight: number; layersWidth: number; inspectorWidth: number;
  mixerHeight: number; scopesWidth: number; exportQueueWidth: number;
  timelineHeight: number | null; chatWidth: number;
}
```

`WorkspaceProfiles` 从两套变成四套：

```ts
type WorkspaceProfiles = Record<WorkspacePage, WorkspaceLayout>;
```

### 4.2 页面注册表

新增 `packages/openfilm/studio/ui/src/lib/workspace-pages.ts`：

```ts
export interface PageProfile {
  id: WorkspacePage;
  mode: WorkspaceBaseMode;
  allowedPanels: DockPanel[];
  defaultVisibility: Partial<Record<DockPanel, boolean>>;
  defaultTree: (layout: WorkspaceLayout) => DockNode;
  defaultDensity: 'simple' | 'advanced';
  accent: string;
  agentRole: 'director' | 'editor' | 'audio' | 'delivery';
}
```

页面允许面板建议：

| 页面 | allowedPanels |
|---|---|
| canvas | `canvas / chat / library` |
| edit | `viewer / chat / library / layers / inspector / timeline` |
| audio | `viewer / chat / library / inspector / timeline / mixer / scopes` |
| deliver | `viewer / chat / library / inspector / timeline / exportQueue` |

注意：**edit 页 allowedPanels 不变**，这样旧版 7 面板 DockTree 仍然合法，不会因为新增面板导致旧布局校验失败。Audio / Deliver 是新页面，用新默认树。

### 4.3 DockTree 改动

文件：`packages/openfilm/studio/ui/src/lib/workspace-dock.ts`

- `dockPanels(page)` 替代 `dockPanels(mode)`；返回该页 allowed panels。
- `panelFlag` 增加 `mixer / scopes / exportQueue`。
- `MIN` 增加：
  - `mixer: [240, 160]`
  - `scopes: [260, 180]`
  - `exportQueue: [280, 180]`
- `defaultDockTree` 改为按页面构建：
  - canvas / edit 保持现有默认树，避免视觉回归；
  - audio 用新树：左侧 library，中央 viewer + timeline，右侧 inspector，底部 mixer，scopes 默认隐藏；
  - deliver 用新树：viewer + timeline，右侧 exportQueue，inspector 默认隐藏。
- `readDockTree` 仍要求“该页所有 allowed panel 各出现一次”；隐藏面板以叶子保留位置，符合现有语义。
- `visibleDockPanels` 增加新面板的可见性判断。
- `setDockPanelVisible` 支持新面板。

### 4.4 持久化与迁移

文件：`packages/openfilm/studio/ui/src/lib/workspaces.ts`、`use-workspaces.ts`

- 新键：
  - `openfilm.workspace.current.v3`
  - `openfilm.workspaces.v3`
- 读取顺序：v3 → v2 → v1。
- v2 → v3：
  - `edit` 保留原 tree / 尺寸 / 可见性，补 `page:'edit'`、`density`、新面板 false；
  - `canvas` 保留原 tree，补 `page:'canvas'`；
  - `audio`、`deliver` 用 `defaultWorkspace('audio')` / `defaultWorkspace('deliver')` 新建，不复制 edit 的 tree（否则缺 mixer/exportQueue，校验失败）。
- 旧命名布局：
  - `parseWorkspaces` 读入后，若 `layout.page` 缺失，按 `layout.mode` 推断：`canvas → canvas`，否则 `edit`；
  - 导入旧 JSON 同样迁移，不因缺字段整体报错。
- `useWorkspaceLayouts(page)`：
  - `update` 以 `patch.page ?? pageRef.current` 为目标；
  - 保存时写 `version: 3`；
  - `storage` 事件跨窗口同步四个页面。
- `defaultWorkspace(page)`：
  - `edit` / `canvas` 返回现有默认值，字段完全兼容；
  - `audio` / `deliver` 返回页面注册表中的默认树。

### 4.5 ProjectView 集成

文件：`packages/openfilm/studio/ui/src/components/ProjectView.tsx`

- 新增状态：

```ts
const [workspacePage, setWorkspacePageState] = React.useState<WorkspacePage>(() => pageShown(projectId));
const canvasOpen = workspacePage === 'canvas';
const setCanvasOpen = (open: boolean) => setWorkspacePage(open ? 'canvas' : lastEditorPage.current);
```

- `lastEditorPage` 用 ref 记住最近一次非 canvas 页面；从 Canvas 返回时回到 Audio / Deliver / Edit。
- `workspaceMode` 相关代码改为 `workspacePage`：
  - `editPrefs` → `pagePrefs`；
  - `editFree` / `canvasFree` → `pageFree`；
  - `dockGeometry` 用当前页布局。
- `canvasOpen` 保留为派生值，尽量减少现有大量引用的改动；`canvasKept` 逻辑不变。
- 顶部：
  - 用 `WorkspacePageTabs` 替换现有单一“画布/编辑”切换按钮；
  - 页面标签顺序 `Canvas / Edit / Audio / Deliver`；
  - 窄窗口只显示图标 + Tooltip；
  - `data-workspace-page` 标记当前页，CSS 用 `--page-accent`。
- `ProjectLayoutMenu`：
  - `value` 传当前页布局；
  - `onReset` 只复位当前页；
  - 保存的布局按 `layout.page` 过滤；
  - 预设改为 `workspacePresets(page)`，Audio 页预设可以是“标准 / 混音 / 素材优先”。
- `WorkspacePreview`：
  - 接收 page，按该页 allowed panels 画预览；
  - 预览尺寸仍用 viewport + timelineFitHeight。

### 4.6 Audio 页落地

复用现有组件，不新做后端：

- 左侧 `library`：
  - `SfxLibraryPanel`（Eagle 音效库、分类树、波形、Ctrl+左键检索候选）；
  - `AudioWorkbench`（音乐 / 音效 / 语音生成，现有模型状态与结果列表）；
  - 用 tab 或分段切换“素材库 / 生成工作台”。
- 中央 `timeline`：
  - 第一阶段复用现有 `Timeline`，增加 `audioFocus` 模式：隐藏视频轨、放大音频轨、显示轨道头 / mute / solo / 电平；
  - 如果现有 Timeline 改造过大，第二阶段抽 `AudioTimeline` 包装同一份 film 数据，**不要复制时间线状态**。
- 右侧 `inspector`：
  - 音频片段属性：增益、淡入淡出、速度、声道、静音；
  - 复用现有 `PropertiesSection` / inspector 组件。
- 底部 `mixer`：
  - `MixConsole` 增加 `inline` / `embedded` 模式，去 `createPortal` 和 modal 外壳；
  - 保留 `.film/mix.json` 的 400ms 防抖保存与分轨导出；
  - 推子、声像、M/S、EQ、动态、发送、自动化保持现状。
- `scopes`：
  - 音频页默认隐藏；需要看画面时再显示。
- `Ctrl+左键框选`：
  - 保持在时间轴空白轨道区域的检索浮层；
  - Audio 页沿用，不做到素材面板里。

### 4.7 Deliver 页落地

- 新增 `exportQueue` 面板：
  - 包装现有 `ExportTray` / 导出任务列表；
  - 显示队列、进度、失败原因、重试、产物路径；
  - 保持现有导出后端不变。
- 默认布局：viewer + timeline 在上，exportQueue 在右，inspector 隐藏。
- `ExportTray` 的自定义事件与 toast 不改，只换宿主。

### 4.8 卫星窗架构

现有：

- `apps/desktop/src/main.mjs`：`stage` 窗口，`WebContentsView`，`?scope=stage`，播放头同步，`stage-window.mjs` 位置记忆。
- `window-registry.mjs`：`kind: 'main' | 'stage'`。

建议：

1. 保留 `stage` 作为 Viewer 卫星窗，先不动它的行为。
2. 新增 `satellite` kind：
   - `satelliteWindowId(projectId, panel)`；
   - registry entry：`{ id, kind: 'satellite', panel, projectId, window }`；
   - `windowsToCloseOnClose` 仍按 `main` 关闭全部。
3. 新路由：
   - `satelliteAddress(projectId, panel)` → `?scope=satellite&panel=mixer`；
   - `ProjectView` 检测 `scope=satellite` 时只挂载对应面板的轻量壳，不挂完整编辑器。
4. 新文件：
   - `apps/desktop/src/satellite-window.mjs`（位置、尺寸、内存预算，复用 `stage-window.mjs` 的 display 逻辑）；
   - `apps/desktop/src/satellite-bridge.mjs`（IPC 状态包、节流、窗口隐藏暂停）。
5. 状态：
   - 主窗口广播 `desktop:satellite:state`；
   - 卫星窗发 `satellite:select` / `satellite:mix-patch` / `satellite:scope-mode`；
   - 主窗口是唯一写入方；卫星窗不直接写工程文件。
6. 位置：
   - 每种 panel 一个 `satellite-window.json` 或一个文件内按 panel 分键；
   - 默认放在主窗口所在显示器之外的第二屏；
   - 拔屏回迁逻辑复用 `placeStageWindow`。
7. 内存：
   - Viewer 沿用现有 600MB / 40% 上限；
   - Mixer / Scopes 卫星窗设更低预算，窗口隐藏时暂停刷新。

### 4.9 页面快捷键与 Agent

- 页面级快捷键注册表：
  - `PageProfile.shortcuts`，只在该页激活；
  - 全局传输键（播放/暂停、撤销/重做）不随页面变；
  - 第一阶段只做页面标签点击 + 命令面板；快捷键后置，候选 `Ctrl+Alt+1..4`，避免和现有剪辑键冲突。
- Agent：
  - `chat` 面板接收 `page` 与 `pageContext`；
  - `PageProfile.agentRole` 决定系统提示与可用工具；
  - Audio 页的 Agent 可调用音效检索、混音链、音频生成；Deliver 页可调用导出队列；Edit 页可调用剪辑/字幕；Canvas 页可调用生成/编排。
  - 不做“每个页面一个独立 Agent 实例”，仍是一个对话，只是上下文角色切换。

### 4.10 文件影响清单

| 文件 | 改动 |
|---|---|
| `packages/openfilm/studio/ui/src/lib/workspaces.ts` | 新增 page、density、新面板字段、v3 迁移、四页 profiles |
| `packages/openfilm/studio/ui/src/lib/workspace-dock.ts` | `dockPanels(page)`、新面板 MIN / flag / 默认树 |
| `packages/openfilm/studio/ui/src/lib/workspace-pages.ts` | **新增** 页面注册表 |
| `packages/openfilm/studio/ui/src/lib/use-workspaces.ts` | 按 page 读写、v3 保存、跨窗口同步 |
| `packages/openfilm/studio/ui/src/components/ProjectView.tsx` | page 状态、派生 canvasOpen、页面标签、布局切换 |
| `packages/openfilm/studio/ui/src/components/WorkspacePageTabs.tsx` | **新增** 顶部页面标签 |
| `packages/openfilm/studio/ui/src/components/ProjectLayoutMenu.tsx` | 按 page 过滤保存布局、页面预设、页面标签 |
| `packages/openfilm/studio/ui/src/components/WorkspacePreview.tsx` | 按 page 预览允许面板 |
| `packages/openfilm/studio/ui/src/components/WorkspaceEditor.tsx` | 按 page 限制可拖面板 |
| `packages/openfilm/studio/ui/src/components/mix/MixConsole.tsx` | 增加 embedded 模式，去 portal/modal |
| `packages/openfilm/studio/ui/src/components/scopes/ScopesPanel.tsx` | 增加 embedded 模式 |
| `packages/openfilm/studio/ui/src/components/export/ExportQueuePanel.tsx` | **新增** 导出队列面板 |
| `packages/openfilm/studio/ui/src/components/library/LibraryDrawer.tsx` | Audio 页上下文：音效库 / AudioWorkbench 切换 |
| `packages/openfilm/studio/ui/src/i18n/zh-CN.ts` `en.ts` `ko.ts` `ja.ts` `es.ts` | 页面标签、页面预设、页面提示、空态 |
| `apps/desktop/src/window-registry.mjs` | 新增 satellite kind / panel 维度 |
| `apps/desktop/src/main.mjs` | satellite 创建/关闭/路由/广播 |
| `apps/desktop/src/satellite-window.mjs` | **新增** 卫星窗位置与预算 |
| `apps/desktop/src/satellite-bridge.mjs` | **新增** IPC 状态桥 |

---

## 5. 分阶段实施

### P0 · 页面底座（不改业务）

- 新增 `WorkspacePage` / `PageProfile` / v3 迁移；
- 顶部页面标签（先只启用 Canvas / Edit，Audio / Deliver 可隐藏或置灰）；
- 每页加载自己的布局、复位、保存；
- 旧 edit / canvas 布局不回归；
- 单元测试覆盖 page 校验、迁移、布局保存。

**验收门槛**：旧项目打开后与现在像素级一致；切 Canvas / Edit 不丢播放头；旧命名布局仍能应用。

### P1 · Audio 页 MVP

- 启用 Audio 页面；
- `mixer` 面板嵌入 `MixConsole`；
- `library` 面板支持音效库 / AudioWorkbench；
- `inspector` 显示音频属性；
- Audio 页独立布局与保存；
- 暂不做 audio-focused timeline，先用现有 Timeline + 音频轨缩放。

**验收门槛**：Audio 页可完整走“找音效 → 插入时间线 → 调增益 → 混音 → 保存 mix.json”。

### P2 · Audio 页深化 + Deliver 页

- Timeline `audioFocus` 模式或 `AudioTimeline` 包装；
- `scopes` 面板嵌入；
- `exportQueue` 面板 + Deliver 页；
- Simple / Advanced 密度；
- 页面级 Agent 上下文。

**验收门槛**：Audio 页可隐藏视频轨、放大音频轨；Deliver 页可看到队列、进度、失败重试。

### P3 · 卫星窗

- Mixer 卫星窗；
- Scopes 卫星窗；
- Library 卫星窗；
- 窗口位置记忆、拔屏回迁、隐藏暂停、召回；
- 内存预算与生命周期测试。

**验收门槛**：第二屏调音/看示波器/选素材可用；主窗口关闭全关；卫星窗关闭不影响主窗口。

### P4 · 打磨

- 页面快捷键；
- 页面强调色；
- 首次进入引导；
- 页面预设命名；
- 无障碍与窄窗口适配；
- 文档与 QA 清单。

---

## 6. 验收矩阵

| 编号 | 场景 | 通过标准 |
|---|---|---|
| A-01 | 四页切换 | 标签高亮正确，切页不白屏，播放头/选区保持 |
| A-02 | 页面布局记忆 | 每页独立记忆，重启后恢复 |
| A-03 | 复位本页 | 只影响当前页，其他页布局不变 |
| A-04 | 命名布局 | 保存带 page；切页后只显示当前页布局 |
| A-05 | 旧数据迁移 | v2/v1 布局可读，旧项目无视觉回归 |
| A-06 | Audio 默认布局 | 左侧库、中央波形、右侧属性、底部 mixer 可见 |
| A-07 | Deliver 默认布局 | exportQueue 可见，导出队列可操作 |
| A-08 | Simple/Advanced | 切换不破坏布局树，隐藏面板可恢复 |
| B-01 | Dock 自由 | 任意分割/拖拽/换位/保存仍可用 |
| B-02 | Viewer 卫星窗 | 播放头同步、位置记忆、拔屏回迁 |
| B-03 | Mixer 卫星窗 | 调音写回 mix.json，主窗口同步 |
| B-04 | Scopes 卫星窗 | 当前帧示波器正确，切页不消失 |
| B-05 | 窗口生命周期 | 主窗口关闭全关；卫星窗关闭不影响主窗口 |
| B-06 | 性能 | 卫星窗隐藏时暂停高频刷新；切页不重建 player |

---

## 7. 风险与待决

1. **Audio 页时间线是最大不确定项。**
   - 方案 A：现有 `Timeline` 增加 `audioFocus`，隐藏视频轨、放大音频轨；
   - 方案 B：新增 `AudioTimeline` 包装同一份 film 数据。
   - 建议先做 A，若行高/轨道头/波形密度不够，再抽 B；不要复制时间线状态。

2. **Mixer / Scopes 从 modal 抽成面板。**
   - `MixConsole` 现在用 `createPortal` + modal 外壳；需要增加 `embedded` 模式，保留现有 dialog 用法。
   - `ScopesPanel` 同理；抽取时不要改动分析逻辑。

3. **旧布局校验。**
   - `readDockTree` 要求 allowed panel 全部出现；edit 页 allowedPanels 保持不变，避免旧树失效。
   - Audio / Deliver 只使用新默认树，不迁移旧树。

4. **页面切换与组件挂载。**
   - 页面切换不应重建 `player` 对象；viewer 可以重新布局，但播放位置、播放状态、filmRev 由 `ProjectView` 保留。
   - Canvas 保持 `canvasKept`；Audio/Edit/Deliver 共用同一套编辑器状态。

5. **卫星窗状态同步。**
   - 先做 Viewer（已有）、Mixer、Scopes、Library；不要做 Inspector/Timeline 卫星窗。
   - 主窗口唯一写入；卫星窗只发意图，不直接写工程文件。
   - 高频状态节流；窗口隐藏暂停。

6. **页面快捷键冲突。**
   - 先不抢占现有剪辑键；候选 `Ctrl+Alt+1..4`，或只做命令面板。
   - 页面级快捷键必须有“当前页”作用域，避免 Audio 页的 M/S 键影响 Edit 页。

7. **产品定位。**
   - 不追 Fairlight 2,000 轨；先做“音频剪辑 / 混音 / 修复”三个子模式。
   - 不做 Color/Fusion/Photo 全套页面；先把 Canvas/Edit/Audio/Deliver 跑通。

---

## 8. 明确不做

- 不做“每个面板都能独立浮动”的全面板多窗；
- 不做每个页面各自一份工程 / 时间线 / 撤销栈；
- 不把页面只做成布局预设；
- 不一次复刻达芬奇 8 个页面；
- 不为了“像达芬奇”而引入 2,000 轨 DAW 级复杂度；
- 不改现有导出、混音链、Eagle 索引、Ctrl+左键检索的后端契约。

---

## 9. 一句话

**达芬奇是“专业工种的固定驾驶舱”，HHAIStudio 应该是“可改装的 AI 工作台”。**

这一轮要做的是：**四套默认驾驶舱 + 页面内自由拆装 + 少量卫星窗 + 每页一个 Agent 角色**。先让用户“打开就能干活”，再让高级用户“想怎么改就怎么改”。

---

## 10. 参考资料

- DaVinci Resolve 官方功能页：https://www.blackmagicdesign.com/products/davinciresolve/
- DaVinci Resolve 参考手册（界面、双屏、Undocking、保存屏幕布局）：https://documents.blackmagicdesign.com/UserManuals/DaVinciResolveReferenceManual.pdf
- Fairlight 官方指南（Floating Viewer / Fairlight 页面）：https://documents.blackmagicdesign.com/UserManuals/DaVinciResolveFairlightAudioPost.pdf
- 第三方 Unbound 面板浮动工具讨论：https://forum.blackmagicdesign.com/viewtopic.php?f=21&p=1238232&t=240898

