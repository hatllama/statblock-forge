/* Unread rules (docs/ai-v2.md "Unread rules"): the sentences of a pasted statblock the reader made nothing of are pointed out, and only those.
   Made-up creatures. */
'use strict';
const { Parser, check, section, part } = require('./harness.js');

if (part('gaps')) {
const HOOK = 'Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage.';
const block = o => `Mire Porter
Medium monstrosity, any alignment
Armor Class 13
Hit Points 90 (12d8 + 36)
Speed 30 ft.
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
const J = JSON.stringify;
const un = o => Parser.unread(read(o));

section('Unread rules: what the reader made nothing of is pointed out');
{
  let l = un({});
  check(!l.length, 'a creature read in full has nothing pointed out: ' + J(l));

  l = un({ traits: ['Glass Oath. The porter wears the oath of its house. Each time it is hit, the attacker gains a +2 bonus to its next attack roll against a mirror.'] });
  check(l.length === 1 && l[0].name === 'Glass Oath' && l[0].sec === 'Trait' && /mirror/.test(l[0].text) && !/wears the oath/.test(l[0].text), 'a trait nothing was made of is quoted, without its lore: ' + J(l));

  l = un({ actions: [HOOK + ' The target loses its reactions against anyone named by the porter, and it has disadvantage on attack rolls while it whistles.'] });
  check(l.length === 1 && l[0].name === 'Hook' && /whistles|named by/.test(l[0].text) && !/slashing/.test(l[0].text), 'a sentence after a hit that was read is pointed out alone: ' + J(l));

  l = un({ traits: ['Old Songs. The porters sing of the marsh their mothers crossed, and of the lamps that went out there.'] });
  check(!l.length, 'lore is not pointed out: ' + J(l));

  l = un({ traits: ['Legendary Resistance (3/Day). The porter may decide that it passes a saving throw it failed.', 'Magic Resistance. The porter has advantage on saving throws against spells and other magical effects.'] });
  check(!l.length, 'traits read from their names are read: ' + J(l));

  l = un({ actions: [HOOK, 'Mud Burst (Recharge 5-6). Each creature in a 20-foot cone must make a DC 14 Dexterity saving throw, taking 14 (4d6) bludgeoning damage on a failed save, or half as much damage on a successful one.'] });
  check(!l.length, 'an area with a save is read to its last number: ' + J(l));
}

section('Unread rules: the check leaves the creature alone');
{
  const o = { traits: ['Glass Oath. Each time it is hit, the attacker gains a +2 bonus to its next attack roll against a mirror.'] };
  const m = read(o), was = J(m);
  const job = Parser.unreadJob(m);
  let steps = 0; while (!job.done && steps < 100) { job.step(); steps++; }
  check(job.done && steps > 1 && J(job.list) === J(Parser.unread(read(o))), 'in steps it finds what it finds at once: ' + steps);
  check(J(m) === was && !/_src/.test(was), 'the creature is as it was, and its text is not saved with it');
  check(Parser.unreadJob(JSON.parse(was)).done && !Parser.unread(JSON.parse(was)).length, 'a creature with no text (saved and loaded) is no error');
}
}
