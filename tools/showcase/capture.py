"""capture.py: maOS's real screens, captured for the showcase (the console in 3D).

The UI (ui/) runs in a browser at the Redmi Note 7's size held sideways
(2340 x 1080 pixels, density 2.75) with a stand-in for the Android bridge
(window.MaOS) that gives a family console: two profiles, homebrew games with
box art drawn for the showcase (covers.json), the G8 Galileo plugged in, the
family's server with two games. Nothing of the console is read or changed.

Screens: home, library, server (the Bibliothèque's "Sur le serveur"),
controllers (Paramètres > Manettes), lock (Veille). Each is written as
<name>.png (2340 x 1080) and, with Pillow, <name>.webp at the showcase's size
(2048 x 945): those replace the showcase's screens/<name>.webp.

Needs Python 3 and Playwright (pip install playwright), Pillow for the .webp
(pip install pillow). Uses the installed Google Chrome, else Playwright's own
Chromium (python -m playwright install chromium), or --chrome <path>.

    python tools/showcase/capture.py                 # into build/showcase/
    python tools/showcase/capture.py --out D:\\shots
"""
import argparse, functools, http.server, json, pathlib, shutil, socketserver, tempfile, threading
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent

args = argparse.ArgumentParser(description=__doc__.split('\n')[0])
args.add_argument('--out', default=str(ROOT / 'build' / 'showcase'), help='folder for the captures')
args.add_argument('--chrome', help='path to a Chrome or Chromium to use')
args = args.parse_args()
OUT = pathlib.Path(args.out)
OUT.mkdir(parents=True, exist_ok=True)

# Size: the phone's panel held sideways, in CSS pixels at its density.
VIEW = {'width': 851, 'height': 393}
DENSITY = 2340 / 851
CUTOUT = '24px'                        # the camera notch on the left (the shell measures it on the phone)
SHOWCASE = (2048, 945)                 # the showcase's screen texture (screens.js)

# A copy of the UI whose art folders are served here (on the console they are
# file:// paths in maOS's folder).
WORK = pathlib.Path(tempfile.mkdtemp(prefix='maos-showcase-'))
UI = WORK / 'ui'
shutil.copytree(ROOT / 'ui', UI)
core = (UI / 'js' / 'core.js').read_text(encoding='utf-8')
for old in ("'file:///storage/emulated/0/Android/data/com.maos.launcher/files/art/'",
            "'file:///storage/emulated/0/Android/data/com.maos.launcher/files/server-art/'"):
    if old not in core:
        raise SystemExit('core.js no longer has ' + old + ': update capture.py')
    core = core.replace(old, "'/art/'")
(UI / 'js' / 'core.js').write_text(core, encoding='utf-8')
(UI / 'art').mkdir(exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(UI)))
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d' % port

# Homebrew games (their authors allow sharing them), as files on the console.
GAMES = [
    {'file': 'tobu-tobu-girl.gb', 'size': 262144, 'info': {'name': 'Tobu Tobu Girl', 'year': '2017', 'players': '1'}},
    {'file': 'thwaite.nes', 'size': 40976, 'info': {'name': 'Thwaite', 'year': '2011', 'players': '1 à 2'}},
    {'file': 'old-towers.md', 'size': 2097152, 'info': {'name': 'Old Towers', 'year': '2019', 'players': '1'}},
    {'file': 'ucity.gbc', 'size': 1048576, 'info': {'name': 'µCity', 'year': '2017', 'players': '1'}},
    {'file': 'concentration-room.nes', 'size': 40976, 'info': {'name': 'Concentration Room', 'year': '2011', 'players': '1 à 2'}},
    {'file': 'libbet.gb', 'size': 65536, 'info': {'name': 'Libbet and the Magic Floor', 'year': '2021', 'players': '1'}},
]
# The family's server: games this console does not have.
SERVER = [
    {'id': 'waternet', 'kind': 'game', 'platform': 'gb', 'file': 'waternet.mgame', 'name': 'Waternet', 'year': '2018', 'players': '1', 'art': True},
    {'id': '2048', 'kind': 'game', 'platform': 'gb', 'file': '2048.mgame', 'name': '2048', 'year': '2014', 'players': '1', 'art': True},
]

