# 自测记录 · P0-1 封死服务端默认上游地址 + 模型来源改随包

日期：2026-11-18　执行：g2-upstream　工程根：`D:\HHAiStudio`（Windows / Git Bash / PowerShell 5.1）

## 一、验收标准逐条自测

| # | 验收标准 | 自测方法（真实命令） | 结果 | 证据 |
|---|---|---|---|---|
| 1 | e5 模型已随包落盘，bytes/sha256 与 `models.json` 逐字节一致 | `node --input-type=module -e "…createHash('sha256')…"` 逐项读 `models.json` 的 5 个文件并比对 | 通过，`E5_VERIFY_EXIT=0`。`model_quantized.onnx` 118308185 B `f80102d3…f98c193` MATCH；`vocab.bin` 5581385 B `b3bea46c…646062f` MATCH；3 个 onnxruntime 文件亦 MATCH | `D:\HHAiStudio-backups\20261118-P0-1\e5-verify.log` |
| 2 | 未落盘则从 hf-mirror 下载，不上传站点 | ONNX：`curl -L --fail --retry 3 -o …/model_quantized.onnx https://hf-mirror.com/Xenova/multilingual-e5-small/resolve/main/onnx/model_quantized.onnx` → `curl_exit=0`；`vocab.bin`：`packVocabulary(tokenizer.json)` 由同一镜像的 `tokenizer.json` 生成 | 通过。ONNX 118308185 B / sha 与清单一致；`vocab bytes 5581385` / sha 与清单一致 | `D:\HHAiStudio-backups\20261118-P0-1\tmp-e5\tokenizer.json`；`e5-verify.log` |
| 3 | `libraryHosts()` 不再回落上游，保留 `OPENFILM_LIBRARY_URL` 覆盖；e5 走随包路径 | `git diff -- packages/openfilm/studio/server/library.mjs`；全仓 grep 见第 7 项；断网探针见第 8 项 | 通过。默认值由 `'https://openfilm.dev/library'` 改为 `''`；仍解析逗号分隔的环境变量；随包 `models/multilingual-e5-small/` 由 `builtInRoot()/located()` 命中，不产生 fetch | `library.mjs` diff；`offline-sfx-probe.log` |
| 4 | `DEFAULT_API=''`，无地址时 `remoteAllowed()=false`，中文原因文案 | `node --test packages/openfilm/src/library-semantic.test.mjs …` | 通过。`TARGETED_TEST_EXIT=0`，29 tests / 29 pass / 0 fail；新增用例断言无地址时 `state.base===''`、`reason==='发布库的远端语义排序未配置地址，已停用'`、0 请求 | `D:\HHAiStudio-backups\20261118-P0-1\node-test-targeted.log` |
| 5 | 社区目录只读随包目录；不足以支撑则关闭并给中文文案；不再向上游拉 | 检查随包 8 个 `catalogs/*.json`：均为官方条目，无社区条目要求的 `by`/`revision`/内容寻址 `files`；`node --test …/community-library.test.mjs` | 通过。功能明确关闭：目录刷新不 fetch、目录为空、社区素材一律不可用；导出中文 `COMMUNITY_OFF_REASON`，worker 首次询问记一行中文日志 | `community-library.mjs`；`node-test-targeted.log`；`upstream-grep.log` |
| 6 | `account.mjs`、`providers/openfilm.mjs` 无地址即不可用，不回落上游；第三方服务不变 | `node --test …/service-contract.test.mjs …/account.test.mjs …/providers/openfilm.test.mjs`；`git diff --stat` 核对改动范围 | 通过。`baseUrl=''`、`connection=null`、中文错误；provider 的 `refresh()`/`run()` 在无地址时不请求、给出中文错误，登录入口消失。未改 OpenAI/Anthropic/Azure/Brave/FAL 等任何文件 | `node-test-targeted.log`；`git diff` |
| 7 | 服务端运行时代码上游 URL 字面量命中数 = 0（测试与名单文件除外） | `git grep -n -E 'https?://(openfilm\|openfilng)\.dev' -- packages/openfilm/src packages/openfilm/studio/server ':!*.test.*'` | 通过。命中清单为空，`COUNT=0`；排除项清单另列，不计入 | `D:\HHAiStudio-backups\20261118-P0-1\upstream-grep.log` |
| 8 | 断网场景启动服务完成一次「我的音效」语义检索，无外发请求、日志无上游地址 | `node D:\HHAiStudio-backups\20261118-P0-1\offline-sfx-probe.mjs`（隔离 `OPENFILM_HOME`/`OPENFILM_SHARED_HOME`，`OPENFILM_EXAMPLES_INDEX` 指随包副本，`globalThis.fetch` 拦截所有非本地 URL） | 通过。`PROBE_EXIT=0`；`indexed=1`、`matchSource='semantic'`、`semanticScore=0.8702789666341038`、`externalRequests=[]`；日志 grep 上游地址 = `NONE` | `D:\HHAiStudio-backups\20261118-P0-1\offline-sfx-probe.mjs` / `offline-sfx-probe.log` |
| 9 | 类型检查不新增错误 | `packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\server --noEmit` | 通过。`TSC_EXIT=0`，输出 0 行 | `D:\HHAiStudio-backups\20261118-P0-1\tsc.log` |
| 10 | 铁律：备份、编码、正式包、bak 审计 | 改前逐文件 `cp` 到仓库外；Node 逐文件查 BOM/CRLF；`find . -name '*.bak-*'`；`sha256sum <正式安装包>` | 通过。9 个改动文件 no-BOM / CRLF=0；仓库内 `*.bak-*` = 0；正式包 313600554 B / `ef99e4a3…edc14d` 未变；`models.json` / `release.mjs` / `upstream-links.ts` / i18n 词包未改 | `D:\HHAiStudio-backups\20261118-P0-1\`；安装包 sha 见终端输出 |

## 二、异常场景自测

| 场景 | 期望 | 结果 |
|---|---|---|
| 无 `OPENFILM_API_URL`，但用户已打开远端语义排序 | 不开工、不发搜索词、给中文原因 | 通过。新增单测断言 `asked.length=0`、`reason=REMOTE_NO_ADDRESS_REASON` |
| 无服务端地址，账户连接检查 | 不 fetch、baseUrl 空、错误文案中文 | 通过。service-contract E1 断言 `seen.length` 未增加 |
| 配了社区/库地址仍请求社区目录 | 一律不发 | 通过。社区单测断言 `calls=[]`；service-contract C9 同步改断 |
| 断网且模型未随包（模拟：把随包根指向空目录、缓存缺失） | 抛可降级错误供关键词检索兜底 | 通过。`sfx-semantic.test.mjs` 用 `OPENFILM_BUILT_IN_LIBRARY` 隔离随包模型，避免被“已随包”绕过；g2-types 报红后按同款命令复跑 `node --test --test-concurrency=1 packages/openfilm/studio/server/sfx-semantic.test.mjs` → `RECHECK_EXIT=0`，5/5 通过 |
| 断网且 e5 随包齐全 | 本地 e5 命中 | 通过。见第 8 项，`matchSource='semantic'` |
| 用户显式配置 `OPENFILM_*_URL` 指向自有/第三方服务 | 保持可用 | 通过。`library-semantic`、`account`、`providers/openfilm`、`service-contract` 的单测都以本地 mock 服务为地址跑通 |

## 三、涉及文件清单

新增（仓库外备份/证据与随包模型，不进 git diff 的代码改动）：
- 模型：`packages\openfilm\library\models\multilingual-e5-small\model_quantized.onnx`（118308185 B）、`vocab.bin`（5581385 B）
- 备份与证据：`D:\HHAiStudio-backups\20261118-P0-1\`（含 9 份改前备份、4 份日志、探针脚本）
- 本记录：`deliverables\software-company\P0-1-upstream-selftest-2026-11-18.md`

修改（运行时）：
- `packages\openfilm\src\library-remote.mjs`：`DEFAULT_API=''`；新增 `REMOTE_NO_ADDRESS_REASON`；`remoteAllowed()`/`remoteReason()` 无地址即停用
- `packages\openfilm\src\library-semantic.mjs`：无地址时用统一原因文案，不再有两处硬编码原因
- `packages\openfilm\studio\server\library.mjs`：`libraryHosts()` 只认环境变量；随包 e5 由 `builtInRoot()` 命中
- `packages\openfilm\studio\server\community-library.mjs`：功能关闭，导出中文原因；不 fetch 目录/blob
- `packages\openfilm\studio\server\account.mjs`：无地址不发连接检查，返回中文错误
- `packages\openfilm\studio\server\providers\openfilm.mjs`：无地址无登录入口/`refresh`/`run`，中文错误

修改（单测随契约对齐）：
- `packages\openfilm\src\library-semantic.test.mjs`：新增“无地址也停用 + 中文原因”用例
- `packages\openfilm\studio\server\community-library.test.mjs`：改为断言功能关闭、零请求
- `packages\openfilm\studio\server\sfx-semantic.test.mjs`：断网用例隔离随包根，保留“缓存缺失”覆盖
- `packages\openfilm\studio\server\service-contract.test.mjs`：E1/C9 改为无上游/社区关闭断言

复用未新增重复实现：`serviceUrl()`、`located()/libraryFileFetched()`、`packVocabulary()`、`remoteReason()` 均沿用仓库既有能力。

## 四、未覆盖项 / 遗留问题

1. **范围外上游链接（已即时报备 team-lead）**：`apps\desktop\src\pi-config.mjs:247` 仍有账户链接 `https://openfilm.dev/account` 与 host 名单。不属于我负责的 5 处，也不是 `upstream-links.ts`，未改，待裁定归口。
2. **范围外外发索引（已即时报备）**：`packages\openfilm\studio\server\examples.mjs:29` 启动后后台拉 GitHub examples 索引（非 `openfilm.dev`）。探针用 `OPENFILM_EXAMPLES_INDEX` 指随包副本后全程外发为 0；本卡未改。
3. `semanticState()` 的 `state` 字段仍只看 `libraryCache()`，随包文件就绪时会显示 `absent`（既有行为）。本次未改；实际语义命中与 `semanticScore` 已证明本地 e5 真正加载。若要前端状态条准确显示“随包已就绪”，另开任务。
4. 社区功能按任务书“明确关闭”处理：中文原因目前由 `COMMUNITY_OFF_REASON` 导出并在 worker 日志输出，未新增 i18n 词包键（任务书禁止删词包，也未要求新增 UI 文案）。若产品要在界面上可见，另开任务。
5. 相关目录全量 `node --test`（src + server + providers）运行超过 10 分钟被工具超时终止；截止第 154 个用例 0 失败。以本次 29/29 定向单测与 `tsc` exit 0 为交付依据。
6. **出包阻断（已即时报备 team-lead，建任务 #30）**：e5 文件虽已落盘且哈希全对，但 `packages\openfilm\.gitignore:16` 忽略 `library/models/`；`npm pack --dry-run --json --ignore-scripts ./packages/openfilm` 只列出 `library/models.json`，不含 5 个模型/运行时文件（`npm-pack-dryrun.json`）。`release.mjs:184-199` 目前只复制 `birefnet-lite`，不会复制 e5。需 P0-3 唯一改动人在构建期按 `models.json` 的 `files[]` 复制并校验；本卡按任务书未改 `release.mjs`。
7. 未参与 0.4.0 重建与全量复验（P0-3/P0-6 归口）；正式安装包哈希仅做“未改动”核对。

