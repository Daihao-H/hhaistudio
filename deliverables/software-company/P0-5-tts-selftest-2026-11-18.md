# 自测记录 · P0-5 TTS / 音色复刻（引擎 + 权重开箱可用）

日期：2026-11-18　执行：g2-tts　工程根：`D:\HHAiStudio`（Windows / PowerShell 5.1）

## 一、验收标准逐条自测

| # | 验收标准 | 自测方法（真实命令） | 结果 | 证据 |
|---|---|---|---|---|
| 1 | 权重已落盘且 bytes/sha256 与任务书一致 | `sha256sum packages/openfilm/library/models/moss-tts-nano-100m/moss-tts-nano-100m-q8_0.gguf`；`stat -c '%n %s bytes' <同上>` | 通过。193343328 B；`823b0de64f01f1ee9a168356c1199be500d71ec2f769f0183b416c9e6dbc0abc` | 任务书给定值逐字一致；`git diff -- packages/openfilm/library/models.json` |
| 2 | 权重登记进 models.json（含 bytes + sha256），不动 e5 条目 | 新增顶层 `models[]`；`node -e "const m=require('./packages/openfilm/library/models.json'); console.log(m.files.length, JSON.stringify(m.models))"` | 通过。e5 `files` 仍 5 条、字节与 sha 未改；tts 条目 bytes/sha 与实测一致 | `git diff -- packages/openfilm/library/models.json` |
| 3 | 引擎随包清单精确、CUDA dll 不进包 | 逐文件 `stat` 源目录 `F:\HHAiAudio\deps\audio.cpp\`；按 22 文件净室拷贝到 `tmp\p05-test\engine` 后跑 `--version` | 通过。22 文件 96,748,410 B（92.27 MiB）；`audio.cpp 0.9.3 / backends: cpu,vulkan` | 净室 `tmp\p05-test\engine`；清单已发 g2-update 转 P0-3 |
| 4 | 包内引擎目录为默认候选，不要求设 HHAI_AUDIOCPP_DIR | 模拟 `process.resourcesPath` 后调用 `engineCandidates()` / `engine()` | 通过。候选[0]=`<resources>\runtime\audiocpp`，`engine().backend='vulkan'` | 见下方「断言输出」 |
| 5 | U-402 的 externalModels owned 前缀跳过未破坏 | `HHAI_SFX_WEIGHTS=<测试目录>` 放一个 `ace-step-1.5-turbo-q8_0.gguf`，prefs.modelRoot 指同一目录 | 通过。`weightFor('ace_step')` 找得到，`externalModels() === []` | 见下方「断言输出」 |
| 6 | 0xC000001D 纳入崩溃识别，中文提示明确「需要 Vulkan 显卡」 | 真实引擎 `--backend cpu` 崩，取原生退出码喂 `isEngineCrash()`；断言文案含「需要 Vulkan 显卡」 | 通过。exit dec 3221225501 = `0xC000001D`，`isEngineCrash=true`，文案正确 | `tmp\p05-test\logs\tts-cpu.*`；断言输出 |
| 7 | best / vulkan 各跑一次，产物 48 kHz 立体声非静音 | `--task tts --backend best / vulkan`；`ffprobe` + `ffmpeg -af volumedetect` | 通过。vulkan 3280 ms / max −2.0 dB / mean −22.2 dB；best 3440 ms / max −0.0 dB / mean −16.1 dB；均 48000 Hz / 2ch / pcm_s16le | `tmp\p05-test\out\tts-vulkan.wav`、`tts-best.wav`；`logs\tts-*.stdout.log` |
| 8 | 全链路（上传样本 → 合成 → 试听），隔离 home | `OPENFILM_HOME=tmp\p05-test\home`，16 kHz mono 样本 + `local-run.mjs tts ... {"voice":<sample>}` | 通过。exit 0，6.72 s / 1,290,284 B / 48000 Hz / 2ch / max −5.7 dB / mean −25.7 dB | `tmp\p05-test\out\final-upload-clone.wav`；`logs\final.stdout.json` / `final.stderr.log` |
| 9 | 相关单测串行通过 | `node --test --test-concurrency=1 src/local-weights.test.mjs src/local-engines.test.mjs src/local-errors.test.mjs src/local-voices.test.mjs src/audio-sample.test.mjs src/audio-work.test.mjs` | 通过。tests 48 / pass 48 / fail 0，2.39 s | 终端输出，退出码 0 |
| 10 | 编码与铁律 | Node 逐文件查 BOM/CRLF；`find . -name '*.bak-*'`；备份目录核对 | 通过。5 个改动文件均 BOM=false / CRLF=0；仓库内 `*.bak-*` = 0；备份 5 份在仓库外 | `D:\HHAiStudio-backups\20261118-P0-5\` |
| 11 | server tsc 门禁 exit 0 | `cd packages/openfilm && ./node_modules/.bin/tsc -p studio/server` | 通过（修复后）。修复前 `src/local-audio.mjs(142,32): error TS2339: Property 'mode' does not exist on type 'GenerateOptions'.`、exit 2；g2-types 在 typedef 补 `mode?: string | null,` 后 exit 0、无输出；补行后崩溃断言与 21 条相关单测重跑仍全绿 | `git diff -- packages/openfilm/src/local-audio.mjs`；复核输出见第五节 |
| 12 | 打包链与引擎发现路径闭环 | 读 `release.mjs` 的 `copyAudioEngine()`；脚本比对白名单与净室 22 文件 | 通过。白名单 22 项与净室逐名一致（miss/extra 均为空），CUDA 命中 0；落位 `runtime/audiocpp` 经 `{from: runtime, to:'runtime'}` → `<resources>/runtime/audiocpp`，与 `engineCandidates()` 默认候选一致 | `apps/desktop/scripts/release.mjs:609-631`、`:319`、`:223`；`PACKAGE_LIST_MATCH_OK` EXIT=0 |

## 二、异常场景自测

| 场景 | 期望 | 结果 |
|---|---|---|
| `--backend cpu` 本机 RTX 2060 | 崩溃、无 WAV、应用给「需要 Vulkan 显卡」文案，不是裸退出码或「模型跑不起来」 | 通过。exit `0xC000001D`，无 WAV；应用文案：`引擎崩溃：本机 CPU 不支持这个引擎需要的指令集。TTS / 音色复刻需要 Vulkan 显卡，请使用支持 Vulkan 的显卡并更新驱动后重试。` |
| 只带 `audiocpp_cli.exe`、缺 ggml DLL | 引擎无法装载 | 净室按完整 22 文件跑通；缺 DLL 的失败路径未单独测（见遗留项） |
| CUDA dll 混入随包目录 | `engine()` 会误判为 cuda build | 已确认随包清单排除全部 CUDA dll；开发机源目录同时有 ggml-cuda.dll，故复验统一用 HHAI_AUDIOCPP_DIR 指净室目录 |
| `clon` 建可复用音色档 | 应产出音色档 | **未通过（超出本卡范围）**：引擎报 `MOSS-TTS-Nano prepare() requires text`，exit 1；加 `--text` 后同一命令 exit 0。已上报 team-lead / g2-types，未自行改方案 |

## 三、涉及文件清单

新增：
- `deliverables/software-company/P0-5-tts-selftest-2026-11-18.md`（本记录）

修改：
- `packages/openfilm/library/models.json`：新增顶层 `models[]` 的 `moss-tts-nano-100m` 条目（bytes + sha256）；e5 `files[]` 一字未动
- `packages/openfilm/src/local-weights.mjs`：`engineCandidates()` 增加 `<resources>/runtime/audiocpp` 默认候选（HHAI_AUDIOCPP_DIR 仍优先）；`externalModels()` 未改
- `packages/openfilm/src/local-audio.mjs`：`CRASH_CODES` 纳入 `0xC000001D`，导出 `isEngineCrash()` / `CRASHED`。（另有一行 `mode?: string | null,` 由 g2-types 在本卡交付后补进 `GenerateOptions` typedef 以清掉 tsc 门禁；该行备份在 `D:\HHAiStudio-backups\20261118-P0-4\packages\openfilm\src\local-audio.mjs`。我未参与该行编辑，崩溃码常量与 `isEngineCrash` 调用未受影响。）
- `packages/openfilm/src/local-engines.mjs`：复用上面的崩溃识别与文案，替换 tts / clon 两处误导性的「换用 CUDA 版引擎」
- `packages/openfilm/src/local-errors.mjs`：仅改 `engine-crashed` 一行文档表文案

复用（确认未新增重复实现）：
- `src/ffmpeg-bin.mjs` 的 `process.resourcesPath` 运行时目录发现范式
- `studio/server/sfx-weights.mjs` 的 `scanWeights/scanLibrary/familyOf`
- `local-errors.mjs` 的 `LocalError` / `lastLines`

未改（按分工）：`apps/desktop/scripts/release.mjs`（P0-3）、`studio/server/library*.mjs` / `account.mjs` / `providers/openfilm.mjs`（P0-1）、`sfx-semantic.mjs` / `voices.mjs` / `audio-sample.mjs` / `audio-work.mjs` / `providers/local.mjs` / `local-models.mjs`（P0-4）。

改前备份：`D:\HHAiStudio-backups\20261118-P0-5\`（models.json、local-weights.mjs、local-audio.mjs、local-engines.mjs、local-errors.mjs 各一份，均为改前内容）。

## 四、未覆盖项 / 遗留问题

1. **clon 建音色支路（已修，见第六节）**：三条活路径原先调 `--task clon` 不传 text，MOSS 报 `prepare() requires text`。经 team-lead 裁定按"最小正确修法"补 `--text`（调用方给则用，未给则中性句兜底），已实跑三条路径全部 200/成功。
2. **实测与任务书不符**：任务书称 ggml-cpu-*.dll「6 个约 6 MB」，实际 9 个、8,391,168 B；已按实测全量清单发 P0-3。
3. **开发机引擎误判**：源目录 `F:\HHAiAudio\deps\audio.cpp\` 内含 ggml-cuda.dll，现有 `engine()` 按文件名判 backend 会把该目录判为 cuda；随包目录无 CUDA dll 不受影响。是否调整探测逻辑请 team-lead 定。
4. **未测**：缺单个 ggml DLL 的装载失败路径、非 RTX 2060 机型上的 Vulkan 兼容性、听感盲测（音质非本卡范围）。
5. **净室临时目录**：`D:\HHAiStudio\tmp\p05-test\`（含 97 MB 引擎副本与全部日志/音频）保留作证据，发版前可由 team-lead 决定是否清理；不在正式包内。

## 五、关键断言输出摘录

```
# engineCandidates / externalModels（隔离 HOME + 模拟 resourcesPath）
default candidate = D:\HHAiStudio\tmp\p05-test\resources\runtime\audiocpp
engine = {"dir":"...","exe":"...","backend":"vulkan"}
weightFor(ace_step).abs = D:\HHAiStudio\tmp\p05-test\modelroot\ace-step-1.5-turbo-q8_0.gguf
externalModels() = []
ASSERT_ALL_OK   EXIT=0

