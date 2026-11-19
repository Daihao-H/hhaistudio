#Requires -Version 5.1
<#
.SYNOPSIS
    用户可见 href 域名白名单门禁：界面上能点出去的地址，域名必须落在白名单里。

.DESCRIPTION
    判什么：
      扫 packages\openfilm\studio\ui\src 下的 .ts / .tsx，把里面**会变成用户可见外链**的
      URL 字面量挑出来，逐个解析出域名，域名不在白名单里就 FAIL，并打印「文件:行号 → 域名」。

    挑哪些 URL（两种，一起判）：
      ① 位置型：JSX / HTML 的 href= 属性（字符串、{'…'}、{`…`} 三种写法）、
         window.open('…')、location.href = '…'、location.assign('…')、a.href = '…'、
         safeExternalUrl('…')（品牌层自己认定的「能画出来的外链」入口）。
      ② 兜底型：上面这些位置之外的**任何** http(s) 字面量（例如 i18n 文案里给用户看的地址、
         设置页里服务商地址的默认值）。位置型会漏掉「URL 被拼出来再传进 href」的写法，
         兜底型补上这一块。

    明确排除（都写在 domain-whitelist.json 里，脚本按它执行）：
      · 注释行里的地址（不是用户可见）。
      · 非 http(s) 协议：mailto: / data: / blob: / file: / 平台内部协议 —— 不是外链域名。
      · 相对地址（#/锚点、/路径、./路径）。
      · localhost / 127.0.0.1 / 0.0.0.0 / ::1 / *.localhost / *.local / *.internal（vite 内部地址、本机服务）。
      · XML·SVG 命名空间标识符（http://www.w3.org/2000/svg）—— 那是标识符，不是链接。
      · IANA 保留给文档 / 测试的域名（example.com 及其子域、*.example）—— 本来就不是域名。
      · 没有点的主机名（如 http://studio、http://x/）—— 占位基址，不是域名。
      · 测试文件（*.test.ts / *.test.tsx）—— 不是用户可见面。
      · lib/upstream-links.ts —— 上游拦截名单文件本身（全仓库唯一允许出现上游主机名的地方）。

    动态主机（https://${site} 这种，主机由运行时配置决定）：静态判不了，**不判违规**，
    但会列进报告的「动态主机（未判定）」里，让人看得见。

    白名单：
      qa\brand\domain-whitelist.json。ownDomains 是自有域名（业务方还没定 → 空数组，
      也就是「域名未定前不放行任何自有域名」）；thirdParty 是已知第三方。
      匹配规则：域名本身或它的子域（www.bilibili.com 命中 bilibili.com，
      但 bilibili.com.evil.example 不会命中）。

    怎么跑：
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\brand\verify-brand-links.ps1
        powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\brand\verify-brand-links.ps1 -ListAll

    退出码：
        0 = 全部在白名单里；1 = 有域名不在白名单（打印文件:行号 → 域名）；2 = 用法/配置错。

.NOTES
    记录文件：qa\brand\.last-run-<yyyyMMdd-HHmmss>.txt（UTF-8 无 BOM + 纯 LF）。
    这个门禁只看源码，不构建、不装包、不碰产物。
#>
[CmdletBinding()]
param(
    [string]$Root = 'D:\HHAiStudio',
    [string]$ScanRoot = '',
    [string]$Whitelist = '',
    [switch]$ListAll
)
$ErrorActionPreference = 'Stop'

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

if (-not $ScanRoot) { $ScanRoot = Join-Path $Root 'packages\openfilm\studio\ui\src' }
if (-not $Whitelist) { $Whitelist = Join-Path $Root 'qa\brand\domain-whitelist.json' }

# ── 用法 / 配置错一律 exit 2 ──
if (-not (Test-Path -LiteralPath $ScanRoot)) {
    Write-Host "[用法错] 扫描目录不存在：$ScanRoot" -ForegroundColor Red
    exit 2
}
if (-not (Test-Path -LiteralPath $Whitelist)) {
    Write-Host "[用法错] 白名单文件不存在：$Whitelist" -ForegroundColor Red
    exit 2
}
try {
    $wl = Get-Content -LiteralPath $Whitelist -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
    Write-Host "[用法错] 白名单不是合法 JSON：$Whitelist" -ForegroundColor Red
    Write-Host "        $($_.Exception.Message)" -ForegroundColor Red
    exit 2
}

function Get-List($value) {
    if ($null -eq $value) { return @() }
    return @($value | ForEach-Object { ([string]$_).Trim().ToLowerInvariant() } | Where-Object { $_ -ne '' })
}

