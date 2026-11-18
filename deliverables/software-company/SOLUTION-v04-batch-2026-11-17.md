# 技术方案 · HHAIStudio v04 批次（视频复刻白标深化 + 音频域删减 + 本地模型管理）

> 产出：技术方案架构师 高见远 ｜ 日期：2026-11-17 ｜ 状态：**接口契约冻结稿**
> 依据：`deliverables\software-company\REQ-v04-batch-2026-11-17.md`（F-001~F-201）+ `deliverables\software-company\DESIGN-v04-batch-2026-11-17.md`（D-01~D-07、§4.2~§4.6）
> 技术基线：`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`（引擎调用形状、local-models 契约）；本方案全部结论基于当前工作区源码实读，证据给 `文件:行号`（相对 `packages\openfilm\`，除非另注）。
> 铁律继承：不触发正式构建；不动 `apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`；不删改 `~\.hhai-studio\` 与 `~\.openfilm\`；`.md` = UTF-8 无 BOM + LF。
> 本文档只定义契约与规范，不改代码。`*.bak-*` 备份文件一律不在改动与引用范围。

---

## 1. 技术选型确认

| 层 | 本批决策 | 选型理由 |
|---|---|---|
| 新依赖 | **零新依赖** | RadioPills 用现有 pill 样式模式（`studio/ui/src/components/library/audio/AudioWorkbench.tsx:353-361` 的 `rounded-lg bg-[var(--bg-field)] p-0.5` + `h-6 rounded-md px-2.5` 按钮）；文件夹选择复用 `api.pickFolder`（`studio/ui/src/api.ts:160`，服务端 `studio/server/server.mjs:402` 已有）；扫描复用 `studio/server/sfx-weights.mjs` 的 `scanLibrary`/`familyOf` |
| 模型根目录持久化 | **`~\.hhai-studio\prefs.json` 新增字段**（经 `studio/server/prefs.mjs` 的 `prefsOf` 校验），**不发明新存储** | 现有根目录类配置全部走 prefs：`projectsFolder`（`prefs.mjs:84`）、`sfxWeightRoots`（`src/local-weights.mjs:72-79` 裸读 prefs.json）。`writePrefs`（`prefs.mjs:106-120`）原子写、保留未知字段、跨 OpenFilm 共享——正好满足「重启后持久化」。**不落 local-models.json**（那是发布库的模型清单运行时文件，语义不同） |
| 文件夹模型识别 | **复用 `scanLibrary` + `familyOf` needle 表**（`sfx-weights.mjs:20,28-91`） | 这是仓内唯一成熟的「目录→模型文件→家族」识别器，AUDIO-DOMAIN-PLAN §1 已验收；自写第二套识别规则 = 两套语义 |
| 文件夹模型调用 | **沿用引擎现有调用形状**：`audiocpp_cli --family <f> --model <abs.gguf>`（`src/local-audio.mjs:122`）——引擎本来就吃绝对权重路径，只需在应用层把「scan 条目 → family + abs」透传到位 | 不新增引擎参数（主理人已实测 `--help` 证实无 instrumental；同理不加任何新 flag）；`src/local-run.mjs:39-61` 的 argv 形状不变 |
| vocalMode | **前端组件内部态，不进请求体**（对移交裁定 a 的修正，见 §4.1） | 服务端无参数可映射（引擎无 instrumental）；`generateRoute` 的 `asked` 是显式白名单构造（`studio/server/local-models.mjs:222-231`），多发一个被忽略的字段只产生契约噪音。可观测口径 = 请求体 `lyrics` 键的存在性（设计 §4.2 / A-08） |
| 覆写层级 | **前端 `useSkillWords` 渲染层覆写**（采纳主理人裁定 2，与设计 §D-01 一致） | `~/.hhai-studio/skill-catalog/` 随上游目录刷新会被覆盖、铁律不删改用户目录；服务端 `skill-catalog.mjs` 读取层覆写同样会被冲掉。渲染层覆写对刷新免疫、改动面最小（只动 `SkillPage.tsx` 一个 hook）。**裁定：不做服务端覆写，前端覆写表为唯一实现** |

无异议项：本批无数据库变更、无新页面、页面树不变（设计 §1）。

---

## 2. 目录结构与改动面

无新目录。改动全部落在既有文件；新增文件仅 3 个：

```
packages\openfilm\
├─ studio\server\
│  ├─ local-models.mjs        [改] ① generate 透传防御（steps/seed，§4.2）② 新增 folders 子路由（§4.4 API-04x）
│  ├─ get.mjs                 [改] VERBS.music/sfx 的 steps 加 default: 8（§4.2）
│  └─ local-models.test.mjs   [改] 补 steps/scan-model 用例（§5）
├─ studio\ui\src\
│  ├─ components\
│  │  ├─ AppMenu.tsx          [改] D-03 删社区行+弹层+连带 import（设计 §4.1 D-03）
│  │  ├─ SkillPage.tsx        [改] useSkillWords 覆写表 + details 字段（§4.5）
│  │  ├─ library\
│  │  │  ├─ LibraryDrawer.tsx [改] D-02/D-04/D-05/D-06 入口删除 + P0-3 修复（§4.3/§4.6）
│  │  │  └─ sfx\AiGeneratePanel.tsx [改] vocalMode 单选（§4.1）+ steps 提交固化（§4.2）+ 分组 B 模型下拉（§4.4）
│  │  │  └─ audio\
│  │  │     ├─ AudioWorkbench.tsx   [改] MODES.sfx 删 remix（设计 D-06）
│  │  │     └─ RadioPills.tsx       [新] 两态/多态互斥单选 pill 组（§5）
│  │  └─ settings\
│  │     ├─ LocalModels.tsx   [改] 卡片顶部新 ModelFolderSection（设计 §4.6）
│  │     ├─ ModelFolderSection.tsx  [新] 模型根目录区块组件（§5）
│  │     ├─ AgentsSection.tsx [改] D-07#1 删「查看账户」按钮
│  │     ├─ OpenFilmAgentDialog.tsx [改] D-07#2 website prop 传 undefined
│  │     └─ ProvidersSection.tsx    [改] D-07#3 openfilm 服务商不传 website
│  ├─ lib\
│  │  ├─ local-models.ts      [改] 新增 useLocalModelFolders hook + ScanModel 类型（§4.4）
│  │  ├─ product-links.ts     [改] 删 communityChannels 导出（§4.6 附表）
│  │  └─ brand-links.test.ts  [改] 断言改写（§4.6 附表）
│  └─ i18n\zh-CN.ts           [改] 新增 17 词条（设计 §6.1；其余四语包不进模块图，不动）
└─ src\
   ├─ local-weights.mjs       [改] ① DEFAULT_MODEL_ROOT 常量 ② prefsRoots 读 modelRoot/modelFolders ③ weightRoots 链尾追加（§4.4）
   ├─ local-run.mjs           [改] music/sfx 分支 family 允许由 options.family 指定（§4.4）
   └─ local-audio.mjs         [改] generate() 支持 o.weights 显式权重路径覆盖（§4.4）
