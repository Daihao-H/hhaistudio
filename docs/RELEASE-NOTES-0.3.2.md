# HHAIStudio 0.3.2 发布说明（Windows 首个正式包 · 本机产出）

> 性质：发布说明（面向使用者 / 运维 / 发版负责人）
> 记录人：产品文档（bot_feb1ff1d6af3） ｜ 时间：2026-11-17 08:1x（指纹与结论已回填至**当前唯一有效包 EF99E4A3**）
> 依据：`docs\brand-scope\BRANDING-SCOPE.md`（v6）｜ `qa\stage1\ACCEPTANCE.md` §2.5 ｜ `部署说明.md` §0.3 ｜ `docs\RELEASE-CHECKLIST.md`
> **状态：可安装、可内部试用；⚠️ 正式对外分发前仍有阻断未清（P1 更新地址 / P2 签名 / G-2 真实上游机器 W4 / P0-1 备份随包出厂 / P0-2 品牌外链残留 / **PKG-1 本版尚未重建**），逐条见 §5；发版放行清单见 `docs\RELEASE-CHECKLIST.md` §0.1「发版前必办（8 条）」**

---

## 1. 这一版是什么

- HHAIStudio 的**首个 Windows 正式安装包**（release 渠道），由 `D:\HHAiStudio` 基座源码构建。
- **品牌已全面白标化**：用户可见的 OpenFilm 字样（含云服务 / 账号 / 余额 / 模型 / 素材库 / 技能等语义）全部改为 HHAIStudio（i18n 105 处 + 代码层文案，门禁复验 0 残留）。
- **与上游 OpenFilm 完全隔离**：数据目录、端口、运行锁、打包标识、更新源全部独立，**不查上游更新、不碰上游数据**。
- **品牌图标已整体替换为 R1「波形剪切版」**（业务方 2026-11-16 17:03 定版）：**安装包图标 / 应用内 Logo / 窗口图标 / favicon** 统一为「黑底圆角方板 + 纯白音频波形（偏右斜切口切断并错位，断口上方一个白点作 AI 落点）」。规格见口径文件 §2.5。
  - ✅ **正式包已按新图标重建并通过 D1~D8 实机复核** —— 当前有效包重建于 **2026-11-17 05:06:00**（含 G-2 旧版清理接线），指纹见 §2；测试工程师对新产物**整条重跑 D1~D8 + G-2 全部通过**（2026-11-17 07:30~08:0x），D8 = 安装包 EXE 图标 / 桌面快捷方式 / 资源管理器列表 / 任务栏 / 窗口 / 应用内 15px 展示位**逐位核对均为 R1**。
  - ⚠️ 已知限制（**建议，不阻塞发版**）：波形垂直方向只占板高约 **36%**，缩到 **16–32px** 时显空、存在感弱（**48px 以上正常**；D8 实测 15px 位白波形前景仅约 4.9% 像素）；**48px 以下**斜切口语义丢失。若要在小尺寸保持存在感，需**业务方另出一版「波形垂直占比约 60%」的小尺寸专用图**（团队不得自行重绘）。
  - ℹ️ **当前仅有位图**（`.ico` + PNG），**矢量版待补**；`docs\logo-light.svg` / `docs\logo-dark.svg` 仍是旧「胶片 H 标 / OpenFilm 字标」，待替换。

## 2. 产物

