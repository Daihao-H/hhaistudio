# 任务包 T3 · 隐藏画布功能（只隐藏 UI 入口，保留后端与代码）

> **给执行 agent 的话**：本文件是完整任务说明，**不需要任何额外上下文**。所有事实、行号、代码片段均已核对当前仓库状态。直接按步骤执行即可。
>
> 仓库根：`D:\HHAiStudio`　源仓：`D:\HAIStudio\Openfilm1`（**只读，禁止修改**）
> 任务独立性与并行关系：本任务与 T1（下线外链）、T2（音效库 / AI 生成）**无任何文件交集**，可完全并行。

---

## 0. 任务目标

让用户在**当前版本里完全看不到、也用不到「画布（Canvas）」功能**，但**代码与后端能力全部保留**，便于将来恢复。

**已定的口径（不要再问，按这个做）**：
- 只隐藏**前端 UI 入口**
- 后端路由、`canvas*.mjs` 服务端逻辑、agent 的 `openfilm/canvas` skill、CLI 的 `openfilm canvas`、`components/canvas/*` 与 `lib/canvas-*.ts` 源码 **一律保留不动**

---

## 1. 现状事实（已核对，逐行确认过）

「画布」是这个应用的第二工作区，与「剪辑」并列。所有可达入口如下：

### 入口 1：工具栏切换按钮 ✅ 必改

`packages/openfilm/studio/ui/src/components/ProjectView.tsx` 第 4591–4598 行：
```tsx
              {/* the edit or the canvas, in the panes' place: the one shown, its icon and name, and a click for the other */}
              <Tooltip label={[t(canvasOpen ? 'canvas.toEdit' : 'canvas.toCanvas'), keyHint('work-mode')].filter(Boolean).join(' · ')} side="bottom">
                <button type="button" aria-label={t(canvasOpen ? 'canvas.toEdit' : 'canvas.toCanvas')} data-work-mode={canvasOpen ? 'canvas' : 'edit'} disabled={Boolean(layoutDraft.draft)} onClick={() => setCanvasOpen(!canvasOpen)}
                  className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md bg-[var(--bg-hover)] px-2.5 text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-pressed)]">
                  {canvasOpen ? <Workflow size={14} /> : <Scissors size={14} />}
                  {t(canvasOpen ? 'canvas.title' : 'canvas.editTitle')}
                </button>
              </Tooltip>
```

### 入口 2：⌘E / Ctrl+E 快捷键 ✅ 必改（两处）

**2a. 快捷键表**：`packages/openfilm/studio/ui/src/lib/keymap.ts` 第 85 行（在 `ACTIONS` 数组里，紧跟第 84 行的 `{ id: 'refer', tab: 'other', keys: ['mod+l'] },`）：
```ts
  { id: 'work-mode', tab: 'other', keys: ['mod+e'] },
```
> 这一项必须处理，否则设置面板的「键盘快捷键」页仍会列出「在剪辑和画布之间切换」，而且 `ActionId` 类型里仍有 `work-mode`。

**2b. 键盘处理器**：`ProjectView.tsx` 第 507–521 行：
```tsx
  /* the edit or the canvas, from either (keymap `work-mode`, ⌘E): not while typing, nor over a dialog */
  const workModeRef = React.useRef(() => {});
  workModeRef.current = () => setCanvasOpen(!canvasOpen);
  React.useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.repeat || keyAction(event) !== 'work-mode' || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return;
      /* a dialog of the canvas's open (a redraw, a library): it has the keys until it closes */
      if (document.querySelector('[data-studio-canvas] [role="dialog"]')) return;
      event.preventDefault();
      workModeRef.current();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
```

> 注意 `workModeRef.current` 在第 509 行被赋值、第 517 行被调用。如果把 `ACTIONS` 里的 `work-mode` 删掉，`keyAction(event) !== 'work-mode'` 这个比较会变成 TS 类型错误（`'work-mode'` 不再是合法的 `ActionId`）——**两处必须一起改**。

### 入口 3：agent 事件自动打开 ✅ 必改

`ProjectView.tsx` 第 482–483 行：
```tsx
  /* what an agent lays out on the canvas (`openfilm canvas apply`) is shown: the canvas opens on it */
  React.useEffect(() => projectEvents(projectId, (event) => { if (event.type === 'canvas') setCanvasOpen(true); }), [projectId, setCanvasOpen]);
```
> 后端 `openfilm canvas apply` 落盘后会发 `type: 'canvas'` 事件，前端据此自动切到画布。这是「agent 把画布拽出来」的路径。

