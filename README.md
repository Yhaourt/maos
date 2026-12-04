# maOS

maOS is a home-screen "console OS" for an old Android phone (Redmi Note 7,
crDroid 13.1, Android 17): turn the phone on and maOS shows up full screen, with a
Switch-like menu, very rounded and soft, and the apps you choose. You publish
new versions whenever you want; consoles download them by themselves.

**Install it on a phone:** open https://maattisc.github.io/maos/ in Chrome or
Edge on a computer, and follow the steps (no account, nothing to install).

**maOS Serveur** (optional): a household's own server keeps every console's
saves, shares the family's games, and is managed from a phone (a page signed
into by QR code) with alerts when something goes wrong. One command installs
it on Ubuntu or Debian: `server/README.md`.

maOS is first the family's console: a Redmi Note 7 on crDroid, rooted, set up
by cable (`docs/CRDROID.md`). Why it is built this way: `docs/DECISIONS.md`.

## Layout

| Path              | Content                                                      |
|-------------------|--------------------------------------------------------------|
| `ui/`             | The maOS interface (HTML/CSS/JS): home, Bibliothèque, settings |
| `ui/js/apps.js`   | The catalog: every app and free game maOS can install        |
| `ui/js/*.js`      | One file per part: `core` (shared, profiles), `home`,        |
|                   | `library` (games, saves), `cast` (Diffusion), `profiles`, `settings`, `main` |
| `android/`        | The Android shell: launcher app that hosts the UI            |
| `build.ps1`       | Builds the shell APK, optionally installs it on the phone    |
| `release.ps1`     | Publishes a new UI version as a GitHub Release               |
| `tools/serve.ps1` | Tiny local web server to preview the UI on the PC            |
| `tools/pack-game.ps1` | Makes a game package (.mgame): the game, its info and box art (docs/PACKAGES.md) |
| `tools/pack-app.ps1` | Makes a custom app package (.mapp): a web app's name, address, colours, drawing |
| `tools/push.ps1` | Sends game and app packages and the console's config.json to the console |
| `tools/fetch-libs.ps1` | Downloads the libraries the shell builds with (LibretroDroid) |
| `tools/link-server.sh` | Links the plugged-in console to the household's server from Linux or macOS (`.ps1`: Windows) |
| `tools/boot/`     | Draws maOS's start-up screens (splash, boot animation)       |
| `tools/showcase/capture.py` | Captures maOS's real screens for the showcase (the console in 3D), with a stand-in console; `covers.json`: its box art |
| `tools/magisk-grant/` | Once per rooted phone: lets maOS use root, even after a reinstall |
| `server/admin.html`, `server/admin/js/` | maOS Admin: the server's page, and by cable (WebUSB) at https://maattisc.github.io/maos/admin/: install maOS, games, packs |
| `installer/`      | `qr.html` (install from a reset phone's welcome screen); the old installer now points to maOS Admin |
| `site/`           | The showcase page (the console in 3D), published with the installer by `.github/workflows/installer.yml` |
| `docs/REBUILD.md` | Rebuild a console from a bare phone, step by step            |
| `docs/MPACK.md`   | Packs and codes, and maOS Admin (design, not built yet)      |
| `docs/DECISIONS.md` | Why maOS is the way it is: every decision, newest first     |
| `docs/CRDROID.md` | The family console on crDroid: files, steps, result          |

## How it works

- The **shell** (`com.maos.launcher`) is a tiny Android app set as the home
  screen. It shows the UI full screen, keeps the screen on, hides the Android
  bars and exposes battery, Wi-Fi, vibration, brightness, media volume and
  the game saves to the UI
  (`window.MaOS`).
- **Two parts, two version numbers**: the **UI** (`ui/`, `0.9.x`, shown as
  "Interface" in Paramètres > Système) and the **shell** (`android/`,
  `0.4.x`, shown as "Base Android"). Most changes are UI only.
- The **UI** ships inside the APK, and is replaced by newer versions
  downloaded from this repository's Releases (tags `vX.Y.Z`, asset
  `maos-ui-X.Y.Z.zip`). The shell checks at startup, every 6 hours, and from
  Paramètres > Système > Vérifier. The same check also looks for a newer
  shell (tags `shell-vX.Y.Z`, asset `maos-shell-X.Y.Z.apk`, made by
  `build.ps1 -Publish`): the rooted console installs it by itself and
  restarts maOS. Without root, shells still go through `build.ps1 -Install`.
- On the **rooted** console the shell also re-applies the system settings
  at every start (landscape, wireless display, location, frozen apps),
  keeps the battery charge limit (80 %), connects TVs (Diffusion app) and
  powers off or restarts the console. See `docs/REBUILD.md`.
- **Apps** are separate projects. maOS lists them in its Bibliothèque
  (`ui/js/apps.js`) and opens them, for now as web apps served on the home
  network. "Installing" one only puts it on the shelf: nothing is downloaded.

The phone's WebView is version 83 (2020): write the UI for Chrome 83 (no CSS
`inset`, no flexbox `gap`, no ES modules).

## Requirements (Windows PC)

- JDK 17+ (`javac`, `keytool`)
- Android SDK in `%LOCALAPPDATA%\Android\Sdk`: `platforms;android-34`,
  `build-tools;34.0.0`, `cmdline-tools;latest`
