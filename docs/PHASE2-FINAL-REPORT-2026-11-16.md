# 阶段1 / 阶段2 架构评审与隔离收口 · 最终报告

> 阶段：阶段1 收口 + 阶段2（隔离主线）
> 负责人：架构师（bot_3feb9e0dcb66）
> 日期：2026-11-16
> 状态：**阶段1 已验收通过；阶段2 隔离主线已落地并核验；4 项发布前硬化已完成并通过独立验收；「服务解耦」子项暂缓**
> 关联文档：`docs/ARCH-REVIEW-2026-11-16.md`、`docs/PHASE2-SERVICE-DECOUPLING.md`、`docs/PHASE2-RELEASE-ISOLATION-REVIEW.md`、`docs/PHASE2-MIGRATION-T1.md`、`docs/RELEASE-CHECKLIST.md`、`docs/PHASE2-SFX-AUDIO-PLAN.md`、`docs/tasks/T1-remove-upstream-links.md`、`docs/tasks/T3-hide-canvas.md`

---

## 0. 结论（先行）

1. **阶段1 已验收通过**：12:43 实跑 `39 PASS / 0 FAIL / 1 WARN`，退出码 0。品牌白标化的 4 个隔离洞（1/2/3/4）全部闭合，G1 的 `appId` 已与 flavor 同源。阶段1 可以放行。
2. **阶段2 的实际主线不是「服务解耦」**。业务方最新决定是「先不做自建服务和账号，保留端口，以后再说」，因此**解耦子项不立项、不派工**，`docs/PHASE2-SERVICE-DECOUPLING.md` 已降级为「将来重启时的参考」，并在文首加了暂缓横幅。阶段2 实为三件事：①下线上游官网外链 ②本地音效库 + AI 音效/AI 音乐本地模型 ③隐藏画布 UI 入口（后端保留）。
3. **release 数据目录隔离已落地**：4 个洞全闭 + T1 迁移脚本已 `apply` 并经我独立核验通过（项目、prefs、recent 指向均正确）。**本轮唯一真正影响发布的一条不是技术缺陷，而是可达性** —— 迁移脚本在 `scripts\` 目录、不进安装包，**终端用户拿不到迁移入口**，「既有项目导入」在真实用户机上还不成立。
4. **4 项发布前硬化已完成，并通过我的独立验收**（2026-11-16 13:5x 交付）：`task_8cddf08b5551` 状态 `done`；我逐处读源码 + 实跑复验（单测 10/10、默认运行前后 home 快照 840→840 零变化、`projectsFolder` 两条分支用假 home 独立复现）→ **4 项全部通过**。详见 §7。
5. **口径侧的旧账已全部清零**：磁盘口径 `docs/brand-scope/BRANDING-SCOPE.md` **已到 v6**（写入暂缓决定，且 §4.2 已按架构师实测把边界表重写为 C1–C10）；团队记忆 `hhai.stage2.decoupling` **也已更新**（现含 C1–C10、三处勘误、H1–H3、E1/E2，并写明"不要按旧口径实施"）。解耦方案 §2 首行同步改为暂缓口径 —— 旧数字**只保留在文首的警示行**里作为"作废提醒"。
6. **发布流程的检查清单已落为 `docs/RELEASE-CHECKLIST.md`**（不随解耦暂缓搁置）：安装器身份（§13）、旧 appId 清理（§13.5）、回归 16 项（§13.4）、验收 8 处（§13.7）、迁移可达性、白标化与外链、发版说明 6 条、分工与顺序、未闭环项汇总。
7. **T2/T3 的底座改造已闭并经我源码级核验**（§5.1）：三条 CLI 入口的 `OPENFILM_LIBRARY` 统一到 `~\.hhai-studio\projects`；dev/preview 的 flavor library 由上游的 `null` 改为 LIBRARY（与 release 同库），sharedHome 仍各自独立。**同时勘误团队记忆一处**：其称 `projects.mjs:46` / `dev.mjs:26` 回落 `~/.openfilm`，实际两处均已是 `.hhai-studio`（需 Chief / 群管理员更正）。
8. **三轮回传要分清**：`batch_26c42b6bd677` 是我主动取消的早期派工（回执为空、不计完成）；`batch_20e4d8edf402` 是首轮群讨论（13:25 开、14:41 结束为 cancelled，无产出、不计完成）；真正的最新版 `batch_1ace8cac4f31` / `task_8cddf08b5551` 已 `done` 并通过验收。我名下**已无遗留待办**。

---

## 1. 授权范围与本次交付边界

| 项 | 内容 |
|---|---|
| 授权 | 阶段2「服务解耦」与「release 数据目录隔离」的技术方案与评审；结论以文档形式落 `D:\HHAiStudio\docs\`；同步软开研发组（`grp_f95476b43e7c`）；对派发结果做验收并只回传验收后的产出 |
| 我改了 | `docs\` 下 5 份评审/方案文档 + 本报告；`qa\` 只读 |
| 我没改（有意） | `qa\stage1\`（测试工程师并行编辑）；`apps\desktop\scripts\release.mjs`（运维部署并行编辑）；源仓 `D:\HAIStudio\Openfilm1`（只读） |
| 命名红线 | 服务正式名称与账号语义（Q2）**不得自行定名**，全部以占位名处理 |

---

## 2. 交付物清单

### 2.1 文档（全部落盘）

| 文件 | 大小 | 内容 |
|---|---|---|
| `docs/ARCH-REVIEW-2026-11-16.md` | 23.6 KB | 首轮契约勘误与隔离评审；纠正第 4 节把 6 端点写成 3 契约的口径错误 |
| `docs/PHASE2-SERVICE-DECOUPLING.md` | 72.1 KB | 解耦方案 v1→v4：契约表 C1–C10、零改动条件 Z1–Z12 + 例外 E1/E2、§8 过渡期策略、§9 三档口径、§12 里程碑 M1–M6 与回退 R1–R4、§13 安装器身份与 8 处验收、WBS S1–S15、开放项 O1–O11。**文首已加暂缓横幅** |
| `docs/PHASE2-RELEASE-ISOLATION-REVIEW.md` | 24.2 KB | 4 个洞的全链路核对、8 项静态 + 6 项实机验收、0.1 复核状态、开放项收口 |
| `docs/PHASE2-MIGRATION-T1.md` | 24.6 KB | T1 迁移脚本评审与执行手册：§2.1 阻断项、§3 可复制命令、§4 projectsFolder 三层关系、§5 仓库位置与终端用户可达性、§7 验收 T1–T9、§8 两脚本收口、§9 待确认 |
| `docs/PHASE2-SFX-AUDIO-PLAN.md` | 33.0 KB | 阶段2 主线②：本地音效库 + AI 音效/AI 音乐本地模型方案 |
| `docs/tasks/T1-remove-upstream-links.md` | 13.3 KB | 主线① 任务包：下线上游官网外链 |
| `docs/tasks/T3-hide-canvas.md` | 27.7 KB | 主线③ 任务包：隐藏画布 UI 入口 |
| `docs/PHASE2-FINAL-REPORT-2026-11-16.md` | 本文件 | 最终报告与验收结论 |

### 2.2 群同步（软开研发组 `grp_f95476b43e7c`，共 7 次）

| request_id | 内容 | 状态（2026-11-16 14:4x 终态） |
|---|---|---|
| `arch-review-20261116-phase2-summary` | 首轮摘要（**含暂缓前的旧表述**，见下方说明） | 群讨论 `batch_20e4d8edf402` / `task_e2535168db7f`：**已取消并结算**（13:25 起讨论、14:41 结束），**无产出，不计交付** |
| `arch-review-20261116-phase2-addendum` | 补充：契约勘误 + 隔离洞结论 | 群讨论 `batch_6956f7ac6272` / `task_0f8d8c16fb3a`：**已取消并结算**，无产出 |
| `arch-review-20261116-phase2-round3` | 第三轮：解耦暂缓 + 阶段2 主线改道 | 群讨论 `batch_b252644b5b89` / `task_eb91eab06e56`：**已取消并结算**，无产出 |
| `arch-review-20261116-phase2-final` | 最终验收结论 + 最终报告摘要 | 说明性消息（此前排在讨论之后，讨论已于 14:41 结束 → 进入发送队列） |
| `arch-review-20261116-phase2-final-addendum` | 补充勘误：T2/T3 核验 + 团队记忆 `hhai.stage2.path-isolation` 两处更正 + 4848 观察项 | 同上 |
| `arch-review-20261116-phase2-defer-final-brief` | 暂缓标注落点 + 洞状态 + 发布清单路径 | 同上（按业务方要求：**只说明、不组织讨论**） |
| `arch-review-20261116-phase2-defer-clarify` | **更正暂缓前的旧表述**（Chief 裁断要求的澄清）：业务方最新决定为暂缓 | 同上；**以本条为准**，末尾注明"无需回复" |

> **三段群讨论为何全部取消**：前两段由我主动取消（避免团队按已暂缓的解耦方案开工）；第三段（summary）在讨论开启期间无人接手、于 14:41 结束为 cancelled。**三段都不含产出，一律不计交付** —— 这正是"受理话术 ≠ 完成"的边界：一条已送达的消息或一段已取消的讨论，不等于工作交付。
>
> **唯一带旧表述的是首轮 summary**（「业务方已拍板 Q1=解耦 / Q4=完全隔离」，那是暂缓决定**之前**的说法）。该冲突已由产品文档登记为 v6 §3.1 C1 并关闭；上述 `defer-clarify` 一条即为该旧表述的公开更正。

### 2.3 派工

| 项 | 值 |
|---|---|
| task_id | `task_8cddf08b5551` |
| batch_id | `batch_1ace8cac4f31` |
| request_id | `message_5471ede794e7` |
| 接收方 | 桌面端开发（`bot_b6f31d3efaff`） |
| 状态 | **done（2026-11-16 13:5x 交付，已通过我的独立验收）** —— 详见 §7 |
| 已被取代的早期版本 | `batch_26c42b6bd677` / `task_4a711fb90f32`（request_id `message_412922f21e9c`）：我主动取消，回执为空，**不计完成** |

---

## 3. 阶段1 验收结论

**结论：通过。** 依据：

- 12:43 实跑 `qa\stage1\verify-stage1.ps1`：**39 PASS / 0 FAIL / 1 WARN，退出码 0**。
- 14:31 复跑（**测试工程师口径，我未复跑**）：门禁已扩到核心 **1.1~1.8 共 43 项**（新增 1.7.6/1.7.7 下载入口、1.8 迁移轻量核对）= **42 PASS / 0 FAIL / 1 WARN**，附加 11 行 = 5 PASS / 6 WARN，**退出码 0**。唯一核心 WARN = D-04（设置界面可见 `openfilm.dev`，见 §8）。
- 4 个隔离洞全闭（0.1 复核状态）：
  - 洞 1/2/3/4 全部关闭，见 `docs/PHASE2-RELEASE-ISOLATION-REVIEW.md` 复核状态节。
- **端口统一为 4748（release 口径）**，四处硬编码我逐处独立核验，未采信文档自述：

  | 位置 | 事实 |
  |---|---|
  | `packages/openfilm/studio/client.mjs:44` | release 端口 4748 |
  | `packages/openfilm/studio/server/main.mjs:57` | 4748 |
  | `packages/openfilm/studio/server/server.mjs:123` | 4748 |
  | `apps/desktop/src/main.mjs:725` | agent env 改为 getter 读取；`agent-env.mjs` 及其测试存在 |

- **G1 安装器身份单一事实源**：`apps/desktop/scripts/release.mjs:194` 取 flavor bundleId，appId 与 flavor 同源。
- 构建护栏与风险点已核对：`release.mjs:76-93`（构建护栏）、`:260-262`（`adHocSign --deep` 对嵌套 ShipIt 的风险）、`:292-305`（`assertNoUpstreamFeed`）。

---

## 4. 阶段2 方向变更：服务解耦降级为参考

### 4.1 变更事实

业务方最新决定：「**先不做自建服务和账号，保留端口，以后再说**」。
→ Q1 / Q2 / Q4 **暂缓** → 解耦子项**不立项、不派工**，方案文档降级为将来重启的参考（文首已加暂缓横幅，`docs/PHASE2-SERVICE-DECOUPLING.md` §0 第 9 条同步）。

### 4.2 方案本身的结论（保留，以便将来重启直接用）

- **解耦边界以源码实测为准**：**6 个 HTTP 端点 + 1 个授权页 + 3 个环境变量**，不是文档早期写的「3 个契约」。勘误：`GET {base}/models` → 实际为 `GET /v1/agent/models`；**没有任何代码 `GET /v1/agent`**；第三个变量是 `OPENFILM_COMMUNITY_LIBRARY_URL`（`packages/openfilm/studio/server/community-library.mjs:17`）。
- **人日对外口径不变**：L0 = 4 人日 / L1 = 9 人日 / L2 = 34–47 人日。内部组件自底向上为 48–71 人日，差额落在媒体任务系统与向量/社区素材库 —— **对外仍承诺 34–47**，S6/S7 立项时再复核。
- **顺序**：解耦先行 → ③ 内部标识符改名后行（文件重叠 + 服务主体名属 ② 的一部分 + 外部依赖先走）。
- **余额无查询接口**，只能靠错误语义识别 → 网关必须复刻 `packages/openfilm/studio/server/common.mjs:52-58` 与 `pi-config.mjs:260` 的状态码/文案表。
- **failover 必须放网关层**：客户端轮询会把 A 的 key 发给 B。BYOK 只覆盖对话、不覆盖媒体。**本地模型兜底不做**。
- **过渡期主体词参数化**（≈51 处 `{service}` 占位符）。**本地音频模型落地后必须分两个主体**：自有本地来源 / 第三方云来源 —— 不能一个 `{service}` 覆盖两者。
- **安装器身份**：`appId` 取 flavor bundleId（`release.mjs:194`）。
- 待处理遗留：`packages/openfilm/studio/server/providers/openfilm.mjs:23` 的 `NAME='HHAIStudio'` 仍为硬编码；`sign-in.mjs:72/102` 的 PKCE 签发/吊销。

### 4.3 阶段2 实际主线（三件）

| # | 主线 | 现状 |
|---|---|---|
| ① | 下线上游官网外链 | 任务包 `docs/tasks/T1-remove-upstream-links.md` 已出，**D4 不做保留接口**。⚠️ 该任务包仍保留了 `communityChannels` 的 `github.com/openfilm/openfilm/discussions` 上游链接 —— **建议一并下线或登记为保留项** |
| ② | 本地音效库 + AI 音效/AI 音乐本地模型 | 方案 `docs/PHASE2-SFX-AUDIO-PLAN.md` 已出：`audiocpp_cli.exe` 自带 HTTP/SSE，无需 Rust，约 8–10 人日；素材落项目 `assets/`，素材库只读不需改造 |
| ③ | 隐藏画布 UI 入口（后端保留） | 任务包 `docs/tasks/T3-hide-canvas.md` 已出。**T2/T3 的底座改造（CLI 入口统一 + dev/preview flavor 库统一）已由桌面端开发收口**，我已独立核验源码事实，见 §5.1 |

---

## 5. release 数据目录隔离：4 洞闭合核验

**结论：4 洞全闭。** 关键事实链（不采信文档自述，逐处核验）：

| 事实 | 位置 |
|---|---|
| flavor 的 HOME/LIBRARY 常量 | `apps/desktop/src/flavor.mjs` —— release 4748 / preview 4777 / dev 4757 / bench 4767 |
| 三个 flavor 的 library 统一为 `~\.hhai-studio\projects`；preview/dev 的 sharedHome 各自独立 | 同上 |
| 库位置优先级：`projectsFolder` 用户选择 > 默认 | `packages/openfilm/studio/server/locations.mjs:51-52`（libraryDefault）、`:59-61`（exportsDefault）、`:68`（savedRoot）、`:71` / `:74-77` / `:87`（优先级） |
| 7 个硬编码模型 id（网关必须沿用） | `apps/desktop/src/openfilm-models.mjs:2-10` |

静态 + 实机验收共 14 项（8 静态 + 6 实机），明细见 `docs/PHASE2-RELEASE-ISOLATION-REVIEW.md`。

### 5.1 T2/T3 收口核验（本轮新增，源码级独立核验）

团队记忆 `hhai.stage2.path-isolation` 记录桌面端开发已收口 T2/T3。**我不采信自述，逐处读源码核对，结论：与自述一致（测试通过与否为对方自报，未复跑）。**

**T3 —— flavor 的库统一（`apps/desktop/src/flavor.mjs`）**

| flavor | studioHome | library | sharedHome | 端口 | 行号 |
|---|---|---|---|---|---|
| release | `~\.hhai-studio` | `~\.hhai-studio\projects` | `~\.hhai-studio` | 4748 | `:35-41` |
| preview | `~\.hhai-studio-preview` | `~\.hhai-studio\projects` | `~\.hhai-studio-preview` | 4777 | `:42-45` |
| dev | `~\.hhai-studio-dev` | `~\.hhai-studio\projects` | `~\.hhai-studio-dev` | 4757 | `:46-49` |
| bench | `benchDir\home` | `benchDir\projects` | `null` | 4767 | `:53-56` |

对照源仓（只读）`D:\HAIStudio\Openfilm1\apps\desktop\src\flavor.mjs:32`：上游 dev 是 `library: null, sharedHome: '.openfilm'` → **本次把 dev/preview 的 library 从 `null` 改为 LIBRARY，是 Q4「三 flavor 统一到 `~\.hhai-studio\projects`」的落地，属有意为之**；sharedHome 各自独立，保证 dev 构建不读到正式版 prefs。bench 仍完全隔离在 benchDir，正确。

**T2 —— CLI 入口统一（三条 `.cmd` 的 `OPENFILM_LIBRARY`）**

| 文件 | OPENFILM_HOME | OPENFILM_SHARED_HOME | OPENFILM_LIBRARY | OPENFILM_STUDIO_PORT |
|---|---|---|---|---|
| `studio.cmd` | `~\.hhai-studio` | `~\.hhai-studio` | `~\.hhai-studio\projects` | 4748 |
| `openfilm.cmd` | `~\.hhai-studio` | `~\.hhai-studio` | `~\.hhai-studio\projects` | 4748 |
| `studio-dev.cmd` | `~\.hhai-studio-dev` | `~\.hhai-studio-dev` | `~\.hhai-studio\projects` | 4757 |

三条入口的 library 全部指向同一库 ✅；dev 的 HOME/SHARED_HOME 独立于 release ✅，与 flavor 表完全一致。

**⚠️ 对团队记忆的一处勘误（我无权改团队记忆，在此登记）**

团队记忆 `hhai.stage2.path-isolation` 称「上游遗留未改：① `studio/server/projects.mjs:46` studioHome 回落 `~/.openfilm` ② `packages/openfilm/scripts/dev.mjs:26` OPENFILM_SHARED_HOME 回落 `~/.openfilm`」。**与代码不符**：两处回落**均已改为 `.hhai-studio`** ——

- `packages/openfilm/studio/server/projects.mjs:46` → `process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio')`
- `packages/openfilm/scripts/dev.mjs:26` → `process.env.OPENFILM_SHARED_HOME || join(homedir(), '.hhai-studio')`

