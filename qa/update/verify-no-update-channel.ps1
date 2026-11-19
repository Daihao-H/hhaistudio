#Requires -Version 5.1
<#
.SYNOPSIS
    运行时通道门禁（0.5.0 新口径）：自有 CUDA 按需下载 + 自动更新，且安装包不再内置 CUDA。

.DESCRIPTION
    需求《CUDA 按需下载与自动更新》替代了 2026-11-18 的「人工分发、无更新通道」决定。本门禁判六件事：

      A 无旧通道回流：apps\desktop\src 下没有 electron-updater / autoUpdater / nativeUpdater，
        也没有 P0-3 的 updates.mjs / update-*.mjs；构建脚本（release.mjs、
        build-windows-release.ps1）里没有 Windows 签名分支。
      B 地址集中：地址只出现在 src\runtime\config.mjs（LAN/线上两套 base、两清单 URL）；
        其余业务源码不出现 http(s) 地址字面量（豁免清单可登记）。
      C 接线完整：main.mjs 创建 runtime manager 并注册 IPC；preload.cjs 暴露 runtime；
        runtime\manager.mjs 存在且含 CUDA/更新状态机。
      D 包体不含 CUDA：release.mjs 的引擎白名单没有 ggml-cuda/cudart/cublas/cublasLt/cufft；
        可扫的产物目录里没有这些文件。
      E 清单合法：local_cdn_root\manifest.json 与 update\update-manifest.json 字段齐全；
        与 config.mjs 的两条清单路径一致。
      F 更新语义：runtime\updater.mjs 用 versionCode 比较、支持 forceUpdate；没有 electron-updater。

    怎么跑：
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\update\verify-no-update-channel.ps1
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\update\verify-no-update-channel.ps1 -SkipProduct
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\update\verify-no-update-channel.ps1 -Product D:\some\dir

    退出码：全过 = 0；有不过 = 1；用法 / 配置错 = 2。

.NOTES
    文件名沿用（历史入口不变），判定口径已改为「自有更新通道 + CUDA 按需下载」。
    记录文件：qa\update\.last-run-<yyyyMMdd-HHmmss>.txt（UTF-8 无 BOM + 纯 LF）。本门禁只读。
