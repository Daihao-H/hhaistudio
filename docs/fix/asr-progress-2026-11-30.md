# 长音频转写进度（ASR，2026-11-30）

## 为什么要自己切窗

`transformers.js` 4.3.2（随包的 `library/models/transformers-4.3.2/transformers.min.js`）里没有 `chunk_callback`
（全文件 0 次）。它的 ASR pipeline 用 `chunk_length_s` 自己切 30 s 窗口，但进度只在内部循环里，外面拿不到。

所以 `src/local-asr.mjs` 改成：**自己按 30 s 窗口、5 s 重叠切片**，逐窗调用（每个切片不超过 30 s，pipeline 不再二次切分），
每窗结束报一次进度。切窗规则与原来 pipeline 内部的一致，语言识别仍取前 30 s。

## 重叠怎么去重

每个窗口只保留“归它管”的词：窗口 i 的归属区间是
`[start_i + stride/2, start_{i+1} + stride/2)`（第一个窗口从录音开头起，最后一个到结尾）。
两个窗口都听到的重叠词因此只出现一次；被窗口边缘切到的词由听得完整的那一个给出。

## 链路

```
local-asr.transcribe(onProgress)
  → local-run.mjs  stderr: @@progress {"phase":"analyse","pct":33}
  → providers/local.mjs  taskId → beginTask/reportTask/endTask（src/task-progress.mjs）
  → GET /api/local-models/transcribe-progress/<taskId>
  → ProjectView 轮询 500 ms → Timeline → 圆盘 subtitle 扇区显示「识别中 42%」
```

云端 ASR 没有这套上报，仍只显示“识别中”。

## 实测（2026-11-30）

素材：`hhai-promo-72s/assets/audio/vo/HHAIStudio-voice.wav`，72.0 s。

```powershell
ffmpeg -v error -y -i <该 wav> -vn -ac 1 -ar 16000 -f f32le $env:TEMP\of-asr-long.f32
node packages/openfilm/src/local-run.mjs asr whisper-small $env:TEMP\of-asr-long.f32
```

stderr：

```
@@progress {"phase":"analyse","pct":33}
@@progress {"phase":"analyse","pct":67}
@@progress {"phase":"analyse","pct":99}
```

stdout：211 个词，首词 `一 3.08–3.403`，末词 `意。 70.957–71.0`，文本通顺。

直接调 provider（带 `taskId`）轮询任务注册表，看到 `0 → 33 → 67 → 99`，返回同一份 211 词转写。

单测：
- `node --test packages/openfilm/src/local-asr.test.mjs`（新增 `windowPlan` / `mergeWindows` 两条）
- `node --test packages/openfilm/studio/server/local-models.test.mjs`（新增进度路由一条）
- `node --test packages/openfilm/studio/server/captions.test.mjs`
- UI 与 server `tsc` 均通过

## 已知

- `packages/openfilm/studio/timeline-detach-audio.test.mjs` 在本机 1.0.7/1.0.8 均失败（右键菜单的 “Detach audio” 5 s 内不可见），
  与本次改动无关：把改动 stash 后在干净 HEAD 上同样失败。
- 短音频（≤30 s）不进窗口循环，行为与 1.0.7 一致。
