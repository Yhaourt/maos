// main.js: dock, sleep screen, status bar, Android back button and boot.
// Loaded last: every other part is ready.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var bridge = M.bridge;

  // ---------------------------------------------------------------- Dock ----

  var DOCK = [
    { id: 'manage', label: 'Gérer', icon: M.ICONS.manage, action: M.toggleManaging },
    { id: 'settings', label: 'Paramètres', icon: M.ICONS.settings, action: M.openSettings },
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
  // Black screen, lowest brightness. Like the Switch, a tap shows the lock
  // screen, then three quick taps unlock maOS. Left alone, it goes dark again.

  var sleepEl = $('sleep');
  var lockEl = $('lock');
  var dots = $('lock-dots').children;
  var taps = 0;
  var tapTimer = null;               // taps must follow each other quickly
  var idleTimer = null;              // lock screen left alone: back to black

  var DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet',
    'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  function setTaps(n) {
    taps = n;
    for (var i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < n);
  }

  // On the rooted console (shell 0.4.14+) sleep really turns the screen off;
  // the power button then brings back the lock screen (like the Switch).
  // `screenStays`: the screen just came on (power button), keep it on.
  function sleep(screenStays) {
    clearTimeout(idleTimer);
    clearTimeout(tapTimer);
    setTaps(0);
    lockEl.hidden = true;
    sleepEl.classList.remove('unlocking');
    sleepEl.hidden = false;
    M.shellBrightness(0.02);
    if (screenStays !== true && bridge && bridge.power && M.powerOptions().screen) {
      bridge.power(window.maosKey, 'screen');
    }
  }

  // quiet: the screen is going off (power button, sleep): no buzz, no brightness change.
  function showLock(quiet) {
    var d = new Date();
    $('lock-time').textContent = $('clock').textContent;
    $('lock-date').textContent = DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
    var p = M.currentProfile();
    $('lock-avatar').style.background = M.profileGradient(p);
    $('lock-avatar').textContent = M.profileInitial(p);
    $('lock-user-name').textContent = p.name;
    var app = M.currentApp();          // locked while an app is open: show it too
    var lockApp = $('lock-app');
    lockApp.hidden = !app;
    if (app) {
      lockApp.style.background = M.gradient(app);
      lockApp.innerHTML = '<span class="tile-icon">' + app.icon + '</span>' + M.appArt(app);
    }
    setTaps(0);
    lockEl.hidden = false;
    if (quiet) return;
    M.applyBrightness();             // back to the brightness chosen in Settings
    M.haptic(10);
  }

  // A short pause first, so the third dot is seen filling (like the Switch).
  var unlocking = false;
  // The admin profile also types its code; giving up shows the lock again.
  function unlock() {
    clearTimeout(idleTimer);
    clearTimeout(tapTimer);
    unlocking = true;
    M.sfx.select();
    M.haptic(8);
    if (M.currentProfile().admin && M.hasAdminCode()) {
      setTimeout(function () {
        M.askAdminUnlock(function () { reveal(0); }, function () { unlocking = false; lockNow(); });
      }, 300);
      return;
    }
    reveal(400);
  }
  function reveal(delay) {
    setTimeout(function () {
      M.sfx.open();
      M.haptic(18);
      sleepEl.classList.add('unlocking');
    }, delay);
    setTimeout(function () {
      sleepEl.hidden = true;
      sleepEl.classList.remove('unlocking');
      lockEl.hidden = true;
      setTaps(0);
      unlocking = false;
    }, delay + 350);
  }

  function sleepTap() {
    if (unlocking) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(sleep, 10000);
    if (lockEl.hidden) { showLock(); return; }
    clearTimeout(tapTimer);
    setTaps(taps + 1);
    if (taps >= 3) { unlock(); return; }
    M.sfx.select();
    M.haptic(8);
    tapTimer = setTimeout(function () { setTaps(0); }, 1200);
  }
  sleepEl.addEventListener('click', sleepTap);

  // Phone's power button (sent by the shell, 0.4.0+): the screen comes back on
  // the lock screen, even over an open app.
  function lockNow(screenOff) {
    if (unlocking) return;
    sleep(true);
    showLock(screenOff === true);
    idleTimer = setTimeout(sleep, 10000);
  }
  window.maosScreenOff = function () { lockNow(true); };
  window.maosScreenOn = function () { lockNow(false); };

  // Auto sleep (Paramètres > Écran): after that long without a touch, sleep.
  // Never over an open app: its touches stay inside its frame, unseen here.
  var autoSleepTimer = null;
  function resetAutoSleep() {
    clearTimeout(autoSleepTimer);
    var min = M.getAutoSleep();
    if (!min) return;
    autoSleepTimer = setTimeout(function () {
      if (!sleepEl.hidden || M.isAppOpen()) { resetAutoSleep(); return; }
      sleep();
    }, min * 60000);
  }
  document.addEventListener('pointerdown', resetAutoSleep, true);
  M.onAutoSleepChange = resetAutoSleep;
  resetAutoSleep();

  // ---------------------------------------------------------- Status bar ----

  function updateClock() {
    var d = new Date();
    $('clock').textContent = M.hhmm(d);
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

  // Every 30 s; the DOM is touched only when something changed.
  var lastBattery = '', lastWifi = -1;
  function updateStatus() {
    var bat = readBattery();
    var key = bat ? bat.level + '/' + !!bat.charging : 'none';
    if (key !== lastBattery) {
      lastBattery = key;
      var el = $('battery');
      el.hidden = !bat;
      if (bat) {
        $('battery-fill').style.width = Math.max(6, bat.level) + '%';
        $('battery-text').textContent = bat.level + '%';
        el.classList.toggle('low', bat.level <= 15 && !bat.charging);
        el.classList.toggle('charging', !!bat.charging);
      }
    }
    var level = bridge && bridge.getWifiLevel ? bridge.getWifiLevel() : (navigator.onLine ? 3 : 0);
    if (level !== lastWifi) {
      lastWifi = level;
      $('wifi').innerHTML = M.ICONS.wifi(level);
    }
  }

  // Never keep a button focused after a tap: the old WebView would draw its
  // orange focus outline around it.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (b) b.blur();
  }, true);

  // ---------------------------------------------------------------- Boot ----

  M.renderShelf();
  M.applyBrightness();
  renderDock();
  updateClock();
  updateStatus();
  setInterval(updateClock, 10000);
  setInterval(updateStatus, 30000);

  // Android back button (sent by the shell): close what's on top, never leave maOS.
  window.maosBack = function () {
    if (M.isUnlockPadOpen()) { M.profilesBack(); return; }   // admin code over the lock: give up
    if (!sleepEl.hidden) { sleepTap(); return; }   // counts as a tap on the lock screen
    if (M.isAppOpen()) { M.closeApp(); return; }
    if (M.isProfilesOpen()) { M.profilesBack(); return; }
    if (M.isStoreOpen()) { M.storeBack(); return; }
    if (M.isCastOpen()) { M.closeCast(); return; }
    if (M.isGameSheetOpen()) { M.closeGameSheet(); return; }
    if (M.isManaging()) { M.setManaging(false); return; }
    if (M.isSettingsOpen()) { M.closeSettings(); }
  };

  setTimeout(function () {
    $('boot').classList.add('done');
    setTimeout(function () { $('boot').hidden = true; }, 700);   // gone: its pulse stops for good
    $('home').classList.add('ready');
  }, 1400);
})();

