package com.maos.launcher;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.media.AudioManager;
import android.media.MediaRouter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.view.Display;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.File;
import java.math.BigInteger;
import java.security.SecureRandom;

/**
 * maOS shell: shows the maOS web UI full screen and acts as the home screen.
 *
 * The UI comes from the APK assets (assets/ui), or from an updated copy in
 * the app's private storage (files/ui) once maOS updates are installed.
 * Hardware info is exposed to the UI through the `MaOS` JavaScript bridge.
 *
 * Android gives that bridge to every frame, apps' iframes included. So the
 * methods that change the phone (kiosk, Wi-Fi, volume, brightness, games,
 * saves, TV, power, battery) need a key that only
 * the maOS page receives (window.maosKey, injected into the main frame).
 */
public class MainActivity extends Activity {

    static final long UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000L;   // check every 6 hours
    static final long FIRST_CHECK_DELAY_MS = 20 * 1000L;          // let Wi-Fi connect first

    private final String bridgeKey = new BigInteger(130, new SecureRandom()).toString(32);
    private WebView web;
    private Updater updater;
    private Backup backup;                 // saves on the household's server, if linked
    private ServerLibrary serverLibrary;   // the family's games and apps on that server
    private Kiosk kiosk;
    private Wifi wifi;
    private Games games;
    private GameDownloads downloads;
    private Controllers controllers;

