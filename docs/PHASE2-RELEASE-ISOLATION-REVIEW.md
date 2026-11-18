# HHAIStudio 阶段2 · release 数据目录隔离方案静态评审

> 🔴 **状态：暂缓** —— 业务方 2026-11-16 决定先不做自建服务和账号；本文仅作将来重启解耦时的参考起点，当前不作为执行依据（2026-11-16 之前的结论按当时口径有效）
> **本文的范围（重要，别混淆）**：本文评审的是**「release 数据目录隔离」**（阶段1/2 的**隔离**子项），与「**服务解耦**」是两个不同的子项 → **本文的隔离结论、4 个洞的闭环状态、以及 §13 安装器身份这类发布前置项，都不随服务解耦暂缓而搁置**；只有「与解耦直接相关」的部分随暂缓搁置（见 §0.2）。
> **业务方预留决策（将来重启解耦时沿用）**：账号与上游**不互通**、用户需**重新注册**；服务正式名称届时另行拍板、**不得自拟**。
> **发布流程出口**：发布前的可执行检查清单见 `docs/RELEASE-CHECKLIST.md`（本轮产出，不随暂缓搁置）。
> 评审人：架构师（bot_3feb9e0dcb66）
> 日期：2026-11-16
> 评审对象：`apps/desktop/src/flavor.mjs`（release 隔离，**已实现**，见 §0.1 / §0.2 复核结论）
> 性质：静态评审（读源码核对）+ **实现落地后的差异复核（已完成，见 §0.1 12:42 与 §0.2）**
> 关联文档：`docs/brand-scope/BRANDING-SCOPE.md`（权威口径 **v6**）、`docs/PHASE2-SERVICE-DECOUPLING.md`（阶段2 服务解耦方案，**暂缓**）、`docs/PHASE2-MIGRATION-T1.md`（T1 迁移评审）、`docs/RELEASE-CHECKLIST.md`（发布前检查清单）
> 工程约束：本机无全局 pnpm / 无 corepack → `npx --yes pnpm@9.15.9`；PowerShell 5.1 不支持 `&&` 与 `||`

---

## 0. 评审结论（先给结论）

**方案成立。** `flavor.mjs:27-30` 的 release 三项（`studioHome` / `sharedHome` / `library`）已**全链路生效**，运行期落点全部收进 `~\.hhai-studio`，不再与上游 OpenFilm 共用 home、prefs、密钥、项目库、Saved、导出目录、运行锁。

但**有 4 个必须补的洞**，其中 2 个严重：

| 编号 | 级别 | 洞 | 落点 |
|---|---|---|---|
| **洞 1** | 严重 | dev/preview 的 `library: null` → 仍回落**上游** `~/Videos/OpenFilm/Projects` 与 `~/Videos/OpenFilm/Saved`；且 `flavor.test.mjs:34-37` 把这个状态**固化成了断言**，测试会保护它 | `flavor.mjs:33,37` |
| **洞 2** | 严重 | CLI 入口脚本只设 `OPENFILM_LIBRARY`，**没设 `OPENFILM_HOME`** → CLI 的 Studio home 回落 `~\.openfilm`，并默认连 4747 端口 → 在装了上游的机器上，CLI 直接接上上游的 Studio（prefs/密钥/run.json 全部串用） | `studio.cmd:4`、`studio-dev.cmd:4` |
| **洞 3** | 中 | release 端口 4747 与上游默认端口相同（撞端口 → 随机端口漂移）；且 agent 的 env 未传 `OPENFILM_STUDIO_PORT` | `flavor.mjs:28`、`main.mjs:717-722` |
| **洞 4** | 中 | 三个 flavor 的 `sharedHome` 都是 `~\.hhai-studio` → 同一份 `prefs.json`；dev/preview 写的 `projectsFolder` 会改写 release 的库位置，**破坏「完全隔离」承诺** | `flavor.mjs:29,33,37` |

另有 **3 个残留点**（不属本次 flavor 改造，但属「与上游不接触」的完整性）：打包标识 `appId` 仍是上游的、桌面更新源、部署文档滞后。

### 0.1 复核状态（2026-11-16 12:42）—— 4 个洞的当前结论

