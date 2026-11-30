// pad.js: maOS with a controller (docs/CONTROLLERS.md). The shell turns the
// controller's buttons into words (android Pads.java) and calls
// window.maosPad(word): up, down, left, right, ok, back, home, menu.
//
// The directions move a ring from one button to the nearest one that way,
// on whatever is on top (the home, a page, the lock screen); ok taps it,
// back is the Android back button, home goes back to the home, menu opens
// Paramètres. On the home and in the Bibliothèque the ring and the
// selection are one: moving onto a game selects it, ok plays it. A touch on
// the screen puts the ring away until the controller is used again.

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;
  var current = null;                  // the element with the ring
  var FOCUSABLE = 'button, [data-action], [data-select], input[type="range"], .row-button';

  // What is on top now: where the ring may go.
  function open(page) { return page.isOpen !== undefined ? page.isOpen : !page.hidden; }   // closing counts as closed
  function layer() {
    if (M.isUnlockPadOpen()) return $('profiles');   // the admin's code, over the lock screen
    if (!$('sleep').hidden) return $('sleep');
    if (M.isAppOpen()) return null;     // an app's own page: only back and home
    var pages = ['profiles', 'library', 'cast', 'settings'];   // the one opened last is on top
    for (var i = 0; i < pages.length; i++) { if (open($(pages[i]))) return $(pages[i]); }
    return $('home');
  }

  function visible(el) {
    if (el.disabled || el.closest('[hidden]')) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function candidates(root) {
    var els = Array.prototype.slice.call(root.querySelectorAll(FOCUSABLE));
    if (!$('toast').hidden) els = els.concat(Array.prototype.slice.call($('toast').querySelectorAll('button')));   // "Redémarrer"...
    return els.filter(function (el) {
      // A button inside a row that is itself a target: the row is enough.
      return visible(el) && !(el.parentNode.closest && el.parentNode.closest('.row-button, [data-select]'));
    });
  }
  // Where the ring starts on a layer: what is selected there, else the first.
  function start(root) {
    var all = candidates(root);
    var picked = root.querySelector('.tile.selected, .lib-card.selected, .menu-item.active, .profile-item.current');
    return picked && all.indexOf(picked) !== -1 ? picked : all[0] || null;
  }

  function ring(el) {
    if (current) current.classList.remove('pad-focus');
    current = el;
    if (!el) return;
    el.classList.add('pad-focus');
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    // On the shelves, being on a game is selecting it (its panel, its name);
    // in Paramètres, being on a section shows it.
    if (el.matches('.tile, .lib-card') && !el.classList.contains('selected')) el.click();
    if (el.matches('.menu-item') && !el.classList.contains('active')) el.click();
  }

  // The nearest element that way: first among those within 45° of the
  // direction (so "right" from the bottom row stays on the bottom row),
  // else anywhere that way; straight ahead counts more than aside.
  function nearest(from, dx, dy, all) {
    var a = from.getBoundingClientRect();
    var ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    function pick(cone) {
      var best = null, bestScore = Infinity;
      all.forEach(function (el) {
        if (el === from) return;
        var b = el.getBoundingClientRect();
        var bx = b.left + b.width / 2, by = b.top + b.height / 2;
        var ahead = dx ? (bx - ax) * dx : (by - ay) * dy;
        var aside = dx ? Math.abs(by - ay) : Math.abs(bx - ax);
        if (ahead <= 1 || (cone && aside > ahead)) return;
        var score = ahead + aside * 2;
        if (score < bestScore) { bestScore = score; best = el; }
      });
      return best;
    }
    return pick(true) || pick(false);
  }

  function move(dx, dy) {
    var root = layer();
    if (!root) return;
    if (!current || !root.contains(current) || !visible(current)) { ring(start(root)); return; }
    // A slider: left and right change its value.
    if (dx && current.matches('input[type="range"]')) {
      var step = Number(current.step) || 1;
      current.value = Math.max(Number(current.min), Math.min(Number(current.max), Number(current.value) + dx * step * 5));
      current.dispatchEvent(new Event('input', { bubbles: true }));
      current.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    var next = nearest(current, dx, dy, candidates(root));
    if (next) { ring(next); M.sfx.select(); }
  }

  // After something opens or closes, the ring finds its place on the new layer.
  function settleSoon() {
    setTimeout(function () {
      var root = layer();
      if (document.body.classList.contains('pad-mode') && root && (!current || !root.contains(current) || !visible(current))) ring(start(root));
    }, 420);
  }

  function goHome() {
    for (var i = 0; i < 6 && layer() !== $('home') && !(layer() === $('sleep')); i++) window.maosBack();
  }

  window.maosPad = function (word) {
    document.body.classList.add('pad-mode');
    var root = layer();
    switch (word) {
      case 'up': move(0, -1); break;
      case 'down': move(0, 1); break;
      case 'left': move(-1, 0); break;
      case 'right': move(1, 0); break;
      case 'ok':
        if (root === $('sleep')) { $('sleep').click(); break; }   // a tap on the lock screen
        if (!root) break;
        if (!current || !root.contains(current) || !visible(current)) { ring(start(root)); break; }
        current.click();
        settleSoon();
        break;
      case 'back': window.maosBack(); settleSoon(); break;
      case 'home': goHome(); settleSoon(); break;
      case 'menu': if (root === $('home')) { M.openSettings(); settleSoon(); } break;
    }
  };

  // A finger on the screen: the ring goes away until the controller is used again.
  document.addEventListener('pointerdown', function () {
    document.body.classList.remove('pad-mode');
    if (current) current.classList.remove('pad-focus');
    current = null;
  }, true);
})();
