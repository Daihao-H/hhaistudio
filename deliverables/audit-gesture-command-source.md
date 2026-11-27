# 时间线手势与命令源审计（T-01）

- 角色：R2 时间线 Agent（只读审计，**未改任何源码/测试**）
- 仓库：`D:/HHAiStudio`，基线提交 `44b96c56`（工作树干净）
- 审计对象：`packages/openfilm/studio/ui/src/components/Timeline.tsx`（**5853 行 / 302,782 字节**，任务书写的 284 KB 为旧数值）、`components/TimeRemapOverlay.tsx`、`components/useBlockDrag.ts`、`components/FilmStageSelect.tsx`、`components/ContextMenu.tsx`、`lib/clip-volume.ts`、`lib/clip-speed.ts`、`lib/clip-fade.ts`、`lib/keymap.ts`、`lib/swap-intent.ts`、`components/ProjectView.tsx`、`components/use-editor-tools.tsx`
- 红线：未打开、未引用 `D:/参考/OpenTakeStandard`；全部结论来自 HHAIStudio 自身代码
- 配套任务：T-04（圆盘）、T-05（手势仲裁落地）、T-06（曲线交互层）

---

## 0. 结论摘要（12 条）

1. **任务书行号已漂移 122 行，必须先按本文件 §1 的映射表纠正，否则 T-04/T-05 会改错行。** 书中 `:1618` 在当前基线指向 `React.useLayoutEffect` 里的 `if (!el) return;`（`Timeline.tsx:1618`），**不是** ctrl/meta 指针分支；真正的「mod + 点片段」分支在 `:3759`。
2. `:1618` 按 +122 的位移换算到当前是 **`:1740`（滚轮缩放 `if (e.ctrlKey || e.metaKey)`）**；它与 `:1993/:1994 → :2115/:2116`（SFX 框选 / 加选）在同一段位移带内，可确认为同一版本文档。
3. 全文件 `ctrlKey|metaKey|shiftKey|altKey` 直接命中 **26 行**，另有 3 处通过 `referKeyHeld` / `REFER_KEY` 间接引用；外部相关文件另 8 条（E 系列，涉及 TimeRemapOverlay / useBlockDrag / swap-intent / keymap / FilmStageSelect 与三个 clip-* 纯函数库）。共登记 **33 条分支（T-01…T-25 / E-01…E-08）**，逐条给出「现行为 / 新分流 / 回归用例」。
4. **圆盘的唯一插入点是 `:3759`**，其它 23 处不需要改：手柄类（裁剪/变速/淡变/音量/曲线点）在各自的 `onPointerDown` 里已 `e.stopPropagation()`（`:4078`、`:4087`、`:4098`、`:4122` → `startFade:3396`、`startVolume:3448`；`TimeRemapOverlay.start:83`），因此片段本体的 `onPointerDown` **天然只接住"本体"按压**。这是"命中域优先"成立的代码证据。
5. **`:3759` 的现行为是「mod + 点片段 = 加/减选（toggle）并 return，绝不启动拖动」**。改成圆盘后必须处理两件事：(a) toggle 能力不能凭空消失；(b) 这个 `return` 是阻止 `drag.start`（`:3786`）的唯一闸门，改错会让 mod+点击启动一个 0 px 拖动，触发 `collapseIfClick`（`:3783`）把选区打散。
6. 建议**两阶段**：按下记 `pending-disc`，**release 时若位移 < 5 px（`DRAG_THRESHOLD_PX`）才开盘**；超过阈值即让位给拖动（复制/换位）。这样"点击不需要拖动"成立，而所有既有拖动路径一字不改。任务书「按下即触发」若按字面实现，会让 mod+拖片段（`dragCopy='ctrl'` 用户）与 ctrl+alt 换位全部失效——**这是需要 R4 签字的口径分歧**（§6 D-1）。
7. **toggle 的逃生门**：`mod+⇧+点片段` 当前就被 `:3759` 吃掉（`:3764` 的 ⇧ 分支在它后面，取不到），改成「`mod+⇧` 保持旧 toggle」零成本保留多选肌肉记忆（§6 D-2）。
8. **`Ctrl+拖空白 → SFX 框选` 路径 0 行改动**：`startMarquee`（`:2107`，判定在 `:2115/:2116`）位于内容容器 `:5132`，而片段 div 在 `:3745` 就 `stopPropagation`，两个命中域本就不相交。另注意 `Ctrl+单击空白` 已被 R6 用于开 SFX 检索浮层（`:2179-2187`），所以圆盘**只能**在片段本体上生效，绝不能扩到空白。
9. **右键菜单命令清单共 40 项**（§4.1），其中**只有 6 项**可由圆盘直接复用（变速/淡入/淡出/画面设置/创建副本/删除）。「音量」扇区在菜单里**没有对应项**（菜单只有 `mute` 开关），必须新写受控面板——`ContextMenuEntry`（`ContextMenu.tsx:27-52`）只有 `onSelect`，没有 value/onChange，**结构上装不下滑杆**（§4.3）。
10. **`fxBadge` / 徽标体系已彻底清除**：全仓仅剩 `lib/effects/catalog.test.ts:431` 一条断言（`doesNotMatch(timeline, /fxBadge/)`），是**守卫测试**而非残留引用；`menuEntries` 这个 prop 也已不存在，现在是三个注入口 `blockMenuExtra:705` / `trackMenuExtra:707` / `rulerMenu:870`。
11. **`menuItems` 是一个 336 行的巨型 builder（`:4451-4786`）**，把宿主扩展、转场、重链接、字幕白名单全缠在一起。建议**不要整体搬迁**：新建纯模块命令表，只包圆盘需要的 6 条能力（内部直接调 `onDuplicate` / `magnetRemove` / `setSpeedFor` / `onEditBlocks` / `onEditOps`），菜单项 `onSelect` 指向同一函数；A1「同一命令表」用**共享处理函数**兑现，而不是重写菜单（§4.4）。
12. 最大风险不是圆盘本身，而是 **`:3759` 这个"全 app 唯一的 mod+点片段闸门"**：它同时承载 toggle 选择、alt 单点、split 模式守卫、以及"不许启动拖动"四件事；302 KB 文件无组件级单测（`components/*.test.*` 只有 5 个、均与 Timeline 无关），回归全靠手测（§5-R4、§7）。

---

## 1. 任务书行号 → 当前行号 映射（先看这张表）

| 任务书 | 书中描述 | 当前实际 | 依据 |
|---|---|---|---|
| `:220` | `referKeyHeld = MAC ? metaKey : ctrlKey` | **`:222`** | `Timeline.tsx:220-222`（`:220` 是 `MAC`） |
| `:616` | 宿主扩展 `menuEntries` prop | **不存在**；现为 `blockMenuExtra:705` / `trackMenuExtra:707` / `rulerMenu:870` | 全仓 grep `menuEntries` 零命中 |
| `:653` | Duplicate 命令 | **`:742`**（prop `onDuplicate`）+ **`:4739-4745`**（菜单项 `duplicate`） | 见 §4.1 |
| `:1618` | ctrl/meta 指针分支 | **`:1740`**（滚轮缩放）＋ **`:3759`**（片段 mod+点击） | §0-2 |
| `:1993` | `sfxMode = …` | **`:2115`** | 同段位移 +122 |
| `:1994` | 加选 `shiftKey \|\| metaKey` | **`:2116`** | 同上 |
| `:2347` / `:2375` | Delete / Ripple Delete | **`:4758-4783`**（菜单 `remove` / `ripple`）+ **`:2498`**（`magnetRemove`）+ **`:2472`**（`rippleRemove`） | 书中行号对应的是更早版本的菜单构建段 |
| `:2733` | 菜单 state | **`:2855`** | `const [menu, setMenu]` |
| `:3083` | Speed 手柄模式 | **`:3205-3211`**（`speedOn`）+ **`:4803`**（`data-speed-mode`） | 见 §2 T-25 |
| `:3172` | `data-time-remap-overlay` | **`:3286/:3294`**（Timeline 里的排除判定）+ `TimeRemapOverlay.tsx:150`（属性本体） | 见 §2 E-01 |

