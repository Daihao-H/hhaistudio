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


## Tools3000 Recorder Worker

The desktop app bundles and distributes the following independent program component, licensed under the GNU General
Public License v3.0.

| 项 | 内容 |
| --- | --- |
| 组件名称 | Tools3000 Recorder Worker（Tools3000 的裁剪定制版本） |
| 上游项目 | https://github.com/yuan278501381/Tools3000 |
| 上游版本 | v1.6.42（本产品锁定此版本，不追踪上游后续提交） |
| 上游作者 | Copyright (c) 2026 Yy1 (yuan278501381) & Tools3000 contributors |
| 本产品修改 | Copyright (c) 2026 HHAIStudio contributors |
| 许可证 | GNU General Public License v3.0 |
| 许可证全文 | 随组件提供于 `LICENSE-GPL-3.0.txt` |
| 组件源码 | https://github.com/Daihao-H/tools3000，或可向 1159654881@qq.com 书面索取 |

### 修改内容说明

对上游 v1.6.42 的修改仅限于新增无窗口录制入口，未改动上游既有行为：

1. `src/capture/CaptureWorkerCommon.h` — 新增 Worker 模式常量 `kModeRecord`。
2. `src/capture/CaptureWorkerEntry.cpp` — 在策略表中注册 `record` 模式。
3. `src/capture/RecordWorker.h` / `RecordWorker.cpp` — 新增文件（无窗口录制入口）。
4. 构建产物 — 仅打包 `Plugin_Capture` 及其运行期依赖，移除其余插件。

对应源码已按 GPL-3.0 第 6 条以源码形式提供。

### 隔离说明

该组件与本产品主体通过**进程边界**通信：本产品以命令行参数启动该组件进程，
通过标准输入输出与磁盘文件交换数据，不与其进行动态链接、静态链接或共享地址空间。
本产品主体（HHAIStudio）为独立作品，依据 MIT 许可证分发，不受 GPL-3.0 约束。
该组件为独立可执行程序，用户亦可单独获取其源码并自行编译替换。
