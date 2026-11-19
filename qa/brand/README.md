# 用户可见 href 域名白名单门禁

判一件事：**界面上能点出去的地址，域名必须落在白名单里。**

上游（OpenFilm）的官网、账号页、仓库地址一旦混进用户可见的链接里，就等于把品牌露出去 ——
「用户可见面已清」不能靠人肉复查，得有门禁。这个门禁扫源码、不构建、不装包、不碰产物。

```powershell
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\brand\verify-brand-links.ps1

# 把每一处 URL 字面量都列出来（在白名单的 / 被排除的 / 动态未判定的）
powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\brand\verify-brand-links.ps1 -ListAll
```

| 退出码 | 含义 |
| --- | --- |
| 0 | 所有用户可见外链的域名都在白名单里 |
| 1 | 有域名不在白名单（打印 `文件:行号 → 域名` + 那一行原文） |
| 2 | 用法 / 配置错（扫描目录不在、白名单文件不在、白名单不是合法 JSON） |

记录文件：`qa\brand\.last-run-<yyyyMMdd-HHmmss>.txt`（UTF-8 无 BOM + 纯 LF）。

## 扫什么

- 范围：`packages\openfilm\studio\ui\src` 下的 `.ts` / `.tsx`（可用 `-ScanRoot` 改）。
- 挑出来的 URL：引号里包着的 `http(s)://…` 字面量。位置型（JSX 的 `href=`、`window.open`、
  `location.href` / `location.assign`、`a.href =`）与兜底型（其余任何 http(s) 字面量，例如 i18n
  文案里给用户看的地址、设置页服务商地址的默认值）一起判 —— 位置型会漏掉「URL 被拼出来再传进
  href」的写法，兜底型补上这一块。
- 主机名是运行时才决定的（`https://${site}` 这种）：**静态判不了，不判违规**，但会列进报告的
  「动态主机（未判定）」里，让人看得见。

## 明确排除（写在 `domain-whitelist.json` 里）

| 排除项 | 为什么 |
| --- | --- |
| 注释行里的地址 | 不是用户可见 |
| 非 http(s) 协议（`mailto:` / `data:` / `blob:` / `file:` / 平台内部协议） | 不是外链域名 |
| 相对地址（`#/锚点`、`/路径`、`./路径`） | 不是域名 |
| `localhost` / `127.0.0.1` / `0.0.0.0` / `::1` / `*.localhost` / `*.local` / `*.internal` | 本机服务与 vite 内部地址 |
| `http://www.w3.org/2000/svg` | XML·SVG 命名空间标识符，不是链接 |
| IANA 保留域名（`example.com` 及其子域、`*.example`） | 本来就不是域名，不是「放行」 |
| 没有点的主机名（`http://studio`、`http://x/`） | 占位基址 |
| `*.test.ts` / `*.test.tsx` | 测试文件不是用户可见面 |
| `lib/upstream-links.ts` | **全仓库唯一例外**：它是「被拦的域名」清单，不是出链（该文件自己也这么写） |
| 口径③内部技术标识符（`openfilm-*` 包名、`openfilm.language`、provider id、CLI 命令名、存储路径） | 有意保留，不是外链域名，本门禁不碰 |

## 白名单怎么加

白名单在 `qa\brand\domain-whitelist.json`：

- `ownDomains` —— **自有域名**。业务方还没定域名，所以现在是空数组，也就是
  **「域名未定前不放行任何自有域名」**：任何自有域名出现在用户可见外链里都会判违规。
  域名定了，只改这一处，再跑一次门禁。
- `thirdParty` —— 已知第三方（社区 / 创作者渠道 / 服务商官网）。

匹配规则：**域名本身或它的子域**。`www.bilibili.com` 命中 `bilibili.com`；
`bilibili.com.evil.example` 不会命中。加的时候只写主域名，不用写 `www.`。

## 临时豁免

尽量别用 —— 白名单才是正解。真要用（比如某个第三方域名短期不落白名单），在 `exemptions` 里加一条：

```json
"exemptions": [
  {
    "file": "components/SkillPage.tsx",
    "domain": "github.com",
    "reason": "社区技能页的作者仓库链接，短期不落白名单",
    "expires": "2026-12-31"
  }
]
```

`file` 相对扫描根目录（可以用通配符），`domain` 是要放行的域名。**每条都要写清理由与到期日**；
到期后门禁不再认这条豁免。

## 接到哪条流程里跑

建议接到 `qa\run-all.ps1`，作为**新增的一项**（放在「3. 阶段1 门禁」之后、「4. G-2」之前；
它只看源码，不需要 dev 实例，其实放到第 0 步之前失败得更快）：

```powershell
    # ---------------------------------------------------------------- 3.5 品牌外链白名单门禁
    $brandGate = Join-Path $RepoRoot 'qa\brand\verify-brand-links.ps1'
    Invoke-Phase -Title '3.5 品牌外链白名单门禁（verify-brand-links.ps1）' -Script $brandGate -Args @('-Root', $RepoRoot)
    Add-Phase '品牌外链门禁' $script:phaseCode
```

> **本次没有改 `qa\run-all.ps1`** —— 它的既有语义与阶段划分保持原样，接不接、什么时候接由人决定。
> 真加进去的话，记得同步改 `.SYNOPSIS` 里「跑什么」那段的条目列表。

另外两条和它互补的门禁（都在跑源码、不碰产物，可以随手一起跑）：

- `qa\locale\verify-locale-only.ps1` —— R-LOCALE-01：打包只保留中文（源码词包不许删、产物只带 zh-CN）。
- `qa\stage1\verify-stage1.ps1` —— 阶段1 全量门禁（要起 dev 实例、装包）。

## 已知边界

- **只扫 `packages\openfilm\studio\ui\src`。** `apps\desktop\src`（主进程）、
  `apps\desktop\chat\src`（聊天侧）、`packages\openfilm\studio\server`（后端）还没进范围 ——
  想扩就改 `-ScanRoot` 或在脚本里加扫描根，但要重新评估噪声。
- **动态主机判不了。** `https://${site}`、`https://${model.site}` 这类主机由运行时配置决定，
  静态判不了，只列出不判违规。真要管，得让配置本身进门禁（例如 product.json 的 `links` 段
  的域名要与 `domain-whitelist.json` 对得上）。
- **它是静态检查，不是运行时检查。** 运行时真正拦住上游地址的是
  `packages\openfilm\studio\ui\src\lib\upstream-links.ts` 的 `safeExternalUrl()`。
  两者互补：这个门禁保证「用户能点到的域名都在白名单里」，`safeExternalUrl` 保证「上游地址一个都不画」。
