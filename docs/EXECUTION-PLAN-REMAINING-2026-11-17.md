# HHAIStudio · 剩余 16 项任务执行方案

> 交付对象：独立执行 Agent（不掌握本项目对话历史，**本文档自包含**）
> 制定时间：2026-11-17 11:2x
> 项目根：`D:\HHAiStudio`（Windows / PowerShell 5.1 / Node / pnpm via npx）
> 上游基座：OpenFilm（已复制并白标化为 HHAIStudio）

---

## 0. 开场：执行者须知

你是本项目的执行 Agent。本文包含全部必要上下文，**不需要向任何人追问背景**。请按第 4 章的任务卡逐张执行，按第 6 章统一验收。

### 三条铁律（违反即需返工）

1. **不得触发正式构建/重建**，不得覆盖 `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`。当前唯一有效正式包的指纹是 **EF99E4A3…EDC14D / 313,600,554 字节**，任何重建都会毁掉它并让已完成的实机复验结论作废。需要验证构建时，输出必须落在 `.release\` 下的临时目录。
2. **不得删除或改写用户数据**：`~\.hhai-studio\`（我们的数据目录）与 `~\.openfilm\`（上游数据目录，824 文件已迁移、逐字节未变）。任何脚本默认 dry-run、不覆盖、不删源。
3. **不得违背已定口径**（见第 3 章）：设置界面可见 `openfilm.dev` 是**有意保留**（真实服务地址，暂缓期账号/充值入口必须可用）；`openfilm-*` 内部标识符**有意保留**（不改名）；对外分发只保留简体中文（R-LOCALE-01）。

---

## 1. 项目现状：已完成、**不要重做**的部分

| 事项 | 状态 | 证据 |
|---|---|---|
| 源码复制 + 品牌白标 | ✅ 完成。i18n 十个语言包 105 处 + 代码层文案全部改为 HHAIStudio，用户可见面 0 残留 | `qa\stage1\.last-run-EF99E4A3.txt` |
| 数据隔离 | ✅ 完成。数据目录完全隔离到 `~\.hhai-studio`（studioHome / sharedHome / library / Saved / 导出） | 同上 |
| 端口隔离 | ✅ 完成。release 4748 / dev 4757 / preview 4777 / bench 4767，避开上游 4747 | 同上 |
| appId 单一事实源 | ✅ 完成。打包 appId 取自 `flavor.mjs` 的 `bundleId`；`--official` 由 `release.mjs` 代码层硬拦（护栏测试 5/5） | `apps\desktop\scripts\release.mjs` |
| 上游数据迁移 | ✅ 完成并已 apply（2 项目 + prefs.json + 562 缓存）；**上游 824 文件逐字节未变** | `scripts\migrate-library.mjs`、`apps\desktop\scripts\migrate-openfilm-data.mjs` |
| G-4 迁移入口随包 | ✅ 完成。正式包安装目录 `tools\migrate\` 五件齐全，与打包源逐字节一致；`.cmd --dry-run` 843 文件零写入；失败分支退出码 7 正确透传 | `qa\stage1\.last-run-EF99E4A3.txt` |
| 品牌图标 R1 | ✅ 完成。应用 exe / 安装器 / NSIS 卸载器各 7/7 逐字节等于 `build\icon.ico`；app.asar 内旧标 0 命中 | 同上 |
| G-2 旧版清理（Windows） | ✅ 工程实现 + 假旧态 14/14 通过。**真实上游机器 W4 未复核 → 仍是发版硬阻断** | `qa\g2\verify-g2-legacy-cleanup.ps1`、`apps\desktop\scripts\installer.nsh` |
| G-2 旧版清理（macOS） | ⚠️ 脚本已实现 + 自检 14/14 过，**本机无 macOS、未在 macOS 验证、首启未接线** | `apps\desktop\scripts\remove-old-openfilm-app.sh` |
| Windows 签名 | ⚠️ 开关已预置（`--sign` / `--sign-pass`），无证书路径已验证不回归，自签测试证书已跑通，**真证书未验** | `apps\desktop\scripts\windows-signing.md` |
| 正式包实机复验 | ✅ D1~D8 全 PASS + G-2 14/14 + 阶段1 门禁退出码 0（**52 项（T04 后实测：55 条 = 50 PASS / 2 WARN / 3 SKIP，见 qa\stage1\.last-run-20261117-135334.txt） = 50 PASS / 0 FAIL / 2 WARN**）；上游 574 / 2730 / 760 条清单逐字节零变化；4748/4749 已释放无残留 | `qa\stage1\.last-run-EF99E4A3.txt`、`qa\stage1\ACCEPTANCE.md` §2.5 |
| 抠图能力 | ⚠️ 代码已在正式包内（BiRefNet Lite + onnxruntime-web WASM + ffmpeg），入口在画布图层面板；**模型约 114MB 需下载，且取源写死上游 `openfilm.dev/library`** | `packages\openfilm\src\local-cutout.mjs` |
| AI 音乐 / AI 音效 | ⚠️ 服务端与 UI 面板已实现（`audiocpp_cli` 出口），**但入口太深、且权重只在开发机 `F:\HHAiAudio`** | `packages\openfilm\studio\ui\src\components\library\sfx\AiGeneratePanel.tsx` |

**当前唯一有效正式包**：`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` · 313,600,554 字节 · SHA256 以 `EF99E4A3` 开头、`EDC14D` 结尾 · 2026-11-17 05:06:00 · 版本 0.3.2 · feed none · 未签名。
不可变副本：`apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` + 同名 sha256 旁注。
旧指纹全部作废（**四版，结论一律不继承**）：26181ABF（313,598,820）、980C0A0D（313,744,499）、B136385B（313,600,215）、384F88A5（313,270,309）。**作废原因统一为：包被重建覆盖，同路径被覆盖、磁盘不留旧包。**

---

## 2. 环境与工程硬约束（必读，违反会直接翻车）

### 2.1 运行环境

- Windows，**PowerShell 5.1**（不是 pwsh）：**不支持 `&&` / `||`**，用 `;` 或显式 `$LASTEXITCODE` 检查。
- 无全局 pnpm / 无 corepack → 用 `npx --yes pnpm@9.15.9`。
- **`.ps1` 必须 UTF-8 with BOM**（无 BOM 在本机 PS 5.1 实测 188 处解析错误）；`.cmd` 用 CRLF；`.md` / `.mjs` / `.ts` / `.tsx` 用 **UTF-8 无 BOM + 纯 LF**。
- **仓库没有 git** → 改动前先把要改的文件复制备份为 `xxx.bak-<yyyymmdd-hhmm>`，并在回报里说明备份位置。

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
- 必须用**系统真 npm.exe**（pnpm 自带的 npm 包装不行）。
- `ELECTRON_MIRROR` 必须是 `registry.npmmirror.com/-/binary/electron/`；用 `/mirrors/electron/` 配 `ELECTRON_CUSTOM_DIR` 会请求不存在的 `v44.9.3/` 路径。
- 镜像仍然会**校验钉住的 sha256**，不要试图绕过校验。
- **失败构建会清空旧安装包** → 构建前先备份 `out\` 下的包。

### 2.3 常用命令速查

```powershell
# 阶段1 门禁（需先起 dev 实例；key 从 C:\Users\USER\.hhai-studio-dev\run.json 的 key 字段取）
node apps\desktop\scripts\start.mjs --no-build
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>

# G-2 假旧态验证（14 项）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\g2\verify-g2-legacy-cleanup.ps1

