# 生成实测指标 · 验收报告（2026-12-03）

> **验收人**：软开研发组 · 测试工程师（bot `bot_08bea6e039f4`）
> **验收对象**：生成量化指标线（第一批「生成量化指标线」第 4 项派单）
> **契约基准**：`docs/plans/GEN-METRICS-CONTRACT-2026-12-03.md`（下称「契约」）
> **范围**：`GET /api/local-image/metrics` 的字段判定、设置页 `GenMetricsSection` 的显示口径、以及「同图同 seed 可复现」
> **脚本与原始数据**：`.doc-backup\2026-12-03-gen-metrics\`（四组脚本 + 结果 + 原始 metrics + 日志 + 源码指纹）
> **本报告只做验收与登记，不改产品源码**；§4.1 列出的产品源码改动是**开发侧在验收窗口内**所做，我逐条核对并复测

---

## 0. 结论先行

**四组共 63 条断言：62 通过，1 条条件性失败（A2-09），0 条阻塞失败。**

| 组 | 用例 | 通过 / 失败 / 阻塞 / 待裁 | 判定 | 用时 |
|---|---|---|---|---|
| AC-1 | 命中缓存不是一次生成 | 17 / 0 / 0 / 0 | **PASS** | 82.1 s |
| AC-2 | 冷启动拆两段 + 「量不到」三态 | 17 / 1 / 0 / 1 | **PASS_WITH_REVIEW** | 120.0 s |
| AC-3 | 出图与视频分行 | 14 / 0 / 0 / 0 | **PASS** | 612.7 s |
| AC-4 | 同图同 seed 可复现 | 14 / 0 / 0 / 0 | **PASS** | 315.5 s |

> 本表是**最后一轮全量重跑**（13:21–13:44 本地时间，四组连跑、产品源码指纹全程不变）的结果，覆盖此前 11:15–11:42 的分批跑结果。

### 0.1 派单四个问题的直接回答

| 派单问题 | 回答 | 关键实测 |
|---|---|---|
| ① 缓存命中必须标出来 | ✅ **能** | 复跑那条 `cacheHit:true` / `samplingMs:null` / `totalMs:74 ms`；界面写「命中缓存，未重新生成」；总计、秒/步、每百万像素三列一律 `—`；不进冷/热速览 |
| ② `modelCold` 能标出搬权重那次 | ✅ **能** | `/free` 卸权重后重生成：`modelCold:true` + `modelLoadMs:10,485`（数字，非 null）+ `modelLoadLine` 非空 |
| ③ `modelLoadMs` 与实测 ~94.9 秒量级相符 | ✅ **相符，但要说清是哪个数** | 12-02 的 **94,894 ms 是冷跑 `waitMs`**（排队+搬权重）；本轮同一场景复现 **`waitMs=98,674 ms`**（≈98.7 s，同量级）；其中真正「搬权重」那段 **`modelLoadMs=61,141 ms`**（出图 12.7 GB）/ `51,130 ms`（视频 38.8 GB）—— 详见 §4.3 |
| ④ 带 seed + prompt 能复现同一次生成 | ✅ **能，且跨进程能** | 同参数连跑两次、再停 ComfyUI 重启后重算一次，**三张图 sha256 完全相同**（`704b9dd5…`）；只换 seed 则得到不同的图 |

### 0.2 修复前 → 修复后（同一台机器：RTX 2060 12 GB，ComfyUI 0.46.0）

| 组 | 修复前（首轮实测） | 本轮（13:21–13:44 全量） |
|---|---|---|
| AC-1 | FAIL 15/17（A1-13 验收器假红；A1-16 顶层 warm 指向缓存命中） | **PASS 17/17** |
| AC-2 | FAIL 15/18（A2-10 三态误判；A2-17 验收器假红；A2-09 条件性） | **PASS_WITH_REVIEW 17/1/0/1**（仅 A2-09） |
| AC-3 | PASS 14/14 | **PASS 14/14** |
| AC-4 | FAIL 13/14（A4-12 seed 缺失显示「随机」） | **PASS 14/14** |

### 0.3 唯一未过的 A2-09 是数据条件，不是代码缺陷

- 判据：`modelLoadMs` 占 `totalMs` 的 40% 以上（「搬权重是大头」）。
- 本轮实测：**10,485 / 45,381 ≈ 23%**（前一轮全量首跑为 8,295 / 42,141 ≈ 20%）。
- 原因：本轮场景是先 `/free` 卸显存再重搬 —— **权重仍驻宿主机内存与系统页缓存**，重搬只花 ~10 s；而 40% 阈值来自 2026-12-02 的**磁盘冷启动**场景（94,894 / 165,378 ≈ 57%，当时权重要从磁盘读）。阈值未改，按 `defectOnFail: 'conditional'` 如实记待裁（见 §5 的 D-01）。

---

## 1. 怎么跑

```powershell
# 0）先跑判据自检（应 8/8、exit 0）
cd D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics
node selftest-judges.mjs

