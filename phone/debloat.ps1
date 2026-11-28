# debloat.ps1: remove preinstalled bloatware from the Redmi Note 7 (MIUI 12,
# Android 10) so it can run as a lightweight kiosk console.
#
# Apps are removed for the user only ("pm uninstall -k --user 0"): nothing is
# deleted from the system partition, and every app can be brought back with
#   powershell -File debloat.ps1 -Restore
# (or one app: adb shell cmd package install-existing <package>).
#
# Kept on purpose: keyboard (com.facemoji.lite.xiaomi, the only one installed),
# Android System WebView (renders the console), Google Play services and Play
# Store, the package installer, the launcher, settings and security center.

param([switch]$Restore)

$packages = @(
  # Third-party ads and games preinstalled by Xiaomi
  'com.alibaba.aliexpresshd'
  'com.einnovation.temu'
  'com.zhiliaoapp.musically'                 # TikTok
  'com.lemon.lvoverseas'                     # CapCut
  'com.facebook.katana'
  'com.facebook.appmanager'
  'com.facebook.services'
  'com.facebook.system'
  'com.netflix.mediaclient'
  'com.netflix.partner.activation'
  'com.tripledot.solitaire'
  'com.vitastudio.mahjong'
  'com.block.juggle'
  'com.carrefour.fid.android'
  'com.opera.browser'
  'com.opera.preinstall'
  'cn.wps.xiaomi.abroad.lite'
  'com.micredit.in'
  # Pushed by Play Store "auto installs" after the first connected boot
  'com.fugo.wow'
  'com.gameduell.tarot'
  'net.wooga.junes_journey_hidden_object_mystery_game'
  'com.mi.global.shop'

  # Google apps not needed on a kiosk
  'com.google.android.apps.docs'
  'com.google.android.apps.photos'
  'com.google.android.apps.tachyon'          # Duo
  'com.google.android.apps.maps'
  'com.google.android.apps.turbo'
  'com.google.android.apps.wellbeing'
  'com.google.android.gm'                    # Gmail
  'com.google.android.youtube'
  'com.google.android.music'
  'com.google.android.videos'
  'com.google.android.googlequicksearchbox'  # Google app / Assistant
  'com.google.android.feedback'
  'com.google.android.gms.location.history'
  'com.google.android.projection.gearhead'   # Android Auto

  # Xiaomi apps, ads and telemetry
  'com.miui.msa.global'                      # system ads
  'com.miui.analytics'
  'com.xiaomi.joyose'                        # telemetry
  'com.miui.bugreport'
  'com.mi.global.bbs'
  'com.miui.enbbs'
  'com.miui.android.fashiongallery'          # lock screen wallpaper carousel
  'com.mi.android.globalminusscreen'         # App vault
  'com.mi.globalbrowser'
  'com.xiaomi.discover'
  'com.xiaomi.glgm'                          # games center
  'com.xiaomi.mipicks'                       # GetApps store
  'com.xiaomi.midrop'                        # ShareMe
  'com.xiaomi.payment'
  'com.mipay.wallet.in'
  'com.xiaomi.scanner'
  'com.xiaomi.mi_connect_service'
  'com.milink.service'
  'com.miui.mishare.connectivity'
  'com.miui.miservice'
  'com.miui.cleanmaster'
  'com.miui.cloudbackup'
  'com.miui.micloudsync'
  'com.miui.hybrid'
  'com.miui.hybrid.accessory'
  'com.miui.yellowpage'
  'com.miui.weather2'
  'com.miui.notes'
  'com.miui.compass'
  'com.miui.fm'
  'com.miui.fmservice'
  'com.miui.player'
  'com.miui.videoplayer'
  'com.miui.screenrecorder'
  'com.duokan.phone.remotecontroller'
  'com.duokan.phone.remotecontroller.peel.plugin'
)

$ok = 0
$failed = @()
foreach ($p in $packages) {
  if ($Restore) {
    $out = adb shell cmd package install-existing $p 2>&1
  } else {
    $out = adb shell pm uninstall -k --user 0 $p 2>&1
  }
  if ("$out" -match 'Success|installed for user') { $ok++ } else { $failed += "$p : $out" }
}

$action = if ($Restore) { 'restored' } else { 'removed' }
Write-Host "$ok / $($packages.Count) apps $action."
if ($failed.Count) {
  Write-Host "Not changed (already absent or protected):"
  $failed | ForEach-Object { Write-Host "  $_" }
}
