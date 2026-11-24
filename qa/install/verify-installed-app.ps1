<#
.SYNOPSIS
  0.6.6 安装后启动验证：静默安装 → 启动 → 健康与关键接口 → 结论。

.DESCRIPTION
  自动找最新的 HHAIStudio-v*-setup.exe，按 /S 静默安装到用户的 Programs 目录，启动应用，
  读 ~/.hhai-studio/run.json 拿到端口与 key，再检查：
    /api/health            product / version 是否为 0.6.6
    /api/prefs             是否带上 0.6.6 新增的 mossFolder / mossPort / imageWeightRoots
    /api/local-image/*     ComfyUI 侧车状态（未装 ComfyUI 时如实报缺，不算失败）
    /api/local-models/licenses   D-16「模型与许可」数据
    /api/local-models      端侧模型清单（含抠图模型 birefnet-lite）
    /?key=...              界面可打开（title 与 #root）
  最后可按 -UninstallAfter 卸载并确认目录消失。

  用法：
    pwsh -File qa\install\verify-installed-app.ps1
    pwsh -File qa\install\verify-installed-app.ps1 -SetupPath <exe> -KeepRunning
    pwsh -File qa\install\verify-installed-app.ps1 -SkipInstall -UninstallAfter

  退出码：0 全部通过（WARN/SKIP 不影响），1 有 FAIL。记录写在 qa\install\.last-run-<时间>.txt。
#>
[CmdletBinding()]
param(
    [string]$SetupPath = '',
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'),
    [string]$ExpectVersion = '0.6.6',
    [int]$WaitSeconds = 120,
    [switch]$SkipInstall,
    [switch]$UninstallAfter,
    [switch]$KeepRunning
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$exe = Join-Path $InstallDir 'HHAIStudio.exe'
$homeDir = if ($env:OPENFILM_HOME) { $env:OPENFILM_HOME } else { Join-Path $env:USERPROFILE '.hhai-studio' }
$runFile = Join-Path $homeDir 'run.json'

$script:lines = New-Object System.Collections.Generic.List[string]
$script:counts = @{ PASS = 0; FAIL = 0; WARN = 0; SKIP = 0 }
$script:origin = ''
$script:key = ''

function Say {
    param([ValidateSet('PASS', 'FAIL', 'WARN', 'SKIP')][string]$Status, [string]$Text, [string]$Detail = '')
    $script:counts[$Status]++
    $color = @{ PASS = 'Green'; FAIL = 'Red'; WARN = 'Yellow'; SKIP = 'DarkGray' }[$Status]
    Write-Host ('  [{0}] {1}' -f $Status, $Text) -ForegroundColor $color
    $script:lines.Add(('  [{0}] {1}' -f $Status, $Text))
    if ($Detail -ne '') {
        Write-Host ('         ' + $Detail) -ForegroundColor DarkGray
        $script:lines.Add('         ' + ($Detail -replace "`r`n", ' '))
    }
}
function Pass { param([string]$Text, [string]$Detail = '') Say PASS $Text $Detail }
function Fail { param([string]$Text, [string]$Detail = '') Say FAIL $Text $Detail }
function Warn { param([string]$Text, [string]$Detail = '') Say WARN $Text $Detail }
function Skip { param([string]$Text, [string]$Detail = '') Say SKIP $Text $Detail }

<# 一次 Studio 接口调用；4xx/5xx 不抛异常，交给调用处判断。 #>
function Api {
    param([string]$Path, [string]$Method = 'GET', $Body = $null)
    $call = @{
        Uri                = ($script:origin + $Path)
        Method             = $Method
        Headers            = @{ 'x-studio-key' = $script:key }
        TimeoutSec         = 60
        SkipHttpErrorCheck = $true
    }
    if ($null -ne $Body) {
        $call.ContentType = 'application/json'
        $call.Body = ($Body | ConvertTo-Json -Depth 6)
    }
    $r = Invoke-WebRequest @call
    $parsed = $null
    if ($r.Content) { try { $parsed = $r.Content | ConvertFrom-Json } catch { $parsed = $null } }
    return [pscustomobject]@{ Status = [int]$r.StatusCode; Json = $parsed; Raw = [string]$r.Content }
}

function Stop-App {
    $n = 0
    foreach ($p in @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue)) {
        try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; $n++ } catch { }
    }
    if ($n -gt 0) { Start-Sleep -Seconds 3 }
    return $n
}

try {
    Write-Host 'HHAIStudio 0.6.6 安装后启动验证' -ForegroundColor Cyan

    # 1. 安装包
    if (-not $SetupPath) {
        $outDir = Join-Path $repo 'apps\desktop\.release\win-x64\out'
        $SetupPath = @(Get-ChildItem -LiteralPath $outDir -Filter 'HHAIStudio-v*-setup.exe' -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending)[0].FullName
    }
    if (-not $SkipInstall) {
        if (-not $SetupPath -or -not (Test-Path -LiteralPath $SetupPath)) {
            Fail '安装包存在' "找不到安装包：$SetupPath（先跑 node scripts/release.mjs --platform=win --arch=x64，或用 -SetupPath 指定）"
        } else {
            $setup = Get-Item -LiteralPath $SetupPath
            Pass '安装包存在' ('{0}  {1:N1} MB' -f $setup.Name, ($setup.Length / 1MB))
            $killed = Stop-App
            if ($killed -gt 0) { Write-Host ("         先收掉正在运行的应用：{0} 个进程" -f $killed) -ForegroundColor DarkGray }
            Write-Host '         静默安装中（/S）…' -ForegroundColor DarkGray
            $install = Start-Process -FilePath $SetupPath -ArgumentList @('/S', "/D=$InstallDir") -Wait -PassThru
            if ($install.ExitCode -eq 0) { Pass '静默安装退出码 0' $InstallDir }
            else { Fail '静默安装' ("退出码 " + $install.ExitCode) }
            $till = (Get-Date).AddSeconds(90)
            while (-not (Test-Path -LiteralPath $exe) -and (Get-Date) -lt $till) { Start-Sleep -Milliseconds 500 }
        }
    } else {
        Skip '跳过安装（-SkipInstall）' $exe
    }

    # 2. 安装结果与版本
    if (Test-Path -LiteralPath $exe) {
        Pass '主程序存在' $exe
        $version = [string](Get-Item -LiteralPath $exe).VersionInfo.FileVersion
        if ($version -like "$ExpectVersion*") { Pass '文件版本' $version }
        else { Fail '文件版本' "期望 $ExpectVersion，实际 '$version'" }
    } else {
        Fail '主程序存在' "没有 $exe"
    }

    # 3. 启动并等运行锁
    if (Test-Path -LiteralPath $runFile) { Remove-Item -LiteralPath $runFile -Force -ErrorAction SilentlyContinue }
    $app = $null
    if (Test-Path -LiteralPath $exe) {
        $app = Start-Process -FilePath $exe -PassThru
        Write-Host ("         已启动 pid=" + $app.Id + '，等运行锁与 /api/health …') -ForegroundColor DarkGray
    }
    $deadline = (Get-Date).AddSeconds($WaitSeconds)
    $healthy = $false
    while ((Get-Date) -lt $deadline) {
        if (Test-Path -LiteralPath $runFile) {
            try {
                $run = Get-Content -LiteralPath $runFile -Raw -Encoding UTF8 | ConvertFrom-Json
                $script:origin = [string]$run.origin
                $script:key = [string]$run.key
                if ($script:origin) {
                    try {
                        $h = Invoke-RestMethod -Uri ($script:origin + '/api/health') -TimeoutSec 5
                        if ($h) { $healthy = $true; break }
                    } catch { }
                }
            } catch { }
        }
        Start-Sleep -Milliseconds 700
    }
    if ($healthy) {
        Pass '运行锁与健康检查' $script:origin
    } else {
        Fail '运行锁与健康检查' "等 ${WaitSeconds}s 没等到 $runFile 或 /api/health"
    }

    # 4. 版本与 0.6.6 接口
    if ($healthy) {
        $health = Invoke-RestMethod -Uri ($script:origin + '/api/health') -TimeoutSec 10
        if ([string]$health.product -eq 'openfilm-studio') { Pass '/api/health product' ('app=' + [string]$health.app) }
        else { Fail '/api/health product' ('实际 ' + [string]$health.product) }
        if ([string]$health.version -eq $ExpectVersion) { Pass '/api/health version' $ExpectVersion }
        else { Fail '/api/health version' ("期望 $ExpectVersion，实际 " + [string]$health.version) }

        $prefs = Api '/api/prefs'
        if ($prefs.Status -eq 200 -and $prefs.Json) {
            $missing = @('mossFolder', 'mossPort', 'imageWeightRoots' | Where-Object { $null -eq $prefs.Json.PSObject.Properties[$_] })
            if ($missing.Count -eq 0) { Pass '/api/prefs 含 0.6.6 字段' 'mossFolder / mossPort / imageWeightRoots' }
            else { Fail '/api/prefs 含 0.6.6 字段' ('缺 ' + ($missing -join ', ')) }
        } else {
            Fail '/api/prefs' ('HTTP ' + $prefs.Status)
        }

        $status = Api '/api/local-image/status'
        if ($status.Status -eq 200 -and $status.Json) {
            $w = $status.Json.weights
            $wText = 'dit={0} clip={1} vae={2}' -f $w.dit, $w.clip, $w.vae
            if ($status.Json.configured) { Pass 'ComfyUI 已配置' ([string]$status.Json.folder) }
            else { Warn 'ComfyUI 未配置' '本机没装 ComfyUI 属正常；装好后在 设置 → 服务 → 本机服务 指定文件夹' }
            if ($status.Json.ready) { Pass 'MOSS-Image 可生成' $wText }
            else { Warn 'MOSS-Image 权重未齐' ($wText + '；根目录 ' + [string]$status.Json.weightsRoot) }
        } else {
            Fail '/api/local-image/status' ('HTTP ' + $status.Status)
        }

        $licenses = Api '/api/local-models/licenses'
        if ($licenses.Status -eq 200 -and $licenses.Json -and $licenses.Json.models) {
            $moss = @($licenses.Json.models | Where-Object { $_.id -eq 'moss_image_int8' })
            if ($moss.Count -eq 1 -and [string]$moss[0].license) {
                Pass '「模型与许可」数据' ('{0} 条；MOSS = {1}' -f @($licenses.Json.models).Count, $moss[0].license)
            } else {
                Fail '「模型与许可」数据' '没找到 moss_image_int8 的许可条目'
            }
        } else {
            Fail '/api/local-models/licenses' ('HTTP ' + $licenses.Status)
        }

        $models = Api '/api/local-models'
        if ($models.Status -eq 200 -and $models.Json) {
            $list = @($models.Json.models)
            $cut = @($list | Where-Object { $_.id -eq 'birefnet-lite' })
            if ($cut.Count -eq 1) {
                $on = if ($null -ne $cut[0].on) { [bool]$cut[0].on } else { $true }
                Pass '抠图模型在清单里' ('birefnet-lite  installed=' + [string]$cut[0].installed + '  on=' + $on)
            } else {
                Warn '抠图模型不在清单里' '端侧模型清单没有 birefnet-lite（可能被关掉或没随包）'
            }
        } else {
            Warn '/api/local-models' ('HTTP ' + $models.Status)
        }

        # 5. 界面可打开
        try {
            $page = Invoke-WebRequest -Uri ("{0}/?key={1}" -f $script:origin, [uri]::EscapeDataString($script:key)) -TimeoutSec 20
            $html = [string]$page.Content
            if ($page.StatusCode -eq 200 -and $html -match '<div id="root">' -and $html -match '<title>HHAIStudio</title>') {
                Pass '界面可打开' ('HTTP 200，' + $html.Length + ' 字节')
            } else {
                Fail '界面可打开' ('HTTP ' + $page.StatusCode + '，title/root 不符合预期')
            }
        } catch {
            Fail '界面可打开' $_.Exception.Message
        }

        # 6. 窗口
        $win = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne '' })
        if ($win.Count -gt 0) { Pass '窗口已出现' $win[0].MainWindowTitle }
        else { Warn '窗口标题为空' '无桌面会话（如远程/无头）时正常；有桌面时应当有窗口' }
    }

    # 7. 续航
    if ($UninstallAfter) {
        Stop-App | Out-Null
        $uninstaller = Join-Path $InstallDir 'Uninstall HHAIStudio.exe'
        if (Test-Path -LiteralPath $uninstaller) {
            $u = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
            $till = (Get-Date).AddSeconds(90)
            while ((Test-Path -LiteralPath $exe) -and (Get-Date) -lt $till) { Start-Sleep -Milliseconds 500 }
            if (-not (Test-Path -LiteralPath $exe)) { Pass '卸载完成' $InstallDir }
            else { Fail '卸载完成' ('退出码 ' + $u.ExitCode + '，主程序仍在') }
        } else {
            Fail '卸载程序存在' $uninstaller
        }
    } elseif (-not $KeepRunning) {
        $killed = Stop-App
        if ($killed -gt 0) { Pass '已停止应用' ($killed.ToString() + ' 个进程') }
    }
} catch {
    Fail '脚本异常' $_.Exception.Message
} finally {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $log = Join-Path $PSScriptRoot ('.last-run-' + $stamp + '.txt')
    $head = @(
        ('HHAIStudio 安装后启动验证  ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')),
        ('安装目录: ' + $InstallDir),
        ('安装包  : ' + $SetupPath),
        ''
    )
    $tail = @(
        '',
        ('小结: PASS={0}  FAIL={1}  WARN={2}  SKIP={3}' -f $script:counts.PASS, $script:counts.FAIL, $script:counts.WARN, $script:counts.SKIP),
        ('记录: ' + $log)
    )
    $text = (($head + $script:lines + $tail) -join "`n") + "`n"
    [System.IO.File]::WriteAllText($log, $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ''
    Write-Host ('PASS={0}  FAIL={1}  WARN={2}  SKIP={3}' -f $script:counts.PASS, $script:counts.FAIL, $script:counts.WARN, $script:counts.SKIP) -ForegroundColor Cyan
    Write-Host ('记录: ' + $log) -ForegroundColor DarkGray
    if ($script:counts.FAIL -gt 0) { exit 1 } else { exit 0 }
}
