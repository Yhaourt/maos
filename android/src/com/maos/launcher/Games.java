package com.maos.launcher;

import android.app.Activity;
import android.os.Environment;

import java.io.File;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Retro games' files. The games themselves run inside maOS (GameActivity,
 * its emulators built in: docs/EMULATORS.md).
 *
 * maOS's own folder, Android/data/com.maos.launcher/files: games in roms/,
 * box art in art/, saves in saves/<profile>/ (each profile its own), the
 * console's config.json. No permission needed on Android 10, whoever installed
 * maOS, and visible over a USB cable (file transfer). The old shared
 * /sdcard/maOS (consoles set up by cable before) is still read.
 *
 * The Bibliothèque (library.js) lists a profile's saves (listSaves)
 * and deletes them (deleteSave).
 */
class Games {

    private final Activity activity;

    Games(Activity activity) {
        this.activity = activity;
    }

    /** The old shared folder: /sdcard/maOS. */
    static File maosDir() {
        return new File(Environment.getExternalStorageDirectory(), "maOS");
    }

    /** maOS's own folder; set by MainActivity at start (getExternalFilesDir). */
    static volatile File home;

    static File gamesDir() {
        return home != null ? home : maosDir();
    }

    static boolean safeName(String s) {
        return s != null && s.matches("[A-Za-z0-9_.()\\[\\] -]+") && !s.contains("..") && !s.startsWith(".");   // not ".", not hidden
    }

    // ---------------------------------------------------------------- Saves ----
    // Named after the game file: "<game>.srm" for the game's own save,
    // "<game>.state" for the pause menu's save. (Older consoles' RetroArch
    // saves: "<game>.state1"... "<game>.state.auto", with "<file>.png"
    // thumbnails, deleted with them; their .srm is picked up by GameActivity.)
    // The DS (melonDS) writes its game's own save itself: "<game>.sav".

    private static final Pattern SAVE = Pattern.compile("(.+)\\.(?:srm|sav)");
    private static final Pattern STATE = Pattern.compile("(.+)\\.state(\\d*|\\.auto)");

    static File savesDir(String profile) {
        return new File(gamesDir(), "saves/" + profile);
    }

    /**
     * The profile's saves, as JSON: [{"path": "Tetris.state", "rom": "Tetris",
     * "kind": "save" | "state", "slot": 0 (-1 = auto), "size": bytes,
     * "time": ms}], newest first. "[]" when there are none.
     */
    String listSaves(String profile) {
        JSONArray out = new JSONArray();
        if (!safeName(profile)) return out.toString();
        java.util.List<JSONObject> found = new java.util.ArrayList<>();
        collect(savesDir(profile), "", 0, found);
        found.sort((a, b) -> Long.compare(b.optLong("time"), a.optLong("time")));
        for (JSONObject o : found) out.put(o);
        return out.toString();
    }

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
    static JSONObject describe(String name) {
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
}
