#Requires -Version 5.1
<#
.SYNOPSIS
    验证 run-all.ps1 的 G-2 拦截：机器上已经装着 HHAIStudio 时，跑 run-all 不得把它卸掉。

.DESCRIPTION
    背景：G-2（qa\g2\verify-g2-legacy-cleanup.ps1）会真的装一次正式包、再卸一次。
    而安装器的注册表卸载项是按 appId（dev.hhai.studio）算出来的**固定键名**，
    跟装到哪个目录无关 —— 也就是说：在已经装着的机器上跑 G-2，
    G-2 那次安装会把用户自己那条卸载项覆盖掉（UninstallString 指向测试目录），
    用户那个安装就成了没有卸载入口的孤儿。

    所以 run-all.ps1 在跑 G-2 前先查「这台机器上是不是已经装着 HHAIStudio」，
    装着就跳过 G-2（除非显式加 -ForceG2）。

    本脚本做的事：
      1. 造一个「已经装着」的假象：注册表里放一个**用真实键名**的卸载项，
         DisplayName = HHAIStudio 1.0.0，UninstallString 指向一个假的卸载器；
      2. 跑一次 run-all.ps1（不加 -ForceG2）；
      3. 断言：G-2 被跳过（记录里有跳过说明、没有 G-2 的 W4-* 结果）、
         那条注册表项一字未动、假安装目录还在、run-all 退出码为 0；
      4. 把第 1 步造的东西全部清掉，还原机器。

    只动自己造的东西：不碰真安装、不碰用户数据目录、不碰上游数据目录。

.PARAMETER RunAll
    run-all.ps1 的路径，默认 D:\HHAiStudio\qa\run-all.ps1。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\g2\verify-g2-intercept.ps1
#>
[CmdletBinding()]
param(
    [string]$RunAll = 'D:\HHAiStudio\qa\run-all.ps1'
)

$ErrorActionPreference = 'Stop'
$UninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
# electron-builder 按 appId=dev.hhai.studio 算出来的固定键名 —— 正式安装就写在这个键上
$RealKeyName = '3a001937-0365-5e5f-b76f-9e0bda403bae'
$FakeDir = Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio-InterceptTest'
$FakeExe = Join-Path $FakeDir 'Uninstall HHAIStudio.exe'
$FakeKey = Join-Path $UninstallRoot $RealKeyName

function L([string]$t = '') { Write-Host $t }

$fail = 0
function Check([string]$name, [bool]$ok, [string]$detail) {
    if ($ok) { L ("  [PASS] " + $name + "    " + $detail) }
    else { $script:fail++; L ("  [FAIL] " + $name + "    " + $detail) }
}

