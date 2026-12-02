package com.maos.launcher;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Downloads new versions of the maOS UI from the GitHub Releases of the
 * private repository, and installs them into the app's private storage.
 *
 * A release is a tag "vX.Y.Z" with an asset "maos-ui-X.Y.Z.zip" whose
 * root contains index.html and version.json (made by release.ps1).
 * The UI is installed in files/ui (swapped in through files/ui_new; files/ui_old
 * only exists during the swap, to put the old version back if it fails).
 */
final class Updater {

    interface Listener {
        void onStatus(String json);
    }

    static final String REPO = "maattisc/maos";
    static final String UNAVAILABLE = "unavailable";
    static final String TAG_PREFIX = "v";

    private final Context ctx;
    private final Listener listener;
    private final java.util.concurrent.atomic.AtomicBoolean running = new java.util.concurrent.atomic.AtomicBoolean();   // one check at a time
    private volatile String lastStatus = "{\"state\":\"idle\"}";
    /** True while something is in use (a game, an app): no shell install then,
     *  since it restarts maOS. The new shell waits, downloaded (pendingShell). */
    private final java.util.function.BooleanSupplier busy;
    private volatile boolean pendingShell;

    Updater(Context ctx, Listener listener, java.util.function.BooleanSupplier busy) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
        this.busy = busy;
    }

    /** A newer shell is downloaded and waits for nothing to be in use. */
    boolean shellWaiting() {
        return pendingShell;
    }

    // ---------------------------------------------------------- Settings ----

    private SharedPreferences prefs() {
        return ctx.getSharedPreferences("maos", Context.MODE_PRIVATE);
    }

    void setToken(String token) {
        prefs().edit().putString("githubToken", token.trim()).apply();
    }

    String lastStatus() {
        return lastStatus;
    }

    /** Version of the UI in use: the installed update if any, else the one in the APK. */
    String installedVersion() {
        try {
            File f = new File(ctx.getFilesDir(), "ui/version.json");
            InputStream in = f.exists() ? new FileInputStream(f) : ctx.getAssets().open("ui/version.json");
            return new JSONObject(readAll(in)).getString("version");
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    // ------------------------------------------------------------- Check ----

    void checkAsync() {
        if (!running.compareAndSet(false, true)) return;
        new Thread(() -> {
            try {
                check();
            } finally {
                running.set(false);
            }
        }, "maos-updater").start();
    }

    private void check() {
        // No key: anonymous (a public repository needs none). A private one
        // answers 404 then: "unavailable", in plain words on the console.
        String token = prefs().getString("githubToken", "");
        status("checking", null, null);
        try {
            // Every release: GitHub lists them by tag name, so all the interface
            // ones (v...) come before the shell ones (shell-v...). Read every page.
            JSONArray releases = new JSONArray();
            for (int page = 1; page <= 10; page++) {
                HttpURLConnection c = open("https://api.github.com/repos/" + REPO + "/releases?per_page=100&page=" + page,
                        token, "application/vnd.github+json");
                JSONArray part = new JSONArray(readAll(c.getInputStream()));
                for (int i = 0; i < part.length(); i++) releases.put(part.get(i));
                if (part.length() < 100) break;
            }

            // Newest published maOS release.
            JSONObject best = null;
            String bestVersion = "0.0.0";
            for (int i = 0; i < releases.length(); i++) {
                JSONObject r = releases.getJSONObject(i);
                String tag = r.optString("tag_name", "");
                if (r.optBoolean("draft") || r.optBoolean("prerelease") || !tag.startsWith(TAG_PREFIX)) continue;
                String v = tag.substring(TAG_PREFIX.length());
                if (v.equals(prefs().getString("brokenVersion", ""))) continue;   // it did not start here (Trial)
                if (compare(v, bestVersion) > 0) {
                    best = r;
                    bestVersion = v;
                }
            }
            // The interface first, put in place without restarting anything;
            // then the shell (rooted console or device owner), whose single
            // restart starts maOS on that new interface: one restart, not two.
            String installed = installedVersion();
            boolean uiNew = false;
            String uiError = null;
            if (best != null && compare(bestVersion, installed) > 0) {
                try {
                    String assetUrl = null;
                    JSONArray assets = best.getJSONArray("assets");
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.getJSONObject(i);
                        String name = a.optString("name");
                        if (name.startsWith("maos-ui-") && name.endsWith(".zip")) assetUrl = a.getString("url");
                    }
                    if (assetUrl == null) throw new IOException("la version " + bestVersion + " n'a pas de fichier maos-ui-*.zip");
                    status("downloading", bestVersion, null);
                    File zip = download(assetUrl, token, "maos-update.zip");
                    install(zip);
                    zip.delete();
                    uiNew = true;
                } catch (Exception e) {
                    uiError = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();   // the shell may still come
                }
            }

            updateShell(releases, token);   // installing: maOS restarts here, on the new interface
            // A new shell waits for nothing to be in use ("waiting", said): its
            // restart will start the new interface too, no "Redémarrer" before.
            if (pendingShell) return;
            if (uiError != null) throw new IOException(uiError);
            status(uiNew ? "ready" : "up-to-date", installedVersion(), null);
        } catch (Exception e) {
            String m = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            status(UNAVAILABLE.equals(m) ? "unavailable" : "error", null, m);
        }
    }

    // ------------------------------------------------------------- Shell ----
    // The Android shell (this app) has its own releases: tag "shell-vX.Y.Z"
    // with an asset "maos-shell-X.Y.Z.apk" (build.ps1 -Publish). On a rooted
    // console maOS installs it itself, no USB needed; Android checks it is
    // signed with the same key. Without root, it waits for build.ps1 -Install.

    static final String SHELL_TAG_PREFIX = "shell-v";

    String shellVersion() {
        try {
            return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    /**
     * Installs a newer shell (maOS restarts, on the interface check() just put
     * in place). Never while a game or an app is open: then it is downloaded
     * and waits (pendingShell). A failed install is remembered, so it is not
     * downloaded again and again.
     */
    private void updateShell(JSONArray releases, String token) {
        pendingShell = false;
        try {
            JSONObject best = null;
            String bestVersion = shellVersion();
            for (int i = 0; i < releases.length(); i++) {
                JSONObject r = releases.getJSONObject(i);
                String tag = r.optString("tag_name", "");
                if (r.optBoolean("draft") || r.optBoolean("prerelease") || !tag.startsWith(SHELL_TAG_PREFIX)) continue;
                String v = tag.substring(SHELL_TAG_PREFIX.length());
                if (compare(v, bestVersion) > 0) {
                    best = r;
                    bestVersion = v;
                }
            }
            if (best == null || bestVersion.equals(prefs().getString("shellFailed", ""))) return;
            String assetUrl = null;
            JSONArray assets = best.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                String name = a.optString("name");
                if (name.startsWith("maos-shell-") && name.endsWith(".apk")) assetUrl = a.getString("url");
            }
            boolean root = SystemSetup.Root.available();
            if (assetUrl == null || (!root && !Owner.is(ctx))) return;   // no apk, or no way to install it

            File apk = new File(ctx.getCacheDir(), "maos-shell.apk");
            String have = prefs().getString("shellDownloaded", "");
            if (!(apk.exists() && have.equals(bestVersion))) {
                prefs().edit().remove("shellDownloaded").apply();   // set again only once whole
                status("downloading", bestVersion, "système");
                apk = download(assetUrl, token, "maos-shell.apk");
                prefs().edit().putString("shellDownloaded", bestVersion).apply();
            }
            // Installing restarts maOS: never while a game or an app is open.
            // It waits; MainActivity asks again once nothing is in use.
            if (busy.getAsBoolean()) {
                pendingShell = true;
                status("waiting", bestVersion, "système");
                return;
            }
            pendingShell = false;
            status("installing", bestVersion, "système");
            if (root) {
                // Readable by the installer (root's "pm" reads the file itself).
                apk.setReadable(true, false);
                ctx.getCacheDir().setExecutable(true, false);
                SystemSetup.Root.run("shell update", "pm install -r -t '" + apk.getAbsolutePath() + "'");
            } else {
                Owner.install(ctx, apk, ctx.getPackageName());   // device owner: Android asks no one
                Thread.sleep(60000);
            }
            // On success maOS is killed and restarted by Android before getting here.
            apk.delete();
            prefs().edit().remove("shellDownloaded").apply();
            prefs().edit().putString("shellFailed", bestVersion).apply();
        } catch (Exception e) {
            android.util.Log.i("maOS", "shell update failed: " + e);
        }
    }

    // ----------------------------------------------------------- Network ----

    private static HttpURLConnection open(String url, String token, String accept) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        if (!token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("Accept", accept);
        c.setRequestProperty("User-Agent", "maOS");
        c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        int code = c.getResponseCode();
        if (code == 401 || code == 403) throw new IOException("GitHub refuse la clé (HTTP " + code + ")");
        if (code == 404) throw new IOException(UNAVAILABLE);   // private repository, no key
        if (code >= 400) throw new IOException("GitHub a répondu HTTP " + code);
        return c;
    }

    /**
     * GitHub answers an asset download with a redirect to its storage. The
     * redirect is followed by hand so the GitHub key is not sent there.
     */
    private File download(String assetUrl, String token, String fileName) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(assetUrl).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        if (!token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("Accept", "application/octet-stream");
        c.setRequestProperty("User-Agent", "maOS");
        int code = c.getResponseCode();
        InputStream in;
        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
            HttpURLConnection d = (HttpURLConnection) new URL(c.getHeaderField("Location")).openConnection();
            d.setConnectTimeout(15000);
            d.setReadTimeout(60000);
            d.setRequestProperty("User-Agent", "maOS");
            if (d.getResponseCode() >= 400) throw new IOException("téléchargement refusé (HTTP " + d.getResponseCode() + ")");
            in = d.getInputStream();
        } else if (code == 200) {
            in = c.getInputStream();
        } else {
            throw new IOException("téléchargement refusé (HTTP " + code + ")");
        }
        File out = new File(ctx.getCacheDir(), fileName);
        try (InputStream src = in; OutputStream dst = new FileOutputStream(out)) {
            copy(src, dst);
        }
        return out;
    }

    // ----------------------------------------------------------- Install ----

    private void install(File zip) throws IOException {
        File files = ctx.getFilesDir();
        File fresh = new File(files, "ui_new");
        File current = new File(files, "ui");
        File old = new File(files, "ui_old");
        deleteRecursively(fresh);
        unzip(zip, fresh);
        if (!new File(fresh, "index.html").exists() || !new File(fresh, "version.json").exists()) {
            deleteRecursively(fresh);
            throw new IOException("archive invalide : index.html ou version.json manquant");
        }
        deleteRecursively(old);
        if (current.exists() && !current.renameTo(old)) throw new IOException("impossible de remplacer l'ancienne version");
        if (!fresh.renameTo(current)) {
            old.renameTo(current);
            throw new IOException("impossible d'installer la nouvelle version");
        }
        // The old version is kept as the one to go back to (see Trial).
        File prev = new File(files, "ui_prev");
        deleteRecursively(prev);
        if (old.exists() && !old.renameTo(prev)) deleteRecursively(old);
        new File(current, TRIAL).createNewFile();
    }

    // ------------------------------------------------------------- Trial ----
    // A new interface is on trial until its page says it started
    // (MaOS.ready(), at the end of main.js). If it does not within TRIAL_MS
    // of loading (a broken release: a white or frozen page at the family's,
    // with nobody to repair it), maOS goes back to the previous version
    // (files/ui_prev), else to the one in the APK, and never installs that
    // version again (a newer one, yes).

    static final String TRIAL = ".trial";
    static final long TRIAL_MS = 15000;

    /** True while the installed interface has not proved it starts. */
    boolean onTrial() {
        return new File(ctx.getFilesDir(), "ui/" + TRIAL).exists();
    }

    /** Test the safety net: the installed interface goes back on trial. */
    boolean putOnTrial() {
        try {
            return new File(ctx.getFilesDir(), "ui").isDirectory() && new File(ctx.getFilesDir(), "ui/" + TRIAL).createNewFile();
        } catch (IOException e) {
            return false;
        }
    }

    /** The page started: the version is kept. */
    void confirm() {
        new File(ctx.getFilesDir(), "ui/" + TRIAL).delete();
    }

    /** The page did not start: back to the previous interface. */
    void rollBack() {
        String broken = installedVersion();
        File files = ctx.getFilesDir();
        File current = new File(files, "ui");
        File prev = new File(files, "ui_prev");
        deleteRecursively(current);
        if (prev.exists() && !prev.renameTo(current)) deleteRecursively(prev);   // else: the APK's own
        prefs().edit().putString("brokenVersion", broken).apply();
        android.util.Log.w("maOS", "update: " + broken + " did not start, back to " + installedVersion());
        CrashLog.write(ctx, "interface " + broken + " did not start within " + TRIAL_MS / 1000 + " s: back to " + installedVersion());
        status("rolled-back", installedVersion(), broken);
    }

    private static void unzip(File zip, File dest) throws IOException {
        String root = dest.getCanonicalPath() + File.separator;
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry e;
            while ((e = in.getNextEntry()) != null) {
                File f = new File(dest, e.getName());
                if (!f.getCanonicalPath().startsWith(root)) throw new IOException("chemin interdit dans l'archive");
                if (e.isDirectory()) {
                    f.mkdirs();
                } else {
                    f.getParentFile().mkdirs();
                    try (OutputStream out = new FileOutputStream(f)) {
                        copy(in, out);
                    }
                }
            }
        }
    }

    // ----------------------------------------------------------- Helpers ----

    private void status(String state, String version, String message) {
        try {
            JSONObject j = new JSONObject();
            j.put("state", state);
            if (version != null) j.put("version", version);
            if (message != null) j.put("message", message);
            lastStatus = j.toString();
        } catch (Exception ignored) {
            lastStatus = "{\"state\":\"" + state + "\"}";
        }
        listener.onStatus(lastStatus);
    }

    /** Compare "1.2.10" with "1.3.0": negative, zero or positive. */
    static int compare(String a, String b) {
        String[] x = a.split("\\.");
        String[] y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? parse(x[i]) : 0;
            int q = i < y.length ? parse(y[i]) : 0;
            if (p != q) return Integer.compare(p, q);
        }
        return 0;
    }

    private static int parse(String s) {
        try {
            return Integer.parseInt(s.replaceAll("[^0-9]", ""));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    private static String readAll(InputStream in) throws IOException {
        try (InputStream src = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(src, out);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void deleteRecursively(File f) {
        if (!f.exists()) return;
        File[] children = f.listFiles();
        if (children != null) for (File c : children) deleteRecursively(c);
        f.delete();
    }
}
