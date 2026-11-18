#Requires -Version 5.1
<#
.SYNOPSIS
    HHAIStudio 本地 AI 音频能力体检：在这台机器上查「AI 抠图 / AI 音乐 / AI 音效 / AI 配音」各自缺什么。

.DESCRIPTION
    一次性回答四个问题（运维/客服/发版前都用它）：

      1. 显卡够不够（型号、显存、驱动）
      2. audiocpp 引擎在不在、是哪一版、是 CUDA 还是 Vulkan
      3. 权重在不在（音乐 / 音效 / TTS 克隆 / 抠图模型）
      4. 依赖在不在（ffmpeg、IndexTTS2 便携运行时）
      5. AI 音乐的 route 是否只接了 text2music（复刻/续写/转风格有没有路）

    发现路径的顺序与工程内一致（见 packages\openfilm\src\local-weights.mjs）：
      引擎   HHAI_AUDIOCPP_DIR  → 默认目录
      权重   HHAI_SFX_WEIGHTS   → prefs.json 的 sfxWeightRoots → 默认目录
      库缓存 OPENFILM_LIBRARY_CACHE → %OPENFILM_HOME%\library → ~\.hhai-studio\library

    本脚本只读：不下载、不改配置、不删任何东西。

.PARAMETER EngineDir
    audiocpp 引擎所在文件夹。不给就读 HHAI_AUDIOCPP_DIR。

.PARAMETER WeightRoot
    权重目录，可给多个。不给就读 HHAI_SFX_WEIGHTS。

.PARAMETER IndexTTS2Dir
    IndexTTS2 便携整合包所在文件夹（含 runtime\ 与 checkpoints\）。不给就在几个常见位置找。

.PARAMETER LibraryCache
    素材库缓存文件夹（抠图模型等随包外的模型放这里）。不给就走工程自己的规则。

.PARAMETER Json
    额外输出一段 JSON，便于别的脚本读。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\ai-audio\check-local-audio.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\ai-audio\check-local-audio.ps1 -Json | Out-File report.json
#>
[CmdletBinding()]
param(
  [string]   $EngineDir,
  [string[]] $WeightRoot,
  [string]   $IndexTTS2Dir,
  [string]   $LibraryCache,
  [switch]   $Json
)

$ErrorActionPreference = 'Continue'

# ---------------------------------------------------------------- 输出helper
$script:Rows = New-Object System.Collections.ArrayList

function Add-Row {
  param([string]$Area, [string]$Item, [string]$State, [string]$Detail)
  [void]$script:Rows.Add([pscustomobject]@{ area = $Area; item = $Item; state = $State; detail = $Detail })
}

function Get-SizeText {
  param([double]$Bytes)
  if ($Bytes -le 0) { return '0 B' }
  if ($Bytes -ge 1GB) { return ('{0:N2} GiB' -f ($Bytes / 1GB)) }
  if ($Bytes -ge 1MB) { return ('{0:N1} MiB' -f ($Bytes / 1MB)) }
  return ('{0:N0} B' -f $Bytes)
}

function Get-FolderBytes {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return 0 }
  try {
    $sum = (Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue |
      Measure-Object -Property Length -Sum)
    return [double]$sum.Sum
  } catch { return 0 }
}

# ---------------------------------------------------------------- 1. 显卡
$nvidia = Get-Command 'nvidia-smi' -ErrorAction SilentlyContinue
if ($nvidia) {
  $raw = & $nvidia.Source '--query-gpu=name,memory.total,driver_version' '--format=csv,noheader' 2>$null
  foreach ($line in @($raw)) {
    if (-not $line) { continue }
    $parts = $line -split ','
    if ($parts.Count -lt 3) { continue }
    $name = $parts[0].Trim()
    $vram = $parts[1].Trim()
    $driver = $parts[2].Trim()
    $vramMiB = 0
    [void][int]::TryParse(($vram -replace '[^0-9]', ''), [ref]$vramMiB)
    $state = if ($vramMiB -ge 6144) { 'OK' } elseif ($vramMiB -ge 4096) { '警告' } else { '不足' }
    Add-Row '显卡' $name $state ('显存 {0}；驱动 {1}' -f $vram, $driver)
  }
} else {
  Add-Row '显卡' 'nvidia-smi' '未知' '本机找不到 nvidia-smi（未装 NVIDIA 驱动，或不在 PATH）'
}
# 没有独显也要把核显/其它显示适配器列出来，避免「查不到 = 没显卡」的误判
try {
  $adapters = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -and $_.Name -notmatch 'Remote|Basic' } |
    Select-Object -ExpandProperty Name -Unique
  foreach ($a in @($adapters)) {
    if (-not $a) { continue }
    $already = $script:Rows | Where-Object { $_.area -eq '显卡' -and $_.item -eq $a }
    if (-not $already) { Add-Row '显卡' $a '未知' 'WMI 显示适配器（显存未知）' }
  }
} catch { }

