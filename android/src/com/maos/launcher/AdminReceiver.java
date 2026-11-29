package com.maos.launcher;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Device admin component. maOS becomes the device owner (the phone shows only
 * maOS, see Kiosk) one of two ways:
 *   - Android's own setup: on a reset phone, the QR code from the maOS site
 *     at the welcome screen; Android downloads maOS, makes it device owner,
 *     then tells it here;
 *   - from a computer: the installer ("dpm set-device-owner").
 */
public class AdminReceiver extends DeviceAdminReceiver {

    /** QR code setup done: maOS gives itself what it needs and starts. */
    @Override
    public void onProfileProvisioningComplete(Context ctx, Intent intent) {
        Owner.prepare(ctx);
        ctx.startActivity(new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
}
