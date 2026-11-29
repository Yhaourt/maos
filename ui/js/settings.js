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
      // message "système": the Android shell (rooted console), not the interface
      case 'downloading': return 'Téléchargement ' + (u.message === 'système' ? 'du système ' : 'de la version ') + u.version + '…';
      case 'installing': return 'Installation du système ' + u.version + '… maOS va redémarrer';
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
    // Screen and sound together: brightness, auto sleep, interface sounds.
    { id: 'screen', label: 'Écran et son', render: function () {
      var b = M.getBrightness();
      // Not chosen yet: start from the phone's own level (shell 0.4.19+), else 70 %.
      if (b === null) b = bridge && bridge.getSystemBrightness ? Math.max(M.BRIGHTNESS_MIN, bridge.getSystemBrightness()) : 0.7;
      var pct = Math.round(b * 100);
      var on = M.getSetting('sound');
      // The phone's volume (games too) goes down to silence; the interface
      // sounds' own volume (older shells) stops at 10 %.
      var vol = M.getVolume();
      var volMin = volumeMin();
      var volume = '<div class="row slider-row"><span>Volume</span>' +
          '<span class="slider-wrap">' + SPEAKER.small +
            '<input class="slider" type="range" data-input="volume" min="' + volMin + '" max="100" step="1" ' +
              'value="' + vol + '" style="--fill:' + fillFrom(vol, volMin) + '%" aria-label="Volume">' +
            SPEAKER.big + '<span class="slider-value" id="volume-value">' + vol + ' %</span>' +
          '</span></div>';
      // Brightness, then volume (the phone's: always; the interface sounds'
      // own: while they are on), sleep last.
      return '<div class="row slider-row"><span>Luminosité</span>' +
        '<span class="slider-wrap">' + SUN.small +
          '<input class="slider" type="range" data-input="brightness" min="' + Math.round(M.BRIGHTNESS_MIN * 100) + '" max="100" step="1" ' +
            'value="' + pct + '" style="--fill:' + fillOf(pct) + '%" aria-label="Luminosité">' +
          SUN.big + '<span class="slider-value" id="brightness-value">' + pct + ' %</span>' +
        '</span></div>' +
        (on || M.systemVolume() ? volume : '') +
        '<div class="row"><span>Sons de l\'interface</span>' +
        '<button class="switch' + (on ? ' on' : '') + '" data-action="toggle-sound" role="switch" aria-checked="' + on + '"><span></span></button></div>' +
        // Sleep: the screen goes off after this long without a touch.
        '<div class="row"><span>Veille</span><span class="segmented">' +
          M.AUTO_SLEEP_CHOICES.map(function (min) {
            return '<button class="seg' + (min === M.getAutoSleep() ? ' on' : '') + '" data-action="auto-sleep" data-min="' + min + '">' +
              (min ? min + ' min' : 'Jamais') + '</button>';
          }).join('') +
        '</span></div>';
    } },
    { id: 'saves', label: 'Sauvegardes', render: function () { return renderSaves(); } },
    { id: 'updates', label: 'Système', render: function () {
      var limit = rooted() && bridge.getChargeLimit ? bridge.getChargeLimit() : -1;
      // Two parts, two versions: the interface (this page) and the Android shell
      // around it. "Vérifier" looks for both.
      return '<div class="row"><span>Interface</span><span class="row-value">' + M.VERSION + '</span></div>' +
        (bridge && bridge.getShellVersion
          ? '<div class="row"><span>Base Android</span><span class="row-value">' + M.esc(bridge.getShellVersion()) + '</span></div>'
          : '') +
        (bridge && bridge.checkForUpdate
          ? '<div class="row"><span>État</span><span class="row-value" id="update-state">' + M.esc(updateLabel(lastUpdate)) + '</span></div>' +
            '<div class="row row-button" data-action="check-update"><span>Mise à jour</span><span class="row-value">Vérifier</span></div>'
          : '') +
        // Battery care: always plugged in, the battery stops charging at 80 %.
        (limit >= 0
          ? '<div class="row"><span>Limiter la charge à ' + (limit || 80) + ' %</span>' +
              '<button class="switch' + (limit > 0 ? ' on' : '') + '" data-action="toggle-charge" role="switch" aria-checked="' + (limit > 0) + '"><span></span></button></div>'
          : '') +
        (rooted() && bridge.power
          ? '<div class="row row-button" data-action="power" data-what="reboot"><span>Console</span><span class="row-value">Redémarrer</span></div>' +
            '<div class="row row-button" data-action="power" data-what="off"><span>Console</span><span class="row-value">Éteindre</span></div>'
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
  function volumeMin() { return M.systemVolume() ? 0 : 10; }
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
      volumeDragging = !done;
      input.style.setProperty('--fill', fillFrom(pct, volumeMin()) + '%');
      $('volume-value').textContent = pct + ' %';
      M.setVolume(pct, done);
      if (!done && Date.now() - lastVolumePreview > 150) { lastVolumePreview = Date.now(); M.sfx.select(); }   // hear the level
    },
  };

  // The phone's volume buttons changed the media volume (shell 0.4.18+): the
  // slider follows, unless a finger is on it.
  var volumeDragging = false;
  document.addEventListener('pointerup', function () { volumeDragging = false; }, true);   // in case 'change' never comes
  window.maosVolumeEvent = function (pct) {
    var input = content.querySelector('[data-input="volume"]');
    if (!input || volumeDragging || !M.systemVolume() || Number(input.value) === pct) return;
    input.value = pct;
    input.style.setProperty('--fill', fillFrom(pct, volumeMin()) + '%');
    $('volume-value').textContent = pct + ' %';
  };
  // MIUI handles the volume buttons itself and does not always tell maOS: while
  // the Volume slider is on screen, its level is also read 3 times a second.
  setInterval(function () {
    if (page.hidden || currentSection !== 'screen' || !M.systemVolume()) return;
    window.maosVolumeEvent(M.bridge.getVolume());
  }, 330);

  // ------------------------------------------------------------ Saves ----
  // Each profile's game saves (RetroArch, see android Games.java), grouped by
  // game, newest first. The admin can look at every profile's saves.

  var savesOf = null;                  // profile id shown (admin's choice), null = current
  var SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  function savesAvailable() { return !!(bridge && bridge.listSaves); }
  function savesProfile() {
    var me = M.currentProfile();
    return me.admin && savesOf && M.profileById(savesOf) ? M.profileById(savesOf) : me;
  }
  // The catalog game whose ROM a save belongs to ("Tetris.gb" -> "Tetris").
  function gameOf(rom) {
    return M.CATALOG.filter(function (a) {
      return a.game && a.game.rom && a.game.rom.replace(/\.[^.]+$/, '').toLowerCase() === rom.toLowerCase();
    })[0] || null;
  }
  function saveLabel(s) {
    if (s.kind === 'save') return 'Sauvegarde du jeu';
    return 'Sauvegarde rapide ' + (s.slot < 0 ? 'auto' : 'n° ' + s.slot);
  }
  function saveDate(t) {
    var d = new Date(t);
    var now = new Date();
    var hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return 'Aujourd\'hui ' + hm;
    var y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Hier ' + hm;
    return d.getDate() + ' ' + SHORT_MONTHS[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + hm;
  }
  function saveSize(bytes) {
    if (bytes < 1024) return bytes + ' o';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' Ko';
    return (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' Mo';
  }
  function readSaves(profile) {
    try { return JSON.parse(bridge.listSaves(profile.id)) || []; } catch (e) { return []; }
  }
  function renderSaves() {
    if (!savesAvailable()) {
      return '<div class="row"><span>Sauvegardes</span><span class="row-value">Sur la console uniquement</span></div>';
    }
    var me = M.currentProfile();
    var who = savesProfile();
    // Admin: whose saves (one choice per profile).
    var picker = me.admin && M.profiles().length > 1
      ? '<div class="row"><span>Profil</span><span class="segmented">' + M.profiles().map(function (p) {
          return '<button class="seg' + (p.id === who.id ? ' on' : '') + '" data-action="saves-profile" data-id="' + p.id + '">' + M.esc(p.name) + '</button>';
        }).join('') + '</span></div>'
      : '';
    var saves = readSaves(who);
    if (!saves.length) {
      return picker + '<div class="row"><span class="row-value">Aucune sauvegarde' + (who.id === me.id ? '' : ' pour ' + M.esc(who.name)) + '</span></div>';
    }
    // Group by game, the most recently saved game first (saves come newest first).
    var groups = [];
    var total = 0;
    saves.forEach(function (s) {
      total += s.size || 0;
      var g = groups.filter(function (x) { return x.rom === s.rom; })[0];
      if (!g) groups.push(g = { rom: s.rom, app: gameOf(s.rom), saves: [] });
      g.saves.push(s);
    });
    groups.forEach(function (g) {   // in a game: its own save, then quick saves by slot (auto last)
      g.saves.sort(function (a, b) {
        if (a.kind !== b.kind) return a.kind === 'save' ? -1 : 1;
        return (a.slot < 0 ? 1e9 : a.slot) - (b.slot < 0 ? 1e9 : b.slot);
      });
    });
    return picker +
      '<div class="row"><span>' + saves.length + ' sauvegarde' + (saves.length > 1 ? 's' : '') + '</span>' +
        '<span class="row-value">' + saveSize(total) + '</span></div>' +
      groups.map(function (g) {
        var name = g.app ? g.app.name : g.rom;
        return '<div class="save-game">' + (g.app ? M.appIcon(g.app, 'tiny') : '') +
            '<span>' + M.esc(name) + '</span></div>' +
          g.saves.map(function (s) {
            return '<div class="row save-row"><span class="save-info">' + saveLabel(s) +
                '<small>' + saveDate(s.time) + ' · ' + saveSize(s.size || 0) + '</small></span>' +
              '<button class="pill-btn row-btn" data-action="delete-save" data-path="' + M.esc(s.path) + '" ' +
                'data-name="' + M.esc(name) + '">Supprimer</button></div>';
          }).join('');
      }).join('');
  }
  function confirmDeleteSave(btn) {
    var who = savesProfile();
    var path = btn.getAttribute('data-path');
    var name = btn.getAttribute('data-name');
    M.haptic(15);
    M.showToast('<span>Supprimer cette sauvegarde de <b>' + M.esc(name) + '</b> ?</span>' +
      '<button class="toast-btn" id="toast-delete-save">Supprimer</button>');
    $('toast-delete-save').addEventListener('click', function () {
      M.hideToast();
      if (!bridge.deleteSave(window.maosKey, who.id, path)) {
        M.haptic(30);
        M.showToast('<span>Impossible de supprimer cette sauvegarde</span>');
        return;
      }
      M.sfx.back();
      M.haptic(15);
      M.showToast('<span>Sauvegarde de <b>' + M.esc(name) + '</b> supprimée</span>');
      if (currentSection === 'saves') showSection('saves');
    });
  }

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

  // ------------------------------------------------------------ Root ----
  // The rooted console (shell 0.4.14+) adds the battery limit and the power
  // rows to Système. The TV moved to its own app: Diffusion (cast.js).

  function rooted() { return !!(bridge && bridge.isRooted && bridge.isRooted()); }

  // Power: asked once more in a toast, the console really goes off.
  function confirmPower(what) {
    var off = what === 'off';
    M.showToast('<span>' + (off ? 'Éteindre' : 'Redémarrer') + ' la <b>console</b> ?</span>' +
      '<button class="toast-btn" id="toast-power">' + (off ? 'Éteindre' : 'Redémarrer') + '</button>');
    $('toast-power').addEventListener('click', function () {
      M.hideToast();
      M.sfx.back();
      bridge.power(window.maosKey, what);
    });
  }

  var ACTIONS = {
    'toggle-charge': function (btn) {
      var on = !btn.classList.contains('on');
      if (!bridge.setChargeLimit(window.maosKey, on ? 80 : 0)) return;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on);
      M.haptic(10);
      M.sfx.toggle();
    },
    'power': function (row) {
      M.sfx.select();
      confirmPower(row.getAttribute('data-what'));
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
      setTimeout(function () { showSection('screen'); }, 220);   // show or hide the volume, after the switch animates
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
    'saves-profile': function (btn) {
      savesOf = btn.getAttribute('data-id');
      M.sfx.select();
      M.haptic(8);
      showSection('saves');
    },
    'delete-save': function (btn) {
      M.sfx.select();
      confirmDeleteSave(btn);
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
    savesOf = null;                    // the admin starts on their own saves
    wifiJoin = null;
    if (sectionId === 'wifi' && wifiAvailable()) scanWifi();
    showSection(sectionId || SECTIONS[0].id);
    M.openPage(page);
  };
  M.isSettingsOpen = function () { return !page.hidden; };
  M.closeSettings = function () { M.closePage(page); };
  M.setupBackButton('settings-back', M.closeSettings);
})();
