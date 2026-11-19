# HHAIStudio 0.5.0 真机测试执行计划（B 类收口）

> 适用版本：0.5.0（versionCode 500）
> 对应立项书：`docs` 外的《HHAIStudio_0.5.0_立项书.md》；交付说明：《HHAIStudio_0.5.0_交付说明.md》
> 前置状态：A 类（本机可做）已闭环——安装包 GATE PASS、两份清单校验通过、门禁 A~F 全过、桌面端 502/498/0/4。
> 本文只覆盖必须在**构建机 / 真机 / 局域网**完成的部分。

---

## 0. 基线指纹（验收时逐项核对）

| 产物 | 指纹 |
|---|---|
| 安装包 `HHAIStudio-v0.5.0-setup.exe` | 672,599,049 B，sha256 `c05ce04d8890b06f5c0aa6d64335c873e0f09c47e54360f2af1b0593f05952a3`，NotSigned |
| CUDA 包 `cuda-12.4-sm86.tar.zst` | 849,312,700 B，sha256 `22da7346…089c95e0` |
| 更新清单 | `local_cdn_root/update/update-manifest.json`：0.5.0 / 500 / 同上 size+sha |
| CUDA 清单 | `local_cdn_root/manifest.json`：cudaVersion 12.4，minSupportedArch 6.1，1 个包（8.6） |
| 安装包归档 | `apps/desktop/.release/artifacts/HHAIStudio-Setup-x64-0.5.0-C05CE04D.exe` |

---

## 1. 角色与设备

| 角色 | 要求 |
|---|---|
| 构建机 | Windows x64；能编译 audio.cpp 的 CUDA 后端；`F:\HHAiAudio\deps\audio.cpp\` 下可产出各架构目录 |
| 真机（N 卡） | 至少覆盖 sm75 / sm86 / sm89 / sm120 各 1 台；驱动为可用的 NVIDIA 正式版 |
| 真机（非 N 卡） | AMD 独显 1 台、Intel 核显 1 台、无独显 1 台、N+A 混合显卡笔记本 1 台 |
| 静态服务 | 局域网静态服务器（支持 Range、`Accept-Ranges`，大文件不限速） |
| 线上环境 | 与 `<base>` 对应的 CDN / 对象存储，HTTPS |

记录人：每台机器留一份 `设备-显卡-驱动-结果` 记录；验收人签字前先核对第 0 节指纹。

---

## 2. 任务拆分与依赖

| 编号 | 任务 | 依赖 | 产物 |
|---|---|---|---|
| **T1** | 构建 7.5 / 8.9 / 12.0 三个架构 CUDA 包并合并清单 | 构建机、对应架构的引擎构建 | 3 个 `tar.zst` + 更新后的 `manifest.json` |
| **T2** | 真机显卡分流验收（CUDA / Vulkan / CPU 三档） | T1 至少 sm86 可用；安装包 | 每类机型的 `runtime.log` + 状态卡片截图 |
| **T3** | 端到端更新验收（下载 / 校验 / NSIS 拉起 / 强更门） | 静态服务、旧版本安装包 | U1~U7 记录 + 诊断导出 |
| **T4** | 局域网点位上线与线上 CDN 替换 | 静态服务、域名/证书 | 上线记录 + 回滚演练记录 |

执行顺序：T1 → T2 → T3 → T4。T2/T3 可与 T4 的静态服务搭建并行，但验收记录必须基于第 0 节的同一份产物。

---

## 3. T1：三架构 CUDA 包

### 3.1 前提
- 每个架构必须是**单独编译**的引擎产物（kernels 的 `-gencode arch=compute_XX` 不同，不能拿 sm86 目录冒充）。
- 目录约定：`F:\HHAiAudio\deps\audio.cpp\cuda12.4-sm75`、`-sm89`、`-sm120`；找不到时先在构建机按引擎 README 编译。

### 3.2 步骤（每个架构执行一次）

```powershell
node apps\desktop\scripts\pack-cuda-runtime.mjs `
  --source F:\HHAiAudio\deps\audio.cpp\cuda12.4-sm75 `
  --gpu-arch 7.5 --name cuda-12.4-sm75 --cuda-version 12.4 `
  --out D:\HHAiStudio\local_cdn_root\packages `
  --manifest D:\HHAiStudio\local_cdn_root\manifest.json `
  --base-url http://192.168.1.100:3000/packages
```