> 结论：任务书是按 `8ea92efe` 前后的快照写的，`:1618` 与 `:1993` 之间插入了 122 行（time remap 覆盖层与 speed 手柄）。**T-04/T-05 开工前必须用本表对齐**，并把这张表抄进验收单，避免 R4 按旧行号复核误判。

---

## 2. 修饰键分支全表（33 条）

字段说明：**现行为**只写代码可证的事实；**新分流**写圆盘引入后的归属；**回归用例**是手工复现（时间线区、Windows/Ctrl 口径，Mac 换成 ⌘）。

### 2.1 时间线本体（Timeline.tsx）

| # | 位置（函数:行） | 触发条件 | 现行为 | 新分流方案 | 回归用例 |
|---|---|---|---|---|---|
| T-01 | `referKeyHeld` 定义 `:222`（含 `MAC:220` `REFER_KEY:221`） | — | `MAC ? metaKey : ctrlKey`：全 app 统一的「引用键」口径 | **不改**。圆盘的 mod 判定必须复用同一口径（`lib/gesture-intent.ts` 接收 `mac: boolean`，不自己写 `navigator.platform`） | 单测：`mac=true` 时只认 meta；`mac=false` 时只认 ctrl |
| T-02 | `hoverRuler:2242` | 指针在标尺上移动 + 按住引用键 | 在指针处画出「点击即引用」的时刻十字线 | **不改**（标尺命中域，圆盘不涉及） | Ctrl 悬停标尺 → 出现十字线与时刻；松开 → 消失 |
| T-03 | `:2248` `keydown/keyup` 监听 | 指针停在标尺上时按下/松开引用键 | 立刻显示/隐藏该时刻（无需移动） | **不改** | 指针停标尺不动，按 Ctrl → 立即出线；松开 → 立即消失 |
| T-04 | 标尺 `onPointerDown` `:5061` | 引用键 + 左键按在标尺 | `startRefer`：拖 = 引用区间，点 = 引用时刻（`onReferRuler`） | **不改**。注意这是「既有引用框选」的一半，与圆盘同用 Ctrl，但命中域不同 | Ctrl+点标尺 → 聊天输入框出现时刻 pill；Ctrl+拖 → 区间 pill |
| T-05 | 标尺 `onPointerDown` `:5060` | ⇧ + 左键按在标尺 | `startRange`：拖出标记区间（I/O），不拖则不改 | **不改**。优先级：⇧ 判定在引用键之前，保持原序 | ⇧+拖标尺 → 区间高亮；⇧+点标尺 → 区间不变 |
| T-06 | `onWheel:1740` | Ctrl/⌘ + 滚轮（或触控板捏合） | `preventDefault()` + 指数缩放，按指针锚点 | **不改**。圆盘不监听 wheel，也不 `stopPropagation` 滚轮（`:1755` 是 native 非 passive 监听，React 层拦不住它，别去动） | Ctrl+滚轮 → 时间线缩放且页面不缩放；圆盘打开时同样缩放（盘跟随重算位置） |
| T-07 | `onWheel:1747,1750` | ⇧ + 滚轮（`deltaX` 为空时取 `deltaY`） | 横向滚动时间线并 `preventDefault` | **不改** | ⇧+滚轮 → 时间线横滚，页面不动 |
| T-08 | `startMarquee:2115` `sfxMode` | 左键按在**空白**轨区 + Ctrl（且 `!shift && !meta` 且宿主提供 `onSfxMarquee`） | 拖 ≥5 px 松手 → `onSfxMarquee({startMs,endMs,dMs,hitIds…})`，宿主开音效匹配浮层 | **一字不改**（要求）。文档层面把 `:2107-2212` 标为"冻结区"，T-04/T-05 的 diff 不得触碰 | Ctrl+拖空白 → 出音效匹配浮层；松手位置与框选范围一致 |
| T-09 | `startMarquee:2116` `additive` | ⇧ 或 ⌘ + 拖空白 | 命中片段并入原选区（不替换） | **不改**。注意：⌘/Ctrl+拖空白走的是 `sfxMode`（T-08 优先），`additive` 实际只在 ⇧ 与「Non-Mac 的 ⌘」下生效 | ⇧+拖空白框住 2 个片段 → 原选区 +2 |
| T-10 | `startMarquee:2179-2187`（Ctrl+单击空白，无拖动） | Ctrl + 点空白（`sfxMode` 且 `!dragged`） | 以 dMs=0 调 `onSfxMarquee`，开同一浮层做自由检索 | **不改**。这条是硬约束：空白处 Ctrl 已被占用，**圆盘禁止在空白生效** | Ctrl+单击空白 → 直接弹音效浮层（无框） |
| T-11 | 全局 `onKey:2512` | Esc（且 `!meta && !ctrl && !alt`）且有选择/间隙/转场/区间 | 清空选择、间隙、转场、区间 | **新增前置**：圆盘打开时 Esc 只关盘。实现用既有写法：盘自己的 window `keydown`（capture）里 `preventDefault()` + `stopImmediatePropagation()`，参考 `speedOn` 的 `:3315-3323` | 开盘点 Esc → 只关盘，选择仍在；再按 Esc → 清选择 |
| T-12 | `onKey:2522` | ⌘/Ctrl+⇧+D，且有选中且有声音 | 给每个选中片段两端加默认淡变（`defaultFadeEdits`），一个 undo 步 | **不改**。圆盘的「淡入淡出」扇区复用同一 `defaultFadeEdits`/`fadeEdits` 口径，但走滑杆不是快捷键 | 选 1 个有声片段 → Ctrl+⇧+D → 两端出现默认淡变 |
| T-13 | `dropModeAt:2675` + `assetLanding:2690,2692` | ⌥ + 从素材库拖入 | `alt` → `'overwrite'`；否则主轨磁吸 → `'insert'` | **不改**（HTML5 DnD 域，与指针手势正交） | ⌥+拖素材到轨道 → 出现覆盖模式预览，松手覆盖 |
| T-14 | `onAssetDragOver:2747,2750` / `onAssetDrop:2776,2780,2796` | 拖拽中 ⇧（替换目标）/ ⌥（覆盖） | ⇧ → `replaceTargetAt` 高亮可替换片段；⌥ → 覆盖落点 | **不改** | 拖素材到已有片段上按 ⇧ → 片段高亮为替换目标 |
| T-15 | `onKeyDown:2943` | 标尺/时间线获焦后 ⇧+←/→ | 步进 10 帧（`JUMP_FRAMES`），否则 1 帧 | **不改**；但圆盘打开时方向键归盘（盘需 `preventDefault` + `stopPropagation`，且必须在 `:2940` 的 React handler 之前） | ⇧+→ → 播放头前进 10 帧 |
| T-16 | `onKeyDown:2953` | ←/→/Home/End 且按住 ⌥/⌘/Ctrl | 直接 return（不移动播放头） | **不改** | Ctrl+→ → 播放头不动 |
| T-17 | `pickForTrim:3203` | ⌥ + 按裁剪/变速手柄 | 只选中该片段（不带联动），再拖 | **不改**（手柄域） | ⌥+拖片段右边缘 → 只改这个片段，联动片段不动 |
| T-18 | time remap Esc `:3287` | 曲线模式中按 Esc（且未按 ⌥/⌘/Ctrl） | 退出曲线模式 | **不改**；圆盘 Esc（T-11）必须排在它之后或被它 `stopImmediatePropagation` 挡住——建议圆盘的监听**晚注册**（`remapOn` 时先注册） | 曲线模式按 Esc → 退出曲线、选择仍在 |
| T-19 | `startFade:3402` | ⌥ + 拖淡变手柄 | 只作用于该片段；不按 ⌥ 时作用于「联动 + 选中」集合 | **不改**。圆盘「淡入淡出」面板固定走"不按 ⌥"的组语义（`:3403-3405`） | 选 2 个片段按 Alt 拖淡变 → 只有被拖的那个变 |
| T-20 | `startVolume:3457` | ⌥ + 拖音量线 | 只改该片段；否则整组同 dB（`:3463-3482`） | **不改**。圆盘「音量」面板固定走组语义（`volumeGroupEdits`），与 `:3480-3482` 一致 | 选 2 个有声片段拖其中一条音量线 → 两条同 dB 变化，一个 undo 步 |
| T-21 | 片段 `onPointerDown:3757` | ⌥ + 点片段 | `own = withLinked([id], altKey)` → 只此片段（不带联动片段） | **语义保留**：`mod+⌥+点片段` 开圆盘，且盘的 `blocks` = 仅此片段（不是联动集合） | ⌥+点视频片段 → 只选中它，其联动音频不选 |
| T-22 | 片段 `onPointerDown:3759` ★ | ⌘/Ctrl + 左键点**片段本体**（`mode !== 'split'`） | `preventDefault()`，`setSelected(toggle)`，**return（永不启动拖动）** | **改为圆盘**（两阶段，见 §3.5）：press 记 `pending`，upside：位移 <5 px → 开圆盘；≥5 px → 取消 pending，把控制权交回拖动。`mod+⇧` 保留旧 toggle（`:3759` 增加 `&& !e.shiftKey`） | ① Ctrl+点片段 → 出盘、选中该片段；② Ctrl+点已选片段 → 仍出盘（不取消选中）；③ Ctrl+拖片段 ≥5 px → 正常拖动（若 `dragCopy='ctrl'` 则复制），**不出盘** |
| T-23 | 片段 `onPointerDown:3764` | ⇧ + 点片段（且不在选区） | 加入选区，并立即 `drag.start('move')` → ⇧拖动 = 复制 | **必须保持可达**：`:3759` 改完后要加 `!e.shiftKey`，否则 `mod+⇧` 永远进不来（这正是 T-22 的逃生门设计） | ⇧+拖片段 → 复制一份并跟随指针；⇧+点片段 → 加入选区 |
| T-24 | 片段 `onPointerDown:3776` | split 模式下 ⇧ + 点片段 | 切**所有轨**在该时间点的片段 | **不改**。`:3759`/`:3764` 都有 `mode !== 'split'` 守卫，**圆盘分支必须补同一守卫**，否则 split 模式下 mod+点会弹盘 | 切到剪切模式 + ⇧+点片段 → 所有轨在该点被切开，无盘 |
| T-25 | `speedOn:3205-3211` + `data-speed-mode:4803` + Esc `:3311-3338` | 右键菜单「变速」开启 | 选中片段的边缘变速度手柄；Esc/点别处/Speed 再点/换选中 关闭 | **圆盘「变速」扇区 = 同一 `setSpeedFor` 开关**（`onSelect: () => setSpeedFor(speedOn ? null : selectedKey)`，`:4564`），并在 T-06 里同时展开 speedCurve 覆盖层 | 圆盘点「变速」→ 边缘出手柄 + 曲线层；再点 → 收起；Esc → 收起 |

