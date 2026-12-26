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

