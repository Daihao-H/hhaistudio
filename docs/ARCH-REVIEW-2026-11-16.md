# HHAIStudio 阶段2 技术评审：云侧契约 / 数据隔离 / 内部标识

> 评审人：架构师（bot_3feb9e0dcb66）
> 日期：2026-11-16
> 评审对象：`docs/BRANDING-SCOPE.md` 第 3.5 / 4 节，以及阶段1 遗留的 ADV-03 / ADV-09
> 方法：逐条读源码核对（引用为 文件:行号），不依赖文档推断

---

## 0. 结论摘要

| 评审点 | 结论 | 归属 | 发布前必须闭环 |
|---|---|---|---|
| 1 云侧契约只有「3 契约 + 2 变量」 | **需调整**：实测是 **6 个 HTTP 端点 + 1 个网页 + 2 个变量**；内置 agent 的兜底不该靠 BYOK（媒体功能不在 BYOK 覆盖内），最小路径是「地址可配 + 契约固化 + 薄网关」 | 阶段2 单独立项（取决 Q1） | 否 |
| 2 release flavor 数据隔离 | **需调整**：方向可行，但口径文档的路径推演有 3 处与实现不符、flavor 注释语义错误、flavor 的 `library` 会压掉运维的 `OPENFILM_LIBRARY`、端口仍与上游相同 | **阶段1 收口** | **是** |
| 3 ADV-03 `product` 字段改名 | **可行**：一次原子改名，先抽常量再翻值；**只改 health 语义**，不要连 bridge 的 postMessage source 一起改 | 阶段2 单独立项 | 否 |

**总原则**：阶段2 是「内部标识统一 + 云侧可替换性」，不该背发布前的隔离债。发布前必须闭环的是数据目录隔离（ADV-09）与更新源禁则（ADV-08），它们属于阶段1 收口。

---

## 1. 评审 1：云侧契约的真实边界

### 1.1 实测契约清单（勘误文档第 4 节）

`base` = `serviceUrl('API', 'https://openfilm.dev')`（`packages/openfilm/studio/server/providers/common.mjs:12-13`，可用 `OPENFILM_API_URL` 覆盖）。

| # | 方法与路径 | 调用点 | 用途 | 自建难度 |
|---|---|---|---|---|
| 1 | `POST {base}/api/connect/token` | `packages/openfilm/studio/server/sign-in.mjs:72` | 授权码换本机 key（**真正的 key 签发**） | 中 |
| 2 | `POST {base}/api/connect/revoke` | `packages/openfilm/studio/server/sign-in.mjs:102` | 吊销 key | 低 |
| 3 | `GET {base}/account/connect`（浏览器页） | `packages/openfilm/studio/server/providers/openfilm.mjs:101` | 授权页（浏览器打开，回调到 127.0.0.1） | 中 |
| 4 | `GET {base}/v1/agent/models` | `packages/openfilm/studio/server/account.mjs:20`、`apps/desktop/src/openfilm-agent.mjs:97` | 内置 agent 的模型目录（OpenRouter 线格式） | 低 |
| 5 | `POST {base}/v1/agent/chat/completions` | 由 `apps/desktop/src/openfilm-agent.mjs:20` 的 `baseUrl={base}/v1/agent` + `api:'openai-completions'` 拼出；`compat` 声明 `thinkingFormat:'openrouter'`（同文件 22-24 行） | **内置 agent 的推理**（流式、工具调用、思考） | 高 |
| 6 | `GET {base}/v1/media/models` | `packages/openfilm/studio/server/providers/openfilm.mjs:108` | OpenFilm 托管的媒体模型目录（音色/图/视频） | 低 |
| 7 | `POST {base}/v1/media/run` + `GET {base}/v1/media/run?key=` | 同文件 `:134`、`:141` | 异步生成媒体（202 → 轮询 → base64 文件） | 高 |
| 8 | `POST {base}/v1/library/search` | `packages/openfilm/src/library-semantic.mjs:77` | 素材向量检索（免费、无账号、2.5s 超时） | 中 |
| 9 | `{libraryBase}/community/...` | `packages/openfilm/studio/server/community-library.mjs:18`、`packages/openfilm/studio/server/library.mjs:60` | 社区素材库下载（`OPENFILM_LIBRARY_URL`） | 低 |

