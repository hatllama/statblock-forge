/* The conditions each 2024 spell names, and how its effect ends, set against the spell models. The table was read off the
   full spell texts (SRD 5.2 data and the aidedd.org pages named in docs/spells-2024.json; facts only).
   Line: name|conditions named in the text|flags. Flags: r the save is repeated, d damage ends it (or gives a new save),
   a the target can spend an action to get out. A spell not listed names no condition and has no such ending.
   `node tools/spell-conditions.js` prints the differences; tests/run.js wants a reason for each (WHY below). */
'use strict';
const SC = require('./spell-check.js');

const TABLE = `
animal friendship|Charmed|d
mislead|Invisible|
antipathy/sympathy|Charmed,Frightened|
arcane eye|Invisible|
bigby's hand|Grappled|
astral projection|Unconscious|
awaken|Charmed|d
banishment|Incapacitated|
black tentacles|Restrained|a
blindness/deafness|Blinded,Deafened|r
calm emotions|Charmed,Frightened|d
charm monster|Charmed|d
charm person|Charmed|d
color spray|Blinded|
command|Prone|
compulsion|Charmed|r
confusion||r
conjure elemental|Restrained|r
conjure fey|Frightened|
contagion|Poisoned|
control water||a
dispel evil and good|Charmed,Frightened|
divine word|Blinded,Deafened,Stunned|
dominate beast|Charmed|rd
dominate monster|Charmed|rd
dominate person|Charmed|rd
earthquake|Prone|a
ensnaring strike|Restrained|a
entangle|Restrained|a
eyebite|Frightened,Poisoned,Unconscious|a
faerie fire|Invisible|
fear|Frightened|
flesh to stone|Petrified,Restrained|r
freedom of movement|Grappled,Paralyzed,Restrained|
freezing sphere|Restrained|a
grease|Prone|
greater invisibility|Invisible|
greater restoration|Charmed,Petrified|
haste|Incapacitated|
heal|Blinded,Deafened,Poisoned|
heroes' feast|Frightened,Poisoned|
heroism|Frightened|
hideous laughter|Incapacitated,Prone|r
hold monster|Paralyzed|r
hold person|Paralyzed|r
holy aura|Blinded|
hypnotic pattern|Charmed,Incapacitated|da
invisibility|Invisible|
irresistible dance|Charmed|ra
lesser restoration|Blinded,Deafened,Paralyzed,Poisoned|
mass heal|Blinded,Deafened,Poisoned|
mass suggestion|Charmed|d
synaptic static||r
maze||a
mind spike|Invisible|
phantasmal force||a
phantasmal killer||r
power word heal|Charmed,Frightened,Paralyzed,Poisoned,Prone,Stunned|
power word stun|Stunned|r
prismatic spray|Petrified,Restrained|r
prismatic wall|Blinded,Petrified,Restrained|r
protection from evil and good|Charmed,Frightened|
protection from poison|Poisoned|
ray of enfeeblement||r
ray of sickness|Poisoned|
see invisibility|Invisible|
shining smite|Invisible|
sleep|Incapacitated,Unconscious|rda
sleet storm|Prone|
slow||r
starry wisp|Invisible|
stinking cloud|Poisoned|
storm of vengeance|Deafened|
suggestion|Charmed|d
sunbeam|Blinded|
sunburst|Blinded|r
symbol|Frightened,Incapacitated,Stunned,Unconscious|a
telekinesis|Restrained|
web|Restrained|a
weird|Frightened|r
friends|Charmed|d
compelled duel||d
thunderous smite|Prone|
wrathful smite|Frightened|r
crown of madness|Charmed|r
blinding smite|Blinded|r
feign death|Blinded,Incapacitated,Poisoned|
hunger of hadar|Blinded|
aura of purity|Blinded,Charmed,Deafened,Frightened,Paralyzed,Poisoned,Stunned|
fount of moonlight|Blinded|
grasping vine|Grappled|
staggering smite|Stunned|
banishing smite|Incapacitated|
destructive wave|Prone|
jallarzi's storm of radiance|Blinded,Deafened|
yolande's regal presence|Prone|
`;