### 2.2 曲线覆盖层（TimeRemapOverlay.tsx — 既有先例，T-06 要照抄）

| # | 位置 | 触发条件 | 现行为 | 新分流方案 | 回归用例 |
|---|---|---|---|---|---|
| E-01 | `onPointerDown:169-186`，mod 判定 `:174` | ⌘/Ctrl + 点覆盖层空白（`shown.enable`） | `addTimeRemapPoint` → `onPreview` + `onCommit` + 选中新点（**一次 undo 步**） | **一字不改**。圆盘不得抢：见 §3.6「命中域优先」，`[data-time-remap-overlay]` 内的按下一律归曲线 | 开曲线模式 + Ctrl+点曲线空白 → 新增关键点并立即写入（一次撤销即回） |
| E-02 | `keyHandler:112-131`（window capture） | ⌘/Ctrl + C/V（覆盖层是目标且未拖动） | 复制/粘贴选中点（走 `lib/time-remap-clipboard`），`stopImmediatePropagation` | **不改**。约束：圆盘**不监听字母键**，只监听 1–6/Esc（否则与 E-02、`keyAction` 的 `copy/paste` 打架） | 曲线模式选中一个点 → Ctrl+C → Ctrl+V → 多一个点 |

### 2.3 拖动引擎与命令归一化（外部文件）

| # | 位置 | 触发条件 | 现行为 | 新分流方案 | 回归用例 |
|---|---|---|---|---|---|
| E-03 | `useBlockDrag.ts:355-357`（初值）、`:719-736`（拖动中键按下/松开）、`:762`（松手时快照） | 拖动片段期间按/放 ⌥ ⇧ ⌃ ⌘ | `altNow`=去吸附（仅 move）/`shiftNow`=重叠允许/`ctrlNow`/`metaNow`=复制键 | **不改**。但 T-22 的 press 分支**必须**在位移 ≥5 px 时把事件原样交回（不清 `preventDefault` 之外的任何状态），否则 E-03 的"拖动中按住 Ctrl 复制"会失灵 | 拖动片段中按 Ctrl → 指针变 copy 且落下为副本（需设置 `dragCopy='ctrl'`） |
| E-04 | `useBlockDrag.ts:598` | move 且 `p.dragCopy` 命中当前修饰键 | `copies = …`（默认 `dragCopy='alt'`，`lib/timeline-prefs.ts:26`） | **不改**；但风险见 §5-R2：若用户把 `dragCopy` 设为 `'ctrl'`，则 Ctrl 同时是「开盘」与「复制」，只能靠两阶段（§3.5）区分 | 设置里把拖拽复制改成 Ctrl → Ctrl+拖 = 副本，Ctrl+点 = 盘 |
| E-05 | `useBlockDrag.ts:496,503` + `lib/swap-intent.ts:12-14` | **拖动中**同时按 ⌃+⌥ 且悬停在片段上 | `swapGestureIntent` → `'single'`（换位）/`'blocked-multi'`（多选禁止） | **不改**。注意：它不是按下时的组合键（`:3759` 会在按下时吃掉 ctrl/meta），只在拖动中生效——所以不构成与圆盘的按下冲突，但**文档要写明**，避免后来人误以为可以复用 ⌃⌥ 做圆盘修饰 | 拖动片段时按 Ctrl+Alt 悬停另一片段 → 出现换位高亮（单片段） |
| E-06 | `lib/keymap.ts:322-331` `comboOf` | 任意按键 | `!mac && e.metaKey → null`（Win 键在 Windows 上不是快捷键）；`mac ? metaKey : ctrlKey` = `mod` | **不改**。F4 的 AHK 把 Win 翻译成 Ctrl，天然落进 `mod`，零改动生效——这是 F4 方案成立的关键前提，写进验收单 | Windows 上按 Win+D 等 → 应用无反应；AHK 开启后 Win+点片段 → 出盘 |
| E-07 | `FilmStageSelect.tsx:105,110` + `:2997` + `:3315` | 画面上 ⌘/Ctrl + 按（`regionKeyHeld`） | 立即进入「画面框选（给聊天）」区域选择，且 `onPause` 暂停播放 | **不改（R3 域）**。与 F2「Ctrl+拖预览截图」是**同一修饰键、同一命中域**，R3 必须先定优先级（§5-R1）。仲裁函数以 `domain: 'stage'` 参数支持它 | 画面上 Ctrl+拖 → 出现区域框并暂停；松手出引用 pill |
| E-08 | `lib/clip-volume.ts`（92 行）/`lib/clip-speed.ts`（234 行）/`lib/clip-fade.ts`（89 行） | — | **三者均无任何修饰键判定**（`clip-speed.ts:223` 的 `shift` 参数是 `sliderKeyPosition` 的步进粒度，供 inspector 滑杆用，与时间线手势无关） | **显式声明与本次圆盘无关**。圆盘的音量/变速/淡变面板在 Timeline 侧调用它们的纯函数（`volumeEdit`/`volumeGroupEdits`/`canChangeSpeed`/`fadeEdits`），面板自身的修饰键规则（如曲线吸附）落在 T-06 | `pnpm --filter openfilm test` 中 `lib/clip-volume.test.ts`、`lib/clip-fade.test.ts`、`lib/clip-speed.test.ts` 保持全绿 |

