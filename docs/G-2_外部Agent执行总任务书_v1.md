# G-2 外部 Agent 执行总任务书 v1

> **交付对象**：外部执行 Agent（单个 Agent 顺序执行，或多 Agent 并行执行但文件归属不重叠）
> **工程根目录**：`D:\HHAiStudio`（Windows / PowerShell 5.1）
> **编写日期**：2026-11-18
> **依据**：`G-2发版任务规划书_内测独立版.md`（主线）+ 历史因流量限制暂停的任务 + 尚未启动的规划任务
> **一句话结论**：本阶段目标是产出一个**可内测分发的 HHAIStudio 0.4.0 Windows 安装包**。产品定位已裁剪为「独立单机 / 无自动更新 / 不依赖 OpenFilm / 不做代码签名」，因此原 G-2 旧态清理、P1 自有更新地址、P2 签名证书三项**全部退出本阶段**；剩下的硬阻断只有 **6 项 P0**，全部清完即可出包。

---

## 0. 如何使用本文档

### 0.1 术语澄清（重要，避免看错对象）

| 术语 | 含义 | 说明 |
|---|---|---|
| **G-2（本任务书语境）** | 本次「内测独立版」发版项目代号 | 来自《G-2发版任务规划书_内测独立版.md》 |
| **G-2（仓库语境）** | `qa\g2\verify-g2-legacy-cleanup.ps1` —— "Windows 上游 OpenFilm 旧态清理"验收脚本 | **与上面不是一回事**。该能力在本阶段**被拆除**（见 P0-2），其脚本与安装器代码一并停用 |

### 0.2 任务编号体系

- `P0` = 发版硬阻断，不做完不能出包
- `P1` = 发版前置，不做完可以出包但分发体验有缺陷
- `P2` = 质量与体验优化，可延期
- `R` = 资源与素材类（需要外部产出物：图标、权重、归档）

### 0.3 铁律（违反即返工，不接受任何理由）

1. **不覆盖正式安装包**：`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` 是当前唯一有效的 0.3.2 包（313,600,554 字节 / SHA256 `EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D` / 2026-11-17 05:06:00 / 未签名 / feed none）。**任何构建都必须写到独立目录**（`--work-dir=.release\<自定目录>`），出包前经 P0-6 验收后才允许替换。
2. **不动用户数据**：不写 `~\.hhai-studio\`、不写 `~\.openfilm\`（除非任务书明确要求且任务书给了命令）。
3. **不删 i18n 词包**：源码十语言词包一律保留，只允许去掉渲染入口。
4. **不改口径③内部标识符**：`openfilm-*` 包名前缀、`openfilm.language`、provider id、CLI 命令名、npm 包名、存储路径**有意保留**，不得"顺手"改名。
5. **改前必备份**：改任何文件前，先把原件复制到 `D:\HHAiStudio-backups\<日期-任务号>\`，保持原相对路径。
6. **编码铁律**：`.ps1` 必须 **UTF-8 with BOM**；`.md` / `.mjs` / `.ts` / `.tsx` / `.json` / `.yaml` 必须 **UTF-8 无 BOM + 纯 LF**。仓库根 `package.json` 被带 BOM 过一次，直接让 `release.mjs` 的 `JSON.parse` 崩溃，任何构建都起不来。
7. **不删词包、不删证据**：验收日志、截图、报告是交付物的一部分，删了等于任务未完成。

### 0.4 环境事实（本机已核实）

| 项 | 值 |
|---|---|
| Node | 25.x（`node -v` 自查） |
| pnpm | **无全局 pnpm / 无 corepack**，统一用 `npx --yes pnpm@9.15.9` |
| npm | 用**系统真 npm.exe**（不要用 pnpm 顶替） |
| Git | 2.55.0，仓库已有 1 个本地提交 `dac9422`，**无远端、不推送** |
| Shell | PowerShell 5.1：**不支持 `&&` 与 `||`**，命令之间用 `;` 或显式判 `$LASTEXITCODE` |
| 本机网络 | `github.com` **不可达**；构建需走镜像（见 P0-6） |

---

## 1. 项目定位与约束

### 1.1 产品定位（本阶段唯一有效口径）

1. **独立单机软件** —— 不依赖、不读取、不检测上游 OpenFilm，自带全部运行依赖
2. **无内置自动更新** —— 软件内不做静默更新、不做版本检查、不加载 feed
3. **不做代码签名** —— 不采购证书，接受 Windows SmartScreen 首次拦截
4. **小范围内测分发** —— 新版本通过静态站点 + 手动方式分发，用户自行覆盖安装

> 原方案的 **P1（自有更新地址）**、**P2（Windows 代码签名证书）**、**上游 OpenFilm 注册表识别** 全部移除，不需要实现。

### 1.2 分发渠道与站点约束

- 静态站点托管：**TRAE StaticWeb**（底层火山引擎 TOS + CDN）
- 固定域名：`https://37k1oftzpnj1jrpnbkz.traesite.cn`
- 配额：**10 GB/天 出口**、100 QPS、**public 公开访问**
- 能力边界：
  - ✅ 支持上传任意静态文件（HTML/CSS/JS、图片、视频、**exe 安装包**、json）
  - ❌ 不支持后端脚本（Node/PHP/Python）、数据库、登录鉴权
  - ❌ 不支持修改响应头（Cache-Control、CORS）、Nginx 路由重写、防盗链
  - ❌ 不支持自定义域名（平台侧 403）

**配额换算（必须写进分发说明）**：基础情形（安装包 313 MB + e5 语义模型 118 MB 运行时下载）合计约 **431 MB/人**，按 10 GB/天出口计**单日约 23 人**。
⚠️ 若按 P0-5 决定把 **audiocpp 引擎（82 MB）+ MOSS-TTS-Nano 权重（184 MB）随包**（承诺 TTS 的推荐做法），包体升到约 **580 MB**，单人下载量约 580 MB，**单日上限降到约 17 人**。
⚠️ 若走"引擎与权重运行时一键下载"：包体仍 313 MB，但首次可用需再下 267 MB，单日上限约 17 人。
两种情形都在内测可接受量级内（业务方 2026-11-18 已确认配额够用），但**下载页必须写明"首次使用还需下载模型/引擎"**，并错峰安排批次。站点为 public，链接即公开获取，等同半公开分发。

### 1.3 现状快照（2026-11-18 已核实，动手前请复核）

