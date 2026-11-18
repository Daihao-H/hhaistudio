# HHAIStudio 阶段2 · 服务解耦技术方案（自建账号 / 余额 / 模型网关）

> 阶段：阶段2 子项「服务解耦」
> 负责人：架构师（bot_3feb9e0dcb66）
> 日期：2026-11-16
> **状态：暂缓** —— 业务方 2026-11-16 决定先不做自建服务和账号；本文仅作将来重启解耦时的参考起点，当前不作为执行依据（2026-11-16 之前的结论按当时口径有效）
> **暂缓决定**：业务方决定「**先不做自建服务和账号，保留端口，以后再说**」→ 阶段2「服务解耦」子项**暂不立项、不排期、不派工**；架构师不再推进本文的 WBS 与里程碑，不再细化实施任务。
> **业务方预留决策（2026-11-16 已表态，将来重启时沿用）**：① 边界与契约以 **§2–§5** 为准（§2 是唯一的边界定义）② 账号与上游**不互通**、用户需**重新注册** ③ 服务正式名称届时另行拍板、**不得自拟** ④ 过渡期是否点名服务方届时再议 ⑤ 人日口径 L0 4 / L1 9 / L2 34–47
> ⚠️ **显式提示 —— §2 边界定义的口径勘误（重要）**：旧口径「**3 个 HTTP 契约 + 2 个环境变量**」**已全部作废**；§2 按源码实测订正为 **契约表 C1–C10 ＝ 6 个 HTTP 端点 + 1 个授权页 + 3 个地址变量**（§2.1 的 3 处勘误 + 3 项补充）。将来重启解耦时，**§2 是唯一的边界定义**，**不要按旧口径的端点/变量数量实施**。
> ⚠️ **不随暂缓搁置的部分**：**§13（安装器身份隔离）及其发布前检查清单属发布流程，与服务解耦无关，不因暂缓而搁置** → 已落为 `docs/RELEASE-CHECKLIST.md`，本轮即执行。其绝大部分已在阶段1 落地（appId 已与 flavor 同源，端口已避开上游）；§13.7 仍列的 4 项（ShipIt 递归签名顺序、旧 appId 清理、Windows 安装包签名、product.official.json 残留）**待发布前闭环**。
> 决策依据（历史）：曾于 2026-11-16 拍板 **Q1 = 解耦**、**Q4 = 完全隔离到 `~\.hhai-studio`（含素材库路径）** —— 该拍板已由上述「暂缓」决定取代。权威口径 = `docs/brand-scope/BRANDING-SCOPE.md`（**已到 v6**：写入暂缓决定，且 §4.2 已按架构师实测**重写边界表为 C1–C10**）；`docs/BRANDING-SCOPE.md` 只是指向页，不是依据。
> 白标化现状：用户可见 "OpenFilm" 105 处已清零（Studio UI 5 语言×14 + chat 5 语言×7）；但解耦落地前，这些词条指向的仍是**上游的服务与账号体系** → 过渡期策略见 §8
> 关联文档：`docs/brand-scope/BRANDING-SCOPE.md`（权威口径 **v6**）、`docs/PHASE2-RELEASE-ISOLATION-REVIEW.md`（隔离评审）、`docs/ARCH-REVIEW-2026-11-16.md`（契约勘误）、`docs/RELEASE-CHECKLIST.md`（**发布前检查清单，随暂缓不搁置**）
> 工程约束：本机无全局 pnpm / 无 corepack → `npx --yes pnpm@9.15.9`；PowerShell 5.1 不支持 `&&` 与 `||`；不改 `qa\stage1\` 下文件

> ⚠️ **命名口径**：本方案一律使用占位名 **「HHAIStudio 账号 / HHAIStudio 服务」**。正式服务名、账号名、域名、套餐名**尚未拍板**（见 §12 开放项 O1），**不得自行定名**。实现时请用配置项承载名称，不要把占位名写死进代码与文案。

---

## 0. 结论摘要

1. **解耦在技术上成立，且前端改动可以压到接近零**，但「零改动」有三个硬前提（§6），其中最容易被忽略的是：**模型 id 被客户端硬编码**。
2. **第 4 节口径的契约数量偏少**：实测是 **6 个 HTTP 端点 + 1 个授权页 + 3 个地址变量**（§2），漏掉的 `/v1/media/*`（媒体生成）恰是工作量最大的一块，**不能当 P2**。
3. **最小可行架构 = 一个网关 + 三个上游适配器**：鉴权/账号、模型目录与推理、媒体任务。向量检索与社区素材库可独立排期，但社区素材库有**严格 schema**，不满足会被静默丢弃。
4. **余额没有查询接口** —— 前端靠**错误语义**识别「余额不足」并给出充值链接（§5.3）。网关必须复刻这套状态码与文案模式，否则充值引导整条链路消失。
5. **降级设计**：网关做双活与 failover（唯一入口、可秒级回滚），客户端做 BYOK 降级可见性；**本地模型兜底不做**（成本最高、价值最低）。风险量化见 §10。
6. **依赖顺序**（§12）：先做隔离与地址可配 → 再做网关最小闭环 → ② 内部标识统一**排在其后**（文件重叠多）。
7. **过渡期的诚实性（新增）**：白标化把「应用品牌」与「服务主体」合并成了同一个词，界面说的「HHAIStudio 账号 / 余额 / 服务」实际在上游。推荐把主体词**参数化**（≈51 处，一次改到位），过渡期用配置值渲染，自建上线后**零二次改词**（§8）。
8. **安装器身份隔离是发布前置项（新增）**：appId 仍是上游的（`release.mjs:191`）→ 与上游共用 Windows 卸载项、macOS 同 CFBundleIdentifier，且与运行时 AUMID 不一致（Windows 通知失效）。列为阶段2 发布阻断项，回归清单 16 项（§13）。
9. **当前状态（2026-11-16 最新）**：服务解耦子项**暂缓**（业务方：「先不做自建服务和账号，保留端口，以后再说」）→ 本文降级为**参考材料**，不作为执行依据。将来重启时沿用 §2–§5 的边界与契约规格、**账号与上游不互通 + 用户重新注册**、**服务正式名称届时另拍不得自拟**、人日口径 L0 4 / L1 9 / L2 34–47。

---

## 1. 目标架构

### 1.1 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 桌面端 HHAIStudio（Electron）                                     │
│  · Studio 服务（packages/openfilm/studio）  ← 只认一个 base     │
│  · 内置 agent（openfilm agent）/ BYOK agent                     │
│  · CLI（openfilm 命令）、agents 的 openfilm 命令                │
└───────────────┬──────────────────────────────────────────────┘
                │ HTTPS，仅两个入口变量
                │ OPENFILM_API_URL / OPENFILM_LIBRARY_URL
                ▼
┌──────────────────────────────────────────────────────────────┐
│ 自建网关（HHAIStudio Service）                                    │
│  ┌────────────┬──────────────┬───────────────┬─────────────┐ │
│  │ 鉴权/账号   │ 模型目录+推理  │ 媒体任务        │ 素材检索     │ │
│  │ key 签发   │ OpenRouter   │ 202+轮询      │ 向量         │ │
│  │ 余额/套餐  │ 线格式       │ base64 载荷   │             │ │
│  └────────────┴──────────────┴───────────────┴─────────────┘ │
│         │ 内部路由（按账号分组：自建 / 上游 / 故障转移）           │
└─────────┼────────────────────────────────────────────────────┘
          ▼
   上游模型厂商 / 上游 OpenFilm 服务 / 自建素材库 / 自建社区素材库
```

**关键架构选择**：**客户端只认自建网关一个 base**，不在客户端做多地址轮询。理由：key 与上游地址一一对应才安全（§4.3），客户端做 failover 必然把 A 家的 key 发给 B 家。灰度与回滚因此在网关侧完成，秒级生效（§7.2）。

### 1.2 四条主数据流

| 流 | 路径 | 触发点 | 失败时的现有行为 |
|---|---|---|---|
| **D1 账号** | 浏览器授权页 → 本机 `127.0.0.1:<port>/callback` → `POST {base}/api/connect/token` → key 存 `~\.hhai-studio\providers.json` | Settings → Services → 连接 | 抛「Sign in to … in Settings」（`openfilm-agent.mjs:156`） |
| **D2 目录 + 推理** | `GET {base}/v1/agent/models` → Pi 以 `baseUrl={base}/v1/agent` 调 `POST {base}/v1/agent/chat/completions` | 每次会话开始 / 每 5 分钟刷新 | 目录失败 → agent 不可用（`openfilm-agent.mjs:105-108`） |
| **D3 媒体** | `GET {base}/v1/media/models` → `POST {base}/v1/media/run` → `GET {base}/v1/media/run?key=` 轮询 | 配音 / 音乐 / 音效 / 图片 / 视频 | 保留上次目录（`providers/openfilm.mjs:113-115`），用户看到的"没有模型" |
| **D4 检索** | `POST {base}/v1/library/search` → 与关键词检索按倒数排名融合 | 素材搜索框 | 超时/失败 → **仅关键词检索**（`library-semantic.mjs:87-89`），用户无感 |

---

## 2. 契约清单（实测，勘误第 4 节）

> **口径版本说明（当前状态：暂缓）**：本节的边界定义按**源码实测**订正（3 处勘误 + 3 项补充），**契约内容本身有效、保留不动**，是**将来重启解耦时唯一的边界定义** —— 契约表 C1–C10 ＝ **6 个 HTTP 端点 + 1 个授权页 + 3 个地址变量**（逐条见 §2.2）。
> ⚠️ **该子项现为暂缓**：业务方 2026-11-16 决定「先不做自建服务和账号，保留端口，以后再说」→ Q1/Q2/Q4 全部暂缓，阶段2「服务解耦」**不立项、不排期、不派工**；**本节不是当前执行依据**。将来重启时以本节的实测边界为准 —— 旧版本口径里的端点与变量数量**均已作废**，不要按任何更早版本的契约数量实施，以 §2.1 的勘误与 §2.2 的契约表为准。

`base` = `serviceUrl('API', 'https://openfilm.dev')`（`providers/common.mjs:12-13`，可用 `OPENFILM_API_URL` 覆盖）。

### 2.1 与口径第 4 节的差异（**3 处勘误 + 3 项补充**）

| # | 口径第 4 节 | 实测 | 依据 |
|---|---|---|---|
| 勘误 1 | `GET {base}/models` | 实际是 **`GET {base}/v1/agent/models`**（`account.baseUrl` 已含 `/v1/agent`） | `account.mjs:20`、`openfilm-agent.mjs:97`、`account.test.mjs:40` |
| 勘误 2 | `GET {base}/v1/agent` = 账号 key 签发 | **没有任何代码 GET 这个路径**；`account.mjs:42` 只拼 base。签发是 `POST {base}/api/connect/token` | `sign-in.mjs:72` |
| 勘误 3 | 只有 2 个地址变量 | 实际 **3 个**：`OPENFILM_API_URL`、`OPENFILM_LIBRARY_URL`、**`OPENFILM_COMMUNITY_LIBRARY_URL`**（优先级高于第 2 个） | `community-library.mjs:17` |
| 补充 1 | — | **媒体契约**：`GET {base}/v1/media/models` + `POST/GET {base}/v1/media/run` | `providers/openfilm.mjs:108,134,141` |
| 补充 2 | — | **账号网页**：`GET {base}/account/connect`（授权页）与 `GET {base}/account`（充值 / 密钥页） | `providers/openfilm.mjs:92,99-101` |
| 补充 3 | — | **社区素材库**：`GET {libraryBase}/community/v1/catalog.json` + `GET {libraryBase}/community/v1/blobs/{sha256}` | `community-library.mjs:96,138` |

> **读法**：上表左列是**已被勘误的更早版本口径**，仅作对照留痕，**不得据以实施**；当前唯一有效的边界是右列的实测值与 §2.2 的契约表 C1–C10（6 端点 + 1 授权页 + 3 地址变量）。

### 2.2 完整契约表

| # | 契约 | 方法 / 路径 | 鉴权 | 关键语义 |
|---|---|---|---|---|
| C1 | 授权页 | `GET {base}/account/connect?port&state&challenge&device` | 无 | PKCE S256；登录后 302 到 `http://127.0.0.1:<port>/callback?code&state` |
| C2 | 换 key | `POST {base}/api/connect/token` body `{code, verifier}` | 无 | 200 `{token, email?}`；失败 `{message?}` |
| C3 | 吊销 key | `POST {base}/api/connect/revoke` | `Bearer <key>` | 尽力而为，失败不阻塞 |
| C4 | 模型目录 | `GET {base}/v1/agent/models` | `Bearer <key>` | OpenRouter 线格式（§3.2） |
| C5 | 推理 | `POST {base}/v1/agent/chat/completions` | `Bearer <key>` | OpenRouter 线格式；流式、工具调用、思考等级 |
| C6 | 媒体目录 | `GET {base}/v1/media/models` | 无（`providers/openfilm.mjs:108` 无 header） | `{models: {tts:[], sfx:[], music:[], image:[], video:[], ...}}`，每项 `{id, name, spec?}`，id 形如 `elevenlabs/eleven_v4` |
| C7 | 媒体任务 | `POST {base}/v1/media/run` body `{verb, model?, args, inputs:[{path,base64}]}`；header `idempotency-key`、`prefer: respond-async` | `Bearer <key>` | 202 → 轮询 `GET {base}/v1/media/run?key=<idempotency-key>` → 200 `{files:[{path,base64}], index?, receipt?}` |
| C8 | 素材检索 | `POST {base}/v1/library/search` body `{text, cat, limit}` | **无** | `{found: [[id, score], ...]}`；2.5s 超时即降级 |
| C9 | 社区素材库 | `GET {libraryBase}/community/v1/catalog.json`、`GET {libraryBase}/community/v1/blobs/{sha256}` | 无 | catalog ≤ 2MB、items ≤ 1000；blob ≤ 8MB 且校验 sha256 |
| C10 | 账号 / 充值页 | `GET {base}/account` | 浏览器会话 | `billingUrl` 与 `keysUrl` 都指向这里（`providers/openfilm.mjs:99-100`），前端用它给"去充值"链接 |

---

## 3. 契约规格（网关实现依据）

### 3.1 C1–C3：账号 key 签发（PKCE）

客户端流程（`sign-in.mjs:55-98`，不可改）：

1. 客户端起一个 `127.0.0.1` 临时监听，生成 `verifier` / `challenge`（S256）/ `state`；
2. 打开浏览器到 `{base}/account/connect?port=<p>&state=<s>&challenge=<c>&device=<计算机名>`；
3. 用户登录并同意 → 服务端 302 到 `http://127.0.0.1:<p>/callback?code=<code>&state=<s>`；
4. 客户端 POST `{base}/api/connect/token` `{code, verifier}` → `{token, email}`；
5. 客户端把 token 存入 `~\.hhai-studio\providers.json`（`keys.mjs:37`），并以 `Bearer <key>` 使用。

**网关必须满足**：

| 约束 | 说明 |
|---|---|
| token **必须以 `ofk_` 开头** | `providers/openfilm.mjs:126` `checkKey()` 硬校验，否则 Settings → Services 直接拒绝该 key |
| token 形状 = `ofk_<随机>` | 与上游同构，`providers.json` 可直接复用 |
| `POST /api/connect/token` 响应体字段名 | `{token, email?}`（`sign-in.mjs:76-78`） |
| 授权页必须支持 `port` / `state` / `challenge` / `device` 四个 query | `sign-in.mjs:97` |
| 授权页必须 302 到 `127.0.0.1:<port>/callback`，并回传 `code` 与 `state` | `sign-in.mjs:66-70` |
| 一台机器一个 key（设备级） | `sign-in.mjs:43-47` 用计算机名做 key 标签；`OPENFILM_ACCOUNT_DEVICE` 仅非 release flavor 追加（`main.mjs:564`） |

### 3.2 C4：模型目录 —— **本方案最硬的约束**

客户端解析逻辑（`openfilm-agent.mjs:11-28`）：

```js
const models = (Array.isArray(body?.data) ? body.data : []).flatMap((m) => {
  ...
  return [{ id: m.id, model: m.id, name: typeof m.name === 'string' ? m.name : m.id,
    api: 'openai-completions', baseUrl, keyEnv: 'OPENFILM_ACCOUNT_KEY', levels, effort,
    context: contextLength(m.context_length) ?? 128_000, compat: {...} }];
});
return { models, model: models.some((m) => m.id === body?.default) ? body.default : models[0]?.id };
```

**响应体必须满足**：

| 字段 | 类型 | 说明 |
|---|---|---|
| `data` | 数组 | 每个元素 `{id, name?, efforts?, default_effort?, context_length?}` |
| `id` | string | **必须在 `apps/desktop/src/openfilm-models.mjs` 的 7 个硬编码 id 之内** |
| `efforts` | string[] | `'on'` 映射为 high，`'off'` 映射为 off（`:17-18`） |
| `default_effort` | string | 必须在该模型 `efforts` 内，否则回落到 `levels[0]` |
| `context_length` | number | 客户端只接受 32_000–10_000_000（`pi-config.mjs:101-103`），否则按 128k |
| `default` | string | 默认模型 id；不在目录里则回落到第一个 |

**⚠️ 硬编码 id 约束（最容易踩的坑）**：`openfilm-models.mjs:2-10` 固定了 7 个 id：

```
anthropic/claude-opus-5.5 / anthropic/claude-sonnet-5.5 / anthropic/claude-haiku-5.5
openai/gpt-6.1-sol / openai/gpt-6.1-terra / openai/gpt-6-luna
deepseek/deepseek-v4.1-flash-1017
```

`orderedModels()`（`:22-29`）**只保留这个列表里的 id，未知 id 一律丢弃**；`modelPreferences()`（`:13-19`）也按它过滤偏好。
→ **网关返回一个新 id（如 `openai/gpt-6.2-x`），前端一个模型都不显示，且不报错。**

**两条出路**：
- **A（推荐，保零改动）**：网关沿用这 7 个 id 作为对外 id，内部映射到自建或上游的真实模型。新增模型时要同步改 `openfilm-models.mjs`（这会破坏"零改动"，需在 §6 例外清单里登记）。
- **B（放开）**：改 `openfilm-models.mjs` 为"目录驱动 + 偏好按 id 持久化"，同时处理旧偏好的迁移（未知 id 丢弃逻辑 `:15` 会在升级时把用户隐藏/排序的设置清空）。

### 3.3 C5：推理 —— 工作量最大的一块

`openfilm-agent.mjs:20-24` 给 Pi 的 compat 已经把线格式钉死：

```js
compat: { supportsDeveloperRole: false, supportsStore: false, supportsUsageInStreaming: true,
  maxTokensField: 'max_tokens', thinkingFormat: 'openrouter', sendSessionAffinityHeaders: true,
  sessionAffinityFormat: 'openrouter' }
```

→ 网关的推理端点必须实现 **OpenRouter 的 chat/completions 线格式**：流式 SSE、`max_tokens` 字段名、思考内容格式、session affinity 头、tool calling 往返。

> **待验证项**：客户端拼出的精确路径是 `POST {base}/v1/agent/chat/completions`（由 Pi 的 `api: 'openai-completions'` 追加）。**落地前必须抓一次真实请求确认 URL 与请求体形状**（一次 dev 构建 + 一次真实对话的抓包），不要照推断实现。

### 3.4 C6–C7：媒体任务

- 目录：`GET {base}/v1/media/models` → `{models: {<verb>: [{id, name, spec?}]}}`；`spec` 由 provider 侧补（`providers/openfilm.mjs:41-52`），来自 `RUNS` 里的厂商模型表 → **自建网关必须自己维护这份 spec 表**（否则 Studio 无法给模型补参数说明）。
- 任务：`POST {base}/v1/media/run` 带 `idempotency-key` 与 `prefer: respond-async` → 202 → 轮询 → 200，`files[].base64` 内联返回。
- 缺 `model` 时由服务端用默认（`providers/openfilm.mjs:133`）。
- 错误：402 / 余额文案 → 前端识别为余额不足（§5.3）。

### 3.5 C8：素材检索

- 请求体 `{text, cat, limit}`（`limit` 默认 50）；响应 `{found: [[id, score], ...]}`，`found` 必须是「每项为 `[string, number]` 的数组」，否则客户端判为无效（`library-semantic.mjs:82-83`）。
- **无鉴权** → 网关侧建议匿名 + 限流 + 缓存（同一 query 2.5s 内）。
- 超时 2.5s（`SEARCH_TIMEOUT_MS`）→ 客户端直接降级。**网关 P99 必须 < 2s**，否则检索体验等于没有。

### 3.6 C9：社区素材库（严格 schema，不满足会被静默丢弃）

`community-library.mjs:51-84` 的 `decode()` 是硬校验，任一条不满足 → 抛错 → 被 `:103` 的 catch 吞掉 → **保留内置 catalog，用户看不到社区素材，且没有任何报错**。

catalog.json 必须满足：

| 字段 | 约束 |
|---|---|
| `version` | 必须为 `1` |
| `items` | 数组，≤ 1000 |
| `items[].id` | 必须匹配 `^(sound|music|transition|effect)/[a-z0-9]+(-[a-z0-9]+)*$` |
| `items[].revision` | 必须是 64 位小写 hex |
| `items[].version` | ≥ 1 的整数 |
| `items[].by` | `^[a-zA-Z0-9-]{1,39}$` |
| `items[].name` | 必须含 `en / zh-CN / ja / ko / es` 五语言，各 ≤ 60 字且非空 |
| `items[].about` | ≤ 300 字；`tags` ≤ 12 个 |
| `items[].durationMs` | 1–3_600_000 的整数 |
| `items[].files` | **必须精确匹配**：音频 → `[<name>.m4a 或 <name>.mp3, waves/<name>.png]`；非音频 → `[saved.json, files/overlay.html, poster.jpg, preview.mp4]` |

blob 寻址：`GET {base}/community/v1/blobs/{sha256}`，≤ 8MB，客户端校验 sha256 与字节数。

### 3.7 C10 与余额语义（见 §5.3）

`{base}/account` 必须是 HTTPS 页面（前端对充值链接做 `^https:\/\//` 校验：`chat/src/lib/balance.ts:15`）。

---

## 4. 鉴权与密钥模型

### 4.1 客户端侧（尽量不改）

- key 存 `~\.hhai-studio\providers.json`（`keys.mjs:37`），随 Studio home 隔离；
- 使用方式：`authorization: Bearer <key>`（`account.mjs:21`、`openfilm-agent.mjs:98`、`providers/openfilm.mjs:130`）；
- 目录校验与推理共用同一个 key 与同一个缓存（`account.mjs:14-34` 缓存 5 分钟 / 失败 30 秒）。

### 4.2 网关侧（新增）

| 实体 | 关键字段 | 说明 |
|---|---|---|
| `account` | `id`、`email`、`status`、`plan`、`created_at` | 一个自然人一个账号 |
| `device_key` | `key_hash`（存 hash，不存明文）、`account_id`、`device_label`、`scopes`、`revoked_at`、`last_used_at` | 一台机器一个 key（沿用上游的设备级模型），`key` 明文只在签发时返回一次 |
| `wallet` | `account_id`、`balance_minor`、`currency`、`reserved_minor` | 余额以最小单位整数存，避免浮点 |
| `usage_ledger` | `account_id`、`key_id`、`model`、`verb`、`tokens_in/out`、`cost_minor`、`request_id`、`created_at` | 计费与对账；`request_id` 幂等 |
| `plan` | `code`、`name`、`features[]`、`monthly_credit_minor`、`rate_limits` | 套餐；`features` 决定「余额不足」vs「套餐不支持」两种错误 |
| `model` | `public_id`（必须 ∈ §3.2 的 7 个 id）、`upstream_model`、`vendor`、`enabled`、`efforts[]`、`default_effort`、`context_length` | 对外 id 与内部真实模型的映射 |
| `media_run` | `idempotency_key`、`account_id`、`verb`、`model`、`status`、`result_files`、`created_at` | 媒体任务；`idempotency_key` 唯一索引 → 重发不重复计费 |

### 4.3 为什么 failover 必须在网关

客户端持有的是「服务 A 的 key」。若客户端在 A 失败后直接改指 B，B 会收到一把不属于它的 key → 鉴权失败、计费错账、还有把 key 发到不该去的地方的安全风险（`providers/common.mjs:91-96` `ownAddress()` 的同源校验正是防这个）。
→ **客户端只认一个 base；网关内部按 key 绑定决定走上游还是自建**。

---

## 5. 账号 / 余额：必须被复刻的字段与语义

### 5.1 前端实际消费什么

| 消费点 | 数据形状 | 来源 |
|---|---|---|
| `desktopAccount()` 返回值 | `{key, email, baseUrl, connection:{status,catalog,error}, signingIn, error}` | `account.mjs:38-51` |
| agent 状态 | `{status: 'sign-in'\|'checking'\|'ready'\|'unavailable'\|'waiting', account?:{method:'other',email}, error?, signOut, openfilm:{...}}` | `openfilm-agent.mjs:57-69` |
| 账号错误判定 | **从错误文案正则匹配**：未登录 / token 过期 / 401 / 403 / 鉴权失败 | `chat/src/lib/account-trouble.ts:9-21` |
| 余额不足 | **`{balance:{provider, url}}`**，url 必须是 https | `chat/src/lib/balance.ts:6,15` |

### 5.2 关键结论：**没有余额查询接口**

全仓库没有「查询余额」的 API。余额是**错误驱动的**：`outOfBalance(status, text)`（`providers/common.mjs:52-58`）+ `pi-config.mjs:260` 的正则。

### 5.3 余额语义的复刻清单（网关必须照做）

| 场景 | 网关应返回 | 客户端表现 |
|---|---|---|
| 余额不足 | **HTTP 402**（首选），或正文含 `insufficient_quota` / `insufficient_credits` / `insufficient_balance` / `exhausted balance` / `credit balance is too low` / `credits are depleted` / `exceeded balance` | 弹「{provider}：余额不足」+ 充值链接（`i18n zh-CN.ts:2352-2353`） |
| key 花费上限 | 正文含 `key limit exceeded` | 「这个 key 达到花费上限」+ 去 keysUrl（`common.mjs:68,75`；`get.mjs:364-366`） |
| 套餐不支持 | 402 + `paid_plan_required` / `subscription_required` / `feature_not_available` | 「需要付费套餐」而不是「余额不足」（`common.mjs:43,33`） |
| 限流（**不是**余额问题） | 429 + `rate limit` / `too many requests` | 普通错误，**不得**触发充值引导（`pi-config.mjs:71-72` 是反例断言） |
| 鉴权失效 | 401 / 403，或正文含 `not signed in` / `invalid api key` / `unauthorized` | 触发"切换账号"引导（`account-trouble.ts:9-21`） |

**复刻方式**：网关自己实现 `outOfBalance` 的同一张判定表（照抄 `providers/common.mjs:52-58` + `pi-config.mjs:260`），**不要**在网关把 429 也转成 402。

### 5.4 「provider 显示名」必须可配（从硬编码改为配置）

`providers/openfilm.mjs:23` 的 `const NAME = 'HHAIStudio'` 会进入所有服务端错误文案（如 "HHAIStudio doesn't have enough balance"）。白标化已把它从 `'OpenFilm'` 改成 `'HHAIStudio'`（2026-11-16 12:10 核对），**但它仍是硬编码**。

过渡期的问题（详见 §8.1）：这句话在事实上**不准确**——余额与账号属于上游，却由本应用署名。自建服务上线后，同一句式又需要改成自建服务名 → 硬编码会逼出**第二次改词**。

→ 引入服务名配置（`OPENFILM_SERVICE_NAME` 或等价），**服务端与客户端读同一份**；文案模板用 `{service}` 占位（§8.5）。配置缺失时**不得**回退到硬编码的 'HHAIStudio'。
→ 同时 `billingUrl` / `keysUrl`（`providers/openfilm.mjs:99-100`）必须指向自建的 `{base}/account`。

---

## 6. 「前端零改动」的成立条件（逐条）

| # | 契约 / 行为 | 返回结构必须保持 | 依据 |
|---|---|---|---|
| Z1 | 模型目录 | `GET {base}/v1/agent/models` → `{data:[{id,name?,efforts?,default_effort?,context_length?}], default?}`；**且 id ∈ 那 7 个** | `openfilm-agent.mjs:13-27`、`openfilm-models.mjs:22-29` |
| Z2 | 推理 | OpenRouter 线格式：`max_tokens` 字段、`thinkingFormat: openrouter`、session affinity 头、tool calling 往返、流式 SSE | `openfilm-agent.mjs:22-24` |
| Z3 | 签发 | `POST {base}/api/connect/token` 请求体 `{code, verifier}`、响应 `{token, email?}`；token 以 `ofk_` 开头；授权页四参 + 302 到 `/callback` | `sign-in.mjs:66-78`、`openfilm.mjs:126` |
| Z4 | 吊销 | `POST {base}/api/connect/revoke`，`Bearer` 头 | `sign-in.mjs:102` |
| Z5 | 账号对象 | `desktopAccount()` 的 `{key, email, baseUrl, connection, signingIn, error}` 与 agent 的 `state()` 形状 | `account.mjs:44-51`、`openfilm-agent.mjs:57-69` |
| Z6 | 余额 / 套餐 / 限流错误 | §5.3 的状态码 + 文案模式（**不新增余额查询接口**） | `common.mjs:52-58`、`pi-config.mjs:260` |
| Z7 | 充值 / 密钥页 | `{base}/account` 可打开且为 HTTPS | `openfilm.mjs:99-100`、`balance.ts:15` |
| Z8 | 素材检索 | `POST {base}/v1/library/search` 请求体 `{text,cat,limit}`、响应 `{found:[[id,score]]}`；2.5s 内返回或直接失败 | `library-semantic.mjs:77-83` |
| Z9 | 媒体 | `/v1/media/models` 的 `{models:{verb:[{id,name,spec?}]}}` 与 `/v1/media/run` 的 202→轮询→base64 载荷 | `openfilm.mjs:108-143` |
| Z10 | 社区素材库 | `catalog.json` 严格 schema + `blobs/{sha256}` 寻址 | `community-library.mjs:51-84,96,138` |
| Z11 | 部署变量名 | `OPENFILM_API_URL` / `OPENFILM_LIBRARY_URL` / `OPENFILM_COMMUNITY_LIBRARY_URL` 不改名 | `common.mjs:12`、`community-library.mjs:17` |
| Z12 | 内部标识 | provider id `openfilm`、i18n key 名、`OPENFILM_ACCOUNT_KEY` 等 env 名不动 | 口径 v3 §② |

### 6.1 零改动**不成立**的两个例外（必须登记为改动项）

| # | 例外 | 原因 | 建议改法 | 代价 |
|---|---|---|---|---|
| **E1** | **服务地址的配置来源** | `main.mjs:574`、`main.mjs:719` 只在**环境变量存在时**透传 `OPENFILM_API_URL`；否则回落 `https://openfilm.dev`。安装版用户从开始菜单启动时**没有环境变量** → 永远指向上游 | 把 base 提升为**应用内持久化设置**（Settings → Services 填「服务地址」）或安装期写入 `userData` 配置；env 仍作为部署覆盖项 | 1 处 UI + 1 处存储读写；**这是「零改动」的最大现实阻碍** |
| **E2** | **模型目录的硬编码 id** | 新模型 id 不在 `openfilm-models.mjs` 的 7 个里 → 静默不显示 | 短期沿用 7 个 id；中期改成目录驱动并迁移用户偏好（`openfilm-models.mjs:13-19` 的过滤会清掉未知 id 的偏好） | 改 1 个文件 + 偏好迁移 |

**其余全部可零改动**（C1–C10 全部在服务端侧）。

---

## 7. 部署与迁移路径

### 7.1 切换点在哪

客户端读 base 的唯一入口是 `serviceUrl()`（`providers/common.mjs:12-13`）→ `OPENFILM_API_URL`。而这个变量**由桌面端从自己的环境变量透传**（`main.mjs:574` 给 Studio、`main.mjs:719` 给 agent 的 CLI）。

→ **切换开关在部署环境（安装器 / MDM / 组策略 / 启动脚本），不在代码。**

### 7.2 灰度与回滚（推荐：网关侧分流）

| 阶段 | 做法 | 回滚 |
|---|---|---|
| **G0 双轨（只读）** | 网关按 key 分流：一部分 key 代理上游（透传 Authorization），一部分走自建；**客户端只指向网关** | 网关改配置，秒级 |
| **G1 小流量** | 按账号分组（如内部 5%）切自建；网关保留"一键全量回上游"开关 | 秒级 |
| **G2 全量自建** | 全部 key 走自建；上游通路保留 N 天作为应急 | 秒级 |
| **G3 清理** | 关闭上游通路，删除代理代码 | — |

**逃生门**：客户端仍支持 `OPENFILM_API_URL` 直指上游 → 网关整体故障时可改环境变量直连上游（分钟级，需要运维介入）。

### 7.3 余额与账号如何承接（三种路径，推荐 ②）

| 方案 | 做法 | 优点 | 代价 |
|---|---|---|---|
| ① 折算 | 上游余额按比例折成自建额度 | 用户无感 | 上游通常不提供余额导出与兑换 → **实际不可行**，除非商务特批 |
| **② 双轨承接（推荐）** | 过渡期网关对老 key **代理上游**，用户余额仍在上游、无感使用；自建计费就绪后按账号分组迁移 | 用户零操作；风险最低 | 过渡期仍在付上游的钱（但这本来就是解耦前的状态） |
| ③ 重新签到 + 赠送额度 | 新账号发放赠送额度，老用户重新签到 | 干净 | 老用户余额作废 → 投诉风险；**必须与①/②组合**（补偿额度） |

**key 的承接（重要）**：客户端把 key 存在本地 `providers.json`（`keys.mjs:37`）。自建网关签发的 key 与上游的 key 不同 → **老用户必须重新签到**，否则内置 agent 直接不可用。
→ 建议：网关提供**一次性 key 导入**（把老的上游 `ofk_` key 导入自建账号，绑定为"外部绑定 key"，用于识别用户身份而非向上游计费），或引导用户重新签到并发放补偿额度。**这一条直接决定上线首日的口碑**，应写进上线方案。

---

## 8. 过渡期策略（诚实性与文案口径）

> 本节对应业务方 2026-11-16 的补充输入第 2 点。白标化已全部落地（用户可见 "OpenFilm" 105 处清零），但解耦未落地前，界面里说的「HHAIStudio 账号 / 余额 / 服务」实际仍指向上游 OpenFilm 的服务与账号体系。**本节设计这段时间的策略，不自行决定服务名称与账号语义（Q2 待拍板）。**

### 8.1 事实现状（2026-11-16 12:27 逐条核对）

| 项 | 现状 | 证据 |
|---|---|---|
| 白标化 | Studio UI 5 语言 × 14 词条 + chat 5 语言 × 7 词条，共 105 处用户可见 "OpenFilm" 已改 | 品牌口径 v3 §① |
| 服务端硬编码名 | 已改为 `'HHAIStudio'` | `packages/openfilm/studio/server/providers/openfilm.mjs:23` |
| **它背后是谁** | 仍是上游 OpenFilm 的账号体系、余额、模型路由、向量检索、素材库 | `providers/openfilm.mjs:101`（授权页 = `{base}/account/connect`）、`:108`、`:134`；`account.mjs:42` |
| 界面文案 | "同时退出智能体与服务商中的 **HHAIStudio 账号**" / "切换 **HHAIStudio 账号** 也会更换服务商使用的账号和余额" / "**HHAIStudio** 自己的服务。连接一次 **HHAIStudio 账号**……从 **HHAIStudio 余额** 扣费" | `packages/openfilm/studio/ui/src/i18n/zh-CN.ts:2507`、`:2508`、`:2807` |

**矛盾的性质（这是本节要解决的真问题）**：白标化把「应用品牌」和「服务主体」**合并成了同一个词**。于是用户在界面上无法回答三个问题——**我的账号在哪？我的余额存在哪？我的数据在哪？** 答案目前都是「上游」，但界面说的是「HHAIStudio」。

这已经超出"要不要保留 OpenFilm 字样"的范畴，属于**账号主体归属的表述失真**，必须在解耦落地前处理。

### 8.2 三条路与推荐

| 路径 | 做法 | 代价 | 评价 |
|---|---|---|---|
| **甲：主体词参数化（推荐）** | 把文案里指代服务主体的词（HHAIStudio 账号 / 余额 / 服务）改为**占位符**，服务名来自配置；过渡期填一个中性或上游标识，自建上线后只改配置值 | 约 50 处 i18n 替换 + 1 处服务端硬编码参数化（§8.5 有量化） | **一次成型**：过渡期不撒谎，自建上线零二次改词 |
| 乙：回退部分白标化 | 把这批词条改回「云服务账号 / 云服务余额」等中性表述 | 等于**部分推翻 v3 的「用户可见一律白标化」**，需要产品重新拍板；且"云服务"仍不回答"是哪家" | 语义诚实但信息量低，且要开白标化的口子 |
| 丙：过渡期关闭云服务入口 | 解耦落地前隐藏/禁用内置云 agent 的连接入口，只留 BYOK（自带 key） | 过渡期没有开箱即用的模型体验（产品侧要明确接受）；白标化成果保留 | 架构最干净，但**产品代价大**，窗口期可能长达 S1–S5 的工期（48–71 人日） |

**推荐：甲，并把丙作为兜底预案。** 理由：

1. 甲同时满足两件冲突的事——过渡期不虚构自有账号，自建上线时也不必二次改词（改动量在过渡期一次性付清，而不是在切换当天冒烟）。
2. 甲不需要开白标化的口子：占位符在过渡期渲染出的仍是中性措辞，不出现任何被承诺为"HHAIStudio 自有"的东西。
3. 丙作为**降级预案**：若某天上游出现稳定性/合规事件，或产品决定不再承诺过渡期的云服务体验，用一个配置项即可关闭入口（§8.3 的"服务可用性开关"），不必发版。

### 8.3 a) 用户可见提示放在哪、怎么措辞

**放置原则**：放在**用户即将做出承诺动作的地方**，而不是全局横幅。三个位置，按优先级：

| # | 位置 | 内容 | 形式 |
|---|---|---|---|
| **P1** | Settings → Services 里「HHAIStudio 账号 / 余额 / 服务」这一组的**标题行下方** | 一行说明 + 一个"了解详情"链接（指向自建服务说明页或服务条款） | 常驻小字，非弹窗；连接成功后可折叠 |
| **P2** | **首次点击"连接账号"之前**（打开授权页之前） | 一行过渡期说明（口径见下） | 轻量确认，不阻塞（可跳过） |
| **P3** | **账号切换确认框** | 现有的 `openfilmSwitch` 词条已经提到"切换账号也会更换服务商使用的账号和余额"——**这正是天然的披露位置**，补一句服务主体即可 | 复用既有对话框，不新增 |

**措辞模板（占位符化，主语用配置）**：

| 场景 | 模板（`{service}` = 配置值） | 禁止 |
|---|---|---|
| P1 说明行 | 「当前使用 **{service}** 提供的云服务；账号与余额由该服务保存。」 | ❌「HHAIStudio 账号」这种暗示自有账号的表述 |
| P2 连接前 | 「即将前往 **{service}** 的页面完成连接。」 | ❌ 承诺"HHAIStudio 拥有你的账号" |
| P3 切换框 | 「切换 **{service}** 账号会同时更换服务商使用的账号与余额。」 | ❌ 隐瞒余额归属变化 |
| 余额不足 | 「**{service}** 的余额不足，请前往该服务充值或切换模型。」 | ❌ 出现未参数化的上游品牌名 |

**三条"不做"**（避免把诚实性做成话术）：

1. **不隐藏授权页的真实域名**。用户会看到浏览器里的域名与品牌——技术手段无法掩盖，掩盖反而更不可信。**因此过渡期的 `{service}` 应当如实显示服务方标识**（是否显示上游名称，需产品与法务确认；见 §14 O9）。
2. **不在过渡期承诺"HHAIStudio 拥有你的账号 / 你的数据在 HHAIStudio"**。这类承诺一旦写进界面，就是可被追责的失实陈述。
3. **不在服务端错误文案里出现未参数化的品牌名**。当前 `providers/openfilm.mjs:23` 的 `'HHAIStudio'` 会出现在 "HHAIStudio doesn't have enough balance" 这类文案里 → 过渡期它既不准确（余额在上游），也与界面文案打架（界面说 HHAIStudio 余额，错误说是 HHAIStudio 余额，其实上游的）→ 必须一起参数化（§8.5）。

### 8.4 b) 自建服务上线后的灰度切换与回滚

**灰度模型（承接 §7.2）**：客户端只认一个 base → 指向自建网关 → 网关按 **key（账号）** 分组决定走上游还是自建。

| 阶段 | 动作 | 界面表现 | 回滚 |
|---|---|---|---|
| **T0 双轨** | 网关上线，老 key 全部代理上游 | 文案不变（过渡期口径） | — |
| **T1 内部灰度** | 内部账号分组切自建 | 该分组用户的 `{service}` 配置值切成自建名（**按账号分组，不是按版本**） | 网关改分组，秒级 |
| **T2 扩大灰度** | 按账号比例扩量 | 同上 | 秒级 |
| **T3 全量** | 全部走自建 | `{service}` = 自建名 | 秒级 |
| **T4 清理** | 关上游通路 | — | — |

**灰度的两个硬前置**（不满足就会在灰度批次上翻车）：

1. **自建网关的模型目录必须覆盖客户端硬编码的那 7 个 id**（§3.2）——否则灰度批次的模型菜单会空掉，而这是**静默失效**（用户看到"没有模型"，不报错）。
2. **自建网关必须先跑通错误语义表**（§5.3）——否则灰度批次遇到余额不足时，用户看到的是普通错误而不是充值引导。

**回滚三级**：

| 级别 | 手段 | 时延 | 适用 |
|---|---|---|---|
| L1 | 网关分组回滚（该组账号改回走上游） | 秒级 | 绝大多数故障 |
| L2 | 环境变量逃生门：`OPENFILM_API_URL` 直指上游 | 分钟级（需运维改部署环境 + 重启） | 网关整体不可用 |
| L3 | 客户端版本回退 | 小时级 | L1/L2 都不行 |

**文案切换与服务切换必须同步**：T1/T2 的 `{service}` 值由网关按分组下发（客户端从网关或配置中心读），**不跟客户端版本走**——否则一次灰度要发多次版。

### 8.5 c) 这批文案能否直接沿用为自建服务口径

**结论：不能原样沿用，但可以"一次成型"。**

原因：这批文案把**服务主体写死成了 "HHAIStudio"**。自建服务上线后，若服务主体叫别的名字（Q2 待拍板），这批词条又要全改一遍 → 就是"二次改词"，正是要避免的。

**正确做法：把主体词参数化，一次改到位，之后只改配置值。**

| 项 | 数量 | 说明 |
|---|---|---|
| Studio UI 5 语言 × 约 9 个主体词条 | ≈ 45 处 | `providers.openfilm` / `openfilmInfo` / `openfilmDisconnect` / `openfilmSwitch` / `openfilmShared` / `balanceNote` / `library.about` / `redraw.noModel` / `tts.connectFirst`（按 v3 的词条清单核对后定稿） |
| chat 5 语言 × 1 个 | 5 处 | `skillsOpenfilm`（上游官方技能集 → 自建后应为自建技能集或 BYOK 技能集，语义也需随主体切换） |
| 服务端硬编码 | 1 处 | `packages/openfilm/studio/server/providers/openfilm.mjs:23` 的 `const NAME = 'HHAIStudio'` → 改为读配置 |
| **合计** | **≈ 51 处** | 一次性工作量，之后**零二次改词** |

**参数化落地要点**：

1. i18n 里用**插值**（`{service}`），不是字符串拼接（拼接会破坏 5 种语言的语序）；
2. 服务名的**来源统一**：客户端读配置（与 `OPENFILM_API_URL` 同一处配置通道），服务端读同一份配置（构建期注入或环境变量）；
3. **配置缺失时的兜底**：不得回退到 `'HHAIStudio'` 这种硬编码（那正是要消灭的失真），应回退到一个中性名或显示"未配置"；
4. 技能集（`skillsOpenfilm`）**不只换名字，还要换来源**：上游官方技能集与自建技能集是两套内容 → 自建上线时必须先有自建技能集或明确的 BYOK 技能集方案，否则会指向一个不存在的内容源。
5. **本地模型落地后，`{service}` 不能覆盖两类来源**（2026-11-16 补）：阶段2 的本地音效/音乐模型（`PHASE2-SFX-AUDIO-PLAN.md`，走 `providers/local.mjs`）是 **HHAIStudio 自有**的，而云端模型仍属第三方 → 文案必须**分两个主体**（自有本地来源 / 第三方云来源），否则会出现「本地模型也要 HHAIStudio 账号」式的混淆。本地模型可直说自有；云端主体继续走占位符。

**一张对照表**：

| 文案主体 | 过渡期（上游） | 自建上线后 |
|---|---|---|
| `{service} 账号` | 服务方标识（措辞待产品/法务确认） | 自建服务名（Q2 待拍板） |
| `{service} 余额` | 同上 | 同上 |
| `{service} 自己的服务`（`providers.openfilm`） | 建议改为「**{service}** 提供的模型服务」之类的中性描述 | 可改回自有服务表述 |
| 官方技能集（`skillsOpenfilm`） | 标注为第三方服务提供 | 指向自建技能集 / BYOK 技能集 |

### 8.6 过渡期的产品与法务风险（需在方案里显式挂账）

| # | 风险 | 说明 | 建议 |
|---|---|---|---|
| TR1 | **账号数据实际在上游** | 用户以为账号在 HHAIStudio，实际 email/余额在 openfilm.dev | 自建上线时必须承接（§7.3），否则用户等于"在两个地方各有一个账号" |
| TR2 | **授权页域名可见** | 无法掩盖；掩盖反而不诚实 | 过渡期如实说明服务方（§8.3 P2），并让产品确认是否显示上游名称 |
| TR3 | **合规与隐私告知** | 应用把用户引向第三方账号体系，需要有告知与条款 | P1 的说明行 + 服务条款页；具体法务措辞待业务方 |
| TR4 | **上游单点可用性** | 过渡期内 HHAIStudio 的对话能力仍依赖上游可达性 | 网关双活（§7.2）+ BYOK 降级可见性（§10.1）；**在发版说明里如实写明"对话模型由第三方云服务提供"** |
| TR5 | **"HHAIStudio 余额"承诺的兑现** | 界面已承诺余额归属本品牌 | 自建上线前不得让用户误以为充值到 HHAIStudio 却到了上游账户 → 过渡期不开放充值入口（上游充值本就在上游页面） |

---

## 9. 自建网关的最小可行架构（实现范围）

### 9.1 三档：L0 / L1 / L2（对外口径，与上一轮架构师评审一致）

| 档 | 名称 | 范围 | 人日 | 产出 | 残留风险 |
|---|---|---|---|---|---|
| **L0** | **契约固化** | 契约清单定稿 + mock 上游的契约测试（6 端点 + 社区 catalog + 错误语义表）+ 部署说明 | **4** | 任何后续改动都有回归网 | 零 |
| **L1** | **薄网关** | 透明转发 6 端点 + 替换 URL + 自有域名/证书 + 日志 + **按账号分组 failover**；上游仍是事实源 | **9** | 摆脱地址与品牌绑定，故障可秒级切 | 余额/计费仍在上游 |
| **L2** | **厚网关** | 自有 key 体系 + 余额计费 + 推理代理（OpenRouter 线格式）+ 媒体异步任务系统 + 向量检索 + 社区素材库 | **34–47** | 真正的解耦 | 上游模型成本、带宽、向量库运维 |

**推荐路径：L0 → L1 → 按业务需要决定是否 L2。** 理由：L1 的 9 人日就能解决两个最痛的问题——**地址与品牌绑定**、**上游不可用即全废**；L2 的成本集中在「媒体异步任务系统」与「计费体系」两处，其价值完全取决于是否要摆脱上游计费（取决于 O3 / O4 的拍板）。所以：**先做 L0 + L1，L2 的分期由 O3/O4 决定，不预先承诺。**

**与上一轮口径的一致性说明（重要）**：本节人日（L0 = 4 / L1 = 9 / L2 = 34–47）与 2026-11-16 上午的架构师评审（`docs/ARCH-REVIEW-2026-11-16.md` §1.2）**完全一致，是对外承诺口径**，本轮**未调整**。

§9.2 的组件分解合计（48–71）是本轮**自底向上**拆出来的内部排期视图，与 L2 口径的差额 **≈ 14–24 人日**，全部落在两块上一轮按「代理上游」估算的地方：

| 差额来源 | 上一轮怎么算的 | 本轮为什么变高 |
|---|---|---|
| **媒体任务系统（G-D）** | 按"代理上游 + 透传载荷"计（省掉了任务编排） | 一旦自建，`/v1/media/run` 的 202→轮询→base64 落地、幂等、spec 表都要自己实现 |
| **向量检索 + 社区素材库（G-E/G-F）** | 与检索一起打包估算 | 拆开后发现社区 catalog 的**严格 schema**（§3.6）需要独立的生成与发布链路 |

处理办法：**对外承诺仍用 34–47**（不因内部拆解上调，避免把未验证的复杂度变成承诺）；内部排期按 §9.2 的组件值预留 buffer，并在 **S6 / S7 立项时按实际复杂度复核**——若届时确认需要超过 L2 口径，再走一次范围变更，而不是现在就抬高承诺。

### 9.2 组件分解（内部排期视图）

| 组件 | 职责 | 必须实现的契约 | 工作量 |
|---|---|---|---|
| **G-A 鉴权与账号** | key 签发（PKCE）、校验、吊销、账号/设备模型、余额与账本、错误语义映射（§5.3） | C1、C2、C3、C10 | 8–12 人日 |
| **G-B 模型目录** | 对外 id 映射、efforts、context、默认模型 | C4 | 2 人日 |
| **G-C 推理代理** | OpenRouter 线格式、流式、工具调用、思考等级、计费埋点、限流 | C5 | 10–15 人日 |
| **G-D 媒体任务** | 202 + 轮询 + base64 载荷 + 幂等 + spec 表 + 厂商适配 | C6、C7 | 12–18 人日 |
| **G-E 素材检索** | embedding + 向量库 + 排序 | C8 | 6–10 人日 |
| **G-F 社区素材库** | catalog 生成与发布 + blob 存储（严格 schema） | C9 | 4–6 人日（若沿用上游素材则可后置） |
| **G-G 网关骨架** | 路由、鉴权中间件、限流、灰度分流、观测、日志、审计 | — | 6–8 人日 |
| **合计（不含 E1/E2 两处前端改动与文案）** | | | **48–71 人日** |

### 9.3 建议分期
- **一期（可上线）**：G-A + G-B + G-C + G-G + C10 → 对话能力自建（覆盖绝大多数使用场景）；
- **二期**：G-D（媒体）—— 注意**媒体不做，一期就不能说"完全解耦"**（媒体仍依赖上游），需对外口径区分；
- **三期**：G-E、G-F。

---

## 10. 风险清单与降级设计（量化）

| # | 风险 | 触发条件 | 影响面 | 量化 | 降级 / 缓解 |
|---|---|---|---|---|---|
| **R1** | **内置 agent 无本地兜底** | 自建网关不可达 / 故障 | 未配 BYOK 的用户：对话能力**全失** | 对 100% 未配 BYOK 的用户**完全不可用**；已配 BYOK 的用户可切换（但需手动） | ① 网关双活（G0–G2 的上游代理）② 客户端 BYOK 降级可见性（§9.1）③ 不做本地模型（成本最高） |
| **R2** | **BYOK 不覆盖媒体** | 同上 | 配音 / 音乐 / 音效 / 图片 / 视频 | BYOK 只支持 `responses`/`chat`/`anthropic`（`agent-roster.mjs:56-58`）→ **媒体 100% 依赖 C6/C7** | 媒体列为**一期必做**（或一期先代理上游）；UI 上明确"媒体功能仍由云服务提供" |
| **R3** | **社区素材库 schema 不满足 → 静默失效** | 自建 catalog 不合 schema | 社区音效/转场/特效不可用 | `community-library.mjs:103` 吞掉异常 → **用户无任何报错**，只有"素材变少" | 契约测试 + 独立 schema 校验脚本（CI 门禁） |
| **R4** | **模型 id 不在硬编码清单 → 静默不显示** | 网关返回新 id | 模型菜单空 / 少模型 | `orderedModels` 静默丢弃 → **用户看到"没有模型"** | 网关沿用 7 个 id + 契约测试断言 id 集合 |
| **R5** | **目录失败被吞 → 排障困难** | `/v1/media/models` 失败 | 媒体模型列表空 | `providers/openfilm.mjs:113-115` 保留上次目录 | 网关埋点 + 客户端诊断包（`diagnostics.mjs` 已存在）带上 base 与最近错误 |
| **R6** | **地址配置缺失 → 静默回上游** | 安装版无环境变量 | 以为已解耦，实际仍走上游 | `main.mjs:574` 条件透传 + `serviceUrl` 的 fallback | **E1**（应用内持久化设置）+ 启动时打日志明确当前 base 来源 |
| **R7** | **老用户 key 失效** | 切换到自建网关 | 内置 agent 需重新签到 | 100% 使用内置 agent 的老用户 | §7.3 的 key 导入 / 补偿额度；上线前演练 |
| **R8** | **上游服务不可达** | 跨境网络 | 同 R1 | 国内网络环境下不可忽视 | 自建网关部署在境内 → 这本身就是解耦的**可用性收益**，应在立项收益里写明 |

### 10.1 BYOK 降级可见性（建议一期做，1–2 人日）

现状：上游不可达时，`account.mjs:28` 产生一句错误文案，`openfilm-agent.mjs:156` 抛"请在 Settings 里登录" —— **不会引导用户切到自带模型**。

建议：
1. 上游探测失败（`status: 'unavailable'` 且 `error` 非空）时，在聊天模型菜单**置顶一条动作项**：「云服务暂不可达，切换到你自己的模型」；
2. 已配置 BYOK 时提供**一键切换**；
3. 未配置 BYOK 时给出**配置引导**（而不是只报"请登录"）；
4. 明确区分两类提示：**「云服务不可达（可切自带模型）」** vs **「未登录云服务（登录或用自带模型）」** —— 后者当前容易被误读为网络问题。

> 注意：BYOK 只救**对话**，不救媒体（R2）。文案里要说清楚。

---

## 11. WBS 草案（子项 / 交付物 / 验收 / 依赖）

| # | 子项 | 交付物 | 验收标准 | 依赖 |
|---|---|---|---|---|
| **S1** | 契约固化与契约测试 | `docs/` 契约规格（本文档 §2–§5 定稿版）+ 一组打桩的契约测试（mock 上游 6 端点 + 社区 catalog + 错误语义表） | 换 base 后全绿；错误语义表逐条断言（402/429/401/402+套餐 各一例） | — |
| **S2** | 网关骨架 | 网关服务（路由 / 鉴权中间件 / 限流 / 灰度分流 / 审计日志 / 健康检查） | 按账号分组可切上游/自建；秒级回滚演练通过 | S1 |
| **S3** | 账号与密钥 | C1/C2/C3/C10 + 账号/设备/钱包/账本数据模型 + 迁移脚本 | `ofk_` 前缀校验通过；PKCE 全流程联调通过；余额错误语义表逐条验证 | S2 |
| **S4** | 模型目录 | C4 + 对外 id 映射表 | 目录 id 集合 ⊆ `OPENFILM_MODELS` 的 7 个（CI 断言）；`default` 回落逻辑一致 | S3 |
| **S5** | 推理代理 | C5（OpenRouter 线格式） | 流式、工具调用、思考等级、usage 统计各一例；抓包确认路径与请求体 | S4 |
| **S6** | 媒体任务 | C6/C7 + spec 表 + 幂等 + 轮询 | 202→轮询→base64 全链路；重复 `idempotency-key` 不重复计费 | S3（可与 S5 并行） |
| **S7** | 素材检索 | C8 + 向量库 + embedding 管线 | P99 < 2s；超时降级到关键词（客户端无感） | S3 |
| **S8** | 社区素材库 | C9 + catalog 生成/发布 + blob 存储 | 通过客户端同款 `decode()` 校验；越界文件被拒 | S2（可后置到三期） |
| **S9** | 地址可配化（**E1**） | 应用内持久化的服务地址设置 + 启动日志 | 安装版（无环境变量）可指向自建；启动日志打印 base 与来源 | S1 |
| **S10** | 降级与可观测 | BYOK 降级提示 + 网关埋点 + 诊断包带上 base | 上游不可达时给出可操作提示；诊断包可定位 base | S2、S9 |
| **S11** | 数据承接 | key 导入 / 重新签到引导 / 余额补偿方案 + 演练 | 老用户升级演练：无需全员重新签到（或有明确补偿） | S3、O3 决策 |
| **S12** | **主体词参数化 + 服务名配置** | 服务名配置项（服务端与客户端同源）+ i18n 占位符化（Studio 5 语言 × 约 9 词条 + chat 5 语言 × 1，≈ 51 处）+ `providers/openfilm.mjs:23` 的 NAME 改读配置 | 界面与服务端错误文案都不再出现硬编码主体；**改配置值即可切换服务主体，零二次改词**（§8.5） | S3、O1 决策 |
| **S13** | 部署与灰度 | 自建网关部署（境内）+ 灰度分组 + 回滚手册 + 监控告警 | 灰度/回滚演练通过；SLA 看板与告警就位 | S2、S13 依赖 S10 |
| **S14** | **安装器身份隔离（发布前置）** | `release.mjs:191` 的 appId 改为 flavor bundleId 同源 + `afterSign` 递归覆盖 ShipIt + `main.mjs:66` 的 AUMID 与安装器一致 + 旧 appId 的检测与清理 | §13.4 的 16 项回归清单全绿；与上游的卸载项 / bundle id / AUMID 完全分离 | 运维部署主责 |
| **S15** | **过渡期披露与开关** | §8.3 的 P1/P2/P3 三处提示 + **服务可用性开关**（一键关闭内置云 agent 入口，BYOK 路径不受影响，作为丙方案兜底） | 提示语不承诺自有账号/自有数据；关掉开关后应用仍可用 | S12 |

### 11.1 与 ② 内部标识统一的先后依赖（**建议 ② 排在解耦之后**）

**结论先行：解耦先行，改名后行。** 理由不是偏好，而是三条硬事实：① 两者在 `main.mjs`、`providers/openfilm.mjs`、i18n 三个文件上**重叠编辑**，并行必然撞车；② 解耦要改的「服务主体名」本身就是 ② 的一部分（② 要改的 provider id / i18n key 名），**先解耦可以把它们一次改到位**，反过来则要改两遍；③ 解耦有**外部依赖**（网关部署、账号承接、灰度），② 是纯内部重构 —— 让有外部依赖的事先走，纯重构随后收口，进度更可控。例外：② 中与解耦**零重叠**的子项（CSS 类名、纯 localStorage key）可随时并行。

| 维度 | 说明 |
|---|---|
| **文件重叠** | 两者都会改 `main.mjs`（env 透传 / 地址配置）、`providers/openfilm.mjs`（provider 名 / 契约参数）、i18n 文件、workspace 包名 → **并行会撞车** |
| **语义耦合** | ② 若改 provider id `openfilm` → `hhai`，而解耦的契约里 provider id 是**对外稳定标识**，先改会让契约测试与网关实现对不上 |
| **建议顺序** | 解耦的 S1–S5 落地 → ② 全面铺开 → 解耦的 S6–S13 与 ② 可并行（此时重叠文件已少） |
| **例外** | ② 中与解耦**无交集**的子项（CSS 类名、纯 localStorage key）可提前并行 |

---

## 12. 风险与依赖排序（必须先做 / 可并行）

**必须先做（串行主干）**

1. **隔离收尾**（`docs/PHASE2-RELEASE-ISOLATION-REVIEW.md` 洞 1–4）—— 否则 key 与 prefs 会与上游串用，切换网关时把上游 key 带过去；
2. **S1 契约固化** —— 没有契约测试，网关与客户端会各自漂移；
3. **S9 地址可配化（E1）** —— 不做这一条，安装版**无法**指向自建网关；
4. **S3 + S4**（账号 + 目录）—— 最小可用闭环；
5. **S2 网关骨架 + 灰度** —— 必须早于 S5/S6，因为它们要落在网关里。

**可并行**

- S5（推理）与 S6（媒体）、S7（检索）互不阻塞；
- S8（社区素材库）可后置到三期；
- ② 内部标识统一中不涉及上述重叠文件的部分可随时并行。

**关键路径**：隔离收尾 → S1 → S2/S3/S4 → S5/S6 → S9 联调 → S10/S11/S13 → 灰度上线。

### 12.1 阶段2 里程碑与验收门禁

每个里程碑有**可执行的出口判据**（不是"测过了"），判据不通过不得进入下一里程碑。

| 里程碑 | 范围 | 出口判据（可执行） | 主责 | 依赖 |
|---|---|---|---|---|
| **M1 隔离收口** | 隔离评审的 4 个洞 + CLI 入口统一 + T1 迁移脚本 apply 一次 | 隔离验收 **8 项静态 + 6 项实机**全绿（`docs/PHASE2-RELEASE-ISOLATION-REVIEW.md` §5）；迁移后项目在 Studio 列表可见、`projectsFolder` 处理符合预期 | 桌面端开发 + 运维 | — |
| **M2 契约可测** | S1 契约固化 | 6 端点的 mock 契约测试全绿；错误语义表**逐条**断言（402 / 402+套餐 / 429 / 401 / key 上限 各一例） | 后端开发 | — |
| **M3 地址可配** | S9（E1 唯一例外） | 安装版**在无环境变量时**可指向自建；启动日志打印 base 及其来源 | 桌面端开发 | M2 |
| **M4 自建最小闭环** | S2 + S3 + S4（+S5） | 一个测试账号走完 **签发 → 目录 → 一次真实对话**；目录 id ⊆ 那 7 个硬编码 id | 后端 + 运维 | M2、M3 |
| **M5 灰度上线** | S10 + S11 + S13 | 灰度分组可切可回滚（**秒级**）；老 key 承接演练通过（无需全员重新签到）；错误文案不出现硬编码主体 | 运维 + 后端 | M4 |
| **M6 完全解耦** | S6 + S7（+S8） | 媒体与检索**不再依赖上游**；契约测试覆盖全部 6 端点 | 后端 | M5 |

### 12.2 回退方案（每级都有触发条件与决策人）

| 级别 | 手段 | 触发条件 | 时延 | 决策人 | 数据影响 |
|---|---|---|---|---|---|
| **R1** | 网关分组回滚（该组账号改回走上游） | 自建链路有功能性缺陷但上游正常 | 秒级 | 值班（无需业务方） | 无 |
| **R2** | 环境变量逃生门：`OPENFILM_API_URL` 直指上游 | 网关整体不可用 | 分钟级（改部署环境 + 重启） | 运维 | 无 |
| **R3** | 客户端版本回退 | R1/R2 均不可行，或新版本有阻断缺陷 | 小时级 | 业务方 + 架构师 | 无（回退不改数据） |
| **R4** | 关闭内置云 agent 入口（§8.2 丙方案的开关） | 上游出现稳定性/合规事件 | 秒级（配置） | 产品 + 业务方 | 无；BYOK 路径不受影响 |

**回退的铁律**：任何一级回退都**只改路由与开关，不动用户数据**（项目、Saved、Skills、prefs 都不回滚）。数据回滚只在 T1 迁移层发生，且必须用 manifest（见 `docs/PHASE2-MIGRATION-T1.md`）。

---

## 13. 安装器身份隔离（阶段2 发布前置项）

> 对应业务方 2026-11-16 的补充输入第 3 点。与运维部署正在做的 `release.mjs` 修复对齐，并给出影响评估与回归清单。

### 13.1 事实与后果（2026-11-16 12:27 逐条核对）

| 项 | 现状 | 证据 |
|---|---|---|
| 安装器 appId | **已修复（2026-11-16 12:42 复核）**：`appId: (preview ? FLAVORS.preview : APP).bundleId` → `dev.hhai.studio` / `dev.hhai.studio.preview`，与 flavor **同源**（单一事实源，正是本节 §13.2 建议的写法） | `apps/desktop/scripts/release.mjs:194` |
| flavor bundleId | release `dev.hhai.studio`、preview `dev.hhai.studio.preview`、dev `dev.hhai.studio.dev` | `apps/desktop/src/flavor.mjs:28-37` |
| 运行时 AUMID | `app.setAppUserModelId(IDENTITY.bundleId)` = `dev.hhai.studio` → **现与安装器 appId 一致**（appId 改为同源后自动对齐，Windows 通知恢复） | `apps/desktop/src/main.mjs:63-66` |
| macOS 标识 | 打包版的 CFBundleIdentifier 由 electron-builder 的 appId 决定（未设 `mac.bundleId`）→ 与上游 .app 同标识；而 dev 构建的 .app 用的是 bundleId | `release.mjs:191`（无 mac.bundleId）+ `apps/desktop/scripts/start.mjs:51` |
| 目标与更新 | Windows = nsis；macOS = dmg + zip；更新走 electron-updater（mac 上用包内嵌套的 ShipIt helper 替换 .app） | `release.mjs:163`；`apps/desktop/src/updates.mjs:23` |

**三类后果**：

1. **Windows 卸载项与 AUMID 沿用上游身份**：NSIS 的卸载注册表项（`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\dev.openfilm.desktop`）与开始菜单快捷方式 AUMID 都是上游的 → HHAIStudio 与上游 OpenFilm **共用卸载项**（"应用和功能"里条目冲突，卸载其一可能连带另一个）。
2. **macOS CFBundleIdentifier 与上游相同** → LaunchServices 视为同一个应用；**钥匙串条目、TCC 权限（桌面/文件夹访问）、通知授权、最近使用**均按 bundle id 记录 → 安装/更新互相覆盖，且权限与通知需重新授权。
3. **Windows 通知失效**：运行时 AUMID（`dev.hhai.studio`）与快捷方式 AUMID（`dev.openfilm.desktop`）不一致 → 通知无法归组到正确应用，名称/图标可能不显示。

### 13.2 改法：单一事实源，不要两处各写一份

`release.mjs` 直接取 flavor 的 bundleId（`flavor.mjs` 不 import Electron 模块，`node --test` 可用）：

```js
// apps/desktop/scripts/release.mjs:191
appId: FLAVORS[preview ? 'preview' : 'release'].bundleId,
```

- preview 的 appId 随之变为 `dev.hhai.studio.preview`；
- `main.mjs:66` 保持 `IDENTITY.bundleId`（改后二者自动一致，Windows 通知恢复）；
- dev 构建的 .app 已在用 bundleId（`start.mjs:51`）→ 改后**三端一致**。

### 13.3 影响评估

**macOS**

| 项 | 结论 |
|---|---|
| 代码签名身份 | Developer ID 与 appId 无关 → **签名本身不受影响** |
| 公证 | `notarytool` 对 .dmg 提交（`release.mjs:239`），票据绑定 bundle id → 新 bundle id **必须重新公证并 stapling**；CI 的 notary profile 名不用改 |
| **ShipIt（关键）** | electron-updater 在 macOS 靠包内嵌套的 ShipIt helper 替换 .app；helper 的 bundle id 随主 app 变化 → 必须与主 app **一起签名、一起公证、一起 stapling**。自定义的 `afterSign: adHocSign`（`release.mjs:170`、`release.mjs:256`）目前只处理主 app → **未签名构建路径下嵌套 helper 签名不完整会触发 "Code Signature Invalid"**（`release.mjs:167-169` 的注释已写过这个坑）→ 必须让 afterSign **递归覆盖 `Contents/Resources/ShipIt.app`** |
| 权限与授权 | TCC、钥匙串、通知授权按 bundle id 记录 → 升级后用户需重新授权一次（**必须写进发版说明**） |
| 更新路径 | 旧版（`dev.openfilm.desktop`）**无法被新版原地更新** → 需先卸载旧版或双轨并存（见 §13.5） |

**Windows**

| 项 | 结论 |
|---|---|
| NSIS 卸载注册表项 | 随 appId 变 → 旧项成为孤儿（"应用和功能"里两个条目） |
| 安装目录 | 不变（`%LOCALAPPDATA%\Programs\HHAIStudio`）→ 新版会覆盖旧版文件，而旧卸载器仍在 → **必须做迁移**（§13.5） |
| 快捷方式 AUMID | 改后与 `main.mjs:66` 一致 → 通知恢复 |
| 共存 | 与上游 OpenFilm 各用各的卸载项 → 互不影响（这正是修复的目的） |

**更新机制（electron-updater）**

- feed 机制（`latest.yml` / `latest-mac.yml`）与 appId 无关 → 换 id 不会让 feed 失效；
- 但 mac 上旧版装的 ShipIt 与新版不同 id → 新版走新版 ShipIt、旧版走旧 ShipIt → **两代并存期的更新链路要各自验证**；
- `release.mjs:212` 的 publish 配置（`generic` provider + FEED）不受影响。

**签名与公证的总结论**：**签名身份不变，被签名的对象身份变了** → 公证票要重新申请与 stapling；CI（`.github/workflows/desktop.yml`）的 `OPENFILM_SIGN_IDENTITY` / notary profile 名与 appId 无关，不需改。

### 13.4 回归测试清单

**Windows**

| # | 用例 | 判据 |
|---|---|---|
| W1 | 安装后在"应用和功能"里查看 | 只有 HHAIStudio 一个条目，无 OpenFilm 条目；卸载项键名 = 新 appId |
| W2 | 开始菜单快捷方式 | 存在、名称与图标正确、可启动 |
| W3 | 触发一次 Windows 通知 | 显示正确的应用名与图标（验证 AUMID 一致） |
| W4 | **从旧版（`dev.openfilm.desktop`）升级安装** | 旧卸载项消失、无残留目录、新版可正常启动 |
| W5 | 卸载 | 目录与快捷方式清除；`%APPDATA%\HHAIStudio` 按 `deleteAppDataOnUninstall: false`（`release.mjs:188`）**保留** |
| W6 | 与上游 OpenFilm **共存安装** | 两者独立启动、独立卸载，互不影响 |

**macOS**

| # | 用例 | 判据 |
|---|---|---|
| M1 | 核对产物 Info.plist | `CFBundleIdentifier = dev.hhai.studio`（与上游不同） |
| M2 | 首次启动 | 无"无法验证开发者"提示（公证 + stapling 生效） |
| M3 | 自动更新：下载 → 应用 → 重启 | 成功（ShipIt 生效，嵌套 helper 签名完整） |
| M4 | 未签名构建路径（`afterSign` ad-hoc） | 递归覆盖 ShipIt 后启动**不报** "Code Signature Invalid" |
| M5 | 升级后的通知授权 | 系统重新询问 → 可授权（bundle id 变化的预期行为） |
| M6 | 升级后的 TCC / 钥匙串 | 桌面文件夹等权限需重新授予（预期行为，写入发版说明） |
| M7 | 与上游 .app 共存 | LaunchServices 视为两个应用，各自可启动与更新 |

**通用**

| # | 用例 | 判据 |
|---|---|---|
| G1 | appId 与 bundleId 同源 | 构建日志或产物 Info.plist / 安装包属性核对一致 |
| G2 | CI 产物名 | 安装包 artifact 名不变（下游脚本不破） |
| G3 | 验收脚本断言 | 若 qa 脚本对 appId 有断言，同步更新（**测试工程师并行编辑 `qa\stage1`，需协调后再改**） |

### 13.5 迁移策略（旧 appId 清理）

- **Windows**：新安装器内置"检测并卸载旧版"步骤 —— 读 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\dev.openfilm.desktop` 找到旧卸载器并静默执行，再装新版（NSIS 支持 pre-install 脚本 / 自定义 include 脚本）。升级路径不能断：安装目录相同，不清理就会覆盖出混合态。
- **macOS**：旧 bundle id 的 .app 无法被新版原地更新 → 发版说明明确"先删除旧版再安装"，或提供一次性迁移脚本。
- **不碰用户数据**：旧版数据在 `~\.openfilm` / `%APPDATA%\OpenFilm`（上游的账号与密钥）保持不动，卸载器不删除。
- **不要把 appId 用作数据目录名**（当前不是）→ 否则换 id 会丢数据。

### 13.6 与运维部署的分工对齐

| 事项 | 运维部署 | 架构师 | 桌面端开发 |
|---|---|---|---|
| `release.mjs:191` appId 改为 bundleId 同源 | **主责（已在修）** | 出口径与验收判据 | — |
| `afterSign` 递归覆盖 ShipIt（`release.mjs:170/256`） | **主责** | 验收点 M4 | — |
| `main.mjs:66` AUMID 与安装器一致 | — | 仲裁一致性 | **主责** |
| 旧 appId 的检测/清理与迁移策略 | **主责** | 出口径 | 配合验证 |
| §13.4 回归清单执行 | 参与 | 出清单 | 参与 |

**状态**：列为**阶段2 发布前置项**，与「数据目录隔离」「更新源禁则」同属发布阻断清单 —— 未闭环不得对外发版。

### 13.7 G1 修复后的复核结论（2026-11-16 12:42）

**已闭合**

| 项 | 现状 | 位置 |
|---|---|---|
| 安装器 appId | `appId: (preview ? FLAVORS.preview : APP).bundleId` → `dev.hhai.studio` / `dev.hhai.studio.preview`，与 flavor **同源**（正是 §13.2 建议的写法） | `release.mjs:194` |
| 运行时 AUMID | 随之与安装器一致 → **Windows 通知恢复** | `main.mjs:63-66` |
| 构建护栏 | `isOurs` 判定（:71）+ `--official` 与 ours 互斥（:76-83）+ 更新地址不得指向 `openfilm.dev`（:88-93）+ 产物级 `assertNoUpstreamFeed`（:292-305，构建后扫描 staged product.json 与 out 的 yml/product.json，命中即 fail） | `release.mjs` |
| Windows EXE 资源 | ProductName / FileDescription / CompanyName / OriginalFilename / InternalName 全部为 HHAIStudio | `release.mjs:278` |
| 协议注册 / 文件关联 | **全仓库无 `setAsDefaultProtocolClient` / `fileAssociations`** → 无缺口 | — |
| CLI 入口 | `studio.cmd` 已设 `OPENFILM_HOME` / `OPENFILM_SHARED_HOME` / `OPENFILM_LIBRARY` / `OPENFILM_STUDIO_PORT` | `studio.cmd:4-7` |

**仍需处理的 4 项（按优先级）**

| # | 项 | 说明 | 建议 | 责任 |
|---|---|---|---|---|
| 1 | **ShipIt 的 ad-hoc 签名顺序** | 官方签名路径由 electron-builder 处理嵌套 helper；但未签名路径的 `adHocSign` 用 `codesign --force --deep --sign -` 递归签整个 .app。`--deep` 对嵌套 bundle 的签名标识符不可靠（Apple 不建议用 `--deep` 处理嵌套代码） | 先单独签 `Contents/Resources/ShipIt.app`，再签外层 | 运维部署 |
| 2 | **旧 appId 的清理/迁移** | 旧版（`dev.openfilm.desktop`）的 Windows 卸载注册表项成孤儿；macOS 旧 .app 无法被新版原地更新 | Windows：新安装器检测 `HKCU\...\Uninstall\dev.openfilm.desktop` 并静默卸载旧版；macOS：发版说明写明"先删旧版再安装" | 运维 + 桌面端开发 |
| 3 | **Windows 安装包未签名** | release.mjs 注释写明 Windows 尚无代码签名证书 → SmartScreen 首次会拦 | 产品与法务知情；不影响身份隔离，但影响首装体验 | 产品文档 |
| 4 | **product.official.json 仍在仓库** | 仍写死上游更新源（构建护栏已能拦住误用） | 移出仓库或改名 + 顶部注释"上游遗留，禁止用于本项目" | 运维部署 |

**验收时该看哪几处（8 处）**

| # | 看哪里 | 判据 |
|---|---|---|
| 1 | 产物 `.release\win-x64\out\HHAIStudio-Setup-x64.exe` | 资源里 ProductName / CompanyName / OriginalFilename 全为 HHAIStudio；文件名不含 OpenFilm |
| 2 | 安装后注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\` | 存在 `dev.hhai.studio`；**不存在** `dev.openfilm.desktop`（除非机器确实装了上游） |
| 3 | 开始菜单 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\HHAIStudio\` | 快捷方式存在、名称与图标正确；其 AUMID 与 2 一致 |
| 4 | 控制面板「应用和功能」 | 只有 HHAIStudio 一条，没有 OpenFilm |
| 5 | macOS 产物 `HHAIStudio.app\Contents\Info.plist` | `CFBundleIdentifier = dev.hhai.studio`；`codesign -dv --verbose=4` 的 Identifier 一致 |
| 6 | macOS 嵌套 helper `HHAIStudio.app\Contents\Resources\ShipIt.app` | bundle id 随主 app；`codesign -dv` 签名完整；`stapler validate` 通过 |
| 7 | 产物与 staged 配置：`app-update.yml` / `latest.yml` / `latest-mac.yml` / staged `product.json` | 不含 `openfilm.dev`（构建已断言，人工再核一次） |
| 8 | 仓库内 `dev.openfilm.` 残留 | 只应出现在 `qa\stage1` 的白名单规则与历史文档里 |

---

## 14. 开放项（待业务方拍板，**不得自行定名**）

| # | 问题 | 影响 | 我的建议（供参考） |
|---|---|---|---|
| **O1** | **服务命名与账号语义**：对外叫什么？"HHAIStudio 账号" / "HHAIStudio 云服务" / 其他？ | S12 文案、`{base}/account` 页面标题、错误提示 | 待拍板；实现上用配置项承载，不写死 |
| **O2** | **账号体系**：是否保留"一台机器一个 key"的设备级模型？是否需要组织 / 多设备 / 子账号？ | S3 数据模型 | 保留设备级 key（零改动的前提）；组织能力后置 |
| **O3** | **余额与计费**：是否自建充值与发票？上游余额如何补偿（折算 / 赠送 / 双轨）？ | S3、S11 | 双轨承接（§7.3 ②）+ 补偿额度；具体额度待商务定 |
| **O4** | **媒体**：自建还是代理上游？ | S6 工作量与长期成本 | 一期先代理上游（保住功能与体验），二期自建 |
| **O5** | **向量检索**：自建素材库的向量从哪来？上游向量库能否导出？ | S7 | 若不可导出，则检索数据源随素材库一起承接（依赖 O6） |
| **O6** | **社区素材库**：是否继续分发上游 `community/v1` 目录（授权与版权）？ | S8、是否可后置 | 待法务/商务确认；未确认前按"沿用上游目录 + 自建只做镜像"处理 |
| **O7** | **地址配置形态**：企业统一下发（环境变量）还是个人用户设置入口？两者都要？ | E1 / S9 的实现范围 | 两者都要：env 作部署覆盖，应用内设置作兜底（无 env 时不静默回上游） |
| **O8** | **灰度与回滚决策权**：网关故障时的降级授权、时限、责任人 | S13、上线方案 | 待定；建议演练后再定 |
| **O9** | **过渡期的服务主体措辞**：过渡期 `{service}` 显示什么？中性名，还是如实显示上游名称？ | §8.3 措辞、TR2 合规 | 待产品 + 法务确认；**不得**写成暗示自有账号的表述 |
| **O10** | **过渡期是否保留内置云 agent 的入口**：若上游出现稳定性或合规问题，是否接受一键关闭（§8.2 丙方案） | §8.2、TR4 | 建议**预置开关**，是否启用由产品定 |
| **O11** | **安装器身份切换的发布窗口**：旧 appId 的清理策略、macOS「先删旧版再安装」的沟通口径 | §13.5、§13.4 的 W4/M7 | 建议随第一个正式版一起切，并配一次性迁移脚本 |

---

## 15. 复核清单（自评用，供验收）

- [ ] §2 的契约清单与源码逐条对齐（每条都有 文件:行号 证据）
- [ ] §6 的 Z1–Z12 每条都有"保持不变"的字段级定义
- [ ] §6.1 的两个例外（E1/E2）已登记为改动项并有负责人
- [ ] §5.3 的错误语义表与 `providers/common.mjs:52-58` + `pi-config.mjs:260` 逐条一致
- [ ] §10 的每个子项都有可执行的验收标准（不是"测过了"）
- [ ] §14 的开放项都标明了"待拍板"，没有任何自行定名
- [ ] §8 的过渡期口径没有承诺"HHAIStudio 拥有账号 / 拥有数据"；主体词已参数化（≈51 处）并有配置兜底
- [ ] §13 的安装器身份已与 flavor bundleId 同源，且 §13.4 的 16 项回归清单有执行记录
