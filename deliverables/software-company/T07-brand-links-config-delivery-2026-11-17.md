# T07 · 上游域名外链配置化（默认值不变）—— 交付报告

> 交付日期：2026-11-17　|　仓库：`D:\HHAiStudio`　|　执行：软件研发团队 · 寇豆码（frontend-links）

## TL;DR

品牌自己的外链（官网 / 账户 / 文档 / 社区 / 创作者渠道 / 更新日志）已收进**一个**新模块
`studio\ui\src\lib\brand-links.ts`，业务组件不再各自拼地址；服务端 `providers\openfilm.mjs` 的品牌地址
也改成可用 `OPENFILM_SITE_URL` 覆盖。**不传任何配置时，所有链接的最终 href 与改动前逐字节一致**
（UI 15 条 + 服务端 5 条，脚本化 diff 全部零差异），第三方 16 条服务商域名一个未动。
UI 887 / 887 测试全绿，服务端 125 / 125 provider 测试全绿，阶段 1 门禁 41 通过 / 0 失败。

## 1. 交付概览

| 项目 | 状态 |
|---|---|
| 交付状态 | ✅ 完成并自测通过 |
| 新增文件 | 2（`brand-links.ts`、`brand-links.test.ts`） |
| 修改文件 | 6（见 §2） |
| 默认值与改前逐字节一致 | ✅ UI 15 条 + 服务端 5 条，diff 零差异 |
| 第三方服务商域名 | ✅ 16 条一个未动（有测试钉住） |
| `node --test`（UI 全量） | ✅ 887 通过 / 0 失败 |
| `node --test`（server providers 全量） | ✅ 125 通过 / 0 失败 |
| `tsc -p studio/ui` | ✅ 我的文件零错误（余 3 条在 `components/library/audio/*`，属 frontend-audio 在改的文件，与本卡无关） |
| `tsc -p studio/server` | ✅ 退出码 0 |
| 阶段 1 门禁（`qa\stage1\verify-stage1.ps1`） | ✅ 总体 PASS：41 通过 / 0 失败 / 2 警告 / 3 跳过 |
| 正式包 / `studio\ui\dist` | **未重建**（按本卡约束） |
| `product.json` / `product.official.json` | **未动**（打包门禁约束） |

## 2. 改动明细

### 2.1 新增 `D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\brand-links.ts`（95 行）

一个常量模块，`DEFAULTS`（现在线上用的地址）+ `CONFIG`（域名到位后改这里）+ `BRAND`（解析后的值）。

- **默认值 = 改前逐字节一致**：`site` / `docs` / `changelog` / `discordZh` / `discordEn` / `discussions` /
  `creatorHandle` / `rednote` / `bilibili` / `douyin`。
- **配置项命名**：`site` / `account` / `docs` / `changelog` / `discordZh` / `discordEn` / `discussions` /
  `creatorHandle` / `rednote` / `bilibili` / `douyin` / `instagram` / `youtube`（共 13 项，全在 `CONFIG` 里）。
- **回落到默认值的三种情形**（都**不抛错**，不会打断设置界面）：
  1. `CONFIG` 里没写这一项 → 用 `DEFAULTS`；
  2. 写了但不是合法值 → 用 `DEFAULTS`（地址须 `http(s)://` 开头；主机名须形如 `host.tld[:port]`；名字不得含空白）；
  3. 写的是空串 / 纯空白 → 视为没写。
- **派生关系**：`siteUrl = https://${site}`、`accountUrl = ${site}/account`、
  `instagram = https://www.instagram.com/${creatorHandle}/`、`youtube = https://www.youtube.com/@${creatorHandle}`
  —— 换域名 / 换账号名时，这几处自动跟着走；也可单独覆盖。
- **`docs` 留空**：`docsUrl = null`。业务方尚未给出文档域名，**不写死猜测域名**（i18n 里的死词条
  `appMenu.docs` 保持原样未动）。

