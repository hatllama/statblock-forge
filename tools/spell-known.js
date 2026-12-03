/* Differences between a spell model and docs/spells-2024.json that are kept on purpose: 'spell|field' -> why.
   Read by tools/spell-check.js and tests/run.js. */
'use strict';
const STAND_IN = 'the area is a stand-in on the grid for a shape the engine does not have';
const NO_SAVE = 'the model has no save (saveFull: the damage always lands); the save field only names an ability for the engine';
module.exports = {
  'produce flame|casting time': 'modelled as the hurl (a Magic action); the bonus action that lights it is left out',
  'produce flame|range': 'modelled as the 60-foot hurl, not the Self cast',
  'flaming sphere|area': STAND_IN + ' (creatures within 5 feet of the sphere)',
  'wall of fire|area': STAND_IN + ' (a 60-foot wall as a line)',
  'forcecage|area': STAND_IN + ' (the cage)',
  'fire storm|area': STAND_IN + ' (ten 10-foot cubes as one 30-foot cube)',
  'conjure animals|area': STAND_IN + ' (within 10 feet of the pack)',
  'guardian of faith|area': STAND_IN + ' (within 10 feet of the guardian)',
  'conjure elemental|area': STAND_IN + ' (within 5 feet of the spirit)',
  "mordenkainen's faithful hound|area": STAND_IN + ' (within 5 feet of the hound)',
  'flame strike|upcast': 'each of the two damage types grows by 1d6, 2d6 in all',
  'eyebite|range': 'the spell is Self; its targets are within 60 feet',
  'prismatic spray|dice': 'the random rays are one 10d6 amount',
  'prismatic spray|damage type': 'the random rays pick among these types',
  'plane shift|save': 'only the 2014 text has a hostile use (rules.planeShift "2014")',
  'meteor swarm|range': '1 mile; no map is that big',
  'cloud of daggers|save': NO_SAVE,
  'spike growth|save': NO_SAVE,
  'flame blade|casting time': 'modelled as the attack (a Magic action); evoking it as a bonus action is folded into the first',
  'aura of vitality|casting time': 'the heal each later turn is the bonus action; the casting action is folded into the first',
  'fire shield|dice': 'a 1 temporary HP stand-in carries the retaliation (9, about 2d8)',
  "bigby's hand|casting time": 'the later attacks are the bonus action; the casting action is folded into the first',
  'shillelagh|casting time': 'the model is the weapon attack it makes; the bonus action is left out',
  'wind wall|area': STAND_IN + ' (a wall as a line)',
  'blade barrier|area': STAND_IN + ' (a wall as a line)',
  'wall of thorns|area': STAND_IN + ' (a wall as a line)',
  'wall of ice|area': STAND_IN + ' (a wall as a line)',
  "jallarzi's storm of radiance|upcast": 'each of the two damage types grows by 1d10, 2d10 in all',
  'conjure fey|casting time': 'the later attacks are the bonus action; the casting action is folded into the first',
  "mordenkainen's sword|casting time": 'the later attacks are the bonus action; the casting action is folded into the first',
  'ice knife|upcast': 'only the burst grows; it is written on ext.burst.up',
  'cordon of arrows|area': STAND_IN + ' (creatures within 30 feet of the planted arrows)',
  "dragon's breath|casting time": 'the model is the breath (a Magic action); the bonus action that gives it is folded into the first',
  "dragon's breath|range": 'modelled as the breath on the caster itself, not the touch',
  "dragon's breath|area": STAND_IN + ' (the cone the breath makes; the spell itself has none)',
  'reverse gravity|area': STAND_IN + ' (the 50-foot-radius cylinder as a sphere)',
  'earthquake|area': STAND_IN + ' (the 100-foot-radius circle as a sphere)'
};
