// installer.js: the maOS installer. Talks to the phone from the browser over
// WebUSB with its own small adb client (adb.js): no library, no build step,
// nothing to install.
//
// Written for someone who knows nothing about phones: no technical words on
// screen (no root, adb, kiosk, emulator...), good defaults instead of
// questions, and whatever can happen by itself does. See docs/INSTALLER.md.
//
// What it does, like build.ps1 -Install -Kiosk and tools/games.ps1:
//   install maOS (files/maos.apk), make it the home screen and the device
//   owner (the phone shows only maOS); write /sdcard/maOS/config.json
//   (modules, personal apps, game names); copy the user's games to
//   /sdcard/maOS/roms. On a phone that already has Magisk, maOS also gets
//   root (one "Accorder" tap), kept after any reinstall.

import { AdbDevice } from './adb.js';
import { BLOAT } from './brands.js';

const PKG = 'com.maos.launcher';
const RETROARCH = 'com.retroarch.aarch64';
const MAOS_DIR = '/sdcard/maOS';                                   // the old shared folder (and the shelter on uninstall)
const GAMES_DIR = '/sdcard/Android/data/com.maos.launcher/files';  // maOS's own folder: games, art, saves, config
const GAME_EXTENSIONS = ['nes', 'gb', 'gbc', 'gba', 'sfc', 'smc', 'md', 'bin', 'gen', 'sms', 'gg', 'nds'];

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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// "Super Mario Bros. (Europe) (Rev 1).nes" -> "Super Mario Bros."
function cleanName(fileName) {
  return fileName.replace(/\.[^.]+$/, '').replace(/\s*[([].*?[)\]]/g, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function slug(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'jeu';
}
function logLine(list, text, kind) {
  const li = document.createElement('li');
  li.textContent = text;
  if (kind) li.className = kind;
  $(list).appendChild(li);
  return li;
}

async function writeConfig() {
  await sh(`mkdir -p ${GAMES_DIR}`);
  await push(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }), `${GAMES_DIR}/config.json`);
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

// ------------------------------------------------------------- Welcome ----

if (!('usb' in navigator)) {
  $('no-webusb').hidden = false;
  $('start').disabled = true;
}
$('start').addEventListener('click', () => show('step-prepare'));

// ------------------------------------------------- Prepare the phone ----
// How to let the computer in (developer options, USB debugging), per brand,
// in the words the phone itself uses.

const HOWTO = {
  xiaomi: [
    'Connectez le téléphone à votre <b>Wi-Fi</b> (Paramètres › Wi-Fi) : la console en aura besoin, et elle le gardera.',
    'Sur le téléphone, ouvrez <b>Paramètres › À propos du téléphone</b>, puis touchez <b>7 fois</b> « Version MIUI » (ou « Version de HyperOS »), jusqu\'au message « Vous êtes maintenant développeur ».',
    'Revenez à <b>Paramètres › Paramètres supplémentaires › Options pour les développeurs</b>.',
    'Activez <b>Débogage USB</b>, <b>Installer via USB</b> et <b>Débogage USB (paramètres de sécurité)</b>. Pour ces deux derniers, Xiaomi demande un <b>compte Mi</b> connecté (Paramètres › Compte Mi) : connectez-en un le temps de les activer.',
    'Puis <b>déconnectez le compte Mi</b> (Paramètres › Compte Mi › Se déconnecter) : les options restent activées, et la console ne doit garder aucun compte.',
    'Branchez le téléphone à l\'ordinateur avec son câble.',
  ],
  samsung: [
    'Connectez le téléphone à votre <b>Wi-Fi</b> (Paramètres › Wi-Fi) : la console en aura besoin, et elle le gardera.',
    'Sur le téléphone, ouvrez <b>Paramètres › À propos du téléphone › Informations sur le logiciel</b>, puis touchez <b>7 fois</b> « Numéro de version ».',
    'Revenez à <b>Paramètres › Options de développement</b> (tout en bas).',
    'Activez <b>Débogage USB</b>.',
    'Branchez le téléphone à l\'ordinateur avec son câble.',
  ],
  other: [
    'Connectez le téléphone à votre <b>Wi-Fi</b> (Paramètres › Wi-Fi) : la console en aura besoin, et elle le gardera.',
    'Sur le téléphone, ouvrez <b>Paramètres › À propos du téléphone</b>, puis touchez <b>7 fois</b> « Numéro de build ».',
    'Revenez à <b>Paramètres › Système › Options pour les développeurs</b>.',
    'Activez <b>Débogage USB</b>.',
    'Branchez le téléphone à l\'ordinateur avec son câble.',
  ],
};
function showHowto(brand) {
  document.querySelectorAll('#brands .chip').forEach((c) => c.classList.toggle('active', c.dataset.brand === brand));
  $('howto').innerHTML = HOWTO[brand].map((s) => `<li>${s}</li>`).join('');
}
document.querySelectorAll('#brands .chip').forEach((c) => c.addEventListener('click', () => showHowto(c.dataset.brand)));
showHowto('xiaomi');

$('connect').addEventListener('click', async () => {
  $('connect').disabled = true;
  // The phone asks "Allow USB debugging?" the first time: say so, and after a
  // while what to try (a phone locked on maOS hides that question).
  let slow = null;
  const prompt = () => {
    status('Sur le téléphone, touchez « Autoriser » (cochez d\'abord « Toujours autoriser depuis cet ordinateur »).');
    slow = setTimeout(() => status('Rien ne s\'affiche sur le téléphone ? Débranchez le câble, rebranchez-le, puis recommencez. ' +
      'Si maOS est déjà sur le téléphone, ouvrez d\'abord ses Paramètres › Maintenance.', true), 20000);
  };
  try {
    status('Chrome affiche une liste : choisissez votre téléphone, puis « Connexion ».');
    adb = await AdbDevice.request(debug, prompt);
    clearTimeout(slow);
    status('Un instant…');
    await readPhone();
    status('');
    showPhone();
  } catch (e) {
    clearTimeout(slow);
    console.error(e);
    if (e && e.name === 'NotFoundError') {
      status('Le téléphone n\'est pas dans la liste ? Vérifiez les étapes ci-dessus, et essayez un autre câble : certains ne font que charger.', true);
    } else {
      status('Le téléphone ne répond pas. Débranchez le câble, rebranchez-le, puis recommencez.', true);
      debug('connect: ' + (e && e.message));
    }
  } finally {
    $('connect').disabled = false;
  }
});

async function readPhone() {
  phone.model = await sh('getprop ro.product.marketname') || await sh('getprop ro.product.model');
  phone.brand = (await sh('getprop ro.product.manufacturer')).toLowerCase();
  phone.android = parseInt(await sh('getprop ro.build.version.release'), 10) || 0;
  phone.maos = (await sh(`dumpsys package ${PKG} | grep -m1 versionName`)).replace(/.*versionName=/, '') || null;
  phone.accounts = parseInt(await sh('dumpsys account | grep -c "Account {"'), 10) || 0;
  phone.owner = (await sh('dumpsys device_policy | grep -A2 "Device Owner"')).indexOf(PKG) !== -1;
  // Magisk already there (an advanced user rooted it): maOS gets root too.
  phone.magisk = (await sh('pm list packages com.topjohnwu.magisk')).indexOf('magisk') !== -1 &&
    (await sh('command -v su')).length > 0;
  try { config = JSON.parse(await sh(`cat ${GAMES_DIR}/config.json 2>/dev/null || cat ${MAOS_DIR}/config.json 2>/dev/null`)) || {}; } catch (e) { config = {}; }
}

// maOS already there: what to do with it. Otherwise: the choices, and what
// to fix first if anything.
function showPhone() {
  if (phone.maos) {
    $('home-lead').textContent = phone.model ? `Votre ${phone.model} est une console maOS.` : '';
    show('step-home');
    return;
  }
  fillChoices();
  checkPhone();
  show('step-phone');
}

function fillChoices() {
  const modules = config.modules || {};
  document.querySelectorAll('[data-module]').forEach((box) => { box.checked = modules[box.dataset.module] !== false; });
  // Off until fixed: a phone lightened with the whole list did not start again
  // after a restart (2026-11-29, Redmi Note 7). See docs/INSTALLER.md.
  $('lighten-row').hidden = true;
  $('lighten').checked = false;
  $('kiosk').checked = true;
  $('apps').innerHTML = '';
  (config.apps || []).forEach(addAppRow);
}

// What stops the install, in plain words, with a way to check again.
function checkPhone() {
  let problem = '';
  if (phone.android && phone.android < 10) {
    problem = 'Ce téléphone est un peu trop ancien pour maOS : il lui faut Android 10 ou plus récent.';
  } else if (!phone.owner && phone.accounts > 0 && $('kiosk').checked) {
    problem = `Avant d'installer, retirez ${phone.accounts > 1 ? 'les ' + phone.accounts + ' comptes' : 'le compte'} du téléphone ` +
      '(Google, Xiaomi…) : Paramètres › Comptes, ouvrez chaque compte, puis « Supprimer le compte ». ' +
      'Vos photos et contacts restent sur les serveurs de ces comptes.';
  }
  $('phone-title').textContent = problem ? 'Encore une chose' : `Votre ${phone.model || 'téléphone'} est prêt`;
  $('phone-lead').textContent = problem ? '' : 'Choisissez ce que vous voulez sur la console, puis installez.';
  $('fix').hidden = !problem;
  $('fix-text').textContent = problem;
  $('install').disabled = !!problem;
  $('fix-again').hidden = phone.android && phone.android < 10;
}
$('kiosk').addEventListener('change', checkPhone);
$('fix-again').addEventListener('click', async () => {
  $('fix-again').disabled = true;
  try { await readPhone(); } catch (e) { /* cable: the next click tells */ }
  $('fix-again').disabled = false;
  checkPhone();
});

// maOS already there.
$('menu-games').addEventListener('click', () => show('step-games'));
$('menu-settings').addEventListener('click', () => {
  fillChoices();
  checkPhone();
  $('phone-title').textContent = 'Ce qu\'il y a sur la console';
  $('install').textContent = 'Enregistrer';
  show('step-phone');
});
$('menu-repair').addEventListener('click', () => install());
$('menu-remove').addEventListener('click', () => show('step-remove'));
$('remove-cancel').addEventListener('click', () => show('step-home'));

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
// Also "Réparer maOS" (same steps over an installed maOS: nothing is lost)
// and "Enregistrer" (choices changed: the same, quick).

$('install').addEventListener('click', () => {
  readChoices();
  // Checked before anything runs: a typo must not stop an install half-way.
  const bad = serverProblem();
  $('choices-error').textContent = bad;
  $('choices-error').hidden = !bad;
  if (bad) { document.querySelector('details.more').open = true; return; }
  if (phone.maos) saveChoices();
  else install();
});

// maOS already there, only the choices changed: written, and maOS reads them.
async function saveChoices() {
  show('step-install');
  $('install-title').textContent = 'Enregistrement…';
  $('install-lead').textContent = '';
  $('to-games').hidden = true;
  const done = (failed) => {
    $('install-title').textContent = failed ? 'L\'enregistrement s\'est arrêté' : 'C\'est enregistré';
    $('install-lead').textContent = failed ? '' : 'La console en tient compte tout de suite.';
  };
  done(await runSteps([
    ['Vos choix', writeConfig],
    ['Relier au serveur de la famille', linkServer],
    ['La console se met à jour', () => sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`)],
  ], 0, done));
}

// Android's refusals, in plain words.
function installError(out) {
  if (/USER_RESTRICTED/.test(out)) {
    return 'le téléphone a refusé. Dans Options pour les développeurs, activez « Installer via USB » (sur Xiaomi, connectez un compte Mi le temps de l\'activer, puis déconnectez-le), puis réessayez';
  }
  if (/INSUFFICIENT_STORAGE/.test(out)) return 'le téléphone est plein : libérez un peu de place, puis réessayez';
  return 'le téléphone a refusé (' + (out.split('\n')[0] || 'sans raison') + ')';
}

async function install() {
  const repair = !!phone.maos;
  show('step-install');
  $('install-title').textContent = repair ? 'Réparation…' : 'Installation…';
  $('install-lead').textContent = 'Laissez le téléphone branché.';
  $('to-games').hidden = true;
  const steps = [
    ['Téléchargement de maOS', async () => {
      const r = await fetch('files/maos.apk', { cache: 'no-store' });
      if (!r.ok) throw new Error('maOS est introuvable sur ce site, réessayez plus tard');
      phone.apk = await r.blob();
    }],
    ['Copie sur le téléphone', () => push(phone.apk, '/data/local/tmp/maos.apk')],
    ['Installation de maOS', async () => {
      const out = await sh('pm install -r -t /data/local/tmp/maos.apk; rm /data/local/tmp/maos.apk');
      if (out.indexOf('Success') === -1) throw new Error(installError(out));
    }],
    ['Réglages du téléphone', async () => {
      await sh([
        `cmd package set-home-activity ${PKG}/.MainActivity`,
        `pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`,
        `pm grant ${PKG} android.permission.READ_EXTERNAL_STORAGE`,
        `pm grant ${PKG} android.permission.WRITE_EXTERNAL_STORAGE`,
        'settings put secure location_mode 3',
        'settings put system accelerometer_rotation 0',
        'settings put system user_rotation 1',
        'wm set-fix-to-user-rotation enabled 2>/dev/null',   // gone in recent Android: harmless
        // So maOS can put these settings back by itself at every start.
        `pm grant ${PKG} android.permission.WRITE_SECURE_SETTINGS`,
        `appops set ${PKG} WRITE_SETTINGS allow`,
      ].join('; '));
      // Lighter phone: for this user only, nothing deleted, back on uninstall.
      const apps = $('lighten').checked && BLOAT[phone.brand];
      if (apps) await sh(apps.map((p) => `pm uninstall -k --user 0 ${p} >/dev/null 2>&1`).join('; ') + '; true');
      // Games, art and saves kept from an earlier maOS (or the old shared
      // folder): into maOS's own folder, where it reads them.
      await sh(`mkdir -p ${GAMES_DIR}; for d in roms art saves; do [ -d ${MAOS_DIR}/$d ] && mkdir -p ${GAMES_DIR}/$d && cp -rn ${MAOS_DIR}/$d/. ${GAMES_DIR}/$d/; done; true`);
      await writeConfig();
    }],
    ['Dernière touche', giveRoot],
    ['Le téléphone devient une console', async () => {
      if (!$('kiosk').checked || phone.owner) return;
      const out = await sh(`dpm set-device-owner ${PKG}/.AdminReceiver`);
      if (out.indexOf('Success') === -1) {
        throw new Error('le téléphone a encore un compte : retirez-le (Paramètres › Comptes), puis réessayez');
      }
      phone.owner = true;
    }],
    ['Relier au serveur de la famille', linkServer],
    ['Démarrage de la console', async () => {
      await sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`);
      // Online? The console finishes by itself (games): it needs internet.
      phone.online = (await sh('ping -c 1 -W 3 1.1.1.1 >/dev/null 2>&1 && echo yes')) === 'yes';
    }],
  ];
  const done = (failed) => {
    $('ask').hidden = true;
    if (failed) {
      $('install-title').textContent = repair ? 'La réparation s\'est arrêtée' : 'L\'installation s\'est arrêtée';
      $('install-lead').textContent = '';
      return;
    }
    phone.maos = phone.maos || 'installé';
    $('install-title').textContent = 'C\'est prêt !';
    $('install-lead').textContent = repair ? 'maOS est comme neuf.'
      : 'La console démarre, et finit de se préparer toute seule en quelques minutes.';
    if (!phone.online) {
      // The one thing left to do, where it is done.
      $('ask').textContent = 'Dernière étape, sur la console : ouvrez Paramètres › Wi-Fi et choisissez votre réseau. ' +
        'Elle a besoin d\'internet pour finir de se préparer.';
      $('ask').hidden = false;
    }
    $('to-games').hidden = !config.modules || !config.modules.retro;
  };
  done(await runSteps(steps, 0, done));
}

// The family's maOS server, if one was given (Plus d'options): its address
// and the console's key (sudo maos-server add <console> on the server) go to
// the console over the cable, never on its screen (server/README.md).
function serverFields() {
  return { url: $('server-url').value.trim().replace(/\/+$/, ''), key: $('server-key').value.trim() };
}

// What is wrong with the server's fields, in plain words, or '' (nothing given is fine).
function serverProblem() {
  const { url, key } = serverFields();
  if (!url && !key) return '';
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(url)) return 'L\'adresse du serveur doit ressembler à https://saves.example.org (Plus d\'options).';
  if (!/^[\w-]{20,}$/.test(key)) return 'La clé de la console n\'est pas complète : copiez-la en entier depuis le serveur (Plus d\'options).';
  return '';
}

