package com.maos.launcher;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Free games from the Bibliothèque: the console downloads them for real, into
 * maOS's games folder (files/roms/<file>), where GameActivity runs them.
 *
 * Only games whose authors allow free redistribution are listed (ui/js/apps.js,
 * with their licence), and only from https. The file is checked against the
 * SHA-256 the catalog gives, so a changed or broken download is refused. A zip
 * is opened and its game file taken out.
 *
 * Progress goes to the UI through the listener as JSON:
 *   {"id": "...", "state": "progress", "percent": 0-100}
 *   {"id": "...", "state": "done"} / {"id": "...", "state": "error", "message": "..."}
 */
final class GameDownloads {

    interface Listener { void onEvent(String json); }

    private static final String[] GAME_EXTENSIONS = { ".nes", ".gb", ".gbc", ".gba", ".sfc", ".smc", ".md", ".bin", ".gen", ".sms", ".gg", ".nds" };

    private final Listener listener;
    private final Set<String> running = ConcurrentHashMap.newKeySet();

    GameDownloads(Listener listener) {
        this.listener = listener;
    }

    private static File romsDir() {
        return new File(Games.gamesDir(), "roms");
    }

    static boolean isGameFile(String file) {
        if (!Games.safeName(file)) return false;
        String f = file.toLowerCase();
        for (String ext : GAME_EXTENSIONS) if (f.endsWith(ext)) return true;
        return false;
    }

    /** The old shared folder (/sdcard/maOS/roms, consoles set up by cable), still read. */
    private static File oldRomsDir() {
        return new File(Games.maosDir(), "roms");
    }

    /** Every game file on the console, as JSON: [{"file": "zelda.nes", "size": bytes,
     *  "info": {...}, "images": ["cover", "title", "snap"]}] (info and images
     *  from its game package, see GamePackages). Packages waiting are opened first. */
    String list() {
        Packs.unpackAll();                 // a pack's games first, then they are opened like any package
        GamePackages.unpackAll();
        org.json.JSONArray out = new org.json.JSONArray();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (File dir : new File[] { romsDir(), oldRomsDir() }) {
            File[] files = dir.listFiles();
            if (files == null) continue;
            for (File f : files) {
                if (!f.isFile() || !isGameFile(f.getName()) || !seen.add(f.getName())) continue;
                try {
                    JSONObject entry = new JSONObject().put("file", f.getName()).put("size", f.length());
                    GamePackages.describe(entry, f.getName().substring(0, f.getName().lastIndexOf('.')));
                    out.put(entry);
                } catch (Exception ignored) { /* skip it */ }
            }
        }
        return out.toString();
    }

    /** True when the game file is on the console. */
    boolean has(String file) {
        return isGameFile(file) && (new File(romsDir(), file).isFile() || new File(oldRomsDir(), file).isFile());
    }

    /** Start a download (false: bad request, or already running). */
    boolean start(String id, String url, String file, String sha256) {
        if (id == null || url == null || !url.startsWith("https://") || !isGameFile(file)) return false;
        if (!running.add(id)) return false;
        new Thread(() -> {
            try {
                download(id, url, file, sha256);
                event(id, "done", -1, null);
            } catch (Exception e) {
                event(id, "error", -1, e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            } finally {
                running.remove(id);
            }
        }, "maos-download").start();
        return true;
    }

    /** Remove a game, with the pictures and info its package brought (its
     *  saves stay, in each profile's folder). */
    boolean delete(String file) {
        if (!isGameFile(file)) return false;
        boolean a = new File(romsDir(), file).delete();
        boolean b = new File(oldRomsDir(), file).delete();
        GamePackages.forget(file.substring(0, file.lastIndexOf('.')));
        return a || b;
    }

    private void download(String id, String url, String file, String sha256) throws Exception {
        File dir = romsDir();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("dossier des jeux introuvable");
        File part = new File(dir, file + ".part");
        HttpURLConnection c = open(url);
        long total = c.getContentLengthLong();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream raw = new BufferedInputStream(c.getInputStream())) {
            raw.mark(4);
            byte[] magic = new byte[2];
            int n = raw.read(magic);
            raw.reset();
            if (n == 2 && magic[0] == 'P' && magic[1] == 'K') {
                unzipGame(raw, part, digest, id, total);   // a zip: take the game out of it
            } else {
                try (OutputStream out = new FileOutputStream(part)) {
                    copy(raw, out, digest, id, total);
                }
            }
        }
        if (sha256 != null && !sha256.isEmpty() && !sha256.equalsIgnoreCase(hex(digest.digest()))) {
            part.delete();
            throw new IOException("le fichier téléchargé ne correspond pas");
        }
        File dest = new File(dir, file);
        if (dest.exists()) dest.delete();
        if (!part.renameTo(dest)) throw new IOException("impossible d'enregistrer le jeu");
    }

    private void unzipGame(InputStream raw, File part, MessageDigest digest, String id, long total) throws IOException {
        try (ZipInputStream zip = new ZipInputStream(raw)) {
            ZipEntry e;
            while ((e = zip.getNextEntry()) != null) {
                String name = new File(e.getName()).getName().toLowerCase();
                boolean game = false;
                for (String ext : GAME_EXTENSIONS) if (name.endsWith(ext)) game = true;
                if (e.isDirectory() || !game) continue;
                try (OutputStream out = new FileOutputStream(part)) {
                    copy(zip, out, digest, id, total > 0 ? Math.max(total, e.getSize()) : e.getSize());
                }
                return;
            }
        }
        throw new IOException("aucun jeu dans l'archive");
    }

    /** Follows redirects (GitHub release assets go to their storage). */
    private static HttpURLConnection open(String url) throws IOException {
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "maOS");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                if (next == null || !next.startsWith("https://")) throw new IOException("adresse de téléchargement refusée");
                url = next;
                continue;
            }
            if (code != 200) throw new IOException("le serveur a répondu " + code);
            return c;
        }
        throw new IOException("trop de redirections");
    }

    private void copy(InputStream in, OutputStream out, MessageDigest digest, String id, long total) throws IOException {
        byte[] buf = new byte[16384];
        long done = 0;
        int last = -1;
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            digest.update(buf, 0, n);
            done += n;
            if (done > 64L * 1024 * 1024) throw new IOException("fichier trop gros pour un jeu");   // retro games are small
            int percent = total > 0 ? (int) Math.min(99, done * 100 / total) : -1;
            if (percent != last) { last = percent; event(id, "progress", percent, null); }
        }
    }

    private void event(String id, String state, int percent, String message) {
        try {
            JSONObject o = new JSONObject().put("id", id).put("state", state);
            if (percent >= 0) o.put("percent", percent);
            if (message != null) o.put("message", message);
            listener.onEvent(o.toString());
        } catch (Exception ignored) { /* never */ }
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }
}
