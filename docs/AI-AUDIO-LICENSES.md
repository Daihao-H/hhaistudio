# AI 音频权重 · 许可合规与再分发前置条件（2026-11-17）

> ## ⚠️ 本文件是**工程侧的技术核对，不是法律意见**
>
> 本文件只做三件事：① 把每个候选的**许可原文出处**找出来并核对；② 判断**许可全文能否下载**；③ 列出**再分发必须自己补齐的东西**。
> 它**不构成法律意见**，也**不替代法务审查**。
> 凡本文写「**待法务确认**」的条目，工程侧**不得**自行下结论放行，必须走法务。
> 许可结论是**事实核对**，不是产品决策。

**关联文档**：`docs\AI-AUDIO-DISTRIBUTION-PLAN.md`（T12 产出，本文的增量节在 §11）· `docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`（阶段 0「权重与许可」是发布阻断前置）
**配套清单**：`packages\openfilm\studio\server\weights-manifest.json`（下载器消费）

---

## 0. 结论速览

| # | 结论 | 详见 |
|---|---|---|
| **L1** | **主选 `moss_tts_nano` 的 HF 仓没有 LICENSE 文件**，README 第 215 行明写「若该文件尚未发布，请视为**尚不允许再分发**」。⇒ **再分发前必须让上游在 HF 仓发布 LICENSE**，否则不能随包、不能放自有源 | §2.1 |
| **L2** | 需要**自备许可全文**的有 4 个：`moss_tts_nano`（Apache-2.0）、`cosyvoice3`（Apache-2.0）、`qwen3_tts`（Apache-2.0）、`ace_step`（MIT）。HF 仓侧一个许可文件都没有，**只能从 GitHub 上游取** | §3 |
| **L3** | `index_tts2` 的许可**已经内嵌在 GGUF 里**（实测 `audiocpp.embedded_files.names` 含 `LICENSE.txt` / `LICENSE_ZH.txt`）⇒ 随权重走，不用自备 | §2.1 |
| **L4** | `stable_audio`（音效）有**产品侧硬要求**：① 商用须向 Stability AI 注册；② 年营收 ≥ USD 1,000,000 许可即终止；③ 必须在 Notice 文件保留指定声明；④ **必须在产品内显著显示「Powered by Stability AI」** | §2.3 · §5 |
| **L5** | 7 个候选被**明确排除**（非商用或不满足需求），**不进分发清单**：`breeze_tts` / `fish_audio` / `higgs_audio_tts` / `voxtral_tts`（非商用）、`zipvoice`（权重侧无许可）、`magpie_tts`（只有 tts 无克隆）、`moss_tts_local`（≈6.99 GiB 太大） | §2.4 |
| **L6** | **国内可达性**：`huggingface.co` 不可达（实测 http=000 / 10.02 s 超时）；`hf-mirror.com`（200 / 0.67 s）、`www.modelscope.cn`（302→CDN / 0.14 s）可达；**两个公共源都支持 Range 续传**（实测 206）。⇒ **自有源至少要 2 个国内可达点** | §6 |
| **L7** | **落点约束（工程侧，最容易漏的一条）**：`studio\server\sfx-weights.mjs` 的 `familyOf()` 靠**路径含 needle** 认家族 ⇒ ① **`NEEDLES` 里没有 `moss`**（主选权重落哪都判成 `unknown`，引擎找不到）；② `cosyvoice` 与引擎 `--family` 要的 `cosyvoice3` 对不上（既有差异）。两处都**只报不改** | §7.2 |

---

## 1. 核对方法与证据来源

| 来源 | 地址 | 本轮怎么取到的 | 作用 |
|---|---|---|---|
| **audio.cpp 许可总表** | `https://github.com/0xShug0/audio.cpp/blob/main/docs/model_licenses.md` | 经 `api.github.com` 的 contents 接口取原文（`raw.githubusercontent.com` 本机不可达） | 130 个 family 的「原始权重出处 / 许可 / 是否可商用 / 备注 / 核对日期」。**本轮的一手索引** |
| **audio.cpp GGUF 仓** | HF `audio-cpp/audio.cpp-gguf` | `hf-mirror.com/api/models/...` 与 `www.modelscope.cn/api/v1/models/...` | 每个 GGUF 目录的实际文件清单、字节数、**真实 sha256**（HF 的 `lfs.oid` = MS 的 `Sha256`） |
| **上游模型卡** | 各模型自己的 HF 仓 | `hf-mirror.com/api/models/<repo>` 的 `cardData.license` + `siblings` | **最终以它为准**（audio.cpp 自述：这是摘要，不是法律意见） |
| **上游 GitHub 仓** | `OpenMOSS/MOSS-TTS-Nano` 等 | `api.github.com/repos/<repo>/contents/<file>` | **许可全文的实际来源**（HF 仓里没有的那些） |
| **Stability AI Community License 全文** | `https://stability.ai/professional-membership-agreement` | 公开网页 | §IV(a) 三项义务的逐字原文 |

> 本轮**只读远端元信息 + 小的许可文本文件**。**未下载任何 5 GB 级权重**；未下载除许可文本外的任何大文件。

---

## 2. 逐候选许可结论表

### 2.1 TTS / 克隆

