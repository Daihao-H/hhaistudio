# HHAIStudio 大显存卡取证采集（方案书 §5 清单，2026-12-29）
#
# 在**新机器**上跑（RTX 8000 48 GB），只读不改任何东西：把 nvidia-smi、ComfyUI 的 /system_stats、
# 各引擎日志尾巴与按进程的显存占用收集到一个文件夹，打包回传即可。
#
# 用法（PowerShell，不需要管理员）：
#   .\collect-vram-evidence.ps1                     # 采集一次
#   .\collect-vram-evidence.ps1 -Watch 120          # 边采集边盯 120 秒（出图/出片时跑这个）
#   .\collect-vram-evidence.ps1 -ComfyPort 8188     # 指定 ComfyUI 端口（默认从 prefs.json 读，读不到用 8188）
#
# 采集期间请在 Studio 里跑一次 MOSS 出图、一次 Tela/H3 出片，这样 §5 第 3、6 项才有内容。

[CmdletBinding()]
param(
  [int]$Watch = 0,
  [int]$ComfyPort = 0,
  [int]$SampleMs = 2000,
  [string]$OutRoot = ''
)

$ErrorActionPreference = 'Continue'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $OutRoot) { $OutRoot = Join-Path ([Environment]::GetFolderPath('Desktop')) "HHAI-VRAM-$stamp" }
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null
$summary = Join-Path $OutRoot 'summary.txt'
function Say([string]$line) { $line | Tee-Object -FilePath $summary -Append | Out-Host }
function Section([string]$title) { Say ''; Say ("==== " + $title + " ====") }

Say "HHAIStudio VRAM evidence  $stamp"
Say ("host: " + $env:COMPUTERNAME + "  user: " + $env:USERNAME)
Say ("ps: " + $PSVersionTable.PSVersion.ToString())

# ---------- 1. 显卡与驱动 ----------
Section '1. nvidia-smi'
$smi = $null
try {
  $smi = & nvidia-smi 2>&1
  $smi | Out-File -FilePath (Join-Path $OutRoot 'nvidia-smi.txt') -Encoding utf8
  $smi | ForEach-Object { Say ([string]$_) }
} catch { Say ("nvidia-smi 不可用：" + $_.Exception.Message) }

$query = $null
try {
  $query = & nvidia-smi --query-gpu=index,name,driver_version,memory.total,memory.used,memory.free,compute_cap --format=csv 2>&1
  Say ''
  Say '--- query (index,name,driver,memory.total/used/free,compute_cap) ---'
  $query | ForEach-Object { Say ([string]$_) }
} catch { Say 'query 失败' }

try {
  $full = & nvidia-smi -q 2>&1
  $full | Out-File -FilePath (Join-Path $OutRoot 'nvidia-smi-q.txt') -Encoding utf8
  Say 'nvidia-smi -q 已存 nvidia-smi-q.txt'
} catch { Say 'nvidia-smi -q 失败' }

Section '1b. 显卡（WMI，看是否多卡/显存上报）'
try {
  Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion, @{n = 'AdapterRAMGB'; e = { [math]::Round($_.AdapterRAM / 1GB, 2) } }, VideoProcessor |
    Format-List | Out-String | ForEach-Object { Say $_ }
} catch { Say ('WMI 查询失败：' + $_.Exception.Message) }

# ---------- 2. Studio 设置（端口/目录） ----------
Section '2. Studio prefs'
$studioHome = if ($env:HHAI_STUDIO_HOME) { $env:HHAI_STUDIO_HOME } else { Join-Path $env:USERPROFILE '.hhai-studio' }
$prefsFile = Join-Path $studioHome 'prefs.json'
$prefs = $null
if (Test-Path -LiteralPath $prefsFile) {
  Copy-Item -LiteralPath $prefsFile -Destination (Join-Path $OutRoot 'prefs.json') -Force
  try { $prefs = Get-Content -LiteralPath $prefsFile -Raw | ConvertFrom-Json } catch { Say 'prefs.json 解析失败' }
  if ($prefs) {
    $keys = 'mossPort', 'mossFolder', 'telaFolder', 'telaModelsDir', 'modelRoot', 'libraryRoot', 'imageWeightRoots', 'releaseAfterJob', 'mossKeepWarm', 'mossStayLaunched', 'mossIdleReleaseMs', 'reserveVram', 'aceMusicDir', 'breezeFolder'
    foreach ($k in $keys) { Say ($k + ' = ' + ($prefs.$k | ConvertTo-Json -Compress -Depth 3)) }
  }
} else { Say ('没有 ' + $prefsFile) }
if (-not $ComfyPort) {
  $ComfyPort = if ($prefs -and $prefs.mossPort) { [int]$prefs.mossPort } else { 8188 }
}
Say ('ComfyUI port = ' + $ComfyPort)

# ---------- 3. ComfyUI 自己看到的显存 ----------
Section ("3. ComfyUI /system_stats @ " + $ComfyPort)
$stats = $null
foreach ($host_ in @('127.0.0.1', 'localhost')) {
  try {
    $stats = Invoke-RestMethod -Uri ("http://" + $host_ + ":" + $ComfyPort + "/system_stats") -TimeoutSec 6
    break
  } catch { }
}
if ($stats) {
  $stats | ConvertTo-Json -Depth 8 | Out-File -FilePath (Join-Path $OutRoot 'system_stats.json') -Encoding utf8
  foreach ($dev in $stats.devices) {
    Say ('device: ' + $dev.name)
    Say ('  vram_total = ' + [math]::Round($dev.vram_total / 1GB, 2) + ' GB')
    Say ('  vram_free  = ' + [math]::Round($dev.vram_free / 1GB, 2) + ' GB')
    Say ('  torch_vram_total = ' + [math]::Round($dev.torch_vram_total / 1GB, 2) + ' GB')
    Say ('  torch_vram_free  = ' + [math]::Round($dev.torch_vram_free / 1GB, 2) + ' GB')
  }
  Say ('comfyui version: ' + $stats.system.comfyui_version)
  Say ('python: ' + $stats.system.python_version.Split(' ')[0] + '  pytorch: ' + $stats.system.pytorch_version)
} else {
  Say '没有应答：ComfyUI 没在跑（先让 Studio 出一次图，或把 -ComfyPort 指对）。'
}

