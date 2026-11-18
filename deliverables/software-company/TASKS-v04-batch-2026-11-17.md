# 功能单元任务卡 · HHAIStudio v04 批次

> 产出：功能计划拆分师 拆得细 ｜ 日期：2026-11-17 ｜ 状态：**可派单**
> 依据：`REQ-v04-batch-2026-11-17.md`（F-001~F-201、A-01~A-13）＋ `DESIGN-v04-batch-2026-11-17.md`（D-01~D-07、§4.2~§4.6）＋ `SOLUTION-v04-batch-2026-11-17.md`（契约冻结稿，**卡内接口/改动点全部照抄自该方案，禁止偏离**）。
> 文件路径凡未注明者，均相对 `packages\openfilm\`；行号以当前工作区源码为准。

---

## 0. 全局铁律（每张卡的执行人开工前必读，逐卡适用）

1. **不触发正式构建**；不动 `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`（313,600,554 字节 / SHA256 `EF99E4A3…EDC14D`）；不删改 `~\.hhai-studio\` 与 `~\.openfilm\`。
2. **仓库无 git → 改前备份**：每个被修改的文件先复制为 `xxx.bak-<yyyymmdd-hhmm>`（执行时刻），回报里说明备份位置。新建文件无需备份。`*.bak-*` 不在改动与引用范围。
3. **编码规范**：`.ps1` = UTF-8 with BOM；`.md/.mjs/.ts/.tsx/.json` = UTF-8 无 BOM + 纯 LF。
4. **词条只增不改不删**：死键保留词包（拍板 4）；门禁基数 143→160 由新增 17 词条驱动（收尾批落地）。
5. **契约冻结不得偏离**：卡内引用的 API-XXX / 代码块 / 行号改动一律照抄 SOLUTION；发现无法照抄的情况（行号漂移、代码已变），停下回报主理人并回架构师，**禁止自行"顺手改"**。
6. **四条全局纪律**：① 简洁为荣冗余为耻（禁重复实现/过度封装）；② 注释只在核心逻辑/边界/易错点加中文「为什么」注释；③ 契约冻结不得偏离；④ 交付必须落盘。
7. **统一回归基线（每卡自测都要跑）**：`node --test <本卡相关测试文件>` 全绿 ＋ `tsc -p studio/ui` 0 错（在 `packages\openfilm\` 下执行）。改前端文件后 dev 实例（端口 4757）自动热更，直接实测；**双产物统一重建由主理人收尾时做，任何卡不得自行重建**。
8. **`noUnusedLocals` 约束**：删入口必须连 import / 状态 / handler 一起清（上一批 S2-1 教训）；tsc 0 错是每卡的硬门槛。

---

## 1. 批次总览

| 批次 | 说明 | 单元数 | 可否并行 | 前置批次 |
|---|---|---|---|---|
| Batch 0 | P0 三 bug 修复（steps/seed 三处防御 + 配音面板一行修复）——阻塞后续验收基线，量最小先落地 | 2 | ✅ 两卡不同文件，可并行 | 无 |
| Batch 1 | 本地模型管理后端（prefs 三字段 + 权重链 + folders API）与设置页 UI（hook + 区块组件 + 17 词条） | 2 | ✅ 后端/前端可并行（契约冻结，前端可先行开发，联调需后端完成） | Batch 0（U-101 与 U-001 同文件，必须串行） |
| Batch 2 | 删除批（12 处入口，按"同文件不撞车"分 4 卡）＋音效复刻删除 | 4 | ✅ 四卡文件互不重叠，可全并行；且与 Batch 1 亦可并行 | U-201 依赖 Batch 0（LibraryDrawer 同文件串行）；其余无前置 |
| Batch 3 | vocalMode（RadioPills + AiGeneratePanel 三合一改造）＋ 复刻文案覆写表 | 2 | ✅ 两卡不同文件可并行 | U-301 依赖 U-101（API）＋ U-102（hook + 词条）；U-302 无前置 |
| 收尾批 | 口径文件修订（BRANDING-SCOPE D-04 作废 + ADV-15 改 PASS）＋ 门禁基数 160 + 死键核对 + 全量回归 | 2 | ✅ 两卡不同文件可并行 | U-401 依赖 U-203；U-402 依赖全部开发卡完成 |

**任务卡总数：12 张**（P0×2、P1×9、收尾×2——其中 U-001/U-002 对应 REQ P0，其余对应 P1/P2 功能与收口）。

---

## 2. 依赖关系图

```
U-001 (steps/seed 服务端) ──┬──→ U-101 (folders API + 权重链, 同 local-models.mjs 串行)
U-002 (配音一行修复) ───────┼──→ U-201 (LibraryDrawer 删除批, 同文件串行)
                            │
U-101 ──→ U-102 (设置页UI+hook+17词条, 联调依赖 U-101；可按冻结契约先行开发)
                │
                └──────→ U-301 (vocalMode + 分组B + RadioPills)
