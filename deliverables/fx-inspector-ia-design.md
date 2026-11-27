# FX 入口从时间轴收敛到检查器 —— 信息架构设计与改动清单

- 设计人：高见远（架构）
- 工作树：`D:/HHAiStudio-source-exec`（主仓 `D:/HHAiStudio` 未触碰）
- 代码基线：`packages/openfilm/studio/ui/src`（React 19 类型 / React 18 语义、TS strict + `noUnusedLocals` + `noUnusedParameters`、Tailwind v4、node:test 文本式断言 + SSR 渲染断言）
- 本文件只读代码，不改源码。

---

## 0. 结论摘要（先看这 8 行）

1. **删除面很小但很干净**：`FxBadge` / `FxBadgePopover` / `FxBadgeMenu` / `badge-state.ts`（+ 其测试）共 4 个源文件 + 1 个测试，仓库内**没有第二处引用**（已全仓 grep 核实），不产生孤儿 i18n 键以外的残留。
2. **两条"外部请求"通道一并死亡**：`catalogOpen/catalogOpened`、`fixedReveal/fixedRevealed` 的唯一生产者就是徽标右键菜单；徽标移除后无人使用，**建议整体删除**（保留 `revealLast`，它属于"效果拖到时间轴片段上"的第三条路，仍然有人用）。
3. **入口替代**：检查器「效果」页保留标题栏 `+ 添加效果`（图标 + 永远显示文字），**并在效果栈底部新增一行实心虚线按钮「＋ 添加效果」**（空链时它同时充当空态）。两处都打开同一个 `EffectCatalogPanel`，都是原生 `button`，键盘 Tab→Enter 可达，打开后焦点自动落在搜索框（现有 `autoFocus`），Esc 关闭后焦点归还触发器。
4. **布局不重写卡片栈**：保留 `EffectCard` 卡片栈（拖拽排序、插入线、单卡开关/重置/删除全部不动），只做三处增强：卡片行即"列表行"、`keySel` 命中的卡片加 `ring` 选中态、把 `KeyframeDock` + `CurveEditor` 从面板顶部**下移到该效果的展开卡内**（参数 → 关键帧条 → 曲线，正是"列表 → 参数与关键帧 → 曲线入口"的专业顺序）。迁移成本≈0 个新组件，且现有文本式测试因为 JSX 仍留在 `EffectChainPanel.tsx` 里而保持绿色。
5. **变速留位**：**不改归属**（仍在 `#timing` → 「属性」页），只做两件零风险留位：把 `Section id="timing"` 提成导出常量 `TIMING_SECTION_ID`；在 `lib/inspector-sections.ts` 写明"速度若要搬家，改这一处 + 该常量"。未来加"速度关键帧"复用 `SpeedCurveField`/`CurveEditor`，section id 不变 → 不返工。
6. 改动文件 **17 个**（删 5 / 改 12），其中源码 12、测试 3、i18n 2。**不新增任何组件文件**。
7. 分 **4 步**（T01 移除面 → T02 检查器入口与布局 → T03 留位 → T04 验收），每步都能独立跑双端 typecheck + 全量测试到绿。
8. **最大风险**：可发现性下降（时间轴再无任何 FX 视觉线索 + 片段右键再无 FX 入口），以及**音频片段**丢失"音量/声道/声像"的右键捷径后要两跳才能到（对策见 §10）。

---

## 1. 现状盘点（已逐行核实）

### 1.1 徽标体系（全部删除对象）

| 文件 | 行数 | 职责 | 关键事实 |
|---|---|---|---|
| `components/effects/FxBadge.tsx` | 100 | 时间轴片段信息条上的 `FX` 按钮：悬停/聚焦开 `FxBadgePopover` 预览，左键 `onOpenControls()` 跳检查器，右键 / Menu 键 / ⇧F10 调 `onMenu`，`suppressed` 时惰性 | 唯一的 `data-fx-badge` 产出点（全仓仅此一处）；状态文本取 `effects.badge.*` 三键 |
| `components/effects/FxBadgePopover.tsx` | 51 | 五组悬停卡（视频内置/视频效果/音频内置/音频效果/来自素材） | 消费 `FxBadgeInfo/FxBadgeItem/FxBadgeSection`；`GROUP_KEY` 映射 5 个 `effects.badge.group.*` |
| `components/effects/FxBadgeMenu.tsx` | 112 | `fxBadgeMenuEntries()`（纯函数，注入 `timelineMenuExtra`）+ `FxBadgeMenu`（独立菜单，**项目内无调用方**） | 产出 `fx-add` / `fx-add-list` / `fx-added` / `fx-volume` / `fx-channel-volume` / `fx-panner` 条目 |
| `lib/effects/badge-state.ts` | 137 | 三态推导（`none/active/source`）+ 五组条目构建 | `FxBadgeTab` 类型来自 `model.ts`；`hasSourceEffect()` 恒 `false` |
| `lib/effects/badge-state.test.ts` | 97 | 6 个测试：三态、五组、固定项分组、`FxBadge.tsx` 文本断言、`ProjectView` 的 `onOpenControls` 断言 | 整文件删除 |

引用核实（`grep` 全仓，排除 `node_modules`/`dist`）：

- `FxBadge` / `fxBadgeMenuEntries` 的引用点只有 `ProjectView.tsx:178-179, 4528, 4559-4579`。
- `badgeInfoOf/badgeStateOf/enabledEffectCount/hasSourceEffect` 的引用点只有 `FxBadge.tsx` + `lib/effects/index.ts:45-46` + `badge-state.test.ts`。
- `FxBadgeTab` 的引用点只有 `model.ts:185-186`（定义）+ `badge-state.ts` + `index.ts:10`（再导出）。
- `data-fx-badge` 只在 `FxBadge.tsx:52`；`qa/`、`docs/`、`packages/openfilm/manual`、`SPEC.md` 均无 "FX badge/徽标/fx-badge" 字样（已 grep 核实）。

### 1.2 时间轴注入点

| 位置 | 内容 |
|---|---|
| `components/ProjectView.tsx:4513-4556` | `timelineMenuWithFx`：把 `fxBadgeMenuEntries(...)` 塞进 `timelineMenuExtra(blocks, clicked, entries)`。内含 `openSound()`（选片段 → 开检查器 → `openSection('fx-sound')` → `requestFixedCard`）、`onOpenCatalog`（`openSection('fx-chain')` + `openEffectCatalog`）、`onAdd/onToggle/onNavigate` |
| `components/ProjectView.tsx:4558-4579` | `fxBadgeFor(block, state)`：返回 `<FxBadge …>`，`onNavigate` 走 `item.sectionId`，`onOpenControls` 按 medium 选 `fx-sound`/`fx-chain` |
| `components/ProjectView.tsx:6160-6164` | `<Timeline blockMenuExtra={timelineMenuWithFx} fxBadge={fxBadgeFor} … />` |
| `components/Timeline.tsx:873-877` | `fxBadge?: (block, state) => React.ReactNode` 契约（含 `suppressed` 语义注释） |
| `components/Timeline.tsx:1121` | 解构 `fxBadge` |
| `components/Timeline.tsx:3883-3886` | 片段信息条末尾渲染 `fxBadge(block, { width, suppressed: Boolean(drag.preview \|\| floating \|\| volumeLine), onMenu })` |
| `components/Timeline.tsx:4234` | `useMemo` 依赖数组里的 `fxBadge` |

