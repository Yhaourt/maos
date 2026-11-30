package com.maos.launcher;

import android.content.Context;
import android.util.Log;

import java.io.File;
import java.io.InputStream;
import java.util.concurrent.TimeUnit;

/**
 * Is root still there? A crDroid update replaces boot.img and Magisk with
 * it: the battery limit, the frozen apps, the system setup would then stop
 * without a word. maOS remembers that root worked once, so it can say it
 * was lost (Paramètres > Système, and a notice at start).
 *
 * States: "ok" (su answers as root), "denied" (su is there but refuses
 * maOS: Magisk > Superuser), "lost" (worked before, gone now), "none" (never
 * rooted: a plain console), "checking" (not known yet).
 */
final class RootCheck {

    private static volatile String state = "checking";

    private RootCheck() { }

    static String state() {
        return state;
    }

    static boolean suPresent() {
        for (String p : new String[] { "/sbin/su", "/system/bin/su", "/system/xbin/su", "/product/bin/su", "/system_ext/bin/su" }) {
            if (new File(p).exists()) return true;
        }
        return false;
    }

    /** Find out, off the main thread; then `done` runs (on that thread). */
    static void run(Context ctx, Runnable done) {
        new Thread(() -> {
            boolean root = false;
            if (suPresent()) {
                try {
                    Process p = new ProcessBuilder("su", "-c", "id -u").redirectErrorStream(true).start();
                    if (p.waitFor(8, TimeUnit.SECONDS)) {
                        byte[] b = new byte[64];
                        InputStream in = p.getInputStream();
                        int n = in.read(b);
                        root = n > 0 && new String(b, 0, n).trim().equals("0");
                    } else {
                        p.destroy();
                    }
                } catch (Exception e) {
                    Log.i("maOS", "root check: " + e);
                }
            }
            android.content.SharedPreferences prefs = ctx.getSharedPreferences("maos", Context.MODE_PRIVATE);
            if (root) {
                prefs.edit().putBoolean("wasRooted", true).apply();
                state = "ok";
            } else if (suPresent()) {
                state = "denied";
            } else {
                state = prefs.getBoolean("wasRooted", false) ? "lost" : "none";
            }
            if (!root && !"none".equals(state)) CrashLog.write(ctx, "root: " + state);
            Log.i("maOS", "root check: " + state);
            if (done != null) done.run();
        }, "maos-root-check").start();
    }
}
