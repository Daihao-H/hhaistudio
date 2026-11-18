# T1 一次性迁移脚本方案（上游 OpenFilm 数据 → HHAIStudio）

> 阶段：阶段2 · 隔离收口（M1）
> 负责人：架构师（bot_3feb9e0dcb66）
> 日期：2026-11-16
> 对象：`apps/desktop/scripts/migrate-openfilm-data.mjs`（桌面端开发已写好，dry-run 已通过，尚未 apply）
> 关联：`docs/PHASE2-RELEASE-ISOLATION-REVIEW.md`（隔离评审）、`docs/PHASE2-SERVICE-DECOUPLING.md`（解耦方案）
> 约束：不动 `qa\stage1\`；不改 `apps/desktop/scripts/release.mjs`（运维部署在并行编辑）

---

## 0. 结论

> **状态（2026-11-16 13:2x 复核）**：**迁移已 apply 完成并核验通过** —— `~\.hhai-studio\projects` 下 2 个项目在位（含中文名 assets：`雪层断裂_Snowpack Fracture.wav`、`巡天遥看八千年.mp4`）、`prefs.json` 已迁入且**不含 `projectsFolder`**（§2.1 的阻断项本机**未触发**）、`~\.hhai-studio-dev\studio.json` 的 recent 已指向新库（**不再回写上游项目**）✔。
> **剩下的不是阻断，而是发布前硬化**：① 两个脚本的安全默认值与破坏性删除（§8）② 脚本② 的 `projectsFolder` 防御性处理 ③ **脚本对终端用户尚不可达**（§5.1）—— 第 ③ 条才是真正影响发布的一条：**终端用户拿不到迁移入口，Q4 的「既有项目导入」在真实用户机上就还不成立**。

**脚本已存在且实现质量达标，我提的 M1–M8 要求基本全部满足**（dry-run 默认、绝不覆盖、原子写、保留 mtime、只复制不删源、幂等、manifest 可回滚、范围可选），**但发现 1 个会静默吃掉迁移结果的问题，必须先修**：

> **`prefs.json` 里的 `projectsFolder` 会把新应用的库位置指回旧目录** —— 迁移报告显示"成功"，但 Studio 里项目列表是空的。只影响曾自定义过项目库位置的用户（重度用户），且**不报错**。详见 §4。

**另一个待办（非阻断）**：回滚只删文件、不删空目录；以及 `providers.json`（密钥 + 服务设置）默认不迁 → 老用户要重新签到（产品需知情）。

**执行建议**：修完 §4 的问题后，按 §3 的命令**先演练 → 再预演 → 最后 apply**，并配 §7 的验收判据。

---

## 1. 脚本现状核对（逐条对照需求）

脚本自述的规则（`migrate-openfilm-data.mjs:18-24`）与实现一致：

| # | 需求 | 实现 | 判定 |
|---|---|---|---|
| M1 | **dry-run 默认** | `APPLY = flags.has('--apply')`（:69）；未带 `--apply` 时只打印计划并在 :269 退出 | ✅ |
| M2 | **不覆盖** | 目标已存在 → sha 相同记 `skip`、不同记 `conflict` 并列入冲突清单（:114-119、:197-200）；apply 时 conflict 不动（:279） | ✅ |
| M3 | **可回滚** | 每次 apply 写 `~/.hhai-studio/migration/<时间戳>/manifest.jsonl`（:220-225、:288）；`--rollback --manifest` 只删本次创建且 sha 未变的条目（:228-254） | ✅（小缺口见 §2.2） |
| M4 | **原子写入** | 先写 `.part-<uuid>` 再 `rename`（:210-217） | ✅ |
| M5 | **只复制不删源** | 全程 `copyFileSync`，无源删除；`rmSync` 只用于 `.part-` 残留（:263-264）与回滚删目标 | ✅ |
| M6 | **幂等可重入** | 目标 sha 相同 → `skip`（:114-118）；启动时清理中断残留的 `.part-`（:263-264） | ✅ |
| M7 | **范围可选** | `--skills` / `--keys` / `--with-cache` / `--target` 各自独立（:127、:146、:156、:68） | ✅ |
| M8 | **保留元数据** | `utimesSync` 保留 mtime（:215） | ✅ |

**额外做对的三件事**（原需求没要求，但很关键）：

1. **运行锁不误迁**（:139-144）：上游 `run.json` 里的 pid 还活着就**不迁**，并给出提示 —— 避免新应用去接管并关闭仍在运行的上游 Studio。
2. **凭据默认不迁**（:146-147）：`providers.json` 需要显式 `--keys`，且提示"在新应用里重新签到更简单"。
3. **渲染缓存默认跳过**（:127-130）：`.film/cache` 是算出来的不是作品，可用 `--with-cache` 带上。

**迁移范围**（:136-157）：

| 组 | 源 | 目标 |
|---|---|---|
| settings | `~\.openfilm\prefs.json` | `~\.hhai-studio\prefs.json` |
| run-lock | `~\.openfilm\run.json`（仅当进程已停） | `~\.hhai-studio\run.json` |
| projects | `~\Videos\OpenFilm\Projects\*` **和** `<仓库>\projects\*` | `~\.hhai-studio\projects\*` |
| saved | `~\Videos\OpenFilm\Saved\*` | `~\.hhai-studio\Saved\*` |
| exports | `~\.openfilm\exports\*` | `~\.hhai-studio\exports\*` |
| skills（`--skills`） | `~\.openfilm\skills\*` | `~\.hhai-studio\Skills\*` |
| credentials（`--keys`） | `~\.openfilm\providers.json` | `~\.hhai-studio\providers.json` |

> 目标目录与 release flavor 完全一致（`flavor.mjs:34` 的 `studioHome/sharedHome = ~\.hhai-studio`、`library = ~\.hhai-studio\projects`），且 `Saved` 的落点也一致（`locations.mjs:68` 取 `dirname(libraryDefault())` = `~\.hhai-studio\Saved`）—— 这一点很关键，脚本与运行时规则是对齐的。

---

## 2. 必须处理与待办

### 2.1 【阻断】`prefs.json` 的 `projectsFolder` 会把库位置指回旧目录

**事实链**：

| 环节 | 位置 | 行为 |
|---|---|---|
| 键名 | `packages/openfilm/src/locations.mjs:71` | `LOCATION_KEYS = { projects: 'projectsFolder' }` |
| 读取 | `locations.mjs:74-77` | `chosenFolder('projectsFolder')` 从 **sharedHome 的 prefs.json** 取，要求绝对路径 |
| 生效 | `locations.mjs:87` | `libraryRoot = chosenFolder(...) ?? libraryDefault()` —— **自定义值优先于默认** |
| sharedHome | `flavor.mjs:34` | release 的 `sharedHome = ~\.hhai-studio` → **迁过去的 prefs.json 正好落在这个位置，立刻生效** |

**触发条件**：用户曾在**上游** OpenFilm 的 Settings → General 里改过「项目库位置」→ 上游的 `~\.openfilm\prefs.json` 里有 `"projectsFolder": "C:\\Users\\<用户>\\Videos\\OpenFilm\\Projects"`。

**后果**：脚本把 prefs.json 原样复制过去 → HHAIStudio 的 `libraryRoot` = 那个**旧目录** → 迁移过去的项目躺在 `~\.hhai-studio\projects` 里，但 **Studio 仍然去旧目录找项目** → 用户看到"库是空的"，而迁移报告写"已复制 27 个文件"。**全程无报错**。

**修法（推荐 B，可选 A）**：

| 方案 | 做法 | 评价 |
|---|---|---|
| **B（推荐）** | 迁 `prefs.json` 时**剔除 `projectsFolder` 键** → 回落新默认（`~\.hhai-studio\projects`）。**并让报告显式打印这一条**（例："上游的项目库位置 = C:\...\Videos\OpenFilm\Projects，迁移后改为 HHAIStudio 的默认库；原设置不再沿用"） | 语义最干净：旧绝对路径在新机器/新用户名下可能本就不存在，带着走是坑 |
| A | 把 `projectsFolder` **改写为新库路径** | 保留了"用户曾自定义"这个事实，但旧路径失效时反而留下一个指向无效目录的值 |

**实现位置建议**：`buildPlan()` 里对 `settings` 组特殊处理 —— 解析源 prefs.json，若含 `projectsFolder`，则在 copy 前生成一份剔除/改写后的 JSON 落盘（并在 manifest 里记录"transformed"动作，回滚时能还原）。**不要**在 apply 之后再手工改。

**验收要点**：迁移后打开 Studio → Settings → General →「项目库位置」显示的是 `~\.hhai-studio\projects`（或用户重新选的值），**不是**旧的 `Videos\OpenFilm\Projects`；且项目列表非空。

### 2.2 【非阻断】两个小缺口

| # | 缺口 | 影响 | 建议 |
|---|---|---|---|
| a | **回滚不删空目录** | `--rollback` 只删文件（:248），迁过的空目录会留下 | 可接受；如要清理，`rmSync(dir, {recursive:true})` 前必须判空且只删本次创建的目录 |
| b | **冲突项没有处置指引** | 目标已存在且内容不同 → 记为 conflict，不覆盖（安全），但用户不知道怎么办 | 报告的冲突清单后加一行提示："这些目标已存在且内容不同，已保留不动；如需覆盖请先手工备份并删除目标" |
| c | **`providers.json` 默认不迁** | 老用户要**重新签到**（key 在上游的 providers.json 里）；`libraryOff` 等服务设置也一起没了 | 产品需在发版说明写明"需要重新连接一次服务"；`--keys` 迁不迁由 O4 决定（迁的是上游 key，自建网关不认它 → **自建上线后仍要重新签到**，见解耦方案 §7.3） |

---

## 3. 可直接复制的命令（Windows PowerShell 5.1）

> **对外只暴露这一条**：两个脚本按**固定顺序**跑 —— 先迁项目（脚本① `migrate-library.mjs`），再迁其余（脚本② `migrate-openfilm-data.mjs`）。
> 口径文档、发版说明、验收脚本**只引用这一条**，执行者不必选脚本。
> 两个脚本的**安全默认值一致：不带 `--apply` 一律只预演，不写任何文件**。
> PS 5.1 不支持 `&&` 与 `||`；所有路径参数一律**加双引号**（中文与空格路径安全，脚本内部用 node 的 `path.join` 处理 Unicode 路径）。

```powershell
# ── 0. 环境自检 ───────────────────────────────────────────────
$PSVersionTable.PSVersion            # 期望 5.1.x
node -v                              # 期望 v25.8.0；若无，用仓库自带 tools\node\node.exe
cd 'D:\HHAiStudio'