#>
[CmdletBinding()]
param(
    [string]$Root = 'D:\HHAiStudio',
    [string]$Product = '',
    [switch]$SkipProduct
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$DesktopSrc = Join-Path $Root 'apps\desktop\src'
$RuntimeSrc = Join-Path $DesktopSrc 'runtime'
$Preload = Join-Path $DesktopSrc 'preload.cjs'
$MainFile = Join-Path $DesktopSrc 'main.mjs'
$ReleaseScript = Join-Path $Root 'apps\desktop\scripts\release.mjs'
$ConfigFile = Join-Path $RuntimeSrc 'config.mjs'
$UpdaterFile = Join-Path $RuntimeSrc 'updater.mjs'
$CudaManifest = Join-Path $Root 'local_cdn_root\manifest.json'
$UpdateManifest = Join-Path $Root 'local_cdn_root\update\update-manifest.json'
$OutDir = Join-Path $Root 'apps\desktop\.release\win-x64\out'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'

foreach ($required in @($DesktopSrc, $RuntimeSrc, $Preload, $MainFile, $ReleaseScript, $ConfigFile, $UpdaterFile)) {
    if (-not (Test-Path -LiteralPath $required)) {
        Write-Host "[用法错] 缺少运行时通道文件：$required" -ForegroundColor Red
        exit 2
    }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$groups = New-Object System.Collections.Generic.List[object]
$failCount = 0
$skipCount = 0
$exemptCount = 0

function Add-Result {
    param([string]$Group, [string]$Mark, [string]$Title, [string]$Detail = '', [object[]]$Hits = @())
    $all = @($Hits | Where-Object { $null -ne $_ })
    $real = @($all | Where-Object { -not $_.Exempt })
    $exempted = @($all | Where-Object { $_.Exempt })
    if ($Mark -eq '不过' -and $real.Count -eq 0 -and $exempted.Count -gt 0) { $Mark = '通过' }
    [void]$script:groups.Add([pscustomobject]@{ Group = $Group; Mark = $Mark; Title = $Title; Detail = $Detail; Hits = $real; Exempted = $exempted })
    if ($Mark -eq '不过') { $script:failCount++ }
    if ($Mark -eq 'SKIP') { $script:skipCount++ }
    $script:exemptCount += $exempted.Count
}

$exemptions = @()
$ExemptFile = Join-Path $Root 'qa\update\update-channel-exemptions.json'
if (Test-Path -LiteralPath $ExemptFile) {
    try {
        $ej = Get-Content -LiteralPath $ExemptFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($ej.exemptions) { $exemptions = @($ej.exemptions) }
    } catch {
        Write-Host "[用法错] 豁免文件不是合法 JSON：$ExemptFile" -ForegroundColor Red
        exit 2
    }
}
function Test-Exempt {
    param([string]$RelFile, [string]$Text)
    $today = (Get-Date).Date
    foreach ($ex in $exemptions) {
        if (-not $ex) { continue }
        $exp = $null
        if ($ex.expires) { try { $exp = ([datetime]::Parse([string]$ex.expires)).Date } catch { $exp = $today } }
        if ($exp -and $exp -lt $today) { continue }
        if ($ex.file -and ($RelFile -notlike [string]$ex.file)) { continue }
        if ($ex.pattern -and ($Text -notmatch [string]$ex.pattern)) { continue }
        return $ex
    }
    return $null
}
function Get-RelPath {
    param([string]$Path, [string]$Base)
    $b = [System.IO.Path]::GetFullPath($Base).TrimEnd('\')
    $p = [System.IO.Path]::GetFullPath($Path)
    if ($p.StartsWith($b)) { return $p.Substring($b.Length + 1).Replace('\', '/') }
    return $p
}
function Find-RuleHits {
    param([string[]]$Files, [hashtable]$Rules)
    $hits = New-Object System.Collections.Generic.List[object]
    foreach ($f in $Files) {
        if (-not (Test-Path -LiteralPath $f)) { continue }
        $rel = Get-RelPath -Path $f -Base $Root
        $lines = [System.IO.File]::ReadAllText($f, [System.Text.Encoding]::UTF8) -split "`n"
        $lineNo = 0
        foreach ($line in $lines) {
            $lineNo++
            $trim = $line.Trim()
            if ($trim.StartsWith('//') -or $trim.StartsWith('*') -or $trim.StartsWith('/*') -or $trim.StartsWith('<!--')) { continue }
            foreach ($rule in $Rules.Keys) {
                if ($line -match $Rules[$rule]) {
                    $ex = Test-Exempt -RelFile $rel -Text $trim
                    [void]$hits.Add([pscustomobject]@{ File = $f; Line = $lineNo; Text = $trim; Rule = $rule; Exempt = $(if ($ex) { [string]$ex.reason } else { '' }) })
                }
            }
        }
    }
    return ,$hits.ToArray()
}

$srcFiles = @(Get-ChildItem -LiteralPath $DesktopSrc -Recurse -File -Force -ErrorAction SilentlyContinue |
    Where-Object { ($_.Extension -eq '.mjs' -or $_.Extension -eq '.cjs') -and $_.Name -notlike '*.test.mjs' } |
    ForEach-Object { $_.FullName })

# A 旧通道不得回流
$legacy = @(Get-ChildItem -LiteralPath $DesktopSrc -File -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'updates.mjs' -or ($_.Name -like 'update-*.mjs') })
$aHits = New-Object System.Collections.Generic.List[object]
foreach ($f in $legacy) {
    [void]$aHits.Add([pscustomobject]@{ File = $f.FullName; Line = 1; Text = $f.Name; Rule = '旧更新模块回流'; Exempt = '' })
}
$electron = Find-RuleHits -Files $srcFiles -Rules @{
    'electron-updater' = 'electron-updater'
    'autoUpdater'      = '\bautoUpdater\b'
    'nativeUpdater'    = '\bnativeUpdater\b'
}
foreach ($h in $electron) { [void]$aHits.Add($h) }

# A2 Windows 签名分支不得回流（0.5.0 决定：本产品从不签名）
$signFiles = @(
    $ReleaseScript,
    (Join-Path $Root 'apps\desktop\scripts\build-windows-release.ps1')
)
foreach ($f in $signFiles) {
    if (-not (Test-Path -LiteralPath $f)) { continue }
    $lineNo = 0
    foreach ($line in ([System.IO.File]::ReadAllText($f, [System.Text.Encoding]::UTF8) -split "`n")) {
        $lineNo++
        $trim = $line.Trim()
        if ($trim.StartsWith('//') -or $trim.StartsWith('*') -or $trim.StartsWith('/*') -or $trim.StartsWith('#')) { continue }
        if ($trim -match '--sign=|--sign-pass=|windows-signing|check-signatures|signing-plan\.json|WIN_CSC_LINK|CSC_LINK') {
            [void]$aHits.Add([pscustomobject]@{ File = $f; Line = $lineNo; Text = $trim; Rule = '签名分支回流'; Exempt = '' })
        }
    }
}

Add-Result -Group 'A 旧通道' -Mark $(if ($aHits.Count -eq 0) { '通过' } else { '不过' }) `
    -Title '没有 electron-updater / autoUpdater / 旧 update-*.mjs；构建脚本无签名分支' `
    -Detail "扫了 $($srcFiles.Count) 个 .mjs/.cjs（apps\desktop\src，不含测试），另有 release.mjs 与 build-windows-release.ps1。" -Hits $aHits

# B 地址集中
$business = @($srcFiles | Where-Object {
    (-not $_.StartsWith($RuntimeSrc)) -and
    ($_ -notlike '*\scripts\*') -and
    ($_ -notlike '*\i18n\*')
})
$bHits = Find-RuleHits -Files $business -Rules @{
    '通道地址外泄' = '192\.168\.|cdn\.example\.com|/manifest\.json|update-manifest\.json'
}
$configText = [System.IO.File]::ReadAllText($ConfigFile, [System.Text.Encoding]::UTF8)
$bDetail = '地址只在 runtime\config.mjs。'
if ($configText -match 'HHAI_LAN_DEBUG' -and $configText -match 'HHAI_LAN_BASE' -and $configText -match 'HHAI_ONLINE_BASE' -and $configText -match 'manifest\.json' -and $configText -match 'update-manifest\.json') {
    $bDetail += ' 两套 base 与两条清单路径齐全。'
} else {
    [void]$bHits.Add([pscustomobject]@{ File = $ConfigFile; Line = 1; Text = '缺 LAN_DEBUG / LAN_BASE / ONLINE_BASE / 清单路径'; Rule = '配置层不完整'; Exempt = '' })
}
Add-Result -Group 'B 地址集中' -Mark $(if ($bHits.Count -eq 0) { '通过' } else { '不过' }) `
    -Title '业务源码无地址字面量，配置层含两套 base 与两条清单' -Detail $bDetail -Hits $bHits

# C 接线完整
$cHits = New-Object System.Collections.Generic.List[object]
$mainText = [System.IO.File]::ReadAllText($MainFile, [System.Text.Encoding]::UTF8)
$preloadText = [System.IO.File]::ReadAllText($Preload, [System.Text.Encoding]::UTF8)
$managerText = [System.IO.File]::ReadAllText((Join-Path $RuntimeSrc 'manager.mjs'), [System.Text.Encoding]::UTF8)
if ($mainText -notmatch 'createRuntimeManager') { [void]$cHits.Add([pscustomobject]@{ File = $MainFile; Line = 1; Text = 'main.mjs 未创建 runtime manager'; Rule = '主进程未接入'; Exempt = '' }) }
if ($mainText -notmatch 'registerRuntimeIpc') { [void]$cHits.Add([pscustomobject]@{ File = $MainFile; Line = 1; Text = 'main.mjs 未注册 runtime IPC'; Rule = 'IPC 未注册'; Exempt = '' }) }
if ($preloadText -notmatch 'desktop:runtime:state') { [void]$cHits.Add([pscustomobject]@{ File = $Preload; Line = 1; Text = 'preload 未暴露 runtime.state'; Rule = 'preload 未暴露'; Exempt = '' }) }
foreach ($needle in @('runCuda', 'checkUpdate', 'downloadNow', 'installNow')) {
    if ($managerText -notmatch [regex]::Escape($needle)) { [void]$cHits.Add([pscustomobject]@{ File = (Join-Path $RuntimeSrc 'manager.mjs'); Line = 1; Text = "manager 缺 $needle"; Rule = '状态机不完整'; Exempt = '' }) }
}
# 工单口径（自动更新改造工单）：preload 暴露 updater:*，主进程广播 updater:progress
if ($preloadText -notmatch 'updater:check') { [void]$cHits.Add([pscustomobject]@{ File = $Preload; Line = 1; Text = 'preload 未暴露 updater.check'; Rule = '工单 IPC 缺失'; Exempt = '' }) }
if ($mainText -notmatch 'UPDATER_PROGRESS') { [void]$cHits.Add([pscustomobject]@{ File = $MainFile; Line = 1; Text = 'main 未广播 updater:progress'; Rule = '工单进度事件缺失'; Exempt = '' }) }
Add-Result -Group 'C 接线' -Mark $(if ($cHits.Count -eq 0) { '通过' } else { '不过' }) `
    -Title 'main / preload / manager 三处接线完整' -Detail 'main 创建并注册，preload 暴露 runtime 与 updater，manager 含 CUDA 与更新动作。' -Hits $cHits

# D 包体不含 CUDA
$dHits = New-Object System.Collections.Generic.List[object]
$releaseText = [System.IO.File]::ReadAllText($ReleaseScript, [System.Text.Encoding]::UTF8)
$forbidden = @('ggml-cuda.dll', 'cudart64_12.dll', 'cublas64_12.dll', 'cublasLt64_12.dll', 'cufft64_11.dll')
foreach ($name in $forbidden) {
    # 允许出现在「禁止清单/断言」里，不允许出现在随包白名单里
    $whitelistHit = [regex]::IsMatch($releaseText, "names\s*=\s*\[[^\]]*'" + [regex]::Escape($name) + "'", 'Singleline')
    if ($whitelistHit) { [void]$dHits.Add([pscustomobject]@{ File = $ReleaseScript; Line = 1; Text = "$name 在随包白名单"; Rule = '安装包内置 CUDA'; Exempt = '' }) }
}
if ($releaseText -notmatch 'the base package must not carry CUDA') {
    [void]$dHits.Add([pscustomobject]@{ File = $ReleaseScript; Line = 1; Text = '缺少「包体不得含 CUDA」的断言'; Rule = '缺少断言'; Exempt = '' })
}
$productDirs = @()
if (-not $SkipProduct) {
    if ($Product) { foreach ($p in ($Product -split ',')) { if ($p.Trim()) { $productDirs += [System.IO.Path]::GetFullPath($p.Trim()) } } }
    else {
        if (Test-Path -LiteralPath $OutDir) { $productDirs += $OutDir }
        if (Test-Path -LiteralPath $InstallDir) { $productDirs += $InstallDir }
    }
}
foreach ($dir in $productDirs) {
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    foreach ($item in (Get-ChildItem -LiteralPath $dir -Recurse -File -Force -ErrorAction SilentlyContinue)) {
        if ($forbidden -contains $item.Name -or $item.Name -like 'cudnn*.dll' -or $item.Name -like 'nvrtc*.dll') {
            [void]$dHits.Add([pscustomobject]@{ File = $item.FullName; Line = 1; Text = "$($item.Name)（$($item.Length) 字节）"; Rule = '产物内置 CUDA'; Exempt = '' })
        }
    }
}
Add-Result -Group 'D 包体' -Mark $(if ($dHits.Count -eq 0) { '通过' } else { '不过' }) `
    -Title '安装包与产物不含 CUDA Runtime / CUDA kernel DLL' `
    -Detail ("白名单已排除五件套；产物目录：" + $(if ($productDirs.Count) { $productDirs -join '；' } else { '未扫' })) -Hits $dHits

# E 清单合法
$eHits = New-Object System.Collections.Generic.List[object]
try {
    $cm = Get-Content -LiteralPath $CudaManifest -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $cm.packages -or @($cm.packages).Count -lt 1) { throw 'packages 为空' }
    foreach ($pkg in @($cm.packages)) {
        foreach ($field in @('os', 'arch', 'gpuArch', 'name', 'cacheDirName', 'archiveName', 'size', 'sha256', 'downloadUrl')) {
            if ($null -eq $pkg.$field -or [string]$pkg.$field -eq '') { throw "package $($pkg.gpuArch) 缺 $field" }
        }
        if ([string]$pkg.sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw "package $($pkg.gpuArch) 的 sha256 不是 64 位十六进制" }
    }
} catch {
    [void]$eHits.Add([pscustomobject]@{ File = $CudaManifest; Line = 1; Text = $_.Exception.Message; Rule = 'CUDA 清单不合法'; Exempt = '' })
}
try {
    $um = Get-Content -LiteralPath $UpdateManifest -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($field in @('latestVersion', 'versionCode', 'size', 'sha256', 'downloadUrl')) {
        if ($null -eq $um.$field -or [string]$um.$field -eq '') { throw "缺 $field" }
    }
    if ([string]$um.sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'sha256 不是 64 位十六进制' }
} catch {
    [void]$eHits.Add([pscustomobject]@{ File = $UpdateManifest; Line = 1; Text = $_.Exception.Message; Rule = '更新清单不合法'; Exempt = '' })
}
if ($configText -notmatch 'manifest\.json' -or $configText -notmatch 'update/update-manifest\.json') {
    [void]$eHits.Add([pscustomobject]@{ File = $ConfigFile; Line = 1; Text = '清单路径与 local_cdn_root 结构不一致'; Rule = '路径不一致'; Exempt = '' })
}
Add-Result -Group 'E 清单' -Mark $(if ($eHits.Count -eq 0) { '通过' } else { '不过' }) `
    -Title 'CUDA 与更新清单字段齐全，路径与配置层一致' -Detail '模板中的 size/sha256 由打包脚本回填。' -Hits $eHits

# F 更新语义
$fHits = New-Object System.Collections.Generic.List[object]
$updateText = [System.IO.File]::ReadAllText($UpdaterFile, [System.Text.Encoding]::UTF8)
foreach ($needle in @('versionCode', 'forceUpdate', 'sha256')) {
    if ($updateText -notmatch [regex]::Escape($needle)) { [void]$fHits.Add([pscustomobject]@{ File = $UpdaterFile; Line = 1; Text = "updater 缺 $needle"; Rule = '更新语义不完整'; Exempt = '' }) }
}
if ($updateText -match 'electron-updater') { [void]$fHits.Add([pscustomobject]@{ File = $UpdaterFile; Line = 1; Text = '引入了 electron-updater'; Rule = '旧通道回流'; Exempt = '' }) }
Add-Result -Group 'F 更新语义' -Mark $(if ($fHits.Count -eq 0) { '通过' } else { '不过' }) `
    -Title 'versionCode 比较、forceUpdate、SHA256 校验齐全' -Detail '下载复用 downloader.mjs 的 Range 续传。' -Hits $fHits

# 出报告
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("运行时通道（CUDA 按需 + 自动更新）· 门禁  $stamp")
$lines.Add("仓库      : $Root")
$lines.Add('')
$lastGroup = ''
foreach ($g in $groups) {
    if ($g.Group -ne $lastGroup) { $lines.Add("── $($g.Group) ─────────────────────────────────────────"); $lastGroup = $g.Group }
    $lines.Add("[$($g.Mark)] $($g.Title)")
    if ($g.Detail) { $lines.Add("       $($g.Detail)") }
    foreach ($h in $g.Hits) {
        $rel = Get-RelPath -Path $h.File -Base $Root
        $lines.Add("       → $rel`:$($h.Line)  $($h.Text)")
        $lines.Add("         （命中规则：$($h.Rule)）")
    }
    foreach ($h in $g.Exempted) {
        $rel = Get-RelPath -Path $h.File -Base $Root
        $lines.Add("       [豁免] $rel`:$($h.Line)  $($h.Text)")
    }
}
$lines.Add('')
$lines.Add($(if ($failCount -eq 0) { "结论：全过（SKIP $skipCount 项；豁免 $exemptCount 处）" } else { "结论：有不过的（$failCount 项）；SKIP $skipCount 项；豁免 $exemptCount 处" }))
$lines.Add("退出码：$(if ($failCount -gt 0) { 1 } else { 0 })")

$recordDir = Join-Path $Root 'qa\update'
if (-not (Test-Path -LiteralPath $recordDir)) { New-Item -ItemType Directory -Force -Path $recordDir | Out-Null }
$record = Join-Path $recordDir ('.last-run-' + $stamp + '.txt')
[System.IO.File]::WriteAllText($record, ($lines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))
foreach ($line in $lines) {
    if ($line -match '^\[不过\]') { Write-Host $line -ForegroundColor Red }
    elseif ($line -match '^\[SKIP\]') { Write-Host $line -ForegroundColor Yellow }
    elseif ($line -match '^\[通过\]') { Write-Host $line -ForegroundColor DarkGreen }
    else { Write-Host $line }
}
Write-Host "记录：$record"
if ($failCount -gt 0) { exit 1 }
exit 0
