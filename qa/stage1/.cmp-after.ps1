$ErrorActionPreference = 'Stop'
$Q = 'D:\HHAiStudio\qa\stage1'
$SNAP = Join-Path $Q '.snapshots'
$sb = New-Object System.Text.StringBuilder
function A([string]$t) { [void]$script:sb.AppendLine(''); [void]$script:sb.AppendLine('════ ' + $t + ' ════') }
$enc = New-Object System.Text.UTF8Encoding($false)

function Get-SnapshotLines([string]$File) {
    $t = [System.IO.File]::ReadAllText($File, [System.Text.Encoding]::UTF8)
    $all = @($t -split "`r?`n" | Where-Object { $_.Length -gt 0 })
    $start = 0
    for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i] -like '--- path*') { $start = $i + 1; break } }
    if ($start -ge $all.Count) { return @() }
    return @($all[$start..($all.Count - 1)])
}
function Get-RegistryMap([string]$File) {
    $map = @{}
    $root = ''
    foreach ($l in (Get-SnapshotLines $File)) {
        if ($l -like '=== * ===') { $root = $l; if (-not $map.ContainsKey($root)) { $map[$root] = New-Object System.Collections.Generic.List[string] }; continue }
        if ($l -like 'REGISTRY*') { continue }
        if (-not $map.ContainsKey($root)) { $map[$root] = New-Object System.Collections.Generic.List[string] }
        [void]$map[$root].Add($l)
    }
    return $map
}

A '1. 三份上游清单：动手前 vs 现在（逐字节）'
$up = @(
    (New-Object PSObject -Property @{ Name = '上游数据 ~\ .openfilm'; File = 'upstream-dot-openfilm' })
    (New-Object PSObject -Property @{ Name = '上游程序目录 D:\HAIStudio\OpenFilm'; File = 'upstream-appdir' })
    (New-Object PSObject -Property @{ Name = '上游 userData %APPDATA%\OpenFilm'; File = 'upstream-appdata' })
)
foreach ($u in $up) {
    $b = Get-SnapshotLines (Join-Path $SNAP ($u.File + '-before.tsv'))
    $a = Get-SnapshotLines (Join-Path $SNAP ($u.File + '-after.tsv'))
    $df = @(Compare-Object -ReferenceObject $b -DifferenceObject $a)
    [void]$sb.AppendLine('  ' + $u.Name + ' : 动手前 ' + [string]$b.Count + ' 条 / 现在 ' + [string]$a.Count + ' 条，差异 ' + [string]$df.Count + ' 条')
    if ($df.Count -eq 0) { [void]$sb.AppendLine('    [PASS] 与动手前快照逐字节一致（一个字节都没变）') }
    else { foreach ($d in ($df | Select-Object -First 15)) { [void]$sb.AppendLine('      ' + [string]$d.SideIndicator + ' ' + [string]$d.InputObject) } }
}

A '2. HHAIStudio 自己的家目录 ~\ .hhai-studio（允许有变化，但要看得清）'
$hb = Get-SnapshotLines (Join-Path $SNAP 'hhai-home-before.tsv')
$ha = Get-SnapshotLines (Join-Path $SNAP 'hhai-home-after.tsv')
$hdf = @(Compare-Object -ReferenceObject $hb -DifferenceObject $ha)
[void]$sb.AppendLine('  动手前 ' + [string]$hb.Count + ' 条 / 现在 ' + [string]$ha.Count + ' 条，差异 ' + [string]$hdf.Count + ' 条')
foreach ($d in $hdf) { [void]$sb.AppendLine('    ' + [string]$d.SideIndicator + ' ' + [string]$d.InputObject) }
[void]$sb.AppendLine('  （这是我们自己的目录：装包后新增/变化属于正常；只要上游三份没动即可）')

