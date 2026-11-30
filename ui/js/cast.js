// cast.js: the Diffusion app (a system app, like the Bibliothèque): the
// console's screen on a TV (Miracast, "Screen Share" on LG TVs).
//
// On the rooted console the shell scans for TVs and connects one itself
// (shell 0.4.14+, CastHelper): the page lists the TVs found, a tap connects.
// Otherwise it opens Android's own mirroring list.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var bridge = M.bridge;

  var page = $('cast');
  var content = $('cast-content');

  var scanning = false;
  var tvs = null;                      // last scan: [{name, address, remembered}], null before
  var connecting = null;               // address being connected, until its image is on the TV
  var connectTimer = null;

  function direct() { return !!(bridge && bridge.castScan) && M.isRooted(); }
  function current() { return bridge && bridge.getCastDisplay ? bridge.getCastDisplay() : ''; }

  function render() {
    var html = '<h2 class="section-title">Télévision</h2>';
    var on = current();
    if (on) {
      html += '<div class="row"><span>Diffusion en cours</span><span class="row-value">' + M.esc(on) + '</span></div>' +
        '<div class="row row-button" data-action="stop"><span>Diffusion</span><span class="row-value">Arrêter</span></div>';
    } else if (!bridge || !bridge.openCast) {
      html += '<div class="row"><span>Diffusion</span><span class="row-value">Sur la console uniquement</span></div>';
    } else if (!direct()) {
      html += '<div class="row row-button" data-action="android"><span>Choisir une télévision</span><span class="row-value">Ouvrir</span></div>';
    } else if (scanning) {
      html += '<div class="row"><span class="row-value">Recherche des télévisions…</span></div>';
    } else if (tvs && tvs.length) {
      html += tvs.map(function (tv) {
        return '<div class="row row-button" data-action="connect" data-address="' + M.esc(tv.address) + '">' +
          '<span class="wifi-name">' + M.esc(tv.name) + '</span>' +
          '<span class="row-value">' + (connecting === tv.address ? 'Connexion…' : tv.remembered ? 'Déjà utilisée' : 'Diffuser') + '</span></div>';
      }).join('') +
        '<div class="row"><span>Autres télévisions</span><button class="pill-btn row-btn" data-action="scan">Rechercher</button></div>';
    } else {
      // An action is a button, not a grey value (design rules: docs/DECISIONS.md, "Design pass").
      html += '<div class="row"><span>Aucune télévision trouvée</span><button class="pill-btn row-btn" data-action="scan">Recommencer</button></div>';
    }
    content.innerHTML = html;
  }

  function scan() {
    if (scanning || !bridge.castScan(window.maosKey)) return;
    scanning = true;
    render();
  }

  var ACTIONS = {
    scan: function () { M.sfx.select(); scan(); },
    connect: function (row) {
      if (connecting) return;
      var address = row.getAttribute('data-address');
      if (!bridge.castConnect(window.maosKey, address)) return;
      connecting = address;
      M.sfx.select();
      M.haptic(10);
      render();
    },
    stop: function () {
      if (!bridge.stopCast(window.maosKey)) return;
      M.sfx.back();
      M.haptic(10);
      M.showToast('<span>Diffusion <b>arrêtée</b></span>');   // the page updates on the shell's event
    },
    android: function () {
      M.sfx.select();
      bridge.openCast(window.maosKey);
    },
  };
  content.addEventListener('click', function (e) {
    var row = e.target.closest('[data-action]');
    if (row) ACTIONS[row.getAttribute('data-action')](row);
  });

  // Answers of the root helper (see the shell's castScan / castConnect).
  window.maosRootEvent = function (type, text) {
    if (type === 'cast-scan') {
      scanning = false;
      try { tvs = JSON.parse(text); } catch (e) { tvs = []; }
    } else if (type === 'cast-connect') {
      // "connected" only means the TV accepted: "Connexion…" stays until its
      // image is up (the shell's display event, below), 40 s at most.
      if (text.indexOf('connected') === 0) {
        clearTimeout(connectTimer);
        connectTimer = setTimeout(function () {
          if (!connecting) return;
          connecting = null;
          M.showToast('<span>La télévision n\'affiche pas la console</span>');
          if (!page.hidden) render();
        }, 40000);
        return;
      }
      connecting = null;
      if (text === 'none') M.showToast('<span>La télévision ne répond plus</span>');
      else M.showToast('<span>Impossible de se connecter</span>');
    } else {
      return;
    }
    if (!page.hidden) render();
  };

  // A TV joined or left (shell event), or Android's list failed to open.
  window.maosCastEvent = function (type) {
    if (type === 'error') { M.showToast('<span>La diffusion n\'est pas disponible</span>'); return; }
    var name = current();
    if (name) {
      connecting = null;               // the image is on the TV now
      clearTimeout(connectTimer);
      M.showToast('<span>Diffusion sur <b>' + M.esc(name) + '</b></span>');
    }
    if (!page.hidden) render();
  };

  M.openCast = function () {
    connecting = null;
    render();
    M.openPage(page);
    if (!current() && direct()) scan();   // the list fills itself
  };
  M.isCastOpen = function () { return !page.hidden; };
  M.closeCast = function () { M.closePage(page); };
  M.setupBackButton('cast-back', M.closeCast);
})();
