# Design pass: finish what exists (pending work)

The brief for the next piece of work on maOS's interface. Not new ideas or
new screens: the **finish** of the existing "Doux" look (docs/DECISIONS.md),
meaning radii that belong together, sizes that are right, regular spacing and
an overall feeling of cleanliness.

Asked by the owner on 2026-11-30, after rejecting mockups of new features
(ambient colour, generated covers, dark mode): "en terme d'arrondis, de
taille, de cleaness globale, d'espacements".

## Audit (every screen captured on the console, UI 0.9.46)

Screens looked at: home, settings (profiles, Wi-Fi, screen, system), Boutique,
Diffusion (cast), profile picker.

1. **Too many lines.** A hairline under every page header, a vertical one
   between the settings menu and its content, one under each setting row,
   separators between clock, Wi-Fi and battery in the status bar. It reads
   like an admin form.
2. **Radii without a family.** Tiles (about 22 % of their size), Boutique
   cards (about 45 px), the selected settings item (about 22 px), the
   segmented control, pills, the round back button: each has its own. The
   selection ring is not always concentric with the shape it surrounds.
3. **Control sizes scattered.** Back button (about 80 px circle), dock
   buttons (about 100 px), play disc (about 70 px), profile chip: four round
   sizes. `--h-btn` / `--h-btn-s` exist but are not applied everywhere.
4. **Irregular spacing.** Gap from the page header to the content: about
   50 px in Paramètres, 100 px in Boutique, 60 px in Diffusion. Section labels
   are spaced differently from page to page.
5. **Actions that look like values.** "Vérifier", "Redémarrer", "Éteindre",
   "Recommencer" are grey text like a setting's value, not buttons. The label
   "Console" appears on two rows in a row. In the slider row, icons are small
   next to the text and the slider's height differs from the segmented
   control's.
6. **Home crowded by empty slots.** 14 outlined empty tiles dominate the
   screen next to 2 real apps; it looks unfinished. The play disc and the
   app's name are not sized like the dock buttons.
7. **Boutique cards collide** (fixed in 0.9.47, the Bibliothèque). "robotfindskitten" runs over the cat
   illustration; the title and button sit at a different height in each card
   depending on title length; too much room between the header and the first
   section label ("NES").
   (Profile picker is fine; only the lock badge overlaps the avatar.)

## What to do

Use the existing tokens in `ui/css/maos.css` (`--s1`…`--s5`, `--r-s`,
`--r-m`, `--r-l`, `--radius-tile`, `--radius-pill`, `--h-btn`, `--h-btn-s`)
and colours in `ui/css/brand.css`; tighten them rather than add new ones.

1. **Lines → surfaces.** Remove the header line, the settings column line,
   the row separators and the status bar separators. Group setting rows into
   white rounded cards (`--surface`, `--r-m`) on the page background;
   separation comes from space and surfaces, as on the home.
2. **Three radii** (small, medium, large) scaled to the element, plus the
   pill. Rings and outlines are **concentric**: outer radius = inner radius +
   offset.
3. **Two button sizes** for all of maOS (`--h-btn`, `--h-btn-s`), round ones
   included (back, dock, play disc, profile chip).
4. **One page header** (same height, same title size, same back button) and
   the same gap before the content on every page; one rule for section
   labels.
5. **Actions are buttons**: small rounded buttons (`--h-btn-s`) for Vérifier,
   Redémarrer, Éteindre, Recommencer; distinct labels instead of "Console"
   twice; settings icons and the slider sized to the row.
6. **Quiet empty slots**: a very light fill (`--surface-2` or less), no
   outline, so real tiles stand out. Play disc and name matched to the dock.
7. **Fixed Boutique card layout**: illustration in a reserved corner, title
   and button aligned at the bottom left, never overlapping; header-to-first
   label gap from the spacing scale. Move the profile lock badge off the
   avatar.

Stay inside "Doux": add nothing, clean and align.

## How to check

On the console (crDroid, WebView 156): open each screen with
`adb shell input tap X Y`, capture with `adb shell screencap -p /sdcard/x.png`
then `adb pull` (do not redirect binary output in PowerShell, it corrupts the
PNG; in Git Bash prefix adb commands with `MSYS_NO_PATHCONV=1`). Compare
before/after for every screen listed above, including quick open/close of
pages (the tile ↔ page morph in `ui/js/core.js` must not flicker).
In a browser, `ui/` can also be served locally for a first look, but the
console is the reference.

## When done

- Publish the UI as **0.9.47** (stay in 0.9.x, bump only the patch; UI
  releases may be published without asking): see `release.ps1 -Version 0.9.47 -Notes "..."` (README).
- Add an entry to `docs/DECISIONS.md` (the design rules kept: radii, sizes,
  spacing, cards instead of lines), and delete this file.

## Working rules for this repo

- Talk to the owner in French; everything in the repo is in English.
- Build only what is asked.
- Every decision goes into `docs/DECISIONS.md`.
- Never commit `android/keystore/` (signing key, password, GitHub token) and
  never print the token.