# ── 1. 预演（默认动作，两个脚本都不写任何文件）─────────────────
node .\scripts\migrate-library.mjs
node .\apps\desktop\scripts\migrate-openfilm-data.mjs

# ── 2. 演练：整套流程搬到临时目录，完全不碰 ~\.hhai-studio ─────
$rehearsal = Join-Path $env:TEMP 'hhai-migrate-rehearsal'
node .\scripts\migrate-library.mjs                   --target "$rehearsal" --apply
node .\apps\desktop\scripts\migrate-openfilm-data.mjs --target "$rehearsal" --apply

# ── 3. 执行（固定顺序：先项目，后其余；--apply 才会写盘）───────
node .\scripts\migrate-library.mjs --apply
node .\apps\desktop\scripts\migrate-openfilm-data.mjs --apply

# ── 4. 连个人技能 / 凭据 / 素材库缓存一起搬（可选，都加在脚本②上）──
node .\apps\desktop\scripts\migrate-openfilm-data.mjs --apply --skills --library-cache --with-cache
node .\apps\desktop\scripts\migrate-openfilm-data.mjs --apply --keys   # 凭据；更推荐在新应用里重新签到

# ── 5. 幂等自检：再跑一次，断言"待复制 0"──────────────────────
node .\apps\desktop\scripts\migrate-openfilm-data.mjs | Select-String '待复制 0'

