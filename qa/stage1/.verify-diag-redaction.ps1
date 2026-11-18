$ErrorActionPreference = 'Stop'
. 'D:\HHAiStudio\qa\lib\env-repair.ps1'
$null = Repair-CaseCollidingEnv

# 脱敏实测：造一个「假 home」，里面塞满各种形态的假密钥，跑一次导出，
# 再逐字节 grep 产物，确认一个都没漏出去。真 home (~\.hhai-studio) 一字节都不碰。
$root = 'D:\HHAiStudio\tmp\diag-secret-test'
$fakeHome = Join-Path $root 'home'
$outDir = Join-Path $root 'out'
Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $fakeHome, (Join-Path $fakeHome 'logs'), (Join-Path $fakeHome 'projects\假项目') | Out-Null

# 假密钥（每一个都要在产物里消失）
$SECRETS = [ordered]@{
  fakeKey48Hex   = '0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF'
  fakeToken      = 'tok_live_ABCDEFGHIJKLMNOPQRSTUVWX0123456789'
  fakePassword   = 'P@ssw0rd-Very-Secret-123'
  fakeBearer     = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlLXNlY3JldA'
  fakeApiKey     = 'sk-proj-ZZZZYYYYXXXXWWWWVVVVUUUUTTTTSSSS'
  fakeLongBase64 = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJz'
}

# run.json：字段名直接命中脱敏表
$runJson = [ordered]@{
  pid = 4242; origin = 'http://127.0.0.1:4748'; filmOrigin = 'http://localhost:4749'
  key = $SECRETS.fakeKey48Hex
  token = $SECRETS.fakeToken
  password = $SECRETS.fakePassword
  apiKey = $SECRETS.fakeApiKey
}
# run.json 要无 BOM 写（PS 的 Set-Content -Encoding UTF8 会带 BOM，JSON.parse 会挂）
[System.IO.File]::WriteAllText((Join-Path $fakeHome 'run.json'), ($runJson | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

# 日志：各种「文本里出现密钥」的形态
$logLines = @(
  ('2026-11-17 09:00:01 studio start')
  ('Authorization: Bearer ' + $SECRETS.fakeBearer)
  ('X-Studio-Key: ' + $SECRETS.fakeKey48Hex)
  ('config password = ' + $SECRETS.fakePassword)
  ('token: ' + $SECRETS.fakeToken)
  ('bare hex run: ' + $SECRETS.fakeKey48Hex)
  ('bare long run: ' + $SECRETS.fakeLongBase64)
  ('apiKey=' + $SECRETS.fakeApiKey)
  ('2026-11-17 09:00:02 studio ready')
)
[System.IO.File]::WriteAllText((Join-Path $fakeHome 'logs\studio.log'), (($logLines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding($false)))

# 项目里塞一个「内容含密钥」的文件：只该收目录名，不该收内容
[System.IO.File]::WriteAllText((Join-Path $fakeHome 'projects\假项目\secret.txt'), ('secret content ' + $SECRETS.fakeKey48Hex), (New-Object System.Text.UTF8Encoding($false)))

Write-Output ('假 home  : ' + $fakeHome)
Write-Output ('假密钥数 : ' + $SECRETS.Count)
Write-Output ''

$nullIn = Join-Path $root 'empty-in.txt'
Set-Content -LiteralPath $nullIn -Value '' -Encoding ASCII
$env:OPENFILM_HOME = $fakeHome
try {
    $cmd = 'D:\HHAiStudio\apps\desktop\diagnostics\导出诊断信息.cmd'
    $p = Start-Process -FilePath $cmd -ArgumentList '--no-zip', '--out', $outDir -PassThru -Wait -NoNewWindow -RedirectStandardInput $nullIn -RedirectStandardOutput (Join-Path $root 'cmd-out.txt')
    Write-Output ('导出退出码 = ' + $p.ExitCode)
} finally {
    $env:OPENFILM_HOME = $null
}

$files = @(Get-ChildItem $outDir -Recurse -File -ErrorAction SilentlyContinue)
Write-Output ('产物文件数 = ' + $files.Count)
$files | Select-Object @{n='文件';e={$_.FullName.Substring($outDir.Length+1)}}, Length | Format-Table -AutoSize

Write-Output '--- 逐个假密钥查产物（全部应为「未出现」）---'
$leaks = 0
foreach ($name in $SECRETS.Keys) {
    $val = $SECRETS[$name]
    $hit = @()
    foreach ($f in $files) {
        $t = [System.IO.File]::ReadAllText($f.FullName, [System.Text.UTF8Encoding]::new($false))
        if ($t.Contains($val)) { $hit += $f.Name }
        if ($t.Contains($val.ToLowerInvariant())) { $hit += ($f.Name + '(小写)') }
    }
    if ($hit.Count) { $leaks++; Write-Output ('  [泄露] ' + $name + ' 出现在: ' + (($hit | Select-Object -Unique) -join ', ')) }
    else { Write-Output ('  [未出现] ' + $name) }
}

Write-Output ''
Write-Output '--- 产物里 <redacted> 的处数 ---'
foreach ($f in $files) {
    $t = [System.IO.File]::ReadAllText($f.FullName, [System.Text.UTF8Encoding]::new($false))
    $n = ([regex]::Matches($t, [regex]::Escape('<redacted>'))).Count
    if ($n -gt 0) { Write-Output ('  ' + $f.Name + ' : ' + $n + ' 处') }
}

Write-Output ''
Write-Output '--- 03-运行锁 全文 ---'
Get-Content -LiteralPath (Join-Path $outDir '03-运行锁-run.json-脱敏.txt') -Encoding UTF8
Write-Output ''
Write-Output '--- 04-logs 全文（脱敏后长这样）---'
Get-ChildItem (Join-Path $outDir 'logs') -File -ErrorAction SilentlyContinue | ForEach-Object { Write-Output ('  [' + $_.Name + ']'); Get-Content -LiteralPath $_.FullName -Encoding UTF8 | ForEach-Object { '    ' + $_ } }

Write-Output ''
Write-Output ('结论 : ' + $(if ($leaks -eq 0) { 'PASS（0 处泄露）' } else { 'FAIL（' + $leaks + ' 个密钥泄露）' }))
if ($leaks -gt 0) { exit 1 }
exit 0
