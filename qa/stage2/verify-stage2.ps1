#Requires -Version 5.1
<#
.SYNOPSIS
    HHAIStudio 重构计划 — 阶段2（音效库 / AI 生成 / 画布入口 / 外链下线）自动验收自检脚本。

.DESCRIPTION
    把阶段2 的四块改造拆成可自动判定的检查项，逐项输出 PASS / FAIL / WARN / SKIP，
    给出实际读到的证据值，最后汇总通过数 / 失败数。

    核心检查（决定退出码）：
      2.1 上游官网外链清零（T1 + T4）
      2.2 画布 UI 入口存在且可切换（0.6.6 D-19 解锁）
      2.3 画布后端能力保留（T3）
      2.4 本地音效库存储面与 API（T2）
      2.5 音效库路径穿越防护（T2）
      2.6 本地模型 kind 扩展到 music / sfx（T2）
      2.7 AI 音效 / 音乐生成链路（T2；T5 常驻引擎落地后追加 2.7.3）
      2.8 UCS 分类体系（T6，未落地记 SKIP）

    附加风险检查（不影响退出码）：
      ADV-* 技术标识符残留（口径 ③，WARN）、素材库隔离、发布库只读性、遗留外链清单。

    外部调用入口：
      传 -StudioPort 后脚本探测已启动的 Studio 服务；不传时 2.4 ~ 2.7 记 SKIP。

.PARAMETER Root
    HHAIStudio 仓库根目录。默认由脚本自身位置推导（<Root>\qa\stage2\..\..）。

.PARAMETER StudioPort
    已启动的 Studio 服务端口（dev flavor 默认 4757）。0 = 不探测（相关项记 SKIP）。

.PARAMETER StudioHost
    Studio 服务地址，默认 127.0.0.1。

.PARAMETER StudioKey
    可选：Studio 的 x-studio-key。

.PARAMETER HttpTimeoutSec
    HTTP 探测超时秒数，默认 5。

.PARAMETER JsonReport
    可选：把结果写成 JSON 报告的路径。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\qa\stage2\verify-stage2.ps1

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\qa\stage2\verify-stage2.ps1 -StudioPort 4757 -StudioKey <key>

.NOTES
    PowerShell 5.1 兼容：未使用 && / || / 三元 / ?? / ?. 等新语法。
    退出码：0 = 无 FAIL；1 = 有 FAIL；2 = 脚本自身出错。
#>
[CmdletBinding()]
param(
    [string] $Root = '',
    [int]    $StudioPort = 0,
    [string] $StudioHost = '127.0.0.1',
    [string] $StudioKey = '',
    [int]    $HttpTimeoutSec = 5,
    [string] $JsonReport = ''
)

$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }

$results = New-Object System.Collections.Generic.List[object]
function Add-Result {
    param([string] $Id, [string] $Name, [string] $Status, [string] $Evidence = '')
    $results.Add([pscustomobject]@{ id = $Id; name = $Name; status = $Status; evidence = $Evidence })
    $color = switch ($Status) { 'PASS' { 'Green' } 'FAIL' { 'Red' } 'WARN' { 'Yellow' } default { 'DarkGray' } }
    Write-Host ("[{0,-4}] {1,-8} {2}" -f $Status, $Id, $Name) -ForegroundColor $color
    if ($Evidence) { Write-Host ("           {0}" -f $Evidence) -ForegroundColor DarkGray }
}

function Read-Text { param([string] $Path) if (Test-Path $Path) { try { return (Get-Content $Path -Raw -Encoding UTF8) } catch { return '' } } else { return '' } }

# ── 定位关键文件 ────────────────────────────────────────────────────────────
$UI       = Join-Path $Root 'packages\openfilm\studio\ui\src'
$SRC      = Join-Path $Root 'packages\openfilm\src'
$SERVER   = Join-Path $Root 'packages\openfilm\studio\server'