仅 `projects.mjs:49` 的**注释**仍写 `~/.openfilm/key`（陈旧注释，非行为）。该记忆条目的这两处描述需要更正（需 Chief / 群管理员处理，我只能写 `scope=self`）。

**观察项（不阻塞，记录备查）**：`packages/openfilm/scripts/dev.mjs:27` 的 `OPENFILM_STUDIO_PORT` 兜底值仍是 `'4848'`，与 dev flavor 的 4757 不同。**对照源仓 `Openfilm1\packages\openfilm\scripts\dev.mjs:27` 同为 `4848`，且上游 flavor dev 端口同样是 4757 → 属上游同源的既有怪异，不是本次改造引入的回归**；经 `studio-dev.cmd` 启动时该兜底被 env 覆盖为 4757，实际不影响使用。


---

## 6. T1 迁移：执行结果与核验证据

**结论：已 `apply` 完成，我独立核验通过。**

| 核验项 | 结果 |
|---|---|
| `~\.hhai-studio\projects` | ✅ 2 个项目在位，含中文名 assets：`雪层断裂_Snowpack Fracture.wav`、`巡天遥看八千年.mp4` |
| `~\.hhai-studio\prefs.json` | ✅ 已迁入，且**不含 `projectsFolder`** —— §2.1 阻断项本机未触发 |
| `~\.hhai-studio-dev\studio.json` | ✅ `recent` 已指向新库（不再回写上游项目） |
| `~\.hhai-studio\studio.json` | 不存在 —— release 尚未启过，符合预期 |