---

## 五、续做收口：`pi-config` 上游链接 + `examples` 默认外发（2026-11-18）

### 做了什么
- `apps\desktop\src\pi-config.mjs`：删除 BILLING 表中 `openfilm.dev` 一行；其余 OpenAI/Anthropic/OpenRouter/DeepSeek/Google 原样保留。`outOfBalance()` 对无 BILLING 命中的服务（含旧 openfilm.dev 地址）不再给出充值链接，改为通用文案「Switch to another service, then try again.」，不产生 `undefined`。
- `packages\openfilm\studio\server\examples.mjs`：默认读随包 `examples-index/examples.json`（含海报/预览），不再请求任何远端；无随包副本时返回空并导出 `EXAMPLES_OFF_REASON='示例库索引未随包提供，已跳过'`（worker 首次询问记一行）；`OPENFILM_EXAMPLES_INDEX` 覆盖能力保留（本地文件或地址）。
- 同步更新 `apps\desktop\src\pi-config.test.mjs`、`apps\desktop\src\service-contract.test.mjs`、`packages\openfilm\studio\server\examples.test.mjs` 的契约断言。

### 怎么验证
- `node --check apps/desktop/src/pi-config.mjs` → `PI_CONFIG_CHECK=0`；`node --check packages/openfilm/studio/server/examples.mjs` → `EXAMPLES_CHECK=0`。
- `node --test --test-concurrency=1 apps/desktop/src/pi-config.test.mjs apps/desktop/src/service-contract.test.mjs packages/openfilm/studio/server/examples.test.mjs packages/openfilm/studio/server/open-sources.test.mjs` → `PI_EXAMPLES_TEST_EXIT=0`，27 tests / 27 pass / 0 fail（`node-test-pi-examples.log`）。
- `packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\server --noEmit` → `TSC_EXIT=0`，输出 0 行（`tsc-after-pi-examples.log`）。
- agent 相关串行单测：`node --test --test-concurrency=1 apps/desktop/src/agents.test.mjs apps/desktop/src/agent-env.test.mjs apps/desktop/src/pi-agent.test.mjs` → `AGENT_RELATED_TEST_EXIT=0`，63/63 通过（`node-test-agent-related.log`；其间 reg.exe 被安全策略拦启动，不影响退出码与断言）。
- examples 默认读取探针：清空 `OPENFILM_EXAMPLES_INDEX`、`fetch` 全抛错 → `{"examples":2,"firstPoster":"/api/examples/file/one-prompt/look.jpg","networkCalls":[],"reason":"示例库索引未随包提供，已跳过"}`，`EXAMPLES_PROBE_EXIT=0`（`examples-default-probe.log`）。
- 余额文案探针：`outOfBalance({id:'openfilm',baseUrl:'https://openfilm.dev/v1/agent'}, 402)` → `{code:'balance',balance:{provider:'openfilm.dev',url:null},message:'This model service doesn\'t have enough balance for this. Switch to another service, then try again.'}`，无充值链接、无上游品牌，`PI_BILLING_PROBE_EXIT=0`（`pi-billing-probe.log`）。
- `grep -rn "openfilm\.dev\|openfilng\.dev" apps/desktop/src packages/openfilm/src packages/openfilm/studio/server --include=*.mjs | grep -v test` → **0 命中**。
- `grep -rn "raw\.githubusercontent\.com" packages/openfilm/studio/server packages/openfilm/src --include=*.mjs | grep -v test` → `examples.mjs` = 0；仍有 3 条：
  - `fetch-github.mjs:18`（用户主动「Get from GitHub」所需的通用 raw 主机常量，非默认外发）
  - `skill-catalog.mjs:29`（`openfilm/skills` 默认索引，非本次 examples 范围；是否随 v0.4 一并关闭待裁定）
  - `library.mjs:573`（说明性注释）