L ''
L '════ G-2 拦截验证：机器已装 HHAIStudio 时，run-all 不得把它卸掉 ════'
L ('  时间 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))

# ---------------------------------------------------------------- 0. 前置
L ''
L '── 0. 前置 ──'
$preExisted = Test-Path -LiteralPath $FakeKey
if ($preExisted) {
    L ('  [跳过] 那条真实键名上已经有东西（' + $FakeKey + '），本脚本不覆盖，先手工处理。')
    exit 2
}
Check '跑之前机器上没装 HHAIStudio' (-not (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'))) '正式安装目录不存在'

# ---------------------------------------------------------------- 1. 造「已装」假象
L ''
L '── 1. 造一个「已经装着 HHAIStudio」的假象 ──'
New-Item -ItemType Directory -Force -Path $FakeDir | Out-Null
Set-Content -LiteralPath $FakeExe -Value 'fake uninstaller (G-2 intercept test)' -Encoding ASCII
New-Item -Path $FakeKey -Force | Out-Null
New-ItemProperty -Path $FakeKey -Name 'DisplayName'     -Value 'HHAIStudio 1.0.0' -PropertyType String -Force | Out-Null
New-ItemProperty -Path $FakeKey -Name 'DisplayVersion'  -Value '1.0.0' -PropertyType String -Force | Out-Null
New-ItemProperty -Path $FakeKey -Name 'Publisher'       -Value 'HHAIStudio' -PropertyType String -Force | Out-Null
New-ItemProperty -Path $FakeKey -Name 'InstallLocation' -Value $FakeDir -PropertyType String -Force | Out-Null
New-ItemProperty -Path $FakeKey -Name 'UninstallString' -Value ('"' + $FakeExe + '" /currentuser') -PropertyType String -Force | Out-Null
L ('  注册表项 : ' + $FakeKey)
L ('  假安装目录 : ' + $FakeDir)
$before = Get-ItemProperty -LiteralPath $FakeKey
L ('  DisplayName=' + $before.DisplayName + '   UninstallString=' + $before.UninstallString)

# ---------------------------------------------------------------- 2. 跑 run-all
L ''
L '── 2. 跑 run-all.ps1（不加 -ForceG2）──'
$before2 = Get-Date
& (Join-Path $PSHOME 'powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $RunAll
$code = $LASTEXITCODE
$cost = [math]::Round(((Get-Date) - $before2).TotalSeconds, 1)
L ('  run-all 退出码 = ' + $code + '   耗时 = ' + $cost + ' 秒')

# ---------------------------------------------------------------- 3. 断言
L ''
L '── 3. 断言 ──'
Check 'run-all 退出码为 0' ($code -eq 0) ('退出码=' + $code)

$keyStill = Test-Path -LiteralPath $FakeKey
Check '那条注册表项还在（没被 G-2 覆盖/删掉）' $keyStill $FakeKey
if ($keyStill) {
    $after = Get-ItemProperty -LiteralPath $FakeKey
    Check '注册表项的值一字未动' (
        ([string]$after.DisplayName -eq [string]$before.DisplayName) -and
        ([string]$after.UninstallString -eq [string]$before.UninstallString) -and
        ([string]$after.InstallLocation -eq [string]$before.InstallLocation)
    ) ('DisplayName=' + $after.DisplayName + '   UninstallString=' + $after.UninstallString)
}
Check '假安装目录还在（没被卸掉）' (Test-Path -LiteralPath $FakeDir) $FakeDir
Check '假卸载器还在' (Test-Path -LiteralPath $FakeExe) $FakeExe

# run-all 自己的记录：应当写明「跳过」，并且没有 G-2 的任何 W4-* 结果
$records = @(Get-ChildItem -Path (Join-Path (Split-Path $RunAll -Parent) 'stage1') -Filter '.last-run-*.txt' -File -ErrorAction SilentlyContinue |
             Sort-Object LastWriteTime -Descending)
$rec = $records[0]
L ('  最新记录文件 : ' + $rec.FullName)
$text = Get-Content -LiteralPath $rec.FullName -Raw -Encoding UTF8
Check '记录里写了「已经装着 HHAIStudio」的跳过说明' ($text -like '*已经装着 HHAIStudio*') '命中断点文案'
Check '记录里没有 G-2 的 W4-* 结果（说明 G-2 根本没跑）' (-not ($text -match 'W4-1|W4-2|W4-3|W4-4|W4-5|W4-6')) '没有 W4-*'
Check '记录里 G-2 这一步标的是跳过' ($text -like '*按默认跳过*') '汇总里 G-2 标着跳过'

# ---------------------------------------------------------------- 4. 清理自己造的东西
L ''
L '── 4. 清理本脚本造的东西 ──'
if (Test-Path -LiteralPath $FakeKey) { Remove-Item -LiteralPath $FakeKey -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path -LiteralPath $FakeDir) { Remove-Item -LiteralPath $FakeDir -Recurse -Force -ErrorAction SilentlyContinue }
Check '注册表项已清掉' (-not (Test-Path -LiteralPath $FakeKey)) $FakeKey
Check '假安装目录已清掉' (-not (Test-Path -LiteralPath $FakeDir)) $FakeDir
Check '正式安装目录始终没被创建' (-not (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio'))) '机器原状'

L ''
L ('结论 : ' + $(if ($fail -eq 0) { 'PASS' } else { 'FAIL（失败 ' + $fail + ' 项）' }))
L ('结束时间 : ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
if ($fail -gt 0) { exit 1 }
exit 0
