package com.maos.launcher;

import android.content.Context;
import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileWriter;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * maOS's own crash log: files/logs/maos.log in maOS's folder
 * (Android/data/com.maos.launcher/files, readable over the cable:
 * `adb pull /sdcard/Android/data/com.maos.launcher/files/logs`).
 *
 * What goes in: a Java crash of maOS or of a game (caught as it happens),
 * an emulator core's native crash (read at the next start from Android's
 * crash buffer, as root), an interface version that did not start (Updater).
 * Kept under 256 KB: the older half goes first.
 */
final class CrashLog {

    private static final long MAX = 256 * 1024;

    private CrashLog() { }

    private static File file(Context ctx) {
        File dir = new File(ctx.getExternalFilesDir(null), "logs");
        dir.mkdirs();
        return new File(dir, "maos.log");
    }

    /** Add a dated entry. */
    static synchronized void write(Context ctx, String text) {
        try {
            File f = file(ctx);
            if (f.length() > MAX) {                     // keep the newer half
                byte[] all = java.nio.file.Files.readAllBytes(f.toPath());
                java.nio.file.Files.write(f.toPath(), java.util.Arrays.copyOfRange(all, all.length / 2, all.length));
            }
            String when = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new Date());
            try (FileWriter w = new FileWriter(f, true)) {
                w.write("=== " + when + " (maOS " + BuildInfo.version(ctx) + ")\n" + text.trim() + "\n\n");
            }
        } catch (Exception e) {
            Log.w("maOS", "crash log: " + e);
        }
    }

    /** Java crashes of this process go to the log, then Android handles them as usual. */
    static void install(Context ctx, String where) {
        final Context app = ctx.getApplicationContext();
        final Thread.UncaughtExceptionHandler android = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, e) -> {
            StringWriter s = new StringWriter();
            e.printStackTrace(new PrintWriter(s));
            write(app, where + " crashed (thread " + thread.getName() + "):\n" + s);
            if (android != null) android.uncaughtException(thread, e);
        });
    }

    /**
     * Native crashes (an emulator core) cannot be caught: at the next start,
     * as root, copy the maOS lines of Android's crash buffer into the log,
     * once (the buffer is cleared afterwards).
     */
    static void collectNative(Context ctx) {
        new Thread(() -> {
            try {
                Process p = new ProcessBuilder("su", "-c", "logcat -b crash -d -v time && logcat -b crash -c")
                        .redirectErrorStream(true).start();
                StringBuilder out = new StringBuilder();
                boolean ours = false;
                try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                    for (String line; (line = r.readLine()) != null; ) {
                        if (line.contains("com.maos.launcher")) ours = true;
                        out.append(line).append('\n');
                    }
                }
                p.waitFor();
                if (ours) write(ctx, "native crash (Android's crash buffer):\n" + out);
            } catch (Exception e) {
                Log.i("maOS", "crash log: no root for the crash buffer: " + e);
            }
        }, "maos-crashlog").start();
    }

    /** maOS's version, for the log entries. */
    static final class BuildInfo {
        static String version(Context ctx) {
            try {
                return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "?";
            }
        }
    }
}
