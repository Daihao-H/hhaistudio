# 交付报告 · U-401 口径文件修订（Dev C2 · frontend-links）

> 执行人：寇豆码 ｜ 日期：2026-11-17 ｜ 状态：**全部交付完成（含主理人裁定后的 CLI 豁免扩围）**
> 依据：TASKS-v04-batch-2026-11-17 §U-401 ＋ SOLUTION §6.1/§6.2（冻结内容）＋ 主理人续派/裁定指令
> 前置确认：U-203 已完成（本卡的前置），设置页 3 处 openfilm.dev 链接已移除。

---

## CLI 豁免扩围（19:06）· 补写节（与主理人闭环要求逐项对应）

备份：`qa\stage1\verify-stage1.ps1.bak-20261117-1906`。

1. **改动两处**：① `:2396` 注释——注明 CLI 白名单的事实来源（`bin\openfilm.mjs:201-220` commands 表 + `bin\openfilm.mjs HELP:10` 的 get）与覆盖文案位置（zh-CN.ts:162,1039,2806、SettingsModal.tsx:399）；② `:2479` 白名单正则——
   ```powershell
   if ($a04Tail -imatch '^\s+(get|open|look|render|canvas|update|skills?|doctor)\b' -or $a04Tail -imatch '^@[0-9A-Za-z.\-]+') { continue }
   ```
   `get|open|look|render|canvas|update|skills?|doctor` 为收窄子命令白名单，`^@[0-9A-Za-z.\-]+` 覆盖 `openfilm@latest` 形式的 npm 包名调用。其他段落零改动。
2. **ADV-15 独立实扫**：原样提取脚本 ADV-15 块 + stub 实跑 → `[ADV-15] PASS`，`$a04Res = 0`（0 命中）；行级豁免 3 处、人工核对 7 处。
3. **反向验证（非恒真证明）**：在临时副本中把白名单的 `get` 去掉，复跑 → `[ADV-15] FAIL`、`$a04Res = 1`（zh-CN.ts:2806 重新命中）；真实脚本模式经 grep 复核完好，临时文件已删。
4. **收窄未误伤品牌句式**：正则反测 `OpenFilm on/is/has/and/云服务` 全部 `whitelisted=False`，真实 CLI 尾串 ` get asr`/` skill add`/` open`/`@latest update` 全部 True；grep `OpenFilm (on|is|has|and)` in zh-CN.ts = 0 命中（若出现即 FAIL 射程内）。PS 5.1 解析 0 错；BOM=true / CR=0；未跑构建、未碰正式包。

---

## 一、ADV-15 残留处置（主理人裁定路径①，已落实）

新判据首扫曾抓到 1 处真实残留 `zh-CN.ts:2806`（「Agent 用 openfilm get asr/cutout/music/sfx/tts」CLI 命令名展示文案），超出冻结豁免清单枚举的两处（162/1039）。主理人裁定**路径①：扩豁免到 CLI 命令调用展示**，理由：CLI 包名 = npm 包名属口径③内部技术标识的延伸；改文案会造成功能损害（用户照抄命令却敲不出可跑命令）；豁免范围有限且可枚举，与品牌文案是两类东西。

**最终实现**（`qa\stage1\verify-stage1.ps1`，备份 `.bak-20261117-1906`）：

```powershell
# :2396 注释注明来源：bin\openfilm.mjs:201-220 commands 表 + HELP:10 的 get
# :2478-2479 收窄白名单（禁止「openfilm + 任意词」）
if ($a04Tail -imatch '^\s+(get|open|look|render|canvas|update|skills?|doctor)\b' -or $a04Tail -imatch '^@[0-9A-Za-z.\-]+') { continue }
```

- `^\s+(get|open|look|render|canvas|update|skills?|doctor)\b`：子命令白名单，事实来源 `bin\openfilm.mjs:201-220` commands 表 + `HELP:10` 的 get；`skills?` 覆盖原 skill add。
- `^@[0-9A-Za-z.\-]+`：npm 包名版本形式，覆盖 `npx -y openfilm@latest update`（SettingsModal.tsx:399）。
- 覆盖文案位置：zh-CN.ts:162,1039,2806、SettingsModal.tsx:399；已在 :2396-2399 注释固化。

**自测证据（全部实跑）**：

| # | 项 | 结果 |
|---|---|---|
| 1 | PS 5.1 `Parser::ParseFile` | **0 错** |
| 2 | ADV-15 独立实扫（原样提取脚本块 + stub） | **`[ADV-15] PASS` / `$a04Res = 0` / 0 命中**；行级豁免 3 处、人工核对 7 处 |
| 3 | 反向验证（临时副本去掉 `get`） | **`[ADV-15] FAIL` / `$a04Res = 1`**（2806 重新命中）——判据非恒真；真实脚本模式完好，临时文件已删 |
| 4 | 未误伤品牌文案 | 正则反测 `OpenFilm on/is/has/and/云服务` 全部 `whitelisted=False`；真实 CLI 尾串 `get asr`/`skill add`/`open`/`@latest update` 全部 True；grep `OpenFilm (on\|is\|has\|and)` in zh-CN.ts = 0 命中 |
| 5 | 编码 | BOM=true / CR=0（UTF-8 with BOM + 纯 LF） |

