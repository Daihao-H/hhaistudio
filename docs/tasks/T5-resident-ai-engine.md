# 任务包 T5 · AI 音效 / AI 音乐改用常驻 HTTP 引擎（消除冷启动）

> **给执行 agent 的话**：本文件是完整任务说明，**不需要任何额外上下文**。所有事实、API 契约、实测命令均已在本机跑通。直接按步骤执行即可。
>
> 仓库根：`D:\HHAiStudio`
> 源仓：`F:\HHAiAudio`（**只读，禁止修改**）
> 任务独立性与并行关系：本任务与 T4（残留外链）、T6（UCS 分类）**无任何文件交集**，可完全并行。
>
> 前置状态：T2（本地音效库 + AI 生成）已落地并通过验收。本任务**只改 AI 生成这条链路**，不动音效库的存储面与前端面板。

---

## 0. 任务目标

T2 落地后，AI 生成是**每次生成都新起一个 `audiocpp_cli.exe` 进程**。实测代价：

| 场景 | 实测耗时 |
|---|---|
| 音效（stable_audio）首次 | **51.4s**（主要是 1.14GB `ggml-cuda.dll` 冷加载） |
| 音效（stable_audio）之后每次 | 1.8s |
| 音乐（ACE-Step）冷启 | **75.9s** |
| 音乐（ACE-Step）清醒态 | 17.4s |

本任务改为**常驻一个 `audiocpp_server.exe` 进程**，让权重常驻显存，第二次生成降到 **1.56s**（已实测）。

**同时要解决**：T2 遗留的取舍 §5.1「没有常驻引擎进程」。

> **本任务不是「换个调用方式」** —— HTTP 模式的完整契约已在本次会话实测打通（见 §2），照着做即可，不需要逆向。

---

## 1. 现状事实（已逐行核对）

### 1.1 目标仓当前的 AI 生成链路

```
UI → POST /api/local-models/generate
   → studio/server/local-models.mjs（路由）
   → studio/server/providers/local.mjs（provider 的 run，verb === 'sfx' | 'music'）
   → src/local-run.mjs（分支）
   → src/local-audio.mjs（spawn 子进程）
   → audiocpp_cli.exe（每次新进程）
```

**关键文件 `packages/openfilm/src/local-audio.mjs`（102 行，全文已核对）**：

- `:55-63` `runCli(exe, args, signal)` —— `spawn(exe, args, { signal, windowsHide: true, stdio: ['ignore','ignore','pipe'] })`，收集 stderr（环形保留最后 256KB），`close` 时 resolve `{ code, said }`。
- `:72-102` `generate(o)`：
  - `:73` `const found = engine()` —— 引擎路径与后端（来自 `src/local-weights.mjs`）
  - `:75` `weightFor(o.family)` —— 权重绝对路径
  - `:81-93` 拼 CLI 参数（`--task gen --family --model --backend --text --out --out-format pcm16 --metrics`，条件加 `--duration-seconds` / `--num-inference-steps` / `--seed` / `--lyrics` / `--task-route text2music` / `--request-option style=`）
  - `:96` `await runCli(found.exe, args, o.signal)`
  - `:97` `if (code === ACCESS_VIOLATION) throw new Error(CRASHED)` —— `ACCESS_VIOLATION = 3221225477`
  - `:98` 失败 → `audiocpp 失败（exit ${code}）：${lastLines(said, 3)}`
  - `:99-100` 检查产物大小，为 0 也算失败
  - `:101` `return { path: o.out, bytes }`

**注意**：`:18` 说「Everything the engine says goes to stderr, nothing to stdout」—— 现在的实现是 **stdio 直接忽略 stdout**，只留 stderr。

### 1.2 `src/local-weights.mjs` 提供的接口

- `engine()` → `{ exe, backend }`（backend 由目录里有没有 `ggml-cuda.dll` 决定）
- `weightFor(family)` → `{ abs, ... }`（GGUF 绝对路径）