# 护栏回归（5/5）
node --test apps\desktop\scripts\release-guard.test.mjs
```

### 2.4 已踩过的坑（不要再试）

| # | 坑 | 正确做法 |
|---|---|---|
| 1 | `node release.mjs --official` | 被 `release.mjs` 直接抛错拒绝（**故意的护栏**） |
| 2 | 不设镜像直接构建 | ffmpeg zip 下载 `github.com:443 ConnectTimeoutError`，且失败构建会清空旧包 |
| 3 | NSIS 里在 LogicLib 块内用 `Goto` | 栈错乱翻车 → G-2 改用纯 NSIS 控制流 |
| 4 | 按 appId 查旧卸载注册表键 | 查不到：electron-builder 用 `UUID.v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3)` 命名条目，上游旧版真实键名与 appId 无关 → 实现改为**扫 Uninstall 根按显示名 OpenFilm 查找** |
| 5 | `fs.cpSync` 复制含非 ASCII（中文项目名）目录 | Node 25 原生崩溃 `0xC0000409`，try/catch 接不住 → 改逐文件 `copyFileSync` + `rename` |
| 6 | `ELECTRON_MIRROR` 路径写错 | 见 2.2 |
| 7 | PowerShell 脚本里给 `$home` 赋值 | **`$HOME` 是只读自动变量**，一赋值脚本立即死 → 全部改用 `$studioHome` |
| 8 | `Start-Process` 后读 `ExitCode` | 不缓存句柄 → `ExitCode` 为 null → 需用 `-PassThru` + `WaitForExit()` 或 `Wait-Process` 后再读 |
| 9 | `AppendLine` 写记录文件 | 产生 CRLF（要求纯 LF）→ 用显式 `\n` 拼接或写完统一转换 |

---

## 3. 已定口径与决策（不得自行推翻）

### 3.1 品牌与暂缓项

- 权威口径文件只有一份：`docs\brand-scope\BRANDING-SCOPE.md`（v6）。`docs\BRANDING-SCOPE.md` 只是指向页，**不要在两处各写一份事实**。
- 业务方 2026-11-16 决定：**Q1/Q2/Q4 全部暂缓**（先不做自建服务和账号，保留端口）→ **阶段2「服务解耦」不立项、不排期、不派工**，`docs\PHASE2-SERVICE-DECOUPLING.md` 仅备查。
- **D-04 有意保留**：设置界面可见 `openfilm.dev`（用户实际在用的上游服务账号/官网地址，暂缓期必须可用）→ QA 记 ADV-15 为 **WARN，不得改成 FAIL**。
- **口径③内部标识符一并搁置**：`openfilm-*` 前缀（约 149 处 CSS 类名 / localStorage key / 事件名）、`openfilm.language` 键名、工作区包名 —— 有意保留，非漏项。
- 对外版本号将来定为 **0.4.0**，**搭车 P1（自有更新地址，须 `--feed` 重建）与 P2（Windows 签名）那次重建**；**现在不动版本号**（`release.mjs` 有 lockfile 一致性断言，单独改会被拦）。不用 prerelease（会让 electron-updater 稳定通道失效）。

### 3.2 新规则 R-LOCALE-01（业务方 2026-11-17 定）

> **对外安装包与应用只保留简体中文。**

落地裁定（按此执行）：

1. **源码层十语言词包一律不删**（保持可逆与门禁复核）。
2. **打包产物只带 zh-CN**。注意 `packages\openfilm\studio\ui\src\i18n\index.ts` 是**静态 import 五个词包**的（`en / es / ja / ko / zh-CN`）→ 必须用**构建开关**让其余四个不进模块图、交给 vite tree-shaking 剔除。**删源文件是错的做法。**
3. **语言切换入口在单语言下不出现**（不得出现 English / 日本語 / 한국어 / Español）。
4. 运行时确定行为：`current()` 恒返回 `zh-CN`；`languageFor()` 把任何系统标签映射到 `zh-CN`；localStorage 里残留的 `openfilm.language` 旧值不生效（**键名保留，不改名**）；`LANGUAGES` 只含 `zh-CN`。
5. **按语言分支的连带项必须走中文支路**，否则会出真 bug：
   - `ExportCenter.tsx` 导出渠道（zh-CN → bilibili / jianying，其它语言 → youtube / capcut）→ **中文-only 下必须走 bilibili / jianying**；
   - `lib\whats-new.ts` 的 per-language 发版说明；
   - `FontFamilyPicker.tsx`、`TextStyleSample.tsx`、分享渠道文案等。
6. 门禁语言项拆成两条：**① 源码词包仍 0 品牌残留（保留现有检查）② 打包产物只含 zh-CN**。
7. 文档与对外文案统一按"中文版"表述。
8. **恢复路径**：将来要恢复多语言 = 改构建开关，不重做词包（把恢复方式写进口径与说明文档）。

### 3.3 音频域信息架构（Chief 裁定，业务方已拍板）

业务方要求（2026-11-17）：AI 音乐与 AI 音效**替换**素材库里原来的音乐/音效入口；AI 音乐要有**拖拽上传音频**（复刻 / 续写 / 转风格）；新增 **AI 语音复刻**（上传样本）与 **文字转语音**。

裁定版信息架构：

- 素材库抽屉**保留现有 13 个页签**（以代码实测为准：`packages\openfilm\studio\ui\src\components\library\LibraryDrawer.tsx:43` 的 `CATEGORIES` = media/skill/template/captions/voice/sound/sfx/music/text/sticker/filter/effect/transition，`sfx` 为 T2 新增；**拍板稿原写「12 个」已按实测更正**），其中三类改为「主 tab + 次 tab」：

| 页签 | 主 tab | 次 tab（保留，不删） |
|---|---|---|
| 音乐 | **AI 音乐**：生成 / 复刻 / 续写 / 转风格 | 曲库（原发布库内容） |
| 音效 | **AI 音效** | 我的音效（原 `SfxLibraryPanel` 本地索引） |
| 配音 | **AI 配音**：文字转语音 / 音色复刻 | 云端音色（原 `VoicesPane`，暂缓期账号可用） |

- 四类共用一个 **`AudioDropZone` 拖拽上传组件**，用途三档：**参考音频**（复刻/转风格）/ **克隆样本**（音色）/ **待处理音频**（续写源）；模式决定默认用途，允许手动改。
- 四类产物统一落项目 `assets/` 并进「我的生成」(Saved)。
- 主界面要能一步直达这三个主 tab，不能只靠翻素材库。

### 3.4 服务端契约草案（架构师定稿前先按此实现，接口保持向后兼容）

```
POST /api/local-models/generate
  body: { folder, verb: 'music'|'sfx'|'tts'|'clon',
          mode?: 'generate'|'clone'|'continue'|'style',
          prompt?, text?, referenceAudio?, seconds?, out?,
          model?, seed?, lyrics?, style?, steps?, emotion? }
  返回: 统一结构（成功：产物相对路径 + 时长 + 参数摘要 + 任务 id；失败：可读原因 + 下一步动作）

GET    /api/voices            列出本地复刻音色
POST   /api/voices            创建（上传样本 → 复刻 → 保存）
DELETE /api/voices/:id        删除（只删自己目录）

