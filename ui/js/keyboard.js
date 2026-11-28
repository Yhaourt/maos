// keyboard.js: maOS's own on-screen keyboard (AZERTY), so the Android one
// never opens. Every maOS text field carries inputmode="none": it still gets
// the focus and the caret, and this keyboard slides up while it has them.
//
// Keys keep the focus in the field (they never take it), type at the caret,
// and "OK" acts like Enter (the field's own keydown handler runs).

(function () {
  'use strict';

  var M = window.maos;

  var LAYOUTS = {
    letters: [
      ['a', 'z', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm'],
      ['shift', 'w', 'x', 'c', 'v', 'b', 'n', '\'', '-', 'del'],
      ['numbers', 'accents', 'space', '.', 'ok'],
    ],
    numbers: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['@', '#', '€', '&', '_', '(', ')', '/', ':', ';'],
      ['+', '=', '*', '%', '!', '?', ',', '"', '$', 'del'],
      ['letters', 'accents', 'space', '.', 'ok'],
    ],
    accents: [
      ['é', 'è', 'ê', 'ë', 'à', 'â', 'ä', 'ç', 'ù', 'û'],
      ['ô', 'ö', 'î', 'ï', 'ü', 'ÿ', 'œ', 'æ', 'ñ', 'ß'],
      ['shift', '<', '>', '[', ']', '{', '}', '~', '|', 'del'],
      ['letters', 'numbers', 'space', '.', 'ok'],
    ],
  };
  var LABELS = { numbers: '123', letters: 'ABC', accents: 'éà', space: 'espace', ok: 'OK' };
  var ICONS = {
    shift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 4l8 8h-4.5v7h-7v-7H4z"/></svg>',
    del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5h11v14H9l-6-7z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>',
  };

  var el = document.createElement('div');
  el.className = 'keyboard';
  el.id = 'keyboard';
  el.hidden = true;
  document.body.appendChild(el);

  var field = null;                    // the text field being typed in
  var layout = 'letters';
  var shift = false;

  function render() {
    el.innerHTML = LAYOUTS[layout].map(function (row) {
      return '<div class="kb-row">' + row.map(function (k) {
        var label = ICONS[k] || LABELS[k] || (shift ? k.toUpperCase() : k);
        var cls = 'kb-key' + (k.length > 1 ? ' kb-' + k : '') + (k === 'shift' && shift ? ' on' : '');
        return '<button class="' + cls + '" data-key="' + M.esc(k) + '">' + label + '</button>';
      }).join('') + '</div>';
    }).join('');
  }

  // Names start with a capital letter.
  function autoShift() {
    shift = !!field && field.getAttribute('data-kb') === 'name' && field.value.length === 0;
  }

  function open(input) {
    field = input;
    layout = 'letters';
    autoShift();
    render();
    if (el.hidden) {
      el.hidden = false;
      el.classList.remove('closing');
      document.body.classList.add('kb-open');
    }
  }

  function close() {
    if (el.hidden) return;
    field = null;
    document.body.classList.remove('kb-open');
    el.classList.add('closing');
    setTimeout(function () { if (!field) el.hidden = true; }, 220);
  }

  function changed() {
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function type(text) {
    var max = field.maxLength > 0 ? field.maxLength : Infinity;
    var start = field.selectionStart, end = field.selectionEnd;
    if (start === null) { start = end = field.value.length; }
    if (field.value.length - (end - start) + text.length > max) return;
    field.setRangeText(text, start, end, 'end');
    changed();
  }

  function erase() {
    var start = field.selectionStart, end = field.selectionEnd;
    if (start === null) { start = end = field.value.length; }
    if (start === end) {
      if (start === 0) return;
      start -= 1;
    }
    field.setRangeText('', start, end, 'end');
    changed();
  }

  function press(k) {
    if (!field) return;
    if (k === 'shift') { shift = !shift; render(); return; }
    if (k === 'letters' || k === 'numbers' || k === 'accents') { layout = k; render(); return; }
    if (k === 'del') { erase(); autoShift(); render(); return; }
    if (k === 'ok') {
      var f = field;
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      var next = document.activeElement;
      if (next && next !== f && next.classList.contains('text-field')) return;   // moved to another field
      if (next === f) f.blur();
      close();                                         // done typing
      return;
    }
    type(k === 'space' ? ' ' : shift ? k.toUpperCase() : k);
    if (shift) { shift = false; render(); }
  }

  // Keys must not take the focus away from the field.
  function keep(e) { e.preventDefault(); }
  el.addEventListener('mousedown', keep);
  el.addEventListener('touchstart', function (e) {
    var key = e.target.closest('[data-key]');
    e.preventDefault();
    if (!key) return;
    key.classList.add('down');
    setTimeout(function () { key.classList.remove('down'); }, 120);
    M.sfx.select();
    M.haptic(6);
    press(key.getAttribute('data-key'));
  }, { passive: false });
  // Mouse (preview on the PC): the same through click.
  el.addEventListener('click', function (e) {
    if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
    var key = e.target.closest('[data-key]');
    if (key) { M.sfx.select(); press(key.getAttribute('data-key')); }
  });

  // A maOS text field takes the focus: the keyboard comes up; it leaves: down.
  document.addEventListener('focusin', function (e) {
    if (e.target.classList && e.target.classList.contains('text-field')) open(e.target);
  });
  // A tap on the field too (focus events can be skipped when the window itself
  // is not focused).
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains('text-field') && t !== field) open(t);
  });
  document.addEventListener('focusout', function (e) {
    if (e.target === field) setTimeout(function () {
      if (!document.activeElement || !document.activeElement.classList.contains('text-field')) close();
    }, 0);
  });

  M.keyboard = {
    isOpen: function () { return !el.hidden && !!field; },
    close: function () { if (field) field.blur(); close(); },
  };
})();
