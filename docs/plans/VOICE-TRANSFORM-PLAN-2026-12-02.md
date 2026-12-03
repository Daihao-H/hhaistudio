# 声音转化方案：参考 DaVinci Resolve 20 的 Fairlight 语音处理

> **交付对象**：Chief 汇总给业务方与研发
> **基线版本**：HHAIStudio 1.0.10（`ef4e77e0`），另有 1.0.11 两个提交已落地未发版
> **本轮输入**：① DaVinci Resolve 20 / Studio 20.x 官方发布说明与手册 ② 本机 IndexTTS 2 服务端点实读 ③ 本仓库音频链路实读
> **配套调研报告**：`docs\research\DAVINCI-VOICE-2026-12-02.md`
> **纪律**：本方案只做设计与落地排期，**不含任何代码改动**；所有能力判断均来自代码实读或本机实测，不靠猜。

---

## 0. 结论先行

### 0.1 一句话回答

**能做出达芬奇 70% 的「声音转化」体验，但不能靠 IndexTTS 2 单独做成 —— 必须把它当成一条「转写 → 合成 → 落轨」的三段流水线，而不是一个单点模型。**

### 0.2 达芬奇「声音转化」其实是六件事，不是一件事

调研后最关键的发现是：达芬奇 Fairlight 里被统称为"语音处理"的功能，实际是**六个互相独立的能力**。把它们拆开看，我们这边的可行度天差地别：

| # | 达芬奇功能 | 性质 | 我们能不能做 | 用什么做 |
|---|---|---|---|---|
| 1 | **AI Voice Isolation**（语音隔离） | 从录音里分离人声/压掉背景噪声 | ✅ **已有** | 本仓库四轨 AI 分离（`stem-separation.mjs`），可直接当隔离用 |
| 2 | **Pitch Shifter / Formant**（音高与共振峰） | 改音色的"性格"，不改语速 | ✅ **已有** | ffmpeg `asetrate`+`atempo` 组合；片段 `audioFx` 链已有 EQ/压缩/门/限幅 |
| 3 | **AI Dialogue Leveler / Matcher**（对白电平统一与匹配） | 多条对白音量、音色对齐 | ⚠️ **半有** | 响度分析已有（`analyses.json` 存 rms/peak）；自动匹配要新建 |
| 4 | **AI Voice Conversion**（声音转化/换音色） | **保留原台词，换成另一个人的声音** | ⚠️ **能拼出来，但有硬伤** | **Whisper 转写 → IndexTTS 2 用目标音色重合成**（见 §2.3） |
| 5 | **Speech-to-Text**（转写） | 音频→文字 | ✅ **已有** | 随包 Whisper（`/api/projects/:id/subtitles/transcribe`） |
| 6 | **AI Music Remixer**（音乐重混） | 按片长重建音乐 | ✅ **已有** | 音频工作台「翻新/续写/转风格」三模式（`AudioWorkbench.tsx`） |

### 0.3 最重要的那个硬伤：IndexTTS 2 不是语音转换模型

**这是本方案要你记住的第一件事。**

本机 IndexTTS 2 的服务端点（`F:\HHMXK\IndexTTS2.0_v4\server.py`，191 KB，实读全部 56 个路由）里，**生成类端点只有一个**：

```
POST /api/v1/tts
  text:      str  = Form(...)      ← 必须有文字
  spk_audio: UploadFile = File(...) ← 目标音色样本
  emo_mode / emo_audio / emo_text / vec1..vec8 / seed / temperature ...
```

它的语义是「**用 B 的嗓子念这段字**」，不是「**把 A 说的话变成 B 说的**」。达芬奇的 AI Voice Convert 要的是后者（保留原话的韵律、语气、停顿，只换音色）。

**所以：直接拿 IndexTTS 2 做声音转化，做不出来。**

可行的唯一路径是**把它当三段流水线的最后一段**：

```
原始音频 ──①转写──▶ 文字 ──②用目标音色合成──▶ 新音频 ──③落轨──▶ 时间轴
             (Whisper)          (IndexTTS 2)
```

这个方案能做，但代价必须提前讲清楚（§2.3 详述）：

| 代价 | 说明 |
|---|---|
| **台词内容会被改写** | 转写有错字，合成就会把错字念出来。达芬奇是直接处理波形，不动一个字 |
| **原始韵律丢失** | 说话人的语气、停顿、喘气全部重造。达芬奇保留这些 |
| **时长会漂移** | 合成时长 ≠ 原时长，口型对不上。**必须配 `/audio/tempo` 变速拉回** |
| **有台词缺失风险** | 转写不出来（音乐、多人重叠、方言）就直接失败 |
| **慢** | 转写 + 合成两段大模型，比达芬奇的一次推理慢得多 |

**所以本方案的定位是：达芬奇 AI Voice Convert 的"平替"，不是等价物。** 达芬奇那套是波形级神经网络处理，我们这条是"文本级重造"。在**换音色配音**这个场景（重新给动画角色配音、给素材换声线、多语言配音）里我们的方案完全够用甚至更好用（可以挑目标音色）；在**保留原表演**这个场景（演员已录好、只想去噪或统一音色）里达芬奇完胜。

### 0.4 本方案要交付的东西

1. **时间轴右键菜单里的「声音转化」入口**（用户明确要求，§3）—— 完全照抄达芬奇的操作流程范式
2. **一个声音转化对话框**，六个能力分五个档位（§4）
3. **一条真的能跑的三段流水线**（§2.3 给出每段的具体调用）
4. **明确的降级路径**：IndexTTS 2 没装/模型没起时，菜单项要显示"该装什么"，而不是报错（照抄我们既有纪律）

> **交付状态（2026-12-02 23:3x）**：以上四条**全部落地并实测过**（七批做完，执行记录见 §12，本轮换引擎的记录见 §13）。
> **一处与本文早先口径不同**：换音色这一档的引擎，落地时是 IndexTTS 2 的服务，2026-12-02 23:0x 起改为**优先走 Breeze TTS 2**（本机已装官方 VoiceLab 整包），没有它就退回原来那条。§2.3 的三段流水线仍是那条路的依据，只是换了个执行者。

---

## 1. 达芬奇 Resolve 20 的语音处理：事实核对

### 1.1 版本归属（这一节很重要，媒体上经常混）

调研中最大的坑是 **19.x 与 20.x 的功能被混着说**。核对结果：

| 版本 | 发布 | 语音相关的关键新增 |
|---|---|---|
| **Resolve 20.0** | 2025-04-04（NAB） | AI Voice Isolation（增强）、**AI Voice Conversion**、AI Dialogue Leveler、AI Dialogue Matcher、AI Music Remixer、AI 音频助手、AI IntelliScript |
| **Resolve 20.1** | 2025-08-07 | Apple Vision Pro / 空间音频格式（ASAF）；Fairlight 32-bit float 录音 |
| **Resolve 20.2** | 2025-09（维护版） | Fairlight 软淡入淡出设置、ramp-to-play 时间设置等；**没有新的语音 AI 功能** |

**结论：达芬奇 20 的「声音转化」= 20.0 引入的那批 AI 语音功能，20.1/20.2 只是音频外围。**

> 附带一个现实提醒：截至调研日（2026-12-02），Blackmagic 官网主推已是 **Resolve 21**，Resolve 20 是上一代major版本。本方案按用户指定的 20 来对标，但**新功能设计时不必被 20 锁死** —— 我们做的是自己的产品，不是复刻 20。

### 1.2 六个功能的官方定性

| 功能 | 官方描述要点 | 版本要求 | 作用粒度 | 参数 | 实时 |
|---|---|---|---|---|---|
| AI Voice Isolation | 神经网络分离人声与背景噪声 | **Studio 独占**（免费版的 Noise Reduction 是另一回事） | **Track FX**：可作用于片段或整条轨道 | **Amount 0–100%**，官方建议**从 50~70% 起**，高了会 hollow / watery | ❌ 离线渲染 |
| AI Dialogue Leveler | 自动统一对白响度（压响的、抬轻的） | **免费版与 Studio 都有** | 片段级 / Track FX | 预设（Reduce Loud Dialogue / Lift Soft Dialogue / Background Reduction）+ Output Gain 0~+6 dB | ❌ 离线渲染 |
| AI Dialogue Matcher | 让一条对白匹配另一条的音调、混响与响度 | Studio 独占 | 片段级 | 参考片段 | ❌ 离线渲染 |
| AI Voice Conversion | 把录好的对白转成另一种声音 | **Studio 独占** | 片段级 | 性别转换 / 语言无关重建 / 自定义声音模型 | ❌ 离线渲染 |
| Pitch Shifter（FX） | 移音高，不改片段速度 | **免费版可用**（insert effect） | 片段级 insert | 音高 + 共振峰修正 | ✅ 实时 |
| AI Music Remixer | 按目标时长重建音乐的节奏与结构 | Studio 独占 | 片段级 | — | ❌ 离线渲染 |

**三条来自官方文档的硬约束（直接影响我们的设计）**：

1. **Voice Isolation 是「Track FX」而不是普通 insert effect。** 达芬奇把效果分成两类：
   - **Track FX**（5 个：Voice Isolation、Dialogue Leveler、Dialogue Separator、Music Remixer 等）—— 在 Mixer 的 Track FX 区或 Inspector 里启用，作用于**整条轨道**；也可切到片段级
   - **insert effect**（28 个：De-Esser、Echo、Noise Reduction、Reverb 等）—— 从 Effects Library 拖到片段上，或拖到轨道头/混音条上
   → **我们要抄的正是这个双粒度模型**（§3.3）。
2. **Voice Isolation 不能处理实时输入，也不能用于超过两个声道的轨道。**
3. **官方推荐的处理顺序**：先匹配明显的片段增益差 → 隔离（只在噪声真的盖住台词时才开，且要保守）→ 再统一电平 → 最后才考虑 EQ 或压缩。

> **一处来源冲突（如实标注）**：Voice Isolation 是否免费版可用，各方说法不一 —— Blackmagic 官方产品页与多数教程列为 Studio 独占，个别教程称已进入免费版。**本方案按 Studio 独占标注**（保守取法），但这一条标注为存疑。

### 1.3 达芬奇的操作流程范式（我们要抄的那部分）

达芬奇的交互有一套**可总结的规律**，这是"参考达芬奇"的真正落点：

**规律一：入口在 Inspector 的 Audio 标签，不在右键菜单。**
选中片段 → Inspector → Audio 标签 → 找到对应开关 → 打开 → 调强度。
（注意：**AI 类功能只在 Fairlight 页与 Cut 页可用，Edit 页的 Inspector 里没有全部**。）

**规律二：效果分两类，作用粒度不同 —— 这是最该抄的一条。**
达芬奇把 Fairlight 效果分成 **Track FX**（Voice Isolation、Dialogue Leveler 等 5 个，在 Mixer 的 Track FX 区或 Inspector 启用）与 **insert effect**（Noise Reduction、De-Esser、Echo、Reverb 等 28 个，从 Effects Library 拖到片段上）。
两者都能作用在**片段级**或**轨道级**：放轨道头上，轨道上**之后新加的片段也自动带上**；只选部分片段处理，就拖到那几个片段中的任意一个上。
**建议（官方与资深用户一致）：默认放轨道上**，把清理类效果按轨道统一处理，只在个别片段有问题时才做片段级例外。

**规律三：强度是一根滑杆，实时试听，不满意就调。**
Voice Isolation 的 Amount 滑杆范围 **0–100%**，官方与教程都建议**从 50~70% 起步**（教程实例：瀑布底噪约 40%、发电机约 83%、风扇约 20%）。**推太高会得到"水声、薄、空洞"的人声** —— 这是达芬奇自己文档与大量用户反馈里反复强调的。
**"降得不够干净"与"人声变机器人"是两个不同的失败模式**，处理办法相反：前者加 Isolation，后者降 Isolation 或改用别的手段。

**规律四：AI 处理是离线的，不是实时监听链。**
达芬奇不做实时变声；实时变声要靠外部设备/虚拟麦克风。

**规律五：一条 FX 链上串联多个处理。**
推荐顺序：先 Voice Isolation / 降噪 → 再 Dereverb（去混响）→ 再 EQ（补回温暖与清晰度）→ 最后压缩/限幅（统一电平）。官方明确警告**不要把 Voice Isolation 开到 100% 又叠加强降噪**，会得到 watery、带artifact 的人声。

### 1.4 一个重要的印证：达芬奇自己也是走文本路线

这一点值得单独写，因为它直接决定了我们架构的正确性。

调研日（2026-12-02）Blackmagic 官方 What's New 页面已经是 **Resolve 21**（确认 Resolve 20 是上一代 major 版本），页面里对语音能力的官方描述是：

> "Generate speech from written text using one of Blackmagic's voice models **or a sample of your own**. The DaVinci AI Neural Engine can create a unique voice from as little as a **10 second clip**! **Adjust speed, pitch and even inflection**, to create multiple performances for voiceovers, narration and more."
> —— Blackmagic Design, DaVinci Resolve What's New（https://www.blackmagicdesign.com/products/davinciresolve/whatsnew）

**这段话里有两个对我们极其重要的信息**：

| 官方原文 | 对我们的意义 |
|---|---|
| "from **written text**"（从写好的文字生成） | **达芬奇自己的语音生成也是文本驱动的**，不是波形级直接变换。**我们的「转写 → 合成」架构方向正确**，不是绕远路 |
| "a sample of your own... as little as a **10 second clip**"（10 秒样本即可造出独特声音） | **达芬奇也支持"用自己的样本克隆音色"**，与我们的 IndexTTS 2 零样本克隆（5 秒）路线一致。**我们的样本门槛更低（5 秒 vs 10 秒）** |
| "Adjust speed, pitch and even inflection"（可调速度、音高、抑扬） | 说明这一族工具的**控制维度**就是速度/音高/语调 —— 与 IndexTTS 2 的 `emo_mode`（4 种情感模式）+ `/audio/tempo` + 变速一一对得上 |