> 复核方式（已变，两个脚本**默认都只预演**）：直接 `node scripts\migrate-library.mjs` 与 `node apps\desktop\scripts\migrate-openfilm-data.mjs`（不带 `--apply` 即预演、不写盘）；演练用 `--target <临时目录>`。**不要在已 apply 的机器上再 `--apply`**。

**未触发 ≠ 已修复**：阻断项 `projectsFolder` 之所以没出事，是因为**本机上游 prefs 里本就没有该键**，别的机器上仍可能带 → **代码层防御已于 2026-11-16 13:5x 补上并通过我的独立验收**（§7.2 第 1 项）：源含该键即剔除并打印提示，源不含则行为逐字节不变。

---

## 7. 派工验收结论（4 项发布前硬化 —— **✅ 已完成并通过独立验收**）

### 7.1 任务状态

`get_tasks` 查询 `task_8cddf08b5551`（batch `batch_1ace8cac4f31`）：**status = `done`，complete = true** —— 2026-11-16 13:5x 由桌面端开发交付。

**三轮回传要分清**（受理话术 ≠ 完成）：

- `batch_26c42b6bd677` / `task_4a711fb90f32`：**cancelled**、内容为空 → 我在 13:2x 主动取消的早期版本（措辞把「发布前硬化」误写成「阻断级修复」）→ **不是产出，不计完成**。
- `batch_20e4d8edf402` / `task_e2535168db7f`：**cancelled**、内容为我自己的首轮群摘要 → 那是一段**群讨论**，13:25 开、14:41 结束为 cancelled，**无团队产出，不计完成**（详见 §2.2）。
- `batch_1ace8cac4f31` / `task_8cddf08b5551`：**done** → 本轮的验收对象。