**文档第 4 节的三处勘误**：

1. **「`GET {base}/models`」应改为「`GET {base}/v1/agent/models`」**。`account.baseUrl` 已经是 `{base}/v1/agent`（`account.mjs:42`），两处调用都是 `${baseUrl}/models`，拼出来是 `/v1/agent/models`。测试里写死了这个事实：`packages/openfilm/studio/server/account.test.mjs:40` 断言的就是 `/v1/agent/models`。
2. **「`GET {base}/v1/agent` = 账号 key 签发」不成立**：没有任何代码 GET 这个路径。`account.mjs:42` 只是拼接 base URL，key 的签发在 `POST {base}/api/connect/token`（`sign-in.mjs:72`）。
3. **漏了 `/v1/media/*` 与 `/api/connect/*`**。前者是 Studio 的 OpenFilm 服务商（音色/图/视频），走余额计费；后者是账号体系本身。

### 1.2 自建网关的最小范围与工时（人日）

| 层级 | 内容 | 后端 | 前端 | 联调 | 合计 |
|---|---|---|---|---|---|
| **L0 地址可配 + 契约固化** | 契约清单落成文档 + 一组打桩的契约测试（mock 上游 6 端点） | 2 | 0 | 2 | **4** |
| **L1 薄网关** | 透明转发 6 端点，替换 URL，保留上游为事实源；自己的域名/证书/日志 | 6 | 0 | 3 | **9** |
| **L2 厚网关** | 自有 key 体系 + 余额计费 + `/v1/agent/chat/completions` 上游适配（流式/工具/思考）+ `/v1/media/run` 异步任务系统（上传→排队→产出→base64）+ 向量检索与 embedding | 25–38 | 3 | 6 | **34–47** |
| **附加** | ③a 50 处云服务文案换口径（必须与后端接口同步） | 0 | 3 | 1 | **4** |

**推荐路径：L0 → L1 → 按业务需要决定是否 L2。** 理由：L2 的成本集中在「媒体异步任务系统」与「计费」两处，而这两处的价值取决于是否要摆脱上游计费；如果只是要摆脱品牌与地址绑定，L1 足够（9 人日）。

**L2 的隐藏成本**（不进工时但要提前决策）：上游模型 key 与账单、媒体走网关的带宽（base64 文件）、向量库的存储与 embedding 成本、`/v1/library/search` 的向量数据从哪来（上游素材库是绑定在一起的）。

### 1.3 「内置 agent 无本地兜底」要不要同时设计 BYOK 降级

**结论：要设计「降级可见性」，不要设计本地模型兜底；BYOK 是既有的手动降级路径，但覆盖不全。**

证据：

- 内置 agent 无 key 时直接不可用：`apps/desktop/src/openfilm-agent.mjs:156` 抛 `Sign in to OpenFilm in Settings → Agents or Services.`；上游不可达时被转成一句错误文案（`packages/openfilm/studio/server/account.mjs:28`），**没有自动切换**。
- BYOK 只覆盖三种协议：`apps/desktop/src/agent-roster.mjs:56-58`（`responses` / `chat` / `anthropic`），即文本 + 视觉的对话模型。**媒体（音色/图/视频）不在 BYOK 内**，那些走 `/v1/media/run`。所以「上游挂了就切 BYOK」只救对话，不救媒体。
- 素材检索**已有天然降级**：`packages/openfilm/src/library-semantic.mjs:87-89` 异常时返回 `null` → 只用关键词检索。这一项无需额外设计。

**建议的三级降级设计**：

