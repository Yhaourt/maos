# Packages: adding games and apps

Everything this console gets beyond maOS itself (your games, custom apps
like the home server's) is added the same way:

1. **Make its package on the PC**: one file that holds it and everything
   about it.
   - a game: `tools/pack-game.ps1` → `packages/<id>.mgame`
   - a custom app: `tools/pack-app.ps1` → `packages/<id>.mapp`
2. **Send it**, console plugged in: `tools/push.ps1`. It copies the packages
   (and `console/config.json`) into maOS's folder and reloads maOS, which
   opens them by itself.
3. **Remove it** from the console in the Bibliothèque (Désinstaller).

A package is a zip, flat (no folders), named after its id: lowercase letters,
digits and dashes. Both kinds are made in one folder, `packages/` (git-ignored); `tools/push.ps1` sends each where maOS expects it on the console (games to `files/roms`, apps to `files/apps`).

## Game package (.mgame)

| Entry        | What                                                              |
|--------------|-------------------------------------------------------------------|
| `game.json`  | the game's info (below), required                                 |
| `<id>.<ext>` | the game itself: `.nes`, `.gb`, `.gbc`, `.gba`, `.sfc`, `.smc`, `.md`, `.sms`, `.gg`, `.nds`; required |
| `cover.png`  | its box art (jaquette); the title screen when there is no box art |
| `title.png`  | its title screen (optional)                                       |
| `snap.png`   | a screenshot (optional)                                           |

```json
{
  "format": 1,
  "id": "zelda",
  "name": "The Legend of Zelda",
  "platform": "nes",
  "rom": "zelda.nes",
  "year": "1987",
  "players": "1",
  "artPosition": "50%"
}
```

Only `format`, `id`, `name`, `platform` and `rom` are required. `rom` must be
`<id>.<ext>`. `artPosition` (optional) is the vertical crop of the box art
in the square home tile (CSS %).

```powershell
powershell -ExecutionPolicy Bypass -File tools/pack-game.ps1 -Rom roms/zelda.nes
```

`tools/pack-game.ps1` recognises the game by its checksum (CRC32) in the
libretro database's No-Intro list, takes its year and number of players from
the same database (or another version of the same game), and its box art,
title screen and screenshot from libretro-thumbnails (the pictures RetroArch
shows). Options: `-Id`, `-Name` (the name shown), `-Title` (exact No-Intro
title when the checksum is unknown: hacks, homebrews), `-Cover` (a picture of
your own; `art/<id>.png` is used too). The database files are cached in
`tools/cache/` (git-ignored).

On the console (`GamePackages.java`, shell 0.4.41+): packages arrive in
`files/roms`; when maOS lists its games, each is opened: the game to
`roms/<id>.<ext>`, the pictures to `art/<id>.png`, `art/<id>.title.png`,
`art/<id>.snap.png`, the info to `info/<id>.json`; then the package is
deleted. A newer package of the same game replaces it; the saves stay (they
are per profile). Uninstalling removes the game, its pictures and its info.

The home shows the box art in the game's square tile; the Bibliothèque shows
it whole, and in the panel of the game in focus its name, console, year,
players, title screen and screenshot.

## App package (.mapp)

A custom app is a web app of this console: an address maOS opens full screen
(the home server's page, a site), with its own tile.

| Entry       | What                                                          |
|-------------|---------------------------------------------------------------|
| `app.json`  | the app's info (below), required                              |
| `icon.svg` or `icon.png` | the drawing in the middle of its tile (optional; white on the tile's colours looks best) |
| `cover.png` | a picture over the whole tile instead (optional)              |

```json
{
  "format": 1,
  "id": "elon",
  "name": "Elon",
  "url": "http://192.168.1.36:8080/console/",
  "colors": ["#ff8a8a", "#ff5d73"],
  "icon": "smile"
}
```

`url` (http or https) is required. `icon` names one of maOS's drawings
(`smile`, `globe`); with neither `icon` nor a picture, the tile shows the
name's first letter.

```powershell
powershell -ExecutionPolicy Bypass -File tools/pack-app.ps1 -Name "Elon" -Url "http://192.168.1.36:8080/console/" -Colors "#ff8a8a,#ff5d73" -Icon smile
```

Options: `-Id` (default: from the name), `-Colors` (two colours), `-Icon`
(`smile`, `globe`, or a `.svg` / `.png` file), `-Cover` (a `.png`).

On the console (`AppPackages.java`, shell 0.4.42+): packages arrive in
`files/apps`; when maOS lists its apps, each becomes the folder
`apps/<id>/` (the same files), then the package is deleted. A newer package
of the same app replaces it. The app is on the home at once (like a game on
the console) and listed in the Bibliothèque under "Sur la console", where
Désinstaller removes its folder. Without Wi-Fi, maOS says so instead of
opening it.

Leaving an app: the round Accueil button in the bottom left corner, the
gamepad's back or home. An app may offer its own way out: it sends
`parent.postMessage({ maos: 'close' }, '*')` and maOS closes it (UI 0.9.83+).

## Pack (.mpack): games and apps together, maybe behind a code

A pack gives several packages at once, and can keep them hidden until a code
is typed in the Bibliothèque (Activer un code), like a key on Steam. The
format and the rules: `docs/MPACK.md`. Made, for now, by:

```sh
python3 tools/make-pack.py --id anniversaire-leo --name "Pour l'anniversaire de Léo" packages/tetris.mgame --codes 1
```

The codes are printed once (QR codes with `qrencode`); only their hashes go
in the pack. Sent like the other packages (`tools/push.ps1`, or `adb push`
to `.../files/packs/`). On the console (`Packs.java`, shell 0.4.60+): a pack
without a lock is opened at once (its packages go to `files/roms` and
`files/apps`); a locked one waits in `files/packs/<id>/` until a code opens
it (`files/unlocked.json` keeps what was unlocked and each code's uses).

## From the family's server

With a maOS server (`server/README.md`), packages can also be put on the
server from its web page, maOS Admin (Jeux › Ajouter un jeu; a bare
game file is wrapped into a `.mgame` there). Every linked console lists them
in its Bibliothèque under "Sur le serveur" and installs them over Wi-Fi: the
shell (`ServerLibrary.java`, 0.4.49+) downloads the package into `files/roms`
or `files/apps`, where it is opened as if it came by cable.