| 洞 | 状态 | 证据 |
|---|---|---|
| **洞 1**（dev/preview 回落上游项目库） | ✅ **已闭合** | `flavor.mjs:29` 抽出 `HOME` / `LIBRARY` 常量，三个 flavor 的 `library` 统一为 `~\.hhai-studio\projects`（`flavor.mjs:34,38,42`） |
| **洞 2**（CLI 入口落在上游 `~\.openfilm`） | ✅ **已闭合** | `studio.cmd:4-7` 已设 `OPENFILM_HOME` / `OPENFILM_SHARED_HOME` / `OPENFILM_LIBRARY` / `OPENFILM_STUDIO_PORT` |
| **洞 3**（端口与上游同口 + agent 拿不到端口） | ✅ **已闭合**（桌面端开发 · 2026-11-16） | ① release 端口 4747 → **4748**（`flavor.mjs`，并导出 `UPSTREAM_PORT = 4747` 供守卫断言）；② CLI 入口 `studio.cmd` / `openfilm.cmd` 的 `OPENFILM_STUDIO_PORT` 同步 4748；③ `client.mjs:44` 兜底探测与 `studio/server/main.mjs:55`、`server.mjs:123` 默认端口一并改 4748（否则 run.json 丢失时 CLI 探测与服务端监听会错位）；④ **agent env 补传 `OPENFILM_STUDIO_PORT`**：原 `main.mjs` 里那行是**死代码**——env 在 Studio 启动前就构造完，`studio?.origin` 此刻恒为 `null`，端口从未传出；改为 `agent-env.mjs` 的 getter（`studio?.origin` 在 agent 启动时读，端口漂移也能跟上） |
| **洞 4**（sharedHome 跨 flavor 污染） | ✅ **已闭合** | preview / dev 的 `sharedHome` 改为各自 home（`flavor.mjs:38,42`），release 的 `~\.hhai-studio` 成为唯一事实源 |

**残留点同步**：打包标识 appId ✅ 已闭合（`release.mjs:194` 改为与 flavor 同源）；桌面更新源 —— 构建侧护栏已就位（`release.mjs:76-93`、`:292-305`），但**正式分发仍需指定 HHAIStudio 自己的更新地址**（`--feed=`）；部署文档滞后 → 运维部署更新 `部署说明.md:21-22,215,239`。

**阶段1 验收状态（2026-11-16 12:43 实跑）**：核心检查 **39 PASS / 0 FAIL / 1 WARN，退出码 0 → 阶段1 已验收通过**，T1/T2/T3 收尾项全部闭合。

**T1 迁移脚本（2026-11-16 13:0x 更新）**：**已 apply 完成，并经架构师独立核验通过** —— `~\.hhai-studio\projects` 下 2 个项目在位（含中文名 assets `雪层断裂_Snowpack Fracture.wav`、`巡天遥看八千年.mp4`）、`prefs.json` 已迁且**不含 `projectsFolder`**（本机未触发该阻断项）、`~\.hhai-studio-dev\studio.json` 的 `recent` 已指向新库。评审发现的那个阻断级问题（迁 `prefs.json` 会把上游的 `projectsFolder` 带过去）**代码层防御仍未实现**（脚本② 内 `projectsFolder` 零命中、`:138` 仍原样复制）→ 已降级为**发布前硬化**并派工（`task_8cddf08b5551`，**至今 queued 未开工**）。脚本评审与执行手册见 `docs/PHASE2-MIGRATION-T1.md`。

### 0.2 洞的当前状态（2026-11-16 13:3x，架构师逐处读源码独立核验）

> **行号说明**：§0.1 记录的行号取自 12:42 的版本；此后 `flavor.mjs` / `release.mjs` 有过改动（运维与桌面端并行编辑），**下表的行号是本次重新核对当前文件的结果**，与 §0.1 有几处偏移，以本表为准。

