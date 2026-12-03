#!/usr/bin/env python3
"""maOS server: one household's consoles keep their game saves here,
and find the family's games and apps (the Bibliothèque's "Sur le serveur").

Optional (maOS works without it). Each console is linked by cable from a PC
with its own key (tools/link-server.ps1); the server only answers the
consoles it knows. Python 3 standard library only; it listens on localhost
and a web server in front (Caddy, see server/README.md) gives it HTTPS.

    maos-server.py add <console>     new console: prints its key (shown once)
    maos-server.py remove <console>  the console's key stops working (its saves stay)
    maos-server.py list              known consoles: saves, last contact, last backup
    maos-server.py status [--json]   the whole picture: service, consoles, library, disk
    maos-server.py check [--notify]  health checks (exit code 1 if one fails); --notify: alert on change
    maos-server.py notify [<webhook>|test|off]   where alerts go (a Discord channel's webhook)
    maos-server.py admin-link [--url https://...]   a one-time link (QR code) to the web page, for a phone
    maos-server.py pair <console> [--url ...]       a QR code the console scans to link itself (no cable)
    maos-server.py pack list|create|codes|revoke|remove   packs and their codes (docs/MPACK.md)
    maos-server.py admin-web [on|off|<id>]   the web page: on, off, sign a device out; none: show
    maos-server.py saves <console>   its saves, and those deleted on it
    maos-server.py undelete <console> <when>/<profile>/<file>   put a deleted save back
    maos-server.py library list      the family's games and apps
    maos-server.py library add <file> [--id --name --title --cover]
                                     a package, or a bare game file wrapped into a .mgame
    maos-server.py library remove <id>.mgame|.mapp
    maos-server.py serve [--host 127.0.0.1] [--port 8787] [--admin-port 8788]
    maos-server logs [-f]            the service's log (installed command only: journalctl)
    maos-server update [--force]     the latest server from GitHub (installed command only)

The owner's API (--admin-port, this machine only) is for scripts, through an
SSH tunnel; the web page (maOS Admin, /admin/) reaches the same routes with
its own sessions. The commands above do the same over SSH.

Data (MAOS_DATA, default /var/lib/maos-server):
    consoles.json                    {"<console>": {"key": sha256 of the key, "added": ...}}
    consoles/<console>/saves/<profile>/<file>
    consoles/<console>/previous/...  the copy each upload replaced
    consoles/<console>/deleted/...   saves deleted on the console
    consoles/<console>/profiles.json the console's profiles (names, colours)
    consoles/<console>/seen.json     {"seen": last call, "upload": last save received} (ISO, with offset)
    notify.json, check-state.json    where alerts go; the problems the last alert told
    admin.json                       the web page: on/off, one-time links and sessions (hashed)
    pairing.json                     consoles' pairing codes (hashed, 10 minutes, once)
    packs/<id>/                      a pack: pack.json (code hashes), its packages, uses.json
    consoles/<console>/unlocked.json the packs this console opened with a code
    library/<id>.mgame, <id>.mapp     the family's games and apps (docs/PACKAGES.md), for every console

API, every call with "Authorization: Bearer <key>":
    POST   /v1/pair  (no key)              body {"code"}: a pairing code (QR) -> {"console", "key"}
    POST   /v1/redeem                      body {"code"}: a pack's code -> {"state", "id", "name", "items"}
                                           (404 unknown, 409 used, 410 expired, 400 not a code)
    GET    /v1/hello                       {"console": name}
    GET    /v1/saves                       {"files": [{"path", "size", "mtime"}]}
    GET    /v1/saves/<profile>/<file>      the file
    PUT    /v1/saves/<profile>/<file>      body: the file; header X-Mtime: ms
    DELETE /v1/saves/<profile>/<file>      moved to deleted/
    GET    /v1/profiles                    the profiles JSON ([] if none)
    PUT    /v1/profiles                    body: the profiles JSON
    GET    /v1/library                     {"items": [{"id", "kind": "game"|"app", "file", "size", "name",
                                           "platform", "year", "players", "colors", "icon", "cover"}]}
    GET    /v1/library/<file>              the package
    GET    /v1/library/<file>/cover        its cover.png
"""

import argparse
import datetime
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

VERSION = 21                       # maos-server update and the web page compare it with GitHub's
DATA = os.environ.get("MAOS_DATA", "/var/lib/maos-server")
MAX_SAVE = 32 * 1024 * 1024        # a save state is a few MB at most
MAX_PROFILES = 256 * 1024
MAX_PACKAGE = 512 * 1024 * 1024    # a DS game is up to 512 MB (a Mega Drive game: 4 MB)
PACKAGE = re.compile(r"^([a-z0-9][a-z0-9-]{0,63})\.(mgame|mapp)$")
CONSOLE = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
# Same rule as the console's own file names (Games.safeName).
NAME = re.compile(r"^[A-Za-z0-9_.()\[\] -]+$")

lock = threading.Lock()            # consoles.json and moves between folders


def safe(name):
    return bool(NAME.match(name)) and ".." not in name and not name.startswith(".")


def consoles_file():
    return os.path.join(DATA, "consoles.json")


def read_consoles():
    try:
        with open(consoles_file(), encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def write_consoles(consoles):
    os.makedirs(DATA, exist_ok=True)
    write_atomic(consoles_file(), json.dumps(consoles, indent=2).encode("utf-8"))
    os.chmod(consoles_file(), 0o600)


def write_atomic(path, data, mtime_ms=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".up-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if mtime_ms is not None:
            os.utime(tmp, ns=(mtime_ms * 1_000_000, mtime_ms * 1_000_000))
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def key_hash(key):
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def console_for(key):
    if not key:
        return None
    wanted = key_hash(key)
    for name, c in read_consoles().items():
        if hmac.compare_digest(c.get("key", ""), wanted):
            return name
    return None


def console_dir(name):
    return os.path.join(DATA, "consoles", name)


# ---------------------------------------------------------------- Phone ----
# Each console tells which phone it is (header X-Maos-Device: a hash of the
# phone's serial number, never the number itself). Kept in the console's own
# folder, so it outlives a removed key: a phone linked again by QR code takes
# its earlier entry back (name, saves) instead of becoming a second console.

DEVICE = re.compile(r"^[0-9a-f]{16,64}$")


def device_file(name):
    return os.path.join(console_dir(name), "device")


def read_device(name):
    try:
        with open(device_file(name), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def note_device(name, device):
    """Remember the phone a console calls from (written only when it changes)."""
    if not DEVICE.match(device or "") or read_device(name) == device:
        return
    try:
        write_atomic(device_file(name), device.encode("utf-8"))
    except OSError:
        pass                         # never fail a console's call for this


def console_of_device(device):
    """The console already known for this phone, or None: a linked one first,
    else the one seen last (its key may have been removed)."""
    if not DEVICE.match(device or ""):
        return None
    root = os.path.join(DATA, "consoles")
    names = [n for n in (os.listdir(root) if os.path.isdir(root) else [])
             if CONSOLE.match(n) and read_device(n) == device]
    if not names:
        return None
    linked = read_consoles()
    return max(names, key=lambda n: (n in linked, read_seen(n).get("seen", "")))


def stamp():
    return datetime.datetime.now().strftime("%Y%m%d-%H%M%S")


# ------------------------------------------------------------ Last seen ----
# When each console last called and last sent a save (the server's clock: a
# save's own time is the console's). Written at most once a minute per
# console for a plain call.

seen_written = {}                    # console -> time.monotonic() of the last write


def seen_file(name):
    return os.path.join(console_dir(name), "seen.json")


def read_seen(name):
    try:
        with open(seen_file(name), encoding="utf-8") as f:
            seen = json.load(f)
        return seen if isinstance(seen, dict) else {}
    except (OSError, ValueError):
        return {}


def note_seen(name, upload=False):
    now = time.monotonic()
    if not upload and now - seen_written.get(name, -3600) < 60:
        return
    seen_written[name] = now
    with lock:
        seen = read_seen(name)
        seen["seen"] = datetime.datetime.now().astimezone().isoformat(timespec="seconds")   # with its offset
        if upload:
            seen["upload"] = seen["seen"]
        try:
            write_atomic(seen_file(name), json.dumps(seen).encode("utf-8"))
        except OSError:
            pass                     # never fail a console's call for this


# -------------------------------------------------------------- Library ----
# The family's games and apps, one package each (docs/PACKAGES.md): every
# console sees them in its Bibliothèque and installs what it wants.

library_cache = {}                   # file -> ((size, mtime), item)


def library_dir():
    return os.path.join(DATA, "library")


def read_package(path, file):
    """The item a package describes, or raises ValueError (not a valid package)."""
    m = PACKAGE.match(file)
    if not m:
        raise ValueError("a package is named <id>.mgame or <id>.mapp (lowercase, digits, -)")
    pid, ext = m.group(1), m.group(2)
    kind = "game" if ext == "mgame" else "app"
    try:
        with zipfile.ZipFile(path) as z:
            names = set(z.namelist())
            info = json.loads(z.read("game.json" if kind == "game" else "app.json"))
            cover = z.getinfo("cover.png").file_size if "cover.png" in names else 0
    except (zipfile.BadZipFile, KeyError, ValueError):
        raise ValueError("not a maOS package (zip with %s)" % ("game.json" if kind == "game" else "app.json")) from None
    if not isinstance(info, dict) or info.get("id") != pid or not info.get("name"):
        raise ValueError("its %s must have the id %s and a name" % ("game.json" if kind == "game" else "app.json", pid))
    if kind == "game" and info.get("rom") not in names:
        raise ValueError("the game file %s is missing" % info.get("rom"))
    if kind == "app" and not re.match(r"^https?://", str(info.get("url", ""))):
        raise ValueError("an app needs an http(s) url")
    item = {"id": pid, "kind": kind, "file": file, "size": os.path.getsize(path), "name": str(info["name"]), "cover": cover}
    for k in ("platform", "year", "players", "colors", "icon"):
        if k in info:
            item[k] = info[k]
    return item


def library_items():
    items = []
    root = library_dir()
    for f in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        path = os.path.join(root, f)
        if not PACKAGE.match(f) or not os.path.isfile(path):
            continue
        st = os.stat(path)
        sig = (st.st_size, st.st_mtime_ns)
        cached = library_cache.get(f)
        if not cached or cached[0] != sig:
            try:
                cached = (sig, read_package(path, f))
            except ValueError:
                continue                 # a broken file is left out
            library_cache[f] = cached
        items.append(cached[1])
    return items


def library_file(file):
    """A package of the library, or None."""
    if not PACKAGE.match(file or ""):
        return None
    path = os.path.join(library_dir(), file)
    return path if os.path.isfile(path) else None


def library_add(tmp, file):
    """A package file (any path) joins the library under its name, checked first."""
    item = read_package(tmp, file)
    os.makedirs(library_dir(), exist_ok=True)
    dest = os.path.join(library_dir(), file)
    if os.path.dirname(os.path.abspath(tmp)) == os.path.abspath(library_dir()):
        os.replace(tmp, dest)
    else:
        shutil.copyfile(tmp, dest + ".part")
        os.replace(dest + ".part", dest)
    item["size"] = os.path.getsize(dest)
    return item


def library_remove(file):
    """A package leaves the library, kept aside in library-removed/."""
    path = library_file(file)
    if not path:
        raise ValueError("no such package: " + str(file))
    gone = os.path.join(DATA, "library-removed", stamp(), file)
    os.makedirs(os.path.dirname(gone), exist_ok=True)
    os.replace(path, gone)


# --------------------------------------------------------------- Packing ----
# A bare game file becomes a game package (.mgame, docs/PACKAGES.md), the
# same way as tools/pack-game.ps1: recognised by its CRC32 in the libretro
# database's No-Intro list (its exact title), year and players from the same
# database, box art, title screen and screenshot from libretro-thumbnails.
# The database lists are cached in DATA/cache. Without network, the game
# goes without (its name from the file).

PLATFORMS = {
    ".nes": ("nes", "Nintendo - Nintendo Entertainment System"),
    ".gb": ("gb", "Nintendo - Game Boy"),
    ".gbc": ("gbc", "Nintendo - Game Boy Color"),
    ".gba": ("gba", "Nintendo - Game Boy Advance"),
    ".sfc": ("snes", "Nintendo - Super Nintendo Entertainment System"),
    ".smc": ("snes", "Nintendo - Super Nintendo Entertainment System"),
    ".md": ("md", "Sega - Mega Drive - Genesis"),
    ".gen": ("md", "Sega - Mega Drive - Genesis"),
    ".bin": ("md", "Sega - Mega Drive - Genesis"),
    ".sms": ("sms", "Sega - Master System - Mark III"),
    ".gg": ("gg", "Sega - Game Gear"),
    ".nds": ("nds", "Nintendo - Nintendo DS"),
}
DATABASE = os.environ.get("MAOS_DATABASE", "https://raw.githubusercontent.com/libretro/libretro-database/master/metadat")
THUMBNAILS = os.environ.get("MAOS_THUMBNAILS", "https://raw.githubusercontent.com/libretro-thumbnails")
MAX_ROM = 512 * 1024 * 1024


def fetch(url, timeout=30):
    """The bytes at url, or None (no network, not found)."""
    import urllib.request
    import urllib.error
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "maos-server/%d" % VERSION})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except (urllib.error.URLError, OSError, ValueError):
        return None


def database(kind, system, log):
    """A libretro .dat list (no-intro, releaseyear, maxusers), cached; '' without network."""
    from urllib.parse import quote
    cache = os.path.join(DATA, "cache")
    path = os.path.join(cache, "%s - %s.dat" % (kind, system))
    if not os.path.isfile(path):
        log("  downloading the database: %s (%s)" % (kind, system))
        data = fetch("%s/%s/%s" % (DATABASE, kind, quote(system + ".dat")), timeout=120)
        if data is None:
            log("  database unreachable: %s" % kind)
            return ""
        os.makedirs(cache, exist_ok=True)
        write_atomic(path, data)
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def dat_block(text, crcs):
    """The 'game ( ... )' block holding one of the checksums, up to it."""
    low = text.lower()
    for crc in crcs:
        at = low.find("crc " + crc.lower())
        if at >= 0:
            start = text.rfind("game (", 0, at)
            return text[start:at] if start >= 0 else None
    return None


def dat_blocks_by_title(text, base):
    """The blocks of the same game in its other versions: same title, any region."""
    out, low, needle, at = [], text.lower(), ('"' + base + " (").lower(), 0
    while base:
        at = low.find(needle, at)
        if at < 0:
            break
        start = text.rfind("game (", 0, at)
        end = text.find("\n)", at)
        end = len(text) if end < 0 else end
        out.append(text[max(start, 0):end])
        at = end
    return out


def dat_field(block, field):
    if not block:
        return None
    m = re.search(r'(?m)^\s*' + field + r'\s+(?:"([^"]*)"|(\S+))', block)
    return None if not m else (m.group(1) if m.group(1) is not None else m.group(2))


def crc32_of(src, skip=0):
    """CRC32 of a game's bytes, or of a file read in chunks (never whole in memory), from byte skip."""
    if isinstance(src, (bytes, bytearray)):
        return "%08X" % (zlib.crc32(src[skip:]) & 0xFFFFFFFF)
    crc = 0
    with open(src, "rb") as f:
        f.seek(skip)
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            crc = zlib.crc32(chunk, crc)
    return "%08X" % (crc & 0xFFFFFFFF)


def wrap_rom(src, filename, pid=None, name=None, title=None, cover=None, log=print, out=None):
    """A bare game (or a zip holding one) as a .mgame: (file name, package, game.json).
    src: the game's bytes or a file's path; out: a path to write the package to
    (then package is None), else the package is returned as bytes. With paths,
    the game is streamed: a 512 MB DS game never sits in memory."""
    import io
    from urllib.parse import quote
    unpacked = None
    try:
        if filename.lower().endswith(".zip"):
            try:
                with zipfile.ZipFile(src if isinstance(src, str) else io.BytesIO(src)) as z:
                    games = [n for n in z.namelist() if os.path.splitext(n)[1].lower() in PLATFORMS]
                    if len(games) != 1:
                        raise ValueError("the zip must hold exactly one game file (found %d)" % len(games))
                    filename = os.path.basename(games[0])
                    if isinstance(src, str):
                        fd, unpacked = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(src)), prefix=".up-")
                        with os.fdopen(fd, "wb") as fo, z.open(games[0]) as fi:
                            shutil.copyfileobj(fi, fo, 1024 * 1024)
                        src = unpacked
                    else:
                        src = z.read(games[0])
            except zipfile.BadZipFile:
                raise ValueError("not a zip") from None
        return wrap_game(src, filename, pid, name, title, cover, log, out, quote)
    finally:
        if unpacked and os.path.exists(unpacked):
            os.remove(unpacked)