音色存储：~\.hhai-studio\voices\<id>\  { 参考音频, meta.json, 缩略波形 }
```
现有 `sfx` / `music` 的调用方式**必须保持向后兼容**（`AiGeneratePanel.tsx` 现在就是这么调的）。

### 3.5 音频域引擎事实（已核实，别再重复踩）

- 旧项目源仓（**只读**）= `F:\HHAiAudio`：`HSFX`（Electron+Rust+Qt/Slint）、`haisfx-concat`、`deps\audio.cpp`、`TTSAI`、`HSFXAI`、`SFXAi`。
- **TTS 底座 = IndexTTS2**：`F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\` → `indextts\` 包 + **`server.py`（FastAPI，`--port` 默认 7860，UploadFile/File/Form）** + `start_server.bat` + `checkpoints\`（`gpt.pth` 3.32GB + `bpe.model` + `pinyin.vocab`）+ `prompts\`（参考音频 wav）+ `runtime\` + `web\` + `使用说明.txt`。能力：**零样本音色克隆 + TTS + 情感控制**。
- **引擎 audio.cpp**：`F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe`（82MB）+ `audiocpp_server.exe` + CUDA DLL（`ggml-cuda.dll` 1.09GB、`cublas64_12.dll` 95MB、`cublasLt64_12.dll` 452MB、`cufft64_11.dll` 278MB 等，合计约 1.9GB）。
  - **任务类型含** `vad asr diar sep gen tts clon vc s2s align vdes spk svc midi wake cls`；
  - **加载器含** `zipvoice / higgs_audio_tts / audio8_tts / cosyvoice3 / moss_tts_nano / breeze_tts / voxtral_tts / magpie_tts / kitten_tts / fish_audio / ace_step / stable_audio / controlfoley / yue2 / heartmula`；
  - CLI 支持 `--batch-audio-role audio|voice_ref|source_audio|target_voice|prosody_ref|style_ref`、`--recipe`、`--pipeline`、`--metrics`、`--list-loaders --json`。
- **本机权重实况（重要）**：只有音乐/音效权重 —— `ace-step-1.5-turbo-q8_0.gguf` 5.90GB、`stable-audio-3-small-sfx-q8_0.gguf` 1.61GB、`controlfoley-large-44k-q8_0.gguf` 11.98GB、`yue2-3b` q4/q8 2.54/4.07GB + VAE 0.25GB；另有 `Qwen3-4B-Instruct` 2.38GB、`Qwen2-VL-2B` 1.27GB。**没有任何 TTS / 克隆 GGUF 权重。**
- **关键未知**：官方范例 `F:\HHAiAudio\deps\audio.cpp\tools\audiocpp_cli\audiocpp_cli_longform_music_gen_cases.json` 里 `ace_step` **只有 text2music**（`text` + `lyrics` + `duration_seconds` + `seed`，`outputs:["audio"]`）。**"上传音频复刻 / 续写 / 转风格"没有官方范例可依，必须实跑验证。**
- 当前工程音频侧现状：`packages\openfilm\src\local-audio.mjs`（→ audiocpp_cli）、`packages\openfilm\src\local-weights.mjs`（`HHAI_SFX_WEIGHTS` 环境变量 > `prefs.sfxWeightRoots` > 默认目录 `F:\HHAiAudio\...`）、`packages\openfilm\src\local-run.mjs`（asr/cutout/sfx/music 四个 verb）、`packages\openfilm\studio\server\local-models.mjs`（ABOUT 表 + `POST /api/local-models/generate`）、`packages\openfilm\studio\server\providers\local.mjs`（ALL 表 + 各 verb）、`packages\openfilm\studio\server\providers\contract.mjs`（Verb 契约）。
- **抠图模型取源**：`packages\openfilm\studio\server\library.mjs:60` → `process.env.OPENFILM_LIBRARY_URL || 'https://openfilm.dev/library'`（白标化风险点 + 国内可达性风险）。

---

## 4. 任务总表

| ID | 角色 | 标题 | 依赖 | 批次 | P0 |
|---|---|---|---|---|---|
| T01 | 产品文档 | 阶段1 文档回填 + R-LOCALE-01 写进口径 | — | A | ✓ |
| T02 | 运维部署 | 打包只保留中文：构建开关 + 产物验证脚本 | — | A | ✓ |
| T03 | 前端开发 | 中文-only 前端收口：语言切换隐藏 + 语言分支走中文支路 | T02 | B | ✓ |
| T04 | 测试工程师 | 阶段1 门禁适配中文-only（产物只含中文） | T02 | B | ✓ |
| T05 | 桌面端开发 | 收尾：一键复验脚本 `run-all` + D 系列 + 诊断包导出 | — | A | ✓ |
| T06 | 后端开发 | 迁移工具报告落盘 + 迁移后校验 + 回滚说明 | — | B | ✓ |
| T07 | 前端开发 | 上游域名外链配置化（默认值不变） | — | B | ✓ |
| T08 | 架构师 | 优化项评估方案（体积/耗时/版本号/版本控制/门禁可移植性） | — | C | — |
| T09 | 测试工程师 | 体检：抠图与 AI 音乐到底能不能用、入口在哪、缺什么 | T05 之后 | B | ✓ |
| T10 | 架构师 | 音频域总方案：引擎选型 + 信息架构 + 契约定稿 | — | A | ✓ |
| T11 | 运维部署 | 音乐三能力实测（复刻 / 续写 / 转风格） | — | A | ✓ |
| T12 | 运维部署 | TTS / 克隆权重选型 + IndexTTS2 可移植性 + 分发方案 | T10 | C | ✓ |
| T13 | 后端开发 | 音频域服务端契约扩展 + 本地音色库 | T10 | C | ✓ |
| T14 | 后端开发 | 音频域链路健壮性（可读报错 + 产物归位 + 可观测） | T10 | C | ✓ |
| T15 | 桌面端开发 | 上传与音色目录的文件层（校验 / 转码 / 音色管理） | T10 | C | ✓ |
| T16 | 前端开发 | 音频工作台框架：`AudioDropZone` + 三页签主/次 + 结果区 | T10 | B | ✓ |
| T17 | 前端开发 | AI 音乐入口显性化 + 模型状态可见 | T16 | C | ✓ |
| T18 | 产品文档 | 音频域口径 + 对外文案对齐 | T10 / T12 | C | — |

**批次 A = 现在就开工（5 张卡，避开平台限流窗口）**：T01（文档回填 + R-LOCALE-01 口径）、T02（打包只保留中文）、T05（收尾一键复验脚本）、T10（音频域总方案）、T11（音乐三能力实测）。**批次 A 的独立简报见 `docs\EXECUTION-BATCH-A-2026-11-17.md`（可直接交付独立 Agent）。**
**批次 B = A 收口后**：T02、T03、T04、T06、T07、T09、T16。
**批次 C = B 之后 / 依赖 T10 方案**：T08、T12、T13、T14、T15、T17、T18。

> **限流提示**：平台在 2026-11-17 07:44–07:47 出现模型服务限流，同一窗口内 16 个任务被拦腰中断。**建议同时在跑的 Bot 不超过 4–5 个**，并把每张任务卡按 P0/P1 分级，P0 完成即回报。

---

## 5. 任务卡

### T01 · 产品文档 · 阶段1 文档回填 + R-LOCALE-01 写进口径

**目标**：把文档口径更新到当前事实，并写入新规则。

**要做**
1. **阶段1 文档回填**（事实源见第 1 章）：
   - 改 `部署说明.md`（§0.3 与正文任何写指纹处）、`docs\RELEASE-NOTES-0.3.2.md`（§2、§4.1）、`docs\brand-scope\BRANDING-SCOPE.md`（权威 v6）、`docs\BRANDING-SCOPE.md`（指向页）、`docs\RELEASE-CHECKLIST.md`。
   - 指纹只写实测值；旧值转「历史留档（已作废）」并注明作废原因（包被重建覆盖）。
   - **`RELEASE-CHECKLIST.md` 里 G-2 那行现在是「❌ 未做 —— 硬阻断」**，必须改为：「工程实现已闭（Windows：`installer.nsh` + `nsis.include` 接线，假旧态 14/14 通过），真实装过上游 OpenFilm 的机器 W4 未复核 → **仍为发版硬阻断**，直至 W4 验通」，并把 §2.1 验证步骤与 §3 的 W4 补成可执行清单（在装过旧版的机器上：装我们的包后「程序和功能」里旧 OpenFilm 条目消失、开始菜单只剩一条、4747 不监听、4748 监听、旧用户数据仍在、上游旧目录未被删）。
   - macOS 侧如实写「脚本已实现、自检 14/14 过、**本机无 macOS 未验证、首启未接线**」；签名如实写「开关已预置、无证书路径不回归已验、自签测试证书已跑通、**真证书未验**」。
   - 门禁计数更新为 **52 项（T04 后实测：55 条 = 50 PASS / 2 WARN / 3 SKIP，见 qa\stage1\.last-run-20261117-135334.txt） = 50 PASS / 0 FAIL / 2 WARN**（两条核心 WARN：1.7.4 代码标识符属口径③、1.9 矢量字标待补）。
2. **写入 R-LOCALE-01**（按 3.2 的 8 条）到 `docs\brand-scope\BRANDING-SCOPE.md` 新增一节、`docs\BRANDING-SCOPE.md` 加一行指向、`docs\RELEASE-CHECKLIST.md` 列为发版前必办项。
3. **音频域一节**（P1，按 3.3 + 3.5）：四大类、信息架构、离线无 key 原则、模型与引擎来源、完成度分三档写（代码已在正式包内 / 服务端与面板已实现待验 / 方案与实现进行中）。
4. **对外文案修正**（P1）：`deliverables\software-company\HHAIStudio-详情页文案稿-2026-11-16.md` 里"音效、音乐、配音、字幕抠图——都能在本机完成，离线、免费、不需要 API key"不准确 → 改为准确且有力的说法：**"本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，之后全程离线运行"**，不承诺开箱即用。
5. **消除命名歧义**（P1）：`docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-local-sfx-library-and-ai-audio.md` 开头加声明 —— 属「本机音频能力线」，**与服务解耦线无关、不受业务方暂缓影响**；不删原内容。

**约束**：`.md` = UTF-8 无 BOM + 纯 LF；改前备份；**不要动 `qa\stage1\ACCEPTANCE.md`**（QA 维护）；只写已核实事实，不写未来时间表与承诺；「代码已实现 / 实测跑通 / 可对用户分发」三件事分开写。

**交付**：回报改了哪几份、每份改了什么、R-LOCALE-01 最终一句话、对外能力表述一句话。

---

### T02 · 运维部署 · 打包只保留中文（构建开关 + 验证脚本）

**目标**：让"只保留中文"真正落到包上，并给出可复跑的证明。

**要做**
1. **构建开关**：让 `studio\ui\src\i18n\index.ts` 的语言集合与 import 由开关决定（如 `HHAI_LOCALE_ONLY` 环境变量或 flavor 字段）。开关打开时只 `import { zhCN }`，其余四个词包不进模块图，交给 vite tree-shaking 剔除。**源码词包文件一个都不许删。**
   - 注意 `release.mjs` 里 UI 是这样构建的：`run(process.execPath, [vite, 'build', '--config', 'studio/ui/vite.config.ts', '--emptyOutDir=false', ...], { cwd: protocol })` → 开关要能透传到这一步。
2. **运行时确定行为**（单语言包）：`current()` 恒返回 `zh-CN`；`languageFor()` 任何系统标签映射到 `zh-CN`；`LANGUAGES` 只含 `zh-CN`；localStorage 残留值不生效（键名 `openfilm.language` 保留不动）。
3. **语言切换入口隐藏**：找出实际渲染语言选择 UI 的组件（搜 `LANGUAGES` 的消费方），单语言时不显示任何语言选项。
4. **按语言分支复核**：`lib\whats-new.ts`（per-language 发版说明）、`components\export\ExportCenter.tsx`（**导出渠道必须走 bilibili / jianying**）、`components\FontFamilyPicker.tsx`、`components\library\TextStyleSample.tsx`、分享渠道文案等，中文-only 下全部走中文支路。
5. **验证与证明**：
   - 写 `qa\locale\verify-locale-only.ps1`（**UTF-8 with BOM**）：一条命令证明产物只含中文 —— 在构建产物 / asar 里检索只出现在非中文词包里的标记（如 'Español'、'日本語'、'한국어' 的独有串），并确认 zh-CN 词条在。
   - 用 **`.release\` 下的临时输出目录**做一次验证构建，**严禁**覆盖 `out\` 下的正式包。
   - 报告前后体积差（省掉四个词包多少字节）。
6. **恢复路径文档化**：将来恢复多语言改哪个开关、要重验什么，写进 `apps\desktop\scripts\` 下的说明（`.md` = UTF-8 无 BOM + 纯 LF）。

**约束**：不删源词包；`openfilm.language` 等内部标识符按口径③保留不改名；不改版本号 / appId / 端口；不重建正式包；改动要能干净回退（仓库无 git，改前备份）。

**交付**：回报开关名与打开方式、验证脚本怎么跑、证明结果、体积收益、恢复多语言怎么操作。

---

### T03 · 前端开发 · 中文-only 前端收口

**目标**：配合 T02，让界面上彻底只剩中文，且不出现语言错配。

**要做**
1. 语言选择 UI 在单语言下**不渲染**（找出所有消费 `LANGUAGES` 的组件）。
2. 所有按 `language === 'zh-CN'` 分支的地方，中文-only 下**恒走中文支路**：`ExportCenter.tsx` 的导出渠道（bilibili / jianying，**不是** youtube / capcut）、`TextStyleSample.tsx` 的样例文字、`FontFamilyPicker.tsx` 的字体分组、`AppMenu.tsx` 的中文判断等。
3. `lib\whats-new.ts` 的 per-language 发版说明结构：单语言下只取 zh-CN 的那一份，不因缺失其它语言而报错或空白。
4. 聊天端（chat 侧也有语言包）同样只保留中文。
5. 复核：`openfilm.language` 键名保留；不出现任何 English / 日本語 / 한국어 / Español 选项。

**约束**：只改 `studio\ui\src` 下前端与 i18n；不改服务端 / 模型清单 / `packages\openfilm\src`；不重建 `studio\ui\dist`（会与进行中的正式包复验冲突）；仓库无 git，改前备份。

**交付**：回报改动组件清单（绝对路径）、单语言下各分支的最终走向、怎么验证。

---

### T04 · 测试工程师 · 阶段1 门禁适配中文-only

**目标**：让门禁能判定"产物只含中文"，且**保留**原有的源码词包 0 残留检查。

**要做**
1. 在 `qa\stage1\verify-stage1.ps1` 中，把语言相关检查拆成两条：
   - **保留**：源码词包（十个语言包 / 18 个词包文件）仍 0 品牌残留；
   - **新增**：打包产物只含 zh-CN（调用或等价实现 T02 的 `qa\locale\verify-locale-only.ps1`）。
2. 新增项的判定要写清：**缺一即 FAIL，退出码 1**（与 1.3.12~1.3.14 的 G-4 门禁化同风格）。
3. 同步 `qa\stage1\ACCEPTANCE.md` 的对应条目与计数口径（新增项后核心项数会变，报告里写清新的总数与 PASS/FAIL/WARN 构成）。

**约束**：只改 `qa\stage1\verify-stage1.ps1` 与 `qa\stage1\ACCEPTANCE.md`；`.ps1` = UTF-8 with BOM + 纯 LF；`ACCEPTANCE.md` = UTF-8 无 BOM + 纯 LF；不要改业务代码；不触发正式重建。

**交付**：回报新增项的编号与判定逻辑、跑一次门禁的退出码与计数。

---

### T05 · 桌面端开发 · 收尾一键复验脚本 + D 系列 + 诊断包导出

**背景**：这项任务上一轮被限流打断，**约 90% 已完成**，请从断点继续，不要重做。

**已完成**：诊断包导出三文件（`tools\diagnostics\`）+ 接线进 `release.mjs`（只增不改）；`qa\stage1\d-*.ps1`（D 系列沉淀）；`qa\run-all.ps1` 总入口；已修 4 个真 bug —— ① 日志目录未建导致 `copyFileSync` 炸 ② 诊断包会把 key/token/password 原样带出（已加脱敏）③ `Start-Process` 后 `ExitCode` 读成空 ④ G-2 在机器已装 HHAIStudio 时会把它卸掉（已加拦截）；记录文件 CRLF→LF 已修。
**断点**：最后卡在 **`$home` 是 PowerShell 只读自动变量（`$HOME`），一赋值脚本就死** → 全部改成 `$studioHome`。

**要做**
1. 完成 `$studioHome` 替换（其它脚本里同名变量一并改），`qa\run-all.ps1` 与 `d-*.ps1` 自检通过。
2. 端到端跑 `qa\run-all.ps1`（起 dev → 读 `run.json` 取 key → 阶段1 门禁 → G-2 假旧态 → 停 dev → 确认 4757 释放），**三轮连跑稳定通过**；每次结果写 `qa\stage1\.last-run-<时间戳>.txt`。
3. 编码复核：`.ps1` = UTF-8 with BOM + 纯 LF；记录文件 = UTF-8 无 BOM + 纯 LF；`.cmd` = CRLF；`.md` = 无 BOM + LF。
4. G-2 拦截确认：机器已装正式包时，run-all 不得把它卸掉。
5. 诊断包导出入口随包的形态：沿用 G-4 的既有做法（用打包 app 自身当 Node，`electronFuses.runAsNode` + `ELECTRON_RUN_AS_NODE=1`，用户无需另装 Node）；**诊断包绝不含 key/token/账号信息与用户素材**（脱敏规则要写进说明）。

**约束**：不触发正式构建/重建；不动 `out\` 下安装包；`tools\diagnostics\` 里的文件要说明"需下次重建才进包"。

**交付**：回报改了什么、run-all 连续三轮结果、一条命令怎么跑起来、已知限制。

---

### T06 · 后端开发 · 迁移工具报告落盘 + 校验 + 回滚说明

**要做**
1. **报告落盘**：迁移执行（`--dry-run` 也产出"将要做什么"的报告）写一份人可读报告：来源目录与文件数、逐项结果（成功/跳过/失败+原因）、耗时、目标清单。建议同时出 JSON + 中文 Markdown。报告写到 `~\.hhai-studio\migration-logs\`（带时间戳，**不进安装目录**）。
2. **迁移后校验**：数量对账 + 关键文件哈希抽样 + 目标可读性；报告里给出「校验通过 / 有差异」结论，差异要指出具体项，不自行猜改。
3. **回滚说明**：写进 `apps\desktop\migrate\迁移上游数据.md` —— 源数据始终保留，回滚 = 删除迁移目标副本 + 保留源；给出"源目录文件数与迁移前一致"的核验方法。**不要实现自动回滚命令**，只提供人工可执行的步骤与核验方法（避免误删）。
4. **不破坏既有五条安全默认**：默认 dry-run、不覆盖已有目标、不删源、失败无残骸、幂等。

**约束**：**绝不删除或修改 `~\.openfilm\` 里的任何文件**（硬红线）；`.md` = UTF-8 无 BOM + 纯 LF；`.mjs` 保持仓库风格；改前备份；不触发正式重建。

**交付**：回报新增/改动文件（绝对路径）、用户怎么用、校验结论怎么读。

---

### T07 · 前端开发 · 上游域名外链配置化（默认值不变）

**目标**：把"等官网/文档域名到位后要替换的外链"变成配置驱动，让将来的替换只改配置、不改代码。

**现状（已核实）**：① `packages\openfilm\studio\ui\src\lib\providers.ts:115` → `PROVIDER_SITES` 里 `openfilm: 'openfilm.dev'`（**第三方站点 openai / google / azure / elevenlabs 等不要动**）；② `studio\ui\src\components\settings\SettingsModal.tsx:41-42` 附近；③ `studio\ui\src\lib\product-links.ts:5`。

**要做**
1. 设计「品牌外链配置」入口，放在**已有的 flavor / product 配置体系**里（appId 已是单一事实源，同理），不要新建第二套配置源。
2. **默认取值必须保持现状**：不传配置时行为与现在完全一致（仍指向 `openfilm.dev`），界面显示与点击行为零变化。
3. 配置缺失 / 非法值 → 回退当前默认值，且不得抛错打断设置界面。
4. 官网/文档域名业务方尚未给出 → 只交付「机制 + 默认值不变」，**不要把猜测域名写进默认配置**。
5. 给出配置项命名、取值格式、将来域名到位后的替换步骤（改一个文件 / 是否需重建 UI 产物 / 是否需复跑门禁 1.7 系列）。

**约束**：**不要修改任何 i18n 词条内容**（十语言包本轮已 0 残留，改动会破坏既有验收结论）；不动第三方站点与 `product.official.json` 里的上游地址；改完要自证"三处渲染与改前逐字节一致"（截图或 DOM 文本对比）；不触发正式重建。

**交付**：回报做了什么、产物在哪、默认值是否与改前逐字节一致、将来替换域名的操作步骤。

---

### T08 · 架构师 · 优化项评估方案

**目标**：只评估、只出方案与收益/风险/工作量，**不改代码**。

**要评估的五项**，每项给「现状证据（文件路径 + 行号 + 实际数字）→ 可选方案 → 收益/风险/工作量 → 推荐（要或不要、为什么）」：
1. **安装包体积**：包内含 ffmpeg 与 chromium-headless-shell（`extraResources` 的 runtime）、`asarUnpack` 展开了 openfilm / shared / playwright-core。哪些可裁剪 / 可压缩 / 可改按需下载？注意"离线可用"是用户价值，砍掉要评估代价。给体积拆解表（哪块占多少字节）。
2. **构建耗时与可复现性**：全量重建很贵（重装依赖 + 下载 ffmpeg + playwright install）。哪些环节可缓存 / 可跳过 / 可并行？给出「本地一键构建 + 环境快照」的目录结构与步骤。
3. **版本号 0.4.0 的切换路径**：`apps\desktop\package.json` 现为 0.3.2；`release.mjs` 有 lockfile 一致性断言（约 140 行）。给出「一次重建同时完成 0.4.0 + P1 `--feed` + P2 签名」的最短可靠操作序列（含 lockfile 同步方式与验证方法），以及「哪些文件必须在同一次改动里一起改」。
4. **版本控制**：仓库无 git 的风险面与建议方案（`git init` + 评估现有 `.gitignore` / `.gitleaks.toml` 是否误收 node_modules 与 300MB 产物 / 纯本地快照 / 两者），给推荐与迁移步骤。**不要执行 `git init`。**
5. **门禁可移植性**：`verify-stage1.ps1` 现在硬编码本机路径，且隐含"先起 dev 实例"的前置。给出让它能在干净机器上被别人复现的改造清单（哪些参数化、哪些检查可跳过、哪些必须保留为硬阻断）。

**约束**：结论必须基于实际读到的证据（给路径 + 行号 + 数字），允许跑只读命令；不改源码、不改版本号、不重建正式包、不动 `out\`；口径③与阶段2 暂缓项不得被建议改掉。

**交付**：`docs\OPTIMIZATION-REVIEW-2026-11-17.md`（UTF-8 无 BOM + 纯 LF）→ 五项评估 → 一张「建议立即做 / 建议排后 / 不建议做」决策表 → 每项第一步落地点。

---

### T09 · 测试工程师 · 抠图与 AI 音乐体检

**执行顺序**：排在 T05（正式包复验/装卸包）之后，两者不得并发（会互相污染安装目录、端口 4748 与进程）。

**要实测**
1. **抠图-模型可达性**：实测 `openfilm.dev/library`（以 `library.mjs:60` 为准）能否取到 `models/birefnet-lite/model.onnx`（98,451,949 字节）与三个 onnxruntime-web 文件；记录 HTTP 状态、耗时、下载稳定性。**同时记录事实性风险：白标化后核心功能依赖上游域名。**
2. **抠图-端到端**：对一张真实图片跑一次抠图（画布按钮或直接调 `api.make(folder,'cutout',{src,out},{})`），核对产物 PNG **确实带 alpha 通道**（不是纯黑/纯白底），记录耗时与额外依赖。
3. **AI 音乐-入口可见性**：在 dev 实例里实测素材库"音乐"分类在**无项目**与**有项目**两种状态下分别显示什么；"本机生成"按钮是否可见可点；留存截图证据。
4. **AI 音乐-真跑**：用本机权重（引擎 `F:\HHAiAudio\deps\audio.cpp`，权重 `F:\HHAiAudio\HHSFXMX` 或 `F:\HHAiAudio\deps\audio.cpp\gguf`，不确定先扫一遍）实测一次生成，记录命令、耗时、产物路径与时长、显存占用；以及**模型未安装时用户看到的报错文案**（决定要不要补引导）。
5. **结论分级**：抠图与 AI 音乐各写四段 —— ① 代码在哪（已实现 / 部分实现）② 入口在哪（用户从哪几个动作能到达）③ 现在能不能跑通（能 / 不能，原因）④ 卡点清单（按严重度排序，每环标注是代码缺 / 配置缺 / 依赖缺 / 可达性风险）。

**约束**：只体检不改源码与配置；不下载 5GB 级权重（抠图的 114MB 可以）；不触发正式构建；没有素材就自己造一张（纯色背景 + 明显主体）放临时目录，用完删；结论必须写"实测命令 + 实际输出摘要"，不得写推测。

**交付**：`qa\ai-audio-cutout\HEALTH-REPORT-2026-11-17.md`（UTF-8 无 BOM + 纯 LF）+ 截图文件名 + 群里摘要。

---

### T10 · 架构师 · 音频域总方案（选型 + 契约定稿）

**要裁定的四件事**
1. **引擎选型**：四大类是否统一走 audio.cpp（同一 spawn 出口、同一护栏：常驻模型上限 / 空闲卸载 / 最低空闲显存；无 Python 依赖）？还是 TTS/克隆走 IndexTTS2 的 `server.py`（权重在本地，但需 Python 运行时）？给推荐与理由（打包体积、Python 能否随包、启动延迟、许可证）。
2. **TTS/克隆模型选型**：从 audio.cpp 候选加载器里选 1–2 个最适合「中文 + 零样本克隆 + 体量可控」的，给 GGUF 体积、下载来源可行性、许可、中文与克隆质量预期、显存需求；明确**推荐主选 + 备选**；写清"权重不在本机"对用户意味着什么。
3. **音乐三能力可行性**：**必须实跑验证**（与 T11 协同），结论三档 —— ① 原生支持（给出可用参数与命令形状）② 只支持部分（划清边界）③ 不支持（给退路：换 loader / 换权重 / 或退化为近似能力）。**不得臆断。**
4. **信息架构与接口契约定稿**：按 3.3 / 3.4 验证并细化到可实现级别，**重点写死**：克隆样本的时长 / 采样率 / 格式要求（各家不同）、续写需要上传音频尾部多少秒、转风格是需参考音频还是文本描述风格 —— 不定死前后端会各猜各的。
5. **中文-only 对 UX 的影响**（按 3.2 第 5 条逐项过一遍）。

**交付**：`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`（UTF-8 无 BOM + 纯 LF）→ 选型裁定与理由 / 实测记录（命令 + 输出摘要）/ 四类能力矩阵（支持 / 不支持 / 需下载什么 / 需什么显卡）/ 信息架构定稿 / 接口契约定稿 / 分阶段落地顺序与验收标准。

**约束**：允许实跑引擎做实验（用本机权重），**不要下载 5GB 级新权重**；本轮只出方案不改前端/后端代码；不重建正式包；不建议任何需要 API key 的云服务替代本地能力。

---

### T11 · 运维部署 · 音乐三能力实测（复刻 / 续写 / 转风格）

**这是最关键的未知**：官方范例里 `ace_step` **只有 text2music**，而 CLI 提供 `--batch-audio-role audio|voice_ref|source_audio|target_voice|prosody_ref|style_ref` —— 参考音频能力可能存在，但**必须实跑定论**。

**要做**
1. 用本机 ace-step 权重实跑三个能力：**① 上传音频"复刻"是否被引擎支持 ② 续写（从音频结尾继续）③ 转风格**。
2. 做法：在官方 cases 目录旁建自己的用例（**写到 `F:\HHAiAudio\deps\audio.cpp\tools\audiocpp_cli\` 之外的临时目录，不要改官方用例文件**），试 `task_route` 变体、试 `--batch-audio-role style_ref / source_audio / prosody_ref`、看 loader spec 与参数表；必要时用 audio.cpp 自带样例音频。
3. 产出实测记录：每个能力的命令、成功/失败输出摘要、产物音频（时长与听感描述）、结论（原生支持 / 部分支持 / 不支持 + 退路建议）。
4. 顺带记录引擎的其它可用能力边界：`vc`（变声）、`s2s`（语音到语音）、`sep`（分离）能否为"复刻/转风格"提供替代路径。

**约束**：不重建正式包、不动 `out\`、不改业务方源码（可写自己的用例与脚本）；不下载 5GB 权重；仓库无 git，改前备份。

**交付**：群里回报三能力实测结论（最重要）、替代路径、给 T10 的可直接引用材料。

---

### T12 · 运维部署 · TTS / 克隆权重选型 + IndexTTS2 可移植性 + 分发方案

**要做**
1. **权重选型**：从 audio.cpp 候选 TTS/克隆加载器里选 2–3 个适合「中文 + 零样本克隆 + 体量可控」的，给 GGUF 体积、官方来源与国内可达性、许可证、中文与克隆质量预期、显存需求。**可以下小的探测包或只读远端元信息（HEAD 看大小与可达性），不要真下 5GB。**
2. **IndexTTS2 可移植性**：`runtime\` 是不是便携 Python 环境？体积多大？能否随包或独立下载？启动延迟多少？与 audio.cpp 统一出口相比的取舍。
3. **分发方案**：
   - 抠图模型（BiRefNet Lite 约 114MB）：随包 / 首次按需下载 / 自有源 —— 给结论与体积影响（+114MB ≈ +36% 包体积）。
   - AI 音乐 / 音效的引擎 + 权重（引擎约 1.9GB + 权重 5.76GB）**确认不能随包** → 走两档：a) 用户自己指权重目录（现有 `prefs.sfxWeightRoots` / env）b) 自有源一键装（含 sha256 校验、断点续传、进度）。给最低机型门槛（现有证据 RTX 2060 12GB）与显存/内存建议。
   - 能否复用现有模型下载器机制（`src\local-models.mjs` + `library.mjs` 的 `fetchLibrary`，带 sha256 校验）？给复用方案。
4. **磁盘与清理**：装完占多少、卸载时留不留（现口径 `deleteAppDataOnUninstall=false`，用户数据保留）、如何让用户一键清理（给建议，不擅自实现）。
5. **环境体检脚本**：`qa\ai-audio\check-local-audio.ps1`（UTF-8 with BOM）—— 在任意机器上输出 GPU 与显存、audiocpp 引擎在不在、哪些权重在不在、IndexTTS2 runtime 在不在、抠图模型在不在、ffmpeg 在不在。

**约束**：所有地址留占位（自有域名未定），**不要写死猜测域名**；不重建正式包、不动 `out\`；不改 `local-weights.mjs` 的默认路径（那是别人的决策项，可给建议）；与对外承诺保持一致（任何"必须联网校验"方案都要写明它违背"离线"承诺的取舍）。

**交付**：`docs\AI-AUDIO-DISTRIBUTION-PLAN.md`（UTF-8 无 BOM + 纯 LF）+ 环境体检脚本 + 群里三档路线与推荐。

---

### T13 · 后端开发 · 音频域服务端契约扩展 + 本地音色库

**要做**
1. 扩展 `POST /api/local-models/generate`（见 3.4 契约）。**现有 sfx / music 的调用方式必须保持向后兼容**（`AiGeneratePanel.tsx` 现在就是这么调的）。
2. 新增本地音色管理 `GET / POST / DELETE /api/voices`，落 `~\.hhai-studio\voices\<id>\`（参考音频 + `meta.json` + 缩略波形），与项目 `assets` 分开、与本地模型缓存目录不冲突。
3. **模型 kind 表两处都要扩**：`studio\server\local-models.mjs` 的 `ABOUT` 与 `studio\server\providers\local.mjs` 的 `ALL`（现有 asr/cutout/music/sfx，新增 tts/clon）；契约层 `studio\server\providers\contract.mjs` 扩对应 Verb。
4. **引擎 runner 做成可插拔**：至少预留两个后端 —— audiocpp 出口（`src\local-audio.mjs` 已有的 CLI 方式，task = gen/tts/clon/vc）与 IndexTTS2 出口（`server.py` FastAPI 7860）。**不要把某个引擎写死进业务逻辑。**
5. **参考音频落地**：请求里 `referenceAudio` 传工程内相对路径；服务端校验（存在、可读、格式、时长上限）、必要时 ffmpeg 转码为引擎要求格式，把转换后的文件放临时工作目录（用完清理）。
6. 统一返回结构（成功 / 失败都可读）。

**约束**：只改 `packages\openfilm\src\*.mjs` 与 `packages\openfilm\studio\server\**`；不改前端 / i18n / `local-models.json`（模型清单缺项请在报告里提出）；权重缺失不是你的锅 —— 要有明确的"未安装"表现；不重建正式包；`.mjs` 保持仓库风格；改前备份。

**交付**：回报扩了哪些接口与文件、每类报错文案、引擎抽象怎么留的、还需要架构师/运维补什么。

---

### T14 · 后端开发 · 音频域链路健壮性（可读报错 + 产物归位 + 可观测）

**要做**
1. **错误可读化**：把现有报错路径实际跑出来看（可写临时脚本触发，**不要真的下载 5GB 权重**），然后把面向用户的报错统一成「中文一句话 + 下一步动作」：未安装模型 / 未找到权重 / 引擎缺失 / 权重文件损坏 / ffmpeg 不在 PATH / onnxruntime WASM 缺失。**不要把堆栈与命令行原文丢给用户。**
2. **抠图专项**：a) 大图（长边 > 4096）与非 PNG 源（jpg/webp）当前行为如何？模型固定 512×512，输出按原图尺寸合 alpha —— 验一条竖图、一张 jpg、一张带 alpha 的 png，确认输出正确不失真。b) `kept` 接近 0（没识别到主体）时的表现 —— 给出"几乎没抠出来"的可读提示建议。c) ffmpeg 依赖：包里带 `runtime\ffmpeg`，dev 环境可能在 PATH 上 —— **确认路径解析在正式安装目录里也成立**（不要只信 dev 的 PATH）。
3. **AI 音乐专项**：a) 产物落点核对 —— `assets/audio/music` 是否同时进了「我的生成」(Saved)？素材库 music 页签能否看到刚生成的条目？b) 参数透传 —— `prompt / lyrics / style / steps / seed / seconds` 是否完整传给 `audiocpp_cli`（对照官方范例 `audiocpp_cli_longform_music_gen_cases.json`）？逐项核对并补齐缺的。c) 长音乐（>30s）与中断（用户取消 / 超时）行为。
4. **可观测**：生成任务的耗时、引擎参数、产物大小与失败原因要落**本地日志**（放 `~\.hhai-studio` 下的日志目录，**别写进安装目录**），方便用户报障时提供。
5. **长任务**：支持取消与超时；取消后**不得留半成品产物**。

**约束**：只改 `packages\openfilm\src\*.mjs` 与 `packages\openfilm\studio\server\**`；不改前端 / i18n / 模型清单；不重建正式包；改前备份。

**交付**：回报补了哪几处、每处的改前/改后行为、用户现在会看到什么文案、还有什么坑交给架构师。

---

### T15 · 桌面端开发 · 上传与音色目录的文件层

**要做**
1. **上传样本的校验与规范化**：接收用户上传/拖入的音频（wav/mp3/m4a/flac/ogg），校验 —— 可解码、时长上限（给出你认为合理的上限并说明依据）、声道与采样率、最小有效时长（太短无法克隆）。不合规要给**具体原因**（例："样本只有 1.2 秒，至少需要 5 秒以上的清晰人声"），不要只说"文件无效"。用 ffmpeg 统一转成引擎需要的格式与采样率（默认 44.1kHz / 16bit / 立体声 wav，写成**可配置常量**）。
2. **音色目录管理**：复刻出的音色落 `~\.hhai-studio\voices\<id>\`，含参考音频（规范化后的 wav）、`meta.json`（名称、来源、创建时间、时长、样本率、引擎与模型 id、参数摘要）、可选缩略波形。能列出 / 读出 / 删除；删除只删自己目录，**绝不碰用户其它数据**。
3. **临时工作目录**：转码文件、引擎输入输出放临时目录，任务结束 / 取消 / 失败都要清理，**不得留残骸**；进程被杀也要能回收（给出清理策略，如启动时清理过期临时目录）。
4. **与既有目录共存**：`~\.hhai-studio` 下已有 studioHome / sharedHome / library / Saved 等面，音色目录与之并列且不冲突；**不要改动既有目录结构**。

**约束**：选型未定 → **不要把流程写死到某一个引擎**；正式包里的 ffmpeg 在 `runtime` 目录、dev 环境可能在 PATH 上，两处路径解析都要成立（参考现有 runtime 路径解析写法）；`.mjs` 保持仓库风格；仓库无 git，改前备份；不改前端；不重建正式包。

**交付**：回报新增/改动文件（绝对路径）、校验规则与各自报错文案、转码参数、音色目录结构、**一个可复跑的验证步骤**（用一段现成 wav 走完 校验→转码→落盘→清理）。

---

### T16 · 前端开发 · 音频工作台框架

**目标**：搭框架与交互，**本轮不绑定具体模型参数**（等 T10 契约定稿后再接）。

**要交付的组件**
1. **`AudioDropZone` 统一拖拽上传**：拖拽或点击选择；支持 wav/mp3/m4a/flac/ogg；大小上限校验；显示文件名 / 时长 / 采样率 / 声道 / 波形缩略图；支持多文件；**用途可切换：参考音频 / 克隆样本 / 待处理音频**（用途由当前模式决定但允许手改）；上传前做格式与时长校验，错误文案可读。
2. **三页签主/次骨架**（按 3.3 表）：主 tab 统一布局 = 顶部（模式切换 + 模型状态 + 设置入口）→ 左侧输入区（文本框 / 拖拽区 / 参数）→ 右侧结果区。主/次 tab 切换要记住用户上次选择。
3. **统一结果列表**：每条产物给 试听 / 加入时间线 / 下载 / 收藏 / 详情；显示生成参数摘要（模型、模式、时长）；失败项显示可读原因与重试按钮；生成中有进度与取消。
4. **模型状态条**：复用 `components\settings\LocalModels.tsx` 的数据源与 `KIND_ICON`（已有 asr/cutout/music/sfx，本轮要能显示 tts/clon）；四态 = 未安装 / 安装中 / 就位 / 不可用（附原因）；未安装给一键跳转「设置 → 服务 → 本机服务」。
5. **「我的音色」区**（AI 配音内）：展示已复刻音色（名称、来源样本时长、创建时间）、试听、用它说一句话、保存/删除；为空时给引导。
6. **主界面直达**：一步打开三个主 tab（顶部工具栏或快捷入口）。

**可复用资产（不要重写）**：`components\library\sfx\AiGeneratePanel.tsx`、`SfxLibraryPanel.tsx`、`components\library\LibraryDrawer.tsx`（:36-37 已 import 上面两个）、`VoicesPane` 相关、`components\settings\LocalModels.tsx`、i18n 词条 `assetDrawer.*` / `aiAudio.*` / `localModels.*`。

**约束**：只改 `studio\ui\src` 下前端与 i18n；不改服务端 / 模型清单 / `packages\openfilm\src`；拖拽要支持从素材库 / 工程直接拖音频进来（复用现有拖拽机制，别另造）；**中文-only 下所有新增文案只需 zh-CN 一套**（R-LOCALE-01），但源码词包文件不删；不重建 `studio\ui\dist`；仓库无 git，改前备份。

**交付**：回报新增/改动组件清单（绝对路径）、三页签改造后的交互说明、怎么验证、哪些等后端契约才能接上。

---

### T17 · 前端开发 · AI 音乐入口显性化 + 模型状态可见

**背景**：用户反馈"AI 音乐目前没看到入口"。根因（已核实）：入口在素材库抽屉 → 音乐分类 → **空态里**的按钮（`LibraryDrawer.tsx:616-620`），且**只有 `projectFolder` 存在时才渲染**；抠图入口是画布里选中图后图层面板上的一枚橡皮图标（`canvas\panels.tsx:136` → `CanvasView.tsx:968`）。

**要做**
1. **音乐入口常驻化**：在素材库"音乐"页签**顶部**放常驻按钮（与音效页签 `:543-548` 的做法一致），不再只在空态出现；空态保留同一按钮并补一句说明。**没有项目时按钮禁用并提示"请先打开或新建一个项目"**（生成物要落进项目 assets，这是事实限制，不要假装可以全局生成）。
2. **抠图入口补位**：保留画布面板现有按钮，另补一处更常见的入口（缩略图 / 图层右键菜单或属性面板），按现有 UI 结构选最自然的一处。
3. **模型状态可见 + 可操作引导**：调用已有后端接口取本机模型状态，在生成面板顶部显示 —— ① 当前模型（音乐 = `ace-step-1.5-turbo`，抠图 = `birefnet-lite`）② 是否就位（就位 / 未安装 / 权重缺失）③ 未就位时**一键跳转**「设置 → 服务 → 本机服务」（用现有设置入口的打开方式，不要新造导航）。
4. **三态统一**：未安装（引导安装）/ 安装中（进度）/ 已就位（可生成）；失败时展示后端返回的可读原因（不要只弹"生成失败"）。
5. 一致性：新增文案走 i18n（**中文-only 下只需 zh-CN**，但不改也不删其它语言包文件）；界面不得出现 OpenFilm 字样。

**边界**：只改前端与 i18n；不动服务端 / 模型 / 本地模型清单；不动画布既有生成/撤销/时间线逻辑；不触发正式构建，不重建 `studio\ui\dist`；仓库无 git，改前备份。

**交付**：回报入口改到哪几个位置（路径 + 截图）、未安装时的提示文案、怎么验证。

---

### T18 · 产品文档 · 音频域口径 + 对外文案对齐

**要做**
1. **音频域一节**（写进 `docs\brand-scope\BRANDING-SCOPE.md`）：四大类 + 信息架构（按 3.3 表）+ 离线无 key 原则 + 模型与引擎来源（抠图 BiRefNet Lite 约 114MB 需下载；音乐/音效需 audiocpp 引擎与数 GB 权重；TTS/克隆权重尚未就位）+ **完成度分三档写**（代码已在正式包内 / 服务端与面板已实现待验 / 方案与实现进行中）。
2. **对外文案修正**（见 T01 第 4 条）：`deliverables\software-company\HHAIStudio-详情页文案稿-2026-11-16.md` 的能力表述改准确且有力 —— **"本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，之后全程离线运行"**，不承诺开箱即用。
3. **消除命名歧义**：`docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-local-sfx-library-and-ai-audio.md` 开头加声明 —— 属「本机音频能力线」，**与服务解耦线无关、不受业务方暂缓影响**；不删原内容。
4. **同步 `docs\BRANDING-SCOPE.md` 指向页**：只加一行指向，不重复事实。

**约束**：`.md` = UTF-8 无 BOM + 纯 LF；改前备份；只写已核实事实；**不写未验证的完成度**；不写未来时间表与承诺；不改 `qa\stage1\ACCEPTANCE.md`。

**交付**：回报改了哪几份、每份改了什么、对外最终能力表述一句话。

---

## 6. 统一验收与收口清单

全部任务完成后，逐条核对：

- [ ] **正式包未被破坏**：`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` 仍为 313,600,554 字节、SHA256 以 EF99E4A3 开头 / EDC14D 结尾。
- [ ] **阶段1 门禁**：退出码 0，核心项 0 FAIL；WARN 只允许 1.7.4（口径③代码标识符）与 1.9（矢量字标待补）两条；新增的"产物只含中文"项为 PASS。
- [ ] **中文-only 落地**：`qa\locale\verify-locale-only.ps1` 通过 —— 产物含 zh-CN 且不含 en/es/ja/ko 词包；界面无语言切换项；导出渠道走 bilibili/jianying。
- [ ] **G-2**：假旧态 14/14 通过；文档状态为"工程实现已闭 + 真实上游机器 W4 未复核 → 仍为发版硬阻断"，**不得标已闭**。
- [ ] **数据安全**：`~\.openfilm\` 824 文件逐字节未变；`~\.hhai-studio\` 结构未被破坏；迁移工具默认 dry-run、不覆盖、不删源。
- [ ] **端口**：release 4748 / dev 4757 / preview 4777 / bench 4767，上游 4747 不监听。
- [ ] **音频域**：T10 方案定稿；T11 给出三能力实测结论；T13/T14/T15/T16 的 P0 已落地；**权重缺失处必须有"未安装"明确表现，不得静默失败**。
- [ ] **文档一致**：`部署说明.md`、`docs\RELEASE-NOTES-0.3.2.md`、`docs\brand-scope\BRANDING-SCOPE.md`、`docs\BRANDING-SCOPE.md`、`docs\RELEASE-CHECKLIST.md` 五份文件的指纹与状态一致，且都指向 EF99E4A3。
- [ ] **编码**：所有新增/修改 `.ps1` 带 BOM；所有 `.md` / `.mjs` / `.ts` / `.tsx` 无 BOM + 纯 LF。
- [ ] **未验证项如实标注**：macOS 侧（未在 macOS 验证）、真证书（未验）、TTS 权重（未就位）、小尺寸图标（待业务方出图）—— 一律不得写成完成。

---

## 7. 仍需业务方决策的 5 项（不阻塞 A/B 批次，阻塞最终发版）

| # | 事项 | 现状 | 影响 |
|---|---|---|---|
| 1 | **P1 自有更新地址** | 未定（`--feed=https://<自有更新服务>/desktop`） | 分发前必须重建，否则用户永远收不到更新 |
| 2 | **P2 Windows 代码签名证书** | 未定 | 静默更新前提；SmartScreen 首次拦截 |
| 3 | **官网 / 文档域名** | 未定 | 替换设置界面与产品链接的外链（T07 已把机制做成配置化，只等值） |
| 4 | **小尺寸图标（垂直占比约 60%）** | 业务方未出图 | ≤32px 时现有波形仅占板高 36%；**团队不得重绘** |
| 5 | **一台装过上游 OpenFilm 的机器** | 未指派 | **G-2 的 W4 真实路径**，本机没装旧版测不了 → **当前唯一的发版硬阻断** |

