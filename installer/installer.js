// installer.js: the maOS installer. Talks to the phone from the browser over
// WebUSB with the Tango libraries (ya-webadb, MIT), loaded from a CDN at
// fixed versions: no build step, nothing to install.
//
// What it does, like build.ps1 -Install -Kiosk and tools/games.ps1:
//   install maOS (files/maos.apk), make it the home screen and, if wanted, the
//   device owner (kiosk); write /sdcard/maOS/config.json (modules, personal
//   apps, game names); copy the user's games to /sdcard/maOS/roms.
// See docs/INSTALLER.md.

import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';

const PKG = 'com.maos.launcher';
const RETROARCH = 'com.retroarch.aarch64';
const MAOS_DIR = '/sdcard/maOS';
const GAME_EXTENSIONS = ['nes', 'gb', 'gbc', 'md', 'bin', 'gen', 'sms', 'gg'];

const $ = (id) => document.getElementById(id);
const show = (id) => {
  document.querySelectorAll('.step').forEach((s) => { s.hidden = s.id !== id; });
  window.scrollTo(0, 0);
};

let adb = null;                       // the connected phone
let phone = {};                       // what we learnt about it
let config = {};                      // the console's config.json (read, then written)

// ------------------------------------------------------------- Helpers ----

// One shell command (run by the phone's shell), its output as text.
async function sh(command) {
  return (await adb.subprocess.noneProtocol.spawnWaitText([command])).trim();
}

async function push(blob, path) {
  const sync = await adb.sync();
  try {
    await sync.write({ filename: path, file: blob.stream() });
  } finally {
    await sync.dispose();
  }
}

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

// Diagnosis (installer.html?debug): every adb packet exchanged with the phone,
// in the browser console and under the button.
const DEBUG = new URLSearchParams(location.search).has('debug');
function debug(text) {
  console.log('[maOS installer]', text);
  if (DEBUG) logLine('debug-log', text);
}
const commandName = (c) => typeof c === 'number' ? String.fromCharCode(c & 255, (c >> 8) & 255, (c >> 16) & 255, (c >>> 24) & 255) : String(c);
function traced(connection) {
  const readable = connection.readable.pipeThrough(new TransformStream({
    transform(packet, out) { debug('← ' + commandName(packet.command)); out.enqueue(packet); },
  }));
  const tap = new TransformStream({
    transform(chunk, out) {
      const packet = chunk && chunk.value !== undefined ? chunk.value : chunk;   // Consumable or plain
      debug('→ ' + commandName(packet && packet.command));
      out.enqueue(chunk);
    },
  });
  tap.readable.pipeTo(connection.writable).catch((e) => debug('écriture USB : ' + (e.message || e)));
  return { readable, writable: tap.writable };
}

// Diagnosis: talk to the phone over raw WebUSB, no library: send adb's CNXN
// packet by hand and wait for its answer. Tells a USB/driver problem from a
// library one.
async function rawUsbTest() {
  const usb = await navigator.usb.requestDevice({ filters: [{ classCode: 0xff, subclassCode: 0x42, protocolCode: 1 }] });
  debug('test brut : ' + usb.productName);
  await usb.open();
  if (!usb.configuration) await usb.selectConfiguration(1);
  let iface = null, alt = null;
  for (const i of usb.configuration.interfaces) {
    for (const a of i.alternates) {
      if (a.interfaceClass === 0xff && a.interfaceSubclass === 0x42 && a.interfaceProtocol === 1) { iface = i; alt = a; }
    }
  }
  if (!iface) throw new Error('aucune interface adb');
  await usb.claimInterface(iface.interfaceNumber);
  if (iface.alternates.length > 1) await usb.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting);
  const outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
  const inEp = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
  debug(`interface ${iface.interfaceNumber}, sortie ${outEp && outEp.endpointNumber}, entrée ${inEp && inEp.endpointNumber}, paquet ${outEp && outEp.packetSize}`);
  // CNXN, version 0x01000001, max payload 1 MiB, "host::\0"
  const payload = new TextEncoder().encode('host::\0');
  const header = new DataView(new ArrayBuffer(24));
  const CNXN = 0x4e584e43;
  let sum = 0; for (const b of payload) sum += b;
  [CNXN, 0x01000001, 1024 * 1024, payload.length, sum, (CNXN ^ 0xffffffff) >>> 0].forEach((v, i) => header.setUint32(i * 4, v >>> 0, true));
  const t1 = await usb.transferOut(outEp.endpointNumber, header.buffer);
  debug('en-tête envoyé : ' + t1.status + ' ' + t1.bytesWritten + ' octets');
  const t2 = await usb.transferOut(outEp.endpointNumber, payload);
  debug('contenu envoyé : ' + t2.status + ' ' + t2.bytesWritten + ' octets');
  const reply = await Promise.race([
    usb.transferIn(inEp.endpointNumber, 64 * 1024),
    new Promise((_, no) => setTimeout(() => no(new Error('pas de réponse en 8 s')), 8000)),
  ]);
  const cmd = reply.data && reply.data.byteLength >= 4 ? commandName(reply.data.getUint32(0, true)) : '?';
  debug('réponse : ' + reply.status + ', ' + (reply.data ? reply.data.byteLength : 0) + ' octets, commande ' + cmd);
  await usb.close();
}
if (DEBUG) {
  const b = document.createElement('button');
  b.className = 'btn';
  b.textContent = 'Test USB brut';
  b.style.marginLeft = '8px';
  b.addEventListener('click', () => rawUsbTest().catch((e) => debug('test brut : ' + (e.message || e))));
  document.getElementById('connect').after(b);
}