### 入口 4：chat 引用节点打开画布 ✅ 必改

`ProjectView.tsx` 第 3011 行：
```tsx
    if (command.type === 'show-node' && typeof command.id === 'string') { setCanvasOpen(true); setCanvasFocus({ id: command.id, n: Date.now() }); return; }
```

### 入口 5：示例库的画布预览 ✅ 必改

`packages/openfilm/studio/ui/src/components/ExamplesGallery.tsx`
- 第 19–20 行（懒加载声明）：
  ```tsx
  /* an example's canvas, only looked at: the board's code is loaded when one is shown */
  const CanvasPreview = React.lazy(() => import('./canvas/CanvasView').then((m) => ({ default: m.CanvasPreview })));
  ```
- 第 289–299 行（渲染）：
  ```tsx
          {showCanvas ? (
            <div className="relative aspect-video overflow-hidden rounded-[12px] bg-[var(--bg-panel)] ring-1 ring-[var(--border)]">
              <React.Suspense fallback={null}><CanvasPreview doc={board} fileUrl={fileUrl} /></React.Suspense>
            </div>
          ) : (
            <div className="relative aspect-video overflow-hidden rounded-[12px] bg-black ring-1 ring-[var(--border)]">
              {example.video ? <video ref={video} src={example.video} poster={example.poster ?? undefined} controls playsInline className="absolute inset-0 h-full w-full object-contain" />
                : <Picture example={example} playing={false} fit="contain" />}
            </div>
          )}
          {showCanvas ? <p className="mt-1.5 text-[11.5px] text-[var(--text-faint)]">{t('gallery.canvasHint')}</p> : null}
  ```
  > `showCanvas` 决定显示画布预览还是视频。隐藏后 `showCanvas` 应恒为 false（或删掉该分支），`gallery.canvasHint` 那行提示文字也不该再出现。

- 另有 `onUseCanvas` 回调（把示例画布铺到当前项目）在 `ProjectView.tsx` 第 5028–5034 行：
  ```tsx
        onUseCanvas={(example) => {
          setProjectsOpen(false);
          void api.exampleCanvasInto(projectId, example.id).then((raw) => {
            setCanvasOpen(true);
            setCanvasInsert({ doc: readCanvasDoc(raw), n: Date.now() });
            toast.show(t('canvas.exampleCopied').replace('{folder}', `assets/examples/${example.id}/`));
          }, (e: unknown) => toast.showError(e instanceof Error ? e.message : String(e)));
        }} />
  ```
  > 这是「示例库 → 铺到本项目 → 打开画布」的路径，也属入口 5 的一部分。

### 暗面 A：localStorage 记忆（**必须处理**）

`ProjectView.tsx` 第 188–192 行：
```tsx
/* the canvas beside the edit: its code and fitted layout are warmed while the edit is in use */
const CanvasView = React.lazy(loadCanvas);
/** whether a project shows its canvas, kept on this computer by project */
const CANVAS_KEY = 'openfilm.canvas.open';
const canvasShown = (projectId: string) => { try { return localStorage.getItem(`${CANVAS_KEY}:${projectId}`) === '1'; } catch { return false; } };
```

第 467 行（state 初值）：
```tsx
  const [canvasOpen, setCanvasOpenState] = React.useState(() => canvasShown(projectId));
```

第 475–481 行（写回 localStorage）：
```tsx
  React.useEffect(() => { setCanvasOpenState(canvasShown(projectId)); }, [projectId]);
  const setCanvasOpen = React.useCallback((open: boolean) => {
    if (layoutEditingRef.current) return;
    if (open) pauseRef.current();
    setCanvasOpenState(open);
    try { localStorage.setItem(`${CANVAS_KEY}:${projectId}`, open ? '1' : '0'); } catch { /* for this launch only */ }
  }, [projectId]);
```

第 485–487 行（`canvasKept`）：
```tsx
  /* warmed in place, then kept hidden under the edit: opening it never reloads or refits the same board */
  const [canvasKept, setCanvasKept] = React.useState(canvasOpen);
  React.useEffect(() => { if (canvasOpen) setCanvasKept(true); }, [canvasOpen]);
  React.useEffect(() => { setCanvasKept(canvasShown(projectId)); }, [projectId]);
```

