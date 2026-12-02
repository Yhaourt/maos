package com.maos.launcher;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Game saves kept on the household's maOS server (server/maos-server.py),
 * when the console is linked to one. Optional: without a server nothing
 * happens and saves stay on the console only.
 *
 * Linked by its camera (ScanActivity reads the server's QR code, a one-time
 * code that pairAsync trades for the key: POST /v1/pair), or by cable
 * (tools/link-server.sh or .ps1):
 *   adb shell am start -n com.maos.launcher/.MainActivity
 *       --es maos_server_url https://... --es maos_server_key <key>
 *   adb shell am start -n com.maos.launcher/.MainActivity --ez maos_server_forget true
 * The key is never shown and stays in maOS's private settings; the interface
 * never sees it.
 *
 * Backup: every save file of every profile (saves/<profile>/, top level)
 * that the server does not have, or has older, is sent; after each game,
 * at maOS start and on demand. The profiles (names, colours) go too, so
 * a reset console finds its players back. A save deleted on the console is
 * deleted on the server (which keeps it aside).
 * Restore (on demand, admin): every save the server has and the console
 * does not is downloaded; nothing on the console is ever overwritten.
 *
 * Events to the interface as window.maosServerEvent(json): the state()
 * JSON, plus "profiles" after a restore.
 */
final class Backup {

    interface Listener { void onEvent(String json); }

    private final Context ctx;
    private final Listener listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean busy;
    private volatile String error = "";

    Backup(Context ctx, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
    }

    private SharedPreferences prefs() {
        return ctx.getSharedPreferences("maos", Context.MODE_PRIVATE);
    }

    String url() { return prefs().getString("serverUrl", ""); }
    String key() { return prefs().getString("serverKey", ""); }
    boolean linked() { return !url().isEmpty() && !key().isEmpty(); }

    // ------------------------------------------------------------ Linking ----

    /** From the PC (MainActivity.readToken). An https address, or http on this phone for tests. */
    void link(String url, String key) {
        url = url.trim().replaceAll("/+$", "");
        if (!(url.startsWith("https://") || url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost"))
                || key.trim().isEmpty()) {
            Log.w("maOS", "server: not linked (an https:// address and a key are needed)");
            return;
        }
        prefs().edit().putString("serverUrl", url).putString("serverKey", key.trim())
                .remove("serverConsole").remove("serverLast").apply();
        error = "";
        backupAsync();
    }

    /** The code of the server's QR code (ScanActivity) traded for this console's
     *  key; then linked as by cable. Says how it went as maosServerEvent with
     *  "paired" (the console's name) or "pairError" ("expired", "wait", "network"). */
    void pairAsync(String url, String code) {
        worker.execute(() -> {
            try {
                byte[] body = new JSONObject().put("code", code).put("device", device()).toString().getBytes(StandardCharsets.UTF_8);
                JSONObject got = new JSONObject(new String(post(url + "/v1/pair", body), StandardCharsets.UTF_8));
                link(url, got.getString("key"));
                emitPair("paired", got.optString("console"));
            } catch (HttpError e) {
                emitPair("pairError", e.code == 401 ? "expired" : e.code == 429 ? "wait" : "network");
            } catch (Exception e) {
                Log.w("maOS", "server: pairing: " + e);
                emitPair("pairError", "network");
            }
        });
    }

    /** A pack's code no pack on the console opens: asked to the server
     *  (POST /v1/redeem, docs/MPACK.md). The same answers as Packs.redeem, with
     *  "server": true and the number of games and apps to install from it;
     *  null without a server. Called off the UI thread. */
    String redeem(String code) {
        if (!linked()) return null;
        try {
            byte[] body = new JSONObject().put("code", code).toString().getBytes(StandardCharsets.UTF_8);
            JSONObject got = new JSONObject(new String(call("POST", "/v1/redeem", body, 0), StandardCharsets.UTF_8));
            JSONArray items = got.optJSONArray("items");
            return new JSONObject().put("state", "unlocked").put("id", got.optString("id")).put("name", got.optString("name"))
                    .put("server", true).put("count", items != null ? items.length() : 0).toString();
        } catch (HttpError e) {
            String what = e.code == 409 ? "used" : e.code == 410 ? "expired" : e.code == 429 ? "wait"
                    : e.code == 404 || e.code == 400 ? "unknown" : "network";
            return "{\"error\":\"" + what + "\"}";
        } catch (Exception e) {
            Log.w("maOS", "server: code: " + e);
            return "{\"error\":\"network\"}";
        }
    }

    private void emitPair(String field, String value) {
        try {
            JSONObject o = new JSONObject(state());
            o.put(field, value);
            listener.onEvent(o.toString());
        } catch (Exception ignored) { /* nothing to tell */ }
    }

    /**
     * Which phone this is, for the server (header X-Maos-Device, and the
     * pairing): a phone linked again, or reset, takes its earlier console back
     * instead of becoming a second one. A hash of the serial number (readable
     * by maOS as the device owner; it survives a reset), else of Android's id
     * for maOS; never the number itself. "" when neither can be read.
     */
    String device() {
        if (device != null) return device;
        String id = null;
        try { id = android.os.Build.getSerial(); } catch (Exception ignored) { /* not allowed */ }
        if (id == null || id.isEmpty() || android.os.Build.UNKNOWN.equals(id)) {
            id = android.provider.Settings.Secure.getString(ctx.getContentResolver(), android.provider.Settings.Secure.ANDROID_ID);
        }
        if (id == null || id.isEmpty()) return device = "";
        try {
            byte[] h = java.security.MessageDigest.getInstance("SHA-256").digest(("maos-device:" + id).getBytes(StandardCharsets.UTF_8));
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 16; i++) b.append(String.format("%02x", h[i]));
            return device = b.toString();
        } catch (Exception e) {
            return device = "";
        }
    }
    private volatile String device;

