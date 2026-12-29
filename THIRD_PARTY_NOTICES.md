# Third-party notices

## The project this one comes from

This project is built on **OpenFilm** (https://github.com/openfilm), the open-source AI video agent, released under
the MIT License, © the OpenFilm contributors. The design and the code carried over from it remain their work; the
changes made here are ours. See `LICENSE`.

Studio's editor (`studio/ui/dist`) bundles:

- **Inter** by Rasmus Andersson, via `@fontsource-variable/inter`: SIL Open Font License 1.1
  (https://openfontlicense.org).
- **React** and **React DOM**: MIT License, © Meta Platforms, Inc. and affiliates.
- **Lucide** icons (`lucide-react`): ISC License, © Lucide Contributors.

The CLI depends on **playwright-core** (Apache License 2.0), which downloads a headless Chromium on first use.

## Fonts shipped with the desktop app

The installer carries free fonts for the caption and text tools: 27 files, 24 families, all under the SIL Open Font
License 1.1, which allows commercial use and redistribution. The app installs them into the current user's font folder
on first start (`%LOCALAPPDATA%\Microsoft\Windows\Fonts`, registered under HKCU — no administrator, nothing machine
wide), so the font menu, the canvas and the exported film all draw with the same faces. Each licence text is shipped
beside them in `<install folder>\resources\fonts\licenses`.

| 家族 | 文件 | 许可 |
| --- | --- | --- |
| Noto Sans SC 思源黑体 | NotoSansSC-Variable.ttf | OFL 1.1 |
| Noto Serif SC 思源宋体 | NotoSerifSC-Variable.ttf | OFL 1.1 |
| LXGW WenKai 霞鹜文楷 | LXGWWenKai-Light / Regular / Medium.ttf | OFL 1.1 |
| Smiley Sans 得意黑 | SmileySans-Oblique.ttf | OFL 1.1 |
| ZCOOL QingKe HuangYou 站酷庆科黄油体 | ZCOOLQingKeHuangYou-Regular.ttf | OFL 1.1 |
| ZCOOL XiaoWei 站酷小薇体 | ZCOOLXiaoWei-Regular.ttf | OFL 1.1 |
| ZCOOL KuaiLe 站酷快乐体 | ZCOOLKuaiLe-Regular.ttf | OFL 1.1 |
| Ma Shan Zheng 马善政毛笔楷书 | MaShanZheng-Regular.ttf | OFL 1.1 |
| Zhi Mang Xing 志莽行书 | ZhiMangXing-Regular.ttf | OFL 1.1 |
| Long Cang 龙藏体 | LongCang-Regular.ttf | OFL 1.1 |
| Liu Jian Mao Cao 柳建毛草 | LiuJianMaoCao-Regular.ttf | OFL 1.1 |
| Noto Sans TC 思源黑体（繁） | NotoSansTC-Variable.ttf | OFL 1.1 |
| Noto Serif TC 思源宋体（繁） | NotoSerifTC-Variable.ttf | OFL 1.1 |
| Iansui 芫荽 | Iansui-Regular.ttf | OFL 1.1 |
| Huninn 粉圆 | Huninn-Regular.ttf | OFL 1.1 |
| Bebas Neue / Anton / Oswald / Playfair Display / Montserrat / Inter / JetBrains Mono / Pacifico / Lobster / Righteous | 同名 .ttf | OFL 1.1 |

字体本体不入库（公开可重下的二进制，约 200 MB）：清单见 `apps/desktop/assets/fonts.json`，哈希锁见
`fonts.lock.json`，`node apps/desktop/scripts/fetch-fonts.mjs` 取齐并逐份保存许可正文。

## Screen capture helper (OpenScreen `wgc-capture`)

The desktop app bundles and distributes the following independent program component, licensed under the MIT License.

| 项 | 内容 |
| --- | --- |
| 组件名称 | `wgc-capture.exe` / `cursor-sampler.exe`（OpenScreen 的 Windows 采集 helper） |
| 上游项目 | https://github.com/getopenscreen/openscreen |
| 上游版本 | v2.5.0（本产品锁定此版本，不追踪上游后续提交） |
| 上游作者 | Copyright (c) OpenScreen contributors |
| 本产品修改 | Copyright (c) 2026 HHAIStudio contributors |
| 许可证 | MIT |
| 许可证全文 | 随组件提供于 `apps/desktop/native/wgc-capture/LICENSE`（随包在 `resources/wgc-capture/` 同目录） |
| 组件源码 | https://github.com/Daihao-H/hhaistudio 下的 `apps/desktop/native/wgc-capture/`（含本产品的补丁） |

### 修改内容说明

上游源码的子集（只保留 `wgc-capture` 与 `cursor-sampler` 两个目标，砍掉上游 7 个测试目标），改动集中在三处，
源码里以 `HHAIStudio patch` 注释标注：

1. `src/mf_encoder.h` / `src/mf_encoder.cpp` —— 编码器新增裁剪矩形（`cropX/cropY/cropWidth/cropHeight`）：
   用 VideoProcessor 的源矩形同时完成裁剪与缩放，于是"录屏幕的一块"不需要先整屏录再后裁。
2. `src/main.cpp` —— 配置新增同名四个键（+ 缺省时按尺寸判定 `hasCrop`），采集尺寸按裁剪后的宽高算，
   摄像头那条编码器不裁剪。
3. `CMakeLists.txt` —— 只保留两个产物目标。

二进制不入库：由 `node apps/desktop/scripts/build-wgc-helper.mjs` 在 Windows 上现场编译（MSVC + Windows SDK），
产物落在 `apps/desktop/runtime/wgc-capture/`，打包时随 `resources/wgc-capture/` 一起发。

### 隔离说明

该组件与本产品主体通过**进程边界**通信：本产品以命令行参数传入一份 JSON 配置启动该组件进程，
通过标准输入（`stop`/`pause`/`resume` 命令）与标准输出（NDJSON 事件）交换数据，不与其进行动态链接、
静态链接或共享地址空间。该组件本身静态链接 CRT、不依赖任何随包 DLL。

## Motion engine (betterAfterEffects `BAE`)

The desktop app bundles and distributes the following independent program component, licensed under the
Apache License 2.0.

| 项 | 内容 |
| --- | --- |
| 组件名称 | `bae.exe`（含 `shaders/` 预编译着色器与 `ThirdPartyNotices/`） |
| 上游项目 | https://github.com/FELIXDAD/betterAfterEffects |
| 上游版本 | v0.2.6 `BAE-0.2.6-x86_64-windows.zip`（本产品锁定此版本发行二进制，不追踪上游后续提交） |
| 上游作者 | Copyright the betterAfterEffects contributors |
| 本产品修改 | 未修改二进制；仅以独立进程启动，并用自有 10 KB helper 把它的窗口重挂进主窗口 |
| 许可证 | Apache License 2.0 |
| 许可证全文 | https://www.apache.org/licenses/LICENSE-2.0；上游随包的 `ThirdPartyNotices/`（其自身依赖的第三方许可正文）原样随发 |
| 组件源码 | https://github.com/FELIXDAD/betterAfterEffects（未随本产品分发源码） |

### 修改内容说明

本产品不修改、不重新链接、不重打包该组件：`bae.exe` 与其 `shaders/` 按上游发行包原样随包，位于
`resources/bae/`。仅由 `apps/desktop/src/bae.mjs` 以命令行（`bae --project …`、`bae render …`、`bae mcp`）启动；
`resources/bae-host/baeHost.exe` 是本产品自有的独立程序（C# 11 KB，源码在 `apps/desktop/native/bae-host/`），
只用 Win32 `SetParent` 把 BAE 的顶层窗口挂进主窗口的客户区，不链接 BAE 的任何代码。

### 隔离说明

与该组件的交互全部跨进程：命令行参数与 `%LOCALAPPDATA%\BAE\` 下的状态文件（工程、MCP 端点、日志），
渲染产物以文件回传。不存在动态链接、静态链接或共享地址空间。Apache-2.0 不要求本产品整体开源，
但要求保留其许可证与通告；本文件与随包的 `ThirdPartyNotices/` 即为此项。

## 程序化影片引擎（Bloodshot `films/`）

桌面端随包分发以下独立程序组件与它的渲染依赖，主组件以 MIT 许可发布。

| 项 | 内容 |
| --- | --- |
| 组件名称 | `films/*.exe`（一片一个原生可执行文件，当前为 `celadon` 与 `copper_relay`）、`win/bin/*.dll`，以及影片编码要用的 `win/bin/ffmpeg.exe`、`win/bin/ffprobe.exe` |
| 上游项目 | https://github.com/anomalyco/bloodshot |
| 上游版本 | v0.1.0；工具链 pin `blood 0.0.23`（`scripts/BLOOD_SHA=f3fc22cb0beab5bef698feaf274a7d472deb61af`） |
| 上游作者 | Copyright the Bloodshot contributors |
| 本产品修改 | `copper_relay.blood` 加了三条可编辑参数（`bpm` / `lamp` / `travel`），并保持默认值下的画面与原模板一致；其余影片按上游示例原样编译。二进制由上游工具链本地编译，未改引擎本体 |
| 许可证 | MIT（正文随发：`resources/bloodshot/Bloodshot-LICENSE.txt`） |
| 组件源码 | https://github.com/anomalyco/bloodshot（本产品未随包分发其源码） |
| 上游第三方通告 | 随发：`resources/bloodshot/Bloodshot-THIRD-PARTY-NOTICES.md`（OFL 字体、NASA LROC/LOLA 月球数据、LTC sheen 查表 Apache-2.0、Mie 散射相位 MIT、AVBD 接触势 MIT 等） |

### 随包的渲染依赖

影片程序是独立进程，靠同目录 DLL 运行（`resources/bloodshot/win/bin/`）。这些 DLL 由上游的 Windows 构建脚本
按下列口径取得，本产品不修改：

| DLL | 上游 | 许可 |
| --- | --- | --- |
| `avcodec-62` / `avformat-62` / `avfilter-11` / `avutil-60` / `swscale-9` / `swresample-6` / `avdevice-62` | FFmpeg，**LGPL 版构建**（构建脚本固定 `-FfmpegLicense lgpl`，不含任何 GPL 组件） | LGPL（正文随发：`resources/bloodshot/FFmpeg-LICENSE.txt`，构建口径 `ffmpeg-flavor.txt` 记 `lgpl`） |
| `wgpu_native.dll` | wgpu-native（Rust wgpu 的 C API） | Apache-2.0 / MIT 双许可 |
| `ffmpeg.exe` / `ffprobe.exe` | FFmpeg，同一份 **LGPL 版共享构建**（`--enable-shared`、`--disable-libx264 --disable-libx265 --disable-libfdk-aac`，不含 GPL 组件） | LGPL（正文同上） |

影片进程自己 `spawn` 这份 `ffmpeg.exe` 做编码，所以它必须和 DLL 一起随包；端用户的机器不需要另装 FFmpeg。

### 隔离说明

与本产品主体的关系只有两处，均为进程外：HHAIStudio 用命令行参数启动某个 `films/*.exe`（`-o`、`--size`、`--fps`、
`--backend nvenc`、`--set NAME=VALUE` …），读它的标准输出取进度；渲染结果是一个 MP4 文件，落进工程
`assets/blood/` 后进素材库与时间轴。不存在动态链接、静态链接或共享地址空间——影片进程只在启动时按自身
`PATH` 找到那份 LGPL 版 FFmpeg DLL。因此 LGPL 组件保持可替换（换 `win/bin` 下同名 DLL 即可），本产品主体
不因其承担开源义务；FFmpeg 的 LGPL 正文与其构建口径随包提供，供接收者核对。



