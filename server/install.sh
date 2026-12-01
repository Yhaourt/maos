#!/bin/sh
# Installs (or updates) the maOS server on an Ubuntu/Debian machine.
#
#   sudo sh install.sh                      the server, on localhost:8787
#   sudo sh install.sh saves.example.org    the same, with HTTPS by Caddy
#                                           (the name must point to this machine)
#
# Then, for each console: sudo maos-server add <console>
# and on the PC, console plugged in: tools/link-server.ps1 (see server/README.md).
set -eu

[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
DOMAIN="${1:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"

command -v python3 >/dev/null || { apt-get update && apt-get install -y python3; }

# Its own user; data that only it reads.
id maos-server >/dev/null 2>&1 || useradd --system --home /var/lib/maos-server --shell /usr/sbin/nologin maos-server
install -d -o maos-server -g maos-server -m 700 /var/lib/maos-server
install -d -m 755 /opt/maos-server
install -m 755 "$HERE/maos-server.py" /opt/maos-server/maos-server.py

# "maos-server <command>" runs as that user, on the same data; "logs" reads
# the service's journal (journalctl's options pass through: -f, --since ...).
cat > /usr/local/bin/maos-server <<'EOF'
#!/bin/sh
if [ "${1:-}" = logs ]; then
  shift
  [ "$(id -u)" = 0 ] || exec sudo journalctl -u maos-server -n 100 --no-pager "$@"
  exec journalctl -u maos-server -n 100 --no-pager "$@"
fi
exec sudo -u maos-server MAOS_DATA=/var/lib/maos-server python3 /opt/maos-server/maos-server.py "$@"
EOF
chmod 755 /usr/local/bin/maos-server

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
systemctl daemon-reload
systemctl enable maos-server >/dev/null 2>&1
systemctl restart maos-server
echo "maOS server running on 127.0.0.1:8787 (maos-server status, maos-server check)."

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