# ── 6. 回滚：用第 3 步输出的 manifest 路径 ────────────────────
$manifest = Get-ChildItem "$env:USERPROFILE\.hhai-studio\migration" -Recurse -Filter 'manifest.jsonl' |
             Sort-Object LastWriteTime -Descending | Select-Object -First 1
node .\apps\desktop\scripts\migrate-openfilm-data.mjs --rollback --manifest "$($manifest.FullName)"
```

**没有全局 node 时**（用仓库自带的）：

```powershell
& '.\tools\node\node.exe' '.\scripts\migrate-library.mjs' --apply
& '.\tools\node\node.exe' '.\apps\desktop\scripts\migrate-openfilm-data.mjs' --apply
```

**两个脚本的参数对照**（目标口径已统一：`--target` 在两者里都是 **HHAIStudio 的 home**）：

| 参数 | 脚本① `migrate-library.mjs` | 脚本② `migrate-openfilm-data.mjs` |
|---|---|---|
| `--apply` | 才会写盘（默认只预演） | 才会写盘（默认只预演） |
| `--target <home>` | 库落在 `<home>\projects` | 全部落在 `<home>` 下 |
| `--from <库目录>` | 上游的库目录（默认 `~\Videos\OpenFilm\Projects`） | —（源固定为上游那几处） |
| `--to <库目录>` | 直接指定库目录（覆盖 `--target`） | — |
| `--with-cache` / `--library-cache` / `--skills` / `--keys` | — | 渲染缓存 / 素材库缓存 / 个人技能 / 凭据 |
| `--rollback --manifest <路径>` | — | 按 manifest 回滚本次创建的文件 |

**路径含中文/空格的注意事项**：

| 场景 | 处理 |
|---|---|
| 目标目录含中文或空格 | 一律用**双引号**包住参数（`--target "$rehearsal"`、`--manifest "$($manifest.FullName)"`）；脚本内部用 node API 处理 Unicode，无编码问题 |
| `$env:TEMP` 含中文 | 可用；建议改用固定路径 `D:\HHAiStudio\.tmp\migrate-rehearsal` 更直观 |
| PowerShell 解析 `--flag=value` | 脚本两种写法都支持（`--flag value` 与 `--flag=value`，见 `:55-63`） |
| 命令太长 | 拆成多行执行；PS 5.1 的管道可跨行（行尾 `|` 续行） |

---

## 4. 与 Studio 设置里 `projectsFolder` 的关系（专章）

**三层关系**：

| 层 | 位置 | 作用 |
|---|---|---|
| 默认值 | `locations.mjs:51-52` `libraryDefault()` | `OPENFILM_LIBRARY` → 回落 `~\Videos\OpenFilm\Projects`；release 下 `OPENFILM_LIBRARY = ~\.hhai-studio\projects`（`flavor.mjs:34` + `main.mjs:565`） |
| 用户的选择 | `locations.mjs:74-77` `chosenFolder('projectsFolder')` | 存在 **sharedHome 的 `prefs.json`** 里，**优先于默认值**（`locations.mjs:87`） |
| 界面 | `locations.mjs:122-127` `locations()` | Settings → General 显示 `path` / `default` / `chosen`；`chosen` 标志**只看 prefs.json 有没有这个键**，与 `OPENFILM_LIBRARY` 无关 |

**迁移后需不需要把 `projectsFolder` 指向新库？**

- **默认情况（用户没自定义过）**：prefs.json 里**没有** `projectsFolder` → 迁过去也不影响 → `libraryRoot` 回落 `OPENFILM_LIBRARY` = `~\.hhai-studio\projects` → **迁移的项目直接可见**。✅ 不需要任何额外操作。
- **用户自定义过**：prefs.json 里有旧的绝对路径 → **必须处理**（§2.1 的方案 B：剔除该键，或 A：改写为新库路径）。**处理后**用户在 HHAIStudio 的 Settings → General 里看到的是新默认路径，`chosen` 标志为 false（未自定义），可以自由改到别处 → **可迁移性保留**。
- **用户已有的选择如何保留**：若用户希望沿用"自定义"这个状态（例如他曾把库放在数据盘 `E:\Projects`），迁移后应当**在 HHAIStudio 里重新选一次**（Settings → General → 项目库位置），而不是靠改 JSON —— 界面操作更安全（`locations.mjs:134-147` `usableFolder` 会校验可写性与层级）。**发版说明里给一句："项目库位置请在新应用里重新确认一次"**。

---

## 5. 仓库位置与验收归属

### 5.1 位置：**现状正确，不动**

`apps/desktop/scripts/migrate-openfilm-data.mjs` 与 `release.mjs`、`start.mjs` 同级 ✔ 理由：

- 它是**一次性运维工具，由人手动跑**，不该自动出现在应用里；
- 打包时 `release.mjs:110` 只把 `desktop/src` 拷进 stage → **`scripts/` 不进安装包** ✔ 迁移脚本不会随应用分发；
- 放在 `apps/desktop/scripts/` 才能复用 `flavor.mjs` 的落点常量（避免脚本里再写一份 `~\.hhai-studio`）—— 当前脚本是硬编码 `join(homedir(), '.hhai-studio')`（:68），**建议改为从 `../src/flavor.mjs` 导入 `FLAVORS.release.studioHome`**，否则 flavor 改了脚本会悄悄对不上。

**⚠ 新增缺口（13:2x 复核发现）：对开发/运维用途，位置现状正确；对终端用户，脚本不可达。**

上面「`scripts/` 不进安装包」只满足**开发/运维代跑**（本机这次迁移就是这么做的）。但 Q4 的真实用户场景是「他机器上装着上游 OpenFilm → 装了 HHAIStudio → 上游的项目要能看到」—— **终端用户不会去下载并运行 node 脚本**，两个脚本都不在安装包里 → 用户手上没有任何迁移入口。

| 方案 | 做法 | 代价 | 评价 |
|---|---|---|---|
| **A. 安装器附带迁移工具**（推荐，阶段1 可做） | 把脚本①/② + 一个 `.cmd`/`.bat` 打成独立 zip 随安装包分发；安装完成后的首次启动提示里给出路径，用户双击运行 | 要解决 node 运行时（可用 Electron 自带的 node 跑脚本） | **不改应用逻辑，最小改动** |
| B. 应用内首启引导 | 首次启动检测上游 home 存在且新库为空 → 提示「检测到上游的 N 个项目，是否导入」；底层把 `migrate-library.mjs` 已导出的 `migrate()`/`report()` 搬进 `packages/openfilm/src/` 复用 | 要动应用逻辑与打包边界 | 体验最好，留作阶段2 |
| C. 发版说明给一个下载链接 | 文档指引 | 用户不会做 | 不推荐 |

**建议**：阶段1 走 A，把 B 列为阶段2 优化项。无论走哪条，都要求**对外入口唯一**（§8.3 第 5 条）——这也是 Q3 现在改成「要对终端用户可达」的原因。

### 5.2 验收归属：**不进 `qa\stage1\`，建议另立 `qa\stage2\`**

- `qa\stage1\` 由测试工程师并行编辑（且阶段1 的范围是品牌与基座）→ **不动**；
- 建议新建 `qa\stage2\verify-migration.ps1`，只做**只读断言**（不执行 apply）：
  1. **幂等**：在 `--target <临时目录>` 下连跑两次 dry-run，断言第二次报告里「待复制 0」；
  2. **不删源**：静态断言脚本源码中对**源路径**无删除调用（只有 `.part-` 残留与回滚删目标）；
  3. **冲突不覆盖**：在临时目录预置一个同名不同内容的文件 → 断言报告把它列为「冲突」且目标内容未变；
  4. **projectsFolder 处理**：构造一个含 `projectsFolder` 的源 prefs → 断言报告里出现处理提示，且迁移后的 prefs 不含旧的 `projectsFolder`；
  5. **usage 完整**：断言 `--help`/`--rollback --manifest` 的用法文本存在。

### 5.3 与阶段1 验收门禁的关系

测试工程师的实跑（12:32）：核心 40 项 = **38 PASS / 1 FAIL / 1 WARN，退出码 1**，唯一 FAIL 是 **1.3.11（appId 与 flavor.bundleId 同源）**。该项**已由运维在 `release.mjs:194` 修复** → 修好后重跑即可转绿：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>
```