| 项 | 实测值 |
|---|---|
| 正式包 | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`，313,600,554 B，SHA256 `EF99E4A3…EDC14D`，mtime 2026-11-17 05:06:00，版本 0.3.2，feed none，未签名 |
| 不可变副本 | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` |
| 仓库 | `D:\HHAiStudio`，本地提交 `dac9422`（3303 文件），**无远端** |
| 仓库内 `*.bak-*` | **0**（历史 153 个已归档到 `D:\HHAiStudio-backups\20261118-bak-archive\`） |
| 临时目录 | `tmp\` **已被删除**（见 R-3 的后果说明） |
| 随包模型 | `packages\openfilm\library\models\birefnet-lite\model.onnx` 93.9 MB（抠图）+ `onnxruntime-web-1.31.1\` 14.2 MB（运行时） |
| 需下载模型 | `multilingual-e5-small`：`model_quantized.onnx` 118,308,185 B + `vocab.bin` 5,581,385 B，清单在 `packages\openfilm\library\models.json`（sha256 `f80102d3…f98c193`） |
| TTS 权重 | 路线 A（`F:\HHAiAudio\TTSAI\…\checkpoints\`）：`gpt.pth` 3,323.2 MB + `s2mel.pth` 1,146.5 MB，**仍在**；路线 B（`moss-tts-nano-100m-q8_0.gguf` 184.4 MB / 193,343,328 B）：原 `tmp\tts-probe\` 已删，**已重新定位到 HF 镜像并开始下载** |
| audiocpp 引擎 | **不在仓库、不在安装包**。仅开发机有：`F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe` 82.3 MB、`cuda12.4\audiocpp_cli.exe` 26.5 MB。产品靠 `HHAI_AUDIOCPP_DIR` / `HHAI_SFX_WEIGHTS` 或 Studio 偏好发现 → **对外承诺 TTS 必须让引擎进包或可一键下载** |
| 可用下载源（实测） | `huggingface.co` 直连**超时**；**`hf-mirror.com` 200**、`www.modelscope.cn` 200、`ghfast.top` 200。权重可用镜像拉取：`https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/main/MOSS-TTS-Nano-100M-GGUF/moss-tts-nano-100m-q8_0.gguf` |
| **TTS 实跑结论（已完成）** | 权重 + 引擎组合**可用**：`--backend vulkan` exit 0（RTF 1.84）、`--backend best` exit 0（**RTF 0.183 / 5.47× 实时**），产出 48 kHz 立体声 WAV 且**非静音**（peak 0.47 / 0.75）。⚠️ `--backend cpu` **崩溃 `0xC000001D`** → **TTS 需要 Vulkan 显卡，CPU 不是回落路径** |
| 类型门禁 | `tsc -p studio/server` **41 条报错**（见 P0-4），**当前是红的** |
| 版本号落点 | **四处**（见 P0-6） |
| 架构师产出 | `docs\PLAN-model-source-abstraction-2026-11-18.md`、`docs\PLAN-local-capability-selfcheck-2026-11-18.md`、`docs\RUNBOOK-rebuild-0.4.0-2026-11-18.md`（均已落盘，**尚未提交**） |

### 1.4 业务方已拍板事项（2026-11-18，**执行时按已定处理，不要再问**）

| # | 事项 | 拍板结论 | 对本任务书的影响 |
|---|---|---|---|
| 1 | 拆除上游 OpenFilm 注册表识别 / G-2 旧态清理后，**已装上游的用户机器上会有两个应用** | ✅ **接受** | P0-2 照做；连带效果：**原"需要一台装过上游 OpenFilm 的真机"这个发版硬阻断随之消失**。在《首次运行说明》里写明"不要同时启动两个应用" |
| 2 | 0.4.0 **是否对外承诺 TTS 与音色复刻** | ✅ **对外承诺** | P0-5 不允许降级为"本版不含"；**引擎与权重都要开箱可用**（不只是权重） |
| 3 | 静态站点 **单日 ≤20 人次** 的配额是否够内测规模 | ✅ **够了** | P1-2 按此排批次；若引擎+权重随包（包体约 580 MB），单日上限约 17 人，仍在可接受范围 |

---

## 2. 整合结论

### 2.1 与新定位冲突 → 本阶段剔除（转"远期规划"）

| 历史任务 | 原用途 | 剔除理由 |
|---|---|---|
| **G-2 旧态清理**（`apps\desktop\scripts\installer.nsh` 的 `g2FindOldUninstaller` / `g2TryLegacy` + `qa\g2\verify-g2-legacy-cleanup.ps1`） | 安装时探测并卸载用户机器上的旧 OpenFilm（只扫 HKCU） | 定位改为"不依赖、不读取、不检测上游 OpenFilm" → 检测行为本身即冲突。**连带效果：原先唯一的发版硬阻断"需要一台装过上游 OpenFilm 的真机（G-2 W4）"随之消失。** |
| **P1 自有更新地址**（`--feed`、更新服务、feed 通道） | 静默自动更新 | 定位第 2 条明确不做。代码侧一并移除（P0-3） |
| **P2 Windows 代码签名证书** | 消除 SmartScreen 拦截 | 定位第 3 条明确不做。`--sign` / `--sign-pass` 实现**保留在仓库备用**，但不采购证书、不签 |
| **上游 provider 默认接入 / 账户连接检查** | 连上游查 key、模型目录 | "不依赖 OpenFilm" → 默认地址必须封死（P0-1） |
| **灰度发布、多渠道版本分流、下载统计、自定义域名、CDN 缓存配置** | 运营能力 | 站点能力边界不支持；本阶段规模不需要 |
| **macOS 侧签名 / 公证 / ShipIt 嵌套签名** | mac 分发 | 本阶段只做 Windows 内测（无 macOS 机器，无法验证） |

> **P0-2 的已知代价（请知晓）**：拆除旧态清理后，已经装过上游 OpenFilm 的用户机器上会**同时存在两个应用**。两者数据目录（`~\.openfilm` vs `~\.hhai-studio`）、端口（4747 vs 4748）、appId 均不同，已实测可共存（阶段1 验收 D6 覆盖了"两包共存"）；但用户需自行决定卸载哪一个。请在《首次运行说明》里写清"不要同时启动两个应用"。

### 2.2 任务总清单

| 编号 | 任务 | 级别 | 责任人类型 | 依赖 |
|---|---|---|---|---|
| **P0-1** | 封死服务端默认上游地址 + 模型来源改自有渠道 | P0 | 后端 | — |
| **P0-2** | 拆除上游 OpenFilm 注册表识别与 G-2 旧态清理 | P0 | 桌面端 + 运维 | — |
| **P0-3** | 移除自动更新模块与 `--feed` 开关 | P0 | 桌面端 | — |
| **P0-4** | 清零 `studio/server` 的 41 条类型错误 | P0 | 音频域后端 | — |
| **P0-5** | TTS / 音色复刻：**对外承诺** → 引擎 + 权重都要开箱可用 | P0 | 运维 + 音频域 | — |
| **P0-6** | 版本号 0.4.0 落地 + 一次正式重建 + 全量复验 | P0 | 运维 + QA | P0-1~P0-5 |
| **P1-1** | 品牌链接填自有域名 + 总开关（默认关） | P1 | 前端 | — |
| **P1-2** | 静态站点分发：上传、目录结构、配额与公告 | P1 | 运维 + 产品文档 | P0-6 |
| **P1-3** | 《首次运行说明》与 SmartScreen 提示（对外文案） | P1 | 产品文档 | P0-6 |
| **P1-4** | 门禁合并：新增 3 条门禁接入 `qa\run-all.ps1` | P1 | 测试 | — |
| **P1-5** | 品牌链接 / 上游外链清零收口 | P1 | 前端 | — |
| **P2-1** | 发布库语义检索的前端口径修正 | P2 | 前端 + 产品文档 | — |
| **P2-2** | 本机能力自检页（按 O4 方案实现） | P2 | 前端 + 后端 | P0-5 |
| **P2-3** | 模型来源统一抽象（按 O3 方案实现） | P2 | 后端 | P0-1 |
| **P2-4** | 证据归档与临时目录治理 | P2 | QA + 运维 | — |
| **R-1** | 小尺寸图标（垂直占比 60%） | R | 资源 | — |
| **R-2** | TTS 权重获取与归位 | R | 运维 | 与 P0-5 同一件 |
| **R-3** | `tmp\` 清理造成的后果补救 | R | 运维 | — |

---

## 3. P0 任务（发版硬阻断）

### P0-1　封死服务端默认上游地址 + 模型来源改自有渠道

**背景**：规划书《任务 1》只写了"移除注册表检测"，但**真正的上游依赖在服务端默认值里**，不清掉就仍然不是独立单机。已核实 5 处**活**的上游默认地址：

| 位置 | 代码 | 触发条件 | 后果 |
|---|---|---|---|
| `packages\openfilm\src\library-remote.mjs:14` | `export const DEFAULT_API = 'https://openfilm.dev'` | 无 `OPENFILM_API_URL` 时回落 | 发布库语义检索的默认目标（**已默认关闭**，但地址仍在） |
| `packages\openfilm\studio\server\library.mjs:62` | `process.env.OPENFILM_LIBRARY_URL \|\| 'https://openfilm.dev/library'` | 首次使用发布库静态件 | **会真的向上游下载模型/音效/贴纸** |
| `packages\openfilm\studio\server\community-library.mjs:20` | 同上 + `/community/v1/catalog.json` | 刷新社区目录 | **会真的向上游拉目录** |
| `packages\openfilm\studio\server\account.mjs:42` | `serviceUrl('API', 'https://openfilm.dev') + '/v1/agent'` | 用户填了 key 且 provider≠openfilm 时 | **会真的向上游做连接检查** |
| `packages\openfilm\studio\server\providers\openfilm.mjs:90,92` | `serviceUrl('API','https://openfilm.dev')`、`SITE` | 上游 provider 启用 | 上游模型目录 / 品牌页 |

**执行要求**：

1. 把 e5 语义模型（`multilingual-e5-small`，合计约 118 MB + 5.6 MB 词表）的下载来源改为**自有静态站点**：把模型文件上传到 `https://37k1oftzpnj1jrpnbkz.traesite.cn/library/models/multilingual-e5-small/...`，并把 `library.mjs` 的 `libraryHosts()` 回落值改为该自有地址（保留 `OPENFILM_LIBRARY_URL` 环境变量覆盖能力）。
   - 若站点带宽/配额无法承担 118 MB × N 人次下载（见 1.2 换算），则**改为随包**（包体 313 MB → 约 436 MB），并在 P1-2 的配额说明里同步改数。**二选一，必须在报告里写明选了哪个、为什么。**
   - 模型必须带 sha256 校验（清单已在 `packages\openfilm\library\models.json`，sha256 `f80102d3…f98c193`），下载后逐字节校验。
