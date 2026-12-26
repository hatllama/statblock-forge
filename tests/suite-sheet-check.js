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

// a form field's own number ("SpellSaveDC  2: 15"), a thrown row the sheet gives 5 ft
{
  const p = read(`CharacterName: Lyra Vane
ClassLevel: Wizard 5
AC: 12
HPMax: 27
STR: 8
DEX: 14
CON: 14
INT: 18
WIS: 12
CHA: 10
SpellSaveDC  2: 15
spellName0: Fireball`);
  const fb = p.ext.spellbook.spells.find(s => s.name === 'Fireball');
  check(fb && fb.toHit === 15, `"SpellSaveDC  2: 15" is DC 15, not 2 (${fb && fb.toHit})`);
  const q = read(`Name: Niko
Class: Warlock 5
STR 8 DEX 14 CON 14 INT 10 WIS 12 CHA 18
Armor Class 13   Hit Points 38
Dagger Melee  +5  1d4+2 piercing  5 ft.
Dagger Thrown  +5  1d4+2 piercing  5 ft.
Equipment: Dagger`);
  const th = q.actions.find(a => a.name === 'Dagger Thrown');
  check(th && th.ext.range === 20 && th.ext.longRange === 60, `a "Dagger Thrown" row with 5 ft is thrown 20/60 (${th && th.ext.range}/${th && th.ext.longRange})`);
  check(!q.actions.some(a => /off-hand/.test(a.name)), 'one dagger written as two rows (melee, thrown) gives no off-hand attack');
}

// forum layouts: "Fighter - Guardian  11", "- Archetype - Eldritch Knight", a "Saves" block, spells led by their level, Prepared beside a Spellbook
{
  const a = read(`Husam
Half-Orc Fighter - Guardian  11 LG
AC 17 HP 136 Speed 30ft
Str 20 (5) Dex 14 (2) Con 19 (4) Wis 11 (0) Int 8 (-1) Cha 9 (-1)
Attacks
Flametongue  +9 2d6+5 slashing`);
  check(a.class.level === 11 && /Guardian/.test(a.ext.build || ''), `"Fighter - Guardian  11" is a level-11 Guardian (${a.ext.build})`);
  const b = read(`Kaniel
Half-Orc Barbarian Dervish, Level 11
HP: 104
[sblock=Defenses]AC: 16
Saves
Str: +4
Dex: +4
Con: +6[/sblock]`);
  check(!b.ext.scores || b.ext.scores.con === undefined, `a "Saves" block gives no ability scores (${JSON.stringify(b.ext.scores)})`);
  const c = read(`Jeremiah
Class & Level: Cleric 1
Ability Scores: STR 12 (+1), DEX 11 (+0), CON 14 (+2), INT 15 (+2), WIS 14 (+2), CHA 12 (+1)
AC: 16
HP: 10
Cantrips:
0-Light
0-Sacred Flame
Spells Prepared:
1-Cure Wounds
D1-Command
(1) Hex VSM (petrified eye of a newt) concentration, up to 1h. command the hand`);
  const cs = c.ext.spellbook.spells.map(s => s.name).join(', ');
  check(/Sacred Flame/.test(cs) && /Cure Wounds/.test(cs) && /Command/.test(cs) && /Hex/.test(cs), `spells led by "0-", "D1-", "(1)" are read (${cs})`);
  const d = read(`Valya
Class: Wizard 5
STR 8 DEX 14 CON 14 INT 18 WIS 12 CHA 12
AC 12 HP 31
Prepared
1 - Magic Missile, Shield
3 - Fireball
Spellbook
0 - Ray of Frost
1 - Magic Missile, Shield, Grease
3 - Fireball, Blink`);
  const ds = d.ext.spellbook.spells.map(s => s.name).join(', ');
  check(/Ray of Frost/.test(ds) && /Fireball/.test(ds) && /Shield/.test(ds) && !/Grease|Blink/.test(ds), `a wizard plays what it prepared, not the whole book (${ds})`);
  const e = read(`Trebuchet
Neutral Warforged Fighter 3
AC 21 HP 28
STR 16 DEX 10 CON 14 INT 14 WIS 8 CHA 12
- Archetype - Eldritch Knight
Spellcasting (Difficulty 12)
1 - Burning Hands, Shield`);
  check(/Eldritch Knight/.test(e.ext.build || '') && e.ext.spellbook && e.ext.spellbook.slots[0] === 2, `"- Archetype - Eldritch Knight" gives its slots (${e.ext.build})`);
}

// features read in the order they are built: Open Hand Technique needs Flurry of Blows; Remarkable Athlete's Initiative
{
  const p = read(fs.readFileSync(path.join(__dirname, 'sheets/heldout/monk-05.txt'), 'utf8'));
  const f = (p.ext.features || []).find(x => x.name === 'Open Hand Technique');
  check(f && f.how === 'modelled' && (p.ext.traits || []).some(t => t.name === 'Open Hand Technique'), `Open Hand Technique is played on Flurry of Blows (${f && f.how})`);
  const q = read(fs.readFileSync(path.join(__dirname, 'sheets/heldout/fighter-10.txt'), 'utf8'));
  check(q.ext.initAdvantage === true, 'Remarkable Athlete gives Advantage on Initiative');
}

