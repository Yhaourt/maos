package com.maos.launcher;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;
import androidx.lifecycle.LifecycleRegistry;

import com.swordfish.libretrodroid.GLRetroView;
import com.swordfish.libretrodroid.GLRetroViewData;

import java.io.File;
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
 * runs a libretro core on the game, full screen; maOS's touch controls on top.
 *
 * Step 2 of the plan (the spike): the core and the game are downloaded into
 * maOS's own storage if missing, then played. Extras:
 *   core  libretro core name (gambatte, fceumm, genesis_plus_gx)
 *   game  game file name in files/roms
 *   url   where to download the game if it is not there yet
 *   adb shell am start -n com.maos.launcher/.GameActivity --es core gambatte --es game tobu.gb --es url <https url>
 */
public class GameActivity extends Activity implements LifecycleOwner {

    static final String CORES_URL = "https://buildbot.libretro.com/nightly/android/latest/";

    private final LifecycleRegistry lifecycle = new LifecycleRegistry(this);
    private FrameLayout root;
    private TextView message;
    private GLRetroView retro;

    @Override
    public Lifecycle getLifecycle() {
        return lifecycle;
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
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
        new Thread(() -> {
            try {
                File coreFile = core(core);
                File gameFile = new File(dir("roms"), game);
                if (!gameFile.isFile()) download(url, gameFile);
                runOnUiThread(() -> start(coreFile, gameFile));
            } catch (Exception e) {
                Log.w("maOS", "game: " + e);
                runOnUiThread(() -> message.setText("Ce jeu ne peut pas démarrer : " + e.getMessage()));
            }
        }, "maos-game").start();
    }

    /** The game's own storage: files/<name>, visible over a USB cable, no permission needed. */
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
        String abi = android.os.Build.SUPPORTED_ABIS[0].startsWith("arm64") ? "arm64-v8a" : "armeabi-v7a";
        File zip = new File(getCacheDir(), name + ".zip");
        download(CORES_URL + abi + "/" + name + "_libretro_android.so.zip", zip);
        try (ZipInputStream in = new ZipInputStream(new java.io.FileInputStream(zip))) {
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

    private void start(File coreFile, File gameFile) {
        GLRetroViewData data = new GLRetroViewData(this);
        data.setCoreFilePath(coreFile.getAbsolutePath());
        data.setGameFilePath(gameFile.getAbsolutePath());
        data.setSystemDirectory(dir("system").getAbsolutePath());
        data.setSavesDirectory(dir("saves").getAbsolutePath());
        data.setPreferLowLatencyAudio(true);
        retro = new GLRetroView(this, data);
        lifecycle.addObserver(retro);
        root.removeAllViews();
        root.addView(retro, new FrameLayout.LayoutParams(-1, -1));
        addControls();
        retro.requestFocus();
    }

    // ------------------------------------------------- Touch controls (spike) --
    // Plain round buttons for now; maOS's own controls come in step 3.

    private void addControls() {
        int s = dp(64);
        pad(KeyEvent.KEYCODE_DPAD_UP, "▲", Gravity.START | Gravity.BOTTOM, dp(24) + s, dp(24) + s * 2);
        pad(KeyEvent.KEYCODE_DPAD_DOWN, "▼", Gravity.START | Gravity.BOTTOM, dp(24) + s, dp(24));
        pad(KeyEvent.KEYCODE_DPAD_LEFT, "◀", Gravity.START | Gravity.BOTTOM, dp(24), dp(24) + s);
        pad(KeyEvent.KEYCODE_DPAD_RIGHT, "▶", Gravity.START | Gravity.BOTTOM, dp(24) + s * 2, dp(24) + s);
        pad(KeyEvent.KEYCODE_BUTTON_A, "A", Gravity.END | Gravity.BOTTOM, dp(24), dp(24) + s);
        pad(KeyEvent.KEYCODE_BUTTON_B, "B", Gravity.END | Gravity.BOTTOM, dp(24) + s, dp(24));
        pad(KeyEvent.KEYCODE_BUTTON_START, "Start", Gravity.CENTER_HORIZONTAL | Gravity.BOTTOM, dp(48), dp(16));
        pad(KeyEvent.KEYCODE_BUTTON_SELECT, "Select", Gravity.CENTER_HORIZONTAL | Gravity.BOTTOM, -dp(48), dp(16));
    }

    private void pad(final int key, String label, int gravity, int x, int y) {
        TextView b = new TextView(this);
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(0x55ffffff);
        b.setBackground(bg);
        int size = label.length() > 1 && label.length() > 2 ? dp(56) : dp(60);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(size, size, gravity);
        if ((gravity & Gravity.END) == Gravity.END) lp.rightMargin = x; else if ((gravity & Gravity.CENTER_HORIZONTAL) == Gravity.CENTER_HORIZONTAL) lp.leftMargin = x * 2; else lp.leftMargin = x;
        lp.bottomMargin = y;
        b.setOnTouchListener((View v, MotionEvent e) -> {
            int a = e.getActionMasked();
            if (a == MotionEvent.ACTION_DOWN) retro.sendKeyEvent(KeyEvent.ACTION_DOWN, key, 0);
            else if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) retro.sendKeyEvent(KeyEvent.ACTION_UP, key, 0);
            return true;
        });
        root.addView(b, lp);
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
        lifecycle.setCurrentState(Lifecycle.State.RESUMED);
        hideSystemUi();
    }

    @Override
    protected void onPause() {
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
        lifecycle.setCurrentState(Lifecycle.State.DESTROYED);
        super.onDestroy();
    }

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
