# 音频域四大类 · 方案定稿与选型裁定（2026-11-17）

> **本文是这条线的定稿与选型裁定**，由架构师出、Chief 统一校准后下发。
> 全部结论基于对 `D:\HHAiStudio`（当前工程）、`F:\HHAiAudio`（旧项目，只读）、`F:\HHAiAudio\deps\audio.cpp`（引擎，只读）的**实际读取**，以及**本机实跑引擎**的实验记录（§3，命令与输出摘要见 `docs\AI-AUDIO-CUTOUT-PORT-PLAN.md` §5）。
> 引用一律给 `文件:行号`；未实测的一律标「未实测」，不推测。
> **口径约束**：口径③（设置界面可见的 `openfilm.dev` 真实地址、内部 `openfilm-*` 标识符）**有意保留**，本文不建议改名；「模型文件从哪个域名下载」是分发问题，另行处理（§6.4）。
> **阶段 2「服务解耦」已暂缓不立项**，本文不涉及账号与服务自建；**不建议任何需要 API key 的云服务替代本地能力**（对外口径：离线、免费、无需 key）。
> **本轮未改任何源码与配置、未下载 5GB 级权重、未触发正式构建/重建**，正式包指纹 `EF99E4A3…EDC14D` 未变。

---

## 0. 四项裁定速览

| 裁定 | 结论 |
|---|---|
| **① 引擎选型** | **四大类统一走 audio.cpp（`audiocpp_cli`），同一 spawn 出口、同一护栏、无 Python 依赖。** TTS/克隆用引擎内置的 `index_tts2` 加载器。**IndexTTS2 的 Python `server.py` 不作主路径**（16.2 GiB 分发 + 185 s 首条 + 独立端口 + 另一套契约），仅保留为「用户已有整合包」的兜底路径。⚠️ 但有一处必须先解决：本机那份整合包的权重布局 **audiocpp 用不了**（§2.2） |
| **② TTS/克隆模型选型** | **主选 `moss_tts_nano`（1 亿参数、19 语种含 zh、GGUF、克隆质量与体量平衡）**；**备选 `index_tts2`（中文 + 情感控制最强，但权重 8.26 GiB 且许可有商业门槛）**；第三候选 `zipvoice`。⚠️ **四个候选的权重许可在本机全部未确认**（130 个 spec 无一含 `license` 字段），**选型拍板前必须逐个查 HF 仓库页**，这是发布硬前置（§2.4） |
| **③ 音乐三能力** | **复刻 = ① 原生支持**（ACE-Step `cover`/`cover-nofsq`，实跑成功）；**续写 = ② 只支持部分**（引擎无「保留原音频+物理续接」语义，必须应用层拼接）；**转风格 = ② 只支持部分**（风格靠文本描述 + `cover`/`repaint`，引擎无独立风格参考入口）。唯一实测到**保真局部编辑**的是 `repaint`（未重绘区差异 0.66%） |
| **④ 信息架构与契约** | 草案**基本可用**，但有 4 处必须修正（§4.1）：素材库页签**实为 13 个不是 12**；`folder`/`verb`/`prompt` 的必填语义要保留；音色库落 `~/.hhai-studio/voices/`（**不是**项目 assets，音色是跨项目资产）；克隆样本/续写/转风格的参数硬约束必须写进契约（§4.3），否则前后端各猜各的 |

**最需要业务方拍板的一件事**：**「续写」的产品语义到底是什么** —— 是「上传一段前奏，让引擎补成完整一首」（`complete` 直接可做），还是「保留原音频，在它结尾物理接上新的段落」（引擎不支持，必须应用层拼接 + 音画对齐取舍）。这两条的产品形态、耗时、验收完全不同（§3.3）。

---

## 1. 四大类的现状盘点（不沿用旧稿的过时结论）

> 旧稿 `docs\PHASE2-SFX-AUDIO-PLAN.md` 与 `docs\tasks\T2-local-sfx-library-and-ai-audio.md` 的「未做」结论**已过时**：服务端 sfx/music runner、UI 面板、权重发现**都已落地**。以下为实读现状。

| 能力 | 现状 | 证据 |
|---|---|---|
| 本地模型清单 | **5 个模型、4 个 kind**（asr×2 / cutout×1 / music×1 / sfx×1） | `studio\server\local-models.mjs:35-41`（`ABOUT`）、`studio\server\providers\local.mjs:21-26`（`ALL`） |
| 音乐模型 | `ace-step-1.5-turbo` → family `ace_step` | `src\local-run.mjs:18`（`FAMILY` 映射） |
| 音效模型 | `stable-audio-3-small-sfx` → family `stable_audio` | 同上 |
| **TTS / 克隆 / 音色复刻** | **完全没有**：`local-run.mjs:37-60` 只分发 `asr`/`cutout`/`sfx`/`music` 四个 argv 分支；`ALL` 里没有 tts/clon 条目 | `src\local-run.mjs:37-60`、`providers\local.mjs:21-26` |
| 引擎调用形状 | `--task gen --family <f> --model <abs.gguf> --backend <cuda\|vulkan> --text <prompt> --out <f> --out-format pcm16 --metrics [--duration-seconds] [--num-inference-steps] [--seed] [--lyrics] [--task-route text2music] [--request-option style=]` | `src\local-audio.mjs:81-93` |
| ⚠️ **ace_step 的 route 被写死** | `if (o.family === 'ace_step') args.push('--task-route', 'text2music');` ⇒ **复刻/续写/转风格在当前工程代码层就不可达**，不是「引擎不支持」 | `src\local-audio.mjs:92` |
| 权重发现 | env `HHAI_SFX_WEIGHTS` → prefs `sfxWeightRoots`（`~/.hhai-studio/prefs.json`）→ **写死默认** `F:\HHAiAudio\HHSFXMX`、`F:\HHAiAudio\deps\audio.cpp\gguf` | `src\local-weights.mjs:19-31`、`:41-48`、`:55-59` |
| 引擎发现 | env `HHAI_AUDIOCPP_DIR` → 默认 `...\deps\audio.cpp\cuda12.4`（CUDA 在前）、`...\deps\audio.cpp` → PATH；backend 由同目录是否有 CUDA 库决定 | `src\local-weights.mjs:66-86` |
| 权重扫描 | 深 ≤ 8、只 `.gguf`、跳隐藏/符号链接/`node_modules,__pycache__,site-packages,venv`；family needle 表 | `studio\server\sfx-weights.mjs:16-22`、`:28-41`、`:64-93` |
| 缺权重语义 | HTTP **400**，文案含 `HHAI_SFX_WEIGHTS` | `src\local-audio.mjs:76` → `studio\server\local-models.mjs:74-81` |
| 缺引擎 / 引擎崩溃 | HTTP **500**；崩溃码 `0xC0000005` → 文案「换用 CUDA 版引擎，或改用别的模型家族」 | `src\local-audio.mjs:17-19`、`:74`、`:97` |
| 现有生成契约 | `POST /api/local-models/generate`：body `{folder(必填), verb:'sfx'\|'music', prompt(必填非空), out?, seconds?, model?, seed?, lyrics?, style?, steps?}`；响应 `{ok:true, path, saved?, text}` | `studio\server\local-models.mjs:89-126`（`:94` folder、`:92` verb、`:96` prompt、`:97` out、`:99-100` seconds、`:102-111` 条件透传、`:124` saved、`:125` 响应） |
| 产物落点 | `assets/audio/{sfx,music}/<name>.wav` + `saved/generated/<name>.wav`（进「我的生成」） | `studio\server\local-models.mjs:118-124`、`providers\common.mjs:124-128` |
| 前端面板 | `AiGeneratePanel.tsx`（16,120 B）：单面板双 verb，参数 prompt/seconds/lyrics/style/seed/steps/模型下拉；**无拖拽上传、无文件上传、无 verb 选择控件**；进度是**按耗时推阶段的文案**不是进度条；可取消 | `studio\ui\src\components\library\sfx\AiGeneratePanel.tsx:50`、`:192-241`、`:46`、`:133`、`:253` |
| ⚠️ **模型未安装时的行为** | 面板不隐藏，顶部提示「去设置」（`:106`、`:243-248`），但**生成按钮不因缺模型而禁用**（`:258` 只校验 prompt/folder）→ 点了才由服务端报 400/500 | `AiGeneratePanel.tsx:258` |
| 素材库页签 | `CATEGORIES` **实为 13 个**：`media, skill, template, captions, voice, sound, sfx, music, text, sticker, filter, effect, transition` | `studio\ui\src\components\library\LibraryDrawer.tsx:43`、渲染 `:445-457` |
| 音乐空态入口 | 在 music 页签的空态里 | `LibraryDrawer.tsx:604-624` |
| 通用拖拽上传组件 | **不存在**。可复用的只有 `lib\resource-drag.ts:190` 的 `isComputerFileDrag`、以及 `MediaPool.tsx:799/856/917`、`CanvasView.tsx:1032-1051`、`Timeline.tsx:2444-2452` 的拖入范式 | 同左 |
| 音色相关既有路由 | 只有 `GET /api/library/voices`（读素材库的云端音色，`:250-254`），**没有本地音色库** | `studio\server\library.mjs:250-254`、`server.mjs:463` |