> **只藏按钮不够**：如果用户之前打开过画布（localStorage 里存着 `'1'`），下次进项目仍会自动打开。**必须让 `canvasOpen` 恒为 false**。

### 暗面 B：URL 参数 ⚠️ **重要澄清**

`packages/openfilm/studio/ui/src/components/canvas/CanvasView.tsx` 第 134–136 行：
```tsx
  /* which of the project's boards is shown (a link's ?canvas=, else the one shown last here), and how */
  const [boards, setBoards] = React.useState<CanvasBoard[]>([{ id: MAIN_BOARD, nodes: 0 }]);
  const [boardId, setBoardId] = React.useState(() => new URLSearchParams(window.location.search).get('canvas') ?? lastBoard(projectId));
```

> **`?canvas=` 参数的作用是「选哪一块板」，不是「打开画布」。** 它只在 `<CanvasView>` 已经渲染时才起作用。
>
> 因此：**只要不渲染 `<CanvasView>`（暗面 C），`?canvas=` 就自动失效**，不需要额外处理这个参数。
>
> 但为了保险，仍然建议在 `ProjectView` 的入口处确认一下 `window.location.search` 里没有 `canvas` 参数时不会被别处用来触发打开——经核对，`ProjectView` 里**没有**其它读 `?canvas=` 的地方。

### 暗面 C：画布容器仍挂载（**必须处理**）

`ProjectView.tsx` 第 4999–5016 行：
```tsx
          {/* the canvas in the panes' place: they stay laid out as they were, hidden under it; the gaps round it are the
              panes' lines (the one under the top bar, the one by the chat) */}
          {canvasKept || canvasOpen ? (
            /* hidden with opacity too: the canvas's library writes `visibility: visible` on each of its nodes */
            <div data-workspace-canvas className="relative z-[2] flex min-h-0 min-w-0 bg-[var(--dock-line)]" aria-hidden={!canvasOpen} inert={!canvasOpen}
              style={{ gridArea: 'main', paddingTop: DOCK_GAP, ...(canvasFree ? null : insetStyle(canvasDock)), ...freeStyle('canvas'), ...(canvasOpen ? null : { visibility: 'hidden', opacity: 0, zIndex: 0 }) }}>
              <div className="relative min-h-0 min-w-0 flex-1 bg-[var(--bg-panel)]">
                <LoadBoundary title={t('canvas.loadFailed')} action={t('canvas.reload')}>
                  <React.Suspense fallback={<CanvasLoading />}>
                    <CanvasView shown={canvasOpen} projectId={projectId} folder={loaded?.project.path ?? ''} files={canvasFiles} sources={mediaSources} onAddToFilm={(file) => { void addFromCanvas(file); }}
                      onImportFiles={(dropped, progress = () => {}) => onImport(dropped, 'assets', progress)} onOpenSettings={() => setSettingsOpen('models')}
                      focus={canvasFocus} insert={canvasInsert} addFiles={canvasAddFiles} onRefer={studioHost?.refer ? (refs) => { for (const ref of refs) studioHost?.refer?.(ref); } : undefined}
                      onSendToFilm={(list) => { void sendFromCanvas(list); }} onReveal={(path) => showFile(path, true)}
                      {...(hostPanel ? { chat: { open: hostPanel.open, toggle: () => hostPanel.setOpen(!hostPanel.open) } } : {})}
                      onError={toast.showError} onNotice={(message) => toast.show(message)} />
                  </React.Suspense>
                </LoadBoundary>
              </div>
```

> 只要 `canvasKept` 或 `canvasOpen` 为真，这个 `<CanvasView>` 就会渲染 → `React.lazy(loadCanvas)` 会**懒加载 21 个 canvas 模块**并挂载 DOM。即使 `canvasOpen` 是 false（`aria-hidden` + `visibility:hidden`），DOM 仍在，自动化测试也能查到 `[data-workspace-canvas]`。
>
> **隐藏后必须让这一整块不渲染。**

### 暗面 D：i18n 里「Canvas」字样出现在非画布上下文 ⚠️

