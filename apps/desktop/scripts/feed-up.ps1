# feed-up.ps1 — 一键把本机当更新源：起静态 feed 服务（8741）+ 开一个公网隧道，打印两个地址。
#
# 用途：没有服务器、也不想注册对象存储时，用这台机器临时当更新源。
#   本机/同内网：http://127.0.0.1:8741/ 或 http://<本机IP>:8741/     ← 快，适合验证
#   公网（隧道）：脚本打印的 https://…serveousercontent.com/        ← 能连，但慢（实测 ~44 KB/s）
#
# 用法（在任意 PowerShell 窗口）：
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\feed-up.ps1
#   关掉：Get-Process node,ssh | Stop-Process
#
# 注意：隧道域名每次启动都会变，客户端 %APPDATA%\HHAIStudio\update.json 里的 feed 要跟着改。
# 装机量一多就该换成对象存储（见 B25 报告第八节），这台机器只适合临时/自用。

param(
  [string]$FeedDir = "$PSScriptRoot\..\.release\feed",
  [int]$Port = 8741
)

$ErrorActionPreference = 'Stop'
$feed = (Resolve-Path $FeedDir).Path

# 1) feed 服务：已经在跑就不重复起
$up = $false
try { $up = (Invoke-WebRequest "http://127.0.0.1:$Port/latest.yml" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $up = $false }
if ($up) {
  Write-Host "feed 已在跑：http://127.0.0.1:$Port/"
} else {
  Start-Process -FilePath 'node' -ArgumentList "$PSScriptRoot\feed-server.mjs", '--dir', $feed, '--port', "$Port" `
    -RedirectStandardOutput "$feed\..\feed-server.log" -RedirectStandardError "$feed\..\feed-server.err" -WindowStyle Hidden
  Start-Sleep -Seconds 3
  Write-Host "feed 已启动：http://127.0.0.1:$Port/"
}

# 2) 隧道：serveo（免注册），打印公网地址
$lan = (Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } |
  Select-Object -First 1).IPAddress
$log = "$feed\..\serveo.log"
if (Test-Path $log) { Remove-Item $log -Force }
Start-Process -FilePath "$env:SystemRoot\System32\OpenSSH\ssh.exe" `
  -ArgumentList '-T', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=NUL',
                '-o', 'ServerAliveInterval=20', '-o', 'ExitOnForwardFailure=yes',
                '-R', "80:$($lan):$Port", 'serveo.net' `
  -RedirectStandardOutput $log -RedirectStandardError "$log.err" -WindowStyle Hidden
Start-Sleep -Seconds 10

$url = (Select-String -Path $log -Pattern 'https://[\w.-]+serveousercontent\.com' -AllMatches |
  ForEach-Object { $_.Matches.Value } | Select-Object -First 1)
if (-not $url) { Write-Warning "没抓到隧道地址，看看 $log"; exit 1 }

Write-Host ""
Write-Host "本机/内网源：http://$($lan):$Port/"
Write-Host "公网源    ：$url/"
Write-Host ""
Write-Host "在要更新的机器上写 %APPDATA%\HHAIStudio\update.json："
Write-Host ('  { "feed": "' + $url + '/" }')
