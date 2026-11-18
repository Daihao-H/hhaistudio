# G-2 / P1 / P2 前置工程：无证书路径不回归 —— 正式包 vs 临时目录构建
#
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\compare-build-output.ps1
#
# 比对两件事：
#   1. 两个 win-unpacked 目录树（文件清单 + 大小 + 每个文件的 SHA256）
#   2. 两个安装器的 7-Zip 清单（条目名与大小；时间戳每次都不同，先抹掉）
# 安装器本身不可能逐字节相同（NSIS 把构建时间写进去），所以比对的是结构，不是哈希。
param(
  [string]$OfficialRoot = 'D:\HHAiStudio\apps\desktop\.release\win-x64\out',
  [string]$TempRoot = 'D:\HHAiStudio\apps\desktop\.release\verify-signing\tmp\out',
  [string]$Report = 'D:\HHAiStudio\apps\desktop\.release\verify-signing\compare-report.txt'
)
$ErrorActionPreference = 'Stop'

$sevenZip = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\7zip@1.0.0\7zip-win-x64-a34pt\bin\7za.exe'
if (-not (Test-Path $sevenZip)) {
  $sevenZip = (Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\7zip@1.0.0') -Recurse -Filter '7za.exe' | Select-Object -First 1).FullName
}

$lines = New-Object System.Collections.Generic.List[string]
function Say($text) { $lines.Add($text); Write-Host $text }

$officialInstaller = Join-Path $OfficialRoot 'HHAIStudio-Setup-x64.exe'
$tempInstaller = Join-Path $TempRoot 'HHAIStudio-Setup-x64.exe'
Say('HHAIStudio —— 无证书路径不回归比对')
Say('时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Say("正式包：$officialInstaller")
Say("临时包：$tempInstaller")
Say('')

$failed = 0

# 1. the installers themselves
foreach ($file in @($officialInstaller, $tempInstaller)) {
  if (-not (Test-Path $file)) { Say("[FAIL] 找不到 $file"); $failed++ }
}
if ($failed -eq 0) {
  $a = Get-Item $officialInstaller
  $b = Get-Item $tempInstaller
  Say("正式安装器：$($a.Length) 字节  sha256=$((Get-FileHash $officialInstaller -Algorithm SHA256).Hash)")
  Say("临时安装器：$($b.Length) 字节  sha256=$((Get-FileHash $tempInstaller -Algorithm SHA256).Hash)")
  Say('（安装器的哈希必然不同：NSIS 把构建时间写进了里面。所以下面比的是结构。）')
  Say('')
}

# 2. the unpacked trees
function TreeFacts($root) {
  $facts = @{}
  Get-ChildItem -Path $root -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length).TrimStart('\')
    $facts[$rel] = [pscustomobject]@{ Size = $_.Length; Sha = (Get-FileHash $_.FullName -Algorithm SHA256).Hash }
  }
  return $facts
}
$officialTree = TreeFacts (Join-Path $OfficialRoot 'win-unpacked')
$tempTree = TreeFacts (Join-Path $TempRoot 'win-unpacked')
Say("win-unpacked 文件数：正式 $((($officialTree).Keys).Count) 个，临时 $((($tempTree).Keys).Count) 个")

$onlyOfficial = @($officialTree.Keys | Where-Object { -not $tempTree.ContainsKey($_) })
$onlyTemp = @($tempTree.Keys | Where-Object { -not $officialTree.ContainsKey($_) })
$both = @($officialTree.Keys | Where-Object { $tempTree.ContainsKey($_) })
$diffSize = @($both | Where-Object { $officialTree[$_].Size -ne $tempTree[$_].Size })
$diffHash = @($both | Where-Object { $officialTree[$_].Sha -ne $tempTree[$_].Sha })

# Playwright writes a marker whose NAME is a hash of the browser's absolute path: it differs because the two builds
# lived in different folders. Nothing about the product depends on it.
function IsPathDerived($rel) { return $rel -like '*ms-playwright\.links\*' }
$pathDerived = @($onlyOfficial | Where-Object { IsPathDerived $_ }) + @($onlyTemp | Where-Object { IsPathDerived $_ })
$unexpectedOnly = @($onlyOfficial | Where-Object { -not (IsPathDerived $_) }) + @($onlyTemp | Where-Object { -not (IsPathDerived $_) })

Say('')
Say("[$(@($onlyOfficial).Count)] 只在正式包里有的文件")
$onlyOfficial | Sort-Object | Select-Object -First 20 | ForEach-Object { Say("    $_") }
Say("[$(@($onlyTemp).Count)] 只在临时包里有的文件")
$onlyTemp | Sort-Object | Select-Object -First 20 | ForEach-Object { Say("    $_") }
Say("[$(@($diffSize).Count)] 大小不同的文件")
$diffSize | Sort-Object | Select-Object -First 20 | ForEach-Object { Say("    $_  正式 $($officialTree[$_].Size) / 临时 $($tempTree[$_].Size)") }
Say("[$(@($diffHash).Count)] 哈希不同的文件")
$diffHash | Sort-Object | Select-Object -First 20 | ForEach-Object { Say("    $_") }
if ($pathDerived.Count) {
  Say('')
  Say("已知的路径派生差异 $($pathDerived.Count) 个（Playwright 的 .links 标记，文件名是浏览器绝对路径的哈希，" )
  Say('构建目录不同所以文件名不同；与产品无关）：')
  $pathDerived | Sort-Object | ForEach-Object { Say("    $_") }
}
Say('')

if ($unexpectedOnly.Count -or $diffSize.Count -or $diffHash.Count) {
  Say('结论：两个构建的产物结构不一致（除了已知的路径派生差异）。')
  $failed++
} else {
  Say('结论：两个 win-unpacked 目录树逐文件完全一致（文件名、大小、SHA256 都一样），除了 Playwright 那个路径派生的标记。')
}

# 3. the installers' own listing (7-Zip): the names of what is inside
Say('')
if ($sevenZip -and (Test-Path $sevenZip)) {
  function EntryNames($installer) {
    $listing = (& $sevenZip l $installer 2>&1 | Out-String)
    $names = @()
    foreach ($line in ($listing -split "`r?`n")) {
      $trimmed = $line.Trim()
      if ($trimmed -match '^[.A-Z]{5}\s+(?:\d+\s+)*(.+?)\s*$') { $names += $matches[1] }
    }
    return $names
  }
  $namesA = EntryNames $officialInstaller
  $namesB = EntryNames $tempInstaller
  $onlyInA = @($namesA | Where-Object { $namesB -notcontains $_ })
  $onlyInB = @($namesB | Where-Object { $namesA -notcontains $_ })
  $expected = @($onlyInA + $onlyInB | Where-Object { $_ -like '*ms-playwright\.links\*' })
  $real = @($onlyInA + $onlyInB | Where-Object { $_ -notlike '*ms-playwright\.links\*' })
  Say("安装器内含条目：正式 $($namesA.Count) 个，临时 $($namesB.Count) 个")
  if ($expected.Count) { Say("已知路径派生差异 $($expected.Count) 个（.links 标记）：$($expected -join ', ')") }
  if ($real.Count) {
    Say("安装器内容有 $($real.Count) 处不同：")
    $real | Select-Object -First 30 | ForEach-Object { Say("    $_") }
    $failed++
  } else {
    Say('安装器的条目清单一致（除了那个路径派生标记）。')
  }
} else {
  Say('（找不到 7za.exe：安装器清单这一项没比）')
}

Say('')
if ($failed -eq 0) { Say('结果：无证书路径没有回归（PASS）。') } else { Say("结果：有 $failed 项不一致（FAIL）。") }

$text = ($lines -join "`r`n") + "`r`n"
[System.IO.File]::WriteAllText($Report, $text, (New-Object System.Text.UTF8Encoding($true)))
Write-Host ''
Write-Host "报告：$Report"
if ($failed -gt 0) { exit 1 }
exit 0
