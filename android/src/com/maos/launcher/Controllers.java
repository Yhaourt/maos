package com.maos.launcher;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.InputDevice;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Paramètres > Manettes (docs/CONTROLLERS.md): the controllers connected now
 * (Bluetooth or USB, Pads), and Bluetooth pairing, since Android's own
 * settings are out of reach behind maOS: search, pair, forget.
 *
 * Events go to the UI through the listener as JSON:
 *   {"state": "searching" | "found" | "paired" | "failed" | "done", ...}
 * The UI then reads the whole state again with list().
 */
final class Controllers {

    interface Listener { void onEvent(String json); }

    private static final int SEARCH_MS = 30000;

    private final Context ctx;
    private final Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, BluetoothDevice> found = new LinkedHashMap<>();
    private boolean searching;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            String a = i.getAction();
            BluetoothDevice d = i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
            if (BluetoothDevice.ACTION_PAIRING_REQUEST.equals(a) && d != null && d.getAddress().equals(pairing) && privileged()) {
                // maOS as a system app: it confirms the pairing it asked for
                // itself, and Android's window never shows (docs/SYSTEM-APP.md).
                try {
                    int variant = i.getIntExtra(BluetoothDevice.EXTRA_PAIRING_VARIANT, -1);
                    if (variant == BluetoothDevice.PAIRING_VARIANT_PIN) d.setPin("0000".getBytes());
                    else d.setPairingConfirmation(true);
                    if (isOrderedBroadcast()) abortBroadcast();
                    Log.i("maOS", "controllers: pairing confirmed by maOS (variant " + variant + ")");
                } catch (Exception e) {
                    Log.w("maOS", "controllers: confirm: " + e);
                }
            } else if (BluetoothDevice.ACTION_FOUND.equals(a) && d != null && looksLikeController(d) && d.getBondState() != BluetoothDevice.BOND_BONDED) {
                found.put(d.getAddress(), d);
                event("found");
            } else if (BluetoothDevice.ACTION_BOND_STATE_CHANGED.equals(a) && d != null) {
                int s = i.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.BOND_NONE);
                int before = i.getIntExtra(BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE, BluetoothDevice.BOND_NONE);
                if (s == BluetoothDevice.BOND_BONDED) { found.remove(d.getAddress()); endPairing(); event("paired"); }
                else if (s == BluetoothDevice.BOND_NONE && before == BluetoothDevice.BOND_BONDING) { endPairing(); event("failed"); }
                else event("changed");
            } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(a) && searching) {
                searching = false;
                event("done");
            } else if (BluetoothAdapter.ACTION_STATE_CHANGED.equals(a)) {
                if (i.getIntExtra(BluetoothAdapter.EXTRA_STATE, 0) == BluetoothAdapter.STATE_ON && searching) discover();
                event("changed");
            }
        }
    };

    /** Lets Android's pairing confirmation window through the kiosk (Kiosk). */
    interface Gate { void allow(boolean on); }
    private final Gate gate;
    private String pairing;                            // address being paired, or null
    private final Runnable pairingTimeout = this::endPairing;

    private void endPairing() {
        handler.removeCallbacks(pairingTimeout);
        if (pairing == null) return;
        pairing = null;
        gate.allow(false);
    }

    Controllers(Context ctx, Gate gate, Listener listener) {
        this.ctx = ctx;
        this.gate = gate;
        this.listener = listener;
        IntentFilter f = new IntentFilter(BluetoothDevice.ACTION_FOUND);
        f.addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED);
        f.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
        f.addAction(BluetoothAdapter.ACTION_STATE_CHANGED);
        f.addAction(BluetoothDevice.ACTION_PAIRING_REQUEST);
        f.setPriority(IntentFilter.SYSTEM_HIGH_PRIORITY - 1);   // before Android's own window
        ctx.registerReceiver(receiver, f);
    }

    /** True when maOS runs as a system app with BLUETOOTH_PRIVILEGED (Magisk module). */
    boolean privileged() {
        return ctx.checkSelfPermission("android.permission.BLUETOOTH_PRIVILEGED") == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private static BluetoothAdapter adapter() {
        return BluetoothAdapter.getDefaultAdapter();
    }

    /** A gamepad, joystick or anything sold as a "controller". */
    private static boolean looksLikeController(BluetoothDevice d) {
        BluetoothClass c = d.getBluetoothClass();
        if (c != null && c.getMajorDeviceClass() == BluetoothClass.Device.Major.PERIPHERAL) return true;
        String n = d.getName();
        return n != null && n.toLowerCase().matches(".*(controller|gamepad|manette|dualshock|dualsense|gamesir|xbox|joy-?con|8bitdo).*");
    }

    /** The whole state, as JSON: {"bluetooth": on, "searching", "connected": [names],
     *  "paired": [{name, address}], "found": [{name, address}]}. */
    String list() {
        JSONObject o = new JSONObject();
        try {
            JSONArray connected = new JSONArray();
            for (InputDevice d : Pads.controllers()) connected.put(d.getName());
            o.put("connected", connected);
            BluetoothAdapter a = adapter();
            o.put("bluetooth", a != null && a.isEnabled());
            o.put("searching", searching);
            JSONArray paired = new JSONArray();
            if (a != null && a.isEnabled()) {
                for (BluetoothDevice d : a.getBondedDevices()) {
                    if (looksLikeController(d)) paired.put(new JSONObject().put("name", name(d)).put("address", d.getAddress()));
                }
            }
            o.put("paired", paired);
            JSONArray f = new JSONArray();
            for (BluetoothDevice d : found.values()) {
                f.put(new JSONObject().put("name", name(d)).put("address", d.getAddress()).put("pairing", d.getAddress().equals(pairing)));
            }
            o.put("found", f);
        } catch (Exception e) {
            Log.w("maOS", "controllers: " + e);
        }
        return o.toString();
    }

    private static String name(BluetoothDevice d) {
        String n = d.getName();
        if (n == null || n.isEmpty()) return "Manette";
        if (n.equals("Wireless Controller")) return "DualShock 4";   // what Sony's pads call themselves
        if (n.startsWith("DualSense")) return "DualSense";          // the DualShock 5
        return n;
    }

    /** Look for controllers in pairing mode for 30 s (Bluetooth switched on first). */
    boolean search() {
        BluetoothAdapter a = adapter();
        if (a == null) return false;
        found.clear();
        searching = true;
        event("searching");
        if (!a.isEnabled()) {
            if (!a.enable()) { searching = false; return false; }   // discover() follows STATE_ON
        } else {
            discover();
        }
        handler.removeCallbacks(stopSearch);
        handler.postDelayed(stopSearch, SEARCH_MS);
        return true;
    }

    private final Runnable stopSearch = () -> {
        BluetoothAdapter a = adapter();
        if (a != null) a.cancelDiscovery();
        if (searching) { searching = false; event("done"); }
    };

    private void discover() {
        BluetoothAdapter a = adapter();
        if (a == null) return;
        if (a.isDiscovering()) a.cancelDiscovery();
        if (!a.startDiscovery()) Log.w("maOS", "controllers: discovery refused");
    }

    /** Pair a controller found by search(). */
    boolean pair(String address) {
        BluetoothDevice d = found.get(address);
        if (d == null) return false;
        BluetoothAdapter a = adapter();
        if (a != null) a.cancelDiscovery();
        // Android will ask to confirm in its own window: let it through the
        // kiosk for this pairing (60 s at most).
        pairing = address;
        if (!privileged()) gate.allow(true);       // as a system app, maOS confirms it itself
        handler.removeCallbacks(pairingTimeout);
        handler.postDelayed(pairingTimeout, 60000);
        if (d.createBond()) return true;
        endPairing();
        return false;
    }

    /** Forget a paired controller (Android's hidden removeBond). */
    boolean forget(String address) {
        BluetoothAdapter a = adapter();
        if (a == null || address == null) return false;
        for (BluetoothDevice d : a.getBondedDevices()) {
            if (!d.getAddress().equals(address)) continue;
            try {
                Object ok = d.getClass().getMethod("removeBond").invoke(d);
                event("changed");
                return Boolean.TRUE.equals(ok);
            } catch (Exception e) {
                Log.w("maOS", "controllers: forget: " + e);
                return false;
            }
        }
        return false;
    }

    private void event(String state) {
        try {
            listener.onEvent(new JSONObject().put("state", state).toString());
        } catch (Exception ignored) { /* never */ }
    }
}
