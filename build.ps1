# build.ps1: build the maOS shell APK with the Android SDK command-line tools
# (no Android Studio, no Gradle), then optionally install it on the phone.
#
#   powershell -ExecutionPolicy Bypass -File build.ps1            # build only
#   powershell -ExecutionPolicy Bypass -File build.ps1 -Install   # build + install + set as home
#   powershell -ExecutionPolicy Bypass -File build.ps1 -Install -Kiosk   # + lock the phone on maOS
#
# Output: build\maos.apk
# Signing key: android\keystore\ (created on first build, never commit it:
# every future version of the shell must be signed with the same key).
#
# -Kiosk makes maOS the device owner, which Android only accepts on a phone
# with no account (Google, Xiaomi...). Undo from the PC:
#   adb shell dpm remove-active-admin com.maos.launcher/.AdminReceiver

#
# -Publish puts the APK on GitHub as release "shell-v<versionName>" (asset
# maos-shell-<versionName>.apk): rooted consoles install it by themselves,
# no USB needed. Commit android/ first (the tag points at HEAD).

param([switch]$Install, [switch]$Kiosk, [switch]$Publish)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$bt = "$sdk\build-tools\34.0.0"
$androidJar = "$sdk\platforms\android-34\android.jar"
# d8 from build-tools 34 crashes with JDK 21 class files; the cmdline-tools one is newer.
$d8 = if (Test-Path "$sdk\cmdline-tools\latest\bin\d8.bat") { "$sdk\cmdline-tools\latest\bin\d8.bat" } else { "$bt\d8.bat" }
$out = "$root\build"
$pkg = 'com.maos.launcher'

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Run($exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($exe)) failed (exit $LASTEXITCODE)" }
}

foreach ($f in "$bt\aapt2.exe", $d8, "$bt\zipalign.exe", "$bt\apksigner.bat", $androidJar) {
  if (-not (Test-Path $f)) { throw "Missing Android SDK file: $f" }
}

Step 'Cleaning'
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\assets", "$out\gen", "$out\classes", "$out\dex" | Out-Null

Step 'Copying the maOS UI into the APK assets'
Copy-Item -Recurse "$root\ui" "$out\assets\ui"
# The root keeper: a maOS that has root puts it in place itself (SystemSetup.java).
Copy-Item "$root\tools\magisk-grant\maos-root.sh" "$out\assets\maos-root.sh"

