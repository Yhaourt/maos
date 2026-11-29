package com.maos.launcher;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Resources;
import android.provider.Settings;

/**
 * The phone's own screen brightness (not only maOS's window), so it holds in
 * games and while casting. maOS is the device owner, which may change it
 * (DevicePolicyManager.setSystemSetting); otherwise WRITE_SETTINGS if granted.
 */
final class Brightness {

    private Brightness() { }

    /** The phone's brightness scale (255 on most phones; read from Android). */
    private static int max() {
        Resources r = Resources.getSystem();
        int id = r.getIdentifier("config_screenBrightnessSettingMaximum", "integer", "android");
        int max = id != 0 ? r.getInteger(id) : 255;
        return max > 0 ? max : 255;
    }

    /** 0.0 to 1.0; true when the phone's brightness was set. */
    static boolean set(Context ctx, float value) {
        int level = Math.max(1, Math.round(Math.min(value, 1f) * max()));
        String mode = String.valueOf(Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);   // no auto-brightness on top
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm != null && dpm.isDeviceOwnerApp(ctx.getPackageName())) {
                ComponentName admin = new ComponentName(ctx, AdminReceiver.class);
                dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS_MODE, mode);
                dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS, String.valueOf(level));
                return true;
            }
        } catch (Exception e) { /* not allowed: try below */ }
        try {
            if (Settings.System.canWrite(ctx)) {
                Settings.System.putInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS_MODE,
                        Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
                Settings.System.putInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, level);
                return true;
            }
        } catch (Exception e) { /* keep maOS's window brightness */ }
        return false;
    }

    /** The phone's brightness now, 0.0 to 1.0 (0.7 if unknown). */
    static float get(Context ctx) {
        try {
            int level = Settings.System.getInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
            return Math.max(0f, Math.min(1f, level / (float) max()));
        } catch (Exception e) {
            return 0.7f;
        }
    }
}
