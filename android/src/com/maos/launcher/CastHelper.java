package com.maos.launcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Method;

/**
 * TVs for the Diffusion app (Miracast), without Android's mirroring list.
 *
 * Connecting a wireless display is reserved to system apps, so maOS runs this
 * class as root (the console is rooted with Magisk), outside the app:
 *
 *   su -c "CLASSPATH=<maOS apk> app_process /system/bin com.maos.launcher.CastHelper scan"
 *
 *   scan               turns wireless display on, scans a few seconds and
 *                      prints the TVs found, as JSON:
 *                      [{"name":"...","address":"...","remembered":true}, ...]
 *                      (remembered: used before, Android keeps it)
 *   connect <address>  scans until that TV shows up, connects it, prints
 *                      "connected <name>", or "none" when it never showed up
 *   anything wrong     "error <message>"
 *
 * Android's display classes are hidden from apps: reached by reflection.
 */
public final class CastHelper {

    private static final long SCAN_MS = 6000;
    private static final long CONNECT_MS = 12000;

    public static void main(String[] args) {
        try {
            String mode = args.length > 0 ? args[0] : "scan";
            System.out.println("connect".equals(mode) && args.length > 1 ? connect(args[1]) : scan());
        } catch (Throwable t) {
            System.out.println("error " + t);
        }
        System.exit(0);
    }

    private static Class<?> global;
    private static Object dm;

    private static void start() throws Exception {
        Runtime.getRuntime().exec(new String[] { "settings", "put", "global", "wifi_display_on", "1" }).waitFor();
        Thread.sleep(300);
        global = Class.forName("android.hardware.display.DisplayManagerGlobal");
        dm = global.getMethod("getInstance").invoke(null);
        global.getMethod("startWifiDisplayScan").invoke(dm);
    }

    private static void stop() {
        try { global.getMethod("stopWifiDisplayScan").invoke(dm); } catch (Exception e) { /* gone */ }
    }

    private static Object[] displays() throws Exception {
        Object status = global.getMethod("getWifiDisplayStatus").invoke(dm);
        return (Object[]) call(status, "getDisplays");
    }

    private static boolean usable(Object d) throws Exception {
        return (Boolean) call(d, "isAvailable") && (Boolean) call(d, "canConnect");
    }

    private static String scan() throws Exception {
        start();
        try {
            Thread.sleep(SCAN_MS);
            JSONArray list = new JSONArray();
            for (Object d : displays()) {
                if (!usable(d)) continue;
                JSONObject o = new JSONObject();
                o.put("name", call(d, "getFriendlyDisplayName"));
                o.put("address", call(d, "getDeviceAddress"));
                o.put("remembered", call(d, "isRemembered"));
                list.put(o);
            }
            return list.toString();
        } finally {
            stop();
        }
    }

    private static String connect(String address) throws Exception {
        start();
        try {
            long end = System.currentTimeMillis() + CONNECT_MS;
            while (System.currentTimeMillis() < end) {
                Thread.sleep(500);
                for (Object d : displays()) {
                    if (!address.equalsIgnoreCase((String) call(d, "getDeviceAddress")) || !usable(d)) continue;
                    global.getMethod("connectWifiDisplay", String.class).invoke(dm, address);
                    return "connected " + call(d, "getFriendlyDisplayName");
                }
            }
            return "none";
        } finally {
            stop();
        }
    }

    private static Object call(Object target, String method) throws Exception {
        Method m = target.getClass().getMethod(method);
        return m.invoke(target);
    }
}