Step 'Unpacking the libraries (android\libs: LibretroDroid and what it needs)'
# Fetched by tools/fetch-libs.ps1 (checked against tools/libs.sha256). A JAR is
# code; an AAR is a zip with code (classes.jar), maybe resources and native
# libraries (jni/<abi>/*.so).
if (-not (Test-Path "$root\android\libs\libretrodroid-0.14.0.aar")) {
  & "$root\tools\fetch-libs.ps1"
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$libJars = @()
$libRes = @()
$libPackages = @()
$abis = @('arm64-v8a', 'armeabi-v7a')                 # phones; old ones may be 32-bit
foreach ($lib in Get-ChildItem "$root\android\libs") {
  if ($lib.Extension -eq '.jar') { $libJars += $lib.FullName; continue }
  if ($lib.Extension -ne '.aar') { continue }
  $dir = "$out\aar\$($lib.BaseName)"
  [IO.Compression.ZipFile]::ExtractToDirectory($lib.FullName, $dir)
  if (Test-Path "$dir\classes.jar") { $libJars += "$dir\classes.jar" }
  if (Test-Path "$dir\res") {
    Run "$bt\aapt2.exe" @('compile', '--dir', "$dir\res", '-o', "$out\aar\$($lib.BaseName)-res.zip")
    $libRes += "$out\aar\$($lib.BaseName)-res.zip"
    $libPackages += ([xml](Get-Content "$dir\AndroidManifest.xml")).manifest.package   # its own R class
  }
}

# maOS can run as a system app (Magisk module, docs/SYSTEM-APP.md). crDroid
# then refuses to boot if the app asks for a privileged permission missing
# from its privapp-permissions list: never build such an APK.
Step 'Checking privileged permissions against the system app list'
$ns = @{ a = 'http://schemas.android.com/apk/res/android' }
$asked = Select-Xml -Path "$root\android\AndroidManifest.xml" -XPath '//uses-permission/@a:name' -Namespace $ns | ForEach-Object { $_.Node.Value }
$allowed = Select-Xml -Path "$root\android\system-app\privapp-permissions-com.maos.launcher.xml" -XPath '//permission/@name' | ForEach-Object { $_.Node.Value }
# Permissions Android gives to privileged apps only (signature|privileged), among those maOS could ask for.
$privileged = 'WRITE_SECURE_SETTINGS', 'BLUETOOTH_PRIVILEGED', 'INSTALL_PACKAGES', 'DELETE_PACKAGES', 'REBOOT', 'MANAGE_USB',
  'CHANGE_CONFIGURATION', 'MODIFY_PHONE_STATE', 'MANAGE_DEVICE_ADMINS', 'STATUS_BAR', 'CAPTURE_AUDIO_OUTPUT',
  'READ_PRIVILEGED_PHONE_STATE', 'NETWORK_SETTINGS', 'MANAGE_USERS', 'INTERACT_ACROSS_USERS', 'PACKAGE_USAGE_STATS',
  'CONTROL_DISPLAY_BRIGHTNESS', 'MODIFY_AUDIO_ROUTING', 'CONNECTIVITY_INTERNAL' | ForEach-Object { "android.permission.$_" }
$missing = $asked | Where-Object { $privileged -contains $_ -and $allowed -notcontains $_ }
if ($missing) { throw "Privileged permission(s) missing from android/system-app/privapp-permissions-com.maos.launcher.xml (as a system app, crDroid would not boot): $($missing -join ', ')" }

Step 'Compiling resources'
Run "$bt\aapt2.exe" @('compile', '--dir', "$root\android\res", '-o', "$out\res.zip")
$linkArgs = @('link', '-o', "$out\base.apk", '-I', $androidJar,
  '--manifest', "$root\android\AndroidManifest.xml", '-R', "$out\res.zip",
  '--java', "$out\gen",
  '--min-sdk-version', '29', '--target-sdk-version', '29', '--auto-add-overlay')
foreach ($r in $libRes) { $linkArgs += @('-R', $r) }
if ($libPackages) { $linkArgs += @('--extra-packages', (($libPackages | Select-Object -Unique) -join ':')) }
Run "$bt\aapt2.exe" $linkArgs

Step 'Compiling Java'
$sources = @(Get-ChildItem -Recurse "$root\android\src", "$out\gen" -Filter *.java | ForEach-Object FullName)
$classpath = (@($androidJar) + $libJars) -join ';'
Run 'javac' (@('--release', '11', '-encoding', 'UTF-8', '-nowarn', '-classpath', $classpath, '-d', "$out\classes") + $sources)

Step 'Converting to Android bytecode (d8)'
# The classes in one jar: listed one by one, they made d8.bat's command line
# too long for Windows (8191 characters).
Run 'jar' @('cf', "$out\classes.jar", '-C', "$out\classes", '.')
Run $d8 (@('--release', '--lib', $androidJar, '--min-api', '29', '--output', "$out\dex", "$out\classes.jar") + $libJars)

Step 'Packaging'
Copy-Item "$out\base.apk" "$out\unsigned.apk"
$zip = [IO.Compression.ZipFile]::Open("$out\unsigned.apk", 'Update')
# d8 may split the code into several files (classes.dex, classes2.dex...).
Get-ChildItem "$out\dex" -Filter *.dex | ForEach-Object {
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $_.Name) | Out-Null
}
# Native libraries from the AARs (LibretroDroid's emulation engine).
foreach ($abi in $abis) {
  Get-ChildItem "$out\aar\*\jni\$abi\*.so" -ErrorAction SilentlyContinue | ForEach-Object {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, "lib/$abi/$($_.Name)") | Out-Null
  }
}
# Assets are added here rather than with "aapt2 link -A": on Windows aapt2 stores
# them with backslashes ("assets/ui\css\maos.css"), which Android cannot find.
$assetsRoot = (Resolve-Path "$out\assets").Path
Get-ChildItem -Recurse -File $assetsRoot | ForEach-Object {
  $entry = 'assets/' + $_.FullName.Substring($assetsRoot.Length + 1).Replace('\', '/')
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entry) | Out-Null
}
$zip.Dispose()
Run "$bt\zipalign.exe" @('-f', '-p', '4', "$out\unsigned.apk", "$out\aligned.apk")

Step 'Signing'
$ksDir = "$root\android\keystore"
$ks = "$ksDir\maos.jks"
$pwFile = "$ksDir\password.txt"
if (-not (Test-Path $ks)) {
  New-Item -ItemType Directory -Force $ksDir | Out-Null
  $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  Set-Content -Path $pwFile -Value $pw -NoNewline -Encoding ascii
  Run 'keytool' @('-genkeypair', '-keystore', $ks, '-alias', 'maos', '-keyalg', 'RSA', '-keysize', '2048',
    '-validity', '10000', '-storepass', $pw, '-keypass', $pw, '-dname', 'CN=maOS')
  Write-Host "   New signing key created in $ksDir (keep it safe, do not commit it)." -ForegroundColor Yellow
}
# The key password is the same as the keystore password (apksigner reuses it).
Run "$bt\apksigner.bat" @('sign', '--ks', $ks, '--ks-key-alias', 'maos', '--ks-pass', "file:$pwFile",
  '--out', "$out\maos.apk", "$out\aligned.apk")
