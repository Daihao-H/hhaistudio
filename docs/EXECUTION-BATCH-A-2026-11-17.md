# HHAIStudio · 批次 A 执行简报（交付给独立 Agent）

> 完整方案见 `D:\HHAiStudio\docs\EXECUTION-PLAN-REMAINING-2026-11-17.md`（18 张任务卡全文）。**本文是批次 A 的独立入口**，执行者读完本文即可开工；需要更深的背景时再回查主方案。
> 制定时间：2026-11-17 11:3x
> 工作区：`D:\HHAiStudio`（Windows / PowerShell 5.1 / Node / pnpm via npx）

---

## 0. 本批要做什么（5 张卡，按顺序推进）

| ID | 角色 | 任务 | P0 | 状态 |
|---|---|---|---|---|
| T01 | 产品文档 | 阶段1 文档回填 + R-LOCALE-01 写进口径 | ✓ | **已部分完成**（见 §4） |
| T02 | 运维部署 | 打包只保留中文：构建开关 + 产物验证脚本 | ✓ | 未开始 |
| T05 | 桌面端开发 | 收尾：一键复验脚本 `run-all` + D 系列 + 诊断包导出 | ✓ | **已 ~90%**（见 §4） |
| T10 | 架构师 | 音频域总方案：引擎选型 + 信息架构 + 契约定稿 | ✓ | 未开始 |
| T11 | 运维部署 | 音乐三能力实测（复刻 / 续写 / 转风格） | ✓ | 未开始 |

**只做这 5 张卡，不要提前做批次 B / C**（B/C 会与后续派工撞车）。每张卡完成后回报四项：**做了什么 / 产物在哪（绝对路径）/ 怎么验证 / 结论一句话**。

**并发建议**：同时在跑的 Agent 不超过 4–5 个。2026-11-17 07:44–07:47 平台出现过一次模型服务限流，16 个任务在该窗口内被拦腰中断。

---

## 1. 三条铁律（违反即需返工）