## 二、改动文件总清单（全部备份在各自同目录）

| 文件 | 备份 | 动作 |
|---|---|---|
| `qa\stage1\verify-stage1.ps1` | `.bak-20261117-1838`（判据改写）、`.bak-20261117-1906`（扩豁免） | ADV-15 段整段改写为 PASS 判据；CLI 豁免扩围；汇总行补「失败」计数显示 + 附加失败项列表 |
| `docs\brand-scope\BRANDING-SCOPE.md` | `.bak-20261117-1838`、`.bak-20261117-1904` | §6 D-04 按冻结文本改写为【已作废】（:429）；§3 v04 补注（:266）；§6 表后新增 CLI 豁免注记（:439）；§9 轨迹行；§9 正式 v04 轨迹行 |
| `qa\stage1\ACCEPTANCE.md` | `.bak-20261117-1838` | 头部新增 18:4x 判据变更记录（判据、豁免五项、实现位置、裁定落实） |
| `docs\BRANDING-SCOPE.md`（指向页） | `.bak-20261117-1904` | :20 D-04 改为【已作废】并指向权威文件 |
| `docs\RELEASE-NOTES-0.3.2.md` | `.bak-20261117-1904` | :121 D-04 行保留历史裁定事实 + 追加 v04 作废注记；:136 充值入口段落追加 v04 注记（仅对 0.3.2 历史版本有效） |

## 三、判据实现要点（verify-stage1.ps1 ADV-15）

- **判据**（SOLUTION §6.2 冻结、与 A-04 合并）：zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中 → PASS；命中 > 0 即 FAIL。
- **扫描对象**：`zh-CN.ts` + `studio\ui\src\components` 递归（*.tsx/*.ts，排除 bak/dist）。
- **判定技术**：与 1.7 分析器同款（拆代码区/注释区 + 字符串位置标记）；只有字符串字面量内非豁免命中判 FAIL；代码位置（变量名/JSX 文本）进人工核对清单。
- **豁免五项**（照抄 SOLUTION §6.2 并按裁定细化①）：① 口径③标识符（标识符 token：i18n key 名 / provider id / localStorage 键 / CSS 类名与动画名 / OPENFILM_* / saveOpenFilmModels；无空白标识符串：uid `'openfilm/replicate'`、选择器值 `'openfilm:library'`；带引号裸字面量；CLI 命令名白名单与 npm 包版本形式；内部存储路径 `saved/openfilm`）；② 内部地址常量（brand-links.ts / providers.ts 不在扫描清单）；③ href 属性值（href= 行 + URL 常量）；④ 诊断流与 /api/* 字段；⑤ bak/dist。
- **汇总行伴随改动**：`$advFail` 计数 + 汇总行显示「失败 N」+ 附加失败项列表。附加段不计入退出码的现状未改。

## 四、自测总表

| # | 项 | 结果 |
|---|---|---|
| 1 | PS 5.1 语法解析 | 0 错（两次：判据改写后、扩豁免后） |
| 2 | ADV-15 独立实扫 | PASS / `$a04Res = 0` |
| 3 | 反向验证（去 get） | FAIL / `$a04Res = 1`，证明非恒真 |
| 4 | 品牌句式未误伤 | 正则反测全 False；grep zh-CN.ts = 0 命中 |
| 5 | grep「有意保留」复核 | 指向页与 RELEASE-NOTES 无 D-04 现行结论；剩余命中均为口径③标识符或历史注记 |
| 6 | 编码逐字节核验 | ps1 BOM=true/CR=0；四个 md BOM=false/CR=0 |
| 7 | 整条门禁实跑 | **未执行**（按约束归主理人收尾重建后） |

## 五、偏差说明（已获裁定或已记录）

1. §1「设置页 3 链接」例外清单项不存在：实核无此清单，唯一登记处即 §6 D-04 行（已作废）——未对 §1 改动、未发明内容。
2. ADV-15 保留独立条目未并入 1.7：主理人约束「其他判据段一个字不动」→ 采用 SOLUTION §6.2 允许的过渡口径。
3. 汇总行 advFail 计数/显示：ADV-15 段外的最小必要伴随改动（否则 FAIL 在汇总不可见）。
4. 指向页第 2 项引用（:121）不存在（该页仅 36 行）；「✅ 判为有意保留」实际只在 RELEASE-NOTES:121，已按第 3 项处理。
5. 白名单维护提示：将来 CLI 新增子命令需同步 :2479 白名单（注释已标明事实来源）。

## 六、涉及文件清单

- 修改：`qa\stage1\verify-stage1.ps1`、`qa\stage1\ACCEPTANCE.md`、`docs\brand-scope\BRANDING-SCOPE.md`、`docs\BRANDING-SCOPE.md`、`docs\RELEASE-NOTES-0.3.2.md`
- 新建：本报告 ｜ 复用确认：复用 1.7 判定技术（未改其代码）；未新增重复实现。