2. 社区目录（`community/v1/catalog.json`）改为**随包**（`packages\openfilm\library\catalogs\` 已有本地目录，0.2 MB），或直接关闭该功能并给出明确文案。**不得再向上游拉。**
3. `library-remote.mjs` 的 `DEFAULT_API`：**置空**（不再有"无地址时回落上游"），并让 `remoteAllowed()` 在无地址时返回 false、原因文案写"发布库的远端语义排序未配置地址，已停用"。
4. `account.mjs` 与 `providers\openfilm.mjs` 的默认上游地址：改为**无地址即不可用**（不回落上游）。用户自选的第三方服务（OpenAI / Anthropic / Azure / Brave / FAL 等，各自独立环境变量）**保持不变**。
5. 保留构建期硬拦 `release.mjs` 的 `assertNoUpstreamFeed()`（防止产物里混进上游更新源），并**新增**一条同级别的**运行期/产物期上游地址扫描**：产物与 staged 配置里出现 `openfilm.dev` / `openfilng.dev` 即构建失败（口径③标识符如包名 `openfilm` 不算 URL，不误伤）。
6. `studio\ui\src\lib\upstream-links.ts` 是**前端**的上游拦截名单（唯一允许出现上游主机名的文件），保持现状，**不要**删除。

**交付物**：
- 改动文件清单（绝对路径 + 每个文件改了什么）
- 一份《上游依赖清零报告》：逐条列出上面 5 处地址的新状态（自有地址 / 置空 / 随包）
- 模型分发决策说明（上传站点 vs 随包，含配额账）

**验收标准**：
- 全仓扫描服务端运行时代码，`https://openfilm.dev` / `https://openfilng.dev` **作为 URL 字面量**命中数 = 0（前端 `upstream-links.ts` 的名单与测试文件除外）
- 断网（或把 hosts 指向黑洞）启动应用，完成一次"我的音效"语义检索：本地 e5 命中或降级为关键词检索，**无外发请求**，日志中无上游地址
- 完成一次社区目录刷新：无外发请求（或功能已按明确文案关闭）
- 抠图（随包 BiRefNet）功能可用；e5 语义检索可用或按明确文案降级
- 类型检查与相关单测全绿

**责任人类型**：后端开发（主）+ 桌面端开发（打包期扫描）

---

### P0-2　拆除上游 OpenFilm 注册表识别与 G-2 旧态清理

**背景**：定位第 1 条要求"不依赖、不读取、不检测上游 OpenFilm"。已核实上游识别/清理代码集中在 `apps\desktop\scripts\installer.nsh`（438 行），关键段：

- `G2_UNINSTALL_BASE "Software\Microsoft\Windows\CurrentVersion\Uninstall"`（**只扫 HKCU，不扫 HKLM**）
- `G2_OLD_NAME "OpenFilm"`、`G2_OLD_KEY_APPID "dev.openfilm.desktop"`、`G2_OLD_KEY_APPID_PREVIEW "dev.openfilm.desktop.preview"`、`G2_OLD_SHORTCUT "OpenFilm"`
- `Function g2FindOldUninstaller`（读 `UninstallString` / `QuietUninstallString` / `InstallLocation`）
- `Function g2TryLegacy`（拷贝旧卸载器到 `$PLUGINSDIR` 再静默执行 `--updated`，保留用户数据）

**执行要求**：

1. 从 `installer.nsh` 中**移除全部 `g2*` 相关代码**：`g2FindOldUninstaller`、`g2TryLegacy`、`g2CopyUninstaller`、`g2RunInPlace` 等函数与 `G2_*` 宏定义、以及调用它们的安装步骤；同时移除"把旧卸载器拷到 `$PLUGINSDIR` 再执行"的整段流程。
2. 安装流程中**不得再有任何"检测已安装 OpenFilm"的步骤**，也不得再读取任何 OpenFilm 注册表键。
3. 同步停用验收脚本 `qa\g2\verify-g2-legacy-cleanup.ps1`（连同其假旧态 fixture 目录）。**不要删文件，改为在文件头写明"本阶段已停用，原因：产品定位改为不依赖上游 OpenFilm；原能力见远期规划"**，并在 `qa\run-all.ps1` 中移除其调用（保留调用位置为注释并注明原因）。
4. 同步更新文档中所有引用 G-2 旧态清理的地方：`qa\stage1\ACCEPTANCE.md`、`docs\RELEASE-CHECKLIST.md`、`部署说明.md`、`docs\brand-scope\BRANDING-SCOPE.md`。
5. **不要动其他注册表行为**：本产品自己的卸载项（`dev.hhai.studio`）必须保留；Windows 端的兼容性修复（如旧版注册表兼容）**保留**。

**交付物**：
- `installer.nsh` 的 diff（改动前后对比）
- 《已删除模块清单》：逐条列出删除的文件、函数、宏、配置项、门禁项
- 文档同步记录（4 处）

**验收标准**：
- 在一台**从未安装过 OpenFilm** 的干净 Windows 机器上：安装 → 启动 → 功能可用，全程无任何 OpenFilm 检测/注册表读取输出
- 安装过程中无"检测上游软件"步骤
- 安装器里不再出现字符串 `dev.openfilm.desktop`、`G2_OLD_NAME`、`g2TryLegacy`
- 本产品自己的卸载项仍能在"程序和功能"里正常出现并可卸载
- **验收口径变更说明**：原 G-2 验收项（W4 真机）不再适用，必须在验收记录里写明"因定位变更取消该项，不是漏做"

**责任人类型**：桌面端开发（主）+ 运维（门禁与文档）

---

### P0-3　移除自动更新模块与 `--feed` 开关

**背景**：定位第 2 条要求不做自动更新。已核实现状：**当前构建在不给 feed 时本来就不查更新** —— `apps\desktop\src\updates.mjs` 开头判断 `!app.isPackaged || !existsSync(join(process.resourcesPath,'app-update.yml'))` 即返回 `status:'off'`，不初始化 `autoUpdater`、不发任何请求；`release.mjs` 不传 `--feed` 时 `FEED=null`、`publish=null`，产物内无 `app-update.yml` / `latest.yml`。所以本任务的实质是**把死代码清掉 + 从源码层面堵死"再配 feed"的可能**。

**执行要求**：

1. **构建侧**（`apps\desktop\scripts\release.mjs`）：删除 `--feed` 开关及其解析、删除 `updates`/`FEED` 相关分支、删除 electron-builder 的 `publish` 配置、删除"feed 存在才校验 latest.yml"的判断；构建日志改为输出「更新通道：无（本版不含自动更新）」。
   - **保留** `assertNoUpstreamFeed()` 这道构建期硬拦，并给它补一条自检：产物与 staged 配置里没有任何 yml / `desktop.updates` 指向任何更新地址。
   - **不要动** pack-audit 接入（运维已加在 2f 步：`assertPackClean({stage, source, extra, version})`）。
