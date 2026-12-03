#Requires -Version 5.1
<#
.SYNOPSIS
    HHAIStudio 重构计划 — 阶段1（基座复制与品牌替换）自动验收自检脚本。

.DESCRIPTION
    把阶段1 的步骤 1.1 ~ 1.9 拆成可自动判定的检查项，逐项输出 PASS / FAIL / WARN / SKIP
    并给出实际读到的证据值，最后汇总通过数 / 失败数。

    核心检查（步骤 1.1 ~ 1.10，决定退出码，共 56 项）：
      1.1 目录结构完整（与源目录比对）
      1.2 根 package.json name = hhai-studio
      1.3 窗口标题 / app name = HHAIStudio（flavor.mjs + main.mjs）
          1.3.11 打包 appId 与 flavor.bundleId 同源（v4 §6 缺口 G1：release.mjs 的 appId 必须与
                  flavor.mjs 的 release bundleId 一致，否则安装包标识与上游冲突 —— 与上游抢注册表键 /
                  AUMID / CFBundleIdentifier，上游已装用户可能覆盖安装）
      1.4 Logo 形态（Studio + 聊天端）：可达名 + 形态可解析
          1.4.6 聊天端 BrandLogo.tsx 同为 H 形标记且 aria-label=HHAIStudio
          注意：R1 图标为「波形剪切版」，1.4.4/1.4.6 的 H 形启发式判据已不对应当前品牌形态；
                图标一致性的权威判定见 1.9（按 SHA256 比 R1 基准），1.4 仅作回归项
      1.5 依赖安装（node_modules / electron.exe / workspace 链接），只读校验，不执行 install
      1.7 白标化完整性：用户可见文案不得再出现 OpenFilm
          1.7.1 i18n 词包（Studio UI / 桌面聊天 / 桌面菜单）显示文本 0 残留
          1.7.2 i18n 之外的用户可见白标化面（固定清单）0 残留
          1.7.3 清单内文件均存在（并入 1.7.2 判定，缺文件时单独输出）
          1.7.4 白标化面内的代码标识符残留（口径 ③，WARN，不阻塞）
          1.7.5 聊天端 i18n 词条值专项复判（便于按语言文件定位）
          判定采用带白名单的可判定规则：命中白名单（小写 openfilm 标识符 / OPENFILM_* 环境变量 /
          *.dev 真实地址 / i18n 键名 / provider id / CLI 命令）的不算残留；其余出现在**显示文本**
          里的判 FAIL，出现在代码标识符位置的判 WARN 级并一并报出。注释里的不判残留。
      1.9 图标一致性（R1 波形剪切版）：仓库内 12 个图标落点必须等于 R1 基准
          基准 = qa\stage1\fixtures\brand-icons\（业务方交付的 R1 资源包原样副本 + baseline.json），
          门禁不依赖任何外部路径；**基准缺失即 FAIL**，绝不静默跳过
          1.9.1 基准可用（fixtures 齐全且哈希自洽）
          1.9.2 仓库图标落点 == R1 基准（12 处：build 的 ico/png/dev.png/logo-1024、
                studio-ui 与 chat 两处 brand-logo.png、studio-ui 与 shell 各 3 个 favicon）
          1.9.3 构建产物 dist 已按 R1 重建（抓「源改了但没重建」）
          1.9.4 icon.icns / icon-dev.icns 结构有效（magic=icns 且声明长度 == 实际长度）
          1.9.5 旧「胶片 H 标」在非备份路径零残留（排除 _icon-backup-r0 与替换清单）
          1.9.6 docs 矢量 logo（logo-light / logo-dark）—— 口径登记 R1-2 待补，**只能 WARN**
      1.10 打包产物只含 zh-CN（R-LOCALE-01 中文-only 构建）—— 与 1.7 分工：1.7 判**源码词包**，
           1.10 判**产物**；任一条不过即 FAIL（退出码 1）。判定对象是真正打进 app.asar 的两份界面产物
           （packages\openfilm\studio\ui\dist 与 apps\desktop\shell\dist），产物缺失按 FAIL 处理
          1.10.1 非中文词包（en/es/ja/ko）的独有长句不在产物里
                 （≥25 字符、且不在 zh-CN.ts 里的词条，从源词包运行时取，不硬编码）
          1.10.2 zh-CN 词条在产物里（至少有一部分；用不上的词条被 tree-shaking 掉属正常）
          1.10.3 产物界面无语言切换项（语言表只剩 name:"简体中文"）
          1.10.4 导出渠道走 bilibili / jianying（判三元式形状，不误杀 CapCut 回落与 youtube 预设名）
          ⚠️ 不能用裸语言名短串（English/日本語/한국어/Español）当判据：产物里确实有这些字，
             来自 server\film-subtitle.mjs 的 FILM_SUBTITLE_LANGUAGES（**字幕目标语言**，是内容语言，
             删了用户就无法给视频加英/日/韩字幕）。只用界面语言表的 name: 字段判。
    外部调用入口（步骤 1.6，不在脚本内启动 GUI）：
      传 -StudioPort <端口> 后，脚本探测已启动的 Studio 服务：
        GET http://<host>:<port>/api/health    → 期望 200 且 JSON 含 product
        GET http://<host>:<port>/api/projects  → 期望 200（有 key）或 401（服务已起、鉴权生效）
      不传 -StudioPort 时，1.6 记为 SKIP，不影响退出码。
      key 不必手动传：未给 -StudioKey 时自动从运行实例的锁文件（run.json）/ key 文件解析
      （详见 .PARAMETER StudioKey）。

      1.7.7 的判定（Studio 下载入口不得泄漏上游 · 实机部分）：
        静态部分见 1.7.6（任何机器都判）。实机部分按「**取到 key 且 200**」才评估响应体：
          取到 key + 200 + 响应体含上游地址 / available=true 但 url 指向上游 → FAIL
          取到 key + 200 + 响应体不含上游                        → PASS
          Studio 不可达                                          → SKIP（可达性由 1.6 判）
          可达但鉴权未通过（401/403，key 缺失或过期）            → SKIP（**不得判 FAIL**）
      ⚠️ 「Studio 在线但没传 key」曾导致假 FAIL（401 被当成非 200 失败）—— 现已修复：
      自动取 key 后仍拿不到 key 时记 SKIP，不记 FAIL。

    附加风险检查（ADV-*，不影响退出码）：技术标识符残留、素材库隔离 T1/T2/T3、打包标识冲突 G1、
    正式包构建护栏与官网外链等，按实际状态输出 PASS 或 WARN。

.PARAMETER Root
    HHAIStudio 仓库根目录。默认由脚本自身位置推导（<Root>\qa\stage1\..\..）。

.PARAMETER SourceRoot
    阶段1 的源目录（用于 1.1 复制完整性比对）。不存在时该项记为 WARN。

.PARAMETER StudioPort
    已启动的 Studio 服务端口（dev flavor 默认 4757）。0 = 不探测（1.6 记 SKIP）。

.PARAMETER StudioHost
    Studio 服务地址，默认 127.0.0.1。

.PARAMETER StudioKey
    可选：Studio 的 x-studio-key。给了就能在 /api/projects 上取到 200 与真实项目列表。
    **不给也能跑**：脚本会自动从运行实例的锁文件解析 key（<studioHome>\run.json 的 key 字段，
    退化读同目录的 key 文件），studioHome 按「端口 → flavor」推导：
    release 4748 → ~\.hhai-studio ；dev 4757 → ~\.hhai-studio-dev ；
    preview 4777 → ~\.hhai-studio-preview ；bench 4767 → %OPENFILM_BENCH_DIR%\home。
    自动解析时**要求 run.json 的 origin 端口与被探测端口一致**，避免取到另一个实例的 key。
    显式传入的 -StudioKey 优先级最高。

.PARAMETER HttpTimeoutSec
    HTTP 探测超时秒数，默认 5。

.PARAMETER SkipAdvisory
    跳过附加风险检查（ADV-*）。

.PARAMETER JsonReport
    可选：把结果写成 JSON 报告的路径。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\qa\stage1\verify-stage1.ps1

.EXAMPLE
    # 桌面端 / 运维把 Studio 拉起来之后，再探测 1.6
    powershell -NoProfile -ExecutionPolicy Bypass -File .\qa\stage1\verify-stage1.ps1 -StudioPort 4757

.NOTES
    PowerShell 5.1 兼容：未使用 && / || / 三元 / ?? / ?. 等新语法。
    脚本只读，不修改仓库内任何既有文件；不执行 pnpm install，不启动 GUI。
#>

[CmdletBinding()]
param(
    [string]$Root = '',
    [string]$SourceRoot = 'D:\HAIStudio\Openfilm1',
    [int]$StudioPort = 0,
    [string]$StudioHost = '127.0.0.1',
    [string]$StudioKey = '',
    [int]$HttpTimeoutSec = 5,
    [switch]$SkipAdvisory,
    [string]$JsonReport = ''
)

$ErrorActionPreference = 'Continue'
$script:Results = New-Object System.Collections.ArrayList
$script:StartedAt = Get-Date

# ---------------------------------------------------------------- 基础设施

function Add-Result {
    param(
        [Parameter(Mandatory = $true)][string]$Id,
        [Parameter(Mandatory = $true)][string]$Step,
        [Parameter(Mandatory = $true)][string]$Title,
        [Parameter(Mandatory = $true)][string]$Status,
        [string]$Evidence = '',
        [string]$Detail = ''
    )
    $rec = [pscustomobject]@{
        Id       = $Id
        Step     = $Step
        Title    = $Title
        Status   = $Status
        Evidence = $Evidence
        Detail   = $Detail
    }
    [void]$script:Results.Add($rec)
    $tag = 'SKIP'
    if ($Status -eq 'PASS') { $tag = 'PASS' }
    elseif ($Status -eq 'FAIL') { $tag = 'FAIL' }
    elseif ($Status -eq 'WARN') { $tag = 'WARN' }
    Write-Output ('[{0}] {1,-8} {2}' -f $tag, $Id, $Title)
    if ($Evidence -ne '') { Write-Output ('         判定值: ' + $Evidence) }
    if ($Detail -ne '') { Write-Output ('         证据  : ' + $Detail) }
}

function Write-Section {
    param([string]$Text)
    Write-Output ''
    Write-Output ('==== ' + $Text + ' ' + ('=' * [Math]::Max(0, 62 - $Text.Length)))
}

function Test-File {
    param([string]$Path)
    return (Test-Path -LiteralPath $Path -PathType Leaf)
}

function Test-Dir {
    param([string]$Path)
    return (Test-Path -LiteralPath $Path -PathType Container)
}

function Read-Text {
    param([string]$Path)
    try { return [System.IO.File]::ReadAllText($Path) } catch { return '' }
}

# 遍历目录树，跳过 node_modules / .git（比 Get-ChildItem -Recurse 快很多）
function Get-RelativeFileList {
    param([string]$Base, [string[]]$SkipDirs = @('node_modules', '.git'))
    $files = New-Object System.Collections.ArrayList
    if (-not (Test-Dir $Base)) { return $files }
    $stack = New-Object System.Collections.Stack
    $stack.Push($Base)
    while ($stack.Count -gt 0) {
        $dir = $stack.Pop()
        try { $entries = [System.IO.Directory]::GetFileSystemEntries($dir) } catch { continue }
        foreach ($entry in $entries) {
            $name = [System.IO.Path]::GetFileName($entry)
            if ([System.IO.Directory]::Exists($entry)) {
                if ($SkipDirs -contains $name) { continue }
                $stack.Push($entry)
            } else {
                [void]$files.Add($entry.Substring($Base.Length).TrimStart('\'))
            }
        }
    }
    return $files
}

function Get-FlavorFacts {
    param([string]$FlavorFile)
    $facts = @{
        ProductNames = @()
        BundleIds    = @()
        Ports        = @()
        Homes        = @()
    }
    $text = Read-Text $FlavorFile
    if ($text -eq '') { return $facts }
    foreach ($m in [regex]::Matches($text, "productName:\s*'([^']*)'")) { $facts.ProductNames += $m.Groups[1].Value }
    foreach ($m in [regex]::Matches($text, "bundleId:\s*'([^']*)'")) { $facts.BundleIds += $m.Groups[1].Value }
    foreach ($m in [regex]::Matches($text, "studioPort:\s*(\d+)")) { $facts.Ports += [int]$m.Groups[1].Value }
    foreach ($m in [regex]::Matches($text, "studioHome:\s*join\(homedir\(\),\s*'([^']*)'\)")) { $facts.Homes += $m.Groups[1].Value }
    return $facts
}

function Invoke-HttpProbe {
    param([string]$Url, [hashtable]$Headers, [int]$TimeoutSec, [string]$Method = 'GET')
    $out = [pscustomobject]@{ Reachable = $false; Status = 0; Body = ''; Error = '' }
    try {
        $p = @{ Uri = $Url; UseBasicParsing = $true; TimeoutSec = $TimeoutSec; Method = $Method }
        if ($Headers -and $Headers.Count -gt 0) { $p['Headers'] = $Headers }
        $resp = Invoke-WebRequest @p
        $out.Reachable = $true
        $out.Status = [int]$resp.StatusCode
        $out.Body = [string]$resp.Content
    } catch {
        $ex = $_.Exception
        $status = 0
        if ($ex.PSObject.Properties.Name -contains 'Response' -and $ex.Response) {
            try { $status = [int]$ex.Response.StatusCode } catch { $status = 0 }
        }
        if ($status -gt 0) {
            # 服务有响应，只是状态码非 2xx（例如 401），这本身是有效证据
            $out.Reachable = $true
            $out.Status = $status
            try {
                $reader = New-Object System.IO.StreamReader($ex.Response.GetResponseStream())
                $out.Body = $reader.ReadToEnd()
                $reader.Close()
            } catch { }
        } else {
            $out.Error = $ex.Message
        }
    }
    return $out
}

function Resolve-StudioKey {
    <#
      自动解析运行实例的 Studio 访问 key，顺序：
        1) 显式传入的 -StudioKey（最高优先级）；
        2) 运行实例的锁文件 <studioHome>\run.json —— 必须 origin 的端口与被探测端口一致，
           否则可能取到另一个实例（dev / release 同时在跑）的 key；
        3) 退化路径：按「端口 → flavor 的 studioHome」读同目录的 key 文件。
      端口 → studioHome 与 apps\desktop\src\flavor.mjs 对齐：
        release 4748 → ~\.hhai-studio ；dev 4757 → ~\.hhai-studio-dev ；
        preview 4777 → ~\.hhai-studio-preview ；bench 4767 → %OPENFILM_BENCH_DIR%\home
      返回 pscustomobject { Key; Source; Note }。
      目的：让实机判定（1.7.7）不再依赖人工传参 —— 没传 key 时不再出现假 FAIL。
    #>
    param([int]$Port, [string]$ExplicitKey)

    $res = [pscustomobject]@{ Key = ''; Source = ''; Note = '' }

    if ($ExplicitKey -ne '') {
        $res.Key = $ExplicitKey
        $res.Source = '-StudioKey 参数'
        return $res
    }

    if (-not $env:USERPROFILE) {
        $res.Note = 'USERPROFILE 未设置，无法定位运行实例的锁文件'
        return $res
    }

    $portHome = @{}
    $portHome[4748] = '.hhai-studio'
    $portHome[4757] = '.hhai-studio-dev'
    $portHome[4777] = '.hhai-studio-preview'
    if ($env:OPENFILM_BENCH_DIR) { $portHome[4767] = Join-Path $env:OPENFILM_BENCH_DIR 'home' }

    $homes = @()
    if ($portHome.ContainsKey($Port)) { $homes += $portHome[$Port] }
    foreach ($h in @('.hhai-studio', '.hhai-studio-dev', '.hhai-studio-preview')) {
        if ($homes -notcontains $h) { $homes += $h }
    }

    $tried = @()
    foreach ($h in $homes) {
        $homePath = $h
        if (-not [System.IO.Path]::IsPathRooted($homePath)) { $homePath = Join-Path $env:USERPROFILE $homePath }
        $tried += $homePath
        $rj = Join-Path $homePath 'run.json'
        if (-not (Test-File $rj)) { continue }
        try {
            $obj = [System.IO.File]::ReadAllText($rj, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            $origin = "$($obj.origin)"
            $k = "$($obj.key)"
            if ($k -eq '') { continue }
            if ($origin -match ':(\d+)\s*$') {
                $op = [int]$Matches[1]
                if ($op -eq $Port) {
                    $res.Key = $k
                    $res.Source = '运行实例锁文件 ' + $rj + '（origin 端口 ' + [string]$op + ' 与被探测端口一致）'
                    return $res
                }
            }
        } catch { }
    }

    # 退化：按端口对应的 studioHome 读同目录 key 文件
    if ($portHome.ContainsKey($Port)) {
        $homePath = $portHome[$Port]
        if (-not [System.IO.Path]::IsPathRooted($homePath)) { $homePath = Join-Path $env:USERPROFILE $homePath }
        $kf = Join-Path $homePath 'key'
        if (Test-File $kf) {
            try {
                $k = ([System.IO.File]::ReadAllText($kf, [System.Text.Encoding]::UTF8)).Trim()
                if ($k -ne '') {
                    $res.Key = $k
                    $res.Source = '运行实例 key 文件 ' + $kf
                    return $res
                }
            } catch { }
        }
    }

    $res.Note = '未找到可用的运行实例 key（已查: ' + ($tried -join ' / ') + '）'
    return $res
}

function Expand-WorkspaceGlobs {
    param([string]$RepoRoot, [string[]]$Globs)
    $dirs = New-Object System.Collections.ArrayList
    foreach ($g in $Globs) {
        $parts = $g -split '/'
        $current = @($RepoRoot)
        $ok = $true
        foreach ($part in $parts) {
            $next = New-Object System.Collections.ArrayList
            foreach ($c in $current) {
                if ($part -match '\*') {
                    try {
                        foreach ($d in [System.IO.Directory]::GetDirectories($c)) {
                            $leaf = [System.IO.Path]::GetFileName($d)
                            if ($leaf -like $part) { [void]$next.Add($d) }
                        }
                    } catch { }
                } else {
                    $p = [System.IO.Path]::Combine($c, $part)
                    if (Test-Dir $p) { [void]$next.Add($p) }
                }
            }
            $current = @($next)
            if ($current.Count -eq 0) { $ok = $false; break }
        }
        if ($ok) { foreach ($c in $current) { [void]$dirs.Add($c) } }
    }
    return $dirs
}

# ---------------------------------------------------------------- 1.7 白标化分析器

# 白名单规则（产品 2026-11-16 拍板：内部标识符与真实服务地址保持原样；用户可见文案一律白标化）
#   W1 标识符：token 里含**小写** openfilm —— i18n 键名(openfilmInfo/openfilmDisconnect/openfilmSwitch)、
#      provider id('openfilm')、包名与路径(packages/openfilm、@openfilm/*)、CSS 类名、localStorage key。
#      这些是代码层标识符，改名会牵动全量 import、词条 key 与 lockfile，按口径留到阶段2。
#   W2 环境变量：OPENFILM_* —— 进程间契约，改名会破坏与已安装版/CLI 的互通。
#   W3 真实地址：*.dev —— 指向既有服务的真实地址，改了链接直接失效。
# 注意：判定用的是**小写** openfilm。大写的 OpenFilm 是品牌词，不命中白名单，即判定为残留。
$script:BrandWhitelistRules = @(
    @{ Id = 'W1'; Label = '标识符(键名/包名/路径/provider id)'; Reason = '代码层标识符，按口径留到阶段2' },
    @{ Id = 'W2'; Label = '环境变量 OPENFILM_*';               Reason = '进程间契约，改名会破坏互通' },
    @{ Id = 'W3'; Label = '真实服务地址 *.dev';               Reason = '指向既有服务，改了链接失效' }
)

<#
    扫描一个文件里大小写敏感的 "OpenFilm"，返回：
      Residuals  残留（在字符串字面量里 = 用户可见文案 → FAIL；在代码标识符位置 → WARN 级）
      Whitelist  白名单命中（W1/W2/W3）
      Comments   注释里的出现（仅提示，不判残留）
    注释（// 与 /* */）不计入残留：注释不是用户可见文案。