def wrap_game(src, filename, pid, name, title, cover, log, out, quote):
    ext = os.path.splitext(filename)[1].lower()
    if ext not in PLATFORMS:
        raise ValueError("%s: not a game file maOS knows (%s)" % (filename, " ".join(sorted(PLATFORMS))))
    size = len(src) if isinstance(src, (bytes, bytearray)) else os.path.getsize(src)
    if isinstance(src, (bytes, bytearray)):
        head = bytes(src[:16])
    else:
        with open(src, "rb") as f:
            head = f.read(16)
    if not size or size > MAX_ROM:
        raise ValueError("empty, or too big (512 MB at most)")
    platform, system = PLATFORMS[ext]
    if ext in (".gen", ".bin"):
        ext = ".md"
    pid = pid or re.sub(r"[^a-z0-9]+", "-", os.path.splitext(filename)[0].lower()).strip("-")
    if not re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", pid or ""):
        raise ValueError("the id must be lowercase letters, digits and dashes (got '%s')" % pid)

    crcs = [crc32_of(src)]
    if ext == ".nes" and size > 16 and head[:3] == b"NES":       # the 16-byte header the database may leave out
        crcs.append(crc32_of(src, 16))
    if ext in (".sfc", ".smc") and size % 1024 == 512:           # a copier's 512-byte header, likewise
        crcs.append(crc32_of(src, 512))
    log("Looking for the game (CRC32 %s)" % " / ".join(crcs))
    db_title = dat_field(dat_block(database("no-intro", system, log), crcs), "name")
    if db_title:
        log("  recognised: " + db_title)
    elif title:
        db_title = title
        log("  not recognised; using the title given: " + title)
    else:
        log("  not recognised (give --title for the pictures, --name for the name)")
    base = re.sub(r"\s*\[[^\]]*\]", "", re.sub(r"\s*\([^)]*\)", "", db_title)).strip() if db_title else None

    def info_field(kind, field):
        text = database(kind, system, log)
        v = dat_field(dat_block(text, crcs), field)
        for b in ([] if v else dat_blocks_by_title(text, base)):
            v = dat_field(b, field)
            if v:
                break
        return v

    info = {"format": 1, "id": pid, "name": None, "platform": platform, "rom": pid + ext}
    if db_title:
        year, users = info_field("releaseyear", "releaseyear"), info_field("maxusers", "users")
        if year:
            info["year"] = year
        if users and users.isdigit():
            info["players"] = "1 à %s" % users if int(users) > 1 else "1"
    if name:
        info["name"] = name
    elif base:
        info["name"] = re.sub(r"^(.+), (The|A|An)$", r"\2 \1", base)    # "Legend of Zelda, The" -> "The Legend of Zelda"
    else:
        info["name"] = " ".join(w.capitalize() for w in pid.split("-"))

    pictures = {}
    if cover:
        pictures["cover.png"] = cover
        log("  box art: your own")
    if db_title:
        repo = system.replace(" ", "_")
        thumb = re.sub(r'[&*/:`<>?\\|"]', "_", db_title) + ".png"         # libretro-thumbnails' rule for names
        for entry, folder, what in (("cover.png", "Named_Boxarts", "box art"), ("title.png", "Named_Titles", "title screen"),
                                    ("snap.png", "Named_Snaps", "screenshot")):
            if entry in pictures:
                continue
            png = fetch("%s/%s/master/%s/%s" % (THUMBNAILS, quote(repo), folder, quote(thumb)))
            if png and png[:8] == b"\x89PNG\r\n\x1a\n":
                pictures[entry] = png
            log("  %s: %s" % (what, "found" if entry in pictures else "none"))
    if "cover.png" not in pictures and "title.png" in pictures:       # the title screen stands in for the box art
        pictures["cover.png"] = pictures["title.png"]

    import io
    target = out or io.BytesIO()
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("game.json", json.dumps(info, ensure_ascii=False, separators=(",", ":")))
        if isinstance(src, (bytes, bytearray)):
            z.writestr(info["rom"], src)
        else:
            z.write(src, info["rom"])                    # streamed from the file
        for k, v in pictures.items():
            z.writestr(k, v)
    return pid + ".mgame", (None if out else target.getvalue()), info


# ------------------------------------------------------------------- HTTP ----