U-202 / U-203 / U-204 / U-302 ：无前置，任意时间可并行开工
U-203 ──→ U-401 (口径修订)
全部开发卡 ──→ U-402 (门禁160 + 死键核对 + 全量回归)
```

**同文件冲突已核对**：任一文件不出现在两张可并行卡的改动清单里。跨批同文件串行关系仅两处：`local-models.mjs`/`local-models.test.mjs`（U-001→U-101）、`LibraryDrawer.tsx`（U-002→U-201）。

---

## 3. 任务卡

---

### 【U-001】steps/seed 三处防御修复（P0-1/P0-2 服务端侧）

- **优先级**：P0 ｜ **批次**：Batch 0 ｜ **建议执行人**：backend-audio
- **功能描述**：修复 AI 音乐/音效生成 `--steps needs a value: [--steps <n>]` 报错。根因已定谳（SOLUTION §4.2）：前端发 number → `local-models.mjs:229` 原样透传 → `get.mjs:253` 只收字符串 → 报错格式逐字符吻合。seed 是同款 bug，连带修复。**三处防御全做，缺一即契约偏离（R7）**。
- **精确改动点**：
  1. `studio\server\local-models.mjs:226,229` —— `asked` 构造整体替换为（照抄 SOLUTION §4.2 防御①）：
     ```js
     const stepsNum = Number(body?.steps);
     const seedNum = Number(body?.seed);
     /** @type {Record<string, unknown>} */
     const asked = {
       prompt,
       out,
       ...(seconds === null ? {} : { sec: String(seconds) }),        // 现状：数字→字符串的先例就在上一行
       ...(Number.isFinite(seedNum) && takes('seed') ? { seed: String(Math.trunc(seedNum)) } : {}),
       ...(body?.lyrics && takes('lyrics') ? { lyrics: body.lyrics } : {}),
       ...(body?.style && takes('style') ? { style: body.style } : {}),
       ...(Number.isFinite(stepsNum) && stepsNum >= 1 && takes('steps')
         ? { steps: String(Math.min(64, Math.round(stepsNum))) } : {}),
       ...(mode !== 'generate' ? { mode } : {}),
     };
     ```
     要点：数字一律 `String()` 后再进 checkArgs；空白串/NaN/非有限数**不透传**（不是透传空串）；上限 64 与 VERBS 声明一致。
  2. `studio\server\get.mjs:83,95` —— sfx（:83）与 music（:95）的 steps 项改为：
     ```js
     steps: { value: 'n', min: 1, max: 64, integer: true, default: 8 },
     ```
  3. `studio\server\local-models.test.mjs` —— 补用例：① generate 透传——body.steps / body.seed 为 number、空白串、NaN 时，进 checkArgs 的是合法字符串或缺省，参数列表无裸 `--steps` / `--seed`；② steps 超上限（999）钳到 64；③ VERBS default 生效（CLI 路径无 steps 不报错）。前端钳制由 U-301 承担，本卡不动前端。
- **接口引用**：`/api/local-models/generate` 契约不变（AUDIO-DOMAIN-PLAN §4.3）；本卡不改响应形状。
- **验收标准**：A-01——服务端单测：music/sfx 生成请求无 steps 时透传参数含默认值、参数列表无裸 `--steps`；seed 同口径。A-02 的服务端侧前提。
- **自测方法**：`node --test studio/server/local-models.test.mjs` 全绿；`node --test studio/server/get.mjs 相关测试`（如存在）全绿；`tsc -p studio/ui` 0 错（回归确认前端未被牵连）。
- **备份要求**：`local-models.mjs`、`get.mjs`、`local-models.test.mjs` → 各自 `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：`get.mjs` VERBS 选项集形状不改（唯一例外即 steps 加 `default`，契约明示）；不新增引擎 flag。U-101 依赖本卡完成（同文件串行）。

---

### 【U-002】P0-3 配音面板「点击无响应」一行修复