// attack rows: a thrown weapon's printed range, a range in the name, a second damage type
{
  const p = read(`Husam
Half-Orc Fighter 11
AC 17 HP 136
Str 20 (5) Dex 14 (2) Con 19 (4) Wis 11 (0) Int 8 (-1) Cha 9 (-1)
Attacks
Flametongue  +9 2d6+5+2d6 fire
Javelin of Lightning(30/120) +9 1d6+5
Dagger-melee           +5     1d4+3        P
Dagger-ranged          +7     1d4+3        P   20/60
`);
  const by = n => p.actions.find(a => a.name.indexOf(n) === 0 && a.type === 'atk'), r = a => a && ((a.ext && a.ext.range) || 5);
  const ft = by('Flametongue');
  check(ft && /2d6 \+ 5 \+ 2d6/.test(ft.dpr) && /fire/.test(ft.ext.damageType || ''), `"2d6+5+2d6 fire": both dice, the second fire (${ft && ft.dpr} ${ft && ft.ext.damageType})`);
  check(r(by('Javelin Of Lightning (Thrown)')) === 30, `"Javelin of Lightning(30/120)" is thrown at 30 ft (${r(by('Javelin Of Lightning (Thrown)'))})`);
  check(r(by('Dagger-Ranged')) === 20 && r(by('Dagger-Melee')) === 5, `"Dagger-ranged … 20/60" is thrown at 20 ft (${r(by('Dagger-Ranged'))})`);
}

// scores written before their label with a modifier between ("17 (+2)Dex"); a spell attack's bonus from its own row
{
  const p = read(`Scrutty
Halfling Ranger 1
12 Str
14 (+1) Con
17 (+2)Dex
10 Int
12 WIs
8 Cha
HP 12
AC 14`);
  const s = p.ext.scores || {};
  check(s.str === 12 && s.con === 14 && s.dex === 17 && s.int === 10 && s.wis === 12 && s.cha === 8, `"17 (+2)Dex" lines (${JSON.stringify(s)})`);
  const q = read(`Josiah
Class: Fiend Warlock 1
AC: 13
HP: 11
Str:  8
Dex:  14
Con:  16
Int:  17
Wis:  14
Cha:  11
Attacks:
Eldritch Blast: +5/+0
Cantrips: Eldritch Blast`);
  const eb = q.ext.spellbook && q.ext.spellbook.spells.find(x => x.name === 'Eldritch Blast');
  check(eb && eb.toHit === 5, `"Eldritch Blast: +5/+0" is its spell attack (${eb && eb.toHit})`);
}

// forum posts: "(+ false life, ray of sickness)" adds spells; a titled [sblock] heads what follows (a shield in the gear is no spell)
{
  const p = read(`Tranio
Cleric 10
HP: 62 AC 17
Str 10 Dex 14 Con 12 Int 8 Wis 18 Cha 16
Spellcasting (DC 16, attack mod +8)
Level 1: Inflict Wounds, Bless, Command (+ false life, ray of sickness)
Level 4: Banishment (+blight, death ward)
[sblock=Equipment]
Chain shirt
shield
[/sblock]`);
  const sp = p.ext.spellbook.spells.map(s => s.name).join(', ');
  check(/Ray of Sickness/.test(sp) && /Banishment/.test(sp) && /Blight/.test(sp) && /Death Ward/.test(sp) && !/Shield/.test(sp), `bracketed domain spells read, the gear's shield not (${sp})`);
  check(p.name === 'Tranio', `the block's title is no name (${p.name})`);
}

// a forum table whose cells stack one weapon a line, with the damage modifier in a column of its own; "HP-21"
{
  const p = read(`Jack
Bard 3
HP-21 AC:15
Str 8, Dex 16, Con 12, Int 14, Wis 10, Cha 16
[TABLE="width: 650"][TR][TD]Weapon[/TD][TD]Att[/TD][TD]Dmg[/TD][TD]Mod[/TD][TD]type[/TD][/TR][TR][TD]Rapier
Hand Xbow(20)[/TD][TD]+5
+5[/TD][TD]1d8
1d6[/TD][TD]+3
+3[/TD][TD]Piercing
Piercing[/TD][/TR][/TABLE]`);
  const at = p.actions.filter(a => a.type === 'atk').map(a => a.name + ' ' + a.dpr).join(', ');
  check(/Rapier 1d8 \+ 3/.test(at) && /Hand Xbow 1d6 \+ 3/.test(at), `one weapon a row (${at})`);
  check(p.hp === 21, `"HP-21" (${p.hp})`);
}

