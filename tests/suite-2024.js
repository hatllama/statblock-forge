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
}