- **优先级**：P0 ｜ **批次**：Batch 0 ｜ **建议执行人**：frontend-audio
- **功能描述**：修复点击「AI 配音」面板无响应。根因已定谳（SOLUTION §4.3）：`LibraryDrawer.tsx:233-237` 的 `toWorkbench` 中 `if (cat !== 'voice') show(...)` 导致 voice 域不切换分类——`pickAudioTab` 更新的是隐藏状态，画面纹丝不动。REQ §2 事实 2 的两个可疑点（SHOWN 初始对象、pickAudioTab 合并）均排除，**无需补 SHOWN.voice 兜底代码（禁止多做，R8）**。
- **精确改动点**：`components\library\LibraryDrawer.tsx:236` —— 删掉 `if (cat !== 'voice')` 条件，改为无条件 `show(cat as Category);`。修复后 sfx/voice 快捷入口都正常切换分类（方案 Y 第 4 条在此生效）。
- **接口引用**：无（纯前端状态流修复）。
- **验收标准**：A-03——dev 4757 冷启动 → 点素材库 → 点「AI 配音」快捷入口 → `AudioWorkbench domain="tts"`（`LibraryDrawer.tsx:608`）渲染且可交互；连续开关抽屉 3 次行为一致；无控制台报错。
- **自测方法**：dev 实例（4757）手测上述路径；`tsc -p studio/ui` 0 错。
- **备份要求**：`LibraryDrawer.tsx` → `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：`LibraryDrawer.tsx` 后续由 U-201 大改（Batch 2），本卡只动 :236 一处，改完即交付，不要"顺手"清理其他行。

---

### 【U-101】本地模型管理·服务端（prefs 三字段 + 权重链扩展 + folders API + scan 生成链）

- **优先级**：P1（REQ F-201）｜ **批次**：Batch 1 ｜ **建议执行人**：backend-audio ｜ **本批最重卡**
- **功能描述**：实现设置-服务页本地模型管理的全部服务端能力：模型根目录持久化（出厂默认 `F:\HHMXK`，可改不锁定）、根目录/添加文件夹扫描识别、五条新 API、选中文件夹模型后生成直达该目录权重。**扫描识别必须复用 `scanLibrary`/`familyOf`，禁止自写第二套规则（简洁铁律）**。
- **精确改动点**（全部照抄 SOLUTION §3/§4.4）：
  1. `studio\server\prefs.mjs` —— `Prefs` typedef / `DEFAULT_PREFS`（:25,28,74-90）加三字段，`prefsOf` 加校验：
     - `modelRoot`：`string | null`，校验 `isAbsolute(v)` → `resolve(v)`（同 `projectsFolder` 写法 :76,84），默认 `null`；
     - `modelFolders`：`string[]`，每项 `isAbsolute` + trim，去重（Windows 大小写不敏感比较 resolved 小写），≤ 20 条，默认 `[]`；
     - `modelChoice`：`string | null`，须 `startsWith('scan:')` 否则 null。
     `writePrefs` 原子写/保留未知字段机制**不动**。
  2. `src\local-weights.mjs` —— ① :30 附近与 `DEFAULT_ROOTS` 并列新增：
     ```js
     /** 模型根目录的出厂默认（v04 批次拍板：默认值可改，不锁子目录）。 */
     export const DEFAULT_MODEL_ROOT = 'F:\\HHMXK';
     ```
     ② prefsRoots 读 `modelRoot`/`modelFolders`；③ `weightRoots()`（:86-90）链尾追加：`env HHAI_SFX_WEIGHTS > prefs sfxWeightRoots > DEFAULT_ROOTS > prefs modelRoot(或 DEFAULT_MODEL_ROOT) > prefs modelFolders`。只追加不抢占、`weightFor` 按序取第一个命中、全链 `.filter(isFolder)` 不变——现有模型/引擎发现零回归。
  3. `src\local-run.mjs:49-61` —— music/sfx 分支 `family` 改为 `(typeof extra.family === 'string' && extra.family) || FAMILY[id]`；options 先解析（现状 :55 已在 family 之前，只需调序）。
  4. `src\local-audio.mjs:116-117` —— `generate()` 支持 `o.weights` 显式权重路径覆盖：存在且 `existsSync(o.weights)` 时跳过 `weightFor`，直接 `{ abs: o.weights, ... }` 进 `--model`（:122）。**引擎 CLI 零改动**。
  5. `studio\server\local-models.mjs:464-495`（parts 分支）挂五条新 API（契约冻结，照抄）：
     - **API-040 `GET /api/local-models/folders`** → 200 `{ root, folders, models: ScanModel[], selected, selectedLost?, rootExists }`。`root = prefs.modelRoot ?? DEFAULT_MODEL_ROOT`；`models` = 扫描规则对 root+folders 的并集（root 在前）；`selected` 解码 abs 已不是文件 → 写回 prefs null 并带 `selectedLost: true`。
     - **API-041 `PUT /api/local-models/folders/root`** body `{ path: string | null }`：null 或 `isAbsolute`；非法 → 400「路径无效，请重新选择」；不校验存在性；写 prefs.modelRoot；返回 API-040 全量。
     - **API-042 `POST /api/local-models/folders`** body `{ path }`：`isAbsolute` + 存在 + 是目录；非法/超长/UNC（`path.startsWith('\\\\')`）→ 400「路径无效，请重新选择」；resolved 小写与 root/既有 folders 重复 → 400 `duplicate`「该文件夹已在列表中」（不加入，幂等）；扫描 0 合法条目 → 400 `folder-empty`「该文件夹不含可用模型」（不加入）；通过 → 追加 prefs.modelFolders（≤20）→ 返回 API-040 全量。
     - **API-043 `DELETE /api/local-models/folders?path=<encodeURIComponent(abs)>`**：不存在 → 404；selected 指向该目录下模型 → prefs.modelChoice 置 null；根目录不可删 → 400「根目录不能移除，只能修改」。
     - **API-044 `PUT /api/local-models/folders/selected`** body `{ id: string | null }`：id 必须在当前 models 内或 null，否则 404；写 prefs.modelChoice。
  6. 扫描识别规则（§4.4.1，唯一口径）：`scanLibrary(dir)`（`sfx-weights.mjs:107-139`，白名单 `gguf/pth/ckpt/pt/safetensors/onnx`，深度 ≤8，跳隐藏/junction/node_modules 等，不可读计 0 不报错）→ `familyOf(rel)` → **白名单只收录 `family ∈ {ace_step→music, stable_audio→sfx, yue2→music}`** → 去重（scan 自身按 path；与 `externalModels()` 已认领 abs 相同的不进；跨目录同 abs 只一条）→ 单目录 >500 条截断前 500（按 rel 排序）。
  7. `generateRoute` scan 分支（§4.4.3）：`body.model` 以 `scan:` 开头时 decode abs → `statSync` 非文件 → **424 `model-missing`**，中文错误含模型名（「模型文件已不在：<name>，请重新选择」，走 `explain`/`LocalError` 通道 :154-158）；`familyOf(abs)` 不在白名单 → 400；随后把 `{ family, weights: abs }` 注入 extra 透传链。`providers/local.mjs` `run()`（:87-145）：ctx.model 为 scan id 时解析伪模型 `{ id, name }` 并在 extra（:123）追加 `family`/`weights` 两键（JSON 序列化透传 :135-136 不变）。
  8. `studio\server\local-models.test.mjs` —— 补用例：① folders API 的 add 去重 / 0 模型拒绝 / root 校验；② scan 模型 generate 的 model-missing 分支；③ 扫描白名单过滤（unknown family 不收录）。
- **接口引用**：API-040~044（上文照抄）；`/api/local-models/generate` 语义扩展（model=scan id）；错误通道 `HttpError(status, message, { code, action })`（:143-158）不变，message 一律中文。
- **数据表**：无数据库；持久化 = `~\.hhai-studio\prefs.json` 三字段（经 prefsOf 受管，SOLUTION §3.2 有可执行示例）。
- **验收标准**：A-11 服务端侧（下拉内容=扫描结果、添加合法文件夹生效、非法/重复/空目录按 §7.3 报错、模型消失回落）；A-13 铁律（不碰 `~\.hhai-studio\` 的 prefs.json 之外内容——**测试用临时目录写 prefs，绝不手改用户真实 prefs.json**）。
- **自测方法**：`node --test studio/server/local-models.test.mjs` 全绿；dev 服务起来后 curl 冒烟：`GET /api/local-models/folders`（root 不存在时 `models: []`、`rootExists: false` 不报错）→ `POST folders` 加一个含合法权重的临时目录 → 再 GET 确认入列 → `PUT selected` → generate 观察 424/400 分支；`weightRoots()` 既有行为回归（既有 external 模型发现不受影响）。
- **备份要求**：`prefs.mjs`、`local-weights.mjs`、`local-run.mjs`、`local-audio.mjs`、`local-models.mjs`、`local-models.test.mjs` → 各自 `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：`scanLibrary`/`familyOf`（`sfx-weights.mjs`）只复用不改；`/api/sfx-library` 全链**不动**（§4.6.1 保留声明）；TTS/克隆仍走 `local-engines` 通道，不在 folders API 重复造（§4.4.1 第 3 步）。U-102（前端）联调依赖本卡。

---

### 【U-102】本地模型管理·设置页 UI（useLocalModelFolders + ModelFolderSection + 17 词条）