### 2.2 修改 `D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\providers.ts`（2 行）

- 新增 `import { BRAND } from './brand-links.ts';`
- `PROVIDER_SITES` 的 `openfilm` 一项：`'openfilm.dev'` → `BRAND.site`。
  **其余 16 条第三方服务商域名原样保留**（openai / google / azure / elevenlabs / inworld / cartesia /
  openrouter / fal / groq / mimo / doubao / pexels / pixabay / brave / tavily / keenable）。

### 2.3 修改 `D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\product-links.ts`（6 行）

- 新增 `import { BRAND } from './brand-links.ts';`
- `communityChannels()` 的 Discord 双地址、`github` 讨论地址 → 取 `BRAND.community.*`；
- `CREATOR_HANDLE` → `BRAND.creator.handle`；
- `CREATOR_CHANNELS` → `BRAND.creator.channels`（导出形状不变，仍是只读元组，`AppMenu.tsx` 不用改）。

### 2.4 修改 `D:\HHAiStudio\packages\openfilm\studio\ui\src\components\settings\OpenFilmAgentDialog.tsx`（2 行）

- 去掉 `PROVIDER_SITES` 的 import，改引 `BRAND`；
- 官网：`website={{ href: `https://${PROVIDER_SITES.openfilm}`, label: PROVIDER_SITES.openfilm! }}`
  → `website={{ href: BRAND.siteUrl, label: BRAND.site }}`。

### 2.5 修改 `D:\HHAiStudio\packages\openfilm\studio\ui\src\components\settings\AgentsSection.tsx`（2 行）

- 去掉 `PROVIDER_SITES` 的 import，改引 `BRAND`；
- 「账户」按钮：`href={`https://${PROVIDER_SITES.openfilm}/account`}` → `href={BRAND.accountUrl}`。

### 2.6 修改 `D:\HHAiStudio\packages\openfilm\studio\ui\src\components\WhatsNew.tsx`（2 行）

- 新增 `import { BRAND } from '@/lib/brand-links';`，删掉本地常量 `CHANGELOG`；
- 更新日志链接：`href={CHANGELOG}` → `href={BRAND.changelogUrl}`。

### 2.7 修改 `D:\HHAiStudio\packages\openfilm\studio\server\providers\openfilm.mjs`（2 行）

```js
/** The brand's own website: openfilm.dev, or OPENFILM_SITE_URL (our domain, once we have one). */
const SITE = serviceUrl('SITE', service());
...
/* the pages the person opens are the site's own; the endpoints the app calls are the service's */
signIn: { page: `${ACCOUNT}/connect`, token: `${service()}/api/connect/token`, revoke: `${service()}/api/connect/revoke` },
```

- 形状照 `providers\common.mjs:11-13` 的 `serviceUrl(name, fallback)`（环境变量覆盖 + 缺失即回落 + 去尾部斜杠）：
  `OPENFILM_SITE_URL` 覆盖品牌站点，缺失/空白 → 回落到 `service()`（即 `OPENFILM_API_URL` ?? `https://openfilm.dev`）。
- **一处必要的语义拆分**：`signIn.token` / `signIn.revoke` 是**应用调用的接口**，必须留在服务地址上，
  只有**给人打开的页面**（`keysUrl` / `billingUrl` / `signIn.page`）跟随站点地址。
  不拆的话，一旦 `OPENFILM_SITE_URL` 指向别的域名，登录换 token 的接口就会打到错误的 host 上。
  默认值下两者同一台机器，行为与改前完全一致。
- **未碰** `providers\local.mjs` / `local-models.mjs` / `local-voices.mjs` / `account.mjs` /
  `library.mjs` / `community-library.mjs`（避免与 backend-audio、ops-downloader 撞车）。

### 2.8 新增 `D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\brand-links.test.ts`（3 个用例）

