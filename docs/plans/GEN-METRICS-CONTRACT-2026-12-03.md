# 生成实测指标 · 接口契约（`GET /api/local-image/metrics`）

- 日期：2026-12-03
- 状态：契约稿（**只定口径，不改任何源码**；服务端由后端开发改、前端由前端开发改）
- 依据：`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md` §2.3（补测）、§2.4 的 P0-1 / P0-2 / P0-3 / P0-4、§4.2 第 1 项
- 适用：`packages\openfilm\studio\server\moss.mjs`（服务端）与 `packages\openfilm\studio\ui\src\`（前端）

---

## 0. 结论先行

**一句话**：接口形状已经定型，本契约做三件事——**把形状写死**、**把三个判据写死**（`modelCold` / `modelLoadMs` / `cacheHit`）、**把配方字段与 P2-1 对齐**（不造第二套）。

**四条硬约定（后端与前端都按这个来）**

1. **量不到就是 `null`**。`null` = 「这次没量到」，不是 0，也不是 0 毫秒。
2. **字符串空值统一是 `''`**。`kind` 之外的字符串字段（`tier` / `prompt`）**不返回 `undefined`、不返回 `null`**，没有就是空串。
3. **不返回 `undefined`**。JSON 序列化会直接丢掉 `undefined` 键，前端按「键存在」判断会得到假阴性。**没值就 `null` 或 `''`**。
4. **新增字段一律追加，不改老字段形状**。`cold` 这个老字段保留（它 = `processCold`），标为废弃但**不删**。

**两个必须知道的坑（不写清楚两边一定会打架）**

- **坑一：`modelCold === false` 不等于「热跑」。**
  `modelCold` 为 `false` 有**两种**可能：① 确实没搬权重（热跑）；② **根本没量到**（ComfyUI 是用户自己启的，Studio 看不到它的日志）。
  **唯一的判别依据是 `durations.modelLoadMs === null`**：
  `modelCold===false && modelLoadMs===null` → **量不到**，不能当热跑算；
  `modelCold===false && modelLoadMs!==null` → 真热跑。
  依据：`moss.mjs:700-710` 的 `modelLoadOf()` 与 `moss.mjs:696` 的注释「量不到（ComfyUI 是用户自己起的，我们看不到它的日志）就是 null」。
- **坑二：`waitMs` 里面已经含了 `modelLoadMs`，两者不是相加关系。**
  `modelLoadMs` 是 `waitMs` 的**子段**（`waitMs = 排队 + 搬权重`）。
  算「总耗时里搬权重占多少」用 `modelLoadMs / totalMs`，**不要**用 `waitMs / totalMs` 再说「其中 modelLoadMs」——那会重复计一次。
  依据：`moss.mjs:750`（`waitMs = span('queuedAt','samplingAt')`）与 `:752`（`modelLoadMs` 单独算）。

### 0.1 本轮实读复核（2026-12-03，架构师逐条对代码核过）

契约稿写完后，对后端与前端**已落地**的代码做了一轮复核，结论如下（不是采信报告，是实读）：

| 对象 | 复核结果 |
|---|---|
| 后端 P0-2 / P0-3 / P0-4（`moss.mjs`） | ✅ 与本契约 §2 / §3 **完全一致**：字段、判据、空值约定、`modelCold`↔`modelLoadMs` 绑定关系均已满足，**不需要再改代码** |
| 前端 P0-1 / P0-4（`gen-metrics.ts` / `GenMetricsSection.tsx` / `canvas.ts`） | ✅ 形状对齐；**剩 3 处要改**（§5.2 第 2 / 3 / 6 行） |
| 画布视频 seed | ✅ **已闭环**：后端加了 `get video --seed`（`studio\server\get.mjs:145`），前端 `SEED_KINDS` 已含 `'video'`（`studio\ui\src\lib\canvas.ts:80`） |
| 前端报的 3 条红 | ✅ **已自愈**：provider-marks、whats-new 实跑各 **8/8 全绿**（并行批次已修），ContextMenu 是并发超时偶发 |

> ⚠️ **§5.1 第 7~12 行的归属更正**：那 6 项（`model` / `cfg` / `refFingerprint` + receipt 补 `promptId` / `quality` / `prompt`）属 **P2-1「配方记录」= 第四批**，
> **不进第一批 P0 的验收口径**。第一批后端完成的 P0-2 / P0-3 / P0-4 **即为达标**，不因这 6 项被判未完成。
> 本轮后端问「契约若有另一口径以文档为准」——**以本文档为准，且第一批判定达标**。

---

## 1. 范围

### 1.1 在本契约内

- `GET /api/local-image/metrics` 的**完整响应结构**：每个字段的类型、取值域、空值约定。
- P0-2 / P0-3 / P0-4 新增字段的**判定依据**（谁打点、打在哪、怎么算）。
- `cacheHit` 的**唯一判据**（后端照抄，前端不自己发明）。
- 与 P2-1「配方记录」和 §4.2 第 1 项「素材版本与血缘」的**字段复用边界**。

### 1.2 不在本契约内（但已知的边界，见 §8）

- P1-1 派生指标（`secPerStep` / `mpixPerSec` / `coldRatio`）：**前端现算**，服务端不加字段。
  依据：`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:159`「后端补一个派生字段计算（s/step、MPix/s），**或前端现算**」；
  前端已有实现 `studio\ui\src\lib\gen-metrics.ts:53-55`。
- P1-2 落盘（`OPENFILM_HOME\logs\gen-metrics.jsonl`）：**形状不变**，只是把 `recentRuns` 从内存换成读文件。
  依据：`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:191`。
- P1-3 切换成本（`unloadMs` / `kind` 切换事件）：**另立契约**，本契约不预埋字段。
  依据：`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:194-201`。
- P2-2 远端 provider（`kind: 'video-remote'`）：**另立**，见 §4.5。
- 画布「重新生成换 seed」与「显式指定 seed」的交互：**前端交互**，不属于本接口。

### 1.3 后端已落地 vs 本契约要补的

后端在 `moss.mjs` 里**已经实现了**本契约要求的大部分字段。本契约的作用是**把它写成不可各说各话的契约**，不是从零设计。

| 部分 | 现状（实读） | 本契约的处置 |
|---|---|---|
| `kind` / `tier` / `seed` / `prompt`（P0-2） | **已落地**：`moss.mjs:777-780`、`1087`、`1358` | 写死类型与取值域（§2.2、§3.5、§3.4） |
| `processCold` / `modelCold`（P0-3 前半） | **已落地**：`moss.mjs:773-774` | 写死判据 + 补「坑一」的判别约定 |
| `modelLoadMs`（P0-3 后半） | **已落地**：`moss.mjs:752`、`:700-710` | 写死打点位置与可量性边界（§3.2） |
| `cacheHit`（P0-4） | **已落地**：`moss.mjs:759-762`、`:722-730` | 写死唯一判据（§3.3） |
| `durations` 六段 | **已落地**：`moss.mjs:747-756` | 写死各段的起止点（§3.1） |
| **`kind` 的取值域** | 代码是 `run.kind`（`:777`），无约束 | **本契约补**：`'image' \| 'video'`，服务端**不得**塞第三种值 |
| **`tier` 的取值域** | 出图 `''`~`'max'`，视频 `'quality'\|'speed'` | **本契约补**：两套取值域明确列出（§3.5） |
| **`size` 与实际渲染尺寸的偏差** | 出图记录的是**请求尺寸**，工作流内部会 64 对齐 | **本契约补**：说明与免责（§3.6） |
| **`totalMs` 与各段之和不相等** | `totalMs` 取记录时刻的 `Date.now()` | **本契约补**：说明（§2.3） |
| **P2-1 配方字段归属** | 散在 `receipt` 上，出图/视频不对称 | **本契约补**：复用边界与缺口清单（§4） |

---

## 2. 响应结构（定型）

### 2.1 顶层

```
GET /api/local-image/metrics  →  200 application/json
```

路由链路：`studio\server\server.mjs:410`（`local-image` → `mossRoute`）→ `studio\server\moss.mjs:1451` → `mossMetrics()`（`moss.mjs:796`）。

```jsonc
{
  "runs": [ /* Run[]，见 §2.2 */ ],
  "idle": {
    "activeRuns": 0,          // number，正在跑几个任务
    "pendingRelease": false,  // boolean，是否有一次空闲释放在等
    "keepWarm": true,         // boolean，是否保持模型常驻
    "idleReleaseMs": 900000   // number，空闲多久就卸载（默认 15 分钟）
  },
  "cold": null,   // Run | null：最近一条「搬过权重且跑完」的记录
  "warm": null    // Run | null：最近一条「没搬权重且跑完」的记录
}
```

| 顶层键 | 类型 | 约定 |
|---|---|---|
| `runs` | `Run[]` | **最新在前**（`recentRuns.unshift(...)`，`moss.mjs:791`）；**最多 50 条**（`RECENT_KEEP = 50`，`moss.mjs:65`）。**不持久化**，重启即空 |
| `idle` | 对象 | 形状见上表，来源 `mossIdleState()`；前端类型见 `studio\ui\src\api.ts:168` |
| `cold` | `Run \| null` | 取 `runs` 里第一条 `modelCold===true && state==='done'`（`moss.mjs:801`）。**没有就是 `null`** |
| `warm` | `Run \| null` | 取 `runs` 里第一条 `modelCold!==true && state==='done'`（`moss.mjs:802`）。**没有就是 `null`** |

> ⚠️ **`cold` / `warm` 这两个顶层快捷键有坑**：它们按 `modelCold` 二分，而 `modelCold` 在「量不到」时恒为 `false`（坑一）。
> 所以在「ComfyUI 是用户自己启的」机器上，`cold` **永远是 `null`**、`warm` 会把冷跑误当热跑。
> **前端不得单独依赖这两个快捷键**，必须自己按 §3.2 的判别规则从 `runs` 里挑。

### 2.2 `Run` 字段清单

> **字段名与大小写逐字固定。** 后端改字段名 = 破坏契约。

| 字段 | 类型 | 取值域 / 单位 | 空值约定 | 备注 |
|---|---|---|---|---|
| `taskId` | `string` | Studio 的任务号 | **`''`**（无任务号时） | `moss.mjs:765` |
| `promptId` | `string` | ComfyUI 的 `prompt_id` | **`''`** | `moss.mjs:766`；**出图 receipt 里目前没有它**（见 §4.3） |
| `kind` | `'image' \| 'video'` | 只有这两个值 | **不得为 `undefined`/`null`** | `moss.mjs:777`；本契约 §3.5 定死 |
| `tier` | `string` | 出图：`'low'\|'medium'\|'high'\|'xhigh'\|'max'\|''`；视频：`'quality'\|'speed'\|''` | **`''`** | `moss.mjs:778`；本契约 §3.5 定死 |
| `seed` | `number \| null` | `0` ~ `2147483647`（2³¹−1） | **`null`** = 没有种子 | `moss.mjs:779`；**是实际用的种子**，见 §3.4 |
| `prompt` | `string` | 用户写的提示词原文（trim 后） | **`''`** | `moss.mjs:780`；`moss.mjs:883`/`:1130` 的 `String(prompt??'').trim()` |
| `size` | `{ width: number, height: number }` | 像素 | **对象一定存在**，`width`/`height` 必为 number | `moss.mjs:767`；出图为请求尺寸，见 §3.6 |
| `steps` | `number` | 出图 `1`~`50`；视频 `1`~`20` | **不得为 `null`** | `moss.mjs:768`；出图夹在 `[1,50]`（`:1086`），视频 `[1,20]`（`:1357`） |
| `state` | `'done' \| 'failed' \| 'cancelled' \| 'timeout'` | 终态 | **不得为 `undefined`** | `moss.mjs:769`；取值见 `moss.mjs:1056/1061/1066/1070`（出图）与 `:1335/1340/1344`（视频） |
| `processCold` | `boolean` | 本次是否**新起**了 ComfyUI 进程 | **`false`** = 复用已有进程 | `moss.mjs:773`；来源 `wasLive` 取反 |
| `modelCold` | `boolean` | 本次是否**搬了权重** | **`false`** —— **注意：可能只是「量不到」**（坑一） | `moss.mjs:774`；§3.2 |
| `cold` | `boolean` | **废弃**，恒等于 `processCold` | **`false`** | `moss.mjs:772`；保留是为不破坏旧前端，**新代码不要用** |
| `cacheHit` | `boolean` | 本次是否**没有重新生成** | **`false`** | `moss.mjs:776`；§3.3 |
| `modelLoadLine` | `string` | ComfyUI 那行原文（去 ANSI 码，截 200 字） | **`''`** = 没量到 | `moss.mjs:775`；§3.2 |
| `timings` | `Record<string, number>` | 原始打点，见 §3.1 | 键可能缺 | `moss.mjs:770`；**诊断用**，UI 不应依赖 |
| `durations` | 对象 | 六段，见 §2.3 | **对象一定存在**，各段可能为 `null` | `moss.mjs:781` |
| `endedAt` | `number` | Unix 毫秒时间戳 | 必有 | `moss.mjs:782`，取记录时刻 |

### 2.3 `durations`（六段）

| 段 | 起 → 止 | 计算式（`moss.mjs`） | 说明 |
|---|---|---|---|
| `startupMs` | `startedAt` → `queuedAt` | `span('startedAt','queuedAt')` `:749` | 名字叫 startup，其实含「拉起 ComfyUI + 组工作流 + 提交」 |
| `waitMs` | `queuedAt` → `samplingAt` | `span('queuedAt','samplingAt')` `:750` | **含** `modelLoadMs`（坑二） |
| `modelLoadMs` | `queuedAt` → 最后一条「搬好了」的时刻 | `modelLoadOf()` `:752` | **`null` = 量不到**；是 `waitMs` 的子段 |
| `samplingMs` | `samplingAt` → `samplingEndAt` | `span(...)` `:753` | 真采样。**缓存命中时为 `null`** |
| `decodeMs` | `samplingEndAt` → `doneAt` | `span(...)` `:754` | 解码 + 取文件 |
| `totalMs` | `startedAt` → **记录时刻** | `Date.now() - startedAt` `:755` | ⚠️ 见下 |

> ⚠️ **`totalMs` 不等于六段之和。** 它取的是**写记录那一刻**的 `Date.now()`（`moss.mjs:755`），
> 而不是 `doneAt - startedAt`。所以它**比各段之和略大**（差的是收尾：落盘、清理暂存参考图、释放闸门）。
> **前端算「各段占比」时，分母统一用 `totalMs`，不要自己拿各段相加当分母**，否则占比会超过 100%。

**空值约定（硬约定）**

| 情况 | 值 |
|---|---|
| 某个打点没打上（例：ComfyUI 没回 `execution_cached` 就没有 `samplingAt`） | `null` |
| 整段算不出来 | `null` |
| 数字 0（真的就是 0 毫秒） | `0`（**不是 `null`**） |

### 2.4 空值总表（前端按这张表写，不要自己猜）

| 字段 | 「没有值」长什么样 |
|---|---|
| `seed` | `null` |
| `durations.*Ms`（六段任意） | `null` |
| `tier` / `prompt` / `promptId` / `taskId` / `modelLoadLine` | `''`（空串） |
| `kind` / `state` / `size` / `steps` / `endedAt` / `timings` / `durations` | **不会出现「没有」**，必有 |
| `processCold` / `modelCold` / `cacheHit` / `cold` | `false`（不是 `null`） |
| 顶层 `cold` / `warm` | `null` |

---

## 3. 每个字段的判定依据

### 3.1 六个时间戳：谁打、打在哪

**全部由服务端 `studio\server\moss.mjs` 打，用同一个 `Date.now()` 时钟**（`moss.mjs:903` / `:1159` 起手）。**前端不打点、不推算。**

| 打点 | 打在哪个瞬间 | 出图 | 视频 |
|---|---|---|---|
| `startedAt` | `generateImage()` / `generateVideo()` **函数入口**，在 `await startMoss()` 之前 | `:903` | `:1159` |
| `queuedAt` | `POST /prompt` 返回 `prompt_id` **之后** | `:970` | `:1256` |
| `samplingAt` | **第一次**看到采样节点在跑（`??=`，只记第一次） | `:986`（executing）/ `:1001`（progress） | `:1271` |
| `samplingEndAt` | 第一次看到解码节点（出图 `'8'`；视频 `'12'`/`'13'`） | `:990` | `:1277` |
| `doneAt` | 图片/视频字节**取回之后** | `:1050` | `:1329` |
| `endedAt` | 写进 `recentRuns` 那一刻 | `:782` | `:782` |

- 采样节点号：**出图 `'7'`**（`moss.mjs:69` `SAMPLER_NODE`）、**视频 `'11'`**（`moss.mjs:84` `VIDEO_SAMPLER_NODE`）。
- 全部用 `??=` 语义：**只记第一次**，重复事件不覆盖（`moss.mjs:986` / `:1001` / `:1271`）。

### 3.2 `modelCold` / `modelLoadMs` / `modelLoadLine`

**判据来源**：ComfyUI 0.46 的 `comfy/model_patcher.py`。本机实测日志行格式（`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:174`、`:149`）：

```
loaded completely; 9691.96 MB usable, 8784.35 MB loaded, full load: True
```

**服务端怎么算**（已落地，`moss.mjs:700-710` + `:177-187`）：

1. **谁在打点**：`spawnSidecar()` 起的 ComfyUI 子进程的 `stdout` / `stderr` 被实时 tail（`moss.mjs:449-452`），
   每一行走 `keepSaid()` → `mossComfySaid()`（`moss.mjs:177`）。
2. **打在哪**：`mossComfySaid()` 用正则 `MODEL_LOAD_MARK`
   （`moss.mjs:168`：`/loaded completely;|loaded partially;|prepared for dynamic VRAM loading/`）
   命中就记一条 `{ at: Date.now(), line }` 进 `modelLoads` 环形缓冲（保留最近 50 条，`:185`）。
   - `loaded completely;` → `comfy/model_patcher.py:1119`
   - `loaded partially;` → `comfy/model_patcher.py:1116`
   - `prepared for dynamic VRAM loading` → 图片的 DynamicVRAM 路径
   - **`Unloaded partially:` 不算**（它写的是冒号不是分号，`moss.mjs:166`）
3. **怎么算**（`modelLoadOf()`，`moss.mjs:700-710`）：
   - 窗口 = `[timings.queuedAt, timings.samplingAt ?? timings.doneAt ?? now]`
     （**只算采样开始之前**；采样后才加载的 VAE 不算「搬权重」，`:703`）
   - 窗口内**一条都没有** → `{ modelCold: false, modelLoadMs: null, modelLoadLine: '' }`
   - 窗口内**有** → `modelCold: true`，`modelLoadMs = 最后一条.at − queuedAt`，`modelLoadLine = 原文`

**后端实现要点（本契约要求的行为，已满足）**

- `modelLoadMs` 从**提交**（`queuedAt`）算起，不是从「ComfyUI 开始搬」算起 —— 因为「开始搬」的瞬间我们看不到。
  这与 §2.4 P0-3 的验收口径一致：「一次『停掉模型再生成』的运行，metrics 上能看出 `modelCold: true` 与 `modelLoadMs: 94,894`」。
- 用**窗口内最后一条**，不是第一条：一次运行可能先搬文本编码器再搬 DiT，最后一条才是「DiT 装好了」。
- `modelLoadLine` 保留原文：**前端要能把它显示出来**（「这次搬了 8784.35 MB」比一个数字有用）。

**可量性边界（必须让前端知道）**

| 场景 | `modelCold` | `modelLoadMs` | `modelLoadLine` |
|---|---|---|---|
| ComfyUI 是 **Studio 自己起的** | 真实值 | 真实值 | 原文 |
| ComfyUI 是**用户自己起的**（Studio 只是复用） | `false` | **`null`** | `''` |

依据：`moss.mjs:382-385` —— `if (!(await live(port))) spawnSidecar(...)`。
用户自己起的 ComfyUI **没有 stdout 可 tail**，所以一条都收不到。
`moss.mjs:696` 的注释已写明这一点：「量不到（ComfyUI 是用户自己起的，我们看不到它的日志）就是 null」。

> **前端判定规则（照抄）**：
> ```ts
> // 「搬了权重」= 真的搬了；「量不到」= 单独的第三态，不要混进热跑
> const loadState = (run: Run) =>
>   run.durations?.modelLoadMs != null ? 'loaded'
>   : run.modelCold ? 'cold-but-unmeasured'   // 理论上不会发生，留着兜底
>   : 'unmeasured';                            // modelCold===false && modelLoadMs===null
> ```
> **「热跑」的定义必须是 `modelLoadMs !== null && modelLoadMs < 某阈值`**，不能是 `modelCold === false`。
> 前端现有 `coldOf()`（`studio\ui\src\lib\gen-metrics.ts:27-31`）**只按 `modelCold` 二分，尚未处理「量不到」这一态**——
> 本契约要求前端开发改这里（见 §5.2 第 6 行）。

### 3.3 `cacheHit`：唯一判据

**服务端已落地的判据**（`moss.mjs:757-762`）：

```
cacheHit = (state === 'done') AND (
      ComfyUI 说过「没重算」
   OR (samplingMs === null AND totalMs !== null AND totalMs < 2000)
)
```

其中「ComfyUI 说过没重算」= 下列**任一**成立：

| 来源 | 判据 | 位置 |
|---|---|---|
| **websocket 事件** | 收到 `execution_cached` 事件 | `moss.mjs:1088`/`:1359` 传入的 `run.cacheHit` |
| **`/history` 回查** | `history.status.messages` 里有 `['execution_cached', { nodes: [...] }]`，且 `nodes` **含采样节点号**（出图 `'7'`、视频 `'11'`） | `moss.mjs:722-730` `cachedSampler()` |

**兜底判据**：`samplingMs === null && totalMs < 2000`（`CACHE_HIT_MAX_MS = 2000`，`moss.mjs:67`）。
本机实测命中缓存是 **30 ms** 返回（`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:178`），2 秒是「真生成至少好几秒」与「几十毫秒」之间的分界。

**硬约束（后端必须守住）**

1. **`state !== 'done'` 永远不是命中**。`failed` / `timeout` / `cancelled` 一律 `cacheHit === false`（`moss.mjs:761` 的前置条件）。
   —— 跑失败的 30 ms 不能显示成「命中缓存」。
2. **判据只有上面两条**，后端**不得**再加第三条（例如「seed 相同就算命中」）。理由：`seed` 相同但缓存已被清掉时，会误判。
3. ComfyUI 侧 `execution_cached` 的判据来源：`execution.py:807` 发这条消息；ComfyUI 自己的测试
   `tests/execution/test_force_output_rerun.py` 也是从 `status.messages` 读它（`moss.mjs:716-717`）。

**前端消费规则**

- `cacheHit === true` 的记录**不计入**任何速度统计（不参与「秒/步」「冷/热」速览）。
  前端已实现：`studio\ui\src\lib\gen-metrics.ts:69`（`filter(doneOf(one) && !cacheHitOf(one))`）。
- UI 文案必须明写「**命中缓存，未重新生成**」，**不得**显示成「30 ms 极速生成」
  （`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:179`：这是指标可信度问题）。

### 3.4 `seed`

**定义**：`seed` 是**这一次实际用的种子**，不是用户请求的种子。

| 环节 | 行为 | 位置 |
|---|---|---|
| 调用方不传 / 传负数 | 引擎**当场随机**一个 `0`~`2³¹−1` 的整数 | 出图 `src\local-image-engines.mjs:105`；视频 `src\local-video-engines.mjs:353` |
| 调用方传了 | 取 `Math.trunc(seed)` | 同上 |
| 工作流返回 | `buildWorkflow()` / `buildVideoWorkflow()` 返回 `{ seed: chosen, ... }` | 出图 `:174`；视频 `:421` |
| 服务端记录 | `usedSeed = workflow.seed` | 出图 `moss.mjs:947`；视频 `moss.mjs:1240` |
| 落进记录 | `seed: usedSeed` | 出图 `moss.mjs:1087`；视频 `moss.mjs:1358` |

**因此**：
- `seed` **永远不会是 `-1`**，也永远不会是 `null`（除非生成在拿到工作流之前就失败了 → 那时是 `null`）。
- `seed` 落在 `[0, 2147483647]`。
- **同 seed + 同提示词 + 同工作流 → 命中 ComfyUI 缓存 → 返回同一份结果**（本机实测 30 ms）。
  ⚠️ **跨机器 / 缓存未命中不承诺字节一致**——这条只对**本机同缓存**成立。
- ⚠️ **这条只讲 MOSS 出图/视频**。团队记忆里「同种子不可复现」说的是 **Breeze TTS 声音转化**（同参两次字节数与时长全同、sha256 不同），
  **那是另一件事，两边不要互相引用**（后端开发 2026-12-03 已澄清）。

**与 P2-1「同参复现」的关系**：`seed` 是配方的一部分，也是**唯一能触发缓存复用的参数**。
P2-1 要能「从评分直接回到 recipe 并再出一张」，`seed` 必须在配方里（§4.3）。

### 3.5 `kind` 与 `tier`

**`kind`**：只有 `'image'` 与 `'video'` 两个值。
- 出图调用点写死 `kind: 'image'`（`moss.mjs:1087`）；视频写死 `kind: 'video'`（`moss.mjs:1358`）。
- **服务端不得塞第三种值**（P2-2 的 `'video-remote'` 另立契约，见 §4.5）。
- 旧前端没有这个字段时按出图算（`studio\ui\src\lib\gen-metrics.ts:22-24`）——**这只是兼容兜底，不是契约**。

**`tier`**（画质档位）：**出图与视频是两套取值域**，不要混。

| | 取值域 | 来源 |
|---|---|---|
| **出图** | `'low' \| 'medium' \| 'high' \| 'xhigh' \| 'max'`，没有就是 `''` | provider 声明 `qualities: ['low','medium','high','xhigh','max']`（`studio\server\providers\local.mjs:54`）→ `imageRequest()` 取 `String(asked.quality ?? '')`（`src\perf-profile.mjs:185`）→ 传 `tier: run.quality`（`providers\local.mjs:362`） |
| **视频** | `'quality' \| 'speed'`，没有就是 `''` | `const tier = args.quality === 'quality' ? 'quality' : 'speed'`（`providers\local.mjs:386`）→ 传 `tier`（`providers\local.mjs:431`） |

**注意**：`tier` 记录的是**用户选的那一档**，不是「最终跑了多少步」。
出图的档位与步数是**两件事**：档位在 `perf-profile.mjs:168` 的 `QUALITY_STEPS` 里换算成步数偏移
（`{ low: -8, medium: 0, high: 8, xhigh: 16, max: 24 }`），所以**同档位在不同机器上步数不同**。
→ **跨机器比较必须用 `steps`，不能用 `tier`。**

### 3.6 `size` / `steps` / `prompt`

**`size`**
- 出图：`moss.mjs:885-886` 的 `w`/`h` = **请求尺寸**（先过 `sizeOk()` 校验，`:887`）。
  ⚠️ **偏差**：工作流内部会 64 对齐（`src\local-image-engines.mjs:101-102`，`Math.round(width/64)*64`），
  所以直接调 `/api/local-image/generate` 传非 64 倍数时，**记录的尺寸与实际渲染尺寸最多差 63 像素**。
  走画布/正常路径时上游已对齐（`src\perf-profile.mjs:182` 的 `step64`），**不会**出现偏差。
- 视频：`moss.mjs:1132-1133` 的 `w`/`h` = 调用方给定的最终尺寸（长边受 `maxSide` 约束，`:1135`）。

**`steps`**
- 出图：`Math.max(1, Math.min(50, ...))`（`moss.mjs:1086`），与工作流内部夹取一致（`local-image-engines.mjs:103`）。
- 视频：`Math.max(1, Math.min(20, ...))`（`moss.mjs:1357`），与 `local-video-engines.mjs:352` 一致。
- → **`steps` 是「实际跑的步数」，不是用户要的步数**（用户要 100 会被夹到 50/20）。

**`prompt`**
- `String(prompt ?? '').trim()`（`moss.mjs:883` / `:1130`）；**空提示词在入口就被拒**（`:884` / `:1131` 抛 `bad-request`），
  所以 `prompt` 为 `''` 只可能出现在**根本没走到工作流**的失败记录里。
- 记录的是**送进工作流的那句话**，不含任何系统前缀。

### 3.7 `state`

终态四选一：`'done' | 'failed' | 'cancelled' | 'timeout'`。

- `done`：字节取回成功（`moss.mjs:1052` / `:1331`）。
- `cancelled` / `timeout` / `failed`：见 `moss.mjs:1056/1061/1066/1070`（出图）、`:1335/1340/1344`（视频）。
- **不是**运行中的中间态（`'queued'/'loading'/'sampling'/'decoding'/'saving'`）——那些走的是
  `GET /api/local-image/runs/<taskId>`（`moss.mjs:1447` 附近），**不在本契约内**。

---

## 4. 与 P2-1「配方记录」和 §4.2 第 1 项「素材版本与血缘」的字段对齐

### 4.1 现状：配方**已经在** `receipt` 上，只是不对称

**出图 receipt**（`studio\server\providers\local.mjs:369-371`）：

| 字段 | 值 | 覆盖 |
|---|---|---|
| `provider` | `'local'` | ✅ |
| `model` | `model.id`（如 `'moss_image_int8'`） | ✅ |
| `seed` | `made.seed` | ✅ |
| `size` | `made.size` | ✅ |
| `steps` | `run.steps` | ✅ |
| `cfg` | `run.cfg` | ✅ |
| `perfMode` | `profile?.mode ?? null` | ✅ |
| `images[]` | `{ src, width, height, alpha }` | ✅ |
| **`prompt`** | ❌ **不在 receipt**，只在 `index[].from.prompt`（`:369`） | ❌ |
| **`tier` / `quality`** | ❌ 不在 receipt | ❌ |
| **`promptId`** | ❌ 不在 receipt（`made.promptId` 有值但没放进来） | ❌ |
| **参考图指纹** | ❌ 没有 | ❌ |

**视频 receipt**（`providers\local.mjs:447`）：

| 字段 | 值 | 覆盖 |
|---|---|---|
| `provider` / `model` / `seed` / `size` / `frames` / `steps` / `quality` / `promptId` / `dur` / `src` | 都有 | ✅ |
| **`prompt`** | ❌ 只在 `index[].from`（`:443`） | ❌ |
| **`cfg`** | ❌ 没有（视频工作流没有 cfg 参数） | ❌ |
| **参考图指纹** | ❌ 没有（但有 `firstFrame`/`lastFrame` 路径，`:444`） | ❌ |

**结论**：**配方（recipe）的家是 `receipt`，不是 metrics 记录。**
metrics 记录是**同一次运行的计时镜像**，它已经带了配方里最容易被拿来复现的 5 个：`prompt` / `seed` / `size` / `steps` / `tier`。

### 4.2 复用原则（**不许造第二套**）

1. **同一件事只许有一个字段名。**
   `prompt` / `seed` / `size` / `steps` / `tier` 在 metrics 记录与 receipt 上**同名同义**。
   **不许**在 metrics 上另起 `recipe.prompt` / `runPrompt` 之类。
2. **metrics 是「镜像」，receipt 是「家」。**
   metrics 记录会随 P1-2 落盘成 `.jsonl`（滚动 500 条，§1.2），而 receipt 跟着**资产**走（长期）。
   **以 receipt 为准**；metrics 里的同名字段是它的时间维度副本。
3. **两边靠 `promptId` 对齐**（ComfyUI 的 `prompt_id`）。
   ⚠️ **出图 receipt 目前没有 `promptId`**（§4.1）→ **这是 P2-1 的第一个必补项**，否则 metrics 与资产对不上号。

### 4.3 P2-1 需要在本契约上「加」哪些字段、**由谁加**

P2-1 要求的配方（`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:205`）：
`(prompt, seed, 尺寸, 步数, cfg, 档位, 模型, 参考图指纹)`。

| P2-1 配方项 | metrics 记录里 | receipt 里 | **谁加、加在哪** |
|---|---|---|---|
| `prompt` | ✅ 有 | ⚠️ 只在 `index[].from` | **后端**：把 `prompt` 提到 receipt 顶层（`providers\local.mjs:369-371` / `:447`） |
| `seed` | ✅ 有 | ✅ 有 | 无需动 |
| 尺寸 | ✅ `size` | ✅ `size` | 无需动 |
| 步数 | ✅ `steps` | ✅ `steps` | 无需动 |
| `cfg` | ❌ **没有** | ✅ 出图有、视频无 | **后端**：出图 receipt 已有，视频本就没有 cfg → **只在 metrics 记录补 `cfg`**（出图 `number`，视频 `null`） |
| 档位 | ✅ `tier` | ⚠️ 视频有 `quality`、**出图没有** | **后端**：出图 receipt 补 `quality: tier`（与视频同名）；metrics 不动 |
| 模型 | ❌ **没有** | ✅ `model` | **后端**：**只在 metrics 记录补 `model`**（`string`），与 receipt 同名 |
| 参考图指纹 | ❌ 没有 | ❌ 没有 | **后端**：两侧都补 `refFingerprint`（`string \| null`；无参考图 = `null`） |

**本契约因此追加 3 个字段**（只加在 metrics 的 run 记录上；receipt 侧的补齐归 P2-1）：

| 新字段 | 类型 | 空值 | 说明 |
|---|---|---|---|
| `model` | `string` | `''` | 这次用的模型 id（出图 `'moss_image_int8'`；视频是基座 id，见 `providers\local.mjs:56-60`） |
| `cfg` | `number \| null` | `null`（视频恒为 `null`） | 采样器的 cfg |
| `refFingerprint` | `string \| null` | `null`（无参考图） | 参考图的内容指纹（**算法由 P2-1 定，本契约只定字段名与空值**） |

> **`refFingerprint` 的算法本契约不定。** 它是内容寻址还是路径寻址（路径会随项目搬迁失效）属于 P2-1 的设计范围。
> 本契约只要求：**字段名固定为 `refFingerprint`、类型 `string | null`、没有参考图时是 `null`**。
> 若 P2-1 选了别的算法，**字段名不许改**（改了就是第二套）。

### 4.4 血缘（§4.2 第 1 项）：**不要用 `parentId`**

§4.2 第 1 项「素材版本与血缘」要的是 `prompt / 模型 / 参数 / 参考图 / 父版本`。

**「父版本」在画布上的现成载体是 `CanvasNode.versions`**：

- `studio\ui\src\lib\canvas.ts:44` —— `versions?: string[]`，注释写明「它做出的是 `versions`（assets/ 里的文件，最旧的在前）」。
- `studio\ui\src\lib\canvas.ts:519-521` `withVersion()` —— 新版本插到 `versions` 头部，`path` 指向当前展示的那一个。
- 画布节点的其余配方字段：`prompt`（`:38`）、`model`（`:40`）、`opts`（`:41`，即 `MakeOptions`）。

> ⚠️ **命名陷阱**：`canvas.ts:27` 的 `parent` / React Flow 的 `parentId`（`components\canvas\board.tsx:36`）指的是
> **「这个节点在哪个分组框里」**，**不是**「这张图是从哪张改出来的」。
> **血缘不许用 `parentId`** —— 用 `versions`（版本链）。
> 证据：`canvas.ts:26-27` 的注释「the group it is in」；`board.tsx:36` 的 `n.parent ? { parentId: n.parent }` 挂在 `type:'frame'` 分支上。

**因此血缘的载体定为**：

| 血缘要素 | 载体 | 谁维护 |
|---|---|---|
| 父版本链 | `CanvasNode.versions: string[]`（**已存在**） | 前端（画布侧） |
| 这次用了什么 | `receipt`（配方，见 §4.3） | 后端 |
| 参考图 | `refFingerprint`（§4.3 新增） | 后端 |

**P2-1 的「一键复现」读的是 `receipt` + `versions`**，**不读 metrics**。

### 4.5 远端 provider（P2-2）：**不并进本契约**

`docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:210-211` 计划把远端视频按 `kind: 'video-remote'`、`source: 'openrouter'` 记进同一张表。

**本契约明确：`kind` 的取值域是 `'image' | 'video'`（§2.2），`video-remote` 不在本次范围内。**
P2-2 若要并进来，必须**先改本契约的 §2.2 与 §3.5**，而不是让后端先塞第三种值进来、前端再猜。
（同时它会需要 `source` 字段，本契约也没有 —— 一并另立。）

---

## 5. 字段对照表

### 5.1 给后端开发（`studio\server\moss.mjs` + `providers\local.mjs`）

> **第一批（P0-2 / P0-3 / P0-4）你已经做完了，实测与本契约逐条一致 —— 不用再改。**
> 下表第 7~12 行属 **P2-1「配方记录」= 第四批**，**不进第一批验收**（见 §0.1 的更正）。

| # | 事项 | 落点 | 必须做到 | 现状（2026-12-03 实读） |
|---|---|---|---|---|
| 1 | **`kind` 收敛为两值** | `moss.mjs:777` | 只允许 `'image'` / `'video'`；**不得**塞 `'video-remote'` 或空串 | ✅ 已满足（`:1087`/`:1358` 写死） |
| 2 | **`tier` 空值是 `''`** | `moss.mjs:778` | `run.tier ?? ''`（已是），**不得**改成 `undefined`/`null` | ✅ 已满足 |
| 3 | **`seed` 记实际用的那个** | `moss.mjs:947` / `:1240` | 必须是 `workflow.seed`（**已解析的随机数**），**不得**记用户传的 `-1` | ✅ 已满足 |
| 4 | **`modelCold` 与 `modelLoadMs` 绑定** | `moss.mjs:700-710` | 两者**必须同时算**：有事件 → `modelCold:true` 且 `modelLoadMs` 为数字；没事件 → `modelCold:false` 且 `modelLoadMs` 为 **`null`**（**不得**填 0） | ✅ 已满足 |
| 5 | **`cacheHit` 只认两条判据** | `moss.mjs:757-762` | ① ComfyUI 说过没重算（websocket 或 `/history`）；② `samplingMs===null && totalMs<2000`。**且必须 `state==='done'`**。**不得**加第三条 | ✅ 已满足 |
| 6 | **`totalMs` 取记录时刻** | `moss.mjs:755` | 保持 `Date.now() - startedAt`；**前端会拿它当分母**，别改成 `doneAt-startedAt`（会与各段之和对不上） | ✅ 已满足 |
| 7 | **新增 `model: string`** | `moss.mjs` 的 `mossRunRecord()` 返回体（`:764-783`） | 从调用点传入；出图 = provider 的模型 id，视频 = 基座 id；**没有就是 `''`** | ⏭ **P2-1 批次**，不进第一批 |
| 8 | **新增 `cfg: number \| null`** | 同上 | 出图 = `run.cfg`；视频**恒为 `null`**（视频工作流没有 cfg 参数） | ⏭ **P2-1 批次** |
| 9 | **新增 `refFingerprint: string \| null`** | 同上 | 无参考图 = `null`；算法由 P2-1 定，**字段名不许改** | ⏭ **P2-1 批次** |
| 10 | **出图 receipt 补 `promptId`** | `providers\local.mjs:370-371` | `made.promptId` 已有值，**放进来**；这是 metrics 与资产对齐的**唯一键** | ⏭ **P2-1 批次** |
| 11 | **出图 receipt 补 `quality`** | `providers\local.mjs:370-371` | 与视频 receipt 同名（视频已有 `quality`），值 = `tier` | ⏭ **P2-1 批次** |
| 12 | **`prompt` 提到 receipt 顶层** | `providers\local.mjs:369-371` / `:447` | 现在只在 `index[].from.prompt`；**提到 receipt 顶层**，与 metrics 同名 | ⏭ **P2-1 批次** |

**后端自测口径**（每条都能用一次运行验出来）：

- 跑一次出图 → `runs[0].kind==='image'`、`seed` 是 `[0,2³¹−1]` 的整数、`tier` 在 5 档或 `''`、`model` 非空、`cfg` 是数字。
- 同一 seed 再跑一次 → `runs[0].cacheHit===true` 且 `durations.samplingMs===null`。
- 停掉 ComfyUI 让它重启 → `processCold===true`。
- 跑视频 → `runs[0].kind==='video'`、`tier` 是 `'quality'|'speed'`、`cfg===null`。

### 5.2 给前端开发（`studio\ui\src\`）

> **形状已经对了（后端字段全到位）。你只剩 3 处判定要改，都在 `lib\gen-metrics.ts` 一个文件里。**

| # | 事项 | 落点 | 必须做到 | 现状（2026-12-03 实读） |
|---|---|---|---|---|
| 1 | **新增字段直接显示** | `components\settings\GenMetricsSection.tsx` | `model` / `cfg` / `refFingerprint` 到了就加列；**没有就不显示这一列** | ⏭ 等 P2-1，本批不动 |
| 2 | **「热跑」判定要改** | `lib\gen-metrics.ts:27-31` `coldOf()` | 现在的二分只看 `modelCold`，**会把「量不到」误判成热跑**（坑一）。改成按 §3.2 的三态判 | ❌ **待改** |
| 3 | **速览挑「冷/热」要跳过「量不到」** | `lib\gen-metrics.ts:66-79` `overviewOf()` | 挑 `warm` 时必须排除 `modelLoadMs===null` 的记录 | ❌ **待改** |
| 4 | **顶层 `cold`/`warm` 快捷键不可单独依赖** | `lib\gen-metrics.ts` | 服务端这两个键在「量不到」时恒不准（§2.1 ⚠️）；**自己从 `runs` 挑** | ✅ 已是（`overviewOf` 自己从 `runs` 挑，不用顶层键） |
| 5 | **缓存命中必须明写** | `GenMetricsSection.tsx:93` | 文案「**命中缓存，未重新生成**」，**不得**显示成「30 ms 极速生成」；且不参与任何速度统计 | ✅ 已有（`:93` + `gen-metrics.ts:69` 的过滤） |
| 6 | **兼容：字段没到不崩 + 逐字段探测** | `lib\gen-metrics.ts` + `GenMetricsSection.tsx:44` | 见 §6 兼容策略；**探测要改成逐字段判 `runs[0]`，不能用 `every`**（§6.3） | ⚠️ **部分**（`:44` 仍是 `every`，要改） |
| 7 | **派生指标前端现算** | `lib\gen-metrics.ts:53-56` | `secPerStep` / `mpixPerSec` / 占比**前端算**，**不要**等后端加字段 | ✅ 已有 |
| 8 | **空值显示** | `GenMetricsSection.tsx` | `null` → 显示 `—`（`msFormat` 已处理，`gen-metrics.ts:14`）；空串 → 显示 `—` 而非空白 | ✅ 已有（`:78` tier、`:81`/`:85` 耗时、`:90` seed） |

---

## 6. 兼容策略：前端先上、后端字段还没到

**前提**：前端必须能对着**旧版服务端**（只有 `cold` + 四段耗时）正常运行。
前端当前的类型已经是「新字段全部可选」（`studio\ui\src\api.ts:153-166`：`kind?` / `tier?` / `seed?` / `prompt?` / `processCold?` / `modelCold?` / `cacheHit?`，`durations.modelLoadMs?`），**基础是好的**。

### 6.1 三条规则

| # | 规则 | 具体做法 |
|---|---|---|
| **C1** | **前端读任何新字段前先判存在** | `typeof run.modelCold === 'boolean'`、`run.durations?.modelLoadMs != null`。**不得**用 `?? 0` 兜底 |
| **C2** | **字段缺失 = 显示 `—`，不是显示 0** | `null` / `undefined` / `''` 一律显示 `—`（或已有的空态文案）。**不得**显示成「0 ms」 |
| **C3** | **前端不推断服务端没给的结论** | 服务端没给 `cacheHit` → **当 `false` 之外的第三态**（未知），既不计入速度统计，也不显示「命中缓存」 |

### 6.2 各字段缺失时的**具体显示**（前端照这张表实现）

| 字段缺失 | 显示 | 行为 |
|---|---|---|
| `kind` 缺失 | 归入「出图」组 | **仅**为兼容旧服务端；新服务端一定有（§3.5） |
| `tier` 缺失或 `''` | 显示 `—` | 不影响分组 |
| `seed` 缺失或 `null` | 显示 `—` | **不得**显示「随机」——服务端没给就是没给 |
| `prompt` 缺失或 `''` | 显示 `—` | 不得显示空框 |
| `model` 缺失或 `''` | 该列整列不显示 | 不得显示「未知模型」 |
| `cfg` 缺失或 `null` | 显示 `—`（视频恒 `—`） | 视频本来就没有 cfg，**不得**报错 |
| `refFingerprint` 缺失或 `null` | 显示 `—` | 无参考图时正常就是 `—` |
| `processCold` 缺失 | 退回老的 `cold`（`gen-metrics.ts:30`） | 已有 |
| `modelCold` 缺失 | 退回 `processCold`，再退回 `cold`（`gen-metrics.ts:28-30`） | 已有 |
| `durations.modelLoadMs` 缺失 | 显示 `—`，并**标注「仅进程启动」** | 前端已有该标注（`GenMetricsSection.tsx:83` 的 `processOnly`） |
| `cacheHit` 缺失 | **当「未知」**：不显示「命中缓存」标签，也**不**显示「未命中」标签 | 不得默认显示「未命中」 |
| `state` 缺失 | 视为**不是**一次完成的生成 | 不计入速览 |

### 6.3 「这版后端给全了吗」的探测

前端已有探测（`GenMetricsSection.tsx:44`）：

```ts
const missing = runs.length > 0 && runs.every((one) => one.kind === undefined && one.seed === undefined && one.durations?.modelLoadMs === undefined);
```

**本契约要求把它升级为逐字段探测**（因为 `runs` 可能同时含有新旧两种记录）：
每个字段单独判「**最近一条**（`runs[0]`）有没有」，而不是 `every`。

**理由**：`recentRuns` 最多 50 条、**不持久化**（`moss.mjs:65`/`:791`），
重启后第一次跑出来的记录就是新格式的。用 `every` 会被**旧记录**拖成「这版没有新字段」。

---

## 7. 验收口径

### 7.1 后端开发：照这份能实现

> **做完这 5 条，就算 P0-1~P0-4 达标**（每条都能用一次真实运行验出来）：

1. **出图跑一次** → `runs[0]` 有 `kind:'image'`、`tier` ∈ 5 档或 `''`、`seed` 是 `[0,2³¹−1]` 的整数、`prompt` 非空、`size.width/height` 是数字、`steps` ∈ `[1,50]`。
2. 视频跑一次 → `runs[0]` 有 `kind:'video'`、`tier` ∈ `'quality'|'speed'`、`seed` 是整数。
3. **同 seed + 同提示词再跑一次** → `cacheHit===true` 且 `durations.samplingMs===null`；**且**这次**不**出现在速度统计里。
4. **停掉模型再生成** → `modelCold===true` 且 `durations.modelLoadMs` 是**数字**（不是 `null`），且 `modelLoadLine` 非空。
5. **ComfyUI 由用户自己启** → `modelCold===false` 且 `durations.modelLoadMs===null` 且 `modelLoadLine===''`（**量不到**，不是热跑）。

> 第 2 条里的 `cfg === null` 属 **P2-1 批次**的 `cfg` 字段（§5.1 第 8 行），**第一批不查这一项**。

### 7.2 前端开发：照这份能实现

> **做完这 4 条，就算 P0-1 的界面达标**：

1. 「设置 → 性能 → 生成实测」里，**出图与视频分行**（`kind` 分组），每行显示冷/热、搬权重耗时、采样、每步秒数、总耗时、seed、prompt。
2. **命中缓存的那行**明写「命中缓存，未重新生成」，**且不参与**冷/热速览与每步秒数。
3. **字段没到时显示 `—`，不显示 0**，不崩；逐字段探测「这版后端给全了吗」。
4. **「热跑」只认 `modelLoadMs !== null`**；`modelLoadMs===null` 的记录**不**被算成热跑。

### 7.3 双方共同的口径检查

- 一条记录里，**任何 `null` 都不许在前端变成 0**。
- 一条记录里，**任何 `''` 都不许在前端变成 undefined 或「undefined」字样**。
- `durations` 的六段里，**`modelLoadMs` 不得大于 `waitMs`**（它是子段）。若出现，说明打点或算法错了。

---

## 8. 已知边界与未决项

| # | 边界 / 未决 | 影响 | 归属 |
|---|---|---|---|
| **B1** | **ComfyUI 由用户自己启时，`modelCold`/`modelLoadMs` 量不到**（§3.2） | 「热跑/冷跑」在那种机器上不可信 | 已定口径：`modelLoadMs===null` 即「量不到」。**未决**：要不要让 Studio 改为自己托管 ComfyUI 以便测量——属产品决策 |
| **B2** | **出图 `size` 与实际渲染尺寸最多差 63 px**（§3.6） | 直接调 API 传非 64 倍数时 | 走正常路径无此问题；**未决**：要不要把记录改成工作流对齐后的尺寸 |
| **B3** | **`totalMs` 与各段之和不相等**（§2.3） | 占比会略小于 100% | 已定口径：分母统一用 `totalMs` |
| **B4** | **`runs` 不持久化，最多 50 条**（`moss.mjs:65`） | 重启即空 | P1-2 会改落盘；**本契约的字段形状不变** |
| **B5** | **`refFingerprint` 的算法未定**（§4.3） | 字段名已定，值怎么算归 P2-1 | P2-1 |
| **B6** | **`kind` 只有两值；P2-2 的 `'video-remote'` 不并入**（§4.5） | 远端 provider 暂不进这张表 | P2-2 需先改本契约 |
| **B7** | **视频没有 `cfg`**（视频工作流本来就没这个参数，`local-video-engines.mjs:403-413`） | `cfg` 对视频恒 `null` | 已定口径 |
| **B8** | **「模型」字段的取值**：出图是 provider 的 id（`'moss_image_int8'`），视频是**基座** id（`providers\local.mjs:56-60`） | 两者不是同一套命名空间 | **未决**：要不要再拆 `modelKind`/`modelId` 两个字段——**本契约先给单字段 `model`**，若 P2-1 要跨 provider 比较再拆 |
| **B9** | **「画布重新生成换 seed」的交互** | `docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:180` 提出，**本契约不管** | 前端交互，另议 |

---

## 9. 证据索引（全部为 2026-12-03 实读位置）

| 结论 | 位置 |
|---|---|
| 路由：`local-image` → `mossRoute`；`metrics` → `mossMetrics()` | `packages\openfilm\studio\server\server.mjs:410`；`packages\openfilm\studio\server\moss.mjs:1451`、`:796` |
| 顶层三键 + `cold`/`warm` 取法 | `moss.mjs:796-804`（`:801` cold、`:802` warm） |
| `RECENT_KEEP = 50`、不持久化、`unshift` | `moss.mjs:65`、`:791-792` |
| run 记录的全部字段与返回体 | `moss.mjs:764-783` |
| `durations` 六段的计算式 | `moss.mjs:747-756` |
| 六个时间戳的打点位置 | `moss.mjs:903`（出图 startedAt）、`:970`（出图 queuedAt）、`:986`/`:1001`（出图 samplingAt）、`:990`（出图 samplingEndAt）、`:1050`（出图 doneAt）、`:1159`（视频 startedAt）、`:1256`（视频 queuedAt）、`:1271`/`:1287`（视频 samplingAt）、`:1277`（视频 samplingEndAt）、`:1329`（视频 doneAt） |
| `modelLoadOf()` 与「量不到就是 null」 | `moss.mjs:700-710`；注释 `:696` |
| `MODEL_LOAD_MARK` 三种判据 + `Unloaded partially` 不算 | `moss.mjs:168`、`:166`；来源注释 `:161-165` |
| ComfyUI 实时 tail stdout/stderr | `moss.mjs:450-451`（`setEncoding` + `on('data')`）→ `:190-191` → `:177-187` |
| 用户自启 ComfyUI 时不 spawn → 收不到日志 | `moss.mjs:382-385` |
| `cacheHit` 判据 + `state==='done'` 前置 | `moss.mjs:757-762`、`:67`、`:722-730` |
| ComfyUI `execution_cached` 的来源 | `moss.mjs:716-717`（`execution.py:807`） |
| 采样节点号 出图 `'7'` / 视频 `'11'` | `moss.mjs:69`、`:84` |
| seed 的解析与记录（出图 / 视频） | `src\local-image-engines.mjs:105`、`:174`；`src\local-video-engines.mjs:353`、`:421`；`moss.mjs:947`、`:1087`、`:1240`、`:1358` |
| tier 的两套取值域 | `providers\local.mjs:54`、`:362`、`:386`、`:431`；`src\perf-profile.mjs:168`、`:185` |
| 出图 receipt / 视频 receipt 的字段清单 | `providers\local.mjs:369-371`、`:446-447`；基础形状 `providers\common.mjs:388-396` |
| 画布 `versions`（血缘载体）与 `parentId`（分组父节点，不是血缘） | `studio\ui\src\lib\canvas.ts:44`、`:520-521`、`:26-27`；`components\canvas\board.ts:36`（**是 `.ts` 不是 `.tsx`**） |
| 前端类型（新字段全可选） | `studio\ui\src\api.ts:144-171` |
| 前端纯函数与现状 | `studio\ui\src\lib\gen-metrics.ts:14`、`:22-24`、`:27-31`、`:34-36`、`:39-41`、`:44-57`、`:66-79` |
| 前端界面与「这版给全了吗」探测 | `studio\ui\src\components\settings\GenMetricsSection.tsx:44`（`every` 探测，**待改**）、`:60-64`、`:75`、`:83`、`:90`、`:93` |
| 实测依据（热态 84.1 s / 切换 160.7 s / 峰值 11,818 MiB / 命中缓存 30 ms） | `docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:139-153`、`:178` |
| P0-1~P0-4 / P1-1 / P1-2 / P1-3 / P2-1 / P2-2 的原文 | `docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:157-211` |
| §4.2 第 1 项「素材版本与血缘」 | `docs\plans\OPTIMIZATION-1.0.11-PLAN-2026-12-02.md:330` |

---

## 10. 口径裁决（架构师，2026-12-03）

本轮群里有三处「两处代码/说法自相矛盾」需要有人拍板。裁决如下，**以本节为准**。

### 10.1 视频档位与步数：三个说法打架 —— 裁「实现 + 实测」为准

| 说法 | 位置 | 内容 |
|---|---|---|
| A | `providers\local.mjs:95` `VIDEO_STEPS = { quality: 8, speed: 8 }` + `:91-94` 注释 | 「tier 不再影响步数，4 步实测出噪声、16 步发散，剪枝基座只稳在 8 步」 |
| B | `providers\local.mjs:102-104` JSDoc | 「`quality` = 8 (finest), `speed` = 4 (~half the sampling time)」 |
| C | `providers\local.test.mjs:8` | 断言 `videoStepsFor('speed') === 4`，且 `:9` 断言「两档必须不同」 |

**裁决：以 A（实现 + 2026-12-01 实测）为准，B 与 C 都是过期残留。**

理由：

1. A 带着**实测日期与现象**（4 步画面整片崩成纹理、16 步整支发散），是剪枝基座的真实边界；
   B/C 只是文档与断言，没有实测支撑。
2. 「快」在本地 H3 上**靠尺寸与帧数实现**（`local.mjs:383-389`：speed 长边 320、quality 长边 480），
   不是靠少采样步数。**步数恒为 8**。
3. C 的两条断言（`speed===4`、`两档必须不同`）与 A 直接矛盾，且 `local.test.mjs:12-18` 第二条
   还断言「显式 0 步返回 0」，而实现 `Math.max(1, ...)` 会夹到 1 —— **整份测试文件是按旧行为写的**。

**处置（不在本批范围内，但必须有人认领）**：

- 该文件属于 **H3 视频档位批次**（不在第一批指标线的文件范围），**不由后端开发在本批里顺手改**，
  否则会踩到并行会话的改动。
- **要改的是**：① `local.mjs:102-104` 的 JSDoc 改成「两档都是 8 步，档位只改尺寸」；
  ② `local.test.mjs` 的断言改成「两档步数相同 = 8」「显式步数夹在 `[1, MAX_VIDEO_STEPS]`」。
- **要留档的是**：上面三条理由照抄进那批的文档，别只改代码不留原因。

### 10.2 openrouter 报错文案 vs 断言 —— 裁「文案」为准，断言该跟着改

| 说法 | 位置 | 内容 |
|---|---|---|
| A | `providers\openrouter.mjs:138`（工作区已改） | `--audio: a clip whose lips follow a recording word for word is not made here. …`（**去掉了 fal 的点名**） |
| B | `providers\openrouter.test.mjs:209` | 仍断言 `/fal's \(OmniHuman, Kling Avatar\)/` |

