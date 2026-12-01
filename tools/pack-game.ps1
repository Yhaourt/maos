# pack-game.ps1: turn a game file into a maOS game package (<id>.mgame, see
# docs/PACKAGES.md): the game, its info and its pictures in one file
# that maOS opens by itself once it is in its games folder.
#
#   powershell -ExecutionPolicy Bypass -File tools/pack-game.ps1 -Rom roms/zelda.nes
#   powershell -ExecutionPolicy Bypass -File tools/pack-game.ps1 -Rom "C:\...\Sonic.zip" -Id sonic
#   powershell -ExecutionPolicy Bypass -File tools/pack-game.ps1 -Rom roms/pacman.nes -Title "Pac-Man (USA)"
#
# How it finds what it puts in:
#   1. The game is recognised by its checksum (CRC32) in the libretro
#      database's No-Intro list, which gives its exact title.
#   2. Its year and number of players come from the same database
#   3. Its box art, title screen and a screenshot come from libretro-thumbnails
#      (the pictures RetroArch shows), by that exact title.
# Not recognised (a hack, a homebrew): give -Title (the exact No-Intro title
# for the pictures) and/or -Name. A picture of your own wins: -Cover, or
# art/<id>.png.
#
# The database files are downloaded once into tools/cache/ (git-ignored);
# packages are written to packages/ (git-ignored). Copy them to the console with
# tools/push.ps1.

param(
  [Parameter(Mandatory = $true)][string]$Rom,   # a game file (.nes .gb .gbc .gba .sfc .smc .md .gen .bin .sms .gg .nds) or a zip holding one
  [string]$Id,                                  # the game's id (lowercase, a-z 0-9 -); default: from the file name
  [string]$Name,                                # the name shown in maOS; default: the database title, cleaned up
  [string]$Title,                               # exact No-Intro title, when the checksum is not recognised
  [string]$Cover                                # a picture of your own for the box art
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path $PSScriptRoot -Parent
$cache = Join-Path $PSScriptRoot 'cache'
$out = Join-Path $root 'packages'
New-Item -ItemType Directory -Force $cache, $out | Out-Null
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }

# ------------------------------------------------------------- Platforms ----
# Extension -> maOS platform, libretro database name, thumbnails repository.
$platforms = @{
  '.nes' = @('nes', 'Nintendo - Nintendo Entertainment System')
  '.gb'  = @('gb', 'Nintendo - Game Boy')
  '.gbc' = @('gbc', 'Nintendo - Game Boy Color')
  '.gba' = @('gba', 'Nintendo - Game Boy Advance')
  '.sfc' = @('snes', 'Nintendo - Super Nintendo Entertainment System')
  '.smc' = @('snes', 'Nintendo - Super Nintendo Entertainment System')
  '.md'  = @('md', 'Sega - Mega Drive - Genesis')
  '.gen' = @('md', 'Sega - Mega Drive - Genesis')
  '.bin' = @('md', 'Sega - Mega Drive - Genesis')
  '.sms' = @('sms', 'Sega - Master System - Mark III')
  '.gg'  = @('gg', 'Sega - Game Gear')
  '.nds' = @('nds', 'Nintendo - Nintendo DS')
}

# --------------------------------------------------------------- The game ----
if (-not (Test-Path -LiteralPath $Rom)) { throw "Not found: $Rom" }
$romName = Split-Path $Rom -Leaf
if ([System.IO.Path]::GetExtension($romName).ToLower() -eq '.zip') {
  $zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Rom))
  try {
    $entry = @($zip.Entries | Where-Object { $platforms.ContainsKey([System.IO.Path]::GetExtension($_.Name).ToLower()) })
    if ($entry.Count -ne 1) { throw "The zip must hold exactly one game file (found $($entry.Count))" }
    $romName = $entry[0].Name
    $ms = New-Object System.IO.MemoryStream
    $s = $entry[0].Open(); $s.CopyTo($ms); $s.Dispose()
    $bytes = $ms.ToArray()
  } finally { $zip.Dispose() }
} else {
  $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Rom))
}
$ext = [System.IO.Path]::GetExtension($romName).ToLower()
if (-not $platforms.ContainsKey($ext)) { throw "Unknown game type: $ext" }
$platform, $system = $platforms[$ext]
$thumbRepo = $system -replace ' ', '_'
if ($ext -in '.gen', '.bin') { $ext = '.md' }

