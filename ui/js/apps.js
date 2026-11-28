// apps.js: the maOS Store catalog.
//
// Every app listed here appears in the Store. "Installing" one only adds it to
// the home shelf and the library (remembered on the console): nothing is
// downloaded, the app already ships with maOS.
//
// Each app:
//   id           unique identifier
//   name         shown above the shelf and in the Store
//   category     short label in the Store ("Robot", "Jeu"...)
//   size         size shown in the Store (for show)
//   description  one or two sentences for the Store page
//   colors       two colors for the tile gradient
//   icon         inline SVG drawn in white on the tile
//   open         'url'   -> opens `url` full screen
//                'soon'  -> placeholder screen
//   preinstalled true -> already installed on a new console
//
// Apps are configured here only (nothing is set up on the console): add or
// change an app, then publish a new maOS version and every console gets it.

window.MAOS_APPS = [
  {
    id: 'visior',
    name: 'Visior',
    category: 'Robot',
    size: '8 Mo',
    description: 'Le robot de Noël caché dans une bouteille de Visior. Change son visage, fais-lui jouer des mélodies et découvre-le en 3D.',
    preinstalled: true,
    colors: ['#ff8a8a', '#ff5d73'],
    // The Visior server runs on the home PC (Yhaourt/visior, website/serve.ps1).
    // Until its address is known, the tile shows a placeholder.
    open: 'soon',
    url: '',
    icon: `<svg viewBox="0 0 64 64" fill="none">
      <rect x="12" y="10" width="40" height="44" rx="14" fill="white" opacity=".95"/>
      <rect x="20" y="22" width="8" height="9" rx="3" fill="#ff5d73"/>
      <rect x="36" y="22" width="8" height="9" rx="3" fill="#ff5d73"/>
      <path d="M22 40c3 4 7 6 10 6s7-2 10-6" stroke="#ff5d73" stroke-width="4" stroke-linecap="round"/>
    </svg>`,
  },
];

// Empty slots shown after the installed apps, so the shelf keeps its shape.
window.MAOS_EMPTY_SLOTS = 4;
