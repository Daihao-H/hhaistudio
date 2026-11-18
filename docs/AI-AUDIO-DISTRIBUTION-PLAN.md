# AI 音频分发方案 · TTS/克隆权重选型 + IndexTTS2 可移植性 + 三档分发（2026-11-17）

> **本文是 T12 的交付**：给 T10（`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`，定稿与选型裁定）补齐**许可与可达性证据**，给 T11（`docs\AI-AUDIO-CUTOUT-PORT-PLAN.md`，移植与完善方案）补齐**分发落地**，并复核两份已定稿文档。
> **本轮不改任何源码与配置、不重建正式包、不动 `apps\desktop\.release\out\`**；只新增本文与 `qa\ai-audio\check-local-audio.ps1`。
> **口径约束**：
> - **自有模型下载源域名未定** ⇒ 本文一律用占位符 `<自有源>` / `${SELF_HOST}`，**不写死任何猜测域名**；上游域名 `openfilm.dev` 是口径③有意保留的现状地址，本文只在「现状」栏出现，不把它当新方案的落点。
> - 对外口径仍是「**推理全在本机、素材不出本机、不需要账号与密钥**」；凡是需要联网的方案，都在 §5.4 写明它与「首次即完全离线」的取舍。
> - 权重与许可的**权威来源**是 audio.cpp 官方维护的两份文档（本文 §2.1），不是本机猜测。

---

## 0. 结论速览

| 议题 | 结论 | 一句话理由 |
|---|---|---|
| **TTS/克隆主选** | **`moss_tts_nano`（184.4 MiB，单文件）** | 本机**实跑通过**：TTS `RTF 0.62`、零样本克隆 `RTF 0.195`，峰值 RSS **490–535 MB**，Apache-2.0 可商用，HF + ModelScope 双源可达 |
| **TTS/克隆备选** | **`index_tts2`（3.38 GiB）** | 中文 + 情感控制最强（8 维情感向量 + 情感文本），但 **bilibili 许可有商业门槛**、体积是主选的 **18.8 倍** |
| **第三候选** | **`cosyvoice3`（2.10 GiB，Apache-2.0）** | 许可比 `index_tts2` 干净、语言覆盖广，但体积仍比主选大 11.7 倍 |
| **T10 的 `zipvoice` 应下调** | **不作为候选** | 其 spec 的 `runtime.tags = ["server","stream"]`（**不是 gguf**）、`reference_text` **必填**、status=community、**上游 model card 无 license** |
| **IndexTTS2 可移植性** | **不能随包** | `runtime` 7.90 GiB + `checkpoints` 8.26 GiB = **16.21 GiB**（现包 313.6 MB 的 **51.7 倍**）；冷启首条 **185.04 s**，只保留为「用户已有整合包」的兜底路径 |
| **抠图模型（BiRefNet Lite）** | **随包**（推荐） | **108.13 MiB**（113.38 MB），**+36%** 包体积，但换来抠图**开箱即用、完全离线**；这是全项目里性价比最高的一次随包 |
| **引擎 + 音乐/音效权重** | **不能随包** | 引擎 CUDA 解压 **1.94 GiB**（压缩包 1.42 GiB）/ Vulkan **234.7 MiB**；权重 **5.76 GiB**（音乐）+ **1.57 GiB**（音效） |
| **分发三档** | **推荐 档 B（自有源一键装）+ 档 A（自带目录）并存**；档 C（随包）只留给抠图模型 | 档 B 的前置是**必须先解决下载器的单连接问题**（§5.3 实测：单连接 5.76 GiB 要 30 小时） |
| **最低机型门槛** | **抠图无显卡要求**；**音效「建议 6 GB 独立显卡」**；**音乐文本生成「建议 8 GB 独立显卡」**；**音乐编辑类「建议 6 GB 独立显卡」**；**配音「4 GB 显存可用、4 GB 内存即可」**（实测 490 MB RSS） | TTS 侧门槛比音乐低一个档次（实测依据见 §4.4）；**对外措辞用「建议」不用「最低」，且必写「独立显卡」**（§4.5.2） |
| **拍板项①：抠图模型取源** | **随包（+108.13 MiB / +36.1%）+ 多镜像 + 自有源优先** | 详见 §4.5.1：108 MiB 的模型决定抠图能不能用，**域名一挂全体失效** —— 这是域名单点，不是功能点 |
| **拍板项②：AI 音乐最低机型门槛** | **按能力分档，不一刀切；音乐文本生成用「建议 8 GB 独立显卡」** | 详见 §4.5.2：实测机型是 RTX 2060 **12 GB**，**12 GB 是「好用」不是「能用」**；6/8 GB 两档是推断未实测（R14） |
| **AI 音乐三能力的当前接线状态** | **引擎原生支持 7 条 route（`text2music`/`complete`/`lego`/`extract`/`cover`/`cover-nofsq`/`repaint`），但产品层 `local-audio.mjs:92` 写死 `text2music`** ⇒ **复刻 / 续写 / 转风格目前走不通** | 体检脚本新增「音乐路由」一行如实反映此状态（§7.2）；**这是工程待办，不是引擎缺能力**（官方用例覆盖 7 条中的 6 条，`cover` 无用例但 `cover-nofsq` 有且实跑成功） |

---

## 1. 复核 T10 / T11：结论与证据核对

> 原则：**只补漏，不重做已实测部分**；与实测冲突的地方如实列出，**不改写已定稿的裁定**（由主理人决定）。

### 1.1 实测吻合的部分（✅ 无需改动）

| T10/T11 的结论 | 复核方式 | 结果 |
|---|---|---|
| IndexTTS2 `runtime` 7.90 GiB | `os.walk` 逐文件求和 | **8,484,733,923 B = 7.90 GiB / 43,782 files** ✅ 吻合 |
| IndexTTS2 `checkpoints` 8.26 GiB | 同上 | **8,872,344,996 B = 8.26 GiB** ✅ 吻合 |
| IndexTTS2 整包 ≈ 16.2 GiB | 同上（runtime+checkpoints+其余） | **17,409,462,889 B = 16.21 GiB / 44,133 files** ✅ 吻合 |
| 引擎 82 MB + CUDA DLL 约 1.9 GB | `cuda12.4\` 目录求和 | **2,085,588,820 B = 1.94 GiB** ✅ 吻合 |
| 本机**没有任何 TTS / 克隆权重** | 权重目录 + HF 仓库清单交叉核对 | ✅ 确认（音乐/音效/LLM 侧齐备，TTS 侧为空） |
| 抠图模型「约 114 MB」 | `library\local-models.json` 的 `birefnet-lite` 四文件 | **113,379,264 B = 108.13 MiB = 113.38 MB** ✅（T11 的 114 MB 是十进制 MB 的取整，§4.1 给出精确值） |
| `local-audio.mjs:92` 把 `ace_step` 的 route 写死 `text2music` | 重读该文件第 92 行 | ✅ 属实：`if (o.family === 'ace_step') args.push('--task-route', 'text2music');` |
| 卸载保留用户数据 | `apps\desktop\scripts\release.mjs:259` | ✅ `deleteAppDataOnUninstall: false` 属实 |
| 抠图模型取源写死单点 | `studio\server\library.mjs:60` | ✅ `libraryHost()` = `OPENFILM_LIBRARY_URL` 或 `https://openfilm.dev/library`，**单值、无镜像列表** |

### 1.2 与实测冲突 / 需要更正的部分（⚠️ 报主理人裁决）