> 覆盖度自查：`grep -n "ctrlKey|metaKey|shiftKey|altKey"` 在 `Timeline.tsx` 命中 26 行 → 分别落在 T-01/02(间接)/03(间接)/04(间接)/05/06/07/08/09/10/11/12/13/14/15/16/17/18/19/20/21/22/23/24/25；无遗漏项。

---

## 3. 手势仲裁函数设计（T-05 唯一入口）

### 3.1 放置位置与签名

新文件 `packages/openfilm/studio/ui/src/lib/gesture-intent.ts`（纯函数、零 DOM、可单测），配套 `lib/gesture-intent.test.ts`。

```ts
/** 命中的是什么（按下位置的事实，不是意图）。 */
export type GestureHit =
  | 'clip-body'      // 片段本体（排除下面所有手柄/覆盖层）
  | 'clip-trim'      // data-trim="start|end"
  | 'clip-speed'     // data-speed-handle="start|end"
  | 'clip-fade'      // data-fade-handle="in|out"
  | 'clip-volume'    // data-volume-line
  | 'curve-point'    // data-remap-point / data-remap-handle（新曲线同族）
  | 'curve-body'     // [data-time-remap-overlay] 或未来的 [data-clip-curve-overlay] 空白
  | 'playhead'       // ±4 px（PLAYHEAD_GRAB_PX）
  | 'ruler'
  | 'lane-empty'     // 轨道空白
  | 'head'           // 轨道头
  | 'outside';       // 盘的自身面板 / 弹层 / 其它

export interface GestureMods { mod: boolean; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean }

export interface GestureInput {
  domain: 'timeline' | 'stage';   // 时间线区 / 预览画面区（R3 用同一函数）
  hit: GestureHit;
  mods: GestureMods;
  button: 0 | 1 | 2;
  mode: 'select' | 'split';
  /** 片段可编辑且轨未锁；false 时 mod+点片段保留旧 toggle */
  clipEditable: boolean;
  /** 宿主是否提供 SFX/引用框选（onSfxMarquee） */
  sfxMarquee: boolean;
  /** 已经发生位移（第二阶段才为 true） */
  moved: boolean;
  /** 该片段此刻是否已在选区内（toggle 需要） */
  inSelection: boolean;
}

export type GestureIntent =
  | 'disc'            // 开圆盘（按下记录，松手无位移时执行）
  | 'select-toggle'   // 旧行为：加/减选（mod+⇧、锁定轨、不可编辑、split 模式）
  | 'select-add'      // ⇧ 点片段
  | 'drag-copy-move'  // mod + 位移 ≥ 阈值：交给 useBlockDrag（可能是复制/换位）
  | 'trim' | 'speed-trim' | 'fade' | 'volume'
  | 'curve-drag' | 'curve-insert'
  | 'sfx-marquee'     // 既有框选（一字不改的那条）
  | 'range' | 'refer-range' | 'scrub' | 'playhead-grab' | 'pan'
  | 'none';

/** 第一阶段：按下即决（可返回需要二阶段确认的 'disc' / 'sfx-marquee' / 'drag-*'）。 */
export function gestureOnPress(input: GestureInput): GestureIntent;

/** 第二阶段：位移跨过阈值 / 松手时对第一阶段的判定做最终改写。 */
export function gestureOnMove(intent: GestureIntent, moved: boolean, mods: GestureMods): GestureIntent;

/** 圆盘是否应在松手时打开（`moved` false 且意图未被改写）。 */
export function discOpens(intent: GestureIntent, moved: boolean): boolean;
```

### 3.2 判定顺序（与任务书优先级一致，同级用命中域细分）

```
1. hit === 'outside'                        → 'none'（盘的点击在外面由 ContextMenu/盘自己关）
2. hit ∈ {curve-point, curve-body}           → 'curve-drag' / 'curve-insert'      ← 见 §3.6
3. hit === 'ruler'  → mods.mod ? 'refer-range' : mods.shift ? 'range' : 'scrub'
4. hit === 'playhead'                        → 'playhead-grab'
5. hit ∈ {clip-trim, clip-speed, clip-fade, clip-volume} → 对应手柄意图
6. hit === 'clip-body':
     6.1 mode === 'split'                   → 'none'（交给 split 分支，:3776）
     6.2 !clipEditable                      → 'select-toggle'（锁定轨/只读：不弹盘）
     6.3 mods.mod && mods.shift              → 'select-toggle'   ← D-2 逃生门
     6.4 mods.mod                           → 'disc'（pending，松手无位移才开）
     6.5 mods.shift                          → 'select-add'（+ 可拖）
     6.6 其它                                → 'drag-move' / 'select'
7. hit === 'lane-empty':
     7.1 mods.mod && sfxMarquee && !mods.shift && !mods.meta → 'sfx-marquee'  ← 一字不改
     7.2 mods.shift || mods.meta             → 'sfx-marquee' 的加选分支（沿用 :2116）
     7.3 其它                                → 'select'/'scrub'
8. hit === 'head'                            → 'none'
```

> 与任务书优先级的关系：`圆盘 > 曲线控制点 > SFX/引用框选 > 片段拖动 > 普通选择` —— 前两项在**同一个片段**上并存，故用"命中域"先切分（§3.6），框选/拖动/选择本身互斥，顺序天然满足。**这是需要 R4 签字的口径**（§6 D-3）。

### 3.3 接入点（精确到行，全部在 `:3745` 的 `onPointerDown` 内）

```ts
onPointerDown={(e) => {
  e.stopPropagation();                                  // :3748  不动
  if (e.button !== 0) return;                            // :3750  不动
  if (remapping) { e.preventDefault(); return; }         // :3751  不动（曲线模式独占）
  if (track.docIndex != null) setTargetLane(track.lane);  // :3753  不动
  const current = selectedRef.current;                    // :3754  不动
  const inGroup = current.includes(block.id);             // :3755  不动
  const own = withLinked([block.id], e.altKey);            // :3757  不动（T-21 保留 alt 语义）

  // ▼▼ T-05 唯一改动块：替换 :3759-3763 ▼▼
  const intent = gestureOnPress({
    domain: 'timeline', hit: 'clip-body', button: 0, mode,
    mods: { mod: MAC ? e.metaKey : e.ctrlKey, shift: e.shiftKey, alt: e.altKey,
            ctrl: e.ctrlKey, meta: e.metaKey },
    clipEditable: !track.locked && Boolean(onEditOps || onEditBlocks),
    sfxMarquee: Boolean(onSfxMarquee), moved: false, inSelection: inGroup,
  });
  if (intent === 'select-toggle') {                       // 旧 :3759 原样搬进来
    e.preventDefault();
    setSelected(inGroup ? current.filter((id) => !own.includes(id)) : [...new Set([...current, ...own])]);
    return;
  }
  if (intent === 'disc') {
    e.preventDefault();
    if (!inGroup) setSelected(own);                       // 对齐右键菜单 :2883-2885 的"先选后开"
    beginDisc(block, e);                                  // 新方法：记 pending（坐标 + blockId + 指针 id）
    return;                                               // ★ 仍然 return：绝不落进 drag.start
  }
  // ▲▲ 改动结束（净增约 18 行）▲▲

  if (e.shiftKey && !inGroup && mode !== 'split') { … }   // :3764  不动（T-23）
  if (mode === 'split') { … }                            // :3771  不动（T-24）
  if (!inGroup) setSelected(own);                        // :3781  不动
  if (inGroup) collapseIfClick(e, block.id);             // :3783  不动
  if (able.move) drag.start(e, block, 'move', inGroup ? current : own);  // :3786 不动
}}
```

