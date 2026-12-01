#!/bin/sh
# ci-android.sh: builds the Android shell on Linux, as build.ps1 does on
# Windows. Without arguments, up to Android bytecode (d8): what the CI checks
# on every pull request (.github/workflows/ci.yml). With --apk, the whole APK,
# signed with the maOS key when MAOS_KEYSTORE (the .jks file) and
# MAOS_KEYSTORE_PASSWORD are set: what .github/workflows/release.yml
# publishes, so no PC is needed for a release.
#
#   ANDROID_HOME=~/Android/Sdk sh tools/ci-android.sh [--apk]
#
# The libraries are those of tools/fetch-libs.ps1, checked against
# tools/libs.sha256 (a file that does not match is refused).
set -eu
cd "$(dirname "$0")/.."
root="$(pwd)"
sdk="${ANDROID_HOME:?ANDROID_HOME: the Android SDK}"
jar="$sdk/platforms/android-34/android.jar"
bt="$(ls -d "$sdk"/build-tools/* | sort -V | tail -1)"
[ -f "$jar" ] || { echo "Missing $jar (sdkmanager \"platforms;android-34\")"; exit 1; }
[ -x "$bt/aapt2" ] && [ -x "$bt/d8" ] || { echo "Missing aapt2 or d8 in $bt"; exit 1; }
out="$root/build-ci"
rm -rf "$out"
mkdir -p "$out/gen" "$out/classes" "$out/dex" "$out/aar" android/libs
step() { printf '==> %s\n' "$1"; }

step "Libraries (tools/fetch-libs.ps1's list, tools/libs.sha256)"
python3 - <<'PY' > "$out/libs.txt"
import re
text = open("tools/fetch-libs.ps1", encoding="utf-8").read()
base = dict(re.findall(r"^\$([A-Z])\s*=\s*'([^']+)'", text, re.M))
for name, url in re.findall(r"^\s*'([^']+\.(?:aar|jar))'\s*=\s*['\"]([^'\"]+)['\"]", text, re.M):
    print(name, re.sub(r"\$([A-Z])", lambda m: base[m.group(1)], url))
PY
while read -r name url; do
  [ -f "android/libs/$name" ] || curl -fsSL --retry 3 -o "android/libs/$name" "$url"
  want="$(awk -v n="$name" '$2 == n { print $1 }' tools/libs.sha256)"
  have="$(sha256sum "android/libs/$name" | cut -d' ' -f1)"
  [ -n "$want" ] && [ "$want" = "$have" ] || { echo "$name: SHA-256 $have does not match tools/libs.sha256"; exit 1; }
done < "$out/libs.txt"

step "Unpacking the libraries"
cp="$jar"
res=""
pkgs=""
for lib in android/libs/*; do
  case "$lib" in
    *.jar) cp="$cp:$root/$lib" ;;
    *.aar)
      d="$out/aar/$(basename "$lib" .aar)"
      mkdir -p "$d"
      (cd "$d" && unzip -q "$root/$lib")
      [ -f "$d/classes.jar" ] && cp="$cp:$d/classes.jar"
      if [ -d "$d/res" ]; then
        "$bt/aapt2" compile --dir "$d/res" -o "$d-res.zip"
        res="$res -R $d-res.zip"
        p="$(sed -n 's/.*package="\([^"]*\)".*/\1/p' "$d/AndroidManifest.xml" | head -1)"
        pkgs="${pkgs:+$pkgs:}$p"
      fi ;;
  esac
done

step "Privileged permissions against the system app list (crDroid would not boot)"
python3 - <<'PY'
import re, sys
ns = "{http://schemas.android.com/apk/res/android}name"
import xml.etree.ElementTree as ET
asked = {e.get(ns) for e in ET.parse("android/AndroidManifest.xml").iter("uses-permission")}
allowed = {e.get("name") for e in ET.parse("android/system-app/privapp-permissions-com.maos.launcher.xml").iter("permission")}
# The same list as build.ps1.
privileged = {"android.permission." + p for p in (
    "WRITE_SECURE_SETTINGS BLUETOOTH_PRIVILEGED INSTALL_PACKAGES DELETE_PACKAGES REBOOT MANAGE_USB "
    "CHANGE_CONFIGURATION MODIFY_PHONE_STATE MANAGE_DEVICE_ADMINS STATUS_BAR CAPTURE_AUDIO_OUTPUT "
    "READ_PRIVILEGED_PHONE_STATE NETWORK_SETTINGS MANAGE_USERS INTERACT_ACROSS_USERS PACKAGE_USAGE_STATS "
    "CONTROL_DISPLAY_BRIGHTNESS MODIFY_AUDIO_ROUTING CONNECTIVITY_INTERNAL").split()}
