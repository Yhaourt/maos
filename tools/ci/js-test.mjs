// js-test.mjs: maOS Admin's browser bricks (server/admin/js) checked with
// Node, which has the same Web Crypto and compression streams as browsers.
//   node tools/ci/js-test.mjs
// The codes against the vectors the server and the console are checked
// against (server/tests/codes.tsv); zips and packs read back by Python's own
// zipfile and the server's rules, and a zip made by Python read here.

import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCode, makeCode, codeHash, codeMatches } from '../../server/admin/js/codes.js';
import { makeZip, readZip, crc32 } from '../../server/admin/js/zip.js';
import { makePack, readPackage } from '../../server/admin/js/mpack.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
let failed = 0, checked = 0;
function check(ok, what) { checked++; if (!ok) { failed++; console.log('FAIL ' + what); } }

// Codes: the shared vectors.
for (const line of readFileSync(join(root, 'server/tests/codes.tsv'), 'utf8').split('\n')) {
  if (!line.trim() || line.startsWith('#')) continue;
  const [typed, norm, pack, stored] = line.split('\t');
  check((normalizeCode(typed) || '-') === norm, 'normalize ' + typed);
  if (norm !== '-') {
    check(await codeHash(typed, pack, 1000) === stored, 'hash ' + typed);
    check(await codeMatches(typed, pack, stored), 'matches ' + typed);
    check(!(await codeMatches(typed, pack + 'x', stored)), 'other pack ' + typed);
  }
}
const made = new Set(Array.from({ length: 300 }, makeCode));
check(made.size === 300 && [...made].every((c) => /^MAOS-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/.test(c)), 'made codes');

// Zip: round trip, and the known CRC32 of "123456789".
check(crc32(new TextEncoder().encode('123456789')) === 0xcbf43926, 'crc32');
const big = new TextEncoder().encode('maOS '.repeat(2000));
const zip = await makeZip([{ name: 'a.txt', data: big }, { name: 'é.bin', data: new Uint8Array([1, 2, 3]), store: true }]);
const back = readZip(zip);
check(new TextDecoder().decode(await back.get('a.txt')()) === 'maOS '.repeat(2000), 'zip deflated round trip');
check((await back.get('é.bin')()).join() === '1,2,3', 'zip stored round trip');
check(zip.length < big.length, 'zip compresses');

// A pack made here, read by Python (its zipfile, the server's code rules).
const game = await makeZip([
  { name: 'game.json', data: JSON.stringify({ format: 1, id: 'tetris', name: 'Tetris', platform: 'gb', rom: 'tetris.gb' }) },
  { name: 'tetris.gb', data: new Uint8Array(4096).fill(7) },
]);
check((await readPackage('tetris.mgame', game)).name === 'Tetris', 'readPackage');
let refused = 0;
for (const bad of [['Tetris.mgame', game], ['zelda.mgame', game], ['tetris.mgame', new Uint8Array(10)]]) {
  try { await readPackage(bad[0], bad[1]); } catch (e) { refused++; }
}
check(refused === 3, 'readPackage refuses bad packages');
const { bytes, codes } = await makePack({ id: 'cadeau', name: 'Un cadeau', files: [{ name: 'tetris.mgame', bytes: game }],
  codes: 2, uses: 3, expires: '2027-01-31', show: 'locked', rounds: 1000 });
const dir = mkdtempSync(join(tmpdir(), 'maos-js-'));
writeFileSync(join(dir, 'cadeau.mpack'), bytes);
const py = `
import importlib.util, json, sys, zipfile, os
spec = importlib.util.spec_from_file_location("m", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
z = zipfile.ZipFile(sys.argv[2]); info = json.loads(z.read("pack.json"))
assert z.testzip() is None
open(os.path.join(sys.argv[4], "tetris.mgame"), "wb").write(z.read("tetris.mgame"))
assert m.read_package(os.path.join(sys.argv[4], "tetris.mgame"), "tetris.mgame")["name"] == "Tetris"
assert info["lock"]["expires"] == "2027-01-31" and info["lock"]["show"] == "locked"
for c, e in zip(sys.argv[3].split(","), info["lock"]["codes"], strict=True):
    assert e["uses"] == 3 and m.code_matches(c, "cadeau", e["hash"]), c
zipfile.ZipFile(os.path.join(sys.argv[4], "py.zip"), "w", zipfile.ZIP_DEFLATED).writestr("hello.txt", "bonjour " * 500)
print("python ok")
`;
const out = execFileSync('python3', ['-I', '-c', py, join(root, 'server/maos-server.py'), join(dir, 'cadeau.mpack'), codes.join(','), dir]).toString();
check(out.includes('python ok'), 'Python reads the pack made here');
const fromPy = readZip(new Uint8Array(readFileSync(join(dir, 'py.zip'))));
check(new TextDecoder().decode(await fromPy.get('hello.txt')()) === 'bonjour '.repeat(500), 'a zip made by Python read here');
const plain = await makePack({ id: 'jeux', name: 'Jeux', files: [{ name: 'tetris.mgame', bytes: game }] });
check(!JSON.parse(new TextDecoder().decode(await readZip(plain.bytes).get('pack.json')())).lock && plain.codes.length === 0, 'plain pack');

console.log(`${checked} checks, ${failed} failure(s)`);
process.exit(failed ? 1 : 0);