| # | T10/T11 原话 | 本轮实测 | 性质 |
|---|---|---|---|
| **C1** | §2.4「`moss_tts_nano` … **体积未实测**（spec 不含体积字段，本轮未下载）」「选型拍板时必须以**实际下载体积**为准」 | **已实测：193,343,328 B = 184.4 MiB**，且 **GGUF 内嵌了模型 spec + `config.json` + `tokenizer_config.json` + `tokenizer.model` + `special_tokens_map.json` + `audio_tokenizer/config.json` + `audio_tokenizer/model.safetensors.index.json`（共 26 个内嵌文件）** ⇒ **单文件自包含，不需要任何旁挂文件**。引擎直接 `--model <那一个 .gguf>` 就跑通了 | **T10 的选型前提已可闭环**，建议把「体积未实测」这条风险划掉 |
| **C2** | §2.2「本机整合包的权重布局 audiocpp 用不了 … 若走 audio.cpp 路线，**必须拿到 `index_tts2` 的 GGUF 或 safetensors 快照**」 | 「不能直接复用整合包」**依然成立**（那是 `.pth`）；但**不需要额外找 safetensors 快照** —— `index-tts2-q8_0.gguf` 本身就**内嵌了扁平布局**（`w2v-bert-2.0/config.json`、`w2v-bert-2.0/preprocessor_config.json`、`bigvgan/config.json`、`qwen0.6bemo4-merge/*`、`config.yaml`、`bpe.model`），连整合包原来的 `hf_cache/` 嵌套副本也一起内嵌了 ⇒ **单文件即可加载** | **原话把「必须另找快照」说过头了**；落地动作简化成「下载那一个 GGUF」 |
| **C3** | §5 能力矩阵「ACE-Step 许可**未确认**」「`stable_audio` 同左」 | **ACE-Step = MIT**（可商用）；**stable_audio = Stability AI Community License**（**Conditional**：年营收 < USD 1M 免费，超出需企业版；需向 Stability AI 注册商用，并在产品里显示 "Powered by Stability AI"）**＋一条第三方条款**（官方表 Notes 原文：「The **Gemma text encoder** falls under the **Gemma Terms of Use**」⇒ stable_audio 内嵌的文本编码器另有一层许可） | **许可前置已闭合**，但 stable_audio 的「显示 Powered by Stability AI」是**产品侧硬要求**，需排期；**Gemma 条款要一并过法务** |
| **C4** | §2.4 把 `zipvoice` 列为「第三候选」 | 它的 spec：`runtime.tags = ["server","stream"]`（**不是 `gguf`**）、`reference_text` **required=true**、`status = "community"`；上游 `k2-fsa/ZipVoice` 的 model card **没有声明 license**（audio.cpp 官方表格记为「Not stated / 商用 Unclear」，仅 GitHub **代码** 是 Apache-2.0） | **建议下调为「不作为候选」**：`runtime=server` 与裁定①「四大类统一走 audio.cpp 同一 spawn 出口」的前提**直接冲突**（它要另起一个 server 进程，正是裁定①否决 IndexTTS2 `server.py` 的同一条理由） |
| **C5** | §2.4 表格里 `moss_tts_nano` 与 `zipvoice` 并列写「`reference_text`（零样本必需）」 | `moss_tts_nano.json` 明确：`reference_text` **`required: false`**，描述为「Transcript for reference audio; a nonempty value requires voice reference audio.」⇒ **给不给参考文本都行**，给则必须同时给参考音频 | **契约要写准**：MOSS-TTS-Nano 的零样本克隆**不需要参考文本**，比 `zipvoice`/`cosyvoice3`/`kitten_tts2` 一类少一个输入 |
| **C6** | §2.4「130 个 spec 无一含 `license` 字段 … 必须**逐个查 HF 仓库页**」 | **不必逐个翻 HF 页**：audio.cpp 官方维护 **`docs/model_licenses.md`**（130 个 family 全表，含**许可 + 商用结论 Yes/Conditional/No/Unclear + 备注**），HF 的 `audio-cpp/audio.cpp-gguf` README 也逐目录列了「Original model license」。本轮据此核了 8 个候选。⚠️ **但这张表不在分发包里**（`deps\audio.cpp\` 是二进制发行包，无 `docs\` 目录），**只在上游 GitHub 源码仓 `0xShug0/audio.cpp`**，**可核实出处见 §2.1.1**（钉提交 + blob SHA） | **前置成本大幅下降**，但**仍不能跳过法务**：audio.cpp 自己写明「The license text at the source is what counts. This page is a summary, not legal advice」 |
| **C7** | （T10 未提） | **MOSS-TTS-Nano 的一处真问题**：HF 仓库 `OpenMOSS-Team/MOSS-TTS-Nano-100M` **没有 LICENSE 文件**（`/raw/main/LICENSE` 返回 404，共 19 个文件），且 README 正文写「…please treat the repository as **not yet licensed for redistribution**」；但 GitHub `OpenMOSS/MOSS-TTS-Nano` 的 LICENSE **是 Apache-2.0**（SPDX 确认）。**⚠️ 补充：audio.cpp 官方许可总表该行记的是 Apache-2.0 / Yes / Notes 空 / Checked 2026-09-21 —— 即「汇总表」与「它所指向的源头」已经不一致**（表里指向的 HF 仓现在没有 LICENSE 文件） | **结论仍是 Apache-2.0**，但**再分发时必须自备 Apache-2.0 全文**（见 §2.4「必须随包携带的文件」）—— 这就是 T10 那句「发布硬前置」的真实落点。**这条恰好印证了官方表自己的免责声明**：「The license text at the source is what counts」⇒ **汇总表不能当依据，必须回到源头** |
| **C8** | T11 §4.2 方案 B「**+114 MB**（313.6 MB → 约 428 MB，**+36%**）」 | 精确值：**+113,379,264 B = 108.13 MiB = 113.38 MB** ⇒ 313.6 MB → 约 **427.0 MB**，**+36.1%** | 数字吻合，仅取整口径不同 |
| **C9** | （T10/T11 均未提） | **本机 `huggingface.co` 不可达**（API 探测 10 s 超时，http=000）；**`hf-mirror.com` 可达**（200，1.08 s）；**`www.modelscope.cn` 可达**（200，2.04 s）；**ModelScope 上有 `audio-cpp/audio.cpp-gguf` 的全量镜像**（含 `MOSS-TTS-Nano-100M-GGUF/` 两个文件，字节数与 HF 完全一致） | **新增事实，直接决定分发设计**：国内用户不能只依赖 huggingface.co |
| **C10** | （T10/T11 均未提） | **`vevo2` 整族不可商用**（`RMSnow/Vevo2` = **CC-BY-NC-ND-4.0**，audio.cpp 官方许可表）。而 T10 §3.3 说「`style_ref` 仅 `vevo2` 声明」—— **CLI 的 `--batch-audio-role` 确实有 `style_ref` 这个角色**，但唯一声明支持它的加载器不能商用 | **T10 §3.3 的结论不变、原因更完整**：商用路径上确实没有可用的风格参考入口 —— 不是「引擎没有」，而是「有的那个不能商用」。详见 `docs\AI-AUDIO-CUTOUT-PORT-PLAN.md` 附录 B §B.5 |
| **C11** | 批次 A 简报 §2.7：「官方范例 `audiocpp_cli_longform_music_gen_cases.json` 里 `ace_step` **只有 text2music**」 | **该文件属实**（实测只有 2 例，`ace_step` 那例确为 text2music）；**但编辑路由的官方用例在另一个文件** `audiocpp_cli_path_cases.json`，`ace_step` 共 **7 例**：`text2music`×2 + **`complete` / `lego` / `extract` / `cover-nofsq` / `repaint`**（`extract` 那例的用例 id 是 `ace_step_extract_vocals`，**路由名是 `extract`**） | **根因表述要改**：不是「没人写过这个用例」，而是**用例写在「路径测试」文件里（228 例中 path 类 191 例），工程侧只按「生成」用例去找**。⇒ **阶段 1 的接线比「从零发明用法」轻**：照 `path_cases` 的 `requests` 形状抄即可（T11 §5.4 实跑就是照它构造的） |
| **C12** | （T10 §2.4 候选表未含） | 引擎 `clon` 族共 **36 个加载器**，含 T10 表里没有的 **`voxcpm1` / `voxcpm2`（`openbmb/VoxCPM`，Apache-2.0，**可商用**，`voxcpm2-q8_0.gguf` = 2,955,007,488 B / 2.75 GiB，中文原生 + 克隆）**、`xtts_v2`、`plapre` 等 | **不推翻 T10 的主选**（`moss_tts_nano` 184.4 MiB 仍是最小），但 **`voxcpm2` 是「中文克隆质量更强、许可同样干净」的候选**，应在盲听评测（R1）里**一并作为对照**加入 |

### 1.3 补录：T10 / T11 的两处遗留项已补（附录）

| 遗留项 | 批次 A 简报出处 | 补录位置 | 内容 |
|---|---|---|---|
| **中文-only 对 UX 的影响** | §5 T10 第 5 条 | **`docs\AUDIO-DOMAIN-PLAN-2026-11-17.md` 附录 A**（§A.1–§A.5） | 逐项过 `ExportCenter` 导出渠道 / `AppMenu` 分享渠道 / `whats-new` / `FontFamilyPicker` / `TextStyleSample` / 语言选择器 **六项**，每项给「现状证据 + 中文-only 的影响 + 结论/动作」；另附**音频域文案成本**（`aiAudio` 词条段 1.4–1.8 KB × 5 包 ⇒ 中文-only 后只维护一套）与**「多语言护栏失效」的风险** |
| **`vc` / `s2s` / `sep` 能否为复刻/转风格提供替代路径** | §5 T11 第 4 条 | **`docs\AI-AUDIO-CUTOUT-PORT-PLAN.md` 附录 B**（§B.1–§B.6） | `vc`=**7 个加载器、全部 `runtime=gguf`** ⇒ **能为音色复刻提供替代路径**（引擎内置 recipe `any-tts` = 任意 TTS + Tone Color VC 搬音色；权重只要 **62.6 MiB**）；`s2s`=**12 个加载器**但语义是「语音进语音出」⇒ **不能**；`sep`=**6 个加载器** ⇒ **不是**复刻路径，但是**复刻/转风格的前处理**（先抽人声再 `cover`，质量更好） |

> 两处附录均**只增不改**：补录前已备份原文为 `*.bak-20261117-1230`（字节级一致，已核对）。

### 1.4 一处必须提醒的口径风险

T10 §5 与 T11 §7.2 的「需下载」列里，AI 音乐/音效的**权重体积只写了本机那一份 GGUF**（5.76 GiB / 1.57 GiB）。但 audio.cpp 官方 GGUF 仓里**同一模型还有别的量化档**（`ace-step-1.5-turbo-bf16.gguf` = 10,090,406,336 B = 9.40 GiB，`stable-audio-3-small-sfx-f16.gguf` = 2,358,472,992 B = 2.20 GiB），**分发时必须显式钉死一个档位**，否则用户下到 9.40 GiB 就与「5.76 GiB」的口径不符。本文 §5.2 的清单已把档位钉死。

---

## 2. TTS / 克隆权重选型（补齐许可与可达性证据）

### 2.1 权威来源（先说清楚「谁说了算」）

| 来源 | 地址 | 作用 |
|---|---|---|
| **audio.cpp 许可总表** | `https://github.com/0xShug0/audio.cpp/blob/main/docs/model_licenses.md` | 130 个 family 的「原始权重出处 / 许可 / **是否可商用** / 备注 / 核对日期」。**本轮的一手依据** |
| **audio.cpp GGUF 仓 README** | `https://huggingface.co/audio-cpp/audio.cpp-gguf` | 每个 GGUF 目录对应的「Original model license」，与上表一致 |
| **audio.cpp GGUF 布局文档** | `https://github.com/0xShug0/audio.cpp/blob/main/docs/gguf.md` | 「新式独立 GGUF **内嵌 spec 与全部 sidecar**，可直接当 `--model` 传」 |
| **上游模型卡** | 各模型自己的 HF 仓库 | **最终以它为准**（audio.cpp 自述：这是摘要，不是法律意见） |

> 本轮获取方式：只读远端元信息（HF/ModelScope API + **HTTP Range 读 GGUF 头部 4–32 MiB** 解析 KV）+ 一次 **184.4 MiB 的小探测包**实跑。**未下载任何 5 GB 级权重。**

#### 2.1.1 许可总表的**可核实出处**（内容寻址，可逐字节验证）

> ⚠️ **这张表不在分发包里**。`F:\HHAiAudio\deps\audio.cpp\` 是**二进制发行包**（只有 exe/dll、`model_specs\`、`tools\`、`LICENSE`），**没有 `docs\` 目录**；全盘 `find` 也找不到。**它只存在于上游 GitHub 源码仓**。

| 项 | 值 |
|---|---|
| 仓库 | **`0xShug0/audio.cpp`**（★ 4.3k，LICENSE 署名 ShugoAI LLC） |
| 文件路径 | **`docs/model_licenses.md`** |
| **钉死的提交** | **`8ac02f32172e`**（2026-11-16，「feat: add tiny-voca…」—— 该文件最近一次改动） |
| **git blob SHA（内容寻址）** | **`ff9e60857671791aa97f738a35d9ada7cbd79406`**，**36,436 B** |
| 直链（钉提交） | `https://raw.githubusercontent.com/0xShug0/audio.cpp/8ac02f32172e/docs/model_licenses.md` |
| 取回接口 | `https://api.github.com/repos/0xShug0/audio.cpp/contents/docs/model_licenses.md?ref=8ac02f32172e`（`Accept: application/vnd.github.raw`） |
| **本机已校验副本** | `D:\HHAiStudio\tmp\audio.cpp_model_licenses.md`（36,436 B，LF）—— **实测 blob SHA = `ff9e6085…79406`，与上游逐字节一致** |

**验证方法（任何人都能复核，两步）**：
```bash
# ① 取原文（钉提交）
curl -s -o /tmp/ml.md https://raw.githubusercontent.com/0xShug0/audio.cpp/8ac02f32172e/docs/model_licenses.md

# ② 算 git blob 哈希（git 的对象哈希 = sha1("blob <字节数>\0" + 内容)）
python -c "import hashlib;b=open('/tmp/ml.md','rb').read();print(len(b), hashlib.sha1(b'blob %d\0'%len(b)+b).hexdigest())"
# => 36436 ff9e60857671791aa97f738a35d9ada7cbd79406   ← 与上表逐字一致
```
（也可以用 `git hash-object /tmp/ml.md` 得到同一个值。）

> 另：`docs/gguf.md` 同源同仓，blob `ed43903d9051ce41b1847f05a6b5d814ba0b973b`（23,592 B）。

#### 2.1.2 取许可全文用哪个接口（**实测复测，修正 §11.2 的表述**）

§11.2 记的是「`raw.githubusercontent.com` **HTTP 000 / 12 s 超时** ⇒ 取许可全文要走 `api.github.com`」。**本轮复测发现：两个观察都真实，真实情况是「raw 不稳定、api 稳定」**，而不是「raw 不可达」。

| 接口 | 复测结果 | 判定 |
|---|---|---|
| `https://api.github.com/repos/0xShug0/audio.cpp/contents/docs/model_licenses.md?ref=8ac02f32172e`（`Accept: application/vnd.github.raw`） | **5/5 成功**，HTTP 200 / 36,436 B，**0.57–1.76 s** | ✅ **稳定，作为依赖** |
| `https://raw.githubusercontent.com/0xShug0/audio.cpp/main/docs/model_licenses.md` | **同一台机器上，10 分钟前 4/4 成功（200 / 36,436 B / 0.83–5.59 s），随后 4/4 全部 HTTP 000**（连接失败，10–30 s 无响应） | ⚠️ **间歇性**，不可作为唯一依赖 |

⇒ **结论与建议**：
1. **ops-license 用 `api.github.com` 的设计选择是对的**（建议保留），但**理由要改成「raw 不稳定」而不是「raw 不可达」** —— 否则将来有人复测出 200 就会以为文档写错了。
2. **`api.github.com` 还有一层额外价值**：contents 接口**同时返回 blob SHA**（`ff9e60857671791aa97f738a35d9ada7cbd79406`）⇒ **拿许可全文的同时就拿到了内容寻址的校验值**，正好是合规文档要引用的东西。
3. **下载器若要取许可全文**：优先 `api.github.com`；`raw` 只当备份，且**必须配重试 + 超时**（不是当唯一路径）。

### 2.2 候选总表（**按「中文 + 零样本克隆 + 体量可控」筛**）

> 体积 = 官方推荐档（`ui.recommended_package`）的**实测字节**（HF LFS 元信息，非估算）。
> sha256 一并给出，供 §5.4 的清单直接落 `library\local-models.json`。

