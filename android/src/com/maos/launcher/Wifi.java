package com.maos.launcher;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.wifi.ScanResult;
import android.net.wifi.SupplicantState;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Wi-Fi from inside maOS, so guests can join a network without the Android
 * settings (hidden in kiosk mode).
 *
 * Android 10 keeps network scans and connections for system apps and the
 * device owner, which maOS is in kiosk mode: it grants itself the location
 * permission and turns location on (needed to see network names). Without
 * the device owner, isAvailable() is false and maOS hides the feature.
 *
 * Events go to the UI through `listener` as JSON:
 *   {"type":"scan","networks":[{"ssid":"Box","level":0-3,"secure":true}, ...]}
 *   {"type":"status", ...status()}
 */
@SuppressWarnings("deprecation")   // WifiConfiguration & co: still the way for a device owner on Android 10
class Wifi {

    interface Listener { void onEvent(String json); }

    private final Context ctx;
    private final WifiManager wm;
    private final Listener listener;
    private volatile String connecting;  // SSID being joined, until connected or failed (two threads)

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (WifiManager.SCAN_RESULTS_AVAILABLE_ACTION.equals(action)) {
                listener.onEvent(scanEvent());
                keepOnTwoGhz();
            } else if (WifiManager.SUPPLICANT_STATE_CHANGED_ACTION.equals(action)
                    && intent.getIntExtra(WifiManager.EXTRA_SUPPLICANT_ERROR, 0) == WifiManager.ERROR_AUTHENTICATING) {
                listener.onEvent(statusEvent("wrong-password"));
                connecting = null;
            } else {
                listener.onEvent(statusEvent(null));
            }
        }
    };

    Wifi(Context ctx, Listener listener) {
        this.ctx = ctx;
        this.wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        this.listener = listener;
        IntentFilter f = new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION);
        f.addAction(WifiManager.NETWORK_STATE_CHANGED_ACTION);
        f.addAction(WifiManager.SUPPLICANT_STATE_CHANGED_ACTION);
        f.addAction(WifiManager.WIFI_STATE_CHANGED_ACTION);
        ctx.registerReceiver(receiver, f);
    }

    void close() {
        try { ctx.unregisterReceiver(receiver); } catch (Exception e) { /* already gone */ }
    }

    private boolean isOwner() {
        DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
        return dpm != null && dpm.isDeviceOwnerApp(ctx.getPackageName());
    }

    /** As device owner: allow ourselves to see networks (location permission, location on). */
    void prepare() {
        if (!isOwner()) return;
        DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
        ComponentName admin = new ComponentName(ctx, AdminReceiver.class);
        try {
            dpm.setPermissionGrantState(admin, ctx.getPackageName(), Manifest.permission.ACCESS_FINE_LOCATION,
                    DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
        } catch (Exception e) { /* older policy: granted by build.ps1 instead */ }
        try {
            if (Settings.Secure.getInt(ctx.getContentResolver(), Settings.Secure.LOCATION_MODE, 0) == 0) {
                dpm.setSecureSetting(admin, Settings.Secure.LOCATION_MODE,
                        String.valueOf(Settings.Secure.LOCATION_MODE_HIGH_ACCURACY));
            }
        } catch (Exception e) { /* not allowed here: build.ps1 turns location on */ }
    }

    boolean isAvailable() {
        return wm != null && isOwner();
    }

    private boolean onWifi() {
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        android.net.NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return caps != null && caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    /** {"enabled":bool,"connected":bool,"ssid":"...","level":0-3,"connecting":"..."} */
    String status() {
        return statusEvent(null);
    }

    private String statusEvent(String error) {
        try {
            JSONObject o = new JSONObject();
            o.put("type", "status");
            o.put("enabled", wm.isWifiEnabled());
            WifiInfo info = wm.getConnectionInfo();
            boolean connected = info != null && info.getNetworkId() != -1
                    && info.getSupplicantState() == SupplicantState.COMPLETED && info.getIpAddress() != 0;
            String ssid = connected ? unquote(info.getSSID()) : "";
            // Without location (permission or setting), Android hides the
            // network's name and id: still connected if a Wi-Fi network is up.
            if (!connected && onWifi()) {
                connected = true;
                if (info != null && info.getSSID() != null && !info.getSSID().contains("unknown ssid")) ssid = unquote(info.getSSID());
            }
            o.put("connected", connected);
            o.put("ssid", ssid);
            o.put("level", connected ? Math.max(1, WifiManager.calculateSignalLevel(info.getRssi(), 4)) : 0);
            if (connected && ssid.equals(connecting)) connecting = null;
            o.put("connecting", connecting == null ? "" : connecting);
            if (error != null) o.put("error", error);
            return o.toString();
        } catch (Exception e) {
            return "{\"type\":\"status\",\"enabled\":false,\"connected\":false}";
        }
    }

    /** Start a scan; results come as a "scan" event. Returns the last known results. */
    String scan() {
        try { wm.startScan(); } catch (Exception e) { /* throttled: cached results */ }
        return scanEvent();
    }

    private String scanEvent() {
        try {
            // One entry per name, the strongest signal, strongest first.
            Map<String, ScanResult> best = new HashMap<>();
            List<ScanResult> results = wm.getScanResults();
            if (results != null) {
                for (ScanResult r : results) {
                    if (r.SSID == null || r.SSID.isEmpty()) continue;
                    if (r.capabilities != null && r.capabilities.contains("WEP")) continue;   // old WEP: maOS joins WPA networks only
                    ScanResult b = best.get(r.SSID);
                    if (b == null || r.level > b.level) best.put(r.SSID, r);
                }
            }
            List<ScanResult> sorted = new java.util.ArrayList<>(best.values());
            java.util.Collections.sort(sorted, (a, b) -> b.level - a.level);
            JSONArray list = new JSONArray();
            for (ScanResult r : sorted) {
                JSONObject n = new JSONObject();
                n.put("ssid", r.SSID);
                n.put("level", Math.max(1, WifiManager.calculateSignalLevel(r.level, 4)));
                n.put("secure", isSecure(r));
                list.put(n);
            }
            JSONObject o = new JSONObject();
            o.put("type", "scan");
            o.put("networks", list);
            return o.toString();
        } catch (Exception e) {
            return "{\"type\":\"scan\",\"networks\":[]}";
        }
    }

    private static boolean isSecure(ScanResult r) {
        String c = r.capabilities == null ? "" : r.capabilities;
        return c.contains("WPA") || c.contains("SAE") || c.contains("PSK");
    }

    /** Join a network (password empty for an open one). Progress comes as "status" events. */
    boolean connect(String ssid, String password) {
        if (!isAvailable() || ssid == null || ssid.isEmpty()) return false;
        try {
            if (!wm.isWifiEnabled()) wm.setWifiEnabled(true);
            // Forget an older entry with the same name: the password may have changed.
            List<WifiConfiguration> known = wm.getConfiguredNetworks();
            if (known != null) {
                for (WifiConfiguration c : known) {
                    if (ssid.equals(unquote(c.SSID))) wm.removeNetwork(c.networkId);
                }
            }
            WifiConfiguration conf = new WifiConfiguration();
            conf.SSID = "\"" + ssid + "\"";
            if (password == null || password.isEmpty()) {
                conf.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE);
            } else {
                conf.preSharedKey = "\"" + password + "\"";
            }
            String twoGhz = twoGhzBssid(ssid);
            if (twoGhz != null) conf.BSSID = twoGhz;
            int id = wm.addNetwork(conf);
            if (id == -1) return false;
            connecting = ssid;
            // Out of range, refused...: after 30 s without a connection, give up.
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                if (!ssid.equals(connecting)) return;
                connecting = null;
                listener.onEvent(statusEvent("timeout"));
            }, 30000);
            wm.disconnect();
            boolean ok = wm.enableNetwork(id, true);
            wm.reconnect();
            wm.saveConfiguration();
            listener.onEvent(statusEvent(null));
            return ok;
        } catch (Exception e) {
            connecting = null;
            return false;
        }
    }

    // ------------------------------------------------------------ 2.4 GHz ----
    // Screen mirroring (Miracast) opens a Wi-Fi Direct link on the channel the
    // console is on, and this phone's chip cannot open it on 5 GHz. So when a
    // box broadcasts the same name on both bands, maOS stays on its 2.4 GHz
    // access point (pinned by BSSID). Speed is plenty for maOS.

    /** BSSID of the strongest 2.4 GHz access point named `ssid`, when that name is also on 5 GHz. */
    private String twoGhzBssid(String ssid) {
        List<ScanResult> results = wm.getScanResults();
        if (results == null) return null;
        ScanResult best = null;
        boolean fiveGhz = false;
        for (ScanResult r : results) {
            if (!ssid.equals(r.SSID)) continue;
            if (r.frequency > 4900) fiveGhz = true;
            else if (r.frequency < 2500 && (best == null || r.level > best.level)) best = r;
        }
        return fiveGhz && best != null ? best.BSSID : null;
    }

    /** Connected on 5 GHz to a network maOS saved: move it to the 2.4 GHz access point. */
    private void keepOnTwoGhz() {
        try {
            WifiInfo info = wm.getConnectionInfo();
            if (info == null || info.getNetworkId() == -1 || info.getFrequency() < 4900) return;
            String bssid = twoGhzBssid(unquote(info.getSSID()));
            if (bssid == null) return;
            List<WifiConfiguration> known = wm.getConfiguredNetworks();
            if (known == null) return;
            for (WifiConfiguration c : known) {
                if (c.networkId != info.getNetworkId()) continue;
                if (bssid.equalsIgnoreCase(c.BSSID)) return;   // already pinned
                c.BSSID = bssid;
                if (wm.updateNetwork(c) == -1) return;           // not maOS's own entry
                wm.disconnect();
                wm.enableNetwork(c.networkId, true);
                wm.reconnect();
                wm.saveConfiguration();
                return;
            }
        } catch (Exception e) { /* keep the current connection */ }
    }

    /** Leave the current network and stay off it (no automatic reconnection). */
    boolean disconnect() {
        if (!isAvailable()) return false;
        try {
            WifiInfo info = wm.getConnectionInfo();
            if (info != null && info.getNetworkId() != -1) wm.disableNetwork(info.getNetworkId());
            connecting = null;
            boolean ok = wm.disconnect();
            listener.onEvent(statusEvent(null));
            return ok;
        } catch (Exception e) {
            return false;
        }
    }

    private static String unquote(String s) {
        if (s == null) return "";
        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) return s.substring(1, s.length() - 1);
        return "<unknown ssid>".equals(s) ? "" : s;
    }
}
