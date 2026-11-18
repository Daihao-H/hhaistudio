# 交付报告 · U-202 + U-203 外链清理线（Dev C2 · frontend-links）

> 执行人：寇豆码 ｜ 日期：2026-11-17 ｜ 状态：**自测通过，待评审**
> 依据：TASKS-v04-batch-2026-11-17 §U-202/§U-203 ＋ SOLUTION §4.6.4/§4.6.5（契约冻结稿）

---

## U-202 Logo 弹窗社区入口删除 + product-links 清理（D-03）

### 改动文件（备份均在同目录 `*.bak-20261117-1828`）

| 文件 | 动作 |
|---|---|
| `studio\ui\src\components\AppMenu.tsx` | 删社区菜单行 + 社区二级弹层整块；连带清理 `noUnusedLocals` 面 |
| `studio\ui\src\lib\product-links.ts` | 删 `communityChannels`、`CREATOR_HANDLE` 导出；只剩 `CREATOR_CHANNELS` + `creatorChannels` |
| `studio\ui\src\lib\brand-links.test.ts` | 删 ：23-26 四行断言 + import 收窄；其余断言原样保留 |

### AppMenu.tsx 连带清理明细（SOLUTION R5 清单逐项核对）

- **import 删除**：`Users`、`ChevronRight`（lucide）；`communityChannels`、`creatorChannels`、`CREATOR_HANDLE`（product-links）；`SocialLogo`、`type SocialPlatform`；`Tooltip`、`Toast`、`useToast`；`studioHost`；`useLanguage`（language 弹层外无引用，tsc 把关确认）；`useClickOpen`/`menuStep`/`BrandLogo`/`Popover`/`Settings2` 保留。
- **状态/ref/handler 删除**：`community`、`position` state；`communityTrigger`、`flyout` ref；`closeCommunity`、`hideCommunitySoon`、`openCommunity`、`social()`、`weChat()`；社区定位 `useLayoutEffect` 整块；`closeTimer`/`stopTimer`（唯一写入点 hideCommunitySoon 随删，连同两处 cleanup effect 简化）；`SIDE_GAP`/`SIDE_CLOSE_MS` 常量（0 残余引用）。
- **简化（非删除）**：`onKeyDown` 去 `sub` 参数与 ArrowLeft/ArrowRight 分支（弹层没了）；`focus`/`focusPanel` 去二级面板参数；面板 div 去 `onMouseLeave`；设置行去 `onMouseEnter/onFocus` 社区联动；尾部 `<Toast/>` 随 useToast 删除。
- **保留**：键盘导航（ArrowUp/Down/Home/End + `menuStep`）单行自然退化，无特判——符合卡内验收口径。

### 验收标准逐条对照（A-07）

| # | 验收标准 | 结果 | 证据 |
|---|---|---|---|
| 1 | Logo 弹窗设置项下方无【社区】行 | ✅ | AppMenu.tsx 面板内仅剩设置行（`onSettings('general')`），无占位无空态 |
| 2 | `appMenu.community` 渲染路径 0 引用 | ✅ | grep `appMenu.community`（非 i18n、非 bak）= 0 命中 |
| 3 | 无 unused import（tsc 0 错） | ✅ | `tsc -p studio/ui` exit 0 |

### 自测命令与关键输出

```
tsc -p studio/ui                → exit 0，0 错
node --test src/lib/brand-links.test.ts    → 3 tests, 3 pass, 0 fail
node --test src/lib/locale-only-guard.test.ts → 5 tests, 5 pass, 0 fail（R6 护栏未被误伤）
grep communityChannels|CREATOR_HANDLE（非 bak，全 ui/src）→ 0 命中
```

- `brand-links.test.ts` 保留断言全绿：`BRAND.site/siteUrl/accountUrl/docsUrl/changelogUrl/community.*/creator.handle`、`PROVIDER_SITES` 两测、`CREATOR_CHANNELS` 五渠道深比较——SOLUTION §4.6.4「对象字面量属性不触发 noUnusedLocals、保留配置面」口径落实。
- ⚠️ dev 4757 手测（弹窗只剩【设置】一行、键盘上下键不报错）：当前 dev 实例未运行，无法实测——交主理人回归时补验（tsc/单测已覆盖编译与护栏面）。

