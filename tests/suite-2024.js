/* 2024 coverage (docs/ai-v2.md "2024 coverage"): the Player's Handbook species, feats and subclass features a sheet can name. */
'use strict';
const { check, section, part } = require('./harness.js');
const { P9, R2 } = require('./lib-builders.js');

if (part('cover')) {
section('2024 coverage: weapon mastery from the weapon table');
{
  const axes = ['Greataxe | +7 | 1d12+4 slashing', 'Handaxe | +7 | 1d6+4 slashing', 'Javelin | +7 | 1d6+4 piercing | range 30 ft'];
  const b = P9.sheet('Barbarian', [], { level: 5, attacks: axes });
  const get = (c, re) => (P9.act(c, re) || {}).ext || {};
  check(get(b, /^Greataxe/).onHit && get(b, /^Greataxe/).onHit.cleave && get(b, /^Handaxe/).onHit && get(b, /^Handaxe/).onHit.vex, 'a sheet with no feature list: the class takes its best weapons (Cleave, Vex)');
  const named = P9.sheet('Barbarian', ['Weapon Mastery: Greataxe'], { level: 5, attacks: axes });
  check(get(named, /^Greataxe/).onHit.cleave && !get(named, /^Handaxe/).onHit, 'a "Weapon Mastery:" line says which');
  const old = P9.sheet('Barbarian', ['Class Features: Rage, Reckless Attack'], { level: 5, attacks: axes });
  check(!get(old, /^Greataxe/).onHit, 'a feature list without Weapon Mastery (a 2014 sheet) gets none');
  const two = P9.sheet('Rogue', [], { level: 5, attacks: ['Shortsword | +5 | 1d6+3 piercing', 'Dagger | +5 | 1d4+3 piercing'] });
  check(!!get(two, /^Shortsword/).nick || !!get(two, /^Dagger/).nick, 'a Rogue with a Shortsword and a Dagger: Nick puts the second attack in the Attack action');
  const wiz = P9.sheet('Wizard', [], { level: 5, attacks: ['Quarterstaff | +2 | 1d6-1 bludgeoning'] });
  check(!get(wiz, /^Quarterstaff/).onHit, 'no mastery for a class without the feature');
}

section('2024 coverage: species traits');
{
  const how = (c, re) => (P9.feat(c, re) || {}).how;
  const sp = (lines, o) => P9.sheet('Fighter', lines, Object.assign({ level: 5 }, o));
  const orc = sp(['Species Traits: Adrenaline Rush, Relentless Endurance, Darkvision']);
  check(how(orc, /^Adrenaline/) === 'modelled' && orc.ext.bonusMove === 'speed' && P9.act(orc, /^Adrenaline Rush$/).ext.bonusMoveTemp === 3 && orc.ext.senses.dark === 120, 'Orc: Adrenaline Rush is a bonus Dash with PB temporary HP, darkvision 120');
  check(orc.ext.undying && orc.ext.undying.bare && orc.ext.resources['Relentless Endurance'].uses === 1, 'Orc: Relentless Endurance keeps it at 1 HP once');
  const dr = sp(['Species Traits: Draconic Ancestry (Red), Breath Weapon, Damage Resistance, Draconic Flight']);
  const br = P9.act(dr, /^Breath Weapon$/), combo = P9.act(dr, /\+ Breath Weapon$/);
  check(br && br.dpr === '2d10' && br.ext.damageType === 'fire' && br.ext.area.size === 15 && br.freq.uses === 3, 'Dragonborn: a 15-ft fire cone, 2d10 at level 5, PB uses');
  check(combo && combo.ext.seq.length === 2 && combo.ext.seq[1].act === 'Breath Weapon' && dr.ext.resist.indexOf('fire') >= 0, 'Extra Attack: one swing swapped for the breath; fire resistance');
  check(!!P9.act(dr, /^Draconic Flight$/), 'Draconic Flight at level 5');
  const go = sp(["Species Traits: Fire's Burn, Large Form"]);
  check(go.ext.traits.some(t => t.name === "Fire's Burn" && t.when === 'onHit') && go.ext.resources["Fire's Burn"].uses === 3 && P9.act(go, /^Large Form$/), 'Goliath: the named Giant Ancestry boon and Large Form');
  const gn = sp(['Species Traits: Gnomish Cunning']);
  check(gn.ext.saveAdvAbilities.join() === 'int,wis,cha', 'Gnomish Cunning: Advantage on Int, Wis and Cha saves');
  const ti = sp(['Species Traits: Infernal Legacy, Darkvision']), hu = sp(['Species Traits: Resourceful']), aa = sp(['Species Traits: Celestial Revelation (Necrotic Shroud), Healing Hands']);
  check(ti.ext.resist.indexOf('fire') >= 0 && hu.ext.luck === 1, 'Infernal Tiefling resists fire; a Human has Heroic Inspiration');
  check(P9.act(aa, /Necrotic Shroud/) && aa.ext.traits.some(t => t.do[0].extraDamage && t.do[0].extraDamage.type === 'necrotic' && t.once === 'turn'), 'Necrotic Shroud: PB necrotic once a turn');
}

section('2024 coverage: species in a fight');
{
  const foe = () => R2.srd('Ogre');
  const load = c => { c.actions.forEach((a, i) => { a.id = 'p9a' + i; }); c.mode = 'custom'; c.count = 1; return c; };
  const gn = load(P9.sheet('Fighter', ['Species Traits: Gnomish Cunning'], { level: 5 }));
  const { s, p } = R2.board([[gn, 5, 5]], [[foe(), 8, 5]]);
  let n = 0, m = 0; for (let i = 0; i < 400; i++) { if (s.saveRoll(p[0], 13, null, 'wis').success) n++; if (s.saveRoll(p[0], 13, null, 'str').success) m++; }
  check(n > 250, 'the Advantage is rolled: ' + n + ' of 400 Wis saves (plain about 160)');
  const orc = load(P9.sheet('Fighter', ['Species Traits: Adrenaline Rush, Relentless Endurance'], { level: 5 }));
  const b = R2.board([[orc, 5, 5]], [[foe(), 16, 5]]), u = b.p[0];
  b.s.current = u; b.s.turn(u);
  check(u.temp === 3 && b.s.dist(u, b.f[0]) <= 35, 'Adrenaline Rush moves it up to the Ogre and gives 3 temporary HP: ' + u.temp + ', ' + b.s.dist(u, b.f[0]) + ' ft');
  u.temp = 0; u.hp = 5; b.s.damage(b.f[0], u, 20, { type: 'bludgeoning' });
  check(u.hp === 1 && !u.dead, 'Relentless Endurance: dropped to 1 HP, not 0: ' + u.hp);
}
}
