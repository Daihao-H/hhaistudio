# 任务包 T1 · 下线上游官网外链

> **给执行 agent 的话**：本文件是完整任务说明，**不需要任何额外上下文**。所有事实、行号、代码片段均已核对当前仓库状态。直接按步骤执行即可。
>
> 仓库根：`D:\HHAiStudio`　源仓：`D:\HAIStudio\Openfilm1`（**只读，禁止修改**）
> 任务独立性与并行关系：本任务与 T2（本地音效库 / AI 生成）、T3（隐藏画布）**无任何文件交集**，可完全并行。

---

## 0. 任务目标

把产品里所有**指向上游 OpenFilm 官网 / 仓库**的用户可见外链**下线**，做到：

1. 设置面板底部不再有那三个链接
2. 应用菜单（AppMenu）不再有「反馈」和「给个星标」两项
3. 代码里不再有指向上游官网/仓库的常量
4. **不产生任何悬空引用或运行时错误**

**不要做的事**：不要动内部技术标识符（`openfilm` 开头的包名、provider id、CSS 类名、localStorage key、`/api/health` 的 `product` 字段等）。那些按产品口径保留到阶段2 统一处理，与本任务无关。

---

## 1. 现状事实（已核对）

### 1.1 外链定义点 A：设置面板底部

文件：`packages/openfilm/studio/ui/src/components/settings/SettingsModal.tsx`

第 5–7 行（模块头注释，提到这些链接）：
```tsx
/**
 * Settings, opened from the app menu at the top left: a search and the sections in groups on the left, the section on the
 * right as a page of titled groups. General (the theme and the language), Agents (in an app with a chat: the agents
 * it can use), Services (which model makes each kind of media, and the services connected for it), the keyboard
 * shortcuts, Advanced and Developer; the search finds a section by any phrase on it. At the
 * foot of the nav, quietly, where OpenFilm lives: its code, the examples and the website.
 */
```

第 38–43 行（常量定义）：
```tsx
/** where OpenFilm lives, linked at the foot of the nav */
const LINKS = [
  { label: 'settings.links.github', href: 'https://github.com/openfilm/openfilm' },
  { label: 'settings.links.examples', href: 'https://github.com/openfilm/examples' },
  { label: 'settings.links.site', href: 'https://openfilm.dev' },
];
```

第 174–178 行（渲染处）：
```tsx
          <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 px-2.5 pt-6 text-[13px] text-[var(--text-faint)]">
            {LINKS.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noreferrer" className="rounded-[4px] transition hover:text-[var(--text)]">{t(link.label)}</a>
            ))}
          </div>
```

> `LINKS` 是**模块内私有常量**，未 export，全仓无其他引用。

### 1.2 外链定义点 B：应用菜单用的常量

文件：`packages/openfilm/studio/ui/src/lib/product-links.ts`（全文 27 行）：
```ts
import type { Language } from '@/i18n';

/** Public destinations used by the app menu. */
export const PRODUCT_LINKS = {
  docs: 'https://openfilm.dev/docs/',
  github: 'https://github.com/openfilm/openfilm',
  feedback: 'https://github.com/openfilm/openfilm/issues/new/choose',
} as const;

export function communityChannels(language: Language) {
  const discord = language === 'zh-CN' ? 'https://discord.gg/dgk4MtNWFZ' : 'https://discord.gg/a462Rs88hF';
  return [
    { id: 'discord', href: discord },
    { id: 'github', href: 'https://github.com/openfilm/openfilm/discussions' },
  ] as const;
}

export const CREATOR_HANDLE = 'riverisbuilding';

/** Direct profile URLs. Douyin's account ID was resolved from the creator's share link. */
export const CREATOR_CHANNELS = [
  { id: 'rednote', href: 'https://www.xiaohongshu.com/user/profile/695bfa62000000003700029d' },
  { id: 'bilibili', href: 'https://space.bilibili.com/1229893183' },
  { id: 'douyin', href: 'https://www.douyin.com/user/MS4wLjABAAAALPQoqnSDKNMQsR5GNnnx_nwq-rI1MsAyqcZRNuOzKjs' },
  { id: 'instagram', href: `https://www.instagram.com/${CREATOR_HANDLE}/` },
  { id: 'youtube', href: `https://www.youtube.com/@${CREATOR_HANDLE}` },
] as const;
```

**关键事实**：
- `PRODUCT_LINKS.docs`（`openfilm.dev/docs/`）**当前没有任何消费方** —— 全仓 grep `PRODUCT_LINKS` 只有 4 处命中：定义（product-links.ts:4）、import（AppMenu.tsx:8）、feedback（AppMenu.tsx:161）、github（AppMenu.tsx:162）。删掉零风险。
- `communityChannels` / `CREATOR_CHANNELS` / `CREATOR_HANDLE` **被 AppMenu.tsx:8 import 并使用**，**必须保留**。

### 1.3 外链消费点：应用菜单

文件：`packages/openfilm/studio/ui/src/components/AppMenu.tsx`

第 8 行（import）：
```tsx
import { communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE, PRODUCT_LINKS } from '@/lib/product-links';
```

第 161–162 行（要删的两行，在「社区」按钮之后）：
```tsx
      {link('appMenu.feedback', PRODUCT_LINKS.feedback, <MessageSquare size={15} />)}
      {link('appMenu.star', PRODUCT_LINKS.github, <Star size={15} />)}