- **`pending` 的落地**：`beginDisc` 在 `window` 上挂一次 `pointermove`/`pointerup`（写法照抄 `startMarquee:2142-2211` 的 window 监听 + `DRAG_THRESHOLD_PX` 模式）。
  - `pointerup` 且 `!moved` → `setDisc({ blockId, x: e.clientX, y: e.clientY })`；
  - 位移 ≥ `DRAG_THRESHOLD_PX`（`:2143` 用的是同名常量）→ 摘掉监听、清 pending、**重新调用 `drag.start(e, block, 'move', …)`**？**不要**：更安全的做法是不重入——直接在 press 时就同时调用 `drag.start`，让拖动引擎自己等阈值（`useBlockDrag.ts:714` `dragLifted` 已有阈值），圆盘只在自己的 `pointermove` 里"发现已位移"就自杀。这样 `drag.start` 的语义、`dragCopy`（E-04）、换位（E-05）**全部原封不动**，圆盘变成纯粹旁路观察者。**推荐后者**，diff 更小、回归面更窄。
- **`:2115`/`:2116` 不进入 diff**：`startMarquee` 冻结（T-08/T-09/T-10）。
- **`:1740` 不进入 diff**（T-06）。
- `drag.start` 的 press 前状态不受影响：`:3786` 的调用保持原位置（圆盘 pending 与拖动是并行旁路，不互斥）。

### 3.4 为什么"旁路观察"比"改判"安全

| 方案 | diff | 风险 | 结论 |
|---|---|---|---|
| A 松手才 `drag.start` | 大（要重入拖动） | 重入会丢 `e.currentTarget`、丢 pointer capture、丢 `dragCopy` 快照 | ✗ |
| B press 同时 `drag.start`，圆盘旁路观察 | 小（只加 pending 监听） | 拖动引擎若在 5 px 内就 `pointerup` 会走 `!dragging` 分支（`:745`）——正是"点击"语义，恰好与圆盘一致 | ✓ 推荐 |

`useBlockDrag` 在 `!dragging` 时：`up` → `cleanup()` → `if (!dragging || !last) { setPreview(null); return; }`（`useBlockDrag.ts:768-771`），即**位移不足阈值 = 什么都没发生**，这与"点击开盘"完全兼容。

### 3.5 两阶段时序（D-1 的对象）

```
pointerdown(mod, clip-body)
  ├─ setSelected(own)（仅当未选中）
  ├─ beginDisc  ← pending，不渲染任何东西
  └─ drag.start('move')  ← 旁路：阈值内什么都不做
pointermove
  ├─ 位移 ≥5 px → pending 自杀（不出盘），拖动照常（复制/换位/联动全在 useBlockDrag 里）
pointerup
  ├─ 未位移 & pending 仍在 → 开盘（以 pointerup 的 clientX/Y 为圆心）
  └─ 已自杀 → 正常落片段
```

### 3.6 与曲线覆盖层的命中域规则（D-3 的对象）

规格字面顺序是「圆盘 > 曲线控制点拖拽」，但圆盘只在**片段本体**命中；曲线覆盖层是片段内的**子命中域**。因此：

1. `TimeRemapOverlay` 的 `svg`（`data-time-remap-overlay`）与未来 `volumeCurve`/`speedCurve` 覆盖层，**整体**归 `curve-body`；
2. `[data-remap-point]` / `[data-remap-handle]`（`TimeRemapOverlay.tsx:203,214`）归 `curve-point`；
3. 二者都在自己的 `onPointerDown` 里 `stopPropagation`（`TimeRemapOverlay.tsx:171`、`start:83`），所以**片段本体的 handler 根本收不到**——圆盘天然不会抢；
4. 结论：`TimeRemapOverlay.tsx` **0 行改动**；新曲线覆盖层照抄"press 即 `stopPropagation`"的写法即可。若 R4 坚持字面顺序（圆盘连覆盖层一起抢），则 `TimeRemapOverlay.tsx:174` 的"Ctrl+点加点"必须改手势，属额外回归面，**不建议**。

### 3.7 单测向量（`lib/gesture-intent.test.ts`，纯函数，零 DOM，约 40 行）

| 用例 | 输入要点 | 期望 |
|---|---|---|
| 1 | timeline / clip-body / mod / select / 可编辑 | `'disc'`，且 `discOpens(intent, false) === true` |
| 2 | 同 1 但 `moved: true` | `'drag-copy-move'`，`discOpens === false` |
| 3 | clip-body / mod+shift | `'select-toggle'`（旧 toggle 逃生门） |
| 4 | clip-body / mod / `clipEditable: false` | `'select-toggle'`（锁定轨不弹盘） |
| 5 | clip-body / mod / `mode: 'split'` | `'none'`（交给 :3776） |
| 6 | clip-body / shift | `'select-add'` |
| 7 | lane-empty / mod（无 shift/meta） | `'sfx-marquee'`（与 :2115 等价） |
| 8 | lane-empty / meta（非 Mac） | `'sfx-marquee'` 的加选分支（与 :2116 等价） |
| 9 | curve-point / mod | `'curve-drag'`（盘不抢） |
| 10 | curve-body / mod | `'curve-insert'`（等价 :174） |
| 11 | ruler / mod | `'refer-range'`（等价 :5061） |
| 12 | ruler / shift（无 mod） | `'range'`（等价 :5060） |
| 13 | stage / lane-empty 等价（画布空白）/ mod | 由 R3 提供：`'stage-marquee'`（E-07 域） |

> 这 12–13 条是 T-05 的验收断言，也是唯一能进 `pnpm --filter openfilm test` 的自动化回归（Timeline.tsx 没有组件级测试）。

---

## 4. 命令源抽取方案（T-04 与右键菜单共享）

### 4.1 右键菜单完整命令清单（40 项，按渲染顺序）

`menuItems`（`Timeline.tsx:4451-4786`）分四路：`head`（轨道头）、`transition`（转场标记）、`空轨/间隙`、`片段`。片段菜单先插宿主 `blockMenuExtra`（`ProjectView.tsx:4474`），再走 Timeline 内部命令。

#### A. 片段菜单 · 宿主扩展（`ProjectView.timelineMenuExtra` → `blockMenuExtra`，先于一切）

| # | id | 文案键（zh-CN） | 行为 | 禁用条件 | 圆盘复用 |
|---|---|---|---|---|---|
| 1 | `refer` | `host.refer` | 把片段/集合作为引用发给聊天 | 无 `studioHost.refer` | ✗（聊天域） |
| 2 | `enter-compound` | `timeline.menuEnterCompound` | 进入复合片段 | 非复合片段 | ✗ |
| 3 | `save` / `save-each` | `saved.add` / `saved.addTogether` / `saved.addEach` | 存入「已保存」素材 | 无 clipId | ✗ |
| 4 | `normalize` | `editorTools.normalize` → 子菜单 `normalize:<target>` | 响度归一化 | 无有声片段 / 测量中 | ✗（需子菜单 + 异步测量态） |
| 5 | `freeze` | `editorTools.freeze` | 冻结帧 | 播放头不在片段内 | ✗ |
| 6 | `cutout` | `editorTools.cutout` → `cutout-current/first` | 抠像（本地模型） | 无 clip | ✗ |
| 7 | `replace` | `editorTools.replace` → `replace-*` | 换源素材 | 无可替换项 | ✗（需子菜单） |
| 8 | `clip-marker` | `editorTools.markerAddClip` | 在片段处加标记 | 播放头不在片段内 | ✗ |
| 9 | `copy-attrs` / `paste-attrs` | `clipAttrs.copy` / `clipAttrs.pasteMenu` | 复制/粘贴片段属性 | 非单选 / 剪贴板空 | ✗ |
| 10 | `separate-audio` | `separation.menu` | AI 分离音轨（弹对话框） | 无轨/无源 | ✗（需对话框） |
| 11 | `organize-tracks` | `timeline.organizeTracks` | 整理轨道（`withTrackOrganizer:2903`） | 无 `onOrganizeTracks` | ✗ |

