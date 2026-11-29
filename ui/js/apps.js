// apps.js: the maOS Boutique catalog.
//
// Every app listed here appears in the Boutique. "Installing" one only adds it to
// the home shelf (for the whole console): nothing is
// downloaded, the app already ships with maOS.
//
// Each app:
//   id           unique identifier
//   name         shown above the shelf and in the Boutique
//   category     short label in the Boutique ("Compagnon", "Jeu"...)
//   size         size shown in the Boutique (for show)
//   colors       two colors for the tile gradient
//   icon         inline SVG drawn in white on the tile; its viewBox is the
//                smallest square around the drawing, so every icon looks the same size
//   open         'url'   -> opens `url` full screen
//                'soon'  -> placeholder screen
//                'store' -> opens the Boutique page
//                'cast'  -> opens the Diffusion page (TV)
//                'game'  -> retro game: RetroArch starts `game.rom` (a file in
//                           /sdcard/maOS/roms on the console) with the
//                           `game.core` emulator (fceumm = NES...)
//   art          box art file in /sdcard/maOS/art on the console (never in maOS),
//                shown on the tile; artPosition: its vertical crop (CSS %)
//   download     free games only (their authors allow redistribution): the
//                Boutique downloads game.rom from { url (https, rom or zip),
//                sha256 (of the rom itself) } into /sdcard/maOS/roms
//   author, license  shown on the game's page (the licence asks for credit)
//   preinstalled true -> already installed on a new console (none for now)
//   system       true -> always installed, cannot be uninstalled, not listed
//                in the Boutique, shown after the other apps
//
// Apps are configured here only (nothing is set up on the console): add or
// change an app, then publish a new maOS version and every console gets it.