| 洞 / 残留点 | 当前状态 | 依据（本次核对） |
|---|---|---|
| **洞 1** dev/preview 回落上游项目库 | ✅ **已闭合**（不随暂缓搁置） | `apps/desktop/src/flavor.mjs:29` 抽出 `HOME` / `LIBRARY`；三个 flavor 的 `library` 统一为 `~\.hhai-studio\projects`（`:40` release / `:44` preview / `:48` dev）。对照源仓只读副本 `Openfilm1\apps\desktop\src\flavor.mjs:32`（上游 dev 为 `library: null`）→ 确已改 |
| **洞 2** CLI 入口落在上游 `~\.openfilm` | ✅ **已闭合**（不随暂缓搁置） | `studio.cmd:4-7`、`openfilm.cmd:4-7`、`studio-dev.cmd:4-7` 四个 env 齐全：`OPENFILM_HOME` / `OPENFILM_SHARED_HOME` / `OPENFILM_LIBRARY` / `OPENFILM_STUDIO_PORT` |
| **洞 3** release 端口与上游同口 + agent 拿不到端口 | ✅ **已闭合**（不随暂缓搁置） | 端口：release 4748（`flavor.mjs:39`）、preview 4777（`:43`）、dev 4757（`:47`）、bench 4767（`:54`）、`UPSTREAM_PORT = 4747`（`:32`）；四处兜底同改：`packages/openfilm/studio/client.mjs:44`、`studio/server/main.mjs:57`、`studio/server/server.mjs:123`、`apps/desktop/src/main.mjs:725`（agent env 改 getter） |
| **洞 4** sharedHome 跨 flavor 污染 | ✅ **已闭合**（不随暂缓搁置） | preview / dev 的 sharedHome 各自独立（`flavor.mjs:44` → `.hhai-studio-preview`；`:48` → `.hhai-studio-dev`），release 的 `~\.hhai-studio` 成为唯一事实源 |
| **残留点：打包标识 appId** | ✅ **已闭合** | `release.mjs:199` `appId: (preview ? FLAVORS.preview : APP).bundleId`（与 flavor 同源）；`main.mjs:67` AUMID = `IDENTITY.bundleId`（与安装器一致） |
| **残留点：桌面更新源** | ⚠️ **未闭合**（发布前置，但**当前口径允许**） | 构建护栏已就位：`release.mjs:71`（isOurs）、`:76-83`（`--official` 与 ours 互斥）、`:88-93`（更新地址不得指向 `openfilm.dev`）、`:259` + `:297-314`（产物级 `assertNoUpstreamFeed`）→ **当前口径不带 `--feed` 即合规**（自有更新地址尚未确定，产物 `feed: none`、不查更新）；**将来要提供自动更新/下载入口时才必须带 `--feed=<自有地址>`**（口径见 `部署说明.md` §0.1） |
| **残留点：部署文档滞后** | ⚠️ **待运维确认** | 运维负责 `部署说明.md`；发布前需复核其中不再指向上游官网 |
| **迁移脚本 4 项发布前硬化** | ✅ **已闭**（2026-11-16 13:5x） | `projectsFolder` 防御（剔除 + 报告提示）、脚本① 的破坏性删除已除、脚本① 默认 dry-run、对外统一一条命令 —— 架构师逐处读源码 + 实跑复验通过；证据见 `docs/PHASE2-MIGRATION-T1.md` §9.4 与 `docs/RELEASE-CHECKLIST.md` §6.2 |
| **随暂缓搁置：③ 内部技术标识符改名** | ⏸️ **随暂缓搁置** | 口径 v6 §1③：内部标识符保持原样，阶段2 单独立项，业务方未表态是否随解耦一并暂缓 |
| **随暂缓搁置：解耦相关的一切**（网关、契约实现、主体词参数化、账号/余额/服务命名） | ⏸️ **随暂缓搁置** | 业务方 2026-11-16 决定；`docs/PHASE2-SERVICE-DECOUPLING.md` 降级为参考 |

**结论**：**4 个洞全部已闭合，且没有一个落在「随暂缓搁置」范围内** —— 阶段1 的隔离主线已收口。阶段1 剩余未闭环项集中在这两个 ⚠️ 残留点，以及 `docs/RELEASE-CHECKLIST.md` 里的发布流程项（其中 **§13.5 的旧 appId 清理**与**迁移工具对终端用户不可达**是最影响发版的两条）。

---

## 1. 隔离生效核对（逐条追回落链路）

我把 release 的每个运行期落点都追到了实现处。`release` 的 `studioHome = ~\.hhai-studio`、`library = ~\.hhai-studio\projects`、`sharedHome = ~\.hhai-studio`（`flavor.mjs:29`）。

