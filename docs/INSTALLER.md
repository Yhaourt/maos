> **Superseded (2026-12-02):** the installer's work is now in maOS Admin by
> cable (https://maattisc.github.io/maos/admin/, `server/admin/js/cable.js`
> and `install.js`, `docs/MPACK.md`). `installer/qr.html` stays. The design
> notes below are kept as history.

# maOS Installer (design)

Goal: anyone, even non-technical, turns an old Android phone into a maOS
console. Open source, no server.

## Decisions

- **Format: a web page** (GitHub Pages, static), talking to the phone over
  **WebUSB** (adb protocol in the browser, e.g. the ya-webadb / Tango
  library). Nothing to install; Windows, macOS, Linux, ChromeOS. Needs Chrome
  or Edge. Some Windows + Xiaomi setups need a USB driver: the page explains.
- **Modules offered**: Jeux rétro (RetroArch, cores, maOS touch overlay,
  sending your own games), Jeux gratuits (Boutique homebrews), Applis perso
  (your own web apps: name, address, colour), Diffusion télé.
- **Root: an advanced, optional section** with a per-brand unlock guide. The
  base install (maOS, kiosk, games) never needs root or an unlocked
  bootloader. Xiaomi unlocking needs Mi Unlock (cannot be automated).

## Wizard

1. Welcome: what the phone becomes, what is needed (cable, 15 min).
2. Prepare the phone: developer options, USB debugging, remove accounts
   (illustrated per brand).
3. Connect: detect the phone, check Android version, model, accounts left.
4. Choose: profiles (names, colours), admin code, modules, Wi-Fi (optional).
5. Install: maOS APK, RetroArch if chosen, device owner (kiosk), settings.
6. Games: drag ROMs onto the page; platform from the extension, cleaned
   name, pushed to `/sdcard/maOS/roms`. Usable again later to add games.
7. Advanced (optional): root and power-user options.

## What maOS needs first

1. **Configuration instead of code**: the installer writes
   `/sdcard/maOS/config.json` (modules, profiles, custom apps); maOS reads it
   at start. Nothing household-specific stays in `ui/js/apps.js` (Elon's
   address becomes a custom app in the config).
2. **Automatic game library**: maOS lists the games found in
   `/sdcard/maOS/roms` (platform from the extension, name from the file,
   box art if present). The built-in catalog keeps only the free Boutique
   games and maOS's own apps.
3. **Public repository and unsigned-token updates** before anyone else
   installs it (today: private repo + read-only token).

## Order

1. maOS prerequisites above (useful on their own).
2. Minimal installer: detect, install maOS, kiosk, send games. Tested on the
   current console, then on the spare phone.
3. Polish: illustrated per-brand guides, advanced section.

## Existing scripts it replaces

`build.ps1 -Install -Kiosk`, `tools/setup-retroarch.ps1`, `tools/games.ps1`,
`tools/root.ps1` do these steps today from a Windows PC with adb.

## Status (2026-11-29)

First version in `installer/` (`index.html`, `installer.js`, `adb.js`, `installer.css`),
tested end to end on the Redmi Note 7 from Chrome on Windows: connect and
authenticate, read the phone, install maOS (APK from `installer/files/`,
git-ignored, copied from `build/`), kiosk, `config.json`, games by drag and
drop, maOS reloads by itself (`--ez maos_reload true`, shell 0.4.23+).

- `adb.js` is our own adb client over WebUSB: the Tango libraries lost their
  packets with this phone (only CNXN went out, nothing came back), while raw
  WebUSB worked. Debug view: `installer/?debug`.
- A phone locked in kiosk mode hides "Allow USB debugging?": switch it to
  maintenance first (the page says so after 20 s).
- The PC's own `adb` must be stopped (`adb kill-server`): it holds the phone.
- Local preview: launch config `maos-installer` (tools/serve.ps1 on the repo
  root, port 8082; it refuses keystore/, root/, console/ and .git/).

RetroArch: maOS installs it itself (shell 0.4.25, RetroSetup.java): official APK
from buildbot.libretro.com, silent install as device owner, first start from its
menu (unpacks its files), then the cores (sideload, RetroArch closed between),
then the touch controls (in the APK). Tested from scratch on the console.