另外，同一官方页面上，**Level Matcher / EQ match** 的描述是：

> "Two new clip processing options let you adjust a target clip's audio to match a **reference clip's level or tonal spectrum**. **EQ match is dynamic** and is automatically automated across your clip to maintain a tonal match. **Level Matcher** lets you seamlessly intercut clip sections without manual changes."

**这正是我们要做的「统一响度」档位**（目标片段匹配参考片段的电平），而且官方还给了更进一步的 **EQ match（动态匹配音色频谱）** —— 这是我们的 §4.2 C 档可以后续加的方向。

**结论**：我们不是在模仿一个"我们做不到"的东西，**我们的技术路线与达芬奇官方当前的路线是同一条**（文本驱动的语音生成 + 样本克隆），差别只在成熟度与工程完整度。

### 1.5 达芬奇不原生支持什么（这条决定了我们的差异化）

**达芬奇没有原生的"语音克隆/身份转换"** —— 需要第三方 VST 插件。
达芬奇能做的 Voice Conversion 是**模型内置的几条预设方向**（性别转换、语言无关重建、自定义声音模型），不是任意的"A 变 B"。

**我们的机会点在这里**：我们的 IndexTTS 2 是**零样本音色克隆**（5 秒样本即可），配合「我的音效/我的音色」已有的音色库管理，理论上**能覆盖达芬奇覆盖不到的任意"A 变 B"** —— 这是达芬奇要靠第三方插件才能做的事。

代价就是 §0.3 那五条（要走文本、丢韵律、时长会漂）。

### 1.6 达芬奇那些功能对我们"不值得抄"的

调研中发现达芬奇几个功能与我们的产品定位不匹配，**明确不抄**：

| 不抄 | 理由 |
|---|---|
| ADR 工作流（对白重录） | 我们没有录音棚/打板/对白轨的完整流程概念，这是专业影视后期流程，与我们"桌面端剪辑 + AI 生成"定位不符 |
| 多轨实时监听链 | 我们是 Electron 桌面端，不是 DAW；实时监听链的投入产出比极低 |
| Ambisonics / Dolby Atmos 7.1.4 | 我们是单机剪辑工具，不做影院级沉浸音频交付 |
| AI 音乐重混（完整版） | 我们已有「翻新/续写/转风格」三模式，能力面已覆盖，**不做第四个** |
| 达芬奇的快捷键 | 我们时间轴工具已占用大量键位（§3.5 会具体说） |

---

## 2. 我们这边的能力盘点（代码实读）

### 2.1 已有能力清单：比预想的多

这一节是方案的地基 —— 结论是**我们不缺底子，缺的是串联和入口**。

| 能力 | 实现位置 | 状态 |
|---|---|---|
| **四轨 AI 分离**（vocals/drums/bass/other） | `studio\server\separation.mjs` + `src\stem-separation.mjs` + UI `components\separation\SeparateDialog.tsx` | ✅ 已上线，**右键菜单已有入口** |
| **片段音频效果链** | `src\audio-fx.mjs`：`eq`（highpass/lowpass/peaking/lowshelf/highshelf）、`compressor`、`gate`、`limiter` | ✅ 已上线 |
| **片段音量曲线** | `src\audio-mix.mjs` `volumeCurve` | ✅ 已上线（1.0.0） |
| **保音高变速** | `src\audio-mix.mjs` `tempoChain()`（atempo 分级拆链，0.5~2 一级） | ✅ 已上线 |
| **响度/峰值分析** | `scripts\audio-measure.mjs`（db/peak/flux/centroid/even/steady/seam）+ `scripts\library-describe.mjs` 批量写入 `library/audio.json` | ⚠️ **有分析器，但是离线批量的，只覆盖音效库**（详见 §4.2 C） |
| **Whisper 转写** | `studio\server\captions.mjs`：`POST subtitles/transcribe`，逐词时间戳（VTT） | ✅ 已上线（1.0.2 随包 / 1.0.7 片段圆盘） |
| **AI 音乐三模式** | `components\library\audio\AudioWorkbench.tsx`：generate / remix / continue / style | ✅ 已上线 |
| **音色库管理** | `components\library\audio\MyVoices.tsx` + `src\local-voices.mjs` | ✅ 已上线 |
| **IndexTTS 2 服务** | `studio\server\indextts.mjs`（启停/状态）+ `src\local-engines.mjs`（调用） | ✅ 已上线 |

### 2.2 IndexTTS 2 的完整能力边界（本机实读）

**位置**：`F:\HHMXK\IndexTTS2.0_v4\`（`BUILD_INFO.json` schema = `indextts-portable-build/1`）
**注意**：代码里的旧默认路径 `F:\HHMXK\HHMX\TTS\IndexTTS2.0_v4` **已不存在**，实际在 `F:\HHMXK\IndexTTS2.0_v4`。`indexttsCandidates()` 的扫描逻辑能找得到（已实测能定位到），但**旧常量是死的**，建议后续修正。

**56 个路由里，与声音处理相关的全在这里**：

| 端点 | 作用 | 对我们的意义 |
|---|---|---|
| `POST /api/v1/tts` | 文字+音色样本 → 语音 | **流水线第②段**。参数：`text`、`spk_audio`、`emo_mode`(0 同说话人/1 参考音频/2 向量/3 情感文本)、`emo_audio`、`emo_weight`(默认 0.65)、`vec1..vec8`（8 维情感向量）、`emo_text`、`seed`（可复现）、`temperature`、`top_p`、`top_k`、`max_text_tokens_per_segment`、`interval_silence`、`scenario_id`（场景预设） |
| **`POST /api/v1/audio/tempo`** | **保音高变速**（audiotsm WSOLA），`rate` 范围 **0.5~2.0** | **流水线第③段的关键**：把合成时长拉回原时长 |
| `POST /api/v1/audio/extract` | 从视频/任意音频容器抽出音轨 → 22.05kHz 单声道 WAV | 素材预处理 |
| `POST /api/v1/segments` | 长文本分段 | 超过 120 token 的台词分段合成 |
| `GET /api/v1/subtitle` | 取合成的字幕/时间信息 | 对齐用 |
| `GET/POST /api/v1/presets` | 预设管理 | 目标音色预设 |
| `GET /api/v1/model` `POST /api/v1/model/config` | 模型状态与精度配置 | fp16/fp32 切换 |
| `GET /api/v1/history` | 生成历史（最多 20 条） | 复现与追溯 |
| `POST /api/v1/glossary` | 术语表（强制读法） | 专有名词读音 |

**关键判断**：
- **没有**语音→语音转换端点（确认过全部 56 个路由）
- **没有**降噪/分离端点（那是我们的 `stem-separation.mjs` 的活）
- **没有**音高变换端点（保音高变速 ≠ 变调，变调得靠 ffmpeg `asetrate`）

### 2.3 声音转化的三段流水线设计

#### 流程总览

```
  时间轴右键「声音转化」
        │
        ▼
  ① 选定源片段（voice/sfx/music）
        │
        ├─ 能力 A：人声分离 ──────► 直接落新轨（原素材不动）
        ├─ 能力 B：变调 ──────────► ffmpeg asetrate+atempo 落新轨
        ├─ 能力 C：电平统一 ──────► 读 rms/peak → 算增益 → 落新轨
        │
        └─ 能力 D：换音色（Voice Conversion）★ 走三段流水线
                │
                ▼
           ① 转写：POST subtitles/transcribe（Whisper）
                │  产出：VTT（逐词时间戳）
                ▼
           ② 合成：POST /api/v1/tts
                │  text = 转写文本
                │  spk_audio = 目标音色样本
                │  emo_mode=3 + emo_text（可选）
                │  seed = 固定（可复现）
                ▼
           ③ 校时：POST /api/v1/audio/tempo
                │  rate = 原时长 / 合成时长
                ▼
           ④ 落轨：新建 voice 轨，起点与原 clip 对齐
```

#### 每段的具体调用

**① 转写**
```
POST /api/projects/:id/subtitles/transcribe  { srcs: [rel] }
→ { transcribed: [rel], failed: [{src, error}] }
```
产出 `<name>.vtt`（逐词时间戳）。**注意**：转写只处理"没有 transcript 的语音"，已转写过的会直接跳过（可加 `force` 重做）。

**② 合成**
```
POST /api/v1/tts   (multipart/form-data)
  text      = 转写文本
  spk_audio = 目标音色 WAV（来源见下）
  emo_mode  = 0（跟随说话人）/ 3（情感文本）
  emo_text  = "生气地" 之类（可选）
  seed      = 固定值（保证可复现；我们已验证 seed 可复现，逻辑与 MOSS 出图一致）
  interval_silence = 段落间停顿毫秒
→ SSE 流 → /api/v1/audio/<file> 取 WAV
```
**长文本**：`max_text_tokens_per_segment` 默认 120，超过会分段；`/segments` 端点可预切。

**目标音色的三个来源**（要一起设计）：

| 来源 | 现状 | 落点 |
|---|---|---|
| **本机克隆的音色** | ✅ 已有「我的音色」库（`MyVoices.tsx` + `src\local-voices.mjs`），存的就是音色样本 | **主路径** —— 目标音色选这里，零额外依赖 |
| **云端音色服务商**（OpenAI / ElevenLabs / Inworld…） | ⚠️ 目录在 `library\voices.json`，经 `GET /api/library/voices` 提供给 UI（`library.mjs:818`）。**该文件当前被精简到只剩 OpenAI 一家**（并发会话 2026-12-02 10:48 的未提交改动，基线版本有 11 家） | 走云端 TTS 引擎（`openrouter.mjs` 那条路），**不是** IndexTTS 2 的 `spk_audio` |
| **临时上传一个样本** | 无 | 对话框给「用别的样本」入口，采样后直接当 `spk_audio` 传 |

**一个必须防的错配**：`spk_audio` 是**给 IndexTTS 2 的音色样本文件**；`library\voices.json` 里那些是**云端服务商的音色 id**。两者不能混用 —— 用云端音色要走云端引擎，不能塞进 IndexTTS 2。**UI 上必须让用户清楚知道选的是哪一类**，否则会出现"选了云端音色却用本地引擎合成"的错配。

**③ 校时（最容易被忽略、但必须做）**
```
POST /api/v1/audio/tempo   (multipart/form-data)
  file = 合成出的 WAV
  rate = 原片段时长 / 合成时长     ← 必须在 [0.5, 2.0] 内
→ 新的 WAV（保音高）
```
**若 ratio 超出 0.5~2.0**，必须拆成多级（我们 `tempoChain()` 已有这个逻辑，可直接复用），否则 IndexTTS 会返回 400。

**④ 落轨**
新建一条 voice 轨，clip 起点与原 clip 起点对齐，src 指向新 wav，时长取校时后的真实时长。

#### 这条流水线的已知问题（必须写进 UI 说明）

| 问题 | 现象 | 处理 |
|---|---|---|
| 转写错字 | 合成把错字念出来 | 合成结果旁给「按原转写文本重合成」按钮；或回字幕编辑器改词再合成 |
| 时长漂移 | 口型对不上 | ③ 段自动校时；UI 上显示"原 X 秒 → 新 Y 秒" |
| 韵律丢失 | 听起来像播音，不像原表演 | 在 UI 上写明这是"重造"，不是"换皮" |
| 转写失败 | 音乐/多人重叠/方言 | 该能力项置灰并说明原因，不做假请求 |
| 慢 | 转写 + 合成两段 | 走任务制（与分离一致），可取消、可看进度 |

### 2.4 与达芬奇的能力映射（我们 vs 它）

| 达芬奇功能 | 达芬奇做法 | 我们的做法 | 差距 |
|---|---|---|---|
| Voice Isolation | 神经网络模型，片段/轨道级，实时试听 | 四轨 AI 分离取 vocals 轨 | **我们更强**（能拿到伴奏，不只是干声） |
| Voice Conversion | 波形级神经网络，保留韵律 | 转写 + 重合成 | **我们更弱**（丢韵律、改词），但**音色自由度更高**（任意克隆） |
| Pitch Shifter | 移音高不改速度 | **ffmpeg `rubberband`（实测可用，保时长、带共振峰修正）** | 持平；±2 半音内精度 < 0.3% |
| Dialogue Leveler | 自动统一响度 | 读 `analyses.json` 的 rms + 算增益 | 持平（自动匹配音色/混响要新建） |
| Speech-to-Text | 内置 | 随包 Whisper + 逐词时间戳 | **我们更强**（逐词时间戳能做卡拉OK式对齐） |
| Music Remixer | 重建音乐 | 已有三模式 | 持平 |

### 2.5 一句话给业务方

**「声音转化」这个名字容易误解。我们做的是：把一段声音处理成另一种声音（分离/变调/统一响度），以及把一段话重新用另一个人的声音念出来（换音色）。后者更强的地方是"想要谁的嗓子都行"，弱的地方是"念出来的话可能不太一样"。达芬奇是后者做得更保真。**

---

## 3. 时间轴右键菜单的「声音转化」（用户明确要求的部分）

### 3.1 入口位置：放在哪里

**结论：放在时间轴片段右键菜单里，与既有的「AI 音频分离」相邻。**

我们已有的右键菜单结构（`ProjectView.tsx` 的 `timelineMenuExtra`，:4500）：

```
lead          → 引用到聊天 / 进入合成文件夹
extra         → 宿主应用自带的项
saveEntry     → 存为…
tools.menuExtra → 速度/音量/字幕/替换等
attrsEntries  → 复制/粘贴属性
separate      → 【AI 音频分离】(separationEntry, :4483)
```

**新菜单项插在 `separate` 之后**（同属"AI 声音处理"这一组），不打断上面已有的分组。

**为什么是音频片段专属**：达芬奇的 Voice Conversion 作用于"录好的对白"。我们的对应入口也只对 `voice` / `sfx` / `music` 三种声音片段显示（用既有的 `SOUND_KINDS` 判断，与 `separationEntry` 同一套）。对视频片段显示这个菜单项是误导 —— **但达芬奇是允许对视频片段的分离音频做 Voice Isolation 的**，所以我们的菜单项对**有分离音轨的视频片段**也应该能显示。这条要单独判断（见 §4.4）。

### 3.2 菜单项的具体形态

```tsx
// 时间轴片段右键 → 「声音转化…」
{
  id: 'voice-transform',
  label: t('voiceTransform.menu'),        // 「声音转化…」
  icon: <Mic size={14} />,                   // 或 Wand2 / AudioWaveform
  disabled: why ? true : undefined,
  hint: why,                                 // 为什么不能做（照抄 separationEntry 的写法）
  onSelect: () => setVoiceTransformAsk({ ... }),
}
```

**disabled + hint 的规矩要照抄 `separationEntry`**（`ProjectView.tsx:4483-4497`）：

```tsx
const why = !block.clipId || track == null ? t('separation.noTrack')
  : !src || !knownMedia(src) ? t('separation.noSource') : null;
