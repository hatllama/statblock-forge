# The Ember Tyrant's lair action (December 2026)

Branch `claude/project-thread-8svh00`, off main 7ba026d. Commits: 6360d6c (parser, test, docs), 3e73bf5 (`?v=` bump, CLAUDE.md).
Merged to local main as 6b83ed7 (`--no-ff`); `npm test` on main after the merge 2890/2890. Not pushed. This report is committed with the
rules backlog group 2 branch (`runs/rules2/REPORT.md`), which was started off that main.

## What was asked
The Ember Tyrant (`tests/statblocks/long-homebrew-boss.txt`) never used its lair action ("Lair actions found but none could be converted",
lair/fight 0.00 in every BOSS row). Make the parser read it and the engine use it; report the ai-compare movement.

## The cause
The Tyrant's lair section is written the 2014 way: an intro ("On initiative count 20 (losing initiative ties), Vael'thar takes a lair action
to cause one of the following effects:") and then the effect as a plain sentence with no name ("Magma erupts from a point on the ground
Vael'thar can see within 120 feet of it. Each creature within 10 feet of that point must make a DC 15 Dexterity saving throw, taking 21 (6d6)
fire damage on a failed save."). `parseBody` only knew "Name. text" entries, so the effect went into the section's intro text and was never
read. Osric's and Sevrin's lair actions have names, which is why they always worked. Lair actions themselves (slot 3, `lair()` at
initiative 20, `bossLair`, `bossKit`) needed nothing.

## What changed (general, wording-driven; docs/ai-v2.md "Unnamed lair effects")
- `parseBody` (`js/parser/entries.js`): in a Lair Actions section, a line outside any entry starts an unnamed effect when it is a bullet or
  a sentence on its own line (the line before ended with `.` or `:`, this one starts with a capital); other lines are the wrapped rest.
  A chunk that reads like the intro (`LAIR_INTRO`: "on initiative count 20", "lair action", "one of the following", "can't use the same…")
  and has no DC or dice stays intro, where `noRepeatLair` reads it. Each effect gets a name from its first words (`looseName`: "Magma
  Erupts", "A Tremor Shakes"), and a note says it was named that way. It is then read like any lair action.
- `areaInfo`: "each creature within 10 feet of that point" is a sphere on the point (before: an emanation on the caster, range 10).
- Result: Magma Erupts, a 10-ft sphere anywhere within 120 ft, DC 15 Dex, 6d6 fire, nothing on a success (the text has no success clause).
- Tests (`suite-parser.js`): the Tyrant's effect, and a bulleted two-effect list (one wrapped over two lines) with the no-repeat rule.

## Evidence
- Parser over all 341 SRD monsters and every test statblock (`pdump.js`, main vs branch): only `long-homebrew-boss.txt` reads differently.
- `npm test` 2890/2890 (2888 + 2 new). Play hashes (default, open, learn, blind, PREFIGHT=0): 0 of 48 lines moved (`s1/` vs `baseline/`).
- Full ai-compare table, 200 runs, same seeds, main (`table-base`, a `git archive` of main) and branch (`table-new`) side by side:
  **1106 rows, 1088 identical, 18 moved, all of them Ember Tyrant rows, all worse beyond 2 SE (expected), 0 better** (`cmp.txt`).
- Runtime: ms column sum 215958 → 211198 for the whole table (−2%, load noise); the TIER and BOSS scenarios 29191 → 29652 (+1.6%).
  Wall time 4421 s (main) and 4798 s (branch), run side by side on 10 and 9 procs.

## The movement, and why
| row | main | branch |
|---|---|---|
| BOSS open cunning | 55.0 | 20.5 |
| BOSS open boss | 13.5 | 4.5 |
| BOSS learn cunning / boss | 27.5 / 15.5 | 6.5 / 5.5 |
| BOSS blind cunning / boss | 28.0 / 23.5 | 8.0 / 3.5 |
| TIER (12 rows) mindless / animal / cunning / auto | 40–44.5 / 25.5–32.5 / 27.5–55 / 13.5–23.5 | 9–12 / 10–11.5 / 6.5–20.5 / 3.5–5.5 |

The Tyrant now erupts magma every round (lair/fight 0 → 5.3 to 6.9; the statblock does not forbid repeats): a 6d6 burst (×0.4 in this
scenario, about 8 a creature caught) that no Dexterity save halves, on two or more of the party, before anyone acts in the round. Fights
are about one round shorter, the party deals 17–24% less before it falls (BOSS rows: 127 → 106, 97 → 74), and its win rate drops 9 to 35 points. The largest drops are the
rows where the Tyrant was weakest (open cunning 55 → 20.5): those tiers spent nothing at initiative 20 before. Nothing else moved: no other
statblock in the table has an unnamed lair effect.

## Not changed
- The magma's "a point on the ground" is not checked against flyers (a flying party member is caught as if standing).
- Fire Aura's damage to a creature that touches the Tyrant (a grapple) is still not applied (open finding from the last job).
- A 2014 lair effect written as one sentence over two lines where the second line starts a new sentence with a capital is read as two
  effects; pasted statblocks seen so far put each effect on its own line or bullet.
