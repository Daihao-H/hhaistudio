# HHAIStudio 1.0.9 规格（SPEC）

- 版本目标：`apps/desktop`、`packages/openfilm`、`packages/shared` 的 `package.json` → `1.0.9`
- 依据：`d14f2619`、`5c93b7e3`、`00a9f29a`、`113c54ba` 四笔提交与 `packages/openfilm/SPEC.md`
- 原则：schema 只增不破——没有新标记的旧工程逐字节不变；本地模型能力复用共享 ComfyUI，不引新依赖；不改工程字段语义。

---

## 0. 范围

| 编号 | 内容 | 提交 |
|---|---|---|
| V1 | 音量点可为「保持」（`interp: 'hold'`），段内不滑动 | `d14f2619` |
| V2 | 音量段可缓入 / 缓出 / 双向缓动（`easeIn` / `easeOut` / `easeInOut`） | `5c93b7e3` |
| V3 | Sulphur-3（MiniMax-H3）本地视频生成，复用 MOSS 的 ComfyUI | `00a9f29a` |
| V4 | H3 画质档位（4 / 8 步）与 native int8 模型常驻 | `113c54ba` |

---

## 1. 音量点规则（`interp`）

### 1.1 语义

- 规则属于**离开该点的那一段**；没有 `interp` 就是直线（旧工程的全部段），写回时显式 `'linear'` 被归一化掉，因此旧文件不产生任何字节变化。
- `hold`：本段保持该点增益，到下一个点的那一帧跳变——需要硬切的场合，不允许被斜坡抹平。
- `easeIn` / `easeOut` / `easeInOut`：按二次曲线逼近下一点（`easeIn` 走完四分之一时间是四分之一增益变化量的十六分之一）。形状是段内行程的比例，两端精确落在点上。
- 点仍然是最多 128 个、`at` 严格递增、`gainDb` 在 −60…+12 dB；曲线存在时压过 `volume`，`muted` 仍然静音。

### 1.2 一处定义，四处读数

| 读者 | 位置 | 做法 |
|---|---|---|
| 文档校验 | `src/film-doc.mjs` | 校验 `interp` 取值 |
| 采样 | `src/volume-curve.mjs` 的 `volumeDbAt` | `hold` 在下一秒前保持，严格小于把该帧交给下一个增益 |
| 导出 | 同文件的 `volumeCurveFilter` | 生成 ffmpeg 表达式；`easeFraction` 是唯一定义，表达式是其逐字转写 |
| 混音时钟 | `volumeKnotsOf` | 把标记带到混音刻度 |
| 预览播放 | `studio/ui/src/editor/player.ts` | `hold` 用 `setValueAtTime`；缓动用 24 段短弦近似，与精确曲线最大偏差 < 0.01 dB |

### 1.3 交互与不丢标记

- 右键音量点切换规则；可选项来自内核自己的列表，界面与内核不会漂移。
- 浮层原先每次变换都把点重建为 `{at, gainDb}`，会静默抹掉新标记；现在五个变换都保留整个点；在 `hold` 段内新增点继承该规则，切分一段不改变它所画的东西。
- Web Audio 只有指数斜坡，所以缓动只能弦近似；端点由精确比例保证落点。

---

## 2. Sulphur-3 H3 本地视频

- `src/local-video-engines.mjs`：5 个 GGUF 权重定义、模型专属的 17k+5 帧对齐、ComfyUI workflow 构造、权重发现。
- `studio/server/moss.mjs`：`generateVideo` / `videoRoute`、进度阶段、复用图像的生命周期；`/api/local-video` 在 `server.mjs` 接入。
- `providers/local.mjs`：video 模型 spec，改用共享 `ModelSpec` 类型（含 `seconds` 范围），不再维护会漂移的本地副本。
- 同批修掉 4 个类型错误，其中 **`VIDEO_ID` 漏 import 是运行时 ReferenceError**：视频成功返回那一行必崩。

---

## 3. 画质档位与常驻模型

- 画质档位 speed / quality 对应 4 / 8 步采样，贯通 provider、路由、UI 与 5 份词表；metrics 记录档位；ComfyUI 状态只探一次。
- 解析 ComfyUI 新版 `SaveVideo` 输出，不再只认 `gifs` / `videos`。
- **native int8 编码器可常驻**：没有 GGUF Q3_K 的 fp32 反量化尖峰，8.7 GB 的 H3 DiT 留在显存，下一支视频省掉约 107 秒整块冷加载。
- **GGUF 编码器仍逐次卸载**：否则 12 GB 卡在 Python 层反量化时 OOM。MOSS-Image 行为不变。
- `HHAI_COMFYUI_SMART_MEMORY=1` / `=0` 可强制开启 / 关闭常驻，覆盖按路径的选择。

---

## 4. 不做

- 不改工程 schema 的既有字段语义；不新增 IPC 通道（视频走既有 HTTP 路由）；不引新的大型依赖。

---

## 5. 验证

| 检查 | 结果 |
|---|---|
| 三包 typecheck（`packages/shared`、`packages/openfilm`、`apps/desktop`） | 全绿 |
| 触及模块单测：`volume-curve`、`local-video-engines`、`moss`、`providers/local` | 50 / 50 通过 |
| 触及 UI 单测：`canvas`、`player`、`volume-curve-overlay` | 49 / 49 通过 |
| Windows 安装包 | 见 `tasks.md` |
