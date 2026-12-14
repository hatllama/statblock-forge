/* Phase 9 sheet features and Witch Bolt (part late). */
'use strict';
const fs = require('fs');
const path = require('path');
const { Tac, check, section, part } = require('./harness.js');
const { cells } = require('./lib-rules.js');
const { R2, P9 } = require('./lib-builders.js');

if (part('late')) {
section('Phase 9 feature catalog: names from every sheet line, counted and not-modelled features (docs/ai-v2.md "Phase 9")');
{
  const c = P9.sheet('Fighter', ['Feats: Tough, Alert, Telekinetic', 'Fighting Style: Defense']);
  check(P9.feat(c, /^Tough$/).how === 'counted' && P9.feat(c, /^Alert$/).how === 'counted' && P9.feat(c, /Defense/).how === 'counted', 'Tough, Alert and Defense are read as in the sheet\'s numbers');
  check(P9.feat(c, /^Telekinetic$/).how === 'not modelled' && /Telekinetic \(/.test(c._notes.join('|')), 'Telekinetic is read and listed as not modelled, with the reason');
  check(c.AC === 16 && c.hp === 44, 'counted features change no number');
  const d = P9.sheet('Fighter', ['Features: Fighting Style (Archery), Second Wind, Mountain Born (Goliath)']);
  check(P9.feat(d, /Archery/).how === 'counted' && P9.feat(d, /Second Wind/).how === 'modelled' && d.ext.resist.indexOf('cold') >= 0, '"Fighting Style (Archery)", a class feature already read (Second Wind), Mountain Born (cold resistance) on a Features line');
  const n = P9.SR.read('Tester\nLevel 3 Human Rogue\nArmor Class 14 Hit Points 20 Speed 30 ft.\nSTR 10 (+0) DEX 16 (+3) CON 12 (+1) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nAttacks\nShortsword | +5 | 1d6+3 piercing').player;
  check(!n.ext.features, 'a sheet that names no feature gets no feature list');
}

section('Phase 9 fighting styles: Great Weapon Fighting, the off-hand attack, Protection, Interception, Blind Fighting');
{
  const E = Tac;
  check(Math.abs(E.avgDiceFx('2d6', { floor: 3 }) - 8) < 0.01 && Math.abs(E.avgDiceFx('2d6', { reroll: 2 }) - 8.333) < 0.01 && Math.abs(E.avgDiceFx('1d12 + 3', { floor: 3 }) - 9.75) < 0.01 && E.avgDiceFx('1d8') === 4.5,
    'Great Weapon Fighting averages: 2d6 8 (2024 floor), 8.33 (2014 reroll), 1d12 + 3 9.75, none = plain');
  { const R = E.makeRng(7); let lo = 99; for (let i = 0; i < 300; i++) lo = Math.min(lo, E.rollDiceFx('2d6', R, false, { floor: 3 })); check(lo === 6, '2024 Great Weapon Fighting: 2d6 never rolls under 6 (' + lo + ')'); }
  const gw = P9.sheet('Fighter', ['Fighting Style: Great Weapon Fighting'], { attacks: ['Greatsword | +6 | 2d6+3 slashing', 'Longbow | +5 | 1d8+2 piercing'] });
  const gs = P9.act(gw, /^Greatsword/), lb = P9.act(gw, /^Longbow/);
  check(gs.ext.dieFx && gs.ext.dieFx.floor === 3 && !lb.ext.dieFx, 'the style goes on the two-handed melee weapon, not the bow');
  const v14 = P9.SR.read('Tester\nLevel 5 Human Fighter\nArmor Class 16 Hit Points 44 Speed 30 ft.\nSTR 16 (+3) DEX 14 (+2) CON 14 (+2) INT 10 (+0) WIS 12 (+1) CHA 14 (+2)\nAttacks\nGreataxe | +6 | 1d12+3 slashing', {}).player;
  check(!P9.act(v14, /^Greataxe/).ext.dieFx, 'no style named, no die change');
  const dw = P9.sheet('Rogue', ['Weapon Mastery: Shortsword'], { attacks: ['Shortsword | +5 | 1d6+3 piercing', 'Dagger | +5 | 1d4+3 piercing'] }), oh = P9.act(dw, /off-hand/);
  check(oh && oh.actionSlot === 1 && oh.ext.afterAttack && oh.ext.wtDpr === '1d4' && /^1d4 \+ \dd6$/.test(oh.dpr), 'two Light weapons: an off-hand bonus attack with its dice only (and Sneak Attack): ' + (oh && oh.dpr));
  const tw = P9.sheet('Fighter', ['Fighting Style: Two-Weapon Fighting'], { attacks: ['Scimitar | +5 | 1d6+3 slashing', 'Shortsword | +5 | 1d6+3 piercing'] });
  check(P9.act(tw, /off-hand/).dpr === '1d6 + 3', 'Two-Weapon Fighting adds the modifier to the off-hand attack');
  const big = P9.sheet('Fighter', [], { attacks: ['Greatsword | +6 | 2d6+3 slashing', 'Dagger | +5 | 1d4+2 piercing', 'Handaxe | +5 | 1d6+2 slashing'] });
  check(!P9.act(big, /off-hand/), 'no off-hand attack when the main attack is a two-handed weapon');
  // the off-hand attack waits for the Attack action
  const b = R2.board([[R2.cp(dw), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), s = b.s, r = b.p[0], o = b.f[0];
  s.current = r; s.turnSeq = 3;
  const offA = r.actions.find(a => a.ext && a.ext.afterAttack);
  const pick = phase => { const x = s.v2Bonus(r, phase, phase === 'post' ? null : undefined); return x && x.a === offA; };
  check(!pick('pre') && !pick('post'), 'before any Attack action, no off-hand attack is offered');
  s.doAction(r, r.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !(a.ext && a.ext.wtOnly)), { targets: [o] });
  check(r.atkSeq === 3 && pick('post'), 'after the Attack action, the off-hand attack is the bonus option');
  // Protection and Interception in the vocabulary
  const pr = P9.sheet('Fighter', ['Fighting Style: Protection', 'Fighting Style: Interception']);
  check(!Tac.validateTraits(pr.ext, pr.actions).length, 'Protection and Interception traits validate: ' + Tac.validateTraits(pr.ext, pr.actions).join('; '));
  const b2 = R2.board([[R2.cp(pr), 5, 5], [R2.pc('Wizard'), 5, 6]], [[R2.srd('Ogre'), 6, 6]]), s2 = b2.s; s2.tNearSetup();
  const [g, wz] = b2.p, og = b2.f[0], club = og.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && (a._range || 5) <= 10);
  const ar = s2.attackRoll(og, wz, club, {});
  check(ar.dis && !g.reaction, 'Protection: an attack on the ally beside it has Disadvantage and takes its reaction');
  g.reaction = true; s2.tNear = null; s2.tNearSetup();
  s2.tNear.nearAttack = null;
  const was = wz.hp; s2.damage(og, wz, 20, { attack: true, roll: true, a: club });
  check(wz.hp > was - 20 && !g.reaction, `Interception: the ally takes 1d10 + 3 less (${was - wz.hp} of 20)`);
  const bf = P9.sheet('Fighter', ['Fighting Style: Blind Fighting']);
  check(bf.ext.blindsight === true, 'Blind Fighting: blindsight');
}

section('Phase 9 feats: Great Weapon Master, Sharpshooter, Crossbow Expert, Polearm Master, Sentinel, Heavy Armor Master, species traits');
{
  const facts = (feats, atk, cls) => P9.SR.read(JSON.stringify({ name: 'Tester', classes: [{ name: cls || 'fighter', level: 5 }], scores: [16, 14, 14, 10, 12, 10], hp: 44, ac: 16,
    attacks: atk || [{ name: 'Greatsword', toHit: 6, dmg: '2d6 + 3', type: 'slashing', range: 5 }], features: feats }), { id: 'facts' }).player;
  const g24 = facts(['Great Weapon Master']), gs = P9.act(g24, /^Greatsword/);
  check(gs.dpr === '2d6 + 3 + 3' && g24.ext.hew === true && !P9.act(g24, /−5\/\+10/), '2024 Great Weapon Master: + PB on the Heavy weapon, Hew, no power attack (' + gs.dpr + ')');
  const g14 = facts(['Great Weapon Master: Before you make a melee attack with a heavy weapon, you can choose to take a -5 penalty to the attack roll. If the attack hits, you add +10 to the attack\'s damage.']);
  const pa = P9.act(g14, /Great Weapon Master, −5\/\+10/);
  check(pa && pa.toHit === 1 && pa.dpr === '2d6 + 3 + 10' && pa.ext.wtOnly && P9.act(g14, /^Greatsword.*Extra Attack/).dpr === '2d6 + 3', '2014 Great Weapon Master (from its text): a −5/+10 variant beside the plain swing');
  // v2 takes the variant against a low AC and the plain swing against a high one (expected value with the AC it knows)
  const pick = ac => { const m = R2.srd('Ogre'); m.AC = ac; const b = R2.board([[R2.cp(g14), 5, 5]], [[m, 6, 5]]); const u = b.p[0], t = b.f[0];
    const plain = u.actions.find(a => /^Greatsword.*Extra Attack/.test(a.name)), pw = u.actions.find(a => /−5\/\+10/.test(a.name)); return b.s.expected(u, pw, t) > b.s.expected(u, plain, t); };
  check(pick(9) && !pick(20), 'the power attack is worth more against AC 9 and less against AC 20');
  // Hew: a kill with the free bonus action, one more attack
  {
    const m1 = R2.srd('Goblin Warrior'), m2 = R2.srd('Goblin Warrior');
    const b = R2.board([[R2.cp(g24), 5, 5]], [[m1, 6, 5], [m2, 6, 6]]), s = b.s, u = b.p[0], [t1, t2] = b.f;
    t1.hp = 1; s.current = u; s.turnSeq = 4; u.freeBonusSeq = 4;
    const sw = Object.assign({}, u.actions.find(a => /^Greatsword/.test(a.name)), { toHit: 40, targets: 1 });
    s.events = []; s.attackOnce(u, sw, t1, {});
    check(t1.hp <= 0 && s.events.some(e => /hews on/.test(e.text)) && s.events.some(e => /\(Hew\)/.test(e.text) && e.target === t2.uid) && u.freeBonusSeq === 0, 'Hew: a kill, then one more attack at the next goblin with the bonus action');
    t2.hp = 1; s.turnSeq = 5; s.events = []; s.attackOnce(u, sw, t2, {});
    check(!s.events.some(e => /hews on/.test(e.text)), 'no Hew when the bonus action is not free');
  }
  const ss = facts(['Sharpshooter'], [{ name: 'Longbow', toHit: 7, dmg: '1d8 + 4', type: 'piercing', range: 150 }]);
  check(ss.ext.closeShot && ss.ext.traits.some(t => t.when === 'beforeAction' && t.do[0].ignoreCover) && !Tac.validateTraits(ss.ext, ss.actions).length, '2024 Sharpshooter: ignores cover, no Disadvantage in melee range');
  const ss14 = facts(['Sharpshooter: ... you can choose to take a -5 penalty to the attack roll. If the attack hits, you add +10 to the attack\'s damage.'], [{ name: 'Longbow', toHit: 7, dmg: '1d8 + 4', type: 'piercing', range: 150 }]);
  check(P9.act(ss14, /Sharpshooter, −5/) && !ss14.ext.closeShot, '2014 Sharpshooter: the −5/+10 variant, no close-shot rule');
  const ce = facts(['Crossbow Expert'], [{ name: 'Rapier', toHit: 6, dmg: '1d8 + 3', type: 'piercing', range: 5 }, { name: 'Hand Crossbow', toHit: 6, dmg: '1d6 + 3', type: 'piercing', range: 30 }]);
  check(ce.ext.closeShot && P9.act(ce, /Crossbow Expert/) && P9.act(ce, /Crossbow Expert/).ext.afterAttack, 'Crossbow Expert: close shots, and the hand crossbow as a bonus attack after the Attack action');
  const pm = facts(['Polearm Master'], [{ name: 'Glaive', toHit: 6, dmg: '1d10 + 3', type: 'slashing', range: 10 }]);
  const butt = P9.act(pm, /butt/), rs = P9.act(pm, /Reactive Strike/);
  check(butt && butt.dpr === '1d4 + 3' && butt.ext.afterAttack && butt.ext.range === 10 && rs && rs.actionSlot === 4 && rs.ext.brace, 'Polearm Master: the 1d4 butt-end bonus attack and Reactive Strike (a reaction when a foe enters its reach)');
  { // Reactive Strike plays: an ogre walking into the glaive's reach draws the reaction attack
    const b = R2.board([[R2.cp(pm), 5, 5]], [[R2.srd('Ogre'), 9, 5]]), s = b.s, u = b.p[0], o = b.f[0];
    s.events = []; s.current = o; s.moveAlong(o, [{ x: 8, y: 5 }, { x: 7, y: 5 }]);
    check(s.events.some(e => e.kind === 'react' && /braces/.test(e.text) && e.uid === u.uid) && !u.reaction, 'Reactive Strike: a foe coming into reach takes the swing');
  }
  { // Sentinel
    const sn = facts(['Sentinel']);
    const b = R2.board([[R2.cp(sn), 5, 5], [R2.pc('Wizard'), 5, 7]], [[R2.srd('Goblin Warrior'), 6, 5]]), s = b.s, [u, wz] = b.p, gb = b.f[0];
    s.tNearSetup(); u.actions.forEach(a => { if (a.type === 'atk') a.toHit = 40; });
    s.events = []; s.current = gb; gb.disengaged = true; s.moveAlong(gb, [{ x: 7, y: 5 }, { x: 8, y: 5 }]);
    check(s.events.some(e => e.kind === 'oa' && e.uid === u.uid) && (gb.hp <= 0 || (gb.x === 6 && s.events.some(e => /Sentinel/.test(e.text)))), 'Sentinel: Disengage does not stop its opportunity attack, and a hit stops the mover');
    const b2 = R2.board([[R2.cp(sn), 5, 5], [R2.pc('Wizard'), 6, 6]], [[R2.srd('Ogre'), 6, 4]]), s2 = b2.s, [u2, w2] = b2.p, og = b2.f[0];
    s2.tNearSetup(); s2.events = [];
    const club = Object.assign({}, og.actions.find(a => a.type === 'atk' && a.actionSlot === 0), { toHit: 40, targets: 1 });
    s2.current = og; s2.attackOnce(og, club, w2, {});
    check(s2.events.some(e => e.kind === 'oa' && e.uid === u2.uid && /Sentinel/.test(e.text)) && !u2.reaction, 'Sentinel: a foe beside it that hits an ally draws its reaction attack');
  }
  const ham = facts(['Heavy Armor Master']);
  { const b = R2.board([[R2.cp(ham), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), s = b.s, u = b.p[0], o = b.f[0]; const club = o.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
    const was = u.hp; s.damage(o, u, 10, { attack: true, roll: true, a: club, type: 'bludgeoning' }); check(was - u.hp === 7, `Heavy Armor Master: a bludgeoning hit for 10 takes 7 (${was - u.hp})`); }
  const sp = facts(['Fey Ancestry', 'Fury of the Small', 'Dwarven Resilience'], null, 'rogue');
  check(sp.ext.saveAdvVs.indexOf('charmed') >= 0 && sp.ext.saveAdvVs.indexOf('poisoned') >= 0 && sp.ext.resist.indexOf('poison') >= 0 && sp.ext.resources['Fury of the Small'].uses === 3 && !Tac.validateTraits(sp.ext, sp.actions).length,
    'species: Fey Ancestry (Charmed), Dwarven Resilience (Poisoned, poison resistance), Fury of the Small (PB a day, + PB once a turn)');
}

section('Phase 9 Paladin and Barbarian: Aura of Protection, Aura of Courage, Radiant Strikes, Divine Strike, Spirit Shield, Ancestral Protectors');
{
  const pal = lvl => P9.sheet('Paladin', [], { level: lvl, scores: 'STR 16 (+3)  DEX 10 (+0)  CON 14 (+2)  INT 8 (-1)  WIS 10 (+0)  CHA 16 (+3)' });
  const p5 = pal(5), p11 = pal(11);
  check(!(p5.ext.traits || []).some(t => /Aura/.test(t.name)) && p11.ext.traits.some(t => t.name === 'Aura of Protection' && t.do[0].bonus === 3 && t.if[0].within === 10) && p11.ext.auraImmune && p11.ext.traits.some(t => t.name === 'Radiant Strikes'),
    'a level 11 Paladin with no feature list: Aura of Protection (+3, 10 ft), Aura of Courage, Radiant Strikes; none at level 5');
  check(!Tac.validateTraits(p11.ext, p11.actions).length, 'the Paladin traits validate: ' + Tac.validateTraits(p11.ext, p11.actions).join('; '));
  { // the aura in play: an ally beside it saves at +3; Frightened does not hold within 10 ft
    const b = R2.board([[R2.cp(p11), 5, 5], [R2.pc('Wizard'), 6, 5]], [[R2.srd('Ogre'), 12, 5]]), s = b.s, [pp, wz] = b.p, og = b.f[0];
    s.tNearSetup();
    const sums = () => { let t = 0; for (let i = 0; i < 400; i++) t += s.saveRoll(wz, 15, og, 'wis').total; return t / 400; };
    const near = sums(); wz.x = 20; wz.y = 10; s.boardChanged(); const far = sums();
    check(near - far > 2.4 && near - far < 3.6, `Aura of Protection: +3 on the ally's saves within 10 ft (${(near - far).toFixed(2)})`);
    wz.x = 6; wz.y = 5; s.boardChanged();
    s.addBuff(wz, og, { id: 'fear', name: 'Frightful' }, { duration: '1 round', condition: 'Frightened' });
    check(!s.conds(wz).has('Frightened') && !s.fearOf(wz), 'Aura of Courage: Frightened has no effect on an ally within 10 ft');
    wz.x = 20; wz.y = 10; s.boardChanged();
    check(s.conds(wz).has('Frightened'), '… and takes hold again out of the aura');
  }
  const cl = P9.sheet('Cleric', ['Features: Divine Strike'], { level: 8 });
  check(cl.ext.traits.some(t => t.name === 'Divine Strike' && t.once === 'turn' && t.do[0].extraDamage.dice === '1d8'), 'Cleric 8 Divine Strike: once a turn 1d8 on a weapon hit');
  const bb = P9.sheet('Barbarian', ['Features: Rage, Ancestral Protectors, Spirit Shield'], { level: 6 });
  check(bb.ext.protectors && bb.ext.traits.some(t => t.name === 'Spirit Shield' && t.do[0].reduce === '2d6' && t.if.some(c => c.buffOn === 'Rage')), 'Ancestral Guardian 6: Ancestral Protectors and Spirit Shield (2d6, while raging)');
  {
    const b = R2.board([[R2.cp(bb), 5, 5], [R2.pc('Wizard'), 6, 6]], [[R2.srd('Ogre'), 6, 4]]), s = b.s, [br, wz] = b.p, og = b.f[0];
    s.tNearSetup();
    const club = Object.assign({}, og.actions.find(a => a.type === 'atk' && a.actionSlot === 0), { targets: 1 });
    let was = wz.hp; s.damage(og, wz, 12, { attack: true, roll: true, a: club });
    check(was - wz.hp === 12 && br.reaction, 'Spirit Shield: nothing while not raging');
    const rage = br.actions.find(a => /^Rage/.test(a.name)); s.addBuff(br, br, rage, rage.buff);
    wz.hp = wz.maxHp; was = wz.hp; s.damage(og, wz, 12, { attack: true, roll: true, a: club });
    check(was - wz.hp < 12 && !br.reaction, `Spirit Shield: raging, it cuts the ally's damage with its reaction (${was - wz.hp} of 12)`);
    br.reaction = true; s.current = br; s.turnSeq = 9; br.turnNo = 2;
    const sw = Object.assign({}, br.actions.find(a => a.actionSlot === 0 && a.type === 'atk'), { toHit: 40, targets: 1 });
    s.attackOnce(br, sw, og, {});
    check(og.protBy && og.protBy.uid === br.uid, 'Ancestral Protectors: its first raging hit marks the ogre');
    let dis = 0; for (let i = 0; i < 50; i++) if (s.attackRoll(og, wz, club, { noReact: true }).dis) dis++;
    let disB = 0; for (let i = 0; i < 50; i++) if (s.attackRoll(og, br, club, { noReact: true }).dis) disB++;
    br.reaction = false; wz.hp = wz.maxHp; was = wz.hp; s.damage(og, wz, 12, { attack: true, roll: true, a: club });     // (no Spirit Shield this time)
    check(dis === 50 && disB === 0 && was - wz.hp === 6, `… the ogre has Disadvantage on the wizard, not the barbarian, and the wizard takes half (${was - wz.hp})`);
    br.turnNo = 3;
    check(!s.protBy(og), '… until the barbarian\'s next turn');
  }
}

section('Phase 9 Battle Master maneuvers and Turn Undead');
{
  const bm = P9.sheet('Fighter (Battle Master)', ['Maneuvers: Trip Attack, Riposte, Precision Attack, Pushing Attack'], { level: 7 });
  const trip = P9.act(bm, /^Trip Attack/), push = P9.act(bm, /^Pushing Attack/), rip = P9.act(bm, /^Riposte/);
  check(bm.ext.resources['Superiority Dice'].uses === 5 && bm.ext.resources['Superiority Dice'].reset === 'sr', 'Battle Master 7: five superiority dice, back on a short rest');
  check(trip && trip.ext.maneuver.die === 'd8' && trip.riderEffect.dc === 14 && trip.ext.riderSave === 'str' && trip.ext.prone && trip.targets === 2 && push && push.ext.onHit.push === 15 && rip && rip.actionSlot === 4 && rip.ext.riposte.bonus === '1d8' && rip.ext.resource === 'Superiority Dice',
    'Trip and Pushing are variants of the Extra Attack routine (DC 8 + PB + Str), Riposte a reaction paying a die');
  check(P9.feat(bm, /Precision Attack/).how === 'modelled' && bm.ext.toHitBoost[0].die === 'd8' && P9.feat(bm, /^Trip Attack/).how === 'modelled', 'Precision Attack is a die added to a near miss');
  check(!Tac.validateTraits(bm.ext, bm.actions).length, 'the maneuvers\' preconditions validate');
  { // one die, on the first hit only; none left: not usable
    const b = R2.board([[R2.cp(bm), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), s = b.s, u = b.p[0], o = b.f[0];
    const tr = Object.assign({}, u.actions.find(a => /^Trip Attack/.test(a.name)), { toHit: 40 });
    s.current = u; s.events = []; s.resolveAttackAction(u, tr, [o], {});
    check(u.uses.get('res:Superiority Dice') === 4 && s.events.filter(e => /\+ Trip Attack/.test(e.text)).length === 1, 'Trip Attack: both swings hit, one die spent, on the first');
    u.uses.set('res:Superiority Dice', 0);
    check(!s.usable(u, u.actions.find(a => /^Trip Attack/.test(a.name))), 'no die left: the maneuver variants are not usable');
  }
  const typed = P9.SR.read(fs.readFileSync(path.join(__dirname, 'sheets', 'typed.txt'), 'utf8')).player;
  check(typed.ext.resources && typed.ext.resources['Superiority Dice'] && /names no maneuver/.test(typed._notes.join('|')), 'a Battle Master sheet that names no maneuver: the dice, and a note');
  const cl = P9.sheet('Cleric', [], { level: 5 }), tu = P9.act(cl, /^Turn Undead/);
  check(tu && tu.type === 'debuff' && tu.ext.targetTypes[0] === 'undead' && tu.ext.endsOnDamage && tu.ext.resource === 'Channel Divinity' && cl.ext.resources['Channel Divinity'].uses === 2, 'a level 5 Cleric with no feature list: Turn Undead, undead only, ends on damage, on the Channel Divinity pool (2 uses)');
  {
    const b = R2.board([[R2.cp(cl), 5, 5]], [[R2.srd('Zombie'), 7, 5], [R2.srd('Ogre'), 7, 6]]), s = b.s, u = b.p[0], [z, og] = b.f;
    const t = u.actions.find(a => /^Turn Undead/.test(a.name));
    check(s.v2Value(u, t, og, s.v2Ctx(u, 0)).val === 0 && s.v2Value(u, t, z, s.v2Ctx(u, 0)).val > 0, 'v2 prices Turn Undead on the zombie only');
    t.saveDC = 99; s.doAction(u, t, { targets: [z, og] });
    check(s.incap(z) && !s.incap(og), 'Turn Undead: the zombie is turned, the ogre untouched');
  }
}

section('Phase 9 Quickened Spell');
{
  const sc = P9.sheet('Sorcerer', ['Spells: Fire Bolt, Ray of Frost, Magic Missile, Scorching Ray, Fireball, Hold Person, Shield', 'Metamagic: Quickened Spell, Twinned Spell'],
    { scores: 'STR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 18 (+4)', attacks: ['Dagger | +5 | 1d4+2 piercing'] });
  const sp = sc.ext.spellbook.spells, q = sp.filter(s => /^Quickened /.test(s.name)).map(s => s.name);
  check(sc.ext.resources['Sorcery Points'].uses === 5 && q.join(',') === 'Quickened Fire Bolt,Quickened Fireball,Quickened Scorching Ray' && sp.filter(s => /^Quickened/.test(s.name)).every(s => s.actionSlot === 1 && s.ext.resourceCost === 2),
    'Quickened Spell: bonus-action copies of the best damage cantrip and the two highest action spells, 2 Sorcery Points each: ' + q.join(', '));
  check(P9.feat(sc, /Twinned/).how === 'modelled', 'Twinned Spell is modelled (Phase 14)');
  const b = R2.board([[R2.cp(sc), 5, 5]], [[R2.srd('Ogre'), 12, 5]]), s = b.s, u = b.p[0];
  s.current = u; u.turnNo = 1; s.turnSeq = 2;
  const qf = u.actions.find(a => a.name === 'Quickened Fireball'), fb = u.actions.find(a => a.name === 'Fireball');
  check(s.usable(u, qf), 'Quickened Fireball is usable with 5 Sorcery Points and a slot');
  s.spend(u, qf);
  check(u.uses.get('res:Sorcery Points') === 3 && !s.usable(u, fb), 'casting it takes 2 points and a slot, and no other slotted spell this turn');
  u.uses.set('res:Sorcery Points', 1); u.turnNo = 2;
  check(!s.usable(u, u.actions.find(a => a.name === 'Quickened Fire Bolt')), 'one point left: no Quickened Spell');
}

section('Phase 9 held-out sheets: every PHB class at levels 5 and 10 reads, validates and fights; Evasion, Divine Fury, Mobile, Aura of Devotion, Luck');
{
  const dir = path.join(__dirname, 'sheets', 'heldout'), files = fs.readdirSync(dir).filter(f => /\.txt$/.test(f));
  check(files.length === 24, '24 held-out sheets (12 classes × levels 5 and 10): ' + files.length);
  const bad = [], noLedger = [], pcs = {};
  for (const f of files) {
    let c; try { c = P9.SR.read(fs.readFileSync(path.join(dir, f), 'utf8'), { id: 'h-' + f }).player; } catch (e) { bad.push(f + ': ' + e.message); continue; }
    const v = Tac.validateTraits(c.ext, c.actions);
    if (v.length) bad.push(f + ': ' + v.join('; '));
    if (!(c.ext.features || []).length) noLedger.push(f);
    pcs[f] = c;
  }
  check(!bad.length && !noLedger.length, 'they read, their traits validate, each has a feature ledger: ' + bad.concat(noLedger).join(' | '));
  const day = Tac.runDay({ players: ['fighter-10.txt', 'paladin-10.txt', 'rogue-10.txt', 'cleric-10.txt', 'sorcerer-10.txt', 'barbarian-10.txt'].map(f => R2.cp(pcs[f])),
    encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre'), R2.srd('Zombie'), R2.srd('Zombie')] }, { monsters: [R2.srd('Mage'), R2.srd('Bandit Captain'), R2.srd('Bandit'), R2.srd('Bandit')] }] }, { seed: 77, record: true });
  const evs = [].concat(...day.map(r => r.events)), bodyBad = evs.filter(e => /undefined|NaN/.test(e.text));
  check(day.length === 2 && day.every(r => r.rounds > 0) && !bodyBad.length, 'a day with six held-out level 10 sheets plays to the end, no undefined or NaN in the log' + (bodyBad[0] ? ': ' + bodyBad[0].text : ''));
  const rg = pcs['rogue-10.txt'], mk = pcs['monk-05.txt'], dv = pcs['paladin-10.txt'];
  check(rg.ext.evasion && !mk.ext.evasion && dv.ext.auraImmune.conds.join() === 'Frightened,Charmed' && pcs['barbarian-05.txt'].ext.traits.some(t => t.name === 'Divine Fury') && pcs['monk-10.txt'].ext.meleeHitNoOA === true && pcs['rogue-05.txt'].ext.traits.some(t => t.name === 'Luck'),
    'Evasion at Rogue 10 (not Monk 5), Aura of Courage and Devotion, Divine Fury, Mobile (no opportunity attack from what it hit), Halfling Luck');
  { // Evasion: a Fireball the rogue saves takes nothing
    const b = R2.board([[R2.cp(rg), 5, 5]], [[R2.srd('Mage'), 12, 5]]), s = b.s, u = b.p[0], m = b.f[0];
    const fb = { id: 'fb', name: 'Fireball', actionSlot: 0, type: 'atk', useSaves: true, halfOnSave: true, dpr: '8d6', toHit: 1, targets: 1, ext: { saveAbility: 'dex', damageType: 'fire' } };     // DC 1: it saves
    const was = u.hp; s.resolveAttackAction(m, fb, [u], {});
    check(u.hp === was, `Evasion: a saved Fireball does no damage (${was - u.hp})`);
  }
}

section('Witch Bolt (2024)');
witchBoltChecks();
function witchBoltChecks() {
  const old = { range: 60, damageType: 'lightning', wtDpr: '2d12', onHit: { dot: { dice: '1d12', upcast: '1d12' } } };
  const now = () => ({ range: 60, wtDpr: '2d12', arc: '1d12', hold: 10 });
  const mk = ext => {
    const spell = { id: 'wb', name: 'Witch Bolt', level: 1, concentration: true, upcast: '1d12', actionSlot: 0, targets: 1, type: 'atk', dpr: '2d12', toHit: 30, target: 'enemy with most HP', ext };
    const c = (id, sb) => ({ id, name: id, mode: 'custom', count: 1, hp: 200, AC: 10, actions: [], ext: sb ? { spellbook: { slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], spells: [spell] } } : {} });
    const s = new Tac.Sim({ width: 30, height: 8, seed: 11, record: true });
    const u = Tac.expandTeam([c('caster', true)], 'party', true)[0], t = Tac.expandTeam([c('dummy')], 'foes', false)[0];
    s.units = [u, t]; s.byId = {}; s._last = {}; s.units.forEach(x => { s.byId[x.uid] = x; });
    s.round = 1; u.turnNo = 1; u.x = 1; u.y = 1; t.x = 5; t.y = 1; s.setTerrain({ cells: {} }); s.boardChanged();
    return { s, u, t, bolt: u.actions.find(a => a.id === 'sb:wb'), arc: u.actions.find(a => a.id === 'sb:wb~arc') };
  };
  const cast = (k, L) => { k.u.castAt = L || 0; k.s.spend(k.u, k.bolt); k.u.castAt = 0; k.s.doAction(k.u, k.bolt, { targets: [k.t] }); };
  const k = mk(now());
  check(k.arc && k.arc.actionSlot === 1 && !k.arc._spell && !k.s.usable(k.u, k.arc), 'the follow-up is a bonus action, not a spell, and is not there before the cast');
  cast(k, 2);
  const hit = 200 - k.t.hp;
  check(k.u.concentrating === 'sb:wb' && k.u.arc && k.u.arc.t === k.t.uid && !k.t.buffs.some(b => b.dot) && !k.s.usable(k.u, k.arc), 'casting forms the arc, leaves no free damage on the target, and gives no follow-up the same turn');
  check(hit >= 3 && hit <= 72, `upcast raises the first hit (${hit})`);
  k.s.endTurn(k.t); check(k.t.hp === 200 - hit, 'nothing happens on the target\'s turn');
  k.u.turnNo = 2; k.s.round = 2;
  check(k.s.usable(k.u, k.arc) && k.s.hitChance(k.u, k.t, k.arc) === 1 && k.s.expected(k.u, k.arc, k.t) === 6.5, 'next turn: usable, no roll, 1d12 expected (upcast does not raise it)');
  const before = k.t.hp; k.s.spend(k.u, k.arc); k.s.doAction(k.u, k.arc, { targets: [k.t] });
  check(before - k.t.hp >= 1 && before - k.t.hp <= 12 && k.u.concentrating === 'sb:wb' && k.u.slots[0] === 4 && k.u.slots[1] === 1, `the follow-up deals 1d12 (${before - k.t.hp}), spends no slot and keeps the arc`);
  k.s.doAction(k.u, { id: 'x', name: 'Poke', type: 'atk', actionSlot: 0, targets: 1, dpr: '1', toHit: 30, _range: 60, ext: {} }, { targets: [k.t] });
  check(k.u.concentrating === 'sb:wb', 'attacking does not end the 2024 spell');
  k.t.x = 13; k.s.boardChanged(); k.s.arcCheck(); check(k.u.concentrating === 'sb:wb', 'still held at 60 ft');
  k.t.x = 14; k.s.boardChanged(); k.s.endTurn(k.t);
  check(!k.u.concentrating && !k.u.arc && !k.s.usable(k.u, k.arc), 'ends once the target is beyond 60 ft');
  const w = mk(now()); cast(w);
  const cells = {}; for (let y = 0; y < 8; y++) cells['3,' + y] = { t: 'wall' };
  w.s.setTerrain({ cells }); w.s.boardChanged(); w.s.endTurn(w.t);
  check(!w.u.concentrating && !w.u.arc, 'ends behind total cover');
  const m = mk(now());
  m.bolt.toHit = -30; m.t.AC = 40; cast(m); m.u.turnNo = 2; m.s.round = 2;
  check(m.s.usable(m.u, m.arc), 'the follow-up is there even after a miss');
  const o = mk(old);
  check(o.arc && o.bolt.ext.arc === '1d12' && !(o.bolt.ext.onHit && o.bolt.ext.onHit.dot), 'a Witch Bolt saved with the old free tick reads as the new one');
  const v = mk(now()), ctx = { rounds: 4, focusDpr: 20 };
  v.s.v2Setup(v.u); v.s.v2Setup(v.t);
  const plain = v.s.v2ArcValue(v.u, v.bolt, v.t, ctx, 3, 200);
  check(v.s.v2ArcValue(v.u, v.bolt, v.t, ctx, 3, 4) < plain / 3, 'a target about to drop is worth little to keep a bolt on');
  cast(v);
  ctx.foes = [v.t];
  check(plain > 0 && v.s.v2Holding(v.u, ctx) >= plain && v.s.concValue(v.t, v.u) > 3, 'the AI prices the follow-ups: in the cast, in what holding it is worth, and in what breaking it is worth');
}
} // part late
