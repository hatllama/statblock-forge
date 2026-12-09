/* Charges and reaction triggers (part custom): docs/ai-v2.md "Charges and reaction triggers", docs/custom-mechanics.md H. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');

if (part('custom')) {
const HEAD = 'Test Beast\nLarge Monstrosity, Unaligned\nArmor Class 15\nHit Points 150 (10d10 + 45)\nSpeed 40 ft.\nSTR 18 (+4) DEX 12 (+1) CON 18 (+4) INT 6 (-2) WIS 12 (+1) CHA 8 (-1)\nChallenge 5 (1,800 XP)\n';
const GORE = 'Actions\nGore. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 13 (2d8 + 4) piercing damage.\n';
const parse = text => Parser.parse(HEAD + text).monsters[0];
const beast = text => R2.ready(R2.cp(parse(text)), 'beast');
const traitMon = (name, text, acts) => parse(`Traits\n${name}. ${text}\n${acts || GORE}`);
const CHARGE = 'If the beast moves at least 20 feet straight toward a target and then hits it with a gore attack on the same turn, the target takes an extra 9 (2d8) piercing damage. If the target is a creature, it must succeed on a DC 14 Strength saving throw or be knocked prone.';

section('Charges: Charge, Pounce and Trampling Charge need the movement (docs/custom-mechanics.md H)');
{
  const m = traitMon('Charge', CHARGE), t = (m.ext.traits || [])[0];
  check(!m.actions.some(a => a.actionSlot === 5 && a.name === 'Charge') && t && t.when === 'onHit' && t.once === 'turn' &&
    JSON.stringify(t.if) === '[{"charge":20},{"ownTurn":true},{"weapon":"Gore"}]' &&
    JSON.stringify(t.do) === '[{"extraDamage":{"dice":"2d8","type":"piercing"}},{"condition":{"name":"Prone","save":{"ability":"str","dc":14}}}]',
    'Charge is no aura: an onHit trait behind the movement: ' + JSON.stringify(t));
  check(Tac.validateTraits(m.ext, m.actions).length === 0, 'and it validates: ' + Tac.validateTraits(m.ext, m.actions).join(' | '));
  for (const [name, text] of [
    ['Trampling Charge', 'If the beast moves at least 20 feet straight toward a creature and then hits it with a gore attack on the same turn, that target must succeed on a DC 14 Strength saving throw or be knocked prone. If the target is prone, the beast can make one stomp attack against it as a bonus action.'],
    ['Pounce', 'If the beast moves at least 20 feet straight toward a creature and then hits it with a gore attack on the same turn, that target must succeed on a DC 13 Strength saving throw or be knocked prone.']]) {
    const x = traitMon(name, text), tx = (x.ext.traits || [])[0];
    check(!x.actions.some(a => a.actionSlot === 5 && a.name === name) && tx && tx.do.length === 1 && tx.do[0].condition.name === 'Prone', name + ': a trait, not an aura: ' + JSON.stringify(tx));
  }
  const mm = traitMon('Charge', CHARGE, 'Actions\nMultiattack. The beast makes one Gore attack and two Claw attacks.\n' + GORE.slice(8) + 'Claw. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 7 (1d6 + 4) slashing damage.\n');
  const mt = mm.ext.traits[0], multi = mm.actions.find(a => /^Multiattack/.test(a.name));
  check(multi && mt.if[2].any && mt.if[2].any.some(c => c.action === multi.name), 'a Multiattack with the Gore in it can charge: ' + JSON.stringify(mt.if[2]));
  const mino = R2.srd('Minotaur of Baphomet'), g = mino.actions.find(a => a.name === 'Gore');
  check(g.dpr === '4d6 + 4' && !g.riderEffect && !g.ext.prone && mino.ext.traits.some(x => x.if[0].charge && x.if[0].charge.ft === 10 && x.if[0].charge.size === 'Large'),
    'the SRD minotaur: the charge dice and Prone are no longer on every Gore: ' + JSON.stringify(g));
  const ev = traitMon('Blood Howl', 'When the beast hits a creature, each creature within 30 feet of it must succeed on a DC 13 Wisdom saving throw or be frightened until the end of its next turn.');
  check(!ev.actions.some(a => a.name === 'Blood Howl') && (ev._notes || []).some(n => /Blood Howl.*isn't modelled/.test(n)), 'an effect on an event is no aura, and says so: ' + JSON.stringify(ev._notes));
  const aura = traitMon('Fire Aura', 'At the start of each of its turns, each creature within 5 feet of it takes 10 (3d6) fire damage.');
  check(aura.actions.some(a => a.actionSlot === 5 || a.actionSlot === 6) || (aura.ext.traits || []).some(x => x.name === 'Fire Aura'), 'a turn-start aura is still one');
  const bl = traitMon('Frightful Howl', 'When the beast drops to half its hit points or fewer, each creature of its choice within 30 feet must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.');
  const howl = bl.actions.find(a => a.name === 'Frightful Howl');
  check(howl && JSON.stringify(howl.ext.req) === '[{"hpBelow":50}]' && howl.freq.uses === 1, 'a half-hit-points trait waits for half hit points, once: ' + JSON.stringify(howl));

  // on the board: standing next to the target, no charge and no aura; from 30 ft off it walks in and charges
  const run = x => {
    const { s, p, f } = R2.board([[Object.assign(R2.pc('Fighter'), { hp: 400 }), 15, 5]], [[beast(`Traits\nCharge. ${CHARGE}\n${GORE}`), x, 5]]);
    const u = f[0], t = p[0];
    s.current = u; s.turn(u); s.current = null;
    const log = (s.events || []).map(e => e.text).join(' | ');
    return { s, u, t, log };
  };
  const near = run(13);
  check(!/aura|knocked prone|resists Test Beast/.test(near.log) && near.t.tookTurn !== true, 'next to the target: no charge, no aura: ' + near.log);
  const far = run(7);
  check(/moves 30 ft/.test(far.log) && /Gore \+ Charge/.test(far.log) && /knocked prone|resists Test Beast's Charge/.test(far.log), 'from 30 ft off it walks in and the hit charges: ' + far.log);
  {
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 15, 5]], [[beast(`Traits\nCharge. ${CHARGE}\n${GORE}`), 13, 5]]);
    const u = f[0], t = p[0], a = u.actions.find(x => x.name === 'Gore'), tr = u.traits.onHit[0];
    u._sx = 13; u._sy = 5; u._walked = 0; s.current = u; s._mn = u.n;
    check(!s.tCond(u, tr.if, { a, tgt: t }), 'standing still: the condition fails');
    u._sx = 7; u._walked = 6;
    check(s.tCond(u, tr.if, { a, tgt: t }), 'walked 30 ft toward it: it holds');
    u._sx = 13; u._sy = 12;
    check(!s.tCond(u, tr.if, { a, tgt: t }) || s.distXY(13, 12, t) - s.dist(u, t) >= 20, 'walking is not enough without closing 20 ft on the target');
    u._sx = u.x; u._sy = u.y; u._walked = 0; s.boardChanged();
    check(s.v2ChargeValue(u, a, t, 13, 5, 5, s.v2Ctx(u, 0)) === 0, 'the AI adds nothing without the walk');
    u.x = 7; u._sx = 7; s.boardChanged();
    check(s.v2ChargeValue(u, a, t, 13, 5, 5, s.v2Ctx(u, 0)) > 0, 'and something for a square that makes it a charge');
  }
}

section('Reaction attacks wait for their trigger (docs/ai-v2.md "Charges and reaction triggers")');
{
  const react = text => { const m = parse(`${GORE}Reactions\nLash. ${text}\n`); return { m, a: m.actions.find(a => a.actionSlot === 4 && a.name === 'Lash') }; };
  const GA = ', the beast makes one Gore attack against it.';
  for (const [text, want] of [
    ['When a creature misses the beast with a melee attack' + GA, { on: 'miss', melee: true }],
    ['Trigger: A creature misses the beast with a melee attack. Response: The beast makes one Gore attack against that creature.', { on: 'miss', melee: true }],
    ['When a creature hits the beast with a melee attack' + GA, { on: 'hit', melee: true }],
    ['When a creature moves within 10 feet of the beast' + GA, { on: 'enter', within: 10 }],
    ['Trigger: An ally within 5 feet of the beast is hit by an attack. Response: The beast makes one Gore attack against the attacker.', { on: 'allyHit', within: 5 }],
    ['When an ally drops to 0 hit points within 30 feet of the beast' + GA, { on: 'allyDown', within: 30 }],
    ['When a creature within 30 feet of the beast casts a spell' + GA, { on: 'cast', within: 30 }],
    ['When the beast takes damage from a creature within 5 feet of it' + GA, { on: 'damage', within: 5 }]]) {
    const { a } = react(text), g = a && a.ext.trig;
    check(g && g.on === want.on && g.within === want.within && !!g.melee === !!want.melee, `trigger read (${want.on}): ${text.slice(0, 60)}… -> ${JSON.stringify(g)}`);
  }
  const dmg = react('When the beast takes damage' + GA).a;
  check(dmg && !dmg.ext.trig && !dmg.ext.wtOnly, 'a plain damage trigger is the old reaction, unchanged');
  for (const text of ['When the beast reduces a creature to 0 hit points' + GA, 'When a creature leaves its reach' + GA]) {
    const r = react(text);
    check(!r.a && (r.m._notes || []).some(n => /Lash.*left out/.test(n)), 'a trigger it has no event for: left out with a note: ' + text.slice(0, 50));
  }
  const gen = react('When a creature hits the beast, the beast makes one melee attack against it.').a;
  check(gen && gen.dpr === '2d8 + 4' && gen.ext.trig.on === 'hit', '"one melee attack" uses its melee attack: ' + JSON.stringify(gen));

  // on the board
  const board = text => {
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 9, 5], [R2.pc('Wizard'), 14, 5]], [[beast(`${GORE}Reactions\nLash. ${text}\n`), 7, 5], [R2.srd('Tough'), 7, 7]]);
    s.tNearSetup();
    return { s, fig: p[0], wiz: p[1], u: f[0], ally: f[1] };
  };
  const reacted = s => (s.events || []).filter(e => e.kind === 'react' && /reacts with Lash/.test(e.text)).length;
  {
    const B = board('When a creature misses the beast with a melee attack' + GA);
    B.s.damage(B.fig, B.u, 5, { attack: true, type: 'slashing' });
    check(reacted(B.s) === 0 && B.u.reaction, 'a miss reaction does not fire on damage');
    B.s.trigRoll(B.fig, B.u, true, true);
    check(reacted(B.s) === 0, 'nor on a hit');
    B.s.trigRoll(B.fig, B.u, false, true);
    check(reacted(B.s) === 1 && !B.u.reaction, 'it fires on a miss, once');
  }
  {
    const B = board('Trigger: An ally within 10 feet of the beast is hit by an attack. Response: The beast makes one Gore attack against the attacker.');
    B.s.trigRoll(B.fig, B.u, true, true);
    check(reacted(B.s) === 0, 'an ally trigger ignores a hit on itself');
    B.s.trigRoll(B.fig, B.ally, true, true);
    check(reacted(B.s) === 1, 'and answers a hit on its ally');
  }
  {
    const B = board('When a creature within 30 feet of the beast casts a spell' + GA);
    B.s.trigFoes(B.wiz, 'cast');
    check(reacted(B.s) === 0, 'the caster out of the attack\'s reach: nothing');
    B.s.trigFoes(B.fig, 'cast');
    check(reacted(B.s) === 1, 'in reach: it answers the spell');
  }
  {
    const B = board('When a creature moves within 5 feet of the beast' + GA);
    B.fig.x = 11; B.s.boardChanged(); B.s.current = B.fig;
    B.s.moveAlong(B.fig, [{ x: 10, y: 5 }]);
    check(reacted(B.s) === 0, 'still outside: no strike');
    B.s.moveAlong(B.fig, [{ x: 9, y: 5 }]);
    check(reacted(B.s) === 1, 'the step into reach sets it off');
  }
}
}