2. **应用侧**（`apps\desktop\src\`）：菜单移除「检查更新…」与「Beta 版更新」（`menu.mjs` 的 `updateItems`）；设置页/关于页不再展示更新状态与通道选择；Studio 顶栏不再出现「有新版本，重启安装」提示；不再 import 或调用 `electron-updater` 与 electron 的 `nativeUpdater`。
3. **死代码清理**：`updates.mjs` / `update-controller.mjs` / `update-menu.mjs` / `update-launch.mjs` / `update-channel.mjs` / `update-schedule.mjs` 及其配套 `.test.mjs`，删除后仍能保证"零网络请求 + 零界面入口"即可删干净。
   - **若删某个文件会牵连大量不相关模块**（shell bridge 的 `update` 事件、About 页、菜单模板契约），允许保留最小占位实现，但必须做到零网络请求、零入口，并在报告里逐条写明保留理由。
4. **依赖**：`electron-updater` 可从 `apps\desktop\package.json` 的 `dependencies` 移除；移除依赖**必须同步 `pnpm-lock.yaml`**（否则 `--frozen-lockfile` 失败）。若移除会牵连打包链，允许保留依赖条目但不得 import，报告说明。
5. **签名**：不采购证书，保持默认不签；`--sign` / `--sign-pass` / `WIN_CSC_LINK` 相关代码与 `apps\desktop\scripts\windows-signing.md` **保留备用，不删不改**。
6. **i18n 词条一律不删**（`apps\desktop\src\i18n\menu.mjs` 的 `checkForUpdates` / `betaUpdates` 五语词条保留在源码词包里），只去渲染入口。

**交付物**：
- 改动文件清单（绝对路径 + 每个文件改了什么）
- 一份《更新相关代码残留检查报告》：grep 关键词 `electron-updater`、`autoUpdater`、`nativeUpdater`、`checkForUpdates`、`--feed`、`latest.yml`、`app-update.yml`、`desktop.updates` 的命中清单，逐条标注"属白名单（名单文件/测试断言）"或"残留，需清"
- 依赖变更说明（是否移除 `electron-updater`，lockfile 怎么同步的）

**验收标准**：
- `apps\desktop\src` 下不再有 `electron-updater` / `nativeUpdater` 的 import 或调用
- 菜单模板里不再有「检查更新…」/「Beta 版更新」
- `release.mjs` **不接受** `--feed`：传入时明确报错或明确忽略并打印说明，**不能静默接受**
- 产物安装目录与 `out\` 目录内不存在 `app-update.yml` / `latest.yml` / `latest-mac.yml` / `beta*.yml`
- 启动应用后无任何版本检查网络请求；应用数据目录 `logs\updates.log` 不产生新记录
- 相关单测全绿（`node --test apps\desktop\src\*.test.mjs`，**必须分文件串行 `--test-concurrency=1`**，全量并发会 0xC0000142 资源耗尽导致结果不可采信）

**责任人类型**：桌面端开发

---

### P0-4　清零 `studio/server` 的 41 条类型错误

**背景**：`tsc -p packages/openfilm/studio/server --noEmit` **当前退出码 2，41 条报错**，全部集中在**音频域**文件。实测归属：

| 文件 | 条数 | 典型错误 |
|---|---|---|
| `packages\openfilm\src\voices.mjs` | 20 | `TS2339: Property 'duration'/'name'/'createdAt'/'sampleRate'/'channels' does not exist on type '{}'`（约 193~201 行） |
| `packages\openfilm\studio\server\sfx-semantic.mjs` | 10 | 多为同类的 `{}` 上取属性 |
| `packages\openfilm\studio\server\providers\local.mjs` | 4 | — |
| `packages\openfilm\src\audio-sample.mjs` | 4 | `TS2322`（`Readonly<{...}>` 赋给 `Readonly<SampleRules>`）、`TS7006`（参数隐式 any）、`TS2741`（`out` 属性缺失 ×2） |
| `packages\openfilm\studio\server\local-models.mjs` | 2 | — |
| `packages\openfilm\src\audio-work.mjs` | 1 | `TS2339: Property 'code' does not exist on type '{}'`（34 行） |

错误码分布：`TS2339` × 21、`TS7006` × 7、`TS7053` × 3、`TS7005` × 2、`TS2345` × 2、`TS2741` × 2、`TS2322` × 1、`TS5097` × 1、`TS7034` × 1、`TS1064` × 1。

**根因判断**：主体是 `.mjs` 里函数的返回值被推断成 `{}`（对象字面量无类型标注），调用方再取属性就报 `TS2339`。典型修法是给这些函数的返回值补 JSDoc `@returns` typedef，或显式标注 `/** @type {SomeType} */`。

**执行要求**：

1. 逐条清零**这 41 条**，不改运行时行为（类型修法优先：补 JSDoc 类型；**禁止**用 `as any` / `@ts-ignore` 掩盖）。
2. 同时保证 `packages\openfilm\studio\ui` 的类型检查干净：
   `packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\ui --noEmit` → exit 0
   （注意：**必须在 `D:\HHAiStudio` 下用完整相对路径调用**，仓库根没有全局 TS；直接 `-p studio/server` 会报 `TS5058: The specified path does not exist: 'studio/server'`）
3. 音频域相关单测全绿（`voices` / `audio-sample` / `audio-work` / `local-models` / `sfx-semantic` 相关文件，串行执行）。

**交付物**：
- 41 条逐条修复对照表（错误码 + 位置 + 修法一句话）
- 类型检查与单测的真实退出码输出

**验收标准**：
- `tsc -p packages/openfilm/studio\server --noEmit` → **exit 0，0 条报错**
- `tsc -p packages\openfilm\studio\ui --noEmit` → exit 0
- 音频域相关单测全绿
- 未引入 `as any` / `@ts-ignore` 掩盖（可在 diff 里自查）

**责任人类型**：音频域后端开发

---

### P0-5　TTS / 音色复刻权重就位

**背景**：产品四大音频类（AI 音乐 / AI 音效 / AI 音色复刻 / 文字转语音）里，**TTS 与音色复刻两类当前不可用**。

> ⚠️ **业务方 2026-11-18 已拍板：本版对外承诺 TTS 与音色复刻**。本卡不再是"要不要有"的取舍题，而是"怎么让用户装完就能用"的实现题 —— 下面已按"承诺"重写。

**两个必须一起解决的缺口**（缺任一，用户装完仍然点不动）：

| 缺口 | 现状实测（2026-11-18） | 影响 |
|---|---|---|
| **权重** | 见下面两条路线 | 没有权重，引擎无米下锅 |
| **引擎** | **`audiocpp_cli.exe` 不在仓库、不在安装包**，只在开发机 `F:\HHAiAudio\deps\audio.cpp\audiocpp_cli.exe`（82.3 MB）与 `cuda12.4\audiocpp_cli.exe`（26.5 MB）。产品靠 `HHAI_AUDIOCPP_DIR` 环境变量或 Studio 偏好里的路径发现引擎；找不到时抛错 `audiocpp is not on this computer: put HHAI_AUDIOCPP_DIR where its engine is` | **普通用户装完 313 MB 的包，音频四类全部点不动**（不只是 TTS，音乐/音效同理） |

- 音乐与音效权重在本机旧仓 `F:\HHAiAudio\deps\audio.cpp`（ace-step 5.90 GB、stable-audio 1.61 GB、controlfoley 11.98 GB、yue2 等），引擎为 `audiocpp_cli`（task `gen`/`tts`/`clon`/`vc`/`s2s`）。
- **TTS / 克隆权重本机有两条路线**（2026-11-18 实测）：
  - **路线 A（旧项目，已在本机）**：`F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\` —— `checkpoints\gpt.pth` 3,323.2 MB + `s2mel.pth` 1,146.5 MB + `config.yaml` / `configuration.json` / `feat1.pt` / `feat2.pt` / `pinyin.vocab` / `bpe.model`，配 `server.py`（FastAPI，端口 7860）与 prompts 参考音频。**权重确实还在**；但它是旧项目路线、**未接入本产品**，且 4.4 GB 体积既不能随包（包体会失控）、也不适合走静态站点（10 GB/天 配额会被一两个用户吃光）。
  - **路线 B（audiocpp 生态，本产品同源，已丢失）**：`tmp\tts-probe\moss-tts-nano-100m-q8_0.gguf`（184 MB，q8_0 量化），属于 `audiocpp_cli` 的 `tts` / `clon` 任务加载器体系，与本产品的 `audiocpp_cli` 引擎直接配套。**该目录已被删除，D:\ 全盘已无副本**（见 R-3），需重新获取。
- **已定**：走路线 B（184 MB，与现有引擎配套）。路线 A 作为能力兜底与本地开发验证手段，**不进入对外分发**。**权重来源已定位并已开始下载**（见 R-2）。

**执行要求**：

1. **定性已完成（业务方 2026-11-18 拍板）**：0.4.0 **对外承诺** TTS 与音色复刻。**不允许**降级为"本版不含"的处理方式 —— 界面入口、文档文案、验收标准都要按"有"来做。
2. 获取权重（`moss-tts-nano-100m-q8_0.gguf`），**放到正式位置**：
   - 首选：`packages\openfilm\library\models\<model-id>\`（随包）——但会让包体 +184 MB；
   - 次选：自建静态站点分发 + 运行时下载（走 P0-1 的下载器，已具备断点续传 / sha 校验 / 残片清理 / 可取消）。
   - **不要放在临时目录**（`tmp\` 这类会被清理的位置）。
3. 权重必须登记进 `packages\openfilm\library\models.json` 清单（含 `bytes` + `sha256`），由统一的下载/校验逻辑取用。
4. **引擎必须随包（或可一键下载）** —— 这是"对外承诺"的另一半，只给权重不够：
   - **实测结论（2026-11-18，已跑通）**：开发机那个 `audiocpp_cli.exe`（82.3 MB）`--version` 显示 **`backends: cpu,vulkan`** —— 它**不是 CUDA build**。同目录里那堆 CUDA dll（`ggml-cuda.dll` 1,087.7 MB + `cublasLt64_12.dll` 451.6 MB + `cublas64_12.dll` 95.4 MB + `cufft64_11.dll` 278.3 MB ≈ **1.91 GB**）**这个引擎用不到，不进包**。
   - **随包清单（只这些，约 92 MB）**：`audiocpp_cli.exe` 82.3 MB + `ggml.dll` + `ggml-base.dll` 0.6 MB + `ggml-cpu-*.dll` 6 个约 6 MB + `msvcp140*.dll` / `vcruntime140*.dll`（VC 运行库，约 2 MB）。**不要**把 `ggml-cuda.dll`、`cublas*`、`cufft*` 打进去。
   - 装到包内后，产品要**指向包内路径**（不要再要求用户设 `HHAI_AUDIOCPP_DIR`）；`local-weights.mjs` 的 `engineCandidates()` 里要加包内目录为默认候选。
   - 后端选择：优先 `vulkan`（普通显卡可用）。⚠️ **实测：CPU 通路对这个模型直接崩**（见下表），**不能作为回落路径**；因此"对外承诺 TTS"的准确措辞必须是「**需要支持 Vulkan 的显卡**」，而不是笼统的"本机即可"。
   - 若最终走"运行时下载"：必须能通过 P2-2 的本机能力自检页一键装好，且下载走 P0-1 的下载器（断点续传 / sha 校验 / 残片清理 / 可取消）。
5. **崩溃码识别**：`local-audio.mjs` 现在只把 `0xC0000005`（访问冲突）判为「模型在这台机器上跑不起来」，而 **CPU 通路的实测退出码是 `0xC000001D`（非法指令）**，会被当成普通失败、给出误导性报错。**必须把 `0xC000001D` 也纳入崩溃识别**，并给出"需要 Vulkan 显卡"的可读提示。
6. 音色复刻的上传样本 → 合成 → 试听全链路实跑，贴真实日志。

**已完成的实跑证据（Chief 2026-11-18，权重 + 引擎组合可用）**：

| 项 | 结果 |
|---|---|
| 权重 | `moss-tts-nano-100m-q8_0.gguf` 193,343,328 B，sha256 `823B0DE64F01F1EE9A168356C1199BE500D71EC2F769F0183B416C9E6DBC0ABC`，落 `packages\openfilm\library\models\moss-tts-nano-100m\`（99.4 秒，1.86 MB/s，来源 HF 镜像） |
| 引擎 | `audio.cpp 0.9.3`，`backends: cpu,vulkan`；本机 Vulkan 设备 = NVIDIA RTX 2060，CPU = i7-12700 |
| `--backend vulkan` | **exit 0**；wall 7,657.79 ms；产出 4,160 ms 音频（RTF 1.84 / 0.54× 实时）；48 kHz 立体声；798,764 B；峰值内存 326 MB |
| `--backend best`（自动挑 GPU） | **exit 0**；产出 2,400 ms 音频（**RTF 0.183 / 5.47× 实时**）；450 KB WAV |
| 音频有效性 | 两个 WAV 均**非静音**：peak 0.4688 / 0.7549，rms 0.0496 / 0.0799（48 kHz / 立体声 / 16 bit）→ **真的出声了** |
| ⚠️ `--backend cpu` | **崩**：退出码 `0xC000001D`（非法指令），1 秒内挂掉，**无音频产出**。**CPU 不是可用回落路径** |

**交付物**：
- 权重来源地址、获取方式、最终落盘路径与大小
- **引擎 build 的实测选型结论**（本机已完成：cpu+vulkan build，CUDA dll 不进包）与随包文件清单
- 清单登记 diff
- 全链路实跑日志与产物音频文件路径

**验收标准**：
- **在一台从未装过 OpenFilm、但有 Vulkan 显卡的干净 Windows 机器上**：装完包 → 打开「AI 配音」/「音色复刻」→ 合成一句话 → 出声，**全程不需要用户手动放引擎或权重**
- **Vulkan 不可用时给出可读提示**（"需要支持 Vulkan 的显卡"），而不是抛 0xC000001D 或误导性的"模型跑不起来"
- 自检页（P2-2）能列出本机 Vulkan 设备与"音频能力是否可用"结论
- 音色复刻链路跑通，日志无错误
- 界面不出现"未安装引擎请设置 HHAI_AUDIOCPP_DIR"这类要求用户自己准备依赖的提示
- 对外文案与实际能力一致（承诺了就要能用；**"需要 Vulkan 显卡"这句必须出现在对外文案里**）

**责任人类型**：运维 + 音频域后端

---

### P0-6　版本号 0.4.0 落地 + 一次正式重建 + 全量复验

**背景**：当前正式包是 0.3.2，**不含 v0.4 与 P3 任何功能改动**（音频域、音效库、语义检索、中文-only、品牌白标全都不在里面）。必须重建一次，且要"一次重建、一切齐活"。

**已核实的关键事实**：
- **版本号有四处**，必须一起改：
  | # | 位置 | 决定什么 |
  |---|---|---|
  | 1 | `apps\desktop\package.json:3` | 安装器与 exe 的版本（`release.mjs:177` → `version: pkg.version`） |
  | 2 | `packages\openfilm\package.json:3` | `/api/health` 返回的 version（D2 门禁会看） |
  | 3 | `packages\shared\package.json:3` | 共享包版本 |
  | 4 | `packages\openfilm\studio\ui\src\lib\whats-new.ts:23`（+ `:24` 的 date） | "本次更新带来了什么"的版本绑定 |
- **改应用版本号不需要动 `pnpm-lock.yaml`**：`pnpm-lock.yaml` 的 `importers` 段只记依赖的 specifier/version，不记 workspace 包自身版本；`release.mjs:188-190` 的断言比的是**依赖版本**（`versionsOffLock()`），应用版本改了照样过。
  ⚠️ **但**：若 P0-3 里增删了依赖（如移除 `electron-updater`），**必须同步 lockfile**，否则 `--frozen-lockfile` 失败。
- `whats-new.test.ts` 有四条硬约束：`RELEASE.version` 匹配 `^\d+\.\d+\.\d+$`；`RELEASE.date` 匹配 `^\d{4}-\d{2}-\d{2}$`；**每个语言（en / zh-CN / ja / ko / es）的说明数组长度 1~24 且文本非空**；另有一条读 `packages\openfilm\package.json` 的 version 并要求 `RELEASE` 里有同版本说明。
  ⚠️ 中文-only 构建会把 en/ja/ko/es 置成空数组，但**源码里五语都必须写**，否则测试红。

**执行要求**：

1. **改前清理**：仓库内 `*.bak-*` 必须为 0；临时构建目录清空；改前把四个版本号文件备份到 `D:\HHAiStudio-backups\20261118-build\`。
2. **四处版本号 + whats-new 五语说明**一次改完（建议用脚本改，不手点，避免漏）：
   ```powershell
   node -e "const fs=require('fs');const V='0.4.0';const set=(p)=>{const t=fs.readFileSync(p,'utf8');const n=t.replace(/(\"version\"\s*:\s*\")\d+\.\d+\.\d+(\")/,'$1'+V+'$2');if(n===t)throw new Error('no version field in '+p);fs.writeFileSync(p,n);console.log('set '+V+'  '+p);};set('D:/HHAiStudio/apps/desktop/package.json');set('D:/HHAiStudio/packages/openfilm/package.json');set('D:/HHAiStudio/packages/shared/package.json');const w='D:/HHAiStudio/packages/openfilm/studio/ui/src/lib/whats-new.ts';const t=fs.readFileSync(w,'utf8');fs.writeFileSync(w,t.replace(/(\"version\"\s*:\s*\")\d+\.\d+\.\d+(\")/,'$1'+V+'$2'));console.log('set '+V+'  '+w);"
   ```
   随后**逐处复核**输出必须是三行 `0.4.0` + 一行 `"version": "0.4.0"`，并把 `whats-new.ts` 的 `date` 改为构建日、`notes` 五个语言各写 1~24 条本版实际内容（中文-only / 品牌链接清零 / 音频域四类 / 音效库与语义检索 / 发布库语义检索默认关闭 / 模型下载续传与自检）。
3. **构建（严禁直接写 `out\`）**：
   ```powershell
   $env:OPENFILM_DOWNLOAD_MIRROR='https://ghfast.top'
   $env:ELECTRON_MIRROR='https://registry.npmmirror.com/-/binary/electron/'
   $env:ELECTRON_CUSTOM_DIR='v44.9.3'
   $env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"
   cd D:\HHAiStudio
   node apps\desktop\scripts\release.mjs --platform=win --work-dir=.release\build-040
   ```
   ⚠️ `ELECTRON_MIRROR` 必须用 `registry.npmmirror.com/-/binary/electron/`（配 `/mirrors/electron/` 会去请求不存在的 `v44.9.3/`）；**失败的构建会清空旧安装包**，所以必须用独立 `--work-dir`。
4. **pack-audit**：`node apps\desktop\scripts\pack-audit.mjs --stage <暂存目录> --source packages\openfilm --out apps\desktop\.release\artifacts\<指纹>-pack-audit.txt` → exit 0（`.bak-*` 命中数必须为 0）。
5. **指纹留档**：记录新安装包的字节数、SHA256、mtime；复制一份不可变副本到 `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.4.0-<指纹前8位>.exe`。
6. **全量复验**（在**新包**上，不是源码树）：
   - D1~D8 实机验收（`qa\stage1\ACCEPTANCE.md` 有逐条判据）：窗口标题 = HHAIStudio；端口 4748/4749 监听、4747 无监听；`/api/health` 200；`~\.hhai-studio\run.json` 落盘；`~\.openfilm` 逐字节零变化；安装目录无 `app-update.yml`/`latest.yml`；`update.json` 未被改写；退出后进程全退、4748 释放、run.json 自清理
   - 阶段1 门禁：`powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>` → 退出码 0
     （key 取 `C:\Users\USER\.hhai-studio-dev\run.json` 的 `key` 字段；`-StudioKey` 必给）
   - 中文-only 门禁：`powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Product <新包安装目录>` → 退出码 0
   - 语义 / 抠图自检：e5 模型就位且 sha256 与清单一致；抠图（随包 BiRefNet）可用
7. **文档回填**：`docs\RELEASE-CHECKLIST.md`（§0.1 与 §11）、`docs\RELEASE-NOTES-0.3.2.md`、部署说明.md、`docs\brand-scope\BRANDING-SCOPE.md`、三份回执单（`deliverables\software-company\`）—— 把旧指纹 `EF99E4A3…EDC14D` 替换为新指纹，并写明本版"无自动更新 / 未签名 / 人工分发"。

**交付物**：
- 新安装包 + 不可变副本 + 指纹记录（字节 / SHA256 / mtime）
- pack-audit 报告
- D1~D8 + 三条门禁的真实退出码与输出
- 文档回填 diff

**验收标准**：
- 新包版本 = 0.4.0，四处版本号一致；`/api/health` 返回 0.4.0
- `whats-new.test.ts` 等相关测试全绿
- 三条门禁退出码均为 0
- 旧 0.3.2 包 `EF99E4A3…EDC14D` **仍可作为回滚包**，不被覆盖
- 产物内无上游域名、无更新源 yml、无 `.bak-*`

**责任人类型**：运维部署（主）+ QA（复验）+ 桌面端（版本号与说明）

---

## 4. P1 任务（发版前置）

### P1-1　品牌链接填自有域名 + 总开关（默认关）

**背景**：品牌链接层已配置化，**真实结构是 14 个键**（不是规划书示例里的扁平 `brand_*`）。当前 `packages\openfilm\product.json` 的 `links` 段 **14 个键全为空字符串**，`site` 解析为空 → 更新日志/社区/创作者/账户/官网入口**全部不渲染**。

**执行要求**：
1. 只填 `links.site` = `https://37k1oftzpnj1jrpnbkz.traesite.cn`；`docs` / `changelog` / `contributing` / `community.*` / `creator.*` / `account` **保持空**（页面未开发完成）。
2. 新增总开关 `enable_brand_links`，默认 **`false`**（内测阶段隐藏所有品牌入口），开关为 true 时才渲染非空链接。
3. 空值对应的入口**不渲染**（不得出现点击无效的按钮、空白按钮或 `href="#"`）。
4. i18n 词条保留。

