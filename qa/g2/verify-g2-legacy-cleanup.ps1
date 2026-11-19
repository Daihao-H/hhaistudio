<#
.停用声明（2026-11-18 · P0-2）
  本阶段已停用，原因：产品定位改为不依赖上游 OpenFilm；原能力见远期规划。
  本脚本与同目录的假旧态 fixture（fake-old-openfilm-uninstaller.nsi）一并停用，
  文件保留仅为留档，不再由 qa\run-all.ps1 调用。
  原 G-2 验收项 W4 真机验收因定位变更取消，不是漏做。

.SYNOPSIS
  【已停用 · 留档】G-2 回归：机器上还装着旧版 OpenFilm 时，新安装包会先把旧版卸干净。

.DESCRIPTION
  这台机器上从来没有装过上游 OpenFilm，所以脚本在 HKCU 下造一个「假的旧版安装态」
  （注册表卸载项 + 开始菜单快捷方式 + 假卸载器 exe + 旧数据里的探针文件），
  然后装一次新版 HHAIStudio，看新安装器是不是做到了：

    W4-1  检出旧卸载项并把它静默卸掉
    W4-2  注册表里只剩 dev.hhai.studio（旧的 dev.openfilm.desktop 没了）
    W4-3  开始菜单只有一个条目（不再有 OpenFilm 的第二个条目）
    W4-4  旧 %APPDATA%\OpenFilm 与旧项目库~\.openfilm 逐字节未变
    W4-5  新版正常启动，监听 4748，上游 4747 无监听
    W4-6  新版自己的卸载项没有被误删

  跑完把假项、假 exe、探针、测试安装全部清掉，机器回到跑之前的样子；
  脚本可以重复执行。

  ⚠️ 本脚本证明的是「安装器对旧安装态的处理逻辑」，用假的旧态自证。
     真实上游机器（真装了 OpenFilm）上还要再验一遍，那一条不能由本脚本代替。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File D:\HHAiStudio\qa\g2\verify-g2-legacy-cleanup.ps1
#>
[CmdletBinding()]
param(
  [string]$SetupPath   = 'D:\HHAiStudio\apps\desktop\.release\win-x64\out\HHAIStudio-Setup-x64.exe',
  [string]$InstallDir  = (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio-G2Test'),
  [string]$WorkDir     = (Join-Path $env:LOCALAPPDATA 'Temp\HHAIStudio-g2-work'),
  [string]$EvidenceDir = 'D:\HHAiStudio\apps\desktop\.release\g2',
  [switch]$KeepInstall
)

$ErrorActionPreference = 'Stop'

# 机器上有代理环境的话（同一名字大小写两份），Start-Process 会直接抛异常 —— 先收拾一下
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'lib\env-repair.ps1')
$null = Repair-CaseCollidingEnv

$OldId         = 'dev.openfilm.desktop'
$NewId         = 'dev.hhai.studio'
$UninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
# The three shapes an old upstream install can have under Programs and
# Features: electron-builder names the entry after UUID.v5(appId), so the
# real one is a bare GUID; some builds use the app id itself; and an old
# build may carry any other key while still calling itself OpenFilm.
$OldKeys = @(
  '67b1dd8f-25d8-58aa-a577-930beb76b02a',
  'dev.openfilm.desktop',
  '11111111-2222-3333-4444-555555555555'
)
$OldInstallKey   = "HKCU:\Software\$OldId"
$OldAppData      = Join-Path $env:APPDATA 'OpenFilm'
$OldHome         = Join-Path $env:USERPROFILE '.openfilm'
$ProbeFile       = Join-Path $OldAppData 'g2-data-probe.txt'
$FakeLogPattern  = 'HHAIStudio-g2-fake-uninstaller-*.log'
$G2Log           = Join-Path $env:TEMP 'HHAIStudio-g2-preinstall.log'
$StartMenu       = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$OldAppDir       = Join-Path $WorkDir 'old-app'
$FakeDir         = Join-Path $WorkDir 'fakes'
$FakeUninstaller  = Join-Path $FakeDir 'k1\Uninstall OpenFilm.exe'
$FakeNsi         = Join-Path $PSScriptRoot 'fake-old-openfilm-uninstaller.nsi'
$ReleasePort     = 4748
$UpstreamPort    = 4747

