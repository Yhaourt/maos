"""Tests of maos-server.py: the consoles' API, the owner API, the web page,
the library, the checks and the alerts. Python's standard library only, like
the server; nothing reaches the internet.

    python3 -m unittest discover -s server/tests -v
"""

import datetime
import http.server
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(os.path.dirname(HERE), "maos-server.py")

# Never the internet: the libretro database and thumbnails point nowhere.
os.environ["MAOS_DATABASE"] = "file:///nonexistent/metadat"
os.environ["MAOS_THUMBNAILS"] = "file:///nonexistent/thumbnails"

spec = importlib.util.spec_from_file_location("maos_server", SERVER)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def call(method, url, body=None, headers=None):
    """(status, headers, body bytes) of an HTTP call, errors included."""
    if isinstance(body, (dict, list)):
        body = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with NO_PROXY.open(req, timeout=10) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def package(pid="tetris", name="Tetris", kind="game", rom="t.gb", extra=None, cover=False):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        info = {"id": pid, "name": name}
        if kind == "game":
            info.update({"rom": rom, "platform": "gb", "year": "1989"})
            z.writestr(rom, b"x" * 64)
        else:
            info["url"] = "https://example.org/"
        info.update(extra or {})
        z.writestr("game.json" if kind == "game" else "app.json", json.dumps(info))
        if cover:
            z.writestr("cover.png", m.maos_icon(8, False))
    return b.getvalue()