```

我们的对应判定：

| 情况 | 菜单表现 |
|---|---|
| 不是声音片段 | **不显示**（整个菜单项不出现） |
| 片段不在工程里（外链素材） | 显示但置灰，hint：「这个素材不在工程里，先把它导进来」 |
| 片段没有可处理的源文件 | 显示但置灰，hint：「这个片段没有可用的音频文件」 |
| 选中了多个片段 | **只显示但置灰**，hint：「一次只能处理一段声音」 |

### 3.3 操作流程（照搬达芬奇的三段式）

达芬奇的流程是：**选片段 → 开 Inspector → 开开关 → 调参数 → 试听 → 应用**。

我们的对应设计：

```
① 时间轴上右键一个声音片段
        ↓
② 菜单里点「声音转化…」
        ↓
③ 弹出「声音转化」对话框（不是直接执行 —— 需要参数）
        ↓
④ 对话框上部：能力选择（五个档位，见 §4.1）
        ↓
⑤ 对话框中部：该能力自己的参数（照抄达芬奇「Inspector 里一排开关+滑杆」的形态）
        ↓
⑥ 对话框下部：结果预览（播放按钮 + 波形）+ 「应用到时间轴」
        ↓
⑦ 应用后：新音轨插入在原片段下方（同 separationEntry 的落轨方式）
```

**与达芬奇的两处刻意差异**：

| 达芬奇 | 我们 | 为什么 |
|---|---|---|
| 开关直接在 Inspector 里，改了立刻生效（不用"应用"按钮） | 参数在对话框里，**要按「应用」才落轨** | 我们是文件级处理（要生成新 wav），不能真·实时。达芬奇的实时是因为它改的是播放参数 |
| 结果直接在原片段上生效 | **结果落到新轨，原片段不动** | 不可逆操作不能就地改。这与我们的「AI 音频分离」行为一致（`placeSeparatedStems`：原 clip 不动，新轨插入下方） |

### 3.4 对话框的界面结构（照抄达芬奇 Inspector 的形态）

```
┌──────────────────────────────────────────────────────┐
│  声音转化                                    [×]      │
│  源：采访_原声.wav  (0:04 ~ 0:12)                    │
├──────────────────────────────────────────────────────┤
│  ◉ 分离人声        ○ 变调          ○ 统一响度        │
│  ○ 换音色          ○ 降噪                            │
├──────────────────────────────────────────────────────┤
│  [该能力的参数区]                                     │
│   强度  [────●──────]  60%                           │
│   目标音色  [我的音色 ▾]                              │
│   情感      [中性 ▾]                                  │
├──────────────────────────────────────────────────────┤
│  结果                                                  │
│  ▁▂▅█▇▃▁▂▆█▇▃▁   [▶ 试听]  原 8.0秒 → 新 7.9秒     │
├──────────────────────────────────────────────────────┤
│                          [取消]  [应用到时间轴]       │
└──────────────────────────────────────────────────────┘
```

**「强度」滑杆的范围要照抄达芬奇的建议**：不是 0~100 无脑拖，而是 **0~100 但初始值建议 40~60**（达芬奇教程实例：40%/83%/20% 视噪声类型而定）。UI 上给**分档预设**（轻度/中度/强烈）比给裸滑杆更符合达芬奇的实际用法。

**「强度推太高会变水声」这条警告要直接写在界面上**（达芬奇官方反复强调，我们的分离/变调同理）。这是"参考达芬奇"最该抄的一条 —— 它是**失败预防**，不是功能。

### 3.5 快捷键

**不新增任何时间轴快捷键。**

达芬奇的 `T`/`C`/`1~5`/`Space` 等键与我们的时间轴工具键位冲突（§1.5 已列）。声音转化是低频操作，**只走右键菜单**。

---

## 4. 五个能力档位的设计

### 4.1 总览

| 档位 | 做什么 | 技术路径 | 依赖 | 工作量 |
|---|---|---|---|---|
| **A. 分离人声** | 把人声从伴奏里分出来 | 四轨 AI 分离，取 vocals | 分离模型（已有下载流程） | **0.5 天**（复用现有对话框，只加一个入口） |
| **B. 变调** | ffmpeg `rubberband=pitch=<2^(半音/12)>`（**实测可用**，保时长、带共振峰修正） | ffmpeg（本机自带，实测确认） | **1 天** |
| **C. 统一响度** | 多条对白音量对齐 | 读 `analyses.json` 的 rms/peak → 算增益 | 已有分析数据 | **1 天** |
| **D. 换音色** ★ | 保留台词、换嗓子 | 转写 → IndexTTS 2 → tempo 校时 → 落轨 | Whisper + IndexTTS 2 | **4~6 天** |
| **E. 降噪** | 稳态噪声底（嘶声/嗡声/房间底噪） | ffmpeg `afftdn` / `arnndn` | ffmpeg | **1 天** |

### 4.2 各档位的详细设计

#### A. 分离人声（最简单，先做）

**复用度极高**：现有的 `SeparateDialog` 已经把"选模型 → 跑 → 落轨"整套做完了。声音转化对话框里的这一档，**直接把 `stems: ['vocals']` 传给现有 API 即可**。

```tsx
// 复用现有接口，不新建
api.separationStart({ project, rel, stems: ['vocals'], model })
```

**注意**：现有分离是"取某几轨"，vocals 单轨正好是 Voice Isolation 的等价物。

#### B. 变调

**本机 ffmpeg 实测结论（2026-12-02，可复现）**：ffmpeg 自带 **`rubberband` 滤镜**（`Apply time-stretching and pitch-shifting`），**它同时做音高移位与共振峰修正，且保持时长** —— 这正是达芬奇 Pitch Shifter 的完整能力，不需要退而求其次。

实测数据（440 Hz 纯音基准，脚本 `docs` 外的 `.doc-backup\2026-12-02-voice-test\measure-pitch.mjs`）：

| 处理 | 实测主频 | 理论值 | 时长 | 结论 |
|---|---|---|---|---|
| 基准 | 440.0 Hz | 440.0 | 3.000 s | — |
| rubberband −6 半音 | 311.2 Hz | 329.6 | 3.000 s | ⚠️ **偏低约 5.6%** |
| rubberband −2 半音 | 392.7 Hz | 391.995 | 3.000 s | ✅ 准（差 0.2%） |
| rubberband +2 半音 | 494.3 Hz | 493.88 | 3.000 s | ✅ 准（差 0.1%） |
| rubberband +6 半音 | 628.9 Hz | 622.25 | 2.983 s | ⚠️ 偏高约 1.1% |
| rubberband +12 半音 | 887.6 Hz | 880.0 | 2.926 s | ⚠️ **偏高 0.9%，时长缩 2.5%** |
| asetrate+aresample（对照组）+2 半音 | 493.7 Hz | 493.88 | **2.673 s** | ❌ **音高对但时长缩了 11%** |

**结论与做法**：
- **用 `rubberband=pitch=<比例>`，比例 = 2^(半音数/12)**，半音范围 **−12 ~ +12**
- **不要用 `asetrate` 方案** —— 实测它虽然音高对，但**时长会缩 11%**，必须再叠 `atempo` 补偿，链路更长且有累积误差
- **rubberband 的误差**：−6 半音时偏低 5.6%，+12 半音时偏高 0.9% 且时长缩 2.5%。**大负半音要实测校验**；若某档误差超 1%，UI 上给该档位标注"±X%"，或对该档改走「asetrate + atempo 补偿」并做时长还原
- **±2 半音内精度很好（< 0.3%）**，这是最常用的区间，作为默认推荐范围

#### C. 统一响度

达芬奇官方对这一族的描述（Resolve 官方 What's New）：

> "Two new clip processing options let you adjust a target clip's audio to match a **reference clip's level or tonal spectrum**. EQ match is dynamic and is automatically automated across your clip to maintain a tonal match. Level Matcher lets you seamlessly intercut clip sections without manual changes."

**达芬奇有两条**：Level Matcher（匹配电平）与 EQ match（动态匹配音色频谱）。我们第一版做前者（更常用、更好验证），后者列入第二版。

我们的做法：

1. 选中多条对白片段（或一条 + 一条参考）
2. 测各片段的响度
3. 目标响度：取**中位数**（比平均值抗异常值），或让用户指定目标值
4. 每条算增益 = 目标 − 自身响度
5. 用既有的片段音量（`volume`）或 `volumeCurve` 写入，**不需要重新生成音频** —— 这是纯参数操作，**瞬间完成**

**这是五个档位里性价比最高的**：零生成成本、零等待、效果可预期。

> **前提（已核实）**：响度分析有两个来源，但**都不是运行时的**：
>
> | 来源 | 是什么 | 能不能直接用 |
> |---|---|---|
> | `library/audio.json` | `scripts\library-describe.mjs` 用 `scripts\audio-measure.mjs` **离线批量**测出来的（db / peak / flux / centroid / even / steady / seam），跑在「有那些文件的机器」上，一次跑完写进 json | ❌ **只覆盖音效库素材**，时间轴上导入的音频没有 |
> | `analyses.json` | 音效库索引里存的 duration / sampleRate / channels / rms / peakOffset | ❌ 同上，只覆盖音效库 |
>
> **所以这一档必须新建一条服务端分析路径**：用 ffmpeg `volumedetect`（快）或把 `audio-measure.mjs` 的 `measure()` 提到服务端（准但慢）现场测目标片段。
>
> **建议做法**：
> - 用 **ffmpeg `volumedetect`** 做第一版（秒级返回，够用），把结果缓存进工程的 `.film/voice-levels.json`（按文件路径 + 修改时间做 key）
> - `measure()` 那个更精细的分析器（带 even / steady / seam）**留到第二版**再说 —— 它的价值在音效筛选，不在对白电平
>
> **这是实现前必须先确认的第一件事**：时间轴导入素材的响度数据从哪来。答案：**要新建，不能假设有。**

#### D. 换音色（主功能）

按 §2.3 的三段流水线实现。UI 分三步，每步可单独重做：

```
第一步：转写
  - 显示转写文本（可编辑！这是纠错的关键）
  - 原文与转写并排，改完再合成
  - 转写失败 → 明确说明，不做假请求

第二步：合成
  - 目标音色：从「我的音色」选（主路径），或本地上传样本
  - ⚠️ 本机音色（样本）与云端服务商音色（id）是两类，不能混用，UI 要分清
  - 情感：跟随原声 / 中性 / 手动指定（emo_mode + emo_text）
  - seed：默认固定（可复现），旁边一个"换一个"的按钮
  - 进度：走任务制（与分离一致），可取消

第三步：校时与落轨
  - 自动 tempo 校时
  - 显示"原 X 秒 → 新 Y 秒"
  - 落到原片段下方的新轨