`packages/openfilm/studio/ui/src/i18n/en.ts` 里有几个 key 会在**布局预设 / 工作区菜单**里露出来，藏画布后仍然可见：
- `mode_canvas`（约第 1636 行）= "Canvas"
- `preset_canvas`（约第 1638 行）
- `canvasHint`（约第 1641 行）（**注意**：示例库里那个是 `gallery.canvasHint`，是**另一个 key**）
- `work-mode`（约第 2779 行）= "Switch between edit and canvas"

> **本任务不删 i18n 词条**（删了会让 5 个语言包都缺 key，且 `t()` 缺词条回退行为未实测）。
> 正确做法是**在代码层不让这些地方出现**：
> - `work-mode` → 入口 2a 删掉 `ACTIONS` 里那一项后，设置面板的快捷键页会自动不再列出它
> - `mode_canvas` / `preset_canvas` → 找到使用它们的地方（工作区布局预设），从预设列表里去掉「画布」那一项
> - `gallery.canvasHint` → 入口 5 里 `showCanvas` 恒 false 后自然不出现

**请自行定位 `mode_canvas` / `preset_canvas` 的使用处**：
```powershell
Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\**\*.ts*' -Pattern 'mode_canvas|preset_canvas'
```
把「画布」作为一个工作区布局预设的那一项去掉。

### 暗面 E：自动化测试依赖画布 DOM ✅ 必须同步

`apps/desktop/bench/workspaces.test.mjs` 第 142、155、176、183–188 行依赖这些选择器：
- `[data-studio-canvas]`
- `[data-workspace-canvas]`
- `[data-work-mode="canvas"]`

> 隐藏后这些测试**会红**。需要同步处理（见步骤 4）。

### 明确不动的部分

| 项 | 位置 | 原因 |
|---|---|---|
| 后端画布路由 | `packages/openfilm/studio/server/server.mjs:360-364`、`:719-731` | 口径：保留后端 |
| 服务端画布逻辑 | `packages/openfilm/studio/server/canvas.mjs`、`canvas-characters.mjs`、`canvas-history.mjs`、`canvas-templates.mjs` | 口径：保留后端 |
| agent skill | `packages/openfilm/src/skills.mjs:381-382`（`CORE_SKILLS = ['edit','media','canvas']`） | 口径：保留；agent 仍能用 `openfilm canvas` |
| CLI | `packages/openfilm/studio/client.mjs:330-343`（`openfilm canvas`） | 口径：保留 |
| 画布源码 | `packages/openfilm/studio/ui/src/components/canvas/*`（21 个文件）、`lib/canvas-*.ts`（5 个） | 口径：保留，便于将来恢复 |
| chat 端引用 | `apps/desktop/chat/src/studio-refs.ts:294-311`、`components/ModelPopover.tsx:64-68` | 口径：保留（chat 仍能引用画布节点，只是前端不跳转到画布） |

### ⚠️ 一个必须知道的后果

按「只隐藏 UI 入口」的口径：**agent 执行 `openfilm canvas apply` 时，板仍会写进磁盘（`.film/canvas.json`），后端仍会发 `type:'canvas'` 事件，但前端会忽略它（入口 3 被关）→ agent 的画布操作不会在界面上自动显示。**

这是该口径的直接结果，**不是 bug**。如果业务上不能接受，需要改成「停用 skill + CLI + 后端路由」的更彻底方案 —— 但那是另一个任务，本任务不要擅自扩大范围。

---

## 2. ⚠️ 一个必须避免的坑：「canvas」一词有歧义

代码里 **「canvas」有两个完全不同的含义**：

| 含义 | 位置 | 与本任务的关系 |
|---|---|---|
| **画布功能**（节点/连线/板） | `components/canvas/*`、`lib/canvas.ts`、`lib/canvas-templates.ts`、`lib/canvas-presets.ts`、`lib/canvas-library.ts` | 本任务要隐藏的 |
| **胶片画幅 / 尺寸**（与画布功能无关） | `lib/canvas-fit.ts` 的 `canvasFor()` / `fitToCanvas()`、`ProjectView.tsx:4052-4103` 的 `canvasOps` / `changeCanvas` | **绝对不能动** |

> **禁止用全局替换 "canvas" 的方式改**。只能定点改上面列出的具体位置。
>
> `lib/canvas-fit.ts` 里的 `canvasFor` 是「按宽高算胶片画幅」，`ProjectView.tsx` 里的 `changeCanvas` 是「改片子的画幅尺寸」—— 改了会让整个剪辑功能坏掉。