| 候选 | family / 状态 | 推荐档体积 | sha256 | 许可 | **商用** | 中文 & 克隆 | 显存/内存 | 官方来源 | 国内可达 | 判定 |
|---|---|---|---|---|---|---|---|---|---|---|
| **`moss_tts_nano`**<br>MOSS-TTS-Nano-100M | `supported`<br>`runtime=gguf` | **193,343,328 B<br>184.4 MiB** | `823b0de6…6dbc0abc` | **Apache-2.0** | **Yes** | zh 等 **19 语**；零样本克隆 ✅（`reference_text` **可选**） | **实测**：峰值 RSS **490 MB** / Windows commit **2.29 GiB**（TTS）、**535 MB / 2.90 GiB**（克隆） | `audio-cpp/audio.cpp-gguf`<br>`MOSS-TTS-Nano-100M-GGUF/` | ✅ HF 镜像 + ✅ **ModelScope 同仓镜像** | **★ 主选** |
| **`index_tts2`**<br>IndexTTS-2 / 2.5 | `supported`<br>`runtime=gguf` | **3,633,895,968 B<br>3.38 GiB**<br>（2.5：3,502,960,096 B / 3.26 GiB） | `a56e09f4…6714b6b2c` | **bilibili Model Use License** | **Conditional**<br>月活 > 1 亿 **或** 上年收入 > 1 亿人民币 ⇒ **须另行申请商业许可** | zh 原生；**情感控制最强**（`emotion_alpha` + 8 维 `emotion_vector` + 情感文本 + 随机）；零样本克隆**不需参考文本** | 官方说明：8 GB 显存可跑，占用 6–8 GB | 同上<br>`IndexTTS2-GGUF/` | ✅ | **★ 备选** |
| **`cosyvoice3`**<br>Fun-CosyVoice3-0.5B-2512 | `supported`<br>`runtime=gguf` | **2,257,658,336 B<br>2.10 GiB** | `d13bd731…5c983133` | **Apache-2.0** | **Yes** | zh + en/ja/ko/de/es/fr/it/ru/yue；跨语言克隆（`template_name`） | 未实测（0.5B，预期与主选同档） | 同上<br>`CosyVoice3-GGUF/` | ✅ | **第三候选**（许可比 `index_tts2` 干净） |
| `qwen3_tts` | `supported`<br>`runtime=gguf` | 0.6B：**1,991,217,728 B / 1.85 GiB**<br>1.7B：更大 | `c7d0e6c9…0cce637` | Apache-2.0 | Yes | zh + 9 语；tts+clone+design | 未实测 | 同上 | ✅ | 可列第四 |
| ~~`zipvoice`~~ | `community`<br>**`runtime=server,stream`** | 158,356,128 B / 151.0 MiB | `827c9dd7…6dea7121` | **Not stated**（model card 无 license；代码 Apache-2.0） | **Unclear** | en/zh；`reference_text` **必填** | 未实测 | `davidxifeng/zipvoice-gguf` | ⚠️ 未验证 | **不推荐**（见 §1.2 C4） |
| `kitten_tts2` | `experimental` | q4_0：2,638,763,488 B / 2.46 GiB | `bbbef132…1c0f8658` | Stellon Labs Community | **Conditional**（商用注册 + 营收/融资上限） | 16 语含 zh | 含 `cpu` tag | `dignome/kitten_tts2` | 未验证 | 不选 |
| `breeze_tts` | `supported` | q4_0：3,794,800,192 B / 3.53 GiB | `56b3cc59…eef4824b8` | BreezeBlue Research & **Non-Commercial** | **No** | zh/en | 未实测 | `audio-cpp/audio.cpp-gguf` | ✅ | **排除（非商用）** |
| `fish_audio` | `supported` | 6,316,xx / ≈ 5.88 GiB | — | Fish Audio Research | **No** | 80+ | 4B 级 | 同上 | ✅ | 排除 |
| `higgs_audio_tts` | `supported` | 5,095,xx / ≈ 4.74 GiB | — | Boson Higgs TTS 3 Research & **Non-Commercial** | **No** | 100+ | 4B 级 | 同上 | ✅ | 排除 |
| `voxtral_tts` | `supported` | ≈ 4.40 GiB | — | **CC-BY-NC-4.0** | **No** | **无中文** | 4B 级 | 同上 | ✅ | 排除 |
| `magpie_tts` | `supported` | 1,562,142,912 B / 1.45 GiB | `c762503a…68151377` | NVIDIA Open Model | Yes | zh 等 13 语，**但只有 tts、无 clone** | 357M | 同上 | ✅ | 不满足克隆 |
| `moss_tts_local` | `supported` | ≈ 6.99 GiB | — | Apache-2.0 | Yes | **34 语**含 zh，tts+clone | 大 | 同上 | ✅ | 太大，且非主选 |

### 2.3 为什么是 `moss_tts_nano`（本机实跑证据）

**实测（本机 RTX 2060 12 GB / CUDA 后端 / audio.cpp 0.9.3 `41c1f8ff`）**

```
# 纯 TTS（无参考音频）
audiocpp_cli --task tts  --family moss_tts_nano --model moss-tts-nano-100m-q8_0.gguf \
             --backend cuda --text "今天天气不错，我们出去走走吧。" --out tts-zh.wav \
             --out-format pcm16 --metrics
→ metrics.wall_ms=2129.64  rtf=0.619082  x_realtime=1.6153
  metrics.audio_duration_ms=3440  peak_rss_mb=490  peak_footprint_mb=2286
  sample_rate=48000  channels=2      （总墙钟 7.15 s，含进程起停）

# 零样本克隆（--task clon + --voice-ref，用 IndexTTS2 整合包里的参考音频）
audiocpp_cli --task clon --family moss_tts_nano --model moss-tts-nano-100m-q8_0.gguf \
             --backend cuda --voice-ref spk_275fc16ccde1ec8ba65ade7b05227d6c.wav \
             --text "这是一段零样本克隆测试，用来验证中文音色复刻。" --out clone-zh.wav \
             --out-format pcm16 --metrics
→ metrics.wall_ms=1618.74  rtf=0.19456  x_realtime=5.1398
  metrics.audio_duration_ms=8320  peak_rss_mb=535  peak_footprint_mb=2900
  sample_rate=48000  channels=2      （总墙钟 2.60 s）
```

产物校验（python `wave` 逐样本）：`tts-zh.wav` 峰值 60.2 %FS / RMS 7.3 %FS；`clone-zh.wav` 峰值 56.1 %FS / RMS 8.6 %FS ⇒ **真实有声信号，不是静音占位**。

**由此确立的四条结论**

1. **单文件自包含成立**（C1）：整个模型目录里只有那一个 `.gguf`，引擎照样跑通 —— 证明 spec 要求的 `config.json` / `tokenizer.model` / `audio_tokenizer/config.json` 全部**内嵌在 GGUF 里**。这直接决定了分发只需要传一个文件。
2. **「零样本克隆不需要参考文本」成立**（C5）：`--task clon --voice-ref <wav>` 一条命令就出活，无需 `reference_text`。
3. **延迟比 IndexTTS2 低两个数量级**：MOSS-TTS-Nano 热态 **1.6–2.1 s**，IndexTTS2 冷启 **185.04 s**、热态 3.3–45.3 s。
4. **硬件门槛比音乐低一个档次**：峰值 RSS **490 MB**、Windows commit **2.29 GiB**，而 AI 音乐文本生成的 commit 峰值是 **12.9 GB**（T11 §5.3）。

**仍需业务/法务确认的两点（不能由本轮代替）**

- **中文克隆的主观音质**：本轮只验证了「能跑、够快、显存友好、产物有声」，**没有做听感评测**。1 亿参数模型与 `index_tts2` 的中文克隆音质差距是**未验证项**（T10 §2.4 已把它列为「主选的风险①」）。**建议：出包前做一次 10 条中文克隆样本的盲听对比**（MOSS-TTS-Nano vs IndexTTS2）。
- **情感控制**：MOSS-TTS-Nano 的 spec **没有** `emotion_alpha` / `emotion_vector` / `emotion_text`（那是 `index_tts2` 独有）。若业务上「情感控制」是配音的必需项，则主选要重新讨论。

### 2.4 「必须随包携带的文件」（许可合规）

| 权重 | 必须随分发的许可文件 | 来源 | 现状 |
|---|---|---|---|
| `moss_tts_nano` | **Apache-2.0 全文** + 版权声明 | GitHub `OpenMOSS/MOSS-TTS-Nano` 的 `LICENSE`（HF 仓库**没有**该文件，见 C7） | ⚠️ **要自己带** |
| `index_tts2` | `LICENSE.txt` + `LICENSE_ZH.txt`（bilibili Model Use License，中英冲突**以中文版为准**） | ✅ **已经内嵌在 GGUF 里**（实测：`audiocpp.embedded_files.names` 含 `LICENSE.txt` / `LICENSE_ZH.txt`） | ✅ 随权重走 |
| `cosyvoice3` | Apache-2.0 全文 | 上游仓库 | ⚠️ 要自己带 |
| 引擎（audio.cpp 本体） | **Apache-2.0**（ShugoAI LLC） | `deps\audio.cpp\LICENSE:1-3` | ✅ 引擎包内已有 |
| `ace_step` | MIT | 上游 | 要自己带 |
| `stable_audio` | Stability AI Community License + **产品内显示 "Powered by Stability AI"** | 上游 | ⚠️ **产品侧硬要求**（见 C3） |

> 建议：把这一批许可文件做成 `THIRD_PARTY_NOTICES` 的一个分节，随安装包与自有源一起分发；**自有源上每个权重旁边放一份同名的 `.license.txt`**，下载器校验时一并取回。

### 2.5 兜底路径：如果 `moss_tts_nano` 的中文克隆音质不达标（R1 的对策）

**复核 T11 时补到的一条现成能力**（详见 `docs\AI-AUDIO-CUTOUT-PORT-PLAN.md` 附录 B §B.2）：

引擎有 **7 个 `vc`（变声）加载器**，且**全部是 `runtime=gguf`**（与音乐/音效/TTS 走同一 spawn 出口）；**引擎内置 recipe `any-tts` 就是「任意离线 TTS 生成 → 用 Tone Color VC 克隆参考音色」**。

⇒ **「音色复刻」其实有两条独立实现**：

| 路线 | 机制 | 依赖 | 权重 | 质量依赖 |
|---|---|---|---|---|
| **A. TTS 克隆**（`clon`） | 参考音频 → 模型直接生成 | 1 个 TTS 权重 | `moss_tts_nano` **184.4 MiB** | **完全取决于 TTS 模型**（1 亿参数，R1 未验） |
| **B. VC 变声**（`vc`） | 任意 TTS 生成中性语音 → VC 把参考音色搬过去 | 1 个 TTS + 1 个 VC | `moss_tts_nano` 184.4 + **`tone-color-vc-f16.gguf` 62.6 MiB** | **与 TTS 模型无关**；VC 侧是 OpenVoiceV2（MIT，可商用） |

⇒ **建议**：把路线 B 作为 R1 的**低成本兜底**。若盲听评测判定 `moss_tts_nano` 中文克隆不达标，**优先加一个 62.6 MiB 的 VC 权重**，而不是换成一个 3.38 GiB 的 `index_tts2`（后者还要另过 bilibili 许可的商业门槛）。
⇒ **代价要说清**：路线 B **不能凭空生成内容**，必须配一个 TTS ⇒ **分发上要算两个权重（约 247 MiB）**，不是 62.6 MiB。

---

## 3. IndexTTS2 可移植性

### 3.1 体积与结构（实测）

