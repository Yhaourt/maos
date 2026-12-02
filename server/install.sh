#!/bin/sh
# Installs (or updates) the maOS server on an Ubuntu/Debian machine.
#
#   sudo sh install.sh                      the server, on localhost:8787
#   sudo sh install.sh saves.example.org    the same, with HTTPS by Caddy
#                                           (the name must point to this machine)
#
# Alone (no maos-server.py beside it, e.g. downloaded by itself), it fetches
# the server from GitHub. MAOS_REPO and MAOS_REF choose another copy or
# branch; a private copy needs a read-only token (MAOS_GITHUB_TOKEN, kept in
# /etc/maos-server/github-token for "maos-server update").
# See server/README.md, "Install on a server alone".
#
# Then, for each console: sudo maos-server add <console>, and the console
# plugged in: tools/link-server.sh (Linux, macOS) or tools/link-server.ps1
# (Windows), or by its QR code (the web page: Consoles › Ajouter une console).
set -eu

[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
DOMAIN="${1:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
CONF=/etc/maos-server

# python3 runs it; curl fetches it ("maos-server update"); qrencode draws
# the web page's sign-in link as a QR code ("maos-server admin-link").
command -v python3 >/dev/null && command -v curl >/dev/null && command -v qrencode >/dev/null || {
  apt-get update && apt-get install -y python3 curl qrencode || apt-get install -y python3 curl; }

# Where the server comes from, kept for "maos-server update".
install -d -m 755 "$CONF"                   # source is read by the service (its page's update); the token stays 600
[ -f "$CONF/source" ] && . "$CONF/source"
REPO="${MAOS_REPO:-${REPO:-maattisc/maos}}"
REF="${MAOS_REF:-${REF:-main}}"

# The server's folder: beside this script, or the repository's archive from
# GitHub (install.sh alone, or an older "maos-server update" that brought
# only some files): its server/ folder.
if [ -f "$0" ] && [ -f "$HERE/maos-server.py" ] && [ -f "$HERE/admin.html" ] && [ -d "$HERE/admin" ]; then
  SRCDIR="$HERE"
else
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  TOKEN="${MAOS_GITHUB_TOKEN:-$(cat "$CONF/github-token" 2>/dev/null || true)}"
  echo "Downloading the server from github.com/$REPO ($REF)..."
  if ! curl -fsSL ${TOKEN:+-H "Authorization: Bearer $TOKEN"} -o "$TMP/repo.tgz" \
      "https://api.github.com/repos/$REPO/tarball/$REF" || ! tar -xzf "$TMP/repo.tgz" -C "$TMP"; then
    if [ -z "$TOKEN" ]; then
      echo "Download failed (no network to GitHub? a private copy needs a read-only token, e.g.)"
      echo "  sudo MAOS_GITHUB_TOKEN=github_pat_... sh install.sh $DOMAIN"
    else
      echo "Download failed: is the token valid (Contents: read-only on $REPO), and the branch $REF right?"
    fi
    exit 1
  fi
  SRCDIR="$(find "$TMP" -mindepth 2 -maxdepth 2 -type d -name server | head -n 1)"
fi
SRC="$SRCDIR/maos-server.py"
PAGE="$SRCDIR/admin.html"
grep -q '^VERSION = ' "$SRC" 2>/dev/null || { echo "$SRC is not the maOS server."; exit 1; }
grep -q 'maOS Serveur' "$PAGE" 2>/dev/null || { echo "$PAGE is not maOS's web page."; exit 1; }
[ -f "$SRCDIR/admin/js/codes.js" ] || { echo "$SRCDIR/admin is not maOS Admin's scripts."; exit 1; }
printf 'REPO=%s\nREF=%s\n' "$REPO" "$REF" > "$CONF/source"
chmod 644 "$CONF/source"
if [ -n "${MAOS_GITHUB_TOKEN:-}" ]; then
  ( umask 077; printf '%s\n' "$MAOS_GITHUB_TOKEN" > "$CONF/github-token" )
fi

# Its own user; data that only it reads.
id maos-server >/dev/null 2>&1 || useradd --system --home /var/lib/maos-server --shell /usr/sbin/nologin maos-server
install -d -o maos-server -g maos-server -m 700 /var/lib/maos-server
install -d -m 755 /opt/maos-server
install -m 755 "$SRC" /opt/maos-server/maos-server.py
install -m 644 "$PAGE" /opt/maos-server/admin.html
rm -rf /opt/maos-server/admin.new
cp -r "$SRCDIR/admin" /opt/maos-server/admin.new          # maOS Admin's scripts (admin/js/*.js)
chmod -R a+rX /opt/maos-server/admin.new
rm -rf /opt/maos-server/admin
mv /opt/maos-server/admin.new /opt/maos-server/admin

# "maos-server <command>" runs as that user, on the same data. "logs" reads
# the service's journal (journalctl's options pass through: -f, --since ...).
# The files given to "library add" are read here (as root) and handed over,
# so they can sit anywhere, a home folder too. Written beside, then moved:
# "maos-server update" runs this very script, which must not change under it.
cat > /usr/local/bin/maos-server.new <<'EOF'
#!/bin/sh
[ "$(id -u)" = 0 ] || exec sudo "$0" "$@"
run() { sudo -u maos-server MAOS_DATA=/var/lib/maos-server python3 /opt/maos-server/maos-server.py "$@"; }
# "update": the latest server from GitHub (as /etc/maos-server/source says),
# installed by its own install.sh, then checked. --force: even if not newer.
if [ "${1:-}" = update ] && [ "${2:-}" = --record ]; then
  # Asked from the web page (maos-server-update.service): the output and the
  # result kept where the page reads them.
  rm -f /var/lib/maos-server/update-request
  "$0" update > /var/lib/maos-server/update.log 2>&1
  code=$?
  printf '{"at": "%s", "code": %d}\n' "$(date -Iseconds)" "$code" > /var/lib/maos-server/update.json
  chmod 644 /var/lib/maos-server/update.log /var/lib/maos-server/update.json
  exit $code
fi
if [ "${1:-}" = update ]; then
  . /etc/maos-server/source
  token="$(cat /etc/maos-server/github-token 2>/dev/null || true)"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  # The repository's archive: its server/ folder, whatever files it holds.
  if ! curl -fsSL ${token:+-H "Authorization: Bearer $token"} -o "$tmp/repo.tgz" \
      "https://api.github.com/repos/$REPO/tarball/$REF" || ! tar -xzf "$tmp/repo.tgz" -C "$tmp"; then
    echo "Cannot download the server from github.com/$REPO ($REF)."
    [ -n "$token" ] || echo "A private copy needs a token: echo github_pat_... | sudo tee /etc/maos-server/github-token"
    exit 1
  fi
  srv="$(find "$tmp" -mindepth 2 -maxdepth 2 -type d -name server | head -n 1)"
  have="$(sed -n 's/^VERSION = \([0-9]*\).*/\1/p' /opt/maos-server/maos-server.py)"
  new="$(sed -n 's/^VERSION = \([0-9]*\).*/\1/p' "$srv/maos-server.py" 2>/dev/null)"
  [ -n "$new" ] || { echo "The downloaded file is not the maOS server."; exit 1; }
  if [ "${2:-}" != --force ] && [ "$new" -le "${have:-0}" ]; then
    echo "Up to date (version $have)."; exit 0
  fi
  echo "Version ${have:-?} -> $new"
  sh "$srv/install.sh" || exit 1
  sleep 1                                  # the restarted service starts listening
  /usr/local/bin/maos-server check
  exit $?
fi
if [ "${1:-}" = logs ]; then
  shift
  exec journalctl -u maos-server -n 100 --no-pager "$@"
fi
if [ "${1:-}" = library ] && [ "${2:-}" = add ] && [ -n "${3:-}" ] && [ "$3" != - ]; then
  file="$3"; shift 3
  [ -r "$file" ] || { echo "Cannot read $file"; exit 1; }
  cover=""
  n=$#
  while [ "$n" -gt 0 ]; do              # --cover <png>: a copy the service user can read
    a="$1"; shift; n=$((n - 1))
    if [ "$a" = --cover ] && [ "$n" -gt 0 ]; then
      cover="$(mktemp)"; cat "$1" > "$cover" || exit 1; chown maos-server "$cover"
      set -- "$@" --cover "$cover"; shift; n=$((n - 1))
    else
      set -- "$@" "$a"
    fi
  done
  run library add - --filename "$(basename "$file")" "$@" < "$file"
  status=$?
  [ -z "$cover" ] || rm -f "$cover"
  exit $status
fi
exec sudo -u maos-server MAOS_DATA=/var/lib/maos-server python3 /opt/maos-server/maos-server.py "$@"
EOF
chmod 755 /usr/local/bin/maos-server.new
mv -f /usr/local/bin/maos-server.new /usr/local/bin/maos-server

cat > /etc/systemd/system/maos-server.service <<'EOF'
[Unit]
Description=maOS server (game saves of the household's consoles)
After=network.target

[Service]
User=maos-server
Environment=MAOS_DATA=/var/lib/maos-server
ExecStart=/usr/bin/python3 /opt/maos-server/maos-server.py serve --host 127.0.0.1 --port 8787 --admin-port 8788
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/maos-server
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
# Every hour, "check --notify": an alert when something goes wrong or comes
# back (where to: maos-server notify <url>; none set, nothing is sent).
cat > /etc/systemd/system/maos-server-check.service <<'EOF'
[Unit]
Description=maOS server health check (alerts on change)
After=network-online.target maos-server.service

[Service]
Type=oneshot
User=maos-server
Environment=MAOS_DATA=/var/lib/maos-server
ExecStart=/usr/bin/python3 /opt/maos-server/maos-server.py check --notify
SuccessExitStatus=1
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/maos-server
PrivateTmp=true
EOF
cat > /etc/systemd/system/maos-server-check.timer <<'EOF'
[Unit]
Description=maOS server health check, every hour

[Timer]
OnBootSec=10min
OnUnitActiveSec=1h
RandomizedDelaySec=5min

[Install]
WantedBy=timers.target
EOF
# The web page's "Mettre à jour": the service (no rights) leaves a request
# file, this unit (root) runs "maos-server update" and leaves its result.
cat > /etc/systemd/system/maos-server-update.service <<'EOF'
[Unit]
Description=maOS server update, asked from its web page

[Service]
Type=oneshot
ExecStart=/usr/local/bin/maos-server update --record
EOF
cat > /etc/systemd/system/maos-server-update.path <<'EOF'
[Unit]
Description=maOS server update requests from its web page

[Path]
PathExists=/var/lib/maos-server/update-request

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable maos-server >/dev/null 2>&1
systemctl restart maos-server
systemctl enable --now maos-server-check.timer >/dev/null 2>&1 || true
systemctl enable --now maos-server-update.path >/dev/null 2>&1 || true
echo "maOS server running on 127.0.0.1:8787 (maos-server status, maos-server check)."

# The first time (no web page yet), the sign-in link for a phone, as a QR
# code: valid 10 minutes, once. Later: sudo maos-server admin-link.
if [ ! -f /var/lib/maos-server/admin.json ] && { [ -n "$DOMAIN" ] || grep -qs "reverse_proxy 127.0.0.1:8787" /etc/caddy/Caddyfile; }; then
  sleep 1
  echo
  echo "To manage the server from a phone, scan this (or later: sudo maos-server admin-link):"
  /usr/local/bin/maos-server admin-link ${DOMAIN:+--url "https://$DOMAIN"} || true
fi

[ -n "$DOMAIN" ] || { echo "No domain given: HTTPS stays as it is (a web server must send https to 127.0.0.1:8787, see server/README.md)."; exit 0; }

# HTTPS: Caddy gets and renews the certificate by itself.
if ! command -v caddy >/dev/null; then
  apt-get update && apt-get install -y caddy
  cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	reverse_proxy 127.0.0.1:8787
}
EOF
  systemctl reload caddy || systemctl restart caddy
  echo "HTTPS: https://$DOMAIN"
elif grep -q "^$DOMAIN " /etc/caddy/Caddyfile 2>/dev/null; then
  echo "Caddy already serves $DOMAIN."
else
  echo "Caddy is already installed: add this to /etc/caddy/Caddyfile, then systemctl reload caddy:"
  echo
  echo "$DOMAIN {"
  echo "	reverse_proxy 127.0.0.1:8787"
  echo "}"
fi
