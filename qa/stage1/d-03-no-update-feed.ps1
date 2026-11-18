#Requires -Version 5.1
<#
.SYNOPSIS
    D5：没有别处的更新源，update.json 没被改写，响应体不漏上游。

.DESCRIPTION
    判三件事：
      1. 安装目录里没有任何 *.yml（yml 指向的下载页就是「别处的更新源」）；
      2. ~\.hhai-studio\update.json 与动手前的快照逐字节一致（没被改写）；
      3. Studio 的 /api/desktop 响应体里不出现上游的名字。

    依赖 d-00 的快照、d-01 留下的运行实例与 key。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\d-03-no-update-feed.ps1
#>
[CmdletBinding()]
param(
    [string]$Record = '',
    [string]$SnapshotDir = '',
    [string]$Stamp = 'before',
    [string]$InstallDir = '',
    [int]$StudioPort = 0
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\d-lib.ps1"

if ($Record -eq '') { $Record = Join-Path $PSScriptRoot 'd-record.txt' }
[void](Set-DRecord $Record)
$snapDir = Get-DSnapshotDir $SnapshotDir
if ($InstallDir -eq '') { $InstallDir = Get-DDefaultInstallDir }
$studioHome = Join-Path $env:USERPROFILE '.hhai-studio'
$state = Get-DState
if ($StudioPort -le 0) {
    if ($state -and $state.ContainsKey('studioPort')) { $StudioPort = [int]$state.studioPort } else { $StudioPort = 4748 }
}

try {
    # ---- 1. 安装目录里没有 yml
    Add-DText '── 安装目录里有没有 yml（别处的更新源）──'
    $yml = @(Get-ChildItem -LiteralPath $InstallDir -Filter '*.yml' -File -ErrorAction SilentlyContinue)
    Add-DText ('  安装目录 yml 文件数 = ' + $yml.Count)
    if ($yml.Count -eq 0) { Add-DPass '安装目录没有任何 yml（没有指向别处的更新源）' }
    else {
        foreach ($y in $yml) { Add-DText ('    ' + $y.FullName) }
        Add-DFail ('安装目录里有 ' + $yml.Count + ' 个 yml')
    }

    # ---- 2. update.json 没被改写
    Add-DText ''
    Add-DText '── update.json 有没有被改写 ──'
    $uj = Join-Path $studioHome 'update.json'
    if (Test-Path -LiteralPath $uj) {
        $i = Get-Item -LiteralPath $uj
        Add-DText ('  ~\.hhai-studio\update.json mtime=' + $i.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') + ' size=' + $i.Length)
        $snapFile = Join-Path $snapDir ('d-hhai-home-' + $Stamp + '.tsv')
        if (-not (Test-Path -LiteralPath $snapFile)) {
            Add-DSkip '没有动手前的 home 快照，跳过 update.json 比对'
        } else {
            $lines = @(Get-DSnapshotLines $snapFile)
            $hit = @($lines | Where-Object { $_.StartsWith($uj + "`t") })
            if ($hit.Count -eq 0) {
                Add-DSkip '动手前的快照里没有 update.json 这一条（那时它还不存在）'
            } else {
                Add-DText ('  动手前快照: ' + $hit[0])
                $nowLine = ("{0}`t{1}`t{2}`t{3}" -f $uj, $i.Length, $i.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff'), (Get-FileHash -LiteralPath $uj -Algorithm SHA256).Hash)
                if ($hit[0] -eq $nowLine) { Add-DPass 'update.json 与动手前快照逐字节一致（没有被改写）' }
                else { Add-DFail 'update.json 与动手前快照不一致（被改写了）' }
            }
        }
    } else {
        Add-DText '  update.json 不存在'
        Add-DSkip '没有 update.json 可比'
    }

    # ---- 3. 响应体不漏上游
    Add-DText ''
    Add-DText '── /api/desktop 响应体复查 ──'
    $key = Get-DStudioKey $studioHome
    if ($key -eq '') {
        Add-DSkip '拿不到 key（应用没在跑或运行锁缺 key），实机判定未执行'
    } else {
        try {
            $r = Invoke-WebRequest -Uri ('http://127.0.0.1:' + $StudioPort + '/api/desktop') -Headers @{ 'x-studio-key' = $key } -TimeoutSec 10 -UseBasicParsing
            Add-DText ('  HTTP ' + [string]$r.StatusCode)
            $body = [string]$r.Content
            Add-DText ('  body=' + $body)
            if ($body -match 'openfilm') { Add-DFail '响应体里出现了 openfilm' }
            else { Add-DPass '响应体不含 openfilm' }
        } catch {
            Add-DFail ('/api/desktop 请求失败 : ' + [string]$_.Exception.Message)
        }
        try {
            $r2 = Invoke-WebRequest -Uri ('http://127.0.0.1:' + $StudioPort + '/api/health') -Headers @{ 'x-studio-key' = $key } -TimeoutSec 10 -UseBasicParsing
            Add-DText ('  /api/health body=' + [string]$r2.Content)
            Add-DText '  （说明：/api/health 的 product 是内部标识，不是用户可见文案；白标化口径看的是用户可见文案与 /api/desktop）'
        } catch {
            Add-DWarn ('/api/health 请求失败 : ' + [string]$_.Exception.Message)
        }
    }
} catch {
    Add-DFail ('脚本异常中断 : ' + [string]$_.Exception.Message)
    Add-DText ('   位置 : ' + [string]$_.InvocationInfo.PositionMessage)
} finally {
    Save-DSection 'd-03-no-update-feed  ·  D5'
}

exit ([int](Get-DExitCode))