missing = sorted((asked & privileged) - allowed)
if missing:
    sys.exit("Missing from privapp-permissions-com.maos.launcher.xml: " + ", ".join(missing))
PY

step "Resources"
"$bt/aapt2" compile --dir android/res -o "$out/res.zip"
# shellcheck disable=SC2086
"$bt/aapt2" link -o "$out/base.apk" -I "$jar" --manifest android/AndroidManifest.xml -R "$out/res.zip" $res \
  --java "$out/gen" --min-sdk-version 29 --target-sdk-version 29 --auto-add-overlay ${pkgs:+--extra-packages "$pkgs"}

step "Java"
find android/src "$out/gen" -name '*.java' > "$out/sources.txt"
javac --release 11 -encoding UTF-8 -Xlint:none -classpath "$cp" -d "$out/classes" @"$out/sources.txt"

step "Android bytecode (d8)"
(cd "$out/classes" && jar cf "$out/classes.jar" .)
# shellcheck disable=SC2046
"$bt/d8" --release --lib "$jar" --min-api 29 --output "$out/dex" "$out/classes.jar" $(echo "$cp" | tr ':' '\n' | tail -n +2)
ls -l "$out"/dex/*.dex
echo "The Android shell compiles."
[ "${1:-}" = --apk ] || exit 0

step "Packaging (as build.ps1: code, emulator libraries, the interface, the root keeper)"
stage="$out/stage"
mkdir -p "$stage/assets"
cp -r ui "$stage/assets/ui"
cp tools/magisk-grant/maos-root.sh "$stage/assets/maos-root.sh"
cp "$out"/dex/*.dex "$stage/"
for abi in arm64-v8a armeabi-v7a; do                 # phones; old ones may be 32-bit
  for so in "$out"/aar/*/jni/"$abi"/*.so; do
    [ -f "$so" ] || continue
    mkdir -p "$stage/lib/$abi"
    cp "$so" "$stage/lib/$abi/"
  done
done
cp "$out/base.apk" "$out/unsigned.apk"
(cd "$stage" && zip -qr "$out/unsigned.apk" .)
"$bt/zipalign" -f -p 4 "$out/unsigned.apk" "$out/aligned.apk"
# Never a half APK: its code, the emulators' engine and the interface are in.
unzip -l "$out/aligned.apk" > "$out/contents.txt"
for need in classes.dex lib/arm64-v8a/ lib/armeabi-v7a/ assets/ui/index.html assets/ui/version.json assets/maos-root.sh AndroidManifest.xml; do
  grep -q " $need" "$out/contents.txt" || { echo "The APK lacks $need"; exit 1; }
done
echo "APK: $(grep -c ' lib/' "$out/contents.txt") native libraries, $(grep -c ' assets/ui/' "$out/contents.txt") interface files, $(du -k "$out/aligned.apk" | cut -f1) KB"

if [ -z "${MAOS_KEYSTORE:-}" ] || [ -z "${MAOS_KEYSTORE_PASSWORD:-}" ]; then
  echo "Not signed (MAOS_KEYSTORE, MAOS_KEYSTORE_PASSWORD): $out/aligned.apk"
  exit 0
fi
step "Signing with the maOS key"
# The key password is the keystore's (build.ps1 makes them the same).
"$bt/apksigner" sign --ks "$MAOS_KEYSTORE" --ks-key-alias maos --ks-pass env:MAOS_KEYSTORE_PASSWORD \
  --out "$out/maos.apk" "$out/aligned.apk"
"$bt/apksigner" verify "$out/maos.apk"
ls -l "$out/maos.apk"
