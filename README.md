# Statblock Forge

A D&D 5e encounter-prep workshop that runs entirely in the browser. It has two views:

- **Forge** is the workshop where the party and the day's encounters are built. A sidebar lists the party and each encounter; the main panel shows the selected creature as an editable sheet, a roster of ready-made level-5 characters for every class (or a printable statblock), an encounter page with quick odds, a library of saved creatures and official SRD 5.2 monsters, the statblock importer, or save & load. Pasted statblocks are read by a built-in parser with no AI and no network: 2014 and 2024 layouts, D&D Beyond and 5etools copy-pastes, and Homebrewery markdown. Claude can optionally be used instead with your own API key. Everything autosaves; days can be downloaded and loaded as JSON.
- **War Table** is an original tactical engine. It plays every fight out with real dice on a grid that has walls, high ground, difficult terrain, cover and fog. Paint your own map or pick a preset (open field, corridor, pillared hall, forest, bridge over a chasm, dungeon rooms). Party and monsters use a tactical AI, and you can run the odds over hundreds of fights or replay any single one turn by turn; click any token to see its hit points, height, conditions, effects and what it has left. Each side's AI can know every number (open info), only what's visible at the table (black box), or learn as it goes (AC from hits and misses, saves, hit points, resistances, healers, area attacks), and monsters can be set to flee or surrender when a fight turns. Odds runs start from a seed (fixed by default), so the same day and settings give the same numbers. Each creature's combat style (a preset such as Cautious or Aggressive, and sliders for focus fire, targets, resources and risk) is set on its sheet in the Forge.

**Use it:** <https://hatllama.github.io/statblock-forge/>. Nothing to install and no account; your work stays in your browser.

## Trying it

A first visit opens an example day: a level-5 party against goblins, then giants, then a young red dragon.

1. In the **Forge**, open an encounter and press **Run 60 fights** for quick odds.
2. Press **Open on the War Table**, then **Play one fight** to watch it, or **Run the odds** for hundreds of days.
3. Add your own monsters with **＋ Statblock** (paste one) or **Library** (the SRD 5.2 monsters).
4. Change the party with **＋ Add** under Party: read a character sheet, or take a ready-made level-5 class.

**Help** at the top of the page lists these steps and the known limits. **Feedback** sends a note to the author through Web3Forms; no account is needed.

## Known limits

- Both sides are played by a computer: read the odds as a rough guide, not a promise.
- Not every ability can be played. The notes on a creature say what was guessed or left out, and homebrew wording can be read wrong. A pasted statblock also lists the rules the reader didn't fully use; that catches about two in three of its mistakes.
- Work is saved only in this browser. Download a copy from **Save & load**.
- When a site update rebuilds a ready-made character, your edits to it stay: the rest takes the new version. An edited character saved before this was recorded is kept exactly as it was, and the status line says so.
- One encounter holds at most 60 creatures on a side (a bigger crowd makes a fight take minutes), so the count boxes stop there.
- It is built for a computer screen; phones work but are cramped on the War Table.
- PDF character sheets load a reader from a CDN (needs a connection).

## The code

There's no build step and there are no dependencies. Open `index.html` directly or serve the folder.

## Running it

```bash
npm start        # tools/serve.js, then open http://localhost:8080 (any static server works)
```

Double-clicking `index.html` also works.

Run the engine checks with Node 18 or newer:

```bash
npm test                # engine, parser, sheet reader and AI checks, in parallel (run this before merging)
npm run test:fast       # the quick parts only: syntax and module checks, parser, later rules, the browser smoke test
npm run compare         # AI scenario tables (tests/ai-compare.js [runs] [filter])
npm run hashes          # hashes of recorded fight logs; must not change after a change that should not move play
npm run build-party     # regenerate data/party.js
npm run build-srd       # regenerate data/srd-monsters.js
npm run serve           # the same server as npm start
```

## Layout

