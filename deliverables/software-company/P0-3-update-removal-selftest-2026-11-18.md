# 自测记录 · P0-3 移除自动更新模块与 --feed 开关（含 #30 e5 随包补丁）

日期：2026-11-18 ｜ 执行：g2-update ｜ 工程：D:\HHAiStudio

## 一、验收标准逐条自测

| # | 验收标准 | 自测方法 | 结果 | 证据 |
|---|---|---|---|---|
| 1 | release.mjs 删除 `--feed` 开关及解析，传入即报错 | `node scripts/release.mjs --feed=...` / `--feed` | 通过 | 两种写法均 exit=1，抛「--feed 已移除：本版不含自动更新，不接受 --feed 开关。」 |
| 2 | 删除 FEED/updates/publish/latest.yml 校验分支 | grep release.mjs | 通过 | 无 FEED/feedArg/publish/latest.yml；构建日志「更新通道：无（本版不含自动更新）」 |
| 3 | 保留并扩展 assertNoUpstreamFeed 为产物期扫描 | 构造含 openfilm.dev 的 stage/out 跑 guard | 通过 | 见第三节「产物期扫描证据」；`release-guard.test.mjs` 10/10 pass |
| 4 | 菜单移除「检查更新…」「Beta 版更新」 | 读 menu.mjs + menu.test.mjs | 通过 | menu.mjs 无 updateItems；menu.test.mjs 10/10 pass，含「no update entry reaches the menu bar」 |
| 5 | 设置/关于页不再展示更新状态与通道选择 | 移除 host.update（bridge.ts） | 通过 | AboutGroup 分支：`studioHost?.update?.onState` 为 falsy → 走无更新的 AboutGroup |
| 6 | Studio 顶栏无「有新版本，重启安装」 | 移除 host.update | 通过 | `useHostUpdate()` 返回 null → UpdateButton 渲染 null |
| 7 | 不再 import/调用 electron-updater / nativeUpdater | grep + 删 6 模块 | 通过 | updates.mjs 等 6 模块已删；package.json 无 electron-updater |
| 8 | 删死代码 6 模块及测试 | 物理删除 | 通过 | updates/update-controller/update-menu/update-launch/update-channel/update-schedule + 5 个 .test.mjs + installing.html 已删 |
| 9 | 依赖移除并同步 lockfile | corepack pnpm@9.15.9 --lockfile-only | 通过 | electron-updater 三段全清；`--frozen-lockfile` → 「Lockfile is up to date」exit 0 |
| 10 | 签名代码保留不动 | grep | 通过 | `--sign`/`--sign-pass`/WIN_CSC_LINK/windows-signing.md 未动 |
| 11 | (P0-5) audiocpp 引擎随包 | 提取 copyAudioEngine 实跑 | 通过 | 22 文件 92.3 MiB，CUDA 0 命中，落位 runtime/audiocpp |
| 12 | (#30) e5 语义模型 5 文件随包 | 静态校验 + staged 探针 | 通过 | E5_SHIPS_OK (5/5)，落位 node_modules/openfilm/library/models/... |
| 13 | 不覆盖正式包 | stat+sha256 | 通过 | 313600554 B / ef99e4a348ed99c4…edc14d 不变 |
| 14 | 编码：UTF-8 无 BOM + 纯 LF | od + grep CRLF + JSON.parse | 通过 | package.json/lockfile 均 7b/6c 开头、LF-only、JSON.parse OK |

## 二、异常场景自测

| 场景 | 期望 | 结果 |
|---|---|---|
| `--feed=<url>` 传给 release.mjs | 明确报错，不静默接受 | exit=1，抛中文错误 |
| 裸 `--feed` | 明确报错 | exit=1 |
| staged product.json 含 openfilm.dev | 构建失败 | GUARD THREW（列出 offending 文件） |
| app-update.yml 含 openfilng.dev（错拼） | 构建失败 | GUARD THREW |
| 干净 stage（updates:""） | 构建通过 | guard 不抛（passed） |
| e5 源文件字节不符 / sha256 不符 | 抛错不出包 | 逻辑同 birefnet（bytes+sha256 双校验） |
| lockfile 与 package.json 不一致 | --frozen-lockfile 失败 | 同步后「Lockfile is up to date」 |

## 三、产物期扫描证据（构造含 openfilm.dev 的 staged 文件证明构建失败）

临时探针 `.release/p03-guard-probe/`（已删）：
- stage/node_modules/openfilm/product.json = `{"desktop":{"updates":"https://openfilm.dev/download/desktop"}}`
- out/win-unpacked/app-update.yml = `url: https://openfilng.dev/download/desktop/win/x64`

运行提取自 release.mjs 的 `assertNoUpstreamFeed(stage, out)`：
```
GUARD THREW (build would fail):
This build carries the upstream's update channel:
  apps\desktop\.release\p03-guard-probe\stage\node_modules\openfilm\product.json
  apps\desktop\.release\p03-guard-probe\out\win-unpacked\app-update.yml
Our users would install OpenFilm's app over ours. This edition has no update channel.
exit=0（harness 捕获到抛出即视为成功）
```
干净 stage（updates:""）→ guard 不抛。

## 四、涉及文件清单

### 修改
- apps/desktop/scripts/release.mjs（去 --feed/FEED/publish/latest.yml；日志「更新通道：无」；扩展 assertNoUpstreamFeed 产物扫描；新增 copyAudioEngine(P0-5)；新增 e5 复制段(#30)；注释同步 P0-2）
- apps/desktop/scripts/release-guard.test.mjs（新增 typo host / URL 边界 / 非 desktop.updates 的 product 字段用例）
- apps/desktop/scripts/capture-build-env.mjs（复核命令文案去 --feed）
- apps/desktop/src/main.mjs（去 startUpdates/installAtLaunch/update IPC/menu updates/hello.update/appReport channel）
- apps/desktop/src/menu.mjs（去 updateItems 与 Help 子菜单）
- apps/desktop/src/menu.test.mjs（去 update 断言；新增「无更新入口」；未用词白名单）
- apps/desktop/src/preload.cjs（去 onUpdate/restartToUpdate/updateState/checkForUpdate）
- apps/desktop/shell/bridge.ts（去 Native update 方法、shownUpdate、host.update）
- apps/desktop/chat/src/app-bridge.ts（去过时 update 注释）
- apps/desktop/package.json（移除 electron-updater）
- pnpm-lock.yaml（corepack pnpm@9.15.9 重算，纯删 35 行 0 增）

### 删除（死代码）
- apps/desktop/src/{updates,update-controller,update-menu,update-launch,update-channel,update-schedule}.mjs
- 配套 5 个 .test.mjs
- apps/desktop/src/installing.html

### 复用（确认未新增重复实现）
- 复用 birefnet 2e 段的 bytes+sha256 校验模式写 e5 段
- 复用现有 extraResources `{from: runtime, to:'runtime'}` 打包 audiocpp
- app-report.mjs `channel` 参数可选（默认 null），无需改该文件

## 五、保留项（逐条理由）

| 保留 | 理由 |
|---|---|
| apps/desktop/src/i18n/menu.mjs 的 checkForUpdates/betaUpdates 词条 | 卡要求「保留在源码，只去渲染入口」；纯数据无 import，零渲染 |
| apps/desktop/src/i18n/{update-dialogs,install-window}.mjs | 五语词包，同属「不删 i18n 词包」；纯数据无 import |
| packages/openfilm/product.official.json | 上游 npm 发布配置（product.mjs prepack + 根 check:pack 用），不随桌面包；**其 _note 仍提 --feed，属 P0-1 域，已移交 team-lead 处置，未擅改** |
| apps/desktop/scripts/asar-extract-tmp/ | 已 gitignore 的临时解包快照，非构建源；不计入残留 |
| --sign/--sign-pass/WIN_CSC_LINK/windows-signing.md | 卡要求保留签名代码备用 |

## 六、未覆盖项 / 遗留问题

1. 未触发正式构建到 out\（避免清空唯一 0.4.0 前有效包 313600554 B）；e5 与 audiocpp 为静态校验 + 隔离探针验证，随 P0-6 正式重建一次到位。
2. environment.test.mjs 2 条失败为沙箱拦截 reg.exe（代理读注册表）导致，非本次改动引入（git 未触碰该文件），需在允许 reg.exe 环境复跑。
3. product.official.json _note 陈旧（提 --feed/--official），属 P0-1 域，未擅改。
