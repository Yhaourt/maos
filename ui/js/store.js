// store.js: the Boutique page. The catalog as a row of cards, then one page
// per app.
// "Installing" plays a short progress animation and puts the app on the
// shelf; nothing is downloaded, the app already ships with maOS.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;

  var page = $('store');
  var content = $('store-content');
  var detailId = null;                 // id of the app shown, or null for the list
  var installing = {};                 // app id -> progress 0..100

  // ------------------------------------------------- Install/open button ----
  // Several buttons can show the same app (card and app page): each carries
  // data-get="<id>" and is refreshed from the app's state.

  function buttonState(app) {
    return installing[app.id] != null ? 'busy' : M.isInstalled(app.id) ? 'open' : '';
  }
  function buttonInner(app) {
    var p = installing[app.id];
    if (p != null) {
      return '<span class="get-fill" style="width:' + p + '%"></span><span class="get-label">' + p + ' %</span>';
    }
    return '<span class="get-label">' + (M.isInstalled(app.id) ? 'Ouvrir' : 'Installer') + '</span>';
  }
  function getButton(app, extraClass) {
    return '<button class="get-btn ' + buttonState(app) + ' ' + (extraClass || '') + '" data-get="' + app.id + '">' +
      buttonInner(app) + '</button>';
  }
  function refresh(app) {
    var state = buttonState(app);
    var btns = page.querySelectorAll('[data-get="' + app.id + '"]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('busy', state === 'busy');
      btns[i].classList.toggle('open', state === 'open');
      btns[i].innerHTML = buttonInner(app);
    }
    var un = page.querySelector('[data-uninstall="' + app.id + '"]');
    if (un) un.hidden = !M.isInstalled(app.id);
    var state = page.querySelector('[data-state="' + app.id + '"]');
    if (state) state.textContent = M.isInstalled(app.id) ? 'Installé' : 'Disponible';
  }
  // During the install, only the fill and the percentage change (no rebuild).
  function progress(app) {
    var p = installing[app.id];
    var btns = page.querySelectorAll('[data-get="' + app.id + '"]');
    for (var i = 0; i < btns.length; i++) {
      var fill = btns[i].querySelector('.get-fill');
      if (!fill) { refresh(app); return; }   // a button drawn since (page changed)
      fill.style.width = p + '%';
      btns[i].querySelector('.get-label').textContent = p + ' %';
    }
  }

  // -------------------------------------------------- Install / uninstall ----

  // Apps that ship with maOS: a short progress animation, then the shelf.
  // Free games with `download` (shell 0.4.21+): the console really downloads
  // them; the button shows the real progress (maosDownloadEvent below).
  function install(app) {
    if (M.isInstalled(app.id) || installing[app.id] != null) return;
    M.sfx.select();
    M.haptic(10);
    if (app.download) {
      var b = M.bridge;
      if (!b || !b.downloadGame) { M.showToast('<span>Les jeux se téléchargent sur la <b>console</b></span>'); return; }
      if (!b.downloadGame(window.maosKey, app.id, app.download.url, app.game.rom, app.download.sha256 || '')) {
        M.showToast('<span>Impossible de télécharger <b>' + M.esc(app.name) + '</b></span>');
        return;
      }
      installing[app.id] = 0;
      refresh(app);
      return;
    }
    var start = Date.now();
    var duration = 2600 + Math.random() * 1200;
    installing[app.id] = 0;
    refresh(app);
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
    refresh(app);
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
      refresh(app);
      M.haptic(30);
      M.showToast('<span>Échec du téléchargement de <b>' + M.esc(app.name) + '</b></span>');
    }
  };

  function uninstall(app) {
    M.uninstallApp(app);
    refresh(app);
  }

  // ----------------------------------------------------------- Rendering ----

  // Every app the same way: a banner in its colours, its box art fading in
  // on the right (else its icon), its name and button on the left (the
  // category is the title above its group).
  function card(app) {
    return '<div class="store-card" data-detail="' + app.id + '" style="background:' + M.gradient(app) + '">' +
      '<div class="card-art">' + (M.appArt(app) || '<span class="tile-icon">' + app.icon + '</span>') + '</div>' +
      '<div class="card-text">' +
        '<strong>' + M.esc(app.name) + '</strong>' +
        getButton(app, 'light') +
      '</div></div>';
  }

  function detail(app) {
    return '<div class="store-detail">' + M.appIcon(app, 'big') +
      '<div class="detail-info">' +
        '<small class="detail-cat">' + M.esc(app.category || 'Application') + '</small>' +
        '<h2 class="detail-name">' + M.esc(app.name) + '</h2>' +
        '<div class="detail-meta">' +
          '<span>Taille<b>' + M.esc(app.size || '—') + '</b></span>' +
          '<span>État<b data-state="' + app.id + '">' + (M.isInstalled(app.id) ? 'Installé' : 'Disponible') + '</b></span>' +
          // Free games: their author and licence (the licence asks to credit them).
          (app.author ? '<span>Auteur<b>' + M.esc(app.author) + '</b></span>' : '') +
          (app.license ? '<span>Licence<b>' + M.esc(app.license) + '</b></span>' : '') +
          (app.source ? '<span>Code source<b>' + M.esc(app.source) + '</b></span>' : '') +
        '</div>' +
        '<div class="detail-actions">' + getButton(app, 'wide') +
          '<button class="pill-btn" data-uninstall="' + app.id + '"' + (M.isInstalled(app.id) ? '' : ' hidden') + '>Désinstaller</button>' +
        '</div>' +
      '</div></div>';
  }

  function render() {
    var app = detailId && M.appById(detailId);
    content.classList.toggle('store-list', !app);
    if (app) {
      content.innerHTML = detail(app);
    } else {
      detailId = null;
      var apps = M.CATALOG.filter(function (a) { return !a.system && !a.library; });   // library games are already on the console
      // One shelf that scrolls sideways: every category side by side
      // (Application, NES, Game Boy...), in catalog order, under its name.
      var groups = [];
      apps.forEach(function (a) {
        var name = a.category || 'Applications';
        var g = groups.filter(function (x) { return x.name === name; })[0];
        if (!g) groups.push(g = { name: name, apps: [] });
        g.apps.push(a);
      });
      content.innerHTML = '<div class="store-row">' + groups.map(function (g) {
        return '<section class="store-group"><h2 class="section-title">' + M.esc(g.name) + '</h2>' +
          '<div class="store-group-apps">' + g.apps.map(card).join('') + '</div></section>';
      }).join('') + '</div>';
    }
    content.scrollTop = 0;
  }

  // ---------------------------------------------------------------- Taps ----

  content.addEventListener('click', function (e) {
    var get = e.target.closest('[data-get]');
    if (get) {
      var app = M.appById(get.getAttribute('data-get'));
      if (M.isInstalled(app.id)) M.openApp(app, get); else install(app);
      return;
    }
    var un = e.target.closest('[data-uninstall]');
    if (un) { uninstall(M.appById(un.getAttribute('data-uninstall'))); return; }
    var c = e.target.closest('[data-detail]');
    if (c) {
      M.sfx.select();
      M.haptic(10);
      detailId = c.getAttribute('data-detail');
      render();
    }
  });

  M.openStore = function () {
    if (M.needsWifi()) return;          // the Boutique needs Wi-Fi
    detailId = null;
    render();
    M.openPage(page);
  };
  M.isStoreOpen = function () { return !page.hidden; };
  // From an app page back to the list, from the list back home.
  M.storeBack = function () {
    if (detailId) { detailId = null; M.sfx.back(); render(); return; }
    M.closePage(page);
  };
  M.setupBackButton('store-back', M.storeBack);
})();