const CONDS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];

const listed = () => TABLE.trim().split('\n').map(line => { const [name, conds, flags] = line.split('|'); return { name, conds: conds ? conds.split(',') : [], flags: flags || '' }; });

/* what a model says: every condition it names (in any field), and how it ends */
function ofModel(m) {
  const conds = new Set(); let flags = '';
  const flag = f => { if (flags.indexOf(f) < 0) flags += f; };
  (function walk(v, key) {
    if (v === null || v === undefined) return;
    if (typeof v === 'string') {
      if (/repeat/.test(v) && (key === 'duration' || key === 'until')) flag('r');
      CONDS.forEach(c => { if (new RegExp('\\b' + c + '\\b', 'i').test(v) && !/with Advantage/.test(v)) conds.add(c); });
      return;
    }
    if (typeof v !== 'object') {
      if (!v) return;
      if (key === 'prone') conds.add('Prone');
      if (key === 'endsOnDamage' || key === 'saveOnDamage') flag('d');
      return;
    }
    if (key === 'saveOnDamage') flag('d');
    Object.keys(v).forEach(k => { if (k !== 'immune' && k !== 'types' && k !== 'sm' && k !== 'daySummon') walk(v[k], k); });     // a summoned creature's own conditions are not the spell's
  })(m, '');
  return { conds: [...conds], flags };
}

function check(ctx) {
  const by = SC.index(SC.ref()), want = new Map();
  listed().forEach(l => want.set(SC.lookup(by, l.name).name, l));
  const diffs = [], seen = new Set();
  SC.models(ctx).forEach(({ key, model }) => {
    const r = SC.lookup(by, key);
    if (!r || seen.has(r.name)) return;
    seen.add(r.name);
    const l = want.get(r.name) || { conds: [], flags: '' }, m = ofModel(model), k = r.name.toLowerCase();
    l.conds.filter(c => m.conds.indexOf(c) < 0).forEach(c => diffs.push({ key: k, field: 'no ' + c }));
    m.conds.filter(c => l.conds.indexOf(c) < 0).forEach(c => diffs.push({ key: k, field: 'adds ' + c }));
    [['r', 'repeat save'], ['d', 'ends on damage'], ['a', 'action ends it']].forEach(([f, name]) => {
      if (l.flags.indexOf(f) >= 0 && m.flags.indexOf(f) < 0) diffs.push({ key: k, field: 'no ' + name });
      if (l.flags.indexOf(f) < 0 && m.flags.indexOf(f) >= 0) diffs.push({ key: k, field: 'adds ' + name });
    });
  });
  return diffs;
}