---

## 3. 执行步骤

### 步骤 1：加一个集中的开关常量（推荐做法）

在 `ProjectView.tsx` 顶部（靠近第 188–192 行那段画布相关常量处）加一个常量：
```tsx
/** The canvas is not shown in this version: the code stays, the ways in do not (see docs/tasks/T3-hide-canvas.md). */
const CANVAS_HIDDEN = true;
```
这样后面所有判断都读它，将来恢复只要改成 `false` 即可。**（如果你更倾向用环境变量开关，也可以，但前端目前没有 feature flag 机制，`import.meta.env` / `process.env` 在 `studio/ui/src` 里零命中 —— 请勿引入新机制，直接用常量。）**

### 步骤 2：入口 1 —— 工具栏按钮

在 `ProjectView.tsx` 第 4591–4598 行那个 `<Tooltip>` 外层加条件：
```tsx
              {!CANVAS_HIDDEN && (
                <Tooltip label={[t(canvasOpen ? 'canvas.toEdit' : 'canvas.toCanvas'), keyHint('work-mode')].filter(Boolean).join(' · ')} side="bottom">
                  ...原按钮不变...
                </Tooltip>
              )}
```

### 步骤 3：入口 2 —— 快捷键

**3a.** `packages/openfilm/studio/ui/src/lib/keymap.ts` 第 85 行：
```ts
  { id: 'work-mode', tab: 'other', keys: ['mod+e'] },
```
**删掉这一整行**（连同其上方的空行处理）。

> ⚠️ 删掉后 `ActionId` 类型里就没有 `'work-mode'` 了，`ProjectView.tsx` 第 513 行的 `keyAction(event) !== 'work-mode'` 会变成 TS 错误。必须同步改 3b。

**3b.** `ProjectView.tsx` 第 507–521 行那一整块（`workModeRef` 声明 + `useEffect`）：
```tsx
  /* the edit or the canvas, from either (keymap `work-mode`, ⌘E): not while typing, nor over a dialog */
  const workModeRef = React.useRef(() => {});
  workModeRef.current = () => setCanvasOpen(!canvasOpen);
  React.useEffect(() => {
    const press = (event: KeyboardEvent) => {
      ...
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
```
**整块删除**。

> 删完后检查 `workModeRef` 在文件里**没有别的引用**：
> ```powershell
> Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\components\ProjectView.tsx' -Pattern 'workModeRef'
> ```
> 若还有引用（例如别处调用 `workModeRef.current()`），保留声明但让它是空实现，或把调用处一并去掉。

### 步骤 4：入口 3 —— agent 事件

`ProjectView.tsx` 第 482–483 行：
```tsx
  /* what an agent lays out on the canvas (`openfilm canvas apply`) is shown: the canvas opens on it */
  React.useEffect(() => projectEvents(projectId, (event) => { if (event.type === 'canvas') setCanvasOpen(true); }), [projectId, setCanvasOpen]);
```
改为：
```tsx
  /* what an agent lays out on the canvas (`openfilm canvas apply`): the board is written, but the canvas is not shown in
     this version (docs/tasks/T3-hide-canvas.md) */
  React.useEffect(() => projectEvents(projectId, (event) => { if (!CANVAS_HIDDEN && event.type === 'canvas') setCanvasOpen(true); }), [projectId, setCanvasOpen]);
```

### 步骤 5：入口 4 —— chat 引用节点

`ProjectView.tsx` 第 3011 行：
```tsx
    if (command.type === 'show-node' && typeof command.id === 'string') { setCanvasOpen(true); setCanvasFocus({ id: command.id, n: Date.now() }); return; }
```
改为：
```tsx
    if (command.type === 'show-node' && typeof command.id === 'string') { if (!CANVAS_HIDDEN) { setCanvasOpen(true); setCanvasFocus({ id: command.id, n: Date.now() }); } return; }
```

### 步骤 6：入口 5 —— 示例库

**6a.** `ExamplesGallery.tsx` 第 19–20 行：删掉 `CanvasPreview` 的懒加载声明。
> 删之前先确认 `CanvasPreview` 在这个文件里**只有第 291 行**用：
> ```powershell
> Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\components\ExamplesGallery.tsx' -Pattern 'CanvasPreview|showCanvas'
> ```
> `showCanvas` 如果只服务于这个分支，就让 `showCanvas` 恒为 false（找到它的定义处，通常是 `const showCanvas = ...`）。

