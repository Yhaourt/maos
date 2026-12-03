# maOS decisions

Why maOS is the way it is. One entry per decision, newest first: what was
decided, why, what it replaces. Add an entry whenever the project changes
direction; never rewrite an old one (mark it superseded instead).

## 2026-12-03 — maOS Admin loads again after a server update

**Decided:** when the server runs a newer version than the page was loaded
with (updated from the page, or with `maos-server update`), the page loads
again on its own, then says "Serveur mis à jour : version N". Before, it
kept the old page's code: after the update to version 20 it still offered
ntfy, which the server refused. Server version 21.

## 2026-12-03 — Alerts in a Discord channel, ntfy gone

**Decided:** the server's alerts go to a Discord channel through its webhook,
and only there (ntfy is removed). A message per change: red for a problem,
orange for a point to look at, green once fixed; its title opens maOS Admin;
nobody is mentioned. Set in maOS Admin (Réglages › Alertes: paste the
webhook) or with `maos-server notify <webhook>`; the page never gets the
webhook back (whoever has it posts in the channel), only whether there is
one. A wrong webhook is refused at once (the first message fails). An ntfy
topic left from before is no longer used, and the check says so. Server
version 20.

**Why:** the family already reads Discord; one app less to install.

## 2026-12-02 — One restart for a whole update

**Decided:** when both the interface and the shell have a new version, the
interface is downloaded and put in place first (that restarts nothing), then
the shell is installed: its one restart starts maOS on the new interface.
Before, the shell came first, and the interface only at the next check, with
its own "Redémarrer": two restarts in a row. While a new shell waits for
nothing to be in use, no "Redémarrer" is offered for the interface either.
Shell 0.4.65 (its own update still comes the old way, the last time).

## 2026-12-02 — A way back from maintenance that always works