# ---------------------------------------------------------------- 2. audiocpp 引擎
$engineDirs = New-Object System.Collections.ArrayList
if ($EngineDir) { [void]$engineDirs.Add($EngineDir) }
if ($env:HHAI_AUDIOCPP_DIR) { [void]$engineDirs.Add($env:HHAI_AUDIOCPP_DIR) }
# 工程里写死的默认（src\local-weights.mjs 的 DEFAULT_ENGINES）
[void]$engineDirs.Add('F:\HHAiAudio\deps\audio.cpp\cuda12.4')
[void]$engineDirs.Add('F:\HHAiAudio\deps\audio.cpp')

$engineFound = $null
foreach ($d in @($engineDirs | Select-Object -Unique)) {
  if (-not $d) { continue }
  $exe = Join-Path $d 'audiocpp_cli.exe'
  if (-not (Test-Path -LiteralPath $exe)) { $exe = Join-Path $d 'audiocpp_cli' }
  if (Test-Path -LiteralPath $exe) {
    $backend = 'vulkan'
    if (Test-Path -LiteralPath (Join-Path $d 'ggml-cuda.dll')) { $backend = 'cuda' }
    $ver = ''
    try { $ver = ((& $exe '--version' 2>&1) | Select-Object -First 1) } catch { }
    $engineFound = [pscustomobject]@{ dir = $d; exe = $exe; backend = $backend; version = "$ver" }
    break
  }
}
if ($engineFound) {
  Add-Row '引擎' 'audiocpp_cli' 'OK' ('{0}  ({1} 后端)  {2}' -f $engineFound.dir, $engineFound.backend, $engineFound.version)
  Add-Row '引擎' '引擎占用' 'OK' ('本机占用 {0}；CUDA 版随包解压后约 1.9 GiB，Vulkan 版约 235 MiB' -f (Get-SizeText (Get-FolderBytes $engineFound.dir)))
} else {
  Add-Row '引擎' 'audiocpp_cli' '缺失' '本机没有引擎：装到任意目录后用 HHAI_AUDIOCPP_DIR 指过去'
}

# ---------------------------------------------------------------- 3. 权重
$weightRoots = New-Object System.Collections.ArrayList
if ($WeightRoot) { foreach ($w in $WeightRoot) { [void]$weightRoots.Add($w) } }
if ($env:HHAI_SFX_WEIGHTS) {
  foreach ($w in ($env:HHAI_SFX_WEIGHTS -split ',')) { if ($w.Trim()) { [void]$weightRoots.Add($w.Trim()) } }
}
if (-not $weightRoots.Count) {
  # prefs.json 的 sfxWeightRoots（src\local-weights.mjs 的 prefsRoots）
  # $home 是 PowerShell 的只读变量，这里必须换个名字
  $studioHome = $env:OPENFILM_HOME
  if (-not $studioHome) { $studioHome = Join-Path $env:USERPROFILE '.hhai-studio' }
  try {
    $prefs = Get-Content -LiteralPath (Join-Path $studioHome 'prefs.json') -Raw -ErrorAction Stop | ConvertFrom-Json
    if ($prefs.sfxWeightRoots) { foreach ($w in @($prefs.sfxWeightRoots)) { [void]$weightRoots.Add([string]$w) } }
  } catch { }
}
if (-not $weightRoots.Count) {
  [void]$weightRoots.Add('F:\HHAiAudio\HHSFXMX')
  [void]$weightRoots.Add('F:\HHAiAudio\deps\audio.cpp\gguf')
}
$rootList = @($weightRoots | Select-Object -Unique | Where-Object { Test-Path -LiteralPath $_ })
if (-not $rootList.Count) {
  Add-Row '权重' '权重目录' '缺失' '一个可用目录都没有：用 HHAI_SFX_WEIGHTS 或设置页指定'
}

# 期望的权重：文件名（含子目录）与它大致多大
$wantWeights = @(
  @{ family = 'AI 音乐 (ace_step)';   file = 'ace-step-1.5-turbo-q8_0.gguf';        size = 6185468096 },
  @{ family = 'AI 音效 (stable_audio)'; file = 'stable-audio-3-small-sfx-q8_0.gguf'; size = 1683576512 },
  @{ family = 'AI 配音/克隆 (moss_tts_nano)'; file = 'moss-tts-nano-100m-q8_0.gguf'; size = 193343328 },
  @{ family = 'AI 配音/克隆 (index_tts2)';   file = 'index-tts2-q8_0.gguf';           size = 3633895968 }
)
foreach ($w in $wantWeights) {
  $hit = $null
  foreach ($r in $rootList) {
    $found = Get-ChildItem -LiteralPath $r -Recurse -File -Filter $w.file -ErrorAction SilentlyContinue |
      Select-Object -First 1
    if ($found) { $hit = $found; break }
  }
  if ($hit) {
    Add-Row '权重' $w.family 'OK' ('{0}  ({1})' -f $hit.FullName, (Get-SizeText $hit.Length))
  } else {
    Add-Row '权重' $w.family '缺失' ('没有 {0}；需要约 {1}' -f $w.file, (Get-SizeText $w.size))
  }
}

