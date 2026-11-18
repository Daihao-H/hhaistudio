# Windows 代码签名：开关、覆盖范围与依据

> **状态：机制已实现、已用自签测试证书验证通路；真证书未验（证书还没买）。**
> 没有证书时，产物与今天**逐文件同结构**（见第 5 节），SmartScreen 依然问一次。
> 等证书到位后，重建正式包只需要在原来的命令后面加两个参数。

---

## 1. 怎么用（一条命令）

```bat
node scripts\release.mjs --platform=win --arch=x64 ^
  --sign=D:\secrets\hhai-code-signing.pfx --sign-pass=<证书密码>
```

也可以走环境变量（CI 更常用，密码不进命令行历史）：

```bat
set WIN_CSC_LINK=D:\secrets\hhai-code-signing.pfx
set WIN_CSC_KEY_PASSWORD=<证书密码>
node scripts\release.mjs --platform=win --arch=x64
```

`WIN_CSC_LINK` / `CSC_LINK` 支持三种写法：`.pfx` 的路径、`file://<路径>`、base64 里的证书内容
（base64 会被解到构建目录下的 `sign\code-signing.pfx`）。

| 参数 | 含义 |
| --- | --- |
| `--sign=<file.pfx>` | 证书文件（`.pfx` / `.p12`） |
| `--sign-pass=<password>` | 证书密码（也可用 `WIN_CSC_KEY_PASSWORD` / `CSC_KEY_PASSWORD`） |
| `--sign-tool=<path>` | 指定 `signtool.exe`（不指定就在 electron-builder 的 winCodeSign 缓存和 Windows SDK 里找） |
| `--work-dir=<path>` | 把这次构建放到别的目录（**正式包不要动**；见第 6 节） |
| `HHAI_PUBLISHER_NAME` | 证书主体名（静默更新要比对 publisherName 时用） |
| `HHAI_TIMESTAMP_SERVER` | 时间戳服务器（默认 `http://timestamp.digicert.com`） |

## 2. 覆盖范围：谁签什么

| 文件 | 谁签 | 说明 |
| --- | --- | --- |
| `HHAIStudio.exe`（应用本体） | **本构建自己签** | electron-builder 在 `signAndEditExecutable: false` 时不签它（那个开关连 resedit 一起关掉，而本项目的图标与版本资源是本构建自己写的，见 `release.mjs` 的 `windowsResources()`）。签名发生在 `artifactBuildStarted` 钩子里——**不能放在 `afterPack`**：electron-builder 在 `afterPack` 之后还会往 exe 里写 Electron fuses 与 asar 完整性，那会把先前的签名作废（`HashMismatch`）。签名命令：`signtool sign /fd sha256 /tr <时间戳> /f <pfx> /p <密码>` |
| `HHAIStudio-Setup-x64.exe`（NSIS 安装器） | **electron-builder 签** | NSIS target 在打包后调用 `packager.signIf(installerPath)`，走 `win.signtoolOptions` |
| `Uninstall HHAIStudio.exe`（包内卸载器） | **electron-builder 签** | NSIS target 对卸载器也调 `packager.signIf(uninstallerPath)` |

**为什么不能只靠 electron-builder 一个开关**：`win.signAndEditExecutable` 默认 `true`，此时 electron-builder
自己用 resedit 写图标与版本资源、再签名。本项目把它设成 `false`（resedit 的图标/版本由 `windowsResources()`
自己写，写得更准：CompanyName/InternalName/LegalCopyright 都是品牌自己的值）。而
`signAndEditExecutable: false` 会**连带关掉应用 exe 的签名**（`winPackager.js` 的 `signApp()` 直接
`return false`）。所以「应用 exe 自己签、安装器交给 electron-builder」是这套组合下唯一不牺牲品牌资源的做法。

**签名的时间点很要紧**：`afterPack` 太早——electron-builder 之后还要往 exe 里写 Electron fuses 与 asar
完整性（`doAddElectronFuses`），那会把签名作废。所以应用 exe 的签名放在 `artifactBuildStarted` 钩子里：
它在 fuses 之后、安装器把应用文件打进去之前。

## 3. electron-builder 26.15.3 的实际行为依据（代码位置）

