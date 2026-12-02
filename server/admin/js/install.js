// install.js: installing, repairing and removing maOS by cable, for maOS
// Admin (docs/MPACK.md, step 4c-2). The installer's steps (installer/
// installer.js, docs/INSTALLER.md), without its page: each step is
// [label, async fn], run by the page that shows them. Like build.ps1
// -Install -Kiosk: maOS installed, home screen, permissions, settings put
// back at every start, root kept (on a phone that has Magisk), device owner
// (the phone shows only maOS), maybe linked to the family's server.

import { BLOAT } from './brands.js';

export const PKG = 'com.maos.launcher';
const RETROARCH = 'com.retroarch.aarch64';
const MAOS_DIR = '/sdcard/maOS';                                   // the old shared folder (and the shelter on uninstall)
export const FILES = '/sdcard/Android/data/com.maos.launcher/files';  // maOS's own folder

// How to let the computer in (developer options, USB debugging), per brand,
// in the words the phone itself uses.
export const HOWTO = {
  xiaomi: [
    'Connectez le téléphone à votre <b>Wi-Fi</b> (Paramètres › Wi-Fi) : la console en aura besoin, et elle le gardera.',
    'Sur le téléphone, ouvrez <b>Paramètres › À propos du téléphone</b>, puis touchez <b>7 fois</b> « Version MIUI » (ou « Version de HyperOS »), jusqu\'au message « Vous êtes maintenant développeur ».',
    'Revenez à <b>Paramètres › Paramètres supplémentaires › Options pour les développeurs</b>.',
    'Activez <b>Débogage USB</b>, <b>Installer via USB</b> et <b>Débogage USB (paramètres de sécurité)</b>. Pour ces deux derniers, Xiaomi demande un <b>compte Mi</b> connecté : connectez-en un le temps de les activer.',
    'Puis <b>déconnectez le compte Mi</b> : les options restent activées, et la console ne doit garder aucun compte.',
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

// What the install needs to know about the phone (beyond cable.js's state).
export async function readForInstall(sh) {
  const p = {};
  p.brand = (await sh('getprop ro.product.manufacturer')).toLowerCase();
  p.accounts = parseInt(await sh('dumpsys account | grep -c "Account {"'), 10) || 0;
  p.magisk = (await sh('pm list packages com.topjohnwu.magisk')).includes('magisk') && (await sh('command -v su')).length > 0;
  try { p.config = JSON.parse(await sh(`cat ${FILES}/config.json 2>/dev/null || cat ${MAOS_DIR}/config.json 2>/dev/null`)) || {}; } catch (e) { p.config = {}; }
  return p;
}

// What stops the install, in plain words, or ''.
export function installProblem(phone, kiosk) {
  if (phone.android && parseInt(phone.android, 10) < 10) return 'Ce téléphone est un peu trop ancien pour maOS : il lui faut Android 10 ou plus récent.';
  if (kiosk && !phone.owner && phone.accounts > 0) {
    return `Avant d'installer, retirez ${phone.accounts > 1 ? 'les ' + phone.accounts + ' comptes' : 'le compte'} du téléphone ` +
      '(Google, Xiaomi…) : Paramètres › Comptes, ouvrez chaque compte, puis « Supprimer le compte ». Vos photos et contacts restent sur les serveurs de ces comptes.';
  }
  return '';
}

// Android's refusals, in plain words.
function installError(out) {
  if (/USER_RESTRICTED/.test(out)) return 'le téléphone a refusé. Dans Options pour les développeurs, activez « Installer via USB » (sur Xiaomi, avec un compte Mi connecté le temps de l\'activer), puis réessayez';
  if (/INSUFFICIENT_STORAGE/.test(out)) return 'le téléphone est plein : libérez un peu de place, puis réessayez';
  return 'le téléphone a refusé (' + (out.split('\n')[0] || 'sans raison') + ')';
}

/**
 * The install's steps (also "Réparer": the same over an installed maOS,
 * nothing is lost). env: {sh, push, phone (cable.js's state + readForInstall),
 * kiosk, modules ({retro, freeGames, cast}), server ({url, key} or null),
 * apk (where maos.apk is), keeper (where maos-root.sh is), ask (a message
 * for the person, or '')}.
 */
export function installSteps(env) {
  const { sh, push, phone } = env;
  let apk;
  return [
    ['Téléchargement de maOS', async () => {
      const r = await fetch(env.apk, { cache: 'no-store' });
      if (!r.ok) throw new Error('maOS est introuvable sur ce site, réessayez plus tard');
      apk = await r.blob();
    }],
    ['Copie sur le téléphone', () => push(apk, '/data/local/tmp/maos.apk')],
    ['Installation de maOS', async () => {
      // The APK stays until it is in: "Reprendre" after a refusal installs it again.
      const out = await sh('pm install -r -t /data/local/tmp/maos.apk');
      if (!out.includes('Success')) throw new Error(installError(out));
      await sh('rm -f /data/local/tmp/maos.apk');
    }],
    ['Réglages du téléphone', async () => {
      await sh([
        `cmd package set-home-activity ${PKG}/.MainActivity`,
        `pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`,
        `pm grant ${PKG} android.permission.READ_EXTERNAL_STORAGE`,
        `pm grant ${PKG} android.permission.WRITE_EXTERNAL_STORAGE`,
        `pm grant ${PKG} android.permission.CAMERA`,
        'settings put secure location_mode 3',
        'settings put system accelerometer_rotation 0',
        'settings put system user_rotation 1',
        'wm set-fix-to-user-rotation enabled 2>/dev/null',
        `pm grant ${PKG} android.permission.WRITE_SECURE_SETTINGS`,
        `appops set ${PKG} WRITE_SETTINGS allow`,
        'true',
      ].join('; '));
      // Games, art and saves kept from an earlier maOS (or the old shared folder): into maOS's own folder.
      await sh(`mkdir -p ${FILES}; for d in roms art saves; do [ -d ${MAOS_DIR}/$d ] && mkdir -p ${FILES}/$d && cp -rn ${MAOS_DIR}/$d/. ${FILES}/$d/; done; true`);
      const config = Object.assign({}, phone.config || {}, { modules: env.modules });
      await push(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }), `${FILES}/config.json`);
    }],
    // A phone with Magisk (rooted by its owner): maOS gets root too, kept
    // after any reinstall (tools/magisk-grant/maos-root.sh). Optional.
    ['Dernière touche', async () => {
      if (!phone.magisk) return;
      const keeper = await fetch(env.keeper, { cache: 'no-store' });
      if (!keeper.ok) return;
      await push(await keeper.blob(), '/data/local/tmp/maos-root.sh');
      await push(new Blob([[
        'mkdir -p /data/adb/service.d',
        'cp /data/local/tmp/maos-root.sh /data/adb/service.d/maos-root.sh',
        'chmod 755 /data/adb/service.d/maos-root.sh',
        'kill $(cat /data/adb/maos-root.pid 2>/dev/null) 2>/dev/null',
        '(setsid sh /data/adb/service.d/maos-root.sh </dev/null >/dev/null 2>&1 &)',
        'magisk --sqlite "DELETE FROM policies WHERE uid=2000"',
        'echo maos-root-ok', '',
      ].join('\n')], { type: 'text/plain' }), '/data/local/tmp/maos-setup-root.sh');
      env.ask('Le téléphone vous demande une autorisation : touchez « Accorder ».');
      await sh('su -c "sh /data/local/tmp/maos-setup-root.sh" 2>&1');
      env.ask('');
      await sh('rm -f /data/local/tmp/maos-root.sh /data/local/tmp/maos-setup-root.sh');
    }],
    ['Le téléphone devient une console', async () => {
      if (!env.kiosk || phone.owner) return;
      const out = await sh(`dpm set-device-owner ${PKG}/.AdminReceiver`);
      if (!out.includes('Success')) throw new Error('le téléphone a encore un compte : retirez-le (Paramètres › Comptes), puis réessayez');
      phone.owner = true;
    }],
    ['Relier au serveur de la famille', async () => {
      if (!env.server) return;
      const out = await sh(`am start -n ${PKG}/.MainActivity --es maos_server_url '${env.server.url}' --es maos_server_key '${env.server.key}'`);
      if (/Error/.test(out)) throw new Error('la console n\'a pas reçu le serveur');
    }],
    ['Démarrage de la console', async () => {
      await sh(`am start -n ${PKG}/.MainActivity --ez maos_reload true`);
      phone.online = (await sh('ping -c 1 -W 3 1.1.1.1 >/dev/null 2>&1 && echo yes')) === 'yes';
    }],
  ];
}