> `floating` / `drag.preview` / `volumeLine` 在别处另有用途（`volumeLine` 还画音量线，见 `Timeline.tsx:4103`），**只删 `fxBadge` 不会产生未使用变量**。

**Timeline 组件唯一调用方就是 `ProjectView`**（已 grep `<Timeline` 与 import），删 prop 不波及其他调用方。

### 1.3 检查器侧（入口与布局）

| 位置 | 内容 |
|---|---|
| `components/FilmInspector.tsx:1915-1927` | audio → `<EffectChainPanel variant="sound">`；其余 → `variant="motion"` + `variant="effects"` 两个面板 |
| `components/FilmInspector.tsx:1968` | `<TimingSection …/>`（仅当片段可移动/可裁尾） |
| `components/FilmInspector.tsx:2043-2272` | `TimingSection`：`#timing` section（`2165-2166` `id="timing"`），内含 `SpeedField`、`TimeRemapField`、`SpeedCurveField`、`SourceBar` |
| `components/effects/EffectChainPanel.tsx:26-69` | `FxPanelActions` 契约，其中 `catalogOpen/catalogOpened/revealLast/revealLastDone/fixedReveal/fixedRevealed` 是"外部请求"票 |
| `…:106` | `catalogOpen` 面板本地状态（`+` 的所有者） |
| `…:316-322` | 兑现 `catalogOpen` 请求的 effect（注释：*The badge's menu (T02's second door)*） |
| `…:332-342` | 兑现 `fixedReveal` 请求的 effect（注释：*The badge's menu asked for one audio fixed item*） |
| `…:400-431` | 渲染：`Section id="fx-chain"` + `aside={<EffectCatalogPanel …/>}`；body 顺序 = `EffectPresetRow` → **`KeyframeDock`** → **`CurveEditor`** → 固定卡 → 效果卡栈（含插入线）→ 空态文案 |
| `…:408-420` | `KeyframeDock` / `CurveEditor` 位于**面板顶部**（不在所属卡片内） |
| `components/effects/EffectCard.tsx:121-172` | 展开体：未知效果→原始 JSON；已知→参数列表（第一项带 `data-fx-param-first`） |
| `components/effects/EffectAddMenu.tsx:12-22` | `+` 触发器，`data-fx-catalog-trigger`，文字 `<span className="hidden sm:inline">添加效果</span>`（视图 <640px 时只剩图标） |
| `components/effects/EffectCatalogPanel.tsx:30-40, 181-195` | 受控 Popover；`open` 由链面板持有（注释明说是为了让徽标右键打开同一份） |
| `lib/inspector-sections.ts:16-21` | `fx-chain→effects`、`fx-motion→motion`、`fx-sound→sound`（tab 归属由 section id 推导，**新增 section 必须在此登记**） |
| `components/InspectorWorkspace.tsx:48` | 每 kind 记住上次 tab；默认 `kind === 'text' ? 'text' : 'properties'` |

### 1.4 与 team-lead 描述不完全一致、需要纠正的三点

1. **ja/ko/es 根本没有 `effects.badge.*` / `effects.menu.*`**：`Words = Deep<typeof en>` 是**可选深层类型**（`i18n/words.ts`），ja/ko/es 的 `effects` 只写了 `lut/category.keying/keying.color` 三个键。所以"五语键必须对齐"在本仓库的实际含义是"en 是全量、其余可选、缺了回落英文"（`i18n/index.ts:112-116`）。**删这两组键只需改 `en.ts` + `zh-CN.ts`，不要去五个文件里补/删。**
2. **`FxBadgeMenu`（独立菜单组件，`FxBadgeMenu.tsx:87`）没有任何调用方**，是死代码；本次随文件删除。
3. **速度存在两处入口**：`#timing` 的 `SpeedField`（属性页）与 `motion` 变体的 `fixed.speed` 固定卡（运动页，写 `clip.speed`）。这轮**不动**，但它是"变速留位"必须先讲清的前提（§5.4）。

---

## 2. 目标信息架构

### 2.1 图（Mermaid）

```mermaid
flowchart TB
  subgraph TL["时间轴片段（本轮后：无任何 FX 线索）"]
    A1["片段信息条：缩略/名称/时长/速度/转写标记"]
    A2["右键菜单：引用 / 画中画 / 保存 / 工具 / 属性 / 分离音频 —— 无 FX 组"]
  end

  subgraph INSP["检查器（唯一 FX 入口）"]
    T1["属性 properties<br/>#fade 淡入淡出 · #motion 运动 · #timing 变速（位置不变）"]
    T2["效果 effects<br/>#fx-chain 效果栈"]
    T3["运动 motion<br/>#fx-motion 位置/不透明度/速度（固定卡）"]
    T4["声音 sound<br/>#fx-sound 音量/声道/声像（固定卡）"]
  end

  T2 --> B1["预设行 EffectPresetRow"]
  T2 --> B2["效果卡片栈（列表行，可拖拽排序）"]
  B2 --> B3["展开卡：参数 ① → 关键帧菱形 → KeyframeDock ② → CurveEditor ③"]
  T2 --> B4["＋ 添加效果（栈底常驻行）"]
  T2 --> B5["+ 添加效果（标题栏 aside）"]
  B4 --> C["EffectCatalogPanel（搜索/分组/拖拽/悬停预览）"]
  B5 --> C
  C -->|addEffect / addEffectAt| B2

  T1 -.->|未来：速度关键帧落在这里，section id 不变| B3
```

### 2.2 文本树（等价，便于对行号）

```
时间轴片段
├─ 信息条（Timeline.tsx:3869-3886 after change）
│   ├─ 缩略 / 图标 / 题名 / 时长 / 速度文字
│   └─ ✗ FX 徽标（删除）
└─ 右键菜单（ProjectView.timelineMenuExtra）
    ├─ 引用到聊天 / 进入合成画面 / 保存 / 工具 / 属性 / 分离音频
    └─ ✗ FX 组：添加效果、已加效果、音量、声道、声像（删除）

检查器（按 section id 自动分页，见 lib/inspector-sections.ts）
├─ 属性 properties
│   ├─ #fade 淡入淡出
│   ├─ #motion 运动（ClipMotionSection）
│   └─ #timing 变速：SpeedField · TimeRemapField · SpeedCurveField · SourceBar   ← 位置不变
├─ 效果 effects
│   └─ #fx-chain 效果
│        ├─ 预设行（EffectPresetRow）
│        ├─ 效果栈（EffectCard ×n，行高 28px；插入线 ChainSlot 之间）
│        │     └─ 展开体：参数 → 关键帧菱形 → KeyframeDock → CurveEditor
│        └─ ＋ 添加效果（栈底一行，data-fx-add-row）→ EffectCatalogPanel
├─ 运动 motion
│   └─ #fx-motion 固定卡：位置与尺寸 / 不透明度 / 速度
└─ 声音 sound
    └─ #fx-sound 固定卡：音量 / 声道音量 / 声像器
```