| # | 落点 | 实现路径 | release 实际值 | 与上游隔离 |
|---|---|---|---|---|
| 1 | Studio home（prefs / key / run.json / logs / cache） | `main.mjs:563` `IDENTITY.studioHome ?? env ?? ~/.openfilm` | `~\.hhai-studio` | ✅ |
| 2 | 项目库根 | `main.mjs:565` → `locations.mjs:51` `libraryDefault()` | `~\.hhai-studio\projects` | ✅ |
| 3 | Saved（可复用素材） | `locations.mjs:68` `dirname(libraryDefault())\Saved` | `~\.hhai-studio\Saved` | ✅ |
| 4 | 导出目录 | `main.mjs:570`（有 studioHome → 不设 `OPENFILM_EXPORTS`）→ `locations.mjs:59-61` | `~\.hhai-studio\exports` | ✅ |
| 5 | 共享 prefs.json | `main.mjs:567` → `locations.mjs:25` `sharedHome()` | `~\.hhai-studio\prefs.json` | ✅ |
| 6 | 密钥（providers.json） | `studio/server/keys.mjs:37` `join(studioHome(),'providers.json')` | `~\.hhai-studio\providers.json` | ✅ |
| 7 | 运行锁 / 广播（run.json） | `server.mjs:1394` `runFile() = join(studioHome(),'run.json')` | `~\.hhai-studio\run.json` | ✅ |
| 8 | Skills（个人技能） | `main.mjs:702` `dirname(env.OPENFILM_LIBRARY)\Skills` | `~\.hhai-studio\Skills` | ✅ |
| 9 | 示例 / 缓存 / 日志 | `examples.mjs:189`、`diagnostics.mjs:126`（均在 `home` 下） | `~\.hhai-studio\...` | ✅ |
| 10 | 桌面端自身数据（userData） | `main.mjs:67` `app.setPath('userData', IDENTITY.userData ?? join(appData, PRODUCT_NAME))` | `%APPDATA%\HHAIStudio` | ✅（上游是 `%APPDATA%\OpenFilm`） |
| 11 | 启动器 `takeOver`（互踢） | `studio.mjs:67-81` 读的是**自己 home** 的 run.json | 不会互踢上游 | ✅ |

**跨应用误连已被双保险挡住**：`client.mjs:26` 比对 `product`，`client.mjs:47` 再比对 home 的 SHA-256（`server.mjs:1391` `homeTag()`）。即使端口相同，也不会认领上游的 Studio。

---

## 2. 必须补的 4 个洞（附改法）

### 洞 1（严重）｜dev / preview 仍写上游项目库，且测试固化了它

**事实**：`flavor.mjs:33`（preview）、`:37`（dev）的 `library` 是 `null` → `main.mjs:565` 落到 `process.env.OPENFILM_LIBRARY` → 未设时 `locations.mjs:51-52` 回落 `~/Videos/OpenFilm/Projects`；Saved 同理落到 `~/Videos/OpenFilm/Saved`（`locations.mjs:68`）。

**为什么是洞**：Q4 决策是「HHAIStudio 与上游完全隔离」。当前 release 隔离了，**开发与预览构建没有** —— 团队日常 `pnpm dev` 会在上游的项目库里新建/改动项目目录。上游已装用户一旦运行 HHAIStudio 的 dev 构建，HHAIStudio 的项目就出现在上游 OpenFilm 的项目列表里。

**为什么测试固化它**：`flavor.test.mjs:34-37`

```js
test('the dev and preview flavours keep the person\'s library where it is', () => {
  for (const flavor of [FLAVORS.dev, FLAVORS.preview]) {
    assert.equal(flavor.library, null);   // ← 把回落上游写成了断言
  }
```

这条断言今天**保护的是漏洞**。改 flavor 而不改测试 → 测试必红；改测试而不改 flavor → 漏洞被永久锁住。

**改法（二选一，推荐 A）**

- **A. dev/preview 显式指向 HHAIStudio 自己的库**（与 release 同一套）：

  ```js
  // apps/desktop/src/flavor.mjs
  const HOME = join(homedir(), '.hhai-studio');
  const LIBRARY = join(HOME, 'projects');
  release:  { ..., studioHome: HOME,    library: LIBRARY, sharedHome: HOME },
  preview:  { ..., studioHome: join(homedir(), '.hhai-studio-preview'), library: LIBRARY, sharedHome: HOME },
  dev:      { ..., studioHome: join(homedir(), '.hhai-studio-dev'),     library: LIBRARY, sharedHome: HOME },
  ```

  语义：**HHAIStudio 三个 flavor 共享一套 HHAIStudio 数据；与上游 OpenFilm 彻底分开。** 这与上游「一个人的项目库只有一个」的设计同构，只是边界从 OpenFilm 换成 HHAIStudio。dev 想用实验库 → 用 `OPENFILM_LIBRARY` 覆盖（配合下面洞 1 的第二处改动）。
  同步改 `flavor.test.mjs:34-37` 的断言（`library` 不再为 null，且三个 flavor 的 library 相同）。

