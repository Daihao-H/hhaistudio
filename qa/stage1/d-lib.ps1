#Requires -Version 5.1
<#
.SYNOPSIS
    D 系列（实机复验 D1~D7）的公共库。

.DESCRIPTION
    每个 d-*.ps1 在开头点源引用它：

        . "$PSScriptRoot\d-lib.ps1"

    它只做四件事：
      1. 把每次的结论追加到同一份记录文件（UTF-8 无 BOM + 纯 LF）；
      2. 给「动手前 / 动手后」的快照做逐字节比对；
      3. 读 Studio 的运行锁与 key；
      4. 记下跨脚本的状态（启动时刻、安装目录…）。

    它**不**启动应用、**不**装包、**不**写注册表 —— 那些动作在各自的 d-*.ps1 里，
    每个脚本自己负责收尾（包括异常路径）。

.NOTES
    退出码约定（所有 d-*.ps1 一致）：
      0 = 本脚本判定的项全部通过
      1 = 有 FAIL 项
      2 = 脚本自身出错（异常）
      7 = 受控失败用例里被测程序自己的退出码（原样透传，见 d-05）
#>

$script:DEnc = New-Object System.Text.UTF8Encoding($false)
$script:DBuffer = New-Object System.Text.StringBuilder
$script:DCounts = @{ PASS = 0; FAIL = 0; WARN = 0; SKIP = 0 }

# 机器上有代理环境的话（同一名字大小写两份），Start-Process 会直接抛异常 —— 先收拾一下
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'lib\env-repair.ps1')
$null = Repair-CaseCollidingEnv
$script:DFailTotal = 0
$script:DRecordPath = ''
$script:DStage1Dir = $PSScriptRoot
$script:DStatePath = Join-Path $PSScriptRoot '.d-state.json'

<# ---------------------------------------------------------------- 目录 #>
function Get-DRepoRoot {
    # qa\stage1 -> qa -> 仓库根
    return (Split-Path (Split-Path $script:DStage1Dir -Parent) -Parent)
}

function Get-DDefaultSetupPath {
    $p = Join-Path (Get-DRepoRoot) 'apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe'
    return $p
}