### 7.2 逐项复核（架构师独立验收：读源码 + 实跑复验）

| # | 要求 | 落地后的源码事实（本次核对） | 判定 |
|---|---|---|---|
| 1 | 脚本② 补 `projectsFolder` 防御：剔除该键 + 报告提示 | `migrate-openfilm-data.mjs:86-93` 新增 `readPrefs()`；`:174-187` 源含该键 → **剔除该键** + 写改写内容 + 记 highlight；源不含 → 原逐字节复制（行为不变）；`:230-234` 报告打印「注意：」块；`:245` 清单标注「（写过去的是改写后的内容：剔除了 projectsFolder）」；`:271-281` `copyOne()` 写改写内容，sha/manifest 按**写出去的内容**算 → 回滚校验仍成立 | ✅ **通过** |
| 2 | 脚本① 修 `:152` 的无条件 `rmSync(at, …)` | `migrate-library.mjs:164-180` 该行**已删除** → 落位前 `existsSync(at)` 判定，真有东西就**抛错并保留**（进 `failed`、退出码 1）；`takenNames` 收目标里**每一个**名字（`:131-142`）→ 被占用一律改名绕开；staging 改到 `<库>\.migrating\<项目名>`，只删自己那份残留 | ✅ **通过** |
| 3 | 脚本① 默认动作改为 dry-run | `migrate-library.mjs:206` `const dryRun = !flag('--apply')`（`--dry-run` 仍接受、语义相同）；`:213` 首行「Dry run — nothing is copied (add --apply to do it):」 | ✅ **通过** |
| 4 | 对外只暴露一条命令 | 固定顺序 **① 迁项目 → ② 迁其余**；两脚本 `--target` 同义（HHAIStudio 的 home，库落在 `<home>\projects`）；命令块写进 `docs/PHASE2-MIGRATION-T1.md` §3 与 `部署说明.md` §0.2，口径与部署文档只引用这一条 | ✅ **通过**（未做 wrapper 脚本 —— 超出授权的可改文件范围，属实） |