- **B. dev/preview 各自隔离**（`~/.hhai-studio-dev\projects` 等）：dev 完全不碰正式数据，但 dev 看不到用户真实项目，联调体验变差。

**连带要改的第二处（重要）**：`main.mjs:565` 当前是 **flavor 优先于环境变量**：

```js
...((IDENTITY.library ?? process.env.OPENFILM_LIBRARY) ? { OPENFILM_LIBRARY: IDENTITY.library ?? process.env.OPENFILM_LIBRARY } : {}),
```

一旦 flavor 有了 `library`，运维/脚本设的 `OPENFILM_LIBRARY` 会被**静默忽略**；而 dev/preview（`library: null`）反而环境变量生效 → 三个 flavor 行为不一致。

改法：让 flavor 只提供**默认值**，环境变量仍可覆盖：

```js
const library = process.env.OPENFILM_LIBRARY ?? IDENTITY.library;
...((library) ? { OPENFILM_LIBRARY: library } : {}),
```

### 洞 2（严重）｜CLI 入口仍落在上游 `~\.openfilm` + 4747

**事实**：`studio.cmd:1-5`

```bat
set "OPENFILM_LIBRARY=%~dp0projects"
"%~dp0tools\node\node.exe" "%~dp0packages\openfilm\bin\openfilm.mjs" open
```

- **没有设 `OPENFILM_HOME`** → CLI 的 `studioHome()`（`locations.mjs:19`）回落 `~\.openfilm`；
- CLI 会在 `~\.openfilm` 下找/起 Studio（`client.mjs:38` 读 `~\.openfilm\run.json`；`client.mjs:43-44` 兜底探 4747）；
- 在**装了上游 OpenFilm 的机器**上，这等于 CLI 直接接上上游的 Studio —— 共用上游的 `prefs.json`、`providers.json`（密钥）、项目库，并去抢上游的 4747 端口。
- `studio-dev.cmd:4` 同样只设 `OPENFILM_LIBRARY`。

**改法**：`studio.cmd` / `studio-dev.cmd` 必须把三项环境变量与端口一起设全，与 release flavor 的落点一致：

```bat
set "OPENFILM_HOME=%USERPROFILE%\.hhai-studio"
set "OPENFILM_SHARED_HOME=%USERPROFILE%\.hhai-studio"
set "OPENFILM_LIBRARY=%USERPROFILE%\.hhai-studio\projects"
set "OPENFILM_STUDIO_PORT=4748"
```

`studio-dev.cmd` 相应改为 `~\.hhai-studio-dev` + 4757（与 dev flavor 一致）。
**注意**：`OPENFILM_HOME` 必须与桌面端 release 的 `studioHome` 完全一致，否则 CLI 会另起一个 Studio（双实例）。

### 洞 3（中）｜端口与上游相同，且 agent 侧拿不到端口

- `flavor.mjs:28` release `studioPort: 4747` = 上游 Studio 默认端口（`server.mjs:123`）。上游在跑时 HHAIStudio 撞 `EADDRINUSE` → `studio.mjs:147-151` 退化为**随机端口**（不崩，但地址每次可能变，影响书签、导出链接、agent 命令）。
- 另一处既有缺口：`main.mjs:717-722` 传给 agent 的 env 只有 `OPENFILM_HOME` / `OPENFILM_API_URL` / `OPENFILM_LIBRARY` / `OPENFILM_SHARED_HOME`，**没有 `OPENFILM_STUDIO_PORT`**。而 `client.mjs:44` 的兜底端口硬编码 4747 → run.json 丢失时，CLI 会去探 4747，命中上游 Studio 后被 home 哈希挡住（`client.mjs:47`）→ **CLI 另起一个 Studio**，双实例。

**改法**：① release 换独立端口（建议 `4748`，并同步 `flavor.mjs` 与 `main.mjs` 透传）；② `main.mjs:717-722` 补 `OPENFILM_STUDIO_PORT`（或让 CLI 的兜底端口从 env 读）。

> ✅ **已落地（桌面端开发 · 2026-11-16）**：release = 4748（`flavor.mjs`）；CLI 入口 `studio.cmd` / `openfilm.cmd` 同步 4748；`client.mjs:44` 兜底探测与 `studio/server/main.mjs:55`、`server.mjs:123` 默认端口一并改 4748（**必须同步**：只改探测不改监听，run.json 丢失时两者会错位、CLI 仍会另起实例）。agent env 改为 `agent-env.mjs` 的 getter：原写法在 Studio 启动前求值，端口从未传出。
>
> ⚠️ **上游 `packages/openfilm` 是本仓库的白标分支**，其 `client.mjs` / `server/main.mjs` / `server.mjs` 的默认端口随 release 一起改为 4748；上游基线目录 `D:\OPENFILM` 未被改动，仍是 4747（与本机共存不冲突）。

