# 任务包 T4 · 清除残留的上游官网外链（3 处）

> **给执行 agent 的话**：本文件是完整任务说明，**不需要任何额外上下文**。所有事实、行号、代码片段均已核对当前仓库状态。直接按步骤执行即可。
>
> 仓库根：`D:\HHAiStudio`
> 源仓：`D:\HAIStudio\Openfilm1`（**只读，禁止修改**）
> 任务独立性与并行关系：本任务与 T5（常驻 AI 引擎）、T6（UCS 分类）**无任何文件交集**，可完全并行。

---

## 0. 任务目标

T1（外链下线第一轮）已把「设置面板底部三个链接」+「App 菜单的反馈/星标」下线，但**漏了 3 处**用户可见地指向上游 OpenFilm 仓库的入口。本任务把这 3 处清掉。

**产品口径（D4，2026-11-16 拍板）**：上游官网外链**不做保留接口**，本阶段下线。

**不要做的事**：
- 不要动任何**内部技术标识符**（`openfilm` 开头的包名、provider id `openfilm`、CSS 类名、localStorage 键、`/api/health` 的 `product` 值、CLI 命令名 `openfilm get` / `openfilm canvas`）。
- 不要动 `lib/providers.ts:115` 的 `openfilm: 'openfilm.dev'` 域名映射 —— 那是**内部标识符**，不是用户可见外链。
- 不要动 i18n 词条（见 §5）。
- 不要改 `openfilm` 相关的一级域名 `openfilm.dev` 在**非用户可见**位置的出现。

---

## 1. 现状事实（已逐行核对）

T1 的回执单 §6「残留外链自检与范围外发现」列出了这 3 处。我已**独立复核，三处都真实存在**：

### 1.1 素材库侧栏「社区」分组的「贡献素材」链接

文件：`packages/openfilm/studio/ui/src/components/library/LibraryDrawer.tsx`
第 **526–527** 行：

```tsx
                    {group === 'community' && !q ? <a href="https://github.com/openfilm/library/blob/main/CONTRIBUTING.md" target="_blank" rel="noreferrer"
                      className="px-2.5 py-1 text-xs text-[var(--text-muted)] underline hover:text-[var(--text)]">{t('assetDrawer.contributeAssets')}</a> : null}
```

上下文（第 522–529 行）：
```tsx
                {folded ? null : (
                  <div className="flex flex-col pb-1">
                    <SideLine on={!group && !q} onClick={() => pickGroup('')}>{t('assetDrawer.all')}</SideLine>
                    {own.map((g) => <SideLine key={g.id} on={group === g.id && !q} onClick={() => pickGroup(g.id)}>{g.id === 'community' ? t('assetDrawer.source_community') : g.name}</SideLine>)}
                    {group === 'community' && !q ? <a href="...">{t('assetDrawer.contributeAssets')}</a> : null}
                  </div>
                )}
```

- 这个 `<a>` 只在「社区」分组被选中且没搜索词时出现。
- 它是**整个侧栏里唯一的 `<a>` 元素**（该 div 内其余都是 `SideLine` 按钮）。

### 1.2 设置 → 服务页的「如何添加媒体服务」链接

文件：`packages/openfilm/studio/ui/src/components/settings/ProvidersSection.tsx`

第 **25–26** 行（常量定义）：
```tsx
/** Where a new built-in provider is proposed, and what it needs. */
const ADDING_PROVIDERS = 'https://github.com/openfilm/openfilm/blob/main/CONTRIBUTING.md#adding-a-media-provider';
```

第 **288** 行（唯一使用点）：
```tsx
            <a href={ADDING_PROVIDERS} target="_blank" rel="noreferrer" className={`${settingsLink} text-[14.5px]`}>
```

> ⚠️ `settingsLink` 是一个 class 名（来自 `./ui`），**不是**链接工具函数。别改错。

### 1.3 「更新日志」链接

文件：`packages/openfilm/studio/ui/src/components/WhatsNew.tsx`

第 **15** 行（常量定义）：
```tsx
const CHANGELOG = 'https://github.com/openfilm/openfilm/releases';
```