**Decided:** while the console is in maintenance (Paramètres › Maintenance ›
Basculer, Android's settings in front), maOS shows a notification that stays,
"Maintenance en cours · Toucher pour revenir à maOS". Touching it brings maOS
back and ends the maintenance (the kiosk is on again). Shell 0.4.64.

**Why:** in crDroid's settings, Android's own back did not lead back to maOS
(its navigation can be hidden, or its gestures need the ROM's own home
screen): the console was stuck there. The status bar is open during
maintenance, so the notification is always within reach; maOS, device owner,
grants itself the permission to post it.

## 2026-12-02 — Nothing restarts maOS while something is in use

**Decided:** while a game or an app is open, no update restarts maOS.

- A new shell (the Android app) is downloaded as usual, but installed (which
  restarts maOS) only once no game runs and no app is open. Meanwhile
  Paramètres says "Système X prêt : installé dès que rien n'est ouvert";
  closing the app or the game installs it a few seconds later. The page
  tells the shell with `setAppOpen` (shell 0.4.63).
- A new interface still installs in the background (it never restarts
  anything); its "Redémarrer" notice waits for the app to be closed.
- The Accueil button over an app sits in the bottom left corner (the one
  apps use least) and folds into a small round button after 3 seconds; one
  tap goes home. (A first try folded it into a faint dot top left: it sat on
  Shove's logo and nobody could see how to leave.) The gamepad's back and
  home still close the app at once, and an app may close itself with
  `parent.postMessage({ maos: 'close' }, '*')`.

**Why:** maPlay (party games in an app) and long games cannot be cut by an
update; and the button hid the corner of every app's page.

## 2026-12-02 — maOS Admin does not jump

**Decided:** nothing already shown in maOS Admin moves or changes size while
data comes.

- Every screen of the server's page shows at once what it showed last (kept
  in the browser), then the fresh data, in place and only if it changed. No
  more "Chargement…" line replaced by the screen.
- The first time, a skeleton holds only what is sure to be there, at its
  final size; what depends on the data comes below it.
- État is painted once (checks and update together); "Vérifier à nouveau"
  keeps the page and says "Vérification…" on its button.
- Messages that come and go have their line kept (by cable: "Connexion…";
  during an install, the phone's request takes the place of "Garder le
  téléphone branché."). The QR code's square is kept while it comes.
- The scrollbar's room is kept (`scrollbar-gutter`).

**Checked by the CI:** `tools/ci/admin-steady.mjs` opens every screen, by
server and by cable, on a phone and a computer, with every answer slowed
down, and fails on any shift (the browser's own measure, and every block
followed frame by frame). Server version 19.

**Why:** a page that jumps while it loads makes people tap the wrong thing,
and looks broken.

## 2026-12-02 — Wording of maOS Admin and the install

**Decided:** every text in maOS Admin (server page, cable mode, install
steps) and in the server's checks follows six rules:

1. Never address the reader (updated the same day: no *vous*, no *tu*,
   anywhere: console, maOS Admin, install, server, site). A step is an
   infinitive ("Brancher le téléphone à l'ordinateur."), a state is a noun
   phrase ("Session terminée.", "Codes affichés une seule fois."), a missing
   field says what is missing ("Il manque le prénom"). Never "Veuillez…".
2. One word per thing: console, jeu / appli, pack, code, sauvegarde,
   serveur, relier (never "appairer", "lier", "connecter" for the same act).
3. No jargon on screen: no adb, device owner, slug, token. Commands only as
   the fix under a check, for the person who owns the server.
4. Buttons are verbs: Relier, Mettre à jour, Créer un pack, Réparer.
5. Show only what needs attention: the État tab lists problems, the full
   list is one tap away; no paragraph that repeats the title.
6. Plurals and dates in French ("1 jeu", "2 codes", "Jamais vue",
   "hier 20:15"); server errors shown in French ("Ce nom est déjà pris.").

The page is named **maOS Admin** everywhere (title, home screen, pairing
page). Server version 16; with rule 1 everywhere: server 17, shell
0.4.62, UI 0.9.81.

"Vérifier à nouveau" also asks GitHub for the newest server version again
(at most every 30 seconds; otherwise every 10 minutes). GitHub itself can
take 5 more minutes to serve a new version. Server 18.

**Why:** the people using it are not technical; extra text was skipped
anyway and hid the one line that mattered.

## 2026-12-02 — maOS Admin, step 4d: one tool; the Windows app goes

**Decided** (server version 15): maOS Admin is the one tool to set up and
look after consoles: by cable at https://maattisc.github.io/maos/admin/ (any
computer with Chrome or Edge), and on the server at `/admin/` (a phone too).
The old installer page now points to it (`installer/index.html`); its code
went (`installer.js`; `adb.js` and `brands.js` live in `server/admin/js`).
`installer/qr.html` (installing from a reset phone's welcome screen) and the
APK it points to stay. The Windows app maOS Serveur (`tools/server-app`) is
removed with its CI job: linking (QR code), the library, saves, packs and
updating the server are all on the page. The owner API on 127.0.0.1:8788
stays, for scripts through SSH.
**Supersedes:** "maOS Serveur, a PC app for the server" (2026-11-30).

## 2026-12-02 — maOS Admin, step 4c-2: installing maOS by cable

**Decided:** maOS Admin by cable installs, repairs and removes maOS, as the
installer did (`server/admin/js/install.js`, its steps without its page;
`brands.js` moved beside it). Not plugged in yet: how to prepare the phone,
per brand. A phone without maOS: what stops the install (Android before 10,
accounts left with the kiosk on), then the choices (old games, free games,
TV, the phone shows only maOS, the family server) and the steps ticked one
by one; a refusal says why and "Reprendre" goes on from that step. A phone
with maOS: Maintenance › Réparer (the newest maOS again, settings put back,
nothing lost) or Retirer (games and saves kept for later, or not). The APK
is published beside the page (`/maos/admin/files/maos.apk`). Also found: the
install deleted the APK even when Android refused it, so "Reprendre" could
not install it again (the installer has it too): it is deleted once in.
**Not tested with a real phone:** driven in Chromium with a stand-in.

## 2026-12-02 — maOS Admin, step 4c-1: by cable, on GitHub Pages

**Decided** (server version 14): the owner's page (`server/admin.html`) is
also published at https://maattisc.github.io/maos/admin/. Where no maOS
server answers its API (GitHub Pages, a file), it opens in its cable mode
(`server/admin/js/cable.js`): a console plugged into the computer over USB
(WebUSB; Chrome or Edge), no server: its state (model, Android, maOS, kiosk,
games, apps, packs, unlocked), sending games, apps, packs and game files
where maOS opens them, making a pack with its codes (shown once; sent to the
console or saved as a `.mpack` for a server or other consoles), and linking
the console to a server (its address and key). `adb.js` moved to
`server/admin/js/` (the installer takes it from there when the site is
built). Installing maOS on a new phone stays with the installer for now
(step 4c-2 brings its wizard in; 4d retires the installer page and the
Windows app).
**Not tested with a real phone** (no WebUSB here): the page was driven in
Chromium with a stand-in for the phone (its adb answers, the files pushed).

## 2026-12-02 — maOS Admin, step 4b: the browser's bricks; the server comes as a folder

**Decided** (server version 13): maOS Admin's own scripts, `server/admin/js/`
(ES modules, no build): `codes.js` (the code rules, Web Crypto PBKDF2),
`zip.js` (zips read and written with the browser's compression streams) and
`mpack.js` (packs made in the browser, as `tools/make-pack.py`). Served by the
server at `/admin/js/<name>.js`; checked by the CI with Node
(`tools/ci/js-test.mjs`): the same code vectors as Python and Java, and a
pack made in JavaScript read by Python's zipfile and the server's rules (and
the other way). The server now installs and updates as a folder: `install.sh`
and `maos-server update` take the repository's archive from GitHub
(`/tarball/<ref>`) and use its `server/` folder, so a new file never breaks
an update again; an older `update` (three files) gets the rest through the
new `install.sh`.

## 2026-12-02 — maOS Admin, step 4a: the page is a file

**Decided** (server version 12): the owner's web page leaves
`maos-server.py` (where it was a string) for `server/admin.html`, served from
beside the server (`/opt/maos-server/admin.html`, read at each call) and
installed by `install.sh`, which fetches it when it is not beside it (an
older `maos-server update` brings only two files). `update` brings three.
Nothing changes for the owner. It is the ground for maOS Admin (step 4 of
`docs/MPACK.md`): the same page published on GitHub Pages too, reaching a
console by cable. Next: 4b (codes and packs made in the browser), 4c (the
cable road: the installer's work moves in), 4d (the old installer points
there; the Windows app goes).

## 2026-12-02 — Packs and codes on the server

**Decided** (server version 11, shell 0.4.61, UI 0.9.80; step 3 of
`docs/MPACK.md`): the server keeps packs in `packs/<id>/`, made on the admin
page (Jeux › Créer un pack: the chosen games leave the list every console
sees) or by `maos-server pack create`, or sent whole (`.mpack`). A locked
pack's games are listed and served only to the consoles that gave a code
(`consoles/<name>/unlocked.json`): here the code is real protection, and a
reset console finds them again. `POST /v1/redeem`: uses counted across every
console (the same console twice is one use), expiry by the server's date,
revoked codes refused, wrong codes limited like sign-ins. The codes are
shown once (QR codes, cards to print); the pack's page says who used which
code. The console asks the server when no pack of its own takes a code; the
games then show under "Sur le serveur".
**Not tested on the console** (no device here): the server's side has 75
tests and was tried in a browser.

## 2026-12-02 — The web page updates the server

**Decided** (server version 10): État › Serveur on the web page shows the
version, the newest on GitHub (read at most every 10 minutes, where
`/etc/maos-server/source` says, now readable by the service; the token stays
root-only), and "Mettre à jour". The service runs without rights over its
files, so it only leaves `update-request`; `maos-server-update.path` (root,
from `install.sh`) runs `maos-server update --record`, which keeps
`update.log` and `update.json` for the page. The page waits for the server
to come back on the new version. `check` says a newer version (OK, no
alert). Also: `install.sh` writes the `maos-server` command beside and moves
it in place, as `update` runs that very script while it is replaced.
**Why:** the owner asked to update from the admin page, not only on the
server. The consoles still update themselves (at start, every 6 hours,
Vérifier); asking them from the page needs them to poll the server, the
same piece as a remote lock (later).

## 2026-12-02 — Packs and codes on the console

**Decided** (shell 0.4.60, UI 0.9.79; step 2 of `docs/MPACK.md`): the
console reads packs (`Packs.java`, `files/packs`): without a lock their
packages are opened at once, locked ones wait unseen (or as a padlock under
"À débloquer") until a code opens them. Bibliothèque › "Activer un code"
(top right): typed, or "Scanner son QR code" (`ScanActivity` in its code
mode); checked off the UI thread (PBKDF2), uses and expiry counted on the
console (`files/unlocked.json`). The code rules live three times, held
together by one file of test vectors (`server/tests/codes.tsv`): Python
(`normalize_code`, `code_hash` in the server, its tests), Java (`Codes.java`,
run by the CI through `tools/ci/CodesTest.java`) and, later, maOS Admin.
`tools/make-pack.py` makes packs and prints the codes once; `tools/push.ps1`
sends `.mpack` too.
**Not yet:** references (a package named in a pack without being carried)
are not fetched; the server's side (step 3).
**Not tested on the console** (no device here): the CI compiles it; the UI
was tried in a browser with a stand-in for the shell.

## 2026-12-02 — Packs and codes; one maOS Admin (proposed)

**Proposed** (design in `docs/MPACK.md`, not built yet): games and apps can
be given behind a code, like a key on Steam, through a new format on top of
`.mgame` and `.mapp`: the **pack**, `.mpack` (its packages embedded or
referenced, and an optional lock: code hashes, uses, expiry, hidden or
shown with a padlock). The console never makes codes: it receives packs and
checks codes (Boutique › Activer un code, keyboard or QR). The web installer
and the server's admin page become **one interface, maOS Admin**, reaching
a console by cable (WebUSB) or through the server; the Windows app goes
once it does all the PC app does.
**Principle written down:** every maOS feature works without a server; the
server only adds what needs one (limits across consoles, content held back
until the code, backups).
**Why:** the owner's idea: codes deposited by the installer or the admin
page, never made on the console, and a pack format above the packages.

## 2026-12-01 — A phone linked again takes its console back

**Decided** (server version 9, shell 0.4.59): each console tells the server
which phone it is (header `X-Maos-Device` on every call, and in the QR
pairing): a hash of the serial number (readable by maOS as the device owner,
it survives a reset), else of Android's id for maOS, never the number itself.
The server keeps it in the console's own folder (`consoles/<name>/device`),
so it outlives a removed key. When a QR code is redeemed by a phone already
known, the server gives that console its entry back (name, saves, profiles)
with the new key, whatever name the code was made for; the admin page then
says "Déjà connue : « … » est reliée à nouveau". Server version 9 also fixes
`maos-server update`: the QR linking had come without a new version number,
so servers on 8 kept the older code.
**Why:** the owner added the family console a second time (as
`maos-redmi-note-7`, next to `maos-1`). They kept `maos-redmi-note-7` and
removed `maos-1`'s key (its saves stay on the server).

## 2026-12-01 — The signing key in the repository's secrets; the domain stays in history

**Decided:** the owner put maOS's signing key in the repository's secrets
(`MAOS_KEYSTORE_B64`, `MAOS_KEYSTORE_PASSWORD`, set from the PC without
showing them): `release.yml` published `shell-v0.4.58`, and its certificate
(SHA-256 `55720e0c…e501`) is the same as `shell-v0.4.57`'s, signed on the
PC, so consoles accept it; the family console installed it. Whoever controls
the owner's GitHub account can now publish an update consoles accept.
The family server's domain, written in an entry of this morning while the
repository was private, stays in the public history (removed from the
files since): rewriting the history would break every copy and open pull
request, and the domain alone opens nothing (one key per console, one-time
QR codes for the admin page).
**Why:** the owner's choices, to publish without the PC.

## 2026-12-01 — Releases without a PC

**Decided:** `.github/workflows/release.yml` publishes from main: a version
in `ui/version.json`/`ui/version.js` with no `v<version>` release yet is
zipped and published (as `release.ps1`); a `versionName` in
`android/AndroidManifest.xml` with no `shell-v<version>` release is built on
Linux (`tools/ci-android.sh --apk`: the same packaging as `build.ps1`), signed
with the maOS key from two repository secrets (`MAOS_KEYSTORE_B64`,
`MAOS_KEYSTORE_PASSWORD`), published, and the site's installer rebuilt. The 5
newest releases of each kind stay (`.github/prune-releases.sh`). Every pull
request now also packages the APK (unsigned). UI 0.9.78 carries the "Relier
avec un QR code" button (a console runs the interface it downloaded, not the
one inside its APK, so the button needs a UI release).
**Why:** the owner wants maOS not to depend on the Windows PC.
**Cost:** the signing key is stored (encrypted) by GitHub: whoever can push
to main can publish a shell that consoles install. `release.ps1` and
`build.ps1 -Publish` still work from the PC.

## 2026-12-01 — A console links itself by reading the server's QR code

**Decided** (shell 0.4.58, server version 8): the server's web page
(Consoles › Ajouter une console, or "Relier à nouveau") and `maos-server
pair <console>` show a QR code of `https://<server>/pair#<code>`: a
one-time code, 10 minutes, stored hashed (`pairing.json`). On the console,
Paramètres › Serveur › "Relier avec un QR code" opens `ScanActivity` (the
camera full screen, back or front with Y, B cancels; ZXing core 3.5.3,
Apache-2.0, in `tools/fetch-libs.ps1`), which reads it; `Backup.pairAsync`
trades the code for the console's key (`POST /v1/pair`, no key needed,
sign-in tries limited like the page's) and links as by cable. A name
already known gets a new key, its saves stay. The page waits and says when
the console is linked. A device owner maOS gives itself the camera
permission (`Owner.prepare`).
**Why:** the owner asked to link a console without a computer. The key
still never shows on any screen (only a code that works once); linking by
cable stays.
**Replaces:** "linking by cable only" (2026-11-30, server CLI).
**Not tested yet** on the console (no Windows here to build and install the
APK): the CI compiles it; the camera, the decoding and the pairing round
trip need a try on the Redmi.

## 2026-12-01 — Automatic checks (CI) and the server's tests

**Decided:** `.github/workflows/ci.yml` runs on every pull request and on
main: the server's tests (`server/tests/test_server.py`: 42 tests, Python's
standard library, a server of its own on free ports, nothing on the
internet; on Python 3.10, Ubuntu 22.04's, and 3.13) and ruff's error rules; shellcheck on the
shell scripts; the JavaScript's syntax with Node (`tools/check-js.sh`: the
console's interface, the installer, the scripts inside the pages, the
server's web page included); the PC app compiled with Mono as C# 5 (what
Windows' own compiler takes); the Android shell compiled on Linux up to d8
(`tools/ci-android.sh`: the same libraries, checked against
`tools/libs.sha256`, and the privileged-permission guard of `build.ps1`).
The server takes `MAOS_PORT`/`MAOS_ADMIN_PORT` (its checks, for the tests).
**Found by the tests:** the web page's API answered its "page off" HTML with
200 when the page was off; now 404 with a JSON error.
**Found by a code review** (fixed, each with a test): a body the server did
not read (a GET with one, a refused upload, a chunked body) was read as the
next request on the connection, whose answer could reach another client
behind Caddy: a request with a body is now the last on its connection, and
chunked bodies get 411. HEAD sent the package or save anyway. A console name
in the owner API was not checked (`..` reached files outside `consoles/`).
The web page counted a revoked device's cookie as a failed try, so a house
sharing one address could be locked out, new sign-in included: only sign-in
links count now, a stale cookie is cleared. A bare game was held twice in
memory while wrapped (a big DS game could get the service killed on a 1 GB
server): it is now streamed from files. The installer ignored the server
fields on a phone that already had maOS and checked them only half-way
through an install: they are checked before anything runs and sent by
"Enregistrer" too. `link-server` said "linked" when the console had not
received it, and now says how to start again when the key was made but no
console was plugged in.
**Why:** the owner asked for quality. Until now everything was tested by
hand, then thrown away: nothing stopped a change from breaking the rest.

## 2026-12-01 — Public again: the site and the web installer come back

**Decided:** the repository is public again; the showcase (`site/`, the
console in 3D, now with an "Installer maOS" button) and the web installer
(`installer/`, WebUSB with its own adb client) are back on GitHub Pages
(`.github/workflows/installer.yml`, with the newest `shell-v*` APK), restored
from history. The installer follows today's `build.ps1 -Install`: games
up to `.gba`, `.sfc`/`.smc`, `.nds`; `wm set-fix-to-user-rotation` may be
gone (harmless); lightening stays off. New: "Serveur de la famille" in
Plus d'options: the server's address and the console's key go to the
console over the cable (`maos_server_url`, `maos_server_key`), never on its
screen. Updates (consoles, `maos-server update`) need no key any more; a
private copy still can use one. The family server's domain is no longer
named in the docs.
**Why:** the owner asked for it. The family console stays the priority
("The family first"): the public side is offered as it is, without chasing
every brand's obstacles.
**Supersedes:** "Private repository, no public installer" (2026-11-30).
**Not tested yet:** the installer on a real phone since the move to crDroid
(WebUSB cannot run here).

## 2026-12-01 — The owner's web page, for a phone

**Decided** (server version 8): the server serves its own page at
`https://<server>/admin/` (through Caddy, like the consoles' API): state
(the checks, in French), consoles (last contact, saves, previous copy, put a
deleted one back, remove), games (add from the phone's files: a bare game is
made into a `.mgame` by the server; remove), settings (alerts set up in one
tap: the server picks an ntfy topic; signed-in devices). Installable on the
home screen (manifest, maOS icons drawn by the server). Sign-in by a
one-time link valid 10 minutes, printed as a QR code by `maos-server
admin-link` (and by the first install): it gives the browser its own session
(HttpOnly, Secure, SameSite=Strict cookie, a year; hashed in `admin.json`,
revocable one by one, `admin-web off` for all). No password. Changes need
the `X-Maos-Admin` header; 10 refused tries block an address 10 minutes.
Linking a console is refused there (its key never shows on a screen).
Alerts are now in French, and tapping one opens the page.
**Why:** the owner wanted to manage the server from a phone, with as little
to do as possible. A page served by the server works on Android and iPhone,
needs no app to build, sign or update (`maos-server update` updates it), and
ntfy already brings notifications without Google or keys.
**Replaces:** in part, the 2026-11-30 choice that the owner API is reached
only by SSH: the page reaches the same routes from the internet, behind its
own sessions. The SSH route (PC app) stays as it was.

## 2026-12-01 — The server warns its owner; the PC app shows each console's last contact

**Decided** (server version 7): a systemd timer runs `maos-server check
--notify` every hour; when the problems change (new, or fixed), the server
POSTs a short text to the address of `maos-server notify <url>` (ntfy by
default: free, no account, the phone app; any address taking a POST works),
urgent for a failure. Never twice for the same thing (`check-state.json`);
an alert not sent is tried again next hour. `check` also warns about a
linked console not seen for 7 days. Times in `seen.json` now carry their
offset (a server is often on UTC). The PC app's Sauvegardes shows, per
console, the last contact and last save received (red after 7 days).
**Why:** the owner wanted to hear from the server when something breaks
rather than looking; ntfy needs no mail server, no account and no key.

## 2026-12-01 — The server does everything; the PC app is one way to drive it

**Decided** (server version 6): every job of the PC app can be done on the
server with `maos-server`, over SSH from any computer: `library add` (a
package as it is, or a bare game file made into a `.mgame` on the server:
CRC32 in the libretro database, year, players, box art, title screen,
screenshot, the same way as `tools/pack-game.ps1`; database lists cached in
`/var/lib/maos-server/cache`), `library list`, `library remove`, `saves
<console>`, `undelete <console> <path>`. The installed command reads the
files given to `library add` as root and hands them over, so they can sit in
a home folder. The owner API gains `PUT /api/library/rom/<file name>`: the
server wraps the bare game itself. `tools/link-server.sh` links a console
from Linux or macOS, or from the server itself with the console plugged in
(`maos-server add <console> | tail -n 1 | sh tools/link-server.sh <url>`:
the key is never shown).
**Why:** the owner asked how someone with only a server and no Windows would
manage it. The logic lives in one place, the server; the app and the
commands are two ways to reach it.
**Kept:** linking by cable only (the key never goes through the console's
screen). **Next:** the PC app can send bare games to the new route and
drop its own wrapping.
Tested here against a local copy of the database: a recognised Game Boy
game (title, year through another region, players, box art, title screen),
an unknown one with `--name`, a cover of its own, files in a folder the
service user cannot read, the API route, saves and undelete.

## 2026-12-01 — The server installs and updates itself from GitHub

**Decided** (server version 5): `install.sh` alone (no `maos-server.py`
beside it) fetches the server from GitHub (contents API, `main`), with a
read-only token as the repository is private (`MAOS_GITHUB_TOKEN`, kept in
`/etc/maos-server/github-token`, root only; repository and branch in
`/etc/maos-server/source`). `sudo maos-server update` fetches `install.sh`
and `maos-server.py`, runs that `install.sh` when the version is newer
(`--force`: anyway), then `maos-server check`. The PC app keeps its own way
(copies the files it carries over SSH).
**Why:** someone with only a server and no Windows was stuck at the
install and the updates. With the server's commands (library and saves,
`link-server.sh`, entry above), nothing needs Windows any more.

## 2026-12-01 — The server says how it is going

**Decided** (server version 5): `maos-server status` (service, each
console's saves, profiles, last contact and last save received, library,
disk; `--json` for a script), `maos-server check` (data permissions, disk,
service, both ports, running against installed version, the HTTPS address
as the consoles reach it, consoles that never backed up, unfinished uploads,
invalid library files; exit code 1 on a failure) and `maos-server logs`
(journalctl). The server now notes, per console, when it last called and
last sent a save (`seen.json`, by the server's clock: a save's own time is
the console's); the owner API's console list carries them too (`seen`,
`upload`, `profiles`, `deleted`), unused by the PC app for now.
**Why:** the owner asked for commands to see the server's state on the
server itself. `saves` and `library` came with PR #2 (server version 6,
entry above).

## 2026-12-01 — The logo's start animation

**Decided** (UI 0.9.77): at maOS's start, a little like the Switch's
"click": the three dark buttons spin in (three quarters of a turn, growing)
and settle, the blue one drops from above into its place with a small
bounce, the logo gives a short press, then "maOS" slides in beside it
(about 1.6 s; the boot screen stays 1.9 s instead of 1.4 s). Replaces the
blue button's pulse. No animation when the system asks for reduced motion.
**Why:** the owner asked for it.

## 2026-12-01 — Game Boy Advance and Super Nintendo

**Decided** (shell 0.4.57, UI 0.9.76): `.gba` games run with libretro's
mGBA, `.sfc` and `.smc` with Snes9x (both downloaded by the console like
the other cores; both light enough for the Snapdragon 660, unlike the DS).
Touch controls: Game Boy Advance B, A with L and R at the top; Super
Nintendo X, A, B, Y in a diamond with L and R (the DS's layout, without its
touch screen). The PC app and `pack-game.ps1` know them (libretro's "Game
Boy Advance" and "Super Nintendo Entertainment System" lists; a `.smc`'s
512-byte copier header is skipped for the checksum). Platform in a package:
`gba`, `snes`.
**Why:** the owner chose them next: a bigger family catalogue that runs
smoothly. Not tested with a game yet (none on the PC).

## 2026-12-01 — Game profile (root) and tools/perf.ps1

**Decided** (shell 0.4.55–0.4.56): `tools/perf.ps1` measures a game while it
is played (images per second and frames dropped from SurfaceFlinger's
timestats, sound underruns, the game's busiest threads, clocks,
temperatures, memory). While a game runs, maOS applies a root "game
profile" and undoes it when back (and at its start): the app in front
(the game) gets a minimum boost (`top-app` uclamp 40), the GPU keeps at
least its middle power level, the schedulers climb without delay. crDroid's
power service (libperfmgr) writes its own values back after every touch,
so the profile locks the few files it sets (read-only for that service,
not for root) and unlocks them in the undo. Its "sustained performance"
mode would cap the big cores at 1.4 GHz on this phone: not used. The
kernel ignores minimum clocks written by hand (they stay at 633/1113 MHz);
the boost does that job for the game's threads.
In-game saves (SRAM) are also written every 30 s when they changed, as
melonDS DS keeps them in memory until the pause menu or quitting.
**Measured** (SoulSilver, 5 min of play): 61.4 images/s on average, lowest
54 over 10 s, the emulation thread at 60–89 % of a big core at its top
clock (2.2 GHz), 47–58 °C (no thermal throttling). The dips are the
emulation itself reaching the limit of one core in heavier moments: clocks
are already at their maximum, so the profile cannot add much there. The
sound counter stayed at 0 although cuts are heard: LibretroDroid's own
buffer hides them from Android's count, so that column does not catch them.
**Next levers:** the emulator's own cost (melonDS DS against the old core,
its options), not the phone's settings.

## 2026-12-01 — Orientations (discussion with the owner)

**Decided** (directions, not built yet unless said): maOS turns old phones
into a retro console **with no required extra cost**. It stays a layer on
Android (no rebuilt crDroid); Magisk stays the root brick. Root's goal: an
optimised, reproducible setup, the hard-coded `SystemSetup` settings to
become data profiles (common, per processor family, per device such as
`lavender`), with a "game" profile applied while `GameActivity` is open and
undone after. Casting stays Miracast (no maOS TV; PR #3 to test on the LG
TV). maOS stays the retro console: new multiplayer games would be a web app
hosted apart, opened as a `.mapp` and offered by the family server; retro
for two stays in maOS (Game Boy link over the local network, Gambatte's
link options, to check on the Android build). The server holds the logic,
the PC app is a remote (PR #2). The key never goes through the console's
screen. Phone-as-controller by QR code: later, only with a working TV.
**Open pull requests** (from that discussion, not merged): #1 screen
capture for the showcase, #2 server CLI (server version 5), #3 game alone
on the TV (shell 0.4.53): its version numbers now collide with main (shell
0.4.54, server 4) and must be renumbered when merged.

## 2026-12-01 — DS games on melonDS DS; one process per game

**Decided** (shell 0.4.52–0.4.54, UI 0.9.75): DS games run on libretro's
**melonDS DS** core (`melondsds`) instead of the old `melonds`. With the old
one, Pokémon SoulSilver showed "erreur de communication" at Start as soon as
a save existed: its save was intact (checked: both blocks' CRC16 right), but
the old core, finding a `.sav`, set the cartridge up from the file's size and
lost the infrared chip HeartGold/SoulSilver carts carry (Pokéwalker), which
the game talks to over the save's line. melonDS DS emulates it (the game
offers "Connexion au Pokéwalker") and loads the save. melonDS DS gives the
save to maOS like the other cores (`.srm`); a `.sav` left by the old core is
used when there is no `.srm` yet (the owner's was copied by hand). Also, the
game's process now ends with the game (two seconds after, for the core to
close): a core loaded twice in one process can keep state from the first
game. `.sav` counts as a save (listed, backed up).
**Why:** the owner's SoulSilver save would not load.
**Left:** melonDS DS has its own option names (`melonds_screen_layout1`,
`melonds_firmware_language`...): the defaults fit (screens one above the
other); the old core's options are still passed and ignored. The pause
menu's save made with the old core (`.state`) cannot be loaded by melonDS
DS. DS speed on melonDS DS still to be felt in play.

## 2026-11-30 — DS speed: melonDS's options really on; no free games left

**Decided** (shell 0.4.51, UI 0.9.74): the DS options were given as
"Enabled" while melonDS spells them "enabled": the JIT and the threaded
renderer were most likely off, hence the slow Pokémon Blanche and its
broken sound. Now lowercase (checked: the core's options are logged at
each game start, `adb logcat -s maOS`). The DS also gets the normal sound
buffer instead of the low-latency one (a late frame no longer starves the
sound), and French as the DS language (games in several languages).
Measured on the title screen: the emulation thread at about 66 % of one
core, no new sound underrun in 20 s. To confirm in real play.
Concentration Room, robotfindskitten and Thwaite leave the catalog too:
maOS ships no free game any more, the family's games come from the server.
**Why:** the owner found Pokémon Blanche choppy, sound and picture, and
asked to remove the last free games.
**If still slow:** the Redmi has little free memory during a DS game
(about 100 MB free, swap in use); next levers are closing what the home
keeps in memory while a game runs, and the newer "melonDS DS" core.

## 2026-11-30 — The family's games come from the server; five free games go

**Decided** (UI 0.9.73): the owner's games are on the family server
(Super Mario Bros., Pac-Man, Sonic, Tetris, Zelda, Pokémon SoulSilver, and
the Elon app), installed from the Bibliothèque's "Sur le serveur". Tobu
Tobu Girl, Libbet, 2048, Waternet and µCity leave maOS's catalog (and
their pictures, `ui/art/`); Concentration Room, robotfindskitten and
Thwaite stay. Saves already made in them are left where they are.
**Why:** the owner wants only a few chosen games to start with.

## 2026-11-30 — Nintendo DS (melonDS), and Accès root in Maintenance

**Decided** (shell 0.4.50, UI 0.9.72, server version 4): `.nds` games run
with libretro's melonDS core (downloaded by the console like the others).
Its two screens sit one above the other in the middle of the landscape
screen (`melonds_screen_layout` Top/Bottom), so maOS's controls keep the
sides: the pad, X A B Y in a diamond, L and R above them, Select and Start.
A finger off the controls goes to the game: the lower screen is touched
directly (`melonds_touch_mode` Touch). Started straight into the game, no
DS BIOS or firmware. A DS game is up to 512 MB: packages up to 512 MB on
the server and the console, and the console writes a package's game file
straight to disk (it was read into memory, 64 MB at most). The PC app and
`pack-game.ps1` know `.nds` (libretro's "Nintendo - Nintendo DS" lists).
"Accès root" moves from Système to Maintenance (admin only).
**Why:** the owner asked for the DS core, to try a DS game, and for root
under Maintenance.
**Tested** with the owner's Pokémon SoulSilver (128 MB): added from the PC
app (recognised, box art), installed over Wi-Fi from "Sur le serveur" in
about 20 s, the melonDS core fetched at first launch; intro, title screen
and the first dialogues run, a tap on the lower screen works, the pause
menu's save works (a 7 MB `.state`). The game process uses about one core.
**Not checked yet:** the in-game save (whether melonDS gives it to maOS as
`.srm` or writes its own `.sav`, which the server backup would not know),
and the speed over a long session.

## 2026-11-30 — maOS Serveur finds a game's box art by itself

**Decided:** before wrapping a bare game file, the PC app looks it up the
way `tools/pack-game.ps1` does: its CRC32 (and without the NES header) in
the libretro database's No-Intro list gives the exact title; the year and
players come from the same database; box art, title screen and screenshot
from libretro-thumbnails (the title screen stands in when there is no box
art). Unknown checksum: the file's name is tried against the list (World,
Europe or USA first). The name window shows the box art found, what was
recognised, and the name to check. The lists are cached in
`%LOCALAPPDATA%\maOS\cache`; without network the game goes without.
**Why:** the owner asked for the thumbnail to be found automatically.
Tested: `tetris.gb` recognised as "Tetris (World) (Rev 1)", 1989, with its
three pictures. The name fallback is not tested yet.

## 2026-11-30 — The family library on the maOS server

**Decided** (server version 3, shell 0.4.49, UI 0.9.71): the server keeps
the family's games and apps (`library/`, one `.mgame` or `.mapp` each,
checked when added: valid zip, its json's id matching the file name, the
game file present). Every linked console sees them in its Bibliothèque
under "Sur le serveur" (only those it does not have) and installs them
over Wi-Fi; the shell (`ServerLibrary`) drops the package where maOS opens
packages, so it ends up exactly as if it came by cable. Covers are fetched
once into `files/server-art/`. The PC app gains a Bibliothèque tab: "Ajouter
un jeu" takes a package, or a bare game file that it wraps into a `.mgame`
after asking the game's name; "Retirer" keeps the package aside on the
server. One catalog for the whole family, no per-console choice.
**Why:** the owner asked to manage the Bibliothèque from the PC tool, with
ROMs or packages, for every console.
**Never:** the library is only for the household's own consoles (their key);
it is not a store and nothing points to where games come from.
**Also:** `build.ps1` hands the compiled classes to d8 as one jar (listed one
by one, the command line passed Windows's limit); the PC app's buttons
trigger on their own release (a standard click was lost inside card rows).
Tested: server updated from the app, a .mapp and a bare ROM added, Elon
uninstalled on the console and installed back from the server over Wi-Fi.

## 2026-11-30 — A showcase page, not published

**Decided:** `site/index.html`, one page: the console in 3D (Three.js from
jsDelivr: a Redmi Note 7 in landscape, its drop notch on the left, in a
GameSir G8 Galileo), its screen drawn like maOS with three views
(Accueil, Bibliothèque, En jeu), four short points and the hardware. It
is not published: GitHub Pages needs a public repository (free plan) and
the repository stays private ("Private repository, no public installer").
Open it from the repository root (`tools/serve.ps1 -Root .`, then
`/site/`), as it uses `ui/fonts`.
**Why:** the owner asked for a quick project page, and chose to keep it
unpublished for now.

## 2026-11-30 — maOS Serveur looks like maOS, and says little

**Decided:** the PC app is drawn like the console: brand.css colours, the
logo in its corner and as its icon (made by build.ps1 from
ic_launcher.xml's shapes), white rounded cards with hairlines, pill
buttons, a segmented control for its three parts (Console, Sauvegardes,
Serveur). Segoe UI stands in for Inter (Windows Forms cannot load the
woff2 files). Words cut to the minimum: no explanations under fields, a
state in two or three words ("Branche la console", "À jour"). The
console is found by itself (no "Actualiser"); its name is typed freely
and made valid ("Salon de Léa" → salon-de-lea); the server page shows one
action only when one is needed (Installer, Mettre à jour, Redémarrer).
Sharp on scaled screens (DPI aware), centred above the taskbar.
**Why:** the owner wants it to look like maOS and to be very simple for
people who know little about computers.

## 2026-11-30 — maOS Serveur, a PC app for the server

**Decided** (server version 2): one Windows app, `maOS-Serveur.exe`
(`tools/server-app`, C# 5 and Windows Forms, built with the compiler that
comes with Windows), does the three jobs: link the console plugged in (the
key is made on the server over SSH and sent over adb, never shown), look
after the consoles and their saves (download, previous copy, put a
deleted one back, remove a key), install and update the server (its files
are inside the app; it says when the server is older). The server gained
an owner API on 127.0.0.1:8788 only, reached by an SSH tunnel: SSH is its
lock, and it refuses other host names and changes without its header (a
web page on the PC cannot use the tunnel). Settings in
`%APPDATA%\maOS\serveur.json`, no key in them.
**Why:** the owner asked for one utility, as an .exe, that sets up a
console for a server, automates the server side and administers it.
**Replaces:** the browser admin page and `tools/server-admin.ps1`, written
and dropped the same evening before release. `tools/link-server.ps1`
stays, for a console whose owner has a key but no SSH access.
Tested on the PC against the family VPS: update, relink of `maos-1` with
a new key, saves listed and downloaded.

## 2026-11-30 — The maOS server: saves backup, linked by cable

**Decided** (shell 0.4.48, UI 0.9.70): our own small server
(`server/maos-server.py`, Python standard library, behind Caddy for
HTTPS; `server/install.sh` for Ubuntu). One key per console, made on the
server (`maos-server add <console>`) and sent to the console by cable
(`tools/link-server.ps1`); the console never shows or asks for it.
Backup after each game, at start and on demand: what the server lacks
or has older is sent, with the profiles. Restore (admin, Paramètres ›
Serveur) brings back what the console lacks, never overwriting. The
server keeps the copy each upload replaces and every deleted save.
Packages (.mgame, .mapp) on the server: later.
**Why:** the owner chose linking by cable only (no key typed on the
console, nothing to pair on screen), our own server over a generic file
server (one key per console, revocable), and the backup with the link.
Tested end to end on the console against a local server, then for real:
the family's server is the owner's VPS (Ubuntu 26.04) at
its own domain, a block added to the Caddy that already serves
another site there; the family console is `maos-1`.

## 2026-11-30 — A server per household, optional (not built yet)

**Decided:** saves backup, and later the Bibliothèque's packages (.mgame,
.mapp), may come from a server that each maOS setup configures for
itself: its address and a per-console key. The owner's VPS is one such
server, for the owner's family only. It is never a shared or public
store. Without a server, maOS works as today: packages come by cable
(`tools/push.ps1`), and saves stay on the console.
**Why:** the owner has a small VPS for their family's consoles. Other
households would bring their own server. Commercial games must never be
distributed, so a server only serves the consoles it knows, over HTTPS.
**Does not replace** "For non-technical people, open source, no server":
maOS still needs no server; this one is optional.

## 2026-11-30 — Game names, title screens for every free game, Mega Drive checked

**Decided** (shell 0.4.47, UI 0.9.67–0.9.69): the pause menu shows the
game's name from its package (`playGame`, with the name; older shells
keep the file name). The four free games without a picture (Libbet,
2048, Waternet, µCity) get their title screen, captured on the console
and scaled back to the Game Boy's 160×144. The Bibliothèque panel's
head no longer runs into the details: a two-line name takes its room
from the cover, which shrinks, and the buttons stay on the screen.
Sonic (Mega Drive) was played on the console: picture, sound and
controls work. The touch A button overlaps the right edge of the
Mega Drive picture (wider than the Game Boy's); left as is for now.
**Why:** the owner asked for the three; every game in the Bibliothèque
now has a picture.

## 2026-11-30 — Room for the camera notch

**Decided** (shell 0.4.46, UI 0.9.65–0.9.66): the front camera sits in the
left edge in landscape (80 px wide on the console, rows 460–620). The
shell measures the notch (`DisplayCutout`) and gives the page
`--cutout-left`; every screen's content moves right by it (home, pages,
open app, lock screen), while backgrounds and separator lines run under
the camera to the edge. 0 on a screen without notch.
**Why:** the owner found the interface too close to the camera.

