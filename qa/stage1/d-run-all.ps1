#Requires -Version 5.1
<#
.SYNOPSIS
    D 系列（D1~D7）的编排入口：一次跑完，按顺序，把结果追加到同一份记录文件。

.DESCRIPTION
    顺序（和当初手工跑的那一套一模一样）：
      d-00  前置快照（动手前的世界）
      d-01  安装并启动          → D1 / D2 / D3
      d-02  上游零改动          → D4
      d-03  无更新源            → D5
      d-04  退出后自清理        → D6
      d-05  安装目录与入口      → D7
      d-06  品牌图标取证        → D8（不判 PASS/FAIL，只出证据）
      d-99  后置快照（动完手的世界）

    收尾（无论成功失败都做）：
      · 收掉这次起的 HHAIStudio / electron 进程；
      · 动手前**不存在**安装目录的 → 卸载并清干净（恢复机器原状）；
      · 动手前就装着的 → 只停进程，**不卸载**（别把用户自己的安装删了）。

    每一步都是独立的子进程，失败不会连累后面几步（记录里都能看到）。

.PARAMETER Record
    记录文件。所有步骤的结果都追加到这一份。默认 qa\stage1\d-record.txt。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-run-all.ps1
    powershell -ExecutionPolicy Bypass -File .\d-run-all.ps1 -Record D:\HHAiStudio\qa\stage1\d-record.txt -SkipInstall
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$SetupPath = '',
    [string]$InstallDir = '',
    [string]$SnapshotDir = '',
    [string]$UpstreamAppDir = 'D:\HAIStudio\OpenFilm',
    [int]$StudioPort = 4748,
    [int]$DevPort = 4757,
    [switch]$SkipInstall,
    [switch]$SkipD7
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
if ($SetupPath -eq '') { $SetupPath = Get-DDefaultSetupPath }
if ($InstallDir -eq '') { $InstallDir = Get-DDefaultInstallDir }
$snapDir = Get-DSnapshotDir $SnapshotDir
$ps = Join-Path $PSHOME 'powershell.exe'
if (-not (Test-Path -LiteralPath $ps)) { $ps = 'powershell.exe' }

$results = New-Object System.Collections.Generic.List[object]
$fail = 0

function Invoke-DStep {
    param(
        [string]$Name,
        [string]$Script,
        [string[]]$StepArgs = @()
    )
    Add-DText ''
    Add-DText ('▶ ' + $Name + '  (' + [System.IO.Path]::GetFileName($Script) + ')')
    $full = Join-Path $PSScriptRoot $Script
    if (-not (Test-Path -LiteralPath $full)) {
        Add-DFail ($Name + '：脚本不存在 ' + $full)
        $script:results.Add([pscustomobject]@{ Name = $Name; Code = 2 })
        return
    }
    $all = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $full, '-Record', $script:DRecordPath) + $StepArgs
    & $ps @all
    $code = $LASTEXITCODE
    if ($null -eq $code) { $code = 2; Add-DText '  [WARN] 子进程没给出退出码' }
    $script:results.Add([pscustomobject]@{ Name = $Name; Code = [int]$code })
    if ($code -eq 0) { Add-DPass ($Name + ' 通过') } else { Add-DFail ($Name + ' 退出码 ' + $code) }
}

