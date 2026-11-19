# R11–R14 规范：AI 音乐表单 / 生成素材删除 / 音频波形 / 区间预览拖拽

- 日期：2026-11-19
- 代码库：`D:\HHAIStudio`（packages/openfilm）
- 路由专家：`state-machine-correctness`（primary，medium）
- 状态：待批准后执行

## 1. 用户要求（原文拆解）

1. **R11** AI 音乐删除「要做什么」输入框（那是 AI 音效的提示框，不要混淆），音乐只需要**歌词框 + 风格框**，并且能正常生成。
2. **R12** 生成后的素材（`saved/generated/` 下）可以删除。
3. **R13** 素材库的音频都有波形缩略图。
4. **R14** 点击音频打开预览窗口，选择区间片段，拖拽导入时间轴；适用于所有音频。

## 2. 不变量（实现前先立规矩）

| 编号 | 类型 | 不变量 |
| --- | --- | --- |
| I1 | Safety | music 模式**永不**渲染音效的 prompt 输入框（`#ai-audio-prompt` 只在 `verb === 'sfx'` 时存在）。 |
| I2 | Safety | music 请求体只带 `prompt`（= 歌词或风格的兜底）+ `lyrics` + `style`；不再出现独立「要做什么」语义。 |
| I3 | Liveness | 只填风格（歌词留空）也能生成成功（ace_step 与 yue2 均覆盖）。 |
| I4 | Safety | 删除只删 `saved/generated/` 下的 Saved 副本；项目内 `audio/music|sfx/…` 副本与时间轴引用不受影响（时间轴不悬空）。 |
| I5 | Safety | 删除失败（409 占用）时不从列表移除该项（无幽灵行）。 |
| I6 | Safety | 拖拽只落**选中区间**：`clip.time = [in, out]`，落点时长 = `out - in`，与预览一致。 |
| I7 | Safety | 选区非法（`out <= in`、越界）时拒绝拖拽并夹到合法区间。 |
| I8 | Liveness | 素材库中每一类音频列表都有波形（生成列表、结果列表、个人音效、素材库音效/音乐、媒体瓦片）。 |

已知放宽：媒体/Saved 瓦片已有波形（`MediaPreview` → `AudioPreview`），若时间不足，R14 在瓦片上保持既有「打开查看器」，其余四处全部接入。

## 3. R11：AI 音乐表单

文件：`packages/openfilm/studio/ui/src/components/library/sfx/AiGeneratePanel.tsx`

1. `verb === 'music'` 时不渲染 prompt 区块（第 220–222 行的 `<label htmlFor="ai-audio-prompt">` 与 `<textarea>`），改由 `verb === 'sfx'` 分支渲染。
2. 音乐字段顺序固定：人声/纯音乐 `RadioPills` → 歌词（仅 `vocal`）→ 风格（必填）。
3. 生成入口改为：
   ```ts
   const asked = verb === 'music' ? (lyrics.trim() || style.trim()) : prompt.trim();
   if (!asked || !root || busy || (verb === 'music' && !style.trim())) return;
   ```
4. 请求体：
   ```ts
   const body = {
     folder: root, verb, prompt: asked, seconds, model: chosen, steps,
     ...(seed…) ,
     ...(verb === 'music' && vocalMode === 'vocal' && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
     ...(verb === 'music' && style.trim() ? { style: style.trim() } : {}),
   };
   ```
   `prompt` 对 music 只是服务端必填与引擎 `--text` 的兜底（服务端 `local-models.mjs:273-274` 强制非空）；语义字段是 `lyrics`/`style`。
5. 按钮 `disabled`：`!root || busy || (verb === 'music' ? !style.trim() : !prompt.trim())`。
6. 保留 `needsStyle`（yue2 无风格）作为额外拦截，但音乐整体已要求风格，文案复用 `aiAudio.styleNeeds`。
7. i18n：新增 `aiAudio.musicLyricsHint`? 不新增，沿用 `aiAudio.lyrics` / `aiAudio.style` / `aiAudio.styleHint`（五语言已有）。

## 4. R12：生成素材删除

文件：`AiGeneratePanel.tsx`；服务端无需改动（`DELETE /api/saved/files?path=` 与 `savedActions.remove` 已存在，`lib/saved.ts:98`）。

1. `mine` 行右侧加删除按钮（`Trash2`，`aria-label={t('aiAudio.delete')}`）。
2. 二次确认（内联，不用 `window.confirm`）：第一次点击进入 3 秒的「确认删除」态，第二次执行。
3. 执行：`const r = await savedActions.remove(f.path)`；`r !== 'ok'` 时 toast/内联错误（`aiAudio.deleteFailed`），**不**从列表移除；成功后 `await readMine(); refreshSaved();`。
4. i18n（zh-CN/en/ja/ko/es）：`aiAudio.delete`、`aiAudio.deleteConfirm`、`aiAudio.deleteFailed`。

## 5. R13：波形缩略图

1. 新建 `packages/openfilm/studio/ui/src/components/library/audio/AudioPeakWave.tsx`
   - props：`{ url: string; className?: string; played?: number }`
   - 复用 `loadWavePeaks`（`@/lib/workspace-resources`）+ `normalizeWavePeaks`（`@/lib/waveform-columns`），108 根 SVG 竖条，样式与 `LazyWaveform` 一致（`var(--text-faint)`，已播放部分 `var(--accent)`）。
   - 读不到时画一条 hairline（不阻塞行高）。
