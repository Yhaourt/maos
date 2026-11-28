// maos.js: maOS home screen logic.
//
// Runs inside the maOS Android shell (WebView). The shell exposes a
// `window.MaOS` bridge for hardware info; without it (in a desktop browser),
// maOS falls back to web APIs so the UI can be previewed anywhere.
//
// Apps and their configuration come with maOS updates (js/apps.js): nothing
// is configured on the console itself.

(function () {
  'use strict';

  var VERSION = window.MAOS_VERSION || '0.0.0';
  var bridge = window.MaOS || null;
  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------ Settings ----
  // Stored in the WebView's local storage, so they survive reboots and updates.

  var DEFAULTS = { sound: true };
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
      gain.gain.exponentialRampToValueAtTime(volume || 0.05, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(t);
      osc.stop(t + ms / 1000 + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  var sfx = {
    select: function () { tone(1046, 60, 'sine', 0.04); },
    open: function () { tone(523, 200, 'sine', 0.06, 1046); },
    back: function () { tone(880, 150, 'sine', 0.04, 440); },
    toggle: function () { tone(784, 50, 'triangle', 0.04); setTimeout(function () { tone(1175, 70, 'triangle', 0.04); }, 60); },
  };
  function haptic(ms) { if (bridge && bridge.vibrate) bridge.vibrate(ms || 12); }

  // ---------------------------------------------------------------- Icons ----

  var ICONS = {
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    sleep: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v8"/><path d="M6.3 6.8a7.5 7.5 0 1 0 11.4 0"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    wifi: function (level) {
      var c = function (i) { return i <= level ? 'currentColor' : 'rgba(127,127,127,.3)'; };
      return '<svg viewBox="0 0 24 24" fill="none" stroke-width="2.2" stroke-linecap="round">' +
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
    if (app.open === 'url' && app.url) {
      placeholder.hidden = true;
      appFrame.hidden = false;
      appFrame.src = app.url;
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
    }, 320);
  }
  $('home-pill').addEventListener('click', closeApp);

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
      case 'downloading': return 'Téléchargement de la version ' + u.version + '…';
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
    var label = $('update-state');
    if (label) label.textContent = updateLabel(lastUpdate);
    if (lastUpdate.state === 'ready' && lastUpdate.version !== VERSION) {
      sfx.toggle();
      showToast('<span>maOS <b>' + lastUpdate.version + '</b> est installé</span>' +
        '<button class="toast-btn" id="toast-restart">Redémarrer</button>', true);
      $('toast-restart').addEventListener('click', function () { bridge.restartUi(); });
    }
  };

  // ------------------------------------------------------- Settings page ----
  // A full page, like the Switch: sections on the left, content on the right.

  var settingsPage = $('settings');
  var SECTIONS = [
    { id: 'updates', label: 'Mises à jour', render: function () {
      return '<div class="row"><span>Version</span><span class="row-value">' + VERSION + '</span></div>' +
        (bridge && bridge.checkForUpdate
          ? '<div class="row"><span>État</span><span class="row-value" id="update-state">' + updateLabel(lastUpdate) + '</span></div>' +
            '<button class="pill-btn" id="update-check">Rechercher une mise à jour</button>'
          : '');
    }, bind: function (root) {
      var b = root.querySelector('#update-check');
      if (b) b.addEventListener('click', function () { sfx.select(); haptic(10); bridge.checkForUpdate(); });
    } },
    { id: 'sound', label: 'Son', render: function () {
      return '<div class="row"><span>Sons de l\'interface</span>' +
        '<button class="switch' + (getSetting('sound') ? ' on' : '') + '" id="sound-switch" role="switch" aria-checked="' + getSetting('sound') + '"><span></span></button></div>';
    }, bind: function (root) {
      var s = root.querySelector('#sound-switch');
      s.addEventListener('click', function () {
        setSetting('sound', !getSetting('sound'));
        s.classList.toggle('on', getSetting('sound'));
        s.setAttribute('aria-checked', getSetting('sound'));
        haptic(10);
        sfx.toggle();
      });
    } },
  ];

  function showSection(id) {
    var section = SECTIONS.filter(function (s) { return s.id === id; })[0];
    var items = settingsPage.querySelectorAll('.menu-item');
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('active', items[i].getAttribute('data-id') === id);
    var content = $('settings-content');
    content.innerHTML = '<h2>' + section.label + '</h2>' + section.render();
    section.bind(content);
  }

  function renderSettingsMenu() {
    var menu = $('settings-menu');
    SECTIONS.forEach(function (s) {
      var b = document.createElement('button');
      b.className = 'menu-item';
      b.setAttribute('data-id', s.id);
      b.textContent = s.label;
      b.addEventListener('click', function () { sfx.select(); showSection(s.id); });
      menu.appendChild(b);
    });
    $('settings-back').innerHTML = ICONS.back;
    $('settings-back').addEventListener('click', closeSettings);
  }

  function openSettings() {
    showSection(SECTIONS[0].id);
    settingsPage.classList.remove('closing');
    settingsPage.hidden = false;
    sfx.open();
  }
  function closeSettings() {
    if (settingsPage.hidden) return;
    settingsPage.classList.add('closing');
    sfx.back();
    setTimeout(function () { settingsPage.hidden = true; }, 260);
  }

  // ---------------------------------------------------------------- Dock ----

  var DOCK = [
    { id: 'settings', label: 'Réglages', icon: ICONS.settings, action: openSettings },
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
      b.innerHTML = item.icon;
      b.addEventListener('click', function () { haptic(10); item.action(); });
      dock.appendChild(b);
    });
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

  try { localStorage.removeItem('maos.theme'); localStorage.removeItem('maos.visiorUrl'); } catch (e) { /* ignore */ }

  // Never keep a button focused after a tap: the old WebView would draw its
  // orange focus outline around it.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (b) b.blur();
  }, true);
  renderShelf();
  renderDock();
  renderSettingsMenu();
  updateClock();
  updateStatus();
  setInterval(updateClock, 10000);
  setInterval(updateStatus, 30000);

  // Android back button (sent by the shell): close what's open, never leave maOS.
  window.maosBack = function () {
    if (!$('sleep').hidden) { $('sleep').click(); return; }
    if (!settingsPage.hidden) { closeSettings(); return; }
    closeApp();
  };

  setTimeout(function () {
    $('boot').classList.add('done');
    $('home').classList.add('ready');
  }, 1400);
})();
