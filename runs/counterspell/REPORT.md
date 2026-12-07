# Counterspell hit the same spell again without a new cast

Report (Zaki): a spell was countered, then on the next turn cycle it was countered again without being recast.

## Root cause
A spell already running and used again (`ext.sustain`: Call Lightning, Moonbeam, Spiritual Weapon, Heat Metal, Sunbeam,
Bigby's Hand and the rest; moving Hex or Hunter's Mark) still went through `counterCheck` in `doAction`, as if it were cast.
A counter on such a use also:
- gave the caster back a slot it had not spent,
- set concentration to null without ending it, so zones and buffs stayed behind, and the next turn offered a "new" cast.

## Fix
- `spend` marks a use that casts nothing (`u.reuse`); `doAction` offers no Counterspell or spellbreaker reaction for it.
- A countered cast gives back only the slot it paid (`u.slotPaid`). Before, a free cast, or a slot Spell Recall had kept,
  came back as an extra slot.
- A counter clears concentration whatever set it. Before, an innate or item concentration spell stayed "held".

## Also checked
- Dispel Magic (`cureCast`): ends buffs and then concentration when nothing is left. No stored cast.
- Readied attacks, smites, Witch Bolt's follow-up, passive and legendary actions: no stored spell cast that re-resolves.
- The earlier concentration fix (`concIdle`) runs only after a spell resolves; it keeps sustained spells on purpose.

## Not a bug, but looks like one
Under the 2024 rule a countered spell keeps its slot, so the caster may cast it again next turn and be countered again.
That is a new cast. The log prints only the counter line, not "X casts Y", so it reads as the same spell being hit twice.

## Seen, not changed
- A Silence zone also stops a running spell being used again (`usable`), which needs no words.
- A spell swung in place of a Multiattack attack (`swapSwing`) cannot be countered.

## Checks
- New section in `tests/suite-rules2.js`; 8 of its checks fail on the old engine.
- `npm test` 2684/2684. Play hashes identical to the baseline in all five modes (default, open, blind, learn, no pre-fight):
  no hash day has a counter against a re-used spell.
- Runtime unchanged (full test 30.4 s before, 29.6 s after).
