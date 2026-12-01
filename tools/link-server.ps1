# link-server.ps1: link the plugged-in console to the household's maOS server,
# where its game saves are kept (server/README.md).
#
#   powershell -ExecutionPolicy Bypass -File tools/link-server.ps1 -Url https://saves.example.org
#       asks for the console's key (made on the server: sudo maos-server add <console>)
#       and sends both to the console; it backs its saves up right away
#   powershell -ExecutionPolicy Bypass -File tools/link-server.ps1 -Forget
#       the console forgets its server (saves stay on the console and on the server)
#
# Linked by cable only: the key never goes through the console's screen. It
# is not saved on the PC either. The console must be plugged in over USB (adb).

param(
  [string]$Url,
  [switch]$Forget
)

$ErrorActionPreference = 'Stop'
$activity = 'com.maos.launcher/.MainActivity'

if (-not (Get-Command adb -ErrorAction SilentlyContinue)) { throw 'adb not found (Android platform-tools).' }
if ((& adb get-state 2>$null) -ne 'device') { throw 'No console plugged in (adb get-state).' }

if ($Forget) {
  & cmd /c "adb shell am start -n $activity --ez maos_server_forget true >nul 2>nul"
  Write-Host 'The console no longer uses a server.'
  exit 0
}

$Url = $Url.Trim().TrimEnd('/')
$local = $Url -match '^http://(127\.0\.0\.1|localhost)(:\d+)?$'   # tests: a server on this PC (adb reverse)
if ($Url -notmatch '^https://[A-Za-z0-9.-]+(:\d+)?$' -and -not $local) {
  throw '-Url: the server''s https:// address, like https://saves.example.org'
}

$secure = Read-Host -AsSecureString "Key of this console (from: sudo maos-server add <console>)"
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$key = $key.Trim()
if ($key -notmatch '^[A-Za-z0-9_-]{20,}$') { throw 'That does not look like a maOS server key.' }

if (-not ((& adb shell pm path com.maos.launcher 2>$null) -match '^package:')) { throw 'maOS is not installed on the phone plugged in.' }
$out = (& cmd /c "adb shell am start -n $activity --es maos_server_url $Url --es maos_server_key $key 2>&1") -join "`n"
Remove-Variable key
if ($out -match 'Error') { throw "The console did not get it: $(($out -split "`n" | Where-Object { $_ -match 'Error' })[0])" }
Write-Host "Console linked to $Url. It sends its saves now; Paramètres > Serveur shows how it went."