## 2026-11-30 — No location dot; landscape that never flips

**Decided** (shell 0.4.45):
- Android's location indicator (a blue dot top right, always on since maOS
  uses location for Wi-Fi names) is turned off: `device_config put privacy
  location_indicators_enabled false`, applied by maOS at every start
  (`SystemSetup`), turned back on by `undo()`.
- maOS and its games ask for fixed landscape (`screenOrientation=
  "landscape"`) instead of landscape following the sensor: turning the
  console upside down no longer flips the screen. It stays the way the
  start-up screens are drawn (rotation 90°).
**Why:** asked by the owner.

## 2026-11-30 — Switches keep their own size

**Decided** (UI 0.9.64): the on/off switches go back to 6.4vh (69 px): at
button height they looked disproportionate (owner). The sleep choice stays
at `--h-btn-s`.
**Supersedes:** the switches part of the entry below.

## 2026-11-30 — Every control in a row is as tall as its buttons

**Decided** (UI 0.9.62–0.9.63): the sleep choice (segmented control) and
the on/off switches take `--h-btn-s` too (91 px on the console), like the
buttons in a row; they were about 85 and 69 px.

## 2026-11-30 — Taller buttons

**Decided** (UI 0.9.61): the owner found the buttons too thin. `--h-btn`
8.4vh → 10vh (standalone and round buttons), `--h-btn-s` 7vh → 8.4vh
(buttons in a row); list rows 11.5vh → 12.8vh to keep room around them.

