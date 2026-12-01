# HHAIStudio 1.0.8 任务清单

依据：`docs/spec/1.0.8-performance/spec.md`
执行前置：工作区干净；每个任务独立 commit；每次改完先跑对应测试与 `tsc`。

## 进度

- [x] T1 渲染层测量脚本 `scripts/perf-ui.mjs` 与 1.0.8 UI 基线
- [x] T2 ASR 长音频分段进度（服务端 → 客户端）
- [x] T3 联调、重建与版本 1.0.8

---

## T1（P0）渲染层测量脚本与基线

**状态**：已完成
**依赖**：无
**涉及文件**
- 新增 `scripts/perf-ui.mjs`
- 新增 `docs/perf/1.0.8-ui-2026-11-30.md`
- 新增 `docs/spec/1.0.8-performance/{spec,tasks}.md`

**步骤**
1. 脚本用 `startStudio` + `playwright-core` 打开真实工程，量：时间轴可见耗时、首个片段耗时、DOM 中片段数、long task、GC 后 JS 堆与节点数、A→B→A 两轮后的堆。
2. 在 `hhai-promo-72s`（152 片段 / 8 轨道）与 `hhai-promo-ink` 上各跑一次，数字写进基线文档。
3. 结论：PERF-02 已达标；PERF-04 的片段窗口化已存在、无 long task、无 Zustand（选择器审计不适用）；PERF-05 切工程不累加。

**验收**
- `node scripts/perf-ui.mjs <工程> <另一工程>` 输出一段 JSON。
- 基线文档记录两轮数字与“为什么这轮不改渲染层”。

**提交**：`perf(1.0.8): the editor's window is measured, and it is already quick`

---

## T2（P0）ASR 长音频分段进度

**状态**：已完成
**依赖**：无
**涉及文件**
- `packages/openfilm/src/local-asr.mjs`、`local-run.mjs`、`src/local-asr.test.mjs`
- `packages/openfilm/studio/server/providers/local.mjs`
- `packages/openfilm/studio/server/get.mjs`
- `packages/openfilm/studio/server/captions.mjs`
- `packages/openfilm/studio/server/local-models.mjs`
- `packages/openfilm/studio/ui/src/lib/{subtitles,use-film-subtitles}.ts`
- `packages/openfilm/studio/ui/src/components/ProjectView.tsx`
- `packages/openfilm/studio/ui/src/components/Timeline.tsx`
- `packages/openfilm/studio/ui/src/components/clip-disc/ClipDisc.tsx`

**步骤**
1. `local-asr.mjs`：30 s 窗口 + 5 s 重叠的窗口循环，`onProgress`；纯函数 `windowPlan` / `mergeWindows` 导出。
2. `local-run.mjs`：`@@progress {phase:'analyse', pct}` 写 stderr。
3. `providers/local.mjs`：`taskId` → `beginTask/reportTask/endTask`。
4. `get.mjs` / `captions.mjs`：把 `taskId` 从请求带到 provider。
5. `local-models.mjs`：`GET /api/local-models/transcribe-progress/<taskId>`。
6. UI：轮询进度 → `ProjectView` 的 `transcribingPct` → `Timeline` → `ClipDisc` 标签。

**验收**
- 长音频进度单调递增；取消仍生效；短音频行为不变。
- `node --test packages/openfilm/src/local-asr.test.mjs` 与 `task-progress.test.mjs` 通过；UI/server `tsc` 通过。

**提交**：`feat(1.0.8): a long transcription says how far it has come`

---

## T3（P1）联调、重建与版本

**状态**：待开始
**步骤**
1. 重建 `studio/ui/dist` 与桌面 shell（`vite build` 两条命令）。
2. 用 `perf-ui.mjs` 复跑，数字补进基线文档。
3. 三处 `package.json` 升到 `1.0.8`，写 `docs/fix/asr-progress-2026-11-30.md`（实测命令与输出）。

**验收**：工作区干净，重建无报错，基线文档与实测一致。

**提交**：`chore(1.0.8): version 1.0.8`
