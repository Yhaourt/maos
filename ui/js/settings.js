// settings.js: the Settings page (sections on the left, content on the right,
// like the Switch) and the update notices sent by the shell.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var bridge = M.bridge;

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
      case 'ready':                  // downloaded: running once maOS restarts
        return u.version === M.VERSION ? 'À jour' : 'Version ' + u.version + ' prête';
      case 'up-to-date': return 'À jour';
      case 'no-token': return 'Clé GitHub manquante';
      case 'error': return 'Erreur : ' + (u.message || 'inconnue');
      default: return '—';
    }
  }

  window.maosUpdateEvent = function (json) {
    try { lastUpdate = JSON.parse(json); } catch (e) { return; }
    var label = $('update-state');
    if (label) label.textContent = updateLabel(lastUpdate);
    if (lastUpdate.state === 'ready' && lastUpdate.version !== M.VERSION) {
      M.sfx.toggle();
      M.showToast('<span>maOS <b>' + M.esc(lastUpdate.version) + '</b> est installé</span>' +
        '<button class="toast-btn" id="toast-restart">Redémarrer</button>', true);
      $('toast-restart').addEventListener('click', function () { bridge.restartUi(); });
    }
  };

  // ------------------------------------------------------------ Sections ----
  // Each section renders its rows; buttons carry data-action, handled below.

  var SECTIONS = [
    { id: 'profiles', label: 'Profils', render: function () {
      var current = M.currentProfile().id;
      var admin = M.currentProfile().admin;
      return M.profiles().map(function (p) {
        // A player edits only their own profile; the admin edits every profile.
        var editable = admin || p.id === current;
        return '<div class="row' + (editable ? ' row-button" data-action="edit-profile" data-id="' + p.id + '"' : '"') + '>' +
          '<span class="row-profile">' + M.avatar(p, 'small') + M.esc(p.name) + '</span>' +
          '<span class="row-value">' + (p.id === current ? 'Profil actuel' : editable ? 'Modifier' : '') + '</span></div>';
      }).join('') +
        (M.currentProfile().admin ? '<button class="pill-btn" data-action="add-profile">Ajouter un profil</button>' : '');   // only the admin adds profiles
    } },
    { id: 'wifi', label: 'Wi-Fi', render: function () { return renderWifi(); } },
    { id: 'screen', label: 'Écran', render: function () {
      var b = M.getBrightness();
      var pct = Math.round((b === null ? 0.7 : b) * 100);   // the phone's own level is unknown: start at 70 %
      return '<div class="row slider-row"><span>Luminosité</span>' +
        '<span class="slider-wrap">' + SUN.small +
          '<input class="slider" type="range" data-input="brightness" min="' + Math.round(M.BRIGHTNESS_MIN * 100) + '" max="100" step="1" ' +
            'value="' + pct + '" style="--fill:' + fillOf(pct) + '%" aria-label="Luminosité">' +
          SUN.big + '<span class="slider-value" id="brightness-value">' + pct + ' %</span>' +
        '</span></div>' +
        // Auto sleep: the screen goes dark after this long without a touch.
        '<div class="row"><span>Veille automatique</span><span class="segmented">' +
          M.AUTO_SLEEP_CHOICES.map(function (min) {
            return '<button class="seg' + (min === M.getAutoSleep() ? ' on' : '') + '" data-action="auto-sleep" data-min="' + min + '">' +
              (min ? min + ' min' : 'Jamais') + '</button>';
          }).join('') +
        '</span></div>' +
        // Screen mirroring to a TV (Miracast): Android's own list picks or stops it.
        // Stopping is done right here (shell 0.4.11+), without the list.
        (bridge && bridge.openCast
          ? (castDisplay() && bridge.stopCast
              ? '<div class="row"><span>Télévision</span><span class="row-value">' + M.esc(castDisplay()) + '</span></div>' +
                '<div class="row row-button" data-action="cast-stop"><span>Diffusion</span><span class="row-value">Arrêter</span></div>'
              : '<div class="row row-button" data-action="cast"><span>Télévision</span><span class="row-value">' +
                  (castDisplay() ? M.esc(castDisplay()) : castSearching ? 'Recherche…' : 'Diffuser') + '</span></div>')
          : '');
    } },
    { id: 'sound', label: 'Son', render: function () {
      var on = M.getSetting('sound');
      var vol = M.getSetting('volume');
      return '<div class="row"><span>Sons de l\'interface</span>' +
        '<button class="switch' + (on ? ' on' : '') + '" data-action="toggle-sound" role="switch" aria-checked="' + on + '"><span></span></button></div>' +
        (on
          ? '<div class="row slider-row"><span>Volume</span>' +
              '<span class="slider-wrap">' + SPEAKER.small +
                '<input class="slider" type="range" data-input="volume" min="10" max="100" step="1" ' +
                  'value="' + vol + '" style="--fill:' + fillFrom(vol, 10) + '%" aria-label="Volume">' +
                SPEAKER.big + '<span class="slider-value" id="volume-value">' + vol + ' %</span>' +
              '</span></div>'
          : '');
    } },
    { id: 'updates', label: 'Système', render: function () {
      return '<div class="row"><span>Version</span><span class="row-value">' + M.VERSION + '</span></div>' +
        (bridge && bridge.checkForUpdate
          ? '<div class="row"><span>État</span><span class="row-value" id="update-state">' + M.esc(updateLabel(lastUpdate)) + '</span></div>' +
            '<div class="row row-button" data-action="check-update"><span>Mise à jour</span><span class="row-value">Vérifier</span></div>'
          : '');
    } },
    { id: 'maintenance', label: 'Maintenance', admin: true, render: function () {
      if (!kioskAvailable()) {
        return '<div class="row"><span>Mode borne</span><span class="row-value">Indisponible</span></div>';
      }
      var paused = kioskPaused();
      // Basculer: leave the kiosk for maintenance, or lock it again.
      return '<div class="row"><span>Mode borne</span><span class="row-value">' + (paused ? 'En pause' : 'Actif') + '</span></div>' +
        '<div class="row row-button" data-action="' + (paused ? 'resume-kiosk' : 'maintenance') + '"><span>Maintenance</span><span class="row-value">Basculer</span></div>';
    } },
  ];
  // Sections this profile may open (Maintenance is for the admin only).
  function visibleSections() {
    var admin = M.currentProfile().admin;
    return SECTIONS.filter(function (s) { return !s.admin || admin; });
  }

  // ------------------------------------------------------- Brightness ----

  var SUN = {
    small: '<svg class="slider-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.5"/><path d="M12 5v1.5M12 17.5V19M5 12h1.5M17.5 12H19"/></svg>',
    big: '<svg class="slider-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
  };
  var SPEAKER = {
    small: '<svg class="slider-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9.5h3l4-3.5v12l-4-3.5H5z"/></svg>',
    big: '<svg class="slider-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5h3l4-3.5v12l-4-3.5H3z"/><path d="M14.5 9a4 4 0 0 1 0 6M17.5 6.5a8 8 0 0 1 0 11"/></svg>',
  };
  // Where the blue part of the track ends, for a value between min and 100.
  function fillFrom(pct, min) { return Math.round((pct - min) / (100 - min) * 100); }
  function fillOf(pct) { return fillFrom(pct, M.BRIGHTNESS_MIN * 100); }
  // While a slider moves ('input'), its value is used but not saved, and the
  // screen brightness goes to the shell at most every 50 ms (each call
  // relayouts the Android window). Releasing it ('change') saves the value.
  var lastBrightnessCall = 0;
  var lastVolumePreview = 0;
  var INPUTS = {
    brightness: function (input, done) {
      var pct = Number(input.value);
      input.style.setProperty('--fill', fillOf(pct) + '%');
      $('brightness-value').textContent = pct + ' %';
      if (done || Date.now() - lastBrightnessCall > 50) {
        lastBrightnessCall = Date.now();
        M.setBrightness(pct / 100, done);
      }
    },
    volume: function (input, done) {
      var pct = Number(input.value);
      input.style.setProperty('--fill', fillFrom(pct, 10) + '%');
      $('volume-value').textContent = pct + ' %';
      M.setSetting('volume', pct, done);
      if (!done && Date.now() - lastVolumePreview > 150) { lastVolumePreview = Date.now(); M.sfx.select(); }   // hear the level
    },
  };

  // ------------------------------------------------------------ Wi-Fi ----
  // The shell scans and joins networks (device owner only). The list
  // refreshes itself; picking a protected network asks for its password.

  var wifiNetworks = [];
  var wifiJoin = null;                 // { ssid } while its password is typed
  var wifiJoining = null;              // SSID asked for, until it connects
  function wifiAvailable() { return !!(bridge && bridge.isWifiAvailable && bridge.isWifiAvailable()); }

  var LOCK_SMALL = '<span class="wifi-lock">' + M.ICONS.lock + '</span>';

  function renderWifi() {
    if (!wifiAvailable()) {
      return '<div class="row"><span>Wi-Fi</span><span class="row-value">Indisponible</span></div>';
    }
    var s = M.wifiStatus();
    if (wifiJoin) {
      return '<div class="wifi-join">' +
        '<label class="field-label" for="wifi-password">Mot de passe de « ' + M.esc(wifiJoin.ssid) + ' »</label>' +
        '<div class="field-with-btn"><input class="text-field" id="wifi-password" type="password" autocomplete="off" spellcheck="false" placeholder="Mot de passe">' +
          '<button class="pill-btn row-btn" data-action="wifi-show" onmousedown="event.preventDefault()">Afficher</button></div>' +   // keeps the keyboard open
        '<div class="detail-actions">' +
          '<button class="get-btn wide" data-action="wifi-connect"><span class="get-label">Se connecter</span></button>' +
          '<button class="pill-btn" data-action="wifi-cancel">Annuler</button>' +
        '</div></div>';
    }
    var state = s.connected ? M.esc(s.ssid) : s.connecting ? 'Connexion à ' + M.esc(s.connecting) + '…' : 'Non connecté';
    return '<div class="row"><span>Réseau</span><span class="row-value" id="wifi-state">' + state + '</span></div>' +
      (s.connected && bridge.disconnectWifi
        ? '<div class="row row-button" data-action="wifi-disconnect"><span>Connexion</span><span class="row-value">Déconnecter</span></div>'
        : '') +
      wifiNetworks.map(function (n) {
        var current = s.connected && n.ssid === s.ssid;
        return '<div class="row row-button" data-action="wifi-pick" data-ssid="' + M.esc(n.ssid) + '" data-secure="' + n.secure + '">' +
          '<span class="wifi-name">' + M.esc(n.ssid) + '</span>' +
          '<span class="row-value wifi-meta">' + (current ? 'Connecté' : '') + (n.secure ? LOCK_SMALL : '') +
            '<span class="wifi-bars">' + M.ICONS.wifi(Math.min(3, n.level)) + '</span></span></div>';
      }).join('') +
      (wifiNetworks.length ? '' : '<div class="row"><span class="row-value">Recherche des réseaux…</span></div>');
  }

  function scanWifi() {
    try { wifiNetworks = JSON.parse(bridge.scanWifi()).networks || []; } catch (e) { wifiNetworks = []; }
  }

  function connectWifi(ssid, password) {
    if (!bridge.connectWifi(window.maosKey, ssid, password || '')) {
      M.showToast('<span>Impossible de rejoindre <b>' + M.esc(ssid) + '</b></span>');
      return;
    }
    wifiJoin = null;
    wifiJoining = ssid;
    document.activeElement && document.activeElement.blur();   // hide the keyboard
    M.sfx.select();
    showSection('wifi');
  }

  // Events from the shell: fresh scan results, connection changes. One
  // connection sends many identical events: those are skipped (no redraw).
  var lastWifiEvent = { scan: '', status: '' };
  window.maosWifiEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    if (lastWifiEvent[e.type] === json) return;
    lastWifiEvent[e.type] = json;
    var shown = !page.hidden && currentSection === 'wifi' && !wifiJoin;
    if (e.type === 'scan') {
      wifiNetworks = e.networks || [];
      if (shown) showSection('wifi');
      return;
    }
    M.setWifiStatus(e);
    // "Connecté" only for a network just picked here: not for late events
    // after "Déconnecter", nor when Android reconnects or changes band.
    if (e.error === 'wrong-password') {
      wifiJoining = null;
      M.showToast('<span>Mot de passe <b>incorrect</b></span>');
    } else if (e.connected && e.ssid === wifiJoining) {
      wifiJoining = null;
      M.sfx.installed();
      M.showToast('<span>Connecté à <b>' + M.esc(e.ssid) + '</b></span>');
    }
    if (shown) showSection('wifi');
  };

  // ------------------------------------------------------- Kiosk mode ----
  // The shell locks the phone on maOS. Only the admin profile gets the
  // Maintenance "Basculer" button, which unlocks it and opens the Android
  // settings; "Basculer" again locks it. Forgot the code: unlock from the PC
  // over USB (adb shell dpm remove-active-admin com.maos.launcher/.AdminReceiver).

  function kioskAvailable() { return !!(bridge && bridge.isKioskAvailable && bridge.isKioskAvailable()); }
  function kioskPaused() { return kioskAvailable() && bridge.isKioskPaused(); }

  // ------------------------------------------------------------- Cast ----
  // The shell opens Android's screen mirroring list, inside maOS (the
  // kiosk lets it in); back comes home. The TV's name shows once it mirrors.

  function castDisplay() { return bridge && bridge.getCastDisplay ? bridge.getCastDisplay() : ''; }

  // Rooted console (shell 0.4.12+): maOS connects the TV itself and opens
  // Android's list only when it has to choose between several new TVs.
  function castDirect() { return !!(bridge && bridge.canCastDirect && bridge.canCastDirect()); }
  var castSearching = false;

  window.maosCastEvent = function (type) {
    if (castSearching && type !== 'change') {
      castSearching = false;
      if (type === 'none') M.showToast('<span>Aucune <b>télévision</b> trouvée</span>');
      else if (type.indexOf('connected') !== 0) bridge.openCast(window.maosKey);   // choose, or failed: Android's list
      if (!page.hidden && currentSection === 'screen') showSection('screen');
      return;
    }
    if (type === 'error') { M.showToast('<span>La diffusion n\'est pas disponible</span>'); return; }
    var name = castDisplay();
    if (name) M.showToast('<span>Diffusion sur <b>' + M.esc(name) + '</b></span>');
    if (!page.hidden && currentSection === 'screen') showSection('screen');
  };

  var ACTIONS = {
    'cast': function () {
      if (castSearching) return;
      M.sfx.select();
      M.haptic(10);
      if (castDirect() && bridge.castDirect(window.maosKey)) {
        castSearching = true;
        showSection('screen');
        return;
      }
      bridge.openCast(window.maosKey);
    },
    'cast-stop': function () {
      if (!bridge.stopCast(window.maosKey)) return;
      M.sfx.back();
      M.haptic(10);
      M.showToast('<span>Diffusion <b>arrêtée</b></span>');   // the row updates on the shell's event
    },
    'edit-profile': function (row) {
      M.sfx.select();
      M.editProfile(row.getAttribute('data-id'));
    },
    'add-profile': function () {
      M.sfx.select();
      M.editProfile(null);
    },
    'maintenance': function () {
      if (!kioskAvailable() || kioskPaused() || !M.currentProfile().admin) return;
      M.sfx.toggle();
      M.showToast('<span>Mode <b>maintenance</b></span>');
      bridge.pauseKiosk(window.maosKey);
    },
    'resume-kiosk': function () {
      M.sfx.toggle();
      M.haptic(15);
      bridge.resumeKiosk(window.maosKey);
      setTimeout(function () { showSection('maintenance'); }, 300);   // the shell switches on its UI thread
    },
    'check-update': function () {
      M.sfx.select();
      M.haptic(10);
      bridge.checkForUpdate();
    },
    'toggle-sound': function (btn) {
      var on = !M.getSetting('sound');
      M.setSetting('sound', on);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on);
      M.haptic(10);
      M.sfx.toggle();
      setTimeout(function () { showSection('sound'); }, 220);   // show or hide the volume, after the switch animates
    },
    'wifi-pick': function (row) {
      var ssid = row.getAttribute('data-ssid');
      var s = M.wifiStatus();
      if (s.connected && s.ssid === ssid) return;            // already on it
      M.sfx.select();
      if (row.getAttribute('data-secure') === 'true') {
        wifiJoin = { ssid: ssid };
        showSection('wifi');
        var input = $('wifi-password');
        input.focus();
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') ACTIONS['wifi-connect'](); });
      } else {
        connectWifi(ssid, '');
      }
    },
    'wifi-connect': function () {
      var pw = $('wifi-password').value;
      if (pw.length < 8) {
        M.showToast('<span>Le mot de passe fait au moins <b>8 caractères</b></span>');
        return;
      }
      connectWifi(wifiJoin.ssid, pw);
    },
    'wifi-disconnect': function () {
      var ssid = M.wifiStatus().ssid;
      if (!bridge.disconnectWifi(window.maosKey)) return;
      wifiJoining = null;
      M.setWifiStatus({ connected: false, ssid: '', connecting: '' });
      M.sfx.back();
      M.showToast('<span>Déconnecté de <b>' + M.esc(ssid) + '</b></span>');
      showSection('wifi');
    },
    'wifi-show': function (btn) {
      var input = $('wifi-password');
      var hidden = input.type === 'password';
      input.type = hidden ? 'text' : 'password';
      btn.textContent = hidden ? 'Masquer' : 'Afficher';
      M.sfx.select();
    },
    'wifi-cancel': function () {
      wifiJoin = null;
      document.activeElement && document.activeElement.blur();
      M.sfx.back();
      showSection('wifi');
    },
    'auto-sleep': function (btn) {
      M.setAutoSleep(Number(btn.getAttribute('data-min')));
      var all = btn.parentNode.querySelectorAll('.seg');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('on', all[i] === btn);
      M.sfx.select();
      M.haptic(8);
    },
  };

  // ---------------------------------------------------------------- Page ----

  var page = $('settings');
  var menu = $('settings-menu');
  var content = $('settings-content');

  var currentSection = null;
  function showSection(id) {
    var sections = visibleSections();
    var section = sections.filter(function (s) { return s.id === id; })[0] || sections[0];
    currentSection = section.id;
    var items = menu.querySelectorAll('.menu-item');
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('active', items[i].getAttribute('data-section') === section.id);
    content.innerHTML = '<h2 class="section-title">' + section.label + '</h2>' + section.render();
  }

  // The menu depends on the profile (admin or not): drawn on each opening.
  function renderMenu() {
    menu.innerHTML = visibleSections().map(function (s) {
      return '<button class="menu-item" data-section="' + s.id + '">' + s.label + '</button>';
    }).join('');
  }
  menu.addEventListener('click', function (e) {
    var item = e.target.closest('[data-section]');
    if (!item) return;
    M.sfx.select();
    wifiJoin = null;
    if (item.getAttribute('data-section') === 'wifi' && wifiAvailable()) scanWifi();
    showSection(item.getAttribute('data-section'));
  });
  content.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (btn) ACTIONS[btn.getAttribute('data-action')](btn);
  });
  // Sliders: live while the finger moves, saved when it lifts.
  content.addEventListener('input', function (e) {
    var name = e.target.getAttribute('data-input');
    if (name && INPUTS[name]) INPUTS[name](e.target, false);
  });
  content.addEventListener('change', function (e) {
    var name = e.target.getAttribute('data-input');
    if (name && INPUTS[name]) INPUTS[name](e.target, true);
  });

  // Profiles and their settings change: redraw what is shown.
  M.onProfileChange(function () {
    if (page.hidden || !currentSection) return;
    renderMenu();
    showSection(currentSection);   // falls back to the first section if this one is no longer allowed
  });

  M.openSettings = function (sectionId) {
    renderMenu();
    wifiJoin = null;
    if (sectionId === 'wifi' && wifiAvailable()) scanWifi();
    showSection(sectionId || SECTIONS[0].id);
    M.openPage(page);
  };
  M.isSettingsOpen = function () { return !page.hidden; };
  M.closeSettings = function () { M.closePage(page); };
  M.setupBackButton('settings-back', M.closeSettings);
})();