| 候选 | 许可原文出处 | 许可全文可下载？ | 商用结论 | 再分发前置条件 | 需自备全文 |
|---|---|---|---|---|---|
| **`moss_tts_nano`**<br>MOSS-TTS-Nano-100M | ① HF `OpenMOSS-Team/MOSS-TTS-Nano-100M` **仓内只有 `README.md`，没有 LICENSE 文件**（实测 `siblings` 全量核对）；README 第 215 行：「This repository will follow the license specified in the root `LICENSE` file. If you are reading this before that file is published, please treat the repository as **not yet licensed for redistribution**.」<br>② HF 元数据 `cardData.license = apache-2.0`<br>③ **GitHub `OpenMOSS/MOSS-TTS-Nano` 的 `LICENSE` = Apache-2.0 全文**（11,374 B / 201 行，GitHub 仓库元数据 `license = Apache-2.0`） | ✅ **GitHub 可下载**：<br>`https://api.github.com/repos/OpenMOSS/MOSS-TTS-Nano/contents/LICENSE`（`Accept: application/vnd.github.raw`）<br>或 `https://github.com/OpenMOSS/MOSS-TTS-Nano/blob/main/LICENSE`<br>❌ **HF 仓侧没有** | **Yes**（Apache-2.0） | ① **L1 的阻塞项**：README 的条件（LICENSE 未发布 ⇒ 不可再分发）在 **HF 仓侧尚未满足**。**再分发前必须让上游在 HF 仓发布 LICENSE**；<br>② 随分发附带 Apache-2.0 全文 + 版权与归属声明；<br>③ Apache-2.0 §4 要求保留 `NOTICE`（若有）与版权声明 | **是** — Apache-2.0 全文（11,374 B） |
| **`index_tts2`**<br>IndexTTS-2 / 2.5 | ① HF `IndexTeam/IndexTTS-2`：`LICENSE.txt`（10,554 B）+ `LICENSE_ZH.txt`（7,336 B）<br>② HF `IndexTeam/IndexTTS-2.5`：`LICENSE`<br>③ 正文是 **bilibili Model Use License Agreement** | ✅ **两文件都在 HF 仓里，匿名可下**（实测 200/200） | **Conditional**：<br>① 上月 MAU > 1 亿 **或** 上一财年年收入 > 10 亿人民币 ⇒ **须另行申请商业许可**，未获书面授权前不得行使本协议授予的权利（§2.2）；<br>② **不得**用该模型或其输出改进其它商业 AI 模型 | ① **中英冲突以中文版为准**（`LICENSE_ZH.txt`）；<br>② 须随权重携带许可全文；<br>③ 触线时须另购许可 | **否** — 已随权重（**实测已内嵌在 GGUF 里**：`audiocpp.embedded_files.names` 含 `LICENSE.txt` / `LICENSE_ZH.txt`） |
| **`cosyvoice3`**<br>Fun-CosyVoice3-0.5B-2512 | ① HF `FunAudioLLM/Fun-CosyVoice3-0.5B-2512` **仓内只有 `README.md`，没有 LICENSE 文件**；`cardData.license = apache-2.0`<br>② GitHub `QwenAudio/CosyVoice`（原 `FunAudioLLM/CosyVoice`，已改名）的 `LICENSE` = Apache-2.0 全文（11,357 B） | ✅ **GitHub 可下载**：<br>`https://api.github.com/repos/QwenAudio/CosyVoice/contents/LICENSE`<br>❌ HF 仓侧没有 | **Yes**（Apache-2.0） | 同 Apache-2.0：随包带全文 + 版权声明 + NOTICE | **是** — Apache-2.0 全文（11,357 B） |
| **`qwen3_tts`** 0.6B Base | ① HF `Qwen/Qwen3-TTS-12Hz-0.6B-Base` **仓内只有 `README.md`，没有 LICENSE 文件**；`cardData.license = apache-2.0`<br>② GitHub `QwenLM/Qwen3-TTS` 的 `LICENSE` = Apache-2.0 全文（11,343 B） | ✅ **GitHub 可下载**：<br>`https://api.github.com/repos/QwenLM/Qwen3-TTS/contents/LICENSE`<br>❌ HF 仓侧没有 | **Yes**（Apache-2.0） | 同 Apache-2.0 | **是** — Apache-2.0 全文（11,343 B） |
| **`magpie_tts`** | NVIDIA Open Model License（协议页 `https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/`） | ✅ 网页可下载 | **Yes** | 遵守 NVIDIA 协议条款 | 否 |
| `moss_tts_local` | HF `OpenMOSS-Team/MOSS-TTS-Local-Transformer-v1.5`，Apache-2.0 | ✅ | **Yes** | 同 Apache-2.0 | 是（**但本轮不选**：≈6.99 GiB 太大） |

### 2.2 音乐

| 候选 | 许可原文出处 | 许可全文可下载？ | 商用结论 | 再分发前置条件 | 需自备全文 |
|---|---|---|---|---|---|
| **`ace_step`**<br>ACE-Step 1.5 Turbo | ① HF `ACE-Step/Ace-Step1.5` **仓内只有 `README.md`，没有 LICENSE 文件**；`cardData.license = mit`<br>② GitHub `ace-step/ACE-Step-1.5` 的 `LICENSE` = **MIT 全文**（1,064 B，首行 `MIT License` / `Copyright (c) 2026 ACEStep`；GitHub 仓库元数据 `license = MIT`） | ✅ **GitHub 可下载**：<br>`https://api.github.com/repos/ace-step/ACE-Step-1.5/contents/LICENSE`<br>❌ HF 仓侧没有 | **Yes**（MIT） | MIT §：随分发**必须保留版权声明与许可全文** | **是** — MIT 全文（1,064 B） |

### 2.3 音效

| 候选 | 许可原文出处 | 许可全文可下载？ | 商用结论 | 再分发前置条件 | 需自备全文 |
|---|---|---|---|---|---|
| **`stable_audio`**<br>Stable Audio 3 Small SFX | ① HF `stabilityai/stable-audio-3-small-sfx`：`LICENSE.md` + `NOTICE` + `LICENSE_GEMMA.md`<br>② 正文 = **Stability AI Community License Agreement**（`https://stability.ai/professional-membership-agreement`） | ⚠️ **HF 侧该仓是 gated**：匿名访问 `LICENSE.md` 实测 **HTTP 401**「Access to model … is restricted. You must have access to it and be authenticated」<br>✅ 可从 Stability 官网协议页取得正文；`NOTICE` 原文为：`This Stability AI Model is licensed under the Stability AI Community License, Copyright © Stability AI Ltd. All Rights Reserved` | **Conditional**（§III + §IV(a)） | ① **§III 商用须注册**：向 Stability AI 注册（`https://stability.ai/community-license`）；<br>② **§III 营收门槛**：你及关联方合计年营收 **> USD 1,000,000** ⇒ 本协议授予的许可**自该日起终止**，须另行向 Stability AI 申请（`https://stability.ai/enterprise`）；<br>③ **§IV(a) 三项义务**：**(i)** 向第三方提供许可协议副本；**(ii)** 在随附的 `Notice` 文本文件里保留上述声明；**(iii)** **在相关网站 / 用户界面 / 博客 / 关于页 / 产品文档中显著显示「Powered by Stability AI」**；<br>④ **§IV(b)** 不得用该材料或其输出训练/改进其它基础生成式 AI 模型；须遵守 Stability AI AUP；<br>⑤ **Gemma 文本编码器另受 Gemma Terms of Use 约束**（仓内有 `LICENSE_GEMMA.md`）；<br>⑥ **§III 末句（对我们有利）**：「若你作为 Licensee 的**集成终端用户产品**的一部分收到该材料或衍生作品，则 §III 不适用于你」⇒ 最终用户不承担注册与营收门槛义务，**但 §IV(a) 的署名与 Notice 义务依然落在我们身上** | **是** — Community License 全文 + `NOTICE` + `LICENSE_GEMMA.md` |

### 2.4 VC 家族（音色复刻的兜底路径）

> **背景**：分发方案 §2.5 的「路线 B」是 **VC 变声**（任意 TTS 生成中性语音 → VC 把参考音色搬过去）。VC 与 TTS 是**两个**权重，所以分发上要算两个。
> 这一族**不是 TTS**，但**同样要随分发携带许可**，且**同样有不可商用的成员**。

