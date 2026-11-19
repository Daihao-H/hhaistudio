# O6 · 一次重建、一切齐活 —— 0.4.0 发版 runbook

- 日期：2026-11-18
- 状态：runbook 稿（**本轮不执行**；执行时逐条复制粘贴）
- 依据：`docs\REVIEW-2026-11-18.md:217` 的 O6 建议行 + `:222-236` 的「发版前必办」清单
- 目标：**一次正式重建**，把版本号 / 中文-only / 音频域 / P3 音效库与语义检索全部装进同一个包，重建后一次性跑完全部复验，然后**人工分发**。

> **本 runbook 的写法约定**
> - 每一步给出：**命令** → **期望结果** → **失败怎么办**。
> - PowerShell **5.1 不支持 `&&` 与 `||`**。本 runbook 里每条命令都是**单条、可独立粘贴**的；需要串联时用 `if ($LASTEXITCODE -ne 0) { … }`。
> - **标 🔒 的步骤被业务方未定项卡住**，未拿到答复前**不要跳过、也不要假装做过**，按该步的「登记」小节记录并继续。
> - 所有命令在 `D:\HHAiStudio` 仓库根下执行。

---

## 0. 出发前的四句话

### 0.1 发版策略已变更（业务方 2026-11-18 拍板，优先级高于此前 P1/P2 假设）

| 项 | 原假设 | **现决策** |
|---|---|---|
| **P1 自有更新地址** | 传 `--feed=https://<自有更新服务>/desktop` | **取消** —— 不建更新服务。`--feed` 开关**已从 `release.mjs` 移除**，传入即报错 |
| **P2 Windows 代码签名证书** | 待采购，拿到后补签 | **不采购** —— 包保持不签名。`--sign` / `--sign-pass` **保留在仓库里备用不动**，但**本轮不安排签名步骤**，也**不写「待证书到位后补签」** |
| **更新策略** | electron-updater 自动更新 | **人工分发** —— 用户手动下载新安装包**覆盖安装**；应用**永不自动更新** |
| **版本号** | 0.4.0 搭车重建 | **仍是 0.4.0**，仍在同一次重建里落地 |
| **发版硬阻断** | P1 + P2 + W4 | **只剩一个 = G-2 W4**（见 §0.3） |

**代码侧状态（本轮实读核对，X-10A′ 已落地）**：
- `apps\desktop\scripts\release.mjs:6` —— 头部注释已写明「本版不含自动更新。没有更新通道、没有 feed、没有 publish；`--feed` 已移除（传入即报错）」。
- `release.mjs:74-77` —— **传 `--feed` 会直接 throw**：`'--feed 已移除：本版不含自动更新，不接受 --feed 开关。'`
- `release.mjs:424` —— 构建末行现在是 **`更新通道：无（本版不含自动更新）`**（不再是旧的 `feed: none …`）。
- `release.mjs:287-288` —— 无证书时打印 `code signing: none (no certificate given: the build stays unsigned)`（**本轮就是这一行，属预期**）。
- `release.mjs:377` + `:571-585` —— **`assertNoUpstreamFeed(stage, out)` 仍然保留**：产物里若混进上游更新源，**构建直接失败**。

### 0.2 本次不配 feed、不签名的**代价**（必须写进对外文案）

| 代价 | 表现 | 对外怎么写 |
|---|---|---|
| **SmartScreen 首次拦截** | 未签名 → 首次运行弹「Windows 已保护你的电脑」 | 「更多信息 → 仍要运行」。**这是已知现象，不是缺陷**（`qa\真机验收单-2026-11-17.md` C7 已登记） |
| **无自动更新通道** | 应用**永不**自己检查更新 | 「新版本由我们人工发布，请下载新安装包覆盖安装」 |
| **升级要用户动手** | 每次升级都要用户自己下载 + 覆盖安装 | 同上 |

### 0.3 ⛔ **唯一发版硬阻断：G-2 W4（真实上游机器）**

- 本机上游 OpenFilm 是 **HKLM 全用户安装**；
- `apps\desktop\scripts\installer.nsh` 按设计**只扫 HKCU**（源码注释写明「all users (HKLM) 那份需要管理员，不自动处理」）；
- → **本机测不了**。QA 的**假旧态 14/14 全过不能替代 W4**。
- → **必须有一台真实装过上游 OpenFilm 的机器**，跑 `docs\RELEASE-CHECKLIST.md:215` 的 **W4**。
- **P1/P2 取消后，这条是唯一的硬阻断。** 详见 §11.2。

### 0.4 当前正式包**不能被覆盖**

`apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe`
= 313,600,554 B / SHA256 `EF99E4A3…EDC14D`（2026-11-17 05:06:00，0.3.2，feed none、未签名）。

它的两份副本已在 `.release\artifacts\`：
`HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` 与 `…-0.3.2-pre-locale-build-EF99E4A3.exe`。

→ **Step 6 首次重建务必用 `--work-dir=` 写到别的目录**，确认无误后才谈替换正式包。

---

## 1. Step 1 · 环境前置

### 1.1 实测事实

| 事实 | 证据 |
|---|---|
| `release.mjs` 用 `execFileSync('pnpm', ['list','--prod','--depth','Infinity','--json'])` | 不带 shell，Windows 下**必须有 `pnpm.exe` 在 PATH**（`.cmd` 会 ENOENT） |
| `release.mjs` 用 `npm pack` / `npm install` | 同理需要 `npm.exe` |
| 全局 pnpm **不在 PATH**：`Get-Command pnpm` 无输出 | `C:\Users\USER\AppData\Roaming\npm\pnpm.cmd` 存在，但该目录**不在 PATH** |
| 全局 pnpm 模块**确实装了**，版本 **9.15.9** | `C:\Users\USER\AppData\Roaming\npm\node_modules\pnpm\package.json` |
| 仓库**自带 shim**：`apps\desktop\.release\shim\{npm.exe,pnpm.exe,shim.cjs}` | `shim.cjs:9-12` 的 MAP 指向真实 CLI |
| shim **本轮实测可用**：`npm config get registry` → `https://registry.npmjs.org/`；`pnpm config get store-dir` → `undefined`（真实 pnpm，无报错） | 本轮实跑 |
| 系统 node：`C:\Program Files\nodejs\node.exe` = **v25.8.0** | `node --version` |
| 仓库内另有 node：`D:\HHAiStudio\tools\node\node.exe` | 2026-11-18 08:1x 那次构建用的就是它 |
| electron **44.9.3**、electron-builder **26.15.3** | 2026-11-18 08:1x 构建日志 |

> **⚠️ shim 的一个坑**：`shim\npm.exe --version` 会打印 **node 的版本**（v25.8.0），不是 npm 的版本。
> 原因：shim.exe 就是 node.exe 的副本，`--version` 被 node 自己先消费掉了。
> **验证 shim 要用真实子命令**（如 `npm config get registry`），不要用 `--version`。

### 1.2 命令

**1a · 设置环境变量（本次 PowerShell 会话有效）**

```powershell
$env:OPENFILM_DOWNLOAD_MIRROR='https://ghfast.top'
$env:ELECTRON_MIRROR='https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_CUSTOM_DIR='v44.9.3'
$env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"
```

**1b · 把 shim 放到 PATH 最前面，并挂上 preload**

```powershell
$env:PATH="D:\HHAiStudio\apps\desktop\.release\shim;$env:PATH"
$env:NODE_OPTIONS="--require D:\HHAiStudio\apps\desktop\.release\shim\shim.cjs"
```

**1c · 验 shim 真的通**（不要用 `--version`）

```powershell
node -e "const {spawnSync}=require('child_process');const a=spawnSync('npm',['config','get','registry'],{encoding:'utf8'});const b=spawnSync('pnpm',['config','get','store-dir'],{encoding:'utf8'});console.log('npm:',a.status,(a.stdout||'').trim());console.log('pnpm:',b.status,(b.stdout||'').trim());"
```

**期望结果**：`npm: 0 https://registry.npmjs.org/`、`pnpm: 0 undefined`（或一个真实 store 路径）。
**失败怎么办**：
- `status: null` + `error` 含 `ENOENT` → PATH 没生效，检查 `$env:PATH` 第一段是不是 shim 目录（**分号分隔、不要多空格**）。
- 输出是 `v25.8.0` → 用了 `--version`（node 吃掉了参数），换真实子命令重测。
- `pnpm` 报 `Cannot find module` → 全局 pnpm 路径变了，重新查 `%APPDATA%\npm\node_modules\pnpm\bin\pnpm.cjs` 并更新 `shim.cjs` 的 MAP（**改前先备份**）。