1. **不得触发正式构建/重建**，不得覆盖 `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`。当前唯一有效正式包：**313,600,554 字节 · SHA256 以 `EF99E4A3` 开头 / `EDC14D` 结尾**（2026-11-17 05:06:00，版本 0.3.2，feed none，未签名）。不可变副本：`apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` + 同名 sha256 旁注。**任何重建都会让已完成的实机复验结论作废。**需要验证构建时，输出必须落在 `.release\` 下的临时目录。
2. **不得删除或改写用户数据**：`~\.hhai-studio\`（我们的数据目录）与 `~\.openfilm\`（上游数据目录，824 文件已迁移、逐字节未变）。脚本默认 dry-run、不覆盖、不删源。
3. **不得违背已定口径**（见 §2.3 与 §2.4）。

---

## 2. 环境与硬约束

### 2.1 运行环境

- **PowerShell 5.1**：不支持 `&&` / `||`，用 `;` 或显式检查 `$LASTEXITCODE`。
- 无全局 pnpm / corepack → `npx --yes pnpm@9.15.9`。
- **编码**：`.ps1` = **UTF-8 with BOM**（无 BOM 在本机实测 188 处解析错误）；`.cmd` = CRLF；`.md` / `.mjs` / `.ts` / `.tsx` = **UTF-8 无 BOM + 纯 LF**。
- **仓库没有 git** → 改动前把要改的文件复制备份为 `xxx.bak-<yyyymmdd-hhmm>`，并在回报里说明备份位置。

### 2.2 构建配方（本机 github.com 不可达）

```powershell
$ErrorActionPreference = 'Stop'
$env:OPENFILM_DOWNLOAD_MIRROR='https://ghfast.top'
$env:ELECTRON_MIRROR='https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_CUSTOM_DIR='v44.9.3'
$env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"
Set-Location D:\HHAiStudio
node apps\desktop\scripts\release.mjs --platform=win
```
必须用**系统真 npm.exe**；`ELECTRON_MIRROR` 必须是 `registry.npmmirror.com/-/binary/electron/`；镜像仍会校验钉住的 sha256；**失败构建会清空旧安装包**。

### 2.3 已定口径（不得自行推翻）

- 权威口径文件只有一份：`docs\brand-scope\BRANDING-SCOPE.md`。`docs\BRANDING-SCOPE.md` 是指向页，**不要在两处各写一份事实**。
- 业务方 2026-11-16：**阶段2「服务解耦」不立项**（先不做自建服务和账号，保留端口）→ 不排期不派工；`docs\PHASE2-SERVICE-DECOUPLING.md` 仅备查。
- **D-04 有意保留**：设置界面可见 `openfilm.dev`（用户实际在用的上游服务账号/官网地址，暂缓期必须可用）→ QA 记 ADV-15 为 **WARN，不得改成 FAIL**。
- **口径③内部标识符有意保留**：`openfilm-*` 前缀、`openfilm.language` 键名、工作区包名 —— 非漏项，不改名。
- 对外版本号将来 **0.4.0**，**搭车 P1（自有更新地址，`--feed` 重建）与 P2（Windows 签名）那次重建**；**现在不动版本号**（`release.mjs` 有 lockfile 一致性断言）。不用 prerelease。

### 2.4 新规则 R-LOCALE-01（业务方 2026-11-17 定）

> **对外安装包与应用只保留简体中文。**

1. **源码层十语言词包一律不删**（保持可逆与门禁复核）。
2. **打包产物只带 zh-CN**。`packages\openfilm\studio\ui\src\i18n\index.ts` 是**静态 import 五个词包**的（`en / es / ja / ko / zh-CN`）→ 必须用**构建开关**让其余四个不进模块图、交给 vite tree-shaking 剔除。**删源文件是错的做法。**
3. **语言切换入口在单语言下不出现**（不得出现 English / 日本語 / 한국어 / Español）。
4. 运行时确定行为：`current()` 恒返回 `zh-CN`；`languageFor()` 任何系统标签映射到 `zh-CN`；localStorage 残留的 `openfilm.language` 旧值不生效（**键名保留**）；`LANGUAGES` 只含 `zh-CN`。
5. **按语言分支必须走中文支路**（否则出真 bug）：`components\export\ExportCenter.tsx` 导出渠道（zh-CN → bilibili / jianying，其它语言 → youtube / capcut）→ **中文-only 下必须走 bilibili / jianying**；`lib\whats-new.ts` 的 per-language 发版说明；`FontFamilyPicker.tsx`、`TextStyleSample.tsx`、分享渠道文案等。
6. 门禁语言项拆成两条：**① 源码词包仍 0 品牌残留 ② 产物只含 zh-CN**。
7. 文档与对外文案统一按"中文版"表述；**不承诺开箱即用**。
8. **恢复路径**：将来恢复多语言 = 改构建开关，不重做词包。

### 2.5 音频域信息架构（业务方已拍板，Chief 裁定）

AI 音乐与 AI 音效**替换**素材库里原来的音乐/音效入口；AI 音乐要有**拖拽上传音频**；新增 **AI 语音复刻**与**文字转语音**。信息架构：

| 页签 | 主 tab | 次 tab（保留，不删） |
|---|---|---|
| 音乐 | **AI 音乐**：生成 / 复刻 / 续写 / 转风格 | 曲库（原发布库内容） |
| 音效 | **AI 音效** | 我的音效（原 `SfxLibraryPanel`） |
| 配音 | **AI 配音**：文字转语音 / 音色复刻 | 云端音色（原 `VoicesPane`，暂缓期账号可用） |

- 素材库 13 个页签全部保留（以代码实测为准：`packages\openfilm\studio\ui\src\components\library\LibraryDrawer.tsx:43` 的 `CATEGORIES` 实测 13 项；**拍板稿原写「12 个」已按实测更正**）；四类共用一个 **`AudioDropZone`** 拖拽上传组件，用途三档：**参考音频**（复刻/转风格）/ **克隆样本**（音色）/ **待处理音频**（续写源）。
- 四类产物统一落项目 `assets/` 并进「我的生成」(Saved)。
- 主界面要能一步直达这三个主 tab。

### 2.6 服务端契约草案（T10 定稿前先按此实现，保持向后兼容）

```
POST /api/local-models/generate
  body: { folder, verb: 'music'|'sfx'|'tts'|'clon',
          mode?: 'generate'|'clone'|'continue'|'style',
          prompt?, text?, referenceAudio?, seconds?, out?,
          model?, seed?, lyrics?, style?, steps?, emotion? }
  返回: 统一结构（成功：产物相对路径 + 时长 + 参数摘要 + 任务 id；失败：可读原因 + 下一步动作）
