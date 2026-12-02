# Packs and codes (design, not built yet)

Status: agreed (2026-12-02). **Steps 2 and 3 built**: the console reads packs
and takes codes (shell 0.4.61, UI 0.9.80); the server keeps packs, holds their
games back until a code, counts uses across consoles (server version 11).
Step 4 (maOS Admin) to come.
Decision entry: `docs/DECISIONS.md`, "Packs and codes; one maOS Admin".

maOS gets a way to give games and apps **unlocked by a code**, like a key on
Steam: someone types (or scans) `MAOS-7KQ2-X9PF-3M8T` in the Boutique, and a
game appears. Three rules shape everything below:

1. **Everything works without a server.** A console alone, set up by cable,
   can receive packs and accept their codes. The family server only adds:
   limits across consoles, the content held back until the code is given,
   and a backup of what each console unlocked.
2. **The console never makes codes.** It receives and checks them. Codes are
   made in **maOS Admin** (below), by cable or through the server.
3. **Content and distribution stay apart.** A `.mgame` / `.mapp` is the
   content (the same Tetris everywhere). How it is given (free, behind a
   code, in a bundle) is a **pack**, a `.mpack`, a format on top of them.

## The pack (.mpack)

A zip, flat, named `<id>.mpack` (lowercase letters, digits, dashes), like the
other packages (`docs/PACKAGES.md`).

| Entry                 | What                                                      |
|-----------------------|-----------------------------------------------------------|
| `pack.json`           | the pack's description and lock (below), required         |
| `<id>.mgame`, `<id>.mapp` | the packages it gives, embedded (optional: see `items`) |
| `cover.png`           | its picture in the Boutique (optional)                    |

```json
{
  "format": 1,
  "id": "anniversaire-leo",
  "name": "Pour l'anniversaire de Léo",
  "items": [
    { "file": "tetris.mgame" },
    { "id": "zelda", "kind": "game", "sha256": "9f2c…" }
  ],
  "lock": {
    "codes": [ { "hash": "pbkdf2$100000$…", "uses": 1 } ],
    "expires": "2027-01-31",
    "show": "hidden"
  }
}
```