```

第 111–115 行（`link` 辅助函数，**保留**，删掉这两行后仍可能被别处用，也保留以防万一）：
```tsx
const link = (label: string, href: string, icon: React.ReactNode) => (
  <a role="menuitem" tabIndex={-1} href={href} target="_blank" rel="noreferrer" onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => dismiss(true)} className={styles.row}>
    <span className={styles.icon} aria-hidden>{icon}</span><span className={styles.label}>{t(label)}</span>
  </a>
);
```

### 1.4 点击行为（供你判断影响，无需改动）

两端都是 `<a href target="_blank" rel="noreferrer">`。Electron 主进程在 `apps/desktop/src/main.mjs:149-157` 拦截 `setWindowOpenHandler`，用系统默认浏览器打开，Studio 页面本身不跳转。删掉链接后这条拦截逻辑**保持原样即可**（其他外链可能仍走它）。

### 1.5 i18n 词条（**本任务不改**，见 §4 说明）

存在这 5 个语言包里：
- `settings.links.github` / `settings.links.examples` / `settings.links.site`
  位置约在 `packages/openfilm/studio/ui/src/i18n/en.ts:2365-2369`、`zh-CN.ts:2365-2368`、`ja.ts:2364`、`ko.ts:2360`、`es.ts:2364`
- `appMenu.feedback` / `appMenu.star`（在 `appMenu.*` 段）

删掉渲染后这些词条变成**死词条**（无引用）。i18n 是平铺字典，缺词条时 `t()` 回退到 key 本身而非抛错 —— 但这一点**本次未实测**，所以**保守起见先不删词条**（死词条无害，不影响验收）。

---

## 2. 执行步骤

### 步骤 1：`SettingsModal.tsx`（3 处改动，同一个文件）

1. **删常量**：删除第 38–43 行的整个 `LINKS` 常量块（含其上方的 `/** where OpenFilm lives, linked at the foot of the nav */` 注释行）。
2. **删渲染**：删除第 174–178 行整个 `<div className="mt-auto flex flex-wrap gap-x-4 ...">...</div>` 块。
   > 注意：这个 div 的 className 里有 `mt-auto`，它在 `<nav>` 里起「推到底部」的作用。删掉整块即可，不要留空 div。
3. **改注释**：把第 5–7 行模块头注释末尾的
   `At the foot of the nav, quietly, where OpenFilm lives: its code, the examples and the website.`
   这句删掉（或改写成不含链接的说明）。注释里的 `OpenFilm` 字样本身属于阶段2 白标化范围，**本任务不动它**——只删「提到链接」的那半句。

### 步骤 2：`product-links.ts`（1 处改动）

删除 `PRODUCT_LINKS` 常量块（第 4–8 行，含其上方的 `/** Public destinations used by the app menu. */` 注释行）。

**保留** `communityChannels`、`CREATOR_HANDLE`、`CREATOR_CHANNELS` 及其注释。

### 步骤 3：`AppMenu.tsx`（2 处改动）

1. **改 import**（第 8 行）：从
   ```tsx
   import { communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE, PRODUCT_LINKS } from '@/lib/product-links';
   ```
   改为
   ```tsx
   import { communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE } from '@/lib/product-links';
   ```
2. **删两行**（第 161–162 行）：
   ```tsx
      {link('appMenu.feedback', PRODUCT_LINKS.feedback, <MessageSquare size={15} />)}
      {link('appMenu.star', PRODUCT_LINKS.github, <Star size={15} />)}
   ```

### 步骤 4：清理未使用的 import

`AppMenu.tsx` 第 3 行：
```tsx
import { ChevronRight, MessageSquare, Settings2, Star, Users } from 'lucide-react';
```
`MessageSquare` 和 `Star` 这两个图标**只被删掉的那两行使用**。删完这两行后，它们变成未使用的 import。

**处理方式**：从 import 语句里移除 `MessageSquare` 和 `Star`，变成：
```tsx
import { ChevronRight, Settings2, Users } from 'lucide-react';
```

> **必须先验证** `MessageSquare` / `Star` 在 AppMenu.tsx 里没有别的用处：
> ```powershell
> Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\components\AppMenu.tsx' -Pattern 'MessageSquare|Star'
> ```
> 若发现别处仍在用，**保留**这两个 import。

同理，`SettingsModal.tsx` 里 `LINKS` 删除后无需处理其它 import（它没用到专属于 LINKS 的图标）。

---

## 3. 验收标准

### 3.1 静态检查

```powershell
# 应该只在注释/内部标识符里命中，不再有用户可见的 openfilm.dev / github.com/openfilm 外链
Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\**\*.ts*' -Pattern 'openfilm\.dev|github\.com/openfilm'