```

**关键设计决策**：
- **转写文本必须可编辑**。这是我们与达芬奇最本质的差别 —— 我们的路线经过文本，所以文本就是用户必须过目的中间产物。不给编辑等于把转写错误直接变成配音错误。
- **默认 seed 固定**。与出图一致（`moss.mjs` 的 seed 语义），保证"同样的设置再点一次得到同样的结果"。
- **不做实时**。达芬奇也不做。

#### E. 降噪

ffmpeg 自带：
- `afftdn`（FFT 域降噪，轻量）
- `arnndn`（神经网络降噪，效果好但需要模型文件）

**建议第一版用 `afftdn`**，参数给两三个档位（轻/中/强）。`arnndn` 需要额外模型权重，列为可选项。

**这一档与 D 的降级路径会重叠** —— 见 §5.2。

### 4.3 「降噪」这一档的现实问题（必须提前讲）

达芬奇的 AI Noise Reduction 是**学习噪声特征**的（采样一段纯噪声让它学），效果远好于无脑降噪。

我们的 `afftdn` 是**无模型**的频域抑制 —— 对稳态噪声（嘶声、嗡声）有效，**对非稳态噪声（人声串音、突发声）效果差，而且会有"金属味"artifact**。

**所以：这一档的效果预期必须写清楚，不能吹。** 达芬奇自己也警告过叠加降噪会让人声变水声。

**更好的选择**：告诉用户「你的声音有背景音乐/人声串音，请用**分离人声**」—— 分离的 vocals 轨通常比降噪干净得多。**这是我们相对达芬奇的一个真实优势：达芬奇没有四轨分离，我们要用的时候可以先用分离。**

### 4.4 一个必须回答的边界问题

**达芬奇允许对视频片段的分离音轨做 Voice Isolation，我们的菜单项要不要对视频片段显示？**

建议：**显示，但只给"分离人声"这一档**（也就是"从这段视频里把人声抽出来"）。其余四档（变调/统一响度/换音色/降噪）只对纯声音片段显示。

理由：视频片段的分离音轨目前不作为独立 clip 存在（分离是独立动作），所以「对视频片段的音轨做处理」在我们这儿不是现成概念。**第一版不做，等分离结果落轨后，对新生成的 voice 轨做处理即可。**

---

## 5. 服务端接口设计

### 5.1 新增路由

照抄 `separation.mjs` 的结构（`studio\server\voice-transform.mjs`）。**下面是落地后的真契约**（2026-12-02 补，被 `studio\server\voice-transform.test.mjs` 钉住）：

```
GET    /api/voice-transform/options                        → { abilities, semitoneMin/Max, semitonePrecise, defaultTargetDb, denoiseLevels, cloneEngine }
GET    /api/voice-transform/voices                         → { voices: [{ id, name, seconds, engine }] }
GET    /api/voice-transform/transcript?project=&rel=        → { text }        // 无 .vtt 时是空串，200 不是 404
GET    /api/voice-transform/presets?project=               → { presets: [{ id, name, ability, params }] }
POST   /api/voice-transform/presets   { project, name, ability, params } → { preset }
DELETE /api/voice-transform/presets/<id> { project }       → { ok: true }     // 幂等
POST   /api/voice-transform/start     { project, rel? | targets: [{ rel, text? }], ability, …参数 } → { taskId }
GET    /api/voice-transform/tasks/<id>                     → { taskId, state, phase, progress, message?, result?, results?, error?, errorCode? }
POST   /api/voice-transform/cancel    { taskId }            → { ok: true }
```

`Result` 二选一：`{ kind:'file', rel, duration }`（新文件）或 `{ kind:'gain', gainDb, rmsDb, peakDb, targetDb }`（只改音量）。`result` 永远是第一条的结果（向后兼容），批量一律读 `results`。

`cloneEngine` 是 §13 新增的：`{ id, name, license }` —— 谁会来念这档换音色（本机有 VoiceLab 就是 Breeze TTS 2）、它叫什么、它的许可是什么；没有 Breeze 就是 `null`（用本机装的那些引擎）。

**拒绝规则照抄 `separation.mjs` 的 `projectFolder()` / `sourceFile()`**：
- 工程必须是绝对路径且存在
- 源必须是**工程内**的文件（`inProject` 拒绝 `../` 与外链）
- 一个任务同时（与分离一致）

### 5.2 能力到实现的映射

| ability | 服务端做什么 | 产物 |
|---|---|---|
| `isolate` | 调 `startSeparation({ stems: ['vocals'] })` | 新 wav |
| `pitch` | ffmpeg `rubberband`（保时长；`asetrate` 会缩时长，不采用） | 新 wav |
| `loudness` | 读分析/现场测 → 算增益 → **写 clip 的 volume**（不生成文件） | 直接改片段参数 |
| `voice` | 台词 → **Breeze TTS 2 克隆**（参考音频 + 参考稿）→ `atempo` 校时；本机没有 VoiceLab 时退回本机引擎（IndexTTS 2 的服务 / audiocpp 的 MOSS-TTS-Nano 等） | 新 wav |
| `denoise` | ffmpeg `afftdn` | 新 wav |

**注意 `loudness` 这一档的特殊性**：它不产出新文件，而是**改原片段的音量参数**。这与达芬奇"改播放参数"的行为一致，也是我们唯一能"实时生效"的档位。**落轨逻辑要分开处理**（改参数 vs 插新轨）。

**注意 `voice` 这一档在 §13 之后换了引擎**：本轮落地时它走的是 IndexTTS 2 的服务（`/tts` + `spk_audio`），2026-12-02 23:0x 之后改为**优先走 Breeze TTS 2**（`breezeSpeech`，克隆 + 自然语言表演指令），没有 VoiceLab 的机器上退回原来那条。两种引擎的差别只有一处实质：**Breeze 克隆要参考音频里的那句原文**（音色自己的记录，或让引擎自带的 whisper 转写），IndexTTS 2 不要。

### 5.3 任务制

五个档位里四个要跑 ffmpeg 或大模型，**都要走任务制**（与分离一致）：
- `state`: idle → running → placing → done / failed / cancelled
- `phase` + `progress`（0~100）轮询
- 可取消

**转写那段特别慢**（Whisper 大模型），进度提示要能显示"正在转写… / 正在合成… / 正在校时…"，对应达芬奇的阶段化反馈。

---

## 6. 落轨与撤销

### 6.1 落轨规则（照抄 `placeSeparatedStems`）

```
placeVoiceTransform(ask, made):
  1. 刷新素材列表（新 wav 才会出现在媒体里）
  2. 在原 clip 下方新建一条声音轨
  3. 新 clip 起点 = 原 clip 起点；入点 = 原 clip 的 inMs（截过的从同一个入点开始）
  4. 时长 = 产物真实时长
  5. 原 clip 不动
  6. 整批一次撤销
