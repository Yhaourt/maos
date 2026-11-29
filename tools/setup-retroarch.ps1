# setup-retroarch.ps1: install and configure RetroArch for maOS games, over USB.
#
#   powershell -ExecutionPolicy Bypass -File tools/setup-retroarch.ps1
#
# Uses the git-ignored folder emulator/ (back it up with the rest, see
# docs/REBUILD.md):
#   emulator/RetroArch_aarch64.apk        official APK (retroarch.com, aarch64)
#   emulator/cores/<core>_libretro_android.so
#                                         cores from the libretro buildbot
#                                         (nightly, android, arm64-v8a)
#   emulator/overlay/                     maOS touch controls: neo-retropad whose
#                                         menu button quits straight to maOS
#
# What it does:
#   1. installs RetroArch, starts it once so it writes its settings file
#   2. copies the maOS overlay to /sdcard/maOS/overlay
#   3. sideloads every core (RetroArch's own sideload screen)
#   4. sets the settings maOS relies on (one tap on X quits to maOS, overlay)
# Run it before kiosk mode, or during maintenance. Safe to run again.

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$emu = "$root\emulator"
$pkg = 'com.retroarch.aarch64'
$cfg = "/sdcard/Android/data/$pkg/files/retroarch.cfg"
$env:MSYS_NO_PATHCONV = '1'

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Adb([string[]]$a) {
  & adb @a
  if ($LASTEXITCODE -ne 0) { throw "adb $($a -join ' ') failed" }
}

if (-not (Test-Path "$emu\RetroArch_aarch64.apk")) { throw "Missing $emu\RetroArch_aarch64.apk (see the header)" }

Step 'Installing RetroArch'
Adb @('install', '-r', "$emu\RetroArch_aarch64.apk")
# Storage: RetroArch reads the ROMs and the overlay in /sdcard/maOS.
& adb shell pm grant $pkg android.permission.READ_EXTERNAL_STORAGE 2>$null
& adb shell pm grant $pkg android.permission.WRITE_EXTERNAL_STORAGE 2>$null

Step 'First start (RetroArch writes its settings)'
Adb @('shell', 'monkey', '-p', $pkg, '-c', 'android.intent.category.LAUNCHER', '1')
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep 2
  if ((& adb shell "[ -f $cfg ] && echo yes") -match 'yes') { break }
}
Start-Sleep 3
Adb @('shell', 'am', 'force-stop', $pkg)

Step 'maOS touch controls'
Adb @('shell', 'mkdir', '-p', '/sdcard/maOS/overlay', '/sdcard/maOS/cores')
Adb @('push', "$emu\overlay\.", '/sdcard/maOS/overlay/')

Step 'Cores'
foreach ($core in Get-ChildItem "$emu\cores" -Filter '*_libretro_android.so') {
  Write-Host "   $($core.Name)"
  Adb @('push', $core.FullName, "/sdcard/maOS/cores/$($core.Name)")
  Adb @('shell', 'am', 'start', '-W', '-n', "$pkg/com.retroarch.browser.debug.CoreSideloadActivity",
    '--es', 'LIBRETRO', "/sdcard/maOS/cores/$($core.Name)")
  Start-Sleep 4
  Adb @('shell', 'am', 'force-stop', $pkg)
}

Step 'Settings'
# RetroArch rewrites its file when it quits: it is stopped above, edit now.
$settings = [ordered]@{
  quit_press_twice           = 'false'   # one tap on X quits
  quit_on_close_content      = '1'       # closing a game quits RetroArch: back to maOS
  input_overlay_enable       = 'true'
  input_overlay              = '/storage/emulated/0/maOS/overlay/maos-retropad.cfg'
  input_overlay_hide_in_menu = 'true'
  video_allow_rotate         = 'true'
  pause_nonactive            = 'true'
  log_to_file                = 'true'    # one log per game session, to understand a crash
  log_to_file_timestamp      = 'true'
  log_dir                    = '/storage/emulated/0/maOS/logs'
}
$local = Join-Path $env:TEMP 'retroarch.cfg'
Adb @('pull', $cfg, $local)
$lines = [System.Collections.Generic.List[string]](Get-Content $local)
foreach ($key in $settings.Keys) {
  $line = "$key = `"$($settings[$key])`""
  $i = $lines.FindIndex({ param($l) $l -match "^$key = " })
  if ($i -ge 0) { $lines[$i] = $line } else { $lines.Add($line) }
}
[IO.File]::WriteAllLines($local, $lines)   # UTF-8 without BOM: RetroArch reads it as is
Adb @('push', $local, $cfg)
Remove-Item $local

Write-Host 'RetroArch is ready for maOS. Then: tools/games.ps1 to copy the games.' -ForegroundColor Green
