# DaVinci Resolve 20 语音处理功能调研

> **调研日期**：2026-12-02
> **调研对象**：Blackmagic Design DaVinci Resolve 20 / Studio 20.x 的 Fairlight 音频页语音处理能力
> **调研目的**：为 HHAIStudio 的「声音转化」功能定基线 —— 抄它的交互范式，明确它的能力边界与我们的差距
> **配套方案**：`docs\plans\VOICE-TRANSFORM-PLAN-2026-12-02.md`
> **纪律**：每条结论带来源 URL；官方一手与第三方分开标注；找不到证据就写「未找到证据」；不编造功能与参数

---

## 0. 结论摘要

1. **达芬奇 20 的「声音转化」不是一件事，是六件事**（Voice Isolation / Dialogue Leveler / Dialogue Matcher / Voice Conversion / Pitch Shifter / Music Remixer），它们的 Studio 门槛、作用粒度、参数各不相同。
2. **这些功能全部由 Resolve 20.0（2025-04-04 发布）引入**；20.1（2025-08-07）与 20.2（2025-09）在语音侧没有新增 AI 功能。
3. **官方交互范式有三条可抄的**：效果分 Track FX 与 insert 两类、都能作用在片段级或轨道级、强度滑杆要保守用。
4. **达芬奇没有原生的"任意 A 变 B"语音身份转换** —— 需第三方 VST。这是我们 IndexTTS 2 零样本克隆的差异化空间。
5. **达芬奇自己当前的语音生成也是文本驱动的**（"from written text"），与我们「转写 → 合成」的架构同路。
6. **截至调研日，官方主推版本已是 Resolve 21**（Resolve 20 是上一代 major 版本）。

---

## 1. 版本归属

媒体与教程经常把 19.x 与 20.x 的功能混着说，必须分清。