**1d · 网络预检（本机 github.com 不可达）**

```powershell
node -e "const u=['https://registry.npmjs.org/','https://ghfast.top/','https://registry.npmmirror.com/-/binary/electron/'];Promise.all(u.map(async x=>{try{const r=await fetch(x,{method:'HEAD',signal:AbortSignal.timeout(15000)});return x+' -> '+r.status;}catch(e){return x+' -> ERR '+e.message;}})).then(a=>console.log(a.join('\n')));"
```

**期望结果**：三条都是可达状态码（`200`/`301`/`403` 都算通）。
**失败怎么办**：本机 `github.com` 不可达是**已知**的；`ghfast.top` 与 `npmmirror` 两条必须通。
若 npm 官方源超时，加 `$env:NPM_CONFIG_REGISTRY='https://registry.npmmirror.com'` 后重试 1c。

**1e · 记录本轮构建环境（后面要与包一起留档）**

```powershell
node apps\desktop\scripts\capture-build-env.mjs --artifact=HHAIStudio-Setup-x64-0.4.0-prebuild
```

**期望结果**：`.release\artifacts\HHAIStudio-Setup-x64-0.4.0-prebuild.build-env-<yyyyMMdd-HHmmss>.md` 生成。
**失败怎么办**：脚本只读（`capture-build-env.mjs:8`），失败不影响构建；记一笔，继续。

---

## 2. Step 2 · 清工作区（`.bak` / `tmp`）

### 2.1 事实

- `.gitignore` 已含 `*.bak-*`、`*.bak`、`.backups/`、`.doc-backup/`、`tmp/`、`asar-extract-tmp/`（实测 24-32 行）。
- `pack-audit.mjs` 命中 `\.bak-/` 即 **exit 1 硬阻断**（实测：2026-11-18 08:1x 构建日志末段「结论: PASS —— 装机内容里没有 .bak-* 备份文件（源码树里另有 116 个旧副本，由 package.json 的 files 字段挡在包外）」）。
- → **源码树里的 116 个 `.bak-*` 目前靠 `package.json` 的 `files` 字段挡在包外**，不是靠没有它们。**这依赖 `files` 字段的正确性**，Step 7 的 pack-audit 会实测。

### 2.2 命令

**2a · 先备份要改的文档（改既有文档前必做）**

```powershell
New-Item -ItemType Directory -Force -Path 'D:\HHAiStudio\.backups\20261118-x09' | Out-Null
Copy-Item -Force 'D:\HHAiStudio\docs\RELEASE-CHECKLIST.md' 'D:\HHAiStudio\.backups\20261118-x09\RELEASE-CHECKLIST.md.bak'
Copy-Item -Force 'D:\HHAiStudio\docs\RELEASE-NOTES-0.3.2.md' 'D:\HHAiStudio\.backups\20261118-x09\RELEASE-NOTES-0.3.2.md.bak'
```

**期望结果**：两个 `.bak` 落在 `.backups\20261118-x09\`（该目录已被 `.gitignore` 忽略，不会进包）。
**失败怎么办**：目录建不出来 → 检查 `D:\HHAiStudio` 写权限。

**2b · 扫出仓库里的备份与临时文件（只读，不删）**

```powershell
node -e "const fs=require('fs'),path=require('path');const root='D:/HHAiStudio';const skip=new Set(['node_modules','.git','.release','dist','out','.backups','library']);const out=[];function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(skip.has(e.name))continue;const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/(\.bak|\.bak-.*|\.orig)$/.test(e.name)||e.name==='.part-download'||e.name==='.part.json')out.push(p.replace(/\\/g,'/'));}}walk(root);console.log(out.length+' 个');console.log(out.slice(0,60).join('\n'));"
```

**期望结果**：列出 `.bak*` 与 `.part-*` 残片的数量与路径。
**失败怎么办**：命令本身不删任何东西，失败只影响「看清单」，不影响后续。

**2c · 确认 `.gitignore` 已覆盖这些规则**

```powershell
node -e "const t=require('fs').readFileSync('D:/HHAiStudio/.gitignore','utf8');const need=['*.bak-*','*.bak','.backups/','.doc-backup/','tmp/','asar-extract-tmp/','library/models/','projects/'];for(const r of need)console.log((t.includes(r)?'OK   ':'MISS ')+r);"
```

**期望结果**：八条全 `OK`。
**失败怎么办**：有 `MISS` → **先补 `.gitignore` 再往下走**（补完重新跑 2c）。
本轮实测这八条**已全部存在**，属回归确认。

**2d · git 基线快照（若尚未建立）**

```powershell
git -C D:\HHAiStudio status --short
```

```powershell
git -C D:\HHAiStudio log --oneline -1
```

**期望结果**：`log` 输出 `4d8ad9e`（本轮实测基线，3303 文件，`.git` 121 MB，**无远端、不推送**）。
**失败怎么办**：`status` 里有大量 `??` 未跟踪文件 → 先确认它们是不是该入库的；
`.bak*` / `tmp` / `node_modules` / `.release` **不应出现在未跟踪列表里**（说明 2c 的 `.gitignore` 没生效）。

---

## 3. Step 3 · 版本号 0.4.0（三包同批改 + whats-new 同批改；**不改 pnpm-lock.yaml**）

### 3.1 事实

**版本号要改的地方是三包 + 一个说明文件，共四处**：

| # | 位置 | 它决定什么 | 本轮实测状态 |
|---|---|---|---|
| 1 | `packages\openfilm\package.json:3` | **`/api/health` 返回的 `version`**；`whats-new.test.ts:32` 读的也是它 | ✅ **已是 0.4.0** |
| 2 | `packages\shared\package.json:3`（`@openfilm/shared`） | 共享包版本（changeset fixed 组，三包必须一致） | ✅ **已是 0.4.0** |
| 3 | `apps\desktop\package.json:3`（`@openfilm/desktop`） | **安装器与 exe 的版本**（`release.mjs` 写 `pkg.version`） | ✅ **已是 0.4.0** |
| 4 | `packages\openfilm\studio\ui\src\lib\whats-new.ts:23-24` | **`RELEASE.version` + `RELEASE.date` + 五语更新说明** | ✅ **已是 `0.4.0` / `2026-11-18`** |

> **⚠️ 三包版本必须一致**（`openfilm` / `@openfilm/shared` / `@openfilm/desktop` 同属 changeset fixed 组），
> 漏一个就会被 changeset 检查拦下。

**`pnpm-lock.yaml` 不用改**（本轮实测确认）：
- `release.mjs` 的 lockfile 断言比的是 **staged `node_modules` 的依赖包版本与 lockfile 的一致性**，**与应用版本无关**；
- `pnpm-lock.yaml` 的 `importers` 段（`apps/desktop:`）只记依赖的 specifier/version，**不记 workspace 包自身的版本**；
- 本轮实测 `pnpm-lock.yaml` 里有 **27 处 `0.3.2`**，那些**全是第三方依赖的版本**（如某个 `x@0.3.2`），**不是应用版本**。
- → **只改应用版本号，lockfile 一个字都不用动。**
  （**例外**：若本轮增删了任何依赖，才必须同步 lockfile。）

**`whats-new.ts` 的硬约束**（`whats-new.test.ts:22-34`，本轮实跑 **6/6 PASS**）：
- `RELEASE.version` 必须匹配 `/^\d+\.\d+\.\d+$/` → **`0.3.2-hhai.1` 这种预发布号会挂**；
- `RELEASE.date` 必须匹配 `/^\d{4}-\d{2}-\d{2}$/`；
- **五语（en / zh-CN / ja / ko / es）每种语言 1~24 条、每条 `text` 非空**；
- `releaseNotes(version)` 必须能找到 `packages\openfilm\package.json` 那个版本的说明。
- 本轮实测：五语**各 8 条**，全部合规。

### 3.2 命令

**3a · 备份这四个文件**

```powershell
Copy-Item -Force 'D:\HHAiStudio\apps\desktop\package.json' 'D:\HHAiStudio\.backups\20261118-x09\apps-desktop-package.json.bak'
Copy-Item -Force 'D:\HHAiStudio\packages\openfilm\package.json' 'D:\HHAiStudio\.backups\20261118-x09\openfilm-package.json.bak'
Copy-Item -Force 'D:\HHAiStudio\packages\shared\package.json' 'D:\HHAiStudio\.backups\20261118-x09\shared-package.json.bak'
Copy-Item -Force 'D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\whats-new.ts' 'D:\HHAiStudio\.backups\20261118-x09\whats-new.ts.bak'
```

**3b · 复核三包版本一致（已是 0.4.0 就只做核对）**

```powershell
node -e "const fs=require('fs');const ps=['packages/openfilm/package.json','packages/shared/package.json','apps/desktop/package.json'];const v=ps.map(p=>JSON.parse(fs.readFileSync('D:/HHAiStudio/'+p,'utf8')).version);console.log(v.join(' | '));console.log(v.every(x=>x==='0.4.0')?'三包一致 OK':'*** 不一致 ***');"
```

**期望结果**：`0.4.0 | 0.4.0 | 0.4.0` + `三包一致 OK`。
**失败怎么办**：有不一致 → 用脚本**三处一起**改（不要手点，漏一处就红）：

```powershell
node -e "const fs=require('fs');const V='0.4.0';for(const p of ['packages/openfilm/package.json','packages/shared/package.json','apps/desktop/package.json']){const t=fs.readFileSync('D:/HHAiStudio/'+p,'utf8');const n=t.replace(/(\"version\"\s*:\s*\")\d+\.\d+\.\d+(\")/,'$1'+V+'$2');if(n===t)throw new Error('no version in '+p);fs.writeFileSync(p,n);console.log('set '+V+'  '+p);}"
```

**3c · 核对 whats-new 的版本 / 日期 / 五语条目数**

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('D:/HHAiStudio/packages/openfilm/studio/ui/src/lib/whats-new.ts','utf8');console.log((t.match(/\"version\":\s*\"[^\"]+\"/)||['?'])[0],(t.match(/\"date\":\s*\"[^\"]+\"/)||['?'])[0]);const ls=['en','zh-CN','ja','ko','es'];const p=ls.map(l=>({l,i:Math.max(...[...t.matchAll(new RegExp('\"'+l.replace('-','\\-')+'\":','g'))].map(m=>m.index))})).sort((a,b)=>a.i-b.i);for(let k=0;k<p.length;k++){const seg=t.slice(p[k].i,k+1<p.length?p[k+1].i:t.length);const n=(seg.match(/\"kind\":/g)||[]).length;console.log(p[k].l,n,n>=1&&n<=24?'OK':'*** 必须 1..24 ***');}"
```