| 项 | 值 |
|---|---|
| 文件 | `D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` |
| 大小 | **313,600,554 字节**（约 299.1 MiB）—— **当前实测值（2026-11-17 05:06:00 产出 · R1 图标版 + G-2 旧版清理接线）** |
| 版本 | 0.3.2 |
| SHA256 | **`EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`**（产品文档 2026-11-17 08:1x 独立复核，与测试工程师实跑复核一致；构建时间戳 2026-11-17 05:06:00 本地 / 2026-11-16 21:06:00 UTC） |
| 不可变副本 | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe`（**同哈希**，防下次重建覆盖同名路径导致指纹丢失）+ 旁注 `…-0.3.2-r1icon-g2.sha256.txt` + 构建环境留档 `…-r1icon-g2-EF99E4A3.build-env-20261117-075559.md` |
| 历史留档（已作废） | **四版，全部作废、结论一律不继承**（作废原因统一为：**包被重建覆盖，同路径被覆盖、磁盘不留旧包**）：① **313,598,820 字节 / `26181ABF…DF238`**（2026-11-17 00:48:41 · R1 图标版）② **313,744,499 字节 / `980C0A0D…EB775`**（19:53 旧图标版）③ **313,600,215 字节 / `B136385B…`**（更早）④ **313,270,309 字节 / `384F88A5…`**（更早） |
| 安装目录 | `%LOCALAPPDATA%\Programs\HHAIStudio` |
| 随包迁移入口 | `tools\migrate\`（`迁移上游数据.cmd` / `迁移上游数据.md` / `migrate-t1.mjs` / 两个迁移脚本），见 §4.1 |
| 更新源 | **无**（`feed: none`，产物内无 `app-update.yml` / `latest.yml` → 应用不查更新） |
| 签名 | **未签名**（`Get-AuthenticodeSignature` → `NotSigned`） |
| 随包运行库 | ffmpeg **9.0.2-essentials_build**（钉住的 sha256 未变）；chromium headless shell 1228；winldd 1007 |

> 校验命令（可直接复制）：
> ```powershell
> Get-FileHash 'D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe' -Algorithm SHA256
> ```
> **指纹维护原则**：上表是**当前实测值**；**下次重建后指纹一定会变**（P1 自有更新地址 `--feed` 与 P2 签名必然带来一次重建，届时还可能顺带把版本号定为 0.4.0）—— **届时以新实测值回填本节，旧值转「历史留档（已作废）」并注明作废原因**。
> ⚠️ **本节指纹 = 当前唯一有效包 `EF99E4A3…EDC14D`（2026-11-17 05:06:00），本轮（2026-11-18）尚未重建、指纹未变。** 该包**不含** v0.4 批次与 P3 批次的任何改动（音效库 / 语义检索 / 框选匹配等）。**重建前不得据本文对外分发。**
> **图标核验留痕**：核验报告 `apps\desktop\.release\verify-r1-icons-report.txt`（应用 exe / 安装器 / NSIS 卸载器三处 RT_ICON 各 **7/7** 逐字节等于 `build\icon.ico`，旧标 **0** 残留）；证据图 `apps\desktop\.release\icon-evidence\*.png`（三处提取的最大尺寸图标，各 25,291 B、哈希一致）。

## 3. 与上游并存的关键事实

| 维度 | 上游 OpenFilm | 本版 HHAIStudio |
|---|---|---|
| 安装目录 | `%LOCALAPPDATA%\Programs\OpenFilm` | `%LOCALAPPDATA%\Programs\HHAIStudio` |
| 窗口标题 | OpenFilm | `HHAIStudio`（开发构建为 `HHAIStudio Dev`） |
| 监听端口 | 4747 | **4748**（dev 4757 / preview 4777 / bench 4767 均为开发期 flavor，不随正式包分发） |
| 数据目录 | `~\.openfilm`、`~\Videos\OpenFilm\Projects` | `~\.hhai-studio`（`studioHome` / `sharedHome` / `projects` / `Saved` / 导出） |
| 打包标识 | `dev.openfilm.desktop` | `dev.hhai.studio` |
| 更新源 | openfilm.dev | **无** |

**两套可同时安装、同时运行、互不干扰**（上游 4747 与本版 4748 不同口；运行锁与 `prefs.json` 各持一份）。

## 4. 怎么验证（安装后 4 步）

```bat
:: 1) 安装（未签名：SmartScreen 选「更多信息 → 仍要运行」；静默安装见下方 /D= 注意事项）
D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe

:: 1b) 静默安装（务必显式指定目标路径，/D= 必须是最后一个参数、且不加引号）
D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe /S /D=%LOCALAPPDATA%\Programs\HHAIStudio

:: 2) 启动后确认端口（应为 4748；上游 4747 不应有监听）
curl.exe -s http://127.0.0.1:4748/api/health

:: 3) 确认数据目录落在 ~\ .hhai-studio，不碰上游 ~\ .openfilm
type %USERPROFILE%\.hhai-studio\run.json
dir %USERPROFILE%\.hhai-studio

