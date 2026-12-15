/* Phase 13b (docs/ai-v2.md "Phase 13b as built"): Circle of the Moon in a beast form, Starry Form, shape-changing monsters. */
'use strict';
const { Tac, check, section, part } = require('./harness.js');
const { P9, R2 } = require('./lib-builders.js');

if (part('shape13b')) {
const readText = text => P9.SR.read(text).player;
const act = (c, re) => c.actions.find(a => re.test(a.name));
const ENG = Tac._;

section('Phase 13b step 1: Circle of the Moon spells in a beast form, Improved Circle Forms');
{
  const moon = lvl => readText(`Luna\nLevel ${lvl} Human Druid (Circle of the Moon)\nArmor Class 14   Hit Points 45   Speed 30 ft.\n` +
    'STR 10 (+0)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 18 (+4)  CHA 8 (-1)\nSaving Throws: Int +3, Wis +7\nSpell Save DC 15   Spell Attack +7\n' +
    'Attacks\nQuarterstaff | +3 | 1d6 bludgeoning\nSpells: Produce Flame, Cure Wounds, Thunderwave, Moonbeam, Hold Person\n' +
    'Class Features: Wild Shape, Circle Forms, Circle of the Moon Spells' + (lvl >= 6 ? ', Improved Circle Forms' : '') + '\n');
  const d6 = moon(6), d3 = moon(3), ws6 = act(d6, /^Wild Shape$/).ext.shape, ws3 = act(d3, /^Wild Shape$/).ext.shape;
  check(ws6.moonSpells.indexOf('cure wounds') >= 0 && ws6.moonSpells.indexOf('moonbeam') >= 0 && ws6.moonSpells.indexOf('conjure animals') >= 0 && ws6.moonSpells.indexOf('mass cure wounds') < 0,
    'Moon spells by level (6: the level 3 and 5 rows): ' + ws6.moonSpells.join(', '));
  check(ws6.radiant && ws6.conWis === 4 && !ws3.radiant && !ws3.conWis, 'Improved Circle Forms from level 6: Radiant and + Wis (4) to Con saves');
  const { s, p } = R2.board([[R2.cp(d6), 3, 5]], [[R2.srd('Ogre'), 9, 5]]), u = p[0];
  const w = u.actions.find(a => /^Wild Shape$/.test(a.name));
  s.current = u; s.shapeCast(u, w, []); s.current = null;
  check(!!u.shape, 'the druid takes a form: ' + (u.shape && u.shape.form));
  const names = u.actions.map(a => a.name);
  check(names.indexOf('Cure Wounds') >= 0 && names.indexOf('Moonbeam') >= 0 && names.indexOf('Thunderwave') < 0 && names.indexOf('Hold Person') < 0 && u.hasSpells,
    'in form it keeps Cure Wounds and Moonbeam, not Thunderwave or Hold Person: ' + names.join(', '));
  check(s.usable(u, u.actions.find(a => a.name === 'Cure Wounds')), 'Cure Wounds is usable in the form');
  const all = s.shapeForms({ ext: { shape: { kind: 'polymorph' } } }), form = s.shapeForm(u, all.find(f => f.name === u.shape.form));
  check(u.saves.con === form.saves.con + 4 && u.conSave === u.saves.con, `Con save in form = the form's (${form.saves.con}) + 4: ${u.saves.con}`);
  s.shapeBack(u, 'test');
  // Radiant on a form with one damage type (a mix such as the spider's "piercing + poison" keeps its mix)
  s.shapeInto(u, all.find(f => f.name === 'Dire Wolf'), { kind: 'wild', temp: 18, radiant: true, src: u.uid, id: w.id });
  const bite = u.actions.find(a => a.name === 'Bite');
  check(bite && bite.ext.damageType === 'piercing / radiant', 'Improved Circle Forms: the Dire Wolf\'s Bite is "piercing / radiant": ' + (bite && bite.ext.damageType));
  check(all.find(f => f.name === 'Dire Wolf').actions[0].ext.damageType === 'piercing', 'the shared form data is not changed');
  const res = { dmgMods: { resist: ['piercing'], immune: [], vulnerable: [] } };
  check(Tac.damageMultFor(bite, res) === 1 && Tac.damageMultFor(all.find(f => f.name === 'Dire Wolf').actions[0], res) === 0.5, 'against a creature resisting piercing it deals Radiant');
  s.shapeBack(u, 'test');
  // the slot price: a Moon druid's form keeps its slots usable for its circle spells (all its slots here: Cure Wounds is level 1)
  const p6 = R2.board([[R2.cp(d6), 3, 5]], [[R2.srd('Ogre'), 9, 5]]), m6 = p6.p[0], noMoon = R2.cp(d6);
  noMoon.actions.find(a => /^Wild Shape$/.test(a.name)).ext.shape.moonSpells = null;
  const p0 = R2.board([[noMoon, 3, 5]], [[R2.srd('Ogre'), 9, 5]]), m0 = p0.p[0];
  const v6 = p6.s.v2ShapeValue(m6, m6.actions.find(a => /^Wild Shape$/.test(a.name))), v0 = p0.s.v2ShapeValue(m0, m0.actions.find(a => /^Wild Shape$/.test(a.name)));
  check(v6 > v0, `Wild Shape is worth more when the circle spells come along (${v6.toFixed(1)} > ${v0.toFixed(1)})`);
}
}
