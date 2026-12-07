# Fights and fight logs easier to watch and read

## The log
- Grouped by round (the header stays at the top while scrolling) and by turn, edged in the side's colour, with the creature's HP
  at the start of its turn and what it dealt. Click a header to jump there.
- One compact line per event: icon, who → whom, action, roll vs AC or save vs DC, HIT / MISS / CRIT / SAVED / FAILED, damage and
  HP before→after. ▸ shows the engine's full sentence.
- Downs, deaths, lost concentration and countered spells are boxed. A counter reads "Mage counters Wizard casting Fireball",
  so a second counter on a recast spell is visibly a new cast.
- Filters: Everyone / Party / Monsters, one creature, and Attacks, Spells & reactions, Healing, Effects, Movement, Reasoning.
  Movement is off by default. Side and group choices are saved.

## Watching
- The turn's creature is named beside the round and ringed; the target of the current line gets a red dashed ring.
- HP bars under tokens; conditions and concentration (◈) over tokens and in the initiative list (which can be folded).
- Previous / next turn buttons (Shift + arrows) beside step and play; a ¼× speed. The log follows the replay.

## Code
- New `js/fight-log.js` (DOM-free model); drawing in `js/war-table.js`; styles in `css/styles.css`.
- The model reads the engine's sentences. `tests/smoke.js` fails if attack or save lines stop being read.
- One recording fix in `core.js` `hoist`: when a line was moved ahead of a reaction, the hit points or condition it had just
  changed were thrown away, so the board lagged (about twice a fight). It is now kept on a non-serialised `late` field.
  Sim results and recorded logs are unchanged.

## Checks
- `npm test` passes; play hashes identical to the baseline in all five modes.
- Browser pane (localhost:8080), 1400 px and phone width: replay, filters, ▸ detail, counter and concentration boxes, turn
  jumps, log follows playback, no sideways scroll, no console errors.
- Tabbed UI: the creature sheet's five tabs and the War Table's Map / Fight / Rules / AI each show only their own pane.
- Swap sides: the sheet button, the tactical stats buttons and the token inspector button all moved creatures both ways, with no
  errors. Swapping several out and back in a different order can reorder an encounter's list; nothing is lost.
- The browser pane's saved data was cleared afterwards (it held only the test encounter and defaults).
- Not checked: Safari / iOS.
