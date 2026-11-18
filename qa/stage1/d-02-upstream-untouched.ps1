#Requires -Version 5.1
<#
.SYNOPSIS
    D4：上游 OpenFilm 的目录零改动。

.DESCRIPTION
    判两件事：
      1. 正式包启动之后，上游目录里**没有一个文件被写过**（看修改时间）；
      2. 上游目录与「动手前的快照」逐字节一致（看 sha256）。

    查三个上游位置：
      · 上游数据目录   ~\.openfilm
      · 上游程序目录   D:\HAIStudio\OpenFilm
      · 上游 userData  %APPDATA%\OpenFilm

    依赖 d-00 的快照与 d-01 记下的启动时刻；两者缺一，本脚本记 SKIP 并退出 2。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-02-upstream-untouched.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$SnapshotDir = '',
    [string]$Stamp = 'before',
    [string]$UpstreamAppDir = 'D:\HAIStudio\OpenFilm'
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
$snapDir = Get-DSnapshotDir $SnapshotDir
$state = Get-DState
$launchAt = $null
if ($state -and $state.ContainsKey('launchAt') -and [string]$state.launchAt -ne '') {
    $launchAt = [datetime]::ParseExact([string]$state.launchAt, 'yyyy-MM-dd HH:mm:ss.fff', $null)
}

try {
    if ($null -eq $launchAt) {
        Add-DSkip '没有启动时刻（d-01 没跑过或没记下状态），无法判断「启动后有没有被写」'
        Add-DText '   先跑 d-01-install-and-launch.ps1'
    } else {
        Add-DText ('安装版启动时间 = ' + $launchAt.ToString('yyyy-MM-dd HH:mm:ss.fff'))
        Add-DText ''

        # ---- 1. 启动后有没有文件被写过
        Add-DText '── 启动后上游有没有被写 ──'
        $up = Join-Path $env:USERPROFILE '.openfilm'
        $upFiles = @(Get-ChildItem -LiteralPath $up -Recurse -File -Force -ErrorAction SilentlyContinue)
        Add-DText ('  上游数据目录文件数 = ' + $upFiles.Count)
        $touched = @($upFiles | Where-Object { $_.LastWriteTime -gt $launchAt })
        Add-DText ('  启动后被写过的文件数 = ' + $touched.Count)
        foreach ($f in ($touched | Select-Object -First 20)) {
            Add-DText ('    [写过的] ' + $f.FullName + '  ' + $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))
        }
        if ($touched.Count -eq 0) { Add-DPass '启动后上游没有一个文件被写过' }
        else { Add-DFail ('上游被写了 ' + $touched.Count + ' 个文件') }

        # ---- 2. 与动手前的快照逐字节比对
        Add-DText ''
        Add-DText '── 与动手前快照逐字节比对 ──'
        $pairs = @(
            @{ Name = '上游数据目录 ~\.openfilm'; Path = $up;                                     Snap = 'upstream-dot-openfilm' },
            @{ Name = ('上游程序目录 ' + $UpstreamAppDir); Path = $UpstreamAppDir;                  Snap = 'upstream-appdir' },
            @{ Name = '上游 userData %APPDATA%\OpenFilm'; Path = (Join-Path $env:APPDATA 'OpenFilm'); Snap = 'upstream-appdata' }
        )
        foreach ($p in $pairs) {
            $snapFile = Join-Path $snapDir ('d-' + $p.Snap + '-' + $Stamp + '.tsv')
            if (-not (Test-Path -LiteralPath $snapFile)) {
                Add-DSkip ($p.Name + '：没有动手前的快照（' + $snapFile + '），跳过比对')
                continue
            }
            if (-not (Test-Path -LiteralPath $p.Path)) {
                Add-DSkip ($p.Name + '：目录不存在，跳过比对')
                continue
            }
            $cmp = Compare-DManifest -BeforeFile $snapFile -Path $p.Path
            Add-DText ('  ' + $p.Name + ' : 快照 ' + $cmp.Before.Count + ' 行 / 现在 ' + $cmp.Now.Count + ' 行，差异 ' + $cmp.DiffCount + ' 条')
            foreach ($s in $cmp.Sample) { Add-DText ('    ' + $s) }
            if ($cmp.DiffCount -eq 0) { Add-DPass ($p.Name + ' 与动手前快照逐字节一致') }
            else { Add-DFail ($p.Name + ' 与动手前快照不一致（' + $cmp.DiffCount + ' 条）') }
        }

        # ---- 3. 关键文件的现状
        Add-DText ''
        Add-DText '── 上游关键文件现状（只看不改）──'
        foreach ($k in @('key', 'prefs.json', 'studio.json', 'update.json')) {
            $f = Join-Path $up $k
            if (Test-Path -LiteralPath $f) {
                $i = Get-Item -LiteralPath $f
                Add-DText ('    {0,-13} mtime={1} size={2} sha256={3}' -f $k, $i.LastWriteTime.ToString('MM-dd HH:mm:ss'), $i.Length, (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.Substring(0, 16))
            } else {
                Add-DText ('    ' + $k + ' 不存在')
            }
        }
    }
} catch {
    Add-DFail ('脚本异常中断 : ' + [string]$_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    Save-DSection 'd-02-upstream-untouched  ·  D4'
}

exit ([int](Get-DExitCode))
