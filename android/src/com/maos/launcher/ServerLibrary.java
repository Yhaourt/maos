package com.maos.launcher;

import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The family's games and apps on the household's maOS server (its
 * "library", server/maos-server.py), shown in the Bibliothèque under "Sur le
 * serveur" and installed over Wi-Fi. Only when the console is linked (see
 * Backup, which holds the server's address and the key).
 *
 *   list:    GET /v1/library; each item's cover is kept in files/server-art/<id>.png
 *            (fetched again when its size changes); the items go to the UI as
 *            window.maosLibraryEvent({"items": [...]}) or ({"error": "..."}).
 *   install: GET /v1/library/<file> into files/roms (a game) or files/apps
 *            (an app), where maOS opens packages (GamePackages, AppPackages);
 *            progress as the Bibliothèque's downloads (maosDownloadEvent).
 */
final class ServerLibrary {

    interface Listener { void onEvent(String json); }

    private static final Pattern PACKAGE = Pattern.compile("[a-z0-9][a-z0-9-]{0,63}\\.(mgame|mapp)");
    private static final long MAX = 512L * 1024 * 1024;     // a DS game is up to 512 MB

    private final Backup server;
    private final Listener onList;
    private final Listener onDownload;
    private final ExecutorService lister = Executors.newSingleThreadExecutor();
    private final Set<String> running = ConcurrentHashMap.newKeySet();

    ServerLibrary(Backup server, Listener onList, Listener onDownload) {
        this.server = server;
        this.onList = onList;
        this.onDownload = onDownload;
    }

    static File artDir() {
        return new File(Games.gamesDir(), "server-art");
    }

    /** Fetch the list (false: no server). */
    boolean listAsync() {
        if (!server.linked()) return false;
        lister.execute(() -> {
            try {
                JSONArray items = new JSONObject(new String(get("/v1/library"), StandardCharsets.UTF_8)).getJSONArray("items");
                File art = artDir();
                art.mkdirs();
                for (int i = 0; i < items.length(); i++) {
                    JSONObject it = items.getJSONObject(i);
                    String id = it.optString("id");
                    long size = it.optLong("cover");
                    if (!Games.safeName(id) || size <= 0) continue;
                    File f = new File(art, id + ".png");
                    if (f.length() != size) {                     // new, or changed on the server
                        try {
                            byte[] png = get("/v1/library/" + enc(it.getString("file")) + "/cover");
                            try (OutputStream out = new FileOutputStream(f)) { out.write(png); }
                        } catch (Exception e) { Log.w("maOS", "library cover " + id + ": " + e); }
                    }
                    it.put("art", f.isFile());
                }
                onList.onEvent(new JSONObject().put("items", items).toString());
            } catch (Exception e) {
                Log.w("maOS", "library: " + e);
                try { onList.onEvent(new JSONObject().put("error", "network").toString()); } catch (Exception ignored) { }
            }
        });
        return true;
    }

    /** Install one package (false: refused, or already running). */
    boolean install(String id, String file) {
        if (!server.linked() || id == null || file == null || !PACKAGE.matcher(file).matches() || !running.add(id)) return false;
        new Thread(() -> {
            File dir = new File(Games.gamesDir(), file.endsWith(".mgame") ? "roms" : "apps");
            File part = new File(dir, "." + file + ".part");
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("dossier introuvable");
                HttpURLConnection c = open("/v1/library/" + enc(file));
                long total = c.getContentLengthLong();
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[65536];
                    long done = 0;
                    int last = -1;
                    for (int n; (n = in.read(buf)) > 0; ) {
                        out.write(buf, 0, n);
                        done += n;
                        if (done > MAX) throw new IOException("fichier trop gros");
                        int percent = total > 0 ? (int) Math.min(99, done * 100 / total) : -1;
                        if (percent != last) { last = percent; event(id, "progress", percent, null); }
                    }
                } finally {
                    c.disconnect();
                }
                File dest = new File(dir, file);
                if (dest.exists()) dest.delete();
                if (!part.renameTo(dest)) throw new IOException("impossible d'enregistrer");
                event(id, "done", -1, null);
            } catch (Exception e) {
                part.delete();
                event(id, "error", -1, e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            } finally {
                running.remove(id);
            }
        }, "maos-server-install").start();
        return true;
    }

    private void event(String id, String state, int percent, String message) {
        try {
            JSONObject o = new JSONObject().put("id", id).put("state", state);
            if (percent >= 0) o.put("percent", percent);
            if (message != null) o.put("message", message);
            onDownload.onEvent(o.toString());
        } catch (Exception ignored) { /* nothing to tell */ }
    }

    private static String enc(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
    }

    private HttpURLConnection open(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(server.url() + path).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setRequestProperty("Authorization", "Bearer " + server.key());
        if (!server.device().isEmpty()) c.setRequestProperty("X-Maos-Device", server.device());
        int code = c.getResponseCode();
        if (code != 200) { c.disconnect(); throw new IOException("le serveur a répondu " + code); }
        return c;
    }

    private byte[] get(String path) throws IOException {
        HttpURLConnection c = open(path);
        try (InputStream in = c.getInputStream()) {
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) {
                buf.write(b, 0, n);
                if (buf.size() > MAX) throw new IOException("réponse trop grosse");
            }
            return buf.toByteArray();
        } finally {
            c.disconnect();
        }
    }
}