#### B. 片段菜单 · Timeline 内部命令

| # | id | 文案键 | 行为（处理函数） | 禁用条件 | 圆盘复用 |
|---|---|---|---|---|---|
| 12 | `split` | `timeline.menuSplitHere` | `runSplit(picked)`（`⌘B` 同源） | 播放头不在片段内 / 锁定 | ✗（盘无此项，但命令表应收） |
| 13 | `ripple-start` | `timeline.menuRippleStart` | `rippleTrimToPlayhead('start')` | 同上 | ✗ |
| 14 | `ripple-end` | `timeline.menuRippleEnd` | `rippleTrimToPlayhead('end')` | 同上 | ✗ |
| 15 | `speed` | `timeline.speed` | `setSpeedFor(speedOn ? null : selectedKey)`（`:4564`） | `pickedLocked \|\| !speedable` | **✓ 变速扇区**（完全同一函数） |
| 16 | `fx` → `fx-time-remap` → `time-remap-speed` | `timeline.timeRemap` | `startRemap/exitRemap` | 非单一可解码视频 | ✗（盘「变速」需在 timeRemap 时置灰 + hint，见 §5-R7） |
| 17 | `paste-attributes-time-remap` → `paste-time-remap` | `clipAttrs.pasteMenu` | 粘贴 timeRemap 曲线 | 剪贴板无曲线 | ✗ |
| 18 | `link` / `unlink` | `timeline.menuLink` / `menuUnlink` | `linkBlocks/unlinkBlocks` | 锁定 / 不满足 | ✗ |
| 19 | `compound` / `uncompound` | `timeline.menuCompound` / `menuUncompound` | 成组/解组 | 锁定 | ✗ |
| 20 | `detach-audio` | `timeline.menuDetachAudio` | `onDetachAudio(heard)` | 无声/锁定 | ✗（在 Inspector 有等价入口） |
| 21 | `toggle-clip` | `timeline.menuEnableClip` / `menuDisableClip` | `onEditBlocks(enableEdits)` | 锁定 | ✗ |
| 22 | `mute` | `timeline.menuMute` / `menuUnmute` | 写 `volume=0/null` | 锁定 | ✗（盘「音量」是**电平**，不是开关；不要混用） |
| 23 | `tr-fade-in-*` | `transitions.fade-in` | `onTransition({kind:'add',type:'fade-in'})`（`transitionEntries:4434`） | 无 onTransition / 锁定 | **✓ 淡入淡出扇区**（面板用 `fadeEdits` 直写；连点式"一键淡变"可调 `transitionEntries`） |
| 24 | `tr-fade-out-*` | `transitions.fade-out` | 同上 | 同上 | **✓** |
| 25 | `tr-transform` | `transitions.atCut` → 子菜单 | 加转场（presets） | 无相邻片段 | ✗ |
| 26 | `relink` → `relink:<path>` / `relink-pick` | `timeline.menuRelink` | 重新链接丢失素材 | 素材未丢失 | ✗ |
| 27 | `copy` | `timeline.menuCopy` | `onCopy`（**剪贴板**，⌘C） | 无 loc | ✗（**注意**：这不是圆盘的「复制」） |
| 28 | `paste` | `timeline.menuPaste` | `onPaste(lane, atMs)` | 剪贴板空 / 锁定 | ✗ |
| 29 | `duplicate` | `stageMenu.duplicate`＝「创建副本」 | `onDuplicate(picked)`（`:4743`） | 锁定 / 无 clipId | **✓ 复制扇区**（同一 `onDuplicate`，见 `ProjectView.tsx:6082` 的 `structureLocked` 门） |
| 30 | `export` | `timeline.menuExportClip` | `onExportBlock(clipId)` | 非 MG 片段 | ✗ |
| 31 | `remove` | `timeline.removeBlock`＝「删除」 | `magnetRemove(picked)`（`:4769`，与 ⌫ 同源） | 锁定 / 无 loc | **✓ 删除扇区**（红色 `danger`） |
| 32 | `ripple` | `timeline.rippleRemove`＝「波纹删除」 | `rippleRemove(picked)`（`:4780`） | 同上 | ✗（盘只有 6 扇区；可作为删除扇区的长按/右键二级，列为 P2） |

> 字幕片段白名单：`CUE_MENU = {split, duplicate, remove, ripple, ripple-start, ripple-end}`（`:330`），`:4785` 用 `out.filter(...)` 裁剪。**圆盘对 `block.cue` 的片段必须走同一裁剪**，否则字幕片段会出现「变速/音量」。

#### C. 空轨 / 间隙菜单（`menuItems:4468-4511`，圆盘无关，列出以证明闭环）

| # | id | 文案键 | 行为 | 禁用 |
|---|---|---|---|---|
| 33 | `add-caption` | `captionTrack.addHere` | 加字幕 | 轨锁定 |
| 34 | `paste` | `timeline.menuPaste` | 粘贴到该点 | 剪贴板空/锁定 |
| 35 | `close-gap` | `timeline.menuCloseGap` | 关闭该间隙 | 无 gap |
| 36 | `close-gaps` | `timeline.menuCloseGaps` | 关闭整轨间隙 | 无间隙 |
| 37 | `organize-tracks` | `timeline.organizeTracks` | 整理轨道 | 无宿主 |

#### D. 轨道头菜单（`headEntries:2911` → `trackMenuExtra:4486`）

| # | id | 文案键 | 行为 | 禁用 |
|---|---|---|---|---|
| 38 | `refer`（track 版） | `host.refer` | 引用整轨 | 无 refer |
| 39 | `tools.headMenuExtra(track)` | 见 `use-editor-tools` | 轨级工具 | 各自条件 |
| 40 | `delete-track` | `timeline.deleteTrack`（danger） | 删整轨（一次 undo） | 轨锁定 |

**统计：40 项；圆盘可直接复用 6 项中的 5 个命令 + 1 个宿主跳转（画面设置）。**

### 4.2 圆盘六扇区 → 命令映射

| 扇区（顺时针） | 命令源 | 复用程度 | 备注 |
|---|---|---|---|
| ① 变速 | `setSpeedFor(selectedKey)`（`:4564`）+ T-06 speedCurve 覆盖层 | **完全复用** | `disabled`：`pickedLocked \|\| !canChangeSpeed(block)`；有 `timeRemap` 时置灰 + `timeline.timeRemapLocked`（`:4571` 同 hint） |
| ② 音量 | 新写面板；写入走 `volumeEdit` / `volumeGroupEdits`（`lib/clip-volume.ts:78,84`）+ `onEditBlocks` | **半复用**（菜单无电平项） | 菜单只有 `mute`（开关），不可当滑杆用；面板 commit 一次 = 一个 undo 步（同 `startVolume:3474-3484`） |
| ③ 淡入淡出 | 双滑杆写 `fadeEdits`（`lib/clip-fade.ts`）+ `onEditOps(..., 'history.stepFade')`；"一键默认淡变"可调 `defaultFadeEdits`（`:2527`） | **半复用** | 约束来自 `fadeFromPointer` 与"不越过另一侧淡变"（`:3408`） |
| ④ 画面设置 | 新宿主回调 `onOpenClipSettings(block)` → `openSection('motion')` + `setInspectorContent('selection')` + 开 Inspector | **宿主跳转** | 写法定抄 `ProjectView.tsx:4512-4523` 的 `openMaskSection`（含 `scrollIntoView` 的 60 ms 延时） |
| ⑤ 复制 | `onDuplicate(picked)`（`:4743` / `ProjectView.tsx:6082`） | **完全复用** | 文案「创建副本」，**不是** `copy`（#27） |
| ⑥ 删除 | `magnetRemove(picked)`（`:4769`，与 ⌫ 同源） | **完全复用** | `danger: true`；恒为最后一项 |

### 4.3 必须走独立路径（不能塞进 `ContextMenuEntry`）

