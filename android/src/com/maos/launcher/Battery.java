package com.maos.launcher;

import android.util.Log;

/**
 * Battery care: a console stays plugged in, and a battery kept at 100 % wears
 * out fast. Charging stops at the limit (80 %) and starts again 5 % below.
 *
 * The phone's charger is driven through the kernel (root): maOS installs a
 * small script that Magisk runs at every boot (/data/adb/service.d), so the
 * limit holds even while a game runs or maOS restarts. The limit itself is in
 * /data/adb/maos/charge_limit (0 = off), written by maOS (Paramètres).
 */
final class Battery {

    private Battery() { }

    static final int DEFAULT_LIMIT = 80;

    private static final String DIR = "/data/adb/maos";
    private static final String SCRIPT = "/data/adb/service.d/maos-battery.sh";

    // Qualcomm kernels name the switch differently: the first one found is used.
    private static final String SCRIPT_BODY =
        "#!/system/bin/sh\n" +
        "# maOS battery care (installed by maOS, see Battery.java): stop charging at\n" +
        "# the limit in " + DIR + "/charge_limit, start again 5 % below. 0 = off.\n" +
        "echo $$ > " + DIR + "/battery.pid\n" +
        "B=/sys/class/power_supply/battery\n" +
        "set_charging() {\n" +
        "  if [ -e $B/charging_enabled ]; then echo $1 > $B/charging_enabled\n" +
        "  elif [ -e $B/battery_charging_enabled ]; then echo $1 > $B/battery_charging_enabled\n" +
        "  elif [ -e $B/input_suspend ]; then echo $((1 - $1)) > $B/input_suspend; fi\n" +
        "}\n" +
        "while true; do\n" +
        "  LIMIT=$(cat " + DIR + "/charge_limit 2>/dev/null)\n" +
        "  LIMIT=${LIMIT:-0}\n" +
        "  CAP=$(cat $B/capacity)\n" +
        "  if [ \"$LIMIT\" -le 0 ]; then set_charging 1\n" +
        "  elif [ \"$CAP\" -ge \"$LIMIT\" ]; then set_charging 0\n" +
        "  elif [ \"$CAP\" -le $((LIMIT - 5)) ]; then set_charging 1; fi\n" +
        "  sleep 60\n" +
        "done\n";

    /** At maOS start: the script is in place and running (rooted console only). */
    static void ensure() {
        new Thread(() -> {
            String out = SystemSetup.Root.run("battery",
                "mkdir -p " + DIR + " /data/adb/service.d",
                "[ -f " + DIR + "/charge_limit ] || echo " + DEFAULT_LIMIT + " > " + DIR + "/charge_limit",
                "cat > " + SCRIPT + " <<'MAOS_EOF'\n" + SCRIPT_BODY + "MAOS_EOF",
                "chmod 755 " + SCRIPT,
                // Already running since boot? Otherwise start it now, detached.
                // (a pid file: pgrep -f would find this very command line)
                "kill -0 $(cat " + DIR + "/battery.pid 2>/dev/null) 2>/dev/null || (setsid sh " + SCRIPT + " </dev/null >/dev/null 2>&1 &)",
                "echo switches: $(ls /sys/class/power_supply/battery | grep -E 'charging_enabled|input_suspend')");
            if (out != null) Log.i("maOS", "battery: " + out.trim());
        }).start();
    }

    /** Current limit in %, 0 when off, -1 when unavailable (not rooted). */
    static int limit() {
        String out = SystemSetup.Root.run("battery limit", "cat " + DIR + "/charge_limit 2>/dev/null || echo 0");
        if (out == null) return -1;
        try {
            return Integer.parseInt(out.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    /** 0 = off (charges to 100 %); the script picks it up within a minute. */
    static boolean setLimit(int percent) {
        int p = percent <= 0 ? 0 : Math.max(50, Math.min(percent, 100));
        return SystemSetup.Root.run("battery set", "mkdir -p " + DIR, "echo " + p + " > " + DIR + "/charge_limit") != null;
    }
}
