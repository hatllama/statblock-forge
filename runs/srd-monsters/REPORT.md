# Library: the whole SRD 5.2 monster list (scan finding 6)

Branch `srd-monsters`. The Library had 47 hand-picked official monsters; it now has all **341** of the SRD 5.2 list, from the same
5e-database data (`5e-SRD-Monsters.json`, 2024 edition, commit a6212be), written out by the same `tools/build-srd.js` in the same
statblock text format and read by the site's own statblock reader when one is added. Only SRD 5.2 content (CC-BY-4.0); the attribution
statement ships as before.

## What changed
- `tools/build-srd.js`: `PICK` is now `null` (every monster). The 47 old ones have byte-identical text and the same ids (checked against the old file).
  Curly apostrophes in names are normalised ("Will-o'-Wisp").
- `fit` / `lost` on every entry (new `tools/srd-fit.js`, used by the build and by a test): `full` or `partial`, and for partial the names of what the reader leaves
  out (a trait, action, bonus action, reaction, legendary action, a Multiattack option, or no usable action). **171 full, 170 partial.** The Library shows
  "partly modelled: …" on a partial row (full list in the tooltip). Spells skipped for having no fight effect and "requiring no components" boilerplate are not counted.
- Parser fix, `js/parser/text.js`: the 2024 size line "Large Swarm of Tiny Beasts, Unaligned" was split as a title, so the seven SRD swarms were read with the name "Large Swarm of".
  The title splitter now refuses a name that is only a size plus "swarm of". Nothing else in the parser changed.
- Tests: the SRD section of `tests/suite-roster.js` now expects 341, unique `srd-` ids, the old ids still present, the seven swarms read right, `fit`/`lost`
  not stale, and every monster fights (a day is run for each, no errors). Three SRD statblocks have no attack of their own and are named in `NO_ATTACK`
  (Seahorse, Shrieker Fungus, Vampire Mist Form); the test also fails if one starts attacking. The boss test in `tests/suite-boss.js` no longer says "only two bosses": the bosses are
  exactly the statblocks with Legendary Resistance, legendary or lair actions, or a reaction (36 of them; for example Unicorn, Chain Devil, Aboleth and the Vampire forms are bosses by the existing rule).
- `CLAUDE.md` bullet updated. `?v=` bumped on `data/srd-monsters.js`, `js/parser/text.js`, `js/forge.js`.

## Checks
- `npm test`: 2829/2829 (was 2824). Total gate time 24.1 s to 27.5 s: the extra 3 s is the roster test now playing a one-creature day for each of
  341 monsters instead of 47, not the engine.
- Play hashes (`KNOW=open|blind|learn`, `PREFIGHT=0`): identical before and after, and the run time is the same (9.9, 8.9, 9.9, 9.7 s before; 9.9, 8.8, 9.8, 9.7 s after). Files in `baseline/` and `after/`.
- Page load (Chromium, localhost): `data/srd-monsters.js` is 53 KB to 441 KB raw, **11 KB to 71 KB gzipped** (the static dev server does not gzip; GitHub-style hosting does). Fetch plus parse 14 ms; DOMContentLoaded 44 ms, load 62 ms.
  Opening the Library draws 341 rows in about 300 ms the first time; typing in the search box re-draws in about 200 ms. Acceptable, so the data is still loaded with the page (the load order, the summon library
  in the parser and the tests all read `SRD_MONSTERS`). Lazy loading when the Library opens, as the scan suggested, would be the next step if the file grows or load time matters; it needs the summon lookup and the odds worker re-checked.
- Browser: Library lists 341, 170 rows show "partly modelled", search for "dragon" gives 45, adding an Ancient Red Dragon to an encounter works, no console errors.
- All 341 parse to exactly one creature with the right name, AC, HP and CR; none throws; no skipped blocks.

## What the reader still leaves out (the "partial" list)
Most common, by SRD monsters affected: Multiattack swap (an attack replaced by something else) 27, Shape-Shift 25, Flyby 7, Swarm 7, Diabolical Restoration 7, Hold Breath 6, Illumination 5,
Invisibility 5, Leap 5, Demonic Restoration 5, Amorphous 4, Incorporeal Movement 4, Fire Aura 4, Weakening Breath 4, Divine Aid 4, Siege Monster 4, Running Water 4, Stake to the Heart 4,
Guiding Light 4, Standing Leap 3, Coven Magic 3, Exalted Restoration 3, Misty Escape 3. Each partial monster lists its own on its Library row. The full ranked list is `node tools/parser-notes.js`.
Utility spells skipped (28 monsters) are not counted as partial: they have no fight effect, or they are buffs the engine has no rule for (Mage Armor).
Monsters that cannot attack on their own turn: Seahorse (only a Bubble Dash), Shrieker Fungus (only a reaction), Vampire in Mist Form.

## Not done, on purpose
- `tools/build-threat.js` was not rerun. It builds the threat table from `SRD_MONSTERS`; with 341 monsters the table would change and move learn play (`hashes-learn.txt`).
  That is a separate change with its own harness run.
- The "Fights like" tier of each new monster is whatever `tierOf` gives from its Int/Wis and its legendary traits; no tier tuning was done for them.
- The Library has no filter by `fit` yet (the mark is on the row only).
