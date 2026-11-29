package com.maos.launcher;

import java.lang.reflect.Method;

/**
 * Connects the TV (Miracast) without Android's mirroring list.
 *
 * Connecting a wireless display is reserved to system apps, so maOS runs this
 * class as root (the console is rooted with Magisk), outside the app:
 *
 *   su -c "CLASSPATH=<maOS apk> app_process /system/bin com.maos.launcher.CastHelper"
 *
 * It turns wireless display on, scans for a few seconds, then connects the TV
 * used last (Android remembers it), or the only TV around. It prints one line:
 *   connected <name>    done
 *   none                no TV found (is the TV on, with Screen Share?)
 *   choose              several new TVs: maOS opens Android's list instead
 *   error <message>
 *
 * Android's display classes are hidden from apps: reached by reflection.
 */
public final class CastHelper {

    private static final long SCAN_MS = 8000;

    public static void main(String[] args) {
        try {
            System.out.println(connect());
        } catch (Throwable t) {
            System.out.println("error " + t);
        }
        System.exit(0);
    }

    private static String connect() throws Exception {
        Runtime.getRuntime().exec(new String[] { "settings", "put", "global", "wifi_display_on", "1" }).waitFor();
        Thread.sleep(500);

        Class<?> globalClass = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object dm = globalClass.getMethod("getInstance").invoke(null);
        Method status = globalClass.getMethod("getWifiDisplayStatus");
        globalClass.getMethod("startWifiDisplayScan").invoke(dm);
        try {
            Object pick = null;
            long end = System.currentTimeMillis() + SCAN_MS;
            while (System.currentTimeMillis() < end) {
                Thread.sleep(500);
                Object[] displays = (Object[]) call(status.invoke(dm), "getDisplays");
                Object remembered = null, available = null;
                int availableCount = 0;
                for (Object d : displays) {
                    if (!(Boolean) call(d, "isAvailable") || !(Boolean) call(d, "canConnect")) continue;
                    availableCount++;
                    available = d;
                    if ((Boolean) call(d, "isRemembered")) remembered = d;
                }
                if (remembered != null) { pick = remembered; break; }
                // A single new TV: wait the whole scan, a remembered one may still show up.
                if (availableCount == 1) pick = available;
                else if (availableCount > 1) pick = "choose";
            }
            if (pick == null) return "none";
            if ("choose".equals(pick)) return "choose";
            String address = (String) call(pick, "getDeviceAddress");
            globalClass.getMethod("connectWifiDisplay", String.class).invoke(dm, address);
            return "connected " + call(pick, "getFriendlyDisplayName");
        } finally {
            globalClass.getMethod("stopWifiDisplayScan").invoke(dm);
        }
    }

    private static Object call(Object target, String method) throws Exception {
        return target.getClass().getMethod(method).invoke(target);
    }
}
