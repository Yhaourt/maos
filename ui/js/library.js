// library.js: the Bibliothèque page, the one place to manage games and apps.
// The list: what is on the console first ("Sur la console"), then what can
// be installed, by console (NES, Game Boy...). One page per game: play or
// install it, its saves for the profile playing now (each can be deleted),
// and uninstall it.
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
  var detailId = null;                 // id of the game shown, or null for the list
  var installing = {};                 // app id -> progress 0..100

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
  // During an install only the fill and the percentage change (no rebuild).
  function progress(app) {
    var p = installing[app.id];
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
    var app = M.appById(e.id);
    if (!app || installing[app.id] == null) return;
    if (e.state === 'progress') {
      if (e.percent >= 0) { installing[app.id] = e.percent; progress(app); }
    } else if (e.state === 'done') {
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
    // A game found in the console's folder is its file: once deleted, it
    // has no page any more.
    if (!M.appById(app.id)) detailId = null;
    render(true);
  }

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
  function fileSize(bytes) {
    if (bytes < 1024) return bytes + ' o';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' Ko';
    return (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' Mo';
  }
  function savesBlock(app) {
    if (app.open !== 'game' || !M.isInstalled(app.id)) return '';
    var saves = savesOf(app);
    if (saves === null) return '';
    return '<div class="lib-saves">' +
      '<h2 class="section-title">Sauvegardes de ' + M.esc(M.currentProfile().name) + '</h2>' +
      (saves.length
        ? saves.map(function (s) {
            return '<div class="row"><span class="save-info">' + saveLabel(s) +
                '<small>' + when(s.time) + ' · ' + fileSize(s.size || 0) + '</small></span>' +
              '<button class="pill-btn row-btn" data-delete-save="' + M.esc(s.path) + '">Supprimer</button></div>';
          }).join('')
        : '<div class="row"><span class="row-value">Aucune sauvegarde pour l\'instant</span></div>') +
      '</div>';
  }

  // ----------------------------------------------------------- Rendering ----

  // Every app the same way: a banner in its colours, its box art (else its
  // icon) on the right, its name and button on the left.
  function card(app) {
    return '<div class="lib-card" data-detail="' + app.id + '" style="background:' + M.gradient(app) + '">' +
      '<div class="card-art">' + (M.appArt(app) || '<span class="tile-icon">' + app.icon + '</span>') + '</div>' +
      '<div class="card-text">' +
        '<strong>' + M.esc(app.name) + '</strong>' +
        getButton(app, 'light') +
      '</div></div>';
  }

  function detail(app) {
    var on = M.isInstalled(app.id);
    return '<div class="lib-detail">' + M.appIcon(app, 'big') +
      '<div class="detail-info">' +
        '<small class="detail-cat">' + M.esc(app.category || 'Application') + '</small>' +
        '<h2 class="detail-name">' + M.esc(app.name) + '</h2>' +
        '<div class="detail-meta">' +
          '<span>Taille<b>' + M.esc(app.size || '—') + '</b></span>' +
          '<span>État<b>' + (on ? 'Sur la console' : 'À installer') + '</b></span>' +
          // Free games: their author and licence (the licence asks to credit them).
          (app.author ? '<span>Auteur<b>' + M.esc(app.author) + '</b></span>' : '') +
          (app.license ? '<span>Licence<b>' + M.esc(app.license) + '</b></span>' : '') +
          (app.source ? '<span>Code source<b>' + M.esc(app.source) + '</b></span>' : '') +
        '</div>' +
        '<div class="detail-actions">' + getButton(app, 'wide') +
          (on ? '<button class="pill-btn" data-uninstall="' + app.id + '">Désinstaller</button>' : '') +
        '</div>' +
        savesBlock(app) +
      '</div></div>';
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
    return (mine.length ? [{ name: 'Sur la console', apps: mine }] : []).concat(others);
  }

  // keep: a redraw after a change (install, uninstall), the place stays.
  function render(keep) {
    var app = detailId && M.appById(detailId);
    var row = content.querySelector('.lib-row');
    var x = keep && row ? row.scrollLeft : 0;
    var y = keep ? content.scrollTop : 0;
    content.classList.toggle('lib-list', !app);
    if (app) {
      content.innerHTML = detail(app);
    } else {
      detailId = null;
      var gs = groups();
      content.innerHTML = gs.length
        ? '<div class="lib-row">' + gs.map(function (g) {
            return '<section class="lib-group"><h2 class="section-title">' + M.esc(g.name) + '</h2>' +
              '<div class="lib-group-apps">' + g.apps.map(card).join('') + '</div></section>';
          }).join('') + '</div>'
        : '<p class="lib-empty">Aucun jeu pour l\'instant</p>';
      row = content.querySelector('.lib-row');
      if (row) row.scrollLeft = x;
    }
    content.scrollTop = y;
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
      var app = M.appById(get.getAttribute('data-get'));
      if (M.isInstalled(app.id)) M.openApp(app, get); else install(app);
      return;
    }
    var un = e.target.closest('[data-uninstall]');
    if (un) {
      if (!confirmFirst(un)) uninstall(M.appById(un.getAttribute('data-uninstall')));
      return;
    }
    var del = e.target.closest('[data-delete-save]');
    if (del) {
      if (confirmFirst(del)) return;
      if (!bridge.deleteSave(window.maosKey, M.currentProfile().id, del.getAttribute('data-delete-save'))) {
        M.haptic(30);
        M.showToast('<span>Impossible de supprimer cette sauvegarde</span>');
        return;
      }
      M.sfx.back();
      M.haptic(15);
      render(true);
      return;
    }
    var c = e.target.closest('[data-detail]');
    if (c) {
      M.sfx.select();
      M.haptic(10);
      detailId = c.getAttribute('data-detail');
      render();
    }
  });

  M.openLibrary = function () {
    detailId = null;
    render();
    M.openPage(page);
  };
  M.isLibraryOpen = function () { return !page.hidden; };
  // From a game's page back to the list, from the list back home.
  M.libraryBack = function () {
    if (detailId) { detailId = null; M.sfx.back(); render(); return; }
    M.closePage(page);
  };
  M.setupBackButton('library-back', M.libraryBack);
})();
