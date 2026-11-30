package com.maos.launcher;

import android.os.Handler;
import android.os.Looper;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;

import java.util.ArrayList;
import java.util.List;

/**
 * Physical controllers (docs/CONTROLLERS.md): a DualShock 4 over Bluetooth,
 * the GameSir G8 over USB-C, any standard Android gamepad. Android gives them
 * all the same key codes and axes; this class turns them into what maOS
 * needs:
 *  - in a game: the button at the same place as the console's (bottom = B,
 *    right = A, as on Nintendo pads), and a player number per controller;
 *  - in maOS's menus: a few words (up, down, left, right, ok, back, home,
 *    menu, prev, next), held directions repeating like a keyboard.
 */
final class Pads {

    private Pads() { }

    /** True for a key or motion that comes from a gamepad or joystick. */
    static boolean isPad(int source) {
        return (source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                || (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    }

    /** True for a device that is a controller: external (Bluetooth, USB), not
     *  the phone's own parts (the Redmi's fingerprint sensor says JOYSTICK). */
    static boolean isController(InputDevice d) {
        return d != null && !d.isVirtual() && d.isExternal() && isPad(d.getSources());
    }

    /** The controllers plugged in or paired and connected now. */
    static List<InputDevice> controllers() {
        List<InputDevice> out = new ArrayList<>();
        for (int id : InputDevice.getDeviceIds()) {
            InputDevice d = InputDevice.getDevice(id);
            if (isController(d)) out.add(d);
        }
        return out;
    }

    /** Player number (0 = player 1) of a controller: in the order they are listed. */
    static int port(int deviceId) {
        List<InputDevice> all = controllers();
        for (int i = 0; i < all.size(); i++) if (all.get(i).getId() == deviceId) return Math.min(i, 3);
        return 0;
    }

    /**
     * Android names face buttons like an Xbox pad (A at the bottom, B on the
     * right); libretro like a Super Nintendo (B at the bottom, A on the
     * right). Swap them so each button keeps its place: the bottom one is B
     * on the NES and Game Boy, B on the Mega Drive's A/B/C row, and so on.
     */
    static int retroKey(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_BUTTON_A: return KeyEvent.KEYCODE_BUTTON_B;
            case KeyEvent.KEYCODE_BUTTON_B: return KeyEvent.KEYCODE_BUTTON_A;
            case KeyEvent.KEYCODE_BUTTON_X: return KeyEvent.KEYCODE_BUTTON_Y;
            case KeyEvent.KEYCODE_BUTTON_Y: return KeyEvent.KEYCODE_BUTTON_X;
            default: return keyCode;
        }
    }

    /** The direction pad of a motion: the hat (cross) if pressed, else the
     *  left stick past its middle. {x, y}, each -1, 0 or 1. */
    static int[] direction(MotionEvent e) {
        float x = e.getAxisValue(MotionEvent.AXIS_HAT_X);
        float y = e.getAxisValue(MotionEvent.AXIS_HAT_Y);
        if (Math.abs(x) < 0.5f && Math.abs(y) < 0.5f) {
            x = e.getAxisValue(MotionEvent.AXIS_X);
            y = e.getAxisValue(MotionEvent.AXIS_Y);
        }
        return new int[] { x > 0.5f ? 1 : x < -0.5f ? -1 : 0, y > 0.5f ? 1 : y < -0.5f ? -1 : 0 };
    }

    /** maOS's word for a button in its menus, or null when it has none. */
    static String menuWord(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_BUTTON_A: case KeyEvent.KEYCODE_DPAD_CENTER: return "ok";   // bottom: Cross, A
            case KeyEvent.KEYCODE_BUTTON_B: return "back";                                    // right: Circle, B
            case KeyEvent.KEYCODE_BUTTON_MODE: return "home";                                 // PS, Home
            case KeyEvent.KEYCODE_BUTTON_START: return "menu";                                // Options, Start
            case KeyEvent.KEYCODE_BUTTON_L1: return "prev";
            case KeyEvent.KEYCODE_BUTTON_R1: return "next";
            default: return null;
        }
    }

    /**
     * Turns stick and cross motions into menu words, a held direction
     * repeating (first after 400 ms, then every 130 ms).
     */
    static final class Repeater {
        interface Listener { void word(String word); }

        private final Handler handler = new Handler(Looper.getMainLooper());
        private final Listener listener;
        private String held;
        private final Runnable repeat = new Runnable() {
            @Override public void run() {
                if (held == null) return;
                listener.word(held);
                handler.postDelayed(this, 130);
            }
        };

        Repeater(Listener listener) { this.listener = listener; }

        void motion(MotionEvent e) {
            int[] d = direction(e);
            String w = d[1] < 0 ? "up" : d[1] > 0 ? "down" : d[0] < 0 ? "left" : d[0] > 0 ? "right" : null;
            if (w == null ? held == null : w.equals(held)) return;
            handler.removeCallbacks(repeat);
            held = w;
            if (w == null) return;
            listener.word(w);
            handler.postDelayed(repeat, 400);
        }

        void stop() {
            handler.removeCallbacks(repeat);
            held = null;
        }
    }
}
