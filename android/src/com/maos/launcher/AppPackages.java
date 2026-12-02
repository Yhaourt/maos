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
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * App packages (docs/PACKAGES.md): one file, "<id>.mapp", made on the PC by
 * tools/pack-app.ps1, for a custom app of this console (a web app like the
 * home server's):
 *
 *   app.json     {"format": 1, "id", "name", "url", "colors": [a, b], "icon"}
 *   icon.svg / icon.png   the drawing in the middle of its tile (optional)
 *   cover.png    a picture covering its tile (optional)
 *
 * A package copied into maOS's apps folder (files/apps, by cable) is opened
 * the next time maOS lists its apps: it becomes the folder apps/<id>/ (the
 * same files), then the package file is deleted. A newer package of the same
 * app replaces it.
 */
final class AppPackages {

    static final String EXTENSION = ".mapp";
    private static final String[] FILES = { "app.json", "icon.svg", "icon.png", "cover.png" };
    private static final long MAX_ENTRY = 8L * 1024 * 1024;   // an app package holds a few pictures

    private AppPackages() { }

    private static File dir() {
        return new File(Games.gamesDir(), "apps");
    }

    /** Every packaged app, as JSON: [{...app.json, "files": ["icon.png", ...]}].
     *  Packages waiting are opened first. */
    static String list() {
        Packs.unpackAll();                 // a pack's apps first
        unpackAll();
        JSONArray out = new JSONArray();
        File[] dirs = dir().listFiles();
        if (dirs == null) return out.toString();
        for (File d : dirs) {
            File json = new File(d, "app.json");
            if (!d.isDirectory() || !json.isFile()) continue;
            try (InputStream in = new FileInputStream(json)) {
                JSONObject app = new JSONObject(new String(read(in), "UTF-8"));
                if (!d.getName().equals(app.optString("id"))) continue;
                JSONArray files = new JSONArray();
                for (String f : FILES) if (!f.equals("app.json") && new File(d, f).isFile()) files.put(f);
                out.put(app.put("files", files));
            } catch (Exception e) {
                Log.w("maOS", "app " + d.getName() + ": " + e);
            }
        }
        return out.toString();
    }

    /** Remove a packaged app (uninstall from the Bibliothèque). */
    static boolean delete(String id) {
        if (!validId(id)) return false;
        File d = new File(dir(), id);
        File[] files = d.listFiles();
        if (files != null) for (File f : files) f.delete();
        return d.delete();
    }

    private static boolean validId(String id) {
        return id != null && id.matches("[a-z0-9-]{1,64}");
    }

    private static void unpackAll() {
        File[] files = dir().listFiles();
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
        Map<String, byte[]> entries = new HashMap<>();
        try (ZipInputStream zip = new ZipInputStream(new FileInputStream(pkg))) {
            ZipEntry e;
            while ((e = zip.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                for (String f : FILES) if (f.equals(e.getName())) entries.put(f, read(zip));
            }
        }
        byte[] json = entries.get("app.json");
        if (json == null) throw new IOException("app.json missing");
        JSONObject app = new JSONObject(new String(json, "UTF-8"));
        String id = app.optString("id");
        if (!validId(id)) throw new IOException("bad id: " + id);
        if (!app.optString("url").matches("https?://.+")) throw new IOException("bad url");
        delete(id);                                      // a newer package replaces the app whole
        File d = new File(dir(), id);
        if (!d.mkdirs()) throw new IOException("cannot create " + d);
        for (Map.Entry<String, byte[]> en : entries.entrySet()) {
            try (OutputStream out = new FileOutputStream(new File(d, en.getKey()))) {
                out.write(en.getValue());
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
}