try {
    Add-DText ('D 系列编排开始 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
    Add-DText ('记录文件 : ' + $script:DRecordPath)
    Add-DText ('安装包   : ' + $SetupPath)
    Add-DText ('安装目录 : ' + $InstallDir)
    Add-DText ('说明     : 这一轮会真的装一次包、真的写注册表；收尾会恢复原状。')

    # ---- 0. 前置快照
    Invoke-DStep -Name '前置快照' -Script 'd-00-snapshot.ps1' -StepArgs @('-Stamp', 'before', '-SnapshotDir', $snapDir, '-UpstreamAppDir', $UpstreamAppDir, '-InstallDir', $InstallDir)

    # ---- 1. 安装并启动（D1/D2/D3）
    $a1 = @('-SetupPath', $SetupPath, '-InstallDir', $InstallDir, '-StudioPort', [string]$StudioPort)
    if ($SkipInstall) { $a1 += '-SkipInstall' }
    Invoke-DStep -Name '安装并启动（D1/D2/D3）' -Script 'd-01-install-and-launch.ps1' -StepArgs $a1

    # ---- 2~4. D4 / D5 / D6
    Invoke-DStep -Name '上游零改动（D4）' -Script 'd-02-upstream-untouched.ps1' -StepArgs @('-SnapshotDir', $snapDir, '-Stamp', 'before', '-UpstreamAppDir', $UpstreamAppDir)
    Invoke-DStep -Name '无更新源（D5）' -Script 'd-03-no-update-feed.ps1' -StepArgs @('-SnapshotDir', $snapDir, '-Stamp', 'before', '-InstallDir', $InstallDir, '-StudioPort', [string]$StudioPort)
    Invoke-DStep -Name '退出后自清理（D6）' -Script 'd-04-exit-cleanup.ps1' -StepArgs @('-StudioPort', [string]$StudioPort, '-DevPort', [string]$DevPort)

    # ---- 5~6. D7 与取证
    if ($SkipD7) {
        Add-DText ''
        Add-DText '▶ 跳过了 D7（-SkipD7）'
        $results.Add([pscustomobject]@{ Name = '安装目录与入口（D7）'; Code = 0 })
    } else {
        Invoke-DStep -Name '安装目录与入口（D7）' -Script 'd-05-install-layout.ps1' -StepArgs @('-InstallDir', $InstallDir, '-SetupPath', $SetupPath)
    }
    Invoke-DStep -Name '品牌图标取证' -Script 'd-06-brand-evidence.ps1' -StepArgs @('-InstallDir', $InstallDir)

    # ---- 7. 后置快照
    Invoke-DStep -Name '后置快照' -Script 'd-99-snapshot-after.ps1' -StepArgs @('-SnapshotDir', $snapDir, '-UpstreamAppDir', $UpstreamAppDir, '-InstallDir', $InstallDir)
} catch {
    Add-DFail ('编排脚本异常 : ' + [string]$_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    # ---- 收尾：恢复机器原状
    Add-DText ''
    Add-DText '── 收尾 ──'
    $n = Stop-DAppProcesses @('HHAIStudio')
    Add-DText ('  收掉 HHAIStudio 进程 : ' + $n + ' 个')
    if ($n -eq 0) { Add-DPass '没有残留的 HHAIStudio 进程' } else { Add-DPass ('已收掉 ' + $n + ' 个 HHAIStudio 进程') }

    $state = Get-DState
    $existed = $false
    if ($state -and $state.ContainsKey('installDirExistedBefore')) { $existed = [bool]$state.installDirExistedBefore }
    if ($existed) {
        Add-DPass ('动手前这台机器就装过 HHAIStudio（' + $InstallDir + '）：只停进程，**不卸载**，不动用户自己的安装')
    } else {
        $un = Join-Path $InstallDir 'Uninstall HHAIStudio.exe'
        if (Test-Path -LiteralPath $un) {
            try {
                Add-DText '  静默卸载（/S）…'
                $u = Start-Process -FilePath $un -ArgumentList '/S' -PassThru
                $u.WaitForExit(300000) | Out-Null
                Add-DText ('  卸载器退出码 = ' + $u.ExitCode)
                Start-Sleep -Seconds 5
            } catch {
                Add-DWarn ('卸载失败 : ' + [string]$_.Exception.Message)
            }
        } else {
            Add-DWarn ('没找到卸载器 : ' + $un)
        }
        if (Test-Path -LiteralPath $InstallDir) {
            # 卸载器刚退出时目录还被占着（它自己的句柄，或停在那个目录里的资源管理器）。
            # 删不掉不是失败：重试几次，实在删不掉就如实记下来 —— 目录留着不影响别的步骤。
            $gone = $false
            $why = ''
            for ($i = 1; $i -le 10; $i++) {
                try {
                    Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction Stop
                    $gone = $true
                    break
                } catch {
                    $why = [string]$_.Exception.Message
                    Start-Sleep -Seconds 2
                }
            }
            if ($gone) { Add-DPass ('清掉了残留的安装目录 : ' + $InstallDir) }
            else { Add-DWarn ('安装目录没清干净（重试 10 次仍失败）：' + $why + '  目录留在 ' + $InstallDir) }
        } else {
            Add-DPass '安装目录已经没了（卸载干净）'
        }
    }

    # ---- 汇总
    Add-DText ''
    Add-DText '── 本轮汇总 ──'
    $fail = 0
    foreach ($r in $results) {
        $mark = '通过'
        if ($r.Code -ne 0) { $mark = '失败(退出码 ' + $r.Code + ')'; $fail++ }
        Add-DText ('  ' + $r.Name.PadRight(28) + $mark)
    }
    Add-DText ('  合计 : ' + $results.Count + ' 步，失败 ' + $fail + ' 步')
    Save-DSection 'd-run-all  ·  D1~D7 编排'
}

if ($fail -gt 0) { exit 1 }
exit ([int](Get-DExitCode))
