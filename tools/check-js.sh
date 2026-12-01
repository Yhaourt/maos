#!/bin/sh
# check-js.sh: the JavaScript's syntax, with Node (no install, no build):
# the console's interface (ui/js, plain scripts), the installer (ES modules)
# and the scripts inside HTML pages (the server's web page, the showcase,
# the console's index.html). Run by the CI (.github/workflows/ci.yml).
set -eu
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
check() {   # $1: file to check, $2: its name for the report
  if node --check "$1" 2>"$tmp/err"; then echo "ok    $2"; else echo "FAIL  $2"; cat "$tmp/err"; fail=1; fi
}
for f in ui/js/*.js; do check "$f" "$f"; done
for f in installer/*.js; do cp "$f" "$tmp/m.mjs"; check "$tmp/m.mjs" "$f"; done
# Inline <script> blocks: each one as its own file (type="module" ones as modules).
python3 - "$tmp" <<'PY'
import importlib.util, os, re, sys
tmp = sys.argv[1]
spec = importlib.util.spec_from_file_location("s", "server/maos-server.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
pages = {"server/maos-server.py (WEB_PAGE)": m.WEB_PAGE}
for p in ("site/index.html", "ui/index.html", "installer/index.html", "installer/qr.html"):
    if os.path.exists(p):
        pages[p] = open(p, encoding="utf-8").read()
n = 0
for name, html in pages.items():
    for i, (attrs, code) in enumerate(re.findall(r"<script([^>]*)>(.*?)</script>", html, re.S)):
        if "src=" in attrs or "importmap" in attrs or not code.strip():
            continue
        n += 1
        ext = "mjs" if "module" in attrs else "js"
        path = os.path.join(tmp, "inline-%d.%s" % (n, ext))
        open(path, "w", encoding="utf-8").write(code)
        open(path + ".name", "w").write("%s, script %d" % (name, i + 1))
PY
for f in "$tmp"/inline-*.js "$tmp"/inline-*.mjs; do
  [ -f "$f" ] && check "$f" "$(cat "$f.name")"
done
exit $fail
