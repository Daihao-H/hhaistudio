# 打包只保留中文（R-LOCALE-01）

这个桌面包是**中文版**：装进包里的界面只带简体中文一份词表，其余四份（en / es / ja / ko）不随包走。
源码里的五份词表**一个都没删**，恢复多语言只要改一个开关、重新构建，不用重做任何文案。

## 开关在哪、怎么用

| 开关 | 位置 | 作用 |
| --- | --- | --- |
| `HHAI_LOCALE_ONLY` | 环境变量 | `1`（默认）= 只带简体中文；`0` = 多语言 |
| `--all-languages` | `release.mjs` 的命令行 | 同上：这一次构建要多语言 |

- **默认就是中文版**：`packages/openfilm/studio/ui/vite.config.ts` 与 `apps/desktop/shell/vite.config.ts`
  都把开关算作「开」（只有显式写成 `0/false/no/off` 才是关）。
- `apps/desktop/scripts/release.mjs` 在构建前把这个决定算出来，显式透传给两次 vite 构建，并打印一行
  `Locale: zh-CN only (HHAI_LOCALE_ONLY=1)` / `Locale: all languages (HHAI_LOCALE_ONLY=0)`。

```powershell
# 多语言构建（一次性）
$env:HHAI_LOCALE_ONLY = '0'
node apps\desktop\scripts\release.mjs --platform=win
# 或者
node apps\desktop\scripts\release.mjs --platform=win --all-languages
```

## 开关怎么一路传到词表

```
release.mjs（算开关 → env: buildEnv）
  └─ vite build --config shell/vite.config.ts          ← 窗口页（内联 Studio 编辑器 + 聊天）
  └─ vite build --config studio/ui/vite.config.ts       ← Studio 编辑器页
        └─ define: { __HHAI_LOCALE_ONLY__: 'true' }    ← 编译期常量
              └─ src/i18n/locale-only.ts（LOCALE_ONLY）
                    ├─ src/i18n/index.ts        Studio 的语言表、current()、languageFor()、回退词表
                    ├─ src/lib/whats-new.ts     每种语言的发版说明
                    └─ apps/desktop/chat/src/i18n/index.ts   聊天那侧的词表
```

`define` 出来的是编译期常量：源码里只走中文的分支被常量折叠掉，其余四份词表因此**不进模块图**，
产物里也就没有它们（不是「打包时删文件」，是压根没被打包器看见）。

## 单语言下的确定行为

- `LANGUAGES` 只有 `zh-CN` 一项（源码层面仍是五种，`Language` 类型不变，`Record<Language, …>` 不受影响）。
- `current()` 恒返回 `zh-CN`；`languageFor()` 把任何系统标签都映射到 `zh-CN`。
- localStorage 的键名 `openfilm.language` **保留不改名**；里面残留的旧值（如 `en`）不在语言表里，
  自然不生效。
- 界面上的语言选择入口不出现（`SettingsModal` 里那一条整个不渲染），所以界面上看不到
  English / 日本語 / 한국어 / Español。
- 按语言分支的地方走中文支路：导出渠道 `bilibili` / `jianying`、分享与社区渠道的中文链接、
  发版说明取中文那一份。

## 门禁

```powershell
# 默认：只扫工作区的两个 dist + 源码层
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1

# 显式扫某个产物目录（扫正式包必须这样指明）
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Product D:\HHAiStudio\apps\desktop\.release\win-x64\out\win-unpacked

# 只查源码与运行时，不扫任何产物
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -SkipProduct
```

一条命令，**两层判定**，一个退出码（全过 = 0，真不过 = 1）：

**源码层**（永远查，8 条）

1. **源码词包仍 0 品牌残留**：Studio 五份 + 聊天五份词表都在、词条一样多（没被掏空）、没有上游产品名。
2. **运行时语言集合只含 zh-CN**，`languageFor()` 任何系统标签都映射到 zh-CN，`current()` 恒返回 zh-CN。
3. **localStorage 里残留的旧值不生效**（键名 `openfilm.language` 不变）。
4. **检索词表里没有英文**（回退词表就是中文那份）。

**产物层**（给了产物目录才查）

5. **产物只含 zh-CN**：产物目录或 `app.asar` 里找不到 en/es/ja/ko 词包独有的串，找得到中文词包与中文键。
6. **界面无语言切换项**：产物里没有语言表里的别的语言。
7. **导出渠道走 bilibili / jianying**：产物里导出渠道仍按语言分支，而运行时语言恒为 `zh-CN`。

### 产物目录不再自动回落

不给 `-Product` 时**只扫工作区**的这两个目录：

- `packages\openfilm\studio\ui\dist`
- `apps\desktop\shell\dist`

