package com.maos.launcher;

import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Game packages (docs/PACKAGES.md): one file, "<id>.mgame", made on the
 * PC by tools/pack-game.ps1, that holds a game and everything about it:
 *
 *   game.json    {"format": 1, "id", "name", "platform", "rom", "year",
 *                 "developer", "publisher", "genre", "players", ...}
 *   <rom>        the game itself (e.g. "zelda.nes"), named "<id>.<ext>"
 *   cover.png    its box art (jaquette)
 *   title.png    its title screen (optional)
 *   snap.png     a screenshot (optional)
 *
 * A package copied into maOS's games folder (files/roms, by cable) is opened
 * the next time maOS lists its games: the game goes to roms/<id>.<ext>, the
 * pictures to art/<id>.png, art/<id>.title.png and art/<id>.snap.png, the
 * info to info/<id>.json; then the package file is deleted. A newer package
 * of the same game replaces it (its saves stay, they are per profile).
 */
final class GamePackages {

    static final String EXTENSION = ".mgame";
    private static final String[] IMAGES = { "cover", "title", "snap" };
    private static final long MAX_ENTRY = 64L * 1024 * 1024;   // retro games and pictures are small

    private GamePackages() { }

    /** Open every package waiting in the games folder. */
    static void unpackAll() {
        File roms = new File(Games.gamesDir(), "roms");
        File[] files = roms.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (!f.isFile() || !f.getName().toLowerCase().endsWith(EXTENSION)) continue;
            try {
                unpack(f);
                if (!f.delete()) Log.w("maOS", "package: could not delete " + f.getName());
                Log.i("maOS", "package: " + f.getName() + " opened");
            } catch (Exception e) {
                Log.w("maOS", "package: " + f.getName() + ": " + e);   // left there: copy a good one over it
            }
        }
    }

    private static void unpack(File pkg) throws Exception {
        // Read everything first: nothing is written unless the package is whole.
        // The pictures and the info in memory; game files (a DS game is up to
        // 512 MB) straight to a hidden file next to where they go.
        Map<String, byte[]> entries = new HashMap<>();
        Map<String, File> games = new HashMap<>();
        File home = Games.gamesDir();
        File roms = new File(home, "roms");
        try {
            try (ZipInputStream zip = new ZipInputStream(new FileInputStream(pkg))) {
                ZipEntry e;
                while ((e = zip.getNextEntry()) != null) {
                    if (e.isDirectory()) continue;
                    String name = e.getName();
                    if (name.contains("/") || name.contains("\\")) continue;   // flat packages only
                    if (GameDownloads.isGameFile(name)) {
                        File part = new File(roms, "." + name + ".part");
                        copyTo(zip, part);
                        games.put(name, part);
                    } else {
                        entries.put(name, read(zip));
                    }
                }
            }
            byte[] json = entries.get("game.json");
            if (json == null) throw new IOException("game.json missing");
            JSONObject info = new JSONObject(new String(json, "UTF-8"));
            String id = info.optString("id");
            String rom = info.optString("rom");
            if (!Games.safeName(id) || !id.matches("[a-z0-9-]+")) throw new IOException("bad id: " + id);
            if (!GameDownloads.isGameFile(rom) || !rom.startsWith(id + ".")) throw new IOException("bad rom: " + rom);
            File game = games.remove(rom);
            if (game == null) throw new IOException("rom missing: " + rom);
            File dest = new File(roms, rom);
            if (dest.exists()) dest.delete();
            if (!game.renameTo(dest)) throw new IOException("cannot write " + dest);
            finish(home, id, entries, json);
        } finally {
            for (File f : games.values()) f.delete();   // other game files in it, or a broken package
        }
    }

    private static void finish(File home, String id, Map<String, byte[]> entries, byte[] json) throws IOException {
        for (String kind : IMAGES) {
            File dest = new File(home, "art/" + id + (kind.equals("cover") ? "" : "." + kind) + ".png");
            byte[] png = entries.get(kind + ".png");
            if (png != null) write(dest, png); else dest.delete();   // an older package's picture goes
        }
        write(new File(home, "info/" + id + ".json"), json);
    }

    /** A game's info and pictures, added to its entry in the games list. */
    static void describe(JSONObject entry, String base) {
        File home = Games.gamesDir();
        File info = new File(home, "info/" + base + ".json");
        if (info.isFile()) {
            try (InputStream in = new FileInputStream(info)) {
                entry.put("info", new JSONObject(new String(read(in), "UTF-8")));
            } catch (Exception ignored) { /* listed without it */ }
        }
        org.json.JSONArray images = new org.json.JSONArray();
        for (String kind : IMAGES) {
            if (new File(home, "art/" + base + (kind.equals("cover") ? "" : "." + kind) + ".png").isFile()) images.put(kind);
        }
        try { entry.put("images", images); } catch (Exception ignored) { /* never */ }
    }

    /** Everything a game brought besides its file (uninstall). */
    static void forget(String base) {
        File home = Games.gamesDir();
        new File(home, "info/" + base + ".json").delete();
        for (String kind : IMAGES) {
            new File(home, "art/" + base + (kind.equals("cover") ? "" : "." + kind) + ".png").delete();
        }
    }

    private static final long MAX_GAME = 512L * 1024 * 1024;

    private static void copyTo(InputStream in, File dest) throws IOException {
        File dir = dest.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
        long n = 0;
        try (OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            for (int r; (r = in.read(buf)) > 0; ) {
                out.write(buf, 0, r);
                if ((n += r) > MAX_GAME) throw new IOException("game too big");
            }
        }
    }

    private static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            if (out.size() > MAX_ENTRY) throw new IOException("entry too big");
        }
        return out.toByteArray();
    }

    private static void write(File dest, byte[] data) throws IOException {
        File dir = dest.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
        File part = new File(dest.getPath() + ".part");
        try (OutputStream out = new FileOutputStream(part)) {
            out.write(data);
        }
        if (dest.exists()) dest.delete();
        if (!part.renameTo(dest)) throw new IOException("cannot write " + dest);
    }
}
