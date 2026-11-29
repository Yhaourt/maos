package com.maos.launcher;

/**
 * The console's system settings, re-applied by maOS at every start so that a
 * restart or an Android reset never undoes them. build.ps1 sets the same ones
 * once over USB; here they come back by themselves (the console is rooted:
 * these settings are out of reach of an app).
 *
 *   - landscape, fixed: games follow it, and screens that ask for portrait
 *     (Android's Cast list, its settings) stay landscape too
 *   - wireless display on: maOS can connect the TV (see CastHelper)
 *   - location on: needed to see Wi-Fi network names
 *   - location and storage permissions for maOS (Wi-Fi, games)
 */
final class SystemSetup {

    private SystemSetup() { }

    private static final String[] COMMANDS = {
        "settings put system accelerometer_rotation 0",
        "settings put system user_rotation 1",
        "wm set-fix-to-user-rotation enabled",
        "settings put global wifi_display_on 1",
        "settings put secure location_mode 3",
        "pm grant %1$s android.permission.ACCESS_FINE_LOCATION",
        "pm grant %1$s android.permission.READ_EXTERNAL_STORAGE",
        "pm grant %1$s android.permission.WRITE_EXTERNAL_STORAGE",
    };

    /** In the background: one root shell runs them all (nothing if not rooted). */
    static void apply(final String pkg) {
        new Thread(() -> {
            StringBuilder script = new StringBuilder();
            for (String c : COMMANDS) script.append(String.format(c, pkg)).append(" 2>/dev/null\n");
            try {
                Process p = Runtime.getRuntime().exec(new String[] { "su", "-c", script.toString() });
                java.io.InputStream out = p.getInputStream();
                while (out.read() != -1) { /* drain: su stops if its output is closed */ }
                android.util.Log.i("maOS", "system setup: su exit " + p.waitFor());
            } catch (Exception e) {
                android.util.Log.i("maOS", "system setup skipped (not rooted): " + e);
            }
        }).start();
    }
}
