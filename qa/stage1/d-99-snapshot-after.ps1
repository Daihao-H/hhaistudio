#Requires -Version 5.1
<#
.SYNOPSIS
    D 系列的后置快照：把「动完手之后」的世界再记一遍。

.DESCRIPTION
    和 d-00-snapshot.ps1 完全同一套口径，只把 stamp 换成 after。
    两份清单可以逐行比 —— d-99-snapshot-after.ps1 之后接一个「前后比对」，
    就能一眼看出：上游有没有被动过、安装目录多出来什么、注册表多了什么。

    这一步不会改跨脚本状态（动手前「安装目录存不存在」那个事实必须保住）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-99-snapshot-after.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$SnapshotDir = '',
    [string]$UpstreamAppDir = 'D:\HAIStudio\OpenFilm',
    [string]$InstallDir = ''
)
$ErrorActionPreference = 'Stop'

$target = Join-Path $PSScriptRoot 'd-00-snapshot.ps1'
if (-not (Test-Path -LiteralPath $target)) { throw ('找不到 ' + $target) }

& $target -Stamp 'after' -Record $Record -SnapshotDir $SnapshotDir -UpstreamAppDir $UpstreamAppDir -InstallDir $InstallDir -SkipState -Title 'd-99-snapshot-after'
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 0 }
exit ([int]$code)