```

### 6.2 撤销

**一次操作一次撤销**（与分离一致）。用户改主意时，一步退回。

---

## 7. 界面与文案

### 7.1 界面元素清单

| 元素 | 位置 | 说明 |
|---|---|---|
| 菜单项「声音转化…」 | 时间轴片段右键，紧邻「AI 音频分离」 | 灰置 + hint 的规矩照抄分离 |
| 对话框「声音转化」 | 居中弹窗 | 结构见 §3.4 |
| 能力选择（5 个单选） | 对话框上部 | |
| 参数区 | 对话框中部 | 每能力不同 |
| 结果预览 + 试听 | 对话框下部 | |
| 「应用到时间轴」按钮 | 对话框右下 | |

### 7.2 i18n

**五个语言包（zh-CN / en / ja / ko / es）必须同步补齐键集**（既有纪律：不删任何词包，新增必须同步）。

新增词条（示意）：
```
voiceTransform.menu          声音转化…
voiceTransform.ability.isolate   分离人声
voiceTransform.ability.pitch     变调
voiceTransform.ability.loudness  统一响度
voiceTransform.ability.voice     换音色
voiceTransform.ability.denoise   降噪
voiceTransform.strength      强度
voiceTransform.targetVoice   目标音色
voiceTransform.apply         应用到时间轴
voiceTransform.needTranscribe 先转写这段话
voiceTransform.noTranscript  这段没有转写出文字，没法换音色
voiceTransform.overProcess   强度太高人声会发薄，先试听再调
voiceTransform.lengthChanged 原 {0} 秒 → 新 {1} 秒
```

### 7.3 界面必须写清楚的三句话

这三句直接来自达芬奇的用户经验，是"参考达芬奇"最该抄的部分：

1. **「强度太高人声会发薄」** —— 放在强度滑杆旁边
2. **「换音色是重新念一遍，原来的语气不会保留」** —— 放在换音色档位里
3. **「转写出来的文字可以直接改」** —— 放在转写文本框旁边

**§13 之后加了两句**（都不是达芬奇抄来的，是这档的事实）：

4. **「说话引擎：Breeze TTS 2 · VoiceLab V3 · 非商业（BreezeBlue 研究与非商业许可）」** —— 放在换音色那一栏下面。引擎是谁、叫什么、**它的许可是什么**，三样都要说：产品里凡是点了这个引擎的名字就要说清许可（`studio\server\breeze.mjs` 的 `LICENSE` 常量已经带着这句话）。
5. **「Breeze 的语气写的是一句自然语言的表演指令」** —— 放在「语气」那一格下面。这一格在 Breeze 下不是 IndexTTS 的情感向量，是一句人话。

---

## 8. 实施顺序与工作量

| 批次 | 内容 | 工作量 | 依赖 |
|---|---|---|---|
| **第 1 批** | 菜单项 + 对话框骨架（五个档位能选中、能取消） | 1 天 | 无 |
| **第 2 批** | **A 分离人声**（复用现有对话框） | 0.5 天 | 第 1 批 |
| **第 3 批** | **C 统一响度**（性价比最高，无生成成本） | 1 天 | 第 1 批 + 确认分析数据覆盖 |
| **第 4 批** | **E 降噪**（ffmpeg afftdn） | 1 天 | 第 1 批 |
| **第 5 批** | **B 变调**（asetrate+atempo） | 1 天 | 第 1 批 |
| **第 6 批** | **D 换音色**（三段流水线） | 4~6 天 | 第 1 批 + 转写 + IndexTTS 2 就绪 |
| **第 7 批** | 批量应用（多条对白一起统一响度）、预设 | 2 天 | 第 3、6 批 |

**总计约 11~13 天。**

**建议的起手顺序**：第 1 批 → 第 2 批（A）→ 第 3 批（C）→ **第 6 批（D，用户最想要的那个）** → 其余。

理由：A 复用度最高（0.5 天出效果）、C 零生成成本（1 天见效果）、D 是用户明确要的主功能但最重，放在已有三个档位跑通、能验证整条链路与撤销机制之后再做，风险最低。

---

## 9. 风险与不做

| # | 风险 / 不做 | 说明 |
|---|---|---|
| 1 | **不吹"能保留原表演"** | 换音色是"重念一遍"，不是"换皮"。文案必须如实 |
| 2 | **不做实时监听** | 达芬奇也不做；我们是文件级处理 |
| 3 | **不抄达芬奇的快捷键** | `T`/`C`/`1~5`/`Space` 与我们时间轴工具冲突 |
| 4 | **不做 ADR 工作流** | 无录音棚/打板/对白轨概念，与产品定位不符 |
| 5 | **不做 Ambisonics / Atmos** | 影院级沉浸音频，非单机剪辑工具定位 |
| 6 | **不做完整版 AI Music Remixer** | 已有三模式，不做第四个 |
| 7 | **不承诺全音域的变调精度** | 实测：rubberband 在 ±2 半音内精度 < 0.3%，但 −6 半音偏低 5.6%、+12 半音时长缩 2.5%。**大偏移必须实测校验并在 UI 标注**，不要吹"任意变调" |
| 8 | **降噪效果不夸大** | `afftdn` 对非稳态噪声效果差且有金属味；引导用户用分离 |
| 9 | **第一版不做视频片段的音轨处理** | 视频的分离音轨不是独立 clip，概念要等分离落轨后再说 |
| 10 | **转写文本必须可编辑** | 不可编辑就是把转写错误直接变成配音错误 |
| 11 | **一个任务同时** | 与分离一致，避免 GPU 抢显存 |
| 12 | **先测再改** | IndexTTS 2 首次模型加载实测 6~15 分钟（既有代码注释），UI 必须提前告知等待 |
| 13 | **目标音色的两类来源不能混用** | 本机克隆音色是**样本文件**（给 IndexTTS 2 的 `spk_audio`）；云端服务商音色是**id**（走云端引擎）。UI 必须分清，否则出现"选了云端音色却用本地引擎合成"的错配 |
| 14 | **`library\voices.json` 已被精简 —— 已查实：是有意的白标决定，不是误删** | 2026-12-02 22:10 复核：该文件从基线的 11 家服务商缩到只剩 OpenAI 的 13 个音色（基线里 cartesia 1050 条、elevenlabs 856 条、inworld 313 条），且文件被改写成新的手写目录格式；**同一批改动里，那 11 家对应的 provider 模块（azure / brave / cartesia / elevenlabs / fal / groq / inworld / keenable / mimo / pexels / pixabay / tavily / web）被整体删除**。改的是产品边界，不是数据事故。**业务方 2026-12-02 22:12 拍板：这一轮「换音色」只做本机克隆音色，云端服务商音色不做** |
| 15 | **「换音色」现在走 Breeze TTS 2 —— 它的权重是非商业许可，这个风险由业务方承担** | 2026-12-02 23:05 业务方拍板：「不用担心商业授权问题直接用，我进行商业售卖」。BreezeBlue 的权重是**研究与非商业许可**（源码 Apache-2.0，权重与**生成内容**都不可商用；商用须另向 BreezeBlue 书面授权）。**边界没变**：正式安装包**不捆绑** VoiceLab（`apps\desktop\scripts\release.mjs` 与 `apps\desktop\package.json` 里都没有 Breeze/VoiceLab 的引用，打包树里也没有这个目录），产品只是**调用人自己装的引擎**，与 IndexTTS 2 的服务同一形态。详见 §13 |

---

## 10. 附录：本轮核对到的代码位置

| 用途 | 路径 |
|---|---|
| 时间轴右键菜单组装 | `packages\openfilm\studio\ui\src\components\ProjectView.tsx`（`timelineMenuExtra` :4500、`separationEntry` :4483） |
| 片段菜单项 → 工具的跳转 | `packages\openfilm\studio\ui\src\components\use-editor-tools.tsx`（`MusicWorkbenchAsk` :60、`VideoCutoutAsk` :88） |
| 时间轴菜单组件 | `packages\openfilm\studio\ui\src\components\Timeline.tsx`（`blockMenuExtra` :713、`menuItems` :4672） |
| 菜单条目类型 | `packages\openfilm\studio\ui\src\components\ContextMenu.tsx` |
| AI 音频分离（服务端） | `packages\openfilm\studio\server\separation.mjs`（HTTP 面 :73） |
| AI 音频分离（对话框样板） | `packages\openfilm\studio\ui\src\components\separation\SeparateDialog.tsx` |
| 片段音频效果 | `packages\openfilm\src\audio-fx.mjs`（eq / compressor / gate / limiter） |
| 混音链与变速 | `packages\openfilm\src\audio-mix.mjs`（`tempoChain` :126） |
| 音频分析器（离线，库素材用） | `packages\openfilm\scripts\audio-measure.mjs`（`measure()` :94）+ `scripts\library-describe.mjs` |
| 转写与字幕 | `packages\openfilm\studio\server\captions.mjs`（`subtitles/transcribe` :444） |
| IndexTTS 服务管理 | `packages\openfilm\studio\server\indextts.mjs` |
| IndexTTS 调用 | `packages\openfilm\src\local-engines.mjs`（`runIndextts` :435） |
| 音频工作台（三模式） | `packages\openfilm\studio\ui\src\components\library\audio\AudioWorkbench.tsx`（`MODES` :89） |
| 音色库 | `packages\openfilm\studio\ui\src\components\library\audio\MyVoices.tsx` |
| **本机 IndexTTS 2 服务端** | `F:\HHMXK\IndexTTS2.0_v4\server.py`（56 路由；`/tts` :1809、`/audio/tempo` :2418、`/audio/extract` :2450） |
| **本机 VoiceLab（Breeze TTS 2 的官方 Python 整包）** | `F:\HHMXK\HHMX\TTS\BreezeTTS2_V3`（`app\` + `python\` + `portable.profile.json`；权重在 `app\weights\breeze-tts-2\`；转写模型在 `app\models\faster-whisper-medium`） |
| Breeze 的服务管理（起停 / 状态 / 说话） | `packages\openfilm\studio\server\breeze.mjs`（`ensureBreeze` :509、`breezeSpeech` :547、`breezeTranscribe` 新增） |
| 参考稿（样本里说的那句话） | `packages\openfilm\src\voice-clone-ref.mjs`（`voiceIdOfSample` / `makeRefTextFinder`） |
| 音色库（样本 + `meta.json`，含 `refText`） | `packages\openfilm\src\voices.mjs`（`readVoice` :188、`saveVoice` :245） |
| 本机 IndexTTS 2 旧默认路径（已失效） | `F:\HHMXK\HHMX\TTS\IndexTTS2.0_v4`（代码常量 `LEGACY_FOLDER` :33） |
| **音高移位实测脚本与原始数据** | `D:\HHAiStudio\.doc-backup\2026-12-02-voice-test\measure-pitch.mjs` + `rubberband-result.json` |

---

## 11. 来源清单

| # | 标题 | URL | 类型 | 支撑了哪条结论 |
|---|---|---|---|---|
| 1 | DaVinci Resolve — What's New | https://www.blackmagicdesign.com/products/davinciresolve/whatsnew | **官方一手** | §1.4 官方语音功能走文本路线；10 秒样本克隆；可调 speed/pitch/inflection；Level Matcher 与 EQ match 的官方定义；§1.1 调研日主推版本已是 Resolve 21 |
| 2 | Release of DaVinci Resolve 20.1（Blackmagic 官方论坛，产品经理发布） | https://forum.blackmagicdesign.com/viewtopic.php?p=1166055 | **官方一手** | §1.1 20.1 发布于 2025-08-07，语音侧无新增 AI 功能 |
| 3 | DaVinci Resolve Studio 20.2 发布说明 | https://www.samdb.co.za/blogs/blog/2025/09/10/davinci-resolve-studio-20-2-out-from-blackmagic-design/ | 第三方转载官方公告 | §1.1 20.2 的 Fairlight 变更（软淡入淡出、ramp-to-play） |
| 4 | 达芬奇 Resolve 20 新功能清单（中文） | https://news.cafa.edu.cn/MobileNews/independenWeixinContent?contentId=225484475 | 第三方转载官方清单 | §1.1 AI Dialogue Matcher、AI 音频助手等 20.0 的功能归属 |
| 5 | DaVinci Resolve 20 Introduces More Than 100 New Features | https://mefmobile.org/davinci-resolve-20-introduces-more-than-100-new-features-what-changed-and-whether-to-upgrade | 第三方 | §1.2 免费版与 Studio 的功能分界（AI Voice Convert 为 Studio 独占）；§1.1 Resolve 20 为 2025-04-04 发布 |
| 6 | DaVinci Resolve 20: Voice Isolation tutorial（Jason Yadlovski） | https://localhosted.com/videos/davinci-resolve-20-voice-isolation-tutorial | 第三方教程 | §1.3 Voice Isolation 在 Inspector 的 Audio 标签、片段级与轨道级切换、强度建议值（20%/40%/83%）、推高会失真 |
| 7 | DaVinci Resolve AI Voice Convert: How to Use Every Native Tool in Fairlight | https://store.hollyland.com/blogs/creator-hub/davinci-resolve-ai-voice-convert | 第三方教程 | §1.2 各 AI 语音工具的定位与免费/Studio 分界；§1.3 AI 工具只在 Fairlight 页、不在 Edit 页 |
| 8 | How to Remove Background Noise in DaVinci Resolve | https://noise-reducer.com/blog/remove-background-noise-in-davinci-resolve | 第三方 | §1.3 Voice Isolation 起点 40~50%、强度过高的 watery 听感、推荐处理顺序 |
| 9 | DaVinci Resolve Voice Changer: Fairlight & AI Guide | https://voxbooster.com/blog/voice-changer-davinci-resolve-voice | 第三方 | §1.3 Fairlight 不做实时变声、AI 效果是后期处理；§1.5 达芬奇无实时监听链 |
| 10 | DaVinci Resolve 20 使用说明（Blackmagic 官方培训手册，PDF 免费下载） | https://www.blackmagicdesign.com/products/davinciresolve/training | **官方一手**（下载页） | §1.2 Fairlight 章节对 Voice Isolation / Dialogue Processor 的完整描述 |
| 11 | DaVinci Resolve 产品页（免费版与 Studio 的功能对照） | https://www.blackmagicdesign.com/products/davinciresolve | **官方一手** | §1.2 Studio 独占项核对 |
| 12 | IndexTTS 官方仓库 | https://github.com/index-tts/index-tts | **官方一手** | §2.2 IndexTTS 2 的能力边界（文本驱动、零样本克隆、情感控制） |
| 13 | IndexTTS2 FastAPI Server（社区实现） | https://github.com/seancheung/indextts-api | 第三方 | §2.2 `/v1/audio/speech` 的情感控制四模式与 8 维情感向量 |
| 14 | vLLM-Omni 部署 IndexTTS-2 实战 | https://blog.gitcode.com/4497d4dca24725ebf20a9c5baff08fb9.html | 第三方 | §2.2 情感条件优先级（use_emo_text > emo_vector > emo_audio）、22.05kHz 单声道输出、参考音频要求 |
| 15 | IndexTTS FastAPI Server（QualiTorque 镜像） | https://community.qtorque.io/andykcheng/index-tts2-fastapi | 第三方 | §2.2 参考音频 3~15 秒建议、语音样本格式要求 |

**「未找到证据」清单（本方案明确不声称达芬奇有的东西）**：

| 事项 | 状态 |
|---|---|
| 达芬奇支持任意"A 变 B"的语音身份转换 | **未找到证据** —— 官方只有性别转换、语言无关重建、自定义声音模型三类方向；任意身份转换需第三方 VST |
| 达芬奇有可实时监听的语音变化链 | **未找到证据** —— 官方与多方资料均指其为后期处理，实时需外部设备 |
| 达芬奇原生支持 Ambisonics / Dolby Atmos 的完整制作流 | 有格式支持（IAB/ADM 导入导出、Ambisonics 至 5 阶），但**完整制作流未找到官方指引**，故 §1.6 明确不抄 |
| AI Voice Conversion 首次出现的**确切小版本** | **只找到 20.0 的功能清单**，官方 20.1/20.2 公告中**未见**该功能，说明是 20.0 引入；但未找到官方逐条标注"Voice Conversion 首次出现于 20.0"的原文 |
| 达芬奇 Voice Isolation 在免费版是否可用 | **来源冲突**：官方产品页对照表与部分教程说 Studio 独占，也有第三方教程说已进免费版。**本方案按 Studio 独占标注，并注明此点存疑** |

---

## 12. 执行记录（2026-12-02，本轮）

本节记录方案落地后的**实际结果**：改了哪些文件、实测到什么数、哪些还没做。数字全部来自本轮实跑，不是估算。

### 12.1 落地的文件

| 文件 | 性质 | 说明 |
|---|---|---|
| `packages/openfilm/src/voice-transform.mjs` | 新增 | 核心模块：五档位的参数校验、ffmpeg 链路、任务制、拒绝规则。不依赖 Electron，可 `node --test` 直接单测 |
| `packages/openfilm/src/voice-transform.test.mjs` | 新增 | 9 条纯逻辑单测（不碰 ffmpeg，不联网） |
| `packages/openfilm/studio/server/voice-transform.mjs` | 新增 | HTTP 层：`options` / `voices` / `start` / `tasks` / `cancel`，照 `separation.mjs` 的形制 |
| `packages/openfilm/studio/server/server.mjs` | 改 | 注册路由 `if (parts[0] === 'voice-transform')` |
| `packages/openfilm/src/local-engines.mjs` | 改 | `runIndextts` 补上 **seed 透传**（原来只有 audiocpp 分支传 seed） |
| `packages/openfilm/studio/ui/src/api.ts` | 改 | 五个客户端方法 + 三个类型 |
| `packages/openfilm/studio/ui/src/components/voice-transform/VoiceTransformDialog.tsx` | 新增 | 对话框：五档位切换 + 各档参数 + 800ms 轮询 + 取消 |
| `packages/openfilm/studio/ui/src/components/ProjectView.tsx` | 改 | 右键菜单项「声音转化…」（紧挨「AI 音频分离…」）、结果落轨、响度写回 |
| `packages/openfilm/studio/ui/src/i18n/{zh-CN,en,ja,ko,es}.ts` | 改 | 每种语言 41 个词条，键集一致 |

**入口**：时间轴上右键一个声音 clip → 「声音转化…」（图标 `AudioLines`）。灰置规则照抄分离：clip 没写进 film.html、或文件不在工程文件夹里，就灰掉并说明原因。

### 12.2 实测到的数（不是估算）

| 测什么 | 怎么测 | 结果 |
|---|---|---|
| 响度测量准不准 | 同一条素材，音量差 6 dB 的两份，`volumedetect` 读数 | −13.8 dB vs −19.8 dB，**差正好 6.0 dB**（相对刻度正确） |
| 变调保时长 | `rubberband=pitch=…`，3 秒输入 | 输出仍 3.000 秒（`asetrate` 对照组会缩 11%，所以不用它） |
| 统一响度的增益 | 3 秒 440 Hz 素材，目标 −16 dB RMS | 实测 RMS −24.1 dB → 增益 **+8.1 dB** |
| 降噪 | `afftdn=nr=12:nf=-25` | 噪声底 −29.7 dB → −30.3 dB，峰值 −24.2 → −26.3 dB（力度温和，符合预期） |
| 换音色的时长对齐 | 文字 → 本机音色念出 → `atempo` 校时 | 念出 3.76 秒 → 对齐到 **3.009 秒**（原片 3 秒） |

### 12.3 过程中改掉的一个真 bug

`fitLength` 的变速倍率**方向反了**：原来算的是 `want / have`（3 ÷ 3.6 = 0.83），但 ffmpeg 的 `atempo` 是「快多少倍」——小于 1 是**变慢**，结果 3.6 秒被拉成 4.32 秒，越校越偏。正确的倍率是 `have / want`（3.6 ÷ 3 = 1.2，快一点才对）。现在这个换算是纯函数 `tempoFactor(want, have)`，有单测守着（§12.2 第四行是修好之后的实测）。

倍率仍然钳制在 0.5~2（`atempo` 的合法区间）：再离谱也不硬拉，宁可不动。

### 12.4 还没有做的部分

| 项 | 状态 | 原因 / 下一步 |
|---|---|---|
| 第 7 批：批量应用与预设 | **已完成**（2026-12-02 22:30，见 §12.7） | **业务方拍板的两条口径**：① 批量**五档全支持**，其中「换音色」每条用**各自的转写台词**（某条没有转写 → 整次失败并说清是哪一条）；② 「换音色」的目标音色**只做本机克隆音色**，云端服务商音色本轮不做。预设存工程内 `.film/voice-presets.json`（`.film/` 是既有的「编辑器自己的状态」惯例，且不碰 `~\ .hhai-studio\`） |
| 「换音色」的台词自动转写 | **已完成** | 不是新造转写链路：素材旁的 `.vtt` 转写文件是既有约定（`studio/server/transcripts.mjs`）。服务端新增「读一条素材的台词」的能力，「换音色」档位拿它预填文本框（可改，见 §7.3 第三句） |
| **「换音色」的引擎换成 Breeze TTS 2** | **已完成**（2026-12-02 23:0x，见 §13） | 业务方拍板用 Breeze。这台机器上本来就有 VoiceLab（官方整包），产品里也早有它的接法 —— 本轮是把「换音色」这一档接到它上面，不是引入新引擎。许可风险由业务方承担（§9 风险 15）；正式安装包不捆绑 VoiceLab |
| 云端服务商音色下拉 | **业务方已决定不做** | 2026-12-02 22:12 拍板：这一轮「换音色」只做**本机克隆音色**（本机音色库 → 样本文件 → 引擎克隆）。云端那路（白标精简后只剩 OpenAI 的 13 个音色）要另接服务通道、要 key 和余额，是另一条流水线，不在本轮范围。§9 风险 13 的「两类来源不能混用」因此自然消解：界面上只有本机克隆音色这一类来源 |
| 快捷键 | **有意不做** | 达芬奇的 `T`/`C`/`1~5`/`Space` 与我们时间轴的工具冲突；声音转化是低频操作，只走右键 |

### 12.5 验证做到了哪一步

- **单测**：9 条，全过（`node --test src/voice-transform.test.mjs`）。
- **回归**：`local-engines` / `stem-separation` / `separation` / `clip-volume` / `i18n-placeholders` 共 32 条，全过。
- **端到端实跑**：自造 req/res 走了一遍真路由 —— 统一响度给出 +8.1 dB；变调、降噪各落一个文件到工程的 `assets/audio/`（`clip 2.wav`、`clip 3.wav`）；换音色用本机音色库里的音色真的念了一遍并对齐了时长。
- **拒绝路径**：没有音色（400 + 下一步做什么）、半音超范围（400）、素材不在工程里（400）、已有任务在跑（409）、取消不存在的任务（404）——逐条验过。
- **类型检查**：`tsc -p studio/server` 与 `tsc -p studio/ui` 在**本次改动的文件上零错误**（仓库里另有 `local-video-engines.mjs` / `moss.mjs` / `providers/local.mjs` 的既有报错，与本次改动无关）。
- **i18n**：五语各 41 个键，键集完全一致；代码里用到的每个键都在表里。

**没有验证到的**：`studio/timeline-audio-fx.test.mjs` 这条 Playwright 测试在本机**失败**（找不到 Inspector 的「Audio」标签页）。⚠️ **这一条本节原先写错了，现更正**：原因**不是**「`studio/ui/dist` 是 11:52 的旧构建产物」，而是**默认 `npm run build:ui` 产出的就是「仅中文」产物**（`studio/ui/vite.config.ts:13` 的 `HHAI_LOCALE_ONLY` 默认开 → `locale-only.ts:14` → `i18n/index.ts:101/106` 使 `'en'` 不在 `LANGUAGES` 里），而这条测试断言的是英文文案。用 `HHAI_LOCALE_ONLY=0` 重建后**该测试通过（4.7 秒）**。这与仓库早有成文约定一致（`docs/FX-T00-decisions-2026-11-24.md:16` D-6；`deliverables/software-company/commit-and-verification-report-2026-11-30.md:103-110` 记过同一件事）：**出货产物保持仅中文，Playwright E2E 用多语言产物**。因此「当前 `npm test` 默认是红的」不是产品缺陷，而是一条**尚未固化**的构建约定（见 §14 第 10 条）。另外本机的 IndexTTS 2 服务（`127.0.0.1:7860`）当前**没有启动**，所以「换音色」这一档实际走的是本机已装的 audiocpp 模型 `moss_tts_nano`；IndexTTS 2 那条路（`/api/v1/tts` + `spk_audio` + seed）代码上已接好，但**没有在本机跑通过**，因为服务没起。

**§13 这一轮（换音色改走 Breeze）的验证**：48 条相关测试全过（声音转化 28 + 音色库与参考稿 20）；`tsc -p studio/server` 与 `tsc -p studio/ui` 在**本次改动的文件上零错误**（仓库另有 `local-video-engines.mjs` / `moss.mjs` / `providers/local.mjs` 的既有报错）；i18n 五语各 78 键、键集一致、五个语言包都能被 `node` 解析；**真机实跑**：起 VoiceLab → 自动转写参考样本 → 克隆出声 → 走产品的 `POST /api/voice-transform/start` 整条跑通，产物落到工程里（2.979 秒，mean −23.3 dB，是真声音）。**没有验证到的**：真机浏览器里没点过；同种子两次生成的 sha 没比对过；audio.cpp 的 `breeze_tts` 家族没接（权重没下完，见 §13.5）。

### 12.6 本轮的临时产物（可复现脚本）

都在 `D:\HHAiStudio\.doc-backup\2026-12-02-voice-test\`：

| 文件 | 干什么的 |
|---|---|
| `smoke-voice-transform.mjs` + `voice-transform-smoke.json` | ffmpeg 四条链路的实测（响度 / 变调 / 降噪 / 变速） |
| `e2e-voice-transform.mjs` + `voice-transform-e2e.json` | 端到端跑真路由，含五条拒绝路径 |
| `e2e-batch-voice.mjs` | 批量换音色的端到端实跑（逐条不同台词 → 两个产物时长与校验和都不同） |
| `e2e-breeze-voice.mjs` | **§13**：起 VoiceLab → 自动转写参考样本 → 克隆出声（不经 HTTP，直接打引擎） |
| `e2e-breeze-voice-api.mjs` + `breeze-api-result.json` | **§13**：走产品的 `POST /api/voice-transform/start` 整条（真路由 + 真引擎 + 落盘） |
| `check-i18n-keys.mjs` | 五语键集一致性校验 |
| `add-i18n.mjs`（及 -2 / -3） | 往五个语言表插入词条（一次性） |

### 12.7 第 7 批（批量应用 + 预设）的执行记录（2026-12-02 22:30）

分两轮做的（先服务端与核心层，再界面层），中间补了服务端契约测试，又补了批量换音色的逐条台词。

**新增与改动的文件**

| 文件 | 内容 |
|---|---|
| 新 `packages/openfilm/src/voice-presets.mjs` + `.test.mjs` | 工程级预设：存 `.film/voice-presets.json`，原子写，坏条目当没有，**参数校验复用 `readAsk`**（没写第二套口径） |
| 改 `packages/openfilm/src/voice-transform.mjs` + `.test.mjs` | 批量目标（顺序处理、进度按条走、每条各量各的响度）、`deps.text`（每条各取各的转写）、`deps.fit`（测试接缝） |
| 改 `packages/openfilm/studio/server/voice-transform.mjs` | 新增 `transcript` / `presets` 三个口；`start` 支持 `targets: [{rel, text?}]` |
| 新 `packages/openfilm/studio/server/voice-transform.test.mjs` | 钉住前端要用的 HTTP 契约（5 条） |
| 改 `packages/openfilm/studio/ui/src/api.ts` | 4 个新客户端方法 + `targets` 入参 |
| 改 `.../components/voice-transform/VoiceTransformDialog.tsx`（重写） | 多目标、预设栏、台词逐条预填且逐条可改、结果预览 + 试听、「应用到时间轴」 |
| 新 `.../components/voice-transform/VoicePresets.tsx`、`preview.ts` | 预设栏；试听（复用 `lib/library-player.ts` 的 `createPreviewPlayer`，没造新播放器、没引新依赖） |
| 改 `.../components/ProjectView.tsx` | 菜单项支持多选（逐条点名灰置）、批量落轨、批量写回音量、一次撤销 |
| 改 i18n 五语 | 42 → 76 个键，键集完全一致 |

**实测到的数**

| 测什么 | 结果 |
|---|---|
| 批量统一响度（两段） | 两段各量各的，`results` 两个结果，各自的 `gainDb` 独立 |
| 批量换音色（两段，逐条不同台词） | 两个产物**时长与校验和都不同**（2.995 秒 / 3.447 秒，sha 不同）→ 引擎确实各念各的，不是同一句念两遍 |
| 台词预填 | 有 `.vtt` → 拼成一段（中日韩之间不加空格）；没有 → 空串，200 不是 404 |
| 预设 | 存 → 落盘 `.film/voice-presets.json` → 读回 → 改名 → 删 |
| i18n | 五语各 76 键，键集一致；代码用到的 72 个键一个不缺 |
| 测试 | 声音转化相关 28 条 + 界面组件 35 条，全过 |

**这一轮改掉的一个真缺口**

第 2 轮自己标出来的：批量换音色时，**逐条文本框里改的字传不到服务端**——服务端只收一个 `text`，所以界面上的逐条修改实际不生效。

补法（服务端与核心层加接缝，界面层改传参）：

- 核心层：`targets[]` 的每一项可以带自己的 `text`；取台词的顺序变成 **这条自己的字 → 它旁边的转写 → 整批给的那句**，都没有就说清是哪一条没台词；
- 服务端：`POST /start` 的 `targets` 接受 `[{ rel, text? }]`；
- 界面层：换音色时逐条把自己的台词发给服务端；「没有转写」不再一刀切地不让开始，而是**哪条没有就哪条得写**（写成一条一条的提示）；
- 两条 i18n 词条随之改写（原来写的是「改的字要先存回那段转写才生效」，现在不成立了）。

**一个已知的边界（不是 bug，是当初钳制的结果）**

变速倍率钳在 0.5~2（`atempo` 的合法区间，也是不把人声拉坏的意思）。实测：一句 17 字的台词被引擎念成约 **6.9 秒**，而原片只有 3 秒——2 倍的提速上限兜不住，产物落在 **3.447 秒**，比原片长 0.45 秒（15%）。

界面会把「原 3.0 秒 → 新 3.4 秒」摆出来，人看得见。要更准就得串联多个 `atempo`（可以突破 2 倍，但人声会明显被拉坏），这与 §9 风险 7「不承诺全音域的精度、要实测要标注」是同一条口径，所以**第一版不做**。

**这一轮没有做的**

- **分离人声的批量没有真跑**：它要本机的分离模型与引擎，缺模型时只会走到 `engine-failed`；批量路径（逐条、进度、错误点名）与其它四档共用同一段代码，已由响度/降噪/换音色的用例覆盖。
- **真机没有点过**：本轮没起 Studio 在浏览器里点一遍（预设栏、试听、批量落轨的手感都没在真机上过）。类型检查、键集、编码、以及用脚本模拟验证的「批量插轨下标算法」（7 种组合，含同轨多条与跨轨相邻）都过了。
- **试听没有在真机上出声**：地址是照媒体面板的既有算法拼的（工程的文件夹地址 + 文件的相对路径 + 一个绕缓存的时间戳），`createPreviewPlayer` 走影片那个 origin（跨源）时自己会跳过电平表，普通播放不受影响——这一条是读代码得出的结论，没有实测。

---

## 13. 「换音色」改走 Breeze TTS 2（2026-12-02 23:0x）

### 13.1 为什么是 Breeze，而不是「把 IndexTTS 2 跑起来」

业务方问「换成 Breeze TTS 呢」，并明确：**「不用担心商业授权问题直接用，我进行商业售卖」**。于是先查实了三件事，结论与最初的预想不同：

| 查什么 | 结果 |
|---|---|
| 这台机器上有 Breeze 吗 | **有，而且早就有** —— 不是 audio.cpp 的 GGUF 权重，是官方 Python 路线打包成的整包 **VoiceLab**：`F:\HHMXK\HHMX\TTS\BreezeTTS2_V3`（`app\` + `python\` + `portable.profile.json` + `NOTICE` + `BUILDINFO.txt`）。权重在 `app\weights\breeze-tts-2\`（两个 safetensors 分片 4,732.1 MB + 1,911.7 MB ≈ 6.6 GB），另带 `app\models\faster-whisper-medium`（转写用）与 `app\repo\`（源码，Apache-2.0） |
| 产品里已经有它的接法吗 | **有** —— `packages\openfilm\studio\server\breeze.mjs` 早就能起停 VoiceLab、问状态与加载进度、列音色、用 `breezeSpeech({ text, refAudio, refText, instruction, presetId, cfgScale, seed })` 出声。音频工作台（设置 → 服务 → 本机服务）里它已经是一个引擎，名字旁写着许可 |
| 为什么「换音色」没走它 | 声音转化这一档的服务端只认 `src\local-engines.mjs` 那一套（audiocpp 的各家模型 + IndexTTS 2 的服务），**没有去叫 VoiceLab**。所以本轮的工作不是「引入一个引擎」，而是**把已有的引擎接到这一档上** |

### 13.2 许可：说清楚边界，也说清楚是谁的决定

- Breeze TTS 2 的**权重**是 **BreezeBlue 研究与非商业许可**。VoiceLab 自带的 `NOTICE` 原文写得很直白：源码是 Apache-2.0，**权重受非商业许可约束**，并且**生成的音频同样不可商用**；商业用途（含衍生模型、通过 API/SaaS 提供服务）须另行取得 BreezeBlue（RESONIA, INC.）书面授权。许可全文在 `app\weights\breeze-tts-2\LICENSE` 与 `NOTICE`。
- 项目自己的审计文档早就写明了这条：`docs\AI-AUDIO-LICENSES.md` §2.5（`breeze_tts` 商用结论 **No**，理由「非商用」）、`docs\AI-AUDIO-DISTRIBUTION-PLAN.md` §2.2（不进下载清单）、`src\local-engines.mjs` 的注释（「只有可商用的家族才列在这里」）。
- **本轮的决定**：业务方 2026-12-02 23:05 拍板，承担该风险，直接用于商业售卖。记录在案：范围是「换音色」这一档调用本机自装的 VoiceLab。
- **边界没有变**（这一条是查实的，不是推测）：**正式安装包不捆绑 VoiceLab** —— `apps\desktop\scripts\release.mjs` 与 `apps\desktop\package.json` 里都没有 Breeze/VoiceLab 的任何引用，打包树里也没有这个目录。产品只是**调用人自己装的引擎**，与 IndexTTS 2 的服务同一形态：权重在谁机器上，责任在谁。
- 界面上的许可标注**保留**（产品的既有规矩：凡是点了这个引擎的名字，就要说清它的许可）：换音色那一档下面会写「说话引擎：Breeze TTS 2 · VoiceLab V3 · 非商业（BreezeBlue 研究与非商业许可）」。

### 13.3 改了什么

| 文件 | 内容 |
|---|---|
| 新 `packages\openfilm\src\voice-clone-ref.mjs` | 参考稿（样本里说的那句话）的两条路：① 音色自己的记录（`meta.json` 的 `refText`）；② 引擎自己的耳朵（VoiceLab 的 faster-whisper）。同一个音色只转写一次（进程内记住） |
| 新 `packages\openfilm\src\voice-clone-ref.test.mjs` | 5 条单测：样本归属、自己的记录优先、只转写一次、转写不出来就是空串、超长截断 |
| 改 `packages\openfilm\src\voices.mjs` | `meta.json` 增 `refText`（样本里说的那句话）；`readVoice` / `saveVoice` 带着它走 |
| 改 `packages\openfilm\src\local-voices.mjs` | 旧名字的 `saveVoice` 把 `refText` 透传下去 |
| 改 `packages\openfilm\studio\server\breeze.mjs` | 新增 `breezeTranscribe()`：`POST /api/transcribe`（VoiceLab 自带的转写口），自动转写被关掉时给一句人话 |
| 改 `packages\openfilm\studio\server\voice-transform.mjs` | 换音色**优先问 VoiceLab**（`breezeFound()` → `ensureBreeze()` → `breezeSpeech`）；没有 VoiceLab 就退回原来的本机引擎。`GET /options` 增 `cloneEngine`（谁会来念、叫什么、许可是什么）。路由多一个可选的 `over.speak`（测试换替身用，免得测试去启动 6 GB 权重） |
| 改 `packages\openfilm\studio\ui\src\api.ts` | `VoiceTransformOptions` 增 `cloneEngine` |
| 改 `.../components\voice-transform\VoiceTransformDialog.tsx` | 换音色那一档下面写明说话引擎与许可；Breeze 下「语气」那一格提示它写的是自然语言表演指令 |
| 改 i18n 五语 | 76 → 78 个键，键集完全一致 |

### 13.4 实测到的数（本机实跑，不是估算）

机器：RTX 2060 12,288 MiB · i7-12700 · Windows。

| 测什么 | 结果 |
|---|---|
| VoiceLab 冷启动（读 6.6 GB 权重） | **83 秒**（服务自己记：重型依赖 65.2 秒 + 冷启动 import 预热 5.2 秒） |
| 参考稿自动转写（5.7 秒样本，faster-whisper-medium，CPU int8） | **4.53 秒**，21 字，语言 zh |
| 克隆一段（2.16 秒音频） | 墙钟 **18.97 秒**，**RTF 8.78**（比实时慢；官方 H100 快路径是 0.32） |
| 显存占用 | **8,479 MiB / 12,288 MiB**（≈8.3 GiB，与官方「eager 约 7.7 GiB」的说法吻合） |
| **走产品接口整条**（`POST /api/voice-transform/start` → 轮询任务 → 落盘） | 模型已热时 **41 秒**出结果；产物 `assets\audio\clip 2.wav`，**2.979 秒**（原片 3.000 秒，变速对齐生效），44.1 kHz 立体声 16 bit，**mean −23.3 dB / max −7.3 dB**（是真声音，不是静音） |
| `GET /api/voice-transform/options` | `cloneEngine = { id: "breeze_tts_2", name: "Breeze TTS 2 · VoiceLab V3", license: "非商业（BreezeBlue 研究与非商业许可）" }` |

### 13.5 这一轮没有做的

- **audio.cpp 的 `breeze_tts` 家族没有加**。本机 audio.cpp 0.9.3 的 `model_specs\breeze_tts.json` 里确实有它（tasks `tts`/`clone`/`design`，zh/en，GGUF），权重在 `audio-cpp/audio.cpp-gguf`（Q8_0 = 5,079,670,336 B ≈ 4.84 GiB，未 gated）。本机 `huggingface.co` 超时，但 `hf-mirror.com` 通 —— **下到 15 MB 时实测约 290 KB/s，全量要 4.8 小时**，本轮判断不值得，故停掉并清理了半截文件。（**这一条已被推翻**：权重改为 16 路并发下载，见 §13.8；真正卡住的不是网速，是参考稿还没接进 `local-engines` 的退路，见 §14 第 2 条。）
  - 这条路值得记一笔的原因：第三方实测 [Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp)（C++/GGUF，Vulkan 后端，Windows 有预编译版）在 RTX 3060 上 Q8_0 约 **1.5× 实时** —— 比官方 Python eager 路径快一个数量级。要走这条路，是「再下一份 4.84 GiB + 注册家族 + 让参考稿这一套复用现有接缝」的活，本轮没做。
- ~~**同种子复现性没有测**~~ → **已测，见 §13.8.1**：同一个种子两次出的字节数一样、波形不一样。
- ~~**真机界面仍然没点过**~~ → **已点过，见 §13.8.4 与 §15**。

### 13.6 顺带修掉的一个别人写坏的语法错误

`studio/ui/src/i18n/ja.ts` 里有一行字符串的引号转义被并发会话改坏了（`{"text": "…"}` 少了反斜杠），**整个日文语言包无法解析**（`SyntaxError: Expected ','`），五语键集校验因此报错。已改回 HEAD 里的转义写法；五个语言包现在都能被 `node` 正常解析，键集各 78 键一致。

### 13.7 依据与来源

| 结论 | 出处 |
|---|---|
| Breeze TTS 2 的能力、许可、硬件要求 | 官方仓库 https://github.com/breezeblue-ai/breeze-tts 与模型卡 https://huggingface.co/BreezeBlue/Breeze-TTS-2（本轮机器直连 `huggingface.co` 超时，许可原文取自本机 VoiceLab 自带的 `NOTICE`/`LICENSE`，与官方仓库一致） |
| 本机的 audio.cpp 支持 `breeze_tts` 家族 | 本机 `F:\HHAiAudio\deps\audio.cpp\cuda12.4\model_specs\breeze_tts.json`（一手：本机引擎自带的规格文件）＋ https://github.com/conceptsforsher/audio.cpp/blob/main/docs/models/breeze_tts.md |
| C++/GGUF 路线更快、有 Windows 预编译 | https://github.com/HoppouAI/Breeze-TTS-2.cpp（第三方再实现） |
| 权重体积、HF 可下 | `https://hf-mirror.com/api/models/audio-cpp/audio.cpp-gguf`（Q8_0 5,079,670,336 B / Q4_0 3,794,800,192 B，未 gated） |