---

## U-203 设置页 3 处 openfilm.dev 链接删除（D-07）

### 改动文件（备份均在同目录 `*.bak-20261117-1828`）

| 文件 | 动作 |
|---|---|
| `studio\ui\src\components\settings\AgentsSection.tsx` | 删「查看账户」按钮（原 ：438）；连带删 `BRAND` import 与 lucide `ExternalLink` import |
| `studio\ui\src\components\settings\OpenFilmAgentDialog.tsx` | `DialogIdentity` 不传 `website` prop（原 ：61-62）；连带删 `BRAND` import |
| `studio\ui\src\components\settings\ProvidersSection.tsx` | `:136` 改 `const site = provider.id === 'openfilm' ? undefined : PROVIDER_SITES[provider.id];`；`:146` 渲染条件不动 |

### 契约落实要点

- **内部标识符按口径③零改动**：provider id `openfilm`、`ProviderMark id="openfilm"`、`PROVIDER_SITES.openfilm`、`saveOpenFilmModels`、`BRAND.accountUrl` 常量全部保留——`brand-links.ts` 本卡零改动。
- `SettingsLinkButton` 在 AgentsSection 仍有引用（:262 安装按钮）→ import 保留；`SettingsLinkButton` 在 OpenFilmAgentDialog 本就未用。
- `DialogIdentity.website` 本就是可选 prop，不传即整行不渲染（元素级删除、无占位）。
- 其他服务商官网链接完整保留（仅 openfilm 项被渲染条件过滤）。

### 验收标准逐条对照（A-04）

| # | 验收标准 | 结果 | 证据 |
|---|---|---|---|
| 1 | 设置页范围内用户可见 OpenFilm 字样 0 命中 | ✅ | 三文件 grep `BRAND` = 0 残余（`BRAND.accountUrl` 渲染面 0 命中，仅 brand-links.test.ts:12 常量断言保留）；弹窗身份区 website 行不渲染；openfilm 服务商卡片无官网链接 |
| 2 | 元素级删除无空白区块、主操作完整保留 | ✅ | AgentsSection ready 态仍保留「断开连接」按钮 + 模型排序（OpenFilmAgentDialog 的 ReorderList/开关/保存/重置全部未动）；ProvidersSection 的连接/密钥/定价链接未动 |

### 自测命令与关键输出

```
tsc -p studio/ui                → exit 0，0 错
grep BRAND（三文件）             → 0 命中
grep BRAND.accountUrl（非 bak）  → 仅 brand-links.test.ts:12（配置面断言，按 SOLUTION §4.6.4 保留）
```

- ⚠️ dev 4757 手测（账户弹窗无「查看账户」、身份区无网站行、openfilm 卡片无官网、其他服务商链接仍在）：dev 实例未运行，待主理人回归补验。

---

## 编码规范核对

- 六个改动文件均 UTF-8 无 BOM + 纯 LF（Node 逐字节核验 CR=0；首三字节无 BOM）。
- 未触发构建；未动安装包与 `~\.hhai-studio\`、`~\.openfilm\`。
- 未触碰词包文件（zh-CN.ts 等）；死键（`appMenu.community`/`officialCommunity`/`social.*`/`weChat*`/`settings.providers.account` 按 §4.6.3 属保留或死键保留）全部未删词包。
- `locale-only-guard.test.ts` 零改动，`creatorChannels`/`CREATOR_CHANNELS` 护栏测试全绿（R6）。

## 涉及文件清单

- 修改（各带 `.bak-20261117-1828` 备份）：AppMenu.tsx、product-links.ts、brand-links.test.ts、AgentsSection.tsx、OpenFilmAgentDialog.tsx、ProvidersSection.tsx
- 新建：无 ｜ 复用确认：`DialogIdentity` 可选 website、`SettingsLinkButton`/`PROVIDER_SITES` 既有引用未新增重复实现

## 未覆盖项 / 遗留问题

1. dev 4757 浏览器手测待主理人回归时补验（两卡的 UI 可见面项；编译与单测面已全绿）。
2. U-401（口径文件修订）依赖本线 U-203 完成——已就绪。