---

## 3. 三条已拍板决策的落地映射

| 决策 | 落地动作 | 落点 |
|---|---|---|
| ① 全部片段不再显示 FX 徽标 | 删 `FxBadge` + `fxBadgeFor` + `Timeline.fxBadge` prop 与渲染块 | `FxBadge.tsx`、`ProjectView.tsx:4558-4579, 6162`、`Timeline.tsx:873-877, 1121, 3883-3886, 4234` |
| ② 右键 FX 整组移除 | 删 `FxBadgeMenu.tsx`、`timelineMenuWithFx`（`blockMenuExtra` 直接给 `timelineMenuExtra`）、随之死亡的 `openSound/openEffectCatalog/requestFixedCard` 与三条票 | `ProjectView.tsx:4144-4203, 4513-4556, 6161` |
| ③ 变速与曲线只留位、不回归 | `EffectChainPanel` 只搬 `KeyframeDock`/`CurveEditor` 的**位置**（结构问题，不改逻辑，不改 keyframe 写路径）；`TimingSection` **一行逻辑都不改**，只把 section id 提成常量 | `EffectChainPanel.tsx:400-431`、`FilmInspector.tsx:2165-2166` |

---

## 4. 设计问题逐条回答

### Q1 移除面：哪些整体删、哪些留、有无孤儿

**整体删除（5 个文件）**

1. `components/effects/FxBadge.tsx`
2. `components/effects/FxBadgePopover.tsx`
3. `components/effects/FxBadgeMenu.tsx`
4. `lib/effects/badge-state.ts`
5. `lib/effects/badge-state.test.ts`

**必须保留**

- `EffectCard` / `EffectCatalogPanel` / `EffectAddMenu` / `EffectPresetRow` / `KeyframeDock` / `CurveEditor` / `EffectParamControl` / `CatalogEffectCard`：全部与徽标无关，只有注释里提到"badge"，改注释即可。
- `lib/effects/fixed-mapping.ts` 的 `nonDefaultFixedOf()`：badge 曾是它的读者，现在**没有读者了，但它有测试且是"片段上有哪些非默认内置项"的唯一实现**——保留（删它会连带 `fixed-mapping.test.ts` 与未来"效果总览"的可用资产）。若要进一步瘦身，可作为 P2 后续议题，**本轮不动**。
- `FxActions`（`model.ts:189`）：与徽标无关的历史类型，且未被引用；删它超出本轮范围 → **不动**（在"不做的事"里登记为技术债）。

**孤儿 i18n 键（唯一需要清理的孤儿）**

| 键组 | 使用点 | 处理 |
|---|---|---|
| `effects.badge.none / active / source / disabled / group.{videoFixed,videoStandard,audioFixed,audioStandard,source}` | 仅 `FxBadge.tsx` + `FxBadgePopover.tsx` | 从 `en.ts`、`zh-CN.ts` 删除整块 `badge: {…}` |
| `effects.menu.{add,added,enabled,disabled,edit,volume,channelVolume,panner}` | 仅 `FxBadgeMenu.tsx` | 从 `en.ts`、`zh-CN.ts` 删除整块 `menu: {…}` |

- ja/ko/es **不含**这两组键（见 §1.4-1），无需改动；`Words` 是可选深层类型，删除 en 的键不会引起类型错误。
- 保留 `effects.add.label`（`+` 触发器与新的栈底行共用）、`effects.panel.empty`、`effects.category.*`、`effects.section.*`、`effects.card.*`、`effects.keyframe.*`。
- **不新增任何 i18n 键**（栈底行复用 `effects.add.label`）。

**测试/快照依赖**

- `lib/effects/badge-state.test.ts`：整文件删除（其中 `'a left click opens the effect controls…'` 断言的 `onOpenControls` 行为即将不存在）。
- `lib/effects/audio-fixed.test.ts`：2 条断言必须改（详见 §9 附录）。
- `lib/effects/catalog.test.ts:399-419`：1 条断言必须改（`setCatalogOpen(true)` 计数与"badge 的第二扇门"措辞）。
- `lib/effects/fixed-mapping.test.ts:66`：测试名里有 "badge group"（只测 `nonDefaultFixedOf`，**行为无关**）→ 建议顺手改名 `'only non-default fixed items are listed'`，不改也不红。
- `lib/whats-new.ts:81,213,279,345`：1.0.0 的历史发布说明提到 FX 徽标 → **不改**（历史记录；改写会让 `whats-new.test.ts` 的行数/版本语义失真）。
- `editor/use-film-keyframes.test.ts`、`editor/use-film-curve.test.ts`：**保持绿色**（设计保证 `<KeyframeDock>` / `<CurveEditor>` 的 JSX 仍留在 `EffectChainPanel.tsx`，只是渲染位置变成卡片 footer 的节点）。
- 无 e2e / QA 脚本依赖 `data-fx-badge`（已 grep）。

### Q2 入口替代：检查器里的"显式可发现添加效果"

**结论：两个动作，一个面板。**

1. **标题栏（Section aside）**：保留现有 `EffectAddMenu`，但把文字改为**常显**（去掉 `hidden sm:inline`），即 `[＋] 添加效果`。它是 `aria-haspopup="dialog"` + `aria-expanded`，是 catalogue Popover 的锚点。
2. **效果栈底部常驻一行**（新增，主入口）：

```tsx
/* 效果栈底部：唯一"永远看得见"的添加入口；空链时它就是空态的一部分 */
{variant === 'effects' && !disabled ? (
  <button type="button" data-fx-add-row="" aria-haspopup="dialog" aria-expanded={catalogOpen}
    onClick={() => setCatalogOpen(true)}
    className="flex h-7 items-center justify-center gap-1 rounded-[6px] border border-dashed border-[var(--border)] text-[10.5px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]">
    <Plus size={11} aria-hidden />
    {t('effects.add.label')}
  </button>
) : null}
```

- 位置：`chainBody` 之后、空态文案之前（空链时"空态文案 + 该行"同时出现，文案与按钮互补）。
- 只有 `variant === 'effects'` 有；`motion`/`sound` 是固定项面板，没有"添加"语义（`addableEffectsOf('audio')` 目前为空，音频无标准可加效果，与现状一致）。
- 打开方式复用链面板的 `catalogOpen` 状态 → 与标题栏 `+` 打开**同一个** `EffectCatalogPanel`（同一个 `Popover`，锚点为标题栏 `+`，与徽标右键时代的锚点行为一致，属于已知可接受的轻微偏离）。

