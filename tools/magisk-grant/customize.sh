# Runs while Magisk "installs" this zip, once per phone: puts the maOS root
# keeper (maos-root.sh) where Magisk runs it at every boot, and starts it. It
# gives root to maOS now and after every reinstall. Then stops, so no module is
# actually installed. (A maOS that already has root installs the keeper itself.)
mkdir -p /data/adb/service.d
cp "$MODPATH/maos-root.sh" /data/adb/service.d/maos-root.sh
chmod 755 /data/adb/service.d/maos-root.sh
kill $(cat /data/adb/maos-root.pid 2>/dev/null) 2>/dev/null
(setsid sh /data/adb/service.d/maos-root.sh </dev/null >/dev/null 2>&1 &)
ui_print "- maOS peut utiliser le root, meme apres une reinstallation"
abort "- Termine : rien a installer, tu peux revenir a maOS"
