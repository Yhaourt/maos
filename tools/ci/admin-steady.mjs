// admin-steady.mjs: maOS Admin must not jump. Every screen, on a phone and
// a computer, by server and by cable, with answers slowed down: nothing
// already shown may move or change size while data comes (docs/DECISIONS.md,
// "maOS Admin does not jump"). Page errors fail too.
//   node tools/ci/admin-steady.mjs        (needs Playwright and its Chromium)
//
// Two measures: the browser's own (layout-shift entries not caused by a tap),
// and, frame by frame, every block keyed by its text: one that moves or
// resizes is a jump. A new screen replacing the old one (most blocks gone)
// is not.

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, cpSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DELAY = 700;                         // each answer, slowed down
const SERVER_PORT = 8797, CABLE_PORT = 8796;

// The server, with its test data; and maOS Admin's files, served as on GitHub Pages.
const work = mkdtempSync(join(tmpdir(), 'maos-steady-'));
mkdirSync(join(work, 'data'));
const server = spawn('python3', [join(root, 'tools/ci/admin-harness.py'), join(work, 'data'), String(SERVER_PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
const link = await new Promise((ok, no) => {
  let out = '';
  server.stdout.on('data', (d) => { out += d; const m = /http\S+#login=\S+/.exec(out); if (m) ok(m[0]); });
  server.on('exit', (c) => no(new Error('the test server stopped (' + c + ')')));
});
const site = join(work, 'site');
mkdirSync(join(site, 'admin', 'files'), { recursive: true });
copyFileSync(join(root, 'server/admin.html'), join(site, 'admin', 'index.html'));
cpSync(join(root, 'server/admin/js'), join(site, 'admin', 'js'), { recursive: true });
writeFileSync(join(site, 'admin', 'files', 'maos.apk'), 'not an apk');
const statics = spawn('python3', ['-m', 'http.server', String(CABLE_PORT), '-d', site], { stdio: 'ignore' });
await new Promise((ok) => setTimeout(ok, 800));

function observe() {
  window.__shifts = []; window.__jumps = [];
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      if (e.hadRecentInput) continue;
      window.__shifts.push(e.value.toFixed(4) + ' ' + (e.sources || []).map((s) => {
        const n = s.node && (s.node.nodeType === 1 ? s.node : s.node.parentElement);
        return n ? n.tagName.toLowerCase() + ' "' + (n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) + '"' : '?';
      }).join(', '));
    }
  }).observe({ type: 'layout-shift', buffered: true });
  let seen = new Map();
  const tick = () => {
    if (document.body) {
      const now = new Map();
      for (const el of document.querySelectorAll('h1,h2,.card,.row,button,.btn,p,summary,label,input,img')) {
        if (el.closest('nav') || el.closest('.toast')) continue;
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        const k = el.tagName.toLowerCase() + ' "' + (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48) + '"';
        if (!now.has(k)) now.set(k, [r.top + scrollY, r.height, r.left, r.width].map(Math.round));
      }
      // A new screen (most of the blocks before gone) is not a jump.
      let kept = 0;
      for (const k of seen.keys()) if (now.has(k)) kept++;
      if (kept * 2 > seen.size) {
        for (const [k, v] of now) {
          const o = seen.get(k);
          if (o && o.some((x, i) => Math.abs(x - v[i]) > 1)) window.__jumps.push(k + ' ' + o.join(',') + ' → ' + v.join(','));
        }
      }
      seen = now;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

let failed = 0, checked = 0;
async function step(p, name, act) {
  await p.evaluate(() => { window.__shifts = []; window.__jumps = []; });
  await act();
  await p.waitForTimeout(DELAY * 4 + 800);
  const { shifts, jumps } = await p.evaluate(() => ({ shifts: window.__shifts, jumps: [...new Set(window.__jumps)] }));
  checked++;
  if (shifts.length || jumps.length) {
    failed++;
    console.log('FAIL ' + name);
    for (const x of shifts) console.log('    shift ' + x);
    for (const x of jumps.slice(0, 10)) console.log('    jump  ' + x);
  } else console.log('ok   ' + name);
}

const fakeAdb = (delay) => {
  const wait = () => new Promise((ok) => setTimeout(ok, delay / 4));
  window.maosFakeAdb = {
    shell: async (c) => {
      await wait();
      if (c.includes('marketname')) return 'Redmi Note 7';
      if (c.includes('version.release')) return '13';
      if (c.includes('versionName')) return '    versionName=0.4.62';
      if (c.includes('Device Owner')) return 'Device Owner: com.maos.launcher';
      if (c.includes('ls ') && c.endsWith('roms 2>/dev/null')) return 'zelda.nes\nmario.gb';
      return '';
    },
    push: async () => { await wait(); },
  };
};

const browser = await chromium.launch();
const errors = [];
let state;
try {
  for (const [label, device] of [['phone', devices['iPhone 13']], ['computer', { viewport: { width: 1280, height: 900 } }]]) {
    // By server: the first time (nothing kept on this device), then again.
    const ctx = await browser.newContext({ ...device, storageState: state });
    await ctx.route('**/admin/api/**', async (r) => { await new Promise((ok) => setTimeout(ok, DELAY)); r.continue(); });
    const p = await ctx.newPage();
    p.on('dialog', (d) => d.accept()); p.on('pageerror', (e) => errors.push(label + ': ' + e.message));
    await p.addInitScript(observe);
    const tab = (n) => () => p.click('nav button:nth-child(' + n + ')');
    await step(p, label + ', server: sign in, État', () => p.goto(state ? link.split('#')[0] : link));
    state = await ctx.storageState();
    await step(p, label + ', server: Vérifier à nouveau', () => p.click('#again'));
    await step(p, label + ', server: Consoles', tab(2));
    await step(p, label + ', server: a console', () => p.click('.row:has-text("salon")'));
    await step(p, label + ', server: Jeux', tab(3));
    await step(p, label + ', server: a pack', () => p.click('.row:has-text("Noël")'));
    await step(p, label + ', server: Réglages', tab(4));
    await step(p, label + ', server: État again', tab(1));
    await step(p, label + ', server: reload', () => p.reload());
    await ctx.close();

    // By cable, a phone that answers slowly.
    const c2 = await browser.newContext(device);
    const q = await c2.newPage();
    q.on('dialog', (d) => d.accept()); q.on('pageerror', (e) => errors.push(label + ', cable: ' + e.message));
    await q.addInitScript(observe);
    await q.addInitScript(fakeAdb, DELAY);
    await step(q, label + ', cable: open', () => q.goto('http://127.0.0.1:' + CABLE_PORT + '/admin/'));
    await step(q, label + ', cable: Connecter', () => q.click('#plug'));
    await step(q, label + ', cable: Actualiser', () => q.click('#again'));
    await step(q, label + ', cable: Créer un pack', () => q.click('#pack'));
    await c2.close();
  }
} finally {
  await browser.close();
  server.kill(); statics.kill();
}
for (const e of errors) { failed++; console.log('FAIL page error, ' + e); }
console.log(checked + ' screens, ' + failed + ' failure(s)');
process.exit(failed ? 1 : 0);
