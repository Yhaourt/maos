// store.js: the Store page. The catalog as cards, then one page per app.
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
  }

  // -------------------------------------------------- Install / uninstall ----

  function install(app) {
    if (M.isInstalled(app.id) || installing[app.id] != null) return;
    M.sfx.select();
    M.haptic(10);
    var start = Date.now();
    var duration = 2600 + Math.random() * 1200;
    installing[app.id] = 0;
    refresh(app);
    (function step() {
      var t = Math.min(1, (Date.now() - start) / duration);
      installing[app.id] = Math.round(100 * (1 - Math.pow(1 - t, 2.2)));   // fast, then slows down
      refresh(app);
      if (t < 1) { setTimeout(step, 50); return; }
      delete installing[app.id];
      M.setInstalled(app.id, true);
      M.renderShelf();
      refresh(app);
      M.sfx.installed();
      M.haptic(25);
      M.showToast('<span><b>' + M.esc(app.name) + '</b> est installé</span>');
    })();
  }

  function uninstall(app) {
    M.uninstallApp(app);
    refresh(app);
  }

  // ----------------------------------------------------------- Rendering ----

  function card(app) {
    return '<div class="store-card" data-detail="' + app.id + '">' + M.appIcon(app) +
      '<span class="store-card-text">' +
        '<small>' + M.esc(app.category || 'Application') + '</small>' +
        '<strong>' + M.esc(app.name) + '</strong>' +
        (app.description ? '<span>' + M.esc(app.description) + '</span>' : '') +
      '</span>' +
      getButton(app) + '</div>';
  }

  function detail(app) {
    var category = M.esc(app.category || 'Application');
    return '<div class="store-detail">' + M.appIcon(app, 'big') +
      '<div class="detail-info">' +
        '<small class="detail-cat">' + category + '</small>' +
        '<h2 class="detail-name">' + M.esc(app.name) + '</h2>' +
        '<p class="detail-desc">' + M.esc(app.description) + '</p>' +
        '<div class="detail-meta">' +
          '<span>Taille<b>' + M.esc(app.size || '—') + '</b></span>' +
          '<span>Catégorie<b>' + category + '</b></span>' +
        '</div>' +
        '<div class="detail-actions">' + getButton(app, 'wide') +
          '<button class="pill-btn" data-uninstall="' + app.id + '"' + (M.isInstalled(app.id) ? '' : ' hidden') + '>Désinstaller</button>' +
        '</div>' +
      '</div></div>';
  }

  function render() {
    var app = detailId && M.appById(detailId);
    if (app) {
      content.innerHTML = detail(app);
    } else {
      detailId = null;
      content.innerHTML = '<h2 class="section-title">Toutes les applications</h2>' +
        '<div class="store-grid">' + M.CATALOG.filter(function (a) { return !a.system; }).map(card).join('') + '</div>';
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

  // Opened from the shelf or the Library: the Library steps aside at once.
  M.openStore = function () {
    var library = $('library');
    if (!library.hidden) { clearTimeout(library.closeTimer); library.hidden = true; }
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
