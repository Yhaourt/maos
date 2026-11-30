# Game package (.mgame)

One file per game, made on the PC, that maOS reads by itself: the game, its
info and its pictures. It replaces copying a ROM and a box art by hand (both
still work).

## What is inside

A zip named `<id>.mgame` (the id: lowercase letters, digits and dashes),
flat (no folders):

| Entry        | What                                                              |
|--------------|-------------------------------------------------------------------|
| `game.json`  | the game's info (below), required                                 |
| `<id>.<ext>` | the game itself: `.nes`, `.gb`, `.gbc`, `.md`, `.sms`, `.gg`; required |
| `cover.png`  | its box art (jaquette); the title screen when there is no box art |
| `title.png`  | its title screen (optional)                                       |
| `snap.png`   | a screenshot (optional)                                           |

`game.json`:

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

## Making one

```powershell
powershell -ExecutionPolicy Bypass -File tools/pack-game.ps1 -Rom roms/zelda.nes
```

`tools/pack-game.ps1` recognises the game by its checksum (CRC32) in the
libretro database's No-Intro list, takes its year and number of players
from the same database (or another version of the same game), and its box art, title screen and
screenshot from libretro-thumbnails (the pictures RetroArch shows). Options:
`-Id`, `-Name` (the name shown), `-Title` (exact No-Intro title when the
checksum is unknown: hacks, homebrews), `-Cover` (a picture of your own;
`art/<id>.png` is used too). The database files are cached in `tools/cache/`;
packages are written to `games/` (both git-ignored).

## On the console

`tools/games.ps1` copies `games/*.mgame` into maOS's games folder
(`Android/data/com.maos.launcher/files/roms`) and restarts maOS. A package can
also be copied there by hand over the cable.

When maOS lists its games (at start), the shell (`GamePackages.java`, shell
0.4.41+) opens every package there: the game to `roms/<id>.<ext>`, the
pictures to `art/<id>.png`, `art/<id>.title.png`, `art/<id>.snap.png`, the
info to `info/<id>.json`; then it deletes the package. A newer package of the
same game replaces it; the saves stay (they are per profile). Uninstalling
from the Bibliothèque removes the game, its pictures and its info.

The home shows the box art in the game's square tile; the Bibliothèque shows
it whole, and in the panel of the game in focus (a third of the screen) its
name, console, year, players, title screen and screenshot.
