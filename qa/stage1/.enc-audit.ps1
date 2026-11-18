$ErrorActionPreference = 'Stop'
# 逐字节校验：.ps1 必须 UTF-8 with BOM + 纯 LF；记录文件 UTF-8 无 BOM + 纯 LF；.cmd CRLF；.md 无 BOM + LF
function Test-Enc([string]$Path, [string]$Kind) {
    if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ File = $Path; Kind = $Kind; Exists = $false; BOM = $null; CRLF = $null; BareLF = $null; Verdict = 'MISSING' } }
    $bytes = [System.IO.File]::ReadAllBytes($Path)
    $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $crlf = 0; $bareLf = 0; $cr = 0
    for ($i = 0; $i -lt $bytes.Length; $i++) {
        if ($bytes[$i] -eq 0x0D) { $cr++; if ($i + 1 -lt $bytes.Length -and $bytes[$i+1] -eq 0x0A) { $crlf++ } }
        elseif ($bytes[$i] -eq 0x0A) { $bareLf++ }
    }
    $verdict = 'OK'
    switch ($Kind) {
        'ps1-bom-lf' { if (-not $hasBom) { $verdict = 'BAD:no-BOM' }; if ($crlf -gt 0) { $verdict = 'BAD:CRLF' }; if ($verdict -eq 'OK' -and $cr -gt 0) { $verdict = 'BAD:bare-CR' } }
        'txt-nobom-lf' { if ($hasBom) { $verdict = 'BAD:BOM' }; if ($crlf -gt 0) { $verdict = 'BAD:CRLF' }; if ($verdict -eq 'OK' -and $cr -gt 0) { $verdict = 'BAD:bare-CR' } }
        'cmd-crlf' { if ($crlf -eq 0) { $verdict = 'BAD:no-CRLF' }; if ($bareLf -gt 0) { $verdict = 'BAD:bare-LF' }; if ($verdict -eq 'OK' -and $hasBom) { $verdict = 'WARN:BOM' } }
        'md-nobom-lf' { if ($hasBom) { $verdict = 'BAD:BOM' }; if ($crlf -gt 0) { $verdict = 'BAD:CRLF' }; if ($verdict -eq 'OK' -and $cr -gt 0) { $verdict = 'BAD:bare-CR' } }
        'mjs-nobom-lf' { if ($hasBom) { $verdict = 'BAD:BOM' }; if ($crlf -gt 0) { $verdict = 'BAD:CRLF' }; if ($verdict -eq 'OK' -and $cr -gt 0) { $verdict = 'BAD:bare-CR' } }
    }
    return [pscustomobject]@{ File = $Path; Kind = $Kind; Exists = $true; BOM = $hasBom; CRLF = $crlf; BareLF = $bareLf; Verdict = $verdict }
}

$rows = New-Object System.Collections.Generic.List[object]
foreach ($f in (Get-ChildItem 'D:\HHAiStudio\qa' -Recurse -Filter *.ps1 -File)) { [void]$rows.Add((Test-Enc $f.FullName 'ps1-bom-lf')) }
foreach ($f in (Get-ChildItem 'D:\HHAiStudio\qa\stage1' -Filter '.last-run-*.txt' -File)) { [void]$rows.Add((Test-Enc $f.FullName 'txt-nobom-lf')) }
foreach ($f in (Get-ChildItem 'D:\HHAiStudio\qa\stage1' -Filter '*.json' -File -ErrorAction SilentlyContinue)) { [void]$rows.Add((Test-Enc $f.FullName 'txt-nobom-lf')) }
foreach ($f in (Get-ChildItem 'D:\HHAiStudio\apps\desktop\diagnostics' -File)) {
    if ($f.Extension -eq '.cmd') { [void]$rows.Add((Test-Enc $f.FullName 'cmd-crlf')) }
    elseif ($f.Extension -eq '.md') { [void]$rows.Add((Test-Enc $f.FullName 'md-nobom-lf')) }
    elseif ($f.Extension -eq '.mjs') { [void]$rows.Add((Test-Enc $f.FullName 'mjs-nobom-lf')) }
}
$rows | Sort-Object Verdict, File | Format-Table -AutoSize -Wrap
$bad = @($rows | Where-Object { $_.Verdict -notlike 'OK*' })
Write-Output ('总计 ' + $rows.Count + ' 个文件，不合规 ' + $bad.Count + ' 个')
foreach ($b in $bad) { Write-Output ('  不合规: ' + $b.Verdict + '  ' + $b.File) }
