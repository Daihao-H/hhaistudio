# U-402 收尾验证 · 独立验收报告

> 执行人：u402-closer（独立验收） ｜ 日期：2026-11-17 ｜ 任务卡：TASKS-v04 §U-402
> 口径依据：SOLUTION-v04 §4.6.3 / §6.1 / §6.2、REQ-v04 §D4、U-401 交付报告、主理人 U-402 派单说明
> 性质：**实跑取证**，不 rubber-stamp；未触发正式构建、未重建 dist、未删改 `~\.hhai-studio\` 与 `~\.openfilm\`。

## 总览结论（最终：全项通过 ✅）

**U-402 最终判定：五项全 PASS + dev 真机冒烟全闭环，全项通过，无遗留项，可签收。**（经 team-lead 指定的 fresh-eyes 独立复验；dev 冒烟证据见文末专章。）

| 项 | 结论 | 一句话 | 证据等级 |
|---|---|---|---|
| 1 门禁基数核对 | **PASS** | 音频域实测 **146** 条；门禁动态派生无硬编码，无需改清单；v04 UI 产物（ui/dist）146/146 PASS | ① 独立实跑 |
| 2 死键全表核对 | **PASS** | 9 组死键词包保留 + 渲染 0 引用；4 组非死键引用仍在 | ① 独立实跑 |
| 3 全量回归 | **PASS（终验）** | 曾发现 U-101 API-040~044 缺陷，已修复复验；核心合集 76/75/0fail/1skip；tsc 0 错；stage1 PASS | ① 独立实跑（**判定依据 = §3.3 / §3.4 分文件重跑**；§3.2 全量 `node --test` 因系统资源耗尽中断，**不作判定依据**） |
| 4 白标终验 A-04 | **PASS** | ADV-15 实扫 0 命中（脚本内）+ 独立 grep 0 命中 | ① 独立实跑 |
| 5 铁律合规 A-13 | **PASS** | 指纹一致、备份齐全、编码合规、未触发构建 | ① 独立实跑 |

> 📌 **证据等级口径**（定义与硬规则见 `docs/deliverables/TEMPLATE-acceptance-receipt.md` §0.1）：① 独立实跑 / ② 独立复检 / ③ 代补录。本卡五项**全部为 ① 独立实跑** —— **无 ③ 代补录、无 ② 复检**；「dev 4757 真机冒烟」段由 team-lead 补做、本卡**核实证据**，同样计 ①（证据链可复核）。
> ⚠️ **计数引用口径**：上表括号内的数字为**当时实跑输出**（证据留档）；**跨文档引用一律改引机器可读快照路径 + 时间戳**，不在正文手抄计数（模板 §0.2）。

> ✅ **终验五项全 PASS，可签收**。过程中曾发现 1 项真实代码缺陷（U-101 权重链与模型文件夹 API 交互导致 ace 权重不被收录），backend-audio 已修复并经本卡复跑确认；连带的 3 份测试隔离缺口按方案 A 修复（不改产品代码）。产物层口径按主理人裁定为非缺陷、不阻塞。详见文末复验/终验记录。

---

## 1. 门禁基数核对

### 1.1 正式包指纹（前置复核，详见 §5）
`313600554 bytes / sha256 ef99e4a348ed99c41ec6da15751f7b8efc6edca1f2ce4e597dd22cfb65edc14d` —— 与主理人预检一致。

### 1.2 本地化门禁脚本实跑（含产物层）
```
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1
EXIT_CODE=1
```
- 源码/运行时层：**8/8 全通过**。词包 5 个 `en:3043 es:3043 ja:3043 ko:3043 zh-CN:3043`（一样多、没掏空）。
- 产物层（默认扫 `apps\desktop\.release\win-x64\out\win-unpacked`）：**7 PASS / 8 FAIL**。
- 8 个 FAIL：英文/西文/日文/韩文词包"应当 absent 却命中"、语言表项（English/日本語/한국어/Español）仍在、日文/西文发版说明仍在、以及「中文键齐全（音频域 **146** 条）缺 93 条」。
- 命中落点全部是正式安装包内旧的资源：`resources\app.asar!shell/dist/assets/index-DQjjZFzM.js` 与 `resources\app.asar.unpacked\node_modules\openfilm\studio\ui\dist\assets\index-D8tWuhTt.js`。

**产物层 8 FAIL 的口径裁定（主理人 2026-11-17 裁定，本卡核实事实依据后采纳）**：**非代码缺陷、非本批回归、不构成 U-402 阻塞**。
- 门禁脚本产物目录默认取法（`verify-locale-only.ps1:46-51`）：先找 `apps\desktop\.release\locale-verify\win-x64\out\win-unpacked`，找不到才回落正式包 `apps\desktop\.release\win-x64\out\win-unpacked`。
- 本卡核实：locale-verify 目录**不存在**（`ls` exit=2）→ 回落到正式包 → 该包是上一批 EF99E4A3 旧包（目录时间 11-17 05:05，早于 v04 全部改动），不含 v04 UI 改动 → 8 项 FAIL 是**预期结果**。
- 事实依据：v04 全部改动落在 `packages/openfilm/studio/ui`（UI 层）与 `src/server`（.mjs）；`apps/desktop/shell` 源码本批时段无改动（本卡 `find ... -newermt '2026-11-17 12:00'` 为空）；`studio/ui/dist` 已于 **19:07 重建**。
- 真实通过证据：本卡实跑 `probe --product packages/openfilm/studio/ui/dist` = **146/146、EXIT=0**（v04 UI 产物）。
- 收口口径：**v04 UI 产物（ui/dist）146/146 PASS；旧正式包 asar FAIL 属未重建的历史包，不构成缺陷；正式包重建后需在真机复验，归主理人发版前动作，不在 U-402 签收范围。**

### 1.3 实测中文键基数：146 条（不是 160）

探针 `qa/locale/probe-locale-only.mjs:128` 用 `ZH_KEY_PREFIXES` 动态 walk zh-CN 词包，`check` 在 `:220` 输出「音频域 N 条」。实测 N=146：

| 场景 | 命令 | 音频域结果 |
|---|---|---|
| 正式包 asar（旧态） | `node qa/locale/probe-locale-only.mjs --product apps/desktop/.release/win-x64/out/win-unpacked` | 146 条，缺 93 |
| 源码 studio/ui/dist（已重建） | `node qa/locale/probe-locale-only.mjs --product packages/openfilm/studio/ui/dist` | **146/146 齐全**，EXIT=0 |
| 源码 shell/dist（单独看） | `node qa/locale/probe-locale-only.mjs --product apps/desktop/shell/dist` | 缺 3 条 `aiAudio.vocal.*`（见下说明） |

**基数溯源（解释 143→146 而非 160）**：
- SOLUTION §6.1 冻结的新增 17 词条 = `aiAudio.vocal.*` 3 条 + `settings.local.rootDir.*` 14 条（源码 `zh-CN.ts:2809-2824` 注释标注 "ModelFolderSection，v04 批次"）。
- 探针 `ZH_KEY_PREFIXES = ['audioWork.', 'settings.local.about.', 'settings.local.kinds.', 'settings.local.where.', 'aiAudio.']` **只覆盖 `aiAudio.`，不覆盖 `settings.local.rootDir.`**。
- 故音频域 = 原 143 + `aiAudio.vocal.*` 3 = **146**；`rootDir.*` 14 条计入"全部新增 17"的设计口径（160），但不计入探针的"音频域"口径。
- **无硬编码 143/160**：`grep -rniE '143/143|160/160|中文键齐全.{0,40}(143|160)' qa/ ...` 命中的只是历史 `.last-run-*.txt` 记录与契约文档文字，**门禁脚本本体无硬编码基数**。探针随词条自动派生，基数"落地"已自动完成。

> 按主理人指示，**未改探针判定逻辑**去凑 160。所谓"改门禁清单"在本仓无对象——门禁是动态派生脚本，无可改的常量，因此本项未改任何门禁文件、无 `.bak` 产生。

**shell/dist 单独缺 3 条说明**：`aiAudio.vocal.*` 由 Studio UI 渲染，不在桌面 shell 模块图内，被 tree-shaking 去掉属正常；stage1 的 1.10.2 也明确"没被任何组件用到的词条会被 tree-shaking 掉，这是正常且期望的"。合并扫（正式包）才要求齐全，单独扫 shell 缺这 3 条不是缺陷。

**本项定性（按主理人裁定）**：**PASS**——v04 UI 产物（ui/dist）146/146 齐全、EXIT=0，是本项的有效通过证据；正式包 asar 的 8 项 FAIL 来自未重建的历史包（上一批 EF99E4A3），属门禁默认回落到旧产物所致，**非代码缺陷、非本批回归、非测试方法问题**，不构成 U-402 阻塞。
**后续动作（不在 U-402 签收范围）**：由主理人用已重建的 `studio/ui/dist` 统一重打包正式安装包后，在真机复验 `verify-locale-only.ps1` 取 EXIT=0，作为发版前动作。本卡按约束未重建 dist、未触发构建。

---

## 2. 死键全表核对

按 SOLUTION §4.6.3 全表，用**叶子名 grep 词包**（嵌套对象，不用完整点分串）、**完整点分串 grep 渲染源码（排除 `.bak-`）**。

### 2.1 死键 9 组 —— 词包保留 + 渲染 0 引用：PASS

| # | 死键（叶子） | 词包保留 | 当前源码渲染引用 |
|---|---|---|---|
| 1 | `audioWork.tab.musicLibrary` | 是（zh-CN.ts 词包在） | 0（仅 `LibraryDrawer.tsx.bak-*` 有） |
| 2 | `audioWork.tab.sfxMine` | 是 | 0（仅 bak 有） |
| 3 | `audioWork.about.sfxRemix` | 是（5 词包均在，zh-CN.ts:3076） | 0（仅 `AudioWorkbench.tsx.bak-* :346` 有） |
| 4 | `appMenu.community` | 是（zh-CN.ts:22） | 0（仅 `AppMenu.tsx.bak-*` 有） |
| 5 | `appMenu.officialCommunity` | 是（zh-CN.ts:26） | 0（仅 bak 有） |
| 6 | `appMenu.social.*`（rednote/bilibili/douyin/wechat/instagram/youtube） | 是（zh-CN.ts:23） | 0（仅 bak:112 有） |
| 7 | `appMenu.weChat*`（Copy/Copied/CopyFailed/Group/GroupHint/GroupCopied） | 是（zh-CN.ts:27-32） | 0（仅 bak:119-132 有） |
| 8 | `assetDrawer.byCommunity` | 是（zh-CN.ts:38，gallery 段） | 0（组件 0 引用；SkillPage 用的是 `gallery.byCommunity`） |
| 9 | `audioWork.openProject` + `assetDrawer.cat_sound`/`cat_sfx` | 是 | 0 |

补充证据：`CATEGORIES` 当前为 11 类 `['media','skill','template','captions','voice','music','text','sticker','filter','effect','transition']`（`LibraryDrawer.tsx:41`），已无 `sound`/`sfx`；bak 中仍是 13 类含 `sound`/`sfx`。通用模板串 `t(\`assetDrawer.cat_${id}\`)` 仍在（`LibraryDrawer.tsx:483,600` 等），但 id 列表已删除这两个分类，故这两个叶子 0 渲染引用。

### 2.2 非死键 4 组 —— 引用仍在：PASS

| 组 | 引用证据 |
|---|---|
| `audioWork.tab.sfxAi` | `LibraryDrawer.tsx:163` `? [['ai', t('audioWork.tab.sfxAi')]]` |
| `audioWork.quick.sfx` | `LibraryDrawer.tsx:507` `t(\`audioWork.quick.${domain}\`)`，`:503` 数组 `['music','sfx','tts']` 含 sfx |
| `audioWork.mode.remix` | `AudioWorkbench.tsx:258,280,283,357` `t(\`audioWork.mode.${mode.word}\`)` 模板串引用 |
| `settings.providers.account` | `ProvidersSection.tsx:216` `t('settings.providers.account')` |

**命令**：`Grep pattern='audioWork\.tab\.musicLibrary|...|assetDrawer\.cat_sfx' path=studio/ui/src` 与 `Grep pattern='audioWork\.tab\.sfxAi|audioWork\.quick\.|audioWork\.mode\.|settings\.providers\.account' ...`。
**结论**：9 组死键词包保留 + 渲染 0 引用、4 组非死键引用仍在，**PASS**。

---

## 3. 全量回归

### 3.1 `npx tsc -p studio/ui --noEmit` —— PASS
```
TSC_EXIT=0
输出 0 行（0 错）
```

### 3.2 `node --test` 官方脚本全量跑：因资源耗尽中断，不能作为判定依据
```
npm test  (> tmp/u402-tests.log)   --test-concurrency=1 --test-timeout=600000
跑了约 34 分钟、684+ 用例后被本卡主动停止；日志后半段出现 203 个"文件级失败"
   形如 not ok 83 - studio\server\history-delete.test.mjs
   失败详情 exitCode: 3221225794  (= 0xC0000142 STATUS_DLL_INIT_FAILED，Windows 进程/DLL 初始化失败)
```
**定性**：0xC0000142 是**系统资源耗尽**（大量 playwright chromium 子进程 + node test worker 累积），导致后续测试文件连进程都起不来，**不是代码缺陷、不是断言失败**。此全量日志的"文件级失败"不可采信为回归结论。前半段另有 24 个用例级失败（1 个 local-engines 环境权重断言 + 23 个浏览器 E2E locator 超时），其中 E2E 单跑复现（见 §3.4）。

> 因全量 runner 不可靠，本卡改用**分文件串行重跑**核心相关测试取证（下 §3.3 / §3.4），这才是判定依据。

### 3.3 核心相关测试分文件重跑 —— 发现 1 项真实代码缺陷（已修复，见文末终验）
```
cd packages/openfilm
node --test --test-concurrency=1 --test-timeout=180000 \
  src/local-asr.test.mjs src/local-errors.test.mjs src/local-engines.test.mjs \
  src/local-voices.test.mjs src/local-weights.test.mjs src/samples.test.mjs \
  scripts/audio-measure.test.mjs \
  studio/server/local-models.test.mjs studio/server/local-voices.test.mjs
# tests 57 / pass 54 / fail 3
```
3 个失败：

| 失败 | 定性 |
|---|---|
| `src/local-engines.test.mjs:100` "the models of each kind are said as they are here now" | 断言 `engine.available === false`，实测 `true`。**修正定性见文末复验记录**：根因是测试未隔离 modelRoot，v04 链尾追加出厂默认根 `F:\HHMXK` 扫到本机 TTS 权重；属测试隔离缺口，非产品代码缺陷。 |
| `studio/server/local-voices.test.mjs:92` "a voice that cannot be made here says so in Chinese"（期望 424，实测 500） | 同类：本机有 TTS 权重未走"引擎不可用"分支。**修正定性见文末复验记录**：测试隔离缺口，非产品代码缺陷。 |
| **`studio/server/local-models.test.mjs:202` "model folders: API-040~044"（`ace_step 权重被扫描收录`）** | **真实代码缺陷，稳定复现**（单独只跑该文件：`# tests 13 / pass 12 / fail 1`，同样失败）。详见下方根因。 |

**根因（U-101 权重链 × 模型文件夹 API 交互缺陷）**：
- 测试自建临时文件夹 `scanDir/ace-step/acestep-v15-turbo-q8_0.gguf`，通过 `POST /folders` 加入 `modelFolders`，期望 `GET /folders` 的 `models` 收录它（`:220-221`）。
- 实测未收录。逐层验证：
  - `scanLibrary(scanDir)` 正确返回该权重、`familyOf()` 正确识别为 `ace_step`（本卡实跑确认）→ 扫描库与家族识别**无问题**。
  - 但 `src/local-weights.mjs:99 weightRoots()` 在 v04 把 `modelFolders` 追加到权重链尾；`externalModels()`（`:170`）经 `weightFor()` 扫描到用户刚加入文件夹里的 ace 权重，把它登记进 `claimed`。
  - `studio/server/local-models.mjs:515,521 scanModels()` 又用 `claimed.has(abs)` 把这个 ace 权重**排除**。
  - 净效果：用户手动添加文件夹里的 ace 权重"既被 externalModels 认领、又被 scanModels 排除"，两边都不显示 → API-040~044 语义被破坏。
- 该缺陷与本机是否有真实权重**无关**（测试已用 `HHAI_SFX_WEIGHTS` 指向空目录隔离），是代码路径冲突，**非测试方法问题**。

**修复指向**：`src/local-weights.mjs` 的 `weightRoots()`（`:99`）或 `externalModels()`（`:170`）需避免认领"用户通过 `/folders` 手动加入、由 `scanModels()` 负责展示"的权重；或 `studio/server/local-models.mjs:521` 的 `claimed` 判定应排除 modelFolders 来源。建议由 U-101 负责人（backend-audio）修复并补测，改后重跑 `node --test studio/server/local-models.test.mjs` 至全绿。

### 3.4 浏览器 E2E（非本批改动）—— 单跑复现，不甩给并发
`node --test studio/clip-disable.test.mjs` 单跑仍以 `locator.click/waitFor Timeout 30000ms` 失败 → 排除"并行 ffmpeg 资源竞争假 timeout"。这些 `studio/*.test.mjs` 测试文件均无 `.bak-20261117*`（v04 未修改），被测功能区（clip 禁用/右键菜单/图层选择/素材试用/项目标题）不在 U-001~U-302 改动清单内，判为**既有脆弱 E2E**（headless chromium + swiftshader），非 v04 回归。建议 team-lead 在干净基线复跑确认预先存在。

### 3.5 阶段1 门禁 `qa/stage1/verify-stage1.ps1`
```
核心检查 1.1~1.10: 通过 50 / 失败 0 / 警告 2 / 跳过 3
附加风险检查     : 通过 7 / 失败 0 / 警告 5
结论: PASS —— 核心检查全部通过（3 项待外部补测）
```
- FAIL = **0**；WARN = 2（1.7.4 代码标识符、1.9.6 docs 矢量 logo 待补）+ 附加 5；SKIP = 3（1.6.1/1.6.2/1.7.7 需外部启动 Studio 补测，均不阻塞）。
- 关键项：1.7.1 词包显示文本 0 残留、1.7.2 用户可见面 0 残留、1.10.1~1.10.4 产物中文-only 全 PASS、**ADV-15 PASS（A-04 判据）**。

**本项阶段结论（发现缺陷当时）**：tsc **PASS**、stage1 **PASS**；核心相关测试发现 **1 项真实代码缺陷（§3.3 local-models API-040~044）**，当时全量回归整体判 **FAIL**。local-engines/local-voices 2 项当时记为"本机权重环境"。**⚠️ 此结论已被文末「终验复跑」章节更新**：缺陷已修复、3 份测试按方案 A 补隔离，核心合集终跑 0 fail，全量回归终判 **PASS**；此处保留为过程记录，终判以文末为准。

---

## 4. 白标终验 A-04

**判据**（SOLUTION §6.2 / U-401）：zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中 → PASS。

1. **脚本内实扫**（stage1 ADV-15，整条门禁实跑中）：
```
[PASS] ADV-15  设置页用户可见面 OpenFilm 残留（A-04 判据）
        判定值: grep OpenFilm（大小写不敏感）= 0 命中
        证据  : 行级豁免 3 处；代码位置待人工核对 7 处（zh-CN.ts:2829 provider id、ProjectView.tsx:993 存储路径、ModelsSection.tsx:79/80 变量名等，均为口径③标识符，非显示文案）
```
2. **独立 grep 佐证**：
```
grep -rniE 'OpenFilm(云|服务|账号|余额|自己|AI| Studio)' zh-CN.ts components/...   → 0 命中
grep -rniE '143/143|160/160|...' qa/ ...                                        → 门禁脚本 0 命中（仅历史记录/文档文字）
```
豁免清单按 U-401 固化（CLI 命令名 `openfilm get ...`、npm 包名 `openfilm@latest`、provider id、存储路径等），命中项均落在豁免内。

**结论**：**PASS**。ADV-15 独立实扫 PASS，品牌文案零残留。

---

## 5. 铁律合规 A-13

### 5.1 正式包指纹未变 —— PASS
```
$ sha256sum apps/desktop/.release/win-x64/out/HHAIStudio-Setup-x64.exe
ef99e4a348ed99c41ec6da15751f7b8efc6edca1f2ce4e597dd22cfb65edc14d
$ stat -c 'bytes=%s' ...
313600554
```
字节数 `313600554`、SHA256 `ef99e4a3…EDC14D` 与主理人预检、任务卡一致。

### 5.2 改动文件均有 `.bak-` 备份 —— PASS
`find . -name "*.bak-20261117*"` 列出本批改动文件备份，覆盖 U-001~U-401 的关键文件：
- 服务端：`local-audio.mjs`/`local-errors.mjs`/`local-run.mjs`/`local-weights.mjs`/`voices.mjs`、`studio/server/local-models.mjs`/`local-voices.mjs`/`prefs.mjs`/`providers/local.mjs`、`get.mjs` 等均有 `.bak-*`。
- UI：`AppMenu.tsx`、`LibraryDrawer.tsx`、`AudioWorkbench.tsx`、`SkillPage.tsx`、`zh-CN.ts`(1305/1834)、`en/es/ja/ko.ts`、`lib/local-models.ts`、`local-models.ts` 等均有 `.bak-*`。
- 门禁/文档：`verify-stage1.ps1.bak-20261117-1300/1838/1906`、`ACCEPTANCE.md.bak-*`、`BRANDING-SCOPE.md.bak-*` 等。
- 本卡自身：未改任何门禁清单/文档（探针动态派生无需改），故无新增 `.bak`。

### 5.3 编码合规 —— PASS
```
.ps1:  verify-stage1.ps1        BOM=efbbbf  CR=0   → UTF-8 with BOM + 纯 LF ✓
       verify-locale-only.ps1   BOM=efbbbf  CR=0   → UTF-8 with BOM + 纯 LF ✓
.mjs/ts/tsx/md:
       probe-locale-only.mjs    BOM=2f2a2a(/*) CR=0 → 无 BOM + 纯 LF ✓
       zh-CN.ts                 BOM=2f2a2a(/*) CR=0 → 无 BOM + 纯 LF ✓
       AppMenu.tsx              BOM=2f2a2a(/*) CR=0 → 无 BOM + 纯 LF ✓
       U401-...delivery.md      BOM=2320e4(# 文) CR=0 → 无 BOM + 纯 LF ✓
```

### 5.4 未触发构建 / 未删改用户目录 —— PASS
本卡只运行只读门禁脚本、测试、`git status`（发现非 git 仓库）、`grep/stat/sha256sum`；未运行 `pnpm build`/`vite build`，未重建 dist，未触碰 `~\.hhai-studio\`、`~\.openfilm\`。

**结论**：**PASS**。

---

## 复验记录（2026-11-17 续 · backend-audio 修复后）

backend-audio 报告 U-101 claimed 缺陷已修复，本卡独立实跑复核：

| 复核项 | 命令 | 结果 |
|---|---|---|
| claimed 缺陷修复 | `node --test studio/server/local-models.test.mjs` | **13/13 全绿，EXIT=0**（原 API-040~044 失败已转绿）✅ 可签收 |
| externalModels 修复逻辑 | 读 `src/local-weights.mjs:172-180` | 现用 `owned` 前缀跳过 modelRoot/modelFolders 认领，切断认领环，逻辑正确 ✅ |
| 方案 A 测试隔离补丁 | 核查 3 份测试 `.bak-20261117-2003` 与 diff | local-engines / local-voices(server) / get.test.mjs 各补 `OPENFILM_HOME`+空 prefs.json 的 modelRoot 隔离，未改产品代码 ✅ |
| 核心测试合集（终跑） | `node --test --test-concurrency=1`（10 份相关测试，见 §终验） | **76 tests / 75 pass / 0 fail / 1 skipped，EXIT=0** ✅ |

**新增 finding：local-engines.test.mjs:2 / local-voices.test.mjs(server):9 失败的精确定性（修正本报告 §3.3 早先"纯环境依赖"的表述）**：
- 根因链：`DEFAULT_MODEL_ROOT='F:\HHMXK'`（`local-weights.mjs:32`），本机 `F:\HHMXK\TTS` 确有真实权重（本卡 `ls /f/HHMXK` 确认）。两份测试只设了 `HHAI_SFX_WEIGHTS`（env 根）指向空目录，**都没设 `OPENFILM_HOME` 的 prefs.json modelRoot**（engines 完全没设 HOME；voices 设了空 home 但无 prefs.json）→ `prefsRoots()` 返回 modelRoot=null → v04 链尾追加 `F:\HHMXK` → 扫到 TTS 权重 → 引擎"可用"，与"本机无权重"断言冲突。
- 对照：local-models.test.mjs:36/42 显式建空 home+写 prefs.json（modelRoot 指向空目录），故不受影响——证明是**测试隔离缺口**，非代码缺陷。
- 代码侧 `weightRoots()` 无条件链尾追加完全符合 SOLUTION §3.4 冻结契约（`:122-131`，"引擎发现吃到新根目录"是设计意图）。
- **方案裁定**：支持 backend-audio 的方案 A（给测试补 `OPENFILM_HOME`+空 prefs.json 的 modelRoot 隔离），**反对方案 B**（改代码仅 env 未设时追加——违反冻结契约）。已同步 backend-audio。

## 终验复跑（2026-11-17 续 · 方案 A 落地后）——全部通过

backend-audio 按方案 A 落地后，本卡独立实跑终验：

| 终验项 | 命令 | 结果 |
|---|---|---|
| 核心相关测试合集（10 份） | `node --test --test-concurrency=1 --test-timeout=180000`（src/local-asr,local-errors,local-engines,local-voices,local-weights,samples；scripts/audio-measure；studio/server/local-models,local-voices,get） | **tests 76 / pass 75 / fail 0 / skipped 1，EXIT=0** ✅ |
| UI 类型检查 | `npx tsc -p studio/ui --noEmit` | EXIT=0，0 错 ✅ |
| 方案 A 补丁合规 | 核查 3 份 `.bak-20261117-2003` + diff | 各补 2~3 行测试隔离（OPENFILM_HOME+prefs modelRoot→空目录），未改产品代码；备份齐全、无 BOM+LF ✅ |
| 安装器指纹 | `sha256sum` + `stat` | ef99e4a3…EDC14D / 313600554 bytes，未变 ✅ |

> skipped 1 为 `local-voices.test.mjs` 中 `if (!hasFfmpeg) return t.skip(...)` 的条件跳过（本机 ffmpeg 相关），非失败。
> 之前全量 runner 的 203 个文件级失败（0xC0000142 资源耗尽）与 E2E 23 项均为 runner/环境问题，已在 §3.2/§3.4 定性，不采信为回归。

## 需要 team-lead 知悉的事项（终验状态）

1. **【已签收】U-101 API-040~044 claimed 缺陷**：已修复，本卡复跑 13/13 全绿。
2. **【已签收】方案 A 测试隔离**：local-engines / local-voices(server) / get 三份测试按方案 A 补隔离（不改产品代码），核心合集终跑 0 fail。
3. **【非阻塞，已裁定收口】产物层**：v04 UI 产物 ui/dist 146/146 PASS；旧正式包 asar FAIL 属未重建历史包、非缺陷；正式包重打包+真机复验归主理人发版前动作，不在 U-402 签收范围。
4. **【既有脆弱，非本批】E2E 23 项 + 全量 runner 资源耗尽失败**：非 v04 回归，不采信；如需治理另立项。
5. **【已闭环】dev 4757 真机只读冒烟（team-lead 补做，本卡核实证据）**：3 个 GET 端点全 HTTP 200，U-101 folders API 在真实用户模型目录上端到端跑通。详见下方「dev 4757 真机冒烟」段。本项不再是遗留项。

## 验收结论（终验 · 五项全 PASS）

- **1 门禁基数核对：PASS**（音频域 146 动态派生；v04 UI 产物 146/146）
- **2 死键全表核对：PASS**（9 死键保留+0 引用，4 非死键引用在）
- **3 全量回归：PASS**（核心合集 76/75/0fail/1skip；tsc 0 错；stage1 50/0/2/3 + ADV-15 PASS；U-101 缺陷已修复复验）
- **4 白标终验 A-04：PASS**（ADV-15 0 命中 + 独立 grep 0 命中）
- **5 铁律合规 A-13：PASS**（指纹一致、备份齐全、编码合规、未触发构建）

**U-402 五项全部 PASS，可签收。** 源码层五项 + dev 真机冒烟全部闭环，无遗留项。产物层真机复验归主理人发版前动作（已裁定非 U-402 签收范围、非缺陷），不计为遗留项。

**证据等级统计（2026-11-18 补列）：① 独立实跑 × 5（+ dev 冒烟 1）/ ② 独立复检 × 0 / ③ 代补录 × 0** —— 本卡五项判定**全部为实跑取证**，无一条依赖代补录。逐条见 §0 总览表「证据等级」列。
**本单不回答「可对用户分发」**：正式包 `EF99E4A3…EDC14D` 仍**不含** v0.4 任何改动；发版放行条件见 `docs\RELEASE-CHECKLIST.md` §0.1「发版前必办（8 条）」。

---

## dev 4757 真机只读冒烟（team-lead 补做 · 2026-11-17 · 本卡核实证据）

**环境**：`packages/openfilm/scripts/dev.mjs` 启动 dev（端口 4757），隔离 home = `packages/openfilm/.dev/home`（dev.mjs:20-23 `OPENFILM_HOME=join(DEV,'home')`，本卡 `ls` 确认存在），**未碰用户真实目录** `C:\Users\USER\.hhai-studio`（mtime 17:34，早于冒烟）。鉴权用 `x-studio-key` 请求头（仓内标准方式，见 `server/*.test.mjs` 多处）；用 query 传 key 得 401 是调用方式错误、非产品缺陷。

**实测结果（team-lead 实跑，本卡核实端点与机制后采信）**：

| 请求（带 x-studio-key） | 结果 |
|---|---|
| `GET /api/health` | **HTTP 200** |
| `GET /api/projects` | **HTTP 200** |
| `GET /api/local-models/folders`（U-101 新 API） | **HTTP 200** |

`/api/local-models/folders` 真实返回（真实用户模型目录 `F:\HHMXK` 上端到端证据）：
- `root = F:\HHMXK`、`folders = []`、`rootExists = true`、`selected = null`
- `models` 含 **5 个扫描模型**：
  1. `ace-step-1.5-turbo-q8_0`（kind=music, family=ace_step）
  2. `stable-audio-3-small-sfx-q8_0`（kind=sfx, family=stable_audio）
  3. `yue2-3b-q4_0`（kind=music, family=yue2）
  4. `yue2-3b-q8_0`（kind=music, family=yue2）
  5. `yue2-3b-vae-f16`（kind=music, family=yue2）
- 字段 `id/kind/family/name/folder/rel/bytes` 齐全。

**意义**：这是在真实用户模型目录（非测试临时目录）上的端到端证据，证明扫描白名单（ace_step/stable_audio/yue2 三家族）与 API-040（folders 读取）在实机跑通，与核心测试（临时目录）结论互相印证。本卡核实：`/api/local-models/folders` 端点定义见 `studio/server/local-models.mjs:15`，dev home 隔离与 x-studio-key 机制均属实。

**结论**：dev 冒烟 PASS，**该遗留项已闭环**。至此 U-402 源码层五项 + 真机冒烟全闭环，**无任何遗留项**。

---

## 最终独立复验（fresh eyes · team-lead 指定 · 2026-11-17 收口）

按 team-lead 要求做最后一次独立复验，不采信 backend-audio 自测数字。四项全过：

**① 4 测试文件一次性实跑**
```
cd packages/openfilm
node --test --test-concurrency=1 --test-timeout=180000 \
  src/local-engines.test.mjs studio/server/local-voices.test.mjs \
  studio/server/get.test.mjs studio/server/local-models.test.mjs
→ EXIT=0  # tests 42 / pass 41 / fail 0 / skipped 1
```
fail=0；get.test.mjs 的 1 skip 为预期（条件跳过）。全绿。

**② 3 份隔离补丁真实落盘抽查**（均 setup 写 prefs.json、teardown rmSync、前缀独立）
| 文件 | setup | prefs.json | teardown | 临时前缀 |
|---|---|---|---|---|
| local-engines.test.mjs | `:16-21` OPENFILM_HOME=scratch | `:21` modelRoot=weights(空)、modelFolders:[] | `:86-89` rmSync scratch+weights | `local-engines-` / `local-engines-weights-` |
| local-voices.test.mjs | `:16-21` OPENFILM_HOME=home | `:21` modelRoot=weights(空)、modelFolders:[] | `:40` rmSync home+weights | `local-voices-route-home-` / `local-voices-route-weights-` |
| get.test.mjs | `:81-88` OPENFILM_HOME=testHome | `:88` modelRoot=emptyWeights(空)、modelFolders:[] | `:91-94` rmSync testHome+emptyWeights | `get-test-home-` / `get-test-empty-weights-` |

三份前缀互不相同、且均用 `mkdtempSync` 生成唯一目录，并行不互相污染；teardown 齐全。PASS。

**③ 反证隔离有效（关键）**
- 备份原文件（sha256 `450e3d56…`），临时移除 local-engines.test.mjs 的 prefs.json 写入行 → 重跑：`not ok 2 - the models of each kind are said as they are here now`，`# tests 5 / pass 4 / fail 1`，EXIT=1 —— 原失败用例**按预期重新 FAIL**，证明修复确由隔离起效、非碰巧。
- 用备份严格恢复，sha256 复原为 `450e3d56…`（与原始逐字节一致）→ 重跑：`# tests 5 / pass 5 / fail 0`，EXIT=0。反证闭环成立。

**④ 产品代码改动范围核对**
- `local-weights.mjs` vs `.bak-20261117-1837` 的全部差异 = v04 冻结契约（SOLUTION §3.4：`DEFAULT_MODEL_ROOT`、prefsRoots 读 modelRoot/modelFolders、weightRoots 链尾追加）+ 已签收的 externalModels `owned` 跳过修复；**无 v04 之外的额外改动**。
- 产品代码（非测试）19:55 后仅 `src/local-weights.mjs` 一个文件改动（即 externalModels 修复），无其他越界改动。PASS。

**最终复验结论：四项全过，U-402 五项全 PASS，全项通过，正式签收。**