**键盘可达性（原徽标 Menu 键路径的替代）**

| 旧路径 | 新路径 |
|---|---|
| Tab 到片段徽标 → `Menu` / `⇧F10` → FX 菜单 | Tab 进入检查器 tablist（`role=tab`，←/→ 切换，见 `InspectorWorkspace.tsx:92-108`）→ 选「效果」→ Tab 到 `+ 添加效果` 或栈底「＋ 添加效果」→ `Enter`/`Space` → catalogue 打开且焦点在搜索框（`EffectCatalogPanel.tsx:210-219` `autoFocus`）→ ↑↓←→ 在瓦片间移动（`walk()`）→ `Enter` 添加 |
| 徽标左键 → 检查器 | 选中片段 → 检查器默认（见 §10 音频默认页建议）→ 切「效果」 |
| 徽标悬停预览五组 | 效果页卡片本身就是清单（不再需要"预览"这份二手信息） |

焦点归还：`closeCatalog()`（`EffectChainPanel.tsx:237-245`）已经会 `requestAnimationFrame` 把焦点交回 `[data-fx-catalog-trigger]`；为栈底行补一个 **opener ref**，关闭时优先还给真正的打开者：

```tsx
const openerRef = React.useRef<HTMLElement | null>(null);
/* 打开：openerRef.current = document.activeElement as HTMLElement | null; setCatalogOpen(true) */
/* closeCatalog 里：openerRef.current?.focus() ?? document.querySelector('[data-fx-catalog-trigger]')?.focus() */
```

> 注意：`catalog.test.ts` 有一条正则盯 `<EffectCatalogPanel open={catalogOpen} onOpen={() => setCatalogOpen(true)}`。**保持这行原样**（标题栏那半仍在 `onOpen` 里 `setCatalogOpen(true)`），只在栈底行的 `onClick` 里记录 opener，即可少改一条测试。

### Q3 专业布局：卡片栈保留 + 层级增强（不改成"列表 + 独立详情"）

**选择：保留卡片栈，做三处增强。** 理由（按权重）：

1. **迁移成本**：`list + 选中项详情`要新写"行组件 + 选中态 + 详情渲染器"，并把拖拽排序、插入线（`ChainSlot`：拖入位置插入）、`revealAdded` 自动展开首字段（`data-fx-param-first`）、固定卡与实例卡混排全部搬一遍 —— 这是 500+ 行的重排，而本轮的命题是"收敛入口"，不是"重做效果控件"。**风险/收益不划算。**
2. **专业软件的实际范式**：Premiere 效果控件、Resolve 检查器、剪映的"效果"页共性都是"**可折叠的条目栈 + 条目内参数 + 参数级关键帧菱形**"；"列表 + 右侧详情"是属性面板/媒体池的模式，不是效果控件模式。卡片栈方向本来就对。
3. **不回归**：决策③要求关键帧曲线保持可用。搬动写路径必然碰 `use-film-keyframes.test.ts` / `use-film-curve.test.ts` 的文本断言。

**三处增强（= 达到"列表 → 参数与关键帧 → 曲线"的层级观感，零新组件）**

| 增强 | 做法 | 复用 |
|---|---|---|
| 卡片即列表行 | `EffectCard` 保持 `h-7` 标题行（名称 + 未知/内置标记 + 拖拽柄 + 开关 + 重置 + 删除），展开才出参数 | 现状即如此 |
| 选中高亮 | `EffectCard` 增可选 `selected?: boolean`：真时根节点加 `data-fx-card-selected=""` + `ring-1 ring-[var(--accent)]`；由面板传 `selected={keySel?.instId === inst.id}`（"正在看它的关键帧/曲线"的那张） | 一个 class + 一个属性 |
| 参数 → 关键帧 → 曲线在**该卡内** | `EffectCard` 增可选 `footer?: React.ReactNode`，渲染在展开体参数之后（`EffectCard.tsx:127-171` 那个 `flex flex-col` 末尾）；面板在 `cardOf()` 里为 `keySel.instId === inst.id` 的卡构造 footer = `KeyframeDock` + `CurveEditor`（JSX 原样搬，守卫 `selectedPoints.length` / `selectedPoint` 不变，改为在 footer 表达式里判断） | 直接搬现有 JSX |

**收益**：曲线不再"悬在面板顶部、不知道属于哪个效果"；不展开的卡不再占曲线/关键帧的空间；顺序天然是"列表 → 参数+关键帧 → 曲线"。

**代价与守护**：卡片折叠时曲线会一起收起（原本常驻顶部）。可接受——写关键帧的菱形就在展开体里，操作时卡片必然是展开的。`use-film-keyframes.test.ts:44` 与 `use-film-curve.test.ts:28` 的正则只看 `EffectChainPanel.tsx` 的文本，**JSX 不搬家到新文件即保持绿色**。

### Q4 变速与曲线留位

**现状（不改）**

- 变速/时间重映射/速度曲线 = `#timing`（`FilmInspector.tsx:2165`）→ 归 `properties` 页（`inspector-sections.ts` 里没有 `timing` 键 → 走默认 `'properties'`）。
- 效果关键帧曲线 = `CurveEditor`（单帧 easing）内联在 `EffectChainPanel`。
- 另有一处重复：`motion` 页的 `fixed.speed` 卡片（`EffectChainPanel.tsx:78` `FIXED_BY_VARIANT.motion`）也写 `clip.speed`。

**本轮的唯一结构动作（=留位，不改行为）**

1. `FilmInspector.tsx`：把 `2165-2166` 的字面量 `id="timing"` 提成文件顶部导出常量并在原处引用：

```ts
/** 变速的 section id：它决定 tab 归属（inspector-sections 走默认 → properties）。搬页只改这里与映射表。 */
export const TIMING_SECTION_ID = 'timing';
```

2. `lib/inspector-sections.ts`：在 `fx-chain/fx-motion/fx-sound` 三行旁加注释，钉死未来扩展的落点：

```ts
/* 变速（#timing）按默认归到 properties。将来若把"速度关键帧"搬进某一页，在这里加
   'fx-speed': 'motion' | 'effects'，并把 FilmInspector.tsx 的 TIMING_SECTION_ID 一起改——
   两处都改才生效，别只改一处（tab 由 section id 推导，见 inspectorTabForSection）。 */
```

