$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WinCap2 {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@

$q = 'D:\HHAiStudio\qa\stage1'

$proc = Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) { throw 'no HHAIStudio main window' }
$h = $proc.MainWindowHandle
Write-Output ('window hwnd = ' + $h + '  pid = ' + $proc.Id + '  title = ' + $proc.MainWindowTitle)

[void][WinCap2]::ShowWindow($h, 9)
[void][WinCap2]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 1500

$r = New-Object WinCap2+RECT
[void][WinCap2]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left
$ht = $r.Bottom - $r.Top
Write-Output ('window rect = ' + $r.Left + ',' + $r.Top + ' ' + $w + 'x' + $ht)

$bmp = [System.Drawing.Bitmap]::new($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, [System.Drawing.Size]::new($w, $ht))
$g.Dispose()
$win = Join-Path $q 'evidence-app-window.png'
$bmp.Save($win, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output ('saved: ' + $win)
$bmp.Dispose()

# virtual screen metrics -> capture full desktop (desktop shortcut icon + taskbar)
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Desk {
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
}
'@
$vx = [Desk]::GetSystemMetrics(76); $vy = [Desk]::GetSystemMetrics(77)
$vw = [Desk]::GetSystemMetrics(78); $vh = [Desk]::GetSystemMetrics(79)
Write-Output ('virtual screen = ' + $vw + 'x' + $vh + ' @ ' + $vx + ',' + $vy)
$dbmp = [System.Drawing.Bitmap]::new($vw, $vh)
$dg = [System.Drawing.Graphics]::FromImage($dbmp)
$dg.CopyFromScreen($vx, $vy, 0, 0, [System.Drawing.Size]::new($vw, $vh))
$dg.Dispose()
$dshot = Join-Path $q 'evidence-desktop.png'
$dbmp.Save($dshot, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output ('saved: ' + $dshot)
$dbmp.Dispose()
