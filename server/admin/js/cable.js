// cable.js: maOS Admin by cable (docs/MPACK.md, step 4c). The same page as
// the server's, opened where there is no maOS server (GitHub Pages, a file):
// a console plugged into this computer over USB (WebUSB, adb.js; Chrome or
// Edge), no server needed. What it does:
//   - the console's state (model, Android, maOS, kiosk, what is on it);
//   - send games, apps and packs (.mgame, .mapp, .mpack, or a game file);
//   - make a pack, its codes shown once (mpack.js), sent or saved;
//   - link the console to a maOS server (its address and the console's key).
// Installing maOS on a new phone stays with the installer, for now.

import { AdbDevice } from './adb.js';
import { makePack, readPackage } from './mpack.js';

const PKG = 'com.maos.launcher';
const FILES = '/sdcard/Android/data/com.maos.launcher/files';
const GAME_EXT = ['nes', 'gb', 'gbc', 'gba', 'sfc', 'smc', 'md', 'bin', 'gen', 'sms', 'gg', 'nds'];

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

let app, adb = null, phone = null, busy = false;

// For the tests (tools/ci): a stand-in for the phone, set before start().
const connect = () => (window.maosFakeAdb ? Promise.resolve(window.maosFakeAdb) : AdbDevice.request(() => {}, () => {
  status('Sur le téléphone, touchez « Autoriser » (débogage USB).');
}));

function status(text, bad) {
  const el = document.getElementById('cable-status');
  if (el) { el.textContent = text || ''; el.style.color = bad ? 'var(--danger-text)' : ''; }
}

function toast(text, bad) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); document.body.appendChild(t); }
  t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = text;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.remove(), 4000);
}

const sh = (cmd) => adb.shell(cmd).then((s) => String(s || '').trim());

async function readPhone() {
  const p = {};
  p.model = (await sh('getprop ro.product.marketname')) || (await sh('getprop ro.product.model'));
  p.android = await sh('getprop ro.build.version.release');
  p.maos = (await sh(`dumpsys package ${PKG} | grep -m1 versionName`)).replace(/.*versionName=/, '') || null;
  p.owner = (await sh('dumpsys device_policy | grep -A2 "Device Owner"')).includes(PKG);
  if (p.maos) {
    const list = async (dir) => (await sh(`ls ${FILES}/${dir} 2>/dev/null`)).split(/\s+/).filter(Boolean);
    p.roms = (await list('roms')).filter((f) => !f.startsWith('.'));
    p.apps = (await list('apps')).filter((f) => !f.startsWith('.'));
    p.packs = (await list('packs')).filter((f) => !f.startsWith('.'));
    try { p.unlocked = Object.keys(JSON.parse((await sh(`cat ${FILES}/unlocked.json 2>/dev/null`)) || '{}')); } catch (e) { p.unlocked = []; }
  }
  return p;
}

// ------------------------------------------------------------------ Page ----