# ---------------------------------------------------------------- 3.5 AI 音乐路由状态
# 引擎原生支持 ace_step 的 7 条路由，但产品层把 route 写死成 text2music，
# 所以「复刻 / 续写 / 转风格」在产品里目前走不通（不是引擎不行，是工程没接线）。
$engineRoutes = @()
if ($engineFound) {
  $specCandidates = @(
    (Join-Path (Split-Path -Parent $engineFound.dir) 'model_specs\ace_step.json'),
    (Join-Path $engineFound.dir 'model_specs\ace_step.json')
  )
  foreach ($p in $specCandidates) {
    if (-not (Test-Path -LiteralPath $p)) { continue }
    try {
      $spec = Get-Content -LiteralPath $p -Raw -ErrorAction Stop | ConvertFrom-Json
      $opt = @($spec.options.request) | Where-Object { $_.name -eq 'route' } | Select-Object -First 1
      if ($opt -and $opt.values) { $engineRoutes = @($opt.values) }
    } catch { }
    break
  }
}
if (-not $engineRoutes.Count) {
  $engineRoutes = @('text2music', 'complete', 'lego', 'extract', 'cover', 'cover-nofsq', 'repaint')
}

# 产品层实际会发什么 route：读 packages\openfilm\src\local-audio.mjs（工程源码在仓库里才读得到）
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$localAudio = Join-Path $repoRoot 'packages\openfilm\src\local-audio.mjs'
$productState = '未知'
$productDetail = '未找到工程源码（local-audio.mjs），无法判断产品层发的是哪条 route'
if (Test-Path -LiteralPath $localAudio) {
  $src = Get-Content -LiteralPath $localAudio -Raw -ErrorAction SilentlyContinue
  $routeExpr = $null
  if ($src -and ($src -match "--task-route'\s*,\s*([^,\r\n]+)")) { $routeExpr = $Matches[1].Trim() }
  if ($routeExpr -match "o\.route") {
    $productState = 'OK'
    $productDetail = '产品层按入参发 route（local-audio.mjs 已解绑写死）'
  } elseif ($routeExpr -match "text2music") {
    $productState = '受限'
    $productDetail = ("产品层写死 --task-route text2music（local-audio.mjs:92），复刻/续写/转风格走不通" +
      "；引擎原生支持 " + ($engineRoutes -join '/'))
  } elseif ($routeExpr) {
    $productState = '未知'
    $productDetail = ("local-audio.mjs 里的 route 表达式是：" + $routeExpr)
  }
}
Add-Row '音乐路由' 'ace_step' $productState $productDetail
Add-Row '音乐路由' '官方用例' 'OK' '编辑路由的用例在 tools\audiocpp_cli\audiocpp_cli_path_cases.json（complete/lego/extract/cover-nofsq/repaint）；longform_music_gen_cases.json 里 ace_step 确实只有 text2music'

# ---------------------------------------------------------------- 4. 抠图模型
$cacheRoots = New-Object System.Collections.ArrayList
if ($LibraryCache) { [void]$cacheRoots.Add($LibraryCache) }
if ($env:OPENFILM_LIBRARY_CACHE) { [void]$cacheRoots.Add($env:OPENFILM_LIBRARY_CACHE) }
if (-not $cacheRoots.Count) {
  $studioHome = $env:OPENFILM_HOME
  if (-not $studioHome) { $studioHome = Join-Path $env:USERPROFILE '.hhai-studio' }
  [void]$cacheRoots.Add((Join-Path $studioHome 'library'))
}
$cutout = $null
foreach ($c in @($cacheRoots | Select-Object -Unique)) {
  $onnx = Join-Path $c 'models\birefnet-lite\model.onnx'
  if (Test-Path -LiteralPath $onnx) { $cutout = $onnx; break }
}
if ($cutout) {
  Add-Row '抠图' 'birefnet-lite' 'OK' ('{0}  ({1})' -f $cutout, (Get-SizeText (Get-Item -LiteralPath $cutout).Length))
} else {
  Add-Row '抠图' 'birefnet-lite' '缺失' '抠图模型约 108 MiB（含 onnxruntime-web 运行时），首次使用会自动下载'
}

