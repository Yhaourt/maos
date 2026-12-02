package com.maos.launcher;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The camera, full screen, reading the QR code of the household's server
 * (server/README.md, "pairing"): https://<server>/pair#<code>. Its result
 * (the server's address and the one-time code) goes back to MainActivity,
 * which trades the code for the console's key (Backup.pairAsync): the key is
 * never shown, neither here nor on the server's screen.
 *
 * android.hardware.Camera: deprecated but still there on Android 17, and its
 * preview frames come as NV21, whose first plane ZXing reads as is.
 * B (or Back) cancels, Y switches between the back and front cameras.
 */
@SuppressWarnings("deprecation")
public class ScanActivity extends Activity implements SurfaceHolder.Callback, Camera.PreviewCallback {

    static final String EXTRA_URL = "maos_pair_url";
    static final String EXTRA_CODE = "maos_pair_code";
    /** "code": read a pack's code (MAOS-XXXX-XXXX-XXXX) instead of the server's link. */
    static final String EXTRA_MODE = "maos_scan_mode";
    /** The server's address (https, or this phone for tests) and the code. */
    private static final Pattern LINK = Pattern.compile(
            "^(https://[A-Za-z0-9.-]+(?::\\d+)?|http://(?:127\\.0\\.0\\.1|localhost)(?::\\d+)?)/pair#([A-Za-z0-9_-]{16,})$");
    private static final int ASK_CAMERA = 1;

    private SurfaceView preview;
    private TextView hint;
    private Button switchButton;
    private boolean surfaceReady;
    private Camera camera;
    private boolean front;                     // the front camera, else the back one
    private int width, height;                 // of the preview frames
    private HandlerThread decoderThread;
    private Handler decoder;
    private volatile boolean decoding, done;
    private final QRCodeReader reader = new QRCodeReader();
    private final Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
    private boolean codeMode;                  // a pack's code, not the server's link

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        preview = new SurfaceView(this);
        preview.getHolder().addCallback(this);
        root.addView(preview, new FrameLayout.LayoutParams(-1, -1));

        // The words and buttons, at the bottom, in maOS's light style.
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = dp(16);
        bar.setPadding(dp(24), pad, pad, pad);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xF2FFFFFF);
        bg.setCornerRadius(dp(28));
        bar.setBackground(bg);
        hint = new TextView(this);
        hint.setTextColor(0xFF1D2028);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        codeMode = "code".equals(getIntent().getStringExtra(EXTRA_MODE));
        hint.setText(codeMode ? "Montrez le QR code de la carte (MAOS-…)"
                : "Montrez le QR code du serveur (sa page : Consoles › Ajouter une console)");
        bar.addView(hint, new LinearLayout.LayoutParams(0, -2, 1));
        switchButton = button("Changer de caméra (Y)", v -> switchCamera());
        switchButton.setVisibility(Camera.getNumberOfCameras() > 1 ? View.VISIBLE : View.GONE);
        bar.addView(switchButton);
        bar.addView(button("Annuler (B)", v -> cancel()));
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM);
        lp.setMargins(dp(24), 0, dp(24), dp(20));
        root.addView(bar, lp);
        setContentView(root);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);

        decoderThread = new HandlerThread("maos-qr");
        decoderThread.start();
        decoder = new Handler(decoderThread.getLooper());

        // A device owner maOS has it already (Owner.prepare); otherwise Android asks once.
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.CAMERA }, ASK_CAMERA);
        }
    }

    private Button button(String text, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(0xFF1D2028);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xFFEEF0F4);
        bg.setCornerRadius(dp(22));
        b.setBackground(bg);
        b.setPadding(dp(18), 0, dp(18), 0);
        b.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, dp(44));
        lp.leftMargin = dp(10);
        b.setLayoutParams(lp);
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        if (request != ASK_CAMERA) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            if (surfaceReady) open();
        } else {
            hint.setText("Sans la caméra, la console ne peut pas lire le QR code.");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (surfaceReady) open();
    }

    @Override
    protected void onPause() {
        close();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        close();
        decoderThread.quitSafely();
        super.onDestroy();
    }

    @Override public void surfaceCreated(SurfaceHolder holder) { surfaceReady = true; open(); }
    @Override public void surfaceChanged(SurfaceHolder holder, int format, int w, int h) { }
    @Override public void surfaceDestroyed(SurfaceHolder holder) { surfaceReady = false; close(); }

    /** The chosen camera, its preview on screen and its frames to the decoder. */
    private void open() {
        if (camera != null || done || checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        int id = -1;
        Camera.CameraInfo info = new Camera.CameraInfo();
        int wanted = front ? Camera.CameraInfo.CAMERA_FACING_FRONT : Camera.CameraInfo.CAMERA_FACING_BACK;
        for (int i = 0; i < Camera.getNumberOfCameras(); i++) {
            Camera.getCameraInfo(i, info);
            if (info.facing == wanted) { id = i; break; }
        }
        if (id < 0 && Camera.getNumberOfCameras() > 0) id = 0;
        if (id < 0) { hint.setText("Ce téléphone n'a pas de caméra."); return; }
        try {
            Camera.getCameraInfo(id, info);
            camera = Camera.open(id);
            Camera.Parameters p = camera.getParameters();
            Camera.Size size = closest(p.getSupportedPreviewSizes(), 1280, 720);
            p.setPreviewSize(size.width, size.height);
            List<String> focus = p.getSupportedFocusModes();
            if (focus != null && focus.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            } else if (focus != null && focus.contains(Camera.Parameters.FOCUS_MODE_AUTO)) {
                p.setFocusMode(Camera.Parameters.FOCUS_MODE_AUTO);
            }
            camera.setParameters(p);
            width = size.width;
            height = size.height;
            camera.setDisplayOrientation(displayOrientation(info));
            camera.setPreviewDisplay(preview.getHolder());
            camera.setPreviewCallback(this);
            camera.startPreview();
        } catch (Exception e) {
            Log.w("maOS", "scan: camera " + id + ": " + e);
            close();
            hint.setText("La caméra ne s'ouvre pas. Essayez l'autre, ou redémarrez la console.");
        }
    }

    private void close() {
        if (camera == null) return;
        try {
            camera.setPreviewCallback(null);
            camera.stopPreview();
        } catch (Exception ignored) { /* already stopped */ }
        camera.release();
        camera = null;
    }

    private void switchCamera() {
        close();
        front = !front;
        open();
    }

    private static Camera.Size closest(List<Camera.Size> sizes, int w, int h) {
        Camera.Size best = sizes.get(0);
        for (Camera.Size s : sizes) {
            if (Math.abs(s.width * s.height - w * h) < Math.abs(best.width * best.height - w * h)) best = s;
        }
        return best;
    }

    /** Android's recipe: the preview upright whatever the screen's rotation and the sensor's. */
    private int displayOrientation(Camera.CameraInfo info) {
        int degrees;
        switch (getWindowManager().getDefaultDisplay().getRotation()) {
            case Surface.ROTATION_90: degrees = 90; break;
            case Surface.ROTATION_180: degrees = 180; break;
            case Surface.ROTATION_270: degrees = 270; break;
            default: degrees = 0;
        }
        if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) {
            return (360 - (info.orientation + degrees) % 360) % 360;
        }
        return (info.orientation - degrees + 360) % 360;
    }

    /** One frame at a time to the decoder; the others are dropped meanwhile. */
    @Override
    public void onPreviewFrame(byte[] data, Camera cam) {
        if (decoding || done || data == null) return;
        decoding = true;
        final int w = width, h = height;
        decoder.post(() -> {
            try {
                if (data.length < w * h) return;
                PlanarYUVLuminanceSource source = new PlanarYUVLuminanceSource(data, w, h, 0, 0, w, h, false);
                Result r = reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints);
                runOnUiThread(() -> found(r.getText()));
            } catch (ReaderException e) {
                // No QR code in this frame.
            } catch (RuntimeException e) {
                Log.w("maOS", "scan: " + e);
            } finally {
                reader.reset();
                decoding = false;
            }
        });
    }

    private void found(String text) {
        if (done) return;
        if (codeMode) {
            if (Codes.normalize(text) == null) {
                hint.setText("Ce n'est pas un code maOS (MAOS-XXXX-XXXX-XXXX).");
                return;
            }
            done = true;
            close();
            setResult(RESULT_OK, new Intent().putExtra(EXTRA_CODE, text.trim()));
            finish();
            return;
        }
        Matcher m = LINK.matcher(text == null ? "" : text.trim());
        if (!m.matches()) {
            hint.setText("Ce n'est pas le QR code d'un serveur maOS. Sur la page du serveur : Consoles › Ajouter une console.");
            return;
        }
        done = true;
        close();
        setResult(RESULT_OK, new Intent().putExtra(EXTRA_URL, m.group(1)).putExtra(EXTRA_CODE, m.group(2)));
        finish();
    }

    private void cancel() {
        setResult(RESULT_CANCELED);
        finish();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BUTTON_B || keyCode == KeyEvent.KEYCODE_BACK) { cancel(); return true; }
        if (keyCode == KeyEvent.KEYCODE_BUTTON_Y && Camera.getNumberOfCameras() > 1) { switchCamera(); return true; }
        return super.onKeyDown(keyCode, event);
    }
}