---

## 2. 裁定 ① · 引擎选型：四大类统一走 audio.cpp

### 2.1 两条路的实测对比

| 维度 | **A. audio.cpp（`audiocpp_cli`）** | B. IndexTTS2 `server.py`（Python） |
|---|---|---|
| 进程模型 | 与音乐/音效**同一 spawn 出口**，一文件一进程 | 独立常驻 FastAPI 服务，默认 `127.0.0.1:7860`（`server.py:115,118`） |
| 护栏 | 与现有 `local-audio.mjs` 的错误语义、取消、超时、`CRASHED` 判定**全部复用** | 另一套（队列、`/jobs`、`/tts/{id}/cancel`、SSE 事件流） |
| **分发体积** | 引擎 82 MB + CUDA DLL 约 **1.9 GB**（本机已有） | 还要 `runtime/` **7.90 GiB**（Python 3.11.9 + torch 2.8.0+cu128 + transformers 4.52.1 + librosa…） |
| 权重 | `index_tts2` 的 GGUF 或 safetensors（`mlx-community/index-tts2-mlx` 可下载） | `checkpoints/` **8.26 GiB**（本机已有） |
| 整包合计 | 权重按 GGUF 量级（远小于 8.26 GiB） | **≈ 16.2 GiB**（`使用说明.txt:28` 称「约 18 GB」） |
| **启动延迟** | 与音乐一致（一次装载；实测 ace_step 装载 + 10 s 生成共 32.9 s） | **实测首条 15 字音频 `elapsed=185.04 s`**（`logs/server.log.2026-11-03`：Light components ready in 37.47 s → main model loaded → 首条 185 s） |
| Python 依赖 | **无** | 有，且必须随包或用户自带 |
| 契约形态 | 请求字段 → CLI flag，映射表现成 | multipart + **SSE 流**（`server.py:1340-1348`），事件 `started\|queue\|load\|progress\|warn\|stopping\|stopped\|done\|error` |
| 情感控制 | `emotion_alpha`(0–1,默认1) / `emotion_vector`(8 维逗号分隔) / `use_emotion_text` / `emotion_text` / `use_random_emotion` | `emo_mode`(0–3) / `emo_weight`(默认0.65) / `vec1..vec8` / `emo_text`(≤500 字) / `use_random` —— **语义一一对应，可直接映射**（`server.py:962-991` vs `model_specs\index_tts2.json` request options） |
| 变速 | `duration_scale`（引擎内，正数缩放时长） | 独立端点 `POST /api/v1/audio/tempo`（rate 0.5–2.0，`server.py:1433-1454`） |
| 长文本 | `text_chunk_size` + `text_chunk_mode`（default/tag_aware/japanese/endline） | `max_text_tokens_per_segment`（默认 120，夹紧 20–600，`server.py:463,466-479`） |
| 许可 | 引擎 **Apache-2.0**（`deps\audio.cpp\LICENSE:1-3`，ShugoAI LLC）；权重许可见 §2.4 | 权重 **bilibili Model Use License**（`checkpoints\LICENSE.txt` / `LICENSE_ZH.txt`） |
| 致命短板 | **本机那份整合包的权重布局用不了**（见 §2.2） | 分发体积与首条延迟不可接受 |

### 2.2 必须先解决的一处：权重布局不兼容

**audiocpp 的 `index_tts2` 加载器要的布局**（`model_specs\index_tts2.json` 的 `sources[].files`）：

```
model:config.yaml
model:w2v-bert-2.0/{config.json,preprocessor_config.json}
model:bigvgan/config.json
model:qwen0.6bemo4-merge/{config.json,generation_config.json,tokenizer.json,tokenizer_config.json,vocab.json,merges.txt}
model:bpe.model（可选）
model:multilingual_zh_ja_yue_char_del.tiktoken（可选，IndexTTS2.5）
```
配套权重（safetensors 包 `index_tts2_safetensors`，下载源 `mlx-community/index-tts2-mlx`）：
`gpt.safetensors`、`s2mel.safetensors`、`feat1.safetensors`、`feat2.safetensors`、`wav2vec2bert_stats.safetensors`、`w2v-bert-2.0/model.safetensors`、`semantic_codec_model.safetensors`、`campplus.safetensors`、`bigvgan/model.safetensors`、`qwen0.6bemo4-merge/model.safetensors`

