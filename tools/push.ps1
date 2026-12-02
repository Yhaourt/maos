# push.ps1: send this console's games, apps and configuration to it.
#
# The way to add a game or a custom app is the same (docs/PACKAGES.md):
#   1. make its package on the PC: tools/pack-game.ps1 (packages/<id>.mgame) or
#      tools/pack-app.ps1 (packages/<id>.mapp): both kinds in one folder;
#   2. run this script: the packages go to maOS's folder on the console, and
#      maOS opens them when it reloads (this script reloads it).
#
# Loose files still work: roms/<id>.nes (or .gb, .gbc, .md...) and
# art/<id>.png (box art), named after the game's id in lowercase. (A patch
# roms/<id>.ips, e.g. a translation, is copied too but not applied: patch the
# ROM itself instead.) packages/, roms/ and art/ are git-ignored.
# Nothing is removed from the console: games and apps are uninstalled from
# the Bibliothèque.
#
#   powershell -ExecutionPolicy Bypass -File tools/push.ps1
#       checks the names, then copies packages/ (games and apps), roms/ and
#       art/ into maOS's own folder on the console
#       (Android/data/com.maos.launcher/files), with console/config.json
#   powershell -ExecutionPolicy Bypass -File tools/push.ps1 -Rename "Legend of Zelda, The (Europe).nes" -Id zelda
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
$folders = @{ roms = "$maos/roms"; art = "$maos/art"; apps = "$maos/apps"; packs = "$maos/packs" }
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

# Then the console: packages (opened by maOS into roms/, art/, info/) and
# loose files go to maOS's folder, with this console's config.json.
& adb get-state 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'No console over USB (adb devices)' }
$copies = @(
  @{ local = 'packages'; remote = $folders.roms; filter = '*.mgame' },
  @{ local = 'packages'; remote = $folders.apps; filter = '*.mapp' },
  @{ local = 'packages'; remote = $folders.packs; filter = '*.mpack' },        # packs (tools/make-pack.py, docs/MPACK.md)
  @{ local = 'roms'; remote = $folders.roms; filter = '*' },
  @{ local = 'art'; remote = $folders.art; filter = '*' }
)
foreach ($c in $copies) {
  & adb shell mkdir -p $c.remote | Out-Null
  $local = Get-ChildItem -LiteralPath (Join-Path $root $c.local) -File -Filter $c.filter -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -cmatch $valid }
  foreach ($file in $local) {
    & adb push $file.FullName "$($c.remote)/$($file.Name)" | Out-Null
    Write-Host "  $($c.local)/$($file.Name)" -ForegroundColor Green
  }
}
# This console's configuration (names, crops of the box art), see README.
$config = Join-Path $root 'console/config.json'
if (Test-Path -LiteralPath $config) {
  & adb push $config "$maos/config.json" | Out-Null
  Write-Host '  console/config.json' -ForegroundColor Green
}
# maOS lists (and opens) its games when its page loads: reload it (a
# force-stop does not reach maOS, kept running as the console's owner).
& cmd /c "adb shell am start -n com.maos.launcher/.MainActivity --ez maos_reload true >nul 2>nul"   # adb warns that maOS is already running: expected
Write-Host "  Sent to the console; maOS reloaded." -ForegroundColor Green
