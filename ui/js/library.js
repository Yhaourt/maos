// library.js: the Library page, every installed app as a tile with its name.
// "Gérer" switches to a mode where tapping an app uninstalls it.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;

  var page = $('library');
  var content = $('library-content');
  var managing = false;

  function render() {
    var apps = M.installedApps();
    if (!apps.length) {
      managing = false;
      content.innerHTML = '<div class="empty-state"><strong>Aucune application</strong>' +
        'Installe des applications depuis la Boutique.' +
        '<button class="pill-btn" data-action="store">Ouvrir la Boutique</button></div>';
      return;
    }
    content.innerHTML =
      '<div class="section-head">' +
        '<h2 class="section-title">' + apps.length + (apps.length > 1 ? ' applications' : ' application') + '</h2>' +
        '<button class="pill-btn" data-action="manage">' + (managing ? 'Terminé' : 'Gérer') + '</button>' +
      '</div>' +
      '<div class="library-grid' + (managing ? ' managing' : '') + '">' + apps.map(function (a) {
        var removable = managing && !a.system;
        return '<button class="library-item' + (managing && a.system ? ' locked' : '') + '" data-app="' + a.id + '"' +
          (removable ? ' aria-label="Désinstaller ' + M.esc(a.name) + '"' : '') + '>' +
          M.appIcon(a) + (removable ? '<span class="remove-badge" aria-hidden="true"></span>' : '') +
          '<span class="library-name">' + M.esc(a.name) + '</span></button>';
      }).join('') + '</div>';
  }

  content.addEventListener('click', function (e) {
    var item = e.target.closest('[data-app]');
    if (item) {
      var app = M.appById(item.getAttribute('data-app'));
      if (!managing) M.openApp(app, item.querySelector('.app-icon'));
      else if (app.system) M.showToast('<span><b>' + M.esc(app.name) + '</b> fait partie de maOS</span>');
      else { M.uninstallApp(app); render(); }
      return;
    }
    var action = e.target.closest('[data-action]');
    if (!action) return;
    if (action.getAttribute('data-action') === 'manage') {
      managing = !managing;
      M.sfx.select();
      M.haptic(10);
      render();
    } else if (action.getAttribute('data-action') === 'store') {
      M.openStore();
    }
  });

  M.openLibrary = function () {
    managing = false;
    render();
    M.openPage(page);
  };
  M.isLibraryOpen = function () { return !page.hidden; };
  M.closeLibrary = function () { M.closePage(page); };
  M.setupBackButton('library-back', M.closeLibrary);
})();
