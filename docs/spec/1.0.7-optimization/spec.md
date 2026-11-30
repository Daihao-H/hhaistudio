# HHAIStudio 1.0.7 优化规格（SPEC）

- 版本目标：`apps/desktop/package.json` → `1.0.7`
- 依据：`docs/audit/1.0.6-audit.md`（AUDIT-00）
- 本文档批准后才开始改代码；每个任务独立 commit，不混提交。

---

## 1. 范围决策

| 编号 | 决策 | 理由 |
|---|---|---|
| D1 | 1.0.7 实施 **UI-01**：Ctrl+左键圆盘的 `fade` 扇区替换为 `subtitle`（生成字幕） | 审计确认完全未做；用户可感知 |
| D2 | 1.0.7 实施 **ASR-01 收尾**：模型缺失明确文案、识别中防重复、可取消 | 链路已实测可用，剩余是可用性缺口 |
| D3 | 1.0.7 实施 **PERF-01**：可复跑基准脚本 + `docs/perf/` 基线；用用户真实工程补火焰图 | 无数据不盲改 |
| D4 | 1.0.7 实施 **PERF-03 收尾**：`.film/cache` 2GB LRU 清理 | 现有波形/缩略图能力已够用，只缺容量上限 |
| D5 | **PERF-02 不新增代码**，只在 PERF-01 基准中补 1s 验收数据 | 审计确认后台 probe、批量合并、并发 2、离线占位均已存在 |
| D6 | **PERF-04 / PERF-05 延后 1.0.8** | 依赖 PERF-01 的 Top 组件与内存基线；时间轴全量渲染改动面大，不能与 UI-01 混提交 |
| D7 | 长音频（30min）分段进度条延后 1.0.8 | transformers.js 无现成分段进度；当前 30s chunk 已避免一次性推理，先保证可取消与错误可读 |

**不做**：不改工程 schema；不新增大型依赖；不关闭 contextIsolation；不动普通右键菜单已有项。

---

## 2. UI-01：圆盘「淡入淡出」→「生成字幕」

### 2.1 语义决定

- 只改 **Ctrl+左键圆盘**；普通右键菜单本来就没有淡入淡出项，保持不动。
- `fade` 能力保留在检查器（`Timeline.tsx:4309` 的 fadeIn/fadeOut）与 `lib/clip-fade.ts`，不删除共享逻辑。
- 圆盘仍是六个扇区，顺序：`speed / volume / subtitle / picture / duplicate / remove`。
- 旧用户 localStorage 里的 `disc` 含 `fade`：读取时迁移为 `subtitle`，不丢用户选择。

### 2.2 精确改动

**A. `packages/openfilm/studio/ui/src/lib/clip-commands.ts`**
- `ClipCommandId` 改为 `'speed' | 'volume' | 'subtitle' | 'picture' | 'duplicate' | 'remove'`（删除 `'fade'`）。
- `ClipBlockReason` 增加 `'no-audio' | 'transcribing'`；`ClipCommandContext.values` 删除 `fade`；`ClipCommandContext` 增加：
  - `transcribing?: boolean`：被点的片段正在识别（此时扇区可点，用于取消）。
  - `subtitleBusy?: boolean`：本项目有别的片段在识别（此时扇区置灰，理由 `transcribing`）。
- `ClipCommandDeps` 删除 `setFade`；增加：
  - `transcribeSubtitles?: (block: TimelineBlock) => void`
  - `cancelTranscription?: () => void`
- 删除 `fadeState` 与 `fade` 命令定义（`:121-125`、`:154-165`）。
- 新增 `subtitleState(block, locked, ctx)`：
  1. 无 block / `block.cue` → `HIDDEN`
  2. `kind` 不是 `'video' | 'audio'` → `HIDDEN`
  3. `!onFilm(block)` → `OFF('nothing-on-film')`
  4. `locked` → `OFF('locked')`
  5. `ctx.transcribing` → `OK`（允许取消）
  6. `ctx.subtitleBusy` → `OFF('transcribing')`
  7. 音频片段恒可用；视频片段要求 `block.ownAudio === true`，否则 `OFF('no-audio')`
  8. 其余 `OK`