第 **92–94** 行（唯一使用点）：
```tsx
            <a href={CHANGELOG} target="_blank" rel="noreferrer"
              className="...">
              {t('whatsNew.changelog')}<ArrowUpRight size={14} aria-hidden />
            </a>
```

第 1–7 行的模块头注释里也有一句提到它：
> `many came between: earlier releases are in the changelog on GitHub, a click away.`

---

## 2. 执行步骤

### 步骤 1：`LibraryDrawer.tsx` —— 删掉「贡献素材」链接

**做法**：把第 526–527 行那个 `<a>` **整块删掉**（含它的 `? null}` 条件表达式）。

删完后第 523–528 行应变成：
```tsx
                  <div className="flex flex-col pb-1">
                    <SideLine on={!group && !q} onClick={() => pickGroup('')}>{t('assetDrawer.all')}</SideLine>
                    {own.map((g) => <SideLine key={g.id} on={group === g.id && !q} onClick={() => pickGroup(g.id)}>{g.id === 'community' ? t('assetDrawer.source_community') : g.name}</SideLine>)}
                  </div>
```

**注意**：删掉后，JSX 里 `<div>` 的子元素从「3 个」变成「2 个」，**不要留空行或空 div**。

> **`assetDrawer.contributeAssets` 这个 i18n 词条会变成死词条 —— 本任务不删**（见 §5）。

### 步骤 2：`ProvidersSection.tsx` —— 删掉「如何添加媒体服务」链接

**做法**：
1. 删掉第 25–26 行（注释 + `ADDING_PROVIDERS` 常量）。
2. 删掉第 288 行起的那个 `<a href={ADDING_PROVIDERS} ...>` 整块（**注意它可能有跨行闭合标签**，要连同闭合的 `</a>` 和它内部的内容一起删）。

**先看清第 288 行周围的结构**再删 —— 这一处是**唯一使用 `ADDING_PROVIDERS` 的地方**，删掉后常量必须一起删，否则 `noUnusedLocals` 会报错。

> 这段文案（"如何添加媒体服务"）是**说明性文字**，不是功能入口。删掉链接后，如果整块只剩这个链接、看起来突兀，**可以保留说明文字、只删 `<a>` 外壳**（把 `<a>` 换成普通 `<p>`/`<span>`）—— 但**文案里不能出现 "GitHub" / "openfilm" / 上游仓库地址**。选哪种都行，**你判断哪个更自然**，并在报告里说明你选了哪种。

### 步骤 3：`WhatsNew.tsx` —— 删掉「更新日志」链接

**做法**：
1. 删掉第 15 行的 `const CHANGELOG = ...`。
2. 删掉第 92–94 行那个 `<a href={CHANGELOG} ...>` 整块。
3. **改模块头注释**：第 4 行的 `many came between: earlier releases are in the changelog on GitHub, a click away.` 要改成不提 GitHub 的说法，例如：
   ```
   * shown, this version's notes, in the language shown, grouped as new, improved and fixed. Only this version's, however
   * many came between.
   ```
4. **检查 `ArrowUpRight` 是否变成未使用 import**：它在第 10 行从 `lucide-react` 导入。grep 整个文件，如果 `ArrowUpRight` 只在那一处用到，**必须从 import 里一起删掉**，否则 `tsc` 的 `noUnusedLocals` 会报错。

> **⚠️ 特别检查**：`WhatsNew.tsx` 是「更新后展示新功能说明」的弹层。删掉「更新日志」链接后，弹层仍然要能正常打开、能展示本版本的说明、能关闭。**不要动这个流程**。

---

## 3. 验收标准

### 3.1 静态检查

