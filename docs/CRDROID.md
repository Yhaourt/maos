# The family console on crDroid (Redmi Note 7, lavender)

Decision: docs/DECISIONS.md, "crDroid replaces MIUI on the family console".
Done on 2026-11-30, from MIUI 12.0.3 EEA (bootloader already unlocked).

## Files (git-ignored `root/crdroid/`, all checked against official checksums)

| File | From | Check |
|---|---|---|
| `crDroidAndroid-17.0-20261110-lavender-v13.1.zip` (1.44 GB) | crdroid.net/lavender/13 → SourceForge | SHA-256 `faf361019d92e98181523b8999ef6dad93917da05ee15fbee1b58cd17e1d50e6` |
| `OrangeFox-R11.3_1_kernel_419-lavender.zip` (70 MB, `recovery.img` inside) | orangefox.download (the recovery crDroid links to; kernel 4.19, dynamic partitions) | MD5 `a8ccb1e21a22e032744fd956c394480f` |
| `fw_lavender_miui_LAVENDERGlobal_V12.5.3.0.QFGMIXM_0baf420181_10.0.zip` (64.5 MB, firmware only) | xmfirmwareupdater.com → GitHub XiaomiFirmwareUpdaterReleases | MD5 `0f9ce49367268cf99e6a55a4ed5a2b8f` |

## Steps (everything from the PC; the phone plugged in)

1. `adb reboot bootloader`, then `fastboot flash recovery recovery.img` and
   **`fastboot boot recovery.img`**. (`fastboot reboot recovery` boots MIUI on
   this phone, and MIUI puts its own recovery back.)
2. OrangeFox asks for the data password (MIUI's encryption): ignore it, the
   data is formatted anyway. Its screen locks after a while: swipe; adb may go
   "offline" meanwhile: replug the cable, `adb kill-server`.
3. From OrangeFox's root shell (`adb shell`, its `twrp` command):
   - `adb push OrangeFox…zip /tmp/of.zip`, `twrp install /tmp/of.zip`
     (installs OrangeFox for good; it restarts by itself)
   - `adb push fw_…zip /tmp/fw.zip`, `twrp install /tmp/fw.zip` (firmware V12.5.3.0)
   - `twrp format data`
   - `twrp sideload`, then on the PC `adb sideload crDroidAndroid-…zip`
     ("Process ended with no errors"; the phone moves to dynamic partitions)
   - `adb reboot`: the first boot takes a few minutes.
4. crDroid's setup wizard, on the phone: French, Wi-Fi, location on (maOS needs
   it to see Wi-Fi names), enhanced location off, **3-button navigation** (edge
   gestures would fire "back" in games), no account, no lock.
5. Developer options (About › tap "Build number" 7 times) › USB debugging.
6. maOS by cable (no MIUI restrictions any more):
   `adb install -r -t build/maos.apk`, `cmd package set-home-activity`, the
   `pm grant` / `appops` of `build.ps1 -Install`, then
   `dpm set-device-owner com.maos.launcher/.AdminReceiver`.
   (`wm set-fix-to-user-rotation` no longer exists on Android 17: harmless.)

## Result

crDroid 13.1, Android 17 (SDK 37), web engine (WebView) 156, no account. maOS
0.4.37 device owner, kiosk, Wi-Fi seen, updated itself to UI 0.9.44 at once.
The Novatek touchscreen works.

## Going back

MIUI or LineageOS 18.1 need Xiaomi's full fastboot ROM first (the partitions
are dynamic now). crDroid is updated by hand (see "Updating crDroid" below):
its own updater is frozen.

## Root (Magisk v31.1, same evening)

1. `Magisk-v31.1.apk` from github.com/topjohnwu/Magisk (SHA-256
   `89cefac0a318afa39fb3880c45c87b036c05bc1ebf02a7a715b7f8d7c26ac6e7`), kept in
   git-ignored `root/magisk/` with crDroid's own `boot.img` (from the ROM zip:
   `boot-crdroid-13.1-20261110-stock.img`, to go back).
2. Patched from the PC, no root needed: Magisk's `magiskboot`, `magiskinit`,
   `magisk`, `init-ld` (the APK's `lib/arm64-v8a/lib*.so`), `boot_patch.sh` and
   `util_functions.sh` pushed to `/data/local/tmp/mg`, then
   `BOOTMODE=false PREINITDEVICE=mmcblk0p66 sh boot_patch.sh boot.img`.
   **PREINITDEVICE is needed**: without it Magisk logs "preinit dir not found"
   and never puts `su` in the command path. `mmcblk0p66` comes from
   `/debug_ramdisk/magisk --preinit-device` on a first patched boot. In Git
   Bash, `MSYS_NO_PATHCONV=1` (or adb paths become Windows paths).
3. `fastboot flash boot boot-crdroid-13.1-20261110-magisk-v31.1.img`, `adb install
   Magisk-v31.1.apk`; maOS in maintenance mode, Magisk opened from the PC (`am
   start -n com.topjohnwu.magisk/.ui.MainActivity`; maOS is the home screen, so
   there is no icon): "Additional setup" › OK, it restarts. `su` is then in
   `/product/bin` (first folder of PATH on this Android).
4. In Magisk › Superuser: maOS and Shell allowed (a first prompt that timed
   out is remembered as "deny"). From the PC, as root: the root keeper
   (`tools/magisk-grant/maos-root.sh`) into `/data/adb/service.d`, then the
   Shell policy deleted. maOS: battery limit 80 % running, system setup as root.
   maOS 0.4.38 also looks for `su` in `/product/bin` (`isRooted`).

## Updating crDroid (by hand)

crDroid's updater (`org.lineageos.updater`) is frozen by maOS (shell 0.4.44,
tested with a restart): an update replaces boot.img, so Magisk and root go
with it, and with root the battery limit, the frozen apps and the system
setup. To update, from the PC, when there is time to repair:

1. Download the new crDroid zip for lavender, check its checksum, keep it in
   `root/crdroid/`.
2. Step 3 of "Steps" without `format data` (sideload from OrangeFox).
3. Patch the new zip's `boot.img` with Magisk as in "Root" step 2, flash it
   (step 3); keep the stock and patched images in `root/magisk/`.
4. Restart: Paramètres › Système › Accès root must say "Actif".

If root is ever lost anyway, maOS says so: "Accès root: Perdu" in Paramètres ›
Système and a notice at start (`RootCheck`), and the log
`Android/data/com.maos.launcher/files/logs/maos.log` notes it.

## Lighter console: apps frozen (same evening)

Memory before: 2.7 GB in all, about 0.9 GB available (`MemAvailable`), with
crDroid's own home screen (Trebuchet, 83 MB), settings search (50 MB), doze,
weather, backup and game-overlay services loaded for nothing.

32 apps frozen (`pm disable-user --user 0`: still installed, nothing deleted),
listed with the reason for each in `SystemSetup.FROZEN`: crDroid's home screen
(maOS is the home), camera, gallery, calendar, contacts, dialer, messages,
browser, music, recorder, calculator, clock, FM radio, logcat viewer, easter
egg, screen savers, live wallpapers, printing, backups (Seedvault, contacts),
crDroid's game overlay, weather, floating windows and sidebar, theme store,
Google camera test app, back-tap gesture, settings search, SIM toolkit, avatar
picker.

Kept on purpose: keyboard (Wi-Fi passwords), settings, documents (file
picker), Bluetooth, sound and AudioFX, telephony and network services (more
delicate), Magisk, WebView, the Lineage settings and device services.
crDroid's updater was kept at first, then frozen (shell 0.4.44, restart
tested): see "Updating crDroid".

Checked with a full restart: the phone came straight back to maOS, root and
battery limit working, no crash. Memory available after: about 1.1 GB
(+230 MB for the games).

maOS 0.4.39 freezes the same list at every start (as root, a missing package
is skipped) and enables all of it again when maOS is removed (`undo`, so the
phone gets its home screen back). By hand: `adb shell pm enable <package>`.
Rule (see the lightening incident in docs/DECISIONS.md): any change to the
list is tested with a restart first.

## Start-up 100 % maOS (same evening)

From the power button on, only maOS shows, on maOS's light background
(`#f4f5f8`, the "Doux" look): no Redmi logo, no "unlocked" padlock, no crDroid
animation, no black screen.

**Splash** (the first screen, drawn by the bootloader). The `splash` partition
(`/dev/block/by-name/splash`, 64 MB) is a `DDPH` header then four 1080 x 2340
BMP images (24 bpp, bottom-up), one after the other from offset 16384:
0 = boot logo, 1 = Fastboot rabbit, 2 = "The system has been destroyed",
3 = boot logo on an unlocked phone (with a padlock, the one this phone shows).
`tools/boot/make-boot-art.ps1` rewrites only the pixels of images 0 and 3
with maOS's logo (the four dots, the top one blue), in place: offsets,
headers and sizes stay the bootloader's. Checked: exactly two images' worth
of bytes changed. Written from recovery (`dd` to `by-name/splash`), read back
identical. Backup: `root/splash/splash-stock.img` (SHA-256 `6a129b1c…6ba13d8`);
to go back: `dd` it to the partition, or `fastboot flash splash splash-stock.img`.

**Boot animation.** The same script draws `bootanimation.zip` (1080 x 2340,
30 frames a second, stored): part0 once, the four dots popping in one after
the other (the blue one first); part1 in a loop until Android has started,
the blue dot breathing. Installed as a Magisk module, nothing changed in the
system: `/data/adb/modules/maos-boot/system/product/media/bootanimation.zip`
(+ `module.prop`), which Magisk puts over crDroid's
`/product/media/bootanimation.zip`. Remove the module (Magisk app, or delete
the folder) to get crDroid's back.

Images are made on the PC with System.Drawing (no other tool); the generated
files are kept in git-ignored `root/splash/`.