# 1）四组依次跑（约 15~20 分钟，含一次视频生成）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\run-all-ac.ps1

# 2）单跑一组
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac1-cache-hit.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac2-model-cold.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac3-kind-split.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac4-reproduce.mjs
```

- 每组用**独立的** `OPENFILM_HOME` 副本（`.doc-backup\2026-12-03-gen-metrics\home\`），**不碰**真实的 `~/.hhai-studio`（只读复制 `prefs.json` 与模型路径 yaml）。
- 隔离 home **必须带** `moss-extra-model-paths.yaml`：权重不在 ComfyUI 自己的 `models\` 目录里（那里是空的），全靠这份 yaml 指到外置盘（出图 `F:\HHMXK\HHMX\image`、视频 H3 `F:\HHMXK\video\minimax-h3`）。
- 起停 ComfyUI 只作用于 Studio 自己起的那个进程；跑前有 GPU 预检，显存被占则拒绝开跑。
- 退出码：`PASS` = 0，`PASS_WITH_REVIEW` / `FAIL` = 2。

---

## 2. 被测源码指纹（`logs/anchors.json`）

跑前记录、跑后复核；**六个文件全程未变** —— 本报告结论对下列字节成立：

| 文件 | 字节 | sha256（前 16） |
|---|---|---|
| `studio/ui/src/components/settings/GenMetricsSection.tsx` | 9,583 | `BC6F3463DA218892` |
| `studio/ui/src/lib/gen-metrics.ts` | 5,011 | `9B1F6E1E2CA41417` |
| `studio/ui/src/api.ts` | 56,996 | `AB714C4A905CCC58` |
| `studio/server/moss.mjs` | 85,306 | `EE63FF0E3A562C8B` |
| `studio/server/get.mjs` | 53,703 | `E4EA4178EA20561C` |
| `studio/server/providers/local.mjs` | 36,445 | `CE1689FC3DB5120A` |

> 并发会话在验收期间多次改动产品源码，所以**结论必须锚到具体版本**。指纹若与当前不一致，**本报告结论需重跑确认**（命令见 §1）。

---

## 3. 四组各验什么

### AC-1 命中缓存不是一次生成（17 条，全过）

- 场景：同 prompt、同 seed 连跑两次；第二次 ComfyUI 命中缓存。
- 后端读数：第二次 `cacheHit===true`、`samplingMs===null`、`state==='done'`、`totalMs=74 ms`、seed/prompt/kind 原样保留；第一次 `cacheHit===false` 且 `samplingMs=29,403`（数字）；两次返回的图字节与像素一致（A1-17）。
- 界面口径（源码静态断言）：命中缓存那一行「总计 / 秒每步 / 百万像素每秒」三列**短路显示 —**，提示列写「命中缓存，未重新生成」；速览只给这一条时冷/热/每步全为空（A1-09）；只给命中缓存那条时「每步秒数」是 `null`，不拿 `totalMs` 凑（A1-11）。
- A1-16：顶层 `warm` 快捷键**不得**指向命中缓存那条 —— 本轮通过（后端取法已加 `!one.cacheHit`）。

### AC-2 冷启动拆两段 + 「量不到」三态（17/1/0/1）

- 场景（三次跑，用**不同 seed**，避免 ComfyUI 的 `execution_cached` 把「热跑」变成「缓存命中」）：
  1. **跑 1**：ComfyUI 刚起 → 把权重装进显存（冷）
  2. **跑 2**：权重还在显存里 → 这一条才是真正的**热跑**
  3. `/free` 卸掉显存里的权重（走产品自己的 `releaseIdleVram()` 通道）
  4. **跑 3**：必须**重新搬权重**
- 后端读数：

  | 跑 | 场景 | `modelCold` | `processCold` | `waitMs` | `modelLoadMs` | `samplingMs` | `totalMs` |
  |---|---|---|---|---|---|---|---|
  | `ac2-img-first` | 冷（刚起） | **true** | false | 13,491 | **7,872** | 27,839 | 42,343 |
  | `ac2-img-warm` | **热** | **false** | false | 2 | **`null`** | 24,222 | 25,110 |
  | `ac2-img-cold` | 冷（`/free` 之后） | **true** | false | 16,069 | **10,485** | 27,726 | 45,381 |

  `modelLoadLine` 原文（跑 3，非空）：
  ```
  [INFO] Model MOSSImageTEModel_ prepared for dynamic VRAM loading. 7002MB Staged. 0 patches attached. Force pre-loaded 222 weights: 822 KB.
  ```
- 界面三态：冷跑显示后端真数字 `10,485` ms（A2-11）；热跑「搬权重」列显示 —（量不到就量不到，不顶替成进程启动，A2-12）；`modelCold===false && modelLoadMs===null` 的存在**不得**被算成热跑（A2-10：`{cold:null, warm:null}`）。
- 共同口径：`modelLoadMs ≤ waitMs`（子段，契约 §7.3 第 3 条）—— 实测 `10,485 ≤ 16,069`。
- A2-09（条件性，见 §0.3）：23% < 40%。
- A2-17：探测「这版后端给全了吗」用 `runs[0]` **逐字段**判（kind / seed / modelLoadMs），不再用 `runs.every`。
- 界面解释文案（zh-CN，A2-14）：「搬权重」＝正在把模型搬进显存（实测这台机器上这类切换约需 2 分钟）—— 这一段不计入采样速度，却常常是总耗时的大头。

### AC-3 出图与视频分行（14 条，全过）

- 场景：各生成一条出图与一条视频，两条记录落在同一个 `runs[]` 里。

  | 跑 | `kind` | `tier` | `seed` | `cacheHit` | `waitMs` | `modelLoadMs` | `samplingMs` | `decodeMs` | `totalMs` |
  |---|---|---|---|---|---|---|---|---|---|
  | `ac3-img-1` | **`image`** | `''` | 3333 | false | 16,231 | 10,465 | 30,016 | 1,197 | 47,507 |
  | `ac3-video-1` | **`video`** | `''` | 4321 | false | 193,522 | 51,130 | 291,545 | 70,597 | 555,744 |

- 后端：`kind` 分别是 `image` / `video`（**不是**靠 size/steps 猜）；视频的 tier / seed / prompt / samplingMs / cacheHit 均如期。
- 界面：按 `kindOf` 分成两组，两组**各自**调用 `overview()` 并各有一张表；速览不是同一份数（视频总耗时远大于出图）。
- 视频行不给「秒/步」与「百万像素/秒」：视频一次采样是整段片子，按步数摊是另一个量纲（服务端尚无帧数）。
- 补充事实（ComfyUI 侧日志 `home\logs\moss.log`）：引擎切换有专门动作 `engine switch image -> video: unloading the image models first`；视频模型来源确认为 `F:\HHMXK\video\minimax-h3`（**此前担心的「隔离 home 的 yaml 指向出图权重 → 视频跑不起来」不成立**）；主模型搬运原文 `loaded completely; 9691.96 MB usable, 8784.35 MB loaded, full load: True`。

### AC-4 同图同 seed 可复现（14 条，全过）

- 场景：跑 1（同参数）→ 跑 2（同参数）→ 跑 3（**只换 seed**）→ 跑 4（**停掉 ComfyUI 再起**，同参数重算，让缓存失效）。

  | 跑 | 参数 | 耗时 | 返回字节 | **sha256** |
  |---|---|---|---|---|
  | 跑 1 | seed=20260103 | 175,440 ms | 378,147 | `704b9dd5836760bca6befa3f424caa3b94266fe3fc8eb0e5cc4bb1f3193f2703` |
  | 跑 2 | seed=20260103 | 1,095 ms | 378,147 | **`704b9dd5…`（与跑 1 完全相同）** |
  | 跑 3 | seed=**20260104** | 27,214 ms | 431,694 | `42de9e27b92a778627cd68a19474b6a0dba644a288204597a353f4e532fd3f33`（**不同**） |
  | 跑 4 | seed=20260103，**ComfyUI 已重启** | 44,335 ms | 378,147 | **`704b9dd5…`（与跑 1 完全相同）** |

- 读数：同 seed 同参数 → 同一张图（**同进程与跨进程都是 sameBytes + samePixels**）；只换 seed → 图不同（seed 真生效）；复跑那次 `cacheHit===true`（不再花一次采样，`samplingMs=null`）。
- 界面：种子列显示记录里的 20260103；**seed 缺失时显示 —，不得显示「随机」**（A4-12）；doneOf / 缓存判定不因缺 seed 变错。

---

## 4. 验收方法与本轮改动

### 4.1 产品源码改动（**开发侧在验收窗口内所做**，我已逐条核对并复测）

| # | 文件:位置 | 改动 | 对应断言 |
|---|---|---|---|
| 1 | `GenMetricsSection.tsx:43–50` | 「这版后端给全了吗」从 `runs.every(... === undefined)` 改为**只看 `runs[0]`、逐字段判 `undefined`**；`null` / `''` 都算已给（契约 §6.3：`runs` 不持久化、最多 50 条，`every` 会被旧记录拖成「这版没有新字段」） | A2-17 |
| 2 | `GenMetricsSection.tsx:76`（冷/热列） | 冷/热列改为三态：`coldOf()===null` 显示 —，不再把「量不到」显示成热跑 | A2-10 |
| 3 | `GenMetricsSection.tsx:96` | seed 缺失 / 为 null 显示 `—`，删掉「随机」 | A4-12 |
| 4 | `gen-metrics.ts:31–40` | `coldOf()` 改三态：`true`=搬了权重；`false`=量到了、没搬（`modelLoadMs` 是数字）；`null`=`modelCold===false` 且 `modelLoadMs===null`（量不到，契约 §3.2 坑一）。旧版服务端（无 `modelCold`）仍退回 `processCold` / `cold` | A2-10 |
| 5 | `gen-metrics.ts` `overviewOf` | 冷/热只认 `coldOf()===true / ===false`，`null` 两条都不算 —— 宁可不显示，不把「量不到」说成热跑（契约 §7.2 第 4 条） | A2-10 |
| 6 | `moss.mjs:802–803` | 顶层 `cold` / `warm` 快捷键都排除 `cacheHit`（命中缓存的那次不是一次生成） | A1-16 |
| 7 | `gen-metrics.test.ts` | 新增单测「modelCold false with nothing measured is a third state, not a warm run」；warm 夹具补 `modelLoadMs: 0`，区分「量到了没搬」与「量不到」 | 单测 |
| 8 | `i18n/{zh-CN,en,es,ja,ko}.ts` | 移除已无引用的 `settings.performance.metrics.random` 键（SFX 库的 `random` 键不动）。**我已复核：五个语种均已无该键** | A4-12 |

### 4.2 验收器自身（`.doc-backup\2026-12-03-gen-metrics\`）

| # | 位置 | 根因与修复 |
|---|---|---|
| 9 | `ac1-cache-hit.mjs` A1-13 | `countTernariesWith()` 返回**数字**，原代码又取 `.length` → `undefined` → 假红。去掉 `.length`，直接判 `>= 1` |
| 10 | `ac2-model-cold.mjs` A2-13/15/16 | 原先没有 `pass` 字段，`expected` / `actual` 是两个中文标签字符串、其中一个是布尔，`JSON.stringify` 比不相等 → **假红**。改为显式给 `pass:` |
| 11 | `ac2-model-cold.mjs` 场景 | 原场景把「ComfyUI 刚起后的第一次出图」当成热跑（其实它 `modelCold===true`），A2-06/A2-12 取错了记录。改为**三次跑（冷/热/`/free` 后重搬）**，三次用不同 seed 避开 `execution_cached` |
| 12 | `ac2-model-cold.mjs` 末尾 | `saveRaw(..., { release, ... })` 变量名写错（实际是 `released`），异常发生在 `c.save()` 之前 → **该轮结果没落盘**（执行器记为 `NO_RESULT`）。已修 |
| 13 | `lib\harness.mjs` | 静态判据从**字面正则**改为**行级语义解析**（`shortCircuits` / `isShortValue` / `countShortCircuitsWith` / `countTernariesWith`）—— 字面匹配会把正确实现判成 FAIL（已连续误报两轮） |
| 14 | `selftest-judges.mjs`（新增） | **每条静态判据都要有负向验证**：正例用产品源码，反例是注入了 bug 的源码副本，断言「注入确实发生、判据确实落空」。本轮 **8/8 通过** |
| 15 | `lib\harness.mjs` `prepHome()` | 原先只复制 `prefs.json`，**漏了模型路径 yaml** → 隔离环境找不到权重。已补：yaml 优先取 12-02 跑出图那份，否则退回真实 home 版，并返回 `yamlUsed` / `modelBasePath` |

**判据自检输出**（`logs\selftest-rerun.log`）：

```
PASS  正例：产品源码里「总计列」有 hit 短路  期望=true 实际=true
PASS  正例：产品源码里「秒/步」有 hit 短路  期望=true 实际=true
PASS  正例：产品源码里「每百万像素」有 hit 短路  期望=true 实际=true
PASS  正例：产品源码里有 cacheHit 文案三元  期望=true 实际=true
PASS  反例1：去掉总计列的 hit 短路 → 判据必须落空  期望=0 实际=0
PASS  反例2：去掉 cacheHit 文案三元 → 判据必须落空  期望=0 实际=0
PASS  反例3：去掉秒/步的 hit 短路 → 判据必须落空  期望=0 实际=0
PASS  附带：shortCircuits 能数出产品源码里所有含 hit 的三元（≥3）  期望=true 实际=true