**期望结果**：`"version": "0.4.0" "date": "2026-11-18"` + 五行各 `8 OK`。
**失败怎么办**：
- 某语言 `0` 条 → **必须补**（该语言会红），或把 `LOCALE_ONLY ? [] : [...]` 改回真实数组。
- 某语言 `>24` → 删到 24 条以内。
- 版本号含 `-` 后缀 → **必挂**，改成纯 `0.4.0`。

**3d · 跑 whats-new 测试（必须绿）**

```powershell
cd D:\HHAiStudio\packages\openfilm
node --test studio/ui/src/lib/whats-new.test.ts
```

**期望结果**：`tests 6 / pass 6 / fail 0`。
**失败怎么办**：`fail` 的那条就是上面的判据（版本格式 / 日期格式 / 条数 / 找不到本版本说明），按 3c 修。

**3e · 确认没有别处漏了旧版本号**

```powershell
node -e "const fs=require('fs'),path=require('path');const root='D:/HHAiStudio';const skip=new Set(['node_modules','.git','.release','dist','out','.backups','tmp','qa','deliverables','docs']);const out=[];function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(skip.has(e.name))continue;const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/\.(ts|tsx|mjs|js|json)$/.test(e.name)){let t;try{t=fs.readFileSync(p,'utf8')}catch{continue}if(/0\.3\.2/.test(t))out.push(p.replace(/\\/g,'/'));}}}walk(root);console.log(out.join('\n')||'(clean)');"
```

**期望结果**：`(clean)`（或只剩**有意**的历史引用）。
**失败怎么办**：出现三包任一或 `whats-new.ts` → 回 3b/3c。

---

## 4. Step 4 · 品牌链接填自有域名 🔒

### 4.1 事实

- **配置层已经落地**（口径 v6 §2.8，2026-11-18）：`packages\openfilm\product.json` 的 `links` 段 →
  `packages\openfilm\studio\ui\vite.config.ts:37` 编译期注入 `__HHAI_BRAND_LINKS__` →
  `packages\openfilm\studio\ui\src\lib\brand-links.ts:111-121` 读出来。
- **默认全部为空**（实测 `product.json`）：
  `site` / `account` / `docs` / `changelog` / `contributing` 五个空串，
  `community` 三个空串，`creator` 六个空串。
- 口径：**默认无值 = 界面上不画**（不是空 href、不是点了没反应）。**不回退到上游地址。**
- `openfilng.dev` 残留（实测全仓扫描）：**只剩 2 个文件**，都在 `qa\` 下（`qa\stage1\.report-20261118-1.11.json`、`qa\stage1\probe-upstream-links.mjs`），**产品代码里已零残留**。

### 4.2 命令

**4a · 看当前 links 段**

```powershell
node -e "const j=require('D:/HHAiStudio/packages/openfilm/product.json');console.log(JSON.stringify(j.links,null,2));"
```

**4b · 填入自有域名（🔒 域名未给 → 本轮先按「无值」走，见 4.3）**

把 `site` / `docs` / `changelog` 等替换成业务方给的地址，**只填已经定下来的那几项**，其余保持 `""`。

**4c · 校验 JSON 没写坏 + 非法主机名被当没有**

```powershell
node -e "const fs=require('fs');const p='D:/HHAiStudio/packages/openfilm/product.json';const t=fs.readFileSync(p,'utf8');try{JSON.parse(t);console.log('JSON OK');}catch(e){console.log('JSON BROKEN: '+e.message);process.exit(1);}const j=JSON.parse(t);const bad=[];const chk=(k,v)=>{if(!v)return;if(!/^https?:\/\//.test(v))bad.push(k+' 非法协议');try{new URL(v)}catch{bad.push(k+' 非法主机名')}};const walk=(o,p)=>{for(const [k,v] of Object.entries(o||{})){if(typeof v==='string')chk(p?p+'.'+k:k,v);else if(v&&typeof v==='object')walk(v,p?p+'.'+k:k);}};walk(j.links,'links');console.log(bad.length?bad.join('\n'):'links 全部合法（或为空）');"
```

**期望结果**：`JSON OK` + `links 全部合法（或为空）`。
**失败怎么办**：`JSON BROKEN` → 立刻从 `.backups\20261118-x09\` 恢复，改用编辑器手改（**别用脚本拼字符串改 JSON**）。

**4d · 🔒 域名未给时的登记（本轮的实际做法）**

**期望结果**：在 `docs\RELEASE-CHECKLIST.md` 的「遗留项」里写一行：
> 官网/文档域名：未给 → `product.json` 的 `links` 全部保持空值 → 界面不画这些入口（口径 v6 §2.8）。发版可继续，**但不得对外宣称有官网**。

**失败怎么办**：**不要**为了「看起来完整」去填 `openfilm.dev` / `openfilng.dev` 之类的上游地址。
**填了就是 P0-2 回归**，且门禁 `qa\brand\verify-brand-links.ps1` 会判 FAIL。

---

## 5. Step 5 · 构建前置决策：本次**不配 feed、不签名**

> **本节取代原「填自有更新地址」与「签名」两步。**
> 业务方 2026-11-18 拍板：P1 取消（不建更新服务）、P2 不采购证书（包保持不签名）。
> 因此**本轮没有需要业务方填的构建参数**。

### 5.1 决策与代价

| 项 | 本轮决策 | 代码侧状态 | 代价 |
|---|---|---|---|
| **更新通道** | **不配 feed**，人工分发 | `--feed` 开关**已移除**（`release.mjs:74-77` 传入即报错）；`assertNoUpstreamFeed` **保留**（`:377`） | 用户**永不自动更新**；每次升级要自己下载 + 覆盖安装 |
| **代码签名** | **不签名** | `--sign` / `--sign-pass` / `--sign-tool` **保留在仓库里备用不动**（`release.mjs:100-114`）；无证书时打印 `code signing: none …`（`:288`） | 首次运行**必现 SmartScreen**「Windows 已保护你的电脑」→ 点「更多信息 → 仍要运行」 |

**这两条代价必须写进对外文案**（§0.2 的表格可直接抄）。

### 5.2 命令

**5a · 确认构建里**没有** feed 相关参数（只读，不改）**

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('D:/HHAiStudio/apps/desktop/scripts/release.mjs','utf8');console.log('含 --feed 硬拦:', /--feed 已移除/.test(t));console.log('保留 assertNoUpstreamFeed:', /assertNoUpstreamFeed\(stage, out\)/.test(t));console.log('保留 --sign 备用:', /--sign=/.test(t));"
```

