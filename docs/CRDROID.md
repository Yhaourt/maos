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
are dynamic now). crDroid updates itself (Settings › System › Updater), or
again with step 3 without `format data`.