把「默认值 = 改前逐字节一致」和「第三方域名一个不动」钉成回归用例（`package.json` 的
`node --test ... studio/ui/src/lib/*.test.ts` 自动纳入）。

## 3. 备份位置（仓库无 git，备份即回退手段）

```
D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\providers.ts.bak-20261117-1230
D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\product-links.ts.bak-20261117-1230
D:\HHAiStudio\packages\openfilm\studio\ui\src\components\settings\OpenFilmAgentDialog.tsx.bak-20261117-1230
D:\HHAiStudio\packages\openfilm\studio\ui\src\components\settings\AgentsSection.tsx.bak-20261117-1230
D:\HHAiStudio\packages\openfilm\studio\ui\src\components\WhatsNew.tsx.bak-20261117-1230
D:\HHAiStudio\packages\openfilm\studio\server\providers\openfilm.mjs.bak-20261117-1230
```

（新增文件回退＝删除；`brand-links.ts` 的演示改动已按 md5 校验还原。）

## 4. 「默认值与改前逐字节一致」对比表

抓取方式：改前 / 改后各跑一次同一脚本（`import` 真实模块 → 打印最终 href 字符串）→ `diff`。
**UI 15 条 + 第三方 16 条 + 服务端 5 条，全部零差异。**

### 4.1 UI 侧

| # | 位置（改前行号） | 改前 href | 改后 href | 一致 |
|---|---|---|---|---|
| 1 | `lib\providers.ts:115` `PROVIDER_SITES.openfilm` | `openfilm.dev` | `openfilm.dev` | ✅ |
| 2 | `components\settings\ProvidersSection.tsx:146` 服务商卡片官网 | `https://openfilm.dev` | `https://openfilm.dev` | ✅ |
| 3 | `components\settings\OpenFilmAgentDialog.tsx:62` 官网 | `https://openfilm.dev` | `https://openfilm.dev` | ✅ |
| 4 | 同上，界面显示的域名文字 | `openfilm.dev` | `openfilm.dev` | ✅ |
| 5 | `components\settings\AgentsSection.tsx:438` 「账户」按钮 | `https://openfilm.dev/account` | `https://openfilm.dev/account` | ✅ |
| 6 | `components\WhatsNew.tsx:15` 更新日志 | `https://github.com/openfilm/openfilm/releases` | 同 | ✅ |
| 7 | `lib\product-links.ts:4` Discord（中文） | `https://discord.gg/dgk4MtNWFZ` | 同 | ✅ |
| 8 | `lib\product-links.ts:4` Discord（英文） | `https://discord.gg/a462Rs88hF` | 同 | ✅ |
| 9 | `lib\product-links.ts:7` GitHub 讨论 | `https://github.com/openfilm/openfilm/discussions` | 同 | ✅ |
| 10 | `lib\product-links.ts:11` 创作者账号名 | `riverisbuilding` | 同 | ✅ |
| 11 | `lib\product-links.ts:15` 小红书 | `https://www.xiaohongshu.com/user/profile/695bfa62000000003700029d` | 同 | ✅ |
| 12 | `lib\product-links.ts:16` 哔哩哔哩 | `https://space.bilibili.com/1229893183` | 同 | ✅ |
| 13 | `lib\product-links.ts:17` 抖音 | `https://www.douyin.com/user/MS4wLjABAAAALPQoqnSDKNMQsR5GNnnx_nwq-rI1MsAyqcZRNuOzKjs` | 同 | ✅ |
| 14 | `lib\product-links.ts:18` Instagram | `https://www.instagram.com/riverisbuilding/` | 同 | ✅ |
| 15 | `lib\product-links.ts:19` YouTube | `https://www.youtube.com/@riverisbuilding` | 同 | ✅ |
| 16 | `lib\providers.ts:115` 其余 **16 条**第三方域名 | openai / google / azure / elevenlabs / inworld / cartesia / openrouter / fal / groq / mimo / doubao / pexels / pixabay / brave / tavily / keenable | **完全未改** | ✅ |

