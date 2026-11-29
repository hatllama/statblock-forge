# magic-items: magic items read from character sheets and played by the engine — report

Branch `magic-items`, off `b7fb8d1` (the vocab2-ai tip, already in main `9224d30`). Design, catalog and every number: `docs/ai-v2.md`,
"Magic items (November 2026)". The code was written in the cloud and brought over as `runs/magic-items/magic-items.bundle`; the checks,
the harness, the results and the merge were done on the owner's PC.

## Result

- Tests: 1348 → **1359** checks, all pass (`npm test`, on the branch after merging main, and on main after the merge).
- Play hashes (default, `KNOW=open|learn|blind`, `PREFIGHT=0`): **byte-identical** to main (line endings ignored).
  `tests/fixtures/hashes-learn.txt` not regenerated. Files: `baseline/` (main) and `after/` (branch).
- Runtime: `node tests/play-hash.js`, 5 interleaved pairs (main from a `git archive` copy in a scratch folder): mean 25.3 s on main vs
  24.4 s on the branch (−3 %), medians 27.2 vs 25.9 s; the noise on this PC is large (16–29 s). Within +10 %. `timing.txt`.
- Harness: `node tests/ai-compare.js 200 '^ITEM'` (1042 s), `item-200.txt`. Items help every scenario that can be lost, by far more than
  2 SE; the typed-resistance term (`w.resistTyped`) moves no win rate beyond 1 SE.

| Scenario | Mode | none | items | flat (`w.resistTyped` 0) |
|---|---|---|---|---|
| ITEM1 goblins / ogres / Young Green Dragon | open | 79.5 ± 2.9 % | **96.0 ± 1.4 %** | 96.0 ± 1.4 % |
| | learn | 84.5 ± 2.6 % | **93.5 ± 1.7 %** | 93.5 ± 1.7 % |
| | blind | 77.0 ± 3.0 % | **93.5 ± 1.7 %** | 93.5 ± 1.7 % |
| ITEM2 Chimera + 2 Ogres | all | 100 % | 100 % | 100 % |
| ITEM3 4 Ogres | all | 100 % | 100 % | 100 % |
| ITEM4 the hard day | open | 58.5 ± 3.5 % | **89.0 ± 2.2 %** | 88.0 ± 2.3 % |
| | learn | 43.5 ± 3.5 % | **86.5 ± 2.4 %** | 85.0 ± 2.5 % |
| | blind | 36.5 ± 3.4 % | **87.5 ± 2.3 %** | 88.0 ± 2.3 % |

Resistance potions drunk per day, fire foe (ITEM2) vs no fire (ITEM3):

| Mode | items: ITEM2 | items: ITEM3 | flat: ITEM2 | flat: ITEM3 |
|---|---|---|---|---|
| open | 1.86 | **0.00** | 2.22 | 2.27 |
| learn | 2.12 | 0.95 | 2.26 | 2.29 |
| blind | 1.84 | 1.86 | 1.99 | 2.01 |

The term works where the party knows (open) or has seen the foe's kind deal damage today (learn). In blind it does not tell the two
apart: nothing has been seen before the first drink, so `w.resistUnknown` decides. That is the known limit of the term, not tuned here.
The cloud's smaller check (20 runs, open: 19 of 20 drinks against the Chimera, 0 of 20 against Ogres) agrees with the open row.

## Commits

| Commit | Step |
|---|---|
| 089c734 | design (`docs/ai-v2.md`) |
| 21e34c7 | read from sheets (catalog, attunement, counted-once), item spells keep concentration, typed-resistance term |
| 7ba3389 | tests (sheets, attunement, D&D Beyond, Foundry, item concentration, `kTypeShare`), the ITEM harness family |
| 66c46a2 | `?v=` bumps, CLAUDE.md notes |
| a455e01 | results in `docs/ai-v2.md` (and the section's "no new AI term" line corrected: `w.resistTyped` is one) |
| merge of main | `git merge main` into the branch: brings in the vocab2-ai merge commit `9224d30`; no file changes |
| this report | |

## Catalog: played vs deferred

Played (each becomes something the engine already plays; the one engine rule added is that an item's concentration spell starts
concentration, gated on `ext.itemSpell`):

| Item | Becomes |
|---|---|
| Cloak / Ring of Protection, Stone of Good Luck | +1 AC and/or +1 every save |
| Bracers of Defense | +2 AC with no armor and no shield |
| Ring / Armor of Resistance, Brooch of Shielding, Staff of Fire, Frost Brand | resistance |
| Periapt of Proof against Poison | poison immunity |
| Mantle of Spell Resistance | Saves with Advantage against magic |
| Rod of the Pact Keeper, Amulet of the Devout, Wand of the War Mage | +N spell attack (and DC) |
| a +N or named magic weapon; Flame Tongue, Frost Brand | magical attack; +2d6 fire / +1d6 cold rider |
| Potions of Healing, Heroism, Resistance, Invulnerability | bonus-action heal or self-buff, one use each |
| Spell Scroll | one cast at the scroll's DC and attack |
| Wands of Magic Missiles, Web, Fireballs, Lightning Bolts; Staffs of Fire, Healing | spells on a charge pool |

Deferred (a note on the creature says so): Potions of Speed, Giant Strength and Fire Breath, the Necklace of Fireballs, slayer weapons and
other items that work against some foes only, Boots of Speed, extra charges for a higher level, Wall of Fire from the Staff of Fire, a
wand's charges coming back at dawn, the class-list check on scrolls, Heroism's temp HP, lighting a Flame Tongue (assumed lit). Any other
magic item is noted as "no fight rules".

## Merge

`git checkout main && git merge --no-ff magic-items` ("Merge magic-items: magic items read from character sheets and played by the
engine"), then `npm test` on main. The merge hash is in the report sent back to the owner (`git log --merges -1 main`). Not pushed;
the branch is kept.

## Rule notes

- Two small edits early in the cloud work were made with a script instead of the Edit tool: a Python replace in `js/sheet-reader.js`
  and a `sed` in `tests/run.js`. Their results were checked by the tests (`npm test` green, hashes identical). Everything else was done with
  Edit/Write.
- The docs section said "No new AI term" though the branch adds one (`w.resistTyped`); corrected in the results commit.
- Scratch outputs: `runs/magic-items/baseline/`, `after/` (hashes), `timing.txt`, `item-200.txt`, `item-200-partial-cloud.txt`.