`node_modules\app-builder-lib\out\` 下：

| 事实 | 出处 |
| --- | --- |
| `signAndEditExecutable: false` → 应用 exe 既不写资源也不签名 | `winPackager.js` `signApp()`：该开关为 false 时直接 `return false` 并打日志 |
| 只跳签名、保留资源编辑另有开关 `signExecutable: false` | `scheme.json` 里 `signAndEditExecutable` 的说明 |
| NSIS 安装器由 `packager.signIf(installerPath)` 签 | `targets\nsis\NsisTarget.js`（打包完调用） |
| 包内卸载器由 `packager.signIf(uninstallerPath)` 签 | 同上（`computeScriptAndSignUninstaller`） |
| `signIf` 只看 `signExecutable`，**不看** `signAndEditExecutable` | `winPackager.js` `signIf()` |
| 签名的失败**不会**让构建失败（队列只 `log.warn`） | `winPackager.js` `signIf()` 的 `signingQueue` |
| 证书只从 `win.signtoolOptions` 读；`nsis.signtoolOptions` 在 schema 里但**没有代码读它** | `windowsSignToolManager.js` 读 `platformSpecificBuildOptions.signtoolOptions`（= `config.win`） |
| 默认双签名 sha1 + sha256 | `windowsSignToolManager.js` `signFile()`：`hashes ?? ['sha1','sha256']` |
| Windows 上用的是 `signtool.exe`（不是 osslsigncode；后者只用于非 Windows 主机） | `codeSign\windowsCodeSign.js` + `windowsSignToolManager.js` `computeWindowsSignArgs()` |
| `forceCodeSigning` 与 `signAndEditExecutable: false` 互斥（会直接抛错） | `winPackager.js` `signApp()` 开头 |

因为 electron-builder 自己签安装器时**失败只警告**，本构建在打包结束后自己做一道门禁：
`Get-AuthenticodeSignature` 检查安装器与应用 exe，两个都必须是 `Valid`，否则构建失败
（`release.mjs` 的 `verifyWindowsSignatures()`）。另外每次构建都会在构建目录里写一份
`signing-plan.json`（签了什么、证书来自哪、时间戳服务器、electron-builder 版本），便于追溯。

## 4. 没有证书时

- `--sign` / `WIN_CSC_LINK` 都不给 → `certificate` 为 `null`，`win` 配置里**不加任何签名字段**，
  产物结构与今天一致（`signing-plan.json` 里 `signed: false`）；
- 现在的正式包就是未签名的（`Get-AuthenticodeSignature` → `NotSigned`），SmartScreen 会问一次
  「更多信息 → 仍要运行」。

## 5. 无证书路径不回归（已验证）

在**临时目录**（`--work-dir`）里跑了一次无证书构建，与正式包逐项比对：

- 比对脚本：`scripts\compare-build-output.ps1`（可重复跑）
- 报告：`.release\verify-signing\compare-report.txt`
- 结果：
  - 两个 `win-unpacked` 目录树**各 2750 个文件，文件名、大小、SHA256 全部一致**（0 个大小不同、0 个哈希不同）；
  - 两个安装器的 7-Zip 条目清单**各 3563 条，一致**；
  - 唯一的差异是 Playwright 的 `.links\<哈希>` 标记：它的文件名是浏览器绝对路径的哈希，构建目录不同所以名字不同，与产品无关；
  - 安装器本身哈希必然不同（NSIS 把构建时间写进去了）：正式 313,600,554 字节 / `EF99E4A3…D14D`，临时 313,600,564 字节；
  - 无证书时产物**仍然是未签名的**（`Get-AuthenticodeSignature` → `NotSigned`），与今天一致；
  - **正式包全程未被触碰**（构建前后哈希都是 `EF99E4A3…D14D`）。

## 6. 签名通路已用自签测试证书验证（真证书未验）

用一张本机自签的代码签名证书（`CN=HHAIStudio Test Signing`，只用于验证通路，**不得**用于分发）
跑了一次完整的签名构建，结果：

| 文件 | 谁签 | 结果 |
| --- | --- | --- |
| `HHAIStudio.exe`（应用本体） | 本构建（`artifactBuildStarted` 钩子） | 带签名，指纹 = 测试证书 |
| `HHAIStudio-Setup-x64.exe`（安装器） | electron-builder（`win.signtoolOptions`） | 带签名，指纹 = 测试证书 |
| 包内 `Uninstall HHAIStudio.exe` | electron-builder（同一个 `signIf`） | 带签名（构建日志可见） |
| **把安装包解开后里面的应用 exe** | — | 带签名，且与 `win-unpacked` 那份逐字节一致（端到端） |

- R1 图标在签名后仍然字节级一致（对签名构建重跑图标核验：「✓ 图标核验全部通过」）。
- 自签证书的链不可信，所以状态是 `UnknownError` 而不是 `Valid`；**真证书会是 `Valid`**。
  构建的门禁按「指纹一致 + 不是 `NotSigned` / `HashMismatch`」判定，两种证书都能用。
- 记录：`.release\verify-signing\signing-verification-20261117.txt`

### 过程中修掉的两个真问题

1. **签名放在 `afterPack` 里会被 electron-builder 作废**：它在 `afterPack` 之后还要往 exe 里写
   Electron fuses 与 asar 完整性，应用 exe 的签名状态会变成 `HashMismatch`。
   修法：签名移到 `artifactBuildStarted` 钩子（fuses 之后、打包之前）。
2. **门禁读证书指纹**：`Get-PfxCertificate -Password` 在 Windows PowerShell 5.1 上没有这个参数，
   改用 .NET 的 `X509Certificate2`（密码走环境变量，不进命令行）。

## 7. 注意事项

- **别把正式包构建在默认目录**：构建会**先清空自己的目录**（`.release\win-x64`），`out\` 里的包会一起没。
  要做试验性重建就用 `--work-dir=<别的目录>`；正式重建前先确认 `artifacts\` 里的不可变副本还在。
- **密码在命令行里**：`signtool /p <密码>` 会短暂出现在进程列表里（electron-builder 自己也是这么做的，
  `addCommonSigningArgs()`）。更保险的是用受控的构建机 + 环境变量，并在构建后轮换密码。
- **`publisherName`**：静默更新要核对签名主体。electron-builder 默认从证书里读；读不到就用
  `HHAI_PUBLISHER_NAME` 指定。
- **证书类型**：代码签名证书（OV/EV 均可）。EV 证书带时间戳，能绕过证书过期后的签名失效问题。
- **签名不改变包的体积逻辑**（Authenticode 会给 exe 加签名块），所以签完的包大小与哈希都会变，
  指纹要重新采集。

## 8. 待业务方输入

1. **证书**：`.pfx` + 密码（或 CI 里的 `WIN_CSC_LINK` + `WIN_CSC_KEY_PASSWORD`）；
2. **证书主体名**（`HHAI_PUBLISHER_NAME`），静默更新要用；
3. 拿到证书后跑一次签名构建，再按 `.release\verify-r1-icons-report.txt` 那套流程复核一遍指纹与图标。