### 4.2 服务端（`studio\server\providers\openfilm.mjs`）

| # | 位置 | 改前 | 改后 | 一致 |
|---|---|---|---|---|
| 1 | `keysUrl` | `https://openfilm.dev/account` | 同 | ✅ |
| 2 | `billingUrl` | `https://openfilm.dev/account` | 同 | ✅ |
| 3 | `signIn.page` | `https://openfilm.dev/account/connect` | 同 | ✅ |
| 4 | `signIn.token` | `https://openfilm.dev/api/connect/token` | 同 | ✅ |
| 5 | `signIn.revoke` | `https://openfilm.dev/api/connect/revoke` | 同 | ✅ |

## 5. 「配置可覆盖」演示

临时在 `brand-links.ts` 的 `CONFIG` 里写下：

```ts
site: 'demo.hhai.studio',
changelog: 'https://demo.hhai.studio/releases',
discordZh: 'https://discord.gg/demo',
creatorHandle: 'demo-creator',
account: 'not a url',              /* 故意写坏 */
youtube: 'javascript:alert(1)',    /* 故意写坏 */
```

跑同一套消费点抓取脚本，输出：

| 消费点 | 覆盖后 | 判定 |
|---|---|---|
| `OpenFilmAgentDialog` 官网 | `https://demo.hhai.studio` | ✅ 跟着变 |
| `AgentsSection` 「账户」按钮 | `https://demo.hhai.studio/account` | ✅ 跟着变（`site` 派生） |
| `WhatsNew` 更新日志 | `https://demo.hhai.studio/releases` | ✅ 跟着变 |
| `ProvidersSection` 服务商卡片 | `https://demo.hhai.studio` | ✅ 跟着变 |
| `AppMenu` 社区（中文） | `https://discord.gg/demo` | ✅ 跟着变 |
| `AppMenu` 创作者 Instagram | `https://www.instagram.com/demo-creator/` | ✅ 跟着变（`creatorHandle` 派生） |
| `account: 'not a url'` | 回落到 `https://demo.hhai.studio/account` | ✅ 非法值被忽略 |
| `youtube: 'javascript:alert(1)'` | 回落到 `https://www.youtube.com/@demo-creator` | ✅ 非法值被忽略 |
| `docs`（没配） | `null` | ✅ 仍无文档地址 |

**改回默认值后**（`md5` 校验文件已还原为 `21d4073c2e1cdbeab4c1be91eb181905`），
同一脚本输出与默认态 **逐字节相同**（`diff` 零差异）。演示改动**未留在代码里**。

服务端同理：

| `OPENFILM_SITE_URL` | `keysUrl` | `signIn.token` |
|---|---|---|
| 未设 | `https://openfilm.dev/account` | `https://openfilm.dev/api/connect/token` |
| `https://hhai.studio/` | `https://hhai.studio/account` | `https://openfilm.dev/api/connect/token`（接口留在服务上） |
| `'   '`（空白） | `https://openfilm.dev/account`（回落） | 同上 |

## 6. 测试结果

| 范围 | 命令 | 结果 |
|---|---|---|
| UI 全量 | `node --test --test-concurrency=1 studio/ui/src/editor/*.test.ts studio/ui/src/lib/*.test.ts studio/ui/src/components/*.test.ts studio/ui/src/components/library/sfx/lib/*.test.ts` | ✅ **887 通过 / 0 失败** |
| 其中新用例 | `studio/ui/src/lib/brand-links.test.ts` | ✅ 3 通过 / 0 失败 |
| 服务端 providers 全量 | `node --test --test-concurrency=1 studio/server/providers/*.test.mjs` | ✅ **125 通过 / 0 失败** |
| 服务端契约（`C1/C10` 钉住 keysUrl/billingUrl/signIn） | `studio/server/service-contract.test.mjs` | ✅ 通过 |
| 服务端全量 | `node --test --test-concurrency=1 studio/server/*.test.mjs` | 1 条 **超时**：`export-ranges.test.mjs` 的多段拼接用例（120s 超时，ffmpeg 重活）。**单独重跑该文件 2/2 通过** —— 是并行跑测试时机器负载导致的超时，与本卡无关（该文件不碰外链） |
| 类型检查 | `tsc -p studio/ui` | 我的文件零错误；余 3 条 TS6133 在 `components\library\audio\{AudioDropZone,AudioModelBar,MyVoices}.tsx`（frontend-audio 在改的文件，与本卡无关） |
| 类型检查 | `tsc -p studio/server` | ✅ 退出码 0 |