$results = New-Object System.Collections.Generic.List[object]

function Add-Result {
    param([string]$Step, [string]$Name, [bool]$Ok, [string]$Detail)
    $status = if ($Ok) { 'PASS' } else { 'FAIL' }
    $script:results.Add([pscustomobject]@{ Step = $Step; Name = $Name; Status = $status; Detail = $Detail })
    Write-Host ("[{0}] {1} {2}`n       {3}" -f $status, $Step, $Name, $Detail)
}

function Get-TreeSnapshot {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return @() }
    $items = Get-ChildItem -LiteralPath $Path -Recurse -Force -File -ErrorAction SilentlyContinue
    $out = foreach ($i in $items) {
        [pscustomobject]@{
            Path   = $i.FullName
            Length = $i.Length
            Sha256 = (Get-FileHash -LiteralPath $i.FullName -Algorithm SHA256).Hash
            MTime  = $i.LastWriteTimeUtc.ToString('o')
        }
    }
    return @($out | Sort-Object Path)
}

function Compare-Tree {
    param($Before, $After, [string]$IgnorePath = '')
    $b = @{}; foreach ($x in $Before) { $b[$x.Path] = $x }
    $a = @{}; foreach ($x in $After) { $a[$x.Path] = $x }
    $diff = New-Object System.Collections.Generic.List[string]
    foreach ($k in $b.Keys) {
        if ($IgnorePath -and $k -eq $IgnorePath) { continue }
        if (-not $a.ContainsKey($k)) { $diff.Add("gone: $k") }
        elseif ($a[$k].Sha256 -ne $b[$k].Sha256) { $diff.Add("changed: $k") }
        elseif ($a[$k].MTime -ne $b[$k].MTime) { $diff.Add("touched: $k") }
    }
    foreach ($k in $a.Keys) {
        if ($IgnorePath -and $k -eq $IgnorePath) { continue }
        if (-not $b.ContainsKey($k)) { $diff.Add("new: $k") }
    }
    return $diff
}

function Get-Listener {
    param([int]$Port)
    return Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1 -Property OwningProcess, LocalAddress
}

function Get-UninstallKeys {
    if (-not (Test-Path $UninstallRoot)) { return @() }
    return @(Get-ChildItem $UninstallRoot -ErrorAction SilentlyContinue | ForEach-Object { $_.PSChildName })
}

