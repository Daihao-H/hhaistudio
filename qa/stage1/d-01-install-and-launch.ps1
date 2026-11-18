#Requires -Version 5.1
<#
.SYNOPSIS
    D1 / D2 / D3：正式包能装、能起来、且不碰上游。

.DESCRIPTION
    一次跑完三件事：
      D1 正式包能安装并启动：进程起来了、全部来自安装目录、主窗口标题恰为 HHAIStudio
         （是 release，不是 HHAIStudio Dev）
      D2 端口与上游不同口：4747（上游的端口）没有被我们占；Studio 服务 /api/health 返 200
      D3 运行锁落在隔离目录：~\\.hhai-studio\\run.json，而不是上游的 ~\\.openfilm

    这一步会**真的装一次包**（写注册表、写开始菜单、建安装目录）。
    收尾（停进程、卸载、清理）由 d-run-all.ps1 负责，本脚本只保证自己异常时也会把进程收掉。

    参数 -SkipInstall 可以跳过安装，直接用现成的安装目录（调试用）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-01-install-and-launch.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$SetupPath = '',
    [string]$InstallDir = '',
    [int]$StudioPort = 4748,
    [int]$WaitSec = 120,
    [switch]$SkipInstall
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
if ($SetupPath -eq '') { $SetupPath = Get-DDefaultSetupPath }
if ($InstallDir -eq '') { $InstallDir = Get-DDefaultInstallDir }
$exe = Join-Path $InstallDir 'HHAIStudio.exe'
$studioHome = Join-Path $env:USERPROFILE '.hhai-studio'
$upRun = Join-Path $env:USERPROFILE '.openfilm\run.json'
$appStarted = $false
$completed = $false