// Back to a normal phone: maOS undoes what it set (and, as root, its own
// changes), then the device owner, the apps put away, the game player older
// maOS installed and maOS itself go. keep: games, saves and settings kept in
// /sdcard/maOS for a later maOS.
export function removeSteps(env, keep) {
  const { sh, phone } = env;
  const restore = BLOAT[phone.brand];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return [
    ['La console se met de côté', async () => {
      await sh(`am start -n ${PKG}/.MainActivity --ez maos_uninstall true --ez maos_keep_root ${keep}`);
      await wait(4000);
    }],
    ['Le téléphone redevient normal', async () => {
      await sh(`dpm remove-active-admin ${PKG}/.AdminReceiver >/dev/null 2>&1; true`);
      await sh(['pm unhide com.miui.home >/dev/null 2>&1', 'settings put system accelerometer_rotation 1',
        'settings put system user_rotation 0', 'wm set-fix-to-user-rotation default 2>/dev/null', 'true'].join('; '));
      if (restore) await sh(restore.map((p) => `cmd package install-existing ${p} >/dev/null 2>&1`).join('; ') + '; true');
    }],
    ['Retrait de maOS', async () => {
      await sh(`pm uninstall ${RETROARCH} >/dev/null 2>&1; true`);
      if (keep) {
        await sh(`mkdir -p ${MAOS_DIR}; for d in roms art saves; do [ -d ${FILES}/$d ] && mkdir -p ${MAOS_DIR}/$d && cp -r ${FILES}/$d/. ${MAOS_DIR}/$d/; done; ` +
          `[ -f ${FILES}/config.json ] && cp ${FILES}/config.json ${MAOS_DIR}/; true`);
      }
      const out = await sh(`pm uninstall ${PKG}`);
      if (!out.includes('Success') && (await sh(`pm list packages ${PKG}`)).includes(PKG)) throw new Error('le téléphone a refusé, réessayez');
      if (!keep) await sh(`rm -rf ${MAOS_DIR}`);
    }],
  ];
}
