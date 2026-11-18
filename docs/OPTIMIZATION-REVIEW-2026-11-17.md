# HHAIStudio 优化评估方案（2026-11-17）

> **本文只做评估**：不改任何源码、不改版本号、不触发正式构建/重建、不动 `out\` 下已产出的安装包、不执行 `git init`。
> 全文结论均来自对 `D:\HHAiStudio` 的**只读实测**（脚本扫描 + 字节统计 + 源码定位），引用一律给 `文件:行号`；凡未实测的量一律标注「估算」并给出估算依据。
> **口径③**（设置界面可见 `openfilm.dev`、`openfilm-*` 技术标识符）**有意保留**，本文不建议改动，也不把它列入任何改造项。
> **阶段 2 服务解耦不立项**，本文不含解耦相关建议。

---

## 0. 结论速览

| # | 议题 | 结论 | 一句话理由 |
|---|---|---|---|
| 1 | 安装包体积 | **部分做** | ffmpeg 与 chromium-headless-shell **是运行时必需**（渲染/编码），且运行时**已有缺失自动下载兜底**；但「砍掉」会把代价转成首启与离线能力（用户价值项），不建议。可裁的是 `locales`（48.30 MB）、素材库索引 JSON、esbuild 二进制，合计约 **−60 MiB（解包后）** |
| 2 | 构建耗时与可复现性 | **建议立即做** | 每次构建都会**重新下载 ffmpeg 201 MB**（`release.mjs:134` 先清空 work 目录，`runtime/` 被一起清掉），且构建对环境有硬依赖（实测 `.release-dryrun.log` 曾因 `spawnSync npm ENOENT` 直接失败）；已有 `capture-build-env.mjs` 与 `compare-build-output.ps1`，**缺的是「一键构建入口」与「下载缓存」** |
| 3 | 版本号 0.4.0 切换路径 | **建议立即做（与 P1 feed、P2 签名同一次重建）** | **前提需更正**：lockfile 断言管的是**依赖包版本**，**不拦**应用自身版本号（见 §3.1）；真正必须同批改的是**三个 workspace 包 + `whats-new.ts`** |
| 4 | 版本控制 | **建议排后（先快照，后本地 git）** | 最大的风险不是「没历史」，而是**门禁 1.1 只能靠「与上游副本逐文件比对」来替代 diff**（`verify-stage1.ps1:106`），没有版本差异就自查不了「只改了品牌、没动别的」 |
| 5 | 门禁可移植性 | **建议排后** | 真硬编码只有 **3 处**（其余靠 `$PSScriptRoot` 推导，已经可移植）；真正的门槛是 **1.9.3 在没有构建产物的机器上判 FAIL**（`:1973-1976`），它隐含「已构建」这个前置 |

---

## 1. 安装包体积

### 1.1 现状证据（实测字节）

产物位置：`apps\desktop\.release\win-x64\out\`

- 安装包 `HHAIStudio-Setup-x64.exe` = **313,600,554 字节**（299.07 MiB），SHA256 `EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`（2026-11-17 独立复算）
- 解包目录 `win-unpacked` 合计 = **1,077,861,850 字节**（1027.93 MiB，2750 个文件）
- **压缩比 313,600,554 / 1,077,861,850 ≈ 29.1%**（NSIS solid LZMA）

| 层级 | 路径 | 字节 | MiB | 文件数 |
|---|---|---|---|---|
| 安装包 | `out\HHAIStudio-Setup-x64.exe` | 313,600,554 | 299.07 | 1 |
| 解包 | `win-unpacked\` | 1,077,861,850 | 1027.93 | 2750 |
| ├ 资源 | `resources\` | 691,889,732 | 659.84 | 2674 |
| │ ├ 运行时 | `resources\runtime\` | 497,137,596 | 474.11 | 306 |
| │ │ ├ ffmpeg | `runtime\ffmpeg\` | 210,721,888 | 200.96 | 5 |
| │ │ └ ms-playwright | `runtime\ms-playwright\` | 286,415,708 | 273.15 | 301 |
| │ ├ asar | `resources\app.asar` | 111,642,849 | 106.47 | 1 |
| │ └ asar.unpacked | `resources\app.asar.unpacked\` | 83,001,767 | 79.16 | 2366 |
| │ 　├ openfilm | `unpacked\node_modules\openfilm\` | 51,239,705 | 48.87 | 1877 |
| │ 　│ └ 素材库 | `openfilm\library\` | 44,765,080 | 42.69 | 1695 |
| │ 　├ esbuild | `unpacked\node_modules\esbuild\` | 11,818,169 | 11.27 | 6 |
| │ 　├ playwright-core | `unpacked\node_modules\playwright-core\` | 10,880,617 | 10.38 | 101 |
| │ 　├ @agentclientprotocol | `unpacked\node_modules\@agentclientprotocol\` | 5,405,253 | 5.15 | 205 |
| │ 　├ @earendil-works | `unpacked\node_modules\@earendil-works\` | 2,228,695 | 2.13 | 157 |
| │ 　└ quickjs-wasi | `unpacked\node_modules\quickjs-wasi\` | 1,429,328 | 1.36 | 20 |
| ├ 语言包 | `locales\` | 50,643,459 | 48.30 | 55 |
| ├ 主程序 | `HHAIStudio.exe` | 246,822,912 | 235.39 | 1 |
| ├ 许可证 | `LICENSES.chromium.html` | 20,477,229 | 19.53 | 1 |
| ├ 图形编译 | `dxcompiler.dll` | 25,745,408 | 24.55 | 1 |
| ├ 资源包 | `resources.pak` | 12,436,085 | 11.86 | 1 |
| └ ICU | `icudtl.dat` | 10,875,024 | 10.37 | 1 |

素材库 `library\` 明细（实测）：`templates` 11.07 MiB / `effects` 8.33 / `filters` 5.16 / `text` 4.28 / `search.json` 3.00 / `audio.json` 2.77 / `transitions` 2.70 / `motions` 1.93 / `voices.json` 1.07 / `stickers` 0.71 + `stickers.json` 0.77 / `sounds` 0.54 / `catalogs` 0.22 / `index.json` 0.08 / `tags.json` 0.05 MiB。

**「能不能砍」的决定性事实——运行时是否真需要：**

| 组件 | 结论 | 证据 |
|---|---|---|
| chromium-headless-shell（269.5 MiB） | **运行时必需** | `packages\openfilm\src\host.mjs:9` `import { chromium } from 'playwright-core'`；`:324-339` 启动 headless shell 抽帧渲染 |
| ffmpeg + ffprobe（200.96 MiB） | **运行时必需** | `packages\openfilm\src\doctor.mjs:196` 从 PATH 找 `ffmpeg`/`ffprobe`；`src\encoders.mjs` 用它探测编码器 |
| **两者都已有缺失自动下载兜底** | 可按需下载技术上可行 | `apps\desktop\src\studio-process.mjs:129`、`packages\openfilm\bin\openfilm.mjs:325-326` 在缺 chromium-headless-shell 时自动 `playwright-core install` |

`release.mjs` 的文件头注释（`:12-16`）明确写：「ffmpeg 和 headless browser … 放在应用资源里（`runtime/`）；**用户永远不需要下载任何一个** —— 在慢或被墙的网络上，第一次启动过去就卡在这里」。这是**产品承诺**，不是构建偶然。

`esbuild` 的来历（实测反查 staged npm 树）：`app.asar.unpacked\node_modules\esbuild\lib\downloaded-@esbuild-win32-x64-esbuild.exe` = 11.15 MiB，来源是 `@earendil-works/chord@1.1.0` → `esbuild: 0.28.2`（`chord` 是 Pi agent 的插件打包运行时，桌面端在 `apps\desktop\src\pi-agent.mjs:32` 用到）。**它不是构建期依赖误入**，而是 Pi agent 运行时的传递依赖。

### 1.2 可选方案

| 方案 | 做法 | 解包体积变化 | 安装包变化（估算） | 风险 |
|---|---|---|---|---|
| **S1 语言包裁剪** | electron-builder 配置加 `electronLanguages: ['en-US','zh-CN','ja','ko','es']`（schema 已支持：`app-builder-lib\scheme.json:2094`、`:2790`）。现 55 个 locale 文件，保留 5 个 | **≈ −46 MiB** | **≈ −12 MiB** | 低。应用 UI 支持 en/zh-CN/ja/ko/es 五语（`whats-new.ts` 五语键为证），Electron 自身菜单按 locale 回退 en-US |
| **S2 素材库索引 JSON 压缩** | `search.json` 3.00 + `audio.json` 2.77 + `voices.json` 1.07 + `stickers.json` 0.77 = **7.61 MiB** 改为 gzip/内容协商，读取时解压 | **≈ −6 MiB** | ≈ −2 MiB | 中。**要改读取端代码**，需回归素材库检索与音效搜索 |
| **S3 esbuild 按需化** | 把 11.15 MiB 的 win32-x64 二进制改为按需下载 / 换 esbuild-wasm | **−11.27 MiB** | ≈ −6 MiB | 中高。Pi agent 的插件打包路径依赖原生二进制，wasm 未必等价 |
| **S4 压缩等级** | electron-builder 顶层 `compression: 'maximum'`（schema 支持：`scheme.json:2030`、`:2727`、`:3365`，枚举 `maximum/normal/store`） | 不变 | **≈ −3% ~ −8%（估 10–25 MiB）** | 低。构建变慢；NSIS solid 下体积收益需实测 |
| **S5 砍 ffmpeg / chromium** | 改为首次启动按需下载 | −470 MiB | −120 MiB 以上 | **高**。首启需下载、断网不可用、首次使用体验塌陷；已存在的兜底代码（`studio-process.mjs:129`）说明这是**当初为了解决「慢/被墙网络首次启动失败」而特意做进包的** |
| **S6 删 `dxcompiler.dll`（24.55 MiB）** | 从 Electron 分发里去掉 | −24.55 MiB | −6 MiB | **高**。Electron 的 WebGPU/HLSL 编译器，删掉会在 GPU 初始化时炸 |
| **S7 删 `LICENSES.chromium.html`（19.53 MiB）** | 从安装包移除 | −19.53 MiB | −5 MiB | **中高**。合规/许可证义务，不建议 |

### 1.3 收益 / 风险 / 工作量

- **推荐组合 S1 + S4**（只改 electron-builder 两处配置，零代码改动）：解包 −46 MiB、安装包 **≈ −22 MiB（313.6 MB → 约 291 MB）**；工作量 **0.5 人日**（含一次 `--work-dir=` 试构建实测前后字节差）。
- **可选追加 S2**（−6 MiB 解包）：工作量 1.5–2 人日（要改读取端 + 回归），排在后面。
- **S3**（−11.27 MiB 解包）：要 Pi agent 侧配合，收益/成本比一般，排后。
- **明确不做 S5/S6/S7**：S5 动的是用户价值（首启、离线），S6/S7 动的是稳定性与合规。

### 1.4 推荐

**做 S1 + S4（立即可做，零代码改动）；S2 排后；S5/S6/S7 不做。**

理由：S1 是当前**性价比最高**的一刀（配置一行、覆盖 4.6% 的解包体积）；S4 几乎零成本。真正的大头 ffmpeg + chromium（470 MiB，占解包 46%）**不建议动**——它们的运行时代码路径是确定的、且带自动下载兜底，砍掉只是把构建期的体积换成用户端的等待，与「首次启动不失败」这个已经写进构建脚本注释的产品承诺相悖。

---

## 2. 构建耗时与可复现性

### 2.1 现状证据

构建脚本 `apps\desktop\scripts\release.mjs`（**583 行**）的固定流水线：

| 步骤 | 位置 | 说明 | 是否可跳过/复用 |
|---|---|---|---|
| 构建 shell | `:129` `vite build --config shell/vite.config.ts` | 串行第一步 | ❌ 无开关 |
| 构建 studio UI | `:131` `vite build --config studio/ui/vite.config.ts --emptyOutDir=false` | 串行第二步（**与上一步写不同目录，可并行**） | ❌ 无开关 |
| 清空 work | `:134` `rmSync(work, {recursive:true, force:true})` | 清掉 `.release\win-x64`（**含 `out\` 里的正式安装包与 `runtime\`**） | ❌ 无开关 |
| 复制 stage 五件套 | `:136-151` | src / shell dist / migrate / diagnostics | ❌ |
| `npm pack` | `:152` | 把 `packages\openfilm` 打成 tgz | ❌ |
| `pnpm list` | `:155` | 拉整棵依赖树 | ❌ |
| `npm install --omit=dev --omit=optional` | `:170` | 走网络，装 242 个包 | ❌（无 npm cache 复用约定） |
| **ffmpeg 下载** | `:193` `fetchFfmpeg(join(runtime,'ffmpeg'))` | **201 MB。因为 `:134` 清空了 `runtime\`，每次构建都重下**（`ffmpeg-runtime.mjs:105` 的 `missing` 判定在空目录上恒为「缺」） | ❌ |
| chromium | `:190` 先从 `OPENFILM_PLAYWRIGHT_CACHE` 复制，`:198` 再 `playwright-core install chromium-headless-shell` | 设了缓存变量则本地复制 273 MB（**不下载**）；没设则从 Playwright CDN 下 273 MB | 部分（靠环境变量） |
| electron-builder | `:217` | 打包 1027 MiB → NSIS | ❌ |
| 上游 feed 断言 | `:366` `assertNoUpstreamFeed` | 扫描 out 下 `*.yml`/`product.json` | ❌ 硬阻断 |
| 签名校验 | `:368` `verifyWindowsSignatures` | 有证书时校验安装器 + 应用 exe | 条件执行 |
| 写构建计划 | `:370` `signing-plan.json` | | |

**「可复现」当前的口径问题**：`apps\desktop\scripts\compare-build-output.ps1:1-8` 的注释已写明 ——「安装器本身不可能逐字节相同（NSIS 把构建时间写进去），所以比对的是**结构**，不是哈希」。因此**安装器逐字节可复现在物理上不可能**（叠加签名时间戳后更不可能）。当前能做的、也已经做了的是「结构可复现」：两个 `win-unpacked` 目录树的文件清单 + 每文件 SHA256 + 两个安装器的 7-Zip 条目清单。

**环境脆弱性实测证据**：仓库根 `.release-dryrun.log`（2026-11-16 11:39:50，UTF-16LE）记录了一次失败构建的尾部 —— `Error: spawnSync npm ENOENT`，栈指向 `pack (release.mjs:90)`。即：**没有把 `npm` 放到 PATH（或没有 shim 转发）时，构建在第 5 步就死**，而这个错误与业务无关。

**已有的资产（不要重复造）**：

- `apps\desktop\scripts\capture-build-env.mjs` —— 构建环境快照：产物路径与指纹、工具版本表（构建机 Node / 系统 Node / npm / pnpm / electron / electron-builder / `pnpm-lock.yaml` 的 SHA256）、环境变量表、**已知坑 1–5**、**复核命令 bat 块**、签名开关表；写到 `.release\artifacts\<artifact>.build-env-<stamp>.md`
- `apps\desktop\scripts\compare-build-output.ps1` —— 正式包 vs 临时目录的**结构**比对
- `apps\desktop\scripts\check-signatures.ps1` —— 产物签名状态与证书指纹检查
- `apps\desktop\scripts\release-guard.test.mjs` —— release.mjs 的护栏测试
- `apps\desktop\.release\shim\{npm.exe,pnpm.exe,shim.cjs}` —— 把 npm/pnpm 转发到固定 Node 的转发器（`shim.cjs` 1281 B）

**缺的**：没有任何一个「一条命令产出正式包」的入口。根目录只有 `studio.cmd` / `studio-dev.cmd` / `openfilm.cmd`（**开发启动**，不是发版构建）。

### 2.2 可选方案

| 方案 | 做法 | 收益 | 风险 | 工作量 |
|---|---|---|---|---|
| **B1 一键构建入口** | 新增 `apps\desktop\scripts\build-release.cmd`：把 `capture-build-env.mjs` 「复核命令」那张表落成可执行 bat（PATH、NODE_OPTIONS、4 个镜像变量、playwright 缓存），并让 `capture-build-env.mjs` **从同一份清单读取**（消除两处漂移） | 消除 `spawnSync npm ENOENT` 一类环境失败；发版步骤从「口头/记忆」变成「一条命令 + 一份快照」 | 低。新增文件，不改现有脚本 | 0.5 人日 |
| **B2 ffmpeg 本地缓存** | 与 playwright 同构：新增 `OPENFILM_FFMPEG_CACHE`（或复用 `tools\ffmpeg`，仓库里已有 157.8 MB），构建前复制进 `runtime\`，跳过下载 | **每次构建省 201 MB 下载**；离线可构建 | 低-中。缓存命中要打印来源与哈希；ffmpeg 有版本号（`ffmpeg-runtime.mjs:20-21` 钉死 2 个来源版本），不会拿到错版本 | 0.5 人日 |
| **B3 npm install 复用 / 缓存目录** | 固定 `npm_config_cache` 到仓库外目录；或 stage 未变时跳过重装 | 省网络往返 | 中。跳过重装会有「用了旧 stage」的风险 | 0.5–1 人日 |
| **B4 两个 vite build 并行** | 用 `Promise.all` 并启两个子进程（写不同目录：desktop\shell\dist 与 packages\openfilm\studio\ui\dist，且 `:131` 已用 `--emptyOutDir=false`） | 省一段 UI 构建时间 | 低-中。两个构建吃 CPU，并行不一定更快，需实测 | 0.5 人日 |
| **B5 把「结构可复现」变成发版一步** | 把 `compare-build-output.ps1`（结构比对）+ `capture-build-env.mjs`（环境快照）+ `check-signatures.ps1`（签名）合并成一条 `verify-release.cmd`，正式包产出后必跑，产出一份「比对报告」 | 每次发版都有「与上一版结构一致 / 差异只在预期内」的机器证据；替代当前靠人记的口径 | 低 | 0.5 人日 |
| **B6 固定构建时间戳 / 逐字节可复现** | —— | —— | **物理不可行**：NSIS 写构建时间 + 签名时间戳 | 不做 |
| **B7 上 CI / 推远端** | —— | —— | 当前单机单团队、无凭据管理、无远端仓库 | 不做 |

### 2.3 推荐

**做 B1 + B2 + B5（合计约 1.5 人日）；B3、B4 排后；B6、B7 不做。**

理由：构建耗时的大头不是编译而是**重复下载 201 MB ffmpeg**，且每次失败都可能是「环境没配好」而不是「代码有问题」。B1+B2 直接把这两类失败去掉。B5 则把「可复现」这个词从口号变成可执行的机器判定（结构级），且**完全复用已有脚本**——`capture-build-env.mjs` 已经把环境快照做完了，不该再造第二套。

---

## 3. 版本号 0.4.0 切换路径（与 P1 feed、P2 签名同一次重建）

### 3.1 前提更正（重要）

业务方口径「单独改版本号会被 lockfile 断言拦」**与源码不符**，必须更正后再定方案：

- `release.mjs:171-174` 的断言调用 `versionsOffLock()`，实现见 `apps\desktop\scripts\locked-versions.mjs:71-100`：它把 **staged `node_modules` 里每个依赖包的已装版本** 与 **pnpm-lock.yaml 里该包的锁定版本** 比对，不一致的包列出来并 `throw`。**它比的是依赖版本，与应用自身版本号无关。**
- `release.mjs:160` 直接把 `pkg.version`（`apps\desktop\package.json:3` = `0.3.2`）写进 staged package.json，全程**不与 lockfile 比较**。
- 实测：全仓 `0.3.2` 共 **127 处**命中（源码、文档、QA 运行证据、日志）；**`pnpm-lock.yaml` 内 0 处**（其中 `0.3.280` 是 `@anthropic-ai/claude-agent-sdk` 的版本，属误匹配）。`pnpm-lock.yaml` 的 `importers` 段**不记录 workspace 包的 version**（只有依赖项的 `specifier`/`version`），workspace 依赖记为 `link:../../packages/openfilm`。
- ⇒ **改版本号不需要动 `pnpm-lock.yaml`，也不会让 `--frozen-lockfile` 失败。**

真正必须同批改动的是另外两件事：

1. **三个 workspace 包的版本号必须一致** —— `.changeset\config.json` 的 `fixed: [["openfilm","@openfilm/desktop","@openfilm/shared"]]` 已经把它们绑成固定组；仓库装了 `@changesets/cli`，**这就是官方的版本号推进方式**。
2. **`whats-new.ts` 必须同步** —— `packages\openfilm\studio\ui\src\lib\whats-new.test.ts` 读 `packages\openfilm\package.json` 的 version，断言该版本在 `whats-new.ts` 里有对应的说明（`RELEASE.version` + 五语 notes，每语 1–24 条）。**不改 `whats-new.ts`，`packages/openfilm` 的测试直接失败** —— 这才是真正的「拦」。

> 顺带一条文档勘误：`apps\desktop\scripts\capture-build-env.mjs` 的「已知坑 5」写「release.mjs 会断言安装后的包与 lockfile 一致，改版本号要跟着改依赖」，**这句话把「依赖版本」和「应用版本」混为一谈**，会误导后续操作。正确口径是：**改版本号要三个 workspace 包一起改 + 写 `whats-new.ts`**（与依赖无关）。

### 3.2 版本号究竟被哪些地方消费（决定「必须同批改动」清单）

| 消费点 | 位置 | 取的是哪个版本号 |
|---|---|---|
| exe 的文件版本 / 产品版本资源 | `release.mjs` `windowsResources()`：`const [major,minor,patch] = pkg.version.split('.')` → `info.setFileVersion(...)` | **`apps\desktop\package.json`** |
| staged 应用包版本 | `release.mjs:160` `version: pkg.version` | `apps\desktop\package.json` |
| `npm pack` 产出的 tgz 名 → `openfilm: file:../openfilm-<ver>.tgz` | `release.mjs:152-153` | **`packages\openfilm\package.json`** |
| `/api/health` 返回的 `version` | 实测 `qa\stage1\.d16-app.txt:29` → `{"product":"openfilm-studio","version":"0.3.2",...}` | **`packages\openfilm\package.json`** |
| 更新后弹出的「本次更新带来了什么」 | `packages\openfilm\studio\ui\src\lib\whats-new.ts:21` `"version": "0.3.2"` | `packages\openfilm\package.json`（由测试绑定） |

⇒ **两个包必须同版本号**，否则会出现「exe 显示 0.4.0、但 `/api/health` 与更新说明仍报 0.3.2」的分裂。

### 3.3 必须同批改动的文件清单

| # | 文件 | 改什么 | 谁改 |
|---|---|---|---|
| 1 | `apps\desktop\package.json:3` | `0.3.2` → `0.4.0` | changesets（`fixed` 组自动同步三包） |
| 2 | `packages\openfilm\package.json:3` | `0.3.2` → `0.4.0` | 同上 |
| 3 | `packages\shared\package.json:3` | `0.3.2` → `0.4.0` | 同上（`fixed` 组第三员） |
| 4 | `packages\openfilm\studio\ui\src\lib\whats-new.ts:21` 起 | `version` → `0.4.0`、`date` → 发布日、**五语 notes**（en / zh-CN / ja / ko / es，每语 1–24 条） | 产品（不写则测试失败） |
| 5 | `apps\desktop\CHANGELOG.md`、`packages\openfilm\CHANGELOG.md`、`packages\shared\CHANGELOG.md` | 0.4.0 条目 | changesets 生成或手写 |
| 6 | `docs\RELEASE-NOTES-0.4.0.md`（新建） | 0.4.0 发布说明 + 新指纹 | 产品文档 |
| 7 | `docs\BRANDING-SCOPE.md:25-27`、`docs\brand-scope\BRANDING-SCOPE.md` | 版本号与产物指纹回填（口径文件） | 品牌口径负责人 |
| 8 | `docs\RELEASE-CHECKLIST.md` | 版本号与指纹回填 | 本文档作者（独占） |
| 9 | `部署说明.md`（若有版本号出现） | 版本号 | 产品文档 |
| 10 | `apps\desktop\scripts\capture-build-env.mjs:21` | 默认 artifact 名里的 `0.3.2`（**可选**：改成显式传参更稳） | 构建 |

> **不需要改**：`pnpm-lock.yaml`（见 §3.1）。

### 3.4 最短可靠操作序列（0.4.0 + P1 feed + P2 签名，一次重建完成）

> 贯穿原则：**正式重建前一切验证都在 `--work-dir=` 指向的临时目录做**（`release.mjs:56-58` 的 `--work-dir` 开关），因为 `:134` 会清空 `.release\win-x64`（`out\` 里的正式安装包在它里面）。`.release\artifacts\` 是 `work` 的**兄弟目录**，不在清理范围内，**不可变副本不会被清掉**。

**第 0 步 · 两个前置决策（阻塞项，做不到就不能同批）**

- **P1 自有更新地址**：必须是自己的根地址，**不能含 `openfilm.dev`**。`release.mjs:104-109` 会在 `--feed` 命中 `openfilm.dev` 时直接 `throw`；`assertNoUpstreamFeed`（`:525-547`）还会在构建末尾扫 `out` 下的 `*.yml`/`product.json` 与 staged product.json 再拦一次。
  ⚠️ **注意 `--feed` 给的是「根地址」**：`release.mjs:100` 会拼成 `${updates}/win/x64`，electron-builder 再把 `latest.yml` 写进 `out\`，`latest.yml` 里的安装器 URL 指向 `https://<你的根>/win/x64/HHAIStudio-Setup-x64.exe`。**上传是你自己的事，构建不负责上传**（`publish` 只影响 yml 生成，不传文件）。