class Receiver:
    """A stand-in for a Discord webhook: keeps every POST it gets."""

    def __init__(self):
        got = self.got = []

        class H(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8")
                got.append({"title": self.headers["Title"], "priority": self.headers["Priority"],
                            "click": self.headers.get("Click"), "body": body,
                            "type": self.headers.get("Content-Type"), "agent": self.headers.get("User-Agent")})
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *a):
                pass
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = "http://127.0.0.1:%d/topic" % self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class ServerCase(unittest.TestCase):
    """A server of its own on free ports, with empty data, for each test."""

    def setUp(self):
        self.data = tempfile.mkdtemp(prefix="maos-test-")
        os.chmod(self.data, 0o700)
        m.DATA = self.data
        for cache in (m.library_cache, m.web_failures, m.seen_written, m.session_written):
            cache.clear()
        m.latest_cache.clear()
        m.latest_cache.update(at=time.time() + 3600, version=None)       # never GitHub from the tests
        m.UPDATE_UNIT = os.path.join(self.data, "no-such-unit")
        m.Handler.log_message = lambda *a: None
        self.public = ThreadingHTTPServer(("127.0.0.1", 0), m.PublicHandler)
        self.admin = ThreadingHTTPServer(("127.0.0.1", 0), m.AdminHandler)
        for s in (self.public, self.admin):
            threading.Thread(target=s.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        self.pub = "http://127.0.0.1:%d" % self.public.server_address[1]
        self.adm = "http://127.0.0.1:%d" % self.admin.server_address[1]
        os.environ["MAOS_PORT"] = str(self.public.server_address[1])
        os.environ["MAOS_ADMIN_PORT"] = str(self.admin.server_address[1])

    def tearDown(self):
        for s in (self.public, self.admin):
            s.shutdown()
            s.server_close()
        shutil.rmtree(self.data, ignore_errors=True)

    # Helpers
    def console(self, name="salon"):
        return m.add_console(name)

    def v1(self, method, path, key, body=None, headers=None):
        h = {"Authorization": "Bearer " + key}
        h.update(headers or {})
        return call(method, self.pub + "/v1/" + path, body, h)

    def put_save(self, key, path, data, mtime=1764590000000):
        return self.v1("PUT", "saves/" + path, key, data, {"X-Mtime": str(mtime)})

    def owner(self, method, path, body=None, change=True):
        h = {"X-Maos-Admin": "1"} if change else {}
        return call(method, self.adm + "/api/" + path, body, h)

    def sign_in(self, device="test"):
        link = m.new_admin_link(self.pub)
        token = link.split("login=", 1)[1]
        status, headers, _ = call("POST", self.pub + "/admin/api/login", {"token": token, "device": device})
        self.assertEqual(status, 200)
        cookie = headers["Set-Cookie"].split(";", 1)[0]
        return {"Cookie": cookie}

    def web(self, method, path, body=None, cookie=None, change=True):
        h = dict(cookie or {})
        if change:
            h["X-Maos-Admin"] = "1"
        return call(method, self.pub + "/admin/api/" + path, body, h)


# --------------------------------------------------------------- Consoles ----

class ConsolesTest(ServerCase):
    def test_key_opens_its_console_only(self):
        key = self.console("salon")
        status, _, body = self.v1("GET", "hello", key)
        self.assertEqual((status, json.loads(body)), (200, {"console": "salon"}))
        self.assertEqual(self.v1("GET", "hello", "wrong")[0], 401)
        self.assertEqual(call("GET", self.pub + "/v1/hello")[0], 401)

    def test_key_is_stored_hashed(self):
        key = self.console()
        with open(os.path.join(self.data, "consoles.json")) as f:
            text = f.read()
        self.assertNotIn(key, text)
        self.assertEqual(os.stat(os.path.join(self.data, "consoles.json")).st_mode & 0o777, 0o600)

    def test_names_and_duplicates(self):
        for bad in ("", "Salon", "a b", "../x", "-x", "x" * 40):
            with self.assertRaises(ValueError):
                m.add_console(bad)
        self.console("salon")
        with self.assertRaises(ValueError):
            m.add_console("salon")

    def test_removed_key_stops_working_saves_stay(self):
        key = self.console()
        self.put_save(key, "leo/zelda.srm", b"save")
        m.remove_console("salon")
        self.assertEqual(self.v1("GET", "hello", key)[0], 401)
        self.assertTrue(os.path.isfile(os.path.join(self.data, "consoles/salon/saves/leo/zelda.srm")))

    def test_seen_and_upload_times(self):
        key = self.console()
        self.v1("GET", "hello", key)
        seen = m.read_seen("salon")
        self.assertIn("seen", seen)
        self.assertNotIn("upload", seen)
        self.assertIsNotNone(m.iso_time(seen["seen"]))
        self.put_save(key, "leo/zelda.srm", b"save")
        self.assertIn("upload", m.read_seen("salon"))


# ------------------------------------------------------------------ Saves ----

class SavesTest(ServerCase):
    def test_put_list_get(self):
        key = self.console()
        self.assertEqual(self.put_save(key, "leo/zelda.srm", b"one", 1764590000000)[0], 200)
        _, _, body = self.v1("GET", "saves", key)
        files = json.loads(body)["files"]
        self.assertEqual(files, [{"path": "leo/zelda.srm", "size": 3, "mtime": 1764590000000}])
        self.assertEqual(self.v1("GET", "saves/leo/zelda.srm", key)[2], b"one")

    def test_replaced_copy_kept(self):
        key = self.console()
        self.put_save(key, "leo/zelda.srm", b"one")
        self.put_save(key, "leo/zelda.srm", b"two")
        with open(os.path.join(self.data, "consoles/salon/previous/leo/zelda.srm"), "rb") as f:
            self.assertEqual(f.read(), b"one")

    def test_delete_keeps_aside_and_undelete(self):
        key = self.console()
        self.put_save(key, "leo/zelda.srm", b"one")
        self.assertEqual(self.v1("DELETE", "saves/leo/zelda.srm", key)[0], 200)
        self.assertEqual(self.v1("GET", "saves/leo/zelda.srm", key)[0], 404)
        deleted = m.console_files("salon")["deleted"]
        self.assertEqual(len(deleted), 1)
        status, _, _ = self.owner("POST", "consoles/salon/undelete", {"path": deleted[0]["path"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.v1("GET", "saves/leo/zelda.srm", key)[2], b"one")
        # Back already: a second undelete of the same name is refused.
        self.v1("DELETE", "saves/leo/zelda.srm", key)
        self.put_save(key, "leo/zelda.srm", b"new")
        deleted = m.console_files("salon")["deleted"]
        self.assertEqual(self.owner("POST", "consoles/salon/undelete", {"path": deleted[0]["path"]})[0], 409)

    def test_unsafe_paths_refused(self):
        key = self.console()
        for path in ("../x/y.srm", "leo/../../consoles.json", ".hidden/a.srm", "leo/.a", "a/b/c.srm", "leo/a%2Fb"):
            self.assertIn(self.put_save(key, path, b"x")[0], (400, 404), path)
        self.assertFalse(os.path.exists(os.path.join(self.data, "x")))

    def test_mtime_required_and_size_limited(self):
        key = self.console()
        self.assertEqual(self.v1("PUT", "saves/leo/a.srm", key, b"x")[0], 400)
        status, _, _ = self.v1("PUT", "saves/leo/a.srm", key, b"x",
                               {"X-Mtime": "1", "Content-Length": str(m.MAX_SAVE + 1)})
        self.assertEqual(status, 413)

    def test_profiles(self):
        key = self.console()
        self.assertEqual(self.v1("GET", "profiles", key)[2], b"[]")
        self.assertEqual(self.v1("PUT", "profiles", key, [{"id": "leo", "name": "Léo"}])[0], 200)
        self.assertEqual(json.loads(self.v1("GET", "profiles", key)[2])[0]["name"], "Léo")
        self.assertEqual(self.v1("PUT", "profiles", key, {"not": "a list"})[0], 400)

    def test_one_console_cannot_see_another(self):
        a, b = self.console("a"), self.console("b")
        self.put_save(a, "leo/zelda.srm", b"a's")
        self.assertEqual(json.loads(self.v1("GET", "saves", b)[2])["files"], [])
        self.assertEqual(self.v1("GET", "saves/leo/zelda.srm", b)[0], 404)


# ---------------------------------------------------------------- Library ----

class LibraryTest(ServerCase):
    def test_add_list_cover_remove(self):
        key = self.console()
        self.assertEqual(self.owner("PUT", "library/tetris.mgame", package(cover=True))[0], 200)
        self.assertEqual(self.owner("PUT", "library/elon.mapp", package("elon", "Elon", "app"))[0], 200)
        items = json.loads(self.v1("GET", "library", key)[2])["items"]
        self.assertEqual(sorted(i["file"] for i in items), ["elon.mapp", "tetris.mgame"])
        tetris = next(i for i in items if i["id"] == "tetris")
        self.assertEqual((tetris["platform"], tetris["year"]), ("gb", "1989"))
        self.assertTrue(tetris["cover"] > 0)
        status, headers, body = self.v1("GET", "library/tetris.mgame/cover", key)
        self.assertEqual((status, headers["Content-Type"], body[:4]), (200, "image/png", b"\x89PNG"))
        self.assertEqual(self.v1("GET", "library/tetris.mgame", key)[2], package(cover=True))
        self.assertEqual(self.owner("DELETE", "library/tetris.mgame")[0], 200)
        self.assertEqual(self.v1("GET", "library/tetris.mgame", key)[0], 404)
        self.assertTrue(os.path.isdir(os.path.join(self.data, "library-removed")))

    def test_invalid_packages_refused(self):
        cases = {
            "tetris.mgame": b"not a zip",
            "other.mgame": package(),                             # its id is tetris
            "nogame.mgame": package("nogame", rom="missing.gb", extra={"rom": "absent.gb"}),
            "Bad Name.mgame": package(),
            "noweb.mapp": package("noweb", "No web", "app", extra={"url": "ftp://x"}),
        }
        for file, data in cases.items():
            self.assertIn(self.owner("PUT", "library/" + file.replace(" ", "%20"), data)[0], (400, 404), file)
        self.assertEqual(m.library_items(), [])

    def test_bare_game_wrapped_without_network(self):
        status, _, body = self.owner("PUT", "library/rom/Super%20Jeu.gb?name=Super%20Jeu", b"\x00" * 1024)
        self.assertEqual(status, 200, body)
        item = json.loads(body)
        self.assertEqual((item["id"], item["name"], item["platform"]), ("super-jeu", "Super Jeu", "gb"))

    def test_wrap_from_files_and_zip(self):
        d = tempfile.mkdtemp(dir=self.data)
        rom = os.path.join(d, "Mon Jeu.sfc")
        with open(rom, "wb") as f:
            f.write(b"\x01" * 512 + b"\x02" * 4096)          # a copier header: two CRCs tried
        out = os.path.join(d, "out.mgame")
        file, package, info = m.wrap_rom(rom, "Mon Jeu.sfc", log=lambda x: None, out=out)
        self.assertEqual((file, package, info["platform"]), ("mon-jeu.mgame", None, "snes"))
        self.assertEqual(m.read_package(out, file)["id"], "mon-jeu")
        with zipfile.ZipFile(out) as z:
            self.assertEqual(len(z.read("mon-jeu.sfc")), 4608)
        self.assertEqual(m.crc32_of(rom, 512), m.crc32_of(b"\x02" * 4096))
        zipped = os.path.join(d, "jeu.zip")
        with zipfile.ZipFile(zipped, "w") as z:
            z.write(rom, "Mon Jeu.sfc")
        file, _, _ = m.wrap_rom(zipped, "jeu.zip", log=lambda x: None, out=out)
        self.assertEqual(file, "mon-jeu.mgame")
        self.assertEqual(sorted(os.listdir(d)), ["Mon Jeu.sfc", "jeu.zip", "out.mgame"])   # nothing left behind

    def test_broken_file_reported(self):
        os.makedirs(os.path.join(self.data, "library"))
        with open(os.path.join(self.data, "library", "bad.mgame"), "wb") as f:
            f.write(b"junk")
        items, broken = m.library_report()
        self.assertEqual((items, [b["file"] for b in broken]), ([], ["bad.mgame"]))


# -------------------------------------------------------------- Owner API ----

class OwnerApiTest(ServerCase):
    def test_only_localhost_names(self):
        self.assertEqual(call("GET", self.adm + "/api/version", headers={"Host": "evil.example"})[0], 403)
        self.assertEqual(json.loads(call("GET", self.adm + "/api/version")[2]), {"version": m.VERSION})

    def test_changes_need_the_header(self):
        self.console()
        self.assertEqual(self.owner("DELETE", "consoles/salon", change=False)[0], 403)
        self.assertEqual(self.owner("DELETE", "consoles/salon")[0], 200)

    def test_console_list_and_files(self):
        key = self.console()
        self.put_save(key, "leo/zelda.srm", b"one")
        consoles = json.loads(self.owner("GET", "consoles", change=False)[2])
        self.assertEqual([(c["name"], c["saves"], c["linked"]) for c in consoles], [("salon", 1, True)])
        self.assertIsNotNone(consoles[0]["seen"])
        files = json.loads(self.owner("GET", "consoles/salon/files", change=False)[2])
        self.assertEqual(files["saves"][0]["path"], "leo/zelda.srm")
        status, _, body = self.owner("GET", "consoles/salon/download/saves/leo/zelda.srm", change=False)
        self.assertEqual((status, body), (200, b"one"))
        self.assertEqual(self.owner("GET", "consoles/salon/download/saves/../consoles.json", change=False)[0], 404)

    def test_add_console_returns_key_once(self):
        status, _, body = self.owner("POST", "consoles", {"name": "chambre"})
        key = json.loads(body)["key"]
        self.assertEqual(self.v1("GET", "hello", key)[0], 200)


# --------------------------------------------------------------- Web page ----

class WebPageTest(ServerCase):
    def test_off_until_the_first_link(self):
        status, _, body = call("GET", self.pub + "/admin/")
        self.assertIn("coupée".encode("utf-8"), body)
        self.assertEqual(self.web("GET", "me", change=False)[0], 404)        # the API too
        self.assertEqual(self.web("POST", "login", {"token": "x"})[0], 404)

    def test_link_signs_in_once(self):
        link = m.new_admin_link(self.pub)
        token = link.split("login=", 1)[1]
        status, headers, _ = call("POST", self.pub + "/admin/api/login", {"token": token, "device": "phone"})
        self.assertEqual(status, 200)
        cookie = headers["Set-Cookie"]
        for flag in ("HttpOnly", "Secure", "SameSite=Strict", "Path=/admin"):
            self.assertIn(flag, cookie)
        self.assertEqual(call("POST", self.pub + "/admin/api/login", {"token": token})[0], 401)
        me = json.loads(self.web("GET", "me", cookie={"Cookie": cookie.split(";")[0]}, change=False)[2])
        self.assertEqual((me["device"], me["version"]), ("phone", m.VERSION))

    def test_expired_link_refused(self):
        token = m.new_admin_link(self.pub).split("login=", 1)[1]
        web = m.read_web()
        web["links"][0]["expires"] = time.time() - 1
        m.write_web(web)
        self.assertEqual(call("POST", self.pub + "/admin/api/login", {"token": token})[0], 401)

    def test_page_icons_manifest(self):
        m.new_admin_link(self.pub)
        status, headers, body = call("GET", self.pub + "/admin/")
        self.assertEqual(status, 200)
        self.assertIn("default-src 'self'", headers["Content-Security-Policy"])
        self.assertIn(b"maOS Admin", body)
        self.assertEqual(call("GET", self.pub + "/admin")[0], 200)            # redirected to /admin/
        self.assertEqual(json.loads(call("GET", self.pub + "/admin/manifest.json")[2])["start_url"], "/admin/")
        self.assertEqual(call("GET", self.pub + "/admin/icon-192.png")[2][:4], b"\x89PNG")

    def test_admin_scripts(self):
        m.new_admin_link(self.pub)
        status, headers, body = call("GET", self.pub + "/admin/js/codes.js")
        self.assertEqual((status, headers["Content-Type"]), (200, "text/javascript; charset=utf-8"))
        self.assertIn(b"export function normalizeCode", body)
        for bad in ("/admin/js/../maos-server.py", "/admin/js/nope.js", "/admin/js/Codes.js", "/admin/js/x.py"):
            self.assertEqual(call("GET", self.pub + bad)[0], 404, bad)

    def test_api_needs_a_session(self):
        m.new_admin_link(self.pub)
        self.assertEqual(self.web("GET", "consoles", change=False)[0], 401)
        self.assertEqual(self.web("GET", "consoles", cookie={"Cookie": "maos_admin=nope"}, change=False)[0], 401)

    def test_owner_routes_through_the_page(self):
        key = self.console()
        self.put_save(key, "leo/zelda.srm", b"one")
        c = self.sign_in()
        consoles = json.loads(self.web("GET", "consoles", cookie=c, change=False)[2])
        self.assertEqual(consoles[0]["name"], "salon")
        self.assertEqual(self.web("GET", "consoles/salon/download/saves/leo/zelda.srm", cookie=c, change=False)[2], b"one")
        self.assertEqual(self.web("PUT", "library/tetris.mgame", package(), cookie=c)[0], 200)
        self.assertEqual(self.web("GET", "library", cookie=c, change=False)[0], 200)

    def test_no_console_linked_from_the_page(self):
        c = self.sign_in()
        status, _, body = self.web("POST", "consoles", {"name": "x"}, cookie=c)
        self.assertEqual(status, 403)
        self.assertNotIn("x", m.read_consoles())

    def test_changes_need_the_header(self):
        self.console()
        c = self.sign_in()
        self.assertEqual(self.web("DELETE", "consoles/salon", cookie=c, change=False)[0], 403)
        self.assertIn("salon", m.read_consoles())

    def test_sessions_revoke_logout_off(self):
        a = self.sign_in("a")
        b = self.sign_in("b")
        sessions = json.loads(self.web("GET", "sessions", cookie=a, change=False)[2])
        self.assertEqual(sorted(s["device"] for s in sessions), ["a", "b"])
        self.assertNotIn("hash", sessions[0])
        sid_b = next(s["id"] for s in sessions if s["device"] == "b")
        self.assertEqual(self.web("DELETE", "sessions/" + sid_b, cookie=a)[0], 200)
        self.assertEqual(self.web("GET", "me", cookie=b, change=False)[0], 401)
        self.assertEqual(self.web("POST", "logout", cookie=a)[0], 200)
        self.assertEqual(self.web("GET", "me", cookie=a, change=False)[0], 401)
        c = self.sign_in("c")
        web = m.read_web()
        web["enabled"] = False
        m.write_web(web)
        self.assertEqual(self.web("GET", "me", cookie=c, change=False)[0], 404)

    def test_sessions_stored_hashed(self):
        c = self.sign_in()
        token = c["Cookie"].split("=", 1)[1]
        with open(os.path.join(self.data, "admin.json")) as f:
            self.assertNotIn(token, f.read())
        self.assertEqual(os.stat(os.path.join(self.data, "admin.json")).st_mode & 0o777, 0o600)

    def test_too_many_sign_in_tries_wait(self):
        m.new_admin_link(self.pub)
        for i in range(10):
            self.assertEqual(call("POST", self.pub + "/admin/api/login", {"token": "bad%d" % i})[0], 401)
        self.assertEqual(call("POST", self.pub + "/admin/api/login", {"token": "bad"})[0], 429)
        # A signed-in device and the consoles are not blocked by it.
        token = m.new_admin_link(self.pub).split("login=", 1)[1]
        m.web_failures.clear()
        status, headers, _ = call("POST", self.pub + "/admin/api/login", {"token": token})
        c = {"Cookie": headers["Set-Cookie"].split(";")[0]}
        for i in range(10):
            call("POST", self.pub + "/admin/api/login", {"token": "bad%d" % i})
        self.assertEqual(self.web("GET", "me", cookie=c, change=False)[0], 200)
        self.assertEqual(self.v1("GET", "hello", self.console())[0], 200)

    def test_stale_cookie_cleared_not_counted(self):
        m.new_admin_link(self.pub)
        for _ in range(20):                      # a revoked phone opened again and again
            status, headers, _ = self.web("GET", "me", cookie={"Cookie": "maos_admin=old"}, change=False)
            self.assertEqual(status, 401)
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        token = m.new_admin_link(self.pub).split("login=", 1)[1]
        self.assertEqual(call("POST", self.pub + "/admin/api/login", {"token": token})[0], 200)

    def test_console_names_checked(self):
        self.put_save(self.console(), "leo/zelda.srm", b"one")          # consoles/ exists, as on a real server
        c = self.sign_in()
        os.makedirs(os.path.join(self.data, "saves", "a"), exist_ok=True)
        with open(os.path.join(self.data, "saves", "a", "b.srm"), "wb") as f:
            f.write(b"outside")
        for name in ("..", "..%2F..", "..%2Fconsoles%2Fsalon", "Salon"):
            self.assertEqual(self.web("GET", "consoles/%s/download/saves/a/b.srm" % name, cookie=c, change=False)[0], 404, name)
            self.assertEqual(self.web("GET", "consoles/%s/files" % name, cookie=c, change=False)[0], 404, name)
            self.assertEqual(self.owner("POST", "consoles/%s/undelete" % name, {"path": "20260101-000000/a/b.srm"})[0], 404, name)

    def test_check_in_french(self):
        self.console()
        c = self.sign_in()
        results = json.loads(self.web("GET", "check", cookie=c, change=False)[2])["results"]
        self.assertTrue(all(len(r["fr"]) == 2 for r in results))
        self.assertIn("Les consoles peuvent joindre le service", [r["fr"][0] for r in results])


# ---------------------------------------------------------- Packs and codes ----

def code_vectors():
    with open(os.path.join(HERE, "codes.tsv"), encoding="utf-8") as f:
        return [line.rstrip("\n").split("\t") for line in f if line.strip() and not line.startswith("#")]


class CodesTest(unittest.TestCase):
    def test_vectors(self):
        rows = code_vectors()
        self.assertGreaterEqual(len(rows), 8)
        for typed, norm, pack, stored in rows:
            self.assertEqual(m.normalize_code(typed) or "-", norm, typed)
            if norm != "-":
                self.assertEqual(m.code_hash(typed, pack, 1000), stored, typed)
                self.assertTrue(m.code_matches(typed, pack, stored))
                self.assertFalse(m.code_matches(typed, pack + "x", stored))      # another pack: another hash

    def test_made_codes(self):
        seen = set()
        for _ in range(200):
            c = m.make_code()
            self.assertRegex(c, r"^MAOS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$")
            self.assertEqual(m.normalize_code(c), c.replace("MAOS-", "").replace("-", ""))
            seen.add(c)
        self.assertEqual(len(seen), 200)

    def test_bad_hashes_never_match(self):
        for stored in ("", "pbkdf2$1000$zz", "sha256$abc", "pbkdf2$1000$" + "0" * 64):
            self.assertFalse(m.code_matches("MAOS-7KQ2-X9PF-3M8T", "p", stored))


class MakePackTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="maos-pack-")
        spec2 = importlib.util.spec_from_file_location("make_pack", os.path.join(os.path.dirname(os.path.dirname(HERE)), "tools", "make-pack.py"))
        self.mp = importlib.util.module_from_spec(spec2)
        spec2.loader.exec_module(self.mp)
        self.game = os.path.join(self.dir, "tetris.mgame")
        with open(self.game, "wb") as f:
            f.write(package())

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_locked_pack(self):
        path, codes = self.mp.make_pack("cadeau", "Un cadeau", [self.game], ["game:zelda:" + "a" * 64],
                                        codes=2, uses=3, expires="2027-01-31", show="locked", out_dir=self.dir)
        self.assertEqual(len(codes), 2)
        with zipfile.ZipFile(path) as z:
            info = json.loads(z.read("pack.json"))
            self.assertEqual(sorted(z.namelist()), ["pack.json", "tetris.mgame"])
        self.assertEqual(info["items"], [{"file": "tetris.mgame"}, {"id": "zelda", "kind": "game", "sha256": "a" * 64}])
        self.assertEqual((info["lock"]["expires"], info["lock"]["show"]), ("2027-01-31", "locked"))
        for c, entry in zip(codes, info["lock"]["codes"], strict=True):
            self.assertEqual(entry["uses"], 3)
            self.assertTrue(m.code_matches(c, "cadeau", entry["hash"]))
            with open(path, "rb") as f:
                self.assertNotIn(m.normalize_code(c).encode(), f.read())    # never the code itself

    def test_plain_bundle_and_refusals(self):
        path, codes = self.mp.make_pack("jeux-gb", "Jeux Game Boy", [self.game], out_dir=self.dir)
        with zipfile.ZipFile(path) as z:
            self.assertNotIn("lock", json.loads(z.read("pack.json")))
        self.assertEqual(codes, [])
        bad = os.path.join(self.dir, "broken.mgame")
        with open(bad, "wb") as f:
            f.write(b"junk")
        for kwargs in ({"pack_id": "Bad Id"}, {"files": [bad]}, {"files": []}, {"show": "maybe"}, {"expires": "demain"}):
            args = dict(pack_id="p", name="P", files=[self.game], out_dir=self.dir)
            args.update(kwargs)
            with self.assertRaises(ValueError, msg=kwargs):
                self.mp.make_pack(**args)


# --------------------------------------------------------- Packs on the server ----

class ServerPacksTest(ServerCase):
    def redeem(self, key, code):
        status, _, body = self.v1("POST", "redeem", key, {"code": code})
        return status, json.loads(body)

    def files_seen(self, key):
        return sorted(i["file"] for i in json.loads(self.v1("GET", "library", key)[2])["items"])

    def setUp(self):
        super().setUp()
        self.owner("PUT", "library/tetris.mgame", package())
        self.owner("PUT", "library/zelda.mgame", package("zelda", "Zelda"))

    def test_locked_pack_held_back_until_its_code(self):
        a, b = self.console("a"), self.console("b")
        codes = m.create_pack("cadeau", "Un cadeau", ["tetris.mgame"], codes=1, uses=1)
        self.assertEqual(self.files_seen(a), ["zelda.mgame"])                      # tetris left the library
        self.assertEqual(self.v1("GET", "library/tetris.mgame", a)[0], 404)       # really held back
        status, got = self.redeem(a, codes[0].lower().replace("-", " "))
        self.assertEqual((status, got["state"], got["id"]), (200, "unlocked", "cadeau"))
        self.assertEqual([i["file"] for i in got["items"]], ["tetris.mgame"])
        self.assertEqual(self.files_seen(a), ["tetris.mgame", "zelda.mgame"])
        self.assertEqual(self.v1("GET", "library/tetris.mgame", a)[2], package())
        self.assertEqual(self.files_seen(b), ["zelda.mgame"])                      # only the console that gave it
        self.assertEqual(self.redeem(a, codes[0])[0], 200)                         # the same console again: fine
        self.assertEqual(self.redeem(b, codes[0]), (409, {"error": "used"}))      # the limit is across consoles

    def test_uses_expiry_revoke_unknown(self):
        a, b, c = self.console("a"), self.console("b"), self.console("c")
        codes = m.create_pack("deux", "Deux fois", ["tetris.mgame"], codes=2, uses=2, expires="2099-12-31")
        self.assertEqual(self.redeem(a, codes[0])[0], 200)
        self.assertEqual(self.redeem(b, codes[0])[0], 200)
        self.assertEqual(self.redeem(c, codes[0])[0], 409)
        m.revoke_code("deux", 1)
        self.assertEqual(self.redeem(c, codes[1]), (404, {"error": "unknown"}))
        self.assertEqual(self.redeem(c, "MAOS-0000-0000-0000"), (404, {"error": "unknown"}))
        self.assertEqual(self.redeem(c, "hello"), (400, {"error": "format"}))
        late = m.create_pack("vieux", "Vieux", ["zelda.mgame"], codes=1, expires="2020-01-01")
        self.assertEqual(self.redeem(c, late[0]), (410, {"error": "expired"}))
        summary = m.pack_summary("deux")
        self.assertEqual(summary["codes"][0]["used_by"], ["a", "b"])
        self.assertTrue(summary["codes"][1]["revoked"])
        self.assertEqual(summary["consoles"], ["a", "b"])

    def test_wrong_codes_limited_and_key_needed(self):
        key = self.console()
        self.assertEqual(call("POST", self.pub + "/v1/redeem", {"code": "MAOS-0000-0000-0000"})[0], 401)
        for _ in range(10):
            self.redeem(key, "MAOS-0000-0000-0000")
        self.assertEqual(self.redeem(key, "MAOS-0000-0000-0000")[0], 429)

    def test_plain_pack_open_to_all_and_remove(self):
        key = self.console()
        m.create_pack("bundle", "Pack libre", ["tetris.mgame"])                  # no codes: no lock
        self.assertEqual(self.files_seen(key), ["tetris.mgame", "zelda.mgame"])
        m.remove_pack("bundle")
        self.assertEqual(sorted(os.listdir(m.library_dir())), ["tetris.mgame", "zelda.mgame"])
        self.assertEqual(m.pack_ids(), [])

    def test_owner_api_and_web_page(self):
        status, _, body = self.owner("POST", "packs", {"id": "noel", "name": "Noël", "files": ["zelda.mgame"], "codes": 2})
        made = json.loads(body)
        self.assertEqual((status, len(made["codes"]), made["pack"]["locked"]), (200, 2, True))
        self.assertEqual(len(made["qr"]), 2)
        listed = json.loads(self.owner("GET", "packs", change=False)[2])
        self.assertEqual([p["id"] for p in listed], ["noel"])
        self.assertNotIn("hash", json.dumps(listed))                              # never the hashes either
        self.assertEqual(json.loads(self.owner("POST", "packs/noel/codes", {"count": 1})[2])["pack"]["codes"][2]["index"], 2)
        self.assertEqual(self.owner("POST", "packs/noel/revoke", {"index": 0})[0], 200)
        self.assertEqual(self.owner("POST", "packs", {"id": "x", "name": "X", "files": ["absent.mgame"], "codes": 1})[0], 400)
        c = self.sign_in()
        self.assertEqual(self.web("GET", "packs", cookie=c, change=False)[0], 200)
        self.assertEqual(self.web("DELETE", "packs/noel", cookie=c)[0], 200)
        self.assertIn("zelda.mgame", os.listdir(m.library_dir()))
        self.assertEqual(self.owner("GET", "library/tetris.mgame", change=False)[0], 200)   # the owner sees everything

    def test_whole_mpack_from_make_pack(self):
        spec2 = importlib.util.spec_from_file_location("make_pack", os.path.join(os.path.dirname(os.path.dirname(HERE)), "tools", "make-pack.py"))
        mp = importlib.util.module_from_spec(spec2)
        spec2.loader.exec_module(mp)
        d = tempfile.mkdtemp(dir=self.data)
        game = os.path.join(d, "mario.mgame")
        with open(game, "wb") as f:
            f.write(package("mario", "Mario"))
        path, codes = mp.make_pack("mario-pack", "Mario", [game], codes=1, out_dir=d)
        with open(path, "rb") as f:
            status, _, body = self.owner("PUT", "library/mario-pack.mpack", f.read())
        self.assertEqual(status, 200, body)
        key = self.console()
        self.assertNotIn("mario.mgame", self.files_seen(key))
        self.assertEqual(self.redeem(key, codes[0])[0], 200)
        self.assertIn("mario.mgame", self.files_seen(key))
        self.assertEqual(self.owner("PUT", "library/bad.mpack", b"junk")[0], 400)

    def test_cli(self):
        env = dict(os.environ, MAOS_DATA=self.data)
        run = lambda *a: subprocess.run([sys.executable, SERVER] + list(a), env=env, capture_output=True, text=True)
        r = run("pack", "create", "cli", "tetris.mgame", "--name", "En ligne de commande", "--codes", "1")
        self.assertEqual(r.returncode, 0, r.stderr)
        code = [l.strip() for l in r.stdout.splitlines() if l.strip().startswith("MAOS-")][0]
        self.assertTrue(m.code_matches(code, "cli", m.pack_info("cli")["lock"]["codes"][0]["hash"]))
        self.assertIn("code 0: 0/1", run("pack", "list").stdout)
        self.assertEqual(run("pack", "remove", "cli").returncode, 0)


# ----------------------------------------------------------------- Update ----

class UpdateTest(ServerCase):
    def test_state_and_request(self):
        c = self.sign_in()
        m.latest_cache.update(version=m.VERSION + 1)
        u = json.loads(self.web("GET", "update", cookie=c, change=False)[2])
        self.assertEqual((u["version"], u["latest"], u["possible"], u["pending"]), (m.VERSION, m.VERSION + 1, False, False))
        self.assertEqual(self.web("POST", "update", cookie=c)[0], 409)          # not set up: says how
        m.UPDATE_UNIT = os.path.join(self.data, "unit")
        open(m.UPDATE_UNIT, "w").close()
        self.assertEqual(self.web("POST", "update", cookie=c, change=False)[0], 403)   # the header, as any change
        self.assertEqual(self.web("POST", "update", cookie=c)[0], 202)
        self.assertTrue(os.path.exists(os.path.join(self.data, "update-request")))
        self.assertTrue(json.loads(self.web("GET", "update", cookie=c, change=False)[2])["pending"])

    def test_fresh_asks_github_again(self):
        asked = []

        def fake(req, timeout):
            asked.append(req.full_url)
            return io.BytesIO(b"#!/usr/bin/env python3\nVERSION = %d\n" % (m.VERSION + 1))
        real = m.urllib.request.urlopen
        m.urllib.request.urlopen = fake
        try:
            m.latest_cache.update(at=time.time() - 60, version=m.VERSION)       # a minute old
            self.assertEqual(m.latest_version(), m.VERSION)                    # cached for 10 minutes
            c = self.sign_in()
            u = json.loads(self.web("GET", "update?fresh=1", cookie=c, change=False)[2])
            self.assertEqual(u["latest"], m.VERSION + 1)                       # asked again
            self.assertEqual(len(asked), 1)
            self.assertEqual(m.latest_version(fresh=True), m.VERSION + 1)      # not again within 30 s
            self.assertEqual(len(asked), 1)
        finally:
            m.urllib.request.urlopen = real

    def test_last_update_and_its_log(self):
        with open(os.path.join(self.data, "update.json"), "w") as f:
            json.dump({"at": "2026-12-02T10:00:00+00:00", "code": 1}, f)
        with open(os.path.join(self.data, "update.log"), "w") as f:
            f.write("".join("line %d\n" % i for i in range(50)))
        last = m.update_state()["last"]
        self.assertEqual(last["code"], 1)
        self.assertTrue(last["log"].startswith("line 20") and last["log"].endswith("line 49\n"))

    def test_check_says_a_newer_version(self):
        m.latest_cache.update(version=m.VERSION + 2)
        r = [x for x in m.run_checks() if x["key"] == "update"]
        self.assertEqual(r[0]["level"], "OK")
        self.assertIn(str(m.VERSION + 2), r[0]["fr"][0])

    def test_source_file(self):
        self.assertEqual(m.update_source(), m.update_source())               # defaults or the real file, never an error


# ---------------------------------------------------------------- Pairing ----

class PairingTest(ServerCase):
    def pair(self, code):
        return call("POST", self.pub + "/v1/pair", {"code": code})

    def test_code_gives_a_key_once(self):
        pid, code = m.new_pairing("salon")
        self.assertEqual(m.pairing_state(pid), ("waiting", None))
        status, _, body = self.pair(code)
        self.assertEqual(status, 200)
        got = json.loads(body)
        self.assertEqual(got["console"], "salon")
        self.assertEqual(self.v1("GET", "hello", got["key"])[0], 200)
        self.assertEqual(m.pairing_state(pid), ("done", "salon"))
        self.assertEqual(self.pair(code)[0], 401)                        # once
        with open(m.pair_file()) as f:
            self.assertNotIn(code, f.read())

    def test_known_name_gets_a_new_key_saves_stay(self):
        old = self.console("salon")
        self.put_save(old, "leo/zelda.srm", b"one")
        _, code = m.new_pairing("salon")
        new = json.loads(self.pair(code)[2])["key"]
        self.assertEqual(self.v1("GET", "hello", old)[0], 401)
        self.assertEqual(self.v1("GET", "saves/leo/zelda.srm", new)[2], b"one")

    PHONE = "0123456789abcdef0123456789abcdef"

    def test_same_phone_gets_its_console_back(self):
        old = self.console("salon")
        self.put_save(old, "leo/zelda.srm", b"one")
        self.v1("GET", "hello", old, headers={"X-Maos-Device": self.PHONE})      # the phone, noted
        m.remove_console("salon")                                               # its key removed
        pid, code = m.new_pairing("redmi")                                      # added again, other name
        got = json.loads(call("POST", self.pub + "/v1/pair", {"code": code, "device": self.PHONE})[2])
        self.assertEqual(got["console"], "salon")
        self.assertEqual(self.v1("GET", "saves/leo/zelda.srm", got["key"])[2], b"one")
        self.assertNotIn("redmi", m.read_consoles())
        self.assertEqual(m.pairing_state(pid), ("done", "salon"))

    def test_new_phone_gets_the_code_name(self):
        self.v1("GET", "hello", self.console("salon"), headers={"X-Maos-Device": self.PHONE})
        _, code = m.new_pairing("chambre")
        got = json.loads(call("POST", self.pub + "/v1/pair", {"code": code, "device": "fedcba9876543210"})[2])
        self.assertEqual(got["console"], "chambre")
        self.assertEqual(m.read_device("chambre"), "fedcba9876543210")

    def test_bad_phone_id_ignored(self):
        key = self.console("salon")
        self.v1("GET", "hello", key, headers={"X-Maos-Device": "../../etc"})
        self.assertEqual(m.read_device("salon"), "")
        self.assertIsNone(m.console_of_device("../../etc"))

    def test_expired_and_bad_codes(self):
        pid, code = m.new_pairing("salon")
        pairs = m.read_pairings()
        pairs[0]["expires"] = time.time() - 1
        m.write_pairings(pairs)
        self.assertEqual(self.pair(code)[0], 401)
        self.assertEqual(m.pairing_state(pid), ("expired", None))
        with self.assertRaises(ValueError):
            m.new_pairing("../x")
        self.assertEqual(call("POST", self.pub + "/v1/pair", b"not json")[0], 401)

    def test_tries_limited(self):
        for i in range(10):
            self.pair("bad%d" % i)
        _, code = m.new_pairing("salon")
        self.assertEqual(self.pair(code)[0], 429)

    def test_from_the_web_page(self):
        c = self.sign_in()
        status, _, body = self.web("POST", "pair", {"name": "chambre"}, cookie=c)
        self.assertEqual(status, 200, body)
        r = json.loads(body)
        self.assertTrue(r["url"].startswith(self.pub + "/pair#"))
        if shutil.which("qrencode"):
            self.assertIn("<svg", r["svg"])
        self.assertEqual(json.loads(self.web("GET", "pair/" + r["id"], cookie=c, change=False)[2])["state"], "waiting")
        self.pair(r["url"].split("#", 1)[1])
        self.assertEqual(json.loads(self.web("GET", "pair/" + r["id"], cookie=c, change=False)[2])["state"], "done")
        self.assertEqual(self.web("POST", "pair", {"name": "Bad Name"}, cookie=c)[0], 400)
        self.assertEqual(call("GET", self.pub + "/pair")[0], 200)          # a phone that opened the link


# ------------------------------------------------------------- HTTP bytes ----

class ConnectionTest(ServerCase):
    """What goes over one connection: a body never read must not become the next request."""

    def raw(self, data, wait=1.0):
        import socket
        port = self.public.server_address[1]
        with socket.create_connection(("127.0.0.1", port), timeout=3) as sock:
            sock.sendall(data)
            got, end = b"", time.time() + wait
            sock.settimeout(0.3)
            while time.time() < end:
                try:
                    chunk = sock.recv(65536)
                except socket.timeout:
                    continue
                if not chunk:
                    break
                got += chunk
        return got

    def test_unread_body_not_read_as_a_request(self):
        m.new_admin_link(self.pub)
        smuggled = b"GET /admin/manifest.json HTTP/1.1\r\nHost: x\r\n\r\n"
        for method, path in ((b"GET", b"/admin/"), (b"POST", b"/v1/hello"), (b"DELETE", b"/admin/api/x"),
                             (b"GET", b"/v1/hello")):
            req = (method + b" " + path + b" HTTP/1.1\r\nHost: x\r\nContent-Length: %d\r\n\r\n" % len(smuggled)) + smuggled
            got = self.raw(req)
            self.assertEqual(got.count(b"HTTP/1.1 "), 1, (method, path, got[:300]))

    def test_chunked_refused(self):
        got = self.raw(b"PUT /v1/profiles HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n"
                       b"2\r\n[]\r\n0\r\n\r\nGET /v1/hello HTTP/1.1\r\nHost: x\r\n\r\n")
        self.assertTrue(got.startswith(b"HTTP/1.1 411") or got.startswith(b"HTTP/1.0 411"), got[:100])
        self.assertEqual(got.count(b"HTTP/1."), 1)

    def test_keep_alive_without_body(self):
        key = self.console()
        req = b"GET /v1/hello HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer " + key.encode() + b"\r\n\r\n"
        self.assertEqual(self.raw(req * 2).count(b"HTTP/1.1 200"), 2)

    def test_head_sends_no_body(self):
        key = self.console()
        self.owner("PUT", "library/tetris.mgame", package())
        got = self.raw(b"HEAD /v1/library/tetris.mgame HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer "
                       + key.encode() + b"\r\n\r\n")
        self.assertTrue(got.startswith(b"HTTP/1.1 200"))
        self.assertTrue(got.endswith(b"\r\n\r\n"), got[-60:])


# ------------------------------------------------------- Checks and alerts ----

class ChecksTest(ServerCase):
    def levels(self):
        return {r["key"]: r["level"] for r in m.run_checks()}

    def test_running_server_is_fine(self):
        results = m.run_checks()
        self.assertFalse([r for r in results if r["level"] == "FAIL"], results)
        self.assertEqual(m.check_summary(results), "All good.")

    def test_silent_console_warned(self):
        self.console()
        old = (datetime.datetime.now().astimezone() - datetime.timedelta(days=9)).isoformat(timespec="seconds")
        os.makedirs(m.console_dir("salon"), exist_ok=True)
        with open(m.seen_file("salon"), "w") as f:
            json.dump({"seen": old, "upload": old}, f)
        self.assertEqual(self.levels().get("silent salon"), "WARN")

    def test_never_backed_up_warned(self):
        self.console()
        self.assertIn("console salon never backed up", self.levels())

    def test_down_server_fails(self):
        os.environ["MAOS_PORT"] = "1"
        os.environ["MAOS_ADMIN_PORT"] = "2"
        levels = [r["level"] for r in m.run_checks()]
        self.assertGreaterEqual(levels.count("FAIL"), 2)


class AlertsTest(ServerCase):
    """Alerts to a Discord webhook: the stand-in receiver counts as Discord."""

    def setUp(self):
        super().setUp()
        self.discord = Receiver()
        self.real = m.DISCORD
        m.DISCORD = re.compile("^" + re.escape(self.discord.url) + "$")
        m.write_atomic(m.notify_file(), json.dumps({"url": self.discord.url}).encode("utf-8"))

    def tearDown(self):
        m.DISCORD = self.real
        self.discord.close()
        super().tearDown()

    def result(self, key, level, what):
        return {"key": key, "level": level, "what": what, "hint": "", "fr": [what + " (fr)", "conseil"]}

    def embeds(self):
        return [json.loads(g["body"])["embeds"][0] for g in self.discord.got]

    def test_only_on_change(self):
        ok = [self.result("disk", "OK", "disk")]
        m.notify_changes(ok)
        self.assertEqual(self.discord.got, [])                              # first run, nothing wrong
        bad = [self.result("https", "FAIL", "https down")]
        m.notify_changes(bad)
        m.notify_changes(bad)                                              # same: nothing new
        self.assertEqual(len(self.discord.got), 1)
        m.notify_changes(ok)
        self.assertEqual(len(self.discord.got), 2)
        self.assertIn("Réglé : https down (fr)", self.embeds()[1]["description"])

    def test_retried_when_not_sent(self):
        self.discord.close()
        bad = [self.result("https", "FAIL", "https down")]
        m.notify_changes(bad)                                              # receiver gone: kept for later
        self.assertFalse(os.path.exists(os.path.join(self.data, "check-state.json")))

    def test_an_old_ntfy_topic_is_said(self):
        m.write_atomic(m.notify_file(), json.dumps({"url": "https://ntfy.sh/maos-0123"}).encode("utf-8"))
        self.assertIsNone(m.notify_url())
        self.assertIn("alerts", {r["key"] for r in m.run_checks() if r["level"] == "WARN"})

    def test_real_webhook_addresses(self):
        for ok in ("https://discord.com/api/webhooks/123/abc-DEF_9", "https://discordapp.com/api/webhooks/1/x",
                   "https://canary.discord.com/api/webhooks/1/x"):
            self.assertTrue(self.real.match(ok), ok)
        for bad in ("https://ntfy.sh/maos-x", "http://discord.com/api/webhooks/1/x", "https://discord.com.evil.org/api/webhooks/1/x",
                    "https://discord.com/api/webhooks/x/y"):
            self.assertFalse(self.real.match(bad), bad)

    def test_a_problem_then_fixed(self):
        m.new_admin_link("https://saves.example.org")
        bad = [{"key": "https", "level": "FAIL", "what": "https down", "hint": "", "fr": ["https en panne", "conseil"]}]
        m.notify_changes(bad)
        m.notify_changes([])
        first, second = (json.loads(g["body"]) for g in self.discord.got)
        self.assertEqual(self.discord.got[0]["type"], "application/json")
        self.assertTrue(self.discord.got[0]["agent"].startswith("DiscordBot ("))      # Discord turns away Python's own
        e = first["embeds"][0]
        self.assertEqual(e["title"], "Serveur maOS : 1 problème")
        self.assertIn("Problème : https en panne", e["description"])
        self.assertEqual(e["color"], 0xEF5A5A)
        self.assertEqual(e["url"], "https://saves.example.org/admin/")
        self.assertEqual(first["allowed_mentions"], {"parse": []})                   # never pings anyone
        self.assertEqual(second["embeds"][0]["color"], 0x34C27A)
        self.assertIn("Réglé : https en panne", second["embeds"][0]["description"])

    def test_the_page_sets_it_and_never_sees_it(self):
        c = self.sign_in()
        os.remove(m.notify_file())
        self.assertEqual(self.web("POST", "alerts", {"action": "discord", "url": "https://example.org/hook"}, cookie=c)[0], 400)
        code, _, body = self.web("POST", "alerts", {"action": "discord", "url": self.discord.url}, cookie=c)
        self.assertEqual(code, 200, body)
        self.assertEqual(json.loads(self.discord.got[0]["body"])["embeds"][0]["title"], "Serveur maOS : alertes activées")
        got = json.loads(self.web("GET", "alerts", cookie=c, change=False)[2])
        self.assertEqual(got, {"discord": True})                                    # the webhook is a secret
        self.assertEqual(self.web("POST", "alerts", {"action": "test"}, cookie=c)[0], 200)

    def test_a_wrong_webhook_is_said_at_once(self):
        c = self.sign_in()
        self.discord.close()
        self.assertEqual(self.web("POST", "alerts", {"action": "discord", "url": self.discord.url}, cookie=c)[0], 502)
        self.assertFalse(os.path.exists(m.notify_file()))


# -------------------------------------------------------------------- CLI ----

class CliTest(unittest.TestCase):
    def run_cli(self, *args):
        env = dict(os.environ, MAOS_DATA=self.data, MAOS_PORT="1", MAOS_ADMIN_PORT="2")
        return subprocess.run([sys.executable, SERVER] + list(args), env=env, capture_output=True, text=True)

    def setUp(self):
        self.data = tempfile.mkdtemp(prefix="maos-cli-")

    def tearDown(self):
        shutil.rmtree(self.data, ignore_errors=True)

    def test_add_list_remove(self):
        r = self.run_cli("add", "salon")
        self.assertEqual(r.returncode, 0)
        key = r.stdout.strip().splitlines()[-1]
        self.assertGreater(len(key), 30)
        self.assertIn("salon", self.run_cli("list").stdout)
        self.assertNotEqual(self.run_cli("add", "salon").returncode, 0)
        self.assertEqual(self.run_cli("remove", "salon").returncode, 0)

    def test_status_json_and_check_exit_code(self):
        self.run_cli("add", "salon")
        status = json.loads(self.run_cli("status", "--json").stdout)
        self.assertEqual([c["name"] for c in status["consoles"]], ["salon"])
        self.assertEqual(self.run_cli("check").returncode, 1)               # nothing listens on ports 1 and 2

    def test_library_add_from_stdin(self):
        r = subprocess.run([sys.executable, SERVER, "library", "add", "-", "--filename", "Petit Jeu.gb"],
                           input=b"\x00" * 2048, capture_output=True,
                           env=dict(os.environ, MAOS_DATA=self.data))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(os.listdir(os.path.join(self.data, "library"))), ["petit-jeu.mgame"])

    def test_pair(self):
        r = self.run_cli("pair", "salon", "--url", "https://saves.example.org")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("https://saves.example.org/pair#", r.stdout)
        self.assertNotEqual(self.run_cli("pair", "Bad Name", "--url", "https://x.org").returncode, 0)

    def test_admin_link_needs_an_address(self):
        self.assertNotEqual(self.run_cli("admin-link").returncode, 0)
        r = self.run_cli("admin-link", "--url", "https://saves.example.org")
        self.assertIn("https://saves.example.org/admin/#login=", r.stdout)
        self.assertIn("on", self.run_cli("admin-web").stdout)
        self.run_cli("admin-web", "off")
        self.assertIn("off", self.run_cli("admin-web").stdout)


if __name__ == "__main__":
    unittest.main()