1. **可见性**（阶段2，1–2 人日）：上游探测失败（`account.mjs:28` 的 error 非空）时，聊天模型菜单直接给出「上游不可达，切换到自带模型」的动作项，而不是让用户从一长串模型里自己找。
2. **自动 failover**（L1 一起做，+1 人日）：不要在客户端做多地址轮询（key 与上游地址一一对应才安全），在网关做：客户端只认一个 base，网关内部按 key 决定走上游还是备用。
3. **本地模型兜底**（阶段3 或不做）：成本最高（模型分发、量化、跨平台推理、显存），价值最低。建议**不做**，除非有明确的离线场景诉求。

优先级：**契约固化/地址可配 > 薄网关（含 failover）> BYOK 可见性 > 厚网关 > 本地兜底**。

---

## 2. 评审 2：release flavor 数据隔离

### 2.1 先说口径文档要改的地方（3 处实现不符）

| # | 位置 | 文档写法 | 实现事实 | 改法 |
|---|---|---|---|---|
| 1 | `BRANDING-SCOPE.md` 3.5 表格 dev / preview 行 | 「实际项目库 = `~/.hhai-studio` 下的库」 | **不成立**。`libraryDefault()` 只看 `OPENFILM_LIBRARY`，否则 `~/Videos/OpenFilm/Projects`（`packages/openfilm/src/locations.mjs:51-52`）。`sharedHome` **不决定**项目库位置 | 表格该两行改为「`~/Videos/OpenFilm/Projects`（外部脚本给了 `OPENFILM_LIBRARY` 时以它为准）」，并加一行说明 `studio-dev.cmd:4` / `studio.cmd:4` 传了 `OPENFILM_LIBRARY=%~dp0projects` |
| 2 | `apps/desktop/src/flavor.mjs:3-5` 顶部注释 | 「sharedHome = 项目库所在的那个 home（默认 `~/Movies/OpenFilm/Projects`）」 | **错误**。`sharedHome()` 只决定**共享 prefs.json** 在哪（`locations.mjs:25`、`:28-35`） | 注释改为：`sharedHome` = 共享 prefs.json 的 home；`library` 才是项目库根；并删掉「默认 ~/Movies/OpenFilm/Projects」这句 |
| 3 | `BRANDING-SCOPE.md` 3.5 表格最后一行（release 导出目录） | 列为需要决策的落点 | 与 `sharedHome` 无关：exports 跟 `OPENFILM_HOME` 走（`locations.mjs:59-61`），**补上 `studioHome` 后自动变成 `~/.hhai-studio/exports`**，不需要额外配置 | 表格注明「release 导出目录 = `~/.hhai-studio/exports`（由 `studioHome` 自动决定，无独立配置项）」 |

**三个概念的职责表**（建议写进口径文档 3.5）：

| 概念 | 决定什么 | 实现 |
|---|---|---|
| `studioHome` | Studio 自己的 home：prefs、key、run.json、exports | `OPENFILM_HOME` → `locations.mjs:19` |
| `sharedHome` | 多个 flavor 共享的那份 prefs.json（`projectsFolder` 等） | `OPENFILM_SHARED_HOME` → `locations.mjs:25` |
| `library` | 项目库根（一项目一目录）；Saved 落在它的同级 | `OPENFILM_LIBRARY` → `locations.mjs:51-52`；Saved = `dirname(library)/Saved`（`:68`） |

### 2.2 推荐写法（比文档建议更好）

文档建议把三项都塞进 `~/.hhai-studio`。我建议**项目库留在可见的 Videos 目录**：

```js
// apps/desktop/src/flavor.mjs:25-33
const STUDIO_HOME = join(homedir(), '.hhai-studio');
const LIBRARY = join(homedir(), 'Videos', 'HHAIStudio', 'Projects');

release: {
  productName: 'HHAIStudio', bundleId: 'dev.hhai.studio', studioPort: 4747,
  studioHome: STUDIO_HOME, library: LIBRARY, sharedHome: STUDIO_HOME,
},
preview: {
  productName: 'HHAIStudio Preview', bundleId: 'dev.hhai.studio.preview', studioPort: 4777,
  studioHome: join(homedir(), '.hhai-studio-preview'), library: LIBRARY, sharedHome: STUDIO_HOME,
},
dev: {
  productName: 'HHAIStudio Dev', bundleId: 'dev.hhai.studio.dev', studioPort: 4757,
  studioHome: join(homedir(), '.hhai-studio-dev'), library: LIBRARY, sharedHome: STUDIO_HOME,
},
```

