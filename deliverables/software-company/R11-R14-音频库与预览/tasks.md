# R11–R14 任务清单

依赖顺序：T1 → T2 →（T3 可并行）→ T4 → T5 → T6

| ID | 任务 | 文件 | 验收 |
| --- | --- | --- | --- |
| [x] T1 | 音乐表单去 prompt：music 只留歌词+风格；生成条件/请求体改以 lyrics/style 为准 | `studio/ui/src/components/library/sfx/AiGeneratePanel.tsx` | 真机：`#ai-audio-prompt` 不存在，`#ai-audio-lyrics`/`#ai-audio-style` 存在；只填风格按钮可用并生成成功（`saved/generated/music-20261119-1156.wav`，6.0s） |
| [x] T2 | 生成素材删除：二次确认 → `savedActions.remove` → `readMine` + `refreshSaved`；失败不移除 | `AiGeneratePanel.tsx`、`i18n/{zh-CN,en,ja,ko,es}.ts`（`aiAudio.delete*`） | 真机：两次点击后行消失，`/api/saved/files` 不再含该文件 |
| [x] T3 | 波形组件与接入 | `studio/ui/src/components/library/audio/AudioPeakWave.tsx`；`AiGeneratePanel.tsx`、`audio/AudioResultList.tsx` | 真机：新生成行带波形 SVG；无峰时 hairline；懒加载 |
| [x] T4 | 拖拽 trim 载荷与写入 | `lib/resource-drag.ts`、`lib/asset-timeline.ts`、`resource-drag.test.ts`、`asset-timeline.test.ts` | 19/19 通过；真机载荷 `in=0 out=3000 dur=3000` |
| [x] T5 | 预览弹窗 + 接入 | 新建 `audio/AudioClipDialog.tsx`；改 `AiGeneratePanel`、`AudioResultList`、`sfx/SfxRow.tsx`、`sfx/SfxLibraryPanel.tsx`、`library/AudioList.tsx`、`library/LibraryDrawer.tsx`；i18n `audioClip.*` | 真机：素材行与个人音效（音效（本地）› 我的音效）点击均开窗；波形、区间手柄、Esc 关闭正常 |
| [x] T6 | 类型检查 + 单测 + build-050 + 真机验收 | `release.mjs`、`verify-r11r14.mjs` | typecheck 0 错；build-050 `GATE: PASS` `BUILD_EXIT=0`；真机全项 PASS（含真实拖放：时间轴元素 618 → 626） |

## 真机验收（build-050，CDP 9333）

```
PASS  R11 music: no #ai-audio-prompt
PASS  R11 music: #ai-audio-lyrics
PASS  R11 music: #ai-audio-style
PASS  R11 music: generate enabled with style only
PASS  R11 music: a made row appeared  —— saved/generated/music-20261119-1156.wav
PASS  R13: the made row has a waveform
PASS  R14: the preview opened
PASS  R14: the preview shows the waveform
PASS  R14: the sound reports its length
PASS  R14: the part can be picked  —— 0:00.0 – 0:06.0（6.0s） → 0:00.0 – 0:03.0（3.0s）
PASS  R14: the drag carries exactly the picked part  —— in=0 out=3000 dur=3000
PASS  R14: the picked part landed in the timeline  —— 618 → 626
PASS  R14: Escape closes the preview
PASS  R12: the row is gone from the list
PASS  R12: the Saved file is gone
PASS  R14: a personal sound opens the preview
ERRORS: []
```

## 实现备注

- 预览遮罩 `pointer-events-none`、弹窗本体 `pointer-events-auto`：拖拽命中测试必须落到后面的时间轴，否则遮罩会把每次 drop 吞掉（这是 R14 能真正落片的关键）。
- 手柄放在轨道「内侧」：轨道 `overflow-hidden`，原先 `-translate-x-1/2` 的末端手柄一半在裁剪区外，点不到。
- 音频元数据可能晚到：长度未知时显示「读取音频…」并禁用拖拽，避免落一个 1ms 的片段。
- `dragPicture` 会克隆拖拽元素作为拖影（`data-audio-clip-drag` 在拖拽期间出现两份），属既有机制，非重复弹窗。

## 未纳入（按 spec §2 放宽）

- 媒体/Saved 瓦片的点击仍是既有查看器；瓦片已有波形，整段拖拽不变。
- 素材库「音乐」分类按现版本就是 AI 工作台（无独立音乐卡片列表），`MusicCard` 的接线留作该列表回归时的现成入口。