# 真实 CPU 崩溃 → 应用文案
predicate OK: 0xC0000005 + 0xC000001D recognised, 0/1 not
real cpu exit dec=3221225501 hex=0xC000001D
isEngineCrash(real)=true
USER_MESSAGE=引擎崩溃：本机 CPU 不支持这个引擎需要的指令集。TTS / 音色复刻需要 Vulkan 显卡，请使用支持 Vulkan 的显卡并更新驱动后重试。
ASSERT_ALL_OK   EXIT=0

# 全链路最终产物
{"path":"D:/HHAiStudio/tmp/p05-test/out/final-upload-clone.wav","bytes":1290284,"seconds":6.72,"engine":"audiocpp","model":"moss_tts_nano"}
codec_name=pcm_s16le / sample_rate=48000 / channels=2 / duration=6.720000
mean_volume: -25.7 dB / max_volume: -5.7 dB

# server tsc 门禁复核（g2-types 补 typedef 后）
./node_modules/.bin/tsc -p studio/server   → 无输出，TSC_EXIT=0
post-typedef runtime assert OK: 引擎崩溃：本机 CPU 不支持这个引擎需要的指令集。TTS / 音色复刻需要 Vulkan 显卡，请使用支持 Vulkan 的显卡并更新驱动后重试。   ASSERT_EXIT=0
node --test --test-concurrency=1 ...local-weights/engines/errors... → tests 21 / pass 21 / fail 0，TEST_EXIT=0
```

## 六、补充：clon 建音色档收口（team-lead 裁定后，2026-11-18 10:4x）

**根因**：`--task clon` 在 MOSS 上要先拿一段文本 `prepare()`，缺 text 直接报 `MOSS-TTS-Nano prepare() requires text`、exit 1、无产物。三条活路径原本都没传 text。

**修法（最小改动，不改 profile 契约）**：
- `src/local-engines.mjs`：`cloneVoice()` 新增可选 `o.text`，构造参数时 `args.push('--text', String(o.text).trim() || CLONE_TEXT)`，`CLONE_TEXT = '你好，这是一段音色样本。'`（中性句兜底，集中一处，三条路径共享）。
- `studio/server/local-voices.mjs`：`POST /api/voices` 读可选 `body.text` 并透传（`JSON.stringify({ text })`）。
- `studio/server/local-models.mjs`：`cloneRun` 读可选 `body.text` 并透传，params 记录截断后的 text。
- `studio/server/providers/local.mjs`：clon 分支把原来的"无 options"改为 `JSON.stringify({ text })`（`args.text` 来自 `get.mjs`）。
- `studio/server/get.mjs`：`VERBS.clon` 增加可选 `text: { value: 'text' }`，help 加一句说明。
- `src/local-run.mjs` 无需改：它已 `...extra` 透传 options JSON 里的 `text`。

**三条活路径实跑**（探针 `D:\HHAiStudio\tmp\p05-test\harness-clon.mjs`，隔离 `OPENFILM_HOME`/权重/引擎）：

| 路径 | 入口 | 带 text | 不带 text | 结果 |
|---|---|---|---|---|
| A 音色库 | `POST /api/voices`（local-voices） | — | 200，voice=`v-20261118-104220-d7bf` | 通过 |
| A 续 | `GET /api/voices` | — | 200，列表含该 voice | 通过 |
| A 合成 | `POST /api/local-models/generate` verb=tts voice=该档 | — | 200，`assets/audio/vo/vo-20261118-1042.wav` | 通过 |
| B 项目建档 | `POST /api/local-models/generate` verb=clon（local-models） | 200，voice=`…-d90f` | 200，voice=`…-5978` | 通过 |
| C provider | `providers/local.mjs` 的 `run('clon', …)`（get 之路） | 200，voice=`…-2f89` | 200，voice=`…-ec2e` | 通过 |

A 的合成产物：`project-clon\assets\audio\vo\vo-20261118-1042.wav`，798,764 B，`pcm_s16le / 48000 Hz / 2ch / 4.16 s`，mean −24.6 dB / max −7.8 dB ⇒ 48 kHz 立体声、非静音。

**单测与门禁**（`node --test --test-concurrency=1`，逐文件）：
- `src/local-engines.test.mjs` 5/5、`src/local-voices.test.mjs` 7/7、`studio/server/local-models.test.mjs` 13/13、`providers/added.test.mjs` 1/1 全通过。
- `providers/index.test.mjs`：一度 8/9，唯一失败是 **P0-1 的 openfilm 服务地址收口**导致 `pricingUrl` 变空（`openfilm.mjs` 的 `SITE` 改为 `service() ? … : ''`），与本卡无关；已报 g2-upstream，其按 team-lead 裁定改为「无 `OPENFILM_API_URL` 时 openfilm 不进 provider 列表」后 **9/9**；`providers/openfilm.test.mjs` 4/4。
- `tsc -p studio/server` 期间曾被 g2-upstream 的 `examples.mjs` 中间态打破（14 条），其收口后复跑 **exit 0**。

**已知限制（如实记录，未伪造）**：MOSS 的 `clon` 产出是"用该样本+这段文本说出的一句话"的音频 WAV，不是特征向量。既有 `made.path === sample ? null : {name:'profile.bin',…}` 语义保持不变，音色档实际以原始样本 `reference.wav` 为准（`saveVoice` 存样本；合成时 `voiceSamplePath` 取样本做 `--voice-ref`），profile 不参与合成。此限制不影响合成主链。

**备份**：本轮 5 个文件的改前状态在 `D:\HHAiStudio-backups\20261118-P0-5\clon-fix\`；仓库内 `*.bak-*` = 0；正式包 `HHAIStudio-Setup-x64.exe` 仍 313,600,554 B、mtime 2026-11-17 05:06（未变）。
