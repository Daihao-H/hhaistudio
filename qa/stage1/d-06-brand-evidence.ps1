#Requires -Version 5.1
<#
.SYNOPSIS
    D8：品牌图标取证 —— 把装出来的图标抓成图片证据。

.DESCRIPTION
    这一段不判 PASS/FAIL（图标好不好看不是机器能判的），只产出**可看的证据**：
      · 从装好的 HHAIStudio.exe 里抽出 16/32/48/256 四个尺寸的图标（PNG）
      · 把 32px 那张放大 12 倍（最近邻，不糊），方便肉眼看
      · 顺手截一张资源管理器打开安装目录的窗口

    这一段取代了原来的一次性脚本 .capture-explorer.ps1 / .zoom.ps1
    （那两个依赖固定的屏幕坐标，换个分辨率就废了；这里改成按窗口矩形截）。

    全部失败都只记 WARN —— 取证失败不该让整轮复验挂掉。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-06-brand-evidence.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$InstallDir = '',
    [string]$OutDir = ''
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
if ($InstallDir -eq '') { $InstallDir = Get-DDefaultInstallDir }
if ($OutDir -eq '') { $OutDir = Join-Path $PSScriptRoot 'evidence-d' }
$exe = Join-Path $InstallDir 'HHAIStudio.exe'

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class DCap {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
'@

function Save-Zoom {
    param([string]$Src, [string]$Dst, [int]$Scale)
    $win = [System.Drawing.Bitmap]::new($Src)
    $big = [System.Drawing.Bitmap]::new($win.Width * $Scale, $win.Height * $Scale)
    $g = [System.Drawing.Graphics]::FromImage($big)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g.DrawImage($win, 0, 0, $big.Width, $big.Height)
    $g.Dispose()
    $big.Save($Dst, [System.Drawing.Imaging.ImageFormat]::Png)
    $big.Dispose(); $win.Dispose()
}

try {
    if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }
    Add-DText ('输出目录 : ' + $OutDir)

    # ---- 1. 从 exe 抽图标
    Add-DText ''
    Add-DText '── 从装好的 exe 抽图标 ──'
    if (-not (Test-Path -LiteralPath $exe)) {
        Add-DWarn ('没有可执行文件，跳过图标抽取 : ' + $exe)
    } else {
        try {
            $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
            if ($null -eq $icon) {
                Add-DWarn 'ExtractAssociatedIcon 拿不到图标'
            } else {
                foreach ($size in @(16, 32, 48, 256)) {
                    $bmp = [System.Drawing.Bitmap]::new($icon, $size, $size)
                    $p = Join-Path $OutDir ('evidence-d-exeicon-' + $size + '.png')
                    $bmp.Save($p, [System.Drawing.Imaging.ImageFormat]::Png)
                    $bmp.Dispose()
                    Add-DPass ('图标 ' + $size + 'px -> ' + $p + '  (' + (Get-Item -LiteralPath $p).Length + ' B)')
                }
                $icon.Dispose()
                $z = Join-Path $OutDir 'evidence-d-exeicon-32-zoom12x.png'
                Save-Zoom -Src (Join-Path $OutDir 'evidence-d-exeicon-32.png') -Dst $z -Scale 12
                Add-DPass ('32px 放大 12 倍 -> ' + $z)
            }
        } catch {
            Add-DWarn ('图标抽取失败 : ' + [string]$_.Exception.Message)
        }
    }

    # ---- 2. 资源管理器窗口截图
    Add-DText ''
    Add-DText '── 资源管理器打开安装目录 ──'
    try {
        Start-Process explorer.exe -ArgumentList ('"' + $InstallDir + '"') | Out-Null
        Start-Sleep -Seconds 5
        $ex = @(Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
        foreach ($p in $ex) { Add-DText ('  explorer 窗口: pid=' + $p.Id + ' title=' + $p.MainWindowTitle) }
        $target = $null
        foreach ($p in $ex) {
            if ([string]$p.MainWindowTitle -like '*HHAIStudio*') { $target = $p; break }
        }
        if ($null -eq $target -and $ex.Count -gt 0) { $target = $ex[0] }
        if ($null -eq $target) {
            Add-DWarn '没找到资源管理器窗口，跳过截图'
        } else {
            [void][DCap]::SetForegroundWindow($target.MainWindowHandle)
            Start-Sleep -Milliseconds 800
            $rect = New-Object DCap+RECT
            if (-not [DCap]::GetWindowRect($target.MainWindowHandle, [ref]$rect)) {
                Add-DWarn '拿不到窗口矩形，跳过截图'
            } else {
                $w = $rect.Right - $rect.Left
                $h = $rect.Bottom - $rect.Top
                if ($w -le 0 -or $h -le 0) {
                    Add-DWarn '窗口矩形为空，跳过截图'
                } else {
                    $bmp = [System.Drawing.Bitmap]::new($w, $h)
                    $g = [System.Drawing.Graphics]::FromImage($bmp)
                    $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
                    $g.Dispose()
                    $p = Join-Path $OutDir 'evidence-d-explorer-install.png'
                    $bmp.Save($p, [System.Drawing.Imaging.ImageFormat]::Png)
                    $bmp.Dispose()
                    Add-DPass ('资源管理器窗口截图 -> ' + $p + '  (' + $w + 'x' + $h + ')')
                }
            }
        }
    } catch {
        Add-DWarn ('截图失败 : ' + [string]$_.Exception.Message)
    }
} catch {
    Add-DFail ('脚本异常中断 : ' + [string]$_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    Save-DSection 'd-06-brand-evidence  ·  品牌图标取证'
}

exit ([int](Get-DExitCode))
