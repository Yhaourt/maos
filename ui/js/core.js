// core.js: what every part of maOS shares. Loaded first.
//
// maOS runs inside the Android shell (WebView). The shell exposes a
// `window.MaOS` bridge for hardware info; without it (in a desktop browser),
// maOS falls back to web APIs so the UI can be previewed anywhere.
//
// The phone's WebView 83 cannot load ES modules from files, so the scripts
// share one object, `window.maos`, and are loaded in order by index.html:
// version, apps, core, home, gamesheet, store, cast, profiles, settings, main.

(function () {
  'use strict';

  var M = window.maos = {};

  M.VERSION = window.MAOS_VERSION || '0.0.0';
  M.bridge = window.MaOS || null;
  M.$ = function (id) { return document.getElementById(id); };

  // Text placed in HTML built from strings.
  M.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };

  // -------------------------------------------------------------- Storage ----
  // The WebView's local storage survives reboots and updates. Never throws.
  // Values are kept in memory once read: settings are read on every tap
  // (sounds, auto sleep), and only maOS writes them.

  var cache = {};
  function load(key, fallback) {
    if (!(key in cache)) {
      try {
        var v = localStorage.getItem(key);
        cache[key] = v === null ? undefined : JSON.parse(v);
      } catch (e) { cache[key] = undefined; }
    }
    return cache[key] === undefined ? fallback : cache[key];
  }
  function store(key, value) {
    cache[key] = value;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }
  function forget(key) {
    cache[key] = undefined;
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------- Profiles ----
  // Everyone has a profile: a first name and a colour. Installed apps and
  // settings belong to the profile in use ("maos.p.<id>.<key>"). The list and
  // the last profile used are kept on the console.

  M.PROFILE_COLORS = {
    blue: ['#5ccbf2', '#2f8fe0'],
    pink: ['#ff9ac2', '#f0568f'],
    orange: ['#ffc06b', '#ff8a3d'],
    green: ['#7fe0a6', '#2fb879'],
    purple: ['#b9a2ff', '#7a5cf0'],
    red: ['#ff9a8a', '#ef5a5a'],
    teal: ['#7ce8dc', '#16b3a3'],
    black: ['#5b606e', '#1d2028'],
  };

  var profiles = load('maos.profiles', null);
  if (!Array.isArray(profiles) || !profiles.length) {
    profiles = [{ id: 'p' + Date.now().toString(36), name: 'Joueur 1', color: 'blue' }];   // a new console
    store('maos.profiles', profiles);
  }
  // The admin profile (the console owner's) is built in: always there, never
  // deleted, and entering it asks for a code (see profiles.js).
  if (!profiles.some(function (p) { return p.admin; })) {
    profiles.push({ id: 'admin', name: 'Admin', color: 'purple', admin: true });
    store('maos.profiles', profiles);
  }
  var currentId = load('maos.profile', null);
  if (!profiles.some(function (p) { return p.id === currentId; })) currentId = profiles[0].id;

  function profileKey(key) { return 'maos.p.' + currentId + '.' + key; }
  function saveProfiles() { store('maos.profiles', profiles); }

  // Most recently used first (lastUsed: time of the last switch to it).
  M.profiles = function () {
    return profiles.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) {
      return (b.p.lastUsed || 0) - (a.p.lastUsed || 0) || a.i - b.i;   // stable for never-used ones
    }).map(function (x) { return x.p; });
  };
  M.profileById = function (id) { return profiles.filter(function (p) { return p.id === id; })[0]; };
  M.currentProfile = function () { return M.profileById(currentId); };
  M.profileGradient = function (p) {
    var c = M.PROFILE_COLORS[p.color] || M.PROFILE_COLORS.blue;
    return 'linear-gradient(135deg, ' + c[0] + ', ' + c[1] + ')';
  };
  M.profileInitial = function (p) { return (p.name.trim().charAt(0) || '?').toUpperCase(); };
  // A profile's round avatar (its initial on its colour); cls: small, big, huge.
  M.avatar = function (p, cls) {
    return '<span class="avatar ' + (cls || '') + '" style="background:' + M.profileGradient(p) + '">' +
      M.esc(M.profileInitial(p)) + '</span>';
  };

  // Parts of maOS that show profile data redraw on this event.
  var listeners = [];
  M.onProfileChange = function (fn) { listeners.push(fn); };
  function profileChanged() { listeners.forEach(function (fn) { fn(); }); }

  // Adds the profile when its id is new, otherwise updates it. Returns it.
  M.saveProfile = function (p) {
    var existing = M.profileById(p.id);
    if (existing) { existing.name = p.name; existing.color = p.color; }
    else {
      p.id = p.id || 'p' + Date.now().toString(36);
      profiles.push(p);
    }
    saveProfiles();
    profileChanged();
    return M.profileById(p.id);
  };
  M.deleteProfile = function (id) {
    if (M.profileById(id) && M.profileById(id).admin) return;   // the admin profile stays
    var players = profiles.filter(function (p) { return !p.admin; });
    if (players.length < 2) return;                                // keep at least one player
    profiles = profiles.filter(function (p) { return p.id !== id; });
    Object.keys(DEFAULTS).forEach(function (k) { forget('maos.p.' + id + '.' + k); });
    saveProfiles();
    if (id === currentId) M.switchProfile(profiles.filter(function (p) { return !p.admin; })[0].id);   // never into admin without the code
    else profileChanged();
  };
  M.switchProfile = function (id) {
    if (!M.profileById(id)) return;
    currentId = id;
    M.profileById(id).lastUsed = Date.now();
    saveProfiles();
    store('maos.profile', id);
    profileChanged();
  };

  // Admin code: 4 digits, kept on the console. It keeps players out of the
  // admin profile; it is not a real security barrier (anyone with adb could read it).
  M.hasAdminCode = function () { return typeof load('maos.adminCode', null) === 'string'; };
  M.checkAdminCode = function (code) { return load('maos.adminCode', null) === code; };
  M.setAdminCode = function (code) { store('maos.adminCode', code); };

  // ------------------------------------------------------------ Settings ----
  // Per profile.

  var DEFAULTS = { sound: true, volume: 60, played: null };   // volume: 10 to 100 %, 60 = the original level; played: { appId: time of last launch }
  M.getSetting = function (key) { return load(profileKey(key), DEFAULTS[key]); };
  // keep: false while a slider moves (used right away, saved on release).
  M.setSetting = function (key, value, keep) {
    if (keep === false) cache[profileKey(key)] = value; else store(profileKey(key), value);
  };

  // Console-wide (same for every profile).
  M.getGlobal = function (key, fallback) { return load('maos.' + key, fallback); };
  M.setGlobal = function (key, value) { store('maos.' + key, value); };

  // --------------------------------------------------------- Brightness ----
  // Screen brightness for maOS, 0.05 to 1, kept for the whole console. Until
  // it is set, the phone's own brightness is used. Shell 0.4.20+ takes the key
  // (then sets the phone's brightness, games included); older shells don't.

  M.BRIGHTNESS_MIN = 0.05;
  M.getBrightness = function () { return M.getGlobal('brightness', null); };
  // -1: the phone's own level; under 0.05: only maOS's window is dimmed (sleep).
  M.shellBrightness = function (v) {
    if (!M.bridge || !M.bridge.setBrightness) return;
    try { M.bridge.setBrightness(window.maosKey, v); } catch (e) { M.bridge.setBrightness(v); }
  };
  // keep: false while the slider moves (shown, not saved yet).
  M.setBrightness = function (value, keep) {
    var v = Math.max(M.BRIGHTNESS_MIN, Math.min(1, value));
    if (keep !== false) M.setGlobal('brightness', v);
    M.shellBrightness(v);
  };
  M.applyBrightness = function () {
    var v = M.getBrightness();
    M.shellBrightness(v === null ? -1 : v);
  };

  // A rooted console (Magisk): TV, battery limit, power, real sleep.
  // "09:05"
  M.hhmm = function (d) { return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

  M.isRooted = function () { return !!(M.bridge && M.bridge.isRooted && M.bridge.isRooted()); };

  // ------------------------------------------------------------ Wi-Fi ----
  // Last Wi-Fi status from the shell (updated by its events, see settings.js).
  // In a browser (preview), the connection is the browser's.

  var wifi = null;
  M.wifiStatus = function () {
    if (!wifi) {
      try { wifi = JSON.parse(M.bridge.getWifiStatus()); } catch (e) { wifi = { connected: navigator.onLine, ssid: '' }; }
    }
    return wifi;
  };
  M.setWifiStatus = function (s) { wifi = s; };
  M.wifiConnected = function () { return !!M.wifiStatus().connected; };

  // Apps that need the network: without Wi-Fi, say so and offer the settings.
  M.needsWifi = function () {
    if (M.wifiConnected()) return false;
    M.haptic(30);
    M.showToast('<span>Connecte maOS au <b>Wi-Fi</b></span><button class="toast-btn" id="toast-wifi">Wi-Fi</button>');
    M.$('toast-wifi').addEventListener('click', function () { M.hideToast(); M.openSettings('wifi'); });
    return true;
  };

  // --------------------------------------------------------- Auto sleep ----
  // Minutes without a touch before maOS goes to sleep (0 = never), kept for
  // the whole console. main.js counts the time.

  M.AUTO_SLEEP_CHOICES = [0, 2, 5, 10];
  M.getAutoSleep = function () { return M.getGlobal('autoSleep', 0); };
  M.setAutoSleep = function (min) { M.setGlobal('autoSleep', min); if (M.onAutoSleepChange) M.onAutoSleepChange(); };

  // --------------------------------------------------------------- Volume ----
  // The phone's media volume (shell 0.4.17+): maOS sounds, RetroArch games
  // and casting all play on it, so Paramètres > Écran et son sets it for real.
  // Older shells and browsers only have the interface sounds' own volume.

  M.systemVolume = function () { return !!(M.bridge && M.bridge.getVolume && M.bridge.setVolume); };
  M.getVolume = function () { return M.systemVolume() ? M.bridge.getVolume() : M.getSetting('volume'); };
  // keep: false while the slider moves (the phone's volume follows anyway).
  M.setVolume = function (pct, keep) {
    if (M.systemVolume()) M.bridge.setVolume(window.maosKey, pct);
    else M.setSetting('volume', pct, keep);
  };

  // --------------------------------------------------------------- Sounds ----
  // Soft UI sounds made with the Web Audio API (no audio files to ship).

  var audio = null;
  function tone(freq, ms, type, volume, glideTo) {
    if (!M.getSetting('sound')) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      var t = audio.currentTime;
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t);
      if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + ms / 1000);
      gain.gain.setValueAtTime(0.0001, t);
      // On the console (shell 0.4.17+) the phone's media volume sets the level;
      // in a browser (older shells too) the profile's own volume scales it.
      var level = (volume || 0.05) * (M.systemVolume() ? 1 : M.getSetting('volume') / 60);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(t);
      osc.stop(t + ms / 1000 + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  M.sfx = {
    select: function () { tone(1046, 60, 'sine', 0.04); },
    open: function () { tone(523, 200, 'sine', 0.06, 1046); },
    back: function () { tone(880, 150, 'sine', 0.04, 440); },
    toggle: function () { tone(784, 50, 'triangle', 0.04); setTimeout(function () { tone(1175, 70, 'triangle', 0.04); }, 60); },
    installed: function () {
      [784, 988, 1319].forEach(function (f, i) { setTimeout(function () { tone(f, 140, 'sine', 0.05); }, i * 90); });
    },
  };
  M.haptic = function (ms) { if (M.bridge && M.bridge.vibrate) M.bridge.vibrate(ms || 12); };

  // ---------------------------------------------------------------- Icons ----

  M.ICONS = {
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    sleep: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v8"/><path d="M6.3 6.8a7.5 7.5 0 1 0 11.4 0"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2.6"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/></svg>',
    manage: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="2.2"/><rect x="13" y="4" width="7" height="7" rx="2.2"/><rect x="4" y="13" width="7" height="7" rx="2.2"/><rect x="13" y="13" width="7" height="7" rx="2.2"/></svg>',
    wifi: function (level) {
      var c = function (i) { return i <= level ? 'currentColor' : 'rgba(127,127,127,.3)'; };
      return '<svg viewBox="0 0 24 24" fill="none" stroke-width="2.2" stroke-linecap="round">' +
        '<path d="M2.5 9a14 14 0 0 1 19 0" stroke="' + c(3) + '"/>' +
        '<path d="M5.5 12.5a9.5 9.5 0 0 1 13 0" stroke="' + c(2) + '"/>' +
        '<path d="M8.6 16a5 5 0 0 1 6.8 0" stroke="' + c(1) + '"/>' +
        '<circle cx="12" cy="19.4" r="1.4" fill="' + c(1) + '" stroke="none"/></svg>';
    },
  };

  // ---------------------------------------------------------------- Toast ----

  // A pill at the bottom: an accent dot, the message, and optionally one
  // button (class "toast-btn"), which makes the toast hug it on the right.
  var toastTimer = null;
  M.showToast = function (html, sticky) {
    var t = M.$('toast');
    t.innerHTML = '<span class="toast-dot"></span>' + html;
    t.classList.toggle('with-action', html.indexOf('toast-btn') !== -1);
    t.hidden = true;
    void t.offsetWidth;                // restart the entrance animation
    t.hidden = false;
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(function () { t.hidden = true; }, 4000);
  };
  M.hideToast = function () { clearTimeout(toastTimer); M.$('toast').hidden = true; };

  // ---------------------------------------------------------------- Pages ----
  // Full pages (Boutique, settings, profiles) open and close the same way.

  M.openPage = function (page) {
    clearTimeout(page.closeTimer);
    page.classList.remove('closing');
    page.hidden = false;
    M.sfx.open();
  };
  M.closePage = function (page, silent) {
    if (page.hidden) return;
    page.classList.add('closing');
    if (!silent) M.sfx.back();
    page.closeTimer = setTimeout(function () { page.hidden = true; }, 260);
  };
  M.setupBackButton = function (id, action) {
    var b = M.$(id);
    b.innerHTML = M.ICONS.back;
    b.addEventListener('click', action);
  };

  // ------------------------------------------------------- Installed apps ----
  // The catalog comes with maOS (js/apps.js). Like on the Switch, apps are
  // installed for the whole console: every profile sees them (each profile
  // keeps its own settings and game saves). System apps (the Boutique) are
  // always installed and come after the others.

  M.CATALOG = window.MAOS_APPS || [];
  M.appById = function (id) { return M.CATALOG.filter(function (a) { return a.id === id; })[0]; };
  function isUserApp(id) { var a = M.appById(id); return !!a && !a.system; }
  var systemApps = M.CATALOG.filter(function (a) { return a.system; });

  // Before maOS 0.9.11 each profile had its own list: they are merged once,
  // so nobody loses an app.
  if (!Array.isArray(load('maos.installed', null))) {
    var merged = M.CATALOG.filter(function (a) { return a.preinstalled; }).map(function (a) { return a.id; });
    profiles.forEach(function (p) {
      var key = 'maos.p.' + p.id + '.installed';
      (load(key, []) || []).forEach(function (id) { if (merged.indexOf(id) === -1) merged.push(id); });
      forget(key);
    });
    store('maos.installed', merged);
  }
  var installed = load('maos.installed', []).filter(isUserApp);   // in install order; drops apps removed from the catalog
  M.isInstalled = function (id) {
    var a = M.appById(id);
    return !!a && (a.system || installed.indexOf(id) !== -1);
  };
  // Most recently launched by this profile first (like the Switch), never
  // launched ones next in install order; system apps (the Boutique) last.
  M.installedApps = function () {
    var played = M.getSetting('played') || {};
    return installed.map(function (id, i) { return { app: M.appById(id), i: i, t: played[id] || 0 }; })
      .sort(function (a, b) { return b.t - a.t || a.i - b.i; })
      .map(function (x) { return x.app; })
      .concat(systemApps);
  };
  // An app was just launched: it moves to the front of this profile's shelf.
  M.markPlayed = function (id) {
    var played = {};
    var old = M.getSetting('played') || {};
    Object.keys(old).forEach(function (k) { if (installed.indexOf(k) !== -1) played[k] = old[k]; });   // forget uninstalled apps
    played[id] = Date.now();
    M.setSetting('played', played);
  };
  M.setInstalled = function (id, yes) {
    if (!isUserApp(id)) return;
    installed = installed.filter(function (x) { return x !== id; });
    if (yes) installed.push(id);
    store('maos.installed', installed);
  };
  // Uninstalling is the same from the Boutique and the home manage mode.
  M.uninstallApp = function (app) {
    if (app.system) return;
    M.setInstalled(app.id, false);
    // A downloaded game: its file goes too (the profiles' saves stay).
    if (app.download && app.game && M.bridge && M.bridge.deleteGame) M.bridge.deleteGame(window.maosKey, app.game.rom);
    M.renderShelf();
    M.sfx.back();
    M.haptic(15);
    M.showToast('<span><b>' + M.esc(app.name) + '</b> a été désinstallé</span>');
  };

  // An app's icon: its gradient tile with the white drawing, at any size.
  M.gradient = function (app) { return 'linear-gradient(145deg, ' + app.colors[0] + ', ' + app.colors[1] + ')'; };
  // Box art: a game may have `art`, an image kept on the console only (in
  // /sdcard/maOS/art, like the ROMs: never in maOS itself). It covers the
  // tile; if it is missing (or in a desktop browser) the drawn icon shows.
  M.ART_DIR = 'file:///storage/emulated/0/maOS/art/';
  M.appArt = function (app) {
    if (!app.art || !M.bridge) return '';
    return '<img class="tile-art" alt="" src="' + M.ART_DIR + M.esc(app.art) + '"' +
      (app.artPosition ? ' style="object-position:50% ' + M.esc(app.artPosition) + '"' : '') +
      ' onerror="this.parentNode.removeChild(this)">';
  };
  M.appIcon = function (app, cls) {
    return '<span class="app-icon ' + (cls || '') + '" style="background:' + M.gradient(app) + '">' +
      '<span class="tile-icon">' + app.icon + '</span>' + M.appArt(app) + '</span>';
  };
})();
