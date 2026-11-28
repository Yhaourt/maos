// library.js: the Library page, every installed app as a tile with its name.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;

  var page = $('library');
  var content = $('library-content');

  function render() {
    var apps = M.installedApps();
    if (!apps.length) {
      content.innerHTML = '<div class="empty-state"><strong>Aucune application</strong>' +
        'Installe des applications depuis le Store.' +
        '<button class="pill-btn" data-action="store">Ouvrir le Store</button></div>';
      return;
    }
    content.innerHTML = '<h2 class="section-title">' + apps.length +
      (apps.length > 1 ? ' applications' : ' application') + '</h2>' +
      '<div class="library-grid">' + apps.map(function (a) {
        return '<button class="library-item" data-open="' + a.id + '">' + M.appIcon(a) +
          '<span>' + M.esc(a.name) + '</span></button>';
      }).join('') + '</div>';
  }

  content.addEventListener('click', function (e) {
    var item = e.target.closest('[data-open]');
    if (item) { M.openApp(M.appById(item.getAttribute('data-open')), item.querySelector('.app-icon')); return; }
    if (e.target.closest('[data-action="store"]')) {
      M.closePage(page, true);
      M.openStore();
    }
  });

  M.openLibrary = function () {
    render();
    M.openPage(page);
  };
  M.isLibraryOpen = function () { return !page.hidden; };
  M.closeLibrary = function () { M.closePage(page); };
  M.setupBackButton('library-back', M.closeLibrary);
})();
