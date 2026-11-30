# Controllers

maOS works with a physical controller: a DualShock 4 over Bluetooth, the
GameSir G8 Galileo over USB-C, any standard Android gamepad (Android gives
them all the same key codes and axes). Shell 0.4.43+, UI 0.9.50+.

## Pairing (Bluetooth)

Paramètres > Manettes > Associer une manette: maOS switches Bluetooth on and
looks for 30 s. DualShock 4: hold **Share + PS**; DualSense (DualShock 5):
hold **Create + PS**; until the light flashes, then choose it in the list. Once paired, pressing PS later
reconnects it by itself. "Oublier" (two taps) unpairs it. A USB controller
(the G8) needs nothing: plugged in, it is there.

The list shows the controllers connected now and the Bluetooth ones paired
with the console. A toast says when one connects. Only external devices
count: the Redmi's fingerprint sensor also says "joystick" to Android.

The DualSense (DualShock 5) has no Linux driver on this phone
(hid-playstation came with kernel 5.12, the phone's is 4.19), but crDroid
ships Android's fallback key map for it
(`/system/usr/keylayout/Vendor_054c_Product_0ce6_fallback.kl`, for the
kernel's generic HID codes), so its buttons, sticks and triggers should
arrive as on any pad. Not tested yet; its light, rumble and touchpad are
not used. maOS shows the two Sony pads as "DualShock 4" and "DualSense"
(they call themselves "Wireless Controller" and "DualSense Wireless
Controller").

## In maOS's menus

`MainActivity` turns controller input into words and calls
`window.maosPad(word)` (`ui/js/pad.js`); the page never receives them as
keys.

| Controller                 | Word  | In maOS                                   |
|----------------------------|-------|-------------------------------------------|
| Cross, left stick          | up, down, left, right | moves the blue ring to the nearest button that way (held: repeats) |
| Bottom button (Cross, A)   | ok    | taps what the ring is on                  |
| Right button (Circle, B)   | back  | the Android back button                   |
| PS / Home                  | home  | back to the home                          |
| Options / Start            | menu  | Paramètres (from the home)                |

On the home and in the Bibliothèque the ring is the selection: moving onto
a game selects it, ok plays it. In Paramètres, moving onto a section shows
it; on a slider, left and right change it. The lock screen takes ok as a
tap. A touch on the screen puts the ring away until the controller is used
again.

How the ring moves (`nearest` in pad.js):
- **Columns.** Up and down stay in the column the ring is in (Paramètres:
  menu, section; Bibliothèque: covers, game panel), so the end of a column
  stops the ring instead of dropping it into the next one. Left and right go
  from column to column. On the home the columns are stacked (top bar,
  tiles, bottom row), so up and down go from one to the other.
- **Rows first.** Down goes to the next row wherever its button sits (a
  switch on the far right, a slider in the middle), then to the closest one
  in that row; left and right stay on the same row when they can.
- **No Retour.** A page's back button never gets the ring: the right button
  (Circle, B) is "back".

## In games

`GameActivity` sends the controller to the emulator (LibretroDroid):

- **Buttons by position.** Android names face buttons like an Xbox pad
  (A at the bottom), libretro like a Super Nintendo (B at the bottom):
  maOS swaps A/B and X/Y so the bottom button is B on the NES and Game Boy,
  and the Mega Drive's A/B/C are left, bottom, right.
- **Cross and left stick** both drive the console's cross; the sticks are
  also sent as analog sticks.
- **Players**: each controller is a player, in the order Android lists them.
- **Touch controls** step aside as soon as the controller is used, and come
  back when the screen is touched.
- **PS / Home** opens the pause menu; the cross moves in it, the bottom
  button chooses, the right one (or PS again) resumes.

## Code

- `android/.../Pads.java`: what is a controller, player numbers, buttons by
  position, menu words, held-direction repeat.
- `android/.../Controllers.java`: connected and paired controllers,
  Bluetooth search, pair, forget (`removeBond`, a hidden Android method).
- `android/.../GameActivity.java`, `MainActivity.java`: where the input goes.
- `ui/js/pad.js`, `ui/js/settings.js` (section "Manettes").
