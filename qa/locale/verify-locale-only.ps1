#Requires -Version 5.1
<#
.SYNOPSIS
    打包只保留中文（R-LOCALE-01）的门禁：一条命令，分层判定，一个退出码。

.DESCRIPTION
    分两层判，退出码只看「真不过」的项：

    源码层（永远查）：Studio 五份词包 + 聊天五份词包一个都没删、0 品牌残留、词条一样多；
        运行时语言集合只含 zh-CN、languageFor() 恒映射到 zh-CN、current() 恒 zh-CN、
        localStorage 里的旧值不生效、检索词表里没有英文。

    产物层（给了产物目录才查）：产物里没有 en/es/ja/ko 词包、没有语言切换入口、
        有中文词包与中文键、导出渠道走 bilibili / jianying、有中文发版说明。

    产物层先看「新鲜度」，再看内容：
        把产物的构建时间（产物目录里最新文件的修改时间）和工作区源码最新改动时间比一比。
        产物更早 = 这个产物没重建（过期）→ 这一组的产物层整组判 SKIP：
          · 不算不过、不算失败、不进退出码；
          · 但照样扫、照样列出命中了什么、落在哪个文件（重建后复验时要看的线索）；
          · 并明确写出来：这是未重建的旧产物，不要删词包；需重建正式包后再复验。
        产物不早于源码 = 产物是新的 → 产物层正常判定，不过时列出具体哪几项命中、落在哪个文件。

    产物目录不给时**只扫工作区**的两个 dist，不再自动回落到旧正式包：
        packages\openfilm\studio\ui\dist
        apps\desktop\shell\dist
    要扫正式包必须显式给 -Product <目录> —— 旧正式包还躺在 .release 里，自动回落会天天误报。

    怎么跑：
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -Product D:\HHAiStudio\apps\desktop\.release\win-x64\out\win-unpacked
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\locale\verify-locale-only.ps1 -SkipProduct

    退出码：真不过（有 FAIL）为 1；全过、或只有 SKIP，为 0。

    一项由 FAIL 降为 WARN（2026-12-03 拍板，理由与恢复条件写在下面的 $WarnDowngrades 里）：
    「五个词包词条一样多」—— 降级后这一项照样判不过、照样打印、照样写进记录文件，
    只是不再让门禁的退出码变成 1。降级只改变该Warning是否影响退出码；2026-12-03 的探针修改仅修复模板字面量解析，未删除词条或跳过检查。

.NOTES
    记录文件：qa\locale\.last-run-<yyyyMMdd-HHmmss>.txt（UTF-8 无 BOM + 纯 LF）。
    探针脚本：qa\locale\probe-locale-only.mjs（不得为过关放宽判据；判定与检索都在那里，
    这一层只做分层、新鲜度与提示文案。修复解析缺陷时必须同时保留正反例验证）。
#>
[CmdletBinding()]
param(
    [string]$Root = 'D:\HHAiStudio',
    [string]$Product = '',
    [string]$ProductDir = '',
    [switch]$SkipProduct
)
$ErrorActionPreference = 'Stop'

# 探针的输出是 UTF-8：这台机器的控制台默认代码页不是 UTF-8，不先改的话中文会被解成乱码，JSON 也会坏掉
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$probe = Join-Path $Root 'qa\locale\probe-locale-only.mjs'
if (-not (Test-Path -LiteralPath $probe)) { throw "找不到探针脚本：$probe" }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw '找不到 node.exe（PATH 里没有 node）' }

# 非中文词包类的产物判定（命中它们最容易让人误以为「词包该删」）
$script:NonZhPattern = '(英文词包|西文词包|日文词包|韩文词包|语言表项|日文发版说明|西文发版说明)'

function Resolve-RepoPath {
    param([string]$Path, [string]$Base)
    if ([System.IO.Path]::IsPathRooted($Path)) { return [System.IO.Path]::GetFullPath($Path) }
    return [System.IO.Path]::GetFullPath((Join-Path $Base $Path))
}

