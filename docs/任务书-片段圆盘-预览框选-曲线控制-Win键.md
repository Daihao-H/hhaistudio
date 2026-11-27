# HHAIStudio 功能移植任务执行书
## 片段圆盘菜单 · 预览框选截图发 Agent · 变速/音量曲线控制线 · Win 键映射

> 本文档可直接派发给执行 AI 团队。所有路径均已在本机核实（2026-11-27）。
> 目标仓库：`D:\HHAIStudio`（pnpm monorepo，MIT）。
> 行为参考：`D:\参考\OpenTakeStandard`（OpenTake Standard 1.1.4，**AGPL-3.0-only**，只作 UX 规格来源，见红线 §0.2）。
> 执行方式：多 Agent 分工（§4），QA 验收通过且版本一致性审计通过后，才允许进入打包（§6→§7）。

---

## 0. 红线（任何 Agent 任何阶段不得违反）

### 0.1 数据安全
1. 不修改用户工程数据：`D:\HHAIStudio\projects\` 下既有工程只读；所有测试用新建临时工程。
2. 不改系统状态：不关 UAC、不提权、不写注册表 Run、不改全局 PATH、不动 `runtime\comfyui`（MOSS 运行时）与 `F:\HHMXK` 权重。
3. 不碰凭据：不读取/打印 API key、`~/.codex`、`~/.claude`、token；日志与交付物中不得出现密钥。
4. 不覆盖他人产物：`deliverables\`、`qa\`、`.release*\` 中既有文件只增不改不删。

### 0.2 许可证隔离（最高优先级，违反即整批返工）
- HHAIStudio 是 **MIT**；OpenTake Standard 是 **AGPL-3.0-only**。
- **禁止**把 `D:\参考\OpenTakeStandard` 的任何源码文件复制、逐行翻译、或结构性改写进 `D:\HHAIStudio`。
- 允许的做法：把 OpenTake 的**交互行为**当作产品规格（本文 §2 已把规格写全），在 HHAIStudio 里用**自己的既有基建**（§1）原创实现。
- 执行 Agent 不得打开 AGPL 源码文件作为编码底稿；本文引用的 OpenTake 行号仅供 QA 对照行为，不供抄写。
- 交付时 R4 必须做一次「来源审计」：新增文件逐个声明原创，grep 确认无 AGPL 文件头、无 OpenTake 特有标识符（如 `ClipRadial`、`radialItems`、`grabArea` 等原名不得出现在新代码中，命名按 HHAIStudio 习惯另起）。

### 0.3 工程纪律
- 包管理只用 `pnpm@9.15.9`（根 `packageManager` 已锁定）；Node 用本机 ≥22.18（**不要**用 OpenTake 目录里的便携 Node 24，两套环境不得混用）。
- 本机 GitHub 直连不稳定：依赖下载走 npmmirror；本任务**不新增任何 npm 依赖**（现有基建足够，见 §1），如确需新增必须先报 R4 批准并记录理由。
- 版本号只经 changesets 流转，禁止手改单个 package.json 的 version（§7.1）。
- 每个任务包提交前：`pnpm typecheck` 与受影响包的 `test` 必须全绿；禁止 `--no-verify`、禁止跳过失败用例。

---

## 1. 已核实的代码基线（执行前各 Agent 必须复核自己负责的文件）

> **行号勘误（T-01 实测）**：本文档在 §1.2 / §2 引用的 `Timeline.tsx` 行号整体**漂移 +122 行**（文档成稿后仓库又有提交）。例：书中 `:1618` 现在对应 `:1740`（滚轮缩放），真正的「mod+点片段」闸门在 **`:3759`**。**一切以当前代码与 grep 结果为准，不要按书里的数字直接定位。** 其余文件行号同样需复核。

### 1.1 仓库结构
| 位置 | 内容 |
| --- | --- |
| `packages/openfilm` | 内核 `src/film-doc.mjs`（film.html 文档模型/校验）+ Studio 编辑器 `studio/ui/src`（React 19 + Vite 7 + Tailwind 4 + Zustand 5 + TS 5.9） |
| `apps/desktop` | Electron 44 外壳 `src/main.mjs` + 聊天面板 `chat/src`（ACP 接 Claude Code / Codex）+ 打包 `scripts/release.mjs`（electron-builder 26.15.3） |
| `packages/shared` | 共享类型/工具 |
| `qa/` | 既有验收体系：`run-all.ps1`、`run-3-rounds.ps1`、`e2e/`、`stage1/`、`stage2/`、`真机验收单-2026-11-17.md`（新验收单沿用此格式） |
| `scripts/check-pack.mjs` | 发布包审计（`pnpm check:pack`） |
| `.changeset/` | 版本流转 |

### 1.2 四个功能的「已有 / 缺失」对照（这是分工的依据）

| 能力 | 现状 | 证据位置 |
| --- | --- | --- |
| 片段右键菜单命令系统 | **已有**，圆盘必须复用同一命令源 | `studio/ui/src/components/Timeline.tsx:2733`（menu state）、`:616`（宿主扩展 menuEntries prop）、`:653`（Duplicate）、`:2347/:2375`（Delete/Ripple）、`:3083`（Speed 手柄模式） |
| 修饰键判定 | **已有** `referKeyHeld = MAC ? metaKey : ctrlKey` | `Timeline.tsx:220` |
| Ctrl+拖拽空白 = 音效框选 | **已有，不得破坏** | `Timeline.tsx:1993`（`sfxMode = !!onSfxMarquee && e.ctrlKey && !e.shiftKey && !e.metaKey`）；i18n 提示 `zh-CN.ts:3404`「按住 Ctrl 在时间轴上拖拽框选一段…」 |
| 加选 | **已有** `shiftKey || metaKey` | `Timeline.tsx:1994` |
| 时间线引用框选（发给聊天的 range 引用） | **已有** | `chat.css:1325`（marquee）、`apps/desktop/chat/src/studio-refs.ts:168`（range 引用）、`:174`（播放头时刻引用） |
| 常量音量线（片段上可拖的横线） | **已有**，但只是单值，不是关键帧曲线 | `studio/ui/src/lib/clip-volume.ts`（cube-root taper、0.1 dB 步进、写 `volume`/`gainDb`） |
| 淡入淡出手柄 | **已有** | `studio/ui/src/lib/clip-fade.ts`（`overrides` 里 `{"fade":[in,out]}` 秒，写入口 `studio/server/ops.mjs` 的 `fade` prop） |
| 变速（常量） | **已有**：边缘速度手柄 + inspector 滑杆 | `studio/ui/src/lib/clip-speed.ts`、`lib/timeline-edit.ts` 的 `planSpeed` |
| **speedCurve（变速曲线数据模型）** | **已有！** 2–128 点，`{at: 源秒, speed}`，at 严格递增、首点必须 0，speed 0.1–100；与 timeRemap 互斥 | `packages/openfilm/src/film-doc.mjs:189-215`（校验）、`:345`（互斥）、`:569-596`（segments/playback/时长积分）；inspector UI `studio/ui/src/components/SpeedCurveField.tsx`；时间线已有 timeRemap 覆盖层先例 `Timeline.tsx:3172`（`data-time-remap-overlay`） |
| **volumeCurve（音量关键帧曲线）** | **缺失**——这是唯一需要动内核的数据缺口 | `film-doc.mjs:152/:154` 的 CLIP_FIELDS 无此字段 |
| 关键帧/缓动基建 | **已有**，曲线交互直接复用 | `studio/ui/src/lib/effects/keyframes.ts`（18 KB）、`lib/effects/curve.ts`、`components/effects/CurveEditor.tsx`、`KeyframeDock.tsx` |
| 预览 | **iframe**（film 即网页），postMessage 协议 `openfilm-studio` | `studio/ui/src/editor/Preview.tsx:528`（iframe）、`:177`（postMessage） |
| **聊天引用 + 图片附件管线** | **已有，完整**：引用 pill、`<studio_references>` 块、图片落工程、随消息发给 Agent | `apps/desktop/chat/src/studio-refs.ts:328/:342`（pictures/block）、`lib/ref-pictures.ts`、`lib/desktop-attachments.ts`（存 `.film/attachments/`，图片随文本发 agent）、`lib/composer-attachments.ts`（`makeAttachmentThumb`、`videoFrameDataUrl`、粘贴截图处理）、`CanvasView.tsx:1629`（`onRefer`）、`:1177`（MOD+L） |
| 打包 | **已有**：Windows NSIS `HHAIStudio-v<version>-setup.exe`，per-user 免管理员，resedit 写 exe 版本/图标，无自动更新（G-2/P0-3），默认中文单语（`HHAI_LOCALE_ONLY=1`），runtime 内置 ffmpeg+Playwright | `apps/desktop/scripts/release.mjs`（头部注释即规格） |
| 版本 | openfilm `1.0.0`、desktop `1.0.0`、root private；`product.json` 为产品元数据 | 各 `package.json`；`packages/openfilm/product.json` |

**结论：本任务不是「移植 OpenTake」，而是「在 HHAIStudio 既有基建上补三块缺口 + 一个外部脚本」：**
1. 圆盘入口（复用右键菜单命令源）；
2. 预览画面框选截图 → 接入既有引用/附件管线；
3. 音量曲线数据模型（内核）+ 变速/音量曲线的时间线交互层（变速模型已有，只缺时间线上的可视化编辑）；
4. Win 键 → Ctrl 的 AHK 外部脚本（不进仓库代码路径）。

---

## 2. 功能规格（产品验收以此为准）

### F1 片段圆盘菜单
**触发**：Windows 按住 **Ctrl**（macOS ⌘）+ 左键**点击片段本体**。
> **T-01 审计修正（以此为准）**：字面「按下即触发」会直接吃掉 `dragCopy='ctrl'`、`⌃⌥` 换位与联动拖动，因此改为**两阶段**——按下时照旧启动拖动旁路，`pointerup` 且位移 `< DRAG_THRESHOLD_PX`(5) 时才开盘。效果等同「mod+单击」，但拖动/复制/换位全部保持原行为。
> 插入点在 `Timeline.tsx:3759`（书内行号整体漂移 122 行，勿按旧数字定位）：必须保留其 `return`（否则 mod+点击会落进 `drag.start` 变成 0px 拖动并触发 `collapseIfClick:3783` 打散选区）、补 `!e.shiftKey`（让 `mod+⇧` 去承接多选）、保留 `mode!=='split'`（⇧-全轨剪切依赖它）。
**形态**：以点击点为圆心、在片段上方弹出圆形玻璃质感菜单，六个扇区按顺时针固定顺序：
`变速 → 音量 → 淡入淡出 → 画面设置 → 复制 → 删除`（删除红色、恒为最后一项）。
**行为**：
- 变速/音量/淡入淡出：悬停展开侧边小面板（变速滑杆 0.1×–100×；音量滑杆按既有 `clip-volume.ts` 的 dB 口径；淡入淡出双滑杆，上限受 `clip-fade.ts` 既有约束），同时触发 F3 的曲线显示。
- 画面设置：选中该片段并打开 inspector 的画面/变换区（复用现有 inspector 跳转，不新建面板）。
- 复制/删除：**直接调用右键菜单里 Duplicate / Delete 的同一处理函数**（`Timeline.tsx:653/:2375` 一线），禁止另写一套复制/删除逻辑。
- 数字键 1–6 选择对应项；Esc 或点击外部关闭；切换选中片段时关闭。
- 圆盘随时间线缩放/滚动跟随片段位置，不漂移。
- **锁定轨 / 只读工程（`structureLocked`，`ProjectView.tsx:426`）：不弹盘，静默保留既有的加/减选行为**（不做「全项置灰」——置灰会被误读成功能损坏）。
- **`mod+⇧+点击片段` 承接旧的 toggle 选择**：圆盘取代了 mod+单击的 toggle 后，多选入口移到 `mod+⇧`（该组合原本被 `:3759` 吞掉且无人使用）。
- 音频类片段（voice/music/sfx）：无「画面设置」，圆盘自动少一项并重排角度；纯图片/静帧：无「变速」。
**手势仲裁（必须实现为单一优先级函数，R2 负责）**：
`圆盘（mod+单击片段本体） > 曲线控制点/手柄拖拽 > 既有引用/SFX 框选（mod+拖拽空白） > 片段拖动 > 普通选择`。
> **T-01 审计修正**：优先级按**命中域**解释，不是全局抢占——手柄类按压（裁剪 `4078/4087`、淡变 `:4122`、音量 `:4098`、`TimeRemapOverlay.start:83`）已经 `stopPropagation`，片段 `onPointerDown` 天然只收到「本体」按压，因此 `TimeRemapOverlay.tsx` **0 行改动**。判定依据是**按下位置命中了什么**：命中片段本体且无拖动位移 → 圆盘；命中空白 → 走既有 `sfxMode`/引用框选，**原行为一字不改**（`startMarquee:2107-2212` 为冻结区，片段 div 在 `:3748` 已 `stopPropagation`，两个命中域本不相交）。
>
> 完整审计见 `deliverables/audit-gesture-command-source.md`（33 条分支表、40 项命令清单、回归用例）。

### F2 预览框选截图发 Agent
**触发**：在预览画面上按住 **Ctrl**（macOS ⌘）+ 左键拖拽出矩形（最小 12×12 px，小于视为误触）。
> **T-01 审计修正（重要，改动量比原书小很多）**：这个手势**已经存在**——`FilmStageSelect.tsx:110 regionKeyHeld` → `:2997 onRegion` → `ProjectView:4540 referRegion` → `lib/studio-refs.ts regionRef()` → `studioHost.refer()`，虚线选框也已实现（`regionDraftRef` → `<Box tone="region">`）。
> 所以 F2 **不是新建一套 marquee**，而是在既有区域引用上**补一张像素图**：同一个手势、同一条 pill、同一个 `studio_references` 块，只是额外带一张 JPEG 附件。任何「再加一个 Ctrl+拖拽监听」的做法都是错的（会与既有区域引用抢占同一键同一域）。
> 因此 F2 的工作量集中在：截图取像素（§像素来源）、把图接进 `ref-pictures.ts`/`desktop-attachments.ts`、失败回退（截不到图时仍发文字/区域引用，而不是整个引用失败）。
**过程**：拖拽时画虚线选框（DOM 覆盖层，不进 film 渲染，**已存在**）；按下即暂停播放；松手后：
1. 截取选框内画面为 JPEG（质量 0.85、最长边 ≤1280，保真优先于体积——聊天附件管线自己会缩略）；
2. 通过**既有引用管线**生成一条带图引用：图片经 `ref-pictures.ts`/`desktop-attachments.ts` 落 `.film/attachments/`，引用 pill 进聊天输入框，附文字「预览画面框选 @ <时间码>」；
3. 用户可继续打字或直接发送；发送后图片随消息进 Agent（既有通道，**不改 ACP 消息协议**）。
**像素来源（R3 先验证再实现，三选一，按序）**：
- 方案 A（首选）：预览 iframe 与 Studio 同源 → 经 `contentDocument` 找到当前时刻活跃的 `<video>`/`<canvas>`，`drawImage` 到离屏 canvas 裁剪。需先验证：iframe 源、跨帧 tainted 情况、多视频叠加时取哪个（按 film 运行时 z 序合成，必要时逐层 drawImage）。
- 方案 B：主进程 `webContents.capturePage(rect)`（Electron 侧已有 bridge 可扩展）。所见即所得，但需验证 iframe 区域截取是否完整。
- 方案 C：经 `openfilm-studio` postMessage 协议向 film 运行时请求当前帧合成（改动最大，仅当 A/B 都不达标）。
**验证要求**：R3 在 T-07 先用最小脚本对三方案各截一张，与播放器画面肉眼比对（含视频+字幕+特效叠加场景），结论与截图写进交接文档后才准写正式实现。
**边界**：截图失败必须显式报错并保留选框；只读工程允许截图（不落工程附件，改存临时目录并在 pill 上标注）；Esc 取消框选。

### F3 变速/音量曲线控制线
**触发**：圆盘点「变速」或「音量」→ 该片段上出现对应控制线（同时只显示一条，点另一项自动切换）；再点同一项或 Esc 收起（数据不变）。
**数据模型（R1 负责，唯一 SSOT）**：
- **变速曲线：直接用既有 `speedCurve`**（`film-doc.mjs:189-215`），禁止另造模型。注意其语义：`at` 是**源秒**、播放时长由 `speedCurvePlayback` 积分决定——**拖点会改变片段在时间线上的长度**，这是 HHAIStudio 的既有语义，必须服从（后续片段按现有 magnet/ripple 规则移动），不得套用「锁时长」的另一套语义。与 `timeRemap` 互斥（`:345`）：已有 timeRemap 的片段，圆盘「变速」项置灰并提示。
- **音量曲线：新增 `volumeCurve` 字段**，校验规则镜像 speedCurve：2–128 点、`{at: 源秒, gainDb}`、at 严格递增、首点 0、末点 < 源长、gainDb ∈ [−60, +12]（与 `loudness.ts` 口径对齐，R1 复核后定稿）。合成规则写死：`最终增益 = volumeCurve(at) × fadeEnvelope`；**有 volumeCurve 时取代常量 volume/gainDb**（常量值保留为曲线缺省基准，删曲线即回落常量），禁止相乘两套增益。
- 内核改动清单（一个都不能漏）：`film-doc.mjs` CLIP_FIELDS（video/sound 两行）+ check 函数 + problems 文案；film 运行时播放（grep `volume` 在 `src/` 的应用点，逐处接曲线求值）；渲染/导出路径同源；`SPEC.md` §1 增补字段文档；`manual/` 对应页增补（Agent 靠 manual 理解字段）；`studio/server/ops.mjs` 增写入 op；全部配套单测。
**时间线交互（R2 负责）**：
- 渲染：片段内 SVG 覆盖层（参考 `data-time-remap-overlay` 的既有模式），音量线青色、变速线琥珀色；y 轴音量按 dB 等距、变速按 log10；左缘 2–3 条淡刻度。
- 手势：单击线插入关键帧（值=该处当前曲线值，不跳变）并直接进入拖动；拖动上下改值、左右改 at（吸附帧网格，Alt 关闭，Shift 锁 at）；双击点删除（端点不可删，提供「重置为水平线」）；右键点切换缓动（复用 `effects/curve.ts` 既有缓动集，不自造）；一次拖动 = 一个 undo 步（拖动中只更新覆盖层与预览 transient 值，pointerup 才经 ops 写文档）。
- 与既有常量音量线（`clip-volume.ts`）的关系：曲线模式显示时隐藏常量线；收起曲线回落常量线显示。两者不得同时可拖。
- 性能：拖动期间 60 fps 不掉帧（284 KB 的 Timeline.tsx 严禁每帧全树重渲，覆盖层局部更新）。
**验收硬条件**：预览听到的/看到的与导出结果一致（R1 的同源求值 + R4 的导出比对）；改曲线后 `hf` 类缓存签名（若 Studio 有类似 `clip-attrs`/预览缓存键）必须包含新字段，否则出现「改了没生效」。

### F4 Win 键映射（外部可选工具，不进应用代码）
- 原理：Win 单键被系统外壳截获，应用收不到；但 **Win+左键** 非保留组合，AHK v2 可截获并转成 Ctrl+左键，F1/F2/F3 零改动即支持「按住 Win 点」。
- 脚本（R2 产出，放 `D:\HHAIStudio\tools\hhai-win-key.ahk`，**不并入安装包默认安装**，作为可选附件交付）：
```ahk
#Requires AutoHotkey v2.0
#SingleInstance Force
#HotIf WinActive("ahk_exe HHAIStudio.exe") or WinActive("ahk_exe electron.exe")
#LButton::
{
    Send "{Ctrl Down}"
    Click "Down"
    KeyWait "LButton"
    Click "Up"
    Send "{Ctrl Up}"
}
#HotIf
Pause::Suspend
```
- 验收：Win+点击片段出圆盘；Win+预览拖拽可框选；单按 Win 仍弹开始菜单；其他软件 Win 组合不受影响；`Pause` 可一键停用。
- 打包版进程名以 release 产物为准（R5 冒烟时用 Window Spy 复核 `ahk_exe`）。

### F5 数字输入框交互修正（防误触，全局）
**问题（已核实代码）**：`studio/ui/src/components/inspector-fields.tsx:327-343` 目前刻意实现「悬停即滚轮加减（剪映同款）」——指针未聚焦、只是停在字段上滚动，就会改值并 `preventDefault()` 吃掉页面滚动。`NumField` 被 12 个面板复用，一次滚动浏览可能连续改掉多个参数。同一组件的拖拽调值（`startPress/movePress` → `lib/inspect-scrub.ts` 的 `scrubFromDrag`）无修饰键门槛，普通拖动/手抖即改值；`MetricField`（行高、字距）同样无门槛。

**要求**
1. 默认状态（未聚焦）：滚轮不改变数值，事件**不得** `preventDefault`，页面/面板照常滚动。
2. 仅当该输入框**获得焦点**（点击进入编辑态）后，滚轮与 ↑↓ 才允许步进调值；失焦立即恢复不响应。
3. 左右拖拽调值（drag scrub）保留，但**必须按住 Alt** 才生效；未按修饰键的拖动不得改值，交回原生文本选择/点击聚焦。
4. 提供点击 `+ / −` 步进：`NumField` 右侧现有上下箭头（`aria-label="${label} +" / "−"`，`inspector-fields.tsx:495-511`）改为显式 `+ / −` 字形并保留；`MetricField` 若缺则补。
5. 覆盖全局数值控件，不得只改单个面板：`NumField`、`MetricField`、`SliderField`（滑杆需确认无滚轮劫持），以及手写 `type="number"` 的 `MixConsole`、`MossImagePanel`、`AudioWorkbench`、`AiGeneratePanel`、`MulticamDialog`、`LocalModels`、`PerformanceSection`、`FilmInspector:899/913`——后者在 Chromium 下悬停滚轮本不响应，需**实测确认**并把结论写进验收单，不做无证据的口头豁免。

**实现约束**
- 改动集中在 `NumField` / `MetricField` 与 `lib/inspect-scrub.ts`，靠复用自动覆盖 12 个面板；禁止逐面板打补丁。
- 滚轮步进保留 Shift ×10（粗调）。原 Alt 细调（÷10）与新的 Alt 拖拽门冲突，**本轮定为不保留 Alt 细调**：滚轮只留 Shift 粗调，细调走精确键入或 `+ / −`。若产品后续要细调，另立 Ctrl 并写进验收单。
- 滚轮改为「仅聚焦生效」后，原有的 400ms 延迟提交 + `onPointerLeave` 落盘机制需同步调整：聚焦态滚轮应即时 `finish()` 收尾，避免失焦时重复提交或残留预览。
- 禁止用全局 capture 监听劫持所有滚轮；判定必须按字段自身焦点状态。
- 单测：未聚焦滚轮不触发 `onPreview/onCommit`；无 Alt 拖拽不改值、有 Alt 拖拽改值；步进按钮 `bump(±step)`；`scrubFromDrag` 保持既有纯函数签名与语义不变。

**验收断言（用户原话，逐条可测）**
- 指针悬停在任意数字框上滚动页面，数值保持不变；
- 点击聚焦后滚轮可正常 ±1（可按修饰键加快步进），失焦后再滚恢复不响应；
- 未按修饰键左右拖动数字不改变数值；
- 现有已设参数在浏览滚动后不会被意外改动，旧功能数值不丢失。

---

## 3. 架构决策（已定，执行 Agent 不得自行更改；有异议先报 R4）

| # | 决策 | 理由 |
| --- | --- | --- |
| A1 | 圆盘与右键菜单共享**同一命令表**（把现有 menu entries 抽成可复用命令源，圆盘只是另一种呈现） | 单一逻辑源，杜绝「菜单能删圆盘不能删」类分裂 |
| A2 | 变速曲线复用 `speedCurve`，服从其源秒轴语义 | 内核/渲染/导出已同源，另造模型必出不一致 |
| A3 | 音量曲线新增 `volumeCurve`，镜像 speedCurve 校验；取代常量增益、与 fade 相乘 | 最小内核改动，规则可单测 |
| A4 | 截图走既有引用+附件管线，不改 ACP 协议 | 管线已含图片落盘/缩略/随消息发送，改动面最小 |
| A5 | 手势仲裁单一优先级函数（§2.F1） | Ctrl 已被 SFX/引用框选占用，必须按命中目标分流 |
| A6 | AHK 脚本外置可选，不进 MIT 代码路径、不默认安装 | 不引入系统级常驻依赖 |
| A7 | 全部新代码原创（clean-room），命名按 HHAIStudio 习惯 | §0.2 许可证隔离 |
| A8 | 不新增 npm 依赖 | 基建已齐；供应链与打包体积零增量 |

> **A1 的边界（T-01 审计）**：`ContextMenuEntry` 契约（`ContextMenu.tsx:27-52`）只有 `id/label/submenu/checked/note/disabled/hint/danger/onSelect`，**装不下滑杆与受控输入**。所以「同一命令表」只覆盖**一次性动作**（变速预设、复制、删除、淡变预设、跳转 inspector）；音量/淡变/变速的**滑杆面板归圆盘的受控组件**，不进菜单契约。另：右键菜单里**本来就没有电平滑杆**（只有 mute），音量面板属新建，不是移植。
>
> **A4 的边界（T-01 审计）**：既有 `regionRef()` 已能生成带 `box/clipIds/texts` 的区域引用，但**不含像素**；F2 是给它补图，不是另建管线。见 §2.F2 勘误。

---

## 4. 分工与任务包（执行 AI 按此派发；每个任务包一个负责 Agent，文件所有权互斥）

### 4.1 角色
| 角色 | 职责 | 工作区（文件所有权） |
| --- | --- | --- |
| **R1 内核 Agent** | volumeCurve 数据模型全链路 + 同源求值 | `packages/openfilm/src/**`、`SPEC.md`、`manual/**`、`studio/server/ops.mjs` |
| **R2 时间线 Agent** | 圆盘组件、触发与手势仲裁、曲线交互层、AHK 脚本 | `studio/ui/src/components/Timeline.tsx`、新增 `components/clip-disc/**`、新增 `components/clip-curves/**`、`lib/clip-volume.ts`/`clip-speed.ts` 的接线处、`tools/hhai-win-key.ahk` |
| **R3 预览/聊天 Agent** | 框选、截图、引用管线接线 | `studio/ui/src/editor/Preview.tsx`、新增 `editor/preview-marquee/**`、`apps/desktop/chat/src/lib/studio-refs.ts`/`ref-pictures.ts` 的接线处、必要时 `apps/desktop/src` bridge |
| **R4 集成/QA Agent** | 冲突仲裁评审、回归、来源审计、版本审计、真机验收单、打包放行签字 | `qa/**`（新增文件）、验收文档；**不改功能代码**，发现问题开缺陷单回派 |
| **R5 打包 Agent** | changeset、构建、check:pack、release、安装包冒烟 | `.changeset/**`、构建产物目录；只在 R4 签字后动手 |
| **R6 输入控件 Agent** | 数值输入交互（滚轮/拖拽/步进）全局修正（F5） | `studio/ui/src/components/inspector-fields.tsx`、`studio/ui/src/lib/inspect-scrub.ts`、对应单测；**不碰** Timeline.tsx、Preview.tsx、`packages/openfilm/src/**` |

**所有权规则**：跨区改动（如 R2 需要 R1 的 op）一律走「提需求 → 对方改 → 交接」，禁止两个 Agent 同时写同一文件。`Timeline.tsx` 是 284 KB 高危文件，R2 每次改动必须小步提交、每步跑 `pnpm --filter openfilm test`。

### 4.2 任务包清单（P0=阻断后续，P1=功能必需，P2=可并行收尾）

| 编号 | 优先级 | 负责 | 任务 | 依赖 | 产出/验收 |
| --- | --- | --- | --- | --- | --- |
| T-01 | P0 | R2 | 审计 `Timeline.tsx:1618/:1993/:1994/:220` 全部修饰键分支 + 右键菜单命令表结构，输出《手势与命令源审计表》（分支→现行为→新分流方案） | — | 审计表；R4 评审通过后才准动 Timeline |
| T-02 | P0 | R1 | `volumeCurve` 内核：CLIP_FIELDS/check/problems/ops/运行时/渲染导出同源/SPEC/manual + 单测（含与常量 volume 的取代关系、与 fade 相乘、2–128 点边界） | — | 单测全绿；老工程读入零变化；`pnpm --filter openfilm test` 通过 |
| T-03 | P0 | R3 | 截图像素来源三方案验证（§2.F2），含视频+字幕+特效叠加场景比对 | — | 验证报告+三张比对截图；R4 确认选型 |
| T-04 | P1 | R2 | 圆盘组件（原创）：六扇区、侧面板、数字键/Esc、跟随、只读置灰；命令表抽取与右键菜单共享 | T-01 | 通用剪辑真机：Ctrl+点片段出盘，六项与右键菜单行为逐项一致 |
| T-05 | P1 | R2 | 手势仲裁函数落地：mod+点片段→圆盘；mod+拖空白→既有 SFX/引用框选原样 | T-01, T-04 | 回归：SFX 框选、引用框选、加选、拖动全部原行为（录屏对照） |
| T-06 | P1 | R2 | 曲线交互层：speedCurve 时间线可视化编辑（复用 timeRemap overlay 模式）+ volumeCurve 覆盖层 + 全部手势 + undo 粒度 + 60fps | T-02, T-04 | §2.F3 手势表逐条过；拖 speedCurve 点时长变化符合积分语义且导出一致 |
| T-07 | P1 | R3 | 预览框选正式实现 + 截图 + 接引用管线（pill 带图、落 `.film/attachments/`、随消息发 Agent） | T-03 | 真机：框选→pill→发送→Agent 能描述画面内容（≥3 个不同区域/时刻） |
| T-08 | P1 | R2 | 圆盘「变速/音量」点击联动曲线显隐；audio 片段少项重排；timeRemap 片段变速置灰 | T-04, T-06 | 联动验收；互斥提示文案进 zh-CN 词表 |
| T-09 | P2 | R2 | AHK 脚本 + 使用说明（`tools/`，可选附件） | T-04, T-07 | §2.F4 验收五条 |
| T-10 | P1 | R1+R2+R3 | i18n：全部新文案进 `zh-CN.ts`（打包默认中文单语，**缺词=打包后裸键名**，R4 专查） | T-04…T-08 | 中文界面零英文残留、零键名裸露 |
| T-11 | P0 | R4 | 集成回归 + 来源审计（§0.2）+ 缺陷闭环 | T-04…T-10 | §6 全量验收；缺陷单全部 P0/P1 关闭 |
| T-12 | P0 | R4 | 版本一致性审计（§6.3）+ 真机验收单签字 | T-11 | 审计表全绿；放行签字 |
| T-13 | P0 | R5 | changeset（minor）→ 构建 → `pnpm check:pack` → `release --platform=win --arch=x64 --unsigned` | T-12 | NSIS 产物 + check:pack 通过 |
| T-14 | P0 | R5+R4 | 安装包真机冒烟：安装→首启→四功能复验→卸载残留检查 | T-13 | 冒烟记录；失败则回派缺陷，**不得带病交付** |
| T-15 | P1 | R6 | F5 数字框交互修正：去掉悬停滚轮改值；滚轮/↑↓ 仅聚焦后生效；drag scrub 改 Alt 门；`+ / −` 步进统一；覆盖 `NumField`/`MetricField` 与手写 `type="number"` | —（与 T-01/T-02/T-03 文件不重叠，可第一波并行） | §2.F5 四条断言逐条过；新增/更新 `NumField` 单测；12 个复用面板抽查 3 个真机确认 |

### 4.3 交接契约（上游不交齐，下游不开工）
- **T-01→T-04/T-05**：审计表必须覆盖每个 ctrl/meta 分支的「现行为/新行为/回归用例」三列。
- **T-02→T-06**：R1 交付 `volumeCurve` 的读写 op 签名 + 求值函数 + 单测向量（R2 的覆盖层与 R1 的运行时用**同一组向量**对拍）。
- **T-03→T-07**：选型报告含「同源确认、tainted 检查、多层合成取帧规则」三项结论。
- **T-05→T-07**：手势仲裁函数是全局唯一入口，R3 的预览框选也走它（预览区与时间线区各一个命中域，优先级一致）。
- **T-11→T-12→T-13**：QA 签字是打包的**硬门禁**，R5 见签字文件（`qa/真机验收单-<日期>.md` 内「放行」栏）才准跑 release。

---

## 5. 执行顺序（依赖图，无工期承诺；可并行的已标出）

```
T-01 ─┬→ T-04 → T-05 ─┬→ T-08 → T-10 ─┐
      │               │               │
T-02 ─┼───────────────┴→ T-06 ────────┤
      │                               ├→ T-11 → T-12 → T-13 → T-14
T-03 ─┴────────────────→ T-07 ────────┤
                          T-09 ───────┘（P2，可最后）
```
- 第一波并行：T-01 / T-02 / T-03 / **T-15**（四个 Agent 同时开工，文件所有权互不重叠：Timeline 审计只读 / 内核 / 截图验证脚本 / 输入控件）。
- T-15 独立于四功能主线，只与 T-10（i18n）在「步进按钮文案」上有极小交集：若需新增 `+ / −` 无障碍文案，由 R6 先报 R4，统一由 T-10 落词表。
- 第二波并行：T-04+T-05（R2）与 T-07（R3）。
- T-06 必须等 T-02 的 op 与向量交接完成。
- 任何 P0 缺陷未关闭，T-11 不得标完成。

---

## 6. QA 验收（R4 主导；全部通过才放行打包）

### 6.1 功能验收清单（真机逐条打勾，录屏/截图留证）
**F1 圆盘**
- [ ] Ctrl+点击视频片段：圆盘弹出，六项顺序正确，删除红色末位
- [ ] 六项行为与右键菜单逐项一致（复制/删除走同一命令源，undo 步数一致）
- [ ] 音频片段无「画面设置」、静帧无「变速」，扇区自动重排
- [ ] 数字键 1–6、Esc、点外部、切换选中均正确关闭
- [ ] 缩放/滚动时间线圆盘跟随不漂移；锁定轨/只读工程按定稿行为
- [ ] **回归**：Ctrl+拖空白仍触发 SFX 框选；引用框选、Shift 加选、片段拖动、右键菜单全部原行为
**F2 框选截图**
- [ ] Ctrl+拖拽出框、松手出图；<12px 误触不触发；Esc 取消
- [ ] 截图与预览画面一致（视频+字幕+特效叠加场景）
- [ ] pill 带缩略图进输入框；图片落 `.film/attachments/`；发送后 Agent 能描述画面（≥3 例）
- [ ] 截图失败显式报错；只读工程不落工程附件
- [ ] **回归**：既有时间线引用框选、@ 菜单引用、粘贴图片附件全部原行为
**F3 曲线**
- [ ] 点变速/音量出线，同时仅一条；再点/Esc 收起数据不变
- [ ] 单击插点不跳变；拖拽改值改 at（帧吸附/Alt/Shift）；双击删点；端点保护；右键缓动
- [ ] 一次拖动一个 undo 步；拖动 60fps；改曲线后预览即时生效（缓存签名含新字段）
- [ ] speedCurve 拖点→片段长度按积分变化，后续片段按既有 magnet/ripple 规则；timeRemap 片段变速置灰
- [ ] volumeCurve 取代常量增益、与 fade 相乘；删曲线回落常量线
- [ ] **导出比对**：同工程导出视频，音量包络/变速节奏与预览一致（R4 用 ffmpeg 抽帧+音量统计客观比对，不只靠耳朵）
- [ ] 老工程（无新字段）打开/播放/导出零变化
**F4 AHK**
- [ ] §2.F4 五条全过；打包版进程名复核
**F5 数字输入框（防误触）**
- [ ] 检查器、效果参数、文字/字幕、图表、模板、轨道、混音台：指针悬停（未聚焦）滚动页面，数值一律不变、页面正常滚动
- [ ] 点击聚焦后滚轮 ±1、Shift 加快步进；失焦后再滚恢复不响应；↑↓ 同样只在聚焦态生效
- [ ] 未按 Alt 左右拖动数字不改值（可正常选词）；按住 Alt 拖动可调值，Shift+Alt 为 ×10 粗调
- [ ] 每类数值框都有可点的 `+ / −` 步进，点一次一个 step，不需失焦
- [ ] **回归**：既有参数在滚动浏览后无一被改动；旧工程数值不变；滑杆/颜色/下拉/时间码字段行为不受影响

### 6.2 回归与自动化（原始输出贴进验收单，不许只写「通过」）
```powershell
cd D:\HHAIStudio
pnpm typecheck                      # 全 workspace
pnpm test                           # 全 workspace（-r --workspace-concurrency=1）
pnpm --filter @openfilm/desktop test
pnpm --filter @openfilm/desktop typecheck   # tsc -p chat && tsc -p shell
.\qa\run-all.ps1                    # 既有验收套件
.\qa\run-3-rounds.ps1               # 三轮真机（沿用既有惯例）
```
新增单测最低要求：volumeCurve 校验/求值/取代关系（R1）；手势仲裁分流表（R2）；截图矩形→像素换算（R3）。

### 6.3 版本一致性审计（打包前硬门禁，逐项核对并留表）
| 检查项 | 位置 | 要求 |
| --- | --- | --- |
| openfilm 版本 | `packages/openfilm/package.json` | 经 changeset 统一 bump（本次功能为 minor），与 desktop 一致 |
| desktop 版本 | `apps/desktop/package.json` | 同上 |
| changeset 消费 | `.changeset/` | 无残留未消费 changeset；CHANGELOG 已生成 |
| 产品元数据 | `packages/openfilm/product.json` | 名称/链接与本版一致；prepack/postpack 切换正确（check:pack 会查） |
| exe 资源版本 | 产物 `HHAIStudio.exe` | resedit 写入的 FileVersion/ProductVersion == package 版本（R5 用 `(Get-Item exe).VersionInfo` 核对） |
| 安装包文件名 | `.release/<arch>/out` | `HHAIStudio-v<version>-setup.exe` 的 version == 上述全部 |
| 应用内显示 | 关于/设置页 | 显示版本 == 上述全部 |
| 依赖锁 | `pnpm-lock.yaml` | 与 manifest 一致（`pnpm install --frozen-lockfile` 干跑通过）；本任务零新增依赖 |
| 词表 | `zh-CN.ts` | 新增键全部有中文值；`HHAI_LOCALE_ONLY=1` 构建后无键名裸露 |

### 6.4 缺陷分级与放行
- **P0**（崩溃/数据损坏/导出与预览不一致/许可证污染/版本不一致）：阻断打包，必须修复并复验。
- **P1**（功能验收清单任一条不过/回归破坏）：阻断打包。
- **P2**（文案/视觉瑕疵）：记录进验收单「已知问题」，R4 可酌情放行。
- 放行条件：P0=P1=0，§6.1–6.3 全绿，来源审计通过，验收单签字。

---

## 7. 打包（R5；仅在 R4 签字后执行）

### 7.1 版本流转
```powershell
cd D:\HHAIStudio
pnpm changeset            # 选 openfilm + @openfilm/desktop，minor，摘要写四功能
pnpm changeset version    # 统一 bump + CHANGELOG
pnpm install --frozen-lockfile   # 锁文件同步校验
```
禁止手改任何单处 version；禁止把用户既有的未发布 changeset 一并消费（先 `git status .changeset` 核对，只消费本次新增）。

### 7.2 构建与审计
```powershell
pnpm build                       # openfilm build:ui + desktop build:shell
pnpm check:pack                  # 发布包审计：禁带测试/夹具/workspace: 范围，product.json 正确
pnpm --filter @openfilm/desktop release --platform=win --arch=x64 --unsigned
```
- 本机无代码签名证书 → `--unsigned` 为预期（SmartScreen 首次提示属正常，写进交付说明）。
- 默认中文单语（`HHAI_LOCALE_ONLY=1`）；**不得**加 `--all-languages`、`--official`、`--feed`（后者已移除，传入即报错）。
- 产物：`.release/x64/out/HHAIStudio-v<version>-setup.exe`（NSIS，per-user 免管理员）；runtime 自动内置 ffmpeg/ffprobe + Playwright 浏览器，首启不应再下载。
- 构建机注意：release 脚本注释以 Mac 为主，Windows 上跑若遇 resedit/路径问题，R5 记录并修复脚本（属打包链路缺陷，回派 R4 定级），**不得**绕过版本写入步骤。

### 7.3 安装包真机冒烟（T-14，R5+R4）
1. 干净目录安装（per-user，不请求管理员）；
2. 首启：runtime 就绪、无网络下载、中文界面、版本号正确；
3. 四功能在**安装版**上复验（不是 dev 模式）：圆盘六项、框选发 Agent、双曲线编辑+导出比对、AHK 脚本对 `HHAIStudio.exe` 生效；
4. 打开一个**旧版本工程**：播放/导出零变化（向后兼容）；
5. 卸载：无残留服务/注册表 Run/开机自启；
6. 冒烟记录 + 产物哈希（SHA256）归档 `deliverables/`。

### 7.4 交付物
- 安装包 + SHA256；
- `qa/真机验收单-<日期>.md`（含 §6 全部勾选、原始测试输出、版本审计表、缺陷闭环记录、放行签字）；
- 《改动清单》：逐文件列出改动与行为变化；新增文件原创声明（来源审计结果）；
- 《已知限制》：如截图方案选型的边界、AHK 为可选附件等；
- 回滚说明：按提交粒度 revert 的路径清单。

---

## 8. 汇报格式（每个 Agent 完成任务包时按此回报，R4 汇总）

```
任务包：T-xx
状态：完成 / 阻塞（阻塞原因+需要谁）
改动文件：<列表>
验收证据：<截图/录屏路径 + 测试原始输出>
交接产出：<下游需要的契约内容>
遗留问题：<P2 级记录，P0/P1 必须为 0>
```
