# macOS 侧旧版清理（G-2）：脚本、接线与口径

> **状态：实现完成、未在 macOS 验证。**
> 本机（Windows 构建机）没有 macOS，所以这套东西**没有在 macOS 上跑过**。能证明的只有脚本逻辑本身
> （在 Git for Windows 的 bash 下用假的 `.app` 跑通 14/14），不能证明 macOS 上的 PlistBuddy、废纸篓、
> 权限与 TCC 行为。**不得按已闭处理。**

---

## 1. 为什么 macOS 要单独做

Windows 有安装期钩子（NSIS `customInit`），装新版前可以把旧版卸掉（`scripts\installer.nsh`）。
macOS 的 `.dmg` 是**拖拽安装**，没有安装期钩子；而且上游 OpenFilm 的 macOS 应用有自己的 bundle id
（`dev.openfilm.desktop`），和我们的 `dev.hhai.studio` 不同，**无法原地更新**——装完 HHAIStudio，
`/Applications/OpenFilm.app` 还在原地。两版并存时：两边 Studio 都要占端口（上游 4747 / 我们 4748），
数据目录各是一份（上游 `~/.openfilm` / 我们 `~/.hhai-studio`），很容易被误解成「项目丢了」。

## 2. 脚本

`apps\desktop\scripts\remove-old-openfilm-app.sh`（POSIX sh，macOS 自带的 `/bin/sh` 就能跑）

| | |
| --- | --- |
| 找什么 | bundle id 是 `dev.openfilm.*` 的 `.app`：在 `/Applications`、`/Applications/Utilities`、`~/Applications`（外加 `--from=` 指定的目录） |
| 怎么做 | **移到废纸篓**（`~/.Trash`），可恢复；**从不 `rm -rf`** |
| 绝不碰 | `~/.openfilm`、`~/Library/Application Support/OpenFilm`、旧项目库、`dev.hhai.*`（我们自己的）、别人的 app |
| 参数 | `--dry-run`（只说不做）、`--quiet`、`--from=<目录>`、`--only`（只看 `--from` 给的目录，不看默认位置）、`--help` |
| 退出码 | 0 = 没找到或已进废纸篓；1 = 出错 |

用法：

```sh
sh remove-old-openfilm-app.sh --dry-run      # 先看会动什么
sh remove-old-openfilm-app.sh                # 真移到废纸篓
```

判定 bundle id 用 `PlistBuddy` → `defaults read` → 读 `Info.plist` 文本（三级兜底，Windows 上的 Git Bash
走的就是第三级）。

## 3. 随包分发

`scripts\release.mjs` 的 `extraResources` 在 **mac 分支**多带一个文件（Windows 不带，Windows 有自己的
`installer.nsh`）：

```
HHAIStudio.app/Contents/Resources/scripts/remove-old-openfilm-app.sh
```

打包后记得 `chmod +x`（mac 上从仓库带过去的文件位可能没带上；首启接线里用 `sh <脚本>` 调用就不需要可执行位）。

## 4. 首启接线（**还没接**，代码片段在下面）

要在 macOS 上「装完第一次启动就提示并清理」，接线点在 `apps\desktop\src\main.mjs` 的 `start()`
（`main.mjs:527`）最前面：

```js
/* G-2 (macOS): an old upstream OpenFilm app must not stay next to ours (it cannot be updated in place:
   a different bundle id). Only the app itself is moved to the Trash; the person's data (~/.openfilm) is left alone. */
if (process.platform === 'darwin' && app.isPackaged) {
  const script = join(process.resourcesPath, 'scripts', 'remove-old-openfilm-app.sh');
  const done = join(DATA, 'macos-legacy-cleanup.done');           // once per install
  if (existsSync(script) && !existsSync(done)) {
    const probe = execFileSync('sh', [script, '--dry-run'], { encoding: 'utf8' });
    if (/would move to the Trash/.test(probe)) {
      const answer = await dialog.showMessageBox({
        type: 'info',
        buttons: ['Move the old OpenFilm to the Trash', 'Keep it'],
        defaultId: 0, cancelId: 1,
        message: 'An older OpenFilm is still installed.',
        detail: 'HHAIStudio replaces it. Moving the old app to the Trash keeps your projects and settings.',
      });
      if (answer.response === 0) execFileSync('sh', [script], { stdio: 'ignore' });
    }
    mkdirSync(dirname(done), { recursive: true });
    writeFileSync(done, new Date().toISOString());
  }
}
```