**我实跑的复验（不采信自述）**

| 验证 | 方法 | 结果 |
|---|---|---|
| 单元测试 | `node --test scripts/migrate-library.test.mjs` | **10/10 全绿**（含新增 3 例：非 ASCII 项目名 / 同名非项目目录不被删 / 不带 `--apply` 不写盘） |
| 默认不写盘 | 默认运行两个脚本前后，对 `~\.hhai-studio` 做全量文件快照（path+size+mtime）比对 | **840 文件 → 840 文件，0 变化** ✅ |
| `projectsFolder` 分支 | 用 `USERPROFILE` 指向假 home 造出含该键的 `prefs.json`，在临时目录 `--target` 实跑 | 报告出现「上游的项目库位置 = …」提示；迁后 prefs **只剩 `proxies`**（该键已剔除）、sha 与源不同（确为改写） |
| 原样复制分支 | 同法造出不含该键的 `prefs.json` | **无该提示**；目标 prefs 与源**逐字节 sha 相同** ✅ |
| 冲突识别 | 默认预演实跑 | 3 个冲突（`未命名\.film\chat\sessions.json`、`.film\history\config`、`film.html`）全在新库内部，是运行中的 dev 应用改过的文件 → 脚本「有差异就不覆盖」✅，**非迁移残留** |
| 编码 | 五个被改动文件逐字节核对 | 全部 **UTF-8 无 BOM + LF** ✅ |