/* differences kept on purpose: 'spell|difference' -> why. WHY is filled from groups: [why, [keys]] */
const WHY = {};
const keys = (spells, fields) => [].concat(...spells.map(s => fields.map(f => s + '|' + f)));
[
  ['Charmed has no rule of its own in the engine; Incapacitated stands for the creature leaving the fight',
    keys(['suggestion', 'mass suggestion', 'dominate person', 'dominate monster', 'dominate beast', 'charm person', 'charm monster', 'animal friendship', 'crown of madness', 'compulsion'], ['no Charmed', 'adds Incapacitated'])],
  ['Charmed has no rule of its own in the engine', ['hypnotic pattern|no Charmed', "otto's irresistible dance|no Charmed"]],
  ['the action to get a creature out is not played', keys(['phantasmal force', 'hypnotic pattern', 'sleep', 'maze', "otto's irresistible dance", 'ensnaring strike', 'earthquake', "otiluke's freezing sphere"], ['no action ends it'])],
  ['the check made as an action to get out is played as a repeated save', keys(['entangle', 'web', "evard's black tentacles"], ['no action ends it', 'adds repeat save']).concat('ensnaring strike|adds repeat save')],
  ['only the thrown globe\'s damage is played, not the freezing of a body of water', ["otiluke's freezing sphere|no Restrained"]],
  ['it only denies the benefit of being Invisible, which is not played', keys(['starry wisp', 'faerie fire', 'see invisibility', 'mind spike', 'shining smite'], ['no Invisible'])],
  ['Deafened has no combat effect', ['blindness/deafness|no Deafened', 'lesser restoration|no Deafened', "jallarzi's storm of radiance|no Deafened"]],
  ['only one of the choices is modelled (Command: Halt; Eyebite: Asleep stands for all three)',
    ['command|no Prone', 'command|adds Incapacitated', 'eyebite|no Frightened', 'eyebite|no Poisoned', 'eyebite|no Unconscious', 'eyebite|adds Incapacitated', 'eyebite|no action ends it']],
  ['played as a change of body (docs/ai-v2.md "Phase 13"); the Incapacitated buff is only the plain export\'s stand-in', ['polymorph|adds Incapacitated']],
  ['losing the turn is played as Incapacitated', ['stinking cloud|adds Incapacitated']],
  ['played by its own d10 (ext.confuse); Incapacitated is only the plain export\'s stand-in', ['confusion|adds Incapacitated']],
  ['the save at the end of each turn stands for the spell\'s end condition', ['stinking cloud|adds repeat save', 'fear|adds repeat save', 'contagion|adds repeat save', 'telekinesis|adds repeat save']],
  ['the creature is removed from the fight, played as Incapacitated', ['plane shift|adds Incapacitated', 'maze|adds Incapacitated', "otiluke's resilient sphere|adds Incapacitated", 'wall of force|adds Incapacitated', 'wall of stone|adds Incapacitated', 'true polymorph|adds Incapacitated']],
  ['Restrained stands in for the dance (same rolls, no movement)', ["otto's irresistible dance|adds Restrained"]],
  ['the random rays are one damage amount; their conditions are not played', keys(['prismatic spray'], ['no Petrified', 'no Restrained', 'no repeat save'])],
  ['turning to stone takes three failed saves; not played', ['flesh to stone|no Petrified']],
  ['the immunity is carried by ext.heroism', ['heroism|no Frightened']],
  ['only the Disadvantage on their attacks is played', keys(['protection from evil and good', 'dispel evil and good'], ['no Charmed', 'no Frightened'])],
  ['only the poison resistance is played', ['protection from poison|no Poisoned']],
  ['only the poison resistance is played; the Advantage against these conditions is not', keys(['aura of purity'], ['no Blinded', 'no Charmed', 'no Deafened', 'no Frightened', 'no Paralyzed', 'no Poisoned', 'no Stunned'])],
  ['the lethargy is carried by ext.haste', ['haste|no Incapacitated']],
  ['modelled as a way out of a hold it can end; Grappled is not among them', ['freedom of movement|no Grappled']],
  ['standing up is not a condition the heal ends', ['power word heal|no Prone']],
  ['the blinding is left out', ['hunger of hadar|no Blinded', 'fount of moonlight|no Blinded', 'holy aura|no Blinded']],
  ['the grapple is left out', ["bigby's hand|no Grappled", 'grasping vine|no Grappled']],
  ['the banishment under 50 Hit Points is left out', ['banishing smite|no Incapacitated']],
  ['suppressing the effect is played as ending it; damage ending it is not', ['calm emotions|no ends on damage']],
  ['the leash and the damage by others that end it are left out', ['compelled duel|no ends on damage']],
  ['the immunities are given by the morning cast (day.js PREFIGHT_SPELLS, docs/ai-v2.md "The last spells")', ["heroes' feast|no Frightened", "heroes' feast|no Poisoned"]]
].forEach(([why, list]) => list.forEach(k => { WHY[k] = why; }));

const unexplained = diffs => diffs.filter(d => !WHY[d.key + '|' + d.field]);
module.exports = { listed, ofModel, check, unexplained, WHY };

if (require.main === module) {
  const diffs = check(require('./load-sources.js').load());
  diffs.forEach(d => console.log(`${WHY[d.key + '|' + d.field] ? 'known ' : 'DIFF  '}${d.key} | ${d.field}`));
  console.log(`${diffs.length} differences (${unexplained(diffs).length} unexplained)`);
}
