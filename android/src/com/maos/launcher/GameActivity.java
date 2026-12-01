package com.maos.launcher;

import android.app.Activity;
import android.app.Presentation;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.os.Bundle;
import android.util.Log;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;
import androidx.lifecycle.LifecycleRegistry;

import com.swordfish.libretrodroid.GLRetroView;
import com.swordfish.libretrodroid.GLRetroViewData;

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
 * A retro game, inside maOS (docs/EMULATORS.md): LibretroDroid's GLRetroView
 * runs a libretro core on the game, full screen; maOS's touch controls
 * (GamePad) on top; a pause menu in maOS's look; saves kept per profile.
 *
 * Extras:
 *   core     libretro core (gambatte, fceumm, genesis_plus_gx, melonds)
 *   game     game file name (in maOS's games folder, or the old /sdcard/maOS/roms)
 *   profile  whose saves (maOS profile id)
 *   title    the game's name, for the pause menu
 *   url      optional: where to download the game if it is not there (tests)
 *
 * On a TV (Diffusion, Miracast): Android sees the TV as a second screen. The
 * game alone goes there (a Presentation: full TV, no notch, no touch
 * controls), and the phone keeps the touch controls; with a controller in
 * hand the phone's screen goes nearly dark. The game moves back to the phone
 * when the TV leaves, and to the TV when it joins, while playing.
 *
 * Storage: games in Android/data/com.maos.launcher/files/roms (no permission
 * needed, visible over a USB cable); saves in files/saves/<profile>/<game>.srm
 * (the game's own saves) and .state (the pause menu's save); cores in
 * private storage (files/cores), downloaded once.
 */
public class GameActivity extends Activity implements LifecycleOwner {

    static final String CORES_URL = "https://buildbot.libretro.com/nightly/android/latest/";

    private final LifecycleRegistry lifecycle = new LifecycleRegistry(this);
    private FrameLayout root;
    private TextView message;
    private GLRetroView retro;
    private GamePad pad;
    private View pauseMenu;
    private final java.util.List<TextView> menuItems = new java.util.ArrayList<>();
    private int menuIndex;
    private File srm, state;
    private String title;
    private DisplayManager displays;
    private Presentation tv;                   // the game on the TV, while one is connected
    private FrameLayout tvRoot;
    private TextView onTv;                     // on the phone meanwhile

    @Override
    public Lifecycle getLifecycle() {
        return lifecycle;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        CrashLog.install(this, "game");
        running = true;
        generation++;                          // a game ending just before keeps the process for this one
        Games.home = getExternalFilesDir(null);   // its own process: maOS's folder is set here too
        lifecycle.setCurrentState(Lifecycle.State.CREATED);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        message = new TextView(this);
        message.setTextColor(Color.WHITE);
        message.setTextSize(20);
        message.setGravity(Gravity.CENTER);
        message.setText("Préparation du jeu…");
        root.addView(message, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        hideSystemUi();

        final String core = getIntent().getStringExtra("core");
        final String game = getIntent().getStringExtra("game");
        final String url = getIntent().getStringExtra("url");
        String profile = getIntent().getStringExtra("profile");
        title = getIntent().getStringExtra("title");
        if (title == null) title = game;
        if (!Games.safeName(core) || !Games.safeName(game) || (profile != null && !Games.safeName(profile))) {
            message.setText("Ce jeu ne peut pas être lancé");
            return;
        }
        File saves = dir("saves/" + (profile == null ? "default" : profile));
        String base = game.contains(".") ? game.substring(0, game.lastIndexOf('.')) : game;
        srm = new File(saves, base + ".srm");
        state = new File(saves, base + ".state");
        // A game played with RetroArch before (older consoles): its own save
        // has the same format, so it carries over the first time.
        File old = new File(Games.maosDir(), "saves/" + (profile == null ? "default" : profile) + "/" + base + ".srm");
        if (!srm.isFile() && old.canRead()) {
            byte[] b = read(old);
            if (b != null) try { write(srm, b); } catch (IOException e) { /* plays without it */ }
        }

        new Thread(() -> {
            try {
                File coreFile = core(core);
                File gameFile = find(game);
                if (gameFile == null) {
                    gameFile = new File(dir("roms"), game);
                    download(url, gameFile);
                }
                final File g = gameFile;
                runOnUiThread(() -> start(core, coreFile, g));
            } catch (Exception e) {
                Log.w("maOS", "game: " + e);
                runOnUiThread(() -> message.setText(e instanceof IOException && e.getMessage() != null && e.getMessage().startsWith("adresse")
                        ? "Ce jeu n'est pas sur la console" : "Ce jeu ne peut pas démarrer. Vérifiez que la console a internet."));
            }
        }, "maos-game").start();
    }

    /** maOS's games folder first, then the old shared one (consoles set up by cable). */
    private File find(String game) {
        File f = new File(dir("roms"), game);
        if (f.isFile()) return f;
        File old = new File(Games.maosDir(), "roms/" + game);
        return old.canRead() ? old : null;
    }

    private File dir(String name) {
        File d = new File(getExternalFilesDir(null), name);
        d.mkdirs();
        return d;
    }

    /** A libretro core in private storage (loaded from there), downloaded once. */
    private File core(String name) throws IOException {
        File dir = new File(getFilesDir(), "cores");
        dir.mkdirs();
        File so = new File(dir, name + "_libretro_android.so");
        if (so.isFile()) return so;
        runOnUiThread(() -> message.setText("Première fois : préparation de la console de jeu…"));
        String abi = android.os.Build.SUPPORTED_ABIS[0].startsWith("arm64") ? "arm64-v8a" : "armeabi-v7a";
        File zip = new File(getCacheDir(), name + ".zip");
        download(CORES_URL + abi + "/" + name + "_libretro_android.so.zip", zip);
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            for (ZipEntry e; (e = in.getNextEntry()) != null; ) {
                if (!e.getName().endsWith(".so")) continue;
                File tmp = new File(dir, so.getName() + ".part");
                try (OutputStream out = new FileOutputStream(tmp)) { copy(in, out); }
                if (!tmp.renameTo(so)) throw new IOException("cœur illisible");
                break;
            }
        } finally {
            zip.delete();
        }
        if (!so.isFile()) throw new IOException("cœur " + name + " introuvable");
        return so;
    }

    private void start(String core, File coreFile, File gameFile) {
        GLRetroViewData data = new GLRetroViewData(this);
        data.setCoreFilePath(coreFile.getAbsolutePath());
        data.setGameFilePath(gameFile.getAbsolutePath());
        data.setSystemDirectory(dir("system").getAbsolutePath());
        data.setSavesDirectory(srm.getParentFile().getAbsolutePath());
        // Low-latency sound, except for the DS: a heavier game, a bigger buffer
        // smooths the sound when a frame comes late.
        data.setPreferLowLatencyAudio(!"melonds".equals(core));
        displays = (DisplayManager) getSystemService(DISPLAY_SERVICE);
        if ("melonds".equals(core)) {
            // The DS: its two screens one above the other in the middle (the
            // controls stay on the sides), the lower one touched with a finger,
            // started straight into the game (no DS BIOS or firmware needed).
            // On a TV from the start: side by side, which fills a 16:9 screen
            // (the lower screen cannot be touched there).
            // Values as the core spells them: "enabled", not "Enabled" (else off).
            data.setVariables(new com.swordfish.libretrodroid.Variable[] {
                new com.swordfish.libretrodroid.Variable("melonds_screen_layout", tvDisplay() != null ? "Left/Right" : "Top/Bottom", ""),
                new com.swordfish.libretrodroid.Variable("melonds_touch_mode", "Touch", ""),
                new com.swordfish.libretrodroid.Variable("melonds_boot_directly", "enabled", ""),
                new com.swordfish.libretrodroid.Variable("melonds_jit_enable", "enabled", ""),
                new com.swordfish.libretrodroid.Variable("melonds_threaded_renderer", "enabled", ""),
                new com.swordfish.libretrodroid.Variable("melonds_language", "French", ""),   // games in several languages: French
            });
        }
        byte[] ram = read(srm);
        if (ram != null) data.setSaveRAMState(ram);       // the game's own save, this profile's
        retro = new GLRetroView(this, data);
        lifecycle.addObserver(retro);
        // What the core really offers (its options and their values), in the log:
        // adb logcat -s maOS. Reading them right away is too early (the core loads first).
        root.postDelayed(() -> {
            try {
                for (com.swordfish.libretrodroid.Variable v : retro.getVariables()) Log.i("maOS", "core option " + v.getKey() + " = " + v.getValue());
            } catch (Exception e) { Log.i("maOS", "core options: " + e); }
        }, 8000);
        root.removeAllViews();
        onTv = new TextView(this);
        onTv.setText("Le jeu est sur la télévision");
        onTv.setTextColor(0x66ffffff);
        onTv.setTextSize(16);
        onTv.setGravity(Gravity.CENTER);
        onTv.setVisibility(View.GONE);
        root.addView(onTv, new FrameLayout.LayoutParams(-1, -1));
        placeScreen();
        displays.registerDisplayListener(displayWatch, new android.os.Handler(android.os.Looper.getMainLooper()));
        pad = new GamePad(this, core, new GamePad.Listener() {
            @Override public void key(int keyCode, boolean down) {
                retro.sendKeyEvent(down ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, keyCode, 0);
            }
            @Override public void pause() { openPause(); }
        });
        root.addView(pad, new FrameLayout.LayoutParams(-1, -1));
    }

    // ----------------------------------------------------------------- TV --

    /** The TV's screen while Diffusion is on (a presentation display), or null. */
    private Display tvDisplay() {
        if (displays == null) return null;
        for (Display d : displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)) {
            if (d.getDisplayId() != Display.DEFAULT_DISPLAY && d.isValid()) return d;
        }
        return null;
    }

    /** The game on the TV when there is one, else on the phone; called again when a TV joins or leaves. */
    private void placeScreen() {
        if (retro == null || isFinishing() || isDestroyed()) return;
        Display d = tvDisplay();
        if (d == null) {
            closeTv();
        } else if (tv == null || tv.getDisplay().getDisplayId() != d.getDisplayId()) {
            closeTv();
            Presentation p = new Presentation(this, d);
            FrameLayout r = new FrameLayout(p.getContext());
            r.setBackgroundColor(Color.BLACK);
            p.setContentView(r);
            p.setOnDismissListener(x -> { if (tv == x) { tv = null; root.post(this::placeScreen); } });   // the TV went away
            try {
                p.show();
                tv = p;
                tvRoot = r;
            } catch (WindowManager.InvalidDisplayException e) {
                Log.w("maOS", "tv: " + e);       // gone already: the game stays on the phone
            }
        }
        ViewGroup want = tv != null ? tvRoot : root;
        if (retro.getParent() != want) {
            if (retro.getParent() != null) ((ViewGroup) retro.getParent()).removeView(retro);
            if (want == root) root.addView(retro, 0, new FrameLayout.LayoutParams(-1, -1));   // under the touch controls
            else tvRoot.addView(retro, new FrameLayout.LayoutParams(-1, -1));
        }
        if (onTv != null) onTv.setVisibility(tv != null ? View.VISIBLE : View.GONE);
        dimForTv();
    }

    private void closeTv() {
        if (tv == null) return;
        Presentation p = tv;
        tv = null;
        if (retro != null && retro.getParent() == tvRoot) tvRoot.removeView(retro);
        tvRoot = null;
        try { p.dismiss(); } catch (Exception e) { /* its display is gone */ }
    }

    /** On the TV with a controller in hand: the phone's screen nearly dark. */
    private void dimForTv() {
        boolean dark = tv != null && pad != null && pad.getVisibility() != View.VISIBLE && pauseMenu == null;
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        float want = dark ? 0.02f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        if (lp.screenBrightness != want) {
            lp.screenBrightness = want;
            getWindow().setAttributes(lp);
        }
    }

    private final DisplayManager.DisplayListener displayWatch = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) { placeScreen(); }
        @Override public void onDisplayRemoved(int id) { placeScreen(); }
        @Override public void onDisplayChanged(int id) { placeScreen(); }
    };

    // -------------------------------------------------------------- Saves --

    /** The game's own save (SRAM), written whenever the game stops or pauses. */
    private void saveRam() {
        if (retro == null) return;
        try {
            byte[] ram = retro.serializeSRAM(true);
            if (ram != null && ram.length > 0) write(srm, ram);
        } catch (Exception e) { Log.w("maOS", "save ram: " + e); }
    }

    private static byte[] read(File f) {
        if (!f.isFile()) return null;
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int n = 0;
            while (n < b.length) { int r = in.read(b, n, b.length - n); if (r < 0) break; n += r; }
            return b;
        } catch (IOException e) { return null; }
    }

    private static void write(File f, byte[] b) throws IOException {
        File tmp = new File(f.getPath() + ".part");
        try (OutputStream out = new FileOutputStream(tmp)) { out.write(b); }
        if (!tmp.renameTo(f)) throw new IOException("rename");
    }

    // ---------------------------------------------------------- Pause menu --
    // In maOS's look: a white rounded card over the frozen game.

    private void openPause() {
        if (retro == null || pauseMenu != null) return;
        pad.releaseAll();
        saveRam();
        lifecycle.setCurrentState(Lifecycle.State.STARTED);   // the game freezes

        FrameLayout dim = new FrameLayout(this);
        dim.setBackgroundColor(0x99000000);
        dim.setClickable(true);
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(28), dp(24), dp(28), dp(24));
        card.setBackground(round(0xfff4f5f8, dp(28)));
        TextView name = new TextView(this);
        name.setText(title);
        name.setTextColor(0xff1d2028);
        name.setTextSize(22);
        name.setGravity(Gravity.CENTER);
        name.setPadding(0, 0, 0, dp(16));
        card.addView(name);
        menuItems.clear();
        card.addView(menuButton("Reprendre", true, v -> closePause(null)));
        card.addView(menuButton("Sauvegarder la partie", false, v -> saveState()));
        if (state.isFile()) card.addView(menuButton("Reprendre la sauvegarde", false, v -> closePause(read(state))));
        card.addView(menuButton("Quitter le jeu", false, v -> quit()));
        dim.addView(card, new FrameLayout.LayoutParams(dp(360), -2, Gravity.CENTER));
        pauseMenu = dim;
        root.addView(dim, new FrameLayout.LayoutParams(-1, -1));
        menuIndex = 0;
        if (pad == null || pad.getVisibility() != View.VISIBLE) selectMenu(0);   // played with a controller: show where it is
        dimForTv();                                      // the menu is on the phone: lit
    }

    private void closePause(final byte[] load) {
        if (pauseMenu == null) return;
        root.removeView(pauseMenu);
        pauseMenu = null;
        menuNav.stop();
        lifecycle.setCurrentState(Lifecycle.State.RESUMED);   // the game runs again
        hideSystemUi();
        dimForTv();
        if (load != null) new Thread(() -> retro.unserializeState(load, true)).start();
    }

    /** The pause menu's save: the whole game as it is now, this profile's. */
    private void saveState() {
        // The emulation is frozen while the menu shows: run it for this, then freeze again.
        lifecycle.setCurrentState(Lifecycle.State.RESUMED);
        new Thread(() -> {
            try {
                byte[] s = retro.serializeState(true);
                if (s != null) write(state, s);
                runOnUiThread(() -> {
                    lifecycle.setCurrentState(Lifecycle.State.STARTED);
                    android.widget.Toast.makeText(this, "Partie sauvegardée", android.widget.Toast.LENGTH_SHORT).show();
                    // The menu now offers to resume it.
                    root.removeView(pauseMenu);
                    pauseMenu = null;
                    openPauseAgain();
                });
            } catch (Exception e) {
                Log.w("maOS", "save state: " + e);
                runOnUiThread(() -> lifecycle.setCurrentState(Lifecycle.State.STARTED));
            }
        }).start();
    }

    private void openPauseAgain() {
        lifecycle.setCurrentState(Lifecycle.State.RESUMED);
        openPause();
    }

    private void quit() {
        if (pauseMenu != null) root.removeView(pauseMenu);
        pauseMenu = null;
        lifecycle.setCurrentState(Lifecycle.State.RESUMED);
        new Thread(() -> {
            saveRam();
            runOnUiThread(this::finish);                     // back to maOS
        }).start();
    }

    private TextView menuButton(String label, boolean main, View.OnClickListener click) {
        TextView b = new TextView(this);
        b.setText(label);
        b.setTextSize(17);
        b.setGravity(Gravity.CENTER);
        b.setTextColor(main ? Color.WHITE : 0xff1d2028);
        b.setBackground(round(main ? 0xff36b9e8 : 0xffffffff, dp(26)));
        b.setOnClickListener(click);
        menuItems.add(b);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(52));
        lp.topMargin = dp(8);
        b.setLayoutParams(lp);
        return b;
    }

    private static GradientDrawable round(int color, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(radius);
        return d;
    }

    @Override
    public void onBackPressed() {
        if (pauseMenu != null) closePause(null);
        else openPause();
    }

    // -------------------------------------------------------- Controllers --
    // A physical controller (Pads): its buttons and sticks go to the game, the
    // touch controls step aside until the screen is touched again. PS / Home
    // opens the pause menu, where the cross moves and the bottom button
    // chooses.

    private final Pads.Repeater menuNav = new Pads.Repeater(word -> {
        if (word.equals("up")) selectMenu(menuIndex - 1);
        else if (word.equals("down")) selectMenu(menuIndex + 1);
    });

    private void usingController() {
        if (pad != null && pad.getVisibility() == View.VISIBLE) {
            pad.releaseAll();
            pad.setVisibility(View.GONE);
            dimForTv();
        }
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        if (pad != null && e.getActionMasked() == MotionEvent.ACTION_DOWN && pad.getVisibility() != View.VISIBLE) {
            pad.setVisibility(View.VISIBLE);            // touched: the touch controls come back
            dimForTv();
        }
        return super.dispatchTouchEvent(e);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (retro == null || !Pads.isPad(e.getSource()) || e.getKeyCode() == KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(e);
        int key = e.getKeyCode();
        boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
        if (pauseMenu != null) {
            if (!down || e.getRepeatCount() > 0 && key != KeyEvent.KEYCODE_DPAD_UP && key != KeyEvent.KEYCODE_DPAD_DOWN) return true;
            String w = Pads.menuWord(key);
            if ("up".equals(w)) selectMenu(menuIndex - 1);
            else if ("down".equals(w)) selectMenu(menuIndex + 1);
            else if ("ok".equals(w) && menuIndex < menuItems.size()) menuItems.get(menuIndex).performClick();
            else if ("back".equals(w) || "home".equals(w)) closePause(null);
            return true;
        }
        if (key == KeyEvent.KEYCODE_BUTTON_MODE) {     // PS / Home: the pause menu
            if (down && e.getRepeatCount() == 0) openPause();
            return true;
        }
        usingController();
        if (e.getRepeatCount() == 0) retro.sendKeyEvent(e.getAction(), Pads.retroKey(key), Pads.port(e.getDeviceId()));
        return true;
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent e) {
        if (retro == null || !Pads.isPad(e.getSource()) || e.getAction() != MotionEvent.ACTION_MOVE) return super.dispatchGenericMotionEvent(e);
        if (pauseMenu != null) { menuNav.motion(e); return true; }
        int port = Pads.port(e.getDeviceId());
        int[] d = Pads.direction(e);                    // the cross, or the left stick as a cross (8-bit games have no stick)
        if (d[0] != 0 || d[1] != 0) usingController();
        retro.sendMotionEvent(GLRetroView.MOTION_SOURCE_DPAD, d[0], d[1], port);
        retro.sendMotionEvent(GLRetroView.MOTION_SOURCE_ANALOG_LEFT, e.getAxisValue(MotionEvent.AXIS_X), e.getAxisValue(MotionEvent.AXIS_Y), port);
        retro.sendMotionEvent(GLRetroView.MOTION_SOURCE_ANALOG_RIGHT, e.getAxisValue(MotionEvent.AXIS_Z), e.getAxisValue(MotionEvent.AXIS_RZ), port);
        return true;
    }

    /** The pause menu's button the controller is on: a blue ring around it. */
    private void selectMenu(int i) {
        if (menuItems.isEmpty()) return;
        menuIndex = Math.max(0, Math.min(menuItems.size() - 1, i));
        for (int k = 0; k < menuItems.size(); k++) {
            TextView b = menuItems.get(k);
            GradientDrawable bg = round(k == 0 ? 0xff36b9e8 : 0xffffffff, dp(26));
            if (k == menuIndex) bg.setStroke(dp(3), k == 0 ? 0xff1d7fa6 : 0xff36b9e8);
            b.setBackground(bg);
        }
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ---------------------------------------------------------- Lifecycle --

    @Override
    protected void onStart() {
        super.onStart();
        lifecycle.setCurrentState(Lifecycle.State.STARTED);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pauseMenu == null) lifecycle.setCurrentState(Lifecycle.State.RESUMED);
        hideSystemUi();
    }

    @Override
    protected void onPause() {
        // Leaving (screen off, home): keep the game's save first, while it still runs.
        if (pauseMenu == null) saveRam();
        lifecycle.setCurrentState(Lifecycle.State.STARTED);
        super.onPause();
    }

    @Override
    protected void onStop() {
        lifecycle.setCurrentState(Lifecycle.State.CREATED);
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        if (displays != null) displays.unregisterDisplayListener(displayWatch);
        closeTv();
        lifecycle.setCurrentState(Lifecycle.State.DESTROYED);
        super.onDestroy();
        // The game's process ends with the game: a libretro core loaded a second
        // time in the same process keeps state from the first (melonDS: the
        // cartridge, and Pokémon SoulSilver's "erreur de communication"). Two
        // seconds first, for the core to close and write its own save (.sav);
        // a game started meanwhile keeps the process.
        running = false;
        final int mine = generation;
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (generation == mine && !running) android.os.Process.killProcess(android.os.Process.myPid());
        }, 2000);
    }

    private static int generation;           // games started in this process
    private static boolean running;          // a game screen is open

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    // ----------------------------------------------------------- Network --

    private static void download(String url, File dest) throws IOException {
        if (url == null || !url.startsWith("https://")) throw new IOException("adresse du jeu manquante");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", "maOS");
        if (c.getResponseCode() != 200) throw new IOException("téléchargement refusé (" + c.getResponseCode() + ")");
        File tmp = new File(dest.getPath() + ".part");
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(tmp)) { copy(in, out); }
        if (!tmp.renameTo(dest)) throw new IOException("écriture impossible");
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
    }
}
