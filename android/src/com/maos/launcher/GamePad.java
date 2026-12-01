package com.maos.launcher;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * maOS's touch controls over a game (docs/EMULATORS.md, step 3): a round
 * direction pad on the left (diagonals too), the console's buttons on the
 * right, Select and Start below, a pause button in the corner. Several
 * fingers at once; a pressed control lights up in maOS's blue. Drawn in the
 * phone's free side space (the game sits in the middle).
 *
 * Buttons per console (libretro RetroPad, as Android key codes):
 *   NES, Game Boy: B, A
 *   Game Boy Advance (mGBA): B, A, L and R at the top
 *   Mega Drive / Master System: A, B, C (Genesis Plus GX: Y, B, A)
 *   Super Nintendo (Snes9x): X, A, B, Y in a diamond, L and R at the top
 *   DS: as the Super Nintendo; a touch outside the controls goes to the
 *       game (its lower screen, melonDS)
 */
final class GamePad extends View {

    interface Listener {
        void key(int keyCode, boolean down);
        void pause();
    }

    private static final int ACCENT = 0xff36b9e8;

    private static final class Button {
        final String label;
        final int key;
        float x, y, r;
        boolean pill;
        Button(String label, int key) { this.label = label; this.key = key; }
        boolean hit(float px, float py) {
            float slop = r * 1.25f;
            return pill ? Math.abs(px - x) < r * 1.9f && Math.abs(py - y) < slop
                        : (px - x) * (px - x) + (py - y) * (py - y) < slop * slop;
        }
    }

    private final Listener listener;
    private final Button[] face;
    private final Button select = new Button("Select", KeyEvent.KEYCODE_BUTTON_SELECT);
    private final Button start = new Button("Start", KeyEvent.KEYCODE_BUTTON_START);
    private final Button[] shoulders;                    // L, R (GBA, SNES, DS); none otherwise
    private final boolean touchThrough;                  // touches off the controls go to the game
    private float padX, padY, padR, pauseX, pauseY, pauseR;

