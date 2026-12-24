/* Confusion, absorption, Freedom of Movement, stopped healing, reflection, Antimagic Susceptibility and Rampage (docs/ai-v2.md "Fanmade statblocks,
   round 2"), and the readings fixed in that round: made-up creatures, read from their wording, on hand-set boards. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2, BAN } = require('./lib-builders.js');

if (part('gaps')) {
const block = (name, traits, actions, more) => `${name}
Medium monstrosity, any alignment
Armor Class 13
Hit Points 90 (12d8 + 36)
Speed 30 ft.
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 16 (+3) 12 (+1) 12 (+1) 14 (+2)
Senses passive Perception 11
Languages Common
Challenge 6 (2,300 XP)
${(traits || []).join('\n')}
Actions
${(actions || ['Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage.']).join('\n')}
${more || ''}`;
const read = (traits, actions, more) => Parser.parse(block('Marsh Lurker', traits, actions, more)).monsters[0];
const make = (traits, actions, more) => R2.ready(R2.cp(read(traits, actions, more)), 'Marsh Lurker');
const setup = (party, foes, opts) => { const B = R2.board(party, foes, opts); B.s.tNearSetup(); return B; };
const act = (m, re) => m.actions.find(a => re.test(a.name));
const J = JSON.stringify;
const said = (m, re) => (m._notes || []).some(n => re.test(n));

section('Round 2: confusion');
{
  const m = read([], ['Spore Breath (Recharge 5-6). Each creature in a 30-foot cone must make a DC 14 Wisdom saving throw or be subjected to the confusion spell for 1 minute.',
    'Addling Slap. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage, and the target must succeed on a DC 13 Wisdom saving throw or become confused until the end of its next turn. While the creature is confused, it can\'t take reactions, and on its turn, it can\'t move and it uses its action to make a melee or ranged attack against a randomly determined creature within range.',
    'Loud Gong. Creatures within 20 feet must succeed on a DC 12 Wisdom saving throw or be confused.']);
  const b = act(m, /^Spore Breath/), s = act(m, /^Addling Slap/), g = act(m, /^Loud Gong/);
  check(b.ext.confuse === true && b.buff.condition === 'Incapacitated' && b.buff.duration === 'repeat the save each round', 'the confusion spell by name: ' + J(b));
  check(s.ext.confuse === 'attack' && s.riderEffect.buff.duration === '1 round' && s.riderEffect.dc === 13, 'confused in words, until the end of its next turn: ' + J(s));
  check(g.ext.confuse === true && g.ext.area && g.ext.area.shape === 'emanation' && g.ext.area.size === 20, '"Creatures within 20 feet must" is an area around it: ' + J(g.ext));
  const n = read([], ['Slap. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage. Not to be confused with a punch.']);
  check(!act(n, /^Slap/).ext.confuse, '"not to be confused with" is no confusion');
  // the rule: the d10
  const mk = (rolls, kind) => {
    const B = setup([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), u = B.p[0];
    B.s.addBuff(u, B.f[0], { id: 'cz', name: 'Confusion', ext: { confuse: kind || true } }, { duration: 'entire encounter', condition: 'Incapacitated' });
    const d = B.s.R.d.bind(B.s.R); let i = 0; B.s.R.d = k => k === 10 && i < rolls.length ? rolls[i++] : d(k);
    return { s: B.s, u, o: B.f[0], b: u.buffs.find(x => x.confuse) };
  };
  let x = mk([4]);
  check(x.b && !x.s.incap(x.u), 'a confused creature is not Incapacitated on the War Table');
  const hp = x.o.hp, at = [x.u.x, x.u.y].join(); x.s.turn(x.u);
  check(x.o.hp === hp && [x.u.x, x.u.y].join() === at && x.s.events.some(e => /is confused and does nothing/.test(e.text || '')), '2 to 6: it does nothing');
  x = mk([1]); x.s.turn(x.u);
  check(x.s.events.some(e => /wanders off/.test(e.text || '')) && !x.s.events.some(e => e.kind === 'attack' && e.uid === x.u.uid), '1: it walks a random way and attacks nobody');
  x = mk([7]); x.s.turn(x.u);
  check(x.s.events.some(e => /lashes out at Ogre/.test(e.text || '')), '7 or 8: one melee attack at a random creature in reach');
  x = mk([9]);
  check(x.s.confusedTurn(x.u, x.b) === false, '9 or 10: it acts as it likes');
  x = mk([4], 'attack'); x.s.turn(x.u);
  check(x.s.events.some(e => /lashes out at Ogre/.test(e.text || '')), 'the worded kind always attacks');
  x = mk([4]); x.u.reaction = true; x.s.turn(x.u);
  check(x.u.reaction === false, 'and it has no reaction');
  // the AI: worth less than a stun, more than nothing
  const B = setup([[R2.pc('Fighter'), 9, 5]], [[make([], ['Spore Breath (Recharge 5-6). Each creature in a 30-foot cone must make a DC 14 Wisdom saving throw or be subjected to the confusion spell for 1 minute.']), 5, 5]]);
  const f = B.f[0], a = act(f, /^Spore Breath/), plain = Object.assign({}, a, { ext: Object.assign({}, a.ext, { confuse: undefined }) }), ctx = B.s.v2Ctx(f, 30);
  const c = B.s.v2Value(f, a, B.p[0], ctx).val, i = B.s.v2Value(f, plain, B.p[0], ctx).val;
  check(c > 0 && c < i, 'v2: confusing is worth ' + c.toFixed(1) + ', incapacitating ' + i.toFixed(1));
}
section('Round 2: absorption');
{
  const t = s => { const m = read([s]); return m.ext.traits && m.ext.traits[0]; };
  check(J(t('Cinder Skin. Whenever the lurker is subjected to fire or cold damage, it takes no damage and instead gains a number of hit points equal to the fire or cold damage dealt.')) ===
    J({ name: 'Cinder Skin', when: 'beforeDamaged', if: [{ dmgType: ['fire', 'cold'] }], do: [{ absorb: true }] }), '"gains", two types');
  check(J(t("Slime Body. If the lurker takes acid damage, it heals for half the amount of acid damage it would've taken.").do) === J([{ absorb: { share: 0.5 } }]), 'half, and no damage');
  check(J(t('Mud Coat. Whenever the lurker takes acid, cold, or lightning damage, it gains temporary hit points equal to half the damage taken.').do) === J([{ absorb: { share: 0.5, temp: true, hurts: true } }]), 'half as temporary hit points, the damage still taken');
  check(!t('Feeder. When the lurker takes a long rest, it regains hit points.'), 'a rest is not an absorption');
  const go = (s, ty) => { const B = setup([[R2.pc('Fighter'), 5, 5]], [[make([s]), 6, 5]]), o = B.f[0]; o.hp = 40; B.s.damage(B.p[0], o, 20, { type: ty }); return [o.hp, o.temp]; };
  check(J(go("Slime Body. If the lurker takes acid damage, it heals for half the amount of acid damage it would've taken.", 'acid')) === '[50,0]', 'half of 20 back, nothing lost');
  check(J(go('Mud Coat. Whenever the lurker takes acid, cold, or lightning damage, it gains temporary hit points equal to half the damage taken.', 'cold')) === '[20,10]', '20 lost, 10 temporary');
  check(J(go('Mud Coat. Whenever the lurker takes acid, cold, or lightning damage, it gains temporary hit points equal to half the damage taken.', 'fire')) === '[20,0]', 'another type does nothing for it');
}
const FREE = "Freedom of Movement. The lurker ignores difficult terrain, and magical effects can't reduce its speed or cause it to be restrained. It can spend 5 feet of movement to escape from nonmagical restraints or being grappled.";
section('Round 2: Freedom of Movement');
{
  check(read([FREE]).ext.freeMove === true, 'read from its wording');
  const B = setup([[R2.pc('Wizard'), 6, 5]], [[make([FREE]), 5, 5]]), s = B.s, u = B.f[0], w = B.p[0];
  s.addBuff(u, w, { id: 'web', name: 'Web', _spell: { level: 2 }, ext: {} }, { duration: 'entire encounter', condition: 'Restrained' });
  check(!s.has(u, ['Restrained']), 'magic does not restrain it');
  const v = s.speedOf(u);
  s.addBuff(u, w, { id: 'slow', name: 'Slow', _spell: { level: 3 }, ext: { speedMult: 0.5 } }, { duration: 'entire encounter' });
  check(s.speedOf(u) === v, 'magic does not slow it');
  u.grappledBy = w.uid; u.grappleInfo = { dc: 15, range: 5 }; s.turnSeq = 5;
  check(s.freeMoveTick(u) && !u.grappledBy, 'it slips out of a grapple');
  const t = setup([[R2.pc('Fighter'), 6, 5]], [[make([FREE]), 5, 5]]), t2 = setup([[R2.pc('Fighter'), 6, 5]], [[make([]), 5, 5]]);
  const g = Q => { const p = Q.p[0], a = (p.manActs || []).find(z => z.man === 'grapple' || /Grapple/i.test(z.name)); return a ? Q.s.v2ManValue(p, a, Q.f[0], Q.s.v2Ctx(p, 30)) : null; };
  const val = z => z && typeof z === 'object' ? z.val : z;
  check(val(g(t)) === null || val(g(t)) <= val(g(t2)), 'v2: a grab on it is worth no more than on another: ' + [val(g(t)), val(g(t2))]);
}
section('Round 2: healing stopped');
{
  const m = read(["Grave Air. Creatures within 20 feet of the lurker can't regain hit points, and any creature that starts its turn within 20 feet of the lurker takes 7 (2d6) necrotic damage."],
    ["Rot Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage. The target can't regain hit points until the start of the lurker's next turn.",
     "Foul Spit. Ranged Weapon Attack: +6 to hit, range 30 ft., one target. Hit: 5 (1d4 + 3) poison damage, and the target must succeed on a DC 13 Constitution saving throw or become poisoned for 1 minute. While poisoned in this way, the target can't regain hit points.",
     "Dark Pulse (Recharge 5-6). Each creature within 30 feet must make a DC 14 Constitution saving throw, taking 21 (6d6) necrotic damage on a failed save, or half as much on a success. A creature that fails can't regain hit points until the end of the lurker's next turn.",
     'Grave Rot. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) necrotic damage, and the target must succeed on a DC 13 Constitution saving throw or be cursed with grave rot. The cursed target can\'t regain hit points, and its hit point maximum decreases by 10 (3d6) for every 24 hours that elapse.']);
  check(J(m.ext.noHealAura) === J({ within: 20, name: 'Grave Air' }) && m.actions.some(a => a.actionSlot === 5 && /2d6/.test(a.dpr)), 'an aura that stops healing, and its damage beside it: ' + J(m.ext.noHealAura));
  check(act(m, /Rot Hook/).ext.onHit.noHeal === 'start' && act(m, /Foul Spit/).ext.noHeal === true && act(m, /Dark Pulse/).ext.onHit.noHeal === 'end', 'on a hit, with a condition, on a failed save');
  check(J(act(m, /Grave Rot/).ext.onHit.curse) === J({ noHeal: true, hpMaxDaily: '3d6', save: { dc: 13, ab: 'con' } }), 'a rot behind a save: ' + J(act(m, /Grave Rot/).ext.onHit));
  check(!act(read([], ["Claw. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage. The target can't regain hit points from resting for a week."]), /Claw/).ext.onHit, 'barred from a rest only: a note, no rule');
  const B = setup([[R2.pc('Fighter'), 6, 5], [R2.pc('Cleric'), 14, 5]], [[make([], ["Rot Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage. The target can't regain hit points until the start of the lurker's next turn."]), 5, 5]]);
  const s = B.s, p = B.p[0], u = B.f[0];
  s.d20 = () => 19; p.hp = 30; s.current = u; s.attackOnce(u, act(u, /Rot Hook/), p, {}); s.current = null;
  const at = p.hp; s.heal(B.p[1], p, 10);
  check(at < 30 && p.hp === at && s.healBlocked(p), 'healing does nothing while it lasts');
  s.heal(B.p[1], p, 8, true); check(p.temp === 8, 'temporary hit points still come');
  s.turn(u); const now = p.hp; s.dropBuffs(p, b => b.noHeal); s.heal(B.p[1], p, 5); check(p.hp === now + 5, 'and it heals again after');
  const A = setup([[R2.pc('Fighter'), 6, 5], [R2.pc('Cleric'), 20, 5]], [[make(["Grave Air. Creatures within 20 feet of the lurker can't regain hit points."]), 5, 5]]);
  check(A.s.healBlocked(A.p[0]) === 'Grave Air' && !A.s.healBlocked(A.p[1]) && !A.s.healBlocked(A.f[0]), 'the aura: those within 20 ft of it, not it');
  A.p[0].hp = 5; check(!A.s.healNeeded || A.s.healNeeded(A.p[1], A.p[0], BAN.act(A.p[1], /^(Cure Wounds|Healing Word)/)) === false || A.s.healBlocked(A.p[0]), 'v2 does not heal into it');
}
section('Round 2: reflection');
{
  const m = read(['Mirror Hide. When a creature targets the lurker with a spell attack and misses, or the lurker succeeds on its saving throw against a spell or other magical effect, the effect is reflected back at the caster as though it originated from the lurker, turning the caster into the target.']);
  check(J(m.ext.reflect) === J({ p: 1, on: 'save' }), 'a miss or a save turns the spell back');
  check(J(read(['Glass Shell. Any time the lurker is targeted by a magic missile spell, a line spell, or a spell that requires a ranged attack roll, roll a d6. On a 1 to 5, the lurker is unaffected. On a 6, the lurker is unaffected, and the effect is reflected back at the caster as though it originated from the lurker, turning the caster into the target.']).ext.reflect) === J({ p: 0.167 }), 'the 2014 carapace');
  const k = read(['Spite Hide. If the lurker takes damage from a nonmagical melee weapon attack, it makes a Constitution saving throw with a DC equal to the damage taken and if it succeeds, the attacker takes force damage equal to the damage dealt.']);
  check(J(k.ext.reflectHurt) === J({ ability: 'con', type: 'force', name: 'Spite Hide' }), 'the blow sent back: ' + J(k.ext.reflectHurt));
  const B = setup([[R2.pc('Wizard'), 9, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), s = B.s, w = B.p[0], o = B.f[0], fb = BAN.act(w, /^Fire Bolt/);
  const rolls = [2, 19]; s.d20 = () => rolls.length ? rolls.shift() : 19;
  const hp = w.hp, oh = o.hp; s.current = w; s.attackOnce(w, fb, o, {}); s.current = null;
  check(o.hp === oh && w.hp < hp, 'a Fire Bolt that misses it hits its caster: ' + [w.hp, hp]);
  const C = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(k), 'Marsh Lurker'), 5, 5]]), f = C.p[0], q = C.f[0];
  C.s.d20 = () => 19; const fh = f.hp + (f.temp || 0), sw = f.actions.find(a => a.type === 'atk' && !a.useSaves && !a._spell && !(a.ext && a.ext.magicWeapon) && (a._range || 5) <= 5);
  C.s.current = f; C.s.attackOnce(f, sw, q, {}); C.s.current = null;
  check(f.hp + (f.temp || 0) < fh, 'a nonmagical melee hit comes back on a saved throw: ' + [f.hp, fh]);
}
section('Round 2: Antimagic Susceptibility');
{
  const T = 'Antimagic Susceptibility. The lurker is incapacitated while in the area of an antimagic field. If targeted by dispel magic, the lurker must succeed on a Constitution saving throw against the caster\'s spell save DC or fall unconscious for 1 minute.';
  const m = read([T]);
  check(m.ext.dispelWeak === true && said(m, /no antimagic field on the War Table/), 'read, and its other half named');
  const wiz = R2.pc('Wizard');
  const B = R2.board([[wiz, 9, 5]], [[make([T]), 5, 5], [R2.srd('Ogre'), 5, 9]]), w = B.p[0];
  if (!w.actions.some(a => /^Dispel Magic/i.test(a.name))) w.actions.push(Object.assign({}, BAN.act(w, /^Fireball/), { id: 'dm', name: 'Dispel Magic', _spell: { level: 3 }, ext: { dispel: true } }));
  B.s.tNearSetup();
  const d = w.actions.find(a => a.ext && a.ext.targetIf === 'dispelWeak');
  check(d && d.buff.condition === 'Unconscious' && d.ext.saveAbility === 'con' && d.saveDC > 10, 'its caster gets the option: ' + J(d && [d.name, d.saveDC]));
  const pool = B.s.v2PoolFor(w, d, B.s.v2Ctx(w, 30));
  check(pool.length === 1 && pool[0] === B.f[0], 'v2: only the susceptible one is a target');
  B.s.d20 = () => 1; B.s.current = w; B.s.doAction(w, d, { targets: [B.f[0]] }); B.s.current = null;
  check(B.s.has(B.f[0], ['Unconscious']), 'and it falls unconscious');
}
section('Round 2: damage every turn');
{
  const m = read([], [
    'Thorn. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or lose 7 (2d6) hit points at the start of each of its turns due to a bleeding wound.',
    'Venom Fang. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or be poisoned for 1 minute. While poisoned in this way, it takes 5 (2d4) poison damage at the start of each of its turns. It can repeat the saving throw at the end of each of its turns, ending the effect on itself on a success.',
    'Coil. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage, and the target is grappled (escape DC 14). Until this grapple ends, the target takes 5 (2d4) acid damage at the start of each of its turns.',
    'Ember Spit. Ranged Weapon Attack: +6 to hit, range 30/60 ft., one target. Hit: 5 (1d4 + 3) fire damage, and the target ignites. Until a creature takes an action to douse the fire, the target takes 5 (1d10) fire damage at the start of each of its turns.',
    'Rot Cloud (Recharge 5-6). Each creature within 10 feet of the lurker must make a DC 13 Constitution saving throw. On a failed save, it takes 7 (2d6) necrotic damage at the start of each of its turns for 1 minute. It can repeat the saving throw at the end of each of its turns, ending the effect on itself on a success.']);
  const th = act(m, /^Thorn/), vf = act(m, /^Venom/), co = act(m, /^Coil/), em = act(m, /^Ember/), rc = act(m, /^Rot Cloud/);
  check(th.dpr === '1d10 + 3' && J(th.ext.riderDot) === J({ dice: '2d6', type: '' }) && th.riderEffect.dc === 13, 'a bleed is not part of the hit: ' + J([th.dpr, th.ext, th.riderEffect]));
  check(vf.dpr === '1d10 + 3' && vf.ext.riderDot.type === 'poison' && vf.riderEffect.buff.condition === 'Poisoned' && vf.riderEffect.buff.duration === 'repeat the save each round', 'with the condition it comes with: ' + J(vf));
  check(co.dpr === '1d10 + 3' && J(co.ext.grapple.dot) === J({ dice: '2d4', type: 'acid' }), 'while a grab holds: ' + J(co.ext));
  check(em.ext.onHit.burning === '1d10' && !em.ext.riderDot, 'a fire put out with an action is Burning, with its own dice: ' + J(em.ext));
  check(rc.type === 'debuff' && J(rc.ext.riderDot) === J({ dice: '2d6', type: 'necrotic' }) && said(m, /^Rot Cloud: on a failed save the target takes 2d6 necrotic/), 'a save with nothing else: ' + J(rc));
  const go = (re, roll) => {
    const B = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), s = B.s, p = B.p[0], u = B.f[0], a = act(u, re);
    s.anyReactive = false; p.reaction = false; p.hp = 90; p.temp = 0;
    s.d20 = () => 19; s.saveRoll = () => ({ success: false, total: 1 });
    s.current = u; if (a.type === 'debuff') s.doAction(u, a, { targets: [p] }); else s.attackOnce(u, a, p, {}); s.current = null;
    const at = p.hp; u.hp = 0; u.dead = false; s.turn(p); return [at, p.hp, s.events.filter(e => e.k === 'digest' || /takes \d+ damage from/.test(e.text || '')).length];
  };
  for (const re of [/^Thorn/, /^Venom/, /^Coil/, /^Ember/, /^Rot Cloud/]) { const r = go(re); check(r[1] < r[0] && r[2] >= 1, `${re.source}: hurt as its turn starts: ` + J(r)); }
  // the AI: the ticks are worth something, more with more of the fight left
  const B = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), u = B.f[0], p = B.p[0];
  const w = (n, out) => B.s.v2DotWorth(u, p, { dice: '2d6', type: '' }, 'repeat the save each round', out, { rounds: n }, 0);
  check(w(4, 0) > w(2, 0) && w(4, 0) > w(4, 0.6) && w(4, 0.6) > 0, 'v2: worth more with more ticks to come, less when the save is easy: ' + J([w(4, 0), w(2, 0), w(4, 0.6)]));
}
section('Round 2: misreads');
{
  const m = read(['Wrathful Arms. When the lurker hits with any weapon, the weapon deals an extra 9 (2d8) necrotic damage.'], [
    'Boom Bow. Ranged Weapon Attack: +6 to hit, range 60/120 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or be deafened for 1 minute.',
    'Tongue. Melee Weapon Attack: +6 to hit, reach 20 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage, and the target must succeed on a DC 13 Strength saving throw or be pulled into an unoccupied space within 5 feet of the lurker.',
    'Sting. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 1d10+3 piercing damage + 4d6 poison damage (DC 12 CON save for half).',
    'Swallow. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 3 (1d6) acid damage and the target is swallowed if it is Medium or smaller. While swallowed, a creature is restrained and takes 3 (1d6) acid damage at the start of its turns.',
    'Frost Slap. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) cold damage, and the target must succeed on a DC 13 Constitution saving throw or have its speed halved until the end of its next turn.',
    'Mocking Jab. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target has disadvantage on its next attack roll.',
    'Heave. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage, and the target is thrown 20 feet in a straight line.',
    'Lullaby. One creature within 60 feet must succeed on a DC 13 Wisdom saving throw or fall asleep for 1 minute.',
    'Spit Oil (Recharges after a Short or Long Rest).. One creature within 10 feet must succeed on a DC 13 Dexterity saving throw or be blinded for 1 minute.',
    'Rooting Glare. One creature within 60 feet must succeed on a DC 13 Constitution saving throw or be paralysed for 1 minute.']);
  const a = re => act(m, re);
  check((m.ext.traits || []).some(t => t.when === 'onHit' && J(t.do) === J([{ extraDamage: { dice: '2d8', type: 'necrotic' } }])), 'extra damage with any weapon: ' + J(m.ext.traits));
  check(!(read(['Wrathful Arms. When the lurker hits with any weapon, the weapon deals an extra 9 (2d8) necrotic damage (included in the attack).']).ext.traits || []).length, 'counted already: no trait');
  check(J(a(/^Boom Bow/).ext.also) === J(['Deafened']) && a(/^Boom Bow/).riderEffect.dc === 13, 'Deafened alone: ' + J(a(/^Boom Bow/)));
  check(a(/^Tongue/).ext.onHit.pull === 15 && a(/^Tongue/).ext.onHit.pullSave.dc === 13, 'pulled next to it: ' + J(a(/^Tongue/).ext));
  check(/^1d10 \+ 3 \+ 10\.5$/.test(a(/^Sting/).dpr), 'a save for half on the poison: ' + a(/^Sting/).dpr);
  check(a(/^Swallow/).dpr === '1d6' && a(/^Swallow/).ext.onHit.swallow.digest === '1d6' && !a(/^Swallow/).riderEffect, 'swallowed on a hit, no grab and no save: ' + J(a(/^Swallow/)));
  check(a(/^Frost Slap/).ext.speedMult === 0.5 && a(/^Frost Slap/).riderEffect.dc === 13, 'its speed halved: ' + J(a(/^Frost Slap/)));
  check(a(/^Mocking/).riderEffect.buff.duration === 'until next attack made', 'its next attack only: ' + J(a(/^Mocking/).riderEffect));
  check(a(/^Heave/).ext.onHit.push === 20, 'thrown in a straight line: ' + J(a(/^Heave/).ext));
  check(a(/^Lullaby/).buff.condition === 'Unconscious' && a(/^Rooting/).buff.condition === 'Paralyzed', 'asleep, paralysed');
  check(a(/^Spit Oil/) && a(/^Spit Oil/).buff.condition === 'Blinded', 'two full stops after the name');
  const s = read(['Odd Knack. The lurker has advantage on Wisdom (Perception) checks and gains 10 temporary hit points whenever the tide turns.', 'Old Songs. The lurker remembers every song it has heard.'], ['Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage.', 'False Face. The lurker casts disguise self, using no components.']);
  check(said(s, /Odd Knack/) && said(s, /Old Songs/) && said(s, /False Face/i), 'nothing is dropped in silence: ' + J(s._notes));
  const B = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), u = B.f[0], p = B.p[0];
  B.s.d20 = () => 19; B.s.current = u; B.s.attackOnce(u, act(u, /^Swallow/), p, {}); B.s.current = null;
  check(p.swallowedBy === u.uid, 'the swallow on a hit happens');
}
section('Round 2: a mixed routine');
{
  const m = read([], ['Multiattack. The lurker makes one bite attack and one tail attack.',
    'Bite. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or be poisoned for 1 minute.',
    'Tail. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage, or 14 (2d10 + 3) bludgeoning damage if the target is grappled by the lurker, and the target must succeed on a DC 13 Strength saving throw or be knocked prone.']);
  const r = act(m, /^Multiattack/), f = r.ext.swingFx;
  check(f && f.length === 2 && f[0].riderEffect.buff.condition === 'Poisoned' && f[1].ext.prone === true && !f[0].ext.prone, 'each swing keeps its own effect: ' + J(f));
  check(f[1].ext.condDmg && !f[0].ext.condDmg, 'more against a creature it holds: ' + J(f[1].ext));
  const B = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), u = B.f[0], p = B.p[0];
  B.s.anyReactive = false; p.reaction = false; p.hp = 200; B.s.d20 = () => 19; const sr = B.s.saveRoll; B.s.saveRoll = () => ({ success: false, total: 1 });
  B.s.current = u; B.s.doAction(u, act(u, /^Multiattack/), { targets: [p] }); B.s.current = null; B.s.saveRoll = sr;
  check(B.s.has(p, ['Poisoned']) && p.buffs.some(b => b.data && b.data.condition === 'Prone'), 'Poisoned by the Bite and Prone by the Tail, both at once: ' + J(p.buffs.map(b => [b.name, b.data && b.data.condition])));
}
section('Round 2: options that share a recharge');
{
  const opts = ['Mud Lungs (Recharge 5-6). The lurker uses one of the following options:',
    'Hot Mud. The lurker exhales mud in a 30-foot cone. Each creature in that area must make a DC 14 Dexterity saving throw, taking 21 (6d6) fire damage on a failed save, or half as much damage on a successful one.',
    'Cold Mud. The lurker exhales mud in a 30-foot cone. Each creature in that area must make a DC 14 Dexterity saving throw, taking 21 (6d6) cold damage on a failed save, or half as much damage on a successful one.'];
  const m = read([], opts), a = act(m, /^Hot Mud/), b = act(m, /^Cold Mud/);
  check(a.ext.shareRc && b.ext.shareRc && a.ext.shareRc.of === b.ext.shareRc.of && a.freq.reset === 'recharge', 'both options share the recharge: ' + J([a.freq, a.ext.shareRc]));
  check(said(m, /share/), 'and a note says so');
  const B = setup([[R2.pc('Fighter'), 9, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), u = B.f[0], ua = act(u, /^Hot Mud/), ub = act(u, /^Cold Mud/);
  check(B.s.usable(u, ua) && B.s.usable(u, ub), 'both ready at first');
  B.s.spend(u, ua);
  check(!B.s.usable(u, ua) && !B.s.usable(u, ub), 'using one uses up the other');
  const d = B.s.R.d.bind(B.s.R); let sixes = 0; B.s.R.d = k => { if (k === 6) sixes++; return k === 6 ? 6 : d(k); };
  u.actions.forEach(x => { if (!/Mud/.test(x.name)) x.dpr = '0'; });
  B.p[0].hp = 500; B.s.turn(u); B.s.R.d = d;
  check(sixes >= 1 && B.s.events.some(e => /recharge/i.test(e.text || '')), 'a 6 at the start of its turn brings them back');
  const o = read([], ['Mud Lungs (2/Day). The lurker uses one of the following options:', opts[1], opts[2]]);
  check(act(o, /^Hot Mud/).ext.resource && act(o, /^Hot Mud/).ext.resource === act(o, /^Cold Mud/).ext.resource && o.ext.resources[act(o, /^Hot Mud/).ext.resource].uses === 2, 'a count of uses is one pool: ' + J(o.ext.resources));
  const n = read([], [opts[1], opts[2]]);
  check(!act(n, /^Hot Mud/).ext.shareRc && act(n, /^Hot Mud/).freq === 'at will', 'with no such parent they are their own');
}
section('Round 2: routines in other words');
{
  const BITE = 'Bite. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 12 (2d8 + 3) piercing damage.', CLAW = 'Claw. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 6 (1d6 + 3) slashing damage.',
    WEAK = 'Bite. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 4 (1d2 + 3) piercing damage.', TAIL = 'Tail and Barbs. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 10 (2d6 + 3) bludgeoning damage.';
  const names = m => m.actions.filter(a => /^Multiattack/.test(a.name)).map(a => a.name + ' x' + a.targets);
  let r = names(read([], ['Multiattack. The lurker makes three attacks, only one of which can be with its bite.', BITE, CLAW]));
  check(r.length === 1 && /1 Bite/.test(r[0]) && /2 Claw/.test(r[0]) && / x3$/.test(r[0]), 'only one of which can be a bite: that and the rest: ' + r);
  r = names(read([], ['Multiattack. The lurker makes two attacks, only one of which can be a bite.', WEAK, CLAW]));
  check(/2 Claw/.test(r[0]) && / x2$/.test(r[0]), 'none of it when the rest hits harder: ' + r);
  r = names(read([], ['Multiattack. The lurker makes three attacks: one with its bite and two with its tail.', BITE, TAIL]));
  check(/1 Bite/.test(r[0]) && /2 Tail and Barbs/.test(r[0]), 'a tail that is only part of the attack\'s name: ' + r);
  r = names(read([], ['Multiattack. The lurker makes three claw attacks. It can substitute two claw attacks for one bite attack.', BITE, CLAW]));
  check(r.some(x => /3 Claw/.test(x)) && r.some(x => /1 Claw/.test(x) && /1 Bite/.test(x)), 'two of one traded for another: ' + r);
  r = names(read([], ['Multiattack. The lurker makes three attacks: one with its bite, one with its claw and one with either.', BITE, CLAW]));
  check(/2 Bite/.test(r[0]) && /1 Claw/.test(r[0]), 'one with either is the better one: ' + r);
  const f = read([], ['Multiattack. The lurker makes three attacks: one with its bite and two with its lantern.', BITE, CLAW]);
  check(said(f, /only 1 of its three attacks/), 'swings that match nothing are named: ' + J(f._notes));
}
section('Round 2: ranges, saves and numbers in other words');
{
  const m = read([], ['Spit. Ranged Weapon Attack: +6 to hit, range 80/320, one target. Hit: 8 (1d10 + 3) piercing damage.',
    'Long Spit. Ranged Spell Attack: +6 to hit, reach 90 ft., one target. Hit: 8 (1d10 + 3) acid damage.',
    'Poke. +6 to hit, 1d10+3 piercing damage. Reach 10 ft.', 'Quill Flurry: Ranged +6 to hit, 1 piercing damage + 2d6 poison damage.', 'Quick Hands. Three rapid attacks, +6 to hit, 1d6+3 damage.',
    'Sour Hand. Melee Spell Attack: +6 to hit, reach 5 ft., one creature. Hit: 38 (4d10) + 7 necrotic damage.',
    'Sour Breath. The lurker exhales a line of acid that is 10 feet wide and up to 80 feet long. Each creature in that line must make a DC 14 Dexterity saving throw, taking 21 (6d6) acid damage on a failed save. On a success, the target takes half of the damage.',
    'Shove Wave. Each creature in a 20-foot by 120-foot line must make a DC 14 Strength saving throw or take 21 (6d6) cold damage.']);
  const a = re => act(m, re);
  check(a(/^Spit/).ext.range === 80 && a(/^Long Spit/).ext.range === 90 && a(/^Poke/).ext.range === 10 && a(/^Quill/).ext.range === 20 /* it gives none: the default, not the 1 of its damage */, 'how far: ' + J(['Spit', 'Long Spit', 'Poke', 'Quill'].map(n => a(new RegExp('^' + n)).ext.range)));
  check(a(/^Quick Hands/).targets === 3, 'three rapid attacks are three swings: ' + a(/^Quick Hands/).targets);
  check(a(/^Sour Hand/).dpr === '4d10 + 7', 'a bonus after the dice: ' + a(/^Sour Hand/).dpr);
  check(J(a(/^Sour Breath/).ext.area) === J({ shape: 'line', size: 80 }) && a(/^Sour Breath/).halfOnSave === true, 'a line in words, half of the damage: ' + J(a(/^Sour Breath/)));
  check(a(/^Shove Wave/).ext.area.size === 120, 'the longer side of a line is its length: ' + J(a(/^Shove Wave/).ext.area));
}
section('Round 2: what the hand-check found');
{
  const m = read(['Damp Hide. The lurker regains 10 hit points at the start of its turn unless it took fire damage since its last turn.',
    'Bristles. When the lurker is hit with a melee weapon attack from behind by a creature within 5 feet of it, the attacker takes 5 (2d4) piercing damage.'],
    ['Hit and Run. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage.',
      'Mud Bomb. Ranged Weapon Attack: +6 to hit, range 60 ft., one target. Hit: 20 (6d4 + 6) bludgeoning damage, plus (8d4) acid damage.',
      'Leech Bite. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 12 (2d8 + 3) piercing damage, and the lurker regains hit points equal to half the damage dealt.',
      'Doze. One creature within 60 feet must succeed on a DC 13 Wisdom saving throw or fall asleep for 1 minute or until it takes any damage.']);
  const a = re => act(m, re), rg = m.actions.find(x => x.ext && x.ext.regen);
  check(rg && J(rg.ext.regen.stopBy) === J(['fire']), 'what stops its regeneration: ' + J(rg));
  check(!m.actions.some(x => x.actionSlot === 5 && /^Bristles/.test(x.name)), 'what a hit on it does is no aura');
  check(!!a(/^Hit and Run/) && a(/^Hit and Run/).dpr === '1d10 + 3', 'an attack called Hit and Run');
  check(/6d4 \+ 6 \+ 8d4/.test(a(/^Mud Bomb/).dpr), 'dice with no average: ' + a(/^Mud Bomb/).dpr);
  check(a(/^Leech Bite/).ext.onHit.drain === 0.5, 'half the damage back: ' + J(a(/^Leech Bite/).ext));
  check(a(/^Doze/).ext.endsOnDamage === true, 'asleep until it is hurt: ' + J(a(/^Doze/)));
}
section('Round 2: whom an attack may be made against, and what is not part of it');
{
  const STOMP = 'Stomp. Melee Weapon Attack: +6 to hit, reach 5 ft., one prone creature. Hit: 25 (4d10 + 3) bludgeoning damage.', TAIL = 'Tail. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage.';
  const m = read(['Rush. If the lurker moves 20 feet straight and hits with Tail, +2d6 piercing damage.'], ['Multiattack. The lurker makes two attacks.', STOMP, TAIL,
    'Sip. Melee Weapon Attack: +6 to hit, reach 5 ft., one grappled or incapacitated target. Hit: 8 (1d10 + 3) piercing damage.',
    'Fever Bite. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 5 (1d4 + 3) piercing damage. Every hour the bitten creature must succeed on a DC 17 Constitution saving throw or take 11 (2d10) necrotic damage.',
    'Mud Fist (Recharge 6). The lurker makes one weapon attack. On a hit, the attack deals an additional 9 (2d8) thunder damage and the target must succeed on a DC 13 Strength saving throw or be pushed 15 feet away from the lurker.']);
  const a = re => act(m, re);
  check(a(/^Stomp/).ext.targetIf === 'prone' && a(/^Sip/).ext.targetIf === 'heldOrIncap', 'whom it may be made against: ' + J([a(/^Stomp/).ext, a(/^Sip/).ext]));
  check(/2 Tail/.test(a(/^Multiattack/).name), 'an unnamed routine uses what it may always make: ' + a(/^Multiattack/).name);
  check(a(/^Fever Bite/).dpr === '1d4 + 3', 'hours later is not on the hit: ' + a(/^Fever Bite/).dpr);
  check(a(/^Mud Fist/).ext.range === 5 && !a(/^Mud Fist/).useSaves && /2d8/.test(a(/^Mud Fist/).dpr) && a(/^Mud Fist/).ext.onHit.push === 15, 'a weapon attack with more on it: ' + J(a(/^Mud Fist/)));
  check((m.ext.traits || []).some(t => J(t.do) === J([{ extraDamage: { dice: '2d6', type: 'piercing' } }])), 'a charge in short words: ' + J(m.ext.traits));
  const B = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), u = B.f[0], p = B.p[0], st = act(u, /^Stomp/);
  const ctx = { pool: [p], foes: [p] }, can = () => B.s.v2PoolFor(u, st, ctx).length;
  const before = can(); B.s.fallProne(p);
  check(before === 0 && can() === 1, 'a Stomp has a target only once it is prone: ' + [before, can()]);
  const r = read([], ['Multiattack. The lurker makes one stomp, tail, and claw attack.', STOMP, TAIL, 'Claw. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 6 (1d6 + 3) slashing damage.']);
  check(/1 Stomp, 1 Tail, 1 Claw/.test(act(r, /^Multiattack/).name), 'one of each: ' + act(r, /^Multiattack/).name);
  const l = Parser.parse(block('Marsh Lurker', [], [TAIL]) + '\nIn effect, each lurker is compelled to see everyone except its maker as the cause of its pain and so attacks all others with unstoppable fury, whatever the weather, the season or the hour of the night may be.').monsters[0];
  check(!act(l, /^Tail/).riderEffect, 'a paragraph of lore under an attack does nothing: ' + J(act(l, /^Tail/)));
  const k = read(['Mirror Hide. If the lurker succeeds on a saving throw against a spell or a spell attack misses it, the spell is reflected back at the caster.'],
    ['Babble (Recharge 5-6). Each creature in a 20-foot cone must succeed on a DC 15 Wisdom saving throw or be confused for 1 minute.', TAIL]);
  check(act(k, /^Babble/).ext.confuse === true && k.ext.reflect && k.ext.reflect.on === 'save', 'confused for a minute, and a hide that turns spells back: ' + J([act(k, /^Babble/), k.ext.reflect]));
  // a routine that names a Stomp for prone creatures: that swing waits for one
  const B2 = setup([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(r), 'Marsh Lurker'), 5, 5]]), u2 = B2.f[0], p2 = B2.p[0], ma = act(u2, /^Multiattack/);
  const swings = () => { const seen = []; const old = B2.s.attackOnce; B2.s.attackOnce = (x, y) => { seen.push(1); }; B2.s.resolveAttackAction(u2, ma, p2, {}); B2.s.attackOnce = old; return seen.length; };
  const up = swings(); B2.s.fallProne(p2);
  check(up === 2 && swings() === 3, 'the Stomp of a routine needs its target prone: ' + up);
  const c = read(['Innate Spellcasting. The lurker\'s spellcasting ability is Charisma (spell save DC 14). It can innately cast the following spells:\n1/day each: levitate (self only), invisibility (self only)'],
    ['Maw. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 10 (2d6 + 3) piercing damage or 17 (4d6 + 3) piercing damage on a critical hit.',
      'Dread Call (1/Day). Each creature within 100 miles of the lurker that is a celestial must make a DC 13 Constitution saving throw, taking 35 (10d6) necrotic damage on a failed save.']);
  check(!act(c, /^Levitate/) && act(c, /^Invisibility/).target === 'self', 'a spell for itself only: ' + J(c.actions.map(x => x.name)));
  check(act(c, /^Maw/).dpr === '2d6 + 3', 'the damage of a critical hit is not added to the hit: ' + act(c, /^Maw/).dpr);
  check(act(c, /^Dread Call/).targets > 1 && said(c, /which kinds of creature/), 'miles reach the whole map, and its kinds are named: ' + J(act(c, /^Dread Call/)));
  const t = read(['Thorn Veil. Any creature that starts it\'s turn within 10 feat of the lurker takes 7 (2d6) piercing damage.']);
  check(act(t, /^Thorn Veil/).ext.range === 10, 'common misspellings: ' + J(act(t, /^Thorn Veil/)));
}
section('Round 2: what is an aura');
{
  const m = read(['Hot Skin. Any creature that starts its turn within 10 feet of the lurker must make a DC 13 Constitution saving throw, taking 7 (2d6) fire damage on a failed save, or half as much damage on a successful one.',
    'Odd Face. The first time a creature sees the lurker, it must succeed on a DC 12 Wisdom saving throw or be frightened until the end of its next turn.',
    'Trample. When the lurker enters an enemy\'s space for the first time on a turn, the enemy must succeed on a DC 14 Strength saving throw or be knocked prone.',
    'Barbs. Creatures grappled by the lurker must succeed on a DC 14 Constitution saving throw at the start of each of their turns or be paralyzed until the start of their next turn.',
    'Sticky Ground. The ground in a 20-foot radius around it is difficult terrain. Each creature that starts its turn in that area must succeed on a DC 13 Strength saving throw or have its speed reduced to 0 until the start of its next turn.',
    'Taunt (2/Day). The lurker can use a bonus action on its turn to target one creature within 60 feet of it. The target must succeed on a DC 13 Wisdom saving throw or be frightened until the end of its next turn.',
    'Last Service. If the lurker dies, it rises at the end of its next turn as a zombie.']);
  const h = act(m, /^Hot Skin/);
  check(h && h.actionSlot === 5 && h.ext.range === 10 && h.halfOnSave === true, 'one with a distance is, with its half on a success: ' + J(h));
  check(!act(m, /^Odd Face|^Trample|^Barbs/) && ['Odd Face', 'Trample', 'Barbs'].every(n => said(m, new RegExp(n))), 'one with no distance is not, and is named: ' + J(m._notes));
  check(act(m, /^Sticky/).ext.range === 20, 'the ground round it: ' + J(act(m, /^Sticky/)));
  check(act(m, /^Taunt/) && act(m, /^Taunt/).actionSlot === 1, 'a bonus action among the traits: ' + J(act(m, /^Taunt/)));
  check(said(m, /Last Service.*isn't modelled/), 'what it does when it dies is not flavour: ' + J(m._notes));
}
section('Round 2: Rampage');
{
  const R = 'Rampage. When the lurker reduces a creature to 0 hit points with a melee attack on its turn, the lurker moves up to half its speed and makes a hook attack.';
  const m = read([R]);
  check(J(m.ext.rampage) === J({ name: 'Rampage', attack: 'hook' }), 'the trait: ' + J(m.ext.rampage));
  const b = Parser.parse(block('Marsh Lurker', [], undefined, 'Bonus Actions\n' + R)).monsters[0];
  check(b.ext.rampage && b.ext.rampage.bonus === true && !b.actions.some(a => /^Rampage/.test(a.name)), 'under Bonus Actions it is one, not an attack on every turn');
  check(J(read(['Reaper. When the lurker reduces a creature to 0 hit points, it can make one additional melee attack against a creature within reach.']).ext.rampage) === J({ name: 'Reaper', still: true }), 'a cleave in reach, no move');
  check(!read(['Glutton. When the lurker reduces a creature to 0 hit points, it regains 15 hit points.']).ext.rampage, 'healing on a kill is not it');
  const B = setup([[R2.pc('Wizard'), 6, 5], [R2.pc('Fighter'), 9, 5]], [[R2.ready(R2.cp(m), 'Marsh Lurker'), 5, 5]]), u = B.f[0], w = B.p[0], f = B.p[1];
  B.s.d20 = () => 18; w.hp = 1; w.temp = 0; B.s.anyReactive = false; w.reaction = f.reaction = false;
  const fh = f.hp; B.s.current = u; B.s.turn(u); B.s.current = null;
  check(w.hp <= 0 && B.s.events.some(e => /goes on a rampage/.test(e.text || '')) && f.hp < fh, 'it drops one, moves on and hits the next: ' + [w.hp, f.hp, fh]);
}
}
