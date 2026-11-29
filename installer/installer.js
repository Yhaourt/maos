// installer.js: the maOS installer. Talks to the phone from the browser over
// WebUSB with its own small adb client (adb.js): no library, no build step,
// nothing to install.
//
// What it does, like build.ps1 -Install -Kiosk and tools/games.ps1:
//   install maOS (files/maos.apk), make it the home screen and, if wanted, the
//   device owner (kiosk); write /sdcard/maOS/config.json (modules, personal
//   apps, game names); copy the user's games to /sdcard/maOS/roms.
// See docs/INSTALLER.md.

import { AdbDevice } from './adb.js';
import { BLOAT } from './brands.js';

const PKG = 'com.maos.launcher';
const RETROARCH = 'com.retroarch.aarch64';
const MAOS_DIR = '/sdcard/maOS';
const GAME_EXTENSIONS = ['nes', 'gb', 'gbc', 'md', 'bin', 'gen', 'sms', 'gg'];

const $ = (id) => document.getElementById(id);
const show = (id) => {
  document.querySelectorAll('.step').forEach((s) => { s.hidden = s.id !== id; });
  window.scrollTo(0, 0);
};

let adb = null;                       // the connected phone (AdbDevice)
let phone = {};                       // what we learnt about it
let config = {};                      // the console's config.json (read, then written)

// ------------------------------------------------------------- Helpers ----

// One shell command (run by the phone's shell), its output as text.
const sh = (command) => adb.shell(command);
const push = (blob, path) => adb.push(blob, path);