Online: https://maattisc.github.io/maos/ (GitHub Pages, built by
`.github/workflows/installer.yml` with the newest `shell-v*` release APK; it
runs again on every push to the installer and every published release).

## Without root (shell 0.4.26)

What a phone installed by the installer gets, no root and no unlocked
bootloader:

| Feature | How |
|---|---|
| Landscape, location, wireless display kept at every start | permission `WRITE_SECURE_SETTINGS` + appop `WRITE_SETTINGS`, granted by the installer (SystemSetup.java) |
| Fewer background apps (fluidity) | installer step "Alléger le téléphone": `pm uninstall -k --user 0` of `brands.js` (Xiaomi for now), reversible |
| Real sleep, restart | device owner: `lockNow()`, `reboot()` (Owner.java) |
| maOS and RetroArch updates without a cable | device owner: silent `PackageInstaller` install (Owner.java; maOS is test-only, so `INSTALL_ALLOW_TEST` is set) |
| TV | Android's Cast list, then back to maOS; stop from maOS |

Root only: TV connected in one tap (CastHelper), battery charge limit,
switching off. The maOS self-update without root is not tested yet (this
console is rooted, root goes first).

## Two levels: maOS and maOS complet (vision, 2026-11-29)

**maOS (basic)**: the web installer above. A cable, a few clicks, no root, no
unlocked bootloader. The console then does everything by itself (kiosk,
RetroArch, games, updates). This is the door for the curious with no technical
background, and it must be excellent on its own: root features are bonuses,
never something a basic user feels is missing.

**maOS complet (advanced)**: for those who liked it and want more. Root gives
the TV in one tap, the battery charge limit, a lighter phone (frozen apps),
real switching off. An advanced installer automates what can be:

| Step | Automated? |
|---|---|
| Unlock the bootloader | Pixel, Motorola, Sony, OnePlus: yes (`fastboot flashing unlock`, WebUSB fastboot like Google's flash tool). Xiaomi: no, Mi Unlock (Windows tool, Xiaomi account, imposed wait): guided step by step. Samsung: hard (Odin, no US models). Recent Huawei: impossible |
| Back up the console first | yes: unlocking wipes the phone, so `/sdcard/maOS` (games, saves) goes to the PC and comes back |
| Install Magisk | yes per supported model: official firmware, its boot image patched by Magisk on the phone (works without root), flashed over WebUSB fastboot |
| Give maOS root | yes: the installer asks su (one "Accorder" tap in Magisk) and puts the root keeper in place (`tools/magisk-grant/maos-root.sh`), which gives root back to maOS after every reinstall |

Rules: downloads only from official sources (Magisk from its GitHub, firmware
from the maker), nothing hosted (no server); a list of tested models rather
than "works everywhere" (a wrong boot image can block a phone); the Redmi Note
7 first (`tools/root.ps1` does it by hand today), then models one by one.

Status: the last step (Magisk already there → maOS gets root) is automatic in
the installer ("Dernière touche": one "Accorder" tap, skipped if refused). Flashing comes next, tested on a phone
that is not rooted yet.

## Plain words (2026-11-29)

The installer is written for someone who knows nothing about phones: no
technical word on screen (root, Magisk, adb, kiosk, emulator, RetroArch...),
good defaults instead of questions (the phone shows only maOS, lighter phone:
under "Plus d'options"), per-brand steps in the phone's own words, errors that
say what to do. A phone with maOS gets a menu instead: add games, change what
is on the console, "Réparer maOS" (reinstall, nothing lost), remove maOS (one
choice: keep games and saves).

## Lightening incident (2026-11-29)

A Redmi Note 7 installed with "Alléger le téléphone" did not start again after a
restart: endless MIUI recovery, even with the stock boot image flashed back;
Android never got far enough for adb. Wiped. The list then had the 72 apps of
`phone/debloat.ps1` (tested over many restarts on the console) plus the 9 that
maOS only *freezes* when rooted (Play Store, camera, Find device, Xiaomi cloud
and push...): removed for the user instead of frozen, one of them breaks MIUI's
start. They are out of `brands.js`; lightening stays off in the installer until
a phone lightened with the 72 is restarted successfully. Rule: any change to
the list is tested with a restart before it ships.
