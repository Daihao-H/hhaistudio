$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class ExpCap {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@

$q = 'D:\HHAiStudio\qa\stage1'
$t = Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'

Start-Process explorer.exe -ArgumentList $t
Start-Sleep -Seconds 5

$ex = Get-Process explorer -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 } |
      Sort-Object { $_.MainWindowTitle } | Select-Object -First 1
foreach ($p in (Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })) {
    Write-Output ('explorer window: ' + $p.Id + ' title=' + $p.MainWindowTitle)
}