sm89 用 `8.9 / cuda-12.4-sm89`，sm120 用 `12.0 / cuda-12.4-sm120`。

### 3.3 每个包的验收

| 检查 | 方法 | 通过标准 |
|---|---|---|
| 包内可执行 | 解包后运行 `audiocpp_cli.exe --version` | 输出含 `backends:` 且含 `cuda` |
| 五件套齐全 | 解包目录找 `ggml-cuda.dll`、`cudart64_12.dll`、`cublas64_12.dll`、`cublasLt64_12.dll`、`cufft64_11.dll` | 5/5 存在 |
| 清单回填 | 读 `local_cdn_root/manifest.json` | 新条目 `gpuArch/name/size/sha256/downloadUrl` 与实际文件一致 |
| 体积 | `Get-Item` + `Get-FileHash` | 记录到验收单（供容量规划） |

### 3.4 完成标准
`manifest.json` 共 4 个包（7.5 / 8.6 / 8.9 / 12.0），`packages/` 下 4 个 `tar.zst`，无占位条目。

---

## 4. T2：真机显卡分流

### 4.1 用例矩阵

| 用例 | 机器 | 预期档位 | 关键证据 |
|---|---|---|---|
| G1 | N 卡 sm86，清单有 8.6 | CUDA | 状态卡片「CUDA」；`runtime.json` 的 `gpuArch/cudaVersion`；日志 `backend=cuda` |
| G2 | N 卡 sm75，清单有 7.5 | CUDA | 同上，`gpuArch=7.5` |
| G3 | N 卡 sm89，清单有 8.9 | CUDA | 同上，`gpuArch=8.9` |
| G4 | N 卡 sm120，清单有 12.0 | CUDA | 同上，`gpuArch=12.0` |
| G5 | N 卡 sm89，清单临时删掉 8.9 | Vulkan（DML 档） | 卡片「DML (Vulkan)」；日志写明无匹配包 |
| G6 | N 卡但算力低于 minSupportedArch（如 sm61） | Vulkan | 不下载；日志写明架构不受支持 |
| G7 | AMD 独显 | Vulkan | 不探测 NVIDIA；`vendor=amd` |
| G8 | Intel 核显 / 无独显 | Vulkan（必要时 CPU） | 不崩溃；卡片显示降级档 |
| G9 | N+A 混合显卡 | CUDA（优先 N 卡） | 日志显示选中的是 N 卡 |
| G10 | 手动选择架构 | 指定架构 | 选择后按该架构下载/降级，重启后保持 |

### 4.2 失败注入（每个至少一次）

| 注入 | 预期 |
|---|---|
| 清单 `sha256` 改错 | 三轮校验失败后降级，缓存不转正，临时文件清理 |
| 清单指向 404 | 不崩溃，降级，日志可追踪 |
| 下载中断（拔网/暂停服务） | `runtime.log` 记录中断；恢复后续传 |
| 磁盘不足 | 预检查拦截，提示磁盘空间，不开始下载 |

### 4.3 完成标准
G1~G10 全部有记录；G5~G8 的降级档不出现崩溃；所有机器都能进入 Studio 正常使用。

---

## 5. T3：端到端更新

### 5.1 准备
1. 用 0.5.0 安装包在测试机安装（记录当前 `versionCode=500`）。
2. 准备一个 `versionCode=501` 的测试安装包（可只改版本号重打包），放进静态服务 `update/`。
3. 更新 `update-manifest.json`（可用 `write-update-manifest.mjs` 或 `pnpm manifest:hash --file` 等价写法）。
4. 应用内 `HHAI_LAN_DEBUG=1`、`HHAI_LAN_BASE=http://<测试机可达的静态服务>`。

### 5.2 用例