A '3. 注册表 Uninstall 项：动手前 vs 现在'
$rb = Get-RegistryMap (Join-Path $SNAP 'registry-uninstall-before.tsv')
$ra = Get-RegistryMap (Join-Path $SNAP 'registry-uninstall-after.tsv')
foreach ($root in $rb.Keys) {
    $before = @($rb[$root])
    $after = @(if ($ra.ContainsKey($root)) { $ra[$root] } else { @() })
    $df = @(Compare-Object -ReferenceObject $before -DifferenceObject $after)
    [void]$sb.AppendLine('  ' + $root + ' : 动手前 ' + [string]$before.Count + ' 条 / 现在 ' + [string]$after.Count + ' 条')
    foreach ($d in $df) {
        if ([string]$d.SideIndicator -eq '=>') { [void]$sb.AppendLine('      [新增] ' + [string]$d.InputObject) }
        else { [void]$sb.AppendLine('      [消失] ' + [string]$d.InputObject) }
    }
    if ($df.Count -eq 0) { [void]$sb.AppendLine('    [PASS] 该根下无任何增删') }
}

A '4. 端口与进程残留'
$ports = @()
if (Test-Path (Join-Path $SNAP 'ports-after.txt')) { $ports = @([System.IO.File]::ReadAllText((Join-Path $SNAP 'ports-after.txt'), [System.Text.Encoding]::UTF8) -split "`r?`n" | Where-Object { $_.Trim().Length -gt 0 }) }
[void]$sb.AppendLine('  4747/4748/4749/4757/4777/4767 监听项 = ' + [string]$ports.Count)
foreach ($p in $ports) { [void]$sb.AppendLine('    ' + [string]$p) }
if ($ports.Count -eq 0) { [void]$sb.AppendLine('  [PASS] 相关端口全部空置（4748 已释放）') }
else { [void]$sb.AppendLine('  [FAIL] 仍有端口在监听') }
$procs = @()
if (Test-Path (Join-Path $SNAP 'procs-after.txt')) { $procs = @([System.IO.File]::ReadAllText((Join-Path $SNAP 'procs-after.txt'), [System.Text.Encoding]::UTF8) -split "`r?`n" | Where-Object { $_.Trim().Length -gt 0 }) }
[void]$sb.AppendLine('  HHAIStudio / electron / OpenFilm 进程项 = ' + [string]$procs.Count)
foreach ($p in $procs) { [void]$sb.AppendLine('    ' + [string]$p) }
if ($procs.Count -eq 0) { [void]$sb.AppendLine('  [PASS] 没有残留进程') }

A '5. 安装目录与开始菜单'
$ib = Get-SnapshotLines (Join-Path $SNAP 'install-dir-before.tsv')
[void]$sb.AppendLine('  动手前安装目录清单: ' + [string]($ib -join ' | '))
$ia = Get-SnapshotLines (Join-Path $SNAP 'install-dir-after.tsv')
[void]$sb.AppendLine('  现在安装目录清单: ' + [string]$ia.Count + ' 条')
$smB = @([System.IO.File]::ReadAllText((Join-Path $SNAP 'startmenu-before.txt'), [System.Text.Encoding]::UTF8) -split "`r?`n" | Where-Object { $_ -match 'HHAIStudio|OpenFilm' })
[void]$sb.AppendLine('  动手前开始菜单里含 HHAIStudio/OpenFilm 的行 = ' + [string]$smB.Count)
$smA = @([System.IO.File]::ReadAllText((Join-Path $SNAP 'startmenu-after.txt'), [System.Text.Encoding]::UTF8) -split "`r?`n" | Where-Object { $_ -match 'HHAIStudio|OpenFilm' })
[void]$sb.AppendLine('  现在开始菜单里含 HHAIStudio/OpenFilm 的行 = ' + [string]$smA.Count)
foreach ($l in $smA) { [void]$sb.AppendLine('    ' + [string]$l.Trim()) }

[System.IO.File]::WriteAllText((Join-Path $Q '.after-EF99E4A3.txt'), $sb.ToString(), $enc)
Write-Output 'after-compare done'
