# games.ps1: keep the retro games' files tidy and copy them to the console.
#
# Rule: every file of a game is named after its id in ui/js/apps.js, in
# lowercase: roms/<id>.nes (or .gb, .gbc, .md...) and art/<id>.png (box art).
# roms/ and art/ are git-ignored. (A patch roms/<id>.ips, e.g. a translation,
# is copied too but not applied: the emulators built into maOS do not patch
# yet; patch the ROM itself instead.)
#
#   powershell -ExecutionPolicy Bypass -File tools/games.ps1
#       checks the names, then copies roms/ and art/ into maOS's own folder on
#       the console (Android/data/com.maos.launcher/files/roms and art, where
#       maOS looks first) and removes there what is no longer here
#   powershell -ExecutionPolicy Bypass -File tools/games.ps1 -Rename "Legend of Zelda, The (Europe).nes" -Id zelda
#       renames a file dropped in roms/ (or art/) to the rule (zelda.nes); a
#       .zip holding one game is extracted under that name, then deleted
#
# The console must be plugged in over USB (adb).

param(
  [string]$Rename,                 # a file in roms/ or art/ to rename
  [string]$Id                      # the game's id in ui/js/apps.js
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$maos = '/sdcard/Android/data/com.maos.launcher/files'
$folders = @{ roms = "$maos/roms"; art = "$maos/art" }
$valid = '^[a-z0-9-]+\.[a-z0-9]+$'

if ($Rename) {
  if ($Id -notmatch '^[a-z0-9-]+$') { throw "-Id must be the game's id from ui/js/apps.js, in lowercase (e.g. zelda)" }
  $file = @('roms', 'art') | ForEach-Object { Join-Path (Join-Path $root $_) $Rename } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $file) { throw "Not found in roms/ or art/: $Rename" }
  $dir = Split-Path $file -Parent

  # A .zip holding one game: extract it under the right name, then delete the zip.
  if ([System.IO.Path]::GetExtension($file).ToLower() -eq '.zip') {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($file)
    try {
      $entries = @($zip.Entries | Where-Object { $_.Name -and $_.Name -notmatch '\.(zip|txt|nfo)$' })
      if ($entries.Count -ne 1) { throw "The zip holds $($entries.Count) game files; extract the right one by hand: $($entries.Name -join ', ')" }
      $target = Join-Path $dir ($Id + [System.IO.Path]::GetExtension($entries[0].Name).ToLower())
      if (Test-Path -LiteralPath $target) { throw "Already exists: $target" }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entries[0], $target)
    } finally {
      $zip.Dispose()
    }
    Remove-Item -LiteralPath $file
    Write-Host "  $Rename -> $(Split-Path $target -Leaf) (zip deleted)" -ForegroundColor Green
    exit 0
  }

  $target = Join-Path $dir ($Id + [System.IO.Path]::GetExtension($file).ToLower())
  if (Test-Path -LiteralPath $target) { throw "Already exists: $target" }
  Move-Item -LiteralPath $file $target
  Write-Host "  $Rename -> $(Split-Path $target -Leaf)" -ForegroundColor Green
  exit 0
}

# Names first: a wrong name means a game maOS will not find.
$bad = @()
foreach ($f in $folders.Keys) {
  Get-ChildItem -LiteralPath (Join-Path $root $f) -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -cnotmatch $valid -and $_.Name -ne 'README.txt' } |
    ForEach-Object { $bad += "$f/$($_.Name)" }
}
if ($bad) {
  Write-Host "  These files do not follow the rule <id>.<ext> (rename them with -Rename ... -Id ...):" -ForegroundColor Yellow
  $bad | ForEach-Object { Write-Host "    $_" }
  exit 1
}

# Then the console: same files there as here.
& adb get-state 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'No console over USB (adb devices)' }
foreach ($f in $folders.Keys) {
  $remote = $folders[$f]
  & adb shell mkdir -p $remote | Out-Null
  $local = Get-ChildItem -LiteralPath (Join-Path $root $f) -File | Where-Object { $_.Name -cmatch $valid }
  foreach ($file in $local) {
    & adb push $file.FullName "$remote/$($file.Name)" | Out-Null
    Write-Host "  $f/$($file.Name)" -ForegroundColor Green
  }
  $names = $local | ForEach-Object { $_.Name }
  foreach ($r in (& adb shell ls $remote) | Where-Object { $_ }) {
    $r = $r.Trim()
    if ($names -notcontains $r) {
      & adb shell rm "$remote/$r" | Out-Null
      Write-Host "  removed from the console: $f/$r" -ForegroundColor DarkYellow
    }
  }
}
Write-Host "  Games copied to the console." -ForegroundColor Green
