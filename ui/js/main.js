// main.js: dock, sleep screen, status bar, Android back button and boot.
// Loaded last: every other part is ready.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var bridge = M.bridge;

  // ---------------------------------------------------------------- Dock ----

  var DOCK = [
    { id: 'library', label: 'Bibliothèque', icon: M.ICONS.library, action: M.openLibrary },
    { id: 'settings', label: 'Réglages', icon: M.ICONS.settings, action: M.openSettings },
    { id: 'sleep', label: 'Veille', icon: M.ICONS.sleep, action: sleep },
  ];

  function renderDock() {
    var dock = $('dock');
    DOCK.forEach(function (item) {
      var b = document.createElement('button');
      b.className = 'dock-btn';
      b.id = 'dock-' + item.id;
      b.setAttribute('aria-label', item.label);
      b.innerHTML = item.icon;
      b.addEventListener('click', function () { M.haptic(10); item.action(); });
      dock.appendChild(b);
    });
  }

  // --------------------------------------------------------------- Sleep ----
  // Black screen, lowest brightness; a tap wakes maOS up.

  var sleepEl = $('sleep');
  function sleep() {
    sleepEl.hidden = false;
    if (bridge && bridge.setBrightness) bridge.setBrightness(0.02);
  }
  function wake() {
    sleepEl.hidden = true;
    M.applyBrightness();             // back to the brightness chosen in Settings
  }
  sleepEl.addEventListener('click', wake);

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
    var level = bridge && bridge.getWifiLevel ? bridge.getWifiLevel() : (navigator.onLine ? 3 : 0);
    $('wifi').innerHTML = M.ICONS.wifi(level);
  }

  // ---------------------------------------------------------------- Boot ----

  // Settings from older maOS versions that no longer exist.
  try { localStorage.removeItem('maos.theme'); localStorage.removeItem('maos.visiorUrl'); } catch (e) { /* ignore */ }

  // Never keep a button focused after a tap: the old WebView would draw its
  // orange focus outline around it.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (b) b.blur();
  }, true);

  M.renderShelf();
  M.applyBrightness();
  renderDock();
  updateClock();
  updateStatus();
  setInterval(updateClock, 10000);
  setInterval(updateStatus, 30000);

  // Android back button (sent by the shell): close what's on top, never leave maOS.
  window.maosBack = function () {
    if (!sleepEl.hidden) { wake(); return; }
    if (M.isAppOpen()) { M.closeApp(); return; }
    if (M.isProfilesOpen()) { M.profilesBack(); return; }
    if (M.isStoreOpen()) { M.storeBack(); return; }
    if (M.isLibraryOpen()) { M.closeLibrary(); return; }
    if (M.isSettingsOpen()) { M.closeSettings(); }
  };

  setTimeout(function () {
    $('boot').classList.add('done');
    $('home').classList.add('ready');
  }, 1400);
})();