判据自检：8 通过 / 0 失败
结论：判据既不误报（正例全中），也抓得住真缺陷（反例全落空）。
```

> **方法论（已固化为本组惯例）**：静态源码判据必须语义级，**且判据本身要被验证** —— 否则只是把「误报」换成「漏报」。

### 4.3 关于「~94.9 秒」这个数的准确口径（避免误读）

派单里「`modelLoadMs` 与实测 ~94.9 秒量级相符」需要拆成两个数才不会误判：

| 口径 | 12-02 实测 | 本轮复现 | 说明 |
|---|---|---|---|
| **冷跑 `waitMs`**（排队 + 搬权重） | **94,894 ms** | **98,674 ms**（AC-4 跑 1） | ✅ **同一量级（≈95 s）**，已复现 |
| **其中「搬权重」那一段 `modelLoadMs`** | — | **61,141 ms**（出图，12.7 GB） | 是 `waitMs` 的**子段**（契约坑二） |
| 视频模型的 `modelLoadMs` | — | **51,130 ms**（本轮 AC-3）/ 98,656 ms（首轮 AC-3） | 模型 38.8 GB |
| `/free` 后重搬（页缓存仍热） | — | 6,195 ~ 10,485 ms | **不是**冷启动量级 |

**结论**：✅ **相符**。12-02 的 94.9 s 是**冷跑 `waitMs`**；本轮同一场景复现为 98.7 s。`modelLoadMs`（真正搬权重那一段）落在 51 ~ 61 s，且**始终 ≤ `waitMs`**（契约 §7.3 第 3 条实测成立）。绝对值随**模型大小**与**磁盘/页缓存冷热**浮动，故给区间而非定值。

---

## 5. 缺陷登记与待裁定项

### 5.1 已在验收窗口内修复的缺陷（登记留档，防回退）

| ID | 缺陷 | 违反条款 | 严重级别 | 影响范围 | 状态 |
|---|---|---|---|---|---|
| **D-QA-01** | 前端 `coldOf()` 只按 `modelCold` 二分，把「量不到」（`modelCold===false && modelLoadMs===null`）的记录算成**热跑** | 契约 §3.2 坑一、§7.2 第 4 条 | **中** | 「设置 → 性能 → 生成实测」的冷/热速览；在 ComfyUI 由用户自启的机器上会显示错误的「热跑 XX ms」结论 | ✅ 已修（§4.1 第 2/4/5 项），本轮 A2-10 通过 |
| **D-QA-02** | 界面「这版后端给全了吗」仍用 `runs.every(...)` 探测，会被旧记录拖成「这版没有新字段」 | 契约 §6.3、§5.2 第 6 行 | **低** | 同上界面的提示行；`runs` 不持久化、最多 50 条，重启后第一次跑就误报 | ✅ 已修（§4.1 第 1 项），本轮 A2-17 通过 |
| **D-QA-03** | 种子缺失时界面显示「随机」而不是 `—` | 契约 §6.2（`seed` 缺失或 `null` → 显示 `—`，**不得**显示「随机」） | **低** | 表格「种子」列；旧版服务端没有 seed 时会误导用户以为用了随机种子 | ✅ 已修（§4.1 第 3/8 项），本轮 A4-12 通过 |

### 5.2 待裁定项（本轮唯一未通过项）

| ID | 项 | 内容 |
|---|---|---|
| **D-01** | A2-09：`modelLoadMs` 占 `totalMs` 的 40% 以上 | **实测 23%**。**不是缺陷**，是量级判据与场景不匹配：`/free` 只把权重卸出显存，权重仍在宿主机内存与系统页缓存里，重搬只要 ~10 s，而 `totalMs` 里还有 ~27 s 采样 + 1.5 s 解码，占比自然被稀释。真正「搬权重是大头」的场景是**进程冷启动**（见 §4.3）。**建议**把判据改成按场景区分：`/free` 后重搬看绝对值区间、进程冷启动看占比。**请 @架构师 确认口径后我再改判据** |

### 5.3 契约缺口（非缺陷，需补明文）

| ID | 事项 | 说明 | 归属 |
|---|---|---|---|
| **D-QA-04** | 顶层 `warm` 快捷键曾指向「命中缓存」的那条记录 | 首轮实测发现：服务端 `moss.mjs` 的 `warm` 取法按 `modelCold!==true` 挑，会挑中 `cacheHit:true` 的记录（30/74 ms 那种）。契约 §2.1 只写了「前端不得单独依赖 `cold/warm`」，**这是契约本身的缺口，不是实现缺陷**。开发侧已在 `moss.mjs:802-803` 的 `cold`/`warm` 取法里加 `!one.cacheHit`，本轮 A1-16 通过 —— 若该改动被回退，**请补一句契约明文** | @架构师 / @产品文档 |

---

## 6. 单测与类型检查（本轮验收后我复跑）

| 检查 | 命令 | 结果 |
|---|---|---|
| 生成指标纯函数单测 | `node --test studio/ui/src/lib/gen-metrics.test.ts` | **10 pass / 0 fail** |
| 服务端 metrics 单测 | `node --test studio/server/moss.test.mjs` | **18 pass / 0 fail** |
| 服务端类型检查 | `node_modules/.bin/tsc -p studio/server` | **exit 0** |
| 界面类型检查 | `node_modules/.bin/tsc -p studio/ui` | **exit 0** |
| 验收判据自检 | `node selftest-judges.mjs` | **8 pass / 0 fail** |

---

## 7. 未达标、已知边界与覆盖边界

- **A2-09（条件性失败）**：见 §0.3 / §5.2。数据条件所致，不是代码缺陷；阈值未动，留待裁决「40% 是否仍适用于 `/free` 重搬场景」。
- **B1（契约 §8，未决产品口径）**：真热跑也没有 `modelLoadLine`，因此 `modelLoadMs===null`，与「量不到」同形。前端按契约 §7.2 第 4 条保守显示 —，不标「热跑」；代价是**热跑的搬权重耗时一律显示 —**。要分开这两种情况，需后端补一个「本次无需搬权重」的显式信号。
- **旧版服务端兼容**：无 `modelCold` 时退回 `processCold` → `cold`，此时分不出第三态；探测只判 `runs[0]` 的字段存在性。
- **视频指标**：视频行不显示「秒/步」「百万像素/秒」（量纲不同）；要补需服务端给帧数。
- **UI 断言是源码静态断言**，不是浏览器渲染截图：「显示成 —」判的是源码条件分支与文案键存在性；未做像素级 / 可访问性走查。
- **数据规模**：`runs` 不持久化、最多 50 条；速览取「最近一次冷 / 最近一次热 / 最近一条有采样的出图」，跨重启归零。
- **单机单卡**：所有量级读数来自 RTX 2060 12 GB + ComfyUI 0.46.0；换机器数值会变，判据（三态、子段、缓存排除）不随机器变。
- **未触发正式构建**：本轮没跑 `apps\desktop` 打包、没碰安装包、没安装任何东西；**未写真 home**。

---

## 8. 跑不通的部分（错误原文，一字不改）

最终一轮四组用例 `errors[]` 均为空（没有跑不通的步骤）。以下是**验收过程中真实出现过的错误原文**，一字不改留档：

### 8.1 首轮 AC-2 脚本崩溃（验收器自身 bug，已修）

```
node.exe : file:///D:/HHAiStudio/.doc-backup/2026-12-03-gen-metrics/ac2-model-cold.mjs:194
At D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\run-all-ac.ps1:41 char:3
+   & node (Join-Path $Root ($c + '.mjs')) 2>&1 | Tee-Object -FilePath  ...
+   ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    + CategoryInfo          : NotSpecified: (file:///D:/HHAi...el-cold.mjs:194:String) [], RemoteException
    + FullyQualifiedErrorId : NativeCommandError

  saveRaw(CASE, metrics, { release, warmParams: WARM, coldParams: COLD });
                           ^
ReferenceError: release is not defined
    at run (file:///D:/HHAiStudio/.doc-backup/2026-12-03-gen-metrics/ac2-model-cold.mjs:194:28)
    at process.processTicksAndRejections (node:internal/process/task_queues:126:19)
    at async file:///D:/HHAiStudio/.doc-backup/2026-12-03-gen-metrics/ac2-model-cold.mjs:200:13

Node.js v25.8.0
```

- **原因**：变量名写成 `release`，实际定义的是 `released`；异常发生在 `c.save()` **之前**，该轮结果没落盘（执行器记为 `NO_RESULT`）。
- **已修**：§4.2 第 12 项。第二轮 AC-2 正常落盘。

### 8.2 首轮执行器启动失败（输出目录不存在）

```
Out-File : 未能找到路径“D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\logs\runner.out”的一部分。
所在位置 行:1 字符: 130
+ ... .ps1 2>&1 | Out-File -FilePath 'D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\logs\runner.out' -Encoding UTF8
                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    + CategoryInfo          : OpenError: (:) [OpenError], DirectoryNotFoundException
    + FullyQualifiedErrorId : OpenError
```

- **原因**：`Out-File` 先于脚本建目录就打开了输出文件。
- **已修**：先 `New-Item -ItemType Directory -Force` 建 `logs\`、`results\` 再重定向。

### 8.3 首轮 AC-1 / AC-2 的判据误报（验收器缺陷，不是产品缺陷）

首轮 AC-1 判成 FAIL（17 项中 2 项败）、AC-2 判成 FAIL（18 项中 3 项败），其中 3 项是**误报**：判据绑死了源码字面形状或类型，而产品实现是正确的。

- **根因**：① 静态判据没有语义化；② `Checks.add()` 的自动判定是 `JSON.stringify(expected) === JSON.stringify(actual)`，类型不一致就误判。
- **已修**：§4.2 第 9/10/13/14 项。**教训**：静态源码判据必须语义级，且判据本身要被验证（§4.2 第 14 项）。

---

## 9. 证据索引

| 内容 | 路径 |
|---|---|
| 四组结果（断言级，含 expected/actual/note） | `.doc-backup\2026-12-03-gen-metrics\results\ac{1..4}-*.json` |
| 四组原始 metrics 响应 | `.doc-backup\2026-12-03-gen-metrics\raw\*-metrics.json` |
| 运行日志（含 ComfyUI 起停、每跑耗时） | `.doc-backup\2026-12-03-gen-metrics\logs\*.log` |
| ComfyUI 实时日志（模型搬运原文、引擎切换） | `.doc-backup\2026-12-03-gen-metrics\home\logs\moss.log` |
| 源码指纹 | `.doc-backup\2026-12-03-gen-metrics\logs\anchors.json` |
| 总表（runner 产出） | `.doc-backup\2026-12-03-gen-metrics\logs\summary.json` |
| 判据自检日志 | `.doc-backup\2026-12-03-gen-metrics\logs\selftest-rerun.log` |
| 判据反例副本（注入 bug 的源码） | `.doc-backup\2026-12-03-gen-metrics\selftest\bad-*.tsx` |
| 用例脚本 | `.doc-backup\2026-12-03-gen-metrics\ac{1..4}-*.mjs` + `lib\harness.mjs` + `run-all-ac.ps1` |

---

## 10. 交账与接力

**本轮产出**：四组验收用例 + 判据自检 + 验收报告，全部落在 `.doc-backup\2026-12-03-gen-metrics\`（独占目录）与本文件（独占文档）；**产品源码一行未改**（§4.1 的改动均为开发侧所做，我逐条核对并复测）。

| 对象 | 事项 |
|---|---|
| **@架构师** | 请裁定 **D-01**（A2-09 占比判据按场景区分），并确认 §4.3 的「~94.9 秒 = 冷跑 `waitMs`」口径；另请为 **D-QA-04** 补一句契约明文（顶层 `cold`/`warm` 排除 `cacheHit`） |
| **@产品文档** | 同上（契约 §2.1 / §6.3 的口径补全） |
| **@前端开发** | 本轮**未发现遗留前端缺陷**，D-QA-01/02/03 均已复测通过；请勿回退 `gen-metrics.ts` 的三态 `coldOf()` 与 `GenMetricsSection.tsx` 的 `runs[0]` 逐字段探测 |
| **@后端开发** | 本轮后端**全项通过**；`moss.mjs:802-803` 的 `!one.cacheHit` 过滤请勿回退 |
| **@Chief** | 团队记忆 `hhai.opt.review` 等本轮结论（4 组验收通过、3 条已修复缺陷、1 条待裁定、「判据语义级 + 反例自检」这套做法）**我无写入权限**（仅主 Bot / 群管理员可写），请代记 |

**其余登记在案的他人文件问题**（我登记、未修，不在本批范围）：`provider-marks.test.ts`（mozartai 无标记）、`whats-new.test.ts`（1.0.10 说明缺失）、`ContextMenu.test.ts`（并发超时，单跑 9/9 过）、`providers\local.test.mjs`（`VIDEO_STEPS` speed=4 vs 8 自相矛盾）、`openrouter.test.mjs:188` 文案断言、`npm run typecheck` 23 处红。