function Remove-TestInstall {
    # 先收掉这个安装目录下的**任何**进程：主窗口关掉之后，Electron 的 utility/renderer
    # 子进程可能还活着；ffmpeg 那套还是 app 运行时自己放进去的（卸载器不认识它）。
    # 它们占着目录里的文件，卸载器和后面的删除都动不了。
    # 目录留下来是有后果的：run-all 的「机器上是不是已经装着 HHAIStudio」会看到它，
    # 于是下一轮把 G-2 整个跳过 —— 看着像过了，其实那一轮根本没跑 G-2。
    foreach ($proc in @(Get-Process -ErrorAction SilentlyContinue)) {
        $path = ''
        try { $path = [string]$proc.Path } catch { $path = '' }
        if ($path -and $path -like ($InstallDir + '*')) {
            try { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue } catch { }
        }
    }
    for ($i = 0; $i -lt 15; $i++) {
        if (-not (Get-Listener $ReleasePort)) { break }
        Start-Sleep -Seconds 1
    }
    $exe = Join-Path $InstallDir 'Uninstall HHAIStudio.exe'
    if (Test-Path -LiteralPath $exe) {
        try {
            $p = Start-Process -FilePath $exe -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden -ErrorAction Stop
            Start-Sleep -Seconds 3
        } catch {
            Write-Host "       (卸载测试安装失败：$($_.Exception.Message))"
        }
    }
    if (Test-Path -LiteralPath $InstallDir) {
        # 卸载器不认识 app 运行时自己下载的东西：ffmpeg/ffprobe 落在
        # resources\runtime\ffmpeg\ 下（src/ffmpeg-runtime.mjs 的 ffmpegDir），
        # NSIS 只删它自己装的文件，这部分会留下（约 105 MB）。先点名删它。
        $runtimeDir = Join-Path $InstallDir 'resources\runtime'
        if (Test-Path -LiteralPath $runtimeDir) {
            Remove-Item -LiteralPath $runtimeDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        # 刚退出的进程可能还攥着句柄，删不掉就重试。
        for ($i = 1; $i -le 20; $i++) {
            Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
            if (-not (Test-Path -LiteralPath $InstallDir)) { break }
            Start-Sleep -Seconds 2
        }
    }
    # the uninstall entry is named after a GUID (electron-builder derives it
    # from the app id), so it is found by what it points at
    foreach ($k in (Get-UninstallKeys)) {
        $p = Join-Path $UninstallRoot $k
        $us = (Get-ItemProperty $p -Name 'UninstallString' -ErrorAction SilentlyContinue).UninstallString
        if ($us -and $us -like "*$InstallDir*") {
            Remove-Item -Path $p -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

# ---------------------------------------------------------------------------
# 0. 前置：端口、指纹、旧数据基线
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '════ 0. 前置检查 ════'

if (-not (Test-Path -LiteralPath $SetupPath)) {
    Add-Result '0' '安装包存在' $false "找不到安装包：$SetupPath"
    exit 1
}
$setupInfo = Get-Item -LiteralPath $SetupPath
$setupHash = (Get-FileHash -LiteralPath $SetupPath -Algorithm SHA256).Hash
Add-Result '0' '安装包指纹' $true ("{0} 字节  sha256={1}" -f $setupInfo.Length, $setupHash)

$beforePorts = @{}
foreach ($p in @(4747, 4748, 4757, 4758)) {
    $l = Get-Listener $p
    $beforePorts[$p] = if ($l) { $l.OwningProcess } else { $null }
}
Write-Host ("       端口占用（跑之前）：" + (($beforePorts.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '  '))
if ($beforePorts[$ReleasePort]) {
    Add-Result '0' '4748 空闲' $false "4748 已被 pid $($beforePorts[$ReleasePort]) 占用，先停掉再跑，否则端口串扰会误判"
    exit 1
}
Add-Result '0' '4748 空闲' $true '正式通道 4748 没有别的实例在听'

New-Item -ItemType Directory -Force -Path $EvidenceDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$reportPath = Join-Path $EvidenceDir "g2-legacy-cleanup-$stamp.txt"

$oldDataBefore = Get-TreeSnapshot $OldAppData
$oldHomeBefore = Get-TreeSnapshot $OldHome
Write-Host ("       基线：%APPDATA%\OpenFilm {0} 个文件，~\.openfilm {1} 个文件" -f $oldDataBefore.Count, $oldHomeBefore.Count)

# ---------------------------------------------------------------------------
# 1. 造假的旧版安装态
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '════ 1. 造假的旧版安装态 ════'

# 上一次跑剩的东西，先清掉（脚本可重复执行）
foreach ($k in $OldKeys) {
  $p = Join-Path $UninstallRoot $k
  if (Test-Path $p) { Remove-Item -Path $p -Recurse -Force -ErrorAction SilentlyContinue }
}
if (Test-Path $OldInstallKey) { Remove-Item -Path $OldInstallKey -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path -LiteralPath $ProbeFile) { Remove-Item -LiteralPath $ProbeFile -Force -ErrorAction SilentlyContinue }
Get-ChildItem $env:TEMP -Filter $FakeLogPattern -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
if (Test-Path -LiteralPath $G2Log) { Remove-Item -LiteralPath $G2Log -Force -ErrorAction SilentlyContinue }
if (Test-Path -LiteralPath $WorkDir) { Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue }
Remove-TestInstall
New-Item -ItemType Directory -Force -Path $OldAppDir | Out-Null

$makensis = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\nsis') -Recurse -Filter 'makensis.exe' -ErrorAction SilentlyContinue |
    Where-Object { $_.DirectoryName -like '*Bin*' } | Select-Object -First 1
if (-not $makensis) { $makensis = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\nsis') -Recurse -Filter 'makensis.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 }
if (-not $makensis) {
    Add-Result '1' '假卸载器可编译' $false '找不到 makensis.exe（electron-builder 的 NSIS 缓存）'
    exit 1
}
# NSIS resolves a relative OutFile against the script's own folder, so the
# script is copied next to where the fake uninstaller has to land. One fake
# uninstaller per key shape: like a real one, it only knows its own key.
$fakeExes = @{}
$i = 0
foreach ($k in $OldKeys) {
  $i++
  $dir = Join-Path $FakeDir ("k$i")
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Copy-Item $FakeNsi (Join-Path $dir 'fake-old-openfilm-uninstaller.nsi') -Force
  Push-Location $dir
  & $makensis.FullName "/DFAKE_KEY=$k" 'fake-old-openfilm-uninstaller.nsi' | Out-Null
  $nsisExit = $LASTEXITCODE
  Pop-Location
  $exe = Join-Path $dir 'Uninstall OpenFilm.exe'
  if ($nsisExit -ne 0 -or -not (Test-Path -LiteralPath $exe)) {
    Add-Result '1' '假卸载器可编译' $false "makensis 退出码 $nsisExit（键 $k）"
    exit 1
  }
  $fakeExes[$k] = $exe
}
Add-Result '1' '假卸载器可编译' $true ("{0} 个，每个只认自己的键：{1}" -f $fakeExes.Count, (($fakeExes.Values | ForEach-Object { Split-Path $_ -Leaf }) -join ', '))

# 旧版装的文件夹里总有几样东西
Set-Content -LiteralPath (Join-Path $OldAppDir 'OpenFilm.exe') -Value 'the old app (fake)' -Encoding ASCII
New-Item -ItemType Directory -Force -Path (Join-Path $OldAppDir 'resources\app') | Out-Null
Set-Content -LiteralPath (Join-Path $OldAppDir 'resources\app\data.bin') -Value 'old resources' -Encoding ASCII

# 注册表里的旧卸载项（照着 electron-builder 自己写的布局造）：三种形态都造
# 一遍——真的那个是裸 GUID，另一种拿 app id 当键名，第三种键名随便但显示名
# 仍然叫 OpenFilm。每个键都指向只删自己的那个假卸载器。
foreach ($k in $OldKeys) {
  $OldUninstallKey = Join-Path $UninstallRoot $k
  $fakeExe = $fakeExes[$k]
  New-Item -Path $OldUninstallKey -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'DisplayName'     -Value 'OpenFilm 0.3.2'               -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'DisplayVersion'  -Value '0.3.2'                          -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'Publisher'       -Value 'OpenFilm'                      -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'InstallLocation' -Value $OldAppDir                     -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'DisplayIcon'     -Value "$OldAppDir\OpenFilm.exe,0"    -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'UninstallString' -Value "`"$fakeExe`""                 -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'QuietUninstallString' -Value "`"$fakeExe`" /S"         -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'NoModify'        -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $OldUninstallKey -Name 'NoRemove'        -Value 1 -PropertyType DWord -Force | Out-Null
}
if (-not (Test-Path $OldInstallKey)) { New-Item -Path $OldInstallKey -Force | Out-Null }
New-ItemProperty -Path $OldInstallKey -Name 'InstallLocation' -Value $OldAppDir -PropertyType String -Force | Out-Null

# 开始菜单里的旧条目
$shell = New-Object -ComObject WScript.Shell
$oldLink = Join-Path $StartMenu 'OpenFilm.lnk'
$sc = $shell.CreateShortcut($oldLink)
$sc.TargetPath = $fakeExes[$OldKeys[0]]
$sc.Description = 'OpenFilm (fake)'
$sc.Save()

# 旧数据里的探针：假卸载器在没有 --updated 的时候会把它删掉
New-Item -ItemType Directory -Force -Path $OldAppData | Out-Null
Set-Content -LiteralPath $ProbeFile -Value 'the old data must survive the upgrade' -Encoding ASCII

$fakeState = (@($OldKeys | Where-Object { Test-Path (Join-Path $UninstallRoot $_) }).Count -eq $OldKeys.Count) -and (Test-Path -LiteralPath $oldLink) -and (Test-Path -LiteralPath $ProbeFile)
Add-Result '1' '旧安装态已造好' $fakeState ("三种形态的卸载项都在={0}；开始菜单 {1}；探针 {2}；假卸载器 {3} 个" -f (@($OldKeys | Where-Object { Test-Path (Join-Path $UninstallRoot $_) }).Count), (Test-Path -LiteralPath $oldLink), (Test-Path -LiteralPath $ProbeFile), $fakeExes.Count)
if (-not $fakeState) { exit 1 }

# ---------------------------------------------------------------------------
# 2. 装新版
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '════ 2. 装新版（静默） ════'

$keysBefore = Get-UninstallKeys
$proc = Start-Process -FilePath $SetupPath -ArgumentList '/S', "/D=$InstallDir" -Wait -PassThru -WindowStyle Hidden
Add-Result '2' '安装器退出码' ($proc.ExitCode -eq 0) ("退出码 {0}" -f $proc.ExitCode)

$g2LogText = if (Test-Path -LiteralPath $G2Log) { Get-Content -LiteralPath $G2Log -Raw } else { '' }
$fakeLogText = (Get-ChildItem $env:TEMP -Filter $FakeLogPattern -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw }) -join ''
if ($g2LogText) { Write-Host '       安装器写的 G-2 日志：'; ($g2LogText -split "`r?`n" | Where-Object { $_ } | ForEach-Object { "         $_" }) | Write-Host }
if ($fakeLogText) { Write-Host '       假旧卸载器的日志：'; ($fakeLogText -split "`r?`n" | Where-Object { $_ } | ForEach-Object { "         $_" }) | Write-Host }

# ---------------------------------------------------------------------------
# 3. W4 六步
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '════ 3. W4 六步校验 ════'

# W4-1 旧版被检出并静默卸掉
$oldKeysLeft = @($OldKeys | Where-Object { Test-Path (Join-Path $UninstallRoot $_) })
$oldKeyGone = $oldKeysLeft.Count -eq 0
$fakeRan = $fakeLogText -match 'fake old uninstaller ran'
$g2SaysGone = $g2LogText -match 'the old uninstall entry is gone'
$oldDirGone = -not (Test-Path -LiteralPath $OldAppDir)
$g2PassedUpdated = $fakeLogText -match '--updated: yes'
Add-Result 'W4-1' '旧版被检出并静默卸掉' ($oldKeyGone -and $fakeRan -and $g2SaysGone -and $oldDirGone -and $g2PassedUpdated) (
    "旧卸载项全没了={0}（还剩 {1}）；假卸载器跑过={2}；带 --updated={3}；安装器日志说已卸掉={4}；旧文件夹已清空={5}" -f $oldKeyGone, ($oldKeysLeft -join ','), $fakeRan, $g2PassedUpdated, $g2SaysGone, $oldDirGone)

# W4-2 注册表里只剩新的那一个（它的键名是 electron-builder 按 appId 算出来的
# 裸 GUID，不是 appId 本身——所以这里用装前装后的差来找它）
$keysAfter = Get-UninstallKeys
$newKeys = @($keysAfter | Where-Object { $keysBefore -notcontains $_ })
$openFilmKeys = @($keysAfter | Where-Object { $_ -like '*openfilm*' })
Add-Result 'W4-2' '注册表只剩新版的卸载项' (($newKeys.Count -ge 1) -and ($openFilmKeys.Count -eq 0)) (
    "新出现的键={0}；还剩 openfilm 相关的={1}（机器上其它软件的卸载项不算）" -f ($newKeys -join ','), ($(if ($openFilmKeys.Count) { $openFilmKeys -join ',' } else { '无' })))

# W4-3 开始菜单只有一个条目
$menuItems = @(Get-ChildItem $StartMenu -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like '*.lnk' } | ForEach-Object { $_.Name })
$openFilmLinks = @($menuItems | Where-Object { $_ -like 'OpenFilm*' })
$ourLinks = @($menuItems | Where-Object { $_ -like 'HHAIStudio*' })
Add-Result 'W4-3' '开始菜单只有一个条目' (($openFilmLinks.Count -eq 0) -and ($ourLinks.Count -ge 1)) (
    "OpenFilm 条目={0}；HHAIStudio 条目={1}（{2}）" -f $openFilmLinks.Count, $ourLinks.Count, ($ourLinks -join ','))

# W4-4 旧数据逐字节未变
$dataDiff = Compare-Tree $oldDataBefore (Get-TreeSnapshot $OldAppData) $ProbeFile
$homeDiff = Compare-Tree $oldHomeBefore (Get-TreeSnapshot $OldHome)
$probeAlive = Test-Path -LiteralPath $ProbeFile
Add-Result 'W4-4' '旧数据逐字节未变' (($dataDiff.Count -eq 0) -and ($homeDiff.Count -eq 0) -and $probeAlive) (
    "%APPDATA%\OpenFilm 差异={0}；~\.openfilm 差异={1}；探针还在={2}" -f $dataDiff.Count, $homeDiff.Count, $probeAlive)
if ($dataDiff.Count) { $dataDiff | Select-Object -First 5 | ForEach-Object { Write-Host "         $_" } }
if ($homeDiff.Count) { $homeDiff | Select-Object -First 5 | ForEach-Object { Write-Host "         $_" } }

# W4-5 新版起来并监听 4748
$appExe = Join-Path $InstallDir 'HHAIStudio.exe'
$app = $null
$listening = $false
if (Test-Path -LiteralPath $appExe) {
    # 这里是把 app 当**应用**启动：环境里不能有 ELECTRON_RUN_AS_NODE，
    # 有的话 exe 会当成纯 Node 跑（读 stdin 就退），于是不起窗口、不监听 4748。
    $oldRunAsNode = Clear-ElectronRunAsNode
    try {
        $app = Start-Process -FilePath $appExe -PassThru
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Seconds 1
            if (Get-Listener $ReleasePort) { $listening = $true; break }
        }
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $oldRunAsNode
    }
} else {
    Add-Result 'W4-5' '新版能启动' $false ("装完没有 {0}" -f $appExe)
}
$upstreamListening = [bool](Get-Listener $UpstreamPort)
Add-Result 'W4-5' '新版监听 4748' ($listening -and -not $upstreamListening) (
    "4748 在听={0}；上游 4747 在听={1}" -f $listening, $upstreamListening)

# W4-6 新版自己的卸载项没被误删（它的键名是 electron-builder 按 appId 算出来的
# 裸 GUID，所以用装前装后的差来找，而不是猜 appId）
$newKeyThere = $false
$uninstallString = ''
foreach ($k in $newKeys) {
  $p = Join-Path $UninstallRoot $k
  if (Test-Path $p) {
    $us = (Get-ItemProperty $p -Name 'UninstallString' -ErrorAction SilentlyContinue).UninstallString
    if ($us -like '*Uninstall HHAIStudio.exe*') { $newKeyThere = $true; $uninstallString = $us }
  }
}
Add-Result 'W4-6' '新版自己的卸载项没被误删' $newKeyThere (
    "新版的卸载项在={0}；UninstallString={1}" -f $newKeyThere, $uninstallString)

# ---------------------------------------------------------------------------
# 4. 收尾：停应用、卸测试安装、清假项
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '════ 4. 收尾清理 ════'

if ($app -and -not $app.HasExited) {
    try { $null = $app.CloseMainWindow() } catch { }
    if (-not $app.WaitForExit(15000)) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue }
}
Start-Sleep -Seconds 2
$portAfter = Get-Listener $ReleasePort
Add-Result '4' '退出后 4748 已释放' (-not $portAfter) ("4748 监听={0}" -f [bool]$portAfter)

Remove-TestInstall
if (-not $KeepInstall) {
    foreach ($k in $OldKeys) {
        $p = Join-Path $UninstallRoot $k
        if (Test-Path $p) { Remove-Item -Path $p -Recurse -Force -ErrorAction SilentlyContinue }
    }
    if (Test-Path $OldInstallKey) { Remove-Item -Path $OldInstallKey -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $ProbeFile) { Remove-Item -LiteralPath $ProbeFile -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $oldLink) { Remove-Item -LiteralPath $oldLink -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $WorkDir) { Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue }
}

$leftOver = @()
foreach ($k in $OldKeys) {
    if (Test-Path (Join-Path $UninstallRoot $k)) { $leftOver += "HKCU 旧卸载项 $k" }
}
if (Test-Path $OldInstallKey) { $leftOver += 'HKCU 旧安装项' }
if (Test-Path -LiteralPath $ProbeFile) { $leftOver += '探针文件' }
if (Test-Path -LiteralPath $oldLink) { $leftOver += '开始菜单旧条目' }
if (Test-Path -LiteralPath $WorkDir) { $leftOver += '工作目录' }
# 测试安装目录：卸载器只删它自己装的文件，app 运行时下载的 ffmpeg/ffprobe
# （resources\runtime\ffmpeg\，约 105 MB）它不认识，本来就会留下。
# 这不是 G-2 脚本的问题，是产品侧「卸载后有残留」的问题 —— 单独记一条提示，
# 不当成 G-2 失败；但除它以外还有别的东西留下，就是真失败。
$runtimeNote = ''
if (Test-Path -LiteralPath $InstallDir) {
    $left = @(Get-ChildItem -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue)
    $runtimePrefix = Join-Path $InstallDir 'resources\runtime'
    $other = @($left | Where-Object { $_.FullName -notlike ($runtimePrefix + '*') -and $_.FullName -ne $InstallDir })
    $runtimeFiles = @($left | Where-Object { $_.FullName -like ($runtimePrefix + '*') -and -not $_.PSIsContainer })
    if ($other.Count -gt 0) {
        $leftOver += ('测试安装目录还在（' + $InstallDir + '，非 ffmpeg 残留 ' + $other.Count + ' 项）')
    } elseif ($runtimeFiles.Count -gt 0) {
        $mb = [math]::Round((($runtimeFiles | Measure-Object Length -Sum).Sum) / 1MB, 1)
        $runtimeNote = ('；另：卸载器不认识 app 运行时下载的 ffmpeg（resources\runtime，' + $mb + ' MB），这部分留下了（产品侧问题，非 G-2 失败）')
    }
}
$leftNew = @($newKeys | Where-Object { Test-Path (Join-Path $UninstallRoot $_) })
if ($leftNew.Count) { $leftOver += ("新版卸载项没卸干净（{0}）" -f ($leftNew -join ',')) }
Add-Result '4' '机器没有留下残留' ($leftOver.Count -eq 0) ($(if ($leftOver.Count) { $leftOver -join '、' } else { '干净' }) + $runtimeNote)

$finalData = Get-TreeSnapshot $OldAppData
$finalHome = Get-TreeSnapshot $OldHome
$finalDiff = Compare-Tree $oldDataBefore $finalData
$finalHomeDiff = Compare-Tree $oldHomeBefore $finalHome
Add-Result '4' '清理后旧数据仍与基线一致' (($finalDiff.Count -eq 0) -and ($finalHomeDiff.Count -eq 0)) (
    "%APPDATA%\OpenFilm 差异={0}；~\.openfilm 差异={1}" -f $finalDiff.Count, $finalHomeDiff.Count)

# ---------------------------------------------------------------------------
# 5. 报告
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '════ 5. 报告 ════'

$pass = @($results | Where-Object { $_.Status -eq 'PASS' }).Count
$fail = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count
$report = New-Object System.Collections.Generic.List[string]
$report.Add("HHAIStudio G-2 旧版清理 —— 本机自证报告")
$report.Add("时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
$report.Add("安装包：$SetupPath")
$report.Add("大小：$($setupInfo.Length) 字节")
$report.Add("SHA256：$setupHash")
$report.Add("装到：$InstallDir")
$report.Add("假旧态：HKCU\$OldId（卸载项 + 开始菜单条目 + 假卸载器 + 数据探针）")
$report.Add('')
$report.Add(("结果：{0} 项 = {1} PASS / {2} FAIL" -f $results.Count, $pass, $fail))
$report.Add('')
foreach ($r in $results) { $report.Add(("[{0}] {1} {2}: {3}" -f $r.Status, $r.Step, $r.Name, $r.Detail)) }
$report.Add('')
$report.Add('安装器写的 G-2 日志（原文）：')
$report.Add($g2LogText)
$report.Add('假旧卸载器的日志（原文）：')
$report.Add($fakeLogText)
$report.Add('')
$report.Add('⚠️ 本报告用假的旧安装态自证。真实上游机器（真装了 OpenFilm）上的复核仍未做，不能按已闭处理。')
$report -join "`r`n" | Set-Content -LiteralPath $reportPath -Encoding UTF8

$results | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $EvidenceDir "g2-legacy-cleanup-$stamp.json") -Encoding UTF8

Write-Host ("报告：{0}" -f $reportPath)
Write-Host ("结果：{0} 项 = {1} PASS / {2} FAIL" -f $results.Count, $pass, $fail)
exit ($(if ($fail -gt 0) { 1 } else { 0 }))
