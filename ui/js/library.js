// library.js: the Bibliothèque page, the one place to manage games and apps.
// On the left, the covers: what is on the console first ("Sur la console"),
// then what can be installed, by console (NES, Game Boy...). On the right, a
// third of the screen for the game in focus: play or install it, its details
// and pictures, its saves for the profile playing now, uninstall it.
//
// Installing a free game downloads it (the shell, maosDownloadEvent below);
// apps that ship with maOS play a short progress animation.
// Saves are in maOS's folder, saves/<profile>/ (android Games.java and
// GameActivity): "<rom>.srm" (the game's own save) and "<rom>.state" (the
// pause menu's save; older consoles' RetroArch slots ".state<n>" too).

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var bridge = M.bridge;

  var page = $('library');
  var content = $('library-content');
  var selectedId = null;               // id of the game in focus (the panel on the right)
  var installing = {};                 // app id -> progress 0..100

  // The family's server (shell 0.4.49+): its games and apps that this console
  // does not have, under "Sur le serveur". Asked for at each opening.
  var serverApps = [];
  window.maosLibraryEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    if (!e.items) return;              // unreachable: the last list stays
    serverApps = e.items.map(M.serverApp);
    if (!page.hidden) render(true);
  };
  // An app of the catalog, or one of the server's.
  function find(id) {
    return M.appById(id) || serverApps.filter(function (a) { return a.id === id; })[0];
  }

  // ------------------------------------------------- Install/play button ----
  // Several buttons can show the same app (card and its page): each carries
  // data-get="<id>" and is refreshed from the app's state.

  function playLabel(app) { return app.open === 'game' ? 'Jouer' : 'Ouvrir'; }
  function buttonState(app) {
    return installing[app.id] != null ? 'busy' : M.isInstalled(app.id) ? 'open' : '';
  }
  function buttonInner(app) {
    var p = installing[app.id];
    if (p != null) {
      return '<span class="get-fill" style="width:' + p + '%"></span><span class="get-label">' + p + ' %</span>';
    }
    return '<span class="get-label">' + (M.isInstalled(app.id) ? playLabel(app) : 'Installer') + '</span>';
  }
  function getButton(app, extraClass) {
    return '<button class="get-btn ' + buttonState(app) + ' ' + (extraClass || '') + '" data-get="' + app.id + '">' +
      buttonInner(app) + '</button>';
  }
  // During an install only the fills and the percentage change (no rebuild).
  function progress(app) {
    var p = installing[app.id];
    var bars = page.querySelectorAll('[data-progress="' + app.id + '"]');
    for (var j = 0; j < bars.length; j++) { bars[j].hidden = false; bars[j].firstChild.style.width = p + '%'; }
    var btns = page.querySelectorAll('[data-get="' + app.id + '"]');
    for (var i = 0; i < btns.length; i++) {
      var fill = btns[i].querySelector('.get-fill');
      if (!fill) { render(true); return; }   // a button drawn since (page changed)
      fill.style.width = p + '%';
      btns[i].querySelector('.get-label').textContent = p + ' %';
    }
  }

  // -------------------------------------------------- Install / uninstall ----

  function install(app) {
    if (M.isInstalled(app.id) || installing[app.id] != null) return;
    if (app.server) {                  // from the family's server, over Wi-Fi
      if (M.needsWifi()) return;
      if (!bridge.installFromServer(window.maosKey, app.id, app.server.file)) {
        M.showToast('<span>Impossible d\x27installer <b>' + M.esc(app.name) + '</b></span>');
        return;
      }
      M.sfx.select();
      M.haptic(10);
      installing[app.id] = 0;
      render(true);
      return;
    }
    if (app.download) {
      if (M.needsWifi()) return;       // downloads need the network
      if (!bridge || !bridge.downloadGame) { M.showToast('<span>Les jeux se téléchargent sur la <b>console</b></span>'); return; }
      if (!bridge.downloadGame(window.maosKey, app.id, app.download.url, app.game.rom, app.download.sha256 || '')) {
        M.showToast('<span>Impossible de télécharger <b>' + M.esc(app.name) + '</b></span>');
        return;
      }
      M.sfx.select();
      M.haptic(10);
      installing[app.id] = 0;
      render(true);
      return;
    }
    M.sfx.select();
    M.haptic(10);
    var start = Date.now();
    var duration = 2600 + Math.random() * 1200;
    installing[app.id] = 0;
    render(true);
    (function step() {
      var t = Math.min(1, (Date.now() - start) / duration);
      installing[app.id] = Math.round(100 * (1 - Math.pow(1 - t, 2.2)));   // fast, then slows down
      progress(app);
      if (t < 1) { setTimeout(step, 80); return; }
      installed(app);
    })();
  }

  function installed(app) {
    delete installing[app.id];
    M.setInstalled(app.id, true);
    M.renderShelf();
    render(true);
    M.sfx.installed();
    M.haptic(25);
    M.showToast('<span><b>' + M.esc(app.name) + '</b> est installé</span>');
  }

  // The shell's download progress for a free game.
  window.maosDownloadEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    var app = find(e.id);
    if (!app || installing[app.id] == null) return;
    if (e.state === 'progress') {
      if (e.percent >= 0) { installing[app.id] = e.percent; progress(app); }
    } else if (e.state === 'done') {
      if (app.server) {                // its package is on the console: read the games and apps again
        M.refreshCatalog();
        serverApps = serverApps.filter(function (a) { return a.id !== app.id; });
        app = M.appById(app.id) || app;
      }
      installed(app);
    } else {
      delete installing[app.id];
      render(true);
      M.haptic(30);
      M.showToast('<span>Échec du téléchargement de <b>' + M.esc(app.name) + '</b></span>');
    }
  };

  function uninstall(app) {
    M.uninstallApp(app);               // redraws the home shelf
    render(true);
  }

  // ---------------------------------------------------------- Activer un code ----
  // A pack's code (docs/MPACK.md), typed or read by the camera (shell 0.4.60+):
  // the shell checks it against the packs on the console (Packs.redeem) and
  // answers with maosCodeEvent. The console never makes codes.

  var codePage = $('code'), codeContent = $('code-content'), codeBusy = false;
  var CODE_ERRORS = {
    format: 'Ce n\'est pas un code maOS : il ressemble à MAOS-XXXX-XXXX-XXXX.',
    unknown: 'Ce code n\'ouvre rien sur cette console.',
    used: 'Ce code a déjà servi.',
    expired: 'Ce code a expiré.',
    wait: 'Trop d\'essais : réessayer dans 10 minutes.',
    network: 'Impossible de joindre le serveur : réessayer plus tard.'
  };
  function renderCode(result, bad) {
    var locked = [];
    try { locked = JSON.parse(bridge.listLockedPacks()); } catch (e) { /* none */ }
    codeContent.innerHTML = '<div class="code-page">' +
      '<label class="field-label" for="code-input">Le code de la carte ou du message reçu</label>' +
      '<input class="text-field" id="code-input" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="MAOS-XXXX-XXXX-XXXX">' +
      '<div class="code-actions"><button class="pill-btn" id="code-go"' + (codeBusy ? ' disabled' : '') + '>' + (codeBusy ? 'Vérification…' : 'Activer') + '</button>' +
        (bridge.scanCode ? '<button class="pill-btn" id="code-scan"' + (codeBusy ? ' disabled' : '') + '>Scanner son QR code</button>' : '') + '</div>' +
      (result ? '<p class="code-result' + (bad ? ' bad' : ' ok') + '">' + result + '</p>' : '') +
      '<p class="code-hint">Un code débloque des jeux ou des applis pour toute la console.</p>' +
      (locked.length ? '<h2 class="section-title">À débloquer</h2>' + locked.map(function (p) {
        return '<div class="locked-pack">' + M.ICONS.lock + '<span>' + M.esc(p.name) + '</span></div>';
      }).join('') : '') +
      '</div>';
  }
  function activate(code) {
    if (codeBusy) return;
    codeBusy = true;
    M.sfx.select();
    M.haptic(10);
    renderCode();
    bridge.activateCode(window.maosKey, code);
  }
  window.maosCodeEvent = function (json) {
    var e;
    try { e = JSON.parse(json); } catch (err) { return; }
    codeBusy = false;
    if (e.state === 'unlocked') {
      M.refreshCatalog();
      M.renderShelf();
      M.sfx.installed();
      M.haptic(25);
      M.showToast('<span><b>' + M.esc(e.name) + '</b> est débloqué</span>');
      // From the server: its games now show under "Sur le serveur", to install.
      if (e.server && bridge.serverLibrary) bridge.serverLibrary(window.maosKey);
      var n = e.server ? e.count : (e.pending || []).length;
      var more = n ? ' ' + n + ' à installer depuis la Bibliothèque, sous « Sur le serveur ».' : '';
      if (!codePage.hidden) renderCode('Débloqué : <b>' + M.esc(e.name) + '</b>.' + more, false);
      render(true);
    } else {
      M.haptic(30);
      if (!codePage.hidden) renderCode(CODE_ERRORS[e.error] || CODE_ERRORS.unknown, true);
    }
  };
  M.isCodeOpen = function () { return !codePage.hidden; };
  M.closeCode = function () { M.closePage(codePage); };
  M.setupBackButton('code-back', M.closeCode);
  var codeButton = $('library-code');
  codeButton.hidden = !(bridge && bridge.activateCode);
  codeButton.addEventListener('click', function () {
    M.sfx.select();
    M.haptic(10);
    renderCode();
    M.origin = codeButton;
    M.openPage(codePage);
  });
  codeContent.addEventListener('click', function (e) {
    if (e.target.closest('#code-go')) {
      var v = $('code-input').value;
      if (!v.trim()) { $('code-input').focus(); return; }
      activate(v);
    } else if (e.target.closest('#code-scan')) {
      M.sfx.select();
      M.haptic(10);
      bridge.scanCode(window.maosKey);
    }
  });
  codeContent.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.id === 'code-input' && e.target.value.trim()) activate(e.target.value);
  });

  // --------------------------------------------------------------- Saves ----

  var SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  function romBase(rom) { return rom.replace(/\.[^.]+$/, '').toLowerCase(); }

  // This game's saves for the current profile: its own save first, then quick
  // saves by slot (auto last). null: not on a console.
  function savesOf(game) {
    if (!bridge || !bridge.listSaves) return null;
    var all;
    try { all = JSON.parse(bridge.listSaves(M.currentProfile().id)) || []; } catch (e) { all = []; }
    var base = romBase(game.game.rom);
    return all.filter(function (s) { return s.rom.toLowerCase() === base; }).sort(function (a, b) {
      if (a.kind !== b.kind) return a.kind === 'save' ? -1 : 1;
      return (a.slot < 0 ? 1e9 : a.slot) - (b.slot < 0 ? 1e9 : b.slot);
    });
  }
  function saveLabel(s) {
    return s.kind === 'save' ? 'Sauvegarde du jeu' : 'Sauvegarde rapide ' + (s.slot < 0 ? 'auto' : 'n° ' + s.slot);
  }
  function when(t) {
    var d = new Date(t);
    var now = new Date();
    var hm = M.hhmm(d);
    if (d.toDateString() === now.toDateString()) return 'Aujourd\'hui ' + hm;
    var y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Hier ' + hm;
    return d.getDate() + ' ' + SHORT_MONTHS[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + hm;
  }
  M.when = when;                        // also for Paramètres › Serveur
  function fileSize(bytes) {
    if (bytes < 1024) return bytes + ' o';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' Ko';
    return (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' Mo';
  }
  // The Sauvegardes page of one game: its saves for the profile playing now,
  // each can be deleted (a second tap confirms). Opened from the round button
  // of the game's panel; Retour goes back to the Bibliothèque.
  var savesPage = $('saves');
  var savesContent = $('saves-content');
  var savesGame = null;

  function renderSaves() {
    var app = savesGame;
    var saves = savesOf(app) || [];
    $('saves-title').textContent = 'Sauvegardes';
    savesContent.innerHTML =
      '<div class="saves-head">' + cover(app, 'saves-cover') +
        '<div><small class="detail-cat">' + M.esc(app.category || '') + '</small>' +
        '<h2 class="saves-name">' + M.esc(app.name) + '</h2>' +
        '<span class="saves-who">' + M.avatar(M.currentProfile(), 'small') + M.esc(M.currentProfile().name) + '</span></div>' +
      '</div>' +
      '<div class="saves-list">' +
      (saves.length
        ? saves.map(function (s) {
            return '<div class="row"><span class="save-info">' + saveLabel(s) +
                '<small>' + when(s.time) + ' · ' + fileSize(s.size || 0) + '</small></span>' +
              '<button class="pill-btn row-btn" data-delete-save="' + M.esc(s.path) + '">Supprimer</button></div>';
          }).join('')
        : '<div class="row"><span class="row-value">Aucune sauvegarde pour l\'instant</span></div>') +
      '</div>';
  }

  function openSaves(app, from) {
    savesGame = app;
    renderSaves();
    M.origin = from;                   // grows from the round button
    M.openPage(savesPage);
  }
  M.isSavesOpen = function () { return !savesPage.hidden; };
  M.closeSaves = function () { M.closePage(savesPage); };
  M.setupBackButton('saves-back', M.closeSaves);

  savesContent.addEventListener('click', function (e) {
    var del = e.target.closest('[data-delete-save]');
    if (!del) return;
    if (confirmFirst(del)) return;
    if (!bridge.deleteSave(window.maosKey, M.currentProfile().id, del.getAttribute('data-delete-save'))) {
      M.haptic(30);
      M.showToast('<span>Impossible de supprimer cette sauvegarde</span>');
      return;
    }
    M.sfx.back();
    M.haptic(15);
    renderSaves();
  });

  // ----------------------------------------------------------- Rendering ----

  // A game's cover (jaquette), at any size: the picture whole in front of a
  // blurred copy of itself (a box art fills it, a wide title screen gets
  // soft bands), on the game's colours. No picture: its drawn icon.
  function cover(app, cls) {
    var art = M.appArt(app, 'lib-cover-img');
    return '<div class="lib-cover ' + (cls || '') + (art ? '' : ' no-art') + '" style="background:' + M.gradient(app) + '">' +
      '<span class="tile-icon">' + app.icon + '</span>' +
      (art ? M.appArt(app, 'lib-cover-bg') + art : '') +
      '<span class="lib-progress" data-progress="' + app.id + '"' + (installing[app.id] == null ? ' hidden' : '') + '>' +
        '<i style="width:' + (installing[app.id] || 0) + '%"></i></span>' +
      '</div>';
  }


  // A card: the cover, the name, the console under it. A tap shows the game
  // in the panel on the right; a second tap plays it (like the home).
  function card(app) {
    return '<button class="lib-card' + (app.id === selectedId ? ' selected' : '') + '" data-select="' + app.id + '">' + cover(app) +
      '<strong class="lib-name">' + M.esc(app.name) + '</strong>' +
      '<small class="lib-sub">' + M.esc(app.category || 'Application') + '</small>' +
      '</button>';
  }

  function meta(label, value) {
    return value ? '<span>' + label + '<b>' + M.esc(String(value)) + '</b></span>' : '';
  }

  // A floppy disk: the saves.
  var SAVES_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round">' +
    '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/></svg>';

  // The panel: the game in focus, whole on the screen (it never scrolls).
  // Its cover, console, name, year and players; one button that installs it,
  // or once installed uninstalls it; and, for an installed game, a round
  // button for its saves (their own page). Playing: a second tap on its cover,
  // as on the home.
  function panel(app) {
    var on = M.isInstalled(app.id);
    var busy = installing[app.id] != null;
    var details = meta('Année', app.year) + meta('Joueurs', app.players);
    return '<div class="panel-head">' + cover(app, 'panel-cover') +
        '<div class="panel-title">' +
          '<small class="detail-cat">' + M.esc(app.category || 'Application') + '</small>' +
          '<h2 class="panel-name">' + M.esc(app.name) + '</h2>' +
        '</div>' +
      '</div>' +
      (details ? '<div class="panel-meta">' + details + '</div>' : '') +
      '<div class="panel-actions">' +
        (on && !busy
          ? '<button class="get-btn wide uninstall" data-uninstall="' + app.id + '">Désinstaller</button>'
          : getButton(app, 'wide')) +
        (on && app.open === 'game' && bridge && bridge.listSaves
          ? '<button class="round-btn" data-saves="' + app.id + '" aria-label="Sauvegardes">' + SAVES_ICON + '</button>'
          : '') +
      '</div>';
  }

  // Groups of the list: what is on the console (last played first, like the
  // home), then what can be installed, by console, in catalog order.
  function groups() {
    var mine = M.installedApps().filter(function (a) { return !a.system; });
    var others = [];
    M.CATALOG.forEach(function (a) {
      if (a.system || M.isInstalled(a.id)) return;
      var name = a.category || 'Applications';
      var g = others.filter(function (x) { return x.name === name; })[0];
      if (!g) others.push(g = { name: name, apps: [] });
      g.apps.push(a);
    });
    var fromServer = serverApps.filter(function (a) { return !M.isInstalled(a.id) || installing[a.id] != null; });
    return (mine.length ? [{ name: 'Sur la console', apps: mine }] : [])
      .concat(fromServer.length ? [{ name: 'Sur le serveur', apps: fromServer }] : [])
      .concat(others);
  }

  // Two columns that each scroll down (never sideways): the covers on the
  // left, the game in focus on the right (a third of the screen).
  // keep: a redraw after a change (install, uninstall), both places stay.
  function render(keep) {
    var list = content.querySelector('.lib-list');
    var side = content.querySelector('.lib-panel');
    if (!list) {
      content.innerHTML = '<div class="lib-list"></div><aside class="lib-panel"></aside>';
      list = content.querySelector('.lib-list');
      side = content.querySelector('.lib-panel');
    }
    var y = keep ? list.scrollTop : 0;
    var py = keep ? side.scrollTop : 0;
    var gs = groups();
    var first = gs.length ? gs[0].apps[0] : null;
    if (!selectedId || !find(selectedId)) selectedId = first ? first.id : null;   // gone (uninstalled): the first game
    list.innerHTML = gs.length
      ? gs.map(function (g) {
          return '<section class="lib-group"><h2 class="section-title">' + M.esc(g.name) + '</h2>' +
            '<div class="lib-grid">' + g.apps.map(card).join('') + '</div></section>';
        }).join('')
      : '<p class="lib-empty">Aucun jeu pour l\'instant</p>';
    var app = selectedId && find(selectedId);
    side.hidden = !app;
    side.innerHTML = app ? panel(app) : '';
    list.scrollTop = y;
    side.scrollTop = py;
  }

  function select(id) {
    selectedId = id;
    var cards = content.querySelectorAll('.lib-card');
    for (var i = 0; i < cards.length; i++) cards[i].classList.toggle('selected', cards[i].getAttribute('data-select') === id);
    var side = content.querySelector('.lib-panel');
    side.hidden = false;
    side.innerHTML = panel(find(id));
    side.scrollTop = 0;
  }

  // ---------------------------------------------------------------- Taps ----

  // A button that deletes something asks first: its second tap does it.
  function confirmFirst(btn) {
    if (btn.classList.contains('confirm')) return false;
    M.sfx.select();
    M.haptic(10);
    btn.classList.add('confirm');
    btn.textContent = 'Confirmer';
    return true;
  }

  content.addEventListener('click', function (e) {
    var get = e.target.closest('[data-get]');
    if (get) {
      var app = find(get.getAttribute('data-get'));
      if (M.isInstalled(app.id)) M.openApp(app, get); else install(app);
      return;
    }
    var un = e.target.closest('[data-uninstall]');
    if (un) {
      if (!confirmFirst(un)) uninstall(M.appById(un.getAttribute('data-uninstall')));
      return;
    }
    var sv = e.target.closest('[data-saves]');
    if (sv) {
      M.sfx.select();
      M.haptic(10);
      openSaves(M.appById(sv.getAttribute('data-saves')), sv);
      return;
    }
    var c = e.target.closest('[data-select]');
    if (c) {
      var id = c.getAttribute('data-select');
      if (id === selectedId) {          // second tap: play it, like the home
        var a = find(id);
        if (M.isInstalled(id)) M.openApp(a, c);
        return;
      }
      M.sfx.select();
      M.haptic(10);
      select(id);
    }
  });

  M.openLibrary = function () {
    selectedId = null;                 // the first game in focus
    if (bridge && bridge.serverLibrary) bridge.serverLibrary(window.maosKey);   // no server or no network: no section
    content.innerHTML = '';
    render();
    M.openPage(page);
  };
  M.isLibraryOpen = function () { return !page.hidden; };
  M.libraryBack = function () { M.closePage(page); };
  M.setupBackButton('library-back', M.libraryBack);
})();