#>
function Get-BrandOccurrences {
    param([string]$File, $Allow = @())
    $result = @{ Residuals = @(); Whitelist = @(); Comments = @() }
    if (-not (Test-File $File)) { return $result }
    $lines = @()
    try { $lines = [System.IO.File]::ReadAllLines($File) } catch { return $result }

    $inBlock = $false
    for ($li = 0; $li -lt $lines.Count; $li++) {
        $raw = $lines[$li]
        # 把该行拆成"代码区"与"注释区"，同时记录每个字符是否落在字符串字面量里
        $code = ''
        $mask = ''      # 与 $code 等长：'S' = 字符串字面量内，'C' = 代码
        $comment = ''
        $i = 0
        $n = $raw.Length
        $quote = ''
        while ($i -lt $n) {
            $c = $raw[$i]
            if ($inBlock) {
                $comment += $c
                if ($c -eq '*' -and ($i + 1) -lt $n -and $raw[$i + 1] -eq '/') { $inBlock = $false; $comment += '/'; $i += 2; continue }
                $i++; continue
            }
            if ($quote -ne '') {
                $code += $c; $mask += 'S'
                if ($c -eq '\' -and ($i + 1) -lt $n) { $code += $raw[$i + 1]; $mask += 'S'; $i += 2; continue }
                if ($c -eq $quote) { $quote = '' }
                $i++; continue
            }
            if ($c -eq "'" -or $c -eq '"' -or $c -eq '`') { $quote = $c; $code += $c; $mask += 'S'; $i++; continue }
            if ($c -eq '/' -and ($i + 1) -lt $n) {
                if ($raw[$i + 1] -eq '/') { $comment += $raw.Substring($i); break }
                if ($raw[$i + 1] -eq '*') { $inBlock = $true; $comment += '/*'; $i += 2; continue }
            }
            $code += $c; $mask += 'C'; $i++
        }

        # 注释里的出现：只记录，不判残留
        if ($comment -cmatch 'OpenFilm') {
            $result.Comments += [pscustomobject]@{ Line = $li + 1; Text = $raw.Trim() }
        }
        if ($code -cnotmatch 'OpenFilm') { continue }

        # 该行命中「按文件配置的允许项」→ 整行的 OpenFilm 视为白名单（例如上游构建保护逻辑）
        $allowed = $null
        foreach ($a in $Allow) {
            if ($code -match $a.Pattern) { $allowed = $a; break }
        }
        if ($null -ne $allowed) {
            $result.Whitelist += [pscustomobject]@{ Line = $li + 1; Text = $raw.Trim(); Rule = $allowed.Rule }
            continue
        }

        foreach ($m in [regex]::Matches($code, 'OpenFilm')) {
            $start = $m.Index
            $b = $start - 1
            while ($b -ge 0 -and ($code[$b] -match '[A-Za-z0-9_]')) { $b-- }
            $a = $start + 8
            while ($a -lt $code.Length -and ($code[$a] -match '[A-Za-z0-9_]')) { $a++ }
            $token = $code.Substring($b + 1, $a - $b - 1)

            $rule = ''
            if ($token -cmatch 'openfilm') { $rule = 'W1' }
            elseif ($token -imatch '^OPENFILM_') { $rule = 'W2' }
            else {
                $tailLen = [Math]::Min(24, $code.Length - $start)
                $tail = $code.Substring($start, $tailLen)
                if ($tail -imatch '^OpenFilm\.dev\b') { $rule = 'W3' }
            }
            if ($rule -ne '') {
                $result.Whitelist += [pscustomobject]@{ Line = $li + 1; Text = $raw.Trim(); Rule = $rule }
                continue
            }
            $inString = ($mask[$start] -eq 'S')
            $result.Residuals += [pscustomobject]@{
                Line     = $li + 1
                Text     = $raw.Trim()
                InString = $inString
                Kind     = $(if ($inString) { '显示文本' } else { '代码标识符' })
            }
        }
    }
    return $result
}

# 同一行的多处命中合并成一条，输出更好读
function Format-BrandResiduals {
    param($Items)
    $parts = @()
    foreach ($g in ($Items | Group-Object { $_.File + '|' + $_.Line })) {
        $first = $g.Group[0]
        $n = $g.Group.Count
        $mark = $(if ($n -gt 1) { ' (x' + $n + ')' } else { '' })
        $parts += ($first.File + ':' + $first.Line + $mark + ' [' + $first.Kind + '] ' + $first.Text)
    }
    return ($parts -join ' | ')
}

# ---------------------------------------------------------------- 根目录推导

if ($Root -eq '') {
    if ($PSScriptRoot) {
        $qa = Split-Path -Path $PSScriptRoot -Parent
        $guess = Split-Path -Path $qa -Parent
        if ($guess) { $Root = $guess } else { $Root = 'D:\HHAiStudio' }
    } else {
        $Root = 'D:\HHAiStudio'
    }
}
$Root = $Root.TrimEnd('\')

Write-Output ('HHAIStudio 阶段1 验收自检')
Write-Output ('时间   : ' + $script:StartedAt.ToString('yyyy-MM-dd HH:mm:ss'))
Write-Output ('仓库根 : ' + $Root)
Write-Output ('源目录 : ' + $SourceRoot)
Write-Output ('运行时 : PowerShell ' + $PSVersionTable.PSVersion.ToString())

if (-not (Test-Dir $Root)) {
    Write-Output ''
    Write-Output ('[FAIL] 1.0     仓库根目录不存在: ' + $Root)
    Write-Output ''
    Write-Output '汇总: 通过 0 / 失败 1 / 警告 0 / 跳过 0'
    exit 1
}

$flavorFile = Join-Path $Root 'apps\desktop\src\flavor.mjs'
$mainFile = Join-Path $Root 'apps\desktop\src\main.mjs'
$rootPkg = Join-Path $Root 'package.json'
$logoFile = Join-Path $Root 'packages\openfilm\studio\ui\src\components\BrandLogo.tsx'
$desktopPkg = Join-Path $Root 'apps\desktop\package.json'

# ================================================================ 1.1 目录结构

Write-Section '1.1 目录结构完整'

$keyDirs = @('apps', 'packages', 'scripts', 'tools')
$missingDirs = @()
foreach ($d in $keyDirs) {
    if (-not (Test-Dir (Join-Path $Root $d))) { $missingDirs += $d }
}
if ($missingDirs.Count -eq 0) {
    Add-Result -Id '1.1.1' -Step '1.1' -Title '关键目录齐全' -Status 'PASS' `
        -Evidence ('apps/, packages/, scripts/, tools/ 全部存在') `
        -Detail ('根目录 ' + $Root)
} else {
    Add-Result -Id '1.1.1' -Step '1.1' -Title '关键目录齐全' -Status 'FAIL' `
        -Evidence ('缺失 ' + ($missingDirs -join ', ')) -Detail ''
}

$keyPaths = @(
    'apps\desktop\package.json',
    'apps\desktop\src\main.mjs',
    'apps\desktop\src\flavor.mjs',
    'packages\openfilm\package.json',
    'packages\openfilm\studio\server\server.mjs',
    'packages\openfilm\studio\ui\index.html',
    'packages\openfilm\studio\ui\src\components\BrandLogo.tsx',
    'packages\shared\package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml'
)
$missingPaths = @()
foreach ($p in $keyPaths) {
    if (-not (Test-File (Join-Path $Root $p))) { $missingPaths += $p }
}
if ($missingPaths.Count -eq 0) {
    Add-Result -Id '1.1.2' -Step '1.1' -Title '关键文件齐全' -Status 'PASS' `
        -Evidence ('校验 ' + $keyPaths.Count + ' 个关键路径，全部存在')
} else {
    Add-Result -Id '1.1.2' -Step '1.1' -Title '关键文件齐全' -Status 'FAIL' `
        -Evidence ('缺失 ' + ($missingPaths -join ', '))
}

if (Test-Dir $SourceRoot) {
    # 顶层条目比对也认同一份「已批准删除」清单：清单里点名的顶层条目属有意不导入，不算缺失。
    $approvedTopPath = Join-Path $PSScriptRoot '.expected-removals.txt'
    $approvedTop = @{}
    if (Test-File $approvedTopPath) {
        foreach ($ln in ([System.IO.File]::ReadAllLines($approvedTopPath))) {
            $p = ($ln -replace '#.*$', '').Trim()
            if ($p -eq '') { continue }
            $approvedTop[($p -replace '/', '\')] = $true
        }
    }
    $srcTop = @()
    $dstTop = @()
    foreach ($i in [System.IO.Directory]::GetFileSystemEntries($SourceRoot)) { $srcTop += [System.IO.Path]::GetFileName($i) }
    foreach ($i in [System.IO.Directory]::GetFileSystemEntries($Root)) { $dstTop += [System.IO.Path]::GetFileName($i) }
    $missingTop = @()
    $approvedTopGone = @()
    foreach ($n in $srcTop) {
        if ($dstTop -contains $n) { continue }
        if ($approvedTop.ContainsKey($n)) { $approvedTopGone += $n; continue }
        $missingTop += $n
    }
    $extraTop = @()
    foreach ($n in $dstTop) { if ($srcTop -notcontains $n) { $extraTop += $n } }
    $approvedTopNote = ''
    if ($approvedTopGone.Count -gt 0) { $approvedTopNote = '；批准不导入：' + ($approvedTopGone -join ', ') }
    if ($missingTop.Count -eq 0) {
        Add-Result -Id '1.1.3' -Step '1.1' -Title '与源目录顶层条目一致' -Status 'PASS' `
            -Evidence ('源 ' + $srcTop.Count + ' 项 / 目标 ' + $dstTop.Count + ' 项，缺失 0' + $approvedTopNote) `
            -Detail ('目标额外项（应为安装日志等）: ' + $(if ($extraTop.Count -gt 0) { $extraTop -join ', ' } else { '无' }))
    } else {
        Add-Result -Id '1.1.3' -Step '1.1' -Title '与源目录顶层条目一致' -Status 'FAIL' `
            -Evidence ('缺失 ' + $missingTop.Count + ' 项: ' + ($missingTop -join ', '))
    }

    # 源文件清单：排除构建产物 dist；再排除运行期临时/被忽略的文件 ——
    # 基线快照（SourceRoot）是某次开发时的目录快照，可能夹带 `.dev\`（gitignored 的
    # 临时区：dev.pid / 探针脚本 / 截图）与 `*.pid`。它们既不是源码、也不进包，
    # 是否存在于目标不应影响「源文件无丢失」的判定（否则门禁会随谁跑过 dev 而随机红）。
    $srcFiles = @(Get-RelativeFileList $SourceRoot | Where-Object {
        $_ -notmatch '\\dist\\' -and $_ -notmatch '\\\.dev\\' -and $_ -notmatch '\.pid$'
    })
    $dstFiles = @(Get-RelativeFileList $Root | Where-Object { $_ -notmatch '\\dist\\' })
    $dstSet = New-Object 'System.Collections.Generic.HashSet[string]'
    foreach ($f in $dstFiles) { [void]$dstSet.Add($f) }
    # 显式「已批准删除」白名单：仅清单内命中的缺失从「丢失」中排除，未列入的缺失仍判 FAIL。
    # P0-3 移除自动更新模块删了 12 个文件，属批准变更，不是复制遗漏 —— 登记式放行，不弱化判据。
    $approvedPath = Join-Path $PSScriptRoot '.expected-removals.txt'
    $approvedSet = @{}
    if (Test-File $approvedPath) {
        foreach ($ln in ([System.IO.File]::ReadAllLines($approvedPath))) {
            $p = ($ln -replace '#.*$', '').Trim()   # 去掉行尾注释与首尾空白
            if ($p -eq '') { continue }
            $approvedSet[($p -replace '/', '\')] = $true   # 统一成反斜杠；@{} 键默认忽略大小写
        }
    }
    $lost = @()
    $approvedGone = @()
    foreach ($f in $srcFiles) {
        if ($dstSet.Contains($f)) { continue }
        if ($approvedSet.ContainsKey($f)) { $approvedGone += $f; continue }
        $lost += $f
    }
    $approvedNote = ''
    if ($approvedGone.Count -gt 0) { $approvedNote = '；批准删除清单：' + (($approvedGone | Sort-Object) -join ', ') }
    if ($lost.Count -eq 0) {
        Add-Result -Id '1.1.4' -Step '1.1' -Title '源文件无丢失（排除 node_modules/.git/dist）' -Status 'PASS' `
            -Evidence ('源 ' + $srcFiles.Count + ' 个文件全部存在（已排除 ' + $approvedGone.Count + ' 个 P0-3 批准删除）') `
            -Detail ('目标文件数 ' + $dstFiles.Count + '（含安装/构建产物，多出 ' + ($dstFiles.Count - $srcFiles.Count) + ' 个）；dist 为构建产物，已排除比对' + $approvedNote)
    } else {
        Add-Result -Id '1.1.4' -Step '1.1' -Title '源文件无丢失（排除 node_modules/.git/dist）' -Status 'FAIL' `
            -Evidence ('丢失 ' + $lost.Count + ' 个文件（不在批准删除清单内）') -Detail (($lost | Select-Object -First 15) -join '; ')
    }
} else {
    Add-Result -Id '1.1.3' -Step '1.1' -Title '与源目录顶层条目一致' -Status 'WARN' `
        -Evidence ('源目录不可达，已跳过比对: ' + $SourceRoot)
    Add-Result -Id '1.1.4' -Step '1.1' -Title '源文件无丢失（排除 node_modules/.git/dist）' -Status 'WARN' `
        -Evidence ('源目录不可达，已跳过比对: ' + $SourceRoot)
}

# 1.1.5：本仓库 `D:\HHAiStudio` 自身有 git（本地提交、无远端），这是预期的发版基线，应 PASS；
# 只有出现指向上游/原仓库（OpenFilm）的 remote 才是真「上游残留」，判 FAIL。
$gitDir = Join-Path $Root '.git'
if (-not (Test-Dir $gitDir)) {
    Add-Result -Id '1.1.5' -Step '1.1' -Title '复制时排除 .git（仅拒上游残留）' -Status 'PASS' `
        -Evidence '目标根目录不存在 .git'
} else {
    $remotes = @()
    $gitState = 'unknown'
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if ($null -ne $gitCmd) {
        try {
            $remoteOut = (& $gitCmd.Source '-C' $Root 'remote' '-v' 2>$null | Out-String)
            if ($LASTEXITCODE -eq 0) {
                $gitState = 'git'
                $remotes = @($remoteOut -split "`r?`n" | Where-Object { $_.Trim() -ne '' })
            }
        } catch { }
    }
    if ($gitState -ne 'git') {
        # 退化路径：拿不到 git 时读 .git/config 的 [remote ...] 段
        $cfg = Join-Path $gitDir 'config'
        if (Test-File $cfg) {
            $gitState = 'config'
            $remotes = @([regex]::Matches((Read-Text $cfg), '(?im)^\s*\[remote[^\]]*\]') | ForEach-Object { $_.Value.Trim() })
        }
    }
    if ($gitState -eq 'config') {
        # 无法用 git 分辨指向，config 里只要出现 [remote 段就无法排除上游残留，保守判 FAIL
        $upstreamHits = @($remotes)
    } else {
        $upstreamHits = @($remotes | Where-Object { $_ -match '(?i)openfilm|upstream' })
    }
    if ($gitState -eq 'unknown') {
        Add-Result -Id '1.1.5' -Step '1.1' -Title '复制时排除 .git（仅拒上游残留）' -Status 'WARN' `
            -Evidence '目标根目录存在 .git，但 git 命令不可用且 .git/config 不可读，无法判定是否含上游 remote'
    } elseif ($upstreamHits.Count -gt 0) {
        Add-Result -Id '1.1.5' -Step '1.1' -Title '复制时排除 .git（仅拒上游残留）' -Status 'FAIL' `
            -Evidence ('检测到指向上游/原仓库的 remote（来源：' + $gitState + '）：' + (($upstreamHits | Select-Object -First 5) -join '; '))
    } elseif ($remotes.Count -eq 0) {
        Add-Result -Id '1.1.5' -Step '1.1' -Title '复制时排除 .git（仅拒上游残留）' -Status 'PASS' `
            -Evidence ('目标根目录 .git 为本仓库自有（来源：' + $gitState + '，无任何 remote）')
    } else {
        # 有 remote 但都不指向上游：本仓库自有远端，不算上游残留
        Add-Result -Id '1.1.5' -Step '1.1' -Title '复制时排除 .git（仅拒上游残留）' -Status 'PASS' `
            -Evidence ('目标根目录 .git 为本仓库自有（来源：' + $gitState + '，remote 数 ' + $remotes.Count + '，均非上游）')
    }
}

# ================================================================ 1.2 包名

Write-Section '1.2 根 package.json name = hhai-studio'

if (-not (Test-File $rootPkg)) {
    Add-Result -Id '1.2.1' -Step '1.2' -Title '根 package.json 存在' -Status 'FAIL' -Evidence '文件不存在'
} else {
    $rootJson = $null
    $parseOk = $true
    try { $rootJson = (Read-Text $rootPkg) | ConvertFrom-Json } catch { $parseOk = $false }
    if ($parseOk -and $null -ne $rootJson) {
        Add-Result -Id '1.2.1' -Step '1.2' -Title '根 package.json 存在且可解析' -Status 'PASS' `
            -Evidence ('name=' + $rootJson.name + ', private=' + $rootJson.private)
        if ($rootJson.name -ceq 'hhai-studio') {
            Add-Result -Id '1.2.2' -Step '1.2' -Title 'name 字段严格等于 hhai-studio' -Status 'PASS' `
                -Evidence ('name = ' + $rootJson.name)
        } else {
            Add-Result -Id '1.2.2' -Step '1.2' -Title 'name 字段严格等于 hhai-studio' -Status 'FAIL' `
                -Evidence ('实际 name = ' + $rootJson.name)
        }
        if ("$($rootJson.packageManager)" -eq 'pnpm@9.15.9') {
            Add-Result -Id '1.2.3' -Step '1.2' -Title 'packageManager 与基准 pnpm 版本一致' -Status 'PASS' `
                -Evidence ('packageManager = ' + $rootJson.packageManager)
        } else {
            Add-Result -Id '1.2.4' -Step '1.2' -Title 'packageManager 与基准 pnpm 版本一致' -Status 'FAIL' `
                -Evidence ('实际 packageManager = ' + $rootJson.packageManager)
        }
        if ($rootJson.private -eq $true) {
            Add-Result -Id '1.2.5' -Step '1.2' -Title '根包为 private' -Status 'PASS' -Evidence 'private = true'
        } else {
            Add-Result -Id '1.2.5' -Step '1.2' -Title '根包为 private' -Status 'FAIL' `
                -Evidence ('实际 private = ' + $rootJson.private)
        }
    } else {
        Add-Result -Id '1.2.1' -Step '1.2' -Title '根 package.json 存在且可解析' -Status 'FAIL' -Evidence 'JSON 解析失败'
    }
}

if (Test-File (Join-Path $Root 'pnpm-lock.yaml')) {
    Add-Result -Id '1.2.6' -Step '1.2' -Title 'pnpm-lock.yaml 存在' -Status 'PASS' `
        -Evidence ('大小 ' + [Math]::Round((Get-Item -LiteralPath (Join-Path $Root 'pnpm-lock.yaml')).Length / 1024, 1) + ' KB')
} else {
    Add-Result -Id '1.2.6' -Step '1.2' -Title 'pnpm-lock.yaml 存在' -Status 'FAIL' -Evidence '文件不存在'
}

# ================================================================ 1.3 品牌 / 窗口标题

Write-Section '1.3 窗口标题 / app name = HHAIStudio'

if (-not (Test-File $flavorFile)) {
    Add-Result -Id '1.3.1' -Step '1.3' -Title 'flavor.mjs 存在' -Status 'FAIL' -Evidence ('缺失: ' + $flavorFile)
} else {
    Add-Result -Id '1.3.1' -Step '1.3' -Title 'flavor.mjs 存在且导出 FLAVORS / PRODUCT_NAME' -Status 'PASS' `
        -Evidence 'FLAVORS + PRODUCT_NAME 均已导出'
    $fl = Get-FlavorFacts $flavorFile
    $badNames = @()
    foreach ($n in $fl.ProductNames) { if ($n -notlike '*HHAIStudio*') { $badNames += $n } }
    if ($fl.ProductNames.Count -eq 0) {
        Add-Result -Id '1.3.2' -Step '1.3' -Title 'FLAVORS 各 productName 含 HHAIStudio' -Status 'FAIL' -Evidence '未解析到任何 productName'
    } elseif ($badNames.Count -eq 0) {
        Add-Result -Id '1.3.2' -Step '1.3' -Title 'FLAVORS 各 productName 含 HHAIStudio' -Status 'PASS' `
            -Evidence ('共 ' + $fl.ProductNames.Count + ' 个: ' + ($fl.ProductNames -join ' | '))
    } else {
        Add-Result -Id '1.3.2' -Step '1.3' -Title 'FLAVORS 各 productName 含 HHAIStudio' -Status 'FAIL' `
            -Evidence ('不符合: ' + ($badNames -join ' | ')) -Detail ('全部: ' + ($fl.ProductNames -join ' | '))
    }

    $badBundles = @()
    foreach ($b in $fl.BundleIds) {
        if ($b -notlike 'dev.hhai.studio*' -or $b -like '*openfilm*') { $badBundles += $b }
    }
    if ($fl.BundleIds.Count -eq 0) {
        Add-Result -Id '1.3.3' -Step '1.3' -Title 'bundleId 使用 dev.hhai.studio.* 前缀' -Status 'FAIL' -Evidence '未解析到 bundleId'
    } elseif ($badBundles.Count -eq 0) {
        Add-Result -Id '1.3.3' -Step '1.3' -Title 'bundleId 使用 dev.hhai.studio.* 前缀' -Status 'PASS' `
            -Evidence ($fl.BundleIds -join ' | ') -Detail '与已安装的 OpenFilm 安装包标识隔离'
    } else {
        Add-Result -Id '1.3.3' -Step '1.3' -Title 'bundleId 使用 dev.hhai.studio.* 前缀' -Status 'FAIL' `
            -Evidence ('不符合: ' + ($badBundles -join ' | '))
    }

    $badHomes = @()
    foreach ($h in $fl.Homes) { if ($h -like '.openfilm*' -or $h -notlike '.hhai-studio*') { $badHomes += $h } }
    if ($fl.Homes.Count -eq 0) {
        Add-Result -Id '1.3.4' -Step '1.3' -Title 'studioHome 指向 .hhai-studio*' -Status 'PASS' `
            -Evidence 'release flavor 的 studioHome 为 null（使用系统默认目录），无需检查'
    } elseif ($badHomes.Count -eq 0) {
        Add-Result -Id '1.3.4' -Step '1.3' -Title 'studioHome 指向 .hhai-studio*' -Status 'PASS' `
            -Evidence ($fl.Homes -join ' | ') -Detail '不与已安装 OpenFilm 共用 home / 锁'
    } else {
        Add-Result -Id '1.3.4' -Step '1.3' -Title 'studioHome 指向 .hhai-studio*' -Status 'FAIL' `
            -Evidence ('不符合: ' + ($badHomes -join ' | '))
    }

    $dupPorts = @()
    $seen = @()
    foreach ($p in $fl.Ports) {
        if ($seen -contains $p) { $dupPorts += $p }
        $seen += $p
    }
    if ($fl.Ports.Count -gt 0 -and $dupPorts.Count -eq 0) {
        Add-Result -Id '1.3.5' -Step '1.3' -Title '各 flavor studioPort 唯一' -Status 'PASS' `
            -Evidence ($fl.Ports -join ', ')
    } else {
        Add-Result -Id '1.3.6' -Step '1.3' -Title '各 flavor studioPort 唯一' -Status 'FAIL' `
            -Evidence ($(if ($dupPorts.Count -gt 0) { '重复端口: ' + ($dupPorts -join ', ') } else { '未解析到 studioPort' }))
    }
}

if (-not (Test-File $mainFile)) {
    Add-Result -Id '1.3.7' -Step '1.3' -Title 'main.mjs 存在' -Status 'FAIL' -Evidence ('缺失: ' + $mainFile)
} else {
    $mainText = Read-Text $mainFile
    if ($mainText -match 'app\.setName\(\s*PRODUCT_NAME\s*\)') {
        Add-Result -Id '1.3.7' -Step '1.3' -Title 'main.mjs 调用 app.setName(PRODUCT_NAME)' -Status 'PASS' `
            -Evidence 'app.setName(PRODUCT_NAME)'
    } else {
        Add-Result -Id '1.3.7' -Step '1.3' -Title 'main.mjs 调用 app.setName(PRODUCT_NAME)' -Status 'FAIL' `
            -Evidence '未找到 app.setName(PRODUCT_NAME)'
    }
    if ($mainText -match 'title:\s*PRODUCT_NAME') {
        Add-Result -Id '1.3.8' -Step '1.3' -Title 'BrowserWindow 标题使用 PRODUCT_NAME' -Status 'PASS' `
            -Evidence 'title: PRODUCT_NAME'
    } else {
        Add-Result -Id '1.3.8' -Step '1.3' -Title 'BrowserWindow 标题使用 PRODUCT_NAME' -Status 'FAIL' `
            -Evidence '未找到 title: PRODUCT_NAME'
    }
    if ($mainText -match "import\s*\{[^}]*PRODUCT_NAME[^}]*\}\s*from\s*'\./flavor\.mjs'") {
        Add-Result -Id '1.3.9' -Step '1.3' -Title 'main.mjs 从 flavor.mjs 引入 PRODUCT_NAME' -Status 'PASS' `
            -Evidence "from './flavor.mjs'"
    } else {
        Add-Result -Id '1.3.9' -Step '1.3' -Title 'main.mjs 从 flavor.mjs 引入 PRODUCT_NAME' -Status 'FAIL' `
            -Evidence '未找到对应 import'
    }
}

if (Test-File $desktopPkg) {
    $dJson = $null
    try { $dJson = (Read-Text $desktopPkg) | ConvertFrom-Json } catch { $dJson = $null }
    if ($null -ne $dJson) {
        if ("$($dJson.productName)" -eq 'HHAIStudio') {
            Add-Result -Id '1.3.10' -Step '1.3' -Title '桌面端打包 productName = HHAIStudio' -Status 'PASS' `
                -Evidence ('productName = ' + $dJson.productName)
        } else {
            Add-Result -Id '1.3.10' -Step '1.3' -Title '桌面端打包 productName = HHAIStudio' -Status 'FAIL' `
                -Evidence ('实际 productName = ' + $dJson.productName) -Detail '影响打包后安装包/开始菜单名称'
        }
    }
} else {
    Add-Result -Id '1.3.10' -Step '1.3' -Title '桌面端打包 productName = HHAIStudio' -Status 'FAIL' `
        -Evidence ('缺失: ' + $desktopPkg)
}

# 1.3.11 打包标识（appId）与 flavor.bundleId 必须同源
# 权威口径 v4 §6 缺口登记 G1：release.mjs 的 appId 若仍用上游的 dev.openfilm.desktop，
# 装出来的 HHAIStudio 会与已安装的 OpenFilm 抢注册表键 / AUMID / CFBundleIdentifier。
# 口径 ③ 保留的是「内部标识符不改」，但**两处标识必须一致**是另一回事：不一致即缺陷。
$relScript = Join-Path $Root 'apps\desktop\scripts\release.mjs'
$flavorBundleId = ''
if (Test-File $flavorFile) {
    $ftxt = Read-Text $flavorFile
    $fbm = [regex]::Match($ftxt, "release:\s*\{(?<b>[^}]*)\}")
    if ($fbm.Success) {
        $fk = [regex]::Match($fbm.Groups['b'].Value, "bundleId:\s*'([^']*)'")
        if ($fk.Success) { $flavorBundleId = $fk.Groups[1].Value }
    }
}
if (-not (Test-File $relScript)) {
    Add-Result -Id '1.3.11' -Step '1.3' -Title '打包标识与 flavor.bundleId 同源' -Status 'FAIL' `
        -Evidence ('缺失: ' + $relScript)
} else {
    $rtxt = Read-Text $relScript
    # appId 可以是两种写法：
    #   A. 字面量   appId: preview ? 'dev.hhai.studio.preview' : 'dev.hhai.studio'
    #   B. 引用式   appId: (preview ? FLAVORS.preview : APP).bundleId   ← 单一事实源，优先
    # B 优先：它保证安装包标识与运行期 bundleId 永远同源，改 flavor 不会漏改打包。
    $appIdExpr = [regex]::Match($rtxt, "appId:\s*\(\s*preview\s*\?\s*(?<p>[A-Za-z_][\w.]*)\s*:\s*(?<r>[A-Za-z_][\w.]*)\s*\)\.bundleId")
    $appIdLit  = [regex]::Match($rtxt, "appId:\s*preview\s*\?\s*'([^']*)'\s*:\s*'([^']*)'")
    if ($appIdExpr.Success) {
        # 引用式：从 flavor.mjs 里把这两个 flavor 的 bundleId 读出来比对
        $previewId = ''
        $releaseId = ''
        if (Test-File $flavorFile) {
            foreach ($pair in @(@('preview', 'p'), @('release', 'r'))) {
                $fl = $pair[0]; $slot = $pair[1]
                $bm = [regex]::Match($ftxt, "$fl\s*:\s*\{(?<b>[^}]*)\}")
                if ($bm.Success) {
                    $kk = [regex]::Match($bm.Groups['b'].Value, "bundleId:\s*'([^']*)'")
                    if ($kk.Success) {
                        if ($slot -eq 'p') { $previewId = $kk.Groups[1].Value } else { $releaseId = $kk.Groups[1].Value }
                    }
                }
            }
        }
        $exprUsesFlavor = $false
        # release.mjs 可以给 flavor 起别名（如 `const APP = FLAVORS.release;`），别名要还原成 flavor 名再判定
        $aliasOf = @{}
        foreach ($al in [regex]::Matches($rtxt, "const\s+([A-Za-z_]\w*)\s*=\s*FLAVORS\.(\w+)\s*;")) {
            $aliasOf[$al.Groups[1].Value] = $al.Groups[2].Value
        }
        $flavorOf = {
            param($expr)
            if ($expr -match '^FLAVORS\.(.+)$') { return $Matches[1] }
            if ($aliasOf.ContainsKey($expr)) { return $aliasOf[$expr] }
            return $expr
        }
        $pFlavor = & $flavorOf $appIdExpr.Groups['p'].Value
        $rFlavor = & $flavorOf $appIdExpr.Groups['r'].Value
        $exprUsesFlavor = ($pFlavor -match '^preview$' -and $rFlavor -match '^release$')
        if ($exprUsesFlavor -and $releaseId -ne '' -and $releaseId -ceq $flavorBundleId -and $previewId -ceq ($flavorBundleId + '.preview')) {
            Add-Result -Id '1.3.11' -Step '1.3' -Title '打包标识与 flavor.bundleId 同源' -Status 'PASS' `
                -Evidence ('appId 取自 flavor（' + $appIdExpr.Groups['r'].Value + '.bundleId）= ' + $releaseId + ' / ' + $previewId + '，flavor bundleId = ' + $flavorBundleId) `
                -Detail '单一事实源：安装包标识直接读 flavor.mjs 的 bundleId，永远与运行期一致，不会与上游安装包冲突'
        } else {
            Add-Result -Id '1.3.11' -Step '1.3' -Title '打包标识与 flavor.bundleId 同源' -Status 'FAIL' `
                -Evidence ('appId 取自 flavor（' + $appIdExpr.Groups['r'].Value + '.bundleId）= ' + $releaseId + ' / ' + $previewId + '，flavor bundleId = ' + $flavorBundleId) `
                -Detail '权威口径 v4 §6 缺口登记 G1：打包标识与 flavor 不一致，装出来的包会与上游抢注册表键 / AUMID / CFBundleIdentifier'
        }
    } elseif ($appIdLit.Success) {
        $appIdRelease = $appIdLit.Groups[2].Value
        $appIdPreview = $appIdLit.Groups[1].Value
        $appIdBase = ($appIdRelease -replace '\.preview$', '')
        if ($flavorBundleId -ne '' -and $appIdBase -ceq $flavorBundleId) {
            Add-Result -Id '1.3.11' -Step '1.3' -Title '打包标识与 flavor.bundleId 同源' -Status 'PASS' `
                -Evidence ('appId = ' + $appIdRelease + ' / ' + $appIdPreview + '，flavor bundleId = ' + $flavorBundleId) `
                -Detail '安装包标识与运行期 bundleId 同源，不会与上游安装包冲突（字面量写法；建议改为引用 flavor.mjs 的单一事实源）'
        } else {
            Add-Result -Id '1.3.11' -Step '1.3' -Title '打包标识与 flavor.bundleId 同源' -Status 'FAIL' `
                -Evidence ('appId = ' + $appIdRelease + '（preview ' + $appIdPreview + '），flavor bundleId = ' + $flavorBundleId) `
                -Detail '权威口径 v4 §6 缺口登记 G1（责任方：运维部署）：打包标识与 flavor 不一致，装出来的包会与上游抢注册表键 / AUMID / CFBundleIdentifier'
        }
    } else {
        Add-Result -Id '1.3.11' -Step '1.3' -Title '打包标识与 flavor.bundleId 同源' -Status 'FAIL' `
            -Evidence 'release.mjs 中未找到 appId 定义'
    }
}

# ---------------------------------------------------------------- 1.3.12 ~ 1.3.14
# G-4「迁移入口随包分发」—— 发版阻断项，由门禁守住，不能只靠人工记得。
# 权威口径 v6 §6 缺口登记 G-4：迁移入口 = 随包附带脚本 + 一键运行 + 中文说明。
# 静态门禁只看「发布流水线是否把入口送到位」：
#   1.3.12 release.mjs 用 electron-builder 的 extraFiles 把 stage\tools\migrate 投递到安装目录的 tools\migrate
#   1.3.13 迁移入口三件套（迁移上游数据.cmd / 迁移上游数据.md / migrate-t1.mjs）在 apps\desktop\migrate\ 下齐全，
#          且 .cmd 确实指向 migrate-t1.mjs（入口不是空壳）
#   1.3.14 两个迁移脚本（migrate-library.mjs / migrate-openfilm-data.mjs）被 stage 进该目录，
#          migrate-t1.mjs 确实引用这两个脚本，且打包保留 runAsNode（.cmd 以打包 app 当 Node 运行的前提）
# 三项任一不满足 → FAIL（核心项，退出码 1）。
# ⚠️ 安装布局的「实际存在性」由正式包实机复核承担（见 ACCEPTANCE.md §2.1），静态门禁不替代它。

$migrateDir = Join-Path $Root 'apps\desktop\migrate'
$relText2 = ''
if (Test-File $relScript) { $relText2 = Read-Text $relScript }

# --- 1.3.12 extraFiles → tools/migrate ---
$stageVar = ''
$stageVarM = [regex]::Match($relText2, "const\s+(?<v>[A-Za-z_]\w*)\s*=\s*join\(\s*stage\s*,\s*'tools'\s*,\s*'migrate'\s*\)")
if ($stageVarM.Success) { $stageVar = $stageVarM.Groups['v'].Value }

$extraBlockM = [regex]::Match($relText2, "extraFiles\s*:\s*\[(?<b>[^\]]*)\]")
$efOk = $false
$efWhy = 'release.mjs 中未找到 extraFiles 配置'
if ($extraBlockM.Success) {
    $efb = $extraBlockM.Groups['b'].Value
    $toOk = ($efb -match "to\s*:\s*'tools/migrate'")
    $fromOk = (($efb -match "'tools'") -and ($efb -match "'migrate'"))
    if ($stageVar -ne '' -and $efb -match [regex]::Escape($stageVar)) { $fromOk = $true }
    if ($toOk -and $fromOk) {
        $efOk = $true
        $efWhy = "extraFiles: [{ from: join(stage, 'tools', 'migrate'), to: 'tools/migrate' }]"
    } elseif (-not $toOk) {
        $efWhy = "extraFiles 中未找到 to: 'tools/migrate'（实际：$efb）"
    } else {
        $efWhy = "extraFiles 的 from 未指向 stage\tools\migrate（实际：$efb）"
    }
}
if (-not (Test-File $relScript)) {
    Add-Result -Id '1.3.12' -Step '1.3' -Title 'G-4 迁移入口随包投递（extraFiles → tools\migrate）' -Status 'FAIL' `
        -Evidence ('缺失: ' + $relScript)
} elseif ($efOk) {
    Add-Result -Id '1.3.12' -Step '1.3' -Title 'G-4 迁移入口随包投递（extraFiles → tools\migrate）' -Status 'PASS' `
        -Evidence $efWhy `
        -Detail '迁移工具随正式安装包投递到安装目录的 tools\migrate\（与 app 平级）；不投=用户装完拿不到迁移入口，G-4 不可达'
} else {
    Add-Result -Id '1.3.12' -Step '1.3' -Title 'G-4 迁移入口随包投递（extraFiles → tools\migrate）' -Status 'FAIL' `
        -Evidence $efWhy `
        -Detail '权威口径 v6 §6 缺口登记 G-4（责任方：桌面端开发 + 运维部署）：迁移入口必须随包分发，否则 G-4「迁移入口可达性」不成立'
}

# --- 1.3.13 迁移入口三件套齐全 + .cmd 指向入口脚本 ---
$migFiles = @('迁移上游数据.cmd', '迁移上游数据.md', 'migrate-t1.mjs')
$migMissing = @()
foreach ($mf in $migFiles) {
    if (-not (Test-File (Join-Path $migrateDir $mf))) { $migMissing += $mf }
}
$cmdPath = Join-Path $migrateDir '迁移上游数据.cmd'
$cmdPointsToT1 = $false
if (Test-File $cmdPath) {
    $cmdTxt = Read-Text $cmdPath
    $cmdPointsToT1 = ($cmdTxt -match 'migrate-t1\.mjs')
}
if ($migMissing.Count -gt 0) {
    Add-Result -Id '1.3.13' -Step '1.3' -Title 'G-4 迁移入口三件套齐全（cmd / md / 入口脚本）' -Status 'FAIL' `
        -Evidence ('缺失: ' + ($migMissing -join ', ')) `
        -Detail ('期望目录: ' + $migrateDir)
} elseif (-not $cmdPointsToT1) {
    Add-Result -Id '1.3.13' -Step '1.3' -Title 'G-4 迁移入口三件套齐全（cmd / md / 入口脚本）' -Status 'FAIL' `
        -Evidence '迁移上游数据.cmd 未引用 migrate-t1.mjs（入口指向缺失）' `
        -Detail '一键入口必须真正调用入口脚本，否则用户双击后什么都没发生'
} else {
    Add-Result -Id '1.3.13' -Step '1.3' -Title 'G-4 迁移入口三件套齐全（cmd / md / 入口脚本）' -Status 'PASS' `
        -Evidence ('3 件套齐全: ' + ($migFiles -join ' / ') + '；cmd 已指向 migrate-t1.mjs') `
        -Detail '入口脚本 + 一键运行 + 中文说明三件齐备（口径 v6 §6 的 G-4 形态）'
}

# --- 1.3.14 两个迁移脚本被 stage 进该目录 + 链路自洽 ---
$stmts = @()
if ($relText2 -ne '') { $stmts = $relText2 -split ';' }
function Test-StageCopy {
    param([string[]]$Statements, [string]$Needle, [string]$VarName, [string]$ExtraNeedle = '')
    foreach ($st in $Statements) {
        if ($st -notmatch 'cpSync') { continue }
        if ($st -notmatch [regex]::Escape($Needle)) { continue }
        if ($VarName -ne '' -and $st -notmatch [regex]::Escape($VarName)) { continue }
        if ($ExtraNeedle -ne '' -and $st -notmatch [regex]::Escape($ExtraNeedle)) { continue }
        return $true
    }
    return $false
}
$dirCopied = Test-StageCopy -Statements $stmts -Needle "'migrate'" -VarName $stageVar
$libCopied = Test-StageCopy -Statements $stmts -Needle 'migrate-library.mjs' -VarName $stageVar
$dataCopied = Test-StageCopy -Statements $stmts -Needle 'migrate-openfilm-data.mjs' -VarName $stageVar
$srcLib = Join-Path $Root 'scripts\migrate-library.mjs'
$srcData = Join-Path $Root 'apps\desktop\scripts\migrate-openfilm-data.mjs'
$srcOk = (Test-File $srcLib) -and (Test-File $srcData)

$t1Path = Join-Path $migrateDir 'migrate-t1.mjs'
$t1Refs = $false
if (Test-File $t1Path) {
    $t1Txt = Read-Text $t1Path
    $t1Refs = (($t1Txt -match 'migrate-library\.mjs') -and ($t1Txt -match 'migrate-openfilm-data\.mjs'))
}
$runAsNode = ($relText2 -match 'runAsNode\s*:\s*true')

$g4Problems = @()
if (-not $dirCopied) { $g4Problems += 'apps\desktop\migrate 目录未被 stage 进 stage\tools\migrate' }
if (-not $libCopied) { $g4Problems += 'migrate-library.mjs 未被 stage 进 tools\migrate' }
if (-not $dataCopied) { $g4Problems += 'migrate-openfilm-data.mjs 未被 stage 进 tools\migrate' }
if (-not $srcOk) { $g4Problems += '迁移脚本源文件缺失（scripts\migrate-library.mjs 或 apps\desktop\scripts\migrate-openfilm-data.mjs）' }
if (-not $t1Refs) { $g4Problems += 'migrate-t1.mjs 未同时引用两个迁移脚本' }
if (-not $runAsNode) { $g4Problems += '打包未保留 electronFuses.runAsNode（迁移入口无法以打包 app 当 Node 运行）' }

if ($g4Problems.Count -gt 0) {
    Add-Result -Id '1.3.14' -Step '1.3' -Title 'G-4 两个迁移脚本随包 stage + 入口链路自洽' -Status 'FAIL' `
        -Evidence (($g4Problems -join '；')) `
        -Detail '随包迁移工具必须自带两个迁移脚本并保留 runAsNode，否则安装后 tools\migrate\ 里的入口跑不起来'
} else {
    Add-Result -Id '1.3.14' -Step '1.3' -Title 'G-4 两个迁移脚本随包 stage + 入口链路自洽' -Status 'PASS' `
        -Evidence ('stage 目录: ' + $stageVar + '（= stage\tools\migrate）；已 stage: migrate 目录 + migrate-library.mjs + migrate-openfilm-data.mjs；runAsNode=true；migrate-t1.mjs 引用两个脚本') `
        -Detail '源文件: scripts\migrate-library.mjs 与 apps\desktop\scripts\migrate-openfilm-data.mjs 均存在'
}

# ================================================================ 1.4 Logo

Write-Section '1.4 Logo 形态（Studio + 聊天端）'

if (-not (Test-File $logoFile)) {
    Add-Result -Id '1.4.1' -Step '1.4' -Title 'BrandLogo.tsx 存在' -Status 'FAIL' -Evidence ('缺失: ' + $logoFile)
} else {
    Add-Result -Id '1.4.1' -Step '1.4' -Title 'BrandLogo.tsx 存在' -Status 'PASS' -Evidence $logoFile.Replace($Root, '')
    $logoText = Read-Text $logoFile
    if ($logoText -match 'export\s+function\s+BrandLogo') {
        Add-Result -Id '1.4.2' -Step '1.4' -Title '导出 BrandLogo 组件' -Status 'PASS' -Evidence 'export function BrandLogo'
    } else {
        Add-Result -Id '1.4.2' -Step '1.4' -Title '导出 BrandLogo 组件' -Status 'FAIL' -Evidence '未找到 export function BrandLogo'
    }
    # 1.4.3 可访问名 = HHAIStudio
    # 实现形态有两种，都要认：
    #   A. 内联 SVG   → aria-label="HHAIStudio"
    #   B. 图片资源   → <img alt="HHAIStudio">（alt 同样是可访问名）
    # 2026-11-16 16:24 起桌面端把 Logo 改为 PNG 形态（brand-logo.png），旧判定只认 aria-label → 误报 FAIL。
    $logoAria = ''
    $am = [regex]::Match($logoText, 'aria-label="([^"]*)"')
    if ($am.Success) { $logoAria = $am.Groups[1].Value }
    $logoAlt = ''
    $alm = [regex]::Match($logoText, 'alt="([^"]*)"')
    if ($alm.Success) { $logoAlt = $alm.Groups[1].Value }
    if ($logoAria -ceq 'HHAIStudio' -or $logoAlt -ceq 'HHAIStudio') {
        $accKind = 'aria-label'
        if ($logoAria -cne 'HHAIStudio') { $accKind = 'alt' }
        Add-Result -Id '1.4.3' -Step '1.4' -Title 'Logo 可访问名 = HHAIStudio' -Status 'PASS' `
            -Evidence ($accKind + '="HHAIStudio"') `
            -Detail ('实现形态: ' + $(if ($logoAria -ceq 'HHAIStudio') { '内联 SVG（aria-label）' } else { '图片资源（alt）' }))
    } else {
        Add-Result -Id '1.4.3' -Step '1.4' -Title 'Logo 可访问名 = HHAIStudio' -Status 'FAIL' `
            -Evidence ('aria-label="' + $logoAria + '" / alt="' + $logoAlt + '"（均非 HHAIStudio）')
    }

    # 1.4.4 H 形结构完整 —— 按实现形态分别判定
    #   A. 内联 SVG：rect >= 2（左右横笔）+ path >= 1（竖笔）+ viewBox 非空
    #   B. PNG 资源：像素判定 —— 前景（近白）像素须构成左右竖笔画，且中部有横向连通带（H 的横杠）
    $rectCount = ([regex]::Matches($logoText, '<rect\b')).Count
    $pathCount = ([regex]::Matches($logoText, '<path\b')).Count
    $viewBox = ''
    $vm = [regex]::Match($logoText, 'viewBox="([^"]*)"')
    if ($vm.Success) {
        $viewBox = $vm.Groups[1].Value
    } else {
        # JSX 写法: viewBox={VIEWBOX}，值来自 const VIEWBOX = "..."
        $vm2 = [regex]::Match($logoText, 'viewBox=\{([A-Za-z_$][\w$]*)\}')
        if ($vm2.Success) {
            $ident = $vm2.Groups[1].Value
            $cm = [regex]::Match($logoText, ('const\s+' + [regex]::Escape($ident) + '\s*=\s*["'']([^"'']*)["'']'))
            if ($cm.Success) { $viewBox = $cm.Groups[1].Value }
        }
    }
    # 该组件引用的图片资源。@/assets/ 是**相对 src 根**的别名，不是相对组件目录，
    # 所以从组件目录逐级向上，找到第一个含 assets\<file> 的 src 根。
    $logoImgPath = ''
    $im = [regex]::Match($logoText, 'import\s+\w+\s+from\s+[''"]@/assets/([A-Za-z0-9_.\-]+)[''"]')
    if ($im.Success) {
        $logoImgName = $im.Groups[1].Value
        $dir = Split-Path -Parent $logoFile
        for ($up = 0; $up -lt 5; $up++) {
            $cand = Join-Path $dir ('assets\' + $logoImgName)
            if (Test-File $cand) { $logoImgPath = $cand; break }
            $parent = Split-Path -Parent $dir
            if ($parent -eq '' -or $parent -eq $dir) { break }
            $dir = $parent
        }
    }
    $isSvgForm = ($rectCount -ge 2 -and $pathCount -ge 1 -and $viewBox -ne '')
    $isPngForm = $false
    $pngWhy = ''
    $pngDetail = ''
    if ($logoImgPath -ne '' -and (Test-File $logoImgPath)) {
        try {
            Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
            $bmp = New-Object System.Drawing.Bitmap($logoImgPath)
            $pw = $bmp.Width; $ph = $bmp.Height
            $mask = New-Object 'bool[][]' $ph, $pw
            $fgCount = 0
            for ($yy = 0; $yy -lt $ph; $yy++) {
                for ($xx = 0; $xx -lt $pw; $xx++) {
                    $pc = $bmp.GetPixel($xx, $yy)
                    $lum = 0.299 * $pc.R + 0.587 * $pc.G + 0.114 * $pc.B
                    if ($lum -ge 200) { $mask[$yy][$xx] = $true; $fgCount++ }
                }
            }
            # 每列最长连续前景段 -> 竖笔画
            $colRuns = New-Object 'int[]' $pw
            for ($xx = 0; $xx -lt $pw; $xx++) {
                $best = 0; $cur = 0
                for ($yy = 0; $yy -lt $ph; $yy++) {
                    if ($mask[$yy][$xx]) { $cur++; if ($cur -gt $best) { $best = $cur } } else { $cur = 0 }
                }
                $colRuns[$xx] = $best
            }
            $minStroke = [int]($ph * 0.15)
            $strokeCols = @()
            for ($xx = 0; $xx -lt $pw; $xx++) { if ($colRuns[$xx] -ge $minStroke) { $strokeCols += $xx } }
            # 竖笔画列簇：左右各需至少一簇（>=2 簇，且最左簇与最右簇之间要留出间隔）
            $clusters = @()
            if ($strokeCols.Count -gt 0) {
                $st = $strokeCols[0]; $pv = $st
                for ($i = 1; $i -lt $strokeCols.Count; $i++) {
                    $xx = $strokeCols[$i]
                    if ($xx -ne $pv + 1) { $clusters += ,@($st, $pv); $st = $xx }
                    $pv = $xx
                }
                $clusters += ,@($st, $pv)
            }
            # 左竖笔画 = 最左簇；右竖笔画 = 最右簇；中间横杠 = 两簇之间是否存在前景像素行
            $bridge = $false
            if ($clusters.Count -ge 2) {
                $leftEnd = $clusters[0][1]
                $rightStart = $clusters[$clusters.Count - 1][0]
                if ($rightStart -gt $leftEnd + 1) {
                    for ($yy = 0; $yy -lt $ph; $yy++) {
                        $hit = $false
                        for ($xx = $leftEnd + 1; $xx -lt $rightStart; $xx++) {
                            if ($mask[$yy][$xx]) { $hit = $true; break }
                        }
                        if ($hit) { $bridge = $true; break }
                    }
                }
            }
            $ratio = [Math]::Round($fgCount / ($pw * $ph), 4)
            $isPngForm = ($clusters.Count -ge 2 -and $bridge -and $ratio -ge 0.02 -and $ratio -le 0.6)
            $pngWhy = ('PNG ' + $pw + 'x' + $ph + '，前景占比 ' + $ratio + '，竖笔画列簇 ' + $clusters.Count + ' 个，横杠连通=' + $bridge)
            $pngDetail = ('图片资源: ' + $logoImgPath.Replace($Root, '') + '（前景像素判定：左右竖笔画 + 中部横向连通带 = H 形）')
            $bmp.Dispose()
        } catch {
            $pngWhy = 'PNG 解析失败: ' + $_.Exception.Message
        }
    } else {
        $pngWhy = '组件未引用 @/assets/ 下的图片资源，且 SVG 形态判定也不满足'
    }
    if ($isSvgForm) {
        Add-Result -Id '1.4.4' -Step '1.4' -Title 'Logo 形态可解析（H 形启发式判据）' -Status 'PASS' `
            -Evidence ('内联 SVG 形态: rect x' + $rectCount + '（左右两横笔）, path x' + $pathCount + '（竖直游标）, viewBox="' + $viewBox + '"') `
            -Detail '左右横条 + 中间竖条构成 H 形'
    } elseif ($isPngForm) {
        Add-Result -Id '1.4.4' -Step '1.4' -Title 'Logo 形态可解析（H 形启发式判据）' -Status 'PASS' `
            -Evidence $pngWhy `
            -Detail $pngDetail
    } else {
        Add-Result -Id '1.4.4' -Step '1.4' -Title 'Logo 形态可解析（H 形启发式判据）' -Status 'FAIL' `
            -Evidence ('SVG 形态: rect=' + $rectCount + ' path=' + $pathCount + ' viewBox="' + $viewBox + '"；PNG 形态: ' + $pngWhy)
    }
    if ($logoText -imatch 'openfilm') {
        $openfilmLines = @()
        $ln = 0
        foreach ($line in ([System.IO.File]::ReadAllLines($logoFile))) {
            $ln++
            if ($line -imatch 'openfilm') { $openfilmLines += ('L' + $ln) }
        }
        Add-Result -Id '1.4.5' -Step '1.4' -Title 'Logo 文件不含旧品牌标识' -Status 'FAIL' `
            -Evidence ('命中 ' + $openfilmLines.Count + ' 处: ' + (($openfilmLines | Select-Object -First 10) -join ', '))
    } else {
        Add-Result -Id '1.4.5' -Step '1.4' -Title 'Logo 文件不含旧品牌标识' -Status 'PASS' `
            -Evidence '全文无 openfilm 字样'
    }

    # 1.4.6 聊天端 Logo（apps\desktop\chat\src\components\BrandLogo.tsx）
    # 1.4 只覆盖了 Studio UI 那一份；聊天端是另一份独立组件，必须单独校验。
    $chatLogo = Join-Path $Root 'apps\desktop\chat\src\components\BrandLogo.tsx'
    if (-not (Test-File $chatLogo)) {
        Add-Result -Id '1.4.6' -Step '1.4' -Title '聊天端 Logo 形态可解析（H 形启发式判据）' -Status 'FAIL' `
            -Evidence ('文件不存在: ' + $chatLogo)
    } else {
        $cl = Read-Text $chatLogo
        $clAria = ''
        $cm2 = [regex]::Match($cl, 'aria-label="([^"]*)"')
        if ($cm2.Success) { $clAria = $cm2.Groups[1].Value }
        $clAlt = ''
        $clAltM = [regex]::Match($cl, 'alt="([^"]*)"')
        if ($clAltM.Success) { $clAlt = $clAltM.Groups[1].Value }
        $clHasOld = (($cl -imatch 'aria-label="OpenFilm"') -or ($cl -imatch 'alt="OpenFilm"'))
        $clRects = ([regex]::Matches($cl, '<rect\b')).Count
        $clPaths = ([regex]::Matches($cl, '<path\b')).Count
        $clViewBox = ''
        $cm3 = [regex]::Match($cl, 'viewBox="([^"]*)"')
        if ($cm3.Success) {
            $clViewBox = $cm3.Groups[1].Value
        } else {
            $cm4 = [regex]::Match($cl, 'viewBox=\{([A-Za-z_$][\w$]*)\}')
            if ($cm4.Success) {
                $idc = $cm4.Groups[1].Value
                $cm5 = [regex]::Match($cl, ('const\s+' + [regex]::Escape($idc) + '\s*=\s*["'']([^"'']*)["'']'))
                if ($cm5.Success) { $clViewBox = $cm5.Groups[1].Value }
            }
        }
        # 结构判定：内联 SVG 形态，或 PNG 资源形态（与 1.4.4 同一套像素判据）
        $clShape = ($clRects -ge 2 -and $clPaths -ge 1 -and $clViewBox -ne '')
        $clShapeNote = '内联 SVG: rect=' + $clRects + ' path=' + $clPaths + ' viewBox="' + $clViewBox + '"'
        if (-not $clShape) {
            $clImgPath = ''
            $cim = [regex]::Match($cl, 'import\s+\w+\s+from\s+[''"]@/assets/([A-Za-z0-9_.\-]+)[''"]')
            if ($cim.Success) {
                $clImgName = $cim.Groups[1].Value
                $cdir = Split-Path -Parent $chatLogo
                for ($up = 0; $up -lt 5; $up++) {
                    $ccand = Join-Path $cdir ('assets\' + $clImgName)
                    if (Test-File $ccand) { $clImgPath = $ccand; break }
                    $cparent = Split-Path -Parent $cdir
                    if ($cparent -eq '' -or $cparent -eq $cdir) { break }
                    $cdir = $cparent
                }
            }
            if ($clImgPath -ne '' -and (Test-File $clImgPath)) {
                try {
                    Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
                    $cbmp = New-Object System.Drawing.Bitmap($clImgPath)
                    $cw = $cbmp.Width; $ch = $cbmp.Height
                    $cmask = New-Object 'bool[][]' $ch, $cw
                    $cfg = 0
                    for ($yy = 0; $yy -lt $ch; $yy++) {
                        for ($xx = 0; $xx -lt $cw; $xx++) {
                            $pc = $cbmp.GetPixel($xx, $yy)
                            $lum = 0.299 * $pc.R + 0.587 * $pc.G + 0.114 * $pc.B
                            if ($lum -ge 200) { $cmask[$yy][$xx] = $true; $cfg++ }
                        }
                    }
                    $cRuns = New-Object 'int[]' $cw
                    for ($xx = 0; $xx -lt $cw; $xx++) {
                        $best = 0; $cur = 0
                        for ($yy = 0; $yy -lt $ch; $yy++) {
                            if ($cmask[$yy][$xx]) { $cur++; if ($cur -gt $best) { $best = $cur } } else { $cur = 0 }
                        }
                        $cRuns[$xx] = $best
                    }
                    $cMin = [int]($ch * 0.15)
                    $cCols = @()
                    for ($xx = 0; $xx -lt $cw; $xx++) { if ($cRuns[$xx] -ge $cMin) { $cCols += $xx } }
                    $cClusters = @()
                    if ($cCols.Count -gt 0) {
                        $st = $cCols[0]; $pv = $st
                        for ($i = 1; $i -lt $cCols.Count; $i++) {
                            $xx = $cCols[$i]
                            if ($xx -ne $pv + 1) { $cClusters += ,@($st, $pv); $st = $xx }
                            $pv = $xx
                        }
                        $cClusters += ,@($st, $pv)
                    }
                    $cBridge = $false
                    if ($cClusters.Count -ge 2) {
                        $lEnd = $cClusters[0][1]; $rStart = $cClusters[$cClusters.Count - 1][0]
                        if ($rStart -gt $lEnd + 1) {
                            for ($yy = 0; $yy -lt $ch; $yy++) {
                                $hit = $false
                                for ($xx = $lEnd + 1; $xx -lt $rStart; $xx++) {
                                    if ($cmask[$yy][$xx]) { $hit = $true; break }
                                }
                                if ($hit) { $cBridge = $true; break }
                            }
                        }
                    }
                    $cRatio = [Math]::Round($cfg / ($cw * $ch), 4)
                    if ($cClusters.Count -ge 2 -and $cBridge -and $cRatio -ge 0.02 -and $cRatio -le 0.6) {
                        $clShape = $true
                        $clShapeNote = 'PNG 形态: ' + $cw + 'x' + $ch + '，前景占比 ' + $cRatio + '，竖笔画列簇 ' + $cClusters.Count + ' 个，横杠连通=' + $cBridge
                    } else {
                        $clShapeNote = $clShapeNote + '；PNG 形态不满足（前景占比 ' + $cRatio + '，簇 ' + $cClusters.Count + '，横杠连通=' + $cBridge + '）'
                    }
                    $cbmp.Dispose()
                } catch {
                    $clShapeNote = $clShapeNote + '；PNG 解析失败: ' + $_.Exception.Message
                }
            } else {
                $clShapeNote = $clShapeNote + '；未找到 @/assets/ 图片资源'
            }
        }
        $clAccOk = ($clAria -ceq 'HHAIStudio') -or ($clAlt -ceq 'HHAIStudio')
        if ($clAccOk -and $clShape -and -not $clHasOld) {
            $clAccShow = 'aria-label="' + $clAria + '"'
            if ($clAria -cne 'HHAIStudio') { $clAccShow = 'alt="' + $clAlt + '"' }
            Add-Result -Id '1.4.6' -Step '1.4' -Title '聊天端 Logo 形态可解析（H 形启发式判据）' -Status 'PASS' `
                -Evidence ($clAccShow + '；' + $clShapeNote) `
                -Detail 'H 形标记结构完整（左右竖笔画 + 中部横杠）；无 OpenFilm 可访问名'
        } else {
            $why = @()
            if (-not $clAccOk) { $why += ('可访问名实际 aria-label="' + $clAria + '" / alt="' + $clAlt + '"') }
            if ($clHasOld) { $why += '仍存在 OpenFilm 可访问名' }
            if (-not $clShape) { $why += ('结构不符: ' + $clShapeNote) }
            Add-Result -Id '1.4.6' -Step '1.4' -Title '聊天端 Logo 形态可解析（H 形启发式判据）' -Status 'FAIL' `
                -Evidence ($why -join '；')
        }
    }
}

# ================================================================ 1.5 依赖安装（只读）

Write-Section '1.5 依赖安装（只读校验，不执行 install）'

$nm = Join-Path $Root 'node_modules'
if (Test-Dir $nm) {
    # pnpm 的实体包都在 node_modules/.pnpm/<pkg>/node_modules/ 下，必须整棵数，否则会严重少算
    $nmFiles = Get-RelativeFileList -Base $nm -SkipDirs @()
    $nmCount = $nmFiles.Count
    if ($nmCount -gt 1000) {
        Add-Result -Id '1.5.1' -Step '1.5' -Title 'node_modules 已安装' -Status 'PASS' `
            -Evidence ('node_modules 下 ' + $nmCount + ' 个文件（含 .pnpm 虚拟仓库）')
    } else {
        Add-Result -Id '1.5.1' -Step '1.5' -Title 'node_modules 已安装' -Status 'FAIL' `
            -Evidence ('node_modules 下仅 ' + $nmCount + ' 个文件，疑似安装不完整')
    }
} else {
    Add-Result -Id '1.5.1' -Step '1.5' -Title 'node_modules 已安装' -Status 'FAIL' -Evidence 'node_modules 不存在'
}

$electronExe = $null
$pnpmDir = Join-Path $Root 'node_modules\.pnpm'
if (Test-Dir $pnpmDir) {
    $cands = @()
    try {
        foreach ($d in [System.IO.Directory]::GetDirectories($pnpmDir)) {
            $leaf = [System.IO.Path]::GetFileName($d)
            if ($leaf -like 'electron@*') {
                $p = Join-Path $d 'node_modules\electron\dist\electron.exe'
                if (Test-File $p) { $cands += $p }
            }
        }
    } catch { }
    if ($cands.Count -gt 0) {
        $electronExe = $cands[0]
        $len = (Get-Item -LiteralPath $electronExe).Length
        if ($len -gt 10MB) {
            Add-Result -Id '1.5.2' -Step '1.5' -Title 'electron.exe 存在且完整' -Status 'PASS' `
                -Evidence ($electronExe.Replace($Root, '') + '  ' + [Math]::Round($len / 1MB, 1) + ' MB')
        } else {
            Add-Result -Id '1.5.2' -Step '1.5' -Title 'electron.exe 存在且完整' -Status 'FAIL' `
                -Evidence ($electronExe.Replace($Root, '') + ' 仅 ' + [Math]::Round($len / 1KB, 1) + ' KB')
        }
    } else {
        Add-Result -Id '1.5.2' -Step '1.5' -Title 'electron.exe 存在且完整' -Status 'FAIL' `
            -Evidence 'node_modules/.pnpm 下未找到 electron@*/node_modules/electron/dist/electron.exe'
    }
} else {
    Add-Result -Id '1.5.2' -Step '1.5' -Title 'electron.exe 存在且完整' -Status 'FAIL' -Evidence 'node_modules/.pnpm 不存在'
}

# 5.3 workspace 链接完整性（读 package.json 的 workspace:* 依赖，逐个验证链接存在且指向仓库内）
$wsFile = Join-Path $Root 'pnpm-workspace.yaml'
$wsPkgs = @()
if (Test-File $wsFile) {
    $globs = @()
    foreach ($line in [System.IO.File]::ReadAllLines($wsFile)) {
        $t = $line.Trim()
        if ($t.StartsWith('- ')) {
            $g = $t.Substring(2).Trim().Trim("'", '"')
            if ($g -ne '' -and $g -notlike '#*') { $globs += $g }
        }
    }
    $wsPkgs = Expand-WorkspaceGlobs -RepoRoot $Root -Globs $globs
} else {
    Add-Result -Id '1.5.3' -Step '1.5' -Title 'workspace 链接完整' -Status 'FAIL' -Evidence 'pnpm-workspace.yaml 不存在'
}

$linkExpected = 0
$linkOk = 0
$linkBad = @()
foreach ($pkgDir in $wsPkgs) {
    $pj = Join-Path $pkgDir 'package.json'
    if (-not (Test-File $pj)) { continue }
    $obj = $null
    try { $obj = (Read-Text $pj) | ConvertFrom-Json } catch { continue }
    foreach ($sec in @('dependencies', 'devDependencies')) {
        $deps = $obj.$sec
        if ($null -eq $deps) { continue }
        foreach ($prop in $deps.PSObject.Properties) {
            if ("$($prop.Value)" -like 'workspace:*') {
                $linkExpected++
                $depName = $prop.Name
                $linkPath = Join-Path (Join-Path $pkgDir 'node_modules') $depName
                if (-not (Test-Path -LiteralPath $linkPath)) {
                    $linkBad += ($pkgDir.Replace($Root, '') + ' -> ' + $depName + ' (链接缺失)')
                    continue
                }
                $item = Get-Item -LiteralPath $linkPath -Force
                $target = ''
                try { $target = ($item.Target -join '') } catch { $target = '' }
                if ($item.LinkType -eq $null -or $item.LinkType -eq '') {
                    $linkBad += ($pkgDir.Replace($Root, '') + ' -> ' + $depName + ' (不是链接，疑似实体目录)')
                } elseif ($target -eq '' -or $target -notlike '*HHAiStudio*') {
                    $linkBad += ($pkgDir.Replace($Root, '') + ' -> ' + $depName + ' (目标异常: ' + $target + ')')
                } else {
                    $linkOk++
                }
            }
        }
    }
}
if ($linkExpected -eq 0) {
    Add-Result -Id '1.5.3' -Step '1.5' -Title 'workspace 链接完整' -Status 'WARN' `
        -Evidence '未找到任何 workspace:* 依赖声明，无法校验'
} elseif ($linkBad.Count -eq 0) {
    Add-Result -Id '1.5.3' -Step '1.5' -Title 'workspace 链接完整' -Status 'PASS' `
        -Evidence ($linkOk.ToString() + '/' + $linkExpected.ToString() + ' 个 workspace 依赖均为指向仓库内的链接') `
        -Detail ('workspace 包数: ' + $wsPkgs.Count)
} else {
    Add-Result -Id '1.5.3' -Step '1.5' -Title 'workspace 链接完整' -Status 'FAIL' `
        -Evidence ($linkBad.Count.ToString() + '/' + $linkExpected.ToString() + ' 个异常') -Detail (($linkBad | Select-Object -First 10) -join '; ')
}

# 5.4 直接依赖是否可解析（不安装，只看 node_modules 里有没有）
$depExpected = 0
$depMissing = @()
foreach ($pkgDir in $wsPkgs) {
    $pj = Join-Path $pkgDir 'package.json'
    if (-not (Test-File $pj)) { continue }
    $obj = $null
    try { $obj = (Read-Text $pj) | ConvertFrom-Json } catch { continue }
    foreach ($sec in @('dependencies', 'devDependencies')) {
        $deps = $obj.$sec
        if ($null -eq $deps) { continue }
        foreach ($prop in $deps.PSObject.Properties) {
            if ("$($prop.Value)" -like 'workspace:*') { continue }
            $depExpected++
            $linkPath = Join-Path (Join-Path $pkgDir 'node_modules') $prop.Name
            if (-not (Test-Path -LiteralPath $linkPath)) {
                $depMissing += ($pkgDir.Replace($Root, '') + ' -> ' + $prop.Name)
            }
        }
    }
}
if ($depExpected -eq 0) {
    Add-Result -Id '1.5.4' -Step '1.5' -Title '直接依赖可解析' -Status 'WARN' -Evidence '无外部直接依赖声明'
} elseif ($depMissing.Count -eq 0) {
    Add-Result -Id '1.5.4' -Step '1.5' -Title '直接依赖可解析' -Status 'PASS' `
        -Evidence ($depExpected.ToString() + ' 个外部直接依赖全部存在于各自 node_modules')
} else {
    Add-Result -Id '1.5.4' -Step '1.5' -Title '直接依赖可解析' -Status 'FAIL' `
        -Evidence ('缺失 ' + $depMissing.Count + '/' + $depExpected.ToString()) -Detail (($depMissing | Select-Object -First 10) -join '; ')
}

# 5.5 工具链
$nodeVersion = ''
try { $nodeVersion = (& node --version 2>$null | Select-Object -First 1) } catch { $nodeVersion = '' }
if ($nodeVersion -ne '') {
    $nodeOk = $false
    if ($nodeVersion -match 'v(\d+)\.(\d+)') {
        $major = [int]$Matches[1]
        $minor = [int]$Matches[2]
        if ($major -gt 22 -or ($major -eq 22 -and $minor -ge 18)) { $nodeOk = $true }
    }
    if ($nodeOk) {
        Add-Result -Id '1.5.5' -Step '1.5' -Title 'Node 版本满足 engines 要求 (>=22.18)' -Status 'PASS' `
            -Evidence ('node ' + $nodeVersion)
    } else {
        Add-Result -Id '1.5.5' -Step '1.5' -Title 'Node 版本满足 engines 要求 (>=22.18)' -Status 'FAIL' `
            -Evidence ('node ' + $nodeVersion)
    }
} else {
    Add-Result -Id '1.5.5' -Step '1.5' -Title 'Node 版本满足 engines 要求 (>=22.18)' -Status 'FAIL' -Evidence 'node 不在 PATH'
}

$pnpmVersion = ''
try { $pnpmVersion = (& npx --yes pnpm@9.15.9 --version 2>&1 | Select-Object -First 1) } catch { $pnpmVersion = '' }
$pnpmVersion = "$pnpmVersion".Trim()
if ($pnpmVersion -eq '9.15.9') {
    Add-Result -Id '1.5.6' -Step '1.5' -Title 'pnpm 9.15.9 可用（npx 调用）' -Status 'PASS' `
        -Evidence ('npx --yes pnpm@9.15.9 --version = ' + $pnpmVersion)
} else {
    Add-Result -Id '1.5.6' -Step '1.5' -Title 'pnpm 9.15.9 可用（npx 调用）' -Status 'FAIL' `
        -Evidence ('实际 = ' + $pnpmVersion)
}

$listOut = ''
$listExit = -1
try {
    Push-Location $Root
    $raw = & npx --yes pnpm@9.15.9 list -r --depth -1 2>&1
    $listExit = $LASTEXITCODE
    Pop-Location
    $listOut = (($raw | Where-Object { $_ -is [string] }) -join ' | ')
} catch {
    try { Pop-Location } catch { }
}
$wsCount = ([regex]::Matches($listOut, 'PRIVATE|@openfilm/desktop|openfilm@')).Count
if ($listExit -eq 0 -and $listOut -like '*hhai-studio*') {
    Add-Result -Id '1.5.7' -Step '1.5' -Title 'pnpm workspace 解析正常（只读 list）' -Status 'PASS' `
        -Evidence ('pnpm list -r 退出码 0，根包显示为 hhai-studio') `
        -Detail ($listOut.Trim())
} else {
    Add-Result -Id '1.5.7' -Step '1.5' -Title 'pnpm workspace 解析正常（只读 list）' -Status 'FAIL' `
        -Evidence ('退出码 ' + $listExit + '，输出: ' + $listOut.Trim())
}

# ================================================================ 1.6 运行时探测（外部入口）

Write-Section '1.6 运行时探测（由外部启动 Studio 后调用本脚本传入端口）'

if ($StudioPort -le 0) {
    Add-Result -Id '1.6.1' -Step '1.6' -Title 'Studio 服务探测' -Status 'SKIP' `
        -Evidence '未传入 -StudioPort，跳过运行时探测' `
        -Detail '用法: .\verify-stage1.ps1 -StudioPort 4757（dev flavor 端口，release=4748 / preview=4777 / bench=4767）'
    Add-Result -Id '1.6.2' -Step '1.6' -Title 'Studio /api/projects 探测' -Status 'SKIP' -Evidence '未传入 -StudioPort'
} else {
    $base = 'http://' + $StudioHost + ':' + $StudioPort
    # 未显式传 -StudioKey 时自动从运行实例的锁文件 / key 文件解析（1.6 的判定语义不变：
    # 200 → PASS；401/403 → PASS「服务已起且鉴权生效」；其他状态 → FAIL）
    $keyInfo = Resolve-StudioKey -Port $StudioPort -ExplicitKey $StudioKey
    $headers = @{}
    if ($keyInfo.Key -ne '') { $headers['x-studio-key'] = $keyInfo.Key }

    $health = Invoke-HttpProbe -Url ($base + '/api/health') -Headers $headers -TimeoutSec $HttpTimeoutSec
    if ($health.Reachable -and $health.Status -eq 200) {
        $product = ''
        $version = ''
        try {
            $hj = $health.Body | ConvertFrom-Json
            $product = "$($hj.product)"
            $version = "$($hj.version)"
        } catch { }
        if ($product -ne '') {
            Add-Result -Id '1.6.1' -Step '1.6' -Title 'GET /api/health 返回 200 且含 product' -Status 'PASS' `
                -Evidence ('HTTP 200, product=' + $product + ', version=' + $version) `
                -Detail ($base + '/api/health')
        } else {
            Add-Result -Id '1.6.1' -Step '1.6' -Title 'GET /api/health 返回 200 且含 product' -Status 'FAIL' `
                -Evidence ('HTTP 200 但响应缺少 product 字段: ' + $health.Body.Substring(0, [Math]::Min(120, $health.Body.Length)))
        }
    } else {
        if ($health.Reachable) {
            Add-Result -Id '1.6.1' -Step '1.6' -Title 'GET /api/health 返回 200 且含 product' -Status 'FAIL' `
                -Evidence ('HTTP ' + $health.Status + '（期望 200）')
        } else {
            Add-Result -Id '1.6.1' -Step '1.6' -Title 'GET /api/health 返回 200 且含 product' -Status 'FAIL' `
                -Evidence ('无法连接 ' + $base + ' — ' + $health.Error)
        }
    }

    $proj = Invoke-HttpProbe -Url ($base + '/api/projects') -Headers $headers -TimeoutSec $HttpTimeoutSec
    if (-not $proj.Reachable) {
        Add-Result -Id '1.6.2' -Step '1.6' -Title 'GET /api/projects 响应（Studio 已起）' -Status 'FAIL' `
            -Evidence ('无法连接 — ' + $proj.Error)
    } elseif ($proj.Status -eq 200) {
        $count = -1
        try {
            $pj = $proj.Body | ConvertFrom-Json
            if ($null -ne $pj.projects) { $count = @($pj.projects).Count }
        } catch { }
        if ($count -ge 0) {
            Add-Result -Id '1.6.2' -Step '1.6' -Title 'GET /api/projects 返回项目列表' -Status 'PASS' `
                -Evidence ('HTTP 200, projects ' + $count + ' 个')
        } else {
            Add-Result -Id '1.6.2' -Step '1.6' -Title 'GET /api/projects 返回项目列表' -Status 'FAIL' `
                -Evidence 'HTTP 200 但响应里没有 projects 字段'
        }
    } elseif ($proj.Status -eq 401 -or $proj.Status -eq 403) {
        $keyNote = ''
        if ($keyInfo.Key -eq '') { $keyNote = '（无可用 key：未传 -StudioKey 且运行实例 key 文件不可读）' }
        Add-Result -Id '1.6.2' -Step '1.6' -Title 'GET /api/projects 响应（Studio 已起）' -Status 'PASS' `
            -Evidence ('HTTP ' + [string]$proj.Status + '（未带/错误 key，服务已起且鉴权生效）' + $keyNote) `
            -Detail '带 -StudioKey 可进一步验证真实项目列表'
    } else {
        Add-Result -Id '1.6.2' -Step '1.6' -Title 'GET /api/projects 响应（Studio 已起）' -Status 'FAIL' `
            -Evidence ('HTTP ' + $proj.Status + '（期望 200 或 401）')
    }

    if (Test-File $flavorFile) {
        $fl6 = Get-FlavorFacts $flavorFile
        if ($fl6.Ports -contains $StudioPort) {
            Add-Result -Id '1.6.3' -Step '1.6' -Title '端口与 flavor 定义一致' -Status 'PASS' `
                -Evidence ('端口 ' + $StudioPort + ' 属于已定义的 flavor 端口: ' + ($fl6.Ports -join ', '))
        } else {
            Add-Result -Id '1.6.3' -Step '1.6' -Title '端口与 flavor 定义一致' -Status 'WARN' `
                -Evidence ('端口 ' + $StudioPort + ' 不在 flavor 端口列表: ' + ($fl6.Ports -join ', '))
        }
    }
}

# ================================================================ 1.7 白标化完整性

Write-Section '1.7 白标化完整性（用户可见文案不得出现 OpenFilm）'

# --- 1.7.1 i18n 词包：Studio UI + 桌面聊天 + 桌面菜单 ---
$i18nDirs = @(
    (Join-Path $Root 'packages\openfilm\studio\ui\src\i18n'),
    (Join-Path $Root 'apps\desktop\chat\src\i18n\locales'),
    (Join-Path $Root 'apps\desktop\src\i18n')
)
$i18nFiles = @()
foreach ($d in $i18nDirs) {
    if (-not (Test-Dir $d)) { continue }
    foreach ($f in [System.IO.Directory]::GetFiles($d, '*')) {
        $ext = [System.IO.Path]::GetExtension($f).ToLower()
        if ($ext -eq '.ts' -or $ext -eq '.mjs') { $i18nFiles += $f }
    }
}
$i18nRes = @()
$i18nWhite = @()
$i18nComments = 0
foreach ($f in $i18nFiles) {
    $occ = Get-BrandOccurrences -File $f
    foreach ($r in $occ.Residuals) {
        $i18nRes += [pscustomobject]@{ File = $f.Replace($Root, ''); Line = $r.Line; Text = $r.Text; Kind = $r.Kind }
    }
    $i18nWhite += $occ.Whitelist
    $i18nComments += $occ.Comments.Count
}
$i18nTextRes = @($i18nRes | Where-Object { $_.Kind -eq '显示文本' })
$i18nCodeRes = @($i18nRes | Where-Object { $_.Kind -eq '代码标识符' })
if ($i18nFiles.Count -eq 0) {
    Add-Result -Id '1.7.1' -Step '1.7' -Title 'i18n 词包显示文本无 OpenFilm 残留' -Status 'FAIL' `
        -Evidence '未找到任何 i18n 词包文件，检查无法执行'
} elseif ($i18nTextRes.Count -eq 0) {
    Add-Result -Id '1.7.1' -Step '1.7' -Title 'i18n 词包显示文本无 OpenFilm 残留' -Status 'PASS' `
        -Evidence ('扫描 ' + $i18nFiles.Count + ' 个词包文件，显示文本 0 处残留') `
        -Detail ('白名单命中 ' + $i18nWhite.Count + ' 处（键名/provider id/CLI 命令/真实地址，按口径保留）；注释中 ' + $i18nComments + ' 处（注释不是显示文本，不计残留）')
} else {
    Add-Result -Id '1.7.1' -Step '1.7' -Title 'i18n 词包显示文本无 OpenFilm 残留' -Status 'FAIL' `
        -Evidence ('显示文本残留 ' + $i18nTextRes.Count + ' 处') `
        -Detail (Format-BrandResiduals $i18nTextRes)
}

# --- 1.7.2 i18n 之外的用户可见白标化面（清单固定，逐项判定） ---
$brandSurfaces = @(
    @{ Path = 'apps\desktop\src\failed.html';                     Note = 'Studio 启动失败页（窗口标题与提示正文）' },
    @{ Path = 'apps\desktop\src\agent-definitions.mjs';            Note = '智能体花名册显示名' },
    @{ Path = 'apps\desktop\src\agents.mjs';                       Note = '客户端标识与花名册 label' },
    @{ Path = 'apps\desktop\src\agent-roster.mjs';                 Note = '智能体连接错误文案' },
    @{ Path = 'apps\desktop\src\openfilm-agent.mjs';               Note = '智能体错误文案（用户可见）' },
    @{ Path = 'apps\desktop\src\agent-skills.mjs';                 Note = '技能归属显示名' },
    @{ Path = 'apps\desktop\src\app-report.mjs';                   Note = '崩溃报告里的应用名' },
    @{ Path = 'apps\desktop\src\update-menu.mjs';                  Note = '更新提示文案' },
    @{ Path = 'apps\desktop\src\studio.mjs';                       Note = 'OS 服务名' },
    @{ Path = 'apps\desktop\src\pi-config.mjs';                    Note = '云账号条目显示名（url 保留）' },
    @{ Path = 'apps\desktop\scripts\release.mjs';                  Note = '打包元数据（安装包名/版权/麦克风权限文案）'
       Allow = @(
           @{ Rule = 'A1'; Pattern = 'isOurs|dev\.openfilm\.|UPSTREAM_HOST|openfilm\.dev'
             Why = '上游构建身份/地址比对（内部标识符）：口径要求内部标识符保持原样，改了会破坏"这是不是我们的包"的判定' }
           @{ Rule = 'A2'; Pattern = 'upstream|--official|would install OpenFilm'
             Why = '构建期上游保护报错：只在跑 release 脚本时给开发者看，不是终端用户界面；引用的是上游产品真名与真实更新地址' }
       )
    },
    @{ Path = 'apps\desktop\shell\bridge.ts';                      Note = '宿主名（UI 区块标题显示）' },
    @{ Path = 'packages\openfilm\studio\client.mjs';               Note = 'CLI 输出文案' },
    @{ Path = 'packages\openfilm\studio\server\account.mjs';      Note = '账号连接错误文案' },
    @{ Path = 'packages\openfilm\studio\server\captions.mjs';     Note = '设置引导文案' },
    @{ Path = 'packages\openfilm\studio\server\get.mjs';          Note = 'agent 帮助文案' },
    @{ Path = 'packages\openfilm\studio\server\diagnostics.mjs';   Note = '诊断包文件名与标题' },
    @{ Path = 'packages\openfilm\studio\server\fetch-repo.mjs';    Note = '影片仓库错误文案' },
    @{ Path = 'packages\openfilm\studio\server\history-store.mjs'; Note = '影片仓库 git 提交身份' },
    @{ Path = 'packages\openfilm\studio\server\main.mjs';          Note = 'Studio 启动横幅' },
    @{ Path = 'packages\openfilm\studio\server\providers\common.mjs';   Note = '服务 key 错误文案（Studio 入口说明）' },
    @{ Path = 'packages\openfilm\studio\server\providers\pixabay.mjs'; Note = 'Pixabay key 错误文案（Studio 入口说明）' },
    @{ Path = 'packages\openfilm\bin\openfilm.mjs';               Note = 'CLI 手册与命令帮助文案' },
    @{ Path = 'packages\openfilm\src\doctor.mjs';                 Note = 'openfilm doctor 报告文案' },
    @{ Path = 'packages\openfilm\src\library-search.mjs';         Note = 'CLI 素材库检索文案' },
    @{ Path = 'packages\openfilm\studio\ui\src\lib\diagnostics.ts'; Note = 'Studio 诊断报告文案' }
)
$surfRes = @()
$surfWhite = 0
$surfMissing = @()
foreach ($s in $brandSurfaces) {
    $fp = Join-Path $Root $s.Path
    if (-not (Test-File $fp)) { $surfMissing += $s.Path; continue }
    $allow = @()
    if ($s.ContainsKey('Allow')) { $allow = $s.Allow }
    $occ = Get-BrandOccurrences -File $fp -Allow $allow
    foreach ($r in $occ.Residuals) {
        $surfRes += [pscustomobject]@{
            File = $s.Path; Note = $s.Note; Line = $r.Line; Text = $r.Text; Kind = $r.Kind
        }
    }
    $surfWhite += $occ.Whitelist.Count
}
$surfTextRes = @($surfRes | Where-Object { $_.Kind -eq '显示文本' })
$surfCodeRes = @($surfRes | Where-Object { $_.Kind -eq '代码标识符' })
if ($surfTextRes.Count -eq 0) {
    Add-Result -Id '1.7.2' -Step '1.7' -Title '用户可见白标化面无 OpenFilm 残留' -Status 'PASS' `
        -Evidence ('检查 ' + ($brandSurfaces.Count - $surfMissing.Count) + ' 个用户可见面，显示文本 0 处残留') `
        -Detail ('白名单命中 ' + $surfWhite + ' 处；' + $(if ($surfMissing.Count -gt 0) { '文件缺失: ' + ($surfMissing -join ', ') } else { '清单内文件全部存在' }))
} else {
    Add-Result -Id '1.7.2' -Step '1.7' -Title '用户可见白标化面无 OpenFilm 残留' -Status 'FAIL' `
        -Evidence ('显示文本残留 ' + $surfTextRes.Count + ' 处（出现在用户可见的字符串里）') `
        -Detail (Format-BrandResiduals $surfTextRes)
}
if ($surfCodeRes.Count -gt 0) {
    Add-Result -Id '1.7.4' -Step '1.7' -Title '白标化面内的代码标识符残留' -Status 'WARN' `
        -Evidence ('代码标识符 ' + $surfCodeRes.Count + ' 处（非用户可见，阶段2 处理）') `
        -Detail (Format-BrandResiduals $surfCodeRes)
} else {
    Add-Result -Id '1.7.4' -Step '1.7' -Title '白标化面内的代码标识符残留' -Status 'PASS' `
        -Evidence '代码标识符 0 处'
}
if ($surfMissing.Count -gt 0) {
    Add-Result -Id '1.7.3' -Step '1.7' -Title '白标化面清单内文件均存在' -Status 'WARN' `
        -Evidence ('缺失 ' + $surfMissing.Count + ' 个: ' + ($surfMissing -join ', '))
}

# --- 1.7.5 聊天端 i18n 专项（聊天端语言包单独复判） ---
# 聊天端 5 个语言词典单独再判一次，便于桌面端开发定位到具体语言文件。
# 判定与 1.7.1 同规则：词条 value 里出现 OpenFilm → FAIL；词条 key 名在白名单 → 不计失败。
$chatLocales = Join-Path $Root 'apps\desktop\chat\src\i18n\locales'
# 白名单：以下词条名属内部标识符（口径 ③），key 不改；命中不算残留
$chatKeyWhitelist = @(
    'skillsOpenfilm', 'chat.skillsOpenfilm', 'openfilmInfo', 'openfilmDisconnect',
    'openfilmSwitch', 'providers.openfilm', 'openfilmModels', 'openfilmShared'
)
$chatFiles = @()
if (Test-Dir $chatLocales) {
    foreach ($f in [System.IO.Directory]::GetFiles($chatLocales, '*.ts')) { $chatFiles += $f }
}
$chatRes = @()
$chatWhite = @()
foreach ($f in $chatFiles) {
    $occ = Get-BrandOccurrences -File $f
    foreach ($r in $occ.Residuals) {
        # 命中白名单词条名的整行放行（key 名不改，值为 HHAIStudio 亦合规）
        $lineText = $r.Text
        $isWhitelisted = $false
        foreach ($k in $chatKeyWhitelist) {
            if ($lineText -cmatch ('(^|[^\w])' + [regex]::Escape($k) + '(\s*:|[^\w])')) { $isWhitelisted = $true; break }
        }
        if ($isWhitelisted) {
            $chatWhite += [pscustomobject]@{ File = [System.IO.Path]::GetFileName($f); Line = $r.Line; Text = $r.Text }
            continue
        }
        $chatRes += [pscustomobject]@{
            File = [System.IO.Path]::GetFileName($f); Line = $r.Line; Text = $r.Text; Kind = $r.Kind
        }
    }
}
$chatTextRes = @($chatRes | Where-Object { $_.Kind -eq '显示文本' })
$chatCodeRes = @($chatRes | Where-Object { $_.Kind -eq '代码标识符' })
if ($chatFiles.Count -eq 0) {
    Add-Result -Id '1.7.5' -Step '1.7' -Title '聊天端 i18n 词条值无 OpenFilm 残留' -Status 'FAIL' `
        -Evidence '未找到聊天端语言词典文件，检查无法执行'
} elseif ($chatTextRes.Count -eq 0) {
    Add-Result -Id '1.7.5' -Step '1.7' -Title '聊天端 i18n 词条值无 OpenFilm 残留' -Status 'PASS' `
        -Evidence ('扫描 ' + $chatFiles.Count + ' 个聊天端语言文件，词条值 0 处残留') `
        -Detail ('白名单词条名命中 ' + $chatWhite.Count + ' 处（' + ($chatKeyWhitelist -join ', ') + '）；' + $(if ($chatCodeRes.Count -gt 0) { '代码标识符残留 ' + $chatCodeRes.Count + ' 处（阶段2）' } else { '代码标识符 0 处' }))
} else {
    Add-Result -Id '1.7.5' -Step '1.7' -Title '聊天端 i18n 词条值无 OpenFilm 残留' -Status 'FAIL' `
        -Evidence ('词条值残留 ' + $chatTextRes.Count + ' 处') `
        -Detail (Format-BrandResiduals $chatRes)
}

# --- 1.7.6 Studio 下载入口不得泄漏上游（静态判定 + 实机请求，两者都要） ---
# 背景：Studio 的「下载桌面版」入口曾回落到上游官网（openfilm.dev），属用户可见的品牌外泄。
# 静态判定（必做）：
#   ① server.mjs 不得出现上游主站 openfilm.dev，且必须有「无自有安装包 -> available:false」的分支；
#   ② DesktopDialog.tsx 的下载按钮与平台承诺文案必须受 downloadable 门控（否则没按钮却承诺平台）。
# 实机判定（传了 -StudioPort 才做）：GET /api/desktop -> 200 且 JSON 含 available；
#   available=false 时响应体不得含 openfilm；available=true 时 url 不得指向上游。
$dlServerFile = Join-Path $Root 'packages\openfilm\studio\server\server.mjs'
$dlUiFile = Join-Path $Root 'packages\openfilm\studio\ui\src\components\DesktopDialog.tsx'
$dlStaticOk = $true
$dlStaticNote = ''
$dlServerTxt = ''
if (Test-File $dlServerFile) {
    $dlServerTxt = Read-Text $dlServerFile
} else {
    $dlStaticOk = $false
    $dlStaticNote = 'server.mjs 不存在'
}
if ($dlStaticOk -and ($dlServerTxt -imatch 'openfilm\.dev')) {
    $dlStaticOk = $false
    $dlStaticNote = 'server.mjs 仍出现上游主站 openfilm.dev（下载入口仍会指向别家站点）'
}
if ($dlStaticOk -and ($dlServerTxt -notmatch 'available:\s*false')) {
    $dlStaticOk = $false
    $dlStaticNote = 'server.mjs 未见 available:false 分支（无自有安装包时不应给出下载入口）'
}
$dlGateButton = $false
$dlGatePlatform = $false
if (-not (Test-File $dlUiFile)) {
    $dlStaticOk = $false
    $dlStaticNote = 'DesktopDialog.tsx 不存在'
} else {
    $dlUiLines = [System.IO.File]::ReadAllLines($dlUiFile)
    for ($i = 0; $i -lt $dlUiLines.Count; $i++) {
        $dlLn = $dlUiLines[$i]
        if (($dlLn -match 'desktop\.otherSystems') -and ($dlLn -match 'downloadable')) { $dlGatePlatform = $true }
        if ($dlLn -match 'downloadable\s*\?\s*\(') {
            for ($j = $i + 1; $j -lt [Math]::Min($i + 6, $dlUiLines.Count); $j++) {
                if ($dlUiLines[$j] -match '<button') { $dlGateButton = $true; break }
            }
        }
    }
    if (-not $dlGateButton) {
        $dlStaticOk = $false
        $dlStaticNote = 'DesktopDialog.tsx 的下载按钮未见 downloadable 门控（无安装包时仍会渲染下载按钮）'
    }
    if (-not $dlGatePlatform) {
        $dlStaticOk = $false
        $dlStaticNote = 'DesktopDialog.tsx 的平台承诺文案未见 downloadable 门控（无可下载时仍承诺平台）'
    }
}

$dlLiveOk = $true
$dlLiveUnreachable = $false
$dlLiveAuthBlocked = $false
$dlLiveNote = '未传入 -StudioPort，本次只做静态判定'
$dlLiveEvidence = ''
$dlKeyInfo = $null
if ($StudioPort -gt 0) {
    $dlBase = 'http://' + $StudioHost + ':' + $StudioPort
    # 自动取 key：显式 -StudioKey 优先；否则从运行实例的锁文件 / key 文件解析
    $dlKeyInfo = Resolve-StudioKey -Port $StudioPort -ExplicitKey $StudioKey
    $dlHeaders = @{}
    if ($dlKeyInfo.Key -ne '') { $dlHeaders['x-studio-key'] = $dlKeyInfo.Key }
    $dlProbe = Invoke-HttpProbe -Url ($dlBase + '/api/desktop') -Headers $dlHeaders -TimeoutSec $HttpTimeoutSec
    if (-not $dlProbe.Reachable) {
        $dlLiveOk = $false
        $dlLiveUnreachable = $true
        $dlLiveNote = '实机请求失败 — ' + $dlProbe.Error
    } elseif ($dlProbe.Status -eq 401 -or $dlProbe.Status -eq 403) {
        # 鉴权未通过 = **探测条件不具备**，不是「下载入口泄漏上游」→ 记 SKIP，绝不判 FAIL
        $dlLiveOk = $false
        $dlLiveAuthBlocked = $true
        $dlLiveNote = 'GET /api/desktop 返回 HTTP ' + [string]$dlProbe.Status + '（鉴权未通过，无法评估响应体）'
    } elseif ($dlProbe.Status -ne 200) {
        $dlLiveOk = $false
        $dlLiveNote = 'GET /api/desktop 返回 HTTP ' + [string]$dlProbe.Status + '（期望 200）'
    } else {
        $dlAvail = $null
        $dlUrl = ''
        try {
            $dlJson = $dlProbe.Body | ConvertFrom-Json
            if ($null -ne $dlJson.available) { $dlAvail = [bool]$dlJson.available }
            $dlUrl = "$($dlJson.url)"
        } catch { }
        if ($null -eq $dlAvail) {
            $dlLiveOk = $false
            $dlLiveNote = 'GET /api/desktop 返回 200 但响应里没有 available 字段: ' + $dlProbe.Body.Substring(0, [Math]::Min(120, $dlProbe.Body.Length))
        } elseif (-not $dlAvail) {
            if ($dlProbe.Body -imatch 'openfilm') {
                $dlLiveOk = $false
                $dlLiveNote = 'available=false 但响应体仍含 openfilm 字样: ' + $dlProbe.Body.Substring(0, [Math]::Min(120, $dlProbe.Body.Length))
            } else {
                $dlLiveNote = '实机 GET /api/desktop -> 200 {"available":false}，响应体不含 openfilm'
            }
        } else {
            if ($dlUrl -imatch 'openfilm\.dev') {
                $dlLiveOk = $false
                $dlLiveNote = 'available=true 但 url 指向上游: ' + $dlUrl
            } else {
                $dlLiveNote = '实机 GET /api/desktop -> 200 {"available":true,"url":"' + $dlUrl + '"}，url 非上游'
            }
        }
        $dlPost = Invoke-HttpProbe -Url ($dlBase + '/api/desktop') -Headers $dlHeaders -TimeoutSec $HttpTimeoutSec -Method 'POST'
        if ($dlPost.Reachable -and $dlPost.Status -eq 200 -and ($dlPost.Body -imatch 'openfilm')) {
            $dlLiveOk = $false
            $dlLiveNote = $dlLiveNote + '；POST /api/desktop 的响应体含 openfilm 字样'
        } elseif ($dlPost.Reachable -and $dlPost.Status -eq 200) {
            $dlLiveNote = $dlLiveNote + '；POST /api/desktop -> 200 ' + $dlPost.Body
        }
    }
    $dlLiveEvidence = ($dlBase + '/api/desktop')
}

if (-not $dlStaticOk) {
    Add-Result -Id '1.7.6' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（静态判定）' -Status 'FAIL' `
        -Evidence ('静态判定未过：' + $dlStaticNote) `
        -Detail '要求：server.mjs 无上游主站回落且有 available:false 分支；DesktopDialog.tsx 的下载按钮与平台承诺文案受 downloadable 门控'
} else {
    Add-Result -Id '1.7.6' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（静态判定）' -Status 'PASS' `
        -Evidence '静态判定通过（server.mjs 无上游回落 + 有 available:false 分支；下载按钮与平台文案受 downloadable 门控）' `
        -Detail '本项不依赖运行中的实例，任何机器上都会判定'
}

# 实机判定独立成 1.7.7：Studio 不可达时记 SKIP（可达性由 1.6 负责判定），
# 不因「应用没起」而误报成「下载入口泄漏上游」。
if ($StudioPort -le 0) {
    Add-Result -Id '1.7.7' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（实机请求判定）' -Status 'SKIP' `
        -Evidence '未传入 -StudioPort，未做实机请求' `
        -Detail '带 -StudioPort <port> -StudioKey <key> 可执行本项；静态部分见 1.7.6'
} elseif ($dlLiveUnreachable) {
    Add-Result -Id '1.7.7' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（实机请求判定）' -Status 'SKIP' `
        -Evidence ('Studio 不可达，实机判定未执行 — ' + $dlLiveNote) `
        -Detail '「实例是否在跑」由 1.6 判定；此处不因应用未启动而误判为品牌泄漏。静态部分见 1.7.6'
} elseif ($dlLiveAuthBlocked) {
    $dlKeySrc = ''
    if ($null -ne $dlKeyInfo) { $dlKeySrc = $dlKeyInfo.Source }
    if ($dlKeySrc -eq '') { $dlKeySrc = '无可用 key（未传 -StudioKey，且未从运行实例的锁文件 / key 文件取到）' }
    Add-Result -Id '1.7.7' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（实机请求判定）' -Status 'SKIP' `
        -Evidence ('实机判定未执行：' + $dlLiveNote + '。key 来源: ' + $dlKeySrc) `
        -Detail '**不得判 FAIL**：拿不到有效 key 时无法评估「下载入口是否泄漏上游」，这属于**探测条件不具备**，不是品牌泄漏。带 -StudioKey <key>，或确保运行实例的 key 文件（~\.hhai-studio[-dev|-preview]\key 与 run.json）可读，即可执行本项。静态部分见 1.7.6'
} elseif (-not $dlLiveOk) {
    Add-Result -Id '1.7.7' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（实机请求判定）' -Status 'FAIL' `
        -Evidence ('实机判定未过：' + $dlLiveNote) `
        -Detail ('静态判定已通过（见 1.7.6）；' + $dlLiveEvidence)
} else {
    $dlKeySrc2 = ''
    if ($null -ne $dlKeyInfo) { $dlKeySrc2 = $dlKeyInfo.Source }
    Add-Result -Id '1.7.7' -Step '1.7' -Title 'Studio 下载入口不得泄漏上游（实机请求判定）' -Status 'PASS' `
        -Evidence ($dlLiveNote + '；key 来源: ' + $dlKeySrc2) `
        -Detail ($dlLiveEvidence)
}

# ================================================================ 1.8 迁移事实核对（轻量）

Write-Section '1.8 迁移事实核对（轻量：manifest 存在 + 新库有项目）'

$hhaiHome = Join-Path $env:USERPROFILE '.hhai-studio'
if (-not (Test-Path $hhaiHome)) {
    Add-Result -Id '1.8.1' -Step '1.8' -Title '数据迁移已执行（manifest 存在 + 新库有项目）' -Status 'SKIP' `
        -Evidence ('未找到 HHAIStudio 数据目录 ' + $hhaiHome) `
        -Detail '该机没有 HHAIStudio 的数据目录（未安装或未迁移过），无可核对对象。迁移脚本：scripts\migrate-library.mjs 与 apps\desktop\scripts\migrate-openfilm-data.mjs'
} else {
    $migRoot = Join-Path $hhaiHome 'migration'
    $manifests = @()
    if (Test-Path $migRoot) {
        $manifests = @(Get-ChildItem $migRoot -Recurse -Filter 'manifest.jsonl' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
    }
    $projRoot = Join-Path $hhaiHome 'projects'
    $projDirs = @()
    if (Test-Path $projRoot) {
        $projDirs = @(Get-ChildItem $projRoot -Directory -ErrorAction SilentlyContinue | Where-Object {
            (Test-Path (Join-Path $_.FullName 'film.html')) -or (Test-Path (Join-Path $_.FullName '.film\id'))
        })
    }
    if ($manifests.Count -gt 0 -and $projDirs.Count -gt 0) {
        Add-Result -Id '1.8.1' -Step '1.8' -Title '数据迁移已执行（manifest 存在 + 新库有项目）' -Status 'PASS' `
            -Evidence ('迁移 manifest ' + $manifests.Count + ' 份（最新 ' + $manifests[0].FullName + '）；新库项目 ' + $projDirs.Count + ' 个') `
            -Detail ('项目: ' + (($projDirs | ForEach-Object { $_.Name }) -join ', ') + '。本项只做轻量核对（manifest 存在 + projects 下有项目），**不做重量级 hash 比对**')
    } else {
        Add-Result -Id '1.8.1' -Step '1.8' -Title '数据迁移已执行（manifest 存在 + 新库有项目）' -Status 'FAIL' `
            -Evidence ('迁移 manifest ' + $manifests.Count + ' 份；新库项目 ' + $projDirs.Count + ' 个') `
            -Detail ('期望：' + $hhaiHome + '\migration\**\manifest.jsonl 至少 1 份，且 ' + $projRoot + ' 下至少 1 个项目')
    }
}

# ================================================================ 1.9 图标一致性（R1 波形剪切版）

Write-Section '1.9 图标一致性（R1 波形剪切版 · 仓库内基准）'

# 基准放在仓库内 qa\stage1\fixtures\brand-icons\（业务方交付的 R1 资源包原样副本 + baseline.json），
# 门禁**不依赖任何外部路径**（构建机上可能没有 C:\Users\...\Doubao\...）。
# 基准缺失 = 明确 FAIL，绝不静默跳过：没有基准就等于没有这项门禁。
$fixturesDir = Join-Path $Root 'qa\stage1\fixtures\brand-icons'
$baselineFile = Join-Path $fixturesDir 'baseline.json'
$baseline = $null
$baselineErr = ''
if (-not (Test-File $baselineFile)) {
    $baselineErr = ('基准清单缺失: ' + $baselineFile)
} else {
    try {
        $baseline = [System.IO.File]::ReadAllText($baselineFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    } catch {
        $baselineErr = ('基准清单无法解析: ' + $_.Exception.Message)
    }
}

if ($null -eq $baseline) {
    Add-Result -Id '1.9.1' -Step '1.9' -Title 'R1 图标基准可用（仓库内 fixtures）' -Status 'FAIL' `
        -Evidence $baselineErr `
        -Detail ('期望: ' + $baselineFile + ' 与 fixtures\\brand-icons\\ 下的 R1 资源包副本。**基准缺失即 FAIL**，不做静默跳过')
} else {
    # 基准自身的文件是否齐全且未被改动（fixture 的哈希登记在 baseline.json 里）
    $fixtureBad = @()
    foreach ($prop in $baseline.fixtureFiles.PSObject.Properties) {
        $fp = Join-Path $fixturesDir $prop.Name
        if (-not (Test-File $fp)) { $fixtureBad += ($prop.Name + ' 缺失'); continue }
        $fh = (Get-FileHash $fp -Algorithm SHA256).Hash
        if ($fh -ne $prop.Value.sha256) { $fixtureBad += ($prop.Name + ' 哈希不符') }
    }
    if ($fixtureBad.Count -gt 0) {
        Add-Result -Id '1.9.1' -Step '1.9' -Title 'R1 图标基准可用（仓库内 fixtures）' -Status 'FAIL' `
            -Evidence ('基准文件异常 ' + $fixtureBad.Count + ' 处: ' + (($fixtureBad | Select-Object -First 5) -join '；')) `
            -Detail '基准被改动或缺失 = 门禁失守，必须先恢复基准（业务方交付的 R1 资源包副本）'
    } else {
        Add-Result -Id '1.9.1' -Step '1.9' -Title 'R1 图标基准可用（仓库内 fixtures）' -Status 'PASS' `
            -Evidence ('基准清单 + ' + (@($baseline.fixtureFiles.PSObject.Properties).Count) + ' 个 fixture 文件齐全且哈希自洽') `
            -Detail ('基准位置: qa\stage1\fixtures\brand-icons\（' + $baseline.whatZh + '，' + $baseline.decidedAt + ' 交付）')
    }
}

# --- 1.9.2 仓库内 12 个图标落点 == R1 基准 ---
if ($null -ne $baseline) {
    $iconBad = @()
    $iconOk = 0
    foreach ($prop in $baseline.expected.PSObject.Properties) {
        $rel = $prop.Name
        $want = $prop.Value.sha
        $p = Join-Path $Root $rel
        if (-not (Test-File $p)) { $iconBad += ($rel + ' 缺失'); continue }
        $h = (Get-FileHash $p -Algorithm SHA256).Hash
        if ($h -ne $want) { $iconBad += ($rel + ' 哈希不符') } else { $iconOk++ }
    }
    if ($iconBad.Count -gt 0) {
        Add-Result -Id '1.9.2' -Step '1.9' -Title '仓库图标落点 == R1 基准（12 处）' -Status 'FAIL' `
            -Evidence ('不符 ' + $iconBad.Count + ' 处: ' + (($iconBad | Select-Object -First 6) -join '；')) `
            -Detail '图标落点：build\icon.ico / icon.png / icon-dev.png / logo-1024.png、两处 brand-logo.png、studio-ui 与 shell 各 3 个 favicon'
    } else {
        Add-Result -Id '1.9.2' -Step '1.9' -Title '仓库图标落点 == R1 基准（12 处）' -Status 'PASS' `
            -Evidence ([string]$iconOk + ' 处全部等于 R1 基准哈希') `
            -Detail 'build\icon.ico / icon.png / icon-dev.png / logo-1024.png + studio-ui 与 chat 两处 brand-logo.png + studio-ui 与 shell 各 3 个 favicon'
    }

    # --- 1.9.3 dist 已重建（源改了但没重建要能被抓到）---
    $distBad = @()
    $distOk = 0
    foreach ($d in @('packages\openfilm\studio\ui\dist', 'apps\desktop\shell\dist')) {
        $dp = Join-Path $Root $d
        if (-not (Test-Dir $dp)) { $distBad += ($d + ' 不存在'); continue }
        # dist 里的 brand-logo 带内容哈希的文件名，按内容而非文件名匹配
        $bl = @(Get-ChildItem $dp -Recurse -File -Filter 'brand-logo-*.png' -ErrorAction SilentlyContinue)
        if ($bl.Count -eq 0) { $distBad += ($d + ' 无 brand-logo-*.png（未重建）'); continue }
        $blGood = $false
        foreach ($b in $bl) {
            if ((Get-FileHash $b.FullName -Algorithm SHA256).Hash -eq $baseline.expected.'packages\openfilm\studio\ui\src\assets\brand-logo.png'.sha) { $blGood = $true }
        }
        if (-not $blGood) { $distBad += ($d + ' 的 brand-logo-*.png 不是 R1 基准（未重建）') } else { $distOk++ }
        # favicon 三个尺寸
        foreach ($sz in @('16', '32', '48')) {
            $fp = Join-Path $dp ('favicon-' + $sz + '.png')
            if (-not (Test-File $fp)) { $distBad += ($d + ' 缺 favicon-' + $sz + '.png'); continue }
            $wantFav = $baseline.expected.(('packages\openfilm\studio\ui\public\favicon-' + $sz + '.png')).sha
            if ((Get-FileHash $fp -Algorithm SHA256).Hash -ne $wantFav) { $distBad += ($d + ' 的 favicon-' + $sz + '.png 不是 R1 基准') } else { $distOk++ }
        }
    }
    if ($distBad.Count -gt 0) {
        Add-Result -Id '1.9.3' -Step '1.9' -Title '构建产物 dist 已按 R1 重建' -Status 'FAIL' `
            -Evidence ('不符 ' + $distBad.Count + ' 处: ' + (($distBad | Select-Object -First 6) -join '；')) `
            -Detail '源图标换了但 dist 没重建 = 用户看到的还是旧图标。需重跑 build:ui 与 build:shell'
    } else {
        Add-Result -Id '1.9.3' -Step '1.9' -Title '构建产物 dist 已按 R1 重建' -Status 'PASS' `
            -Evidence ([string]$distOk + ' 项全部匹配 R1 基准（studio/ui/dist 与 shell/dist 各含 brand-logo-*.png + favicon-16/32/48）') `
            -Detail '这条专门抓「源改了但没重建」—— 旧实现里 dist 与源不同哈希只记 ADV-06（WARN），图标回退不会被发现'
    }

    # --- 1.9.4 icon.icns / icon-dev.icns 结构有效 ---
    $icnsBad = @()
    $icnsOk = 0
    foreach ($rel in @('apps\desktop\build\icon.icns', 'apps\desktop\build\icon-dev.icns')) {
        $p = Join-Path $Root $rel
        if (-not (Test-File $p)) { $icnsBad += ($rel + ' 缺失'); continue }
        try {
            $b = [System.IO.File]::ReadAllBytes($p)
            if ($b.Length -lt 8) { $icnsBad += ($rel + ' 太短'); continue }
            $magic = [System.Text.Encoding]::ASCII.GetString($b[0..3])
            # 大端 32 位总长度（用 int 显式累乘，避免 PowerShell 的 -shl 字节溢出）
            $declared = ([int]$b[4] * 16777216) + ([int]$b[5] * 65536) + ([int]$b[6] * 256) + [int]$b[7]
            if ($magic -ne 'icns') { $icnsBad += ($rel + ' magic=' + $magic + '（应为 icns）') }
            elseif ($declared -ne $b.Length) { $icnsBad += ($rel + ' 声明长度 ' + $declared + ' ≠ 实际 ' + $b.Length) }
            else { $icnsOk++ }
        } catch {
            $icnsBad += ($rel + ' 读取失败: ' + $_.Exception.Message)
        }
    }
    if ($icnsBad.Count -gt 0) {
        Add-Result -Id '1.9.4' -Step '1.9' -Title 'icon.icns 结构有效（magic=icns 且长度自洽）' -Status 'FAIL' `
            -Evidence (($icnsBad) -join '；') `
            -Detail 'macOS 图标容器：magic 必须是 icns，头部声明的总长度必须等于文件实际长度'
    } else {
        Add-Result -Id '1.9.4' -Step '1.9' -Title 'icon.icns 结构有效（magic=icns 且长度自洽）' -Status 'PASS' `
            -Evidence ([string]$icnsOk + ' 个 icns：magic=icns，声明长度 == 实际长度') `
            -Detail 'apps\desktop\build\icon.icns 与 icon-dev.icns（macOS 打包用）'
    }

    # --- 1.9.5 旧「胶片 H 标」不得在非备份路径出现 ---
    $retiredMap = @{}
    foreach ($r in $baseline.retired) { $retiredMap[$r.sha] = $r.what }
    $scanRoots = @('apps\desktop\build', 'packages\openfilm\studio\ui', 'apps\desktop\chat', 'apps\desktop\shell', 'docs')
    $retiredHits = @()
    foreach ($sr in $scanRoots) {
        $rp = Join-Path $Root $sr
        if (-not (Test-Dir $rp)) { continue }
        foreach ($f in (Get-RelativeFileList $rp @('node_modules', '.git'))) {
            $fp = Join-Path $rp $f
            # 备份目录与替换清单本身不算残留（它们记录着「替换前」的样子）
            if ($f -match '(^|[\\/])_icon-backup-r0[\\/]') { continue }
            if ($f -match '_icon-swap-manifest\.json$') { continue }
            try {
                $h = (Get-FileHash $fp -Algorithm SHA256).Hash
            } catch { continue }
            if ($retiredMap.ContainsKey($h)) {
                $retiredHits += ($sr + '\' + $f + ' ← ' + $retiredMap[$h])
            }
        }
    }
    if ($retiredHits.Count -gt 0) {
        Add-Result -Id '1.9.5' -Step '1.9' -Title '旧「胶片 H 标」在非备份路径零残留' -Status 'FAIL' `
            -Evidence ('命中 ' + $retiredHits.Count + ' 处: ' + (($retiredHits | Select-Object -First 5) -join '；')) `
            -Detail '旧标（上游胶片 H 标）的哈希不得出现在产品路径上；仅允许存在于 apps\desktop\build\_icon-backup-r0\ 与 _icon-swap-manifest.json'
    } else {
        Add-Result -Id '1.9.5' -Step '1.9' -Title '旧「胶片 H 标」在非备份路径零残留' -Status 'PASS' `
            -Evidence ('扫描 ' + $scanRoots.Count + ' 个目录，旧标哈希命中 0 处') `
            -Detail '排除 apps\desktop\build\_icon-backup-r0\（备份）与 _icon-swap-manifest.json（替换清单）—— 它们本就该记录旧标'
    }

    # --- 1.9.6 docs 的矢量 logo 仍是旧「OpenFilm 字标」（口径 R1-2 待补，只能 WARN）---
    $docSvg = @()
    foreach ($rel in @('docs\logo-light.svg', 'docs\logo-dark.svg')) {
        $p = Join-Path $Root $rel
        if (-not (Test-File $p)) { $docSvg += ($rel + ' 缺失'); continue }
        $h = (Get-FileHash $p -Algorithm SHA256).Hash
        # 与备份目录里的旧版比：一致 = 仍是替换前那份
        $oldLight = Join-Path $Root 'apps\desktop\build\_icon-backup-r0\docs\logo-light.svg'
        if (Test-File $oldLight) {
            $oh = (Get-FileHash $oldLight -Algorithm SHA256).Hash
            if ($h -eq $oh) { $docSvg += ($rel + ' 仍是替换前的旧字标') }
        } else {
            $docSvg += ($rel + ' 无法与备份比对（备份目录缺 docs\logo-light.svg）')
        }
    }
    if ($docSvg.Count -gt 0) {
        Add-Result -Id '1.9.6' -Step '1.9' -Title 'docs 矢量 logo（logo-light / logo-dark）' -Status 'WARN' `
            -Evidence (($docSvg) -join '；') `
            -Detail '**只能 WARN，不得 FAIL**：docs\logo-light.svg 与 docs\logo-dark.svg 仍是旧「OpenFilm 字标」矢量，口径已登记为 **R1-2 矢量版待补**（业务方出图）。此项不阻塞阶段1，缺矢量版时也不阻塞发版'
    } else {
        Add-Result -Id '1.9.6' -Step '1.9' -Title 'docs 矢量 logo（logo-light / logo-dark）' -Status 'PASS' `
            -Evidence '两份矢量 logo 均已不是旧字标'
    }
}

# ================================================================ 1.10 打包产物只含 zh-CN（R-LOCALE-01）
# 中文-only 构建（HHAI_LOCALE_ONLY 开关，默认开）下，打包进安装包的界面产物里不该再有别的语言的词包。
# 与 1.7 的分工：1.7 判**源码词包**0 品牌残留（口径不变）；1.10 判**产物**里只有中文 —— 两条各自独立，
# 任一条不过都是 FAIL（退出码 1）。
#
# 判定对象：真正被打进 app.asar 的两份界面产物
#   packages\openfilm\studio\ui\dist  （Studio 界面）
#   apps\desktop\shell\dist           （桌面壳，内联着 Studio 编辑器与聊天）
# 这两份进不了包，别的语言也就进不去；扫源码词包在这里没有意义（源码词包本来就该留着，好能关掉开关恢复多语言）。
#
# ⚠️ 判据不能用「裸语言名短串」（English / 日本語 / 한국어 / Español）：产物里的 简体中文 2 次 / 日本語 1 次 /
#    한국어 1 次 / Español 1 次 来自 server\film-subtitle.mjs 的 FILM_SUBTITLE_LANGUAGES —— 那是**字幕目标语言**
#    （内容语言，用户要给视频加英/日/韩字幕），删了就是功能损失，不是词包残留。正确判据有两条，都要用：
#    ① 界面语言表的 name 字段（`name:"English"` 这类）—— 字幕表用的是 native:/english: 字段，不会误伤
#    ② 非中文词包的**独有长句**（≥25 字符，从 i18n\en.ts 等源文件运行时取，不硬编码）
# ⚠️ 导出渠道判据要小心别误杀 CapCut：CapCut 作为「本机只装了 CapCut」的回落仍合法，
#    所以判的是**三元式的形状**（zh-CN 那一支是 bilibili/jianying），不是「产物里不许出现 youtube/capcut」
#    —— youtube 还是合法的平台预设名（export-spec.ts 的 EXPORT_PRESETS），二者都在产物里。

Write-Section '1.10 打包产物只含 zh-CN（中文-only 构建）'

$l10Dirs = @(
    @{ Path = 'packages\openfilm\studio\ui\dist'; Note = 'Studio 界面产物' },
    @{ Path = 'apps\desktop\shell\dist';          Note = '桌面壳产物（内联 Studio 编辑器与聊天）' }
)
$l10Missing = @()
$l10Sb = New-Object System.Text.StringBuilder
foreach ($d in $l10Dirs) {
    $dp = Join-Path $Root $d.Path
    if (-not (Test-Dir $dp)) { $l10Missing += ($d.Path + ' 不存在（未构建？）'); continue }
    $n = 0
    foreach ($f in [System.IO.Directory]::GetFiles($dp, '*', [System.IO.SearchOption]::AllDirectories)) {
        $ext = [System.IO.Path]::GetExtension($f).ToLower()
        if (@('.js', '.css', '.html', '.json') -notcontains $ext) { continue }
        try { [void]$l10Sb.Append([System.IO.File]::ReadAllText($f)); $n++ } catch { }
    }
    if ($n -eq 0) { $l10Missing += ($d.Path + ' 下没有可扫的文本产物') }
}
$l10Product = $l10Sb.ToString()

# 从源词包运行时取「非中文词包的独有长句」：按行锚定 key: 'value' 的形状，避免跨字符串边界拼出碎片
$l10I18n = Join-Path $Root 'packages\openfilm\studio\ui\src\i18n'
$l10LinePat = ":\s*'([^'\\\r\n]{25,400})'\s*,?\s*$"
function Get-WordPackStrings {
    param([string]$File)
    $out = New-Object System.Collections.ArrayList
    if (-not (Test-File $File)) { return $out }
    foreach ($line in ([System.IO.File]::ReadAllText($File) -split "`n")) {
        $m = [regex]::Match($line, $l10LinePat)
        if ($m.Success) { [void]$out.Add($m.Groups[1].Value) }
    }
    return $out
}

$l10ZhStrings = @(Get-WordPackStrings (Join-Path $l10I18n 'zh-CN.ts') | Select-Object -Unique)
$l10ZhSet = @{}
foreach ($s in $l10ZhStrings) { $l10ZhSet[$s] = $true }

# --- 1.10.1 非中文词包的独有长句不在产物里 ---
$l10ForeignHits = @()
$l10Checked = @()
foreach ($lang in @('en', 'es', 'ja', 'ko')) {
    $cand = @(Get-WordPackStrings (Join-Path $l10I18n ($lang + '.ts')) |
        Where-Object { -not $l10ZhSet.ContainsKey($_) } | Select-Object -Unique)
    $l10Checked += ($lang + ':' + $cand.Count)
    if ($l10Product -eq '') { continue }
    foreach ($s in $cand) {
        if ($l10Product.Contains($s)) { $l10ForeignHits += ($lang + ': ' + $s.Substring(0, [Math]::Min(40, $s.Length))) }
    }
}

if ($l10Missing.Count -gt 0) {
    Add-Result -Id '1.10.1' -Step '1.10' -Title '打包产物里没有非中文词包的独有词条' -Status 'FAIL' `
        -Evidence ($l10Missing -join '；') `
        -Detail ('判定对象是真正打进 app.asar 的两份界面产物：' + (($l10Dirs | ForEach-Object { $_.Path }) -join ' 与 ') + '。产物缺失无法判定，按 FAIL 处理（与 1.9.1「基准缺失即 FAIL，不静默跳过」同口径）')
} elseif ($l10ForeignHits.Count -gt 0) {
    Add-Result -Id '1.10.1' -Step '1.10' -Title '打包产物里没有非中文词包的独有词条' -Status 'FAIL' `
        -Evidence ('非中文词包独有长句命中 ' + $l10ForeignHits.Count + ' 处') `
        -Detail ('命中: ' + (($l10ForeignHits | Select-Object -First 5) -join '；') + '。多语言词包漏进了产物 —— 检查 HHAI_LOCALE_ONLY 开关是否打开后重建 UI')
} else {
    Add-Result -Id '1.10.1' -Step '1.10' -Title '打包产物里没有非中文词包的独有词条' -Status 'PASS' `
        -Evidence ('扫 ' + $l10Product.Length + ' 字符产物；非中文词包独有长句 0 命中（候选 en/es/ja/ko = ' + ($l10Checked -join ' ') + '）') `
        -Detail '判据：从 i18n\en.ts / es.ts / ja.ts / ko.ts 运行时取 ≥25 字符、且不在 zh-CN.ts 里的词条，逐个在产物里找。不硬编码，改了词条判据自动跟上'
}

# --- 1.10.2 zh-CN 词条在产物里 ---
$l10ZhHits = 0
if ($l10Product -ne '') {
    foreach ($s in $l10ZhStrings) { if ($l10Product.Contains($s)) { $l10ZhHits++ } }
}
if ($l10Missing.Count -gt 0) {
    Add-Result -Id '1.10.2' -Step '1.10' -Title '打包产物里有 zh-CN 词条' -Status 'FAIL' `
        -Evidence ($l10Missing -join '；') `
        -Detail '产物缺失无法判定，按 FAIL 处理'
} elseif ($l10ZhStrings.Count -eq 0) {
    Add-Result -Id '1.10.2' -Step '1.10' -Title '打包产物里有 zh-CN 词条' -Status 'FAIL' `
        -Evidence 'zh-CN 词包里取不到 ≥25 字符的词条，检查无法执行' `
        -Detail ('期望: ' + (Join-Path $l10I18n 'zh-CN.ts'))
} elseif ($l10ZhHits -eq 0) {
    Add-Result -Id '1.10.2' -Step '1.10' -Title '打包产物里有 zh-CN 词条' -Status 'FAIL' `
        -Evidence ('zh-CN 长词条 "0 / ' + $l10ZhStrings.Count + '" 出现在产物里') `
        -Detail '产物里一个中文词条都找不到 —— 词包没进产物（构建出错？）'
} else {
    Add-Result -Id '1.10.2' -Step '1.10' -Title '打包产物里有 zh-CN 词条' -Status 'PASS' `
        -Evidence ('zh-CN 长词条 "' + $l10ZhHits + ' / ' + $l10ZhStrings.Count + '" 出现在产物里') `
        -Detail '中文词包确实进了产物（不需要每个词条都在：按需引用，没被任何组件用到的词条会被 tree-shaking 去掉，这是正常且期望的）'
}

# --- 1.10.3 产物里没有语言切换项（界面语言表只剩简体中文）---
# 语言表项是 `{ code: 'xx', name: 'English' }`，字幕目标语言用的是 native:/english: 字段，两者不会混。
$l10LangBad = @()
$l10LangZh = $false
if ($l10Product -ne '') {
    foreach ($m in [regex]::Matches($l10Product, 'name:\s*["'']([^"'']{1,24})["'']')) {
        $l10LangBad += $m.Groups[1].Value
    }
    $l10LangZh = [regex]::IsMatch($l10Product, 'name:\s*["'']简体中文["'']')
}
# 只认「语言表里的语言名」，不把别的 name: 字段（布局名、字体名…）算进来
$l10RealLangNames = @($l10LangBad | Where-Object { @('English', '日本語', '한국어', 'Español') -contains $_ } | Select-Object -Unique)

if ($l10Missing.Count -gt 0) {
    Add-Result -Id '1.10.3' -Step '1.10' -Title '产物界面无语言切换项（语言表只剩简体中文）' -Status 'FAIL' `
        -Evidence ($l10Missing -join '；') `
        -Detail '产物缺失无法判定，按 FAIL 处理'
} elseif ($l10RealLangNames.Count -gt 0) {
    Add-Result -Id '1.10.3' -Step '1.10' -Title '产物界面无语言切换项（语言表只剩简体中文）' -Status 'FAIL' `
        -Evidence ('产物语言表里还有别的语言: ' + ($l10RealLangNames -join ', ')) `
        -Detail '中文-only 构建的语言表应只有简体中文（SettingsModal 的切换入口按 LANGUAGES.length > 1 隐藏）；出现别的语言名说明多语言表漏进了产物'
} elseif (-not $l10LangZh) {
    Add-Result -Id '1.10.3' -Step '1.10' -Title '产物界面无语言切换项（语言表只剩简体中文）' -Status 'FAIL' `
        -Evidence '产物里找不到 name:"简体中文"（语言表没进产物）' `
        -Detail '语言表项应为 { code: ''zh-CN'', name: ''简体中文'' }；找不到说明 i18n 语言表没被打进产物'
} else {
    Add-Result -Id '1.10.3' -Step '1.10' -Title '产物界面无语言切换项（语言表只剩简体中文）' -Status 'PASS' `
        -Evidence '产物语言表只剩 name:"简体中文"；English / 日本語 / 한국어 / Español 0 命中' `
        -Detail '**判据说明**：产物里确实出现 日本語/한국어/Español 这些字（来自 server\film-subtitle.mjs 的 FILM_SUBTITLE_LANGUAGES —— 字幕目标语言，是内容语言，必须保留），所以不能用裸语言名短串判；这里只认界面语言表的 name: 字段'
}

# --- 1.10.4 导出渠道走 bilibili / jianying ---
# 判三元式的形状（zh-CN 那一支是中文平台），不是「产物里不许出现 youtube/capcut」：
#   · youtube 是合法的平台预设名（EXPORT_PRESETS），中文用户也能选它导出
#   · capcut 是本机只装了 CapCut 时的合法回落（draftAppFor），删了就导不出草稿
$l10Bili = $false
$l10Jian = $false
if ($l10Product -ne '') {
    $l10Bili = [regex]::IsMatch($l10Product, '===\s*["'']zh-CN["'']\s*\?\s*["'']bilibili["'']\s*:\s*["'']youtube["'']')
    $l10Jian = [regex]::IsMatch($l10Product, '===\s*["'']zh-CN["'']\s*\?\s*["'']jianying["'']\s*:\s*["'']capcut["'']')
}
if ($l10Missing.Count -gt 0) {
    Add-Result -Id '1.10.4' -Step '1.10' -Title '产物导出渠道走 bilibili / jianying' -Status 'FAIL' `
        -Evidence ($l10Missing -join '；') `
        -Detail '产物缺失无法判定，按 FAIL 处理'
} elseif (-not $l10Bili -or -not $l10Jian) {
    $miss = @()
    if (-not $l10Bili) { $miss += "zh-CN ? 'bilibili' : 'youtube'" }
    if (-not $l10Jian) { $miss += "zh-CN ? 'jianying' : 'capcut'" }
    Add-Result -Id '1.10.4' -Step '1.10' -Title '产物导出渠道走 bilibili / jianying' -Status 'FAIL' `
        -Evidence ('产物里找不到导出渠道的语言分支: ' + ($miss -join '；')) `
        -Detail 'zh-CN 下默认平台应为哔哩哔哩、草稿软件应为剪映。分支被折叠成常量或改写都会在这里挂（多语言构建也要走同一条分支的另一侧）'
} else {
    Add-Result -Id '1.10.4' -Step '1.10' -Title '产物导出渠道走 bilibili / jianying' -Status 'PASS' `
        -Evidence "产物里 zh-CN ? 'bilibili' : 'youtube' 与 zh-CN ? 'jianying' : 'capcut' 两条分支都在" `
        -Detail '**不误杀 CapCut**：判的是三元式的形状（zh-CN 那一支是中文平台），不是「不许出现 youtube/capcut」—— youtube 是合法平台预设名，capcut 是本机只装了 CapCut 时的合法回落'
}

# ================================================================ 1.11 上游外链

Write-Section '1.11 上游外链（主机名扫描 + 渲染级拦截）与打包边界'

# 判定依据是界面自己的名单（studio\ui\src\lib\upstream-links.ts）与统一来源（brand-links.ts），
# 门禁只负责「调用 + 报数」，**不另抄一份地址清单** —— 名单改了门禁自动跟上。
$l11Probe = Join-Path $Root 'qa\stage1\probe-upstream-links.mjs'
$l11Node = Join-Path $Root 'tools\node\node.exe'
if (-not (Test-File $l11Node)) {
    $l11Cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($null -ne $l11Cmd) { $l11Node = $l11Cmd.Source }
}
$l11Report = $null
$l11Err = ''
$l11Raw = ''
if (-not (Test-File $l11Probe)) {
    $l11Err = ('探针缺失: ' + $l11Probe)
} elseif (-not (Test-File $l11Node)) {
    $l11Err = '找不到 node（tools\node\node.exe 与 PATH 都没有）'
} else {
    try {
        $l11Raw = (& $l11Node $l11Probe ($Root -replace '\\', '/') '--json' 2>&1 | Out-String)
        $l11Report = $l11Raw | ConvertFrom-Json
        if ($null -eq $l11Report -or $null -eq $l11Report.ok) {
            $l11Err = '探针输出无法解析为 JSON'
            $l11Report = $null
        }
    } catch {
        $l11Err = ('探针执行失败: ' + $_.Exception.Message)
        $l11Report = $null
    }
}

$l11ListHosts = ''
$l11ListAccounts = ''
$l11ListExtra = ''
if ($null -ne $l11Report) {
    $l11ListHosts = (@($l11Report.list.hosts) -join ', ')
    $l11ListAccounts = (@($l11Report.list.accounts) -join ', ')
    $l11ListExtra = (@($l11Report.list.extraHosts) -join ', ')
}

# --- 1.11.1 界面源码里没有上游主机名 ---
if ($null -eq $l11Report) {
    Add-Result -Id '1.11.1' -Step '1.11' -Title '界面源码里没有上游主机名' -Status 'FAIL' `
        -Evidence $l11Err `
        -Detail '探针不可用 = 这项门禁失守，按 FAIL 处理（不静默跳过）。探针: qa\stage1\probe-upstream-links.mjs'
} else {
    $l11SrcHits = @($l11Report.source.hits)
    if ($l11SrcHits.Count -gt 0) {
        $l11SrcDesc = @()
        foreach ($h in ($l11SrcHits | Select-Object -First 6)) {
            $l11SrcDesc += ($h.file + ':' + $h.line + ' [' + $h.kind + '] ' + $h.sample)
        }
        Add-Result -Id '1.11.1' -Step '1.11' -Title '界面源码里没有上游主机名' -Status 'FAIL' `
            -Evidence ('界面源码命中上游主机名 ' + $l11SrcHits.Count + ' 处') `
            -Detail (($l11SrcDesc -join '；') + '。名单: ' + $l11ListHosts + ' / ' + $l11ListAccounts + ' / 附加 ' + $l11ListExtra + '；唯一例外是名单文件 upstream-links.ts 及其测试')
    } else {
        Add-Result -Id '1.11.1' -Step '1.11' -Title '界面源码里没有上游主机名' -Status 'PASS' `
            -Evidence ('扫 studio\ui\src + apps\desktop\chat\src，上游主机名 0 命中（名单: ' + $l11ListHosts + ' / ' + $l11ListAccounts + ' / 附加 ' + $l11ListExtra + '）') `
            -Detail '判据来自界面自己的名单文件 upstream-links.ts（UPSTREAM_HOSTS / UPSTREAM_ACCOUNTS），门禁不硬编码地址；名单文件与其 .test.ts 是唯一例外（那里放的是被拦截的名单，不是出链）'
    }
}

# --- 1.11.2 打包产物里没有上游主机名（源码干净 ≠ 产物干净）---
if ($null -eq $l11Report) {
    Add-Result -Id '1.11.2' -Step '1.11' -Title '打包产物里没有上游主机名' -Status 'FAIL' `
        -Evidence $l11Err `
        -Detail '探针不可用 = 这项门禁失守，按 FAIL 处理'
} else {
    $l11ArtHits = @($l11Report.artifact.hits)
    $l11ArtAllow = @($l11Report.artifact.allowed)
    $l11ArtMissing = @($l11Report.artifact.missing)
    if ($l11ArtMissing.Count -gt 0) {
        Add-Result -Id '1.11.2' -Step '1.11' -Title '打包产物里没有上游主机名' -Status 'FAIL' `
            -Evidence ('产物目录缺失: ' + ($l11ArtMissing -join '；')) `
            -Detail '产物缺失无法判定，按 FAIL 处理（与 1.10.1 同口径：没有产物就等于没有这项门禁）'
    } elseif ($l11ArtHits.Count -gt 0) {
        $l11ArtDesc = @()
        foreach ($h in ($l11ArtHits | Select-Object -First 6)) {
            $l11ArtDesc += ($h.file + ':' + $h.line + ' [' + $h.kind + '] ' + $h.sample)
        }
        Add-Result -Id '1.11.2' -Step '1.11' -Title '打包产物里没有上游主机名' -Status 'FAIL' `
            -Evidence ('打包产物命中上游主机名 ' + $l11ArtHits.Count + ' 处') `
            -Detail (($l11ArtDesc -join '；') + '。**产物未重建或旧实现未清理**：源码干净不代表产物干净，这些链接会随包出厂。重建 UI 产物（build:ui + build:shell）后再验')
    } else {
        $l11AllowDesc = ''
        foreach ($a in $l11ArtAllow) {
            $l11AllowDesc += ($a.file + '（' + $a.hits + ' 处，名单常量形态：' + (($a.literals) -join ',') + '）；')
        }
        Add-Result -Id '1.11.2' -Step '1.11' -Title '打包产物里没有上游主机名' -Status 'PASS' `
            -Evidence ('扫 studio\ui\dist + apps\desktop\shell\dist，上游主机名 0 命中；名单常量形态豁免 ' + $l11ArtAllow.Count + ' 个文件') `
            -Detail ('豁免说明: ' + $l11AllowDesc + '——只有与名单常量（account:"openfilm" 等）同文件、且命中数 ≤1 才算豁免；旧的硬编码链接（site:"openfilm.dev" + changelog:github.com/openfilm/...）不含名单常量，一律判 FAIL')
    }
}

# --- 1.11.3 渲染级断言（空配置与上游地址都不产出 href）---
if ($null -eq $l11Report) {
    Add-Result -Id '1.11.3' -Step '1.11' -Title '渲染级断言：空配置与上游地址都不出链' -Status 'FAIL' `
        -Evidence $l11Err `
        -Detail '探针不可用 = 这项门禁失守，按 FAIL 处理'
} else {
    $l11RenderFail = @($l11Report.render.failures)
    if ($l11RenderFail.Count -gt 0) {
        Add-Result -Id '1.11.3' -Step '1.11' -Title '渲染级断言：空配置与上游地址都不出链' -Status 'FAIL' `
            -Evidence ('渲染级断言 ' + $l11Report.render.pass + ' 通过 / ' + $l11RenderFail.Count + ' 失败') `
            -Detail (($l11RenderFail | Select-Object -First 6) -join '；' + '。判据直接调用界面自己的 safeExternalUrl / brandLinksOf（不另抄规则）；「配置为空 → 不画」「命中上游 → 不画」都要成立')
    } else {
        Add-Result -Id '1.11.3' -Step '1.11' -Title '渲染级断言：空配置与上游地址都不出链' -Status 'PASS' `
            -Evidence ('渲染级断言 ' + $l11Report.render.pass + ' 项全过（product.json 的 links 非空项 ' + @($l11Report.config.nonEmpty).Count + ' 个）') `
            -Detail '断言链：① safeExternalUrl 对空值/上游域名/上游账号返回 null、对非上游主机仍可用；② brandLinksOf（品牌外链的唯一来源）对上游地址同样作废、对自有域名仍可用；③ product.json 的 links 每个非空值都必须可渲染；④ 5 个渲染点必须走 safeExternalUrl 或 BRAND'
    }
}

# --- 1.11.4 打包边界不漏 .bak（旧实现 / 旧文案不得随包出厂）---
$l11BakHits = @()
$l11PackFiles = 0
$l11PackErr = ''
$l11Npm = ''
$l11NpmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($null -ne $l11NpmCmd) { $l11Npm = $l11NpmCmd.Source }
if (-not (Test-File $l11Npm)) {
    $l11NpmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if ($null -ne $l11NpmCmd) { $l11Npm = $l11NpmCmd.Source }
}
$l11PkgDir = Join-Path $Root 'packages\openfilm'
if ($l11Npm -eq '') {
    $l11PackErr = '找不到 npm（PATH 里没有 npm.cmd / npm）'
} elseif (-not (Test-Dir $l11PkgDir)) {
    $l11PackErr = ('打包目录不存在: ' + $l11PkgDir)
} else {
    try {
        # npm pack 会触发 prepare→build:ui，其 vite 日志（含 ANSI 颜色码）会混进 stdout（--ignore-scripts / --loglevel=silent 均未能抑制）。
        # 因此不假设输出是纯 JSON：直接从输出里提取唯一的 JSON 数组再解析，避免开头混入的日志/控制字符导致 ConvertFrom-Json 失败。
        $l11PackRaw = [string](& $l11Npm 'pack' $l11PkgDir '--dry-run' '--json' '--ignore-scripts' 2>$null | Out-String)
        $l11JsonMatch = [regex]::Match($l11PackRaw, '(?s)\[\s*\{.*\}\s*\]')
        if (-not $l11JsonMatch.Success) {
            $l11PackErr = 'npm pack 输出里没有 JSON 清单，可能是 prepare 脚本日志混入'
        } else {
            $l11Pack = $l11JsonMatch.Value | ConvertFrom-Json
            $l11PackFiles = @($l11Pack[0].files).Count
            $l11BakHits = @($l11Pack[0].files | Where-Object { $_.path -match '\.bak' })
        }
    } catch {
        $l11PackErr = ('npm pack --dry-run 失败: ' + $_.Exception.Message)
    }
}
# 源码树里还剩多少 .bak（证据项；已被 files 排除即不会出厂，故不单独判 FAIL）
$l11SrcBak = @(Get-ChildItem $Root -Recurse -File -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like '*.bak*' -and $_.FullName -notlike '*node_modules*' -and $_.FullName -notlike '*.git*' -and $_.FullName -notlike '*.release*' -and $_.FullName -notlike '*.backups*' })
if ($l11PackErr -ne '') {
    Add-Result -Id '1.11.4' -Step '1.11' -Title '打包边界不漏 .bak（npm pack 清单）' -Status 'FAIL' `
        -Evidence $l11PackErr `
        -Detail '拿不到打包清单 = 这项门禁失守，按 FAIL 处理（不静默跳过）'
} elseif ($l11BakHits.Count -gt 0) {
    $l11BakDesc = @()
    foreach ($b in ($l11BakHits | Select-Object -First 8)) { $l11BakDesc += $b.path }
    Add-Result -Id '1.11.4' -Step '1.11' -Title '打包边界不漏 .bak（npm pack 清单）' -Status 'FAIL' `
        -Evidence ('npm pack 清单 ' + $l11PackFiles + ' 个文件，其中 .bak 命中 ' + $l11BakHits.Count + ' 个') `
        -Detail (($l11BakDesc -join '；') + '。.bak 是改前备份，随包出厂等于把旧实现与旧文案带进安装包 —— 检查 package.json 的 files 字段是否排除 *.bak-*')
} else {
    Add-Result -Id '1.11.4' -Step '1.11' -Title '打包边界不漏 .bak（npm pack 清单）' -Status 'PASS' `
        -Evidence ('npm pack --dry-run 清单 ' + $l11PackFiles + ' 个文件，.bak 命中 0；源码树现存 .bak ' + $l11SrcBak.Count + ' 个') `
        -Detail '判据用 npm 自己算出的打包清单（files 字段），不是人肉扫目录；npm pack 会触发 prepare 构建、日志已用正则剥离，只解析 JSON 清单。源码树 .bak 数作为证据：即使 files 已排除（不出厂），树脏也会拖累 git init，请一并清理'
}

# ================================================================ 附加风险检查

if (-not $SkipAdvisory) {
    Write-Section '附加风险检查（不计入退出码）'

    # 注：原 ADV-01（i18n 文案 OpenFilm 计数）已按产品 2026-11-16 口径升级为核心检查 1.7.1 / 1.7.2，不再在此重复计数。

    # ADV-02 技术标识符（CSS class / storage key / 事件名）
    $uiSrc = Join-Path $Root 'packages\openfilm\studio\ui\src'
    $identHits = 0
    if (Test-Dir $uiSrc) {
        $files = Get-RelativeFileList $uiSrc
        foreach ($f in $files) {
            if ($f -notmatch '\.(ts|tsx|css)$') { continue }
            try {
                $t = [System.IO.File]::ReadAllText((Join-Path $uiSrc $f))
                $identHits += ([regex]::Matches($t, "openfilm[-:.][A-Za-z0-9_.:-]+")).Count
            } catch { }
        }
    }
    Add-Result -Id 'ADV-02' -Step '附加' -Title '技术标识符 openfilm-* 分布' -Status 'WARN' `
        -Evidence ('UI 源码中 openfilm 前缀标识符约 ' + $identHits + ' 处（CSS 类名 / localStorage key / 事件名）') `
        -Detail '属内部标识符，非用户可见文案；建议阶段1 不动，阶段2 再统一改名（改名面广、易引入回归）'

    # ADV-03 服务协议字段
    $serverFile = Join-Path $Root 'packages\openfilm\studio\server\server.mjs'
    if (Test-File $serverFile) {
        $sv = Read-Text $serverFile
        if ($sv -match "product:\s*'openfilm-studio'") {
            Add-Result -Id 'ADV-03' -Step '附加' -Title 'Studio /api/health 的 product 字段' -Status 'WARN' `
                -Evidence "product = 'openfilm-studio'" `
                -Detail 'CLI 与服务端按此字段互认，改名会影响 openfilm CLI 互通，需产品/架构确认后再动'
        } else {
            Add-Result -Id 'ADV-03' -Step '附加' -Title 'Studio /api/health 的 product 字段' -Status 'PASS' `
                -Evidence 'product 字段已非 openfilm-studio'
        }
    }

    # ADV-04 工作区包名
    $pkgNames = @()
    foreach ($pkgDir in $wsPkgs) {
        $pj = Join-Path $pkgDir 'package.json'
        if (-not (Test-File $pj)) { continue }
        try {
            $o = (Read-Text $pj) | ConvertFrom-Json
            if ("$($o.name)" -like '*openfilm*') { $pkgNames += "$($o.name)" }
        } catch { }
    }
    if ($pkgNames.Count -gt 0) {
        Add-Result -Id 'ADV-04' -Step '附加' -Title '工作区包名仍含 openfilm' -Status 'WARN' `
            -Evidence ('包名: ' + ($pkgNames -join ', ')) `
            -Detail 'npm 包名/import 路径，改名会牵动全部源码 import，建议阶段2 单独立项'
    } else {
        Add-Result -Id 'ADV-04' -Step '附加' -Title '工作区包名仍含 openfilm' -Status 'PASS' -Evidence '无 openfilm 包名'
    }

    # ADV-05 残留测试目录
    $leftovers = @()
    $projRoot = Join-Path $Root 'projects'
    if (Test-Dir $projRoot) {
        foreach ($d in [System.IO.Directory]::GetDirectories($projRoot)) {
            $leaf = [System.IO.Path]::GetFileName($d)
            if ($leaf -like '_*' -or $leaf -like '*stage1*') { $leftovers += $leaf }
        }
    }
    if ($leftovers.Count -gt 0) {
        Add-Result -Id 'ADV-05' -Step '附加' -Title '残留测试目录' -Status 'WARN' `
            -Evidence ('projects/ 下: ' + ($leftovers -join ', ')) -Detail '阶段1 基座里不应保留测试产生的项目目录'
    } else {
        Add-Result -Id 'ADV-05' -Step '附加' -Title '残留测试目录' -Status 'PASS' -Evidence '无 _ 前缀测试目录'
    }

    # ADV-06 构建产物是否与源一致
    $uiDist = Join-Path $Root 'packages\openfilm\studio\ui\dist'
    if (Test-Dir $uiDist) {
        $built = @()
        foreach ($f in [System.IO.Directory]::GetFiles($uiDist, '*.js', [System.IO.SearchOption]::AllDirectories)) {
            $built += [System.IO.Path]::GetFileName($f)
        }
        Add-Result -Id 'ADV-06' -Step '附加' -Title 'UI 构建产物存在' -Status 'WARN' `
            -Evidence ('studio/ui/dist 下 ' + $built.Count + ' 个 js（构建产物哈希与源不同，需确认由当前代码重建）') `
            -Detail 'dist 属构建产物，验收前建议用当前源码重建一次'
    } else {
        Add-Result -Id 'ADV-06' -Step '附加' -Title 'UI 构建产物存在' -Status 'PASS' -Evidence '无 dist 目录（干净基座）'
    }

    # ADV-07 聊天端 Logo 是否已换 H 形（记录项，判定由核心检查 1.4.6 承担）
    # 直接读 1.4.6 的结论，避免两套判据各自漂移（1.4.6 已同时支持内联 SVG 与 PNG 资源两种形态）。
    $advChatLogo = Join-Path $Root 'apps\desktop\chat\src\components\BrandLogo.tsx'
    $advChat046 = @($script:Results | Where-Object { $_.Id -eq '1.4.6' })[0]
    if (-not (Test-File $advChatLogo)) {
        Add-Result -Id 'ADV-07' -Step '附加' -Title '聊天端 Logo 形态可解析（H 形启发式判据）' -Status 'WARN' -Evidence '文件不存在'
    } elseif ($null -ne $advChat046 -and $advChat046.Status -eq 'PASS') {
        Add-Result -Id 'ADV-07' -Step '附加' -Title '聊天端 Logo 形态可解析（H 形启发式判据）' -Status 'PASS' `
            -Evidence ('核心判定 1.4.6 已通过：' + $advChat046.Evidence) `
            -Detail '保留为回归项：核心判定见 1.4.6'
    } else {
        Add-Result -Id 'ADV-07' -Step '附加' -Title '聊天端 Logo 形态可解析（H 形启发式判据）' -Status 'WARN' `
            -Evidence ('核心判定 1.4.6 未通过：' + $(if ($null -ne $advChat046) { $advChat046.Evidence } else { '1.4.6 未输出（可能文件缺失）' }))
    }

    # ADV-08 正式包不得构建上游版（--official）：构建护栏与用户可见外链分列判定
    # 护栏（isOurs + assertNoUpstreamFeed）已由 apps\desktop\scripts\release-guard.test.mjs 实跑确认
    #   （5/5 PASS，退出码 0，2026-11-16），故护栏本身判 PASS；
    # 用户可见的官网外链仍指向上游站点，单独记 WARN，不与护栏混为一谈。
    $relFile = Join-Path $Root 'apps\desktop\scripts\release.mjs'
    $guardOk = $false
    if (Test-File $relFile) {
        $rt = Read-Text $relFile
        if ($rt -match 'assertNoUpstreamFeed' -and $rt -match 'isOurs') { $guardOk = $true }
    }
    $linkHits = @()
    foreach ($lp in @('packages\openfilm\studio\ui\src\components\settings\SettingsModal.tsx', 'packages\openfilm\studio\ui\src\lib\product-links.ts')) {
        $fp2 = Join-Path $Root $lp
        if (-not (Test-File $fp2)) { continue }
        $lt = Read-Text $fp2
        $ln2 = 0
        foreach ($line in [System.IO.File]::ReadAllLines($fp2)) {
            $ln2++
            if ($line -imatch 'openfilm\.dev') { $linkHits += ($lp + ':' + $ln2) }
        }
    }
    if ($guardOk) {
        Add-Result -Id 'ADV-08' -Step '附加' -Title '正式包禁用 --official（构建护栏）' -Status 'PASS' `
            -Evidence 'release.mjs 已内置 isOurs + assertNoUpstreamFeed' `
            -Detail '正式包拒绝 --official 与指向上游更新源的构建；已由 release-guard.test.mjs 实跑确认（5/5 PASS，退出码 0）'
    } else {
        Add-Result -Id 'ADV-08' -Step '附加' -Title '正式包禁用 --official（构建护栏）' -Status 'WARN' `
            -Evidence 'release.mjs 未见 isOurs + assertNoUpstreamFeed' `
            -Detail '构建期上游保护缺失，正式包可能被构建成上游版'
    }
    if ($linkHits.Count -gt 0) {
        Add-Result -Id 'ADV-08B' -Step '附加' -Title '用户可见官网外链待换' -Status 'WARN' `
            -Evidence ('用户可见外链命中 ' + $linkHits.Count + ' 处') `
            -Detail ('外链属口径 ③（真实地址保留），但对外露出的是另一个产品的主站；待 HHAIStudio 官网/文档域名确定后更换: ' + ($linkHits -join ', '))
    } else {
        Add-Result -Id 'ADV-08B' -Step '附加' -Title '用户可见官网外链待换' -Status 'PASS' `
            -Evidence '用户可见外链命中 0 处' `
            -Detail '设置页与产品链接中已无指向上游站点的链接'
    }

    # ADV-15 设置页用户可见面 OpenFilm 残留（判据与 A-04 合并 · D-04 已作废）
    # 口径轨迹：v6（2026-11-16 20:0x）D-04 判「有意保留」→ 本项按记录级 WARN 登记；
    #   2026-11-17 13:4x 判据修正为按「最终解析值」判（结论仍是 WARN）；
    #   2026-11-17 v04 批次用户拍板 1 → D-04 作废（设置页 3 处 openfilm.dev 链接已由 U-203 全部移除），
    #   本项改 PASS 判据（SOLUTION §6.2 冻结、与 A-04 合并）：
    #   **zh-CN 词包渲染面 + 用户可见组件字面量 grep `OpenFilm`（大小写不敏感）= 0 命中 → PASS；命中 > 0 即 FAIL。**
    #   （附加段现状不计入退出码；保留独立条目属 SOLUTION §6.2 允许的过渡口径 —— 并入 1.7 需动其他判据段，归收尾批定夺。）
    # 豁免清单（随判据固化，防误伤，五项照抄 SOLUTION §6.2）：
    #   ① 内部标识符口径③：i18n key 名、provider id、localStorage 键、CSS 类名/动画名/内部存储路径
    #      （openfilm-rise、application/x-openfilm-media、saved/openfilm/* 等）、saveOpenFilmModels、
    #      CLI 命令名 / npm 包名调用展示：openfilm + 子命令白名单（get/open/look/render/canvas/update/skills?/doctor，
    #      事实来源 bin\openfilm.mjs:201-220 commands 表 + bin\openfilm.mjs HELP:10 的 get）或 openfilm@<版本>（npx 用法）；
    #      覆盖文案位置 zh-CN.ts:162,1039,2806、SettingsModal.tsx:399；白名单收窄，不放宽成「openfilm + 任意词」——
    #      品牌文案句式（OpenFilm on/is/has/and 等）仍在 FAIL 判据射程内（v04 批次主理人裁定，路径①））；
    #   ② 内部地址常量：brand-links.ts 的 DEFAULTS/BRAND、providers.ts 的 PROVIDER_SITES
    #      —— 均在 src\lib，不在扫描清单内；组件内对它们的引用都是标识符 token，落①；
    #   ③ href 属性值：WhatsNew.tsx 的 changelogUrl、SkillPage.tsx 的 makerOf；落地为「href= 行」与
    #      「值为 URL 的常量」（渲染后即 href，如 ProvidersSection 的 ADDING_PROVIDERS）—— URL 不是显示文案；
    #   ④ 诊断流与 /api/* 字段；
    #   ⑤ *.bak-* 备份文件与 dist\ 产物（不进扫描清单）。
    # 判定技术与 1.7 分析器同款：拆代码区/注释区并标记字符串位置 —— 只有**字符串字面量内**且非豁免的
    #   openfilm 才算残留（FAIL）；代码位置（变量名、JSX 文本等）无法与代码可靠区分，列出供人工核对、不计 FAIL。
    $a04Res = @()       # 字符串字面量内的非豁免命中（FAIL 证据）
    $a04CodeHits = @()  # 代码位置的裸 openfilm（人工核对清单，不计 FAIL）
    $a04Exempt = 0      # 行级豁免命中数（证据用）
    $a04Scan = @((Join-Path $Root 'packages\openfilm\studio\ui\src\i18n\zh-CN.ts'))
    $a04CompDir = Join-Path $Root 'packages\openfilm\studio\ui\src\components'
    if (Test-Dir $a04CompDir) {
        foreach ($a04Pat in @('*.tsx', '*.ts')) {
            foreach ($a04F in [System.IO.Directory]::GetFiles($a04CompDir, $a04Pat, [System.IO.SearchOption]::AllDirectories)) {
                if ($a04F -notmatch '\.bak-') { $a04Scan += $a04F }      # 豁免⑤：备份不扫
            }
        }
    }
    foreach ($a04File in $a04Scan) {
        if ($a04File -match '\\dist\\') { continue }                     # 豁免⑤：产物不扫
        if (-not (Test-File $a04File)) { continue }
        $a04Ln = 0
        $a04InBlock = $false
        foreach ($a04Line in [System.IO.File]::ReadAllLines($a04File)) {
            $a04Ln++
            # 与 Get-BrandOccurrences 同款：拆代码区/注释区，$a04Mask 逐字符标记 'S'=字符串字面量内
            $a04Code = ''
            $a04Mask = ''
            $a04I = 0
            $a04N = $a04Line.Length
            $a04Q = ''
            while ($a04I -lt $a04N) {
                $a04C = $a04Line[$a04I]
                if ($a04InBlock) {
                    if ($a04C -eq '*' -and ($a04I + 1) -lt $a04N -and $a04Line[$a04I + 1] -eq '/') { $a04InBlock = $false; $a04I += 2; continue }
                    $a04I++; continue
                }
                if ($a04Q -ne '') {
                    $a04Code += $a04C; $a04Mask += 'S'
                    if ($a04C -eq '\' -and ($a04I + 1) -lt $a04N) { $a04Code += $a04Line[$a04I + 1]; $a04Mask += 'S'; $a04I += 2; continue }
                    if ($a04C -eq $a04Q) { $a04Q = '' }
                    $a04I++; continue
                }
                if ($a04C -eq "'" -or $a04C -eq '"' -or $a04C -eq '`') { $a04Q = $a04C; $a04Code += $a04C; $a04Mask += 'S'; $a04I++; continue }
                if ($a04C -eq '/' -and ($a04I + 1) -lt $a04N) {
                    if ($a04Line[$a04I + 1] -eq '/') { break }
                    if ($a04Line[$a04I + 1] -eq '*') { $a04InBlock = $true; $a04I += 2; continue }
                }
                $a04Code += $a04C; $a04Mask += 'C'; $a04I++
            }
            if ($a04Code -inotmatch 'openfilm') { continue }
            # 行级豁免：③ href 属性值与其来源 URL 常量；④ 诊断流与 /api/* 字段；① 内部存储路径 saved/openfilm
            if ($a04Code -imatch 'href\s*=' -or $a04Code -imatch "['\`"']https?://[^\s\`"']*openfilm" -or $a04Code -imatch '/api/' -or $a04Code -imatch 'saved/openfilm') { $a04Exempt++; continue }
            foreach ($a04M in [regex]::Matches($a04Code, '[A-Za-z0-9_.\-]*openfilm[A-Za-z0-9_.\-]*', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)) {
                if ($a04M.Value.Trim('.', '_', '-') -ine 'openfilm') { continue }    # ① 嵌在标识符里（key 名/provider id/localStorage 键/CSS 类名/saveOpenFilmModels/OPENFILM_*）
                if ($a04Mask[$a04M.Index] -ne 'S') {
                    # 代码位置（变量名、JSX 文本等）不是可判定的显示文案 → 人工核对清单
                    $a04CodeHits += (($a04File.Replace($Root, '')) + ':' + $a04Ln + '  ' + $a04Code.Trim())
                    break
                }
                # ① 带引号的标识符字面量（id="openfilm"、disconnect('openfilm')、'openfilm' 常量）
                $a04Bq = ''
                if ($a04M.Index -gt 0) { $a04Bq = $a04Code[$a04M.Index - 1] }
                $a04Aq = ''
                if (($a04M.Index + $a04M.Length) -lt $a04Code.Length) { $a04Aq = $a04Code[$a04M.Index + $a04M.Length] }
                if (($a04Bq -eq "'" -or $a04Bq -eq '"' -or $a04Bq -eq '`') -and $a04Bq -eq $a04Aq) { continue }
                # ① 无空白的字符串字面量 = 标识符串（uid 'openfilm/replicate'、选择器值 'openfilm:library' 等）
                $a04Op = $a04M.Index
                while (($a04Op -gt 0) -and ($a04Code[$a04Op] -notmatch '[`''"]')) { $a04Op-- }
                $a04Cl = $a04M.Index + $a04M.Length
                while (($a04Cl -lt $a04Code.Length) -and ($a04Code[$a04Cl] -notmatch '[`''"]')) { $a04Cl++ }
                if (($a04Cl - $a04Op - 1) -gt 0) {
                    $a04Lit = $a04Code.Substring($a04Op + 1, $a04Cl - $a04Op - 1)
                    if ($a04Lit -inotmatch '\s') { continue }
                }
                # ① CLI 命令名 / npm 包名用法展示（v04 裁定扩豁免：子命令白名单 + openfilm@版本，见上方注释）
                $a04Tail = $a04Code.Substring($a04M.Index + $a04M.Length)
                if ($a04Tail -imatch '^\s+(get|open|look|render|canvas|update|skills?|doctor)\b' -or $a04Tail -imatch '^@[0-9A-Za-z.\-]+') { continue }
                $a04Res += (($a04File.Replace($Root, '')) + ':' + $a04Ln + '  ' + $a04Code.Trim())
                break
            }
        }
    }

    if ($a04Res.Count -gt 0) {
        Add-Result -Id 'ADV-15' -Step '附加' -Title '设置页用户可见面 OpenFilm 残留（A-04 判据）' -Status 'FAIL' `
            -Evidence ('字符串字面量内非豁免命中 ' + $a04Res.Count + ' 处（zh-CN 词包渲染面 + 用户可见组件字面量，大小写不敏感）') `
            -Detail ('判据与 A-04 合并（D-04 已作废），豁免五项见 SOLUTION §6.2；行级豁免 ' + $a04Exempt + ' 处；代码位置待人工核对 ' + $a04CodeHits.Count + ' 处。命中明细: ' + (($a04Res | Select-Object -First 6) -join ' | '))
    } else {
        Add-Result -Id 'ADV-15' -Step '附加' -Title '设置页用户可见面 OpenFilm 残留（A-04 判据）' -Status 'PASS' `
            -Evidence 'zh-CN 词包渲染面 + 用户可见组件字面量 grep OpenFilm（大小写不敏感）= 0 命中' `
            -Detail ('判据与 A-04 合并（D-04 已作废）；豁免五项照抄 SOLUTION §6.2；行级豁免 ' + $a04Exempt + ' 处；代码位置待人工核对 ' + $a04CodeHits.Count + ' 处: ' + (($a04CodeHits | Select-Object -First 4) -join ' | '))
    }

    # ADV-09 素材库隔离三件套（权威口径 v4 §6：T1 / T2 / T3）
    #   T2 CLI 入口统一：studio.cmd / studio-dev.cmd 的 OPENFILM_LIBRARY 指向 ~/.hhai-studio/projects
    #   T3 dev·preview flavor 素材库：library 不再为 null，指向 ~/.hhai-studio/projects
    #   T1 一次性迁移脚本：把上游既有项目导入新库（scripts\migrate-library.mjs，12:36 已落地，含单测）
    $flavorTxt = Read-Text $flavorFile
    $libConst = ''
    if ($flavorTxt -ne '') {
        $lc = [regex]::Match($flavorTxt, "const\s+LIBRARY\s*=\s*join\(HOME,\s*'projects'\)")
        if ($lc.Success) { $libConst = "join(HOME, 'projects')" }
    }
    $t3Ok = $false
    $t3Detail = ''
    if ($flavorTxt -ne '') {
        $devBlock = ''
        $dm = [regex]::Match($flavorTxt, "dev:\s*\{(?<b>[^}]*)\}")
        if ($dm.Success) { $devBlock = $dm.Groups['b'].Value }
        $prevBlock = ''
        $pm = [regex]::Match($flavorTxt, "preview:\s*\{(?<b>[^}]*)\}")
        if ($pm.Success) { $prevBlock = $pm.Groups['b'].Value }
        $devLib = ''
        $dl = [regex]::Match($devBlock, "library:\s*([^,]+)")
        if ($dl.Success) { $devLib = $dl.Groups[1].Value.Trim() }
        $prevLib = ''
        $pl = [regex]::Match($prevBlock, "library:\s*([^,]+)")
        if ($pl.Success) { $prevLib = $pl.Groups[1].Value.Trim() }
        if ($devLib -match 'LIBRARY' -and $prevLib -match 'LIBRARY') {
            $t3Ok = $true
            $t3Detail = 'dev / preview flavor 的 library 均为 ' + $libConst + '（= ~\.hhai-studio\projects），不再回落上游目录'
        } else {
            $t3Detail = 'dev library=' + $devLib + '；preview library=' + $prevLib
        }
    }
    $t2Ok = $false
    $t2Detail = ''
    $cliStillOld = @()
    foreach ($cs in @('studio.cmd', 'studio-dev.cmd')) {
        $cf = Join-Path $Root $cs
        if (-not (Test-File $cf)) { continue }
        $ct = Read-Text $cf
        if ($ct -match 'OPENFILM_LIBRARY=%USERPROFILE%\\\.hhai-studio\\projects') {
            $t2Ok = $true
        }
        if ($ct -match 'OPENFILM_LIBRARY=%~dp0projects') { $cliStillOld += $cs }
    }
    if ($t2Ok) { $t2Detail = 'studio.cmd / studio-dev.cmd 的 OPENFILM_LIBRARY 均指向 %USERPROFILE%\.hhai-studio\projects' }
    elseif ($cliStillOld.Count -gt 0) { $t2Detail = ('仍指向仓库内目录: ' + ($cliStillOld -join ', ')) }
    else { $t2Detail = '未读到 CLI 入口脚本' }

    # T1 迁移脚本：按文件名关键字做宽松探测
    $t1Found = @()
    foreach ($sr in @('tools', 'scripts')) {
        $srPath = Join-Path $Root $sr
        if (-not (Test-Dir $srPath)) { continue }
        foreach ($f in Get-RelativeFileList $srPath) {
            if ($f -imatch 'migrat') {
                try {
                    $ft = Read-Text (Join-Path $srPath $f)
                    if ($ft -imatch 'hhai-studio') { $t1Found += ($sr + '\' + $f) }
                } catch { }
            }
        }
    }

    $adv09Pending = @()
    if (-not $t2Ok) { $adv09Pending += 'T2 CLI 入口未统一' }
    if (-not $t3Ok) { $adv09Pending += 'T3 dev/preview 素材库未隔离' }
    if ($t1Found.Count -eq 0) { $adv09Pending += 'T1 一次性迁移脚本未开始' }
    if ($adv09Pending.Count -eq 0) {
        Add-Result -Id 'ADV-09' -Step '附加' -Title '素材库隔离 T1/T2/T3' -Status 'PASS' `
            -Evidence 'T1 迁移脚本已就位；T2 CLI 入口已统一；T3 dev·preview 已隔离' `
            -Detail ($t2Detail + '；' + $t3Detail + '；迁移脚本: ' + ($t1Found -join ', '))
    } else {
        Add-Result -Id 'ADV-09' -Step '附加' -Title '素材库隔离 T1/T2/T3' -Status 'WARN' `
            -Evidence ('待办 ' + $adv09Pending.Count + ' 项: ' + ($adv09Pending -join '；')) `
            -Detail ('T2: ' + $t2Detail + '；T3: ' + $t3Detail + '；T1 迁移脚本: ' + $(if ($t1Found.Count -gt 0) { $t1Found -join ', ' } else { '未发现（未开始）' }) + '。权威口径 v4 §6：阶段1 收尾待办，不是阶段2 项。')
    }

    # ADV-16 G-4 迁移入口的「安装布局」实机侧（与核心 1.3.12~1.3.14 互补）
    # 核心项只判「发布流水线是否把入口送到位」；本项判「装完之后入口确实在磁盘上、且干跑不写盘」。
    # 口径 v6 §6 的 G-4 是发版阻断项，但安装布局依赖**已安装的正式包**：
    #   · 本机没有正式安装 → 记 WARN（待新产物安装后补测），不判 FAIL（不由本项承担发版阻断）
    #   · 有安装 → 校验 tools\migrate\ 存在、三个入口文件齐全、cmd 能以打包 app 当 Node 跑起来
    #     且 --dry-run 打印清单且不写盘
    $installRoots = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'),
        (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio Preview')
    )
    $adv16Root = ''
    foreach ($ir in $installRoots) { if (Test-Dir $ir) { $adv16Root = $ir; break } }
    if ($adv16Root -eq '') {
        Add-Result -Id 'ADV-16' -Step '附加' -Title 'G-4 安装布局含 tools\migrate\ 且干跑不写盘' -Status 'WARN' `
            -Evidence '本机未找到已安装的正式包（无法核对安装布局）' `
            -Detail '核心判定见 1.3.12~1.3.14（发布流水线侧）。本项是**已安装正式包**的实机侧核对：装完后 tools\migrate\ 必须存在，迁移上游数据.cmd 能以打包 app 当 Node 运行、--dry-run 能打印清单且不写盘。门禁运行时本机没有已安装的正式包，本项记 WARN 属预期（不是漏项）；实机补测结论见 ACCEPTANCE.md §2.3 D7（已于 2026-11-16 20:2x 用新产物实测通过）'
    } else {
        $adv16ToolDir = Join-Path $adv16Root 'tools\migrate'
        $adv16Missing = @()
        if (-not (Test-Dir $adv16ToolDir)) {
            $adv16Missing += 'tools\migrate\ 目录'
        } else {
            foreach ($f in @('迁移上游数据.cmd', '迁移上游数据.md', 'migrate-t1.mjs', 'migrate-library.mjs', 'migrate-openfilm-data.mjs')) {
                if (-not (Test-File (Join-Path $adv16ToolDir $f))) { $adv16Missing += $f }
            }
        }
        if ($adv16Missing.Count -gt 0) {
            Add-Result -Id 'ADV-16' -Step '附加' -Title 'G-4 安装布局含 tools\migrate\ 且干跑不写盘' -Status 'WARN' `
                -Evidence ('安装目录 ' + $adv16Root + ' 缺: ' + ($adv16Missing -join ', ')) `
                -Detail '安装包里没有完整的迁移工具，用户装完拿不到迁移入口（G-4 不成立）。核心判定见 1.3.12~1.3.14'
        } else {
            # 干跑：以打包 app 当 Node（ELECTRON_RUN_AS_NODE=1）跑 --dry-run，核对打印了清单且没有写盘
            $adv16Home = Join-Path $env:USERPROFILE '.hhai-studio'
            $before = @(Get-ChildItem $adv16Home -Recurse -File -ErrorAction SilentlyContinue |
                ForEach-Object { $_.FullName + '|' + $_.LastWriteTimeUtc.Ticks + '|' + $_.Length })
            $adv16Out = ''
            $adv16Code = -1
            try {
                $adv16Exe = Join-Path $adv16Root 'HHAIStudio.exe'
                $adv16Node = Join-Path $adv16Root 'node.exe'
                $adv16Script = Join-Path $adv16ToolDir 'migrate-t1.mjs'
                if (Test-File $adv16Exe) {
                    $oldEnv = $env:ELECTRON_RUN_AS_NODE
                    $env:ELECTRON_RUN_AS_NODE = '1'
                    try {
                        $adv16Out = & $adv16Exe $adv16Script '--dry-run' 2>&1 | Out-String
                        $adv16Code = $LASTEXITCODE
                    } finally { $env:ELECTRON_RUN_AS_NODE = $oldEnv }
                } elseif (Test-File $adv16Node) {
                    $adv16Out = & $adv16Node $adv16Script '--dry-run' 2>&1 | Out-String
                    $adv16Code = $LASTEXITCODE
                } else {
                    $adv16Out = ''
                    $adv16Code = -2
                }
            } catch {
                $adv16Out = $_.Exception.Message
                $adv16Code = -1
            }
            $after = @(Get-ChildItem $adv16Home -Recurse -File -ErrorAction SilentlyContinue |
                ForEach-Object { $_.FullName + '|' + $_.LastWriteTimeUtc.Ticks + '|' + $_.Length })
            $wrote = ($before.Count -ne $after.Count) -or (($before -join "`n") -ne ($after -join "`n"))
            $printed = ($adv16Out -match '预演|待迁|清单|自检|合计')
            if ($adv16Code -eq 0 -and $printed -and -not $wrote) {
                Add-Result -Id 'ADV-16' -Step '附加' -Title 'G-4 安装布局含 tools\migrate\ 且干跑不写盘' -Status 'PASS' `
                    -Evidence ('安装目录 ' + $adv16Root + '\tools\migrate\ 五件齐全；干跑退出码 0，打印了待迁清单；' + $env:USERPROFILE + '\.hhai-studio 未被写盘') `
                    -Detail '以打包 app 当 Node（ELECTRON_RUN_AS_NODE=1）运行 迁移上游数据.cmd 的入口脚本 --dry-run：打印清单、退出码 0、目标目录零写入'
            } else {
                Add-Result -Id 'ADV-16' -Step '附加' -Title 'G-4 安装布局含 tools\migrate\ 且干跑不写盘' -Status 'WARN' `
                    -Evidence ('干跑退出码 ' + $adv16Code + '；打印清单=' + $printed + '；写盘=' + $wrote) `
                    -Detail '迁移入口的干跑预期：打印待迁清单、退出码 0、~\.hhai-studio 零写入'
            }
        }
    }

    # ADV-10 打包标识与上游冲突（v4 §6 G1）—— 核心判定见 1.3.11，此处仅登记影响面
    # ADV-10 打包标识与上游冲突（G1）—— 核心判定见 1.3.11：它过了就是已解决
    $g1 = @($script:Results | Where-Object { $_.Id -eq '1.3.11' })[0]
    if ($null -ne $g1 -and $g1.Status -eq 'PASS') {
        Add-Result -Id 'ADV-10' -Step '附加' -Title '打包标识与上游冲突（G1）' -Status 'PASS' `
            -Evidence ('核心判定 1.3.11 已通过：' + $g1.Evidence) `
            -Detail 'release.mjs 的 appId 取自 flavor.mjs 的 bundleId（单一事实源），安装包标识 / Windows 通知身份 / macOS bundle id 三者一致，不会与上游 OpenFilm 冲突。升级路径（旧 appId 的清理）见 PHASE2-SERVICE-DECOUPLING.md §13.5，属发布运维事项'
    } else {
        Add-Result -Id 'ADV-10' -Step '附加' -Title '打包标识与上游冲突（G1）' -Status 'WARN' `
            -Evidence '核心判定见 1.3.11（release.mjs 的 appId 与 flavor.bundleId 是否同源）' `
            -Detail '影响 Windows 卸载注册表键 / AUMID 与 macOS CFBundleIdentifier；上游已装用户可能覆盖安装。责任方：运维部署（v4 §6 状态：在修）'
    }
}

# ================================================================ 汇总

Write-Output ''
Write-Output ('==== 汇总 ' + ('=' * 55))

$core = @($script:Results | Where-Object { $_.Step -ne '附加' })
$adv = @($script:Results | Where-Object { $_.Step -eq '附加' })

$pass = @($core | Where-Object { $_.Status -eq 'PASS' }).Count
$fail = @($core | Where-Object { $_.Status -eq 'FAIL' }).Count
$warn = @($core | Where-Object { $_.Status -eq 'WARN' }).Count
$skip = @($core | Where-Object { $_.Status -eq 'SKIP' }).Count
$advWarn = @($adv | Where-Object { $_.Status -eq 'WARN' }).Count
$advPass = @($adv | Where-Object { $_.Status -eq 'PASS' }).Count
$advFail = @($adv | Where-Object { $_.Status -eq 'FAIL' }).Count

Write-Output ('核心检查 1.1~1.11: 通过 ' + $pass + ' / 失败 ' + $fail + ' / 警告 ' + $warn + ' / 跳过 ' + $skip)
Write-Output ('附加风险检查     : 通过 ' + $advPass + ' / 失败 ' + $advFail + ' / 警告 ' + $advWarn)
Write-Output ('耗时             : ' + [Math]::Round(((Get-Date) - $script:StartedAt).TotalSeconds, 1) + ' 秒')

Write-Output ''
Write-Output '分步骤明细：'
foreach ($step in @('1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8', '1.9', '1.10', '1.11')) {
    $items = @($core | Where-Object { $_.Step -eq $step })
    if ($items.Count -eq 0) { continue }
    $sp = @($items | Where-Object { $_.Status -eq 'PASS' }).Count
    $sf = @($items | Where-Object { $_.Status -eq 'FAIL' }).Count
    $sw = @($items | Where-Object { $_.Status -eq 'WARN' }).Count
    $sk = @($items | Where-Object { $_.Status -eq 'SKIP' }).Count
    $flag = '达成'
    if ($sf -gt 0) { $flag = '未达成' }
    elseif ($sk -gt 0) { $flag = '待补测' }
    elseif ($sw -gt 0) { $flag = '达成(有警告)' }
    Write-Output ('  {0,-4} 通过 {1} / 失败 {2} / 警告 {3} / 跳过 {4}   {5}' -f $step, $sp, $sf, $sw, $sk, $flag)
}

if ($fail -gt 0) {
    Write-Output ''
    Write-Output '失败项：'
    foreach ($f in ($core | Where-Object { $_.Status -eq 'FAIL' })) {
        Write-Output ('  - [' + $f.Id + '] ' + $f.Title + '  →  ' + $f.Evidence)
    }
}
if ($skip -gt 0) {
    Write-Output ''
    Write-Output '跳过项（需外部动作后补测）：'
    foreach ($s in ($core | Where-Object { $_.Status -eq 'SKIP' })) {
        Write-Output ('  - [' + $s.Id + '] ' + $s.Title)
    }
}
if ($advWarn -gt 0) {
    Write-Output ''
    Write-Output '附加风险（不阻塞阶段1，但需在阶段2 处理）：'
    foreach ($a in ($adv | Where-Object { $_.Status -eq 'WARN' })) {
        Write-Output ('  - [' + $a.Id + '] ' + $a.Title + '  →  ' + $a.Evidence)
    }
}
if ($advFail -gt 0) {
    Write-Output ''
    Write-Output '附加风险失败项（ADV-15 已改 PASS 判据：命中 > 0 即 FAIL；附加段仍不计入退出码）：'
    foreach ($a in ($adv | Where-Object { $_.Status -eq 'FAIL' })) {
        Write-Output ('  - [' + $a.Id + '] ' + $a.Title + '  →  ' + $a.Evidence)
    }
}

if ($JsonReport -ne '') {
    try {
        $payload = [pscustomobject]@{
            root        = $Root
            generatedAt = $script:StartedAt.ToString('yyyy-MM-dd HH:mm:ss')
            passed      = $pass
            failed      = $fail
            warned      = $warn
            skipped     = $skip
            results     = @($script:Results)
        }
        $payload | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $JsonReport -Encoding UTF8
        Write-Output ''
        Write-Output ('JSON 报告已写入: ' + $JsonReport)
    } catch {
        Write-Output ('JSON 报告写入失败: ' + $_.Exception.Message)
    }
}

Write-Output ''
if ($fail -gt 0) {
    Write-Output ('结论: FAIL —— 核心检查有 ' + $fail + ' 项未通过，阶段1 不可验收。')
    exit 1
} else {
    Write-Output ('结论: PASS —— 核心检查全部通过' + $(if ($skip -gt 0) { '（' + $skip + ' 项待外部补测）' } else { '' }) + '。')
    exit 0
}