:: 4) CLI 连通性（应显示 Studio 0.3.2 at http://127.0.0.1:4748、Data ~\ .hhai-studio）
D:\HHAiStudio\openfilm.cmd doctor
```

> ⚠️ 端口 4748 **只有正式包才生效**：本机 `pnpm start` 走的是 dev flavor 4757，不要用开发模式验证端口。

> ⚠️ **静默安装必须显式带 `/D=<目标路径>`**（发布方法论，务必沿用）—— NSIS 静默安装会**沿用注册表里记忆的旧安装目录**，而不是装到你以为的路径：**「装没装到目标路径」会静默错位**，且**退出码仍是 0、不报错**（QA 首次静默安装就撞到旧测试副本 `D:\qa-hhai-test\HHAIStudio`）。`/D=` 必须是**最后一个参数、且不加引号**（NSIS 约定）。本轮处置：先卸载旧测试副本，再以 `/D=` 重装到标准路径（exit 0 / 18.2 s）。

### 4.1 第 5 步：迁移入口随包可用

安装后在安装目录里有一个**双击即可运行**的迁移入口，用来把上游 OpenFilm 的既有数据搬进 HHAIStudio 自己的目录：

```bat
:: 5) 迁移入口（先完全退出 HHAIStudio）
"%LOCALAPPDATA%\Programs\HHAIStudio\tools\migrate\迁移上游数据.cmd"
```

- 流程：打印待迁清单 → 输入 `YES` 执行 → 打印摘要；`--dry-run` 只看清单、`--yes` 不询问直接执行。
- 安全承诺：**只复制不删源**、**不覆盖同名项目**、**可重复运行**；每次执行写 manifest 到 `~\.hhai-studio\migration\<时间戳>\manifest.jsonl`，可据此回滚。
- 不迁账号凭据（在新应用里重新登录）与运行锁；项目 / 设置 / 导出 / Saved / 素材库缓存都落到 `~\.hhai-studio`。
- 完整说明见同目录的 `迁移上游数据.md`，以及 `D:\HHAiStudio\部署说明.md` §0.4。

> 随包布局实测：打包输出 `out\win-unpacked\tools\migrate\` 五件齐全；入口以打包 app 自身当 Node 运行，用户无需另装 Node。

### 4.2 第 6 步：图标核对 = R1（发布前必做，**门禁绿 ≠ 产物里是新图标**）

安装后逐位核对 **六个展示位**是否都是 R1「黑底白波形」：

| 展示位 | 怎么看 |
|---|---|
| 安装包 / 应用 EXE 图标 | 资源管理器里 `HHAIStudio.exe` 的列表图标；`icon-evidence\exe-icon-largest.png` 为字节级取证图 |
| 桌面快捷方式图标 | 桌面上的 HHAIStudio 快捷方式 |
| 资源管理器列表图标 | 安装目录内 `HHAIStudio.exe` |
| 任务栏图标 | 运行中的任务栏按钮 |
| 窗口图标 | 应用窗口左上角 |
| 应用内 15px 展示位 | 应用菜单里的 `<BrandLogo size={15} />` 实际渲染位 |

> 字节级证据：核验报告 `apps\desktop\.release\verify-r1-icons-report.txt` —— 应用 exe / 安装器 / NSIS 卸载器三处 **RT_ICON 各 7/7 条目逐字节等于 `build\icon.ico`**（exe 多出图像 0 个），`app.asar` 内**无 .ico、无旧标残留**；证据图 `apps\desktop\.release\icon-evidence\*.png`（三处提取的最大尺寸图标，各 25,291 B、哈希一致）。

---

## 5. 分发前的阻断项与已知问题

> 📌 **发版放行的权威清单是 `docs\RELEASE-CHECKLIST.md` §0.1「发版前必办（8 条）」**（2026-11-18 更新）；本节只登记**阻断项与已知问题**，两处状态不一致时以清单为准。
> 📌 **本轮（2026-11-18）尚未重建正式包，指纹仍为 `EF99E4A3…EDC14D`（2026-11-17 05:06:00）**；该包**不含** v0.4 / P3 改动。

| # | 项 | 影响 | 责任 | 状态 |
|---|---|---|---|---|
| **P1** | **自有更新地址未定** | 本产物不含更新源，**正式分发前必须用 `--feed=https://<自有更新服务>/desktop` 重建**（`--official` 被代码层硬拦） | @Chief / 业务方 | ⛔ 阻断 |
| **P2** | **Windows 包未签名** | SmartScreen 首次拦截；`electron-updater` 在 `app-update.yml` 出现 `publisherName` 后才校验签名 → **静默更新必须有证书** | 运维 + 业务方 | ⛔ 阻断（静默更新场景） |
| **P3** | 上游外链（ADV-08B） | **「下载桌面版」回落上游官网 —— 已闭合**（server 端按自有安装包地址构造下载链接，`HHAIStudio-Setup-x64.exe` / `HHAIStudio-arm64.dmg`；无自有安装包时 `available=false` 且不开浏览器）；**设置内上游外链仍待换**：`SettingsModal.tsx:41`（`github.com/openfilm/examples`）、`:42`（`openfilm.dev`）、`lib\product-links.ts:5`（`openfilm.dev/docs/`） | 前端 | ⚠️ 下载入口已闭合；设置内 3 处待 HHAIStudio 官网 / 文档域名确定后替换 |
| **D-03** | CLI `--help` 显示上游路径文案 | **已闭合**：`packages\openfilm\bin\openfilm.mjs:40` / `:51` 的路径示例已改为 `~/.hhai-studio/Skills` 与 `~/.hhai-studio/skills-installed`；全文件已无任何指向旧目录的路径示例 | 后端 / 桌面端 | ✅ 已闭合 |
| **D-04** | 设置界面**可见**旧品牌域名 `openfilm.dev`（新登记 · 门禁盲区） | `studio\ui\src\lib\providers.ts:115` 的 `PROVIDER_SITES.openfilm = 'openfilm.dev'` 被三处渲染：`OpenFilmAgentDialog.tsx:62` 直接把 **“openfilm.dev” 作为可见文字**显示、`AgentsSection.tsx:438`「查看账户」按钮指向 `openfilm.dev/account`、`ProvidersSection.tsx:136` 服务商官网链接。1.7.1 按**大小写敏感**匹配 `OpenFilm`，全小写域名不命中 → 门禁漏检 | 前端 / 桌面端 | ✅ **判为有意保留**（2026-11-16 口径裁定）—— 这三处指向的是**用户此刻实际在用的上游服务真实地址**（口径 ③）：暂缓期账号入口与账户页必须可用，隐藏或改指向会让用户无法登录与付费，**不按漏做回补**。测试工程师已登记为 **ADV-15（WARN，不计入退出码）**；待自建服务上线后随契约 **C1 / C10** 一并替换。理由见 `qa\stage1\ACCEPTANCE.md` §3 专段与权威文件 §6。【**v04 变更注记（2026-11-17）**：**D-04 已于 v04 批次用户拍板 1（全线移除 OpenFilm 字样）作废**，设置页 3 处链接已由 U-203 全部移除；以上「判为有意保留」是 **2026-11-16 历史裁定事实**，仅为留痕，**不再作为现行结论**。以 `docs\brand-scope\BRANDING-SCOPE.md` §6 D-04 新条目为准】 |
| **G-4** | 迁移入口形态 | **已定**：随正式包附带可执行迁移入口（脚本 + 一键运行 + 中文说明）；**不做应用内引导 UI** | 运维 / 产品文档 | ✅ **已随包分发**（正式包 `tools\migrate\` 五件齐全，见 §4.1 第 5 步） |
| **R1-3** | **正式包以 R1 新图标重建**（品牌图标整体替换） | ✅ **已完成重建**（当前有效包 **2026-11-17 05:06:00 · EF99E4A3**；指纹见 §2）—— 安装包图标 / 应用内 Logo / 窗口图标 / favicon 均为 R1；图标字节级核验通过（exe / 安装器 / NSIS 卸载器三处 RT_ICON 各 7/7 等于 `build\icon.ico`，旧标 0 残留）；测试工程师对新产物整条重跑 **D1~D8 全通过**（含 D8 图标核对）。⚠️ **下次重建（P1 `--feed` + P2 签名）后指纹会变，须以新实测值回填 §2** | 桌面端开发 + 运维部署（✅ 已完成） |
| **G-2** | **旧 appId 清理（Windows 旧卸载项）** | ⚠️ **工程侧已闭 + 本机已自证；真实上游机器 W4 仍未闭** —— `apps\desktop\scripts\installer.nsh`（NSIS include → `release.mjs` 的 `nsis.include` → `customInit` 钩子，**在写任何新文件之前执行**）：QA 假旧态专项 `qa\g2\verify-g2-legacy-cleanup.ps1` 实跑 **14/14 全过**（三形态假旧态全检出、旧项静默卸掉、W4-1~W4-6 全 PASS、4748 已释放、机器无残留）。⚠️ **本机真实上游是 HKLM 全用户安装，而 G-2 按设计只扫 HKCU → 真实上游机器的 W4 必须另找一台装过上游 OpenFilm 的机器实跑**。认知留档：electron-builder 按 `UUID.v5(appId)` 命名卸载项（上游旧版真实键名 `67b1dd8f-25d8-58aa-a577-930beb76b02a`，按 appId 查不到），实现改为**扫 Uninstall 根按 DisplayName `OpenFilm` 匹配** | 运维部署（✅ 已完成） / @Chief（需提供真实上游机器跑 W4） |
| **OBS-G2-01** | 安装器预安装日志与守卫语义失真（**非行为风险**） | `installer.nsh` 里「新版自己的卸载项」守卫读键名 `dev.hhai.studio`，而 electron-builder 实际写的是 `UUID.v5(appId) = 3a001937-0365-5e5f-b76f-9e0bda403bae` → 该守卫**永不命中**、日志恒显示「a first install」。**行为仍安全**（旧项只按 4 个已知键 + DisplayName 前缀 `OpenFilm` 匹配，新条目 DisplayName 是 HHAIStudio 不会被误删） | @桌面端开发 订正（建议按 DisplayName 判定「是不是 HHAIStudio 自己」并让日志如实反映） |
| **R1-1** | 图标在极小尺寸（≤32px）存在感不足 | ⚠️ **建议，不阻塞发版** —— 波形垂直仅占板高约 36%，16–32px 显空（D8 实测 15px 位白波形前景约 4.9% 像素）；需**业务方另出一版「波形垂直占比约 60%」的小尺寸专用图**，**团队不得自行重绘**（口径文件 §6 R1-1 / §2.5） | 业务方 |
| **音频域** | **本地 AI 音频能力的就位状态**（本机能力线，**与服务解耦无关**） | 📌 **三态分列，不得混写**：**① 抠图**（BiRefNet Lite）—— 代码**已在正式包内**，但**模型约 114 MB 需下载**；**② 语义检索**（e5-small int8，384 维，纯 WASM）—— **模型约 139 MB，不随安装包发布、首用需下载**，之后可离线；**③ AI 音乐 / AI 音效** —— 服务端与面板**已实现**，但**依赖本机引擎（82 MB + CUDA 约 1.9 GB）与数 GB 权重**；**④ AI 语音复刻 / 文字转语音** —— **方案与实现进行中、权重未就位 → 本版对外文案不承诺该能力**（配音页签的「云端音色」仍可用）。对外表述统一为「**本机完成、不上传素材、无需订阅；首次使用需下载所选模型/引擎，之后全程离线运行**」——**不得写「开箱即用」「完全无需下载」**。⚠️ **不得把「全部本机」说过头**：对**发布库**的语义检索是**可选远端能力**，启用后**会把搜索词发往远端**（当前指向 `openfilng.dev/library`），**默认关闭**；「**我的音效**」走**本地 e5**，不发送搜索词。口径见 `docs\brand-scope\BRANDING-SCOPE.md` §2.6，发版前置见 `docs\RELEASE-CHECKLIST.md` §12（A-5 / A-7） | 产品文档 / 运维 | ⚠️ **须在发版说明中写清**（清单 A-5、A-7）；**三项发版前置待业务方拍板**：模型下载源域名、抠图是否可依赖上游域名、AI 音乐最低机型档位 |
| **PKG-1** | **正式包尚未重建 —— 当前包不含 v0.4 / P3 任何改动** | 本轮三轮（原始 18 项 / v0.4 12 卡 / P3 12 卡）**全部是代码 + dev/preview 验证，未触发正式构建**；**当前有效包仍是 2026-11-17 05:06:00 产出的 `313,600,554 / EF99E4A3…EDC14D`**，**不含** v0.4 与 P3 任何改动 → **本文所述内容 ≠ 现有安装包内容**，发版前必须重建并回填新指纹 | 运维部署 | ⛔ **分发前必须重建**（清单 §0.1 第 3 条） |
| **P0-1** | **备份文件会随包出厂** | 全仓 **139 个** `.bak-*` 备份，其中 **105 个在 `packages\openfilm\` 内**；`packages\openfilm\package.json` 的 `files` 只排除 `!src/*.test.mjs`，**`src\*.mjs.bak-*` 会被 `npm pack` 带走** → 旧实现与**旧文案**随安装包进到用户机器，与「白标化已闭环」的结论冲突 | 运维部署 | ⛔ **阻断**（重建前必须闭；清单 §0.1 第 1 条） |
| **P0-2** | **品牌链接常量层未白标化 + 「更新日志」直达上游 GitHub** | `studio\ui\src\lib\brand-links.ts:12` 的 `site:'openfilng.dev'` 与 `changelogUrl`（上游 releases 页）、`WhatsNew.tsx:92`「更新日志」按钮均为**活渲染点**；**ADV-15 判据只扫中文词、扫不到 URL 字面量** → 门禁盲区 | 前端 + 测试工程师 | ⛔ **阻断**（重建前必须闭；清单 §0.1 第 2 条） |
| — | 版本号沿用上游基线 0.3.2 | 与上游同名版本，排查问题时易混淆 | 产品文档 | ✅ **已定（Chief，2026-11-16）**：对外版本号取 **0.4.0**（第一个 HHAIStudio 自有版本号，与上游彻底分开、落在 electron-updater 稳定通道）。**不采纳** `0.3.2-hhai.1` 这类 prerelease —— 稳定通道默认不推送 prerelease，会让更新通道失效。**在因 P1（须 `--feed` 重建）与 P2（签名）必然发生的那次重建里一并应用**；本次不单独改版本（`release.mjs` 有 lockfile 一致性断言，单独改会直接让构建失败，且那轮重建本来就要做） |

### 5.1 面向使用者的已知问题

| 现象 | 说明 | 你可以怎么做 |
|---|---|---|
| **安装时 Windows SmartScreen 可能拦截** | 本版安装包**未做代码签名**（没有采购代码签名证书），Windows 会显示「Windows 已保护你的电脑」 | 点「更多信息」→「仍要运行」；或静默安装 `HHAIStudio-Setup-x64.exe /S /D=%LOCALAPPDATA%\Programs\HHAIStudio`（⚠️ **`/D=` 必须显式给目标路径**且必须是最后一个参数、不加引号，否则会装到注册表里记住的旧目录） |
| **不会自动更新** | 产品更新地址未定之前，本版**不带更新源**（产物内无 `app-update.yml` / `latest.yml`）→ **应用不查更新，也不会被上游更新覆盖** | 新版本发布后**手动下载并安装新的安装包**即可；已有设置、项目与数据都不会丢 |
| **账号与余额在云端服务方** | 界面上的「HHAIStudio 账号 / 余额」当前由云端服务方提供，登录与充值会跳转到服务方页面【**v04 批次注记**：自 2026-11-17 起，**设置页内的账户/充值入口已随 D-04 作废而移除**；本条过渡期说明仅对 **0.3.2 历史版本**有效，不再描述当前设置页行为】 | 属过渡期安排，功能正常可用；服务迁移完成后随之切换 |

---

## 6. 本版验收结论（测试工程师 · 2026-11-17 07:30~08:0x 实机 · 当前有效包 **EF99E4A3**）

- **目标包**：`EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`（313,600,554 B / 2026-11-17 05:06:00），与不可变副本 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` 同哈希；**此前四版（B136385B / 26181ABF / 980C0A0D / 384F88A5）结论全部作废、不继承**。
- 门禁 `qa\stage1\verify-stage1.ps1`（`-StudioPort 4757 -StudioKey <key>`）：核心 **1.1~1.9 共 52 项（T04 后实测：55 条 = 50 PASS / 2 WARN / 3 SKIP，见 qa\stage1\.last-run-20261117-135334.txt） = 50 PASS / 0 FAIL / 2 WARN**，附加风险 12 行 = **7 PASS / 5 WARN**，退出码 0。📌 **T04 新增「产物只含 zh-CN」门禁项后，本计数将更新 —— 以 QA 实跑值为准，由 QA 同步**；核心两条 WARN 固定为 **1.7.4**（代码标识符，属口径 ③ 有意保留）与 **1.9.6**（docs 矢量字标待补，按口径只 WARN）。
  ⚠️ **1.7.7 必须带 `-StudioKey`** —— Studio 在线而未传 key 时 `/api/desktop` 返 401，而该项只在「Studio 不可达」时才 SKIP → 会给出**假 FAIL**（看着像产品回归）。**已修**：脚本自动从 `run.json` 取 key，且校验 `origin` 端口与被探测端口一致（dev / release 同时在跑时不会取错实例），退化按「端口 → flavor 的 studioHome」读同目录 `key` 文件；四种调用方式均已实跑留证。
- 正式包实机矩阵 **D1~D8 全通过**：D1 窗口标题 `HHAIStudio` / D2 4748 + 4749 监听、上游 4747 无监听、`/api/health` 200 / D3 run.json 落 `~\.hhai-studio`、**上游 574 文件与动手前快照零差异** / D4 0 个 yml、`update.json` 未改、`/api/desktop available=false` / D5 CLI 连通 / D6 退出后进程全退、4748 释放、run.json 自清理、**dev 4757 同 pid 不受影响** / **D7-1** 迁移五件与打包源逐字节一致、**D7-2** dry-run exit 0 + 目标目录零写盘、**D7-3** 失败分支 exit 7 完整透传 + 零写盘 / **D8** 图标四段字节级 7/7 全过、整包 635 个图像类文件旧标哈希命中 0。
- **G-2 专项**：假旧态 **14/14 全过**（三形态假旧态全检出、旧项静默卸掉、W4-1~W4-6 全 PASS、4748 已释放、机器无残留）；收尾核对上游三份清单（574 / 2730 / 760 条）**零变化**。
- ADV-13（端口同口）**已关闭**。
- **八条方法论留档**（后续做正式包复核的人请沿用）：① 只扫 `app.asar` 会漏掉整个 studio 服务端（`studio/` 在 `node_modules/openfilm/studio/` 且是 unpacked）；② 二进制 grep 端口会误判（`4747` 在 asar 内原始命中 32 处，仅 1 处是真实代码 —— `src/flavor.mjs` 的上游基准常量）；③ **静默安装必须显式带 `/D=<目标路径>`** —— NSIS 会沿用注册表里记忆的旧安装目录，「装没装到目标路径」会**静默错位**且退出码仍为 0（`/D=` 必须是最后一个参数、不加引号）；④ 迁移 `.cmd` **结尾有 `pause`** → 非交互调用必须 `cmd /c … < nul`，否则挂死；⑤ `.cmd` 里的 `APPHOME` 实为 `%HERE%..\..`（`%~dp0` 自带尾反斜杠），**不是** `%HERE%\..\..`；⑥ **PowerShell 变量名大小写不敏感**（`$snap` 与 `$SNAP` 是同一个变量）；⑦ `.ps1` 必须 UTF-8 **with BOM**（无 BOM 时 PS 5.1 按 GBK 解析、中文字面量全乱码），`.md` UTF-8 无 BOM + LF；⑧ 临时 `.bat` 一律**纯 ASCII**（含中文注释会让 cmd.exe 误解析，报 `'入口的' is not recognized`）。
- ⚠️ **门禁绿 ≠ 产物里就是新图标**：门禁 1.9 判的是**仓库侧哈希一致**，产物侧必须重建正式包并复验 **D8**，两者缺一不可。

## 7. 口径与后续

- 命名与品牌口径以 `docs\brand-scope\BRANDING-SCOPE.md`（**v6**）为准；本文不重复。
- **「服务解耦」子项仍为暂缓**：本期不提供自建账号 / 自有余额 / 自有模型网关，界面上的「HHAIStudio 账号 / 余额 / 服务」当前仍指向云端服务方，**过渡期按口径 ② 不点名服务方**。后续是否重启解耦由业务方决定（见权威文件 §3.1、§5）。
- 发布前检查清单（架构师维护）：`docs\RELEASE-CHECKLIST.md` —— **G-2（旧 appId 清理）工程侧已闭、本机假旧态 14/14 已过，但「真实上游机器 W4」仍未闭**（本机上游是 HKLM 全用户安装，G-2 按设计只扫 HKCU → **发版放行仍需一台装过上游 OpenFilm 的机器**）；**G-4（迁移入口）已随正式包分发完成**（随包附带脚本 + 一键运行 + 中文说明，不做应用内引导 UI；产物 `tools\migrate\` 五件齐全，见 §4.1 第 5 步）。
- **口径 ③ 内部技术标识符改名一并搁置**（阶段2 单独立项）：改名面广、易引入回归，风险高于收益；**「有意保留」不是漏项**（权威文件 §7 注）。
- **品牌图标口径**：R1「波形剪切版」的视觉规格、应用规则与两条已知限制见权威文件 **§2.5**；本文 §1 已记变更说明、§5 记 **R1-3（必须重建）/ R1-1（建议项）**。**版本号本轮仍为 0.3.2** —— 改为 0.4.0 的时点仍等 **P1 自有更新地址**到位那一次重建（见团队记忆 `hhai.release.version`），**本轮不宣布 0.4.0**。
