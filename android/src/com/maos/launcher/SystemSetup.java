package com.maos.launcher;

import android.content.ContentResolver;
import android.content.Context;
import android.provider.Settings;
import android.util.Log;

/**
 * The console's system settings, re-applied by maOS at every start so that a
 * restart or an Android reset never undoes them:
 *
 *   - landscape, fixed: games follow it, and screens that ask for portrait
 *     (Android's Cast list) stay landscape too
 *   - wireless display on: maOS can connect the TV (see CastHelper)
 *   - location on: needed to see Wi-Fi network names
 *
 * Two ways in, no root needed: the maOS installer grants maOS the right to
 * change these settings (WRITE_SECURE_SETTINGS, appop WRITE_SETTINGS) and
 * fixes the rotation once ("wm set-fix-to-user-rotation"). On a rooted
 * console the same is also done as root, with the MIUI apps frozen.
 *
 * Maintenance (the Android settings, admin only) goes back to portrait: those
 * screens are made for it, and fill the screen that way.
 */
final class SystemSetup {

    private SystemSetup() { }

    private static final String[] LANDSCAPE = {
        "settings put system accelerometer_rotation 0",
        "settings put system user_rotation 1",
        "wm set-fix-to-user-rotation enabled",
    };

    private static final String[] PORTRAIT = {
        "wm set-fix-to-user-rotation disabled",
        "settings put system user_rotation 0",
    };

    private static final String[] OTHERS = {
        "settings put global wifi_display_on 1",
        "settings put secure location_mode 3",
        "pm grant %1$s android.permission.ACCESS_FINE_LOCATION",
        "pm grant %1$s android.permission.READ_EXTERNAL_STORAGE",
        "pm grant %1$s android.permission.WRITE_EXTERNAL_STORAGE",
    };

    // Phone apps a console never uses, frozen so they stop running in the
    // background (memory for the games). The keyboard (Facemoji), the Magisk
    // file picker (documentsui), Google services and MIUI's power and audio
    // services stay. Undo one: adb shell pm enable <package>. The installer
    // removes the same ones (and more) on any Xiaomi phone, without root.
    static final String[] FROZEN = {
        "com.android.vending",               // Play Store (no account)
        "com.android.camera",
        "com.android.htmlviewer",
        "com.xiaomi.finddevice",
        "com.miui.cloudservice",
        "com.xiaomi.xmsf",                   // Xiaomi push
        "com.xiaomi.xmsfkeeper",
        "com.xiaomi.simactivate.service",
        "com.xiaomi.mircs",
    };

    /** Everything, at maOS start. */
    static void apply(Context ctx) {
        settings(ctx, 1);
        java.util.List<String> all = new java.util.ArrayList<>(java.util.Arrays.asList(LANDSCAPE));
        for (String c : OTHERS) all.add(String.format(c, ctx.getPackageName()));
        for (String p : FROZEN) all.add("pm disable-user --user 0 " + p + " >/dev/null 2>&1");
        all.add("true");                       // a missing frozen app is not a failure
        Root.runAsync("system setup", all.toArray(new String[0]));
    }

    /** Maintenance on: portrait; off: fixed landscape again. */
    static void maintenance(Context ctx, boolean on) {
        settings(ctx, on ? 0 : 1);
        Root.runAsync(on ? "portrait" : "landscape", on ? PORTRAIT : LANDSCAPE);
    }

    /**
     * Uninstall: back to a normal phone. Portrait and auto-rotate again; as
     * root, the frozen apps back and the battery script gone (charging on).
     */
    static void undo(Context ctx) {
        ContentResolver cr = ctx.getContentResolver();
        put(() -> Settings.System.putInt(cr, Settings.System.USER_ROTATION, 0), "rotation");
        put(() -> Settings.System.putInt(cr, Settings.System.ACCELEROMETER_ROTATION, 1), "rotation");
        java.util.List<String> all = new java.util.ArrayList<>();
        all.add("wm set-fix-to-user-rotation default");
        for (String p : FROZEN) all.add("pm enable " + p + " >/dev/null 2>&1");
        all.add("kill $(cat /data/adb/maos/battery.pid 2>/dev/null) 2>/dev/null");
        all.add("rm -rf /data/adb/service.d/maos-battery.sh /data/adb/maos");
        all.add("B=/sys/class/power_supply/battery; [ -e $B/charging_enabled ] && echo 1 > $B/charging_enabled; " +
                "[ -e $B/input_suspend ] && echo 0 > $B/input_suspend");
        all.add("true");
        Root.runAsync("undo", all.toArray(new String[0]));
    }

    /** Without root: Android's own settings, if the installer allowed maOS to change them. */
    private static void settings(Context ctx, int rotation) {
        ContentResolver cr = ctx.getContentResolver();
        put(() -> Settings.System.putInt(cr, Settings.System.ACCELEROMETER_ROTATION, 0), "rotation");
        put(() -> Settings.System.putInt(cr, Settings.System.USER_ROTATION, rotation), "rotation");
        put(() -> Settings.Global.putInt(cr, "wifi_display_on", 1), "wireless display");
        put(() -> Settings.Secure.putInt(cr, Settings.Secure.LOCATION_MODE, Settings.Secure.LOCATION_MODE_HIGH_ACCURACY), "location");
    }

    private interface Change { void run(); }

    private static void put(Change change, String what) {
        try {
            change.run();
        } catch (SecurityException e) {
            Log.i("maOS", what + ": not allowed (the installer grants it)");
        }
    }

    /** Runs shell commands as root (Magisk). Without root, nothing happens. */
    static final class Root {
        private Root() { }

        static void runAsync(final String what, final String... commands) {
            new Thread(() -> run(what, commands)).start();
        }

        /** Blocking; returns the output (stderr included), or null when root is
         *  unavailable, refused, or the last command failed. */
        static String run(String what, String... commands) {
            StringBuilder script = new StringBuilder();
            for (String c : commands) script.append(c).append('\n');
            try {
                Process p = new ProcessBuilder("su", "-c", script.toString()).redirectErrorStream(true).start();
                java.io.InputStream in = p.getInputStream();
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                for (int n; (n = in.read(buf)) != -1; ) out.write(buf, 0, n);   // drain: su stops if its output is closed
                int code = p.waitFor();
                Log.i("maOS", what + ": su exit " + code);
                return code == 0 ? out.toString("UTF-8") : null;
            } catch (Exception e) {
                Log.i("maOS", what + " skipped (not rooted): " + e);
                return null;
            }
        }

        /** True when su really gives root (Magisk may refuse it). */
        static boolean available() {
            String out = run("root check", "id");
            return out != null && out.contains("uid=0");
        }
    }
}