- **优先级**：P1（REQ F-201）｜ **批次**：Batch 1 ｜ **建议执行人**：frontend-locale（含词条新增，文案类工作）
- **功能描述**：设置-服务页本地服务卡片新增「模型根目录」区块（根目录展示/修改 + 添加文件夹 + 已添加列表 + 模型下拉分组 A/B），并落地本批全部 17 条新词条（**本卡是 zh-CN.ts 唯一改动卡**——这样 Batch 3 的 vocalMode 卡只消费键、不碰词包，避免并行撞车）。
- **精确改动点**：
  1. `studio\ui\src\lib\local-models.ts` —— 导出 `ScanModel` 接口（照抄 SOLUTION §3.3：`id`=`scan:<encodeURIComponent(absPath)>`、`kind`、`family`、`name`、`folder`、`rel`、`bytes`）＋ 新 hook `useLocalModelFolders()`：读 `GET /api/local-models/folders`（照 `useLocalModels` 同款写法 :47-65），返回 `{ data, problem, refresh }`。
  2. `studio\ui\src\components\settings\ModelFolderSection.tsx`（**新建**）—— props 按 SOLUTION §5：`rootPath`、`extraFolders[]`、`onPickRoot`、`onAddFolder`、`onRemoveFolder`、`models`（分组 A/B）、`selectedId`、`onSelect`。样式复用 `Card`/`SettingsButton`/`settingsError` 体系；根目录修改与添加文件夹用 `api.pickFolder`（`api.ts:160`，SfxLibraryPanel/StorageGroup 有同款用法可参照）。内部状态表照设计 §4.6：scanning（「正在扫描模型…」+ 按钮忙碌态）/ unreachable（`models.length===0 && !rootExists` → 灰字「根目录不可访问，请检查路径」）/ empty（引导文案）/ noModel（行内红字「该文件夹不含可用模型」）/ duplicate（「该文件夹已在列表中」）/ badPath（「路径无效，请重新选择」）/ missingAfterRestart（`selectedLost` → 「上次选择的模型所在文件夹已不存在，已恢复默认模型」）。
  3. `studio\ui\src\components\settings\LocalModels.tsx` —— 在卡片介绍语（:76）之后、按用途分组的模型列表（:77-102）之前插入 `<ModelFolderSection …/>`；现有「安装/开关/卸载」交互（:90-99,136-139）**完全不变**；卡片底部 `hook.problem` 红字机制（:103）沿用。
  4. `studio\ui\src\i18n\zh-CN.ts` —— **新增 17 词条，全表照抄设计 §6.1，只增不改不删**：
     `aiAudio.vocal.label`=人声、`aiAudio.vocal.withVocals`=带人声、`aiAudio.vocal.instrumental`=纯音乐（后三条由 U-301 消费，本卡先落）；
     `settings.local.rootDir.title`=模型根目录、`.change`=修改、`.addFolder`=添加文件夹、`.remove`=移除、`.scanning`=正在扫描模型…、`.unreachable`=根目录不可访问，请检查路径、`.empty`=根目录下暂无可用模型。把模型文件夹放进根目录，或点「添加文件夹」选择模型所在文件夹。、`.noModel`=该文件夹不含可用模型、`.duplicate`=该文件夹已在列表中、`.badPath`=路径无效，请重新选择、`.groupDownloaded`=内置与已下载、`.groupFolder`=本地文件夹、`.folderTag`=本地文件夹 · {folder}、`.missingAfterRestart`=上次选择的模型所在文件夹已不存在，已恢复默认模型。
     en/ja/ko/es 四语包**不动**（LOCALE_ONLY 不进模块图）。
- **接口引用**：API-040（GET folders，响应含 `rootExists`）、API-041/042/043/044（改动动作分别调 PUT root / POST folders / DELETE folders / PUT selected）；契约见 U-101 卡（同源 SOLUTION §4.4.2）。
- **验收标准**：A-11 UI 侧——① 模型选择区渲染，默认根目录显示 `F:\HHMXK`（出厂默认可改）；② 下拉列表 = 扫描结果（分组 A「内置与已下载」= 现有 useLocalModels 列表、分组 B「本地文件夹」= 扫描所得，文件夹模型条目文案 `folderTag`）；③④ 异常场景 §7.3 六条逐一有设计 §4.6 状态表对应呈现。
- **自测方法**：`tsc -p studio/ui` 0 错；dev 4757 手测：设置 → 服务 → 本地服务卡片出现区块；U-101 完成后联调全流程（改根目录 / 添加文件夹 / 移除 / 选中 / 异常路径逐一实测）。
- **备份要求**：`lib/local-models.ts`、`LocalModels.tsx`、`zh-CN.ts` → 各自 `.bak-<yyyymmdd-hhmm>`（ModelFolderSection.tsx 为新建，无需备份）。
- **连带影响**：词条基数为门禁 143→160 提供增量（U-402 收口）；`LocalModel.external` 语义（`lib/local-models.ts:26-27`）不变——分组 B 是独立可点选清单，**不伪装成 LocalModel**（SOLUTION §4.4.4）。

---

### 【U-201】素材库抽屉删除批（D-02 转场社区 + D-04 曲库 + D-05 分类·方案 Y）

- **优先级**：P1 ｜ **批次**：Batch 2 ｜ **建议执行人**：frontend-audio ｜ **次重卡（单文件 ~20 处精确改动）**
- **功能描述**：删除素材库抽屉中 12 处入口中归属 `LibraryDrawer.tsx` 的全部三组：转场栏目社区入口（D-02）、AI 音乐页曲库 tab 与曲库列表（D-04）、侧栏【音效】【本地音效】分类（D-05，按**方案 Y 最小版**执行）。**方案 Y 第 2 条（判定集合分离）是本卡唯一容易做错的点，标为独立验收点**。
- **精确改动点**（全部照抄 SOLUTION §4.6.5，文件 `components\library\LibraryDrawer.tsx`）：
  - **D-02 转场社区**：`:567`（SideLine 的 community 三元）、`:568-569`（CONTRIBUTING 链接）、`:637`（SourceChips 的 sources 过滤 `'community'`，仅 transition 时）——三处入口删除。**范围边界：只删转场分类内的社区入口**；文字/贴纸/特效等其他分类的社区分组与 chips 保留不动；`SourceChips`/`SourceBadge` 组件本体与词条不动（转场项角落 SourceBadge 角标保留）。
  - **D-04 曲库**：`:159-160`（music 次 tab 只留 `[['ai', musicAi]]`）、`:578-587`（tab 条渲染加 `length > 1` 判定，单元素不渲染整条）、`:610-622`（曲库列表+「AI 生成」按钮）、`:671-690`（music 空态，含 :683-686 AI 生成按钮、:688 openProject）、`:88`（`SHOWN.audio.music` 收窄 `'ai'`）、`:227`（pickAudioTab music 分支收窄）——死代码清理；渲染与 pick 只认 `'ai'`，残留 `'library'` 值一律按 `'ai'` 表现。
  - **D-05 分类（方案 Y，5 条契约照抄）**：
    1. `:43` CATEGORIES 渲染列表删 `sound`、`sfx`（13→11）；`:39` **type 保留 'sfx'**（'sound' 来自 LibraryCategory）；
    2. **`:146` 回落判定集合与渲染集合分离（硬约束）**：侧栏渲染用删后的 11 分类集合；回落判定用「11 分类 ∪ 'sfx'」——否则快捷入口 `show('sfx')` 会被回落 media，回归「点了没反应」。`'sound'` 残留照旧回落 media（判定集合不含 sound）；
    3. `:159-165` sfx 次 tab 改单元素 `[['ai', t('audioWork.tab.sfxAi')]]`（「我的音效」次页签删除）；`:228` pickAudioTab sfx 分支收窄（`SHOWN.audio.sfx` 收窄 `'ai'`）；`:591-604` 分支中 mine 半边（SfxLibraryPanel 渲染）删除；`:36` **SfxLibraryPanel import 必删**（组件文件本体 `sfx/SfxLibraryPanel.tsx` 保留不删）；
    4. `:506` 快捷数组 `['music','sfx','tts']`、`:501` 全宽布局、`:576` host-panel 条件、`:592` 实例化点**全部保留不动**；
    5. `:691-698`（`cat === 'sound'` 渲染分支）成死代码 → 删；`SoundRow` import（`:24`）若 0 残余引用一并删。
    自排序列表里的被删分类由 `arrangedCategories` 的 `rest.includes` 过滤天然剔除（`lib/library-categories.ts:19-20`）——**library-categories.ts 本身无分类清单、无需清理**（移交裁定 3 核实结论）。