- 编码：5 个改动文件 no-BOM / CRLF=0；仓库 `*.bak-*`=0；正式包 `313600554 B / ef99e4a3…edc14d` 未变。
- 证据：`D:\HHAiStudio-backups\20261118-P0-1\`（`upstream-grep-pi-examples.log`、`node-test-pi-examples.log`、`tsc-after-pi-examples.log`）。

### 遗留
1. `raw.githubusercontent.com` 的剩余命中如上：`fetch-github` 是用户触发的 GitHub 导入功能；`skill-catalog` 是另一个默认远端索引（`openfilm/skills`），若 v0.4 要求“运行时不默认外发任何上游目录”，需另开任务处理并经产品确认（我未越权改）。
2. 示例的“文件夹”取用：随包索引只有索引与海报，没有每个示例的 `film.html`；无 `OPENFILM_EXAMPLES_INDEX` 指向本地示例副本时，agent 不能再从 GitHub 拉示例文件夹（这是“无副本不拉”的预期降级）。
3. 随包 e5 进构建产物的阻断仍见第四节第 6 项（任务 #30 / g2-update）。

---

## 六、续做收口：无地址时 openfilm 不再出现在 provider 列表（2026-11-18）

### 做了什么
- `packages\openfilm\studio\server\providers\index.mjs`：新增 `configured(p)`，`BUILT_IN` 在构造时过滤掉 `!openfilm.signIn` 的 openfilm。无 `OPENFILM_API_URL` 时它不再是可用 provider（不进 Settings 列表、不参与路由/默认选择）；有地址时照常出现。
- `packages\openfilm\studio\server\providers\index.test.mjs`：把 `OPENFILM_API_URL` 的设置移到动态 `import('./index.mjs')` 之前。原因：provider 在首次读取时固定服务地址，原来“先静态 import、再设环境变量”会让 openfilm 停留在无地址状态，测试实际测的是未配置态。未放宽第 27 行的 `https` 判据。
- 未改 `providers/openfilm.mjs` 的 SITE/SIGN_IN 逻辑；过滤依据就是它无地址时 `signIn` 为空。

### 怎么验证
- 失败复现（修前）：`node --test --test-concurrency=1 packages/openfilm/studio/server/providers/index.test.mjs` → `PROVIDERS_INDEX_EXIT=1`，9 tests / 8 pass / 1 fail，错误 id `openfilm`，`actual: ''`（`providers-index-before.log`）。
- 修后：`node --test --test-concurrency=1 packages/openfilm/studio/server/providers/index.test.mjs packages/openfilm/studio/server/providers/openfilm.test.mjs` → `PROVIDERS_TEST_EXIT=0`，13 tests / 13 pass（`node-test-providers.log`）；单跑 index.test.mjs → `PROVIDERS_INDEX_ONLY_EXIT=0`，9 tests / 9 pass（`node-test-providers-index-only.log`）。
- 反向验证（`providers-reverse-check.log`）：
  - 无地址：`env -u OPENFILM_API_URL node -e "…listProviders()…"` → `{"openfilm":false,"count":17,...}`，列表里没有 openfilm；
  - 有地址：`OPENFILM_API_URL='https://service.example' node -e "…"` → `{"openfilm":true,"signIn":true}`，`pricingUrl` 为 `undefined`，仍走 `signIn||ready` 分支的严格判据。
- 串行合计：providers/index + providers/openfilm + pi-config + desktop service-contract + examples + open-sources + agents/agent-env/pi-agent → `FINAL_SERIAL_TEST_EXIT=0`，103 tests / 103 pass / 0 fail（`node-test-final-serial.log`；reg.exe 被安全策略拦启动，不影响断言）。
- `packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\server --noEmit` → `TSC_EXIT=0`，输出 0 行（`tsc-final.log`）。
- `node --check` 两个改动文件均 exit 0；no-BOM / CRLF=0；仓库 `*.bak-*`=0；正式包 `313600554 B / ef99e4a3…edc14d` 未变。

### 为什么这样修
按 team-lead 裁定：不依赖上游时，openfilm 不应作为可用 provider 出现，也不应为了满足“每个付费 provider 都有 https pricingUrl”的断言硬塞一个假页面。过滤让列表语义自洽；有地址时仍保留原断言，避免用弱化测试换绿。

---

## 七、续做收口：skill-catalog 不再开机自动外发（2026-11-18）

### 做了什么（最小改动，不删 Discover 功能）
- `packages\openfilm\studio\server\server.mjs`：删除 `advertise` 启动分支里的 `readDiscover({ fresh: 60_000 })` 自动刷新；Studio 启动不再请求技能索引。随包快照仍由读取路径的 `seedCatalog()` 落地。
- `packages\openfilm\studio\server\skill-catalog.mjs`：`readDiscover()` 的远端刷新失败改为静默回落：先 `seedCatalog()`，刷新抛错时返回 `readCatalog()`（随包/上次目录）；只有连可用目录都没有时才继续抛错。保留 `INDEX_URL`，它只会在用户打开/刷新 Discover（POST `/api/skills/catalog`）时被使用。
- `packages\openfilm\studio\server\skill-catalog.test.mjs`：原「离线时 `readDiscover()` 必须 reject」改为「离线时返回随包快照、Discover 不报错」，与新契约一致；未删任何 Discover 测试。
- 未改 UI 状态机、未改 `release.mjs`、未碰 g2-tts 的 local-* / providers/local.mjs / get.mjs。
- **未完成 / 按熔断停手**：打开 Discover 标签仍会自动 POST `/api/skills/catalog`，若距上次读取超过 60 秒就会请求远端。要改成“只有显式点刷新才请求”，需同时动 `SkillsPane.tsx`（打开时不再调用 + 始终可见刷新按钮 + 初始 `reading` 状态）、`project-sources.ts`（POST 增加显式 refresh 参数）、`server.mjs`（路由透传）、`skill-catalog.mjs`（readDiscover 分支）= 4 个文件且牵连 UI 状态机，超过“3 文件 / 约 30 行”的熔断线，按 team-lead 指示停手，记为已知遗留。

### 怎么验证
- `node --test --test-concurrency=1 packages/openfilm/studio/server/skill-catalog.test.mjs packages/openfilm/studio/server/core-skills.test.mjs packages/openfilm/studio/server/skill-covers.test.mjs` → `SKILL_CATALOG_TEST_EXIT=0`，9 tests / 9 pass（`node-test-skill-catalog.log`）。
- 启动探针（隔离 HOME、`advertise: true`、`fetch` 拦截非本地 URL）：`node skill-startup-probe.mjs` → `SKILL_STARTUP_PROBE_EXIT=0`，`startupCalls` 只有 `http://127.0.0.1:7860/api/v1/health`，`skillCalls: []`（`skill-startup-probe.log`）。
- 最终串行全量相关：providers/index + providers/openfilm + skill-catalog/core-skills/skill-covers + pi-config + desktop service-contract + examples + open-sources + agents/agent-env/pi-agent → `FINAL_SERIAL_TEST_EXIT=0`，112 tests / 112 pass / 0 fail（`node-test-final-serial.log`；reg.exe 被安全策略拦启动，不影响断言）。
- `packages\openfilm\node_modules\.bin\tsc -p packages\openfilm\studio\server --noEmit` → `TSC_EXIT=0`，输出 0 行（`tsc-final.log`）。
- `node --check` skill-catalog.mjs、server.mjs、providers/index.mjs、providers/index.test.mjs 均 exit 0；no-BOM/CRLF=0；仓库 `*.bak-*`=0；正式包 `313600554 B / ef99e4a3…edc14d` 未变。
- `grep -rn "openfilm\.dev\|openfilng\.dev" apps/desktop/src packages/openfilm/src packages/openfilm/studio/server --include=*.mjs | grep -v test` → **0 命中**。

