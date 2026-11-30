#!/usr/bin/env python3
"""maOS server: one household's consoles keep their game saves here,
and find the family's games and apps (the Bibliothèque's "Sur le serveur").

Optional (maOS works without it). Each console is linked by cable from a PC
with its own key (tools/link-server.ps1); the server only answers the
consoles it knows. Python 3 standard library only; it listens on localhost
and a web server in front (Caddy, see server/README.md) gives it HTTPS.

    maos-server.py add <console>     new console: prints its key (shown once)
    maos-server.py remove <console>  the console's key stops working (its saves stay)
    maos-server.py list              known consoles
    maos-server.py serve [--host 127.0.0.1] [--port 8787] [--admin-port 8788]

The owner's API (--admin-port, this machine only) is used by the PC app
"maOS Serveur" (tools/server-app), through SSH.

Data (MAOS_DATA, default /var/lib/maos-server):
    consoles.json                    {"<console>": {"key": sha256 of the key, "added": ...}}
    consoles/<console>/saves/<profile>/<file>
    consoles/<console>/previous/...  the copy each upload replaced
    consoles/<console>/deleted/...   saves deleted on the console
    consoles/<console>/profiles.json the console's profiles (names, colours)
    library/<id>.mgame, <id>.mapp     the family's games and apps (docs/PACKAGES.md), for every console

API, every call with "Authorization: Bearer <key>":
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
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

VERSION = 3                        # the PC app offers an update when its copy is newer
DATA = os.environ.get("MAOS_DATA", "/var/lib/maos-server")
MAX_SAVE = 32 * 1024 * 1024        # a save state is a few MB at most
MAX_PROFILES = 256 * 1024
MAX_PACKAGE = 128 * 1024 * 1024    # a Mega Drive game is 4 MB; room for apps with pictures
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


def stamp():
    return datetime.datetime.now().strftime("%Y%m%d-%H%M%S")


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
        raise ValueError("not a maOS package (zip with %s)" % ("game.json" if kind == "game" else "app.json"))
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


# ------------------------------------------------------------------- HTTP ----

class Handler(BaseHTTPRequestHandler):
    server_version = "maos-server"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):   # one line per call, no key in it
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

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
        with open(path, "rb") as fh:
            shutil.copyfileobj(fh, self.wfile, 1024 * 1024)

    def library_get(self, parts):
        """GET library, library/<file>, library/<file>/cover; False when not one of them."""
        if parts == ["library"]:
            self.reply(200, {"items": library_items()})
            return True
        if len(parts) in (2, 3) and parts[0] == "library":
            path = library_file(parts[1])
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
        if self.library_get(parts):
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
# this machine (never through Caddy): the PC app "maOS Serveur"
# (tools/server-app) reaches it by an SSH tunnel, so SSH is its only lock. A
# web page open on that PC cannot use the tunnel: only a 127.0.0.1 or
# localhost address is accepted (no DNS rebinding) and every change needs a
# header that a cross-site form cannot send.


def file_info(path, rel):
    st = os.stat(path)
    return {"path": rel, "size": st.st_size, "mtime": st.st_mtime_ns // 1_000_000}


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
        if name not in read_consoles() and not os.path.isdir(console_dir(name)):
            self.fail(404, "no such console")
            return None
        return name

    def area_file(self, name, area, rel):
        """A file of a console's saves/, previous/ or deleted/, or None."""
        bits = rel.split("/")
        if area not in ("saves", "previous", "deleted") or len(bits) != (3 if area == "deleted" else 2):
            return None
        if area == "deleted" and not re.match(r"^\d{8}-\d{6}$", bits[0]):
            return None
        if not all(safe(b) for b in bits):
            return None
        f = os.path.join(console_dir(name), area, *bits)
        return f if os.path.isfile(f) else None

    def do_GET(self):
        if not self.allowed(False):
            return
        p = self.parts()
        if p == ["api", "version"]:
            return self.reply(200, {"version": VERSION})
        if p[:1] == ["api"] and self.library_get(p[1:]):
            return
        if p == ["api", "consoles"]:
            known = read_consoles()
            names = set(known)
            croot = os.path.join(DATA, "consoles")
            if os.path.isdir(croot):
                names |= {n for n in os.listdir(croot) if CONSOLE.match(n)}
            out = []
            for n in sorted(names):
                files = console_files(n)["saves"]
                out.append({"name": n, "linked": n in known, "added": known.get(n, {}).get("added"),
                            "saves": len(files), "size": sum(f["size"] for f in files),
                            "last": max([f["mtime"] for f in files] or [0])})
            return self.reply(200, out)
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
        # Put a deleted save back: a console that lacks it gets it with "Récupérer".
        if len(p) == 4 and p[:2] == ["api", "consoles"] and p[3] == "undelete":
            f = self.console(p[2]) and self.area_file(p[2], "deleted", args.get("path", ""))
            if not f:
                return self.fail(404, "no such file")
            _, profile, name = args["path"].split("/")
            dest = os.path.join(console_dir(p[2]), "saves", profile, name)
            with lock:
                if os.path.exists(dest):
                    return self.fail(409, "a save with this name is already there")
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                os.replace(f, dest)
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
        # A package leaves the library (kept aside in library-removed/).
        if len(p) == 3 and p[:2] == ["api", "library"]:
            path = library_file(p[2])
            if not path:
                return self.fail(404, "no such package")
            gone = os.path.join(DATA, "library-removed", stamp(), p[2])
            os.makedirs(os.path.dirname(gone), exist_ok=True)
            os.replace(path, gone)
            return self.reply(200, {"ok": True})
        self.fail(404, "not found")

    # A package joins the library (or replaces the one of the same name): PUT
    # /api/library/<id>.mgame|.mapp, body the package. Checked before it is kept.
    def do_PUT(self):
        if not self.allowed(True):
            return
        p = self.parts()
        if len(p) != 3 or p[:2] != ["api", "library"] or not PACKAGE.match(p[2]):
            self.close_connection = True
            return self.fail(404, "a package: <id>.mgame or <id>.mapp")
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            n = -1
        if n <= 0 or n > MAX_PACKAGE:
            self.close_connection = True
            return self.fail(413, "too big (128 MB at most) or empty")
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
            item = read_package(tmp, p[2])
            os.replace(tmp, os.path.join(library_dir(), p[2]))
            item["size"] = n
            return self.reply(200, item)
        except ValueError as e:
            return self.fail(400, str(e))
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)


