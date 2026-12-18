/* Rules pass 2 and creatures removed from the fight (part custom). */
'use strict';
const { Tac, Parser, fixture, check, section, part } = require('./harness.js');
const { cells } = require('./lib-rules.js');
const { R2, BAN } = require('./lib-builders.js');

if (part('custom')) {
section('Rules pass 2: an AC reaction against melee attacks only');
{
  const act = (m, re) => m.actions.find(a => re.test(a.name));
  const scope = (m, re) => { const x = act(m, re); return x && ((x.ext.react && x.ext.react.against) || 'any'); };
  const srdScopes = ['Bandit Captain', 'Knight', 'Gladiator', 'Warrior Veteran'].map(n => scope(R2.srd(n), /Parry/));
  check(srdScopes.every(x => x === 'melee'), 'SRD Parry (Bandit Captain, Knight, Gladiator, Warrior Veteran) is against melee: ' + srdScopes);
  check(scope(R2.file('pasquale.txt'), /^Parry/) === 'melee' && scope(R2.file('malenia.txt'), /Parry/) === 'melee' && scope(R2.file('bandit-captain-2014.txt'), /Parry/) === 'melee', 'Pasquale, Malenia and the 2014 Bandit Captain parry melee attacks');
  check(scope(R2.file('fiorenzo.txt'), /Fitted Cut/) === 'any' && scope(R2.file('dorian-homebrew.txt'), /Molten Screen/) === 'any', '"when he is hit by an attack" is any attack (Fitted Cut, Molten Screen)');
  const made = text => scope(R2.ready(R2.cp(Parser.parse('Tester\nMedium humanoid, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\nSword. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 6 (1d8 + 2) slashing damage.\nReactions\n' + text).monsters[0]), 'tester'), /Deflect/);
  check(made('Deflect. The tester adds 2 to its AC against one ranged attack that would hit it.') === 'ranged', 'a "ranged attack" wording is against ranged attacks');
  check(made('Deflect. The tester adds 2 to its AC against one melee or ranged attack that would hit it.') === 'any', '"melee or ranged attack" is any');
  const dragon = R2.srd('Adult Red Dragon'), kraken = R2.ready(R2.cp(Parser.parse('Long Arm\nHuge monstrosity, neutral\nArmor Class 15\nHit Points 100 (10d12 + 30)\nSpeed 30 ft.\nSTR 20 (+5) DEX 10 (+0) CON 16 (+3) INT 5 (-3) WIS 10 (+0) CHA 5 (-3)\nChallenge 8 (3,900 XP)\nActions\nTentacle. Melee Weapon Attack: +8 to hit, reach 20 ft., one target. Hit: 14 (2d8 + 5) bludgeoning damage.').monsters[0]), 'longarm');
  check(dragon.actions.every(a => a.ext.melee === undefined) && act(kraken, /Tentacle/).ext.melee === true, 'ext.melee is written only for a melee reach over 10 ft');

  const shot = (name, range, ext) => ({ id: 'shot', name, actionSlot: 0, type: 'atk', dpr: '6d12', toHit: 10, targets: 1, _range: range, ext: Object.assign({ range, damageType: 'piercing' }, ext) });
  // a Knight (AC 18) hit by exactly 1: Parry would turn it
  const hitIt = (who, a, ax) => {
    const b = R2.board([[R2.pc('Fighter'), ax === undefined ? 5 : ax, 5]], [[who, 6, 5]]), s = b.s, att = b.p[0], tgt = b.f[0];
    s.current = att; s.d20 = () => tgt.baseAC - 9;
    const r = s.attackRoll(att, tgt, a, {});
    return { hit: r.hit, reaction: tgt.reaction, ac: r.ac };
  };
  const knight = () => R2.srd('Knight');
  const far = hitIt(knight(), shot('Bow', 120), 20), near = hitIt(knight(), shot('Sword', 5)), reach = hitIt(knight(), shot('Tentacle', 20, { melee: true }));
  check(far.hit && far.reaction && far.ac === knight().AC, `a ranged attack: no Parry, the reaction is kept (AC ${far.ac})`);
  check(!near.hit && !near.reaction && near.ac === knight().AC + 2, `a melee attack: Parry, +2 AC, the hit becomes a miss (AC ${near.ac})`);
  check(!reach.hit && !reach.reaction, 'a 20-ft melee reach is still melee');
  const bolt = hitIt(knight(), shot('Arcane Burst', 120, { anyRange: true }), 5), bolt2 = hitIt(knight(), shot('Arcane Burst', 120, { anyRange: true }), 20);
  check(!bolt.hit && bolt2.hit, '"Melee or Ranged" with one range: a melee attack up close, ranged from afar');
  const fioShot = hitIt(R2.file('fiorenzo.txt'), shot('Bow', 120), 20);
  check(!fioShot.hit && !fioShot.reaction, 'Fitted Cut answers a ranged attack too');
}

section('Rules pass 2: a reach melee attack has no Disadvantage with a foe adjacent');
{
  // the attacker at 6,5 with a foe beside it at 5,5; the target at `tx` (9 = 15 ft away)
  const disWith = (tx, range, ext) => {
    const b = R2.board([[R2.pc('Fighter'), 5, 5], [R2.pc('Fighter'), tx, 5]], [[R2.srd('Knight'), 6, 5]]), s = b.s, att = b.f[0], tgt = b.p[1];
    s.current = att;
    let got;
    s.d20 = (adv, dis) => { got = dis; return 1; };
    s.attackRoll(att, tgt, { id: 'x', name: 'X', actionSlot: 0, type: 'atk', dpr: '1d6', toHit: 5, targets: 1, _range: range, ext: Object.assign({ range }, ext) }, {});
    return got;
  };
  check(disWith(9, 15, { melee: true }) === false, 'a 15-ft reach attack: no Disadvantage');
  check(disWith(9, 80) === true, 'a ranged attack: Disadvantage');
  check(disWith(9, 20) === true, 'a thrown weapon (range 20): Disadvantage');
  check(disWith(5 + 2, 120, { anyRange: true }) === false, '"Melee or Ranged" on a target within 5 ft: a melee attack, no Disadvantage');
  check(disWith(9, 120, { anyRange: true }) === true, '"Melee or Ranged" from afar: Disadvantage');
}

section('Rules pass 2: a long reach makes opportunity attacks');
{
  const giant = () => R2.srd('Stone Giant');
  // the fighter walks away from the giant at 10,7 (Huge: squares 10-12) from `from` squares of x; returns the opportunity attack events
  const walk = (who, from, to) => {
    const b = R2.board([[R2.pc('Fighter'), from, 7]], [[who, 10, 7]]), s = b.s, f = b.p[0], e = b.f[0];
    s.current = f;
    s.moveAlong(f, Array.from({ length: from - to }, (_, i) => ({ x: from - 1 - i, y: 7 })));
    return { s, e, oa: s.events.filter(v => v.kind === 'oa' && v.uid === e.uid).length };
  };
  const g = walk(giant(), 7, 5);
  check(g.s.meleeReach(g.e) === 15, 'the Stone Giant reaches 15 ft: ' + g.s.meleeReach(g.e));
  check(g.oa === 1, 'leaving its 15-ft reach draws one opportunity attack: ' + g.oa);
  check(walk(giant(), 9, 7).oa === 0, 'moving within the reach draws none');
  const atk = (name, range, ext) => ({ name, type: 'atk', actionSlot: 0, _range: range, ext: ext || {} });
  const two = { actions: [atk('Claw', 5), atk('Tail', 15, { melee: true })] };
  check(g.s.oaAttack(two, 5).name === 'Claw' && g.s.oaAttack(two, 15).name === 'Tail', 'the attack that reaches that far is the one made');
  check(g.s.meleeRange(atk('Spiritual Weapon', 60, { melee: true, closeShot: true })) === 0 && g.s.meleeRange(atk('Bow', 120)) === 0, 'a spell that strikes from afar, or a bow, is no reach');
}

section('Rules pass 2: Magic Resistance only against spells and other magical effects');
{
  const golem = () => R2.srd('Stone Golem');
  const mr = golem().actions.find(a => /Magic Resistance/.test(a.name));
  check(mr && mr.buff.condition === 'Saves with Advantage' && mr.ext.vsMagic === true, 'the Stone Golem\'s Magic Resistance: the same buff as before, marked vsMagic');
  check(['malenia.txt', 'long-homebrew-boss.txt'].every(f => R2.file(f).actions.some(a => /Magic Resistance/.test(a.name) && a.ext.vsMagic)), 'merged passives (Malenia, the Ember Tyrant) keep the mark');
  const made = text => Parser.parse('Tester\nMedium fiend, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\n' + text).monsters[0].actions[0];
  const magicOf = text => !!(made(text).ext || {}).magicEffect;
  check(magicOf('Mind Blast. The tester emits a wave of magical force. Each creature in a 30-foot cone must make a DC 13 Wisdom saving throw, taking 10 (3d6) psychic damage on a failed save, or half as much damage on a successful one.'), 'an entry that says it is magical: magicEffect');
  check(!magicOf('Fire Breath. The tester exhales fire in a 30-foot cone. Each creature in that area must make a DC 13 Dexterity saving throw, taking 10 (3d6) fire damage on a failed save, or half as much damage on a successful one.'), 'a breath weapon is not magic');
  check(!magicOf('Venom Spray. Each creature in a 15-foot cone must make a DC 13 Constitution saving throw or be poisoned for 1 minute. The poison can be removed only by magic.'), '"removed only by magic" does not make the effect magic');
  check(!magicOf('Crush. The tester hurls nonmagical rubble. Each creature in a 15-foot cone must make a DC 13 Strength saving throw, taking 10 (3d6) bludgeoning damage on a failed save.'), '"nonmagical" is not magic');

  // the rolls: how many d20s a save of the golem rolls with advantage
  const advOn = (target, a, opts) => {
    const b = R2.board([[R2.pc('Wizard'), 3, 5]], [[target, 8, 5]]), s = b.s, t = b.f[0];
    for (const x of t.actions) if ((x.actionSlot === 5 || x.actionSlot === 6) && x.type === 'buff') s.addBuff(t, t, x, x.buff);
    const seen = []; const d0 = s.d20; s.d20 = function (adv, dis) { seen.push(!!adv && !dis); return d0.apply(this, arguments); };
    s._saveA = a; s.saveRoll(t, 15, b.p[0], 'wis', opts); s._saveA = null;
    return { adv: seen[0], s, t, u: b.p[0] };
  };
  const hold = { name: 'Hold Person', _spell: { level: 2 } }, breath = { name: 'Fire Breath', ext: {} };
  check(advOn(golem(), hold).adv, 'Magic Resistance: advantage against Hold Person (a spell)');
  check(advOn(golem(), { name: 'Slow', ext: { innateSpell: true } }).adv && advOn(golem(), { name: 'Mind Blast', ext: { magicEffect: true } }).adv, 'and against an innate spell or a magical effect');
  check(!advOn(golem(), breath).adv && !advOn(golem(), null).adv, 'not against a breath weapon or a plain Strength save');
  check(!advOn(golem(), null, { conc: true }).adv && advOn(golem(), null, { magic: true }).adv, 'not on a concentration save; a caller saying "magic" (Counterspell) gets it');
  // a creature saved before ext.vsMagic: the name tells
  const old = golem(); delete old.actions.find(a => /Magic Resistance/.test(a.name)).ext.vsMagic;
  check(advOn(old, hold).adv && !advOn(old, breath).adv, 'a Magic Resistance saved before this reads the same');
  const plain = golem(); const p = plain.actions.find(a => /Magic Resistance/.test(a.name)); delete p.ext.vsMagic; p.name = 'Unshakeable';
  check(advOn(plain, breath).adv, 'another "advantage on saves" passive still counts on every save');
  // a lingering condition from a spell keeps being a spell for its repeat saves
  {
    const x = advOn(golem(), hold), s = x.s, t = x.t;
    s.addBuff(t, x.u, Object.assign({ id: 'hp' }, hold), { duration: 'repeat the save each round', condition: 'Restrained' }, { dc: 30, saveAbility: 'wis' });
    const seen = []; const d0 = s.d20; s.d20 = function (adv, dis) { seen.push(!!adv && !dis); return d0.apply(this, arguments); };
    s.endTurn(t);
    check(seen[0] === true, 'the repeat save against a spell\'s hold has advantage too');
  }
  // estimates: open mode reads the sheet, learn does not
  {
    const x = advOn(golem(), hold);
    check(Math.abs(x.s.kAdv(x.u, x.t, hold, 0.4) - 0.64) < 1e-9 && x.s.kAdv(x.u, x.t, breath, 0.4) === 0.4, 'open: the estimate of a save against a spell has the advantage, against a breath none');
    const b = R2.board([[R2.pc('Wizard'), 3, 5]], [[golem(), 8, 5]], { know: { party: 'learn' } }), t = b.f[0];
    for (const y of t.actions) if ((y.actionSlot === 5 || y.actionSlot === 6) && y.type === 'buff') b.s.addBuff(t, t, y, y.buff);
    check(b.s.kAdv(b.p[0], t, hold, 0.4) === 0.4, 'learn: the estimate is not told');
    const fio = R2.board([[R2.pc('Wizard'), 3, 5]], [[R2.file('fiorenzo.txt'), 8, 5]]);
    check(fio.s.saveAdvantage(fio.f[0], hold) && !fio.s.saveAdvantage(fio.f[0], breath), 'Fiorenzo\'s Suit is read by the same test');
  }
}

section('Rules pass 2: push effects read from statblocks');
{
  const act = (m, re) => m.actions.find(a => re.test(a.name));
  const oh = (m, re) => { const x = act(m, re); return x && x.ext.onHit; };
  const air = R2.srd('Air Elemental'), pq = R2.file('pasquale.txt');
  const w = oh(air, /Whirlwind/), bb = oh(pq, /Both Barrels/), sc = oh(pq, /Shoulder Check/);
  check(w && w.push === 20 && w.pushMaxSize === 'Medium', 'Whirlwind: pushed up to 20 ft, Medium or smaller (its targeting clause)');
  check(bb && bb.push === 10 && bb.pushMaxSize === 'Gargantuan' && sc && sc.push === 10, 'Both Barrels and Shoulder Check: 10 ft, any size');
  const head = 'Tester\nLarge giant, neutral\nArmor Class 15\nHit Points 60 (8d10 + 16)\nSpeed 30 ft.\nSTR 18 (+4) DEX 10 (+0) CON 14 (+2) INT 8 (-1) WIS 10 (+0) CHA 8 (-1)\nChallenge 3 (700 XP)\nActions\n';
  const one = text => Parser.parse(head + text).monsters[0].actions[0];
  const club = one('Club. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 13 (2d8 + 4) bludgeoning damage, and if the target is a Large or smaller creature, it is pushed up to 15 feet straight away from the tester.');
  check(club.ext.onHit && club.ext.onHit.push === 15 && club.ext.onHit.pushMaxSize === 'Large' && !club.ext.onHit.pushSave, 'a push on a hit, with the size the sentence gives');
  const shove = one('Shield Bash. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 9 (1d10 + 4) bludgeoning damage, and the target must succeed on a DC 14 Strength saving throw or be pushed 10 feet away from the tester.');
  check(shove.ext.onHit && shove.ext.onHit.pushSave && shove.ext.onHit.pushSave.dc === 14 && shove.ext.onHit.pushSave.ab === 'str', 'a push behind a save of the hit waits for that save');
  const gust = one('Gust. Each creature in a 15-foot cone must succeed on a DC 13 Strength saving throw or be pushed 10 feet away from the tester.');
  check(gust && gust.type === 'debuff' && gust.ext.onHit.push === 10 && gust.ext.wtOnly, 'a save that only pushes is kept, War Table only');
  check(!one('Club. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 13 (2d8 + 4) bludgeoning damage, and the tester pushes on.').ext.onHit, 'no distance, no push');

  // on the board: failed save pushes straight away; walls and bodies stop it; size limit
  const blast = (ex, dc) => ({ id: 'blast', name: 'Blast', actionSlot: 0, type: 'atk', dpr: '1d4', toHit: dc, useSaves: true, targets: 1, _range: 60, ext: { range: 60, saveAbility: 'str', onHit: Object.assign({ push: 20, pushMaxSize: 'Medium' }, ex) } });
  const go = (a, opts) => {
    const o = opts || {};
    const b = R2.board([[o.pc || R2.pc('Fighter'), 10, 5]].concat(o.more || []), [[o.foe || R2.srd('Bandit Captain'), 9, 5]], o.sim), s = b.s, t = b.p[0], u = b.f[0];
    t.hp = t.maxHp = 500;
    s.resolveAttackAction(u, a, [t]);
    return { x: t.x, y: t.y, s, t, u };
  };
  check(go(blast({}, 60)).x === 14, 'a failed save: pushed 20 ft straight away');
  check(go(blast({}, 0)).x === 10, 'a passed save: no push');
  check(go(blast({}, 60), { sim: { cells: { '13,5': { t: 'wall' } } } }).x === 12, 'a wall stops the push short');
  check(go(blast({}, 60), { more: [[R2.pc('Rogue'), 12, 5]] }).x === 11, 'a creature in the way stops it: no stacking');
  check(go(blast({ pushMaxSize: 'Small' }, 60)).x === 10, 'a Medium target is too big for "Small or smaller"');
  // a diagonal push does not slip between two walls
  {
    const b = R2.board([[R2.pc('Fighter'), 10, 6]], [[R2.srd('Bandit Captain'), 9, 5]], { cells: { '11,6': { t: 'wall' }, '10,7': { t: 'wall' } } });
    b.s.push(b.f[0], b.p[0], 10);
    check(b.p[0].x === 10 && b.p[0].y === 6, 'no push diagonally between two walls');
  }
  // an attack: on a hit; with a save of its own, only on a failed one
  const swing = ex => ({ id: 'sw', name: 'Swing', actionSlot: 0, type: 'atk', dpr: '1d4', toHit: 40, targets: 1, _range: 5, ext: { range: 5, onHit: Object.assign({ push: 10, pushMaxSize: 'Large' }, ex) } });
  check(go(swing({})).x === 12 && go(swing({ pushSave: { dc: 60, ab: 'str' } })).x === 12 && go(swing({ pushSave: { dc: 0, ab: 'str' } })).x === 10, 'on a hit; behind a save: only when it fails');
  const prone = Object.assign(swing({ pushOnRider: true }), { riderEffect: { dc: 60, buff: { duration: '1 round', condition: 'Is attacked with Advantage' } } });
  check(go(prone).x === 12 && go(Object.assign({}, prone, { riderEffect: { dc: 0, buff: prone.riderEffect.buff } })).x === 10, 'pushOnRider: the one save gives the condition and the push, or neither');
}

section('Rules pass 2: an area that cannot catch its target is no area');
{
  // a Cleric standing in a one-square gap of a wall column at x = 6 (the gap at y = 6)
  const gap = {}; for (let y = 0; y < 16; y++) if (y !== 6) gap['6,' + y] = { t: 'wall' };
  const sgOf = u => u.actions.find(a => /^Spirit Guardians/.test(a.name));
  const dummy = () => R2.srd('Bandit Captain');
  const setup = (fx, fy, cells) => {
    const b = R2.board([[R2.pc('Cleric'), 6, 6]], [[dummy(), fx, fy]], { cells });
    return { s: b.s, u: b.p[0], t: b.f[0], sg: sgOf(b.p[0]) };
  };
  {
    const { s, u, t, sg } = setup(7, 8, gap);       // within 15 ft, but round the corner behind the wall
    check(!!sg && s.dist(u, t) <= 15 && !s.los(u.x, u.y, t.x, t.y, true), 'the foe is within reach but out of sight round the wall');
    check(s.areaCatch(sg, t, u.x, u.y, [t], u) === null, 'no area catches it: areaCatch gives nothing, not an empty area');
    check(s.plan(u, sg, 0) === null && s.v2Aim(u, sg, t) === null, 'so neither picker casts it');
    s.current = u; u.turnNo = 1; s.turn(u);
    // it may step out of the gap and cast from where the foe is in sight; a zone is never empty, and whoever it hurts stands in it
    const hurt = s.events.some(e => e.kind === 'save' && /Spirit Guardians/.test(e.text));
    check(!s.zones.some(z => !z.cells.size) && (!hurt || s.zones.some(z => s.coversIn(z.cells, t))), `its turn casts no empty Spirit Guardians (cast: ${hurt}, from ${u.x},${u.y})`);
  }
  {
    const { s, u, t, sg } = setup(3, 9, {});         // open field: within 15 ft by squares, outside the round emanation
    check(s.dist(u, t) <= 15 && s.areaCatch(sg, t, u.x, u.y, [t], u) === null, 'a foe off the corner of the emanation is not caught either');
  }
  {
    const { s, u, t, sg } = setup(7, 6, gap);        // beside the gap, in sight: caught
    const ac = s.areaCatch(sg, t, u.x, u.y, [t], u);
    check(ac && ac.cells.length > 0, 'a foe it can reach is still caught');
  }
}

section('Rules pass 2: Magic Missile as separate darts');
{
  const mm = u => u.actions.find(a => /^Magic Missile/.test(a.name));
  const wiz = R2.pc('Wizard').ext.spellbook.spells.find(a => /^Magic Missile/.test(a.name));
  check(wiz.targets === 3 && wiz.dpr === '1d4 + 1' && wiz.upcastTargets === 1 && !wiz.upcast && wiz.ext.darts, 'the built Wizard: three darts of 1d4 + 1, one more per level above 1st');
  const read = Parser.parse('Tester\nMedium humanoid, neutral\nArmor Class 12\nHit Points 40 (9d8)\nSpeed 30 ft.\nSTR 9 (-1) DEX 14 (+2) CON 11 (+0) INT 17 (+3) WIS 12 (+1) CHA 11 (+0)\nChallenge 6 (2,300 XP)\nTraits\nSpellcasting. The tester is a 9th-level spellcaster (spell save DC 14, +6 to hit with spell attacks). It has the following wizard spells prepared:\n1st level (4 slots): magic missile\nActions\nDagger. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 4 (1d4 + 2) piercing damage.').monsters[0].ext.spellbook.spells[0];
  check(read.targets === 3 && read.dpr === '1d4 + 1' && read.ext.darts, 'a statblock caster\'s Magic Missile reads as darts');
  // the old shape (a day file, a saved party, a plain export) plays as darts
  const hardMage = fixture('hard-day.json').encounters[2].monsters.find(m => m.name === 'Mage');
  const old = Tac.expandTeam([hardMage], 'foes', false)[0];
  check(mm(old).targets === 3 && mm(old).dpr === '1d4 + 1' && mm(old).ext.darts && mm(old)._spell.upcastTargets === 1 && !mm(old)._spell.upcast, 'the old 3d4 + 3 attack at +99 is read as darts');

  const goblin = hp => { const g = R2.srd('Goblin Warrior'); g.hp = hp; return g; };
  const cast = (foes, L, opts) => {
    const b = R2.board([[R2.pc('Wizard'), 3, 5]], foes, opts), s = b.s, u = b.p[0];
    s.current = u; u.turnNo = 1; u.castAt = L || 0;
    const a = mm(u); s.spend(u, a); u.castAt = L || 0;
    s.doAction(u, a, { targets: [b.f[0]] });
    return { s, u, f: b.f, darts: s.events.filter(e => /Magic Missile.* dart/.test(e.text)) };
  };
  const three = cast([[goblin(1), 8, 4], [goblin(1), 8, 6], [goblin(1), 9, 5]]);
  check(three.darts.length === 3 && new Set(three.darts.map(e => e.target)).size === 3 && three.f.every(t => t.hp <= 0), `three darts go to three targets as each drops (${three.darts.map(e => e.target.split(':')[0])})`);
  const one = cast([[goblin(200), 8, 5]]);
  check(one.darts.length === 3 && one.darts.every(e => e.dmg >= 2 && e.dmg <= 5) && one.f[0].hp === 200 - one.darts.reduce((n, e) => n + e.dmg, 0), `each dart rolls its own 1d4 + 1 (${one.darts.map(e => e.dmg)})`);
  check(one.s.events.every(e => !/vs AC|CRIT|miss/.test(e.text)), 'no attack roll: no miss, no critical hit');
  const up = cast([[goblin(200), 8, 5]], 3);
  check(up.darts.length === 5, `cast with a 3rd-level slot: five darts (${up.darts.length})`);
  // armor, cover and Parry don't matter
  const knight = cast([[Object.assign(R2.srd('Knight'), { hp: 200, AC: 40 }), 8, 5]], 0, { cells: { '7,5': { t: 'cover' } } });
  check(knight.darts.length === 3 && knight.f[0].reaction, 'armor class and cover don\'t matter, and no Parry');
  // knowledge: a learning party re-picks on what it sees (the target drops), never on the true hit points
  const learn = cast([[goblin(1), 8, 4], [goblin(60), 8, 6]], 0, { know: { party: 'learn' } });
  check(learn.darts.length === 3 && learn.darts[0].target !== learn.darts[1].target, 'a downed target\'s remaining darts re-pick');
  const a = mm(one.u);
  check(one.s.hitChance(one.u, one.f[0], a) === 1, 'v2 reads a dart as certain to hit');
}

section('Rules pass 2: War Caster holds concentration with advantage');
{
  const rate = warCaster => {
    const w = R2.pc('Wizard'); if (warCaster) w.ext.warCaster = true;
    const b = R2.board([[w, 3, 5]], [[R2.srd('Bandit'), 9, 5]], { seed: 11, record: false }), s = b.s, u = b.p[0];
    u.saves = Object.assign({}, u.saves, { con: 0 }); u.saveBonus = 0; u.maxHp = 100000;
    let held = 0; const N = 4000;
    for (let i = 0; i < N; i++) { u.buffs = []; u.concentrating = 'spell'; u.hp = u.maxHp; s.damage(u, u, 20, {}); if (u.concentrating) held++; }
    return { rate: held / N, u, s, foe: b.f[0] };
  };
  const plain = rate(false), war = rate(true);
  check(Math.abs(plain.rate - 0.55) < 0.04 && Math.abs(war.rate - 0.7975) < 0.04, `DC 10, +0: held ${plain.rate.toFixed(3)} plain, ${war.rate.toFixed(3)} with War Caster (expect 0.55 / 0.80)`);
  check(war.u.warCaster === true && Math.abs(war.s.concFail(war.u, war.u, 0.4) - 0.16) < 1e-9 && plain.s.concFail(plain.u, plain.u, 0.4) === 0.4, 'v2\'s own estimate reads it');
}

section('Removed from the fight: Banishment, Maze, Plane Shift (rules)');
section('Cover from creatures: a fight of melee-only creatures plays the same with the rule on and off');
{
  const crypto = require('crypto');
  const meleeOnly = n => { const c = R2.pc(n); c.actions = c.actions.filter(a => !/handaxe|crossbow|javelin|bow|sling|spear|dart/i.test(a.name)); delete c.ext.spellbook; return c; };
  const day = () => {
    const mon = (name, k) => { const m = R2.srd(name); m.count = k; return m; };
    return { players: ['Barbarian', 'Fighter', 'Paladin', 'Monk'].map(meleeOnly), encounters: [{ monsters: [mon('Ghoul', 3), mon('Zombie', 3)] }, { monsters: [mon('Wolf', 4), mon('Ghoul', 2)] }] };
  };
  const hash = (seed, on) => crypto.createHash('sha1').update(JSON.stringify(Tac.runDay(day(), { seed, record: true, rules: { creatureCover: on } }).map(r => [r.won, r.rounds, r.events]))).digest('hex');
  check([501, 8420].every(s => hash(s, true) === hash(s, false)), 'nobody shoots or casts: no cover is ever asked for, the logs are the same');
  // a Dexterity save from far away: an ally in the line adds 2 (about 10 points of pass rate), rules.creatureCover false does not
  const b = R2.board([[R2.pc('Fighter'), 2, 5], [R2.pc('Cleric'), 6, 5]], [[R2.srd('Goblin Warrior'), 12, 5]]);
  const pass = on => { b.s.crowdOn = on; let c = 0; for (let i = 0; i < 3000; i++) if (b.s.saveRoll(b.p[0], 12, b.f[0], 'dex').success) c++; return c / 3000; };
  const off = pass(false), on = pass(true);
  check(on - off > 0.06 && on - off < 0.14, `a Dexterity save behind an ally passes ${Math.round(off * 100)} percent without the rule and ${Math.round(on * 100)} with it`);
}

} // part custom
if (part('custom')) {
{
  const setup = (opts, foeName) => {
    const b = R2.board([[BAN.give(R2.pc('Cleric'), 'banishment'), 3, 5], [R2.pc('Fighter'), 4, 7]], [[R2.srd(foeName || 'Hill Giant'), 10, 5], [R2.srd('Ogre'), 14, 9]], opts);
    const c = b.p[0], g = b.f[0];
    g.saves = Object.assign({}, g.saves, { cha: -40 });          // fails every Charisma save
    return { s: b.s, c, f: b.p[1], g, o: b.f[1], ba: BAN.act(c, /^Banishment/) };
  };
  let T = setup();
  check(T.ba && T.ba.ext.remove && T.ba.ext.remove.kind === 'banishment' && T.ba._range === 30 && T.ba._spell.conc && T.ba._spell.level === 4 && T.ba.buff.condition === 'Incapacitated',
    'Banishment is a level-4 concentration removal at 30 ft (2024), its plain-export stand-in Incapacitated');
  const home = { x: T.g.x, y: T.g.y };
  BAN.cast(T.s, T.c, T.ba, T.g);
  check(T.g.removed && T.g.removed.kind === 'banishment' && !T.g.onBoard && T.s.awayN === 1 && T.c.concentrating === T.ba.id && T.g.removed.until === T.c.concUntil && T.c.concUntil === T.s.round + 9,
    'a failed Charisma save takes it off the board, held by the caster\'s concentration for the minute (10 rounds)');
  check(!T.s.occupant(home.x, home.y, 2, null) && T.s.fits(T.o, home.x, home.y), 'its squares are free: anyone can stand there');
  const ctxF = T.s.v2Ctx(T.f, 30);
  check(!ctxF.foes.includes(T.g) && ctxF.foes.includes(T.o) && !T.s.enemiesOf(T.f).some(e => e === T.g && e.onBoard), 'the other side does not see it as a foe to fight');
  check(T.s.unitState(T.g).away === 'banishment' && !T.s.unitState(T.g).onBoard, 'the replay state says it is away');
  // nothing reaches it: a damage zone on its old squares, the reach maps
  T.s.zones = [{ zid: 9, src: T.f.uid, id: 'zz', dmg: true, cells: new Set([home.x + home.y * T.s.W]), hit: {}, act: BAN.act(T.f, /./) }];
  const hpG = T.g.hp; T.s.zoneTick(T.g); T.s.zoneEnter(T.g); T.s.zones = [];
  check(T.g.hp === hpG && !T.s.takenFor(T.o)[home.x + home.y * T.s.W], 'a damage zone on its old squares does not touch it, and its squares are not taken');
  // the caster's concentration breaks: it comes back to the space it left
  T.s.endConcentration(T.c, 'a test');
  check(!T.g.removed && T.g.onBoard && T.g.x === home.x && T.g.y === home.y && T.s.awayN === 0 && T.s.events.some(e => /Hill Giant reappears: Banishment/.test(e.text)), 'a broken concentration brings it back where it stood');
  // its space is taken: the nearest free one its (Large) body fits
  BAN.cast(T.s, T.c, T.ba, T.g);
  T.o.x = home.x; T.o.y = home.y; T.s.boardChanged();
  T.s.endConcentration(T.c, 'a test');
  check(T.g.onBoard && !(T.g.x === home.x && T.g.y === home.y) && Math.max(Math.abs(T.g.x - home.x), Math.abs(T.g.y - home.y)) <= 3 && !T.s.occupant(T.g.x, T.g.y, 2, T.g),
    `its space taken by the Ogre, it reappears in the nearest one it fits (${T.g.x},${T.g.y} for ${home.x},${home.y})`);
  // the caster drops / casts another concentration spell: it comes back
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g); T.s.downPC(T.c);
  check(T.g.onBoard && !T.g.removed, 'the caster dropping to 0 HP brings it back');
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g);
  const bless = BAN.act(T.c, /^Bless/); T.c.slotTurn = -1; T.s.spend(T.c, bless);
  check(T.g.onBoard && !T.g.removed && T.c.concentrating === bless.id, 'casting another concentration spell (Bless) brings it back');
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g); T.s.kill(T.c, T.g, 'test');
  check(T.g.onBoard && !T.g.removed, 'the caster dying brings it back');
  // a made save: nothing happens
  T = setup(); T.g.saves.cha = 40; BAN.cast(T.s, T.c, T.ba, T.g);
  check(T.g.onBoard && !T.g.removed && T.s.events.some(e => e.kind === 'save' && /Banishment.*saved/.test(e.text)), 'a made save leaves it on the board');
  // the minute is up: a giant comes back, a fiend (or elemental, fey, celestial, aberration) does not
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g); T.s.round = T.g.removed.until + 1; T.s.removalTick();
  check(T.g.onBoard && !T.g.dead && !T.c.concentrating, 'the full minute: a giant (not one of the five types) comes back and the spell ends');
  T = setup(); BAN.retype(T.g, 'Fiend (Demon)'); BAN.cast(T.s, T.c, T.ba, T.g); T.s.round = T.g.removed.until; T.s.removalTick();
  check(T.g.removed && !T.g.dead, 'a fiend is still away in the minute\'s last round');
  T.s.round++; T.s.removalTick();
  check(T.g.dead && T.g.fled === 'banished' && !T.g.onBoard && !T.g.removed && !T.c.concentrating && T.s.awayN === 0 && !T.s.foesStanding() === false,
    'a fiend held the full minute is gone for good (dead, fled: banished); the caster\'s concentration ends');
  const stays = type => { const X = setup(); BAN.retype(X.g, type); BAN.cast(X.s, X.c, X.ba, X.g); X.s.round = X.g.removed.until + 1; X.s.removalTick(); return X.g.dead; };
  check(['Aberration', 'Celestial', 'Elemental', 'Fey', 'Fiend (Devil)'].every(stays) && !['Undead', 'Dragon', 'Giant', 'Humanoid', 'Monstrosity'].some(stays), 'the five types stay away after the minute; undead, dragons, giants… come back');
  // Banishment ends the target's own concentration (2024: Incapacitated); the caster can be upcast for two
  T = setup(); T.g.concentrating = 'g-spell'; BAN.cast(T.s, T.c, T.ba, T.g);
  check(!T.g.concentrating, 'a banished creature loses its own concentration');
  T = setup(); T.o.saves = Object.assign({}, T.o.saves, { cha: -40 }); T.c.slots[4] = 1; T.c.castAt = 5; T.s.current = T.c; T.c.slotTurn = -1; T.s.spend(T.c, T.ba);
  T.s.doAction(T.c, T.ba, { targets: [T.g, T.o] }); T.s.current = null;
  check(T.g.removed && T.o.removed && T.s.awayN === 2, 'upcast at level 5 it takes two');
  T.s.endConcentration(T.c, 'test');
  check(T.g.onBoard && T.o.onBoard && T.s.awayN === 0, 'and both come back when it ends');
  // a removed creature's turn: nothing but its "until its next turn" effects ending
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g);
  T.f.buffs.push({ id: 'touch', name: 'Touch', src: T.g.uid, data: { condition: 'Paralyzed' }, expiry: '1 round' });
  const hp0 = T.f.hp, n0 = T.s.events.length; T.s.awayTurn(T.g);
  check(!T.f.buffs.some(b => b.id === 'touch') && T.f.hp === hp0 && T.s.events.slice(n0).every(e => e.kind === 'skip'), 'its turn: its 1-round effects end, it does nothing else');
  // innate: a statblock's "1/Day: Banishment" brings its own concentration
  {
    const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.srd('Ogre'), 10, 5]]);
    const ogre = b.f[0], ftr = b.p[0];
    const inn = BAN.mk('banishment', BAN.SD.banishment, { dc: 30, atk: 22, mod: 3, lvl: 9, cantripDice: 2 }, { freq: '1/day' });
    inn.id = 'ogre-banish'; inn.ext.innateSpell = true; const ia = Object.assign({}, Tac.finalizeAction ? Tac.finalizeAction(inn) : inn);
    ia._range = 30; ogre.actions.push(ia); ogre.uses.set(ia.id, 1); ftr.saves = { cha: -40 };
    b.s.current = ogre; b.s.spend(ogre, ia); b.s.doAction(ogre, ia, { targets: [ftr] }); b.s.current = null;
    check(ftr.removed && ogre.concentrating === ia.id && ogre.concUntil === b.s.round + 9, 'an innate Banishment (1/day) removes and holds it by concentration');
    b.s.kill(ogre, ftr, 'test');
    check(ftr.onBoard && !ftr.removed, 'and the caster\'s death brings the party member back');
  }
  // Maze: no save; a Study check (DC 20) each turn; escapes end the spell
  const mazeSet = intScore => {
    const b = R2.board([[BAN.give(R2.pc('Wizard'), 'maze'), 3, 5]], [[R2.srd('Hill Giant'), 10, 5]]);
    const w = b.p[0], g = b.f[0];
    if (intScore !== undefined) BAN.retype(g, g.tpl.type, { scores: Object.assign({}, g.tpl.ext.scores, { int: intScore }) });
    g.saves = Object.assign({}, g.saves, { cha: 40, int: 40 });
    return { s: b.s, w, g, ma: BAN.act(w, /^Maze/) };
  };
  let M = mazeSet(3);
  check(M.ma && M.ma._spell.level === 8 && M.ma.saveDC === 99 && M.ma.ext.remove.dc === 20 && M.ma._range === 60, 'Maze: level 8, 60 ft, no save, DC 20 to escape');
  BAN.cast(M.s, M.w, M.ma, M.g);
  check(M.g.removed && M.g.removed.kind === 'maze' && M.w.concUntil === M.s.round + 99, 'no save: it is in the maze, held for ten minutes (100 rounds)');
  for (let i = 0; i < 20; i++) M.s.awayTurn(M.g);
  check(M.g.removed && M.s.intCheck(M.g) === -4, 'Int 3 (-4): it never escapes (20 turns)');
  M = mazeSet(50); BAN.cast(M.s, M.w, M.ma, M.g); M.s.awayTurn(M.g);
  check(!M.g.removed && M.g.onBoard && !M.w.concentrating && M.s.events.some(e => /finds one/.test(e.text)), 'Int 50 (+20): its first Study finds the way out, and the spell ends');
  M = mazeSet(3); M.w.concentrating = null; BAN.cast(M.s, M.w, M.ma, M.g);
  const z = { zid: 1, src: M.g.uid, id: 'gz', follow: true, dmg: true, spec: { shape: 'emanation', size: 15 }, cells: new Set([0]), hit: {} };
  check(M.s.zoneCells(z).size === 0, 'a zone that follows a mazed creature (Spirit Guardians) catches nobody on the board');
  // Plane Shift: the 2024 spell has no hostile use; under the 2014 rule a touch, a Charisma save, gone for good
  const psSet = (rule, ac) => {
    const b = R2.board([[BAN.give(R2.pc('Cleric'), 'plane shift'), 3, 5]], [[R2.srd('Ogre'), 4, 5]], rule ? { rules: { planeShift: rule } } : {});
    const c = b.p[0], o = b.f[0];
    o.saves = Object.assign({}, o.saves, { cha: -40 }); if (ac) o.baseAC = ac;
    return { s: b.s, c, o, pa: BAN.act(c, /^Plane Shift/) };
  };
  let PS = psSet();
  check(PS.pa && PS.pa.ext.wtOnly && PS.pa.ext.remove.rule === '2014' && !PS.s.usable(PS.c, PS.pa), 'Plane Shift by default (2024): no hostile use, never usable; War Table only');
  PS = psSet('2014');
  check(PS.s.usable(PS.c, PS.pa) && PS.pa.ext.remove.toHit === 7, 'under the 2014 rule it is usable, with the caster\'s spell attack');
  BAN.cast(PS.s, PS.c, PS.pa, PS.o);
  check(PS.o.dead && PS.o.fled === 'banished' && !PS.o.onBoard && !PS.c.concentrating && !PS.s.foesStanding(), 'a hit and a failed save: gone for good, no concentration, the fight is won');
  PS = psSet('2014', 99); BAN.cast(PS.s, PS.c, PS.pa, PS.o);
  check(!PS.o.dead && PS.o.onBoard && PS.s.events.some(e => /melee spell attack .* misses/.test(e.text)), 'a miss: nothing happens');
  const lich = Parser.parse(R2.text('Lich')).monsters[0], lps = lich.actions.find(a => /^Plane Shift/.test(a.name));
  check(lps && lps.ext.remove && lps.ext.wtOnly && lps.freq && lps.freq.uses === 2, 'the Lich reads Plane Shift (2/day) as the War-Table-only removal');
  // the end of a fight: the party waits out a banishment (no turns), a fiend is gone, a giant comes back and the fight goes on
  T = setup(undefined, 'Hill Giant'); T.o.hp = 0; T.s.kill(T.o, T.f, 'test'); BAN.retype(T.g, 'Fiend'); BAN.cast(T.s, T.c, T.ba, T.g);
  const r0 = T.s.round; T.s.waitRounds = 0;
  check(!T.s.over() && T.s.waitOut() && T.s.round === r0 + 9 && T.s.waitRounds === 9 && T.s.events.some(e => e.kind === 'wait'), 'every foe gone or away: the party waits (9 rounds skipped, not counted against the cap)');
  T.s.round++; T.s.removalTick();
  check(T.g.dead && T.s.over() && !T.s.foesStanding(), 'the minute up, the fiend is gone: the party has won');
  T = setup(); T.o.hp = 0; T.s.kill(T.o, T.f, 'test'); BAN.cast(T.s, T.c, T.ba, T.g); T.s.waitRounds = 0;
  T.s.waitOut(); T.s.round++; T.s.removalTick();
  check(T.g.onBoard && !T.g.dead && !T.s.over(), 'a giant comes back after the wait: the fight goes on');
  T = setup(); T.o.hp = 0; T.s.kill(T.o, T.f, 'test'); T.f.hp = 0; T.s.downPC(T.f); BAN.cast(T.s, T.c, T.ba, T.g);
  T.s.waitOut();
  check(T.f.stable, 'the waiting party stabilises its downed');
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g);
  check(!T.s.waitOut(), 'no wait while a foe is still on the board');
  // a whole fight with a foe that only ever banishes (DC 40, at will) and two who hit: it ends, inside the cap
  {
    const banisher = R2.srd('Ogre'); banisher.name = 'Ogre Banisher';
    const inn = BAN.mk('banishment', BAN.SD.banishment, { dc: 40, atk: 32, mod: 3, lvl: 9, cantripDice: 2 }, { freq: 'at will' });
    inn.id = 'ob-banish'; inn.ext.innateSpell = true; banisher.actions = [inn];
    const t0 = Date.now(), res = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Barbarian')], encounters: [{ monsters: [Object.assign(banisher, { id: 'ob', mode: 'custom', count: 1 }), Object.assign(R2.srd('Ogre'), { id: 'o2', count: 2 })] }] }, { seed: 4, record: true, maxRounds: 30 });
    const r = res[0], waits = r.events.filter(e => e.kind === 'wait').length;
    check(r.rounds <= 30 + 10 * Math.max(1, waits) && Date.now() - t0 < 20000 && r.events.some(e => /is banished/.test(e.text)), `a foe that banishes at will: the fight ends (${r.won ? 'won' : 'not won'}, ${r.rounds} rounds, ${waits} waits, ${r.events.filter(e => /is banished/.test(e.text)).length} banished)`);
  }
}