function Get-DDefaultInstallDir {
    return (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio')
}

<# ---------------------------------------------------------------- 记录 #>
function Set-DRecord {
    <# 把结论追加到这份文件；父目录不存在会建出来。返回绝对路径。 #>
    param([Parameter(Mandatory = $true)][string]$Path)
    $full = [System.IO.Path]::GetFullPath($Path)
    $dir = Split-Path $full -Parent
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $script:DRecordPath = $full
    return $full
}

function Add-DText {
    param([string]$Text = '')
    # 显式用 LF 收尾：AppendLine 会按系统的 CRLF 收尾，而记录文件要求纯 LF
    [void]$script:DBuffer.Append((($Text -replace "`r`n", "`n") + "`n"))
}

function Add-DResult {
    param(
        [ValidateSet('PASS', 'FAIL', 'WARN', 'SKIP')][string]$Status,
        [string]$Text = '',
        [string]$Detail = ''
    )
    $script:DCounts[$Status] = $script:DCounts[$Status] + 1
    if ($Status -eq 'FAIL') { $script:DFailTotal = $script:DFailTotal + 1 }
    Add-DText ('  [{0}] {1}' -f $Status, $Text)
    if ($Detail -ne '') { Add-DText ('         ' + ($Detail -replace "`r`n", ' ')) }
}

function Add-DPass { param([string]$Text = '', [string]$Detail = '') Add-DResult -Status 'PASS' -Text $Text -Detail $Detail }
function Add-DFail { param([string]$Text = '', [string]$Detail = '') Add-DResult -Status 'FAIL' -Text $Text -Detail $Detail }
function Add-DWarn { param([string]$Text = '', [string]$Detail = '') Add-DResult -Status 'WARN' -Text $Text -Detail $Detail }
function Add-DSkip { param([string]$Text = '', [string]$Detail = '') Add-DResult -Status 'SKIP' -Text $Text -Detail $Detail }

function Save-DSection {
    <# 把这一节写进记录文件并回显；写完清空缓冲，下一节重新计数。 #>
    param([string]$Title = '')
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $head = @('', ('=' * 74), ('  ' + $Title), ('  运行时间 : ' + $stamp), ('=' * 74))
    $body = @($script:DBuffer.ToString() -split "`r?`n" | Where-Object { $_ -ne '' })
    $tail = @('', ('  本节小结 : PASS=' + $script:DCounts['PASS'] + '  FAIL=' + $script:DCounts['FAIL'] +
                  '  WARN=' + $script:DCounts['WARN'] + '  SKIP=' + $script:DCounts['SKIP']), '')
    $text = (($head + $body + $tail) -join "`n")
    if ($script:DRecordPath -ne '') {
        [System.IO.File]::AppendAllText($script:DRecordPath, $text, $script:DEnc)
    }
    Write-Output $text
    $script:DBuffer = New-Object System.Text.StringBuilder
    $script:DCounts = @{ PASS = 0; FAIL = 0; WARN = 0; SKIP = 0 }
}

function Get-DExitCode {
    if ($script:DFailTotal -gt 0) { return 1 }
    return 0
}

<# ------------------------------------------------------------ 快照比对 #>
function Write-DManifest {
    <#
      把一个目录写成一份「路径 / 字节 / 修改时间 / sha256」清单。
      目录不存在也写一份（NOT PRESENT），这样前后两份可以逐行比。
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$File,
        [string]$Title = ''
    )
    if ($Title -eq '') { $Title = $Path }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine($Title)
    [void]$sb.AppendLine("ROOT: $Path")
    if (-not (Test-Path -LiteralPath $Path)) {
        [void]$sb.AppendLine('FILES: 0')
        [void]$sb.AppendLine("--- path`tbytes`tmtime`tsha256 ---")
        [void]$sb.AppendLine("NOT PRESENT: $Path")
        [System.IO.File]::WriteAllText($File, $sb.ToString(), $script:DEnc)
        return 0
    }
    $items = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Sort-Object FullName)
    [void]$sb.AppendLine('FILES: ' + $items.Count)
    [void]$sb.AppendLine("--- path`tbytes`tmtime`tsha256 ---")
    foreach ($f in $items) {
        $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
        [void]$sb.AppendLine(("{0}`t{1}`t{2}`t{3}" -f $f.FullName, $f.Length, $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'), $h))
    }
    [System.IO.File]::WriteAllText($File, $sb.ToString(), $script:DEnc)
    return $items.Count
}

function Get-DManifestLines {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return @() }
    if (-not (Test-Path -LiteralPath $Path)) { return @() }
    $items = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Sort-Object FullName)
    $list = New-Object System.Collections.Generic.List[string]
    foreach ($f in $items) {
        $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
        [void]$list.Add(("{0}`t{1}`t{2}`t{3}" -f $f.FullName, $f.Length, $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'), $h))
    }
    return $list.ToArray()
}

function Get-DSnapshotLines {
    <# 读一份快照清单里的数据行（跳过标题与表头）。 #>
    param([string]$File)
    if ([string]::IsNullOrWhiteSpace($File)) { return @() }
    if (-not (Test-Path -LiteralPath $File)) { return @() }
    $t = [System.IO.File]::ReadAllText($File, [System.Text.Encoding]::UTF8)
    $all = @($t -split "`r?`n" | Where-Object { $_.Length -gt 0 })
    $start = 0
    for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i] -like '--- path*') { $start = $i + 1; break } }
    if ($start -ge $all.Count) { return @() }
    return @($all[$start..($all.Count - 1)])
}

function Compare-DManifest {
    <#
      把「动手前的快照」和「现在的目录」逐行比。
      返回 pscustomobject：Before / Now / DiffCount / Sample
      （自己算差集，不用 Compare-Object：它不接受空数组当参数。）
    #>
    param(
        [string]$BeforeFile,
        [string]$Path
    )
    $before = @(Get-DSnapshotLines $BeforeFile)
    $now = @(Get-DManifestLines $Path)
    $beforeSet = @{}
    foreach ($l in $before) { $beforeSet[$l] = $true }
    $nowSet = @{}
    foreach ($l in $now) { $nowSet[$l] = $true }
    $diff = New-Object System.Collections.Generic.List[string]
    foreach ($k in $beforeSet.Keys) { if (-not $nowSet.ContainsKey($k)) { [void]$diff.Add('<= ' + $k) } }
    foreach ($k in $nowSet.Keys) { if (-not $beforeSet.ContainsKey($k)) { [void]$diff.Add('=> ' + $k) } }
    $sample = @()
    for ($i = 0; $i -lt [Math]::Min(10, $diff.Count); $i++) { $sample += $diff[$i] }
    return [pscustomobject]@{
        Before    = $before
        Now       = $now
        DiffCount = $diff.Count
        Sample    = $sample
    }
}

