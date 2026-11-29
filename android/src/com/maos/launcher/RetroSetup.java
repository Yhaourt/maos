package com.maos.launcher;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * The "Jeux rétro" module, set up by the console itself (the installer only
 * installs maOS): when the module is on and something is missing, maOS
 *   1. puts its touch controls in /sdcard/maOS/overlay (shipped in the APK);
 *   2. downloads RetroArch from libretro's own server and installs it (maOS
 *      is the device owner: Android installs it without asking);
 *   3. downloads the cores the games need and hands them to RetroArch.
 * Over Wi-Fi, once, in the background. Progress reaches the UI as JSON:
 *   {"state": "retroarch"|"cores"|"done"|"error", "percent": 0-100, "message": "..."}
 *
 * Without device owner (no kiosk), RetroArch cannot be installed silently:
 * nothing happens, and the UI says games need RetroArch.
 */
final class RetroSetup {

    interface Listener { void onEvent(String json); }

    static final String RETROARCH_APK = "https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_aarch64.apk";
    static final String CORES_URL = "https://buildbot.libretro.com/nightly/android/latest/arm64-v8a/";
    static final String[] CORES = { "fceumm", "gambatte", "genesis_plus_gx" };   // NES, Game Boy, Mega Drive/Master System/Game Gear
    private static final String OVERLAY_VERSION = "1";

    private final Activity activity;
    private final Listener listener;
    private volatile boolean running;

    RetroSetup(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
    }

    private SharedPreferences prefs() {
        return activity.getSharedPreferences("maos", Context.MODE_PRIVATE);
    }

