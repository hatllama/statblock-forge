/* The character sheet check (runs/sheet-check/REPORT.md): what comparing every sheet we have with what the reader made found read
   wrong or left out. Made-up sheets, each with the layout that went wrong. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { PARSER_FILES, ROOT, check, section, part } = require('./harness.js');

if (part('gaps')) {
section('Character sheet check');
const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const SR = ctx.SheetReader;
const read = t => SR.read(t).player;
const sc = p => ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k => (p.ext.scores || {})[k]).join(' ');

// ability scores: a save list or an aside before the score line, a header row of another creature's scores
{
  const a = read(`Name: Mira Holt
Class/Level: Sorcerer/1
AC: 15 (+3 draconic resilience, +2 dex)
HP: 9 (1d6 +2 con, +1 draconic resilience)
Saves: Constitution +4, Charisma +5
Str 8 (-1), Dex 14 (+2) , Con 14 (+2), Int 10 (+0), Wis 12 (+1), Cha 16 (+3)`);
  check(sc(a) === '8 14 14 10 12 16', `a save list and "+2 con" in the HP line before the scores do not count as the scores (${sc(a)})`);
  const b = read(`Name: Oswin
Class: Wizard 3
Str 0
Dex 0
* Int +5
* Wis +3
Strength: 10 (0) Dexterity: 12 (+1) Constitution: 12 (+1) Intelligence: 16 (+3) Wisdom: 12 (+1) Charisma: 8 (-1)`);
  check(sc(b) === '10 12 12 16 12 8', `a block of save bonuses above "Strength: 10 (0)" is not read as the scores (${sc(b)})`);
  const c = read(`Name: Tallis
Class: Wizard 5
STR:8(-1/-1)
DEX:14(+2/+2)
CON:14(+2/+2)
INT*:18(+4/+7)
WIS*:12(+1/+4)
CHA:10(+0/+0)
Familiar: Owl
STR DEX CON INT WIS CHA
3(-4) 13(+1) 8(-1) 2(-4) 12(+1) 7(-2)`);
  check(sc(c) === '8 14 14 18 12 10', `the familiar's score row under its header does not replace the character's (${sc(c)})`);
}

// Extra Attack from a subclass (Battle Smith at 5), spell names cut short or without their wizard
{
  const p = read(`Tamsin Ironvale
Level 5 Dwarf Artificer (Battle Smith)
Armor Class 18   Hit Points 43   Speed 25 ft.
STR 14 (+2)  DEX 10 (+0)  CON 16 (+3)  INT 16 (+3)  WIS 12 (+1)  CHA 8 (-1)
Attacks
Warhammer | +6 | 1d8+3 bludgeoning
Spells
1st level: Cure Wounds, Detect Magic (hig…, Hideous Laughter`);
  const w = p.actions.find(a => /^Warhammer/.test(a.name)), names = p.ext.spellbook.spells.map(s => s.name).join(', '), notes = (p._notes || []).join(' ');
  check(w && w.targets === 2, `a level-5 Battle Smith attacks twice (${w && w.name})`);
  check(!/Detect Magic/.test(notes), 'a spell with no fight effect cut short ("Detect Magic (hig…") is known and says nothing');
  check(/Hideous Laughter/.test(names) && !/Hideous Laughter/.test(notes), `"Hideous Laughter" is Tasha's Hideous Laughter (${names})`);
}
}
