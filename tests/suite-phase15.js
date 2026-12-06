/* Phase 15 (docs/ai-v2.md "Phase 15"): character levels 11-20, read from the level-20 sheets in tests/sheets/high. */
'use strict';
const fs = require('fs');
const path = require('path');
const { Tac, check, section, part } = require('./harness.js');
const { P9 } = require('./lib-builders.js');

if (part('phase15')) {
const HIGH = path.join(__dirname, 'sheets', 'high');
const sheet = name => P9.SR.read(fs.readFileSync(path.join(HIGH, name + '.txt'), 'utf8')).player;
const readText = text => P9.SR.read(text).player;
const feat = (c, n) => (c.ext.features || []).find(x => x.name.toLowerCase() === n.toLowerCase());
const how = (c, n) => (feat(c, n) || {}).how;
const act = (c, re) => c.actions.find(a => re.test(a.name));
const spell = (c, re) => ((c.ext.spellbook || { spells: [] }).spells).find(s => re.test(s.name));
const S = {};
fs.readdirSync(HIGH).filter(f => /\.txt$/.test(f)).forEach(f => { S[f.replace(/-20\.txt$/, '')] = sheet(f.replace(/\.txt$/, '')); });

section('Phase 15 step 1: features that already played, Indomitable, a feature line is a feature list');
{
  check(Object.keys(S).length === 12, 'a level-20 sheet for each of the 12 classes: ' + Object.keys(S).join(', '));
  const fi = S.fighter, bb = S.barbarian;
  check(fi.ext.indomitable && fi.ext.indomitable.uses === 3 && fi.ext.indomitable.bonus === 20, 'Fighter 20: Indomitable 3 uses, + Fighter level: ' + JSON.stringify(fi.ext.indomitable));
  check(how(fi, 'Indomitable') === 'modelled' && how(fi, 'Two Extra Attacks') === 'modelled' && how(fi, 'Three Extra Attacks') === 'modelled', 'Indomitable, Two and Three Extra Attacks are listed as played');
  check(how(fi, 'Ultimate Combat Superiority') === 'modelled' && how(fi, 'Improved Combat Superiority') === 'modelled', 'the Battle Master die sizes are listed as played');
  check(act(fi, /^Longsword ×4 \(Extra Attack\)$/) && act(fi, /^Longsword ×4 \(Extra Attack\)$/).targets === 4, 'four attacks at Fighter 20');
  const f13 = readText('Ana\nLevel 13 Human Fighter (Champion)\nArmor Class 18   Hit Points 120   Speed 30 ft.\nSTR 18 (+4)  DEX 12 (+1)  CON 16 (+3)  INT 10 (+0)  WIS 10 (+0)  CHA 10 (+0)\nAttacks\nLongsword | +9 | 1d8+4 slashing\n');
  check(f13.ext.indomitable && f13.ext.indomitable.uses === 2 && f13.ext.indomitable.bonus === 13, 'Fighter 13 with no feature list: Indomitable 2 uses by level');
  check(!bb.ext.brutalCritical, 'a 2024 Barbarian whose feature line has no Brutal Critical does not get it: ' + bb.ext.brutalCritical);
  check(how(S.monk, 'Heightened Focus') === 'modelled' && act(S.monk, /^Flurry of Blows/).targets === 3, 'Heightened Focus: three Flurry strikes, listed as played');
  check(how(S.paladin, 'Aura Expansion') === 'modelled', 'Aura Expansion (the 30-ft aura) is listed as played');
  check(how(S.druid, 'Wild Shape') === 'modelled' && act(S.druid, /^Wild Shape$/), 'Wild Shape is listed as played');
  check(!!spell(S.bard, /^Otto's Irresistible Dance$/), "a spell starting with o is read (Otto's Irresistible Dance; the leading o was taken for a bullet)");
  // the engine's Indomitable on a sheet-built fighter: a failed save is rolled again with + level
  const sim = new Tac.Sim({ seed: 3 });
  const u = Tac.expandTeam([fi], 'party', true)[0];
  check(u.indomitable && sim.usable && (u.uses.get('__indom') === 3), 'the unit carries 3 Indomitable uses');
}
}
