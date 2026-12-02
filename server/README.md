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
  `.sms`, `.gg`, `.gba`, `.sfc`, `.smc`, `.nds`): the app finds its box art, title screen, screenshot, year and
  players by itself (libretro database and thumbnails, like `tools/pack-game.ps1`),
  asks to check its name and makes the `.mgame`. "Retirer" takes it off the
  server (kept aside in `library-removed/`); consoles that installed it keep it.
- **Sauvegardes:** each console's last contact and last save received (in
  red after 7 days: it no longer backs up), its saves by profile (download,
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

## Install on a server alone (Ubuntu or Debian, no PC needed)

The installer fetches the server from GitHub by itself. On the server:

```sh
curl -fsSL -o install.sh https://raw.githubusercontent.com/maattisc/maos/main/server/install.sh
sudo sh install.sh saves.example.org   # with HTTPS by Caddy (the name must point to the server)
sudo sh install.sh                     # without: a web server must send https to 127.0.0.1:8787
```

It runs as the `maos-server` service (Python 3, nothing else to install),
with its data in `/var/lib/maos-server`. Where it comes from is kept in
`/etc/maos-server/source` (`MAOS_REPO`, `MAOS_REF` at install: another copy
or branch). A private copy needs a read-only token (GitHub, Fine-grained
tokens, Contents read-only): `sudo MAOS_GITHUB_TOKEN=github_pat_... sh
install.sh`, kept in `/etc/maos-server/github-token` (root only).

With a copy of this folder instead (the PC app does this), `sudo sh
install.sh [domain]` uses the `maos-server.py` beside it and needs no token.

## Update

```sh
sudo maos-server update           # if GitHub has a newer version: installs it, restarts, then "check"
sudo maos-server update --force   # even if not newer
```

Nothing else changes: data, keys and Caddy stay.

From the web page: État › Serveur shows the version and the newest on
GitHub, and **Mettre à jour** when there is one. The service has no rights
over its own files: it leaves a request that `maos-server-update.path` (a
root unit set up by `install.sh`) picks up to run `maos-server update
--record`; the page waits and comes back on the new version, or shows the
log when it failed. A server installed before version 10 needs one
`sudo maos-server update` by hand to get the unit.

## Link a console with its camera (no cable)

On the server's web page: **Consoles › Ajouter une console**, give it a name
(`salon`); a QR code shows. On the console, with the admin profile:
**Paramètres › Serveur › Relier avec un QR code › Scanner**, and show it the
code. The console trades the code for its key: nothing to type, and the key
is never shown anywhere. The code works once, for 10 minutes. Without the
page, on the server:

```sh
sudo maos-server pair salon          # the QR code in the terminal
```

A name already known gets a new key (its saves stay): "Relier à nouveau" on
the console's page. Needs shell 0.4.58+ on the console; the cable ways below
still work.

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

## How it is going

```sh
sudo maos-server status           # service, consoles, library, disk, in one screen
sudo maos-server status --json    # the same, for a script
sudo maos-server check            # health checks; exit code 1 if one fails
sudo maos-server logs             # the service's last 100 lines (-f to follow)
sudo maos-server update           # see above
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
It also warns about a linked console not seen for more than 7 days.

## From a phone: the web page

The server has its own page, `https://<your server>/admin/`, made for a
phone: the server's state, the consoles (last contact, saves, put a deleted
one back, remove a console), the games (add one from the phone's files,
remove one) and the settings (alerts, signed-in devices).

To sign a phone in, on the server:

```sh
sudo maos-server admin-link        # a QR code: scan it with the phone, within 10 minutes
```

The link works once and gives that phone a session of its own (kept a
year): no password to type or remember. Then "Add to home screen" (Android:
⋮ menu; iPhone: Share) and it opens like an app. The first install prints
this QR code by itself.

```sh
sudo maos-server admin-web         # on or off, and the signed-in devices
sudo maos-server admin-web <id>    # sign one device out (also from the page)
sudo maos-server admin-web off     # the page off, every device signed out
```

The page is off until the first `admin-link`. A console cannot be linked
from it: that stays by cable (its key never shows on a screen). Sessions are
stored hashed in `admin.json`; after 10 refused tries, an address waits 10
minutes.

## Packs and codes

A pack gives games behind a code, like a key on Steam (`docs/MPACK.md`). On
the web page: Jeux › Créer un pack: its name, the games (they leave the list
every console sees), how many codes, uses per code (across every console),
an end date. The codes are shown once, with their QR codes and cards to
print; only their hashes are kept. On a console: Bibliothèque › Activer un
code: the pack's games show under "Sur le serveur", to install. The pack's
page says who used which code, revokes a lost one, makes more. From the
terminal:

```sh
sudo maos-server pack create anniversaire-leo tetris.mgame --name "Pour l'anniversaire de Léo" --codes 1
sudo maos-server pack list
sudo maos-server library add ~/cadeau.mpack        # a pack made by tools/make-pack.py
```

## Alerts

Every hour, a timer (`maos-server-check.timer`, set up by `install.sh`)
runs `check --notify`: when something goes wrong, and when it comes back,
the server sends a short message. Never twice for the same thing.

The simplest is [ntfy](https://ntfy.sh): free, no account. Install the ntfy
app on the phone, subscribe to a topic name nobody would guess (anyone who
knows it reads the messages), then on the server:

```sh
sudo maos-server notify https://ntfy.sh/maos-a-long-name-of-your-own   # sends a test straight away
sudo maos-server notify test
sudo maos-server notify            # shows the address
sudo maos-server notify off
```

From the web page, Réglages › "Recevoir les alertes" does all of this: the
server picks a topic nobody can guess and the page opens ntfy on it. Tapping
an alert opens the page. Alerts are in French.

Any address that takes a POST of text works too (a webhook, your own ntfy).
A failure (`FAIL`) arrives as an urgent notification, a warning as a normal
one. An alert that could not be sent is tried again at the next run.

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
