# 运行时通道门禁（CUDA 按需下载 + 自动更新）

判六件事（A~F），对应 0.5.0 的新口径：**自有 CUDA 按需下载 + 自有更新通道，安装包不内置 CUDA，上游通道不回流**。

需求源：`docs` 外的《HHAIStudio-CUDA 按需下载与自动更新需求文档》；工单《HHAIStudio-自动更新改造工单》。

## 跑法

```powershell
# 默认：源码 + 构建脚本 + 运行期 + 默认产物目录（.release\win-x64\out 与本机安装目录）
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\update\verify-no-update-channel.ps1

# 只判指定产物目录（逗号分隔多个）
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\update\verify-no-update-channel.ps1 -Product D:\some\out,D:\other\out

# 完全不扫产物
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\update\verify-no-update-channel.ps1 -SkipProduct
```

| 参数 | 作用 |
| --- | --- |
| `-Root <dir>` | 仓库根，默认 `D:\HHAiStudio` |
| `-Product <dir>` | 显式指定产物目录（逗号分隔）。不给时默认 `apps\desktop\.release\win-x64\out` 与 `%LOCALAPPDATA%\Programs\HHAIStudio`（存在才扫） |
| `-SkipProduct` | 不扫任何产物目录 |

| 退出码 | 含义 |
| --- | --- |
| 0 | 全过（含豁免） |
| 1 | 有不过的项（打印 `文件:行号 → 命中内容`） |
| 2 | 用法 / 配置错（关键文件缺失、豁免文件不是合法 JSON） |

记录文件：`qa\update\.last-run-<yyyyMMdd-HHmmss>.txt`（UTF-8 无 BOM + 纯 LF）。门禁**只读**：不构建、不装包、不改文件。

## 六组检查

| 组 | 判什么 | 怎么判 |
| --- | --- | --- |
| **A 旧通道** | 没有 `electron-updater` / `autoUpdater` / `nativeUpdater`，没有旧 `updates.mjs` / `update-*.mjs`；**构建脚本没有 Windows 签名分支** | 扫 `apps\desktop\src` 的 `.mjs/.cjs`（不含测试）；另读 `release.mjs` 与 `build-windows-release.ps1`，命中 `--sign=` / `--sign-pass=` / `windows-signing` / `check-signatures` / `signing-plan.json` / `WIN_CSC_LINK` / `CSC_LINK` 即不过（注释行不算） |
| **B 地址集中** | 地址只在 `src\runtime\config.mjs` | 扫业务源码（排除 `runtime\`、`scripts\`、`i18n\`），不得出现 `192.168.` / `cdn.example.com` / `/manifest.json` / `update-manifest.json`；同时要求配置层含 `HHAI_LAN_DEBUG`、`HHAI_LAN_BASE`、`HHAI_ONLINE_BASE` 与两条清单路径 |
| **C 接线** | `main.mjs` 创建并注册 runtime manager；`preload.cjs` 暴露 runtime 与 `updater:check`；`main.mjs` 广播 `UPDATER_PROGRESS`；`manager.mjs` 含 `runCuda / checkUpdate / downloadNow / installNow` | 读文件用正则找接线点，缺一即不过 |
| **D 包体** | 安装包与产物不含 CUDA Runtime / CUDA kernel DLL | `release.mjs` 的随包白名单不得含 `ggml-cuda.dll` / `cudart64_12.dll` / `cublas64_12.dll` / `cublasLt64_12.dll` / `cufft64_11.dll`，且必须保留「包体不得含 CUDA」的断言；产物目录递归找同名 DLL 与 `cudnn*.dll` / `nvrtc*.dll` |
| **E 清单** | `local_cdn_root\manifest.json` 与 `local_cdn_root\update\update-manifest.json` 字段齐全，路径与配置层一致 | CUDA 清单要求 `os/arch/gpuArch/name/cacheDirName/archiveName/size/sha256/downloadUrl`；更新清单要求 `latestVersion/versionCode/size/sha256/downloadUrl`；`sha256` 必须 64 位十六进制 |
| **F 更新语义** | 更新器用 `versionCode` 比较、支持 `forceUpdate`、下载后校验 `sha256`，且不引入 `electron-updater` | 读 `runtime\updater.mjs` 找三个关键字与禁用依赖 |

## 豁免

`qa\update\update-channel-exemptions.json`，当前 `exemptions` 为空数组。命中豁免会在报告里单列 `[豁免]` 并写明理由；`expires` 到期即失效。

```json
{
  "exemptions": [
    {
      "file": "apps/desktop/src/some-file.mjs",
      "pattern": "某个例外",
      "reason": "为什么豁免",
      "expires": "2026-12-31"
    }
  ]
}
```

- `file`：相对仓库根的路径，支持 `*` 通配。
- `pattern`：匹配该行的正则；不写则只按文件匹配。
- 注释行（`//`、`*`、`/*`、`#`、`<!--`）不参与判定。

## 接在哪条流程里

已接进 `qa\run-all.ps1`，编号 `3.5`（阶段1 门禁之后、G-2 之前），只读源码与产物，几秒跑完。

## 已知边界

- **E 组校验的是字段与路径**，不验证远端包真的可下载；真实下载与 NSIS 拉起安装属于交付机项。
- **D 组只认文件名**（五件套与 `cudnn*` / `nvrtc*`），不分析 asar 内容；CUDA 包本身放在 `local_cdn_root\packages`，不进安装包。
- **只覆盖 Windows 桌面端**（`apps\desktop`）；macOS 的打包配置在同一个 `release.mjs` 里，仅 A 组覆盖到。
- **A 组的签名针扫的是构建脚本**，不扫文档；历史文档里「签名开关保留备用」的记载属旧快照，不代表现状。