**期望结果**：三行全 `true`。
**失败怎么办**：任何一行 `false` → 说明仓库状态与本 runbook 不一致 → **先与桌面端开发（X-10A′）对齐再构建**，不要自行改 `release.mjs`。

**5b · 确认产物里没有任何更新源（构建后验，Step 8 做）**

```powershell
node -e "const fs=require('fs'),path=require('path');const out='D:/HHAiStudio/apps/desktop/.release/win-x64-v040/out/win-unpacked';const hits=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/\.(yml|yaml)$/.test(e.name)||e.name==='product.json'){try{if(/openfilm\.dev/.test(fs.readFileSync(p,'utf8')))hits.push(p)}catch{}}}};if(fs.existsSync(out)){walk(out);console.log(hits.length?hits.join('\n'):'产物里没有上游更新源');}else{console.log('产物目录还不存在（构建后再跑）');}"
```

**期望结果**：`产物里没有上游更新源`。
**失败怎么办**：有命中 → **构建的 `assertNoUpstreamFeed` 应该已经拦住了**；若真进了产物，**停止发版**，回 Step 6a 重建。

---

## 6. Step 6 · 正式构建

### 6.1 事实

- 入口：`apps\desktop\package.json` 的 `scripts.release` = `node scripts/release.mjs`。
- **work 目录**（`release.mjs:60-66`）：默认 `apps\desktop\.release\win-x64`；`--work-dir=<path>` 可换。
  **构建开始时会清空自己的 work 目录** → **默认路径会连同 `out\HHAIStudio-Setup-x64.exe` 一起抹掉**。
  `.release\artifacts\` 是 work 的**兄弟目录**，不受清理影响（两份 0.3.2 副本就在那儿）。
- **中文-only 是默认**（`release.mjs:130-132`：`localeOnly` 由 `HHAI_LOCALE_ONLY` / `--all-languages` 决定，默认开），
  2026-11-18 08:1x 的构建日志首行就是 `Locale: zh-CN only (HHAI_LOCALE_ONLY=1)`。
  → **不要传 `--all-languages`**。
- **本轮可用的参数**：`--platform=win` `--arch=x64` `--work-dir=` `--preview` `--unsigned` `--all-languages`。
  **~~`--feed=`~~ 已移除**（传入即报错）；`--sign=` / `--sign-pass=` / `--sign-tool=` 保留备用但**本轮不传**。

### 6.2 命令

**6a · 先做一次「不碰正式包」的构建（用独立 work-dir）**

```powershell
node apps\desktop\scripts\release.mjs --platform=win --arch=x64 --work-dir=D:\HHAiStudio\apps\desktop\.release\win-x64-v040
```

**期望结果**（按 2026-11-18 08:1x 那次实测的日志顺序）：
1. `Locale: zh-CN only (HHAI_LOCALE_ONLY=1)`
2. `added N packages in Xm`
3. `headless browser: copied from C:\Users\USER\AppData\Local\ms-playwright`
4. pack audit 段：`结论: PASS —— 装机内容里没有 .bak-* 备份文件`
5. `pack audit: …\artifacts\<指纹>-pack-audit.txt`
6. `code signing: none (no certificate given: the build stays unsigned)` ← **本轮无证书，属预期**
7. `building target=nsis file=…\out\HHAIStudio-Setup-x64.exe`
8. `building block map …`
9. **末行**：`更新通道：无（本版不含自动更新）` ← **本轮无 feed，属预期**

**失败怎么办**（逐条）：

| 现象 | 原因 | 怎么办 |
|---|---|---|
| `--feed 已移除：本版不含自动更新，不接受 --feed 开关。` | 命令里带了 `--feed` | 去掉它（本轮**本来就不该有**） |
| `spawnSync npm ENOENT` | PATH 里没有 `npm.exe` | 回 Step 1b/1c |
| `The installer's packages are not the lockfile's` | 安装器里的依赖版本与 lockfile 不一致 | 跑 `npx --yes pnpm@9.15.9 install` 把 lockfile 与 `node_modules` 对齐，再构建；**不要**改 `locked-versions.mjs` |
| `This build carries the upstream's update channel` | 产物里混进上游更新源 | **停止发版**，查是哪个文件带进来的（`assertNoUpstreamFeed` 的报错会列文件） |
| electron 下载卡住 | `ELECTRON_MIRROR` 未生效 | 回 Step 1a 重设 `$env:ELECTRON_MIRROR` 与 `$env:ELECTRON_CUSTOM_DIR='v44.9.3'` |
| `npm install` 卡在 registry | 网络 | 加 `$env:NPM_CONFIG_REGISTRY='https://registry.npmmirror.com'` |
| playwright 下载浏览器 | 缓存路径未设 | `$env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"`（Step 1a） |
| `.bak-*` 命中 → pack audit FAIL | 备份文件进了暂存目录 | **不要**直接删，先看 Step 7 的落点清单，确认是哪个 `files` 字段漏了排除 |
| 磁盘空间不足 | 0.4.0 包比 0.3.2 大（2026-11-18 试验包 396 MB vs 正式 313 MB） | 清理 `.release\verify-signing\unpack\`、`.release\locale-verify\` 等中间产物 |

**6b · 确认正式包**没被动过**（本步的核心安全检查）**

```powershell
node -e "const fs=require('fs');const c=require('crypto');const p='D:/HHAiStudio/apps/desktop/.release/win-x64/out/HHAIStudio-Setup-x64.exe';if(!fs.existsSync(p)){console.log('正式包不存在（若本轮决定替换正式包，这一步可以跳）');process.exit(0);}const b=fs.readFileSync(p);console.log('bytes '+b.length);console.log('sha256 '+c.createHash('sha256').update(b).digest('hex').toUpperCase());"
```

**期望结果**：`bytes 313600554` + `sha256 EF99E4A348ED99C41EC6DA15751F7B8EFC6EDCA1F2CE4E597DD22CFB65EDC14D`。
**失败怎么办**：指纹变了 → **正式包被覆盖了**。
补救：`.release\artifacts\HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3.exe` 是同字节的副本（已实测 313,600,554 B / 05:06:00），**从它恢复**。

---

## 7. Step 7 · pack-audit（打包内容审计）

### 7.1 事实

- 用法（`pack-audit.mjs:21`）：
  `node apps/desktop/scripts/pack-audit.mjs --stage <folder> [--source <folder>] [--extra <folder>] [--out <file>]`
- 退出码（`:23-24`）：**0 = 没有东西能拦住构建；1 = 暂存目录里有备份文件（构建不得继续）；2 = 审计本身做不了**。
- `release.mjs` 已经 import 了 `assertPackClean` + `fingerprintOf` → **构建过程里已经自动跑过一次**（日志里的 `pack audit:` 段，`:275`/`:282`）。
- 2026-11-18 08:1x 实测结论：产物里 0 个 `.bak-*`；源码树里另有 116 个旧副本，靠 `package.json` 的 `files` 字段挡在包外。

### 7.2 命令

```powershell
node apps\desktop\scripts\pack-audit.mjs --stage D:\HHAiStudio\apps\desktop\.release\win-x64-v040\app --out D:\HHAiStudio\apps\desktop\.release\artifacts\0.4.0-pack-audit.txt
```

**期望结果**：**退出码 0**，报告里有文件数、总大小、Top10，且**没有任何 `.bak-` 命中**。

**失败怎么办**：
- **退出码 1**（有 `.bak-`）→ 看报告里的落点清单：
  - 落点在 `node_modules\openfilm\...` → `packages\openfilm\package.json` 的 `files` 字段漏了排除 → **补 `files`**，重建（Step 6a），**不要**改审计脚本让它放行。
  - 落点在别的目录 → 同样从 `files` / `.gitignore` 两头堵。
- **退出码 2**（审计做不了）→ `--stage` 路径不对，或目录不存在 → 确认 Step 6a 真的跑完了。

**7b · 再核一次「源码树的 116 个 .bak 没进包」**

```powershell
node -e "const fs=require('fs'),path=require('path');const stage='D:/HHAiStudio/apps/desktop/.release/win-x64-v040/app';let n=0;const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/\.bak-/.test(e.name)){n++;console.log(p);}}};walk(stage);console.log('暂存目录里的 .bak-* 计数 = '+n);"
```

**期望结果**：`暂存目录里的 .bak-* 计数 = 0`。
**失败怎么办**：非 0 → 回 7a。

---

## 8. Step 8 · 指纹与 SHA256 留档

### 8.1 命令

**8a · 算新包指纹**

```powershell
node -e "const fs=require('fs'),c=require('crypto');const p='D:/HHAiStudio/apps/desktop/.release/win-x64-v040/out/HHAIStudio-Setup-x64.exe';const b=fs.readFileSync(p);const h=c.createHash('sha256').update(b).digest('hex').toUpperCase();const st=fs.statSync(p);console.log('bytes  '+b.length);console.log('sha256 '+h);console.log('mtime  '+st.mtime.toISOString());console.log('prefix '+h.slice(0,8));"
```

**期望结果**：三行 + 一个 8 位前缀。
**失败怎么办**：文件不存在 → 回 Step 6a。

**8b · 写留档文件**

把上一步的输出抄进
`apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.4.0-<前缀>.sha256.txt`，
格式沿用现有的 `…-0.3.2-r1icon-g2.sha256.txt`。

**8c · 留构建环境快照**

```powershell
node apps\desktop\scripts\capture-build-env.mjs --artifact=HHAIStudio-Setup-x64-0.4.0-<前缀>
```

**期望结果**：生成 `…build-env-<yyyyMMdd-HHmmss>.md`。
**失败怎么办**：失败不阻塞（只读脚本），记一笔。

**8d · 记到文档**

在 `docs\RELEASE-CHECKLIST.md` §「当前正式包指纹」处更新：
- 新指纹（字节 + SHA256 + 时间戳）→ 标为**当前**
- `313,600,554 / EF99E4A3…EDC14D`（2026-11-17 05:06:00）→ **转历史留档，不要删**
  （口径：`docs\RELEASE-CHECKLIST.md:21` —— 作废原因统一写「包被重建覆盖，同路径被覆盖、磁盘不留旧包」；
  本次有 `.release\artifacts\` 的副本，所以作废原因应写「**已被 0.4.0 重建替换，副本留存在 artifacts 目录**」）。

**失败怎么办**：文档与实际指纹不一致 → 以 Step 8a 的实测值为准。

---

## 9. Step 9 · 人工分发操作序列

> **本版没有自动更新通道**：新包靠**人工分发**。
> 本节是「包做好了之后，怎么交到用户手上」的完整动作序列。

### 9.1 序列总览

```
构建产物 ──► ① 记指纹 ──► ② 归档副本 ──► ③ 写《安装与首次运行说明》──► ④ 人工投放 ──► ⑤ 登记
```

### 9.2 ① 记指纹（字节 + SHA256 + 时间戳）

**命令**（Step 8a 的同一条，也可单独重跑）：

```powershell
node -e "const fs=require('fs'),c=require('crypto');const p='D:/HHAiStudio/apps/desktop/.release/win-x64-v040/out/HHAIStudio-Setup-x64.exe';const b=fs.readFileSync(p);const h=c.createHash('sha256').update(b).digest('hex').toUpperCase();const st=fs.statSync(p);console.log('bytes  '+b.length);console.log('sha256 '+h);console.log('mtime  '+st.mtime.toISOString());"
```

**期望结果**：`bytes` / `sha256` / `mtime` 三行齐全。
**失败怎么办**：文件不存在 → 回 Step 6a；**没有指纹就不得进入分发**。

### 9.3 ② 归档副本到 `apps\desktop\.release\artifacts\`

**命令**

```powershell
$prefix = (node -e "const fs=require('fs'),c=require('crypto');const p='D:/HHAiStudio/apps/desktop/.release/win-x64-v040/out/HHAIStudio-Setup-x64.exe';console.log(c.createHash('sha256').update(fs.readFileSync(p)).digest('hex').toUpperCase().slice(0,8));").Trim()
Copy-Item -Force 'D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\HHAIStudio-Setup-x64.exe' "D:\HHAiStudio\apps\desktop\.release\artifacts\HHAIStudio-Setup-x64-0.4.0-$prefix.exe"
Get-ChildItem 'D:\HHAiStudio\apps\desktop\.release\artifacts' -Filter 'HHAIStudio-Setup-x64-0.4.0-*' | Select-Object Name,Length,LastWriteTime | Format-Table -AutoSize
```

**期望结果**：`artifacts\` 下多了一个 `HHAIStudio-Setup-x64-0.4.0-<前缀>.exe`，字节数与产物一致。
**失败怎么办**：
- `Copy-Item` 报磁盘满 → 先删 `.release\verify-signing\unpack\`、`.release\locale-verify\`（可再生）。
- 归档了但字节数对不上 → **复制被截断**，重删再拷。

### 9.4 ③ 附《安装与首次运行说明》

**新写一份** `docs\INSTALL-AND-FIRST-RUN-0.4.0.md`，**必须包含**下面五块内容。
（`部署说明.md` 的「安装方法论留档」是内部口径；**这份是给用户看的**。）

**块 1 · 下载与校验**

- 包名：`HHAIStudio-Setup-x64-0.4.0-<前缀>.exe`
- 大小（字节）与 SHA256（从 9.2 的实测值抄）
- **校验方法**：给出可直接粘贴的 PowerShell 一行：

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '<下载到的路径>\HHAIStudio-Setup-x64-0.4.0-<前缀>.exe' | Select-Object -ExpandProperty Hash
```

