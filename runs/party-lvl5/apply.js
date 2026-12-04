// One-off: bring parties/zaki-party-level-5.json up to the current sheet reader and spell data.
// Reads the untouched copy (.json.bak) and writes the .json. Only the changes listed here are made: everything else is carried over as it is.
// Run from the repo root: node runs/party-lvl5/apply.js
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const ctx = require(path.join(ROOT, 'tools/load-sources.js')).load();
const SR = ctx.SheetReader;
const file = path.join(ROOT, 'parties/zaki-party-level-5.json');
const day = JSON.parse(fs.readFileSync(file + '.bak', 'utf8'));
const cp = x => JSON.parse(JSON.stringify(x));
const sheet = f => fs.readFileSync(path.join(ROOT, 'tests/sheets', f), 'utf8');

const P = re => day.players.find(p => re.test(p.name));
const need = (x, what) => { if (!x) throw new Error('missing ' + what); return x; };
const spells = p => p.ext.spellbook.spells;
const spell = (p, n) => need(spells(p).find(s => s.name === n), p.name + ' spell ' + n);
const fromSheet = (r, n) => need(r.ext.spellbook.spells.find(s => s.name === n), 'sheet spell ' + n);
const addSpell = (p, s, tag) => { if (spells(p).some(x => x.name === s.name)) throw new Error('already there: ' + s.name); spells(p).push(Object.assign(cp(s), { id: p.id + '-' + tag })); };
const addAction = (p, a, tag) => { if (p.actions.some(x => x.name === a.name)) throw new Error('already there: ' + a.name); p.actions.push(Object.assign(cp(a), { id: p.id + '-' + tag })); };
const copyExt = (p, r, keys) => keys.forEach(k => { p.ext[k] = cp(need(r.ext[k], p.name + ' ext.' + k)); });

/* ---- the four members whose sheets are in tests/sheets ---- */
const niko = SR.read(sheet('niko-roll20.txt')).player;
const tac = SR.read(sheet('tacitus-roll20.txt')).player;
const eld = SR.read(sheet('eldar-yollavien.txt')).player;
const kj = JSON.parse(sheet('kraax-ddb.json'));
(kj.data || kj).classes[0].level = 5;          // the sample is the level-4 sheet: only the new fields are taken from it
const kra = SR.read(JSON.stringify(kj)).player;

// Niko Aris
let p = P(/Niko/);
copyExt(p, niko, ['grappleDC', 'features', 'hitDice']);
p._notes = cp(niko._notes);
spell(p, 'Eldritch Blast').ext.onHit = { push: 10 };                      // Repelling Blast
spell(p, 'Armor of Agathys').actionSlot = 1;                              // a bonus action (2024)
spell(p, 'Hex').ext = cp(fromSheet(niko, 'Hex').ext);                     // marks one creature and can be moved
['Lesser Restoration', 'Daylight', 'Hunger of Hadar'].forEach((n, i) => addSpell(p, fromSheet(niko, n), 'p8s' + i));
addAction(p, need(niko.actions.find(a => a.name === 'Dagger Thrown (off-hand)'), 'off-hand dagger'), 'p8a0');

// Tacitus Sicarius (the Flame Squirter stays out of the actions, as before: limited use)
p = P(/Tacitus/);
copyExt(p, tac, ['grappleDC', 'saveAdvVs', 'features', 'hitDice']);
const squirter = need(p._notes.find(n => /^Pressurized Flame Squirter/.test(n)), 'squirter note');
p._notes = cp(tac._notes);
p._notes.splice(p._notes.length - 1, 0, squirter);
// Cunning Strike in the reader's shape, on the Rapier (the reader picks the Squirter, which is not an action here)
const rapier = need(p.actions.find(a => a.name === 'Rapier'), 'Rapier');
[['Trip', 'dex', { duration: '1 round', condition: 'Is attacked with Advantage' }, { prone: true }],
  ['Poison', 'con', { duration: 'repeat the save each round', condition: 'Poisoned' }, {}]].forEach(([nm, sv, buff, extra], i) => {
  const a = cp(rapier);
  a.name = `Cunning Strike: ${nm} (Rapier)`;
  a.riderEffect = { dc: 15, buff };
  a.ext = Object.assign({}, rapier.ext, { sneakLess: 1, riderSave: sv, wtOnly: true }, extra);
  addAction(p, a, 'p9a' + i);
});

