# feed-watch.ps1 — 看守本机更新源：feed 服务挂了就重启，serveo 隧道掉了就重连，并把当前公网地址写进 feed-url.txt。
#
# 为什么需要：免费隧道（serveo）单个会话经常十几分钟就掉，域名每次重连都会换。手工盯着不现实。
# 这个脚本每 20 秒自检一次，把可用地址稳定地落在一个文件里，客户端读那个文件就行。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\feed-watch.ps1     # 前台跑，Ctrl+C 停
#   start /min powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\feed-watch.ps1
#
# 不会写任何客户端配置，只负责"让源活着"。

param(
  [string]$FeedDir = "$PSScriptRoot\..\.release\feed",
  [int]$Port = 8741,
  [int]$IntervalSec = 20
)

$ErrorActionPreference = 'Continue'
# 日志里有中文，重定向到文件时按 UTF-8 写，避免乱码
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$feed = (Resolve-Path $FeedDir).Path
$release = Split-Path $feed -Parent
$urlFile = Join-Path $release 'feed-url.txt'
$tunnelLog = Join-Path $release 'serveo.log'
$stamp = { (Get-Date).ToString('HH:mm:ss') }

function Test-Feed {
  try { return (curl.exe -s -o NUL -w '%{http_code}' --max-time 5 "http://127.0.0.1:$Port/latest.yml") -eq '200' } catch { return $false }
}

function Start-Feed {
  Start-Process -FilePath 'node' `
    -ArgumentList "$PSScriptRoot\feed-server.mjs", '--dir', $feed, '--port', "$Port" `
    -RedirectStandardOutput (Join-Path $release 'feed-server.log') `
    -RedirectStandardError (Join-Path $release 'feed-server.err') -WindowStyle Hidden
  Start-Sleep -Seconds 3
}

function Get-TunnelUrl {
  if (-not (Test-Path $tunnelLog)) { return $null }
  $m = Select-String -Path $tunnelLog -Pattern 'https://[\w.-]+serveousercontent\.com' -AllMatches |
    ForEach-Object { $_.Matches.Value } | Select-Object -Last 1
  return $m
}

function Test-Url([string]$url) {
  if (-not $url) { return $false }
  try { return (curl.exe -s -o NUL -w '%{http_code}' --max-time 8 "$url/latest.yml") -eq '200' } catch { return $false }
}

function Start-Tunnel {
  $lan = (Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } |
    Select-Object -First 1).IPAddress
  if (Test-Path $tunnelLog) { Remove-Item $tunnelLog -Force }
  Start-Process -FilePath "$env:SystemRoot\System32\OpenSSH\ssh.exe" `
    -ArgumentList '-T', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=NUL',
                  '-o', 'ServerAliveInterval=20', '-o', 'ExitOnForwardFailure=yes',
                  '-R', "80:$($lan):$Port", 'serveo.net' `
    -RedirectStandardOutput $tunnelLog -RedirectStandardError "$tunnelLog.err" -WindowStyle Hidden
  Start-Sleep -Seconds 10
}

Write-Host "$(& $stamp) feed-watch 启动：port=$Port dir=$feed 每 ${IntervalSec}s 自检"
while ($true) {
  if (-not (Test-Feed)) {
    Write-Host "$(& $stamp) feed 服务没响应，重启"
    Start-Feed
  }

  $url = Get-TunnelUrl
  if (-not (Test-Url $url)) {
    Write-Host "$(& $stamp) 隧道不可用（$url），重连"
    Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" |
      Where-Object { $_.CommandLine -match 'serveo\.net' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Tunnel
    $url = Get-TunnelUrl
  }

  if (Test-Url $url) {
    Set-Content -LiteralPath $urlFile -Value "$url/" -Encoding utf8
    $lan = (Get-NetIPAddress -AddressFamily IPv4 |
      Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } |
      Select-Object -First 1).IPAddress
    Write-Host "$(& $stamp) OK 公网=$url/  本机=http://127.0.0.1:$Port/"
  }

  Start-Sleep -Seconds $IntervalSec
}