```powershell
Set-Location D:\HHAiStudio

# 1. 三个文件里不该再有上游外链
Select-String -Path 'packages\openfilm\studio\ui\src\components\library\LibraryDrawer.tsx' -Pattern 'github\.com/openfilm|openfilm\.dev'
Select-String -Path 'packages\openfilm\studio\ui\src\components\settings\ProvidersSection.tsx' -Pattern 'github\.com/openfilm|openfilm\.dev'
Select-String -Path 'packages\openfilm\studio\ui\src\components\WhatsNew.tsx' -Pattern 'github\.com/openfilm|openfilm\.dev'
# 期望：三个都 0 命中

# 2. 常量不能残留
Select-String -Path 'packages\openfilm\studio\ui\src\components\settings\ProvidersSection.tsx' -Pattern 'ADDING_PROVIDERS'
Select-String -Path 'packages\openfilm\studio\ui\src\components\WhatsNew.tsx' -Pattern 'CHANGELOG'
# 期望：都 0 命中

# 3. 全 ui 目录里还剩哪些上游外链（应当只剩 1 处：lib/providers.ts 的内部映射）
Select-String -Path 'packages\openfilm\studio\ui\src\**\*.ts','packages\openfilm\studio\ui\src\**\*.tsx' -Pattern 'github\.com/openfilm|openfilm\.dev'
```

### 3.2 类型检查与构建（**必须 exit 0**）

```powershell
Set-Location D:\HHAiStudio\packages\openfilm
npx --yes pnpm@10.15.0 typecheck     # tsc -p studio/server && tsc -p studio/ui
npx --yes pnpm@10.15.0 build:ui
```

> **pnpm 版本**：本机 `npx --yes pnpm@9.15.9` 会被 npx 的安全策略拒绝（`The version 9.15.9 of pnpm is unsafe, please use version 10.0.0 or later`）。**用 `pnpm@10.15.0`**。

### 3.3 回归测试

```powershell
$env:TEMP='C:\Users\USER\AppData\Local\Temp'
$env:TMP=$env:TEMP

Set-Location D:\HHAiStudio
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/ui/src/lib/*.test.ts"
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/ui/src/components/*.test.ts"
```

> **`TEMP` 必须设成��路径**。本机 `os.tmpdir()` 默认返回 8.3 短路径 `C:\Users\ADMINI~1\...`，Node 24 的 libuv 在 `fs.watch` 上会崩（`Assertion failed: !_wcsnicmp(...)`, `fs-event.c:72`）。这不是你的改动引起的。

### 3.4 实机验证

```powershell
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build
```

必查项：

| # | 检查 | 判定 |
|---|---|---|
| A1 | 素材库 → 侧栏切到「社区」分组 → **没有「贡献素材」链接** | 实机 |
| A2 | 设置 → 服务 → **没有「如何添加媒体服务」的外部链接**；该处说明文字（若保留）读起来通顺、无上游痕迹 | 实机 |
| A3 | 更新后弹出的「新功能」弹层 → **没有「更新日志」链接**，但弹层本身能开、能关、能显示本版本说明 | 实机 |
| A4 | 素材库其余分组、收藏、搜索**功能正常**（删链接没误伤 JSX 结构） | 实机 |
| A5 | 页面无 JS 错误（DevTools console 无红字） | 实机 |

---

## 4. 边界与注意事项

- **编码与行尾**：这三个文件是 **UTF-8 无 BOM + LF**。改完保持不变（**别用 `Set-Content -Encoding UTF8`**，PowerShell 5.1 会写 BOM；用编辑工具改文件）。
- **i18n 词条不要删**：本任务会新增死词条（`assetDrawer.contributeAssets` 等）。删词条要 5 语言包同步且 `t()` 的回退行为未实测 —— **本任务不删死词条**。
- **不要顺手改别的**：`LibraryDrawer.tsx` 同时被 T2 改过（新增 `sfx` 分类）。你只动第 526–527 行，**不要碰其他行**。
- **不要提交 git**。
- **不要碰** `F:\HHAiAudio`、`D:\HAIStudio\Openfilm1`。

---

## 5. 完成后请报告

请按以下格式回报（**中文**）：

1. **改了什么**：逐文件列出改了哪几行、怎么改的。特别是 `ProvidersSection.tsx` 那一处 —— 你是**整块删掉**还是**保留文字只删链接外壳**？
2. **验证结果**：
   - 静态检查 3 条命令的输出
   - `typecheck` / `build:ui` 的退出码
   - 两条测试命令的「总数 / 通过 / 失败」
   - 实机 A1–A5 逐条「通过 / 失败 / 未测」+ 证据
3. **残留清单**：全 ui 目录里现在还有哪些 `openfilm` 字样命中？逐条说明是**用户可见**还是**内部标识符**。
4. **新发现的问题**：执行中发现的、本文档没写的问题。