要点：

- **只在 macOS + 只有打包后的正式版**（`app.isPackaged`）跑，开发版与本仓库不动别人的机器；
- **先 `--dry-run` 探测，再问人**，人点「保留」就什么都不做；
- **只移应用本体**，数据目录一律不动（旧数据靠随包的迁移工具 `tools\migrate` 导入）；
- 用 `sh <脚本>` 调用，不需要可执行位；
- 跑一次就写标记文件，别每次启动都弹。

**为什么不直接接上去**：这段代码只能在 macOS 上验，本机没有 macOS，接上去等于把没验过的代码塞进正式包。
等有 Mac 的同事按第 6 节跑通并签字后再接。

## 5. 口径（请产品文档写进发版说明与部署说明）

> **macOS 升级路径**：HHAIStudio 与上游 OpenFilm（bundle id `dev.openfilm.desktop`）不共用应用目录，
> 也不共用 bundle id，macOS 的 .dmg 是拖拽安装、没有安装期钩子可以自动清理旧版。
> 因此 macOS 的口径是：**先卸载旧版，再装新版** ——
> 安装 HHAIStudio 前，先把 `/Applications/OpenFilm.app` 拖到废纸篓（或在访达里选「移到废纸篓」），
> 再把 HHAIStudio.app 拖进「应用程序」。
> **不要两版并存**：两版同时存在时，两边的 Studio 都要占端口（上游 4747 / HHAIStudio 4748），
> 数据目录也各是一份（上游 `~/.openfilm` / HHAIStudio `~/.hhai-studio`），容易让人以为「项目丢了」。
> 旧数据用随包带的迁移工具（`tools/migrate`）导入。
> Windows 与 macOS 的做法不同，这是有意的：Windows 有安装期钩子，能自动做；macOS 没有，就说实话。

（Windows 侧的口径不变：装新版时自动卸旧版，见 `qa\g2\G2-HANDOFF.md`。）

## 6. 真实 Mac 复核清单（**未做**）

在一台装过上游 OpenFilm 的 Mac 上跑：

1. `sh scripts\verify-macos-remove-old-openfilm-app.sh` —— 脚本自检（14 项），应当全过；
2. 拿真机上的旧 `OpenFilm.app` 跑一次 `--dry-run`：能认出它的 bundle id、只报它一个；
3. 真跑一次：`/Applications/OpenFilm.app` 进了废纸篓，**`~/.openfilm` 与旧项目库逐字节未变**，
   `~/Library/Application Support/OpenFilm` 未变；
4. 装上 HHAIStudio 首次启动（接线之后）：弹窗出现，同意后旧 app 进废纸篓，不同意则原样保留；
5. 两版并存的症状消失：只听 4748，旧 app 不再占 4747；
6. 我们的迁移工具仍能把旧数据导进来（`tools\migrate`）。

## 7. 本机已经验到的部分

在 Windows + Git for Windows 的 bash 下，用假的 `.app` 与假的数据目录跑通 14 项：
只删应用本体、只进废纸篓、`--dry-run` 不动手、`dev.hhai.*` 与别人的 app 一概不动、
`~/.openfilm` 与 `~/Library/Application Support/OpenFilm` 逐字节未变、第二次跑没有副作用。
记录：`.release\g2\macos-legacy-cleanup-github-bash-*.txt`。