---

### 13.8 三路子任务带回来的实测数据（2026-12-03 00:0x）

三路子任务并行跑，**写区域严格分开**（各自 `.doc-backup\2026-12-02-voice-test\t1-weights` / `t2-ui` / `t3-measure`），**都不改产品源码**，只交报告与数据。原始数据都在对应目录的 json 里，下面的每个数字都能在 json 里找到字段。

#### 13.8.1 同种子可不可复现（`t3-measure\seed-result.json`）

| 跑法 | 字节 | 时长 | sha256（前 16 位） | 墙钟 | RTF | 峰值显存 |
|---|---|---|---|---|---|---|
| A：seed 42 · 同句 · 同 instruction · 第 1 次 | 249,644 | 5.20 s | `98bc9f74d65f9c8f` | 43.111 s | 8.29 | 8,531 MiB |
| B：同上 · 第 2 次 | 249,644 | 5.20 s | `258a353813d5c1b3` | 41.340 s | 7.95 | 8,556 MiB |
| C：同 seed · **换 instruction** | 169,004 | 3.52 s | `004e5b8eec3bf734` | 28.227 s | 8.02 | 8,581 MiB |

**结论**：A 与 B **字节数相同、时长相同，但 sha256 不同**，从**第 15,408 字节**起分叉 ⇒ **Breeze 不是逐字节可复现的**（`comparison.aVsB.sameSha256 = false`、`firstDifferentByteAB = 15408`）。C 与 A 的字节数与时长都变 ⇒ **instruction 确实驱动输出**，不是摆设。

