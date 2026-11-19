#Requires -Version 5.1
<#
.SYNOPSIS
    HHAIStudio 一键复验：起 dev → 取 key → 跑阶段1 门禁 → （可选）跑 D 系列 → 停 dev → 汇总。
    （2026-11-18 P0-2：G-2 假旧态验证已停用，原因见下方 §4；原调用位置保留为注释。）

.DESCRIPTION
    把原来要手工敲的一串命令固化成一条：

        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\run-all.ps1

    跑什么：
      1. 起 dev 实例（apps\desktop\scripts\start.mjs --no-build），等端口 LISTEN；
      2. 从 ~\ .hhai-studio-dev\run.json 取 key（门禁 1.7.7 少了 key 会退化成 SKIP）；
      3. 跑阶段1 门禁（qa\stage1\verify-stage1.ps1）；
      3.5 跑无自动更新通道门禁（qa\update\verify-no-update-channel.ps1）—— 只看源码与产物目录，不需要 dev 实例；
      4. 【已停用 · 2026-11-18 P0-2】原跑 G-2 假旧态验证（qa\g2\verify-g2-legacy-cleanup.ps1）；
         产品定位改为不依赖上游 OpenFilm，旧态清理已拆除；原 W4 真机验收因定位变更取消，不是漏做。
      5. （可选 -RealMachine）跑 D 系列 D1~D7（qa\stage1\d-run-all.ps1）——**默认不跑**，
         因为它会真的装一次包、真的写注册表；
      6. 收尾：停 dev、确认端口释放（**在 finally 里**，失败也会收）；
      7. 把全过程写进 qa\stage1\.last-run-<时间戳>.txt（UTF-8 无 BOM + 纯 LF）。

    退出码：全部通过 = 0；任何一步失败 = 非 0（1）。

    可重复执行：每次都重新起 dev、重新写一份带时间戳的记录；
    开跑前会把上一次残留的 dev 实例收掉，不留脏状态。

.PARAMETER StudioPort
    dev 实例的 Studio 端口，默认 4757（apps\desktop\src\flavor.mjs 里 dev 的 studioPort）。

.PARAMETER RealMachine
    跑实机项（D 系列：装包、写注册表、卸包）。**默认不跑。**

.PARAMETER GateOnly
    只跑阶段1 门禁（与 3.5 的无自动更新通道门禁），跳过 G-2 与 D 系列。

.PARAMETER ForceG2
    机器上已经装着 HHAIStudio 时也强跑 G-2。
    默认会拦下来：G-2 装一次卸一次，用的是同一个注册表卸载项（按 appId 算出来的），
    在已经装着的机器上跑会把用户自己那个安装一起卸掉。

.NOTES
    退出码：全部通过 = 0；任何一步失败 = 1。
    记录文件：qa\stage1\.last-run-<yyyyMMdd-HHmmss>.txt（UTF-8 无 BOM + 纯 LF）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\run-all.ps1
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\run-all.ps1 -RealMachine
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\run-all.ps1 -GateOnly
#>
[CmdletBinding()]
param(
    [int]$StudioPort = 4757,
    [string]$StudioHost = '127.0.0.1',
    [string]$SourceRoot = 'D:\HAIStudio\Openfilm1',
    [string]$SetupPath = '',
    [string]$InstallDir = '',
    [switch]$RealMachine,
    [switch]$GateOnly,
    [switch]$SkipG2,
    [switch]$ForceG2,
    [int]$StartTimeoutSec = 120,
    [int]$StopTimeoutSec = 30
)
$ErrorActionPreference = 'Stop'

# 机器上有代理环境的话（同一名字大小写两份），Start-Process 会直接抛异常 —— 先收拾一下
. (Join-Path $PSScriptRoot 'lib\env-repair.ps1')
$script:EnvFixed = Repair-CaseCollidingEnv

