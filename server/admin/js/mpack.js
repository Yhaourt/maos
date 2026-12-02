// mpack.js: packs (docs/MPACK.md) made in the browser by maOS Admin, as
// tools/make-pack.py does: the packages carried, maybe a lock whose codes are
// made here, shown once, and kept only as hashes.

import { makeCode, codeHash } from './codes.js';
import { makeZip, readZip } from './zip.js';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ITEM = /^([a-z0-9][a-z0-9-]{0,63})\.(mgame|mapp)$/;

// What a package says about itself ({kind, id, name, ...}), or an Error.
export async function readPackage(name, bytes) {
  const m = ITEM.exec(name);
  if (!m) throw new Error(`${name} : un paquet s'appelle <id>.mgame ou <id>.mapp`);
  const kind = m[2] === 'mgame' ? 'game' : 'app';
  let info;
  try {
    const json = readZip(bytes).get(kind === 'game' ? 'game.json' : 'app.json');
    info = JSON.parse(new TextDecoder().decode(await json()));
  } catch (e) {
    throw new Error(`${name} : ce n'est pas un paquet maOS`);
  }
  if (info.id !== m[1] || !info.name) throw new Error(`${name} : son id doit être ${m[1]}, avec un nom`);
  return Object.assign({ kind }, info);
}

// {bytes (the .mpack), codes (their text, to show once)}.
export async function makePack({ id, name, files = [], refs = [], codes = 0, uses = 1, expires = null, show = 'hidden', cover = null, rounds }) {
  if (!ID.test(id || '')) throw new Error("l'id du pack : minuscules, chiffres et tirets");
  if (!String(name || '').trim()) throw new Error("le pack a besoin d'un nom");
  if (!files.length && !refs.length) throw new Error('un pack donne au moins un jeu ou une appli');
  if (!['hidden', 'locked'].includes(show)) throw new Error('show : hidden ou locked');
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new Error('date de fin : AAAA-MM-JJ');
  const items = [];
  for (const f of files) {
    await readPackage(f.name, f.bytes);
    items.push({ file: f.name });
  }
  for (const r of refs) items.push({ id: r.id, kind: r.kind, sha256: r.sha256 });
  const info = { format: 1, id, name: String(name).trim(), items };
  const made = Array.from({ length: codes }, makeCode);
  if (made.length) {
    info.lock = { codes: [], show };
    for (const c of made) info.lock.codes.push({ hash: await codeHash(c, id, rounds), uses });
    if (expires) info.lock.expires = expires;
  }
  const entries = [{ name: 'pack.json', data: JSON.stringify(info, null, 2) }];
  for (const f of files) entries.push({ name: f.name, data: f.bytes, store: true });
  if (cover) entries.push({ name: 'cover.png', data: cover, store: true });
  return { bytes: await makeZip(entries), codes: made };
}