| 部件 | 字节 | 换算 | 文件数 | 说明 |
|---|---|---|---|---|
| `runtime\` | 8,484,733,923 | **7.90 GiB** | 43,782 | Python 3.11.9 嵌入式发行版 |
| `checkpoints\` | 8,872,344,996 | **8.26 GiB** | 32 | `.pth` 权重（本机整合包的形态） |
| `indextts\` | 36,018,232 | 34.3 MiB | 276 | Python 源码 |
| `prompts\` + `web\` + `examples\` | ≈ 11.4 MB | | 26 | 参考音频与网页 |
| **合计** | **17,409,462,889** | **16.21 GiB** | **44,133** | |

**`runtime\` 是不是便携 Python 环境？—— 是。**

```
runtime\python.exe -c "import sys; print(sys.version); print(sys.prefix); print(sys.base_prefix)"
→ 3.11.9 (tags/v3.11.9:de54cf5, Apr  2 2024) [MSC v.1938 64 bit (AMD64)]
→ sys.prefix     = <包>\runtime
→ sys.base_prefix = <包>\runtime      ← 相同 ⇒ 不是 venv，是「嵌入式发行版 + 就地 site-packages」
```

⇒ **可以整目录搬到任意路径**（`start_server.bat` 用 `%~dp0` 定位自身，`cd /d "%~dp0"` 后以相对路径起服务），**不需要安装 Python、不需要写注册表、不需要 pip**。这是它作为「用户已有整合包」兜底路径的前提，**成立**。

### 3.2 启动延迟（实测自 `logs\server.log.2026-11-03`）

| 阶段 | 实测 | 出处 |
|---|---|---|
| **冷启首条（15 字）** | **elapsed = 185.04 s** | `02:21:32 TTS job d2ad351f… done … elapsed=185.04s` |
| ├ 轻组件就绪 | **37.47 s** | `02:19:04 Light components ready in 37.47s` |
| ├ 主模型装载 | **77 s**（02:19:04 → 02:21:21） | `Loading IndexTTS2 main model on first use...` → `IndexTTS2 main model loaded.` |
| └ 实际合成（≈ 6 s 音频） | ≈ 70 s | 差值 |
| **热态（模型已装载）** | **3.32 s ~ 45.28 s** | 8 字 4.54 s / 20 字 7.89 s / 55 字 15.84 s / 26 字 17.26 s / 109 字 29.64 s / 119 字 23.61 s / 111 字 45.28 s |
| 服务本身起停 | 端口 7860，`start_server.bat` 前台运行 | `server.py:115,118` |

### 3.3 与「统一走 audio.cpp 出口」的取舍（结论）

| 维度 | IndexTTS2 `server.py` | audio.cpp `audiocpp_cli`（含 `moss_tts_nano`） |
|---|---|---|
| 分发体积 | **16.21 GiB**（运行时 7.90 + 权重 8.26） | 引擎 1.94 GiB + 权重 **0.18 GiB** |
| 首条延迟 | **185.04 s**（冷） | **2.13 s**（含装载） |
| 契约 | multipart + **SSE 事件流**（`started\|queue\|load\|progress\|warn\|stopping\|stopped\|done\|error`） | 请求字段 → CLI flag，现有 `local-audio.mjs` 一套护栏 |
| 依赖 | Python 3.11 + torch 2.8.0+cu128 + transformers 4.52.1 | 无 Python |
| 权重形态 | `.pth`（**与 audiocpp 不兼容**） | `.gguf` 单文件 |
| 情感控制 | `emo_mode`/`emo_weight`/`vec1..8`/`emo_text`/`use_random` | `emotion_alpha`/`emotion_vector`/`use_emotion_text`/`emotion_text`/`use_random_emotion`（**一一对应**） |
| 中文音色克隆质量 | 已知最强 | 1 亿参数，**待盲听评测** |

**⇒ 裁定①成立且被本轮实测加强**：主路径仍是 audio.cpp。
**⇒ IndexTTS2 `server.py` 只保留为「用户已经下载了那份整合包、且愿意跑 Python 服务」的高级用户兜底路径**，不进默认路径、**不进随包**。
**⇒ 唯一的「两套都要」场景**：用户既要 `moss_tts_nano` 的轻量，又要 `index_tts2` 的情感控制 —— 那就让用户**自己**装整合包，我们只提供「检测到整合包就提示可用」的入口（`qa\ai-audio\check-local-audio.ps1` 已经会报出它在哪、多大）。

---

## 4. 分发方案（三档）

### 4.1 抠图模型（BiRefNet Lite）—— **随包（推荐）**

| 项 | 值 |
|---|---|
| 内容 | `models/onnxruntime-web-1.31.1` 三个运行时文件（53,725 + 24,738 + 14,848,852 B）+ `models/birefnet-lite/model.onnx`（98,451,949 B） |
| 合计 | **113,379,264 B = 108.13 MiB = 113.38 MB** |
| 包体积影响 | 现装包实测 **313,600,554 B = 313.60 MB**（`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`）→ 加随包后约 **426.98 MB**，**+36.1%**（ONNX 权重本身不易压缩，故按近似 1:1 估算） |
| 依赖 | **无**（onnxruntime-web WASM，**不占显存**）、**无显卡门槛** |

**结论：随包。** 理由：
1. 它是**唯一**「小到可以随包、又完全离线、不占显卡」的模型 —— 而其它模型都随不了包。
2. 抠图是**高频、低门槛**功能；让它「先联网才能用」与「离线、免费、无需 key」的对外口径直接冲突。
3. **+36% 是全项目里最划算的一次随包**：换来抠图开箱即用、永久离线；相比之下引擎+权重动辄 +7.5 GiB。

**代价与对冲**：包变大 36% ⇒ ① 「离线安装包」做成**可选变体**（默认不含抠图模型，离线包才含）；② 或把 `whisper-small`（254.94 MiB）从随包清单里挪到按需下载（它本来就大、且与抠图无关），**净增 ≈ 108 MiB**。**这一条只是建议，落地与否由主理人拍板**（涉及打包清单，属 `ops-locale` / `desktop-dev` 的范围）。

> ⚠️ **随包 ≠ 免下载**：`local-models.mjs:53` 的 `modelBuiltIn()` 判定「文件在 `builtInRoot()` 下即视为内置、**不校验 sha256**」（`modelReady()` 的 `files.every(f => f?.startsWith(builtInRoot()))` 分支）。随包落地时**必须把 `birefnet-lite` 的 4 个文件放进 `packages\openfilm\library\models\`**，并保持 `local-models.json` 里的 `path` 完全一致，否则会被当成「需要下载」。

### 4.2 AI 音乐 / 音效的引擎 + 权重 —— **不能随包**

| 部件 | 解压后 | 压缩包（现成可用） | 能否随包 |
|---|---|---|---|
| audiocpp CUDA 版（`cuda12.4\`） | **1.94 GiB**（265 files） | `audio-v0.9.3-bin-windows-x64-cuda12.4.zip` 444.3 MiB + `audio-v0.9.3-cudart-windows-x64-cuda12.4.zip` 579.1 MiB + `audio-v0.9.3-lib-windows-x64-cuda12.4.zip` 434.4 MiB = **1.42 GiB** | ❌ |
| audiocpp Vulkan 版（`vulkan\`） | **234.7 MiB**（250 files） | `audio-v0.9.3-bin-windows-x64-vulkan.zip` 78.5 MiB + `audio-v0.9.3-lib-windows-x64-vulkan.zip` 28.5 MiB = **107.0 MiB** | ⚠️ 勉强（但本机实测 Vulkan 版**装载权重会崩** `0xC0000409`，T11 §5.1） |
| `ace-step-1.5-turbo-q8_0.gguf` | **6,185,468,096 B = 5.76 GiB** | ❌ | ❌ |
| `stable-audio-3-small-sfx-q8_0.gguf` | **1,683,576,512 B = 1.57 GiB** | ❌ | ❌ |
| `moss-tts-nano-100m-q8_0.gguf` | **193,343,328 B = 184.4 MiB** | ❌ | ❌（虽小，但同样不随包，保持「模型一律走下载器」的一致性） |
| `controlfoley-large-44k-q8_0.gguf` | 12,545,561,600 B = 11.69 GiB | ❌ | ❌（高级用户项） |

**⇒ 引擎 + 权重合计最大约 1.94 + 5.76 + 1.57 + 0.18 ≈ 9.45 GiB**，是现包（313.6 MB）的 **31 倍**。**随包在物理上不可行。**

### 4.3 三档路线

| 档 | 做法 | 首次联网 | 体积影响 | 适合谁 | 可靠性 | 工作量 |
|---|---|---|---|---|---|---|
| **档 A · 用户自带目录** | 用户自己下载权重，放到任意目录，在「设置 → 本地服务」填进去（或设 `HHAI_SFX_WEIGHTS`） | 否 | 0 | 懂行的用户、内网环境、已有整合包的用户 | **中**（靠用户自己下对版本） | **≈ 0.2 人日**（只缺一个设置页输入框 + 一个「扫这个目录」的按钮） |
| **档 B · 自有源一键装**（**推荐**） | 应用内「设置 → 本地服务 → 缺什么说清楚 → 一键下载」：引擎/权重分项下载、sha256 校验、断点续传、进度可见、失败可换镜像 | **是（一次）** | 0 | **绝大多数用户** | **高**（自有源 + 多镜像 + 校验） | **≈ 2 人日**（见 §5.3 的前置改造） |
| **档 C · 随包** | 打进安装包 | 否 | 引擎 + 权重 **+9.45 GiB** | 只可能是「完全离线/内网批量部署」 | 最高 | 不可行 |

**⇒ 推荐：档 B 为主 + 档 A 并存 + 档 C 只用于抠图模型。**
- 档 A **必须保留**，它是档 B 失败时的兜底，也是「用户已经下载过整合包」这条既有资产（`local-weights.mjs` 的目录发现机制已经能认领）的自然延续。
- 档 B 的**前置条件是 §5.3 的下载器改造**（单连接下载对 5.76 GiB 权重不可用）—— **不做这一步就上档 B，用户体验会比「缺模型」还差**。

### 4.4 最低机型门槛

> ⚠️ 本表是**能力分档的测量依据**；**对外文案的最终措辞以 §4.5.2 为准**（那里把「≥ 最低」改成「建议 + 独立显卡」，并说明为什么不能写死 6/8 GB 两档）。

| 能力 | 显存 | 内存 | 磁盘 | 依据 |
|---|---|---|---|---|
| **AI 抠图** | **无要求**（WASM，不占显存） | 2 GB | +108 MiB | T11 §7.3「抠图无显卡门槛」 |
| **AI 音效**（生成 / 音→音） | **建议 6 GB 独立显卡** | 8 GB | +1.57 GiB | 实测 RTF 0.065，峰值 commit 8.1–8.6 GB（T11 §5.3） |
| **AI 音乐**（文本生成） | **建议 8 GB 独立显卡** | 16 GB | +5.76 GiB | 实测 RTF 2.94，峰值 commit 12.9 GB（T11 §5.3） |
| **AI 音乐**（复刻/续写/转风格） | 建议 6 GB 独立显卡 | 8 GB | 同上 | 编辑路由 RTF 0.12–0.50，比文本生成快得多 |
| **AI 配音 / 音色复刻**（`moss_tts_nano`） | **4 GB 可用**（**实测 2.29 GB commit，理论上 2 GB 也能跑**；给 4 GB 是留余量） | **4 GB 即可** | +184.4 MiB | **本轮实测**：峰值 RSS 490 MB / commit 2.29 GiB（RTX 2060 12 GB 上跑，GPU 只占一小部分） |
| **AI 配音**（`index_tts2`，备选） | 8 GB（官方口径） | 16 GB | +3.38 GiB | `使用说明.txt:26-27,51`「显存 8GB 即可运行，占用约 6~8 GB」 |
| **IndexTTS2 整合包**（兜底） | 8 GB | 16 GB | +16.21 GiB | 同上 |

**⇒ 对外文案可以按能力分档说，不必一刀切。**（**已拍板**：主理人 2026-11-17 采纳「按能力分档 + 文本生成用『建议 8 GB 独立显卡』」，见 §4.5.2 与 §9 B7）

### 4.5 两条待拍板项：明确建议 + 依据

> 这两条是批次 A 简报 §7 直接交给本卡的问题。**下面给的是建议，不是罗列。**

#### 4.5.1 「抠图模型是否继续依赖上游域名下载」

**事实**

| 项 | 值 | 依据 |
|---|---|---|
| 当前取源 | `OPENFILM_LIBRARY_URL` \|\| **`https://openfilm.dev/library`**（**单值、无镜像列表**） | `packages\openfilm\studio\server\library.mjs:60` `libraryHost()` |
| 抠图模型体积 | `birefnet-lite` 四文件 = **113,379,264 B = 108.13 MiB**；另 `whisper-small` 254.94 MiB、`whisper-large-v3-turbo` 1,052.28 MiB（同一套下载器） | `packages\openfilm\library\local-models.json` |
| 下载机制 | `.part-<pid>` 临时文件 → 成功后 rename；`models/` 超时 **30 分钟**；**失败即删 `.part`、无断点续传**；sha256 不符即删 | `library.mjs:109-124`；`src\local-models.mjs:169-186` |
| 本机可达性 | `huggingface.co` **不可达**（10 s 超时）；`hf-mirror.com` ✅；`www.modelscope.cn` ✅ | 本轮实测 |

**⇒ 建议（三条，按优先级）**

1. **抠图模型改成「随包」**（`+108.13 MiB`，包体 +36.1%）。
   **依据**：它是**唯一**能随包的模型（小、无显卡门槛、纯 WASM）。继续依赖上游域名下载，等于让一个 108 MiB 的模型决定「抠图能不能用」，而那个域名一挂 —— **所有用户的抠图同时失效，而应用其余部分完全正常**。这是**域名单点**，不是功能点。**+36% 换「抠图开箱即用、永久离线」是全项目性价比最高的一次随包。**
2. **取源改多镜像 + 自有源优先**（`libraryHost()` 单值 → 数组，逐源尝试，全断时报出「试过的源」）。
   **依据**：这是 T10 §7.2 第 9 项与 T11 §3.1 C3 **共同要求**的同一件事，与音频权重**共用一次改造**。抠图随包后仍需它 —— 因为 `whisper-small`（254.94 MiB）**建议**继续按需下载（它与抠图无关、且体积大），那它就仍然受上游域名可用性影响。