<# ------------------------------------------------------------ 运行时状态 #>
function Get-DListenLines {
    param([int[]]$Ports = @(4747, 4748, 4749, 4757, 4767, 4777))
    $out = New-Object System.Collections.Generic.List[string]
    $conns = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $Ports -contains $_.LocalPort })
    foreach ($c in ($conns | Sort-Object LocalPort)) {
        $pn = ''
        try { $pn = [string](Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).Path } catch { }
        [void]$out.Add(('port=' + $c.LocalPort + '  pid=' + $c.OwningProcess + '  ' + $pn))
    }
    return $out.ToArray()
}

function Get-DListenCount {
    param([int]$Port)
    return @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue).Count
}

function Get-DStudioKey {
    <# 从运行锁里取 key；取不到就是空串。 #>
    param([string]$HomeDir)
    if ([string]::IsNullOrWhiteSpace($HomeDir)) { return '' }
    $rj = Join-Path $HomeDir 'run.json'
    if (-not (Test-Path -LiteralPath $rj)) { return '' }
    try {
        $j = Get-Content -LiteralPath $rj -Raw -Encoding UTF8 | ConvertFrom-Json
        return [string]$j.key
    } catch { return '' }
}

function Get-DProcessList {
    param([string[]]$Names = @('HHAIStudio', 'electron', 'OpenFilm'))
    $out = New-Object System.Collections.Generic.List[string]
    foreach ($n in $Names) {
        foreach ($p in @(Get-Process -Name $n -ErrorAction SilentlyContinue | Sort-Object Id)) {
            $pth = ''
            try { $pth = [string]$p.Path } catch { $pth = '(读取失败)' }
            [void]$out.Add(($n + '  pid=' + $p.Id + '  title=[' + [string]$p.MainWindowTitle + ']  path=' + $pth))
        }
    }
    return $out.ToArray()
}

function Stop-DAppProcesses {
    <# 把 HHAIStudio / electron 进程收掉，返回收掉的数量。 #>
    param([string[]]$Names = @('HHAIStudio', 'electron'))
    $n = 0
    foreach ($name in $Names) {
        foreach ($p in @(Get-Process -Name $name -ErrorAction SilentlyContinue)) {
            try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; $n++ } catch { }
        }
    }
    if ($n -gt 0) { Start-Sleep -Seconds 3 }
    return $n
}

function Set-DState {
    <# 跨脚本的状态（启动时刻、安装目录…），合并写入 .d-state.json。 #>
    param([hashtable]$Data)
    $merged = @{}
    if (Test-Path -LiteralPath $script:DStatePath) {
        try {
            $old = Get-Content -LiteralPath $script:DStatePath -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach ($p in $old.PSObject.Properties) { $merged[$p.Name] = $p.Value }
        } catch { }
    }
    foreach ($k in $Data.Keys) { $merged[$k] = $Data[$k] }
    [System.IO.File]::WriteAllText($script:DStatePath, (($merged | ConvertTo-Json -Depth 6) + "`n"), $script:DEnc)
}

function Get-DState {
    if (-not (Test-Path -LiteralPath $script:DStatePath)) { return @{} }
    try {
        $o = Get-Content -LiteralPath $script:DStatePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $h = @{}
        foreach ($p in $o.PSObject.Properties) { $h[$p.Name] = $p.Value }
        return $h
    } catch { return @{} }
}

function Get-DSnapshotDir {
    param([string]$Dir = '')
    if ($Dir -ne '') { return $Dir }
    return (Join-Path $script:DStage1Dir '.snapshots')
}

function Get-DSnapshotFile {
    <# 快照文件名统一：d-<名字>-<stamp>.tsv #>
    param([string]$Name, [string]$Stamp = 'before', [string]$Dir = '')
    $d = Get-DSnapshotDir $Dir
    if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
    return (Join-Path $d ('d-' + $Name + '-' + $Stamp + '.tsv'))
}
