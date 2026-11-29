# Runs while Magisk "installs" this zip: allow maOS to use root, then stop
# so no module is actually installed.
UID_MAOS=$(stat -c %u /data/data/com.maos.launcher)
magisk --sqlite "REPLACE INTO policies (uid,policy,until,logging,notification) VALUES($UID_MAOS,2,0,0,0)"
ui_print "- maOS (uid $UID_MAOS) peut utiliser le root"
abort "- Termine : rien a installer, tu peux revenir a maOS"