    private void controllerEvent(String json) {
        runOnUiThread(() -> web.evaluateJavascript(
                "window.maosControllerEvent && window.maosControllerEvent(" + JSONObject.quote(json) + ")", null));
    }
    // A controller connected or gone (switched on, plugged in, asleep).
    private final android.hardware.input.InputManager.InputDeviceListener padListener =
            new android.hardware.input.InputManager.InputDeviceListener() {
        @Override public void onInputDeviceAdded(int id) {
            android.view.InputDevice d = android.view.InputDevice.getDevice(id);
            if (Pads.isController(d)) {
                try { controllerEvent(new JSONObject().put("state", "connected").put("name", d.getName()).toString()); }
                catch (Exception ignored) { /* never */ }
            }
        }
        @Override public void onInputDeviceRemoved(int id) {
            controllerEvent("{\"state\":\"disconnected\"}");
        }
        @Override public void onInputDeviceChanged(int id) { }
    };
    // Power button: maOS shows its lock screen when the screen goes off, and
    // again when it comes back on (in case the page was paused in between).
    private final BroadcastReceiver screenReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String fn = Intent.ACTION_SCREEN_OFF.equals(intent.getAction()) ? "maosScreenOff" : "maosScreenOn";
            web.evaluateJavascript("window." + fn + " && window." + fn + "()", null);
        }
    };

    // The media volume changed (the phone's buttons, or a game): the Volume
    // slider in Paramètres follows. Two ways in, as MIUI may not send the
    // broadcast: Android's own (hidden) broadcast, and the volume keys seen
    // by maOS itself (dispatchKeyEvent).
    private static final String VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";
    private final BroadcastReceiver volumeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            int stream = intent.getIntExtra("android.media.EXTRA_VOLUME_STREAM_TYPE", AudioManager.STREAM_MUSIC);
            if (stream == AudioManager.STREAM_MUSIC) sendVolume();
        }
    };
    private final Runnable sendVolumeLater = this::sendVolume;

    private int mediaVolume() {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        return max <= 0 ? 0 : Math.round(am.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / max);
    }

    private void sendVolume() {
        if (web != null) web.evaluateJavascript("window.maosVolumeEvent && window.maosVolumeEvent(" + mediaVolume() + ")", null);
    }

    // A controller (DualShock, GameSir...) in maOS's menus: its buttons become
    // words for the page, window.maosPad(word) (ui/js/pad.js); the page never
    // sees them as keys, so nothing scrolls or types by itself.
    private void padWord(String word) {
        if (web != null) web.evaluateJavascript("window.maosPad && window.maosPad('" + word + "')", null);
    }
    private final Pads.Repeater padRepeater = new Pads.Repeater(this::padWord);

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent event) {
        if (Pads.isPad(event.getSource()) && event.getAction() == MotionEvent.ACTION_MOVE) {
            padRepeater.motion(event);
            return true;
        }
        return super.dispatchGenericMotionEvent(event);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (Pads.isPad(event.getSource()) && event.getKeyCode() != KeyEvent.KEYCODE_BACK) {
            String word = Pads.menuWord(event.getKeyCode());
            boolean direction = word != null && (word.equals("up") || word.equals("down") || word.equals("left") || word.equals("right"));
            // Directions repeat while held; the other buttons act once.
            if (word != null && event.getAction() == KeyEvent.ACTION_DOWN && (event.getRepeatCount() == 0 || direction)) padWord(word);
            return true;
        }
        boolean handled = super.dispatchKeyEvent(event);   // Android changes the volume (and shows its panel)
        int key = event.getKeyCode();
        if (key == KeyEvent.KEYCODE_VOLUME_UP || key == KeyEvent.KEYCODE_VOLUME_DOWN) {
            handler.removeCallbacks(sendVolumeLater);
            handler.postDelayed(sendVolumeLater, 120);   // once the new level is set
        }
        return handled;
    }
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable periodicCheck = new Runnable() {
        @Override
        public void run() {
            updater.checkAsync();
            handler.postDelayed(this, UPDATE_INTERVAL_MS);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        CrashLog.install(this, "maOS");        // its Java crashes, in maOS's folder (logs/maos.log)
        CrashLog.collectNative(this);          // a game's native crash since the last start
        // Root still there? (lost after a crDroid update): told to the page as maosRootState(state).
        RootCheck.run(this, () -> runOnUiThread(() -> { if (web != null) web.evaluateJavascript(
                "window.maosRootState && window.maosRootState(" + JSONObject.quote(RootCheck.state()) + ")", null); }));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#F4F5F8"));      // the UI's --bg: no flash at start
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        web.setWebViewClient(new WebViewClient() {         // keep every page inside maOS
            @Override
            public void onPageFinished(WebView view, String url) {
                // Only the maOS page itself (file://) gets the bridge key.
                if (url != null && url.startsWith("file://")) {
                    view.evaluateJavascript("window.maosKey = '" + bridgeKey + "'", null);
                    // The front camera's notch on the left: the page leaves it room (maos.css, "Camera notch").
                    view.evaluateJavascript("document.documentElement.style.setProperty('--cutout-left', '" + cutoutLeftCss() + "px')", null);
                }
            }

            // The maOS window only ever shows maOS: an app page in its frame
            // (Elon...) cannot send the whole window elsewhere (top.location),
            // which would leave the kiosk stuck on it.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                return request.isForMainFrame() && !"file".equals(request.getUrl().getScheme());
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "MaOS");
        setContentView(web);

        // Update events are forwarded to the UI as window.maosUpdateEvent(json).
        updater = new Updater(this, json -> runOnUiThread(() -> web.evaluateJavascript(
                "window.maosUpdateEvent && window.maosUpdateEvent(" + JSONObject.quote(json) + ")", null)),
                () -> fromGame || appOpen);   // a game or an app in use: no restart
        // Saves on the household's server: its events go to the UI as window.maosServerEvent(json).
        backup = new Backup(this, json -> runOnUiThread(() -> web.evaluateJavascript(
                "window.maosServerEvent && window.maosServerEvent(" + JSONObject.quote(json) + ")", null)));
        handler.postDelayed(() -> backup.backupAsync(), 30000);   // at start, once Wi-Fi is up
        if (!fromGame) SystemSetup.gameProfile(false);   // a game profile left on (maOS restarted meanwhile)
        readToken(getIntent());
        kiosk = new Kiosk(this);
        // Wi-Fi events are forwarded to the UI as window.maosWifiEvent(json).
        wifi = new Wifi(this, json -> runOnUiThread(() -> web.evaluateJavascript(
                "window.maosWifiEvent && window.maosWifiEvent(" + JSONObject.quote(json) + ")", null)));
        wifi.prepare();
        games = new Games(this);
        // Bibliothèque downloads: progress goes to the UI as window.maosDownloadEvent(json).
        downloads = new GameDownloads(json -> runOnUiThread(() -> web.evaluateJavascript(
                "window.maosDownloadEvent && window.maosDownloadEvent(" + JSONObject.quote(json) + ")", null)));
        // The server's games and apps: the list as window.maosLibraryEvent(json),
        // installs as the Bibliothèque's downloads.
        serverLibrary = new ServerLibrary(backup,
                json -> runOnUiThread(() -> web.evaluateJavascript("window.maosLibraryEvent && window.maosLibraryEvent(" + JSONObject.quote(json) + ")", null)),
                json -> runOnUiThread(() -> web.evaluateJavascript("window.maosDownloadEvent && window.maosDownloadEvent(" + JSONObject.quote(json) + ")", null)));
        // Controllers: pairing events and controllers coming and going go to
        // the UI as window.maosControllerEvent(json).
        controllers = new Controllers(this, on -> runOnUiThread(() -> kiosk.allowPairingDialog(on)), this::controllerEvent);
        ((android.hardware.input.InputManager) getSystemService(Context.INPUT_SERVICE)).registerInputDeviceListener(padListener, handler);

        loadUi();
        hideSystemUi();
        handler.postDelayed(periodicCheck, FIRST_CHECK_DELAY_MS);

        IntentFilter screen = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        screen.addAction(Intent.ACTION_SCREEN_ON);
        registerReceiver(screenReceiver, screen);
        registerReceiver(volumeReceiver, new IntentFilter(VOLUME_CHANGED));
        // Connected (just installed and put on Wi-Fi, or back after a cut):
        // look for updates now, not hours later.
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null) cm.registerDefaultNetworkCallback(networkCallback);
        ((DisplayManager) getSystemService(Context.DISPLAY_SERVICE)).registerDisplayListener(castListener, handler);
        Games.home = getExternalFilesDir(null);  // maOS's own games folder (docs/EMULATORS.md)
        Owner.prepare(this);                   // own permissions, location (device owner)
        if (Owner.is(this)) Owner.askMissing(this);   // granted silently (auto-grant policy)
        SystemSetup.apply(this);               // landscape & co, whatever happened since
        Battery.ensure();                      // charge limit script (rooted console)
    }

    // The console got a network: look for updates right away (the
    // first start is often before Wi-Fi). Called once per new connection.
    private final ConnectivityManager.NetworkCallback networkCallback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
            handler.postDelayed(() -> {
                updater.checkAsync();
            }, 5000);                            // let it settle (DNS, captive checks)
        }
    };

    // A TV joins or leaves (screen mirroring): tell the page.
    private final DisplayManager.DisplayListener castListener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) { castChanged(); }
        @Override public void onDisplayRemoved(int id) { castChanged(); }
        @Override public void onDisplayChanged(int id) { }
    };

    // True while Android's mirroring list (portrait) is open over maOS.
    private boolean castPicking = false;

    private void castChanged() {
        if (web != null) web.evaluateJavascript("window.maosCastEvent && window.maosCastEvent('change')", null);
        // The TV is connected: come straight back to maOS (landscape on the TV
        // too), closing the list above it in the maOS task.
        DisplayManager dm = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
        if (castPicking && dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION).length > 0) {
            castPicking = false;
            startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP));
        }
    }

    /**
     * The read-only GitHub key is sent once from the PC by build.ps1:
     *   adb shell am start -n com.maos.launcher/.MainActivity --es maos_github_token <key>
     */
    private static final int SCAN_SERVER = 7;   // ScanActivity: the server's QR code
    private static final int SCAN_CODE = 8;     // ScanActivity: a pack's code (docs/MPACK.md)

    /** A pack's code checked off the UI thread (PBKDF2 takes a moment); the
     *  answer goes to the interface as window.maosCodeEvent(json). */
    private void redeemCode(String code) {
        new Thread(() -> {
            String json = Packs.redeem(code);
            if (json.contains("\"unknown\"")) {              // no pack here: the server's packs, if linked
                String server = backup.redeem(code);
                if (server != null) json = server;
            }
            final String answer = json;
            runOnUiThread(() -> web.evaluateJavascript(
                    "window.maosCodeEvent && window.maosCodeEvent(" + JSONObject.quote(answer) + ")", null));
        }, "maos-code").start();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == SCAN_SERVER && result == RESULT_OK && data != null) {
            backup.pairAsync(data.getStringExtra(ScanActivity.EXTRA_URL), data.getStringExtra(ScanActivity.EXTRA_CODE));
        }
        if (request == SCAN_CODE && result == RESULT_OK && data != null) {
            redeemCode(data.getStringExtra(ScanActivity.EXTRA_CODE));
        }
    }

    private void readToken(Intent intent) {
        String token = intent != null ? intent.getStringExtra("maos_github_token") : null;
        if (token != null && !token.trim().isEmpty()) {
            updater.setToken(token);
            intent.removeExtra("maos_github_token");
            updater.checkAsync();
        }
        // The household's maOS server, linked by cable (tools/link-server.ps1, see Backup).
        String server = intent != null ? intent.getStringExtra("maos_server_url") : null;
        String serverKey = intent != null ? intent.getStringExtra("maos_server_key") : null;
        if (server != null && serverKey != null) {
            intent.removeExtra("maos_server_url");
            intent.removeExtra("maos_server_key");
            backup.link(server, serverKey);
        }
        if (intent != null && intent.getBooleanExtra("maos_server_forget", false)) {
            intent.removeExtra("maos_server_forget");
            backup.forget();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        readToken(intent);
        // Check the update safety net (Updater, "Trial"): put the interface in
        // use back on trial and reload it. An interface that never says it
        // started (older than 0.9.54) is then replaced by the previous one.
        //   adb shell am start -n com.maos.launcher/.MainActivity --ez maos_trial_test true
        if (intent != null && intent.getBooleanExtra("maos_trial_test", false)) {
            intent.removeExtra("maos_trial_test");
            if (updater.putOnTrial()) loadUi();
        }
        // The maOS installer added games or changed the config over USB: reload
        // the page so its library and catalog are read again.
        //   adb shell am start -n com.maos.launcher/.MainActivity --ez maos_reload true
        if (intent != null && intent.getBooleanExtra("maos_reload", false)) {
            intent.removeExtra("maos_reload");
            loadUi();
        }
        // The maOS installer is uninstalling maOS: undo the kiosk and, on a
        // rooted console, what maOS set as root (battery script, frozen apps),
        // before it removes the device owner and maOS itself.
        //   adb shell am start -n com.maos.launcher/.MainActivity --ez maos_uninstall true
        if (intent != null && intent.getBooleanExtra("maos_uninstall", false)) {
            intent.removeExtra("maos_uninstall");
            kiosk.release();
            SystemSetup.undo(this, intent.getBooleanExtra("maos_keep_root", false));
        }
        // The root keeper (maos-root.sh) just gave root to this maOS (it was
        // reinstalled): set up what needs root now rather than at next start.
        if (intent != null && intent.getBooleanExtra("maos_root", false)) {
            intent.removeExtra("maos_root");
            SystemSetup.apply(this);
            Battery.ensure();
        }
        // "Revenir à maOS" (the maintenance notification): the maintenance ends.
        if (intent != null && intent.getBooleanExtra(Kiosk.END_MAINTENANCE, false)) {
            intent.removeExtra(Kiosk.END_MAINTENANCE);
            // Once maOS is in front again (the lock needs it there).
            if (kiosk.isPaused()) handler.postDelayed(() -> {
                kiosk.resume();
                web.evaluateJavascript("window.maosMaintenanceEnded && window.maosMaintenanceEnded()", null);
            }, 400);
        }
    }

    /** Width of the camera notch on the left edge, in CSS pixels (0 if none). */
    private int cutoutLeftCss() {
        android.view.WindowInsets insets = getWindow().getDecorView().getRootWindowInsets();
        android.view.DisplayCutout cut = insets != null ? insets.getDisplayCutout() : null;
        if (cut == null) return 0;
        return Math.round(cut.getSafeInsetLeft() / getResources().getDisplayMetrics().density);
    }

    /** Load the interface; a new one on trial must say it started (Updater, "Trial"). */
    private void loadUi() {
        appOpen = false;                       // a fresh page has no app open
        web.loadUrl(uiUrl());
        handler.removeCallbacks(trialCheck);
        if (updater.onTrial()) handler.postDelayed(trialCheck, Updater.TRIAL_MS);
    }
    private final Runnable trialCheck = () -> {
        if (!updater.onTrial()) return;
        updater.rollBack();                    // it did not start: the previous one
        loadUi();
    };

    /** Updated UI in private storage if present, otherwise the one shipped in the APK. */
    private String uiUrl() {
        File updated = new File(getFilesDir(), "ui/index.html");
        return updated.exists() ? "file://" + updated.getAbsolutePath() : "file:///android_asset/ui/index.html";
    }

    /** Hide the status and navigation bars; a swipe shows them only briefly. */
    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    private void openAndroidSettings() {
        startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    // Screen off or maintenance in the Android settings: pause the page (its
    // timers and the apps' polling); it resumes when maOS is visible again.
    @Override
    protected void onStart() {
        super.onStart();
        web.onResume();
        web.resumeTimers();
    }

    @Override
    protected void onStop() {
        web.onPause();
        web.pauseTimers();
        super.onStop();
    }

    private volatile boolean fromGame;     // a game was started (its own process, see GameActivity)
    private volatile boolean appOpen;      // an app is open in the page (Bridge.setAppOpen)

    /** Nothing in use any more: a shell update that waited installs now. */
    private void idleAgain() {
        if (!fromGame && !appOpen && updater.shellWaiting()) handler.postDelayed(() -> updater.checkAsync(), 3000);
    }

    @Override
    protected void onResume() {
        super.onResume();
        castPicking = false;               // back from the mirroring list, TV or not
        kiosk.apply();
        if (fromGame) {                    // back from a game: did its emulator crash?
            fromGame = false;
            CrashLog.collectNative(this);
            backup.backupAsync();          // its saves to the server, if linked
            SystemSetup.gameProfile(false);  // clocks and GPU back to normal
            idleAgain();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    /** Back closes what is open inside maOS; it never leaves the home screen. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.maosBack && window.maosBack()", null);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);   // periodic check, pending volume event
        unregisterReceiver(screenReceiver);
        unregisterReceiver(volumeReceiver);
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        try { if (cm != null) cm.unregisterNetworkCallback(networkCallback); } catch (Exception ignored) { /* never registered */ }
        ((DisplayManager) getSystemService(Context.DISPLAY_SERVICE)).unregisterDisplayListener(castListener);
        wifi.close();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    /** Methods callable from JavaScript as window.MaOS.xxx(). */
    class Bridge {

        /** Methods that change the phone check this first (see the class comment). */
        private boolean allowed(String key) {
            return bridgeKey.equals(key);
        }

        /** {"level": 0-100, "charging": true/false} */
        @JavascriptInterface
        public String getBattery() {
            Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (b == null) return "null";
            int level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            int status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                    || status == BatteryManager.BATTERY_STATUS_FULL;
            int pct = Math.round(level * 100f / scale);
            return "{\"level\":" + pct + ",\"charging\":" + charging + "}";
        }

        /** 0 = no Wi-Fi, 1 to 3 = signal strength. */
        @JavascriptInterface
        public int getWifiLevel() {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
            if (caps == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return 0;
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            int level = WifiManager.calculateSignalLevel(wm.getConnectionInfo().getRssi(), 4);
            return Math.max(1, level);
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                v.vibrate(VibrationEffect.createOneShot(Math.max(1, Math.min(ms, 500)), VibrationEffect.DEFAULT_AMPLITUDE));
            }
        }

        /**
         * 0.0 to 1.0, or a negative value to go back to the system brightness.
         * A chosen level (0.05 and up) becomes the phone's own brightness, so
         * games (RetroArch) and casting use it too; below that (the dark sleep
         * screen) only maOS's window is dimmed, the phone's level stays.
         */
        @JavascriptInterface
        public void setBrightness(String key, final float value) {
            applyBrightness(allowed(key), value);
        }

        /** Older UIs (no key): maOS's window only, never the phone's setting. */
        @JavascriptInterface
        public void setBrightness(final float value) {
            applyBrightness(false, value);
        }

        private void applyBrightness(boolean mayChangePhone, final float value) {
            runOnUiThread(() -> {
                boolean system = mayChangePhone && value >= 0.05f && Brightness.set(MainActivity.this, value);
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = value < 0 || system
                        ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                        : Math.max(0.01f, Math.min(value, 1f));
                getWindow().setAttributes(lp);
            });
        }

        /** The phone's brightness, 0.0 to 1.0 (the slider's start before any choice). */
        @JavascriptInterface
        public float getSystemBrightness() {
            return Brightness.get(MainActivity.this);
        }

        // ------------------------------------------------------- Volume ----
        // The phone's media volume: maOS sounds, RetroArch games and casting
        // all play on it.

        /** Media volume, 0 to 100. */
        @JavascriptInterface
        public int getVolume() {
            return mediaVolume();
        }

        /** Set the media volume, 0 to 100 (no Android volume panel). */
        @JavascriptInterface
        public boolean setVolume(String key, int percent) {
            if (!allowed(key)) return false;
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int p = Math.max(0, Math.min(percent, 100));
            int index = Math.round(p * max / 100f);
            if (p > 0 && index == 0) index = 1;            // a low level is never silent
            try {
                am.setStreamVolume(AudioManager.STREAM_MUSIC, index, 0);
                return true;
            } catch (SecurityException e) {
                return false;                              // Do Not Disturb
            }
        }

        // ------------------------------------------------------ Updates ----

        /** Look for a new release now; progress comes back through maosUpdateEvent. */
        @JavascriptInterface
        public void checkForUpdate() {
            updater.checkAsync();
        }

        /** Version of this Android shell (versionName), shown next to the UI version. */
        @JavascriptInterface
        public String getShellVersion() {
            return updater.shellVersion();
        }

        /** Last update status, as JSON: {"state": "...", "version": "...", "message": "..."} */
        @JavascriptInterface
        public String getUpdateStatus() {
            return updater.lastStatus();
        }

        /** An app opened or closed in the page: while one is open, nothing
         *  restarts maOS (a shell update waits). */
        @JavascriptInterface
        public void setAppOpen(String key, boolean open) {
            if (!allowed(key)) return;
            appOpen = open;
            if (!open) runOnUiThread(() -> idleAgain());
        }

        /** Reload maOS, to start a freshly installed version (harmless: no key, so
         *  an older UI can still apply the update that brings the key). */
        @JavascriptInterface
        public void restartUi() {
            runOnUiThread(() -> loadUi());
        }

        /** The page started (end of main.js): a new interface on trial is kept. */
        @JavascriptInterface
        public void ready() {
            runOnUiThread(() -> {
                handler.removeCallbacks(trialCheck);
                if (updater.onTrial()) android.util.Log.i("maOS", "update: " + updater.installedVersion() + " started, kept");
                updater.confirm();
            });
        }

        // -------------------------------------------------------- Wi-Fi ----

        /** True when maOS can scan and join networks itself (device owner). */
        @JavascriptInterface
        public boolean isWifiAvailable() {
            return wifi.isAvailable();
        }

        /** {"enabled","connected","ssid","level","connecting"} */
        @JavascriptInterface
        public String getWifiStatus() {
            return wifi.status();
        }

        /** Start a scan; returns the last results, fresh ones come as a "scan" event. */
        @JavascriptInterface
        public String scanWifi() {
            return wifi.scan();
        }

        /** Leave the current network (maOS stays off it until one is picked). */
        @JavascriptInterface
        public boolean disconnectWifi(String key) {
            return allowed(key) && wifi.disconnect();
        }

        /** Join a network; empty password for an open one. */
        @JavascriptInterface
        public boolean connectWifi(String key, String ssid, String password) {
            return allowed(key) && wifi.connect(ssid, password);
        }

        // -------------------------------------------------------- Games ----

        /** Start a retro game inside maOS (GameActivity, its emulators built in),
         *  with the profile's own saves: "ok", "no-rom" (bad name) or "denied"
         *  (wrong key). RetroArch is no longer used (docs/EMULATORS.md). */
        @JavascriptInterface
        public String launchGame(String key, String core, String rom, String profile) {
            return playGame(key, core, rom, profile, null);
        }

        /** The same, with the game's name for the pause menu (shell 0.4.47+;
         *  without it, the file name stands in). */
        @JavascriptInterface
        public String playGame(String key, String core, String rom, String profile, String name) {
            if (!allowed(key)) return "denied";
            if (!Games.safeName(core) || !Games.safeName(rom) || !Games.safeName(profile)) return "no-rom";
            String base = rom.contains(".") ? rom.substring(0, rom.lastIndexOf('.')) : rom;
            String title = name != null && !name.trim().isEmpty() ? name.trim() : base.replace('-', ' ').replace('_', ' ');
            fromGame = true;
            SystemSetup.gameProfile(true);         // clocks and GPU up while it plays (as root)
            runOnUiThread(() -> startActivity(new Intent(MainActivity.this, GameActivity.class)
                    .putExtra("core", core).putExtra("game", rom)
                    .putExtra("profile", profile).putExtra("title", title)));
            return "ok";
        }

        /** A profile's game saves, as JSON (see Games.listSaves). */
        @JavascriptInterface
        public String listSaves(String profile) {
            return games.listSaves(profile);
        }

        /** Delete one save file of a profile (a path from listSaves). */
        @JavascriptInterface
        public boolean deleteSave(String key, String profile, String path) {
            if (!allowed(key) || !games.deleteSave(profile, path)) return false;
            backup.deleteAsync(profile, path);
            return true;
        }

        /** The household's server (see Backup.state); never its key. Shell 0.4.48+. */
        @JavascriptInterface
        public String getServer() {
            return backup.state();
        }

        /** The camera reads the server's QR code (ScanActivity), then the console
         *  links itself: the result comes as maosServerEvent ("paired" or
         *  "pairError"). Shell 0.4.58+. */
        @JavascriptInterface
        public void scanServer(String key) {
            if (allowed(key)) runOnUiThread(() -> startActivityForResult(new Intent(MainActivity.this, ScanActivity.class), SCAN_SERVER));
        }

        /** The locked packs shown with a padlock (Packs.locked). Shell 0.4.60+. */
        @JavascriptInterface
        public String listLockedPacks() {
            return Packs.locked();
        }

        /** A pack's code typed in the Boutique: the answer comes as maosCodeEvent. */
        @JavascriptInterface
        public void activateCode(String key, String code) {
            if (allowed(key)) redeemCode(code);
        }

        /** A pack's code read by the camera (its QR code), then as activateCode. */
        @JavascriptInterface
        public void scanCode(String key) {
            if (allowed(key)) runOnUiThread(() -> startActivityForResult(
                    new Intent(MainActivity.this, ScanActivity.class).putExtra(ScanActivity.EXTRA_MODE, "code"), SCAN_CODE));
        }

        /** Send the saves now. */
        @JavascriptInterface
        public void backupNow(String key) {
            if (allowed(key)) backup.backupAsync();
        }

        /** Bring back the saves the console does not have (and the profiles, by event). */
        @JavascriptInterface
        public void restoreSaves(String key) {
            if (allowed(key)) backup.restoreAsync();
        }

        /** The server's games and apps (ServerLibrary): false without a server;
         *  the list comes as maosLibraryEvent. Shell 0.4.49+. */
        @JavascriptInterface
        public boolean serverLibrary(String key) {
            return allowed(key) && serverLibrary.listAsync();
        }

        /** Install a game or app from the server; progress as maosDownloadEvent. */
        @JavascriptInterface
        public boolean installFromServer(String key, String id, String file) {
            return allowed(key) && serverLibrary.install(id, file);
        }

        /** The profiles (JSON list), kept on the server with the saves. */
        @JavascriptInterface
        public void setServerProfiles(String key, String json) {
            if (allowed(key) && json != null) backup.setProfiles(json);
        }

        /** The games on the console (the home's automatic library), as JSON. */
        @JavascriptInterface
        public String listGames() {
            return downloads.list();
        }

        /** Paramètres > Manettes: connected, paired and found controllers (Controllers). */
        @JavascriptInterface
        public String listControllers() {
            return controllers.list();
        }

        /** Look for Bluetooth controllers in pairing mode (30 s). */
        @JavascriptInterface
        public boolean searchControllers(String key) {
            return allowed(key) && controllers.search();
        }

        @JavascriptInterface
        public boolean pairController(String key, String address) {
            return allowed(key) && controllers.pair(address);
        }

        @JavascriptInterface
        public boolean forgetController(String key, String address) {
            return allowed(key) && controllers.forget(address);
        }

        /** This console's custom apps, from their packages (AppPackages), as JSON. */
        @JavascriptInterface
        public String listApps() {
            return AppPackages.list();
        }

        /** Remove a packaged app (uninstall from the Bibliothèque). */
        @JavascriptInterface
        public boolean deleteApp(String key, String id) {
            return allowed(key) && AppPackages.delete(id);
        }

        /**
         * This console's configuration, written by hand and sent by
         * tools/push.ps1: config.json in maOS's folder, as text ("" when there
         * is none). Modules, game names (see README).
         */
        @JavascriptInterface
        public String getConfig() {
            return Config.text();
        }

        /** True when a downloadable game's file is on the console. */
        @JavascriptInterface
        public boolean hasGame(String file) {
            return downloads.has(file);
        }

        /** Download a free game from the Bibliothèque (see GameDownloads): progress
         *  comes as maosDownloadEvent; false when refused. */
        @JavascriptInterface
        public boolean downloadGame(String key, String id, String url, String file, String sha256) {
            return allowed(key) && downloads.start(id, url, file, sha256);
        }

        /** Remove a downloaded game's file (on uninstall). */
        @JavascriptInterface
        public boolean deleteGame(String key, String file) {
            return allowed(key) && downloads.delete(file);
        }

        // --------------------------------------------------------- Cast ----

        /** Name of the TV maOS is mirrored to (Miracast), or "" when none. */
        @JavascriptInterface
        public String getCastDisplay() {
            DisplayManager dm = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
            Display[] shown = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
            return shown.length > 0 ? shown[0].getName() : "";
        }

        /** Open Android's screen mirroring list (Miracast: pick, or stop, the TV).
         *  It opens inside the maOS task, so the kiosk lets it in, and back
         *  returns to maOS. */
        @JavascriptInterface
        public boolean openCast(String key) {
            if (!allowed(key)) return false;
            runOnUiThread(() -> {
                try {
                    castPicking = true;
                    startActivity(new Intent(Settings.ACTION_CAST_SETTINGS));
                } catch (RuntimeException e) {
                    web.evaluateJavascript("window.maosCastEvent && window.maosCastEvent('error')", null);
                }
            });
            return true;
        }

        // ---------------------------------------------------- Root only ----
        // A rooted console (Magisk) lets maOS do what Android keeps for the
        // system. Answers of slow ones come as maosRootEvent(type, text).

        /** True when the console is rooted. */
        @JavascriptInterface
        public boolean isRooted() {
            // Where Magisk puts su: /sbin (old phones), /system/bin, or the first
            // folder of the command path (/product/bin on crDroid, Android 17).
            for (String p : new String[] { "/sbin/su", "/system/bin/su", "/system/xbin/su", "/product/bin/su", "/system_ext/bin/su" }) {
                if (new File(p).exists()) return true;
            }
            return false;
        }

        /** Root still working? "ok", "denied", "lost", "none" or "checking" (RootCheck). */
        @JavascriptInterface
        public String getRootState() {
            return RootCheck.state();
        }

        private void rootEvent(String type, String text) {
            runOnUiThread(() -> web.evaluateJavascript("window.maosRootEvent && window.maosRootEvent("
                    + JSONObject.quote(type) + "," + JSONObject.quote(text == null ? "" : text) + ")", null));
        }

        /** CastHelper (see there) as root, its one-line answer as event `type`. */
        private void castHelper(String type, String args) {
            final String apk = getPackageCodePath();
            new Thread(() -> {
                String out = SystemSetup.Root.run("cast " + type,
                        "CLASSPATH=" + apk + " app_process /system/bin com.maos.launcher.CastHelper " + args);
                // Its answer is the last line (Android may print warnings before it).
                String[] lines = out == null || out.trim().isEmpty() ? new String[0] : out.trim().split("\n");
                rootEvent(type, lines.length == 0 ? "error not rooted" : lines[lines.length - 1].trim());
            }).start();
        }

        /** TVs around (about 6 s): event "cast-scan" with a JSON list. */
        @JavascriptInterface
        public boolean castScan(String key) {
            if (!allowed(key)) return false;
            castHelper("cast-scan", "scan");
            return true;
        }

        /** Connect one TV: event "cast-connect" ("connected <name>", "none", "error ..."). */
        @JavascriptInterface
        public boolean castConnect(String key, String address) {
            if (!allowed(key) || address == null || !address.matches("[0-9a-fA-F:]{11,17}")) return false;
            castHelper("cast-connect", "connect " + address);
            return true;
        }

        /** "off" (shut down), "reboot", or "screen" (real sleep: the screen goes
         *  off, the power button brings back the lock screen). */
        @JavascriptInterface
        public boolean power(String key, String what) {
            if (!allowed(key)) return false;
            // Without root, maOS does what a device owner may: screen off, restart.
            if (!isRooted()) {
                if ("screen".equals(what)) return Owner.screenOff(MainActivity.this);
                if ("reboot".equals(what)) return Owner.reboot(MainActivity.this);
                return false;
            }
            final String cmd = "off".equals(what) ? "svc power shutdown"
                    : "reboot".equals(what) ? "svc power reboot"
                    : "screen".equals(what) ? "input keyevent 223" : null;   // 223: KEYCODE_SLEEP
            if (cmd == null) return false;
            SystemSetup.Root.runAsync("power " + what, cmd);
            return true;
        }

        /** What the power rows and the sleep button can do on this console, as JSON:
         *  {"screen": true, "reboot": true, "off": false} (off needs root). */
        @JavascriptInterface
        public String powerOptions() {
            boolean root = isRooted(), owner = Owner.is(MainActivity.this);
            return "{\"screen\":" + (root || owner) + ",\"reboot\":" + (root || owner) + ",\"off\":" + root + "}";
        }

        /** Battery charge limit in %, 0 = off, -1 = unavailable. */
        @JavascriptInterface
        public int getChargeLimit() {
            return Battery.limit();
        }

        @JavascriptInterface
        public boolean setChargeLimit(String key, int percent) {
            return allowed(key) && Battery.setLimit(percent);
        }

        /** Stop mirroring, right from maOS (Android lets any app end it). */
        @JavascriptInterface
        public boolean stopCast(String key) {
            if (!allowed(key)) return false;
            runOnUiThread(() -> {
                MediaRouter router = (MediaRouter) getSystemService(Context.MEDIA_ROUTER_SERVICE);
                router.selectRoute(MediaRouter.ROUTE_TYPE_LIVE_VIDEO, router.getDefaultRoute());
            });
            return true;
        }

        // ------------------------------------------------------- Kiosk ----

        /** True when maOS can lock the phone (it is the device owner). */
        @JavascriptInterface
        public boolean isKioskAvailable() {
            return kiosk.isOwner();
        }

        @JavascriptInterface
        public boolean isKioskPaused() {
            return kiosk.isPaused();
        }

        /** Maintenance: unlock the phone and open the Android settings. */
        @JavascriptInterface
        public void pauseKiosk(String key) {
            if (!allowed(key)) return;
            runOnUiThread(() -> {
                kiosk.pause();
                openAndroidSettings();
            });
        }

        @JavascriptInterface
        public void resumeKiosk(String key) {
            if (!allowed(key)) return;
            runOnUiThread(() -> kiosk.resume());
        }
    }
}
