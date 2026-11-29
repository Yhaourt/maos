# Rebuild a console from scratch

Everything needed to turn a bare Android phone into the maOS console again
(the current one is a Redmi Note 7 "lavender", MIUI 12.0.3 EEA, Android 10).
Follow the steps in order; each one says how to check it worked.

## 0. Keep these safe (they are NOT in git)

| Folder / file                         | Why it matters                                             |
|---------------------------------------|------------------------------------------------------------|
| `android/keystore/`                   | Signing key + password: every maOS shell must be signed with it. Lost = uninstall maOS (and its data) to install a new one. |
| `android/keystore/github-token.txt`   | Read-only GitHub key the console uses for updates (can be recreated, see README). |
| `emulator/`                           | RetroArch APK, cores, maOS touch-control overlay.          |
| `roms/`, `art/`                       | Games and box art (supplied by you).                       |
| `root/`                               | Stock and Magisk-patched boot images of the current phone. |
| `console/config.json`                 | This console's configuration (personal apps, game names), see README. |

Copy them to a USB stick or a cloud folder now and then. Profiles, saves and
settings live on the phone itself (`/sdcard/maOS/saves`, maOS storage).

## 1. PC tools

See README > Requirements: JDK 17+, Android SDK (platform 34, build-tools
34.0.0, cmdline-tools), platform-tools (`adb`, `fastboot`), GitHub CLI (`gh`,
logged in).

## 2. Prepare the phone

1. **Unlock the bootloader** (Xiaomi: Mi Unlock tool on Windows, tied to a Mi
   account, with a waiting period of a few days). It wipes the phone.
2. First start: skip every account (Google, Xiaomi), no SIM card.
3. Settings > About > tap the MIUI version 7 times. Then Developer options:
   USB debugging on, Install via USB on, **MIUI optimization off** (without it
   `adb install` fails), stay awake while charging on.
4. Connect it: `adb devices` must list it (accept the prompt on the phone).
5. Remove the bloatware: `powershell -ExecutionPolicy Bypass -File phone/debloat.ps1`
6. Settings > Accounts: **no account at all** (kiosk mode refuses otherwise).

## 3. maOS and kiosk mode

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1 -Install -Kiosk
```

Builds the shell, installs it, makes it the home screen and the device owner
(kiosk lock), sends the GitHub key, sets landscape. Check: maOS starts, the
phone cannot leave it. The interface updates itself from GitHub right after.

## 4. Games

```powershell
powershell -ExecutionPolicy Bypass -File tools/setup-retroarch.ps1
powershell -ExecutionPolicy Bypass -File tools/games.ps1
```

Then the console's configuration: `adb push console/config.json /sdcard/maOS/config.json`.

RetroArch, its cores, the maOS overlay and settings, then the games and box
art. Check: install Pac-Man from the Boutique, play, the X button comes back
to maOS.

## 5. Root (TV, battery, updates without USB)

Get the phone's exact MIUI version (Settings > About), then:

- the **recovery ROM** of that version from Xiaomi's servers, for example
  `https://cdnorg.d.miui.com/V12.0.3.0.QFGEUXM/miui_LAVENDEREEAGlobal_V12.0.3.0.QFGEUXM_2064030854_10.0.zip`
  (compare its MD5 with a listing such as xmfirmwareupdater.com);
- **Magisk** from https://github.com/topjohnwu/Magisk/releases only.

```powershell
powershell -ExecutionPolicy Bypass -File tools/root.ps1 -Rom <rom.zip> -Magisk <Magisk.apk>          # test boot only
powershell -ExecutionPolicy Bypass -File tools/root.ps1 -Rom <rom.zip> -Magisk <Magisk.apk> -Flash   # for good
```

Then on the console (the script prints it too): Paramètres > Maintenance >
Basculer, open Magisk once (it may restart the phone; Basculer again), Magisk >
Modules > install `Download/maos-root-grant.zip`, back to maOS, Basculer.
Check: Paramètres > Système shows "Limiter la charge" and the power rows.

To undo the root: `adb reboot bootloader` then
`fastboot flash boot root/boot-stock.img` and `fastboot reboot`.

From then on maOS re-applies its system settings at every start (landscape,
wireless display, location, frozen apps, battery limit) and installs new
shells published with `build.ps1 -Publish` by itself.

## 6. Home network and TV

- **Wi-Fi**: connect from maOS (Paramètres > Wi-Fi). Screen mirroring needs
  the console on **2.4 GHz**: this phone cannot open the TV link on 5 GHz. On
  the Livebox, "SSID différent pour 5GHz" = oui, the 2.4 GHz network keeps the
  usual name. (maOS also pins the 2.4 GHz access point when one name covers
  both bands, but the Livebox's band steering overrides it.)
- **TV**: LG webOS "Screen Share" (Miracast). Diffusion app > pick the TV.
- **Elon**: the home server's address (old PC) is reserved in the box's DHCP;
  see `ui/js/apps.js`.

## Another phone

The steps are the same; what may differ:

- **Unlock and ROM**: its own unlock procedure and its own ROM for step 5.
  `tools/root.ps1` detects A/B and legacy system-as-root by itself.
- **WebView**: maOS is written for WebView 83 (2020) and newer.
- **MIUI launcher**: `Kiosk.java` hides `com.miui.home`; another brand's
  launcher keeps working behind maOS (harmless, or add its package there).
- **Frozen apps**: `SystemSetup.java` lists Xiaomi packages; others are
  skipped without error.
- **Battery limit**: `Battery.java` tries `charging_enabled`,
  `battery_charging_enabled`, then `input_suspend`; on another kernel the
  switch may be named differently (check `/sys/class/power_supply/battery`).
- **Screen mirroring**: Miracast must be supported (Settings > Cast); the
  2.4 GHz rule may not apply.
