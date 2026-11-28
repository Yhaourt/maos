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
      case 'ready': return 'Version ' + u.version + ' prête';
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
        '<button class="pill-btn" data-action="add-profile">Ajouter un profil</button>';
    } },
    { id: 'updates', label: 'Mises à jour', render: function () {
      // The Version row is also the secret way into maintenance (7 taps).
      return '<div class="row" data-action="version-tap"><span>Version</span><span class="row-value">' + M.VERSION + '</span></div>' +
        (kioskPaused()
          ? '<div class="row"><span>Mode borne</span><span class="row-value">En pause</span></div>' +
            '<button class="pill-btn" data-action="resume-kiosk">Réactiver le mode borne</button>'
          : '') +
        (bridge && bridge.checkForUpdate
          ? '<div class="row"><span>État</span><span class="row-value" id="update-state">' + M.esc(updateLabel(lastUpdate)) + '</span></div>' +
            '<button class="pill-btn" data-action="check-update">Rechercher une mise à jour</button>'
          : '');
    } },
    { id: 'sound', label: 'Son', render: function () {
      var on = M.getSetting('sound');
      return '<div class="row"><span>Sons de l\'interface</span>' +
        '<button class="switch' + (on ? ' on' : '') + '" data-action="toggle-sound" role="switch" aria-checked="' + on + '"><span></span></button></div>';
    } },
  ];

  // ------------------------------------------------------- Kiosk mode ----
  // When the shell locks the phone on maOS, 7 quick taps on "Version" unlock it
  // for maintenance (Android settings open); "Réactiver" locks it again.

  function kioskAvailable() { return !!(bridge && bridge.isKioskAvailable && bridge.isKioskAvailable()); }
  function kioskPaused() { return kioskAvailable() && bridge.isKioskPaused(); }
  var versionTaps = 0;
  var versionTimer = null;

  var ACTIONS = {
    'edit-profile': function (row) {
      M.sfx.select();
      M.editProfile(row.getAttribute('data-id'));
    },
    'add-profile': function () {
      M.sfx.select();
      M.editProfile(null);
    },
    'version-tap': function () {
      if (!kioskAvailable() || kioskPaused()) return;
      clearTimeout(versionTimer);
      versionTimer = setTimeout(function () { versionTaps = 0; }, 2500);
      if (++versionTaps < 7) return;
      versionTaps = 0;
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
