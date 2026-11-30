# maOS as a system app (Magisk module)

maOS normally runs as an ordinary app (device owner, root through `su`). The
Magisk module `maos-system` makes it a **privileged system app** without
touching the system itself: the APK in `/system/priv-app/MaosLauncher`, its
permission list in `/system/etc/permissions`. Removing the module puts the
phone back as it was.

## What it brings

| Privileged permission | Used for |
|-----------------------|----------|
| `WRITE_SECURE_SETTINGS` | already granted by adb; listed so the system app keeps it |
| `BLUETOOTH_PRIVILEGED` | maOS confirms a controller's pairing itself (`Controllers`): Android's confirmation window never shows, the kiosk stays closed (without the module, the window is let through the kiosk for the pairing) |

Not used on purpose: `INSTALL_PACKAGES` (as device owner maOS already
installs its updates without a prompt), `REBOOT` (one `su` call less is not
worth one more privilege), `DEVICE_POWER` (signature only: a system app
does not get it).

## The danger, and the guard

crDroid enforces privileged permission lists
(`ro.control_privapp_permissions=enforce`): a system app that asks for a
privileged permission missing from its list **stops the phone from
booting**. A later maOS update installed over the module (an update of a
system app) is held to the same list. So:

- `android/system-app/privapp-permissions-com.maos.launcher.xml` is the list;
- `build.ps1` refuses to build an APK whose `AndroidManifest.xml` asks for a
  privileged permission missing from it ("Checking privileged permissions");
- any change to the list or the manifest's permissions: restart the console
  with it before shipping (as for the frozen apps).

## Root and SELinux

As a system app, maOS runs in SELinux's `priv_app` domain (`priv_app_36` on
Android 17) instead of `untrusted_app`, and Magisk 31.1 does not let that
domain reach its daemon: `su` was refused (`avc: denied { connectto } ...
tcontext=u:r:magisk:s0`), so the battery limit, the frozen apps and the
system setup stopped (RootCheck said "denied"). The module carries the
rules that allow it (`android/system-app/sepolicy.rule`).

Magisk merges every module's rules into **one** file read at boot,
`/data/unencrypted/magisk/sepolicy.rule` (the "preinit dir"), and writes it
when a module is installed from the Magisk app. A rule file added to a
module by hand afterwards is not picked up: put it in that file too (from
OrangeFox, as root: `adb push android/system-app/sepolicy.rule
/data/unencrypted/magisk/sepolicy.rule`), then restart. Installed from the
Magisk app, the module brings its rules itself.

## Make and install

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
powershell -ExecutionPolicy Bypass -File tools/system-app/make-module.ps1
```

`build/maos-system.zip`, then on the console: maOS in maintenance mode,
Magisk › Modules › Install from storage › the zip (copied to the phone
first), restart. Check after the restart: `adb shell dumpsys package
com.maos.launcher` shows `flags=[ SYSTEM ... UPDATED_SYSTEM_APP ]`,
`PRIVILEGED` and `android.permission.BLUETOOTH_PRIVILEGED: granted=true`;
maOS starts, still device owner (`adb shell dpm list-owners`); Paramètres ›
Système says "Accès root: Actif"; pairing a controller shows no window
(log: "controllers: pairing confirmed by maOS").

Installed on the family console on 2026-11-30 (shell 0.4.44): checked after
the restart as above (root after the SELinux fix); a DualSense paired with
no window.

## Going back

Magisk › Modules › maos-system › remove, restart. If the phone does not
start: OrangeFox › File manager › delete `/data/adb/modules/maos-system`,
restart (or boot Magisk's safe mode, which turns every module off).