    // What each finger holds: a button, or the pad (its current directions).
    private final Map<Integer, Button> fingerButton = new HashMap<>();
    private final Map<Integer, Set<Integer>> fingerPad = new HashMap<>();
    private final Set<Integer> down = new HashSet<>();      // keys held, all fingers

    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);

    GamePad(Context ctx, String core, Listener listener) {
        super(ctx);
        this.listener = listener;
        String c = core == null ? "" : core;
        boolean ds = c.startsWith("melonds"), snes = c.startsWith("snes9x"), gba = c.equals("mgba") || c.equals("gpsp");
        touchThrough = ds;
        shoulders = ds || snes || gba
                ? new Button[] { new Button("L", KeyEvent.KEYCODE_BUTTON_L1), new Button("R", KeyEvent.KEYCODE_BUTTON_R1) }
                : new Button[0];
        if (ds || snes) {
            face = new Button[] { new Button("X", KeyEvent.KEYCODE_BUTTON_X), new Button("A", KeyEvent.KEYCODE_BUTTON_A),
                                  new Button("B", KeyEvent.KEYCODE_BUTTON_B), new Button("Y", KeyEvent.KEYCODE_BUTTON_Y) };
        } else if ("genesis_plus_gx".equals(core)) {
            face = new Button[] { new Button("A", KeyEvent.KEYCODE_BUTTON_Y), new Button("B", KeyEvent.KEYCODE_BUTTON_B),
                                  new Button("C", KeyEvent.KEYCODE_BUTTON_A) };
        } else {
            face = new Button[] { new Button("B", KeyEvent.KEYCODE_BUTTON_B), new Button("A", KeyEvent.KEYCODE_BUTTON_A) };
        }
        ring.setStyle(Paint.Style.STROKE);
        text.setColor(0xddffffff);
        text.setTextAlign(Paint.Align.CENTER);
        text.setFakeBoldText(true);
    }

    @Override
    protected void onSizeChanged(int w, int h, int ow, int oh) {
        float u = h;                                   // everything scales with the height
        padR = u * 0.19f;
        padX = u * 0.30f;
        padY = u * 0.60f;
        float r = u * 0.085f;
        if (face.length == 4) {                        // X top, A right, B bottom, Y left
            float cx = w - u * 0.27f, cy = u * 0.58f, d = u * 0.135f, s = u * 0.072f;
            place(face[0], cx, cy - d, s);
            place(face[1], cx + d, cy, s);
            place(face[2], cx, cy + d, s);
            place(face[3], cx - d, cy, s);
        } else if (face.length == 3) {                 // A B C on a gentle arc
            place(face[0], w - u * 0.52f, u * 0.70f, r);
            place(face[1], w - u * 0.34f, u * 0.60f, r);
            place(face[2], w - u * 0.16f, u * 0.50f, r);
        } else {                                       // B lower left of A, like the real ones
            place(face[0], w - u * 0.38f, u * 0.70f, r);
            place(face[1], w - u * 0.17f, u * 0.55f, r);
        }
        select.pill = start.pill = true;
        if (shoulders.length == 2) {                   // L above the pad, R above the buttons
            shoulders[0].pill = shoulders[1].pill = true;
            place(shoulders[0], u * 0.30f, u * 0.25f, u * 0.045f);
            place(shoulders[1], w - u * 0.27f, u * 0.25f, u * 0.045f);
        }
        place(select, u * 0.22f, u * 0.92f, u * 0.035f);
        place(start, w - u * 0.27f, u * 0.92f, u * 0.035f);
        pauseR = u * 0.05f;
        pauseX = u * 0.09f;
        pauseY = u * 0.10f;
        text.setTextSize(u * 0.06f);
        ring.setStrokeWidth(Math.max(2f, u * 0.004f));
    }

    private static void place(Button b, float x, float y, float r) {
        b.x = x; b.y = y; b.r = r;
    }

    // -------------------------------------------------------------- Draw --

    @Override
    protected void onDraw(Canvas c) {
        // Pad: a soft disc with four arrows; held directions light up.
        Set<Integer> held = new HashSet<>();
        for (Set<Integer> s : fingerPad.values()) held.addAll(s);
        disc(c, padX, padY, padR, false);
        arrow(c, 0, -1, held.contains(KeyEvent.KEYCODE_DPAD_UP));
        arrow(c, 0, 1, held.contains(KeyEvent.KEYCODE_DPAD_DOWN));
        arrow(c, -1, 0, held.contains(KeyEvent.KEYCODE_DPAD_LEFT));
        arrow(c, 1, 0, held.contains(KeyEvent.KEYCODE_DPAD_RIGHT));

        for (Button b : face) {
            disc(c, b.x, b.y, b.r, down.contains(b.key));
            c.drawText(b.label, b.x, b.y - (text.descent() + text.ascent()) / 2, text);
        }
        java.util.List<Button> pills = new java.util.ArrayList<>(java.util.Arrays.asList(select, start));
        pills.addAll(java.util.Arrays.asList(shoulders));
        for (Button b : pills) {
            boolean on = down.contains(b.key);
            RectF rr = new RectF(b.x - b.r * 1.9f, b.y - b.r, b.x + b.r * 1.9f, b.y + b.r);
            fill.setColor(on ? ACCENT : 0x26ffffff);
            c.drawRoundRect(rr, b.r, b.r, fill);
            ring.setColor(on ? ACCENT : 0x40ffffff);
            c.drawRoundRect(rr, b.r, b.r, ring);
            float size = text.getTextSize();
            text.setTextSize(b.r * 0.95f);
            c.drawText(b.label, b.x, b.y - (text.descent() + text.ascent()) / 2, text);
            text.setTextSize(size);
        }
        // Pause: two bars in a small disc.
        disc(c, pauseX, pauseY, pauseR, false);
        fill.setColor(0xddffffff);
        float bw = pauseR * 0.18f, bh = pauseR * 0.8f;
        c.drawRoundRect(new RectF(pauseX - bw * 2.2f, pauseY - bh / 2, pauseX - bw * 0.8f, pauseY + bh / 2), bw, bw, fill);
        c.drawRoundRect(new RectF(pauseX + bw * 0.8f, pauseY - bh / 2, pauseX + bw * 2.2f, pauseY + bh / 2), bw, bw, fill);
    }

    private void disc(Canvas c, float x, float y, float r, boolean on) {
        fill.setColor(on ? 0x9936b9e8 : 0x26ffffff);
        c.drawCircle(x, y, r, fill);
        ring.setColor(on ? ACCENT : 0x40ffffff);
        c.drawCircle(x, y, r, ring);
    }

    private void arrow(Canvas c, int dx, int dy, boolean on) {
        float d = padR * 0.62f, s = padR * 0.16f;
        float cx = padX + dx * d, cy = padY + dy * d;
        Path p = new Path();
        // A rounded-looking triangle pointing outwards.
        p.moveTo(cx + dx * s, cy + dy * s);
        p.lineTo(cx - dx * s + dy * s, cy - dy * s + dx * s);
        p.lineTo(cx - dx * s - dy * s, cy - dy * s - dx * s);
        p.close();
        fill.setColor(on ? ACCENT : 0xccffffff);
        c.drawPath(p, fill);
    }

    // ------------------------------------------------------------- Touch --

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        int a = e.getActionMasked();
        if (a == MotionEvent.ACTION_DOWN || a == MotionEvent.ACTION_POINTER_DOWN) {
            int i = e.getActionIndex();
            boolean hit = press(e.getPointerId(i), e.getX(i), e.getY(i));
            // The DS: a finger off the controls is the stylus, the game's view takes it
            // (fingers are split between views, so the controls still work alongside).
            if (!hit && touchThrough && a == MotionEvent.ACTION_DOWN) return false;
        } else if (a == MotionEvent.ACTION_MOVE) {
            for (int i = 0; i < e.getPointerCount(); i++) move(e.getPointerId(i), e.getX(i), e.getY(i));
        } else if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_POINTER_UP) {
            release(e.getPointerId(e.getActionIndex()));
        } else if (a == MotionEvent.ACTION_CANCEL) {
            for (Integer id : new HashSet<>(fingerButton.keySet())) release(id);
            for (Integer id : new HashSet<>(fingerPad.keySet())) release(id);
        }
        invalidate();
        return true;
    }

    /** A finger comes down: on what? False when on none of the controls. */
    private boolean press(int id, float x, float y) {
        float dx = x - pauseX, dy = y - pauseY;
        if (dx * dx + dy * dy < pauseR * pauseR * 2.5f) { listener.pause(); return true; }
        dx = x - padX; dy = y - padY;
        if (dx * dx + dy * dy < padR * padR * 2.2f) {
            fingerPad.put(id, new HashSet<>());
            pad(id, x, y);
            return true;
        }
        for (Button b : face) if (b.hit(x, y)) { hold(id, b); return true; }
        for (Button b : shoulders) if (b.hit(x, y)) { hold(id, b); return true; }
        if (select.hit(x, y)) { hold(id, select); return true; }
        if (start.hit(x, y)) { hold(id, start); return true; }
        return false;
    }

    private void move(int id, float x, float y) {
        if (fingerPad.containsKey(id)) { pad(id, x, y); return; }
        // A finger sliding from B to A (and back) switches button, like on a real pad.
        Button now = fingerButton.get(id);
        if (now == null) return;
        for (Button b : face) {
            if (b != now && b.hit(x, y)) { up(now.key); fingerButton.put(id, b); keyDown(b.key); return; }
        }
    }

    private void release(int id) {
        Button b = fingerButton.remove(id);
        if (b != null) up(b.key);
        Set<Integer> dirs = fingerPad.remove(id);
        if (dirs != null) for (int k : dirs) up(k);
    }

    private void hold(int id, Button b) {
        fingerButton.put(id, b);
        keyDown(b.key);
    }

    /** Directions from the finger's angle around the pad's centre (8 ways). */
    private void pad(int id, float x, float y) {
        float dx = x - padX, dy = y - padY;
        Set<Integer> want = new HashSet<>();
        if (dx * dx + dy * dy > padR * padR * 0.04f) {
            double angle = Math.toDegrees(Math.atan2(dy, dx));     // 0 = right, 90 = down
            if (angle > -67.5 && angle < 67.5) want.add(KeyEvent.KEYCODE_DPAD_RIGHT);
            if (angle > 22.5 && angle < 157.5) want.add(KeyEvent.KEYCODE_DPAD_DOWN);
            if (angle > 112.5 || angle < -112.5) want.add(KeyEvent.KEYCODE_DPAD_LEFT);
            if (angle > -157.5 && angle < -22.5) want.add(KeyEvent.KEYCODE_DPAD_UP);
        }
        Set<Integer> had = fingerPad.get(id);
        for (int k : new HashSet<>(had)) if (!want.contains(k)) { had.remove(k); up(k); }
        for (int k : want) if (had.add(k)) keyDown(k);
    }

    private void keyDown(int key) {
        if (down.add(key)) {
            listener.key(key, true);
            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
        }
    }

    private void up(int key) {
        // Still held by another finger (two on the pad): keep it down.
        for (Button b : fingerButton.values()) if (b.key == key) return;
        for (Set<Integer> s : fingerPad.values()) if (s.contains(key)) return;
        if (down.remove(key)) listener.key(key, false);
    }

    /** Everything up (pause, quit). */
    void releaseAll() {
        fingerButton.clear();
        fingerPad.clear();
        for (int k : new HashSet<>(down)) { down.remove(k); listener.key(k, false); }
        invalidate();
    }
}
