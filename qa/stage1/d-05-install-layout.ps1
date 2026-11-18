#Requires -Version 5.1
<#
.SYNOPSIS
    D7：装出来的目录长对了 —— 迁移入口五件齐全、诊断入口齐全、行为正确。

.DESCRIPTION
    四段：
      D7-1  迁移五件（tools\migrate\）都在，且与打包源**逐字节一致**
      D7-1b 诊断三件（tools\diagnostics\）都在，且与打包源逐字节一致
            （诊断工具是后来加的，**要下次重建才进包**；还没进包时记 WARN，不算失败）
      D7-2  迁移入口的 --dry-run：退出码 0 + 打印清单 + **零写盘**
      D7-3  受控失败：迁移脚本退出码 7 时，.cmd 的退出码也必须是 7（透传）

    本脚本会跑一次 --dry-run 和一次受控失败，两次都**不得写盘**；
    受控失败用的假脚本放在 qa\stage1\.d-failtest\，跑完删掉。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-05-install-layout.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$InstallDir = '',
    [string]$SetupPath = '',
    [switch]$SkipDryRun
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
if ($InstallDir -eq '') { $InstallDir = Get-DDefaultInstallDir }
if ($SetupPath -eq '') { $SetupPath = Get-DDefaultSetupPath }
$setupAt = $null
if (Test-Path -LiteralPath $SetupPath) { $setupAt = (Get-Item -LiteralPath $SetupPath).LastWriteTime }
$repo = Get-DRepoRoot
$mig = Join-Path $InstallDir 'tools\migrate'
$diag = Join-Path $InstallDir 'tools\diagnostics'
$studioHome = Join-Path $env:USERPROFILE '.hhai-studio'
$iso = Join-Path $PSScriptRoot '.d-failtest'

function Get-DHomeSnap {
    # ~\.hhai-studio 的一份轻量快照（路径|大小|mtime|sha256）
    $m = @{}
    if (-not (Test-Path -LiteralPath $studioHome)) { return $m }
    foreach ($f in @(Get-ChildItem -LiteralPath $studioHome -Recurse -File -Force -ErrorAction SilentlyContinue)) {
        $m[$f.FullName] = ([string]$f.Length) + '|' + $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff') + '|' + (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
    }
    return $m
}