async function linkServer() {
  const { url, key } = serverFields();
  if (!url && !key) return;
  const bad = serverProblem();
  if (bad) throw new Error(bad);
  const out = await sh(`am start -n ${PKG}/.MainActivity --es maos_server_url '${url}' --es maos_server_key '${key}'`);
  if (/Error/.test(out)) throw new Error('la console n\'a pas reçu le serveur (' + out.split('\n').find((l) => /Error/.test(l)) + ')');
}

// On a phone that already has Magisk (rooted by its owner), maOS gets root
// too: the root keeper (tools/magisk-grant/maos-root.sh) goes where Magisk
// runs it at every boot, and gives root to maOS now and after every
// reinstall. Magisk asks once ("Accorder"); the shell's own root is taken
// back at once. Optional: a refusal or no answer only skips it (maOS works
// without), and on other phones nothing happens.
async function giveRoot() {
  if (!phone.magisk) return;
  const keeper = await fetch('../tools/magisk-grant/maos-root.sh', { cache: 'no-store' });
  if (!keeper.ok) return;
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
  $('ask').textContent = 'Le téléphone vous demande une autorisation : touchez « Accorder ».';
  $('ask').hidden = false;
  const out = await sh('su -c "sh /data/local/tmp/maos-setup-root.sh" 2>&1');
  $('ask').hidden = true;
  await sh('rm -f /data/local/tmp/maos-root.sh /data/local/tmp/maos-setup-root.sh');
  debug('root: ' + (out.indexOf('maos-root-ok') !== -1 ? 'given' : 'skipped (' + out.split('\n')[0] + ')'));
}