另有一项 **D-01 / ADV-11**（后端开发责任）：`packages/openfilm/studio/server/exports.test.mjs:189` 的断言写死旧行为（导出到 Desktop），实际现在是 `~\.hhai-studio\exports` → **改断言，不得改实现**。

---

## 6. 执行时机与前置条件

| 时机 | 建议 | 理由 |
|---|---|---|
| **开发/测试阶段** | 只在 `--target <临时目录>` 下演练，**不 apply 到真实 home** | 开发机的 `~\.hhai-studio-dev` 与正式版的 `~\.hhai-studio` 是两个家；apply 到真实 home 会污染发布后的首启状态 |
| **正式发布** | 在**第一个正式版安装之后、用户首次启动新版之前或之后**执行 | 此时 `~\.hhai-studio` 已存在但为空，迁移结果干净 |
| **不要在发布前 apply 到本机** | 本机是开发环境，不是用户机 | 避免"迁移已做"的假象掩盖用户侧问题 |

**apply 前置条件**（逐条）：

1. **关闭上游 OpenFilm**（含它的 Studio）：脚本会检测 `run.json` 的 pid，进程活着就不迁运行锁；但文件被占用仍可能导致复制失败。
2. **关闭 HHAIStudio**：否则 `~\.hhai-studio\prefs.json` 正在被 Studio 读写，apply 可能撞成 conflict。
3. **先跑一遍 dry-run 并人工看报告**，特别是冲突清单与 projectsFolder 提示。
4. **磁盘空间**：目标所需 = 源项目 + Saved + exports 的总量（dry-run 报告会给出 MB 数）。