- **接口引用**：无新增接口；`/api/sfx-library` 后端**不动**（§4.6.1：API 在、无前端调用 = 对用户已下线，P3 复用零服务端改动）。
- **验收标准**：A-06（转场无【社区】【投稿素材】）；A-08 的曲库部分（音乐页签无曲库 tab、曲库列表 0 渲染、localStorage 残留旧值回落正常）；A-09（侧栏 11 分类，无【音效】【本地音效】，被删分类持久化状态回落不报错）；**独立验收点（R2 / 方案 Y 第 2 条）**：快捷入口 → 音效工作台可达（全宽态）——点侧栏快捷入口「音效」能进入音效工作台且不被回落到媒体。
- **自测方法**：`tsc -p studio/ui` 0 错；dev 4757 手测：① 侧栏渲染恰 11 分类；② 音乐页签直接进 AI 工作台、无 tab 条；③ 转场栏目无社区行/投稿链接/社区 chip；④ **快捷入口「音效」→ 音效工作台全宽态可达（R2 独立验收点）**；⑤ localStorage 手工塞 `shownCat: 'sound'` → 回落媒体不白屏；塞 `'sfx'` → 进音效工作台。
- **备份要求**：`LibraryDrawer.tsx` → `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：死键 `audioWork.tab.musicLibrary`、`audioWork.tab.sfxMine`、`audioWork.openProject`、`assetDrawer.cat_sound`、`assetDrawer.cat_sfx`、`assetDrawer.byCommunity`（本来就是死键）——**词条全部保留词包不删**；`audioWork.tab.sfxAi` 与 `audioWork.quick.sfx` **不是死键**（代码引用仍在）。死键定谳全表见 SOLUTION §4.6.3，U-402 按表核对。

---

### 【U-202】Logo 弹窗社区入口删除 + product-links 清理（D-03）

- **优先级**：P1 ｜ **批次**：Batch 2 ｜ **建议执行人**：frontend-links
- **功能描述**：删除 Logo 弹窗设置菜单下方【社区】入口整块（菜单行 + 二级弹层），连带清理无引用 import/导出与测试断言。菜单剩【设置】一行，键盘导航（ArrowUp/Down，`AppMenu.tsx:100-106`）单行自然退化，**无需特判**。
- **精确改动点**：
  1. `components\AppMenu.tsx:150-155`（社区菜单行）与 `:157-169`（社区二级弹层）——整块删除，无空态无占位。
  2. `AppMenu.tsx` 连带清理（noUnusedLocals，约 15 处，SOLUTION R5 清单）：`Users`、`ChevronRight`、`SocialLogo` 图标 import；`communityTrigger`/`openCommunity`/`hideCommunitySoon`/`closeCommunity`/`position`/`community` 状态与 handlers；`socials`/`weChat`/`chinese`（`chinese`（:35）与 `language` 需核实弹层外是否仍有引用，tsc 把关）；`communityChannels`、`CREATOR_HANDLE` import（AppMenu.tsx:8,120-166 全在弹层/微信按钮内）。
  3. `lib\product-links.ts:4-10,12` —— 删 `communityChannels`、`CREATOR_HANDLE` 导出；**净效果：该文件只剩 `CREATOR_CHANNELS` + `creatorChannels`**（`CREATOR_CHANNELS` 被保留的 `creatorChannels` 依赖，:15/:21-23 均保留——`locale-only-guard.test.ts:43,55` 引用 `creatorChannels`，守护中文-only 渠道过滤护栏，**该测试文件不动**，R6）。
  4. `lib\brand-links.test.ts:23-26` —— 删 4 行断言（communityChannels 3 行 + CREATOR_HANDLE 1 行）；**其余断言原样保留**（`BRAND.site`/`siteUrl`/`accountUrl`/`docsUrl`/`community.*` 等全部保留，SOLUTION §4.6.4 定谳：对象字面量属性不触发 noUnusedLocals，删了是纯美观改动且有回归风险）。
  5. `lib\brand-links.ts` —— **本卡不动**（PROVIDER_SITES 整表、BRAND 配置面全保留）。
- **接口引用**：无。
- **验收标准**：A-07——Logo 弹窗设置项下方无【社区】行；`appMenu.community` 渲染路径 0 引用；无 unused import（tsc 0 错）。
- **自测方法**：`tsc -p studio/ui` 0 错；`node --test` 相关测试（brand-links、locale-only-guard）全绿；dev 4757 手测弹窗只剩【设置】一行、键盘上下键不报错。
- **备份要求**：`AppMenu.tsx`、`product-links.ts`、`brand-links.test.ts` → 各自 `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：死键 `appMenu.community`（zh-CN.ts:22）、`appMenu.officialCommunity`（:26）、`appMenu.social.*`（:23）、`appMenu.weChatCopy/Copied/CopyFailed/Group/GroupHint/GroupCopied`（:27-32）——词条保留不删；⚠️ zh-CN.ts:338/349/360 的 `social` 是其他段（导出预设），**不相干，勿动**。

---

### 【U-203】设置页 3 处 openfilm.dev 链接删除（D-07，拍板 1：D-04 作废）

- **优先级**：P1 ｜ **批次**：Batch 2 ｜ **建议执行人**：frontend-links
- **功能描述**：删除设置页 3 处 `openfilm.dev` 链接（上一批 D-04「有意保留」口径已作废）。三处均为**元素级删除、不留占位、无空态**（拍板明确，不设替代指引文案）。**内部标识符按口径③不改**：provider id `openfilm`、`ProviderMark id="openfilm"`、`PROVIDER_SITES.openfilm`、`saveOpenFilmModels`、`BRAND.accountUrl` 常量。
- **精确改动点**（照抄 SOLUTION §4.6.5 D-07 行）：
  1. `components\settings\AgentsSection.tsx:438` —— 「查看账户」按钮（`SettingsLinkButton href={BRAND.accountUrl}`）整按钮删除；`SettingsLinkButton` 在本文件若 0 残余引用则连 import 清掉（tsc 把关）。
  2. `components\settings\OpenFilmAgentDialog.tsx:61-62` —— 账户弹窗身份区 `website` prop 传 `undefined`（`DialogIdentity.tsx:9,18` 已是可选 prop，不传即整行不渲染）。
  3. `components\settings\ProvidersSection.tsx:136,146` —— `provider.id === 'openfilm'` 时不传 website；**其他服务商官网链接保留**。
  4. `lib\brand-links.ts:12` 附近 `PROVIDER_SITES` 整表**不动**（`providers.ts:115-116` 仍在引用；D-07 只改渲染条件）。