## 2026-11-30 — One margin for the four screen edges

**Decided** (UI 0.9.60): the screen's edge margin `--m` is the same on the
four sides, 6.4vh (69 px on the console), instead of 5.5vw on the sides
(129 px) and 3.4vh / 5vh at the top and bottom (37 / 54 px). The gaps
between elements were already the same across and down (the spacing
scale is in vh).
**Why:** the owner asked for horizontal and vertical spacing to match.

## 2026-11-30 — Separators back

**Decided** (UI 0.9.59): the owner preferred the hairlines. All four are
back: under the home's top bar and under every page bar, between the
Paramètres menu and its section, between the clock, Wi-Fi and battery,
and between the rows inside a card. The rest of the design pass stays
(cards, radii, button sizes, actions as buttons, quiet empty places).
**Supersedes:** the "No lines" rule of the entry below.

## 2026-11-30 — Design pass: the rules of maOS's look

**Decided** (UI 0.9.56–0.9.58; replaces the brief `docs/DESIGN-PASS.md`):
the look stays "Doux" (a more colourful direction was shown and set
aside); its finish follows these rules, in `ui/css/maos.css`:
- **No lines.** Space and surfaces separate things: no hairline under the
  bars, between the Paramètres columns, in the status bar, or between rows.
  Rows that follow each other make one white rounded card.
