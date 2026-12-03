#!/usr/bin/env node
/* Builds docs/spells-2024.json: the reference list of the 2024 Player's Handbook spells that the spell models are checked
   against (tests/run.js "Spell reference"). Not loaded by index.html.

     node tools/build-spells.js <dir>

   <dir> holds two extracts taken from the sources below on 2026-12-03 (kept in runs/spell-verify/sources/, not committed):
     srd.json     one record per spell of the 5e-database SRD 5.2 file (all fields, with a short excerpt of the text)
     aidedd.json  { list: aidedd.org's 2024 spell table (every PHB spell: level, school, time, range, duration, V/S/M,
                  concentration, ritual), non: fields parsed from the pages of the spells that are not in the SRD }
   Each file is [{ type, text }] as the browser tool saved it, the text being the JSON.

   Sources:
     SRD spells:  https://github.com/5e-bits/5e-database/blob/main/src/2024/en/5e-SRD-Spells.json
                  (System Reference Document 5.2, Wizards of the Coast LLC, CC-BY-4.0)
     The others:  https://www.aidedd.org/spell/<name> (rules facts only; the summaries here are our own words)
   verified: 'srd' (SRD text read) · 'aidedd' (the spell's page read) · 'transcription' (a third-party copy of the book text) · false (only the table row: no rules text found). */
'use strict';
const fs = require('fs');
const path = require('path');

const dir = process.argv[2] || path.join(__dirname, '..', 'runs', 'spell-verify', 'sources');
function load(file) {
  const t = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))[0].text;
  const end = t.indexOf('\n\n(captured');
  let v = JSON.parse((end > 0 ? t.slice(0, end) : t).trim());
  if (typeof v === 'string') v = JSON.parse(v);
  return v;
}
const SRD_URL = 'https://github.com/5e-bits/5e-database/blob/main/src/2024/en/5e-SRD-Spells.json';
const AIDEDD = 'https://www.aidedd.org';

// the PHB name of a spell the SRD files under a generic one
const ALIAS = { 'arcane hand': "bigby's hand", 'arcane sword': "mordenkainen's sword", "arcanist's magic aura": "nystul's magic aura" };
const key = n => {
  const k = String(n).toLowerCase().replace(/’/g, "'").trim();
  return (ALIAS[k] || k).replace(/^(tasha's|tenser's|otiluke's|mordenkainen's|melf's|bigby's|evard's|nystul's|rary's|leomund's|drawmij's|otto's|jallarzi's|yolande's) /, '');
};