    private boolean owner() {
        DevicePolicyManager dpm = (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        return dpm != null && dpm.isDeviceOwnerApp(activity.getPackageName());
    }

    static boolean retroArchInstalled(Context ctx) {
        try {
            ctx.getPackageManager().getApplicationInfo(Games.RETROARCH, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    /** True when the console's config turns the module on (the default). */
    static boolean wanted() {
        JSONObject modules = Config.read().optJSONObject("modules");
        return modules == null || modules.optBoolean("retro", true);
    }

    /** Something to do? (cheap: no network) */
    boolean needed() {
        if (!wanted()) return false;
        if (!OVERLAY_VERSION.equals(prefs().getString("overlay", ""))) return true;
        if (!retroArchInstalled(activity)) return owner();
        for (String core : CORES) if (!prefs().getBoolean("core2." + core, false)) return true;
        return false;
    }

    /** In the background; safe to call often. */
    void ensure() {
        if (running || !needed()) return;
        running = true;
        new Thread(() -> {
            try {
                run();
            } catch (Exception e) {
                Log.i("maOS", "retro setup: " + e);
                event("error", -1, e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            } finally {
                running = false;
            }
        }, "maos-retro").start();
    }

    private void run() throws Exception {
        copyOverlay();
        if (!retroArchInstalled(activity)) {
            if (!owner()) return;
            File apk = new File(activity.getCacheDir(), "retroarch.apk");
            download(RETROARCH_APK, apk, "retroarch");
            install(apk);
            apk.delete();
        }
        grantStorage();
        firstStart();
        for (int i = 0; i < CORES.length; i++) {
            String core = CORES[i];
            if (prefs().getBoolean("core2." + core, false)) continue;
            event("cores", i * 100 / CORES.length, null);
            File so = new File(Games.maosDir(), "cores/" + core + "_libretro_android.so");
            downloadCore(core, so);
            // RetroArch copies the core into its own storage (Android lets
            // nobody else write there): its "sideload" screen, given the file.
            Intent i2 = new Intent();
            i2.setClassName(Games.RETROARCH, "com.retroarch.browser.debug.CoreSideloadActivity");
            i2.putExtra("LIBRETRO", so.getAbsolutePath());
            i2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i2);
            Thread.sleep(4000);
            backToMaos();                        // and RetroArch closed before the next one
            prefs().edit().putBoolean("core2." + core, true).apply();
        }
        event("done", 100, null);
    }

    // A RetroArch that never ran has not unpacked its files (fonts, shaders,
    // settings): its own menu does that, a game started directly stays white.
    private void firstStart() throws InterruptedException {
        File settings = new File(android.os.Environment.getExternalStorageDirectory(),
                "Android/data/" + Games.RETROARCH + "/files/retroarch.cfg");
        if (settings.isFile()) return;
        event("cores", 0, null);
        Intent menu = new Intent();
        menu.setClassName(Games.RETROARCH, "com.retroarch.browser.mainmenu.MainMenuActivity");
        menu.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(menu);
        for (int i = 0; i < 90 && !settings.isFile(); i++) Thread.sleep(1000);
        Thread.sleep(3000);                      // its last files
        backToMaos();
    }

    /** maOS in front, RetroArch closed (it ignores a new game while it runs). */
    private void backToMaos() throws InterruptedException {
        activity.startActivity(new Intent(activity, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
        Thread.sleep(1500);
        Games.closeRetroArch(activity);
    }

    // ------------------------------------------------------------- Steps ----

    private void copyOverlay() throws IOException {
        if (OVERLAY_VERSION.equals(prefs().getString("overlay", ""))) return;
        copyAssets(activity.getAssets(), "overlay", new File(Games.maosDir(), "overlay"));
        prefs().edit().putString("overlay", OVERLAY_VERSION).apply();
    }

    private static void copyAssets(AssetManager assets, String path, File dest) throws IOException {
        String[] children = assets.list(path);
        if (children == null || children.length == 0) {          // a file
            dest.getParentFile().mkdirs();
            try (InputStream in = assets.open(path); OutputStream out = new FileOutputStream(dest)) {
                copy(in, out, null);
            }
            return;
        }
        dest.mkdirs();
        for (String c : children) copyAssets(assets, path + "/" + c, new File(dest, c));
    }

    // RetroArch reads the games, the touch controls and the cores in /sdcard/maOS.
    private void grantStorage() {
        if (!owner()) return;
        DevicePolicyManager dpm = (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        ComponentName admin = new ComponentName(activity, AdminReceiver.class);
        for (String p : new String[] { Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE }) {
            try {
                dpm.setPermissionGrantState(admin, Games.RETROARCH, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
            } catch (Exception e) { /* older Android: RetroArch asks itself */ }
        }
    }

    /** As device owner, Android installs it without asking anyone. */
    private void install(File apk) throws Exception {
        event("retroarch", 99, "installation");
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(Games.RETROARCH);
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("retroarch", 0, apk.length())) {
                copy(in, out, null);
                session.fsync(out);
            }
            PendingIntent done = PendingIntent.getBroadcast(activity, id, new Intent("com.maos.launcher.INSTALLED"), 0);
            session.commit(done.getIntentSender());
        }
        for (int i = 0; i < 120 && !retroArchInstalled(activity); i++) Thread.sleep(1000);   // up to 2 minutes
        if (!retroArchInstalled(activity)) throw new IOException("RetroArch n'a pas pu être installé");
    }

    private void downloadCore(String core, File so) throws IOException {
        so.getParentFile().mkdirs();
        File zip = new File(activity.getCacheDir(), core + ".zip");
        download(CORES_URL + core + "_libretro_android.so.zip", zip, null);
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry e;
            while ((e = in.getNextEntry()) != null) {
                if (!e.getName().endsWith(".so")) continue;
                try (OutputStream out = new FileOutputStream(so)) { copy(in, out, null); }
                zip.delete();
                return;
            }
        }
        zip.delete();
        throw new IOException("cœur " + core + " introuvable");
    }

    private void download(String url, File dest, String state) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", "maOS");
        if (c.getResponseCode() != 200) throw new IOException("téléchargement refusé (" + c.getResponseCode() + ")");
        long total = c.getContentLengthLong();
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
            copy(in, out, state == null ? null : (done) -> {
                if (total > 0) event(state, (int) Math.min(98, done * 100 / total), null);
            });
        }
    }

    interface Progress { void at(long done); }

    private static void copy(InputStream in, OutputStream out, Progress progress) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long done = 0, lastReport = 0;
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            done += n;
            if (progress != null && done - lastReport > 512 * 1024) { lastReport = done; progress.at(done); }
        }
    }

    private int lastPercent = -1;
    private String lastState = "";

    private void event(String state, int percent, String message) {
        if (state.equals(lastState) && percent == lastPercent && message == null) return;
        lastState = state;
        lastPercent = percent;
        try {
            JSONObject o = new JSONObject().put("state", state);
            if (percent >= 0) o.put("percent", percent);
            if (message != null) o.put("message", message);
            listener.onEvent(o.toString());
        } catch (Exception ignored) { /* never */ }
    }
}
