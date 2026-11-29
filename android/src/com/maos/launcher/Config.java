package com.maos.launcher;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * This console's configuration, written by the maOS installer (or by hand):
 * config.json in maOS's own folder (Android/data/com.maos.launcher/files),
 * or the old /sdcard/maOS/config.json. Modules, personal apps, game names
 * (see README, "The console's configuration"). The UI reads it too (bridge
 * getConfig). A console set up by QR code has none: every module on.
 */
final class Config {

    private Config() { }

    static File file() {
        File mine = new File(Games.gamesDir(), "config.json");
        return mine.isFile() ? mine : new File(Games.maosDir(), "config.json");
    }

    /** The file's text, "" when there is none (or it is unreasonably big). */
    static String text() {
        File f = file();
        if (!f.isFile() || f.length() > 256 * 1024) return "";
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int n = 0;
            for (int r; n < b.length && (r = in.read(b, n, b.length - n)) > 0; ) n += r;
            return new String(b, 0, n, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    /** Parsed; an empty object when missing or broken (every module on). */
    static JSONObject read() {
        try {
            String t = text();
            return t.isEmpty() ? new JSONObject() : new JSONObject(t);
        } catch (Exception e) {
            return new JSONObject();
        }
    }
}