另需拍板（不阻塞工程，但影响对外承诺）：**抠图模型是否继续依赖上游域名下载**（当前是 `openfilm.dev/library`）、**AI 音乐的最低机型门槛**（建议锁定独显，现有证据 RTX 2060 12GB）。

---

## 附录 A · 关键路径速查

```
D:\HHAiStudio
├─ package.json / pnpm-lock.yaml            根工程（name=hhai-studio）
├─ apps\desktop\
│  ├─ package.json                          版本 0.3.2（对外 0.4.0 搭车 P1/P2 重建）
│  ├─ scripts\
│  │  ├─ release.mjs                        打包入口（含 --official 硬拦、nsis.include、appId 取 flavor）
│  │  ├─ installer.nsh                       G-2 旧版清理（NSIS include，customInit）
│  │  ├─ remove-old-openfilm-app.sh          macOS 侧清理（未在 macOS 验证）
│  │  ├─ windows-signing.md                 签名开关说明
│  │  ├─ migrate-openfilm-data.mjs           迁移脚本②
│  │  ├─ release-guard.test.mjs              护栏测试（5/5）
│  │  └─ start.mjs                           dev 启动（--no-build）
│  ├─ build\icon.ico                         品牌图标 R1（7/7 字节级核验通过）
│  ├─ migrate\                               迁移入口三件（.cmd / .md / migrate-t1.mjs）
│  └─ .release\win-x64\out\HHAIStudio-Setup-x64.exe   ★ 唯一有效正式包（勿覆盖）
│     .release\artifacts\                     不可变副本 + sha256 旁注
├─ packages\openfilm\
│  ├─ src\local-{asr,cutout,audio,run,models,weights}.mjs    本机模型与引擎
│  ├─ studio\server\local-models.mjs         ABOUT 表 + POST /api/local-models/generate
│  ├─ studio\server\providers\{local,contract}.mjs           ALL 表 + Verb 契约
│  ├─ studio\server\library.mjs:60           模型取源（OPENFILM_LIBRARY_URL / openfilm.dev/library）
│  ├─ studio\ui\src\i18n\                   index.ts + en/es/ja/ko/zh-CN 五个词包
│  ├─ studio\ui\src\components\library\     LibraryDrawer / sfx\AiGeneratePanel / sfx\SfxLibraryPanel
│  ├─ studio\ui\src\components\canvas\      panels.tsx:136（抠图入口）/ CanvasView.tsx:968
│  └─ library\local-models.json              模型清单（whisper ×2 + birefnet-lite）
├─ scripts\migrate-library.mjs               迁移脚本①
├─ qa\stage1\verify-stage1.ps1               阶段1 门禁（52 项）
├─ qa\stage1\ACCEPTANCE.md                   验收记录（§2.5 = EF99E4A3 实机复验）
├─ qa\g2\verify-g2-legacy-cleanup.ps1        G-2 假旧态 14 项
├─ qa\run-all.ps1                            一键复验（T05 产出）
├─ qa\locale\verify-locale-only.ps1          中文-only 产物验证（T02 产出）
├─ qa\ai-audio\check-local-audio.ps1         音频环境体检（T12 产出）
└─ docs\brand-scope\BRANDING-SCOPE.md        ★ 唯一权威口径文件
```

