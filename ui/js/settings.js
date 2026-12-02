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
      // A new shell, downloaded: installed (and maOS restarted) once no game or app is open.
      case 'waiting': return 'Système ' + u.version + ' prêt : installé dès que rien n\'est ouvert';
      case 'ready':                  // downloaded: running once maOS restarts
        return u.version === M.VERSION ? 'À jour' : 'Version ' + u.version + ' prête';
      case 'up-to-date': return 'À jour';
      case 'no-token':               // older shells
      case 'unavailable': return 'Indisponibles pour le moment';
      case 'error': return 'Impossible de vérifier (internet ?)';
      // A new version did not start: the shell went back to this one (Updater, "Trial").
      case 'rolled-back': return 'Revenu à la version précédente' + (u.message ? ' (' + u.message + ' ne démarrait pas)' : '');
      default: return '—';
    }
  }
  // ---------------------------------------------------------------- Root ----
  // Root lost (a crDroid update replaced boot.img and Magisk): the battery
  // limit, the frozen apps and the system setup stop. Said in Maintenance and
  // in a notice at start, so it gets repaired (docs/CRDROID.md, "Root").

  var ROOT_LABELS = {
    ok: 'Actif',
    denied: 'Refusé (Magisk › Superutilisateur)',
    lost: 'Perdu : à réparer (docs/CRDROID.md)',
  };
  function rootState() { return bridge && bridge.getRootState ? bridge.getRootState() : 'none'; }
  var rootNoticed = false;             // once per start
  function rootNotice(state) {
    if (rootNoticed || (state !== 'lost' && state !== 'denied')) return;
    rootNoticed = true;
    M.showToast('<span>maOS a perdu l\'<b>accès root</b> : limite de charge et réglages système coupés</span>');
  }
  window.maosRootState = function (state) {
    rootNotice(state);
    if (!page.hidden && currentSection === 'maintenance') showSection('maintenance');
  };
  // Already known when the page loads (the check runs at maOS's start).
  setTimeout(function () { rootNotice(rootState()); }, 4000);

  // Said once, right after coming back.
  if (lastUpdate.state === 'rolled-back') {
    setTimeout(function () { M.showToast('<span>Une mise à jour ne démarrait pas : maOS est revenu à la <b>version précédente</b></span>'); }, 2500);
  }

  // Back from maintenance by its notification (shell 0.4.64): the kiosk is on again.
  window.maosMaintenanceEnded = function () {
    M.showToast('<span>Fin de la <b>maintenance</b></span>');
    if (!page.hidden && currentSection === 'maintenance') showSection('maintenance');
  };

  window.maosUpdateEvent = function (json) {
    try { lastUpdate = JSON.parse(json); } catch (e) { return; }
    var label = $('update-state');
    if (label) label.textContent = updateLabel(lastUpdate);
    if (lastUpdate.state === 'ready' && lastUpdate.version !== M.VERSION) {
      var version = lastUpdate.version;
      // Never over an app in use: said once it is closed.
      M.afterApp(function () {
        M.sfx.toggle();
        M.showToast('<span>maOS <b>' + M.esc(version) + '</b> est installé</span>' +
          '<button class="toast-btn" id="toast-restart">Redémarrer</button>', true);
        $('toast-restart').addEventListener('click', function () { bridge.restartUi(); });
      });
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
    // Controllers (docs/CONTROLLERS.md): those connected now, the Bluetooth
    // ones paired with the console, and pairing a new one (shell 0.4.43+).
    { id: 'controllers', label: 'Manettes', shell: 'listControllers', render: function () {
      var c;
      try { c = JSON.parse(bridge.listControllers()); } catch (e) { c = {}; }
      var connected = c.connected || [];
      var paired = c.paired || [];
      var found = c.found || [];
      return (connected.length
          ? connected.map(function (n) { return '<div class="row"><span>' + M.esc(padName(n)) + '</span><span class="row-value">Connectée</span></div>'; }).join('')
          : '<div class="row"><span class="row-value">Aucune manette connectée</span></div>') +
        '<h2 class="section-title section-gap">Bluetooth</h2>' +
        (paired.length
          ? paired.map(function (p) {
              return '<div class="row"><span>' + M.esc(p.name) + '</span>' +
                '<button class="pill-btn row-btn" data-action="pad-forget" data-address="' + M.esc(p.address) + '">Oublier</button></div>';
            }).join('')
          : '<div class="row"><span class="row-value">Aucune manette associée</span></div>') +
        (c.searching
          ? '<div class="row"><span class="save-info">Recherche…<small>Maintiens Share et PS (DualShock 4) ou Create et PS (DualSense) jusqu\'à ce que la lumière clignote</small></span></div>'
          : '') +
        // Found controllers stay listed after the search, so a pairing can finish.
        found.map(function (f) {
          return f.pairing
            ? '<div class="row"><span class="save-info">' + M.esc(f.name) + '<small>Association à accepter dans la fenêtre qui s\'ouvre</small></span>' +
                '<span class="row-value">Association…</span></div>'
            : '<div class="row row-button" data-action="pad-pair" data-address="' + M.esc(f.address) + '"><span>' + M.esc(f.name) + '</span>' +
                '<span class="row-value">Associer</span></div>';
        }).join('') +
        (c.searching ? '' : '<button class="pill-btn" data-action="pad-search">Associer une manette</button>');
    } },
    // The household's maOS server, where the saves are kept (shell 0.4.48+,
    // admin only). Linked by cable from a PC: server/README.md.
    { id: 'server', label: 'Serveur', admin: true, shell: 'getServer', render: function () { return renderServer(); } },
    { id: 'updates', label: 'Système', render: function () {
      var limit = rooted() && bridge.getChargeLimit ? bridge.getChargeLimit() : -1;
      // Two parts, two versions: the interface (this page) and the Android shell
      // around it. "Vérifier" looks for both.
      return '<div class="row"><span>Interface</span><span class="row-value">' + M.VERSION + '</span></div>' +
        (bridge && bridge.getShellVersion
          ? '<div class="row"><span>Base Android</span><span class="row-value">' + M.esc(bridge.getShellVersion()) + '</span></div>'
          : '') +
        (bridge && bridge.checkForUpdate
          // An action is a button, not a grey value (design rules: docs/DECISIONS.md, "Design pass").
          ? '<div class="row"><span class="save-info">Mise à jour<small id="update-state">' + M.esc(updateLabel(lastUpdate)) + '</small></span>' +
              '<button class="pill-btn row-btn" data-action="check-update">Vérifier</button></div>'
          : '') +
        // Battery care: always plugged in, the battery stops charging at 80 %.
        (limit >= 0
          ? '<div class="row"><span>Limiter la charge à ' + (limit || 80) + ' %</span>' +
              '<button class="switch' + (limit > 0 ? ' on' : '') + '" data-action="toggle-charge" role="switch" aria-checked="' + (limit > 0) + '"><span></span></button></div>'
          : '') +
        // One "Console" row, its two actions as buttons.
        (bridge && bridge.power && (M.powerOptions().reboot || M.powerOptions().off)
          ? '<div class="row"><span>Console</span><span class="row-actions">' +
              (M.powerOptions().reboot ? '<button class="pill-btn row-btn" data-action="power" data-what="reboot">Redémarrer</button>' : '') +
              (M.powerOptions().off ? '<button class="pill-btn row-btn" data-action="power" data-what="off">Éteindre</button>' : '') +
            '</span></div>'
          : '');
    } },
    { id: 'maintenance', label: 'Maintenance', admin: true, render: function () {
      // Root (shell 0.4.44+): said plainly when it was lost (a crDroid update).
      var root = ROOT_LABELS[rootState()]
        ? '<div class="row"><span>Accès root</span><span class="row-value' + (rootState() === 'ok' ? '' : ' row-alert') + '">' + ROOT_LABELS[rootState()] + '</span></div>'
        : '';
      if (!kioskAvailable()) {
        return '<div class="row"><span>Mode borne</span><span class="row-value">Indisponible</span></div>' + root;
      }
      var paused = kioskPaused();
      // Basculer: leave the kiosk for maintenance, or lock it again.
      return '<div class="row"><span>Mode borne</span><span class="row-value">' + (paused ? 'En pause' : 'Actif') + '</span></div>' +
        '<div class="row row-button" data-action="' + (paused ? 'resume-kiosk' : 'maintenance') + '"><span>Maintenance</span><span class="row-value">Basculer</span></div>' +
        root;
    } },
  ];
  // Sections this profile may open (Maintenance is for the admin only).
  function visibleSections() {
    var admin = M.currentProfile().admin;
    // `shell`: a section that needs a bridge method (a newer shell).
    return SECTIONS.filter(function (s) { return (!s.admin || admin) && (!s.shell || (bridge && bridge[s.shell])); });
  }

  // ---------------------------------------------------------- Controllers ----

  // Sony's pads call themselves "Wireless Controller" (DualShock 4) and
  // "DualSense Wireless Controller" (DualShock 5).
  function padName(n) { return n === 'Wireless Controller' ? 'DualShock 4' : /^DualSense/.test(n) ? 'DualSense' : n; }

  // From the shell (Controllers.java): pairing steps, controllers coming and going.
  window.maosControllerEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    if (e.state === 'connected') { M.sfx.installed(); M.showToast('<span><b>' + M.esc(padName(e.name || 'Manette')) + '</b> est connectée</span>'); }
    else if (e.state === 'paired') M.showToast('<span>Manette <b>associée</b></span>');
    else if (e.state === 'failed') { M.haptic(30); M.showToast('<span>L\'association n\'a pas marché : réessayer</span>'); }
    if (!page.hidden && currentSection === 'controllers') showSection('controllers');
  };

  // -------------------------------------------------------------- Server ----

  var restoring = false;               // "Récupérer" was tapped: say how it went
  function serverState() {
    try { return JSON.parse(bridge.getServer()); } catch (e) { return { linked: false }; }
  }
  // Shell 0.4.58+: the camera reads the server's QR code (its page: Consoles › Ajouter une console).
  function scanRow(label) {
    if (!bridge.scanServer) return '';
    return '<div class="row"><span class="save-info">' + label +
      '<small>maOS Admin : Consoles › Ajouter une console</small></span>' +
      '<button class="pill-btn row-btn" data-action="server-scan">Scanner</button></div>';
  }
  function renderServer() {
    var s = serverState();
    if (!s.linked) {
      return '<div class="row"><span class="save-info">Aucun serveur' +
        '<small>Les sauvegardes restent sur la console.' + (bridge.scanServer ? '' : ' Un serveur se relie depuis maOS Admin.') +
        '</small></span></div>' + scanRow('Relier avec un QR code');
    }
    var state = s.busy ? 'En cours…'
      : s.error === 'key' ? 'Clé refusée : relier la console à nouveau'
      : s.error ? 'Serveur injoignable'
      : s.last ? 'Dernière : ' + M.when(s.last) : 'Jamais';
    return '<div class="row"><span>Adresse</span><span class="row-value">' + M.esc(s.host) + '</span></div>' +
      (s.console ? '<div class="row"><span>Console</span><span class="row-value">' + M.esc(s.console) + '</span></div>' : '') +
      '<div class="row"><span class="save-info">Sauvegardes<small' + (s.error ? ' class="row-alert"' : '') + '>' + state + '</small></span>' +
        '<button class="pill-btn row-btn" data-action="server-backup"' + (s.busy ? ' disabled' : '') + '>Sauvegarder</button></div>' +
      '<div class="row"><span class="save-info">Récupérer<small>Les sauvegardes et les profils que la console n\'a pas</small></span>' +
        '<button class="pill-btn row-btn" data-action="server-restore"' + (s.busy ? ' disabled' : '') + '>Récupérer</button></div>' +
      scanRow('Changer de serveur');
  }
  // From the shell (Backup.java): a backup or restore started or ended.
  window.maosServerEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    // Linked by the server's QR code (Backup.pairAsync).
    if (e.paired) {
      M.sfx.installed();
      M.showToast('<span>Console reliée au <b>serveur</b></span>');
    } else if (e.pairError) {
      M.haptic(30);
      M.showToast('<span>' + ({
        expired: 'Code <b>expiré</b> ou déjà utilisé : en afficher un nouveau',
        wait: 'Trop d\'essais : réessayer dans <b>10 minutes</b>'
      }[e.pairError] || 'Impossible de joindre le <b>serveur</b>') + '</span>');
    }
    if (restoring && !e.busy) {
      restoring = false;
      if (e.error) { M.haptic(30); M.showToast('<span>Impossible de joindre le <b>serveur</b></span>'); }
      else {
        var added = M.addServerProfiles(e.profiles);
        M.sfx.installed();
        M.showToast('<span>Sauvegardes <b>récupérées</b>' + (added ? ' (' + added + ' profil' + (added > 1 ? 's' : '') + ')' : '') + '</span>');
      }
    }
    if (!page.hidden && currentSection === 'server') showSection('server');
  };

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
    if (e.error === 'wrong-password' || e.error === 'timeout') {
      var ssid = wifiJoining;
      wifiJoining = null;
      M.showToast(e.error === 'timeout'
        ? '<span>Impossible de rejoindre <b>' + M.esc(ssid || 'le réseau') + '</b></span>'
        : '<span>Mot de passe <b>incorrect</b></span>');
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

  var rooted = M.isRooted;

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
    'server-backup': function () {
      M.sfx.select();
      M.haptic(10);
      bridge.backupNow(window.maosKey);
    },
    'server-scan': function () {
      M.sfx.select();
      M.haptic(10);
      bridge.scanServer(window.maosKey);
    },
    'server-restore': function () {
      M.sfx.select();
      M.haptic(10);
      restoring = true;
      bridge.restoreSaves(window.maosKey);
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
    'pad-search': function () {
      M.sfx.select();
      if (!bridge.searchControllers(window.maosKey)) { M.haptic(30); M.showToast('<span>Le <b>Bluetooth</b> ne répond pas</span>'); return; }
      showSection('controllers');
    },
    'pad-pair': function (row) {
      M.sfx.select();
      if (!bridge.pairController(window.maosKey, row.getAttribute('data-address'))) {
        M.haptic(30);
        M.showToast('<span>L\'association n\'a pas marché : réessayer</span>');
      }
      showSection('controllers');                // "Association…", and what to do
    },
    'pad-forget': function (btn) {
      if (!btn.classList.contains('confirm')) {   // a second tap forgets it
        M.sfx.select();
        btn.classList.add('confirm');
        btn.textContent = 'Confirmer';
        return;
      }
      bridge.forgetController(window.maosKey, btn.getAttribute('data-address'));
      M.sfx.back();
      setTimeout(function () { showSection('controllers'); }, 400);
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