// a PDF's fields with the modifier under the label and the score under "<label>mod"; a D&D Beyond feat the class rules read (Lucky)
{
  const p = read(`CharacterName: Varparin
CLASS  LEVEL: Sorcerer 1 / Fighter 1
STR: +2
STRmod: 15
DEX: +0
DEXmod: 10
CON: +2
CONmod: 14
INT: +1
INTmod: 12
WIS: -1
WISmod: 8
CHA: +3
CHamod: 17
MaxHP: 17
AC: 15`);
  const s = p.ext.scores || {};
  check(s.str === 15 && s.cha === 17 && s.con === 14, `"STR: +2 / STRmod: 15" is 15 (${JSON.stringify(s)})`);
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'sheets/kraax-ddb.json'), 'utf8')), d = j.data || j;
  d.feats = (d.feats || []).concat([{ definition: { name: 'Lucky' } }]);
  const q = read(JSON.stringify(j));
  check(q.ext.luck > 0, `a D&D Beyond Lucky feat is played (${q.ext.luck})`);
}

// a JSON character in a layout with no reader of its own is read by its labels; a JSON with no character in it is still refused
{
  const p = read(JSON.stringify({ name: 'Sample Sorcerer', race: { name: 'Dragonborn', subtype: 'Silver' },
    classes: [{ name: 'Sorcerer', subtype: 'Draconic Ancestor', level: 1, features: [{ name: 'Draconic Resilience', description: 'Your AC equals 13 + your Dexterity modifier.' }] }],
    hit_points: { max: 9, current: 5 }, ability_scores: { str: 10, dex: 13, con: 14, int: 10, wis: 12, cha: 16 }, armor_class: { value: 14 },
    saving_throws: { con: true, cha: true }, weapons: [{ name: 'Dagger' }], spells: [{ name: 'Blade Ward', level: 'Cantrip' }, { name: 'Fire Bolt', level: 'Cantrip' }] }));
  const sp = (p.ext.spellbook ? p.ext.spellbook.spells : []).map(s => s.name).join(', ');
  check(p.name === 'Sample Sorcerer' && p.hp === 9 && p.AC === 14 && p.ext.scores.cha === 16 && /sorcerer/.test(p.class.type) && /Fire Bolt/.test(sp), `read by its labels (${p.name} ${p.hp} ${p.AC} ${sp})`);
  let refused = false;
  try { read(JSON.stringify({ fields: { 'STR': 'Strength score', 'HP': 'hit points' } })); } catch (e) { refused = true; }
  check(refused, 'a JSON with no character is refused');
}

// spell lists marked "#Bless" and ". Sleep"; a table of spell lists side by side
{
  const sp = t => { const p = read(t); return (p.ext.spellbook ? p.ext.spellbook.spells : []).map(s => s.name).join(', '); };
  const a = sp(`Herger\nCleric 1\nAC 15 HP 10\nStr 14 Dex 12 Con 14 Int 10 Wis 16 Cha 12\n1st-Level Spells - prepared\n#Bless\n#Healing Word\n`);
  check(/Bless/.test(a) && /Healing Word/.test(a), `"#Bless" (${a})`);
  const b = sp(`Niimyr\nWarlock 1\nAC 14 HP 9\nStr 8 Dex 16 Con 12 Int 12 Wis 10 Cha 16\nSpells known:\n. Charm Person\n. Sleep\n`);
  check(/Charm Person/.test(b) && /Sleep/.test(b), `". Sleep" (${b})`);
  const c = sp(`Jack\nBard 3\nAC 15 HP 21\nStr 8 Dex 16 Con 12 Int 14 Wis 10 Cha 16\n[TABLE][TR][TD]Cantrips (2 known)[/TD][TD]Bard Spells Known =6[/TD][/TR][TR][TD]True Strike\nVicious Mockery[/TD][TD] 1st level (4)\nCure Wounds\nBane\nThunderwave[/TD][/TR][/TABLE]`);
  check(/Vicious Mockery/.test(c) && /Thunderwave/.test(c) && /Cure Wounds/.test(c), `lists side by side in a table (${c})`);
}

// a "Feats:/Features:" line split into names: commas inside brackets, descriptions after the name, NONE
{
  const names = t => (read(t).ext.features || []).map(f => f.name);
  const base = `Ash
Human Fighter 5
AC 16 HP 44
STR 16 DEX 14 CON 14 INT 10 WIS 12 CHA 8
`;
  const a = names(base + 'Feats: NONE\nFeature: Contacts. You know people in every port, and they will help you, within reason.\nFighting Style: Defensive. Gain +1 AC when wearing armour\n');
  check(a.indexOf('Contacts') >= 0 && a.indexOf('Fighting Style: Defensive') >= 0 && !a.some(x => /none|port|reason/i.test(x)), `a name, not its description (${a.join('; ')})`);
  const b = names(base + "Feats: Observant (+5 to PP/PI, bonus included, can read lips), Resilient (Constitution)\n");
  check(b.indexOf('Observant') >= 0 && b.indexOf('Resilient (Constitution)') >= 0 && b.length === 2, `brackets: a choice is kept, a description dropped (${b.join('; ')})`);
  const c = read(base + 'Feat: Skulker ((req Dex 13): You can hide when lightly obscured, and missing reveals nothing.)\n');
  check(c.ext.senses && c.ext.senses.blind === 10, 'Skulker with its description is still Skulker');
}
}
