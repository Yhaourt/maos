#!/system/bin/sh
# maOS root keeper (see SystemSetup.java). Magisk runs it at every boot from
# /data/adb/service.d. Magisk gives root to an app identity (uid), and Android
# gives maOS a new one each time it is reinstalled: this gives root back to
# maOS within seconds, then tells maOS so it sets the console up again
# (landscape, battery care, frozen apps).
# Removed by the maOS installer's "Désinstaller" (unless root is kept), or by
# deleting this file.
echo $$ > /data/adb/maos-root.pid
PKG=com.maos.launcher
M=$(command -v magisk)
for f in /data/adb/magisk/magisk64 /data/adb/magisk/magisk; do
  [ -z "$M" ] && [ -x "$f" ] && M=$f
done
while true; do
  U=$(stat -c %u /data/data/$PKG 2>/dev/null)
  if [ -n "$U" ] && ! "$M" --sqlite "SELECT policy FROM policies WHERE uid=$U" | grep -q policy=2; then
    "$M" --sqlite "REPLACE INTO policies (uid,policy,until,logging,notification) VALUES($U,2,0,0,0)" &&
      am start -n $PKG/.MainActivity --ez maos_root true >/dev/null 2>&1
  fi
  sleep 10
done