### 为什么这样修
- 只删“开机自动拉”，保留用户打开/刷新 Discover 的主动刷新能力；`INDEX_URL` 作为用户动作的目标保留，但不进入任何无用户操作的路径。
- 远端不可达时返回 seed/上次目录，UI 的状态从“失败”变为“有旧内容可看”，不阻塞、不报错；这是 team-lead 要求的静默降级。
- 没动 UI 的 `FRESH_MS`/请求状态机：打开 Discover 仍是用户动作，超过 30 行且会影响 Discover 状态机的改动不做。

### 已知遗留的调用链证据
- `packages\openfilm\studio\ui\src\components\library\SkillsPane.tsx:73-81`：`useEffect` 在 `line === 'discover'` 时调用 `sourcesApi.readDiscover(retry ? 0 : FRESH_MS)`；`FRESH_MS = 60 * 1000`（:30）。打开 Discover 标签即触发，不是显式按钮。
- `packages\openfilm\studio\ui\src\lib\project-sources.ts:156-161`：`readDiscover` 发 `POST skills/catalog`，body `{ fresh }`。
- `packages\openfilm\studio\server\server.mjs`（POST `/api/skills/catalog` 处理）：`const catalog = await readDiscover({ fresh })`。
- `packages\openfilm\studio\server\skill-catalog.mjs:230-244`：`readDiscover` 在缓存超过 `fresh` 时调用 `refreshCatalog()`，后者在 `INDEX_URL` 为 https 时 `fetch` 远端。
- 显式刷新按钮目前只在 `discover === 'failed' | 'partial'` 时出现（`SkillsPane.tsx:139`），随包 seed 正常时没有可见刷新入口；因此不能简单去掉打开时的 POST，否则用户无法手动刷新。

### 剩余命中说明
`grep -rn "raw\.githubusercontent\.com" packages/openfilm/studio/server packages/openfilm/src --include=*.mjs | grep -v test` 仍有 3 条：
- `fetch-github.mjs:18`：用户主动“Get from GitHub”所需的通用 raw 主机常量，不是默认外发；
- `skill-catalog.mjs:29`：本次按裁定保留的 `INDEX_URL`，只在用户主动刷新时使用；
- `library.mjs:573`：说明性注释。