3. **组件边界结论（写进代码注释即可，不写代码）**：
   - "速度曲线"未来复用 **`SpeedCurveField`**（整条 curve，已有 `curve / sourceLength / speed / lengthMs / onCommit`），**不要**塞进 `CurveEditor`——`CurveEditor` 的语义是"**单帧**的 easing 手柄"（`point + onEasing`），复用会污染语义。
   - "速度关键帧"的数据应落在 `clip.speedCurve`（已存在，`TimingSection` 已读写）或新增 `clip.speedKeyframes`，走 `commit([{prop:'speedCurve'|…}])` 的既有编辑通道，**不进 `fx.effects` 链**（链是渲染效果，速度是素材时间映射，混链会让导出与预览都错）。
   - 因此**不需要**新增 section id 或 tab，**不会返工**：曲线/关键帧的 UI 已齐（`KeyframeDock`/`CurveEditor`/`SpeedCurveField`），缺的只是"速度的关键帧数据模型"，那是功能轮的事。

**曲线编辑器：常驻还是弹层？→ 常驻（内联），本轮不动。** 理由：`CurveEditor` 是拖拽手柄式编辑器，弹层要另做焦点陷阱 + 焦点归还 + Esc 优先级，与 `Popover`（Esc 在 window capture 阶段消费，见 `EffectCatalogPanel.tsx:184-193` 的注释）会打架；这轮"不新增功能"，弹层没有收益只有风险。

### Q5 风险（详见 §10）

---

## 5. 精确改动清单（文件 → 改什么 → 为什么）

> 行号基于当前工作树；改过的行会漂移，请以"锚点文本"为准。

### 5.1 删除（5）

| 文件 | 原因 |
|---|---|
| `ui/src/components/effects/FxBadge.tsx` | 决策① |
| `ui/src/components/effects/FxBadgePopover.tsx` | 只被 `FxBadge` 使用 |
| `ui/src/components/effects/FxBadgeMenu.tsx` | 决策②（且独立菜单组件本就无调用方） |
| `ui/src/lib/effects/badge-state.ts` | 只被上面三者与 `index.ts` 再导出 |
| `ui/src/lib/effects/badge-state.test.ts` | 断言对象消失 |

### 5.2 修改（12）

#### (1) `ui/src/components/ProjectView.tsx`

| 位置（锚点） | 改动 | 为什么 |
|---|---|---|
| `178-179` import `FxBadge` / `fxBadgeMenuEntries` | 删两行 | 文件已删 |
| `174` `import { canAddEffectTo, chainHasKeyframes, chainOf, FIXED_IDS, notesAcross }` | 去掉 `FIXED_IDS` | 唯一使用点是 `openSound`；`noUnusedLocals: true` 会报错 |
| `38` `import { filmClipHeard, … }` | 去掉 `filmClipHeard` | 唯一使用点 `4520` 随删除消失；`noUnusedLocals` 会报错 |
| `4144-4155` `openEffectCatalog` + 注释 | 整段删除（注释里 `/* … */  const catalogTicket` 挤在同一行，一并清掉） | 唯一调用方是徽标右键 `onOpenCatalog`；删除后无人口渴 → 通道整体消失（见 §4 Q1 结论） |
| `4147` `catalogAsk` state、`4146` `catalogTicket` ref | 删除 | 同上 |
| `4158-4165` `revealTicket/revealAsk/requestReveal` | **保留** | `dropEffectOnClip`（效果拖到时间轴片段）仍在用（`4221`） |
| `4166-4175` `fixedTicket/fixedAsk/requestFixedCard` | 删除 + 注释 | 唯一调用方 `openSound` 消失 |
| `4176-4203` `fxActions` 里 `catalogOpen/catalogOpened/fixedReveal/fixedRevealed` 四项 | 删除（依赖数组同步去掉 `catalogAsk, fixedAsk`） | 类型上会跟着 `FxPanelActions` 一起消失 |
| `4513-4556` `timelineMenuWithFx` | 整段删除；`fxClipOf`/`openSection` 等若因此变孤儿再单独判断（`fxClipOf` 仍被 `dropEffectOnClip` 用；`openSection` 仍被 `4219` 用 → 均保留） | 决策② |
| `4558-4579` `fxBadgeFor` | 整段删除 | 决策① |
| `6161` `blockMenuExtra={timelineMenuWithFx}` | 改为 `blockMenuExtra={timelineMenuExtra}` | 右键 FX 组消失后不再需要包装函数 |
| `6162` `fxBadge={fxBadgeFor}` | 删除该 prop | 决策① |
| `4501` `timelineMenuExtra` 的 `extra` 形参 | 保留（默认 `[]`，没人传也无副作用） | 少改一处，降低 diff 风险 |

#### (2) `ui/src/components/Timeline.tsx`

| 位置 | 改动 |
|---|---|
| `873-877` | 删除 `fxBadge?` 属性 + 其 5 行 JSDoc |
| `1121` | 解构里删 `fxBadge,` |
| `3883-3886` | 删除 `{fxBadge ? fxBadge(block, {…}) : null}` 块（注意上方 `speeding` 速度文字保留） |
| `4234` | `useMemo` 依赖数组里删 `fxBadge`（不删会因变量未定义而 TS 报错） |

> `volumeLine` / `floating` / `drag.preview` 仍被别处使用，不动（`volumeLine` 见 `4103`）。

#### (3) `ui/src/components/effects/EffectChainPanel.tsx`

| 位置 | 改动 | 为什么 |
|---|---|---|
| 文件头注释 `1-8` | 删掉"the FX badge's right-click menu can open the very same catalogue"一句，改为"栈底一行与标题栏 `+` 打开同一份 catalogue" | 注释不能撒谎 |
| `52-68` `FxPanelActions` | 删除 `catalogOpen / catalogOpened / fixedReveal / fixedRevealed` 四个字段与其注释块；保留 `revealLast / revealLastDone`（注释改为"效果拖到时间轴片段上，请求展开刚加的那张卡"） | 决策②连带 |
| `315-322` | 删除兑现 `catalogAsk` 的 effect | 无人再发这张票 |
| `332-342` | 删除兑现 `fixedAsk` 的 effect | 同上 |
| `408-420` | 把 `KeyframeDock` 与 `CurveEditor` 的 JSX **搬进** `cardOf()` 构造的 `footer`（文本原样，只改位置与守卫写法） | Q3 层级 |
| `363-384` `cardOf` | 增 `selected={keySel?.instId === inst.id}` 与 `{...(showKeyframeArea ? { footer: keyframeArea } : {})}` | Q3 |
| `400-431` 渲染 | 在 `chainBody` 之后插入"栈底 ＋ 添加效果"行（`data-fx-add-row`）；`catalogOpen` 打开时记录 `openerRef` | Q2 |
| `237-245` `closeCatalog` | 焦点优先还给 `openerRef.current`，回退到 `[data-fx-catalog-trigger]` | 键盘可达性 |
| `283-300` `openCard` / `302-313` `revealAdded` | 不动 | 加效果后自动展开首字段必须保住 |

#### (4) `ui/src/components/effects/EffectCard.tsx`