section('Removed from the fight: v2\'s value for a removal (v2Remove)');
const withLRb = (m, n) => { m.ext.legendaryResistance = n; return m; };
{
  const setup = (foes, know, spell) => {
    const b = R2.board([[BAN.give(R2.pc('Cleric'), spell || 'banishment'), 3, 5], [R2.pc('Fighter'), 4, 7], [R2.pc('Barbarian'), 4, 3]], foes.map((f, i) => [f, 12 + 3 * i, 5]), { know: { party: know || 'open' } });
    const c = b.p[0]; return { s: b.s, c, f: b.f, a: BAN.act(c, /^(Banishment|Maze|Plane Shift)/) };
  };
  const val = (T, t) => T.s.v2Remove(T.c, T.a, t, T.s.v2Ctx(T.c, 30), false);
  let T = setup([R2.srd('Hill Giant')]);
  check(val(T, T.f[0]) === 0, `a lone giant comes back unchanged after the wait: worth nothing (${val(T, T.f[0])})`);
  T = setup([R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')]);
  const giantV = val(T, T.f[0]);
  check(giantV > 10, `a giant among ogres: worth its turns while the ogres fall (${giantV.toFixed(1)})`);
  T = setup([R2.srd('Air Elemental')]);
  const elemV = val(T, T.f[0]);
  check(elemV > 20, `a lone elemental: gone for good once the minute is up, so worth something where a lone giant is worth nothing (${elemV.toFixed(1)})`);
  T = setup([withLRb(R2.srd('Air Elemental'), 3)]);
  const lrV = val(T, T.f[0]);
  check(lrV > 0 && Math.abs(lrV - elemV * 0.4 / 3) < 0.5, `with 3 Legendary Resistance (open): legRes / 3 of it, a poor target (${lrV.toFixed(1)} against ${elemV.toFixed(1)})`);
  T = setup([withLRb(R2.srd('Air Elemental'), 3)], 'blind');
  check(Math.abs(val(T, T.f[0]) - elemV) < elemV * 0.6 + 1, 'blind: no LR seen yet, the first cast is priced as an ordinary one (it shows the LR)');
  // its save matters
  T = setup([R2.srd('Air Elemental')]); T.f[0].saves = Object.assign({}, T.f[0].saves, { cha: 30 });
  check(val(T, T.f[0]) < 0.5, 'a save it cannot fail: worth nothing');
  // Maze: no save, the escape chance from its Int
  const M = setup([R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')], 'open', 'maze');
  const dull = M.s.v2Remove(M.c, M.a, M.f[0], M.s.v2Ctx(M.c, 30), false);
  M.f[0].saves = Object.assign({}, M.f[0].saves, { int: 19 });
  const bright = M.s.v2Remove(M.c, M.a, M.f[0], M.s.v2Ctx(M.c, 30), false);
  check(dull > bright && bright > 0, `Maze on a dull giant (Int save -3) is worth more than on one that finds its way out (${dull.toFixed(1)} > ${bright.toFixed(1)})`);
  // holding it: v2Holding counts the foe it holds away, so another concentration spell has to beat it
  T = setup([R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')]); T.f[0].saves = Object.assign({}, T.f[0].saves, { cha: -40 });
  T.c.concentrating = null; BAN.cast(T.s, T.c, T.a, T.f[0]);
  const held = T.s.v2Holding(T.c, T.s.v2Ctx(T.c, 30));
  check(T.f[0].removed && held > 5, `a running Banishment is held at ${held.toFixed(1)} (concSwap prices dropping it)`);
  const conc = T.s.concValue(T.s.units.find(u => u.team === 'foes' && u.onBoard), T.c);
  check(conc > 3 + 5, `the foes see what the Cleric's concentration holds (${conc.toFixed(1)}): worth breaking`);
  // the burn plan leaves Maze out (no save, nothing to burn); the follow-up Banishment on a non-extraplanar boss only delays it
  const MB = setup([withLRb(R2.srd('Hill Giant'), 3)], 'open', 'maze');
  const bp = MB.s.v2BurnPlan(MB.c, MB.s.v2Ctx(MB.c, 30), false);
  check(!bp || !(bp.cands || []).some(c => /^Maze/.test(c.a.name)), 'Maze is never a burn-plan candidate');
}
section('Removed from the fight: AI-played fights (nothing reaches a removed creature, every fight ends)');
{
  const day = (foes, opts) => ({ players: [R2.pc('Fighter'), R2.pc('Barbarian'), R2.pc('Wizard'), BAN.give(R2.pc('Cleric'), 'banishment')], encounters: [{ monsters: foes }] });
  let removals = 0, bad = 0, badAoe = 0, fights = 0, gone = 0, back = 0, waits = 0, capped = 0;
  for (let i = 0; i < 24; i++) {
    const foes = i % 3 === 0 ? [R2.srd('Air Elemental')] : i % 3 === 1 ? [R2.srd('Air Elemental'), R2.srd('Air Elemental'), R2.srd('Ogre'), R2.srd('Ogre')] : [R2.srd('Hill Giant'), R2.srd('Hill Giant'), R2.srd('Goblin Warrior')];
    foes.forEach((f, k) => { f.id = f.id + '#' + k; });
    const res = Tac.runDay(day(foes), { seed: 700 + i * 31, record: true, know: { party: i % 4 === 3 ? 'learn' : 'open' } });
    for (const r of res) {
      fights++;
      const away = new Set();
      for (const e of r.events) {
        if (e.kind === 'effect' && /is banished to|vanishes into/.test(e.text)) { removals++; }
        if (e.target && away.has(e.target) && !(e.kind === 'effect' && / reappears/.test(e.text))) bad++;
        if (e.kind === 'aoe' && (e.hits || []).some(h => away.has(h))) badAoe++;
        for (const k in e.state || {}) { if (e.state[k].away) away.add(k); else away.delete(k); }     // each state is the unit's whole state
        if (e.kind === 'flee' && /for good/.test(e.text)) gone++;
        if (/ reappears/.test(e.text || '')) back++;
        if (e.kind === 'wait') waits++;
      }
      if (r.rounds > 40 + 10 * waits) capped++;
    }
  }
  check(removals >= 3, `the AI casts Banishment in these fights (${removals} removals in ${fights} fights; ${gone} gone for good, ${back} back, ${waits} waits)`);
  check(!bad && !badAoe, `no event aims at a removed creature (${bad}) and no area catches one (${badAoe})`);
  check(!capped, 'every fight ends inside the round cap and its waits');
}

section('Concentration: a spell that holds nothing (every save made) is let go');
{
  // a Wizard with the spell, `n` Knights, every save forced to `ok`
  const set = (spell, ok, n) => {
    const wiz = BAN.give(R2.pc('Wizard'), spell);
    const foes = []; for (let i = 0; i < (n || 1); i++) foes.push([R2.srd('Knight'), 9, 4 + i * 2]);
    const b = R2.board([[wiz, 5, 5]], foes), s = b.s, u = b.p[0], a = BAN.act(u, new RegExp('^' + spell, 'i'));
    const w = { s, u, a, f: b.f, ok };
    s.saveRoll = (t) => { const r = typeof w.ok === 'function' ? w.ok(t) : w.ok; return { success: r, total: r ? 20 : 1 }; };
    return w;
  };
  const cast = (w, ts) => { w.s.current = w.u; w.u.slotTurn = -1; w.s.spend(w.u, w.a); w.s.doAction(w.u, w.a, { targets: ts || [w.f[0]] }); w.s.current = null; };
  let w = set('hold person', true); cast(w);
  check(!w.u.concentrating, 'Hold Person: the target saves, no concentration is kept');
  check(w.s.events.some(e => /takes no hold/.test(e.text || '')), 'and the log says so');
  w = set('hold person', false); cast(w);
  check(w.u.concentrating === w.a.id, 'Hold Person: the target fails, concentration is held');
  w.ok = true; w.s.endTurn(w.f[0]);
  check(!w.u.concentrating && !w.f[0].buffs.some(b => b.src === w.u.uid), 'the target shakes it off at the end of its turn: the spell ends');
  w = set('hold person', t => t.uid.endsWith('0'), 2); w.ok = t => t === w.f[0]; cast(w, w.f);
  check(w.u.concentrating === w.a.id, 'two targets, one saves: still held on the other');
  w = set('banishment', true); cast(w);
  check(!w.u.concentrating, 'Banishment: the target saves, no concentration is kept');
  w = set('banishment', false); cast(w);
  check(w.u.concentrating === w.a.id && w.f[0].removed, 'Banishment: the target fails and is held away');
  w = set("tasha's hideous laughter", false); cast(w);
  check(w.u.concentrating === w.a.id, 'Hideous Laughter lands');
  w.ok = true; w.s.damage(w.u, w.f[0], 3, { type: 'force' });
  check(!w.u.concentrating, 'the target is hurt out of Hideous Laughter: the spell ends');
  w = set('moonbeam', true); cast(w);
  check(w.u.concentrating === w.a.id, 'Moonbeam (re-used on later turns) is held after a made save');
}

section('Counterspell: only a cast can be countered, not a running spell used again');
{
  // a Druid with the spell against a Mage that counters whatever it is offered; the Druid always fails the Con save
  const set = spell => {
    const dr = BAN.give(R2.pc('Druid'), spell);
    const b = R2.board([[dr, 5, 5]], [[R2.srd('Mage'), 12, 5]]);
    const s = b.s, u = b.p[0], m = b.f[0], a = BAN.act(u, new RegExp('^' + spell, 'i'));
    s.saveRoll = () => ({ success: false, total: 1 });
    s.counterValue = () => 100;          // what a counter is worth is not under test here
    const countered = () => s.events.filter(e => /fizzles/.test(e.text || '')).length;
    // one turn of the Druid's, the Mage's reaction ready or not
    const turn = (n, ready) => { s.round = n; u.turnNo = n; m.reaction = ready; BAN.cast(s, u, a, m); };
    return { s, u, m, a, turn, countered, slots: () => u.slots.join() };
  };
  for (const spell of ['call lightning', 'moonbeam', 'spiritual weapon', 'heat metal', 'hex']) {
    const w = set(spell);
    w.turn(1, false);
    const slots = w.slots();
    w.turn(2, true); w.turn(3, true);
    check(!w.countered() && w.m.reaction && w.u.concentrating === w.a.id && w.slots() === slots,
      `${spell}: used again on later turns, it is not countered, gives no slot back and stays held (${w.countered()} countered)`);
  }
  let w = set('call lightning');
  const full = w.slots();
  w.turn(1, true);
  check(w.countered() === 1 && !w.u.concentrating && w.slots() === full, 'the cast itself is countered: slot kept, no concentration');
  w.turn(2, true);
  check(w.countered() === 2 && !w.u.concentrating && w.slots() === full, 'casting it again next turn is a new cast and can be countered again');
  w.turn(3, false);
  const paid = w.slots();
  w.turn(4, true);
  check(w.countered() === 2 && paid !== full && w.slots() === paid && w.u.concentrating === w.a.id, 'once it has gone off, its next bolt cannot be countered');

  // a free cast paid no slot, so none comes back
  w = set('call lightning');
  w.a.ext = Object.assign({}, w.a.ext, { freeCast: 'Gift' }); w.u.uses.set('res:Gift', 1);
  const before = w.slots();
  w.turn(1, true);
  check(w.countered() === 1 && w.slots() === before && w.u.uses.get('res:Gift') === 0, `a countered free cast gives back no slot (${before} -> ${w.slots()})`);

  // concentration set by something other than a spellbook (an innate spell, an item) ends with the counter too
  w = set('moonbeam');
  const innate = { id: 'in-conc', name: 'Innate Hold', type: 'buff', target: 'self', actionSlot: 0, targets: 1, freq: '1/day', condition: 'default', buff: { duration: 'entire encounter' }, ext: { innateSpell: true, conc: true } };
  w.u.actions.push(innate); w.u.uses.set('in-conc', 1); w.m.reaction = true;
  BAN.cast(w.s, w.u, innate, w.u);
  check(w.countered() === 1 && !w.u.concentrating, 'a countered innate concentration spell is not concentrated on');
}

section('Counterspell: both rules, from a statblock with no spell slots (SRD Mage and Lich)');
{
  const set = rule => {
    const dr = BAN.give(R2.pc('Druid'), 'call lightning');
    const b = R2.board([[dr, 5, 5]], [[R2.srd('Mage'), 12, 5]], { rules: { counterspell: rule } });
    const s = b.s, u = b.p[0], m = b.f[0], a = BAN.act(u, /^call lightning/i);
    s.saveRoll = () => ({ success: false, total: 1 });
    s.counterValue = () => 100;
    const lines = re => s.events.filter(e => re.test(e.text || '')).map(e => e.text);
    const turn = (n, ready) => { s.round = n; u.turnNo = n; m.reaction = ready; BAN.cast(s, u, a, m); };
    return { s, u, m, a, turn, lines };
  };
  for (const rule of ['2024', '2014']) {
    const w = set(rule), full = w.u.slots[2], spent = rule === '2014' ? 1 : 0;
    w.turn(1, true);
    check(w.lines(/fizzles/).length === 1 && !w.u.concentrating && w.u.slots[2] === full - spent, `${rule}: the cast is countered, ${spent ? 'its slot is spent' : 'its slot is kept'} (${full} -> ${w.u.slots[2]})`);
    w.turn(2, true);
    check(w.lines(/fizzles/).length === 2 && !w.u.concentrating && w.u.slots[2] === full - 2 * spent, `${rule}: cast again, it is countered again`);
    w.turn(3, false);
    const paid = w.u.slots[2];
    w.turn(4, true);
    check(w.lines(/fizzles/).length === 2 && w.m.reaction && w.u.concentrating === w.a.id && w.u.slots[2] === paid, `${rule}: the running spell used again is not countered`);
  }
  let w = set('2024');
  w.turn(1, true);
  check(/vs DC 14, slot kept/.test(w.lines(/fizzles/)[0] || ''), '2024: the Mage counters at its statblock save DC (14): ' + w.lines(/fizzles/)[0]);

  // 2014: a Counterspell with no slot is a 3rd-level one, so a 4th-level cast needs the check (Int +3 for the Mage)
  for (const [die, works] of [[20, true], [2, false]]) {
    w = set('2014');
    w.u.slots[2] = 0; w.u.slots[3] = 1;
    w.s.d20 = () => die;
    w.turn(1, true);
    const line = w.lines(/Counterspell/)[0] || '';
    check(new RegExp((works ? 'fizzles' : 'goes off') + ' \\(check ' + (die + 3) + ' vs DC 14\\)').test(line) && !!w.u.concentrating === !works && w.u.slots[3] === 0,
      `2014: a level-4 cast against the Mage, die ${die}: ${line}`);
  }

  const b = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Mage'), 12, 5], [R2.srd('Lich'), 12, 9]]);
  check(b.s.counterBonus(b.f[0]) === 3 && b.s.counterBonus(b.f[1]) === 5 && b.s.spellDcOf(b.f[1]) === 20, `check bonus Mage +3, Lich +5: ${b.s.counterBonus(b.f[0])}, ${b.s.counterBonus(b.f[1])}`);
  const lv = (m, re) => (m.actions.find(a => re.test(a.name)).ext || {}).innateLevel;
  check(lv(R2.srd('Mage'), /^Fireball/) === 4 && lv(R2.srd('Lich'), /^Fireball/) === 5 && lv(R2.srd('Mage'), /^Cone Of Cold/) === 5, 'an innate "(level N version)" counts as that level');

  // whole fights: the 2014 rules once crashed as soon as a slotless monster looked at a spell
  for (const rule of ['2024', '2014']) for (const name of ['Mage', 'Lich']) {
    let counters = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const r = Tac.runDay({ players: ['Wizard', 'Cleric', 'Sorcerer', 'Druid', 'Fighter'].map(R2.pc), encounters: [{ monsters: [R2.srd(name)] }] }, { seed, record: true, rules: { counterspell: rule } })[0];
      counters += r.events.filter(e => /Counterspell.*(fizzles|goes off)/.test(e.text || '')).length;
    }
    check(counters > 0, `${rule}: fights against the ${name} run and it counters (${counters})`);
  }
}

} // part custom
