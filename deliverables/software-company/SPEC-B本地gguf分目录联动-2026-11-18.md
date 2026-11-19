# B 批冻结实施规格：本地 .gguf 分目录 + 服务联动 + 三路生成修复

- 日期：2026-11-18
- 主理人合成依据：`be-rootcause`（后端根因）、`fe-rootcause`（前端根因）两路只读研究 + 主理人逐行复核
- 性质：这是实施的**冻结线**，worker 施工不得偏离本文已拍板的口径；发现冲突先回报，不自行改口径。

---

## 0. 用户已拍板的需求与决策（不得推翻）

1. **删除示例**：从示例清单删掉 `OpenFilm intro`（1:42）那一条。
2. **本地模型文件夹**：设置 → 服务 → 本地服务里，每个 AI 大模型可各自指定一个本地文件夹；**本期只识别 `.gguf` 权重文件**（运行环境/配置以后再打包，本期方案要预留位置、不堵后路）。
3. **分类目录**（用户本机示例，路径**不得写死**）：AI 配音 `F:\HHMXK\TTS`、AI 音乐 `F:\HHMXK\YY`、AI 音效 `F:\HHMXK\YX`。别人自己部署也要能分类加载。
4. **联动**：模型加载完成后，在设置的下拉里选某项服务/模型，左边工作台「AI 音乐 / AI 音效 / AI 配音」里显示的模型要**实时切换**；用户拍板 = **同步更新 + 三类各自独立**（改配音不影响音乐/音效）。
5. **全部刷新按钮**：三类各自加载完后，一个按钮重扫所有类别的本地模型文件夹。
6. **真源裁定（主理人）**：见 §2.1 —— 一次解决"设置"与"本地服务"两套存储互覆的问题。

---

## 1. 根因结论（已坐实，行号供参考，施工时自行核实）

### 1.1 三路生成为什么失败

- **配音 TTS**：`sampleOf()`（`local-models.mjs:327-337`）要求 `voice` 或 `reference`；没有就抛 `voice-missing`（正是日志那句）。13:17 一次成功（走 `reference` 分支，带 `assets/voice-ref.wav`）证明引擎+权重没问题。**失败 = 请求没带音色/参考，且配音路径根本读不到用户目录里选中的 .gguf。**
- **音乐 music**：`get.mjs:335-340` 的 offered 校验把 `scan:` id 挡在引擎之外——报错原文 `--model is one of ace-step-1.5-turbo with Local services` 就是这里写死的（`providers/local.mjs:33` 只列一个库 id）。而 `generateRoute:249-256`、local.mjs、local-run.mjs 都已支持绝对权重路径。**致命矛盾：文件夹模型到得了生成入口，过不了 get.mjs 这道门。**
- **音效 sfx 的 `cancelled`**：不是用户取消（真取消会 `local-models.mjs:278` 静默返回、不写日志），是错误分类 bug——`local-errors.mjs:86-88` 用正则把含 "stopped" 的任意错误（子进程没吐 JSON 时的兜底文本 `the model stopped: ...`，:198）一律贴成 `cancelled`，真实引擎错误被吞。

### 1.2 为什么"各自独立 + 实时同步"没实现

- 设置改的是 `providers.ts` 的 `state.use[verb]/model[verb]`（按 verb 分键，本来独立）。
- 工作台顶部 `AudioModelBar.tsx:19-24` 只读 `useLocalModels()` 取 `models[0]`；`AiGeneratePanel.tsx:102-111` 读 `folders?.selected`（**全局单值**）——两者都没有 `useProviders()`，所以设置改完工作台不动。
- `foldersState()`（`local-models.mjs:542-560`）只有一个全局 `prefs.modelRoot/modelFolders/modelChoice`（`prefs.mjs:25-28`），三类共享 → 改配音串到音乐/音效。
- `useLocalModelFolders()` 是组件各自 `useState`+fetch，不是全局订阅 → 已开的工作台要重开抽屉才刷新。

### 1.3 为什么本地目录里的配音 .gguf 扫不出来

