$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class ExpCap2 {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@

$q = 'D:\HHAiStudio\qa\stage1'

$p = Get-Process explorer -ErrorAction SilentlyContinue |
     Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq 'HHAIStudio' } | Select-Object -First 1
if (-not $p) { throw 'explorer window not found' }
$h = $p.MainWindowHandle
[void][ExpCap2]::ShowWindow($h, 3)
[void][ExpCap2]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 1500

$r = New-Object ExpCap2+RECT
[void][ExpCap2]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
Write-Output ('explorer rect = ' + $r.Left + ',' + $r.Top + ' ' + $w + 'x' + $ht)

$bmp = [System.Drawing.Bitmap]::new($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, [System.Drawing.Size]::new($w, $ht))
$g.Dispose()
$out = Join-Path $q 'evidence-explorer-install.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output ('saved: ' + $out)
$bmp.Dispose()