**交付物**：配置文件 diff、开关说明、UI 显隐验证截图（开/关两种状态）。

**验收标准**：`enable_brand_links=false` 时品牌区域完全不显示；=true 且 `site` 非空时官网入口可跳转；其余空值入口不渲染。

---

### P1-2　静态站点分发：上传、目录结构、配额与公告

**执行要求**：
1. 设计站点目录结构（示例）：
   ```
   /                      → index.html（下载页：版本、日期、大小、SHA256、安装步骤、SmartScreen 提示）
   /downloads/0.4.0/HHAIStudio-Setup-x64.exe
   /downloads/0.4.0/HHAIStudio-Setup-x64.exe.sha256
   /downloads/0.4.0/release-notes.html
   /library/models/...   ← 若 P0-1 选择"站点分发模型"
   ```
2. 上传前核对文件大小与站点配额（10 GB/天），在下载页写明"单日下载上限约 20 人次，超出请错峰"。
3. 下载页必须包含：版本号、发布日期、包大小、SHA256、安装步骤、**SmartScreen 处理指引**、"本版不含自动更新，新版本请手动下载"、数据不丢说明。
4. 站点为 public：下载链接等同公开访问，**不要**在页面上放内部人员名单、内测群密钥等敏感信息。
5. 上传后用真实 URL 验证可下载（`curl -I` 或浏览器），记录验证时间与响应结果。