// A line under the button: what is happening, or what went wrong.
function status(text, isError) {
  $('status').textContent = text;
  $('status').classList.toggle('error', !!isError);
}

$('connect').addEventListener('click', async () => {
  $('connect').disabled = true;
  try {
    const device = await AdbDaemonWebUsbDeviceManager.BROWSER.requestDevice();
    if (!device) return;                // the user closed the picker
    status('Connexion au téléphone…');
    const connection = traced(await device.connect());
    debug('USB ouvert : ' + (device.raw.productName || device.serial));
    // The phone asks "Allow USB debugging?" the first time: say so, and after
    // a while, why it may not show (a phone locked in kiosk mode hides it).
    status('Sur le téléphone, acceptez « Autoriser le débogage USB » (cochez « Toujours »).');
    const slow = setTimeout(() => status('Rien ne s\'affiche sur le téléphone ? S\'il est déjà verrouillé sur maOS, ' +
      'passez-le d\'abord en mode maintenance (Paramètres › Maintenance › Basculer), puis recommencez.', true), 15000);
    let transport;
    try {
      transport = await AdbDaemonTransport.authenticate({
        serial: device.serial,
        connection,
        credentialStore: new AdbWebCredentialStore('maOS'),
      });
    } finally {
      clearTimeout(slow);
    }
    status('Lecture du téléphone…');
    adb = new Adb(transport);
    await readPhone();
    show('step-phone');
    status('');
  } catch (e) {
    console.error(e);
    status('Connexion impossible : ' + (e.message || e) + '. Vérifiez le câble et le débogage USB, ' +
      'et fermez tout autre outil Android (adb) sur l\'ordinateur.', true);
  } finally {
    $('connect').disabled = false;
  }
});

async function readPhone() {
  phone.model = await sh('getprop ro.product.model');
  phone.android = await sh('getprop ro.build.version.release');
  phone.maos = (await sh(`dumpsys package ${PKG} | grep -m1 versionName`)).replace(/.*versionName=/, '') || null;
  phone.retroarch = (await sh(`pm list packages ${RETROARCH}`)).indexOf(RETROARCH) !== -1;
  phone.accounts = parseInt(await sh('dumpsys account | grep -c "Account {"'), 10) || 0;
  phone.owner = (await sh('dumpsys device_policy | grep -A2 "Device Owner"')).indexOf(PKG) !== -1;
  try { config = JSON.parse(await sh(`cat ${MAOS_DIR}/config.json 2>/dev/null`)) || {}; } catch (e) { config = {}; }

  const facts = [
    ['Téléphone', phone.model],
    ['Android', phone.android],
    ['maOS', phone.maos ? 'version ' + phone.maos + ' installée' : 'pas encore installé'],
    ['Jeux rétro', phone.retroarch ? 'RetroArch installé' : 'RetroArch absent'],
    ['Mode kiosque', phone.owner ? 'actif' : 'inactif'],
  ];
  $('facts').innerHTML = facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');

  const warnings = [];
  if (parseInt(phone.android, 10) < 10) warnings.push('maOS demande Android 10 ou plus récent.');
  if (!phone.owner && phone.accounts > 0) warnings.push(`Ce téléphone a encore ${phone.accounts} compte(s) : retirez-les (Paramètres › Comptes) pour pouvoir le verrouiller sur maOS.`);
  if (!phone.retroarch) warnings.push('RetroArch n\'est pas installé : les jeux rétro ne se lanceront pas (son installation arrive dans une prochaine version de l\'installateur).');
  $('phone-warn').hidden = !warnings.length;
  $('phone-warn').innerHTML = warnings.map(esc).join('<br>');

  // The modules and apps already chosen on this phone.
  const modules = config.modules || {};
  document.querySelectorAll('[data-module]').forEach((box) => { box.checked = modules[box.dataset.module] !== false; });
  $('kiosk').checked = phone.owner || phone.accounts === 0;
  $('apps').innerHTML = '';
  (config.apps || []).forEach(addAppRow);
}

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
    ].join('; '))],
    ['Configuration de la console', writeConfig],
    ['Verrouillage sur maOS', async () => {
      if (!$('kiosk').checked || phone.owner) return;
      const out = await sh(`dpm set-device-owner ${PKG}/.AdminReceiver`);
      if (out.indexOf('Success') === -1) throw new Error('retirez les comptes du téléphone, puis recommencez (' + out.split('\n')[0] + ')');
      phone.owner = true;
    }],
    ['Démarrage de maOS', () => sh(`am start -n ${PKG}/.MainActivity`)],
  ];
  $('log').innerHTML = '';
  let failed = false;
  for (let i = 0; i < steps.length; i++) {
    const [label, run] = steps[i];
    const li = logLine('log', label + '…');
    try {
      await run();
      li.textContent = label;
      li.className = 'ok';
    } catch (e) {
      li.textContent = label + ' : ' + (e.message || e);
      li.className = 'err';
      failed = true;
      break;
    }
    $('bar').style.width = Math.round((i + 1) / steps.length * 100) + '%';
  }
  $('install-title').textContent = failed ? 'L\'installation s\'est arrêtée' : 'maOS est installé';
  $('to-games').hidden = failed || !config.modules.retro;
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
  logLine('games-log', 'Redémarrez maOS (Paramètres › Système, ou la veille) pour voir les nouveaux jeux.');
}