理由：

1. **dev/preview 也要改 `library`**（现在是 `null` → 回落上游目录）。只改 release 的话，dev 构建仍然往 `~/Videos/OpenFilm/Projects` 写，等于隔离只做了一半。三个 flavor 共享同一个 HHAIStudio 项目库、彼此隔离于上游 OpenFilm —— 这正是上游「Projects are the person's」的设计意图，只是把边界从 OpenFilm 换成 HHAIStudio。
2. **不要把项目库放进 `~/.hhai-studio`**：`Saved` 会跟着落到 `~/.hhai-studio/Saved`（`locations.mjs:68` 取 `dirname(libraryDefault())`），和 prefs.json、key、run.json 混在一个目录；而且 `usableFolder()` 明确禁止把项目库选在 `studioHome`/`sharedHome` 之下（`locations.mjs:138-140`），用户想手工挪回去会被拒。
3. **沿用上游的目录惯例**（作品在 `~/Videos/...` 而不是 dot 目录）：`~/Videos/OpenFilm/Projects` → `~/Videos/HHAIStudio/Projects` 是同级复制，迁移脚本直接搬；Skills 也会跟着落到 `~/Videos/HHAIStudio/Skills`（`apps/desktop/src/main.mjs:702` 用 `dirname(env.OPENFILM_LIBRARY)`），与上游同构，且不污染 `~/.hhai-studio`。
4. 顺带消掉了品牌残留：`~/Videos/OpenFilm/Projects` 这个路径本身就是 ① 类品牌残留。

### 2.3 三个具体提问的答复

**Q：这样设置后 exports 默认落点与 `sharedHome` 语义是否一致？**
一致，但**概念上无关**，不要混谈。规则在 `apps/desktop/src/main.mjs:570`：

```js
...(IDENTITY.studioHome || process.env.OPENFILM_EXPORTS ? {} : { OPENFILM_EXPORTS: app.getPath('desktop') }),
```

有自己 home 的 flavor 不设 `OPENFILM_EXPORTS`，于是 `exportsDefault()`（`locations.mjs:59-61`）落到 `OPENFILM_HOME/exports`。所以 release 补上 `studioHome` 后 exports 自动 = `~/.hhai-studio/exports`，与 dev/preview 各自独立，**不需要在 flavor 里新增任何字段**（flavor 也没有 exports 字段的位置）。`sharedHome` 只管 prefs，不参与 exports。

**Q：`library` 显式设值后，Studio Settings → General 的「项目库位置」会显示为已自定义、失去可迁移性吗？**
**不会，可迁移性反而更好。** `locations()`（`packages/openfilm/src/locations.mjs:122-127`）的 `chosen` 标志只来自 prefs.json 里的 `projectsFolder`：

```js
projects: one(libraryRoot(), libraryDefault(), chosenFolder('projectsFolder') !== null),
```

`OPENFILM_LIBRARY` 不参与 `chosen` 判断。所以设置后 UI 显示的是：`path` = 新默认路径、`default` = 新默认路径、`chosen` = false → 仍然是「默认位置」，用户可以改到任意目录，也可以「恢复默认」回到新默认路径。默认值不再是带 OpenFilm 品牌的路径，是净收益。

**Q：有无更优写法？**
有，三处：① 按 2.2 换成 `~/Videos/HHAIStudio/Projects` 并同步改 dev/preview；② 修 `main.mjs:565` 的优先级（见 2.4）；③ 端口（见 2.4）。

### 2.4 两个必须一起处理的坑

**坑 1｜flavor 的 `library` 会压掉运维的环境变量（行为不一致）**

`apps/desktop/src/main.mjs:565` 当前是：

```js
...((IDENTITY.library ?? process.env.OPENFILM_LIBRARY) ? { OPENFILM_LIBRARY: IDENTITY.library ?? process.env.OPENFILM_LIBRARY } : {}),
```

