$studioHome = Join-Path $env:USERPROFILE '.hhai-studio'
$sw=[Diagnostics.Stopwatch]::StartNew()
$lines = New-Object System.Collections.Generic.List[string]
foreach ($f in (Get-ChildItem $studioHome -Recurse -File -Force -ErrorAction SilentlyContinue)) {
    [void]$lines.Add($f.FullName + '|' + $f.Length + '|' + $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss.fff') + '|' + (Get-FileHash $f.FullName -Algorithm SHA256).Hash)
}
$sw.Stop()
Write-Host ('enumerate+hash: ' + $lines.Count + ' files in ' + [Math]::Round($sw.Elapsed.TotalSeconds,2) + 's  WS=' + [Math]::Round((Get-Process -Id $PID).WorkingSet64/1MB,1) + 'MB')
$sorted = @($lines | Sort-Object)
$sw2=[Diagnostics.Stopwatch]::StartNew()
$bytes = [System.Text.Encoding]::UTF8.GetBytes(($sorted -join "`n"))
$sw2.Stop()
Write-Host ('join+bytes: ' + $bytes.Length + ' bytes in ' + [Math]::Round($sw2.Elapsed.TotalSeconds,2) + 's  WS=' + [Math]::Round((Get-Process -Id $PID).WorkingSet64/1MB,1) + 'MB')