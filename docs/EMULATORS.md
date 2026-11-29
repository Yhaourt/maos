# Emulators built into maOS (plan)

Decision: docs/DECISIONS.md, "Emulators built into maOS". Retro games run in
maOS itself, with the libretro cores embedded through LibretroDroid (GPL-3.0,
the library behind the Lemuroid app). No RetroArch.

## Pieces

| Piece | What | Ours or reused |
|---|---|---|
| Emulation, video (OpenGL), audio, input plumbing | LibretroDroid 0.14.0: `GLRetroView` (a `GLSurfaceView`) given a core, a game, a saves folder | reused (`tools/fetch-libs.ps1` → `android/libs/`) |
| Cores | libretro's own Android builds (`fceumm`, `gambatte`, `genesis_plus_gx`), downloaded by the console into its private storage (`files/cores`, loaded from there: allowed on Android 10) | reused |
| Game screen | `GameActivity`: the `GLRetroView` full screen, landscape, maOS's touch controls over it, pause menu (resume, save, quit) in maOS's look | **ours** |
| Touch controls | drawn by maOS (native view, low latency), per platform layout | **ours** |
| Saves | per profile: in-game saves (SRAM) and save states, in maOS's folder | **ours** |
| Games folder | `Android/data/com.maos.launcher/files/` (`roms/`, `art/`, `saves/`): needs no permission on Android 10, visible over a USB cable (file transfer) | **ours** |
| Core downloads | `RetroSetup` shrinks to "download the cores maOS needs" | **ours** |

## Build (no Gradle)

`build.ps1` adds the libraries: their `classes.jar` on the `javac` classpath
and into `d8`; LibretroDroid's `jni/<abi>/liblibretrodroid.so` into the APK
(`lib/arm64-v8a`, `lib/armeabi-v7a`: old phones may be 32-bit); the Lifecycle
AAR's resource (`view_tree_lifecycle_owner`) linked with `--extra-packages`.
`GLRetroView` observes a `LifecycleOwner`: `GameActivity` keeps its own
`LifecycleRegistry` (maOS's activities are plain `Activity`s).

## Steps

1. Build integration: the APK builds with the libraries (size +~5 MB).
2. Spike: `GameActivity` plays one free Game Boy game from maOS's folder, with
   the core downloaded by the console. Measure: smooth? audio? latency?
3. maOS touch controls and pause menu.
4. Saves per profile (SRAM on quit, states from the pause menu).
5. Games folder and library move to `Android/data/.../files`; old consoles'
   `/sdcard/maOS` read once and moved.
6. RetroArch path removed (`Games.java` launch, `RetroSetup` install part,
   overlay), docs and installer texts updated.

## Testing on the Redmi

A Xiaomi console set up by QR code refuses silent installs while "MIUI
optimization" is on (that is also what stops `adb install` without a Mi
account). For development: Developer options › turn off "MIUI optimization",
restart. For users, still open: how a Xiaomi QR console updates the Android
shell itself (interface updates need no install). Candidates: Android's own
"Install?" confirmation as a fallback, triggered from maOS.

## Status

- 2026-11-30, steps 1-2 done: the APK builds with LibretroDroid (2.4 MB, was 0.5 MB;
  RetroArch alone is over 100 MB). On the Redmi Note 7, `GameActivity` downloaded
  the gambatte core into private storage and Tobu Tobu Girl into
  `Android/data/com.maos.launcher/files/roms`, and played it full screen with
  sound. Spike controls only (plain circles). Next: step 3, maOS's controls.
- 2026-11-30, shell 0.4.36 (installed on the Redmi, not published yet): step 3
  (`GamePad`: round direction pad with diagonals, B/A or A/B/C per console,
  Select/Start, pause; several fingers; pressed = maOS blue), pause menu in maOS's
  look (resume, save the game, resume that save, quit), step 4 (saves per profile in
  `files/saves/<profile>/<game>.srm` and `.state`; the game sheet lists them),
  part of step 5 (Boutique downloads and library use maOS's folder, the old
  `/sdcard/maOS/roms` is still read). maOS's home now opens games in
  `GameActivity`; RetroArch is no longer installed (`RetroSetup.needed()` off).
  Left: art in maOS's folder, the cable installer's game drop (still /sdcard),
  step 6 (remove the RetroArch code).
- 2026-11-30, shell 0.4.37: step 6 done, the RetroArch path is gone (`RetroSetup`,
  `SetupCover`, the neo-retropad overlay, RetroArch's launch and settings in
  `Games`, the overlay and kill-background permissions, `tools/setup-retroarch.ps1`).
  Kiosk allows only maOS. Step 5 finished: box art read from maOS's folder first;
  the cable installer drops games, art and config there, shelters them in
  `/sdcard/maOS` before an uninstall that keeps them (Android deletes maOS's folder
  with maOS) and brings them back on install; a RetroArch `.srm` carries over the
  first time a game is played. Still to do: test the pause menu and saves by hand,
  Mega Drive (no free MD game in the Boutique yet), `tools/games.ps1` and
  `docs/REBUILD.md` still describe the old folder.