function render() {
  const head = '<header><svg viewBox="0 0 40 40"><circle cx="20" cy="8" r="6" fill="#36b9e8"/><circle cx="8" cy="20" r="6" fill="#1d2028"/><circle cx="32" cy="20" r="6" fill="#1d2028"/><circle cx="20" cy="32" r="6" fill="#1d2028"/></svg>' +
    '<h1>maOS Admin</h1><span class="host">par câble</span></header>';
  if (!navigator.usb && !window.maosFakeAdb) {
    app.innerHTML = head + '<div class="card block"><p>Pour joindre une console par câble, ouvrez cette page dans <b>Chrome</b> ou <b>Edge</b> sur un ordinateur.</p>' +
      '<p>Pour gérer un serveur maOS, ouvrez sa propre page : <code>https://&lt;votre serveur&gt;/admin/</code>.</p></div>';
    return;
  }
  if (!adb) {
    app.innerHTML = head + '<div class="card block"><p>Branchez la console (ou un téléphone) à cet ordinateur avec un câble USB. Le <b>débogage USB</b> doit être activé sur le téléphone.</p>' +
      '<button class="primary wide" id="plug">Brancher une console</button><p id="cable-status" style="margin-top:12px"></p></div>' +
      '<p class="muted">Installer maOS sur un nouveau téléphone : <a href="../installer/">l\'installateur</a>.</p>';
    document.getElementById('plug').onclick = plug;
    return;
  }
  const p = phone;
  let html = head + '<h2>La console</h2><div class="card">' +
    row(p.model || 'Téléphone', 'Android ' + (p.android || '?')) +
    row(p.maos ? 'maOS ' + p.maos : 'maOS n\'est pas installé', p.maos ? (p.owner ? 'Mode console (kiosque) actif' : 'Kiosque non activé') : '') +
    (p.maos ? row('Dessus', `${p.roms.length} jeu(x), ${p.apps.length} appli(s), ${p.packs.length} pack(s) verrouillé(s)` +
      (p.unlocked.length ? ' · débloqué : ' + p.unlocked.join(', ') : '')) : '') + '</div>';
  if (!p.maos) {
    html += '<div class="card block" style="margin-top:12px"><p>Installez d\'abord maOS sur ce téléphone avec <a href="../installer/">l\'installateur</a>, puis revenez ici.</p></div>';
  } else {
    html += '<h2>Envoyer sur la console</h2><div class="card block">' +
      '<p>Des jeux (<code>.mgame</code>, ou un fichier de jeu : .nes, .gba, .sfc, .nds…), des applis (<code>.mapp</code>) ou des packs (<code>.mpack</code>).</p>' +
      '<button class="primary wide" id="send">Choisir des fichiers</button><input type="file" id="send-files" multiple hidden ' +
      'accept=".mgame,.mapp,.mpack,' + GAME_EXT.map((e) => '.' + e).join(',') + '"><p id="send-log" class="s" style="margin-top:12px"></p></div>' +
      '<h2>Fabriquer un pack</h2><div class="card block">' +
      '<p>Des jeux ou des applis réunis, souvent derrière un code : sur la console, ils n\'apparaissent qu\'une fois le code entré (Bibliothèque › Activer un code).</p>' +
      '<button class="wide" id="pack">Fabriquer un pack</button></div>' +
      '<h2>Serveur de la famille</h2><div class="card block">' +
      '<p>Le plus simple : sur la page du serveur, Consoles › Ajouter une console, puis sur la console Paramètres › Serveur › Scanner. Ou ici, par le câble :</p>' +
      '<input class="field" id="srv-url" placeholder="https://saves.example.org" autocomplete="off" spellcheck="false">' +
      '<input class="field" id="srv-key" placeholder="Clé de la console (sudo maos-server add salon)" autocomplete="off" spellcheck="false" style="margin-top:8px">' +
      '<button class="wide" id="link" style="margin-top:12px">Relier la console</button></div>';
  }
  html += '<div class="btns" style="margin-top:16px"><button class="wide" id="again">Relire la console</button></div><p id="cable-status" class="muted"></p>';
  app.innerHTML = html;
  const on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; };
  on('again', refresh);
  on('send', () => document.getElementById('send-files').click());
  const files = document.getElementById('send-files');
  if (files) files.onchange = () => sendFiles([...files.files]);
  on('pack', () => showPackForm());
  on('link', linkServer);
}

const row = (t, s) => '<div class="row"><div class="main"><div class="t">' + esc(t) + '</div>' + (s ? '<div class="s">' + esc(s) + '</div>' : '') + '</div></div>';

async function plug() {
  if (busy) return;
  busy = true;
  status('Connexion…');
  try {
    adb = await connect();
    phone = await readPhone();
    render();
  } catch (e) {
    adb = null;
    status(/No device selected/.test(String(e)) ? '' : 'La console ne répond pas : vérifiez le câble et le débogage USB (' + (e.message || e) + ').', true);
  } finally {
    busy = false;
  }
}

async function refresh() {
  try { phone = await readPhone(); render(); } catch (e) { adb = null; render(); status('La console ne répond plus : rebranchez-la.', true); }
}