// Runs [label, async fn] steps one after the other on the progress screen;
// true if one failed (it stops there). Every step can run twice: when the
// cable drops, "Reprendre" reconnects and goes on from the step that stopped
// (done() is then called with the final result).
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
      li.textContent = label + ' : ' + (lost ? 'le téléphone ne répond plus' : (e.message || e));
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
    $('resume-hint').textContent = 'Le téléphone ne répond pas encore. Rebranchez le câble, puis réessayez.';
  } finally {
    $('resume').disabled = false;
  }
});

// -------------------------------------------------------------- Remove ----
// Back to a normal phone: maOS undoes what it set (and, as root, its battery
// script and frozen apps; the root keeper too, unless things are kept), then
// the device owner, the apps put away, the game player it installed and maOS
// itself go. The phone's own home screen comes back.

$('remove').addEventListener('click', async () => {
  const keep = $('keep-files').checked;
  show('step-install');
  $('install-title').textContent = 'maOS s\'en va…';
  $('install-lead').textContent = 'Laissez le téléphone branché.';
  $('to-games').hidden = true;
  const restore = BLOAT[phone.brand];
  const steps = [
    ['La console se met de côté', async () => {
      await sh(`am start -n ${PKG}/.MainActivity --ez maos_uninstall true --ez maos_keep_root ${keep}`);
      await wait(4000);
    }],
    ['Le téléphone redevient normal', async () => {
      await sh(`dpm remove-active-admin ${PKG}/.AdminReceiver >/dev/null 2>&1; true`);
      await sh([
        'pm unhide com.miui.home >/dev/null 2>&1',
        'settings put system accelerometer_rotation 1',
        'settings put system user_rotation 0',
        'wm set-fix-to-user-rotation default',
        'true',
      ].join('; '));
      if (restore) await sh(restore.map((p) => `cmd package install-existing ${p} >/dev/null 2>&1`).join('; ') + '; true');
    }],
    ['Retrait de maOS', async () => {
      await sh(`pm uninstall ${RETROARCH} >/dev/null 2>&1; true`);   // the game player older maOS installed
      // Android deletes maOS's own folder with it: games, art, saves and the
      // config kept go to the shared folder first; a new install brings them back.
      if (keep) {
        await sh(`mkdir -p ${MAOS_DIR}; for d in roms art saves; do [ -d ${GAMES_DIR}/$d ] && mkdir -p ${MAOS_DIR}/$d && cp -r ${GAMES_DIR}/$d/. ${MAOS_DIR}/$d/; done; ` +
          `[ -f ${GAMES_DIR}/config.json ] && cp ${GAMES_DIR}/config.json ${MAOS_DIR}/; true`);
      }
      const out = await sh(`pm uninstall ${PKG}`);
      if (out.indexOf('Success') === -1 && (await sh(`pm list packages ${PKG}`)).indexOf(PKG) !== -1) {
        throw new Error('le téléphone a refusé, réessayez');
      }
      if (!keep) await sh(`rm -rf ${MAOS_DIR}`);
    }],
  ];
  const done = (failed) => {
    if (failed) {
      $('install-title').textContent = 'Le retrait s\'est arrêté';
      $('install-lead').textContent = '';
      return;
    }
    phone.maos = null;
    $('install-title').textContent = 'C\'est fait';
    $('install-lead').textContent = 'Le téléphone est redevenu un téléphone normal. Vous pouvez débrancher le câble.';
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
  await sh(`mkdir -p ${GAMES_DIR}/roms ${GAMES_DIR}/art`);
  for (const file of files) {
    const ext = file.name.split('.').pop().toLowerCase();
    const name = cleanName(file.name);
    const id = slug(name);
    const li = logLine('games-log', `${name}…`);
    try {
      if (GAME_EXTENSIONS.includes(ext)) {
        await push(file, `${GAMES_DIR}/roms/${id}.${ext}`);
        config.games[id] = Object.assign(config.games[id] || {}, { name });
      } else if (ext === 'png') {
        await push(file, `${GAMES_DIR}/art/${id}.png`);
      } else {
        throw new Error('ce n\'est pas un jeu que la console sait lancer');
      }
      li.textContent = ext === 'png' ? `Image de ${name}` : name;
      li.className = 'ok';
    } catch (e) {
      li.textContent = `${file.name} : ${e.message || e}`;
      li.className = 'err';
    }
  }
  await writeConfig();
  await sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`);   // maOS reads its library again
  logLine('games-log', 'C\'est fait : les jeux sont sur la console.', 'ok');
}
