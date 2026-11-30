// apps.js: what maOS itself offers, the same on every console: its own apps
// (Bibliothèque, Diffusion) and the free games of the Bibliothèque.
//
// The rest belongs to each console and is not written here (see core.js,
// "Catalog"): personal apps and game names come from the console's
// /sdcard/maOS/config.json, personal games from the files in
// /sdcard/maOS/roms (the automatic library).
//
// Each app:
//   id           unique identifier
//   name         shown above the shelf and in the Bibliothèque
//   category     short label in the Bibliothèque ("Application", "NES"...)
//   size         size shown in the Bibliothèque
//   colors       two colors for the tile gradient
//   icon         inline SVG drawn in white on the tile; its viewBox is the
//                smallest square around the drawing, so every icon looks the same size
//   open         'url'   -> opens `url` full screen
//                'soon'  -> placeholder screen
//                'library' -> opens the Bibliothèque page
//                'cast'  -> opens the Diffusion page (TV)
//                'game'  -> retro game: maOS runs `game.rom` (a file in
//                           /sdcard/maOS/roms on the console) with the
//                           `game.core` emulator (fceumm = NES...)
//   cover        its picture shipped with maOS (ui/art/), shown on the tile and
//                in the Bibliothèque
//   art          box art file in maOS's art folder on the console (never in
//                maOS), shown on the tile; artPosition: its vertical crop (CSS %)
//   year, players  shown in the Bibliothèque's panel, with the name and console
//   download     free games only (their authors allow redistribution): the
//                Bibliothèque downloads game.rom from { url (https, rom or zip),
//                sha256 (of the rom itself) } into maOS's games folder
//   author, license, source  the game's credits (kept here, not shown)
//   preinstalled true -> already installed on a new console (none for now)
//   system       true -> always installed, cannot be uninstalled, not listed
//                in the Bibliothèque, shown after the other apps
//
// Change one here, publish a new maOS version, and every console gets it.

window.MAOS_APPS = [
  {
    id: 'library',
    name: 'Bibliothèque',
    category: 'Système',
    system: true,
    open: 'library',                   // every game: install, play, saves, uninstall (library.js)
    colors: ['#5ccbf2', '#2f8fe0'],
    icon: `<svg viewBox="0 0 40 40" fill="none">
      <rect x="2" y="4" width="9" height="32" rx="3" fill="white"/>
      <rect x="14" y="8" width="9" height="28" rx="3" fill="white" opacity=".8"/>
      <rect x="26.5" y="7" width="9" height="30" rx="3" fill="white" opacity=".95" transform="rotate(-14 31 22)"/>
      <path d="M2 38h36" stroke="white" stroke-width="3" stroke-linecap="round"/>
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