# The stand-in for the Android shell (MainActivity's window.MaOS), the
# profiles, and a fixed evening hour, the same on every capture.
BRIDGE = """
(() => {
  const games = %s;
  const now = Date.now();
  window.maosKey = 'k';
  window.MaOS = {
    getBattery: () => JSON.stringify({ level: 80, charging: false }),
    getWifiStatus: () => JSON.stringify({ connected: true, ssid: 'Maison', level: 3 }),
    getWifiLevel: () => 3,
    isWifiAvailable: () => true,
    getConfig: () => JSON.stringify({ modules: { retro: true, apps: true, cast: true } }),
    listGames: () => JSON.stringify(games),
    listApps: () => '[]',
    listSaves: () => JSON.stringify([
      { rom: 'tobu-tobu-girl', kind: 'save', slot: 0, time: now - 26 * 3600e3, size: 8192 },
      { rom: 'tobu-tobu-girl', kind: 'state', slot: -1, time: now - 3 * 3600e3, size: 40000 },
    ]),
    listControllers: () => JSON.stringify({
      connected: ['GameSir G8 Galileo'],
      paired: [{ name: 'Wireless Controller', address: 'AA:BB' }],
      found: [],
    }),
    getServer: () => JSON.stringify({ linked: true, host: 'maison.lan', last: now - 40 * 60e3 }),
    serverLibrary: () => {},
    isRooted: () => true,
    getRootState: () => 'ok',
    getVolume: () => 60,
    getSystemBrightness: () => 0.6,
    getShellVersion: () => '0.4.50',
    getChargeLimit: () => 80,
    getUpdateStatus: () => '{}',
    getCastDisplay: () => '',
    isKioskAvailable: () => true,
    isKioskPaused: () => false,
    ready: () => {}, vibrate: () => {}, setBrightness: () => {}, setVolume: () => {},
    setServerProfiles: () => {}, checkForUpdate: () => {}, power: () => {},
  };
  try {
    if (!localStorage.getItem('maos.profiles')) {
      localStorage.setItem('maos.profiles', JSON.stringify([
        { id: 'leo', name: 'Léo', color: 'orange' },
        { id: 'jade', name: 'Jade', color: 'pink' },
        { id: 'admin', name: 'Admin', color: 'purple', admin: true },
      ]));
      localStorage.setItem('maos.profile', JSON.stringify('leo'));
    }
  } catch (e) {}
  const T = new Date(2026, 10, 30, 18, 42).getTime();
  const D = Date, start = D.now();
  window.Date = class extends D {
    constructor(...a) { super(...(a.length ? a : [T + (D.now() - start)])); }
    static now() { return T + (D.now() - start); }
  };
})();
""" % json.dumps(GAMES)

COVER = """<html><head><style>
  @font-face {{ font-family: Inter; src: url('{base}/fonts/Inter-SemiBold.woff2'); font-weight: 600; }}
  html, body {{ margin: 0; width: 600px; height: 800px; overflow: hidden; }}
  .c {{ position: relative; width: 600px; height: 800px; background: linear-gradient(150deg, {c0}, {c1}); font-family: Inter; color: #fff; }}
  .c::before {{ content: ''; position: absolute; inset: 0; background: radial-gradient(circle at 30% 25%, rgba(255,255,255,.28), transparent 55%); }}
  .d {{ position: absolute; left: 170px; top: 215px; width: 260px; height: 260px; }}
  .d svg {{ width: 100%; height: 100%; filter: drop-shadow(0 14px 18px rgba(0,0,0,.18)); }}
  .t {{ position: absolute; left: 40px; right: 40px; top: 520px; text-align: center; font-weight: 600; font-size: {size}px;
        line-height: 1.02; letter-spacing: -.02em; text-shadow: 0 3px 12px rgba(0,0,0,.15); }}
  .p {{ position: absolute; left: 0; right: 0; top: 40px; text-align: center; font-size: 22px; font-weight: 600; letter-spacing: .18em; opacity: .75; }}
</style></head><body><div class="c"><div class="p">{platform}</div><div class="d">{icon}</div><div class="t">{name}</div></div></body></html>"""