- 说明：SHA256 与上面的值**一致**才继续；不一致请重新下载。

**块 2 · 安装（含静默安装的正确写法）**

- 交互安装：双击即可。
- 静默安装（企业/批量场景）：**必须显式带 `/D=<目标路径>`**。

```powershell
Start-Process -FilePath '<下载到的路径>\HHAIStudio-Setup-x64-0.4.0-<前缀>.exe' -ArgumentList '/S','/D=C:\Path\To\HHAIStudio' -Wait
```

- ⚠️ **两个坑必须写清楚**（口径来源：`部署说明.md:227-230`）：
  1. NSIS 静默安装会**沿用注册表里记忆的旧安装目录**，不写 `/D=` 会**静默装错地方**，**退出码仍是 0、不报错**；
  2. **`/D=` 必须是最后一个参数、且不加引号**（NSIS 约定）。

**块 3 · 首次运行（SmartScreen 预期）**

- **未签名** → 首次运行必现 Windows SmartScreen：「Windows 已保护你的电脑」。
- 处理：**点「更多信息」→ 点「仍要运行」**。
- 说明这是**已知现象**（本版未做代码签名），不是病毒、不是安装失败。
- 若用户使用的是受管电脑，请联系 IT 加白名单。

**块 4 · 怎么确认装的是 HHAIStudio、不是上游 OpenFilm**

这一段是最容易被用户搞混的地方（两个应用名字接近、图标接近），必须给**可自检的判据**：

| 看哪里 | 应是 | 上游 OpenFilm 是 |
|---|---|---|
| **窗口标题** | `HHAIStudio` | `OpenFilm` |
| **监听端口** | **4748**（另有 4749） | 4747 |
| **数据目录** | `~\.hhai-studio`（项目在 `~\.hhai-studio\projects`） | `~\.openfilm` |
| **安装目录** | `%LOCALAPPDATA%\Programs\HHAIStudio` | `%LOCALAPPDATA%\Programs\OpenFilm` |
| **开始菜单 / 任务栏 / 托盘** | 显示 `HHAIStudio` | 显示 `OpenFilm` |
| **版本** | 0.4.0 | — |

自检命令（可粘贴）：

```powershell
Get-NetTCPConnection -State Listen -LocalPort 4748,4747 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
```

