$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$q = 'D:\HHAiStudio\qa\stage1'
$src = Join-Path $q 'evidence-app-window.png'

$win = [System.Drawing.Bitmap]::new($src)

# crop region around the AppMenu brand button (top-left, 26x26 button holding a 15px logo)
$x = 22; $y = 0; $w = 34; $h = 32
$crop = [System.Drawing.Bitmap]::new($w, $h)
$g = [System.Drawing.Graphics]::FromImage($crop)
$g.DrawImage($win, [System.Drawing.Rectangle]::new(0, 0, $w, $h), [System.Drawing.Rectangle]::new($x, $y, $w, $h), [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose()

$scale = 8
$big = [System.Drawing.Bitmap]::new($w * $scale, $h * $scale)
$g2 = [System.Drawing.Graphics]::FromImage($big)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
$g2.DrawImage($crop, [System.Drawing.Rectangle]::new(0, 0, $w * $scale, $h * $scale))
$g2.Dispose()

$out = Join-Path $q 'evidence-inapp-15px-8x.png'
$big.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output ('saved: ' + $out + '  (' + ($w * $scale) + 'x' + ($h * $scale) + ')')

$win.Dispose(); $crop.Dispose(); $big.Dispose()