## 附录 B · 音频域文件速查

```
packages\openfilm\studio\ui\src\components\library\LibraryDrawer.tsx:36-37, :543-549, :553, :604-620
packages\openfilm\studio\ui\src\components\library\sfx\AiGeneratePanel.tsx        （生成面板，verb sfx/music）
packages\openfilm\studio\ui\src\components\library\sfx\SfxLibraryPanel.tsx        （我的音效）
packages\openfilm\studio\ui\src\components\settings\LocalModels.tsx:16            （KIND_ICON: asr/cutout/music/sfx）
packages\openfilm\studio\ui\src\components\canvas\panels.tsx:136                 （抠图入口）
packages\openfilm\studio\ui\src\components\canvas\CanvasView.tsx:968              （cutout 调用）
packages\openfilm\studio\server\local-models.mjs:27-40, :84-100                    （ABOUT / generate）
packages\openfilm\studio\server\providers\local.mjs:21-30, :72-115                 （ALL / 各 verb runner）
packages\openfilm\studio\server\providers\contract.mjs:28                          （Verb 契约）
packages\openfilm\src\local-run.mjs:7-47                                           （asr/cutout/sfx/music 四个 verb）
packages\openfilm\src\local-audio.mjs                                              （audiocpp_cli 出口）
packages\openfilm\src\local-weights.mjs                                            （权重发现 + F:\ 默认路径）
packages\openfilm\src\local-cutout.mjs                                             （BiRefNet 抠图）
F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe                                      （引擎 CLI，82MB）
F:\HHAiAudio\deps\audio.cpp\tools\audiocpp_cli\audiocpp_cli_longform_music_gen_cases.json   （官方范例）
F:\HHAiAudio\deps\audio.cpp\gguf\                                                  （ace-step / stable-audio 权重）
F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\server.py           （IndexTTS2 FastAPI 7860）
```

---

*文档结束。执行者请按第 4 章批次推进，每张任务卡完成后回报「做了什么 / 产物在哪（绝对路径）/ 怎么验证 / 结论一句话」四项。*
