package com.maos.launcher;

import android.Manifest;
import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Environment;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;

/**
 * Retro games: maOS starts RetroArch (installed next to it, allowed in kiosk
 * mode by Kiosk.java) straight into one game; its quit button brings the
 * console back to maOS.
 *
 * A game is a core (the emulated console, e.g. "fceumm" for the NES) and a
 * ROM file in /sdcard/maOS/roms. Cores are put in RetroArch by the PC (see
 * the README): Android does not let maOS do it.
 *
 * Saves belong to the maOS profile that plays: each launch writes
 * /sdcard/maOS/retroarch/<profile>.cfg, a copy of RetroArch's own settings
 * whose save folders are /sdcard/maOS/saves/<profile>/, and starts RetroArch
 * with it.
 */
class Games {

    static final String RETROARCH = "com.retroarch.aarch64";
    // Settings maOS sets itself in each profile's copy.
    private static final String[] OWN_KEYS = {
        "savefile_directory", "savestate_directory", "config_save_on_exit",
    };

    private final Activity activity;

    Games(Activity activity) {
        this.activity = activity;
    }

    /** As device owner: allow ourselves to write the profiles' settings and saves. */
    void prepare() {
        DevicePolicyManager dpm = (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        if (dpm == null || !dpm.isDeviceOwnerApp(activity.getPackageName())) return;
        ComponentName admin = new ComponentName(activity, AdminReceiver.class);
        for (String p : new String[] { Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE }) {
            try {
                dpm.setPermissionGrantState(admin, activity.getPackageName(), p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
            } catch (Exception e) { /* granted by build.ps1 instead */ }
        }
    }

    private static File maosDir() {
        return new File(Environment.getExternalStorageDirectory(), "maOS");
    }

    private ApplicationInfo retroArch() {
        try {
            return activity.getPackageManager().getApplicationInfo(RETROARCH, 0);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    private static boolean safeName(String s) {
        return s != null && s.matches("[A-Za-z0-9_.()\\[\\] -]+") && !s.contains("..");
    }

    /** "ok", "no-retroarch" or "no-rom" (bad name). The ROM and the core live in
     *  storage maOS does not check: if one is missing, RetroArch says so itself. */
    String check(String core, String rom, String profile) {
        if (retroArch() == null) return "no-retroarch";
        if (!safeName(core) || !safeName(rom) || !safeName(profile)) return "no-rom";
        return "ok";
    }

    /** Start the game for a profile; returns check()'s answer ("ok" when it started). */
    String launch(String core, String rom, String profile) {
        String status = check(core, rom, profile);
        if (!"ok".equals(status)) return status;
        ApplicationInfo ra = retroArch();
        String sdcard = Environment.getExternalStorageDirectory().getAbsolutePath();
        String external = sdcard + "/Android/data/" + RETROARCH + "/files";
        String config = profileConfig(new File(external, "retroarch.cfg"), profile);

        Intent i = new Intent();
        i.setClassName(RETROARCH, "com.retroarch.browser.retroactivity.RetroActivityFuture");
        i.putExtra("ROM", new File(new File(maosDir(), "roms"), rom).getAbsolutePath());
        i.putExtra("LIBRETRO", ra.dataDir + "/cores/" + core + "_libretro_android.so");
        i.putExtra("CONFIGFILE", config != null ? config : external + "/retroarch.cfg");
        i.putExtra("DATADIR", ra.dataDir);
        i.putExtra("APK", ra.sourceDir);
        i.putExtra("SDCARD", sdcard);
        i.putExtra("EXTERNAL", external);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        activity.startActivity(i);
        return "ok";
    }

    /**
     * Write the profile's settings: RetroArch's own ones (so changes made in
     * RetroArch apply to everyone) with the profile's save folders. Returns
     * its path, or null if it could not be written (then saves are shared).
     */
    private String profileConfig(File base, String profile) {
        try {
            File saves = new File(maosDir(), "saves/" + profile);
            File states = new File(saves, "states");
            states.mkdirs();
            File dir = new File(maosDir(), "retroarch");
            dir.mkdirs();
            File out = new File(dir, profile + ".cfg");
            try (Writer w = new OutputStreamWriter(new FileOutputStream(out), StandardCharsets.UTF_8)) {
                if (base.isFile()) {
                    try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(base), StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = r.readLine()) != null) {
                            if (!isOwnKey(line)) w.write(line + "\n");
                        }
                    }
                }
                w.write("savefile_directory = \"" + saves.getAbsolutePath() + "\"\n");
                w.write("savestate_directory = \"" + states.getAbsolutePath() + "\"\n");
                w.write("config_save_on_exit = \"false\"\n");   // RetroArch's own settings stay the reference
            }
            return out.getAbsolutePath();
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean isOwnKey(String line) {
        for (String k : OWN_KEYS) {
            if (line.startsWith(k + " ") || line.startsWith(k + "=")) return true;
        }
        return false;
    }
}