def launch(pw):
    if args.chrome:
        return pw.chromium.launch(executable_path=args.chrome)
    try:
        return pw.chromium.launch(channel='chrome')
    except Exception:
        return pw.chromium.launch()


errors = []
with sync_playwright() as pw:
    browser = launch(pw)

    # Box art for the showcase (600 x 800): the game's drawing and name.
    covers = json.loads((HERE / 'covers.json').read_text(encoding='utf-8'))
    cp = browser.new_page(viewport={'width': 600, 'height': 800})
    for key, c in covers.items():
        cp.set_content(COVER.format(base=BASE, c0=c['colors'][0], c1=c['colors'][1], size=c.get('size', 58),
                                    platform=c['platform'], icon=c['icon'], name=c['name']))
        cp.wait_for_timeout(150)
        cp.screenshot(path=str(UI / 'art' / (key + '.png')))
    cp.close()

    ctx = browser.new_context(viewport=VIEW, device_scale_factor=DENSITY, reduced_motion='reduce', locale='fr-FR')
    ctx.add_init_script(BRIDGE)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'local resource' not in m.text else None)
    page.goto(BASE + '/index.html')
    page.wait_for_timeout(2500)
    page.evaluate("document.documentElement.style.setProperty('--cutout-left', '%s')" % CUTOUT)

    def shot(name):
        page.wait_for_timeout(900)
        page.screenshot(path=str(OUT / (name + '.png')))
        print('  ' + name)

    print('Captures in ' + str(OUT))
    shot('home')

    page.evaluate("""() => {
      maos.openLibrary();
      setTimeout(() => window.maosLibraryEvent(JSON.stringify({ items: %s })), 50);
    }""" % json.dumps(SERVER))
    page.wait_for_timeout(600)
    shot('library')

    # The server's games, Waternet in focus (a pad's ring on it).
    page.evaluate("""() => {
      const list = document.querySelector('.lib-list');
      const group = list.querySelectorAll('.lib-group')[1];
      list.scrollTop = group.offsetTop - list.offsetTop - 8;
      const card = document.querySelector('[data-select="waternet"]');
      card.click();
      card.classList.add('pad-focus');
      document.body.classList.add('pad-mode');
    }""")
    shot('server')
    page.evaluate("document.body.classList.remove('pad-mode'); maos.libraryBack()")
    page.wait_for_timeout(700)

    page.evaluate("maos.openSettings('controllers')")
    shot('controllers')
    page.evaluate("window.maosBack && window.maosBack()")
    page.wait_for_timeout(800)

    # The lock screen covers the notch's side too: the showcase paints the notch over it.
    page.evaluate("document.documentElement.style.setProperty('--cutout-left', '0px')")
    page.evaluate("window.maosScreenOn()")
    shot('lock')
    browser.close()
httpd.shutdown()
shutil.rmtree(WORK, ignore_errors=True)

try:
    from PIL import Image
    for name in ('home', 'library', 'server', 'controllers', 'lock'):
        Image.open(OUT / (name + '.png')).convert('RGB').resize(SHOWCASE, Image.LANCZOS) \
            .save(OUT / (name + '.webp'), 'WEBP', quality=90, method=6)
    print('Showcase screens (.webp, %d x %d) written too' % SHOWCASE)
except ImportError:
    print('No Pillow: .png only (pip install pillow for the showcase\'s .webp)')

if errors:
    print('Errors on the page:\n  ' + '\n  '.join(errors))