**6b.** `ExamplesGallery.tsx` 第 289–299 行：让 `showCanvas` 分支不再走。最小改动是把 `showCanvas` 的值固定为 false，保留 JSX 结构（这样以后恢复只要改回一个表达式）。**不要**把 `<CanvasPreview>` 那段 JSX 删掉到破坏结构 —— 但如果你选择直接删，务必保证 `showCanvas` 的所有引用都一并清理，TS 会帮你发现漏的。

**6c.** `ProjectView.tsx` 第 5028–5034 行的 `onUseCanvas` 回调：隐藏后不应触发打开画布。同样用 `CANVAS_HIDDEN` 守住「打开」那一步。

### 步骤 7：暗面 A —— localStorage 记忆

`ProjectView.tsx`：
- 第 467 行：`const [canvasOpen, setCanvasOpenState] = React.useState(() => canvasShown(projectId));`
  → 改为 `const [canvasOpen, setCanvasOpenState] = React.useState(false);`
- 第 475 行：`React.useEffect(() => { setCanvasOpenState(canvasShown(projectId)); }, [projectId]);`
  → 改为 `React.useEffect(() => { if (!CANVAS_HIDDEN) setCanvasOpenState(canvasShown(projectId)); }, [projectId]);`
  （或直接把这行删掉）
- 第 480 行的 `localStorage.setItem(...)`：保留原样无害，但为了不再写入「开」的状态，可以改成 `open && !CANVAS_HIDDEN ? '1' : '0'`。

**关键**：`canvasOpen` 必须恒为 false，且**不受 localStorage 里的旧值影响**。

### 步骤 8：暗面 C —— 画布容器不渲染

`ProjectView.tsx` 第 5001 行：
```tsx
          {canvasKept || canvasOpen ? (
```
改为：
```tsx
          {!CANVAS_HIDDEN && (canvasKept || canvasOpen) ? (
```

> 这样 `<CanvasView>` 及其 21 个懒加载模块完全不挂载。

### 步骤 9：暗面 D —— 清掉可见的「画布」字样

按 §1 暗面 D 的说明，定位 `mode_canvas` / `preset_canvas` 的使用处，从工作区布局预设列表里去掉「画布」那一项。

### 步骤 10：暗面 E —— 同步自动化测试

`apps/desktop/bench/workspaces.test.mjs` 第 142、155、176、183–188 行依赖 `[data-studio-canvas]` / `[data-workspace-canvas]` / `[data-work-mode="canvas"]`。

处理方式（**选一种并说明理由**）：
- **(a)** 把这些用例标记 skip（改断言为 `test.skip(...)` 或加条件），并在用例名里注明「画布已在本版本隐藏」
- **(b)** 改写断言，改为验证「画布入口不存在」（例如 `assert.equal(await page.locator('[data-work-mode="canvas"]').count(), 0)`）

> 优先选 **(b)** —— 把测试改成验证「隐藏」这个新行为，比 skip 更有价值。若某个用例整体是关于画布功能的（而不只是选择器依赖），那才用 (a)。

其它可能受影响的测试（自己 grep 确认）：
```powershell
Select-String -Path 'D:\HHAiStudio\**\*.test.mjs','D:\HHAiStudio\**\*.test.ts' -Pattern 'data-studio-canvas|data-workspace-canvas|work-mode'
```

---

## 4. 验收标准

### 4.1 静态检查

```powershell
# 确认用户可见的画布入口都没了
Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\**\*.tsx' -Pattern 'data-work-mode=' 
Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\keymap.ts' -Pattern 'work-mode'
```
判定：`keymap.ts` 里已无 `work-mode`；`data-work-mode=` 只出现在 ProjectView 那个已被条件包裹的按钮里（可以保留在源码里，因为按钮不渲染）。

### 4.2 构建

```powershell
Set-Location D:\HHAiStudio
npx --yes pnpm@9.15.9 --filter openfilm build:ui
npx --yes pnpm@9.15.9 --filter @openfilm/desktop build:shell
```
**两个退出码都必须为 0**。

### 4.3 回归测试

```powershell
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/apps/desktop/bench/*.test.mjs"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/src/*.test.mjs"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/server/*.test.mjs"
```