### 洞 4（中）｜共享 prefs.json 让开发构建能改写正式版的库位置

三个 flavor 的 `sharedHome` 都是 `~\.hhai-studio` → **同一份 `prefs.json`**。`locations.mjs:87`：

```js
export const libraryRoot = () => chosenFolder('projectsFolder') ?? libraryDefault();
```

`chosenFolder` 读共享 prefs。所以：dev/preview 一次「在 Studio 里改项目库位置」→ 写进 `~\.hhai-studio\prefs.json` → **release 的项目库位置随之改变**。这在「完全隔离」的承诺下是意外的：开发构建能改写正式安装版的行为。

**改法（二选一，推荐 A）**

- **A. dev/preview 的 `sharedHome` 改到各自 home**（`~\.hhai-studio-dev` / `~\.hhai-studio-preview`），release 的 `~\.hhai-studio` 成为唯一事实源 → 开发构建不再污染正式版。代价：dev 看不到正式版里用户选定的库位置（可用 `OPENFILM_LIBRARY` 显式指定来补）。
- **B. 保持共享**，但明确写进注释与口径文档：dev/preview/release 共享一份 prefs 是有意设计，且 dev/preview 不得写 `projectsFolder`。

---

## 3. 残留点清单（仍可能触达上游，或与上游冲突）

| # | 残留点 | 位置 | 风险 | 责任方 |
|---|---|---|---|---|
| R1 | **打包标识 `appId` 仍是上游的**：`dev.openfilm.desktop`（preview `dev.openfilm.desktop.preview`），与 flavor 的 `dev.hhai.studio` 不一致 | `apps/desktop/scripts/release.mjs:191` | Windows 卸载注册表键 / AUMID 与上游冲突；`main.mjs:66` `app.setAppUserModelId(IDENTITY.bundleId)` 与安装器 appId 不一致 → Windows 通知行为异常 | 运维部署（已在修，见 brand-scope §G1） |
| R2 | **桌面更新源**：`product.official.json` 的 `desktop.updates` = `https://openfilm.dev/download/desktop`；`release --official` 会把它打进安装包 | `packages/openfilm/product.official.json:3` | HHAIStudio 用户从**上游**拉更新包 → 品牌与功能被覆盖。**禁则：正式构建不得使用 `release --official`**；从源码构建用 `product.json`（`desktop.updates` 为空串） | 运维部署（ADV-08） |
| R3 | **部署文档滞后**：仍写 `~\.openfilm` | `部署说明.md:21-22,215,239` | 运维照旧文档排障 → 指向错误目录 | 运维部署 |

---

## 4. 隔离带来的用户代价与迁移脚本要求

### 4.1 用户代价（Q4 已知代价，需写进发版说明）

1. **上游既有项目不自动可见**（`~/Videos/OpenFilm/Projects` 与 `Saved` 里的内容不会出现在 HHAIStudio）。
2. **既有开发/测试数据不迁移**：从 dev 构建（`~\.hhai-studio-dev`、`D:\HHAiStudio\projects`）升级到 release（`~\.hhai-studio`）→ 项目、prefs、Skills 全部不可见。
3. **密钥不迁移** → 用户要**重新签到**（`ofk_` key 存在 `~\.hhai-studio-dev\providers.json`，release 读不到）。这是最容易被忽略、也最影响首启体验的一条。
4. **Skills 位置变化**：上游在 `~/Movies/OpenFilm/Skills`（`main.mjs:702`），HHAIStudio 在 `~\.hhai-studio\Skills` → 自建技能要迁。

### 4.2 迁移脚本必须满足的条件（验收硬性要求）

