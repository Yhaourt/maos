# pack-app.ps1: make a custom app package (<id>.mapp, see docs/PACKAGES.md)
# for this console: a web app (the home server's, a site...) with its name,
# colours and drawing, that maOS opens by itself once it is in its apps
# folder. Then copy it to the console with tools/push.ps1.
#
#   powershell -ExecutionPolicy Bypass -File tools/pack-app.ps1 -Name "Elon" -Url "http://192.168.1.36:8080/console/"
#   powershell -ExecutionPolicy Bypass -File tools/pack-app.ps1 -Name "Météo" -Url "https://..." -Colors "#6aa8ff,#2f5fd0" -Icon globe
#   powershell -ExecutionPolicy Bypass -File tools/pack-app.ps1 -Name "Photos" -Url "http://..." -Icon art/photos.svg -Cover art/photos.png
#
# -Icon: a drawing of maOS (smile, globe), or your own picture (.svg or .png,
#        drawn white on the tile's colours looks best); default: the first
#        letter of the name.
# -Cover: a picture over the whole tile instead (like a game's box art).
# Packages are written to packages/ (git-ignored), next to the games' ones.

param(
  [Parameter(Mandatory = $true)][string]$Name,   # shown on the home
  [Parameter(Mandatory = $true)][string]$Url,    # http:// or https://
  [string]$Id,                                   # lowercase, a-z 0-9 -; default: from the name
  [string]$Colors = '#8fa3bf,#5b6f8f',           # the tile's two colours
  [string]$Icon,
  [string]$Cover
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'packages'
New-Item -ItemType Directory -Force $out | Out-Null
Add-Type -AssemblyName System.IO.Compression

if ($Url -notmatch '^https?://') { throw "-Url must start with http:// or https:// (got '$Url')" }
if (-not $Id) {
  $plain = $Name.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', ''   # "Météo" -> "Meteo"
  $Id = ($plain.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
}
if ($Id -notmatch '^[a-z0-9-]{1,64}$') { throw "-Id must be lowercase letters, digits and dashes (got '$Id')" }
$pair = @($Colors -split ',' | ForEach-Object { $_.Trim() })
if ($pair.Count -ne 2 -or ($pair | Where-Object { $_ -notmatch '^#[0-9a-fA-F]{6}$' })) { throw '-Colors must be two colours like "#ff8a8a,#ff5d73"' }

$info = [ordered]@{ format = 1; id = $Id; name = $Name; url = $Url; colors = $pair }
$files = @{}
if ($Icon) {
  if ($Icon -in 'smile', 'globe') { $info.icon = $Icon }
  elseif (Test-Path -LiteralPath $Icon) {
    $ext = [IO.Path]::GetExtension($Icon).ToLower()
    if ($ext -notin '.svg', '.png') { throw '-Icon must be smile, globe, or a .svg / .png picture' }
    $files["icon$ext"] = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Icon))
  } else { throw "-Icon not found: $Icon" }
}
if ($Cover) {
  if ([IO.Path]::GetExtension($Cover).ToLower() -ne '.png') { throw '-Cover must be a .png picture' }
  $files['cover.png'] = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Cover))
}

$dest = Join-Path $out "$Id.mapp"
if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest }
$fs = [IO.File]::Open($dest, 'CreateNew')
$zip = New-Object IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create)
function Add-Entry($entry, [byte[]]$data) {
  $s = $zip.CreateEntry($entry).Open(); $s.Write($data, 0, $data.Length); $s.Dispose()
}
try {
  Add-Entry 'app.json' ([Text.UTF8Encoding]::new($false).GetBytes(($info | ConvertTo-Json -Compress)))
  foreach ($k in $files.Keys) { Add-Entry $k $files[$k] }
} finally {
  $zip.Dispose(); $fs.Dispose()
}
Write-Host "  $Name -> packages/$Id.mapp" -ForegroundColor Green