- `SCAN_FAMILIES`（`local-models.mjs:490`）只收 `ace_step→music`、`stable_audio→sfx`、`yue2→music`，**TTS/clon 家族被排除**。
- `scanFolder()`（:505-507）用 `scanLibrary`（6 种扩展），不满足"只认 .gguf"。
- 家族识别 `familyOf()` + `NEEDLES`（`sfx-weights.mjs:28-91`）**已经能认 TTS 家族**（moss_tts_nano/index_tts2/qwen3_tts/cosyvoice3/voxcpm 等），不用重写识别，只需放宽白名单 + 换只认 gguf 的扫描器 `scanWeights`（同文件 :136）。

---

## 2. 冻结决策（施工线）

### 2.1 真源一元化（关键裁定）

> **providers state 是工作台显示与生成的唯一真源**；per-kind 本地目录只提供 `.gguf` 权重文件路径。

具体契约：
- 每个 kind（本期 tts/music/sfx；结构可扩展 asr/cutout/clon）在 prefs 里独立存 `{ root, folders[], selected }`。
- 用户在本文件夹区选中一个扫描出的 `scan:<abs>` 模型时：**同时** ① 写该 kind 的 per-kind `selected`，② 调 `hook.choose(kind, 'local', { model: scanId })` 把 providers.state.model[kind] 同步过去。
- 工作台 `AudioModelBar` / `AiGeneratePanel` 一律读 providers.state.model[kind]（配合全局订阅的 folders 提供模型名/路径），实现"设置选完立刻切、三类互不干扰"。
- **不得存在第二个"当前选中"真源**；若实现中发现必须两侧各存一份，先回报主理人。

### 2.2 API 形态

- 复用 `/api/local-models/folders[...]` 一套，**加 kind 维度**（统一用查询参数 `?kind=tts|music|sfx`），不另起一套并行 API。
- 无 kind 的旧请求保持原行为向后兼容。
- prefs 新增字段，`prefsOf()` 与 `prefsRoots()`（`local-weights.mjs:81-93`，直接读 prefs.json 的旁路）**两处都要读**，否则引擎侧权重链看不到用户配的目录。

### 2.3 只认 .gguf

- 文件夹扫描统一改用 `scanWeights`（`sfx-weights.mjs:136`，仅 .gguf，扩展名大小写不敏感）。
- 家族白名单按 kind 扩展：music 加 yue2；sfx 加 hunyuan_foley/thinksound/controlfoley 等；tts/clon 加 moss_tts_nano/index_tts2/qwen3_tts/cosyvoice3/voxcpm1/2/kugelaudio/inflect_v2。

### 2.4 生成链路放行（2026-11-18 实施期最终定稿：前后端已对齐、独立验证 PASS）

**统一请求契约（最终形态）**：
- **sfx/music**：只发 `body.model`（`scan:` id 或库 id），前端不发 weights；后端从 scan: id 解析权重。
- **tts**：发 `body.model`（scan: id 或库 id）+ `body.weights`（当 model 是 scan: 时，前端用 `scanAbsOf()` 解出的绝对路径；库/内置模型不发）——这是更稳健的双发超集。后端两条都兼容：**优先 `body.weights`（isAbsolute 校验后 resolve），为空则回落到 `body.model` 的 scan: 用 `scanAbs()` 自解析**，两者都无则走全局链（开箱 TTS 不受影响）。
- 说明：实施期曾两度改判契约（先只发 model、再 tts 加 weights、最终定为双发超集）。以本条为准；独立验证 V2 已确认前后端逐字段一致，双发被判为"已对齐的实现期演进、非缺陷"。

- **sfx/music（A1 + A2，2026-11-18 实施期实测修正）**：`get.mjs:338` 拒绝条件加例外 `provider.id==='local' && model.startsWith('scan:')`（限定 local + scan: 前缀，不无条件放行 scan:，避免 scan: 绝对路径流到云端 provider 绕过其白名单）。`providers/local.mjs` run() 把 scan: id 解析成绝对权重 + extra.family/weights（已有代码，勿破坏）。
  - **A2 保留（usable() 纳入 scan 模型）**：早期基于静态分析判"有循环依赖、不做"，实施期实测推翻——`providers/index.mjs:80-82` 的 `provider.ready && !provider.verbs.includes(verb)` 门会在 chooseProvider 阶段**先于** get.mjs 拦截 scan: 请求（报 "No local model for X is installed and on"）；local 的 verbs=kinds(usable())，usable 不纳入 scan 模型则 verbs 不含该 kind，根本到不了 get.mjs 放行。实测 import smoke 正常、201 项测试全绿、tsc 0 error，无运行时循环依赖。故 A2 是 A1 的必要配套，保留。