- `items`: what the pack gives. `file` is a package embedded in the pack.
  `id` + `kind` + `sha256` is a package **referenced** without being carried
  (a 500 MB DS game already in the server's library): the console takes it
  from the server's library or the Boutique's free catalogue, checked
  against `sha256`. A pack only made of references weighs a few KB.
- No `lock`: a plain bundle ("the Game Boy games for the bedroom"), installed
  at once like its packages.
- `lock.codes`: never the codes themselves, only their hashes:
  PBKDF2-SHA256 of the normalised code, salt = the pack's id, 100 000
  rounds (available in Java, Python and browsers' WebCrypto alike). `uses`:
  how many times that code may be activated (default 1).
- `lock.expires` (optional): after that day, the code is refused; what was
  unlocked stays.
- `lock.show`: `hidden` (default: nothing shows until the code, a surprise)
  or `locked` (shown in the Boutique with a padlock, "Disponible avec un
  code").
- A pack unlocks for **the whole console** (every profile). Per profile may
  come later (`lock.for: "profile"`).

### Codes

`MAOS-XXXX-XXXX-XXXX`: 12 symbols of Crockford's base32 (no I, L, O, U: no
look-alikes), 60 bits. Typed in any case, with or without dashes or spaces;
`O` is read as `0`, `I` and `L` as `1`. Made with a secure random source in
maOS Admin, **shown once** (with its QR code, and a printable card), then
only its hash is kept. 60 bits behind PBKDF2 cannot be found by trying, even
with the pack in hand.

The same test vectors (`server/tests/codes.json`: code → normalised →
hash) check the three implementations: Python (server), JavaScript (maOS
Admin), Java (console).

## On the console

- **Deposit**: a `.mpack` arrives like the other packages (by cable, from
  the server, from the installer) in `files/packs`. A pack without a lock
  is opened at once: its packages go where they always go. A locked pack
  stays in `files/packs/<id>/`, its packages not opened, so they show
  nowhere (or only as a padlock tile if `show` is `locked`).
- **Boutique › Activer un code**: a field (the console's keyboard) and
  "Scanner" (`ScanActivity` also reads a code's QR: `MAOS-…`). The console
  checks its own locked packs first; if none takes the code and it is
  linked to a server, it asks the server. Unlocked: "Débloqué : Pour
  l'anniversaire de Léo", its packages are opened (or downloaded, for
  references) and the games show.
- **State**: `files/unlocked.json`, per pack: when, which code (its index),
  and each code's uses on this console.
- **Limits without a server**: uses are counted per console (one pack given
  to two consoles: a single-use code works once on each); the expiry trusts
  the console's clock; someone who opens the `.mpack` (a zip) can remove
  the lock. Enough for gifts and parental control, not copy protection.

## With the server

- The library takes `.mpack` too (maOS Admin, or `maos-server library add`).
- A locked pack's **content is held back**: consoles list it only if `show`
  is `locked`, and the server serves its packages only to consoles that
  unlocked it. Here the code is real protection.
- `POST /v1/redeem {"code"}` (with the console's key): the server checks the
  code against its packs, counts the uses **across all consoles** (the
  global limit), records the unlock in `consoles/<name>/unlocked.json` and
  answers with what to download.
- A reset console finds what it had unlocked (`GET /v1/unlocked`), like its
  saves.
- The admin page lists every code made (which pack, used by which console
  and when), and can revoke one not used yet.

## maOS Admin: one tool, two roads

Until step 4, three tools overlapped: the Windows app (`tools/server-app`), the web
installer (`installer/`, WebUSB) and the server's page (`/admin`). They
become **one web interface, maOS Admin**, with the same screens and two
ways to reach a console:

| Road | Where it opens | What it reaches |
|------|----------------|-----------------|
| **Cable** (WebUSB, adb) | https://maattisc.github.io/maos/ (Chrome or Edge, any computer) | the console plugged in: install maOS, its settings, its games and apps, packs and codes |
| **Server** | `https://<server>/admin/` (a phone too) | every linked console, the library, saves, alerts, packs and codes |

Screens: **Consoles** (link, last contact, saves with a server), **Jeux et
apps** (make a `.mgame` from a game file, a `.mapp` from an address: what
`pack-game.ps1` / `pack-app.ps1` do, in the browser), **Packs et codes**
(make a pack, its codes, print the cards; deposit it by cable or on the
server), **Serveur** (state, alerts; server road only).

Made in the browser: codes (`crypto.getRandomValues`), their hashes
(WebCrypto PBKDF2), the zips (`CompressionStream("deflate-raw")`), the
libretro database lookups (as the server's `wrap_rom`). By cable, maOS Admin
keeps nothing: the codes are shown and printed when made, and only their
hashes go in the pack.

The Windows app is frozen, then removed once maOS Admin does all it does.

## Steps

1. **This document** and its decision entry, agreed.
2. **Console** (built): read `.mpack` (plain and locked), Bibliothèque ›
   Activer un code (keyboard and QR), `unlocked.json`; `Codes.java` checked
   by the CI against `server/tests/codes.tsv`, which the server's tests
   check too. Packs made by `tools/make-pack.py`, pushed by cable. References
   (packages not carried) are not fetched yet: the console says how many
   are to install from the server.
3. **Server** (built): packs in `packs/<id>/` (made of library packages on
   the admin page or `maos-server pack create`, or a whole `.mpack`), their
   packages listed and served only to consoles that opened them,
   `POST /v1/redeem` (uses across consoles, the same console twice is one
   use, expiry by the server's date, revoked codes), `unlocked.json` per
   console (a reset console sees its packs' games again). Admin page: Jeux ›
   Packs et codes (make, codes shown once with QR codes and cards to print,
   who used which code, revoke, more codes, remove). The console asks the
   server when no pack of its own takes a code.
4. **maOS Admin unified**: the web installer and the server's page become
   one interface; the Windows app goes. Done so far: 4a (the page is a file),
   4b (codes, zips and packs in the browser), 4c-1 (by cable on GitHub Pages:
   state, sending, packs, linking), 4c-2 (install, repair, remove maOS), 4d
   (the old installer page points to maOS Admin; the Windows app is gone).

## Open

- The name `.mpack` (chosen over `.maos`, which reads as maOS itself).
- Per profile unlocks (later, if asked).
- A pack meant for one console only (`lock.console`), to make a single-use
  code truly single without a server.