try {
    Add-DText ('安装包 : ' + $SetupPath)
    Add-DText ('安装目录: ' + $InstallDir)
    Add-DText ('Studio 端口: ' + $StudioPort)
    Add-DText ''

    # ---- 0. 动手前：把已经在跑的实例收掉（否则装不上 / 端口占用）
    $pre = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue)
    if ($pre.Count -gt 0) {
        Add-DText ('动手前有 ' + $pre.Count + ' 个 HHAIStudio 进程在跑，先收掉')
        [void](Stop-DAppProcesses @('HHAIStudio'))
    } else {
        Add-DText '动手前没有 HHAIStudio 进程'
    }

    # ---- 1. 静默安装
    if ($SkipInstall) {
        Add-DWarn '跳过了安装（-SkipInstall），直接用现成的安装目录'
    } else {
        if (-not (Test-Path -LiteralPath $SetupPath)) {
            Add-DFail ('安装包不存在 : ' + $SetupPath)
            throw 'setup-missing'
        }
        Add-DText ''
        Add-DText '── 静默安装（/S + 显式 /D=）──'
        $g2log = Join-Path $env:TEMP 'HHAIStudio-d-install.log'
        if (Test-Path -LiteralPath $g2log) { Remove-Item -LiteralPath $g2log -Force }
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $p = Start-Process -FilePath $SetupPath -ArgumentList @('/S', "/D=$InstallDir") -PassThru
        $p.WaitForExit(900000) | Out-Null
        $sw.Stop()
        Add-DText ('安装器退出码 = ' + $p.ExitCode + '   用时 = ' + [Math]::Round($sw.Elapsed.TotalSeconds, 1) + ' 秒')
        if ($p.ExitCode -ne 0) { Add-DFail ('安装器退出码非 0 : ' + $p.ExitCode) }
        else { Add-DPass ('安装器退出码 0（用时 ' + [Math]::Round($sw.Elapsed.TotalSeconds, 1) + ' 秒）') }
        if (Test-Path -LiteralPath $g2log) {
            Add-DText '  安装器日志（尾部）：'
            foreach ($l in @(Get-Content -LiteralPath $g2log -Tail 8 -ErrorAction SilentlyContinue)) { Add-DText ('    | ' + $l) }
        }
        if (Test-Path -LiteralPath (Join-Path $InstallDir 'HHAIStudio.exe')) { Add-DPass ('安装目录就位 : ' + $InstallDir) }
        else { Add-DFail ('安装后没有可执行文件 : ' + (Join-Path $InstallDir 'HHAIStudio.exe')) }
    }

    if (-not (Test-Path -LiteralPath $exe)) { throw 'exe-missing' }

    # ---- 2. 启动正式包
    Add-DText ''
    Add-DText '── 启动正式包 ──'
    $launchAt = Get-Date
    Add-DText ('启动时间 = ' + $launchAt.ToString('yyyy-MM-dd HH:mm:ss.fff'))
    $aso = Join-Path $PSScriptRoot '.d-app-stdout.txt'
    $ase = Join-Path $PSScriptRoot '.d-app-stderr.txt'
    # 这里是把 app 当**应用**启动：环境里不能有 ELECTRON_RUN_AS_NODE，
    # 有的话 exe 会当成纯 Node 跑（读 stdin 就退），于是不起窗口、不监听端口。
    $oldRunAsNode = Clear-ElectronRunAsNode
    try {
        $ap = Start-Process -FilePath $exe -RedirectStandardOutput $aso -RedirectStandardError $ase -PassThru
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $oldRunAsNode
    }
    $appStarted = $true
    Add-DText ('主进程 pid = ' + $ap.Id)

    $ok = $false
    for ($i = 1; $i -le $WaitSec; $i++) {
        Start-Sleep -Seconds 1
        $l = @(Get-NetTCPConnection -State Listen -LocalPort $StudioPort -ErrorAction SilentlyContinue)
        if ($l.Count -gt 0 -and (Test-Path -LiteralPath (Join-Path $studioHome 'run.json'))) {
            $ok = $true
            Add-DText ('等待 ' + $i + ' 秒后 ' + $StudioPort + ' LISTEN，pid = ' + $l[0].OwningProcess)
            break
        }
    }
    if (-not $ok) {
        Add-DFail ($StudioPort.ToString() + ' 秒内 ' + $StudioPort + ' 未监听 / run.json 未生成')
        if (Test-Path -LiteralPath $ase) {
            Add-DText '  应用 stderr 尾部：'
            foreach ($l in @(Get-Content -LiteralPath $ase -Tail 20 -ErrorAction SilentlyContinue)) { Add-DText ('    | ' + $l) }
        }
        throw 'not-listening'
    }
    Add-DPass ('正式包起来了：' + $StudioPort + ' 在监听，运行锁已生成')

    # ---- 3. D1 进程与窗口
    Add-DText ''
    Add-DText '── D1 正式包能安装并启动 / 窗口标题 ──'
    $app = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue)
    Add-DText ('  HHAIStudio 进程数 = ' + $app.Count)
    foreach ($x in ($app | Sort-Object Id)) {
        $pth = ''
        try { $pth = [string]$x.Path } catch { $pth = '(读取失败)' }
        Add-DText ('    pid=' + $x.Id + ' title=[' + [string]$x.MainWindowTitle + '] path=' + $pth)
    }
    if ($app.Count -gt 0) { Add-DPass ('进程起来了（' + $app.Count + ' 个）') } else { Add-DFail '没有进程' }
    $bad = @($app | Where-Object { try { $_.Path -notlike ($InstallDir + '*') } catch { $true } })
    if ($bad.Count -eq 0) { Add-DPass ('全部进程都来自安装目录 ' + $InstallDir) }
    else { Add-DFail ('有 ' + $bad.Count + ' 个进程不在安装目录') }
    $win = @($app | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($win.Count -gt 0) {
        $title = [string]$win[0].MainWindowTitle
        Add-DText ('  主窗口标题 = [' + $title + ']')
        if ($title -eq 'HHAIStudio') { Add-DPass '窗口标题恰为 HHAIStudio（release，不是 HHAIStudio Dev）' }
        else { Add-DFail ('窗口标题不是 HHAIStudio : [' + $title + ']') }
    } else { Add-DFail '没有主窗口' }

    # ---- 4. D2 端口与上游不同口
    Add-DText ''
    Add-DText '── D2 端口与上游不同口 / Studio 服务可用 ──'
    foreach ($l in (Get-DListenLines)) { Add-DText ('  ' + $l) }
    $c4747 = Get-DListenCount 4747
    Add-DText ('  4747 LISTEN 数 = ' + $c4747 + '（上游的端口，我们不该占）')
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $c.Connect('127.0.0.1', 4747)
        $c.Close()
        Add-DText '  4747 连接成功'
        Add-DWarn '4747 有东西在监听（不一定是我们占的，看上面的 pid 与路径）'
    } catch {
        Add-DPass '4747 连接被拒（符合预期：上游端口没被我们占）'
    }

    $key = Get-DStudioKey $studioHome
    if ($key -eq '') { Add-DFail '运行锁里没有 key（/api/desktop 的实机判定会失效）' }
    else { Add-DPass ('运行锁里有 key（' + $key.Length + ' 字符，不记录内容）') }
    try {
        $r = Invoke-WebRequest -Uri ('http://127.0.0.1:' + $StudioPort + '/api/health') -Headers @{ 'x-studio-key' = $key } -TimeoutSec 10 -UseBasicParsing
        Add-DText ('  /api/health HTTP ' + [string]$r.StatusCode + '  body=' + [string]$r.Content)
        if ($r.StatusCode -eq 200) { Add-DPass '/api/health 返 200' } else { Add-DFail ('/api/health 返 ' + $r.StatusCode) }
    } catch {
        Add-DFail ('/api/health 请求失败 : ' + [string]$_.Exception.Message)
    }

    # ---- 5. D3 运行锁落在隔离目录
    Add-DText ''
    Add-DText '── D3 运行锁落在隔离目录 ──'
    $rj = Join-Path $studioHome 'run.json'
    Add-DText ('  ~\.hhai-studio\run.json 存在 = ' + [string](Test-Path -LiteralPath $rj) + '  位置 = ' + $rj)
    if (Test-Path -LiteralPath $rj) { Add-DPass '运行锁落在 ~\.hhai-studio（不是上游 ~\.openfilm）' }
    else { Add-DFail '运行锁不在 ~\.hhai-studio' }
    if (Test-Path -LiteralPath $upRun) {
        $upItem = Get-Item -LiteralPath $upRun
        if ($upItem.LastWriteTime -gt $launchAt) {
            Add-DFail ('上游 ~\ .openfilm\run.json 是我们启动之后写的 : ' + $upItem.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))
        } else {
            Add-DWarn ('上游 ~\ .openfilm\run.json 存在，但不是我们这次写的（早于启动时间，可能是上游自己留下的）')
        }
    } else {
        Add-DPass '上游 ~\ .openfilm\run.json 没有被创建'
    }

    Set-DState @{
        launchAt    = $launchAt.ToString('yyyy-MM-dd HH:mm:ss.fff')
        installDir  = $InstallDir
        setupPath   = $SetupPath
        studioPort  = $StudioPort
        appStarted  = $true
    }
    $completed = $true
} catch {
    if ($_.Exception.Message -notlike 'setup-missing' -and $_.Exception.Message -notlike 'exe-missing' -and $_.Exception.Message -notlike 'not-listening') {
        Add-DFail ('脚本异常中断 : ' + [string]$_.Exception.Message)
        Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
    }
} finally {
    # 异常路径要收拾干净；跑通的时候**不收**进程 —— D4/D5 要在应用还活着的时候判。
    # 收尾（停进程、卸载）由 d-run-all.ps1 统一负责。
    if ($appStarted -and -not $completed) {
        $left = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue)
        if ($left.Count -gt 0) {
            Add-DText ''
            Add-DText '（异常收尾）把本次起的 HHAIStudio 进程收掉 : ' + $left.Count + ' 个'
            [void](Stop-DAppProcesses @('HHAIStudio'))
        }
    }
    Save-DSection 'd-01-install-and-launch  ·  D1 / D2 / D3'
}

exit ([int](Get-DExitCode))