**结论：4 项发布前硬化全部完成，通过我的独立验收。** 两脚本**保留分工**不变（脚本① = 项目级、带改名策略与非 ASCII 逐文件复制；脚本② = 其余全量）—— 对外只暴露一条命令即可，不废掉任一脚本。

**一处需知情（非缺陷）**：`migrate()` 的**函数默认值**仍是 `dryRun = false`（`migrate-library.mjs:122`）→ 只有 **CLI 入口**默认预演；以编程方式直接调用 `migrate({from,to})` 仍会写盘。对外唯一入口是 CLI、测试均显式传参，故不阻断，但**新增调用方须显式传 `dryRun`**。

---

## 8. 未闭环事项与责任归属

| # | 事项 | 现状 | 责任人 |
|---|---|---|---|
| 1 | **迁移脚本对终端用户不可达** —— `scripts\` 不进安装包，真实用户拿不到迁移入口 | 本轮**最影响发布**的一条；**形态已定**（Chief 2026-11-16 裁断）：**随正式包附带脚本 + 一键运行入口 + 中文说明**，写进 `部署说明.md` 与 `RELEASE-NOTES-0.3.2.md`（后者尚不存在，需新建）；**不做应用内引导 UI**。执行步骤见 `docs/RELEASE-CHECKLIST.md` §6.3 | **桌面端开发 + 产品文档**（不再需要业务方拍板） |
| 2 | 4 项发布前硬化（§7.2） | ✅ **已完成并通过我的独立验收**（源码级核对 + 实跑复验，见 §7.2） | — |
| 3 | 磁盘权威口径与业务方「暂缓」决定的一致性 | ✅ **已关闭**：产品文档已出 `docs/brand-scope/BRANDING-SCOPE.md` **v6**，文首即记「先不做自建服务和账号，保留端口，以后再说」，且 §4.2 已按架构师实测把边界表重写为 C1–C10（3 处勘误 + 3 项补充 + 3 个硬约束 + 2 个例外 E1/E2）；`docs/BRANDING-SCOPE.md` 只是指向页 | —（已完成） |
| 4 | 团队记忆 `hhai.stage2.decoupling`（key `b166327f`）的「3 个 HTTP 契约」旧口径 | ✅ **已关闭**：该记忆已更新为 C1–C10 + 三处勘误 + H1–H3 + E1/E2，并写明"不要按旧口径实施" | —（已完成） |
| 5 | `communityChannels` 的上游 discussions 链接 | 仍在 T1 外链任务包中 | 建议随主线① 一并下线或登记为保留项 |
| 6 | `providers/openfilm.mjs:23` 的 `NAME='HHAIStudio'` 硬编码 | 内部标识符改名原排在解耦之后 | 随解耦重启时处理 |
| 7 | `providers.json` 默认不迁 → 老用户需重新签到 | 已记录，产品需在发版说明写明 | 产品 |
| 8 | **团队记忆 `hhai.stage2.path-isolation` 有两处描述与代码不符**（称 `projects.mjs:46` / `dev.mjs:26` 回落 `~/.openfilm`，实际均已是 `.hhai-studio`，见 §5.1） | 我只能写 `scope=self`，无法改团队记忆 | **Chief / 群管理员** |
| 9 | 阶段1 遗留：页面 `<title>` 仍为 OpenFilm / OpenFilm Studio | ✅ **已闭**：我已核验 `packages/openfilm/studio/ui/dist/index.html:6` 与 `apps/desktop/shell/dist/index.html:6` 的 title **均为 HHAIStudio**（dist 已重建）；源 `index.html` 里只剩 `localStorage` 键 `openfilm.theme`（口径③**有意保留**，非漏项） | —（已完成） |
| 12 | **D-04 设置界面可见 `openfilm.dev`**（QA 登记为 ADV-15 WARN） | 我已核验来源：`packages/openfilm/studio/ui/src/lib/providers.ts:115` 的 provider→域名映射（`openfilm: 'openfilm.dev'`）。**这是真实服务商地址，不是品牌字样** → 白标化门禁不拦（故只有 WARN，不 FAIL）。**架构意见：暂缓期间登记为已知 WARN，不要盲改** —— 真改域名会破坏真实地址语义；正解是「如何显示服务商地址」的措辞决策，随 §8 主体词参数化**随解耦一并搁置** | 产品定口径（暂缓期间不动） |
| 13 | **P3b 设置内上游外链 2 处** | 团队侧在途 | 前端 / 后端开发 |
| 14 | **P4 排版亚像素 4 项** | 团队侧在途（纯视觉） | 前端开发 |
| 10 | T2/T3 底座改造（CLI 入口统一 + dev/preview flavor 库统一） | **已闭**，我已源码级核验（§5.1）；`flavor.test.mjs` 4/4、`release-guard.test.mjs` 5/5 为对方自报，未复跑 | 无（复跑可后置） |
| 11 | **发布前检查清单** | ✅ 本轮已产出 `docs/RELEASE-CHECKLIST.md`（**不随解耦暂缓搁置**）；含 2 个**硬阻断**：旧 appId 清理（G-2）、迁移工具可达性（G-4） | 运维部署 + 业务方 |

---

## 9. 决策台账

| # | 决定 | 理由 |
|---|---|---|
| 1 | 解耦边界以源码实测为准（6 端点 + 1 授权页 + 3 变量） | 文档自述与代码不一致时以代码为准 |
| 2 | 对外人日口径维持 34–47（自底向上 48–71） | 差额在媒体任务系统与向量/社区素材库，不对外暴露 |
| 3 | 解耦先行、③ 内部标识符改名后行 | 文件重叠 + 服务主体名属解耦的一部分 |
| 4 | failover 放网关层，不放客户端 | 客户端轮询会把 A 的 key 发给 B |
| 5 | BYOK 只覆盖对话，不覆盖媒体 | 上游媒体链路无用户侧 key 语义 |
| 6 | 本地模型兜底不做 | 上游不可用时的可用性由网关层解决 |
| 7 | 过渡期主体词参数化；**本地音频落地后分两个主体** | 自有本地来源 / 第三方云来源，语义不可合并 |
| 8 | 安装器身份单一事实源 = flavor bundleId | 消除 appId 双写漂移 |
| 9 | 两迁移脚本保留分工；对外只暴露一条命令 | 能力互补、幂等键兼容；对外复杂度收敛 |
| 10 | 阶段1 走「安装器附带迁移工具 + 首启提示路径」，应用内首启引导留阶段2 | 阶段1 已冻结，改造面最小 |
| 11 | 团队记忆口径以业务方最新决定为准，磁盘口径 v5 尚未同步 | 决策已变但文件未变，属他人待办 |

---

## 10. 附录：复核命令与位置索引

```powershell
# 阶段1 验收（本机已通过）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>