**apply 后**：

1. 重启 HHAIStudio；
2. 打开 Settings → General 确认「项目库位置」是 `~\.hhai-studio\projects`；
3. 确认 Projects 列表里能看到迁移来的项目；
4. **重新连接一次服务**（`providers.json` 默认不迁 → key 与服务设置没有）。

---

## 7. 验收判据（给测试工程师的清单）

| # | 用例 | 判据 |
|---|---|---|
| T1 | 临时目录下连跑两次 dry-run | 第二次「待复制 0」 |
| T2 | 目标预置同名不同内容文件 | 报告列为「冲突」且目标内容未变 |
| T3 | 源 prefs 含 `projectsFolder` | 报告出现提示；迁移后的 prefs 不含旧的 `projectsFolder`（或已改写为新库） |
| T4 | 中断模拟（手工留一个 `.part-` 文件） | 下次运行自动清理该残留（`:263-264`） |
| T5 | `--apply` 后 `--rollback` | 本次创建的文件被移除、原有文件未动；再跑一次 dry-run 报告为「待复制」原数 |
| T6 | 源目录完整性 | apply 前后源目录的文件数与 sha 完全一致（只复制不删源） |
| T7 | run.json | 上游 Studio 在运行时 → 报告提示不迁运行锁；停掉后再跑 → 迁入 |
| T8 | 迁移后 Studio 行为 | 项目列表可见、Settings 库位置为新默认、`exports` 落在 `~\.hhai-studio\exports` |
| T9 | 全程无删除 | 静态断言脚本对源路径无删除调用 |