**这个模块是「引擎路径与权重的唯一出口」，`F:\` 硬编码只允许出现在这里。** 你新增的 server 路径探测也放这里。

---

## 2. ★ HTTP 模式完整契约（**已实测，照抄即可**）

以下全部是本次会话在本机真跑出来的结果。

### 2.1 引擎位置

| 构建 | 路径 | 说明 |
|---|---|---|
| **CUDA（推荐）** | `F:\HHAiAudio\deps\audio.cpp\cuda12.4\` | 含 `audiocpp_server.exe`（37MB）、`ggml-cuda.dll`（1.14GB）、`cublas64_12.dll` 等 |
| Vulkan | `F:\HHAiAudio\deps\audio.cpp\` | 根目录的 `audiocpp_server.exe`（95MB） |

> **ACE-Step 在 Vulkan 构建下必崩**（`0xC0000005`），只有 CUDA 构建能跑音乐。**探测时优先 CUDA 构建。**

### 2.2 启动

```
audiocpp_server.exe --config <server.json> --port <port>
```

- **必须带 `--config`**。不带会退出：`audiocpp_server failed: missing required --config argument (or use --ui for the native WebUI)`
- 另有 `--ui` 模式可以免 config 启动，但**它的 `ui_management` 是 false，模型注册接口会 403** —— **不要用 `--ui` 模式**。

### 2.3 ★ `server.json` 的最小形状（已实测）

```json
{ "models": [], "ui_management": true }
```

- `{}` → `server config requires a models array`
- `{"models":[]}` → `server config requires a non-empty models array unless ui_management is enabled`
- `{"models":[],"ui_management":true}` → **正常启动**（已实测）

**护栏键也已被接受**（在上面的 json 里加上这三个仍能正常启动，已实测）：
```json
{ "models": [], "ui_management": true, "idle_unload_ms": 900000, "max_loaded_models": 2, "min_free_memory_mb": 2048 }
```
> 这三个键的**确切语义本任务未逐一验证**（只验证了「能被接受、不报错」）。`idle_unload_ms` 的实际效果见 §2.7 的实测数据 —— **请以实测为准，不要照抄我给的值**。

### 2.4 ★ 端点契约（全部实测）

| 方法 | 路径 | 请求体 | 响应 |
|---|---|---|---|
| GET | `/health` | — | `{"status":"ok","backend":"cuda","models":1,"ui":true,"ui_management":true,"version":"0.9.3","git":"41c1f8ff","git_date":"2026-10-26"}` |
| GET | `/v1/models` | — | `{"object":"list","data":[{"id":"sa","object":"model","owned_by":"engine","family":"stable_audio","task":"gen","mode":"offline","device":0,"loaded":true,"configured":false,"path":"F:\\...\\stable-audio-3-small-sfx-q8_0.gguf"}]}` |
| POST | `/v1/models/load` | `{"path":"<gguf 绝对路径>","id":"<自取 id>","family":"<family>","task":"gen"}` | `{"id":"sa","loaded":true,"reconfigured":false}` |
| POST | `/v1/tasks/run` | `{"model":"<已注册的 id>","request":{...}}` | 见 §2.5 |
| POST | `/v1/models/unload` | `{"id":"<id>"}` | `{"id":"sa","loaded":false}` |
| GET | `/v1/recipes` | — | 2 个 TTS recipe（音乐/音效不用） |

**`POST /v1/models/load` 的 `id` 是必填的**（实测）：
- `{"path":...}` → **500**
- `{"path":..., "family":..., "task":...}` → **500**
- `{"path":..., "id":"sa", "family":..., "task":...}` → **200** ✅

### 2.5 ★ `POST /v1/tasks/run` 的请求体形状（已实测）

**body 是 `{ model, request }` 两层**（从服务端内置 WebUI 的 JS 里挖出来，再实测验证）：

```json
{
  "model": "sa",
  "request": {
    "task": "gen",
    "family": "stable_audio",
    "text": "a heavy metal impact hit",
    "duration_seconds": 3
  }
}
```

**响应**（实测）：
```json
{
  "audio": "<base64 的 WAV>",
  "sample_rate": 44100,
  "channels": 2,
  "named_audio_outputs": { ... },
  "timing": { "wall_ms": 1292.14, "audio_duration_ms": 2000, "rtf": 0.646072 }
}
```

> `audio` 字段 base64 解码后是**完整的 WAV 文件**。实测：3 秒音效解码后 **529,244 字节** —— 与 CLI 路径产出的字节数**完全一致**，说明两条路径的音频等价。

### 2.6 ★ 性能实测（关键）

| 场景 | 结果 |
|---|---|
| 第一次 `/v1/tasks/run`（含模型加载） | **12.9s** |
| 第二次 `/v1/tasks/run`（模型已常驻） | **1.56s**（`timing.wall_ms=1292.14`，`rtf=0.646072`） |
| `/health` 的 `models` 计数 | 加载后 = **1** |

**对比 CLI 路径**：音效冷启 51.4s、每次 1.8s；音乐冷启 75.9s、清醒 17.4s。
**HTTP 常驻后**：首次 12.9s（含加载），之后每次 ~1.5s。**音乐的 17.4s 清醒态基本不变（RTF 就摆在那），但省掉的是冷启动。**

### 2.7 ★ 模型常驻与卸载（已实测）

| 观测 | 结果 |
|---|---|
| 注册模型后 `/health` 的 `models` | **1** |
| **等 100 秒后** `/health` 的 `models` | **仍是 1** —— **模型没有被自动卸载** |
| `POST /v1/models/unload` `{"id":"sa"}` | `{"id":"sa","loaded":false}` ✅ |
| 卸载后 `/health` 的 `models` | **仍是 1** |

> ⚠️ **`/health` 的 `models` 是「已注册」的模型数，不是「已加载到显存」的。**
> 卸载后它不变。**要判断模型是否真在显存里，看 `GET /v1/models` 里那一项的 `loaded` 字段**（`true` / `false`）。
> → 你的实现里判断「该不该重新加载模型」要用 `GET /v1/models` 的 `loaded`，**别用 `/health` 的 `models`**。

**常驻策略建议**：
- `idle_unload_ms` 设一个**较长**的值（例如 15–30 分钟），让用户连续生成时模型一直在显存里。
- **但要注意显存**：`max_loaded_models` 设 **1**（12GB 显存装不下两个）。切换家族时先 unload 旧的再 load 新的。
- Studio 退出时把 server 整个停掉（§4 步骤 7），**不要只 unload 模型** —— 留着空 server 进程也在占着 CUDA 上下文（实测冷启动 51.4s 的那部分）。

### 2.8 ⚠️ SSE 进度**不可用**（实测结论，别浪费时间）

`POST /v1/tasks/stream` 返回：
```json
{"error":{"message":"configured model does not provide streaming execution: sa","type":"server_error"}}
```

**原因**：`model_specs/stable_audio.json` 与 `model_specs/ace_step.json` 的 `"modes":["offline"]` —— **音乐/音效家族只有 offline 模式，没有 streaming**。

> **所以本任务的「真实进度」不能靠 SSE。** 进度仍按 T2 已有的阶段化状态（`准备模型 → 加载权重 → 推理中 → 写出文件 → 完成`）处理。
> **可选**：从 server 进程的 stderr 里读 `--log` 的阶段行 —— 但那需要服务端开 `--log` 且日志格式未验证。**本任务不做，把 UI 阶段化文案对齐到「首次会加载模型」即可。**

### 2.9 ⚠️ 进程生命周期的坑

- server 是**独立进程**，Studio 退出后它会残留 → **必须做退出清理**（见 §4.4）。
- 端口要**动态分配**（避免与用户已有的服务冲突）—— 建议监听 `127.0.0.1` 的临时端口，从 0 开始让系统分配。
- server 会往 stderr 写大量日志（`ggml_cuda_init: found 1 CUDA devices` 等），**这些不能污染 Studio 的日志**。

---

## 3. 实现方案（建议做法）

### 3.1 新增 `packages/openfilm/src/local-audio-server.mjs`

职责：**管理一个常驻 `audiocpp_server.exe` 进程**。

```
export async function ensureServer(): Promise<{ base: string; port: number }>
  - 找一个可用端口（net.createServer listen 0 → 读 port → close）
  - 写一份 server.json 到临时目录（{ models: [], ui_management: true, ...护栏 }）
  - spawn audiocpp_server.exe --config <file> --port <port> --host 127.0.0.1
  - 轮询 /health 直到 {"status":"ok"}（最多等 N 秒）
  - 进程意外退出 → 下次调用自动重启（并清掉缓存的 base）