**期望结果**：只看到 **4748** 在监听，**4747 没有监听**。
**失败怎么办**（这段是给用户的，说明文案）：
- 两个端口都在听 → **装成了上游 OpenFilm**，请从「应用和功能」卸载 OpenFilm 后再装本包。
- 4748 没听 → 本包没起来，看 `~\.hhai-studio\logs\`。

**块 5 · 从旧版覆盖安装，不丢数据**

- 本版**不提供自动更新**，升级方式 = **下载新包 → 运行 → 覆盖安装**。
- **覆盖安装不丢用户数据**，理由（口径，均为已闭项）：
  - `release.mjs:341` `deleteAppDataOnUninstall: false` → 卸载/覆盖时**不删应用数据**；
  - `~\.hhai-studio`（项目 / 音色 / 生成物 / 库缓存）在 `OPENFILM_HOME` 下，**不在** electron-builder 的 appData 目录里 → **保留**；
  - 用户自带的权重**永远不被删**（`src\local-models.mjs` 对 `external: true` 只删标记、不删文件）；
  - 上游 `~\.openfilm` **逐字节不动**（D4 门禁每次都验）。
- 如果机器上还装着**上游 OpenFilm**：本包**不会**自动把它卸掉（`installer.nsh` 按设计只扫 HKCU；上游是 HKLM 全用户安装）。
  → **手动卸载上游 OpenFilm** 再装本包；两者的数据目录本来就分开，不冲突。
- **本包不会自动更新**：以后有新版本，我们人工发通知，用户自己下载覆盖安装。

### 9.5 ④ 人工投放

- 投放渠道由业务方定（本轮未定 → **只出包与说明，不投放**）。
- 投放时**必须随包给出**：文件名、字节数、SHA256、以及 §9.4 的《安装与首次运行说明》。
- **不要**在任何渠道写「点这里自动更新」——本版没有这个功能。

### 9.6 ⑤ 登记

- 在 `docs\RELEASE-CHECKLIST.md` 登记：本版指纹、投放范围、投放日期、投放负责人。
- 在回执单里把「更新通道」标为 **「无（人工分发）」**，**不是**「待办」。

---

## 10. Step 10 · D1~D8 实机复验

### 10.1 事实

- 编排入口：`qa\stage1\d-run-all.ps1`
  （`:7-15` 顺序：d-00 前置快照 → d-01 安装并启动（D1/D2/D3）→ d-02 上游零改动（D4）→ d-03 无更新源（D5）
  → d-04 退出后自清理（D6）→ d-05 安装目录与入口（D7）→ d-06 品牌图标取证（D8）→ d-99 后置快照）
- 参数（`:32-42`）：`-Record` `-SetupPath` `-InstallDir` `-SnapshotDir` `-UpstreamAppDir` `-StudioPort`（默认 4748）`-DevPort`（默认 4757）`-SkipInstall` `-SkipD7`
- 一键入口：`qa\run-all.ps1`（`:16-17`：**`-RealMachine` 才跑 D 系列，默认不跑**，因为它会真的装一次包、真的写注册表）
- **D8 的口径**（`qa\stage1\ACCEPTANCE.md:459`）：**图标六位** = 安装包 EXE 图标 / 桌面快捷方式 / 资源管理器列表 / 任务栏 / 窗口 / 应用内 15px 展示位，逐位核对均为 R1「黑底白波形」。
  `d-06` 脚本**只出证据，不判 PASS/FAIL** → **判定要人看**。

### 10.2 命令

**10a · 先把门禁+G2 跑一遍（不装包，快）**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\run-all.ps1 -GateOnly
```

**期望结果**：退出码 0；`qa\stage1\.last-run-<yyyyMMdd-HHmmss>.txt` 生成。
**失败怎么办**：见 Step 12。

**10b · 跑 D 系列（真装包）**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\d-run-all.ps1 -SetupPath D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\HHAIStudio-Setup-x64.exe -Record D:\HHAiStudio\qa\stage1\d-record-0.4.0.txt
```

**期望结果**：`d-record-0.4.0.txt` 里 D1~D8 每步都有结果，且收尾把机器恢复原状。
**失败怎么办**：
- `d-01` 装不上 → 看 `d-record` 里 d-01 的 Detail；常见是**旧版还装着**（注册表有旧卸载项）→ 先手动卸载旧版再跑。
- 端口 4748 被占 → 关掉已装的 HHAIStudio 与 dev 实例（dev 是 4757）。
- `d-05`（D7 迁移入口）不过 → 看安装目录里 `tools\migrate\` 是否齐全。

**10c · D8 图标六位人工核对（不可省）**

按 `qa\stage1\ACCEPTANCE.md:459` 的六个位逐一核对，并留图。
**期望结果**：六位全部是 R1「黑底白波形」。
**失败怎么办**：任一位不是 → **停止发版**，回 Step 6a 重建（图标是写进 exe 资源的）。
`qa\stage1\.d-06-brand-evidence.ps1` / `.capture-window.ps1` / `.capture-explorer.ps1` / `.crop-taskbar.ps1` 是取证脚本。

---

## 11. Step 11 · G-2 旧版清理

### 11.1 11a · 假旧态（本机可测）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\g2\verify-g2-legacy-cleanup.ps1 -SetupPath D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\HHAIStudio-Setup-x64.exe -EvidenceDir D:\HHAiStudio\apps\desktop\.release\g2
```

**期望结果**：**14/14 PASS**；`apps\desktop\.release\g2\g2-legacy-cleanup-<yyyyMMdd-HHmmss>.{txt,json}` 生成。
**失败怎么办**：
- 机器上**已经装着 HHAIStudio** → G-2 用的是同一个注册表卸载项，**会把用户自己的安装一起卸掉**。
  先卸载，或用 `qa\run-all.ps1` 的 `-ForceG2` 明确知情后再跑（`run-all.ps1:35-38` 有这条警告）。
- 某项 FAIL → 记进遗留项；**这是发版阻断**，不能标完成。

### 11.2 ⛔ 11b · W4 真实上游机器 —— **唯一发版硬阻断**

> **P1 取消、P2 不采购之后，发版只剩这一条硬阻断。**
> 它**不解决就不能发版**，也不能因为「假旧态 14/14 全过」就标完成。

**在一台真装过上游 OpenFilm 的机器上**执行 `docs\RELEASE-CHECKLIST.md:215` 的 **W4**。

| W4 判据（`docs\RELEASE-CHECKLIST.md:215`） | 期望 |
|---|---|
| 旧 OpenFilm 卸载项消失 | ✅ |
| 「应用和功能」只剩 HHAIStudio | ✅ |
| 开始菜单只剩一条 | ✅ |
| **4748 监听 / 4747 不监听** | ✅ |
| **旧用户数据仍在** | ✅ |
| **上游旧目录未被删** | ✅ |
| 新版可正常启动 | ✅ |

**失败怎么办**：
- 跑不了（没有这台机器）→ **发版停在这里**，向 @Chief 申请环境。
- 某项 FAIL → 回桌面端开发修 `installer.nsh`；**不得**放宽 G-2 的扫描范围去「凑过」。

---

## 12. Step 12 · 阶段1 门禁

### 12.1 事实

- `qa\stage1\verify-stage1.ps1`（2,491 行）
- 参数（`:115-124`）：`-Root` `-SourceRoot`（默认 `D:\HAIStudio\Openfilm1`）`-StudioPort` `-StudioHost`（默认 127.0.0.1）`-StudioKey` `-HttpTimeoutSec`（默认 5）`-SkipAdvisory` `-JsonReport`
- `-StudioKey` 不传时，`1.6.1 / 1.6.2 / 1.7.7` 这三项会退化成 **SKIP**（`:263` 注释：没传 key 时不再出现假 FAIL）。
- 上次实测计数：**核心 50 PASS / 0 FAIL / 2 WARN / 3 SKIP**；附加 12 行 = 7 PASS / 5 WARN。
- **3 项长期 SKIP 必须人工补测**（`docs\REVIEW-2026-11-18.md:197`）：`1.6.1` / `1.6.2` / `1.7.7`（需外部启动 Studio 的真实窗口/交互）。

### 12.2 命令

