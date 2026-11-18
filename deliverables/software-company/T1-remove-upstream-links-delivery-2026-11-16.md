# T1 · 下线上游官网外链 —— 交付报告

> 交付日期：2026-11-16　|　仓库：`D:\HHAiStudio`　|　执行：SoftwareCompany 专家团队（齐活林 / 寇豆码 / 严过关）

## TL;DR

3 个文件中指向上游 OpenFilm 官网/仓库的用户可见外链已全部下线；构建退出码 0、回归测试 715/715 全绿、静态检查零残留、无悬空引用。

## 交付概览

| 项目 | 状态 |
|---|---|
| 交付状态 | ✅ 完成并通过验证 |
| 修改文件数 | 3 |
| 构建（`build:ui`） | ✅ 退出码 0（另有 `tsc --noEmit` 退出码 0） |
| 回归测试 | ✅ 715 通过 / 0 失败 |
| 已知问题数 | 0（范围外另有 3 处外链，见 §6） |
| Git 提交 | 未执行（按要求） |
| 源仓 `D:\HAIStudio\Openfilm1` | 未触碰（全程只读） |

## 1. 改动明细（行号为改动前原始文件行号）

### 1.1 `packages/openfilm/studio/ui/src/components/settings/SettingsModal.tsx`（3 处）
- **模块头注释（原 5–6 行）**：删掉末尾整句 `At the foot of the nav, quietly, where OpenFilm lives: its code, the examples and the website.`
  - 改前：`* shortcuts, Advanced and Developer; the search finds a section by any phrase on it. At the` / `* foot of the nav, quietly, where OpenFilm lives: its code, the examples and the website.`
  - 改后：`* shortcuts, Advanced and Developer; the search finds a section by any phrase on it.` / `*/`
  - 其余注释文字及 OpenFilm 字样保留（属阶段2 白标化范围，本任务不动）。
- **LINKS 常量块（原 38–43 行）**：连同上方注释 `/** where OpenFilm lives, linked at the foot of the nav */` 整块删除（含 github / examples / site 三条外链）。
- **底部渲染块（原 174–178 行）**：删除整个 `<div className="mt-auto flex flex-wrap gap-x-4 ...">…</div>`，未留空 div；`noResults` 提示行与 `</nav>` 保持完好。

### 1.2 `packages/openfilm/studio/ui/src/lib/product-links.ts`（1 处）
- 删除 `PRODUCT_LINKS` 常量块（原 3–8 行，含 `/** Public destinations used by the app menu. */` 注释，涵盖 docs / github / feedback 三条外链）。
- 完整保留 `communityChannels`（含 github discussions）、`CREATOR_HANDLE`、`CREATOR_CHANNELS` 及各自注释。

### 1.3 `packages/openfilm/studio/ui/src/components/AppMenu.tsx`（4 处）
- 原第 3 行 lucide import：`{ ChevronRight, MessageSquare, Settings2, Star, Users }` → `{ ChevronRight, Settings2, Users }`。
- 原第 8 行 product-links import：移除 `PRODUCT_LINKS` → `{ communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE }`。
- **原 111–115 行 `link` 辅助函数整块删除**（见 §5 关键修正）。
- 原 161–162 行两行 `link('appMenu.feedback', …)` / `link('appMenu.star', …)` 删除。

## 2. 关键修正（任务文档疏漏）

任务文档 §1.3 写「`link` 辅助函数保留以防万一」，但实测确认：
- `link` 函数全文件**仅有第 161、162 两处调用**，无其他使用点；
- `packages/openfilm/studio/ui/tsconfig.json` 开启 `"noUnusedLocals": true`。

若只删两行调用而保留函数，构建必然报 **TS6133（未声明但被使用/未使用局部变量）**。因此将 `link` 函数定义一并删除。事后 `tsc --noEmit` 退出码 0，印证该修正正确。删除 `link` 不影响 `hideCommunitySoon` / `closeCommunity` / `dismiss` / `t` / `styles`（它们在别处仍被使用）。

## 3. 验证结果

### 3.1 静态检查
- grep `openfilm\.dev|github\.com/openfilm`（ui/src 全目录）：`SettingsModal.tsx` **0 命中**；`product-links.ts` 仅命中 `github.com/openfilm/openfilm/discussions`（社区讨论区，任务要求保留，属预期）。
- grep `PRODUCT_LINKS`（`product-links.ts` + `AppMenu.tsx`）：**0 命中**。