# -------------------------------------------------------------------- CLI ----

def cmd_add(args):
    try:
        key = add_console(args.console)
    except ValueError as e:
        sys.exit(str(e))
    print("Console %s added. Its key (shown once, give it to tools/link-server.ps1):" % args.console)
    print(key)


def cmd_remove(args):
    try:
        remove_console(args.console)
    except ValueError as e:
        sys.exit(str(e))
    print("Console %s removed: its key no longer works. Its saves stay in %s."
          % (args.console, console_dir(args.console)))


def cmd_list(args):
    consoles = read_consoles()
    if not consoles:
        print("No console yet: maos-server.py add <name>")
    for name, c in sorted(consoles.items()):
        print("%-24s added %s" % (name, c.get("added", "?")))


def cmd_serve(args):
    os.makedirs(DATA, exist_ok=True)
    if args.admin_port:
        admin = ThreadingHTTPServer(("127.0.0.1", args.admin_port), AdminHandler)
        threading.Thread(target=admin.serve_forever, daemon=True).start()
        print("Admin page on http://127.0.0.1:%d (this machine only)" % args.admin_port, flush=True)
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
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
    sub.add_parser("list", help="known consoles").set_defaults(fn=cmd_list)
    s = sub.add_parser("serve", help="answer the consoles")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8787)
    s.add_argument("--admin-port", type=int, default=0, help="the owner's page, on 127.0.0.1 only (0: none)")
    s.set_defaults(fn=cmd_serve)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
