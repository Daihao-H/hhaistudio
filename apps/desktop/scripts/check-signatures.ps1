# What carries a signature in a build: the installer and the app's exe.
#
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\check-signatures.ps1 -Out <the build's out folder>
#
# It prints, for each file, what Windows says about its signature (the status and the certificate's thumbprint) and
# whether it is the certificate the build was told to use (-Thumbprint).
param(
  [string]$Out = 'D:\HHAiStudio\apps\desktop\.release\win-x64\out',
  [string]$Thumbprint = '',
  [string]$Name = 'HHAIStudio',
  [string]$Report = (Join-Path $env:TEMP 'HHAIStudio-signature-report.txt')
)
$ErrorActionPreference = 'Stop'

$files = @(
  (Join-Path $Out "$Name-Setup-x64.exe"),
  (Join-Path (Join-Path $Out 'win-unpacked') "$Name.exe")
)

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("签名检查：$Out")
$lines.Add("时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
if ($Thumbprint) { $lines.Add("期望的证书指纹：$Thumbprint") }
$lines.Add('')

$bad = 0
foreach ($file in $files) {
  if (-not (Test-Path $file)) { $lines.Add("[SKIP] 没有这个文件：$file"); continue }
  $s = Get-AuthenticodeSignature -LiteralPath $file
  $thumb = if ($s.SignerCertificate) { $s.SignerCertificate.Thumbprint } else { '(none)' }
  $who = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '(none)' }
  $ok = $true
  if ($s.Status -eq 'NotSigned' -or $s.Status -eq 'HashMismatch') { $ok = $false }
  if ($Thumbprint -and $thumb -ne '(none)' -and $thumb.ToUpper() -ne $Thumbprint.ToUpper()) { $ok = $false }
  $mark = if ($ok) { '[PASS]' } else { '[FAIL]' }
  if (-not $ok) { $bad++ }
  $lines.Add("$mark $file")
  $lines.Add("       状态：$($s.Status)   证书：$thumb   主体：$who")
}
$lines.Add('')
$verdict = '结果：这一份构建的签名都符合预期（PASS）。'
if ($bad -gt 0) { $verdict = "结果：有 $bad 处不符合（FAIL）。" }
$lines.Add($verdict)

$text = ($lines -join "`r`n") + "`r`n"
Write-Host $text
[System.IO.File]::WriteAllText($Report, $text, (New-Object System.Text.UTF8Encoding($true)))
Write-Host "报告：$Report"
if ($bad -gt 0) { exit 1 }
exit 0