- **P2 证书**：`windows-signing.md` 状态行写明「机制已实现、真证书未验证（**证书还没买**）」。真证书未到位时，只能用**自签测试证书**跑通路径（`verifyWindowsSignatures` 的注释明写「a test certificate (self-signed) counts」）。
  另需确认 `signtool.exe` 可用（`findSignTool()`：`%LOCALAPPDATA%\electron-builder\Cache\winCodeSign` 或 Windows SDK，或 `--sign-tool=` / `WIN_SIGNTOOL_PATH` 指定），否则构建在签名阶段直接报错。

**第 1 步 · 推进版本号（用 changesets，不手改）**

```
pnpm changeset            # 选 openfilm / @openfilm/desktop / @openfilm/shared → minor
pnpm version              # 固定组自动把三包版本一起抬到 0.4.0 并写三份 CHANGELOG
```

**第 2 步 · 写 0.4.0 的更新说明（不做这步，测试必失败）**

改 `packages\openfilm\studio\ui\src\lib\whats-new.ts:21`：`version` → `0.4.0`、`date` → 发布日、五语 notes 各 1–24 条。

**第 3 步 · 锁文件同步验证（结论：无需同步，但要留证）**

```
pnpm install --lockfile-only
```
然后核对 `pnpm-lock.yaml` 的 SHA256 与 `capture-build-env.mjs` 记录的基线一致（该脚本会把 `pnpm-lock.yaml` 的 SHA256 写进环境快照）。**一致即证明版本号变更没有牵动依赖锁定**；有 git 之后（§4）也可以直接 `git diff pnpm-lock.yaml` 判定为空。