3. **不许再引入新的上游域名依赖**。
   **依据**：口径③（设置界面可见 `openfilm.dev` 真实地址）**有意保留**，但那是「账号/官网地址」，**与「模型二进制从哪个域名下载」是两件事**。二者可以并存，不必互相绑定。

> **注意**：随包落地有一个坑 —— `src\local-models.mjs:53` 的 `modelBuiltIn()` 判定「文件在 `builtInRoot()` 下即视为内置、**不校验 sha256**」（`modelReady()` 的 `files.every(f => f?.startsWith(builtInRoot()))` 分支）。**随包时必须把 `birefnet-lite` 的 4 个文件原样放进 `packages\openfilm\library\models\`，且 `local-models.json` 里的 `path` 与实际路径完全一致**，否则会被当成「需要下载」而去找上游。

#### 4.5.2 「AI 音乐的最低机型门槛」

**事实（本机实测）**

| 场景 | RTF | 峰值 commit | 峰值 RSS |
|---|---|---|---|
| `ace_step` turbo **文本生成**（10 s 音乐） | **2.94**（比实时慢约 3 倍） | **12.9 GB** | 4.2 GB |
| `ace_step` **编辑路由**（complete / lego / repaint） | **0.12 – 0.50**（快于实时） | — | — |
| `stable_audio` init/inpaint | **0.065**（15× 实时） | 8.1 – 8.6 GB | — |
| `moss_tts_nano` TTS / 克隆（本轮实测） | **0.62 / 0.195** | **2.29 / 2.90 GB** | **490 / 535 MB** |
| 抠图（onnxruntime-web WASM） | — | — | 不占显存 |

**⇒ 建议（分能力分档，不要一刀切）**

| 能力 | 对外门槛 | 依据 |
|---|---|---|
| **AI 抠图** | **「无显卡要求」** | 纯 WASM，512×512，不占显存 |
| **AI 音效**（生成 / 音→音） | **「建议 6 GB 显存独立显卡」** | 实测 RTF 0.065、commit 8.1–8.6 GB ⇒ **6 GB 偏紧但可行**，是门槛最低的生成类能力 |
| **AI 音乐 · 编辑类**（复刻 / 续写 / 转风格） | **「建议 6 GB 显存独立显卡」** | 编辑路由 RTF 0.12–0.50，**比文本生成快得多**，但仍需独显 |
| **AI 音乐 · 文本生成** | **「建议 8 GB 显存独立显卡」** | 实测 RTF 2.94、commit 12.9 GB ⇒ **8 GB 是真实下限**，12 GB（RTX 2060 实测机型）体验明显更好 |
| **AI 配音 / 音色复刻** | **「4 GB 显存可用，4 GB 内存即可」** | 本轮实测 commit 2.29 GB / RSS 490 MB ⇒ **门槛比音乐低一个档次**，不该和音乐共用一句话 |

**三条配套的硬要求**

1. **必须写「独立显卡」**：AI 音乐三条路由全部实测走 **CUDA**，而抠图走 WASM。⇒ **「8 GB 显存」这句话必须带「独立显卡」四个字**，否则核显用户会以为「8 GB 共享显存」也算数，然后卡在崩溃/超时上。
2. **无独显机器必须给「明确不支持」而不是「试试看」**：现 `local-audio.mjs:97` 只在引擎崩溃（`0xC0000005`）时给「换用 CUDA 版引擎」的提示。**建议在生成前就检测后端**：本机只有 Vulkan 版引擎时，AI 音乐**直接禁用按钮**并说明「需要 NVIDIA 独显 + CUDA 版引擎」。
3. **对外话术要区分「显存」与「内存」**：实测的 12.9 GB 是 **Windows commit 峰值**（含显存映射与系统占用），不是纯显存占用。对外说「建议 8 GB 显存」是**保守且正确**的表述（实测机型是 12 GB 的 RTX 2060）；**不要**把 12.9 GB 直接写成「需要 13 GB 显存」。

> **与现有证据的一致性**：简报建议「锁定独显，现有证据 RTX 2060 12 GB」—— **本轮建议把门槛写成 8 GB 而不是 12 GB**，理由是编辑类路由实测 commit 远低于文本生成、且音效只要 6 GB；**12 GB 是「好用」不是「能用」**。**但**：本机只有 RTX 2060 一台机器，**6 GB / 8 GB 两档都是推断，未在 6 GB 或 8 GB 的卡上实测**（见 §8 R14）。

---

## 5. 复用现有模型下载器：可行，但**必须先改一处**

### 5.1 现有机制（已读，结论：骨架可直接复用）

| 能力 | 位置 | 评价 |
|---|---|---|
| 清单格式 | `packages\openfilm\library\local-models.json`：`{ models: [{ id, files: [{ path, bytes, sha256 }] }] }` | ✅ **正是我们需要的**，音频权重只要照这个格式加条目 |
| 下载落点 | `studio\server\library.mjs:63` `libraryCache()` = `OPENFILM_LIBRARY_CACHE` → `sharedHome()/library` | ✅ 跨项目共享，用户数据与项目 assets 分离 |
| 下载实现 | `library.mjs:109-124` `downloadFile()`：`fetch()` + `.part-<pid>` 临时文件 + 成功后 `rename` | ⚠️ 见 §5.3 |
| 并发去重 | `library.mjs:93-106, 130-161`：`fetching` / `filesFetching` 两张 Map | ✅ 同一个文件并发请求只下一次 |
| 校验 | `src\local-models.mjs:169-186` `fetchModel()`：逐文件算 sha256，**不符即删**并标记失败 | ✅ 可直接复用 |
| 「装好了」的标记 | `local-models.mjs:48` `okFile()` = `<id>.<digest12>.ok` | ✅ digest 由清单里的 sha256 拼出 ⇒ **清单一改，标记自动失效重装** |
| 独立进程 | `local-models.mjs:152-157` `startFetch()`：`spawn(node, [… 'fetch', id], { detached: true })` | ✅ 下载在独立进程里，**应用关了也继续下** |
| 进度 | `local-models.mjs:136-149` `modelBytesHere()`：扫 `.part-*` 文件大小 | ⚠️ 只能给出「已下多少字节」，**没有速率、没有 ETA、没有分片级进度** |
| 卸载清理 | `local-models.mjs:118-134` `removeModel()`：删已下载文件；**`external: true` 的用户自带权重永不删** | ✅ 语义正好 |
| 就绪判定 | `local-models.mjs:56-62` `modelReady()`；`studio\server\local-models.mjs:44-60` | ✅ |
| **缺模型的错误语义** | `src\local-audio.mjs:76` → HTTP 400，文案含 `HHAI_SFX_WEIGHTS` | ✅ 已有可执行文案 |

**⇒ 骨架够用。** 音频权重只要：① 在 `library\local-models.json` 里按现有格式加条目（`path` / `bytes` / `sha256`）；② 在 `local-weights.mjs:33` 的 `EXTERNAL` 里补上 tts 家族映射（`moss_tts_nano` 等）；③ `local-weights.mjs:39-50` 的 `FAMILY_OF` 补条目；④ 服务端加一个「下载外部权重」的端点（T10 §4.3 已提出）。

### 5.2 建议落地的权重清单（`local-models.json` 条目草案）

> **`path` 命名规则**：必须匹配 `library.mjs:57` 的 `SAFE_PLACE = /^[\w.-]+(?:\/[\w.-]+)*$/` ⇒ 段内只能是**字母数字下划线、点、短横**。下面这些名字全部合规（注意 `_` 在 `\w` 里）。
> **`bytes` / `sha256`**：取自 HF LFS 元信息（= 文件真实 sha256），本轮已逐个核对。

| id | path | bytes | sha256 | 档位 |
|---|---|---|---|---|
| `moss-tts-nano-100m` | `models/moss-tts-nano-100m-q8_0.gguf` | 193,343,328 | `823b0de64f01f1ee9a168356c1199be500d71ec2f769f0183b416c9e6dbc0abc` | q8_0 |
| `index-tts2` | `models/index-tts2-q8_0.gguf` | 3,633,895,968 | `a56e09f49fd39a894dfe1b065ab94884e9ed3515a92f75aff06fb6e6714b6b2c` | q8_0 |
| `cosyvoice3` | `models/cosyvoice3-q8_0.gguf` | 2,257,658,336 | `d13bd731ead92d6d514d5749d9b59ea1b3ae735569fa46978250caaf5c983133` | q8_0 |
| `ace-step-1.5-turbo` | `models/ace-step-1.5-turbo-q8_0.gguf` | 6,185,468,096 | `1f0015f81c10a1182531e6207c7aeaa060b8cad3470a2f88daa3cb74ed636e63` | q8_0（**必须钉死档位**） |
| `stable-audio-3-small-sfx` | `models/stable-audio-3-small-sfx-q8_0.gguf` | 1,683,576,512 | `bfe435d2c5841868a7025433929ee250e51e491be369a279f341221539c71841` | q8_0 |

> **本机核对**：本机 `F:\HHAiAudio\deps\audio.cpp\gguf\` 里的 `ace-step-1.5-turbo-q8_0.gguf`（6,185,468,096 B）与 `stable-audio-3-small-sfx-q8_0.gguf`（1,683,576,512 B）**字节数与上游完全一致** ⇒ 这两个 sha256 可直接用于本机校验。

### 5.3 ⚠️ 必须先改的一处：**单连接下载对大权重不可用**（本机实测）

| 方式 | 实测速度 | 下载 184.4 MiB | 下载 5.76 GiB |
|---|---|---|---|
| `curl` 单连接（`library.mjs` 现在就是这个形态：一次 `fetch` 一条流） | **≈ 56 KB/s** | **≈ 57 分钟** | **≈ 30 小时** |
| `aria2c -x16 -s16`（16 连接分片） | **2.4 MiB/s** | **1 分 20 秒** | ≈ 41 分钟 |

**⇒ 结论**：`library.mjs:109-124` 的 `downloadFile()` 用的是 Node 原生 `fetch` + 单条 `Readable.fromWeb(res.body)` 流，**没有 Range 分片、没有断点续传**（`.part-<pid>` 在 `catch` 里被 `rm` 掉，`library.mjs:119-122`），而且 `models/` 的超时是 **30 分钟**（`:111`）—— **按 56 KB/s，30 分钟只能下到约 100 MB**。**直接复用会让 5.76 GiB 的音乐权重必然超时失败。**

**最小改造建议（按优先级）**

1. **分片并发 + Range 续传**：`downloadFile()` 改成 N 路 Range 并发（每片写自己的 `.part-<pid>-<序号>`），全部成功后合并；失败时**保留分片**以便续传（这与旧 Rust 项目的做法一致：T11 §2.2「`.part` 断点续传，sha256 通过才改名」）。
   - **不做分片也要先做「保留 `.part` + Range 续传」**：只这一条，就能把「30 小时」变成「断了接着下」。
2. **超时按体积算**：别用固定 30 分钟；按 `bytes` 与实测速率给上限，或改成「**心跳超时**」（N 秒没有新字节才判死）。
3. **多镜像 + 逐源尝试**：`library.mjs:60` 的 `libraryHost()` 从**单值**改成**数组**（自有源优先 → 上游回落），`fetchLibrary()` 逐源尝试，全断时报出「试过的源」。
   - **这一条是 T10 §7.2 第 9 项与 T11 §3.1 C3 共同要求的**，与音频权重**共用同一套改造**，做一次即可。
4. **进度**：现有 `modelBytesHere()` 只能给字节数。建议再加「速率 + ETA」，否则用户看到「已下 3.2 GB / 5.8 GB」不知道还要等多久。
5. **国内源**：`hf-mirror.com` 与 `www.modelscope.cn` 本机实测可达（`huggingface.co` **不可达**，10 s 超时）⇒ 自有源至少要有 **2 个国内可达点**（自有源 + ModelScope 镜像），否则「一键下载」在大陆会失败。

> 以上是**建议**，不是本轮的实现范围；**本轮未改 `library.mjs` 一行代码**。

### 5.4 与对外口径的取舍（必须写明）

| 方案 | 与「离线」承诺的关系 |
|---|---|
| **抠图模型随包** | ✅ **不违背** —— 装完即完全离线可用 |
| 引擎 + 音乐/音效/TTS 权重走应用内下载 | ⚠️ **违背「开箱即用」**，但**不违背「推理全在本机」**：素材不出本机、不需要账号与密钥，只是**首次需要下载一次** |
| 权重不随包、且不给下载入口（现状） | ❌ **最差**：用户既下不了、又用不了，AI 音乐/音效形同虚设 |
| 建议对外口径 | 「**所有生成都在你自己的电脑上跑，素材不出本机、不需要账号、不需要密钥。首次使用需要下载一次模型与引擎（各约 1～6 GB），之后完全离线可用。**」 |

（T10 §2.4 第 3 条已经建议过这条口径，本轮**同意并保留**；这里补上「各档具体多大」的量化说法。）

---

## 6. 磁盘与清理

### 6.1 装完占多少

| 场景 | 安装包 | 应用数据（`%APPDATA%\HHAIStudio`） | 库缓存（`~\.hhai-studio\library`） | 权重（用户自选目录） | 合计 |
|---|---|---|---|---|---|
| **基础**（只有抠图） | 427.0 MB（抠图随包） | 小 | +108 MiB | 0 | **≈ 0.54 GiB** |
| **+ 配音**（`moss_tts_nano`） | 427.0 MB | 小 | +108 MiB + 184.4 MiB | 0 | **≈ 0.71 GiB** |
| **+ 引擎（CUDA）** | 427.0 MB | 小 | +292.5 MiB | 1.94 GiB | **≈ 2.92 GiB** |
| **+ 音效** | 427.0 MB | 小 | +292.5 MiB | 1.94 + 1.57 GiB | **≈ 4.49 GiB** |
| **+ 音乐（满配）** | 427.0 MB | 小 | +292.5 MiB | 1.94 + 1.57 + 5.76 GiB | **≈ 10.22 GiB** |
| （对照）IndexTTS2 整合包 | — | — | — | **+16.21 GiB** | **+26.43 GiB** |

### 6.2 卸载时留不留

- **应用数据保留**：`release.mjs:259` `deleteAppDataOnUninstall: false` ⇒ `%APPDATA%\HHAIStudio`（含 `prefs.json`、`voices/`）**保留**。
- **库缓存保留**：`~\.hhai-studio\library` 在 `OPENFILM_HOME` 下，不在 electron-builder 的 appData 目录里 ⇒ **保留**（这与「用户数据保留」一致）。
- **权重保留**：下载到库缓存的权重**保留**；**用户自带的权重永远不被删**（`local-models.mjs:119-121`：`external: true` 的只删标记、不删文件，注释原话「7 GB of theirs is not Studio's to delete」）。
- **⚠️ 唯一要提醒用户的**：卸载后**磁盘不会自动回来** —— 引擎 1.94 GiB + 权重最多 7.51 GiB 会留在盘上。**这必须写进卸载后的提示**，否则用户会以为「卸载了怎么还占 8 GB」。

### 6.3 「一键清理」的建议（**只给建议，不擅自实现**）

| # | 建议 | 落点 | 备注 |
|---|---|---|---|
| **J1** | **在「设置 → 本地服务」加一个「清理下载的模型与引擎」区**：逐项列出「已下多少、占多大、删掉会不会影响已生成的素材」，每项一个「删除」按钮 | `studio\server\local-models.mjs` 已有 `removeModel()`，**缺的是「删引擎」与「批量删」两个动作** | 复用 `removeModel()`，不要另写一套删除逻辑 |
| **J2** | **给出「清理预览」**：删之前先算一遍「能腾出多少 MB」，并明确「**不会删你的项目、素材库、音色、已生成的音频**」 | 新增一个只读的「统计」端点，复用 `modelBytesHere()` | 用户最怕的是「删了会不会丢东西」，先说清楚 |
| **J3** | **音色库单独列**（`~/.hhai-studio/voices/`），标明「这是你辛苦做出来的音色，删除不可恢复」 | `local-weights.mjs` 已有 `OPENFILM_HOME` 机制 | 音色是跨项目资产，**不要跟模型放一个「全选」里** |
| **J4** | **卸载后提示**：NSIS 卸载器在删完程序后，弹一句「本次卸载没有删除你下载的模型与引擎（约 X GB）。需要清理请重新安装后到「设置 → 本地服务 → 清理」」 | `apps\desktop\scripts\installer.nsh`（已有 `customInit` 钩子） | **改动 nsis 需 desktop-dev 配合**，本轮不动 |
| **J5** | **不做「卸载时自动清权重」**：那会删掉用户可能要复用的东西，且与 `deleteAppDataOnUninstall: false` 的既有口径冲突 | — | 与现有口径一致 |

---

## 7. 环境体检脚本

**路径**：`D:\HHAiStudio\qa\ai-audio\check-local-audio.ps1`（**UTF-8 with BOM**，**纯 LF**，PowerShell 5.1）

### 7.1 怎么跑

```powershell
# 最常用：全默认探测
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\ai-audio\check-local-audio.ps1