flavor 优先。一旦给 release 设了 `library`，运维用 `OPENFILM_LIBRARY` 指定别的库（例如 `D:\HHAiStudio\projects`）会被**静默忽略**；而 dev/preview 因为 `library: null`，环境变量反而生效 → 三个 flavor 行为不一致。

改法（flavor 提供默认值，环境变量覆盖）：

```js
const library = process.env.OPENFILM_LIBRARY ?? IDENTITY.library;
...((library) ? { OPENFILM_LIBRARY: library } : {}),
```

**坑 2｜端口仍与上游相同，「彻底隔离」在 release 上不成立**

`flavor.mjs:25` 的 release `studioPort: 4747` 与上游 Studio 的默认端口相同（`packages/openfilm/studio/server/server.mjs:123`）。上游 OpenFilm 在跑时，HHAIStudio 会拿到 `EADDRINUSE`，而 `apps/desktop/src/studio.mjs:147-151` 会退化成随机端口（不崩，但地址每次可能变，影响书签与 agent 命令）。

另外发现一个**既有缺口**：`apps/desktop/src/main.mjs:717-722` 把环境变量传给 agent 的 `openfilm` 命令时，只传了 `OPENFILM_HOME` / `OPENFILM_API_URL` / `OPENFILM_LIBRARY` / `OPENFILM_SHARED_HOME`，**没有传 `OPENFILM_STUDIO_PORT`**。而 `packages/openfilm/studio/client.mjs:43-48` 的兜底路径是硬编码 4747：run.json 丢失时，CLI 会去探 4747，命中上游 Studio 后靠 `home` 哈希比对（`client.mjs:47` vs `server.mjs:1391` `homeTag()`）拒绝误认领 → 于是**另起一个 Studio**，出现双实例。

建议：
- release 换一个独立端口（如 `4748`），或至少在口径文档记录「端口可能被上游占用而漂移」；
- 修 `main.mjs:717-722`，补上 `OPENFILM_STUDIO_PORT`（或让 CLI 的兜底端口从 env 读）。

> 注：`takeOver`（`apps/desktop/src/studio.mjs:67-81`）读的是各自 home 的 `run.json`，home 隔离后不会再互踢；`run.json` 本身在 `studioHome` 下（`server.mjs:1394`），所以「抢锁」问题随 home 隔离一并解决，**唯一残留的共享资源是端口**。

---

## 3. 评审 3：ADV-03（`/api/health` 的 `product` 字段）

### 3.1 影响面（精确清单，已逐个核对）

**生产端（1 处）**
- `packages/openfilm/studio/server/server.mjs:214` — `{ product: 'openfilm-studio', version, home, filmOrigin, ... }`

**消费端（2 处）**
- `packages/openfilm/studio/client.mjs:26` — CLI 找 Studio：`said?.product === 'openfilm-studio'`
- `apps/desktop/src/studio.mjs:51` — 桌面端认领已在跑的 Studio：`health.product === 'openfilm-studio'`

**测试断言（3 处）**
- `packages/openfilm/studio/server/server.test.mjs:818` — deepEqual 整个 health 对象
- `packages/openfilm/studio/server/main.test.mjs:34` — `health?.product === 'openfilm-studio'`
- `packages/openfilm/studio/client.test.mjs:62` — 打桩返回 `{ product: 'openfilm-studio', ... }`

**结论：影响面很小（1 生产 + 2 消费 + 3 测试），可以一次原子改名。**

### 3.2 同名不同义，**不要**一起改

字面量 `'openfilm-studio'` 在仓库里还承担另外两个协议角色，它们属于阶段2「② 内部标识统一」的独立子项：