**交付物**：目录结构说明、上传清单、下载页文案、下载验证记录。

**验收标准**：从 `https://37k1oftzpnj1jrpnbkz.traesite.cn` 可下载到与指纹一致的安装包；下载页六项信息齐全。

---

### P1-3　《首次运行说明》与 SmartScreen 提示（对外文案）

**执行要求**：产出一份面向内测用户的说明（Markdown + 可放进下载页），必须写清：
1. 首次运行 Windows 会提示"未知发布者"（未做代码签名）→ 点「更多信息」→「仍要运行」；
2. 静默安装须显式 `/D=`；
3. 本版**不含自动更新**，新版本需手动下载覆盖安装；覆盖安装不丢数据与项目；
4. **模型与引擎**：抠图模型随包（无需下载）；语义检索模型约 118 MB，首次使用时下载（若 P0-1 选了随包则改为"已随包"）；**TTS / 音色复刻需要 audiocpp 引擎与 MOSS-TTS-Nano 权重**（引擎 ~92 MB 随包、权重 184 MB 随包或一键下载）；
5. ⚠️ **TTS 需要支持 Vulkan 的显卡**（实测：CPU 通路对该模型直接崩溃 `0xC000001D`，不是可用回落路径）—— 这一句必须写进对外文案，并说明"自检页会告诉你这台机器能不能用"；
6. 「我的音效」的语义检索是**本机**能力，不上传搜索词；发布库的语义排序**默认关闭**，开启才会把搜索词发给服务方；
7. 不要与上游 OpenFilm 同时启动；
8. 卸载方式。

**交付物**：说明文档 + 简短版（下载页用）。

**验收标准**：文档与实际行为逐条一致（每条都能在实机复现）；无"自动更新""已签名"等与事实不符的表述。

---

### P1-4　门禁合并：新增 3 条门禁接入 `qa\run-all.ps1`

**已有/在建的 3 条门禁**：
| 门禁 | 路径 | 判据 |
|---|---|---|
| 用户可见 href 域名白名单 | `qa\brand\verify-brand-links.ps1` + `qa\brand\domain-whitelist.json` + `qa\brand\README.md` | 用户可见 href 的域名必须在白名单内，否则 exit 1；上游地址文件 `lib\upstream-links.ts` 为唯一例外 |
| 产品不含自动更新通道 | `qa\update\verify-no-update-channel.ps1`（**待建**） | 无 feed、无更新入口、运行期零更新请求 |
| 中文-only | `qa\locale\verify-locale-only.ps1`（已改造） | 产物过期判 SKIP（不进退出码）、显式 `-Product`、命中落点定位器 |

**执行要求**：作为**新增项**接入 `qa\run-all.ps1`，**不得改变既有项的语义与退出码**；给出接入前后的行级对照；提供 `-SkipProduct` / `-Product <dir>` 参数风格一致性说明。

**验收标准**：`qa\run-all.ps1` 退出码 0；接入前后既有项行为不变（可用改前备份跑一次对照）。

---

### P1-5　品牌链接 / 上游外链清零收口

**执行要求**：核对 `packages\openfilm\studio\ui\src\lib\upstream-links.ts`（上游拦截名单，唯一允许出现上游主机名的文件）与 `components\ExamplesGallery.tsx`、`components\SkillPage.tsx`、`components\settings\LocalModels.tsx`、`components\settings\ProvidersSection.tsx`、`components\WhatsNew.tsx` 的改动已全部收口：上游地址**不渲染**（不是空 href、不是点了没反应）。跑 `tsc -p packages\openfilm\studio\ui --noEmit` → exit 0；UI 相关单测全绿。

**验收标准**：UI 源码内上游域名命中数 = 0（名单文件除外）；href 白名单门禁 exit 0。

---

## 5. P2 任务（质量与体验优化）

### P2-1　发布库语义检索的前端口径修正
后端已把发布库语义排序**默认关闭**（`libraryOff` + `librarySemanticRemote` 双字段写入，缺一会出现"显示开了但远端没问"），并提供 `GET /api/providers` 的 `librarySearchReason` 可读原因。**前端设置页那行说明仍写"默认开启"的旧口径，必须改**：开启前要说清"会把搜索词发给服务方（只发搜索词和类别）"。
⚠️ 策略决定：老用户 `providers.json` 里普遍已有 `libraryOff:false`，**不做"老用户自动沿用为开启"的迁移**，所有人默认关闭，需在设置里重新开一次。对外文案不得暗示"升级后仍在上报"。
**验收**：设置页文案与后端行为一致；开关关闭时前端不请求远端语义接口。

### P2-2　本机能力自检页（按 O4 方案实现）
方案已落盘：`docs\PLAN-local-capability-selfcheck-2026-11-18.md`（29,114 字节）。按该方案实现「设置 → 本机能力」：一行一项（抠图/音乐/音效/TTS/克隆音色/语义检索），每项显示引擎来源、模型/权重是否存在、版本与大小、一键安装/修复、失败原因与可读建议；接口草案 `GET /api/capabilities` + `POST /api/capabilities/<id>/install|repair|verify`；状态机 idle / checking / ready / missing / downloading / failed。
**验收**：页面逐项状态与真实磁盘状态一致；缺权重时能一键下载或给出明确指引。

### P2-3　模型来源统一抽象（按 O3 方案实现）
方案已落盘：`docs\PLAN-model-source-abstraction-2026-11-18.md`（33,350 字节）。统一「模型清单 + 取源可配置 + 下载器（断点续传/校验/清理）+ 三态 UI」。已落地的基础可直接复用：`library.mjs` 的按体积预算（1 MiB/s，≥64 MiB 不限时）、心跳判死（60s 无新字节）、可取消、断点续传（`.part-download` + `.part.json`）、残片清理（四种过期判定）、sha 校验；`sfx-semantic.mjs` 的四态与取消；`GET /api/sfx-library/semantic` 与 `POST /api/sfx-library/semantic/cancel`。
**验收**：新增一类模型只需加一条清单；i18n 新文案走词包且 zh-CN 在现有五语中同步补齐（**不新建英文以外词包**）。

