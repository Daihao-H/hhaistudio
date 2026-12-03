# 生成实测指标 · 验收用例（2026-12-03）

> 范围：`docs/plans/GEN-METRICS-CONTRACT-2026-12-03.md`（下称「契约」）—— `GET /api/local-image/metrics` 的字段判定、设置页 `GenMetricsSection` 的显示口径、以及「同图同 seed 可复现」。
> 脚本与原始数据：`.doc-backup\2026-12-03-gen-metrics\`（四组脚本 + 结果 + 原始 metrics + 日志 + 源码指纹）。
> 本轮（11:15–11:42）在被测源码指纹不变的前提下跑完四组；AC-2 在修正**验收器自身 bug** 后单组重跑（产品源码未动，指纹见 §2）。

---

## 0. 结论先行

**四组共 63 条断言：62 通过，1 条条件性失败（A2-09），0 条阻塞失败；另有 1 项已知边界（B1，不在断言内）。**

| 组 | 用例 | 通过 / 失败 / 阻塞 / 待裁 | 判定 | 用时 |
|---|---|---|---|---|
| AC-1 | 命中缓存不是一次生成 | 17 / 0 / 0 / 0 | PASS | 71.6 s |
| AC-2 | 冷启动拆两段 + 「量不到」三态 | 17 / 1 / 0 / 1 | PASS_WITH_REVIEW | 110.0 s（单组重跑） |
| AC-3 | 出图与视频分行 | 14 / 0 / 0 / 0 | PASS | 802.9 s |
| AC-4 | 同图同 seed 可复现 | 14 / 0 / 0 / 0 | PASS | 283.1 s |

**修复前 → 修复后（同一台机器：RTX 2060 12 GB，ComfyUI 0.46.0）：**

| 组 | 修复前（08:38–08:40） | 本轮（11:15–11:42） |
|---|---|---|
| AC-1 | FAIL 15/17（A1-13 验收器假红；A1-16 顶层 warm 指向缓存命中） | PASS 17/17 |
| AC-2 | FAIL 15/18（A2-10 三态误判；A2-17 验收器假红；A2-09 条件性） | PASS_WITH_REVIEW 17/1/0/1（仅 A2-09） |
| AC-3 | PASS 14/14 | PASS 14/14 |
| AC-4 | FAIL 13/14（A4-12 seed 缺失显示「随机」） | PASS 14/14 |

**唯一未过的 A2-09 是数据条件，不是代码缺陷：**

- 判据：`modelLoadMs` 占 `totalMs` 的 40% 以上（「搬权重是大头」）。
- 本轮实测：**7,965 / 40,126 ≈ 20%**（11:21 全量首跑为 8,295 / 42,141 ≈ 20%）。
- 原因：本轮场景是先 `/free` 卸显存再重搬 —— 权重仍驻内存（ComfyUI smart memory），重搬只花 8.0 s；40% 阈值来自 2026-12-02 的磁盘冷启动场景（94,894 / 165,378 ≈ 57%，当时权重需从磁盘读）。阈值未改，按 `defectOnFail: 'conditional'` 如实记待裁。

---

## 1. 怎么跑

```powershell
# 四组依次跑（约 20 分钟；需要 ComfyUI + 空闲的 N 卡）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\run-all-ac.ps1

