package com.maos.launcher;

import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Packs (docs/MPACK.md): "<id>.mpack", games and apps given together, maybe
 * behind a code. A pack copied into files/packs (by cable, later from the
 * server or maOS Admin) is opened the next time maOS lists its games or apps:
 *
 *   - no lock, or already unlocked: its packages go to files/roms (.mgame)
 *     and files/apps (.mapp), where GamePackages and AppPackages open them;
 *   - locked: kept in files/packs/<id>/ (pack.json, its packages, cover.png),
 *     shown nowhere (or as a padlock if its lock says "show": "locked")
 *     until a code is given: redeem().
 *
 * The console never makes codes; it checks them (Codes). What it unlocked,
 * and each code's uses on this console: files/unlocked.json
 *   {"<pack>": {"at": "2026-12-02T10:00:00", "uses": {"<code index>": 1}}}
 * Without a server, uses and expiry are this console's own (docs/MPACK.md).
 */
final class Packs {

    static final String EXTENSION = ".mpack";
    private static final long MAX_ENTRY = 600L * 1024 * 1024;     // an embedded DS game
    private static final Pattern ID = Pattern.compile("^[a-z0-9][a-z0-9-]{0,63}$");
    private static final Pattern ITEM = Pattern.compile("^[a-z0-9][a-z0-9-]{0,63}\\.(mgame|mapp)$");

    private Packs() { }

    static File dir() {
        return new File(Games.gamesDir(), "packs");
    }

    private static File stateFile() {
        return new File(Games.gamesDir(), "unlocked.json");
    }

    /** Open every pack waiting in files/packs. */
    static synchronized void unpackAll() {
        File[] files = dir().listFiles();
        if (files == null) return;
        for (File f : files) {
            if (!f.isFile() || !f.getName().endsWith(EXTENSION)) continue;
            try {
                open(f);
                if (!f.delete()) Log.w("maOS", "pack: could not delete " + f.getName());
                Log.i("maOS", "pack: " + f.getName() + " opened");
            } catch (Exception e) {
                Log.w("maOS", "pack: " + f.getName() + ": " + e);   // left there: copy a good one over it
            }
        }
    }

    private static void open(File pkg) throws Exception {
        String id = pkg.getName().substring(0, pkg.getName().length() - EXTENSION.length());
        if (!ID.matcher(id).matches()) throw new IOException("a pack is named <id>.mpack (lowercase, digits, -)");
        // Whole first, in a hidden folder: nothing shows unless the pack is good.
        File part = new File(dir(), "." + id + ".part");
        deleteTree(part);
        if (!part.mkdirs()) throw new IOException("cannot write " + part);
        JSONObject info = null;
        try {
            try (ZipInputStream zip = new ZipInputStream(new FileInputStream(pkg))) {
                ZipEntry e;
                while ((e = zip.getNextEntry()) != null) {
                    String name = e.getName();
                    if (e.isDirectory() || name.contains("/") || name.contains("\\")) continue;   // flat packs only
                    if (name.equals("pack.json")) {
                        info = new JSONObject(new String(read(zip, 256 * 1024), StandardCharsets.UTF_8));
                    } else if (name.equals("cover.png") || ITEM.matcher(name).matches()) {
                        copy(zip, new File(part, name), name.equals("cover.png") ? 8L * 1024 * 1024 : MAX_ENTRY);
                    }
                }
            }
            if (info == null || info.optInt("format") != 1 || !id.equals(info.optString("id"))
                    || info.optString("name").isEmpty() || info.optJSONArray("items") == null) {
                throw new IOException("its pack.json must have format 1, the id " + id + ", a name and items");
            }
            JSONArray items = info.getJSONArray("items");
            for (int i = 0; i < items.length(); i++) {
                String file = items.getJSONObject(i).optString("file");
                if (!file.isEmpty() && !new File(part, file).isFile()) throw new IOException(file + " is missing");
            }
            try (OutputStream out = new FileOutputStream(new File(part, "pack.json"))) {
                out.write(info.toString().getBytes(StandardCharsets.UTF_8));
            }
            File target = new File(dir(), id);
            deleteTree(target);                                         // a newer pack of the same id replaces it
            if (!part.renameTo(target)) throw new IOException("cannot keep " + target);
            if (info.optJSONObject("lock") == null || readState().has(id)) release(target);
        } finally {
            deleteTree(part);
        }
    }

    /** A pack's packages go where maOS opens them (its pack.json stays, as a record). */
    private static void release(File packDir) throws IOException {
        File[] files = packDir.listFiles();
        if (files == null) return;
        for (File f : files) {
            String name = f.getName();
            File to = name.endsWith(GamePackages.EXTENSION) ? new File(Games.gamesDir(), "roms")
                    : name.endsWith(AppPackages.EXTENSION) ? new File(Games.gamesDir(), "apps") : null;
            if (to == null) continue;
            if (!to.isDirectory() && !to.mkdirs()) throw new IOException("cannot write " + to);
            File dest = new File(to, name);
            if (!f.renameTo(dest)) {
                try (InputStream in = new FileInputStream(f)) {
                    copy(in, dest, MAX_ENTRY);
                }
                if (!f.delete()) Log.w("maOS", "pack: could not delete " + f);
            }
        }
    }