## 7. 阶段 1 门禁（`qa\stage1\verify-stage1.ps1`，1.7 系列）

总体 **PASS**：核心 41 通过 / 0 失败 / 2 警告 / 3 跳过。

- `1.7` 白标化完整性：4 通过 / 0 失败 / 1 警告（`1.7.4` 命中 `apps\desktop\src\openfilm-agent.mjs:30` 的代码标识符，**不是本卡改动**）/ 1 跳过（`1.7.7` 未传 `-StudioPort`）。
- `ADV-08B`「用户可见官网外链待换」：**PASS**（改前也是 PASS —— `product-links.ts` 本来就没有 `openfilm.dev`）。
- `ADV-06`「UI 构建产物存在」：**WARN**（`studio\ui\dist` 与源不同 —— 按本卡约束**未重建 dist**）。

### ⚠️ 需要 QA 负责人知道的一处盲区扩大（**我没有改门禁脚本**）

`ADV-15`「设置界面可见上游域名」现在判 **PASS**，但**这是语法性的假通过**：

- 该项的判据是「`providers.ts` 里出现 `openfilm: 'openfilm.dev'` 字面量」且「设置页组件里出现 `PROVIDER_SITES.openfilm`」；
- 本卡把字面量搬到了 `brand-links.ts`、组件改用 `BRAND.*`，两处判据都不再命中 → 判 PASS；
- **运行时默认值没变，界面现在显示的仍然是 `openfilm.dev`。**

**已交主理人转 QA 落地的新判据（值层，已实测验证）**：
在 3 个「值来源文件」里按 `openfilm\.dev` 扫**代码区**（跳过注释），命中 > 0 ⇒ WARN（D-04 口径不变，永不 FAIL）：

| # | 文件 | 承载位置 | 当前命中 |
|---|---|---|---|
| 1 | `…\studio\ui\src\lib\brand-links.ts` | 第 12 行 `site: 'openfilm.dev',`（`DEFAULTS.site`） | ✅ 1 处 |
| 2 | `…\studio\server\providers\openfilm.mjs` | 第 90 行 `serviceUrl('API', 'https://openfilm.dev')` | ✅ 1 处 |
| 3 | `…\studio\ui\src\lib\providers.ts` | 第 116 行 `openfilm: BRAND.site,` | 0 处（兜底用） |

所有会渲染出的 `openfilm.dev` 都溯源到上表那 2 个字面量：`BRAND.site` ← `DEFAULTS.site`；
`BRAND.siteUrl` / `BRAND.accountUrl` ← `site`；`PROVIDER_SITES.openfilm` ← `BRAND.site`；
服务端 `SITE` ← `service()` 的 fallback；`ACCOUNT` / `keysUrl`(第100行) / `billingUrl`(第101行) /
`signIn.page`(第103行) ← `SITE`。

**必须同时扫服务端那一个文件**（实测：只换 UI 域名、服务端不动时，「设置 › 服务」的账户按钮渲染
服务端下发的 `provider.keysUrl`，仍显示 `https://openfilm.dev/account`）。

**匹配模式必须带 `.dev`**：`changelogUrl` 与 `discussions` 含 `openfilm` 但不含 `openfilm.dev`，宽模式会误报。

实测验证（原型脚本，未落仓库）：

