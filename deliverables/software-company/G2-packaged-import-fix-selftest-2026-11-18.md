# 自测记录 · 打包形态启动阻断修复（server import ui/src）

日期：2026-11-18　执行：g2-tts　工程根：`D:\HHAiStudio`

## 一、缺陷与修法

`packages/openfilm/studio/server/sfx-semantic.mjs:14` 静态 import 了 `../ui/src/.../similarity.ts`；打包只带 `studio/ui/dist`，装完启动即 `ERR_MODULE_NOT_FOUND`，Studio 不监听。

修法（最小、不动 UI 源码）：
- 新增 `packages/openfilm/studio/server/cosine.mjs`：`cosineSimilarity(a,b)` 与 UI 的 `similarity.ts` 逐字同算法（长度校验、`1e-12` 阈值、dot/normA/normB）。
- `sfx-semantic.mjs:14` → `import { cosineSimilarity } from './cosine.mjs';`
- 新增 `packages/openfilm/studio/server/cosine.test.mjs`：同时 import UI 的 `similarity.ts` 与服务端 `cosine.mjs`，10 组向量 + 5 个已知值逐位对拍。
- UI 的 `similarity.ts` 未改动；`server.mjs:1353` 的 `existsSync('../ui/src')` 与 `src/doctor.mjs` 的源码树判断均未动（非 import）。

## 二、验证（真实命令 + 退出码）

| # | 验证 | 命令 | 结果 |
|---|---|---|---|
| 1 | 对拍单测 | `node --test --test-concurrency=1 studio/server/cosine.test.mjs` | tests 11 / pass 11 / fail 0，EXIT=0 |
| 2 | 语义单测 | `node --test --test-concurrency=1 studio/server/sfx-semantic.test.mjs` | tests 5 / pass 5 / fail 0，EXIT=0 |
| 3 | 类型门禁 | `./node_modules/.bin/tsc -p studio/server` | 无输出，EXIT=0 |
| 4 | 负向对照（打包形态、旧 import） | 镜像内把 import 换回 `../ui/src/.../similarity.ts` 后 import | `IMPORT_FAIL=ERR_MODULE_NOT_FOUND`，`Cannot find module '...\studio\ui\src\components\library\sfx\lib\similarity.ts'`（与实机报错一致） |
| 5 | 正向（打包形态、新 import） | 同一镜像 import `sfx-semantic.mjs` | `IMPORT_OK cos=function passage=function`，EXIT=0 |
| 6 | **打包形态能起服务** | `OPENFILM_HOME=<tmp> OPENFILM_STUDIO_WORKER=1 OPENFILM_STUDIO_PORT=4798 node <mirror>/studio/server/main.mjs` → `GET /api/health` | `HTTP=200`，`{"product":"openfilm-studio","version":"0.4.0",…}` |
| 7 | 打包形态语义接口 | `GET /api/sfx-library/semantic`（带 `x-studio-key`） | `HTTP=200`，`{"state":"absent","model":"multilingual-e5-small",…}` |
| 8 | 打包形态语义检索 | `GET /api/sfx-library?q=雨&semantic=1&limit=5` | `HTTP=200`，`{"version":0,"roots":[],"items":[],"total":0}`（模型未下载时优雅降级，无 ERR_MODULE_NOT_FOUND） |
| 9 | dev（4757）冒烟 | `OPENFILM_STUDIO_PORT=4757 node packages/openfilm/scripts/dev.mjs` → health + 语义两接口 | health `HTTP=200`；semantic `200`；search `200`；dev 日志无 `ERR_MODULE_NOT_FOUND` |
| 10 | 铁律 | 编码检查；`find . -name '*.bak-*'`；正式包 stat | 新增/改动 3 文件均 BOM=false / CRLF=0；`*.bak-*`=0；正式包 313,600,554 B、mtime 2026-11-17 05:06 未变 |

「打包形态」镜像：`D:\HHAiStudio\tmp\p05-packsim\node_modules\openfilm`，按 `packages/openfilm/package.json` 的 `files` 从当前源码构建（`studio/server` + `studio/ui/dist` + `src` + `library` 去 `models/voices/examples/vectors`），**`studio/ui/src` 不存在**；`node_modules`（playwright-core 等）取自 `apps/desktop/.release/win-x64/out/win-unpacked/resources/app.asar.unpacked/node_modules`。

## 三、涉及文件

新增：
- `packages/openfilm/studio/server/cosine.mjs`
- `packages/openfilm/studio/server/cosine.test.mjs`
- 本记录

修改：
- `packages/openfilm/studio/server/sfx-semantic.mjs`（仅 import 一行）

未改：`studio/ui/src/.../similarity.ts`、`src/doctor.mjs`、`server.mjs` 的 `existsSync` 判断、正式包与 build 产物。

备份（改前）：`D:\HHAiStudio-backups\20261118-similarity\sfx-semantic.mjs`。

## 四、遗留项

1. 任务书提到的 `build-040` 产物目前为空目录（未重建），所以用"按 package.json files 从源码复刻打包形态 + 真实 packaged node_modules"的方式验证；正式重建后建议 g2-update 在打包期加一条 `node -e "import('.../studio/server/sfx-semantic.mjs')"` 断言，命令已在本记录可直接复用。
2. `tmp\p05-packsim\`（镜像 + 负向对照副本 `sfx-semantic-old.mjs`）留作证据，发版前可清理。
3. dev 冒烟会重新生成 `studio/ui/dist`（gitignored），不影响正式包。
