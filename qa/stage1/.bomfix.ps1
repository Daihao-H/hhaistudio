param([string[]]$Files)
$ErrorActionPreference = 'Stop'
$bom = [byte[]](0xEF, 0xBB, 0xBF)
$enc = New-Object System.Text.UTF8Encoding($false)
$n = 0
foreach ($p in $Files) {
    if (-not (Test-Path -LiteralPath $p)) { continue }
    $bytes = [System.IO.File]::ReadAllBytes($p)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { continue }
    $text = [System.Text.Encoding]::UTF8.GetString($bytes)
    $body = $enc.GetBytes($text)
    $all = New-Object byte[] ($bom.Length + $body.Length)
    [Array]::Copy($bom, 0, $all, 0, $bom.Length)
    [Array]::Copy($body, 0, $all, $bom.Length, $body.Length)
    [System.IO.File]::WriteAllBytes($p, $all)
    $n++
}
Write-Output ('bom fixed: ' + [string]$n)