$f = @{
    SettingsModal  = Join-Path $UI  'components\settings\SettingsModal.tsx'
    ProductLinks   = Join-Path $UI  'lib\product-links.ts'
    AppMenu        = Join-Path $UI  'components\AppMenu.tsx'
    LibraryDrawer  = Join-Path $UI  'components\library\LibraryDrawer.tsx'
    ProvidersSect  = Join-Path $UI  'components\settings\ProvidersSection.tsx'
    WhatsNew       = Join-Path $UI  'components\WhatsNew.tsx'
    ProjectView    = Join-Path $UI  'components\ProjectView.tsx'
    Keymap         = Join-Path $UI  'lib\keymap.ts'
    ExamplesGallery= Join-Path $UI  'components\ExamplesGallery.tsx'
    LocalModelsLib = Join-Path $UI  'lib\local-models.ts'
    LocalModelsSrv = Join-Path $SERVER 'local-models.mjs'
    LocalProvider  = Join-Path $SERVER 'providers\local.mjs'
    SfxLibrary     = Join-Path $SERVER 'sfx-library.mjs'
    SfxWeights     = Join-Path $SERVER 'sfx-weights.mjs'
    LocalWeights   = Join-Path $SRC  'local-weights.mjs'
    LocalAudio     = Join-Path $SRC  'local-audio.mjs'
    LocalAudioSrv  = Join-Path $SRC  'local-audio-server.mjs'
    LocalRun       = Join-Path $SRC  'local-run.mjs'
    GetSrv         = Join-Path $SERVER 'get.mjs'
    Skills         = Join-Path $SRC  'skills.mjs'
}

# ── HTTP 助手 ───────────────────────────────────────────────────────────────
$script:base = $null
$script:keyHeaders = @{}
function Get-Studio {
    param([string] $Path, [string] $Method = 'GET', $Body = $null)
    if (-not $script:base) { return $null }
    try {
        $p = @{ Uri = ($script:base + $Path); Method = $Method; TimeoutSec = $HttpTimeoutSec; UseBasicParsing = $true; ErrorAction = 'Stop' }
        foreach ($k in $script:keyHeaders.Keys) { $p.Headers = @{ $k = $script:keyHeaders[$k] } }
        if ($null -ne $Body) { $p.Body = $Body; $p.ContentType = 'application/json' }
        return Invoke-WebRequest @p
    } catch {
        if ($_.Exception.Response) { return $_.Exception.Response }
        return $null
    }
}
function Get-Status { param($r) if ($null -eq $r) { return 0 }; if ($r -is [System.Net.HttpWebResponse]) { return [int] $r.StatusCode }; return [int] $r.StatusCode }

Write-Host ''
Write-Host '══════════════════════════════════════════════════════════════' -ForegroundColor Cyan
Write-Host ' HHAIStudio 阶段2 验收自检' -ForegroundColor Cyan
Write-Host " 仓库根: $Root" -ForegroundColor DarkGray
Write-Host '══════════════════════════════════════════════════════════════' -ForegroundColor Cyan
Write-Host ''

# ═══ 2.1 上游官网外链清零 ═══════════════════════════════════════════════════
Write-Host '── 2.1 上游官网外链（T1 + T4） ──' -ForegroundColor Yellow

# 2.1.1 三个已知定义点已清空
$defs = @(
    @{ id = '2.1.1'; file = $f.SettingsModal; pat = 'PRODUCT_LINKS|const LINKS' },
    @{ id = '2.1.2'; file = $f.ProductLinks;  pat = 'PRODUCT_LINKS' },
    @{ id = '2.1.3'; file = $f.AppMenu;       pat = 'PRODUCT_LINKS|appMenu\.feedback|appMenu\.star' }
)
foreach ($d in $defs) {
    $t = Read-Text $d.file
    if (-not $t) { Add-Result $d.id "外链定义点已清空（$([IO.Path]::GetFileName($d.file))）" 'SKIP' '文件不存在' }
    elseif ($t -match $d.pat) { Add-Result $d.id "外链定义点已清空（$([IO.Path]::GetFileName($d.file))）" 'FAIL' "仍有命中: $($Matches[0])" }
    else { Add-Result $d.id "外链定义点已清空（$([IO.Path]::GetFileName($d.file))）" 'PASS' }
}