// "Jeux rétro" set up by the console itself (shell 0.4.24+, RetroSetup.java):
// RetroArch and its cores download in the background; a toast shows where it
// is (the percentage is updated in place, every 10 %).
(function () {
  'use strict';
  var M = window.maos;
  var shownStep = -1, shownState = '';
  window.maosRetroEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    if (e.state === 'done') {
      shownStep = -1;
      M.showToast('<span>Les <b>jeux rétro</b> sont prêts</span>');
    } else if (e.state === 'offline') {
      // Just installed, not connected yet: the games finish getting ready by
      // themselves once it is.
      shownStep = -1;
      M.showToast('<span>Connectez la console au <b>Wi-Fi</b> pour finir de préparer les jeux</span>' +
        '<button class="toast-btn" id="toast-retro-wifi">Wi-Fi</button>', true);
      M.$('toast-retro-wifi').addEventListener('click', function () { M.hideToast(); M.openSettings('wifi'); });
    } else if (e.state === 'error') {
      // The details go to /sdcard/maOS/logs/setup.log; the setup tries again by itself.
      shownStep = -1;
      M.showToast('<span>La préparation des jeux reprendra toute seule</span>');
    } else {
      var label = e.state === 'cores' ? 'Préparation des consoles' : 'Installation des jeux rétro';
      var step = Math.floor((e.percent || 0) / 10);
      var el = document.getElementById('retro-progress');
      if (el && e.state !== shownState) el = null;   // a new step: a new toast
      if (el && step === shownStep) return;
      if (el) { el.textContent = (e.percent || 0) + ' %'; shownStep = step; return; }
      shownStep = step;
      shownState = e.state;
      M.showToast('<span>' + label + '… <b id="retro-progress">' + (e.percent || 0) + ' %</b></span>', true);
    }
  };
})();