Run "$bt\apksigner.bat" @('verify', "$out\maos.apk")

$size = [math]::Round((Get-Item "$out\maos.apk").Length / 1KB)
Write-Host "Built $out\maos.apk ($size KB)" -ForegroundColor Green

if ($Publish) {
  $version = ([xml](Get-Content "$root\android\AndroidManifest.xml")).manifest.versionName
  $tag = "shell-v$version"
  if (git -C $root status --porcelain -- android) { throw 'android/ has uncommitted changes: commit them first.' }
  if (git -C $root tag --list $tag) { throw "$tag already exists: raise versionName in AndroidManifest.xml." }
  Step "Publishing $tag on GitHub"
  $asset = "$out\maos-shell-$version.apk"
  Copy-Item "$out\maos.apk" $asset
  Run 'git' @('-C', $root, 'tag', '-a', $tag, '-m', "maOS shell $version")
  Run 'git' @('-C', $root, 'push', 'origin', $tag)
  Run 'gh' @('release', 'create', $tag, $asset, '--repo', 'maattisc/maos', '--title', "maOS shell $version",
    '--notes', 'Android shell: rooted consoles install it by themselves.', '--latest=false')
  & "$root\tools\prune-releases.ps1"                  # only the newest releases stay
}

if ($Install) {
  Step 'Installing on the phone'
  Run 'adb' @('install', '-r', '-t', "$out\maos.apk")
  Step 'Setting maOS as the home screen'
  Run 'adb' @('shell', 'cmd', 'package', 'set-home-activity', "$pkg/.MainActivity")
  # Wi-Fi in maOS: seeing network names needs the location permission and location on.
  Run 'adb' @('shell', 'pm', 'grant', $pkg, 'android.permission.ACCESS_FINE_LOCATION')
  # Games: each profile's RetroArch settings and saves live in /sdcard/maOS.
  Run 'adb' @('shell', 'pm', 'grant', $pkg, 'android.permission.READ_EXTERNAL_STORAGE')
  Run 'adb' @('shell', 'pm', 'grant', $pkg, 'android.permission.WRITE_EXTERNAL_STORAGE')
  Run 'adb' @('shell', 'settings', 'put', 'secure', 'location_mode', '3')
  # Games (RetroArch) follow the system rotation: landscape, like maOS.
  Run 'adb' @('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0')
  Run 'adb' @('shell', 'settings', 'put', 'system', 'user_rotation', '1')
  # Even screens that ask for portrait (Android's Cast list, its settings) stay landscape.
  & adb shell "wm set-fix-to-user-rotation enabled 2>/dev/null; true"   # gone in recent Android (crDroid 17): harmless
  # maOS puts these settings back by itself at every start, no root needed.
  Run 'adb' @('shell', 'pm', 'grant', $pkg, 'android.permission.WRITE_SECURE_SETTINGS')
  Run 'adb' @('shell', 'appops', 'set', $pkg, 'WRITE_SETTINGS', 'allow')
  if ($Kiosk) {
    Step 'Kiosk mode: making maOS the device owner'
    $owners = & adb shell dumpsys device_policy | Select-String 'Device Owner'
    if ($owners -and ($owners -join ' ') -match $pkg) {
      Write-Host '   maOS is already the device owner.'
    } else {
      # Fails while the phone still has an account (Google, Xiaomi...).
      Run 'adb' @('shell', 'dpm', 'set-device-owner', "$pkg/.AdminReceiver")
    }
  }
  # Read-only GitHub key used by the console to download maOS updates from the
  # private repo. Kept next to the signing key, never committed.
  $tokenFile = "$root\android\keystore\github-token.txt"
  $startArgs = @('shell', 'am', 'start', '-n', "$pkg/.MainActivity")
  if (Test-Path $tokenFile) {
    $token = (Get-Content $tokenFile -Raw).Trim()
    if ($token) {
      $startArgs += @('--es', 'maos_github_token', $token)
      Write-Host '   Sending the GitHub update key to the console.'
    }
  } else {
    Write-Host "   No update key ($tokenFile): updates from GitHub stay off." -ForegroundColor Yellow
  }
  Run 'adb' $startArgs
  Write-Host 'maOS is installed and set as the home screen.' -ForegroundColor Green
}