### P2-4　证据归档与临时目录治理
当前 `tmp\` 已被删除，导致回执单里引用的 `tmp\u401-*.log` / `tmp\u402-*.log` 与截图**无副本**（见 R-3）。需要建立固定的证据归档位置（建议 `D:\HHAiStudio-evidence\<日期-任务号>\`，**仓库外**），并把三份回执单里指向 `tmp\` 的证据路径改为新位置或标注"原件已随 tmp 清理丢失，结论以代码审查为准"。
**验收**：回执单中不再有指向不存在文件的证据引用；新产出的证据自动落在归档目录。

---

## 6. R 任务（资源与素材类）

### R-1　小尺寸图标（垂直占比 60%）
**背景**：托盘/关于页/弹窗/安装器/exe 主图标需要多尺寸资源。当前源文件在 `apps\desktop\build\`：`icon.ico`（86.9 KB）、`icon.png`（54.9 KB）、`brand-logo.png`（54.9 KB）、`logo-1024.png`（722.2 KB）、`favicon-16/32/48.png`；`apps\desktop\shell\public\` 与 `packages\openfilm\studio\ui\public\` 各有 `favicon-16/32/48.png`。**已知问题：≤32 px 时波形主体仅占板高 36%，目标 60%。**

**执行要求**：
1. 主体在画布中**垂直占比 60%**，上下留白均匀、左右居中；
2. 输出 ICO（16/32/48/64/128/256 多尺寸合并）+ 同尺寸 PNG 集合；
3. 替换源文件并全局替换引用点（托盘、关于页、安装器、弹窗、exe 主图标）；
4. **不要在旧图标上拉伸**（拉伸会糊），要重绘/重新合成；
5. 改前备份旧图标到 `D:\HHAiStudio-backups\20261118-icons\`。

**验收标准**：托盘 16×16 下主体可辨认；关于页/设置弹窗/安装器无拉伸、无模糊、无溢出；exe 在资源管理器中图标正确；小尺寸主体垂直占比实测 = 60% ± 2%（给出测量方法与数据）。

### R-2　TTS 权重获取与归位
与 **P0-5** 是同一件事的两个视角：P0-5 定义"要不要有 TTS"，R-2 定义"权重从哪来、放哪、怎么登记清单"。**请合并执行，避免重复下载。**

**两条候选路径（2026-11-18 实测，本机现状）**：

| 路径 | 权重 | 体积 | 本机现状 | 与本产品的关系 | 建议 |
|---|---|---|---|---|---|
| **A. IndexTTS2**（旧项目） | `F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\checkpoints\`：`gpt.pth` + `s2mel.pth` + `feat1/2.pt` + `config.yaml` + `pinyin.vocab` | **4.47 GB** | ✅ **权重还在** | 独立 FastAPI 服务（:7860），**未接入本产品**，与 `audiocpp_cli` 不是同一套 | 仅作本地能力验证兜底；**不随包、不上站点** |
| **B. moss-tts-nano**（audiocpp 生态） | `moss-tts-nano-100m-q8_0.gguf` | **184.4 MB**（193,343,328 B） | 原件在 `tmp\tts-probe\`，目录被删；**来源已重新定位（HF 镜像可用）并已开始下载** | 与本产品引擎 `audiocpp_cli` 同源，`tts` / `clon` 任务直接加载 | ✅ **首选**：体积可控，可随包或走自有静态站点 |

**执行要求（路线 B）**：
1. **来源已定位并已验证**（2026-11-18 实测）：`huggingface.co` 直连超时，**镜像可用**：
   `https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/main/MOSS-TTS-Nano-100M-GGUF/moss-tts-nano-100m-q8_0.gguf`
   → HTTP 200，`Content-Length` = **193,343,328 B**（184.4 MB）。
   （HF 仓库：`audio-cpp/audio.cpp-gguf`，目录 `MOSS-TTS-Nano-100M-GGUF/`）
2. 下载后**逐字节校验 sha256**，登记进 `packages\openfilm\library\models.json` 清单。
3. 落到正式位置：`packages\openfilm\library\models\moss-tts-nano-100m\moss-tts-nano-100m-q8_0.gguf`（该目录已被 `.gitignore` 的 `library/models/` 排除，**不进 git，但进安装包**），**不要放临时目录**。
4. 与 P0-5 联动：引擎与权重随包 → 包体约 580 MB（见 §1.2 配额换算）；或两者都走运行时一键下载 → 由 P2-2 自检页承接。

**交付物**：下载源实测记录（URL、速度、是否可达）、权重落盘路径与 sha256、清单 diff、可选随包体积增量。

**验收标准**：权重可被引擎实际加载并产出可听音频；sha256 与清单一致；清理 `tmp\` 类临时目录后权重不丢。

### R-3　`tmp\` 被删除的后果补救
**已发生的事实（2026-11-18 上午）**：`D:\HHAiStudio\tmp\` 整个目录被删除（原 430 文件 / 361 MB），导致：
1. **全机唯一的 TTS 权重** `tmp\tts-probe\moss-tts-nano-100m-q8_0.gguf`（184 MB）**丢失**，全盘搜索无副本 → P0-5 / R-2 需重新获取；
2. 三份回执单（`deliverables\software-company\U401-*.md`、`U402-*.md`）里逐条引用的 `tmp\u401-*.log`、`tmp\u402-*.log`、截图**无副本**，其证据等级需从「① 独立实跑」降级为「③ 代补录 / 仅有代码审查」 → 按 `docs\deliverables\TEMPLATE-acceptance-receipt.md` 的硬规则，**③ 不得计入独立验收通过**；
3. `tmp\locale-size\`（R-LOCALE-01 的体积实测证据）与 `tmp\u203-home\` 也一并丢失。
**执行要求**：按 P2-4 建归档目录；把三份回执单里指向 `tmp\` 的证据引用逐条改成"原件已丢失 + 当前证据等级"，并在 `docs\RELEASE-CHECKLIST.md` 的未闭环项里登记"回执证据降级"。**不要**伪造或重写历史结论。

---

## 7. 本阶段明确不做（防止过度发挥）

- ❌ 自动更新、静默升级、feed 源、版本检查、更新服务、自更新服务器
- ❌ 代码签名、证书采购、SmartScreen 规避（接受现状）
- ❌ 上游 OpenFilm 的注册表检测、旧态清理、路径复用、版本兼容校验（**含 G-2 旧态清理能力整体停用**）
- ❌ 后端接口、数据库、用户登录、下载统计（静态站点能力边界内也没有）
- ❌ 自定义域名、CDN 缓存配置、Nginx 路由重写、防盗链
- ❌ 灰度发布、多渠道版本分流
- ❌ macOS 侧（签名、公证、ShipIt 嵌套签名、dmg 分发）—— 本机无 macOS，无法验证
- ❌ 新建英文以外的 i18n 词包；删除任何现有词包
- ❌ 修改口径③内部标识符（`openfilm-*` 包名前缀、`openfilm.language`、provider id、CLI 命令名、npm 包名、存储路径）
- ❌ 改写历史回执单的结论（只允许标注证据降级）

---

## 8. 整体回归验收清单（新包上逐项验证）

| # | 验收项 | 预期结果 | 判定命令 / 方式 |
|---|---|---|---|
| 1 | 干净环境启动 | 未装 OpenFilm 的机器可正常启动并使用 | 实机安装运行 |
| 2 | 无上游注册表检测 | 启动日志无 OpenFilm 检测/注册表读取输出；安装器无检测步骤 | 看安装与启动日志 |
| 3 | 无上游网络依赖 | 断网下抠图与本地语义检索可用；无任何指向 openfilm.dev 的请求 | 抓包 / 日志 + 全仓 URL 扫描 |
| 4 | 无自动更新 | 运行中无版本检查请求；产物无 `app-update.yml` / `latest.yml` | `qa\update\verify-no-update-channel.ps1` |
| 5 | 无更新入口 | UI 找不到"检查更新"按钮/弹窗 | 人工走查 + 门禁 |
| 6 | 图标显示 | 托盘/关于页/安装器图标清晰，主体垂直占比 60% | R-1 验收 |
| 7 | 品牌链接开关 | 默认隐藏；开启后官网入口可跳转；空值入口不渲染 | P1-1 验收 |
| 8 | 类型门禁 | `tsc`（server + ui）均 exit 0 | 见 P0-4 |
| 9 | 中文-only | 产物只含 zh-CN；语言切换入口不出现 | `qa\locale\verify-locale-only.ps1 -Product <安装目录>` |
| 10 | 外链白名单 | 用户可见 href 域名白名单门禁 exit 0 | `qa\brand\verify-brand-links.ps1` |
| 11 | 上游旧态零残留 | `~\.openfilm` 逐字节零变化；`~\.hhai-studio` 为唯一素材库 | D 系列实机 |
| 12 | 安装包可运行 | 双击 exe 可正常安装（接受 SmartScreen 警告） | 实机 |
| 13 | 包内容干净 | 产物内 `.bak-*` = 0、无上游域名、无更新源 yml | pack-audit + 人工扫 |
| 14 | 版本一致 | 四处版本号 = 0.4.0；`/api/health` 返回 0.4.0 | 见 P0-6 |
| 15 | 站点可下载 | 站点链接可下载到指纹一致的包 | P1-2 验收 |
| 16 | 首次运行说明 | 六项信息齐全，与实机行为一致 | P1-3 验收 |

---

## 9. 版本与分发规则

1. **唯一对外版本号 = `0.4.0`**（含 v0.4 与 P3 全部功能，与上游 0.3.2 彻底分开，落稳定通道，不用 prerelease）。
   - ❌ 不使用规划书里写的 `v0.1.0` 序列：它会与已落地的 `whats-new.ts` 版本绑定、阶段1 门禁的 `/api/health` 断言、已归档的 0.3.2 指纹体系全部打架，且与上游版本序列混淆。
   - 分发目录可用 `downloads/0.4.0/`；安装包**内部**版本号必须是 `0.4.0`。
2. **每次发新版**：产出新安装包 → 记录指纹（字节 / SHA256 / mtime）→ 归档不可变副本 → 上传静态站点 → 更新下载页 → 群内通知下载链接。
3. **用户升级方式**：手动下载新安装包，覆盖安装（数据与项目不丢）。**不做任何远程强制更新、不做版本最低版本限制。**
4. **回滚**：旧包 0.3.2（`EF99E4A3…EDC14D`）与新包 0.4.0 并存保留，新包出问题可直接换回旧包安装。
5. **一次重建、一切齐活**：版本号、中文-only、音频域、P3、品牌白标、P0-1~P0-5 全部合进同一次正式构建，重建后一次性跑完 §8 全表。**分多次重建 = 多次全量复验。**

---

## 10. 已知遗留、风险与证据降级

| # | 事项 | 影响 | 处置 |
|---|---|---|---|
| 1 | **上游旧态清理被拆除** | 已装上游的用户机器上会有两个应用 | 已在 P1-3 说明里写明；需业务方知晓并拍板是否接受 |
| 2 | **回执证据降级** | U401/U402 引用的 `tmp\` 证据丢失 | 见 R-3；证据等级从 ① 降为 ③，**不计入独立验收通过** |
| 3 | **TTS 权重（已恢复下载）** | 音色复刻/TTS 暂不可用 | 路线 B 来源已定位（HF 镜像，193,343,328 B）并已下载到 `packages\openfilm\library\models\moss-tts-nano-100m\`；路线 A（IndexTTS2 4.47 GB）权重仍在 F 盘作兜底。见 R-2 |
| 3b | **audiocpp 引擎不在安装包** | **承诺了 TTS 但用户装完点不动**（音频四类全部受影响） | 必须随包或可一键下载；见 P0-5 第 4 条与 P2-2 自检页 |
| 3c | **两应用共存**（拆除 G-2 旧态清理的代价） | 已装上游的用户机器上会有两个应用 | 业务方 2026-11-18 已确认接受；写进《首次运行说明》 |
| 4 | **站点配额 10 GB/天** | 单日约 23 人次 | 内测批次 ≤20 人/天；或改随包 |
| 5 | **站点 public 公开** | 下载链接等同公开 | 页面上不放内部敏感信息 |
| 6 | **SmartScreen 拦截** | 普通用户首次运行会被拦 | 已在 P1-3 写明处理步骤；接受风险 |
| 7 | **无 macOS 验证** | macOS 侧全部未验 | 本阶段只发 Windows 包 |
| 8 | **架构师 runbook 仍含旧策略** | `docs\RUNBOOK-rebuild-0.4.0-2026-11-18.md` 的 Step 5 仍写 `--feed` / `--sign` 🔒 | 按本任务书 P0-3 / P1-2 修订后再用 |
| 9 | **门禁 SKIP 项** | 过期产物判 SKIP（不算失败） | 重建后用 `-Product` 指向新安装目录复验，转 PASS |

---

## 11. 命令与路径速查

### 11.1 路径

| 用途 | 路径 |
|---|---|
| 工程根 | `D:\HHAiStudio` |
| 当前正式包（0.3.2，勿覆盖） | `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` |
| 产物归档 | `apps\desktop\.release\artifacts\` |
| 备份（仓库外） | `D:\HHAiStudio-backups\<日期-任务号>\` |
| 证据归档（建议新建，仓库外） | `D:\HHAiStudio-evidence\<日期-任务号>\` |
| 门禁 | `qa\stage1\verify-stage1.ps1`、`qa\locale\verify-locale-only.ps1`、`qa\brand\verify-brand-links.ps1`、`qa\update\verify-no-update-channel.ps1`（待建）、`qa\run-all.ps1` |
| 打包审计 | `apps\desktop\scripts\pack-audit.mjs`（`--stage`/`--source`/`--extra`/`--out`；退出码 0=干净 / 1=有备份文件 / 2=用法错） |
| 打包脚本 | `apps\desktop\scripts\release.mjs`（`--platform=win`、`--work-dir=<dir>`） |
| 站点 | `https://37k1oftzpnj1jrpnbkz.traesite.cn` |