$ownDomains = Get-List $wl.ownDomains
$thirdParty = Get-List $wl.thirdParty
$excludedHosts = Get-List $wl.excludedHosts
$excludedHostSuffixes = Get-List $wl.excludedHostSuffixes
$reservedTestDomains = Get-List $wl.reservedTestDomains
$excludedFiles = @(if ($wl.excludedFiles) { @($wl.excludedFiles | ForEach-Object { ([string]$_).Replace('\', '/').Trim() } | Where-Object { $_ -ne '' }) } else { @() })
$exemptions = @(if ($wl.exemptions) { @($wl.exemptions) } else { @() })

# ── 扫哪些文件 ──
$rootFull = [System.IO.Path]::GetFullPath($ScanRoot).TrimEnd('\')
$all = @(Get-ChildItem -LiteralPath $rootFull -Recurse -File -Force -ErrorAction SilentlyContinue)
$files = @()
$skippedTests = 0
$skippedListed = 0
$skippedBackup = 0
foreach ($f in $all) {
    if ($f.Extension -ne '.ts' -and $f.Extension -ne '.tsx') { continue }
    if ($f.FullName -match '\\node_modules\\' -or $f.FullName -match '\\dist\\') { continue }
    if ($f.Name -like '*.bak-*') { $skippedBackup++; continue }
    $rel = $f.FullName.Substring($rootFull.Length + 1).Replace('\', '/')
    if ($excludedFiles -contains $rel) { $skippedListed++; continue }
    if ($f.Name -like '*.test.ts' -or $f.Name -like '*.test.tsx') { $skippedTests++; continue }
    $files += [pscustomobject]@{ Full = $f.FullName; Rel = $rel }
}

# ── URL 字面量 ──
# 引号里包着的 http(s)：单引号 / 双引号 / 反引号都算（反引号那套就是模板字符串）
$urlRegex = [regex]::new('(?<q>["''`])(?<url>https?://[^"''`\s]*)\k<q>')

function Get-UrlHost {
    param([string]$Url)
    $rest = $Url -replace '^[a-zA-Z][a-zA-Z0-9+.\-]*://', ''
    if ($rest -eq $Url) { return '' }
    $stop = $rest.IndexOfAny([char[]]@('/', '?', '#'))
    $hostPart = if ($stop -ge 0) { $rest.Substring(0, $stop) } else { $rest }
    $at = $hostPart.LastIndexOf('@')
    if ($at -ge 0) { $hostPart = $hostPart.Substring($at + 1) }
    if ($hostPart.StartsWith('[')) {
        $end = $hostPart.IndexOf(']')
        if ($end -gt 0) { return $hostPart.Substring(0, $end + 1).ToLowerInvariant() }
    }
    $colon = $hostPart.IndexOf(':')
    if ($colon -ge 0) { $hostPart = $hostPart.Substring(0, $colon) }
    return $hostPart.ToLowerInvariant().TrimEnd('.')
}

function Test-MatchDomain {
    param([string]$HostName, [string]$Domain)
    if (-not $HostName -or -not $Domain) { return $false }
    return ($HostName -eq $Domain) -or ($HostName.EndsWith('.' + $Domain))
}

$violations = @()
$allowed = @()
$dynamic = @()
$skipped = @()
$seen = New-Object System.Collections.Generic.HashSet[string]

foreach ($file in $files) {
    try { $text = [System.IO.File]::ReadAllText($file.Full, [System.Text.Encoding]::UTF8) } catch { continue }
    $lines = $text -split "`n"
    foreach ($m in $urlRegex.Matches($text)) {
        $url = $m.Groups['url'].Value
        if (-not $seen.Add("$($file.Rel)|$url")) { continue }
        $lineNo = 1
        for ($i = 0; $i -lt $m.Index; $i++) { if ($text[$i] -eq "`n") { $lineNo++ } }
        $lineText = if ($lineNo -le $lines.Count) { $lines[$lineNo - 1] } else { '' }
        $trimmed = $lineText.Trim()
        if ($trimmed.StartsWith('//') -or $trimmed.StartsWith('*') -or $trimmed.StartsWith('/*')) {
            $skipped += [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Why = '注释行' }
            continue
        }
        # 主机里有 ${…} 的：静态部分能定主机就按静态部分判，静态部分没有主机就是动态
        $probe = $url
        $isDynamic = $false
        $ph = $url.IndexOf('${')
        if ($ph -ge 0) {
            $probe = $url.Substring(0, $ph)
            if (-not (Get-UrlHost $probe)) { $isDynamic = $true }
        }
        if ($isDynamic) {
            $dynamic += [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Code = $lineText.Trim() }
            continue
        }
        $hostName = Get-UrlHost $probe
        if (-not $hostName) {
            $skipped += [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Why = '不是域名（没有主机名）' }
            continue
        }
        $why = ''
        $excluded = $false
        foreach ($h in $excludedHosts) { if ($hostName -eq $h) { $excluded = $true; $why = "排除主机（$h）"; break } }
        if (-not $excluded) {
            foreach ($s in $excludedHostSuffixes) {
                if ($hostName.EndsWith($s)) { $excluded = $true; $why = "排除后缀（$s）"; break }
            }
        }
        if (-not $excluded) {
            foreach ($r in $reservedTestDomains) {
                if (Test-MatchDomain $hostName $r) { $excluded = $true; $why = "保留测试域名（$r）"; break }
            }
        }
        if ($excluded) {
            $skipped += [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Why = $why }
            continue
        }
        if (($hostName -notlike '*.*') -and ($hostName -notmatch '^\[?[0-9a-f:]+\]?$')) {
            $skipped += [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Why = '没有点的主机名（占位基址）' }
            continue
        }
        # 临时豁免
        $exempt = $null
        foreach ($ex in $exemptions) {
            if (-not $ex) { continue }
            $exFile = ([string]$ex.file).Replace('\', '/')
            $exDomain = ([string]$ex.domain).ToLowerInvariant()
            if ($exFile -and ($file.Rel -notlike $exFile)) { continue }
            if ($exDomain -and -not (Test-MatchDomain $hostName $exDomain)) { continue }
            $exempt = $ex
            break
        }
        if ($exempt) {
            $skipped += [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Why = "豁免（$($exempt.reason)）" }
            continue
        }
        $ok = $false
        foreach ($d in ($ownDomains + $thirdParty)) {
            if (Test-MatchDomain $hostName $d) { $ok = $true; break }
        }
        $item = [pscustomobject]@{ File = $file.Rel; Line = $lineNo; Url = $url; Host = $hostName; Code = $trimmed }
        if ($ok) { $allowed += $item } else { $violations += $item }
    }
}

# ── 报告 ──
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("用户可见 href 域名白名单门禁  $stamp")
$lines.Add("扫描范围  : $rootFull")
$lines.Add("白名单    : $Whitelist")
$lines.Add("            自有域名 $($ownDomains.Count) 个（业务方未定前 = 0，即不放行任何自有域名）｜第三方 $($thirdParty.Count) 个")
$lines.Add("扫描文件  : $($files.Count) 个 .ts/.tsx（跳过测试文件 $skippedTests 个、名单文件 $skippedListed 个、备份文件 $skippedBackup 个）")
$lines.Add("URL 字面量: 判定 $($allowed.Count) 个在白名单 / $($violations.Count) 个不在白名单 / 动态主机未判定 $($dynamic.Count) 个 / 排除 $($skipped.Count) 个")
$lines.Add('')
if ($violations.Count -gt 0) {
    $lines.Add('── 不在白名单的域名 ─────────────────────────────────────────')
    foreach ($v in $violations) {
        $lines.Add("[违规] $($v.File):$($v.Line) → $($v.Host)")
        $lines.Add("        $($v.Url)")
        $lines.Add("        $($v.Code)")
    }
    $lines.Add('')
}
if ($dynamic.Count -gt 0) {
    $lines.Add('── 动态主机（静态判不了，未判定） ─────────────────────────────')
    foreach ($d in $dynamic) { $lines.Add("[动态] $($d.File):$($d.Line) → $($d.Url)") }
    $lines.Add('')
}
if ($ListAll) {
    $lines.Add('── 在白名单的域名 ───────────────────────────────────────────')
    foreach ($a in $allowed) { $lines.Add("[在白名单] $($a.File):$($a.Line) → $($a.Host)   $($a.Url)") }
    $lines.Add('')
    $lines.Add('── 被排除的 ─────────────────────────────────────────────────')
    foreach ($s in $skipped) { $lines.Add("[排除] $($s.File):$($s.Line) → $($s.Url)   —— $($s.Why)") }
    $lines.Add('')
}
if ($violations.Count -gt 0) {
    $lines.Add("结论：FAIL —— $($violations.Count) 处用户可见外链的域名不在白名单里")
    $lines.Add('      要放行就把它加进 qa\brand\domain-whitelist.json（自有域名进 ownDomains，第三方进 thirdParty），别删词包、别改口径③标识符。')
}
else {
    $lines.Add('结论：PASS —— 所有用户可见外链的域名都在白名单里')
}
$lines.Add("退出码：$(if ($violations.Count -gt 0) { 1 } else { 0 })")

$record = Join-Path (Split-Path -Parent $Whitelist) ('.last-run-' + $stamp + '.txt')
[System.IO.File]::WriteAllText($record, ($lines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))

foreach ($line in $lines) {
    if ($line -match '^\[违规\]') { Write-Host $line -ForegroundColor Red }
    elseif ($line -match '^\[动态\]') { Write-Host $line -ForegroundColor Yellow }
    elseif ($line -match '^\[排除\]') { Write-Host $line -ForegroundColor DarkGray }
    elseif ($line -match '^\[在白名单\]') { Write-Host $line -ForegroundColor DarkGreen }
    else { Write-Host $line }
}
Write-Host "记录：$record"

if ($violations.Count -gt 0) { exit 1 }
exit 0