---

## 9. 两个迁移脚本并存：入口与语义统一（2026-11-16 13:15 复核新增）

仓库里存在**两个**迁移脚本，口径文档只写「迁移脚本 apply」而未指明是哪个 → 极易执行错，且两者语义冲突。

### 9.1 两者对照

| 维度 | `scripts/migrate-library.mjs`（根 scripts/） | `apps/desktop/scripts/migrate-openfilm-data.mjs`（本文评审对象） |
|---|---|---|
| 范围 | **只有项目库** | prefs / run-lock / projects / saved / exports /（可选）skills /（可选）keys /（可选）library-cache |
| 粒度 | 项目级（整目录） | 文件级（逐文件 sha 比对） |
| 同名冲突 | **改名**（`freeName` → "原名 2"；名字被**任何**目录占用都算占用） | 记 `conflict`，不覆盖 |
| 幂等依据 | `.film/id`，缺失则用名字 | 目标与源 sha256 相同 |
| 回滚 | **无** | manifest + `--rollback` |
| 原子性 | staging 目录（`<库>\.migrating\<项目名>`）+ rename | `.part-` + rename |
| 默认动作 | **默认 dry-run**（`--apply` 才写，2026-11-16 已改） | **默认 dry-run**（`--apply` 才写） |
| 破坏性风险 | **已修**：不再删除目标里的任何东西（2026-11-16） | 无（只删 `.part-` 与回滚删目标） |
| 目标参数 | `--target <home>`（库落在 `<home>\projects`）、`--to <库目录>`、`--from <库目录>` | `--target <home>` |
| 自带测试 | `migrate-library.test.mjs`（**10 用例全绿**） | 无独立测试（本轮以验收台覆盖，16 项全绿） |