- **postMessage source**（编辑器 ↔ Studio 跨 frame 协议）：`packages/openfilm/studio/server/bridge.js:208`、`packages/openfilm/studio/server/stage.js:2301`、`packages/openfilm/studio/ui/src/editor/Preview.tsx:177`、`packages/openfilm/studio/ui/src/components/SourcePreview.tsx:368`、`packages/openfilm/studio/ui/src/lib/workspace-resources.ts:113`（测试：`bridge.test.mjs:34`、`timeline-thumbs.test.mjs:194`）
- **localStorage key**：`packages/openfilm/studio/ui/src/lib/studio-version.ts:9`（`'openfilm-studio:reloaded-for'`）

> 全局 sed `'openfilm-studio'` 会同时改掉这三类，bridge 的协议字符串必须成对改且单独评审，**不要混在 ADV-03 这一项里**。

### 3.3 建议顺序（3 步，先无风险再翻值）

**Step 1｜抽常量，值不变（行为中性的重构）**
在 `packages/openfilm/studio/` 下新增（或放进已有的 `studio/server/contract.mjs`）：

```js
export const PRODUCT_ID = 'openfilm-studio';
```

让 `server.mjs:214`、`client.mjs:26`、`apps/desktop/src/studio.mjs:51` 三处都引用它（`apps/desktop` 已能引用 `openfilm/*`，见 `main.mjs:702` 的 `import('openfilm/skills')`，可行）。**此步不改任何字符串值**，先跑通测试。

**Step 2｜一次原子翻值**
`PRODUCT_ID = 'hhai-studio'`，同时更新 3 个测试断言。**不拆成两个版本发布**：只改一端会出现「CLI 认不出 Studio → 另起一个实例」的错配。

**Step 3｜兼容加固（推荐，成本≈0）**
把两个消费端的判断改成白名单：

```js
const isStudio = (said) => said?.product === PRODUCT_ID || said?.product === 'openfilm-studio';
```

服务端单方面翻值，任何一端（desktop 与 packages/openfilm 不同步发版）都不会失联。

### 3.4 兼容性判断

- CLI 与 Studio 同包发布（`packages/openfilm`），版本绑定 → 不存在新旧互认问题。
- 机器上残留的旧版 `openfilm` CLI 探活 4747 时，会因 product 不匹配被拒（`client.mjs:26`），再叠加 `home` 哈希校验（`client.mjs:47` / `server.mjs:1391`）→ **不会误认领上游 OpenFilm 的 Studio**，这是双重保护。
- 因此 Step 3 的白名单是「防不同步发版」的保险，不是必需；但成本几乎为零，建议做。

---

## 4. 归属划分：阶段2 单独立项 vs 发布前必须闭环

### 4.1 发布前必须闭环（阻断级，属阶段1 收口，不挂在阶段2 下面）

| 项 | 内容 | 责任方 | 为什么阻断发布 |
|---|---|---|---|
| **ADV-09** | release flavor 数据目录隔离（`flavor.mjs:25-33` + `main.mjs:565` 优先级 + 端口） | 桌面端开发 | 与上游 OpenFilm 抢 home / run.json / 项目库 / Saved / 端口；且目录名带 OpenFilm 品牌 |
| **ADV-08** | 正式包禁用 `release --official`；更新源换成 HHAIStudio 自己的地址 | 运维部署 | 否则用户从上游拉更新包，品牌与功能被覆盖 |
| **ADV-01b / ADV-07** | ③b 应用自称 30 处 + 2 条错误文案；聊天端 Logo（`apps/desktop/chat/src/components/BrandLogo.tsx`） | 桌面端开发 | 对外品牌自相矛盾 |
| — | 既有上游项目的一次性导入脚本（口径文档 Q4 的配套） | 桌面端开发 | 隔离后用户既有项目不可见（产品决策，需 Chief 拍板 Q4） |

### 4.2 阶段2 单独立项（不阻断发布）