- 入参增 `selected?: boolean`、`footer?: React.ReactNode`。
- 根 `div`：`className` 追加 `${selected ? 'ring-1 ring-[var(--accent)]' : ''}`，并加 `{...(selected ? { 'data-fx-card-selected': '' } : {})}`。
- 展开体 `EffectCard.tsx:127-171` 的参数容器末尾渲染 `{footer}`。
- 注释补一句"footer 是这张卡自己的关键帧条与曲线编辑器（面板构造）"。

#### (5) `ui/src/components/effects/EffectAddMenu.tsx`

- `<span className="hidden sm:inline">` → `<span className="truncate">`（文字常显，窄面板才靠 `truncate` 兜底）。
- 注释删"E-08"以外关于徽标第二扇门的叙述（若有）。

#### (6) `ui/src/components/effects/EffectCatalogPanel.tsx`

- **仅注释**：`33` `Controlled from the chain panel so the badge's menu can open it too.` → `Controlled from the chain panel: the header + and the stack's add row open the same catalogue.`；`36-39` 同理。
- 代码零改动（避免碰 `catalog.test.ts:407-414` 的正则）。

#### (7) `ui/src/lib/effects/index.ts`

- `10-11` 的再导出列表去掉 `FxBadgeTab`。
- `45` 整行删除（`export type { FxBadgeState, … }`）。
- `46` 整行删除（`export { hasSourceEffect, enabledEffectCount, badgeStateOf, badgeInfoOf }`）。

#### (8) `ui/src/lib/effects/model.ts`

- `184-186` 删除 `/** Inspector destination of an FX badge item. */ export type FxBadgeTab = …`。
- `FxActions`（`189+`）**保留**（见"不做的事"）。

#### (9) `ui/src/i18n/en.ts`

- 删 `effects.badge: {…}`（`en.ts:3886` 起，约 13 行）与 `effects.menu: {…}`（`en.ts:3899` 起，约 9 行）两块。
- `effects.panel.empty`（`en.ts:3933`）：`'No effects yet. Add one with +.'` → `'No effects yet.'`（`+` 已不是唯一入口，栈底行就在下面）。

#### (10) `ui/src/i18n/zh-CN.ts`

- 对称删除 `badge: {…}`（`zh-CN.ts:3884` 起，约 13 行）与 `menu: {…}`（`zh-CN.ts:3897` 起，约 11 行）。
- `effects.panel.empty`（`zh-CN.ts:3931`）：`'还没有效果，点 + 添加。'` → `'还没有效果。'`。

> **不要**动 ja/ko/es（它们从未有这组键，`Words` 是可选深层类型）。

#### (11) `ui/src/components/FilmInspector.tsx`

- 顶部导出 `TIMING_SECTION_ID = 'timing'`；`2166` 用常量替换字面量。逻辑零改动。

#### (12) `ui/src/lib/inspector-sections.ts`

- 在 `fx-chain/fx-motion/fx-sound` 三行后加"速度若搬家改这里 + `TIMING_SECTION_ID`"的注释（见 §4 Q4 代码块）。

### 5.3 测试文件改动（3）

| 文件 | 改动 |
|---|---|
| `lib/effects/audio-fixed.test.ts` | 删 `test('the badge menu offers channel volume and panner…')`（`28-35`）整条；`test('the menu’s three items reach the same panel…')`（`37-46`）整条删除；`test('the sound panel draws all three audio items…')`（`20-26`）删后两条 `assert.match`（`if (variant !== 'sound' \|\| !fixedAsk` 与 `actions.fixedRevealed?.(fixedAsk.nonce)`），保留 `FIXED_BY_VARIANT.sound` 那条；`81-91` `'the audio items are offered only where there is a sound to place'` 删 `ProjectView` 的 `heard`/`...(heard ? {` 两条断言，保留 `filmClipHeard` 的 4 条纯函数断言 |
| `lib/effects/catalog.test.ts` | `399-419`：测试名 `the '+' and the badge request both open the catalogue` → `the header + and the stack add row both open the catalogue`；保留 panel 三条断言；`setCatalogOpen(true)` 计数断言 `>= 2` 保留（标题栏 1 + 栈底行 1）但**注释改写**为"两个入口 + 同一状态"；`assert.ok(chain.includes('<EffectCatalogPanel'))` 保留 |
| `lib/effects/badge-state.test.ts` | 整文件删除 |

> 建议**新增**两条断言（同风格，文本式，防回归）：`EffectChainPanel.tsx` 含 `data-fx-add-row`；`Timeline.tsx` 不含 `fxBadge` 且 `ProjectView.tsx` 不含 `FxBadge`。

---

## 6. 分步任务列表（有序，标依赖）

### T01 —— 移除徽标体系、右键 FX 组与两条外部请求通道（P0）

- **依赖**：无
- **文件（15）**：删 `FxBadge.tsx`、`FxBadgePopover.tsx`、`FxBadgeMenu.tsx`、`badge-state.ts`、`badge-state.test.ts`；改 `ProjectView.tsx`、`Timeline.tsx`、`EffectChainPanel.tsx`（仅”删两条 effect + 四字段”）、`lib/effects/index.ts`、`lib/effects/model.ts`、`i18n/en.ts`、`i18n/zh-CN.ts`、`lib/effects/audio-fixed.test.ts`、`lib/effects/catalog.test.ts`（措辞/计数）、`lib/effects/fixed-mapping.test.ts`（测试改名，可选）
- **独立验证**：`cd packages/openfilm && npx tsc -p studio/ui` 通过；`node --test studio/ui/src/lib/effects/*.test.ts` 全绿；`node --test studio/ui/src/editor/*.test.ts` 全绿；`grep -rn "FxBadge\|fxBadge\|effects.badge\|effects.menu\|badge-state" packages/openfilm/studio/ui/src` 无命中（除已删文件）
- **注意**：`noUnusedLocals`/`noUnusedParameters` 会把漏删的 `FIXED_IDS`、`filmClipHeard`、`requests` 直接判红——这是这一步最好用的验收器

### T02 —— 检查器显式添加入口 + 效果栈层级（P0）

- **依赖**：T01
- **文件（4）**：`EffectChainPanel.tsx`（栈底行、openerRef、footer 组装、selected 传递）、`EffectCard.tsx`（`selected`/`footer`）、`EffectAddMenu.tsx`（文字常显）、`EffectCatalogPanel.tsx`（注释）+ `catalog.test.ts` 新增断言
- **独立验证**：`npx tsc -p studio/ui`；`node --test studio/ui/src/editor/use-film-keyframes.test.ts studio/ui/src/editor/use-film-curve.test.ts studio/ui/src/lib/effects/catalog.test.ts` 全绿；手工：空链片段 → 效果页有「＋ 添加效果」；加一个效果 → 卡片自动展开且光标进首字段；点某参数菱形 → 该卡内出现关键帧条；点帧 → 曲线出现

### T03 —— 变速留位与音频默认页（P1）