# ---------- 4. 按进程的显存 ----------
Section '4. GPU 进程显存（nvidia-smi --query-compute-apps）'
$apps = $null
try {
  $apps = & nvidia-smi --query-compute-apps=pid,process_name,used_gpu_memory --format=csv 2>&1
  $apps | ForEach-Object { Say ([string]$_) }
} catch { Say 'query-compute-apps 失败' }

# ---------- 5. 日志 ----------
Section '5. 日志'
$logs = Join-Path $studioHome 'logs'
if (Test-Path -LiteralPath $logs) {
  $dst = Join-Path $OutRoot 'logs'
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  $names = 'moss.log', 'comfyui.log', 'ace-music-service.log', 'ace-music-setup.log', 'tela.log', 'local-models.log', 'breeze.log', 'studio.log'
  foreach ($n in $names) {
    $p = Join-Path $logs $n
    if (Test-Path -LiteralPath $p) {
      Copy-Item -LiteralPath $p -Destination (Join-Path $dst $n) -Force
      Say ('copied ' + $n + '  (' + [math]::Round((Get-Item -LiteralPath $p).Length / 1KB) + ' KB)')
      Say ('--- ' + $n + ' 末尾 12 行 ---')
      Get-Content -LiteralPath $p -Tail 12 | ForEach-Object { Say ('  ' + $_) }
    }
  }
  # 目录里还有别的 .log 也一并带走（新引擎不用改脚本）
  Get-ChildItem -LiteralPath $logs -Filter *.log | ForEach-Object {
    if ($names -notcontains $_.Name) { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $dst $_.Name) -Force }
  }
} else { Say ('没有日志目录 ' + $logs) }

Section '5b. 本机引擎目录里的 CUDA / torch 自述（取前 20 条命中）'
if ($prefs -and $prefs.mossFolder) {
  $cfgLog = Join-Path $studioHome 'logs\moss.log'
  if (Test-Path -LiteralPath $cfgLog) {
    Select-String -LiteralPath $cfgLog -Pattern 'CUDA|torch|capability|sm_|VRAM|highvram|lowvram|DynamicVRAM' -SimpleMatch:$false |
      Select-Object -Last 20 | ForEach-Object { Say ($_.Line) }
  }
}

# ---------- 6. 采样（-Watch） ----------
if ($Watch -gt 0) {
  Section ("6. 采样 " + $Watch + " 秒（每 " + $SampleMs + " ms 一次）")
  Say '在这段时间里请在 Studio 里各跑一次：MOSS 出图、Tela/H3 出片、ACE 出歌。'
  Say '注意：WDDM 下 nvidia-smi 常常不给「按进程」的显存（[N/A]），这时以 total/used/free 曲线为准，'
  Say '      按进程那一列请用任务管理器截图（性能→GPU→按进程的专用/共享显存）补上。'
  $csv = Join-Path $OutRoot 'vram-samples.csv'
  'at,total_mb,used_mb,free_mb,process,pid,process_mb' | Set-Content -LiteralPath $csv -Encoding utf8
  $until = (Get-Date).AddSeconds($Watch)
  $sawProcessMemory = $false
  while ((Get-Date) -lt $until) {
    $at = Get-Date -Format 'HH:mm:ss.fff'
    $mem = & nvidia-smi --query-gpu=memory.total,memory.used,memory.free --format=csv,noheader,nounits 2>$null | Select-Object -First 1
    $computed = & nvidia-smi --query-compute-apps=pid,process_name,used_gpu_memory --format=csv,noheader,nounits 2>$null
    $rowWritten = $false
    if ($computed) {
      foreach ($row in $computed) {
        $parts = ($row -split ',' | ForEach-Object { $_.Trim() })
        if ($parts.Count -ge 3) {
          $mb = $parts[2] -replace '\[N/A\]', ''
          if ($mb) { $sawProcessMemory = $true }
          Add-Content -LiteralPath $csv -Value ($at + ',' + (($mem -join ',')) + ',' + $parts[1] + ',' + $parts[0] + ',' + $mb) -Encoding utf8
          $rowWritten = $true
        }
      }
    }
    if (-not $rowWritten) { Add-Content -LiteralPath $csv -Value ($at + ',' + (($mem -join ',')) + ',,,') -Encoding utf8 }
    Start-Sleep -Milliseconds $SampleMs
  }
  Say ('采样已写 ' + $csv)
  if (-not $sawProcessMemory) { Say '这次没拿到按进程的显存（驱动不给）：用 total/used/free 曲线 + 任务管理器截图。' }
}

Section '7. 收尾'
Say ('输出了：' + $OutRoot)
Say ''
Say '回传时把这个文件夹打包（zip）就行。要看的三件事：'
Say '  a) nvidia-smi 与 /system_stats 里 vram_total 是不是 48 GB（不是就是驱动/枚举问题，代码改不了）'
Say '  b) 出图时 vram-samples.csv 里 comfy 进程到多少 MB 就不再涨、memory.used 什么时候开始吃 shared'
Say '  c) moss.log 里有没有 --highvram / vramMode / 降级（fallBackToEvictImages）的痕迹'