**裁决：以 A（文案）为准，B 这条断言过期，应改。**

理由：口径 v7 是「上游外链全线移除、界面不出现上游/他方品牌词」。
`fal` 是**他方服务商品牌**，出现在用户可见的报错里属于同类问题，
改成中性表述（「这里做不了这种片子」）是正确方向，**不该为了迁就旧断言把点名加回去**。

**处置**：`openrouter.test.mjs:188`（用例标题里也有 `fal's`）与 `:209` 的断言改写为
「报错文案里**不出现** `fal` / `OmniHuman` / `Kling Avatar` 任一品牌词」。
**这是断言改文案，不是文案改断言。**

### 10.3 typecheck 的 23 处红：分布要更正，归属要分清

后端开发报的分布是「`src\local-video-engines.mjs` 10、`studio\server\moss.mjs` 8、`providers\local.mjs` 5」。
**架构师本机实跑（`tsc -p studio/server --noEmit`）的实况是 14 处，分布不同**：

| 文件 | 处数 | 归属 |
|---|---|---|
| `packages\openfilm\src\local-video-engines.mjs` | 10 | **H3 视频档位批次**（`maxSide`/`scheme`/`base`/`accel`/`loraStrength`/`contextWindow`/`contextOverlap` 等属性在 `{}` 上取） |
| `packages\openfilm\studio\server\providers\local.mjs` | 4 | 同上（`base` 字段类型不在 `ModelSpec` 里 → `:82`/`:154`/`:261`/`:262`） |
| `packages\openfilm\studio\server\moss.mjs` | **0** | ✅ `moss.mjs` 现在是干净的 |

- **`moss.mjs` 的 8 处已不存在**（后端自己那批改完即清零）——报告口径已过期，以实跑为准。
- 这 14 处**与第一批指标线无关**（指标线只碰 `moss.mjs` 与 `get.mjs`），**不进第一批验收**；
  但**它们是 typecheck 硬红**，随 H3 批次一并清零，不得长期挂着。

### 10.4 画布视频 seed：已闭环，前端不用再等

后端已在 `studio\server\get.mjs:145` 给 `video` 加了 `--seed`（0..2147483647，与 image 同形），
`providers\local.mjs:435` 已把 `args.seed` 透传给 `generateVideo`，
前端 `studio\ui\src\lib\canvas.ts:80` 的 `SEED_KINDS` 也已含 `'video'`。
**P0-4「画布换 seed」现在出图 / 音效 / 音乐 / 视频四类都通了**，前端无需再等后端。