### 8.2 三个问题（2026-11-16 桌面端开发已全部修掉）

**问题 1｜入口不统一**：口径与发版说明只说「迁移脚本 apply」，两个脚本都能跑 → 执行者按直觉选一个 → 结果不可预期。
→ **已解**：对外只暴露 §3 那一条固定顺序的命令（脚本① 迁项目 → 脚本② 迁其余），口径与发版说明只引用它。

**问题 2｜`migrate-library.mjs` 曾无条件删除目标目录**（破坏性）：

```js
rmSync(at, { recursive: true, force: true });   // ← 已删除
renameSync(staging, at);
```

`takenNames` 原先只收集「目标里含 `film.html` 或 `.film/id` 的目录」（`libraryProjects()`），目标里一个**同名但不是项目**的目录（用户自建的文件夹）不在集合 → `freeName` 认为该名字可用 → 上面那一行会**把它整个删掉**再用迁移来的项目替换。
→ **已修**：① `takenNames` 现在收目标里**每一个**名字（不只是项目）→ 被占用的名字一律绕开；② 目标目录**不再有任何删除**（原来的 `rmSync(at, ...)` 整行去掉），落位前先 `existsSync(at)` 判定，真有东西就**报错并保留**，不删；③ staging 改到 `<库>\.migrating\<项目名>`（只删自己那份残留）。

**问题 3｜安全默认值相反**：脚本① 默认写盘、脚本② 默认预演。
→ **已修**：脚本① 现在**不带 `--apply` 一律只预演**（`--dry-run` 仍然接受，语义相同），两个脚本默认值一致。

### 8.3 收口决定（架构决定，2026-11-16 13:2x 修正）

> **修正说明**：初版曾写「以脚本②（migrate-openfilm-data.mjs）为唯一入口、废除脚本①」。核对实际执行（**脚本① 迁项目 → 脚本② 迁其余**）后该判断不成立，已修正：**保留分工**。理由：脚本① 有**项目级改名策略**与**非 ASCII 逐文件复制**（Node 25 的 `fs.cpSync` 在非 ASCII 路径上原生崩溃），而脚本② 是文件级 sha 比对、**没有改名策略** —— 脚本② 单独做项目，同名项目会因 conflict 而**迁不过去**。

| # | 决定 | 理由 | 状态 |
|---|---|---|---|
| 1 | **保留分工**：脚本① = 项目级；脚本② = prefs / run-lock / saved / exports /（可选）skills /（可选）keys /（可选）library-cache | 两者能力互补，幂等键兼容（「①→②」与「②→①」两种顺序都正确跳过） | ✅ |
| 2 | **修脚本① 的破坏性删除** | 目标里存在「同名但不是项目」的目录时会被整个删掉再替换 → 与「只复制、绝不覆盖」的口径冲突 | ✅ 已修 |
| 3 | **脚本① 的默认动作改为 dry-run**（与脚本② 一致） | 两脚本的安全默认值必须一致 | ✅ 已改 |
| 4 | **脚本② 补 `projectsFolder` 的处理**（剔除 + 报告提示） | 本机未触发，但别的机器上上游 prefs 可能带 → 防御性修复 | ✅ 已补 |
| 5 | **对外只暴露一条命令**：脚本① 迁项目 → 脚本② 迁其余（固定顺序） | 口径与发版说明只引用这一条，避免执行者选错脚本 | ✅ 写进 §3 |