`ContextMenuEntry` 的契约（`ContextMenu.tsx:27-52`）只有 `label/icon/danger/disabled/hint/note/shortcut/checked/submenu/onSelect`：**没有 value、没有 onChange、没有二次确认**。因此：

1. **音量/声道/声像面板**：需要受控值 + 拖动预览 + 松手提交 → 独立组件（`components/clip-disc/VolumePanel.tsx`）；
2. **变速滑杆**、**淡入淡出双滑杆**：同上；
3. **画面设置**：需要跳转 Inspector（host 侧副作用）→ 回调属性，不进命令表；
4. **删除/复制**：虽在菜单里，但**必须**把 `onSelect` 抽成可调用函数，供盘与菜单共用（否则就是"另写一套"，违反 A1）。

### 4.4 接口形状建议（`lib/clip-commands.ts`，纯 TypeScript，可单测）

```ts
export type ClipCommandId =
  | 'speed' | 'volume' | 'fade' | 'picture' | 'duplicate' | 'remove' | 'ripple'
  | 'split' | 'copy' | 'paste' | 'mute' | 'link' | 'unlink' | 'detach-audio'
  | 'compound' | 'uncompound' | 'toggle-clip' | 'export' | 'relink' | 'refer' | 'save';

export interface ClipCommandContext {
  blocks: readonly TimelineBlock[];   // 右键/圆盘作用的集合（已含联动）
  clicked?: TimelineBlock;            // 真正点中的那个（`one` 语义，:4464）
  atMs: number;                       // 右键位置 / 播放头
  editable: boolean;                  // !!onEditOps || !!onEditBlocks
  locked: boolean;                    // 任一片段在锁定轨（:4513）
  cue: boolean;                       // 全为字幕片段（:4785）
}

export interface ClipCommand {
  id: ClipCommandId;
  /** 已翻译文案（调用方传 t） */
  label: string;
  shortcut?: string;
  danger?: boolean;
  /** 有值 = 圆盘侧面板承载，不进圆形扇区 */
  panel?: 'speed' | 'volume' | 'fade';
  /** 单一可用性判定：菜单用 disabled+hint，圆盘用置灰+气泡 */
  availability(ctx: ClipCommandContext): { ok: true } | { ok: false; hint: string };
  /** 菜单与圆盘共用的唯一处理函数（A1 的实质） */
  run(ctx: ClipCommandContext): void | Promise<void>;
}

/** 装配：由 Timeline 把现有回调包成命令表（不搬迁 menuItems） */
export function clipCommands(deps: {
  onDuplicate?: (b: readonly TimelineBlock[]) => Promise<string | null>;
  onRemove?: …; magnetRemove: (b) => void; rippleRemove: (b) => void;
  onEditBlocks?: …; onEditOps?: …; onTransition?: …;
  setSpeedFor: (key: string | null) => void; selectedKey: string;
  onOpenClipSettings?: (b: TimelineBlock) => void;
  t: (k: string) => string; keyHint: (k: string) => string;
}): readonly ClipCommand[];

/** 菜单适配器：命令表 → ContextMenuEntry[]（供 menuItems 局部替换，避免大改） */
export function toMenuEntries(cmds: readonly ClipCommand[], ctx: ClipCommandContext): ContextMenuEntry[];

/** 圆盘扇区：按片段种类裁剪并保序 */
export function discSectors(cmds: readonly ClipCommand[], ctx: ClipCommandContext): readonly ClipCommand[];
```

**落地纪律（重要）**：`menuItems`（336 行）**不重写**。T-04 只做三件事：
1. 建 `clip-commands.ts`，`run` 内部**直接调用现有回调**（`onDuplicate`/`magnetRemove`/`setSpeedFor`/`onEditBlocks`）；
2. 在 `menuItems` 里把这 6 项的 `onSelect` 改成 `cmd.run(ctx)`（6 处单行改动，行为等价）；
3. 圆盘消费同一 `cmds`。这样 A1 用"同一处理函数"兑现，且无需触碰 336 行 builder 的其余 34 项。

### 4.5 `fxBadge` 残留核查（结论：干净）

```
$ grep -rn "fxBadge|menuEntries" --include=*.ts --include=*.tsx .
./lib/effects/catalog.test.ts:431:  assert.doesNotMatch(timeline, /fxBadge/, 'the timeline takes no badge node');
```
- 唯一的 `fxBadge` 命中是**守卫测试**（断言 Timeline 里不再出现徽标节点），不是残留引用。
- `menuEntries` 作为 prop 名已不存在（现为 `blockMenuExtra`/`trackMenuExtra`/`rulerMenu`）。
- 结论：**圆盘相关代码可以放心使用 `menuExtra` 命名**，但建议避开 `badge` 一词，防止与守卫测试/历史命名混淆。

---

## 5. 风险清单（10 条，按严重度排序）

| # | 风险 | 触发条件 | 影响 | 缓解 / 验收 |
|---|---|---|---|---|
| R1 | **`Ctrl` 在空白处已被 SFX 独占两用**（拖=框选 `:2115`，单击=检索 `:2179`） | 用户 Ctrl+点在片段边缘外 1 px | 弹音效浮层而不是圆盘（错位感） | 盘的命中域严格等于片段 div 的 rect，**不做任何外扩**；验收：贴边点击 10 次（±1 px），片段内全出盘、片段外全出浮层；文案在 `zh-CN.ts:3448` 已存在，不改 |
| R2 | **Mac 的 ⌘ 与系统语义**：`MAC ? metaKey : ctrlKey`（`:222`）意味着 Mac 上 ⌘+点开盘；而 macOS 的 Ctrl+点击才是右键，⌘+拖是 Finder 式复制惯例 | Mac 用户 | ⌘+拖片段若不触发复制会"手感不对"（但默认 `dragCopy='alt'`，复制本来就是 ⌥） | ① 盘的 mod 口径必须走 T-01 同一函数；② 验收单写明"Mac：⌘+点开盘，⌘+拖仍按设置里的复制键"；③ F4(AHK) 仅 Windows，Mac 无补偿 |
| R3 | **锁定轨 / 只读工程要不要弹盘** | `track.locked` 或 `structureLocked`（`ProjectView.tsx:426`，agent 正在写工程） | 弹盘但全灰 = 点了没反应；不弹 = 老用户以为功能坏了 | **建议：不弹，静默保留旧 `select-toggle`**（`clipEditable:false` → T-22 走 toggle）。理由：① 锁定轨本来就允许选择，用户此刻的意图是选而非改；② `structureLocked` 的既有反馈是 `lockNote()` toast（`:1388`），只有真正触发写操作才该 toast，开盘即 toast 太吵。**需 R4 签字（§6 D-4）** |
| R4 | **`:3759` 是唯一闸门，改错会连锁** | 任何对该行的改动 | ① 丢 toggle（多选能力消失）；② 误落 `drag.start` → 0 px 拖动 → `collapseIfClick`（`:3783`）打散选区；③ split 模式下弹盘（`:3776` 被绕过）；④ `mod+⇧` 永远取不到 `:3764` | diff 必须 ≤ 20 行；保留 `return`；补 `!e.shiftKey` 与 `mode !== 'split'`；手测 6 例（§7 G-1…G-6） |
| R5 | **302 KB 文件 + 零组件单测** | 每次改 Timeline | 编译/热更新全量重载；无自动化兜底；`pnpm --filter openfilm test` 只覆盖 `lib/`（142 个测试文件，含 `clip-volume/clip-fade/clip-speed`） | 新逻辑全部落在 `lib/gesture-intent.ts` + `components/clip-disc/**`（可单测、可独立渲染）；Timeline 只留接线；每步跑 `pnpm --filter openfilm test` + `pnpm typecheck` |
| R6 | **性能：盘不能进 `pose` 记忆键** | 把 `discOpen` 写进片段渲染依赖（`:3628` 的 `pose` 字符串） | 每次开盘/移动重渲**全部片段**（全树） | 盘用 `createPortal` 挂在根节点（照 `ContextMenu.tsx:478` 的 portal 写法）；位置由 `block` 的 `getBoundingClientRect` + 现有 `view`/`pxPerMs` 计算；开盘状态**不进**片段 memo |
| R7 | **`timeRemap` 与「变速」互斥**（`film-doc.mjs:345`，`:4559` 已有 `curved` 判定） | 片段已有 timeRemap 曲线 | 盘「变速」若可点会把两种时间语义叠加 | 复用 `:4563` 的 hint 逻辑：`curved ? t('inspector.speedCurveHint') : t('timeline.speedNone')`；验收：给片段加 timeRemap 后开盘，「变速」置灰且提示正确 |
| R8 | **文案歧义：「复制」≠ `copy`** | 圆盘 ⑤「复制」 | 用户以为进剪贴板（Ctrl+C），实际是 Duplicate（创建副本） | 文案定稿为 `stageMenu.duplicate`（「创建副本」）或新增 `disc.duplicate`；**禁止**复用 `timeline.menuCopy`（「复制」）。i18n 归 T-10 |
| R9 | **`Ctrl+Alt` 是拖动中的换位手势**（`swap-intent.ts:12`） | 用户想用 ⌃⌥+点做别的 | 若圆盘把 `mod+alt` 也当期触发条件，会与换位混淆 | 盘的触发条件严格 `mod && !shift`（alt 只影响"仅此片段"的选中集合，T-21）；不引入新组合键 |
| R10 | **F2 截图框选与画面区既有区域框选同键同域**（E-07） | 预览画面 Ctrl+拖 | 二者抢同一手势 | R3 必须先定优先级并写进报告；仲裁函数以 `domain:'stage'` 支持两者（`gestureOnPress` 的 `hit` 由 R3 传入不同命中域）。**本条跨 R2/R3，见 §6 与已发消息** |