**本机整合包的实际布局**（`F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\checkpoints\`）：
`gpt.pth`(3,484,663,079 B) / `s2mel.pth`(1,202,198,223 B) / `feat1.pt` / `feat2.pt` / `hf_cache\w2v-bert-2.0\model.safetensors` / `hf_cache\bigvgan\bigvgan_generator.pt` / `hf_cache\campplus_cn_common.bin` / `hf_cache\semantic_codec_model.safetensors` / `qwen0.6bemo4-merge\model.safetensors` / `bpe.model` / `pinyin.vocab`（**全仓零引用**）

⇒ **差异有三处**：
1. `.pth`（torch pickle）vs `.safetensors` —— **格式不同，不能直接喂**；
2. `hf_cache\` **多一层目录**，而 audiocpp 要 `w2v-bert-2.0\`、`bigvgan\` **平铺在模型根**；
3. 文件名不同：`bigvgan_generator.pt` vs `bigvgan/model.safetensors`；`campplus_cn_common.bin` vs `campplus.safetensors`。

**⇒ 结论**：若走 audio.cpp 路线，**必须拿到 `index_tts2` 的 GGUF 或 safetensors 快照**（`audio-cpp/audio.cpp-gguf` 仓有 `index_tts2_q8_0`（默认）/ `f16` / `orig` 三个包；safetensors 版在 `mlx-community/index-tts2-mlx`），**不能直接复用本机那份整合包**。这是一条**必须写进采购/运维清单**的前置。

### 2.3 裁定

**四大类（AI 音乐 / AI 音效 / AI 音色复刻 / 文字转语音）统一走 audio.cpp**，理由按重要性排序：

1. **同一出口、同一护栏**：现有 `local-audio.mjs` 已经把「缺引擎/缺权重/崩溃/超时/取消/失败表达」这套护栏做好了（`:72-101`），而 `server.py` 是另一套（队列、SSE、7860 端口、独立的停服流程）。四大类再引入一套 = 两套错误语义、两套取消、两套超时、两套 UI 进度模型。
2. **体积**：Python 运行时 7.90 GiB 是硬伤，对外口径是「离线、免费、无需 key」；随包 16.2 GiB 不可能，自带则等于「用户得先装一个 16 GB 的整合包」。
3. **延迟**：实测首条 185 s vs 音乐路径 32.9 s（含装载）。
4. **无 Python 依赖**是 audio.cpp 的结构性优势（Rust/C++ + GGUF + WASM 全家桶），也是「跨平台只出三个包」的底气。
5. **官方支持度**：引擎的 `index_tts2` 加载器**有官方长文本用例**（`audiocpp_cli_longform_tts_clone_cases.json`：`index_tts2_voice_clone_longform`、`index_tts2_5_voice_clone_longform`、`index_tts2_longform_voice_clone_6000_emotion_text`（带 `emotion_alpha:0.6` + 6000 字长文本 + 2400 字情感描述）、`index_tts2_5_longform_voice_clone_6000_emotion_text`）—— **不是野生用法**。
6. 情感控制的参数语义与 IndexTTS2 官方实现**一一对应**（§2.1 对照表），**契约可以照抄 IndexTTS2 的语义**。

**保留 IndexTTS2 `server.py` 作为兜底**：面向「已经下载了那份 16 GB 整合包、且愿意跑 Python 服务」的高级用户，作为可选路径挂上，**不进默认路径**。

**代价与前置**：权重来源必须重定（§2.2），且 `index_tts2` 权重体积在本机不可知（见 §2.4）。

### 2.4 裁定 ② · TTS / 克隆模型选型

**候选实测表**（全部来自 `model_specs\<family>.json` + 官方用例）：

| 候选 | tasks | 语言 | 克隆输入 | 情感控制 | 官方用例 | 下载源 | 许可 |
|---|---|---|---|---|---|---|---|
| **`moss_tts_nano`** | tts+clone | **19 语含 zh/ja/ko**（`ar,cs,da,de,el,en,es,fa,fr,hu,it,ja,ko,pl,pt,ru,sv,tr,zh`） | `voice_ref` + **`reference_text`**（非空则必须有参考音频） | — | `moss_tts_nano_voice_clone_longform`（`model=models/MOSS-TTS-Nano-100M`） | GGUF：`audio-cpp/audio.cpp-gguf`（`moss_tts_nano_100m_q8_0` 默认） | **未确认** |
| **`index_tts2`** | tts+clone | zh,en,ja,es,ar | `voice_ref`（**不需要参考文本**） | ✅ `emotion_alpha`/`emotion_vector`/`use_emotion_text`/`emotion_text`/`use_random_emotion` | 4 例（含 6000 字 + 情感） | GGUF `audio-cpp/audio.cpp-gguf`（q8_0 默认/f16/orig）；safetensors `mlx-community/index-tts2-mlx` | **bilibili Model Use License**（见下） |
| **`zipvoice`** | tts+clone | en,zh | `voice_ref` + `reference_text`（**零样本必需**） | `speed`/`guidance_scale`/`shift` | 长文本用例 | `davidxifeng/zipvoice-gguf` | **未确认** |
| `cosyvoice3` | tts+clone | zh,en,ja,ko,de,es,fr,it,ru,yue | `reference_text` + `instruct` | `template_name` = zero_shot/cross_lingual/instruct | — | `audio-cpp/audio.cpp-gguf` | **未确认** |
| `breeze_tts` | tts+clone+**vdes** | zh,en | `reference_text` | `instruct` | — | 未声明 | **未确认** |
| `fish_audio` / `higgs_audio_tts` | tts+clone | 80+ / 100+ | `voice_ref`+`reference_text`，支持 `multi_reference_cond` | — | 各 1 例 | `audio-cpp/audio.cpp-gguf` | **未确认** |
| `magpie_tts` / `voxtral_tts` | **仅 tts（无 clone）** | 13 / 9 语 | — | — | 各 1 例 | `audio-cpp/audio.cpp-gguf` | **未确认** |
| `kitten_tts2` | tts+clone | 16 语含 zh | `reference_text` | — | — | `dignome/kitten_tts2` | 随附 LICENSE/NOTICE（条款未读） |
| `qwen3_tts` | tts | 多语 | `voice_ref`+`reference_text`+`instruct` | `instruct` | 长文本用例 | 未声明 | **未确认** |

**★ 主选：`moss_tts_nano`**
- **理由**：① 参数量最小（官方用例模型名 `MOSS-TTS-Nano-100M`）⇒ GGUF 体积应是**百 MB 量级**，是四个候选里唯一有可能做到「下载体积与体验可接受」的；② **19 语含中文**，`reference_text`（参考音频的转写文本）+ `voice_ref` 是标准的零样本克隆输入；③ 有官方长文本用例；④ 权重在 `audio-cpp/audio.cpp-gguf` 主仓里，与引擎同源。
- **风险**：① 「小模型」在**中文克隆质量与情感表现**上大概率不如 `index_tts2`；② 许可未确认；③ **体积未实测**（spec 不含体积字段，本轮未下载）——选型拍板时必须以**实际下载体积**为准。
- **降级方案**：若实测中文克隆质量不达业务线要求 → 切 `index_tts2`（见下）。

**★ 备选：`index_tts2`**
- **理由**：① **中文原生**（IndexTTS2 的 v2 就是「中文和英文」，spec 明写）；② **情感控制最强**（唯一同时有 `emotion_alpha` + 8 维 `emotion_vector` + 文本情感描述 + 随机情感的）；③ **零样本克隆不需要参考文本**（业务上少一个输入）；④ 官方用例最全（含 6000 字长文本 + 2400 字情感描述的压力用例）；⑤ 有 **IndexTTS2.5** 变体（加日/西/阿）。
- **代价与硬风险**：
  - **权重体积**：本机整合包 `checkpoints/` 合计 **8,872,344,996 B ≈ 8.26 GiB**（`gpt.pth` 3.32 GiB + `w2v-bert-2.0` 2.16 GiB + `s2mel.pth` 1.12 GiB + `qwen0.6bemo4-merge` 1.11 GiB + `bigvgan` 0.42 GiB + `semantic_codec` 0.17 GiB + `campplus` 0.03 GiB）。**GGUF 版（`index_tts2_q8_0`）的体积本机不可知**（spec 无体积字段）—— 很可能显著小于 8.26 GiB，但**必须实测**。
  - **许可（本选型最硬的一条）**：`checkpoints\LICENSE.txt` / `LICENSE_ZH.txt` = **bilibili Model Use License Agreement**，中英冲突以中文版为准（`LICENSE.txt:57`）。要点：
    - 默认可用（2.1：全球、非独占、不可转让、免费）
    - **仅当**月活 > 1 亿**或**上年收入 > 1 亿人民币时，**须另行申请商业许可**（`LICENSE.txt:18` / `LICENSE_ZH.txt:15`）—— **这正是「商业化前必须过法务」的那条线**
    - 每份副本**必须保留原始版权声明与协议全文**（3.4b）；分发衍生品须声明「非原作者背书」并对下游施加同条款（3.4a / 4.1a）
    - **不得用于改进其他 AI 模型**（3.4c，除其自身/非商用模型）
    - 高风险场景禁止（4.2：医疗诊断、自动驾驶、军事、关键基础设施、大规模生物监控、自动决策）；中国法 + 上海仲裁（6.1/6.2）
  - **布局不兼容**（§2.2）：要用 safetensors 或 GGUF 快照，**不能直接用本机整合包**。

**★ 第三候选：`zipvoice`**：`davidxifeng/zipvoice-gguf` 可下载、有 distil 版（体积小）、中英双语、`reference_text` 零样本。适合在 `moss_tts_nano` 中文克隆质量不足、而 `index_tts2` 许可/体积不可接受时的折中。

#### ⚠️ 「权重不在本机」对用户意味着什么（必须写进产品行为）

1. **本机没有任何 TTS/克隆权重**（全盘 `*.gguf` 扫描确认：只有音乐/音效/LLM 侧权重）。因此用户第一次点「AI 配音」就会命中「模型未安装」。
2. **必须先做「应用内下载」再谈功能**。现有 `local-weights.mjs` 的目录发现机制（`HHAI_SFX_WEIGHTS` / `sfxWeightRoots`）能认领外部权重，但**没有下载入口**。下载入口必须与 AI 音乐共用同一套（引擎 + 权重分项下载、校验、失败重试、进度可见）。
3. **对外口径必须改**。当前文案称「完全本机完成无需下载」；实际是「推理全在本机、不上传任何素材；但首次使用需下载模型与引擎」。建议口径：
   > 「所有生成都在你的电脑上跑，素材不出本机、不需要账号、不需要密钥。首次使用需下载一次引擎与模型，之后完全离线可用。」
4. **显卡门槛**：IndexTTS2 整合包说明书写「显存 8 GB 即可运行，显存占用约 6~8 GB」（`使用说明.txt:26-27,51`）。`moss_tts_nano`（1 亿参数）门槛应显著更低，**但必须实测**。
5. **发布前硬前置**：130 个 spec **无一含 `license` 字段**（逐文件解析确认），只有 5 个 ASR 类在 `description` 里写了许可。**最终选定的 TTS 权重的许可必须从 HF 仓库页逐个确认**，并由法务过一遍商业条款 —— 这是**上线阻断项**，不是待办。

---

## 3. 裁定 ③ · 音乐三能力的实测定论

### 3.1 实验条件（必须随结论一起交付，否则结论会被误用）

| 项 | 本轮实测条件 | 与官方用例的差异 |
|---|---|---|
| 模型 | `ace-step-1.5-turbo-**q8_0**`（5.76 GiB） | 官方用 **base** 模型 |
| 权重精度 | q8_0 | 官方 `session_options: {"ace_step.weight_type":"f32"}` |
| 步数 | 8 | 官方 `num_inference_steps` 30–50 |
| CFG | `guidance_scale=1` | 官方 `guidance_scale=7`（**spec 明写 turbo 会忽略 CFG**：`ace_step.json` 的 `guidance_scale` 说明「Ignored by turbo checkpoints」） |
| DiT 变体 | turbo（默认） | 官方 `load_options.ace_step.dit_model_path=acestep-v15-base` |
| 硬件 | RTX 2060 12 GB，CUDA 后端（`cuda12.4\audiocpp_cli.exe`） | — |

⇒ **本机条件下的编辑质量弱于官方用例条件**。正式发布前应在 base 权重 + CFG 7 条件下复测一次。

### 3.2 实测结果（一次会话跑完四条 route，22.5 s）

| 请求 | route | 墙钟 | RTF | 产物 | 与源的关系（数值级） |
|---|---|---|---|---|---|
| `cover_nofsq` | `cover-nofsq` | — | — | 1,920,044 B | 整段差异 **98.34 %** → 整段重生成 |
| `complete` | `complete` | 4466.92 ms | 0.447 | 1,920,044 B | 整段差异 **98.46 %** → 整段重生成 |
| `repaint_middle` | `repaint`（3–8 s / balanced / 0.6） | 1182.24 ms | 0.118 | 1,920,044 B | **未重绘区 0.66 % / 1.00 %，重绘区 99.94 %** → **保真局部重绘** |
| `lego_guitar` | `lego`（track_name=guitar） | 5042.72 ms | 0.504 | 1,920,044 B | 整段重生成 + 加轨 |
| `ace_step complete`（duration 20） | `complete` | 5935.33 ms | 0.297 | 3,840,044 B（**20 s**） | **前 10 s 与源差异 99.97 %** → 前段不是原音频 |
| `stable_audio init_audio`（duration 20） | `init_audio` | 1308.28 ms | 0.065 | 3,528,044 B（**20 s**） | 前 10 s 与源差异 99.89 % → 前段不是原音频 |
| `stable_audio inpaint_audio`（遮罩 5–8 s） | `inpaint_audio` | 662.47 ms | 0.066 | 1,764,044 B | 未遮罩区 meanDiff 307–598 vs 遮罩区 4589 → 整段重渲染，保真度远低于 ace_step `repaint` |

### 3.3 三能力定级

| 业务能力 | 定级 | 可落地的形态 | 不可落地的部分 |
|---|---|---|---|
| **复刻**（上传参考音频，复刻风格/音色） | **① 引擎原生支持** | `cover` / `cover-nofsq`：以参考音频为条件重生成一条新曲。强度由 `audio_cover_strength`（默认 1.0）/ `cover_noise_strength`（默认 0.0）控制 | 「原曲照搬」不存在（整段 98.34 % 差异）；**没有独立的风格参考音频入口**（`--inspect` 实测 `supports_style_condition=0`、`supports_speaker_reference=0`；`style_ref` 仅 `vevo2` 声明） |
| **续写**（从上传音频的结尾继续） | **② 只支持部分** | 两条路：<br>**(a)** 若语义是「补完整一首」→ `complete` 直接可做（实测 duration 可指定到 20 s）。<br>**(b)** 若语义是「保留原音频、物理接在后面」→ **引擎不支持，必须应用层拼接**：原音频全段 + 引擎按 `appendSeconds` 生成的新段，ffmpeg `concat` | 不能只靠引擎参数实现；**(b) 路线需要一条新的服务端逻辑**（`local-audio.mjs` 增 `appendTo`/`appendSeconds`） |
| **转风格**（同一内容换风格） | **② 只支持部分** | ① `cover` + 文本描述新风格（官方 `ace_step_cover_nofsq` 的 `text="make a bright pop cover with a new vocal tone"` 就是这个语义）；② `repaint` **局部换风格**（保真，产品上最像「转风格」） | 风格只能靠**文本** + `audio_cover_strength` 间接控制，**没有「给一段风格参考音频」的入口** |

### 3.4 契约必须写清的一个副作用

`repaint` 输出的是「**一条重渲染过的曲子**，其中 3–8 s 是新的、其余是原来的（数值上基本一致但非逐字节）」，不是「原曲 + 一段新曲拼接」。契约里**不能承诺「未修改段落与源完全一致」**。

---

## 4. 裁定 ④ · 信息架构与接口契约定稿

### 4.1 对 Chief 草案的核对结果（4 处必须修正）

| # | 草案 | 实测 | 结论 |
|---|---|---|---|
| 1 | 「素材库抽屉保留现有 **12** 个页签」 | `LibraryDrawer.tsx:43` 的 `CATEGORIES` **实为 13 个**（`media, skill, template, captions, voice, sound, sfx, music, text, sticker, filter, effect, transition`），其中 `sfx` 是新增项 | 按 **13** 落地；三个页签改主/次 tab 后总页签数不变 |
| 2 | 契约 body 里 `prompt?`/`text?` 都是可选 | 现状 `folder`（`:94`）与 `verb`（`:92`）**必填**，`prompt` 在 sfx/music 下**必填非空**（`:96`） | **必填语义必须保留**；新增的 `text` 只在 `verb='tts'` 时必填，`prompt` 只在 `verb='sfx'\|'music'` 时必填 —— 写成**条件必填**，并由服务端校验（`needed()` 已有现成写法，见 `providers\local.mjs:106`） |
| 3 | 音色库落 `~/.hhai-studio/voices/<id>/` | 与现状一致（`local-weights.mjs:41-48` 已用 `OPENFILM_HOME` / `~/.hhai-studio/prefs.json` 的机制） | ✅ 通过，但**要明确这是跨项目的用户资产**，与项目 `assets/` 分离 |
| 4 | 产物统一落项目 `assets/` 并进「我的生成」 | 现状已做（`local-models.mjs:124` `saveFile(root,path,{into:'saved/generated'})`） | ✅ 通过；四类统一走同一套落点 |

### 4.2 信息架构定稿

```
素材库抽屉（13 页签不变）
├─ 音乐   ⇒ 主 tab「AI 音乐」 + 次 tab「曲库」
│           主 tab 顶部常驻「AI 音乐」按钮（入口显性化）
│           四个模式（分段控件）：生成 / 复刻 / 续写 / 转风格
├─ 音效   ⇒ 主 tab「AI 音效」 + 次 tab「我的音效」
├─ 配音   ⇒ 主 tab「AI 配音」 + 次 tab「云端音色」（保留，Q1 暂缓期账号可用）
└─ 其余 10 个页签不变
```
- **四类共用一个拖拽上传区**（AudioDropZone）：上传音频的用途由当前模式决定 —— 复刻=参考音频、续写=源音频、转风格=参考音频、音色复刻=克隆样本。**工程内没有通用 DropZone 组件**（可复用的只有 `lib\resource-drag.ts:190` 的 `isComputerFileDrag` 与 `MediaPool.tsx:799/856/917` 的拖入范式）。
- **入口显性化（推荐方案）**：素材库「音乐」页签**顶部常驻按钮** + 空态保留同一按钮；顶栏/快捷键作为备选。理由：空态入口只有「什么都没有」时才可见，而绝大多数用户是有曲库的 —— **入口藏在空态里等于不存在**。
- **模型未安装时的按钮行为规范**（统一四类）：
  1. 按钮**禁用**（不是点了报错）；
  2. 按钮旁常驻一行说明：**缺什么、去哪下、多大、要什么显卡**；
  3. 提供**「去下载」一键跳转**到「设置 → 本地服务」；
  4. 若模型**已下载但未启用**，文案改为「已下载但未启用 → 去开启」；
  5. 绝不允许「点了 → 400 错误文案」作为首次体验。

### 4.3 服务端契约定稿

**`POST /api/local-models/generate`**（扩 `studio\server\local-models.mjs:89-126`）

请求体：

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `folder` | string | ✅（沿用 `:94`） | 项目根 |
| `verb` | `'music'\|'sfx'\|'tts'\|'clon'` | ✅（沿用 `:92`） | 四大类 |
| `mode` | `'generate'\|'clone'\|'continue'\|'style'` | 条件 | AI 音乐/配音的模式；不传按 `verb` 推导（`music`→generate，`tts`→generate，`clon`→clone） |
| `prompt` | string | `verb∈{sfx,music}` 时 ✅（沿用 `:96`） | 文本提示（音乐=风格描述，音效=声音描述） |
| `text` | string | `verb='tts'` 时 ✅ | 待合成文本 |
| `lyrics` | string | 否 | 歌词（`ace_step` 透传 `--lyrics`） |
| `style` | string | 否 | 风格描述（`ace_step` 用 `cover` 时作为「新风格」文本；`yue2` 必填，见 `local-audio.mjs:78`） |
| `referenceAudio` | string | `mode∈{clone,continue,style}` 时 ✅ | 项目内相对路径；服务端校验存在 |
| `seed` / `steps` | number | 否 | 沿用 `:102-111` 的条件透传 |
| `seconds` | number | 否 | 沿用 `:99-100`；`mode='continue'` 时语义为「**新增段的长度**」 |
| `model` | string | 否 | 沿用 `:117` |
| `out` | string | 否 | 沿用 `:97` |
| `repaint` | `{start,end,mode?,strength?}` | `mode='style'` 时可选 | `mode∈{balanced,conservative,aggressive}`（`ace_step.json`），映射到 `--repaint-start/end/mode/strength` |
| `emotion` | `{alpha?,text?,vector?,random?}` | 否 | `alpha`→`emotion_alpha`；`text`→`use_emotion_text`+`emotion_text`；`vector`→8 维 `emotion_vector`；`random`→`use_random_emotion` |
| `voiceId` | string | `verb='tts'` 时可选 | 选「我的复刻音色」；不传则用引擎预置音色 |

响应（沿用 `:125` 的 `{ok, path, saved, text}` 并扩展）：
```
{ ok:true, path, saved?, text, durationMs?, route?, warnings?: string[] }
```
`warnings` 用于回传「降级信息」，例如「引擎不支持参考音频，已按文本风格生成」。

**新增：`GET/POST/DELETE /api/voices`**（本地音色库）
```
GET    /api/voices        → { voices: [{ id, name, createdAt, durationSec, sampleRate, model, meta }] }
POST   /api/voices        → multipart: audio(样本) + name + meta → { voice }
GET    /api/voices/:id/audio → 试听（返回原始样本 wav）
DELETE /api/voices/:id
```
落盘：`~/.hhai-studio/voices/<id>/{reference.wav, meta.json}`（跨项目用户资产，与项目 `assets/` 分离）。

**新增：`POST /api/local-models/<id>/install` 的音频模型版本** —— 现有端点（`local-models.mjs:145`）只有内置模型可装；音频权重是 external（`local-models.mjs:38`、`:56-58`、`:106-111`），**需要新的「下载外部权重」端点**（下载源、校验、进度、失败重试）。

### 4.4 参数硬约束（**前后端必须一致，否则各猜各的**）

| 参数 | 定稿约束 | 依据 |
|---|---|---|
| **克隆样本：时长** | **建议 3–10 秒**；**服务端只取前 15 秒**；**≤ 20 MB** | `infer_v2.py:476`（spk 前 15 s）、`:531`（emo 前 15 s）；`server_helpers.py:221`（20 MB）；`使用说明.txt:39`；`web/app.js:634-636`「约 3~10 秒参考音频效果最好」 |
| **克隆样本：格式** | 容器限 **wav / mp3 / flac / ogg / m4a**（**仅魔数嗅探**，不看后缀）；采样率/声道/位深**不校验**（librosa 原生读取后重采样 22.05k / 16k）；**不需要参考文本**（零样本） | `server_helpers.py:224-238`；`infer_v2.py:476-478`、`:490-493`、`:531`、`:363-365`；`infer_v2.py:392-396`（签名无 `prompt_text`） |
| **克隆样本：引擎侧命名** | `voice_ref`（参考音频）+ `reference_text`（参考音频的转写文本，**部分模型非空则必需**：`moss_tts_nano`/`zipvoice`/`cosyvoice3`/`fish_audio`/`higgs_audio_tts`/`audio8_tts`/`kitten_tts2`/`qwen3_tts`）；**`index_tts2` 不需要参考文本** | 各 spec 的 `options.request`：`reference_text` 的说明与官方用例 |
| **续写：需要上传音频的尾部多少秒** | **引擎无物理续接**（§3.3）。应用层拼接方案：**取尾部 5–10 秒作为条件**（`voice_ref`/`source_audio` 语义），原音频**全段保留**在前，新段接在后面 | §3.2 的数值比对；`ace_step.json` 的 `duration_sec` 说明「Source-locked routes use source duration」 |
| **转风格：参考音频还是文本** | **两者都要**：参考音频给**内容/旋律/人声**（`cover` 路由的 `audio` 字段），风格**靠文本**（`--text`）+ `audio_cover_strength` 调节条件强度；**引擎没有风格参考音频入口** | `ace_step.json`（`audio_cover_strength`/`cover_noise_strength`）；`--inspect` 实测 `supports_style_condition=0`；`style_ref` 仅 `vevo2` 声明 |
| **文本转语音：是否需要参考音频** | **引擎侧**：`index_tts2` 支持预置音色与零样本克隆两条路（`voice_id` 或 `voice_ref`）；**旧 `server.py` 侧则必须带 `spk_audio`**（`server.py:966` 必填 File，无参考音频的纯 TTS 端点不存在） | `server.py:962-991`；`index_tts2.json` 的 `options.request` |
| **情感控制映射** | `emotion.alpha`→`emotion_alpha`(0–1,默认1)；`emotion.text`→`use_emotion_text`+`emotion_text`；`emotion.vector`(8 维)→`emotion_vector`；`emotion.random`→`use_random_emotion`。旧 server 的 `emo_mode`/`emo_weight`/`vec1..vec8`/`emo_text`/`use_random` 与之一一对应 | `index_tts2.json` request options vs `server.py:962-991` |
| **变速** | 引擎侧 `duration_scale`（正数缩放）；旧 server 侧独立端点 `POST /api/v1/audio/tempo`（rate 0.5–2.0） | `index_tts2.json`；`server.py:1433-1454` |

---

## 5. 四大类能力矩阵

| | **AI 音乐** | **AI 音效** | **AI 音色复刻** | **文字转语音** |
|---|---|---|---|---|
| 引擎 | audio.cpp `ace_step` | audio.cpp `stable_audio` | audio.cpp `index_tts2`（或 `moss_tts_nano`） | 同左 |
| 现状 | ✅ 已实现，但 route 写死 `text2music`（`local-audio.mjs:92`） | ✅ 已实现（`stable_audio`，含官方支持的 `init_audio`/`inpaint_audio` 音→音能力） | ❌ 未实现 | ❌ 未实现 |
| 支持能力 | 生成 ✅；复刻 ✅（`cover`）；转风格 ◐（`cover`+文本 / `repaint`）；续写 ◐（需应用层拼接） | 生成 ✅；音→音编辑 ✅（`audio_input_kind`）；续写 ◐（可延长但不保留原音频） | 零样本克隆 ✅（`voice_ref`，部分模型还需 `reference_text`）；情感 ◐（`index_tts2` 最强） | TTS ✅（预置音色 / 零样本）；情感 ◐；变速 ✅（`duration_scale`） |
| 需下载 | 引擎 82 MB + CUDA 1.9 GB + 权重 5.76 GiB | 引擎 + CUDA + 权重 1.57 GiB | 引擎 + CUDA + 权重（**体积未实测**；`index_tts2` 的原始权重 8.26 GiB） | 同左 |
| 显卡门槛 | 建议 ≥ 8 GB 显存独立显卡（实测 text2music RTF 2.94，峰值 commit 12.9 GB；编辑路由 RTF 0.12–0.50） | 建议 ≥ 6 GB（实测 RTF 0.065，峰值 commit 8.1 GB） | `index_tts2` 官方说明 8 GB 可运行（`使用说明.txt:26-27,51`）；1 亿参数模型预期更低，**待实测** | 同左 |
| 离线 | 权重与引擎就位后完全离线 | 同左 | 同左 | 同左 |
| 许可 | ACE-Step 许可**未确认**；引擎 Apache-2.0 | 同左 | **`index_tts2` = bilibili Model Use License**（商业门槛见 §2.4） | 同左 |
| 主要缺口 | route 参数化、拖拽上传、物理续接、入口显性化 | 同左 | 整个后端与契约 | 整个后端与契约 |

---

## 6. 分阶段落地顺序与验收标准

### 阶段 0 · 权重与许可（**发布阻断前置，运维/架构**）
- **0.1** 确认 TTS 权重选型（`moss_tts_nano` vs `index_tts2`），**实测下载体积**，查 HF 页确认许可，法务过商业条款。
  - 验收：一份《权重清单与许可结论》表：模型 | 下载源 | 实测字节 | 许可 | 商用结论 | 显卡门槛
- **0.2** 确认**自有模型下载源域名**（业务方拍板项），并把下载源做成**多镜像可配置**（`library.mjs:60` 现状是单值回退）。
  - 验收：断开自有源仍能回落成功；全部源断开时错误文案列出「试过的源」
- **0.3** 实测「AI 音乐最低门槛机型档位」。
  - 验收：一份档位表（显存/内存/是否必须独显），并据此定对外文案

### 阶段 1 · 音乐三能力落地（**不依赖 TTS，可先上**）
- **1.1** `src\local-audio.mjs:92` 解掉写死的 `text2music` → 加 `route`/`audio`/`repaint` 参数（**必须做**，否则三能力不可达）
- **1.2** `src\local-audio.mjs:72-101` 加应用层物理续接（`appendTo`/`appendSeconds` + ffmpeg concat）
- **1.3** `studio\server\providers\local.mjs:115-119` + `src\local-run.mjs:37-60` 参数透传
- **1.4** `studio\server\local-models.mjs:89-126` 契约扩展（§4.3）
- **1.5** `AiGeneratePanel.tsx` 拖拽上传区 + 模式分段控件 + 模型缺失按钮禁用
- **1.6** `LibraryDrawer.tsx:604-624` 入口显性化
- **验收（可测断言）**
  - A1 `mode='generate'` → 10 s ± 0.5 s 产物，`ffprobe` 校验
  - A2 `mode='clone'` → 产物与参考音频整段差异 > 90 %（证明是重生成而非透传）
  - A3 `mode='style'` + `repaint` → **未重绘区差异 < 3 %**、重绘区 > 90 %（分段逐样本比对）
  - A4 `mode='continue'` → 输出 = 原音频时长 + `seconds`，且**前段与原音频差异 < 1 %**
  - A5 旧调用（不传新字段）行为不变（回归）
  - A6 模型未安装时按钮为禁用态且**不发请求**

### 阶段 2 · TTS / 音色复刻（依赖阶段 0）
- **2.1** `src\local-run.mjs:37-60` 增 `tts` / `clon` argv 分支；`src\local-audio.mjs` 增 `--voice-ref` / `--reference-text` / `--task-route zero_shot_tts` / 情感参数
- **2.2** `src\local-weights.mjs:66-86` 的 `FAMILY` 映射增 tts/clon 家族；`:106-111` 的 `externalModels()` 支持 tts/clon 权重发现
- **2.3** `studio\server\local-models.mjs:35-41`（`ABOUT`）与 `providers\local.mjs:21-26`（`ALL`）增 tts/clon 条目
- **2.4** 新增 `/api/voices`（GET/POST/DELETE + 试听），落 `~/.hhai-studio/voices/<id>/`
- **2.5** `AiGeneratePanel.tsx` 扩为四类共用面板（模式分段 + 共用 AudioDropZone）
- **2.6** 「设置 → 本地服务」增：引擎下载、模型下载、权重目录、显卡检测、缺什么说清楚
- **验收（可测断言）**
  - B1 克隆样本超 20 MB / 非法容器 → **上传时**就拒（前端 + 服务端双校验），不是等生成失败
  - B2 样本 > 15 s 时**截断并在结果里标注**「已取前 15 秒」
  - B3 克隆产物存在且可试听；音色入库后 `GET /api/voices` 能列出，重启应用后仍在
  - B4 情感：`emotion.alpha=0` 与 `=1` 的产物**数值可区分**（差异 > 2 LSB 占比 > 5 %）
  - B5 无独显机器上给出明确的「显卡不满足」提示，而不是崩溃或超时

### 阶段 3 · 音色库与长期资产（可后置）
- **3.1** 音色试听、导出、删除；音色可用于 `voiceId` 直接选
- **3.2** 音色随项目打包/迁移的策略（当前音色是跨项目资产，需明确「音色不进项目」）

---

## 7. 决策表与第一步

### 7.1 决策表

| 事项 | 决定 | 理由 |
|---|---|---|
| 四大类引擎 | **统一 audio.cpp** | 同一出口同一护栏；无 Python 依赖；比 server.py 少 7.90 GiB；首条 32.9 s vs 185 s |
| IndexTTS2 `server.py` | **不作主路径，留作兜底** | 分发与延迟不可接受；仅面向已有整合包的高级用户 |
| TTS 主选 | **`moss_tts_nano`** | 1 亿参数（体积可接受）、19 语含中文、有官方长文本用例 |
| TTS 备选 | **`index_tts2`** | 中文 + 情感控制最强、零样本不需参考文本、官方用例最全；代价是权重体积与 bilibili 许可的商业门槛 |
| 音乐复刻 | **做，走 `cover`/`cover-nofsq`** | 引擎原生支持且实跑通过 |
| 音乐续写 | **做，但需应用层拼接** | 引擎无物理续接语义；必须自己拼 |
| 音乐转风格 | **做，走 `cover`+文本 与 `repaint` 局部** | 引擎无风格参考入口，风格靠文本 |
| 引擎/权重随包 | **不随包**，应用内下载 + 用户可自带 | 引擎+CUDA 1.9 GB、权重 5.76 GiB |
| 抠图模型取源 | **可配置 + 多镜像 + 自有源优先** | `library.mjs:60` 单点回退是可靠性隐患 |
| 云服务替代本地 | **不做** | 对外口径是离线、免费、无需 key |
| 阶段2 服务解耦 | **不涉及** | 已暂缓不立项 |

### 7.2 每项第一步

| # | 事项 | 第一步（具体到文件与动作） | 验收 |
|---|---|---|---|
| 1 | 权重与许可（阶段 0） | 在**不下载 5 GB 权重**的前提下，先查 `audio-cpp/audio.cpp-gguf` 与 `davidxifeng/zipvoice-gguf` 的仓库页，产出一张《TTS 候选：来源 / 许可 / 商用结论 / 显卡门槛 / 体积待实测》表，交法务过 | 表里每一行的许可都有出处链接与商用结论 |
| 2 | 音乐三能力（阶段 1.1） | 改 `packages\openfilm\src\local-audio.mjs:92`：`if (o.family === 'ace_step') args.push('--task-route','text2music')` → 改为按新增的 `o.route` 取值，并在 `:81-93` 补 `--audio` / `--repaint-*` / `--track-name` | `route='cover'` 时命令行含 `--task-route cover --audio <ref>`，产出非空 wav；`route='text2music'` 行为与今天一致 |
| 3 | 物理续接（阶段 1.2） | 在 `local-audio.mjs:72-101` 的 `generate()` 加 `appendTo`/`appendSeconds`，先生成新段再 ffmpeg `concat` | 输出 = 原 + 新，前段与原音频差异 < 1 % |
| 4 | 契约（阶段 1.4） | 在 `studio\server\local-models.mjs:89-126` 按 §4.3 扩 body，并保持 `folder`/`verb`/`prompt` 的必填语义不变 | 旧调用回归通过；新字段按条件必填校验 |
| 5 | 前端面板（阶段 1.5） | 在 `AiGeneratePanel.tsx` 加「模式分段 + 拖拽上传区」，上传区复用 `lib\resource-drag.ts:190` 的 `isComputerFileDrag`；同时把 `:258` 的按钮改成按模型就绪状态禁用 | 拖入 wav → 预览 + 用途提示；模型缺失时按钮禁用且不发请求 |
| 6 | 入口显性化（阶段 1.6） | `LibraryDrawer.tsx:604-624` 把空态按钮提升为「音乐页签顶部常驻按钮」 | 任意状态下进音乐页签都能看到入口 |
| 7 | 音色库（阶段 2.4） | 新增 `studio\server\voices.mjs`：`GET/POST/DELETE /api/voices`，落 `~/.hhai-studio/voices/<id>/{reference.wav,meta.json}`；样本校验（≤ 20 MB、容器白名单、> 15 s 截断并标注） | 克隆 → 存音色 → 重启应用后仍在 → 试听可用 |
| 8 | 权重下载与设置（阶段 2.6） | `studio\server\local-models.mjs` 增「外部权重下载」端点；`src\local-weights.mjs:30-31` 的写死默认目录改为「无默认 + 明确提示去设置」；设置页增显卡检测 | 缺权重时 UI 列出「缺什么 / 多大 / 要什么显卡 / 去下载」 |
| 9 | 模型源治理（与抠图共用） | `studio\server\library.mjs:60` 的单值回退改为**多源数组**；`src\local-models.mjs:169-186` 逐源尝试 | 断一个源仍成功；全断时报出试过的源 |

### 7.3 需要业务方拍板

1. **【最关键】「续写」的产品语义**：上传一段前奏让引擎补成完整一首（`complete` 直接可做），还是保留原音频物理接上新段（需应用层拼接）？两者的形态、耗时、验收完全不同。
2. **自有模型下载源域名**（抠图模型与 AI 权重共用一套源），以及**是否允许依赖上游域名作为回落**。
3. **AI 音乐最低门槛机型档位**（实测依据已给：编辑类 ≥ 6 GB 显存，文本生成 ≥ 8 GB）。
4. **TTS 权重许可的商业口径**：若最终选 `index_tts2`，需确认业务方月活/收入是否触及「须另行申请商业许可」的门槛（`LICENSE_ZH.txt:15`）。
5. **对外文案口径**：「完全本机完成无需下载」必须改为「推理全在本机、不上传素材；首次需下载一次引擎与模型」。

---

## 8. 取证方式说明

| 用途 | 方式 |
|---|---|
| 当前工程现状 | 逐文件精读 `packages\openfilm\src\{local-audio,local-weights,local-models,local-run,local-cutout}.mjs`、`studio\server\{local-models,library,sfx-weights}.mjs`、`studio\server\providers\local.mjs`、`studio\ui\src\components\library\{LibraryDrawer.tsx,sfx\AiGeneratePanel.tsx}`、`components\canvas\{panels.tsx,CanvasView.tsx}` |
| 引擎能力 | `audiocpp_cli.exe --help/--version/--list-loaders --json/--list-recipes/--list-pipelines/--inspect`（只读自省）；`model_specs\*.json`（**130 个 spec 全部解析**）；`tools\audiocpp_cli\*.json`（**228 例官方用例全部解析**） |
| 旧项目 TTS 底座 | `F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3\server.py`（**全文 83 KB 精读**）、`indextts\infer_v2.py`、`indextts\utils\server_helpers.py`、`indextts\cli_v2.py`、`checkpoints\LICENSE{,_ZH}.txt`、`使用说明.txt`、`start_server.bat`、`runtime/` |
| **实跑验证** | `cuda12.4\audiocpp_cli.exe` 跑：text2music ×1、四 route `--request-sequence` ×1、stable_audio 两 route ×1、ace_step complete(duration 20) ×1；产物经 ffmpeg 解 s16le **逐样本数值比对**（未重绘区/重绘区/源区间/新增区间四类） |
| 权重实况 | `Get-ChildItem F:\HHAiAudio -Recurse -Filter *.gguf` 全盘扫描 |

**未做的事**：未修改任何源码/配置/版本号；未下载任何权重；未启动正式构建/重建；未触碰 `apps\desktop\.release\out\` 下已产出的安装包。

---

# 附录 A · 中文-only 对 UX 的影响（T12 补录，2026-11-17）

> **本附录是 T12（`docs\AI-AUDIO-DISTRIBUTION-PLAN.md`）复核时补上的 T10 遗留项**，对应批次 A 简报 §5 T10 第 5 条：「**中文-only 对 UX 的影响**：逐项过一遍」。
> **不改写 §0~§8 的任何裁定**，只补这一节；补录前已备份原文为 `AUDIO-DOMAIN-PLAN-2026-11-17.md.bak-20261117-1230`。
> **范围**：只出方案，**不改前端/后端代码**。本节所有结论均来自对当前工程源码的实读。

## A.1 机制：一次构建开关，而不是逐处改文案

`studio\ui\src\i18n\locale-only.ts`（新建）导出 `LOCALE_ONLY`（由 vite `define` 注入 `__HHAI_LOCALE_ONLY__`）：

- `i18n\index.ts:82`：`languageFor()` → `if (LOCALE_ONLY) return 'zh-CN';`（系统要什么都回中文）
- `i18n\index.ts:106`：`current()` → 同上，**界面语言被强制为中文**
- `i18n\index.ts:99-101` 的注释写明：**localStorage 里旧版本留下的其它语言值不再生效**（`LANGUAGES.some(...)` 判否后回落 `system`，而 `system` 又被 `current()` 钳成中文）
- `i18n\index.ts:147`：`useSyncExternalStore` 的初值也是 `LOCALE_ONLY ? 'zh-CN' : 'en'`
- `lib\whats-new.ts:16` 单独引这个文件（**不能用 `@/i18n` 别名**，因为 `node --test` 不认别名）

⇒ **「中文-only」是构建期常量折叠**：源码里只走中文的分支被折掉，其余四个词包（en/es/ja/ko）**不进模块图**，产物里也就没有它们。

## A.2 逐项核对（六项）

| # | 项 | 现状（证据） | 中文-only 的影响 | 结论 / 动作 |
|---|---|---|---|---|
| **A-1** | **ExportCenter 导出渠道** | `lib\export-spec.ts:70-72`：`exportPresetsFor(language)` —— 中文返回**中国平台排前**（`export-spec.test.ts:111-112` 断言前 5 个是 `bilibili, douyin, kuaishou, channels, xiaohongshu`），非中文**只给非中国平台**（`:115` 断言 en/ja/ko/es 无 `china` 预设）；`ExportCenter.tsx:155` 默认预设 `language === 'zh-CN' ? 'bilibili' : 'youtube'`；`:152` `offered = exportPresetsFor(language)` | 中国平台预设成为**唯一**预设集；默认预设恒为 `bilibili`；`:155` 的三元分支变常量（可常量折叠）；`:159` 的「旧预设不在 offered 里就降级为 `custom`」这条兜底**变得更重要**（老工程存下的 `youtube` 预设仍在 offered 里，但 `tiktok` 之类**非中国**平台在中文列表里也还在 —— `:113` 明确断言「the others still offered in Chinese」） | **不受损，反而更简**：本来非中文用户就拿不到中国平台预设，这批用户不存在了。**要求**：① 中国平台预设必须保留且排在最前；② `:155` 的默认预设分支在中文-only 下**必须保留**（老工程 `raw.presets` 为空时仍要落到 `bilibili`，不能落到 `youtube`）—— **这是最容易在常量折叠时被误删的一处** |
| **A-2** | **AppMenu 分享渠道文案** | `lib\product-links.ts:14-20`：`CREATOR_CHANNELS` = `rednote` / `bilibili` / `douyin` / `instagram` / `youtube`；`AppMenu.tsx:35-36`：`chinese \|\| channel.id === 'instagram' \|\| channel.id === 'youtube'` ⇒ **中文显示全部 5 个**，非中文只有 instagram + youtube | 中文用户可见的渠道集合**更大**（多出 rednote / bilibili / douyin 三个中文平台）；`AppMenu.tsx:8` 的 `communityChannels` 与菜单文案走 `t('appMenu.*')` 五语词包 ⇒ 中文-only 后只剩中文一套 | **正向**：中文-only 的**收益**项而非代价 —— 中国创作者能直达小红书/B站/抖音。**要求**：① `CREATOR_CHANNELS` 五个渠道**一个都不能删**；② `AppMenu.tsx:36` 的 `chinese` 分支在中文-only 下恒真，**但不能因此删掉过滤表达式**（非中国平台仍要在列表里，只是顺序/显隐按语言） |
| **A-3** | **whats-new 更新说明** | `lib\whats-new.ts:26`（en）、`:142`（ja）、`:200`（ko）、`:258`（es）四处均为 `"<语言>": LOCALE_ONLY ? [] : [...]` | 四个语言的更新说明**整体置空**；只有中文一份 | **已由 `LOCALE_ONLY` 覆盖**，且是全工程唯一显式判断它的地方 ⇒ **无需额外动作**。**注意**：`:26` 的 `import { LOCALE_ONLY } from '../i18n/locale-only.ts'` 用相对路径（注释说明了原因）—— 改这块时**不能用 `@/i18n` 别名** |
| **A-4** | **FontFamilyPicker 字体分组** | `FontFamilyPicker.tsx:25-32` `SECTION_LABEL: Record<SectionId, string>`：`project` / `recent` / **`'zh-CN'`** / **`'ja-JP'`** / **`'ko-KR'`** / `latin` 六个分组，标签取 `inspector.fontGroup*` 词条 | `ja-JP` / `ko-KR` 两组**永不出现**（中文字体分组恒在）；字体菜单少两组 | ⚠️ **有一处必须先确认再动手**：`SectionId` 里的 `'zh-CN'`/`'ja-JP'`/`'ko-KR'` 到底是**按界面语言**分组，还是**按字体本身的语系**分组（西文里也装中日韩字体）。若是**后者**，中文-only 也**必须保留**这两组（用户装了日文/韩文字体仍要有入口）。判定要看 `lib\use-fonts.ts` 的 `fontMenu()` 如何用 `SECTION_LABEL` 与 `cjkFirst`（`:99`）。**本轮未改代码，留给前端分支确认** |
| **A-5** | **TextStyleSample 花字预览** | `TextStyleSample.tsx:26`：`sampleWords(lang)` → zh `花字` / ja `文字` / ko `글자` / 其余 `Aa` | 预览词恒为「花字」 | **正确**，无需动作。「花字」本身是中文特效名，中文化后反而更贴切 |
| **A-6** | **语言选择器本身** | `i18n\index.ts:82,106` 把语言钳成 `zh-CN`；`:99-101` 注释说明旧 `localStorage` 值失效 | 语言选择器**失效**，界面应隐藏该项 | 与 T02 的 **R-LOCALE-01** 一致，**由 `ops-locale` 负责**；**音频域无额外依赖**（音频域没有任何按语言分支的逻辑） |

## A.3 顺带核到的第七项：音频域自己的文案成本（正向）

| 项 | 实测 | 中文-only 的影响 |
|---|---|---|
| `aiAudio` 词条段 | 五个语言包**都有**该段：zh-CN 1,439 B / en 1,400 B / ja 1,797 B / ko 1,624 B / es 1,494 B，各 **34–38 条**词条 | 四个包不进模块图 ⇒ **音频域文案只维护中文一套** |
| 整个词包 | zh-CN 142,034 B / en 141,928 B / ja 182,579 B / ko 165,304 B / es 156,034 B，各 51 个顶层段 | 同上 |
| `AiGeneratePanel.tsx` 实际用到的键 | `aiAudio.cancel / cancelled / done / error / estimateInstant / estimateLabel / estimateSeconds / firstRun / generate / goSettings / lyrics / lyricsHint / mine / model / noFolder / noMine / noModel / prompt / promptHint / savedToMine / seconds / seed / seedHint / steps / style / styleHint / styleNeeds / title`（30 个）+ `settings.local.facts.memoryValue` | **全部只需中文** |

⇒ **这是中文-only 对音频域最实在的一处收益**：§4.4 的「参数硬约束」（克隆样本只取前 15 秒、参考文本可省略、风格靠文本描述、引擎没有风格参考入口…）**只写一遍中文**，不会五语各写一遍而**说错**。多语言时代最容易出的错就是「某一语种的提示漏了半句」，中文化后这个风险从 5 份降到 1 份。

## A.4 对音频域契约本身的影响（结论：**没有**）

| 项 | 是否受中文-only 影响 | 依据 |
|---|---|---|
| 契约字段名 `folder` / `verb` / `mode` / `prompt` / `text` / `referenceAudio` / `lyrics` / `style` / `seed` / `steps` / `seconds` / `model` / `out` / `repaint` / `emotion` / `voiceId` | **不受影响** | 它们是**英文标识符**，i18n 只管显示文案，不碰键名 |
| §4.4 的「必填 / 条件必填」语义 | **不受影响** | 校验在服务端（`providers\local.mjs` 的 `needed()`），与显示语言无关 |
| §4.3 的响应形状 `{ ok, path, saved, text, durationMs?, route?, warnings? }` | **不受影响** | 同上 |
| `warnings` 里的降级信息（如「引擎不支持参考音频，已按文本风格生成」） | **受影响**：这是**用户可见文案** | 必须用中文写清楚，且**只写一遍** |

## A.5 一条必须提醒的风险：多语言护栏失效

**以前**（五语）：漏翻一种语言会被门禁发现（`qa\stage1` 的五语一致性检查、`lib\whats-new.test.ts` 等）。**现在**（中文-only）：**中文写错就是唯一版本，没有第二双眼睛**。

⇒ 对音频域的具体建议（**只建议，不在本轮实现**）：

1. **把 §4.4 的硬约束逐字搬进中文文案，并收进契约文档校对**：克隆样本「建议 3–10 秒、只取前 15 秒、≤ 20 MB」；`reference_text` 「MOSS-TTS-Nano 不需要，zipvoice/cosyvoice3 需要」；转风格「参考音频给内容、风格靠文本」。
2. **门禁从「五语齐全」改成「中文文案逐字校对」**：音频域的所有 `aiAudio.*` 提示必须有一份人工校对清单（`AiGeneratePanel.tsx` 目前 30 个键，量可控）。
3. **`SECTION_LABEL` 的 `ja-JP` / `ko-KR` 两个分组不要在 A-4 确认前删**（见 A-4）。
4. **`ExportCenter.tsx:155` 的默认预设分支不要在常量折叠时误删**（见 A-1）。

---

**本附录的取证方式**：`studio\ui\src\i18n\{index,locale-only}.ts`、`lib\whats-new.ts`、`components\WhatsNew.tsx`、`components\export\ExportCenter.tsx`、`lib\export-spec.ts` + `lib\export-spec.test.ts`、`components\AppMenu.tsx`、`lib\product-links.ts`、`components\FontFamilyPicker.tsx`、`components\library\TextStyleSample.tsx`、`components\library\sfx\AiGeneratePanel.tsx` 逐文件实读；五个词包用脚本统计 `aiAudio` 段字节与词条数。

**本附录未做的事**：未改任何源码（**只出方案**）；未触发正式构建/重建；未触碰 `apps\desktop\.release\out\`。