# 机器上路径不一样时显式指定
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\ai-audio\check-local-audio.ps1 `
  -EngineDir "D:\engines\audiocpp" `
  -WeightRoot "D:\models\moss","D:\models\music" `
  -IndexTTS2Dir "D:\IndexTTS2.0_v3" `
  -LibraryCache "C:\Users\me\.hhai-studio\library"

# 机器可读输出
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\ai-audio\check-local-audio.ps1 -Json > report.json
```

**发现路径的规则与工程内一致**（`packages\openfilm\src\local-weights.mjs`）：
- 引擎：`HHAI_AUDIOCPP_DIR` → 默认目录 → PATH
- 权重：`HHAI_SFX_WEIGHTS` → `prefs.json` 的 `sfxWeightRoots` → 默认目录
- 库缓存：`OPENFILM_LIBRARY_CACHE` → `$OPENFILM_HOME\library` → `~\.hhai-studio\library`

**检查项**：GPU 型号/显存/驱动（`nvidia-smi` → 缺失时回落 WMI `Win32_VideoController`）· audiocpp 引擎（版本 + CUDA/Vulkan 后端 + 占用体积）· 四类权重（音乐/音效/TTS 克隆 ×2）· **AI 音乐路由状态（引擎原生 route 集合 vs 产品层实际发的 route）** · 抠图模型 · IndexTTS2 便携运行时（运行时 + 权重体积）· ffmpeg。

**只读**：不下载、不改配置、不删任何东西。**退出码恒为 0**（这是体检不是门禁；是否可用由表里的状态列自明）。

### 7.2 本机实测输出摘要

```
=== HHAIStudio 本地 AI 音频体检 ===
时间：2026-11-17 12:22:22    机器：PC-20260305ESFS

分区         项目                                  状态    详情
--------------------------------------------------------------------------------
显卡         NVIDIA GeForce RTX 2060             OK    显存 12288 MiB；驱动 581.94
显卡         GameViewer Virtual Display Adapter  未知    WMI 显示适配器（显存未知）
引擎         audiocpp_cli                        OK    F:\HHAiAudio\deps\audio.cpp\cuda12.4  (cuda 后端)  audio.cpp 0.9.3
引擎         引擎占用                                OK    本机占用 1.94 GiB；CUDA 版随包解压后约 1.9 GiB，Vulkan 版约 235 MiB
权重         AI 音乐 (ace_step)                    OK    F:\HHAiAudio\HHSFXMX\ACE-Step1.5-GGUF\turbo\ace-step-1.5-turbo-q8_0.gguf  (5.76 GiB)
权重         AI 音效 (stable_audio)                OK    F:\HHAiAudio\HHSFXMX\StableAudio-GGUF\stable-audio-3-small-sfx-q8_0.gguf  (1.57 GiB)
权重         AI 配音/克隆 (moss_tts_nano)            缺失    没有 moss-tts-nano-100m-q8_0.gguf；需要约 184.4 MiB
权重         AI 配音/克隆 (index_tts2)               缺失    没有 index-tts2-q8_0.gguf；需要约 3.38 GiB
音乐路由       ace_step                            受限    产品层写死 --task-route text2music（local-audio.mjs:92），复刻/续写/转风格走不通；引擎原生支持 text2music/complete/lego/extract/cover/cover-nofsq/repaint
音乐路由       官方用例                                OK    编辑路由的用例在 tools\audiocpp_cli\audiocpp_cli_path_cases.json（complete/lego/extract/cover-nofsq/repaint）；longform_music_gen_cases.json 里 ace_step 确实只有 text2music
抠图         birefnet-lite                       缺失    抠图模型约 108 MiB（含 onnxruntime-web 运行时），首次使用会自动下载
IndexTTS2  便携整合包                               OK    F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3（运行时 7.90 GiB + 权重 8.26 GiB = 16.17 GiB）
IndexTTS2  说明                                  OK    这是兜底路径：独立端口 7860、另起 Python 服务、首条约 185 秒。主路径仍是 audio.cpp
依赖         ffmpeg                              OK    C:\ProgramData\chocolatey\bin\ffmpeg.exe

结论：缺失 3 项，警告 0 项，受限 1 项。
      按上表逐项补齐即可；缺失不影响其它已具备的能力。
      「受限」不是本机缺东西，是工程侧还没把能力接出来（见上表「音乐路由」）。
