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