产品口径要跟着改：界面原来那句「同一个种子念出同一句话」对 Breeze **不成立**，已改成「同一个种子出来的长度一样，波形不一定一样（引擎不保证逐字节一致）」，新增词条 `voiceTransform.voiceSeedBreeze`，五语同步（见 §15.2）。

#### 13.8.2 批量换音色的行为与耗时（`t3-measure\batch-result.json`）

3 条素材、3 段各自不同的台词 → 全部成功，产物互不相同：

| 条 | 台词（各自不同） | 产物 | 时长 | 字节 | sha256（前 16 位） | 这一条用时 |
|---|---|---|---|---|---|---|
| 1 | 第一条素材自己的台词，说的是春天的风。 | `clip-1 2.wav` | 3.014 s | 531,706 | `c9aff1c80beb402b` | 35.8 s |
| 2 | 第二条素材自己的台词，说的是夏天的雨。 | `clip-2 2.wav` | 3.982 s | 702,482 | `c9feb3889661ca1b` | 27.3 s |
| 3 | 第三条素材自己的台词，说的是秋天的叶。 | `clip-3 2.wav` | 4.974 s | 877,566 | `87cf98a89a4bf165` | 25.8 s |

- 整批墙钟 **89.231 秒**；进度快照 297 个，措辞是「第 N/3 条：正在用新音色念这段话…」⇒ **顺序处理**，不是并行。
- **换字对照**：同一素材只换一个字，产物字节就不同 ⇒ 台词确实在驱动声音。
- 转写批量（3 条各转写一次）另花 **57.617 秒**。
- 换成人的等待时间：**一段 3~5 秒的台词，等约 26~36 秒**。

#### 13.8.3 分离人声的批量 —— 此前「缺模型」的判断是错的（`t3-measure\isolate-result.json`）

本机**有**分离模型：
- `~\ .hhai-studio\models\audio-sep\scnet\scnet.int8.onnx` — 12,900,277 B
- `~\ .hhai-studio\models\audio-sep\scnet-large\scnet-large.int8.onnx` — 45,082,486 B

3 段（5 / 4 / 3 秒）→ 3 个产物（`mix-1 2.wav` 等，sha 各不同，文件都在），整批 **7.69 秒**；进度措辞「第 1/3 条…第 3/3 条…」⇒ **顺序处理、进度按条走**；GPU 前后都是 **477 MiB**（走 CPU，没碰显卡）。

⚠️ **一处与预期的偏差（要说准）**：产品里「分离人声」这一档**只产出一轨（vocals）**，不是四轨；四轨是它底下的引擎（`separation` 服务）做的事。直调四轨的结果：`四轨分离完成（CPU，用时 2.2 秒，实时因子 0.4）`，vocals / drums / bass / other 各 882,044 B、时长都 5 s、sha256 四不相同，provider 是 `CPU`。

本组数据另有一道独立的交叉验证：同参数连跑三次，字节数与时长全同、三个 sha256 全不同（与 §13.8.1 的结论一致）。

#### 13.8.4 性能复测（`t3-measure\perf-result.json`）

| 测什么 | 结果 |
|---|---|
| 冷启动（文件缓存已热） | **14.1 秒**（首次冷读 6.6 GB 权重那次是 83 秒，两者不是一回事） |
| 预热 | 11.191 秒 |
| 3 次热态生成 | 34.141 / 34.003 / 34.274 秒 |
| **RTF** | 7.90 / 7.87 / 7.93 ⇒ **中位数 7.90** |
| 峰值显存 | 8,623 / 8,590 / 8,595 MiB（采样 340 次） |
| 走产品接口整条（`POST /api/voice-transform/start` → 轮询 → 落盘） | **39.08 秒**出结果；产物 `assets/audio/clip 2.wav`，2.987 秒；**mean −30.2 dB / max −12.3 dB** |

**RTF 7.9 = 比实时慢约 8 倍**：一句 5 秒的台词要等约 39 秒。界面与文档都按这个数说。

#### 13.8.5 权重下载（`t1-weights`）

