// maos.js: maOS home screen logic.
//
// Runs inside the maOS Android shell (WebView). The shell exposes a
// `window.MaOS` bridge for hardware info; without it (in a desktop browser),
// maOS falls back to web APIs so the UI can be previewed anywhere.

(function () {
  'use strict';

  var VERSION = window.MAOS_VERSION || '0.0.0';
  var bridge = window.MaOS || null;
  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------ Settings ----
  // Stored in the WebView's local storage, so they survive reboots and updates.

  var DEFAULTS = { theme: 'light', sound: true, visiorUrl: 'http://192.168.1.10:8080' };
  function getSetting(key) {
    try {
      var v = localStorage.getItem('maos.' + key);
      return v === null ? DEFAULTS[key] : JSON.parse(v);
    } catch (e) { return DEFAULTS[key]; }
  }
  function setSetting(key, value) {
    try { localStorage.setItem('maos.' + key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  // --------------------------------------------------------------- Sounds ----
  // Soft UI sounds made with the Web Audio API (no audio files to ship).

  var audio = null;
  function tone(freq, ms, type, volume, glideTo) {
    if (!getSetting('sound')) return;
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
      gain.gain.exponentialRampToValueAtTime(volume || 0.06, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + ms / 1000 + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  var sfx = {
    select: function () { tone(1046, 70, 'sine', 0.05); },
    open: function () { tone(523, 220, 'sine', 0.07, 1046); },
    back: function () { tone(880, 160, 'sine', 0.05, 440); },
    toggle: function () { tone(784, 60, 'triangle', 0.05); setTimeout(function () { tone(1175, 80, 'triangle', 0.05); }, 70); },
  };
  function haptic(ms) { if (bridge && bridge.vibrate) bridge.vibrate(ms || 12); }

  // ---------------------------------------------------------------- Icons ----

  var ICONS = {
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="#7d8394" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    theme: '<svg viewBox="0 0 24 24" fill="#8b7bff"><path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1z"/></svg>',
    sound: '<svg viewBox="0 0 24 24" fill="none" stroke="#3fc6f0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5z" fill="#3fc6f0"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    sleep: '<svg viewBox="0 0 24 24" fill="none" stroke="#ff9f5a" stroke-width="2.4" stroke-linecap="round"><path d="M12 3v8"/><path d="M6.3 6.8a7.5 7.5 0 1 0 11.4 0"/></svg>',
    empty: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 7v10M7 12h10"/></svg>',
    wifi: function (level) {
      var c = function (i) { return i <= level ? 'currentColor' : 'rgba(127,127,127,.3)'; };
      return '<svg viewBox="0 0 24 24" fill="none" stroke-width="2.4" stroke-linecap="round">' +
        '<path d="M2.5 9a14 14 0 0 1 19 0" stroke="' + c(3) + '"/>' +
        '<path d="M5.5 12.5a9.5 9.5 0 0 1 13 0" stroke="' + c(2) + '"/>' +
        '<path d="M8.6 16a5 5 0 0 1 6.8 0" stroke="' + c(1) + '"/>' +
        '<circle cx="12" cy="19.4" r="1.4" fill="' + c(1) + '" stroke="none"/></svg>';
    },
  };

  // -------------------------------------------------------------- Shelf ----

  var tilesEl = $('tiles');
  var titleEl = $('shelf-title');
  var selected = null;

  function renderShelf() {
    var apps = window.MAOS_APPS || [];
    tilesEl.innerHTML = '';
    apps.forEach(function (app, i) {
      var tile = document.createElement('button');
      tile.className = 'tile';
      tile.setAttribute('role', 'option');
      tile.setAttribute('aria-label', app.name);
      tile.style.background = 'linear-gradient(145deg, ' + app.colors[0] + ', ' + app.colors[1] + ')';
      tile.innerHTML = '<span class="tile-icon">' + app.icon + '</span>';
      tile.addEventListener('click', function () {
        if (selected === tile) openApp(app, tile); else select(tile, app.name);
      });
      tilesEl.appendChild(tile);
      if (i === 0) select(tile, app.name, true);
    });
    for (var k = 0; k < (window.MAOS_EMPTY_SLOTS || 0); k++) {
      var empty = document.createElement('div');
      empty.className = 'tile empty';
      empty.setAttribute('aria-hidden', 'true');
      empty.innerHTML = '<span class="tile-icon">' + ICONS.empty + '</span>';
      tilesEl.appendChild(empty);
    }
  }

  function select(tile, name, silent) {
    if (selected) selected.classList.remove('selected');
    selected = tile;
    tile.classList.add('selected');
    titleEl.style.opacity = 0;
    setTimeout(function () { titleEl.textContent = name; titleEl.style.opacity = 1; }, 120);
    if (!silent) { sfx.select(); haptic(10); }
  }

  // ------------------------------------------------------------ App view ----

  var appView = $('app-view');
  var appFrame = $('app-frame');
  var placeholder = $('app-placeholder');

  function openApp(app, tile) {
    var r = tile.getBoundingClientRect();
    appView.style.setProperty('--ox', (r.left + r.width / 2) + 'px');
    appView.style.setProperty('--oy', (r.top + r.height / 2) + 'px');
    var url = app.open === 'url' ? (app.urlSetting ? getSetting(app.urlSetting) : app.url) : null;
    if (url) {
      placeholder.hidden = true;
      appFrame.hidden = false;
      appFrame.src = url;
    } else {
      appFrame.hidden = true;
      placeholder.hidden = false;
      placeholder.innerHTML = '<strong>' + app.name + '</strong>Bientôt disponible';
    }
    appView.classList.remove('closing');
    appView.hidden = false;
    sfx.open();
    haptic(18);
  }

  function closeApp() {
    if (appView.hidden) return;
    appView.classList.add('closing');
    sfx.back();
    setTimeout(function () {
      appView.hidden = true;
      appFrame.src = 'about:blank';
    }, 330);
  }
  $('home-pill').addEventListener('click', closeApp);

  // --------------------------------------------------------------- Sheet ----

  var sheet = $('sheet');
  var backdrop = $('sheet-backdrop');

  function openSheet(html, onReady) {
    $('sheet-content').innerHTML = html;
    sheet.hidden = false;
    backdrop.hidden = false;
    if (onReady) onReady($('sheet-content'));
  }
  function closeSheet() { sheet.hidden = true; backdrop.hidden = true; }
  backdrop.addEventListener('click', closeSheet);

  function openSettings() {
    var bat = readBattery();
    openSheet(
      '<h2>Réglages</h2>' +
      '<div class="sheet-row"><span>Version de maOS</span><span>' + VERSION + '</span></div>' +
      (bridge && bridge.checkForUpdate
        ? '<div class="sheet-row"><span>Mises à jour</span><span id="set-update">' + updateLabel(lastUpdate) + '</span></div>' +
          '<button class="sheet-btn ghost" id="set-check">Rechercher une mise à jour</button>'
        : '') +
      '<div class="sheet-row"><span>Batterie</span><span>' + (bat ? bat.level + ' %' + (bat.charging ? ' · en charge' : '') : '—') + '</span></div>' +
      '<div class="sheet-row"><span>Adresse de Visior</span><input id="set-visior" inputmode="url" value="' + getSetting('visiorUrl') + '"></div>' +
      '<button class="sheet-btn" id="set-save">Enregistrer</button>' +
      (bridge && bridge.openAndroidSettings ? '<button class="sheet-btn ghost" id="set-android">Paramètres Android</button>' : ''),
      function (root) {
        root.querySelector('#set-save').addEventListener('click', function () {
          setSetting('visiorUrl', root.querySelector('#set-visior').value.trim());
          sfx.toggle();
          closeSheet();
        });
        var a = root.querySelector('#set-android');
        if (a) a.addEventListener('click', function () { bridge.openAndroidSettings(); });
        var c = root.querySelector('#set-check');
        if (c) c.addEventListener('click', function () { sfx.select(); bridge.checkForUpdate(); });
      }
    );
  }

  // ------------------------------------------------------------- Updates ----
  // The shell downloads new maOS versions from GitHub and reports progress
  // here. A new version starts when maOS restarts.

  var lastUpdate = { state: 'idle' };
  if (bridge && bridge.getUpdateStatus) {
    try { lastUpdate = JSON.parse(bridge.getUpdateStatus()); } catch (e) { /* ignore */ }
  }

  function updateLabel(u) {
    switch (u.state) {
      case 'checking': return 'Recherche…';
      case 'downloading': return 'Téléchargement de ' + u.version + '…';
      case 'ready': return 'Version ' + u.version + ' prête';
      case 'up-to-date': return 'À jour';
      case 'no-token': return 'Clé GitHub manquante';
      case 'error': return 'Erreur : ' + (u.message || 'inconnue');
      default: return '—';
    }
  }

  var toastTimer = null;
  function showToast(html, sticky) {
    var t = $('toast');
    t.innerHTML = html;
    t.hidden = false;
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(function () { t.hidden = true; }, 4000);
  }

  window.maosUpdateEvent = function (json) {
    try { lastUpdate = JSON.parse(json); } catch (e) { return; }
    var label = $('set-update');
    if (label) label.textContent = updateLabel(lastUpdate);
    if (lastUpdate.state === 'ready' && lastUpdate.version !== VERSION) {
      sfx.toggle();
      showToast('<span>maOS <b>' + lastUpdate.version + '</b> est installé</span>' +
        '<button class="toast-btn" id="toast-restart">Redémarrer</button>', true);
      $('toast-restart').addEventListener('click', function () { bridge.restartUi(); });
    }
  };

  // ---------------------------------------------------------------- Dock ----

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', getSetting('theme'));
  }

  var DOCK = [
    { id: 'settings', label: 'Réglages', icon: ICONS.settings, action: openSettings },
    { id: 'theme', label: 'Thème', icon: ICONS.theme, action: function () {
      setSetting('theme', getSetting('theme') === 'dark' ? 'light' : 'dark');
      applyTheme();
      sfx.toggle();
    } },
    { id: 'sound', label: 'Son', icon: ICONS.sound, action: function () {
      setSetting('sound', !getSetting('sound'));
      updateSoundButton();
      sfx.toggle();
    } },
    { id: 'sleep', label: 'Veille', icon: ICONS.sleep, action: function () {
      $('sleep').hidden = false;
      if (bridge && bridge.setBrightness) bridge.setBrightness(0.02);
    } },
  ];

  function renderDock() {
    var dock = $('dock');
    DOCK.forEach(function (item) {
      var b = document.createElement('button');
      b.className = 'dock-btn';
      b.id = 'dock-' + item.id;
      b.setAttribute('aria-label', item.label);
      b.innerHTML = item.icon + '<span class="dock-label">' + item.label + '</span>';
      b.addEventListener('click', function () { haptic(10); item.action(); });
      dock.appendChild(b);
    });
    updateSoundButton();
  }
  function updateSoundButton() {
    var b = $('dock-sound');
    if (b) b.style.opacity = getSetting('sound') ? 1 : 0.45;
  }

  $('sleep').addEventListener('click', function () {
    $('sleep').hidden = true;
    if (bridge && bridge.setBrightness) bridge.setBrightness(-1);
  });

  // ---------------------------------------------------------- Status bar ----

  function updateClock() {
    var d = new Date();
    $('clock').textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  var webBattery = null;
  if (!bridge && navigator.getBattery) {
    navigator.getBattery().then(function (b) { webBattery = b; updateStatus(); });
  }
  function readBattery() {
    if (bridge && bridge.getBattery) {
      try { return JSON.parse(bridge.getBattery()); } catch (e) { return null; }
    }
    if (webBattery) return { level: Math.round(webBattery.level * 100), charging: webBattery.charging };
    return null;
  }

  function updateStatus() {
    var bat = readBattery();
    var el = $('battery');
    if (bat) {
      el.hidden = false;
      $('battery-fill').style.width = Math.max(6, bat.level) + '%';
      $('battery-text').textContent = bat.level + '%';
      el.classList.toggle('low', bat.level <= 15 && !bat.charging);
      el.classList.toggle('charging', !!bat.charging);
    } else {
      el.hidden = true;
    }
    var level = 0;
    if (bridge && bridge.getWifiLevel) level = bridge.getWifiLevel();
    else level = navigator.onLine ? 3 : 0;
    $('wifi').innerHTML = ICONS.wifi(level);
  }

  // ---------------------------------------------------------------- Boot ----

  applyTheme();
  renderShelf();
  renderDock();
  $('version').textContent = VERSION;
  updateClock();
  updateStatus();
  setInterval(updateClock, 10000);
  setInterval(updateStatus, 30000);

  // Android back button (sent by the shell): close what's open, never leave maOS.
  window.maosBack = function () {
    if (!$('sleep').hidden) { $('sleep').click(); return; }
    if (!sheet.hidden) { closeSheet(); return; }
    closeApp();
  };

  setTimeout(function () {
    $('boot').classList.add('done');
    $('home').classList.add('ready');
  }, 1400);
})();
