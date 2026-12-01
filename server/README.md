# maOS server

Optional. A household's consoles keep their game saves on it, so a reset or
replaced console gets its players and their progress back. Without a server,
maOS works the same and saves stay on the console.

Each household runs its own: it only answers the consoles it knows (one key
per console) and never serves anything to anyone else.

Everything is done by the server itself: its `maos-server` command (over
SSH, from any computer) and its owner API (127.0.0.1:8788, through an SSH
tunnel). The Windows app below is a remote control for them; without
Windows, the commands do the same (see "Without Windows").

## The PC app: maOS Serveur

`maOS-Serveur.exe` does everything from a Windows PC, with the PC's own ssh
(your key) and adb:

- **Console branchée:** links the console plugged in over USB. Its key is
  made on the server and sent to the console straight away: nothing to copy
  or type. A name already known gets a new key (its saves stay).
- **Bibliothèque:** the family's games and apps on the server. "Ajouter un jeu"
  takes a `.mgame`, a `.mapp`, or a game file (`.nes`, `.gb`, `.gbc`, `.md`,
  `.sms`, `.gg`, `.nds`): the app finds its box art, title screen, screenshot, year and
  players by itself (libretro database and thumbnails, like `tools/pack-game.ps1`),
  asks to check its name and makes the `.mgame`. "Retirer" takes it off the
  server (kept aside in `library-removed/`); consoles that installed it keep it.
- **Sauvegardes:** each console's saves by profile (download,
  previous copy), the saves deleted on the console (put back, download), and
  "Retirer la clé" for a console that should no longer back up.
- **Serveur:** how ssh reaches it (a `~/.ssh/config` Host or `user@address`)
  and its https address, then "Installer / mettre à jour": the server's files
  are inside the app.

Build it with `powershell -ExecutionPolicy Bypass -File tools/server-app/build.ps1`
(nothing to install: the C# compiler comes with Windows); it lands in
`dist/`. Its settings: `%APPDATA%\maOS\serveur.json` (no key in it). The
server account needs `sudo` without a password.

The app reaches the server's owner API through an SSH tunnel: that API
answers on the server only (`127.0.0.1:8788`), never through Caddy.

## Install by hand (Ubuntu or Debian)

Copy this folder to the server, then:

```sh
sudo sh install.sh saves.example.org   # with HTTPS by Caddy (the name must point to the server)
sudo sh install.sh                     # without: a web server must send https to 127.0.0.1:8787
```

It runs as the `maos-server` service (Python 3, nothing else to install),
with its data in `/var/lib/maos-server`. Run the same command again to update.

## Without Windows: the commands

On the server (over SSH from Linux, macOS, or any computer):

```sh
sudo maos-server add salon        # a console: prints its key, once
sudo maos-server list
sudo maos-server remove salon     # its key stops working; its saves stay

sudo maos-server library add ~/Zelda.nes           # a game file (or a zip holding one): made into a .mgame
sudo maos-server library add ~/Zelda.nes --name "Zelda" --cover ~/zelda.png
sudo maos-server library add ~/elon.mapp           # a package, as it is
sudo maos-server library list
sudo maos-server library remove zelda.mgame        # kept aside in library-removed/

sudo maos-server saves salon                       # its saves, and those deleted on the console
sudo maos-server undelete salon 20261130-201500/leo/zelda.srm
```

A game file is made into a `.mgame` the way `tools/pack-game.ps1` does it:
recognised by its CRC32 in the libretro database (its exact title, year and
players), its box art, title screen and screenshot from libretro-thumbnails.
The database lists are downloaded once into `/var/lib/maos-server/cache`.
Not recognised (a homebrew, a hack): `--title` (the exact No-Intro title, for
the pictures) and `--name`. Files can sit anywhere, a home folder too.

**Linking a console** needs the console plugged in over USB to a computer
with adb (the server itself works too):

```sh
sh tools/link-server.sh https://saves.example.org      # asks for the key
sudo maos-server add salon | tail -n 1 | sh tools/link-server.sh https://saves.example.org
                                                       # on the server, the console plugged into it: the key is never shown
sh tools/link-server.sh --forget
```

On Windows without the app: `tools/link-server.ps1 -Url https://saves.example.org`
(`-Forget` unlinks). Paramètres › Serveur (admin) on the console shows the
server, its name and the last backup.

The owner API takes a bare game too, for the PC app or a script through the
tunnel: `PUT /api/library/rom/<file name>[?id=&name=&title=]`, body the game
file, header `X-Maos-Admin: 1`.

## What it does

- **Backup:** after each game, at maOS start and with "Sauvegarder", every
  save file the server does not have, or has older, is sent; the profiles
  (names, colours) too. A save deleted on the console is deleted on the
  server, which keeps it aside in `deleted/`. Each upload keeps the copy it
  replaces in `previous/`.
- **Library:** every linked console sees the server's games and apps in its
  Bibliothèque, under "Sur le serveur" (the ones it does not have), and
  installs them over Wi-Fi (shell 0.4.49+). Packages: `library/`.
- **Restore** ("Récupérer", admin): the saves the console does not have come
  back, with the profiles they belong to. Nothing on the console is
  overwritten.

Data: `/var/lib/maos-server/consoles/<console>/` (`saves/<profile>/`,
`previous/`, `deleted/`, `profiles.json`). The keys are stored hashed in
`consoles.json`.

The APIs are described at the top of `maos-server.py`.
