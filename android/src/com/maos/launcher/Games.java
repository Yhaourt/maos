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
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONObject;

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
 *
 * The home's manage mode (gamesheet.js) lists a profile's files there (listSaves) and
 * deletes them (deleteSave).
 */
class Games {

    static final String RETROARCH = "com.retroarch.aarch64";
    // Settings maOS sets itself in each profile's copy: the profile's saves,
    // and how a maOS console plays (one tap on the overlay's X quits to maOS,
    // closing a game quits RetroArch, the maOS touch controls).
    private static final String[][] MAOS_SETTINGS = {
        { "config_save_on_exit", "false" },        // RetroArch's own settings stay the reference
        { "quit_press_twice", "false" },
        { "quit_on_close_content", "1" },
        { "pause_nonactive", "true" },
        { "video_allow_rotate", "true" },
        { "input_overlay_enable", "true" },
        { "input_overlay_hide_in_menu", "true" },
        { "input_overlay", "/storage/emulated/0/maOS/overlay/maos-retropad.cfg" },
        { "log_to_file", "true" },                 // one log per game session, to understand a crash
        { "log_to_file_timestamp", "true" },
        { "log_dir", "/storage/emulated/0/maOS/logs" },
    };
    private static final String[] OWN_KEYS = {
        "savefile_directory", "savestate_directory", "config_save_on_exit", "quit_press_twice",
        "quit_on_close_content", "pause_nonactive", "video_allow_rotate", "input_overlay_enable",
        "input_overlay_hide_in_menu", "input_overlay", "log_to_file", "log_to_file_timestamp", "log_dir",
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

    static File maosDir() {
        return new File(Environment.getExternalStorageDirectory(), "maOS");
    }

    /**
     * maOS's own games folder (games in roms/, saves in saves/<profile>/):
     * Android/data/com.maos.launcher/files. No permission needed on Android
     * 10, whoever installed maOS, and visible over a USB cable (file
     * transfer). The old shared /sdcard/maOS/roms is still read (consoles set
     * up by cable before). Set by MainActivity at start.
     */
    static volatile File home;

    static File gamesDir() {
        return home != null ? home : maosDir();
    }

    private ApplicationInfo retroArch() {
        try {
            return activity.getPackageManager().getApplicationInfo(RETROARCH, 0);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    static boolean safeName(String s) {
        return s != null && s.matches("[A-Za-z0-9_.()\\[\\] -]+") && !s.contains("..") && !s.startsWith(".");   // not ".", not hidden
    }

    /** Close RetroArch if it runs in the background (maOS is in front then):
     *  it ignores a new game while it runs. */
    static void closeRetroArch(Context ctx) {
        android.app.ActivityManager am = (android.app.ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) am.killBackgroundProcesses(RETROARCH);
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
        closeRetroArch(activity);                // a RetroArch still running would ignore this game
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
                for (String[] kv : MAOS_SETTINGS) w.write(kv[0] + " = \"" + kv[1] + "\"\n");
                new File(maosDir(), "logs").mkdirs();
            }
            return out.getAbsolutePath();
        } catch (Exception e) {
            return null;
        }
    }

    // ---------------------------------------------------------------- Saves ----
    // RetroArch names them after the ROM: "<rom>.srm" for the game's own save,
    // "<rom>.state", "<rom>.state1"... "<rom>.state.auto" for save states (each
    // with an optional "<file>.png" thumbnail, deleted with it).

    private static final Pattern SAVE = Pattern.compile("(.+)\\.srm");
    private static final Pattern STATE = Pattern.compile("(.+)\\.state(\\d*|\\.auto)");

    private static File savesDir(String profile) {
        return new File(gamesDir(), "saves/" + profile);
    }

    /**
     * The profile's saves, as JSON: [{"path": "states/Tetris.state1",
     * "rom": "Tetris", "kind": "save" | "state", "slot": 1 (-1 = auto),
     * "size": bytes, "time": ms}], newest first. "[]" when there are none.
     */
    String listSaves(String profile) {
        JSONArray out = new JSONArray();
        if (!safeName(profile)) return out.toString();
        File base = savesDir(profile);
        java.util.List<JSONObject> found = new java.util.ArrayList<>();
        collect(base, "", 0, found);
        found.sort((a, b) -> Long.compare(b.optLong("time"), a.optLong("time")));
        for (JSONObject o : found) out.put(o);
        return out.toString();
    }

    /** Walks the folder (RetroArch may sort saves into sub-folders by core). */
    private static void collect(File dir, String prefix, int depth, java.util.List<JSONObject> found) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            String rel = prefix + f.getName();
            if (f.isDirectory()) {
                if (depth < 3) collect(f, rel + "/", depth + 1, found);
                continue;
            }
            JSONObject o = describe(f.getName());
            if (o == null) continue;
            try {
                o.put("path", rel);
                o.put("size", f.length());
                o.put("time", f.lastModified());
                found.add(o);
            } catch (Exception e) { /* skip it */ }
        }
    }

    /** {"rom", "kind", "slot"} for a save file's name, or null for anything else. */
    private static JSONObject describe(String name) {
        try {
            Matcher m = SAVE.matcher(name);
            if (m.matches()) return new JSONObject().put("rom", m.group(1)).put("kind", "save").put("slot", 0);
            m = STATE.matcher(name);
            if (m.matches()) {
                String n = m.group(2);
                int slot = n.isEmpty() ? 0 : ".auto".equals(n) ? -1 : Integer.parseInt(n);
                return new JSONObject().put("rom", m.group(1)).put("kind", "state").put("slot", slot);
            }
        } catch (Exception e) { /* not a save */ }
        return null;
    }

    /** Delete one of the profile's saves (a path from listSaves) and its thumbnail. */
    boolean deleteSave(String profile, String path) {
        if (!safeName(profile) || path == null) return false;
        try {
            File base = savesDir(profile).getCanonicalFile();
            File f = new File(base, path).getCanonicalFile();
            if (!f.getPath().startsWith(base.getPath() + File.separator)) return false;   // stays in the profile's folder
            if (!f.isFile() || describe(f.getName()) == null) return false;               // only save files
            new File(f.getPath() + ".png").delete();
            return f.delete();
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isOwnKey(String line) {
        for (String k : OWN_KEYS) {
            if (line.startsWith(k + " ") || line.startsWith(k + "=")) return true;
        }
        return false;
    }
}