| 编号 | 场景 | 预期 | 证据 |
|---|---|---|---|
| U1 | 新版本可选更新 | 卡片提示新版本；下载→校验→拉起 NSIS；重启后 501 | 卡片截图、安装器进程、版本号 |
| U2 | `forceUpdate: true` | 全屏遮罩不可关闭；更新完成前无法操作 | 截图 + 日志 |
| U3 | 清单 sha256 改错 | 拒绝安装并删除已下载包；提示校验失败 | 日志 + `updates\` 目录 |
| U4 | 下载中断后续传 | 从断点继续；完成后 sha256 一致 | 日志 Range 记录 |
| U5 | `downloadUrl` 404 | 报错不崩溃；可重试 | 卡片 + 日志 |
| U6 | 断网启动 | 不阻断启动；更新检查失败仅提示 | 日志 |
| U7 | 上游通道 | 全程无 npm `openfilm` 更新提示；`POST /api/update` 返回 409 `{code:'app'}` | 截图 + 接口返回 |
| U8 | 版本回退 | 安装 501 后把清单改回 500 | 不提示降级 |

### 5.3 完成标准
U1~U8 通过；安装器能被 `spawn detached` 拉起并完成静默/交互安装；`%APPDATA%\HHAIStudio\logs\runtime.log` 可完整复盘。

---

## 6. T4：局域网点位与 CDN

### 6.1 目录与协议

```
<base>/
├─ manifest.json
├─ packages/            # 4 个 tar.zst
└─ update/
   ├─ update-manifest.json
   └─ HHAIStudio-v0.5.0-setup.exe
```

| 项 | 要求 |
|---|---|
| Range | `Accept-Ranges: bytes`，支持 `206` |
| 缓存 | `manifest.json` / `update-manifest.json` 短缓存（≤60s）；`packages/*.tar.zst` 长缓存 + 版本文件名 |
| HTTPS | 线上 base 必须 HTTPS；证书链完整 |
| 权限 | 静态只读；安装包与包目录对测试网段可读 |

### 6.2 上线步骤
1. 用 `local_cdn_root` 整体同步到点位目录。
2. 改 `HHAI_LAN_BASE` 指向新地址，两台机器同时启动下载，验证并发与带宽。
3. 断点续传演练：中途停服务 30s 再恢复。
4. 线上切换：`HHAI_LAN_DEBUG=0`，`HHAI_ONLINE_BASE` 指向 CDN，重跑 U1 + G1。
5. 回滚演练：把 base 改回内网，确认 60s 内清单回退且不影响已装版本。

### 6.3 完成标准
内网两台机并发下载成功；Range 生效；CDN 切换后更新可用；回滚可执行且记录完整。

---

## 7. 证据与留档

- 目录：`qa/real-device/<T编号>-<机器名>-<yyyyMMdd>/`
- 内容：状态卡片截图、`runtime.log`、诊断导出（`diagnostics-<ts>.txt`）、清单片段、`Get-FileHash` 输出、`audiocpp_cli --version` 输出。
- 大文件（安装包、tar.zst）只留指纹，不入库；`local_cdn_root/packages/*.tar.zst` 已在 `.gitignore` 中。
- 每完成一项，在立项书 §8 与交付说明 §5 的对应行更新为「真机 PASS（机器/日期）」。

---

## 8. 回归门禁（每轮真机验收前跑一遍）

```powershell
powershell -ExecutionPolicy Bypass -File qa\update\verify-no-update-channel.ps1
cd apps\desktop; node --test src/*.test.mjs src/runtime/*.test.mjs scripts/*.test.mjs
node <清单校验脚本>   # 用 runtime/manifest.mjs 的 validate* + matchCudaPackage
```

门禁口径：A~F 全过、SKIP 0、豁免 0；桌面端 0 fail。

---

## 9. 完成定义（DoD）

- [ ] T1：4 个架构包 + 清单一致，每包 `--version` 含 `cuda`
- [ ] T2：G1~G10 + 4 项失败注入全部有记录，无崩溃
- [ ] T3：U1~U8 全过，强更门与 SHA 拒绝可复现
- [ ] T4：内网并发 + Range + CDN 切换 + 回滚演练完成
- [ ] 证据归档到 `qa/real-device/`，立项书/交付说明状态更新
- [ ] 已知限制复核：Vulkan 档的引擎崩溃/OOM 是否仍存在，结论写回交付说明 §6

---

## 10. 风险与回滚

| 风险 | 处置 |
|---|---|
| 某架构包不可用 | 从清单删除该条目，客户端自动降级到 Vulkan，不影响其他机型 |
| 更新失败导致无法启动 | 保留上一版安装包；重装覆盖（`perMachine=false`，不删用户数据） |
| CDN 故障 | `HHAI_LAN_DEBUG=1` 切回内网 base，清单短缓存保证快速生效 |
| SmartScreen 拦截 | 0.5.0 不签名，验收单注明「更多信息 → 仍要运行」，不作缺陷 |
| 测试包污染正式清单 | 测试版本用独立 `--out` 清单或测完立即还原，验收前核对第 0 节指纹 |
