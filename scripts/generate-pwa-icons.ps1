# Derives the application logo and PWA icons from the owner-supplied logo
# (public/branding/phoenix-neumed-logo-source.png). The artwork is only cropped to its content,
# scaled and centred on white; it is never redrawn. Windows PowerShell + System.Drawing only.
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent
$src = [Drawing.Bitmap]::new((Join-Path $root 'public/branding/phoenix-neumed-logo-source.png'))
# Bounding box of every pixel that is not (near) white or transparent.
$rect = [Drawing.Rectangle]::new(0, 0, $src.Width, $src.Height)
$data = $src.LockBits($rect, 'ReadOnly', 'Format32bppArgb')
$bytes = New-Object byte[] ($data.Stride * $src.Height)
[Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
$src.UnlockBits($data)
$minX = $src.Width; $minY = $src.Height; $maxX = 0; $maxY = 0
for ($y = 0; $y -lt $src.Height; $y++) {
  for ($x = 0; $x -lt $src.Width; $x++) {
    $i = $y * $data.Stride + $x * 4
    if ($bytes[$i + 3] -gt 40 -and ($bytes[$i] -lt 235 -or $bytes[$i + 1] -lt 235 -or $bytes[$i + 2] -lt 235)) {
      if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
$crop = [Drawing.Rectangle]::new($minX, $minY, $maxX - $minX + 1, $maxY - $minY + 1)
"content box: $crop"
function New-Canvas($w, $h) {
  $b = [Drawing.Bitmap]::new($w, $h, 'Format32bppArgb'); $g = [Drawing.Graphics]::FromImage($b)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.SmoothingMode = 'HighQuality'; $g.PixelOffsetMode = 'HighQuality'
  return @($b, $g)
}
function Save-Fit($path, $w, $h, $fraction, $background) {
  $b, $g = New-Canvas $w $h
  if ($background) { $g.Clear([Drawing.Color]::White) } else { $g.Clear([Drawing.Color]::Transparent) }
  $scale = [Math]::Min($w * $fraction / $crop.Width, $h * $fraction / $crop.Height)
  $dw = $crop.Width * $scale; $dh = $crop.Height * $scale
  $dest = [Drawing.RectangleF]::new(($w - $dw) / 2, ($h - $dh) / 2, $dw, $dh)
  $g.DrawImage($src, $dest, [Drawing.RectangleF]::new($crop.X, $crop.Y, $crop.Width, $crop.Height), 'Pixel')
  $g.Dispose(); $b.Save((Join-Path $root $path), [Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
}
# Display logo for the header and footer (content only, aspect ratio kept).
$h = 360; $w = [int][Math]::Round($h * $crop.Width / $crop.Height)
Save-Fit 'public/branding/phoenix-neumed-logo.png' $w $h 1.0 $false
foreach ($s in 192, 512) {
  Save-Fit "public/icons/icon-$s.png" $s $s 0.84 $true          # standard: small margin
  Save-Fit "public/icons/icon-maskable-$s.png" $s $s 0.60 $true # maskable: inside the safe zone
}
$src.Dispose()