```

> 「AI 配音/克隆」显示缺失，是因为**本轮把探测权重放在 `D:\HHAiStudio\tmp\tts-probe\`（不在权重目录里）**，脚本只扫权重目录与库缓存。把它放进任一权重目录即会显示 OK。

> **「音乐路由」这一行是本轮按主理人要求补的**（如实反映 `ace_step` 的真实接线状态）：脚本读 `packages\openfilm\src\local-audio.mjs` 的 `--task-route` 实参，**写死 `text2music` 时报「受限」**，改成按入参发 route 时报「OK」；引擎侧的 route 集合从 `model_specs\ace_step.json` 的 `options.request[route].values` 读，读不到时用内置的 7 条兜底。**这一行不是体检机器，是体检产品 —— 它告诉你「这台机器再强，也跑不出复刻/续写/转风格，因为产品没接线」。**

**`-Json` 模式实测**：`rows: 14`，`missing: 3`，`warn: 0`，`limited: 1`，`engine.backend: cuda`，`engine.version: audio.cpp 0.9.3`。

---

## 8. 遗留风险与未验证项（如实写）

| # | 风险 / 未验证项 | 影响 | 建议动作 | 级别 |
|---|---|---|---|---|
| **R1** | **中文克隆的主观音质未做盲听评测**。本轮只验证了「能跑、RTF 0.195、产物有声、显存友好」 | 主选 `moss_tts_nano` 若音质不达标，阶段 2 全部要返工 | 出包前做 10 条中文克隆盲听（MOSS-TTS-Nano vs IndexTTS2） | **高** |
| **R2** | **情感控制只有 `index_tts2` 有**；MOSS-TTS-Nano 的 spec 无 `emotion_alpha`/`emotion_vector`/`emotion_text` | 若业务把情感当配音必需项，主选要重议 | 业务方明确「情感控制」是必需还是加分 | **高** |
| **R3** | **`moss_tts_nano` 的 HF 仓库无 LICENSE 文件**，README 有「未发布 LICENSE 即视为不可再分发」的措辞（GitHub 侧是 Apache-2.0） | 再分发的合规依据要靠自己备好的 Apache-2.0 全文 | 法务出结论；下载器把许可文件与权重一起取回 | **高（发布阻断）** |
| **R4** | **`index_tts2` 的 bilibili 许可有商业门槛**（月活 > 1 亿 或 上年收入 > 1 亿人民币 ⇒ 须另行申请）**＋一条使用限制**（官方表 Notes 原文：「The model and its outputs **may not be used to improve other commercial AI models**」） | 若业务体量触线且选它，则需额外采购；**若产品有用它微调/训练其它商业模型的动作，违反许可** | 业务方提供体量口径；法务过条款；**顺带确认产品有无「用该模型训练/改进其它模型」的动作** | 中（仅当选它） |
| **R5** | **下载器单连接**（§5.3）：5.76 GiB 按 56 KB/s 要 30 小时，且 30 分钟超时会先到 | 档 B「一键装」会失败 | **上档 B 之前**必须做 Range 续传 + 分片并发 + 按体积算超时 | **高** |
| **R6** | **下载速度只有在本机实测过**（56 KB/s / 2.4 MiB/s）。别的网络可能完全不同 | 分片数、超时阈值的取值要能自适应 | 超时改成**心跳超时**（N 秒无新字节才判死），不要写死 | 中 |
| **R7** | **ModelScope 镜像的长期可用性与完整性未验证**（本轮只核对了一个目录的两个文件的字节数） | 自有源设计依赖镜像 | 上线前对每个要发的权重做一次「两源字节 + sha256 双比对」 | 中 |
| **R8** | **各候选的显存/内存需求只实测了 `moss_tts_nano`**；`index_tts2`/`cosyvoice3` 用的是官方数字或推测 | 最低机型门槛表里除主选外都是「未实测」 | 阶段 2 前把备选也跑一遍 `--metrics` | 中 |
| **R9** | **`--task clon` 的参考音频质量要求未标定**（本轮用 401 KB 的整合包参考音频跑通） | 克隆质量可能高度依赖参考音频 | 契约里写清「建议 3–10 秒、≤ 20 MB」（T10 §4.4 已给），并做一次劣质参考音频的对照 | 中 |
| **R10** | **Vulkan 引擎的权重装载崩溃**（T11 §5.1 实测 `0xC0000409`）未复核 | 低端机（无独显）无路可走 | 若要支持无独显机型，需复核是**引擎 Vulkan 后端**的问题还是**权重**的问题 | 中 |
| **R11** | **抠图模型随包要动打包清单**，与 `ops-locale`（打包只保留中文）、`desktop-dev`（一键复验）的改动可能撞车 | 并行分支冲突 | 落地前与两位对齐清单改法 | 低 |
| **R12** | **自有源域名仍未定** | §5.3 的多镜像改造无法定稿 | 业务方拍板 | 低（改造本身不依赖域名） |
| **R13** | 本轮下载了 **184.4 MiB** 的探测权重（`moss-tts-nano-100m-q8_0.gguf`，sha256 已校验通过）到 `D:\HHAiStudio\tmp\tts-probe\` | 不进正式包，不影响产物 | 可留作证据；发版前可删 | — |
| **R14** | **§4.5.2 门槛表里的「6 GB / 8 GB」两档是**推断**，未在 6 GB 或 8 GB 的卡上实测**（本机只有 RTX 2060 12 GB 一台）** | 对外文案若写死「8 GB」，6 GB 卡的真实表现未知 | 对外用「**建议** 8 GB 以上」而非「**最低** 8 GB」；拿到 6/8 GB 机器后各跑一次 `ace_step` 文本生成与 `stable_audio` 复核 | 中 |
| **R15** | **`voxcpm1` / `voxcpm2`（Apache-2.0 / `voxcpm2` q8_0 = 2.75 GiB）未纳入 §2.2 候选表，也未实跑** | 若 `moss_tts_nano` 音质不达标（R1），备选池里少两个中文克隆选项 | 出包前补一次 `voxcpm2` 的 `--task clon` 实跑，补进候选表 | 中 |
| **R16** | **`sep`（分离）未实跑**，仅依据 spec 与官方用例判定它是「复刻/转风格的前处理」而非替代路径 | 若业务方想用「先分离人声再克隆」提升克隆相似度，该路径未验证 | 需要时再跑 `ace_step` 的 `extract` 路由（用例 id `ace_step_extract_vocals`）与 6 个 `sep` 加载器之一 | 低 |

---

## 9. 需要主理人/业务方拍板的事

| # | 事项 | 本文的建议 | 影响到谁 |
|---|---|---|---|
| **B1** | **「续写」的产品语义**（T10 §7.3 第 1 条，**仍未拍板**） | 「保留原音频、物理接上新段」需要应用层拼接（ffmpeg concat）；「补完整一首」可直接用 `complete` | 阶段 1 全部验收标准 |
| **B2** | **TTS 权重最终选型**：主选 `moss_tts_nano`（184.4 MiB / Apache-2.0 / 已实跑）还是 `index_tts2`（3.38 GiB / 情感最强 / bilibili 许可） | **主选 `moss_tts_nano`**；把 `index_tts2` 作为「进阶/情感」可选项（它本来就要 3.38 GiB + 独立许可，不适合做默认） | 阶段 2 全部 |
| **B3** | **「情感控制」是不是配音的必需项** | 若必需 ⇒ 阶段 2 要同时支持两个模型（体积翻倍），需重新评估 | 阶段 2 |
| **B4** | **自有模型下载源域名** + 是否允许依赖上游/镜像域名作回落 | 至少 2 个国内可达点（自有源 + ModelScope 镜像） | 档 B 上线 |
| **B5** | **抠图模型是否随包**（+113.38 MB / +36.1%） | **最终建议：随包**（`+108.13 MiB` 净增，+36.1%）。理由与落地坑见 §4.5.1：它是唯一能随包的模型，继续依赖上游域名 = 让 108 MiB 的模型决定抠图能不能用，域名一挂全体失效；落地时 4 个文件须原样放进 `packages\openfilm\library\models\` 且路径与 `local-models.json` 一致（否则 `modelBuiltIn()` 会判为「需下载」）。**同时**把 `whisper-small`（254.94 MiB）挪到按需下载，净增 ≈ 108 MiB | 打包清单（与 `ops-locale`/`desktop-dev` 协调，见 R11） |
| **B6** | **对外文案口径**：从「完全本机完成无需下载」改为「推理全在本机、不上传素材、不需账号与密钥；**首次使用需下载一次模型与引擎**」 | 采纳，并按能力给出具体体积 | 对外文案 + 安装引导 |
| **B7** | **AI 音乐最低门槛机型档位**对外怎么写 | **已拍板（2026-11-17）：按能力分档**（抠图无显卡要求 / 音效「建议 6 GB 独立显卡」/ 音乐编辑类「建议 6 GB 独立显卡」/ 音乐文本生成「**建议 8 GB 独立显卡**」/ 配音「4 GB 显存可用」）。三条硬要求：① 必写「**独立显卡**」② 无独显**提前禁用按钮**而非事后报错 ③ 区分「显存」与「内存」。**措辞用「建议 8 GB 以上」不用「最低 8 GB」**（6/8 GB 两档是推断未实测，见 R14）。**核心区分：「12 GB 是好用不是能用」** | 对外文案 |
| **B8** | **`local-weights.mjs:30-31` 的写死默认目录**（`F:\HHAiAudio\...`）要不要改 | **建议改**（普通用户机器上必然不存在），但这是别人的决策项，**本轮未改**，只给建议 | 阶段 2.6 |

---

## 10. 取证方式说明

| 用途 | 方式 |
|---|---|
| 已定稿文档复核 | 重读 `docs\AUDIO-DOMAIN-PLAN-2026-11-17.md`（45 KB）、`docs\AI-AUDIO-CUTOUT-PORT-PLAN.md`（37 KB） |
| 引擎能力 | `audiocpp_cli.exe --version / --help`（只读自省）；`model_specs\*.json` 130 个逐文件解析（TTS 候选 43 个的 `tasks/runtime/status/package_defaults.download/options` 对照表由脚本生成） |
| 许可与可达性 | **只读远端元信息**：HF API（`hf-mirror.com`）+ ModelScope API + `api.github.com` 取 `0xShug0/audio.cpp` 的 `docs/model_licenses.md`（**钉提交 `8ac02f32172e`，blob `ff9e6085…79406`，36,436 B**）与 `docs/gguf.md`；各模型仓库页的 `cardData.license` / `siblings` / `lfs.oid`（= 真实 sha256）。**本机已校验副本在 `tmp\audio.cpp_model_licenses.md`，实测 blob SHA 与上游逐字节一致** |
| GGUF 结构 | **HTTP Range 只读前 4–32 MiB**，自写解析器读 GGUF v3 头（magic/版本/tensor 数/KV），取出 `audiocpp.model_spec.json`、`audiocpp.embedded_files.names`、tensor 前缀 |
| **实跑引擎** | 下载 **184.4 MiB** 的 `moss-tts-nano-100m-q8_0.gguf`（sha256 与上游 LFS 一致），用 `cuda12.4\audiocpp_cli.exe` 跑 **TTS ×1 + 零样本克隆 ×1**，读 `--metrics`；产物用 python `wave` 逐样本统计峰值/RMS |
| 下载器复用 | 读 `packages\openfilm\src\local-models.mjs`（192 行）、`studio\server\library.mjs`（`libraryHost`/`downloadFile`/`fetchLibrary`）、`src\local-weights.mjs`（162 行）、`library\local-models.json`、`apps\desktop\scripts\release.mjs:243-261` |
| IndexTTS2 可移植性 | `os.walk` 逐文件求和（runtime/checkpoints/整包）；`runtime\python.exe -c "print(sys.prefix, sys.base_prefix)"`；`logs\server.log.2026-11-03` 与 `server.log.2026-11-04` 逐条读时间戳；`使用说明.txt` |
| 分发体积 | `deps\audio.cpp\*.zip` 逐个求和；`cuda12.4\`/`vulkan\` 目录求和；`library\local-models.json` 逐条目求和 |

**本轮未做的事**：未修改任何源码与配置（**新增** `docs\AI-AUDIO-DISTRIBUTION-PLAN.md` 与 `qa\ai-audio\check-local-audio.ps1`，**未改动任何既有文件**，故无需 `.bak` 备份）；未下载任何 5 GB 级权重；未启动正式构建/重建；未触碰 `apps\desktop\.release\out\` 下的已产出安装包；未改动 `local-weights.mjs` 的默认路径；未删除或改写 `~\.openfilm\`、`~\.hhai-studio\` 里的任何用户数据；未写死任何自有源域名。

---

## 11. 增量补录：许可合规 + 国内可达性 + 权重分发源清单（T18 产出，2026-11-17）

> **本节是增量补录，不改写 §0～§10 的任何裁定与结论。**
> **备份**：`AI-AUDIO-DISTRIBUTION-PLAN.md.bak-20261117-1224`（本节追加前的快照）· `AI-AUDIO-DISTRIBUTION-PLAN.md.bak-20261117-1230-t18-pre`（本节追加前的**精确**状态，与本文件前 571 行逐字一致）。
> **并发说明**：本节追加期间 `ops-audio` 并行更新了同一文件的 C6 行与新增 §2.1.1（许可总表可核实出处）；**该更新被完整保留**，两处改动互不覆盖。
> **本节只出文档与一份新增清单，未改任何前端/后端业务代码。**

### 11.1 新增的两份交付物

| 文件 | 性质 | 内容 |
|---|---|---|
| `docs\AI-AUDIO-LICENSES.md` | **新增** | 14 个候选的逐条许可结论（许可原文出处 / 全文可否下载 / 商用结论 / 再分发前置 / 需自备全文）、需自备许可全文清单、随包许可文件的落点目录与文件名清单、「Powered by Stability AI」署名落点建议、权重源占位符约定、待法务/业务方拍板清单 |
| `packages\openfilm\studio\server\weights-manifest.json` | **新增** | 下载器消费的权重清单（6 个可分发候选）。格式与既有 `packages\openfilm\library\local-models.json` 对齐（顶层 `{ version, models[] }`、1 空格缩进、UTF-8 无 BOM、纯 LF） |

### 11.2 国内可达性结论（**实测**，补 §5.3 第 5 条的证据）

| 目标 | 实测 | 结论 |
|---|---|---|
| `https://huggingface.co` | **HTTP 000 / 10.02 s 超时** | ❌ **不可达**（官方站直接用不了） |
| `https://hf-mirror.com` | **HTTP 200 / 0.67 s** | ✅ 可达 |
| `https://www.modelscope.cn` | **HTTP 302 → CDN / 0.14 s** | ✅ 可达（`audio-cpp/audio.cpp-gguf` 全量镜像） |
| `https://api.github.com` | **HTTP 200 / 1.14 s** | ✅ 可达（取许可全文用） |
| `https://raw.githubusercontent.com` | **HTTP 000 / 12 s 超时**（`github.com/.../raw/...` 的 302 落点） | ⚠️ **取许可全文要走 `api.github.com` 的 contents 接口**（清单里已用这个地址，并带 `Accept: application/vnd.github.raw`） |
| `cdn-lfs-cn-1.modelscope.cn` | **HTTP 206 / `accept-ranges: bytes`** | ✅ ModelScope 的 LFS CDN **支持 Range 续传** |
| `hf-mirror.com/.../resolve/main/<file>.gguf` | 302 → CDN，**HTTP 206**（`content-range: bytes 0-99/193343328`） | ✅ **支持 Range 续传** |

**⇒ 三条可直接用的结论**：

1. **自有源至少要 2 个国内可达点**（与 §9 的 B4、§5.3 第 5 条一致）：**自有源（≥2 个点）+ ModelScope 镜像**。ModelScope 是唯一实测「匿名可下 + 支持 Range」的国内公共源；HF 官方站直接不可达，只能靠 `hf-mirror` 兜底，而镜像的长期稳定性没有保障。
2. **两个公共源都支持 Range**（实测 206 + `accept-ranges: bytes`）⇒ `ops-downloader` 的「Range 续传 + 分片并发」改造**在 ModelScope 与 hf-mirror 上都能直接用**，不需要为镜像单独写一套。
3. **新增风险（本轮新发现）**：HF `stabilityai/stable-audio-3-small-sfx` 是 **gated 仓**（匿名取 `LICENSE.md` 实测 **HTTP 401**）⇒ `stable_audio` 的三份许可文件（`LICENSE.md` / `NOTICE` / `LICENSE_GEMMA.md`）**必须自备并放自有源**，不能指望运行时从 HF 现取。权重本身在 `audio-cpp/audio.cpp-gguf` 仓里，那个仓**不 gated**，匿名可下。

