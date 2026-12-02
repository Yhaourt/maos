package com.maos.launcher;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;

/**
 * Kiosk mode: when maOS is the device owner, the phone stays locked on maOS.
 * No status bar or notifications, no Home or Recents, no lock screen; the
 * power menu still works so the console can be turned off.
 *
 * Maintenance: pause() leaves the lock until resume() or the next start of
 * maOS. From the PC, adb always works (see README to remove the device owner).
 */
class Kiosk {

    private final Activity activity;
    private final DevicePolicyManager dpm;
    private final ComponentName admin;
    private boolean paused;

    Kiosk(Activity activity) {
        this.activity = activity;
        this.dpm = (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        this.admin = new ComponentName(activity, AdminReceiver.class);
    }

    /** True when maOS was made device owner (build.ps1 -Kiosk). */
    boolean isOwner() {
        return dpm != null && dpm.isDeviceOwnerApp(activity.getPackageName());
    }

    boolean isPaused() {
        return paused;
    }

    boolean isLocked() {
        ActivityManager am = (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
        return am != null && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
    }

    /**
     * Pairing a Bluetooth controller (Controllers): Android asks the player to
     * confirm in a window of its Settings app (BluetoothPairingDialog), which
     * the kiosk would block, so the pairing would fail. While a pairing runs,
     * that app may show; then the kiosk holds maOS only again (apply() also
     * does it whenever maOS comes back to the front).
     */
    void allowPairingDialog(boolean on) {
        if (!isOwner() || paused) return;
        String pkg = activity.getPackageName();
        dpm.setLockTaskPackages(admin, on ? new String[] { pkg, "com.android.settings" } : new String[] { pkg });
    }

    /** Called whenever maOS comes to the front. */
    void apply() {
        if (!paused) notice(false);              // a maintenance notification left by an earlier run
        if (!isOwner() || paused) return;
        String pkg = activity.getPackageName();
        dpm.setLockTaskPackages(admin, new String[] { pkg });   // games run inside maOS (GameActivity)
        dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS);
        dpm.setKeyguardDisabled(admin, true);
        dpm.setStatusBarDisabled(admin, true);

        // maOS stays the home screen, whatever is installed later.
        IntentFilter home = new IntentFilter(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        home.addCategory(Intent.CATEGORY_DEFAULT);
        dpm.addPersistentPreferredActivity(admin, home, new ComponentName(activity, MainActivity.class));

        // The phone's own home screen stays hidden: if a game (RetroArch) dies,
        // Android must not fall back to it. Undo from the PC:
        //   adb shell pm unhide com.miui.home
        try {
            dpm.setApplicationHidden(admin, "com.miui.home", true);
        } catch (Exception e) { /* not on this phone */ }

        if (!isLocked()) activity.startLockTask();
    }

    /**
     * Uninstall (the maOS installer, "Désinstaller"): undo everything the kiosk
     * set, so the phone is a phone again once maOS is gone: lock released,
     * status bar and lock screen back, the phone's own home screen shown and
     * preferred again. The installer then removes the device owner.
     */
    void release() {
        paused = true;                           // never locked again by this run
        if (!isOwner()) return;
        if (isLocked()) activity.stopLockTask();
        dpm.setLockTaskPackages(admin, new String[0]);
        dpm.setStatusBarDisabled(admin, false);
        dpm.setKeyguardDisabled(admin, false);
        dpm.clearPackagePersistentPreferredActivities(admin, activity.getPackageName());
        try {
            dpm.setApplicationHidden(admin, "com.miui.home", false);
        } catch (Exception e) { /* not on this phone */ }
        // Last: maOS stops being the device owner (Android allows only the
        // owner itself to do so; a PC could not for a non test-only app).
        try {
            dpm.clearDeviceOwnerApp(activity.getPackageName());
        } catch (Exception e) { /* not the owner after all */ }
    }

    /** Maintenance: unlock until resume() or the next start of maOS. */
    void pause() {
        paused = true;
        if (!isOwner()) return;
        SystemSetup.maintenance(activity, true);   // Android's settings fill the screen in portrait
        dpm.setStatusBarDisabled(admin, false);
        if (isLocked()) activity.stopLockTask();
        notice(true);
    }

    void resume() {
        paused = false;
        notice(false);
        if (isOwner()) SystemSetup.maintenance(activity, false);   // as pause() did
        apply();
    }

    // The way back from maintenance that never depends on Android's own back
    // (some ROMs hide it, or its gestures need their own home screen): a
    // notification that stays, "Revenir à maOS", which ends the maintenance
    // (MainActivity, extra maos_end_maintenance).
    static final String END_MAINTENANCE = "maos_end_maintenance";
    private static final int NOTICE_ID = 7;

    private void notice(boolean on) {
        NotificationManager nm = activity.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (!on) { nm.cancel(NOTICE_ID); return; }
        try {
            // maOS may post it (Android 13+ asks; as device owner, maOS answers itself).
            dpm.setPermissionGrantState(admin, activity.getPackageName(), "android.permission.POST_NOTIFICATIONS",
                    DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
        } catch (Exception e) { /* older Android: no such permission */ }
        nm.createNotificationChannel(new NotificationChannel("maintenance", "Maintenance", NotificationManager.IMPORTANCE_DEFAULT));
        Intent back = new Intent(activity, MainActivity.class).putExtra(END_MAINTENANCE, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(activity, NOTICE_ID, back,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(NOTICE_ID, new Notification.Builder(activity, "maintenance")
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("Maintenance en cours")
                .setContentText("Toucher pour revenir à maOS")
                .setContentIntent(tap)
                .setOngoing(true)
                .setAutoCancel(true)
                .build());
    }
}