// "Super Mario Bros. (Europe) (Rev 1).nes" -> "Super Mario Bros."
function cleanName(fileName) {
  return fileName.replace(/\.[^.]+$/, '').replace(/\s*[([].*?[)\]]/g, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function slug(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'jeu';
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function logLine(list, text, kind) {
  const li = document.createElement('li');
  li.textContent = text;
  if (kind) li.className = kind;
  $(list).appendChild(li);
  return li;
}

async function writeConfig() {
  await sh(`mkdir -p ${MAOS_DIR}`);
  await push(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }), `${MAOS_DIR}/config.json`);
}

// ------------------------------------------------------------- Connect ----

if (!('usb' in navigator)) {
  $('no-webusb').hidden = false;
  $('connect').disabled = true;
}

// Diagnosis (installer/?debug): every adb message exchanged with the phone,
// in the browser console and under the button.
const DEBUG = new URLSearchParams(location.search).has('debug');
function debug(text) {
  console.log('[maOS installer]', text);
  if (DEBUG) logLine('debug-log', text);
}

// A line under the button: what is happening, or what went wrong.
function status(text, isError) {
  $('status').textContent = text;
  $('status').classList.toggle('error', !!isError);
}

$('connect').addEventListener('click', async () => {
  $('connect').disabled = true;
  // The phone asks "Allow USB debugging?" the first time: say so, and after a
  // while, why it may not show (a phone locked in kiosk mode hides it).
  let slow = null;
  const prompt = () => {
    status('Sur le téléphone, acceptez « Autoriser le débogage USB » (cochez « Toujours »).');
    slow = setTimeout(() => status('Rien ne s\'affiche sur le téléphone ? S\'il est déjà verrouillé sur maOS, ' +
      'passez-le d\'abord en mode maintenance (Paramètres › Maintenance › Basculer), puis recommencez.', true), 20000);
  };
  try {
    status('Connexion au téléphone…');
    adb = await AdbDevice.request(debug, prompt);
    clearTimeout(slow);
    status('Lecture du téléphone…');
    await readPhone();
    show('step-phone');
    status('');
  } catch (e) {
    clearTimeout(slow);
    console.error(e);
    if (e && e.name === 'NotFoundError') status('');      // the user closed Chrome's list
    else status('Connexion impossible : ' + (e.message || e) + '. Vérifiez le câble et le débogage USB, ' +
      'et fermez tout autre outil Android (adb) sur l\'ordinateur.', true);
  } finally {
    $('connect').disabled = false;
  }
});

async function readPhone() {
  phone.model = await sh('getprop ro.product.model');
  phone.brand = (await sh('getprop ro.product.manufacturer')).toLowerCase();
  phone.android = await sh('getprop ro.build.version.release');
  phone.maos = (await sh(`dumpsys package ${PKG} | grep -m1 versionName`)).replace(/.*versionName=/, '') || null;
  phone.retroarch = (await sh(`pm list packages ${RETROARCH}`)).indexOf(RETROARCH) !== -1;
  phone.accounts = parseInt(await sh('dumpsys account | grep -c "Account {"'), 10) || 0;
  phone.owner = (await sh('dumpsys device_policy | grep -A2 "Device Owner"')).indexOf(PKG) !== -1;
  try { config = JSON.parse(await sh(`cat ${MAOS_DIR}/config.json 2>/dev/null`)) || {}; } catch (e) { config = {}; }

  const facts = [
    ['Téléphone', phone.model + (phone.brand ? ' (' + phone.brand + ')' : '')],
    ['Android', phone.android],
    ['maOS', phone.maos ? 'version ' + phone.maos + ' installée' : 'pas encore installé'],
    ['Jeux rétro', phone.retroarch ? 'RetroArch installé' : 'RetroArch absent'],
    ['Mode kiosque', phone.owner ? 'actif' : 'inactif'],
  ];
  $('facts').innerHTML = facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');

  const warnings = [];
  if (parseInt(phone.android, 10) < 10) warnings.push('maOS demande Android 10 ou plus récent.');
  if (!phone.owner && phone.accounts > 0) warnings.push(`Ce téléphone a encore ${phone.accounts} compte(s) : retirez-les (Paramètres › Comptes) pour pouvoir le verrouiller sur maOS.`);
  $('phone-warn').hidden = !warnings.length;
  $('phone-warn').innerHTML = warnings.map(esc).join('<br>');

  // The modules and apps already chosen on this phone.
  const modules = config.modules || {};
  document.querySelectorAll('[data-module]').forEach((box) => { box.checked = modules[box.dataset.module] !== false; });
  $('kiosk').checked = phone.owner || phone.accounts === 0;
  // Lighten the phone: offered when maOS knows this brand's preinstalled apps.
  $('lighten-row').hidden = !BLOAT[phone.brand];
  $('lighten').checked = !!BLOAT[phone.brand];
  $('uninstall-box').hidden = !phone.maos;     // maOS is on it: offer to remove it
  $('apps').innerHTML = '';
  (config.apps || []).forEach(addAppRow);
  retroNote();
  await readComplete();
}

// ------------------------------------------------------- maOS complet ----
// Root, the advanced level (docs/INSTALLER.md). Today: a phone that already
// has Magisk gives root to maOS in one tap. Unlocking and installing Magisk
// come next (per model).

async function readComplete() {
  phone.unlocked = (await sh('getprop ro.boot.flash.locked')) === '0' ||
    (await sh('getprop ro.boot.verifiedbootstate')) === 'orange';
  phone.magisk = (await sh('pm list packages com.topjohnwu.magisk')).indexOf('magisk') !== -1 &&
    (await sh('command -v su')).length > 0;
  $('complete-box').hidden = !phone.maos;
  $('complete-facts').innerHTML = [
    ['Téléphone déverrouillé', phone.unlocked ? 'oui' : 'non'],
    ['Magisk (le root)', phone.magisk ? 'installé' : 'absent'],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('give-root').hidden = !phone.magisk;
  $('complete-text').textContent = phone.magisk
    ? 'Magisk est là : maOS peut recevoir le root, et il le gardera même s\'il est réinstallé. ' +
      'Le téléphone doit être en mode maintenance (Magisk va vous demander l\'accord).'
    : 'Rooter le téléphone (le déverrouiller, puis installer Magisk) arrive dans une prochaine ' +
      'version de l\'installateur, modèle par modèle. maOS fonctionne très bien sans.';
}

// Magisk asks "Shell demande l'accès superutilisateur": with that one yes, the
// root keeper (tools/magisk-grant/maos-root.sh) goes where Magisk runs it at
// every boot; it gives root to maOS now and after every reinstall. The shell's
// own root is taken back at once: only maOS keeps it.
$('give-root').addEventListener('click', async () => {
  const say = (text, isError) => {
    $('root-status').textContent = text;
    $('root-status').classList.toggle('error', !!isError);
  };
  $('give-root').disabled = true;
  try {
    say('Préparation…');
    const keeper = await fetch('../tools/magisk-grant/maos-root.sh', { cache: 'no-store' });
    if (!keeper.ok) throw new Error('fichier maos-root.sh introuvable');
    await push(await keeper.blob(), '/data/local/tmp/maos-root.sh');
    await push(new Blob([[
      'mkdir -p /data/adb/service.d',
      'cp /data/local/tmp/maos-root.sh /data/adb/service.d/maos-root.sh',
      'chmod 755 /data/adb/service.d/maos-root.sh',
      'kill $(cat /data/adb/maos-root.pid 2>/dev/null) 2>/dev/null',
      '(setsid sh /data/adb/service.d/maos-root.sh </dev/null >/dev/null 2>&1 &)',
      'magisk --sqlite "DELETE FROM policies WHERE uid=2000"',
      'echo maos-root-ok',
      '',
    ].join('\n')], { type: 'text/plain' }), '/data/local/tmp/maos-setup-root.sh');
    say('Sur le téléphone, Magisk demande l\'accès : touchez « Accorder ».');
    const out = await sh('su -c "sh /data/local/tmp/maos-setup-root.sh" 2>&1');
    await sh('rm -f /data/local/tmp/maos-root.sh /data/local/tmp/maos-setup-root.sh');
    if (out.indexOf('maos-root-ok') === -1) {
      throw new Error('Magisk a refusé (' + (out.split('\n')[0] || 'pas de réponse') + '). ' +
        'Vérifiez que le téléphone est en mode maintenance, et dans Magisk › Réglages › ' +
        'Accès superutilisateur, choisissez « Applis et ADB », puis réessayez.');
    }
    say('C\'est fait : maOS a le root, et le gardera même s\'il est réinstallé.');
  } catch (e) {
    console.error(e);
    say(e.message || String(e), true);
  } finally {
    $('give-root').disabled = false;
  }
});

// RetroArch: maOS installs it by itself once started (it downloads the
// official app, silently, as device owner), so only a note; a warning when
// that cannot happen (no kiosk, so not device owner).
function retroNote() {
  const retro = document.querySelector('[data-module="retro"]').checked;
  const note = $('retro-note');
  note.hidden = phone.retroarch || !retro;
  note.className = $('kiosk').checked ? 'hint' : 'warn';
  note.textContent = $('kiosk').checked
    ? 'RetroArch, l\'émulateur des jeux rétro, sera installé par maOS juste après, tout seul (le téléphone doit être connecté au Wi-Fi).'
    : 'Sans le verrouillage sur maOS, maOS ne peut pas installer RetroArch tout seul : installez-le vous-même (retroarch.com) pour les jeux rétro.';
}
$('kiosk').addEventListener('change', retroNote);
document.querySelector('[data-module="retro"]').addEventListener('change', retroNote);

// ------------------------------------------------------- Personal apps ----

function addAppRow(app) {
  const row = document.createElement('div');
  row.className = 'app-row';
  row.innerHTML = '<input class="field" placeholder="Nom (ex. Elon)"><input class="field" placeholder="Adresse (http://...)"><button class="btn">Retirer</button>';
  const [name, url, remove] = row.children;
  name.value = (app && app.name) || '';
  url.value = (app && app.url) || '';
  row.dataset.extra = JSON.stringify(app || {});        // keeps its colours, icon, id
  remove.addEventListener('click', () => row.remove());
  $('apps').appendChild(row);
}
$('add-app').addEventListener('click', () => addAppRow(null));

function readChoices() {
  config.modules = {};
  document.querySelectorAll('[data-module]').forEach((box) => { config.modules[box.dataset.module] = box.checked; });
  config.apps = [...document.querySelectorAll('.app-row')].map((row) => {
    const [name, url] = row.children;
    const app = JSON.parse(row.dataset.extra);
    app.name = name.value.trim();
    app.url = url.value.trim();
    return app;
  }).filter((a) => a.name && /^https?:\/\//.test(a.url));
}

// ------------------------------------------------------------- Install ----

$('install').addEventListener('click', async () => {
  readChoices();
  show('step-install');
  const steps = [
    ['Téléchargement de maOS', async () => {
      const r = await fetch('files/maos.apk', { cache: 'no-store' });
      if (!r.ok) throw new Error('fichier maos.apk introuvable');
      phone.apk = await r.blob();
    }],
    ['Envoi sur le téléphone', () => push(phone.apk, '/data/local/tmp/maos.apk')],
    ['Installation de maOS', async () => {
      const out = await sh('pm install -r -t /data/local/tmp/maos.apk; rm /data/local/tmp/maos.apk');
      if (out.indexOf('Success') === -1) throw new Error(out || 'installation refusée');
    }],
    ['maOS devient l\'écran d\'accueil', () => sh(`cmd package set-home-activity ${PKG}/.MainActivity`)],
    ['Réglages : paysage, localisation, accès aux jeux', () => sh([
      `pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`,
      `pm grant ${PKG} android.permission.READ_EXTERNAL_STORAGE`,
      `pm grant ${PKG} android.permission.WRITE_EXTERNAL_STORAGE`,
      'settings put secure location_mode 3',
      'settings put system accelerometer_rotation 0',
      'settings put system user_rotation 1',
      'wm set-fix-to-user-rotation enabled',
      // So maOS can put these settings back by itself at every start, no root.
      `pm grant ${PKG} android.permission.WRITE_SECURE_SETTINGS`,
      `appops set ${PKG} WRITE_SETTINGS allow`,
    ].join('; '))],
    ['Allègement du téléphone', async () => {
      const apps = $('lighten').checked && BLOAT[phone.brand];
      if (!apps) return;
      // For the user only: nothing deleted from the system, reversible.
      const out = await sh(apps.map((p) => `pm uninstall -k --user 0 ${p} >/dev/null 2>&1 && echo x`).join('; ') + '; true');
      const removed = (out.match(/x/g) || []).length;
      if (removed) logLine('log', removed + ' applis inutiles retirées');
    }],
    ['Configuration de la console', writeConfig],
    ['Verrouillage sur maOS', async () => {
      if (!$('kiosk').checked || phone.owner) return;
      const out = await sh(`dpm set-device-owner ${PKG}/.AdminReceiver`);
      if (out.indexOf('Success') === -1) throw new Error('retirez les comptes du téléphone, puis recommencez (' + out.split('\n')[0] + ')');
      phone.owner = true;
    }],
    ['Démarrage de maOS', () => sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`)],
  ];
  const done = (failed) => {
    $('install-title').textContent = failed ? 'L\'installation s\'est arrêtée' : 'maOS est installé';
    $('to-games').hidden = failed || !config.modules.retro;
  };
  done(await runSteps(steps, 0, done));
});

// Runs [label, async fn] steps one after the other on the progress screen;
// true if one failed (it stops there). Every step can run twice: when the
// cable drops, "Rebrancher et reprendre" reconnects and goes on from the
// step that stopped (done() is then called with the final result).
let resumeRun = null;
async function runSteps(steps, from, done) {
  from = from || 0;
  $('resume').hidden = $('resume-hint').hidden = true;
  if (!from) { $('log').innerHTML = ''; $('bar').style.width = '0'; }
  for (let i = from; i < steps.length; i++) {
    const [label, run] = steps[i];
    const li = logLine('log', label + '…');
    try {
      await run();
      li.textContent = label;
      li.className = 'ok';
    } catch (e) {
      const lost = e && (e.name === 'NetworkError' || /transfer|disconnected|No device selected|device was/i.test(e.message || ''));
      li.textContent = label + ' : ' + (lost ? 'le lien avec le téléphone s\'est coupé' : (e.message || e));
      li.className = 'err';
      if (lost) {
        resumeRun = async () => {
          li.remove();
          if (done) done(await runSteps(steps, i, done));
        };
        $('resume').hidden = $('resume-hint').hidden = false;
      }
      return true;
    }
    $('bar').style.width = Math.round((i + 1) / steps.length * 100) + '%';
  }
  return false;
}

$('resume').addEventListener('click', async () => {
  $('resume').disabled = true;
  try {
    if (adb) await adb.close();
    adb = await AdbDevice.reconnect(debug, () => {});
    await resumeRun();
  } catch (e) {
    console.error(e);
    $('resume-hint').textContent = 'Le téléphone ne répond pas encore (' + (e.message || e) + '). Rebranchez le câble, puis réessayez.';
  } finally {
    $('resume').disabled = false;
  }
});

// ----------------------------------------------------------- Uninstall ----
// Back to a normal phone: maOS undoes its kiosk (and, as root, its battery
// script and frozen apps), then the device owner, maOS, and what the user
// chose go. The phone's own home screen comes back.

$('uninstall').addEventListener('click', async () => {
  const keepFiles = $('keep-files').checked;
  if (!confirm('Désinstaller maOS de ce téléphone ?' +
    (keepFiles ? '' : '\n\nVos jeux et vos sauvegardes seront supprimés.') +
    '\nLes profils de maOS seront effacés.')) return;
  show('step-install');
  $('install-title').textContent = 'Désinstallation…';
  $('to-games').hidden = true;
  const restore = $('lighten-restore').checked && BLOAT[phone.brand];
  const steps = [
    ['maOS rend la main', async () => {
      await sh(`am start -n ${PKG}/.MainActivity --ez maos_uninstall true --ez maos_keep_root ${keepFiles}`);
      await new Promise((r) => setTimeout(r, 4000));   // its kiosk released, root changes undone
    }],
    ['Fin du verrouillage', async () => {
      if (phone.owner) await sh(`dpm remove-active-admin ${PKG}/.AdminReceiver`);
    }],
    ['Écran d\'accueil du téléphone', () => sh([
      'pm unhide com.miui.home >/dev/null 2>&1',
      'settings put system accelerometer_rotation 1',
      'settings put system user_rotation 0',
      'wm set-fix-to-user-rotation default',
      'true',
    ].join('; '))],
    ['Retour des applis retirées', async () => {
      if (restore) await sh(restore.map((p) => `cmd package install-existing ${p} >/dev/null 2>&1`).join('; ') + '; true');
    }],
    ['Retrait de RetroArch', async () => {
      if ($('remove-retroarch').checked) await sh(`pm uninstall ${RETROARCH} >/dev/null 2>&1; true`);
    }],
    ['Désinstallation de maOS', async () => {
      const out = await sh(`pm uninstall ${PKG}`);
      if (out.indexOf('Success') === -1) throw new Error(out || 'refusée');
    }],
    ['Jeux et sauvegardes', async () => {
      if (!keepFiles) await sh(`rm -rf ${MAOS_DIR}`);
    }],
  ];
  const done = (failed) => {
    $('install-title').textContent = failed ? 'La désinstallation s\'est arrêtée' : 'Le téléphone est redevenu un téléphone';
  };
  done(await runSteps(steps, 0, done));
});

$('to-games').addEventListener('click', () => show('step-games'));

// --------------------------------------------------------------- Games ----

const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); sendGames([...e.dataTransfer.files]); });
$('pick').addEventListener('click', () => $('files').click());
$('files').addEventListener('change', () => sendGames([...$('files').files]));

// Games go to /sdcard/maOS/roms/<name>.<ext> (maOS's automatic library), box
// art to /sdcard/maOS/art/<name>.png; the clean name goes to config.json.
async function sendGames(files) {
  if (!adb) return;
  config.games = config.games || {};
  await sh(`mkdir -p ${MAOS_DIR}/roms ${MAOS_DIR}/art`);
  for (const file of files) {
    const ext = file.name.split('.').pop().toLowerCase();
    const name = cleanName(file.name);
    const id = slug(name);
    const li = logLine('games-log', `${name}…`);
    try {
      if (GAME_EXTENSIONS.includes(ext)) {
        await push(file, `${MAOS_DIR}/roms/${id}.${ext}`);
        config.games[id] = Object.assign(config.games[id] || {}, { name });
      } else if (ext === 'png') {
        await push(file, `${MAOS_DIR}/art/${id}.png`);
      } else {
        throw new Error('ce type de fichier n\'est pas un jeu');
      }
      li.textContent = ext === 'png' ? `Jaquette de ${name}` : name;
      li.className = 'ok';
    } catch (e) {
      li.textContent = `${file.name} : ${e.message || e}`;
      li.className = 'err';
    }
  }
  await writeConfig();
  // maOS reads its library again (shell 0.4.23+; older ones show them after a restart).
  await sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`);
  logLine('games-log', 'C\'est fait : les jeux sont sur l\'accueil de maOS.', 'ok');
}