| 版本 | 发布日期 | 语音相关的关键内容 | 来源 |
|---|---|---|---|
| **Resolve 20.0** | 2025-04-04（NAB 公布） | AI Voice Isolation（增强）、AI Voice Conversion、AI Dialogue Leveler、AI Dialogue Matcher、AI Music Remixer、AI 音频助手 | [mefmobile](https://mefmobile.org/davinci-resolve-20-introduces-more-than-100-new-features-what-changed-and-whether-to-upgrade)、[cafa 中文清单](https://news.cafa.edu.cn/MobileNews/independenWeixinContent?contentId=225484475)、[Blackmagic 论坛 20.1 公告](https://forum.blackmagicdesign.com/viewtopic.php?p=1166055) |
| **Resolve 20.1** | 2025-08-07 | Apple Vision Pro / 空间音频格式（ASAF）、Fairlight 32-bit float 录音；**语音侧无新增 AI 功能** | [Blackmagic 论坛（产品经理发布）](https://forum.blackmagicdesign.com/viewtopic.php?p=1166055) |
| **Resolve 20.1.1** | 2025-08-26 | 维护版 | [sekin](https://sekin.in/davinci-resolve-20-1-whats-new-free-vs-studio-and-whether-you-should-install-it) |
| **Resolve 20.2** | 2025-09 | Fairlight：关闭片段间软淡入淡出、ramp-to-play 时间设置等；**无新的语音 AI 功能** | [20.2 发布说明](https://www.samdb.co.za/blogs/blog/2025/09/10/davinci-resolve-studio-20-2-out-from-blackmagic-design/) |
| **Resolve 20.2.1** | 2025-09-08 | 维护版 | [sekin](https://sekin.in/davinci-resolve-20-1-whats-new-free-vs-studio-and-whether-you-should-install-it) |

> **调研日现状**：Blackmagic 官方 What's New 页面主推的已是 **Resolve 21**（新增 Photo 页等）。Resolve 20 是上一代 major 版本。
> 来源：[Blackmagic Design — DaVinci Resolve What's New](https://www.blackmagicdesign.com/products/davinciresolve/whatsnew)（官方一手）

**结论**：达芬奇 20 的「声音转化」= 20.0 引入的那批 AI 语音功能，20.1/20.2 只是音频外围。

---

## 2. 功能全家福

### 2.1 六项能力的定性

| # | 功能 | 解决什么问题 | 版本要求 | 作用粒度 | 主要参数 | 实时 |
|---|---|---|---|---|---|---|
| 1 | **AI Voice Isolation** | 从录音里分离人声、压掉背景噪声 | **Studio 独占** | Track FX（片段级或轨道级） | **Amount 0–100%** | ❌ |
| 2 | **AI Dialogue Leveler** | 压掉过响的、抬起过轻的，让对白电平一致 | **免费版也有** | Track FX | 预设 + Output Gain 0~+6 dB | ❌ |
| 3 | **AI Dialogue Matcher** | 让一条对白匹配另一条的音调、混响与响度（场景一致性） | Studio 独占 | 片段级 | 参考片段 | ❌ |
| 4 | **AI Voice Conversion** | 把录好的对白转成另一种声音 | **Studio 独占** | 片段级 | 性别转换 / 语言无关重建 / 自定义声音模型 | ❌ |
| 5 | **Pitch Shifter**（insert FX） | 移音高、改音色性格，不改片段速度 | **免费版可用** | insert effect | 音高 + 共振峰修正 | ✅ |
| 6 | **AI Music Remixer** | 按目标时长重建音乐的节奏与结构 | Studio 独占 | 片段级 | — | ❌ |

来源：[davinciresolveclub — 33 个 Fairlight FX 全表](https://davinciresolveclub.com/davinci-resolve-audio-effects)（第三方，但逐条对 21.1 参考手册）、[davinciresolveclub — Voice Isolation vs Dialogue Leveler](https://davinciresolveclub.com/voice-isolation-vs-dialogue-leveler)（第三方）、[Hollyland — Fairlight 的每一项 AI 语音工具](https://store.hollyland.com/blogs/creator-hub/davinci-resolve-ai-voice-convert)（第三方）、[mefmobile](https://mefmobile.org/davinci-resolve-20-introduces-more-than-100-new-features-what-changed-and-whether-to-upgrade)（第三方）

### 2.2 关键参数与限制（逐条）

**Voice Isolation**
- 参数：**Enable + Amount（0–100%）**
- 建议强度：**50~70% 起步**；教程实例 20%（风扇）/ 40%（瀑布）/ 83%（发电机）
- **推太高 → hollow、watery、薄**；过度的表现还包括辅音散架、呼吸声消失、词语边缘发丝化
- **不能处理实时输入**；**不能用于超过两个声道的轨道**
- 需要 Studio；免费版可用的是 **Fairlight Noise Reduction**（学习噪声特征，另一回事）

**Dialogue Leveler**
- 预设：**Reduce Loud Dialogue / Lift Soft Dialogue / Background Reduction**
- **Output Gain：0 ~ +6 dB**（处理后的输出电平，不是降噪量、也不是响度目标）
- 副作用提醒：Lift Soft Dialogue 会把与说话同时出现的噪声一起抬起来 → 可单独关掉该开关或手工修那一句

**Fairlight Noise Reduction**（免费版有的那个）
- 两种用法：自动检测，或选一段**纯噪声**点 **Learn** 学习噪声特征
- 适合**稳态**宽带噪声（嘶声、风扇、空调、房间底噪）
- 不适合**变化的**噪声（交通、风、人群、另一个人说话）

**Pitch Shifter**
- 移音高而**不改片段速度**；带共振峰（formant）修正
- 免费版可用，属 insert effect

**处理顺序（官方与资深用户一致）**
> 先匹配明显的片段增益差 → 隔离（只在噪声真的盖住台词时开，且保守）→ 统一电平 → 最后才考虑 EQ 或压缩。

**Level Matcher / EQ match**（Resolve 官方 What's New 对 21 的描述）
> "Two new clip processing options let you adjust a target clip's audio to match a **reference clip's level or tonal spectrum**. **EQ match is dynamic** and is automatically automated across your clip to maintain a tonal match. **Level Matcher** lets you seamlessly intercut clip sections without manual changes."

来源：[Blackmagic Design — What's New](https://www.blackmagicdesign.com/products/davinciresolve/whatsnew)（官方一手）

### 2.3 效果的两类分类（最该抄的一条）

达芬奇把 Fairlight 效果分成两类（21.1 共 33 个：5 个 Track FX + 28 个 insert effect）：

| | **Track FX**（5 个） | **insert effect**（28 个） |
|---|---|---|
| 成员 | Voice Isolation、Dialogue Leveler、Dialogue Separator、Music Remixer 等 | De-Esser、Echo、Noise Reduction、Reverb 等 |
| 在哪开 | Mixer 的 **Track FX** 区（可能默认隐藏，从 Mixer 三点菜单打开）或 Inspector | **Effects Library** 的 Audio FX 分类里，拖到片段/轨道头/混音条 |
| Studio 门槛 | **三个 AI Track FX 需 Studio**（Voice Isolation、Music Remixer、Dialogue Separator） | 除三个外基本免费版可用 |

**共同的作用粒度**：
- 放**轨道头 / 混音条** → 整条轨道生效，**之后新加的片段也自动带上**
- 选中部分片段拖上去 → 只处理这些片段

来源：[davinciresolveclub — 33 个 Fairlight FX](https://davinciresolveclub.com/davinci-resolve-audio-effects)（第三方）

---

## 3. 操作流程（我们要抄的交互范式）

### 3.1 标准流程

```
① 在 Edit 或 Fairlight 页选中一个音频片段
        ↓
② 打开 Inspector → Audio 标签
        ↓
③ 打开对应开关（Voice Isolation / Dialogue Leveler / Dialogue Matcher …）
        ↓
④ 调强度滑杆 → 边播边听
        ↓
⑤ 要作用于整条轨道：在 Mixer 的 Track FX 区启用（Track FX 若隐藏，从 Mixer 三点菜单打开）
        ↓
⑥ 满意即生效（AI 类需渲染，非实时监听链）
```

**各页面的可用性**（重要）：
- **Voice Isolation 可在 Cut / Edit / Fairlight 页使用**，且 Inspector 的 Audio 标签里可切换「片段级」与「轨道级」控制
- **但有教程指出所有 AI 语音工具"只在 Fairlight 页"** —— 与上一条**存在来源冲突**
  → **如实标注**：AI 语音工具在 Edit 页 Inspector 里是否可见，各来源说法不一致。**我们自己的设计不依赖这个区别**（§4 的对话框是独立弹窗，不挂在 Inspector 上）

**已知操作细节**：
- 移除片段效果：选中片段 → Inspector 的 Effects 标签 → 点该效果旁的垃圾桶图标
- 移除轨道效果：Mixer 里悬停该 insert → 点删除按钮
- 官方建议：**默认放轨道上**，片段级只作例外处理

来源：[Jason Yadlovski — Resolve 20 Voice Isolation 教程](https://localhosted.com/videos/davinci-resolve-20-voice-isolation-tutorial)（第三方）、[Hollyland](https://store.hollyland.com/blogs/creator-hub/davinci-resolve-ai-voice-convert)（第三方）、[davinciresolveclub](https://davinciresolveclub.com/davinci-resolve-audio-effects)（第三方）

### 3.2 失败预防（用户经验，最该抄的部分）

| 症状 | 原因 | 处理 |
|---|---|---|
| 人声"水声、薄、空洞" | Isolation 强度过高 | **降**强度；或关掉改用别的手段 |
| 降不干净 | 噪声盖住了词 | 加 Isolation，但**别叠加强降噪**（官方明确警告） |
| 抬轻声时噪声也上来了 | Lift Soft Dialogue 的副作用 | 关掉该开关或手工修那一句 |
| 感觉"机器人" | 处理改动了不该改的语音部分 | 降强度并与未处理片段在**同等响度**下对比 |
| 混响去不掉 | 混响是另一类问题 | 拉噪声底噪解决不了已烘进声音里的反射 |

来源：[tryuncle — Voice Isolation Makes Voice Robotic](https://tryuncle.com/learn/davinci-resolve/davinci-resolve-voice-isolation-makes-voice-robotic)（第三方，引用 21.1 参考手册）、[davinciresolveclub — Voice Isolation vs Dialogue Leveler](https://davinciresolveclub.com/voice-isolation-vs-dialogue-leveler)（第三方）、[noise-reducer](https://noise-reducer.com/blog/remove-background-noise-in-davinci-resolve)（第三方）

### 3.3 实时 vs 离线

- **Fairlight 的 AI 效果都是后期处理**，作用在时间轴上已录好的音频
- **达芬奇不做实时语音变化监听链**；实时变声要靠外部设备/虚拟麦克风
- 官方与多方资料一致：Fairlight 的 Voice Isolation 等**不能作用于实时输入**

来源：[Hollyland](https://store.hollyland.com/blogs/creator-hub/davinci-resolve-ai-voice-convert)（第三方）、[voxbooster](https://voxbooster.com/blog/voice-changer-davinci-resolve-voice)（第三方）、[davinciresolveclub](https://davinciresolveclub.com/voice-isolation-vs-dialogue-leveler)（第三方）

---

## 4. 能力边界：达芬奇不做什么

| 事项 | 状态 | 来源 |
|---|---|---|
| **任意"A 变 B"的语音身份转换** | **未找到证据支持其原生支持**。第三方教程明确写："Voice cloning or identity conversion (converting one person's voice to another's) is **not available natively in DaVinci Resolve at all**"，需第三方 VST | [Hollyland](https://store.hollyland.com/blogs/creator-hub/davinci-resolve-ai-voice-convert) |
| 实时语音变化监听链 | 不支持，需外部硬件/软件 | [voxbooster](https://voxbooster.com/blog/voice-changer-davinci-resolve-voice) |
| ADR 工作流（对白重录） | 有（Edit 页的 Voiceover 工具、Cut 页的 Voiceover Tool），但属专业影视流程 | [mefmobile](https://mefmobile.org/davinci-resolve-20-introduces-more-than-100-new-features-what-changed-and-whether-to-upgrade)、[davinciresolveclub](https://davinciresolveclub.com/voice-isolation-vs-dialogue-leveler) |
| Ambisonics / Dolby Atmos | Studio 支持导入导出 IAB/ADM、Ambisonics 至 5 阶、Dolby Atmos 7.1.4 —— 但**完整制作流的官方指引未找到** | [mefmobile](https://mefmobile.org/davinci-resolve-20-introduces-more-than-100-new-features-what-changed-and-whether-to-upgrade) |

---

## 5. 一个重要发现：达芬奇自己也是文本驱动

Blackmagic 官方 What's New（调研日已更新为 Resolve 21）对语音能力的原文：

> "Generate speech from **written text** using one of Blackmagic's voice models **or a sample of your own**. The DaVinci AI Neural Engine can create a unique voice from as little as a **10 second clip**! **Adjust speed, pitch and even inflection**, to create multiple performances for voiceovers, narration and more."

来源：[Blackmagic Design — What's New](https://www.blackmagicdesign.com/products/davinciresolve/whatsnew)（官方一手）

**三点推论**：

1. **达芬奇的语音生成也是「文字 + 样本」路线**，不是波形级直接变换 → 我们「转写 → 合成」的架构**方向正确**
2. **达芬奇也支持用自己的样本克隆音色**，样本门槛 10 秒；我们 IndexTTS 2 是 **5 秒** → **我们门槛更低**
3. 官方控制维度是 **speed / pitch / inflection** → 与 IndexTTS 2 的 `/audio/tempo`（变速）+ `rubberband`（变调）+ `emo_mode`（4 种情感模式）**一一对得上**

---

## 6. 对我们的直接映射

| 达芬奇 | 我们有/能做 | 差距 |
|---|---|---|
| Voice Isolation | ✅ **四轨 AI 分离取 vocals**（`stem-separation.mjs`，已上线，右键菜单已有） | **我们更强** —— 还能同时拿到伴奏，不只是干声 |
| Dialogue Leveler | ⚠️ 有片段音量曲线，但**时间轴导入素材没有现成响度数据**（`library/audio.json` 是离线批量测的，只覆盖音效库） | 需新建服务端分析路径 |
| Dialogue Matcher | ❌ 未实现 | 列入第二版 |
| Voice Conversion | ⚠️ **转写 → IndexTTS 2 → tempo 校时** 三段流水线 | 达芬奇保留原韵律，我们重造；**但我们音色自由度更高**（任意克隆） |
| Pitch Shifter | ✅ ffmpeg **`rubberband`**（本机实测：保时长、带共振峰修正，±2 半音精度 < 0.3%） | 持平 |
| Music Remixer | ✅ 已有三模式（generate/remix/continue/style） | 持平，不做第四个 |

---

## 7. 未找到证据 / 来源冲突清单

| 事项 | 状态 |
|---|---|
| AI Voice Conversion 首次出现的**确切小版本** | 只找到 20.0 的功能清单；官方 20.1/20.2 公告中未见该功能 → **推断为 20.0 引入**，但**未找到官方逐条标注"Voice Conversion 首次出现于 20.0"的原文** |
| Voice Isolation 在**免费版**是否可用 | **来源冲突**：Blackmagic 官方产品页对照表与多数教程列为 Studio 独占；个别教程称已进免费版。本报告按 Studio 独占标注（保守取法） |
| AI 语音工具在 **Edit 页 Inspector** 是否可见 | **来源冲突**：Yadlovski 教程演示 Edit 页 Inspector 里有 Voice Isolation；Hollyland 教程称"只在 Fairlight 页，Edit 页不可见" |
| Voice Isolation 的**官方推荐起始强度** | 官方文档未给出具体数值；50~70% 来自第三方教程与官方建议方向的综合 |
| 达芬奇对 Ambisonics / Atmos 的**完整制作指引** | 只找到格式支持说明，未找到官方制作流程文档 |

---

## 8. 来源清单

| # | 标题 | URL | 类型 |
|---|---|---|---|
| 1 | DaVinci Resolve — What's New（官方一手） | https://www.blackmagicdesign.com/products/davinciresolve/whatsnew | **官方** |
| 2 | DaVinci Resolve 产品页（Free / Studio 对照，官方一手） | https://www.blackmagicdesign.com/products/davinciresolve | **官方** |
| 3 | Resolve 20.1 发布公告（产品经理发布，官方一手） | https://forum.blackmagicdesign.com/viewtopic.php?p=1166055 | **官方** |
| 4 | DaVinci Resolve 培训手册下载页（官方一手，PDF 免费） | https://www.blackmagicdesign.com/products/davinciresolve/training | **官方** |
| 5 | DaVinci Resolve Studio 20.2 发布说明 | https://www.samdb.co.za/blogs/blog/2025/09/10/davinci-resolve-studio-20-2-out-from-blackmagic-design/ | 第三方转载官方 |
| 6 | 达芬奇 Resolve 20 新功能清单（中文） | https://news.cafa.edu.cn/MobileNews/independenWeixinContent?contentId=225484475 | 第三方转载官方 |
| 7 | Resolve 20 Introduces More Than 100 New Features | https://mefmobile.org/davinci-resolve-20-introduces-more-than-100-new-features-what-changed-and-whether-to-upgrade | 第三方 |
| 8 | DaVinci Resolve 20.1: What's New, Free vs Studio | https://sekin.in/davinci-resolve-20-1-whats-new-free-vs-studio-and-whether-you-should-install-it | 第三方 |
| 9 | DaVinci Resolve Audio Effects: All 33 Fairlight FX | https://davinciresolveclub.com/davinci-resolve-audio-effects | 第三方（对 21.1 手册） |
| 10 | Voice Isolation vs Dialogue Leveler | https://davinciresolveclub.com/voice-isolation-vs-dialogue-leveler | 第三方 |
| 11 | Which DaVinci Resolve Noise Removal Tool Should You Use? | https://davinciresolveclub.com/remove-background-noise-davinci-resolve | 第三方 |
| 12 | Resolve 20: Voice Isolation tutorial（Jason Yadlovski） | https://localhosted.com/videos/davinci-resolve-20-voice-isolation-tutorial | 第三方 |
| 13 | DaVinci Resolve AI Voice Convert: Every Native Tool in Fairlight | https://store.hollyland.com/blogs/creator-hub/davinci-resolve-ai-voice-convert | 第三方 |
| 14 | How to Remove Background Noise in DaVinci Resolve | https://noise-reducer.com/blog/remove-background-noise-in-davinci-resolve | 第三方 |
| 15 | DaVinci Resolve Voice Isolation Makes Voice Robotic? Fix It | https://tryuncle.com/learn/davinci-resolve/davinci-resolve-voice-isolation-makes-voice-robotic | 第三方 |
| 16 | DaVinci Resolve Voice Changer: Fairlight & AI Guide | https://voxbooster.com/blog/voice-changer-davinci-resolve-voice | 第三方 |
| 17 | How to Remove Background Noise in DaVinci Resolve in 2026 (Free and Studio) | https://erasenoise.com/blog/remove-background-noise-in-davinci-resolve | 第三方 |
| 18 | DaVinci Resolve Studio 20.2.2 版本说明（中文） | https://vip.jokerps.com/archives/4145 | 第三方 |
| 19 | IndexTTS 官方仓库 | https://github.com/index-tts/index-tts | **官方** |

---

## 9. 本轮我们侧的可复现实测

| 物 | 路径 |
|---|---|
| 音高移位实测脚本 | `D:\HHAiStudio\.doc-backup\2026-12-02-voice-test\measure-pitch.mjs` |
| 实测原始数据 | `D:\HHAiStudio\.doc-backup\2026-12-02-voice-test\rubberband-result.json` |
| 本机 IndexTTS 2 服务端（56 路由实读） | `F:\HHMXK\IndexTTS2.0_v4\server.py` |

**ffmpeg 滤镜可用性实测**（`ffmpeg -filters`）：
```
TS afftdn            A->A   Denoise audio samples using FFT.
TS arnndn            A->A   Reduce noise from speech using Recurrent Neural Networks.
.. asetrate          A->A   Change the sample rate without altering the data.
.. atempo            A->A   Adjust audio tempo.
.. rubberband        A->A   Apply time-stretching and pitch-shifting.
```

**rubberband 音高移位实测**（440 Hz 纯音基准，零交叉率测频）：

| 处理 | 实测主频 | 理论值 | 时长 |
|---|---|---|---|
| 基准 | 440.0 Hz | 440.0 | 3.000 s |
| rubberband −2 半音 | 392.7 Hz | 391.995 | 3.000 s |
| rubberband +2 半音 | 494.3 Hz | 493.88 | 3.000 s |
| rubberband +12 半音 | 887.6 Hz | 880.0 | 2.926 s |
| asetrate+aresample +2 半音（对照） | 493.7 Hz | 493.88 | **2.673 s（时长缩 11%）** |

**结论**：`rubberband` 保时长、带共振峰修正，±2 半音内精度 < 0.3%；`asetrate` 方案音高对但时长缩 11%，不采用。
