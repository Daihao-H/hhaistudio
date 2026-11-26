# F2 WebGL 合成层独立技术方案

- 日期：2026-11-26
- 状态：**提案，未批准，未实施**
- 范围：仅附件《后续能力执行方案书》§9.2 的 F2；不改变 F1 已交付的 SVG 色键，不包含 G 的后续功能扩展。
- 方案方法：当前状态依据仓库代码；目标状态、预算和验收门槛均为提案。

## 1. 结论与决策请求

**建议暂缓全量 DOM → WebGL 替换。** 当前预览与导出已经共享 CSS/SVG 效果编译结果，F1 色键和 G 跟踪均能在这条链路上工作。全量替换会把 DOM 布局、文字、HTML 交互、CSS 动画和导出截图同时纳入迁移范围，风险与收益不成比例。

若 F2 仍要推进，建议批准的是**渐进式 WebGL 图像合成层**：视频、图片和需要逐像素运算的效果先进 WebGL；HTML、文字和普通 CSS 效果保留 DOM。先做一个可关闭的色键/跟踪原型，用同一套预览与导出画面证明收益，再决定是否扩大范围。

本方案不授予实施许可。批准前不改渲染器、effect model、导出协议或设置项。

## 2. 当前状态与证据

| 事实 | 证据 | 置信度 |
| --- | --- | --- |
| Studio 预览从 film 文档生成 CSS 补丁与关键帧动画 | `packages/openfilm/studio/ui/src/components/ProjectView.tsx:4075-4085` | 高 |
| 效果参数只允许 number/string/boolean，效果定义包含 preview/export 适配器 | `packages/openfilm/studio/ui/src/lib/effects/model.ts:12,100,148` | 高 |
| 现有纯 CSS 效果通过 `cssBakedAdapter()` 导出 | `packages/openfilm/studio/ui/src/lib/effects/export-map.ts:33-43` | 高 |
| 导出渲染器把效果 CSS 注入 Chromium 页面后再逐帧绘制 | `packages/openfilm/src/render.mjs:279-288` | 高 |
| 视频、透明视频和 GIF 的图片渲染路径都经过 `renderTo()` | `packages/openfilm/studio/server/exports.mjs:950-959` | 高 |
| 当前生产预览不是 WebGL 场景渲染器 | Studio 的 `ProjectView` 使用 iframe/DOM 与 CSS；仓库没有对应的 WebGL 合成入口 | 高 |

架构约束因此不是“把滤镜字符串换成 shader”，而是同时保持 DOM 合成结果、文档驱动的时间线以及 Chromium 导出结果一致。

## 3. 目标渲染管线

### 3.1 预览

1. 现有 film 文档和时间线继续作为唯一输入。
2. 新增 `CompositorBridge`，只向渲染层提交两类数据：
   - 素材描述：素材 ID、类型、原片尺寸、fit/placement、当前 source time、z-order；
   - 效果描述：effect ID、规范化参数、当前时间、是否启用。
3. WebGL2 层只负责图像纹理、色键、跟踪变形和 LUT；DOM 层继续负责 HTML、文字、交互和暂未迁移的 CSS 效果。
4. 每帧先更新纹理与 uniform，再执行效果 pass，最后把结果合成到舞台。交互命中测试仍使用现有 DOM 坐标，不另建第二套编辑器状态。
5. 参数拖动只提交预览帧；文档写入、撤销与关键帧仍走现有 effect/timeline 动作。

### 3.2 导出

1. 保留 Chromium + FFmpeg 编码链，不引入第二套离屏时间求值器。
2. 导出页安装与预览同版本的 compositor bridge；渲染器按同一 film clock 推进 source time、效果参数和 tracking matrix。
3. 导出的每帧从 compositor 的最终画布读取像素；DOM 层与 WebGL 层按固定顺序合成。
4. `fxCss` 保留给未迁移效果；新增可序列化的 `fxScene`/`fxRenderPlan` 只描述 WebGL pass。二者不能对同一效果重复执行。
5. 首帧、seek、取消、透明背景和输出尺寸必须走现有渲染生命周期。

## 4. Effect model 映射

不把 shader 类型塞进 `EffectParamValue`，不把 GLSL 字符串写入 film 文档。

| 现有能力 | F2 映射 | 回退 |
| --- | --- | --- |
| `keying.color` | 规范化键色、容差、柔边、溢色参数 → 色键 shader；alpha 独立保留 | 现有 SVG filter |
| G tracking/stabilize | 当前 tracking matrix → 纹理坐标变换 pass | 现有 CSS transform 路径 |
| 3D LUT | LUT 资产 ID + 强度 → 3D 纹理采样 pass | 提示不支持并保留原画面 |
| 2D LUT、色轮、模糊、调色 | 先在 WebGL 建立与 CSS 近似结果，不经像素回归不得默认启用 | 现有 CSS/SVG |
| HTML、文字、转场、普通 CSS 动画 | 继续由 DOM 合成 | 不迁移 |

