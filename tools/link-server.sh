#!/bin/sh
# link-server.sh: link the plugged-in console to the household's maOS server,
# where its game saves are kept (server/README.md). Same as link-server.ps1,
# for Linux and macOS (the server itself too, the console plugged into it).
#
#   sh tools/link-server.sh https://saves.example.org
#       asks for the console's key (made on the server: sudo maos-server add <console>)
#       and sends both to the console; it backs its saves up right away
#   sudo maos-server add salon | tail -n 1 | sh tools/link-server.sh https://saves.example.org
#       on the server itself: the key goes straight to the console, never shown
#   sh tools/link-server.sh --forget
#       the console forgets its server (saves stay on the console and on the server)
#
# Linked by cable only: the key never goes through the console's screen. It
# is not saved either. The console must be plugged in over USB (adb).
set -eu

activity='com.maos.launcher/.MainActivity'

command -v adb >/dev/null 2>&1 || { echo 'adb not found (Android platform-tools: apt install adb, brew install android-platform-tools).'; exit 1; }
if [ "$(adb get-state 2>/dev/null || true)" != device ]; then
  echo 'No console plugged in (adb get-state).'
  [ -t 0 ] || echo 'Its key was made on the server but not sent: plug the console in, then sudo maos-server remove <console> and run this again.'
  exit 1
fi
adb shell pm path com.maos.launcher 2>/dev/null | grep -q '^package:' || { echo 'maOS is not installed on the phone plugged in.'; exit 1; }

if [ "${1:-}" = --forget ]; then
  adb shell am start -n "$activity" --ez maos_server_forget true >/dev/null 2>&1
  echo 'The console no longer uses a server.'
  exit 0
fi

url="$(printf '%s' "${1:-}" | sed 's:/*$::')"
case "$url" in
  http://127.0.0.1|http://127.0.0.1:*|http://localhost|http://localhost:*) ;;   # tests: a server on this machine (adb reverse)
  *) printf '%s' "$url" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?$' ||
       { echo "Usage: $0 https://saves.example.org   (or --forget)"; exit 1; } ;;
esac

if [ -t 0 ]; then
  printf 'Key of this console (from: sudo maos-server add <console>): '
  stty -echo 2>/dev/null || true
  IFS= read -r key || key=''
  stty echo 2>/dev/null || true
  echo
else
  IFS= read -r key || true                # piped from maos-server add
fi
key="$(printf '%s' "$key" | tr -d ' \r\n\t')"
printf '%s' "$key" | grep -Eq '^[A-Za-z0-9_-]{20,}$' || { echo 'That does not look like a maOS server key.'; exit 1; }

out="$(adb shell am start -n "$activity" --es maos_server_url "$url" --es maos_server_key "$key" 2>&1 || true)"
key=''
if printf '%s' "$out" | grep -q 'Error'; then
  echo "The console did not get it: $(printf '%s' "$out" | grep 'Error' | head -n 1)"
  exit 1
fi
echo "Console linked to $url. It sends its saves now; Paramètres > Serveur shows how it went."