`hf-mirror.com` 16 路并发、断点续传，实测速率 1.96 ~ 2.95 MiB/s（单流只有约 290 KB/s，见 §13.5）。脚本与日志在 `.doc-backup\2026-12-02-voice-test\t1-weights\`。

---

## 14. 未收口任务清单（2026-12-02 23:3x）

这份清单是「声音转化」这条线上**还没有收口**的全部事项。每条都写清了：谁在做、做到什么程度算完、验收怎么算。
**已完成的七批不在表里**（执行记录见 §12、§13）。

| # | 任务 | 状态 | 负责人 | 验收标准 |
|---|---|---|---|---|
| 1 | **下载 audio.cpp 用的 Breeze TTS 2 GGUF**（Q8_0 4.84 GiB）+ IndexTTS 2 GGUF（3.38 GiB），走 `hf-mirror.com`、可断点续传 | **✅ 已完成**（三份权重全部下完，sha256 与上游 LFS oid 一致） | 子任务 A | 见 §17 |
| 2 | **把 `breeze_tts` 注册成 audio.cpp 的模型家族**（`src/local-weights.mjs` 的 `FAMILY_OF` + `src/local-engines.mjs` 的 `MODELS`，`referenceText: 'required'`） | **未派工（等第 1 项下完）** | 下一轮派工 | ⚠️ **有一个坑要先解决**：audio.cpp 那条退路（VoiceLab 不在时）目前**传不了参考稿** —— `speak()` 只传 `--voice-ref`，而 breeze_tts 的克隆必须要参考稿。所以注册之前得先把参考稿接进 `local-engines` 的 `speak()`/`cloneVoice()`，否则退路会变成「一律报缺参考稿」。单测要覆盖：退路选中 breeze_tts 时参考稿从哪来、没有参考稿时给什么话 |
| 3 | **真机浏览器里点一遍「声音转化」** | **✅ 已完成**（`t2-ui\report.md`，30 张截图） | 子任务 B | 报告逐项 ✓/✗；截图存档。**顺带查清了 `timeline-audio-fx.test.mjs` 的失败根因**：不是 dist 陈旧，是默认构建只有中文（见 §12.5 的更正） |
| 4 | **同一种子可不可复现** | **✅ 已完成**：字节数同、时长同、**sha256 不同**（第 15,408 字节起分叉）⇒ 不可复现 | 子任务 C | 见 §13.8.1 |
| 5 | **批量换音色的行为与耗时** | **✅ 已完成**：3 条 89.231 秒，逐条 35.8/27.3/25.8 秒，顺序处理 | 子任务 C | 见 §13.8.2 |
| 6 | **分离人声的批量真跑** | **✅ 已完成**：本机**有** scnet / scnet-large；3 段 7.69 秒，顺序处理，走 CPU | 子任务 C | 见 §13.8.3 |
| 7 | **Breeze 换音色的性能复测** | **✅ 已完成**：RTF 中位数 **7.90**，峰值 8,623 MiB，mean −30.2 dB | 子任务 C | 见 §13.8.4 |
| 8 | **把三个子任务的结论写回本文档** | **✅ 已完成**（§13.8） | 主会话 | 文档里每个数字都能在对应 json 里找到字段 |
| 9 | **`docs/AI-AUDIO-LICENSES.md` 的分发清单要不要把 `breeze_tts` 放进去** | **✅ 已决（业务方 2026-12-03）**：**暂不进**，继续用使用者自装的 VoiceLab | 业务方 | audio.cpp 家族里 `breeze_tts` 仍然是非商用、**不进下载器清单**；产品只调用使用者自装的引擎，与 IndexTTS 2 服务同形态。若将来要自带下载，**必须先拿到授权** —— 决定记录见 `docs/AI-AUDIO-LICENSES.md` §2.6 |
| 10 | **把「Playwright E2E 必须用多语言构建」固化成脚本或 CI 约定** | **✅ 已完成**（业务方 2026-12-03 拍板走 A 案） | 主会话 | 见 §16 |
| 11 | **修掉真机验证发现的三个缺陷** | **✅ 已完成**（P2-1 / P3-1 / P3-2，见 §15） | 主会话 | 见 §15.3 的复验清单（8 项全过） |
| 12 | **audio.cpp 那条退路的参考稿**（`local-engines` 的 `speak()` 只传 `--voice-ref`） | **未派工**（与第 2 项同一件事，先做它） | 下一轮派工 | 与第 2 项合并做：参考稿不接进去，`breeze_tts` 家族注册了也是「一律报缺参考稿」 |

**不在这个清单里的（有意不做）**：云端服务商音色下拉（业务方 2026-12-02 22:12 决定不做）、时间轴快捷键（与既有工具冲突）、串联多个 `atempo` 突破 2 倍变速上限（人声会明显被拉坏）、视频片段的音轨处理（概念要等分离落轨后再说）。

---

## 15. 收口轮：真机验证发现的三个缺陷与修法（2026-12-03 00:1x）

真机验证（子任务 B）交回来的报告里有三个真问题。这一轮把它们都修掉并复验过。

### 15.1 P2-1：统一响度跑第二遍会把增益再叠一遍（**真缺陷，已修**）

- **现象**：同一段跑第二遍，音量从 1.799 变成 3.236，实际响度从 −16 dB 跑到 −10.9 dB。
- **根因**：服务端量的是**源文件**的 RMS，前端却写成 `volumeAfterDb(volumeOf(block), gain.gainDb)` —— 把增益**乘在片段当前的音量上**。于是第二遍又加了一遍。
- **正确口径**：音量要**设成绝对值** `v_new = 10^((targetDb − fileRmsDb) / 20)`，与片段当前挂着的音量无关。
- **修法**（不造第二套口径，复用既有的 `lib/loudness.ts` 的 `normalizeVolume`）：
  - 新 `studio/ui/src/lib/voice-loudness-plan.ts`：`planGain(clip)` → `{state: 'set'|'already'|'no-volume'|'silent'|'capped', volume, shortfallDb}`；`planGains(clips)` → `{plans, writes, already, capped, shortfallDb, noVolume}`。
  - 新 `studio/ui/src/lib/voice-loudness-plan.test.ts`：6 条单测，含回归用例「量两次写两次不叠增益」。
  - 改 `studio/ui/src/components/ProjectView.tsx`：改用 `planGain`；toast 报的是**实际改了多少 dB**（`volumeToDb` 的差值），不是量出来的增益；新增「已经在目标上」「顶到最大音量还差多少」两种提示；这两种情况**不再当失败弹红字**，而是提示一句就收工。

### 15.2 界面文案的三个连带修改

| 改什么 | 为什么 | 新词条 |
|---|---|---|
| 种子提示 | Breeze **不是逐字节可复现**的（§13.8.1）：同一个种子出来的是「长度一样、波形不一定一样」，原来那句「同一个种子念出同一句话」是假的 | `voiceTransform.voiceSeedBreeze`（五语） |
| 许可串走 i18n | 许可证原文是服务端硬编码的中文（`studio/server/breeze.mjs` 的 `LICENSE`），多语言构建下界面会混进中文 | 服务端加 `licenseCode: 'non-commercial'`；界面按 `licenseCode` 取 `voiceTransform.licenseNonCommercial`（五语） |
| 「种子是否还值得保留」 | 产品决定：**保留**这个输入框（别的引擎用它），但在 Breeze 下如实说明它不保证什么 | — |

### 15.3 P3-2：同一个对话框里两个「关闭」同名（**已修**）

页头右上角的「×」用的是 `project.close`（`components/Card.tsx`），页脚按钮用的是 `voiceTransform.close`，两个可访问名都读「关闭」，屏幕阅读器分不清、自动化用 `getByRole('button', {name:'关闭'})` 会命中两个。修法：`Card` 加一个可选的 `closeLabel`，声音转化对话框传 `voiceTransform.closeDialog`（「关闭声音转化对话框」），**别处的卡片行为不变**。

### 15.4 这一轮的验证（都是实跑）

| 查什么 | 结果 |
|---|---|
| 相关测试 | **77 条全过**（0 失败） |
| 类型检查 | `tsc -p studio/ui` **零错误**；`tsc -p studio/server` 只剩仓库既有的 20 条（`local-video-engines.mjs` 10 / `moss.mjs` 5 / `providers/local.mjs` 5），与本轮无关 |
| i18n | 五语各 **83 键**、键集完全一致、五个语言包都能被 `node` 解析 |
| 真机（Chromium）复验 | **8 项全过**：说话引擎行显示「Breeze TTS 2 · VoiceLab V3 · 非商业授权（BreezeBlue 研究与非商业许可）」；种子提示是新文案；X 与页脚的「关闭」可访问名不同；**统一响度第一遍写入 `volume="1.799"`，第二遍仍是 `1.799`**（旧写法会是 3.236），并提示「这些片段本来就在目标响度上，不用改。」 |
| console error | **0 个** |

复验脚本与结果在 `.doc-backup\2026-12-02-voice-test\t4-verify\`（`verify.mjs` / `verify-result.json` / `shots\`）。

### 15.5 顺带更正的一处记录

§12.5 原先把 `studio/timeline-audio-fx.test.mjs` 的失败归为「`studio/ui/dist` 是旧构建产物」——**这是错的**，根因是**默认构建只有中文**（`vite.config.ts:13` 的 `HHAI_LOCALE_ONLY` 默认开）。用 `HHAI_LOCALE_ONLY=0` 重建后该测试**通过（4.7 秒）**。详见 §12.5 的更正与 §14 第 10 条。

---

## 16. 把「Playwright E2E 必须用多语言构建」固化成一条命令（2026-12-03 00:2x）

业务方 2026-12-03 拍板走 **A 案**（跑 E2E 前重建、跑完换回）。落地时**比 A 案更稳一档**：不是去改共享的 `studio/ui/dist`，而是**把多语言产物构建到临时目录**，跑完删掉。

### 16.1 为什么默认构建下这些测试必红

E2E 断言的是英文文案（`studio/timeline-audio-fx.test.mjs:67` 的 `'Property categories'` 与 `'Audio'`），而出货产物只带简体中文：`studio/ui/vite.config.ts:13` 的 `HHAI_LOCALE_ONLY` 默认开 → `studio/ui/src/i18n/locale-only.ts:14` → 其余四个词包（en/es/ja/ko）**不进模块图**。这不是产品缺陷，是构建约定，仓库早有成文记录：`docs/FX-T00-decisions-2026-11-24.md:16` 的 D-6「T-09 使用 `HHAI_LOCALE_ONLY=0 build:ui` 的多语言产物重跑」。

### 16.2 改了什么

| 文件 | 改动 |
|---|---|
| 新 `packages/openfilm/scripts/e2e.mjs` | 一条命令跑完全部 Playwright E2E：把多语言产物构建到**临时目录**（`%TEMP%\openfilm-e2e-<pid>`）→ 用 `OPENFILM_TEST_EDITOR_DIR` 指向它跑 `studio/*.test.mjs` → 跑完删掉临时目录 |
| 改 `packages/openfilm/studio/server/server.mjs:150` | `startStudio` 的 `editorDir` 默认值改成 `process.env.OPENFILM_TEST_EDITOR_DIR \|\| EDITOR_DIR` —— 于是**所有** E2E 都能指向别的产物目录（此前只有 9 个测试文件自己读这个环境变量，其余 22 个仍吃共享的 dist） |
| 改 `packages/openfilm/package.json` | 新增 `"test:e2e": "node scripts/e2e.mjs"`；**`npm test` 不再包含 `studio/*.test.mjs`**（Playwright E2E 单独跑） |
| 改 `.github/workflows/ci.yml` | 在 `pnpm test` 之后加一步 `pnpm --filter openfilm run test:e2e` |
| 改 `.github/workflows/release.yml` | 发版门禁同样加一步（D-6 要求「全量 Playwright 在最终门禁重跑」） |

### 16.3 比 A 案好在哪

- **出货的 `studio/ui/dist` 一个字节都不动**：A 案要「跑完换回」，万一中途 Ctrl+C 就把多语言产物留在了出货目录里；这版是临时目录，删掉就完了。
- **谁在同时重建 dist 都不影响它**：团队并行开发时，别的同事正在 `npm run build:ui` 也不会把这一轮 E2E 的产物顶掉。
- **`npm test` 变绿了**：之前 CI 的 `pnpm test` 默认就是红的（E2E 吃中文产物必红），现在单测/接口测试走 `npm test`，E2E 走 `npm run test:e2e`，CI 与发版门禁各加一步，**门禁覆盖没减少，红的原因也没了**。

### 16.4 怎么用

```powershell
cd D:\HHAiStudio\packages\openfilm
npm run test:e2e        # 全量 Playwright E2E（多语言产物，出货 dist 不动）
npm test                # 单测与接口测试（中文产物即可）
```

口径纪律没变：**出货产物保持仅中文**，`HHAI_LOCALE_ONLY` 默认仍然是开的（`docs/brand-scope/BRANDING-SCOPE.md` §2.7 的 R-LOCALE-01）。

---

## 17. 权重下完了，而且补上了一个没人想到的前置（2026-12-03 00:5x）

### 17.1 三份权重，全部下载并三方校验

| 文件 | 字节 | sha256 | 与上游 LFS oid |
|---|---|---|---|
| `F:\HHMXK\Breeze-TTS-2-GGUF\breeze-tts-2-q8_0.gguf` | 5,079,670,336 | `b17b89b1c21107c44e8d556ab0a856d7acd06bdd0c914e68e0e57f6e33f555a3` | ✅ 一致 |
| `F:\HHMXK\Breeze-TTS-2-GGUF\breeze-tts-2-q4_0.gguf` | 3,794,800,192 | `56b3cc598b1f9220b6fb23dc9eaa098a9a1d0cc6604298a76faac79eef4824b8` | ✅ 一致 |
| `F:\HHMXK\IndexTTS2-GGUF\index-tts2-q8_0.gguf` | 3,633,895,968 | `a56e09f49fd39a894dfe1b065ab94884e9ed3515a92f75aff06fb6e6714b6b2c` | ✅ 一致 |

- **三处独立验法一致**：脚本自算的 sha256、PowerShell `Get-FileHash`、上游 HF 的 LFS `lfs.oid`（权威值）。
- 三份文件的魔数都是 `GGUF` v3；`Breeze-TTS-2-GGUF/LICENSE`（18,718 B）与 `NOTICE`（146 B）在同目录。
- **`IndexTTS2-GGUF` 上游没有 LICENSE/NOTICE**（tree API 与实际 404 都确认过）—— 若合规需要，得从 `IndexTeam/IndexTTS-2` 另行取。
- 断点续传是**实测过的**，不是设计稿：中途杀掉进程（486,539,264 B 处），重启后日志出现 `[resume] … Range: bytes=486539264-`，从断点继续，最后走完全程。
- 速度：单流 249 KB/s，**16 路并发 2.7~3.1 MiB/s**（32 路反而掉到 745 KB/s）。原先「要下 4.8 小时」的判断是按单流算的，实际不需要。

### 17.2 补上的前置：规格文件要的那四个 JSON，**不在 GGUF 包里**

`F:\HHAiAudio\deps\audio.cpp\cuda12.4\model_specs\breeze_tts.json` 的 `sources.files` 要这四个文件（`roots.model = "."`，即与 gguf 同级）：

```
config_json               → model:config.json
tokenizer_config_json     → model:tokenizer_config.json
tokenizer_json            → model:tokenizer.json
audio_tokenizer_config_json → model:audio_tokenizer/config.json
```

而 **HF 的 `Breeze-TTS-2-GGUF/` 目录里只有 LICENSE、NOTICE 和 4 个 gguf**（`hf-mirror.com` 的 tree API 与实际下载都确认过，没有这四个 JSON）。照 `packages[].download` 的 `huggingface_snapshot` 去拉，拉不到 —— **注册了家族也会加载失败**。

**它们的出处是官方原始仓库 `BreezeBlue/Breeze-TTS-2`**（那个 safetensors 版），已取到并逐个校验后放在包根目录：

| 文件 | 字节 | 校验 |
|---|---|---|
| `config.json` | 10,161 | git blob sha1 `4b44ed4d…` ✅ |
| `tokenizer_config.json` | 1,157,960 | git blob sha1 `466af463…` ✅ |
| `tokenizer.json` | 33,386,945 | sha256 `d3ec9ac3…`（LFS 文件，按 LFS oid 验）✅ |
| `audio_tokenizer\config.json` | 2,336 | git blob sha1 `06cc8dc4…` ✅ |

脚本在 `.doc-backup\2026-12-02-voice-test\t1-weights\fetch-breeze-configs.mjs`（可重复执行，已存在且校验一致的会跳过）。

### 17.3 那条退路现在还差什么

`breeze_tts` 家族注册进 `local-weights.mjs` / `local-engines.mjs` 之前，还差**一件**：

- ⚠️ **参考稿没接进 `local-engines` 的 `speak()`** —— 它只传 `--voice-ref`，而 breeze_tts 的克隆必须要参考稿。不先接，退路会变成「一律报缺参考稿」（§14 第 12 条）。
- 权重、许可文件、config/tokenizer **都已就位**；GGUF **还没有在引擎里真跑过**（按约束没起引擎）—— 第一次加载可能仍会暴露新问题，属正常。
- 若要让产品自带下载，还有一道独立的授权关卡（§14 第 9 条：暂不进清单）。
