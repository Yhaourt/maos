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
          '<span class="row-profile"><span class="avatar small" style="background:' + M.profileGradient(p) + '">' +
            M.esc(M.profileInitial(p)) + '</span>' + M.esc(p.name) + '</span>' +
          '<span class="row-value">' + (p.id === current ? 'Profil actuel' : editable ? 'Modifier' : '') + '</span></div>';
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
        '</span></div>' +
        // Auto sleep: the screen goes dark after this long without a touch.
        '<div class="row"><span>Veille automatique</span><span class="segmented">' +
          M.AUTO_SLEEP_CHOICES.map(function (min) {
            return '<button class="seg' + (min === M.getAutoSleep() ? ' on' : '') + '" data-action="auto-sleep" data-min="' + min + '">' +
              (min ? min + ' min' : 'Jamais') + '</button>';
          }).join('') +
        '</span></div>';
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
            '<div class="row"><span>Mise à jour</span><button class="pill-btn row-btn" data-action="check-update">Vérifier</button></div>'
          : '');
    } },
    { id: 'maintenance', label: 'Maintenance', admin: true, render: function () {
      if (!kioskAvailable()) {
        return '<div class="row"><span>Mode borne</span><span class="row-value">Indisponible</span></div>';
      }
      var paused = kioskPaused();
      return '<div class="row"><span>Mode borne</span><span class="row-value">' + (paused ? 'En pause' : 'Actif') + '</span></div>' +
        (paused
          ? '<button class="pill-btn" data-action="resume-kiosk">Réactiver le mode borne</button>'
          : '<button class="pill-btn" data-action="maintenance">Mode maintenance</button>');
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
  var lastVolumePreview = 0;
  var INPUTS = {
    brightness: function (input) {
      var pct = Number(input.value);
      input.style.setProperty('--fill', fillOf(pct) + '%');
      $('brightness-value').textContent = pct + ' %';
      M.setBrightness(pct / 100);
    },
    volume: function (input) {
      var pct = Number(input.value);
      input.style.setProperty('--fill', fillFrom(pct, 10) + '%');
      $('volume-value').textContent = pct + ' %';
      M.setSetting('volume', pct);
      if (Date.now() - lastVolumePreview > 150) { lastVolumePreview = Date.now(); M.sfx.select(); }   // hear the level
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
  M.onProfileChange(function () {
    if (page.hidden || !currentSection) return;
    renderMenu();
    showSection(currentSection);   // falls back to the first section if this one is no longer allowed
  });

  M.openSettings = function () {
    renderMenu();
    showSection(SECTIONS[0].id);
    M.openPage(page);
  };
  M.isSettingsOpen = function () { return !page.hidden; };
  M.closeSettings = function () { M.closePage(page); };
  M.setupBackButton('settings-back', M.closeSettings);
})();
