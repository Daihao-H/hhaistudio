$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$q = 'D:\HHAiStudio\qa\stage1'
$win = [System.Drawing.Bitmap]::new((Join-Path $q 'evidence-desktop.png'))

function Save-Crop($sx, $sy, $sw, $sh, $scale, $name) {
    $crop = [System.Drawing.Bitmap]::new($sw, $sh)
    $g = [System.Drawing.Graphics]::FromImage($crop)
    $g.DrawImage($win, [System.Drawing.Rectangle]::new(0, 0, $sw, $sh), [System.Drawing.Rectangle]::new($sx, $sy, $sw, $sh), [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $big = [System.Drawing.Bitmap]::new($sw * $scale, $sh * $scale)
    $g2 = [System.Drawing.Graphics]::FromImage($big)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g2.DrawImage($crop, [System.Drawing.Rectangle]::new(0, 0, $sw * $scale, $sh * $scale))
    $g2.Dispose()
    $p = Join-Path $q $name
    $big.Save($p, [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Output ('saved: ' + $p + '  src(' + $sx + ',' + $sy + ') ' + $sw + 'x' + $sh + ' @' + $scale + 'x')
    $crop.Dispose(); $big.Dispose()
}

Save-Crop 3620 1392 190 48 6 'evidence-taskbar-r1-zoom.png'

$win.Dispose()
