$ErrorActionPreference = 'Continue'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WClose {
  [DllImport("user32.dll")] public static extern IntPtr PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
'@

$proc = Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) { Write-Output 'no window'; exit }
Write-Output ('closing window pid=' + $proc.Id + ' title=' + $proc.MainWindowTitle)
[void][WClose]::PostMessage($proc.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)  # WM_CLOSE
Start-Sleep -Seconds 12

$left = Get-Process -Name 'HHAIStudio' -ErrorAction SilentlyContinue
Write-Output ('remaining HHAIStudio processes = ' + @($left).Count)

'--- ports ---'
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalPort -in 4747, 4748, 4749, 4757 } |
    ForEach-Object {
        $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
        '  ' + $_.LocalPort + ' LISTEN pid=' + $_.OwningProcess + ' ' + $p.Path
    }

$rj = Join-Path $env:USERPROFILE '.hhai-studio\run.json'
Write-Output ('run.json exists = ' + (Test-Path $rj))