export async function stopServer(): Promise<void>
export async function loadModel(id, family, path): Promise<void>
  - POST /v1/models/load { path, id, family, task: 'gen' }
export async function runTask(id, request): Promise<{ audio: Buffer, sample_rate, channels, timing }>
  - POST /v1/tasks/run { model: id, request }
```

**要点**：
- **同一个 family 只注册一次**（`POST /v1/models/load` 的响应有 `reconfigured:false` 字段，说明重复注册是幂等的）。
- `id` 用 family 名（`stable_audio` / `ace_step`），方便按 family 找。
- `stopServer()` 要在 Studio 退出时调用（见 §4.4）。

### 3.2 改 `packages/openfilm/src/local-audio.mjs`：`generate()` 走 HTTP

**保留 CLI 作为兜底**（HTTP 起不来时不能让人完全不能用）：

```js
export async function generate(o) {
  // 1. 现有 CLI 路径整体抽成 generateByCli(o)
  // 2. 新增 generateByHttp(o)
  // 3. generate() 先试 HTTP，失败（引擎起不来 / 端口占用 / 请求错）→ 落回 CLI
}
```

- **HTTP 路径的参数映射**（CLI 参数 → `request` 对象）：

| CLI | HTTP `request` |
|---|---|
| `--text <prompt>` | `text` |
| `--duration-seconds <n>` | `duration_seconds` |
| `--seed <n>` | `seed` |
| `--num-inference-steps <n>` | `num_inference_steps` |
| `--lyrics <s>` | `lyrics` |
| `--request-option style=<s>` | `style` |
| `--task-route text2music` | `route: "text2music"`（ace_step 的 spec 里 `route` 的默认值就是 `text2music`，可省） |

> ⚠️ **`request` 里字段名与 CLI 参数名不一定同名**（如 `--duration-seconds` → `duration_seconds`）。**以 `model_specs/<family>.json` 的 `options.request[].name` 为准** —— 那份文件在 `F:\HHAiAudio\deps\audio.cpp\model_specs\`。
> **必做**：对 `stable_audio` 和 `ace_step` 两份 spec 各读一遍，把字段名抄准。

- **产物落地**：HTTP 返回的是 base64，**解码后写到 `o.out`**（和 CLI 一样）。**注意 `o.out` 的目录要自己 `mkdir`**（CLI 是引擎自己写的，HTTP 路径要自己建目录）。
- **失败翻译**：HTTP 路径不会返回 `0xC0000005`（那是 Vulkan 的崩溃），但 server 起不来时要给「换 CUDA 版引擎」的话术 —— 沿用现有的 `CRASHED` 文案。
- **`o.signal`**：要能中断。HTTP 请求用 `fetch(url, { signal })`；但**中断请求不等于卸载模型** —— 模型留在显存里（这是我们要的）。

### 3.3 `src/local-weights.mjs` 加 server 探测

- 现在 `engine()` 返回 CLI 的 `{ exe, backend }`。**新增** `engineServer()` 返回 `{ exe, backend, dir }`（`audiocpp_server.exe` 的路径）。
- **必须用与 CLI 相同的构建选择逻辑**（优先 CUDA 构建），否则音乐会在 Vulkan 构建上崩。
- **不要**在业务代码里写 `F:\` 路径 —— 现有的 `DEFAULT_ROOTS` / `DEFAULT_ENGINES` 是唯一出口，沿用它。

### 3.4 UI 侧（可选但建议）

**i18n 已经有现成的词条段** —— `packages/openfilm/studio/ui/src/i18n/en.ts:2911-2936`：

```ts
  /* A sound effect or music made on this computer (components/library/sfx/AiGeneratePanel) */
  aiAudio: {
    ...
    firstRun: 'The first run loads the engine: about 50 seconds.',
    stillRunning: 'Still working: music takes about four times its length.',
    ...
  }
