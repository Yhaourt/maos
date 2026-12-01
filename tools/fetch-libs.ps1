# fetch-libs.ps1: download the libraries the Android shell builds with into
# android/libs/ (git-ignored), from their official repositories, and check
# each file against its recorded SHA-256 (tools/libs.sha256; recorded on the
# first download, then any change is refused).
#
#   LibretroDroid (GPL-3.0): the libretro emulators inside maOS (see
#   docs/DECISIONS.md, "Emulators built into maOS"), and what it needs:
#   Kotlin's standard library, Kotlin coroutines, AndroidX Lifecycle.
#   ZXing core (Apache-2.0): reads the server's QR code (ScanActivity).
#
#   powershell -ExecutionPolicy Bypass -File tools/fetch-libs.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$libs = "$root\android\libs"
$sums = "$PSScriptRoot\libs.sha256"
New-Item -ItemType Directory -Force $libs | Out-Null

$G = 'https://dl.google.com/dl/android/maven2'
$M = 'https://repo1.maven.org/maven2'
$files = [ordered]@{
  'libretrodroid-0.14.0.aar'             = 'https://jitpack.io/com/github/Swordfish90/LibretroDroid/0.14.0/LibretroDroid-0.14.0.aar'
  'kotlin-stdlib-2.0.21.jar'             = "$M/org/jetbrains/kotlin/kotlin-stdlib/2.0.21/kotlin-stdlib-2.0.21.jar"
  'kotlin-stdlib-jdk7-2.0.21.jar'        = "$M/org/jetbrains/kotlin/kotlin-stdlib-jdk7/2.0.21/kotlin-stdlib-jdk7-2.0.21.jar"
  'kotlinx-coroutines-core-jvm-1.6.1.jar' = "$M/org/jetbrains/kotlinx/kotlinx-coroutines-core-jvm/1.6.1/kotlinx-coroutines-core-jvm-1.6.1.jar"
  'kotlinx-coroutines-android-1.6.1.jar' = "$M/org/jetbrains/kotlinx/kotlinx-coroutines-android/1.6.1/kotlinx-coroutines-android-1.6.1.jar"
  'lifecycle-runtime-ktx-2.5.1.aar'      = "$G/androidx/lifecycle/lifecycle-runtime-ktx/2.5.1/lifecycle-runtime-ktx-2.5.1.aar"
  'lifecycle-runtime-2.5.1.aar'          = "$G/androidx/lifecycle/lifecycle-runtime/2.5.1/lifecycle-runtime-2.5.1.aar"
  'lifecycle-common-2.5.1.jar'           = "$G/androidx/lifecycle/lifecycle-common/2.5.1/lifecycle-common-2.5.1.jar"
  'core-common-2.1.0.jar'                = "$G/androidx/arch/core/core-common/2.1.0/core-common-2.1.0.jar"
  'core-runtime-2.1.0.aar'               = "$G/androidx/arch/core/core-runtime/2.1.0/core-runtime-2.1.0.aar"
  'annotation-1.1.0.jar'                 = "$G/androidx/annotation/annotation/1.1.0/annotation-1.1.0.jar"
  'zxing-core-3.5.3.jar'                 = "$M/com/google/zxing/core/3.5.3/core-3.5.3.jar"
}

$known = @{}
if (Test-Path $sums) {
  foreach ($line in Get-Content $sums) { if ($line -match '^([0-9a-f]{64})\s+(\S+)$') { $known[$matches[2]] = $matches[1] } }
}
$record = @()
foreach ($name in $files.Keys) {
  $path = "$libs\$name"
  if (-not (Test-Path $path)) {
    Write-Host "Downloading $name"
    Invoke-WebRequest $files[$name] -OutFile $path -UseBasicParsing
  }
  $hash = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
  if ($known.ContainsKey($name) -and $known[$name] -ne $hash) {
    Remove-Item $path
    throw "$name does not match its recorded SHA-256: refused (deleted)."
  }
  $record += "$hash  $name"
}
Set-Content -Path $sums -Value $record -Encoding ascii
Write-Host "Libraries ready in android\libs ($($files.Count) files, checked)."