```
index.html                     page markup, loads the scripts below in order
css/styles.css                 all styling
data/party.js                  generated: the level-5 class roster (CLASS_BUILDS) and the default party (PARTY_PLAYERS)
tools/build-party.js           builds data/party.js: `node tools/build-party.js`
data/srd-monsters.js           generated: official monsters from the SRD 5.2 (CC-BY-4.0)
data/srd-items.js              generated: official magic items from the SRD 5.2.1 (CC-BY-4.0), by tools/build-srd-items.js
data/maps.js                   the preset battle maps
art/                           the battle map pictures, by others: who and under what licence in art/CREDITS.md
tools/build-srd.js             builds data/srd-monsters.js from the 5e-database SRD data
parties/                       saved parties to load (Day file → Load just the party)
js/spell-data.js               combat spells the parser knows (damage, saves, areas, conditions)
js/parser/, js/statblock-parser.js   statblock text → Forge creatures, no AI (exposes StatblockParser); files and order: tools/parser-files.js
js/sheet-reader.js             character sheets (D&D Beyond, Foundry, Roll20, other JSON, text/PDF) → party members
js/forge-format.js             Forge: the day save format (validation, export, the schema check)
js/forge-editors.js            Forge: the editors on a creature's sheet (actions, spellbook, tips, saves, combat style)
js/forge-import.js             Forge: the statblock import (the "Forge Statblock" button, which runs the built-in reader)
js/forge.js                    Forge view: workshop UI (sidebar, sheet, statblock, encounter page, quick odds, library), character sheets, autosave, migrations
js/engine/                     War Table engine (pure JS, no DOM) — exposes TacEngine. Eighteen files (the old AI, ai-v1.js, is gone: git tag `old-ai-final` has it), loaded in the order of tools/engine-files.js:
  base.js                        dice, constants, damage types, unit construction, spellbooks, the Sim constructor
  grid.js                        areas of effect, terrain, line of sight, cover, distances, movement maps
  ai-v2-data.js                  every AI v2 weight and threshold (AI_BASE, AI_PROFILES, AI_TIERS)
  knowledge.js                   what each side knows (the k* accessors, learning) and the estimates the AI uses
  core.js                        the rules: unit state, buffs and conditions, uses, moving, damage, healing, death, concentration
  rolls.js                       the d20, saving throws, attack rolls
  maneuvers.js                   grapple, shove, Help, escape, dragging, mounts
  board.js                       zones, hazards and fire, summons, creatures removed from the fight
  shape.js                       shape-change: Wild Shape and Polymorph
  traits.js                      custom mechanics (ext.traits) and coin flips
  actions.js                     carrying out an action: doAction, attacks, saves for damage, pushes, riders
  reactions.js                   Shield, Silvery Barbs, Lucky, damage cutters, Counterspell, Ready
  choose.js                      the plain picker the rest of the engine uses (choose, plan, mayHitDowned, slotCost)
  ai-v2.js, ai-boss.js, ai-v2-turn.js   the AI: scoring, the boss tier, the turn search
  ai-v2-mech.js                  the AI's terms for custom mechanics (ext.traits) and maneuvers (grapple, shove, Help)
  encounter.js                   a creature's turn, flying, legendary and lair actions, morale, running a fight
  day.js                         a whole adventuring day, odds runs, summaries, the TacEngine export
tools/engine-files.js          the engine's file list and loadEngine() for Node scripts
js/war-table.js                War Table UI: board, terrain painting, odds, replay
tools/parser-files.js          the statblock parser's file list
tests/run.js                   engine and parser checks (wall/LoS violations, dead or hidden-in-plain-sight actors, odds sanity); runs the suite files
tests/suite-*.js               the checks, by topic (tests/harness.js: check, section, parts; tests/lib-*.js: shared builders)
tests/parallel.js              `npm test`: runs the parts side by side
tests/smoke.js                 loads the whole site in a stub page and drives its main flows
tests/ai-compare.js            AI scenario win-rate tables (not part of npm test)
tests/play-hash.js             regression hashes of recorded fight logs
tests/sheets/                  character sheets the sheet reader is tested on
tests/fixtures/                sample adventuring days used by the tests
tests/statblocks/              statblocks in different formats the parser is tested on
tests/parse-dump.js            `node tests/parse-dump.js [name]` shows what the parser makes of them
```

The scripts are plain classic scripts that share globals, and the load order in `index.html` matters:
party data → SRD monsters → SRD items → preset maps → spell data → statblock parser (in the order of `tools/parser-files.js`) → sheet reader → the forge files (`forge-format.js`, `forge-editors.js`, `forge-import.js`, `forge-swap.js`, `forge.js`) → the engine files (in the order of `tools/engine-files.js`) → odds runner → fight log → war table → help → feedback.

For contributors and AI work: [CLAUDE.md](CLAUDE.md) (working notes and where things live), [docs/ai-v2.md](docs/ai-v2.md) (how the v2 AI decides) and [docs/ai-roadmap.md](docs/ai-roadmap.md) (plan, phases, backlog).

## Where things live

| You want to change | Look in |
|---|---|
| How pasted statblocks are read | `js/parser/` (header, entries: attacks and save effects, traits and spellcasting, patterns, multiattack), `js/statblock-parser.js` (one block) and `js/spell-data.js` for spells. Add a sample to `tests/statblocks/` and run `npm test` |
| The built-in party / class roster | Edit `tools/build-party.js` and run it. Bump `PARTY_VERSION` and add the ids to `PARTY_UPDATES` in `js/forge.js` so saved workspaces pick up the change (`js/party-update.js` keeps users' edits) |
| The Forge layout and pages | `js/forge.js`: `renderSide` (sidebar), `sheetHtml` (creature sheet), `statblockHtml` (read-only statblock), `encounterHtml` + `runQuickOdds`, `libraryHtml`. The selection lives in `sel` |
| Editor fields for actions and creatures | `js/forge-editors.js`, around `actionEditor`, `mechanicsPanel` (War Table fields), `handleFieldChange` and the `data-ext` handler; creature fields in `sheetHtml` and `onCoreField` (`js/forge.js`) |
| Validation and export | `js/forge-format.js`, around `validateMonster`, `checkRealSchema`, `exportCreature`, `compileSpellbook` |
| How War Table creatures choose what to do | `js/engine/ai-v2.js` and `ai-v2-turn.js` (what an option is worth, where to stand, which spell), `ai-boss.js` (bosses); weights in `ai-v2-data.js`; `docs/ai-v2.md` explains it |
| Rules: attacks, saves, damage, conditions | `js/engine/rolls.js` (`attackRoll`, `saveRoll`), `core.js` (`damage`, `addBuff`), `actions.js` (`doAction`, `attackOnce`) |
| Board drawing and replay | `js/war-table.js` |

Extra data beyond the base save format goes in an `ext` object on creatures and actions, such as ranges, areas, saves, spellbooks and on-hit effects. `exportCreature` strips or compiles it for the export.

## Saved data

The workspace autosaves to `localStorage` under `forge-workspace-v1`, per browser and per domain. Moving the site to a new address starts with a fresh workspace, so export a JSON from the old copy and import it into the new one.

## Credits

- Everything here (Forge, statblock reader, War Table engine and UI) was written for this project.

## Licences

The code is under the [MIT License](LICENSE), copyright hatllama. That licence does not cover the game material below; see [NOTICE](NOTICE).

This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode. The magic items are from the System Reference Document 5.2.1, by the same publisher under the same license.

Statblock Forge is unofficial fan content and is not affiliated with or endorsed by Wizards of the Coast.