| 场景 | 值层命中 | 判定 |
|---|---|---|
| 正例：当前状态（未换域名） | 6 处 | WARN ✅ |
| 负例：只把 UI 换成 `hhai.studio`、服务端不动 | 3 处（服务端） | 仍 WARN ✅ |
| node 不可用 → 退化为静态扫描 | 2 处 | WARN ✅（不会假通过） |

**我没有改门禁脚本**（不在本卡允许改动的文件清单内，`frontend-locale` 正在改同一文件，且改门禁让自己通过不合适）。

## 8. 已知限制 & 域名到位后的替换步骤

### 8.1 已知限制（如实写）

1. **UI 与服务端是两个配置点**：UI 侧改 `brand-links.ts`；服务端改环境变量 `OPENFILM_SITE_URL`。
   两边**不会自动同步** —— 只改一边时，「设置 › 服务」里的「账户」按钮（读服务端的 `provider.keysUrl`）
   与「设置 › 智能体」里的「账户」按钮（读 UI 的 `BRAND.accountUrl`）会指向不同域名。
   换域名时**两边都要改**。
2. **改了 UI 源码必须重建 UI 产物**：`brand-links.ts` 的值被编译进 bundle。本卡按约束**未重建**
   `studio\ui\dist`（门禁 `ADV-06` 因此保持 WARN），换域名上线前必须重建一次。
3. **文档地址仍为空**（`BRAND.docsUrl = null`）：业务方未给域名，不写猜测值；UI 里目前也没有文档入口
   （`i18n/zh-CN.ts:21` 的 `appMenu.docs` 仍是零消费点的死词条，本卡未动 i18n）。
4. **`ADV-15` 门禁盲区扩大**（见 §7）：需要 QA 补判据。
5. **「贡献素材 / 贡献服务商」两个上游链接保持硬编码不动**（`components\library\LibraryDrawer.tsx:562`、
   `components\settings\ProvidersSection.tsx:26`）：它们指向上游仓库，不是「品牌外链」，按卡面要求不动。
6. **服务端 `signIn.token/revoke` 不跟随 `OPENFILM_SITE_URL`**：这是有意的（接口在服务地址上），
   但如果将来「品牌站点」要自己代理 `/api/connect/*`，得把这两个也改回跟 `SITE` 走。

### 8.2 域名到位后的替换步骤

1. 打开 **`D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\brand-links.ts`**，
   在 `CONFIG` 里写下要换的项（只改这一个文件，不动任何业务组件）：
   - 官网：`site: 'hhai.studio'`（不带 `https://`）；`siteUrl` / `accountUrl` 会自动跟着变；
   - 文档（若业务方给了）：`docs: 'https://docs.hhai.studio'`；
   - 更新日志 / 社区 / 创作者渠道：按需写 `changelog` / `discordZh` / `discordEn` / `discussions` /
     `creatorHandle` / `rednote` / `bilibili` / `douyin` / `instagram` / `youtube`。
   - 写错了（不是 `http(s)://` 开头的地址 / 不是主机名 / 含空白的名字）会自动回落默认值，不会打断界面。
2. **服务端**：给进程加环境变量 `OPENFILM_SITE_URL=https://hhai.studio`
   （桌面端打包要写进 `apps\desktop` 的启动环境；dev 直接设环境变量即可）。
3. **重建 UI 产物**：`pnpm --filter openfilm build:ui`（本卡未重建，正式发布前必须重建一次）。
4. **复跑门禁 1.7 系列**：`qa\stage1\verify-stage1.ps1`（至少复跑 `1.7` 与 `ADV-15`；
   `ADV-15` 的判据需按 §7 先补上 `brand-links.ts`）。
5. **不需要**改 `product.json` / `product.official.json`（打包门禁要求两文件深度相等，本卡没碰）。
6. **不需要**改 i18n 词条、第三方服务商域名、上游仓库链接。