**第 4 步 · 跑测试（确认版本切换没破任何东西）**

```
pnpm --filter openfilm test          # 含 whats-new.test.ts（版本 ↔ 说明绑定）
pnpm --filter @openfilm/desktop test
```

**第 5 步 · 文档口径同步**（§3.3 第 6–9 项），注意「指纹」要等正式包出来后再回填。

**第 6 步 · 试构建（**必须带 `--work-dir`，不碰正式目录**）**

```
node apps\desktop\scripts\release.mjs --platform=win --arch=x64 ^
  --feed=https://<你的自有根地址> ^
  --sign=<证书.pfx> --sign-pass=<密码> ^
  --work-dir=D:\HHAiStudio\apps\desktop\.release\verify-040
```

**第 7 步 · 试构建产物校验（三条，全是现成脚本）**

```
powershell -File apps\desktop\scripts\check-signatures.ps1 ^
  -Out D:\HHAiStudio\apps\desktop\.release\verify-040\out -Thumbprint <证书指纹>
powershell -File apps\desktop\scripts\compare-build-output.ps1        # 结构比对
node apps\desktop\scripts\capture-build-env.mjs --artifact=<试构建产物名>
```

**第 8 步 · 正式重建（一次完成 0.4.0 + P1 + P2）**

```
node apps\desktop\scripts\release.mjs --platform=win --arch=x64 ^
  --feed=https://<你的自有根地址> ^
  --sign=<证书.pfx> --sign-pass=<密码>
```
（不带 `--work-dir` → 写 `.release\win-x64\out\`。构建会清空该目录，所以**开跑前确认 `artifacts\` 里的不可变副本还在**——它不在清理范围内，但要先确认上一版的副本没被误删。）

**第 9 步 · 正式产物三件套**

1. `capture-build-env.mjs --artifact=HHAIStudio-Setup-x64-0.4.0-<短哈希>` → 生成环境快照
2. 算安装器 SHA256 + 写 `.release\artifacts\HHAIStudio-Setup-x64-0.4.0-<短哈希>.exe` 不可变副本 + 旁注 `.sha256.txt`
3. 把新指纹回填 §3.3 第 6–8 项（发布说明 / BRANDING-SCOPE / RELEASE-CHECKLIST）

**第 10 步 · 门禁**

```
powershell -File qa\stage1\verify-stage1.ps1 -StudioPort 4748
powershell -File qa\g2\verify-g2-legacy-cleanup.ps1 -SetupPath <新安装包路径>
```
（`verify-stage1.ps1` 的 1.6 需要 Studio 实机在跑；`verify-g2` 需要 `-SetupPath` 指向新包，否则它会拿旧包判。）

### 3.5 收益 / 风险 / 工作量

- **收益**：一次重建同时落地 0.4.0 + P1 自有更新通道 + P2 签名，**避免三次重建三份指纹**（当前每份指纹都要回填 3 个文档），把发版成本从「3×」压到「1×」。
- **风险**：① P1 地址若含 `openfilm.dev` 会被 `release.mjs:104` 直接拦下（好事）；② P2 签名**失败不会让构建失败**（electron-builder 的签名队列只 `log.warn`，见 `windows-signing.md` §3）→ **必须靠 `verifyWindowsSignatures`（`:487-505`）与 `check-signatures.ps1` 把关**，别把「构建成功」当成「已签名」；③ 忘了写 `whats-new.ts` → `whats-new.test.ts` 失败；④ 版本号分裂（只改一个包）→ exe 与 `/api/health` 版本不一致。
- **工作量**：版本推进 + 说明 0.5 人日；试构建 + 校验 0.5 人日；正式重建 + 指纹回填 0.5 人日 → **合计约 1.5 人日**（不含 P1 地址申请与证书采购的等待时间）。

### 3.6 推荐

**做，且与 P1、P2 同一次重建。** 但**版本号本身不是被 lockfile 拦的**——真正要防的是「三包版本不一致」和「whats-new 没写」这两件事，前者用 changesets 的 `fixed` 组解决，后者用 `whats-new.test.ts` 兜住。**不建议单独改版本号**：改完必然要重建一次，重建就要重出指纹、重回填 3 个文档，不如和 P1/P2 搭车。

---

## 4. 版本控制

### 4.1 现状证据

- **仓库根没有 `.git`**（实测 `Test-Path D:\HHAiStudio\.git` = False）。`D:\HHAiStudio` 是一个**没有版本控制的工作目录**。
- 但根目录**留有 git 时代的配置**：`\.gitattributes`、`\.gitignore`、`\.gitleaks.toml` —— 说明它是从上游（有 git 的 OpenFilm）复制/派生来的，这些文件目前**只起「给 git 用」的作用，而 git 并不存在**。
- `.gitignore` 现状（全文）：`node_modules/`、`.pnpm-store/`、`dist/`、`.release/`、`*.tsbuildinfo`、`.dev/`、`.film/`、`.openfilm/`、`.env*`、`.DS_Store`、`*.log`。
  - 注意这些模式**都没有前导斜杠**（如 `.release/`），因此**在任意层级都匹配** → `apps\desktop\.release\`（7671.2 MB）、`node_modules\`（1394.9 MB）、`apps\desktop\.dev\`（38.0 MB）**已被覆盖** ✓。
- `.gitleaks.toml` 现状：基于 gitleaks 默认规则，**两条 allowlist** ① `packages/openfilm/studio/server/(providers/)?[\w-]+\.test\.mjs$`（测试里的假 key）② `packages/openfilm/library/vectors.json$`（向量 id）。文件头注释写明「Read by CI (`gitleaks git`) and by `pnpm audit:public` (`gitleaks dir`)」。

**实测各目录体积（决定 git init 的风险面）**

| 目录 | 体积 | 文件数 | 现有 `.gitignore` 是否覆盖 |
|---|---|---|---|
| `apps\desktop\.release\` | 7671.2 MB | 76896 | ✅ `.release/` |
| `node_modules\` | 1394.9 MB | 39323 | ✅ `node_modules/` |
| `tools\` | **241.1 MB** | 16 | ❌ **未覆盖**（node 83.3 MB + ffmpeg 157.8 MB） |
| `packages\openfilm\` | 60.8 MB | 2577 | ❌ 未覆盖（其中 `library\` 46.39 MB / `studio\` 11.91 MB） |
| `apps\desktop\.dev\` | 38.0 MB | 227 | ✅ `.dev/` |
| `qa\` | 7.7 MB | 136 | ❌ 未覆盖（含 `qa\stage1\.snapshots\` 2.63 MB、运行证据文本） |
| `docs\` | 7.3 MB | 19 | ❌ 未覆盖（应当入库） |
| `apps\desktop\scripts\asar-extract-tmp\` | 0.1 MB | 5 | ❌ 未覆盖（**临时解包产物**，其 package.json 还钉着 `file:../openfilm-0.3.2.tgz`） |
| `apps\desktop\build-icon-backup-2026-11-16\` | 0.3 MB | 6 | ❌ 未覆盖（一次性备份） |
| `projects\` / `tmp\` / `deliverables\` / `NVIDIA Corporation\` | 0.7 / 0.4 / 0.0 / 0.0 MB | — | ❌ 未覆盖（`projects` 是用户项目目录） |
| 根 `*.log` | 22 KB | 3 | ✅ `*.log` |

**敏感面**：`.gitignore` 已排除 `.env*` ✓；但 `qa\stage1\.d7-run-EF99E4A3.txt:2` 这类**运行证据文本里含 Studio 运行 key**（`key=3a001937-…`），目前既没被忽略、也没被加密——一旦入库，泄露面从「本机一个文件」扩大到「整个历史」。

**没有 git 的真实代价（按对本项目的实际影响排序）**

1. **门禁 1.1 只能靠「与上游副本逐文件比对」替代 diff** —— `verify-stage1.ps1:106` 的 `-SourceRoot` 默认指向 `D:\HAIStudio\Openfilm1`（实测该副本在本机存在），`:551-587` 拿它做目录结构与文件清单比对。**这正是「没有版本差异就自查不了『只改了品牌、没动别的』」的根因**：门禁被迫去跟一个**上游副本**比，而不是跟自己**改了什么**比。
2. **无法追溯「这个安装包对应哪一份源码状态」** —— 现在只能靠 `capture-build-env.mjs` 的哈希 + `artifacts\` 副本 + `qa\stage1\.last-run-EF99E4A3.txt` 三处人工对齐。
3. **误删/损坏无回滚** —— `.backups\` 只有 2 个文件、0.0 MB。
4. **泄露扫描半失效** —— `.gitleaks.toml` 的 `gitleaks git` 路径**当前根本跑不了**（没有仓库），只有 `gitleaks dir`（`pnpm audit:public` 用的那条）能用，也就是**没有历史扫描**。
5. **无法做「只改了什么」的评审** —— 本轮这类评估/文档工作，全程只能靠文件覆盖，没有 diff 可言。

### 4.2 三个方案的对比

| 维度 | A. 只做 `git init`（本地仓库，不推远端） | B. 只做纯本地快照 | C. 两者（**推荐**） |
|---|---|---|---|
| 恢复能力 | 强（可回滚到任意一次提交） | 中（只能回到快照时点） | 强 |
| 差异自查（diff） | ✅ 有 | ❌ 无 | ✅ 有 |
| 门禁 1.1 的改造价值 | ✅ 可从「与上游副本比」升级为「与基线提交比」 | ❌ 无 | ✅ 有 |
| 泄露扫描 | ✅ `gitleaks git` 可用（可扫历史） | ❌ 仍只能 `dir` | ✅ |
| 风险 | **中**：`git add -A` 前若 `.gitignore` 没补齐，会把 `tools\` 241 MB、`packages\openfilm\library\` 46 MB、`qa\` 运行证据（含 key）写进对象库 | 低（只读拷贝，不改仓库任何文件） | 中（B 先做，风险被 B 兜住） |
| 工作量 | 0.5–1 人日 | 0.5 人日（一次性） | 1.5 人日 |
| 对本项目最痛点的解决 | 解决「差异自查」 | 只解决「误删可恢复」 | 全解决 |

### 4.3 与 `.gitignore` / `.gitleaks.toml` 的冲突评估

1. **`.gitleaks.toml` 与 `.gitignore` 机制正交，本身不冲突**（一个管扫描规则，一个管入库范围）。
2. **但有一个真实冲突**：`.gitleaks.toml` 的第二条 allowlist 指向 `packages/openfilm/library/vectors.json$`。如果为了瘦身把整个 `packages/openfilm/library\`（46.39 MB）加进 `.gitignore`，这条 allowlist 就**永远命中不到**，等于把该文件放进扫描盲区。
   **解决**：忽略时用否定规则保留它 —— `packages/openfilm/library/` + `!packages/openfilm/library/vectors.json`。
   （若决定整库入库，则无此问题，代价是入库体积 +46 MB。）
3. **`.gitignore` 需补的条目（实测得出）**：

```
tools/                              # 241.1 MB：构建机自带 node + ffmpeg，不是源码
apps/desktop/scripts/asar-extract-tmp/   # 临时解包产物（package.json 钉着 openfilm-0.3.2.tgz）
apps/desktop/build-icon-backup-*/   # 一次性图标备份
qa/stage1/.snapshots/               # 运行期快照
qa/stage1/.empty-home/
qa/stage1/.g2-d7-failtest/
qa/stage1/.d*.txt                   # 运行证据（含 Studio 运行 key）
qa/stage1/.last-run-*.txt
qa/stage1/.after-*.txt
projects/                           # 用户项目目录
tmp/
deliverables/
packages/openfilm/library/          # 46.39 MB 素材库（+ 例外：!vectors.json）
```

4. **入库体积估算**：若忽略 `library\`，首提交对象量级 **≈ 40–60 MB**（`packages\openfilm\studio\` 11.9 + `qa\stage1\fixtures\` 1.0 + `docs\` 7.3 + `apps\desktop` 源码与 `shell\dist` 等）；若整库入库，**≈ 85–110 MB**。两者都可接受。
5. **`.gitattributes` 已在**：正好用来固定 LF（`.md` UTF-8 无 BOM / `.ps1` UTF-8 BOM 的仓库约定），init 后应确认它没被 `.gitignore` 误伤（当前没有）。

### 4.4 推荐与迁移步骤

**推荐方案 C（先 B 再 A），本轮不执行。**

**第 1 步（今天就能做，1 小时内，零风险）—— 方案 B：仓库外全量快照**

1. 快照目标目录放在**仓库外**（如 `D:\HHAiStudio-snapshots\2026-11-17\`），不要放仓库内（否则又是一个 9.7 GB 的未忽略目录）。
2. 用 `robocopy` 或 7-Zip 做完整拷贝（含 `node_modules\` 与 `tools\`，因为它们是「构建能不能跑起来」的一部分）。
3. 同时生成一份 SHA256 清单（对 `pnpm-lock.yaml`、`apps\desktop\package.json`、`packages\openfilm\package.json`、`docs\`、`.gitleaks.toml`、`.gitignore` 这类关键文件至少要逐个记哈希）。
4. 验收标准：**随机抽 5 个关键文件，比对快照与源文件哈希一致**。

**第 2 步（快照完成后）—— 方案 A：本地 git**

1. 按 §4.3 第 3 条**先补 `.gitignore`**（这一步不能省，否则 `git add -A` 会把 4 GB 级内容写进对象库）。
2. `git init -b main`。
3. `git config core.autocrlf false`（与仓库既有 `.gitattributes` 配合固定 LF；本仓库 `.md` 必须 UTF-8 无 BOM + LF，`.ps1` 必须 UTF-8 BOM —— **autocrlf=true 会破坏这条约定**）。
4. `git add -A` → **`git status --porcelain` 必须逐条核对**：不能出现 `node_modules/`、`tools/`、`.release/`、`packages/openfilm/library/`（除 `vectors.json`）、`qa/**/*.txt` 里的运行证据。
5. 首次提交（建议 message 里写明「基线快照：对应 0.3.2 R1 图标版产物指纹 EF99E4A3…EDC14D」）。
6. 之后每次发版前跑 `gitleaks dir .`（或 `pnpm audit:public`）；仓库有历史后可跑 `gitleaks git`。
7. **只做本地提交，不推远端**（当前无远端、无凭据管理、无 CI）。

**明确不做**：推远端 / 上 CI / 引入托管平台；把 `node_modules` 或 `.release` 任何形式入库。

---

## 5. 门禁可移植性

### 5.1 现状证据

**`qa\stage1\verify-stage1.ps1`**（制定时 2491 行 / 169 处 `Add-Result`；2026-11-17 15:5x 实测 2740 行 / 183 处调用；核心 1.1–1.10，每次实跑 55 条结果 = 50 PASS / 2 WARN / 3 SKIP；附加 ADV-*）

| 行号 | 内容 | 性质 | 对可移植性的影响 |
|---|---|---|---|
| `:106` | `[string]$SourceRoot = 'D:\HAIStudio\Openfilm1'` | **外部上游副本路径（默认值）** | **高** —— 这是 1.1「目录结构复制完整性比对」的唯一依据（`:551-587`）。不可达时降级为 **WARN**（`:585-587`），不判 FAIL → 不会误阻断，但 **1.1 这项在其他机器上等于永久失效** |
| `:482` / `:484` | `$Root = 'D:\HHAiStudio'` 兜底 | 仅当 `$PSScriptRoot` 推导失败时用 | 低 —— 正常走 `:477-487` 的自推导路径，**实际已可移植** |
| `:270-273` | 端口→studioHome 映射：4748 / 4757 / 4777 / 4767（+ `OPENFILM_BENCH_DIR`） | 常量表 | 中 —— 换端口必须改脚本 |
| `:108` | `$StudioHost = '127.0.0.1'` | 默认值，**已参数化** ✓ | 无 |
| `:1453` | 帮助文本里的端口提示 | 文档 | 无 |
| `:1889` | 注释「门禁**不依赖任何外部路径**」 | 声明 | ✅ 1.9 的 R1 基准在 `qa\stage1\fixtures\brand-icons\`（实测 1.00 MB，13 文件）**仓库内自带**，这一块已经做对了 |
| `:1951-1981` | **1.9.3「构建产物 dist 已按 R1 重建」** | 依赖 `packages\openfilm\studio\ui\dist` 与 `apps\desktop\shell\dist` | **高** —— dist 不存在 → 判 **FAIL**（`:1956`、`:1974`）。**在一台没跑过 `pnpm build` 的干净机器上，核心检查直接 FAIL** |
| `:2416` / `:2442-2486` | 核心 FAIL > 0 → `exit 1`；ADV-* 不影响退出码 | 判定规则 | — |
| `:1456` | `$base = 'http://' + $StudioHost + ':' + $StudioPort` | 1.6 实机探测 | ✅ 已参数化；不传 `-StudioPort` 时 1.6 记 SKIP（不阻塞）✓ |

**`qa\g2\verify-g2-legacy-cleanup.ps1`**（430 行）

| 行号 | 内容 | 性质 | 对可移植性的影响 |
|---|---|---|---|
| `:28` | `[string]$SetupPath = 'D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe'` | **产物绝对路径（默认值）** | **高** —— 换机或换产物路径即失效（实测该文件在本机存在，所以本机能跑） |
| `:31` | `[string]$EvidenceDir = 'D:\HHAiStudio\apps\desktop\.release\g2'` | 证据输出目录 | 中 —— 写死到仓库内，换机即失效 |
| `:37-38` | `$OldId='dev.openfilm.desktop'` / `$NewId='dev.hhai.studio'` | **G-2 的语义本身** | **不可改**，必须保留 |
| `:60` | `$ReleasePort = 4748` | 常量 | 中 |
| `:20-22`、`:24` | 脚本自陈「用假的旧安装态自证…真实上游机器上还要再验一遍」+ 示例路径 | 声明/文档 | 自陈边界清楚 ✓ |

**结论**：真硬编码路径只有 **3 处**（`verify-stage1.ps1:106`、`:482/484`；`verify-g2:28`、`:31` 实为 4 个默认值，但 `:482/484` 是死代码兜底）。其余（Root 自推导、基准内置、端口可覆盖、SKIP 语义）**已经做对了**。真正卡住门禁可移植性的是 **1.9.3 的隐含前置「已构建」**。

### 5.2 改造清单

**A 类 · 可参数化（纯机械改动，不改任何判定语义）**

| # | 文件:行 | 现状 | 改法 |
|---|---|---|---|
| A1 | `verify-stage1.ps1:106` | `$SourceRoot = 'D:\HAIStudio\Openfilm1'` | 默认改 `''`；`:551-587` 在为空时判 **SKIP**（而非现在的 WARN）——「没做」比「做了但通过」诚实 |
| A2 | `verify-stage1.ps1:482`、`:484` | 兜底 `'D:\HHAiStudio'` | 改 `''` 并在为空时报错退出（正常路径 `:477-487` 已能推导） |
| A3 | `verify-g2:28` | 硬编码 SetupPath | 默认 `''`，为空时由 `$PSScriptRoot` 推导 `..\..\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`，或新增 `-Out` 目录参数 |
| A4 | `verify-g2:31` | 硬编码 EvidenceDir | 默认 `''`，为空时用 `$env:TEMP\HHAIStudio-g2`（证据不再写进仓库） |
| A5 | `verify-stage1.ps1:270-273`、`verify-g2:60` | 端口常量 | 抽成 `-ReleasePort 4748 / -DevPort 4757 / -PreviewPort 4777 / -BenchPort 4767`，**默认值不变** |

**B 类 · 可跳过 / 可降级（按环境条件降级，不放宽判定标准）**

| # | 位置 | 现状 | 改法 |
|---|---|---|---|
| B1 | 1.1（`:551-587`） | 上游副本不可达 → **WARN** | 无 SourceRoot → **SKIP**（并提示「本次未做复制完整性比对」） |
| B2 | **1.9.3（`:1951-1981`）** | 无 dist → **FAIL** | 引入 `-Mode source\|release`：**source 模式**（无构建产物、只查源码）判 SKIP；**release 模式**（发版前验收）**保持 FAIL 硬阻断** |
| B3 | 1.6 实机探测 | 无 `-StudioPort` → SKIP | **已具备，不改** ✓ |
| B4 | ADV-* 附加检查 | `-SkipAdvisory` 开关 | **已具备，不改** ✓ |
| B5 | `verify-g2` 的「假态自证」 | 脚本自陈不能代替真机 | 加 `-RealOnly`：只做真机复核，跳过造假态 |

**C 类 · 必须保留为硬阻断（不参数化、不降级、不动）**

| # | 项 | 位置 | 理由 |
|---|---|---|---|
| C1 | 1.9 R1 图标一致性（**基准缺失即 FAIL，绝不静默跳过**） | `verify-stage1.ps1:1889` 注释明写 | 品牌硬口径 |
| C2 | 1.7 白标化：显示文本 0 残留 = FAIL；标识符位置 = WARN | 同上 | **口径③：标识符残留有意保留，只降级不删除** |
| C3 | 1.3.11 appId 与 `flavor.bundleId` 同源（G1） | `:774-775` | 与上游抢注册表键 / AUMID |
| C4 | 1.5 依赖安装只读校验 | 脚本内 | 基本盘 |
| C5 | G-2 的上游标识语义（`$OldId` / `$NewId`） | `verify-g2:37-38` | G-2 的定义本身 |
| C6 | `assertNoUpstreamFeed` | `release.mjs:525-547` | 构建期硬阻断：绝不能把用户指向上游更新 |
| C7 | `verifyWindowsSignatures` | `release.mjs:487-505` | P2 签名硬阻断（签名失败不自动失败构建，只能靠它） |
| C8 | 退出码规则：核心 FAIL > 0 → `exit 1` | `verify-stage1.ps1:2442-2486` | 门禁的意义所在 |

### 5.3 工作量与风险

- **A 类 5 处 ≈ 0.5 人日**；**B 类 5 处 ≈ 0.5 人日**（其中 B2 的 `-Mode` 开关是唯一需要动判定逻辑的地方，≈ 0.3 人日）；**C 类 0**。**合计约 1 人日。**
- **风险**：① B2 引入 `-Mode` 后，**发版验收必须显式用 `-Mode release`**，否则 1.9.3 被跳过 = 丢掉「源改了但没重建」这条最硬的回归网 → 缓解：把 `-Mode release` 写进 §3.4 的发版命令序列与 `RELEASE-CHECKLIST`；② A1/B1 把 1.1 从 WARN 变 SKIP 后，**「WARN 数」不再反映复制完整性** → 缓解：报告里显式打印「1.1 未执行（无 SourceRoot）」。
- **收益**：门禁可以在**任何一台装了 Node + PowerShell 5.1 的机器**上跑出有意义的结果，而不是「一离开 `D:\HHAiStudio` 就大面积降级为 WARN」。

### 5.4 推荐

**建议排后，但先做两个零风险点（A1、A3）。**

理由：当前门禁在本机是**能跑出真实结论的**（上游副本 `D:\HAIStudio\Openfilm1` 实测存在），门禁也不是当前发布的瓶颈；它的价值会在**多人协作 / 换机器**时才被放大。所以排在 P1/P2/版本号这批事情之后。但 A1（`SourceRoot` 默认值）和 A3（g2 的 `SetupPath`）这两处**真硬编码**是 5 分钟的活，值得顺手做掉——尤其 A3：**g2 脚本默认指向的安装包路径在版本号切换后极易指向旧包**（§3.4 第 10 步已显式传 `-SetupPath`，但默认值仍是个陷阱）。

---

## 6. 决策表

### 6.1 建议立即做

| # | 事项 | 归属 | 工作量 | 判定依据 |
|---|---|---|---|---|
| 1 | **0.4.0 + P1 feed + P2 签名同一次重建**（含 `whats-new.ts` 五语说明、三包版本一致、指纹回填 3 个文档） | §3 | 1.5 人日 | 省掉 2 次重复重建与重复回填；P1/P2 一次性落地 |
| 2 | **一键构建入口** `build-release.cmd`（复用 `capture-build-env.mjs` 的环境变量清单，消除 `spawnSync npm ENOENT` 类失败） | §2 B1 | 0.5 人日 | `.release-dryrun.log` 实测失败证据 |
| 3 | **ffmpeg 本地缓存**（每次构建省 201 MB 下载） | §2 B2 | 0.5 人日 | `release.mjs:134` 清空 runtime → `:193` 每次重下 |
| 4 | **`locales` 裁剪 + `compression: 'maximum'`**（两处 electron-builder 配置，零代码改动） | §1 S1+S4 | 0.5 人日 | 实测 `locales` 50,643,459 B；schema 支持 `electronLanguages` 与 `compression` |
| 5 | **今天的仓库外全量快照 + SHA256 清单**（方案 B） | §4 | 0.5 人日 | 无 git 状态下唯一零风险的历史 |

### 6.2 建议排后

| # | 事项 | 归属 | 工作量 | 排后理由 |
|---|---|---|---|---|
| 6 | **发版校验一条命令**（`compare-build-output` + `capture-build-env` + `check-signatures` 合并） | §2 B5 | 0.5 人日 | 已有脚本，只差编排；等 0.4.0 那次重建跑顺后再固化 |
| 7 | **门禁 A 类参数化 + B 类降级**（含 `-Mode source\|release`） | §5 | 1 人日 | 本机可跑；价值在协作场景放大 |
| 8 | **`.gitignore` 补齐 → `git init` → 首次提交（只本地，不推远端）** | §4 方案 A | 0.5–1 人日 | 先有快照兜底再动；且需先解决 `library\vectors.json` 的 allowlist 冲突 |
| 9 | **素材库索引 JSON 压缩**（`search/audio/voices/stickers` 共 7.61 MiB → gzip） | §1 S2 | 1.5–2 人日 | 要改读取端 + 回归；收益只有约 6 MiB |
| 10 | **esbuild 按需化 / esbuild-wasm**（11.27 MiB） | §1 S3 | ≥1 人日 | 要 Pi agent 侧配合；收益与成本比一般 |
| 11 | **npm install 缓存复用 / 两个 vite build 并行** | §2 B3/B4 | 1–1.5 人日 | 收益依赖实测；先做 B1/B2 看剩下的时间分布 |

### 6.3 不建议做

| # | 事项 | 不做的理由 |
|---|---|---|
| 12 | **砍掉 ffmpeg / chromium-headless-shell 改为按需下载** | 两者是**运行时必需**（`host.mjs:9,324-339`、`doctor.mjs:196`、`encoders.mjs`）；运行时**已有自动下载兜底**（`studio-process.mjs:129`、`bin\openfilm.mjs:325-326`），技术上可行，但代价是**首启要下载、断网不可用** —— 这正是当初特意把它们打进包要解决的问题（`release.mjs:12-16` 注释原文） |
| 13 | **删 `dxcompiler.dll`（24.55 MiB）/ 删 `LICENSES.chromium.html`（19.53 MiB）** | 前者是 Electron 的 WebGPU 编译器（删掉会在 GPU 初始化时炸），后者是许可证义务 |
| 14 | **改设置界面可见的 `openfilm.dev` / `openfilm-*` 技术标识符** | **口径③，有意保留（D-04）**；本文不建议，也不列入任何改造项 |
| 15 | **追求安装器逐字节可复现** | 物理不可能：NSIS 写构建时间 + 签名写时间戳（`compare-build-output.ps1:1-8` 已写明）。口径应改为「**结构可复现**」 |
| 16 | **推远端 / 上 CI / 引入托管平台** | 当前单机单团队、无凭据管理、无远端仓库；成本远大于收益 |
| 17 | **阶段 2 服务解耦相关改造** | **不立项**，本文不含此类建议 |
| 18 | **单独改版本号（不与 P1/P2 同批）** | 改完必然要重建一次、重出指纹、重回填 3 个文档；搭车成本为零 |

---

## 7. 每项的第一步落地点

| # | 议题 | **第一步（具体到文件与动作）** | 完成判据 |
|---|---|---|---|
| 1 | 体积 | 在 `apps\desktop\scripts\release.mjs` 的 electron-builder 配置里加 `electronLanguages: ['en-US','zh-CN','ja','ko','es']` 与顶层 `compression: 'maximum'`，然后用 `--work-dir=apps\desktop\.release\size-test` 做一次**试构建**，用同一套字节统计脚本对比 `locales` 与安装包字节 | 拿到「试构建 vs 现行包」的实测字节差；确认真实收益再决定是否进正式包（**不要凭估算直接改正式包**） |
| 2 | 构建 | 写 `apps\desktop\scripts\build-release.cmd`：把 `capture-build-env.mjs` 的环境变量表落成可执行 bat，**并让 `capture-build-env.mjs` 从同一份清单读**（消除两处漂移） | 在**一台没配过任何环境变量的干净 shell** 里跑 `build-release.cmd`，构建不再出现 `spawnSync npm ENOENT` |
| 3 | 版本号 | 先落两个前置决策：**P1 自有更新根地址**（不含 `openfilm.dev`）+ **P2 证书可用性**（没买就先用自签测试证书）；随后 `pnpm changeset`（三包 minor）→ `pnpm version` → 改 `packages\openfilm\studio\ui\src\lib\whats-new.ts`（0.4.0 + 五语） | `pnpm --filter openfilm test` 通过（`whats-new.test.ts` 不再失败）+ `pnpm install --lockfile-only` 后 `pnpm-lock.yaml` 哈希不变 |
| 4 | 版本控制 | **今天**：在仓库外做一次全量快照（`robocopy` 或 7-Zip）+ 一份 SHA256 清单，随机抽 5 个关键文件比对一致 | 快照可还原；随机抽检 5/5 哈希一致 |
| 5 | 门禁 | 先改两处真硬编码：`qa\stage1\verify-stage1.ps1:106` 的 `$SourceRoot` 默认值改 `''`（并让 1.1 在为空时记 SKIP）+ `qa\g2\verify-g2-legacy-cleanup.ps1:28` 的 `$SetupPath` 改为由 `$PSScriptRoot` 推导（同时把 `:31` 的 `EvidenceDir` 改到 `$env:TEMP`） | 在一台**没有 `D:\HAIStudio\Openfilm1` 副本**的机器上跑 `verify-stage1.ps1`，1.1 记 SKIP 而非 WARN，其余核心项判定与本机一致 |

---

## 8. 取证方式说明（全部只读）

| 用途 | 方式 |
|---|---|
| 包体体积 | 自写 node 脚本递归统计 `apps\desktop\.release\win-x64\out`（`win-unpacked` 逐目录字节与文件数；安装包 `statSync` 字节数 + SHA256 复算） |
| 运行时依赖关系 | 源码级定位：`packages\openfilm\src\host.mjs:9,324-339`、`src\doctor.mjs:196`、`src\encoders.mjs`、`apps\desktop\src\studio-process.mjs:129`、`packages\openfilm\bin\openfilm.mjs:325-326` |
| esbuild 来源 | 读 staged npm 树（`.release\win-x64\app\node_modules\.package-lock.json`，242 条）与各包 `package.json` 的 `dependencies`，反查得到 `@earendil-works/chord@1.1.0 → esbuild 0.28.2` |
| 构建脚本 | 逐段读 `apps\desktop\scripts\release.mjs`（583 行）、`locked-versions.mjs`（101 行）、`capture-build-env.mjs`、`windows-signing.md`、`installer.nsh`；对照 `app-builder-lib\scheme.json` 确认 `electronLanguages`（`:2094`、`:2790`）与 `compression`（`:2030`、`:2727`、`:3365`）选项存在 |
| 版本号与 lockfile | 全仓 `0.3.2` 扫描（127 处命中）并单独核对 `pnpm-lock.yaml`（0 处）；`pnpm-lock.yaml` 的 `importers` 段确认不记录 workspace 包 version；`.changeset\config.json` 确认 `fixed` 组；`whats-new.test.ts` 确认版本↔说明绑定 |
| 门禁 | `qa\stage1\verify-stage1.ps1`（2491 行）与 `qa\g2\verify-g2-legacy-cleanup.ps1`（430 行）逐行扫描硬编码绝对路径、端口、退出码逻辑与 `Add-Result` 分布 |
| 版本控制现状 | `Test-Path .git` = False；读 `.gitignore` / `.gitleaks.toml` 全文；递归统计各目录体积与文件数 |
| 历史失败 | 读仓库根 `.release-dryrun.log`（UTF-16LE，2026-11-16 11:39:50）的失败尾部 |

**未做的事**：未修改任何源码/版本号/配置，未执行构建或重建，未触碰 `out\` 下已产出的安装包，未执行 `git init`，未修改 `qa\` 下的门禁脚本。