// our own short summaries of the spells that are not in the SRD
const OWN = {
  'arcane vigor': 'Roll one or two unspent Hit Dice and regain that many HP plus the spellcasting modifier; they are spent.',
  'armor of agathys': 'Gain 5 temporary HP; a creature that hits you in melee takes 5 cold; ends when the temporary HP are gone.',
  'arms of hadar': '10-ft emanation: Strength save, 2d6 necrotic and no reactions until its next turn; half on a success.',
  'aura of purity': '30-ft aura: poison resistance and advantage on saves against most conditions.',
  'aura of vitality': '30-ft aura: when cast and at the start of each of your turns, one creature in it regains 2d6.',
  'banishing smite': 'After a melee hit: +5d10 force; at 50 HP or fewer, Charisma save or sent to a demiplane while concentration lasts.',
  'beast sense': 'Perceive through a willing beast.',
  'blade ward': 'Attack rolls against you subtract 1d4.',
  'blinding smite': 'After a melee hit: +3d8 radiant and blinded; Constitution save at the end of each of its turns.',
  'circle of power': '30-ft aura: advantage on saves against magic; a half-damage save takes none on a success.',
  'cloud of daggers': '5-ft cube: 4d4 slashing, no save, once per turn on entering or ending a turn there; an action teleports it 30 ft.',
  'compelled duel': 'Wisdom save: disadvantage on attacks against others and cannot move more than 30 ft from you.',
  'conjure barrage': '60-ft cone, creatures you choose: Dexterity save, 5d8 force, half on a success.',
  'conjure volley': '40-ft-radius cylinder, creatures you choose: Dexterity save, 8d8 force, half on a success.',
  'cordon of arrows': 'Up to four planted arrows strike creatures that come within 30 ft: Dexterity save or 2d4 piercing each.',
  'crown of madness': 'Wisdom save (humanoids): charmed; it must first attack a creature you pick; you spend an action each turn to keep it.',
  "crusader's mantle": '30-ft aura: weapon and unarmed hits of you and allies deal +1d4 radiant.',
  'destructive wave': '30-ft emanation, creatures you choose: Constitution save, 5d6 thunder + 5d6 radiant or necrotic and prone; half on a success.',
  'elemental weapon': 'A nonmagical weapon becomes magic: +1 to hit, +1d4 of an element (+2/2d4 at slot 5, +3/3d4 at slot 7).',
  'feign death': 'A willing creature appears dead: blinded, incapacitated, speed 0, resistance to all but psychic.',
  'fount of moonlight': 'Radiant resistance, melee hits +2d6 radiant; reaction after being damaged: Constitution save or blinded.',
  'friends': 'Wisdom save: a humanoid you are not fighting is charmed.',
  'grasping vine': 'Bonus action: melee spell attack from a vine, 4d8 bludgeoning, pull 30 ft and grapple; repeat as a bonus action.',
  'hail of thorns': 'After a ranged weapon hit: Dexterity save for the target and creatures within 5 ft, 1d10 piercing, half on a success.',
  'hunger of hadar': '20-ft-radius sphere of darkness and difficult terrain: 2d6 cold at turn start; Dexterity save or 2d6 acid at turn end.',
  "jallarzi's storm of radiance": '10-ft-radius cylinder: blinded, deafened, no verbal spells; Constitution save, 2d10 radiant + 2d10 thunder.',
  'lightning arrow': 'A ranged weapon attack becomes lightning: 4d8 (half on a miss), then Dexterity save for those within 10 ft, 2d8.',
  'mind sliver': 'Intelligence save or 1d6 psychic and -1d4 on its next saving throw.',
  'nondetection': 'Hide a target from divination.',
  'staggering smite': 'After a melee hit: +4d6 psychic; Wisdom save or stunned until the end of your next turn.',
  'steel wind strike': 'Melee spell attacks on up to five creatures, 6d10 force each; then teleport next to one.',
  'summon aberration': 'Concentration: an Aberrant Spirit that acts right after you.',
  'summon beast': 'Concentration: a Bestial Spirit that acts right after you.',
  'summon celestial': 'Concentration: a Celestial Spirit that acts right after you.',
  'summon construct': 'Concentration: a Construct Spirit that acts right after you.',
  'summon elemental': 'Concentration: an Elemental Spirit that acts right after you.',
  'summon fey': 'Concentration: a Fey Spirit that acts right after you.',
  'summon fiend': 'Concentration: a Fiendish Spirit that acts right after you.',
  'summon undead': 'Concentration: an Undead Spirit that acts right after you.',
  'swift quiver': 'Bonus action when cast and later: two ranged attacks with an arrow or bolt weapon.',
  'synaptic static': '20-ft-radius sphere: Intelligence save, 8d6 psychic (half on a success); -1d6 on attacks and concentration saves.',
  "tasha's bubbling cauldron": 'A cauldron that gives out copies of a common or uncommon potion.',
  'thorn whip': 'Melee spell attack at 30 ft: 1d6 piercing, pull a Large or smaller creature 10 ft.',
  'thunderclap': '5-ft emanation: Constitution save or 1d6 thunder.',
  'thunderous smite': 'After a melee hit: +2d6 thunder; Strength save or pushed 10 ft and prone.',
  'toll the dead': 'Wisdom save or 1d8 necrotic, 1d12 if the target is hurt.',
  'witch bolt': 'Ranged spell attack, 2d12 lightning; later a bonus action deals 1d12 automatically; ends out of range or total cover.',
  'word of radiance': '5-ft emanation, creatures you choose: Constitution save or 1d6 radiant.',
  'wrathful smite': 'After a melee hit: +1d6 necrotic; Wisdom save or frightened, saving at the end of each of its turns.',
  "yolande's regal presence": '10-ft emanation: Wisdom save, 4d6 psychic, prone and pushed 10 ft; half on a success; once per turn.',
};
// the area of effect each text gives ('shape size' in feet; a square is a cube, a cylinder and sphere by radius), read from the same pages
const AREA = {};
('acid splash=sphere 5;alarm=cube 20;antilife shell=emanation 10;antimagic field=emanation 10;aura of life=emanation 30;black tentacles=cube 20;burning hands=cone 15;' +
  'calm emotions=sphere 20;circle of death=sphere 60;cloudkill=sphere 20;color spray=cone 15;cone of cold=cone 60;confusion=sphere 10;conjure celestial=cylinder 10;' +
  'conjure minor elementals=emanation 15;conjure woodland beings=emanation 10;darkness=sphere 15;daylight=sphere 60;delayed blast fireball=sphere 20;entangle=cube 20;faerie fire=cube 20;' +
  'fear=cone 30;fireball=sphere 20;flame strike=cylinder 10;fog cloud=sphere 20;freezing sphere=sphere 60;grease=cube 10;gust of wind=line 60;holy aura=emanation 30;hypnotic pattern=cube 30;' +
  'ice storm=cylinder 20;incendiary cloud=sphere 20;insect plague=sphere 20;lightning bolt=line 100;mass cure wounds=sphere 30;meteor swarm=sphere 40;moonbeam=cylinder 5;' +
  'pass without trace=emanation 30;prismatic spray=cone 60;shatter=sphere 10;silence=sphere 20;sleep=sphere 5;sleet storm=cylinder 20;slow=cube 40;spike growth=sphere 20;' +
  'spirit guardians=emanation 15;stinking cloud=sphere 20;sunbeam=line 60;sunburst=sphere 60;thunderwave=cube 15;vitriolic sphere=sphere 20;web=cube 20;weird=sphere 30;' +
  'arms of hadar=emanation 10;aura of purity=emanation 30;aura of vitality=emanation 30;circle of power=emanation 30;cloud of daggers=cube 5;conjure barrage=cone 60;conjure volley=cylinder 40;' +
  "crusader's mantle=emanation 30;destructive wave=emanation 30;hunger of hadar=sphere 20;storm of radiance=cylinder 10;synaptic static=sphere 20;thunderclap=emanation 5;" +
  'word of radiance=emanation 5;regal presence=emanation 10;call lightning=sphere 5').split(';').forEach(x => { const [k, v] = x.split('='); AREA[k] = v; });