try {
    # ---- D7-1 迁移五件
    Add-DText '── D7-1 迁移五件齐全 + 与打包源逐字节一致 ──'
    $pairs = @(
        @{ Inst = '迁移上游数据.cmd';         Src = (Join-Path $repo 'apps\desktop\migrate\迁移上游数据.cmd') },
        @{ Inst = '迁移上游数据.md';          Src = (Join-Path $repo 'apps\desktop\migrate\迁移上游数据.md') },
        @{ Inst = 'migrate-t1.mjs';          Src = (Join-Path $repo 'apps\desktop\migrate\migrate-t1.mjs') },
        @{ Inst = 'migrate-library.mjs';     Src = (Join-Path $repo 'scripts\migrate-library.mjs') },
        @{ Inst = 'migrate-openfilm-data.mjs'; Src = (Join-Path $repo 'apps\desktop\scripts\migrate-openfilm-data.mjs') }
    )
    $allOk = $true
    foreach ($pair in $pairs) {
        $ip = Join-Path $mig $pair.Inst
        if (-not (Test-Path -LiteralPath $ip)) { Add-DFail ($pair.Inst + ' 缺失'); $allOk = $false; continue }
        if (-not (Test-Path -LiteralPath $pair.Src)) { Add-DWarn ($pair.Inst + ' 打包源不存在，无法比对 : ' + $pair.Src); continue }
        $ih = (Get-FileHash -LiteralPath $ip -Algorithm SHA256).Hash
        $sh = (Get-FileHash -LiteralPath $pair.Src -Algorithm SHA256).Hash
        if ($ih -eq $sh) {
            Add-DPass ($pair.Inst + '  ' + (Get-Item -LiteralPath $ip).Length + ' B  sha256=' + $ih.Substring(0, 16) + '…  与打包源逐字节一致')
        } else {
            # 装出来的就是打包那一刻的源。源比安装包还新，说明包比源旧（源在打包之后又改过）——
            # 那是「包还没重建」，不是「包坏了」。源不比包新却对不上，才是真不一致。
            $srcAt = (Get-Item -LiteralPath $pair.Src).LastWriteTime
            if ($setupAt -and $srcAt -gt $setupAt) {
                Add-DWarn ($pair.Inst + ' 与当前源不一致，但**源文件比安装包还新**（源 ' + $srcAt.ToString('MM-dd HH:mm:ss') + '，包 ' + $setupAt.ToString('MM-dd HH:mm:ss') + '）')
                Add-DText ('         这是「包比源旧」，等下次重建就一致了；不是包坏了。安装=' + $ih.Substring(0, 16) + '  源=' + $sh.Substring(0, 16))
            } else {
                Add-DFail ($pair.Inst + ' 与打包源不一致  安装=' + $ih.Substring(0, 16) + '  源=' + $sh.Substring(0, 16))
                $allOk = $false
            }
        }
    }
    if ($allOk) { Add-DText '  D7-1 结论: 五件齐全且与打包源逐字节一致（或只差「源比包新」这一种）' }

    # ---- D7-1b 诊断三件
    Add-DText ''
    Add-DText '── D7-1b 诊断工具（tools\diagnostics\）──'
    $dpairs = @(
        @{ Inst = '导出诊断信息.cmd';        Src = (Join-Path $repo 'apps\desktop\diagnostics\导出诊断信息.cmd') },
        @{ Inst = '导出诊断信息.md';         Src = (Join-Path $repo 'apps\desktop\diagnostics\导出诊断信息.md') },
        @{ Inst = 'collect-diagnostics.mjs'; Src = (Join-Path $repo 'apps\desktop\diagnostics\collect-diagnostics.mjs') }
    )
    $diagOk = $true
    $diagMissing = 0
    foreach ($pair in $dpairs) {
        $ip = Join-Path $diag $pair.Inst
        if (-not (Test-Path -LiteralPath $ip)) {
            $diagMissing++
            Add-DWarn ($pair.Inst + ' 没装上（诊断工具是后加的，**要下次重建才进包**；不影响本次判定）')
            continue
        }
        if (-not (Test-Path -LiteralPath $pair.Src)) { Add-DWarn ($pair.Inst + ' 打包源不存在，无法比对'); continue }
        $ih = (Get-FileHash -LiteralPath $ip -Algorithm SHA256).Hash
        $sh = (Get-FileHash -LiteralPath $pair.Src -Algorithm SHA256).Hash
        if ($ih -eq $sh) { Add-DPass ($pair.Inst + '  ' + (Get-Item -LiteralPath $ip).Length + ' B  与打包源逐字节一致') }
        else { Add-DWarn ($pair.Inst + ' 与打包源不一致（装的是旧版）'); $diagOk = $false }
    }
    if ($diagMissing -eq 0 -and $diagOk) { Add-DText '  D7-1b 结论: 诊断三件齐全且与打包源一致' }

    # ---- D7-2 --dry-run 零写盘
    Add-DText ''
    if ($SkipDryRun) {
        Add-DSkip '跳过了 --dry-run 零写盘检查（-SkipDryRun）'
    } else {
        Add-DText '── D7-2 迁移入口 --dry-run 零写盘 ──'
        $exe = Join-Path $InstallDir 'HHAIStudio.exe'
        if (-not (Test-Path -LiteralPath $exe)) {
            Add-DFail ('没有可执行文件 : ' + $exe)
        } else {
            $before = Get-DHomeSnap
            Add-DText ('  快照: ~\.hhai-studio 文件数 = ' + @($before.Keys).Count)
            $dryOut = Join-Path $PSScriptRoot '.d-dryrun-out.txt'
            $dryErr = Join-Path $PSScriptRoot '.d-dryrun-err.txt'
            # 这一处是拿 app 当 Node 跑脚本（跟「把 app 当应用启动」互斥），跑完要还原，
            # 不然这个变量会跟着本进程后面的步骤走。
            $oldRunAsNode = $env:ELECTRON_RUN_AS_NODE
            $env:ELECTRON_RUN_AS_NODE = '1'
            try {
                $p2 = Start-Process -FilePath $exe -ArgumentList 'migrate-t1.mjs', '--dry-run' -WorkingDirectory $mig -PassThru -Wait -RedirectStandardOutput $dryOut -RedirectStandardError $dryErr
            } finally {
                $env:ELECTRON_RUN_AS_NODE = $oldRunAsNode
            }
            Add-DText ('  入口脚本 --dry-run 退出码 = ' + $p2.ExitCode)
            if (Test-Path -LiteralPath $dryOut) {
                Add-DText '  --- --dry-run 输出（节选）---'
                foreach ($l in @(Get-Content -LiteralPath $dryOut -Encoding UTF8 -ErrorAction SilentlyContinue | Where-Object { $_ -ne '' } | Select-Object -First 14)) {
                    Add-DText ('    ' + $l)
                }
            }
            $after = Get-DHomeSnap
            $changed = 0
            foreach ($k in $after.Keys) { if (-not $before.ContainsKey($k) -or $before[$k] -ne $after[$k]) { $changed++; Add-DText ('    变化: ' + $k) } }
            foreach ($k in $before.Keys) { if (-not $after.ContainsKey($k)) { $changed++; Add-DText ('    丢失: ' + $k) } }
            Add-DText ('  快照: ~\.hhai-studio 文件数 = ' + @($after.Keys).Count + '   差异 = ' + $changed)
            if ($changed -eq 0 -and $p2.ExitCode -eq 0) { Add-DPass '退出码 0 + 打印清单 + 零写盘' }
            else { Add-DFail ('--dry-run 不通过：退出码=' + $p2.ExitCode + ' 写盘差异=' + $changed) }
        }
    }

    # ---- D7-3 失败分支退出码透传
    Add-DText ''
    Add-DText '── D7-3 失败分支退出码透传（受控失败）──'
    $cmd = Join-Path $mig '迁移上游数据.cmd'
    if (-not (Test-Path -LiteralPath $cmd)) {
        Add-DFail ('找不到 ' + $cmd)
    } else {
        if (Test-Path -LiteralPath $iso) { Remove-Item -LiteralPath $iso -Recurse -Force }
        New-Item -ItemType Directory -Path $iso -Force | Out-Null
        try {
            $emptyIn = Join-Path $iso 'stdin-empty.txt'
            [System.IO.File]::WriteAllText($emptyIn, '', (New-Object System.Text.UTF8Encoding($false)))

            # ---- D7-3a：.cmd 自己的退出码透传（确定性：与迁移脚本内部无关）
            # .cmd 跑的是「自己旁边的 migrate-t1.mjs」，所以换成一个恒定退出 7 的假脚本即可。
            # 零写盘，也不依赖迁移脚本的任何内部行为。
            Add-DText '  (a) .cmd → 调用方：假 migrate-t1.mjs 恒定退出 7'
            $isoA = Join-Path $iso 'a'
            New-Item -ItemType Directory -Path $isoA -Force | Out-Null
            $fake = "console.log('[fake] migrate-t1 always fails with exit code 7');`nprocess.exit(7);`n"
            [System.IO.File]::WriteAllText((Join-Path $isoA 'migrate-t1.mjs'), $fake, (New-Object System.Text.UTF8Encoding($false)))
            Copy-Item -LiteralPath $cmd -Destination (Join-Path $isoA '迁移上游数据.cmd') -Force
            $beforeA = Get-DHomeSnap
            $pa = Start-Process -FilePath $env:ComSpec -ArgumentList @('/c', ('"' + (Join-Path $isoA '迁移上游数据.cmd') + '"')) `
                    -WorkingDirectory $isoA -PassThru -Wait `
                    -RedirectStandardOutput (Join-Path $isoA 'out.txt') -RedirectStandardError (Join-Path $isoA 'err.txt') `
                    -RedirectStandardInput $emptyIn
            Add-DText ('    .cmd 退出码 = ' + $pa.ExitCode + '（期望 7）')
            if ($pa.ExitCode -eq 7) { Add-DPass '退出码 7 从 .cmd 原样透传给调用方' }
            else { Add-DFail ('退出码不是 7 : ' + $pa.ExitCode) }
            $afterA = Get-DHomeSnap
            if (@($afterA.Keys).Count -eq @($beforeA.Keys).Count) { Add-DPass '受控失败没有写盘' }
            else { Add-DFail ('受控失败写盘了（~\.hhai-studio 文件数 ' + @($beforeA.Keys).Count + ' -> ' + @($afterA.Keys).Count + '）') }

            # ---- D7-3b：完整链路（真实的 migrate-t1.mjs + 两个恒定退出 7 的假子脚本）
            # 假子脚本与 migrate-t1.mjs 放在同一目录：它就是从「自己旁边」找这两个脚本的。
            # 输出的第一行必须是 "project would be copied:" —— 那是 migrate-t1 判断「有东西要迁」
            # 的依据；没有它，迁移会认为无事可做，压根不进入 apply 阶段，退出码自然是 0。
            Add-DText '  (b) 完整链路：真实 migrate-t1.mjs + 假子脚本退出 7'
            $isoB = Join-Path $iso 'b'
            New-Item -ItemType Directory -Path $isoB -Force | Out-Null
            foreach ($n in @('migrate-library.mjs', 'migrate-openfilm-data.mjs')) {
                $body = "console.log('project would be copied: fake-film (FAKE script)');`n"
                $body += "console.log('  [FAKE] " + $n + " always fails with exit code 7');`n"
                $body += "process.exit(7);`n"
                [System.IO.File]::WriteAllText((Join-Path $isoB $n), $body, (New-Object System.Text.UTF8Encoding($false)))
            }
            Copy-Item -LiteralPath (Join-Path $mig 'migrate-t1.mjs') -Destination (Join-Path $isoB 'migrate-t1.mjs') -Force
            Copy-Item -LiteralPath $cmd -Destination (Join-Path $isoB '迁移上游数据.cmd') -Force
            $beforeB = Get-DHomeSnap
            # 走 cmd.exe /c：这样 .cmd 里的 pause 读到的是空文件（立刻 EOF），不会卡住；
            # 退出码仍然是 .cmd 自己的退出码。
            # --yes：否则脚本会问「确认执行迁移吗？」，等不到回答会挂住（node 会以 13 退出）。
            # --target <隔离目录>：报告与任何写入都落到隔离目录里，~\.hhai-studio 一个字节都不动。
            $target = Join-Path $isoB 'target'
            $pb = Start-Process -FilePath $env:ComSpec -ArgumentList @('/c', ('"' + (Join-Path $isoB '迁移上游数据.cmd') + '"'), '--yes', '--target', $target) `
                    -WorkingDirectory $isoB -PassThru -Wait `
                    -RedirectStandardOutput (Join-Path $isoB 'out.txt') -RedirectStandardError (Join-Path $isoB 'err.txt') `
                    -RedirectStandardInput $emptyIn
            Add-DText ('    .cmd 退出码 = ' + $pb.ExitCode + '（期望 7）')
            $o3 = ''
            if (Test-Path -LiteralPath (Join-Path $isoB 'out.txt')) { $o3 = [System.IO.File]::ReadAllText((Join-Path $isoB 'out.txt'), [System.Text.Encoding]::UTF8) }
            Add-DText '    --- 失败提示输出（节选）---'
            foreach ($l in @(($o3 -split "`r?`n") | Where-Object { $_ -ne '' } | Select-Object -First 12)) { Add-DText ('      ' + $l) }
            if ($pb.ExitCode -eq 7) { Add-DPass '退出码 7 从迁移脚本一路透传到调用方' }
            else { Add-DFail ('退出码不是 7 : ' + $pb.ExitCode + '（装了 --yes 与 --target；若是 13 说明脚本在等确认）') }
            $afterB = Get-DHomeSnap
            Add-DText ('    受控失败后 ~\.hhai-studio 文件数 = ' + @($afterB.Keys).Count + '（受控失败不得写盘）')
            if (@($afterB.Keys).Count -eq @($beforeB.Keys).Count) { Add-DPass '受控失败没有写盘' }
            else { Add-DFail '受控失败写盘了' }
        } finally {
            if (Test-Path -LiteralPath $iso) { Remove-Item -LiteralPath $iso -Recurse -Force -ErrorAction SilentlyContinue }
        }
    }
} catch {
    Add-DFail ('脚本异常中断 : ' + [string]$_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
    if (Test-Path -LiteralPath $iso) { Remove-Item -LiteralPath $iso -Recurse -Force -ErrorAction SilentlyContinue }
} finally {
    Save-DSection 'd-05-install-layout  ·  D7'
}

exit ([int](Get-DExitCode))
