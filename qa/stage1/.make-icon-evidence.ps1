$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$q = 'D:\HHAiStudio\qa\stage1'
$src = Join-Path $env:LOCALAPPDATA 'Programs\HHAIStudio\resources\app.asar.unpacked\node_modules\openfilm\studio\ui\dist\assets\brand-logo-BpJz3Ozj.png'

$full = [System.Drawing.Bitmap]::new($src)

# 15x15 : simulate browser <img width=15 height=15> downscale
$small = [System.Drawing.Bitmap]::new(15, 15)
$g = [System.Drawing.Graphics]::FromImage($small)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($full, [System.Drawing.Rectangle]::new(0, 0, 15, 15))
$g.Dispose()

# 8x nearest-neighbour magnify -> 120x120
$big = [System.Drawing.Bitmap]::new(120, 120)
$g2 = [System.Drawing.Graphics]::FromImage($big)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
$g2.DrawImage($small, [System.Drawing.Rectangle]::new(0, 0, 120, 120))
$g2.Dispose()

$out = Join-Path $q 'evidence-brandlogo-15px-8x.png'
$big.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)

$white = 0
$black = 0
for ($y = 0; $y -lt 15; $y++) {
    for ($x = 0; $x -lt 15; $x++) {
        $c = $small.GetPixel($x, $y)
        $sum = $c.R + $c.G + $c.B
        if ($sum -ge 600) { $white++ } elseif ($sum -le 30) { $black++ }
    }
}

Write-Output ('saved: ' + $out)
Write-Output ('15px foreground(white wave) pixels = ' + $white + ' / 225 (' + [Math]::Round(100.0 * $white / 225, 1) + '%)  pure-black plate pixels = ' + $black)

$full.Dispose(); $small.Dispose(); $big.Dispose()