- **接口引用**：无。
- **验收标准**：A-04（设置页范围内用户可见 OpenFilm 字样 0 命中）；元素级删除无空白区块（各区块主操作完整保留）。
- **自测方法**：`tsc -p studio/ui` 0 错；dev 4757 手测：HHAIStudio 账户弹窗无「查看账户」、身份区无网站行、openfilm 服务商卡片无官网链接、**其他服务商链接仍在**；grep 三个文件确认无 `BRAND.accountUrl` 渲染残留。
- **备份要求**：`AgentsSection.tsx`、`OpenFilmAgentDialog.tsx`、`ProvidersSection.tsx` → 各自 `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：`settings.providers.account` 词条**不是死键**（`ProvidersSection.tsx:215` 仍引用，SOLUTION §4.6.3 定谳）；ADV-15 门禁口径随 D-04 作废（判据修订由 U-401 落盘，本卡只删代码）。

---

### 【U-204】AI 音效工作台删【复刻】选项（D-06）

- **优先级**：P1 ｜ **批次**：Batch 2 ｜ **建议执行人**：frontend-audio
- **功能描述**：音效工作台模式条删【复刻】，只剩「生成」（面板模式条在顶部，音效域内即用户所说"右侧选项"，同一控件）。**音乐域的复刻/续写/转风格（`AudioWorkbench.tsx:63-65`）保留不动**（用户只点名音效面板）。
- **精确改动点**（照抄 SOLUTION §4.6.5 D-06 行，文件 `components\library\audio\AudioWorkbench.tsx`）：
  1. `:69` —— `MODES.sfx` 删除 `{ id: 'remix', word: 'remix', kind: 'sfx', purpose: 'reference', verb: 'sfx', mode: 'clone', live: true }` 行；
  2. `:346` —— `mode.id === 'remix' && domain === 'sfx' ? 'sfxRemix' : mode.id` 特判随删 → 清理。
  回落兜底**已天然存在，禁止加特判（R3）**：`LAST_MODE`（:78，模块级）残留 `'remix'` → `:125` 的 `modes.find(...) ?? modes[0]` 自动回落「生成」。
- **接口引用**：无。
- **验收标准**：A-10——AI 音效面板无【复刻】控件；`tsc -p studio/ui` 0 错；音乐域复刻/续写/转风格不受影响。
- **自测方法**：`tsc -p studio/ui` 0 错；dev 4757 手测：音效工作台模式条只剩「生成」；音乐工作台四模式齐全；刷新页面（LAST_MODE 清空）无异常。
- **备份要求**：`AudioWorkbench.tsx` → `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：死键 `audioWork.about.sfxRemix`（zh-CN.ts:3057）保留词包；`audioWork.mode.remix` 仍被音乐域使用，**不是死键**。

---

### 【U-301】AI 音乐 vocalMode（RadioPills + 请求体改造 + 模型下拉分组 B）

- **优先级**：P1（REQ F-104① + F-201③ 前端侧）｜ **批次**：Batch 3 ｜ **建议执行人**：frontend-audio
- **功能描述**：AI 音乐面板新增【纯音乐/带人声】单选；请求体构造改造；模型下拉扩两个分组（消费 U-102 的 hook）。**RadioPills 与 AiGeneratePanel 改动同卡落地（SOLUTION §5 指定）**。**契约红线（R15）：vocalMode 是组件内部 state，不进请求体、不持久化**——可观测口径 = 请求体 `lyrics` 键的存在性。
- **精确改动点**：
  1. `components\library\audio\RadioPills.tsx`（**新建**，照抄 SOLUTION §5）：props `{ options: {id,label}[], value, onChange, ariaLabel }`；容器 `role="radiogroup"`、子项 `role="radio"` + `aria-checked`；样式复制 AudioWorkbench 模式条 pill（`:353-361`：`rounded-lg bg-[var(--bg-field)] p-0.5` + `h-6 rounded-md px-2.5`）。零新依赖。
  2. `components\library\sfx\AiGeneratePanel.tsx` —— 三处改动：
     a. **vocalMode 内部态**（:69 附近）：`const [vocalMode, setVocalMode] = React.useState<'vocal' | 'instrumental'>('vocal');`（不持久化，面板卸载即复位）；渲染位置：`verb === 'music'` 分支内、生成时长行（:196-207）之后、歌词标签（:211）之前：
        ```tsx
        {verb === 'music' ? (
          <div className="mt-3">
            <RadioPills
              ariaLabel={t('aiAudio.vocal.label')}
              options={[{ id: 'vocal', label: t('aiAudio.vocal.withVocals') },
                        { id: 'instrumental', label: t('aiAudio.vocal.instrumental') }]}
              value={vocalMode} onChange={setVocalMode} />
          </div>
        ) : null}
        ```
        联动：vocal（默认）歌词框渲染、lyrics 非空时携带；instrumental 歌词框**不渲染**（非置灰）、请求体**永不含 lyrics 键**（连空串都不传）。
     b. **请求体构造**（:146-151，唯一改动点，照抄 SOLUTION §4.1）：
        ```tsx
        const body: Record<string, unknown> = {
          folder: root, verb, prompt: asked, seconds, model: chosen, steps,
          ...(seed 有有限数字时 { seed: <number> } : {}),                              // §4.2 连带修复
          ...(verb === 'music' && vocalMode === 'vocal' && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
          ...(verb === 'music' && style.trim() ? { style: style.trim() } : {}),
        };
        ```
        同时固化：`:147` 只允许用 `:96` 的钳制结果 `steps`（number），**禁止**用 `stepsText`（§4.2 防御③；现状已满足，确认不改即可）；`:231` onBlur 回写保持。
     c. **模型下拉分组 B**（:236-241，照抄 SOLUTION §4.4.3）：扩为两个 optgroup——分组 A「内置与已下载」（`settings.local.rootDir.groupDownloaded`）= 现有 `useLocalModels` 列表按 kind 过滤；分组 B「本地文件夹」（`settings.local.rootDir.groupFolder`）= `useLocalModelFolders()`（U-102 的 hook）的 `models.filter(m => m.kind === verb)`，条目文案 `settings.local.rootDir.folderTag`（{folder}=所在文件夹 basename）。默认选中：`modelChoice`（若 kind 匹配且在列）→ 否则沿用现状（`found[0]`，:104）。请求体 `model` = scan id。