# 这两个文件里应该完全没有 PRODUCT_LINKS
Select-String -Path 'D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\product-links.ts','D:\HHAiStudio\packages\openfilm\studio\ui\src\components\AppMenu.tsx' -Pattern 'PRODUCT_LINKS'
```

> **判定标准**：`product-links.ts` 里 `communityChannels` 的 `github.com/openfilm/openfilm/discussions` 属于**社区频道**（Discord + 社区讨论区），不是官网/仓库入口，按本任务范围**保留**。所以上面第一条命令在 `product-links.ts` 里命中 `discussions` 是**预期的**。要判定的「已下线」是：`SettingsModal.tsx` 里不再有 `openfilm.dev` / `github.com/openfilm/openfilm` / `github.com/openfilm/examples`，且 `product-links.ts` 里不再有 `PRODUCT_LINKS`。

### 3.2 构建

```powershell
Set-Location D:\HHAiStudio
npx --yes pnpm@9.15.9 --filter openfilm build:ui
```
**退出码必须为 0**。这一步会暴露未使用的 import（TS 配置可能开 `noUnusedLocals`，若报错按步骤 4 处理）。

### 3.3 回归测试

```powershell
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/ui/src/lib/*.test.ts"
```
若该目录没有测试文件报错，说明该路径没有测试，跳过即可，改跑：
```powershell
node --test --test-concurrency=1 --test-timeout=600000 "D:/HHAiStudio/packages/openfilm/studio/server/*.test.mjs"
```

### 3.4 实机验证

启动应用：
```powershell
Set-Location D:\HHAiStudio\apps\desktop
node scripts/start.mjs --no-build
```
然后人工确认（可用截图或读页面）：
1. 打开设置面板（左上角菜单 → Settings）→ 底部**没有**三个链接
2. 打开应用菜单（左上角 Logo）→ **没有**「反馈」「给个星标」两项，但**仍有**「社区」及其展开的 Discord 等图标
3. 菜单里其它项（设置、社区、语言等）**功能正常**，没有报错

### 3.5 不破坏其它功能

- 「社区」按钮及其 flyout 里的 Discord / GitHub discussions 图标**仍能正常显示**
- `CREATOR_CHANNELS`（小红书、B站、抖音、Instagram、YouTube）**仍能正常显示**
- 应用菜单的打开/关闭、hover 展开行为不变

---

## 4. 边界与注意事项

| 项 | 说明 |
|---|---|
| **不要动** i18n 词条 | `settings.links.*` / `appMenu.feedback` / `appMenu.star` 变成死词条即可。删词条涉及 5 个语言包 × 7 个 key，且 `t()` 缺词条回退行为未实测，收益低风险高。**如需清理，另开任务**。 |
| **不要动** `communityChannels` | 社区频道（含 `github.com/openfilm/openfilm/discussions`）不在本任务范围 |
| **不要动** `CREATOR_CHANNELS` / `CREATOR_HANDLE` | 创作者社媒账号，与上游官网无关 |
| **不要动** `apps/desktop/src/main.mjs` 的外链拦截 | 那是通用机制，其他外链可能仍走它 |
| **不要动** 任何 `openfilm` 小写的内部标识符 | 包名、provider id、CSS 类名、localStorage key、`product` 字段等，按口径留到阶段2 |
| **源仓只读** | `D:\HAIStudio\Openfilm1` 全程禁止修改 |
| **保留文件编码与行尾** | 本仓文件为 UTF-8（无 BOM）+ LF；用编辑工具改，不要用会加 BOM 或改行尾的写法 |
| **不要提交 git** | 除非明确要求 |

---

## 5. 完成后请报告

用中文报告，包含：

1. **改了哪些文件、每一处改了什么**（文件路径 + 行号 + 改前改后）
2. **`build:ui` 的退出码**
3. **回归测试的结果**（跑了哪些、pass/fail 多少）
4. **实机验证的结论**（三处链接是否都已消失、社区/社媒图标是否仍在）
5. **是否遇到预料外的情况**（尤其是 `MessageSquare` / `Star` 是否还有别的用处、TS 是否报未使用 import）
6. **有没有留下任何指向上游官网/仓库的用户可见外链**（自检结论）