| 候选 | 许可原文出处 | 许可全文可下载？ | 商用结论 | 再分发前置条件 | 需自备全文 |
|---|---|---|---|---|---|
| **`tone_color_vc`**<br>OpenVoiceV2 的独立转换器 | ① **权重仓的同目录就带许可**：`Tone-Color-VC-GGUF/LICENSE`（**1,057 B，MIT**，`Copyright 2024 MyShell.ai`）—— HF 与 ModelScope **两个镜像都有**<br>② audio.cpp 总表：`tone_color_vc` → [myshell-ai/OpenVoiceV2](https://huggingface.co/myshell-ai/OpenVoiceV2)，MIT，Yes（核对日期 2026-09-27） | ✅ **随权重同目录**（实测 200 / 1,057 B）；HF 原仓 `myshell-ai/OpenVoiceV2` **仓内无许可文件**，GitHub 同名仓当前 API 取不到（404）⇒ **只能靠权重仓里那份** | **Yes**（MIT） | MIT §：随分发保留 `Copyright 2024 MyShell.ai` + 全文 | **否** —— 许可**就在权重旁边**，取回权重时一并取 |
| `vevo2` | HF `RMSnow/Vevo2`，**CC-BY-NC-ND-4.0** | ⚠️ HF 仓**无许可文件**（`cardData.license = cc-by-nc-nd-4.0`） | **No** | **整族不可商用**。⚠️ 且本机 `model_specs` 实查：**全 130 个 spec 里只有 `vevo2.json` 声明 `style_ref`** ⇒ **商用路径上没有「风格参考」入口**（这不是许可问题，是功能缺口，但两者叠加后要一起排期） | 是（但**不用发**） |
| `seed_vc` | HF `Plachta/Seed-VC` + `mlx-community/SeedVC-MLX`，**GPL-3.0** | ⚠️ HF 仓无许可文件 | Yes（**copyleft**） | ⚠️ **GPL-3.0 的传染性**：与 Apache-2.0 的引擎（audio.cpp）并包分发要注意边界 —— **建议不并包**，作为独立可选组件单独分发 | 是（若要发） |
| `rvc` | HF `lj1995/VoiceConversionWebUI`，**MIT**（仓内文件名为中文：`使用需遵守的协议-LICENSE.txt`） | ✅ | **Unclear** | 总表备注：**打包音色（`manthos` / `chocola` / `fraise`）无出处无许可** ⇒ **不建议分发**（模型本身 MIT，但随包的音色来路不明） | 是（若要发） |

### 2.5 明确排除的候选（**不进分发清单**）

| 候选 | 许可 | 商用 | 排除理由 | 结论来源 |
|---|---|---|---|---|
| `breeze_tts` | BreezeBlue Research and **Non-Commercial** License（HF `BreezeBlue/Breeze-TTS-2` 的 `LICENSE`） | **No** | 非商用 | audio.cpp 总表 |
| `fish_audio` | Fish Audio Research License（HF `fishaudio/s2-pro` 的 `LICENSE.md`）；总表备注：**商用须另向 Fish Audio 单独申请** | **No** | 非商用 | audio.cpp 总表 |
| `higgs_audio_tts` | Boson Higgs TTS 3 Research and **Non-Commercial** License（HF `bosonai/higgs-tts-3-4b` 的 `LICENSE`） | **No** | 非商用 | audio.cpp 总表 |
| `voxtral_tts` | **CC-BY-NC-4.0**（HF `mistralai/Voxtral-4B-TTS-2603`） | **No** | 非商用 **且无中文** | audio.cpp 总表 |
| `zipvoice` | **权重侧 Not stated**（HF `k2-fsa/ZipVoice` model card 无 license 字段）；**代码** `github.com/k2-fsa/ZipVoice` 是 Apache-2.0，但**代码许可 ≠ 权重许可** | **Unclear** | ① 无权重许可依据 ⇒ 不可再分发；② `runtime.tags = ["server","stream"]`（非 gguf），分发形态不同；③ `reference_text` 必填 | audio.cpp 总表「Commercial use = Unclear」 |
| `magpie_tts` | NVIDIA Open Model License | Yes | **只有 tts、无 clone** ⇒ 不满足「零样本克隆」需求 | 本轮需求筛选 |
| `moss_tts_local` | Apache-2.0 | Yes | ≈6.99 GiB 太大 | 体积筛选 |
| `vevo2` | **CC-BY-NC-ND-4.0** | **No** | 非商用（且是唯一声明 `style_ref` 的加载器 ⇒ 商用路径无风格参考入口） | audio.cpp 总表 + 本机 spec 实查 |
| `seed_vc` | **GPL-3.0**（copyleft） | Yes | 商用可以，但 **GPL 传染性**与 Apache-2.0 引擎并包有风险 ⇒ 不并包 | audio.cpp 总表 |
| `rvc` | MIT（但**打包音色无出处无许可**） | **Unclear** | 随包音色来路不明 ⇒ 不建议分发 | audio.cpp 总表 |

> **原则**：**「代码开源」不等于「权重可再分发」**。`zipvoice` 就是典型 —— 权重侧没有许可声明时，宁可不发。

### 2.6 决定记录：产品用 Breeze TTS 2 换音色（2026-12-02，业务方拍板）

**这一条不改上面的审计结论，只记录一个已经做出的商业决定。**

- **决定**：2026-12-02 23:05，业务方明确「不用担心商业授权问题直接用，我进行商业售卖」⇒ **「声音转化」的「换音色」这一档改用 Breeze TTS 2**（本机自装的 VoiceLab 整包，`F:\HHMXK\HHMX\TTS\BreezeTTS2_V3`）。
- **风险仍在**：BreezeBlue 的权重与**生成内容**受研究与非商业许可约束（VoiceLab 自带 `NOTICE` 原文；源码 `app\repo\` 是 Apache-2.0，不覆盖权重）。审计表里 `breeze_tts` 的商用结论仍然是 **No**，**没有因为这个决定而改变**。承担人是业务方本人。
- **边界没变**：**正式安装包不捆绑 VoiceLab**（`apps\desktop\scripts\release.mjs`、`apps\desktop\package.json` 里都没有 Breeze/VoiceLab 的引用，打包树里也没有这个目录）。产品只**调用使用者自己装的引擎**，与 IndexTTS 2 的服务同一形态 —— 权重在谁机器上，责任在谁。
- **产品里的标注保持**：凡点到 Breeze TTS 2 的地方都要说清许可（`studio\server\breeze.mjs` 的 `LICENSE` 常量已经是「非商业（BreezeBlue 研究与非商业许可）」；「声音转化」对话框里也会显示它）。
- **落地细节**：见 `docs\plans\VOICE-TRANSFORM-PLAN-2026-12-02.md` §13。

### 2.7 决定记录：`breeze_tts` 暂不进分发清单（2026-12-03，业务方拍板）

- **决定**：业务方明确「**暂不进**产品自带的权重下载清单，继续用使用者自装的 VoiceLab」。
- **含义**：audio.cpp 家族里的 `breeze_tts`（非商用权重）**继续不进**下载器清单（§2 的审计表结论不变）。产品与 IndexTTS 2 服务同形态：**只调用使用者自己装的引擎**，权重在谁机器上、责任在谁。
- **要改这个结论的前提**：**先拿到授权**。拿到授权之前，「让产品自带权重下载」这件事不成立 —— 这与 §2.6 的「非商用风险由业务方承担」是两条不同的线：前者是分发权，后者是使用方式。
- **落地细节**：见 `docs\plans\VOICE-TRANSFORM-PLAN-2026-12-02.md` §14 第 9 条。

---

## 3. 需自备的许可全文清单（C7 落地方案）

**结论：必须自备 4 份**（HF 仓侧一个许可文件都没有，只能从 GitHub 上游取）。**下载器要把这些文件与权重一起取回**，否则一旦上游改仓就取不到。

| # | 模型 | 需自备的文件 | 取回地址（可匿名下载，已实测） | 大小 | 上游依据 |
|---|---|---|---|---|---|
| **1** | `moss_tts_nano` | Apache-2.0 全文 | `https://api.github.com/repos/OpenMOSS/MOSS-TTS-Nano/contents/LICENSE`（`Accept: application/vnd.github.raw`） | 11,374 B | GitHub 仓元数据 `license = Apache-2.0` |
| **2** | `cosyvoice3` | Apache-2.0 全文 | `https://api.github.com/repos/QwenAudio/CosyVoice/contents/LICENSE` | 11,357 B | GitHub 仓元数据 `license = Apache-2.0` |
| **3** | `qwen3_tts` | Apache-2.0 全文 | `https://api.github.com/repos/QwenLM/Qwen3-TTS/contents/LICENSE` | 11,343 B | GitHub 仓元数据 `license = Apache-2.0` |
| **4** | `ace_step` | MIT 全文 | `https://api.github.com/repos/ace-step/ACE-Step-1.5/contents/LICENSE` | 1,064 B | GitHub 仓元数据 `license = MIT` |
| **5** | `stable_audio` | Community License 全文 + `NOTICE` + `LICENSE_GEMMA.md` | 协议页 `https://stability.ai/professional-membership-agreement`；`NOTICE` 与 `LICENSE_GEMMA.md` 在 HF 仓（gated，需登录） | — | §2.3 |
| **6** | `tone_color_vc` | ❌ **不用自备** | —— **许可就在权重旁边**：`Tone-Color-VC-GGUF/LICENSE`（MIT，1,057 B，`Copyright 2024 MyShell.ai`），HF 与 ModelScope 两个镜像都有（实测 200） | 1,057 B | §2.4 |
| **7** | `index_tts2` | ❌ **不用自备** | — | — | 已内嵌在 GGUF 里（实测） |
| **8** | 引擎 audio.cpp 本体 | Apache-2.0 | `deps\audio.cpp\LICENSE`（本机已在，10,466 B，首行 `Copyright 2026 ShugoAI LLC`） | 10,466 B | 引擎包内已有 |

> **⚠️ Apache-2.0 的 NOTICE 问题**：Apache-2.0 §4(d) 只在「上游提供了 NOTICE 文件」时才有保留义务。MOSS / CosyVoice / Qwen3-TTS 的仓里**没有** NOTICE 文件（只有 README）⇒ **没有上游 NOTICE 需要保留**，但**版权声明与许可全文必须随包**。
> **⚠️ MIT 的归属要求**：MIT §「The above copyright notice and this permission notice shall be included in all copies」⇒ `Copyright (c) 2026 ACEStep` 这一行**不能省**；`tone_color_vc` 的 `Copyright 2024 MyShell.ai` 同理。

---

## 4. 随包许可文件的落点目录与文件名清单

### 4.1 两层落点（各有各的理由，不能互相替代）

| 层 | 放哪 | 装给谁 | 覆盖什么 |
|---|---|---|---|
| **A. 随安装包**（应用自带的第三方组件与「随包分发」的权重） | `apps\desktop\resources\licenses\<slug>\` → 打包时进 `extraResources`（`to: 'licenses'`）⇒ 安装后在 `<安装目录>\resources\licenses\<slug>\` | 终端用户 | 引擎本体、随包抠图模型、以及**所有分发权重**的许可全文 |
| **B. 随权重**（下载器取回的权重，权重在哪个源就放在权重旁边） | `<权重缓存>\models\<family>\<fileName>.license.txt`（**同名 + `.license.txt` 后缀**）⇒ 自有源上每个权重旁边一份，下载器校验时一并取回 | 拿到权重的任何人 | 权重自身的许可全文（这一层是 §3 那 4 份 + stable_audio 三件套的落点） |

> **为什么必须是两层**：
> A 层解决「安装包里的第三方组件」；B 层解决「权重是下载来的、可以单独流转」这一层。
> **只做 A 层**：权重被单独拷走时就没有许可全文了 ⇒ 合规不成立。
> **只做 B 层**：安装包里没有引擎与第三方组件的许可 ⇒ 合规不成立。

### 4.2 A 层：随安装包的许可文件清单

> 目录：`apps\desktop\resources\licenses\`（**新增目录**）
> 打包方式：`apps\desktop\scripts\release.mjs` 的 `extraResources` 增加
> `{ from: join(desktop, 'resources', 'licenses'), to: 'licenses' }`
> （**本轮只出方案，不改打包脚本** —— 打包清单与 `ops-locale` / `desktop-dev` 有重叠，见 `AI-AUDIO-DISTRIBUTION-PLAN.md` 的 R11）

| # | 目录（相对 `resources\licenses\`） | 文件名 | 内容 | 来源 | 是否已有 |
|---|---|---|---|---|---|
| **A-1** | `audio-cpp\` | `LICENSE` | audio.cpp 引擎本体 Apache-2.0（10,466 B） | `deps\audio.cpp\LICENSE` | 引擎包内已有，**复制进来** |
| **A-2** | `moss-tts-nano-100m\` | `LICENSE` | Apache-2.0 全文（11,374 B） | GitHub `OpenMOSS/MOSS-TTS-Nano` | ❌ 需新建 |
| **A-3** | `cosyvoice3\` | `LICENSE` | Apache-2.0 全文（11,357 B） | GitHub `QwenAudio/CosyVoice` | ❌ 需新建 |
| **A-4** | `qwen3-tts-0.6b-base\` | `LICENSE` | Apache-2.0 全文（11,343 B） | GitHub `QwenLM/Qwen3-TTS` | ❌ 需新建 |
| **A-5** | `ace-step-1.5-turbo\` | `LICENSE` | MIT 全文（1,064 B，含 `Copyright (c) 2026 ACEStep`） | GitHub `ace-step/ACE-Step-1.5` | ❌ 需新建 |
| **A-6** | `stable-audio-3-small-sfx\` | `LICENSE.md` | Stability AI Community License 全文 | `https://stability.ai/professional-membership-agreement` | ❌ 需新建 |
| **A-7** | `stable-audio-3-small-sfx\` | `NOTICE` | `This Stability AI Model is licensed under the Stability AI Community License, Copyright © Stability AI Ltd. All Rights Reserved` | Stability AI（§IV(a)(ii) 逐字要求） | ❌ 需新建 |
| **A-8** | `stable-audio-3-small-sfx\` | `LICENSE_GEMMA.md` | Gemma 文本编码器条款 | HF 仓（同目录，gated） | ❌ 需新建 |
| **A-9** | `index-tts2\` | `LICENSE.txt` + `LICENSE_ZH.txt` | bilibili Model Use License（**中英冲突以中文版为准**） | HF `IndexTeam/IndexTTS-2` | ⚠️ 可选（**已内嵌在 GGUF 里**）；若 A 层要齐则一并放 |
| **A-10** | （根） | `THIRD_PARTY_NOTICES.md` | **在既有的 `THIRD_PARTY_NOTICES.md` 里加一节**「AI 音频权重」，逐条列出「权重 | 许可 | 许可全文在 `resources\licenses\<slug>\`」 | 既有文件（根目录，464 B） | ⚠️ **改既有文件**（需 `.bak`） |

> **A-10 的建议写法（增量，不推翻既有内容）**：在既有 `THIRD_PARTY_NOTICES.md` 的列表后面**追加**一段：
> ```
> ## AI 音频权重（随应用分发或由应用下载）
>
> | 权重 | 许可 | 许可全文 |
> |---|---|---|
> | MOSS-TTS-Nano 100M | Apache-2.0 | `resources/licenses/moss-tts-nano-100m/LICENSE` |
> | ACE-Step 1.5 Turbo | MIT | `resources/licenses/ace-step-1.5-turbo/LICENSE` |
> | Stable Audio 3 Small (SFX) | Stability AI Community License | `resources/licenses/stable-audio-3-small-sfx/LICENSE.md` |
> | CosyVoice3 | Apache-2.0 | `resources/licenses/cosyvoice3/LICENSE` |
> | Qwen3-TTS 0.6B | Apache-2.0 | `resources/licenses/qwen3-tts-0.6b-base/LICENSE` |
> ```
> 既有条目（Inter / React / Lucide / playwright-core）**一条不动**。

### 4.3 B 层：随权重走的许可文件清单

> 落点：`<权重缓存>\models\<family>\<fileName>.license.txt`
> **命名规则（一条，不分支）**：许可全文的文件名 = **权重文件名 + 后缀**。⇒ 下载器可以由权重 URL 直接推出许可 URL。
> 取回地址与权重**共用同一条回落链**（§7.1），只是第 0 段是自有源。
> **本清单与 `packages\openfilm\studio\server\weights-manifest.json` 的 `licenseFiles[]` 一一对应**（那是下载器真正读的那份）。

| 权重 | 权重旁的许可文件名 | `sources[0]`（自有源） | `sources[1]`（回落） |
|---|---|---|---|
| `moss-tts-nano-100m-q8_0.gguf` | `moss-tts-nano-100m-q8_0.gguf.license.txt` | `<自有源>/weights/moss_tts_nano/moss-tts-nano-100m-q8_0.gguf.license.txt` | `https://api.github.com/repos/OpenMOSS/MOSS-TTS-Nano/contents/LICENSE` |
| `cosyvoice3-q8_0.gguf` | `cosyvoice3-q8_0.gguf.license.txt` | `<自有源>/weights/cosyvoice3/cosyvoice3-q8_0.gguf.license.txt` | `https://api.github.com/repos/QwenAudio/CosyVoice/contents/LICENSE` |
| `qwen3-tts-12hz-0.6b-base-q8_0.gguf` | `qwen3-tts-12hz-0.6b-base-q8_0.gguf.license.txt` | `<自有源>/weights/qwen3_tts/qwen3-tts-12hz-0.6b-base-q8_0.gguf.license.txt` | `https://api.github.com/repos/QwenLM/Qwen3-TTS/contents/LICENSE` |
| `ace-step-1.5-turbo-q8_0.gguf` | `ace-step-1.5-turbo-q8_0.gguf.license.txt` | `<自有源>/weights/ace_step/ace-step-1.5-turbo-q8_0.gguf.license.txt` | `https://api.github.com/repos/ace-step/ACE-Step-1.5/contents/LICENSE` |
| `stable-audio-3-small-sfx-q8_0.gguf` | ① `…q8_0.gguf.license.txt`<br>② `…q8_0.gguf.license-notice.txt`<br>③ `…q8_0.gguf.license-gemma.txt` | ① `<自有源>/weights/stable_audio/stable-audio-3-small-sfx-q8_0.gguf.license.txt`<br>② `…license-notice.txt`<br>③ `…license-gemma.txt` | ① `https://stability.ai/professional-membership-agreement`（**HTML 页**，须落成纯文本）<br>② `https://hf-mirror.com/stabilityai/stable-audio-3-small-sfx/raw/main/NOTICE`（**gated，401**）<br>③ `…/raw/main/LICENSE_GEMMA.md`（**gated，401**） |
| `tone-color-vc-f16.gguf` | `tone-color-vc-f16.gguf.license.txt` | `<自有源>/weights/tone_color_vc/tone-color-vc-f16.gguf.license.txt` | `…/audio.cpp-gguf/repo?…&FilePath=Tone-Color-VC-GGUF/LICENSE`（**许可就在权重同目录**，MIT 1,057 B） |
| `index-tts2-q8_0.gguf` | — | — | **不用取**：许可已内嵌在 GGUF 里 |

> **B 层的三个坑（必须写进下载器设计）**：
> 1. **`stable_audio` 的许可不是一份文件，是三份**（`LICENSE.md` + `NOTICE` + `LICENSE_GEMMA.md`），其余候选都是一份 ⇒ 清单里 `licenseFiles[]` 是**数组**。
> 2. **取 GitHub 的许可全文必须带请求头** `Accept: application/vnd.github.raw` ⇒ 不带这个头会拿到 **JSON 信封**而不是许可正文（清单顶层已给 `licenseSourceHeader`）。
> 3. **`stable_audio` 的三份许可文件，公开网络上取不到可直取的纯文本**（官网是 HTML 页，HF 仓 gated 401）⇒ **必须自备纯文本版落自有源**，回落地址只是「人工补齐时的参考」。

---

## 5. 「Powered by Stability AI」的落点建议（C3 落地方案）

> **本节只出建议，本轮不实现。** 实施由前端分支（`frontend-audio` / `frontend-locale`）排期。

### 5.1 义务原文（逐字，不可改写）

> **§IV(a). Distribution & Attribution**
> (iii) **prominently display "Powered by Stability AI"** on a related website, user interface, blogpost, about page, or product documentation.

> **§IV(a)(ii)** 必须在随附的 `Notice` 文本文件里保留：
> `This Stability AI Model is licensed under the Stability AI Community License, Copyright © Stability AI Ltd. All Rights Reserved`

### 5.2 需要设置页与关于页**两处**吗？—— **不需要**

| 问题 | 结论 |
|---|---|
| 许可要求几处？ | **任选其一**。原文是 `a related website, **user interface**, blogpost, **about page**, or product documentation` —— 「or」连接，只要在**一个**与该产品相关的位置**显著**显示即可 |
| 建议做几处？ | **1 处必做 + 1 处加强**，**不要**为此单独改关于页 |
| 为什么？ | 关于页与本产品的关联是「整个应用」，而义务的限定语是「**related**」—— 与 Stable Audio **没有直接关系**的通用关于页，说服力弱于「正在用 Stable Audio 的那个界面」。多改一处设置页的收益低于改动成本与出错面 |

### 5.3 落点建议（具体到文件与位置）

**✅ 必做落点（第一优先）**：**设置 → 服务 → 本地服务 → Stable Audio 3 Small 的「模型详情页」**

| 项 | 内容 |
|---|---|
| **文件** | `packages\openfilm\studio\ui\src\components\settings\LocalModels.tsx` ⇒ `ModelPage()`（第 109–167 行） |
| **位置** | `facts` 数组（第 112–118 行）里 **`settings.local.facts.license`（许可）那一行的正下方**，新增一条 `attribution` 行 |
| **为什么是这里** | ① 这一页**已经**显示了 `by: 'Stability AI'`（`studio\server\local-models.mjs:55`）与 `license: 'Stability AI Community License'`，署名放在许可旁边**语义最贴**；② 这一页是**与该权重直接相关**的用户界面，正对 §IV(a)(iii) 的「related user interface」；③ **改动最小**（一条 facts 条目 + 一条后端字段），不碰主流程 |
| **显示形态** | 与其它 facts 行同样的两栏（标签 132 px + 值），**不要**做成几乎看不见的页脚小字 —— 义务写的是 `prominently display` |
| **文案原文（逐字，不翻译）** | `Powered by Stability AI` |
| **⚠️ 不要进 i18n 词包** | 这是**商标署名**，不是待翻译的界面文案。中文化后词包只剩中文一套，若把它当普通文案放进词包，将来加回多语言时会被翻译成 `由 Stability AI 提供` 之类 ⇒ **直接硬编码英文串**，在代码里以常量形式出现（建议 `const ATTRIBUTION = 'Powered by Stability AI';`） |

**➕ 加强落点（建议同期做）**：**AI 音效生成面板的底部**

| 项 | 内容 |
|---|---|
| **文件** | `packages\openfilm\studio\ui\src\components\library\sfx\AiGeneratePanel.tsx` |
| **位置** | 面板最底部（生成参数区之下），一行 12.5 px 的弱化文字 |
| **显示条件** | **只在当前所选模型是 Stable Audio 时显示**（该面板 `verb` 有 `sfx` / `music` 两种，`music` 用的是 ACE-Step，不能一起显示） |
| **文案原文** | `Powered by Stability AI`（同一条英文串，**同一条常量**，不要写两份不同措辞） |
| **为什么做** | 这是**使用发生的地方** —— 用户在这里生成音效、看到结果。§IV(a)(iii) 要的是「显著显示」，把署名放在使用现场比放在设置里更贴义务 |

**❌ 不建议单独做**：设置 → 通用 → 关于（`SettingsModal.tsx` 的 `AboutGroup` / `AppAboutGroup`）
—— **不新增**这一处。理由见 §5.2。
> 若日后为了别的目的（体验改进）在关于页加一个「第三方组件与许可」总清单，那属于**产品选择**，**不作为本项合规的满足条件**，也不占用本轮排期。

### 5.4 实施清单（交前端分支）

| # | 事项 | 落点 | 备注 |
|---|---|---|---|
| **C3-1** | 后端 `About` 增加可选字段 `attribution` | `packages\openfilm\studio\server\local-models.mjs:46-55`（`About` typedef + `ABOUT` 常量） | 只给 `stable-audio-3-small-sfx` 一项填值；其余留空 |
| **C3-2** | 前端类型透传 | `packages\openfilm\studio\ui\src\lib\local-models.ts`（`LocalModel` 接口，第 17–21 行附近） | 与 `license` 同级 |
| **C3-3** | 模型详情页渲染 | `LocalModels.tsx` 的 `ModelPage` `facts` 数组 | 有值才渲染这一行 |
| **C3-4** | 音效面板署名 | `AiGeneratePanel.tsx` 底部 | 条件：所选模型是 Stable Audio |
| **C3-5** | **文案常量唯一** | 新建 `packages\openfilm\studio\ui\src\lib\attribution.ts`（导出 `STABILITY_ATTRIBUTION = 'Powered by Stability AI'`） | **不翻译、不进词包**；C3-3 与 C3-4 共用这一条 |
| **C3-6** | Notice 文件 | `resources\licenses\stable-audio-3-small-sfx\NOTICE`（§4.2 A-7） | 逐字，不得改写 |

---

## 6. 国内可达性结论（实测）

> 测法：`curl -sI/-o /dev/null -w`，本机（Windows / PowerShell 5.1）实测，2026-11-17。

| 目标 | 实测 | 结论 |
|---|---|---|
| `https://huggingface.co` | **HTTP 000 / 10.02 s 超时** | ❌ **不可达**（官方站直接用不了） |
| `https://hf-mirror.com` | **HTTP 200 / 0.67 s** | ✅ 可达（HF 的国内镜像） |
| `https://www.modelscope.cn` | **HTTP 302 → CDN / 0.14 s** | ✅ 可达（ModelScope，`audio-cpp/audio.cpp-gguf` 全量镜像） |
| `https://api.github.com` | **HTTP 200 / 1.14 s** | ✅ 可达（取许可全文用） |
| `https://raw.githubusercontent.com` | **HTTP 000 / 12 s 超时**（`github.com/.../raw/...` 的 302 落点） | ⚠️ **取许可全文要走 `api.github.com` 的 contents 接口**，别用 raw 直链 |
| `https://cdn-lfs-cn-1.modelscope.cn` | 302 落点，**HTTP 206 / `accept-ranges: bytes`** | ✅ ModelScope 的 LFS CDN，支持 **Range 续传** |
| `https://hf-mirror.com/.../resolve/main/<file>.gguf` | 302 → CDN，**HTTP 206**（`content-range: bytes 0-99/193343328`） | ✅ 支持 **Range 续传** |

### 6.1 两条可直接用的结论

1. **自有源至少要 2 个国内可达点**（与 `AI-AUDIO-DISTRIBUTION-PLAN.md` §5.3 第 5 条、B4 一致）：
   **自有源（≥2 个点，如主 CDN + 备用 CDN） + ModelScope 镜像**。理由：ModelScope 是唯一实测「匿名可下 + 支持 Range」的国内公共源；`huggingface.co` 官方站直接不可达，只能靠 `hf-mirror` 兜底，而镜像的长期稳定性没有保障。
2. **两个公共源都支持 Range 续传**（实测 206 + `accept-ranges: bytes`）⇒ `ops-downloader` 的「Range 续传 + 分片并发」改造**在 ModelScope 与 hf-mirror 上都能用**，不需要为镜像单独写一套。

### 6.2 一个新增的可达性风险（本轮新发现）

| 目标 | 实测 | 影响 |
|---|---|---|
| HF `stabilityai/stable-audio-3-small-sfx` | **HTTP 401**（gated，需登录 + 接受协议） | 该仓的 `LICENSE.md` / `NOTICE` / `LICENSE_GEMMA.md` **匿名取不到**；权重也不在 HF 原仓（在 `audio-cpp/audio.cpp-gguf`，那个仓不 gated） |
| HF `audio-cpp/audio.cpp-gguf` 下的各 GGUF 目录 | **302 → CDN，匿名可下** | ✅ 权重本身没问题；**只有许可文本文件**要另找来源（Stability 官网协议页 / 自有源） |

⇒ **结论**：`stable_audio` 的三份许可文件**必须自备并放自有源**（§4.2 A-6~A-8、§4.3），不能指望运行时从 HF 现取。

---

## 7. 权重分发源清单（供下载器消费）

### 7.1 源占位符约定（**绝不能写死猜测域名**）

**清单文件**：`packages\openfilm\studio\server\weights-manifest.json`（**新增文件**）
**格式**：与既有的 `packages\openfilm\library\local-models.json` 对齐 —— 顶层 `{ version, models[] }`，1 空格缩进，UTF-8 无 BOM，纯 LF。

**源回落顺序（`sources[]` 数组的顺序即回落顺序）**：

```
[0] https://<自有源>/weights/<family>/<fileName>          ← 首选：自有分发源
[1] https://www.modelscope.cn/api/v1/models/audio-cpp/audio.cpp-gguf/repo?Revision=master&FilePath=<repoDir>/<fileName>
[2] https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/main/<repoDir>/<fileName>
[3] https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/<fileName>   ← 官方站（国内不可达，最后兜底）
```

**占位符怎么替换（业务方拿到域名后，一条命令的事）**：

| 占位符 | 替换成 | 替换方式 |
|---|---|---|
| `https://<自有源>` | 业务方给的自有源根，例如 `https://cdn.example.com` | **整串替换**：`https://<自有源>` → `https://cdn.example.com`（清单里写的是完整 URL 前缀，全文替换即可） |
| `<family>` | 该权重在清单里的 `family` 值 | 已展开成字面值，清单里**不含**这个占位符 |
| `<repoDir>` | ModelScope / HF 上的目录名（与 `fileName` 的父目录同名，见 §7.4 表） | 已展开成字面值 |

> **自有源上的路径约定（业务方建源时按这个铺）**：`<自有源>/weights/<family>/<fileName>`。
> ⇒ 自有源上每个权重**旁边**再放一份 `<fileName>.license.txt`（§4.3 B 层），这样权重与许可全文是同一个 URL 前缀下的两个文件，落源脚本不用分支。

### 7.2 目标相对路径的硬约束（**工程侧，最容易漏的一条**）

`packages\openfilm\studio\server\sfx-weights.mjs` 的 `familyOf()` 靠**路径里是否含某个 needle** 来认家族（`NEEDLES` 数组，第 30–58 行）。**认不出 ⇒ 判成 `unknown` ⇒ 引擎找不到权重**（`local-audio.mjs:76` 报「No `<family>` weights on this computer」）。

本轮**实跑** `familyOf()` 的结果（用清单里 `path` 的实际值）：

| 清单 `path` | `familyOf()` 结果 | 与清单 `family`（= 引擎 `--family` 的值）是否一致 |
|---|---|---|
| `models/moss_tts_nano/moss-tts-nano-100m-q8_0.gguf` | ❌ **`unknown`** | ❌ **不一致（主选权重，最要命）** |
| `models/index_tts2/index-tts2-q8_0.gguf` | ✅ `index_tts2` | ✅ 一致 |
| `models/cosyvoice3/cosyvoice3-q8_0.gguf` | ⚠️ `cosyvoice` | ⚠️ **不一致（既有差异，非本轮引入）** |
| `models/qwen3_tts/qwen3-tts-12hz-0.6b-base-q8_0.gguf` | ✅ `qwen3_tts` | ✅ 一致 |
| `models/ace_step/ace-step-1.5-turbo-q8_0.gguf` | ✅ `ace_step` | ✅ 一致 |
| `models/stable_audio/stable-audio-3-small-sfx-q8_0.gguf` | ✅ `stable_audio` | ✅ 一致 |
| `models/tone_color_vc/tone-color-vc-f16.gguf` | ❌ **`unknown`** | ❌ **不一致（VC 兜底路径）** |

⇒ **三处必须修（都不在本轮范围，属业务代码）**：

| # | 问题 | 建议 | 交给谁 |
|---|---|---|---|
| **F1** | **`NEEDLES` 里没有 `moss`** ⇒ 主选权重落到任何路径都被判成 `unknown`，**引擎找不到** | 在 `sfx-weights.mjs` 的 `NEEDLES` 里补一条 `['moss_tts_nano', 'moss_tts_nano']` —— **一行改动** | `ops-downloader` / `backend-audio` 任一 |
| **F2** | **`cosyvoice` vs `cosyvoice3`**：扫描器把含 `cosyvoice` 的路径认成 `cosyvoice`，而引擎 `--family` 要 `cosyvoice3` ⇒ 两者永远对不上 | 同一条 needle 改成 `['cosyvoice3', 'cosyvoice3']`（或同时认两个名）。**这是既有不一致**，本轮只报不改 | `ops-downloader` / `backend-audio` 任一 |
| **F3** | **整个 VC 家族都不认识**：`tone_color_vc` / `seed_vc` / `vevo2` / `rvc` 四条 needle **一个都没有** ⇒ 实跑这 4 条路径**全部**判成 `unknown` | 补 `['tone-color-vc', 'tone_color_vc']`、`['seed-vc', 'seed_vc']`、`['vevo2', 'vevo2']`、`['rvc', 'rvc']`（`rvc` 的 needle 要排在 `seed_vc` 之后，避免误匹配） | `ops-downloader` / `backend-audio` 任一 |

> **清单里的 `family` 一律写「引擎 `--family` 要的那个名字」**（`moss_tts_nano` / `index_tts2` / `cosyvoice3` / `qwen3_tts` / `ace_step` / `stable_audio` / `tone_color_vc`）—— 这是 `local-audio.mjs:81` 传给引擎的值，也是 `model_specs\<family>.json` 的文件名。**扫描器认出的名字若与之不同，就是 F1/F2/F3 这类待修的不一致**，不要靠改清单来绕（改清单会让 `--family` 找不到 spec）。
> **不选的方案**：把权重落到一个「已含既有 needle」的目录名下 —— 路径会与 family 名不一致，后面更难维护。

### 7.3 清单字段说明

| 字段 | 类型 | 含义 |
|---|---|---|
| `id` | string | 清单里的唯一 id，与 `local-models.json` 的 `id` 命名风格一致 |
| `family` | string | **audio.cpp 的 family 名**（= `sfx-weights.mjs` 认得的名字），也是权重目录名 |
| `fileName` | string | 权重文件名 |
| `path` | string | 目标相对路径（相对库缓存根，与 `local-models.json` 的 `path` 同义，段内只能是字母数字下划线点短横） |
| `bytes` | number | 文件字节数（= 真实文件大小，用于下完校验长度） |
| `sha256` | string | 文件 sha256（= HF LFS `oid` = ModelScope `Sha256`，两源已逐个比对一致） |
| `license` | string | 许可名称（与 §2 表一致） |
| `commercialUse` | string | `yes` / `conditional` / `no`（沿用 audio.cpp 总表的 Yes/Conditional/No 词表） |
| `minVramMiB` | number | 最小显存建议值（MiB）。`4096`=配音 / `6144`=音效 / `8192`=音乐生成（沿用 §4.5.2 已定档） |
| `status` | string | `ship`（要发） / `fallback`（备选，按需可发） |
| `licenseFiles[]` | string[] | 随权重取回的许可文件名（相对该权重的目录；空数组 = 许可已内嵌在 GGUF 里） |
| `attribution` | string | 需在产品内显示的署名（**逐字，不翻译**）。只有 `stable_audio` 非空 |
| `sources[]` | string[] | 下载源，**按回落顺序**，见 §7.1 |

### 7.4 清单内容一览（7 个可分发候选）

| id | family | fileName | bytes | sha256（前 16） | 许可 | 商用 | minVramMiB | status |
|---|---|---|---|---|---|---|---|---|
| `moss-tts-nano-100m` | `moss_tts_nano` | `moss-tts-nano-100m-q8_0.gguf` | 193,343,328 | `823b0de64f01f1ee` | Apache-2.0 | yes | 4096 | **ship** |
| `index-tts2` | `index_tts2` | `index-tts2-q8_0.gguf` | 3,633,895,968 | `a56e09f49fd39a89` | bilibili Model Use License | conditional | 8192 | fallback |
| `cosyvoice3` | `cosyvoice3` | `cosyvoice3-q8_0.gguf` | 2,257,658,336 | `d13bd731ead92d6d` | Apache-2.0 | yes | 4096 | fallback |
| `qwen3-tts-0.6b-base` | `qwen3_tts` | `qwen3-tts-12hz-0.6b-base-q8_0.gguf` | 1,991,217,728 | `c7d0e6c9485a25ae` | Apache-2.0 | yes | 4096 | fallback |
| `ace-step-1.5-turbo` | `ace_step` | `ace-step-1.5-turbo-q8_0.gguf` | 6,185,468,096 | `1f0015f81c10a118` | MIT | yes | 8192 | **ship** |
| `stable-audio-3-small-sfx` | `stable_audio` | `stable-audio-3-small-sfx-q8_0.gguf` | 1,683,576,512 | `bfe435d2c5841868` | Stability AI Community License | conditional | 6144 | **ship** |
| `tone-color-vc-f16` | `tone_color_vc` | `tone-color-vc-f16.gguf` | 65,644,736 | `7dcaff0888e2cdc3` | MIT | yes | 4096 | fallback |

> `tone-color-vc-f16` 是分发方案 §2.5 的**路线 B（VC 变声）兜底权重**：只在本轮盲听评测判定 `moss_tts_nano` 中文克隆不达标时才需要（届时分发上要算**两个**权重）。
> **它的许可全文就在权重同目录**（`Tone-Color-VC-GGUF/LICENSE`，MIT，1,057 B，`Copyright 2024 MyShell.ai`）⇒ **不用自备**（§2.4）。
> **`minVramMiB: 4096` 是按配音档填的推断值，未实测**（只有 `moss_tts_nano` 实测过）。

> **字节数与 sha256 的来源**：ModelScope `audio-cpp/audio.cpp-gguf` 的 `repo/files` 接口（`Sha256` 字段 = 文件真实 sha256），并与 HF 的 `lfs.oid` 逐个比对一致；字节数与主理人已复核的实测值一致。
> **不在这张表里的候选**（`breeze_tts` / `fish_audio` / `higgs_audio_tts` / `voxtral_tts` / `zipvoice` / `magpie_tts` / `moss_tts_local` / `vevo2` / `seed_vc` / `rvc`）**故意不进清单** —— 理由见 §2.5，**不进清单是为了下载器不会误取非商用权重**。

---

## 8. 需要业务方 / 法务拍板的条目

| # | 事项 | 本文的事实 | 待拍板的人 | 建议 |
|---|---|---|---|---|
| **J1** | **MOSS-TTS-Nano 的 HF 仓 LICENSE 未发布**（README 明写「未发布即不可再分发」） | 已核对（§2.1） | **法务 + 上游沟通** | ① 在发版前让上游在 HF 仓发布 LICENSE；② 或改用「自有源只下发给内部/已获授权用户」的受限分发。**在此之前不得对外再分发** |
| **J2** | **`index_tts2` 的营收/用户量门槛**（MAU > 1 亿 或 年收入 > 10 亿人民币） | 已核对条款（§2.1） | **业务方**（提供体量口径）+ **法务** | 若体量不触线 ⇒ 可作「进阶/情感」可选项；**默认仍是 `moss_tts_nano`** |
| **J3** | **`stable_audio` 的商业注册与营收门槛**（年营收 > USD 1,000,000 许可终止） | 已核对条款（§2.3） | **业务方**（营收口径）+ **法务** | ① 商业用途**必须**去 `https://stability.ai/community-license` 注册；② 营收接近门槛时**提前**谈 enterprise，不要等终止 |
| **J4** | **「Powered by Stability AI」的落点与排期** | 义务原文已核对（§5.1）；建议落点已给（§5.3） | **产品 + 前端排期** | 按 §5.3 的「1 处必做 + 1 处加强」执行；**本轮只出建议不实现** |
| **J5** | **自有分发源域名**（≥2 个国内可达点） | 可达性已实测（§6） | **业务方** | 拿到域名后按 §7.1 做一次整串替换即可 |
| **J6** | **`sfx-weights.mjs` 的 family 识别与引擎 `--family` 对不上**（① 缺 `moss` needle；② `cosyvoice` vs `cosyvoice3`） | 已实跑验证（§7.2 F1/F2） | **开发（本轮不改）** | 补 / 改 needle（`ops-downloader` / `backend-audio` 任一）；**不要**靠改清单绕 |
| **J7** | **`moss_tts_nano` 的中文克隆音质未做盲听评测** | 本轮不涉及 | **产品 + QA** | 出包前做 10 条中文克隆盲听（`AI-AUDIO-DISTRIBUTION-PLAN.md` R1，本轮未变） |
| **J8** | ~~VC 兜底路线（路线 B）的 `tone-color-vc-f16.gguf` 未进清单~~ | **已解决**：字节数与 sha256 已从 ModelScope/HF 元信息取得（**只读元信息，未下载**）⇒ **已进清单**（`status: fallback`）；许可 = MIT（Yes），**许可全文随权重同目录**，不用自备 | ——（已闭合） |
| **J9** | **VC 家族的 needle 全缺**（`tone_color_vc` / `seed_vc` / `vevo2` / `rvc` 四条都不认识） | 已实跑验证（§7.2 F3） | **开发** | 补 needle；**只报不改** |

---

## 9. 遗留风险（如实写）

| # | 风险 | 影响 | 级别 |
|---|---|---|---|
| **LR1** | **本文不是法律意见**。所有「商用结论」都是对许可文本的工程侧转述 | 法务可能给出不同结论 | **高（流程性）** |
| **LR2** | **MOSS-TTS-Nano 的 HF 仓 LICENSE 未发布** —— 上游随时可能删改 README 或改许可 | 权重可能突然不可再分发 | **高（发布阻断）** |
| **LR3** | **`stable_audio` 的 HF 原仓是 gated**（实测 401），许可三件套取不到 | 运行时无法自动取许可 ⇒ 必须自备 | 中（已由 §4.3 方案覆盖） |
| **LR4** | **ModelScope 与 hf-mirror 的 sha256 只在本轮核对过 7 个文件的目录清单**，未做全量「两源逐字节比对」 | 源上文件被替换时下载器校验会失败（这是**预期行为**，不是 bug） | 中 |
| **LR5** | **`cosyvoice3` / `qwen3_tts` 的显存需求未实测**（只有 `moss_tts_nano` 实测过） | 最低机型门槛表里这两个是推断值 | 中 |
| **LR6** | **许可文本的取回地址用的是 `api.github.com` 的 contents 接口**（因为 `raw.githubusercontent.com` 本机不可达） | 该接口有速率限制；下载器批量取回时要限速 | 低 |
| **LR7** | **`moss_tts_nano` 之外没有对任何候选做「自带的许可文件与上游是否一致」的逐字比对** | 若上游改许可版本，本文的自备全文会过时 | 低（建议发版前重取一次） |

---

## 10. 取证方式说明

| 用途 | 方式 |
|---|---|
| 许可总表 | `api.github.com/repos/0xShug0/audio.cpp/contents/docs/model_licenses.md`（`Accept: application/vnd.github.raw`），36,436 B；按 family 名筛出 14 行 |
| 各 HF 仓的许可元数据 | `hf-mirror.com/api/models/<repo>` 的 `cardData.license` + `siblings`（**siblings 全量**核对是否有 LICENSE 文件） |
| 许可全文 | `api.github.com/repos/<repo>/contents/LICENSE`（`Accept: application/vnd.github.raw`）；HF 侧 `hf-mirror.com/<repo>/raw/main/<file>` |
| MOSS README 原文 | `hf-mirror.com/OpenMOSS-Team/MOSS-TTS-Nano-100M/raw/main/README.md`（11,072 B），第 213–215 行为 License 段 |
| Stability AI 条款 | `https://stability.ai/professional-membership-agreement` 公开页 + `huggingface.co/ByteDance/Hyper-SD/blob/main/LICENSE.md` 的同款正文交叉核对 |
| 权重字节数与 sha256 | ModelScope `api/v1/models/audio-cpp/audio.cpp-gguf/repo/files?Revision=master&Root=<dir>` 的 `Size` / `Sha256`；与 HF `api/models/audio-cpp/audio.cpp-gguf/tree/main/<dir>` 的 `lfs.oid` 比对一致 |
| 可达性 | `curl -sI -w "%{http_code} %{time_total}"`，`huggingface.co` / `hf-mirror.com` / `www.modelscope.cn` / `api.github.com` / `raw.githubusercontent.com` / 两个 CDN 各测一次 |
| Range 支持 | `curl -sL -r 0-99` → 实测 ModelScope 与 hf-mirror 都回 **206** + `accept-ranges: bytes` |
| family 识别 | `node -e "import('./studio/server/sfx-weights.mjs')"` 实跑 `familyOf()`，7 条路径逐条验证（§7.2） |

**本轮未做的事**：未修改任何**前端/后端业务代码**（只新增 `docs\AI-AUDIO-LICENSES.md` 与 `packages\openfilm\studio\server\weights-manifest.json`）；未下载任何 5 GB 级权重；未改 `sfx-weights.mjs` / `local-weights.mjs` / `release.mjs` / `THIRD_PARTY_NOTICES.md`；未启动正式构建/重建；未触碰 `apps\desktop\.release\out\`；未删除或改写 `~\.openfilm\`、`~\.hhai-studio\` 里的任何用户数据；**未写死任何自有源域名**。
