$ErrorActionPreference = 'Stop'
# 快照：注册表 Uninstall 项 + 程序目录清单 + 上游数据/程序目录逐字节清单
# 只读，不写、不删任何被快照对象。

$ErrorActionPreference = 'Stop'
$Out = 'D:\HHAiStudio\qa\stage1\.snapshots'
if (-not (Test-Path $Out)) { New-Item -ItemType Directory -Path $Out | Out-Null }
$stamp = 'before'

function Write-Manifest {
    param([string]$Path, [string]$File, [string]$Title)
    if (-not (Test-Path $Path)) {
        [System.IO.File]::WriteAllText($File, $Title + "`nNOT PRESENT: $Path`n", (New-Object System.Text.UTF8Encoding($false)))
        Write-Output ("{0} -> NOT PRESENT" -f $Title)
        return
    }
    $items = Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue |
             Sort-Object FullName
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine($Title)
    [void]$sb.AppendLine("ROOT: $Path")
    [void]$sb.AppendLine("FILES: " + @($items).Count)
    [void]$sb.AppendLine("--- path`tbytes`tmtime`tsha256 ---")
    foreach ($f in $items) {
        $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
        [void]$sb.AppendLine(("{0}`t{1}`t{2}`t{3}" -f $f.FullName, $f.Length, $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'), $h))
    }
    [System.IO.File]::WriteAllText($File, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
    Write-Output ("{0} -> {1} files" -f $Title, @($items).Count)
}

# 1) 注册表 Uninstall 项（HKCU + HKLM）
$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine('REGISTRY Uninstall snapshot')
foreach ($root in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {
    [void]$sb.AppendLine("=== $root ===")
    if (Test-Path $root) {
        Get-ChildItem $root -ErrorAction SilentlyContinue | ForEach-Object {
            $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
            [void]$sb.AppendLine(("{0}`t{1}`t{2}`t{3}" -f $_.PSChildName, $p.DisplayName, $p.DisplayVersion, $p.UninstallString))
        }
    }
}
[System.IO.File]::WriteAllText((Join-Path $Out "registry-uninstall-$stamp.tsv"), $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
Write-Output 'registry-uninstall snapshot written'

# 2) 上游数据目录 ~\ .openfilm（逐字节）
Write-Manifest -Path (Join-Path $env:USERPROFILE '.openfilm') -File (Join-Path $Out "upstream-dot-openfilm-$stamp.tsv") -Title 'UPSTREAM DATA ~/.openfilm'

# 3) 上游程序目录 D:\HAIStudio\OpenFilm
Write-Manifest -Path 'D:\HAIStudio\OpenFilm' -File (Join-Path $Out "upstream-appdir-$stamp.tsv") -Title 'UPSTREAM APP DIR D:\HAIStudio\OpenFilm'

# 4) 上游 userData %APPDATA%\OpenFilm
Write-Manifest -Path (Join-Path $env:APPDATA 'OpenFilm') -File (Join-Path $Out "upstream-appdata-$stamp.tsv") -Title 'UPSTREAM USERDATA %APPDATA%\OpenFilm'

# 5) HHAIStudio 自己的数据目录 ~\.hhai-studio
Write-Manifest -Path (Join-Path $env:USERPROFILE '.hhai-studio') -File (Join-Path $Out "hhai-home-$stamp.tsv") -Title 'HHAISTUDIO HOME ~/.hhai-studio'

# 6) 安装目录 + Programs 目录 + 开始菜单
Write-Manifest -Path (Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio') -File (Join-Path $Out "install-dir-$stamp.tsv") -Title 'INSTALL DIR %LOCALAPPDATA%\Programs\HHAIStudio'
Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -ErrorAction SilentlyContinue | Select-Object Name, LastWriteTime |
    Format-Table -AutoSize | Out-String -Width 160 | Set-Content -Path (Join-Path $Out "programs-dir-$stamp.txt") -Encoding UTF8
Get-ChildItem (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') -Recurse -ErrorAction SilentlyContinue |
    Select-Object FullName | Format-Table -AutoSize | Out-String -Width 200 | Set-Content -Path (Join-Path $out "startmenu-$stamp.txt") -Encoding UTF8 -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') -Recurse -ErrorAction SilentlyContinue |
    Select-Object FullName | Format-Table -AutoSize | Out-String -Width 200 | Set-Content -Path (Join-Path $Out "startmenu-$stamp.txt") -Encoding UTF8

# 7) 端口与进程
$ports = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
         Where-Object { $_.LocalPort -in 4747, 4748, 4749, 4757, 4777, 4767 } |
         ForEach-Object { 'port=' + $_.LocalPort + ' pid=' + $_.OwningProcess }
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'HHAIStudio|electron|OpenFilm' } |
         ForEach-Object { $_.ProcessName + ' pid=' + $_.Id + ' path=' + $_.Path }
@($ports) | Set-Content -Path (Join-Path $Out "ports-$stamp.txt") -Encoding UTF8
@($procs) | Set-Content -Path (Join-Path $Out "procs-$stamp.txt") -Encoding UTF8
Write-Output 'done'