| # | 要求 | 实现要点 |
|---|---|---|
| M1 | **dry-run 默认** | 默认只输出计划（源 → 目标、条目数、字节数、冲突清单），必须显式 `--apply` 才动手；`--dry-run` 显式参数与默认值同义 |
| M2 | **不覆盖** | 目标已存在 → 跳过并列入报告；同名但内容不同 → 判为冲突，**不合并、不覆盖、不删除**；仅当目标不存在才写入 |
| M3 | **可回滚** | 每次执行写 manifest（JSONL：源 / 目标 / 动作 / 时间戳 / 大小 / sha256）到 `~\.hhai-studio\migration\<时间戳>\manifest.jsonl`；提供 `rollback --manifest <path>`，**只删除本次创建的目标条目**，不碰原有文件；回滚前先校验目标文件未被修改（sha256 不符则跳过并报告） |
| M4 | **原子写入** | 先写 `<target>.part-<uuid>` 再 `rename`（沿用 `community-library.mjs:141-146` 的做法），避免中途断电留半文件 |
| M5 | **不删源** | 只复制不删；上游目录保持原样，用户可自行回退 |
| M6 | **幂等可重入** | 已迁过且校验一致的条目跳过；中断后重跑不重复搬运、不产生 `.part` 残留（启动时清理过期 `.part-*`） |
| M7 | **迁移范围可选择** | `--projects` / `--saved` / `--skills` 分别可选；**密钥默认不迁**（跨应用共用凭据涉及安全与合规，需用户显式 `--keys` 勾选，并单独提示） |
| M8 | **保留元数据** | 保留 mtime；用 copy 而非 move，跨盘时支持断点式重跑 |

### 4.3 迁移建议的优先级

1. **项目库 + Saved**（用户的作品，最重要）；
2. **Skills**（个人技能）；
3. **prefs.json 里的 `projectsFolder`**（若用户曾自定义过库位置，迁到新 prefs，避免指向一个已被隔离掉的上游目录 —— 否则 release 会显示一个"看起来为空"的旧路径）；
4. **密钥**：默认不迁，引导用户在新服务里重新签到（同时这也是「自建账号体系」上线后的必经动作，见解耦方案 §7.3）。

---

## 5. 建议的验收方式