**不再自动回落到 `apps\desktop\.release\...` 里的正式包。** 旧正式包还躺在原地（它是这个开关之前构建的，里面还是五份词表），
自动回落等于天天把「旧包没重建」报成「产品有缺陷」。要扫正式包必须显式写 `-Product <目录>`
（`-ProductDir` 保留为兼容别名，两个同时给且指向不同目录会直接报错）。

### 过期产物判 SKIP，不算失败

扫产物前先比时间：**产物的构建时间**（产物目录里最新文件的修改时间）与**工作区源码最新改动时间**
（全仓扫一遍，排除 `dist` / `out` / `.release` / `node_modules` 这些产物与依赖目录；`qa\` 是门禁工具自己，不计入基线）。

- **产物早于源码** → 这个产物没重建 → 这一组的产物层整组判 **SKIP**：不算不过、不算失败、**不进退出码**；
  但照样扫、照样列出命中了什么、落在哪个文件（重建后复验要看的线索）。
- **产物不早于源码** → 产物层正常判定；不过时列出具体哪几项命中、落在哪个文件
  （探针对「缺 N 条」这类只给键名不给落点的项，门禁会再在产物目录里搜一遍键名，把落点文件打出来）。

过期的产物层输出里会明写这两句：

> 这是未重建的旧产物，不要删词包（R-LOCALE-01 第 1 条：Studio 五份词包 + 聊天五份，一个都不能删）。
> 需重建正式包后再复验：重建正式包后用 `-Product <正式包目录>` 再跑一次。

**看到产物层 SKIP 或「旧产物」提示时，第一反应是重建产物，不是删词包。**
产物里出现 en / es / ja / ko 词包，绝大多数情况只说明「这个包是开关之前构建的」。

### 探针的一个已知口径问题

`产物里中文键齐全` 这条偶尔会报「缺 N 条」，但那几条键**其实在产物里**：探针拿词包里的**运行时值**
去匹配产物里的**源码文本**，两边转义不一样（反斜杠这类字符）对不上，就匹配不上了。
门禁会把缺的键名在产物目录里再搜一遍，把落点打出来：

```
[不过] 产物里中文键齐全（音频域 185 条，中文-only 下用户只看中文）  ——  缺 1 条：audioWork.sfxLib.pathPlaceholder ｜ 定位：audioWork.sfxLib.pathPlaceholder 的键名出现在：assets\index-BP8cDNS9.js（键名在产物里出现却判不过 —— 是探针的匹配口径问题，不是产物缺键）
```

这条要改的是探针（`qa\locale\probe-locale-only.mjs`），**不是词包，更不是产物**。

### 其他

- 探针脚本：`qa\locale\probe-locale-only.mjs`（源码/运行时判定与产物检索都在里面；`app.asar` 是自己读的头部 JSON）。
- 词条覆盖体检：`qa\locale\audit-keys.mjs`（`node qa\locale\audit-keys.mjs`）。中文-only 之后中文是唯一一份文案，
  少了键不会报错，界面上会直接显示 `settings.local.about.qwen3_tts` 这种路径串。这个脚本查三件事：五包**键集**
  逐键一致（不只是条数）、组件字面引用的键 0 缺失、**动态拼接**的键域齐全 —— 域不是从文案里猜的，是从
  `server\local-models.mjs` 的 `ABOUT` 表与 `src\lib\local-models.ts` 的 `LOCAL_KINDS` 读的，
  所以后端加一个模型、前端加一个 kind，第二天就会被它抓出来。
- **「界面无语言切换项」这条判的是 `name:"English"` 这种语言表字段，不是裸串。**
  裸串（`English` / `Español` / `日本語` / `한국어`）在产物里**合法地**出现于别处 —— 最典型是字幕语言列表
  （`studio/server/film-subtitle.mjs` 用 `native:` / `english:` 字段），以及一些平台名文案。
  用裸串匹配会误报「还有语言切换入口」，所以这条必须带 `name:` 前缀。
- 记录文件：`qa\locale\.last-run-<yyyyMMdd-HHmmss>.txt`。

**恢复多语言后这个门禁的产物判定会不通过** —— 那是预期的：它守的就是「中文版产物」。
恢复多语言时源码与运行时那几条仍可用（`-SkipProduct`）。

## 恢复多语言要做什么

1. 构建时加 `--all-languages`（或 `HHAI_LOCALE_ONLY=0`），重新构建。
2. 词表、界面、`openfilm.language` 键名都不用动：多语言那套逻辑一直在源码里（`i18n/index.ts` 的
   `ALL_LANGUAGES`、`phrasesUnder()` 的英文回退、`languageFor()` 的标签匹配）。
3. 想把界面上的语言选择入口放回来：`SettingsModal.tsx` 里那一条是按 `LANGUAGES.length > 1` 渲染的，
   多语言构建下它自己就回来了，不用改代码。
4. 重验：`qa\locale\verify-locale-only.ps1 -SkipProduct`（源码与运行时那几条仍过），
   再看一眼产物里四种词表都回来了。

## 体积收益（实测）

测法：`find <产物目录> -type f -printf '%s\n' | awk '{s+=$1} END{print s}'`（含隐藏文件，各 16 个文件）。
两次构建除 `HHAI_LOCALE_ONLY` 外参数相同：`node apps\desktop\node_modules\vite\bin\vite.js build --config <见下> --outDir <目录> --emptyOutDir`，
配置文件分别是 `packages/openfilm/studio/ui/vite.config.ts` 与 `apps/desktop/shell/vite.config.ts`。

| 产物 | 多语言 | 只带中文 | 省下 | 比例 |
| --- | --- | --- | --- | --- |
| `packages/openfilm/studio/ui/dist`（Studio 编辑器页） | 3,482,789 字节 | 2,902,476 字节 | **580,313 字节** | 16.66% |
| `apps/desktop/shell/dist`（窗口页：编辑器 + 聊天） | 4,181,184 字节 | 3,541,762 字节 | **639,422 字节** | 15.29% |
| 两套合计 | 7,663,973 字节 | 6,444,238 字节 | **1,219,735 字节**（1.16 MiB） | 15.92% |
| `app.asar`（装进安装包的那部分，另一次完整验证构建实测） | 111,642,849 字节 | 111,040,310 字节 | **602,539 字节** | 0.54% |

- 对 313.6 MB 的安装包上限约 −0.39%：安装包里的 JS 还经 LZMA 二次压缩，实际会更小。
- 词条数会随开发增长（写这份说明时五包各 3007 条），绝对字节会变，**比例**才是稳定的那个数。

## 改了哪些文件

- `packages/openfilm/studio/ui/src/i18n/locale-only.ts`（新）：开关本身。
- `packages/openfilm/studio/ui/src/i18n/index.ts`：语言集合、运行时行为、回退词表。
- `packages/openfilm/studio/ui/vite.config.ts`、`apps/desktop/shell/vite.config.ts`：注入开关。
- `apps/desktop/scripts/release.mjs`：算开关并透传给两次 vite 构建。
- `apps/desktop/chat/src/i18n/index.ts`：聊天那侧的词表同样只带中文。
- `packages/openfilm/studio/ui/src/lib/whats-new.ts`：发版说明只带中文那一份。
- `packages/openfilm/studio/ui/src/components/settings/SettingsModal.tsx`：单语言时不显示语言选择入口。
- `packages/openfilm/studio/ui/src/components/WhatsNew.tsx`：取不到当前语言的说明时不空白。
- `qa/locale/verify-locale-only.ps1`（新）、`qa/locale/probe-locale-only.mjs`（新）：门禁。

## 边界（没跟着变的）

- **主进程的原生菜单与对话框**（`apps/desktop/src/i18n/menu.mjs` 等）仍是五份文案随包走：主进程是源码直接进包的，
  没有打包器帮它剔除。菜单语言跟着页面走（页面报 `zh-CN`，菜单就是中文），但包里仍带着另外四份文案。
- **字幕语言列表**（`studio/server/film-subtitle.mjs` 的 `FILM_SUBTITLE_LANGUAGES`）是字幕轨的语言，
  与界面语言无关，五种都在，是功能不是残留。
- **字体脚本分组**（`FontFamilyPicker` 的 zh-CN / ja-JP / ko-KR / latin）是字体的书写系统分组，与界面语言无关：
  `lib/font-menu.ts` 的 `localeFromName()` 按**字体名**判语系（含 `JP/Japanese/Gothic/Mincho` 或假名 → ja-JP，
  `KR/Korean` 或谚文 → ko-KR），四个分组恒在，变的是排序（由图层文字是不是 CJK 决定）。
  **中文-only 下这两组也要留着** —— 装了日文/韩文字体的用户仍要有入口；分组标题是
  `inspector.fontGroupJa` / `fontGroupKo` 这两个中文词条（中文包里已有「日文」「韩文」），不依赖日/韩词包。
- **导出渠道的按语言分支**（`ExportCenter.tsx` 的 `language === 'zh-CN' ? 'bilibili' : 'youtube'`、
  `export-spec.ts` 的 `defaultPlatformFor` / `knownDraftAppFor` / `draftAppFor`）两条分支都留着：中文版只走中文那支，
  但同一份源码还构建多语言版，删了另一支那条构建就坏。中文列表里**非中国平台的预设也仍全部在列**
  （`exportPresetsFor('zh-CN')` = 中国平台在前 + 其余平台照旧）。
