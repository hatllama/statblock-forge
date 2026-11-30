# Boss kit self-care — report

Branch `boss-selfcare` (off `main` 0d13fab). Design and full results: `docs/ai-v2.md` "Boss kit self-care". Harness scripts and raw
output are in this folder (not committed).

## What was wrong (diagnosis, step 0)

Bosses were not using what their statblocks give them to look after themselves, and the reasons were causes, not tuning:

| kit item | who | what happened | cause |
|---|---|---|---|
| Regeneration | Troll (SRD 2024, 2014), Malenia | never healed | parsed as a passive self heal, but no engine rule ran one |
| Shield in "Counterspell or Shield in response to the spell's trigger" | SRD Lich, SRD Mage | Counterspell only | the menu reader took "shield in response to…" as a name |
| a limited menu (3/Day) | Mage, Priest | each spell got its own 3 uses | no shared pool |
| a teleport as an action or legendary action | Ember Tyrant, Lich (Deathly Teleport) | dropped as "movement only" | the pattern read bonus actions only; v2 had no option to spend the action on one |
| Dimension Door | Lich | skipped | not in the spell data |
| legendary actions / auras that only reach so far (Disrupt Life, Ground Slam, Ember Burst, Fire Aura) | Lich, Grukk, Tyrant | the end square ignored them | v2's square score didn't count what the off-turn kit does from there (the kit-dependence the boss tuning job left in the backlog) |

## What changed (one commit each)

1. `bb0a52f` Regeneration runs (`regenTick`, `ext.regen` at/stopBy/ifDealt); saved creatures get it without re-import.
2. `0532b57` Spell menus: longest known spell name; a limited menu is one pool (Lich and Mage get Shield; Priest's Divine Aid 3 in all).
3. `97068ea` Teleports from the kit (action / legendary, departure burst `ext.leave`, Dimension Door; v2 mode `'tp'`; `bossHop` prices the burst).
4. `3a50c18` `bossKit`: every end square is also worth what its legendary actions, lair actions and auras do from there
   (`AI_BASE.boss.kitLeg`/`kitAura`, 0 in the base, 1 for bosses). Terms, not vetoes; foes read only through `v2Value`/k*.

## Results (party win %, lower = stronger boss)

- **Sweep** on six tuning bosses (dragon, Grukk, Tyrant, Fiorenzo, Sevrin, Adult Blue Dragon) × 3 modes × `solo` × `kitLeg`, 200 runs:
  `kitLeg` 1 at `solo` 0.25 best, mean −3.3, no cell worse by 2 SE. `solo` stays 0.25 (the hoped-for "one `solo` for every boss once the
  kit is counted" did not happen; the mean is flat across `solo`).
- **Fresh seeds** (200-599, 400 runs): mean −3.5; Grukk learn 78.3 → 62.3, Tyrant learn 17.3 → 11.8; worst cell +1.5 (0.5 SE).
- **Held out** (never used to choose): Lich open 17.5 → 6.5 (−3.4 SE), learn/blind −2/−2.5; Mage (no legendary actions) level;
  Osric + escort open 48.5 → 56.5 (+1.6 SE: pulled 2.4 ft nearer to keep the party in his 60-ft Shard/lair range; his escort makes self-care
  worth more), learn/blind level; the 2014 innate Lich at that scale never wins (uninformative). The Lich motivated the term (diagnosis); no
  weight was chosen on it.
- **Every ai-compare family** (960 rows, 200 runs, same seeds, main → branch): 195 rows changed, 40 beyond 2 SE, **all of them monsters
  getting stronger, each with its cause**: Lich rows on every arm (Shield + Deathly Teleport; kit term on the boss arm: BOSS lich open
  40.5 → 6.5), H1-H5 (the Troll regenerates: −14 to −36), Caster 2 Mages + 6 Guards (Shield: open 36 → 11), Malenia open cunning
  (regeneration; row was saturated), Grukk and Tyrant learn (kit term: 75 → 62, 24 → 11). **No row better for the party beyond 2 SE**; largest
  that way: Osric open +8 (above), E6 blind +7.5 (1.9 SE, dice: other modes within 1), Sevrin blind +4 (1.1 SE). Zaki's own days within 2.5.
- **Hashes**: step 1 moved only the hard day (its Troll), step 2 only the three days with an SRD Mage/Priest, steps 3-4 nothing.
  `hashes-learn.txt` regenerated in steps 1 and 2.
- **Tests**: `npm test` 1608 → 1635 (Regeneration, menus/pools, teleports and the burst, the `'tp'` option, `bossKit`).
- **Run time**: per round unchanged; play-hash +1.6%, BOSS harness +1.2%, `npm test` +6% (new checks include whole fights).

## Left open

Troll's "dies only if it starts its turn at 0 HP"; Invisibility and other skipped self-buff spells; moving before/after an action teleport;
non-bosses don't read the kit term (boss-only weights, so nothing else moved); Disrupt Life's once-a-round limit isn't parsed; how much a
boss hangs back beyond what its kit gains (`solo` constant).
