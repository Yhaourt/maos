#!/usr/bin/env python3
"""maOS server: one household's consoles keep their game saves here.

Optional (maOS works without it). Each console is linked by cable from a PC
with its own key (tools/link-server.ps1); the server only answers the
consoles it knows. Python 3 standard library only; it listens on localhost
and a web server in front (Caddy, see server/README.md) gives it HTTPS.

    maos-server.py add <console>     new console: prints its key (shown once)
    maos-server.py remove <console>  the console's key stops working (its saves stay)
    maos-server.py list              known consoles
    maos-server.py serve [--host 127.0.0.1] [--port 8787]

Data (MAOS_DATA, default /var/lib/maos-server):
    consoles.json                    {"<console>": {"key": sha256 of the key, "added": ...}}
    consoles/<console>/saves/<profile>/<file>
    consoles/<console>/previous/...  the copy each upload replaced
    consoles/<console>/deleted/...   saves deleted on the console
    consoles/<console>/profiles.json the console's profiles (names, colours)

API, every call with "Authorization: Bearer <key>":
    GET    /v1/hello                       {"console": name}
    GET    /v1/saves                       {"files": [{"path", "size", "mtime"}]}
    GET    /v1/saves/<profile>/<file>      the file
    PUT    /v1/saves/<profile>/<file>      body: the file; header X-Mtime: ms
    DELETE /v1/saves/<profile>/<file>      moved to deleted/
    GET    /v1/profiles                    the profiles JSON ([] if none)
    PUT    /v1/profiles                    body: the profiles JSON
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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

DATA = os.environ.get("MAOS_DATA", "/var/lib/maos-server")
MAX_SAVE = 32 * 1024 * 1024        # a save state is a few MB at most
MAX_PROFILES = 256 * 1024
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


# -------------------------------------------------------------------- CLI ----

def cmd_add(args):
    if not CONSOLE.match(args.console):
        sys.exit("A console name: lowercase letters, digits and -, like salon or console-lea.")
    with lock:
        consoles = read_consoles()
        if args.console in consoles:
            sys.exit("%s is already known (remove it first for a new key)." % args.console)
        key = secrets.token_urlsafe(32)
        consoles[args.console] = {"key": key_hash(key),
                                  "added": datetime.datetime.now().isoformat(timespec="seconds")}
        write_consoles(consoles)
    print("Console %s added. Its key (shown once, give it to tools/link-server.ps1):" % args.console)
    print(key)


def cmd_remove(args):
    with lock:
        consoles = read_consoles()
        if consoles.pop(args.console, None) is None:
            sys.exit("No console named %s." % args.console)
        write_consoles(consoles)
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
    s.set_defaults(fn=cmd_serve)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
