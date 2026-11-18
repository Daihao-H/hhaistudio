#Requires -Version 5.1
<#
.SYNOPSIS
    D6：正常退出后，进程、端口、运行锁都自己收干净；dev 不受影响。

.DESCRIPTION
    做法：给主窗口发一条 WM_CLOSE（像点右上角的叉），然后看：
      · HHAIStudio 进程有没有全部退出
      · 4748 / 4749 有没有释放
      · ~\.hhai-studio\run.json 有没有被应用自己清掉
      · 同一个 dev 实例（4757）还在不在、pid 有没有变

    如果应用没有自己退，脚本会把进程收掉（收尾必须干净）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-04-exit-cleanup.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [int]$StudioPort = 4748,
    [int]$DevPort = 4757,
    [int]$WaitSec = 30
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
$studioHome = Join-Path $env:USERPROFILE '.hhai-studio'
$rj = Join-Path $studioHome 'run.json'

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class DClose {
  [DllImport("user32.dll")] public static extern IntPtr PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
'@

try {
    # ---- 0. 关闭前
    Add-DText '── 关闭前 ──'
    $before = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue)
    Add-DText ('  HHAIStudio 进程数 = ' + $before.Count)
    $devBefore = @(Get-NetTCPConnection -State Listen -LocalPort $DevPort -ErrorAction SilentlyContinue)
    Add-DText ('  dev ' + $DevPort + ' LISTEN pid = ' + $(if ($devBefore.Count -gt 0) { [string]$devBefore[0].OwningProcess } else { '(无)' }))
    Add-DText ('  run.json 存在 = ' + [string](Test-Path -LiteralPath $rj))

    # ---- 1. 发 WM_CLOSE
    Add-DText ''
    Add-DText '── 向主窗口发 WM_CLOSE ──'
    $proc = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) | Select-Object -First 1
    if ($proc) {
        Add-DText ('  closing window pid=' + $proc.Id + ' title=[' + $proc.MainWindowTitle + ']')
        [void][DClose]::PostMessage($proc.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
    } else {
        Add-DFail '找不到主窗口（应用可能没起来）'
    }

    $gone = $false
    for ($i = 1; $i -le $WaitSec; $i++) {
        Start-Sleep -Seconds 1
        if (@(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue).Count -eq 0) {
            $gone = $true
            Add-DText ('  等待 ' + $i + ' 秒后进程全部退出')
            break
        }
    }

    # ---- 2. 退出后状态
    Add-DText ''
    Add-DText '── 退出后状态 ──'
    $left = @(Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue)
    Add-DText ('  剩余 HHAIStudio 进程数 = ' + $left.Count)
    if ($left.Count -eq 0) { Add-DPass '全部进程已退出（应用自己退的）' }
    else {
        foreach ($x in $left) { Add-DText ('    pid=' + $x.Id) }
        Add-DFail ('还有 ' + $left.Count + ' 个进程没退（应用没能自己收干净）')
        Add-DText '  （收尾）把它们收掉，保证后续步骤的基线干净'
        [void](Stop-DAppProcesses @('HHAIStudio'))
        Add-DText '  已强制收掉'
    }

    # ---- 3. 端口
    Add-DText ''
    Add-DText '── 端口 ──'
    foreach ($l in (Get-DListenLines)) { Add-DText ('  ' + $l) }
    foreach ($port in @($StudioPort, 4749)) {
        $n = Get-DListenCount $port
        if ($n -eq 0) { Add-DPass ($port.ToString() + ' 已释放') } else { Add-DFail ($port.ToString() + ' 仍在监听') }
    }
    $n4747 = Get-DListenCount 4747
    Add-DText ('  4747 LISTEN 数 = ' + $n4747 + '（应为 0）')

    # ---- 4. 运行锁自清理
    Add-DText ''
    Add-DText '── 运行锁自清理 ──'
    $exists = Test-Path -LiteralPath $rj
    Add-DText ('  ~\.hhai-studio\run.json 仍存在 = ' + [string]$exists)
    if (-not $exists) { Add-DPass 'run.json 被应用自清理' } else { Add-DFail 'run.json 残留' }

    # ---- 5. dev 不受影响
    Add-DText ''
    Add-DText ('── dev (' + $DevPort + ') 不受影响 ──')
    $devAfter = @(Get-NetTCPConnection -State Listen -LocalPort $DevPort -ErrorAction SilentlyContinue)
    if ($devAfter.Count -gt 0) {
        $pidNow = [string]$devAfter[0].OwningProcess
        Add-DText ('  dev ' + $DevPort + ' 仍 LISTEN，pid = ' + $pidNow)
        if ($devBefore.Count -gt 0 -and [string]$devBefore[0].OwningProcess -eq $pidNow) { Add-DPass 'dev 进程与端口未受影响（同一个 pid）' }
        else { Add-DWarn 'dev 端口还在，但 pid 变了' }
    } elseif ($devBefore.Count -gt 0) {
        Add-DFail ('dev ' + $DevPort + ' 不在了（不该被这次退出带走）')
    } else {
        Add-DSkip ('本来就没有 dev 实例在 ' + $DevPort + ' 上跑')
    }
    foreach ($x in @(Get-Process -Name 'electron' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })) {
        Add-DText ('  dev 窗口仍在: pid=' + $x.Id + ' title=[' + $x.MainWindowTitle + ']')
    }

    # ---- 6. 退出动作也不能碰上游
    Add-DText ''
    Add-DText '── 上游再核对（退出动作也不能碰上游）──'
    $up = Join-Path $env:USERPROFILE '.openfilm'
    $upFiles = @(Get-ChildItem -LiteralPath $up -Recurse -File -Force -ErrorAction SilentlyContinue)
    Add-DText ('  上游文件数 = ' + $upFiles.Count)
} catch {
    Add-DFail ('脚本异常中断 : ' + [string]$_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    Save-DSection 'd-04-exit-cleanup  ·  D6'
}

exit ([int](Get-DExitCode))