- **接口引用**：`/api/local-models/generate` 请求体新增可选 `model: scan:<…>`；服务端映射规则**现状已满足、冻结禁止改动**：`local-models.mjs:227` lyrics falsy 不透传、`local-audio.mjs:131-132` 空串不落 flag。**不新增引擎参数、不加 instrumental 特判**（纯音乐 = 不给 `--lyrics`）。
- **验收标准**：A-08——①【纯音乐】控件存在，切换后生成请求参数可观测变化（纯音乐请求体 `JSON.stringify(body)` 无 `lyrics` 键；带人声 + 歌词非空则有）；② 页签内无音效入口（U-201 已删，回归确认）；③ 任意 stepsText（`''`/`'abc'`/`'0'`/`'-5'`/`'99'`/`'8.6'`）点生成，body.steps ∈ [1,8] 整数；④ 分组 B 模型可选中并作为 `model` 发出。
- **自测方法**：`tsc -p studio/ui` 0 错；dev 4757 手测 + 浏览器 Network 面板观测请求体：纯音乐 → 无 lyrics 键；带人声填歌词 → 有；steps 边界值逐一验证；分组 B 选中文件夹模型 → 请求 model 为 `scan:` 前缀。
- **备份要求**：`AiGeneratePanel.tsx` → `.bak-<yyyymmdd-hhmm>`（RadioPills.tsx 新建无需备份）。
- **连带影响**：消费 U-102 的 3 条 `aiAudio.vocal.*` 词条（本卡不改 zh-CN.ts）；与 Batch 2 无文件交集（AiGeneratePanel 不在删除批清单），可在 U-201 完成后随时开工。

---

### 【U-302】视频复刻文案渲染层覆写表（D-01）

- **优先级**：P1（REQ F-101）｜ **批次**：Batch 3 ｜ **建议执行人**：frontend-locale（文案类，单文件小卡，可与任何卡并行）
- **功能描述**：技能目录元数据里的 OpenFilm 文案（`~/.hhai-studio/skill-catalog/.../openfilm.json`，**铁律不删改用户目录**，且随上游刷新会被覆盖）在渲染层覆写为 Replicate 表述。覆写对目录刷新免疫。
- **精确改动点**（照抄 SOLUTION §4.5，文件 `components\SkillPage.tsx`）：
  1. `useSkillWords`（:31-37，SkillsPane `:21,58,309` 与 SkillPage `:53` 共用）加覆写表：
     ```ts
     /** 渲染层覆写：uid → 字段覆写。只管 zh-CN（LOCALE_ONLY 构建语言恒为 zh-CN，docs/AUDIO-DOMAIN-PLAN 附录 A.1）。 */
     const WORD_OVERRIDES: Record<string, { title?: string; summary?: string; details?: string }> = {
       'openfilm/replicate': {
         summary: '给它一条视频，用 Replicate 视频复刻重做一遍：可以逐帧一模一样，也可以换成你的内容。',
         details: '适合：看到一条喜欢的视频，想做一条一模一样的，或者做一条自己的同款。\n它会：用 Replicate 视频复刻把它重新做出来，每个时刻都对上（实测，不是估）；做出来的每一部分你都能再改。',
       },
     };
     ```
  2. **匹配键**：`skill.uid === 'openfilm/replicate'`（uid 格式 `owner/name` 无版本号）。**禁止**用 name/locale 字段匹配。
  3. `useSkillWords` 改为返回 `{ title, summary, details }` 三字段——`title/summary` 在 `inLanguage(...)` 结果之上应用覆写（:33-36）；`details` 由覆写表提供，无覆写时回 `inLanguage(skill.shown?.details, lang) ?? undefined`；SkillPage `:54` 改从 `words.details` 取。
  4. 覆写表只含 zh-CN 值，**仅 `lang === 'zh-CN'` 时应用**；不做全语言覆写（其他语言词面留存数据层，用户不可见）。
  5. `SkillsPane.tsx`/`SkillPage.tsx` 内 OpenFilm 代码注释（用户可见面 0 命中）**不属判据范围，不强制改**；uid/repo/provider id 按口径③不改。