> `packages/openfilm/src/skills.test.mjs` 第 378、388 行断言 `CORE_SKILLS` 含 `canvas` —— **本任务不改 skills.mjs**，所以这条断言应当**仍然通过**。若它失败了，说明你不小心动了 skills.mjs，请回退。

### 4.4 实机验证

```powershell
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build
```

逐条人工确认：
1. 项目页工具栏**没有**「画布/剪辑」切换按钮
2. 按 ⌘E（Ctrl+E）**无任何反应**
3. 设置 → 键盘快捷键里**没有**「在剪辑和画布之间切换」这一项
4. 示例库里的示例**显示视频预览**，不是画布缩略图；也没有画布提示文字
5. chat 里引用一个画布节点，**不跳转**到画布
6. **刷新页面 / 重启应用后**，画布**不会自动打开**（即使之前打开过）
7. 直接在地址栏加 `?canvas=main`，**不会**进画布
8. 打开浏览器开发者工具（或用脚本查 DOM），**查不到** `[data-workspace-canvas]` 和 `[data-studio-canvas]` 元素
9. 后端能力保留：`GET /api/canvas` 仍返回 200（用 Studio 的端口与 key 探测，见下方命令）

后端探测命令：
```powershell
$run = Get-Content (Join-Path $env:USERPROFILE '.hhai-studio-dev\run.json') -Raw | ConvertFrom-Json
Invoke-WebRequest ($run.origin + '/api/canvas') -Headers @{ 'x-studio-key' = $run.key } -UseBasicParsing
```
（判定：返回 200，而不是 404 —— 这证明「后端保留」这条口径被遵守。）

### 4.5 不破坏其它功能

- 剪辑（edit）工作区**完全正常**：播放、拖拽、入轨、导出
- 胶片画幅的修改（`lib/canvas-fit.ts` 那套）**完全正常** —— 这是最容易误伤的地方
- 素材库、设置、示例库、chat **正常**
- 项目列表、拖入文件**正常**

---

## 5. 边界与注意事项

| 项 | 说明 |
|---|---|
| **不要删** `components/canvas/*`、`lib/canvas-*.ts` | 口径：保留代码，便于恢复 |
| **不要删** 后端路由与 `canvas*.mjs` | 口径：保留后端 |
| **不要删** `skills.mjs` 的 `CORE_SKILLS` 里的 `'canvas'` | 口径：保留；改了会让 `skills.test.mjs` 失败 |
| **不要删** CLI 的 `openfilm canvas` | 口径：保留 |
| **不要动** `lib/canvas-fit.ts` 与 `ProjectView.tsx` 的 `changeCanvas` / `canvasOps` | 那是「胶片画幅」，与画布功能无关 |
| **不要做**全局 "canvas" 字符串替换 | 见 §2 |
| **不要删** i18n 词条 | 死词条无害；删要 5 个语言包同步且回退行为未实测 |
| **不要引入** feature flag 机制 | 前端没有这套机制（`import.meta.env` / `process.env` 在 `studio/ui/src` 零命中），用普通常量即可 |
| **源仓只读** | `D:\HAIStudio\Openfilm1` 全程禁止修改 |
| **保留文件编码与行尾** | UTF-8（无 BOM）+ LF；用编辑工具改 |
| **不要提交 git** | 除非明确要求 |

---

## 6. 完成后请报告

用中文报告，包含：

1. **改了哪些文件、每一处改了什么**（文件路径 + 行号 + 改前改后）
2. **`mode_canvas` / `preset_canvas` 的使用处你定位到了哪里**，怎么处理的（这是最容易漏的一处）
3. **两个 dist 构建的退出码**
4. **回归测试结果**（跑了哪些套件、pass/fail/skip 多少；bench 测试你是选了 (a) skip 还是 (b) 改断言，为什么）
5. **实机验证逐条结论**（8 条验收点各自的结果，特别是「刷新后不自开」「URL 参数无效」「DOM 里查不到 canvas 元素」「`/api/canvas` 仍 200」）
6. **有没有误伤**（特别是 `lib/canvas-fit.ts` 的胶片画幅功能、剪辑工作区）
7. **agent 的 `openfilm canvas apply` 现在会发生什么**（写盘成功但界面不显示 —— 请确认这是你实现的结果）