class Handler(BaseHTTPRequestHandler):
    server_version = "maos-server"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):   # one line per call, no key in it
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def parse_request(self):
        """A request with a body is the last on its connection: a body a route
        does not read (a GET with one, a refused upload) would otherwise be
        read as the next request, and its answer reach the next client behind
        Caddy. Chunked bodies are refused (every client here sends a length)."""
        if not super().parse_request():
            return False
        if self.headers.get("Transfer-Encoding"):
            self.close_connection = True
            self.send_error(411, "Content-Length required")
            return False
        if self.headers.get("Content-Length", "0").strip() not in ("", "0"):
            self.close_connection = True
        return True

    def reply(self, code, body=b"", kind="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fail(self, code, message):
        self.reply(code, {"error": message})

    def send_file(self, path, kind="application/octet-stream"):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(os.path.getsize(path)))
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as fh:
            shutil.copyfileobj(fh, self.wfile, 1024 * 1024)

    def library_get(self, parts, console=None):
        """GET library, library/<file>, library/<file>/cover; False when not one of them.
        A console sees the packs open to it too; the owner (console None), every package."""
        if parts == ["library"]:
            self.reply(200, {"items": console_library(console) if console else library_items()})
            return True
        if len(parts) in (2, 3) and parts[0] == "library":
            path = console_package(console, parts[1]) if console else (library_file(parts[1]) or next(
                (os.path.join(packs_dir(), p, parts[1]) for p in pack_ids()
                 if PACKAGE.match(parts[1]) and os.path.isfile(os.path.join(packs_dir(), p, parts[1]))), None))
            if not path or (len(parts) == 3 and parts[2] != "cover"):
                self.fail(404, "no such package")
            elif len(parts) == 2:
                self.send_file(path)
            else:
                try:
                    with zipfile.ZipFile(path) as z:
                        self.reply(200, z.read("cover.png"), "image/png")
                except (zipfile.BadZipFile, KeyError):
                    self.fail(404, "no cover")
            return True
        return False

    def body(self, limit):
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return None
        if n < 0 or n > limit:
            return None
        data = b""
        while len(data) < n:
            chunk = self.rfile.read(n - len(data))
            if not chunk:
                return None
            data += chunk
        return data

    def route(self):
        """(console, parts) or None once an error was sent."""
        auth = self.headers.get("Authorization", "")
        key = auth[7:].strip() if auth.startswith("Bearer ") else ""
        console = console_for(key)
        if not console:
            # Drain a refused upload so the connection stays usable.
            self.close_connection = True
            self.fail(401, "unknown console")
            return None
        note_seen(console)
        note_device(console, self.headers.get("X-Maos-Device", "").strip().lower())
        path = self.path.split("?", 1)[0]
        if not path.startswith("/v1/"):
            self.fail(404, "not found")
            return None
        parts = [unquote(p) for p in path[4:].split("/") if p]
        return console, parts

    def save_path(self, console, parts):
        if len(parts) != 3 or parts[0] != "saves" or not safe(parts[1]) or not safe(parts[2]):
            return None
        return os.path.join(console_dir(console), "saves", parts[1], parts[2])

    def do_GET(self):
        r = self.route()
        if not r:
            return
        console, parts = r
        if parts == ["hello"]:
            return self.reply(200, {"console": console})
        if self.library_get(parts, console):
            return
        if parts == ["saves"]:
            root = os.path.join(console_dir(console), "saves")
            files = []
            if os.path.isdir(root):
                for profile in sorted(os.listdir(root)):
                    pdir = os.path.join(root, profile)
                    if not safe(profile) or not os.path.isdir(pdir):
                        continue
                    for name in sorted(os.listdir(pdir)):
                        f = os.path.join(pdir, name)
                        if safe(name) and os.path.isfile(f):
                            st = os.stat(f)
                            files.append({"path": profile + "/" + name, "size": st.st_size,
                                          "mtime": st.st_mtime_ns // 1_000_000})
            return self.reply(200, {"files": files})
        if parts == ["profiles"]:
            f = os.path.join(console_dir(console), "profiles.json")
            if not os.path.isfile(f):
                return self.reply(200, b"[]")
            with open(f, "rb") as fh:
                return self.reply(200, fh.read())
        f = self.save_path(console, parts)
        if not f:
            return self.fail(404, "not found")
        if not os.path.isfile(f):
            return self.fail(404, "no such save")
        with open(f, "rb") as fh:
            return self.reply(200, fh.read(), "application/octet-stream")

    def do_PUT(self):
        r = self.route()
        if not r:
            return
        console, parts = r
        if parts == ["profiles"]:
            data = self.body(MAX_PROFILES)
            try:
                if data is None or not isinstance(json.loads(data), list):
                    raise ValueError
            except ValueError:
                self.close_connection = True
                return self.fail(400, "profiles: a JSON list")
            write_atomic(os.path.join(console_dir(console), "profiles.json"), data)
            return self.reply(200, {"ok": True})
        f = self.save_path(console, parts)
        if not f:
            self.close_connection = True
            return self.fail(404, "not found")
        try:
            mtime = int(self.headers.get("X-Mtime", ""))
        except ValueError:
            self.close_connection = True
            return self.fail(400, "X-Mtime: the file's time, in ms")
        data = self.body(MAX_SAVE)
        if data is None:
            self.close_connection = True
            return self.fail(413, "too big or incomplete")
        with lock:
            if os.path.isfile(f):          # the copy it replaces stays, one per file
                prev = os.path.join(console_dir(console), "previous", parts[1], parts[2])
                os.makedirs(os.path.dirname(prev), exist_ok=True)
                shutil.copy2(f, prev)
            write_atomic(f, data, mtime)
        note_seen(console, upload=True)
        return self.reply(200, {"ok": True})

    def do_DELETE(self):
        r = self.route()
        if not r:
            return
        console, parts = r
        f = self.save_path(console, parts)
        if not f:
            return self.fail(404, "not found")
        with lock:
            if os.path.isfile(f):          # kept aside, never erased by a console
                gone = os.path.join(console_dir(console), "deleted", stamp(), parts[1], parts[2])
                os.makedirs(os.path.dirname(gone), exist_ok=True)
                os.replace(f, gone)
        return self.reply(200, {"ok": True})


# ------------------------------------------------------------- Consoles ----

def add_console(name):
    """A new console: returns its key (only its hash is kept)."""
    if not CONSOLE.match(name or ""):
        raise ValueError("A console name: lowercase letters, digits and -, like salon or console-lea.")
    with lock:
        consoles = read_consoles()
        if name in consoles:
            raise ValueError("%s is already known (remove it first for a new key)." % name)
        key = secrets.token_urlsafe(32)
        consoles[name] = {"key": key_hash(key), "added": datetime.datetime.now().isoformat(timespec="seconds")}
        write_consoles(consoles)
    return key


def remove_console(name):
    """Its key stops working; its saves stay."""
    with lock:
        consoles = read_consoles()
        if consoles.pop(name, None) is None:
            raise ValueError("No console named %s." % name)
        write_consoles(consoles)


# ---------------------------------------------------------------- Admin ----
# The owner's API (consoles and their saves), on its own port and only on
# this machine (never through Caddy): scripts reach it by an SSH tunnel, so
# SSH is its only lock (the web page, PublicHandler, has its own sessions). A
# web page open on that computer cannot use the tunnel: only a 127.0.0.1 or
# localhost address is accepted (no DNS rebinding) and every change needs a
# header that a cross-site form cannot send.


def file_info(path, rel):
    st = os.stat(path)
    return {"path": rel, "size": st.st_size, "mtime": st.st_mtime_ns // 1_000_000}


def area_file(name, area, rel):
    """A file of a console's saves/, previous/ or deleted/, or None."""
    bits = str(rel).split("/")
    if area not in ("saves", "previous", "deleted") or len(bits) != (3 if area == "deleted" else 2):
        return None
    if area == "deleted" and not re.match(r"^\d{8}-\d{6}$", bits[0]):
        return None
    if not all(safe(b) for b in bits):
        return None
    f = os.path.join(console_dir(name), area, *bits)
    return f if os.path.isfile(f) else None


def undelete(name, rel):
    """A deleted save (deleted/<when>/<profile>/<file>) goes back to saves/: a
    console that lacks it gets it with "Récupérer"."""
    f = area_file(name, "deleted", rel)
    if not f:
        raise ValueError("no such deleted save: " + str(rel))
    _, profile, file = rel.split("/")
    dest = os.path.join(console_dir(name), "saves", profile, file)
    with lock:
        if os.path.exists(dest):
            raise FileExistsError("a save with this name is already there")
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        os.replace(f, dest)


def console_files(name):
    """Its saves, the copies they replaced and the deleted ones."""
    base = console_dir(name)
    saves, previous, deleted = [], {}, []
    root = os.path.join(base, "saves")
    for profile in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        pdir = os.path.join(root, profile)
        for f in sorted(os.listdir(pdir)) if os.path.isdir(pdir) else []:
            if safe(f) and os.path.isfile(os.path.join(pdir, f)):
                saves.append(dict(file_info(os.path.join(pdir, f), profile + "/" + f), profile=profile, name=f))
    proot = os.path.join(base, "previous")
    for profile in os.listdir(proot) if os.path.isdir(proot) else []:
        pdir = os.path.join(proot, profile)
        for f in os.listdir(pdir) if os.path.isdir(pdir) else []:
            if os.path.isfile(os.path.join(pdir, f)):
                previous[profile + "/" + f] = file_info(os.path.join(pdir, f), profile + "/" + f)
    for s in saves:
        s["previous"] = previous.get(s["path"])
    droot = os.path.join(base, "deleted")
    for when in sorted(os.listdir(droot), reverse=True) if os.path.isdir(droot) else []:
        for profile in sorted(os.listdir(os.path.join(droot, when))):
            pdir = os.path.join(droot, when, profile)
            for f in sorted(os.listdir(pdir)) if os.path.isdir(pdir) else []:
                if os.path.isfile(os.path.join(pdir, f)):
                    deleted.append(dict(file_info(os.path.join(pdir, f), when + "/" + profile + "/" + f),
                                        profile=profile, name=f, deleted=when))
    try:
        with open(os.path.join(base, "profiles.json"), encoding="utf-8") as fh:
            profiles = {p.get("id"): p for p in json.load(fh) if isinstance(p, dict)}
    except (OSError, ValueError):
        profiles = {}
    return {"saves": saves, "deleted": deleted, "profiles": profiles}


def consoles_summary():
    """Every console, linked or only with saves left: one line each."""
    known = read_consoles()
    names = set(known)
    croot = os.path.join(DATA, "consoles")
    if os.path.isdir(croot):
        names |= {n for n in os.listdir(croot) if CONSOLE.match(n)}
    out = []
    for n in sorted(names):
        files = console_files(n)
        saves = files["saves"]
        seen = read_seen(n)
        out.append({"name": n, "linked": n in known, "added": known.get(n, {}).get("added"),
                    "saves": len(saves), "size": sum(f["size"] for f in saves),
                    "last": max([f["mtime"] for f in saves] or [0]),
                    "profiles": len(files["profiles"]) or len({f["profile"] for f in saves}),
                    "deleted": len(files["deleted"]),
                    "seen": seen.get("seen"), "upload": seen.get("upload")})
    return out


class AdminHandler(Handler):
    """The owner's page (see above). Same replies as Handler, other routes."""

    def allowed(self, change):
        host = self.headers.get("Host", "")
        if not re.match(r"^(127\.0\.0\.1|localhost)(:\d+)?$", host):
            self.close_connection = True
            self.fail(403, "only through the SSH tunnel")
            return False
        if change and self.headers.get("X-Maos-Admin") != "1":
            self.close_connection = True
            self.fail(403, "missing X-Maos-Admin")
            return False
        return True

    def parts(self):
        return [unquote(p) for p in self.path.split("?", 1)[0].split("/") if p]

    def console(self, name):
        if not CONSOLE.match(name or "") or (name not in read_consoles() and not os.path.isdir(console_dir(name))):
            self.fail(404, "no such console")
            return None
        return name

    def area_file(self, name, area, rel):
        return area_file(name, area, rel)

    def do_GET(self):
        if not self.allowed(False):
            return
        p = self.parts()
        if p == ["api", "version"]:
            return self.reply(200, {"version": VERSION})
        if p[:1] == ["api"] and self.library_get(p[1:]):
            return
        if p == ["api", "consoles"]:
            return self.reply(200, consoles_summary())
        if p == ["api", "packs"]:
            return self.reply(200, [pack_summary(pid) for pid in pack_ids()])
        if len(p) == 4 and p[:2] == ["api", "consoles"] and p[3] == "files":
            if self.console(p[2]):
                self.reply(200, console_files(p[2]))
            return
        # /api/consoles/<name>/download/<area>/<path...>
        if len(p) >= 6 and p[:2] == ["api", "consoles"] and p[3] == "download":
            f = self.console(p[2]) and self.area_file(p[2], p[4], "/".join(p[5:]))
            if not f:
                return self.fail(404, "no such file")
            with open(f, "rb") as fh:
                data = fh.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % os.path.basename(f))
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)
            return
        self.fail(404, "not found")

    def do_POST(self):
        if not self.allowed(True):
            return
        p = self.parts()
        data = self.body(64 * 1024)
        try:
            args = json.loads(data or b"{}")
        except ValueError:
            return self.fail(400, "JSON body")
        if p == ["api", "consoles"]:
            try:
                return self.reply(200, {"name": args.get("name"), "key": add_console(args.get("name"))})
            except ValueError as e:
                return self.fail(400, str(e))
        # Packs (docs/MPACK.md): made of library packages; new codes; a code revoked.
        # The codes are answered once, with their QR codes, and kept nowhere.
        if p == ["api", "packs"]:
            try:
                codes = create_pack(args.get("id"), args.get("name"), args.get("files") or [], int(args.get("codes") or 0),
                                    int(args.get("uses") or 1), args.get("expires") or None, args.get("show") or "hidden")
            except (TypeError, ValueError) as e:
                return self.fail(400, str(e))
            return self.reply(200, {"pack": pack_summary(args["id"]), "codes": codes, "qr": [qr_svg(c) for c in codes]})
        if len(p) == 4 and p[:2] == ["api", "packs"] and p[3] in ("codes", "revoke"):
            if not pack_info(p[2]):
                return self.fail(404, "no such pack")
            try:
                if p[3] == "codes":
                    codes = new_codes(p[2], int(args.get("count") or 1), int(args.get("uses") or 1))
                    return self.reply(200, {"pack": pack_summary(p[2]), "codes": codes, "qr": [qr_svg(c) for c in codes]})
                revoke_code(p[2], int(args.get("index")))
                return self.reply(200, {"pack": pack_summary(p[2])})
            except (TypeError, ValueError) as e:
                return self.fail(400, str(e))
        # Put a deleted save back: a console that lacks it gets it with "Récupérer".
        if len(p) == 4 and p[:2] == ["api", "consoles"] and p[3] == "undelete":
            if not self.console(p[2]):
                return
            try:
                undelete(p[2], args.get("path", ""))
            except FileExistsError as e:
                return self.fail(409, str(e))
            except ValueError as e:
                return self.fail(404, str(e))
            return self.reply(200, {"ok": True})
        self.fail(404, "not found")

    def do_DELETE(self):
        if not self.allowed(True):
            return
        p = self.parts()
        if len(p) == 3 and p[:2] == ["api", "consoles"]:
            try:
                remove_console(p[2])
            except ValueError as e:
                return self.fail(404, str(e))
            return self.reply(200, {"ok": True})
        if len(p) == 3 and p[:2] == ["api", "packs"]:
            try:
                remove_pack(p[2])
            except ValueError as e:
                return self.fail(404, str(e))
            return self.reply(200, {"ok": True})
        # A package leaves the library (kept aside in library-removed/).
        if len(p) == 3 and p[:2] == ["api", "library"]:
            path = library_file(p[2])
            if not path:
                return self.fail(404, "no such package")
            library_remove(p[2])
            return self.reply(200, {"ok": True})
        self.fail(404, "not found")

    # A package joins the library (or replaces the one of the same name): PUT
    # /api/library/<id>.mgame|.mapp, body the package. Checked before it is kept.
    # A bare game: PUT /api/library/rom/<file name>[?id=&name=&title=], body the
    # game file (or a zip holding one): the server makes its .mgame (wrap_rom).
    def do_PUT(self):
        if not self.allowed(True):
            return
        p = self.parts()
        rom = len(p) == 4 and p[:3] == ["api", "library", "rom"] and os.path.splitext(p[3])[1].lower() in set(PLATFORMS) | {".zip"}
        if not rom and (len(p) != 3 or p[:2] != ["api", "library"] or not (PACKAGE.match(p[2]) or PACK.match(p[2]))):
            self.close_connection = True
            return self.fail(404, "a package: <id>.mgame, <id>.mapp or <id>.mpack, or rom/<game file>")
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            n = -1
        if n <= 0 or n > MAX_PACKAGE:
            self.close_connection = True
            return self.fail(413, "too big (512 MB at most) or empty")
        os.makedirs(library_dir(), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=library_dir(), prefix=".up-")
        try:
            with os.fdopen(fd, "wb") as out:
                left = n
                while left > 0:
                    chunk = self.rfile.read(min(left, 1024 * 1024))
                    if not chunk:
                        raise ValueError("upload cut short")
                    out.write(chunk)
                    left -= len(chunk)
            if rom:
                from urllib.parse import parse_qs
                q = {k: v[0] for k, v in parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "").items()}
                fd2, wrapped = tempfile.mkstemp(dir=library_dir(), prefix=".up-")
                os.close(fd2)
                try:
                    file, _, _ = wrap_rom(tmp, p[3], q.get("id"), q.get("name"), q.get("title"), log=lambda m: None, out=wrapped)
                    return self.reply(200, library_add(wrapped, file))
                finally:
                    if os.path.exists(wrapped):
                        os.remove(wrapped)
            if PACK.match(p[2]):
                return self.reply(200, add_pack_file(tmp, p[2]))
            return self.reply(200, library_add(tmp, p[2]))
        except ValueError as e:
            return self.fail(400, str(e))
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)


# ------------------------------------------------------- Packs and codes ----
# A pack (.mpack, docs/MPACK.md) gives games and apps, maybe behind a code:
# MAOS-XXXX-XXXX-XXXX, 12 symbols of Crockford's base32. Only a code's hash is
# kept anywhere: PBKDF2-SHA256 of the normalised code, salt = the pack's id.
# The same rules in Java (android/.../Codes.java) and in maOS Admin; the
# test vectors in server/tests/codes.tsv hold them together.

CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"    # no I, L, O, U
CODE_ROUNDS = 100000
PACK = re.compile(r"^([a-z0-9][a-z0-9-]{0,63})\.mpack$")


def normalize_code(text):
    """The code's 12 symbols, whatever the case, dashes and spaces, O read as
    0 and I or L as 1 (with or without "MAOS-" in front); None if it is not one."""
    s = re.sub(r"[^0-9A-Za-z]", "", str(text or "")).upper()
    if len(s) == 16 and s[:4] in ("MAOS", "MA0S"):
        s = s[4:]
    s = s.replace("O", "0").replace("I", "1").replace("L", "1")
    return s if len(s) == 12 and all(c in CODE_ALPHABET for c in s) else None


def make_code():
    """A new code, as people see it."""
    s = "".join(secrets.choice(CODE_ALPHABET) for _ in range(12))
    return "MAOS-%s-%s-%s" % (s[:4], s[4:8], s[8:])


