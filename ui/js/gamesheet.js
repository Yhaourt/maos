// gamesheet.js: in the home's manage mode ("Gérer"), a tap on a game opens
// this sheet: the game's saves for the profile playing now (each can be
// deleted), and "Désinstaller" at the bottom. Other apps uninstall directly.
//
// Saves are RetroArch's files in /sdcard/maOS/saves/<profile>/ (see android
// Games.java, shell 0.4.17+): "<rom>.srm" (the game's own save) and
// "<rom>.state<n>" (quick saves, by slot; ".state.auto" = automatic).

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var bridge = M.bridge;

  var sheet = $('sheet');
  var card = $('sheet-card');
  var app = null;                      // the game shown

  var SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  function romBase(rom) { return rom.replace(/\.[^.]+$/, '').toLowerCase(); }

  // This game's saves for the current profile: its own save first, then quick saves by slot (auto last).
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

  function label(s) {
    return s.kind === 'save' ? 'Sauvegarde du jeu' : 'Sauvegarde rapide ' + (s.slot < 0 ? 'auto' : 'n° ' + s.slot);
  }
  function when(t) {
    var d = new Date(t);
    var now = new Date();
    var hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return 'Aujourd\'hui ' + hm;
    var y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Hier ' + hm;
    return d.getDate() + ' ' + SHORT_MONTHS[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + hm;
  }
  function size(bytes) {
    if (bytes < 1024) return bytes + ' o';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' Ko';
    return (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' Mo';
  }

  function render() {
    var saves = savesOf(app);
    card.innerHTML =
      '<div class="sheet-head">' + M.appIcon(app, 'tiny') + '<span>' + M.esc(app.name) + '</span></div>' +
      '<h2 class="section-title">Sauvegardes de ' + M.esc(M.currentProfile().name) + '</h2>' +
      '<div class="sheet-list">' +
        (saves === null
          ? '<div class="row"><span class="row-value">Sur la console uniquement</span></div>'
          : saves.length
            ? saves.map(function (s) {
                return '<div class="row"><span class="save-info">' + label(s) +
                    '<small>' + when(s.time) + ' · ' + size(s.size || 0) + '</small></span>' +
                  '<button class="pill-btn row-btn" data-action="delete" data-path="' + M.esc(s.path) + '">Supprimer</button></div>';
              }).join('')
            : '<div class="row"><span class="row-value">Aucune sauvegarde</span></div>') +
      '</div>' +
      '<button class="pill-btn sheet-uninstall" data-action="uninstall">Désinstaller le jeu</button>';
  }

  card.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.getAttribute('data-action') === 'uninstall') {
      var a = app;
      M.closeGameSheet(true);
      M.uninstallApp(a);               // redraws the shelf
      return;
    }
    // Delete one save, after a confirmation (a second tap on the same button).
    if (!btn.classList.contains('confirm')) {
      M.sfx.select();
      M.haptic(10);
      btn.classList.add('confirm');
      btn.textContent = 'Confirmer';
      return;
    }
    if (!bridge.deleteSave(window.maosKey, M.currentProfile().id, btn.getAttribute('data-path'))) {
      M.haptic(30);
      M.showToast('<span>Impossible de supprimer cette sauvegarde</span>');
      return;
    }
    M.sfx.back();
    M.haptic(15);
    render();
  });
  // A tap outside the card closes the sheet.
  sheet.addEventListener('click', function (e) { if (e.target === sheet) M.closeGameSheet(); });

  M.openGameSheet = function (game) {
    app = game;
    render();
    sheet.hidden = false;
    sheet.classList.remove('closing');
    M.sfx.open();
    M.haptic(10);
  };
  M.isGameSheetOpen = function () { return !sheet.hidden; };
  M.closeGameSheet = function (silent) {
    if (sheet.hidden) return;
    if (!silent) M.sfx.back();
    sheet.classList.add('closing');
    setTimeout(function () { sheet.hidden = true; sheet.classList.remove('closing'); }, 220);
  };
})();