- 新增命令：
  ```
  {
    id: 'subtitle',
    labelKey: 'clipDisc.subtitle',
    kind: 'action',
    state: (ctx) => subtitleState(subject(ctx), ctx.locked, ctx),
    run: (ctx) => {
      const block = subject(ctx);
      if (ctx.transcribing) { deps.cancelTranscription?.(); return; }
      if (block?.src) deps.transcribeSubtitles?.(block);
    },
  }
  ```
- 更新文件头注释与 `:128` 的“六个命令”顺序说明。

**B. `packages/openfilm/studio/ui/src/lib/timeline-prefs.ts`**
- `DISC_COMMANDS = ['speed','volume','subtitle','picture','duplicate','remove']`。
- `readDisc()` 迁移：解析出的数组若含 `'fade'` 且不含 `'subtitle'`，把 `'fade'` 替换为 `'subtitle'`，再按 `DISC_COMMANDS` 过滤；空结果仍回默认。

**C. `packages/openfilm/studio/ui/src/components/settings/ShortcutsSection.tsx`**
- `DISC_LABELS`（`:31-34`）删除 `fade`、增加 `subtitle: 'clipDisc.subtitle'`（`Record<ClipCommandId,string>` 会强制补全）。
- 行文案/开关逻辑不变，`DISC_COMMANDS.map` 自动变成新六项。

**D. `packages/openfilm/studio/ui/src/components/clip-disc/DiscPanels.tsx`**
- 删除淡入淡出子面板与它的 props 分支，只保留 speed、volume 面板；`fadeDrag` 相关渲染若只服务该面板一并删除。
- 不删除 `lib/clip-fade.ts`。

**E. `packages/openfilm/studio/ui/src/components/clip-disc/ClipDisc.tsx`**
- 组件 props 增加 `transcribing?: boolean`、`subtitleBusy?: boolean`；`ctx` 的 `useMemo` 带上这两个字段。
- 面板开关只处理 `speed | volume`；`'fade'` 分支删除。
- `blockedText`（`:85` 附近）增加：
  - `no-audio` → `t('clipDisc.noAudio')`
  - `transcribing` → `t('clipDisc.transcribing')`

**F. `packages/openfilm/studio/ui/src/components/Timeline.tsx`**
- Props 增加：`onTranscribeClip?: (block: TimelineBlock) => void`、`onCancelTranscribeClip?: () => void`、`transcribingSrc?: string | null`。
- `discValues`（`:3518-3522`）删除 `fade` 字段，保留 `speed`、`volume`。
- 删除 `runFade` 与 `discDeps.setFade`（`:3585`、`:3599`）；确认 `runFade` 无其他引用后整段删除。
- `discDeps` 增加：
  ```
  transcribeSubtitles: (block) => onTranscribeClip?.(block),
  cancelTranscription: onCancelTranscribeClip,
  ```
- 渲染 `<ClipDisc>` 处传入：
  - `transcribing={Boolean(transcribingSrc && disc.clicked?.src === transcribingSrc)}`
  - `subtitleBusy={Boolean(transcribingSrc)}`

**G. `packages/openfilm/studio/ui/src/lib/subtitles.ts` 与 `lib/use-film-subtitles.ts`**
- `requestSubtitleTranscription(projectId, srcs?, signal?: AbortSignal)`：`fetch(..., { signal })`。
- `useFilmSubtitles.transcribe(srcs?, signal?)` 透传；中止时保留现有 `finally` 清除 `transcribing`。

**H. `packages/openfilm/studio/ui/src/components/ProjectView.tsx`**
- 新增状态与回调（放在 `makeCaptions` 附近）：
  ```
  const [transcribingClipSrc, setTranscribingClipSrc] = React.useState<string | null>(null);
  const transcribeAbort = React.useRef<AbortController | null>(null);
  const transcribeClip = React.useCallback(async (block) => {
    if (!block.src || transcribeAbort.current) return;
    const ctrl = new AbortController();
    transcribeAbort.current = ctrl;
    setTranscribingClipSrc(block.src);
    try {
      const r = await subs.transcribe([block.src], ctrl.signal);
      if (!r.ok && !ctrl.signal.aborted) {
        setSubtitleProblem({ text: r.error ?? '', connect: !!r.needsTranscriber });
        if (r.error) toast.showError(r.error);
      }
    } finally {
      if (transcribeAbort.current === ctrl) { transcribeAbort.current = null; setTranscribingClipSrc(null); }
    }
  }, [subs, toast, t]);
  const cancelTranscribeClip = React.useCallback(() => transcribeAbort.current?.abort(), []);
  React.useEffect(() => () => transcribeAbort.current?.abort(), [projectId]);
  ```