---

## 6. 给 R4 的评审要点（5 条，逐条签字）

**P-1｜行号基线重定（必须签）**
任务书 `:1618/:1993/:1994/:220/:616/:653/:2733/:3083/:3172` 全部漂移（§1 映射表）。签字即确认：T-04/T-05/T-06 以**本文件的当前行号**为准，验收单引用本表，R4 复核时不再按旧行号定位。理由证据：`:1618` 现为 `if (!el) return;`，`:1740` 才是 wheel 的 ctrl/meta 分支。

**P-2｜圆盘开盘时机：字面「按下即开」vs 两阶段「松手且未拖动才开」（D-1）**
建议**两阶段**（§3.5）。签字即确认：① 满足"点击不需要拖动"；② `mod+拖片段` 的复制（`dragCopy='ctrl'` 用户）与 `ctrl+alt` 换位（E-05）零回归；③ 代价是盘晚出现一个 `pointerup`（<100 ms，不可感知）。若坚持字面实现，必须同步把 `dragCopy` 的 `ctrl` 选项从设置里移除——**副作用更大，不推荐**。

**P-3｜命中域优先 vs 字面优先级（D-3）**
建议：**控制点/覆盖层的命中域优先于圆盘**（`TimeRemapOverlay` 0 行改动）。签字即确认"圆盘 > 曲线控制点"表述的落地解释为"同一命中域内的优先级"；否则必须改 `TimeRemapOverlay.tsx:174` 的 Ctrl+加点手势，增加一处回归面。

**P-4｜锁定轨 / 只读工程：不弹盘（R3 风险项）**
建议不弹、保留旧 `select-toggle`（静默），并在验收单写「锁定轨：Ctrl+点为加/减选」；只读工程（`structureLocked`）同此口径。若选"全项置灰"，需额外定义每扇区的 hint 文案（6 条 i18n 增量）并接受"点了全灰"的观感。

**P-5｜`mod+⇧+点片段` 承接旧 toggle（D-2）**
签字即确认这项**新增**组合键（当前无人使用：`:3759` 会先吃掉 `mod+shift`，`:3764` 拿不到）用于保留多选肌肉记忆，并写进快捷方式说明（T-10 词表 + 设置页快捷键列表，如已有）。反对意见的替代方案是"多选只保留 Ctrl+A 与 ⇧ 框选"——那要接受多选能力退化。

> 另需 R4 注意（非签字项，仅备案）：R8 文案歧义、R10 与 R3 的同键冲突、§4.1 中 40 项命令里只有 6 项可复用（说明"共享命令表"是小范围共享，不是整体重构）。

---

## 7. 附录：手工回归用例（可直接抄进验收单）

**G-1 圆盘基础**：Ctrl+点一个视频片段 → 以点击点为圆心出盘；六扇区顺序 `变速→音量→淡入淡出→画面设置→复制→删除`；删除红色在最后。
**G-2 不出盘的四种情况**：Ctrl+拖同一片段 ≥5 px → 正常拖动、无盘；Ctrl+⇧+点 → 旧加/减选、无盘；锁定轨上 Ctrl+点 → 加/减选、无盘；split 模式下 Ctrl+点 → 无盘。
**G-3 空白回归（冻结区）**：Ctrl+拖空白 → 出音效匹配浮层（范围与框选一致）；Ctrl+单击空白 → 出浮层（无框、自由检索）；两者均无盘。
**G-4 标尺回归**：Ctrl+点/拖标尺 → 时刻/区间引用 pill；⇧+拖标尺 → 区间高亮；两者均无盘。
**G-5 加选与拖动回归**：⇧+点片段 → 加入选区；⇧+拖片段 → 复制；拖动中按 Ctrl（`dragCopy='ctrl'`）→ 落副本；拖动中 ⌃+⌥ 悬停 → 换位高亮（单片段）。
**G-6 手柄与曲线回归**：手柄（裁剪/变速/淡变/音量）上 Ctrl+点 → 不弹盘；曲线模式下 Ctrl+点曲线空白 → 新增关键点并写入；曲线点 Ctrl+拖 → 移动点；Ctrl+C/V → 复制粘贴点。
**G-7 命令一致性**：盘「复制」与右键 `duplicate` 结果逐字节一致（同样位置、同样 undo 步数 `history.stepDuplicated`）；盘「删除」与 ⌫ 一致（磁吸主轨闭合、一次撤销）。
**G-8 锁定与只读**：`structureLocked`（Agent 写入中）时 Ctrl+点 → 无盘、加/减选；解锁后恢复。
**G-9 缩放/滚动跟随**：开盘后缩放（Ctrl+滚轮）与横向滚动（⇧+滚轮）→ 盘跟随片段位置不漂移；点外部/换选中/Esc 关闭。
**G-10 键盘**：开盘后按 1–6 → 执行对应项并关闭；Esc → 只关盘、选择保留；再 Esc → 清选择。

---

## 8. 交接（给 T-04/T-05 的最小改动清单）

1. 新增 `lib/gesture-intent.ts` + `lib/gesture-intent.test.ts`（纯函数，§3.1/§3.7）。
2. 新增 `components/clip-disc/**`（盘 + 三个面板），portal 挂根节点，状态不进片段 memo。
3. 新增 `lib/clip-commands.ts`（§4.4），`run` 直接调现有回调。
4. `Timeline.tsx` 改动三处，净增 ≤ 40 行：
   - `:3759-3763` → 仲裁调用（§3.3），保留 `return`、补 `!e.shiftKey` 与 split 守卫；
   - `menuItems` 中 6 项的 `onSelect` 改为 `cmd.run(ctx)`（6 行等价替换）；
   - 根节点渲染 `<ClipDisc …/>`（1 处）。
5. **不得改动**：`startMarquee:2107-2212`、`onWheel:1724-1760`、`TimeRemapOverlay.tsx`、`useBlockDrag.ts`、`ContextMenu.tsx`、`lib/clip-volume.ts`/`clip-fade.ts`（仅新增调用，不改既有导出）。
6. 每步：`pnpm typecheck` + `pnpm --filter openfilm test` + §7 抽 3 条手测。
