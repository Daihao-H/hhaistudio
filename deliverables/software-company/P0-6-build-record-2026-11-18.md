# P0-6 正式重建记录 · HHAIStudio 0.4.0（win-x64）

日期：2026-11-18 ｜ 执行：g2-update ｜ 工程：D:\HHAiStudio

## 最终产物（以本条为准）

| 项 | 值 |
|---|---|
| 安装包路径 | `D:\HHAiStudio\.release\build-040\out\HHAIStudio-Setup-x64.exe` |
| 字节数 | **491,935,238 B** |
| SHA256 | **cb588f8de9d8cda56e258adb8403d6d8c34954d6f7da887711bfa5be8c472c72** |
| mtime | 2026-11-18 11:25:27.883 |
| 不可变副本 | `apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.4.0-cb588f8d.exe` |
| pack-audit 报告 | `apps\desktop\.release\artifacts\D90AA641-pack-audit.txt`（另 cb588f8d-pack-audit.txt） |
| pack-audit 指纹 | D90AA641（内容哈希，与 exe sha256 不同域） |

## 构建链
- 命令：`node apps\desktop\scripts\release.mjs --platform=win --work-dir=.release\build-040`
- 环境：`OPENFILM_DOWNLOAD_MIRROR=https://ghfast.top`、`ELECTRON_MIRROR=https://registry.npmmirror.com/-/binary/electron/`、`ELECTRON_CUSTOM_DIR=v44.9.3`、`OPENFILM_PLAYWRIGHT_CACHE=%LOCALAPPDATA%\ms-playwright`
- Windows 下 `execFileSync('npm'/'pnpm')` 需 shim：`PATH` 前置 `apps\desktop\.release\shim` + `NODE_OPTIONS=--require ...\shim.cjs`（.cmd 无 shell 无法 spawn）
- 构建耗时 ~7m42s，BUILD_EXIT=0；electron 44.9.3；electron-builder 26.15.3；unsigned（无证书）

## pack-audit（exit 0）
- stage：21340 文件 / 439.6 MB（460,966,646 B）/ .bak-* 0
- source：2718 文件 / 485.7 MB / .bak-* 0
- extra(runtime)：328 文件 / 566.4 MB / .bak-* 0
- Top: e5 model_quantized.onnx 112.8MB、birefnet model.onnx 93.9MB、ort wasm 14.2MB、e5 vocab.bin 5.3MB
- 结论：PASS

## 关键随包件（在 win-unpacked 内实测）
- e5：`resources\app.asar.unpacked\node_modules\openfilm\library\models\multilingual-e5-small\` → model_quantized.onnx 118,308,185 B、vocab.bin 5,581,385 B
- onnxruntime-web-1.31.1 三件（ort.wasm.min.mjs / ort-wasm-simd-threaded.mjs / .wasm）
- audiocpp：`resources\runtime\audiocpp\` 22 文件，audiocpp_cli.exe 86,267,392 B
- birefnet-lite：model.onnx 98,451,949 B

## 产物清白
- 无 app-update.yml / latest.yml（win-unpacked 内 0）
- 无 .bak-*（stage 0）
- openfilm.dev 仅出现在防御性名单/元数据（package.json homepage、TRADEMARK 邮箱、upstream-links 的 UPSTREAM_HOSTS 名单常量），无更新源 URL，无渲染出链
- asar 内 main.mjs 已核实为修复版（launch.dismiss=0，无 startUpdates/installAtLaunch）

## 三条门禁（最终产物）
| 门禁 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| 中文-only | `verify-locale-only.ps1 -Product <win-unpacked>` | **0** | 全过 |
| 外链白名单 | `verify-brand-links.ps1` | **0** | PASS |
| 阶段1 | `verify-stage1.ps1 -StudioPort 4757 -StudioKey <key>` | **0** | 核心 58 通过 / 0 失败 / 3 警告 |

## 首版构建作废说明
首版（.release\build-040 第一次）出包 492,576,858 B / a511faea，但 main.mjs:574 有一处 P0-3 漏删的 `launch.dismiss()`（installAtLaunch 已删，launch 变量不存在）→ 启动即 ReferenceError。已修复并**重建**，首版及其实测产物已删除，不可交付。终版为 cb588f8d。

## 旧包未动
`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe` = 313,600,554 B / mtime 2026-11-17 05:06:00 / sha256 ef99e4a348ed99c4…edc14d（全程未变）。
