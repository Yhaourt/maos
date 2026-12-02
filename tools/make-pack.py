#!/usr/bin/env python3
"""make-pack.py: makes a pack (.mpack, docs/MPACK.md): games and apps given
together, maybe behind codes. Until maOS Admin does it in the browser.

    python3 tools/make-pack.py --id anniversaire-leo --name "Pour l'anniversaire de Léo" \\
        packages/tetris.mgame packages/zelda.mgame --codes 1 [--uses 1] [--expires 2027-01-31]
        [--show hidden|locked] [--cover cover.png] [--ref game:mario:<sha256>] [--out packages/]

The codes are printed once (with their QR code when qrencode is installed);
only their hashes go in the pack. Without --codes, a plain bundle (no lock).
Then, the console plugged in:

    adb push packages/anniversaire-leo.mpack /sdcard/Android/data/com.maos.launcher/files/packs/

Python's standard library only. The code rules are the server's
(server/maos-server.py, "Packs and codes").
"""

import argparse
import datetime
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("maos_server", os.path.join(ROOT, "server", "maos-server.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

ITEM = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}\.(mgame|mapp)$")


def make_pack(pack_id, name, files, refs=(), codes=0, uses=1, expires=None, show="hidden", cover=None, out_dir="."):
    """Writes <out_dir>/<pack_id>.mpack; returns (its path, the codes made)."""
    if not re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", pack_id or ""):
        raise ValueError("--id: lowercase letters, digits and dashes")
    if not name:
        raise ValueError("--name: the pack's name, as the Boutique shows it")
    if not files and not refs:
        raise ValueError("a pack gives at least one game or app")
    if show not in ("hidden", "locked"):
        raise ValueError("--show: hidden or locked")
    if expires:
        datetime.date.fromisoformat(expires)              # a real day, or ValueError
    items = []
    for f in files:
        base = os.path.basename(f)
        if not ITEM.match(base):
            raise ValueError("%s: a package named <id>.mgame or <id>.mapp" % base)
        server.read_package(f, base)                      # a valid package, or ValueError
        items.append({"file": base})
    for r in refs:
        m = re.match(r"^(game|app):([a-z0-9][a-z0-9-]{0,63}):([0-9a-f]{64})$", r)
        if not m:
            raise ValueError("--ref: game|app:<id>:<sha256>")
        items.append({"id": m.group(2), "kind": m.group(1), "sha256": m.group(3)})
    info = {"format": 1, "id": pack_id, "name": name, "items": items}
    made = [server.make_code() for _ in range(codes)]
    if made:
        lock = {"codes": [{"hash": server.code_hash(c, pack_id), "uses": uses} for c in made], "show": show}
        if expires:
            lock["expires"] = expires
        info["lock"] = lock
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, pack_id + ".mpack")
    tmp = path + ".part"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:   # packages are zips already
        z.writestr("pack.json", json.dumps(info, ensure_ascii=False, indent=2))
        for f in files:
            z.write(f, os.path.basename(f))
        if cover:
            z.write(cover, "cover.png")
    os.replace(tmp, path)
    return path, made


def main():
    p = argparse.ArgumentParser(description="Make a maOS pack (.mpack): games and apps, maybe behind codes.")
    p.add_argument("files", nargs="*", help=".mgame / .mapp packages to put in the pack")
    p.add_argument("--id", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--ref", action="append", default=[], help="a package not carried: game|app:<id>:<sha256>")
    p.add_argument("--codes", type=int, default=0, help="how many codes (0: no lock)")
    p.add_argument("--uses", type=int, default=1, help="activations allowed per code (per console without a server)")
    p.add_argument("--expires", help="last day a code is taken, YYYY-MM-DD")
    p.add_argument("--show", default="hidden", help="hidden (until the code) or locked (shown with a padlock)")
    p.add_argument("--cover", help="the pack's picture (PNG)")
    p.add_argument("--out", default="packages", help="folder for the .mpack (default: packages/)")
    a = p.parse_args()
    try:
        path, codes = make_pack(a.id, a.name, a.files, a.ref, a.codes, a.uses, a.expires, a.show, a.cover, a.out)
    except (OSError, ValueError) as e:
        sys.exit(str(e))
    print("Made %s (%d KB)." % (path, os.path.getsize(path) // 1024))
    for c in codes:
        print()
        if shutil.which("qrencode"):
            subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", c])
        print("  " + c)
    if codes:
        print("\nThe codes are shown only now: write them down. Only their hashes are in the pack.")
    print("\nConsole plugged in:\n  adb push %s /sdcard/Android/data/com.maos.launcher/files/packs/" % path)


if __name__ == "__main__":
    main()
