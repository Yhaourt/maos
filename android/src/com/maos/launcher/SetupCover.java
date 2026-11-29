package com.maos.launcher;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * A full-screen "Préparation des jeux" over everything, with a progress bar,
 * while maOS sets up the game player: RetroArch's own screens (its first
 * start, the cores it is handed) come and go below, unseen, and a tap does
 * nothing. In maOS's colours.
 *
 * Needs the right to draw over other apps (appop SYSTEM_ALERT_WINDOW, given by
 * the installer and build.ps1 -Install); without it, nothing is shown and the
 * setup runs as before.
 */
final class SetupCover {

    private final Activity activity;
    private View view;
    private ProgressBar bar;

    SetupCover(Activity activity) {
        this.activity = activity;
    }

    void show() {
        if (!Settings.canDrawOverlays(activity)) return;
        activity.runOnUiThread(() -> {
            if (view != null) return;
            LinearLayout box = new LinearLayout(activity);
            box.setOrientation(LinearLayout.VERTICAL);
            box.setGravity(Gravity.CENTER);
            box.setBackgroundColor(Color.parseColor("#f4f5f8"));
            box.setClickable(true);                // taps stop here

            TextView title = text("Préparation des jeux", 26, "#1d2028");
            TextView sub = text("La console s'en occupe toute seule, un instant.", 16, "#6b7080");
            bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
            bar.setMax(100);
            bar.setProgress(5);
            bar.setProgressTintList(ColorStateList.valueOf(Color.parseColor("#36b9e8")));
            bar.setProgressBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#e3e6ec")));

            box.addView(title);
            LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(-2, -2);
            subLp.topMargin = dp(8);
            box.addView(sub, subLp);
            LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(dp(320), dp(8));
            barLp.topMargin = dp(32);
            box.addView(bar, barLp);

            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                            | WindowManager.LayoutParams.FLAG_FULLSCREEN
                            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                    PixelFormat.OPAQUE);
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            box.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
            try {
                wm().addView(box, lp);
                view = box;
            } catch (Exception e) { /* not allowed after all: setup runs uncovered */ }
        });
    }

    /** 0-100, for the part under the cover. */
    void progress(int percent) {
        activity.runOnUiThread(() -> {
            if (bar != null) bar.setProgress(Math.max(5, Math.min(100, percent)));
        });
    }

    void hide() {
        activity.runOnUiThread(() -> {
            if (view == null) return;
            try { wm().removeView(view); } catch (Exception ignored) { /* already gone */ }
            view = null;
            bar = null;
        });
    }

    private WindowManager wm() {
        return (WindowManager) activity.getSystemService(Context.WINDOW_SERVICE);
    }

    private TextView text(String s, int sp, String color) {
        TextView t = new TextView(activity);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(Color.parseColor(color));
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private int dp(int v) {
        return Math.round(v * activity.getResources().getDisplayMetrics().density);
    }
}
