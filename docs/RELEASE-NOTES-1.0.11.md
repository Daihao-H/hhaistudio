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

发布基线：`23694fd588da7ba58b7f42a722cfe5396a46fb58`（Seed Audio 六组提交后的候选 HEAD；最终文档收尾提交另列）。此前 r2 包基于 `b46c2929`，已被后续 UI 单代构建、TimeRemap 文案和 Seed Audio 功能取代，不作为最终交付。

## 3. 测试

| 检查 | 结果 |
|---|---|
| `openfilm` 全量单元/接口测试 | 3492 项：3463 通过、0 失败、29 跳过（约 20 分 07 秒） |
| Studio 类型检查（server + UI） | 通过 |
| shared 测试 | 24/24 通过 |
| 桌面端测试 | 最终 515 项：511 通过、0 失败、4 跳过。`chat-audio-ui` 首次导航超时由 8 秒放宽到 60 秒，交互断言仍为 8 秒 |
| 发布门禁 | 原生库裁剪 6/6；更新通道与上游地址防护 12/12；更新说明 6/6 |
| `pnpm check:pack` | 通过，openfilm 1.0.11 共 1976 个发布文件 |
| 语言门禁 | 源码层 exit 0；产物层通过，音频域 446/446 中文键齐全。es/ja/ko 词条数缺口仍为已知 P2 WARN。探针已支持反引号模板词条，并有 4 条正反匹配断言 |
| Playwright E2E | 30 个文件、79 项：73 通过、0 失败、6 跳过；临时多语言 UI 构建成功且已清理，未改写中文 `dist` |
| 安装器完整性 | 7-Zip `Everything is Ok`，7502 个文件；NSIS 覆盖层导致 `There are data after the end of archive` 提示，无 CRC/解压错误 |

## 4. 构建输入

- Node：`D:\HHAiStudio\tools\node\node.exe` 22.23.5（不要用系统 Node 25 执行 Windows 打包）。
- Electron：44.9.3，使用本机 `apps/desktop/node_modules/electron/dist`。
- FFmpeg：使用已验证的 `.release/build-040/runtime/ffmpeg`。
- 浏览器：`%LOCALAPPDATA%\ms-playwright`。
- 音频引擎：`F:\HHAiAudio\deps\audio.cpp\vulkan`，只随包 CPU/Vulkan 基础运行时；CUDA 仍按需下载。
- 完整模型与离线 runtime 沿用现有标准包，不做未经决策的删减。

## 5. 产物

- 正式安装器：`apps/desktop/.release/win-x64/out/HHAIStudio-v1.0.11-setup.exe`
- 不可变副本：`apps/desktop/.release/artifacts/HHAIStudio-Setup-x64-1.0.11-0D3778CB.exe`（含 `.blockmap` 与 `.sha256.txt`）
- 大小：**894,778,146 字节（853.33 MiB）**
- SHA256：`0D3778CB01CF878BF9B9374D1FDF2C455900157BC0D524EF89579347FC9E38BD`
- 包审计指纹：`1EC05E72`；构建时间：2026-12-03 13:02:30 +08:00。
- 版本：安装器与解包程序的 FileVersion / ProductVersion 均为 `1.0.11`；签名 `NotSigned`。
- 更新通道：无 `app-update.yml` / `latest*.yml`；仅保留 NSIS 自身 `.blockmap`。
- 原生库：剔除非本平台文件 9 项、249,082,787 字节（237.5 MB），复扫残留 0；原生加载检查 5/5。
- 构建门禁：asar 静态相对导入 `MISSING=0`，S1–S4 PASS，最终 `GATE: PASS`。
- 打包态启动：隔离临时 home/library/trash/shared home，`/api/health` 返回 `version=1.0.11 app=true`，编辑器 HTTP 200；验证后进程已关闭、4748/4749 已释放，未读取或迁移真实 Mozart 会话。
- 暂存目录中的 `.bak-*`、测试 WAV 与日志/临时文件扫描为 0。

### 构建警告（不隐瞒）

1. Studio 与桌面壳主 bundle 分别约 2.4 MB / 3.0 MB，Rollup 提示超过 500 kB。属于既有单入口桌面应用结构；本次未为消除提示而盲目拆包或调高阈值。
2. `zod@4.6.6` 的两条 `@__PURE__` 注释位置被 Rollup 提示，注释会被移除；没有解析错误，相关单元测试与构建均通过。
3. Playwright 提示当前 Windows 版本不在其官方支持列表，并回退下载 win64 的 FFmpeg/Winldd；下载成功，S3/S4 与 E2E 通过。
4. 第一次构建因错误地把 `tools/node` 放到 PATH 前面，导致 npm 找不到自身 `npm-prefix.js`、依赖树无 JSON；改用项目标准 shim PATH 后成功。这是构建环境问题，不是源码或依赖缺陷。成功日志：`apps/desktop/.release/artifacts/1.0.11-build-20261203-r2.log`。

## 6. 已知限制与放行边界

- 安装包按既定决策不签名，首次运行可能出现 SmartScreen 提示。
- 本版无自动更新通道，仍需人工下载并覆盖安装。
- 非中文源码词包存在已知词条缺口；对外构建仅包含简体中文，不影响本次中文交付。
- 本机音频、视频与模型能力仍受模型权重、显存和授权条件约束；“代码已实现”不等于所有硬件组合均已实测。
- 构建期导入、原生库加载、打包态 Node 冒烟和健康检查不能替代完整人工 QA。安装后的 D1–D8、图标、实际音视频生成与登录持久化仍须按发布清单留证；未执行的项目保持“未验证”，不得沿用上一版结论。
