# root.ps1: root the console with Magisk, over USB (bootloader already unlocked).
#
#   powershell -ExecutionPolicy Bypass -File tools/root.ps1 -Rom <MIUI recovery ROM .zip> -Magisk <Magisk-vXX.apk>
#   powershell -ExecutionPolicy Bypass -File tools/root.ps1 -Boot <boot.img> -Magisk <Magisk-vXX.apk>
#   ... -Flash      write the patched image for good (without it: one test boot only)
#
# The ROM must be the exact version running on the phone (Settings > About:
# MIUI version), from Xiaomi's servers (e.g. https://cdnorg.d.miui.com/<version>/<file>.zip).
# Magisk: only from https://github.com/topjohnwu/Magisk/releases.
#
# Steps (see docs/REBUILD.md):
#   1. boot.img out of the ROM, kept as root/boot-stock.img (to undo:
#      fastboot flash boot root/boot-stock.img)
#   2. Magisk's own patch script runs on the phone over adb (no app needed)
#   3. the phone boots the patched image once (fastboot boot): nothing is
#      written, a restart undoes it; -Flash then writes it to the boot partition
#   4. installs the Magisk app, and puts root/maos-root-grant.zip in Download:
#      install it from Magisk > Modules (in maOS maintenance mode) so maOS may
#      use root. Magisk 31 shows no root prompt: an app needs that rule.

param([string]$Rom, [string]$Boot, [Parameter(Mandatory)][string]$Magisk, [switch]$Flash)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = "$root\root"                    # git-ignored
$env:MSYS_NO_PATHCONV = '1'
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Run($exe, [string[]]$a) {
  & $exe @a
  if ($LASTEXITCODE -ne 0) { throw "$exe $($a -join ' ') failed (exit $LASTEXITCODE)" }
}
function Extract($zip, $entry, $dest) {
  $z = [IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $e = $z.GetEntry($entry)
    if (-not $e) { throw "$entry not found in $zip" }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $dest, $true)
  } finally { $z.Dispose() }
}
function WaitBoot {
  & adb wait-for-device
  for ($i = 0; $i -lt 90; $i++) {
    if ((& adb shell getprop sys.boot_completed 2>$null) -match '1') { return }
    Start-Sleep 2
  }
  throw 'the phone did not finish starting'
}
function WaitFastboot {
  for ($i = 0; $i -lt 40; $i++) {
    if ((& fastboot devices) -match 'fastboot') { return }
    Start-Sleep 2
  }
  throw 'the phone did not reach fastboot'
}

New-Item -ItemType Directory -Force $out | Out-Null

Step 'Stock boot image'
$stock = "$out\boot-stock.img"
if ($Rom) { Extract $Rom 'boot.img' $stock }
elseif ($Boot) { Copy-Item $Boot $stock }
else { throw 'give -Rom or -Boot' }

Step 'Patching it with Magisk on the phone'
$work = Join-Path $env:TEMP 'maos-magisk'
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory $work | Out-Null
$abi = (& adb shell getprop ro.product.cpu.abi).Trim()
$files = @{ "lib/$abi/libmagiskboot.so" = 'magiskboot'; "lib/$abi/libmagiskinit.so" = 'magiskinit'
  "lib/$abi/libmagisk.so" = 'magisk'; "lib/$abi/libinit-ld.so" = 'init-ld'; "lib/$abi/libbusybox.so" = 'busybox'
  'assets/boot_patch.sh' = 'boot_patch.sh'; 'assets/util_functions.sh' = 'util_functions.sh' }
foreach ($f in $files.Keys) { Extract $Magisk $f "$work\$($files[$f])" }
$tmp = '/data/local/tmp/maos-magisk'
Run adb @('shell', "rm -rf $tmp; mkdir -p $tmp")
Run adb @('push', "$work\.", "$tmp/")
Run adb @('push', $stock, "$tmp/boot.img")
# Legacy system-as-root (A-only phones launched with Android 9, like the
# Redmi Note 7): the kernel must be told to use the ramdisk.
$sar = (& adb shell getprop ro.build.system_root_image).Trim() -eq 'true'
$ab = (& adb shell getprop ro.boot.slot_suffix).Trim() -ne ''
$legacySar = if ($sar -and -not $ab) { 'true' } else { 'false' }
Write-Host "   system-as-root: $sar, A/B: $ab -> LEGACYSAR=$legacySar"
Run adb @('shell', "cd $tmp && chmod 755 magiskboot magiskinit magisk init-ld busybox && " +
  "KEEPVERITY=false KEEPFORCEENCRYPT=false LEGACYSAR=$legacySar BOOTMODE=false ./busybox sh boot_patch.sh boot.img")
$patched = "$out\boot-magisk.img"
Run adb @('pull', "$tmp/new-boot.img", $patched)
Run adb @('shell', "rm -rf $tmp")
Remove-Item -Recurse -Force $work

Step 'Test boot (nothing written)'
Run adb @('reboot', 'bootloader')
WaitFastboot
Run fastboot @('boot', $patched)
WaitBoot
$v = (& adb shell 'magisk -v' 2>$null)
if ($v -notmatch 'MAGISK') { throw "Magisk is not running after the test boot ($v): nothing was written, restart the phone." }
Write-Host "   Magisk $v is running." -ForegroundColor Green

if ($Flash) {
  Step 'Writing the patched boot image'
  Run adb @('reboot', 'bootloader')
  WaitFastboot
  Run fastboot @('flash', 'boot', $patched)
  Run fastboot @('reboot')
  WaitBoot
}

Step 'Magisk app and the maOS root rule'
Run adb @('install', '-r', $Magisk)
$grant = "$out\maos-root-grant.zip"
if (Test-Path $grant) { Remove-Item $grant }
[IO.Compression.ZipFile]::CreateFromDirectory("$root\tools\magisk-grant", $grant)
Run adb @('push', $grant, '/sdcard/Download/maos-root-grant.zip')

Write-Host @"

Rooted$(if (-not $Flash) { ' until the next restart (run again with -Flash to keep it)' }).
On the console, last step by hand:
  1. maOS > Parametres > Maintenance > Basculer (admin profile)
  2. open Magisk once (it may restart the phone to finish its setup; then Basculer again)
  3. Magisk > Modules > Install from storage > Download/maos-root-grant.zip
  4. back in maOS: Maintenance > Basculer
maOS then uses root by itself (landscape, TV, battery, updates).
"@ -ForegroundColor Green
