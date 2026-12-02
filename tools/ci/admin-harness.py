#!/usr/bin/env python3
"""A maOS server for maOS Admin's browser test (tools/ci/admin-steady.mjs).

    python3 tools/ci/admin-harness.py <data dir> <port>

Two consoles (one never seen), two games, a pack with codes, an update
available; no network (GitHub and the games database are never asked).
Prints the one-time login link, then serves until killed.
"""
import importlib.util
import io
import json
import os
import sys
import time
import zipfile
from http.server import ThreadingHTTPServer

data, port = sys.argv[1], int(sys.argv[2])
os.environ["MAOS_DATABASE"] = "file:///nonexistent"
here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("maos_server", os.path.join(here, "..", "..", "server", "maos-server.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

m.DATA = data
m.latest_cache.update(at=time.time() + 10 ** 9, version=m.VERSION + 1)
m.UPDATE_UNIT = os.path.join(data, "unit")
open(m.UPDATE_UNIT, "w").close()
os.makedirs(m.library_dir(), exist_ok=True)
for pid, name in (("tetris", "Tetris"), ("zelda", "The Legend of Zelda")):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("game.json", json.dumps({"id": pid, "name": name, "rom": pid + ".gb", "platform": "gb", "year": "1989"}))
        z.writestr(pid + ".gb", b"x")
    with open(os.path.join(m.library_dir(), pid + ".mgame"), "wb") as f:
        f.write(b.getvalue())
m.add_console("salon")
m.add_console("chambre")
m.write_atomic(os.path.join(m.console_dir("salon"), "saves", "leo", "zelda.srm"), b"x")
m.note_seen("salon", upload=True)
m.create_pack("noel", "La surprise de Noël", ["tetris.mgame"], codes=2)

m.PublicHandler.log_message = lambda *a: None       # quiet: the test prints its own lines
server = ThreadingHTTPServer(("127.0.0.1", port), m.PublicHandler)
print(m.new_admin_link("http://127.0.0.1:%d" % port), flush=True)
server.serve_forever()