**12a · 带 key 跑（推荐）**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey '<key>'
```

`<key>` 从 `~\.hhai-studio-dev\run.json` 取（`qa\run-all.ps1:13` 的做法）。

**期望结果**：退出码 **0**；`qa\stage1\.last-run-<yyyyMMdd-HHmmss>.txt` 生成；**SKIP 项减少**。
**失败怎么办**：
- 退出码 1 → 看报告里的 FAIL 行；**逐条修，不要改脚本让它过**。
- 3 项仍 SKIP → 走 12b 人工补测。

**12b · 人工补测 3 项长期 SKIP**

按 `docs\RELEASE-CHECKLIST.md` §「真机补测清单」走一遍，每项回填「已验证 / 未验证 + 日期 + 验证人 + 证据路径」。
**未留证一律记未验证**。

**12c · 计数不手抄**

`docs\RELEASE-CHECKLIST.md:24` 的口径：**只引机器可读快照路径 + 时间戳，不在正文手抄 PASS/FAIL 计数**。
文档里写：
> 阶段1 门禁：快照 `qa\stage1\.last-run-20261118-XXXXXX.txt`，退出码 0。

---

## 13. Step 13 · 中文-only 门禁

### 13.1 事实

- `qa\locale\verify-locale-only.ps1`（328 行）
- 参数（`:42-46`）：`-Root`（默认 `D:\HHAiStudio`）`-Product` `-ProductDir`（兼容别名）`-SkipProduct`
- 参数归一（`:172-190`）：`-Product` 与 `-ProductDir` 冲突（指向不同目录）→ 报错；`-Product` 与 `-SkipProduct` 互斥。
- **默认扫的是工作区产物**（`:192-197`）：`packages\openfilm\studio\ui\dist` 与 `apps\desktop\shell\dist`，
  **不回落到正式包** → **要扫正式包必须显式 `-Product <目录>`**。
- **过期产物整组判 SKIP，不进退出码**（`:74` 排除 `dist/out/.release`；`:69-75` 的源码基线逻辑）。
- 报告落点（`:316`）：`qa\locale\.last-run-<yyyyMMdd-HHmmss>.txt`（UTF-8 无 BOM）。
- 退出码：**1 = 有 FAIL；0 = 全过或只有 SKIP**。

### 13.2 命令

**13a · 扫工作区产物（默认）**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Root D:\HHAiStudio
```

**期望结果**：退出码 0；报告里没有 FAIL。
**失败怎么办**：
- 报「产物过期」整组 SKIP → 说明源码比产物新 → **重建 dist**（Step 6a 会做），再跑。
- 报「英文/西文/日文/韩文词包应当 absent 却命中」 → 命中落点看报告里的**文件位置**（脚本会按键名回查落点，`:111-137`）。
  若是 `shell\dist\assets\index-*.js` 或 `ui\dist\assets\index-*.js` → **产物没重建**，重建即可。

**13b · 扫新包（必须显式给目录）**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Root D:\HHAiStudio -Product D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\win-unpacked
```

**期望结果**：退出码 0（`docs\RELEASE-CHECKLIST.md:57` 写的是「新包下 8 项冻结产物提示应归零」）。
**失败怎么办**：有 FAIL → 命中的是**包内旧资源** → 产物没更新 → 回 Step 6a 重建。

**13c · 注意 `-Product` 与 `-SkipProduct` 不能同时给**（`:179` 会直接 throw）。

---

## 14. Step 14 · 语义 / 抠图自检

### 14.1 命令

**14a · 抠图（模型随包，断网可用）**

在装好的正式包里：拖入图片 → 画布选中 → 点「抠图」 → 应产出透明背景 PNG。

**期望结果**：透明背景 PNG，边缘干净（`qa\真机验收单-2026-11-17.md` G1/G2）。
**失败怎么办**：报「模型未找到」→ 包内缺 `models\birefnet-lite\model.onnx` → 查 `package.json` 的 `files` 是否把它排除了。

**14b · 语义检索（e5，139 MB，按需下载）**

```powershell
node -e "const u='http://127.0.0.1:4748/api/sfx-library/semantic';fetch(u).then(r=>r.json()).then(j=>console.log(JSON.stringify({state:j.state,model:j.model,bytes:j.bytes,total:j.total,error:j.error},null,2))).catch(e=>console.log('ERR '+e.message));"
```

**期望结果**：`state` 为 `absent`（未下载）或 `ready`（已下载）。
**失败怎么办**：
- `state: 'failed'` → 看 `error` 字段（有具体错误）；再跑一次触发重试。
- `state: 'downloading'` → 等它下完；`.part` 残片会续传。
- 连不上 → 正式包没起，或端口不是 4748。

**14c · 语义模型四态确认**

`GET /api/sfx-library/semantic` 的四态是 `absent` / `downloading` / `failed` / `ready`
（`studio\server\sfx-semantic.mjs:73` `semanticState()`）。
**期望结果**：四种都能正确出现，且 `failed` 带 `error`。
**失败怎么办**：状态不对 → 记遗留项（属 O3 的统一状态机范围，见 `docs\PLAN-model-source-abstraction-2026-11-18.md`）。

---

## 15. Step 15 · 文档回填

### 15.1 要回填的地方

| 文档 | 回填什么 |
|---|---|
| `docs\RELEASE-CHECKLIST.md` | 新指纹（字节/SHA256/时间戳）+ 各门禁的**快照路径与时间戳**（不手抄计数）+ 遗留项 + 「更新通道 = 无（人工分发）」 |
| `docs\INSTALL-AND-FIRST-RUN-0.4.0.md`（新建） | §9.4 的五块内容（下载与校验 / 安装 / 首次运行 / 自检判据 / 覆盖安装） |
| `docs\RELEASE-NOTES-0.4.0.md`（新建） | 0.4.0 的对外更新说明（**必须含「无自动更新、需人工下载覆盖安装」这一条**） |
| `qa\stage1\ACCEPTANCE.md` | 本轮实机结论（**取代**旧结论，旧结论**不删**、标作废） |

### 15.2 命令

```powershell
node -e "const fs=require('fs');const p='D:/HHAiStudio/docs/RELEASE-CHECKLIST.md';const b=fs.readFileSync(p);console.log('bytes '+b.length);console.log('bom '+(b[0]===0xEF&&b[1]===0xBB&&b[2]===0xBF));const s=b.toString('utf8');console.log('crlf '+(s.match(/\r\n/g)||[]).length);console.log('roundtrip '+Buffer.from(s,'utf8').equals(b));"
```

**期望结果**：`bom False`、`crlf 0`、`roundtrip True`（`.md` 必须是 **UTF-8 无 BOM + 纯 LF**）。
**失败怎么办**：`bom True` 或 `crlf > 0` → 用 Node 脚本重写为无 BOM + LF（**不要**用 PowerShell 的 `Set-Content -Encoding UTF8`，它会写 BOM）。

**15b · 验证本轮所有 `.md`**

对 `docs\PLAN-model-source-abstraction-2026-11-18.md`、`docs\PLAN-local-capability-selfcheck-2026-11-18.md`、
`docs\RUNBOOK-rebuild-0.4.0-2026-11-18.md`、`docs\INSTALL-AND-FIRST-RUN-0.4.0.md`、`docs\RELEASE-NOTES-0.4.0.md`，
以及本轮改的既有文档，重复 15.2 的检查。

---

## 16. 被业务方未定项卡住的步骤（汇总）

> **P1（更新地址）与 P2（签名）已按业务方 2026-11-18 拍板取消，不再是「卡住的步骤」。**

| 步骤 | 卡在哪 | 本轮怎么办 | 解除条件 |
|---|---|---|---|
| **S11b** G-2 W4 | **需要一台真装过上游 OpenFilm 的机器** | 本机测不了（HKLM vs HKCU） | @Chief 提供机器 → 跑 W4（**唯一硬阻断**） |
| **S4** 品牌链接 | **官网/文档域名未给** | `product.json` 的 `links` 全部保持空值 → 界面不画这些入口 | 业务方给域名 → 填 → 重建 |
| **S9.5** 人工投放 | **投放渠道未给** | 只出包与《安装与首次运行说明》，**不投放** | 业务方定渠道 |
| **S14** 音频域 | **TTS/克隆权重未就位**（约 2.75 GiB 待分发） | 只验「未装时的引导可读」 | 权重到位 → 实机生成 |
| — | **小尺寸图标** | 不阻塞（业务方出图，团队不得重绘） | 业务方出图 |
| — | **macOS 侧** | 未在 macOS 验证，发版说明按「先卸载旧版再装」写 | 另开一轮 |

**这几条在回执单里一律标「未闭」，不许标完成。**
（~~P1 自有更新地址~~、~~P2 签名证书~~ 已按决策**关闭**，不是「未闭」。）

---

## 17. 失败处置总表

| 现象 | 最可能的原因 | 立刻做什么 |
|---|---|---|
| `--feed 已移除：本版不含自动更新` | 命令里带了 `--feed` | 去掉（本轮**本就不该有**） |
| `This build carries the upstream's update channel` | 产物里混进上游更新源 | **停止发版**，查报错列出的文件 |
| `spawnSync npm ENOENT` | PATH 里没有 `npm.exe` | Step 1b + 1c |
| `spawnSync pnpm ENOENT` | PATH 里没有 `pnpm.exe` | Step 1b + 1c（用真实子命令验，别用 `--version`） |
| `The installer's packages are not the lockfile's` | 依赖版本与 lockfile 不一致 | `npx --yes pnpm@9.15.9 install` 对齐，**不改** `locked-versions.mjs` |
| electron 下载卡住 | 镜像未生效 | `$env:ELECTRON_MIRROR` + `$env:ELECTRON_CUSTOM_DIR='v44.9.3'` |
| pack audit exit 1 | `.bak-*` 进了暂存目录 | 查落点 → 补 `files` → 重建；**不改审计脚本** |
| 正式包指纹变了 | 用了默认 work-dir | 从 `.release\artifacts\` 的副本恢复；下次一律 `--work-dir=` |
| 门禁 FAIL | 真问题 | 修代码，**不改门禁脚本** |
| 门禁 SKIP 变多 | 没传 `-StudioKey` | 传 key 重跑 |
| 中文-only 报「过期产物」 | 源码比产物新 | 重建 dist / 重建包 |
| 中文-only 报词包命中 | 产物没重建 | 重建 |
| `whats-new.test.ts` 红 | 五语条数不在 1..24 / 版本号带后缀 / 找不到本版本说明 | Step 3c / 3d |
| 磁盘满 | 0.4.0 包更大 | 清 `.release\verify-signing\unpack\`、`.release\locale-verify\` |
| G-2 把已装版本卸了 | 机器上本来就装着 | 先卸载；或知情后用 `-ForceG2` |

---

## 18. 命令速查（按顺序复制）

```powershell
# ── 1 环境 ────────────────────────────────────────────────────────────
$env:OPENFILM_DOWNLOAD_MIRROR='https://ghfast.top'
$env:ELECTRON_MIRROR='https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_CUSTOM_DIR='v44.9.3'
$env:OPENFILM_PLAYWRIGHT_CACHE="$env:LOCALAPPDATA\ms-playwright"
$env:PATH="D:\HHAiStudio\apps\desktop\.release\shim;$env:PATH"
$env:NODE_OPTIONS="--require D:\HHAiStudio\apps\desktop\.release\shim\shim.cjs"

