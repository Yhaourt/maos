// home.js: the home shelf (installed apps; installing, uninstalling and
// saves are in the Bibliothèque) and the full-screen app view.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;

  // -------------------------------------------------------------- Shelf ----

  var tilesEl = $('tiles');
  var titleEl = $('shelf-title');
  var nowEl = $('now');                // bottom left: play mark + the selected app's name
  var selected = null;

  M.renderShelf = function (fromStart) {
    var apps = M.installedApps();
    var scroll = fromStart ? 0 : tilesEl.scrollLeft;   // a redraw (uninstall, profile) keeps the place
    tilesEl.innerHTML = '';
    selected = null;
    apps.forEach(function (app, i) {
      var tile = document.createElement('button');
      tile.className = 'tile';
      tile.setAttribute('role', 'option');
      tile.dataset.id = app.id;         // found again after a redraw (an app closing back into it)
      tile.setAttribute('aria-label', app.name);
      tile.style.background = M.gradient(app);
      tile.innerHTML = '<span class="tile-icon">' + app.icon + '</span>' + M.appArt(app);
      tile.addEventListener('click', function () {
        if (selected === tile) M.openApp(app, tile); else select(tile, app.name);
      });
      tilesEl.appendChild(tile);
      if (i === 0) select(tile, app.name, true);
    });
    // Empty slots: room for MAOS_EMPTY_SLOTS more apps, and always enough
    // columns to reach the right edge of the screen (two rows, full columns).
    var probe = tilesEl.firstChild ? tilesEl.firstChild.getBoundingClientRect().width : 0;
    var gap = parseFloat(getComputedStyle(tilesEl).columnGap) || 0;
    var screenCols = probe ? Math.ceil(window.innerWidth / (probe + gap)) : 5;
    var cells = Math.max(apps.length + (window.MAOS_EMPTY_SLOTS || 0), 2 * screenCols);
    if (cells % 2) cells++;
    for (var k = apps.length; k < cells; k++) {
      var empty = document.createElement('div');
      empty.className = 'tile empty';
      empty.setAttribute('aria-hidden', 'true');
      tilesEl.appendChild(empty);
    }
    var end = document.createElement('div');
    end.className = 'tiles-end';
    tilesEl.appendChild(end);
    tilesEl.scrollLeft = scroll;
  };

  function select(tile, name, silent) {
    if (selected) selected.classList.remove('selected');
    selected = tile;
    tile.classList.add('selected');
    nowEl.style.opacity = 0;
    setTimeout(function () { titleEl.textContent = name; nowEl.style.opacity = 1; }, 120);
    if (!silent) { M.sfx.select(); M.haptic(10); }
  }
  // The play mark opens the selected app, like a second tap on its tile.
  $('now-play').addEventListener('click', function () {
    if (selected) selected.click();
  });

  // ------------------------------------------------------------ App view ----
  // Opens above everything, growing from the element that was tapped.

  var appView = $('app-view');
  var appFrame = $('app-frame');
  var placeholder = $('app-placeholder');

  M.openApp = function (app, fromEl) {
    M.origin = fromEl;                  // its page or view grows from this tile (M.morph)
    if (app.open === 'library') { M.haptic(18); M.openLibrary(); return; }
    if (app.open === 'cast') { M.haptic(18); M.openCast(); return; }
    if (app.open === 'game') { launchGame(app); return; }
    if (app.open === 'url' && M.needsWifi()) return;   // web apps (Elon) need Wi-Fi
    var r = fromEl.getBoundingClientRect();
    appView.style.setProperty('--ox', (r.left + r.width / 2) + 'px');
    appView.style.setProperty('--oy', (r.top + r.height / 2) + 'px');
    if (app.open === 'url' && app.url) {
      placeholder.hidden = true;
      appFrame.hidden = false;
      appFrame.src = app.url;
    } else {
      appFrame.hidden = true;
      placeholder.hidden = false;
      placeholder.innerHTML = '<strong>' + M.esc(app.name) + '</strong>Bientôt disponible';
    }
    clearTimeout(closeTimer);           // reopened while closing: keep it open
    openedApp = app;
    setAppOpen(true);
    showPill();
    appView.classList.remove('closing', 'morphing');   // its own entrance plays unless it morphs
    appOpen = true;                     // decided now; the animation catches up (see M.openPage)
    appOrigin = M.origin;
    M.origin = null;
    M.morph(appOrigin, appView, settleApp);
    M.markPlayed(app.id);
    setTimeout(function () { M.renderShelf(true); }, 600);   // reordered behind the open app
    M.sfx.open();
    M.haptic(18);
  };
  var appOrigin = null;
  var appOpen = false;
  function settleApp() {
    appView.hidden = !appOpen;
    if (!appOpen) appFrame.src = 'about:blank';
  }

  // Retro games run in the shell's own game screen (android GameActivity);
  // quitting the game comes back here.
  var GAME_ERRORS = {
    'no-rom': 'Ce jeu ne peut pas être lancé',
    'denied': 'maOS doit redémarrer pour lancer ce jeu',
  };
  function launchGame(app) {
    var b = M.bridge;
    if (!b || !b.launchGame) {
      M.showToast('<span>Les jeux se lancent sur la <b>console</b></span>');
      return;
    }
    // Saves per profile; the game's name for the pause menu (shell 0.4.47+).
    var res = b.playGame
      ? b.playGame(window.maosKey, app.game.core, app.game.rom, M.currentProfile().id, app.name)
      : b.launchGame(window.maosKey, app.game.core, app.game.rom, M.currentProfile().id);
    if (res === 'ok') { M.sfx.open(); M.haptic(18); M.markPlayed(app.id); setTimeout(function () { M.renderShelf(true); }, 600); return; }   // reordered behind the game
    M.haptic(30);
    M.showToast('<span>' + (GAME_ERRORS[res] || 'Impossible de lancer <b>' + M.esc(app.name) + '</b>') + '</span>');
  }

  var openedApp = null;
  var closeTimer = null;
  // The shell is told: while an app is open, no update restarts maOS (shell 0.4.63+).
  function setAppOpen(open) {
    var b = M.bridge;
    if (b && b.setAppOpen) b.setAppOpen(window.maosKey, open);
    if (!open) { var later = afterApp; afterApp = []; later.forEach(function (f) { f(); }); }
  }
  // What waits for the app to close (a notice: nothing over an app in use).
  var afterApp = [];
  M.afterApp = function (f) { if (appOpen) afterApp.push(f); else f(); };

  // The Accueil button: shown with its word when the app opens, then folded
  // into a small round button in the bottom left corner; one tap goes home.
  var pill = $('home-pill');
  var pillTimer = null;
  function showPill() {
    pill.classList.remove('folded');
    clearTimeout(pillTimer);
    pillTimer = setTimeout(function () { pill.classList.add('folded'); }, 3000);
  }
  M.isAppOpen = function () { return appOpen; };
  M.currentApp = function () { return M.isAppOpen() ? openedApp : null; };
  M.closeApp = function () {
    if (!appOpen) return;
    appOpen = false;
    clearTimeout(pillTimer);
    setAppOpen(false);
    M.sfx.back();
    if (appView.hidden) { settleApp(); return; }   // still opening: it stays closed
    // Back into its tile (re-rendered meanwhile: find it again by its app).
    var tile = openedApp && document.querySelector('.tile[data-id="' + CSS.escape(openedApp.id) + '"]');
    if (tile && M.morph(appView, tile, settleApp)) return;
    appView.classList.remove('morphing');
    appView.classList.add('closing');
    closeTimer = setTimeout(settleApp, 320);
  };
  pill.addEventListener('click', M.closeApp);

  // An app may close itself (its own "Quitter"): parent.postMessage({ maos: 'close' }, '*').
  window.addEventListener('message', function (e) {
    if (appOpen && e.source === appFrame.contentWindow && e.data && e.data.maos === 'close') M.closeApp();
  });
})();