| 项 | 内容 | 建议起止 |
|---|---|---|
| ② 内部标识统一 | CSS 类名、workspace 包名、localStorage key、postMessage source、bridge 协议常量 | 阶段2 主体，单独排期 |
| **ADV-03** | `health.product` 改名（Step 1→2→3）+ 抽常量 | 阶段2 内，1–2 人日 |
| ④ 上游地址与分发通道 | 官网/文档外链（`product-links.ts:5`、`SettingsModal.tsx:42`）换成自有域名；社区素材库地址可配 | 阶段2，2 人日 |
| **L0 云侧契约固化** | 契约清单落文档 + mock 上游的契约测试 + `OPENFILM_API_URL` 的部署说明 | 阶段2，4 人日 |
| **L1 薄网关** | 6 端点透明转发 + failover + 自己的域名 | 阶段2 或阶段3，视 Q1 决策 |
| BYOK 降级可见性 | 上游不可达时给出「切换到自带模型」的动作项 | 阶段2，1–2 人日 |
| ③a 50 处云服务文案 | **仅当** Q1 决策为解耦时才做（须与后端接口同步换口径） | 随 L1/L2 |
| 本地模型兜底 | local-models 框架 | 阶段3 或不做（成本最高、价值最低） |

### 4.3 必须由 Chief / PM 拍板的两项

| # | 问题 | 我的建议 | 影响 |
|---|---|---|---|
| **Q4** | 正式安装版是否与上游 OpenFilm 共用数据目录 | **隔离**（`~/.hhai-studio` + `~/Videos/HHAIStudio/Projects`），既有项目用一次性脚本导入 | 决定 ADV-09 的最终形态；**发布前必须定** |
| **Q1** | 是否彻底解耦上游云服务 | 若 12 个月内无自建计划 → 只做 L0（契约固化 + 地址可配），不做 L1/L2 | 决定阶段2 是否立「服务解耦」子项 |

---

## 5. 建议任务拆解（待 Chief 确认后派工）

| # | 任务 | 归属 | 产出 | 验收 |
|---|---|---|---|---|
| T1 | 按 2.2 改 `flavor.mjs`（三 flavor 的 studioHome/library/sharedHome）+ 修 `main.mjs:565` 优先级 + 补 `OPENFILM_STUDIO_PORT` 传递 + 释放/保留 4747 的决策 | 桌面端开发 | 代码 + 路径对照表 | `flavor.test.mjs` 通过；新实例的 `OPENFILM_HOME`/`OPENFILM_LIBRARY` 落点实测正确；与上游 OpenFilm 同时运行时互不抢 run.json |
| T2 | 更新 `BRANDING-SCOPE.md` 3.5 表格与 4 节契约清单（本评审 2.1 / 1.1 的勘误） | 产品文档 | 文档 | 与源码逐行一致 |
| T3 | ADV-03 三步走（抽常量 → 翻值 → 白名单） | 后端开发（生产端）+ 前端开发（desktop 消费端） | 代码 | 3 个测试断言通过；`/api/health` 返回 `product:'hhai-studio'`；旧 CLI 不误认领 |
| T4 | L0 契约固化：把 6 端点写成 mock 契约测试 + 部署文档（`OPENFILM_API_URL` / `OPENFILM_LIBRARY_URL`） | 后端开发 + 运维部署 | 测试 + 文档 | 换 base 后 6 端点全绿 |
| T5 | 端口方案定案（release 换 4748 / 或接受漂移） | 架构师 + 运维部署 | 结论落文档 | 与 T1 同批改 |

---

## 6. 复核方法（供验收用）

```powershell
# 1. 契约清单核对（应命中 6 个 HTTP 端点）
cd D:\HHAiStudio
Select-String -Path packages\openfilm\studio\server\*.mjs,apps\desktop\src\*.mjs,packages\openfilm\src\*.mjs `
  -Pattern '/v1/agent|/v1/media|/api/connect|/v1/library/search'

# 2. 数据目录隔离核对（release 应有 studioHome/library/sharedHome 三项，且 dev/preview 的 library 不为 null）
node -e "import('./apps/desktop/src/flavor.mjs').then(m=>console.log(m.FLAVORS))"

# 3. product 字段核对（生产 1 处 + 消费 2 处 + 测试 3 处）
Select-String -Path packages\openfilm\studio\server\server.mjs,packages\openfilm\studio\client.mjs,apps\desktop\src\studio.mjs `
  -Pattern 'openfilm-studio'
```
