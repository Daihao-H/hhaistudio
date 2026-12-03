# HHAIStudio 1.0.10 发布说明（历史版本 · 本机产出）

> **归档说明（2026-12-03）**：下一版已由业务方确认升至 **1.0.11**。本文保留 1.0.10 包的实测信息与当时的待办记录，不再代表当前发版结论；1.0.11 的产物、验证与已知问题以 `docs/RELEASE-CHECKLIST.md` 顶部及本次发布记录为准。
>
> 性质：发布说明（面向使用者 / 运维 / 发版负责人）
> 记录人：产品文档（bot_feb1ff1d6af3） ｜ 时间：2026-12-03 00:5x
> 依据：`docs\brand-scope\BRANDING-SCOPE.md`（v6 · §11 版本与包序列与发版策略）｜ `apps\desktop\build\_icon-backup-r0\_icon-swap-manifest.json` ｜ `packages\openfilm\product.json` ｜ `qa\stage1\probe-upstream-links.mjs`（本机实跑）
> **历史状态：v1.0.10 曾为正式位**（未签名 · 无自动更新 · 人工分发）；当前版本序列与放行状态见 1.0.11 发布记录及 `docs/RELEASE-CHECKLIST.md`。
> **本说明只写已核实的变更与事实**，不写未落地的功能承诺。

---

## 1. 这一版是什么

HHAIStudio 的 Windows **当前正式位**安装包（版本 **1.0.10**），由 `D:\HHAiStudio` 基座源码构建，产物为 `apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe`。相对上一版正式位（0.3.2）的主要变化如下：

| # | 变更 | 归属 | 证据 |
|---|---|---|---|
| ① | **R1 品牌图标全量替换并入库验收**（落点 14 处，代码指针一行未改） | 品牌线（业务方 2026-11-16 17:03 定版） | §1.1 |
| ② | **上游外链拦截落地，D-09 已闭**（配置 14 键全空 + 三类名单 + 探针 exit 0） | 前端 + 品牌线 | §1.2 |
| ③ | **上游服务商收缩**（azure / brave / cartesia / elevenlabs / fal / groq / inworld 等已移除） | 服务端 + 前端 | §1.3 |
| ④ | **P0-4 视频种子纳入 `SEED_KINDS`** | 前端（1.0.10 批次） | §1.4 |
| ⑤ | **P0-1 生成实测指标上屏**（设置页新增「生成实测」与性能区块） | 前端 | §1.5 |
| ⑥ | **音频工作台前端新线**（服务端接口未接入的档位显示「尚未接入」，**不做假请求**） | 前端 | §1.6 |
| ⑦ | **版本号迭代到 1.0.10，三包版本一致** | 桌面端 | §1.7 |
| ⑧ | **正式包未签名 + 人工分发**（P1 / P2 已由业务方 2026-11-18 决策取消） | 发版策略 | §1.8 |

### 1.1 R1 品牌图标全量替换并入库验收

**落点清单（14 处）** —— 取自切换清单 `apps\desktop\build\_icon-backup-r0\_icon-swap-manifest.json` 的 `rows`（**共 14 行**，每行含替换前后的 `beforeSize / beforeSha / afterSize / afterSha`）：

| # | 落点 | 用途 |
|---|---|---|
| 1 | `apps\desktop\build\icon.ico` | 安装器 / EXE / 卸载器 / 托盘（Windows） |
| 2 | `apps\desktop\build\icon.png` | 窗口图标等位图位 |
| 3 | `apps\desktop\build\icon-dev.png` | 开发构建图标 |
| 4 | `apps\desktop\build\logo-1024.png` | 应用内展示位源图 |
| 5 | `packages\openfilm\studio\ui\src\assets\brand-logo.png` | Studio UI 品牌标 |
| 6 | `apps\desktop\chat\src\assets\brand-logo.png` | 聊天端品牌标 |
| 7 | `packages\openfilm\studio\ui\public\favicon-16.png` | Studio UI favicon |
| 8 | `packages\openfilm\studio\ui\public\favicon-32.png` | Studio UI favicon |
| 9 | `packages\openfilm\studio\ui\public\favicon-48.png` | Studio UI favicon |
| 10 | `apps\desktop\shell\public\favicon-16.png` | 桌面端 shell favicon |
| 11 | `apps\desktop\shell\public\favicon-32.png` | 桌面端 shell favicon |
| 12 | `apps\desktop\shell\public\favicon-48.png` | 桌面端 shell favicon |
| 13 | `apps\desktop\build\icon.icns` | macOS `.icns` |
| 14 | `apps\desktop\build\icon-dev.icns` | macOS 开发 `.icns` |

