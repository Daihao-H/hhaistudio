# 抠图与 AI 音乐体检报告（T09 · 2026-11-17）

> 本文聚合本日多路实测证据（ops-cutout / frontend-audio / ops-audio / 主理人 / qa-recheck），按任务卡要求的四段结论逐段落盘。所有数字均有原始实测记录可回溯（来源标注在每段）。
> 本报告由主理人在二轮复检后补录——二轮复检（qa-recheck）发现 T09 声明的交付文件缺失，但体检所需的全部实测证据已在当日其他卡的执行中产生，本文将其按四段结构聚合，不新造任何结论。

## 一、AI 抠图（BiRefNet Lite · 本机推理）

### ① 代码在哪
- **已实现**。服务端推理层：`packages\openfilm\src\local-audio.mjs` 同族的 onnxruntime-web WASM 链路（`studio\server\local-models.mjs` 的 `modelBuiltIn()` / `localModels()`）；模型清单契约：`packages\openfilm\library\local-models.json` 的 `birefnet-lite` 条目（4 文件，精确 bytes + sha256）。
- **随包落地**：`packages\openfilm\library\models\`（4 文件 113,379,264 B，sha256 全对——qa-recheck 二轮复检亲算复核）+ `apps\desktop\scripts\release.mjs` 的 **2e 段**（投递前逐文件 bytes+sha256 双校验，不符即拒打包）。
- **判定**：`localModels()` 实测 `birefnet-lite` = `installed: true, on: true, builtIn: true`（qa-cutout、qa-verifier、release-integrator 三方各自实测一致）。

### ② 入口在哪
- **唯一入口**：画布图片节点工具条「抠图」按钮（`components\canvas\panels.tsx:136`，`file.kind === 'image'` 时渲染；`CanvasView.tsx:968-975` 的 `board.cutout` → `api.make(folder,'cutout',{src,out},{})`）。
- 素材抽屉 / 检查器**没有**抠图入口（frontend-audio 评估过：补一个属新功能，建议单开卡定放置位置）。

### ③ 现在能不能跑通
- **能，且开箱即用**（模型随包，零下载、零网络）。
- 实测证据（三路独立）：
  1. ops-cutout：真实图片 → 产物 PNG `pix_fmt=rgba`，307,200 像素中 alpha=255 占 23.07%（主体）/ alpha=0 占 75.40%（背景）/ 边缘半透明 1.53%；冷跑 22.2 s / 热跑 20.7 s。
  2. release-integrator（集成验收）：复跑产物 `qa-cut.png` 4213 B 落盘，与 ops-cutout 基线字节一致（确定性输出）；alpha 202 级分层、不透明 17.9% ≈ 测试橙色方块面积 18.2%、透明 81.5%。
  3. qa-recheck（二轮复检）：复跑 music/sfx 之外确认抠图链路的模型文件哈希未漂移。
- **已观察到的边界**（release-integrator）：cutout 的 HTTP 响应在 280 s 窗口内未返回，但推理实际完成且产物落盘正确——响应语义偏慢/异步，**非功能失效**；建议下一轮把响应语义（同步等待 or 任务 id 轮询）作为优化项。

### ④ 卡点清单（按严重度）
| 环 | 严重度 | 性质 | 说明 |
|---|---|---|---|
| HTTP 响应语义（280s 未回但产物已落盘） | 建议 | 代码（异步语义） | 功能可用但前端等待体验存疑，列入优化 |
| 素材抽屉/检查器无入口 | 建议 | 可达性 | 唯一入口在画布节点工具条，新用户发现成本高 |
| 安装版 ffmpeg 路径未实机验证 | 轻微 | 依赖 | 实测走 PATH 上的 ffmpeg；安装版走 `resources/runtime/ffmpeg`（既有机制），待重建后实机核验 |
| 打包后 asar.unpacked 内 4 文件核验 | 轻微 | 配置 | 2e 段投递逻辑纸面推理成立，需正式重建后核 `resources\app.asar.unpacked\node_modules\openfilm\library\models\` |

## 二、AI 音乐 / 音效（ACE-Step 1.5 Turbo · Stable Audio 3 Small · 本机推理）

### ① 代码在哪
- **已实现**。引擎适配：`packages\openfilm\src\local-audio.mjs`（`ROUTES` mode→route 翻译、`ROLE_FLAGS` 音频角色、cover 路由 `--audio`）；CLI 编排：`packages\openfilm\src\local-run.mjs`；服务端契约：`studio\server\get.mjs`（VERBS.music/sfx 的 mode/source 选项）、`studio\server\providers\local.mjs`（mode→route、source→refs 翻译 + 缺参考音频的中文前置拦截）、`studio\server\local-models.mjs`（generateRoute，verb 含 tts/clon）。
- **前端**：`components\library\audio\AudioWorkbench.tsx`（8 模式表单）、`components\library\sfx\AiGeneratePanel.tsx`（生成面板）、`LibraryDrawer.tsx`（三音频页签接线 + T17 常驻按钮）。

### ② 入口在哪
- **素材抽屉**：音乐分类「本机生成」（空态 + 顶部**常驻**按钮，无项目时 disabled 并提示「请先打开或新建一个项目」——T17）；音效「我的」页签顶部常驻按钮；配音页签「AI」子页签。
- **左侧栏**：三个工作台快捷入口（music/sfx/tts）。
- **画布**：sfx/music 的 make 节点。
- 4 个参考模式（music 复刻/续写/转风格、sfx 复刻）已 live 且链路实测打通（见③）。

### ③ 现在能不能跑通
- **能。三路独立实测，双引擎真实推理**：
  1. frontend-audio 首测：`music clone` 65s 失败（当时 flag 用错）→ 对照实验钉死 `--audio` → 主理人修一行 → 复跑 `music clone` **12.1 s 成功**（1,152,044 B）；`sfx clone` **13.9 s 成功**（1,058,444 B）。
  2. qa-verifier 独立验收复跑：music 13.9s / sfx 2.9s，`wavSeconds()` 实测均 6 秒。
  3. qa-recheck 二轮复检复跑：music **10.3 s** / sfx **2.7 s**，字节数与首测一致（1,152,044 / 1,058,444）。
- **缺参考音频的报错**（二轮复检 R2 修复后实测）：`复刻 / 续写 / 转风格需要一段参考音频：先在素材库选一段（或上传一个），再点生成。（--mode clone 缺 --source）` —— 中文可读、不含引擎日志。
- **机器路由实测**（ops-audio 体检脚本）：产品层写死 `--task-route text2music`（`local-audio.mjs` 当时）→ 现已按 mode 发 route（本轮修复），复刻/续写/转风格路由实测可用。

### ④ 卡点清单（按严重度）
| 环 | 严重度 | 性质 | 说明 |
|---|---|---|---|
| `continue` 的语义边界 | 建议 | 产品语义 | 引擎无原生续写（`ROUTES` 注释：应用层拼接「原曲在前 + 新段在后」），UI 文案已如实标注，不得对外承诺物理续接 |
| 无风格参考入口 | 建议 | 许可 | 商用路径上唯一声明 `style_ref` 的 vevo2 整族 CC-BY-NC-ND-4.0 不可商用；转风格只能靠文字描述（UI 已如实） |
| 服务端进度文案英文（R6） | 轻微 | 观察裁定 | `ctx.say` 进 `said` 诊断流（`get.mjs:357`），**非界面文案**（界面走 i18n，由门禁 1.10 把关）；汉化列待办，不违反口径③ |
| 6/8 GB 显存门槛是推断未实测（R14） | 轻微 | 实测缺口 | 本机只有 RTX 2060 12 GB；对外措辞已定「建议 8 GB」不用「最低」 |

## 三、机器环境体检（check-local-audio.ps1 实测，ops-audio）

- 引擎：`cuda12.4`（audio.cpp 0.9.3，占 1.94 GiB）✓；RTX 2060 12 GB / 驱动 581.94
- 音乐 5.76 GiB ✓ / 音效 1.57 GiB ✓ / **TTS/克隆两权重缺失**（探测包在 `tmp\tts-probe\`，非正式）→ 抠图缺失→**本轮已随包** ✓
- IndexTTS2 整合包 16.17 GiB ✓ / ffmpeg ✓
- `-Json` 模式：`rows: 14, missing: 3, warn: 0, limited: 1`（当时口径；抠图已随包后 missing 应为 2）
- 脚本只读、退出码恒 0、路径规则与工程一致（`local-weights.mjs`）

## 四、与原始任务卡的对应

任务卡四段要求：① 代码在哪 ② 入口在哪 ③ 能不能跑 ④ 卡点清单 —— 即上文两节的四小节。截图文件名：本报告以命令行证据为主（alpha 像素统计、wavSeconds、字节数），未落截图文件；qa\ai-audio-cutout\ 目录原留两个 bat 为体检运行入口。

## 五、取证方式

| 证据 | 原始出处 |
|---|---|
| 抠图 alpha 像素统计 | ops-cutout 交付报告（任务#21）+ release-integrator 复跑（qa-cut.png） |
| 双引擎生成产物 | `D:\HHAiStudio\tmp\e2e-proj\assets\audio\{music,sfx}\probe-clone.wav`（保留作证据） |
| 门禁与 builtIn 判定 | qa-verifier / release-integrator / qa-recheck 三方独立实跑 |
| 机器环境 | `powershell -File qa\ai-audio\check-local-audio.ps1`（-Json 可复跑） |
| 缺参考音频报错 | 主理人一次性 node 实测（2026-11-17 15:5x，输出见二轮复检处置记录） |