- Android platform-tools (`adb`)
- GitHub CLI (`gh`), logged in, for releases

## Build and install the shell

Phone connected over USB, USB debugging on:

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1 -Install
```

The first build creates the signing key in `android/keystore/` (ignored by
git). **Back it up**: every future shell must be signed with it.

## Updates from GitHub

The repository is public: consoles download updates without a key. A copy
kept private (a fork) needs a read-only key:

1. On GitHub: Settings > Developer settings > Fine-grained tokens >
   Generate new token. Repository access: only `maos`. Permissions:
   Contents read-only.
2. Paste it alone in `android/keystore/github-token.txt`.
3. Run `build.ps1 -Install`: the key is sent to the console.

## Checks

Every pull request runs `.github/workflows/ci.yml`: the server's tests
(`server/tests`, Python's standard library, on the oldest and newest Python),
shellcheck, the JavaScript's syntax (`tools/check-js.sh`, the inline scripts
too, and maOS Admin's bricks, `tools/ci/js-test.mjs`) and the Android
shell compiled up to d8 (`tools/ci-android.sh`, Linux). By hand:

```sh
python3 -m unittest discover -s server/tests -v
sh tools/check-js.sh
ANDROID_HOME=~/Android/Sdk sh tools/ci-android.sh
```

## Publish a new version

No PC needed: raise the version on main and `.github/workflows/release.yml`
builds and publishes it; consoles install it by themselves (or Paramètres ›
Système › Vérifier).

- **Interface** (most changes): the same version in `ui/version.json` and
  `ui/version.js` (the CI checks they agree) -> release `v<version>`.
- **Android shell**: `versionName` and `versionCode` in
  `android/AndroidManifest.xml` -> release `shell-v<version>`, the APK built
  on Linux (`tools/ci-android.sh --apk`) and signed with the maOS key.

The signing key never leaves the repository's encrypted secrets. Set them
once, from the PC that holds `android/keystore/` (GitHub CLI logged in):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("android\keystore\maos.jks")) | gh secret set MAOS_KEYSTORE_B64 --repo maattisc/maos
Get-Content android\keystore\password.txt -Raw | gh secret set MAOS_KEYSTORE_PASSWORD --repo maattisc/maos
```

(Or on GitHub: Settings › Secrets and variables › Actions › New repository
secret, the same two names.) Without them the interface is still published,
and the shell waits for the PC as before:

```powershell
powershell -ExecutionPolicy Bypass -File release.ps1 -Version 0.2.0 -Notes "What changed"
powershell -ExecutionPolicy Bypass -File build.ps1 -Publish
```

## Preview the UI on the PC

```powershell
powershell -ExecutionPolicy Bypass -File tools/serve.ps1 -Port 8081 -Root ui
```

Then open `http://localhost:8081/`.

## Retro games

Games run inside maOS: its emulators are built in (libretro cores through
LibretroDroid, see `docs/EMULATORS.md`), with maOS's touch controls, a pause
menu and saves per profile. No other app to install.

**Adding a game or a custom app** (a web app, like the home server's) works
the same way: make its package on the PC (`tools/pack-game.ps1`,
`tools/pack-app.ps1`), then send it with `tools/push.ps1`. See
`docs/PACKAGES.md`.

- **Your own games** (never in git, never in maOS): every game file in maOS's
  folder, `Android/data/com.maos.launcher/files/roms` (visible when the phone
  is plugged into a computer), shows up on the home by itself (the automatic
  library), its console from the extension (.nes, .gb, .gbc, .md/.bin/.gen,
  .sms, .gg). Its name comes from the file ("super-mario.nes" -> "Super Mario"),
  or from the console's `config.json` (below). Box art: `art/<file name>.png`
  next to `roms/` (copy them there with the phone plugged in). The old shared
  `/sdcard/maOS` is still read on consoles set up before.
- **Free games** (their authors allow redistribution): listed in
  `ui/js/apps.js` with `download`, the Bibliothèque downloads them.
- **Emulators**: downloaded once by the console from libretro's own server,
  into maOS's private storage.

Each profile has its own saves (`saves/<profile>/` in maOS's folder): the
game's own save (`.srm`, kept whenever the game stops) and the pause menu's
save (`.state`).

## The console's configuration

`console/config.json` (git-ignored), written by hand and sent by
`tools/push.ps1` to maOS's folder (`Android/data/com.maos.launcher/files`;
the older `/sdcard/maOS/config.json` is still read), holds what belongs to
one console:

```json
{
  "modules": { "retro": true, "freeGames": true, "apps": true, "cast": true },
  "games": { "zelda": { "name": "The Legend of Zelda", "artPosition": "50%" } }
}
```

Every key is optional: without the file, every module is on. `games` gives a
game (its id) another name and its box art's crop in the square home tile.
Custom apps are app packages now (docs/PACKAGES.md); an older `apps` list in
the config is still read.

## Phone preparation

Full procedure, from a bare phone to the rooted crDroid console:
`docs/REBUILD.md` (overview) and `docs/CRDROID.md` (tested commands).

## License

maOS is free software under the GNU GPL v3 (`LICENSE`). It embeds LibretroDroid (GPL-3.0) and runs libretro cores; Inter (OFL) keeps its own license.
