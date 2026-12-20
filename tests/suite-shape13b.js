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

section('Phase 13b step 2: Starry Form (Archer, Chalice, Dragon), Twinkling Constellations, Full of Stars, Cosmic Omen');
{
  const stars = (lvl, feats) => readText(`Vega\nLevel ${lvl} Human Druid (Circle of the Stars)\nArmor Class 14   Hit Points 60   Speed 30 ft.\n` +
    'STR 10 (+0)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 18 (+4)  CHA 8 (-1)\nSaving Throws: Int +4, Wis +8\nSpell Save DC 16   Spell Attack +8\n' +
    'Attacks\nQuarterstaff | +4 | 1d6 bludgeoning\nSpells: Produce Flame, Cure Wounds, Healing Word, Moonbeam, Call Lightning\n' +
    'Class Features: Wild Shape, Star Map, Starry Form' + (feats || '') + '\n');
  const d14 = stars(14, ', Cosmic Omen, Twinkling Constellations, Full of Stars'), d3 = stars(3);
  const ar = act(d3, /^Starry Form: Archer$/), ch = act(d3, /^Starry Form: Chalice$/), dg = act(d3, /^Starry Form: Dragon$/), la = act(d3, /^Luminous Arrow$/), ws = act(d3, /^Wild Shape$/);
  check(ar && ch && dg && la && ws, 'a Stars druid has the three constellations and Luminous Arrow');
  check(d3.ext.resources['Wild Shape'].uses === 2 && d3.ext.resources['Wild Shape'].srGain === 1 && [ar, ch, dg, ws].every(a => a.ext.resource === 'Wild Shape' && a.actionSlot === 1) && !(ws.freq && ws.freq.uses),
    'Wild Shape and the constellations share one pool (2 at level 3, one back on a short rest), all bonus actions');
  check(ar.dpr === '1d8 + 4' && ar.toHit === 8 && ar.ext.range === 60 && ar.ext.damageType === 'radiant' && la.ext.requiresBuff === 'starry:archer' && ar.ext.grantsBuff.id === 'starry:archer',
    'Archer: 60 ft, 1d8 + Wis Radiant, a spell attack; Luminous Arrow needs the form');
  check(ch.ext.healRider === '1d8 + 4' && dg.ext.concMin === 10 && !dg.ext.grantFly && !d3.ext.starSwap, 'Chalice 1d8 + Wis, Dragon floors concentration saves at 10 (no fly before 10)');
  const ar14 = act(d14, /^Starry Form: Archer$/), ch14 = act(d14, /^Starry Form: Chalice$/), dg14 = act(d14, /^Starry Form: Dragon$/), la14 = act(d14, /^Luminous Arrow$/);
  check(ar14.dpr === '2d8 + 4' && la14.dpr === '2d8 + 4' && ch14.ext.healRider === '2d8 + 4' && dg14.ext.grantFly === 20 && d14.ext.starSwap, 'Twinkling Constellations: 2d8, a 20-ft fly for the Dragon, the form may change');
  check([ar14.ext.grantsBuff.ext, ch14.ext, dg14.ext].every(x => (x.resist || []).join() === 'bludgeoning,piercing,slashing'), 'Full of Stars: B/P/S resistance in every constellation');
  check(d14.ext.cosmicOmen && d14.ext.resources['Cosmic Omen'].uses === 4 && d14.ext.cutting.omen === 'woe' && d14.ext.cutting.range === 30 && act(d14, /^Cosmic Omen \(Weal\)$/).ext.boost.die === 'd6',
    'Cosmic Omen: Wis uses, Woe on foes\' attack rolls (30 ft), Weal a d6 on a save');
  const how = n => ((d14.ext.features || []).find(x => x.name.toLowerCase() === n) || {}).how;
  check(['starry form', 'cosmic omen', 'twinkling constellations', 'full of stars'].every(n => how(n) === 'modelled'), 'the ledger: ' + ['starry form', 'cosmic omen', 'twinkling constellations', 'full of stars'].map(n => n + ' ' + how(n)).join(', '));
  check(!P9.SR.read('X\nLevel 5 Human Druid (Circle of the Moon)\nArmor Class 14   Hit Points 40   Speed 30 ft.\nSTR 10 (+0)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 16 (+3)  CHA 8 (-1)\nAttacks\nClub | +2 | 1d4 bludgeoning\nClass Features: Wild Shape\n').player.actions.some(a => /Starry/.test(a.name)),
    'a Moon druid has no Starry Form');

  // the engine: one constellation at a time; Chalice's rider; Dragon's floor
  const B = R2.board([[R2.cp(d14), 3, 5], [R2.srd('Ogre'), 4, 6]], [[R2.srd('Ogre'), 9, 5]]), s = B.s, u = B.p[0], ally = B.p[1];
  const U = re => u.actions.find(a => re.test(a.name));
  s.current = u; s.spend(u, U(/^Starry Form: Chalice$/)); s.doAction(u, U(/^Starry Form: Chalice$/), { targets: [u] }); s.current = null;
  check(u.buffs.some(b => b.starry === 'chalice' && b.healRider === '2d8 + 4' && (b.resist || []).length === 3 && b.endsOnIncap), 'Chalice taken: the buff carries the rider and the resistance');
  check(u.uses.get('res:Wild Shape') === 2, 'it spent one Wild Shape use (3 → 2): ' + u.uses.get('res:Wild Shape'));
  check(!s.condOk(u, U(/^Starry Form: Dragon$/)) && !s.condOk(u, U(/^Starry Form: Archer$/)) && !s.condOk(u, U(/^Luminous Arrow$/)), 'no second constellation, no Luminous Arrow outside Archer');
  ally.hp = 10; u.hp = u.maxHp;
  let rider = 0;
  s.events = s.events || [];
  const n0 = (s.log || s.events).length;
  s.current = u; u.castAt = 1; s.spend(u, U(/^Cure Wounds$/)); s.doAction(u, U(/^Cure Wounds$/), { targets: [ally] }); s.current = null;
  for (const e of (s.log || s.events).slice(n0)) if (/Starry Form: Chalice, \+\d+ HP/.test(e.text || '')) rider++;
  check(rider === 1, 'a slot Cure Wounds sets off the Chalice rider once: ' + rider);
  // the Dragon's floor: a Con +2 save against DC 12 to keep concentration never fails
  s.dropBuffs(u, b => b.starry);
  s.current = u; s.doAction(u, U(/^Starry Form: Dragon$/), { targets: [u] }); s.current = null;
  check(u.buffs.some(b => b.starry === 'dragon' && b.concMin === 10) && u.fly === 20, 'Dragon taken at 14: the floor, a 20-ft fly speed');
  const con = s.saveBonusFor(u, 'con'), dc = 10 + con;
  let fails = 0, plain = 0;
  for (let i = 0; i < 200; i++) { if (!s.saveRoll(u, dc, null, 'con', { conc: true }).success) fails++; if (!s.saveRoll(u, dc, null, 'con').success) plain++; }
  check(fails === 0 && plain > 0, `Dragon: a concentration save at DC ${dc} never fails (${fails}), a plain Con save does (${plain})`);
  // Incapacitated ends it and the fly speed with it
  s.addBuff(u, B.f[0], { id: 'x', name: 'Stun', ext: {} }, { duration: '1 round', condition: 'Stunned' });
  s.dropBuffs(u, b => b.endsOnIncap);
  check(!u.buffs.some(b => b.starry) && !(u.fly > 0), 'Incapacitated: the form ends and its fly speed goes: fly ' + u.fly);
  u.buffs = [];
  // Twinkling Constellations: in Chalice with no slot left to heal with, Archer's strikes are worth more: it swaps as its turn starts
  s.current = u; s.doAction(u, U(/^Starry Form: Chalice$/), { targets: [u] }); s.current = null;
  u.slots = u.slots.map(() => 0);
  s.starSwap(u);
  check(u.buffs.some(b => b.starry === 'archer') && !u.buffs.some(b => b.starry === 'chalice') && s.condOk(u, U(/^Luminous Arrow$/)), 'Twinkling Constellations: Chalice with no slots swaps to Archer: ' + u.buffs.map(b => b.name).join(', '));

  // a day: the constellations are taken and the omen is rolled
  let err = '', taken = 0, woe = 0;
  try {
    // 24 days: a Woe is rare (a Woe day, a hit within 30 ft that a d6 turns: 4 in 24 days before long range, 2 after, as the ogres throw some
    // javelins from past 30 ft and keep away from the Fighter), and 6 days held none
    for (let seed = 1; seed <= 24; seed++) {
      const res = Tac.runDay({ players: [R2.cp(d14), R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) { if (/Starry Form: (Archer|Chalice|Dragon)/.test(e.text || '')) taken++; if (/Cosmic Omen \(Woe\)/.test(e.text || '')) woe++; }
    }
  } catch (e) { err = e.stack; }
  check(!err && taken > 0, `a level-14 Stars druid takes a constellation in its fights (${taken}): ${err}`);
  check(!err && woe > 0, `on a Woe day it turns ogres' narrow hits (${woe} in 24 days)`);
  // Weal: a d6 on a save of its side that failed by 1, only on a Weal day
  const W2 = R2.board([[R2.cp(d14), 3, 5], [R2.srd('Ogre'), 4, 6]], [[R2.srd('Ogre'), 9, 5]]), wu = W2.p[0], wa = W2.p[1];
  wu.omen = 'woe';
  const off = W2.s.reactBoost(wa, 11, 12, 'save', 20);
  wu.omen = 'weal'; wu.reaction = true;
  const on = W2.s.reactBoost(wa, 11, 12, 'save', 20);
  check(off === 11 && on > 11 && on <= 17 && !wu.reaction && wu.uses.get('res:Cosmic Omen') === 3, `Weal turns an ally's save failed by 1 (${off} → ${on}), not on a Woe day; it spends the reaction and a use`);
}

section('Phase 13b step 3: monsters change between their own forms (Shape-Shift)');
{
  // the forms pasted together, as the Library gives them in the Forge (this parser has no Library loaded)
  const pasted = names => { const P = require('./harness.js').Parser; return P.parse(names.map(R2.text).join('\n\n')).monsters; };
  const WW = ['Werewolf, Human Form', 'Werewolf, Hybrid Form', 'Werewolf, Wolf Form'], VP = ['Vampire, Vampire Form', 'Vampire, Bat Form', 'Vampire, Mist Form'];
  const ww = pasted(WW), vp = pasted(VP);
  const sa = m => m.actions.find(a => a.ext && a.ext.shape);
  const S = sa(ww[0]).ext.shape;
  check(S.kind === 'self' && sa(ww[0]).actionSlot === 1 && S.forms.map(f => f.name).join('|') === 'Werewolf, Hybrid Form|Werewolf, Wolf Form',
    'the werewolf\'s Shape-Shift is a bonus action to its two other forms: ' + S.forms.map(f => f.name).join(', '));
  check(S.forms.every(f => !f.actions.some(a => a.ext && a.ext.shape)), 'a form has no Shape-Shift of its own (the true form\'s stays listed)');
  check(ww.every(m => sa(m) && sa(m).ext.shape.forms.length === 2), 'each pasted form finds the other two');
  const lone = require('./harness.js').Parser.parse(R2.text('Werewolf, Human Form')).monsters[0];
  check(!sa(lone) && lone._notes.some(n => /"Shape-Shift" has no effect in a fight \(no other "Werewolf, … Form"/.test(n)), 'with no other form in the paste or the Library, the entry has no effect, as before');
  const imp = require('./harness.js').Parser.parse(R2.text('Imp')).monsters[0];
  check(!sa(imp), 'a statblock that is not one of several forms (the Imp) is left as it was');
  const V = sa(vp[0]).ext.shape, mist = V.forms.find(f => /Mist/.test(f.name)), bat = V.forms.find(f => /Bat/.test(f.name));
  check(V.noSun && mist.ext.resist.length === 13 && mist.ext.enterSpace === 'enemy' && !mist.actions.some(a => a.actionSlot === 0),
    'the vampire: no change in sunlight; the mist form resists all damage, enters an enemy\'s space, takes no actions');
  check(bat.ext.size === 'Tiny' && bat.ext.fly === 30, 'the bat form is Tiny and flies 30 ft');
  // the engine: the whole statblock of the form, its HP, conditions and legendary uses kept, no temporary HP; uses carry by name
  const wm = R2.ready(R2.cp(ww[0]), 'WW'), b1 = R2.board([[R2.pc('Fighter'), 3, 5]], [[wm, 4, 5]]), s = b1.s, u = b1.f[0], a = sa(u);
  u.hp = 50; u.buffs.push({ id: 'test', name: 'test', data: { condition: 'Frightened', duration: '1 minute' }, roundsLeft: 10 });
  const wolf = a.ext.shape.forms.find(f => /Wolf Form/.test(f.name));
  check(s.usable(u, a) && s.shapeInto(u, wolf, { kind: 'self', id: a.id, act: a }), 'it shape-shifts');
  check(u.shape.kind === 'self' && u.speed === 40 && u.hp === 50 && !(u.temp > 0) && u.buffs.some(b => b.id === 'test') && u.actions.some(x => x.name === 'Bite') && !u.actions.some(x => /Longbow/.test(x.name)),
    `in wolf form: speed ${u.speed}, HP kept (${u.hp}), no temporary HP, its condition kept, Bite and no Longbow`);
  check(u.actions.indexOf(a) >= 0 && s.usable(u, a), 'Shape-Shift stays usable in the form (to change again)');
  const scr = u.actions.find(x => x.name === 'Multiattack (2 Scratch)'), own = u.shape.was.actions.find(x => x.name === 'Multiattack (2 Scratch)');
  check(scr && own && scr.id === own.id, 'an action with the same name keeps its id (its uses and recharge carry)');
  s.shapeBack(u, 'test');
  check(!u.shape && u.speed === 30 && u.hp === 50 && u.actions.some(x => /Longbow/.test(x.name)), 'back in its true form, HP kept');
  // the vampire: legendary uses shared by its forms; no change in sunlight
  const vm2 = R2.ready(R2.cp(vp[0]), 'VP'), b2 = R2.board([[R2.pc('Fighter'), 3, 5]], [[vm2, 8, 5]]), v = b2.f[0], va = sa(v);
  v.legendaryLeft = 1;
  b2.s.shapeInto(v, va.ext.shape.forms.find(f => /Mist/.test(f.name)), { kind: 'self', id: va.id, act: va });
  check(v.legendaryLeft === 1 && v.n === 1 && v.passFoes && v.dmgMods.resist.length === 13, 'in mist: legendary uses kept (1), resists all damage, passes through foes');
  b2.s.shapeBack(v, 'test');
  check(v.legendaryLeft === 1 && !v.passFoes, 'back: still 1 legendary use, no longer passes through foes');
  const b3 = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.ready(R2.cp(vp[0]), 'VQ'), 8, 5]], { }), vs = b3.f[0];
  b3.s.ambient = 3; b3.s._sightOn = undefined;
  check(!b3.s.usable(vs, sa(vs)), 'in sunlight the vampire cannot shape-shift');
  // the AI: from afar, a werewolf with a bow keeps it (no form without one is worth more); within 5 ft it takes the form with Bite
  const b4 = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.ready(R2.cp(ww[0]), 'WA'), 14, 5]]), far = b4.f[0];
  check(b4.s.selfKind(far, null) === 'ranged' && !(b4.s.v2ShapeValue(far, sa(far)) > 0), 'from afar it stays in human form with its bow: ' + b4.s.v2ShapeValue(far, sa(far)));
  const b5 = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.ready(R2.cp(ww[0]), 'WB'), 4, 5]]), near = b5.f[0];
  const nv = b5.s.v2ShapeValue(near, sa(near));
  b5.s.shapeCast(near, sa(near), []);
  check(b5.s.selfKind(near, null) === 'melee' || near.shape, 'within 5 ft it reads its melee attacks');
  check(nv > 0 && near.shape && near.actions.some(x => x.name === 'Bite'), `within 5 ft the form with Bite is worth taking (${nv.toFixed(2)}): ${near.shape && near.shape.form}`);
  // a day: werewolves change form and the day runs to its end
  let shifts = 0, err = '';
  try {
    for (let seed = 1; seed <= 4; seed++) {
      const mk = i => R2.ready(R2.cp(ww[0]), 'WD' + i);
      const res = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [mk(1), mk(2)] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) if (/shape-shifts/.test(e.text || '')) shifts++;
    }
  } catch (e) { err = e.stack; }
  check(!err && shifts > 0, `werewolves shape-shift in a day of fights (${shifts} in 4 days) ${err}`);
}
}