    /** A POST without the console's key (it has none yet): the pairing. */
    private static byte[] post(String url, byte[] body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "application/json");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body);
            }
            int code = c.getResponseCode();
            if (code / 100 != 2) throw new HttpError(code);
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[4096];
                for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
            }
            return buf.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    void forget() {
        prefs().edit().remove("serverUrl").remove("serverKey").remove("serverConsole").remove("serverLast").apply();
        error = "";
        emit(null);
    }

    /** {"linked", "host", "console", "busy", "last": ms of the last backup, "error"}; never the key. */
    String state() {
        try {
            JSONObject o = new JSONObject().put("linked", linked());
            if (linked()) {
                o.put("host", new URL(url()).getHost());
                o.put("console", prefs().getString("serverConsole", ""));
                o.put("busy", busy);
                o.put("last", prefs().getLong("serverLast", 0));
                o.put("error", error);
            }
            return o.toString();
        } catch (Exception e) {
            return "{\"linked\":false}";
        }
    }

    private void emit(JSONArray profiles) {
        try {
            JSONObject o = new JSONObject(state());
            if (profiles != null) o.put("profiles", profiles);
            listener.onEvent(o.toString());
        } catch (Exception ignored) { /* nothing to tell */ }
    }

    // ------------------------------------------------------------- Backup ----

    /** The interface's profiles (JSON list), sent with the next backup. */
    void setProfiles(String json) {
        try {
            new JSONArray(json);
        } catch (Exception e) {
            return;
        }
        if (json.equals(prefs().getString("serverProfiles", ""))) return;
        prefs().edit().putString("serverProfiles", json).putBoolean("serverProfilesSent", false).apply();
        backupAsync();
    }

    void backupAsync() {
        if (!linked()) return;
        worker.execute(() -> run("backup", this::backup));
    }

    void restoreAsync() {
        if (!linked()) return;
        worker.execute(() -> run("restore", this::restore));
    }

    /** A save deleted on the console: deleted on the server too (kept aside there). */
    void deleteAsync(String profile, String path) {
        if (!linked() || !Games.safeName(profile) || !Games.safeName(path)) return;
        worker.execute(() -> run("delete", () -> {
            call("DELETE", "/v1/saves/" + enc(profile) + "/" + enc(path), null, 0);
            call("DELETE", "/v1/saves/" + enc(profile) + "/" + enc(path + ".png"), null, 0);
            return null;
        }));
    }

    private interface Job { JSONArray run() throws Exception; }

    private void run(String what, Job job) {
        busy = true;
        emit(null);
        JSONArray profiles = null;
        try {
            profiles = job.run();
            error = "";
            if (!"delete".equals(what)) prefs().edit().putLong("serverLast", System.currentTimeMillis()).apply();
        } catch (Exception e) {
            Log.w("maOS", "server " + what + ": " + e);
            error = e instanceof HttpError && ((HttpError) e).code == 401 ? "key" : "network";
        }
        busy = false;
        emit(profiles);
    }

    private JSONArray backup() throws Exception {
        hello();
        Map<String, long[]> remote = remoteFiles();
        File root = new File(Games.gamesDir(), "saves");
        File[] profiles = root.listFiles();
        int sent = 0;
        if (profiles != null) {
            for (File p : profiles) {
                if (!p.isDirectory() || !Games.safeName(p.getName())) continue;
                File[] files = p.listFiles();
                if (files == null) continue;
                for (File f : files) {
                    if (!f.isFile() || !isSave(f.getName())) continue;
                    String rel = p.getName() + "/" + f.getName();
                    long[] r = remote.get(rel);
                    // Same size, same time (to the second: some file systems round it): already there.
                    if (r != null && r[0] == f.length() && Math.abs(r[1] - f.lastModified()) < 2000) continue;
                    put(rel, f);
                    sent++;
                }
            }
        }
        String json = prefs().getString("serverProfiles", "");
        if (!json.isEmpty() && !prefs().getBoolean("serverProfilesSent", false)) {
            call("PUT", "/v1/profiles", json.getBytes(StandardCharsets.UTF_8), 0);
            prefs().edit().putBoolean("serverProfilesSent", true).apply();
        }
        Log.i("maOS", "server backup: " + sent + " file(s) sent");
        return null;
    }

    private JSONArray restore() throws Exception {
        hello();
        Map<String, long[]> remote = remoteFiles();
        int got = 0;
        for (Map.Entry<String, long[]> e : remote.entrySet()) {
            String[] parts = e.getKey().split("/");
            if (parts.length != 2 || !Games.safeName(parts[0]) || !Games.safeName(parts[1]) || !isSave(parts[1])) continue;
            File dir = Games.savesDir(parts[0]);
            File f = new File(dir, parts[1]);
            if (f.exists()) continue;                     // the console's own copy wins
            byte[] data = call("GET", "/v1/saves/" + enc(parts[0]) + "/" + enc(parts[1]), null, 0);
            dir.mkdirs();
            File tmp = new File(dir, "." + parts[1] + ".part");
            try (OutputStream out = new FileOutputStream(tmp)) {
                out.write(data);
            }
            if (!tmp.renameTo(f)) { tmp.delete(); throw new java.io.IOException("cannot write " + f); }
            f.setLastModified(e.getValue()[1]);
            got++;
        }
        Log.i("maOS", "server restore: " + got + " file(s) received");
        return new JSONArray(new String(call("GET", "/v1/profiles", null, 0), StandardCharsets.UTF_8));
    }

    /** A save file, or the picture of one ("<save>.png"). */
    private static boolean isSave(String name) {
        if (!Games.safeName(name)) return false;
        if (name.endsWith(".png")) name = name.substring(0, name.length() - 4);
        return Games.describe(name) != null;
    }

    private void hello() throws Exception {
        JSONObject o = new JSONObject(new String(call("GET", "/v1/hello", null, 0), StandardCharsets.UTF_8));
        prefs().edit().putString("serverConsole", o.optString("console")).apply();
    }

    /** "<profile>/<file>" -> {size, mtime}. */
    private Map<String, long[]> remoteFiles() throws Exception {
        JSONArray files = new JSONObject(new String(call("GET", "/v1/saves", null, 0), StandardCharsets.UTF_8))
                .getJSONArray("files");
        Map<String, long[]> out = new HashMap<>();
        for (int i = 0; i < files.length(); i++) {
            JSONObject f = files.getJSONObject(i);
            out.put(f.getString("path"), new long[] { f.getLong("size"), f.getLong("mtime") });
        }
        return out;
    }

    private void put(String rel, File f) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream((int) f.length());
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
        }
        String[] parts = rel.split("/");
        call("PUT", "/v1/saves/" + enc(parts[0]) + "/" + enc(parts[1]), buf.toByteArray(), f.lastModified());
    }

    private static String enc(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
    }

    private static final class HttpError extends java.io.IOException {
        final int code;
        HttpError(int code) { super("HTTP " + code); this.code = code; }
    }

    private byte[] call(String method, String path, byte[] body, long mtime) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url() + path).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(60000);
            c.setRequestMethod(method);
            c.setRequestProperty("Authorization", "Bearer " + key());
            if (!device().isEmpty()) c.setRequestProperty("X-Maos-Device", device());   // which phone (see device())
            if (mtime > 0) c.setRequestProperty("X-Mtime", Long.toString(mtime));
            if (body != null) {
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream out = c.getOutputStream()) {
                    out.write(body);
                }
            }
            int code = c.getResponseCode();
            if (code / 100 != 2) throw new HttpError(code);
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[16384];
                for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
            }
            return buf.toByteArray();
        } finally {
            c.disconnect();
        }
    }
}