# ---------------------------------------------------------------- 5. IndexTTS2 便携运行时（兜底路径，可选）
$idxCandidates = New-Object System.Collections.ArrayList
if ($IndexTTS2Dir) { [void]$idxCandidates.Add($IndexTTS2Dir) }
[void]$idxCandidates.Add('F:\HHAiAudio\TTSAI\IndexTTS2.0超级优化整合包V3\IndexTTS2.0_v3')
$idxFound = $null
foreach ($d in @($idxCandidates | Select-Object -Unique)) {
  if (-not $d) { continue }
  if (Test-Path -LiteralPath (Join-Path $d 'runtime\python.exe')) { $idxFound = $d; break }
}
if ($idxFound) {
  $rtBytes = Get-FolderBytes (Join-Path $idxFound 'runtime')
  $ckBytes = Get-FolderBytes (Join-Path $idxFound 'checkpoints')
  Add-Row 'IndexTTS2' '便携整合包' 'OK' ('{0}（运行时 {1} + 权重 {2} = {3}）' -f $idxFound, (Get-SizeText $rtBytes), (Get-SizeText $ckBytes), (Get-SizeText ($rtBytes + $ckBytes)))
  Add-Row 'IndexTTS2' '说明' 'OK' '这是兜底路径：独立端口 7860、另起 Python 服务、首条约 185 秒。主路径仍是 audio.cpp'
} else {
  Add-Row 'IndexTTS2' '便携整合包' '缺失' '可选：只有想用 IndexTTS2 的情感控制时才需要（运行时约 7.9 GiB）'
}

# ---------------------------------------------------------------- 6. ffmpeg
$ffmpeg = Get-Command 'ffmpeg' -ErrorAction SilentlyContinue
if ($ffmpeg) {
  Add-Row '依赖' 'ffmpeg' 'OK' $ffmpeg.Source
} else {
  $inPkg = $false
  foreach ($d in @($rootList)) {
    if (Get-ChildItem -LiteralPath $d -Recurse -File -Filter 'ffmpeg.exe' -ErrorAction SilentlyContinue | Select-Object -First 1) {
      $inPkg = $true; break
    }
  }
  if ($inPkg) { Add-Row '依赖' 'ffmpeg' 'OK' '在权重目录里找到了 ffmpeg.exe' }
  else { Add-Row '依赖' 'ffmpeg' '缺失' '剪辑与音频处理都要它；正式包会随包带上' }
}

# ---------------------------------------------------------------- 汇总输出
Write-Output ''
Write-Output '=== HHAIStudio 本地 AI 音频体检 ==='
Write-Output ('时间：{0}    机器：{1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $env:COMPUTERNAME)
Write-Output ''
# 自己排版：Format-Table 会把长路径折行，读起来比源码还难对齐
$wArea = ($script:Rows | ForEach-Object { $_.area.Length } | Measure-Object -Maximum).Maximum
$wItem = ($script:Rows | ForEach-Object { $_.item.Length } | Measure-Object -Maximum).Maximum
if ($wArea -lt 6) { $wArea = 6 }
if ($wItem -lt 8) { $wItem = 8 }
$header = '{0,-' + $wArea + '}  {1,-' + $wItem + '}  {2,-4}  {3}'
Write-Output ($header -f '分区', '项目', '状态', '详情')
Write-Output ('-' * ($wArea + $wItem + 60))
foreach ($r in $script:Rows) {
  Write-Output ($header -f $r.area, $r.item, $r.state, $r.detail)
}

$missing = @($script:Rows | Where-Object { $_.state -eq '缺失' }).Count
$warn = @($script:Rows | Where-Object { $_.state -eq '警告' }).Count
$limited = @($script:Rows | Where-Object { $_.state -eq '受限' }).Count
Write-Output ('结论：缺失 {0} 项，警告 {1} 项，受限 {2} 项。' -f $missing, $warn, $limited)
if ($missing -eq 0 -and $warn -eq 0 -and $limited -eq 0) {
  Write-Output '      本机具备全部本地 AI 音频能力。'
} elseif ($missing -eq 0) {
  Write-Output '      能力齐全，但有需要留意的项（见上表）。'
} else {
  Write-Output '      按上表逐项补齐即可；缺失不影响其它已具备的能力。'
}
if ($limited -gt 0) {
  Write-Output '      「受限」不是本机缺东西，是工程侧还没把能力接出来（见上表「音乐路由」）。'
}

if ($Json) {
  $payload = [pscustomobject]@{
    at        = (Get-Date).ToString('o')
    machine   = $env:COMPUTERNAME
    engine    = $engineFound
    weightRoots = $rootList
    rows      = $script:Rows
    missing   = $missing
    warn      = $warn
    limited   = $limited
  }
  Write-Output ''
  Write-Output ($payload | ConvertTo-Json -Depth 5)
}

# 有缺失不算脚本失败（这是体检，不是门禁）；用 -Json 之外的方式由调用方自己判断
exit 0
