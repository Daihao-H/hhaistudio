#Requires -Version 5.1
<#
.SYNOPSIS
    连跑三轮 qa\run-all.ps1，验证「可重复执行」，并把三轮结果汇成一张表。

.DESCRIPTION
    单跑一次通过不代表稳。这一条专门验证 run-all 能连着跑三遍：
      · 每轮之间确认没有残留的 dev 进程、端口是空的；
      · 每轮的退出码、耗时、端口释放情况都记下来；
      · 三轮都过（退出码 0 + 端口释放）才算通过。

    每轮自己写一份带时间戳的记录：qa\stage1\.last-run-<yyyyMMdd-HHmmss>.txt
    （run-all 自己写的，UTF-8 无 BOM + 纯 LF）。本脚本另写一份汇总：
    qa\stage1\.last-3-rounds.txt（同格式）。

    刻意不设参数：这个脚本的活就是「三轮」，要改轮数/端口用环境变量，
    这样不会有 -File 传参绑定的坑：
        $env:HHAI_R3_ROUNDS = '5';  $env:HHAI_R3_PORT = '4757'

    用调用运算符而不是 Start-Process 启动 run-all：调用运算符直接走 CreateProcess，
    不建 ProcessStartInfo，也就不会被「环境变量大小写重名」顶掉（见 qa\lib\env-repair.ps1）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\run-3-rounds.ps1
#>
$ErrorActionPreference = 'Stop'

$Rounds = 3
if ($env:HHAI_R3_ROUNDS -and ($env:HHAI_R3_ROUNDS -as [int])) { $Rounds = [int]$env:HHAI_R3_ROUNDS }
$StudioPort = 4757
if ($env:HHAI_R3_PORT -and ($env:HHAI_R3_PORT -as [int])) { $StudioPort = [int]$env:HHAI_R3_PORT }

$RepoRoot = Split-Path $PSScriptRoot -Parent
$Stage1 = Join-Path $RepoRoot 'qa\stage1'
$RunAll = Join-Path $RepoRoot 'qa\run-all.ps1'
$SummaryPath = Join-Path $Stage1 '.last-3-rounds.txt'
$Enc = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path -LiteralPath $RunAll)) { throw ('找不到 ' + $RunAll) }

$lines = New-Object System.Collections.Generic.List[string]
function L([string]$t = '') {
    # 显式用 LF 收尾：AppendLine 会按系统的 CRLF 收尾，而记录文件要求纯 LF
    [void]$lines.Add((($t -replace "`r`n", "`n") + "`n"))
}

L ('HHAIStudio run-all 连跑 ' + $Rounds + ' 轮')
L ('=' * 74)
L ('  开始时间 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
L ('  run-all  : ' + $RunAll)
L ('  汇总文件 : ' + $SummaryPath)
L ''

$rows = New-Object System.Collections.Generic.List[object]

for ($round = 1; $round -le $Rounds; $round++) {
    # 轮次之间先自检：上一轮该收干净了
    $pre = @(Get-NetTCPConnection -State Listen -LocalPort $StudioPort -ErrorAction SilentlyContinue)
    $preProc = @(Get-Process -Name 'electron' -ErrorAction SilentlyContinue |
                 Where-Object { try { $_.Path -like '*node_modules\electron*' -or $_.Path -like ($RepoRoot + '*') } catch { $false } })
    L ('──────────────────────────────────────────────────────────────')
    L ('第 ' + $round + ' 轮  开始 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
    L ('  轮前 ' + $StudioPort + ' 监听数 = ' + $pre.Count + '   残留 electron 进程 = ' + $preProc.Count)

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    & (Join-Path $PSHOME 'powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $RunAll
    $code = $LASTEXITCODE
    $sw.Stop()

    # 端口释放单独复核一次（run-all 自己的收尾在 finally 里已经做过）
    $released = $false
    for ($i = 1; $i -le 30; $i++) {
        if (@(Get-NetTCPConnection -State Listen -LocalPort $StudioPort -ErrorAction SilentlyContinue).Count -eq 0) { $released = $true; break }
        Start-Sleep -Seconds 1
    }
    $allPorts = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
                  Where-Object { $_.LocalPort -in 4747, 4748, 4749, 4757, 4767, 4777 })

    L ('  退出码 = ' + $code + '   耗时 = ' + [math]::Round($sw.Elapsed.TotalSeconds, 1) + ' 秒')
    L ('  端口 ' + $StudioPort + ' 释放 = ' + $released + '   残留监听 = ' + $(if ($allPorts.Count -eq 0) { '无' } else { (($allPorts | ForEach-Object { $_.LocalPort }) -join ',') }))
    L ('  第 ' + $round + ' 轮  结束 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
    L ''

    [void]$rows.Add([pscustomobject]@{
        Round = $round; Code = $code; Sec = [math]::Round($sw.Elapsed.TotalSeconds, 1)
        Released = $released; PortsLeft = (($allPorts | ForEach-Object { $_.LocalPort }) -join ',')
    })
}

$bad = @($rows | Where-Object { $_.Code -ne 0 -or -not $_.Released })
L ('──────────────────────────────────────────────────────────────')
L ('汇总')
foreach ($r in $rows) {
    L ('  第 ' + $r.Round + ' 轮 : 退出码=' + $r.Code + '  耗时=' + $r.Sec + 's  端口释放=' + $r.Released + '  残留端口=[' + $r.PortsLeft + ']')
}
L ('  合计 : ' + $rows.Count + ' 轮，不合格 ' + $bad.Count + ' 轮')
L ('  结束时间 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
L ('  结论 : ' + $(if ($bad.Count -eq 0) { 'PASS' } else { 'FAIL' }))

[System.IO.File]::WriteAllText($SummaryPath, ($lines -join ''), $Enc)
Write-Output ('汇总写入 : ' + $SummaryPath)
Write-Output ('结论: ' + $(if ($bad.Count -eq 0) { 'PASS' } else { 'FAIL' }))
if ($bad.Count -gt 0) { exit 1 }
exit 0
