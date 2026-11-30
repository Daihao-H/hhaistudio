# HHAIStudio 1.0.8 性能规格（SPEC）

- 版本目标：`apps/desktop/package.json` → `1.0.8`
- 依据：`docs/audit/1.0.6-audit.md`、`docs/perf/baseline-2026-11-30.md`
- 原则：先量后改；量不出收益的改动不做；每个任务独立 commit。

---

## 0. 本次先量的结果（2026-11-30，`scripts/perf-ui.mjs`）

工程 `hhai-promo-72s`（152 个片段 / 8 条轨道，441 个媒体）：

| 指标 | 实测 | 1.0.8 目标 | 结论 |
|---|---|---|---|
| 点到时间轴出现在页面上（PERF-02） | 268–704 ms（三次跑） | ≤1000 ms | **已达标，无需骨架代码** |
| 第一个片段可见 | 409–881 ms | — | 达标 |
| 时间轴 DOM 中的片段数 | 170（含叠加页的影子片段） | 远小于全量 | 窗口化已生效（`Timeline.tsx:3723`，`far` 直接 `return null`） |
| 打开后前几秒 long task | 0–3 个，最长 84 ms | 无 >200 ms | 无长任务 |
| 稳定后 JS 堆（强制 GC） | 32 MB，20090 个 DOM 节点 | — | 记录为基线 |
| 切工程再回来（GC 后，两轮） | 32.1 / 32.0 MB，节点数 20090 不变 | 不随切换累加 | 无泄漏 |

**两条审计假设被推翻**：

1. 时间轴并非“一次性渲染全部 clips”：`tracks.map` 外层仍在，但每个片段先算是否在视口 ±1 屏内，不在就返回 `null`（`Timeline.tsx:3721-3724`），DOM 不产生。
2. 渲染层没有 Zustand store：`studio/ui/src` 里不依赖 zustand（仅 `library/sfx/lib/libraryFilter.ts` 的注释提到），状态是 `ProjectView` 的 React state + props。**Zustand 选择器审计不适用**，不需要做。

因此 PERF-04 / PERF-05 / PERF-02 在 1.0.8 的交付物是：**可复跑的测量脚本 + 基线文档 + 结论**，而不是为新指标制造改动。

---

## 1. 范围决策

| 编号 | 决策 | 理由 |
|---|---|---|
| D1 | PERF-02：不写骨架屏代码，交付 1s 验收数据 | 实测 268–314 ms，骨架只会带来一次闪烁 |
| D2 | PERF-04：交付测量脚本与窗口化取证；不做无收益的 memo 改动 | 片段窗口化已存在；无 long task；无 Zustand |
| D3 | PERF-05：交付可复跑的内存/节点基线，记录切工程不累加 | 用 CDP `HeapProfiler.collectGarbage` 后取样，避免 GC 抖动误判 |
| D4 | ASR 长音频进度：**实施**分段转写与进度上报 | 用户可感知；transformers.js 无 `chunk_callback`，自建窗口循环是唯一可行路径 |
| D5 | 不新增 IPC、不改工程 schema、不引新依赖 | 沿用任务书硬约束 |

---

## 2. ASR 长音频分段进度

### 2.1 现状与事实

- `src/local-asr.mjs` 调 `asr(audio, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: 'word' })`，整段一次返回。
- 随包的 `transformers.min.js`（4.3.2）里没有 `chunk_callback`（全文件 0 次），拿不到内部 chunk 进度。
- 已有通用任务进度注册表：`src/task-progress.mjs`（`beginTask / reportTask / endTask / taskProgress`），抠像用它 + `GET /api/local-models/cutout-progress/<taskId>`。

### 2.2 语义决定

- **只对本地 Whisper 生效**：云端 ASR 没有分段进度，仍显示“识别中”。
- 分段方式与 transformers.js 内部一致：30 s 窗口、5 s 重叠；**不改变转写质量的目标**（同样的窗口、同样的语言与任务参数）。
- 自建窗口时，每个窗口的片段只保留起点落在“下一窗口开始之前”的，最后一个窗口全保留——重叠区由新窗口负责，不重复、不缺失。
- 进度按“已完成的窗口 / 总窗口数”上报，封顶 99，结束时由任务注册表收尾。
- 进度是可选的：拿不到就退回原来的“识别中”文案，不阻塞、不报错。

### 2.3 精确改动

**A. `packages/openfilm/src/local-asr.mjs`**
- `transcribe(id, audio, { onProgress } = {})`：`audio ≤ 30 s` 走原来的一次调用；更长则按 `windowPlan` 切窗，逐窗 `runSlice`，每窗后 `onProgress(pct)`。
- 新增导出（纯函数，可单测）：
  - `windowPlan(samples, { window = 30 * 16000, stride = 5 * 16000 })` → `{ starts: number[], total: number }`
  - `mergeWindows(slices)` → 片段数组，负责加时间偏移与去重叠。

**B. `packages/openfilm/src/local-run.mjs`**
- `asr` 分支把 `onProgress` 写成 stderr 的 `@@progress {phase:'analyse', pct}`（与 cutout 同一格式）。

**C. `packages/openfilm/studio/server/providers/local.mjs`**
- `asr` 分支读 `args.taskId`；`beginTask / reportTask / endTask` 包住 `runLocal`，`onLine` 解析 `@@progress`。

**D. `packages/openfilm/studio/server/get.mjs`**
- `subtitleTranscriber()` 的返回函数增加第 4 个参数 `taskId`，并入 `runGet` 的 args。

**E. `packages/openfilm/studio/server/captions.mjs`**
- `POST subtitles/transcribe` 读 `taskId`，传给 `transcribe(root, src, signal, taskId)`。

**F. `packages/openfilm/studio/server/local-models.mjs`**
- 新增 `GET /api/local-models/transcribe-progress/<taskId>` → `taskProgress(taskId) ?? { phase: 'idle', pct: 0 }`。

**G. UI**
- `lib/subtitles.ts`：`requestSubtitleTranscription` 带 `taskId`；新增 `fetchTranscribeProgress(taskId)`。
- `lib/use-film-subtitles.ts`：`transcribe(srcs, signal, taskId?)` 透传。
- `ProjectView.tsx`：生成 `taskId`，识别期间每 500 ms 轮询一次，`transcribingPct` 传入 Timeline，结束/取消时停止。
- `Timeline.tsx`：新 prop `transcribingPct`，传给 `ClipDisc`。
- `clip-disc/ClipDisc.tsx`：`transcribingPct` 时 subtitle 扇区标签显示 `识别中 42%`（沿用现有 `clipDisc.transcribing`，不新增文案）。

### 2.4 验收

- 60 s 以上音频：圆盘字幕扇区从 `识别中` 变成带百分比的进度，单调递增，结束到 100%。
- 中途再按扇区仍能取消，子进程退出，进度条消失。
- 5 s 短音频行为与 1.0.7 一致（不进窗口循环）。
- `node --test src/local-asr.test.mjs`（新增窗口/合并用例）与 `src/task-progress.test.mjs` 通过；UI 与 server 的 `tsc` 通过。

---

## 3. 不做

- 不改 `film.html` schema 与片段语义。
- 不改时间轴片段窗口化的边界（±1 屏）与缩略图窗口。
- 不为云端 ASR 伪造进度。
- 不引入新的依赖、新的 IPC 通道。
