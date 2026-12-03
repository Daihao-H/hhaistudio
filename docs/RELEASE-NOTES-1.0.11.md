# HHAIStudio 1.0.11 发布记录

> 状态：Windows x64 构建与验证记录；未签名、无自动更新、人工分发。
> 日期：2026-12-03。
> 上一版：1.0.10（其说明已转为历史档案）。

## 1. 本版内容

- 音效库：组合筛选、排序、搜索建议、相似音效、文件夹与标签整理。
- 声音转化：人声分离、变调、降噪、统一响度及本机音色转换。
- 在线音乐：Mozart AI MCP 登录、会话持久化与自动续期。
- 本地生成：H3 视频基础模型/加速器、种子与最长 15 秒片段；生成耗时实测面板。
- 性能与稳定性：SFX 向量补齐按分片处理、启动延后读取可选素材、模型/语音状态共享、空闲配音引擎回收。
- 桌面构建：剔除并复检非 Windows x64 原生库；新增完整 Playwright E2E 入口并接入 CI/release。

## 2. 版本与源码

三个 workspace 包统一为 `1.0.11`：`@openfilm/desktop`、`openfilm`、`@openfilm/shared`。
workspace 自身版本不写入 `pnpm-lock.yaml`，本次无需修改依赖锁。

发布提交：<!-- RELEASE_COMMIT -->。

## 3. 测试

| 检查 | 结果 |
|---|---|
| `openfilm` 全量单元/接口测试 | 3492 项：3463 通过、0 失败、29 跳过（约 20 分 07 秒） |
| Studio 类型检查（server + UI） | 通过 |
| shared 测试 | 24/24 通过 |
| 桌面端测试 | 全量串行运行时 `chat-audio-ui` 首次按需编译超过 8 秒；已将首次导航超时放宽到 60 秒（交互仍为 8 秒），最终全量结果待复跑回填 |
| 发布门禁 | 原生库裁剪 6/6；更新通道与上游地址防护 12/12；更新说明 6/6 |
| `pnpm check:pack` | 通过，openfilm 1.0.11 共 1976 个发布文件 |
| 语言门禁 `-SkipProduct` | exit 0；es/ja/ko 词条数缺口为已知 P2 WARN |
| Playwright E2E | 30 个文件、79 项：73 通过、0 失败、6 跳过；临时多语言 UI 构建成功且已清理，未改写中文 `dist` |

## 4. 构建输入

- Node：`D:\HHAiStudio\tools\node\node.exe` 22.23.5（不要用系统 Node 25 执行 Windows 打包）。
- Electron：44.9.3，使用本机 `apps/desktop/node_modules/electron/dist`。
- FFmpeg：使用已验证的 `.release/build-040/runtime/ffmpeg`。
- 浏览器：`%LOCALAPPDATA%\ms-playwright`。
- 音频引擎：`F:\HHAiAudio\deps\audio.cpp\vulkan`，只随包 CPU/Vulkan 基础运行时；CUDA 仍按需下载。
- 完整模型与离线 runtime 沿用现有标准包，不做未经决策的删减。

## 5. 产物

<!-- ARTIFACT_RESULT -->

## 6. 已知限制与放行边界

- 安装包按既定决策不签名，首次运行可能出现 SmartScreen 提示。
- 本版无自动更新通道，仍需人工下载并覆盖安装。
- 非中文源码词包存在已知词条缺口；对外构建仅包含简体中文，不影响本次中文交付。
- 本机音频、视频与模型能力仍受模型权重、显存和授权条件约束；“代码已实现”不等于所有硬件组合均已实测。
- 构建期导入、原生库加载、打包态 Node 冒烟和健康检查不能替代完整人工 QA。安装后的 D1–D8、图标、实际音视频生成与登录持久化仍须按发布清单留证；未执行的项目保持“未验证”，不得沿用上一版结论。