- **依赖**：T01
- **文件（3-4）**：`FilmInspector.tsx`（`TIMING_SECTION_ID`）、`lib/inspector-sections.ts`（注释）、`InspectorWorkspace.tsx`（音频 kind 默认 `sound` 页，见 §10 建议 R2）
- **独立验证**：`npx tsc -p studio/ui`；行为不变（`#timing` 仍在属性页、变速三件套仍可用）；音频片段被选中时检查器落在「声音」页
- **可裁剪**：若团队判定"默认页变更"超范围，只做前两个文件的常量与注释，本条降级为纯留位

### T04 —— 全量验收与孤儿复核（P0，门禁）

- **依赖**：T01、T02、（T03 可并行）
- **文件**：无源码改动；产出验收记录（本文件 §8 的勾选表）
- **独立验证**：`cd packages/openfilm && npx tsc -p studio/server && npx tsc -p studio/ui`；`npm test`（该包会跑 `src/ studio/ studio/ui/src/{editor,lib,lib/chart,lib/effects,components}/**/*.test.ts`）；手工清单见 §8

依赖图：

```mermaid
graph LR
  T01["T01 移除面（15 文件）"] --> T02["T02 入口与布局（4 文件）"]
  T01 --> T03["T03 变速留位（3 文件）"]
  T02 --> T04["T04 全量验收（门禁）"]
  T03 --> T04
```

---

## 7. 不做的事（明确划出边界）

1. **不改 `EffectCard` 的交互模型**：不加"一次只展开一张"的手风琴（PPro/Resolve 也是多开），不改拖拽/插入线。
2. **不重写效果栈为"列表 + 右侧详情"**（§4 Q3 理由）。
3. **不加"效果数量"角标到 tab / 时间轴**：属于新 UI 元素，若要做另开一轮（可做在 `InspectorWorkspace` tab 上，`data-inspector-tab="effects"` 加一个 `<span>`，成本低但会碰 tab 样式）。
4. **不动 `motion` 页的 `fixed.speed` 卡与 `#timing` 的速度重复**（§1.4-3）：这是既存的信息重复，收敛它要产品决策（合并到哪一页），本轮只登记。
5. **不动 `FxActions`（`model.ts:189`）**：未被引用的历史类型，删除会扩大 diff；登记为技术债。
6. **不删 `nonDefaultFixedOf()`**：仍有测试与未来价值（§4 Q1）。
7. **不改 `lib/whats-new.ts`**：历史发布说明。
8. **不改 `TimingSection` 的任何逻辑**（只改 section id 常量）。
9. **不给音频新增可添加效果**（`addableEffectsOf('sound')` 为空是现状，音频效果走 `AudioFxChain`，与本功能无关）。
10. **不提交 git**（按团队约束）。

---

## 8. 验收标准（QA 可照做，逐条可执行）

### 8.1 静态（终端）

```bash
cd /d/HHAiStudio-source-exec/packages/openfilm
npx tsc -p studio/server          # 必须 0 error
npx tsc -p studio/ui              # 必须 0 error（strict + noUnusedLocals）
npm test                          # 必须全绿
```

```bash
# 孤儿复核：以下命令必须"无输出"
grep -rn "FxBadge\|fxBadge\|badge-state\|badgeInfoOf\|badgeStateOf\|enabledEffectCount\|FxBadgeTab" \
  packages/openfilm/studio/ui/src
grep -rn "effects\.badge\.\|effects\.menu\." packages/openfilm/studio/ui/src
grep -rn "catalogOpened\|fixedRevealed\|requestFixedCard\|openEffectCatalog" \
  packages/openfilm/studio/ui/src
# 且以下必须存在
grep -rn "data-fx-add-row" packages/openfilm/studio/ui/src/components/effects/EffectChainPanel.tsx
grep -rn "TIMING_SECTION_ID" packages/openfilm/studio/ui/src/components/FilmInspector.tsx
```

### 8.2 时间轴（UI 手工）

| # | 操作 | 期望 |
|---|---|---|
| 1 | 载入任一工程，看全部片段信息条（视频/音频/图片/页面/文字） | **没有任何 `FX` 字样或徽标**；名称、时长、速度文字、转写标记照旧 |
| 2 | 片段（带效果）悬停 / 左键单击 | 无任何弹层、无跳转 |
| 3 | 右键片段 | 菜单里**没有**"添加效果/已加效果/音量/声道音量/声像器"；"引用到聊天/进入合成画面/保存/工具/属性/分离音频"仍在 |
| 4 | 拖动片段、拖音量线、速度手柄拖动中 | 与改动前一致（徽标曾抑制手势，现在无徽标也不应有残留空白/抖动） |
| 5 | 键盘：Tab 到片段 → `Shift+F10` | 弹片段菜单，且其中无 FX 条目 |

### 8.3 检查器入口（UI 手工）

| # | 操作 | 期望 |
|---|---|---|
| 6 | 选中视频片段 → 检查器「效果」页 | 标题栏有 `＋ 添加效果`（**带文字**，不只图标）；栈底有虚线行「＋ 添加效果」 |
| 7 | 空链状态 | 出现「暂无效果。」+ 栈底添加行；点击行 → 效果库打开且光标在搜索框 |
| 8 | 在效果库搜索 `bright` / 中文「亮度」 | 都能命中（现有能力，不回归） |
| 9 | 添加一个效果 | 卡片出现并**自动展开**、光标落在第一个参数输入框；一条 undo 可撤销 |
| 10 | 纯键盘：Tab→检查器 tab（←/→ 到「效果」）→Tab 到添加按钮→Enter | 效果库打开；Esc 关闭后**焦点回到刚才那个按钮** |
| 11 | 拖效果库瓦片到两张卡之间的插入线 | 在该位置插入（`data-fx-slot` 高亮），一条 undo |
| 12 | 拖效果库瓦片到时间轴片段 | 追加到最后并展开该卡（`revealLast` 通道未受影响） |

### 8.4 关键帧与曲线（防回归，最重要）

| # | 操作 | 期望 |
|---|---|---|
| 13 | 展开一个效果 → 点某参数旁的菱形 | 该参数出现关键帧；**关键帧条出现在这张卡片内**（不是面板顶部）；卡片带 `data-fx-card-selected` 高亮 |
| 14 | 播放头移到别处再改该参数 | 写新帧（不是改静态值），预览与导出随时间变化（原 E-13 行为） |
| 15 | 点关键帧条上的一个帧 | 出现曲线编辑器；拖手柄 → 预览变化；一条 undo |
| 16 | Alt+点 / 右键关键帧条上的帧 | 删除该帧 |
| 17 | 折叠该卡片 | 关键帧条与曲线一并收起；再展开仍在 |
| 18 | 多效果链 | 拖拽排序、开关、重置、删除逐项可用；固定卡（运动页/声音页）不可拖、无删除 |

### 8.5 变速（防回归）