// Eldar Yollavien
p = P(/Eldar/);
copyExt(p, eld, ['grappleDC', 'saveAdvVs', 'features', 'hitDice']);
p.ext.senses = { dark: 60 };                                              // "Passive: DARKVISION 60 ft" on the sheet; the reader misses it
p._notes = cp(eld._notes);
['Expeditious Retreat', 'Invisibility'].forEach((n, i) => addSpell(p, fromSheet(eld, n), 'p10s' + i));

// Kraax
p = P(/Kraax/);
copyExt(p, kra, ['grappleDC', 'features', 'hitDice', 'traits', 'traitsV']);
p.ext.resources['Fury of the Small'] = cp(kra.ext.resources['Fury of the Small']);
p.ext.senses = { dark: 60 };                                              // Goblin darkvision in the D&D Beyond data; the reader misses it
p._notes = cp(kra._notes);

/* ---- the two without a sample sheet: the spells as the reader builds them today, only where the numbers or effects changed ---- */
const make = (classes, scores, names, dc, atk, slots) => SR.read({ name: 'x', classes, scores, hp: 30, ac: 12, speed: 30, init: 1, saveVals: {}, attacks: [], spells: names, slots, dc, spellAtk: atk, features: [] }).player;

// Juniper Watson
p = P(/Juniper/);
const jun = make([{ name: 'warlock', level: 5, sub: 'Great Old One' }], [8, 12, 12, 12, 14, 17], spells(p).map(s => s.name).concat('Invisibility', 'Hunger of Hadar'), 14, 6, [0, 0, 2]);
spell(p, 'Hex').ext = cp(fromSheet(jun, 'Hex').ext);
spell(p, 'Mind Sliver').riderEffect = cp(fromSheet(jun, 'Mind Sliver').riderEffect);
spell(p, 'Dissonant Whispers').ext.onHit = { flee: true };
spell(p, "Tasha's Hideous Laughter").ext.also = ['Prone'];
spell(p, 'Phantasmal Force').dpr = '2d8';
spell(p, 'Sorcerous Burst').ext.explode = fromSheet(jun, 'Sorcerous Burst').ext.explode;
Object.assign(spell(p, 'Chill Touch'), { dpr: '2d10' });
spell(p, 'Chill Touch').ext.range = 5;                                    // 2024: a melee spell attack, d10s
['Invisibility', 'Hunger of Hadar'].forEach((n, i) => addSpell(p, fromSheet(jun, n), 'p8s' + i));
p.ext.grappleDC = jun.ext.grappleDC;
p.ext.hitDice = { die: 8, count: 5, con: 1 };
delete p._notes;                                                          // every spell it listed as missing is now a model or has no effect in a fight

// Faithwalker
p = P(/Faithwalker/);
const fw = make([{ name: 'druid', level: 4 }, { name: 'cleric', level: 1 }], [8, 12, 16, 10, 18, 10], ['Thorn Whip', 'Entangle'], 15, 7, [4, 3, 2]);
spell(p, 'Thorn Whip').ext.onHit = cp(fromSheet(fw, 'Thorn Whip').ext.onHit);
spell(p, 'Entangle').ext.area = cp(fromSheet(fw, 'Entangle').ext.area);
addAction(p, need(fw.actions.find(a => a.name === 'Wild Shape'), 'Wild Shape'), 'p13a0');
p.ext.grappleDC = fw.ext.grappleDC;
p.ext.hitDice = { die: 8, count: 5, con: 3 };

day.updated = Date.parse('2026-12-04T17:00:00Z');
fs.writeFileSync(file, JSON.stringify(day, null, 1).replace(/\n/g, '\r\n'));
console.log('written');
