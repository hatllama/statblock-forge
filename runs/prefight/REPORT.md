# Pre-fight buffs

## What changed
- **Short buffs are cast before each encounter.** Mirror Image, Divine Favor (1 min) and Fire Shield (10 min) are cast before every fight. Armor of Agathys,
  Barkskin and Magic Weapon (1 hour) are cast once and run until the next short or long rest (a Short Rest is the hour; the sim has no other time between fights).
  Each cast spends a slot; with none left there is no buff. A dearer slot than the spell normally costs is only spent if it is worth a slot's price (`minGain`).
- **Long buffs** (8 h: Aid, Mage Armor, Death Ward and the rest) are unchanged: once a day, across rests, until a long rest.
- **Left out:** See Invisibility, True Seeing, Freedom of Movement, Protection from Poison (situational), Longstrider, Jump (next to nothing), Sanctuary, Warding Bond,
  and class features (they stay in the fight).

## The off switch
The switch itself was not broken: the setting saved, reached the odds, replay and quick odds, and stopped the morning casts. What it could not turn off was the
built-in Wizard's and Warlock's Mage Armor, which was written into their AC (15). They now have AC 12 and cast Mage Armor as a spell (Warlock at will), so the
switch decides. Party version 30 updates saved built-in Wizards and Warlocks (edited ones are merged).
With the switch off the party can still cast Aid as an action during a fight (normal rules).
A plain (non War Table) export of these two now shows AC 12, since Mage Armor is War-Table-only.

## Checks
- `npm test`: 4250/4250.
- Play hashes: all 48 lines move because the built-in Wizard changed. With the old party data, `PREFIGHT=0` is identical (0 moved) and only the three
  caster days move (the Warlock's Armor of Agathys). Learn fixture regenerated.
- AI table (200 runs, full): 1824 rows, 971 identical, 18 better beyond 2 SE, 10 worse.
  Worse: MAP3H and LIGHT2H (4 rows) 48 to 32 (blind 33.5 to 24.5), ITEM3H 57 to 40.5, LEAP2 27.5 to 17, BUR5 5.5 to 1.5, R6 8 to 3, SHAPE1 100 to 97.5.
  Cause confirmed: the new code with the old party data gives all 33 rows of those seven scenarios identical to before, so it is the built-in Wizard's
  change alone: it now pays a level-1 slot for the armor. A probe of a MAP3H-like day gave 50% with free armor, 43% with one fewer slot, 35% as built
  (300 runs, SE about 3; the split between the last two is not pinned down).
- Browser: War Table toggle on/off checked in the preview.