- **Three radii and the pill**: `--r-s` (menu items, fields), `--r-m`
  (cards, covers), `--r-l` (tiles, panels); `--radius-pill` for pills and
  round buttons. A selection ring follows the shape it surrounds.
- **Two button heights**: `--h-btn` for every standalone button, round ones
  included (Retour, dock, Lancer, profile chip, saves); `--h-btn-s` for a
  button inside a row (grey fill on the white card, red to confirm).
- **One page header**, the same everywhere, and the content starting
  `--s4` below it (Paramètres menu and section, Bibliothèque, pages).
- **Actions are buttons**, never grey values: Vérifier, Redémarrer and
  Éteindre (one "Console" row), Rechercher / Recommencer (Diffusion).
- **Empty places are quiet**: an empty home slot and "Ajouter un profil"
  are a light fill without outline; the admin's lock sits beside its name,
  off the avatar.
**Why:** the owner asked for consistent radii, sizes and spacing and an
overall cleaner feel, not new features.

## 2026-11-30 — Bibliothèque panel without scrolling; saves on their own page

**Decided** (UI 0.9.55): the panel of the game in focus never scrolls. It
shows the cover, console, name, year and players, then one button that
installs the game or, once installed, uninstalls it (a second tap
confirms), and for an installed game a round button (a floppy disk) that
opens its **Sauvegardes** page (the profile's saves, each can be deleted;
Retour or B back to the Bibliothèque). Playing from the Bibliothèque: a
second tap on the cover, as on the home. The title screen and screenshot
are no longer shown in the panel.
**Why:** the owner found a scrolling panel unclear; one place per task.

