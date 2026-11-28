// apps.js: the apps shown on the maOS home shelf, in order.
//
// Each app:
//   id        unique identifier
//   name      shown above the shelf when the tile is selected
//   colors    two colors for the tile gradient
//   icon      inline SVG drawn in white on the tile
//   open      'url'   -> opens `url` full screen
//             'soon'  -> placeholder screen
//
// Apps are configured here only (nothing is set up on the console): add or
// change an app, then publish a new maOS version and every console gets it.

window.MAOS_APPS = [
  {
    id: 'visior',
    name: 'Visior',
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

// Empty slots shown after the apps, so the shelf keeps its shape.
window.MAOS_EMPTY_SLOTS = 4;