2. `AiGeneratePanel` 的 `mine` 行（当前只有播放按钮 + 文件名）：插入 `AudioPeakWave`，URL = `/api/saved/media?what=wave&path=${encodeURIComponent(path)}&v=0`。
3. `AudioResultList.tsx`：`item.play` 存在时在行下方画 `AudioPeakWave`（同 URL 规则）。
4. 已具备、仅做真机核验：素材库音效/音乐（`AudioList` 的 `Wave` 遮罩）、个人音效库（`LazyWaveform`）、媒体瓦片（`MediaPreview` → `AudioPreview` canvas）。

## 6. R14：区间预览与拖拽

### 6.1 拖拽载荷（`packages/openfilm/studio/ui/src/lib/resource-drag.ts`）

- `ResourceDragItem` 增加 `inMs?: number; outMs?: number`（源文件内的选区）。
- `normalizeResourceDragItem` 收集：仅当两者都是正有限数且 `outMs > inMs` 才保留。

### 6.2 落点写入（`packages/openfilm/studio/ui/src/lib/asset-timeline.ts`）

- `assetClipElement(file, stage)`：当 `kind === 'audio'` 且 `inMs/outMs` 合法时追加 `time: [inMs/1000, outMs/1000]`。
- 拖拽时调用方把 `durationMs` 设为 `outMs - inMs`，因此 `dropDurMsOf`、落点预览、`roomFor` 时长三者天然一致（不新增参数）。

### 6.3 预览弹窗（新建 `packages/openfilm/studio/ui/src/components/library/audio/AudioClipDialog.tsx`）

```ts
export interface AudioClipSource {
  path: string;            // 写进 film.html 的路径（项目相对或 Saved 相对）
  name: string;
  playUrl: string;         // <audio src>
  peaksUrl?: string;       // JSON peaks（Saved/个人文件）
  waveImageUrl?: string;   // 遮罩图（素材库内置音频）
  durationMs?: number;
  dragBase: ResourceDragItem; // 拖拽基础载荷（path/kind/bring/saved…）
}
```

- 遮罩：`role="dialog" aria-modal`，标题 = name，Esc/关闭按钮退出，点遮罩退出。
- 播放：`<audio>` + 播放/暂停；拖动波形或进度条 seek。
- 选区：`inMs/outMs` 两个手柄（指针拖拽），选区底色 `var(--accent)` 15%，显示 `0:03.2 – 0:07.8（4.6s）`；默认整段；最短 100ms；越界夹取。
- 拖出：右下「拖到时间轴」抓手，`dragstart` → `setResourceDragData(e.dataTransfer, { ...dragBase, durationMs: out - in, inMs, outMs })` + `dragPicture(e)`，`dragend` → `clearResourceDrag()`。
- 兜底按钮「放入时间轴」（可选，复用宿主 `onAdd`）——本期不做，保持单一拖拽通道。
- 峰图来源二选一：`peaksUrl` 走 `loadWavePeaks`（SVG），`waveImageUrl` 走 CSS mask（同素材库 `Wave`）。

### 6.4 接入点（点击音频即开窗）

| 位置 | 接线 |
| --- | --- |
| `AiGeneratePanel` 的 `mine` 行 | 点击行打开弹窗（原单行播放移除，播放移入弹窗）；删除按钮 `stopPropagation` |
| `AudioResultList` 的 `done` 行 | 行体点击打开弹窗；播放按钮保留 |
| `SfxRow`（个人音效库） | 点击行打开弹窗；`playUrl = fileUrl(asset.id)`，`peaksUrl = /api/sfx-library/wave?...`（以 `lib/api.ts` 现成峰接口为准，无则退回 `<audio>` 播放） |
| `AudioList` 的 `SoundRow` / `MusicCard` | 点击打开弹窗；`playUrl = libraryUrl(item.id)`，`waveImageUrl = waveUrl(item)`，`dragBase = libraryDragItem(item)` |
| `MediaPool` 音频瓦片 | `p.onPress` 中 `file.kind === 'audio'` 改为开弹窗；`playUrl = savedSources.file(file)`，`peaksUrl = savedSources.wave(file)`，`dragBase` 沿用该瓦片现有拖拽载荷 |

- 弹窗为全局单例由各列表本地 `useState` 持有即可（同时只会有一个）。
- 拖拽仍走 `Timeline.onAssetDrop` → `ProjectView.dropAsset`，无需改时间轴逻辑。

### 6.5 i18n（五语言）

`audioClip.*`：`title`、`range`（“{a} – {b}（{n}s）”）、`whole`（“整段”）、`dragToTimeline`、`play`、`pause`、`close`、`waveLoading`。

## 7. 验证

1. `pnpm --filter openfilm typecheck` → 0 error。
2. 单测：`lib/resource-drag`（inMs/outMs 归一）、`lib/asset-timeline`（trim 写入 `time`）；`pnpm --filter openfilm test` 全绿。
3. 出包 build-047（命令同 build-046），要求 `GATE: PASS` + `BUILD_EXIT=0`。
4. 真机 Playwright（9333 CDP）：
   - 音乐面板：断言 `#ai-audio-prompt` 不存在、`#ai-audio-lyrics`/`#ai-audio-style` 存在；只填风格 → 生成成功（ace_step，6s）。
   - 生成列表：出现波形、删除两次点击后行消失且 `/api/saved/files` 不再含该文件。
   - 预览弹窗：选区 2.0–5.0s → 拖到时间轴 → 新 clip `time = [2,5]`、块长 ≈ 3s。
   - 素材库音效/音乐、个人音效库各开一次弹窗，确认波形与拖拽载荷。

## 8. 不做（明确排除）

- 不新增服务端删除/波形接口（已存在）。
- 不改音频引擎参数与模型家族判定。
- 不改时间轴落点算法（仅让 `assetClipElement` 认识 trim）。
- 不做「放入时间轴」按钮（拖拽是唯一通道，避免两条路径不一致）。