// higher-slot lines the SRD data keeps inside the description instead of in its own field
const UPCAST = {
  'cure wounds': 'The healing increases by 2d8 for each spell slot level above 1.', "dragon's breath": 'The damage increases by 1d6 for each spell slot level above 2.',
  'prayer of healing': 'The healing increases by 1d8 for each spell slot level above 2.', 'ray of sickness': 'The damage increases by 1d8 for each spell slot level above 1.',
  'shatter': 'The damage increases by 1d8 for each spell slot level above 2.', 'thunderwave': 'The damage increases by 1d8 for each spell slot level above 1.',
};

// where the text parser picks up the wrong thing, or nothing
// the three aidedd has no description for: read from a third-party transcription (summaries in our own words)
const TRANSCRIPT = 'https://dnd-notes-7fb.pages.dev/mechanics/cli/spells/';
const FIX = {
  'arcane gate': { summary: 'Two linked Large portals, one in range and one within 10 ft of you, each open on one side; a bonus action turns their facing. Travel only.', verified: 'transcription', source: TRANSCRIPT + 'arcane-gate-xphb' },
  'power word fortify': { summary: 'Up to six creatures you can see within range share 120 Temporary Hit Points, divided among them.', verified: 'transcription', source: TRANSCRIPT + 'power-word-fortify-xphb' },
  'telepathy': { summary: 'A mental link with a willing creature you know well on the same plane for the duration. Nothing in a fight.', verified: 'transcription', source: TRANSCRIPT + 'telepathy-xphb' },
};

