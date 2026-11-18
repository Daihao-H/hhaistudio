$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$q = 'D:\HHAiStudio\qa\stage1'

function Save-Zoom($file, $sx, $sy, $sw, $sh, $scale, $name) {
    $win = [System.Drawing.Bitmap]::new((Join-Path $q $file))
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
    $crop.Dispose(); $big.Dispose(); $win.Dispose()
}

# Explorer list icons: HHAIStudio.exe row and Uninstall HHAIStudio.exe row
Save-Zoom 'evidence-explorer-install.png' 240 418 36 36 12 'evidence-explorer-exeicon-12x.png'
Save-Zoom 'evidence-explorer-install.png' 240 542 36 36 12 'evidence-explorer-uninsticon-12x.png'
