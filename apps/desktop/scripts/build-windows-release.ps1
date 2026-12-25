# 一键构建 Windows 正式安装包（运维域，2026-11-18）
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps\desktop\scripts\build-windows-release.ps1
#
# 它做四件事，而不只是把 release.mjs 跑一遍：
#
#   1. 固化这台构建机需要的环境变量（shim、镜像、下载缓存、浏览器缓存），不再靠人记；
#   2. **构建前**先把当前正式包存进 artifacts\ 的不可变副本 —— 构建会先清空自己的目录，不先留副本，
#      上一次的指纹就会连同安装包一起消失（capture-build-env.mjs 已知坑 3）；
#   3. 每次构建（正式/试构建/自定义）都使用尚未存在的新目录（.release\builds\... 或显式 --work-dir），release.mjs 的守卫拒绝复用/清空任何已有或历史目录；
#   4. **构建后**采集指纹三件套：不可变副本（按 sha256 前 8 位命名）+ 指纹旁注 + 构建环境快照，
#      最后打印摘要。**签不签名取决于有没有给证书**：本脚本不传证书 → 产物按默认不签名（SmartScreen 会提示
#      一次，"更多信息"→"仍要运行"）；给了 `--sign=<file.pfx>`（或 WIN_CSC_LINK / CSC_LINK + 对应口令）→
#      release.mjs 的签名分支会签 app exe、安装包与包内卸载器，并把"安装包与 app exe 都带这张证书的指纹"当
#      硬门禁（NotSigned / HashMismatch 直接让构建失败）。判据是**指纹相等**、不要求信任链，所以自签名测试
#      证书也能过这道闸 —— 但它不是 CA 签发的，**不可用于对外发布的正式包**。
#
# 参数：
#   -Trial          试构建：产物进 .release\trial-win-x64，正式包一点不碰
#   -WorkDir <path> 指定构建目录（与 -Trial 互斥）
#   -Arch <x64|arm64>
#   -Plan           只打印将要用的路径与环境变量，不构建（用来核对，不必真跑一次构建）
#   -SkipFingerprint 构建后不采集指纹
#
# 前置依赖：本机 Node 22.23.5（D:\HHAiStudio\tools\node\node.exe）、.release\shim、系统 npm/pnpm。
# 编码约定：本文件是 .ps1，必须 UTF-8 with BOM（PS 5.1 无 BOM 会按 GBK 解析，中文字面量全乱码）。
param(
  [switch]$Trial,
  [string]$WorkDir = '',
  [string]$Arch = 'x64',
  [switch]$Plan,
  [switch]$SkipFingerprint
)

$ErrorActionPreference = 'Stop'

$desktop = Split-Path -Parent $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $desktop)
$nodeExe = Join-Path $root 'tools\node\node.exe'
$releaseScript = Join-Path $desktop 'scripts\release.mjs'
$officialWork = Join-Path $desktop ".release\win-$Arch"
$officialOut = Join-Path $officialWork 'out'
$artifacts = Join-Path $desktop '.release\artifacts'
$cacheDir = Join-Path $desktop '.release\cache'
$shimDir = Join-Path $desktop '.release\shim'
# electron-builder 的产物名带版本：新名 HHAI-Studio-v1.1.28-setup.exe（release.mjs 的 artifactName），兼容旧名 HHAIStudio-v1.0.0-setup.exe。
# 排除本脚本生成的指纹副本 HHAIStudio-Setup-*，同一档里多个候选取修改时间最新的一个。
$installerPattern = 'HHAI-Studio-v*-setup.exe'
function Find-Installer($dir) {
  if (-not (Test-Path $dir)) { return $null }
  $primary = @(Get-ChildItem $dir -Filter $installerPattern -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike 'HHAIStudio-Setup-*' } | Sort-Object LastWriteTime -Descending)
  if ($primary.Count -gt 0) { return $primary[0].FullName }
  $legacy = @(Get-ChildItem $dir -Filter 'HHAIStudio-*-setup.exe' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike 'HHAIStudio-Setup-*' } | Sort-Object LastWriteTime -Descending)
  if ($legacy.Count -gt 0) { return $legacy[0].FullName }
  return $null
}

function Fail($message) { Write-Host "[FAIL] $message" -ForegroundColor Red; exit 1 }
function Info($message) { Write-Host "[INFO] $message" }

# 上一份产物被占用时，构建开头的清空目录会 EBUSY 直接失败（2026-11-18 实测）。
# 先做一次改名探测：能改名 = 没有占用；改不动 = 有东西抓着它（另一个构建、杀软扫描、打开中的资源管理器）。
function Test-FileUnlocked($path) {
  if (-not (Test-Path $path)) { return $true }
  $leaf = Split-Path -Leaf $path
  $probe = "$path.lockprobe"
  try {
    Rename-Item -LiteralPath $path -NewName (Split-Path -Leaf $probe) -ErrorAction Stop
    Rename-Item -LiteralPath $probe -NewName $leaf -ErrorAction Stop
    return $true
  } catch {
    if (Test-Path $probe) { Rename-Item -LiteralPath $probe -NewName $leaf -ErrorAction SilentlyContinue }
    return $false
  }
}

# --- 前置依赖 ---
if (-not (Test-Path $nodeExe)) { Fail "构建机 Node 不在 $nodeExe（本仓库要求 22.23.5：Node 25 的 fs.cpSync 在 Windows 遇非 ASCII 路径会崩）。" }
if (-not (Test-Path $shimDir)) { Fail "缺少 shim 目录 $shimDir（Node 无 shell 不可直接 spawn npm.cmd / pnpm.cmd）。" }
if (-not (Test-Path $releaseScript)) { Fail "缺少 $releaseScript" }