- **备份**：`apps\desktop\build\_icon-backup-r0\` —— **共 15 个文件**（14 个被替换文件的原版 + `_icon-swap-manifest.json` 切换清单本身）。
- **切换清单**：`apps\desktop\build\_icon-backup-r0\_icon-swap-manifest.json`（`when` = `2026-11-16T16:32:11.620Z`；`pack` = 业务方交付资源包路径；`rows` = 14 行替换前后指纹）。
- **代码指针一行未改** —— 本次换的是资产二进制，代码里的路径引用没有改动。
- 视觉规格与应用规则见口径文件 §2.5；**已知限制（极小尺寸存在感不足 / 矢量版待补）按「建议」登记，不阻塞发版**。

### 1.2 上游外链拦截落地 · D-09 已闭

- **配置默认无值**：`packages\openfilm\product.json` 的 `links` 段 **14 键全空** —— `site` / `account` / `docs` / `changelog` / `contributing` / `community.discordZh` / `community.discordEn` / `community.discussions` / `creator.handle` / `creator.rednote` / `creator.bilibili` / `creator.douyin` / `creator.instagram` / `creator.youtube`。**没有值 = 界面上不画**（不是空 `href`，也不是点了没反应的按钮），且**不再回退到上游地址**。
- **判定名单唯一存放处**：`packages\openfilm\studio\ui\src\lib\upstream-links.ts`，共**三类**：
  1. **域名** `openfilm.dev`（含子域名）；
  2. **账号** `github.com/openfilm`（路径按**整段**比，`openfilm-extra` 不算）；
  3. **共享主机上的上游地址** `discord.gg/dgk4MtNWFZ`（主机本身不是上游的，但那条地址是上游的）。
- **命中即整块不渲染** —— 作者名等纯文本保留，只是不出链。
- **探针实测（2026-12-03 本机复跑）**：`node qa\stage1\probe-upstream-links.mjs D:/HHAiStudio --json` → **exit 0**；`source.hits` = **0**；`artifact.hits` = **0**（`artifact.allowed` 中两处命中的字面量就是名单常量本身，属豁免）；`render` = **26 通过 / 0 失败**；`config` = **14 键全空**。
- **D-09 已闭** —— 品牌外链出口统一过同一份名单，判据与实现不得各写一份名单（口径文件 §2.8.1）。

### 1.3 上游服务商收缩

- **留在服务清单里的**：`openfilm` / `openai` / `google` / `openrouter` / `doubao` / `mozartai` / `local`（`packages\openfilm\studio\server\providers\index.mjs` 的导入清单）。
- **已移除的上游服务商**：`azure` / `brave` / `cartesia` / `elevenlabs` / `fal` / `groq` / `inworld` 等。
- **以断言固化**：`packages\openfilm\studio\server\get.test.mjs:133-136` ——「服务清单只说还剩下的那些」，并断言文本中**不出现** `ElevenLabs|fal.ai|Brave|Tavily|Keenable|Pexels|Pixabay|Azure|Groq|Inworld|Cartesia|MiMo`。

### 1.4 P0-4 视频种子纳入 `SEED_KINDS`

- 证据：`packages\openfilm\studio\ui\src\lib\canvas.ts:80` → `export const SEED_KINDS = ['image', 'sfx', 'music', 'video'] as const;`
- **视频与出图 / 音效 / 音乐一样收 `--seed`**；**配音不收**（服务端契约里没有这一项）。
- 归属：1.0.10 批次（提交 `7a35bc81`「local MOSS multi-reference, mask redraw and a 12 GB video frame cap」同批调整）。

### 1.5 P0-1 生成实测指标上屏

| 文件 | 作用 |
|---|---|
| `packages\openfilm\studio\ui\src\lib\gen-metrics.ts` | 纯函数：耗时格式化、冷启动判定、缓存命中判定、概览 |
| `packages\openfilm\studio\ui\src\components\settings\GenMetricsSection.tsx` | 设置页「生成实测」区块 |
| `packages\openfilm\studio\ui\src\components\settings\PerformanceSection.tsx` | 设置页性能区块 |

- 数据来自服务端已有的 `/api/local-image/metrics`。
- **服务端还没给的字段一律显示缺失，不猜、不用旧字段凑**；出图与视频分行统计；**命中缓存的那次不算一次生成**，不计「0 秒极速生成」。

### 1.6 音频工作台前端新线

- **新增组件族**：`packages\openfilm\studio\ui\src\components\library\audio\`
  —— `AudioWorkbench.tsx`（主面板）、`AudioModelBar.tsx`、`AudioDropZone.tsx`、`AudioPeakWave.tsx`、`AudioPreview.tsx`、`AudioResultList.tsx`、`AudioClipDialog.tsx`、`InsertToolbar.tsx`、`MyVoices.tsx`、`OnlineMusicPanel.tsx`、`RadioPills.tsx`。
- 归属：提交 `8b9df829`（FX effects 那条线）与 `d742fd0c`（1.0.1：`smoother Studio, manifest-driven TTS models, white-on-black taskbar icon`）。
- **服务端接口未接入的档位显示「尚未接入」文案，不做假请求** —— 不发打不通的请求、不假装成功。
- ⚠️ 本机音频能力的**三态口径不变**（代码已实现 ≠ 实测跑通 ≠ 可对用户分发），见口径文件 §2.6；对外表述统一为「本机完成、不上传素材、无需订阅，首次使用需下载所选模型/引擎，之后全程离线运行」，**不得写「开箱即用」**。

### 1.7 版本号迭代到 1.0.10（三包一致）

| 包 | 文件 | 版本 |
|---|---|---|
| `@openfilm/desktop` | `apps\desktop\package.json` | **1.0.10** |
| `openfilm` | `packages\openfilm\package.json` | **1.0.10** |
| `@openfilm/shared` | `packages\shared\package.json` | **1.0.10** |

- **版本号演进**：0.3.2 → 0.4.0（2026-11-18）→ **1.0.10**（shared/desktop 2026-12-01 14:32、openfilm 2026-12-03 00:06）→ 1.0.11（在途）。
- **三包版本必须一致**；提交 `ef4e77e0`（`chore(1.0.10): version 1.0.10`）。
- ⚠️ **改版本号不必动 lockfile** —— `release.mjs` 的 lockfile 一致性断言比的是**依赖包版本**，不是应用自身版本号。

### 1.8 正式包未签名 + 人工分发

- **未签名**（`Get-AuthenticodeSignature` → `NotSigned`）。业务方 2026-11-18 决策：**不采购代码签名证书**（决定不买，不是待采购）；`--sign` / `--sign-pass`（及 `WIN_CSC_LINK` / `CSC_KEY_PASSWORD`）**留作备用**，将来拿到证书可直接用。
- **无自动更新**：`feed: none`，产物内无 `app-update.yml` / `latest.yml`；更新模块与菜单更新入口已下线（i18n 词条保留不删，只是不再渲染）。
- **分发方式 = 人工分发**：人工发新安装包 → 用户手动下载 → 覆盖安装。详见口径文件 §11.3 与 `docs\RELEASE-DISTRIBUTION-PLAN-2026-11-18.md`。
- **对外文案的 SmartScreen 处理见 §8（可直接复制）**。

---

## 2. 产物

| 项 | 值 |
|---|---|
| 文件 | `D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe` |
| 大小 | **950,100,170 字节**（约 906.2 MiB）—— **当前实测值（2026-12-02 14:16 产出）** |
| 版本 | **1.0.10**（三包一致，见 §1.7） |
| SHA256 | **`7E1DD40DD6024D971944923A3121DA646EC2684C4C743FC5906B9B1DA27AD91A`**（2026-12-03 产品文档本机实测） |
| 安装目录 | `%LOCALAPPDATA%\Programs\HHAIStudio` |
| 更新源 | **无 —— 本版不含自动更新**（`feed: none`，产物内无 `app-update.yml` / `latest.yml`）。**更新策略 = 人工分发** |
| 签名 | **未签名**（`Get-AuthenticodeSignature` → `NotSigned`）；签名开关保留备用 |
| 随包迁移入口 | `tools\migrate\`（脚本 + 一键运行 + 中文说明），见 §4 第 5 步 |

> 校验命令（可直接复制）：
> ```powershell
> Get-FileHash 'D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe' -Algorithm SHA256
> ```
> **指纹维护原则**：上表是**当前实测值**；**下次重建后指纹一定会变** → **届时以新实测值回填本节**，旧值转「历史留档（已作废）」并注明作废原因。**不预写未来指纹。**

### 2.1 版本与包序列（**正式位 vs 候选件，勿混**）

| 版本 | 状态 | 产物 | 字节数 | 日期 |
|---|---|---|---|---|
| **0.3.2** | **历史版本**（已被取代，结论不继承） | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（不可变副本，同哈希） | 313,600,554 | 2026-11-17 05:06:00 |
| **0.4.0** | ⚠️ **候选件 —— 不是当前正式位** | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.4.0-f2ee03a3.exe` | 674,929,422 | 2026-11-18 13:04:39 |
| **1.0.10** | ✅ **当前正式位** | `apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe` | **950,100,170** | **2026-12-02 14:16** |
| **1.0.11（代号「Mozart AI」）** | ⏳ **在途，未发版** | — | — | commit `a18d2078` |