const a = load('aidedd.json');
const srd = {}; load('srd.json').forEach(s => { srd[key(s.name)] = s; });
const non = {}; a.non.forEach(s => { non[key(s.name)] = Object.assign({ page: s.name }, s); });
const issues = [];
const dur = d => String(d).replace(/^Concentration,? */i, '').replace(/^C /, '').replace(/^up to /i, '');   // concentration is its own field
const rows = a.list.map(l => {
  const k = key(l.name), s = srd[k], n = non[k], low = l.name.toLowerCase().replace(/’/g, "'");
  if (s && s.level !== l.level) issues.push(`${l.name}: level ${s.level} (SRD) vs ${l.level} (aidedd)`);
  if (s && s.conc !== l.conc) issues.push(`${l.name}: concentration ${s.conc} (SRD) vs ${l.conc} (aidedd)`);
  const clean = v => s && v && !/Component/.test(v) ? v : null;                  // a few SRD records run fields together
  const own = OWN[k] || OWN[low];
  const r = {
    name: l.name, level: l.level, school: l.school,
    time: (s && s.time) || l.time, range: clean(s && s.range) || l.range, components: l.vsm.replace(/,/g, ''),
    duration: dur(clean(s && s.duration) || l.duration), concentration: l.conc, ritual: l.ritual,
    classes: s ? s.classes : n ? n.classes : '',
    attack: s ? s.attack : n ? n.attack : null, save: s ? s.save : n ? n.save : [], damage: s ? s.damage : n ? n.damage : [],
    area: AREA[k] || null, upcast: UPCAST[k] || (s ? s.upcast : n ? n.upcast : null),
    summary: s ? s.summary : own || null,
    verified: s ? 'srd' : n && !n.nodesc ? 'aidedd' : false,
    source: s ? SRD_URL : AIDEDD + l.href,
  };
  if (!s && !n) issues.push(`${l.name}: no text source`);
  if (!r.summary && r.verified) issues.push(`${l.name}: no summary`);
  return Object.assign(r, FIX[low] || {});
});
rows.sort((x, y) => x.level - y.level || x.name.localeCompare(y.name));
const head = {
  title: "2024 Player's Handbook spells: reference list",
  retrieved: '2026-12-03',
  attribution: 'SRD excerpts: This work includes material from the System Reference Document 5.2 by Wizards of the Coast LLC, licensed under CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/legalcode).',
  verified: "'srd' = SRD 5.2 text read; 'aidedd' = the spell's aidedd.org page read; 'transcription' = a third-party transcription of the 2024 book text read; false =no rules text found (table row only)",
};
const out = '{\n' + Object.keys(head).map(k => ` ${JSON.stringify(k)}: ${JSON.stringify(head[k])},`).join('\n') + '\n "spells": [\n' + rows.map(r => '  ' + JSON.stringify(r)).join(',\n') + '\n ]\n}\n';
fs.writeFileSync(path.join(__dirname, '..', 'docs', 'spells-2024.json'), out);
const count = v => rows.filter(r => r.verified === v).length;
console.log(`${rows.length} spells: ${count('srd')} SRD, ${count('aidedd')} aidedd, ${count('transcription')} transcription, ${count(false)} unverified (${rows.filter(r => !r.verified).map(r => r.name).join(', ')})`);
console.log(Object.keys(srd).filter(k => !rows.some(r => key(r.name) === k)).map(k => 'SRD only: ' + k).concat(issues).join('\n'));