window.MAOS_APPS = [
  {
    id: 'elon',
    name: 'Elon',
    category: 'Application',
    size: '8 Mo',
    colors: ['#ff8a8a', '#ff5d73'],
    // Served by the home server (old PC, Yhaourt/elon website/server.py, systemd
    // service "elon"), which drives the robot over USB. Its address comes from
    // the box's DHCP: reserve it there so it never changes.
    open: 'url',
    url: 'http://192.168.1.36:8080/console/',
    icon: `<svg viewBox="10 10 44 44" fill="none">
      <rect x="10" y="10" width="44" height="44" rx="14" fill="white" opacity=".95"/>
      <rect x="20" y="22" width="8" height="9" rx="3" fill="#ff5d73"/>
      <rect x="36" y="22" width="8" height="9" rx="3" fill="#ff5d73"/>
      <path d="M22 40c3 4 7 6 10 6s7-2 10-6" stroke="#ff5d73" stroke-width="4" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'pacman',
    name: 'Pac-Man',
    category: 'NES',
    size: '24 Ko',
    colors: ['#ffd84d', '#ffab1f'],
    open: 'game',
    game: { core: 'fceumm', rom: 'pacman.nes' },
    art: 'pacman.png', artPosition: '20%',   // the title and Pac-Man's face
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <path d="M20 20L37.3 10A20 20 0 1 0 37.3 30z" fill="white" opacity=".95"/>
      <circle cx="19" cy="9.5" r="3" fill="#ffab1f"/>
    </svg>`,
  },
  {
    id: 'zelda',
    name: 'The Legend of Zelda',
    category: 'NES',
    size: '128 Ko',
    colors: ['#7ed492', '#2f9e5a'],
    open: 'game',
    game: { core: 'fceumm', rom: 'zelda.nes' },
    art: 'zelda.png', artPosition: '50%',    // the shield and the title
    icon: `<svg viewBox="-1.75 -3.5 43.5 43.5" fill="none">
      <path d="M17.5 0h5v23h-5z" fill="white" opacity=".95"/>
      <path d="M17.5 0L20 -3.5 22.5 0z" fill="white"/>
      <rect x="9" y="23" width="22" height="5" rx="2.5" fill="white"/>
      <rect x="17" y="28" width="6" height="9" rx="1.5" fill="white" opacity=".85"/>
      <circle cx="20" cy="38" r="2" fill="white"/>
    </svg>`,
  },
  {
    id: 'mario',
    name: 'Super Mario Bros.',
    category: 'NES',
    size: '40 Ko',
    colors: ['#ff7a6b', '#e2352b'],
    open: 'game',
    game: { core: 'fceumm', rom: 'mario.nes' },
    art: 'mario.png', artPosition: '50%',
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect width="40" height="40" rx="7" fill="white" opacity=".95"/>
      <path d="M14.5 15a5.5 5.5 0 1 1 8.2 4.8c-1.6.9-2.7 1.8-2.7 3.7v1" stroke="#e2352b" stroke-width="4.2" stroke-linecap="round"/>
      <circle cx="20" cy="31" r="2.6" fill="#e2352b"/>
    </svg>`,
  },
  {
    id: 'tetris',
    name: 'Tetris',
    category: 'Game Boy',
    size: '32 Ko',
    colors: ['#a58bff', '#6a4ee0'],
    open: 'game',
    game: { core: 'gambatte', rom: 'tetris.gb' },
    art: 'tetris.png',
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect x="0" y="0" width="12.5" height="12.5" rx="3" fill="white"/>
      <rect x="13.75" y="0" width="12.5" height="12.5" rx="3" fill="white"/>
      <rect x="27.5" y="0" width="12.5" height="12.5" rx="3" fill="white"/>
      <rect x="13.75" y="13.75" width="12.5" height="12.5" rx="3" fill="white"/>
      <rect x="13.75" y="27.5" width="12.5" height="12.5" rx="3" fill="white" opacity=".7"/>
    </svg>`,
  },
  {
    id: 'sonic',
    name: 'Sonic the Hedgehog',
    category: 'Mega Drive',
    size: '512 Ko',
    colors: ['#5ba8ff', '#1f5fd6'],
    open: 'game',
    game: { core: 'genesis_plus_gx', rom: 'sonic.md' },
    art: 'sonic.png', artPosition: '55%',   // Sonic and the title
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <circle cx="20" cy="20" r="16.5" stroke="white" stroke-width="7"/>
      <path d="M13 9.5a12.5 12.5 0 0 1 14 0" stroke="#1f5fd6" stroke-width="3" stroke-linecap="round" opacity=".5"/>
    </svg>`,
  },
  // ---- Free games: their authors allow redistribution (licence below); the
  // Boutique downloads them from the author's own release (see `download`).
  {
    id: 'croom',
    name: 'Concentration Room',
    category: 'NES',
    size: '24 Ko',
    author: 'Damian Yerrick',
    license: 'GPL-3.0',
    source: 'github.com/pinobatch/croom-nes',
    colors: ['#ff9ad5', '#d65db1'],
    open: 'game',
    game: { core: 'fceumm', rom: 'croom.nes' },
    download: { url: 'https://github.com/pinobatch/croom-nes/releases/download/v0.02a/croom.nes' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect x="2" y="6" width="16" height="22" rx="4" fill="white" opacity=".95" transform="rotate(-8 10 17)"/>
      <rect x="22" y="12" width="16" height="22" rx="4" fill="white" transform="rotate(8 30 23)"/>
      <circle cx="30" cy="23" r="3.4" fill="#d65db1"/>
    </svg>`,
  },
  {
    id: 'rfk',
    name: 'robotfindskitten',
    category: 'NES',
    size: '32 Ko',
    author: 'Damian Yerrick',
    license: 'zlib',
    source: 'github.com/pinobatch/rfk-nes',
    colors: ['#5fd3c4', '#1fa39a'],
    open: 'game',
    game: { core: 'fceumm', rom: 'robotfindskitten.nes' },
    download: { url: 'https://github.com/pinobatch/rfk-nes/releases/download/v0.10/robotfindskitten.nes' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <path d="M4 14V2l9 7h14l9-7v12a16 16 0 0 1-32 0z" fill="white" opacity=".95"/>
      <circle cx="14" cy="19" r="2.6" fill="#1fa39a"/>
      <circle cx="26" cy="19" r="2.6" fill="#1fa39a"/>
      <path d="M17 26c1.6 1.6 4.4 1.6 6 0" stroke="#1fa39a" stroke-width="2.6" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'thwaite',
    name: 'Thwaite',
    category: 'NES',
    size: '24 Ko',
    author: 'Damian Yerrick',
    license: 'GPL-3.0',
    source: 'github.com/pinobatch/thwaite-nes',
    colors: ['#6f7fb8', '#2c3a66'],
    open: 'game',
    game: { core: 'fceumm', rom: 'thwaite.nes' },
    download: { url: 'https://github.com/pinobatch/thwaite-nes/releases/download/v0.04/thwaite.nes' },
    icon: `<svg viewBox="0 0 40 40" fill="none" stroke="white" stroke-width="3.6" stroke-linecap="round">
      <path d="M20 4v8M20 28v8M4 20h8M28 20h8M8.7 8.7l5.6 5.6M25.7 25.7l5.6 5.6M8.7 31.3l5.6-5.6M25.7 14.3l5.6-5.6"/>
      <circle cx="20" cy="20" r="3.4" fill="white" stroke="none"/>
    </svg>`,
  },
  {
    id: 'tobu',
    name: 'Tobu Tobu Girl',
    category: 'Game Boy',
    size: '256 Ko',
    author: 'Tangram Games',
    license: 'MIT, CC-BY 4.0',
    source: 'github.com/SimonLarsen/tobutobugirl',
    colors: ['#ffb36b', '#ff7a45'],
    open: 'game',
    game: { core: 'gambatte', rom: 'tobu.gb' },
    download: { url: 'https://raw.githubusercontent.com/gbdev/database/eee749dcd38052be3cb00a47ca03690603eb163e/entries/tobutobugirl/tobu.gb' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <path d="M20 2l12 14h-7v10H15V16H8z" fill="white" opacity=".95"/>
      <rect x="15" y="30" width="10" height="3.5" rx="1.75" fill="white" opacity=".8"/>
      <rect x="15" y="36" width="10" height="3" rx="1.5" fill="white" opacity=".55"/>
    </svg>`,
  },
  {
    id: 'libbet',
    name: 'Libbet and the Magic Floor',
    category: 'Game Boy',
    size: '32 Ko',
    author: 'Damian Yerrick, d\'après Martin Korth',
    license: 'zlib',
    source: 'github.com/pinobatch/libbet',
    colors: ['#a7dd6f', '#5aa83a'],
    open: 'game',
    game: { core: 'gambatte', rom: 'libbet.gb' },
    download: { url: 'https://github.com/pinobatch/libbet/releases/download/v0.08/libbet.gb' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect x="0" y="0" width="12" height="12" rx="3" fill="white"/>
      <rect x="14" y="0" width="12" height="12" rx="3" fill="white" opacity=".5"/>
      <rect x="28" y="0" width="12" height="12" rx="3" fill="white"/>
      <rect x="0" y="14" width="12" height="12" rx="3" fill="white" opacity=".5"/>
      <rect x="14" y="14" width="12" height="12" rx="3" fill="white"/>
      <rect x="28" y="14" width="12" height="12" rx="3" fill="white" opacity=".5"/>
      <rect x="0" y="28" width="12" height="12" rx="3" fill="white"/>
      <rect x="14" y="28" width="12" height="12" rx="3" fill="white" opacity=".5"/>
      <rect x="28" y="28" width="12" height="12" rx="3" fill="white"/>
    </svg>`,
  },
  {
    id: '2048',
    name: '2048',
    category: 'Game Boy',
    size: '32 Ko',
    author: 'Sanqui',
    license: 'zlib',
    source: 'github.com/Sanqui/2048-gb',
    colors: ['#f6c25b', '#e39a2b'],
    open: 'game',
    game: { core: 'gambatte', rom: '2048.gb' },
    download: { url: 'https://raw.githubusercontent.com/gbdev/database/eee749dcd38052be3cb00a47ca03690603eb163e/entries/2048gb/2048.gb' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect width="40" height="40" rx="8" fill="white" opacity=".95"/>
      <text x="20" y="25.5" text-anchor="middle" font-family="Inter, sans-serif" font-size="13" font-weight="700" fill="#e39a2b">2048</text>
    </svg>`,
  },
  {
    id: 'waternet',
    name: 'Waternet',
    category: 'Game Boy',
    size: '32 Ko',
    author: 'Willems Davy',
    license: 'MIT',
    source: 'github.com/joyrider3774/waternet',
    colors: ['#5ee0e6', '#18a6b8'],
    open: 'game',
    game: { core: 'gambatte', rom: 'waternet.gbc' },
    download: { url: 'https://raw.githubusercontent.com/gbdev/database/6c488eaa5ca687f3bc4772067c9aae967afd8a50/entries/waternet/waternet.gbc',
      sha256: '76bfa37e0db237d5d50a3084fca9a876592aaabfd6a9533adadd2d356998423d' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <path d="M20 2C20 2 7 17 7 26a13 13 0 0 0 26 0C33 17 20 2 20 2z" fill="white" opacity=".95"/>
      <path d="M14 27a6 6 0 0 0 6 6" stroke="#18a6b8" stroke-width="3" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'ucity',
    name: 'µCity',
    category: 'Game Boy',
    size: '128 Ko',
    author: 'Antonio Niño Díaz',
    license: 'GPL-3.0, CC BY-SA 4.0',
    source: 'codeberg.org/SkyLyrac/ucity',
    colors: ['#a0a9b8', '#5d6778'],
    open: 'game',
    game: { core: 'gambatte', rom: 'ucity.gbc' },
    download: { url: 'https://codeberg.org/SkyLyrac/ucity/releases/download/v1.3/ucity.gbc',
      sha256: '9422ee2ca7b7ea1d46b58b2a429fff3f354dfd3e732dee1e7ae6220f148ce6e0' },
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect x="2" y="16" width="11" height="24" rx="2.5" fill="white" opacity=".8"/>
      <rect x="15" y="2" width="11" height="38" rx="2.5" fill="white"/>
      <rect x="28" y="10" width="10" height="30" rx="2.5" fill="white" opacity=".9"/>
    </svg>`,
  },
  {
    id: 'store',
    name: 'Boutique',
    category: 'Système',
    system: true,
    open: 'store',
    colors: ['#5ccbf2', '#2f8fe0'],
    icon: `<svg viewBox="10.375 9.75 43.25 43.25" fill="none">
      <path d="M14 22h36l-2.6 26.4A5 5 0 0 1 42.4 53H21.6a5 5 0 0 1-5-4.6z" fill="white" opacity=".95"/>
      <path d="M24 29v-9a8 8 0 0 1 16 0v9" stroke="white" stroke-width="4.5" stroke-linecap="round"/>
      <circle cx="24" cy="29" r="2.6" fill="#2f8fe0"/>
      <circle cx="40" cy="29" r="2.6" fill="#2f8fe0"/>
    </svg>`,
  },
  {
    id: 'cast',
    name: 'Diffusion',
    category: 'Système',
    system: true,
    open: 'cast',                      // the console's screen on a TV (cast.js)
    colors: ['#b18cff', '#7a55e6'],
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect x="1.5" y="5" width="37" height="24" rx="5" stroke="white" stroke-width="4"/>
      <path d="M13 36h14" stroke="white" stroke-width="4" stroke-linecap="round"/>
      <path d="M14.5 21.5a7.5 7.5 0 0 1 11 0M10.5 17.5a13 13 0 0 1 19 0" stroke="white" stroke-width="3.2" stroke-linecap="round" opacity=".9"/>
    </svg>`,
  },
];

// Empty slots shown after the installed apps, so the shelf keeps its shape.
window.MAOS_EMPTY_SLOTS = 3;