if (-not $Id) { $Id = ([System.IO.Path]::GetFileNameWithoutExtension($romName).ToLower() -replace '[^a-z0-9]+', '-').Trim('-') }
if ($Id -notmatch '^[a-z0-9-]+$') { throw "-Id must be lowercase letters, digits and dashes (got '$Id')" }

# ----------------------------------------------------------------- CRC32 ----
Add-Type -TypeDefinition @'
public static class MaosCrc {
  static readonly uint[] T = Make();
  static uint[] Make() {
    var t = new uint[256];
    for (uint i = 0; i < 256; i++) { uint c = i; for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1; t[i] = c; }
    return t;
  }
  public static string Of(byte[] d, int start) {
    uint c = 0xFFFFFFFFu;
    for (int i = start; i < d.Length; i++) c = T[(c ^ d[i]) & 0xFF] ^ (c >> 8);
    return (c ^ 0xFFFFFFFFu).ToString("X8");
  }
}
'@
function Get-Crc([byte[]]$data, [int]$start) {
  return [MaosCrc]::Of($data, $start)
}
$crcs = @(Get-Crc $bytes 0)
# A NES file starts with a 16-byte header the database may leave out.
if ($ext -eq '.nes' -and $bytes.Length -gt 16 -and $bytes[0] -eq 0x4E -and $bytes[1] -eq 0x45 -and $bytes[2] -eq 0x53) { $crcs += Get-Crc $bytes 16 }
# A Super Nintendo dump may carry a 512-byte copier header the database leaves out.
if ($platform -eq 'snes' -and $bytes.Length % 1024 -eq 512) { $crcs += Get-Crc $bytes 512 }

# -------------------------------------------------------------- Database ----
function Get-Dat($kind) {
  $file = Join-Path $cache ("$kind - $system.dat")
  if (-not (Test-Path -LiteralPath $file)) {
    $url = 'https://raw.githubusercontent.com/libretro/libretro-database/master/metadat/' + $kind + '/' + [uri]::EscapeDataString("$system.dat")
    Step "Downloading the database: $kind ($system)"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file
  }
  return [System.IO.File]::ReadAllText($file)
}
# The block "game ( ... )" holding one of our checksums.
function Find-Block($text) {
  foreach ($crc in $crcs) {
    $at = $text.IndexOf("crc $crc", [StringComparison]::OrdinalIgnoreCase)
    if ($at -lt 0) { continue }
    $start = $text.LastIndexOf('game (', $at)
    return $text.Substring($start, $at - $start)
  }
  return $null
}
# Else the blocks of the same game in its other versions (the info lists
# often know only the US one): same title, any region.
function Find-ByTitle($text) {
  $blocks = @()
  if (-not $script:baseTitle) { return $blocks }
  $at = 0
  while (($at = $text.IndexOf('"' + $script:baseTitle + ' (', $at, [StringComparison]::OrdinalIgnoreCase)) -ge 0) {
    $start = $text.LastIndexOf('game (', $at)
    $end = $text.IndexOf("`n)", $at)
    if ($end -lt 0) { $end = $text.Length }
    $blocks += $text.Substring($start, $end - $start)
    $at = $end
  }
  return $blocks
}
function Get-Field($block, $field) {
  if (-not $block) { return $null }
  $m = [regex]::Match($block, '(?m)^\s*' + $field + '\s+(?:"([^"]*)"|(\S+))')
  if (-not $m.Success) { return $null }
  if ($m.Groups[1].Success) { return $m.Groups[1].Value } else { return $m.Groups[2].Value }
}
function Get-Info($kind, $field) {
  $text = Get-Dat $kind
  $v = Get-Field (Find-Block $text) $field
  if ($v) { return $v }
  foreach ($b in (Find-ByTitle $text)) { $v = Get-Field $b $field; if ($v) { return $v } }
  return $null
}