| # | 操作 | 期望 |
|---|---|---|
| 19 | 视频片段 → 属性页「变速」 | `SpeedField` / 时间重映射 / `SpeedCurveField` / 源素材条全部可用，与改动前逐像素一致 |
| 20 | 改速度 / 拖速度曲线 | 片段长度或曲线即时变化，sound 不变调；一条 undo |
| 21 | 音频片段被选中 | 检查器落在「声音」页（若采纳 §10-R2）；音量/声道/声像三张卡可用，音量+淡入淡出仍在 `#sound` |

### 8.6 i18n

| # | 检查 | 期望 |
|---|---|---|
| 22 | 中/英切换，检查效果页与时间轴 | 无 `effects.badge.*` / `effects.menu.*` 字样漏出（`t()` 未命中会回显键名，肉眼可查） |
| 23 | 日/韩/西 | 效果页新增行显示英文回落（`Add effect`），不出现键名 |
| 24 | `grep` 确认 en/zh-CN 的 `effects` 对象里没有 `badge:` / `menu:` | 无 |

---

## 9. 附录：测试改动逐条（照抄即可）

**删除**
- `lib/effects/badge-state.test.ts`（整文件）

**`lib/effects/audio-fixed.test.ts`**
- 删 `test('the badge menu offers channel volume and panner, only for a clip with a sound', …)`（28-35）
- 删 `test('the menu’s three items reach the same panel, through the actions object', …)`（37-46）
- `test('the sound panel draws all three audio items…')`：保留第一条 `assert.match(panel, /sound: \[FIXED_IDS\.volume, FIXED_IDS\.channelVolume, FIXED_IDS\.panner\]/)`，删后两条（`fixedAsk` / `fixedRevealed`）
- `test('the audio items are offered only where there is a sound to place')`：保留 `filmClipHeard` 的 4 条断言与 `FIXED_IDS` 相关断言，删 `ProjectView` 的 `const heard = filmClipHeard(` 与 `...(heard ? {` 两条

**`lib/effects/catalog.test.ts`**
- 测试名与注释改写为"标题栏 `+` 与栈底添加行都打开同一份 catalogue"
- `assert.ok((chain.match(/setCatalogOpen\(true\)/g) ?? []).length >= 2, …)` 保留（两个入口各 1）
- 其余 4 条保留
- **新增**：`assert.match(chain, /data-fx-add-row/)`、`assert.doesNotMatch(timeline, /fxBadge/)`、`assert.doesNotMatch(view, /<FxBadge/)`

**`editor/use-film-keyframes.test.ts` / `editor/use-film-curve.test.ts`**
- **不改**。若产生红：说明把 `<KeyframeDock>` / `<CurveEditor>` 的 JSX 搬出了 `EffectChainPanel.tsx`，请搬回来（在面板里构造 footer 节点）。

---

## 10. 风险与对策

| # | 风险 | 影响 | 对策 |
|---|---|---|---|
| R1 | **可发现性下降**：时间轴再无 FX 线索，右键也再无 FX | 老用户找不到效果；新用户不知道有"效果"页 | (a) 效果页**永远存在**（`EffectChainPanel` 无条件渲染 `#fx-chain` section，空链也有 tab），(b) 栈底常驻「＋ 添加效果」+ 标题栏带文字 `+`，(c) `effects.panel.empty` 改为"暂无效果。"紧挨添加行，(d) 若要更强提示，P2 可在 tab 上加数量角标（本轮不做） |
| R2 | **音频片段丢失捷径**：音量/声道/声像原本右键直达，现在要"选中片段 → 切到声音页" | 混音操作变慢 | **建议**（T03，可裁剪）：`InspectorWorkspace.tsx:48` 默认页改为 `kind === 'text' ? 'text' : kind === 'audio' ? 'sound' : 'properties'`，让音频片段一选中就落在声音页。副作用：改变默认落地页（`rememberedTabs` 仍优先，第二次起按记忆），风险低；不加则需在发布说明里明确告知 |
| R3 | **`Timeline` props 契约变更** | 其他调用方编译失败 | 已核实 `Timeline` 唯一调用方是 `ProjectView`（`<Timeline` 与 import 全仓仅一处），无第三方影响 |
| R4 | **文本式测试连锁红** | CI 红 | §9 给了逐条改法；两条"绝不能碰"的曲线/关键帧测试已用"JSX 留在面板"的设计保住 |
| R5 | **`noUnusedLocals` 漏删** | typecheck 红 | 这正好是免费验收：`FIXED_IDS`、`filmClipHeard`、`fxBadge`、`catalogAsk`、`fixedAsk`、`openEffectCatalog` 都会直接报错 |
| R6 | **焦点归还错位**（栈底行打开却把焦点还给标题栏 `+`） | 键盘用户迷惑 | `openerRef` 记录 `document.activeElement`，`closeCatalog` 优先还给它 |
| R7 | **曲线随卡片折叠消失**（行为变化） | 有人习惯了"顶部常驻" | 写关键帧的菱形在展开体内，操作时必然展开；如收到反馈可做"折叠时保留在栈顶"的混合方案（不在本轮） |
| R8 | **误删 `revealLast` 通道** | 拖效果到时间轴后卡片不展开 | 明确保留（`ProjectView.dropEffectOnClip` 是唯一生产者，`EffectChainPanel:325-330` 是消费者） |
| R9 | i18n 五语"对齐"误解 | 有人往 ja/ko/es 补键或删键 | §1.4-1 已用 `words.ts` 的类型证明"可选回落"，并在 §5.2-(10) 写明**只动 en/zh-CN** |
| R10 | 折叠状态 localStorage 遗留 `timing`/`fx-chain` 键 | 无影响 | 键名不变，无需迁移 |

---

## 11. 与 team-lead 描述不一致处的订正（供复核）

| 你的描述 | 核实结果 |
|---|---|
| "FxBadgeMenu.tsx …左键跳检查器，右键/菜单键开 FxBadgeMenu 内容" | 正确；补充：`FxBadgeMenu`（独立菜单组件）**无调用方**，只有 `fxBadgeMenuEntries()` 被用 |
| "i18n 五语…键必须对齐" | 实际是"en 全量 + 其余可选回落"（`Words = Deep<typeof en>`，全部可选）；这两组键只存在于 en/zh-CN |
| "ProjectView 约 4515-4552 行" | 实测 `4513-4556`；`fxBadgeFor` 在 `4558-4579`；Timeline 调用在 `6161-6162` |
| "FilmInspector 约 1920-1924 渲染三变体" | 实测 `1915-1927`（`1920` sound / `1923` motion / `1924` effects） |
| "TimingSection 含 speed、SpeedCurveField、time remap" | 正确（`2043` 起，Section `id="timing"` 在 `2165-2166`）；补充：变速归「属性」页（tab 由 section id 默认推导），且 `motion` 页另有 `fixed.speed` 卡重复写 `clip.speed` |
| "`FxPanelActions.catalogOpen` 是给徽标右键用的" | 正确；`fixedReveal` 同样只服务徽标菜单。**结论：两者整体删除**，`revealLast` 保留 |