- **tts/clon（关键，与 sfx/music 链路不同）**：tts/clon 在 local-models.mjs:221 提前 return voiceRoute，**不经过 get.mjs 门**；其 model 是引擎 loader id（moss_tts_nano 等）。后端 voiceRoute/speakRun/cloneRun 收到 `body.model` 若为 `scan:` id：用 `scanAbs()` 解析绝对路径、`familyOf(abs)` 派生 family；绝对路径作 weights 入参（决定 --model），family 映射到 MODELS（local-engines.mjs:47-57）的 loader id 传给 pickModel（决定 --family）；`local-engines.mjs` 的 speak/runAudiocpp/cloneVoice 加显式 weights(+family) 入参并优先使用，local-run.mjs:69-70 展开 options 自动透传（无需改 local-run）。
  - **防呆**：派生家族不在 MODELS（moss_tts_v15/higgs_audio_tts/breeze_tts 等）时必须显式报错 model-missing/engine-failed，**禁止静默回落第一个可用模型**（否则"权重对、家族错"会用错引擎）。
  - **兼容**：`body.model` 为库 id（非 scan:）或为空时走现有 loader 路径，回落全局权重链，不破坏开箱 TTS。
- `local-engines.mjs` 的 speak/cloneVoice/runAudiocpp 增加显式 weights 入参并优先使用（照 `local-audio.mjs:121-123` 写法），否则 TTS 仍按全局链找权重。

### 2.5 运行环境预留（本期不实现，只留位）

- per-kind 配置结构里为将来"引擎/依赖随包"预留扩展位（如每 kind 可有 `runtime` 字段），**本期不写死任何 `F:\...` 子目录常量**；`local-weights.mjs:37/39/40` 的出厂硬编码保持现状，不再新增。

### 2.6 universal（别人部署可复用）

- 目录由用户在设置里自行选择（folder picker），代码里**不得出现** `F:\HHMXK\TTS` 等具体路径；`F:\HHMXK` 仅是文档里的示例值。

---

## 3. 改动清单（按文件，施工边界）

### 后端（worker A）
| 文件 | 改动 | 作用 |
|---|---|---|
| `studio/server/prefs.mjs` | 新增按 kind 的 `{root,folders[],selected}` 字段；`prefsOf()` 校验规范化 | 持久化"每类各自目录+选中" |
| `studio/server/local-models.mjs` | foldersState/foldersRoute/scanFolder/scanModels 加 kind 维度；scanFolder 改 scanWeights；SCAN_FAMILIES 按 kind 扩展；scan: 家族校验放宽；voiceRoute/speakRun/cloneRun 接收并透传选中权重；answer()/logRun 记录 LocalError.detail | 分目录 + 只认 gguf + TTS 用上选中权重 + 错误信息不再被吞 |
| `studio/server/get.mjs` | runGet:335-340 对本地 scan: id 放行 | 解除文件夹模型的致命阻塞点 |
| `studio/server/providers/local.mjs` | usable() 把每类文件夹模型纳入 offered；tts/clon run 透传 weights | 让 scan: 模型出现在下拉且能跑 |
| `src/local-run.mjs` / `src/local-engines.mjs` / `src/local-weights.mjs` | 按 §2.4/§2.2 加显式 weights 入参、按 kind 限定根目录、读新 prefs 字段 | 引擎侧用上用户目录权重，三类不串 |
| `studio/server/sfx-weights.mjs` | 一般无需改；确保调用方一律用 scanWeights | 统一入口 |