Step "Looking for the game (CRC32 $($crcs -join ' / '))"
$block = Find-Block (Get-Dat 'no-intro')
$dbTitle = Get-Field $block 'name'
if ($dbTitle) { Write-Host "  recognised: $dbTitle" -ForegroundColor Green }
elseif ($Title) { $dbTitle = $Title; Write-Host "  not recognised; using -Title: $Title" -ForegroundColor Yellow }
else { Write-Host '  not recognised (give -Title for the pictures, -Name for the name)' -ForegroundColor Yellow }
$baseTitle = if ($dbTitle) { ($dbTitle -replace '\s*\([^)]*\)', '' -replace '\s*\[[^\]]*\]', '').Trim() } else { $null }

# What maOS shows: the name, the console, the year and the number of players.
$info = [ordered]@{ format = 1; id = $Id; name = $null; platform = $platform; rom = "$Id$ext" }
if ($dbTitle) {
  $year = Get-Info 'releaseyear' 'releaseyear'
  $users = Get-Info 'maxusers' 'users'
  if ($year) { $info.year = $year }
  if ($users) { $info.players = if ([int]$users -gt 1) { "1 à $users" } else { '1' } }
}
# The name: given, else the database title without its "(World)" / "(Rev 1)" tags.
if ($Name) { $info.name = $Name }
elseif ($baseTitle) {
  $info.name = $baseTitle -replace '^(.+), (The|A|An)$', '$2 $1'   # "Legend of Zelda, The" -> "The Legend of Zelda"
}
else { $info.name = (Get-Culture).TextInfo.ToTitleCase(($Id -replace '-', ' ')) }

# -------------------------------------------------------------- Pictures ----
$pictures = @{}
function Get-Thumb($folder) {
  if (-not $dbTitle) { return $null }
  $file = ($dbTitle -replace '[&*/:`<>?\\|"]', '_') + '.png'   # libretro-thumbnails' rule for names
  $url = "https://raw.githubusercontent.com/libretro-thumbnails/$thumbRepo/master/$folder/" + [uri]::EscapeDataString($file)
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri $url
    return $r.Content
  } catch { return $null }
}
$own = if ($Cover) { $Cover } else { Join-Path $root "art/$Id.png" }
if (Test-Path -LiteralPath $own) {
  $pictures['cover.png'] = [System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $own))
  Write-Host "  box art: your own ($own)" -ForegroundColor Green
}
foreach ($p in @(@('cover.png', 'Named_Boxarts', 'box art'), @('title.png', 'Named_Titles', 'title screen'), @('snap.png', 'Named_Snaps', 'screenshot'))) {
  if ($pictures.ContainsKey($p[0])) { continue }
  Step "Downloading the $($p[2])"
  $png = Get-Thumb $p[1]
  if ($png) { $pictures[$p[0]] = [byte[]]$png; Write-Host "  $($p[2]): found" -ForegroundColor Green }
  else { Write-Host "  $($p[2]): none" -ForegroundColor DarkYellow }
}
# No box art: the title screen stands in for it (maOS shows it whole).
if (-not $pictures.ContainsKey('cover.png') -and $pictures.ContainsKey('title.png')) { $pictures['cover.png'] = $pictures['title.png'] }

# --------------------------------------------------------------- Package ----
$dest = Join-Path $out "$Id.mgame"
if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest }
$fs = [System.IO.File]::Open($dest, 'CreateNew')
$zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
function Add-Entry($name, [byte[]]$data) {
  $e = $zip.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
  $s = $e.Open(); $s.Write($data, 0, $data.Length); $s.Dispose()
}
try {
  $json = ($info | ConvertTo-Json -Compress)
  Add-Entry 'game.json' ([System.Text.UTF8Encoding]::new($false).GetBytes($json))
  Add-Entry $info.rom $bytes
  foreach ($k in $pictures.Keys) { Add-Entry $k $pictures[$k] }
} finally {
  $zip.Dispose(); $fs.Dispose()
}
Write-Host "  $($info.name) -> packages/$Id.mgame ($([math]::Round((Get-Item $dest).Length / 1KB)) Ko)" -ForegroundColor Green
