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
      return M.profiles().map(function (p) {
        return '<div class="row row-button" data-action="edit-profile" data-id="' + p.id + '">' +
          '<span class="row-profile"><span class="avatar small" style="background:' + M.profileGradient(p) + '">' +
            M.esc(M.profileInitial(p)) + '</span>' + M.esc(p.name) + '</span>' +
          '<span class="row-value">' + (p.id === current ? 'Profil actuel' : 'Modifier') + '</span></div>';
      }).join('') +
        (M.currentProfile().admin ? '<button class="pill-btn" data-action="add-profile">Ajouter un profil</button>' : '');   // only the admin adds profiles
    } },
    { id: 'screen', label: 'Écran', render: function () {
      var b = M.getBrightness();
      var pct = Math.round((b === null ? 0.7 : b) * 100);   // the phone's own level is unknown: start at 70 %
      return '<div class="row slider-row"><span>Luminosité</span>' +
        '<span class="slider-wrap">' + SUN.small +
          '<input class="slider" type="range" data-input="brightness" min="' + Math.round(M.BRIGHTNESS_MIN * 100) + '" max="100" step="1" ' +
            'value="' + pct + '" style="--fill:' + fillOf(pct) + '%" aria-label="Luminosité">' +
          SUN.big + '<span class="slider-value" id="brightness-value">' + pct + ' %</span>' +
        '</span></div>';
    } },
    { id: 'sound', label: 'Son', render: function () {
      var on = M.getSetting('sound');
      return '<div class="row"><span>Sons de l\'interface</span>' +
        '<button class="switch' + (on ? ' on' : '') + '" data-action="toggle-sound" role="switch" aria-checked="' + on + '"><span></span></button></div>';
    } },
    { id: 'updates', label: 'Système', render: function () {
      // The rows first, then every button together on one line.
      var updates = !!(bridge && bridge.checkForUpdate);
      var kioskBtn = kioskPaused()
        ? '<button class="pill-btn" data-action="resume-kiosk">Réactiver le mode borne</button>'
        : kioskAvailable() && M.currentProfile().admin
          ? '<button class="pill-btn" data-action="maintenance">Mode maintenance</button>'
          : '';
      var updateBtn = updates ? '<button class="pill-btn" data-action="check-update">Rechercher une mise à jour</button>' : '';
      return '<div class="row"><span>Version</span><span class="row-value">' + M.VERSION + '</span></div>' +
        (updates ? '<div class="row"><span>État</span><span class="row-value" id="update-state">' + M.esc(updateLabel(lastUpdate)) + '</span></div>' : '') +
        (kioskPaused() ? '<div class="row"><span>Mode borne</span><span class="row-value">En pause</span></div>' : '') +
        (kioskBtn || updateBtn ? '<div class="row-actions">' + kioskBtn + updateBtn + '</div>' : '');
    } },
  ];

  // ------------------------------------------------------- Brightness ----

  var SUN = {
    small: '<svg class="slider-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.5"/><path d="M12 5v1.5M12 17.5V19M5 12h1.5M17.5 12H19"/></svg>',
    big: '<svg class="slider-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
  };
  // Where the blue part of the track ends, for a value between min and 100.
  function fillOf(pct) {
    var min = M.BRIGHTNESS_MIN * 100;
    return Math.round((pct - min) / (100 - min) * 100);
  }
  var INPUTS = {
    brightness: function (input) {
      var pct = Number(input.value);
      input.style.setProperty('--fill', fillOf(pct) + '%');
      $('brightness-value').textContent = pct + ' %';
      M.setBrightness(pct / 100);
    },
  };

  // ------------------------------------------------------- Kiosk mode ----
  // The shell locks the phone on maOS. Only the admin profile gets the
  // "Mode maintenance" button, which unlocks it and opens the Android
  // settings; "Réactiver" locks it again. Forgot the code: unlock from the PC
  // over USB (adb shell dpm remove-active-admin com.maos.launcher/.AdminReceiver).

  function kioskAvailable() { return !!(bridge && bridge.isKioskAvailable && bridge.isKioskAvailable()); }
  function kioskPaused() { return kioskAvailable() && bridge.isKioskPaused(); }

  var ACTIONS = {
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
      bridge.pauseKiosk();
    },
    'resume-kiosk': function () {
      M.sfx.toggle();
      M.haptic(15);
      bridge.resumeKiosk();
      setTimeout(function () { showSection('updates'); }, 300);   // the shell switches on its UI thread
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
    },
  };

  // ---------------------------------------------------------------- Page ----

  var page = $('settings');
  var menu = $('settings-menu');
  var content = $('settings-content');

  var currentSection = null;
  function showSection(id) {
    currentSection = id;
    var section = SECTIONS.filter(function (s) { return s.id === id; })[0];
    var items = menu.querySelectorAll('.menu-item');
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('active', items[i].getAttribute('data-section') === id);
    content.innerHTML = '<h2 class="section-title">' + section.label + '</h2>' + section.render();
  }

  menu.innerHTML = SECTIONS.map(function (s) {
    return '<button class="menu-item" data-section="' + s.id + '">' + s.label + '</button>';
  }).join('');
  menu.addEventListener('click', function (e) {
    var item = e.target.closest('[data-section]');
    if (item) { M.sfx.select(); showSection(item.getAttribute('data-section')); }
  });
  content.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (btn) ACTIONS[btn.getAttribute('data-action')](btn);
  });
  // Sliders: live while the finger moves.
  content.addEventListener('input', function (e) {
    var name = e.target.getAttribute('data-input');
    if (name && INPUTS[name]) INPUTS[name](e.target);
  });

  // Profiles and their settings change: redraw what is shown.
  M.onProfileChange(function () { if (!page.hidden && currentSection) showSection(currentSection); });

  M.openSettings = function () {
    showSection(SECTIONS[0].id);
    M.openPage(page);
  };
  M.isSettingsOpen = function () { return !page.hidden; };
  M.closeSettings = function () { M.closePage(page); };
  M.setupBackButton('settings-back', M.closeSettings);
})();