### 11.3 权重分发源清单的落点与占位符约定

**清单**：`packages\openfilm\studio\server\weights-manifest.json`（**新增文件**，不改既有文件）
**源回落顺序**（`sources[]` 数组顺序即回落顺序）：

```
[0] https://<自有源>/weights/<family>/<fileName>            ← 首选：自有分发源
[1] https://www.modelscope.cn/api/v1/models/audio-cpp/audio.cpp-gguf/repo?Revision=master&FilePath=<repoDir>/<fileName>
[2] https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/main/<repoDir>/<fileName>
[3] https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/<repoDir>/<fileName>   ← 官方站（国内不可达，最后兜底）
```

**占位符替换方式**：业务方拿到域名后，把清单里 **`https://<自有源>` 整串**替换成自有源根（例如 `https://cdn.example.com`）即可，其余内容不动。
**自有源上的路径约定**：`<自有源>/weights/<family>/<fileName>`；**每个权重旁边再放一份 `<fileName>.license.txt`**（许可全文）⇒ 权重与许可全文是同一前缀下的两个文件，落源脚本不用分支。
**自有源域名仍未定**（B4 未决）⇒ 清单里**写的是占位符，一个猜测域名都没有**。

**清单里有什么（6 个可分发候选）**：

| id | family | bytes | sha256（前 16） | 许可 | 商用 | minVramMiB | status |
|---|---|---|---|---|---|---|---|
| `moss-tts-nano-100m` | `moss_tts_nano` | 193,343,328 | `823b0de64f01f1ee` | Apache-2.0 | yes | 4096 | **ship** |
| `index-tts2` | `index_tts2` | 3,633,895,968 | `a56e09f49fd39a89` | bilibili Model Use License | conditional | 8192 | fallback |
| `cosyvoice3` | `cosyvoice3` | 2,257,658,336 | `d13bd731ead92d6d` | Apache-2.0 | yes | 4096 | fallback |
| `qwen3-tts-0.6b-base` | `qwen3_tts` | 1,991,217,728 | `c7d0e6c9485a25ae` | Apache-2.0 | yes | 4096 | fallback |
| `ace-step-1.5-turbo` | `ace_step` | 6,185,468,096 | `1f0015f81c10a118` | MIT | yes | 8192 | **ship** |
| `stable-audio-3-small-sfx` | `stable_audio` | 1,683,576,512 | `bfe435d2c5841868` | Stability AI Community License | conditional | 6144 | **ship** |

> 字节数与 sha256 取自 ModelScope `repo/files` 的 `Size` / `Sha256`，并与 HF 的 `lfs.oid` **逐个比对一致**。
> **§2.2 表里的其余 7 个候选（`breeze_tts` / `fish_audio` / `higgs_audio_tts` / `voxtral_tts` / `zipvoice` / `magpie_tts` / `moss_tts_local`）故意不进清单** —— 前四个非商用、`zipvoice` 权重侧无许可、`magpie_tts` 只有 tts 无克隆、`moss_tts_local` 太大。**不进清单是为了下载器不会误取非商用权重。**

### 11.4 许可合规的落点（指向 `AI-AUDIO-LICENSES.md`）

**需要自备的许可全文（4 份）** —— HF 仓侧一个许可文件都没有，只能从 GitHub 上游取：

| 权重 | 文件 | 取回地址（匿名可下，已实测） | 大小 |
|---|---|---|---|
| `moss_tts_nano` | Apache-2.0 全文 | `api.github.com/repos/OpenMOSS/MOSS-TTS-Nano/contents/LICENSE` | 11,374 B |
| `cosyvoice3` | Apache-2.0 全文 | `api.github.com/repos/QwenAudio/CosyVoice/contents/LICENSE` | 11,357 B |
| `qwen3_tts` | Apache-2.0 全文 | `api.github.com/repos/QwenLM/Qwen3-TTS/contents/LICENSE` | 11,343 B |
| `ace_step` | MIT 全文 | `api.github.com/repos/ace-step/ACE-Step-1.5/contents/LICENSE` | 1,064 B |
| `stable_audio` | Community License + `NOTICE` + `LICENSE_GEMMA.md` | 官网协议页 / 自有源（HF 侧 gated） | — |
| `index_tts2` | ❌ **不用自备** | —— | **已内嵌在 GGUF 里**（实测） |

**随包许可文件的落点目录与文件名**（**只出方案，本轮不改打包脚本** —— 打包清单与 `ops-locale` / `desktop-dev` 有重叠，见 R11）：

| 层 | 落点 | 装给谁 |
|---|---|---|
| **A. 随安装包** | `apps\desktop\resources\licenses\<slug>\<文件名>` → 打包时进 `extraResources`（`to: 'licenses'`）⇒ 安装后在 `<安装目录>\resources\licenses\<slug>\` | 终端用户 |
| **B. 随权重** | `<权重缓存>\models\<family>\<fileName>.license.txt` | 拿到权重的任何人 |

A 层的文件名清单（10 项）与 B 层的逐权重取回地址，见 `docs\AI-AUDIO-LICENSES.md` §4.2 / §4.3。
**为什么必须是两层**：只做 A 层 ⇒ 权重被单独拷走时没有许可全文；只做 B 层 ⇒ 安装包里没有引擎与第三方组件的许可。

### 11.5 「Powered by Stability AI」署名落点（C3，**本轮只出建议，不实现**）

**义务原文**（Stability AI Community License §IV(a)，逐字）：
- (ii) 在随附的 `Notice` 文本文件里保留：`This Stability AI Model is licensed under the Stability AI Community License, Copyright © Stability AI Ltd. All Rights Reserved`
- (iii) **prominently display "Powered by Stability AI"** on a related website, user interface, blogpost, about page, or product documentation.

**是否需要设置页 + 关于页两处？⇒ 不需要。** 原文是「或」关系，只要在**一个**与该产品相关的位置显著显示即可。

**建议落点**：

| 优先 | 位置 | 文件与落点 | 文案原文 |
|---|---|---|---|
| **必做** | 设置 → 服务 → 本地服务 → **Stable Audio 3 Small 的模型详情页** | `components\settings\LocalModels.tsx` 的 `ModelPage()`，`facts` 数组里「许可」那一行的**正下方**新增一条 | `Powered by Stability AI` |
| 加强 | **AI 音效生成面板底部** | `components\library\sfx\AiGeneratePanel.tsx`，**仅当所选模型是 Stable Audio 时显示**（该面板 `music` 用的是 ACE-Step） | 同一条常量 |
| ❌ 不做 | 设置 → 通用 → 关于 | —— | 与该权重无直接关系，说服力弱于上面两处 |

> **工程要点**：`Powered by Stability AI` 是**商标署名，不是界面文案** ⇒ **不进 i18n 词包**（中文化后词包只剩中文一套，放进词包将来加回多语言时会被翻译掉）。建议新建 `ui\src\lib\attribution.ts` 导出 `STABILITY_ATTRIBUTION = 'Powered by Stability AI'`，两处共用。

### 11.6 本节新增的待拍板项（并入 §9）

| # | 事项 | 建议 | 拍板人 |
|---|---|---|---|
| **B9** | **MOSS-TTS-Nano 的 HF 仓没有 LICENSE 文件**，README 明写「未发布即视为尚不允许再分发」 | 发版前**必须**让上游在 HF 仓发布 LICENSE；在此之前不得对外再分发 | 法务 + 上游沟通 |
| **B10** | **`stable_audio` 的商业注册与营收门槛**（年营收 > USD 1,000,000 许可即终止） | 商业用途**必须**去 `stability.ai/community-license` 注册；营收接近门槛时提前谈 enterprise | 业务方 + 法务 |
| **B11** | **`sfx-weights.mjs` 的 `NEEDLES` 里没有 `moss`**（实跑 `familyOf()` 验证：`models/moss_tts_nano/...` ⇒ `unknown`） | 补一条 needle（一行改动）；否则权重下对了引擎也找不到 | 开发（本轮未改） |
| **B12** | **`cosyvoice3` 目录名与扫描器认出的名字不一致**（扫描器给 `cosyvoice`，引擎 `--family` 要 `cosyvoice3`）—— **既有不一致，非本轮引入** | 与 B11 一并处理；**不要靠改清单绕**（改清单会让 `--family` 找不到 spec） | 开发（本轮未改） |

### 11.7 本节未做的事

未修改任何**前端/后端业务代码**（只新增 `docs\AI-AUDIO-LICENSES.md` 与 `packages\openfilm\studio\server\weights-manifest.json`，并对本文件做**增量追加**）；未改 `sfx-weights.mjs` / `local-weights.mjs` / `local-models.mjs` / `release.mjs` / `THIRD_PARTY_NOTICES.md`；未创建 `apps\desktop\resources\licenses\`（§11.4 只是落点方案）；未下载任何 5 GB 级权重；未启动正式构建/重建；未触碰 `apps\desktop\.release\out\`；未删除或改写 `~\.openfilm\`、`~\.hhai-studio\` 里的任何用户数据；**未写死任何自有源域名**。

---

## 12. 抠图模型随包 · 施工单（主理人 2026-11-17 裁决：随包）

> **裁决记录**：主理人已拍板「**随包**」，采纳本文 §4.5.1 的建议与依据。
> **本节是施工单，不是我实施** —— **本轮未改任何打包清单、未复制任何模型文件、未重建包**。

### 12.1 要做什么（三步）

| 步 | 动作 | 验收标准 |
|---|---|---|
| **1** | 把 `birefnet-lite` 的 **4 个文件原样**放进 `packages\openfilm\library\models\`（保持原目录结构与文件名） | 4 个文件字节数与 `library\local-models.json` 里 `birefnet-lite` 条目的 `files` **逐一相等** |
| **2** | `packages\openfilm\library\local-models.json` 里 `birefnet-lite` 的 `path` **与实际落盘路径完全一致**（含 `models\` 前缀与分隔符） | `modelBuiltIn()` 判定为「内置」⇒ `modelReady()` 走 `files.every(f => f?.startsWith(builtInRoot()))` 分支 |
| **3** | 把 `whisper-small`（254.94 MiB）从随包清单**挪到按需下载** | 净增 ≈ **108.13 MiB**（而非 254.94 MiB） |

### 12.2 ⚠️ 必踩的坑（不满足就白做）

`packages\openfilm\src\local-models.mjs:53` 的 `modelBuiltIn()` 判定「文件在 `builtInRoot()` 下即视为内置、**不校验 sha256**」（`modelReady()` 的 `files.every(f => f?.startsWith(builtInRoot()))` 分支）。

⇒ **若步 1/2 的路径有任何偏差**（多一层目录、分隔符不对、清单里的 `path` 与实际不一致），模型会被判成「**需要下载**」→ 应用又去上游拉 → **随包完全白做，而且现象很隐蔽（首次用抠图时才发现）**。

⇒ **验收必须做「离线首启」实测**：断网（或把上游域名指到不可达）→ 全新用户目录 → 触发抠图 → **确认走的是内置文件、没有任何网络请求**。

### 12.3 体积影响（打包后要核对）

| 项 | 值 |
|---|---|
| 现装包实测 | **313,600,554 B = 313.60 MB** |
| 随包后预估 | 约 **426.98 MB**（**+36.1%**；ONNX 权重不易压缩，按近似 1:1 估） |
| 打包后核对 | 以实际产物字节数为准，**不要用估算值对外承诺** |

### 12.4 影响到的范围与协调对象

| 谁 | 影响什么 |
|---|---|
| `desktop-dev`（打包 / 一键复验） | 打包清单 + 打包后体积核对 + 「离线首启」复验项 |
| `ops-locale`（打包只保留中文） | **同一份打包清单**，并行改动可能撞车 |
| `ops-downloader` | `modelBuiltIn()` 分支**不校验 sha256** —— 若把随包模型纳入统一校验流程，注意别破坏这个分支 |

### 12.5 与对外口径的关系（不违背「离线」承诺）

抠图随包 ⇒ **装完即完全离线可用**，是本项目里唯一**不欠一次下载**的 AI 能力。
对外口径仍需写明：「推理全在本机、素材不出本机、不需要账号与密钥；**AI 音乐 / 音效 / 配音首次使用需下载一次模型与引擎**」——详见 §5.4。

### 12.6 本轮未做的事

**未复制任何模型文件、未改打包清单、未改 `local-models.json` / `local-models.mjs`、未重建包、未触碰 `apps\desktop\.release\out\`。**