- **候选件 ≠ 正式位**：`artifacts\` 下的 `0.4.0-f2ee03a3.exe` 是**构建产物留档**，用于比对与追溯；**对外分发一律以 1.0.10 为准**。
- 1.0.10 之后的最新提交为 `2a9997c5`（timeline 无缝 seek）。

### 2.2 包体构成（Chief 实测 win-unpacked Top）

| 构成 | 体积 |
|---|---|
| electron | 235.4 MB |
| chromium-headless-shell | 193.6 MB |
| ffmpeg / ffprobe | 200.8 MB |
| app.asar | 106.9 MB |
| audiocpp_cli | 82.3 MB |
| 模型合计 | **约 630 MB**（moss-tts 184.4 / whisper-small decoder 149.5 / whisper-small encoder 88 / e5 112.8 / birefnet 93.9） |

> 📌 **模型随包是刻意的离线可用设计，不是体积泄漏** —— 这是「本机完成、不上传素材、无需订阅、下载后全程离线运行」这条线的落地形态。**对外与对内一律按这个口径表述。**
> ✅ **非本平台原生库已闭** —— 剔除逻辑已落地为构建期门禁（见 §5.2）—— 那是**另一个问题**，不得与「模型随包」混为一谈。
> ⚠️ **现有正式包（2026-12-02 14:16）里还带着它们**：剔除是在打包时对 stage 做的，**必须重建正式包才生效**（重建口径见 §7）。

---

## 3. 与上游并存的关键事实

| 维度 | 上游 OpenFilm | 本版 HHAIStudio |
|---|---|---|
| 安装目录 | `%LOCALAPPDATA%\Programs\OpenFilm` | `%LOCALAPPDATA%\Programs\HHAIStudio` |
| 窗口标题 | OpenFilm | `HHAIStudio`（开发构建为 `HHAIStudio Dev`） |
| 监听端口 | 4747 | **4748**（dev 4757 / preview 4777 / bench 4767 为开发期 flavor，不随正式包分发） |
| 数据目录 | `~\.openfilm`、`~\Videos\OpenFilm\Projects` | `~\.hhai-studio`（`studioHome` / `sharedHome` / `projects` / `Saved` / 导出） |
| 打包标识 | `dev.openfilm.desktop` | `dev.hhai.studio` |
| 更新源 | openfilm.dev | **无** |

- **两套可同时安装、同时运行、互不干扰**（上游 4747 与本版 4748 不同口；运行锁与 `prefs.json` 各持一份）。
- 📌 **双应用并存是已接受场景，不是缺陷**：**业务方 2026-11-18 拍板撤销 G-2**（旧 appId 清理）—— 产品定位改为「不依赖、不读取、不检测上游 OpenFilm」，`installer.nsh` 不再检测 / 清理上游 OpenFilm。**已装上游的机器上会同时存在两个应用，这是已接受的结果。**

---

## 4. 怎么验证（安装后 5 步）

```bat
:: 1) 安装（未签名：SmartScreen 选「更多信息 → 仍要运行」；静默安装见下方 /D= 注意事项）
D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe

:: 1b) 静默安装（务必显式指定目标路径，/D= 必须是最后一个参数、且不加引号）
D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-v1.0.10-setup.exe /S /D=%LOCALAPPDATA%\Programs\HHAIStudio

:: 2) 启动后确认端口（应为 4748；上游 4747 不应有监听）
curl.exe -s http://127.0.0.1:4748/api/health

:: 3) 确认数据目录落在 ~\ .hhai-studio，不碰上游 ~\ .openfilm
type %USERPROFILE%\.hhai-studio\run.json
dir %USERPROFILE%\.hhai-studio

:: 4) CLI 连通性（应显示 Studio 1.0.10 at http://127.0.0.1:4748、Data ~\ .hhai-studio）
D:\HHAiStudio\openfilm.cmd doctor

:: 5) 迁移入口随包可用（先完全退出 HHAIStudio）
"%LOCALAPPDATA%\Programs\HHAIStudio\tools\migrate\迁移上游数据.cmd"
```

> ⚠️ **端口 4748 只有正式包才生效**：本机 `pnpm start` 走的是 dev flavor 4757，不要用开发模式验证端口。
> ⚠️ **静默安装必须显式带 `/D=<目标路径>`**（发布方法论，务必沿用）—— NSIS 静默安装会**沿用注册表里记忆的旧安装目录**，「装没装到目标路径」会**静默错位**且**退出码仍是 0**；`/D=` 必须是**最后一个参数、且不加引号**。
> ⚠️ **迁移 `.cmd` 结尾有 `pause`** → 非交互调用必须 `cmd /c … < nul`，否则挂死。

### 4.1 第 6 步：图标核对 = R1

安装后逐位核对 **六个展示位**是否都是 R1「黑底白波形」：安装包 / 应用 EXE 图标、桌面快捷方式图标、资源管理器列表图标、任务栏图标、窗口图标、应用内展示位。

> 字节级证据：`apps\desktop\build\_icon-backup-r0\_icon-swap-manifest.json`（14 行替换前后指纹）。⚠️ **门禁绿 ≠ 产物里就是新图标**：门禁 1.9 判的是**仓库侧**一致性，产物侧必须重建正式包并复验这一条，两者缺一不可。

---

## 5. 分发前的阻断项与已知问题

> 📌 **发版放行的权威清单是 `docs\RELEASE-CHECKLIST.md` §0.1「发版前必办」**；本节只登记**阻断项、已知问题与待办**，两处状态不一致时以清单为准。

| # | 项 | 影响 | 责任 | 状态 |
|---|---|---|---|---|
| **PKG-2** | **非本平台原生库** | Windows 包里带着**别的平台**（darwin / linux）与**别的 CPU**（win32/arm64、ia32）的原生库，用不到但占体积 | 运维（**Chief 已代为落地**） | ✅ **代码已闭** —— 剔除已做成构建期门禁（`apps\desktop\scripts\prune-foreign-native.mjs` + `verify-pruned-stage.mjs`），实测剔 **9 项 / 249,082,787 B ≈ 237.5 MB**；⏳ **待重建正式包后复验**（现包仍是 12-02 的旧产物）。逐条见 §5.2 |
| **LOCALE-2** | **i18n 非中文词包缺 403 键** | es / ja / ko 三包词条少于 en / zh-CN；**对外只有简体中文**，不影响交付 | 前端 | ⏳ **P2 待办**；对应门禁已由 FAIL **降为 WARN**（理由与恢复条件见 §6） |
| **G-2** | **旧 appId 清理** | ⏔ **已撤销**（业务方 2026-11-18 拍板）：**双应用并存为已接受场景**，`installer.nsh` 不再检测 / 清理上游 OpenFilm | 业务方（已拍板） | ✅ **已接受**，不再计入阻断 |
| ~~**P1**~~ | ~~自有更新地址 / 自建更新服务~~ | ✅ **已取消 —— 业务方 2026-11-18 决策：不建自有更新服务**。取消后行为：正式构建**不带任何更新源**（`feed: none`），**更新模块与 `--feed` 开关已移除**（但**保留 `assertNoUpstreamFeed` 硬拦**），`publish` 固定 `'never'`，菜单更新入口下线（i18n 词条保留不删）；**更新 = 人工分发，应用永不自动更新** | — | ✅ **已闭**，不再计入阻断 |
| ~~**P2**~~ | ~~Windows 代码签名证书~~ | ✅ **已取消 —— 业务方 2026-11-18 决策：不采购证书**。取消后行为：安装包**保持不签名**，签名开关保留备用；**已接受的代价**：SmartScreen 首次运行必拦（处置见 §5.1 与 §8） | — | ✅ **已闭**，不再计入阻断 |
| **QA-1** | **v1.0.10 的实机验收结论** | 0.3.2 包的 D1~D8 + G-2 实机结论**不继承**到 1.0.10；本轮未取得 1.0.10 的实机报告 | 测试工程师 | ⏳ **待 QA 给出**（**不得把 0.3.2 的结论套到 1.0.10 上**） |
| **1.0.11** | **「Mozart AI」在途** | commit `a18d2078`；**1.0.10 之后尚未产出正式包**，本版不含该改动 | 全员 | ⏳ 在途（1.0.10 之后的最新提交 `2a9997c5` = timeline 无缝 seek） |

### 5.1 面向使用者的已知问题

| 现象 | 说明 | 你可以怎么做 |
|---|---|---|
| **安装时 Windows SmartScreen 可能拦截** | 本版安装包**未做代码签名**（业务方 2026-11-18 决策：**不采购**证书，不是漏做），Windows 会显示「Windows 已保护你的电脑」并提示发布者为**未知发布者** | 点「更多信息」→「仍要运行」；或静默安装 `HHAIStudio-v1.0.10-setup.exe /S /D=%LOCALAPPDATA%\Programs\HHAIStudio`（⚠️ **`/D=` 必须显式给目标路径**且必须是最后一个参数、不加引号） |
| **本产品不含自动更新** | **本版没有更新通道、没有更新源**（产物内无 `app-update.yml` / `latest.yml`；更新模块与菜单里的「检查更新」入口已下线）→ **应用不查更新、也永远不会自动更新**。这是**已定的产品策略**，不是缺陷 | 新版本发布后**手动下载新安装包、覆盖安装**即可；**已有设置、项目与数据都不会丢**（数据目录 `~\.hhai-studio` 不随安装包替换） |
| **部分本机音频能力需先下载模型或引擎** | 抠图（BiRefNet Lite）需下载模型（约 114 MB）；AI 音乐 / 音效需本机引擎（82 MB + CUDA 约 1.9 GB）与数 GB 权重 | 首次使用前按设置页「本地服务」下载对应模型 / 引擎，之后**全程离线运行** |
| **账号与余额在云端服务方** | 界面上的「HHAIStudio 账号 / 余额」当前由云端服务方提供，登录与充值会跳转到服务方页面 | 属过渡期安排，功能正常可用；服务迁移完成后随之切换（口径 §2.4 / §3） |

### 5.2 非本平台原生库（**代码已闭，待重建复验**）

**剔除已落地为构建期门禁**（2026-12-03，Chief 代运维落地）。根因不是「装多了」，而是**几个 npm 包把所有平台的二进制装在同一个包里**，`npm install` 不按目标平台筛选，electron-builder 只是照抄 stage：

| 包 | 它怎么挑自己的那一份 | 剔掉的部分 |
|---|---|---|
| `onnxruntime-node` | `lib\binding.js` require `../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node` —— **只会用一份** | `bin/napi-v6/darwin`、`bin/napi-v6/linux`、`bin/napi-v6/win32/arm64` |
| `7zip-bin` | `index.js` 取 `<win\|mac\|linux>/${process.arch}/7za` | `linux/`、`mac/`、`win/ia32/` |
| `@earendil-works/pi-tui` | `native/<平台>/prebuilds/<平台>-<CPU>` | `native/linux`、`native/darwin`、`native/win32/prebuilds/win32-arm64` |

**实测（2026-12-03，本机对真实 stage `apps\desktop\.release\win-x64\app` 执行）**：

| 落点 | 大小 | 理由 |
|---|---|---|
| `node_modules/onnxruntime-node/bin/napi-v6/darwin` | 90,986,632 B（86.8 MB） | 别的操作系统 |
| `node_modules/onnxruntime-node/bin/napi-v6/linux` | 73,890,576 B（70.5 MB） | 别的操作系统 |
| `node_modules/onnxruntime-node/bin/napi-v6/win32/arm64` | 74,070,320 B（70.6 MB） | 别的 CPU |
| `node_modules/7zip-bin/linux` | 5,258,908 B（5.0 MB） | 别的操作系统 |
| `node_modules/7zip-bin/mac` | 3,930,096 B（3.8 MB） | 别的操作系统 |
| `node_modules/7zip-bin/win/ia32` | 739,840 B（0.7 MB） | 别的 CPU |
| `node_modules/@earendil-works/pi-tui/native/linux` | 101,604 B（99.2 KB） | 别的操作系统 |
| `node_modules/@earendil-works/pi-tui/native/darwin` | 83,299 B（81.3 KB） | 别的操作系统 |
| `node_modules/@earendil-works/pi-tui/native/win32/prebuilds/win32-arm64` | 9,216 B（9.0 KB） | 别的 CPU |
| **合计 9 项** | **249,082,787 B ≈ 237.5 MB** | 其中「别的操作系统」约 166.2 MB，「同平台另一 CPU」约 71.4 MB |

- ⚠️ **更正前一版说明的两处口径**：
  1. **quickjs-wasi 的 5 个 `.so` 不是「非本平台原生库」，不能删** —— 它们的文件头是 `00 61 73 6d`，是 **WebAssembly 模块，与平台无关**（删了会坏掉 quickjs 扩展）。上一版把它们列进待剔除清单是错的，本次实现已把它们排除在删除规则之外，并纳入「必须还在」的校验。
  2. 总量不是「约 132 MB」：那是**只数了 darwin/linux 四个文件的旧估**。全量（按包自己的目录约定逐目录清点）是 **237.5 MB**，含 win32/arm64 与 ia32 这两项「同平台另一 CPU」。
- **代码位置**：`apps\desktop\scripts\prune-foreign-native.mjs`（剔除 + 复扫门禁）、`apps\desktop\scripts\verify-pruned-stage.mjs`（剔完必须还能加载）、`apps\desktop\scripts\prune-foreign-native.test.mjs`（6 条单测）。接入点在 `apps\desktop\scripts\release.mjs`：剔在 **pack-audit 之前**（审计报告反映最终体积），剔完写 `<指纹>-prune-foreign-native.txt` 到 `.release\artifacts\`。
- **门禁是硬的**：剔完按**文件头**（PE / ELF / Mach-O / WASM）复扫 stage 与 runtime，还有别的平台的原生库就**停构建**；再把剩下那一份真加载一遍（onnxruntime 原生绑定、7za 路径、WASM 扩展、pi-tui 预编译），加载不了也**停构建**。
- **源码树一个字节没动**（剔的是 stage，下次 `npm install` 重新装齐，可回滚）。
- ⏳ **待重建**：现正式包（12-02 14:16）里仍带着这些库，**重建后才生效**；重建后请复验 §5.2 的数字与 `win-unpacked` 体积。

---

## 6. 本版验收结论

- **上游外链探针（本机 2026-12-03 实跑）**：`node qa\stage1\probe-upstream-links.mjs D:/HHAiStudio --json` → **exit 0**；`source.hits` = **0**；`artifact.hits` = **0**（`artifact.allowed` 两处命中的字面量即名单常量本身，属豁免）；`render` = **26 通过 / 0 失败**；`config` = **14 键全空**。**D-09 已闭。**
- **图标一致性**：14 处落点已换 R1，切换清单与备份齐备（§1.1）；⚠️ **门禁 1.9 判的是仓库侧**，产物侧仍须按 §4.1 复验。
- **locale 门禁降级说明（带理由与恢复条件）** —— 「五包词条一样多」**由 FAIL 降为 WARN**：
  - **理由**：R-LOCALE-01 第 1 条实质「源码词包不删」已 PASS，且**对外只有简体中文**、i18n 有 en fallback，**不会露出原始 key**；
  - **恢复条件**：**补齐 403 键后升回 FAIL**；
  - **缺口列 P2**（见 §5 的 LOCALE-2）。
- ⚠️ **门禁硬阻断一条都没有放宽**：1.9 R1 图标一致性（**基准缺失即 FAIL**）、1.7 显示文本 0 残留 **FAIL** + 标识符 **WARN**、1.3.11 appId 同源、1.5、g2 `$OldId/$NewId` 语义、`assertNoUpstreamFeed` 与 `verifyWindowsSignatures`、门禁 **exit 1 规则** —— **不为让门禁变绿而放宽判据**；任何降级都带理由与恢复条件（本文只登记了 locale 一条）。
- **口径 ③ 内部技术标识符**（`openfilm-*` 内部标识、CLI 命令名、npm 包名、provider id、存储路径）**有意保留，不算品牌残留**。
- ⚠️ **v1.0.10 的实机验收结论待 QA 给出**（见 §5 的 QA-1）：**0.3.2 包的 D1~D8 + G-2 结论不继承**。

---

## 7. 口径与后续

- 命名与品牌口径以 `docs\brand-scope\BRANDING-SCOPE.md`（**v6**，含 **§11 版本与包序列与发版策略**）为准；本文不重复。
- **分发策略**（业务方 2026-11-18 拍板）：**P1 取消**（不建自有更新服务、**本版不含自动更新**、`--feed` 开关已移除、`assertNoUpstreamFeed` 硬拦保留）+ **P2 取消**（**不采购证书、安装包保持未签名**、签名开关保留备用）+ **人工分发** + **i18n 词条一律不删**（保持可逆）+ **G-2 撤销**（双应用并存为已接受场景）。**分发操作序列见 `docs\RELEASE-DISTRIBUTION-PLAN-2026-11-18.md`。**
- **对外语言策略 R-LOCALE-01**：对外安装包与应用**只保留简体中文**；源码五语言词包**一律不删**（保持可逆），**打包只带 zh-CN**；门禁语言检查拆成「源码词包 0 品牌残留」与「产物只含 zh-CN」两条。
- **本机音频能力的三态口径不变**（代码已实现 ≠ 实测跑通 ≠ 可对用户分发），对外表述统一为「本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，之后全程离线运行」——**不得写「开箱即用」「完全无需下载」**。
- **「服务解耦」子项仍为暂缓**：本期不提供自建账号 / 自有余额 / 自有模型网关。
- 下一版 **1.0.11「Mozart AI」在途**（commit `a18d2078`）；1.0.10 之后最新提交 `2a9997c5`（timeline 无缝 seek）。

---

## 8. 对外文案（**可直接复制给客户**）

> 以下段落可直接复制使用（面向最终用户，不含内部术语）。

```
HHAIStudio 1.0.10 安装说明

一、关于安装包未做代码签名
本安装包未做代码签名（未购买代码签名证书），因此 Windows SmartScreen 会在首次打开时提示
「Windows 已保护你的电脑」，并显示发布者为「未知发布者」。这是未签名安装包的正常提示，
不是病毒或安装错误。

处理办法：在提示窗口点击「更多信息」→「仍要运行」，即可正常安装并使用 HHAIStudio。
提示只会在首次打开时出现。

二、关于自动更新
本产品不含自动更新功能，也不会自动下载或安装新版本。发布新版本时，我们会提供新的安装包，
您手动下载后覆盖安装即可。覆盖安装不会影响您已有的设置、项目与数据。
```

> ⚠️ **不得写「一键自动更新」「已签名 / 可信发布者」**一类与事实不符的表述（无自动更新、包未签名均为已定策略）。