# --- 构建目录：正式 / 试构建 ---
$work = $officialWork
$mode = 'official'
if ($Trial -and $WorkDir) { Fail '-Trial 与 -WorkDir 不能同时给。' }
if ($Trial) {
  $work = Join-Path $desktop (".release\builds\trial-win-$Arch-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
  $mode = 'trial'
} elseif ($WorkDir) {
  $work = $WorkDir
  $mode = 'custom'
} else {
  $work = Join-Path $desktop (".release\builds\official-win-$Arch-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
  $mode = 'official'
}
$work = [System.IO.Path]::GetFullPath($work)
if ($work -eq $officialWork -and $mode -ne 'official') { Fail "试构建目录不能是正式目录 $officialWork。" }
if (Test-Path $work) { Fail "构建目录必须是不存在的新目录：$work（拒绝复用或清空已有/历史目录）。" }

# --- 环境变量 ---
$env:PATH = "$shimDir;$env:PATH"
$env:NODE_OPTIONS = "--require $(Join-Path $shimDir 'shim.cjs')"
$env:ELECTRON_MIRROR = 'https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://registry.npmmirror.com/-/binary/electron-builder-binaries/'
$env:OPENFILM_DOWNLOAD_MIRROR = 'https://ghfast.top'
$env:OPENFILM_PLAYWRIGHT_CACHE = Join-Path $env:LOCALAPPDATA 'ms-playwright'
$env:OPENFILM_FFMPEG_CACHE_DIR = $cacheDir

$buildArgs = @('scripts\release.mjs', '--platform=win', "--arch=$Arch", "--work-dir=$work")

$version = (Get-Content (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version

Write-Host ''
Write-Host '构建计划'
Write-Host ('  模式      : ' + $mode)
Write-Host ('  构建目录  : ' + $work)
Write-Host ('  产物目录  : ' + (Join-Path $work 'out'))
Write-Host ('  版本      : ' + $version)
Write-Host ('  ffmpeg缓存: ' + $cacheDir)
Write-Host ('  Node      : ' + ((& $nodeExe -v) -join ' '))
Write-Host ''

if ($Plan) {
  Write-Host '[PLAN] 只打印计划，不构建。'
  exit 0
}

# --- 构建前：先把现有正式包留成不可变副本（构建会清空自己的目录）---
if ($mode -eq 'official') {
  $existing = Find-Installer $officialOut
  if ($existing) {
    if (-not (Test-FileUnlocked $existing)) {
      Fail "$existing 被别的进程占用（另一个构建 / 杀软扫描 / 打开中的资源管理器）。构建第一步要清空自己的目录，占用会让它 EBUSY 直接失败。先关掉占用它的东西再构建。"
    }
    $hash = (Get-FileHash $existing -Algorithm SHA256).Hash
    $short = $hash.Substring(0, 8)
    $kept = Join-Path $artifacts "HHAIStudio-Setup-$Arch-previous-$short.exe"
    if (-not (Test-Path $kept)) {
      New-Item -ItemType Directory -Force -Path $artifacts | Out-Null
      Copy-Item $existing $kept
      Info "旧正式包已留档：$kept"
    } else {
      Info "旧正式包已有不可变副本：$kept"
    }
  }
}

# --- 构建 ---
Push-Location $desktop
try {
  & $nodeExe @buildArgs
  $code = $LASTEXITCODE
} finally {
  Pop-Location
}
if ($code -ne 0) { Fail "构建失败，退出码 $code（构建目录 $work 已保留，便于查日志）。" }
Info "构建完成：$work"

# --- 构建后：指纹三件套 ---
$out = Join-Path $work 'out'
$installer = Find-Installer $out
if (-not $installer) { Fail "构建说成功，但 $out 里没有安装包（期望 $installerPattern，兼容旧名 HHAIStudio-*-setup.exe）。" }

if (-not $SkipFingerprint) {
  $item = Get-Item $installer
  $hash = (Get-FileHash $installer -Algorithm SHA256).Hash
  $short = $hash.Substring(0, 8)
  $copy = Join-Path $artifacts "HHAIStudio-Setup-$Arch-$version-$short.exe"
  $sidecar = "$copy.sha256.txt"
  New-Item -ItemType Directory -Force -Path $artifacts | Out-Null
  Copy-Item $installer $copy -Force

  $text = @"
HHAIStudio 正式包指纹（采集于 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')）
- 产物      : $installer
- 不可变副本: $copy
- 大小      : $($item.Length) 字节
- SHA256    : $hash
- 时间戳    : $($item.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))
- 版本      : $version
- 构建目录  : $work
- 签名      : 无（本构建从不签名）
"@
  [System.IO.File]::WriteAllText($sidecar, $text, (New-Object System.Text.UTF8Encoding($false)))

  # 构建环境快照（capture-build-env.mjs 只读，不构建）
  Push-Location $desktop
  try {
    & $nodeExe 'scripts\capture-build-env.mjs' "--artifact=HHAIStudio-Setup-$Arch-$version-$short" | Out-Null
  } finally {
    Pop-Location
  }

  Write-Host ''
  Write-Host '指纹'
  Write-Host ('  大小      : ' + $item.Length + ' 字节')
  Write-Host ('  SHA256    : ' + $hash)
  Write-Host ('  不可变副本: ' + $copy)
  Write-Host ('  旁注      : ' + $sidecar)
}

# --- 签名核对 ---
Write-Host ''
Write-Host '签名核对'
Write-Host '  跳过：本脚本未传证书，产物按默认不签名（release.mjs 的签名分支需要 --sign=<pfx> 或 WIN_CSC_LINK；给了就会签，并硬校验安装包与 app exe 的证书指纹）。'

Write-Host ''
Write-Host '完成。'
exit 0