# 迁移（已 apply，只做预演复核）
node .\apps\desktop\scripts\migrate-openfilm-data.mjs --dry-run --target <临时目录>
node .\scripts\migrate-library.mjs --dry-run --to <临时目录>
```

**关键位置索引**

| 主题 | 位置 |
|---|---|
| flavor HOME/LIBRARY、端口 | `apps/desktop/src/flavor.mjs` |
| 安装器 appId / 护栏 / 签名 / 外链断言 | `apps/desktop/scripts/release.mjs:194` / `:76-93` / `:260-262` / `:292-305` |
| 库位置优先级 | `packages/openfilm/studio/server/locations.mjs:51-52, 59-61, 68, 71, 74-77, 87` |
| 端口四处 | `packages/openfilm/studio/client.mjs:44`、`studio/server/main.mjs:57`、`studio/server/server.mjs:123`、`apps/desktop/src/main.mjs:725` |
| 硬编码模型 id | `apps/desktop/src/openfilm-models.mjs:2-10` |
| 余额错误语义表 | `packages/openfilm/studio/server/common.mjs:52-58`、`pi-config.mjs:260` |
| 迁移脚本① | `scripts/migrate-library.mjs:111`（dry-run 默认）、`:152`（破坏性删除）、`:183`（入口） |
| 迁移脚本② | `apps/desktop/scripts/migrate-openfilm-data.mjs:71`（APPLY）、`:138`（prefs 原样复制）、`:162`（`--library-cache`） |