def code_hash(code, pack_id, rounds=CODE_ROUNDS):
    norm = normalize_code(code)
    if not norm:
        raise ValueError("not a maOS code: %s" % code)
    digest = hashlib.pbkdf2_hmac("sha256", norm.encode("ascii"), pack_id.encode("utf-8"), rounds, 32)
    return "pbkdf2$%d$%s" % (rounds, digest.hex())


def code_matches(code, pack_id, stored):
    """True when this code is the one stored (a "pbkdf2$<rounds>$<hex>" hash)."""
    m = re.match(r"^pbkdf2\$(\d{1,7})\$([0-9a-f]{64})$", str(stored or ""))
    norm = normalize_code(code)
    if not m or not norm:
        return False
    return hmac.compare_digest(code_hash(norm, pack_id, int(m.group(1))), stored)


# --------------------------------------------------------- Packs on the server ----
# docs/MPACK.md, step 3. A pack lives in packs/<id>/: pack.json, the packages
# it carries, cover.png; uses.json: which consoles used which code (the limit
# is across every console here). Its packages are not in the library that
# every console sees: a console lists and downloads them only once it has
# the pack (no lock, or a code given: consoles/<name>/unlocked.json).
# A pack is made here from library packages (they move into it, and back to
# the library when the pack is removed), or comes whole as a .mpack.

def packs_dir():
    return os.path.join(DATA, "packs")


def pack_info(pid):
    """A pack's pack.json, or None."""
    if not re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", pid or ""):
        return None
    try:
        with open(os.path.join(packs_dir(), pid, "pack.json"), encoding="utf-8") as f:
            info = json.load(f)
        return info if isinstance(info, dict) and info.get("id") == pid else None
    except (OSError, ValueError):
        return None


def pack_ids():
    root = packs_dir()
    return sorted(d for d in os.listdir(root) if pack_info(d)) if os.path.isdir(root) else []


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, type(default)) else default
    except (OSError, ValueError):
        return default


def unlocked_packs(console):
    return read_json(os.path.join(console_dir(console), "unlocked.json"), {})


def pack_open_to(pid, console):
    """True when this console gets the pack's packages."""
    info = pack_info(pid)
    return bool(info) and (not info.get("lock") or pid in unlocked_packs(console))


def pack_items(pid):
    """The packages a pack carries, as library items."""
    out = []
    d = os.path.join(packs_dir(), pid)
    for f in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        path = os.path.join(d, f)
        if PACKAGE.match(f) and os.path.isfile(path):
            st = os.stat(path)
            key = "pack:%s/%s" % (pid, f)
            cached = library_cache.get(key)
            if not cached or cached[0] != (st.st_size, st.st_mtime_ns):
                try:
                    cached = ((st.st_size, st.st_mtime_ns), dict(read_package(path, f), pack=pid))
                except ValueError:
                    continue
                library_cache[key] = cached
            out.append(cached[1])
    return out


def console_library(console):
    """What a console sees: the library and the packs open to it."""
    items = library_items()
    for pid in pack_ids():
        if pack_open_to(pid, console):
            items += pack_items(pid)
    return items


def console_package(console, file):
    """A package this console may download (library, or a pack open to it), or None."""
    path = library_file(file)
    if path or not PACKAGE.match(file or ""):
        return path
    for pid in pack_ids():
        f = os.path.join(packs_dir(), pid, file)
        if os.path.isfile(f) and pack_open_to(pid, console):
            return f
    return None


def pack_summary(pid):
    info = pack_info(pid) or {}
    lock = info.get("lock") or {}
    uses = read_json(os.path.join(packs_dir(), pid, "uses.json"), {})
    codes = [{"index": i, "uses": c.get("uses", 1), "used_by": uses.get(str(i), []), "revoked": bool(c.get("revoked"))}
             for i, c in enumerate(lock.get("codes", []))]
    return {"id": pid, "name": info.get("name"), "items": [i["file"] for i in pack_items(pid)],
            "locked": bool(lock), "show": lock.get("show", "hidden"), "expires": lock.get("expires"), "codes": codes,
            "consoles": sorted(n for n in os.listdir(os.path.join(DATA, "consoles"))
                               if pid in unlocked_packs(n)) if os.path.isdir(os.path.join(DATA, "consoles")) else []}


def new_codes(pid, count, uses):
    """count new codes for a pack (its lock made if needed): their text, shown once."""
    if not 1 <= int(count) <= 100 or not 1 <= int(uses) <= 1000:
        raise ValueError("1 to 100 codes, used 1 to 1000 times each")
    made = [make_code() for _ in range(int(count))]
    with lock:
        info = pack_info(pid)
        if not info:
            raise ValueError("no pack %s" % pid)
        lk = info.setdefault("lock", {"codes": [], "show": "hidden"})
        lk.setdefault("codes", [])
        lk["codes"] += [{"hash": code_hash(c, pid), "uses": int(uses)} for c in made]
        write_atomic(os.path.join(packs_dir(), pid, "pack.json"), json.dumps(info, ensure_ascii=False, indent=2).encode("utf-8"))
    return made


def create_pack(pid, name, files, codes=0, uses=1, expires=None, show="hidden"):
    """A pack made of library packages (they move into it); returns the codes made."""
    if not re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", pid or ""):
        raise ValueError("a pack's id: lowercase letters, digits and dashes")
    if not str(name or "").strip():
        raise ValueError("a pack needs a name")
    if not files:
        raise ValueError("a pack gives at least one game or app")
    if show not in ("hidden", "locked"):
        raise ValueError("show: hidden or locked")
    if expires:
        datetime.date.fromisoformat(expires)
    paths = [library_file(f) for f in files]
    if not all(paths):
        raise ValueError("not in the library: " + ", ".join(f for f, p in zip(files, paths, strict=True) if not p))
    with lock:
        d = os.path.join(packs_dir(), pid)
        if os.path.exists(d):
            raise ValueError("a pack %s exists already" % pid)
        os.makedirs(d)
        for f, path in zip(files, paths, strict=True):
            os.replace(path, os.path.join(d, f))
        info = {"format": 1, "id": pid, "name": str(name).strip(), "items": [{"file": f} for f in files]}
        if codes:
            info["lock"] = {"codes": [], "show": show}
            if expires:
                info["lock"]["expires"] = expires
        write_atomic(os.path.join(d, "pack.json"), json.dumps(info, ensure_ascii=False, indent=2).encode("utf-8"))
    return new_codes(pid, codes, uses) if codes else []


def add_pack_file(tmp, file):
    """A whole .mpack (tools/make-pack.py, maOS Admin) joins the server, checked first."""
    m = PACK.match(file or "")
    if not m:
        raise ValueError("a pack is named <id>.mpack (lowercase, digits, -)")
    pid = m.group(1)
    part = os.path.join(packs_dir(), "." + pid + ".part")
    shutil.rmtree(part, ignore_errors=True)
    os.makedirs(part)
    try:
        try:
            with zipfile.ZipFile(tmp) as z:
                info = json.loads(z.read("pack.json"))
                for n in z.namelist():
                    if n == "cover.png" or PACKAGE.match(n):
                        with z.open(n) as src, open(os.path.join(part, n), "wb") as dst:
                            shutil.copyfileobj(src, dst, 1024 * 1024)
        except (zipfile.BadZipFile, KeyError, ValueError):
            raise ValueError("not a maOS pack (zip with pack.json)") from None
        if not isinstance(info, dict) or info.get("format") != 1 or info.get("id") != pid or not info.get("name") \
                or not isinstance(info.get("items"), list):
            raise ValueError("its pack.json needs format 1, the id %s, a name and items" % pid)
        for it in info["items"]:
            f = it.get("file") if isinstance(it, dict) else None
            if f:
                if not os.path.isfile(os.path.join(part, f)):
                    raise ValueError("%s is missing" % f)
                read_package(os.path.join(part, f), f)
        write_atomic(os.path.join(part, "pack.json"), json.dumps(info, ensure_ascii=False, indent=2).encode("utf-8"))
        with lock:
            d = os.path.join(packs_dir(), pid)
            if os.path.exists(d):               # a newer pack of the same id: its uses stay
                if os.path.exists(os.path.join(d, "uses.json")):
                    shutil.copy2(os.path.join(d, "uses.json"), os.path.join(part, "uses.json"))
                gone = os.path.join(DATA, "packs-removed", stamp(), pid)
                os.makedirs(os.path.dirname(gone), exist_ok=True)
                os.replace(d, gone)
            os.replace(part, d)
    finally:
        shutil.rmtree(part, ignore_errors=True)
    return pack_summary(pid)


def revoke_code(pid, index):
    """A code that will open nothing any more (a lost card)."""
    with lock:
        info = pack_info(pid)
        codes = (info or {}).get("lock", {}).get("codes", [])
        if not 0 <= index < len(codes):
            raise ValueError("no code %s in %s" % (index, pid))
        codes[index]["revoked"] = True
        write_atomic(os.path.join(packs_dir(), pid, "pack.json"), json.dumps(info, ensure_ascii=False, indent=2).encode("utf-8"))


def remove_pack(pid):
    """A pack goes (kept aside); the packages it carries go back to the library."""
    if not pack_info(pid):
        raise ValueError("no pack %s" % pid)
    with lock:
        d = os.path.join(packs_dir(), pid)
        os.makedirs(library_dir(), exist_ok=True)
        for f in os.listdir(d):
            if PACKAGE.match(f) and not os.path.exists(os.path.join(library_dir(), f)):
                os.replace(os.path.join(d, f), os.path.join(library_dir(), f))
        gone = os.path.join(DATA, "packs-removed", stamp(), pid)
        os.makedirs(os.path.dirname(gone), exist_ok=True)
        os.replace(d, gone)


def redeem_code(console, code):
    """(HTTP status, answer) for a code a console gives: the pack it opens."""
    if not normalize_code(code):
        return 400, {"error": "format"}
    expired = used = False
    today = datetime.date.today().isoformat()
    for pid in pack_ids():
        info = pack_info(pid)
        lk = info.get("lock") or {}
        for i, c in enumerate(lk.get("codes", [])):
            if c.get("revoked") or not code_matches(code, pid, c.get("hash")):
                continue
            if lk.get("expires") and today > lk["expires"]:
                expired = True
                continue
            with lock:
                uses_file = os.path.join(packs_dir(), pid, "uses.json")
                uses = read_json(uses_file, {})
                by = uses.get(str(i), [])
                if console not in by and len(by) >= int(c.get("uses", 1)):
                    used = True
                    continue
                if console not in by:                 # the same console again: no new use
                    uses[str(i)] = by + [console]
                    write_atomic(uses_file, json.dumps(uses).encode("utf-8"))
                mine = unlocked_packs(console)
                mine.setdefault(pid, {"at": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "code": i})
                write_atomic(os.path.join(console_dir(console), "unlocked.json"), json.dumps(mine).encode("utf-8"))
            return 200, {"state": "unlocked", "id": pid, "name": info.get("name"), "items": pack_items(pid)}
    if expired:
        return 410, {"error": "expired"}
    if used:
        return 409, {"error": "used"}
    return 404, {"error": "unknown"}


# ---------------------------------------------------------------- Update ----
# The web page's "Mettre à jour": the service has no rights over its own
# files, so it leaves update-request; maos-server-update.path (root, set up
# by install.sh) runs "maos-server update --record", which leaves update.log
# and update.json ({"at", "code"}). The newest version is read on GitHub
# (where /etc/maos-server/source says), at most every 10 minutes.

UPDATE_UNIT = "/etc/systemd/system/maos-server-update.path"
latest_cache = {}                     # "at", "version"


def update_source():
    repo, ref = "maattisc/maos", "main"
    try:
        with open("/etc/maos-server/source", encoding="utf-8") as f:
            for line in f:
                k, _, v = line.strip().partition("=")
                if k == "REPO" and re.match(r"^[\w.-]+/[\w.-]+$", v):
                    repo = v
                elif k == "REF" and re.match(r"^[\w./-]+$", v):
                    ref = v
    except OSError:
        pass
    return repo, ref


def latest_version(fresh=False):
    """The newest server version on GitHub, or None (no network). Asked again
    every 10 minutes, or on demand (fresh: the page's "Vérifier à nouveau"),
    at most every 30 seconds. GitHub itself may take 5 minutes to serve a
    new version."""
    age = time.time() - latest_cache.get("at", 0)
    if age < (30 if fresh else 600):
        return latest_cache.get("version")
    repo, ref = update_source()
    version = None
    try:
        req = urllib.request.Request("https://raw.githubusercontent.com/%s/%s/server/maos-server.py" % (repo, ref),
                                     headers={"Range": "bytes=0-16383", "User-Agent": "maos-server/%d" % VERSION})
        with urllib.request.urlopen(req, timeout=10) as r:
            m = re.search(rb"^VERSION = (\d+)", r.read(16384), re.M)
            version = int(m.group(1)) if m else None
    except (urllib.error.URLError, OSError, ValueError):
        pass
    latest_cache.update(at=time.time(), version=version)
    return version


def update_state(fresh=False):
    """What the page shows: this version, the newest, whether it can update, the last update."""
    last = None
    try:
        with open(os.path.join(DATA, "update.json"), encoding="utf-8") as f:
            last = json.load(f)
        with open(os.path.join(DATA, "update.log"), encoding="utf-8", errors="replace") as f:
            last["log"] = "".join(f.readlines()[-30:])
    except (OSError, ValueError, TypeError):
        pass
    return {"version": VERSION, "latest": latest_version(fresh), "possible": os.path.exists(UPDATE_UNIT),
            "pending": os.path.exists(os.path.join(DATA, "update-request")), "last": last}


def ask_update():
    write_atomic(os.path.join(DATA, "update-request"), b"from the web page\n")


