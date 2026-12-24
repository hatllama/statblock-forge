/* Possession, casting any spell known, rage forms, second lives, odd reactions and the notes on rules with no numbers (docs/ai-v2.md "Fanmade
   statblocks, round 3"): made-up creatures, read from their wording, on hand-set boards. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');

if (part('gaps')) {
const HOOK = 'Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage.';
const block = (traits, actions, more) => `Marsh Lurker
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
${[HOOK].concat(actions || []).join('\n')}
${more || ''}`;
const read = (traits, actions, more) => Parser.parse(block(traits, actions, more)).monsters[0];
const make = (traits, actions, more) => R2.ready(R2.cp(read(traits, actions, more)), 'Marsh Lurker');
const setup = (party, foes, opts) => { const B = R2.board(party, foes, opts); B.s.tNearSetup(); return B; };
const act = (m, re) => m.actions.find(a => re.test(a.name));
const J = JSON.stringify;
const said = (m, re) => (m._notes || []).some(n => re.test(n));
const seen = (B, re) => B.s.events.some(e => re.test(e.text || ''));

section('Round 3: possession');
{
  const P = 'Body Theft (Recharge 6). One humanoid within 5 feet of the lurker must succeed on a DC 14 Charisma saving throw or be possessed by the lurker; the lurker then disappears, and the target is incapacitated and loses control of its body.';
  const m = read([], [P]), a = act(m, /^Body Theft/);
  check(a && a.ext.possess === true && a.saveDC === 14 && a.ext.saveAbility === 'cha' && J(a.ext.targetTypes) === J(['humanoid']), 'read from its wording: ' + J(a));
  const go = d => {
    const B = setup([[R2.pc('Fighter'), 6, 5], [R2.pc('Wizard'), 12, 5]], [[make([], [P]), 5, 5]]), u = B.f[0], t = B.p[0];
    B.s.d20 = () => d;
    const pa = u.actions.find(x => x.ext.possess);
    B.s.possessCast(u, pa, [t]);
    return { s: B.s, B, u, t, w: B.p[1] };
  };
  let x = go(20);
  check(!x.t.poss && x.u.onBoard && x.t.possImm, 'a save keeps it out, and it is immune from then on');
  x = go(1);
  const acts = x.t.actions;
  check(x.t.poss && x.t.team === x.u.team && !x.u.onBoard && x.u.removed && x.u.removed.kind === 'possession', 'a failed save: the body changes sides, the lurker is off the board');
  check(acts.length > 0 && acts.every(q => q.type === 'atk' && !q._spell), 'the body has its weapon attacks alone: ' + J(acts.map(q => q.name)));
  x.s.d20 = () => 15; const wh = x.w.hp; x.s.current = x.t; x.s.turn(x.t); x.s.current = null;
  check([x.t.x, x.t.y].join() !== '6,5' || x.w.hp < wh, 'and it goes for its own side');
  x.s.damage(x.w, x.t, 999, { type: 'force' });
  check(!x.t.poss && x.t.team !== x.u.team && x.t.hp <= 0 && x.u.onBoard && !x.u.removed && x.s.dist(x.u, x.t) <= 5, 'the body drops: it is itself again, the lurker stands beside it: ' + J([x.t.team, x.t.hp, x.u.onBoard]));
  // whole fights end, with everybody back in place
  let bad = 0, got = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const r = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [Object.assign(make([], [P]), { count: 2 })] }, { monsters: [R2.srd('Ogre')] }] }, { seed, record: true, ai: { party: 'v2' }, know: { party: 'learn' } });
    const txt = J(r); if (/controls the body/.test(txt)) got++;
    if (!r || /"poss":\{/.test(txt)) bad++;
  }
  check(got > 0 && !bad, `whole days with it run to their end (${got} of 30 had a possession)`);
}
section('Round 3: casting any spell it knows');
{
  const SP = 'Spellcasting. The lurker is a 7th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). The lurker has the following wizard spells prepared:\nCantrips (at will): fire bolt\n1st level (4 slots): magic missile\n3rd level (2 slots): fireball, haste';
  const L = 'Legendary Actions\nThe lurker can take 3 legendary actions.\nQuick Word. The lurker casts a cantrip, or it casts a spell using a spell slot of 1st level or lower.\nHook. The lurker makes one hook attack.';
  const m = read([SP], [], L), q = act(m, /^Quick Word/);
  check(q && q.ext.castAny && q.ext.castAny.cantrip === true && q.ext.castAny.max === 1, 'its limits are read: ' + J(q && q.ext));
  const B = setup([[R2.pc('Fighter'), 9, 5]], [[make([SP], [], L), 5, 5]]), u = B.f[0];
  const leg = (u.actions.concat(u.legendary || [])).filter(x => /Quick Word/.test(x.name));
  check(leg.some(x => /fire bolt/i.test(x.name)) && leg.some(x => /magic missile/i.test(x.name)) && !leg.some(x => /fireball/i.test(x.name)), 'one option per spell within them: ' + J(leg.map(x => x.name)));
  const d = read([SP], [], 'Legendary Actions\nThe lurker can take 3 legendary actions.\nBeckon. The lurker commands one creature it has charmed. The creature must use its reaction to cast a spell.');
  check(!d.actions.some(a => a.ext && a.ext.castAny), 'making somebody else cast is not it');
}
section('Round 3: rage, frenzy and second lives');
{
  const m = read([], [], 'Bonus Actions\nBog Fury (1/Day). The lurker enters a rage for 1 minute. While raging, it has advantage on melee attack rolls, deals an extra 3 damage with melee attacks, and has resistance to bludgeoning, piercing, and slashing damage.');
  const r = act(m, /^Bog Fury/);
  check(r && r.type === 'buff' && r.actionSlot === 1 && r.freq !== 'at will', 'the rage is a bonus action with its limit: ' + J(r));
  const f = read(['Mire Heart (1/Day). If damage reduces the lurker to 0 hit points, it drops to 1 hit point instead.']);
  check(f.ext.undying || f.ext.relentless, 'drops to 1 instead: ' + J(f.ext));
  const s = read(['Stubborn (2/Day). The lurker can reroll a saving throw that it fails. It must use the new roll.']);
  check(s.ext.indomitable && s.ext.indomitable.uses === 2, 'a second try at a save: ' + J(s.ext.indomitable));
  const x = read(['Burst of Will (1/Day). On its turn, the lurker can take one additional action.']);
  check(act(x, /^Burst of Will/) && act(x, /^Burst of Will/).ext.extraAction === true, 'one more action: ' + J(x.actions.map(a => a.name)));
}
section('Round 3: who an advantage is for, critical hits');
{
  const G = 'Big Game. The lurker has advantage on attack rolls against Large or larger creatures.', m = read([G]);
  check(J(m.ext.advOn) === J([{ sizes: ['Large', 'Huge', 'Gargantuan'] }]), 'advantage against big creatures: ' + J(m.ext.advOn));
  const B = setup([[R2.pc('Fighter'), 6, 5]], [[make([G]), 5, 5]]), u = B.f[0], t = B.p[0], a = u.actions.find(q => q.type === 'atk');
  const none = !B.s.featureAdv(u, t, a); t.size = 'Huge';
  check(none && !!B.s.featureAdv(u, t, a), 'and only against them');
  const p = read(['Thick Hide. Any critical hit against the lurker becomes a normal hit.']);
  check(p.ext.critProof === true, 'critical hits become normal ones: ' + J(p.ext));
}
section('Round 3: reactions');
{
  const R = s => read([], [], 'Reactions\n' + s);
  const p = act(R('Shell Turn. The lurker adds 3 to its AC against one melee attack that would hit it.'), /^Shell Turn/);
  check(p && p.actionSlot === 4 && p.buff.ac === 3, 'a parry: ' + J(p));
  const w = R('Guard Charm. When the wearer of the charm is attacked, the wearer gains a +2 bonus to AC if the lurker is within 5 feet of the wearer.');
  check(!act(w, /^Guard Charm/), 'an AC bonus for somebody else is not its own');
  const h = R('Take the Blow. When a creature within 10 feet of the lurker takes damage from an attack, the lurker can take the damage instead.');
  check((h.ext.traits || []).some(t => t.when === 'allyDamaged' && t.reaction && t.do.some(d => d.redirect)), 'it takes a hit for an ally: ' + J(h.ext.traits));
}
section('Round 3: pushes, next attacks, held tongues');
{
  const m = read([], ['Slam. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage and the target is knocked back up to 10 feet.',
    'Mud Wave (Recharge 6). Each creature in a 15-foot cone must make a DC 14 Strength saving throw or take 10 (3d6) bludgeoning damage and be pushed 15 feet and knocked prone.',
    'Bog Pull. One creature within 60 feet must succeed on a DC 14 Strength saving throw or take 7 (2d6) force damage and be pulled up to 30 feet directly toward the lurker.',
    'Unhand. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage. If the target is holding a weapon, it must succeed on a DC 13 Dexterity saving throw or have its weapon knocked 10 feet in a random direction.',
    'Feint. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage, and the lurker has advantage on the next attack roll it makes before the end of this turn.',
    'Choke. One Large or smaller creature within 5 feet must make a DC 13 Constitution saving throw. On a failed save, it takes 7 (2d6) bludgeoning damage and is grappled (escape DC 13). Until the grapple ends, the target can\'t cast spells with a verbal component.']);
  check(act(m, /^Slam/).ext.onHit.push === 10, 'knocked back: ' + J(act(m, /^Slam/).ext));
  check(act(m, /^Mud Wave/).ext.onHit.push === 15, 'pushed, with no direction said');
  check(act(m, /^Bog Pull/).ext.onHit.pull === 30, 'pulled on a failed save: ' + J(act(m, /^Bog Pull/).ext));
  check(!(act(m, /^Unhand/).ext.onHit || {}).push && said(m, /^Unhand:/), 'a weapon that flies is not the creature, and is named');
  check(act(m, /^Feint/).ext.onHit.nextAdv === 'turn', 'advantage on its next attack: ' + J(act(m, /^Feint/).ext));
  check(act(m, /^Choke/).ext.grapple.noSpells === true, 'no spells while it is held: ' + J(act(m, /^Choke/).ext));
  const B = setup([[R2.pc('Wizard'), 6, 5]], [[make(), 5, 5]]), w = B.p[0], u = B.f[0], sp = w.actions.find(a => a._spell && B.s.usable(w, a));
  w.grappledBy = u.uid; w.grappleInfo = { escapeDC: 13, restrains: false, name: 'Choke', range: 5 };
  const free = B.s.usable(w, sp); w.grappleInfo.noSpells = true;
  check(free && !B.s.usable(w, sp), 'the held wizard has no spells, only then');
  u.vex = { any: true, turn: (u.turnNo || 0) - 1 };
  check(B.s.featureAdv(u, w, u.actions[0]) === 'vex', 'the next attack has it, whoever it is at'); u.turnNo = (u.turnNo || 0) + 1; B.s.endTurn(u);
  check(!u.vex, 'and it is gone at the end of the turn');
}
section('Round 3: what cannot be played is named');
{
  const m = read(['Iron Gut. The lurker has advantage on saving throws against disease.', 'Coin Sense. The lurker knows the location of any gold within 60 feet of it.'],
    ['Rot Bite. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or contract bog fever.',
      'Dazzle. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) radiant damage, and the target drops whatever it is holding.',
      'Draining Lash. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) necrotic damage, and the target loses one of its spell slots.']);
  check(said(m, /Iron Gut.*no effect in a fight/) && said(m, /Coin Sense.*no effect in a fight/), 'saves against disease and senses for gold: ' + J(m._notes));
  check(said(m, /^Rot Bite:.*(?:disease|isn't modelled)/), 'a disease: ' + J(m._notes.filter(n => /Rot/.test(n))));
  check(said(m, /^Dazzle: that the target drops what it holds/), 'a dropped weapon');
  check(said(m, /^Draining Lash: the lost spell slots/), 'a lost spell slot');
  const q = read([], ['Net. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage, and the target can\'t take reactions until the start of its next turn.']);
  check(act(q, /^Net/).ext.onHit.noReactions === true && !said(q, /Net:.*isn't modelled/), 'what is played is not named as missing: ' + J(q._notes));
  const f = read(['Unholy Shell. The lurker is unaffected by spells cast by priests.', 'Dusk Cloak. The lurker is invisible while it stands in darkness.', 'Second Wind of Rage. When the lurker is at half its hit points or fewer, it can make one hook attack as a bonus action (included in the attack).']);
  check(!said(f, /flavour|no effect in a fight/), 'rules with no number are not flavour: ' + J(f._notes));
}
section('Round 3: damage only against some, only on a critical hit, from spells');
{
  const m = read([], ['Gnaw. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage. On a critical hit, the target takes an additional 9 (2d8) acid damage.',
    'Hallowed Rod. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage. If the target is a fiend or undead, it takes an additional 4 (1d8) force damage.',
    'Stiletto. +5 to hit, 1d4+2 piercing + 2d6 sneak attack.']);
  check(act(m, /^Gnaw/).dpr === '1d10 + 3' && (m.ext.traits || []).some(t => t.when === 'onHit' && t.if.some(c => c.crit) && t.do[0].extraDamage.dice === '2d8'), 'only on a critical hit: ' + J(m.ext.traits));
  check(act(m, /^Hallowed Rod/).dpr === '1d10 + 3' && J(act(m, /^Hallowed Rod/).ext.slay.types) === J(['fiend', 'undead']), 'only against fiends and undead: ' + J(act(m, /^Hallowed Rod/)));
  check(said(m, /^Stiletto: 2d6 damage/), 'dice the reader leaves out are named: ' + J(m._notes));
  const s = Parser.parse(block().replace('Senses passive', 'Damage Vulnerabilities damage from spells\nSenses passive')).monsters[0];
  check(J(s.ext.vulnerable) === J(['spells']), 'vulnerable to spells: ' + J(s.ext.vulnerable));
  const B = setup([[R2.pc('Wizard'), 6, 5]], [[R2.ready(R2.cp(s), 'Marsh Lurker'), 5, 5]]), t = B.f[0], w = B.p[0];
  const sp = w.actions.find(a => a._spell && a.type === 'atk'), st = w.actions.find(a => a.type === 'atk' && !a._spell && !(a.ext && a.ext.innateSpell));
  check(sp && B.s.kMult(w, sp, t) === 2 && (!st || B.s.kMult(w, st, t) === 1), 'a spell does double damage to it, a weapon does not');
}
section('Round 3: looser wording');
{
  const m = read(['Grit Storm. The lurker can use its action to raise a storm in a 20-foot radius around itself, causing all creatures in the area to make a DC 14 Constitution saving throw or become blinded until the end of their next turn.',
    'Last Ember (1/Day). When the lurker is reduced to 0 hit points, it can instead choose to drop to 1 hit point. If it does so, each creature within 30 feet of it must make a DC 14 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save.'],
  ['Undertow. DC 14 STR save or be pulled to the center and take 4d8 crushing damage.', 'Dread. Each creature within 60 feet makes a wisdom saving throw of DC 15 or becomes paralyzed for 1 minute.',
    'Mud Bomb (1/day). Thrown 60 ft., 10-foot radius. DC 13 Constitution save or poisoned and Mud-Touched for 1 minute.', 'Lull. Each beast and plant within 30 feet of the lurker must succeed on a DC 13 Wisdom saving throw or be charmed until the end of its next turn.',
    'Sap. One creature within 5 feet must make a DC 14 Constitution saving throw. On a failure, it takes 18 (4d8) necrotic damage and its hitpoint maximum is reduced by an amount equal to the damage taken.'],
  'Bonus Actions\nRed Mist (1/Day). The lurker enters a state of rage for 1 minute. While raging, it has resistance to bludgeoning, piercing, and slashing damage.');
  check(act(m, /^Grit Storm/).actionSlot === 0, 'an action listed among the traits is an action');
  check(!m.actions.some(a => a.actionSlot === -1) && said(m, /^Last Ember: at 0 hit points/), 'staying up is not a burst on death: ' + J(m._notes));
  check(act(m, /^Undertow/).dpr === '4d8' && act(m, /^Undertow/).ext.damageType === 'bludgeoning', 'crushing damage');
  check(act(m, /^Dread/).saveDC === 15 && act(m, /^Dread/).buff.condition === 'Paralyzed', 'the DC after the save');
  check(act(m, /^Mud Bomb/).buff.condition === 'Poisoned' && !said(m, /^Mud Bomb:.*forced movement/), 'poisoned and something of its own');
  check(act(m, /^Lull/).ext.area && act(m, /^Lull/).ext.area.size === 30, 'each beast and plant is an area');
  check(act(m, /^Sap/).ext.onHit.maxDrain === 1, 'a hitpoint maximum: ' + J(act(m, /^Sap/).ext));
  check(act(m, /^Red Mist/).actionSlot === 1, 'a state of rage');
}
section('Round 3: routines and reactions');
{
  const m = read([], ['Multiattack. The lurker uses his Cape Snap. He then makes two hook attacks.', 'Cape Snap. One creature within 10 feet must make a DC 14 Constitution saving throw, taking 14 (4d6) necrotic damage on a failed save, or half as much damage on a successful one.',
    'Stamp. Melee Weapon Attack: +6 to hit, reach 5 ft., one prone creature. Hit: 25 (4d10 + 3) bludgeoning damage.'], 'Reactions\nSpite. In response to being hit by a melee attack, the lurker can make one melee weapon attack against the attacker.');
  check((act(m, /^Multiattack/).ext.steps || []).some(s => s.act === 'Cape Snap'), '"uses his …" is a step of the routine: ' + J(act(m, /^Multiattack/).ext));
  check(act(m, /^Spite/) && !act(m, /^Spite/).ext.targetIf, 'the answer is an attack it can always make: ' + J(act(m, /^Spite/)));
}
}
