# maOS server

Optional. A household's consoles keep their game saves on it, so a reset or
replaced console gets its players and their progress back. Without a server,
maOS works the same and saves stay on the console.

Each household runs its own: it only answers the consoles it knows (one key
per console) and never serves anything to anyone else.

## The PC app: maOS Serveur

`maOS-Serveur.exe` does everything from a Windows PC, with the PC's own ssh
(your key) and adb:

- **Console branchée:** links the console plugged in over USB. Its key is
  made on the server and sent to the console straight away: nothing to copy
  or type. A name already known gets a new key (its saves stay).
- **Bibliothèque:** the family's games and apps on the server. "Ajouter un jeu"
  takes a `.mgame`, a `.mapp`, or a game file (`.nes`, `.gb`, `.gbc`, `.md`,
  `.sms`, `.gg`, `.gba`, `.sfc`, `.smc`, `.nds`): the app finds its box art, title screen, screenshot, year and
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

## Consoles by hand

```sh
sudo maos-server add salon        # prints the key, once
sudo maos-server list
sudo maos-server remove salon     # its key stops working; its saves stay
```

## How it is going

```sh
sudo maos-server status           # service, consoles, library, disk, in one screen
sudo maos-server status --json    # the same, for a script
sudo maos-server check            # health checks; exit code 1 if one fails
sudo maos-server logs             # the service's last 100 lines (-f to follow)
```

`status` shows each console's saves, profiles, last contact ("seen") and
last save received ("backup"), both by the server's clock, so a console
that stopped backing up stands out. It also says when the running service
is older than the installed file (restart it).

`check` goes through: the data folder and `consoles.json` (readable only by
the service), free disk space, the service under systemd, both ports
(consoles' 8787, owner's 8788) and the running version, the HTTPS address
as the consoles reach it (the Caddy site that sends to 8787: DNS,
certificate, firewall), linked consoles that never backed up, unfinished
uploads left behind and `library/` files that are not valid packages (with
why). `OK` works, `WARN` works but deserves a look, `FAIL` does not work.
It fits a cron job: `maos-server check >/dev/null || ...`.

Then, the console plugged in: `tools/link-server.ps1 -Url https://saves.example.org`
asks for the key and sends it (`-Forget` unlinks). Paramètres › Serveur
(admin) on the console shows the server, its name and the last backup.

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
`previous/`, `deleted/`, `profiles.json`, `seen.json`). The keys are stored hashed in
`consoles.json`.

The APIs are described at the top of `maos-server.py`.
