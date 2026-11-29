package com.maos.launcher;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Environment;

import java.io.File;

/**
 * Retro games: maOS starts RetroArch (installed next to it, allowed in kiosk
 * mode by Kiosk.java) straight into one game, then RetroArch's "Quit" brings
 * the console back to maOS.
 *
 * A game is a core (the emulated console, e.g. "fceumm" for the NES) and a
 * ROM file in /sdcard/maOS/roms. Cores are downloaded by RetroArch itself
 * (Online Updater): Android does not let other apps put them in place.
 */
class Games {

    static final String RETROARCH = "com.retroarch.aarch64";

    private final Activity activity;

    Games(Activity activity) {
        this.activity = activity;
    }

    static File romDir() {
        return new File(Environment.getExternalStorageDirectory(), "maOS/roms");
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
     *  storage maOS cannot read: if one is missing, RetroArch says so itself. */
    String check(String core, String rom) {
        ApplicationInfo ra = retroArch();
        if (ra == null) return "no-retroarch";
        if (!safeName(core) || !safeName(rom)) return "no-rom";
        return "ok";
    }

    /** Start the game; returns check()'s answer ("ok" when it started). */
    String launch(String core, String rom) {
        ApplicationInfo ra = retroArch();
        if (ra == null) return "no-retroarch";
        if (!safeName(core) || !safeName(rom)) return "no-rom";
        File romFile = new File(romDir(), rom);
        String sdcard = Environment.getExternalStorageDirectory().getAbsolutePath();
        String external = sdcard + "/Android/data/" + RETROARCH + "/files";
        Intent i = new Intent();
        i.setClassName(RETROARCH, "com.retroarch.browser.retroactivity.RetroActivityFuture");
        i.putExtra("ROM", romFile.getAbsolutePath());
        i.putExtra("LIBRETRO", ra.dataDir + "/cores/" + core + "_libretro_android.so");
        i.putExtra("CONFIGFILE", external + "/retroarch.cfg");
        i.putExtra("DATADIR", ra.dataDir);
        i.putExtra("APK", ra.sourceDir);
        i.putExtra("SDCARD", sdcard);
        i.putExtra("EXTERNAL", external);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        activity.startActivity(i);
        return "ok";
    }
}
