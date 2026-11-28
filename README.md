# maOS

maOS is a home-screen "console OS" for an old Android phone (Redmi Note 7,
MIUI 12, Android 10): turn the phone on and maOS shows up full screen, with a
Switch-like menu, very rounded and soft, and the apps you choose. You publish
new versions whenever you want; consoles download them by themselves.

## Layout

| Path              | Content                                                      |
|-------------------|--------------------------------------------------------------|
| `ui/`             | The maOS interface (HTML/CSS/JS): home, store, settings      |
| `ui/js/apps.js`   | The Store catalog: every app maOS can "install"              |
| `ui/js/*.js`      | One file per part: `core` (shared, profiles), `home`,        |
|                   | `store`, `library`, `profiles`, `settings`, `keyboard`, `main` |
| `android/`        | The Android shell: launcher app that hosts the UI            |
| `build.ps1`       | Builds the shell APK, optionally installs it on the phone    |
| `release.ps1`     | Publishes a new UI version as a GitHub Release               |
| `phone/`          | Phone preparation (MIUI debloat)                             |
| `tools/serve.ps1` | Tiny local web server to preview the UI on the PC            |

## How it works

- The **shell** (`com.maos.launcher`) is a tiny Android app set as the home
  screen. It shows the UI full screen, keeps the screen on, hides the Android
  bars and exposes battery, Wi-Fi, vibration and brightness to the UI
  (`window.MaOS`).
- The **UI** ships inside the APK, and is replaced by newer versions
  downloaded from this repository's Releases (tags `vX.Y.Z`, asset
  `maos-ui-X.Y.Z.zip`). The shell checks at startup, every 6 hours, and from
  Paramètres > Rechercher une mise à jour. The previous version is kept.
- **Apps** are separate projects. maOS lists them in its Store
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

Phone connected over USB, USB debugging on, MIUI optimization off:

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1 -Install
```

The first build creates the signing key in `android/keystore/` (ignored by
git). **Back it up**: every future shell must be signed with it.

## Updates from GitHub

The repository is private, so the console needs a read-only key:

1. On GitHub: Settings > Developer settings > Fine-grained tokens >
   Generate new token. Repository access: only `maos`. Permissions:
   Contents read-only.
2. Paste it alone in `android/keystore/github-token.txt`.
3. Run `build.ps1 -Install`: the key is sent to the console.

## Publish a new version

```powershell
powershell -ExecutionPolicy Bypass -File release.ps1 -Version 0.2.0 -Notes "What changed"
```

## Preview the UI on the PC

```powershell
powershell -ExecutionPolicy Bypass -File tools/serve.ps1 -Port 8081 -Root ui -NoRobot
```

Then open `http://localhost:8081/`.

## Phone preparation

`phone/debloat.ps1` removes MIUI bloatware for the user (reversible with
`-Restore`).