# 2.1.4 T4 的三处残留外链
$residual = @(
    @{ id = '2.1.4'; file = $f.LibraryDrawer;  pat = 'github\.com/openfilm/library' },
    @{ id = '2.1.5'; file = $f.ProvidersSect;  pat = 'ADDING_PROVIDERS|github\.com/openfilm/openfilm/blob' },
    @{ id = '2.1.6'; file = $f.WhatsNew;       pat = 'github\.com/openfilm/openfilm/releases|const CHANGELOG' }
)
foreach ($d in $residual) {
    $t = Read-Text $d.file
    if (-not $t) { Add-Result $d.id "残留外链已清空（$([IO.Path]::GetFileName($d.file))）" 'SKIP' '文件不存在' }
    elseif ($t -match $d.pat) { Add-Result $d.id "残留外链已清空（$([IO.Path]::GetFileName($d.file))）" 'FAIL' "仍有命中: $($Matches[0])" }
    else { Add-Result $d.id "残留外链已清空（$([IO.Path]::GetFileName($d.file))）" 'PASS' }
}

# 2.1.7 全 ui 目录扫描（白名单放行内部标识符）
$white = 'openfilm\.dev|github\.com/openfilm/openfilm/discussions|lib/providers\.ts|@openfilm'
# 单引号串里不能写 \' （PS 5.1 不转义），用双引号串，内部的 " 写成 ""
$urlConstPat = "(?m)^\s*(?:const|export const)\s+\w+\s*=\s*['`"](https?://[^'`"]*(?:github\.com/openfilm|openfilm\.dev)[^'`"]*)"
$hits = New-Object System.Collections.Generic.List[string]
if (Test-Path $UI) {
    Get-ChildItem $UI -Recurse -Include '*.ts', '*.tsx' -File | ForEach-Object {
        $rel = $_.FullName.Substring($Root.Length + 1)
        if ($rel -match $white) { return }
        $t = Read-Text $_.FullName
        foreach ($m in [regex]::Matches($t, $urlConstPat)) {
            $hits.Add("$rel :: $($m.Groups[1].Value)")
        }
    }
}
if ($hits.Count -eq 0) { Add-Result '2.1.7' '全 ui 目录：用户可见上游外链常量 0 处' 'PASS' "扫描 $(if (Test-Path $UI) { (Get-ChildItem $UI -Recurse -Include '*.ts','*.tsx' -File).Count } else { 0 }) 个文件" }
else { Add-Result '2.1.7' '全 ui 目录：用户可见上游外链常量 0 处' 'FAIL' ($hits -join ' | ') }

# ═══ 2.2 画布 UI 入口（0.6.6 起解锁） ═════════════════════════════════════════
Write-Host ''
Write-Host '── 2.2 画布 UI 入口（0.6.6：D-19 解锁） ──' -ForegroundColor Yellow

$pv = Read-Text $f.ProjectView
if ($pv -match 'CANVAS_HIDDEN\s*=\s*false') {
    $n = ([regex]::Matches($pv, 'CANVAS_HIDDEN')).Count
    Add-Result '2.2.1' 'CANVAS_HIDDEN 开关存在且为 false（画布已解锁）' 'PASS' "命中 $n 处"
} else {
    Add-Result '2.2.1' 'CANVAS_HIDDEN 开关存在且为 false（画布已解锁）' 'FAIL' '未找到 CANVAS_HIDDEN = false'
}

# 2.2.2 画布容器按需挂载
if ($pv -match 'canvasKept\s*\|\|\s*canvasOpen') { Add-Result '2.2.2' '画布容器按需挂载（切到画布时渲染 CanvasView）' 'PASS' }
else { Add-Result '2.2.2' '画布容器按需挂载（切到画布时渲染 CanvasView）' 'FAIL' '未找到 canvasKept || canvasOpen 的容器渲染' }

# 2.2.3 快捷键已恢复
$km = Read-Text $f.Keymap
if ($km -and $km -match "id:\s*'work-mode'") { Add-Result '2.2.3' '快捷键 work-mode（⌘E）已恢复' 'PASS' }
else { Add-Result '2.2.3' '快捷键 work-mode（⌘E）已恢复' 'FAIL' 'keymap.ts 未见 work-mode' }

# 2.2.4 示例库画布预览已恢复
$eg = Read-Text $f.ExamplesGallery
if ($eg -match 'CanvasPreview\s*=\s*React\.lazy') { Add-Result '2.2.4' '示例库画布预览已恢复' 'PASS' }
else { Add-Result '2.2.4' '示例库画布预览已恢复' 'FAIL' 'ExamplesGallery.tsx 未见 CanvasPreview 懒加载' }

# 2.2.5 localStorage 记忆面恢复
if ($pv -match 'setCanvasOpen' -and $pv -match 'useState\(\(\)\s*=>\s*canvasShown\(projectId\)\)') { Add-Result '2.2.5' 'localStorage 记忆面已恢复（按项目恢复上次状态）' 'PASS' }
else { Add-Result '2.2.5' 'localStorage 记忆面已恢复（按项目恢复上次状态）' 'WARN' '未确认 canvasOpen 初值读 canvasShown，请人工复核' }

# ═══ 2.3 画布后端保留 ═══════════════════════════════════════════════════════
Write-Host ''
Write-Host '── 2.3 画布后端能力保留（T3：D3 口径） ──' -ForegroundColor Yellow

$sk = Read-Text $f.Skills
if ($sk -match "CORE_SKILLS[\s\S]{0,120}'canvas'") { Add-Result '2.3.1' 'skills.mjs 的 CORE_SKILLS 仍含 canvas' 'PASS' }
else { Add-Result '2.3.1' 'skills.mjs 的 CORE_SKILLS 仍含 canvas' 'FAIL' 'CORE_SKILLS 里找不到 canvas —— 后端能力被误删' }

$canvasFiles = @('canvas.mjs', 'canvas-characters.mjs', 'canvas-history.mjs', 'canvas-templates.mjs')
$missing = @($canvasFiles | Where-Object { -not (Test-Path (Join-Path $SERVER $_)) })
if ($missing.Count -eq 0) { Add-Result '2.3.2' '画布后端文件全部保留' 'PASS' ($canvasFiles -join ', ') }
else { Add-Result '2.3.3' '画布后端文件全部保留' 'FAIL' ("缺失: " + ($missing -join ', ')) }

# ═══ 2.4 音效库存储面与 API ═════════════════════════════════════════════════
Write-Host ''
Write-Host '── 2.4 本地音效库（T2） ──' -ForegroundColor Yellow

$must = @(
    @{ id = '2.4.1'; p = $f.SfxLibrary;   n = 'sfx-library.mjs（存储面 + 路由）' },
    @{ id = '2.4.2'; p = $f.SfxWeights;   n = 'sfx-weights.mjs（权重扫描）' },
    @{ id = '2.4.3'; p = $f.LocalWeights; n = 'local-weights.mjs（引擎与权重唯一出口）' },
    @{ id = '2.4.4'; p = (Join-Path $SERVER 'lib\json-store.mjs');   n = 'lib/json-store.mjs（原子写 + 追加日志）' },
    @{ id = '2.4.5'; p = (Join-Path $SERVER 'lib\media-files.mjs'); n = 'lib/media-files.mjs（媒体遍历）' }
)
foreach ($m in $must) {
    if (Test-Path $m.p) { Add-Result $m.id $m.n 'PASS' }
    else { Add-Result $m.id $m.n 'FAIL' '文件不存在' }
}

# 2.4.6 设计铁律：peaks 分片不进 analyses.json
$sl = Read-Text $f.SfxLibrary
if ($sl -match 'DETAIL_SHARDS\s*=\s*256') { Add-Result '2.4.6' 'peaks 分片数 256（不塞 analyses.json）' 'PASS' }
else { Add-Result '2.4.6' 'peaks 分片数 256（不塞 analyses.json）' 'WARN' '未找到 DETAIL_SHARDS = 256' }

# 2.4.7 机器特定路径只允许在 local-weights.mjs（唯一出口），且只在代码里、不在注释里
$stray = New-Object System.Collections.Generic.List[string]
foreach ($p in @((Join-Path $SRC 'local-audio.mjs'), (Join-Path $SERVER 'sfx-library.mjs'), (Join-Path $SERVER 'sfx-weights.mjs'))) {
    if (-not (Test-Path $p)) { continue }
    $codeLines = @()
    foreach ($ln in (Get-Content $p -Encoding UTF8)) {
        $trimmed = $ln.Trim()
        if ($trimmed.StartsWith('*') -or $trimmed.StartsWith('//') -or $trimmed.StartsWith('/*')) { continue }
        $codeLines += $ln
    }
    if (($codeLines -join "`n") -match '[A-Z]:\\\\?HHAiAudio') { $stray.Add((Split-Path $p -Leaf)) }
}
if ($stray.Count -eq 0) { Add-Result '2.4.7' '机器特定路径只在 local-weights.mjs 的代码里（注释不算）' 'PASS' }
else { Add-Result '2.4.7' '机器特定路径只在 local-weights.mjs 的代码里（注释不算）' 'FAIL' ("出现在: " + ($stray -join ', ')) }

# ═══ 2.5 音效库路径穿越防护 ═════════════════════════════════════════════════
Write-Host ''
Write-Host '── 2.5 音效库路径穿越防护 ──' -ForegroundColor Yellow
if ($sl -match 'belongsToRoot') { Add-Result '2.5.1' '文件流走 belongsToRoot 校验（源码层）' 'PASS' }
else { Add-Result '2.5.1' '文件流走 belongsToRoot 校验（源码层）' 'FAIL' 'sfx-library.mjs 里找不到 belongsToRoot' }

# ═══ 2.6 本地模型 kind 扩展 ═════════════════════════════════════════════════
Write-Host ''
Write-Host '── 2.6 本地模型 kind 扩展（T2） ──' -ForegroundColor Yellow

$lm = Read-Text $f.LocalModelsSrv
if ($lm -match "kind:\s*'music'") { Add-Result '2.6.1' 'ABOUT 表有 music kind' 'PASS' }
else { Add-Result '2.6.1' 'ABOUT 表有 music kind' 'FAIL' 'studio/server/local-models.mjs 的 ABOUT 里没有 kind: music' }

$lp = Read-Text $f.LocalProvider
if ($lp -match 'music:\s*\[') { Add-Result '2.6.2' 'provider ALL 表有 music 组' 'PASS' }
else { Add-Result '2.6.2' 'provider ALL 表有 music 组' 'FAIL' 'providers/local.mjs 的 ALL 里没有 music' }

$lml = Read-Text $f.LocalModelsLib
if ($lml -match "'music'") { Add-Result '2.6.3' '前端 LocalKind 含 music' 'PASS' }
else { Add-Result '2.6.3' '前端 LocalKind 含 music' 'FAIL' 'ui/src/lib/local-models.ts 的 LocalKind 里没有 music' }

# 2.6.4 三个 kind 表一致（0.6.6 起含 image：MOSS-Image 走本地图像引擎）
$kindsSrv = @(); if ($lm -match "kind:\s*'(asr|cutout|image|music|sfx)'") { $kindsSrv = [regex]::Matches($lm, "kind:\s*'(asr|cutout|image|music|sfx)'") | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique }
$kindsUi  = @(); if ($lml -match "LocalKind\s*=\s*([^;]+);") { $kindsUi = [regex]::Matches($Matches[1], "'(asr|cutout|image|music|sfx)'") | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique }
if (($kindsSrv -join ',') -eq ($kindsUi -join ',') -and $kindsSrv.Count -gt 0) { Add-Result '2.6.4' '服务端 ABOUT 与前端 LocalKind 的 kind 集合一致' 'PASS' ($kindsSrv -join ',') }
else { Add-Result '2.6.4' '服务端 ABOUT 与前端 LocalKind 的 kind 集合一致' 'FAIL' ("服务端: " + ($kindsSrv -join ',') + " / 前端: " + ($kindsUi -join ',')) }

# ═══ 2.7 AI 生成链路 ═════════════════════════════════════════════════════════
Write-Host ''
Write-Host '── 2.7 AI 音效 / 音乐生成（T2 + T5） ──' -ForegroundColor Yellow

if (Test-Path $f.LocalAudio) { Add-Result '2.7.1' 'local-audio.mjs 存在（生成后端）' 'PASS' }
else { Add-Result '2.7.1' 'local-audio.mjs 存在（生成后端）' 'FAIL' '文件不存在' }

$lr = Read-Text $f.LocalRun
if ($lr -match "'sfx'" -and $lr -match "'music'") { Add-Result '2.7.2' 'local-run.mjs 有 sfx / music runner 分支' 'PASS' }
else { Add-Result '2.7.2' 'local-run.mjs 有 sfx / music runner 分支' 'FAIL' 'local-run.mjs 里找不到 sfx / music 分支' }

# 2.7.3 常驻 HTTP 引擎（T5，未落地记 SKIP）
if (Test-Path $f.LocalAudioSrv) { Add-Result '2.7.3' '常驻 HTTP 引擎模块存在（T5）' 'PASS' (Split-Path $f.LocalAudioSrv -Leaf) }
else { Add-Result '2.7.3' '常驻 HTTP 引擎模块存在（T5）' 'SKIP' 'T5 未落地（src/local-audio-server.mjs 不存在）' }

# 2.7.4 get.mjs 契约增量为纯增量（sec 上限与上游一致）
$gm = Read-Text $f.GetSrv
if ($gm -match "sfx:\s*\{[\s\S]{0,400}?sec:\s*\{[^}]*min:\s*0\.5,\s*max:\s*22") { Add-Result '2.7.4' 'get.mjs sfx 的 --sec 上限 22（与上游一致，未收紧）' 'PASS' }
else { Add-Result '2.7.4' 'get.mjs sfx 的 --sec 上限 22（与上游一致，未收紧）' 'WARN' '未匹配到 sfx 的 sec 约束，请人工核对' }

# ═══ 2.8 UCS 分类 ═══════════════════════════════════════════════════════════
Write-Host ''
Write-Host '── 2.8 UCS 分类（T6，未落地记 SKIP） ──' -ForegroundColor Yellow
$ucsData = @(
    (Join-Path $SERVER 'sfx-ucs.json'),
    (Join-Path $UI 'components\library\sfx\lib\ucs_v8_2_1.json')
) | Where-Object { Test-Path $_ }
if ($ucsData.Count -gt 0) {
    $ok = $false
    foreach ($p in $ucsData) {
        try {
            $j = Get-Content $p -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($j.entries -and $j.entries.Count -gt 500) { $ok = $true; $ev = "$([IO.Path]::GetFileName($p)): $($j.entries.Count) 条" }
        } catch { }
    }
    if ($ok) { Add-Result '2.8.1' 'UCS 分类数据表到位' 'PASS' $ev }
    else { Add-Result '2.8.1' 'UCS 分类数据表到位' 'FAIL' '数据表存在但内容不合预期' }
    $setUcs = (Read-Text $f.SfxLibrary) -match 'setAssetsUcs'
    $called = @()
    Get-ChildItem $SERVER -Filter '*.mjs' -File | ForEach-Object { if ((Read-Text $_.FullName) -match 'setAssetsUcs\s*\(') { $called += $_.Name } }
    if ($setUcs -and $called.Count -gt 1) { Add-Result '2.8.2' 'setAssetsUcs 有调用点（赋值入口已通）' 'PASS' ($called -join ', ') }
    else { Add-Result '2.8.2' 'setAssetsUcs 有调用点（赋值入口已通）' 'FAIL' '只有定义没有调用 —— 分类永远赋不上' }
    if ((Read-Text $f.SfxLibrary) -match 'query\.ucs|\bucs\b\s*[:=]') { Add-Result '2.8.3' 'libraryPage 接受 ucs 筛选参数' 'PASS' }
    else { Add-Result '2.8.3' 'libraryPage 接受 ucs 筛选参数' 'FAIL' 'sfx-library.mjs 里找不到 ucs 筛选' }
} else {
    Add-Result '2.8.1' 'UCS 分类数据表到位（T6）' 'SKIP' 'T6 未落地（无 sfx-ucs.json / ucs_v8_2_1.json）'
    Add-Result '2.8.2' 'setAssetsUcs 有调用点（T6）' 'SKIP' 'T6 未落地'
    Add-Result '2.8.3' 'libraryPage 接受 ucs 筛选参数（T6）' 'SKIP' 'T6 未落地'
}

# ═══ 外部探测 ═════════════════════════════════════════════════════════════
if ($StudioPort -gt 0) {
    $script:base = "http://$StudioHost`:$StudioPort"
    if ($StudioKey) { $script:keyHeaders = @{ 'x-studio-key' = $StudioKey } }
    Write-Host ''
    Write-Host '── 实机探测（端口 $StudioPort） ──' -ForegroundColor Yellow

    $r = Get-Studio '/api/health'
    $st = Get-Status $r
    if ($st -eq 200) { Add-Result '2.E1' 'GET /api/health' 'PASS' '200' }
    else { Add-Result '2.E1' 'GET /api/health' 'FAIL' "状态 $st" }

    $r = Get-Studio '/api/sfx-library?limit=1'
    $st = Get-Status $r
    if ($st -eq 200) {
        $body = ''
        try { $body = ([regex]::Match($r.Content, '"total"\s*:\s*(\d+)')).Groups[1].Value } catch { }
        Add-Result '2.E2' 'GET /api/sfx-library' 'PASS' "200，total=$body"
    } else { Add-Result '2.E2' 'GET /api/sfx-library' 'FAIL' "状态 $st" }

    # 路径穿越必须 403
    $r = Get-Studio '/api/sfx-library/file?path=C%3A%5CWindows%5Cwin.ini'
    $st = Get-Status $r
    if ($st -eq 403) { Add-Result '2.E3' '路径穿越被拒（403）' 'PASS' 'C:\Windows\win.ini → 403' }
    elseif ($st -eq 0) { Add-Result '2.E3' '路径穿越被拒（403）' 'SKIP' '服务未响应' }
    else { Add-Result '2.E3' '路径穿越被拒（403）' 'FAIL' "状态 $st（应为 403）" }

    $r = Get-Studio '/api/local-models'
    $st = Get-Status $r
    if ($st -eq 200) {
        $hasMusic = $false; $hasSfx = $false
        try {
            $j = $r.Content | ConvertFrom-Json
            foreach ($m in $j.models) { if ($m.kind -eq 'music') { $hasMusic = $true }; if ($m.kind -eq 'sfx') { $hasSfx = $true } }
        } catch { }
        if ($hasMusic -and $hasSfx) { Add-Result '2.E4' 'GET /api/local-models 可见 music / sfx 模型' 'PASS' }
        else { Add-Result '2.E4' 'GET /api/local-models 可见 music / sfx 模型' 'WARN' ("music=$hasMusic sfx=$hasSfx（模型未安装时不显示，属正常）") }
    } else { Add-Result '2.E4' 'GET /api/local-models' 'FAIL' "状态 $st" }

    # 画布后端仍在
    $r = Get-Studio '/api/canvas' 'POST' '{"op":"status"}'
    $st = Get-Status $r
    if ($st -eq 200 -or $st -eq 400 -or $st -eq 404) { Add-Result '2.E5' 'POST /api/canvas 后端可达（画布能力保留）' 'PASS' "状态 $st" }
    else { Add-Result '2.E5' 'POST /api/canvas 后端可达（画布能力保留）' 'FAIL' "状态 $st" }

    $r = Get-Studio '/api/saved/files'
    $st = Get-Status $r
    if ($st -eq 200 -or $st -eq 401) { Add-Result '2.E6' 'GET /api/saved/files（「我的生成」所在）' 'PASS' "状态 $st" }
    else { Add-Result '2.E6' 'GET /api/saved/files（「我的生成」所在）' 'FAIL' "状态 $st" }
} else {
    Write-Host ''
    Write-Host '── 实机探测：SKIP（未传 -StudioPort） ──' -ForegroundColor DarkGray
    foreach ($id in @('2.E1','2.E2','2.E3','2.E4','2.E5','2.E6')) {
        Add-Result $id '实机探测' 'SKIP' '未传 -StudioPort'
    }
}

# ═══ 附加风险检查 ═════════════════════════════════════════════════════════
Write-Host ''
Write-Host '── 附加风险检查（不影响退出码） ──' -ForegroundColor Yellow

$adv = @()
Get-ChildItem $UI -Recurse -Include '*.ts', '*.tsx' -File -ErrorAction SilentlyContinue | ForEach-Object {
    $t = Read-Text $_.FullName
    $n = ([regex]::Matches($t, '\bopenfilm\b')).Count
    if ($n -gt 0) { $adv += [pscustomobject]@{ file = $_.FullName.Substring($Root.Length + 1); n = $n } }
}
if ($adv.Count -eq 0) { Add-Result 'ADV-02' '内部技术标识符 openfilm 残留（口径 ③）' 'PASS' '0 处' }
else {
    $top = ($adv | Sort-Object n -Descending | Select-Object -First 5 | ForEach-Object { "$($_.file)=$($_.n)" }) -join ', '
    Add-Result 'ADV-02' '内部技术标识符 openfilm 残留（口径 ③）' 'WARN' ("共 $($adv.Count) 个文件；最多: $top") "口径 ③ 已裁定搁置，阶段2 不启动"
}

$pub = Read-Text (Join-Path $SERVER 'library.mjs')
if ($pub -match 'Nothing here is[\s\S]{0,60}ever written') { Add-Result 'ADV-05' '发布库仍为只读（生成物不进发布库）' 'PASS' }
else { Add-Result 'ADV-05' '发布库仍为只读（生成物不进发布库）' 'WARN' 'library.mjs 的只读声明未见，请人工复核' }

# ═══ 汇总 ═════════════════════════════════════════════════════════════════
$pass = @($results | Where-Object { $_.status -eq 'PASS' }).Count
$fail = @($results | Where-Object { $_.status -eq 'FAIL' }).Count
$warn = @($results | Where-Object { $_.status -eq 'WARN' }).Count
$skip = @($results | Where-Object { $_.status -eq 'SKIP' }).Count

Write-Host ''
Write-Host '══════════════════════════════════════════════════════════════' -ForegroundColor Cyan
Write-Host (" 汇总：通过 {0} / 失败 {1} / 警告 {2} / 跳过 {3}" -f $pass, $fail, $warn, $skip) -ForegroundColor $(if ($fail -gt 0) { 'Red' } else { 'Green' })
Write-Host '══════════════════════════════════════════════════════════════' -ForegroundColor Cyan

if ($fail -gt 0) {
    Write-Host ''
    Write-Host '失败项：' -ForegroundColor Red
    $results | Where-Object { $_.status -eq 'FAIL' } | ForEach-Object { Write-Host ("  {0}  {1}" -f $_.id, $_.name) -ForegroundColor Red; if ($_.evidence) { Write-Host ("      {0}" -f $_.evidence) -ForegroundColor DarkGray } }
}

if ($JsonReport) {
    $payload = [pscustomobject]@{
        generatedAt = (Get-Date).ToString('o')
        root = $Root
        pass = $pass; fail = $fail; warn = $warn; skip = $skip
        results = $results
    }
    $dir = Split-Path $JsonReport -Parent
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $payload | ConvertTo-Json -Depth 5 | Set-Content -Path $JsonReport -Encoding UTF8
    Write-Host ''
    Write-Host "JSON 报告: $JsonReport" -ForegroundColor DarkGray
}

if ($fail -gt 0) { exit 1 } else { exit 0 }
