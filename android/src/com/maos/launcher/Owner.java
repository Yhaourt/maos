package com.maos.launcher;

import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * What maOS can do as the device owner (kiosk mode), with no root: install
 * an app without asking (RetroArch, maOS's own updates), turn the screen off,
 * restart the phone.
 */
final class Owner {

    private Owner() { }

    static boolean is(Context ctx) {
        DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
        return dpm != null && dpm.isDeviceOwnerApp(ctx.getPackageName());
    }

    private static DevicePolicyManager dpm(Context ctx) {
        return (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
    }

    private static ComponentName admin(Context ctx) {
        return new ComponentName(ctx, AdminReceiver.class);
    }

    /**
     * Install (or update) an app from an APK file; Android does not ask anyone.
     * For maOS itself, Android stops maOS to replace it and starts it again.
     */
    static void install(Context ctx, File apk, String pkg) throws IOException {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(pkg);
        // maOS is a "test only" app (so the kiosk can be removed from a PC):
        // Android installs such an APK only with this flag (hidden API).
        try {
            java.lang.reflect.Field flags = params.getClass().getField("installFlags");
            flags.setInt(params, flags.getInt(params) | 0x00000004);   // INSTALL_ALLOW_TEST
        } catch (Exception e) { /* not on this Android: test-only APKs are refused */ }
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                session.fsync(out);
            }
            PendingIntent done = PendingIntent.getBroadcast(ctx, id, new Intent("com.maos.launcher.INSTALLED"), 0);
            session.commit(done.getIntentSender());
        }
    }

    /**
     * What the installer grants over USB, given by maOS itself as the device
     * owner (set up by Android's QR code, no computer): its own permissions
     * (games in /sdcard/maOS, Wi-Fi names need location) and location on.
     * Safe to call at every start.
     */
    static void prepare(Context ctx) {
        if (!is(ctx)) return;
        DevicePolicyManager dpm = dpm(ctx);
        ComponentName admin = admin(ctx);
        // Any permission maOS (or RetroArch) asks for is granted at once,
        // without a question: MainActivity asks for the missing ones.
        try {
            dpm.setPermissionPolicy(admin, DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT);
        } catch (Exception e) { /* older Android */ }
        for (String p : new String[] {
                android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.READ_EXTERNAL_STORAGE,
                android.Manifest.permission.WRITE_EXTERNAL_STORAGE,
                android.Manifest.permission.CAMERA }) {         // the server's QR code (ScanActivity)
            try {
                dpm.setPermissionGrantState(admin, ctx.getPackageName(), p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
            } catch (Exception e) { /* already, or refused */ }
        }
        try {
            dpm.setSecureSetting(admin, android.provider.Settings.Secure.LOCATION_MODE,
                    String.valueOf(android.provider.Settings.Secure.LOCATION_MODE_HIGH_ACCURACY));
        } catch (Exception e) { /* not allowed on this Android */ }
    }

    static final String[] PERMISSIONS = {
        android.Manifest.permission.ACCESS_FINE_LOCATION,
        android.Manifest.permission.READ_EXTERNAL_STORAGE,
        android.Manifest.permission.WRITE_EXTERNAL_STORAGE,
    };

    /** Asks for what is still missing; as device owner (auto-grant), Android says yes silently. */
    static void askMissing(android.app.Activity activity) {
        java.util.List<String> missing = new java.util.ArrayList<>();
        for (String p : PERMISSIONS) {
            if (activity.checkSelfPermission(p) != android.content.pm.PackageManager.PERMISSION_GRANTED) missing.add(p);
        }
        if (!missing.isEmpty()) activity.requestPermissions(missing.toArray(new String[0]), 7);
    }

    /** The screen goes off (the power button brings back maOS's lock screen). */
    static boolean screenOff(Context ctx) {
        if (!is(ctx)) return false;
        dpm(ctx).lockNow();
        return true;
    }

    /** Restart the phone. */
    static boolean reboot(Context ctx) {
        if (!is(ctx)) return false;
        dpm(ctx).reboot(admin(ctx));
        return true;
    }
}