### 11.2 命令

```powershell
# 类型检查（仓库根没有全局 TS，必须用包内的，且用完整相对路径）
packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\server --noEmit
packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\ui --noEmit

# 单测（必须分文件串行；全量并发会 0xC0000142 资源耗尽）
node --test --test-concurrency=1 packages\openfilm\studio\server\library-download-state.test.mjs

# 阶段1 门禁（先起 dev；key 取 C:\Users\USER\.hhai-studio-dev\run.json 的 key 字段）
node apps\desktop\scripts\start.mjs --no-build
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>

# 中文-only 门禁（显式 -Product 指向新包安装目录）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Product <安装目录>

# 外链白名单门禁
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\brand\verify-brand-links.ps1

# 打包前审计
node apps\desktop\scripts\pack-audit.mjs --stage <暂存目录> --source packages\openfilm --out apps\desktop\.release\artifacts\<指纹>-pack-audit.txt

# 正式构建（github 不通，必须同 shell 设环境变量；务必用独立 --work-dir）
$env:OPENFILM_DOWNLOAD_MIRROR='https://ghfast.top'
$env:ELECTRON_MIRROR='https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_CUSTOM_DIR='v44.9.3'
$env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"
cd D:\HHAiStudio; node apps\desktop\scripts\release.mjs --platform=win --work-dir=.release\build-040

# 依赖安装（无全局 pnpm）
npx --yes pnpm@9.15.9 install --frozen-lockfile
```

### 11.3 踩坑清单（不要再试）

| 坑 | 说明 |
|---|---|
| `npm test` 全量并发 | 会 0xC0000142 资源耗尽，203 个文件级失败不可采信 → 改分文件串行 `--test-concurrency=1` |
| `npx tsc` 在仓库根 | 无本地 TS → 用 `packages\openfilm\node_modules\.bin\tsc`，且 `-p` 用完整相对路径 |
| `tsc -p studio/server` | 报 `TS5058: The specified path does not exist` → 必须在 `D:\HHAiStudio` 下用 `-p packages\openfilm\studio\server` |
| PowerShell `$HOME` | 只读自动变量，一赋值脚本就死 → 用 `$studioHome` |
| `Start-Process` 的 ExitCode | 不缓存句柄 → 读成 null → 用 `-PassThru` + `WaitForExit()` |
| `AppendLine` | 产生 CRLF → 显式写 `\n` |
| Node 25 `fs.cpSync` | 遇非 ASCII 路径原生崩 `0xC0000409` → 逐文件 `copyFileSync` + `rename` |
| NSIS `LogicLib` 块内 `Goto` | 栈错乱 → 用纯 NSIS 控制流 |
| `ELECTRON_MIRROR` | 必须 `registry.npmmirror.com/-/binary/electron/`（配 `/mirrors/electron/` 会请求不存在的 `v44.9.3/`） |
| 失败的构建 | **会清空旧安装包** → 必须用独立 `--work-dir` |
| 文件带 BOM 的 `package.json` | `release.mjs:98` 的 `JSON.parse` 直接崩，任何构建都起不来 → 写 JSON 一律 UTF-8 无 BOM |
| 静默安装 | 必须显式 `/D=`；迁移 `.cmd` 结尾有 `pause`，非交互需 `< nul` |

---

## 12. 完工汇报要求

每个任务完成后提交一份四段式汇报：**做了什么 / 产物在哪（绝对路径）/ 怎么验证（真实命令 + 真实退出码 + 关键输出）/ 遗留项**。凡引用证据的地方必须给出文件路径；给不出路径的不得写成"已验证"。证据等级按 `docs\deliverables\TEMPLATE-acceptance-receipt.md` 的三档标注：**① 独立实跑（可计入）/ ② 独立复检（可计入）/ ③ 代补录（不计入独立验收通过）**。
