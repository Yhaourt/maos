// profiles.js: the profile chip on the home screen, the "Qui joue ?" picker
// and the profile editor (first name, colour, delete).

(function () {
  'use strict';

  var M = window.maos;
  var $ = M.$;

  var page = $('profiles');
  var title = $('profiles-title');
  var content = $('profiles-content');

  // null: the picker is shown. Otherwise the profile being edited:
  // { id (null for a new one), name, color, from: 'picker' | 'settings' }
  var editing = null;

  function avatar(p, cls) {
    return '<span class="avatar ' + (cls || '') + '" style="background:' + M.profileGradient(p) + '">' +
      M.esc(M.profileInitial(p)) + '</span>';
  }

  // -------------------------------------------------------- Home chip ----

  function renderChip() {
    var p = M.currentProfile();
    var a = $('avatar');
    a.style.background = M.profileGradient(p);
    a.textContent = M.profileInitial(p);
    $('profile-chip-name').textContent = p.name;
  }
  M.onProfileChange(renderChip);
  M.onProfileChange(function () { M.renderShelf(); });
  $('profile-chip').addEventListener('click', function () { M.haptic(10); M.openProfiles(); });

  // ----------------------------------------------------------- Picker ----

  function renderPicker() {
    title.textContent = 'Qui joue ?';
    var current = M.currentProfile().id;
    content.innerHTML = '<div class="profile-row">' + M.profiles().map(function (p) {
      return '<button class="profile-item' + (p.id === current ? ' current' : '') + '" data-pick="' + p.id + '">' +
        avatar(p, 'big') + '<span class="profile-item-name">' + M.esc(p.name) + '</span></button>';
    }).join('') +
      '<button class="profile-item add" data-action="add">' +
        '<span class="avatar big add-avatar"></span><span class="profile-item-name">Ajouter</span></button>' +
    '</div>';
  }

  // ----------------------------------------------------------- Editor ----

  function renderEditor() {
    var isNew = !editing.id;
    title.textContent = isNew ? 'Nouveau profil' : 'Modifier le profil';
    var preview = { name: editing.name || '?', color: editing.color };
    content.innerHTML = '<div class="profile-editor">' +
      '<div id="profile-preview">' + avatar(preview, 'huge') + '</div>' +
      '<div class="profile-form">' +
        '<label class="field-label" for="profile-name-input">Prénom</label>' +
        '<input class="text-field" id="profile-name-input" type="text" maxlength="16" autocomplete="off" ' +
          'spellcheck="false" placeholder="Prénom" value="' + M.esc(editing.name) + '">' +
        '<span class="field-label">Couleur</span>' +
        '<div class="swatches">' + Object.keys(M.PROFILE_COLORS).map(function (c) {
          return '<button class="swatch' + (c === editing.color ? ' selected' : '') + '" data-color="' + c + '" ' +
            'aria-label="' + c + '" style="background:' + M.profileGradient({ color: c }) + '"></button>';
        }).join('') + '</div>' +
        '<div class="detail-actions">' +
          '<button class="get-btn wide" data-action="save"><span class="get-label">' + (isNew ? 'Créer' : 'Enregistrer') + '</span></button>' +
          (!isNew && M.profiles().length > 1 ? '<button class="pill-btn" data-action="delete">Supprimer</button>' : '') +
        '</div>' +
      '</div></div>';
    var input = $('profile-name-input');
    input.addEventListener('input', function () {
      editing.name = input.value;
      $('profile-preview').innerHTML = avatar({ name: editing.name || '?', color: editing.color }, 'huge');
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); });
  }

  function edit(profile, from) {
    editing = profile
      ? { id: profile.id, name: profile.name, color: profile.color, from: from }
      : { id: null, name: '', color: unusedColor(), from: from };
    renderEditor();
  }

  // A new profile gets a colour nobody uses yet, if there is one.
  function unusedColor() {
    var used = M.profiles().map(function (p) { return p.color; });
    return Object.keys(M.PROFILE_COLORS).filter(function (c) { return used.indexOf(c) === -1; })[0] || 'blue';
  }

  function save() {
    var name = editing.name.trim();
    if (!name) {
      M.showToast('<span>Choisis un <b>prénom</b></span>');
      $('profile-name-input').focus();
      return;
    }
    var isNew = !editing.id;
    var from = editing.from;
    var p = M.saveProfile({ id: editing.id, name: name, color: editing.color });
    M.sfx.toggle();
    M.haptic(15);
    if (isNew && from === 'picker') {   // a new player plays right away: back home
      M.switchProfile(p.id);
      done('settings');                 // closes the page
      M.showToast('<span>Bonjour <b>' + M.esc(p.name) + '</b></span>');
      return;
    }
    done(from);
  }

  function remove() {
    var p = M.profileById(editing.id);
    var from = editing.from;
    M.deleteProfile(p.id);
    M.sfx.back();
    M.showToast('<span>Profil <b>' + M.esc(p.name) + '</b> supprimé</span>');
    done(from);
  }

  // Leave the editor: back to the picker ('picker'), or close the page.
  function done(from) {
    document.activeElement && document.activeElement.blur();   // hide the keyboard
    editing = null;
    if (from === 'settings') M.closePage(page, true);
    else renderPicker();
  }

  // ------------------------------------------------------------- Taps ----

  content.addEventListener('click', function (e) {
    var pick = e.target.closest('[data-pick]');
    if (pick) {
      var id = pick.getAttribute('data-pick');
      var changed = id !== M.currentProfile().id;
      M.switchProfile(id);
      M.closePage(page, true);
      M.sfx.open();
      M.haptic(18);
      if (changed) M.showToast('<span>Bonjour <b>' + M.esc(M.currentProfile().name) + '</b></span>');
      return;
    }
    var swatch = e.target.closest('[data-color]');
    if (swatch) {
      editing.color = swatch.getAttribute('data-color');
      M.sfx.select();
      var all = content.querySelectorAll('.swatch');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('selected', all[i] === swatch);
      $('profile-preview').innerHTML = avatar({ name: editing.name || '?', color: editing.color }, 'huge');
      return;
    }
    var action = e.target.closest('[data-action]');
    if (!action) return;
    var a = action.getAttribute('data-action');
    if (a === 'add') { M.sfx.select(); edit(null, 'picker'); }
    else if (a === 'save') save();
    else if (a === 'delete') remove();
  });

  // ------------------------------------------------------------ Entry ----

  M.openProfiles = function () {
    editing = null;
    renderPicker();
    M.openPage(page);
  };
  // From Settings: edit one profile (or create one with null).
  M.editProfile = function (id) {
    edit(id ? M.profileById(id) : null, 'settings');
    M.openPage(page);
  };
  M.isProfilesOpen = function () { return !page.hidden; };
  M.profilesBack = function () {
    if (editing && editing.from === 'picker') { M.sfx.back(); done('picker'); return; }
    editing = null;
    M.closePage(page);
  };
  M.setupBackButton('profiles-back', M.profilesBack);

  renderChip();
})();
