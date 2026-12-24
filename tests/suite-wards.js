/* Limited Magic Immunity, Turn Resistance / Immunity and Leadership (docs/ai-v2.md, the section of that name): made-up creatures, read from their
   wording, on hand-set boards. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2, BAN, P9 } = require('./lib-builders.js');

if (part('gaps')) {
// a made-up creature with these traits and actions
const block = (name, type, traits, actions) => `${name}
Medium ${type}, any alignment
Armor Class 15 (chain mail)
Hit Points 90 (12d8 + 36)
Speed 30 ft.
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 16 (+3) 12 (+1) 12 (+1) 14 (+2)
Senses passive Perception 11
Languages Common
Challenge 6 (2,300 XP)
${(traits || []).join('\n')}
Actions
${(actions || []).concat(['Halberd. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 8 (1d10 + 3) slashing damage.']).join('\n')}`;
const read = (name, type, traits, actions) => Parser.parse(block(name, type, traits, actions)).monsters[0];
const make = (name, type, traits, actions) => R2.ready(R2.cp(read(name, type, traits, actions)), name);
const setup = (party, foes, opts) => { const B = R2.board(party, foes, opts); B.s.tNearSetup(); return B; };
const LEAD = 'For 1 minute, the marshal can utter a special command or warning whenever a nonhostile creature that it can see within 30 feet of it makes an attack roll or a saving throw. The creature can add a d4 to its roll provided it can hear and understand the marshal. A creature can benefit from only one Leadership die at a time. This effect ends if the marshal is incapacitated.';
const TURNFX = 'effects that turn undead';

section('Limited Magic Immunity: the wordings');
{
  const w = t => read('Glass Oracle', 'aberration', [t]).ext.spellWard;
  const J = JSON.stringify;
  check(J(w("Limited Magic Immunity. The oracle can't be affected or detected by spells of 6th level or lower unless it wishes to be. It has advantage on saving throws against all other spells and magical effects.")) === '{"level":6}', 'level 6 or lower');
  check(J(w('Veiled Mind. Unless it wishes to be affected, the oracle is immune to spells of 3rd level or lower.')) === '{"level":3}', 'the wording, whatever its name');
  check(J(w('Spell Shroud. The oracle is immune to spells of level 2 or lower.')) === '{"level":2}', '2024 wording of a level');
  check(J(w('Dull to Tricks. Unless it wishes to be affected, the oracle is immune to cantrips and it has advantage on saving throws against all other spells and magical effects and any creature that makes a spell attack against the oracle has disadvantage on the attack roll.')) === '{"level":0,"atkDis":true}', 'cantrips, and Disadvantage on spell attacks');
  check(!w('Fixed Form. The oracle is immune to any spell or effect that would alter its form.') && !w('Magic Resistance. The oracle has advantage on saving throws against spells and other magical effects.') &&
    !w('Hollow Skin. While it is in dim light, the oracle is immune to spells of 3rd level or lower.'), 'Immutable Form, Magic Resistance and a condition in front are not it');
  const m = read('Glass Oracle', 'aberration', ["Limited Magic Immunity. The oracle can't be affected or detected by spells of 6th level or lower unless it wishes to be. It has advantage on saving throws against all other spells and magical effects."]);
  check(m.actions.some(a => a.buff && a.buff.condition === 'Saves with Advantage' && a.ext.vsMagic), 'and Advantage on saves against other magic');
}
section('Limited Magic Immunity: the rule and the AI');
{
  const ORACLE = lv => make('Glass Oracle', 'aberration', [`Limited Magic Immunity. Unless it wishes to be affected, the oracle is immune to spells of ${lv}th level or lower.`]);
  const wiz = R2.pc('Wizard'), slots = wiz.ext.spellbook.slots; while (slots.length < 9) slots.push(0); slots[2] = 2; slots[4] = 1;
  const B = setup([[wiz, 5, 5]], [[ORACLE(4), 12, 5], [R2.srd('Ogre'), 12, 9]]);
  const s = B.s, u = B.p[0], o = B.f[0], ogre = B.f[1], fb = BAN.act(u, /^Fireball/);
  const at = (L, know) => { u.castLevel = L; return s.spellWarded(u, fb, o); };
  check(at(3) && at(4) && !at(5) && !s.spellWarded(u, fb, ogre), 'Fireball at level 3 and 4 does nothing to it, at 5 it does');
  check(!s.spellWarded(ogre, { type: 'heal', _spell: { level: 1 } }, o) && s.spellWarded(ogre, { type: 'atk', _spell: { level: 1 } }, o), 'its own side\'s heal works, its own side\'s fire does not');
  check(!s.spellWarded(u, u.actions.find(a => a.type === 'atk' && !a._spell) || { type: 'atk', ext: {} }, o), 'a weapon is not a spell');
  const hp = o.hp, hq = ogre.hp;
  s.current = u; u.slotTurn = -1; u.castAt = 3; s.spend(u, fb); u.castAt = 0; s.doAction(u, fb, { targets: [o, ogre] }); s.current = null;
  check(o.hp === hp && ogre.hp < hq && s.events.some(e => /Glass Oracle is unaffected by Fireball/.test(e.text || '')), 'a Fireball on both hurts the ogre alone, and the log says so: ' + [o.hp, hp, ogre.hp]);
  // the only target: nothing lands on it when the rays or darts look for a target again (single targets, rays, darts, a Quickened cantrip)
  const only = setup([[R2.pc('Wizard'), 5, 5], [R2.pc('Sorcerer'), 5, 7], [R2.pc('Cleric'), 5, 9]], [[ORACLE(4), 10, 5]]), oo = only.f[0];
  only.s.d20 = () => 19;
  const hit = (x, re) => { const a = x.actions.find(y => re.test(y.name)); if (!a) return 'no ' + re; x.castLevel = a._spell && a._spell.level; only.s.current = x; only.s.doAction(x, a, { targets: [oo] }); only.s.current = null; return oo.maxHp - oo.hp; };
  const lost = [hit(only.p[0], /^Scorching Ray/), hit(only.p[0], /^Magic Missile/), hit(only.p[0], /^Fire Bolt/), hit(only.p[1], /^Quickened Fire Bolt/), hit(only.p[2], /^Guiding Bolt/), hit(only.p[2], /^Sacred Flame/)];
  check(lost.every(x => x === 0), 'alone on the board it takes nothing from rays, darts, cantrips or bolts: ' + lost);
  check(!only.s.v2PoolFor(only.p[0], BAN.act(only.p[0], /^Fire Bolt/), only.s.v2Ctx(only.p[0], 30)).length, 'v2: not a target for them');
  // the same for a ray at the only creature in a Globe of Invulnerability
  const G = R2.board([[BAN.give(R2.pc('Cleric'), 'globe of invulnerability'), 5, 5]], [[R2.srd('Mage'), 12, 5]]), gc = G.p[0], mg = G.f[0], ga = BAN.act(gc, /^Globe of Invulnerability$/i);
  gc.castLevel = 6; G.s.current = gc; G.s.doAction(gc, ga, { targets: [gc] }); G.s.d20 = () => 19;
  const h0 = gc.hp; mg.castLevel = 2; G.s.current = mg;
  G.s.doAction(mg, { id: 'ray', name: 'Scorching Ray', type: 'atk', actionSlot: 0, freq: 'at will', condition: 'default', target: 'enemy with least HP', targets: 3, toHit: 9, dpr: '2d6', _range: 120, _spell: { level: 2 }, ext: { range: 120 } }, { targets: [gc] });
  check(G.s.zones.some(z => z.globe) && gc.hp === h0, 'rays at a creature in a Globe of Invulnerability are lost, not aimed at it again: ' + [h0, gc.hp]);
  // what each side knows
  const val = know => {
    const K = setup([[R2.pc('Wizard'), 5, 5]], [[ORACLE(4), 12, 5]], { know: { party: know, foes: 'open' } }), a = BAN.act(K.p[0], /^Fireball/), x = K.p[0], t = K.f[0];
    const before = K.s.expected(x, a, t); t.wardSeen = 3; return [before, K.s.expected(x, a, t), K.s.kSpellWard(x, t)];
  };
  const op = val('open'), le = val('learn'), bl = val('blind');
  check(op[0] === 0 && op[2] === 4, 'open: the party reads the sheet and expects nothing from Fireball');
  check(le[0] > 0 && le[1] === 0 && le[2] === 3 && bl[0] > 0 && bl[1] === 0, 'learn and blind: only once they saw it shrugged off: ' + JSON.stringify([le, bl]));
  check(s.v2Value(u, Object.assign({}, fb, { _spell: Object.assign({}, fb._spell, { level: 3 }) }), o, s.v2Ctx(u, 30)).val === 0, 'v2: worth nothing on it');
  // a zone that lingers
  o.hp = o.maxHp; const z = { src: u.uid, act: fb, lvl: 3, hit: {}, dmg: true }; s.zoneHit(z, o);
  check(o.hp === o.maxHp, 'a lingering spell does nothing to it either');
  // cantrips: Disadvantage on spell attacks
  const g = make('Bog Elder', 'plant', ['Magic Immunity. Unless it wishes, the elder is immune to cantrips and any creature that makes a spell attack against the elder has disadvantage on the attack roll.']);
  const C = setup([[R2.pc('Warlock'), 5, 5]], [[g, 9, 5], [R2.srd('Ogre'), 9, 9]]), w = C.p[0];
  const ray = { id: 'r', name: 'Scorching Ray', type: 'atk', toHit: 7, dpr: '2d6', targets: 1, _spell: { level: 2 }, ext: {}, _range: 60 };
  const ac = C.f[1].baseAC; C.f[0].baseAC = ac;
  check(C.s.hitChance(w, C.f[0], ray) < C.s.hitChance(w, C.f[1], ray), 'Disadvantage on spell attacks is in the estimate');
}
section('Turn Resistance and Turn Immunity');
{
  const w = (name, t) => JSON.stringify(read('Barrow Guard', 'undead', [`${name}. ${t}`]).ext.turnWard);
  check(w('Turn Resistance', 'The guard has advantage on saving throws against any effect that turns undead.') === '[{"adv":true,"within":0}]', 'Turn Resistance');
  check(w('Turn Immunity', 'The guard is immune to effects that turn undead.') === '[{"immune":true,"within":0}]', 'Turn Immunity');
  check(w('Unbowed', 'The guard is immune to features that turn undead.') === '[{"immune":true,"within":0}]', 'the wording, whatever its name');
  check(w('Turning Defiance', `The guard and any undead within 30 feet of it have advantage on saving throws against ${TURNFX}.`) === '[{"adv":true,"within":30}]', 'an aura of Advantage');
  check(w('Grave Banner', `The guard and each undead within 120 feet of it are immune to ${TURNFX}.`) === '[{"immune":true,"within":120}]', 'an aura of immunity');
  check(w('Turn Immunity', `The guard is immune to ${TURNFX}. Undead creatures of its choice within 60 feet of it have advantage on saving throws against ${TURNFX}.`) === '[{"immune":true,"within":0},{"adv":true,"within":60}]', 'both at once');
  const cl = P9.sheet('Cleric', [], { level: 5 }), tu0 = P9.act(cl, /^Turn Undead/).id;
  const guard = make('Barrow Guard', 'undead', [`Turn Immunity. The guard is immune to ${TURNFX}. Undead creatures of its choice within 60 feet of it have advantage on saving throws against ${TURNFX}.`]);
  const B = setup([[cl, 5, 5]], [[guard, 9, 5], [R2.srd('Skeleton'), 9, 7], [R2.srd('Skeleton'), 28, 14], [R2.srd('Ogre'), 9, 9]]);
  const s = B.s, c = B.p[0], [g, near, far, ogre] = B.f, tu = c.actions.find(a => a.id === tu0) || BAN.act(c, /^Turn Undead/);
  check([g, near, far, ogre].map(x => s.turnWardOn(x)).join() === 'immune,adv,,', 'the guard immune, the skeleton in its aura Advantage, one out of it and an ogre nothing: ' + [g, near, far, ogre].map(x => s.turnWardOn(x)).join());
  check(s.saveAdvantage(near, tu) && !s.saveAdvantage(near, BAN.act(c, /^(?:Sacred Flame|Guiding Bolt)/)), 'only against what turns undead');
  const dice = []; const d20 = s.d20; s.d20 = function (adv, dis, el, who, kind) { if (kind === 'save') dice.push([who.uid, !!adv]); return 1; };
  s.doAction(c, tu, { targets: [g, near] }); s.d20 = d20;
  check(dice.length === 1 && dice[0][0] === near.uid && dice[0][1] && !s.has(g, ['Incapacitated']) && s.has(near, ['Incapacitated']), 'the guard is not turned and rolls nothing; the skeleton rolls with Advantage');
  check(s.v2Value(c, tu, g, s.v2Ctx(c, 30)).val === 0 && s.kTurnImmune(c, g) && !s.kTurnImmune(c, far), 'the cleric\'s AI sees no worth in turning the guard');
  g.dead = true; check(s.turnWardOn(near) === null, 'the aura goes with the guard');
}
section('Leadership: the wordings');
{
  const act = (name, t) => { const m = read('Reed Marshal', 'humanoid', [], [`${name}. ${t}`]), a = m.actions.find(x => x.ext && x.ext.lead); return a ? [a.ext.lead.dice, a.ext.lead.within, a.actionSlot, JSON.stringify(a.freq)].join() : 'none'; };
  check(act('Leadership (Recharges after a Short or Long Rest)', LEAD) === '1d4,30,0,{"reset":"sr","uses":1}', 'the usual text: ' + act('Leadership (Recharges after a Short or Long Rest)', LEAD));
  check(/^1d6,30,0/.test(act('Rally the Line (3/Day)', LEAD.replace('a d4', 'a d6'))), 'a d6, under another name');
  check(/^1d4,30,0,"1\/day"/.test(act('Leadership (1/Day)', 'For 1 minute, allies within 30 feet add 1d4 to attack rolls and saves.')), 'the short wording');
  const on = read('Reed Tyrant', 'humanoid', ["Iron Voice. The tyrant can utter a special command or warning whenever a nonhostile creature that it can see within 30 feet of it makes an attack roll or a saving throw (no reaction required). The creature can add a d4 to its roll provided it can hear and understand the tyrant. This trait doesn't function while the tyrant is incapacitated."]);
  check(JSON.stringify(on.ext.lead) === '{"dice":"1d4","within":30}' && !on.actions.some(a => a.ext && a.ext.lead), 'a trait with no limit is always on');
}
section('Leadership: the rule and the AI');
{
  const marshal = () => make('Reed Marshal', 'humanoid', [], [`Leadership (Recharges after a Short or Long Rest). ${LEAD}`]);
  const B = setup([[R2.pc('Fighter'), 5, 5], [R2.pc('Wizard'), 3, 5]], [[marshal(), 12, 5], [R2.srd('Ogre'), 13, 7], [R2.srd('Ogre'), 13, 9], [R2.srd('Ogre'), 29, 15], [marshal(), 14, 5]]);
  const s = B.s, [m, o1, o2, far, m2] = B.f, w = B.p[1], la = u => u.actions.find(a => a.ext && a.ext.lead);
  const ctx = s.v2Ctx(m, 30), p0 = s.hitChance(o1, B.p[0], o1.actions.find(a => a.type === 'atk'));
  const alone = setup([[R2.pc('Fighter'), 5, 5]], [[marshal(), 12, 5]]);
  check(alone.s.v2SelfValue(alone.f[0], la(alone.f[0]), alone.s.v2Ctx(alone.f[0], 30)) === 0, 'v2: alone it is worth nothing');
  const v1 = s.v2SelfValue(m, la(m), ctx); check(v1 > 0, 'v2: with ogres beside it, it is worth something: ' + v1);
  s.doAction(m, la(m), { targets: [m] });
  check(s.leadOf(o1).avg === 2.5 && !s.leadOf(far) && !s.leadOf(m) && !s.leadOf(B.p[0]), 'the ogre near it has the die; not one out of range, the marshal itself, or a foe');
  check(s.hitChance(o1, B.p[0], o1.actions.find(a => a.type === 'atk')) > p0 && s.kSave(w, o1, 'wis') === o1.saves.wis + 2.5, 'the estimates count it');
  check(s.v2SelfValue(m2, la(m2), s.v2Ctx(m2, 30)) < v1 * 0.5, 'v2: a second marshal gains little (one die at a time)');
  s.doAction(m2, la(m2), { targets: [m2] });
  let lo = 99, hi = 0; for (let i = 0; i < 200; i++) { const r = s.leadRoll(o1); lo = Math.min(lo, r); hi = Math.max(hi, r); }
  check(lo === 1 && hi === 4, 'two marshals: still one d4: ' + [lo, hi]);
  s.addBuff(m2, w, { id: 'hold', name: 'Hold Person', ext: {} }, { duration: 'repeat the save each round', condition: 'Paralyzed' });
  check(!m2.buffs.some(b => b.lead) && s.leadOf(o1).h === m, 'an Incapacitated marshal\'s minute is over');
  m.hp = 0; m.dead = true; check(!s.leadOf(o1), 'a dead one leads nobody');
  // whole fights
  let used = 0;
  for (let i = 1; i <= 10; i++) {
    const day = { players: [R2.pc('Fighter'), R2.pc('Cleric'), R2.pc('Wizard'), R2.pc('Rogue')], encounters: [{ monsters: [marshal(), Object.assign(R2.srd('Ogre'), { count: 4 })] }] };
    for (const r of Tac.runDay(day, { seed: i, record: true })) if (r.events.some(e => /Reed Marshal[^.]*Leadership/.test(e.text || ''))) used++;
  }
  check(used >= 5, 'with four ogres to lead, the marshal\'s AI uses Leadership in most fights: ' + used + ' of 10');
}
}