## 2026-11-30 — Safety nets for a console that updates itself

**Decided** (shell 0.4.44, UI 0.9.54), after an outside review of maOS's
layers:
- **Interface rollback**: a new interface is on trial until its page calls
  `MaOS.ready()`; 15 s without it and maOS goes back to the previous one (or
  the APK's) and never installs that version again (`Updater`, "Trial").
  Tested on the console (`maos_trial_test`).
- **Games in their own process** (`:game`): an emulator core that crashes no
  longer takes maOS down.
- **Crash log** `files/logs/maos.log` (readable over the cable): Java
  crashes, native crashes read from Android's crash buffer as root,
  rollbacks, root lost.
- **Root**: maOS remembers root worked; "Accès root: Perdu" in Système and a
  notice at start if it goes. crDroid's updater is frozen (an update would
  replace boot.img and Magisk); crDroid is updated by hand
  (docs/CRDROID.md). Restart tested.
- **System app, prepared**: the Magisk module `maos-system` makes maOS a
  privileged system app (docs/SYSTEM-APP.md), first for
  `BLUETOOTH_PRIVILEGED` (pairing without Android's window). crDroid refuses
  to boot if a system app asks for an unlisted privileged permission, so
  `build.ps1` checks the list. Installed the same evening and restart
  tested; as a system app maOS's SELinux domain (`priv_app_36`) could not
  reach Magisk, so the module also carries `sepolicy.rule`
  (docs/SYSTEM-APP.md, "Root and SELinux").
**Why:** the console updates itself at the family's, where nobody can repair
a white page or notice silent losses.

## 2026-11-30 — Physical controllers, in games and in maOS

**Decided:** maOS supports physical controllers everywhere
(docs/CONTROLLERS.md; shell 0.4.43, UI 0.9.50): in games (buttons by
position, a player per controller, touch controls step aside, PS/Home opens
the pause menu), in every maOS screen (a blue ring moved with the cross,
ok / back / home / menu), and Paramètres > Manettes to pair Bluetooth
controllers, since Android's settings are out of reach behind maOS.
**Why:** prepares the GameSir G8 Galileo (USB-C); a DualShock 4 is the same
kind of device for Android, so it is the test controller now. DualShock 4
first: the phone's kernel (4.19) has no DualSense driver; the DualSense is
prepared too (named, pairing hint) and should work through Android's
fallback key map, to be tested.

## 2026-11-30 — One packages/ folder; Elon is back as a package

**Decided:** `tools/pack-game.ps1` and `tools/pack-app.ps1` both write to
one git-ignored folder, `packages/` (was `games/` and `apps/`);
`tools/push.ps1` sends each kind where maOS expects it on the console.
Elon (the robot's web app on the home server) returns as `elon.mapp`, its
tile drawn from its own pixel face (`website/console/icon.svg` in the elon
repository). Its page now shows only Elon's face, retro (dark screen,
square pixels), and its six mood buttons, each with its mood's own little
face; "Parler" and the status pill are gone (a message shows only when Elon
does not answer).

## 2026-11-30 — Custom apps are packages too (.mapp); one way to add things

**Decided:** a custom app (a web app: the home server's page, a site) is an
app package, `<id>.mapp` (`app.json` with name, address, two colours, a
built-in drawing; optional `icon.svg`/`icon.png` or `cover.png`), made by
`tools/pack-app.ps1`, opened by the shell into `files/apps/<id>/`
(`AppPackages.java`, shell 0.4.42, UI 0.9.49). Like a game on the console,
it is installed at once and uninstalled from the Bibliothèque.
**One way for everything:** make the package on the PC, send it with
`tools/push.ps1` (renamed from `games.ps1`; it sends games, apps and the
console's config), remove it in the Bibliothèque. Documented in
`docs/PACKAGES.md` (was `GAME-PACKAGE.md`).
**Kept:** the config's older `apps` list is still read, so nothing breaks.
**Tested on the console:** a test app packaged, sent, shown on the home and
in the Bibliothèque, then uninstalled (its folder removed).

## 2026-11-30 — Elon off the console; custom apps to be made like games

**Decided:** the Elon web app is removed from the family console's
`console/config.json`. Custom apps like Elon will get one harmonised way to
be made and added (next piece of work), as games now have their package.
**Also:** `tools/games.ps1` sends `console/config.json` to the console (it
was lost when the phone moved to crDroid, so names and box art crops were
missing), and reloads maOS's page instead of a force-stop that never reached
it.

## 2026-11-30 — Box art, game packages, and a Bibliothèque in two columns

**Decided:**
- **Game package** (`<id>.mgame`, docs/GAME-PACKAGE.md): the game, a
  `game.json` (name, console, year, players) and its pictures (box art, title
  screen, screenshot) in one file, made on the PC by `tools/pack-game.ps1`
  from the libretro database (recognised by checksum) and libretro-thumbnails.
  The shell opens it in maOS's games folder (`GamePackages.java`, shell
  0.4.41); `tools/games.ps1` copies packages and no longer deletes anything on
  the console (uninstalling is the Bibliothèque's job).
- **Home**: the square tile stays, showing the box art.
- **Bibliothèque**: two columns that only scroll down: the covers on the
  left (box shape, 3:4, the picture whole over a blurred copy of itself), and
  a third of the screen on the right for the game in focus (first tap
  focuses, second tap plays, like the home). The panel shows only what is
  needed: name, console, year, players, the play/install button, title
  screen and screenshot, the profile's saves, uninstall. Authors, licences,
  sizes are no longer shown (kept in `apps.js`).
- **Nothing scrolls sideways** except the home shelf.
- **Free games**: libretro-thumbnails has no box art for these homebrews,
  only title screens for some: Concentration Room, robotfindskitten, Thwaite
  and Tobu Tobu Girl ship theirs in `ui/art/`; the others keep their drawn
  icon.
**Why:** the owner wanted games with real covers, packages prepared on the
PC that maOS reads by itself, and a library with the selected game always
visible.
**Supersedes:** the game page of the previous entry (now the panel), and
copying ROMs and box art by hand (still read).

## 2026-11-30 — The Boutique becomes the Bibliothèque; no manage mode on the home

**Decided:** the Boutique app is now the **Bibliothèque** (`ui/js/library.js`,
app id `library`), the one place to manage games and apps: "Sur la console"
first (installed, last played first), then what can be installed, by
console. A game's page has Jouer / Installer, Désinstaller (a second tap
confirms) and, once installed, the saves of the profile playing now (each can
be deleted, a second tap confirms). The page opens without Wi-Fi; only a
download asks for it.
**Removed:** the dock's "Gérer" button and the home's manage mode (remove
badges, the game sheet `gamesheet.js`): the home is only for playing.
**Why:** the owner found one place for install, uninstall and saves simpler
and more relevant than a mode hidden in the dock.
**Also:** the library cards keep their name and button at the bottom left
and the icon in the top right corner, so a long name never runs over the
drawing (item 7 of docs/DESIGN-PASS.md).
**Next, asked by the owner:** a fresher, more colourful and original look,
games with box art.

## 2026-11-30 — The interface is written for a modern web engine

**Decided:** maOS's interface targets the family console's engine (crDroid,
WebView 156), no longer MIUI's WebView 83: `gap` and `inset` instead of
hand-placed margins, `:focus-visible` (an outline for a pad or keyboard, none
after a tap), and view transitions: the tapped tile becomes the page or app it
opens and the page shrinks back into it (`M.morph` in core.js; a page's state
is decided at once and the animation catches up, so a quick double tap never
leaves a page half open). Without the API, the old entrance animations play.
The UI still loads as classic scripts (a WebView cannot load ES modules from
local files).
**Also:** the MIUI-only tools are gone (`tools/root.ps1`, `phone/debloat.ps1`);
`docs/REBUILD.md` is rewritten for crDroid, `tools/games.ps1` copies into
maOS's own folder, `build.ps1 -Install` works on Android 17.

## 2026-11-30 — Private repository, no public installer

**Decided:** following "The family first", the public side is removed: the
web installer and its QR code page (`installer/`), the showcase site
(`site/`), the GitHub Pages workflow and site, the web emulator lab (`labs/`)
and `docs/INSTALLER.md`. The repository is private again.
**Why:** they only served other people's phones; the family console is set up
by cable (docs/CRDROID.md). Kept in git history if the public project comes
back.
**Consequence:** a private repository answers releases only with a key, so the
console has the read-only GitHub key again (sent by cable, `maos_github_token`,
as before); `Updater` uses it when set.
**Supersedes:** "Public repository, site on GitHub Pages", "Install by QR code
at the phone's welcome screen", "Plain words" installer work.

## 2026-11-30 — crDroid replaces MIUI on the family console

**Decided:** the Redmi Note 7 runs crDroid 13.1 (Android 17, based on
LineageOS, official for lavender, maintained monthly by ganx0000, OTA updates)
instead of MIUI; maOS on top as device owner, set up by cable (no MIUI
restrictions any more).
**Why:** MIUI stays underneath even when hidden: its weight, its security
center refusing installs, its pop-ups, a frozen Android 10 and web engine 83.
Compared: LineageOS 18.1 (Android 11, proven, kernel 4.4, no repartitioning,
but unmaintained since February 2024, only an unofficial continuation);
LineageOS 21/22.2 (abandoned; 22.2 reports of Novatek touchscreens not
responding, and this phone's is Novatek); crDroid 13.1 (the only living,
official system for this phone). crDroid won.
**Cost:** it moves the phone to dynamic partitions; going back (MIUI or
LineageOS 18.1) needs Xiaomi's full fastboot ROM. Accepted.
**Files** (verified against the official checksums, kept in git-ignored
`root/crdroid/`): `crDroidAndroid-17.0-20261110-lavender-v13.1.zip`
(SHA-256 faf36101…1d50e6), `OrangeFox-R11.3_1_kernel_419-lavender.zip`
(the recovery crDroid points to), firmware
`fw_lavender_miui_LAVENDERGlobal_V12.5.3.0.QFGMIXM_0baf420181_10.0.zip`
(crDroid asks for V12.5.3.0; the phone had V12.0.3).

## 2026-11-30 — The family first, all the way

**Decided:** maOS is now built first as an exceptional console for the
family, on the Redmi Note 7, with no restraint: root, anything the phone
allows, possibly a custom system base instead of MIUI. Work that only serves
other people's phones is paused: per-brand guides, Xiaomi workarounds for
QR-installed consoles (shell updates while "MIUI optimization" is on), the
showcase's install journey.
**Why:** a public product means fighting every brand's and Android version's
obstacles, testing on many phones and supporting strangers: another job than
building a great console. That was spending the energy on other people's
constraints instead of on the experience.
**Kept:** the code stays free (GPL-3.0), clean and documented; what is good
for the family (UI, built-in emulators, touch controls, saves) works for
anyone later. The showcase, the QR install and the installer stay online and
documented, ready to resume.
**Supersedes, for now:** "For non-technical people" and "Install by QR code"
as the project's priority (both stay valid, paused).

## 2026-11-30 — Our own bricks where they make maOS; proven ones underneath

**Decided:** maOS builds itself everything that makes the experience (UI,
touch controls, pause menu, saves per profile, installer, its USB adb client)
and reuses proven open source bricks for the deep technical layers (libretro
cores, LibretroDroid's video/audio/input plumbing). A reused brick that
blocks us gets replaced by our own, as `installer/adb.js` replaced the Tango
libraries when they lost packets.
**License:** maOS is GPL-3.0 (`LICENSE`), as LibretroDroid requires.
**Libraries:** fetched by `tools/fetch-libs.ps1` from their official
repositories, checked against `tools/libs.sha256`, not committed.

## 2026-11-29 — Emulators built into maOS (like Lemuroid)

**Decided:** retro games run inside maOS itself, with the libretro cores
(the emulators RetroArch uses) embedded through LibretroDroid, the open
source library behind the Lemuroid app. maOS draws its own touch controls,
pause menu and saves per profile.

**Why:** every evening's problem had one cause: maOS borrowed what the phone
had, and each phone refused it a different way.
- RetroArch is a separate app: MIUI refuses to let maOS install it silently
  on a console set up by QR code ("Permission Denied" from its security
  center), and its screens flash on top of maOS.
- A shared `/sdcard/maOS` folder needs Android 10's legacy storage, which a
  QR-installed maOS does not get.
- Web emulators (EmulatorJS) were tried: the current versions need a newer
  web engine than the phone's (Chrome/WebView 83: `??=`, `replaceAll`); the
  old 3.1.5 starts but barely shows anything. Fighting the phone's engine.
**Principle that came out of it:** maOS ships what it needs instead of
borrowing it from the phone.
**Replaces:** RetroArch launched as a separate app. Done in shell 0.4.37:
the RetroArch code is removed, games and saves live in maOS's own folder.

## 2026-11-29 — maOS stays a layer on Android (not a separate OS, for now)

**Decided:** maOS remains a layer over Android on phones (device owner,
"kiosk"), not a ROM/GSI.
**Why:** replacing Android needs an unlocked bootloader (Xiaomi: Windows
tool, account, days of waiting) and maintaining a whole system per device.
For the user, a phone that starts on maOS and never leaves it *is* maOS.
**Door left open:** the UI is a web page and the emulators become maOS's own,
so the same maOS could later be a full edition (GSI) for unlocked phones, or
a PC / Raspberry Pi edition booting from USB (like Batocera).

## 2026-11-29 — Install by QR code at the phone's welcome screen

**Decided:** the main way to install maOS is Android's own setup (device owner
provisioning): reset the phone, touch the welcome screen 6 times, scan the QR
code from the site (`installer/qr.html`). The cable installer stays for adding
games, repairing and removing.
**Why:** the cable path needed developer options, USB debugging and, on
Xiaomi, a Mi account and a SIM card just to allow USB installs. The QR path
needs none of that (5 screens about "your organisation", then maOS).
Tested on the Redmi Note 7.
**Consequences:** maOS is no longer `testOnly` (provisioning refuses it); it
leaves device owner itself on uninstall (`Kiosk.release`); it grants itself
its permissions (auto-grant policy, `Owner.prepare`); what only adb could
give (overlay over other apps, fixed rotation) is missing in that mode.

## 2026-11-29 — Tiers: try, console, complete

**Decided:** maOS comes in levels: try it (app installed from the phone, no
reset), the real console (QR code, phone dedicated to maOS), maOS complet
(root, for the curious). No technical word is ever shown to the user.

## 2026-11-29 — Look: "Doux", one shared style

**Decided:** the calm, light, one-colour look (the logo's blue), Inter, very
rounded. Colours, fonts and motion live in one file, `ui/css/brand.css`,
used by the console, the installer and the showcase site (`site/`).
**Rejected:** "Jouet" (four-colour logo), "Salon" (dark; may come back as a
dark mode).

## 2026-11-29 — Public repository, site on GitHub Pages

**Decided:** `maattisc/maos` is public; the showcase and installer are on
https://maattisc.github.io/maos/, built by `.github/workflows/installer.yml`
with the newest maOS app. Updates need no key.
**Releases:** only the 5 newest of each kind are kept after every publish
(`tools/prune-releases.ps1`); git tags stay. Consoles read every page of
releases (GitHub lists them by tag name: all `v...` before `shell-v...`).

## 2026-11-29 — Lightening: only the tested list

**Decided:** the installer removes only the 72 apps of `phone/debloat.ps1`,
and lightening stays off until a restart test passes.
**Why:** adding 9 apps that maOS had only ever *frozen* (Play Store, camera,
Find device, Xiaomi cloud and push…) left a Redmi in an endless recovery loop
after a restart; it had to be wiped. Rule: no change to that list ships
without restarting a phone with it.

## 2026-11-29 — Uninstaller and reversibility

**Decided:** the installer can remove maOS and give back a normal phone
(kiosk released, settings, apps put away, optional game files kept).

## 2026-11-29 — For non-technical people, open source, no server

**Decided:** maOS aims at giving old phones a second life for anyone: free,
open source, no account, no server of its own (GitHub hosts releases and the
site), data stays on the phone.