GET/POST/DELETE /api/voices      本地复刻音色，落 ~\ .hhai-studio\voices\<id>\
```
现有 `sfx` / `music` 的调用方式**必须保持兼容**（`AiGeneratePanel.tsx` 现在就是这么调的）。

### 2.7 音频引擎事实（已核实，别再重复踩）

- 旧项目源仓（**只读**）= `F:\HHAiAudio`。
- **TTS 底座 = IndexTTS2**：`F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\` → `indextts\` + **`server.py`（FastAPI，`--port` 默认 7860，UploadFile/File/Form）** + `start_server.bat` + `checkpoints\`（`gpt.pth` 3.32GB + `bpe.model` + `pinyin.vocab`）+ `prompts\`（参考音频 wav）+ `runtime\` + `web\`。能力：**零样本音色克隆 + TTS + 情感控制**。
- **引擎 audio.cpp**：`F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe`（82MB）+ `audiocpp_server.exe` + CUDA DLL（约 1.9GB）。
  - 任务类型含 `vad asr diar sep gen tts clon vc s2s align vdes spk svc midi wake cls`；
  - 加载器含 `zipvoice / higgs_audio_tts / audio8_tts / cosyvoice3 / moss_tts_nano / breeze_tts / voxtral_tts / magpie_tts / kitten_tts / fish_audio / ace_step / stable_audio / controlfoley / yue2 / heartmula`；
  - CLI 支持 `--batch-audio-role audio|voice_ref|source_audio|target_voice|prosody_ref|style_ref`、`--recipe`、`--pipeline`、`--metrics`、`--list-loaders --json`。
- **本机权重实况**：只有音乐/音效权重 —— `ace-step-1.5-turbo-q8_0.gguf` 5.90GB、`stable-audio-3-small-sfx-q8_0.gguf` 1.61GB、`controlfoley-large-44k-q8_0.gguf` 11.98GB、`yue2-3b` q4/q8 2.54/4.07GB + VAE；另有 `Qwen3-4B-Instruct` 2.38GB、`Qwen2-VL-2B` 1.27GB。**没有任何 TTS / 克隆 GGUF 权重。**
- **关键未知**：官方范例 `F:\HHAiAudio\deps\audio.cpp\tools\audiocpp_cli\audiocpp_cli_longform_music_gen_cases.json` 里 `ace_step` **只有 text2music**（`text` + `lyrics` + `duration_seconds` + `seed`）。**"上传音频复刻 / 续写 / 转风格"没有官方范例，必须实跑定论。**
- 抠图模型取源：`packages\openfilm\studio\server\library.mjs:60` → `OPENFILM_LIBRARY_URL || 'https://openfilm.dev/library'`（白标化与国内可达性风险点）。

### 2.8 已踩过的坑（不要再试）

| # | 坑 | 正确做法 |
|---|---|---|
| 1 | `release.mjs --official` | 被代码层抛错拒绝（**故意的护栏**） |
| 2 | 不设镜像直接构建 | ffmpeg 下载 `github.com:443 ConnectTimeoutError`，且失败构建清空旧包 |
| 3 | NSIS 在 LogicLib 块内用 `Goto` | 栈错乱 → G-2 改用纯 NSIS 控制流 |
| 4 | 按 appId 查旧卸载注册表键 | 查不到（条目按 `UUID.v5(appId, 50e065bc-…)` 命名，上游旧版真实键名与 appId 无关）→ 扫 Uninstall 根按显示名 OpenFilm 找 |
| 5 | `fs.cpSync` 复制含非 ASCII 目录 | Node 25 原生崩 `0xC0000409` → 改逐文件 `copyFileSync` + `rename` |
| 6 | `ELECTRON_MIRROR` 路径写错 | 见 §2.2 |
| 7 | 给 `$home` 赋值 | **`$HOME` 是只读自动变量**，脚本立即死 → 全改 `$studioHome` |
| 8 | `Start-Process` 后读 `ExitCode` | 不缓存句柄 → 读成 null → 用 `-PassThru` + `WaitForExit()` / `Wait-Process` |
| 9 | `AppendLine` 写记录文件 | 产生 CRLF（要求纯 LF）→ 显式 `\n` 或写完统一转换 |

---

## 3. 已完成、不要重做的部分

| 事项 | 状态 |
|---|---|
| 白标化（i18n 105 处 + 文案）、数据隔离到 `~\.hhai-studio`、端口隔离（4748/4757/4777/4767）、appId 单一事实源、`--official` 硬拦 | ✅ 完成 |
| 上游数据迁移已 apply（2 项目 + prefs + 562 缓存），**上游 824 文件逐字节未变** | ✅ 完成 |
| G-4 迁移入口随包（五件齐全、逐字节一致、dry-run 零写盘、退出码 7 透传） | ✅ 完成 |
| 品牌图标 R1（应用 exe / 安装器 / 卸载器各 7/7 字节级等于 `build\icon.ico`，asar 内旧标 0） | ✅ 完成 |
| G-2 Windows（`installer.nsh` + `nsis.include`，假旧态 14/14） | ✅ 工程实现；**真实上游机器 W4 未复核 → 仍是发版硬阻断** |
| G-2 macOS（`remove-old-openfilm-app.sh`，自检 14/14） | ⚠️ **本机无 macOS、未验证、首启未接线** |
| Windows 签名开关（`--sign` / `--sign-pass`） | ⚠️ 无证书路径已验证不回归、自签证书已跑通；**真证书未验** |
| 正式包实机复验：D1~D8 全 PASS + G-2 14/14 + 门禁 52 项（50 PASS / 0 FAIL / 2 WARN） | ✅ 证据在 `qa\stage1\.last-run-EF99E4A3.txt` 与 `ACCEPTANCE.md` §2.5 |
| 抠图代码（BiRefNet Lite + onnxruntime WASM + ffmpeg） | ⚠️ 代码在正式包内，模型约 114MB 需下载且取源写死上游域名 |

**两条核心 WARN 是预期的**：1.7.4（代码标识符属口径③）、1.9（矢量字标待补）。**不得把 WARN 改成 FAIL。**

---

## 4. 工作区现状快照（2026-11-17 11:35，接手前必读）

刚才有一轮并行任务在**被取消的瞬间**留下了半成品。Chief 已逐项核查，**没有损坏**，可直接接手：

### 4.1 已落盘且校验通过（语法 / 解析全绿）

| 文件 | 状态 |
|---|---|
| `packages\openfilm\src\audio-work.mjs` + `audio-work.test.mjs` | `node --check` OK；测试曾 26/26 全绿 |
| `packages\openfilm\src\audio-sample.mjs` + `audio-sample.test.mjs` | `node --check` OK |
| `packages\openfilm\src\voices.mjs` + `voices.test.mjs` | `node --check` OK |
| `packages\openfilm\scripts\audio-upload-check.mjs` | `node --check` OK |
| `qa\stage1\d-run-all.ps1` | ParseFile **0 错误**、带 BOM |
| `qa\run-all.ps1` | ParseFile **0 错误**、带 BOM |
| `docs\brand-scope\BRANDING-SCOPE.md` | 已新增 **§2.7 R-LOCALE-01** |
| `docs\BRANDING-SCOPE.md`（指向页） | 已同步 |
| `docs\RELEASE-CHECKLIST.md` | 已新增 **§13 语言策略**、G-2 状态已改写 |
| `部署说明.md` | macOS / 签名事实已校正 |

### 4.2 取消瞬间未完成、接手者必须先核实的两处

1. `voices.mjs` 的 `saveVoice` **未 await 波形图生成**（自述：导致 `waveform.png` 没生成）—— 修完要重跑 `voices.test.mjs`。
2. `audio-upload-check.mjs` 验证脚本的**工作目录未清理** —— 修完要重跑该脚本。

### 4.3 已复核、无需担心的项

- 正式包：SHA256 `EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`、313,600,554 字节 —— **未被触碰**。
- 五份文档中旧指纹（26181ABF / 980C0A0D / B136385B）的出现处，**逐条核过都是合法的「已作废 / 历史留档」引用**，没有把旧值当现值的残留。
- 所有新增 `.mjs` / `.ps1` 编码与语法合规。

### 4.4 接手第一步

```powershell
# 先跑已落盘的测试，确认半成品基线是绿的
Set-Location D:\HHAiStudio
node --test packages\openfilm\src\audio-work.test.mjs packages\openfilm\src\audio-sample.test.mjs packages\openfilm\src\voices.test.mjs
# 再核实正式包没被动过
(Get-FileHash 'apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe' -Algorithm SHA256).Hash
```

---

## 5. 任务卡

### T01 · 产品文档 · 阶段1 文档回填 + R-LOCALE-01 写进口径

**状态**：已部分完成（§4.1 已改 §2.7 / 指向页 / §13 / 部署说明），**需先核对已改内容再补完**，避免重复或覆盖。

**补完项**
1. **阶段1 文档回填**（事实源见 §3）：
   - 改 `部署说明.md`（§0.3 与正文任何写指纹处）、`docs\RELEASE-NOTES-0.3.2.md`（§2、§4.1）、`docs\brand-scope\BRANDING-SCOPE.md`（权威 v6）、`docs\BRANDING-SCOPE.md`（指向页）、`docs\RELEASE-CHECKLIST.md`。
   - 指纹只写实测值；旧值转「历史留档（已作废）」并注明作废原因（包被重建覆盖）。
   - **`RELEASE-CHECKLIST.md` 里 G-2 那行**必须是：「工程实现已闭（Windows：`installer.nsh` + `nsis.include` 接线，假旧态 14/14 通过），真实装过上游 OpenFilm 的机器 W4 未复核 → **仍为发版硬阻断**，直至 W4 验通」，并把 §2.1 验证步骤与 §3 的 W4 补成可执行清单（在装过旧版的机器上：装我们的包后「程序和功能」里旧 OpenFilm 条目消失、开始菜单只剩一条、4747 不监听、4748 监听、旧用户数据仍在、上游旧目录未被删）。
   - macOS 侧如实写「脚本已实现、自检 14/14 过、**本机无 macOS 未验证、首启未接线**」；签名如实写「开关已预置、无证书路径不回归已验、自签测试证书已跑通、**真证书未验**」。
   - 门禁计数更新为 **52 项（T04 后实测：55 条 = 50 PASS / 2 WARN / 3 SKIP，见 qa\stage1\.last-run-20261117-135334.txt） = 50 PASS / 0 FAIL / 2 WARN**。
2. **R-LOCALE-01**（按 §2.4 的 8 条）写进 `docs\brand-scope\BRANDING-SCOPE.md`（§2.7 已起草 → 核对完整性）、`docs\BRANDING-SCOPE.md` 指向页（只加一行指向）、`docs\RELEASE-CHECKLIST.md`（§13 已起草 → 核对）。
3. **音频域一节**（§2.5 + §2.7）：四大类、信息架构、离线无 key 原则、模型与引擎来源、完成度**分三档写**（代码已在正式包内 / 服务端与面板已实现待验 / 方案与实现进行中）。
4. **对外文案修正**：`deliverables\software-company\HHAIStudio-详情页文案稿-2026-11-16.md` 里"音效、音乐、配音、字幕抠图——都能在本机完成，离线、免费、不需要 API key"不准确 → 改为 **"本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，之后全程离线运行"**。
5. **消除命名歧义**：`docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-local-sfx-library-and-ai-audio.md` 开头加声明 —— 属「本机音频能力线」，**与服务解耦线无关、不受业务方暂缓影响**；不删原内容。

**约束**：`.md` = UTF-8 无 BOM + 纯 LF；改前备份；**不要动 `qa\stage1\ACCEPTANCE.md`**；只写已核实事实，不写未来时间表与承诺；「代码已实现 / 实测跑通 / 可对用户分发」三件事分开写。

**交付**：回报改了哪几份、每份改了什么、R-LOCALE-01 最终一句话、对外能力表述一句话。

---

### T02 · 运维部署 · 打包只保留中文（构建开关 + 验证脚本）

**状态**：未开始。**注意 §4.1 显示本轮已有 Bot 改过 `release.mjs`（诊断包接线，只增不改）—— 先读现状再改，不要覆盖别人的改动。**

**要做**
1. **构建开关**：让 `studio\ui\src\i18n\index.ts` 的语言集合与 import 由开关决定（如 `HHAI_LOCALE_ONLY` 环境变量或 flavor 字段）。开关打开时只 `import { zhCN }`，其余四个词包不进模块图，交给 vite tree-shaking 剔除。**源码词包文件一个都不许删。**
   - `release.mjs` 里 UI 是这样构建的：`run(process.execPath, [vite, 'build', '--config', 'studio/ui/vite.config.ts', '--emptyOutDir=false', ...], { cwd: protocol })` → 开关要能透传到这一步。
2. **运行时确定行为**（单语言包）：`current()` 恒返回 `zh-CN`；`languageFor()` 任何系统标签映射到 `zh-CN`；`LANGUAGES` 只含 `zh-CN`；localStorage 残留值不生效（键名 `openfilm.language` 保留不动）。
3. **语言切换入口隐藏**：找出实际渲染语言选择 UI 的组件（搜 `LANGUAGES` 的消费方），单语言时不显示任何语言选项。
4. **按语言分支复核**：`lib\whats-new.ts`、`components\export\ExportCenter.tsx`（**导出渠道必须走 bilibili / jianying**）、`components\FontFamilyPicker.tsx`、`components\library\TextStyleSample.tsx`、`components\AppMenu.tsx`、分享渠道文案等，中文-only 下全部走中文支路。
5. **验证与证明**：
   - 写 `qa\locale\verify-locale-only.ps1`（**UTF-8 with BOM**）：一条命令证明产物只含中文 —— 在构建产物 / asar 里检索只出现在非中文词包里的标记（如 'Español'、'日本語'、'한국어' 的独有串），并确认 zh-CN 词条在。
   - 用 **`.release\` 下的临时输出目录**做一次验证构建，**严禁**覆盖 `out\` 下的正式包。
   - 报告前后体积差（省掉四个词包多少字节）。
6. **恢复路径文档化**：将来恢复多语言改哪个开关、要重验什么，写进 `apps\desktop\scripts\` 下的说明（`.md` = UTF-8 无 BOM + 纯 LF）。

**约束**：不删源词包；`openfilm.language` 等内部标识符按口径③保留不改名；不改版本号 / appId / 端口；不重建正式包；改动要能干净回退（仓库无 git，改前备份）。

**交付**：回报开关名与打开方式、验证脚本怎么跑、证明结果、体积收益、恢复多语言怎么操作。

---

### T05 · 桌面端开发 · 收尾一键复验脚本 + D 系列 + 诊断包导出

**状态**：**约 90% 已完成**（见 §4.1 与 §4.2）。**从断点继续，不要重做。**

**已完成**：`qa\run-all.ps1` 总入口、`qa\stage1\d-*.ps1`（D 系列）、`qa\stage1\d-run-all.ps1`、`tools\diagnostics\` 三件 + `release.mjs` 接线（只增不改）；已修 4 个真 bug —— ① 日志目录未建导致 `copyFileSync` 炸 ② 诊断包会把 key/token/password 原样带出（已加脱敏）③ `Start-Process` 后 `ExitCode` 读成空 ④ G-2 在机器已装 HHAIStudio 时会把它卸掉（已加拦截，改成明确跳过并给出 `-ForceG2` 说明）；记录文件 CRLF→LF 已修；D 系列 8 步曾全过、退出码 0。

**接手要先做的两件事**（§4.2）：
1. `voices.mjs` 的 `saveVoice` **未 await 波形图生成** → 修完重跑 `voices.test.mjs`。
2. `audio-upload-check.mjs` 的**工作目录未清理** → 修完重跑该脚本。

**本批要交付**
1. `qa\run-all.ps1` 与 `d-*.ps1` 端到端**三轮连跑稳定通过**（起 dev → 读 `run.json` 取 key → 阶段1 门禁 → G-2 假旧态 → 停 dev → 确认 4757 释放）；每次结果写 `qa\stage1\.last-run-<时间戳>.txt`。
2. 编码复核：`.ps1` = UTF-8 with BOM + 纯 LF；记录文件 = UTF-8 无 BOM + 纯 LF；`.cmd` = CRLF；`.md` = 无 BOM + LF。
3. G-2 拦截确认：机器已装正式包时，run-all **不得把它卸掉**。
4. 诊断包导出入口随包形态：沿用 G-4 既有做法（用打包 app 自身当 Node，`electronFuses.runAsNode` + `ELECTRON_RUN_AS_NODE=1`，用户无需另装 Node）；**诊断包绝不含 key/token/账号信息与用户素材**（脱敏规则写进说明）；文件要说明"需下次重建才进包"。

**约束**：不触发正式构建/重建；不动 `out\` 下安装包。

**交付**：回报改了什么、run-all 连续三轮结果、一条命令怎么跑起来、已知限制。

---

### T10 · 架构师 · 音频域总方案（选型 + 契约定稿）

**状态**：未开始（上一轮被限流打断，未落盘）。**本卡与 T11 协同**：T11 出实测结论，T10 出选型与契约定稿。

**要裁定的四件事**
1. **引擎选型**：四大类是否统一走 audio.cpp（同一 spawn 出口、同一护栏：常驻模型上限 / 空闲卸载 / 最低空闲显存；无 Python 依赖）？还是 TTS/克隆走 IndexTTS2 的 `server.py`（权重在本地，但需 Python 运行时）？给推荐与理由（打包体积、Python 能否随包、启动延迟、许可证）。
2. **TTS/克隆模型选型**：从 audio.cpp 候选加载器里选 1–2 个最适合「中文 + 零样本克隆 + 体量可控」的，给 GGUF 体积、下载来源可行性、许可、中文与克隆质量预期、显存需求；明确**推荐主选 + 备选**；写清"权重不在本机"对用户意味着什么。
3. **音乐三能力可行性**：依据 T11 的实测结果定稿，结论三档 —— ① 原生支持（给出可用参数与命令形状）② 只支持部分（划清边界）③ 不支持（给退路：换 loader / 换权重 / 或退化为近似能力）。**不得臆断。**
4. **信息架构与接口契约定稿**：按 §2.5 / §2.6 验证并细化到可实现级别，**重点写死**：克隆样本的时长 / 采样率 / 格式要求（各家不同）、续写需要上传音频尾部多少秒、转风格是需参考音频还是文本描述风格 —— 不定死前后端会各猜各的。
5. **中文-only 对 UX 的影响**：按 §2.4 第 5 条逐项过一遍。

**交付**：`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`（UTF-8 无 BOM + 纯 LF）→ 选型裁定与理由 / 实测记录（命令 + 输出摘要）/ 四类能力矩阵（支持 / 不支持 / 需下载什么 / 需什么显卡）/ 信息架构定稿 / 接口契约定稿 / 分阶段落地顺序与验收标准。

**约束**：允许实跑引擎做实验（用本机权重），**不要下载 5GB 级新权重**；本轮只出方案不改前端/后端代码；不重建正式包；不建议任何需要 API key 的云服务替代本地能力。

---

### T11 · 运维部署 · 音乐三能力实测（复刻 / 续写 / 转风格）

**状态**：未开始（上一轮被限流打断，未落盘）。**这是最关键的未知**：官方范例里 `ace_step` **只有 text2music**，而 CLI 提供 `--batch-audio-role audio|voice_ref|source_audio|target_voice|prosody_ref|style_ref` —— 参考音频能力可能存在，但**必须实跑定论**。

**要做**
1. 用本机 ace-step 权重实跑三个能力：**① 上传音频"复刻"是否被引擎支持 ② 续写（从音频结尾继续）③ 转风格**。
2. 做法：在官方 cases 目录旁建自己的用例（**写到 `F:\HHAiAudio\deps\audio.cpp\tools\audiocpp_cli\` 之外的临时目录，不要改官方用例文件**），试 `task_route` 变体、试 `--batch-audio-role style_ref / source_audio / prosody_ref`、看 loader spec 与参数表；必要时用 audio.cpp 自带样例音频。
3. 产出实测记录：每个能力的命令、成功/失败输出摘要、产物音频（时长与听感描述）、结论（原生支持 / 部分支持 / 不支持 + 退路建议）。
4. 顺带记录其它可用能力边界：`vc`（变声）、`s2s`（语音到语音）、`sep`（分离）能否为"复刻/转风格"提供替代路径。

**约束**：不重建正式包、不动 `out\`、不改业务方源码（可写自己的用例与脚本）；不下载 5GB 权重；仓库无 git，改前备份。

**交付**：回报三能力实测结论（最重要）、替代路径、给 T10 的可直接引用材料。

---

## 6. 批次 A 验收清单

- [ ] 正式包未被破坏：`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` 仍为 313,600,554 字节、SHA256 以 EF99E4A3 开头 / EDC14D 结尾。
- [ ] 阶段1 门禁退出码 0、核心 0 FAIL；WARN 只允许 1.7.4 与 1.9 两条。
- [ ] 五份文档指纹一致指向 EF99E4A3；旧指纹仅以「已作废」形式出现；G-2 状态为「工程实现已闭 + W4 未复核 → 仍为发版硬阻断」。
- [ ] R-LOCALE-01 完整落入口径（8 条齐全），指向页只加一行。
- [ ] `qa\locale\verify-locale-only.ps1` 通过：产物含 zh-CN、不含 en/es/ja/ko 词包；界面无语言切换项；导出渠道走 bilibili/jianying。
- [ ] `qa\run-all.ps1` 三轮连跑稳定通过；G-2 在已装正式包时明确跳过不卸包；诊断包脱敏零泄露。
- [ ] `voices.mjs` 的 `saveVoice` await 波形图已修、`voices.test.mjs` 绿；`audio-upload-check.mjs` 工作目录清理已修且脚本能跑通。
- [ ] T10 方案定稿（含引擎选型、契约定稿、能力矩阵）；T11 给出三能力实测结论且**区分「支持/部分支持/不支持」**。
- [ ] 编码：新增/修改 `.ps1` 带 BOM；`.md` / `.mjs` / `.ts` / `.tsx` 无 BOM + 纯 LF。
- [ ] 未验证项如实标注：macOS（未在 macOS 验证）、真证书（未验）、TTS 权重（未就位）、小尺寸图标（待业务方出图）—— 一律不得写成完成。

---

## 7. 仍需业务方决策（本批不阻塞，但影响最终发版）

| # | 事项 | 影响 |
|---|---|---|
| 1 | **P1 自有更新地址** | 分发前必须 `--feed` 重建，否则用户收不到更新 |
| 2 | **P2 Windows 代码签名证书** | 静默更新前提；SmartScreen 首次拦截 |
| 3 | **官网 / 文档域名** | 替换设置界面与产品链接的外链 |
| 4 | **小尺寸图标（垂直占比约 60%）** | ≤32px 显空；**团队不得重绘** |
| 5 | **一台装过上游 OpenFilm 的机器** | **G-2 的 W4 真实路径 → 当前唯一的发版硬阻断** |

另需拍板：抠图模型是否继续依赖上游域名下载（当前 `openfilm.dev/library`）、AI 音乐的最低机型门槛（建议锁定独显，现有证据 RTX 2060 12GB）。

---

*执行者请按 §0 顺序推进，每张卡完成后回报四项：做了什么 / 产物在哪（绝对路径）/ 怎么验证 / 结论一句话。批次 B / C 不要提前动。*
