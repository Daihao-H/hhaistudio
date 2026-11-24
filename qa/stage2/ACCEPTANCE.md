# 阶段2 验收清单 · 音效库 / AI 生成 / 画布隐藏 / 外链下线

> 版本：v1（2026-11-16）
> 范围：阶段2 的四块改造 —— T1 外链下线、T2 本地音效库 + AI 音效/音乐、T3 隐藏画布，以及后续的 T4/T5/T6。
> 门禁脚本：`qa\stage2\verify-stage2.ps1`
> 上游口径文档：`docs\brand-scope\BRANDING-SCOPE.md`（v6）

---

## 0. 当前结论

**2026-11-16 19:20 实机验收：32 PASS / 4 FAIL / 1 WARN / 4 SKIP，退出码 1。**

- **4 个 FAIL 全部是 T4（清除残留上游外链）的待办**，T1 已完工的部分全部 PASS。
- **1 个 WARN** 是口径 ③ 的内部技术标识符残留（已裁定搁置，阶段2 不启动）。
- **4 个 SKIP** 是 T6（UCS 分类）尚未落地 —— 该项标记为「未落地即 SKIP，不阻塞」。
- T5（常驻 HTTP 引擎）尚未落地，静态项记 SKIP。

**执行命令**：
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage2\verify-stage2.ps1 -StudioPort 4757 -StudioKey <key>
```

---

## 1. 三份外部回执的独立复核结论

> 外部 agent 的回执单**不照单全收**。下表是我在仓库里逐条复核的结果。

### 1.1 T1 · 下线上游官网外链 —— ✅ 已落地，复核通过

| 回执声明 | 复核结果 |
|---|---|
| `product-links.ts` 删除 `PRODUCT_LINKS` | ✅ grep 0 命中 |
| `SettingsModal.tsx` 删除 `LINKS` 与底部渲染块 | ✅ grep 0 命中 |
| `AppMenu.tsx` 删除 feedback / star 两行 | ✅ grep 0 命中 |
| `link` 辅助函数一并删除（因 `noUnusedLocals`） | ✅ 合理 —— `tsc --noEmit` 退出码 0 |
| 715 项测试全绿 | ⚠️ 只跑了 `ui/src/lib/*.test.ts`，覆盖面窄 |

**回执里「范围外发现」的一处**：`link` 函数删除**超出了我原任务书的描述**（我写的是「保留以防万一」），但 agent 依据 `noUnusedLocals` 判断删除是必要的 —— **这个修正是对的**，已采纳。

### 1.2 T2 · 本地音效库 + AI 音效/音乐 —— ✅ 已落地，复核通过

| 回执声明 | 复核结果 |
|---|---|
| 新增 8 个后端文件 + 19 个前端文件 | ✅ 逐个 `Test-Path` 核对，全部存在 |
| `scanLibrary` 返回 13 条 | ✅ 源仓 HHSFXMX 实测 6 个 GGUF 在位 |
| `ace-step-1.5-turbo` 6.19GB / `stable-audio-3-small-sfx` 1.68GB | ✅ `/api/local-models` 实测 `bytes` = 6,185,468,096 / 1,683,576,512，**与权重实际字节数完全一致** |
| 两个模型 `installed: true, on: true` | ✅ 实测确认 |
| 路径穿越 403 | ✅ 实测：`C:\Windows\win.ini` → 403；相对路径 `..\..\win.ini` → 403 |
| 生成物落 `assets/audio/{sfx,music}/` + 进 `Saved/generated/` | ✅ API 链路确认（`/api/saved/files` 200） |
| 纯函数 128 个用例逐字移植 | ✅ 实测 `sfx/lib/*.test.ts` + `sfx-library.test.mjs` + `local-weights.test.mjs` = **142 tests / 142 pass / 0 fail** |

**回执里的一处事实错误**（不影响交付，但影响后续判断）：
> 回执 §5.1 称「`audiocpp_server.exe` 缺 `--config` 直接退出，在这版二进制上**已不成立**」。

**实测结论相反**：`--config` 仍是必需的（`missing required --config argument (or use --ui for the native WebUI)`）。
真正的新事实是：**`--ui` 模式可免 config 启动**，但它的 `ui_management` 为 false，模型注册接口 403。
→ 正确解法是 `{"models":[],"ui_management":true}` 的配置文件 —— 已实测可用。详见 §4。

**回执里的一处表述需要澄清**：
> 回执 §5.3 说 `get.mjs` 的 `sec` 上限「sfx 22 秒 / music 300 秒」是本轮新增的收紧。

**核对源仓后确认：不是收紧。** 上游 `D:\HAIStudio\Openfilm1` 的 `get.mjs:81` 原本就是 `min: 0.5, max: 22`（music 同为 `min 3, max 300`）。T2 的改动是**纯增量**（加 `seed` / `steps` / `lyrics` / `style` 可选键），**既有键与语义未动，无回归**。

### 1.3 T3 · 隐藏画布 —— 已于 0.6.6 反向执行（D-19 解锁）

| 回执声明 | 复核结果（0.6.6 现状） |
|---|---|
| `CANVAS_HIDDEN = false` | ✅ `ProjectView.tsx` 常量为 false，入口恢复 |
| keymap 恢复 `work-mode`（⌘E） | ✅ `keymap.ts` 已加回 |
| 画布容器按需挂载 | ✅ `canvasKept \|\| canvasOpen` 时渲染 `CanvasView` |
| 示例库画布预览恢复 | ✅ `ExamplesGallery.tsx` 重新懒加载 `CanvasPreview` |
| 胶片画幅代码（`canvas-fit.ts` / `changeCanvas`）未误伤 | ✅ 未动 |
| 后端画布能力保留 | ✅ `POST /api/canvas` 实测 200；`CORE_SKILLS` 仍含 `'canvas'` |
| 画布测试去 skip | ✅ 6 个测试文件恢复原断言 |

**回执里的一处任务书勘误（回执是对的，我的任务书是错的）**：
> 我原任务书写「`GET /api/canvas` 返回 200」。实际路由 `agentCanvasRoute` **只收 POST**，GET 明确 404。

回执改用 `POST /api/canvas` + `GET /api/projects/:id/canvas` 验收，**这个修正正确**，已采纳。

**回执里的一处不准确表述**：
> 「`library/sfx/` 未碰 —— 并发开发中的目录」

仓库里**不存在** `packages/openfilm/library/sfx/`（该目录下是 `catalogs / effects / filters / motions / sounds / stickers / templates / text / transitions`）。agent 指的是 `studio/ui/src/components/library/sfx/`。**表述有误，行为无误。**

---

## 2. 回归基线（2026-11-16 实测）

### 2.1 环境事实（**每个 agent 都要知道**）

| 事实 | 说明 |
|---|---|
| **`TEMP` 必须设成长路径** | 本机 `os.tmpdir()` 返回 8.3 短路径 `C:\Users\ADMINI~1\...`，Node 24 的 libuv 在 `fs.watch` 上会崩（`Assertion failed: !_wcsnicmp(...)`, `fs-event.c:72`）。长路径下 studio 套件 15 fail → 1 fail |
| **`npx --yes pnpm@9.15.9` 会被拒** | npx 安全策略：`The version 9.15.9 of pnpm is unsafe, please use version 10.0.0 or later`。**用 `pnpm@10.15.0`** |
| **全量套件约 7 分钟，不是挂死** | 逐文件实测：`timeline.test.mjs` 173s + `render.test.mjs` 132s + `look.test.mjs` 44s + `seekable.test.mjs` 30s，其余都快。**没有任何测试挂死** |
| **全量套件要用 tee 落盘** | 直接 `| Select-String` 会缓冲到结束才输出，看起来像挂了 |

### 2.2 src 套件（逐文件实测，全绿）

```
browser-memory 0.6s / browser-pool 0.4s / captions 0.1s / clip-motion 0.1s
doctor 1.6s / encoders 1.0s / film-doc 0.1s / host 10.1s / host-clock 0.9s
library-search 1.5s / library-semantic 0.4s / library-words 0.2s
local-asr 0.1s / local-weights 0.1s / locations 0.1s / loudness 6.6s
overrides 0.1s / problems 0.2s / rate 0.1s
render 132.3s / render-ranges 0.1s / render-resume 4.0s / samples 0.1s
seekable 29.9s / shared 4.6s / skills 3.3s / timeline 173.1s / look 44.2s
```
**结果：全部 ok，0 fail。**

### 2.3 server 套件（2026-11-16 19:33 全量实测）

```
node --test --test-concurrency=1 --test-timeout=600000 \
  "D:/HHAiStudio/packages/openfilm/studio/server/*.test.mjs" \
  "D:/HHAiStudio/packages/openfilm/studio/server/providers/*.test.mjs"

→ tests 882 / pass 856 / fail 4 / skipped 22 / cancelled 0 / todo 0
```

**4 个失败全部是 `studio/server/stage.test.mjs` 的字体度量断言**（与阶段1 基线完全一致，**T1/T2/T3 未引入任何新失败**）：

| 用例 | 断言 | 位置 |
|---|---|---|
| a title with its subtitle inside it | `the box hugs the words (52)` | `stage.test.mjs:257` |
| a layer restyled leaves the others where they are | `the words beside it did not move ([81.5,71], was [82.3,71])` | `stage.test.mjs:334` |
| a hold kept before gives way | `kept with its hold, the words are where they were ([81.5,71], was [82.3,71])` | `stage.test.mjs:374` |
| more words leave the others where they are | `the words beside it did not move ([62.1,53], was [61.6,53])` | `stage.test.mjs:438` |

> 都是 0.5–0.8px 的**字体渲染亚像素差** —— 本机字体度量差异，非代码缺陷。与阶段1 的 P4 是同一批。

### 2.4 T2 新增测试（实测）

```
node --test "…/sfx/lib/*.test.ts" "…/sfx-library.test.mjs" "…/local-weights.test.mjs"
→ tests 142 / pass 142 / fail 0 / skipped 0 / duration 1665ms
```

### 2.5 已知基线失败（与阶段2 无关，别去追）

| 用例 | 现象 | 判定 |
|---|---|---|
| `studio/server/stage.test.mjs` 4 条 | 文字排版像素差（`[81.5,71]` vs `[82.3,71]`） | 环境字体度量差异 |
| `apps/desktop/bench/agent-outdated.test.mjs` | 等 `Claude Code 2.1.288 is older than the 2.1.308` | 版本号写死 |
| `apps/desktop/bench/activity-layout.test.mjs` | 聊天工具卡 DOM 断言 | 既有失败 |
| `apps/desktop/bench/openfilm-agent.test.mjs` | 模型弹层断言 | 既有失败 |
| `studio/timeline-range-clear` | 全量并发下偶发超时，单跑 1.69s 通过 | 偶发 |

---

## 3. 本次新发现的、对下一轮有决定性影响的事实

### 3.1 ★ HTTP 常驻引擎完全可行（推翻了我原任务包的说法）

原 T2 任务包 §1.8 关键发现 8 写的是「HTTP 模式需要 config，源仓没有现成 server.json → 本任务只做 CLI 模式」。

**本次实测把它完全解决了**：

| 观测 | 结果 |
|---|---|
| `audiocpp_server.exe --config <file> --port N` | **可用** |
| 最小可用配置 | **`{"models": [], "ui_management": true}`** |
| `POST /v1/models/load` | body `{path, id, family, task}` → `{"id":"sa","loaded":true}`（**`id` 必填**） |
| `POST /v1/tasks/run` | body **`{model, request}`**（两层）→ `{audio(base64 WAV), sample_rate, channels, timing}` |
| 首次调用 | **12.9s**（含模型加载） |
| **第二次调用（模型常驻）** | **1.56s**（`rtf=0.646`） |
| base64 解码后 WAV 大小 | **529,244 字节 —— 与 CLI 产物字节数完全一致** |
| `/health` 的 `models` 计数 | 加载后 = 1；**等 100 秒仍是 1**（未被自动卸载） |
| `POST /v1/models/unload` | `{"id":"sa","loaded":false}` ✅ |
| ⚠️ `GET /v1/health` 的 `models` | 是**已注册**数，不是**已加载**数 —— 判断是否在显存里要看 `GET /v1/models` 的 `loaded` 字段 |
| ⚠️ `POST /v1/tasks/stream`（SSE） | **不可用**：`configured model does not provide streaming execution` —— 音乐/音效家族 spec 里只有 `modes:["offline"]` |

→ 已据此写出 **T5 任务包**（`docs/tasks/T5-resident-ai-engine.md`），含完整 API 契约。

### 3.2 ★ Vulkan 构建对 ACE-Step 必崩，CUDA 构建正常

| 构建 | 家族 | 结果 |
|---|---|---|
| Vulkan（`deps\audio.cpp\` 根目录 exe） | `ace_step` | ❌ **崩溃 `0xC0000005`**，192.7s（模型加载完才崩，weights buffer 2277MB 已分配） |
| Vulkan | `stable_audio` | ✅ 15.4s |
| CUDA（`deps\audio.cpp\cuda12.4\` exe） | `ace_step` | ✅ 41.6s（rtf 4.06） |
| CUDA | `stable_audio` | ✅ 首次 51.4s / **二次 1.8s**（rtf 0.36） |

> 51.4s 是 **1.14GB `ggml-cuda.dll` 冷加载**，不是模型慢。
> **引擎探测必须优先 CUDA 构建。**

### 3.3 yue2 的 `style` 是必填

`model_specs/yue2.json` 的 `options.request` 里 `style` 是 `required: true`。不给会直接退出：
`audiocpp_cli failed: Yue2 requires non-empty style`。

---

## 4. 下一轮任务包（可并行，已写好）

| 包 | 文件 | 规模 | 状态 |
|---|---|---|---|
| **T4** | `docs\tasks\T4-remove-residual-upstream-links.md` | 0.5 人日 | 待执行 |
| **T5** | `docs\tasks\T5-resident-ai-engine.md` | 3–5 人日 | 待执行 |
| **T6** | `docs\tasks\T6-ucs-taxonomy.md` | 2–3 人日 | 待执行 |

**三包无文件交集，可并行。**

### 4.1 T4 · 清除残留的上游外链（3 处）

T1 的回执自己发现了这 3 处（不在原验收范围内），我已独立复核**全部真实存在**：

| 位置 | 内容 |
|---|---|
| `LibraryDrawer.tsx:526-527` | 素材库侧栏「社区」分组的「贡献素材」链接 → `github.com/openfilm/library/.../CONTRIBUTING.md` |
| `ProvidersSection.tsx:26` + `:288` | 设置 → 服务 的「如何添加媒体服务」链接 → `github.com/openfilm/openfilm/blob/.../CONTRIBUTING.md` |
| `WhatsNew.tsx:15` + `:92-94` | 「更新日志」链接 → `github.com/openfilm/openfilm/releases` |

按 D4 口径（外链不做保留接口）下线。**这正是当前 4 个 FAIL 的来源。**

### 4.2 T5 · 常驻 HTTP 引擎

消除 AI 生成的冷启动（音效 51.4s → 12.9s；后续 1.56s），完整契约见 §3.1。
**重点风险**：server 进程残留占显存 —— 必须做退出清理。

### 4.3 T6 · UCS 分类

补齐 T2 遗留的三块（数据表 / 赋值入口 / 筛选维度）。
源仓数据表 `F:\HHAiAudio\HSFX\src\renderer\data\ucs_v8_2_1.json`（358,037 B，`"public_domain": true`，753 条 / 82 个顶层分类），**可随产品分发**。

---

## 5. 遗留与不启动项

| 项 | 状态 | 依据 |
|---|---|---|
| 口径 ③ 内部技术标识符改名（`openfilm` 包名、provider id、`product=openfilm-studio`、localStorage 键、CSS 类名、CLI 命令名） | **⏸️ 已裁定搁置，不启动** | BRANDING-SCOPE §3.1 ① / §7 注：改名面广、回归风险高于收益。**「有意保留」不是漏项**，不得按漏做回补 |
| 上游云服务解耦 / 新服务与账号体系 | **⏸️ 暂缓** | BRANDING-SCOPE §4 / §5：业务方 2026-11-16 决定「先不做自建服务和账号，以后再说」 |
| 旧 macOS `.app` 原地更新路径 | 发布前 | bundle id 已变，需先卸载旧版 |
| i18n 死词条清理（`settings.links.*` / `appMenu.feedback` / `appMenu.star` / `assetDrawer.contributeAssets` / `whatsNew.changelog`） | 不做 | 删词条要 5 语言包同步且 `t()` 回退行为未实测；死词条无害 |

---

## 6. 验收脚本用法

```powershell
# 只跑静态检查
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage2\verify-stage2.ps1

# 带实机探测（Studio 需已启动）
$run = Get-Content (Join-Path $env:USERPROFILE '.hhai-studio-dev\run.json') -Raw | ConvertFrom-Json
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage2\verify-stage2.ps1 -StudioPort 4757 -StudioKey $run.key

# 出 JSON 报告
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage2\verify-stage2.ps1 -StudioPort 4757 -StudioKey $run.key -JsonReport D:\HHAiStudio\qa\stage2\report.json
```

**退出码**：0 = 无 FAIL；1 = 有 FAIL；2 = 脚本自身出错。

### 核心检查项一览

| 组 | 检查项 | 对应任务 |
|---|---|---|
| 2.1 | 上游外链清零（3 个定义点 + 3 处残留 + 全目录扫描） | T1 / T4 |
| 2.2 | 画布 UI 入口存在且可切换（开关 / 容器 / 快捷键 / 示例库 / localStorage） | T3 / D-19 |
| 2.3 | 画布后端能力保留（skills / 后端文件） | T3 |
| 2.4 | 音效库存储面与 API（5 个文件 / 分片数 / 硬编码位置） | T2 |
| 2.5 | 路径穿越防护（源码层 + 实机 403） | T2 |
| 2.6 | 本地模型 kind 扩展（服务端 / provider / 前端三方一致） | T2 |
| 2.7 | AI 生成链路（后端 / runner / 常驻引擎 / get 契约） | T2 / T5 |
| 2.8 | UCS 分类（数据表 / 赋值入口 / 筛选参数） | T6 |
| 2.E | 实机探测（health / sfx-library / 403 / local-models / canvas / saved） | 全部 |
| ADV | 技术标识符残留（口径 ③，WARN）、发布库只读 | 备查 |