- `<Timeline>`（`:6079`）增加：
  ```
  onTranscribeClip={(block) => { if (structureLocked) { lockNote(); return; } void transcribeClip(block); }}
  onCancelTranscribeClip={cancelTranscribeClip}
  transcribingSrc={transcribingClipSrc}
  ```
- 成功后不弹成功提示：`useFilmSubtitles` 的 `refresh()` 会让 CC 标记（Timeline `:4036`）和字幕库更新。

**I. 五语言文案**
- `lib/i18n/{zh-CN,en,ja,ko,es}.ts` 各加：
  - `clipDisc.subtitle`：生成字幕 / Generate subtitles / 字幕を生成 / 자막 생성 / Generar subtítulos
  - `clipDisc.noAudio`：该片段不含音频 / This clip has no audio / このクリップに音声がありません / 이 클립에는 오디오가 없습니다 / Este clip no tiene audio
  - `clipDisc.transcribing`：正在识别字幕… / Transcribing subtitles… / 字幕を認識中… / 자막을 인식하는 중… / Transcribiendo subtítulos…

**J. 测试**
- `clip-commands.test.ts`：
  - 六扇区断言改为 `['speed','volume','subtitle','picture','duplicate','remove']`。
  - 新增：无音轨视频 → `subtitle` 出现但 `enabled=false, reason='no-audio'`。
  - 新增：`ctx.transcribing=true` → `subtitle` 可点；点击调用 `cancelTranscription`。
  - 新增：`ctx.subtitleBusy=true` → `subtitle` 置灰，理由 `transcribing`。
- `timeline-prefs.test.ts`：默认值更新；新增迁移测试：localStorage `["speed","volume","fade","picture","duplicate","remove"]` 读出 `["speed","volume","subtitle","picture","duplicate","remove"]`。

### 2.3 验收

- Ctrl+左键有音频的片段：圆盘出现“生成字幕”，点击后开始识别，CC 标记出现，字幕库可生成字幕轨。
- 无音轨视频：扇区置灰，悬停提示“该片段不含音频”。
- 识别中再点同一片段：取消，进度状态清除，无并发任务。
- 普通右键菜单、检查器淡入淡出不受影响。
- `node --test clip-commands.test.ts timeline-prefs.test.ts` 全绿；UI `tsc` 通过。

---

## 3. ASR-01 收尾

**A. 模型缺失文案** — `packages/openfilm/studio/server/providers/local.mjs`（`:168-170`）
- 当 `verb === 'asr'` 且 `models.length === 0` 时，抛出：
  ```
  new LocalError('model-missing',
    '本机还没有可用的语音识别模型（Whisper）。',
    '打开 设置 → 服务 → 本机服务，下载 Whisper Small 或 Whisper Large v3 Turbo 后再试。')
  ```
- 其他 verb 保持原有英文错误，避免扩大改动。

**B. 可取消**：由 §2.2 G/H 的 AbortSignal 完成；服务端 `captions.mjs:445-446` 已把请求关闭映射为 `controller.abort()`，`local.mjs:104` 的 `execFile` 收到 signal 会杀子进程。无需改服务端。

**C. 文档** — 新建 `docs/fix/asr-2026-11-30.md`：记录本次 E2E 命令、输出、模型路径、四类素材结论（纯音频/视频音轨/中文空格路径/裁剪片段），以及“长音频进度条延后 1.0.8”的决定。

**验收**：改名/移走模型目录后，设置与生成字幕给出上述中文指引；识别中取消后无残留 `node` 子进程（任务管理器核对）。

---

## 4. PERF-01 基准

**A. `scripts/perf-open.mjs`（新增，仓库根）**
- 用法：`node scripts/perf-open.mjs <工程目录>`
- 复用 `packages/openfilm/studio/server/projects.mjs` 的 `openProject`、`files.mjs` 的 `listFiles`、`src/film-doc.mjs` 的 `readFilmFile`、`server/derived.mjs` 的 `probe` / `waveform`。
- 输出固定字段：`openProject/listFiles/readFilm/parseFilm/probe10Cold/probe10Warm/waveCold/waveWarm`（ms）与 `files/media/pages/filmBytes`。
- 只读，不写工程；失败退出码 1。

