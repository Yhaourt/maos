# Rebuild the console from scratch

Everything needed to turn a bare Redmi Note 7 ("lavender") into the family's
maOS console again: crDroid instead of MIUI, Magisk root, maOS as device
owner, the maOS start-up screens. Follow the steps in order; each one says
how to check it worked. The detailed, tested commands are in
`docs/CRDROID.md`; why it is built this way: `docs/DECISIONS.md`.

## 0. Keep these safe (they are NOT in git)

| Folder / file                       | Why it matters |
|-------------------------------------|----------------|
| `android/keystore/maos.jks` + `password.txt` | Signing key: every maOS shell must be signed with it. Lost = uninstall maOS (and its data) to install a new one. |
| `android/keystore/github-token.txt` | Read-only GitHub key: the repository is private, the console needs it to download updates. |
| `root/crdroid/`                     | crDroid zip, OrangeFox recovery, firmware (checksums in docs/CRDROID.md). |
| `root/magisk/`                      | Magisk APK, crDroid's stock and Magisk-patched boot images. |
| `root/splash/`                      | The phone's original splash partition (`splash-stock.img`) and the maOS one. |
| `roms/`, `art/`                     | Your own games and box art. |
| `console/config.json`               | This console's configuration (personal apps, game names), see README. |

Copy them to a USB stick or the home server now and then. Profiles live in
maOS's storage on the phone; games and saves in
`Android/data/com.maos.launcher/files` (copy that folder with the phone
plugged in to keep the saves).

## 1. PC tools

See README > Requirements: JDK 17+, Android SDK (platform 34, build-tools
34.0.0, cmdline-tools), platform-tools (`adb`, `fastboot`), GitHub CLI (`gh`,
logged in). Libraries: `tools/fetch-libs.ps1` (build.ps1 runs it if needed).

## 2. Unlock the bootloader

Xiaomi's Mi Unlock tool on Windows, tied to a Mi account, with a waiting
period of a few days. It wipes the phone. (This phone is already unlocked.)

## 3. crDroid

`docs/CRDROID.md`, "Steps": OrangeFox recovery, firmware V12.5.3.0, format
data, crDroid 13.1 by sideload, first boot. Then crDroid's setup: French,
Wi-Fi, location on (enhanced off), **3-button navigation**, no account, no
lock. Settings > About > tap "Build number" 7 times, then Developer options >
USB debugging. Check: `adb devices` lists the phone, `adb shell getprop
ro.build.version.release` says 17.

## 4. maOS and kiosk mode

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1 -Install -Kiosk
```

Builds the shell, installs it, makes it the home screen and the device owner
(kiosk lock), grants its settings rights, sends the GitHub key. Check: maOS
starts, the phone cannot leave it, Paramètres > Système shows no update error.

## 5. Root

`docs/CRDROID.md`, "Root": crDroid's boot image patched with Magisk v31.1
from the PC (`PREINITDEVICE=mmcblk0p66`), flashed, Magisk's additional setup,
then maOS and the root keeper (`tools/magisk-grant/maos-root.sh`). Check: in
maOS's log (`adb logcat -s maOS`) "battery: limit: 80" and "system setup: su
exit 0"; Paramètres > Système shows the charge limit and the power rows.

From then on maOS re-applies at every start: landscape, wireless display,
location, the frozen apps (`SystemSetup.FROZEN`, docs/CRDROID.md "Lighter
console"), the battery limit, and no Magisk toast.

## 6. Start-up 100 % maOS

```powershell
powershell -ExecutionPolicy Bypass -File tools/boot/make-boot-art.ps1 -Stock root/splash/splash-stock.img -Out root/splash
```

Then from recovery: the splash partition and the boot animation module
(`docs/CRDROID.md`, "Start-up 100 % maOS"). Check: from the power button on,
only maOS's logo on the light background, upright with the console held in
landscape.

## 7. Games

Free games: the Bibliothèque. Your own games:

```powershell
powershell -ExecutionPolicy Bypass -File tools/games.ps1
```

copies `roms/` and `art/` into maOS's folder on the console (or copy them by
hand, phone plugged in, to `Android/data/com.maos.launcher/files/roms` and
`art`). The emulators (libretro cores) download themselves the first time a
game of that console starts. Check: a game starts from the home, the pause
menu saves and resumes.

## 8. Home network and TV

- **Wi-Fi**: from maOS (Paramètres > Wi-Fi). Screen mirroring needs the console
  on **2.4 GHz** (this phone cannot open the TV link on 5 GHz): on the
  Livebox, "SSID différent pour 5GHz" = oui, the 2.4 GHz network keeps the
  usual name.
- **TV**: LG webOS "Screen Share" (Miracast). Diffusion app > pick the TV.
- **Elon**: the home server's address (old PC) is reserved in the box's DHCP;
  see `console/config.json` (personal apps).

## Going back

- Root off: `fastboot flash boot root/magisk/boot-crdroid-13.1-20261110-stock.img`.
- Original start-up: `fastboot flash splash root/splash/splash-stock.img`, and
  remove the `maos-boot` module.
- MIUI: needs Xiaomi's full fastboot ROM (the partitions are dynamic now).