```

目录规范不变：组件落 `components\<域>\`，纯逻辑落 `lib\`，服务端路由落 `studio\server\`，引擎侧落 `src\`；`noUnusedLocals` 约束下删入口必须连 import 一起清（REQ §2 事实 3、上一批 S2-1 教训）。

---

## 3. 数据模型

本批**无数据库变更**。唯一持久化新增 = `~\.hhai-studio\prefs.json` 三个字段，经 `prefs.mjs` 的 `prefsOf` 校验并入 `Prefs` typedef / `DEFAULT_PREFS`（`prefs.mjs:25,28,74-90`）。

### 3.1 新增字段

| 字段 | 类型 | 校验 | 默认 | 语义 |
|---|---|---|---|---|
| `modelRoot` | `string \| null` | `isAbsolute(v)` → `resolve(v)`，同 `projectsFolder` 的校验写法（`prefs.mjs:76,84`） | `null` → 出厂默认 `F:\HHMXK` | 模型根目录；`null` = 未改过，UI 显示出厂默认 |
| `modelFolders` | `string[]` | 每项 `isAbsolute` + trim；去重（Windows 大小写不敏感比较 resolved 小写）；≤ 20 条 | `[]` | 「添加文件夹」列表 |
| `modelChoice` | `string \| null` | `typeof v === 'string' && v.startsWith('scan:')`，否则 null | `null` | 选中的文件夹模型 id（shape 见 §4.4）；library 模型的选择不存这里（走既有 providerSettings 机制，不变） |

出厂默认常量落在 `src/local-weights.mjs`（与 `DEFAULT_ROOTS` 并列，`local-weights.mjs:30`）：

```js
/** 模型根目录的出厂默认（v04 批次拍板：默认值可改，不锁子目录）。 */
export const DEFAULT_MODEL_ROOT = 'F:\\HHMXK';
```

### 3.2 持久化示例（可执行——手工写入 prefs.json 即生效）

```json
{
  "proxies": { "on": true, "height": 720 },
  "seenVersion": null,
  "projectsFolder": null,
  "keys": null,
  "autoVersions": false,
  "showAutoVersions": false,
  "libraryCategories": null,
  "sfxWeightRoots": [],
  "modelRoot": "F:\\HHMXK",
  "modelFolders": ["F:\\HHMXK\\music", "E:\\models\\ace"],
  "modelChoice": "scan:F%3A%5CHHMXK%5Cace-step%5Cacestep-v15-turbo-q8_0.gguf"
}
```

（`modelRoot` 写成与出厂默认相同的值或 `null` 等价；`sfxWeightRoots` 是既有裸读字段，`writePrefs` 的 `kept` 合并保证它不丢，`prefs.mjs:112-115`。）

### 3.3 扫描条目形状（`ScanModel`，内存态，不落盘）

```ts
interface ScanModel {
  id: string;            // `scan:<encodeURIComponent(absPath)>` —— 前缀 `scan:` + 绝对路径 URL 编码（Windows 冒号/反斜杠都被编码，无歧义可逆）
  kind: 'music' | 'sfx'; // 由 family 白名单映射（§4.4 扫描规则第 3 步）
  family: string;        // familyOf(rel) 的结果， ∈ { ace_step, stable_audio, yue2 }
  name: string;          // 权重文件去扩展名的 basename
  folder: string;        // 所在文件夹绝对路径（UI 标注「本地文件夹 · {folder}」用其 basename）
  rel: string;           // 相对扫描根的路径，`/` 分隔
  bytes: number;         // 文件大小
}
```

### 3.4 权重发现链的扩展（`src/local-weights.mjs`）

`weightRoots()`（`local-weights.mjs:86-90`）由「env > prefs sfxWeightRoots > DEFAULT_ROOTS」改为**链尾追加**：

```
env HHAI_SFX_WEIGHTS  >  prefs sfxWeightRoots  >  DEFAULT_ROOTS  >  prefs modelRoot(或 DEFAULT_MODEL_ROOT)  >  prefs modelFolders
```

- 只追加不抢占：现有根目录的解析顺序与结果不变（现有 external 模型、引擎发现零回归）；
- 新根只补缺：`weightFor(family)`（`:124-130`）按序取第一个命中，现有根没有的 family 才轮到 `F:\HHMXK`；
- 连带收益：TTS/克隆的引擎发现（`familyWeights`，`:138-153`）同样吃到新根目录——US-5「选中后该目录内的大模型被加载调用」对四类全部成立；
- 全链 `.filter(isFolder)`（`:89`）不变：盘符不存在/无权限的目录自然出局，不抛错。

---

## 4. 接口契约（冻结）

### 通用约定（本批不变，重申以防漂移）

- 统一错误通道：`HttpError(status, message, { code, action })`（`studio/server/local-models.mjs:143-158`），`message` 一律中文、`action` 是「下一步做什么」；引擎原文只进日志（`~/.hhai-studio/logs/local-models.log`）。
- `/api/local-models/generate` 契约不变（AUDIO-DOMAIN-PLAN §4.3）：`folder`/`verb`/`prompt` 必填语义不变；响应 `{ ok, taskId, path, saved?, text, durationMs, route, warnings? }`。
- 本批**不新增引擎 flag、不改 get.mjs 的 VERBS 选项集形状**（唯一例外：steps 加 `default`，见 §4.2）。
- 鉴权/幂等：沿用现状（本机服务、launch key），新 API 无额外鉴权面；folders 子路由全部幂等（同一请求重复执行结果一致）。

---

### §4.1 纯音乐（F-104 + 拍板 5）

**裁定（对移交裁定 a 的修正）**：`vocalMode` 是 **`AiGeneratePanel` 的组件内部 state，不进请求体**。理由：① 引擎无 instrumental 参数，服务端无处消费该字段；② `generateRoute` 的 `asked` 是白名单构造（`local-models.mjs:222-231`），透传未知字段只会误导后续开发以为服务端有语义；③ 设计 §4.2 的可观测验收（A-08）本来就落在「请求体无 `lyrics` 键」上。契约口径：**请求体有 `lyrics` 键 = 带人声；无 `lyrics` 键 = 纯音乐**。

前端契约（`AiGeneratePanel.tsx`，开发照抄）：

```tsx
// 新增内部态（:69 附近）：
const [vocalMode, setVocalMode] = React.useState<'vocal' | 'instrumental'>('vocal');
// 不持久化：面板卸载即复位（组件卸载 state 自然丢弃，无需 localStorage）。
// 渲染位置：verb === 'music' 分支内，生成时长行（:196-207）之后、歌词标签（:211）之前：
{verb === 'music' ? (
  <div className="mt-3">
    <RadioPills  // §5 新组件
      ariaLabel={t('aiAudio.vocal.label')}
      options={[{ id: 'vocal', label: t('aiAudio.vocal.withVocals') },
                { id: 'instrumental', label: t('aiAudio.vocal.instrumental') }]}
      value={vocalMode} onChange={setVocalMode} />
  </div>
) : null}
// 联动（两态状态表，与设计 §4.2 一致）：
// vocal（默认）：歌词框渲染；请求体在 lyrics.trim() 非空时带 lyrics（:149 现状不变）
// instrumental：歌词框**不渲染**（非禁用置灰）；请求体**永不含 lyrics 键**（连空串都不传）
```

请求体构造改动（`:146-151`，唯一改动点）：

```tsx
const body: Record<string, unknown> = {
  folder: root, verb, prompt: asked, seconds, model: chosen, steps,
  ...(seed 有有限数字时 { seed: <number> } : {}),                              // §4.2 连带修复
  ...(verb === 'music' && vocalMode === 'vocal' && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
  ...(verb === 'music' && style.trim() ? { style: style.trim() } : {}),
};
```

服务端映射规则（**现状已满足，冻结为契约，禁止改动**）：
- `local-models.mjs:227`：`...(body?.lyrics && takes('lyrics') ? { lyrics: body.lyrics } : {})` —— falsy（缺键/空串）不透传 ✅
- `providers/local.mjs:123`：`extra = { lyrics: args.lyrics, ... }`，`local-audio.mjs:131-132`：`const lyrics = String(o.lyrics ?? '').trim(); if (lyrics) args.push('--lyrics', lyrics)` —— 空串不落 flag ✅
- **不新增引擎参数、不加 instrumental 特判**（引擎实测无此能力；纯音乐 = 不给 `--lyrics`，由模型按 prompt 自行决定无人声，这是引擎侧唯一正确的表达）。

验收挂钩：A-08（请求体 JSON.stringify 可观测）。

---

### §4.2 steps 修复契约（F-001/F-002，三处防御全定死）

**根因定谳（修正 REQ §2 事实 1 的「疑似引擎 CLI」猜测）**：报错 `--steps needs a value: [--steps <n>]` 正是 `get.mjs` 自己发的——证据链：
1. 前端 `AiGeneratePanel.tsx:147` 发的 `steps` 是 **number**（`:96` 的 `within(...)` 返回数字）；
2. 服务端 `local-models.mjs:229` 原样透传数字：`...(body?.steps && takes('steps') ? { steps: body.steps } : {})`；
3. `get.mjs:253` 的 checkArgs 只收字符串：`if (typeof v !== 'string' || !v.trim()) throw usage('--steps needs a value: ' + flagHelp(...))`；
4. `flagHelp`（`get.mjs:224-227`）对可选参数加方括号 → `[--steps <n>]`，与用户报错格式**逐字符吻合**。

⇒ **面板上点一次生成必现此错**（music 与 sfx 同路径）。同理，**seed 是同款 bug**：`:148` 发 number，`local-models.mjs:226` 透传 number，`get.mjs:253` 拒收 → 填了 seed 的生成同样报 `--seed needs a value`。本批连带修复 seed。

**防御 ① 服务端透传处（`studio/server/local-models.mjs:226,229`，照抄）**：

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

要点：数字一律 `String()` 后再进 checkArgs；空白串/NaN/非有限数 **不透传**（不是透传空串）；上限 64 与 VERBS 声明一致（`get.mjs:83,95`），ace_step 的 8 步钳制仍由引擎调用层负责（`local-audio.mjs:126-128`）。

**防御 ② `get.mjs` VERBS 补 default（`get.mjs:83,95`，照抄）**：

```js
// sfx（:83）与 music（:95）的 steps 项：
steps: { value: 'n', min: 1, max: 64, integer: true, default: 8 },
```

效果：CLI/agent 路径上 steps 缺省时由 `checkArgs` 的 default 补齐（`get.mjs:264-265`），任何路径都不再出现裸 `--steps`。

**防御 ③ 前端钳制公式固化为唯一取值点（`AiGeneratePanel.tsx:96`）**：

- `:96` 的 `const steps = within(Math.round(Number(stepsText) || STEPS_MAX), 1, STEPS_MAX);` **原样冻结**——它是提交路径唯一取值点；
- `:147` 请求体只允许用 `steps`（钳制结果，number），**禁止**用 `stepsText`（原始输入）；
- `:231` 的 onBlur 回写保持；`generate()` 内不做二次解析（`:96` 是渲染期常量，即提交值）。

**验收口径**：任何 stepsText 输入（`''`/`'abc'`/`'0'`/`'-5'`/`'99'`/`'8.6'`）下点击生成，`JSON.stringify(body)` 中 `steps` ∈ [1,8] 整数，服务端透传给引擎的参数列表含 `--num-inference-steps <n>`（`local-audio.mjs:128`），**不可能**出现 `--steps needs a value`。服务端单测见 §5 / A-01。

---

### §4.3 P0-3 配音面板「点击无响应」根因定谳与修复（F-003）

**核实结论（对移交裁定 3 的回答）**：
- `SHOWN.audio.voice` 兜底**已天然存在**：`LibraryDrawer.tsx:88` 的模块级初始对象已含 `voice: 'ai' as 'ai' | 'cloud'`，且 SHOWN 不落 localStorage（每次启动重建，`:80-89` 注释「kept while the drawer closes and opens again」）——**不存在「旧 localStorage 残留缺 voice 键」的路径**，无需补防御代码。
- **真根因**：`LibraryDrawer.tsx:233-237` 的 `toWorkbench`：

```ts
const toWorkbench = (domain: AudioDomain) => {
  const cat = domain === 'tts' ? 'voice' : domain;
  pickAudioTab(cat, 'ai');
  if (cat !== 'voice') show(cat as Category);   // ← BUG：voice 域不切换分类
};
```

用户在任何非配音分类下点侧栏「AI 配音」快捷入口（`:506-513`），`pickAudioTab` 更新的是隐藏状态，`show()` 被跳过 → 画面纹丝不动 = 「点击无响应」。REQ §2 事实 2 的两个可疑点（SHOWN 初始对象、pickAudioTab 合并）均排除。

**修复契约（一行）**：`:236` 删掉 `if (cat !== 'voice')` 条件，无条件 `show(cat as Category)`。

**验收**：A-03——dev 4757 冷启动 → 点素材库 → 点「AI 配音」→ `AudioWorkbench domain="tts"`（`LibraryDrawer.tsx:608`）渲染且可交互；连续开关抽屉 3 次一致；无控制台报错。若实测仍有用户报的其他复现路径（D2 流程），按 REQ F-003 口径升级处理；本修复为**必做项**（根因已证）。

---

### §4.4 模型根目录（F-201，本批最大技术不确定点的定死规则）

#### 4.4.1 扫描识别规则（唯一口径）

对扫描根集合（= `[prefs.modelRoot ?? DEFAULT_MODEL_ROOT, ...prefs.modelFolders]`）中的每个目录 `dir`：

1. **取文件**：`scanLibrary(dir)`（`sfx-weights.mjs:107-139`）——扩展名白名单 `gguf/pth/ckpt/pt/safetensors/onnx`（`:20`）；深度 ≤ 8；跳过隐藏目录、符号链接/Windows junction（`:117-118`）、`node_modules/__pycache__/site-packages/venv`（`:22,99`）；不可读目录计 0 条**不报错**（`:113`）。
2. **认家族**：`familyOf(rel)`（`:87-91`，needle 表 `:28-84`）。
3. **白名单过滤**：本批只收录 `family ∈ { ace_step → music, stable_audio → sfx, yue2 → music }` 的条目（与 AiGeneratePanel 的两个 verb 对齐，`AiGeneratePanel.tsx:19`）；`family === 'unknown'` 或其余家族（TTS/克隆/foley 等）**不收录**——TTS/克隆仍走 `local-engines` 引擎发现通道（`lib/local-models.ts:154-168`），本区块不重复造。
4. **去重**：a) `scan` 自身按 path 去重（`:132`）；b) 与 `externalModels()`（`local-weights.mjs:160-165`）已认领的 weight 文件 **abs 路径相同**的条目不进分组 B（防止同一权重以「已下载」和「本地文件夹」双条目出现）；c) 跨目录同 abs 只出一条。
5. **上限保护**：单目录收录条数 > 500 时截断前 500（按 rel 排序）——`scanLibrary` 是同步 fs walk，防整盘扫描卡死事件循环。
6. **UI 语义**：目录不存在/盘符不在/无权限 → 该目录计 0 条（第 1 步已保证不抛错）；添加的文件夹整目录 0 合法条目 → HTTP 400，不加入列表（§4.4.2 API-042）。

#### 4.4.2 新增 API（挂进 `localModelsRoute` 的 parts 分支，`studio/server/local-models.mjs:464-495`）

**API-040 `GET /api/local-models/folders`**
- 响应 200：`{ root: string, folders: string[], models: ScanModel[], selected: string | null, selectedLost?: boolean }`
- `root` = `prefs.modelRoot ?? DEFAULT_MODEL_ROOT`；`models` = 4.4.1 规则对 root+folders 的并集（root 在前）；`selected` = `prefs.modelChoice`，若其解码 abs 已不是文件 → 服务端把 prefs 写回 null 并带 `selectedLost: true`（重启回落提示 `settings.local.rootDir.missingAfterRestart` 的触发源）。

**API-041 `PUT /api/local-models/folders/root`**  body `{ path: string | null }`
- 校验：null（恢复出厂默认）或 `isAbsolute(path)`；非法 → 400 `bad-request`「路径无效，请重新选择」。
- 不校验存在性（不存在的根目录合法，只是扫出 0 条——异常场景 §7.3 第 1 条的「下拉空 + unreachable 提示」由 UI 按 `models.length === 0 && !existsSync(root)` 判定，existsSync 走响应新增的 `rootExists: boolean` 字段）。
- 写 prefs.modelRoot；返回 API-040 全量。

**API-042 `POST /api/local-models/folders`**  body `{ path: string }`
- 校验 `isAbsolute` + 存在 + 是目录；非法/超长/UNC 网络盘（`path.startsWith('\\\\')`）→ 400 `bad-request`「路径无效，请重新选择」。
- 去重：resolved 小写比较，与 root 或既有 folders 重复 → 400 `duplicate`「该文件夹已在列表中」（**不加入**，幂等）。
- 扫描校验：按 4.4.1 对该目录扫描，0 合法条目 → 400 `folder-empty`「该文件夹不含可用模型」（**不加入**，已选状态不变）。
- 通过 → 追加进 prefs.modelFolders（≤20）→ 返回 API-040 全量。

**API-043 `DELETE /api/local-models/folders?path=<encodeURIComponent(abs)>`**
- 在 folders 中移除该路径（不存在 → 404）；若 selected 指向的模型在该目录下 → prefs.modelChoice 置 null。
- 根目录不可删（UI 不提供入口；直接调用返回 400 `bad-request`「根目录不能移除，只能修改」）。

**API-044 `PUT /api/local-models/folders/selected`**  body `{ id: string | null }`
- id 必须在当前 `models` 列表内或为 null，否则 404 `no such model`；写 prefs.modelChoice。

#### 4.4.3 生成语义（选中文件夹模型后「直接调用该目录内大模型」）

- 前端：`AiGeneratePanel` 模型下拉（`:236-241`）扩为两个 optgroup——分组 A「内置与已下载」= 现有 `useLocalModels` 列表按 kind 过滤；分组 B「本地文件夹」= 新 hook `useLocalModelFolders()`（§5）的 `models.filter(m => m.kind === verb)`，条目文案 `settings.local.rootDir.folderTag`（{folder}=所在文件夹 basename）。默认选中：`modelChoice`（若 kind 匹配且在列）→ 否则沿用现状（`found[0]`，`:104`）。请求体 `model` = scan id。
- 服务端 `generateRoute`：`body.model` 以 `scan:` 开头时——decode 出 abs；`statSync` 不是文件 → **424 `model-missing`**，中文错误含模型名（「模型文件已不在：<name>，请重新选择」；沿用 `explain`/`LocalError` 通道，`local-models.mjs:154-158`），无僵尸任务（running Map 的 finally 清理 `:257-260` 不变）；`family = familyOf(abs)`，不在白名单 → 400。随后在 `asked` 构造后把 `{ family, weights: abs }` 注入 extra 透传链（见下）。
- `providers/local.mjs` `run()`（`:87-145`）：ctx.model 为 scan id 时，`models.find(...)` 未命中不改判错逻辑，而是解析出伪模型 `{ id, name }` 并在 `extra`（`:123`）追加 `family` 与 `weights` 两个键（extra 的 JSON 序列化透传链 `:135-136` 不变）。
- `src/local-run.mjs` music/sfx 分支（`:49-61`）：`family` 改为 `（typeof extra.family === 'string' && extra.family） || FAMILY[id]`——options 先解析（现状 `:55` 已在 family 之前解析，只需调序）。
- `src/local-audio.mjs` `generate()`（`:116-117`）：`o.weights` 存在且 `existsSync(o.weights)` 时跳过 `weightFor`，直接 `{ abs: o.weights, ... }` 进 `--model`（`:122`）——引擎 CLI 本来就吃绝对路径，**引擎零改动**。

#### 4.4.4 与既有机制的边界

- 设置页「安装/开关/卸载」交互（`LocalModels.tsx:90-99,136-139`）完全不变；scan 模型不进 `localModels()` 的 ABOUT 过滤清单（`local-models.mjs:104`），不出现在按用途分组列表里，只出现在下拉分组 B。
- `external: true` 语义（`lib/local-models.ts:26-27`）不变：分组 B 是**可点选的独立清单**，不是 LocalModel.external 的展示位（设计 §4.6「同一通道呈现」按本契约落地为「同一生成通道 + 同一下拉」，不伪装成 LocalModel）。

---

### §4.5 复刻文案覆写契约（F-101，D-01）

**机制**：`useSkillWords`（`SkillPage.tsx:31-37`，SkillsPane `:21,58,309` 与 SkillPage `:53` 共用）加渲染层覆写表。

- **匹配键**：`skill.uid === 'openfilm/replicate'`（uid 格式 `owner/name`，无版本号——`src/skills.mjs:8`、`src/skills.test.mjs:442`；目录名里的 `replicate@eef1ee5e` 是版本快照，不进 uid）。**禁止**用 name/locale 字段匹配。
- **覆写表结构**（放 `SkillPage.tsx` 内或 `lib/skill-word-overrides.ts`，冻结如下）：

```ts
/** 渲染层覆写：uid → 字段覆写。只管 zh-CN（LOCALE_ONLY 构建语言恒为 zh-CN，docs/AUDIO-DOMAIN-PLAN 附录 A.1）。 */
const WORD_OVERRIDES: Record<string, { title?: string; summary?: string; details?: string }> = {
  'openfilm/replicate': {
    summary: '给它一条视频，用 Replicate 视频复刻重做一遍：可以逐帧一模一样，也可以换成你的内容。',
    details: '适合：看到一条喜欢的视频，想做一条一模一样的，或者做一条自己的同款。\n它会：用 Replicate 视频复刻把它重新做出来，每个时刻都对上（实测，不是估）；做出来的每一部分你都能再改。',
  },
};
```

- **应用点**：`useSkillWords` 改为返回 `{ title, summary, details }` 三字段——`title/summary` 在 `inLanguage(...)` 结果之上应用覆写（`:33-36`）；`details` 由覆写表提供，无覆写时回 `inLanguage(skill.shown?.details, lang) ?? undefined`（SkillPage `:54` 改从 `words.details` 取）。
- **语言范围**：覆写表只含 zh-CN 值，仅 `lang === 'zh-CN'` 时应用；ja/ko/es 的词面留存数据层（设计 §D-01#3：用户不可见，中文-only 构建下其他语言包不进模块图，AUDIO-DOMAIN-PLAN 附录 A.1）。**不做全语言覆写**。
- **豁免与不动项**：`SkillsPane.tsx:3,7,43,95,101`、`SkillPage.tsx:6,20,148,156,188` 的 OpenFilm 全是代码注释，用户可见面 0 命中，不属判据范围（设计 §D-01 已核实），不强制改；uid/repo/provider id 按口径③不改；`skill-catalog.test.mjs:91` 的 uid 断言不受影响。
- **连接口**：覆写不经过 i18n 词包、不占门禁基数。

---

### §4.6 删除项的契约影响（D-02~D-07 逐条定谳）

#### 4.6.1 `/api/sfx-library` 保留声明（采纳主理人裁定 1）

- **服务端 API 全链保留不删**：`studio/server/sfx-library.mjs` + 路由注册 + `sfx-library.test.mjs` + 前端组件 `sfx/SfxLibraryPanel.tsx` 及其 `lib/`（`sfx/lib/api.ts:60,112` 的 fetch 调用面）全部原样。
- 契约语义：**API 在、无前端调用 = 不可达 = 对用户已下线**。D-05 删除后 `SfxLibraryPanel` 全仓 0 组件引用（仅 `LibraryDrawer.tsx:36` import 一处，必删以过 noUnusedLocals；组件文件本体保留）。
- P3（音效库管理器）复用时恢复一个 import + 一个分类条目即可，零服务端改动。

#### 4.6.2 【主理人已裁定 · D-05 方案 Y 最小版（冻结，2026-11-17）】AI 音效工作台经快捷入口可达

> 架构师原方案 X（音效工作台本批不可达）已被主理人推翻：用户修的是 AI 音效**生成**（F-002 steps + 删【复刻】），删的是【音效】【本地音效】**素材库分类**（浏览/下载素材列表）——两者是不同界面，必须分开处置。本节按方案 Y 最小版冻结。

**已核实代码事实**：`LibraryDrawer.tsx:501` 已有 `cat === 'sfx' ? null :` 的专门全宽布局（音效工作台原生全屏态，连侧栏 rail 都不渲染）；`:506-513` 快捷入口数组 `['music', 'sfx', 'tts']`（`toWorkbench` 直达）；`:146` 回落判定唯一；`:592` sfx 实例化点健在。

**契约（5 条，开发照抄）**：

1. **CATEGORIES 渲染列表删 `sound`、`sfx`**（`:43`，侧栏 11 分类——需求三达成）。`type Category`（`:39`）**保留 'sfx'**（cat 仍可为 'sfx'）。
2. **`:146` 回落判定集合与渲染集合分离（本条是硬约束）**：侧栏渲染用删后的 11 分类集合；回落判定用「11 分类 ∪ 'sfx'」——否则快捷入口 `show('sfx')` 会被 `categories.includes(shownCat)` 回落到 media，回归「点了没反应」。`'sound'` 残留照旧回落 media（判定集合不含 sound；`:691-698` 的 sound 渲染分支随之成死代码删除）。
3. **`:159-162` 的 sfx 次 tab 改为单元素** `[['ai', t('audioWork.tab.sfxAi')]]`——「我的音效」次页签删除（属「本地音效」范畴）；单 tab 不渲染 tab 条（与 D-04 music 同款处理，`length > 1` 判定共用）。连带：`:228` pickAudioTab 的 sfx 分支收窄（`SHOWN.audio.sfx` 类型收窄为 `'ai'`）、`:591-604` 分支中 mine 半边（`SfxLibraryPanel` 渲染）删除、`:36` 的 `SfxLibraryPanel` import 必删（组件本体保留）。
4. **`:506` 快捷数组、`:501` 全宽布局、`:592` 实例化点全部保留不动**；P0-3 修复（`:236` 删 `if (cat !== 'voice')`）在此生效——修复后 sfx/voice 快捷入口都正常切换分类（§4.3）。
5. **音效工作台内删【复刻】**（需求四）：`AudioWorkbench.tsx:69` MODES.sfx 删 remix 行 + `:346` sfxRemix 特判删；**音乐域复刻/续写/转风格保留**（`:63-65`，设计已定）。

**语义口径（回填需求的表述）**：音效工作台经快捷入口可达（全宽态），素材列表类入口全清。`audioWork.quick.sfx` 与 `audioWork.tab.sfxAi` **不是死键**（渲染面虽只剩快捷入口/数据结构引用，代码引用仍在）；`audioWork.tab.sfxMine` 死键（见 §4.6.3 清单）。

#### 4.6.3 死键定谳清单（全部保留词包，门禁基数只增不减；以 zh-CN.ts 行号为准）

| 键 | 行号 | 定谳 | 证据 |
|---|---|---|---|
| `audioWork.tab.musicLibrary` | 3022 | 死键（D-04） | 引用仅在 `LibraryDrawer.tsx:160`（随删） |
| `audioWork.tab.sfxAi` | 3023 | **不是死键，保留在用（方案 Y）** | `:162` 的单元素 tabs 数组仍引用；tab 条单 tab 不渲染，但代码引用仍在 |
| `audioWork.tab.sfxMine` | 3024 | 死键（D-05 + 方案 Y） | `:162` 的 `['mine', …]` 随「我的音效」次页签删除 |
| `audioWork.about.sfxRemix` | 3057 | 死键（D-06） | `AudioWorkbench.tsx:346` 特判随删；四语包同键不动 |
| `audioWork.quick.sfx` | 3002 段内 | **不是死键，保留在用（方案 Y：快捷入口保留）** | `:510` 的 `audioWork.quick.${domain}`，`:506` 数组保留 sfx 项 |
| `appMenu.community` | 22 | 死键（D-03） | `AppMenu.tsx:154` 随删 |
| `appMenu.officialCommunity` | 26 | 死键（D-03） | `AppMenu.tsx:162` 随删 |
| `appMenu.social.*`（rednote/bilibili/douyin/wechat/instagram/youtube） | 23 | 死键（D-03） | 唯一引用 `AppMenu.tsx:112` 在 `social()`，只被弹层 `:163,167` 调用。⚠️ zh-CN.ts:338/349/360 的 `social` 是其他段（导出预设），**不相干，勿动** |
| `appMenu.weChatCopy/Copied/CopyFailed/Group/GroupHint/GroupCopied` | 27-32 | 死键（D-03） | 唯一引用 `weChat()` `:119-132`，只被弹层调用 |
| `assetDrawer.byCommunity` | 38 | 死键（**本来就是**） | 组件 0 引用；SkillPage 用的是 `gallery.byCommunity`（`SkillPage.tsx:150-151`），设计 §6.3 的「死键候选」定谳为死键 |
| `audioWork.openProject` | 2984 | 死键（D-04 连带） | 两处引用 `LibraryDrawer.tsx:620,688` 均在被删的 music 曲库分支/空态（`:610-622`、`:671-690`）里 |
| `assetDrawer.cat_sound` | 976 | 死键（D-05 连带，设计 §6.3 漏列，此处补入） | `:486` 的 `assetDrawer.cat_${id}` 随分类删除 |
| `assetDrawer.cat_sfx` | 979 | 死键（D-05 连带，补入） | 同上 |
| `settings.providers.account` | 2844 | **不是死键，保留在用** | `ProvidersSection.tsx:215`（服务商 keysUrl 登录按钮）仍引用；AgentsSection.tsx:438 的删除不影响 |

明确不是死键：`audioWork.mode.remix`（音乐域 `AudioWorkbench.tsx:63` 在用）、`assetDrawer.source_community`/`contributeAssets`（非转场分类在用，设计 §D-02）、全部 `settings.local.*` 既有词条、`audioWork.tab.ttsAi/ttsCloud`。

门禁基数：现有「中文键齐全 143/143」→ 新增 17 词条（§6.1：aiAudio.vocal.* 3 + settings.local.rootDir.* 14）→ **新基数 160**（以执行期实际新增为准，执行阶段同步门禁清单；删除不降基数——拍板 4）。

#### 4.6.4 `brand-links.ts` / `product-links.ts` 无引用导出清理清单（裁定 4 定谳）

| 导出 | 位置 | D-03/D-07 后的生产引用 | 裁定 | 测试改写 |
|---|---|---|---|---|
| `communityChannels` | product-links.ts:4-10 | 0（AppMenu.tsx:8,163 是唯一引用，随弹层删） | **删** | brand-links.test.ts:23-25 三行断言删 |
| `CREATOR_HANDLE` | product-links.ts:12 | 0（AppMenu.tsx:120-166 全在弹层/微信按钮内，随删） | **删** | brand-links.test.ts:26 删 |
| `CREATOR_CHANNELS` | product-links.ts:15 | 0 直接引用，但被 `creatorChannels`（:22）依赖 | **保留** | brand-links.test.ts:27-33 保留 |
| `creatorChannels` | product-links.ts:21-23 | 0（AppMenu.tsx:36 随删），但被 `locale-only-guard.test.ts:43,55` 引用——它守护的是「中文-only 构建的渠道过滤不许简化」护栏（AUDIO-DOMAIN-PLAN 附录 A-2 裁定） | **保留** | locale-only-guard.test.ts **不动** |
| `BRAND.site` | brand-links.ts:68 | `providers.ts:116`（PROVIDER_SITES.openfilm）仍在引用 | **保留** | test:10,22 保留 |
| `BRAND.siteUrl` / `BRAND.accountUrl` | brand-links.ts:70,72 | D-07 后 0 生产引用；但属 BRAND 配置面（「域名到位只改这一个文件」的自述，:4）且对象字面量属性不触发 noUnusedLocals | **保留**（删了是纯美观改动、有回归风险，账户入口 Q1 后可能恢复） | test:11-12 保留 |
| `BRAND.docsUrl` / `changelogUrl` | brand-links.ts:74,76 | changelogUrl 被 `WhatsNew.tsx:92` 引用；docsUrl 0 引用但同属配置面 | **保留** | test:13-14 保留 |
| `BRAND.community.*` / `BRAND.creator.*` | brand-links.ts:78-93 | 生产引用随 product-links 收缩归零，但它们是 DEFAULTS 钉住线上地址的载体，test:15-18 仍在守 | **保留** | test:15-18 保留 |

净效果：`product-links.ts` 只剩 `CREATOR_CHANNELS` + `creatorChannels`；`brand-links.test.ts` 第二条测试删 4 行断言（:23-26），其余原样；`PROVIDER_SITES` 整表不动（`providers.ts:115-116`，D-07#3 只改 ProvidersSection 渲染条件）。

#### 4.6.5 其余删除项的连带清理（开发执行清单，全部来自实读）

| 项 | 位置 | 动作 |
|---|---|---|
| D-02 转场社区 | `LibraryDrawer.tsx:567`（SideLine 的 community 三元）、`:568-569`（CONTRIBUTING 链接）、`:637`（SourceChips 的 sources 过滤 `'community'`，仅 transition 时） | 按设计 §D-02：三处入口删除；`SourceChips/SourceBadge` 组件与词条不动 |
| D-04 曲库 | `:159-160`（music 次 tab）、`:578-587`（tab 条渲染加 `length > 1` 判定）、`:610-622`（曲库列表+按钮）、`:671-690`（music 空态，含 `:683-686` AI 生成按钮、`:688` openProject）、`:88`（SHOWN.audio.music 收窄 `'ai'`）、`:227`（pickAudioTab music 分支收窄） | 死代码清理；`audioTabs` music 只剩 `[['ai', …]]` |
| D-05 分类（方案 Y） | `:43`（CATEGORIES 13→11：删 `sound`、`sfx`）、`:39`（**type 保留 'sfx'**，'sound' 来自 LibraryCategory）、`:88`（SHOWN.audio.sfx 类型收窄 `'ai'`）、`:146`（**回落判定集合保留 'sfx'**，见 §4.6.2 第 2 条——硬约束）、`:159-165`（audioTabs.sfx 改单元素 `[['ai', …]]`；music 同 D-04；voice 不动）、`:228`（pickAudioTab sfx 分支收窄）、`:578-587`（tab 条 `length > 1` 判定，music/sfx 单 tab 均不渲染）、`:591-604`（sfx 分支**保留**，删其中 mine 半边）、`:36`（SfxLibraryPanel import 必删，组件本体保留）、`:691-698`（`cat === 'sound'` 渲染分支成死代码 → 删；`SoundRow` import `:24` 若 0 残余引用一并删）、`:501/:506/:576/:592`（全宽布局/快捷数组/host-panel 条件/实例化点**全部保留不动**） | `shownCat` 残留 `sound` → `:146` 回落 media；残留 `sfx` → 判定集合放行，进入音效工作台全宽态；自排序列表里的被删分类由 `arrangedCategories` 的 `rest.includes` 过滤天然剔除（`lib/library-categories.ts:19-20`——**library-categories.ts 本身无分类清单、无需清理**，移交裁定 3 的核实结论） |
| D-06 复刻 | `AudioWorkbench.tsx:69`（MODES.sfx 删 remix 行）、`:346`（about 特判随删） | `LAST_MODE` 残留 'remix' → `:125` 的 `modes.find(...) ?? modes[0]` 自动回落「生成」（模块级对象 `:78`，刷新即清，无持久化）——**无需额外防御** |
| D-07 链接 | `AgentsSection.tsx:438`（整按钮删）、`OpenFilmAgentDialog.tsx:61-62`（`website` prop 传 undefined，`DialogIdentity` 已是可选）、`ProvidersSection.tsx:136,146`（`provider.id === 'openfilm'` 时不传 website；**其他服务商保留**） | 元素级删除、无占位无空态（拍板）；`SettingsLinkButton` 在 AgentsSection 若 0 残余引用清 import（tsc 把关） |

---

## 5. 公共模块清单

| 模块 | 类型 | 用途 | 引用方 | 落地时机 |
|---|---|---|---|---|
| **RadioPills**（`components/library/audio/RadioPills.tsx`，新增） | 新组件 | 互斥单选 pill 组：props `{ options: {id,label}[], value, onChange, ariaLabel }`，`role="radiogroup"` + 子项 `role="radio"` + `aria-checked`；样式复制 AudioWorkbench 模式条 pill（`:353-361`） | P-001 vocalMode（本批唯一消费方；后续复用） | 与 AiGeneratePanel 改动同一任务卡先落 |
| **ModelFolderSection**（`components/settings/ModelFolderSection.tsx`，新增） | 新组件 | 模型根目录区块：rootPath 展示/修改（`api.pickFolder`）、添加文件夹、列表+移除、模型下拉（分组 A/B）；内部状态表按设计 §4.6（scanning/unreachable/empty/noModel/duplicate/badPath/missingAfterRestart）；复用 `Card/SettingsButton/settingsError` 样式（`settings/ui`） | LocalModels.tsx 卡片顶部（介绍语 `:76` 之后、分组列表 `:77-102` 之前） | folders API（§4.4.2）先行 |
| **useLocalModelFolders**（`lib/local-models.ts` 新增 hook） | 新 hook | 读 `GET /api/local-models/folders`（useLocalModels 的同款写法 `:47-65`），返回 `{ data, problem, refresh }`；ScanModel 类型同文件导出 | ModelFolderSection + AiGeneratePanel（分组 B） | folders API 先行 |
| AiGeneratePanel | 改动 | vocalMode 单选（§4.1）+ steps 提交固化（§4.2）+ 下拉分组 B（§4.4.3） | AudioWorkbench `:371-377`（panel 分支复用，签名不变） | — |
| AudioWorkbench / AudioModelBar / AudioDropZone | 复用 | D-06 只删 MODES.sfx 一行 + :346 特判；其余不动 | LibraryDrawer 三处 | — |
| SourceChips / SourceBadge | 复用 | 组件本体不动；transition 入参过滤（D-02） | LibraryDrawer `:637` | — |
| scanLibrary / familyOf（`sfx-weights.mjs`） | 复用 | 扫描识别唯一实现（§4.4.1），不复制不 fork | 服务端 folders API | — |
| `prefs.mjs` writePrefs/prefsOf | 改动 | Prefs typedef + DEFAULT_PREFS + prefsOf 加三字段校验（§3.1）；原子写/保留未知字段机制不动 | folders API、local-weights | — |
| `api.pickFolder`（`api.ts:160`） | 复用 | 根目录修改与添加文件夹的系选框 | ModelFolderSection | — |
| brand-links.test.ts | 改动 | §4.6.4：删 :23-26 断言；locale-only-guard.test.ts **不动** | — | D-03 同卡 |
| local-models.test.mjs | 改动 | 补用例：① generate 透传——body.steps 为 number/空白串/NaN 时，进 checkArgs 的 steps 是合法字符串或缺省、无裸 `--steps`（A-01）；② folders API 的 add 去重/0 模型拒绝/root 校验；③ scan 模型 generate 的 model-missing 分支 | — | §4.2/§4.4 同卡 |
| zh-CN.ts | 改动 | 新增 17 词条（设计 §6.1 全表照抄）；en/ja/ko/es **不动**（LOCALE_ONLY 不进模块图） | — | 各 UI 卡各自补键，最后统一核基数 160 |

---

## 6. 口径文件变更（执行阶段落盘，本方案只定内容）

### 6.1 `docs\brand-scope\BRANDING-SCOPE.md` 修订条目（D-04 作废）

1. **§6 决策记录 D-04 条目**：状态由「有意保留（Q1 暂缓期）」改为——
   > **D-04【已作废 · 2026-11-17 v04 批次用户拍板 1】**：设置页 3 处 `openfilm.dev` 链接（HHAIStudio 账户弹窗「查看账户」、账户弹窗身份区 website、服务商官网 openfilm 项）**已全部移除**。依据：本批「全线移除 OpenFilm 文字标识」拍板覆盖既有 D-04 口径；充值/账户直达的暂缓期代价（用户失去一键直达，需另行指引）已被拍板接受。内部标识符（provider id `openfilm`、`PROVIDER_SITES.openfilm`、`BRAND.accountUrl` 常量、`saveOpenFilmModels`）按口径③保留。
2. **§3（Q1 暂缓口径）**：补注一行「v04 批次起，账户/充值入口不再出现在设置页（D-04 作废）；Q1 暂缓期的服务解耦范围不变」。
3. **§1 分层口径**：第②层（用户可见文案）的已知例外清单里删除「设置页 3 链接」项。

### 6.2 ADV-15 门禁判据调整（建议：改 PASS，并入 A-04）

- 现状：ADV-15 = WARN（设置页 3 链接有意保留，不计退出码）。
- 3 链接删除后，用户可见面 OpenFilm 命中应为 **0** → **ADV-15 从 WARN 改为 PASS 判据，判据文本与 A-04 合并**：「zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中」，建议直接并入白标验收节（1.7），撤销独立 WARN 登记。
- **豁免清单（随判据固化，防误伤）**：① 内部标识符口径③：i18n key 名、provider id、localStorage 键、`saveOpenFilmModels`、CLI 命令名 `openfilm open`/`openfilm skill add`（zh-CN.ts:162,1039）；② 内部地址常量：`brand-links.ts` 的 DEFAULTS/BRAND（含 `openfilm.dev`、github.com/openfilm/...，`:12,16,20`）、`providers.ts:116` 的 PROVIDER_SITES；③ **href 属性值**：`WhatsNew.tsx:92` 的 changelogUrl 链接保留（更新日志入口，渲染文本是中文词条，URL 不属「文案」判据）、`SkillPage.tsx:150` 的 makerOf 链接；④ 诊断流与 `/api/*` 字段；⑤ `*.bak-*` 备份文件与 `dist/` 产物。
- 若 QA 保守起见暂不并节，允许过渡口径：ADV-15 保持独立条目但判据改 PASS（命中 > 0 即 FAIL）。

---

## 7. 风险清单

| # | 风险 | 影响 | 防御（已写进契约） |
|---|---|---|---|
| R1 | D-05 删 13→11 分类后，`shownCat`/自排序列表残留 `sound`/`sfx` | 白屏/报错 | `:146` 的 `categories.includes → 'media'` 回落已在（实测路径）；`arrangedCategories` 的 `rest.includes` 过滤天然剔除（`library-categories.ts:19-20`）——契约禁止为此新增迁移代码 |
| R2 | 方案 Y 的 `:146` 回落判定集合若误用删后的渲染集合（11 分类），快捷入口 `show('sfx')` 会被回落 media——音效工作台打不开（回归「点了没反应」） | 需求四的 AI 音效修复不可验收 | §4.6.2 第 2 条硬约束：判定集合 = 11 分类 ∪ 'sfx'；A-10 验收路径（快捷入口 → 音效工作台 → 模式条只剩「生成」）实测收口；`'sound'` 残留照旧回落 media |
| R3 | D-06 后 `LAST_MODE.sfx === 'remix'` 残留 | 音效面板初始模式异常 | `:125` `?? modes[0]` 回落已在；模块级对象无持久化，刷新即清。**契约禁止加特判** |
| R4 | D-04 后 localStorage/会话残留 `audioTab.music === 'library'` | 音乐页签异常 | SHOWN 不落 localStorage（每次启动重建）；类型收窄为 `'ai'` 后渲染条件只认 `'ai'`，残留值无渲染面 |
| R5 | D-03 删 AppMenu 后 noUnusedLocals 连环爆（import/状态/handler 约 15 处） | tsc 失败 | §4.6.5 已列清理面（Users/ChevronRight/SocialLogo import、community 状态族、socials/weChat/chinese）；`chinese`（`:35`）与 `language` 需核实弹层外是否仍有引用，tsc 把关 |
| R6 | brand-links 收缩误伤 locale-only 护栏 | 中文-only 构建回归 | §4.6.4：`creatorChannels`/`CREATOR_CHANNELS` 保留，locale-only-guard.test.ts 不动 |
| R7 | steps/seed 修复只改一处（如只加 VERBS default） | number 透传仍会在 `get.mjs:253` 报错 | 三处防御全做（§4.2）：透传 String 化是**根因修复**，default 与前端钳制是纵深；单测锁 A-01 |
| R8 | P0-3 只补 SHOWN.voice 兜底（REQ 原猜测方向） | 真根因（`:236` 不 show）不修，bug 仍在 | §4.4.3 定谳根因为 `toWorkbench` 条件；修复一行，A-03 实测收口 |
| R9 | 文件夹扫描同步阻塞（scanLibrary 是 sync walk） | 选大目录时 UI 卡顿 | §4.4.1 第 5 步 500 条截断 + 目录数 ≤ 1+20；若仍卡，后续批次再谈 worker 化（本批不过度设计） |
| R10 | 选中模型生成时文件被移动/删除 | 僵尸任务/裸错误 | §4.4.3：statSync 失败 → 424 model-missing 中文含模型名；`running` Map 的 finally 清理（`local-models.mjs:257-260`）保证无僵尸 |
| R11 | scan id 注入攻击（body.model 伪造 `scan:` 指向任意文件） | 任意文件被当权重喂引擎 | §4.4.3：family 必须过白名单（needle 表）+ `takes('steps')` 同款白名单构造风格；非白名单 family 直接 400；decode 后仍要求 `isAbsolute` 且存在 |
| R12 | prefs.json 手改/旧版本回写丢字段 | 配置静默丢失 | `writePrefs` 的 kept 合并机制（`prefs.mjs:112-115`）本就保留未知字段；新增字段进 `prefsOf` 后成为受管字段 |
| R13 | 143 门禁基数没同步 → 本地化门禁 FAIL | 收口阻塞 | §4.6.3：新基数 160（以实际新增为准），执行阶段第一张卡先改门禁清单 |
| R14 | ADV-15 判据未同步 → QA 按旧 WARN 口径放行 | 白标验收失真 | §6.2 已给 PASS 判据文本与豁免清单，Phase 5 照抄 |
| R15 | vocalMode 被实现成请求体字段/持久化 | 契约漂移、服务端噪音 | §4.1 明确「组件内部态、不进请求体、不持久化」；A-08 验收只看 lyrics 键存在性 |

---

## 8. 方案冻结声明

- **冻结范围**：§3 数据模型（prefs 三字段 + ScanModel shape）+ §4 全部接口契约（含 API-040~044、steps 三处防御、P0-3 修复点、覆写表结构、删除项清理清单）。
- **变更流程**：任何变更必须更新本文件对应条目并同步通知全部受影响开发；禁止口头约定、禁止开发自行「顺手改」契约点。
- **两处架构师裁定的裁定结果（2026-11-17 主理人已回签，契约冻结）**：
  1. §4.1：`vocalMode` 不进请求体——**采纳确认**；
  2. §4.6.2：原方案 X（音效工作台不可达）**被推翻**，改按主理人裁定的**方案 Y 最小版**冻结（判定集合保留 'sfx'、sfx 次 tab 只剩 ai、快捷入口/全宽布局/实例化点保留），回填需求四的验收路径。
- **契约冻结确认**：主理人 2026-11-17 复函确认 §4.2 steps/seed 三处防御、§4.3 P0-3 一行修复、§4.4 文件夹模型全契约（扫描规则/prefs 三字段/API-040~044）、§4.6.4 brand-links 清单、§6.2 ADV-15 改 PASS、门禁基数 143→160、§8 开工顺序——全部冻结，进 Phase 4 拆卡。
- **开发前置顺序建议**：① §4.2 steps/seed（P0，独立可测）→ ② §4.3 P0-3 一行修复 → ③ folders API + prefs 字段（§4.4.2 前置）→ ④ ModelFolderSection + useLocalModelFolders + AiGeneratePanel 分组 B → ⑤ D-02~D-07 删除批（含 brand-links 清理与门禁基数）→ ⑥ vocalMode + RadioPills → ⑦ 覆写表（独立小卡）。
- 完工判据挂钩 REQ §8 的 A-01~A-13；本方案不替代验收清单。