**B. `docs/perf/baseline-2026-11-30.md`**
- 记录 `docs/audit/1.0.6-audit.md` §3 的基准数据。
- 写明 DevTools 步骤：打开工程同时 Performance 录制 5s；记录 Long Task >200ms；React Profiler 提交次数 Top10；`process.getProcessMemoryInfo()` 三档。
- 结论必须点名：服务端打开约 45ms，不是主因；待用户提供卡顿工程复核。

**C. PERF-02 验收补充**
- 在同一文档补：`BrandLoadingScreen` → 时间轴可见耗时（用户工程）；确认 `mediaTrouble` 离线占位与 Relink 菜单。

---

## 5. PERF-03 缓存上限

**A. `packages/openfilm/studio/server/derived.mjs`**
- 新增导出：
  ```
  export async function sweepCache(root, maxBytes = 2 * 1024 ** 3)
  ```
- 扫描 `.film/cache/{probe,posters,frames,waves}`，统计文件大小与 `mtimeMs`；按 `mtimeMs` 从旧到新删除，直到总量 ≤ `maxBytes`；目录不存在直接返回；单文件删除失败跳过（不抛）。

**B. `packages/openfilm/studio/server/server.mjs`**
- 在“打开工程”成功返回处（`POST /api/open` 分支 `:747`）追加：
  ```
  setImmediate(() => { sweepCache(project.path).catch(() => {}); });
  ```
- 不阻塞响应，不影响其他路由。

**C. 测试** — `packages/openfilm/studio/server/derived.test.mjs`
- 建临时工程与 `.film/cache/waves` 三个文件（总 300B），`utimes` 设不同 mtime，调用 `sweepCache(root, 150)`，断言只剩最新一个；目录不存在时调用不抛。

**验收**：缓存超限后下次打开工程自动回落；既有波形/缩略图读取不受影响（缓存命中仍在）。

---

## 6. 验证与交付顺序

1. 单测：
   - `node --test packages/openfilm/studio/ui/src/lib/clip-commands.test.ts`
   - `node --test packages/openfilm/studio/ui/src/lib/timeline-prefs.test.ts`
   - `node --test packages/openfilm/studio/server/derived.test.mjs`
2. 类型：`node packages/openfilm/node_modules/typescript/bin/tsc -p packages/openfilm/studio/ui`
3. 重建 shell/dist（UI 改动必须）：`node apps/desktop/node_modules/vite/bin/vite.js build --config apps/desktop/shell/vite.config.ts`
4. 手工回归：
   - 含音频视频片段 Ctrl+左键 → 生成字幕 → CC 标记；再次点击取消。
   - 无音轨片段置灰；右键菜单与检查器 fade 正常。
   - 设置 › 键盘快捷键 › 时间线：六项变为 speed/volume/subtitle/picture/duplicate/remove；旧 localStorage 迁移后仍六项。
5. ASR 复测：`node packages/openfilm/src/local-run.mjs asr whisper-large-v3-turbo <16k f32>`，退出码 0 且 `words` 有逐字时间。
6. 版本：所有任务通过后，单独把 `apps/desktop/package.json` 升到 `1.0.7` 并打包（另开任务，不混入功能 commit）。

**提交拆分**（每任务一 commit）：
- `feat(1.0.7): the clip disc makes subtitles where it used to fade`
- `fix(1.0.7): a missing speech model says what to install, and a transcription can be called off`
- `docs(1.0.7): a benchmark for opening a project, and the cache keeps to its size`
- `chore(1.0.7): version 1.0.7`

---

## 7. 风险与回退

| 风险 | 处理 |
|---|---|
| 旧 `disc` 偏好含 `fade` | `readDisc` 迁移 + 单测；迁移失败回默认六项 |
| 取消请求导致服务端 502 | 客户端 `ctrl.signal.aborted` 时忽略错误与 toast |
| 圆盘面板删 fade 后残留引用 | `tsc` 强制暴露；`lib/clip-fade.ts` 不动，检查器不受影响 |
| 缓存清理误删正在写文件 | 只扫四类缓存目录；删除失败跳过；2GB 上限远大于一次会话使用量 |
| 无用户卡顿工程 | PERF-01 先交方法与基准，火焰图等用户工程；不据此改渲染层 |
