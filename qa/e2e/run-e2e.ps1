<#
.SYNOPSIS
  跑 0.6.6 端到端：可先拉起安装好的应用，再执行 moss-image-e2e.mjs。

.EXAMPLE
  pwsh -File qa\e2e\run-e2e.ps1 -StartApp -Comfy="D:\ComfyUI_windows_portable" -Download=vae

.EXAMPLE
  pwsh -File qa\e2e\run-e2e.ps1 -Origin=http://127.0.0.1:4748 -Key=<run.json 里的 key> -SkipCancel
#>
[CmdletBinding()]
param(
    [string]$Origin = '',
    [string]$Key = '',
    [int]$Port = 4748,
    [string]$Comfy = '',
    [string]$Weights = '',
    [string]$Download = '',
    [string]$Prompt = '',
    [string]$Ratio = '',
    [string]$Quality = '',
    [int]$TimeoutSeconds = 1200,
    [string]$Folder = '',
    [switch]$SkipGenerate,
    [switch]$SkipCancel,
    [switch]$SkipCutout,
    [switch]$Keep,
    [switch]$StartApp,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'),
    [int]$WaitSeconds = 120
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script = Join-Path $PSScriptRoot 'moss-image-e2e.mjs'
if (-not (Test-Path -LiteralPath $script)) { throw "找不到 $script" }

if (-not $Origin) { $Origin = "http://127.0.0.1:$Port" }
$Origin = $Origin.TrimEnd('/')

function Test-Studio {
    try {
        $h = Invoke-RestMethod -Uri ($Origin + '/api/health') -TimeoutSec 5
        return [bool]$h
    } catch { return $false }
}

if (-not (Test-Studio)) {
    if ($StartApp) {
        $exe = Join-Path $InstallDir 'HHAIStudio.exe'
        if (-not (Test-Path -LiteralPath $exe)) { throw "没有安装好的应用：$exe（先去安装，或不加 -StartApp 并手动启动）" }
        Write-Host ("启动应用：" + $exe) -ForegroundColor DarkGray
        Start-Process -FilePath $exe | Out-Null
        $till = (Get-Date).AddSeconds($WaitSeconds)
        while (-not (Test-Studio) -and (Get-Date) -lt $till) { Start-Sleep -Milliseconds 700 }
    }
    if (-not (Test-Studio)) { throw "Studio 没有响应：$Origin（先启动 HHAIStudio，或用 -StartApp）" }
}

$nodeArgs = New-Object System.Collections.Generic.List[string]
$nodeArgs.Add($script)
$nodeArgs.Add("--origin=$Origin")
if ($Key) { $nodeArgs.Add("--key=$Key") }
if ($Comfy) { $nodeArgs.Add("--comfy=$Comfy") }
if ($Weights) { $nodeArgs.Add("--weights=$Weights") }
if ($Download) { $nodeArgs.Add("--download=$Download") }
if ($Prompt) { $nodeArgs.Add("--prompt=$Prompt") }
if ($Ratio) { $nodeArgs.Add("--ratio=$Ratio") }
if ($Quality) { $nodeArgs.Add("--quality=$Quality") }
if ($Folder) { $nodeArgs.Add("--folder=$Folder") }
$nodeArgs.Add("--timeout=$TimeoutSeconds")
if ($SkipGenerate) { $nodeArgs.Add('--skip-generate') }
if ($SkipCancel) { $nodeArgs.Add('--skip-cancel') }
if ($SkipCutout) { $nodeArgs.Add('--skip-cutout') }
if ($Keep) { $nodeArgs.Add('--keep') }

& node @nodeArgs
exit $LASTEXITCODE