# 单跑一组
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac1-cache-hit.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac2-model-cold.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac3-kind-split.mjs
node D:\HHAiStudio\.doc-backup\2026-12-03-gen-metrics\ac4-reproduce.mjs
```

- 每组用**独立的** `OPENFILM_HOME` 副本（`.doc-backup\2026-12-03-gen-metrics\home\`），不碰真实的 `~/.hhai-studio`。
- 起停 ComfyUI 只作用于 Studio 自己起的那个进程；跑前有 GPU 预检，显存被占则拒绝开跑。
- 退出码：`PASS` = 0，`PASS_WITH_REVIEW` / `FAIL` = 2。

---

## 2. 被测源码指纹（`logs/anchors.json`）

跑前记录、跑后复核；**六个文件全部 SAME** —— 本结论对下列字节成立：

| 文件 | 字节 | sha256（前 16） |
|---|---|---|
| `studio/ui/src/components/settings/GenMetricsSection.tsx` | 9,583 | `BC6F3463DA218892` |
| `studio/ui/src/lib/gen-metrics.ts` | 5,011 | `9B1F6E1E2CA41417` |
| `studio/ui/src/api.ts` | 56,996 | `AB714C4A905CCC58` |
| `studio/server/moss.mjs` | 85,306 | `EE63FF0E3A562C8B` |
| `studio/server/get.mjs` | 53,703 | `E4EA4178EA20561C` |
| `studio/server/providers/local.mjs` | 36,445 | `CE1689FC3DB5120A` |

---

## 3. 四组各验什么

### AC-1 命中缓存不是一次生成（17 条，全过）

- 场景：同 prompt、同 seed 连跑两次；第二次 ComfyUI 命中缓存。
- 后端读数：`cacheHit===true`、`samplingMs===null`、`state==='done'`、`totalMs=63 ms`、seed/prompt/kind 原样保留；两次返回的图字节与像素一致（A1-17）。
- 界面口径（源码静态断言）：命中缓存那一行「总计 / 秒每步 / 百万像素每秒」三列**短路显示 —**，提示列写「命中缓存，未重新生成」；速览只给这一条时冷/热/每步全为空（A1-09）。
- A1-16（本轮修掉）：顶层 `warm` 快捷键**不得**指向命中缓存那条 —— 本场景下返回 `null`。

### AC-2 冷启动拆两段 + 「量不到」三态（17/1/0/1）

- 场景：起 ComfyUI 生成一次（冷）→ `/free` 卸显存 → 再生成一次（热/重搬）。
- 后端读数：冷跑 `modelCold===true`、`modelLoadMs=7,965`（数字）、`modelLoadLine` 是 ComfyUI 原文、`modelLoadMs ≤ waitMs`（子段）、`processCold===false`（进程没重启，只卸了权重）；热跑 `modelCold===false` 且 `modelLoadMs===null`（没搬权重）。
- 界面三态：冷跑显示后端真数字 7,965 ms；热跑「搬权重」列显示 —（量不到就量不到，不顶替成进程启动）； `modelCold===false && modelLoadMs===null` 的存在**不得**被算成热跑（A2-10：`{cold:null, warm:null}`）。
- A2-09（条件性，见 §0）：20% < 40%。
- A2-17：探测「这版后端给全了吗」用 `runs[0]` **逐字段**判（kind / seed / modelLoadMs），不再用 `runs.every`。

### AC-3 出图与视频分行（14 条，全过）

- 场景：各生成一条出图与一条视频（视频约 754.4 s，出图约 41.2 s）。
- 后端：`kind` 分别为 `image` / `video`；视频的 tier / seed / prompt / samplingMs / cacheHit 均如期；出图尺寸 512×512 —— kind 不是靠尺寸推的。
- 界面：按 `kindOf` 分成两组，两组**各自**调用 `overview()` 并各有一张表；速览不是同一份数（视频总耗时远大于出图）。
- 视频行不给「秒/步」与「百万像素/秒」：视频一次采样是整段片子，按步数摊是另一个量纲（服务端尚无帧数）。

### AC-4 同图同 seed 可复现（14 条，全过）

- 场景：同参数跑两次 → 换 seed 跑一次 → 停 ComfyUI 再起、同参数重算。
- 读数：同 seed 同参数 → 同一张图（同进程与跨进程都是 sameBytes + samePixels）；只换 seed → 图不同（seed 真生效）；复跑那次 `cacheHit===true`（不再花一次采样）。
- 界面：种子列显示记录里的 20260103；**seed 缺失时显示 —，不得显示「随机」**（A4-12）；doneOf / 缓存判定不因缺 seed 变错。

---

## 4. 本轮修了什么

### 4.1 产品源码（生成指标范围内）

| # | 文件:位置 | 改动 | 对应断言 |
|---|---|---|---|
| 1 | `GenMetricsSection.tsx:43–50` | 「这版后端给全了吗」从 `runs.every(... === undefined)` 改为**只看 `runs[0]`、逐字段判 `undefined`**；`null` / `''` 都算已给（契约 §6.3：runs 不持久化、最多 50 条，every 会被旧记录拖成「这版没有新字段」） | A2-17 |
| 2 | `GenMetricsSection.tsx:85` | 冷/热列改为三态：`coldOf()===null` 显示 —，不再把「量不到」显示成热跑 | A2-10 |
| 3 | `GenMetricsSection.tsx:95–97` | seed 缺失/为 null 显示 —，删掉「随机」 | A4-12 |
| 4 | `gen-metrics.ts:31–40` | `coldOf()` 改三态：`true`=搬了权重；`false`=量到了、没搬（`modelLoadMs` 是数字）；`null`=`modelCold===false` 且 `modelLoadMs===null`（量不到，契约 §3.2 坑一）。旧版服务端（无 `modelCold`）仍退回 `processCold` / `cold` | A2-10 |
| 5 | `gen-metrics.ts:84–85` | `overviewOf` 的冷/热只认 `coldOf()===true / ===false`，`null` 两条都不算 —— 宁可不显示，不把「量不到」说成热跑（契约 §7.2 第 4 条） | A2-10 |
| 6 | `moss.mjs:802–803` | 顶层 `cold` / `warm` 快捷键都排除 `cacheHit`（命中缓存的那次不是一次生成） | A1-16 |
| 7 | `gen-metrics.test.ts:87–96` | 新增单测「modelCold false with nothing measured is a third state, not a warm run」；warm 夹具补 `modelLoadMs: 0`（`:79`、`:102`），区分「量到了没搬」与「量不到」 | 单测 |
| 8 | `i18n/{zh-CN,en,es,ja,ko}.ts` | 移除已无引用的 `settings.performance.metrics.random` 键（SFX 库的 `random` 键不动） | A4-12 |

### 4.2 验收器自身（`.doc-backup\2026-12-03-gen-metrics\`）

| # | 文件:位置 | 根因与修复 |
|---|---|---|
| 9 | `ac1-cache-hit.mjs:142–143` | `countTernariesWith()` 返回**数字**，原代码又取 `.length` → `undefined` → A1-13 假红。去掉 `.length`，改直接判 `>= 1` |
| 10 | `ac2-model-cold.mjs:212–223` | A2-17 原先没有 `pass` 字段，`expected` / `actual` 是两个中文标签字符串，靠 `deepEqual` 比较**永远为假** → 换成直接判「源码里没有 `runs.every` 写法」 |
| 11 | `ac2-model-cold.mjs` A2-09 note | 写明两轮场景差异（磁盘冷启动 57% vs `/free` 重搬 20%），阈值 40% 只作量级参考，不改判据 |

**AC-2 的两次跑与取数**：11:21 全量首跑 16/2/1/1（A2-09 条件性 + A2-17 假红）；修正验收器后 11:40–11:42 单组重跑 17/1/0/1。`logs/summary.json` 记录的是**重跑后的最终结果**，并在 `note` 里保留首跑被取代的事实；两次跑的产品源码指纹完全相同（§2）。

---

## 5. 单测与类型检查（本轮跑完验收后重跑）

| 检查 | 命令 | 结果 |
|---|---|---|
| 生成指标纯函数单测 | `node --test studio/ui/src/lib/gen-metrics.test.ts` | **10 pass / 0 fail** |
| 服务端 metrics 单测 | `node --test studio/server/moss.test.mjs` | **18 pass / 0 fail** |
| 服务端类型检查 | `node_modules/.bin/tsc -p studio/server` | **exit 0** |
| 界面类型检查 | `node_modules/.bin/tsc -p studio/ui` | **exit 0** |

---

## 6. 未达标、已知边界与覆盖边界

- **A2-09（条件性失败）**：见 §0。数据条件所致，不是代码缺陷；阈值未动，留待裁决「40% 是否仍适用于 `/free` 重搬场景」。
- **B1（契约 §8，未决产品口径）**：真热跑也没有 `modelLoadLine`，因此 `modelLoadMs===null`，与「量不到」同形。前端按契约 §7.2 第 4 条保守显示 —，不标「热跑」；代价是**热跑的搬权重耗时一律显示 —**。要分开这两种情况需后端补一个「本次无需搬权重」的显式信号。
- **旧版服务端兼容**：无 `modelCold` 时退回 `processCold` → `cold`，此时分不出第三态；探测只判 `runs[0]` 的字段存在性。
- **视频指标**：视频行不显示「秒/步」「百万像素/秒」（量纲不同）；要补需服务端给帧数。
- **UI 断言是源码静态断言**，不是浏览器渲染截图：「显示成 —」判的是源码条件分支与文案键存在性；未做像素级/可访问性走查。
- **数据规模**：`runs` 不持久化、最多 50 条；速览取「最近一次冷 / 最近一次热 / 最近一条有采样的出图」，跨重启归零。
- **单机单卡**：所有量级读数来自 RTX 2060 12 GB + ComfyUI 0.46.0；换机器数值会变，判据（三态、子段、缓存排除）不随机器变。

---

## 7. 证据索引

| 内容 | 路径 |
|---|---|
| 四组结果（断言级，含 expected/actual/note） | `.doc-backup\2026-12-03-gen-metrics\results\ac{1..4}-*.json` |
| 四组原始 metrics 响应 | `.doc-backup\2026-12-03-gen-metrics\raw\*-metrics.json` |
| 运行日志（含 ComfyUI 起停、每跑耗时） | `.doc-backup\2026-12-03-gen-metrics\logs\*.log` |
| 源码指纹 | `.doc-backup\2026-12-03-gen-metrics\logs\anchors.json` |
| 总表（runner 产出，已按重跑结果重建） | `.doc-backup\2026-12-03-gen-metrics\logs\summary.json` |
| 用例脚本 | `.doc-backup\2026-12-03-gen-metrics\ac{1..4}-*.mjs` + `lib\harness.mjs` |
