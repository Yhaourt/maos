# make-boot-art.ps1: draws maOS's start-up screens for the family console
# (Redmi Note 7, 1080 x 2340), so that from the power button on only maOS shows:
#   - splash-maos.img: the phone's splash partition with its two boot logos
#     (normal, and the "unlocked" one with a padlock) replaced by maOS's logo;
#     the Fastboot rabbit and the error screen are kept (useful when repairing).
#     Built from a backup of the phone's own partition (-Stock).
#   - bootanimation.zip: Android's boot animation, the four dots appearing one
#     by one (the blue one first), then the blue one breathing until maOS starts.
# Same light background as maOS ("Doux", ui/css/brand.css): no black screen.
# Drawn upright for the console held in landscape (maOS's ROTATION_90).
# See docs/CRDROID.md, "Start-up 100 % maOS".
#
#   powershell -ExecutionPolicy Bypass -File tools/boot/make-boot-art.ps1 -Stock root/splash/splash-stock.img -Out root/splash

param(
  [Parameter(Mandatory = $true)][string]$Stock,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem

$W = 1080; $H = 2340
$bg = [Drawing.Color]::FromArgb(0xf4, 0xf5, 0xf8)
$ink = [Drawing.Color]::FromArgb(0x1d, 0x20, 0x28)
$blue = [Drawing.Color]::FromArgb(0x36, 0xb9, 0xe8)
$unit = 6                                   # the logo's 40-unit box -> 240 px
$cx = $W / 2; $cy = $H / 2
# The logo (ui/icon.svg): four dots of radius 6 in a 40 x 40 box, the top one blue.
$dots = @(
  @{ x = 20; y = 8;  c = $blue },
  @{ x = 8;  y = 20; c = $ink },
  @{ x = 32; y = 20; c = $ink },
  @{ x = 20; y = 32; c = $ink }
)

function New-Frame([double[]]$scales) {
  $bmp = New-Object Drawing.Bitmap $W, $H, ([Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear($bg)
  for ($i = 0; $i -lt 4; $i++) {
    $s = $scales[$i]
    if ($s -le 0) { continue }
    $r = 6 * $unit * $s
    # Upright for someone holding the console in landscape: maOS turns the
    # screen to ROTATION_90 (the phone turned a quarter left), so the logo's
    # "up" is the portrait image's right: (dx, dy) -> (-dy, dx).
    $dx = ($dots[$i].x - 20) * $unit
    $dy = ($dots[$i].y - 20) * $unit
    $x = $cx - $dy
    $y = $cy + $dx
    $brush = New-Object Drawing.SolidBrush $dots[$i].c
    $g.FillEllipse($brush, [float]($x - $r), [float]($y - $r), [float](2 * $r), [float](2 * $r))
    $brush.Dispose()
  }
  $g.Dispose()
  return $bmp
}

# Ease out with a soft overshoot (dots pop, then settle).
function Pop([double]$t) {
  if ($t -le 0) { return 0 }
  if ($t -ge 1) { return 1 }
  $c = 1.4
  return 1 + ($c + 1) * [Math]::Pow($t - 1, 3) + $c * [Math]::Pow($t - 1, 2)
}

New-Item -ItemType Directory -Force $Out | Out-Null

# ---------------------------------------------------------------- Splash --
# The splash partition: a "DDPH" header, then BMP images one after the other
# (bottom-up rows, 24 bpp, 1080 x 2340). Only the pixels of images 0 and 3 are
# rewritten, in place: offsets, headers and sizes stay the bootloader's own.
$b = [IO.File]::ReadAllBytes((Resolve-Path $Stock))
if ([Text.Encoding]::ASCII.GetString($b, 0, 4) -ne 'DDPH') { throw 'not a DDPH splash image' }
$offsets = @(); $o = 16384
while ($b[$o] -eq 0x42 -and $b[$o + 1] -eq 0x4D -and $offsets.Count -lt 8) {
  $w = [BitConverter]::ToInt32($b, $o + 18); $h = [BitConverter]::ToInt32($b, $o + 22)
  if ($w -ne $W -or $h -ne $H) { throw "unexpected image size $w x $h at $o" }
  $offsets += $o
  $o += [BitConverter]::ToUInt32($b, $o + 2)
}
if ($offsets.Count -ne 4) { throw "expected 4 images, found $($offsets.Count)" }

$logo = New-Frame @(1, 1, 1, 1)
$logo.Save("$Out\splash-maos.png", [Drawing.Imaging.ImageFormat]::Png)
$rect = New-Object Drawing.Rectangle 0, 0, $W, $H
$data = $logo.LockBits($rect, [Drawing.Imaging.ImageLockMode]::ReadOnly, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
$row = $W * 3
$pixels = New-Object byte[] ($row * $H)
for ($y = 0; $y -lt $H; $y++) {                 # top-down in memory, bottom-up in the BMP
  [Runtime.InteropServices.Marshal]::Copy([IntPtr]($data.Scan0.ToInt64() + $y * $data.Stride), $pixels, ($H - 1 - $y) * $row, $row)
}
$logo.UnlockBits($data); $logo.Dispose()
foreach ($i in 0, 3) {
  $start = $offsets[$i] + [BitConverter]::ToUInt32($b, $offsets[$i] + 10)   # pixel data offset (54)
  [Array]::Copy($pixels, 0, $b, $start, $pixels.Length)
}
[IO.File]::WriteAllBytes("$Out\splash-maos.img", $b)

# ------------------------------------------------------- Boot animation --
# desc.txt: size, 30 frames a second; part0 once (the dots appear), part1 in a
# loop until Android has started (the blue dot breathes). Stored, not
# compressed, as Android requires.
$tmp = "$Out\bootanimation"
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
New-Item -ItemType Directory -Force "$tmp\part0", "$tmp\part1" | Out-Null
Set-Content -Path "$tmp\desc.txt" -Value "$W $H 30`np 1 0 part0`np 0 0 part1" -NoNewline -Encoding ascii

$intro = 36
for ($f = 0; $f -lt $intro; $f++) {
  $s = @(); for ($i = 0; $i -lt 4; $i++) { $s += (Pop (($f - 6 * $i) / 14.0)) }
  $frame = New-Frame $s
  $frame.Save(("$tmp\part0\{0:D3}.png" -f $f), [Drawing.Imaging.ImageFormat]::Png); $frame.Dispose()
}
$loop = 48
for ($f = 0; $f -lt $loop; $f++) {
  $breath = 1 + 0.12 * [Math]::Pow([Math]::Sin([Math]::PI * $f / $loop), 2)
  $frame = New-Frame @($breath, 1, 1, 1)
  $frame.Save(("$tmp\part1\{0:D3}.png" -f $f), [Drawing.Imaging.ImageFormat]::Png); $frame.Dispose()
}
$zipPath = "$Out\bootanimation.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath }
$zip = [IO.Compression.ZipFile]::Open($zipPath, 'Create')
foreach ($file in @("$tmp\desc.txt") + (Get-ChildItem "$tmp\part0", "$tmp\part1" -File | Sort-Object FullName | ForEach-Object FullName)) {
  $entry = $file.Substring($tmp.Length + 1).Replace('\', '/')
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file, $entry, [IO.Compression.CompressionLevel]::NoCompression) | Out-Null
}
$zip.Dispose()
Remove-Item -Recurse -Force $tmp
Write-Host "splash-maos.img, splash-maos.png and bootanimation.zip written in $Out"