# ── 2 清工作区 ────────────────────────────────────────────────────────
New-Item -ItemType Directory -Force -Path 'D:\HHAiStudio\.backups\20261118-x09' | Out-Null
git -C D:\HHAiStudio log --oneline -1

# ── 3 版本号 0.4.0（三包 + whats-new；不动 pnpm-lock.yaml）────────────
# 见 §3.2 的 3b / 3c / 3d / 3e

# ── 4 品牌链接（🔒 域名未给 → 保持空值）────────────────────────────────
node -e "const j=require('D:/HHAiStudio/packages/openfilm/product.json');console.log(JSON.stringify(j.links,null,2));"

# ── 5 构建前置（本次不配 feed、不签名）─────────────────────────────────
# 见 §5.2 的 5a / 5b（只读核对）

# ── 6 构建（不碰正式包；不带 --feed、不带 --sign）─────────────────────
node apps\desktop\scripts\release.mjs --platform=win --arch=x64 --work-dir=D:\HHAiStudio\apps\desktop\.release\win-x64-v040

# ── 7 pack-audit ──────────────────────────────────────────────────────
node apps\desktop\scripts\pack-audit.mjs --stage D:\HHAiStudio\apps\desktop\.release\win-x64-v040\app --out D:\HHAiStudio\apps\desktop\.release\artifacts\0.4.0-pack-audit.txt

# ── 8 指纹 ────────────────────────────────────────────────────────────
node -e "const fs=require('fs'),c=require('crypto');const p='D:/HHAiStudio/apps/desktop/.release/win-x64-v040/out/HHAIStudio-Setup-x64.exe';const b=fs.readFileSync(p);const h=c.createHash('sha256').update(b).digest('hex').toUpperCase();console.log('bytes  '+b.length);console.log('sha256 '+h);console.log('mtime  '+fs.statSync(p).mtime.toISOString());console.log('prefix '+h.slice(0,8));"

# ── 9 人工分发：归档副本 ───────────────────────────────────────────────
# 见 §9.3（Copy-Item 到 .release\artifacts\）+ §9.4（写《安装与首次运行说明》）

# ── 10 D 系列 ─────────────────────────────────────────────────────────
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\d-run-all.ps1 -SetupPath D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\HHAIStudio-Setup-x64.exe -Record D:\HHAiStudio\qa\stage1\d-record-0.4.0.txt

# ── 11 G-2 假旧态（W4 另机，本机测不了）───────────────────────────────
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\g2\verify-g2-legacy-cleanup.ps1 -SetupPath D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\HHAIStudio-Setup-x64.exe -EvidenceDir D:\HHAiStudio\apps\desktop\.release\g2

# ── 12 阶段1 门禁 ─────────────────────────────────────────────────────
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\stage1\verify-stage1.ps1 -StudioPort 4757 -StudioKey '<key>'

# ── 13 中文-only 门禁 ─────────────────────────────────────────────────
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Root D:\HHAiStudio
powershell -NoProfile -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Root D:\HHAiStudio -Product D:\HHAiStudio\apps\desktop\.release\win-x64-v040\out\win-unpacked

# ── 14 语义自检 ───────────────────────────────────────────────────────
node -e "fetch('http://127.0.0.1:4748/api/sfx-library/semantic').then(r=>r.json()).then(j=>console.log(JSON.stringify({state:j.state,model:j.model,bytes:j.bytes,total:j.total,error:j.error},null,2))).catch(e=>console.log('ERR '+e.message));"
```

---

## 19. 附：本次 runbook 的事实来源（全部本轮实读核对）

| 事实 | 位置 |
|---|---|
| `--feed` 已移除，传入即报错 | `apps\desktop\scripts\release.mjs:6`、`:74-77` |
| `assertNoUpstreamFeed` 保留 | `release.mjs:377`、`:571-585` |
| 构建末行「更新通道：无」 | `release.mjs:424` |
| 无证书时「code signing: none」 | `release.mjs:287-288` |
| `--sign` / `--sign-pass` / `--sign-tool` 保留备用 | `release.mjs:100-114`、`:446-466`、`:473-496` |
| `deleteAppDataOnUninstall: false` | `release.mjs:341` |
| 中文-only 默认开 | `release.mjs:130-132` |
| lockfile 断言（比**依赖**版本） | `release.mjs` 的 `versionsOffLock` 调用处；`locked-versions.mjs:71-100` 是比对实现 |
| `--work-dir` / work 清理 | `release.mjs:60-66` |
| pack-audit 用法与退出码 | `apps\desktop\scripts\pack-audit.mjs:21-24`、`:205-230` |
| 三包版本 0.4.0 | `packages\openfilm\package.json:3`、`packages\shared\package.json:3`、`apps\desktop\package.json:3`（**本轮实测已是 0.4.0**） |
| whats-new 版本/日期/五语 | `packages\openfilm\studio\ui\src\lib\whats-new.ts:23-24`；测试 `whats-new.test.ts:22-34`（**本轮实跑 6/6 PASS，五语各 8 条**） |
| `pnpm-lock.yaml` 不含应用版本 | `pnpm-lock.yaml` 的 `importers` 段；本轮实测 27 处 `0.3.2` **全是第三方依赖版本** |
| 品牌链接配置与注入 | `packages\openfilm\product.json`（`links`/`desktop`）、`studio\ui\vite.config.ts:37`、`studio\ui\src\lib\brand-links.ts:111-121` |
| 阶段1 门禁参数 | `qa\stage1\verify-stage1.ps1:115-124` |
| G-2 参数 | `qa\g2\verify-g2-legacy-cleanup.ps1:27-33` |
| 中文-only 门禁参数与范围 | `qa\locale\verify-locale-only.ps1:42-46`、`:172-197`、`:316` |
| D 系列编排 | `qa\stage1\d-run-all.ps1:7-15`、`:32-42` |
| 一键复验 | `qa\run-all.ps1:11-21`、`:50-62` |
| D8 六位口径 | `qa\stage1\ACCEPTANCE.md:459` |
| W4 判据（唯一硬阻断） | `docs\RELEASE-CHECKLIST.md:215`、`:250` |
| 静默安装 `/D=` 方法论 | `部署说明.md:227-230` |
| 卸载保留用户数据 | `release.mjs:341`；`docs\AI-AUDIO-DISTRIBUTION-PLAN.md:478-480` |
| shim 机制 | `apps\desktop\.release\shim\shim.cjs:1-30` |
