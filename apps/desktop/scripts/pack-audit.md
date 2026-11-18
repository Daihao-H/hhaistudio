# 打包内容审计（pack-audit）

> 什么时候用：发版构建**之前**，想知道「这个安装器里到底装了什么」；
> 或者想知道「`.bak-*` 旧副本有没有混进包里」。
> 什么时候**不用**：想知道功能对不对 —— 那是 QA 的事。

## 1. 它管什么

`npm pack` 按 `packages/openfilm/package.json` 的 `files` 字段取文件：**列出目录即包含其下全部文件**，
只按 `!` 模式排除。`.bak-<时间戳>` 是「旧实现的副本」，不是这个实现的一部分 —— 它一旦进包，就会装进用户机器。

已知的真实事故（2026-11-17 发现）：

| 文件 | 打进包里会带出去什么 |
|---|---|
| `src\library-semantic.mjs.bak-20261117-2147` | 上游地址 `https://openfilm.dev`（`/v1/library/search` 的默认服务） |
| `src\*.bak-20261117-*`（共 9 个） | 旧实现、旧文案、旧错误提示 |

**修复**（2026-11-18）：

1. `packages/openfilm/package.json` 的 `files` 字段补两条排除：
   - `"!src/**/*.bak-*"`
   - `"!studio/server/**/*.bak-*"`
2. 本审计作为**第二道保险**：装机内容里只要还有一个 `.bak-*`，构建直接中止（与 `--official` 同样的硬拦风格）。

> `studio\ui\src\**` 下的 `.bak-*` **本来就不进包**（`files` 只列了 `studio/ui/dist`），
> 但它们同样被审计列出，一眼能看出工作区里堆了多少旧副本。

## 2. 单独跑

```powershell
node apps\desktop\scripts\pack-audit.mjs --stage <暂存目录> [--source <源码目录>] [--extra <目录>] [--out <报告文件>]
```

| 参数 | 是什么 | 默认 |
|---|---|---|
| `--stage` | **必填**。装机内容（electron-builder 要打包的东西） | — |
| `--source` | 工作区的源码树（只报告，不拦） | 不扫 |
| `--extra` | 装机内容里另外几块（可重复给，如 runtime） | 不扫 |
| `--out` | 报告写到哪个文件 | 只打到屏幕 |

退出码：`0` = 装机内容里没有 `.bak-*`；`1` = 有（构建必须停）；`2` = 用法错。

## 3. 构建里怎么接的

`apps\desktop\scripts\release.mjs` 的 **2f** 步（在 `builder.build()` 之前、stage 与 runtime 都就位之后）：

```js
const packAudit = assertPackClean({ stage, source: protocol, extra: [runtime], version: pkg.version });
```

- 命中 `.bak-*` → `throw`，**构建中止**；
- 报告打印到构建日志，同时落盘到
  `apps\desktop\.release\artifacts\<指纹>-pack-audit.txt`
  （指纹 = 被称过的那份内容的 SHA256 前 8 位，与安装器名的指纹同一形状）。

### 拦的是「装机内容」，不是「工作区」

工作区里**故意**留着旧副本（那是别人用的回退点，删不删由 Chief 统一安排），
所以源码树里的 `.bak-*` 只**列出**、不阻断构建。只有真正会进安装包的那部分才会让构建停下来。

## 4. 自测

在临时目录里放一个 `.bak` 进去 → 必须报错退出；拿掉 → 必须通过：

```powershell
$tmp = Join-Path $env:TEMP ('packaudit-selftest-' + (Get-Date -Format 'HHmmss'))
New-Item -ItemType Directory -Force -Path (Join-Path $tmp 'stage') | Out-Null
Set-Content (Join-Path $tmp 'stage\good.mjs') 'export const a=1;'
Set-Content (Join-Path $tmp 'stage\bad.mjs.bak-test') 'old copy'

node apps\desktop\scripts\pack-audit.mjs --stage (Join-Path $tmp 'stage')   # 期望 exit 1
```

## 5. 报告里有什么

- 每个目录的**文件数**、**总体积**（字节 + 可读形式）
- `.bak-*` 的数量与清单（装机内容里的用 `!!` 标出，源码树里的用 `--`）
- **体积 Top 10**（stage 内）—— 一个没人放进去的百 MB 级文件，就是这张单子要抓的
  （抠图模型 108MB 属于**预期**，它会在清单里正常出现）

## 6. 相关

- 复核报告：`docs\REVIEW-2026-11-18.md`（§3 P0-1）
- 旧副本归档索引：`D:\HHAiStudio-backups\20261117\BACKUP-INDEX.md`
- 构建配方（Node / 镜像 / shim）：`部署说明.md`
