# make-module.ps1: the Magisk module that makes maOS a system app
# (docs/SYSTEM-APP.md). Run build.ps1 first; writes build/maos-system.zip.
#
#   powershell -ExecutionPolicy Bypass -File tools/system-app/make-module.ps1
#
# The module puts the APK in /system/priv-app/MaosLauncher and its
# privapp-permissions list in /system/etc/permissions, systemlessly: removing
# the module (Magisk › Modules, or deleting /data/adb/modules/maos-system from
# OrangeFox) puts the phone back as it was. maOS's later updates (shell
# releases) install over it as updates of a system app, and keep its
# privileges as long as they ask for nothing outside the list (build.ps1
# checks).

$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$apk = Join-Path $root 'build\maos.apk'
$perms = Join-Path $root 'android\system-app\privapp-permissions-com.maos.launcher.xml'
$out = Join-Path $root 'build\maos-system.zip'
if (-not (Test-Path $apk)) { throw 'build\maos.apk is missing: run build.ps1 first' }
$version = ([xml](Get-Content (Join-Path $root 'android\AndroidManifest.xml'))).manifest.versionName
$code = ([xml](Get-Content (Join-Path $root 'android\AndroidManifest.xml'))).manifest.versionCode

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
if (Test-Path $out) { Remove-Item $out }
$zip = [IO.Compression.ZipFile]::Open($out, 'Create')
function Add-Text($name, $text) {
  $s = $zip.CreateEntry($name).Open()
  $b = [Text.UTF8Encoding]::new($false).GetBytes(($text -replace "`r`n", "`n"))
  $s.Write($b, 0, $b.Length); $s.Dispose()
}
try {
  Add-Text 'module.prop' @"
id=maos-system
name=maOS system app
version=$version
versionCode=$code
author=maOS
description=maOS (com.maos.launcher) as a privileged system app: Bluetooth controllers paired without Android's window. Remove to go back.
"@
  # Magisk's installer: the module only holds files, nothing to run.
  Add-Text 'META-INF/com/google/android/update-binary' @'
#!/sbin/sh
umask 022
ui_print() { echo "$1"; }
OUTFD=$2
ZIPFILE=$3
. /data/adb/magisk/util_functions.sh
install_module
exit 0
'@
  Add-Text 'META-INF/com/google/android/updater-script' '#MAGISK'
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $apk, 'system/priv-app/MaosLauncher/MaosLauncher.apk') | Out-Null
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $perms, 'system/etc/permissions/privapp-permissions-com.maos.launcher.xml') | Out-Null
  # As a system app maOS runs in SELinux's priv_app domain (priv_app_36 on
  # Android 17), which Magisk 31.1 does not let reach its daemon: su was
  # refused ("avc: denied { connectto } ... magisk"). Magisk loads these rules
  # at boot.
  Add-Text 'sepolicy.rule' (Get-Content (Join-Path $root 'android\system-app\sepolicy.rule') -Raw)
} finally {
  $zip.Dispose()
}
Write-Host "  build\maos-system.zip (maOS $version as a system app)" -ForegroundColor Green
