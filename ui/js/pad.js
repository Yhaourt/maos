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
    var pages = ['profiles', 'saves', 'library', 'cast', 'settings'];   // the one opened last is on top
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
      // A page's Retour is the right button's job (Circle, B): never ringed.
      return visible(el) && !el.classList.contains('back-btn') &&
        !(el.parentNode.closest && el.parentNode.closest('.row-button, [data-select]'));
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

  // Columns of a screen: the ring goes up and down inside one, left and
  // right from one to the next (Paramètres: menu | section; Bibliothèque:
  // covers | game panel). On the home they are stacked (top bar, tiles,
  // bottom row), so up and down go from one to the other.
  var ZONES = '.page-menu, .page-content, .lib-list, .lib-panel, .page-scroll, .topbar, .tiles, .home-foot, .toast';
  function zoneOf(el, root) { return el.closest(ZONES) || root; }
  function overlap(a1, a2, b1, b2) { return Math.min(a2, b2) - Math.max(a1, b1) > 1; }

  // The next element that way: the nearest row (or column) first, then the
  // closest one in it; never into a column beside this one by up or down.
  function nearest(from, dx, dy, all, root) {
    var a = from.getBoundingClientRect();
    var ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    var zone = zoneOf(from, root);
    var z = zone.getBoundingClientRect();
    var ways = all.map(function (el) {
      var b = el.getBoundingClientRect();
      var bx = b.left + b.width / 2, by = b.top + b.height / 2;
      return { el: el, b: b,
        ahead: dx ? (bx - ax) * dx : (by - ay) * dy,
        aside: dx ? Math.abs(by - ay) : Math.abs(bx - ax),
        zone: zoneOf(el, root) };
    }).filter(function (w) {
      if (w.el === from || w.ahead <= 1) return false;
      if (dx || w.zone === zone) return true;
      // Up or down into another column only if it is above or below this one.
      return overlap(z.left, z.right, w.b.left, w.b.right);
    });
    if (!ways.length) return null;
    if (dy) {
      // Down: the next row, wherever its buttons sit in it; then the closest.
      var row = Math.min.apply(null, ways.map(function (w) { return w.ahead; }));
      var near = ways.filter(function (w) { return w.ahead <= row + Math.max(8, a.height / 2); });
      near.sort(function (p, q) { return p.aside - q.aside; });
      return near[0].el;
    }
    // Left / right: the same row first (in this column, else the next one),
    // else the nearest that way.
    var sameRow = ways.filter(function (w) { return overlap(a.top, a.bottom, w.b.top, w.b.bottom); });
    var pool = sameRow.filter(function (w) { return w.zone === zone; });
    if (!pool.length) pool = sameRow;
    if (!pool.length) pool = ways;
    pool.sort(function (p, q) { return (p.ahead + p.aside * 2) - (q.ahead + q.aside * 2); });
    return pool[0].el;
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
    var next = nearest(current, dx, dy, candidates(root), root);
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
