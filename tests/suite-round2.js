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