### 前端（worker B）
| 文件 | 改动 | 作用 |
|---|---|---|
| `ui/src/lib/local-models.ts` | ModelFolders 改 per-kind map；useLocalModelFolders 改**全局订阅**（照 providers.ts 的 useSyncExternalStore 模式）；加按 kind 的 setRoot/addFolder/removeFolder/select/refreshAll；ScanModel.kind 扩 tts | 联动基础设施 + 三类独立 |
| `ui/src/components/settings/LocalModels.tsx` | 文件夹区按 kind 渲染三块（或 tab）；所有 foldersAct 带 kind；select 时同步 hook.choose；放"全部刷新"按钮 | 每类配目录 + 真源同步 + 刷新 |
| `ui/src/components/settings/ModelFolderSection.tsx` | props 加 kind；选项只用该类数据 | 分类 UI |
| `ui/src/components/library/sfx/AiGeneratePanel.tsx` | chosen 改读 providers.state.model[verb]/per-kind selected，去掉全局 selected 优先级；body.model 用可被后端接受的 id | 工作台跟随 + 不再发会被拒的 model |
| `ui/src/components/library/audio/AudioModelBar.tsx` | view 优先用 per-kind 选中模型而非 models[0] | 顶部模型名实时切换 |
| `ui/src/components/library/audio/AudioWorkbench.tsx` | tts 表单 body 带 model（per-kind 选中）；voiceId 空时不静默 return | 配音用上选中模型 |
| `ui/src/lib/providers.ts` | choicesOf 数据来源必要时纳入 scan 模型（配合后端 usable） | 下拉能显示本地模型 |

### i18n（worker C）
- `ui/src/i18n/` 5 包（en 为权威源先改，再 es/ja/ko/zh-CN）新增约 7 键：
  `settings.local.rootDir.refreshAll='全部刷新'`、`refreshing='正在重新扫描…'`、`refreshed='已刷新全部模型'`、`refreshFailed='刷新失败，请重试'`、`ggufOnly='仅识别 .gguf 权重文件'`、`forKind='{kind} 的模型文件夹'`、`selectForKind='为{kind}选择模型'`；可选 `audioWork.model.changed='模型已切换为 {name}'`。
- 键路径/占位符五语一致；执行后才改中文可见面。

### 示例删除（worker A 或独立小改）
- `packages/openfilm/examples-index/examples.json` 第 12–18 行整条删掉。
- `apps/desktop/src/studio-refs.test.mjs:139` 的 `openfilm-intro` 测试夹具一并移除（口径干净；不影响功能）。

---

## 4. 验收标准（DoD）

1. **分目录**：设置里能分别为 tts/music/sfx 指定文件夹，选 `F:\HHMXK\TTS/YY/YX`（或任意测试目录）后各自扫出 `.gguf`；非 .gguf 文件不出现。
2. **只认 gguf**：放一个 .pth/.onnx 进目录，UI 不显示。
3. **联动**：在设置里改配音的服务/模型 → 左边 AI 配音工作台顶部模型名与生成实际用的模型同步变；改配音不影响音乐/音效；不必重开抽屉。
4. **全部刷新**：按钮一键重扫三类，状态反馈正确。
5. **三路生成**：每一路用本地目录选中的 .gguf 能真正生成出音频（配音需带 voice/reference）；失败时错误信息是真原因，不再一律"被停掉了"。
6. **通用性**：代码里无任何 `F:\HHMXK\...` 具体路径常量。
7. **回归**：相关单测 + `node --test` 全绿；五语包键一致；不触发正式构建、不动正式安装包、不改 `~\.hhai-studio\` / `~\.openfilm\` 用户数据（测试用隔离 home）。

---

## 5. 施工铁律（沿用项目既有）

- 改前备份到仓库外 `D:\HHAiStudio-backups\20261118-B-local-gguf\`，仓库内 `*.bak-*` 必须为 0。
- `.mjs/.ts/.json/.md` UTF-8 无 BOM + 纯 LF（`.ps1` 例外带 BOM）。
- 不动正式包 `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`；不动用户目录。
- 简洁为荣、复用优先；注释关键处用中文；禁止 `as any`/`@ts-ignore` 掩盖类型问题。