### 9.4 实现结果（桌面端开发，2026-11-16 13:5x）

**改了什么**

| 文件 | 改动 |
|---|---|
| `apps/desktop/scripts/migrate-openfilm-data.mjs` | 迁 `prefs.json` 时若源含 `projectsFolder`：**剔除该键**后写入（`addContent()` + `copyOne()` 写改写后的内容，sha 与 manifest 都按写出去的内容算）；报告顶部新增「注意：上游的项目库位置 = …；迁移后改为 HHAIStudio 的默认库 <home>\projects」 |
| `scripts/migrate-library.mjs` | ① 默认改为 **dry-run**（`--apply` 才写）；② 目标里**任何**已存在的名字都算占用 → 改名绕开；③ **删掉** `rmSync(at, ...)`，落位前只判定不删除；④ staging 改到 `<库>\.migrating\<项目名>`；⑤ 新增 `--target <home>`（与脚本② 同义：库落在 `<home>\projects`） |
| `scripts/migrate-library.test.mjs` | 新增 3 个用例：非 ASCII 项目名 / 同名但非项目的目录不被删 / 不带 `--apply` 不写盘 → **10 用例全绿** |
| `docs/PHASE2-MIGRATION-T1.md` | §3 换成固定顺序的统一命令（含两个脚本的参数对照表）；本节按实际实现校准 |

**验收（全部在临时目录里做，没有再对真实 home 执行 `--apply`）**

| # | 判据 | 结果 |
|---|---|---|
| a | 源 prefs 含 `projectsFolder` → 报告出现那行提示，迁后的 prefs 不含该键；源 prefs 不含 → 行为不变 | ✅ 4/4 |
| b | 目标里预置「同名但不是项目」的目录 → 预演与执行后该目录**原样还在**，迁入项目落在 `未命名 2` | ✅ 4/4 |
| c | 脚本① 不带 `--dry-run` 时**不写任何文件** | ✅ |
| d | 连跑两次预演 → 第二次「待复制 0」；两次预演报告相同 | ✅ 2/2 |
| e | 「①→②」「②→①」两种顺序 → 都正确跳过（0 冲突、0 改名、文件逐字节一致） | ✅ 4/4 |
| — | 真实的 `~\.hhai-studio\projects` 未被本轮改动 | ✅ |

> 幂等键保持兼容：脚本① 用 `.film/id`（缺失则名字），脚本② 用文件 sha256 —— 「①→②」时脚本② 按 sha 跳过，「②→①」时脚本① 按 id 认得同一个项目并跳过。

## 9. 待确认

| # | 问题 | 我的建议 | 影响 |
|---|---|---|---|
| Q1 | `projectsFolder` 是**剔除**还是**改写为新库路径** | **剔除**（旧的绝对路径在新机器/新用户名下可能本就不存在），并在报告里显式提示 | 决定 §2.1 的实现 |
| Q2 | `--keys` 是否提供 / 是否做首启引导 | **不迁密钥**，但首启引导里说明"需要重新连接一次服务" | 影响用户首启体验与发版说明 |
| Q3 | 迁移脚本是否随应用分发 | **对终端用户要可达**（见 §5.1 的三个方案）—— 现状「脚本不进安装包」只满足开发/运维代跑，**终端用户拿不到**；阶段1 建议走「安装器附带迁移工具」 | 决定 Q4 的项目导入在真实用户机上是否成立 |
| Q4 | 脚本的 HOME 常量是否改为从 `flavor.mjs` 导入 | 改，避免两处落点漂移 | 维护性 |
| Q5 | `productsFolder` 之外的上游自定义项 | 逐项核对上游 prefs.json 的全部键，仅对与库位置相关的键做处理 | 避免漏迁/误迁 |
