param([string]$Target, [string]$Out)
$ErrorActionPreference = 'Stop'

# 目录聚合指纹：把 (path|bytes|mtimeUtcTicks|sha256) 排序后整体取 sha256
# 只落一行摘要到 $Out，避免把大清单写进 stdout 管道
function Get-Agg([string]$T) {
    $items = New-Object System.Collections.Generic.List[string]
    foreach ($f in (Get-ChildItem -LiteralPath $T -Recurse -File -Force -ErrorAction SilentlyContinue)) {
        $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
        [void]$items.Add($f.FullName.ToLowerInvariant() + '|' + $f.Length + '|' + $f.LastWriteTimeUtc.Ticks + '|' + $h)
    }
    $arr = $items.ToArray()
    [Array]::Sort($arr)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]::Join("`n", $arr))
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $agg = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '')
    return @{ files = $arr.Length; agg = $agg; listbytes = $bytes.Length }
}

$sw = [Diagnostics.Stopwatch]::StartNew()
$r = Get-Agg $Target
$sw.Stop()
$res = 'target=' + $Target + "`n" +
       'files=' + [string]$r.files + "`n" +
       'agg=' + [string]$r.agg + "`n" +
       'listbytes=' + [string]$r.listbytes + "`n" +
       'seconds=' + [string][Math]::Round($sw.Elapsed.TotalSeconds, 2) + "`n"
[System.IO.File]::WriteAllText($Out, $res, (New-Object System.Text.UTF8Encoding($false)))
Write-Output ('agg files=' + [string]$r.files + ' agg=' + [string]$r.agg)
