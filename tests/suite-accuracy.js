/* The accuracy check on fanmade imports (docs/ai-v2.md "Accuracy check on fanmade imports"): what a hand check of unseen statblocks found read wrong or
   dropped without a word. Made-up creatures, each with one wording. */
'use strict';
const { Parser, check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');

if (part('gaps')) {
const HOOK = 'Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage.';
const BOW = 'Reed Bow. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target. Hit: 5 (1d8 + 1) piercing damage.';
const block = o => `Fen Warden
Medium monstrosity, any alignment
Armor Class ${o.ac || '13'}
Hit Points 90 (12d8 + 36)
Speed ${o.speed || '30 ft.'}
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 16 (+3) 12 (+1) 12 (+1) 14 (+2)
${o.lines || ''}
Senses darkvision 60 ft., passive Perception 11
Languages Common
Challenge 6 (2,300 XP)
${(o.traits || []).join('\n')}
Actions
${(o.actions || [HOOK]).join('\n')}
${o.more || ''}`.replace(/\n\n+/g, '\n');
const read = o => Parser.parse(block(o)).monsters[0];
const act = (m, re) => m.actions.find(a => re.test(a.name));
const J = JSON.stringify;
const said = (m, re) => (m._notes || []).some(n => re.test(n));
const notes = m => J(m._notes);

section('Accuracy: attack lines');
{
  let m = read({ actions: ['Spine. Melee Weapon Attack: +6 to hit, range 60/180 ft., one target. Hit: 8 (1d10 + 3) piercing damage.'] }), a = act(m, /^Spine/);
  check(a.ext.range === 60 && a.ext.longRange === 180, 'a melee label with two ranges is a shot: ' + J(a.ext));
  m = read({ actions: ['Dart. +6 to hit, reach 5 ft. or range 40 ft., one target. Hit: 5 (1d4 + 3) piercing damage.'] }); a = act(m, /^Dart/);
  check(a && a.toHit === 6 && J(a.ext).indexOf('40') >= 0, 'no label, a reach and a range: both are read: ' + J(a));
  m = read({ actions: [HOOK, 'Sweep. Melee Weapon Attack: +6 to hit, reach 10 ft., up to three targets. Hit: 7 (1d8 + 3) slashing damage.'] }); a = act(m, /^Sweep/);
  check(a.targets === 3 && a.ext.distinct === true && said(m, /up to 3 different creatures/), 'up to three targets: one roll at each: ' + J(a));
  m = read({ actions: ['Poke. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) piercing damage.'] });
  check(act(m, /^Poke/).targets === 1 && !act(m, /^Poke/).ext.distinct, 'one target stays one');
  m = read({ actions: [HOOK, 'Drain. Melee Weapon Attack: +6 to hit, reach 5 ft., one creature that is grappled by the warden, incapacitated or restrained. Hit: 10 (2d6 + 3) piercing damage.'] });
  check(act(m, /^Drain/).ext.targetIf === 'heldOrIncap', 'whom it may bite: ' + J(act(m, /^Drain/).ext));
  m = read({ actions: ['Jaws. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage. If the target is a Medium or smaller creature, it is grappled (escape DC 14). Until this grapple ends, the warden can bite only the grappled creature and has advantage on attack rolls to do so.'] });
  check(act(m, /^Jaws/).ext.advGrappled === true, 'Advantage against what it holds');
  m = read({ actions: ['Grip. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) bludgeoning damage. Instead of dealing damage, the warden can grapple the target (escape DC 14).'] });
  check(!act(m, /^Grip/).ext.grapple && said(m, /Instead of dealing damage.*isn't modelled/), 'one or the other, not both: ' + notes(m));
  m = read({ actions: ['Sting. Melee Weapon Attack: +6 to hit, reach 5 ft., one creature. Hit: 5 (1d4 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or be poisoned for 1 minute. If this poison reduces the target\'s Strength score to 0, the target is paralyzed for an hour.'] });
  check(act(m, /^Sting/).riderEffect.buff.condition === 'Poisoned' && said(m, /Strength score to 0.*isn't modelled/), 'what a score of 0 does is not the hit\'s condition: ' + J(act(m, /^Sting/).riderEffect));
  m = read({ actions: ['Barb. Melee Weapon Attack: +6 to hit, reach 5 ft., one creature. Hit: 5 (1d4 + 3) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or be poisoned for 1 hour If the saving throw fails by 5 or more, the target is also unconscious while poisoned in this way.'] });
  check(act(m, /^Barb/).riderEffect.buff.condition === 'Poisoned' && act(m, /^Barb/).ext.by5, 'a missing full stop before "If": ' + J(act(m, /^Barb/)));
}

section('Accuracy: areas and saves');
{
  const area = who => act(read({ actions: [HOOK, `Dread. ${who} must succeed on a DC 14 Wisdom saving throw or be frightened for 1 minute.`] }), /^Dread/).ext.area;
  for (const who of ['Every target within 30 feet of the warden', 'Each non-undead creature within 30 feet of the warden', 'Each enemy within 30 feet of the warden', 'Each creature of its choice in a 30 ft. radius'])
    check(area(who) && area(who).shape === 'emanation' && area(who).size === 30, `"${who}" is an area: ` + J(area(who)));
  check(area('Each enemy within 30 feet of the warden').selective === true && !area('Each creature within 30 feet of the warden').selective, 'its own side is left out only when the text says so');
  let m = read({ actions: [HOOK, 'Mud Wave (5-6). Each creature in a 15-foot cone must make a DC 14 Strength saving throw. On a failed save, a creature takes 18 (4d8) bludgeoning damage, falls prone, and must succeed on a DC 13 Constitution saving throw or be blinded until the end of its next turn. On a successful save, a creature takes half as much damage.'] }), a = act(m, /^Mud Wave/);
  check(a.freq && a.freq.reset === 'recharge', 'bare numbers are a recharge: ' + J(a.freq));
  check(a.halfOnSave && a.ext.prone && J(a).indexOf('Blinded') < 0 && said(m, /DC 13 Constitution saving throw or be blinded.*isn't modelled/), 'the second save is named, not merged with the first: ' + J(a));
  m = read({ actions: [HOOK, 'Boil. One creature within 5 feet of the warden must succeed on a DC 14 Dexterity saving throw or take 14 (4d6) fire damage. A creature within 5 feet can pull it out with a DC 14 Strength check, taking 10 (3d6) fire damage for each attempt.'] });
  check(act(m, /^Boil/).dpr === '4d6' && said(m, /for each attempt.*isn't modelled/), 'a helper\'s damage is not the target\'s: ' + J(act(m, /^Boil/).dpr));
  m = read({ actions: [HOOK, 'Last Word (1/Day). Each creature within 30 feet of the warden must make a DC 14 Constitution saving throw. On a failure, a creature drops to 0 hit points. On a success, the creature takes 22 (4d10) psychic damage.'] }); a = act(m, /^Last Word/);
  check(a.ext.saveFull === true && a.dpr === '4d10' && said(m, /drops a creature to 0 hit points isn't modelled/), 'a failed save that drops a creature: ' + J(a));
  m = read({ actions: [HOOK, 'Cold Kiss. The warden kisses a creature charmed by it or a willing creature. The target must make a DC 14 Constitution saving throw, taking 21 (6d6) psychic damage on a failed save, or half as much damage on a successful one.'] }); a = act(m, /^Cold Kiss/);
  check(a.ext.targetIf === 'charmed' && a.ext.range === 5, 'a kiss, only for a charmed creature: ' + J(a.ext));
  m = read({ actions: [HOOK, 'Lantern Rays. The warden shoots two of the following rays, choosing targets it can see within 150 feet of it:', '1. Slumber Ray. The target must succeed on a DC 14 Wisdom saving throw or fall unconscious for 1 minute.'] }); a = act(m, /Slumber Ray/);
  check(a && a.ext.range === 150, 'a ray reaches as far as its list says: ' + J(a && a.ext));
}

section('Accuracy: routines');
{
  const multi = m => m.actions.filter(a => /^Multiattack/.test(a.name));
  let m = read({ actions: ['Multiattack. The warden makes two weapon attacks.', HOOK, BOW] });
  check(multi(m).some(a => /2 Hook/.test(a.name)) && multi(m).some(a => /2 Reed Bow/.test(a.name)), 'two attacks: with the hook or with the bow: ' + J(multi(m).map(a => a.name)));
  m = read({ actions: ['Multiattack. The warden makes two melee attacks.', HOOK, BOW] });
  check(!multi(m).some(a => /Reed Bow/.test(a.name)), 'two melee attacks: not with the bow');
  m = read({ actions: ['Multiattack. The warden makes three attacks with his hook or his reed bow.', HOOK, BOW] });
  check(multi(m).some(a => /3 Hook/.test(a.name)) && multi(m).some(a => /3 Reed Bow/.test(a.name)), 'three with one or the other: ' + J(multi(m).map(a => a.name)));
  const TAIL = 'Tail. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 7 (1d8 + 3) bludgeoning damage.';
  m = read({ actions: ['Multiattack. The warden makes two attacks: one with its hook and one with its tail. It can\'t make both attacks against the same target.', HOOK, TAIL] });
  check(multi(m)[0].ext.distinct === true && multi(m)[0].targets === 2, 'not both at one target: ' + J(multi(m)[0].ext));
  m = read({ actions: ['Multiattack. The warden makes two attacks: one with its hook and one with its tail. Both must be made against the same target.', HOOK, TAIL] });
  check(!multi(m)[0].ext.distinct, 'both at the same target is not the same rule');
  m = read({ actions: ['Multiattack. The warden makes two hook attacks. If it is in its flood form, it makes three attacks with its tail and then one with its hook.', HOOK, TAIL] });
  check(/^Multiattack \(2 Hook\)$/.test(multi(m)[0].name) && said(m, /flood form.*isn't modelled/), 'another form\'s routine is named, not added: ' + J(multi(m).map(a => a.name)));
  m = read({ actions: ['Multiattack. The warden makes two hook attacks. If both attacks hit the same target, the target takes an additional 7 (2d6) necrotic damage.', HOOK] });
  check(said(m, /If both attacks hit.*isn't modelled/), 'what two hits add is named: ' + notes(m));
  m = read({ traits: ['Spellcasting. The warden is a 5th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 12, +4 to hit with spell attacks). It has the following wizard spells prepared:', 'Cantrips (at will): fire bolt, light', '1st level (4 slots): magic missile'],
    actions: ['Multiattack. The warden makes two hook attacks and casts a cantrip.', HOOK] });
  check(J(multi(m)[0].ext.steps || '').indexOf('Fire Bolt') >= 0, 'and a cantrip: ' + J(multi(m)[0].ext));
}

section('Accuracy: the header');
{
  let m = read({ ac: '11 in humanoid form, 15 (natural armor) in wolf or hybrid form', speed: '30 ft. (50 ft. in wolf or hybrid form)' });
  check(m.AC === 15 && m.ext.speed === 50 && said(m, /hybrid form's, is used/), 'the form it fights in: ' + J([m.AC, m.ext.speed]));
  m = read({ ac: '12 (Back), 15 (Side), 18 (Front)' });
  check(m.AC === 12 && said(m, /has no facing/), 'one AC per side is named');
  m = read({ ac: '11 (14 with mage armor)' });
  check(m.AC === 14 && said(m, /counts Mage Armor/), 'with Mage Armor up: ' + m.AC);
  const SP = ['Spellcasting. The warden is a 5th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 12, +4 to hit with spell attacks). It has the following wizard spells prepared:', '1st level (4 slots): mage armor, magic missile'];
  check(read({ ac: '11', traits: SP }).AC === 14 && read({ ac: '14', traits: SP }).AC === 14 && read({ ac: '11 (hide)', traits: SP }).AC === 11, '10 + Dexterity and the spell known: it is up; any other number is left alone');
  m = read({ lines: 'Damage Vulnerabilities force from creatures with at least three boons\nDamage Immunities poison; bludgeoning; piercing; slashing that is nonmagical\nCondition Immunities poison' });
  check(!m.ext.vulnerable && said(m, /depends on who deals it/), 'a vulnerability to some creatures\' damage is not to all of it');
  check(J(m.ext.immune) === J(['poison', 'nonmagical bludgeoning', 'nonmagical piercing', 'nonmagical slashing']) && J(m.ext.condImmune) === J(['Poisoned']), 'nonmagical counts for all three, "poison" is the condition: ' + J([m.ext.immune, m.ext.condImmune]));
  m = read({ traits: ['Night Eyes. Magical darkness doesn\'t impede the warden\'s darkvision.'] });
  check(m.ext.senses.devil === 60 && said(m, /sees through magical darkness/), 'sight in magical darkness by any name: ' + J(m.ext.senses));
}

section('Accuracy: healing, buffs, reactions and legendary actions');
{
  let m = read({ actions: [HOOK, 'Low Call (3/Day). Each beast or plant creature of the warden\'s choice within 30 feet of it regains 3 (1d6) hit points.'] }), a = act(m, /^Low Call/);
  check(a.type === 'heal' && a.targets === 4 && a.ext.range === 30 && said(m, /beast or plant creatures gain from it isn't modelled/), 'heals several: ' + J(a));
  m = read({ actions: [HOOK, 'Marsh Brew (1/Day). The warden drinks a marsh brew. For the next minute, the warden gains a +2 bonus to her saving throws and attack rolls, and she regains 3 hit points at the start of each of her turns.'] }); a = act(m, /^Marsh Brew/);
  check(a.type === 'buff' && a.buff.toHit === 2 && a.buff.save === 2 && said(m, /regains 3 hit points.*isn't modelled/), 'a minute of bonuses is not a heal of 3: ' + J(a));
  m = read({ actions: [HOOK], more: 'Bonus Actions\nBlack Barb. The warden\'s next attack with its hook deals an extra 21 (6d6) necrotic damage. On a hit, the target must succeed on a DC 14 Constitution saving throw or its hit point maximum is reduced by the damage taken.' }); a = act(m, /^Black Barb/);
  check(a.type === 'buff' && a.buff.damage === '6d6' && a.buff.duration === 'until next attack made' && said(m, /DC 14.*isn't modelled/), 'dice on its next attack: ' + J(a));
  m = read({ traits: ['Fleet. The warden may dash as a bonus action.', 'Hit & Run. The warden may disengage as a bonus action.', 'Reed Belt. Moving through non-magical difficult terrain doesn\'t cost the warden extra feet of movement.'] });
  check(m.ext.bonusMove === 'speed' && m.ext.bonusDisengage === true && said(m, /^Hit & Run/), 'a bonus Dash and Disengage: ' + notes(m));
  check(said(m, /^Reed Belt.*isn't modelled/), 'difficult terrain is a rule, not flavour');
  m = read({ traits: ['March. Unless the warden is incapacitated, it and undead creatures of its choice within 60 feet of it have advantage on saving throws against being blinded and frightened.'] });
  check(J(m.ext.saveAdvVs) === J(['Blinded', 'Frightened']) && said(m, /within 60 ft share it isn't modelled/), 'the part for its allies is named');
  m = read({ more: 'Reactions\nEmber Guard. The warden adds 3 to its AC against one ranged attack that would hit it. If the attack is still successful, the attacker takes 5 (1d10) fire damage.' });
  check(said(m, /Ember Guard.*1d10 damage the attacker takes/), 'what the attacker takes is named: ' + notes(m));
  m = read({ more: 'Reactions\nFury. In response to being hit by a melee attack, the warden can make one melee weapon attack with advantage against the attacker.' });
  check(said(m, /Fury.*Advantage on the attack/), 'an answering attack\'s Advantage is named');
  m = read({ more: 'Legendary Actions\nThe warden gets 5 Legendary Actions per round.\nHook. The warden takes an attack with its Hook.\nHeavy Swing. The warden makes a Hook attack that does an extra 5 slashing damage.\nMend (Costs 2 Actions). Fen Warden regains 24 HP.\nVanish. The warden becomes invisible and can teleport to an unoccupied space it can see within 30 feet. The invisibility lasts until it attacks or takes an action.' });
  const L = m.actions.filter(x => x.actionSlot === 2);
  check(m.ext.legendaryActions === 5 && L.some(x => x.name === 'Hook' && x.type === 'atk'), 'five a round, one of them the hook: ' + J(L.map(x => x.name)));
  check(L.some(x => /Heavy Swing/.test(x.name) && /\+ 5$/.test(x.dpr)), 'five more damage: ' + J(L.map(x => x.dpr)));
  check(L.some(x => x.name === 'Mend' && x.type === 'heal' && x.amount === '24' && x.target === 'self'), '"HP" are hit points, and its own: ' + J(L.find(x => x.name === 'Mend')));
  check(L.some(x => x.name === 'Vanish' && x.buff.condition === 'Invisible' && x.ext.breakOnAct) && said(m, /Vanish.*teleport isn't modelled/), 'invisible, the teleport named: ' + notes(m));
}

section('Accuracy, second sample: attacks');
{
  let m = read({ actions: ['Beak. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) piercing damage. If the target is prone, it takes an additional 14 (4d6) piercing damage.'] }), a = act(m, /^Beak/);
  check(a.dpr === '1d10 + 3' && J(a.ext.condDmg) === J([{ when: 'prone', dice: '4d6' }]) && !a.ext.prone && !a.riderEffect, 'more against a prone target only, and nobody knocked down: ' + J(a));
  const B = R2.board([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Fen Warden'), 5, 5]]), u = B.f[0], p = B.p[0];
  check(B.s.condDmgOn(u, p, a.ext.condDmg, false).length === 0, 'none while it stands');
  p.buffs.push({ name: 'x', data: { condition: 'Prone' }, expiry: 'until it stands up' });
  check(B.s.condDmgOn(u, p, a.ext.condDmg, false).length === 1, 'and all of it when it is Prone');
  m = read({ actions: ['Mud Pikes (swarm has more than half HP). Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 22 (4d10) piercing damage.', 'Mud Pikes (swarm has half HP or less). Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 11 (2d10) piercing damage.'] });
  check(m.actions.filter(x => /Mud Pikes/.test(x.name)).length === 1 && act(m, /^Mud Pikes/).dpr === '4d10' && act(m, /^Mud Pikes/).ext.bloodied.dpr === '2d10', 'a swarm\'s two entries are one attack: ' + J(m.actions));
  m = read({ actions: [HOOK, 'Shard. Ranged Spell Attack: +6 to hit, 60/240 ft., one target. Hit: 9 (2d8) necrotic damage.', 'Long Reed. Ranged Weapon Attack: +6 to hit, unlimited range, one target. Hit: 5 (1d6 + 2) piercing damage.'] });
  check(act(m, /^Shard/).ext.range === 60 && act(m, /^Shard/).ext.longRange === 240 && act(m, /^Long Reed/).ext.range === 500, 'two numbers are a range, and no limit is the whole map: ' + J(m.actions.map(x => x.ext.range)));
  m = read({ actions: ['Sweep. Melee Weapon Attack: +6 to hit, reach 10 ft., multiple targets. Hit: 7 (1d8 + 3) slashing damage.'] });
  check(act(m, /^Sweep/).targets === 3 && act(m, /^Sweep/).ext.distinct, 'multiple targets are several');
  m = read({ actions: ['Bolt. Ranged Spell Attack: +6 to hit, range 80/320 ft., one target. Hit: 21 (4d8 + 3) lightning damage. Each creature in a 5 foot wide line between the target and the warden also takes 13 (3d8) lightning damage.', 'Burst Barb. Ranged Weapon Attack: +6 to hit, range 80/320 ft., one target. Hit: 7 (1d8 + 3) piercing damage. All creatures within 10 ft. of the target take 6 (2d6) force damage.'] });
  check(act(m, /^Bolt/).dpr === '4d8 + 3' && act(m, /^Burst Barb/).dpr === '1d8 + 3' && said(m, /^Bolt.*between the target.*isn't modelled/) && said(m, /^Burst Barb.*isn't modelled/), 'what others take is not the target\'s: ' + notes(m));
  m = read({ actions: ['Staff. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 4 (1d6 + 1) bludgeoning damage, or 8 (1d8 + 4) with shillelagh.'] });
  check(act(m, /^Staff/).dpr === '1d6 + 1' && said(m, /with shillelagh" isn't modelled/), 'the damage with a spell first is named');
  m = read({ actions: [HOOK, 'Whirl (Recharge 5-6). The warden makes a hook attack against all creatures it can reach.'] });
  check(act(m, /^Whirl/).targets === 3 && act(m, /^Whirl/).ext.distinct && !act(m, /^Hook/).ext.distinct, 'an attack against each creature: ' + J(act(m, /^Whirl/)));
}
section('Accuracy, second sample: saves and areas');
{
  let m = read({ actions: [HOOK, 'Bog Web. A creature within 30ft of the warden must make a DC18 Dexterity Save or be restrained for 1 minute.'] }), a = act(m, /^Bog Web/);
  check(a && a.saveDC === 18 && a.buff.condition === 'Restrained' && a.ext.range === 30, '"DC18 Dexterity Save": ' + J(a));
  m = read({ actions: [HOOK, 'Reek. Each creature in a line 5 ft. wide and 30 ft. long must succeed on a DC 13 Constitution saving throw or retch and can\'t take actions for 1 minute.'] }); a = act(m, /^Reek/);
  check(a && J(a.ext.area) === J({ shape: 'line', size: 30 }) && a.buff.condition === 'Incapacitated' && !a.ext.loseAction, 'a line said in ft., and no actions for a minute: ' + J(a));
  m = read({ actions: [HOOK, 'Slow Air. Each creature within 10 feet of the warden must succeed on a DC 13 Constitution saving throw or be poisoned until the end of its next turn. While poisoned in this way, a creature can take either an action or a bonus action on its turn, not both.'] }); a = act(m, /^Slow Air/);
  check(a.ext.oneAct === true && a.buff.condition === 'Poisoned' && said(m, /an action or a bonus action on its turn, not both/), 'one of its action and its bonus action: ' + J(a));
  const B = R2.board([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'Fen Warden'), 5, 5]]);
  const sa = act(B.f[0], /^Slow Air/); B.s.addBuff(B.p[0], B.f[0], sa, sa.buff);
  check(B.p[0].buffs.some(b => b.oneAct), 'the War Table keeps it on the creature: ' + J(B.p[0].buffs.map(b => Object.keys(b))));
  m = read({ actions: [HOOK, 'Crush. The warden deals 21 (6d6) bludgeoning damage to each creature it is grappling. The target makes a DC 14 Strength saving throw, taking half damage on a success.'] });
  check(act(m, /^Crush/).ext.targetIf === 'grappled', 'only what it holds');
  m = read({ actions: [HOOK, 'Acid Mire. Each creature within 10 feet of the warden must make a DC 15 Constitution saving throw, taking 14 (4d6) acid damage on a failed save. For every 5 feet a creature moves through the area, the creature takes 3 (1d6) acid damage.'] });
  check(act(m, /^Acid Mire/).dpr === '4d6' && said(m, /For every 5 feet.*isn't modelled/), 'damage by the foot is not the save\'s: ' + J(act(m, /^Acid Mire/).dpr));
  m = read({ actions: [HOOK, 'Bend (Recharge 5-6). The warden teleports up to 30 feet. Each creature within 10 feet of the space it left takes 16 (3d10) force damage.', 'Pool. To use this action, the warden takes 25 necrotic damage. It gains 20 temporary hit points.'] });
  check(!said(m, /Bend.*movement only/) && said(m, /Bend.*left out/) && said(m, /^Pool: the damage it takes to use it/), 'more than movement, and what an action costs, are named: ' + notes(m));
}
section('Accuracy, second sample: traits, headings, spells');
{
  let m = read({ traits: ['Hard Eyes. The warden can\'t be blinded or damaged by sand-based attacks.', 'Quick Wit. The warden gains a +5 bonus to initiative rolls.'] });
  check(!(m.ext.condImmune || []).length && m.ext.initBonus === 6, 'immune to sand is not immune to Blinded; +5 on top of its Dexterity: ' + J([m.ext.condImmune, m.ext.initBonus]));
  m = read({ traits: ['Dread Shock. When the warden hits a creature with an attack, the target must succeed on a DC 16 Wisdom saving throw or become frightened for 1 minute. A creature can repeat the saving throw at the end of each of its turns, ending the effect on itself on a success. If a creature\'s saving throw is successful, the creature is immune to the warden\'s Dread Shock for the next 24 hours.'] });
  const T = (m.ext.traits || [])[0];
  check(T && T.when === 'onHit' && J(T.do) === J([{ condition: { name: 'Frightened', save: { ability: 'wis', dc: 16 }, lasts: 'save', immune: true } }]), 'a save on every hit: ' + J(T));
  m = read({ traits: ['Storm Skin. A creature that touches the warden, hits it with a melee attack while within 5 feet of it, or starts its turn within 10 feet of the warden takes 13 (3d8) lightning damage.', 'Glue. A creature that touches the warden or hits it with a melee attack while within 5 feet of it takes 4 (1d8) poison damage and adheres to the warden. A Huge or smaller creature adhered to the warden is also grappled by it (escape DC 12).'] });
  const S = m.ext.traits || [];
  check(S.some(t => t.name === 'Storm Skin' && t.when === 'onDamaged') && S.some(t => t.name === 'Storm Skin' && t.when === 'nearTurnStart' && J(t.if) === J([{ within: 10 }])), 'both halves of the skin: ' + J(S));
  check(S.some(t => t.name === 'Glue' && t.do.some(d => d.damage) && t.do.some(d => d.grapple && d.grapple.escape === 12)), 'hurt and stuck: ' + J(S));
  m = read({ traits: ['Last Flurry. When the warden reaches 0 hit points, it explodes in shards. Any creature with 10 feet of it must make a DC 13 Dexterity saving throw. On a failure, a target takes 10 (3d6) piercing damage, or half as much on a success.'] });
  check(act(m, /^Last Flurry/).actionSlot === -1 && act(m, /^Last Flurry/).ext.area.size === 10, 'a burst at 0 hit points: ' + J(act(m, /^Last Flurry/)));
  m = read({ traits: ['Keen Nose. The warden has advantage on Wisdom (Perception) checks that rely on smell.', 'Swift Step As a bonus action, the warden can move up to its speed toward a hostile creature that it can see.'] });
  check(said(m, /^"?Swift Step/) || !!act(m, /^Swift Step/) || !!m.ext.bonusMove, 'a heading with no full stop is its own entry: ' + notes(m));
  m = read({ more: 'Legendary Actions\nThe warden can take 3 legendary actions.\nHook. The warden makes 2 hook attacks.\nSwing. The warden can attack once with its hook.\nGloom of the deep fen (Costs 2 Actions). Each creature within 30 feet of the warden must succeed on a DC 12 Wisdom saving throw or be blinded until the end of its next turn.\nAcid Fog. (Costs 3 Actions) Each creature within 10 feet of the warden must make a DC 15 Constitution saving throw, taking 14 (4d6) acid damage on a failed save.' });
  const L = m.actions.filter(x => x.actionSlot === 2);
  check(L.some(x => x.name === 'Hook' && x.targets === 2) && L.some(x => x.name === 'Swing' && x.type === 'atk'), 'a digit, and "can attack once with": ' + J(L.map(x => [x.name, x.targets])));
  check(L.some(x => /^Gloom/.test(x.name) && x.ext.legendaryCost === 2) && L.some(x => x.name === 'Acid Fog' && x.ext.legendaryCost === 3), 'costs, wherever the full stop stands: ' + J(L.map(x => [x.name, x.ext.legendaryCost])));
  m = read({ traits: ['Innate Spellcasting. The warden\'s spellcasting ability is Wisdom (spell save DC 15, +7 to hit with spell attacks). It can innately cast the following spells:', 'At will: magic missile (5th level)', '1/day: blight (8th level)'] });
  check(act(m, /^Magic Missile/).targets === 7 && act(m, /^Blight/).ext.innateLevel === 8, 'a spell at the level written after it: ' + J([act(m, /^Magic Missile/).targets, act(m, /^Blight/).dpr]));
}
section('Accuracy, third sample');
{
  // the heading "Actions" left out
  let m = Parser.parse(block({ traits: ['Keen Nose. The warden has advantage on Wisdom (Perception) checks that rely on smell.', 'Longblade. Melee Weapon Attack: +4 to hit, reach 5 ft., one creature. Hit: 6 (1d8 + 2) slashing damage.', 'Crossbow, light. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one creature. Hit: 6 (1d8 + 2) piercing damage.'], actions: [] }).replace(/\nActions\n/, '\n')).monsters[0];
  check(m.actions.filter(x => x.actionSlot === 0 && x.type === 'atk').length === 2 && !m.actions.some(x => x.actionSlot === 5), 'attacks with no "Actions" above them are actions, each its own: ' + J(m.actions.map(x => [x.name, x.actionSlot])));
  m = read({ lines: 'Damage Resistances bludgeoning, lightning, piercing, slashing from non magical attacks' });
  check(J(m.ext.resist) === J(['nonmagical bludgeoning', 'lightning', 'nonmagical piercing', 'nonmagical slashing']), '"non magical" in two words: ' + J(m.ext.resist));
  m = read({ more: 'Bonus Actions\nShade Slip. While in dim light or darkness, the warden takes the Hide action.' });
  check(act(m, /^Hide/).actionSlot === 1 && !m.ext.bonusDisengage, 'a bonus Hide is no bonus Disengage: ' + J(m.ext));
  m = read({ more: 'Bonus Actions\nQuick Feet. The warden takes the Disengage or Hide action.' });
  check(!!act(m, /^Hide/) && m.ext.bonusDisengage === true, 'one that says both gives both');
  m = read({ more: 'Bonus Actions\nRampage. When the warden reduces a creature or a Gargantuan object to 0 hit points with a melee attack on its turn, it can use this bonus action to move up to half its speed and make another attack.' });
  check(m.ext.rampage && m.ext.rampage.bonus === true, 'a creature or an object at 0: ' + J(m.ext.rampage));
  m = read({ actions: [HOOK, 'Mire Breath (Recharge 5-6). The warden exhales acid in a 60-foot line that is 5 feet wide. Each creature in that line must make a DC 15 Dexterity saving throw, taking 27 (6d8) acid damage on a failed save, or half as much damage on a successful one. Any creature or object that touches one of these surfaces takes 11 (2d10) acid damage.'] });
  check(act(m, /^Mire Breath/).dpr === '6d8' && said(m, /touches one of these surfaces.*isn't modelled/), 'the pools it leaves are not its breath: ' + J(act(m, /^Mire Breath/).dpr));
  m = read({ actions: [HOOK, 'Dark Ball (3/Day). The ball bursts in a 30-foot cone. The warden has to succeed a DC 17 Strength saving throw to hold it or take 22 (4d10) necrotic damage. Each creature in that area must make a DC 15 Constitution saving throw, taking 45 (10d8) necrotic damage on a failed save.'] });
  check(act(m, /^Dark Ball/).dpr === '10d8' && said(m, /has to succeed.*isn't modelled/), 'what it does to itself is not the target\'s: ' + J(act(m, /^Dark Ball/).dpr));
  m = read({ actions: [HOOK, 'Expel Gas. The warden releases gas, which affects any creature directly above it. The target must make a DC 13 Constitution saving throw, taking 10 (3d6) poison damage on a failed save.'] });
  check(act(m, /^Expel Gas/).ext.range === 5, 'right above it is next to it: ' + act(m, /^Expel Gas/).ext.range);
  m = read({ traits: ['Innate Spellcasting. The warden\'s spellcasting ability is Wisdom (spell save DC 15, +7 to hit with spell attacks). It can innately cast the following spells:', 'At will: fire bolt', '3/day each: scorching ray'], actions: [HOOK, 'Fire Bolt (Cantrip). Ranged Spell Attack: +7 to hit, range 120 ft., one target. Hit: 22 (4d10) fire damage.', 'Scorching Ray (3/Day). Ranged Spell Attack: +7 to hit, range 120 ft., three rays; one target per ray. Hit: 7 (2d6) fire damage per ray.'] });
  check(m.actions.filter(x => x.name === 'Fire Bolt').length === 1 && act(m, /^Fire Bolt/).dpr === '4d10', 'a spell on the list and written out is one action: ' + J(m.actions.map(x => [x.name, x.dpr])));
  check(m.actions.filter(x => x.name === 'Scorching Ray').length === 1 && act(m, /^Scorching Ray/).targets === 3, 'three rays are three');
  m = read({ actions: ['Multiattack. The warden makes two attacks: one with its fang or tail and one with its hook.', HOOK, 'Fang. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 14 (2d10 + 3) piercing damage.', 'Tail. Melee Weapon Attack: +6 to hit, reach 15 ft., one target. Hit: 10 (2d6 + 3) bludgeoning damage.'] });
  check(m.actions.some(x => /^Multiattack \(1 Fang, 1 Hook\)/.test(x.name)) && m.actions.some(x => /^Multiattack \(1 Tail, 1 Hook\)/.test(x.name)), 'one of two, and the hook: ' + J(m.actions.map(x => x.name)));
  m = read({ traits: ['Trampling Rush. If the warden moves at least 20 feet straight toward a creature and then hits it with a hook attack on the same turn, and if the target fails and is knocked prone, the warden can make one hook attack against it as a bonus action.', 'Crusher. The warden can ignore the benefits of medium and heavy armor when using its hook.', 'Air Form. The warden can enter a hostile creature\'s space and stop there.'] });
  check(!(m.ext.traits || []).length && said(m, /Trampling Rush/), 'no free knockdown from the hook\'s own save: ' + J(m.ext.traits));
  check(said(m, /"Crusher" isn't modelled/) && m.ext.enterSpace === 'enemy', 'armor ignored is no flavour text; a hostile creature is an enemy: ' + notes(m));
  m = read({ actions: [HOOK, 'Sap. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 12 (2d8 + 3) necrotic damage, and the target\'s Strength score is reduced by 1d4.', 'Kiss (3/Day). The warden kisses a willing creature. The creature regains 30 (6d8 + 3) hit points and is freed of any curse, disease or poison.'], more: 'Reactions\nRiposte. When a creature misses it with a melee attack, the warden can expend one superiority die to make a melee attack against the creature.' });
  check(said(m, /^Sap: on a hit the target's Strength score drops/) && said(m, /^Kiss: the conditions it ends/) && said(m, /^Riposte: the die it costs/), 'named: ' + notes(m));
}
section('Accuracy, second sample: routines');
{
  const FANG = 'Fang. Melee Weapon Attack: +6 to hit, reach 5 ft., one creature that is grappled by the warden, incapacitated or restrained. Hit: 10 (2d6 + 3) piercing damage.';
  const rt = (t, acts, o) => read(Object.assign({ actions: ['Multiattack. ' + t, HOOK, BOW].concat(acts || []) }, o)), multi = m => m.actions.filter(x => /^Multiattack/.test(x.name));
  let m = rt('The warden makes two melee or ranged attacks.');
  check(multi(m).some(x => /2 Hook/.test(x.name)) && multi(m).some(x => /2 Reed Bow/.test(x.name)), 'melee or ranged: ' + J(multi(m).map(x => x.name)));
  m = rt('The warden makes four melee attacks or he may make three ranged attacks.');
  check(multi(m).some(x => /4 Hook/.test(x.name)) && multi(m).some(x => /3 Reed Bow/.test(x.name)), 'or he may make three shots: ' + J(multi(m).map(x => x.name)));
  m = rt('The warden makes two attacks, only one of which can be a fang attack, or makes an attack and casts a cantrip.', [FANG], { traits: ['Spellcasting. The warden is a 5th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 12, +4 to hit with spell attacks). It has the following wizard spells prepared:', 'Cantrips (at will): fire bolt'] });
  check(multi(m).some(x => /2 Hook/.test(x.name) && !x.ext.steps && !x.ext.targetIf), 'two hooks need no held target and no cantrip: ' + J(multi(m)));
  check(multi(m).some(x => /Fire Bolt/.test(x.name) && x.targets === 1), 'one attack and the cantrip is the other routine: ' + J(multi(m).map(x => x.name)));
  const SP = ['Mud Spores. Each creature within 10 feet of the warden must succeed on a DC 13 Constitution saving throw or be poisoned until the end of its next turn.', 'Calm Spores. One creature within 10 feet of the warden must succeed on a DC 13 Wisdom saving throw or be stunned until the end of its next turn.'];
  m = rt('The warden uses either his Mud Spores or his Calm Spores, then makes two hook attacks.', SP);
  check(J(multi(m)[0].ext.steps) === J([{ act: 'Mud Spores', acts: ['Mud Spores', 'Calm Spores'], n: 1, at: 0 }]), 'one of the two, then the hooks: ' + J(multi(m)[0].ext.steps));
  m = rt('The warden makes one reed bow attack. It then makes one hook attack for each arm it has.');
  check(said(m, /for each arm" isn't modelled/), 'attacks by the arm are named: ' + notes(m));
}
}
