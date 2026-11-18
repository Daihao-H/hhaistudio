# 自测记录 · T16 + T17 · 音频工作台框架 + AI 音乐入口显性化

执行者：frontend-audio ｜ 日期：2026-11-17 ｜ 改动范围：`packages\openfilm\studio\ui\src\` 下前端与 i18n

---

## 一、验收标准逐条自测

| # | 验收标准 | 自测方法 | 结果 | 证据 |
|---|---|---|---|---|
| 1 | `audioWork.*` 词条在五个词包里都存在，界面不再显示路径字面量 | 脚本比对 5 个包的 `audioWork` 叶子集合与 en 是否一致、是否非空；再逐条检查卡片清单 63 条 + `settings.local` 4 条 | ✅ | `audioWork` 97 个键 / **85 条字符串叶子**，`zh-CN / en / ja / ko / es` 完全一致且无空串；卡片清单 **63/63 命中**；`settings.local.kinds.tts|clon`、`.where.tts|clon` **4/4 命中** |
| 1b | 设置页「本地服务」整屏不留路径 | 取 `LocalModels.tsx` 里所有 `'settings.local.*'` 字面路径 + 模板拼接，在五包里逐个查 | ✅ | `about` **13/13**（与 `local-models.mjs` 的 `ABOUT` 13 个 id 一一对应，无多无缺）、`kinds` 6/6、`where` 6/6、`failed` / `retry` 2/2；五包 0 缺 0 空 |
| 2 | 组件里用到的每一条词条都能取到（不留路径） | 扫描 6 个组件里所有 `audioWork.* / aiAudio.* / settings.local.*` 字面路径 + 模板拼出的枚举值，在 en 与 zh-CN 里逐个 `lookup` | ✅ | 用到 **87 条路径，全部取得到**（en 与 zh-CN 都非空） |
| 3 | 8 个模式都有表单（不再是 textarea 占位 + 「契约还没到」） | 读 `AudioWorkbench.tsx` 的 `MODES` 表与表单渲染分支，逐个模式核对字段 | ✅ | 见下表「8 个模式」；占位分支已删除 |
| 4 | 每个模式的字段按 §4.4 的参数硬约束 | 对照 `docs\AUDIO-DOMAIN-PLAN-2026-11-17.md` §4.4 逐项核对；克隆样本**不设参考文本必填** | ✅ | 见下表；克隆模式只有「样本 + 名字」，没有参考文本输入 |
| 5 | 服务端还没答的模式不许「点了报 400」 | §4.2 规则：按钮禁用 + 一行说明 + 去设置 | ✅ | 4 个参考音频模式 `live` 未置位 → 按钮 `disabled` + `audioWork.contract.pending` 说明 |
| 6 | 「加入时间线」按钮能出现并可用 | `LibraryDrawer` 三处 `<AudioWorkbench>` 传 `onAdd` → `actions.addFile` → `ProjectView.addMedia({atPlayhead:true})` | ✅ | `AudioResultList` 的 `onAdd` 不再为空；文件长度由 `/api/projects/<id>/media?what=probe` 取得，片段不会被截成默认 1 秒 |
| 7 | `MyVoices` 不再永远拿到空数组 | `AudioWorkbench` 自己读 `GET /api/voices`（`myVoices` prop 仍可覆盖），映射 `Voice → MyVoice` | ✅ | 删音色后重读列表；选中的音色消失会自动改选第一个 |
| 8 | T17 音乐入口常驻 | 音乐页签顶部常驻按钮（曲库页签）+ 空态同一按钮；无项目时 `disabled` + `audioWork.openProject` 提示 | ✅ | `LibraryDrawer.tsx` 两处；空态原 `projectFolder ? … : null` 已改 |
| 9 | 音效页签行为与音乐页签一致 | 两处均为常驻 + `disabled` | ✅ | 音效侧原本就常驻，音乐侧已对齐 |
| 10 | `AudioModelBar` 对 tts/clon 能拿到状态 | `useVoiceEngines()` 读 `GET /api/local-models/voices`；`voiceStatusOf()` 映射 ready/unavailable + 原因 | ✅ | `ALONE_MODEL` 补 tts/clon；原因码 `weights-missing / engine-missing / runtime-missing` 各有词条 |
| 11 | 按 purpose 分档校验 + 文案具体 | `AUDIO_LIMITS` 三档 + `checkAudio(file, purpose)`；文案带**实际值与界限值** | ✅ | 单测 6 条全绿；例：「样本只有 1.2 秒，太短了；至少要 5 秒以上干净的人声。」 |
| 12 | `AudioDropZone` 的 `ACCEPT` 不再硬编码 | 由 `limitsOf(purpose).formats` 生成 | ✅ | 附带在框内显示该档的 `5–60 s · 24 MB` |
| 13 | 结果列表支持 running / failed / retry / cancel | 请求期间插入 running 行（带取消）；失败带可读原因（服务端原文）+ 重试（同一份参数重发） | ✅ | `send()` / `retry()` / `cancel()`；`replays` 按 run id 记住请求 |
| 14 | 试听音色不伪造接口 | 服务端无 `GET /api/voices/:id/audio`，`/api/saved/file` 也读不到音色目录 → 不渲染试听按钮 | ✅ | `MyVoices` 未传 `onSpeak`，代码注释与本次交付单都写明「待接」 |
| 15 | 类型检查全过 | `npx tsc -p studio/ui --noEmit` | ✅ | 0 error |
| 16 | UI 单测不被改坏 | `node --test studio/ui/src/lib/*.test.ts` | ✅ | **730 passed / 0 failed**（含改写的 `audio-files.test.ts` 6 条） |
| 17 | 不重建 `studio/ui/dist`、不碰正式包 | 打包验证输出到 `tmp\ui-build-check`（已删）；核对 `dist` 内文件名与本次打包哈希不同 | ✅ | `dist` 13:28 那次是**别人的构建**（产物 `index-KmRsN1Xw.js`，我的是 `index-BR02JSls.js`），我没写 `dist` |
| 18 | `.ts/.tsx` = UTF-8 无 BOM + 纯 LF | 逐个文件查 `\r\n` 与 BOM | ✅ | 14 个改动文件全部通过 |

### 8 个模式（现在的状态 · 字段 · 请求）

| 领域 | 模式 | 状态 | 表单字段 | 请求（§4.3） |
|---|---|---|---|---|
| 音乐 | 生成 | **answered**（`AiGeneratePanel` 原样复用） | 提示词 / 时长 3–300s / 歌词 / 风格 / seed / steps / 模型 | `{folder, verb:'music', prompt, seconds, …}` 不变 |
| 音乐 | 复刻 | 表单完整，**按钮 disabled（待接后端）** | 提示词 + **参考音频**（5–60s）+ 时长 | `{verb:'music', mode:'clone', prompt, seconds, referenceAudio}` |
| 音乐 | 续写 | 同上 | 提示词 + **源音频**（5–60s）+ 时长（=**新增段长度**，默认 15s） | `{verb:'music', mode:'continue', prompt, seconds, referenceAudio}` |
| 音乐 | 转风格 | 同上 | 提示词 + 参考音频 + **风格文本** + 时长 | `{verb:'music', mode:'style', prompt, style, seconds, referenceAudio}` |
| 音效 | 生成 | **answered**（`AiGeneratePanel`） | 提示词 / 时长 0.5–22s / seed / steps / 模型 | 不变 |
| 音效 | 复刻（音→音） | 表单完整，**按钮 disabled（待接后端）** | 提示词 + 参考音频 + 时长 | `{verb:'sfx', mode:'clone', prompt, seconds, referenceAudio}` |
| 配音 | 文字转语音 | **表单 + 请求已接**；本机无 TTS 权重 → 按钮 disabled（模型未就位，可一键去设置） | 文本 + **音色下拉**（我的音色） | `{folder, verb:'tts', text, voice, voiceId}` |
| 配音 | 音色复刻 | **表单 + 请求已接**；同上受权重限制 | 音色名字 + **克隆样本**（5–60s）；**无参考文本**（零样本） | `POST /api/voices {name, sample(base64)}` 或 `{folder, name, reference}` |

> 每个模式都有一行 `audioWork.about.*` 如实说明它能做什么：
> 复刻＝「随参考音频重生成，不是原曲照搬」；续写＝「引擎没有物理续接，原音频在前、新段接在后」；
> 转风格＝「风格只能靠文字，引擎没有风格参考音频入口」；音效复刻＝「不是原样复制，也不是逐字节相同」。

---

## 二、异常场景自测

| 场景 | 期望 | 结果 |
|---|---|---|
| 拖入 1.2 秒的克隆样本 | 拒绝并说清缺多少 | ✅ `cloneShort`，文案带实际 1.2 与下限 5 |
| 拖入 90 秒的克隆样本 | 拒绝并说上限 | ✅ `cloneLong`（上限 60） |
| 拖入 40 MB 音频当克隆样本 | 拒绝（24 MB 上限，body base64 只装得下这么多） | ✅ `cloneSize` |
| 同一个 90 秒文件当「参考音频」 | 放行（同一档 5–60s，不误杀） | ✅ 单测覆盖 |
| 已选文件后切换用途（参考 → 克隆） | 不合规的自动移出并说明 | ✅ `AudioDropZone` 的 purpose 副作用 |
| 没打开项目 | 三个页签的入口都在，按钮 disabled + 说明 | ✅ |
| 模型/引擎没就位 | 按钮 disabled（不是点了报错）+ 原因 + 去设置 | ✅ `ready` 门 + `AudioModelBar` |
| 运行中点「停下」 | 请求中止，行显示「已停下」并可重试 | ✅ |
| 运行失败 | 显示服务端原文（中文一句话），可重试 | ✅ |
| 音色被删后又选它 | 下拉自动改选第一个，不会拿已删 id 去合成 | ✅ `voiceId` 副作用 |
| 旧 Saved 条目点「加入时间线」 | 先 `saved/take` 引进项目，再放播放头 | ✅ |
| `POST /api/voices` 返回 `voice:null`（后端未 await） | 不依赖响应体：成功后重读 `GET /api/voices` | ✅ |

---

## 三、涉及文件清单

**改（14）**——都在 `packages\openfilm\studio\ui\src\`：
- `i18n/zh-CN.ts` / `en.ts` / `ja.ts` / `ko.ts` / `es.ts` —— 只增：`audioWork`（97 键 / 85 叶子）、`settings.local.kinds.tts|clon`、`.where.tts|clon`、`settings.local.about.*` 8 条（tts/clon 模型介绍）、`settings.local.failed` / `.retry` 2 条（改前就缺，`LocalModels.tsx:51/:139` 在用，模型下载失败时会露出路径）
- `lib/audio-files.ts` —— 按 purpose 分档的 `AUDIO_LIMITS` / `limitsOf` / `checkAudio(file, purpose)`；`AudioFileFacts.file`
- `lib/audio-files.test.ts` —— 跟上新 API，加克隆分档用例
- `lib/local-models.ts` —— `ALONE_MODEL` 补 tts/clon；`useVoiceEngines()`、`voiceStatusOf()`；`LocalReason` 补 engineMissing/runtimeMissing
- `components/library/audio/AudioDropZone.tsx` —— ACCEPT/上限按 purpose；具体文案（带数字）；用途切换复核
- `components/library/audio/AudioModelBar.tsx` —— tts/clon 走 voices 通道
- `components/library/audio/MyVoices.tsx` —— `myVoiceOf()` 映射层；试听待接
- `components/library/audio/AudioWorkbench.tsx` —— 8 模式表单 + 请求 + 四态结果 + 音色列表
- `components/library/LibraryDrawer.tsx` —— 传 `projectId`/`onAdd`；T17 音乐入口常驻（两处）；`LibraryActions.addFile`
- `components/ProjectView.tsx` —— `addFile` 落到 `addMedia({atPlayhead:true})`

**备份**（同目录，`*.bak-20261117-1305`）：上述 14 个文件中的 13 个 + `lib/audio-files.test.ts.bak-20261117-1305`（该文件是先写后补备份，内容为改前原文）。

**复用（未新增重复实现）**：`AiGeneratePanel`（两句生成）、`AudioResultList`、`AudioModelBar`、`AudioDropZone`、`MyVoices`、`lib/local-models` 的 `sizeText`、`api.bring` / `api.takeSaved` / `addMedia`、`studioHost.folders.pathOf`。

---

## 四、未覆盖项 / 遗留问题

1. **无浏览器，未做渲染与点击验证**：布局观感、下拉、拖拽的真实交互没有截图证据；验证只到「类型 + 单测 + 打包」。
2. **4 个参考音频模式（音乐复刻/续写/转风格 + 音效复刻）的请求路径没有被执行过** —— 按钮是关的。`referenceOf()`（把电脑上的文件 `api.bring` 进项目拿相对路径）与 `mode`/`referenceAudio` 请求体都只有静态评审。
3. **TTS / 音色复刻无法端到端跑通** —— 本机没有任何 TTS/克隆权重，`GET /api/local-models/voices` 会答 `available:false`，按钮按 §4.2 保持 disabled。有权重后应复跑一次。
4. **抠图入口未新增** —— 现有唯一入口在画布图片节点工具条（`components/canvas/panels.tsx:136`，走 `board.cutout()`，绑定画布状态）。在素材抽屉/检查器里补入口需要另接一套「选图 → CLI 抠图 → 素材刷新 → 错误提示」，属于新功能，不在本轮前端框架内；建议单开一卡，并明确放在素材抽屉「媒体」的图片选中态还是检查器。
5. **`audioWork.voiceNone`（引擎自带音色）目前是死键** —— 服务端 `sampleOf()` 只认 `voice` 或 `reference`，没有「预置音色」这条路，所以下拉里不提供该选项；等后端支持预置音色再用它，或删掉。
6. **克隆样本上限取 5–60s / 24MB**（不是卡片写的 3–30s / 32MB）：服务端 `src/audio-sample.mjs` 的 `SAMPLE_RULES` 已是 5–60s，`POST /api/voices` 的 body 上限 32MB 在 base64 之后只装得下约 24MB。前端跟服务端对齐，避免表单放行、服务端 400。

---

## 五、等 backend-audio 接通 `--mode` / `--source` 之后的复验清单

**（2026-11-17 15:1x 已按此清单做完，见第六节。）后端就绪的信号**：`get.mjs` 的 `VERBS.music.options` / `VERBS.sfx.options` 里有 `mode`（choices: generate/clone/continue/style）与 `source`（path），且 `providers/local.mjs` 把它们传到 `src/local-audio.mjs` 的 `route`（`ROUTES`）与 `ROLE_FLAGS.source_audio`。到那时按下面四步走：

1. **打开 4 个模式的按钮**（`components/library/audio/AudioWorkbench.tsx` 的 `MODES`，每处加一个 `live: true`）：
   `music.remix` / `music.continue` / `music.style` / `sfx.remix`。
2. **走一遍 `referenceOf()`（从未执行过的路径）**：拖一个**项目外**的 wav 进参考区 → 应看到 `api.bring(projectId,[at],'assets')` 把它拷进项目 `assets/`，随后请求里带的是**项目内相对路径**。若浏览器（无 `studioHost.folders.pathOf`）应看到 `audioWork.needPath` 提示而不是静默失败。
3. **逐个模式看请求体与回流**（期望 `mode` 真的变、`referenceAudio` 非空）：
   - `music/remix` → `{verb:'music', mode:'clone', prompt, seconds, referenceAudio}`
   - `music/continue` → `mode:'continue'`，`seconds` = **新增段长度**
   - `music/style` → `mode:'style'` + `style` 文本
   - `sfx/remix` → `{verb:'sfx', mode:'clone', …}`
   成功时结果行应出现**文件真名**（`answer.path` 的末段）、`warnings`（如「参考音频用了前 60.0 秒」）拼在摘要后，且「加入时间线」放下的片段长度 = 服务端 `probe` 的 `duration`（不是默认 1 秒）。
4. **同时验 TTS 两条**（若届时给了探测权重）：`tts/speak` 走 `{verb:'tts', text, voice, voiceId}`（服务端读 `voice`，契约写 `voiceId`，两个都发）；`tts/clone` 成功后**不应**依赖 `POST /api/voices` 的响应体（它当前可能回 `voice:null`），而应看到「我的音色」列表自己多出一条。
5. 复跑：`npx tsc -p studio/ui --noEmit`、`node --test studio/ui/src/lib/*.test.ts`、以及「不重建 dist」的打包验证（`--outDir` 指到 `tmp`）。

---

## 六、复验实录（2026-11-17 15:05–15:15，frontend-audio）

### 1. 4 个模式的 `live` 已打开
`AudioWorkbench.tsx` 的 `MODES`：`music.remix` / `music.continue` / `music.style` / `sfx.remix` 各加 `live: true`，注释同步改为「全部 live」。请求体字段与后端现状核对过：`get.mjs` VERBS.music 的 `mode`（choices: generate/clone/continue/style）与 `source`（path, speech）已就位；**前端发的仍是 `referenceAudio`**（服务端 `referenceAudio()` 读的就是它，再翻成 `--source`），不需要改字段名。sfx 的 mode 只有 [generate, clone]，与前端一致。
备份：`AudioWorkbench.tsx.bak-20261117-1505`。`tsc` 0 error、730 单测全绿。

### 2. 端到端实测：链路已通到引擎，**卡在最后一个 flag 上**
最小项目：`tmp/e2e-proj/`（`film.html` + 6 秒 44.1k 立体声 `assets/audio/ref.wav`，ffmpeg 合成，过 SAMPLE_RULES）。
`node tmp/e2e-mode-clone.mjs music clone` 直接调 `runGet`（不走 HTTP）：

```
[1] probe 读参考音频 ✓ {duration:6, audio:true}
[2] runGet(music, mode=clone, source=assets/audio/ref.wav, via=local)
[3] 失败（65.0 s）：audiocpp 失败（exit 1）：
    load_backend: loaded CUDA backend ... (引擎已加载、已跑)
    audiocpp_cli failed: ACE-Step task 'cover' requires source audio
```

⇒ `checkArgs(--mode/--source)` ✓、provider 把 mode 翻成 `--task-route cover` ✓、`source` 翻成音频角色 ✓、引擎被真实调起 ✓。**失败点在最后一个 flag**。

### 3. 定位：cover 路由的参考音频要用 `--audio`，不是 `--source-audio`
绕开我们的链路、直接调引擎做对照实验（同一份权重、同一条命令，只换 flag）：

| 传法 | 结果 |
|---|---|
| `--task-route cover --source-audio ref.wav` | ❌ `audiocpp_cli failed: ACE-Step task 'cover' requires source audio`（flag 就在命令行上，引擎仍说没有） |
| `--task-route cover --audio ref.wav` | ✅ **跑通**：wall 12.8 s、RTF 2.13、输出 6.0 s 48k 立体声 wav（`tmp/e2e-out.wav`） |
| `--family stable_audio --task-route cover --audio ref.wav` | ✅ **也跑通**：wall 12.8 s、输出 3.0 s 44.1k 立体声 wav（`tmp/e2e-sfx-out.wav`） |

引擎 `--help` 自己的解释也对得上：`--source-audio <wav>  Source audio path for models that take path-based source refs`（另一套机制），而 `--audio <wav>` 才是媒体输入。

⇒ **结论**：前端与 provider 链路都对，剩最后一行是 `src/local-audio.mjs` 的 `ROLE_FLAGS.source_audio = '--source-audio'` —— 对 ace_step / stable_audio 的 `cover` 路由，参考音频要发 `--audio`。**这是后端的一行修改（我没动服务端）**：建议做成按 family/route 区分，因为 `--source-audio` 对别的模型（如声音模型的 voice_ref）可能是对的，全局改掉有风险。
**当前影响**：live 已开，用户点「复刻」会得到一行**可读的引擎报错**（不是静默错误产物，也不是 400 白屏）。后端把 flag 改对即可闭环；若主理人希望在这之前先关回 `live`，一句话的事。

### 4. 词条侧
- **`audioWork.result.cancelled` 不是空的**（ops-locale 的审计是假阴性）：五包在 `result:` 块内分别是 `已停下` / `Stopped` / `中止しました` / `멈췄습니다` / `Detenido`，嵌套位置正确；`audioWork.result.cancel`（按钮「停下」）与 `audioWork.result.cancelled`（运行行的取消态）是两条独立键，都在用。**请 ops-locale 对着源码重审，别审 12:44 的 dist**（那份构建早于这批词条进包）。
- 我自己上一轮写错的 `audioWork.cloneNeed`（写了 3–30 秒）已改成 5–60 秒（五包同步，与 `about.clone`、`AUDIO_LIMITS` 一致）；该键当前无组件引用，属于排雷。

