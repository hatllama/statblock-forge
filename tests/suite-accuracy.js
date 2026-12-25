/* The accuracy check on fanmade imports (docs/ai-v2.md "Accuracy check on fanmade imports"): what a hand check of unseen statblocks found read wrong or
   dropped without a word. Made-up creatures, each with one wording. */
'use strict';
const { Parser, check, section, part } = require('./harness.js');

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
}
