# HHAIStudio 1.0.9 任务清单

依据：`docs/spec/1.0.9-volume-and-h3/spec.md`
执行前置：工作区干净；每个任务独立 commit；每次改完先跑对应测试与 `tsc`。

## 进度

- [x] T1 音量点「保持」（`d14f2619`）
- [x] T2 音量段缓入 / 缓出 / 双向缓动（`5c93b7e3`）
- [x] T3 Sulphur-3 H3 本地视频，复用共享 ComfyUI（`00a9f29a`）
- [x] T4 H3 画质档位与 native int8 常驻（`113c54ba`）
- [x] T5 收口：版本 1.0.9、1.0.8 清单补勾、本规格与任务清单（`65985756`、`2066c00a`）
- [x] T6 Windows 安装包

---

## T1 / T2 音量点规则

- 数据：`interp: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut'`，段规则属于离开该点的段；无标记仍是直线，写回时 `'linear'` 归一化掉。
- 一处定义：`easeFraction`；`volumeCurveFilter` 是它的逐字转写，`volumeDbAt` / `volumeKnotsOf` / 播放器 / 浮层读同一份语义。
- 浮层五个变换保留整个点；`hold` 段内新增点继承规则；右键点切换规则，词表来自内核。
- 验证：`node --test packages/openfilm/src/volume-curve.test.mjs`、`studio/ui/src/editor/player.test.ts`、`studio/ui/src/lib/volume-curve-overlay.test.ts` 通过。

## T3 Sulphur-3 H3

- `src/local-video-engines.mjs`：5 个 GGUF、17k+5 帧对齐、workflow、权重发现。
- `studio/server/moss.mjs`：`generateVideo` / `videoRoute`、进度阶段；`/api/local-video` 接入。
- 同批修掉 4 个类型错误，含 `VIDEO_ID` 漏 import 的运行时 ReferenceError。
- 验证：`node --test packages/openfilm/src/local-video-engines.test.mjs packages/openfilm/studio/server/moss.test.mjs packages/openfilm/studio/server/providers/local.test.mjs` 通过。

## T4 画质档位与常驻

- speed / quality → 4 / 8 步，贯通 provider、路由、UI、5 份词表；metrics 记档位。
- 兼容 ComfyUI 新版 `SaveVideo` 输出。
- native int8 编码器 + 8.7 GB DiT 常驻（省约 107 s 冷加载）；GGUF 仍逐次卸载，避免 12 GB 卡 fp32 反量化 OOM；`HHAI_COMFYUI_SMART_MEMORY` 可覆盖。

## T5 收口

- 四个功能提交落库时三处 `package.json` 仍是 1.0.8，安装包会带错版本 → 升 1.0.9（`2066c00a`）。
- 1.0.8 任务清单 T3 实际已由 `26bcc848` 完成，补勾（`65985756`）。

## T6 Windows 安装包

命令（`apps/desktop` 下）：

```powershell
node scripts/release.mjs --platform=win --arch=x64 `
  --electron-dist=D:\HHAIStudio\apps\desktop\node_modules\electron\dist `
  --ffmpeg-from=D:\HHAIStudio\apps\desktop\.release\p0bak-verify\out\win-unpacked\resources\runtime\ffmpeg
```

- 本机到 github.com:443 不通（10000 ms 连接超时）：裸跑会在 FFmpeg 下载处失败；Electron 44 的缓存条目也是 1 字节的失败残留。以上两个 `--electron-dist` / `--ffmpeg-from` 用本机现成产物绕过，不下载。
- 结果：`.release/win-x64/out/HHAIStudio-v1.0.9-setup.exe`，906.2 MiB，`GATE: PASS`（静态 import 全解析、Electron 作 node 起本地模型服务、audiocpp 后端自洽）。
- SHA-256：`B5DDC56993C5E80222ADA465719405EE353D8C74BD21B8381DAC4605A15E9AD3`
- 无更新通道产物（无 `latest.yml`）；`.blockmap` 是 NSIS 差分下载的常规附属文件。

## 验证汇总（当前 HEAD）

| 检查 | 结果 |
|---|---|
| `pnpm -r typecheck` | 三包 Done |
| 触及模块单测 | 50 / 50 |
| 触及 UI 单测 | 49 / 49 |
| Windows 安装包 | 906.2 MiB，GATE PASS |
