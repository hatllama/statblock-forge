# Movement review (December 2026)

Branch `claude/project-thread-utjoq7`, off main 79d4c13, merged to local main as 795fa61 (`--no-ff`). Not pushed. Design and numbers:
`docs/ai-v2.md` "Movement review".

## What was looked at

How v2 picks where to move, both sides: the square search in `v2TurnInner` (every square in reach × every option, the action at the end
square), the danger model `v2Danger` (`at`, `oa`, `spacing`, `draw`), Dash/Dodge with `progress`, the `jump` teleport, `hideAfter`,
the posture's retreat/kite. Read in code, then measured with `runs/movement/probe.js` (every v2 turn of twelve small days, 20 seeds) and
replays (`runs/movement/log1.js`).

Found wrong (estimate does not match the rules):
1. **An attack was priced from the square it starts on, not the one it attacks from.** Light/sight and auras were re-read per square;
   Prone (Advantage within 5 ft, Disadvantage farther) and the map's cover were not. A wolf 30 ft from a knocked-down Fighter read its bite
   at Disadvantage; it bites from beside him at Advantage (48 of 100 wolf turns had a prone foe at range).
2. **Shooting in melee was read from a foe's reach** (a Bugbear's 10 ft) instead of the rule (any foe within 5 ft, not Incapacitated,
   that sees it; none with `closeShot`).
3. **Cover was not in a square's danger.**

Read and left as they are: approach/retreat, opportunity attacks along the path, area spacing, Dash only when nothing is in reach,
Dodge with progress. The engine has no flanking rule (2024 has none) and no long range. Ranged-capable martials plink when no melee target
is in reach this turn (`progress` is only on Dash/Dodge): the probe's days were won either way, so not changed.

## Commits

| # | Commit | Ships | Evidence |
|---|---|---|---|
| 1. Attack roll from the square (`w.posRoll` 1, `hitChance` `mod.at`) | cc6ef17 | **on** | hashes: 1 of 48 lines (default/open/blind/PREFIGHT=0), learn 0 |
| 2. Shooting in melee by the 5-ft rule | cf1f91c | **on** | learn fixture 3 lines; MOVE5 (bugbears): party takes 5-9 % less damage, wins level |
| 3. Cover in a square's danger (`w.coverRisk`) + `kSeesAt` for the 5-ft rule + `posKey` cache | 070f64a | **off** (code in place) | arms below; cache moves nothing (hashes identical) |
| | 495ef0f, e0ee6f1 | | `?v=` bumps, CLAUDE.md, roadmap |

## Evidence

- `npm test`: 2905/2905 at the start, after each step, and on main after the merge (`final-main-npm.txt`). The learn fixture was
  regenerated in commits 2 and 3. One test changed: suite-downed's Cure Wounds dice check plays up to 80 days (from 40) until it has three
  cures to check; after step 2 the 40 days gave two.
- Play hashes (`baseline/`, `s1`…`s4/`): at most 3 of 48 lines move in any mode (walled-map days).
- **Full ai-compare table, 200 runs, same seeds** (`table-base/` = main, identical to the rules2 job's table on all 1106 rows;
  `table-new/` = branch; `cmp-final.txt`): 1106 rows, 635 identical, **0 worse beyond 2 SE, 4 better** (Fiorenzo boss open cunning
  86 → 95, open boss 80 → 87.5, FIO long open 86.5 → 93.5 ×2), mean +0.01. Largest drops, all inside 2 SE: TIER beasts (dire wolves)
  open cunning −8, −6.5 in four more beast rows, VOC trip blind −6.5 (Hill Giants that knock prone), K2/T1 blind −6.5, RC3 learn −5.5.
  The beast and trip rows are the prone rule working for the monsters (below).
- **New MOVE family** (`node tests/ai-compare.js 200 '^MOVE'`, both sides' mode per row; `move-base/` vs `move-final/`). Rows beyond 2 SE,
  all party losses with a written cause:
  - MOVE2 (martials vs two dire wolf packs) learn 88 → 78, blind 80.5 → 72.5; foe attacks on a prone PC 13.8 → 16.3 a day. Arms
    (`arms1/`): monsters only on reproduces it (85 / 79 / 76), party only on is level (88 / 85.5 / 75.5, noise). **Cause: the wolves now walk
    up to the PC they knocked down and bite at Advantage** instead of reading Disadvantage from afar: correct play, like the Bugbears' Grab
    in phase 11.
  - MOVE3 (forest, gnoll and hobgoblin archers) blind 95 → 83. Arms: monsters only 83.5 (the drop), party only 88.5 (−6.5, just over 2 SE,
    open +4, learn +1.5). **Cause: the archers stop shooting through logs and walk to a clear line.**
  - The rest: MOVE4, MOVE6 within 2 SE either way; MOVE5 level with less damage taken; MOVE1 (the default party crushes dire wolves) 100 %.
- **Step 3 arms** (`arms3/`, `move-s3/`; MOVE3, 4, 6 at 200 runs): at 1, mean +0.1 points over nine cells, none beyond 2 SE; at 0.5, party
  only, monsters only: the same few points either way, party only gains nothing. Shipped at 0. Half cover is a tenth of a ranged foe's hits,
  and the foes now walk to a clear line, so cover from where they stand now is a weak reading.
- **Runtime** (quiet machine): `KNOW=learn node tests/play-hash.js` main 9.7-9.9 s, branch 10.2-10.3 s (+4 %); MOVE3/4/6 at 30 runs
  105 s → 114 s (+8 %, part of it different play). Within +10 %. The uncached step 1 was +11 % on play-hash; the `posKey` cache fixed it.

## Left

- A split move (strike, then step back: Cunning Action, Nimble Escape; Flyby is not read by the parser) needs the engine to move after the
  action and v2 to price the second leg. The biggest movement gap left, and real engine work.
- Cover in danger priced from the foe's best square, not where it stands (as area spacing does for aims): what could make `coverRisk` pay.
- Ranged-capable martials not closing while they shoot (no `progress` on act options): not shown to cost anything yet.