# -------------------------------------------------------------- Pairing ----
# A console linked by its camera, without a cable (Paramètres › Serveur ›
# "Relier avec un QR code"): the owner asks for a code (the web page's
# "Ajouter une console", or maos-server pair <console>), shown as a QR code
# of https://<server>/pair#<code>, valid 10 minutes, once. The console reads
# it and trades the code for its key (POST /v1/pair): the key itself is
# never shown anywhere. A name already known gets a new key (its saves stay).

PAIR_MINUTES = 10


def pair_file():
    return os.path.join(DATA, "pairing.json")


def read_pairings():
    try:
        with open(pair_file(), encoding="utf-8") as f:
            pairs = json.load(f)
        return pairs if isinstance(pairs, list) else []
    except (OSError, ValueError):
        return []


def write_pairings(pairs):
    write_atomic(pair_file(), json.dumps(pairs, indent=2).encode("utf-8"))
    os.chmod(pair_file(), 0o600)


def new_pairing(name):
    """(pairing id, code) for a console to link by QR code."""
    if not CONSOLE.match(name or ""):
        raise ValueError("A console name: lowercase letters, digits and -, like salon or console-lea.")
    code = secrets.token_urlsafe(16)
    pid = secrets.token_hex(4)
    with lock:
        now = time.time()
        pairs = [p for p in read_pairings() if p.get("expires", 0) > now - 86400]
        pairs.append({"id": pid, "hash": key_hash(code), "console": name, "expires": now + PAIR_MINUTES * 60, "done": False})
        write_pairings(pairs)
    return pid, code


def pairing_state(pid):
    """("waiting" | "done" | "expired", the console linked): also "expired" for an unknown id."""
    p = next((p for p in read_pairings() if p.get("id") == pid), None)
    if not p:
        return "expired", None
    state = "done" if p.get("done") else "waiting" if p.get("expires", 0) > time.time() else "expired"
    return state, p.get("linked") if p.get("done") else None


def redeem_pairing(code, device=None):
    """(console, key) for a valid code (used up), else None. A phone already
    known (device, see "Phone") gets its earlier console back, whatever name
    the code was made for: no second entry for the same phone."""
    wanted, now = key_hash(code or ""), time.time()
    with lock:
        pairs = read_pairings()
        p = next((p for p in pairs if not p.get("done") and p.get("expires", 0) > now
                  and hmac.compare_digest(p.get("hash", ""), wanted)), None)
        if not p:
            return None
        name = console_of_device(device) or p["console"]
        key = secrets.token_urlsafe(32)
        consoles = read_consoles()
        added = consoles.get(name, {}).get("added") or datetime.datetime.now().isoformat(timespec="seconds")
        consoles[name] = {"key": key_hash(key), "added": added}
        write_consoles(consoles)
        p["done"], p["hash"], p["linked"] = True, "", name
        write_pairings(pairs)
    os.makedirs(console_dir(name), exist_ok=True)
    note_device(name, device)
    return name, key


def pairing_link(base, code):
    return base.rstrip("/") + "/pair#" + code