$RepoRoot = Split-Path $PSScriptRoot -Parent
$Stage1 = Join-Path $RepoRoot 'qa\stage1'
$AppsDesktop = Join-Path $RepoRoot 'apps\desktop'
$DevHome = Join-Path $env:USERPROFILE '.hhai-studio-dev'
if ($SetupPath -eq '') {
  $SetupOut = Join-Path $AppsDesktop '.release\win-x64\out'
  $SetupFound = Get-ChildItem $SetupOut -Filter 'HHAIStudio-*-setup.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $SetupPath = if ($SetupFound) { $SetupFound.FullName } else { Join-Path $SetupOut 'HHAIStudio-v0.5.0-setup.exe' }
}
if ($InstallDir -eq '') { $InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio' }

$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Record = Join-Path $Stage1 ('.last-run-' + $Stamp + '.txt')
$Enc = New-Object System.Text.UTF8Encoding($false)
$ps = Join-Path $PSHOME 'powershell.exe'
if (-not (Test-Path -LiteralPath $ps)) { $ps = 'powershell.exe' }

$sb = New-Object System.Text.StringBuilder
$script:writtenLen = 0
function W([string]$t = '') {
    # 显式用 LF 收尾：AppendLine 会按系统的 CRLF 收尾，而记录文件要求纯 LF
    [void]$script:sb.Append((($t -replace "`r`n", "`n") + "`n"))
}
function Flush-Record {
    # 记录文件：UTF-8 无 BOM + 纯 LF。
    # 只追加「还没写出去的那一段」——D 系列是子进程，它自己往同一个文件里追加，
    # 这里要是整份重写就会把人家刚写的内容抹掉。
    $text = $script:sb.ToString()
    if ($text.Length -le $script:writtenLen) { return }
    $delta = $text.Substring($script:writtenLen)
    $script:writtenLen = $text.Length
    [System.IO.File]::AppendAllText($Record, $delta, $Enc)
}

$phases = New-Object System.Collections.Generic.List[object]
$devLauncher = $null
$failed = 0
$phaseCode = 0

function Add-Phase([string]$name, [int]$code, [string]$note = '') {
    $script:phases.Add([pscustomobject]@{ Name = $name; Code = $code; Note = $note })
    if ($code -ne 0) { $script:failed++ }
    Flush-Record
}

function Write-Section([string]$title) {
    W ''
    W ('=' * 74)
    W ('  ' + $title)
    W ('=' * 74)
}

function Append-Text([string]$text) {
    if ($null -eq $text) { return }
    foreach ($l in @($text -split "`r?`n")) { W $l }
}

function Quote-Arg([string]$v) {
    if ($null -eq $v) { return '""' }
    if ($v -match '\s') { return '"' + $v + '"' }
    return $v
}

function Invoke-Phase {
    <#
      跑一个子脚本，stdout/stderr 收进记录文件。
      结果放在 $script:phaseCode（退出码）。
    #>
    param(
        [string]$Title,
        [string]$Script,
        [string[]]$Args = @()
    )
    Write-Section $Title
    if (-not (Test-Path -LiteralPath $Script)) {
        W ('  [FAIL] 脚本不存在 : ' + $Script)
        $script:phaseCode = 2
        return
    }
    $outFile = Join-Path $env:TEMP ('hhai-run-all-' + [Guid]::NewGuid().ToString('N') + '.out.txt')
    $errFile = Join-Path $env:TEMP ('hhai-run-all-' + [Guid]::NewGuid().ToString('N') + '.err.txt')
    $startArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $Script)
    foreach ($a in $Args) { $startArgs += (Quote-Arg $a) }
    W ('  命令 : ' + $Script + ' ' + ($Args -join ' '))
    $p = Start-Process -FilePath $ps -ArgumentList $startArgs -NoNewWindow -PassThru `
            -RedirectStandardOutput $outFile -RedirectStandardError $errFile
    # 先摸一下句柄：不这样 .NET 不会缓存它，进程退出后 ExitCode 读出来是空的（= 0），
    # 失败会被当成通过 —— 那正是「任一步失败即非 0」要防的事。
    $null = $p.Handle
    $null = $p.WaitForExit(3600000)
    $code = $p.ExitCode
    if ($null -eq $code) { $code = -1; W '  [WARN] 读不到子进程退出码，按失败处理' }
    if (Test-Path -LiteralPath $outFile) { Append-Text ([System.IO.File]::ReadAllText($outFile, [System.Text.Encoding]::UTF8)) }
    if ((Test-Path -LiteralPath $errFile) -and (Get-Item -LiteralPath $errFile).Length -gt 0) {
        W '  --- stderr ---'
        Append-Text ([System.IO.File]::ReadAllText($errFile, [System.Text.Encoding]::UTF8))
    }
    Remove-Item -LiteralPath $outFile, $errFile -Force -ErrorAction SilentlyContinue
    W ('  退出码 : ' + $code)
    Flush-Record
    $script:phaseCode = [int]$code
}

function Stop-Dev {
    <# 收掉 dev 实例：先收本仓库的 electron，再收 start.mjs 的 launcher。 #>
    $n = 0
    foreach ($p in @(Get-Process -Name 'electron' -ErrorAction SilentlyContinue)) {
        $path = ''
        try { $path = [string]$p.Path } catch { }
        if ($path -like '*node_modules\electron\dist\electron.exe' -or $path -like ($RepoRoot + '*')) {
            try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; $n++ } catch { }
        }
    }
    if ($null -ne $script:devLauncher) {
        try {
            if (-not $script:devLauncher.HasExited) { $script:devLauncher.Kill(); $n++ }
        } catch { }
    }
    if ($n -gt 0) { Start-Sleep -Seconds 3 }
    return $n
}

function Test-HHAIInstalled {
    <#
      这台机器上是不是已经装了 HHAIStudio（**用户自己那个**）？
      G-2 那个测试会装一次再卸一次，而它用的是**同一个**注册表卸载项
      （键名按 appId 算出来的）。所以机器上已经装着的时候跑 G-2，
      会把用户自己那个安装一起卸掉 —— 因此默认要拦一下。

      G-2 自己的测试目录（HHAIStudio-G2Test）和指向它的卸载项**不算**：
      那是上一轮 G-2 留下的，它该被 G-2 自己收掉。把它当成「用户装过了」，
      G-2 从此每轮都被跳过 —— 看着像过了，其实那一轮根本没跑 G-2。
    #>
    $g2Dir = Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio-G2Test'
    $roots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
                'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
                'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')
    $hits = New-Object System.Collections.Generic.List[string]
    foreach ($r in $roots) {
        if (-not (Test-Path -LiteralPath $r)) { continue }
        foreach ($k in @(Get-ChildItem -LiteralPath $r -ErrorAction SilentlyContinue)) {
            $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
            $dn = [string]$p.DisplayName
            $us = [string]$p.UninstallString
            if ($us -like "*$g2Dir*") { continue }   # G-2 自己的残留，不算用户安装
            if ($dn -like 'HHAIStudio*' -or $us -like '*HHAIStudio*') {
                [void]$hits.Add(($k.PSChildName + '  (' + $dn + ')  ' + $p.InstallLocation))
            }
        }
    }
    $dirHit = $false
    if (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio')) { $dirHit = $true }
    return [pscustomobject]@{ Installed = ($hits.Count -gt 0 -or $dirHit); Keys = $hits.ToArray() }
}

try {
    W ('HHAIStudio 一键复验')
    W ('=' * 74)
    W ('  开始时间 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
    W ('  仓库根   : ' + $RepoRoot)
    W ('  记录文件 : ' + $Record)
    W ('  dev 端口 : ' + $StudioPort)
    if ($script:EnvFixed -gt 0) {
        W ('  环境整理 : 收敛了 ' + $script:EnvFixed + ' 组大小写重名的环境变量（不收敛的话 Start-Process 会直接抛异常）')
    }
    W ('  实机项   : ' + $(if ($RealMachine) { '跑（D 系列：会装包、写注册表）' } else { '不跑（默认）' }))
    W ('  只跑门禁 : ' + $(if ($GateOnly) { '是' } else { '否' }))
    # 先把这一份记录文件清空（同名时间戳基本不会撞，但撞了也不该往里续写）
    [System.IO.File]::WriteAllText($Record, '', $Enc)
    $script:writtenLen = 0
    Flush-Record

    # ---------------------------------------------------------------- 0. 前置
    Write-Section '0. 前置检查'
    $nodeExe = $null
    if ($env:OPENFILM_NODE -and (Test-Path -LiteralPath $env:OPENFILM_NODE)) { $nodeExe = $env:OPENFILM_NODE }
    if (-not $nodeExe) {
        $c = Get-Command node.exe -ErrorAction SilentlyContinue
        if ($c) { $nodeExe = $c.Source }
    }
    if (-not $nodeExe -and (Test-Path -LiteralPath 'C:\Program Files\nodejs\node.exe')) { $nodeExe = 'C:\Program Files\nodejs\node.exe' }
    if (-not $nodeExe) {
        W '  [FAIL] 找不到 node.exe —— 起不了 dev 实例'
        Add-Phase '前置检查' 1 '找不到 node.exe'
        throw 'node-missing'
    }
    W ('  node    : ' + $nodeExe)
    $startScript = Join-Path $AppsDesktop 'scripts\start.mjs'
    if (-not (Test-Path -LiteralPath $startScript)) {
        W ('  [FAIL] 找不到 ' + $startScript)
        Add-Phase '前置检查' 1 '找不到 start.mjs'
        throw 'start-missing'
    }
    W ('  start   : ' + $startScript)

    # 上一次残留的 dev 实例先收掉（保证可重复执行）
    $left = @(Get-NetTCPConnection -State Listen -LocalPort $StudioPort -ErrorAction SilentlyContinue)
    if ($left.Count -gt 0) {
        W ('  端口 ' + $StudioPort + ' 上已经有东西在监听（pid=' + $left[0].OwningProcess + '），先收掉再重跑')
        [void](Stop-Dev)
    }
    Add-Phase '前置检查' 0

    # ---------------------------------------------------------------- 1. 起 dev
    Write-Section ('1. 启动 dev 实例（端口 ' + $StudioPort + '）')
    $devOut = Join-Path $Stage1 '.run-all-dev-stdout.txt'
    $devErr = Join-Path $Stage1 '.run-all-dev-stderr.txt'
    $devLauncher = Start-Process -FilePath $nodeExe -ArgumentList 'scripts/start.mjs', '--no-build' `
            -WorkingDirectory $AppsDesktop -WindowStyle Hidden -RedirectStandardOutput $devOut -RedirectStandardError $devErr -PassThru
    W ('  launcher pid = ' + $devLauncher.Id)
    $listening = $false
    for ($i = 1; $i -le $StartTimeoutSec; $i++) {
        Start-Sleep -Seconds 1
        $l = @(Get-NetTCPConnection -State Listen -LocalPort $StudioPort -ErrorAction SilentlyContinue)
        if ($l.Count -gt 0) { $listening = $true; W ('  等待 ' + $i + ' 秒后 ' + $StudioPort + ' LISTEN，pid = ' + $l[0].OwningProcess); break }
    }
    if (-not $listening) {
        W ('  [FAIL] ' + $StartTimeoutSec + ' 秒内 ' + $StudioPort + ' 没有进入 LISTEN')
        if (Test-Path -LiteralPath $devErr) {
            W '  --- dev stderr 尾部 ---'
            foreach ($l in @(Get-Content -LiteralPath $devErr -Tail 30 -ErrorAction SilentlyContinue)) { W ('    | ' + $l) }
        }
        Add-Phase '启动 dev' 1 '端口没起来'
        throw 'dev-not-listening'
    }
    Add-Phase '启动 dev' 0 ('端口 ' + $StudioPort)

    # ---------------------------------------------------------------- 2. 取 key
    Write-Section '2. 从运行锁取 key'
    $runJson = Join-Path $DevHome 'run.json'
    $key = ''
    for ($i = 1; $i -le 30; $i++) {
        if (Test-Path -LiteralPath $runJson) {
            try {
                $j = Get-Content -LiteralPath $runJson -Raw -Encoding UTF8 | ConvertFrom-Json
                $key = [string]$j.key
            } catch { $key = '' }
            if ($key -ne '') { break }
        }
        Start-Sleep -Seconds 1
    }
    W ('  运行锁 : ' + $runJson + '  存在=' + [string](Test-Path -LiteralPath $runJson))
    if ($key -eq '') {
        W '  [FAIL] 没取到 key —— 门禁 1.7.7 的实机判定会退化成 SKIP'
        Add-Phase '取 key' 1 '没取到 key'
    } else {
        W ('  key    : ' + $key.Length + ' 字符（不记录内容）')
        Add-Phase '取 key' 0
    }

    # ---------------------------------------------------------------- 3. 门禁
    $gate = Join-Path $Stage1 'verify-stage1.ps1'
    $gateArgs = @('-Root', $RepoRoot, '-SourceRoot', $SourceRoot,
                  '-StudioPort', [string]$StudioPort, '-StudioHost', $StudioHost,
                  '-HttpTimeoutSec', '5', '-JsonReport', (Join-Path $Stage1 ('.last-run-' + $Stamp + '.json')))
    if ($key -ne '') { $gateArgs += @('-StudioKey', $key) }
    Invoke-Phase -Title '3. 阶段1 门禁（verify-stage1.ps1）' -Script $gate -Args $gateArgs
    Add-Phase '阶段1 门禁' $script:phaseCode

    # ---------------------------------------------------------------- 3.5 无自动更新通道门禁
    # 产品不含自动更新通道（业务方 2026-11-18 定：取消自有更新地址、新版本人工分发）。
    # 这一项只看源码与产物目录，不需要 dev 实例、不会装包；过期产物与「移除未落地」都判 SKIP，
    # 不算失败、不进退出码（见 qa\update\README.md）。
    $updateGate = Join-Path $RepoRoot 'qa\update\verify-no-update-channel.ps1'
    Invoke-Phase -Title '3.5 无自动更新通道门禁（verify-no-update-channel.ps1）' -Script $updateGate -Args @('-Root', $RepoRoot)
    Add-Phase '无自动更新通道门禁' $script:phaseCode

    # ---------------------------------------------------------------- 4. G-2（已停用 · 2026-11-18 P0-2）
    # 产品定位改为不依赖、不读取、不检测上游 OpenFilm，旧态清理能力整体拆除。
    # verify-g2-legacy-cleanup.ps1 及其假旧态 fixture 一并停用（文件头已注明原因），不再执行；
    # 原 G-2 验收项 W4 真机验收因定位变更取消，不是漏做。
    # 原调用位置整段保留为注释，仅为留档：
    <#
    $alreadyInstalled = Test-HHAIInstalled
    if ($GateOnly) {
        Write-Section '4. G-2 假旧态验证'
        W '  跳过（-GateOnly）'
        Add-Phase 'G-2 假旧态验证' 0 '按 -GateOnly 跳过'
    } elseif ($SkipG2) {
        Write-Section '4. G-2 假旧态验证'
        W '  跳过（-SkipG2）'
        Add-Phase 'G-2 假旧态验证' 0 '按 -SkipG2 跳过'
    } elseif ($alreadyInstalled.Installed -and -not $ForceG2) {
        Write-Section '4. G-2 假旧态验证'
        W '  [跳过] 这台机器上已经装着 HHAIStudio。'
        W '  G-2 会装一次再卸一次，而它用的是同一个注册表卸载项（按 appId 算出来的），'
        W '  在已经装着的机器上跑会把用户自己那个安装一起卸掉。'
        foreach ($k in $alreadyInstalled.Keys) { W ('    注册表项 : ' + $k) }
        W '  要跑就加 -ForceG2（跑完那个安装会没了，需要的话再装一次）。'
        Add-Phase 'G-2 假旧态验证' 0 '机器上已装有 HHAIStudio，按默认跳过（加 -ForceG2 可强跑）'
    } else {
        $g2 = Join-Path $RepoRoot 'qa\g2\verify-g2-legacy-cleanup.ps1'
        Invoke-Phase -Title '4. G-2 假旧态验证（verify-g2-legacy-cleanup.ps1）' -Script $g2 -Args @(
            '-SetupPath', $SetupPath,
            '-InstallDir', (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio-G2Test'),
            '-WorkDir', (Join-Path $env:LOCALAPPDATA 'Temp\HHAIStudio-g2-work'),
            '-EvidenceDir', (Join-Path $AppsDesktop '.release\g2'))
        Add-Phase 'G-2 假旧态验证' $script:phaseCode
    }
    #>

    # ---------------------------------------------------------------- 5. D 系列
    if ($RealMachine) {
        $dRun = Join-Path $Stage1 'd-run-all.ps1'
        Invoke-Phase -Title '5. D 系列实机复验（D1~D7）' -Script $dRun -Args @(
            '-Record', $Record, '-SetupPath', $SetupPath, '-InstallDir', $InstallDir,
            '-DevPort', [string]$StudioPort)
        Add-Phase 'D 系列实机复验（D1~D7）' $script:phaseCode
    } else {
        Write-Section '5. D 系列实机复验（D1~D7）'
        W '  跳过（实机项默认不跑；要跑加 -RealMachine）'
        Add-Phase 'D 系列实机复验（D1~D7）' 0 '按默认跳过（未加 -RealMachine）'
    }
} catch {
    W ''
    W ('  [异常] ' + [string]$_.Exception.Message)
    W ('         ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    # ---------------------------------------------------------------- 收尾
    Write-Section '6. 收尾（停 dev、确认端口释放）'
    $killed = Stop-Dev
    W ('  收掉 dev 相关进程 : ' + $killed + ' 个')
    $released = $false
    for ($i = 1; $i -le $StopTimeoutSec; $i++) {
        $l = @(Get-NetTCPConnection -State Listen -LocalPort $StudioPort -ErrorAction SilentlyContinue)
        if ($l.Count -eq 0) { $released = $true; W ('  等待 ' + $i + ' 秒后端口 ' + $StudioPort + ' 已释放'); break }
        Start-Sleep -Seconds 1
    }
    if (-not $released) {
        W ('  [FAIL] ' + $StopTimeoutSec + ' 秒内端口 ' + $StudioPort + ' 仍然被占着')
        Add-Phase '收尾：停 dev 并释放端口' 1 ('端口 ' + $StudioPort + ' 没释放')
    } else {
        Add-Phase '收尾：停 dev 并释放端口' 0
    }
    foreach ($l in @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 4747, 4748, 4749, 4757, 4767, 4777 } | Sort-Object LocalPort)) {
        W ('  还在监听 : port=' + $l.LocalPort + ' pid=' + $l.OwningProcess)
    }

    # ---------------------------------------------------------------- 汇总
    Write-Section '汇总'
    W ('  记录文件 : ' + $Record)
    W ''
    foreach ($p in $phases) {
        $mark = '通过'
        if ($p.Code -ne 0) { $mark = '失败（退出码 ' + $p.Code + '）' }
        W ('  ' + $p.Name.PadRight(30) + $mark + $(if ($p.Note -ne '') { '  ' + $p.Note } else { '' }))
    }
    W ''
    W ('  合计 : ' + $phases.Count + ' 步，失败 ' + $failed + ' 步')
    W ('  结束时间 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
    W ('  结论 : ' + $(if ($failed -eq 0) { 'PASS' } else { 'FAIL' }))
    Flush-Record
    Write-Output ('记录文件: ' + $Record)
    Write-Output ('结论: ' + $(if ($failed -eq 0) { 'PASS' } else { 'FAIL' }) + '  （失败 ' + $failed + ' 步）')
}

exit ($(if ($failed -gt 0) { 1 } else { 0 }))