// Files go where maOS opens them: packages to roms/ or apps/, packs to packs/, game files to roms/.
async function sendFiles(list) {
  const log = document.getElementById('send-log');
  const lines = [];
  const say = (t) => { lines.push(t); log.innerHTML = lines.map(esc).join('<br>'); };
  for (const f of list) {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    let dir = null, name = f.name;
    if (ext === 'mgame' || GAME_EXT.includes(ext)) dir = 'roms';
    else if (ext === 'mapp') dir = 'apps';
    else if (ext === 'mpack') dir = 'packs';
    if (!dir) { say(f.name + ' : ce n\'est pas un fichier que maOS ouvre'); continue; }
    if (ext === 'mgame' || ext === 'mapp') {
      try { await readPackage(f.name.toLowerCase(), new Uint8Array(await f.arrayBuffer())); name = f.name.toLowerCase(); }
      catch (e) { say(e.message); continue; }
    }
    try {
      say('Envoi de ' + f.name + '…');
      await sh(`mkdir -p ${FILES}/${dir}`);
      await adb.push(f, `${FILES}/${dir}/${name}`);
      lines.pop(); say(f.name + ' : envoyé');
    } catch (e) { lines.pop(); say(f.name + ' : échec (' + (e.message || e) + ')'); }
  }
  await sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`);   // maOS reads its games and packs again
  say('La console a relu ses jeux.');
  phone = await readPhone();
}

async function linkServer() {
  const url = document.getElementById('srv-url').value.trim().replace(/\/+$/, '');
  const key = document.getElementById('srv-key').value.trim();
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(url)) return toast('L\'adresse du serveur ressemble à https://saves.example.org', true);
  if (!/^[\w-]{20,}$/.test(key)) return toast('La clé de la console n\'est pas complète.', true);
  const out = await sh(`am start -n ${PKG}/.MainActivity --es maos_server_url '${url}' --es maos_server_key '${key}'`);
  if (/Error/.test(out)) return toast('La console n\'a pas reçu le serveur.', true);
  toast('Console reliée : elle sauvegarde ses parties maintenant.');
  document.getElementById('srv-key').value = '';
}

// ----------------------------------------------------------------- Packs ----

function showPackForm() {
  app.innerHTML = '<button class="back" id="back">‹ La console</button><h2>Fabriquer un pack</h2><div class="card block">' +
    '<p>Son nom, tel que la console l\'affiche :</p><input class="field" id="pk-name" placeholder="Pour l\'anniversaire de Léo">' +
    '<p style="margin-top:12px">Les jeux et applis qu\'il donne (<code>.mgame</code>, <code>.mapp</code>) :</p>' +
    '<input type="file" id="pk-files" multiple accept=".mgame,.mapp"></div>' +
    '<h2>Codes</h2><div class="card block">' +
    '<p>Combien de codes (0 : pas de code) :</p><input class="field" id="pk-codes" type="number" min="0" max="100" value="1">' +
    '<p style="margin-top:12px">Utilisations par code (sur cette console : sans serveur, chaque console compte les siennes) :</p><input class="field" id="pk-uses" type="number" min="1" max="1000" value="1">' +
    '<p style="margin-top:12px">Valable jusqu\'au (facultatif) :</p><input class="field" id="pk-expires" type="date">' +
    '<label class="check" style="padding:12px 0 0"><input type="checkbox" id="pk-show"><span>Visible avec un cadenas avant le code</span></label></div>' +
    '<div class="btns" style="margin-top:16px"><button class="primary wide" id="pk-go">Fabriquer</button></div>';
  document.getElementById('back').onclick = render;
  document.getElementById('pk-go').onclick = async () => {
    const name = document.getElementById('pk-name').value.trim();
    const picked = [...document.getElementById('pk-files').files];
    if (!slug(name)) return toast('Donnez un nom au pack.', true);
    if (!picked.length) return toast('Choisissez au moins un jeu ou une appli.', true);
    const btn = document.getElementById('pk-go');
    btn.disabled = true; btn.textContent = 'Fabrication…';
    try {
      const files = [];
      for (const f of picked) files.push({ name: f.name.toLowerCase(), bytes: new Uint8Array(await f.arrayBuffer()) });
      const made = await makePack({ id: slug(name), name, files, codes: +document.getElementById('pk-codes').value || 0,
        uses: +document.getElementById('pk-uses').value || 1, expires: document.getElementById('pk-expires').value || null,
        show: document.getElementById('pk-show').checked ? 'locked' : 'hidden' });
      showPackMade(slug(name), name, made);
    } catch (e) {
      toast(e.message || String(e), true);
      btn.disabled = false; btn.textContent = 'Fabriquer';
    }
  };
}

function showPackMade(id, name, made) {
  const blob = new Blob([made.bytes], { type: 'application/zip' });
  app.innerHTML = '<h2>« ' + esc(name) + ' »</h2>' +
    (made.codes.length ? '<div class="card block"><p><b>Notez les codes maintenant</b> : ils ne seront plus jamais affichés (le pack n\'en garde qu\'une empreinte). Sur la console : Bibliothèque › Activer un code.</p></div>' +
      '<div class="codes" style="margin-top:12px">' + made.codes.map((c) => '<div class="code-card"><div class="code">' + esc(c) + '</div><div class="for">' + esc(name) + '</div></div>').join('') + '</div>'
      : '<div class="card block"><p>Un pack sans code : ses jeux s\'installent dès qu\'il arrive sur la console.</p></div>') +
    '<div class="btns" style="margin-top:16px">' + (adb && phone && phone.maos ? '<button class="primary" id="pk-send">Envoyer sur la console</button>' : '') +
    '<a class="btn" id="pk-save" download="' + esc(id) + '.mpack">Enregistrer le .mpack</a>' +
    (made.codes.length ? '<button id="pk-print">Imprimer les cartes</button>' : '') + '<button id="pk-done">Terminé</button></div>' +
    '<p class="muted">Le fichier .mpack peut aussi aller sur un serveur maOS (sa page : Jeux › Ajouter un jeu) ou sur d\'autres consoles.</p>';
  const url = URL.createObjectURL(blob);
  document.getElementById('pk-save').href = url;
  const on = (i, f) => { const el = document.getElementById(i); if (el) el.onclick = f; };
  on('pk-print', () => window.print());
  on('pk-send', async () => {
    try {
      await sh(`mkdir -p ${FILES}/packs`);
      await adb.push(blob, `${FILES}/packs/${id}.mpack`);
      await sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`);
      toast('Pack envoyé sur la console.');
    } catch (e) { toast('Échec de l\'envoi : ' + (e.message || e), true); }
  });
  on('pk-done', () => {
    if (made.codes.length && !confirm('Les codes ont bien été notés ? Ils ne seront plus affichés.')) return;
    URL.revokeObjectURL(url);
    refresh();
  });
}

export function start(root) {
  app = root;
  document.title = 'maOS Admin';
  const nav = document.getElementById('nav');
  if (nav) nav.hidden = true;
  render();
}