```

**所以 UI 改动只有一处**：把 `aiAudio.firstRun` 里的「50 秒」改成实际值（HTTP 常驻后首次约 13 秒）。

> **⚠️ 并行冲突须知**：T6 也会改这 5 个 i18n 文件（它要**新增** `sfxUcs` 命名空间）。
> **你只改 `aiAudio.firstRun` 这一行、且不要新增任何键** —— 这样两边的改动范围不重叠。
> **编辑前必须重新读一遍文件**（另一个 agent 可能刚改过），**只动 `aiAudio.firstRun` 这一行**。

**改动文件**：`packages/openfilm/studio/ui/src/components/library/sfx/AiGeneratePanel.tsx` + 5 个语言包的 `aiAudio.firstRun`。
（`firstRun` 是在什么时候显示的？读一下 `AiGeneratePanel.tsx` 确认 —— 如果它只在「首次」显示、常驻后就再也不出现，那这条改动的价值不大；那种情况下**你可以跳过整个 UI 改动**。）

---

## 4. 执行步骤

### 步骤 1：先跑通命令行闭环（**不写代码，先验证**）

用 PowerShell 手工跑一遍，确认环境可用：

```powershell
$dir = "$env:TEMP\audioprobe"; New-Item -ItemType Directory -Force -Path $dir | Out-Null
$cfg = "$dir\server.json"
Set-Content -Path $cfg -Value '{"models":[],"ui_management":true,"idle_unload_ms":900000}' -Encoding UTF8
$exe = 'F:\HHAiAudio\deps\audio.cpp\cuda12.4\audiocpp_server.exe'
$p = Start-Process -FilePath $exe -ArgumentList "--config","`"$cfg`"",'--port','18098','--host','127.0.0.1' -NoNewWindow -PassThru `
     -RedirectStandardOutput "$dir\o.txt" -RedirectStandardError "$dir\e.txt"
