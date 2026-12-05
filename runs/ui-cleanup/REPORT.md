# UI cleanup report (2026-12-05)

Branch `claude/project-thread-nvw0tf`. Interface only: no engine, parser or save-format change. Colours and fonts are unchanged.
`npm test` 2512/2512. `npm run hashes` output identical before and after. Checked in the browser pane at 1280×800 and 375×812, no console errors.

## Before and after

| Screen | Before | After |
|---|---|---|
| Header | Large title and subtitle | One compact row (subtitle hidden on narrow screens) |
| Forge sidebar | Four uneven buttons, two "add character" ways | Statblock, Library, Save & load; Party "＋ Add"; Encounters list. Folds behind one button on narrow screens |
| Creature sheet | One page of 11 sections | Tabs: Core, Spells & resources, Movement & defences, Tactics, Advanced |
| Action editor | About 30 rare fields always shown | "Special mechanics, range and area" folds and says how many are set |
| Encounter page | Six settings above creatures and odds | Creatures, quick odds, then map and light; the rest folded with a summary |
| Character, import, save pages | Long hints; mixed buttons | Hints fold; ready-made characters in two columns; Save and Load split |
| War Table header | Day, party, tabs, run bar with seed | Day and party on one row, seed folded, stray tab scrollbar gone |
| Setup panel | Map, Rules, AI; 19 paint tools | Map, Fight, Rules, AI; common tools shown, the rest under "More terrain" |
| Results | "Watch" buttons under the charts | Directly under the headline numbers |

## Merged, moved or dropped

- Dropped: the sidebar's "＋ Character" button (the Party "＋ Add" does the same).
- Party chips on the War Table show name and HP; AC, class and level are in the hover text.
- Moved to the Fight tab: surprise, grapple, climbing, party down, pre-fight buffs, monster morale.
- Moved to the Rules tab from AI: Counterspell, Plane Shift, Wild Shape, short rest.
- "Auto-place" and "Reset positions" now sit above the paint tools.
- The long "how everyone plays" text on the AI tab is folded.