### 3.2 构建（最关键）
- 任务书指定命令 `npx --yes pnpm@9.15.9 --filter openfilm build:ui` → 失败（环境原因，见 §5）。
- 改用受支持版本 `pnpm@10.15.0` → **BUILD_EXIT_CODE = 0**：vite v7.3.7，✓ 2064 modules transformed，✓ built in 5.87s，无 TS6133 或任何编译错误（仅 1 条 chunk > 500kB 的性能警告，与本次改动无关）。
- 补跑 `tsc --noEmit -p studio/ui/tsconfig.json` → **TSC_EXIT_CODE = 0**，零类型错误。

### 3.3 回归测试
- 命令：`node --test --test-concurrency=1 --test-timeout=600000 ".../ui/src/lib/*.test.ts"`（该路径有测试，无需回退到 server）。
- 结果：**tests 715 | pass 715 | fail 0 | cancelled 0 | skipped 0 | todo 0**，TEST_EXIT_CODE = 0。

### 3.4 独立代码审查（QA 逐文件核对）
- `SettingsModal.tsx`：注释、LINKS 常量、底部渲染块均已删；`</nav>` 正常闭合，无空 div、无悬空 JSX。
- `product-links.ts`：PRODUCT_LINKS 已删，全文 21 行；社区频道与社媒常量完整保留。
- `AppMenu.tsx`：import 已精简；面板内仅剩「设置」「社区」两个按钮；社区 flyout（Discord / GitHub discussions / 微信）与创作者社媒组渲染齐全；JSX 结构完整闭合。
- 编码：三文件均为 UTF-8 无 BOM + LF，CR 字节数 0。

### 3.5 关于实机验证
本环境未实际启动 Electron 应用做人工点检。代码层已逐项核对，逻辑上三处链接必然消失。建议本地执行 `node scripts/start.mjs --no-build` 做最终肉眼确认：① 设置面板底部无三链接；② 菜单无「反馈」「给个星标」，但保留「社区」及其 Discord 等图标；③ 其他项功能正常无报错。

## 4. 预料外情况
1. **`link` 函数需一并删除**：见 §2，已按修正处理。
2. **`MessageSquare` / `Star` 图标**：确认无其他用途，已安全移除；TS 未报残留未使用 import。
3. **pnpm 版本被拦**：任务书指定的 `pnpm@9.15.9` 被 npx 安全策略拒绝（`The version 9.15.9 of pnpm is unsafe, please use version 10.0.0 or later`），改用 `pnpm@10.15.0` 成功。纯环境问题，非源码失败。

## 5. 不破坏其他功能（验收 §3.5 复核）
- 「社区」按钮及其 flyout 的 Discord / GitHub discussions 图标正常保留。
- `CREATOR_CHANNELS`（小红书 / B站 / 抖音 / Instagram / YouTube）正常保留。
- 菜单打开/关闭、hover 展开逻辑未改动。
- `apps/desktop/src/main.mjs` 的外链拦截逻辑未改动（通用机制）。
- i18n 死词条（`settings.links.*` / `appMenu.feedback` / `appMenu.star`）按任务要求保留。

## 6. 残留外链自检与范围外发现

**任务范围内：无残留。** 目标三文件中官网/仓库入口外链与 `PRODUCT_LINKS` 均已 0 命中。

**范围外发现（本次未改，供决策）**：另有 3 处用户可见的上游外链不在本任务验收范围（验收判定仅针对 SettingsModal.tsx 与 product-links.ts）：
- `components/library/LibraryDrawer.tsx:510` → `github.com/openfilm/library/blob/main/CONTRIBUTING.md`
- `components/settings/ProvidersSection.tsx:26` → `github.com/openfilm/openfilm/blob/main/CONTRIBUTING.md#adding-a-media-provider`（常量 `ADDING_PROVIDERS`）
- `components/WhatsNew.tsx:15` → `github.com/openfilm/openfilm/releases`（常量 `CHANGELOG`）

另有 `lib/providers.ts:115` 的 `openfilm: 'openfilm.dev'` 域名映射（内部标识符）及测试夹具中的 openfilm.dev 样例字符串，均非用户可见产品外链。若目标是彻底清除所有上游外链，建议另开任务处理。

## 7. 文件清单

| 文件 | 类型 |
|---|---|
| `packages/openfilm/studio/ui/src/components/settings/SettingsModal.tsx` | 修改 |
| `packages/openfilm/studio/ui/src/lib/product-links.ts` | 修改 |
| `packages/openfilm/studio/ui/src/components/AppMenu.tsx` | 修改 |

## 8. 下一步建议
1. 本地启动应用做人工点检（见 §3.5），确认三处链接消失、社区/社媒图标仍在。
2. 决定是否另开任务清理范围外的 3 处上游外链（见 §6）。
3. 确认无误后再执行 git 提交（本次按要求未提交）。
