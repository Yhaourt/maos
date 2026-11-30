# maOS server

Optional. A household's consoles keep their game saves on it, so a reset or
replaced console gets its players and their progress back. Without a server,
maOS works the same and saves stay on the console.

Each household runs its own: it only answers the consoles it knows (one key
per console) and never serves anything to anyone else.

## Install (Ubuntu or Debian)

Copy this folder to the server, then:

```sh
sudo sh install.sh saves.example.org   # with HTTPS (the name must point to the server)
sudo sh install.sh                     # without: put HTTPS in front of 127.0.0.1:8787 yourself
```

It runs as the `maos-server` service (Python 3, nothing else to install),
with its data in `/var/lib/maos-server`. HTTPS comes from Caddy, which gets
and renews the certificate by itself. Run the same command again to update.

## Link a console (by cable)

On the server, one key per console:

```sh
sudo maos-server add salon        # prints the key, once
sudo maos-server list
sudo maos-server remove salon     # its key stops working; its saves stay
```

On the PC, the console plugged in over USB:

```powershell
powershell -ExecutionPolicy Bypass -File tools/link-server.ps1 -Url https://saves.example.org
```

It asks for the key and sends it to the console, which backs up its saves
right away. The key is not kept on the PC. `-Forget` unlinks the console.
Paramètres › Serveur (admin) shows the server, the console's name and the
last backup.

## What it does

- **Backup:** after each game, at maOS start and with "Sauvegarder", every
  save file the server does not have, or has older, is sent; the profiles
  (names, colours) too. A save deleted on the console is deleted on the
  server, which keeps it aside in `deleted/`. Each upload keeps the copy it
  replaces in `previous/`.
- **Restore** ("Récupérer", admin): the saves the console does not have come
  back, with the profiles they belong to. Nothing on the console is
  overwritten.

Data: `/var/lib/maos-server/consoles/<console>/` (`saves/<profile>/`,
`previous/`, `deleted/`, `profiles.json`). The keys are stored hashed in
`consoles.json`.

The API is described at the top of `maos-server.py`.