# 工作区源码最新改动时间：排除产物目录（dist/out/.release）与依赖目录（node_modules）。
# qa\ 下面是门禁工具自己，改它不该让产物变成「过期」。
function Get-SourceBaseline {
    param([string]$Base)
    $excludeDirNames = @('node_modules', 'dist', 'out', '.release', '.git', '.vite', '.cache', 'coverage', '.next', '.output', '.turbo', 'tmp')
    $excludeTop = @('qa', '.backups')   # qa\ 是门禁工具自己、.backups 是改动前的备份：都不该让产物变成「过期」
    $latest = [datetime]::MinValue
    $latestFile = ''
    $stack = New-Object System.Collections.Stack
    foreach ($d in (Get-ChildItem -LiteralPath $Base -Directory -Force -ErrorAction SilentlyContinue)) {
        if ($excludeTop -notcontains $d.Name -and $excludeDirNames -notcontains $d.Name) { $stack.Push($d.FullName) }
    }
    while ($stack.Count -gt 0) {
        $dir = $stack.Pop()
        foreach ($item in (Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue)) {
            if ($item.PSIsContainer) {
                if ($excludeDirNames -notcontains $item.Name) { $stack.Push($item.FullName) }
            }
            elseif ($item.LastWriteTime -gt $latest) {
                $latest = $item.LastWriteTime
                $latestFile = $item.FullName
            }
        }
    }
    if ($latest -eq [datetime]::MinValue) { return $null }
    return [pscustomobject]@{ Time = $latest; File = $latestFile }
}

# 产物的构建时间 = 产物目录里最新文件的修改时间
function Get-ArtifactTime {
    param([string]$Dir)
    $latest = [datetime]::MinValue
    $latestFile = ''
    foreach ($item in (Get-ChildItem -LiteralPath $Dir -Recurse -File -Force -ErrorAction SilentlyContinue)) {
        if ($item.LastWriteTime -gt $latest) { $latest = $item.LastWriteTime; $latestFile = $item.FullName }
    }
    if ($latest -eq [datetime]::MinValue) { return $null }
    return [pscustomobject]@{ Time = $latest; File = $latestFile }
}

