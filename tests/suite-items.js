/* Statblocks with items (docs/ai-v2.md "Statblocks with items"): made-up creatures and made-up items, read from their wording, given by hand, and played. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');

if (part('gaps')) {
const J = JSON.stringify;
const SWORD = 'Longsword. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 6 (1d8 + 2) slashing damage.';
const DAGGER = 'Dagger. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 4 (1d4 + 2) piercing damage.';
const block = (o = {}) => `Toll Warden
Medium humanoid, any alignment
Armor Class ${o.ac || '16 (chain mail)'}
Hit Points 90 (12d8 + 36)
Speed 30 ft.
STR DEX CON INT WIS CHA
14 (+2) 14 (+2) 16 (+3) 10 (+0) 12 (+1) 14 (+2)
Senses passive Perception 11
Languages Common
Challenge 5 (1,800 XP)
${(o.traits || []).join('\n')}
Actions
${(o.actions || [SWORD, DAGGER]).join('\n')}
${(o.items || []).join('\n')}`;
const read = o => Parser.parse(block(o)).monsters[0];
const act = (m, re) => m.actions.find(a => re.test(a.name));
const said = (m, re) => (m._notes || []).some(n => re.test(n));
const EMBER = 'Ember Edge\nWeapon (longsword), rare (requires attunement)\nYou gain a +1 bonus to attack and damage rolls made with this magic weapon. When you hit a creature with it, the target takes an extra 1d6 fire damage.';
const REEDS = 'Cloak of Reeds\nWondrous item, rare (requires attunement)\nWhile wearing this cloak, you gain a +1 bonus to AC and saving throws. You have resistance to cold damage.\nThe cloak has 3 charges. As an action, you can expend 1 charge to cast fireball (save DC 15).';
const bare = () => { const m = read(); delete m._notes; return m; };

section('Items: attacks written with a magic weapon');
{
  const m = read({ actions: ['Longsword +1. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage.',
    'Dagger. Melee or Ranged Weapon Attack: +5 to hit, reach 5 ft. or range 20/60 ft., one target. Hit: 4 (1d4 + 2) piercing damage in melee, or 4 (1d4 + 2) piercing damage at range.'] });
  check(act(m, /^Longsword/).ext.magicWeapon === true && !act(m, /^Dagger/).ext.magicWeapon, 'a +1 weapon is magical, a plain one is not');
  check(act(m, /^Dagger/).dpr === '1d4 + 2', 'damage in melee or at range is one hit: ' + act(m, /^Dagger/).dpr);
}
section('Items: a write-up pasted with its creature');
{
  const m = read({ items: [EMBER, REEDS] });
  const t = (m.ext.traits || [])[0];
  check(t && J(t.do) === J([{ extraDamage: { dice: '1d6', type: 'fire' } }]) && J(t.if) === J([{ weapon: 'Longsword' }]), 'the blade\'s fire is on the longsword: ' + J(m.ext.traits));
  check(act(m, /^Longsword/).toHit === 5 && m.AC === 16, 'the statblock\'s numbers hold the bonuses already');
  check(J(m.ext.resist) === J(['cold']), 'the cloak\'s resistance');
  const f = act(m, /^Fireball/);
  check(f && f.toHit === 15 && f.useSaves && f.ext.resource === 'Cloak of Reeds' && m.ext.resources['Cloak of Reeds'].uses === 3, 'the cloak\'s fireball draws on its charges: ' + J(f));
  check(!Parser.parse(REEDS).monsters.length && /an item/.test(Parser.parse(REEDS).skipped.join(' ')), 'an item alone is not a creature');
}
section('Items: an official item that is only named');
{
  const m = read({ traits: ['Special Equipment. The warden wears a ring of protection and a robe of stars.'] });
  check(!said(m, /Trait "Special Equipment"/), 'the line itself is read: ' + J(m._notes));
  check(said(m, /robe of stars/i), 'the robe is read from the free rules or named');
}
section('Items: what is not played is said, once per item');
{
  const m = read({ items: ['Grudge Knife\nWeapon (dagger), rare\nWhen you hit a prone creature with this dagger, the target takes an extra 2d6 necrotic damage.', 'Hour Band\nRing, rare\nOnce per day, whenever you make an attack roll or a saving throw, you can use the ring to re-roll the dice.'] });
  check(!m.ext.traits && said(m, /^Grudge Knife: not modelled: .*prone/), 'damage against prone creatures only is not put on every hit: ' + J(m._notes));
  check(said(m, /^Hour Band: not modelled/), 'a reroll once a day is named');
  const n = read({ items: ['Arrow of Dimming\nAmmunition (arrow), rare\nWhen this arrow hits a creature, the target must succeed on a DC 13 Constitution saving throw or be blinded for 1 minute.'] });
  check(!n.actions.some(a => a.actionSlot === 5 && a.saveDC === 13), 'an arrow\'s save is not an aura: ' + J(n.actions));
}
section('Items: looser wording');
{
  const give = t => { const m = bare(), r = Parser.giveWriteUp(m, t); return { m, r }; };
  let x = give('Mirror Robe\nWondrous item, rare\nWhile wearing these robes you have resistance to all non-magical damage.');
  check(J(x.m.ext.resist) === J(['nonmagical bludgeoning', 'nonmagical piercing', 'nonmagical slashing']), 'no comma after the lead: ' + J(x.r));
  x = give('Heavy Bracers\nWondrous item, rare\nThese bracers give you +2 to your AC.');
  check(x.m.AC === 18, '"these bracers give you +2"');
  x = give('Wet Cloak\nWondrous item, rare\nUpon donning the cloak, you gain resistance to fire damage, and you can also, as an action, extinguish any flame you can see.');
  check(J(x.m.ext.resist) === J(['fire']), 'two rules in one sentence');
  x = give('Moon Draught\nPotion, rare\nWhen you drink it, you heal 2d4 hit points.');
  check(act(x.m, /^Moon Draught/) && act(x.m, /^Moon Draught/).amount === '2d4', 'a draught that heals');
}
section('Items: a staff the statblock attacks with, its spells and its charges');
{
  const m = read({ traits: ['Special Equipment. The warden wields a staff of power (accounted for in its statistics). The staff has 12 (3d4 + 5) charges remaining.'],
    actions: ['Staff of Power. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) bludgeoning damage.'],
    items: ['Legendary Actions\nThe warden can take 3 legendary actions.\nStaff of Power (Costs 3 Actions). The warden casts a spell from its staff of power.'] });
  const f = act(m, /^Fireball/), leg = m.actions.filter(a => a.actionSlot === 2);
  check(f && f.ext.resource === 'Staff of Power' && f.ext.resourceCost === 5, 'an attack with the staff does not hide its spells: ' + J(f));
  check(m.ext.resources['Staff of Power'].uses === 12, 'the charges the statblock says are left');
  check(leg.length === 9 && leg.every(a => a.ext.resource === 'Staff of Power' && a.ext.legendaryCost === 3), 'one legendary option per spell, on the same charges: ' + leg.map(a => a.name).join(', '));
}
section('Items: what goes off when opened, what is used up, one kind of save, another damage type');
{
  const give = (t, w) => { const m = bare(), r = Parser.giveWriteUp(m, t, w && { weapon: w }); return { m, r }; };
  let a = act(give('Jar of Mist Wine\nWondrous item, rare\nWhen opened, a cloud of gas fills a 20-foot-radius sphere.\nEach creature in the cloud must succeed on a DC 15 Wisdom saving throw or be incapacitated for 1 minute. The jar is ready for use again the next dawn.').m, /^Jar/);
  check(a && a.saveDC === 15 && a.ext.area && a.ext.area.size === 20 && a.freq === '1/day', 'the cloud, its save and once a day: ' + J(a));
  a = act(give('Salve of Mending\nWondrous item, rare\nThis jar holds 6 doses. As an action, you can apply a dose to regain 2d8 hit points.').m, /^Salve/);
  check(a && a.freq && a.freq.uses === 6, 'six doses, six uses: ' + J(a));
  let x = give('Kick Wand\nWand, rare\nThis wand has 3 charges. When activated, it fires a 30-foot cone of energy. Any creatures in the area must make a DC 15 Dexterity saving throw or take 4d6 force damage. You must also make a DC 12 Strength saving throw or be knocked prone.');
  a = act(x.m, /^Kick/);
  check(a && a.ext.resource === 'Kick Wand' && !a.ext.prone && x.r.notes.some(n => /save its user must make/.test(n)), 'a charge each, and its user\'s own save is no rider: ' + J([a, x.r.notes]));
  x = give('Oaken Band\nRing, rare\nWhile wearing this ring, you gain a +1 bonus to Constitution saving throws.');
  check(x.m.ext.saves.con === bare().ext.saves.con + 1 && x.m.ext.saves.dex === bare().ext.saves.dex, 'one ability\'s saves only');
  x = give('Ox Band\nWondrous item, rare\nYour Strength score is 20 while you wear this band.');
  check(x.r.notes.some(n => /makes its Strength 20/.test(n)) && !x.r.notes.some(n => /nothing that matters|nothing to attack/.test(n)), 'an ability score it sets is named: ' + J(x.r.notes));
  x = give('Quiet Boots\nWondrous item, uncommon\nWhile you wear these boots, you have advantage on Dexterity (Stealth) checks.');
  check(!x.r.notes.some(n => /nothing to attack/.test(n)), 'no note about the stand-in it was read on: ' + J(x.r.notes));
  x = give('Rime Dagger\nWeapon (dagger), rare\nAttacks made with this dagger deal cold damage instead of piercing. If you score a critical hit with this weapon, the target must succeed on a Constitution saving throw (save DC 12) or be paralyzed until the end of its next turn.', 'Dagger');
  check(act(x.m, /^Dagger/).ext.damageType === 'cold' && act(x.m, /^Longsword/).ext.damageType === 'slashing', 'its damage type');
  check(J(x.m.ext.traits[0].if) === J([{ crit: true }, { weapon: 'Dagger' }]) && x.m.ext.traits[0].do[0].condition.save.dc === 12, 'the save on a critical hit: ' + J(x.m.ext.traits));
}
section('Items: given by hand');
{
  const m = bare(), r = Parser.giveWriteUp(m, EMBER, { weapon: 'Longsword' }), s = act(m, /^Longsword/), d = act(m, /^Dagger/);
  check(r.ok && s.toHit === 6 && s.dpr === '1d8 + 3' && s.ext.magicWeapon === true && d.toHit === 5 && d.dpr === '1d4 + 2', 'the bonus goes on the chosen attack only: ' + J([s, d]));
  check(m.ext.traits.length === 1 && J(m.ext.items) === J(['Ember Edge']), 'its fire is a trait, the item is listed');
  const again = Parser.giveWriteUp(m, EMBER);
  check(!again.ok && s.toHit === 6, 'the same item twice is refused');
  const sv = m.ext.saves.dex, sb = m.saveBonus, r2 = Parser.giveWriteUp(m, REEDS);
  check(r2.ok && m.AC === 17 && m.ext.saves.dex === sv + 1 && Math.abs(m.saveBonus - sb - 1) < 0.02 && J(m.ext.resist) === J(['cold']), 'AC, saves and resistance: ' + J([m.AC, m.ext.saves, m.saveBonus]));
  check(act(m, /^Fireball/) && m.ext.resources['Cloak of Reeds'].uses === 3, 'its charges and its spell');
  const plain = bare(), before = J(plain), r3 = Parser.giveWriteUp(plain, 'Everfull Cask\nWondrous item, common\nEach day at dawn, this cask fills itself with fresh water.');
  check(!r3.ok && J(plain) === before, 'an item with nothing for a fight changes nothing');
  check(!Parser.giveWriteUp(plain, 'Ember Edge').ok, 'a name alone is not a write-up');
  const mage = R2.pc('Wizard'), top = l => Math.max(...l.filter(q => q.useSaves && q.toHit < 50).map(q => q.toHit)), dc = top(mage.ext.spellbook.spells);
  const r4 = Parser.giveWriteUp(mage, 'Lens of Focus\nWondrous item, rare\nWhile holding this lens, you gain a +1 bonus to spell attack rolls and to the saving throw DCs of your spells.');
  check(r4.ok && top(mage.ext.spellbook.spells) === dc + 1, 'spell save DC: ' + J(r4.notes));
}
section('Items: a weapon inside a routine of several');
{
  const M = 'Multiattack. The warden makes two longsword attacks and one dagger attack.';
  const m = read({ actions: [M, SWORD, DAGGER], items: [EMBER] }), a = act(m, /^Multiattack/);
  check(J(a.ext.swings) === J([{ n: 2, name: 'Longsword' }, { n: 1, name: 'Dagger' }]), 'its swings say whose they are: ' + J(a.ext));
  check(!act(read({ actions: [M, SWORD, DAGGER] }), /^Multiattack/).ext.swings, '…only when a trait names one');
  const h = Parser.parse(block({ actions: [M, SWORD, DAGGER] })).monsters[0], b0 = act(h, /^Multiattack/).dpr;
  Parser.giveWriteUp(h, EMBER, { weapon: 'Longsword' });
  check(act(h, /^Multiattack/).ext.swings && Math.abs(act(h, /^Multiattack/).dpr - b0 - 2 / 3) < 0.02, 'given by hand, two swings of three get the +1: ' + J(act(h, /^Multiattack/)));
  // every swing hits: the fire comes twice, not three times and not never
  const B = R2.board([[R2.pc('Fighter'), 6, 5]], [[R2.ready(R2.cp(m), 'tw'), 5, 5]]), u = B.f[0], t = B.p[0];
  t.hp = t.maxHp = 400; B.s.tNearSetup && B.s.tNearSetup(); B.s.d20 = () => 15;
  const mu = u.actions.find(q => /^Multiattack/.test(q.name));
  B.s.resolveAttackAction(u, mu, [t], {});
  const hits = B.s.events.filter(e => e.kind === 'attack' && e.hit).map(e => /Ember Edge/.test(e.text));
  check(J(hits) === J([true, true, false]), 'the fire is dealt on the longsword\'s two swings, not the dagger\'s: ' + J(hits));
  const flat = Object.assign({}, mu, { ext: Object.assign({}, mu.ext, { swings: undefined }) });
  check(B.s.expected(u, mu, t) > B.s.expected(u, flat, t), 'and the estimate counts it');
}
section('Items: an armed creature fights');
{
  const m = bare(); [EMBER, REEDS].forEach(t => Parser.giveWriteUp(m, t, { weapon: 'Longsword' }));
  const res = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [R2.ready(m, 'armed')] }] }, { seed: 11, record: false });
  check(!!res, 'a fight with items given by hand is played to its end');
}
}
