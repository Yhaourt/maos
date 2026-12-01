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
        // Android's location indicator: a blue dot top right whenever an app
        // uses location, so for good with maOS (Wi-Fi network names).
        "device_config put privacy location_indicators_enabled false",
    };

    // Phone apps a console never uses, frozen ("pm disable-user": still
    // installed, back with "pm enable <package>") so they stop running in the
    // background: memory for the games. Re-applied at every maOS start (as
    // root), all enabled again by undo() when maOS is removed (the phone's own
    // home screen among them). A package not on this phone is skipped.
    // Kept on purpose: keyboard, settings, documents (file picker), Bluetooth,
    // sound, telephony and network services, Magisk.
    // Any change: restart the phone with it before shipping (docs/CRDROID.md).
    static final String[] FROZEN = {
        // crDroid's updater: an update replaces boot.img and Magisk with it
        // (root lost). crDroid is updated by hand instead (docs/CRDROID.md).
        "org.lineageos.updater",
        // MIUI (consoles still on it)
        "com.android.vending",               // Play Store (no account)
        "com.android.camera",
        "com.android.htmlviewer",
        "com.xiaomi.finddevice",
        "com.miui.cloudservice",
        "com.xiaomi.xmsf",                   // Xiaomi push
        "com.xiaomi.xmsfkeeper",
        "com.xiaomi.simactivate.service",
        "com.xiaomi.mircs",
        // crDroid / LineageOS (the family console; tested with a restart, 2026-11-30)
        "com.android.launcher3",             // its home screen: maOS is the home
        "org.lineageos.aperture",            // camera
        "org.lineageos.glimpse",             // gallery
        "org.lineageos.etar",                // calendar
        "com.android.contacts",
        "com.android.dialer",
        "com.android.messaging",
        "org.lineageos.jelly",               // browser
        "org.lineageos.twelve",              // music
        "org.lineageos.recorder",
        "com.android.calculator2",
        "com.android.deskclock",
        "com.caf.fmradio",
        "org.omnirom.logcat",
        "com.android.egg",                   // Android's easter egg
        "com.android.dreams.basic",          // screen savers
        "com.android.dreams.phototable",
        "com.android.wallpaper.livepicker",
        "com.android.bips",                  // printing
        "com.android.printservice.recommendation",
        "com.stevesoltys.seedvault",         // backups
        "org.calyxos.backup.contacts",
        "io.chaldeaprjkt.gamespace",         // crDroid's game overlay
        "org.omnirom.omnijaws",              // weather
        "com.libremobileos.freeform",        // floating windows
        "com.libremobileos.sidebar",
        "com.android.axion.axthemestore",
        "com.google.android.apps.googlecamera.fishfood",
        "org.protonaosp.columbus",           // back-tap gesture
        "com.android.settings.intelligence", // settings search
        "com.android.stk",                   // SIM toolkit
        "com.android.avatarpicker",
    };

    /** Everything, at maOS start. */
    static void apply(Context ctx) {
        settings(ctx, 1);
        java.util.List<String> all = new java.util.ArrayList<>(java.util.Arrays.asList(LANDSCAPE));
        for (String c : OTHERS) all.add(String.format(c, ctx.getPackageName()));
        for (String p : FROZEN) all.add("pm disable-user --user 0 " + p + " >/dev/null 2>&1");
        all.addAll(rootKeeper(ctx));
        // No "maOS was granted superuser rights" toast at every start: maOS's
        // Magisk rule without notification or log (a rule made in the Magisk
        // app has both; the root keeper makes them without).
        all.add("magisk --sqlite \"UPDATE policies SET notification=0, logging=0 WHERE uid="
                + android.os.Process.myUid() + "\" >/dev/null 2>&1");
        all.add("true");                       // a missing frozen app is not a failure
        Root.runAsync("system setup", all.toArray(new String[0]));
    }

    // The root keeper (tools/magisk-grant/maos-root.sh, shipped in the APK):
    // Magisk runs it at every boot, and it gives root back to maOS after a
    // reinstall (a new uid), so root is set up once per phone. Restarted only
    // when it is not there yet or changed (it pokes maOS when it grants).
    static final String KEEPER = "/data/adb/service.d/maos-root.sh";
    static final String KEEPER_PID = "/data/adb/maos-root.pid";

    private static java.util.List<String> rootKeeper(Context ctx) {
        java.util.List<String> c = new java.util.ArrayList<>();
        String body;
        try (java.io.InputStream in = ctx.getAssets().open("maos-root.sh")) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            body = out.toString("UTF-8");
        } catch (java.io.IOException e) {
            return c;
        }
        c.add("mkdir -p /data/adb/service.d");
        c.add("cat > " + KEEPER + ".new <<'MAOS_EOF'\n" + body + "MAOS_EOF");
        c.add("if ! cmp -s " + KEEPER + ".new " + KEEPER + " || ! kill -0 $(cat " + KEEPER_PID + " 2>/dev/null) 2>/dev/null; then " +
              "mv " + KEEPER + ".new " + KEEPER + "; chmod 755 " + KEEPER + "; " +
              "kill $(cat " + KEEPER_PID + " 2>/dev/null) 2>/dev/null; " +
              "(setsid sh " + KEEPER + " </dev/null >/dev/null 2>&1 &); " +
              "else rm " + KEEPER + ".new; fi");
        return c;
    }

    // ------------------------------------------------------ Game profile --
    // While a game is open (as root, nothing without it): both processor
    // clusters keep at least their middle clock and climb without delay, the
    // app in front (the game) gets a minimum boost, the GPU keeps at least its
    // middle power level. Every value is read from the phone (its own list of
    // clocks and GPU levels), so it fits other phones too.
    // crDroid's power service (LineageOS libperfmgr, /vendor/etc/powerhint.json)
    // writes its own defaults back after every touch: the clock floors and the
    // boost are written, then locked (read-only, which stops that service, not
    // root) while the game runs. Its "sustained performance" mode would cap the
    // big cores at 1.4 GHz on this phone: not used.
    // The values and modes it replaces are kept in GAME_SAVED and put back by
    // the undo, also at maOS's start (a game that never came back); a restart
    // of the phone resets them anyway. tools/perf.ps1 shows it ("profile").
    static final String GAME_SAVED = "/data/adb/maos/game-profile.saved";
    private static final String GAME_FLAG = "/data/local/tmp/maos-game-profile.on";   // readable by tools/perf.ps1

    private static final String[] GAME_ON = {
        "S=" + GAME_SAVED + "; mkdir -p /data/adb/maos",
        "C=/sys/devices/system/cpu/cpufreq; G=/sys/class/kgsl/kgsl-3d0; U=/dev/cpuctl/top-app",
        // The original values and modes, once (a second game before the undo keeps the first ones).
        "[ -f $S ] || for f in $C/policy*/scaling_min_freq $C/policy*/schedutil/up_rate_limit_us $C/policy*/schedutil/down_rate_limit_us "
            + "$U/cpu.uclamp.min $U/cpu.uclamp.latency_sensitive $G/min_pwrlevel; do [ -f $f ] && echo \"$f $(cat $f) $(stat -c %a $f)\"; done > $S",
        "mid() { awk '{print $(int(NF/2)+1)}' $1; }",                  // the middle of a list of clocks
        "lock() { [ -f $1 ] || return 0; chmod 644 $1; echo $2 > $1; chmod 444 $1; }",
        "for p in $C/policy*; do [ -f $p/scaling_available_frequencies ] && lock $p/scaling_min_freq $(mid $p/scaling_available_frequencies); "
            + "[ -f $p/schedutil/up_rate_limit_us ] && echo 0 > $p/schedutil/up_rate_limit_us; "
            + "[ -f $p/schedutil/down_rate_limit_us ] && echo 20000 > $p/schedutil/down_rate_limit_us; done",
        "lock $U/cpu.uclamp.min 40; [ -f $U/cpu.uclamp.latency_sensitive ] && echo 1 > $U/cpu.uclamp.latency_sensitive",
        "[ -f $G/num_pwrlevels ] && echo $(( $(cat $G/num_pwrlevels) / 2 )) > $G/min_pwrlevel",
        "touch " + GAME_FLAG + "; chmod 644 " + GAME_FLAG,
        "echo \"game profile on: cpu min $(cat $C/policy0/scaling_min_freq) / $(cat $C/policy4/scaling_min_freq 2>/dev/null), "
            + "top-app boost $(cat $U/cpu.uclamp.min 2>/dev/null), gpu min level $(cat $G/min_pwrlevel 2>/dev/null) of $(cat $G/num_pwrlevels 2>/dev/null)\"",
    };

    private static final String[] GAME_OFF = {
        "S=" + GAME_SAVED,
        "if [ -f $S ]; then while read f v m; do [ -n \"$m\" ] && chmod $m \"$f\"; echo \"$v\" > \"$f\"; done < $S; rm -f $S; fi",
        "rm -f " + GAME_FLAG,
        "true",
    };

    /** On when a game starts, off when maOS is back (and at maOS's start). */
    static void gameProfile(boolean on) {
        new Thread(() -> {
            String out = Root.run(on ? "game profile on" : "game profile off", on ? GAME_ON : GAME_OFF);
            if (out != null && !out.trim().isEmpty()) Log.i("maOS", out.trim());
        }).start();
    }

    /** Maintenance on: portrait; off: fixed landscape again. */
    static void maintenance(Context ctx, boolean on) {
        settings(ctx, on ? 0 : 1);
        Root.runAsync(on ? "portrait" : "landscape", on ? PORTRAIT : LANDSCAPE);
    }

    /**
     * Uninstall: back to a normal phone. Portrait and auto-rotate again; as
     * root, the frozen apps back and the battery script gone (charging on).
     * The root keeper stays when the user keeps things for a next install.
     */
    static void undo(Context ctx, boolean keepRoot) {
        ContentResolver cr = ctx.getContentResolver();
        put(() -> Settings.System.putInt(cr, Settings.System.USER_ROTATION, 0), "rotation");
        put(() -> Settings.System.putInt(cr, Settings.System.ACCELEROMETER_ROTATION, 1), "rotation");
        java.util.List<String> all = new java.util.ArrayList<>();
        all.add("wm set-fix-to-user-rotation default");
        all.add("device_config put privacy location_indicators_enabled true");
        for (String p : FROZEN) all.add("pm enable " + p + " >/dev/null 2>&1");
        all.add("kill $(cat /data/adb/maos/battery.pid 2>/dev/null) 2>/dev/null");
        all.add("rm -rf /data/adb/service.d/maos-battery.sh /data/adb/maos");
        all.add("B=/sys/class/power_supply/battery; [ -e $B/charging_enabled ] && echo 1 > $B/charging_enabled; " +
                "[ -e $B/input_suspend ] && echo 0 > $B/input_suspend");
        if (!keepRoot) {
            all.add("kill $(cat " + KEEPER_PID + " 2>/dev/null) 2>/dev/null");
            all.add("rm -f " + KEEPER + " " + KEEPER_PID);
        }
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