    /** The locked packs shown with a padlock ("show": "locked"), for the
     *  Boutique: [{"id", "name", "cover": true/false}]. */
    static synchronized String locked() {
        unpackAll();
        JSONArray out = new JSONArray();
        JSONObject state = readState();
        File[] dirs = dir().listFiles();
        if (dirs == null) return out.toString();
        for (File d : dirs) {
            JSONObject info = info(d);
            JSONObject lock = info != null ? info.optJSONObject("lock") : null;
            if (lock == null || state.has(d.getName()) || !"locked".equals(lock.optString("show"))) continue;
            try {
                out.put(new JSONObject().put("id", d.getName()).put("name", info.optString("name"))
                        .put("cover", new File(d, "cover.png").isFile()));
            } catch (Exception ignored) { /* skip it */ }
        }
        return out.toString();
    }

    /**
     * A code typed or scanned: the locked pack it opens, if any. Answers
     * {"state": "unlocked", "id", "name", "pending": [ids not on the console]}
     * or {"error": "format" | "unknown" | "used" | "expired"}. Slow on purpose
     * (PBKDF2): call it off the UI thread.
     */
    static synchronized String redeem(String code) {
        try {
            unpackAll();
            if (Codes.normalize(code) == null) return error("format");
            JSONObject state = readState();
            boolean used = false, expired = false;
            File[] dirs = dir().listFiles();
            for (File d : dirs == null ? new File[0] : dirs) {
                JSONObject info = info(d);
                JSONObject lock = info != null ? info.optJSONObject("lock") : null;
                JSONArray codes = lock != null ? lock.optJSONArray("codes") : null;
                if (codes == null) continue;
                String id = d.getName();
                for (int i = 0; i < codes.length(); i++) {
                    JSONObject c = codes.optJSONObject(i);
                    if (c == null || !Codes.matches(code, id, c.optString("hash"))) continue;
                    String expires = lock.optString("expires", "");
                    if (!expires.isEmpty() && today().compareTo(expires) > 0) { expired = true; continue; }
                    JSONObject pack = state.optJSONObject(id);
                    if (pack == null) pack = new JSONObject();
                    JSONObject uses = pack.optJSONObject("uses");
                    if (uses == null) uses = new JSONObject();
                    int n = uses.optInt(String.valueOf(i));
                    if (n >= c.optInt("uses", 1)) { used = true; continue; }
                    uses.put(String.valueOf(i), n + 1);
                    pack.put("uses", uses).put("at", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT).format(new Date()));
                    state.put(id, pack);
                    writeState(state);
                    release(d);
                    return new JSONObject().put("state", "unlocked").put("id", id).put("name", info.optString("name"))
                            .put("pending", pending(info)).toString();
                }
            }
            return error(expired ? "expired" : used ? "used" : "unknown");
        } catch (Exception e) {
            Log.w("maOS", "pack: code: " + e);
            return error("unknown");
        }
    }

    /** The packages a pack refers to without carrying them, not on the console yet. */
    private static JSONArray pending(JSONObject info) {
        JSONArray out = new JSONArray();
        JSONArray items = info.optJSONArray("items");
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            String id = it != null ? it.optString("id") : "";
            if (id.isEmpty() || !ID.matcher(id).matches()) continue;
            boolean here = "app".equals(it.optString("kind"))
                    ? new File(new File(Games.gamesDir(), "apps"), id).isDirectory()
                    : hasGame(id);
            if (!here) out.put(id);
        }
        return out;
    }

    private static boolean hasGame(String id) {
        File[] files = new File(Games.gamesDir(), "roms").listFiles();
        if (files == null) return false;
        for (File f : files) if (f.getName().startsWith(id + ".")) return true;
        return false;
    }

    private static String error(String what) {
        return "{\"error\":\"" + what + "\"}";
    }

    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date());
    }

    private static JSONObject info(File packDir) {
        if (!packDir.isDirectory() || packDir.getName().startsWith(".")) return null;
        File f = new File(packDir, "pack.json");
        try (InputStream in = new FileInputStream(f)) {
            JSONObject info = new JSONObject(new String(read(in, 256 * 1024), StandardCharsets.UTF_8));
            return packDir.getName().equals(info.optString("id")) ? info : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject readState() {
        try (InputStream in = new FileInputStream(stateFile())) {
            return new JSONObject(new String(read(in, 1024 * 1024), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static void writeState(JSONObject state) throws IOException {
        File tmp = new File(stateFile().getPath() + ".part");
        try (OutputStream out = new FileOutputStream(tmp)) {
            out.write(state.toString().getBytes(StandardCharsets.UTF_8));
        }
        if (!tmp.renameTo(stateFile())) throw new IOException("cannot write " + stateFile());
    }

    private static byte[] read(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        for (int n; (n = in.read(b)) > 0; ) {
            buf.write(b, 0, n);
            if (buf.size() > limit) throw new IOException("too big");
        }
        return buf.toByteArray();
    }

    private static void copy(InputStream in, File to, long limit) throws IOException {
        long total = 0;
        try (OutputStream out = new FileOutputStream(to)) {
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) {
                total += n;
                if (total > limit) throw new IOException(to.getName() + ": too big");
                out.write(b, 0, n);
            }
        }
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        if (f.exists() && !f.delete()) Log.w("maOS", "pack: could not delete " + f);
    }
}