> 不改动 `qa\stage1\` 下的任何文件（测试工程师在并行编辑）。建议新建 `qa\stage2\verify-isolation.ps1`，沿用 stage1 的 PASS / WARN / FAIL 结构与退出码约定（核心项 FAIL → exit 1，可直接做 CI 门禁）。

### 5.1 静态检查（可在 CI 跑，无需实机）

| # | 检查项 | 判据 |
|---|---|---|
| S1 | release 三项路径 | `flavor.mjs` 的 release `studioHome`/`sharedHome` = `~\.hhai-studio`，`library` = `~\.hhai-studio\projects`（已有 `flavor.test.mjs:26-32`，保留） |
| S2 | **dev/preview 的 library 不为 null** | 三 flavor 的 `library` 均为 HHAIStudio 内部路径（新增断言，替换 `flavor.test.mjs:34-37` 的旧断言） |
| S3 | **回落链路的运行时断言**（比文本扫描可靠） | 用 release flavor 的 env 实际调用 `locations.mjs` 的导出（`studioHomeDir` / `sharedHome` / `libraryDefault` / `savedRoot` / `exportsDefault` / `libraryRoot`），断言返回值**均不含** `.openfilm` 且**均不含** `OpenFilm`（大小写不敏感） |
| S4 | 源码残留扫描 | `flavor.mjs` / `main.mjs` / `locations.mjs` / `studio.cmd` / `studio-dev.cmd` 中不出现回落上游的路径拼装（`'OpenFilm'` 与 `'Projects'` 的组合、`'.openfilm'` 默认值） |
| S5 | CLI 脚本环境变量齐备 | `studio.cmd` / `studio-dev.cmd` 同时含 `OPENFILM_HOME` / `OPENFILM_SHARED_HOME` / `OPENFILM_LIBRARY` / `OPENFILM_STUDIO_PORT` |
| S6 | 端口不与上游相同 | release `studioPort` ≠ 4747（或有明确书面豁免 + 随机端口告警） |
| S7 | 打包标识一致 | `release.mjs` 的 `appId` 前缀 = `dev.hhai.studio`，且与 `flavor.mjs` 的 `bundleId` 同源（依赖 R1 修完） |
| S8 | 更新源禁则 | 构建脚本中不存在把 `product.official.json` 打进正式包的路径；正式包的 `desktop.updates` 为自有地址或空串 |

### 5.2 实机检查（发布前跑一次）

| # | 场景 | 判据 |
|---|---|---|
| D1 | **与上游共存** | 机器上先装上游 OpenFilm 并启动（Studio 在 4747），再启动 HHAIStudio release → 两 app 同时可用；`~\.hhai-studio\run.json` 与 `~\.openfilm\run.json` 各自存在、互不覆盖；端口不冲突 |
| D2 | **不写上游目录** | 在 HHAIStudio release 里新建项目 → `~\.hhai-studio\projects` 下出现新项目；`~/Videos/OpenFilm\Projects` 的目录清单在操作前后**逐项相同**（含 mtime 比对） |
| D3 | **不串密钥** | HHAIStudio release 的 Settings → Services 里显示的是自己的账号；`~\.hhai-studio\providers.json` 存在且与 `~\.openfilm\providers.json` 内容无关 |
| D4 | **升级路径** | 从 dev 构建升级到 release → 跑迁移脚本（先 dry-run）→ 报告正确；`--apply` 后项目在 Studio 的项目列表可见；`prefs.projectsFolder` 处理符合预期；密钥按策略（默认不迁）处理 |
| D5 | **迁移可回滚** | apply 后执行 `rollback --manifest` → 本次新建的目标条目被移除、原有文件未被动过、二次 dry-run 报告为空 |
| D6 | **端口漂移可见** | 上游占用 4747 时启动 HHAIStudio → 断言使用了预期端口（或随机端口有日志告警），且 `openfilm` CLI 仍能连上本 app 的 Studio |

### 5.3 复核节奏

- **本轮（静态）**：本文档即静态评审结论；洞 1–4 交由桌面端开发在其当前实现中一并修。
- **下一轮（差异复核）**：桌面端开发落地后，做 `git diff`（或逐文件比对）复核 + 实机跑 5.2 的 D1/D2/D3 → 出「差异复核报告」。
- **发布前**：5.1 静态全绿 + 5.2 的 D1–D6 全绿，方可放行。

---

## 6. 与阶段2「服务解耦」的依赖

| 关系 | 说明 |
|---|---|
| 解耦**依赖**隔离 | 自建网关的 base 地址通过 `OPENFILM_API_URL` 下发（`main.mjs:574`、`main.mjs:719`）。若 release 仍与上游共用 `~\.openfilm` 的 providers.json（密钥），切换网关时上游 key 会被带过去 → **隔离不完成，解耦就有串号风险**。因此隔离是解耦的前置 |
| 解耦**不阻塞**隔离 | 隔离的 4 个洞与云侧契约无关，可并行 |
| ② 内部标识统一**排在解耦之后** | 解耦会改 `main.mjs` 的 env 透传、provider 显示名、地址配置入口；② 会改包名 / i18n key / provider id。两者在 `main.mjs`、`providers/openfilm.mjs`、i18n 上有**重叠文件** → 建议解耦先落地，② 后铺开（详见解耦方案 §12） |

---

## 7. 待业务方 / Chief 确认的开放项

> **2026-11-16 更新**：权威口径 v3（`docs/brand-scope/BRANDING-SCOPE.md`）已拍板 **Q4 = 完全隔离到 `~\.hhai-studio`，含素材库路径**。因此本文的「是否隔离」不再是开放项 —— **洞 1 的结论（dev/preview 不得回落上游库）已被口径背书**；下列开放项只剩"隔离内部的实现选型"。另新增一项发布前置：**安装器身份隔离**（见解耦方案 §13）。

| # | 问题 | 我的建议 | 影响 |
|---|---|---|---|
| O1 | dev / preview 是否与 release **共享同一个项目库** | 共享（同一个 `~\.hhai-studio\projects`），dev 用 `OPENFILM_LIBRARY` 覆盖做实验 | 决定洞 1 的 A / B 选型与测试断言怎么写 |
| O2 | 是否接受 **dev/preview 的 sharedHome 与 release 分开** | 分开（dev/preview 用各自 home）→ 开发构建无法改写正式版行为 | 决定洞 4 的 A / B 选型 |
| O3 | release 是否换端口 | 换（4748）→ 不与上游抢端口，地址稳定 | ✅ **已定案并落地**（2026-11-16，桌面端开发）：release = 4748，CLI 入口与 Studio 服务端默认值同步；守卫见 `apps/desktop/src/flavor.test.mjs`、`agent-env.test.mjs` |
| O4 | 迁移脚本是否迁**密钥** | 默认不迁，显式 `--keys` 才迁 | 影响用户首启是否需要重新签到 |
| O5 | 上游既有项目是否做**一次性导入** | 做，且只做复制不删源 | 决定发版说明与迁移脚本是否列为发布阻断项 |
| **O6（新增）** | **安装器身份（appId）何时切**、旧 appId 怎么清理 | 随第一个正式版一起切，配迁移脚本 | 见解耦方案 §13.5；**发布前置项** |