Start-Sleep -Seconds 7
Invoke-WebRequest 'http://127.0.0.1:18098/health' -UseBasicParsing | Select-Object -Expand Content
```

然后注册模型 + 跑一次任务（**注意 `--data-binary @file`，PowerShell 直接传 JSON 字符串会被 curl 吃掉引号**）：

```powershell
$gguf='F:\HHAiAudio\deps\audio.cpp\gguf\stable-audio-3-small-sfx-q8_0.gguf'
$body = @{path=$gguf;id='sa';family='stable_audio';task='gen'} | ConvertTo-Json -Compress
Invoke-WebRequest 'http://127.0.0.1:18098/v1/models/load' -Method POST -ContentType 'application/json' -Body $body -UseBasicParsing | Select-Object -Expand Content

[IO.File]::WriteAllText("$dir\req.json", (@{model='sa';request=@{task='gen';family='stable_audio';text='a heavy metal impact hit';duration_seconds=3}} | ConvertTo-Json -Depth 6 -Compress))
& curl.exe -s -X POST 'http://127.0.0.1:18098/v1/tasks/run' -H 'Content-Type: application/json' --data-binary "@$dir\req.json"
```

**期望**：返回含 `audio`（base64）的 JSON；base64 解码后是 529,244 字节的 WAV。

> **如果这一步就跑不通，先停下报告**，不要往下写代码 —— 说明环境和本次会话不同。

### 步骤 2：读 `model_specs` 抄准字段名

```powershell
Get-Content 'F:\HHAiAudio\deps\audio.cpp\model_specs\stable_audio.json' -Raw -Encoding UTF8
Get-Content 'F:\HHAiAudio\deps\audio.cpp\model_specs\ace_step.json' -Raw -Encoding UTF8
```

记下两份 spec 的 `options.request[].name` 与 `required` / `default` / `min` / `max`。**§3.2 的映射表以这里为准**。

### 步骤 3：写 `src/local-audio-server.mjs`

按 §3.1 实现。**先只做 `ensureServer` / `loadModel` / `runTask` / `stopServer` 四个函数，不接业务。**

### 步骤 4：写单元测试

`packages/openfilm/src/local-audio-server.test.mjs`：
- `ensureServer` 能在本机起一个 server 并返回可用的 base（**测完必须清理 server 进程**）
- `loadModel` / `runTask` 的请求体形状正确（**用假 server，不真的加载 1.5GB 权重** —— 起一个假的 HTTP server，断言收到的 body）
- server 进程异常退出后，下次调用会重启

> **测试不许真的加载 GGUF** —— 那要 13 秒且占显存。用 `node:http` 起一个假端点断言请求体。

### 步骤 5：改 `src/local-audio.mjs` 走 HTTP（CLI 兜底）

按 §3.2。**保留现有 CLI 路径的行为与错误文案不变**，只是多了一条优先路径。

### 步骤 6：改 `src/local-weights.mjs` 加 server 探测

按 §3.3。

### 步骤 7：Studio 退出时清理 server 进程

**必须做**，否则 server 进程会残留（占显存）。

查 Studio server 的退出钩子：`packages/openfilm/studio/server/main.mjs` 或 `server.mjs` 里处理 `SIGINT` / `SIGTERM` / `process.on('exit')` 的地方。**加一个 `stopServer()` 调用。**

> 也要处理「Studio 崩溃/被强杀」的情况 —— 残留的 server 进程会一直占着显存。下次启动时 `ensureServer()` 应当**先检测端口上是否已有健康的 server，有就复用**。

### 步骤 8：UI 文案（可选）

按 §3.4。

---

## 5. 验收标准

### 5.1 静态检查

```powershell
Set-Location D:\HHAiStudio
Select-String -Path 'packages\openfilm\src\local-audio.mjs','packages\openfilm\src\local-audio-server.mjs' -Pattern 'F:\\'
# 期望：0 命中（F:\ 只能在 local-weights.mjs 里）
```

### 5.2 类型检查与构建

```powershell
Set-Location D:\HHAiStudio\packages\openfilm
npx --yes pnpm@10.15.0 typecheck
npx --yes pnpm@10.15.0 build:ui
```
都必须是 exit 0。

### 5.3 回归测试

```powershell
$env:TEMP='C:\Users\USER\AppData\Local\Temp'
$env:TMP=$env:TEMP
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/src/local-audio-server.test.mjs"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/src/local-*.test.mjs"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/server/local-models.test.mjs" "D:/HHAiStudio/packages/openfilm/studio/server/providers/*.test.mjs"
```

> `TEMP` **必须设成长路径** —— 本机 `os.tmpdir()` 默认返回 8.3 短路径，Node 24 的 libuv 会在 `fs.watch` 上崩（`fs-event.c:72`）。与你的改动无关。

### 5.4 实机验证（**核心**）

```powershell
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build
```

| # | 检查 | 判定 |
|---|---|---|
| A1 | 素材界面 → 本地音效 → AI 生成音效（3 秒）→ **第一次**的等待时间与提示 | 实测并报告秒数 |
| A2 | **紧接着**再生成一次音效 → 耗时应 **明显短于第一次**（实测基准 1.56s） | 实测并报告秒数 |
| A3 | 生成音乐（8 秒）→ 产物落 `assets/audio/music/*.wav`，可播 | 实测 |
| A4 | 生成物仍在「我的生成」（`Saved/generated/`）里 | 实测 |
| A5 | **关掉 Studio 后**，没有残留的 `audiocpp_server.exe` 进程 | `Get-Process audiocpp_server` |
| A6 | 故意把 `HHAI_AUDIOCPP_DIR` 指到不存在的目录 → 生成失败但**有明确人话报错**，不静默、不挂死 | 实测 |
| A7 | 生成中途取消 → 请求中止、产物不落地、**server 仍在**（模型不该被卸掉） | 实测 |
| A8 | CLI 兜底路径仍可用（临时把 server 启动搞失败，看是否落回 CLI） | 实测或代码审查 |

**A5 是硬要求**：残留进程会占显存，必须清干净。

### 5.5 性能报告

报告里必须给出这四个数字：

| 指标 | 基准（本次会话实测） | 你的实测 |
|---|---|---|
| 音效首次 | 12.9s（HTTP）/ 51.4s（CLI） | ? |
| 音效第二次 | 1.56s（HTTP）/ 1.8s（CLI） | ? |
| 音乐首次 | 75.9s（CLI） | ? |
| 音乐第二次 | 17.4s（CLI） | ? |

---

## 6. 边界与注意事项

### 6.1 不要动的东西

| 不动 | 原因 |
|---|---|
| `studio/server/providers/local.mjs` 的 asr / cutout 分支 | 既有能力，零改动 |
| `studio/server/sfx-library.mjs` 及音效库存储面 | 本任务不碰 |
| `studio/ui/src/components/library/sfx/` 的面板组件 | 本任务只碰 `AiGeneratePanel`（可选） |
| `studio/server/local-models.mjs` 的 `ABOUT` 表 | 本任务不新增模型 |
| `packages/openfilm/library/local-models.json` | 同上 |
| `F:\HHAiAudio` 全部 | **只读** |
| `D:\HAIStudio\Openfilm1` | **只读** |

### 6.2 编码与行尾

目标仓是 **UTF-8 无 BOM + LF**。新文件照此；改旧文件保持原样（**别用 `Set-Content -Encoding UTF8`**，PS 5.1 会写 BOM）。

### 6.3 已知风险

| # | 风险 | 级别 | 对策 |
|---|---|---|---|
| RK1 | **server 进程残留占显存** | **高** | §4 步骤 7 的退出清理 + A5 验收；启动时复用健康 server |
| RK2 | 端口冲突 | 中 | 动态分配端口（listen 0）；启动失败落回 CLI |
| RK3 | HTTP 返回的 base64 很大（3 秒音效 705,660 字符） | 中 | 用 `Buffer.from(x,'base64')`；**别用字符串拼接** |
| RK4 | `request` 字段名猜错 → 引擎静默用默认值 | 中 | 按 §4 步骤 2 抄 `model_specs`；**测试里断言请求体** |
| RK5 | SSE 不可用，UI 进度只能靠阶段化 | 中 | §2.7 已说明；UI 文案对齐「首次会加载模型」 |
| RK6 | server 的 stderr 刷屏 | 低 | 收集到环形缓冲，不直接写 Studio 日志 |
| RK7 | 多模型同时常驻 → 12GB 显存不够 | 中 | `max_loaded_models` 限制为 1；用完的模型 `POST /v1/models/unload` |
| RK8 | 改了 `local-audio.mjs` 影响 T2 已验收的音效生成 | 中 | 回归 §5.3；CLI 兜底路径**保持原样** |

### 6.4 PowerShell 5.1 注意事项

- `&&` / `||` 不支持，用分号 + 检查 `$LASTEXITCODE`。
- `curl.exe` 传 JSON **必须用 `--data-binary "@file"`**，直接传字符串会被吃掉引号（报错 `failed to parse json at byte 2`）。
- `Start-Process` 带 `-RedirectStandardOutput` 时路径**不能含空格**（会被拆成两个参数）—— 实测踩过：`failed to open text file: D:\MINIMAX`。

---

## 7. 完成后请报告

请按以下格式回报（**中文**）：

1. **改了什么**：逐文件列出（新增 / 修改 / 删除），每条一句话。
2. **HTTP 契约核对**：你实测的 `server.json` 形状、`/v1/models/load` 与 `/v1/tasks/run` 的实际请求体与响应体 —— 与 §2 有出入的地方**明确指出**。
3. **性能数据**：§5.5 的四个数字 + 你是 HTTP 路径还是 CLI 兜底。
4. **验证结果**：
   - 静态检查、typecheck / build:ui 的退出码
   - 测试命令的「总数 / 通过 / 失败」
   - 实机 A1–A8 逐条「通过 / 失败 / 未测」+ 证据
5. **残留检查**：Studio 退出后 `Get-Process audiocpp_server` 的输出（**必须是空**）。
6. **没做的部分**：明确列出。
7. **新发现的风险**。