def qr_svg(text):
    """The QR code of text as SVG (qrencode, installed by install.sh), or None."""
    if not shutil.which("qrencode"):
        return None
    import subprocess
    try:
        r = subprocess.run(["qrencode", "-t", "SVG", "-m", "2", "-o", "-", text], capture_output=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return r.stdout.decode("utf-8") if r.returncode == 0 and r.stdout.startswith(b"<?xml") else None


PAIR_PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>maOS Admin</title><body style="font-family:system-ui,sans-serif;background:#f4f5f8;color:#1d2028;text-align:center;padding:15vh 24px">
<h1 style="font-size:24px">Ce code est pour une console maOS</h1>
<p style="color:#6b7080;max-width:420px;margin:0 auto">Sur la console, profil admin : Paramètres › Serveur › Scanner.</p></body>"""


# ------------------------------------------------------------ Web admin ----
# The owner's page in a browser, a phone's above all: https://<server>/admin,
# through Caddy like the consoles' API. Off until "maos-server admin-link",
# which prints a one-time link (and its QR code) valid 10 minutes: opened, it
# gives that browser a session of its own (a cookie, kept a year; stored
# hashed in admin.json, each one revocable). No password to guess or type.
# The same routes as the owner API (AdminHandler) under /admin/api/, except
# adding a console (its key must never show on a screen), plus the page's own
# (check, alerts, sessions). Changes need the X-Maos-Admin header, like there.

WEB_LINK_MINUTES = 10
WEB_COOKIE = "maos_admin"
web_failures = {}                    # ip -> [count, first time]: refused sign-in links


def web_file():
    return os.path.join(DATA, "admin.json")


def read_web():
    try:
        with open(web_file(), encoding="utf-8") as f:
            web = json.load(f)
        if isinstance(web, dict):
            web.setdefault("links", [])
            web.setdefault("sessions", [])
            return web
    except (OSError, ValueError):
        pass
    return {"enabled": False, "links": [], "sessions": []}


def write_web(web):
    write_atomic(web_file(), json.dumps(web, indent=2).encode("utf-8"))
    os.chmod(web_file(), 0o600)


def new_admin_link(base):
    """A one-time login link to the page; turns the page on."""
    token = secrets.token_urlsafe(32)
    with lock:
        web = read_web()
        now = time.time()
        web["links"] = [l for l in web["links"] if l.get("expires", 0) > now] + [
            {"hash": key_hash(token), "expires": now + WEB_LINK_MINUTES * 60}]
        web["enabled"] = True
        web["base"] = base
        write_web(web)
    return base.rstrip("/") + "/admin/#login=" + token


def redeem_admin_link(token, device):
    """A new session's token for a valid link (used up), else None."""
    wanted, now = key_hash(token or ""), time.time()
    with lock:
        web = read_web()
        link = next((l for l in web["links"] if hmac.compare_digest(l.get("hash", ""), wanted)
                     and l.get("expires", 0) > now), None)
        if not link or not web.get("enabled"):
            return None
        session = secrets.token_urlsafe(32)
        stamp_now = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
        web["links"] = [l for l in web["links"] if l is not link and l.get("expires", 0) > now]
        web["sessions"].append({"id": secrets.token_hex(4), "hash": key_hash(session),
                                "device": str(device or "?")[:40], "created": stamp_now, "last": stamp_now})
        write_web(web)
    return session


session_written = {}                 # session id -> time.monotonic() of its last "last" write


def admin_session(token):
    """The session a cookie's token opens, or None."""
    if not token:
        return None
    web = read_web()
    if not web.get("enabled"):
        return None
    wanted = key_hash(token)
    s = next((s for s in web["sessions"] if hmac.compare_digest(s.get("hash", ""), wanted)), None)
    if s and time.monotonic() - session_written.get(s["id"], -3600) > 300:
        session_written[s["id"]] = time.monotonic()
        with lock:
            web = read_web()
            for x in web["sessions"]:
                if x["id"] == s["id"]:
                    x["last"] = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
            write_web(web)
    return s


def revoke_session(sid):
    with lock:
        web = read_web()
        before = len(web["sessions"])
        web["sessions"] = [s for s in web["sessions"] if s.get("id") != sid]
        write_web(web)
    return len(web["sessions"]) < before


def site_base():
    """The address the consoles and the page use (https://...), or None."""
    base = read_web().get("base")
    if base:
        return base
    site = caddy_site()
    return (site if "://" in site else "https://" + site).rstrip("/") if site else None


def png(size, draw):
    """A PNG of size x size; draw(x, y) gives (r, g, b, a) for a pixel's centre (0..1 coordinates)."""
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in (0.25, 0.75):          # 4 samples a pixel: smooth edges
                for sx in (0.25, 0.75):
                    r, g, b, a = draw((x + sx) / size, (y + sy) / size)
                    acc[0] += r * a; acc[1] += g * a; acc[2] += b * a; acc[3] += a
            a = acc[3] / 4
            rows += bytes([int(acc[0] / acc[3]) if acc[3] else 0, int(acc[1] / acc[3]) if acc[3] else 0,
                           int(acc[2] / acc[3]) if acc[3] else 0, int(a)])

    def chunk(kind, data):
        c = kind + data
        return len(data).to_bytes(4, "big") + c + (zlib.crc32(c) & 0xFFFFFFFF).to_bytes(4, "big")
    head = size.to_bytes(4, "big") * 2 + bytes([8, 6, 0, 0, 0])
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")


def maos_icon(size, padded):
    """maOS's logo: four dots, the top one blue. padded: on its light square, room around (a home screen's icon)."""
    dots = [(0.5, 0.2, (54, 185, 232)), (0.2, 0.5, (29, 32, 40)), (0.8, 0.5, (29, 32, 40)), (0.5, 0.8, (29, 32, 40))]
    scale, r = (0.62, 0.15 * 0.62) if padded else (1.0, 0.15)

    def draw(x, y):
        for cx, cy, c in dots:
            cx, cy = 0.5 + (cx - 0.5) * scale, 0.5 + (cy - 0.5) * scale
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                return c + (255,)
        return (246, 247, 251, 255) if padded else (0, 0, 0, 0)
    return png(size, draw)


icons = {}


def web_icon(name):
    sizes = {"icon-192.png": (192, True), "icon-512.png": (512, True), "apple-touch-icon.png": (180, True),
             "favicon.png": (64, False)}
    if name not in sizes:
        return None
    if name not in icons:
        icons[name] = maos_icon(*sizes[name])
    return icons[name]


WEB_MANIFEST = {
    "name": "maOS Admin", "short_name": "maOS", "start_url": "/admin/", "scope": "/admin/",
    "display": "standalone", "background_color": "#f4f5f8", "theme_color": "#f4f5f8",
    "icons": [{"src": "/admin/icon-192.png", "sizes": "192x192", "type": "image/png"},
              {"src": "/admin/icon-512.png", "sizes": "512x512", "type": "image/png"},
              {"src": "/admin/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}]}


class PublicHandler(AdminHandler):
    """What Caddy reaches: the consoles' API (/v1/, Handler) and the web admin (/admin)."""

    def web_path(self):
        path = self.path.split("?", 1)[0]
        return path if path == "/admin" or path.startswith("/admin/") else None

    def do_GET(self):
        if self.path.split("?", 1)[0] in ("/pair", "/pair/"):
            return self.static(PAIR_PAGE.encode("utf-8"), "text/html; charset=utf-8")
        return self.web("GET") if self.web_path() else Handler.do_GET(self)

    def do_HEAD(self):
        return self.do_GET()

    def do_POST(self):
        if self.path.split("?", 1)[0] == "/v1/pair":
            return self.pair()
        if self.path.split("?", 1)[0] == "/v1/redeem":
            return self.redeem()
        return self.web("POST") if self.web_path() else self.fail(404, "not found")

    def redeem(self):
        """A console gives a pack's code (Bibliothèque › Activer un code)."""
        if self.blocked():
            return self.fail(429, "too many tries: wait 10 minutes")
        r = self.route()
        if not r:
            return
        args = self.json_body() or {}
        status, answer = redeem_code(r[0], str(args.get("code", "")))
        if status in (400, 404):
            self.refused()
        return self.reply(status, answer)

    def pair(self):
        """A console trades a pairing code (its QR code) for its key."""
        if self.blocked():
            return self.fail(429, "too many tries: wait 10 minutes")
        args = self.json_body() or {}
        got = redeem_pairing(str(args.get("code", "")), str(args.get("device", "")).strip().lower())
        if not got:
            self.refused()
            return self.fail(401, "code used or expired: make a new one")
        note_seen(got[0])
        return self.reply(200, {"console": got[0], "key": got[1]})

    def do_PUT(self):
        return self.web("PUT") if self.web_path() else Handler.do_PUT(self)

    def do_DELETE(self):
        return self.web("DELETE") if self.web_path() else Handler.do_DELETE(self)

    def client_ip(self):
        ip = self.client_address[0]
        fwd = self.headers.get("X-Forwarded-For", "")
        if ip in ("127.0.0.1", "::1") and fwd:   # Caddy says who it is
            ip = fwd.split(",")[-1].strip()
        return ip

    def blocked(self):
        f = web_failures.get(self.client_ip())
        return bool(f) and f[0] >= 10 and time.time() - f[1] < 600

    def refused(self):
        ip, now = self.client_ip(), time.time()
        for old in [k for k, v in web_failures.items() if now - v[1] > 600]:
            del web_failures[old]
        f = web_failures.get(ip)
        web_failures[ip] = [1, now] if not f or now - f[1] > 600 else [f[0] + 1, f[1]]

    def cookie(self):
        from http.cookies import SimpleCookie, CookieError
        try:
            c = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            return None
        return c[WEB_COOKIE].value if WEB_COOKIE in c else None

    def allowed(self, change):
        # Reached only once the session is checked (web()): the header, against a form from another site.
        if change and self.headers.get("X-Maos-Admin") != "1":
            self.close_connection = True
            self.fail(403, "missing X-Maos-Admin")
            return False
        return True

    def parts(self):
        return [unquote(p) for p in self.path.split("?", 1)[0].split("/") if p][1:]     # without "admin"

    def static(self, body, kind, cache="no-cache"):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if kind.startswith("text/html"):
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; "
                             "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def web(self, method):
        path = self.web_path()
        if method in ("PUT", "POST") and not path.startswith("/admin/api/"):
            self.close_connection = True
        if not read_web().get("enabled"):
            if path.startswith("/admin/api/"):
                return self.fail(404, "the web page is off: sudo maos-server admin-link")
            return self.static(WEB_OFF.encode("utf-8"), "text/html; charset=utf-8")
        if method == "GET" and path in ("/admin", "/admin/"):
            if path == "/admin":
                self.send_response(301)
                self.send_header("Location", "/admin/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            return self.static(web_page().encode("utf-8"), "text/html; charset=utf-8")
        if method == "GET" and path == "/admin/manifest.json":
            return self.static(json.dumps(WEB_MANIFEST).encode("utf-8"), "application/manifest+json")
        m = re.match(r"^/admin/js/([a-z0-9-]+\.js)$", path)
        if method == "GET" and m:                # maOS Admin's scripts (admin/js), beside this file
            try:
                with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "admin", "js", m.group(1)), "rb") as f:
                    return self.static(f.read(), "text/javascript; charset=utf-8")
            except OSError:
                return self.fail(404, "no such script")
        if method == "GET" and web_icon(path[7:]):
            return self.static(web_icon(path[7:]), "image/png", "max-age=86400")
        if not path.startswith("/admin/api/"):
            return self.fail(404, "not found")

        p = self.parts()                     # ["api", ...]
        if method == "POST" and p == ["api", "login"]:
            # Only sign-in tries count (a link's token cannot be guessed, but
            # nobody gets to try forever). A session is never blocked.
            if self.blocked():
                self.close_connection = True
                return self.fail(429, "too many tries: wait 10 minutes")
            args = self.json_body()
            session = redeem_admin_link(args.get("token"), args.get("device")) if args is not None else None
            if not session:
                self.refused()
                return self.fail(401, "link used or expired: sudo maos-server admin-link")
            body = json.dumps({"ok": True}).encode("utf-8")
            self.send_response(200)
            self.send_header("Set-Cookie", "%s=%s; Path=/admin; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict"
                             % (WEB_COOKIE, session))
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        me = admin_session(self.cookie())
        if not me:
            # A signed-out or revoked device: its cookie is cleared (it does
            # not count as a try: the house shares one address).
            body = json.dumps({"error": "not signed in"}).encode("utf-8")
            self.send_response(401)
            if self.cookie():
                self.send_header("Set-Cookie", "%s=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Strict" % WEB_COOKIE)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if method != "GET" and not self.allowed(True):
            return

        # The page's own routes.
        if method == "GET" and p == ["api", "me"]:
            return self.reply(200, {"device": me["device"], "id": me["id"], "version": VERSION,
                                    "host": __import__("socket").gethostname()})
        if method == "POST" and p == ["api", "logout"]:
            revoke_session(me["id"])
            return self.reply(200, {"ok": True})
        if p == ["api", "update"]:
            if method == "GET":
                return self.reply(200, update_state(fresh="fresh=1" in self.path.partition("?")[2]))
            if not os.path.exists(UPDATE_UNIT):
                return self.fail(409, "once on the server: sudo maos-server update (it sets this up)")
            ask_update()
            return self.reply(202, {"ok": True})
        if method == "GET" and p == ["api", "check"]:
            results = run_checks()
            return self.reply(200, {"results": results, "summary": check_summary(results)})
        if p == ["api", "sessions"] and method == "GET":
            return self.reply(200, [{k: s.get(k) for k in ("id", "device", "created", "last")}
                                    for s in read_web()["sessions"]])
        if len(p) == 3 and p[:2] == ["api", "sessions"] and method == "DELETE":
            return self.reply(200 if revoke_session(p[2]) else 404, {"ok": True})
        if p == ["api", "alerts"]:
            if method == "GET":
                # A webhook's address is a secret (whoever has it posts in the
                # channel): the page is told only whether there is one.
                return self.reply(200, {"discord": bool(notify_url())})
            args = self.json_body() or {}
            action = args.get("action")
            if action == "discord":
                url = str(args.get("url", "")).strip()
                if not is_discord(url):
                    return self.fail(400, "not a Discord webhook address")
                write_atomic(notify_file(), json.dumps({"url": url}).encode("utf-8"))
                os.chmod(notify_file(), 0o600)
                err = send_alert("alertes activées", "Une alerte arrivera ici quand le serveur a un problème, et quand il est réglé.", good=True)
                if err:                              # a wrong webhook: said now, not at the first problem
                    os.remove(notify_file())
                    return self.fail(502, "Discord refused: " + err)
                return self.reply(200, {"ok": True})
            if action == "test":
                err = send_alert("test", "Les alertes fonctionnent.", good=True)
                return self.reply(200 if not err else 502, {"ok": not err, "error": err})
            if action == "off":
                if os.path.exists(notify_file()):
                    os.remove(notify_file())
                return self.reply(200, {"ok": True})
            return self.fail(400, "action: discord, test or off")
        if method == "POST" and p == ["api", "pair"]:
            base = site_base()
            if not base:
                return self.fail(409, "the server's address is unknown: sudo maos-server admin-link --url https://...")
            try:
                pid, code = new_pairing(str((self.json_body() or {}).get("name", "")))
            except ValueError as e:
                return self.fail(400, str(e))
            link = pairing_link(base, code)
            return self.reply(200, {"id": pid, "url": link, "svg": qr_svg(link), "minutes": PAIR_MINUTES})
        if method == "GET" and len(p) == 3 and p[:2] == ["api", "pair"]:
            state, linked = pairing_state(p[2])
            return self.reply(200, {"state": state, "console": linked})
        if method == "POST" and p == ["api", "consoles"]:
            return self.fail(403, "a console is linked by its QR code (its key never shows on a screen)")
        # The rest: the owner API's own routes.
        return getattr(AdminHandler, "do_" + method)(self)

    def json_body(self):
        data = self.body(64 * 1024)
        try:
            v = json.loads(data or b"{}")
            return v if isinstance(v, dict) else None
        except ValueError:
            return None


# -------------------------------------------------------------------- CLI ----

def cmd_add(args):
    try:
        key = add_console(args.console)
    except ValueError as e:
        sys.exit(str(e))
    print("Console %s added. Its key (shown once, for tools/link-server.sh or .ps1):" % args.console)
    print(key)


def cmd_remove(args):
    try:
        remove_console(args.console)
    except ValueError as e:
        sys.exit(str(e))
    print("Console %s removed: its key no longer works. Its saves stay in %s."
          % (args.console, console_dir(args.console)))


def size_label(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return ("%d %s" if unit == "B" else "%.1f %s") % (n, unit)
        n /= 1024


def iso_time(when, default=None):
    """An ISO time (with or without offset) as a timestamp, or default."""
    try:
        return datetime.datetime.fromisoformat(when).timestamp()
    except (TypeError, ValueError):
        return default


def ago(when):
    """'3 min ago', '2 h ago', '5 days ago' for an ISO time or a ms timestamp; 'never' for none."""
    if not when:
        return "never"
    try:
        t = when / 1000 if isinstance(when, (int, float)) else datetime.datetime.fromisoformat(when).timestamp()
    except ValueError:
        return "?"
    s = max(0, time.time() - t)
    if s < 90:
        return "just now"
    if s < 90 * 60:
        return "%d min ago" % (s // 60)
    if s < 36 * 3600:
        return "%d h ago" % (s // 3600)
    return "%d days ago" % (s // 86400)


def service_ports():
    """The ports the installed service listens on (its unit file, or MAOS_PORT
    and MAOS_ADMIN_PORT: the tests), else the defaults."""
    ports = {"port": 8787, "admin_port": 8788}
    if os.environ.get("MAOS_PORT"):
        return {"port": int(os.environ["MAOS_PORT"]), "admin_port": int(os.environ.get("MAOS_ADMIN_PORT", "0"))}
    try:
        with open("/etc/systemd/system/maos-server.service", encoding="utf-8") as f:
            unit = f.read()
        for k, flag in (("port", "--port"), ("admin_port", "--admin-port")):
            m = re.search(r"%s[ =](\d+)" % flag, unit)
            if m:
                ports[k] = int(m.group(1))
    except OSError:
        pass
    return ports


def probe(url, timeout=3):
    """(HTTP status, JSON body or None), or (None, the error) when nothing answers."""
    local = url.startswith("http://127.0.0.1:")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({})) if local else urllib.request.build_opener()
    try:
        with opener.open(url, timeout=timeout) as r:
            code, data = r.status, r.read()
    except urllib.error.HTTPError as e:
        code, data = e.code, e.read()
    except (urllib.error.URLError, OSError) as e:
        return None, str(getattr(e, "reason", e))
    try:
        return code, json.loads(data)
    except ValueError:
        return code, None


def systemd_state(unit):
    """'active', 'inactive', 'failed'... or None without systemd or without
    that unit (a server started by hand, or in a container: nothing to say)."""
    if not shutil.which("systemctl"):
        return None
    import subprocess
    try:
        load = subprocess.run(["systemctl", "show", "-p", "LoadState", "--value", unit],
                              capture_output=True, text=True, timeout=10).stdout.strip()
        if load in ("", "not-found"):
            return None
        r = subprocess.run(["systemctl", "is-active", unit], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return r.stdout.strip() or None


def service_state():
    """What the running service says: {"systemd", "public", "version", "ports"}."""
    ports = service_ports()
    code, _ = probe("http://127.0.0.1:%d/v1/hello" % ports["port"])
    vcode, v = probe("http://127.0.0.1:%d/api/version" % ports["admin_port"])
    return {"systemd": systemd_state("maos-server"), "ports": ports,
            "public": code == 401,       # it answers, and refuses a call without a key
            "version": v.get("version") if vcode == 200 and isinstance(v, dict) else None}


def library_report():
    """The packages, and the files of library/ that are not valid ones (with why)."""
    items, broken = library_items(), []
    root = library_dir()
    good = {i["file"] for i in items}
    for f in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        if f.startswith(".") or f in good or not os.path.isfile(os.path.join(root, f)):
            continue
        try:
            read_package(os.path.join(root, f), f)
        except ValueError as e:
            broken.append({"file": f, "error": str(e)})
    return items, broken


def dir_size(root):
    total = 0
    for base, _, files in os.walk(root):
        for f in files:
            try:
                total += os.lstat(os.path.join(base, f)).st_size
            except OSError:
                pass
    return total


def print_consoles(consoles):
    if not consoles:
        print("  No console yet: maos-server add <name>")
    for c in consoles:
        state = "" if c["linked"] else "  (key removed)"
        print("  %-16s %3d saves  %2d profiles  %9s   seen %-13s backup %s%s"
              % (c["name"], c["saves"], c["profiles"], size_label(c["size"]),
                 ago(c["seen"]), ago(c["upload"]), state))


def cmd_list(args):
    print_consoles(consoles_summary())


def cmd_status(args):
    svc = service_state()
    consoles = consoles_summary()
    items, broken = library_report()
    usage = shutil.disk_usage(DATA) if os.path.isdir(DATA) else None
    data_size = dir_size(DATA)
    if args.json:
        print(json.dumps({"version": VERSION, "data": DATA, "service": svc, "consoles": consoles,
                          "library": {"items": items, "broken": broken},
                          "disk": {"data": data_size, "free": usage.free if usage else None}}, indent=2))
        return
    if svc["version"] is None:
        running = "not answering" + (" (systemd: %s)" % svc["systemd"] if svc["systemd"] else "")
    elif svc["version"] != VERSION:
        running = "running version %s, this file is %d: sudo systemctl restart maos-server" % (svc["version"], VERSION)
    else:
        running = "running" + ("" if svc["public"] else ", but port %d does not answer" % svc["ports"]["port"])
    print("maOS server %d, data in %s" % (VERSION, DATA))
    print("Service    %s" % running)
    print("Consoles   %d linked" % sum(c["linked"] for c in consoles))
    print_consoles(consoles)
    games = [i for i in items if i["kind"] == "game"]
    print("Library    %d games, %d apps, %s%s"
          % (len(games), len(items) - len(games), size_label(sum(i["size"] for i in items)),
             "  (%d broken file(s): maos-server check)" % len(broken) if broken else ""))
    print("Disk       %s of data, %s free" % (size_label(data_size), size_label(usage.free) if usage else "?"))


def caddy_site():
    """The address Caddy serves this server at, or None."""
    try:
        with open("/etc/caddy/Caddyfile", encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return None
    port = service_ports()["port"]
    for m in re.finditer(r"(?m)^([^\s#{}][^{\n]*?)\s*\{([^}]*)\}", text):
        if re.search(r"reverse_proxy\s+(127\.0\.0\.1|localhost):%d\b" % port, m.group(2)):
            return m.group(1).split()[0].split(",")[0]
    return None


SILENT_DAYS = 7                      # a linked console quiet for longer: a warning


def run_checks():
    """Each check: {"level": OK, WARN (works, but look at it) or FAIL (does not
    work), "what", "hint", "key", "fr": [what, hint] for the web page}; key
    names it across runs (for --notify)."""
    results = []

    def say(level, what, hint="", key=None, fr=None):
        results.append({"level": level, "what": what, "hint": hint, "key": key or what,
                        "fr": list(fr) if fr else [what, hint]})

    # Data
    if not os.path.isdir(DATA):
        say("FAIL", "no data folder %s" % DATA, "sudo sh install.sh",
            fr=("Dossier des données absent", "Réinstaller le serveur : sudo sh install.sh"))
    else:
        mode = os.stat(DATA).st_mode & 0o777
        say("OK" if mode & 0o077 == 0 else "WARN", "data folder %s (%o)" % (DATA, mode),
            "" if mode & 0o077 == 0 else "others can read it: sudo chmod 700 %s" % DATA,
            fr=("Données protégées" if mode & 0o077 == 0 else "Données lisibles par d'autres comptes du serveur",
                "" if mode & 0o077 == 0 else "sudo chmod 700 %s" % DATA))
        try:
            consoles = read_consoles()
            mode = os.stat(consoles_file()).st_mode & 0o777 if os.path.exists(consoles_file()) else 0o600
            say("OK" if mode & 0o077 == 0 else "WARN", "consoles.json: %d console(s)" % len(consoles),
                "" if mode & 0o077 == 0 else "others can read the key hashes: chmod 600 %s" % consoles_file(),
                fr=("Clés des consoles : %d" % len(consoles) + ("" if mode & 0o077 == 0 else ", lisibles par d'autres comptes"),
                    "" if mode & 0o077 == 0 else "sudo chmod 600 %s" % consoles_file()))
        except (OSError, ValueError) as e:
            say("FAIL", "consoles.json unreadable: %s" % e, "no console can connect until it is fixed",
                fr=("Fichier des clés illisible", "Aucune console ne peut se connecter tant qu'il n'est pas réparé"))
        usage = shutil.disk_usage(DATA)
        say("OK" if usage.free > 1024 ** 3 else "WARN", "disk: %s free" % size_label(usage.free),
            "" if usage.free > 1024 ** 3 else "uploads fail once the disk is full", key="disk",
            fr=("Espace libre : %s" % size_label(usage.free),
                "" if usage.free > 1024 ** 3 else "Disque presque plein : les sauvegardes vont échouer"))
        stale = []
        for base, _, files in os.walk(DATA):
            stale += [os.path.join(base, f) for f in files
                      if f.startswith(".up-") and time.time() - os.path.getmtime(os.path.join(base, f)) > 3600]
        if stale:
            say("WARN", "%d unfinished upload(s) left (%s)" % (len(stale), size_label(sum(map(os.path.getsize, stale)))),
                "safe to delete: " + ", ".join(stale[:3]) + (" ..." if len(stale) > 3 else ""), key="uploads",
                fr=("%d envoi%s interrompu%s sur le disque" % (len(stale), "s" if len(stale) > 1 else "", "s" if len(stale) > 1 else ""),
                    "Sans danger à effacer (détails : sudo maos-server check)"))

    # Service
    svc = service_state()
    if svc["systemd"] is not None:
        say("OK" if svc["systemd"] == "active" else "FAIL", "service maos-server: %s" % svc["systemd"],
            "" if svc["systemd"] == "active" else "sudo systemctl restart maos-server; maos-server logs",
            fr=("Service : " + ("en marche" if svc["systemd"] == "active" else svc["systemd"]),
                "" if svc["systemd"] == "active" else "sudo systemctl restart maos-server"))
    say("OK" if svc["public"] else "FAIL", "consoles' port 127.0.0.1:%d %s"
        % (svc["ports"]["port"], "answers" if svc["public"] else "does not answer"),
        fr=("Les consoles peuvent joindre le service" if svc["public"] else "Le service ne répond pas aux consoles", ""))
    if svc["version"] is None:
        say("FAIL", "owner's port 127.0.0.1:%d does not answer" % svc["ports"]["admin_port"],
            "scripts through SSH use it (serve --admin-port)",
            fr=("Le port d'administration (8788) ne répond pas", "sudo systemctl restart maos-server"))
    else:
        say("OK" if svc["version"] == VERSION else "WARN", "running version %s, installed %d" % (svc["version"], VERSION),
            "" if svc["version"] == VERSION else "sudo systemctl restart maos-server", key="version",
            fr=("Version %s" % svc["version"] if svc["version"] == VERSION else
                "Le service tourne en version %s, la %d est installée" % (svc["version"], VERSION),
                "" if svc["version"] == VERSION else "Redémarrer : sudo systemctl restart maos-server"))

    # A newer version on GitHub (said, not alarming: the page offers the button)
    latest = latest_version()
    if latest and latest > VERSION:
        say("OK", "version %d available (sudo maos-server update)" % latest, key="update",
            fr=("Version %d disponible" % latest, ""))

    # HTTPS, as the consoles see it
    site = caddy_site()
    if site is None:
        say("WARN" if os.path.exists("/etc/caddy/Caddyfile") else "OK",
            "no Caddy site sends to port %d" % svc["ports"]["port"],
            "fine if another web server gives it HTTPS",
            fr=("L'adresse https du serveur n'a pas pu être vérifiée", "Normal si un autre serveur web que Caddy s'en charge"))
    else:
        url = (site if "://" in site else "https://" + site).rstrip("/") + "/v1/hello"
        code, err = probe(url, timeout=8)
        say("OK" if code == 401 else "FAIL", "%s %s" % (url, "answers" if code == 401 else
            "answers %s" % code if code else "unreachable: %s" % err),
            "" if code == 401 else "the consoles cannot back up (DNS, certificate, firewall, Caddy: systemctl status caddy)",
            key="https", fr=("%s répond" % url[8:-9] if code == 401 else "%s injoignable" % url[8:-9],
                             "" if code == 401 else "Les consoles ne peuvent plus sauvegarder (nom de domaine, certificat, pare-feu ou Caddy)"))

    # Alerts
    url = notify_url()
    if not url and os.path.exists(notify_file()):     # an ntfy topic, from before version 20
        say("WARN", "alerts: only to a Discord webhook now", "maos-server notify <a Discord channel's webhook>",
            key="alerts", fr=("Les alertes ne partent plus : elles passent maintenant par Discord", "Réglages › Alertes : coller le webhook d'un salon"))
    else:
        say("OK", "alerts: %s" % ("Discord" if url else "off (maos-server notify <a Discord channel's webhook>)"),
            fr=("Alertes : " + ("dans Discord" if url else "coupées (Réglages › Alertes)"), ""))
    timer = systemd_state("maos-server-check.timer")
    if timer is not None and timer != "active":
        say("WARN", "hourly check timer: %s" % timer, "sudo systemctl enable --now maos-server-check.timer",
            key="timer", fr=("La vérification horaire ne tourne pas", "sudo systemctl enable --now maos-server-check.timer"))

    # Consoles and library
    for c in consoles_summary():
        if c["linked"] and c["upload"] is None and c["saves"] == 0:
            say("WARN", "console %s never backed up" % c["name"], "linked on the console? Paramètres › Serveur",
                fr=("La console %s n'a jamais sauvegardé" % c["name"], "Est-elle bien reliée ? Paramètres › Serveur sur la console"))
        elif c["linked"] and time.time() - iso_time(c["seen"], time.time()) > SILENT_DAYS * 86400:
            say("WARN", "console %s not seen for %s" % (c["name"], ago(c["seen"]).replace(" ago", "")),
                "switched off, or no longer reaching the server (its Wi-Fi, Paramètres › Serveur)",
                key="silent " + c["name"],
                fr=("La console %s n'a pas donné de nouvelles depuis %d jours"
                    % (c["name"], (time.time() - iso_time(c["seen"], time.time())) // 86400),
                    "Éteinte, ou elle n'arrive plus au serveur (son Wi-Fi, Paramètres › Serveur)"))
    items, broken = library_report()
    say("OK", "library: %d package(s)" % len(items), fr=("Bibliothèque : %d jeu%s ou appli%s" % (len(items), "x" if len(items) > 1 else "", "s" if len(items) > 1 else ""), ""))
    for b in broken:
        say("WARN", "library/%s is left out: %s" % (b["file"], b["error"]),
            fr=("Le fichier %s n'est pas un paquet maOS valide" % b["file"], "Le retirer, ou le remplacer (onglet Jeux)"))

    return results


def check_summary(results):
    levels = [r["level"] for r in results]
    if "FAIL" not in levels and "WARN" not in levels:
        return "All good."
    return "%d failed, %d warning(s)." % (levels.count("FAIL"), levels.count("WARN"))


def cmd_check(args):
    results = run_checks()
    for r in results:
        print("%-4s  %s%s" % (r["level"], r["what"], ("\n      " + r["hint"]) if r["hint"] and r["level"] != "OK" else ""))
    print("\n" + check_summary(results))
    if args.notify:
        notify_changes(results)
    sys.exit(1 if any(r["level"] == "FAIL" for r in results) else 0)


# -------------------------------------------------------------- Alerts ----
# "check --notify" (the maos-server-check timer, every hour) tells the owner
# when something goes wrong or comes back, never twice for the same thing: a
# message in a Discord channel, through its webhook (the channel's Settings ›
# Integrations › Webhooks), red for a problem, green once fixed. Set with
# "maos-server notify <webhook>" or on the admin page (Réglages › Alertes).

def notify_file():
    return os.path.join(DATA, "notify.json")


DISCORD = re.compile(r"^https://(?:(?:ptb|canary)\.)?discord(?:app)?\.com/api/webhooks/\d+/[\w-]+/?$")


def is_discord(url):
    return bool(url and DISCORD.match(url))


def notify_url():
    """The Discord webhook alerts go to, or None (an older address, an ntfy
    topic before version 20, counts as none: set a webhook again)."""
    try:
        with open(notify_file(), encoding="utf-8") as f:
            url = json.load(f).get("url")
    except (OSError, ValueError, AttributeError):
        return None
    return url if is_discord(url) else None


def send_alert(title, text, urgent=False, good=None):
    """Posts it in the Discord channel; the error, or None once sent.
    good: True for good news (green), False for a problem (red, or orange
    when not urgent); by default, a problem if urgent."""
    url = notify_url()
    if not url:
        return "no Discord webhook: maos-server notify <webhook>"
    good = (not urgent) if good is None else good
    embed = {"title": "Serveur maOS : " + title, "description": text[:4000],
             "color": 0x34C27A if good else (0xEF5A5A if urgent else 0xE8A53A)}
    base = site_base() if read_web().get("enabled") else None
    if base:
        embed["url"] = base + "/admin/"              # the title opens maOS Admin
    body = {"username": "maOS", "embeds": [embed], "allowed_mentions": {"parse": []}}
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST", headers={
        "Content-Type": "application/json",
        # Discord turns away Python's own User-Agent.
        "User-Agent": "DiscordBot (https://github.com/maattisc/maos, %d)" % VERSION})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            r.read()
        return None
    except (urllib.error.URLError, OSError) as e:
        return str(getattr(e, "reason", e))


def fr_summary(results):
    nf = sum(r["level"] == "FAIL" for r in results)
    nw = sum(r["level"] == "WARN" for r in results)
    parts = (["%d problème%s" % (nf, "s" if nf > 1 else "")] if nf else []) + \
            (["%d point%s à regarder" % (nw, "s" if nw > 1 else "")] if nw else [])
    return ", ".join(parts) or "tout va bien"


def notify_changes(results):
    """An alert when the problems differ from the last run's (new or gone)."""
    state_file = os.path.join(DATA, "check-state.json")
    try:
        with open(state_file, encoding="utf-8") as f:
            before = json.load(f)
    except (OSError, ValueError):
        before = {}
    if not all(isinstance(v, list) and len(v) == 2 for v in before.values()):
        before = {}
    now = {r["key"]: [r["level"], r["fr"][0]] for r in results if r["level"] != "OK"}
    if {k: v[0] for k, v in now.items()} == {k: v[0] for k, v in before.items()}:
        return
    new = [r for r in results if r["level"] != "OK" and before.get(r["key"], [None])[0] != r["level"]]
    gone = [v[1] for k, v in before.items() if k not in now]
    if new:
        lines = ["%s %s%s" % ("Problème :" if r["level"] == "FAIL" else "À regarder :", r["fr"][0],
                               ("\n→ " + r["fr"][1]) if r["fr"][1] else "") for r in new]
        lines += ["Réglé : %s" % w for w in gone]
        err = send_alert(fr_summary(results), "\n".join(lines), urgent=any(r["level"] == "FAIL" for r in new))
    else:
        err = send_alert("tout va bien" if not now else "ça va mieux",
                         "\n".join(["Réglé : %s" % w for w in gone]), good=True)
    if err:
        print("Alert not sent: %s" % err, file=sys.stderr)
        return                       # tried again at the next run
    write_atomic(state_file, json.dumps(now).encode("utf-8"))


def cmd_notify(args):
    if args.what is None:
        print(notify_url() or "No alerts: maos-server notify <a Discord channel's webhook>")
    elif args.what == "off":
        if os.path.exists(notify_file()):
            os.remove(notify_file())
        print("Alerts off.")
    elif args.what == "test":
        err = send_alert("test", "Les alertes fonctionnent.", good=True)
        if err:
            sys.exit("Not sent: %s" % err)
        print("Sent.")
    elif is_discord(args.what):
        write_atomic(notify_file(), json.dumps({"url": args.what}).encode("utf-8"))
        os.chmod(notify_file(), 0o600)
        err = send_alert("alertes activées", "Une alerte arrivera ici quand le serveur a un problème, et quand il est réglé.", good=True)
        print("Saved. %s" % ("Test sent." if not err else "But the test was not sent: %s" % err))
    else:
        sys.exit("A Discord webhook (https://discord.com/api/webhooks/...: the channel's Settings > Integrations > Webhooks), test or off.")


def known_console(name):
    if name not in read_consoles() and not os.path.isdir(console_dir(name)):
        sys.exit("No console named %s (maos-server list)." % name)


def when_label(ms):
    return datetime.datetime.fromtimestamp(ms / 1000).strftime("%Y-%m-%d %H:%M") if ms else "?"


def cmd_library_list(args):
    items = library_items()
    if not items:
        print("The library is empty: maos-server library add <game file or package>")
    for it in items:
        extra = " · ".join(str(x) for x in (it.get("platform") or it["kind"], it.get("year")) if x)
        print("%-28s %-34s %-16s %s" % (it["file"], it["name"][:34], extra, size_label(it["size"])))


def cmd_library_add(args):
    src = args.file
    os.makedirs(library_dir(), exist_ok=True)
    temps = []                                   # .up- files of this run, removed at the end

    def temp():
        fd, path = tempfile.mkstemp(dir=library_dir(), prefix=".up-")
        os.close(fd)
        temps.append(path)
        return path
    try:
        if src == "-":                           # streamed to a file: never whole in memory
            if not args.filename:
                sys.exit("From stdin, give --filename (its name tells the game type).")
            src, filename = temp(), args.filename
            with open(src, "wb") as f:
                shutil.copyfileobj(sys.stdin.buffer, f, 1024 * 1024)
        else:
            filename = args.filename or os.path.basename(src)
        if os.path.getsize(src) > MAX_PACKAGE:
            sys.exit("Too big (512 MB at most).")
        cover = None
        if args.cover:
            with open(args.cover, "rb") as f:
                cover = f.read()
        if PACK.match(filename):                  # a pack (tools/make-pack.py): its own place
            pack = add_pack_file(src, filename)
            print("Pack %s added: %s (%s)." % (pack["id"], pack["name"], ", ".join(pack["items"]) or "references only"))
            return
        if PACKAGE.match(filename) and not (args.id or args.name or args.title or cover):
            file, package = filename, src          # a package, as it is
        else:
            if os.path.splitext(filename)[1].lower() in (".mgame", ".mapp"):
                sys.exit("A package is added as it is (named <id>.mgame or <id>.mapp), without --id/--name/--title/--cover.")
            package = temp()
            file, _, _ = wrap_rom(src, filename, args.id, args.name, args.title, cover, out=package)
        item = library_add(package, file)
    except (OSError, ValueError) as e:
        sys.exit(str(e))
    finally:
        for t in temps:
            if os.path.exists(t):
                os.remove(t)
    print("Added: %s (%s), %s. Every console sees it under \"Sur le serveur\"." % (item["name"], item["file"], size_label(item["size"])))


def print_codes(codes):
    import subprocess
    for c in codes:
        print()
        if shutil.which("qrencode"):
            subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", c])
        print("  " + c)
    if codes:
        print("\nThe codes are shown only now: write them down (only their hashes are kept).")


def cmd_pack(args):
    try:
        if args.what == "list":
            ids = pack_ids()
            if not ids:
                print("No pack. maos-server pack create <id> --name ... <library files> --codes 1")
            for pid in ids:
                p = pack_summary(pid)
                used = sum(len(c["used_by"]) for c in p["codes"])
                print("%-24s %-32s %s, %s" % (pid, p["name"][:32], ", ".join(p["items"]) or "-",
                      ("%d code(s), %d use(s)%s" % (len(p["codes"]), used, ", until " + p["expires"] if p["expires"] else ""))
                      if p["locked"] else "no lock"))
                for c in p["codes"]:
                    print("    code %d: %d/%d%s%s" % (c["index"], len(c["used_by"]), c["uses"],
                          " (" + ", ".join(c["used_by"]) + ")" if c["used_by"] else "", " revoked" if c["revoked"] else ""))
        elif args.what == "create":
            codes = create_pack(args.id, args.name, args.files, args.codes, args.uses, args.expires, args.show)
            print("Pack %s made of %s." % (args.id, ", ".join(args.files)))
            print_codes(codes)
        elif args.what == "codes":
            print_codes(new_codes(args.id, args.count, args.uses))
        elif args.what == "revoke":
            revoke_code(args.id, args.index)
            print("Code %d of %s revoked." % (args.index, args.id))
        elif args.what == "remove":
            remove_pack(args.id)
            print("Pack %s removed; its packages are back in the library." % args.id)
    except (OSError, ValueError) as e:
        sys.exit(str(e))


def cmd_library_remove(args):
    try:
        library_remove(args.file)
    except ValueError as e:
        sys.exit(str(e) + " (maos-server library list)")
    print("%s left the library (kept in %s). Consoles that installed it keep it."
          % (args.file, os.path.join(DATA, "library-removed")))


def cmd_saves(args):
    known_console(args.console)
    f = console_files(args.console)
    if not f["saves"]:
        print("No save from %s yet." % args.console)
    for s in f["saves"]:
        print("%-44s %10s  %s%s" % (s["path"], size_label(s["size"]), when_label(s["mtime"]),
                                    "  (previous copy kept)" if s.get("previous") else ""))
    if f["deleted"]:
        print("\nDeleted on the console (maos-server undelete %s <path>):" % args.console)
        for d in f["deleted"]:
            print("  %-44s %10s" % (d["path"], size_label(d["size"])))
    print("\nFiles: %s" % console_dir(args.console))


def cmd_undelete(args):
    known_console(args.console)
    try:
        undelete(args.console, args.path)
    except (ValueError, FileExistsError) as e:
        sys.exit(str(e))
    print("Put back. On the console: Paramètres › Serveur › Récupérer.")


def cmd_admin_link(args):
    base = (args.url or site_base() or "").rstrip("/")
    if not re.match(r"^https?://[^/\s]+$", base):
        sys.exit("The server's https address? maos-server admin-link --url https://saves.example.org")
    link = new_admin_link(base)
    import subprocess
    if shutil.which("qrencode"):
        subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", link])
    print("Scan it with the phone (or open the link) within %d minutes; it works once:" % WEB_LINK_MINUTES)
    print(link)
    if not shutil.which("qrencode"):
        print("(For a QR code: sudo apt install qrencode)")


def cmd_pair(args):
    base = (args.url or site_base() or "").rstrip("/")
    if not re.match(r"^https?://[^/\s]+$", base):
        sys.exit("The server's https address? maos-server pair <console> --url https://saves.example.org")
    try:
        _, code = new_pairing(args.console)
    except ValueError as e:
        sys.exit(str(e))
    link = pairing_link(base, code)
    import subprocess
    if shutil.which("qrencode"):
        subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", link])
    print("On the console: Paramètres › Serveur › Relier avec un QR code, then show it this (%d minutes, once)."
          % PAIR_MINUTES)
    print(link)
    if not shutil.which("qrencode"):
        print("(For a QR code: sudo apt install qrencode)")


def cmd_admin_web(args):
    if args.what in ("on", "off"):
        with lock:
            web = read_web()
            web["enabled"] = args.what == "on"
            if args.what == "off":
                web["sessions"], web["links"] = [], []
            write_web(web)
        print("Web page on: maos-server admin-link to sign a device in." if args.what == "on"
              else "Web page off; every device signed out.")
        return
    if args.what:
        if not revoke_session(args.what):
            sys.exit("No device %s (maos-server admin-web)." % args.what)
        print("Signed out.")
        return
    web = read_web()
    print("Web page: %s%s" % ("on" if web.get("enabled") else "off (maos-server admin-link turns it on)",
                              ", " + site_base() + "/admin/" if web.get("enabled") and site_base() else ""))
    for s in web["sessions"]:
        print("  %-10s %-24s signed in %-14s seen %s" % (s["id"], s["device"], ago(s["created"]), ago(s["last"])))


def cmd_serve(args):
    os.makedirs(DATA, exist_ok=True)
    if args.admin_port:
        admin = ThreadingHTTPServer(("127.0.0.1", args.admin_port), AdminHandler)
        threading.Thread(target=admin.serve_forever, daemon=True).start()
        print("Admin page on http://127.0.0.1:%d (this machine only)" % args.admin_port, flush=True)
    httpd = ThreadingHTTPServer((args.host, args.port), PublicHandler)
    print("maOS server on http://%s:%d, data in %s" % (args.host, args.port, DATA), flush=True)
    httpd.serve_forever()


def main():
    p = argparse.ArgumentParser(description="maOS server: game saves for a household's consoles.")
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("add", help="new console: prints its key")
    a.add_argument("console")
    a.set_defaults(fn=cmd_add)
    r = sub.add_parser("remove", help="forget a console's key")
    r.add_argument("console")
    r.set_defaults(fn=cmd_remove)
    sub.add_parser("list", help="known consoles: saves, last contact, last backup").set_defaults(fn=cmd_list)
    st = sub.add_parser("status", help="the whole picture: service, consoles, library, disk")
    st.add_argument("--json", action="store_true", help="for a script")
    st.set_defaults(fn=cmd_status)
    ck = sub.add_parser("check", help="health checks (exit code 1 if one fails)")
    ck.add_argument("--notify", action="store_true", help="alert (maos-server notify) when the problems change")
    ck.set_defaults(fn=cmd_check)
    pk = sub.add_parser("pack", help="packs: games and apps given together, maybe behind codes (docs/MPACK.md)").add_subparsers(dest="what", required=True)
    pk.add_parser("list", help="the packs, their codes and who used them").set_defaults(fn=cmd_pack)
    pc = pk.add_parser("create", help="a pack made of library packages (they move into it)")
    pc.add_argument("id")
    pc.add_argument("files", nargs="+", help="<id>.mgame / <id>.mapp from the library")
    pc.add_argument("--name", required=True)
    pc.add_argument("--codes", type=int, default=1, help="how many codes (0: no lock)")
    pc.add_argument("--uses", type=int, default=1, help="activations per code, across every console")
    pc.add_argument("--expires", help="last day a code is taken, YYYY-MM-DD")
    pc.add_argument("--show", default="hidden", help="hidden, or locked (a padlock)")
    pc.set_defaults(fn=cmd_pack)
    pn = pk.add_parser("codes", help="new codes for a pack")
    pn.add_argument("id")
    pn.add_argument("--count", type=int, default=1)
    pn.add_argument("--uses", type=int, default=1)
    pn.set_defaults(fn=cmd_pack)
    pv = pk.add_parser("revoke", help="a code that opens nothing any more")
    pv.add_argument("id")
    pv.add_argument("index", type=int)
    pv.set_defaults(fn=cmd_pack)
    pr = pk.add_parser("remove", help="the pack goes; its packages go back to the library")
    pr.add_argument("id")
    pr.set_defaults(fn=cmd_pack)
    pa = sub.add_parser("pair", help="a QR code a console scans to link itself (no cable); a known name gets a new key")
    pa.add_argument("console")
    pa.add_argument("--url", help="the server's https address, when Caddy's cannot be read")
    pa.set_defaults(fn=cmd_pair)
    al = sub.add_parser("admin-link", help="a one-time link (QR code) that signs a phone into the web page")
    al.add_argument("--url", help="the server's https address, when Caddy's cannot be read")
    al.set_defaults(fn=cmd_admin_link)
    aw = sub.add_parser("admin-web", help="the web page: on, off (signs every device out), <id> (signs one out); none: show")
    aw.add_argument("what", nargs="?")
    aw.set_defaults(fn=cmd_admin_web)
    nt = sub.add_parser("notify", help="where alerts go: a Discord channel's webhook, test, off; none: show it")
    nt.add_argument("what", nargs="?")
    nt.set_defaults(fn=cmd_notify)
    sv = sub.add_parser("saves", help="a console's saves, and those deleted on it")
    sv.add_argument("console")
    sv.set_defaults(fn=cmd_saves)
    u = sub.add_parser("undelete", help="put back a save deleted on a console")
    u.add_argument("console")
    u.add_argument("path", help="<when>/<profile>/<file>, as maos-server saves lists it")
    u.set_defaults(fn=cmd_undelete)
    lib = sub.add_parser("library", help="the family's games and apps").add_subparsers(dest="what", required=True)
    lib.add_parser("list", help="what every console sees under \"Sur le serveur\"").set_defaults(fn=cmd_library_list)
    la = lib.add_parser("add", help="a package (.mgame, .mapp) or a game file (.nes .gb .gbc .gba .sfc .smc .md .sms .gg .nds, or a zip)")
    la.add_argument("file", help="the file, or - for stdin (with --filename)")
    la.add_argument("--filename", help="its name, when it comes from stdin")
    la.add_argument("--id", help="a game's id (lowercase, digits, -); default: from the file name")
    la.add_argument("--name", help="the name shown; default: the database title")
    la.add_argument("--title", help="exact No-Intro title, when the game is not recognised (for its pictures)")
    la.add_argument("--cover", help="a box art of your own (PNG)")
    la.set_defaults(fn=cmd_library_add)
    lr = lib.add_parser("remove", help="take a package out (kept aside)")
    lr.add_argument("file", help="<id>.mgame or <id>.mapp")
    lr.set_defaults(fn=cmd_library_remove)
    s = sub.add_parser("serve", help="answer the consoles")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8787)
    s.add_argument("--admin-port", type=int, default=0, help="the owner's page, on 127.0.0.1 only (0: none)")
    s.set_defaults(fn=cmd_serve)
    args = p.parse_args()
    args.fn(args)



# ------------------------------------------------------------ Web pages ----

WEB_OFF = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>maOS Admin</title><body style="font-family:system-ui,sans-serif;background:#f4f5f8;color:#1d2028;text-align:center;padding:15vh 24px">
<h1 style="font-size:24px">maOS Admin</h1><p style="color:#6b7080">La page web est coupée. Sur le serveur :</p>
<p><code>sudo maos-server admin-link</code></p></body>"""

def web_page():
    """The owner's page: admin.html beside this file (install.sh puts both in
    /opt/maos-server; maOS Admin, docs/MPACK.md, step 4). Read at each call:
    small, and an update needs no restart for it."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "admin.html"), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return WEB_MISSING


WEB_MISSING = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>maOS Admin</title><body style="font-family:system-ui,sans-serif;background:#f4f5f8;color:#1d2028;text-align:center;padding:15vh 24px">
<h1 style="font-size:24px">maOS Admin</h1><p style="color:#6b7080">La page d'admin manque. Sur le serveur :</p>
<p><code>sudo maos-server update --force</code></p></body>"""


if __name__ == "__main__":
    main()
