# HHAIStudio 1.0.7 任务清单

依据：`docs/spec/1.0.7-optimization/spec.md`
执行前置：工作区干净；每个任务独立 commit；每次改完先跑对应测试与 `tsc`。

## 进度

- [x] T1 圆盘：淡入淡出 → 生成字幕
- [x] T2 ASR 模型缺失文案与取消收尾
- [x] T3 PERF-01 基准脚本与文档
- [x] T4 PERF-03 缓存 2GB LRU
- [x] T5 联调、重建与版本

---

## T1（P0）圆盘：淡入淡出 → 生成字幕

**状态**：已完成
**依赖**：无
**涉及文件**
- `packages/openfilm/studio/ui/src/lib/clip-commands.ts`
- `packages/openfilm/studio/ui/src/lib/clip-commands.test.ts`
- `packages/openfilm/studio/ui/src/lib/timeline-prefs.ts`
- `packages/openfilm/studio/ui/src/lib/timeline-prefs.test.ts`
- `packages/openfilm/studio/ui/src/components/settings/ShortcutsSection.tsx`
- `packages/openfilm/studio/ui/src/components/clip-disc/ClipDisc.tsx`
- `packages/openfilm/studio/ui/src/components/clip-disc/DiscPanels.tsx`
- `packages/openfilm/studio/ui/src/components/Timeline.tsx`
- `packages/openfilm/studio/ui/src/components/ProjectView.tsx`
- `packages/openfilm/studio/ui/src/lib/subtitles.ts`
- `packages/openfilm/studio/ui/src/lib/use-film-subtitles.ts`
- `packages/openfilm/studio/ui/src/i18n/{zh-CN,en,ja,ko,es}.ts`

**步骤**
1. `clip-commands.ts`：替换命令 id 与 fade 定义，新增 `subtitle` 命令、状态与依赖（spec §2.2 A）。
2. `timeline-prefs.ts`：新六项 + `fade→subtitle` 迁移（spec §2.2 B）。
3. 设置页 `DISC_LABELS`、`DiscPanels`、`ClipDisc` 同步（spec §2.2 C/D/E）。
4. `Timeline.tsx` 接三个新 props，删 `runFade` 与 `discValues.fade`（spec §2.2 F）。
5. `subtitles.ts` / `use-film-subtitles.ts` 增加 `signal`（spec §2.2 G）。
6. `ProjectView.tsx` 实现 `transcribeClip` / `cancelTranscribeClip` 并传入 Timeline（spec §2.2 H）。
7. 五语言新增三条文案（spec §2.2 I）。
8. 更新与新增单测（spec §2.2 J）。

**验收**
- 圆盘六项为 `speed/volume/subtitle/picture/duplicate/remove`；无 fade。
- 有音轨片段可生成字幕；无音轨置灰“该片段不含音频”；识别中再点可取消。
- 旧偏好迁移正确。
- `node --test clip-commands.test.ts timeline-prefs.test.ts` 全绿；UI `tsc` 通过。

**提交**：`feat(1.0.7): the clip disc makes subtitles where it used to fade`

---

## T2（P0）ASR 收尾：模型缺失文案 + 取消验证 + 记录

**状态**：已完成
**依赖**：T1（取消链路的客户端部分）
**涉及文件**
- `packages/openfilm/studio/server/providers/local.mjs`
- 新增 `docs/fix/asr-2026-11-30.md`

**步骤**
1. `local.mjs` 的 `verb === 'asr'` 分支：无可用模型时抛中文 `LocalError('model-missing', …)`（spec §3 A）。
2. 复核取消：Ctrl+点击识别 → 再点取消 → 任务管理器无残留 `node` 子进程。
3. 写 `docs/fix/asr-2026-11-30.md`：E2E 命令、输出、模型路径、四类素材结论、进度条延后决定。

**验收**
- 移走模型目录后，生成字幕提示“本机还没有可用的语音识别模型（Whisper）”并指向设置。
- 取消后无残留进程。
- 文档记录了 2026-11-30 的实测（5.57s 中文语音、20 字逐字时间戳、75.2s）。

**提交**：`fix(1.0.7): a missing speech model says what to install, and a transcription can be called off`

---

## T3（P0）PERF-01：打开基准脚本与基线文档

**状态**：已完成
**依赖**：无
**涉及文件**
- 新增 `scripts/perf-open.mjs`
- 新增 `docs/perf/baseline-2026-11-30.md`

**步骤**
1. 写 `scripts/perf-open.mjs`：入参工程目录，输出 open/list/parse/probe/wave 分段毫秒（spec §4 A）。
2. 用 `D:\HHAIStudio-Projects\hhai-promo-72s` 跑一次，把结果写进基线文档。
3. 文档补 DevTools / React Profiler / 内存三档的记录步骤与 PERF-02 的 1s 验收方法（spec §4 B/C）。

**验收**
- 脚本可重复执行且只读。
- 文档含服务端约 45ms 的结论与“待用户卡顿工程火焰图”。

**提交**：`docs(1.0.7): a benchmark for opening a project`

---

## T4（P0）PERF-03：缓存 2GB LRU

**状态**：已完成
**依赖**：T3（用同一基准复测）
**涉及文件**
- `packages/openfilm/studio/server/derived.mjs`
- `packages/openfilm/studio/server/derived.test.mjs`
- `packages/openfilm/studio/server/server.mjs`

**步骤**
1. `derived.mjs` 新增 `sweepCache(root, maxBytes = 2 * 1024 ** 3)`（spec §5 A）。
2. `server.mjs` 打开工程成功处 `setImmediate` 调用（spec §5 B）。
3. `derived.test.mjs` 增加 LRU 测试与“目录不存在不抛”测试（spec §5 C）。

**验收**
- 超限后只保留较新缓存；波形/缩略图命中仍正常。
- `node --test packages/openfilm/studio/server/derived.test.mjs` 全绿。

**提交**：`fix(1.0.7): the media cache keeps to its size`

---

## T5（P1）联调、重建与版本

**状态**：已完成
**依赖**：T1–T4
**步骤**
1. 跑 T1–T4 全部测试与 UI `tsc`。
2. 重建 shell/dist。
3. 浏览器/桌面实测：生成字幕、取消、无音轨置灰、旧偏好迁移、检查器 fade 回归。
4. `apps/desktop/package.json` → `1.0.7`，单独 commit。

**验收**
- 全部验收项通过；`git status` 干净；安装包可构建（清空代理后按既有 release 脚本）。

**提交**：`chore(1.0.7): version 1.0.7`

---

## 延后（1.0.8，不在本次执行）

- PERF-04：Zustand 选择器审计、时间轴全量渲染虚拟化、Top10 组件 memo。
- PERF-05：内存基线、切工程泄漏清理、GPU 显存回收。
- PERF-02：时间轴骨架占位（1s 内可见结构）。
- ASR：30min 长音频分段进度条。