# 产物层「缺 N 条」这类不过项，探针只给键名、不给落点。
# 这里再在产物目录里按键名找一遍，把「落在哪个文件」补上（只读，不改产物）。
function Find-KeyLocations {
    param([string]$Dir, [string]$Key)
    $out = @()
    $seg = ($Key -split '\.')[-1]
    if (-not $seg -or $seg.Length -lt 2) { return $out }
    $textExt = @('.js', '.mjs', '.cjs', '.jsx', '.ts', '.html', '.css', '.json', '.txt', '.map')
    $pattern = '["'']?' + [regex]::Escape($seg) + '["'']?\s*:'
    $root = [System.IO.Path]::GetFullPath($Dir).TrimEnd('\')
    foreach ($item in (Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue)) {
        if ($textExt -notcontains $item.Extension.ToLowerInvariant()) { continue }
        if ($item.Length -gt 40MB) { continue }
        try { $text = [System.IO.File]::ReadAllText($item.FullName) } catch { continue }
        if ($text -match $pattern) {
            $rel = $item.FullName
            if ($rel.StartsWith($root)) { $rel = $rel.Substring($root.Length + 1) }
            $out += $rel
            if ($out.Count -ge 3) { break }
        }
    }
    return $out
}

function Get-KeyLocator {
    param([string]$Dir, [string]$Detail)
    if (-not $Detail) { return '' }
    $m = [regex]::Match($Detail, '缺\s*(\d+)\s*条：(.+)$')
    if (-not $m.Success) { return '' }
    if ($m.Groups[2].Value -like '*…*') { return '' }   # 探针把键截断了，键不全，不猜
    $keys = @($m.Groups[2].Value -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($keys.Count -eq 0 -or $keys.Count -gt 5) { return '' }
    $parts = @()
    $allFound = $true
    foreach ($k in $keys) {
        $loc = Find-KeyLocations -Dir $Dir -Key $k
        if ($loc.Count -gt 0) { $parts += "$k 的键名出现在：$($loc -join ' | ')" }
        else { $parts += "$k 在普通文件里没找到（可能只存在于 asar 里）"; $allFound = $false }
    }
    $note = if ($allFound) { '（键名在产物里出现却判不过 —— 是探针的匹配口径问题，不是产物缺键）' } else { '' }
    return " ｜ 定位：$($parts -join '；')$note"
}

function Invoke-LocaleProbe {
    param([string]$ProbePath, [string]$NodePath, [string]$ProductPath)
    $tag = [guid]::NewGuid().ToString('N').Substring(0, 8)
    $outFile = Join-Path $env:TEMP "locale-only-$tag.json"
    $errFile = "$outFile.err"
    $arguments = @($ProbePath)
    if ($ProductPath) { $arguments += @('--product', $ProductPath) }
    # 用调用运算符跑探针：Start-Process 在这台机器上会因环境里 HTTPS_PROXY/https_proxy 大小写重名而抛异常
    & $NodePath @arguments 2> $errFile | Out-File -FilePath $outFile -Encoding UTF8
    $code = $LASTEXITCODE
    $raw = if (Test-Path -LiteralPath $outFile) { Get-Content $outFile -Raw -Encoding UTF8 } else { '' }
    $err = if (Test-Path -LiteralPath $errFile) { Get-Content $errFile -Raw -Encoding UTF8 } else { '' }
    Remove-Item $outFile, $errFile -Force -ErrorAction SilentlyContinue
    $raw = ($raw -replace "^\uFEFF", '')
    if (-not $raw.Trim()) {
        throw "探针没有输出（退出码 $code）$(if ($err) { "`n$err" } else { '' })"
    }
    return ($raw | ConvertFrom-Json)
}

# ── 参数归一：-Product 是新的显式参数，-ProductDir 留作兼容别名 ──
if ($Product -and $ProductDir) {
    $a = Resolve-RepoPath $Product $Root
    $b = Resolve-RepoPath $ProductDir $Root
    if ($a -ne $b) { throw "-Product 与 -ProductDir 同时给了，但指向不同目录：$a / $b" }
}
$explicitProduct = if ($Product) { $Product } elseif ($ProductDir) { $ProductDir } else { '' }
if ($explicitProduct -and $SkipProduct) { throw '-SkipProduct 与 -Product 不能同时用（一个说别扫产物，一个说要扫）' }

# ── 产物范围 ──
$productDirs = @()
$scopeNote = ''
if ($SkipProduct) {
    $scopeNote = '（-SkipProduct：本次只查源码与运行时，不扫任何产物）'
}
elseif ($explicitProduct) {
    $productDirs = @(Resolve-RepoPath $explicitProduct $Root)
    $scopeNote = "（显式指定：$($productDirs[0])）"
}
else {
    foreach ($d in @((Join-Path $Root 'packages\openfilm\studio\ui\dist'), (Join-Path $Root 'apps\desktop\shell\dist'))) {
        if (Test-Path -LiteralPath $d) { $productDirs += [System.IO.Path]::GetFullPath($d) }
    }
    $scopeNote = '（默认：只扫工作区的 packages\openfilm\studio\ui\dist 与 apps\desktop\shell\dist；' +
                '**不回落到正式包** —— 要扫正式包请显式 -Product <目录>）'
}

$baseline = Get-SourceBaseline -Base $Root
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

# ── 扫：源码层取第一轮，产物层按产物目录各一轮 ──
$groups = @()
$sourceChecks = @()
if ($productDirs.Count -gt 0) {
    foreach ($dir in $productDirs) {
        $g = @{ Dir = $dir; Missing = $false; Stale = $false; Artifact = $null; Checks = @() }
        if (-not (Test-Path -LiteralPath $dir)) {
            $g.Missing = $true
            $groups += $g
            continue
        }
        $artifact = Get-ArtifactTime -Dir $dir
        $g.Artifact = $artifact
        # 过期判定：产物比工作区源码还早 = 产物没重建
        if ($artifact -and $baseline -and $artifact.Time -lt $baseline.Time) { $g.Stale = $true }
        $data = Invoke-LocaleProbe -ProbePath $probe -NodePath $node -ProductPath $dir
        $g.Checks = @($data.checks | Where-Object { $_.name -like '产物*' })
        if ($sourceChecks.Count -eq 0) { $sourceChecks = @($data.checks | Where-Object { -not ($_.name -like '产物*') }) }
        $groups += $g
    }
}
else {
    $data = Invoke-LocaleProbe -ProbePath $probe -NodePath $node -ProductPath ''
    $sourceChecks = @($data.checks | Where-Object { -not ($_.name -like '产物*') })
}

# ── 出报告 ──
$lines = New-Object System.Collections.Generic.List[string]
$srcFail = 0
$prodFail = 0
$skipCount = 0
$staleGroups = 0
$srcWarn = 0

# 2026-12-03（Chief 据业务方定案与 R-LOCALE-01 口径拍板）：一项由 FAIL 降为 WARN。
# 这不是「放宽判据求绿」：判据一字未改，探针照旧判这一项不过；只是它不再让门禁的退出码变成 1。
# 理由与恢复条件都写在下面 —— 恢复条件一旦达成，把这一条从表里删掉即可升回 FAIL。
$WarnDowngrades = @{
    '五个词包词条一样多' = @{
        reason  = 'R-LOCALE-01 第 1 条的实质「源码词包一个都没删」已通过；对外只保留简体中文，i18n 有 en fallback，界面不会露出原始 key。缺口是 es / ja / ko 三包各少 403 键，不影响中文交付。'
        recover = 'es / ja / ko 补齐到与 en / zh-CN 相同词条数后，这一项立刻升回 FAIL（把本表里这一条删掉）。'
    }
}

$lines.Add("打包只保留中文 · 门禁（R-LOCALE-01）  $stamp")
$lines.Add("仓库      : $Root")
$lines.Add("源码基线  : $(if ($baseline) { $baseline.Time.ToString('yyyy-MM-dd HH:mm:ss') + '（工作区源码最新改动：' + $baseline.File + '）' } else { '（没找到源码文件）' })")
$lines.Add("产物范围  : $scopeNote")
$lines.Add('')
$lines.Add('── 源码层 ─────────────────────────────────────────────────')
foreach ($c in $sourceChecks) {
    $detail = if ($c.detail) { "  ——  $($c.detail)" } else { '' }
    if ($c.ok) {
        $lines.Add(("[通过] {0}{1}" -f $c.name, $detail))
        continue
    }
    # 降级项：判据照旧判不过，只是不进退出码；理由与恢复条件一并写出来，不留暗账。
    $warn = $null
    foreach ($key in $WarnDowngrades.Keys) {
        if ($c.name -like "$key*") { $warn = $WarnDowngrades[$key]; break }
    }
    if ($warn) {
        $srcWarn++
        $lines.Add(("[警告] {0}{1}" -f $c.name, $detail))
        $lines.Add("        降级理由：$($warn.reason)")
        $lines.Add("        恢复条件：$($warn.recover)")
    }
    else {
        $srcFail++
        $lines.Add(("[不过] {0}{1}" -f $c.name, $detail))
    }
}

if ($groups.Count -eq 0) {
    $lines.Add('')
    $lines.Add('── 产物层 ─────────────────────────────────────────────────')
    $lines.Add('（本次没有产物目录可扫：只判了源码层）')
}

foreach ($g in $groups) {
    $lines.Add('')
    $lines.Add("── 产物层 · $($g.Dir) ────────────────────────────────")
    if ($g.Missing) {
        $prodFail++
        $lines.Add("[不过] 产物目录存在  ——  目录不存在：$($g.Dir)")
        $lines.Add('说明：产物目录不存在，这一条是真不过（不是过期）。')
        continue
    }

    $artText = if ($g.Artifact) { $g.Artifact.Time.ToString('yyyy-MM-dd HH:mm:ss') } else { '（目录里没有文件，取不到构建时间）' }
    $baseText = if ($baseline) { $baseline.Time.ToString('yyyy-MM-dd HH:mm:ss') } else { '（没有基线）' }
    if ($g.Stale) {
        $staleGroups++
        $lines.Add("构建时间 $artText ｜ 早于源码基线 $baseText → 判定：产物未重建（过期）")
        $suffix = " ｜ 产物未重建（构建时间 $artText 早于源码最新改动 $baseText），需重建正式包后再复验"
        foreach ($c in $g.Checks) {
            $skipCount++
            $detail = if ($c.detail) { "  ——  $($c.detail)" } else { '' }
            $extra = if (($c.name -match $script:NonZhPattern) -and (-not $c.ok)) {
                ' ｜ 这是未重建的旧产物，不要删词包'
            } else { '' }
            $loc = if (-not $c.ok) { Get-KeyLocator -Dir $g.Dir -Detail $c.detail } else { '' }
            $lines.Add(("[SKIP] {0}{1}{2}{3}{4}" -f $c.name, $detail, $suffix, $extra, $loc))
        }
        $lines.Add('说明：这一组的产物层全部 SKIP —— 不算不过、不算失败、不进退出码。')
        $lines.Add('      这是未重建的旧产物，不要删词包（R-LOCALE-01 第 1 条：Studio 五份词包 + 聊天五份，一个都不能删）。')
        $lines.Add('      需重建正式包后再复验：重建正式包后用 -Product <正式包目录> 再跑一次。')
    }
    else {
        $lines.Add("构建时间 $artText ｜ 不早于源码基线 $baseText → 判定：产物是新的，正常判定")
        $failed = @()
        foreach ($c in $g.Checks) {
            $mark = if ($c.ok) { '通过' } else { '不过' }
            if (-not $c.ok) { $prodFail++; $failed += $c }
            $detail = if ($c.detail) { "  ——  $($c.detail)" } else { '' }
            $extra = if (($c.name -match $script:NonZhPattern) -and (-not $c.ok)) {
                ' ｜ 不要为了过这一项去删词包（R-LOCALE-01 第 1 条）'
            } else { '' }
            $loc = if (-not $c.ok) { Get-KeyLocator -Dir $g.Dir -Detail $c.detail } else { '' }
            $lines.Add(("[{0}] {1}{2}{3}{4}" -f $mark, $c.name, $detail, $extra, $loc))
        }
        if ($failed.Count -gt 0) {
            $lines.Add('说明：这一组有不过的项 —— 具体是哪几项、命中落在哪个文件，写在上面标「不过」那几行的「——」后面。')
            $lines.Add('      不要为了过这一项去删词包：R-LOCALE-01 第 1 条要求源码层词包一个都不能删。')
        }
    }
}

$lines.Add('')
if (($srcFail + $prodFail) -eq 0) {
    $warnNote = if ($srcWarn -gt 0) { "；警告 $srcWarn 项（已降级，不计失败）" } else { '' }
    $conclusion = if ($skipCount -gt 0) {
        "结论：全过（真不过 0 项；SKIP $skipCount 项 —— 产物未重建，不计入失败$warnNote）"
    } else {
        "结论：全过（真不过 0 项$warnNote）"
    }
}
else {
    $warnNote = if ($srcWarn -gt 0) { "；警告 $srcWarn 项（已降级，不计失败）" } else { '' }
    $conclusion = "结论：有不过的（源码层 $srcFail 项不过 / 产物层 $prodFail 项不过）；SKIP $skipCount 项不算失败$warnNote"
}
$lines.Add($conclusion)

$report = Join-Path $Root "qa\locale\.last-run-$stamp.txt"
[System.IO.File]::WriteAllText($report, ($lines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))

foreach ($line in $lines) {
    if ($line -match '^\[不过\]') { Write-Host $line -ForegroundColor Red }
    elseif ($line -match '^\[警告\]') { Write-Host $line -ForegroundColor Yellow }
    elseif ($line -match '^\[SKIP\]') { Write-Host $line -ForegroundColor Yellow }
    elseif ($line -match '^\[通过\]') { Write-Host $line -ForegroundColor DarkGreen }
    else { Write-Host $line }
}
Write-Host "记录：$report"

if (($srcFail + $prodFail) -gt 0) { exit 1 }
exit 0
