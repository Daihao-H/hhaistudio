#Requires -Version 5.1
<#
.SYNOPSIS
    D 系列的前置快照：把「动手之前」的世界记下来。

.DESCRIPTION
    这是 D1~D7 的第一站。后面每个脚本拿它当基准，判断「我们有没有动了不该动的东西」。

    快照内容（全部只读，不写、不删任何被快照对象）：
      · 注册表 Uninstall 项（HKCU / HKLM / WOW6432Node）
      · 上游数据目录   ~\.openfilm
      · 上游程序目录   D:\HAIStudio\OpenFilm
      · 上游 userData  %APPDATA%\OpenFilm
      · HHAIStudio 自己的数据目录 ~\.hhai-studio
      · 安装目录、%LOCALAPPDATA%\Programs、开始菜单
      · 端口占用与进程列表

    快照落在 qa\stage1\.snapshots\d-<名字>-<stamp>.tsv。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-00-snapshot.ps1
    powershell -ExecutionPolicy Bypass -File .\d-00-snapshot.ps1 -Stamp before -Record D:\HHAiStudio\qa\stage1\d-record.txt
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$Stamp = 'before',
    [string]$SnapshotDir = '',
    [string]$UpstreamAppDir = 'D:\HAIStudio\OpenFilm',
    [string]$InstallDir = '',
    [string]$Title = '',
    [switch]$SkipState
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
if ($InstallDir -eq '') { $InstallDir = Get-DDefaultInstallDir }
if ($Title -eq '') { $Title = 'd-00-snapshot' }
$snapDir = Get-DSnapshotDir $SnapshotDir

try {
    Add-DText ('快照时刻 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'))
    Add-DText ('机器       : ' + $env:COMPUTERNAME + '   用户 : ' + $env:USERNAME)
    Add-DText ('安装目录   : ' + $InstallDir)
    Add-DText ('上游程序目录: ' + $UpstreamAppDir)
    Add-DText ''

    # 1) 注册表 Uninstall 项
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine('REGISTRY Uninstall snapshot')
    foreach ($root in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
                        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
                        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {
        [void]$sb.AppendLine("=== $root ===")
        if (Test-Path $root) {
            Get-ChildItem $root -ErrorAction SilentlyContinue | Sort-Object PSChildName | ForEach-Object {
                $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
                [void]$sb.AppendLine(("{0}`t{1}`t{2}`t{3}" -f $_.PSChildName, $p.DisplayName, $p.DisplayVersion, $p.UninstallString))
            }
        }
    }
    $regFile = Get-DSnapshotFile 'registry-uninstall' $Stamp $snapDir
    [System.IO.File]::WriteAllText($regFile, $sb.ToString(), $script:DEnc)
    Add-DPass ('注册表 Uninstall 快照 -> ' + $regFile)

    # 2~5) 目录清单
    $targets = @(
        @{ Name = 'upstream-dot-openfilm'; Path = (Join-Path $env:USERPROFILE '.openfilm'); Title = 'UPSTREAM DATA ~/.openfilm' },
        @{ Name = 'upstream-appdir';       Path = $UpstreamAppDir;                               Title = ('UPSTREAM APP DIR ' + $UpstreamAppDir) },
        @{ Name = 'upstream-appdata';      Path = (Join-Path $env:APPDATA 'OpenFilm');          Title = 'UPSTREAM USERDATA %APPDATA%\OpenFilm' },
        @{ Name = 'hhai-home';             Path = (Join-Path $env:USERPROFILE '.hhai-studio');  Title = 'HHAISTUDIO HOME ~/.hhai-studio' },
        @{ Name = 'install-dir';           Path = $InstallDir;                                   Title = ('INSTALL DIR ' + $InstallDir) }
    )
    foreach ($t in $targets) {
        $f = Get-DSnapshotFile $t.Name $Stamp $snapDir
        $n = Write-DManifest -Path $t.Path -File $f -Title $t.Title
        $exists = Test-Path -LiteralPath $t.Path
        if ($exists) { Add-DPass ('目录快照 ' + $t.Name + '：' + $n + ' 个文件 -> ' + $f) }
        else { Add-DPass ('目录快照 ' + $t.Name + '：目录不存在（已记为 NOT PRESENT）-> ' + $f) }
    }

    # 6) Programs 目录与开始菜单
    $programsTxt = Join-Path $snapDir ('d-programs-dir-' + $Stamp + '.txt')
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($d in @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -ErrorAction SilentlyContinue | Sort-Object Name)) {
        [void]$lines.Add(($d.Name + "`t" + $d.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')))
    }
    [System.IO.File]::WriteAllText($programsTxt, (($lines -join "`n") + "`n"), $script:DEnc)
    Add-DPass ('Programs 目录清单 -> ' + $programsTxt)

    $startTxt = Join-Path $snapDir ('d-startmenu-' + $Stamp + '.txt')
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($d in @(Get-ChildItem (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') -Recurse -ErrorAction SilentlyContinue | Sort-Object FullName)) {
        [void]$lines.Add([string]$d.FullName)
    }
    [System.IO.File]::WriteAllText($startTxt, (($lines -join "`n") + "`n"), $script:DEnc)
    Add-DPass ('开始菜单清单 -> ' + $startTxt)

    # 7) 端口与进程
    $portsTxt = Join-Path $snapDir ('d-ports-' + $Stamp + '.txt')
    [System.IO.File]::WriteAllText($portsTxt, (((Get-DListenLines) -join "`n") + "`n"), $script:DEnc)
    $procsTxt = Join-Path $snapDir ('d-procs-' + $Stamp + '.txt')
    [System.IO.File]::WriteAllText($procsTxt, (((Get-DProcessList) -join "`n") + "`n"), $script:DEnc)
    Add-DPass ('端口 / 进程快照 -> ' + $portsTxt + ' , ' + $procsTxt)

    # 跨脚本状态：安装目录在动手前是否存在（决定收尾时要不要卸载）
    $existed = Test-Path -LiteralPath $InstallDir
    if (-not $SkipState) {
        Set-DState @{ installDir = $InstallDir; installDirExistedBefore = $existed; snapshotStamp = $Stamp; snapshotDir = $snapDir }
        if ($existed) {
            Add-DWarn ('安装目录在动手前就存在：' + $InstallDir + '（收尾时只停进程，不卸载）')
        } else {
            Add-DPass ('动手前安装目录不存在：' + $InstallDir + '（收尾时会卸载并清干净）')
        }
    } else {
        Add-DText ('（收尾快照，不改跨脚本状态）安装目录现在存在 = ' + [string]$existed)
    }

    Add-DText ''
    Add-DText ('快照目录 : ' + $snapDir)
    Add-DText ('记录文件 : ' + $script:DRecordPath)
} catch {
    Add-DFail ('快照过程异常 : ' + $_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    Save-DSection ($Title + '  ·  ' + $Stamp)
}

exit ([int](Get-DExitCode))
