# build.ps1: builds the PC app "maOS Serveur" (dist/maOS-Serveur.exe).
#
#   powershell -ExecutionPolicy Bypass -File tools/server-app/build.ps1
#
# Nothing to install: the C# compiler that comes with Windows (.NET Framework
# 4.8) is enough. The server's files (server/maos-server.py, install.sh) are
# put inside the app, which installs and updates the server with them.

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path (Split-Path $here -Parent) -Parent
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "C# compiler not found: $csc (.NET Framework 4.8)" }

$out = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $out | Out-Null
$exe = Join-Path $out 'maOS-Serveur.exe'

# Its icon: maOS's (android/res/drawable/ic_launcher.xml), a soft rounded
# square with the logo, drawn here at each size an .ico holds.
Add-Type -AssemblyName System.Drawing
$ico = Join-Path $env:TEMP 'maos-serveur.ico'
$pngs = foreach ($size in 256, 64, 48, 32, 16) {
  $bmp = New-Object Drawing.Bitmap $size, $size
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $u = $size / 108.0
  $path = New-Object Drawing.Drawing2D.GraphicsPath
  $d = 48 * $u
  $path.AddArc(6 * $u, 6 * $u, $d, $d, 180, 90); $path.AddArc((102 - 48) * $u, 6 * $u, $d, $d, 270, 90)
  $path.AddArc((102 - 48) * $u, (102 - 48) * $u, $d, $d, 0, 90); $path.AddArc(6 * $u, (102 - 48) * $u, $d, $d, 90, 90)
  $path.CloseFigure()
  $g.FillPath((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(246, 247, 251))), $path)
  $dots = @(@(54, 37.2, 54, 185, 232), @(37.2, 54, 29, 32, 40), @(70.8, 54, 29, 32, 40), @(54, 70.8, 29, 32, 40))
  foreach ($c in $dots) {
    $g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb($c[2], $c[3], $c[4]))), ($c[0] - 8.4) * $u, ($c[1] - 8.4) * $u, 16.8 * $u, 16.8 * $u)
  }
  $g.Dispose()
  $ms = New-Object IO.MemoryStream
  $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  , @($size, $ms.ToArray())
}
$w = New-Object IO.BinaryWriter ([IO.File]::Create($ico))
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$pngs.Count)
$offset = 6 + 16 * $pngs.Count
foreach ($p in $pngs) {
  $s = if ($p[0] -ge 256) { 0 } else { $p[0] }
  $w.Write([byte]$s); $w.Write([byte]$s); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$p[1].Length); $w.Write([uint32]$offset)
  $offset += $p[1].Length
}
foreach ($p in $pngs) { $w.Write($p[1]) }
$w.Close()

& $csc /nologo /target:winexe /optimize+ "/out:$exe" "/win32icon:$ico" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll `
  "/resource:$root\server\maos-server.py,maos-server.py" `
  "/resource:$root\server\install.sh,install.sh" `
  "/resource:$root\server\admin.html,admin.html" `
  "$here\MaosServer.cs"
if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
Write-Host "Built $exe"