建议新增独立 `RenderAdapter`，与现有 `ExportAdapter` 并列；registry 选择渲染实现，document model 不感知 WebGL。只有注册为 `webgl` 的效果进入 GPU pass，未知效果继续走 DOM，保证前向兼容。

## 5. 性能预算

以下是原型验收目标，不是当前实测值。测试机需记录 CPU、GPU、浏览器版本、素材尺寸和并发数。

| 指标 | 目标 |
| --- | --- |
| 1080p 预览 | 单个色键 + 单个跟踪 pass，稳定 60fps；连续 300 帧掉帧率 < 1% |
| 4K 预览 | 单个色键 pass 稳定 30fps；超过预算自动降到 1080p 内部渲染 |
| GPU 纹理 | 同时在线视频纹理不超过 8 个；单纹理不超过 4096×4096；超出时降采样 |
| 显存 | 原型工作集 ≤ 512MB；不得随播放时间持续增长 |
| 参数响应 | 拖动到画面更新 ≤ 2 帧；不得每次拖动重建 shader 或纹理 |
| 导出 | 相同机器、相同素材下吞吐不低于现有路径的 90%；每帧额外 CPU 解码/读回 ≤ 8ms |
| 内存 | 30 分钟播放与 10 分钟导出前后 RSS/显存增长 ≤ 10%，且无非单调增长趋势 |

若色键原型不能达到上述预算，停止扩大迁移范围，不通过隐藏 DOM 效果或降低输出分辨率伪造达标。

## 6. 回退开关与失败策略

- 默认关闭 WebGL；通过项目级设置显式启用，并记录在本地设置而非 film 文档。
- 启动时检测 WebGL2、关键扩展、GPU 能力和素材 CORS/纹理可读性；任一不满足即整体回退 DOM。
- 运行中 context lost、纹理上传失败或 shader 编译失败时，停止提交 GPU 帧并回退 DOM；显示一次可诊断提示，不静默输出黑帧。
- 回退必须恢复素材可见性、透明度、z-order 和效果禁用状态，不能叠加 DOM 与 GPU 两份效果。
- 导出设置记录实际渲染后端；启用 WebGL 的失败任务可手动选择 DOM 重试，但不自动改变用户输出参数。

## 7. 分阶段实施边界

1. **P0 原型**：只做视频色键；新增 bridge、一个 shader、开关和 context-loss 回退；不改其他效果。
2. **P1 一致性**：加入跟踪矩阵和逐帧导出；建立预览/导出像素对照、透明通道与 seek 回归。
3. **P2 性能**：纹理池、分辨率缩放、显存与长时测试；达到预算后才评估 LUT。
4. **P3 可选扩展**：3D LUT 与选定的调色效果；每类效果独立开关、独立验收。

任何阶段失败都停留在上一阶段，不把 F2 与 F1/G 的其他修改混入同一变更集。

## 8. 验收门槛

- 同一文档、同一时间点，WebGL 与 DOM 回退的关键区域像素差 ≤ 1/255；半透明 alpha 差 ≤ 1/255。
- 视频逐帧导出至少 30 帧，覆盖 seek、启停、参数极值和 tracking matrix 变化；输出宽高逐一断言。
- 图片与视频都验证；透明视频验证 alpha，不能只验证 RGB。
- WebGL 不可用、context lost、纹理跨域失败三种路径均回到可见的 DOM 画面。
- 关键帧、撤销、禁用效果、项目重载后设置与回退行为一致。
- 性能预算全部有原始数据；完整 typecheck、UI 构建、相关单测和浏览器回归通过。
- 不读取、修改或清理 `stage-detach.ts`、`stage-detach.test.ts`、`tmp-ghost-scan.mjs`。

## 9. 待评审明确的风险

- iframe 内视频纹理上传受同源与 CORS 约束，当前代理路径是否覆盖所有素材来源需在 P0 验证。
- Chromium 截图与 WebGL 读回的色序、alpha 预乘和色彩空间需要固定约定，并以像素测试锁定。
- DOM/GPU 混合合成的层级、裁切和变换必须只有一个权威来源；P0 只支持明确列出的 placement 组合。
- 当前没有 WebGL 性能基线；第 5 节数值是提案门槛，需要 P0 实测后复核，不能当作既有性能结论。
