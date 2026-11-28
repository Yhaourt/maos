package com.maos.launcher;

import android.app.admin.DeviceAdminReceiver;

/**
 * Device admin component. Once maOS is the device owner (set once from the PC:
 * build.ps1 -Kiosk), it may lock the phone on maOS (kiosk mode, see Kiosk).
 */
public class AdminReceiver extends DeviceAdminReceiver {
}