- **接口引用**：无（覆写不经过 i18n 词包、不占门禁基数）。
- **验收标准**：A-05——视频复刻相关文案中「Replicate」描述保留、OpenFilm 0 命中；A-04（zh-CN 渲染面）。
- **自测方法**：`tsc -p studio/ui` 0 错；dev 4757 手测：技能 Discover 列表与详情页的复刻卡 summary/details 显示覆写文案；**Discover 目录刷新后覆写仍生效**（渲染层覆写，不依赖缓存）；`node --test studio/server/skill-catalog.test.mjs`（如存在）全绿——`skill-catalog.test.mjs:91` uid 断言不受影响。
- **备份要求**：`SkillPage.tsx` → `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：无死键（覆写不经词包）；zh-CN.ts 零改动。

---

### 【U-401】口径文件修订（BRANDING-SCOPE D-04 作废 + ADV-15 改 PASS）

- **优先级**：P1（收口）｜ **批次**：收尾批 ｜ **建议执行人**：product-docs
- **功能描述**：把「设置页 3 链接已删除」的拍板回写品牌口径文件，并撤销 ADV-15 的 WARN 登记（改 PASS 判据）。**前置：U-203 已完成（代码先删、口径后改，顺序不可倒）**。
- **精确改动点**（文件 `docs\brand-scope\BRANDING-SCOPE.md`，照抄 SOLUTION §6.1/§6.2）：
  1. §6 决策记录 D-04 条目改为：
     > **D-04【已作废 · 2026-11-17 v04 批次用户拍板 1】**：设置页 3 处 `openfilm.dev` 链接（HHAIStudio 账户弹窗「查看账户」、账户弹窗身份区 website、服务商官网 openfilm 项）**已全部移除**。依据：本批「全线移除 OpenFilm 文字标识」拍板覆盖既有 D-04 口径；充值/账户直达的暂缓期代价（用户失去一键直达，需另行指引）已被拍板接受。内部标识符（provider id `openfilm`、`PROVIDER_SITES.openfilm`、`BRAND.accountUrl` 常量、`saveOpenFilmModels`）按口径③保留。
  2. §3（Q1 暂缓口径）补注一行：「v04 批次起，账户/充值入口不再出现在设置页（D-04 作废）；Q1 暂缓期的服务解耦范围不变」。
  3. §1 分层口径第②层的已知例外清单里删除「设置页 3 链接」项。
  4. ADV-15：从 WARN 改 PASS 判据，判据文本与 A-04 合并（「zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中」），并入白标验收节（1.7），撤销独立 WARN 登记。**豁免清单随判据固化（防误伤，五项照抄 SOLUTION §6.2）**：① 内部标识符口径③（i18n key 名、provider id、localStorage 键、`saveOpenFilmModels`、CLI 命令名 `openfilm open`/`openfilm skill add`——zh-CN.ts:162,1039）；② 内部地址常量（`brand-links.ts` DEFAULTS/BRAND、`providers.ts:116` PROVIDER_SITES）；③ href 属性值（`WhatsNew.tsx:92` changelogUrl、`SkillPage.tsx:150` makerOf）；④ 诊断流与 `/api/*` 字段；⑤ `*.bak-*` 备份文件与 `dist/` 产物。
- **接口引用**：无（纯文档）。
- **验收标准**：A-04 判据口径在文档层面固化；R14 消除（QA 不会按旧 WARN 口径放行）。
- **自测方法**：通读修订后的 BRANDING-SCOPE.md，核对四条修订全部落盘、无残留「有意保留」表述；grep 确认无遗漏旧口径引用。
- **备份要求**：`BRANDING-SCOPE.md` → `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：门禁判据执行（跑门禁脚本）由 U-402 承担；本卡只改文档内容。

---

### 【U-402】门禁基数 160 落地 + 死键清单核对 + 全量回归

- **优先级**：P1（收口）｜ **批次**：收尾批 ｜ **建议执行人**：frontend-locale（门禁/词条类）＋ backend-audio 支援服务端测试面
- **功能描述**：本批全量收口：本地化门禁基数 143→160、死键定谳全表核对、四项验收总回归。**前置：全部开发卡（U-001~U-302）完成**。
- **精确改动点**：
  1. 本地化门禁清单：「中文键齐全 143/143」基数改为 160（以 zh-CN.ts 实际新增 17 词条为准，执行期逐条核对；删除不降基数——拍板 4）。涉及门禁清单文件按仓内现有门禁脚本位置定（执行时定位，改动即备份）。
  2. 死键核对：按 SOLUTION §4.6.3 全表逐键 grep——死键 9 组（`audioWork.tab.musicLibrary`/`sfxMine`、`audioWork.about.sfxRemix`、`appMenu.community`/`officialCommunity`/`social.*`/`weChat*` 六键、`assetDrawer.byCommunity`、`audioWork.openProject`、`assetDrawer.cat_sound`/`cat_sfx`）确认 0 渲染引用且**词包保留**；非死键 4 组（`audioWork.tab.sfxAi`、`audioWork.quick.sfx`、`audioWork.mode.remix`、`settings.providers.account`）确认引用仍在。
  3. 全量回归（A-12）：`node --test` 全部相关测试文件全绿；`tsc -p studio/ui` 0 错；阶段1 门禁 55 条、阶段2 门禁、本地化门禁 23×2 无新增 FAIL。
  4. 白标终验（A-04）：zh-CN 词包 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中，按 U-401 固化的豁免清单逐项核对（含 CLI 命令名豁免项 zh-CN.ts:162,1039）。
  5. 铁律合规核对（A-13）：确认未触发构建；`HHAIStudio-Setup-x64.exe` 字节数与 SHA256 不变（`313,600,554 / EF99E4A3…EDC14D`）；`~\.hhai-studio\` 与 `~\.openfilm\` 未被删改（本卡自身与各卡备份记录交叉核对）。
- **接口引用**：无。
- **验收标准**：A-04、A-12、A-13 全部 PASS。
- **自测方法**：即本卡全部内容（门禁脚本 + grep 命令清单 + 哈希校验命令逐条执行并记录输出）。
- **备份要求**：被修改的门禁清单文件 → `.bak-<yyyymmdd-hhmm>`。
- **连带影响**：本卡是主理人收尾（统一重建双产物）前的最后一道关；重建由主理人执行，本卡不重建。

---

## 4. 并行排期建议（3 个开发实例）

| 开发 | 时序 1 | 时序 2 | 时序 3 | 时序 4 | 时序 5 |
|---|---|---|---|---|---|
| **Dev A（backend-audio）** | U-001（P0 steps/seed） | U-101（folders API，本批最重） | 支援 U-402 服务端测试面 | | |
| **Dev B（frontend-audio）** | U-002（P0 一行修复） | U-201（LibraryDrawer 删除批，次重） | U-204（音效删复刻，小卡） | U-301（vocalMode 三合一） | 协助手测回归 |
| **Dev C（frontend-links + frontend-locale）** | U-102 骨架先行（契约冻结可开工）→ U-102（设置页 UI + 17 词条，联调待 U-101） | U-202（AppMenu D-03） | U-203（设置页 3 链接 D-07） | U-302（覆写表，小卡） | U-401 → U-402（收口） |

**并行排期图（文字版）**：

```
时间轴 ──────────────────────────────────────────────────────→
Batch 0   │ U-001(DevA)  ‖  U-002(DevB)                        ← 两卡并行，最先落地
Batch 1   │ U-101(DevA)  ‖  U-102(DevC, 先行开发/联调等U-101)    ← 前后端并行
Batch 2   │ U-201(DevB) ‖ U-202(DevC) ‖ (U-204、U-203 紧随同卡主) ← 四卡文件互不重叠全并行，
          │                                                      且与 Batch 1 后半亦可并行
Batch 3   │ U-301(DevB, 依赖 U-101+U-102) ‖ U-302(DevC, 无前置)  ← 两卡并行
收尾批    │ U-401(DevC, 依赖 U-203) ‖ U-402(DevC主 + DevA支援)   ← 全部开发卡完成后
```

**串行红线（同文件不撞车）**：`local-models.mjs`/`local-models.test.mjs`：U-001 → U-101；`LibraryDrawer.tsx`：U-002 → U-201；`zh-CN.ts`：仅 U-102 一卡改动（Batch 3 只消费词条键）。除上述三处外，全部卡片两两文件不相交，可任意并行。

---

## 5. 工作量评估

- **最重：U-101**（本地模型管理服务端）——6 个文件、5 条新 API、扫描规则 6 步、生成链三层穿透（local-models → providers/local → local-run → local-audio）、prefs 三字段校验、测试补三组。约占本批总工作量 30%。
- **次重：U-201**（LibraryDrawer 删除批）——单文件 ~20 处精确改动，含方案 Y 判定集合分离这一唯一易错点（R2），改动密度最高、需手测回归面最大。
- **次次重：U-102**（设置页 UI）——新组件 + 状态表 7 态 + 17 词条，但契约已冻结、样式体系全复用，实际编码量中等。
- 其余 9 张卡均为小到中卡（U-002/U-204/U-302 为分钟级~小时级小卡）。
