/* =====================================================================
   SHEET READER: turns a player character sheet into a War Table party member.
   Reads a D&D Beyond character JSON, a Foundry VTT (dnd5e) actor export, a Roll20 character export, the form fields of a fillable
   PDF sheet (passed in as "Field: value" lines), or plain text pasted from any sheet (a PDF's page text comes through layoutText first). Everything goes
   through one set of facts (name, classes, AC, HP, scores, saves, attacks, spells, slots), and one
   builder turns those into the creature, with spells built by the statblock reader's own spell builder.
   DOM-free: tested under Node (tests/run.js). Needs js/spell-data.js and js/statblock-parser.js first.

   Load order: after js/statblock-parser.js, before js/forge.js. Must stay DOM-free.
   Contents (grep the banner text, in file order):
     - facts from a D&D Beyond character JSON (fromDDB)
     - facts from a Foundry VTT dnd5e actor (fromFoundry)
     - facts from a Roll20 character export (roll20Rows, fromRoll20)
     - facts from text (pasted sheets, PDF form fields) (fromText; plainSheet first takes off web, wiki and forum markup)
     - page layout: PDF text items to rows and "Label: value" pairs (layoutText)
     - class features the War Table has rules for (classFeatures)
     - the creature (build)
   ===================================================================== */
(function (root) {
'use strict';

const ABS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ABN = { str: 'strength', dex: 'dexterity', con: 'constitution', int: 'intelligence', wis: 'wisdom', cha: 'charisma' };
const mod = s => Math.floor((s - 10) / 2);
const pbOf = lvl => 2 + Math.floor((Math.max(1, lvl) - 1) / 4);
const titleCase = s => String(s).toLowerCase().replace(/(^|[\s\/(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/'S\b/g, "'s");
const titleSmall = s => titleCase(s).replace(/ (Of|The|And|In|Or|A) /g, (m, w) => ' ' + w.toLowerCase() + ' ');
const signed = n => (n >= 0 ? '+' : '') + n;

const HIT_DIE = { barbarian: 12, fighter: 10, paladin: 10, ranger: 10, artificer: 8, bard: 8, cleric: 8, druid: 8, monk: 8, rogue: 8, warlock: 8, sorcerer: 6, wizard: 6 };
const CLASSES = {
  barbarian: { saves: ['str', 'con'], cast: 0 }, bard: { saves: ['dex', 'cha'], cast: 1, ab: 'cha' }, cleric: { saves: ['wis', 'cha'], cast: 1, ab: 'wis' },
  druid: { saves: ['int', 'wis'], cast: 1, ab: 'wis' }, fighter: { saves: ['str', 'con'], cast: 0 }, monk: { saves: ['str', 'dex'], cast: 0 },
  paladin: { saves: ['wis', 'cha'], cast: 0.5, ab: 'cha' }, ranger: { saves: ['str', 'dex'], cast: 0.5, ab: 'wis' }, rogue: { saves: ['dex', 'int'], cast: 0 },
  sorcerer: { saves: ['con', 'cha'], cast: 1, ab: 'cha' }, warlock: { saves: ['wis', 'cha'], cast: 'pact', ab: 'cha' }, wizard: { saves: ['int', 'wis'], cast: 1, ab: 'int' },
  artificer: { saves: ['con', 'int'], cast: 0.5, ab: 'int', roundUp: true },
};
const THIRD = /eldritch knight|arcane trickster/i;
// spell slots by caster level (the multiclass table)
const SLOTS = [[], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]];
// Eldritch Knight and Arcane Trickster (single class), by class level
const THIRD_SLOTS = [[], [], [], [2], [3], [3], [3], [4, 2], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 1]];
const PACT = l => ({ n: l >= 17 ? 4 : l >= 11 ? 3 : l >= 2 ? 2 : 1, lvl: Math.min(5, Math.ceil(l / 2)) });

// weapons: [dice, damage type, range (melee reach or ranged normal range), finesse/ranged]
const WEAPONS = {
  club: ['1d4', 'bludgeoning', 5], dagger: ['1d4', 'piercing', 5, 'f'], greatclub: ['1d8', 'bludgeoning', 5], handaxe: ['1d6', 'slashing', 5], javelin: ['1d6', 'piercing', 5],
  'light hammer': ['1d4', 'bludgeoning', 5], mace: ['1d6', 'bludgeoning', 5], quarterstaff: ['1d6', 'bludgeoning', 5], sickle: ['1d4', 'slashing', 5], spear: ['1d6', 'piercing', 5],
  'light crossbow': ['1d8', 'piercing', 80, 'r'], dart: ['1d4', 'piercing', 20, 'r'], shortbow: ['1d6', 'piercing', 80, 'r'], sling: ['1d4', 'bludgeoning', 30, 'r'],
  battleaxe: ['1d8', 'slashing', 5], flail: ['1d8', 'bludgeoning', 5], glaive: ['1d10', 'slashing', 10], greataxe: ['1d12', 'slashing', 5], greatsword: ['2d6', 'slashing', 5],
  halberd: ['1d10', 'slashing', 10], lance: ['1d10', 'piercing', 10], longsword: ['1d8', 'slashing', 5], maul: ['2d6', 'bludgeoning', 5], morningstar: ['1d8', 'piercing', 5],
  pike: ['1d10', 'piercing', 10], rapier: ['1d8', 'piercing', 5, 'f'], scimitar: ['1d6', 'slashing', 5, 'f'], shortsword: ['1d6', 'piercing', 5, 'f'], trident: ['1d8', 'piercing', 5],
  'war pick': ['1d8', 'piercing', 5], warhammer: ['1d8', 'bludgeoning', 5], whip: ['1d4', 'slashing', 10, 'f'], blowgun: ['1', 'piercing', 25, 'r'],
  'hand crossbow': ['1d6', 'piercing', 30, 'r'], 'heavy crossbow': ['1d10', 'piercing', 100, 'r'], longbow: ['1d8', 'piercing', 150, 'r'], musket: ['1d12', 'piercing', 40, 'r'], pistol: ['1d10', 'piercing', 30, 'r'],
  'unarmed strike': ['1', 'bludgeoning', 5],
};
// the long range of the weapons that are thrown or fire ammunition (2024 PHB weapon table: Thrown or Ammunition "Range normal/long"), past which an attack
// has Disadvantage (docs/ai-v2.md "Long range and the next turn's attack"); a sheet that prints "X/Y" is read as it says
const LONG_RANGE = { dagger: [20, 60], handaxe: [20, 60], javelin: [30, 120], 'light hammer': [20, 60], spear: [20, 60], trident: [20, 60], dart: [20, 60],
  'light crossbow': [80, 320], shortbow: [80, 320], sling: [30, 120], blowgun: [25, 100], 'hand crossbow': [30, 120], 'heavy crossbow': [100, 400],
  longbow: [150, 600], musket: [40, 120], pistol: [30, 90] };
/* the long range of an attack a ({ name, range, long }) used at range: the sheet's own, else the weapon table's (scaled to a normal range the sheet changed); 0 for none */
function longOf(a) {
  if (!(a.range > 10)) return 0;
  if (a.long > a.range) return a.long;
  const w = weaponOf(a.name), L = w && LONG_RANGE[w.key];
  return L ? Math.round(a.range * L[1] / L[0]) : 0;
}
// spells the spell data has no entry for but a party member often relies on (built the way tools/build-party.js builds them)
const CUSTOM = {
  'divine smite': { level: 1, actionSlot: 1, targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack made', damage: '2d8' }, ext: { range: 0, smite: true } },   // v2: a rider on a hit (ext.smite)
  'mage armor': { level: 1, actionSlot: 0, targets: 1, type: 'buff', target: 'ally', buff: { duration: 'entire encounter' }, ext: { range: 5, prefight: 'mageArmor', wtOnly: true } },
  'death ward': { level: 4, actionSlot: 0, targets: 1, type: 'buff', target: 'ally', buff: { duration: 'entire encounter' }, ext: { range: 5, prefight: 'deathWard', wtOnly: true } },
  'silvery barbs': { level: 1, actionSlot: 4, targets: 1, type: 'debuff', target: 'enemy with highest DPR', saveDC: 99, buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' }, ext: { range: 60 } },
  // a reaction like Silvery Barbs: it sits in the reaction slot (never a turn option). No fight rule fires it yet (docs/ai-roadmap.md); War Table only, so exports leave it out
  'counterspell': { level: 3, actionSlot: 4, targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 60, counterspell: true, wtOnly: true } },
  "tasha's caustic brew": { level: 1, upcast: '4d4', concentration: true, actionSlot: 0, targets: 2, type: 'atk', dpr: '4d4', toHit: 0, useSaves: true, target: 'enemy with most HP', ext: { range: 30, area: { shape: 'line', size: 30 }, saveAbility: 'dex', dot: { dice: '2d4', upcast: '2d4' }, damageType: 'acid' } },
  // a melee weapon attack with fire on top; the numbers come from the sheet's best melee weapon (see build)
  'green-flame blade': { level: 0, actionSlot: 0, targets: 1, type: 'atk', dpr: '0', toHit: 0, target: 'enemy with least HP', ext: { range: 5, onHit: { splash: { dmg: '0', range: 5, type: 'fire' } }, damageType: 'piercing' } },
  // Phase 12: cantrips on a weapon attack (numbers from the sheet's best melee weapon, see weaponCantrip). Booming Blade's damage on moving is left out
  'booming blade': { level: 0, actionSlot: 0, targets: 1, type: 'atk', dpr: '0', toHit: 0, target: 'enemy with least HP', ext: { range: 5, damageType: 'piercing' } },
  'true strike': { level: 0, actionSlot: 0, targets: 1, type: 'atk', dpr: '0', toHit: 0, target: 'enemy with least HP', ext: { range: 5, damageType: 'radiant', magical: true } },
  'shillelagh': { level: 0, actionSlot: 0, targets: 1, type: 'atk', dpr: '0', toHit: 0, target: 'enemy with least HP', ext: { range: 5, damageType: 'force', magical: true } },          // the staff swung with it (the bonus action to cast it is left out)
  'mind spike': { level: 2, upcast: '1d8', concentration: true, actionSlot: 0, targets: 1, type: 'atk', dpr: '3d8', toHit: 0, useSaves: true, halfOnSave: true, target: 'enemy with highest DPR', ext: { range: 120, saveAbility: 'wis', damageType: 'psychic' } },
  'aid': { level: 2, actionSlot: 0, targets: 3, type: 'heal', amount: '5', upcast: '5', target: 'ally with the least HP', ext: { range: 30, aid: true } },
  // never a turn option: AI v2 keeps a slot when an ally dies and casts it when the fight ends (docs/ai-v2.md); War Table only
  'revivify': { level: 3, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, revivify: true, wtOnly: true } },
  // an hour to cast: never a turn option; cast at a rest on the party's dead (day.js restRaises, docs/ai-v2.md "Phase 14"); War Table only
  'raise dead': { level: 5, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, raise: { hp: 'one', pen: 4 }, wtOnly: true } },
  'reincarnate': { level: 5, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, raise: { hp: 'one', pen: 0 }, wtOnly: true } },
  'resurrection': { level: 7, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, raise: { hp: 'all', pen: 4 }, wtOnly: true } },
  'true resurrection': { level: 9, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, raise: { hp: 'all', pen: 0 }, wtOnly: true } },
};
/* a spell name as sheets write it: "Misty Step High Elf Lineage", "Misty Step (high el…", "Mage Armour". The longest known name the text starts
   with is the spell and the rest is its source label; a name cut short with "…" matches the one known name it begins. Returns { key, source } or null. */
// every spell name it knows, with or without a model: one with no fight effect cut short ("Detect Magic (hig…") is still that spell
// (made once for the spell data loaded: canonSpell runs for every word of a sheet; also the names without their wizard, "Hideous Laughter")
let spellKeyCache = null;
const spellKeyInfo = () => {
  const sd = root.SpellData || {}, nc = root.SpellNoCombat || [], un = root.SpellUnmodelled || {}, c = spellKeyCache;
  if (c && c.sd === sd && c.nc === nc && c.un === un && c.n === Object.keys(sd).length + Object.keys(CUSTOM).length) return c;
  const keys = Object.keys(sd).concat(Object.keys(CUSTOM), nc, Object.keys(un)), has = {};
  keys.forEach(k => { has[k] = true; });
  const bare = keys.map(k => ({ k, b: k.replace(/^[a-z]+'s (?=\S+ \S)/, '') })).filter(x => x.b !== x.k);
  const byHead = {};      // the names by their first two letters: a name the text starts with shares them
  keys.forEach(k => { const h = k.slice(0, 2); (byHead[h] = byHead[h] || []).push(k); });
  return (spellKeyCache = { sd, nc, un, n: Object.keys(sd).length + Object.keys(CUSTOM).length, keys, has, bare, byHead });
};
const spellKeys = () => spellKeyInfo().keys;
const SPELL_ALIAS = { 'mage armour': 'mage armor', firebolt: 'fire bolt' };
function canonSpell(raw) {
  let s = String(raw).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const cut = /(?:…|\.{3})\s*$/.test(s);
  s = s.replace(/(?:…|\.{3})\s*$/, '').trim();
  if (!s) return null;
  const SD = root.SpellData || {}, info = spellKeyInfo(), keys = info.keys;
  if (SD[s] || CUSTOM[s] || info.has[s] === true) return { key: s, source: '' };
  let best = '', rest = '';
  const aliased = Object.keys(SPELL_ALIAS).find(a => s === a || s.indexOf(a + ' ') === 0 || s.indexOf(a + ' (') === 0);
  const t = aliased ? SPELL_ALIAS[aliased] + s.slice(aliased.length) : s;
  (Object.prototype.hasOwnProperty.call(info.byHead, t.slice(0, 2)) ? info.byHead[t.slice(0, 2)] : []).forEach(k => { if (k.length > best.length && (t === k || (t.indexOf(k) === 0 && !/[a-z']/.test(t.charAt(k.length))))) best = k; });
  if (best) { rest = t.slice(best.length).replace(/^[\s(\-–:,]+|[\s)]+$/g, '').trim(); return { key: best, source: cut ? '' : rest }; }
  if (cut) { const m = keys.filter(k => k.indexOf(t) === 0); if (m.length === 1) return { key: m[0], source: '' }; }
  // a name without its wizard ("Hideous Laughter", "Faithful Hound", "Secret Chest"): the known name of two words or more after "X's "
  info.bare.forEach(({ k, b }) => { if (b.length > best.length && (t === b || (t.indexOf(b) === 0 && !/[a-z']/.test(t.charAt(b.length))))) { best = b; rest = k; } });
  if (best) return { key: rest, source: cut ? '' : t.slice(best.length).replace(/^[\s(\-–:,]+|[\s)]+$/g, '').trim() };
  return null;
}
// healing potions (SRD 5.2 / DMG): a bonus action, drunk or fed to a creature within 5 ft (a downed one included)
const POTIONS = { basic: ['Potion of Healing', '2d4 + 2'], greater: ['Potion of Greater Healing', '4d4 + 4'], superior: ['Potion of Superior Healing', '8d4 + 8'], supreme: ['Potion of Supreme Healing', '10d4 + 20'] };
const potionTier = n => /\bpotions?\b.*\bhealing\b|\bhealing\b.*\bpotions?\b/i.test(n) ? (/supreme/i.test(n) ? 'supreme' : /superior/i.test(n) ? 'superior' : /greater/i.test(n) ? 'greater' : 'basic') : null;
const weaponOf = name => { const n = String(name).toLowerCase(); let best = null; for (const k in WEAPONS) if (n.indexOf(k) >= 0 && (!best || k.length > best.length)) best = k; return best ? { key: best, w: WEAPONS[best] } : null; };
const DTYPES = /\b(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\b/i;

/* ---------- senses a sheet states outside its feature list: { dark, blind, tremor, truth } in feet (docs/ai-v2.md "Phase 10") ---------- */
const SENSE_KEY = { darkvision: 'dark', blindsight: 'blind', tremorsense: 'tremor', truesight: 'truth' };
function sensesFrom(get) {
  const out = {};
  Object.keys(SENSE_KEY).forEach(n => { const ft = +get(n) || 0; if (ft > 0) out[SENSE_KEY[n]] = ft; });
  return out;
}
// a line that is nothing but a senses list: "DARKVISION 60 ft", "Passive: DARKVISION 60 ft", "Senses: Darkvision 60 ft., passive Perception 14".
// Running text ("you have darkvision with a range of 60 feet", a spell, a beast's statblock) is not one.
function textSenses(lines) {
  const out = {};
  const item = /^(?:superior )?(darkvision|blindsight|tremorsense|truesight)\s*[:=]?\s*(\d{1,3})(?:\s*(?:ft\.?|feet))?$/i;
  lines.forEach(l => {
    const parts = l.replace(/^(?:(?:additional |special )?senses|passive|vision)\s*[:=]\s*/i, '').split(/[,;|◆•]/).map(x => x.trim().replace(/\.$/, '')).filter(Boolean);
    if (!parts.every(x => item.test(x) || /^passive perception\s*[:=]?\s*\d+$/i.test(x))) return;
    parts.forEach(x => { const m = x.match(item); if (m) { const k = SENSE_KEY[m[1].toLowerCase()]; out[k] = Math.max(out[k] || 0, +m[2]); } });
  });
  return out;
}

/* ---------- facts from a D&D Beyond character JSON ---------- */
function fromDDB(d) {
  const notes = [];
  const mods = [].concat(...Object.values(d.modifiers || {}).map(x => x || []));
  const bonus = sub => mods.filter(m => m.type === 'bonus' && m.subType === sub).reduce((t, m) => t + (m.value || m.fixedValue || 0), 0);
  const setTo = sub => mods.filter(m => m.type === 'set' && m.subType === sub).reduce((t, m) => Math.max(t, m.value || 0), 0);
  const scores = ABS.map((k, i) => {
    const ov = (d.overrideStats || []).find(s => s.id === i + 1);
    if (ov && ov.value) return ov.value;
    const base = ((d.stats || []).find(s => s.id === i + 1) || {}).value || 10;
    const b = ((d.bonusStats || []).find(s => s.id === i + 1) || {}).value || 0;
    return Math.max(base + b + bonus(ABN[k] + '-score'), setTo(ABN[k] + '-score'));
  });
  const classes = (d.classes || []).map(c => ({ name: (c.definition && c.definition.name || '').toLowerCase(), level: c.level || 1, sub: c.subclassDefinition && c.subclassDefinition.name || '' }));
  const level = classes.reduce((t, c) => t + c.level, 0) || 1;
  const conM = mod(scores[2]);
  const hp = d.overrideHitPoints || ((d.baseHitPoints || 0) + (d.bonusHitPoints || 0) + conM * level + bonus('hit-points-per-level') * level + bonus('hit-points'));
  const inv = d.inventory || [];
  const eq = inv.filter(it => it.equipped && it.definition);
  const magic = it => ((it.definition.grantedModifiers || []).filter(m => m.type === 'bonus' && m.subType === 'magic').reduce((t, m) => t + (m.value || 0), 0));
  // AC: worn armor (or unarmored defense), a shield, and anything else that adds to it
  const armor = eq.find(it => it.definition.armorTypeId >= 1 && it.definition.armorTypeId <= 3);
  const shield = eq.find(it => it.definition.armorTypeId === 4);
  const dexM = mod(scores[1]);
  let ac;
  if (armor) { const t = armor.definition.armorTypeId; ac = armor.definition.armorClass + (t === 1 ? dexM : t === 2 ? Math.min(2, dexM) : 0) + magic(armor); }
  else if (classes.some(c => c.name === 'barbarian')) ac = 10 + dexM + conM;
  else if (classes.some(c => c.name === 'monk') && !shield) ac = 10 + dexM + mod(scores[4]);
  else ac = 10 + dexM;
  if (shield) ac += (shield.definition.armorClass || 2) + magic(shield);
  ac += bonus('armor-class') + (armor ? bonus('armored-armor-class') : bonus('unarmored-armor-class'));
  if (d.characterValues) { const ov = d.characterValues.find(v => v.typeId === 1 && v.value); if (ov) ac = ov.value; }
  const ws = (d.race && d.race.weightSpeeds && d.race.weightSpeeds.normal) || {};
  const speed = (ws.walk || 30) + bonus('speed') + bonus('speed-walking') + (armor ? 0 : bonus('unarmored-movement'));
  const pbInit = mods.some(m => m.type === 'bonus' && m.subType === 'initiative' && !m.value && !m.fixedValue) ? pbOf((d.classes || []).reduce((t, c) => t + (c.level || 0), 0)) : 0;
  const init = dexM + pbInit + mods.filter(m => m.type === 'bonus' && m.subType === 'initiative' && (m.value || m.fixedValue)).reduce((t, m) => t + (m.value || m.fixedValue), 0);
  const traits = [].concat(...Object.values(d.actions || {}).map(l => Array.isArray(l) ? l.map(a => a.name) : [])).concat((d.feats || []).map(f => f.definition && f.definition.name)).filter(Boolean);
  const fly = ws.fly || setTo('fly') || setTo('innate-speed-flying');
  const saveProf = ABS.filter(k => mods.some(m => m.type === 'proficiency' && m.subType === ABN[k] + '-saving-throws'));
  const pb = pbOf(level);
  const attacks = [];
  eq.filter(it => it.definition.filterType === 'Weapon' || (it.definition.damage && it.definition.attackType)).forEach(it => {
    const df = it.definition, props = (df.properties || []).map(p => p.name.toLowerCase());
    const ranged = df.attackType === 2 && !props.includes('thrown');
    const fin = props.includes('finesse');
    const am = ranged ? dexM : fin ? Math.max(dexM, mod(scores[0])) : mod(scores[0]);
    const mb = magic(it);
    const dice = (df.damage && df.damage.diceString) || '1';
    attacks.push({ name: titleCase(it.definition.name), toHit: am + pb + mb, dmg: `${dice}${am + mb ? ` ${am + mb < 0 ? '-' : '+'} ${Math.abs(am + mb)}` : ''}`,
      type: (df.damageType || '').toLowerCase(), range: ranged || (props.includes('thrown') && df.range) ? (df.range || 80) : props.includes('reach') ? 10 : 5, magic: !!(mb || df.magic) || undefined,
      long: +df.longRange || 0 });
  });
  const spells = [];
  const addSp = s => { const def = s && s.definition; if (!def) return; if (def.level === 0 || s.prepared || s.alwaysPrepared || s.countsAsKnownSpell || s.usesSpellSlot === false || s.limitedUse) spells.push(def.name); };
  (d.classSpells || []).forEach(cs => (cs.spells || []).forEach(addSp));
  Object.values(d.spells || {}).forEach(list => (list || []).forEach(addSp));
  const resist = mods.filter(m => m.type === 'resistance').map(m => m.subType).filter(t => DTYPES.test(t || ''));
  const skills = ['athletics', 'acrobatics'].filter(k => mods.some(m => (m.type === 'proficiency' || m.type === 'expertise') && m.subType === k));
  const race = (d.race && (d.race.fullName || d.race.baseName)) || '';
  const size = d.race && d.race.sizeId === 2 ? 'Small' : /\b(goblin|halfling|gnome|kobold|fairy)\b/i.test(race) ? 'Small' : '';
  // senses are modifiers: a species gives "set-base" darkvision, some features raise it ("sense", "set") or add to it ("bonus")
  const senses = sensesFrom(n => {
    const of = types => mods.filter(m => m.subType === n && types.includes(m.type)).map(m => m.value || m.fixedValue || 0);
    return Math.max(0, ...of(['set-base', 'set', 'sense'])) + of(['bonus']).reduce((t, v) => t + v, 0);
  });
  return { senses, name: d.name, classes, scores, hp, ac, unarmored: !armor, dexM, speed, fly, init, saveProf, skills, size, attacks, spells, resist, traits, notes, src: 'D&D Beyond',
    potions: inv.filter(it => it.definition && potionTier(it.definition.name)).map(it => ({ name: it.definition.name, qty: it.quantity || 1 })),
    // magic items: D&D Beyond's AC already holds an equipped item's bonus (its modifiers); saves and the spell DC it leaves to the reader
    items: inv.filter(it => it.definition && it.definition.name).map(it => ({ name: it.definition.name, qty: it.quantity || 1, equipped: !!it.equipped, attuned: it.definition.canAttune ? !!it.isAttuned : undefined })),
    shield: !!shield, counted: { ac: true } };
}

/* ---------- facts from a Foundry VTT dnd5e actor ---------- */
function fromFoundry(a) {
  const notes = [], sys = a.system || a.data || {};
  const ab = sys.abilities || {};
  const scores = ABS.map(k => (ab[k] && ab[k].value) || 10);
  const items = a.items || [];
  const classes = items.filter(i => i.type === 'class').map(c => {
    const sub = items.find(i => i.type === 'subclass' && (i.system || {}).classIdentifier === ((c.system || {}).identifier || c.name.toLowerCase()));
    return { name: c.name.toLowerCase(), level: (c.system || {}).levels || 1, sub: sub ? sub.name : '' };
  });
  const level = classes.reduce((t, c) => t + c.level, 0) || (sys.details && sys.details.level) || 1;
  const pb = pbOf(level);
  const at = sys.attributes || {};
  const hp = (at.hp && (at.hp.max || at.hp.value)) || 0;
  const eq = items.filter(i => i.type === 'equipment' && (i.system || {}).equipped);
  const typ = i => ((i.system.type && i.system.type.value) || (i.system.armor && i.system.armor.type) || '').toLowerCase();
  const armor = eq.find(i => /light|medium|heavy/.test(typ(i)));
  const shield = eq.find(i => typ(i) === 'shield');
  const dexM = mod(scores[1]), conM = mod(scores[2]);
  let ac = at.ac && at.ac.calc === 'flat' ? at.ac.flat : null;
  if (!ac) {
    const av = i => (i.system.armor && (i.system.armor.value || 0)) + ((i.system.armor && i.system.armor.magicalBonus) || 0);
    if (armor) { const t = typ(armor); ac = av(armor) + (t === 'light' ? dexM : t === 'medium' ? Math.min(2, dexM) : 0); }
    else if (at.ac && at.ac.calc === 'unarmoredBarb') ac = 10 + dexM + conM;
    else if (at.ac && at.ac.calc === 'unarmoredMonk') ac = 10 + dexM + mod(scores[4]);
    else if (at.ac && at.ac.calc === 'mage') ac = 13 + dexM;
    else if (at.ac && at.ac.calc === 'draconic') ac = 13 + dexM;
    else ac = 10 + dexM;
    if (shield) ac += av(shield) || 2;
    if (at.ac && +at.ac.bonus) ac += +at.ac.bonus;
  }
  const mv = at.movement || {};
  const saveProf = ABS.filter(k => ab[k] && ab[k].proficient);
  const attacks = [];
  items.filter(i => i.type === 'weapon' && (i.system || {}).equipped !== false).forEach(w => {
    const s = w.system || {}, props = Array.isArray(s.properties) ? s.properties : Object.keys(s.properties || {}).filter(k => s.properties[k]);
    const ranged = /R$|^(simple|martial)?r/i.test((s.type && s.type.value) || s.weaponType || '') && !/M$/.test((s.type && s.type.value) || '') || (s.actionType === 'rwak' && !props.includes('thr'));
    const am = ranged ? dexM : props.includes('fin') ? Math.max(dexM, mod(scores[0])) : mod(scores[0]);
    const mb = +(s.magicalBonus || 0) || 0;
    let dice = '1', type = '';
    if (s.damage && s.damage.base && s.damage.base.denomination) { dice = `${s.damage.base.number || 1}d${s.damage.base.denomination}`; type = (s.damage.base.types || [])[0] || ''; }
    else if (s.damage && s.damage.parts && s.damage.parts[0]) { dice = String(s.damage.parts[0][0]).replace(/\s*\+\s*@mod/, '').trim() || '1'; type = s.damage.parts[0][1] || ''; }
    const fb = weaponOf(w.name);
    // a bonus to hit typed on the item itself (a homebrew +3 weapon), its damage bonus being in the dice text
    const ab0 = String((s.attack && s.attack.bonus) || s.attackBonus || '').trim(), hb = /^[+-]?\s*\d{1,2}$/.test(ab0) && !(s.attack && s.attack.flat) ? +ab0.replace(/\s+/g, '') : 0;
    attacks.push({ name: w.name, toHit: am + pb + mb + hb, dmg: `${dice}${am + mb ? ` ${am + mb < 0 ? '-' : '+'} ${Math.abs(am + mb)}` : ''}`, type: type || (fb ? fb.w[1] : ''),
      range: ranged ? ((s.range && s.range.value) || (fb ? fb.w[2] : 80)) : props.includes('rch') ? 10 : 5, magic: !!(mb || props.includes('mgc')) || undefined,
      long: ranged && s.range ? +s.range.long || 0 : 0 });
  });
  const spells = items.filter(i => i.type === 'spell').filter(i => {
    const s = i.system || {}, p = s.preparation || {};
    return s.level === 0 || p.prepared || (p.mode && p.mode !== 'prepared') || s.prepared === 1 || s.prepared === 2 || (s.method && s.method !== 'spell');
  }).map(i => i.name);
  const resist = ((sys.traits && sys.traits.dr && sys.traits.dr.value) || []);
  // magic items: dnd5e keeps an item's bonus in its active effects, not in the AC fields read above (only a flat AC holds it)
  const gear = items.filter(i => ['equipment', 'consumable', 'weapon', 'loot', 'tool', 'trinket'].includes(i.type)).map(i => {
    const s = i.system || {}, at0 = s.attunement;
    const attuned = s.attuned === true || at0 === 2 || at0 === 'attuned' ? true : (at0 === 1 || at0 === 'required') ? false : undefined;
    return { name: i.name, qty: s.quantity || 1, equipped: s.equipped === undefined ? undefined : !!s.equipped, attuned };
  });
  const sn = at.senses || {}, senses = sensesFrom(n => (sn.ranges || {})[n] || sn[n]);
  return { senses, name: a.name, classes, scores, noScore: ABS.filter(k => !(ab[k] && ab[k].value)), hp, ac, unarmored: !armor, dexM, speed: mv.walk || 30, fly: mv.fly || 0, saveProf, attacks, spells, resist: Array.isArray(resist) ? resist : [], feats: items.filter(i => i.type === 'feat').map(i => i.name), notes, src: 'Foundry VTT',
    items: gear, shield: !!shield, counted: { ac: !!(at.ac && at.ac.calc === 'flat') } };
}

/* ---------- facts from a Roll20 character export (docs/ai-v2.md "Fanmade character sheets") ----------
   The browser extensions that save a Roll20 character write its attributes as { name, current, max } rows, under character.attribs, attribs or
   attribs.models. The 2014 "D&D 5E by Roll20" sheet's attribute names are read; a repeating row is "repeating_<section>_<row id>_<field>". */
function roll20Rows(o) {
  const src = o && ((o.character || o.char || {}).attribs || o.attribs), list = src && (Array.isArray(src) ? src : src.models);
  if (!Array.isArray(list)) return null;
  const rows = list.map(x => x && x.attributes || x).filter(x => x && typeof x.name === 'string');
  return rows.some(x => /^(?:strength|strength_base|class|base_level)$/.test(x.name)) ? rows : null;
}
function fromRoll20(o, rows) {
  const notes = [], at = {}, rep = {};
  rows.forEach(x => {
    const m = x.name.match(/^repeating_([a-z0-9-]+)_(-.{19}|[^_]+)_(.+)$/i);
    if (m) { const s = rep[m[1]] = rep[m[1]] || {}; (s[m[2]] = s[m[2]] || {})[m[3]] = x.current; } else at[x.name] = { v: x.current, max: x.max };
  });
  const str = k => at[k] && at[k].v !== undefined && at[k].v !== null ? String(at[k].v).trim() : '';
  const int = k => { const m = str(k).match(/^[+-]?\d+/); return m ? +m[0] : null; };
  const list = s => Object.keys(rep[s] || {}).map(k => rep[s][k]);
  const scores = ABS.map(k => int(ABN[k]) || int(ABN[k] + '_base') || 10);
  const classes = [];
  const total = int('level') || 1;
  let rest = total;
  [1, 2, 3].forEach(i => {
    const n = str(`multiclass${i}`), lv = int(`multiclass${i}_lvl`) || 1;
    if (n && !/^0?$/.test(str(`multiclass${i}_flag`))) { classes.push({ name: n.toLowerCase(), level: lv, sub: str(`multiclass${i}_subclass`) }); rest -= lv; }
  });
  const main = str('cust_classname') && str('custom_class') === '1' ? str('cust_classname') : str('class');
  if (main) classes.unshift({ name: main.toLowerCase(), level: int('base_level') || Math.max(1, rest), sub: str('subclass') });
  const saveVals = {}, saveProf = [];
  ABS.forEach(k => { const b = int(ABN[k] + '_save_bonus'); if (b !== null) saveVals[k] = b; if (/pb/.test(str(ABN[k] + '_save_prof'))) saveProf.push(k); });
  const spells = [];
  Object.keys(rep).filter(s => /^spell-/.test(s)).forEach(s => list(s).forEach(x => { const n = String(x.spellname || '').replace(/^\s*[\[(](?:r|c|rit|ritual)[\])]\s*/i, '').trim(); if (n && !spells.includes(n)) spells.push(n); }));
  const attacks = [], names = {};
  list('attack').forEach(x => {
    const nm = String(x.atkname || '').trim(), hit = String(x.atkbonus || '').match(/[+-]?\d+/), dm = String(x.atkdmgtype || '').match(/(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*([A-Za-z]*)/);
    if (!nm || x.spellid || x.spelllevel || !hit || !dm || names[nm.toLowerCase()]) return;
    names[nm.toLowerCase()] = true;
    const fb = weaponOf(nm), type = (String(x.dmgtype || dm[2]).match(DTYPES) || [])[1] || (fb ? fb.w[1] : ''), rg = String(x.atkrange || '').match(/(\d+)(?:\s*\/\s*(\d+))?/);
    const range = fb ? fb.w[2] : rg ? +rg[1] : 5;          // a melee weapon's printed range is the range it is thrown at
    const a = { name: nm, toHit: +hit[0], dmg: dm[1].replace(/\s+/g, '').replace(/([+-])/g, ' $1 '), type: type.toLowerCase(), range, magic: /\d/.test(String(x.atkmagic || '')) || undefined };
    if (rg && rg[2] && range > 10) a.long = +rg[2];
    attacks.push(a);
  });
  const slots = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => int(`lvl${i}_slots_total`) || 0);
  const items = list('inventory').map(x => ({ name: String(x.itemname || '').trim(), qty: parseInt(x.itemcount, 10) || 1, equipped: x.equipped === undefined ? undefined : String(x.equipped) !== '0' })).filter(x => x.name);
  const hp = at.hp ? parseInt(at.hp.max, 10) || parseInt(at.hp.v, 10) || 0 : 0;
  const traits = list('traits').filter(x => String(x.name || '').trim()), feats = traits.map(x => String(x.name).trim());
  const text = traits.map(x => x.name + ' ' + (x.description || '')).join('\n');
  return { senses: textSenses(text.split('\n')), name: str('name') || (o.character || o.char || {}).name || o.name || (o.attributes && o.attributes.name) || '', classes, scores, noScore: ABS.filter(k => !int(ABN[k]) && !int(ABN[k] + '_base')), hp, ac: int('ac'),
    unarmored: items.length > 0 && !items.some(x => ARMOR.test(x.name) && !/shield/i.test(x.name)), dexM: mod(scores[1]), speed: int('speed') || 30, fly: 0, init: int('initiative_bonus'), saveVals, saveProf, attacks, spells,
    slots: slots.some(Boolean) ? slots : null, dc: int('spell_save_dc'), spellAtk: spells.length ? int('spell_attack_bonus') : null, resist: [], feats, featNames: feats, featuresText: text, size: str('size'), notes, items, src: 'Roll20',
    counted: { ac: true, saves: Object.keys(saveVals), dc: true, atk: true } };
}

/* ---------- facts from text (pasted sheets, PDF form fields) ---------- */
/* a sheet kept as a web page, wiki or forum post: front matter, tags, links and emphasis go, and a markdown table becomes "Label: value" lines (one row
   under its headings, or a label beside its value) or "a | b | c" rows (docs/ai-v2.md "Fanmade character sheets") */
function plainSheet(raw) {
  let t = String(raw).replace(/\r/g, '');
  const front = t.match(/^\s*---\n([\s\S]*?)\n---[ \t]*\n/);
  if (front) { const ti = front[1].match(/^\s*(?:title|name)\s*:\s*["']?(.+?)["']?\s*$/im); t = (ti ? 'Name: ' + ti[1] + '\n' : '') + t.slice(front[0].length); }
  // a forum table: a row a line, its cells joined by " | "; a row whose cells each stack the same number of lines ("Rapier\nShortsword" beside
  // "+5\n+5") is that many rows
  const tableRow = tr => {
    const cells = tr.split(/\[\/t[dh]\]\s*\[t[dh]\b[^\]]*\]/i).map(c => c.replace(/\[\/?t[rdh]\b[^\]]*\]/gi, '').trim());
    const stack = cells.map(c => c.split(/\s*\n\s*/)), full = stack.filter(s => s.join('')), n = full.length > 1 && full[0].length;
    // a damage column and a modifier column beside it ("1d8 | +3") are one damage
    const row = cs => cs.join(' | ').replace(/\b(\d*d\d+) \| ([+-]\d{1,2})(?= \||$)/gi, '$1$2');
    if (n > 1 && full.every(s => s.length === n)) return Array.from({ length: n }, (x, i) => row(stack.map(s => s[i] || ''))).join('\n');
    // stacks of different heights are lists side by side ("True Strike\nVicious Mockery" beside "1st level (4)\nCure Wounds\n…"): a line each
    if (full.some(s => s.length > 2)) return '\n' + full.map(s => s.join('\n')).join('\n') + '\n';
    return row(cells.map(c => c.replace(/\s*\n\s*/g, ' ')));
  };
  t = t.replace(/^[ \t]*>+[ \t]*/gm, '').replace(/\[table\b[^\]]*\]([\s\S]*?)\[\/table\]/gi, (m, body) => '\n' + body.split(/\[tr\b[^\]]*\]/i).map(tableRow).join('\n') + '\n');
  // a titled block keeps its title as the forum shows it ("[sblock=Equipment]" → "Spoiler: Equipment"): it heads what follows
  t = t.replace(/\[\/?(?:sblock|spoiler|b|i|u|size|color|table|tr|td|code|quote|center|url)\b(?:=[^\]\n]*)?\]/gi, m => {
    const ti = m.match(/^\[(?:sblock|spoiler)\s*=\s*["']?([^"'\]\n]+)/i);
    return ti ? '\nSpoiler: ' + ti[1].trim() + '\n' : /^\[\/?(?:sblock|spoiler|quote|code|table|tr)/i.test(m) ? '\n' : '';
  });
  if (!/^\s*(?:\|.*\|\s*$|#{1,6}\s)|\*\*[^*\n]+\*\*/m.test(t)) return t;
  t = t.replace(/<br\s*\/?>/gi, ' ').replace(/<\/?(?:div|p|span|img|a|b|i|em|strong|center|table|tr|td|th|details|summary|sup|sub|hr)\b[^>]*>/gi, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]\n]+)\]\((?:https?:|\/|#|\.)[^)\n]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '').replace(/\\?~+/g, '').replace(/^[ \t]*#{1,6}[ \t]+/gm, '').replace(/^[ \t]*(?:-{3,}|\*{3,})[ \t]*$/gm, '');
  const out = [], rule = /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/, cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const src = t.split('\n');
  for (let i = 0; i < src.length; i++) {
    if (!/\|/.test(src[i]) || !rule.test(src[i + 1] || '')) { out.push(src[i]); continue; }
    const head = cells(src[i]), rows = [];
    let j = i + 2;
    for (; j < src.length && /^\s*\|/.test(src[j]); j++) rows.push(cells(src[j]));
    i = j - 1;
    const full = rows.filter(r => r.some(Boolean));
    // "| Hit Points: 38 | Armor Class: 11 |": every cell says its own label
    if (full.concat([head]).every(r => r.every(c => !c || /^[A-Za-z][^:]*:\s*\S/.test(c)))) { [head].concat(full).forEach(r => r.forEach(c => { if (c) out.push(c); })); continue; }
    if (full.length === 1 && head.length > 2 && head.filter(Boolean).length > 1) { head.forEach((h, k) => { if (h && full[0][k]) out.push(h + ': ' + full[0][k]); }); continue; }
    // pairs of label and value, side by side with an empty column between them
    const groups = [];
    let start = 0;
    for (let k = 0; k <= head.length; k++) if (k === head.length || (!head[k] && full.length && full.every(r => !r[k]))) { if (k > start) groups.push(start, k); start = k + 1; }
    const prose = r => (r[1] || '').length > 60;          // "| Hold Person | what it does |" is a list with notes, not labels and values
    if (groups.length && groups.every((g, k) => k % 2 === 0 || g - groups[k - 1] === 2) && !(head.length === 2 && (/^(?:effects?|descriptions?|notes?|details?|text)$/i.test(head[1]) || full.some(prose)))) {
      for (let k = 0; k < groups.length; k += 2) { const a = groups[k]; if (head[a]) out.push(head[a] + ':'); full.forEach(r => { if (r[a]) out.push(r[a + 1] ? r[a] + ': ' + r[a + 1] : r[a]); }); }
      continue;
    }
    out.push(head.join(' | '));
    full.forEach(r => out.push(r.join(' | ')));
  }
  return out.join('\n');
}
const SCHOOL_CLASS = { necromancer: 'Necromancy', evoker: 'Evocation', illusionist: 'Illusion', abjurer: 'Abjuration', conjurer: 'Conjuration', diviner: 'Divination', enchanter: 'Enchantment', transmuter: 'Transmutation' };
// the captions of a printed sheet: never a character's name
const SHEET_CAPTION = /^(?:character|class|level|race|species|background|strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha|stats?|abilit(?:y|ies)|attributes|size|alignment|player|experience|name|total|xp|proficienc(?:y|ies)|senses|gender|sex|inspiration|armou?r|hit (?:points?|dice)|initiative|speed|skills?|sav(?:es?|ing)|equipment|features?|attacks?|spells?|languages|coins|death saves|successes|failures|[csegp]p|passive|current|temporary|ideals?|bonds?|flaws?|personality|other|continued|acrobatics|animal handling|arcana|athletics|deception|history|insight|intimidation|investigation|medicine|nature|perception|performance|persuasion|religion|sleight|stealth|survival)\b/i;
function fromText(raw) {
  const notes = [];
  raw = plainSheet(raw);
  const t = String(raw).replace(/\r/g, '').replace(/[−–]/g, '-').replace(/ /g, ' ');
  const lines = t.split('\n').map(l => l.trim()).filter(Boolean);
  const num = re => { const m = t.match(re); return m ? +m[1] : null; };
  // name: a labelled one, or the first short line that isn't a heading
  const cn = Object.keys(CLASSES).join('|');
  let name = ((t.match(/^\s*(?:character\s*name|charactername|name)\s*[:=]?\s*(.+)$/im) || [])[1] || '').trim();
  if (SHEET_CAPTION.test(name)) name = ((t.match(/^[ \t]*(?:character\s*name|charactername|name)[ \t]*[:=][ \t]*(\S.*)$/im) || [])[1] || '').trim();
  if (SHEET_CAPTION.test(name)) name = '';
  const first = lines[0] || '', lead = first.match(new RegExp(`^([A-Z][^,|:\\d(]{1,40}?),[^\\n]{0,60}\\b(?:${cn})\\b`, 'i'));
  if (!name && lead) name = lead[1];                                                          // "Strange, Cleric 4 (Trickery)"
  if (!name) name = lines.slice(0, 40).find((l, i) => l.length < 60 && (i === 0 || l.length < 40) && !/\d|^[(*=]|^spoiler\b|:\s*$|[?]|\.\.|\b(?:is|are|was|be|this|will|have)\b/i.test(l) && !SHEET_CAPTION.test(l)) || '';
  if (!name) notes.push('No character name found; type one on the sheet.');
  // classes: "Fighter 5", "Fighter (Champion) 5", "Level 5 Fighter", "Rogue 3 / Wizard 2"
  const classes = [];
  let m;
  // the sheet's own class line and level line come before a class named anywhere else in the text
  const classLine = ((t.match(/^[ \t]*class(?:es)?(?:[ \t]*(?:&|and|\/|,)[ \t]*(?:levels?|subclass(?:es)?|archetype))?[ \t]*[:=][ \t]*(\S.*)$/im) || [])[1] || '').trim();
  const levelLine = num(/^[ \t]*(?:character\s*|total\s*)?level[ \t]*[:=][ \t]*(\d{1,2})(?:st|nd|rd|th)?\b/im);
  const lineLevel = s => { const x = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[ -]*(?:lvl|level)\b|\b(?:lvl\.?|level)\s*(\d{1,2})\b|(?:^|[\s)])(\d{1,2})\s*$/i), v = x ? +(x[1] || x[2] || x[3]) : 0; return v >= 1 && v <= 20 ? v : 0; };
  // "Fighter (Champion) 5", "Fighter/5", "Fighter - Guardian  11"
  const re1 = new RegExp(`\\b(${cn})\\b\\s*(?:\\(([^)]{2,40})\\)\\s*|[-–—][ \\t]*(?!(?:level|lvl)\\b)([A-Z][A-Za-z']+(?: [A-Z][A-Za-z']+){0,3})[ \\t]+)?\\/?(?:lvl\\.?|level)?\\s*(\\d{1,2})\\b`, 'gi');
  const byClass = s => { re1.lastIndex = 0; while ((m = re1.exec(s))) if (!classes.some(c => c.name === m[1].toLowerCase()) && +m[4] >= 1 && +m[4] <= 20) classes.push({ name: m[1].toLowerCase(), level: +m[4], sub: m[2] || m[3] || '' }); };
  if (classLine) byClass(classLine);
  if (classLine && !classes.length) {
    const known = classLine.match(new RegExp(`\\b(${cn})\\b[ ,:/-]*(?:\\(([^)]{2,40})\\))?`, 'i')), school = classLine.match(new RegExp(`\\b(${Object.keys(SCHOOL_CLASS).join('|')})\\b`, 'i')), lv = lineLevel(classLine) || levelLine || 0;
    const other = classLine.match(/^([A-Za-z][A-Za-z' -]*[A-Za-z])/);
    const tail = known ? classLine.slice(known.index + known[0].length).replace(/^[\s,:/-]*(?:of (?:the )?)?|\s*\(.*$|\s*-?\s*\d.*$/gi, '').trim() : '';
    if (known) classes.push({ name: known[1].toLowerCase(), level: lv, sub: known[2] || (/^[A-Za-z' ]{3,40}$/.test(tail) ? tail : '') });
    else if (school) classes.push({ name: 'wizard', level: lv, sub: SCHOOL_CLASS[school[1].toLowerCase()] });
    else if (other && lv && other[1].length <= 30) classes.push({ name: other[1].toLowerCase(), level: lv, sub: '' });          // a homebrew class: named in a note, no features (build)
  }
  if (!classes.length) byClass(t.replace(/\n/g, '\n;'));          // on one line
  if (!classes.length && !levelLine) byClass(t);                  // a class and its level printed under each other
  if (!classes.length) {
    const re2 = new RegExp(`\\b(?:level|lvl\\.?)\\s*(\\d{1,2})\\s+(?:[A-Za-z-]+\\s+){0,3}?(${cn})\\b(?:[ \\t]*\\(([^)\\n]{2,40})\\))?`, 'i');
    if ((m = t.match(re2))) classes.push({ name: m[2].toLowerCase(), level: +m[1], sub: m[3] ? m[3].trim() : '' });   // "Level 5 Human Fighter (Eldritch Knight)"
  }
  if (!classes.length) {
    const c = t.match(new RegExp(`\\b(${cn})\\b`, 'i')), l = num(/\b(?:character\s*)?level\s*[:=]?\s*(\d{1,2})\b/i);
    if (c) classes.push({ name: c[1].toLowerCase(), level: levelLine || l || 0, sub: '' });
  }
  if (classes.length === 1 && !classes[0].level) {          // no level anywhere: the Hit Dice count it, the proficiency bonus bounds it
    // ("Hit Dice: 3d8", "lvl 3" at the start of a line, "Hit Points: 24 (3d8+6)")
    const hd = num(/\b(?:hit\s*dice|hd)\b\s*(?:total\s*)?[:=]?\s*(?:\d+\s*\/\s*)?(\d{1,2})\s*d\s*(?:6|8|10|12)\b/i) || num(/^[ \t]*(?:lvl\.?|level)[ \t]+(\d{1,2})\b/im) ||
      num(/\b(?:hit\s*points|hp)\b[^\n(\d]{0,12}\d{1,3}\s*\((\d{1,2})\s*d\s*(?:6|8|10|12)\b/i), pr = num(/\bprof(?:iciency)?\.?(?:\s*bonus)?\s*[:=]?\s*\+?([2-6])\b/i);
    if (hd >= 1 && hd <= 20) classes[0].level = hd;
    else if (pr > 2) { classes[0].level = 4 * (pr - 2) + 1; notes.push(`No level found; a proficiency bonus of +${pr} starts at level ${classes[0].level}, so that was used. Check the level.`); }
    else { classes[0].level = 1; notes.push('No level found; assumed level 1.'); }
  }
  if ((t.match(/^[ \t]*level[ \t]*:/gim) || []).length > 1 && (t.match(/^[ \t]*armou?r class[ \t]*:/gim) || []).length > 1) notes.push('This looks like more than one character sheet in one file. Only the first numbers found were used: add the characters one at a time.');
  // "Cleric 4 (Trickery)", "Ranger (hunter)", "Monastic Tradition: Way of Shadow"
  classes.forEach(c => { if (!c.sub) { const s = t.match(new RegExp(`\\b${c.name}\\b(?:[ \\t]*\\d{1,2})?[ \\t]*\\(([A-Za-z][A-Za-z' ]{2,40})\\)`, 'i')); if (s && !/\blevel|class|spell|feature|slots?\b/i.test(s[1])) c.sub = s[1].trim(); } });
  if (classes.length === 1 && !classes[0].sub) {
    const s = t.match(/^\W*(?:subclass|(?:martial |roguish |ranger )?archetype|primal path|(?:arcane|monastic) tradition|sacred oath|divine domain|druid circle|bard college|otherworldly patron|sorcerous origin|domain|patron)[ \t]*(?:[:=]|[-–—](?=[ \t]))[ \t]*(?:the[ \t]+)?([A-Za-z][A-Za-z' ]{2,40})/im);   // "Archetype: Champion", "- Archetype - Eldritch Knight"
    if (s) classes[0].sub = s[1].trim();
  }
  // the name on the word's own line ("…and patron\nDescription:" names none)
  classes.forEach(c => { if (!c.sub) { const s = t.match(/\b(?:[Ss]ubclass|archetype|path|college|domain|circle|oath|patron|tradition|school)[ \t]*[:=]?[ \t]*(?:of\s+(?:the\s+)?)?([A-Z][A-Za-z' ]{2,30})/); if (s && classes.length === 1) c.sub = s[1].trim(); } });
  // ability scores: "STR 16", "Strength: 16 (+3)", "STR\n+3\n16", or a "16 (+3)" pair after the label
  // a block of lines that starts each with its ability ("*INT: 20 (+5)", "Strength: +0 (11)", "8 STRENGTH (-1)") is read before the text at large
  const lineScores = ABS.map(k => {
    const mm = t.match(new RegExp(`^[ \\t*•-]*(?:${k}|${ABN[k]})\\b[ \\t]*[:=|]*[ \\t]*(?:(?:[+-]\\d{1,2}|0)[ \\t]*\\([ \\t]*(?=\\d))?(\\d{1,2})\\b(?!d)`, 'im')) || t.match(new RegExp(`^[ \\t*•-]*(\\d{1,2})(?:[ \\t]*\\([+-]?\\d{1,2}\\))?[ \\t]*(?:${k}|${ABN[k]})\\b`, 'im'));   // "12 Str", "17 (+2)Dex"
    return mm && +mm[1] >= 1 && +mm[1] <= 30 ? +mm[1] : null;
  });
  // the first place the label is followed by a number, unless a later one gives a score with its own modifier ("17 (+3)", "14(+2/+2)"):
  // a save list ("Saves: Wisdom +2") or an aside ("AC 15 (+3 con, +2 dex)") before the scores loses to that. A header row of labels
  // ("STR DEX CON INT WIS CHA" over a row of numbers: a familiar's) is no label of its own.
  const ABW = new RegExp(`\\b(?:${ABS.map(k => k + '|' + ABN[k]).join('|')})\\b`, 'i');
  // a line in a list under a "Saves" heading ("Saves\nStr: +4\nDex: +4"): its signed numbers are saves, not modifiers
  const underSaves = at => {
    const ls = t.slice(0, at).split('\n');
    for (let i = ls.length - 2, n = 0; i >= 0 && n < 7; i--, n++) {
      const l = ls[i].replace(/\[[^\]]*\]/g, '').trim();
      if (/^(?:.*\b)?(?:saves|saving throws?)\s*:?$/i.test(l)) return true;
      if (!new RegExp(`^${ABW.source}\\s*[:=]?\\s*[+-]?\\d{1,2}$`, 'i').test(l)) return false;
    }
    return false;
  };
  // a PDF whose fields hold the modifier under the label and the score under "<label>mod" ("STR: +2", "STRmod: 15"): the score, when the two agree
  const swapped = k => {
    const a = t.match(new RegExp(`^[ \\t]*${k}[ \\t]*:[ \\t]*([+\\-−]\\d{1,2})[ \\t]*$`, 'im')), b = t.match(new RegExp(`^[ \\t]*${k}mod[ \\t]*:[ \\t]*(\\d{1,2})[ \\t]*$`, 'im'));
    return a && b && mod(+b[1]) === +a[1].replace('−', '-') ? +b[1] : null;
  };
  const scores = lineScores.every(v => v !== null) ? lineScores : ABS.map((k, i) => {
    if (swapped(k) !== null) return swapped(k);
    const re = new RegExp(`\\b(?:${k}|${ABN[k]})\\b(?!\\s*(?:sav|st\\b|mod))[^\\n\\d+-]{0,12}((?:[\\s:=|]*[+-]?\\d{1,2}\\b(?:\\s*\\([+-]?\\d+\\))?){1,2})`, 'gi');
    let mm, first = null;
    while ((mm = re.exec(t))) {
      if (ABW.test(mm[0].slice(3, mm[0].length - mm[1].length).replace(/^[a-z]*/i, ''))) continue;
      const pair = (mm[1] + t.substr(re.lastIndex, 8)).match(/^[\s:=|]*(\d{1,2})\s*\(\s*([+\-−–]?\d+)\s*[)/]/);
      if (pair) pair[2] = pair[2].replace(/[−–]/, '-');
      if (pair && +pair[1] >= 1 && +pair[1] <= 30 && mod(+pair[1]) === +pair[2]) return +pair[1];
      if (first !== null) continue;
      const nums = mm[1].match(/[+-]?\d{1,2}/g) || [];
      const plain = nums.find(n => !/^[+-]/.test(n) && +n >= 1 && +n <= 30), sg = nums.find(n => /^[+-]/.test(n));
      if (!plain && sg && underSaves(mm.index)) continue;
      first = plain ? +plain : sg ? 10 + 2 * +sg : null;
    }
    return first;
  });
  const missing = ABS.filter((k, i) => scores[i] === null);
  if (missing.length) notes.push(`No score found for ${missing.map(k => k.toUpperCase()).join(', ')}; used 10.`);
  const sc = scores.map(s => s === null ? 10 : s);
  // a printed modifier beats the score when they disagree (a bonus the score box leaves out)
  ABS.forEach((k, i) => { const mm = t.match(new RegExp(`^\\s*${ABN[k]}\\s+modifier\\s*:\\s*([+-]?\\d+)`, 'im')); if (mm && mod(sc[i]) !== +mm[1]) sc[i] = 10 + 2 * +mm[1]; });
  // skills the sheet gives a bonus for: proficient when the bonus is above the ability modifier
  const skillBonus = nm => { const mm = t.match(new RegExp(`^\\s*${nm}\\s*:\\s*([+-]?\\d+)\\s*$`, 'im')); return mm ? +mm[1] : null; };
  const skills = [];
  [['athletics', 0], ['acrobatics', 1]].forEach(([nm, i]) => { const b = skillBonus(nm); if (b !== null && b > mod(sc[i])) skills.push(nm); });
  const skillsKnown = skillBonus('athletics') !== null && skillBonus('acrobatics') !== null;
  const ac = num(/\b(?:armou?r\s*class|AC)\b\s*[:=]?\s*(\d{1,2})\b/i);
  const hp = num(/\b(?:max(?:imum)?\s*(?:hit\s*points|hp)|hp\s*max|hit\s*points?\s*max(?:imum)?|hpmax)\b\s*[:=]?\s*(\d{1,3})\b/i) || num(/\b(?:hit\s*points|hp)\b\s*(?:[:=]|-(?=\d))?\s*(?:\d{1,3}\s*\/\s*)?(\d{1,3})\b/i);   // "HP-21"
  const speed = num(/\b(?:walking\s*)?speed\b\s*[:=]?\s*(\d{2,3})/i) || num(/\bwalking\b\s*[:=]?\s*(\d{2,3})/i) || num(/^[ \t]*movement[ \t]*[:=][ \t]*(\d{2,3})/im) || 30;
  const fly = num(/\bfly(?:ing)?(?:\s*speed)?\b\s*[:=]?\s*(\d{2,3})/i) || 0;
  const init = num(/\binit(?:i?ati?ve)?\b\s*[:=]?\s*([+-]?\d{1,2})\b/i);
  // saves: "Saving Throws: Str +7, Con +6", "ST Strength +7", "Strength Save +7"
  const saveVals = {}, saveProf = [];
  const svLine = t.match(/^[ \t]*saves[ \t]*:[ \t]*([^\n]+)/im), stLine = svLine && /[+-]\d/.test(svLine[1]) ? svLine : t.match(/saving throws?\s*[:=]?\s*([^\n]+)/i);
  ABS.forEach(k => {
    let mm2 = stLine && stLine[1].match(new RegExp(`\\b(?:${k}|${ABN[k]})\\w*\\s*([+-]\\d{1,2})`, 'i'));
    if (!mm2) mm2 = t.match(new RegExp(`\\b(?:ST\\s*${ABN[k]}|${ABN[k]}\\s*sav(?:e|ing throw)|${k}\\s*save)\\b\\s*[:=]?\\s*([+-]?\\d{1,2})\\b`, 'i'));
    if (mm2) saveVals[k] = +mm2[1];
  });
  // a list of saves under its own heading ("SAVES", then "*Dexterity: +6" lines), or beside each score ("WIS: 17 (+3) Save: +5", "(Mod/Save)" and "(+4/+6)")
  const saveAt = lines.findIndex((l, i) => /^(?:saves|saving throws?)\b[^\d]{0,20}$/i.test(l) && ABS.some(k => new RegExp(`^\\W*(?:${k}|${ABN[k]})\\b[^\\d+-]{0,12}[+-]?\\d`, 'i').test(lines[i + 1] || '')));
  let saveRows = saveAt >= 0 ? lines.slice(saveAt + 1, saveAt + 9) : [];
  // a table with a column for them: "Stats | Bonus | Saving Throws"
  const colAt = lines.findIndex(l => /\|/.test(l) && /\bsav(?:es?|ing throws?)\b/i.test(l) && l.length < 80), col = colAt >= 0 ? lines[colAt].split('|').findIndex(c => /\bsav/i.test(c)) : -1;
  if (col > 0) saveRows = lines.slice(colAt + 1, colAt + 9).filter(l => /\|/.test(l)).map(l => { const c = l.split('|'); return (c[0].match(/[A-Za-z]+/) || [''])[0] + ' ' + (c[col] || '').trim(); });
  // the scores printed under a heading that names both are not saves
  if (saveRows.filter(l => ABS.some((k, i) => new RegExp(`^\\W*(?:${k}|${ABN[k]})\\b\\W*${sc[i]}\\b`, 'i').test(l) && sc[i] >= 6)).length >= 3) saveRows = [];
  const modSave = /\(\s*mod(?:ifier)?\s*\/\s*saves?\s*\)/i.test(t);
  ABS.forEach(k => {
    const row = new RegExp(`^\\W*(?:${k}|${ABN[k]})\\b[^\\d+-]{0,12}([+-]?\\d{1,2})\\b`, 'i'), hit = saveRows.map(l => l.match(row)).find(Boolean);
    const mm2 = hit || t.match(new RegExp(`^[ \\t*•-]*(?:${k}|${ABN[k]})\\b[^\\n]*?\\bsave[ \\t]*:?[ \\t]*([+-]\\d{1,2})\\b`, 'im')) || (modSave && t.match(new RegExp(`^[ \\t*•-]*(?:${k}|${ABN[k]})\\b[^\\n/]*\\([+-]?\\d{1,2}\\/([+-]?\\d{1,2})\\)`, 'im')));
    if (mm2) saveVals[k] = +mm2[1];
  });
  // saving throw proficiency marks: "Saving Throw Proficiencies: Strength, Constitution", "Saves: Wisdom & Charisma"
  const spl = t.match(/saving throw proficienc\w*\s*[:=]?\s*([^\n]+)/i) || t.match(/^[ \t]*(?:saves|saving throws)[ \t]*:\s*([A-Za-z][A-Za-z ,&]+)$/im);
  if (spl) ABS.forEach(k => { if (new RegExp(`\\b(?:${k}|${ABN[k]})\\b`, 'i').test(spl[1])) saveProf.push(k); });
  // a save bonus above the ability modifier means proficiency
  if (!saveProf.length) ABS.forEach((k, i) => { if (saveVals[k] !== undefined && saveVals[k] > mod(sc[i])) saveProf.push(k); });
  // attacks: "Longsword +7 1d8+4 slashing", table rows, "Wpn1 AtkBonus: +7" fields
  const attacks = [];
  const seen = {};
  const push = (nm, hit, dmg, type, extra) => {
    nm = nm.replace(/^[-*•\s|:]+|[\s|:,-]+$/g, '').replace(/\s{2,}/g, ' ');
    if (!nm || nm.length > 40 || /^(attacks?|name|atk|bonus|damage|hit|weapon)$/i.test(nm)) return;
    const key = nm.toLowerCase(), twin = Object.keys(seen).find(k => k === key || (Math.min(k.length, key.length) >= 12 && (k.indexOf(key) === 0 || key.indexOf(k) === 0)));
    if (twin) {   // the same weapon again: its range, or its full name, completes the first listing
      const a0 = seen[twin];
      if (extra && extra.range && !a0.ranged) { a0.range = extra.range; a0.ranged = true; if (extra.long) a0.long = extra.long; }
      if (extra && extra.mix && !a0.mix && avgOf(a0.dmg) === extra.mix.pairs[0][1]) { a0.dmg = extra.mix.dmg; a0.type = extra.mix.type; a0.mix = extra.mix.pairs; }
      if (key.length > twin.length && key.indexOf(twin) === 0) { a0.name = titleCase(nm); delete seen[twin]; seen[key] = a0; }
      return;
    }
    const fb = weaponOf(nm);
    let range = extra && extra.range;
    if (!range) range = fb ? fb.w[2] : /\b(bow|crossbow|sling|dart|gun|pistol|musket|blast|bolt|ray)\b/i.test(nm) ? 60 : 5;
    const atk = { name: titleCase(nm), toHit: +hit, dmg: dmg.replace(/\s+/g, '').replace(/([+-])/g, ' $1 ').trim(), type: (type || (fb ? fb.w[1] : '')).toLowerCase(), range, ranged: !!(extra && extra.range) };
    if (extra && extra.long > range) atk.long = extra.long;
    if (extra && extra.mix) { atk.dmg = extra.mix.dmg; atk.type = extra.mix.type; atk.mix = extra.mix.pairs; }
    seen[key] = atk;
    attacks.push(atk);
  };
  // fillable sheet fields first
  for (let i = 1; i <= 8; i++) {
    const g = k => { const mm2 = t.match(new RegExp(`^\\s*${k}\\s*[:=]\\s*(.+)$`, 'im')); return mm2 ? mm2[1].trim() : ''; };
    const nm = g(i === 1 ? `wpn\\s*name(?:\\s*1)?` : `wpn\\s*name\\s*${i}`), hit = g(`wpn\\s*${i}\\s*atk\\s*bonus`), dmg = g(`wpn\\s*${i}\\s*damage`);
    if (nm && /[+-]?\d/.test(hit)) { const dd = dmg.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?|\b\d+\b)/); if (dd) push(nm, hit.match(/[+-]?\d+/)[0], dd[1], (dmg.match(DTYPES) || [])[1]); }
  }
  const atkRe = /(^|\n)\s*([A-Za-z][A-Za-z' ,()+-]{1,40}?)\s*(?:[|\t]|\s{2,}|\n|\s)\s*(?:(?:(\d{1,3})(?:\/\d{1,3})?\s*ft\.?(?:\s*\(\d+\))?|reach\s*\d+\s*ft\.?|range\s*\d+(?:\/\d+)?\s*ft\.?)\s*[|\t\n,]?\s*)?([+-]\d{1,2})\s*(?:to hit)?\s*[|\t\n,]?\s*(?:hit:?\s*)?(?:\d+\s*\()?(\d+d\d+(?:\s*[+-]\s*\d+)?)\)?\s*(?:[|\t\n,]\s*)?([A-Za-z]+)?/g;
  while ((m = atkRe.exec(t))) {
    const nm = m[2].trim();
    if (/^(dc|save|spell|str|dex|con|int|wis|cha|initiative|proficiency|bonus)\b/i.test(nm)) continue;
    const endAt = m.index + m[0].length - (m[6] && !DTYPES.test(m[6]) ? m[6].length : 0), after = t.slice(endAt).match(/^[ \t|,]*(\d{1,3})(?:\/(\d{1,3}))?[ \t]*(?:ft|feet)\b/);   // a range printed after the damage: "20/60 ft."
    const lm = m[3] && m[0].match(/(\d{1,3})\s*\/\s*(\d{1,3})\s*ft/);        // its long range, when printed ("80/320 ft.")
    push(nm, m[4], m[5], DTYPES.test(m[6] || '') ? m[6] : '', m[3] ? { range: +m[3], long: lm ? +lm[2] : 0 } : after ? { range: +after[1], long: after[2] ? +after[2] : 0 } : null);
    atkRe.lastIndex = endAt;
  }
  // typed by hand, one attack a line: "Dagger: +6 to hit, 1d4+6 damage", "Hand axe (+5, d6+3)", "Dagger +4 1d4+2/P 20/60", "Pistol: +7 to hit (DEX +3), range 30/90 ft., 1d10+4"
  lines.forEach(l => {
    const h = l.match(/^[-*•\s]*(?:(?:(?:melee|ranged?|weapon|attacks?)\b\s*){1,3}(?:\([^)]*\))?\s*[-:]\s*)?([A-Za-z][A-Za-z0-9' ’-]{1,36}?(?:\s*\+\d(?=\s*[:(|]))?)\*{0,2}\s*(?:\(([^()]*)\)\s*)?[:,.|-]?\s*(?:(?:melee|ranged)(?: or ranged)? weapon attack:?\s*)?[(\[]?\s*(?:to hit:?\s*)?\+\s*(\d{1,2})\b\s*(?:to hit\b)?(?:\s*\([^)]*[a-z]{3}[^)]*\)(?=.*\dd\d))?([\s,;|:a-z./\d([-]{0,60}?)(\d{0,2}d(?:4|6|8|10|12|20)\b(?:\s*[+-]\s*\d+)?)(.*)$/i);
    if (!h) return;
    const nm = h[1].trim(), sp = canonSpell(nm.replace(/^(?:cantrip|spell)\s*-\s*/i, ''));
    if (/^(?:cantrip|spell|dc|save|skill|initiative|proficiency)\b/i.test(nm) || (SHEET_CAPTION.test(nm) && !weaponOf(nm)) || (sp && !sp.source)) return;
    const mark = h[6].match(/^\s*\/?\s*([PSB])\b/i), rg = ((h[2] || '') + ' ' + h[4] + ' ' + h[6]).match(/\b(\d{2,3})\s*\/\s*(\d{2,3})\b/), w = weaponOf(nm);
    const type = (h[6].match(DTYPES) || [])[1] || (mark ? { p: 'piercing', s: 'slashing', b: 'bludgeoning' }[mark[1].toLowerCase()] : '');
    // a melee weapon's row keeps its reach, unless it is thrown ("Javelin (30/120)", "Dagger-ranged … 20/60"): that range is its throw
    const throws = w && LONG_RANGE[w.key] && w.w[3] !== 'r';
    // dice of a second type after the first ("2d6+5+2d6 fire", "1d8+3 piercing + 1d6 cold"): both, each with its type
    const more = h[6].match(new RegExp('^\\s*(?:' + DTYPES.source + ')?\\s*\\+\\s*(\\d{0,2}d(?:4|6|8|10|12))\\s*(' + DTYPES.source.slice(3, -3) + ')\\b', 'i'));
    const dmg0 = /^d/i.test(h[5]) ? '1' + h[5] : h[5], extra = rg && (!(w && w.w[2] <= 10) || throws) ? { range: +rg[1], long: +rg[2] } : {};
    if (more) {
      const d2 = more[2].replace(/^d/i, '1d'), t0 = (more[1] || (w ? w.w[1] : '') || 'slashing').toLowerCase();
      extra.mix = { dmg: (dmg0 + '+' + d2).replace(/\s+/g, '').replace(/([+-])/g, ' $1 ').trim(), type: t0, pairs: [[t0, avgOf(dmg0)], [more[3].toLowerCase(), avgOf(d2)]] };
    }
    push(nm, h[3], dmg0, type, extra);
  });
  // weapons listed with no attack bonus at all ("Mace: (Strength, damage: D6)", "Pact Axe (To Hit: d20+Charisma+Prof, Damage: 1d6+Charisma)"): worked out from the scores
  if (!attacks.length) {
    const pbn = pbOf(Math.min(20, classes.reduce((s, c) => s + c.level, 0) || 1)), made = [];
    lines.forEach(l => {
      const h = l.match(/^\W*(?:(?:\d+\s*x?|two|three|four|five|six|ten)\s+)?([A-Za-z][A-Za-z' -]{2,34}?)\s*(?:[(:]\s*(.*))?$/i);
      if (!h || made.length >= 4 || h[1].trim().split(/\s+/).length > 4) return;
      const w = weaponOf(h[1]), body = h[2] || '', d = body.match(/\b(\d{0,2}d(?:4|6|8|10|12))\b/i), says = /\bto hit\b/i.test(body) && d;
      const sp = canonSpell(h[1]);
      if (!w && !says || sp && !sp.source || /\bproficien|\bmartial\b|\bsimple\b/i.test(l)) return;
      const ab = ABS.findIndex(k => new RegExp(`\\b(?:${k}|${ABN[k]})\\b`, 'i').test(body)), kind = w ? w.w[3] : '';
      const mm = ab >= 0 ? mod(sc[ab]) : kind === 'r' ? mod(sc[1]) : kind === 'f' ? Math.max(mod(sc[0]), mod(sc[1])) : mod(sc[0]);
      const dice = d ? d[1].toLowerCase().replace(/^d/, '1d') : w.w[0], n0 = attacks.length;
      push(h[1].trim().replace(/^(\w+)s$/, (x, y) => WEAPONS[y.toLowerCase()] ? y : x), mm + pbn, dice + (mm ? (mm > 0 ? '+' : '') + mm : ''), (body.match(DTYPES) || [])[1], null);
      if (attacks.length > n0) made.push(attacks[n0].name);
    });
    if (made.length) notes.push(`The sheet prints no attack bonus for ${made.join(', ')}: worked out from the scores and the proficiency bonus. Check ${made.length > 1 ? 'them' : 'it'}.`);
  }
  // a weapon whose own description names a ranged attack ("Ranged Weapon Attack: +7 to hit, range 30 ft.") is ranged whatever the table says
  lines.forEach((l, i) => {
    const row = l.match(/^(.{2,50}?)\s+\d+(?:\.\d+)?\s*lbs?\.?\s+\d+$/i), a = row && attacks.find(x => x.name.toLowerCase() === row[1].trim().toLowerCase());
    const rg = a && a.range <= 10 && lines.slice(i + 1, i + 5).join(' ').match(/Ranged Weapon Attack[^.]*?range (\d+)(?:\/\d+)? ?ft/i);
    if (rg) a.range = +rg[1];
  });
  // weapon masteries: "Rapier  On Hit  Vex  Rogue — …"
  const masteries = {};
  lines.forEach(l => { const mm = l.match(/^([A-Za-z' ]{3,30}?)\s{2}On Hit\s{2}(Vex|Slow|Push|Sap|Topple|Graze|Nick|Cleave)\b/); if (mm) masteries[mm[1].trim().toLowerCase()] = mm[2].toLowerCase(); });
  attacks.forEach(a => { const w = weaponOf(a.name); if (w && masteries[w.key]) a.mastery = masteries[w.key]; });
  // spells: names from the spell list that stand alone on a line or in a comma list
  const SD = root.SpellData || {};
  const spells = [];
  // "Command (+ false life, ray of sickness)": the bracket adds more spells (domain or oath spells), each a name of its own
  const items = t.toLowerCase().replace(/\(\s*\+\s*([^()\n]*)\)/g, ', $1').split(/\n|,|;|•|\|/).map(s => s.replace(/\([^)]*\)|\[[^\]]*\]|^(?:[\s*\-–◯●○✓#]|[ox.](?=\s))+|\s*(?:\d+(?:st|nd|rd|th)?\s*(?:level)?|cantrip|ritual|concentration)\s*$|\s+[cr]\s*$/gi, '').replace(/^\s*(?:spell\s*name\s*\d*|spells?|cantrips?|prepared|known|\d+(?:st|nd|rd|th)\s*level|level\s*\d)\s*[:=]?\s*/i, '').trim());
  // Shield is also armor and Darkvision also a trait: the word alone is a spell only where the sheet lists spells
  const SPELL_HEAD = /^\W*(?:[a-z' ]{0,30}\b)?(?:spells?|cantrips?|spellcasting|spellbook)\b|^\W*(?:\d(?:st|nd|rd|th)?(?:[ -]level)?|level \d)\b\W*(?:\(|:|$)/i, OTHER_HEAD = /^\W*(?:spoiler\s*:\s*)?(?:equip\w*|items?|gear|armou?r|proficienc\w*|tools?|weapons?|race|racial|species|features?|traits?|senses?|inventory|magic items?|attacks?|skills?|languages?|attuned|backpack|feats?|class|treasure)\b[^.]{0,40}$/i;
  const doubt = { shield: false, darkvision: false };
  let zone = '';
  lines.forEach(l => {
    if (OTHER_HEAD.test(l) && !SPELL_HEAD.test(l) || /^\W*(?:armou?r|equipment|proficienc\w*|weapons?|items?|items worn|gear)\b[^:]{0,20}:/i.test(l)) zone = 'other'; else if (SPELL_HEAD.test(l)) zone = 'spells';
    if (zone !== 'other') Object.keys(doubt).forEach(k => { if (new RegExp(`(?:^|[,;•|:*-])\\s*${k}\\b\\s*(?:\\(|\\*|[,;•|]|\\s[cr]\\b|$)`, 'i').test(l)) doubt[k] = true; });
  });
  const addSpell = s => { const c = s && !/\s{2}/.test(s) ? canonSpell(s) : null; if (c && c.key === (SPELL_ALIAS[s] || s) && doubt[c.key] !== false && !spells.includes(c.key)) spells.push(c.key); };
  items.forEach(s => { addSpell(s); });
  // hand-typed lists: "1: Mage Armour*, Shield*", "Spell - Misty Step 1BA,v,30'", "- Hold Person: what it does"
  lines.forEach(l => {
    const row = l.match(/^\W*(?:spell|cantrip)\s+-\s+([A-Za-z][A-Za-z'’\/ ]+?)\s*(?:\(|\d|:|,|$)/i);
    if (row) { const c = canonSpell(row[1]); if (c) addSpell(c.key); return; }
    // a line led by its spell level ("0-Sacred Flame", "D1-Command", "(1) Hex VSM (petrified eye…) concentration…"): the known name it starts with
    const lvRow = l.match(/^\s*(?:\(\s*(?:d?\d|cantrip)\s*\)|d?\d\s*[-–])\s*([A-Za-z].*)$/i);
    // the first name may run on into its description; the rest of a comma list must be names alone ("1 - Magic Missile, Mage Armor, Shield")
    if (lvRow) { lvRow[1].split(/[,;]/).forEach((x, i) => { const s = x.replace(/[’‘]/g, "'").replace(/[*†]+/g, '').trim(), c = canonSpell(s); if (c && (!i || !c.source) && !spells.includes(c.key)) spells.push(c.key); }); return; }
    if (/^\W*(?:cantrips?|\d(?:st|nd|rd|th)?(?:[ -]level)?|level \d)\W{0,3}:/i.test(l)) l.replace(/^[^:]*:/, '').split(/[,;]/).forEach(x => addSpell(x.toLowerCase().replace(/[’‘]/g, "'").replace(/\([^)]*\)|[*†]+/g, '').trim()));
  });
  // a spell table ("0  Sacred Flame  Action  60 feet  C R M") is the character's list: only its rows count, unknown spells too (they become notes)
  const rowsOf = lines.map(l => l.match(/^(\d)\s+([A-Za-z][A-Za-z'’\/ ()…,.-]{1,50}?)\s+(?:Action|Bonus Action|Reaction(?:, which)?|Free Action|Special|\d+ (?:minutes?|hours?|rounds?|actions?))\b/)).filter(Boolean);
  if (rowsOf.length) { spells.length = 0; rowsOf.forEach(r => { const s = r[2].trim().toLowerCase(); if (!spells.includes(s)) spells.push(s); }); }
  // a "Prepared" list beside a "Spellbook" one (a wizard's): the book's other levelled spells are not in hand today
  {
    const head = re => lines.findIndex(l => re.test(l)), listLine = /^\W*(?:cantrips?|\d(?:st|nd|rd|th)?(?:[ -]level)?|level \d)\s*[-–:=]/i;
    const names = i => { const out = []; for (let j = i + 1; j < lines.length && listLine.test(lines[j]); j++) {
      if (/^\W*(?:cantrips?|0)\b/i.test(lines[j])) continue;
      lines[j].replace(listLine, '').split(/[,;]/).forEach(x => { const c = canonSpell(x.replace(/[’‘]/g, "'").replace(/\([^)]*\)|[*†]+/g, '').trim()); if (c) out.push(c.key); });
    } return out; };
    const pi = head(/^\W*(?:spells?\s+)?prepared(?:\s+spells?)?\W*$/i), bi = head(/^\W*spell\s*book\W*$/i);
    const prep = pi >= 0 && bi >= 0 ? names(pi) : [];
    if (prep.length) { const book = names(bi).filter(k => prep.indexOf(k) < 0); for (let i = spells.length - 1; i >= 0; i--) if (book.indexOf(spells[i]) >= 0) spells.splice(i, 1); }
  }
  const slots = [];
  const slotRe = /\b(?:([1-9])(?:st|nd|rd|th)|level\s*([1-9]))(?:[-\s]level)?(?:\s*spell)?\s*(?:slots?)?\s*[:=]?\s*(?:\d+\s*(?:\/|of)\s*)?(\d)\s*(?:slots?|total|\/|$|\n|\s)/gi;
  while ((m = slotRe.exec(t))) { const lv = +(m[1] || m[2]); if (!slots[lv - 1] && /slot/i.test(t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 10))) slots[lv - 1] = +m[3]; }
  // a form field's own number before its colon ("SpellSaveDC  2: 15", a PDF's second copy of the field) is not the value
  const dc = num(/\bspell\s*save\s*dc\b(?:[ \t]*\d{1,2}(?=[ \t]*:))?\s*[:=]?\s*(\d{1,2})/i);
  let satk = num(/\bspell\s*(?:attack|atk)(?:\s*bonus)?\d?\b(?:[ \t]*\d{1,2}(?=[ \t]*:))?\s*[:=]?\s*([+-]?\d{1,2})/i);   // "spellAtkBonus0: +7" (a PDF's field)
  // no "Spell Attack" line: a spell attack listed with its bonus ("Eldritch Blast: +5/+0", "Fire Bolt +7 to hit") is the number
  if (satk === null) lines.some(l => {
    const h = l.match(/^[-*•\s]*([A-Za-z][A-Za-z' ]{2,30}?)\s*[:(|-]?\s*\+(\d{1,2})\b/), c = h && canonSpell(h[1].trim()), s = c && !c.source && c.key === h[1].trim().toLowerCase() && SD[c.key];
    if (s && s.k === 'atk' && !s.save) { satk = +h[2]; return true; }
    return false;
  });
  const resist = [];
  const rl = t.match(/^[ \t]*resistances?\b[ \t]*[:=]?[ \t]*([^\n]+)/im) || lines.filter(l => !/^(?:magic items?|attuned|attunement|equipment|items|inventory|gear)\s*[:=]/i.test(l)).join('\n').match(/\bresistances?\b\s*[:=]?\s*([^\n]+)/i);   // not an item's name ("Ring of Resistance (Cold)")
  if (rl) (rl[1].match(new RegExp(DTYPES.source, 'gi')) || []).forEach(x => resist.push(x.toLowerCase()));
  // features & traits: D&D Beyond PDF fields hold "* Name • PHB 48" entries under "=== SECTION ===" headings, split over FeaturesTraits1, 2, 3…
  const ftFields = lines.map(l => l.match(/^FeaturesTraits(\d*)\s*:\s*(.*)$/i)).filter(Boolean).sort((a, b) => (+a[1] || 0) - (+b[1] || 0));
  const ftText = ftFields.map(x => x[2]).join(' ');
  const featList = [];
  const marks = [], fre = /===\s*([^=]+?)\s*===|(?:^|[\s,])\*\s+([^*•|,=]{2,60}?)\s*•/g;
  while ((m = fre.exec(ftText))) marks.push({ at: m.index, end: m.index + m[0].length, head: m[1], name: m[2] });
  let section = '';
  marks.forEach((k, i) => {
    if (k.head) { section = k.head.trim(); return; }
    const body = ftText.slice(k.end, i + 1 < marks.length ? marks[i + 1].at : ftText.length), um = body.match(/\|\s*(\d+)\s*\/\s*(Long|Short)\s*Rest/i);
    const nm = k.name.trim();
    if (!featList.some(x => x.name.toLowerCase() === nm.toLowerCase())) featList.push({ name: nm, section, body, uses: um ? +um[1] : 0, reset: um ? (/^s/i.test(um[2]) ? 'sr' : 'lr') : '' });
  });
  // a subclass the class line leaves out: "Primal Path • PHB 48 … | Path of the Ancestral Guardian"
  const sp1 = ftText.match(/\*\s+(?:Primal Path|Martial Archetype|Roguish Archetype|Arcane Tradition|Monastic Tradition|Sacred Oath|Divine Domain|Druid Circle|Bard College|Otherworldly Patron|Sorcerous Origin|Ranger Archetype|Ranger Conclave)\b[^|*]*\|\s*([^*|,]{3,50})/i);
  if (sp1 && classes.length === 1 && !classes[0].sub) classes[0].sub = sp1[1].trim().replace(/^(?:path|college|circle|oath|school|way|domain) of (?:the )?/i, '');
  // equipment: Eq Name0 / Eq Qty0 …, and the coin fields
  const eq = {};
  lines.forEach(l => { const e = l.match(/^Eq\s*(Name|Qty)\s*(\d+)\s*:\s*(.+)$/i); if (e) (eq[e[2]] = eq[e[2]] || {})[e[1].toLowerCase()] = e[3].trim(); });
  const inventory = [];
  Object.keys(eq).sort((a, b) => a - b).forEach(k => {
    if (!eq[k].name) return;
    const q = parseInt(eq[k].qty, 10) || 1, have = inventory.find(x => x.name.toLowerCase() === eq[k].name.toLowerCase());
    if (have) have.qty += q; else inventory.push({ name: eq[k].name, qty: q });
  });
  const coins = {};
  lines.forEach((l, i) => {
    const c = l.match(/^(CP|SP|EP|GP|PP)\s*:\s*(\d+)\s*$/);
    if (c && +c[2]) coins[c[1].toLowerCase()] = +c[2];
    const row = /^CP\s+SP\s+EP\s+GP\s+PP$/.test(l) && (lines[i + 1] || '').match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/);   // the coin boxes of a printed sheet: names, then amounts
    if (row) ['cp', 'sp', 'ep', 'gp', 'pp'].forEach((k, j) => { if (+row[j + 1]) coins[k] = +row[j + 1]; });
  });
  // a printed inventory: "Dagger  2 lbs  2" (name, weight, count)
  if (!inventory.length) lines.forEach(l => {
    const r = l.match(/^(.{2,50}?)\s+(\d+(?:\.\d+)?)\s*lbs?\.?\s+(\d+)$/i);
    if (!r || !+r[3]) return;
    const nm = r[1].replace(/^["“]\s*|\s*["”]$/g, '').trim(), have = inventory.find(x => x.name.toLowerCase() === nm.toLowerCase());
    if (have) have.qty += +r[3]; else inventory.push({ name: nm, qty: +r[3] });
  });
  // magic items: the inventory, "Magic items: …" / "Attuned: …" lines, and the names under an attunement heading (attuned)
  const gearItems = inventory.map(x => ({ name: x.name, qty: x.qty }));
  const addItem = (nm, attuned) => {
    nm = nm.replace(/^[\s*•\-–]+|[\s.]+$/g, '').replace(/\s+/g, ' ').trim();
    if (!nm || nm.length > 60 || !(itemDef(nm) || potionTier(nm))) return;
    const q = nm.match(/^(\d+)\s*[x×]?\s+(.+)$|^(.+?)\s*[x×]\s*(\d+)$/i), name = q ? (q[2] || q[3]).trim() : nm, qty = q ? +(q[1] || q[4]) : 1;
    const have = gearItems.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (have) { if (attuned) have.attuned = true; } else gearItems.push({ name, qty, attuned: attuned || undefined });
  };
  lines.forEach(l => { const im = l.match(/^(magic items?|attuned(?: items| magic items)?|attunement|equipment|items|inventory|gear)\s*[:=]\s*(.+)$/i); if (im) im[2].split(/[,;]/).forEach(x => addItem(x, /attun/i.test(im[1]))); });
  lines.forEach((l, i) => {
    if (!/^(?:MAGIC ITEM ATTUNEMENT|ATTUNED MAGIC ITEMS)\b/.test(l)) return;
    for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) { if (/^[A-Z][A-Z &\/'-]{3,}$/.test(lines[j])) break; lines[j].split(/\s{2,}|,|;/).forEach(x => addItem(x, true)); }
  });

  // Roll20's 2024 sheet lists features twice: a "a ◆ b ◆ c" summary under each heading, then one "Name (Source)" entry with its text
  const FHEAD = /^(CLASS FEATURES|SPECIES TRAITS|RACIAL TRAITS|BACKGROUND FEATURES|OTHER FEATURES|FEATS)$/, FENTRY = /^([A-Z][^()]{1,58}?)\s*\(([^()]{2,50})\)$/;
  {
    const addFeat = (nm, section, body) => {
      nm = nm.replace(/\s+/g, ' ').trim().replace(/^Eldritch Invocation\s*-\s*/i, '');
      if (!nm || nm.length > 60) return;
      let f0 = featList.find(x => x.name.toLowerCase() === nm.toLowerCase());
      if (!f0) featList.push(f0 = { name: nm, section, body: '', uses: 0, reset: '' });
      if (body && !f0.body) {
        f0.body = body;
        const um = body.match(/can\s*['’]?\s*t\s+(?:use|do so|cast)[^.]{0,60}?until you finish a (Long|Short)/i);   // "you can't use it again until you finish a Long Rest"
        if (um) { f0.uses = 1; f0.reset = /^s/i.test(um[1]) ? 'sr' : 'lr'; }
      }
    };
    let sec = '', mode = '', bullets = [], entry = null;
    const flush = () => { if (bullets.length) bullets.join(' ').split('◆').forEach(n => addFeat(n, sec, '')); bullets = []; if (entry) addFeat(entry.name, entry.section, entry.body.join(' ')); entry = null; };
    lines.forEach(l => {
      if (FHEAD.test(l)) { flush(); sec = l; mode = ''; return; }
      if (/^[A-Z][A-Z &\/'-]{2,}$/.test(l)) { flush(); sec = ''; return; }
      if (!sec) return;
      if (!mode) mode = FENTRY.test(l) ? 'entries' : 'bullets';
      if (mode === 'bullets') { bullets.push(l); return; }
      const e = l.match(FENTRY);
      if (e) { flush(); entry = { name: e[1], section: /\bfeat\b/i.test(e[2]) ? 'FEATS' : sec, body: [] }; } else if (entry) entry.body.push(l);
    });
    flush();
  }
  // armor worn: a printed inventory with no body armor in it means the character is unarmored (Mage Armor is worth casting on them)
  const unarmored = inventory.length > 0 && !inventory.some(x => ARMOR.test(x.name) && !/shield/i.test(x.name)) && !/unarmored defense/i.test(t);
  const sz = t.match(/^[ \t]*size[ \t]*[:=][ \t]*(tiny|small|large|huge|gargantuan)\b/im);
  const feats = featList.length && !ftText ? featList.map(x => x.name + ' ' + x.body).join(' ') : ftText;
  if (name && name === name.toUpperCase()) name = titleCase(name);
  const featLines = (t.match(/^[ \t]*feats?\b[ \t]*[:=][^\n]+/gim) || []).map(l => l.replace(/^[^:=]*[:=]/, '').trim());     // "Feats: War Caster, Alert"
  // named features on "Label: a, b" lines (a typed sheet, Roll20's summaries): feats, features, a fighting style, maneuvers, metamagic, invocations (FEATURES reads them)
  const featNames = [];
  (t.match(/^[ \t]*(?:feats?|(?:class |other |subclass )?features?|(?:species|racial) traits?|fighting styles?|maneuvers|metamagic(?: options)?|(?:eldritch )?invocations)[ \t]*[:=][^\n]+/gim) || []).forEach(l => {
    const style = /^\s*fighting style/i.test(l);
    // a list of names ("War Caster, Alert (+5 initiative)") splits at its commas; a sentence ("Contacts. Taranis knows…", "By Popular Demand: Drek can…",
    // "Skulker ((req Dex 13): You can hide…)") is one feature, named by what comes before its first stop, colon or bracket; "NONE" is none
    const v = l.replace(/^[^:=]*[:=]/, '').trim();
    let d = 0, cur = '', parts = [];
    for (const ch of v) { if (ch === '(') d++; if (ch === ')' && d) d--; if (!d && /[,;◆•]/.test(ch)) { parts.push(cur); cur = ''; } else cur += ch; }
    parts = parts.concat([cur]).map(x => x.trim()).filter(Boolean);
    const bare = x => x.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)?/g, '').replace(/\s+/g, ' ').trim();
    const named = x => { const b = bare(x), c = b.split(/:\s+/); return /^[A-Z0-9'"]/.test(b) && b.split(' ').length <= 6 && !/[.!?](?:\s|$)/.test(b) && c.length <= 2 && (c.length < 2 || /^[A-Z]/.test(c[1])); };
    if (!parts.every(named)) parts = [bare(v).split(/[.:!?](?:\s|$)|\s[-–—]\s/)[0].trim()];
    // a short bracket is a choice ("Resilient (Constitution)", "Hunter's Prey (Colossus Slayer)"); a long one is a description and goes
    parts.forEach(x => { const br = x.match(/\(([^()]*)\)/); if (x !== bare(x) && !(br && x.replace(/\([^()]*\)\s*$/, '') !== x && br[1].split(/\s+/).length <= 3 && !/[\d+:]/.test(br[1]))) x = bare(x);
      x = x.replace(/[.:]+$/, '').trim(); if (x && x.length <= 60 && !/^(?:none|n\/?a|-+|—)$/i.test(x)) featNames.push(style ? 'Fighting Style: ' + x : x); });
  });
  const masteryLine = (t.match(/^[ \t]*weapon master(?:y|ies)[ \t]*[:=][^\n]+/im) || [''])[0];
  return { senses: textSenses(lines), feats: featLines, featNames, masteryLine, name: name.trim(),classes, scores: sc, noScore: missing, hp, ac, speed, fly, init, saveVals, saveProf, attacks, spells, slots: slots.length ? slots : null, dc: dc >= 8 ? dc : null, spellAtk: satk, resist, notes, featList, inventory, items: gearItems, coins, featuresText: feats, skills: skillsKnown ? skills : undefined, unarmored, dexM: mod(sc[1]), size: sz ? titleCase(sz[1]) : '', src: 'text' };
}

/* ---------- page layout: PDF text items -> lines ---------- */
// Some sheets (Roll20's 2024 layout) print each value ABOVE or beside its caption, in boxes, so reading a page row by row loses which
// value belongs to which label. layoutText joins the text items of a page into rows by their gaps, then puts "Label: value" lines in
// front of the page text for every caption and value it can pair by position. pages: one array of { str, x, y, w, h } per page.
const LAYOUT = {
  gapSame: 0.15,        // gap (in text heights) under which two items are one word
  gapColumn: 1,         // gap at which a new column starts (two spaces)
  capSize: 1.15,        // a caption is no taller than this times the page's usual text
  valueAbove: 14,       // a value this far above its caption (plus 0.6 of its own height) belongs to it
  valueBelow: 18,       // a value this far under a caption belongs to it
  titleBelow: 45,       // a lone title takes the value this far under it
  headerSpan: 90,       // block title searched this far above a caption
  beside: 14,           // a number this close left of a label belongs to it
};
const CAPTION = /^[A-Z][A-Z0-9&'\/.-]*(?: [A-Z0-9&'\/.-]+){0,3}$/;
function pageRows(items) {
  const rows = [];
  let cur = null, ly = 0;
  items.forEach(it => {
    if (!String(it.str).trim()) return;
    if (!cur || Math.abs(it.y - ly) > 3) { cur = []; rows.push(cur); }
    cur.push(it); ly = it.y;
  });
  return rows.map(r => {
    r.sort((a, b) => a.x - b.x);
    const h = Math.max.apply(null, r.map(i => i.h || 0)) || 8;
    let text = '', end = null, x1 = 0, ph = 0;
    r.forEach(i => {
      const g = end === null ? 0 : (i.x - end) / h, restyled = Math.abs((i.h || 0) - ph) > 0.3;     // a size change between two items is a word break
      text += end === null || /\s$/.test(text) || /^\s/.test(i.str) ? i.str : (g < LAYOUT.gapSame && !restyled ? '' : g < LAYOUT.gapColumn ? ' ' : '  ') + i.str;
      end = i.x + i.w; x1 = Math.max(x1, end); ph = i.h || 0;
    });
    return { text: text.trim(), x0: r[0].x, x1, y: r[0].y, h };
  });
}
function pairLines(rows) {
  const heights = rows.map(r => r.h).sort((a, b) => a - b), usual = heights.length ? heights[heights.length >> 1] : 8;
  const isCap = c => CAPTION.test(c.text) && /[A-Z]{2}/.test(c.text) && c.h <= usual * LAYOUT.capSize;
  const ov = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > -2;
  const cells = rows.map((r, i) => Object.assign({ i }, r)), caps = cells.filter(isCap);
  // a caption stacked over another ("ARMOR" over "CLASS") is one caption
  caps.slice().sort((a, b) => b.y - a.y).forEach(a => {
    if (a.gone) return;
    const b = caps.find(c => c !== a && !c.gone && Math.abs(c.x0 - a.x0) <= 4 && a.y > c.y && a.y - c.y <= a.h * 1.6 && a.text.split(' ').length < 3 && c.text.split(' ').length < 3);
    if (b) { a.text += ' ' + b.text; a.y = b.y; a.x1 = Math.max(a.x1, b.x1); b.gone = true; }
  });
  const live = caps.filter(c => !c.gone), used = new Set(), lines = [];
  // a number just left of its label: "-1" beside "Athletics", or one cell "+2 Saving Throw" / "15 Spell Save DC"
  const words = /^[A-Za-z][A-Za-z']*(?: [A-Za-z][A-Za-z']*){0,3}$/, unit = /^(ft|feet|lbs?|gp|sp|cp|ep|pp|hp|hours?|minutes?|rounds?|actions?)\b/i;
  const beside = [];
  cells.forEach(L => {
    if (L.gone || isCap(L)) return;
    const m = L.text.match(/^([+-]?\d{1,3}) {1,2}([A-Za-z][A-Za-z' ]*)$/);
    if (m && words.test(m[2]) && !unit.test(m[2])) { beside.push({ at: L, label: m[2], value: m[1] }); used.add(L); return; }
    if (!words.test(L.text)) return;
    const n = cells.find(N => !used.has(N) && /^[+-]?\d{1,3}$/.test(N.text) && Math.abs(N.y - L.y) <= 2 && L.x0 - N.x1 <= LAYOUT.beside && L.x0 - N.x1 >= -2);
    if (n) { used.add(n); used.add(L); beside.push({ at: L, label: L.text, value: n.text }); }
  });
  // a value above its caption (or under a lone title): each value takes its nearest caption, each caption its nearest value
  const vals = cells.filter(c => !used.has(c) && !c.gone && !isCap(c) && c.text.length <= 40 && !/\s{2}/.test(c.text));
  const paired = new Map(), claimed = new Set();
  vals.forEach(v => {
    let pick = null;
    live.forEach(c => {
      let d, under;
      if (!ov(v, c) || c.y === v.y) return;
      if (c.y < v.y) { d = v.y - c.y; under = true; if (d > LAYOUT.valueAbove + v.h * 0.6) return; }
      else { d = c.y - v.y; under = false; if (d > LAYOUT.valueBelow) return; }
      if (!pick || d < pick.d - 0.5 || (Math.abs(d - pick.d) <= 0.5 && under && !pick.under)) pick = { c, d, under };
    });
    if (pick) { const cur = paired.get(pick.c); if (!cur || pick.d < cur.d) paired.set(pick.c, { v, d: pick.d }); }
  });
  paired.forEach(p => claimed.add(p.v));
  live.filter(c => !paired.has(c)).forEach(c => {
    let pick = null;
    vals.forEach(v => { if (claimed.has(v) || !ov(v, c) || v.y >= c.y) return; const d = c.y - v.y; if (d <= LAYOUT.titleBelow && (!pick || d < pick.d)) pick = { v, d }; });
    if (pick) { pick.title = true; paired.set(c, pick); claimed.add(pick.v); }
  });
  // the title of a block ("STRENGTH" over its MODIFIER and SCORE) leads the label
  const open = live.filter(c => !paired.has(c));
  const head = at => { let t = null; open.forEach(o => { if (o !== at && o.y > at.y && o.y - at.y <= LAYOUT.headerSpan && ov(o, at) && (!t || o.y > t.y)) t = o; }); return t ? t.text + ' ' : ''; };
  const out = [];
  paired.forEach((p, c) => out.push({ i: c.i, line: titleCase((p.title ? '' : head(c)) + c.text) + ': ' + p.v.text }));
  beside.forEach(b => out.push({ i: b.at.i, line: titleCase((/saving throw/i.test(b.label) ? head(b.at) : '') + b.label) + ': ' + b.value }));
  out.sort((a, b) => a.i - b.i).forEach(o => lines.push(o.line));
  return lines;
}
function layoutText(pages) {
  const head = [], body = [];
  pages.forEach(items => {
    const rows = pageRows(items);
    pairLines(rows).forEach(l => head.push(l));
    rows.forEach(r => { if (r.text) body.push(r.text); });
  });
  return head.concat(body);
}

/* ---------- class features the War Table has rules for ---------- */
/* ---- companions and the Eldritch Cannon (docs/ai-v2.md "Summons and companions"): the creature records the War Table makes (ext.summon /
   ext.companion); tools/build-party.js uses the same ones (SheetReader.companions). Numbers from the class features; what is not modelled
   is in each note */
const petAttack = (name, dpr, toHit, range, type, extra) => Object.assign({ name, actionSlot: 0, type: 'atk', dpr, toHit, targets: 1, target: 'enemy with least HP', freq: 'at will', condition: 'default',
  ext: { range, damageType: type, magical: true } }, extra || {});
// Artillerist: Small, AC 18, 5 × artificer level HP, walks or climbs 15 ft; Force Ballista (120 ft, push 5 ft) when commanded; nothing on its own (idle 'none').
// Flamethrower and Protector are not offered (the build picks the Ballista)
function eldritchCannon(hp, toHit, dice) {
  const ballista = petAttack('Force Ballista', dice, toHit, 120, 'force');
  ballista.ext.onHit = { push: 5 };
  return { name: 'Eldritch Cannon', command: 'bonus', idle: 'none', near: 5, note: 'Flamethrower and Protector not offered',
    creature: { name: 'Eldritch Cannon', type: 'construct', hp, AC: 18, saveBonus: 0, ext: { size: 'Small', speed: 15, climb: 15, immune: ['poison', 'psychic'], condImmune: ['charmed', 'frightened', 'poisoned'] }, actions: [ballista] } };
}
// Battle Smith: AC 15, 2 + Int + 5 × artificer level HP, speed 40; Force-Empowered Rend (1d8 + PB force); Repair (2d8 + PB, 3 a day) on itself. Deflect Attack is not modelled
function steelDefender(lvl, pb, intMod) {
  return { name: 'Steel Defender', command: 'bonus', note: 'Deflect Attack not modelled',
    creature: { name: 'Steel Defender', type: 'construct', hp: 2 + intMod + 5 * lvl, AC: 15, saveBonus: 2, ext: { size: 'Medium', speed: 40, immune: ['poison'], condImmune: ['charmed', 'exhaustion', 'poisoned'],
      scores: { str: 14, dex: 12, con: 14, int: 4, wis: 10, cha: 6 }, saves: { str: 2, dex: 1 + pb, con: 2 + pb, int: -3, wis: 0, cha: -2 } },
      actions: [petAttack('Force-Empowered Rend', '1d8 + ' + pb, pb + intMod, 5, 'force'),
        { name: 'Repair', actionSlot: 0, type: 'heal', amount: '2d8 + ' + pb, target: 'self', freq: { reset: 'lr', uses: 3 }, condition: 'is under half HP', targets: 1, ext: { range: 0 } }] } };
}
// Beast Master (2024): the Beast of the Land, AC 13 + Wis, 5 + 5 × ranger level HP, speed 40, climb 40; Beast's Strike (1d8 + 2 + Wis, the ranger's spell attack),
// twice from level 11 (Bestial Fury). Not modelled: trading one of the ranger's attacks for a Beast's Strike (a command is the bonus action only), Charge
function primalCompanion(lvl, pb, wisMod) {
  return { name: 'Primal Companion', command: 'bonus', note: 'the attack-for-strike trade and Charge not modelled',
    creature: { name: 'Primal Companion', type: 'beast', hp: 5 + 5 * lvl, AC: 13 + wisMod, saveBonus: 2 + pb, ext: { size: 'Medium', speed: 40, climb: 40,
      scores: { str: 14, dex: 14, con: 15, int: 8, wis: 14, cha: 11 }, saves: { str: 2 + pb, dex: 2 + pb, con: 2 + pb, int: -1 + pb, wis: 2 + pb, cha: pb } },
      actions: [petAttack("Beast's Strike", '1d8 + ' + (2 + wisMod), pb + wisMod, 5, 'piercing', lvl >= 11 ? { targets: 2 } : null)] } };
}
/* Circle of the Stars' Starry Form (2024, as Tasha's wording; docs/ai-v2.md "Phase 13b as built"): three bonus actions on the Wild Shape pool, one
   constellation at a time (ext.starry); the buff each puts on carries its rule (Archer's strikes: its follow-up, Luminous Arrow; Chalice: healRider;
   Dragon: concMin). Twinkling Constellations (10) and Full of Stars (14) upgrade them (FEATURES: starUpgrade) */
function starryForm(f, dr, wis, atk, add) {
  const w = wis >= 0 ? ' + ' + wis : ' - ' + (-wis);
  add({ name: 'Starry Form: Archer', actionSlot: 1, condition: 'default', type: 'atk', dpr: '1d8' + w, toHit: atk, target: 'enemy with least HP',
    ext: { range: 60, damageType: 'radiant', magical: true, resource: 'Wild Shape', starry: 'archer', grantsBuff: { id: 'starry:archer', name: 'Starry Form: Archer', ext: { starry: 'archer' } } } });
  add({ name: 'Luminous Arrow', actionSlot: 1, type: 'atk', dpr: '1d8' + w, toHit: atk, target: 'enemy with least HP', ext: { range: 60, damageType: 'radiant', magical: true, requiresBuff: 'starry:archer' } });
  add({ name: 'Starry Form: Chalice', actionSlot: 1, condition: 'default', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
    ext: { range: 0, resource: 'Wild Shape', starry: 'chalice', healRider: '1d8' + w, endsOnIncap: true, wtOnly: true } });
  add({ name: 'Starry Form: Dragon', actionSlot: 1, condition: 'default', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
    ext: { range: 0, resource: 'Wild Shape', starry: 'dragon', concMin: 10, endsOnIncap: true, wtOnly: true } });
}
/* Twinkling Constellations (10): Archer and Chalice 2d8, Dragon a 20-ft fly speed with hover, the constellation may change as each turn starts;
   Full of Stars (14): Resistance to Bludgeoning, Piercing and Slashing in the form */
function starUpgrade(c, what) {
  const acts = c.actions.filter(a => a.ext && (a.ext.starry || a.ext.requiresBuff === 'starry:archer'));
  if (!acts.length) return { off: 'no Starry Form on this sheet' };
  for (const a of acts) {
    const bx = a.ext.grantsBuff ? a.ext.grantsBuff.ext : a.ext;          // the buff's own fields
    if (what === 'twinkling') {
      if (a.dpr) a.dpr = a.dpr.replace(/^1d8/, '2d8');
      if (a.ext.healRider) a.ext.healRider = a.ext.healRider.replace(/^1d8/, '2d8');
      if (a.ext.starry === 'dragon') a.ext.grantFly = 20;
    } else if (a.ext.starry) bx.resist = ['bludgeoning', 'piercing', 'slashing'];
  }
  if (what === 'twinkling') c.ext.starSwap = true;
  return 'modelled';
}
/* the Circle of the Moon Spells table (2024; from summaries of the PHB, not its text: docs/ai-v2.md "Phase 13b as built"), by druid level */
const MOON_SPELLS = [[3, 'cure wounds'], [3, 'moonbeam'], [3, 'starry wisp'], [5, 'conjure animals'], [7, 'fount of moonlight'], [9, 'mass cure wounds']];
function classFeatures(f, pb, add, ext, used) {
  const sc = f.scores, M = i => mod(sc[i]);
  const lv = n => { const c = f.classes.find(x => x.name === n); return c ? c.level : 0; };
  const sub = n => { const c = f.classes.find(x => x.name === n); return c ? c.sub || '' : ''; };
  // with a feature list on the sheet, a feature counts only if it is listed (so 2024 sheets don't get 2014 features); without one, class level decides
  // a feature by name: the feature list, or a "Features: / Feats: / Invocations:" line (featNames; found missing by the held-out sheets, docs/ai-v2.md "Phase 9")
  // (a D&D Beyond or Foundry sheet names its feats and traits in f.traits / f.feats)
  const ent = n => (f.featList || []).find(x => x.name.toLowerCase() === n) || ([].concat(f.featNames || [], f.traits || [], f.feats || []).some(x => featNorm(String(x)) === n) ? { name: n, body: '', uses: 0, reset: '' } : undefined);
  const listed = (f.featList && f.featList.length) || (f.featNames && f.featNames.length);   // a "Class Features:" line is a feature list too (docs/ai-v2.md "Phase 15")
  const has = (n, ok) => !!ok && (!listed || !!ent(n));
  const fi = lv('fighter'), bb = lv('barbarian'), ro = lv('rogue'), mo = lv('monk'), pa = lv('paladin'), ba = lv('bard');
  if (fi) {
    add({ name: 'Second Wind', actionSlot: 1, freq: { reset: 'lr', uses: fi >= 10 ? 4 : fi >= 4 ? 3 : 2, srGain: 1 }, condition: 'is under half HP', type: 'heal', amount: `1d10 + ${fi}`, target: 'self' });
    if (/champion/i.test(sub('fighter')) && fi >= 3) { ext.critRange = fi >= 15 ? 18 : 19; used.push('improved critical', 'superior critical'); }
    // Indomitable (2024): reroll a failed save + Fighter level, 1 use (2 at 13, 3 at 17) a long rest (docs/ai-v2.md "Phase 15")
    if (has('indomitable', fi >= 9)) { ext.indomitable = { uses: fi >= 17 ? 3 : fi >= 13 ? 2 : 1, bonus: fi }; used.push('indomitable'); }
    if (fi >= 11) used.push('two extra attacks');
    if (fi >= 20) used.push('three extra attacks');
    if (/battle ?master/i.test(sub('fighter'))) { if (fi >= 10) used.push('improved combat superiority'); if (fi >= 18) used.push('ultimate combat superiority'); }
  }
  if (bb) {
    const dmg = bb >= 16 ? 4 : bb >= 9 ? 3 : 2;
    const rg = ent('rage'), rx = { endsOnIncap: true, resist: ['bludgeoning', 'piercing', 'slashing'] };
    // Mindless Rage (Berserker 6): no Charmed or Frightened while raging; Persistent Rage (15): every use back on rolling Initiative once a long rest (docs/ai-v2.md "Phase 15")
    if (bb >= 6 && /berserk/i.test(sub('barbarian')) && has('mindless rage', true)) { rx.condImm = ['charmed', 'frightened']; used.push('mindless rage'); }
    if (has('persistent rage', bb >= 15)) { rx.persistent = 'Persistent Rage'; ext.resources = Object.assign(ext.resources || {}, { 'Persistent Rage': { uses: 1, reset: 'lr' } }); used.push('persistent rage'); }
    add({ name: 'Rage', actionSlot: 1, freq: { reset: 'lr', uses: rg && rg.uses ? rg.uses : bb >= 17 ? 6 : bb >= 12 ? 5 : bb >= 6 ? 4 : bb >= 3 ? 3 : 2, srGain: 1 }, condition: 'not used yet', type: 'buff', target: 'self',
      buff: { duration: 'entire encounter', damage: String(dmg) }, ext: rx });
    used.push('rage');
    if (bb >= 2) { add({ name: 'Reckless Attack', actionSlot: 5, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Attacks and is attacked with Advantage' } }); used.push('reckless attack'); }
    if (ent('frenzy') && bb >= 3) { ext.frenzy = true; used.push('frenzy'); }       // Berserker: the first hit each turn while raging adds Rage-damage d6s
    if (has('danger sense', bb >= 2)) { ext.dexSaveAdvantage = true; used.push('danger sense'); }
    if (has('feral instinct', bb >= 7)) { ext.initAdvantage = true; used.push('feral instinct'); }
    if (has('brutal critical', bb >= 9)) { ext.brutalCritical = bb >= 17 ? 3 : bb >= 13 ? 2 : 1; used.push('brutal critical'); }
    if (has('relentless rage', bb >= 11)) { ext.relentlessRage = { hp: 2 * bb }; used.push('relentless rage'); }
  }
  const dr = lv('druid');
  if (dr >= 2 && has('wild shape', true)) {      // docs/ai-v2.md "Phase 13"
    const moon = dr >= 3 && /moon/i.test(sub('druid'));
    const ws = { kind: 'wild', level: dr, moon, temp: moon ? 3 * dr : dr, minAC: moon ? 13 + M(4) : 0 };
    // Beast Spells (18) and Archdruid's Evergreen Wild Shape (20) (docs/ai-v2.md "Phase 15")
    if (has('beast spells', dr >= 18)) { ws.beastSpells = true; used.push('beast spells'); }
    if (has('archdruid', dr >= 20)) { ws.evergreen = true; used.push('archdruid'); }
    // Circle of the Moon (docs/ai-v2.md "Phase 13b as built"): its circle spells are cast in a beast form; Improved Circle Forms (6) lets a form's
    // attacks deal Radiant in place of their type and adds the Wis modifier to its Con saves
    if (moon) {
      ws.moonSpells = MOON_SPELLS.filter(x => dr >= x[0]).map(x => x[1]);
      if (has('improved circle forms', dr >= 6)) { ws.radiant = true; ws.conWis = M(4); used.push('improved circle forms'); }
    }
    // Circle of the Stars: Starry Form spends Wild Shape's uses, so both draw on one pool (one back on a short rest, all on a long rest)
    const stars = dr >= 3 && /stars/i.test(sub('druid')) && has('starry form', true), wsUses = dr >= 17 ? 4 : dr >= 6 ? 3 : 2;
    if (stars) ext.resources = Object.assign(ext.resources || {}, { 'Wild Shape': { uses: wsUses, reset: 'lr', srGain: 1 } });
    add(Object.assign({ name: 'Wild Shape', actionSlot: 1, condition: 'default', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
      ext: Object.assign({ wtOnly: true, shape: ws }, stars ? { resource: 'Wild Shape' } : null) }, stars ? null : { freq: { reset: 'lr', uses: wsUses } }));
    used.push('wild shape');
    if (moon) used.push('circle forms');
    if (stars) { starryForm(f, dr, M(4), f.spellAtk !== null && f.spellAtk !== undefined ? f.spellAtk : pb + M(4), add, ext); used.push('starry form'); }
  }
  if (ro) {
    ext.sneakAttack ={ dice: `${Math.ceil(ro / 2)}d6` };
    used.push('sneak attack');
    if (has('cunning action', ro >= 2)) { add({ name: 'Cunning Action: Hide', actionSlot: 1, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { successChance: 0.75 } }); used.push('cunning action'); }
    if (has('uncanny dodge', ro >= 5)) { add({ name: 'Uncanny Dodge', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { react: { roll: true } } }); used.push('uncanny dodge'); }
    if (ro >= 3 && ent('steady aim')) { ext.steadyAim = true; used.push('steady aim'); }
    // Soulknife: the Psychic Blades are in no attack table unless the sheet lists them
    if (ro >= 3 && /soulknife/i.test(sub('rogue')) && !f.attacks.some(a => /psychic blade/i.test(a.name))) {
      const dx = Math.max(M(1), M(0)), plus = dx ? ` ${dx < 0 ? '-' : '+'} ${Math.abs(dx)}` : '';
      f.attacks.push({ name: 'Psychic Blade', toHit: dx + pb, dmg: '1d6' + plus, type: 'psychic', range: 5 });
      add({ name: 'Second Psychic Blade', actionSlot: 1, type: 'atk', dpr: '1d4' + plus, toHit: dx + pb, target: 'enemy with least HP', ext: { range: 60, damageType: 'psychic', afterAttack: true } });
      used.push('psychic blades');
    }
    if (/assassin/i.test(sub('rogue')) && ro >= 3) {
      // Assassinate: Advantage on Initiative and on attacks against anyone who has not acted in round 1, plus extra damage (the roster rogue's numbers)
      ext.assassinate = true; ext.initAdvantage = true; ext.sneakAttack.assassinate = ro; used.push('assassinate');
      add({ name: 'Assassinate (round 1)', actionSlot: -3, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Attacks with Advantage', damage: ro }, ext: { wtSkip: true } });
    }
  }
  // Warlock: Pact of the Celestial's Healing Light is a pool of d6s (1 + level of them, up to the Charisma modifier per use)
  const wlk = lv('warlock');
  if (wlk) {
    used.push('pact magic');
    ['agonizing blast', 'repelling blast'].forEach(n => { if (ent(n) || (!(f.featList && f.featList.length) && new RegExp(n, 'i').test(f.featuresText || ''))) used.push(n); });   // Eldritch Blast picks them up in build
    if (wlk >= 3 && (ent('healing light') || (!(f.featList && f.featList.length) && /celestial/i.test(sub('warlock'))))) {
      const dice = 1 + wlk, per = Math.max(1, M(5));
      add({ name: 'Healing Light', actionSlot: 1, freq: { reset: 'lr', uses: dice }, condition: 'ally under half HP', type: 'heal', amount: `${per}d6`, target: 'ally with the least HP', ext: { range: 60, pool: { dice, die: 6, maxPer: per } } });
      used.push('healing light');
    }
  }
  // species and feats the engine has a rule for (only when the sheet lists them)
  if (ent('healing hands')) { add({ name: 'Healing Hands', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'ally under half HP', type: 'heal', amount: `${pb}d4`, target: 'ally with the least HP', ext: { range: 5 } }); used.push('healing hands'); }
  // Celestial Revelation: the form the sheet names (Heavenly Wings if none); its extra damage is once a turn (ext.traits in FEATURES)
  if (ent('lucky')) { ext.luck = pb; used.push('lucky'); }
  // Fey Touched and Magic Initiate give spells (Misty Step, a cantrip, a 1st-level spell) that the sheet's spell list already carries; their one free cast a day is not modelled (they cost a slot here)
  if (ent('fey touched')) used.push('fey touched');
  if (ent('magic initiate') || ent('magic initiate (feat)')) used.push('magic initiate');
  if (ent('elven accuracy')) { ext.elvenAccuracy = true; used.push('elven accuracy'); }
  // War Caster: advantage on concentration saves, wherever the sheet names it (feature list, D&D Beyond or Foundry feats, a "Feats:" line)
  const named = [].concat((f.featList || []).map(x => x.name), f.traits || [], f.feats || [], f.features || [], f.featuresText || '');
  if (named.some(n => /\bwar caster\b/i.test(String(n)))) { ext.warCaster = true; used.push('war caster'); }
  if (mo) {
    const die = mo >= 17 ? 'd12' : mo >= 11 ? 'd10' : mo >= 5 ? 'd8' : 'd6', dm = Math.max(M(0), M(1));
    if (mo >= 2) ext.resources = Object.assign(ext.resources || {}, { 'Focus Points': { uses: mo, reset: 'sr' } });
    if (!f.attacks.some(a => /unarmed/i.test(a.name))) f.attacks.push({ name: 'Unarmed Strike', toHit: dm + pb, dmg: `1${die} + ${dm}`, type: 'bludgeoning', range: 5 });
    add({ name: 'Martial Arts (bonus strike)', actionSlot: 1, type: 'atk', dpr: `1${die} + ${dm}`, toHit: dm + pb, target: 'enemy with least HP', ext: { range: 5, damageType: 'bludgeoning' } });
    const anyType = has('deflect energy', mo >= 13);                              // Deflect Energy (13): any damage type (docs/ai-v2.md "Phase 15")
    if (anyType) used.push('deflect energy');
    if (mo >= 3) add({ name: 'Deflect Attacks', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageReduction: `1d10 + ${M(1) + mo}` }, ext: { react: Object.assign({ roll: true, redirect: { resource: 'Focus Points', cost: 1, dice: `2${die} + ${M(1)}`, dc: 8 + pb + M(1) } }, anyType ? {} : { types: ['bludgeoning', 'piercing', 'slashing'] }) } });
    // Disciplined Survivor (14): a failed save rerolled for a Focus Point; Perfect Focus (15): Initiative brings the points up to 4; Superior Defense (18): 3 points, resistance to all but Force
    if (has('disciplined survivor', mo >= 14)) { ext.indomitable = { res: 'Focus Points', cost: 1, bonus: 0, name: 'Disciplined Survivor' }; used.push('disciplined survivor'); }
    if (has('perfect focus', mo >= 15) && ext.resources && ext.resources['Focus Points']) { ext.resources['Focus Points'].topUpOnInit = 4; used.push('perfect focus'); }
    if (has('superior defense', mo >= 18)) {
      add({ name: 'Superior Defense (3 Focus Points)', actionSlot: 5, type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
        ext: { resource: 'Focus Points', resourceCost: 3, endsOnIncap: true, resist: ['acid', 'bludgeoning', 'cold', 'fire', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'] } });
      used.push('superior defense');
    }
    if (mo >= 17 && /open hand/i.test(sub('monk')) && has('quivering palm', true)) {
      add({ name: 'Quivering Palm (4 Focus Points)', actionSlot: 0, type: 'atk', useSaves: true, toHit: 8 + pb + M(4), halfOnSave: true, dpr: '10d12', target: 'enemy with highest DPR',
        ext: { range: 5, saveAbility: 'con', damageType: 'force', resource: 'Focus Points', resourceCost: 4 } });
      used.push('quivering palm');
    }
    if (mo >= 10) used.push('heightened focus');                                  // Flurry of Blows' three strikes (below); Patient Defense's temporary HP is not modelled
    if (mo >= 2) add({ name: 'Patient Defense (1 Focus Point)', actionSlot: 1, condition: 'is under half HP', type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Is attacked with Disadvantage' }, ext: { resource: 'Focus Points' } });
  }
  // Goliath's Stone's Endurance: a reaction that cuts one hit's damage (dice and uses as the sheet states them)
  const se = ent("stone's endurance") || ent('stone’s endurance');
  if (se) {
    const dd = se.body.match(/reduce the damage (?:taken )?by (\d+d\d+(?:\s*\+\s*\d+)?)/i);
    add({ name: "Stone's Endurance", actionSlot: 4, freq: { reset: se.reset || 'lr', uses: se.uses || pb }, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageReduction: dd ? dd[1].replace(/\s*\+\s*/, ' + ') : `1d12 + ${M(2)}` } });
    used.push("stone's endurance");
  }
  const tr = (f.traits || []).join('|') + '|' + (f.featuresText || '');
  if (/nimble escape|cunning action/i.test(tr)) ext.bonusDisengage = true;
  if (pa) add({ name: 'Lay on Hands', actionSlot: 1, freq: { reset: 'lr', uses: 5 * pa }, condition: 'ally under half HP', type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, pool: { dice: 5 * pa, die: 1, maxPer: 5 * pa } } });
  // Artificer (Artillerist): the Eldritch Cannon, a creature (docs/ai-v2.md "Summons and companions"): made with an action once a long rest (a slot
  // otherwise, not modelled), it fires its Force Ballista when its artificer spends a bonus action commanding it, and can be shot at and destroyed.
  // The plain export keeps the old stand-in, a Force Ballista bonus attack (ext.wtSkip: the War Table has the cannon itself)
  const ar = lv('artificer');
  if (ar >= 3 && /artillerist/i.test(sub('artificer'))) {
    const hit = pb + M(3), dice = ar >= 9 ? '3d8' : '2d8';
    add({ name: 'Eldritch Cannon (create)', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: '1 round' },
      ext: { range: 0, wtOnly: true, magical: true, summon: eldritchCannon(5 * ar, hit, dice) } });
    add({ name: 'Force Ballista', actionSlot: 1, type: 'atk', dpr: dice, toHit: hit, target: 'enemy with least HP', ext: { range: 120, damageType: 'force', onHit: { push: 5 }, magical: true, wtSkip: true } });
    used.push('eldritch cannon');
  }
  // Artificer (Battle Smith): the Steel Defender; Ranger (Beast Master): the Primal Companion (Beast of the Land). Each at its owner's side all day,
  // acting right after it, and only Dodging unless its owner spends a bonus action commanding it (ext.companion)
  const pets = [];
  if (ar >= 3 && /battle ?smith/i.test(sub('artificer'))) { pets.push(steelDefender(ar, pb, M(3))); used.push('steel defender'); }
  const rg = lv('ranger');
  if (rg >= 3 && /beast ?master/i.test(sub('ranger'))) { pets.push(primalCompanion(rg, pb, M(4))); used.push('primal companion'); }
  if (pets.length) ext.companion = pets.length === 1 ? pets[0] : pets;
  if (ba) {
    const die = ba >= 15 ? 'd12' : ba >= 10 ? 'd10' : ba >= 5 ? 'd8' : 'd6';
    // Valor's Combat Inspiration (3): the die adds to the damage too; Superior Inspiration (18): up to 2 uses on Initiative (docs/ai-v2.md "Phase 15")
    const valor = ba >= 3 && /valou?r/i.test(sub('bard')) && has('combat inspiration', true), sup = has('superior inspiration', ba >= 18);
    add({ name: 'Bardic Inspiration', actionSlot: 1, freq: { reset: ba >= 5 ? 'sr' : 'lr', uses: Math.max(1, M(5)) }, type: 'buff', target: 'ally with the highest DPR', buff: Object.assign({ duration: 'until next attack made', toHit: '1' + die }, valor ? { damage: '1' + die } : null), ext: Object.assign({ range: 60 }, sup ? { topUp: 2 } : null) });
    if (ba >= 5) used.push('font of inspiration');                     // the short-rest reset above
    if (valor) used.push('combat inspiration');
    if (sup) used.push('superior inspiration');
  }
  // Wizard: Bladesong (a Bladesinger who wears no armor or shield) and Arcane Recovery (a short rest, so it only matters between fights: the engine restores slots through spellbook.recovery)
  const wz = lv('wizard'), out = { fi, bb, ro, mo, pa, wz };
  if (wz >= 3 && /bladesing/i.test(sub('wizard')) && has('bladesong', true) && f.unarmored !== false) {
    const im = Math.max(1, M(3));
    add({ name: 'Bladesong', actionSlot: 1, freq: { reset: 'lr', uses: im }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', ac: im }, ext: { speedBonus: 10, concBonus: M(3), endsOnIncap: true } });
    out.bladesong = M(3);
    used.push('bladesong');
  }
  if (wz && has('arcane recovery', wz >= 1)) {
    out.recovery = { levels: Math.ceil(wz / 2), maxSlot: 5, restores: [] };
    if (out.bladesong !== undefined) out.recovery.restores.push('bladesong');   // "You regain one expended use when you use Arcane Recovery"
    used.push('arcane recovery');
  }
  return out;
}

/* ---------- the creature ---------- */
function build(f, opts) {
  opts = opts || {};
  const notes = (f.notes || []).slice();
  if (!f.classes || !f.classes.length) { f.classes = [{ name: 'fighter', level: 1, sub: '' }]; notes.push("Couldn't tell the class; set it on the sheet."); }
  f.classes.forEach(c => { if (!CLASSES[c.name]) notes.push(`${titleCase(c.name)}: not a class it knows; no class features added.`); });
  const level = Math.min(20, f.classes.reduce((t, c) => t + c.level, 0));
  const pb = pbOf(level), sc = f.scores, M = i => mod(sc[i]);
  const main = f.classes.slice().sort((a, b) => b.level - a.level)[0];
  const saveProf = f.saveProf && f.saveProf.length ? f.saveProf : ((CLASSES[f.classes[0].name] || {}).saves || []);
  const saves = {};
  ABS.forEach((k, i) => { saves[k] = f.saveVals && f.saveVals[k] !== undefined ? f.saveVals[k] : M(i) + (saveProf.includes(k) ? pb : 0); });
  const hp = f.hp || (() => { notes.push('No hit points found; used the class average.'); return Math.max(1, Math.round((5 + M(2)) * level + 3)); })();
  let ac = f.ac || (() => { notes.push('No AC found; used 10 + Dex.'); return 10 + M(1); })();
  const id = opts.id || 'pc-' + Math.random().toString(36).slice(2, 10);
  let n = 0;
  const aid = () => `${id}-a${++n}`;
  const actions = [];
  const add = a => actions.push(Object.assign({ freq: 'at will', condition: 'default', targets: 1 }, a, { id: aid() }));
  const ext = { speed: f.speed || 30, initBonus: f.init !== null && f.init !== undefined ? f.init : M(1), saves };
  // the scores the sheet gives (docs/ai-v2.md "Lowered scores, …"); one it doesn't give (f.noScore: 10 was used) is left out, and the engine estimates it
  ABS.forEach((k, i) => { if (typeof sc[i] === 'number' && (f.noScore || []).indexOf(k) < 0) { ext.scores = ext.scores || {}; ext.scores[k] = sc[i]; } });
  if (f.unarmored) { ext.unarmored = true; ext.dexMod = f.dexM; }     // wears no armor: Mage Armor (13 + Dex) may be worth casting
  if (f.fly) ext.fly = f.fly;
  // the readers' own keys (dark, blind…) or the long names (the "convert with Claude" facts)
  Object.keys(f.senses || {}).forEach(k => { const key = SENSE_KEY[k.toLowerCase()] || k, ft = +f.senses[k] || 0; if (ft > 0 && Object.values(SENSE_KEY).includes(key)) addSense(ext, key, ft); });
  if (f.resist && f.resist.length) ext.resist = Array.from(new Set(f.resist));
  const athl = M(0) + (!f.skills || f.skills.includes('athletics') ? pb : 0), acro = M(1) + (f.skills && f.skills.includes('acrobatics') ? pb : 0);
  if (f.size) ext.size = f.size;
  ext.athletics = athl; ext.escapeBonus = Math.max(athl, acro);
  ext.grappleDC = 8 + M(0) + pb;                      // Unarmed Strike: Grapple and Shove (docs/ai-v2.md "Phase 11")

  const used = [];
  const cf = classFeatures(f, pb, add, ext, used);
  // magic items: which ones work (attunement), then the weapon ones on the attack list; the rest after the spells (applyItems)
  const itemList = (f.items || f.inventory || []).slice();
  (f.attacks || []).forEach(a => { const d = itemDef(a.name); if (d && d.rider && !itemList.some(x => d.re.test(typeof x === 'string' ? x : x.name))) itemList.push({ name: a.name, qty: 1 }); });   // "Flame Tongue Longsword" on the attack list only
  const its = itemsOf(itemList, f.classes.map(c => c.name));
  splitThrown(f);
  weaponItems(its.active, f.attacks);
  weaponMasteries(f, notes);
  // weapon attacks: the best melee and the best ranged one lead; the rest stay War Table alternatives
  // Pact of the Blade's extra attacks (2024: Thirsting Blade two, Devouring Blade three, both from level 5 and 12)
  const invText = String(f.featuresText || '') + ' ' + (f.featList || []).map(x => x.name).join(' ') + ' ' + (f.featNames || []).join(' ');
  const pact = lv(f, 'warlock') >= 12 && /devouring blade/i.test(invText) ? 3 : lv(f, 'warlock') >= 5 && /thirsting blade|devouring blade/i.test(invText) ? 2 : 1;
  // Extra Attack: the five martial classes at 5, a Battle Smith or Armorer at 5, Valor and Swords bards and Bladesingers at 6 (that class's level),
  // or a sheet that lists "Extra Attack" among its features
  const subAt = (re, n) => f.classes.some(c => re.test(c.sub || '') && c.level >= n);
  const extraNamed = /(?:^|[^a-z])extra attack\b/i.test(invText) && !/\bextra attack\b[^.\n]{0,40}\b(?:at|from) (?:level|\d)/i.test(invText);
  const extra = pact > 1 && !(cf.fi >= 11) ? pact : cf.fi >= 20 ? 4 : cf.fi >= 11 ? 3 : (cf.fi >= 5 ||cf.bb >= 5 || cf.pa >= 5 || cf.mo >= 5 || lv(f, 'ranger') >= 5 ||
    subAt(/battle ?smith|armou?rer/i, 5) || subAt(/valor|swords|bladesing/i, 6) || extraNamed) ? 2 : 1;
  const avg = d => String(d).split(/\s*([+-])\s*/).reduce((s, p, i, arr) => { if (i % 2) return s; const sign = i && arr[i - 1] === '-' ? -1 : 1; const dm = p.match(/^(\d*)d(\d+)$/); return s + sign * (dm ? (+dm[1] || 1) * (+dm[2] + 1) / 2 : +p || 0); }, 0);
  // a spell's row in the weapons table ("Shocking Grasp (Magic Initiate)") is the spell, not a weapon
  const spellRow = a => { const n = String(a.name).replace(/\s*\(.*$/, '').toLowerCase().replace(/[’‘]/g, "'").trim(), c = canonSpell(n); return !!c && c.key === n; };
  const atks = (f.attacks || []).filter(a => a.dmg && !spellRow(a) && !/^[^(]*\)/.test(a.name)).map(a => {
    // Bladework: a Bladesinger's weapon attacks use Intelligence when it beats the ability the sheet used
    if (cf.bladesong === undefined || a.range > 10) return a;
    const d = cf.bladesong - (a.toHit - pb);
    return d > 0 ? Object.assign({}, a, { toHit: a.toHit + d, dmg: a.dmg.replace(/(?:\s*\+\s*(\d+))?$/, (m, n) => ` + ${(+n || 0) + d}`).replace(/^\s+/, '') }) : a;
  });
  const melee = atks.filter(a => a.range <= 10).sort((a, b) => avg(b.dmg) * (20 + b.toHit) - avg(a.dmg) * (20 + a.toHit));
  const ranged = atks.filter(a => a.range > 10).sort((a, b) => avg(b.dmg) * (20 + b.toHit) - avg(a.dmg) * (20 + a.toHit));
  const isCaster = CLASSES[main.name] && (CLASSES[main.name].cast === 1 || main.name === 'warlock');
  let lead = null;
  const wActs = [];                                                      // each weapon action with the sheet row it came from (FEATURES reads the weapon's properties)
  const score = a => a ? avg(a.dmg) * (20 + a.toHit) : -1;
  const best = score(ranged[0]) > score(melee[0]) * 1.05 ? ranged[0] : melee[0] || ranged[0];
  [].concat(melee, ranged).forEach((a, i) => {
    const primary = a === best;
    const w = { name: `${a.name}${extra > 1 ? ` ×${extra}${primary ? ' (Extra Attack)' : ''}` : ''}`, actionSlot: 0, type: 'atk', dpr: a.dmg, toHit: a.toHit, targets: extra, target: 'enemy with least HP',
      ext: { range: a.range, damageType: a.type || undefined } };
    const lr = longOf(a);
    if (lr) w.ext.longRange = lr;                                       // its long range (Disadvantage past the normal one)
    if (!w.ext.damageType) delete w.ext.damageType;
    if (a.magic) w.ext.magical = true;                                  // a magic weapon (its +N is in the numbers already)
    if (a.slay) w.ext.slay = JSON.parse(JSON.stringify(a.slay));        // extra dice (and a save) against one creature type
    if (a.mix) { w.ext.damageType = a.mix.map(p => p[0]).join(' + '); w.ext.damageMix = a.mix.map(p => p.slice()); }   // Flame Tongue's fire on top
    if (a.mastery === 'vex') w.ext.onHit = { vex: true };               // weapon mastery, as the class roster models it
    else if (a.mastery === 'slow') w.ext.onHit = { slow: 10 };
    else if (a.mastery === 'push') w.ext.onHit = { push: 10 };
    else if (a.mastery === 'topple') w.ext.onHit = { topple: { dc: 8 + pb + Math.max(0, a.toHit - pb) } };               // Con save or Prone (the DC uses the attack's ability modifier)
    else if (a.mastery === 'graze') w.ext.onHit = { graze: Math.max(1, a.toHit - pb) };                                  // the ability modifier, on a miss
    else if (a.mastery === 'cleave') w.ext.onHit = { cleave: true };
    else if (a.mastery === 'sap') w.riderEffect = { dc: 99, buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' } };
    else if (a.mastery === 'nick' && a.range <= 10) {                                                                    // the second light weapon's attack comes with the Attack action
      const LIGHT = /dagger|scimitar|short ?sword|hand ?axe|sickle|light hammer|\bclub\b/i, off = melee.find(m => m !== a && LIGHT.test(m.name)) || a;
      w.ext.nick = { name: `${off.name} (Nick)`, dpr: String(off.dmg).split(/\s*\+\s*/).filter(p => /d\d/i.test(p)).join(' + ') || '1', toHit: off.toHit };
    }
    if (cf.ro) { w.dpr = `${a.dmg} + ${ext.sneakAttack.dice}`; w.ext.wtDpr = a.dmg; w.ext.sneak = true; }
    if (!primary || (isCaster && f.spells && f.spells.length)) w.ext.wtOnly = true;
    add(w);
    wActs.push({ act: actions[actions.length - 1], row: a });
    if (primary) lead = actions[actions.length - 1];
  });
  // feats, fighting styles and the class features in the catalog (FEATURES, docs/ai-v2.md "Phase 9"): on the weapon actions, before the variants below copy the lead
  const fx = { f, pb, M, lv: n => lv(f, n), sub: n => ((f.classes.find(c => c.name === n) || {}).sub || ''), level, ext, add, actions, wActs, melee, ranged, lead, used, notes, aid, named: namedFeatures(f), ledger: [] };
  applyFeatures(fx, 'weapons');
  // Cunning Strike (Rogue 5, 2024): a Sneak Attack die less for a rider on the hit: Trip (Dex save or Prone), Poison (Con save or Poisoned) or Withdraw (half a move, no opportunity attacks)
  if (cf.ro >= 5 && lead && lead.ext.sneak && (!(f.featList && f.featList.length) || f.featList.some(x => /^cunning strike/i.test(x.name)))) {
    const dc = 8 + M(1) + pb;
    const mk = (nm, buff, sv, extra) => add(Object.assign(JSON.parse(JSON.stringify(lead)), { name: `Cunning Strike: ${nm} (${lead.name.replace(/ \(Extra Attack\)/, '')})`, riderEffect: { dc, buff }, ext: Object.assign({}, lead.ext, { sneakLess: 1, riderSave: sv, wtOnly: true }, extra) }));
    mk('Trip', { duration: '1 round', condition: 'Is attacked with Advantage' }, 'dex', { prone: true });
    mk('Poison', { duration: 'repeat the save each round', condition: 'Poisoned' }, 'con');
    // Withdraw: no save, half a move without opportunity attacks after the hit (ai-v2-turn.js, encounter.js stepBack)
    add(Object.assign(JSON.parse(JSON.stringify(lead)), { name: `Cunning Strike: Withdraw (${lead.name.replace(/ \(Extra Attack\)/, '')})`, ext: Object.assign({}, lead.ext, { sneakLess: 1, withdraw: true, wtOnly: true }) }));
    used.push('cunning strike', 'cunning strike poison', 'cunning strike trip', 'cunning strike withdraw');
    // Devious Strikes (Rogue 14, 2024; docs/ai-v2.md "Phase 15"): Knock Out (6 dice: Con save or Unconscious, a save each turn, ends on damage) and Obscure (3 dice: Dex save or Blinded to the end of its next turn)
    if (cf.ro >= 14 && (!(f.featList && f.featList.length) && !(f.featNames && f.featNames.length) || namedFeatures(f).some(x => /^devious strikes?/.test(x.key)))) {
      mk('Knock Out', { duration: 'repeat the save each round', condition: 'Unconscious' }, 'con', { sneakLess: 6, endsOnDamage: true });
      mk('Obscure', { duration: '1 round', condition: 'Blinded' }, 'dex', { sneakLess: 3 });
      used.push('devious strikes');
    }
  }
  if (cf.fi >= 2 && lead) add(Object.assign(JSON.parse(JSON.stringify(lead)), { name: `Action Surge (${extra > 1 ? extra + ' more attacks' : 'one more attack'})`, actionSlot: 1, freq: { reset: 'sr', uses: cf.fi >= 17 ? 2 : 1 }, ext: Object.assign({}, lead.ext, { wtOnly: undefined }) }));
  if (cf.mo >= 2 && lead) {
    const wis = M(4), dc = 8 + pb + wis;
    if (cf.mo >= 5) add(Object.assign(JSON.parse(JSON.stringify(lead)), { name: `Stunning Strike (${lead.name.replace(/ \(Extra Attack\)/, '')}, 1 Focus Point)`, condition: 'is available', target: 'enemy with highest DPR',
      riderEffect: { dc, buff: { duration: '1 round', condition: 'Stunned' } }, ext: Object.assign({}, lead.ext, { riderSave: 'con', resource: 'Focus Points' }) }));
    if (f.classes.some(c => c.name === 'monk' && /element/i.test(c.sub))) {
      const att = { name: 'Elemental Attunement (1 Focus Point)', actionSlot: -3, type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { resource: 'Focus Points' } };
      add(att);
      const attId = actions[actions.length - 1].id;
      actions[actions.length - 1].ext.grantsBuff = { id: attId, name: 'Elemental Attunement' };
      // reach 15 ft and a 10-ft push while attuned: ahead of the plain strikes
      actions.splice(actions.indexOf(lead), 0, Object.assign(JSON.parse(JSON.stringify(lead)), { id: aid(), name: `Elemental Strikes (${lead.name.replace(/ \(Extra Attack\)/, '')}, 15 ft, push)`,
        ext: Object.assign({}, lead.ext, { range: 15, requiresBuff: attId, onHit: { push: 10 } }) }));
    }
  }
  if (cf.mo >= 2) add({ name: 'Flurry of Blows (1 Focus Point)', actionSlot: 1, ext: { resource: 'Focus Points' }, type: 'atk', dpr: `1${cf.mo >= 17 ? 'd12' : cf.mo >= 11 ? 'd10' : cf.mo >= 5 ? 'd8' : 'd6'} + ${Math.max(M(0), M(1))}`, toHit: Math.max(M(0), M(1)) + pb, targets: cf.mo >= 10 ? 3 : 2, target: 'enemy with least HP' });
  if (cf.mo >= 2) Object.assign(actions[actions.length - 1].ext, { range: 5, damageType: 'bludgeoning' });
  if (!actions.some(a => a.actionSlot === 0 && a.type === 'atk' && !(a.ext && a.ext.wtOnly)) && !(f.spells && f.spells.length)) {
    const sm = Math.max(M(0), cf.mo ? M(1) : -9);
    add({ name: 'Unarmed Strike', actionSlot: 0, type: 'atk', dpr: cf.mo ? `1${cf.mo >= 5 ? 'd8' : 'd6'} + ${sm}` : String(Math.max(1, 1 + sm)), toHit: sm + pb, targets: extra, target: 'enemy with least HP', ext: { range: 5, damageType: 'bludgeoning' } });
    notes.push('No weapon attacks found; gave it an unarmed strike. Add its weapons on the sheet.');
  }

  if (extra > 1) used.push('extra attack');
  sheetNotes(f, used, actions, its.active.map(x => x.item.name.toLowerCase())).forEach(x => notes.push(x));

  // spells
  let ownSpell = null;                                                   // the spell DC, attack and modifier (a staff's spells use them)
  const SD = root.SpellData || {}, spellAction = root.StatblockParser && root.StatblockParser._internals.spellAction;
  const casters = f.classes.filter(c => CLASSES[c.name] && CLASSES[c.name].cast);
  // 2024: always prepared, whether or not the sheet lists them (Paladin's Smite from level 2, Favored Enemy from level 1)
  const always = [];
  const clv = n => (f.classes.find(c => c.name === n) || {}).level || 0;
  if (clv('paladin') >= 2) always.push('divine smite');
  if (clv('ranger') >= 1) always.push("hunter's mark");
  for (const s of always) if (!(f.spells || []).some(x => { const c = canonSpell(x); return (c ? c.key : String(x).toLowerCase().trim()) === s; })) f.spells = (f.spells || []).concat([s]);
  if (f.spells && f.spells.length && spellAction) {
    const ab = (CLASSES[(casters.slice().sort((a, b) => b.level - a.level)[0] || main).name] || {}).ab || 'int';
    const m = M(ABS.indexOf(ab));
    const sctx = { dc: f.dc || 8 + pb + m, atk: f.spellAtk !== null && f.spellAtk !== undefined ? f.spellAtk : pb + m, mod: m, cantripDice: level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1 };
    ownSpell = sctx;
    let slots = f.slots;
    let reset = 'lr';
    const wl = casters.find(c => c.name === 'warlock');
    if (!slots) {
      let cl = 0;
      casters.forEach(c => { const k = CLASSES[c.name].cast; if (k === 1) cl += c.level; else if (k === 0.5) cl += CLASSES[c.name].roundUp ? Math.ceil(c.level / 2) : Math.floor(c.level / 2); });
      f.classes.forEach(c => { if (THIRD.test(c.sub) && (c.name === 'fighter' || c.name === 'rogue')) cl += Math.floor(c.level / 3); });
      if (casters.length === 1 && CLASSES[casters[0].name].cast === 0.5) cl = Math.ceil(casters[0].level / 2);   // a single-class paladin, ranger or artificer
      const third = f.classes.length === 1 && THIRD.test(f.classes[0].sub || '') ? f.classes[0].level : 0;   // a single-class Eldritch Knight or Arcane Trickster: its own table
      if (third >= 3) slots = THIRD_SLOTS[Math.min(20, third)].slice();
      else slots = (SLOTS[Math.min(20, cl)] || []).slice();
      if (wl) { const p = PACT(wl.level); if (!cl) reset = 'sr'; slots[p.lvl - 1] = (slots[p.lvl - 1] || 0) + p.n; if (cl) notes.push('Pact slots are added to the regular slots and come back on a long rest.'); }
    }
    slots = Array.from({ length: 9 }, (x, i) => +(slots[i] || 0));
    const top = slots.reduce((t, s, i) => s ? i + 1 : t, 0);
    // Mystic Arcanum (Warlock 11/13/15/17): one spell of each level 6-9 cast once a long rest without a slot (ext.freeCast on its own pool; docs/ai-v2.md "Phase 15")
    const arcTop = wl && wl.level >= 11 ? (wl.level >= 17 ? 9 : wl.level >= 15 ? 8 : wl.level >= 13 ? 7 : 6) : 0, arcanum = {};
    const out = [], skipped = [], unknown = [];
    f.spells.forEach((nm0, i) => {
      const cn = canonSpell(nm0), nm = cn ? cn.key : String(nm0).toLowerCase().trim(), d = CUSTOM[nm] ? null : SD[nm], src = cn ? cn.source : '';   // CUSTOM wins: a sheet's Counterspell keeps its own build
      if (!d && CUSTOM[nm]) {
        if (CUSTOM[nm].level <= top) { const cs = Object.assign(JSON.parse(JSON.stringify(CUSTOM[nm])), { name: titleSmall(nm), id: `${id}-s${i + 1}` }); if (cs.useSaves) cs.toHit = sctx.dc; if (nm === 'green-flame blade') greenFlame(cs, melee[0], level, m); if (nm === 'booming blade' || nm === 'true strike' || nm === 'shillelagh') weaponCantrip(cs, nm, melee[0], level, sctx); if (src) cs.ext = Object.assign({}, cs.ext, { source: titleCase(src) }); out.push(cs); }
        return;
      }
      // an unknown name; "Elven lineage cant…" is a feature's slot, not a name
      if (!d) { const why = (root.SpellUnmodelled || {})[nm]; if (!cn) { if (!/\b(?:lineage|cant|cantrip|spell|feat|innate)\b/i.test(nm0)) unknown.push(titleCase(nm0)); } else if ((root.SpellNoCombat || []).indexOf(nm) < 0) skipped.push(titleCase(nm0) + (why ? ` (${why})` : '')); return; }   // a spell with no combat effect says nothing
      const arc = d.L >= 6 && d.L <= arcTop && !arcanum[d.L] ? `Mystic Arcanum (level ${d.L})` : '';
      if (arc) arcanum[d.L] = arc;
      if (d.L > top && d.L > 0 && !arc) { skipped.push(titleCase(nm0) + (d.L >= 6 && d.L <= arcTop ? ' (its level\'s Mystic Arcanum is another spell)' : ' (no slot that high)')); return; }
      const sp = spellAction(nm, d, sctx, { level: d.L });
      if (arc) { sp.ext = Object.assign({}, sp.ext, { freeCast: arc }); ext.resources = Object.assign(ext.resources || {}, { [arc]: { uses: 1, reset: 'lr' } }); }
      delete sp._avg;
      sp.name = titleSmall(nm);
      if (nm === 'eldritch blast' && /agonizing blast/i.test(opts.text || '')) sp.dpr = `1d10 + ${m}`;
      if (nm === 'eldritch blast' && /repelling blast/i.test(opts.text || '')) sp.ext = Object.assign({}, sp.ext, { onHit: Object.assign({}, sp.ext && sp.ext.onHit, { push: 10 }) });
      sp.id = `${id}-s${i + 1}`;
      if (src) sp.ext = Object.assign({}, sp.ext, { source: titleCase(src) });
      out.push(sp);
    });
    if (Object.keys(arcanum).length) used.push('mystic arcanum');
    if (skipped.length) notes.push(`Not in its spell list (no rules for them yet): ${skipped.slice(0, 12).join(', ')}${skipped.length > 12 ? '…' : ''}.`);
    if (unknown.length) notes.push(`Not spells it knows by these names (from a book other than the 2024 Player's Handbook, homebrew, or a name cut short or misspelt): ${unknown.slice(0, 12).join(', ')}${unknown.length > 12 ? '…' : ''}.`);
    if (out.length) { ext.spellbook = { slots, slotReset: reset, spells: out, conSave: saves.con };
      if (cf.recovery) ext.spellbook.recovery = Object.assign({}, cf.recovery, { restores: cf.recovery.restores.map(n => (actions.find(a => a.name === 'Bladesong') || {}).id).filter(Boolean) }); if (top === 0 && out.some(s => s.level > 0)) notes.push('No spell slots found.'); }
  }
  // inventory healing potions: one pool per kind, each a limited-use bonus-action heal
  {
    const have = {};
    (f.potions || f.items || f.inventory || []).forEach(it => { const t = potionTier(it.name); if (t) have[t] = (have[t] || 0) + (it.qty > 0 ? it.qty : 1); });
    Object.keys(POTIONS).forEach(t => {
      if (!have[t]) return;
      const nm = POTIONS[t][0];
      ext.resources = Object.assign(ext.resources || {}, { [nm]: { uses: have[t], reset: 'lr' } });
      add({ name: nm, actionSlot: 1, condition: 'ally under half HP', type: 'heal', amount: POTIONS[t][1], target: 'ally with the least HP', ext: { range: 5, resource: nm, potion: true } });
    });
  }
  // the other magic items: numbers, damage types, passives, and actions on pools of uses (docs/ai-v2.md "Magic items")
  if (its.active.length || its.off.length) {
    if (!ownSpell && casters.length) { const ab = CLASSES[casters[0].name].ab || 'int', m = M(ABS.indexOf(ab)); ownSpell = { dc: f.dc || 8 + pb + m, atk: f.spellAtk !== null && f.spellAtk !== undefined ? f.spellAtk : pb + m, mod: m, cantripDice: level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1 }; }
    const counted = f.counted || { ac: !!f.ac, saves: Object.keys(f.saveVals || {}), dc: f.dc !== null && f.dc !== undefined, atk: f.spellAtk !== null && f.spellAtk !== undefined };
    const shield = f.shield !== undefined ? f.shield : (f.inventory || []).some(x => /\bshield\b/i.test(x.name) && !itemDef(x.name));
    const tmp = { id, AC: ac, ext, actions };
    const r = applyItems(tmp, its.active, { counted, classes: f.classes.map(c => c.name), unarmored: !!f.unarmored, shield, spell: ownSpell });
    ac = tmp.AC;
    if (r.used.length) notes.push('Magic items in fights: ' + r.used.join(', ') + '.');
    r.notes.forEach(x => notes.push(x));
    if (its.off.length) notes.push('Magic items that do not work: ' + its.off.join(', ') + '.');
  }
  // 2024 Paladin's Smite (level 2): Divine Smite once per long rest without a slot (docs/ai-v2.md "Paladin's Smite")
  const dsm = clv('paladin') >= 2 && ext.spellbook && ext.spellbook.spells.find(s => /^divine smite$/i.test(s.name));
  if (dsm) {
    dsm.ext = Object.assign({}, dsm.ext, { freeCast: "Paladin's Smite" });
    ext.resources = Object.assign(ext.resources || {}, { "Paladin's Smite": { uses: 1, reset: 'lr' } });
  }
  // 2024 Ranger (docs/ai-v2.md "Phase 15"): Favored Enemy's free Hunter's Marks; Relentless Hunter (13), Precise Hunter (17), Foe Slayer (20) change the spell
  const hm = clv('ranger') >= 1 && ext.spellbook && ext.spellbook.spells.find(s => /^hunter's mark$/i.test(s.name));
  if (hm) {
    const rl = clv('ranger'), listedF = (f.featList && f.featList.length) || (f.featNames && f.featNames.length), keys = namedFeatures(f).map(x => x.key);
    const got = (n, at) => rl >= at && (!listedF || keys.indexOf(n) >= 0);
    hm.ext = Object.assign({}, hm.ext, { freeCast: 'Favored Enemy' });
    ext.resources = Object.assign(ext.resources || {}, { 'Favored Enemy': { uses: rl >= 17 ? 6 : rl >= 13 ? 5 : rl >= 9 ? 4 : rl >= 5 ? 3 : 2, reset: 'lr' } });
    if (got('relentless hunter', 13)) { hm.ext.concSafe = true; used.push('relentless hunter'); }
    if (got('precise hunter', 17)) { hm.ext.markAdv = true; used.push('precise hunter'); }
    if (got('foe slayer', 20) && hm.buff) { hm.buff = Object.assign({}, hm.buff, { damage: '1d10' }); used.push('foe slayer'); }
  }
  applyFeatures(fx, 'spells');                                           // the catalog's spell-side entries (Quickened Spell), now the spell list is built
  // within each slot, the plain at-will options go last so pooled, conditional and limited ones get their turn
  const plain = a => a.condition === 'default' && a.freq === 'at will' && !(a.ext && (a.ext.resource || a.ext.requiresBuff || a.ext.wtOnly));
  Array.from(new Set(actions.map(a => a.actionSlot))).forEach(sl => {
    const at = [], list = [];
    actions.forEach((a, i) => { if (a.actionSlot === sl) { at.push(i); list.push(a); } });
    const sorted = list.filter(a => !plain(a)).concat(list.filter(plain));
    at.forEach((i, k) => { actions[i] = sorted[k]; });
  });
  // 2024 Sorcerous Restoration (Sorcerer 5): on a Short Rest, Sorcery Points back up to half the level, once until a Long Rest (docs/ai-v2.md "Rests audit")
  { const sp = fx.ext.resources && fx.ext.resources['Sorcery Points'], sl = fx.lv('sorcerer'); if (sp && sl >= 5) { sp.srGain = Math.floor(sl / 2); sp.srOnce = true; } }
  featureLedger(fx);
  const avgSave = Math.round(ABS.reduce((t, k) => t + saves[k], 0) / 6 * 100) / 100;
  const cls = { type: CLASSES[main.name] ? main.name : 'fighter', level, options: {} };
  // Hit Dice for a short rest: one per level, the die of its main class; a multiclass character has one die per level of each class (pool; die and
  // count stay the largest die and the total, for readers of the old shape; docs/ai-v2.md "Rules backlog, group 2", 3)
  ext.hitDice = { die: HIT_DIE[cls.type] || 8, count: level, con: mod(f.scores && f.scores[2] || 10) };
  const hdPool = {};
  f.classes.forEach(c => { const d = HIT_DIE[c.name]; if (d && c.level > 0) hdPool[d] = (hdPool[d] || 0) + c.level; });
  const hdDice = Object.keys(hdPool).map(Number).sort((p, q) => q - p);
  if (hdDice.length > 1 && hdDice.reduce((t, d) => t + hdPool[d], 0) === level) ext.hitDice = { die: hdDice[0], count: level, con: ext.hitDice.con, pool: hdDice.map(d => ({ die: d, count: hdPool[d] })) };
  ext.build = f.classes.map(c => `${titleCase(c.name)} ${c.level}${c.sub ? ` (${c.sub})` : ''}`).join(' / ') + ` · read from ${f.src === 'text' ? 'a pasted sheet' : f.src}`;
  const c = { id, mode: 'custom', class: cls, name: (f.name || 'Adventurer').slice(0, 60), count: 1, hp, AC: ac, saveBonus: avgSave, ext, actions };
  if (notes.length) c._notes = notes;
  return c;
}
/* Green-Flame Blade: the weapon attack plus fire (a die more at 5, 11 and 17), and the fire that leaps to a second foe (the same dice plus the casting modifier) */
function greenFlame(cs, w, level, castMod) {
  if (!w) return;
  const tier = level >= 17 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0, fire = tier ? `${tier}d8` : '';
  cs.toHit = w.toHit; cs.dpr = fire ? `${w.dmg} + ${fire}` : w.dmg;
  cs.ext.wtDpr = w.dmg; cs.ext.damageType = w.type || 'piercing';
  cs.ext.onHit.splash.dmg = fire ? `${fire} + ${castMod}` : String(castMod);
}
/* Booming Blade (the weapon, thunder from level 5), True Strike and Shillelagh (the weapon with the casting modifier) */
function weaponCantrip(cs, nm, w, level, sctx) {
  if (!w) return;
  const tier = level >= 17 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0, dice = String(w.dmg).replace(/\s*[+-]\s*\d+\s*$/, '');
  if (nm === 'booming blade') { cs.toHit = w.toHit; cs.dpr = tier ? `${w.dmg} + ${tier}d8` : w.dmg; cs.ext.damageType = w.type || 'piercing'; return; }
  cs.toHit = sctx.atk;
  cs.dpr = `${nm === 'shillelagh' ? (tier >= 3 ? '2d6' : tier === 2 ? '1d12' : tier === 1 ? '1d10' : '1d8') : dice} + ${sctx.mod}${nm === 'true strike' && tier ? ` + ${tier}d6` : ''}`;
}
/* what the sheet lists that the War Table has no rules for, as short name-only notes: features and traits, then the pack */
const STATED = /^(fast movement|unarmored defense|unarmored movement)$/i;
const ARMOR = /\b(?:padded|studded leather|leather armor|hide armor|chain shirt|scale mail|breastplate|half plate|ring mail|chain mail|splint|plate(?: armor)?)\b|\bshield\b/i;
function sheetNotes(f, used, actions, itemsUsed) {
  const key = n => n.toLowerCase().replace(/’/g, "'");
  const out = [], list = f.featList || [], inv = f.inventory || [];
  const names = a => a.map(x => x.name + (x.qty > 1 ? ' \u00d7' + x.qty : ''));
  const line = (label, a) => { if (a.length) out.push(label + ': ' + a.join(', ') + '.'); };
  if (list.length) {
    line('Used in fights', list.filter(x => used.indexOf(key(x.name)) >= 0).map(x => x.name));
    line('Already in the stated speed and AC', list.filter(x => STATED.test(x.name)).map(x => x.name));
    const bySection = {};
    list.filter(x => used.indexOf(key(x.name)) < 0 && !STATED.test(x.name)).forEach(x => { const k = x.section || 'Other'; (bySection[k] = bySection[k] || []).push(x.name); });
    Object.keys(bySection).forEach(k => line(titleCase(k.toLowerCase()).replace(/\bTraits\b/, 'traits').replace(/\bFeatures\b/, 'features').replace(/\bSpecies\b/, 'species').replace(/^./, c => c.toUpperCase()) + ' (no fight rules)', bySection[k]));
  }
  if (inv.length) {
    const atk = actions.map(a => a.name.toLowerCase()).join('|');
    const rest = [], weapons = [], armor = [], heal = [], magic = [];
    inv.forEach(it => {
      const n = it.name, w = weaponOf(n);
      if (/\bpotions?\b.*\bhealing\b|\bhealing\b.*\bpotions?\b/i.test(n)) heal.push(it);
      else if (ARMOR.test(n)) armor.push(it);
      else if (w && !/\b(tools?|kit|pot|case)\b/i.test(n)) { if (atk.indexOf(w.key) < 0) weapons.push(it); }
      else if ((itemsUsed || []).indexOf(n.toLowerCase().replace(/\s*\(attuned\)\s*/i, ' ').trim()) >= 0 || itemDef(n)) return;   // a magic item with fight rules: its own note (build)
      else if (/\b(potions?|scrolls?|wand|rod|staff of|ring of|cloak of|boots of|amulet|bracers?|gauntlets?|helm|belt of|elixir)\b/i.test(n)) magic.push(it);
      else rest.push(it);
    });
    line('Healing potions (a bonus action in fights)', names(heal));
    line('Weapons in the pack with no attack bonus or damage on the sheet', names(weapons));
    line('Armor and shields (the stated AC is used as is)', names(armor));
    line('Magic items and other consumables', names(magic));
    const gear = names(rest), c = f.coins || {}, coins = ['pp', 'gp', 'ep', 'sp', 'cp'].filter(k => c[k]).map(k => c[k] + ' ' + k);
    if (gear.length || coins.length) out.push('Other gear: ' + gear.slice(0, 14).join('; ') + (gear.length > 14 ? `; +${gear.length - 14} more` : '') + (coins.length ? (gear.length ? '; ' : '') + coins.join(' ') : '') + '.');
  }
  return out;
}
function lv(f, n) { const c = f.classes.find(x => x.name === n); return c ? c.level : 0; }

/* ---------- feats, fighting styles, class features (docs/ai-v2.md "Phase 9") ---------- */
/* A feature's name as the catalog reads it: lower case, "Fighting Style: X" / "Fighting Style (X)" → "x", a source tag dropped ("(Feat)", "(Rogue)", "• PHB 48") */
function featNorm(n) {
  let s = String(n || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const fs = s.match(/^(?:additional )?fighting style(?: feat)?s?\s*(?:[:\-–]\s*(.+)|\((.+)\))$/);
  if (fs) s = (fs[1] || fs[2]).trim();
  s = s.replace(/\s*[•|].*$/, '').replace(/\s*\((?:feat|origin feat|general feat|fighting style(?: feat)?|epic boon|[a-z]+(?: \d+)?)\)\s*$/, '');
  return s.replace(/[.:]+$/, '').trim();
}
/* every feature, feat or trait the sheet names, from wherever its format puts them: [{ name, key, body }] */
function namedFeatures(f) {
  const out = [], seen = {};
  const put = (name, body) => {
    const n = String(name || '').replace(/\s+/g, ' ').trim();
    if (!n || n.length > 80) return;
    let k = featNorm(n);
    if (k === 'fighting style' && body) { const st = FEATURES.find(e => e.kind === 'style' && e.re.test(featNorm(String(body).split(/[.\n]/)[0]))); if (st) k = featNorm(String(body).split(/[.\n]/)[0]); }   // "Fighting Style" with the choice in its text
    if (!k) return;
    if (seen[k]) { if (body && !seen[k].body) seen[k].body = body; return; }
    out.push(seen[k] = { name: n, key: k, body: body || '' });
  };
  (f.featList || []).forEach(x => put(x.name, x.body));
  (f.featNames || []).forEach(x => put(x));
  if (f.src !== 'text') (f.feats || []).forEach(x => put(x));          // Foundry's feat items; a pasted sheet's "Feats:" lines are in featNames
  (f.traits || []).forEach(x => put(x));                                 // D&D Beyond: feats and the names of its actions
  (f.features || []).forEach(x => { const m = String(x).match(/^([^:]{2,60}):\s*(.*)$/); put(m ? m[1] : x, m ? m[2] : ''); });   // the "convert with Claude" facts
  return out;
}
/* the catalog. kind: feat | style | class | species; cls/min: the class and level that give it (with a feature list on the sheet it must be named; with none, a
   class entry with `auto` comes with the level); free: the name may be found in free text too (long, unambiguous names); phase: 'weapons' (default) or 'spells'.
   apply(c, e) returns 'modelled', 'counted' (the sheet's numbers already have it) or { off: reason }. e = { name, key, body, y2014 } */
const COUNTED = () => 'counted';
/* Fey Touched's level-1 choices the War Table models, the likeliest pick first */
const FEY_SPELLS = ['silvery barbs', 'hex', "hunter's mark", 'bless', 'bane', 'command', 'dissonant whispers', "tasha's hideous laughter", 'heroism', 'sleep'];
const SHADOW_SPELLS = ['inflict wounds', 'false life', 'ray of sickness', 'disguise self', 'silent image', 'color spray'];
/* Pact of the Chain's familiar as an Owl (2024): AC 11, 1 HP, fly 60 with Flyby, darkvision 120; on its own Initiative, no attacks (it Helps) */
function owlFamiliar() {
  return { name: 'Owl (familiar)', command: 'free', turn: 'roll', idle: 'dodge', note: 'the Owl form; other familiar forms and its attack in place of one of yours not modelled',
    creature: { name: 'Owl (familiar)', type: 'fey', hp: 1, AC: 11, saveBonus: 0, ext: { size: 'Tiny', speed: 5, fly: 60, flyby: true, senses: { dark: 120 },
      scores: { str: 3, dex: 13, con: 8, int: 2, wis: 12, cha: 7 }, saves: { str: -4, dex: 1, con: -1, int: -4, wis: 1, cha: -2 } }, actions: [] } };
}
const FEATURES = [
  // fighting styles in the sheet's numbers (sheets print attack, damage and AC totals)
  { id: 'archery', kind: 'style', re: /^archery$/, apply: COUNTED },
  { id: 'defense', kind: 'style', re: /^(?:defen[cs]e|defensive)$/, apply: COUNTED },
  { id: 'dueling', kind: 'style', re: /^duell?ing$/, apply: COUNTED },
  { id: 'thrown weapon fighting', kind: 'style', re: /^thrown weapon fighting$/, apply: COUNTED },
  { id: 'unarmed fighting', kind: 'style', re: /^unarmed fighting$/, apply: COUNTED },        // its d6/d8 is in the sheet's Unarmed Strike row; the grapple damage is not modelled
  // fighting styles with a rule (docs/ai-v2.md "Phase 9")
  { id: 'great weapon fighting', kind: 'style', re: /^great weapon fighting$/, apply: (c, e) => {
    const shield = hasShield(c.f), ws = c.wActs.filter(w => w.row.range <= 10 && (wIs(w.row, 'two') || (wIs(w.row, 'versatile') && !shield)));
    if (!ws.length) return { off: 'no two-handed or versatile melee weapon on the sheet' };
    const fx = /\breroll\b/i.test(e.body || '') ? { reroll: 2 } : { floor: 3 };   // 2014: reroll 1s and 2s once; 2024: they count as 3
    ws.forEach(w => { w.act.ext.dieFx = fx; });
    return 'modelled';
  } },
  { id: 'two-weapon fighting', kind: 'style', re: /^two[- ]weapon fighting$/, apply: c => offHand(c, true) || { off: 'no two Light melee weapons on the sheet' } },
  { id: 'protection', kind: 'style', re: /^protection$/, apply: c => {
    if (hasShield(c.f) === false) return { off: 'needs a shield, and the sheet\'s gear has none' };
    addTrait(c, { name: 'Protection', when: 'nearAttack', reaction: true, if: [{ within: 120 }, { foe: true }, { targetAlly: true }, { targetWithin: 5 }, { canAct: true }], do: [{ disadvantage: true }] });   // an attacker it can see
    return 'modelled';
  } },
  { id: 'interception', kind: 'style', re: /^interception$/, apply: c => {
    addTrait(c, { name: 'Interception', when: 'allyDamaged', reaction: true, if: [{ within: 5 }, { attack: true }, { canAct: true }], do: [{ reduce: `1d10 + ${c.pb}` }] });
    return 'modelled';
  } },
  { id: 'blind fighting', kind: 'style', re: /^blind fighting$/, apply: c => { c.ext.blindsight = true; addSense(c.ext, 'blind', 10); return 'modelled'; } },   // 2024: Blindsight 10 ft (docs/ai-v2.md "Phase 10")
  // feats with a rule (docs/ai-v2.md "Phase 9")
  { id: 'great weapon master', kind: 'feat', re: /^great weapon master$/, free: true, name: 'great weapon master', apply: (c, e) => {
    const heavy = c.wActs.filter(w => w.row.range <= 10 && wIs(w.row, 'heavy'));
    c.ext.hew = true;                                                     // both years: a critical hit or a kill, one more attack with the bonus action
    if (e.y2014) heavy.forEach(w => powerAttack(c, w, 'Great Weapon Master'));
    else heavy.forEach(w => addDmg(c, w.act, String(c.pb)));               // 2024: + PB on a Heavy weapon's hits with the Attack action
    return 'modelled';
  } },
  { id: 'sharpshooter', kind: 'feat', re: /^sharpshooter$/, free: true, name: 'sharpshooter', apply: (c, e) => {
    // both years: ranged weapon attacks ignore half and three-quarters cover and have no Disadvantage at long range
    addTrait(c, { name: 'Sharpshooter', when: 'beforeAction', if: [{ ranged: true }], do: [{ ignoreCover: true }, { noLongRangeDisadvantage: true }] });
    if (e.y2014) c.wActs.filter(w => w.row.range > 10).forEach(w => powerAttack(c, w, 'Sharpshooter'));
    else c.ext.closeShot = true;                                          // 2024: no Disadvantage in melee range
    return 'modelled';
  } },
  { id: 'crossbow expert', kind: 'feat', re: /^crossbow expert$/, free: true, name: 'crossbow expert', apply: c => {
    c.ext.closeShot = true;
    const hc = c.ranged.find(r => wKey(r) === 'hand crossbow'), lead = c.wActs.find(w => w.act === c.lead);
    if (hc && lead && (lead.row.range > 10 || !wIs(lead.row, 'two'))) c.add({ name: `${hc.name} (Crossbow Expert)`, actionSlot: 1, type: 'atk', dpr: hc.dmg, toHit: hc.toHit, target: 'enemy with least HP', ext: { range: hc.range, damageType: hc.type || 'piercing', afterAttack: true } });
    return 'modelled';
  } },
  { id: 'polearm master', kind: 'feat', re: /^polearm master$/, free: true, name: 'polearm master', apply: c => {
    const pole = c.wActs.filter(w => w.row.range <= 10 && wIs(w.row, 'polearm'))[0];
    if (!pole) return { off: 'no glaive, halberd, pike, quarterstaff or spear on the sheet' };
    const m = (String(pole.row.dmg).match(/([+-])\s*(\d+)\s*$/) || []), mod = m.length ? (m[1] === '-' ? ' - ' : ' + ') + m[2] : '';
    c.add({ name: `${pole.row.name} butt (Polearm Master)`, actionSlot: 1, type: 'atk', dpr: '1d4' + mod, toHit: pole.row.toHit, target: 'enemy with least HP', ext: { range: pole.row.range, damageType: 'bludgeoning', afterAttack: true } });
    c.add({ name: 'Reactive Strike (Polearm Master)', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, brace: {}, wtOnly: true } });   // an opportunity attack when a creature enters its reach
    return 'modelled';
  } },
  { id: 'sentinel', kind: 'feat', re: /^sentinel$/, apply: c => { c.ext.sentinel = true; return 'modelled'; } },
  { id: 'heavy armor master', kind: 'feat', re: /^heavy armou?r master$/, apply: (c, e) => {
    addTrait(c, { name: 'Heavy Armor Master', when: 'beforeDamaged', if: [{ attack: true }, { dmgType: ['bludgeoning', 'piercing', 'slashing'] }], do: [{ reduce: e.y2014 || /\b3\b/.test(e.body || '') ? 3 : c.pb }] });
    return 'modelled';
  } },
  { id: 'fury of the small', kind: 'species', re: /^fury of the small$/, apply: c => {
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Fury of the Small': { uses: c.pb, reset: 'lr' } });
    addTrait(c, { name: 'Fury of the Small', when: 'onHit', once: 'turn', if: [{ has: { res: 'Fury of the Small' } }], do: [{ extraDamage: { dice: String(c.pb) } }, { lose: { res: 'Fury of the Small', n: 1 } }] });
    return 'modelled';
  } },
  { id: 'fey ancestry', kind: 'species', re: /^fey ancestry$/, apply: c => { addAdvVs(c.ext, 'charmed'); return 'modelled'; } },
  { id: 'brave', kind: 'species', re: /^brave$/, apply: c => { addAdvVs(c.ext, 'frightened'); return 'modelled'; } },
  { id: 'dwarven resilience', kind: 'species', re: /^dwarven resilience$/, apply: c => { addAdvVs(c.ext, 'poisoned'); addResist(c.ext, 'poison'); return 'modelled'; } },
  // Paladin (docs/ai-v2.md "Phase 9"): the auras, the radiant hits
  { id: 'aura of protection', kind: 'class', cls: 'paladin', min: 6, re: /^aura of protection$/, auto: 'Aura of Protection', apply: c => {
    const R = c.lv('paladin') >= 18 ? 30 : 10, ch = Math.max(1, c.M(5));
    if (R === 30) c.used.push('aura expansion');
    addTrait(c, { name: 'Aura of Protection', when: 'nearSave', if: [{ within: R }, { ally: true }, { canAct: true }], do: [{ bonus: ch }] });
    return 'modelled';
  } },
  { id: 'aura of courage', kind: 'class', cls: 'paladin', min: 10, re: /^aura of courage$/, auto: 'Aura of Courage', apply: c => { c.ext.auraImmune = { conds: ['Frightened'], within: c.lv('paladin') >= 18 ? 30 : 10 }; return 'modelled'; } },
  { id: 'radiant strikes', kind: 'class', cls: 'paladin', min: 11, re: /^(?:radiant strikes|improved divine smite)$/, auto: 'Radiant Strikes', apply: c => {
    addTrait(c, { name: 'Radiant Strikes', when: 'onHit', if: [{ melee: true }, { spell: false }], do: [{ extraDamage: { dice: '1d8', type: 'radiant' } }] });
    return 'modelled';
  } },
  // Cleric: Divine Strike (2014, level 8) / Blessed Strikes (2024, level 7): once a turn, 1d8 (2d8 at 14) on a weapon hit
  { id: 'divine strike', kind: 'class', cls: 'cleric', min: 7, re: /^(?:divine strike|blessed strikes(?::| -| \()? ?divine strike\)?)$/, apply: c => { divineStrike(c); return 'modelled'; } },
  // Barbarian (Path of the Ancestral Guardian)
  { id: 'ancestral protectors', kind: 'class', cls: 'barbarian', min: 3, re: /^ancestral protectors$/, apply: c => { c.ext.protectors = true; return 'modelled'; } },
  { id: 'spirit shield', kind: 'class', cls: 'barbarian', min: 6, re: /^spirit shield$/, apply: c => {
    const b = c.lv('barbarian'), dice = b >= 14 ? '4d6' : b >= 10 ? '3d6' : '2d6';
    addTrait(c, { name: 'Spirit Shield', when: 'allyDamaged', reaction: true, if: [{ within: 30 }, { buffOn: 'Rage' }, { canAct: true }], do: [{ reduce: dice }] });
    return 'modelled';
  } },
  // Fighter (Battle Master): Superiority Dice and the maneuvers the sheet names
  { id: 'battle master', kind: 'class', cls: 'fighter', min: 3, sub: /battle ?master/i, auto: 'Combat Superiority', re: /^(?:combat superiority|superiority dice|student of war)$/, apply: battleMaster },
  // Cleric: Turn Undead (Channel Divinity), on the class's one Channel Divinity pool (cdPool)
  { id: 'turn undead', kind: 'class', cls: 'cleric', min: 2, auto: 'Turn Undead', re: /^(?:turn undead|channel divinity: turn undead)$/, apply: c => {
    const dc = 8 + c.pb + c.M(4);
    c.add({ name: 'Turn Undead (Channel Divinity)', actionSlot: 0, condition: 'default', targets: 8, type: 'debuff', saveDC: dc, target: 'enemy with highest DPR',
      buff: { duration: 'entire encounter', condition: 'Incapacitated' }, ext: { range: 30, area: { shape: 'emanation', size: 30 }, saveAbility: 'wis', endsOnDamage: true, targetTypes: ['undead'], magical: true, selective: true, resource: cdPool(c) } });
    return 'modelled';
  } },
  // Cleric: Divine Spark (2024, named on the sheet): heal or harm one creature within 30 ft for a Channel Divinity use
  { id: 'divine spark', kind: 'class', cls: 'cleric', min: 2, re: /^(?:channel divinity: )?divine spark$/, apply: c => {
    const cl = c.lv('cleric'), n = cl >= 18 ? 4 : cl >= 13 ? 3 : cl >= 7 ? 2 : 1, w = c.M(4), res = cdPool(c);
    c.add({ name: 'Divine Spark (heal)', actionSlot: 0, condition: 'ally under half HP', type: 'heal', amount: `${n}d8 + ${w}`, target: 'ally with the least HP', ext: { range: 30, resource: res, channel: true } });
    c.add({ name: 'Divine Spark (harm)', actionSlot: 0, condition: 'default', type: 'atk', useSaves: true, toHit: 8 + c.pb + w, halfOnSave: true, dpr: `${n}d8 + ${w}`, target: 'enemy with least HP',
      ext: { range: 30, saveAbility: 'con', damageType: 'radiant', magical: true, resource: res } });
    return 'modelled';
  } },
  // Cleric (Life): Preserve Life, five times the level divided among Bloodied creatures within 30 ft (each to half its maximum at most)
  { id: 'preserve life', kind: 'class', cls: 'cleric', min: 3, sub: /life/i, auto: 'Preserve Life', subOnly: true, re: /^(?:channel divinity: )?preserve life$/, apply: c => {
    c.add({ name: 'Preserve Life (Channel Divinity)', actionSlot: 0, condition: 'ally under half HP', type: 'heal', targets: 3, amount: String(Math.floor(5 * c.lv('cleric') / 3)), target: 'ally with the least HP', ext: { range: 30, resource: cdPool(c), channel: true } });
    return 'modelled';
  } },
  // Bard (2014, named on the sheet): Song of Rest, one extra die for each creature that spends Hit Dice at a short rest (d6, d8 at 9, d10 at 13, d12 at 17)
  { id: 'song of rest', kind: 'class', cls: 'bard', min: 2, re: /^song of rest(?: \(d\d+\))?$/, apply: c => {
    const b = c.lv('bard');
    c.ext.songOfRest = b >= 17 ? 12 : b >= 13 ? 10 : b >= 9 ? 8 : 6;
    return 'modelled';
  } },
  // Paladin (Devotion): Sacred Weapon, the Charisma modifier on its attack rolls for the fight, for a Channel Divinity use
  { id: 'sacred weapon', kind: 'class', cls: 'paladin', min: 3, sub: /devotion/i, auto: 'Sacred Weapon', subOnly: true, re: /^(?:channel divinity: )?sacred weapon$/, apply: c => {
    c.add({ name: 'Sacred Weapon (Channel Divinity)', actionSlot: 1, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', toHit: Math.max(1, c.M(5)) }, ext: { resource: cdPool(c) } });
    return 'modelled';
  } },
  // Sorcerer: Quickened Spell (Metamagic), a bonus-action copy of its best damage cantrip and of two of its highest action spells, for 2 Sorcery Points
  { id: 'quickened spell', kind: 'class', cls: 'sorcerer', min: 2, phase: 'spells', re: /^(?:metamagic: )?quickened spell$/, apply: c => {
    const sb = c.ext.spellbook;
    if (!sb) return { off: 'no spell list on the sheet' };
    const res = 'Sorcery Points', cost = 2, ok = s => s.actionSlot === 0 && (s.type === 'atk' || s.type === 'debuff') && !(s.ext && s.ext.summon);
    c.ext.resources = Object.assign(c.ext.resources || {}, { [res]: { uses: c.lv('sorcerer'), reset: 'lr' } });
    const avg = s => String(s.dpr || '').split(/\s*\+\s*/).reduce((t, p) => { const m = p.match(/^(\d*)d(\d+)$/); return t + (m ? (+m[1] || 1) * (+m[2] + 1) / 2 : +p || 0); }, 0) * (s.targets || 1);
    const cantrip = sb.spells.filter(s => ok(s) && !s.level && s.type === 'atk').sort((a, b) => avg(b) - avg(a))[0];
    const lv = sb.spells.filter(s => ok(s) && s.level > 0).sort((a, b) => b.level - a.level || avg(b) - avg(a)).slice(0, 2);
    [cantrip].concat(lv).filter(Boolean).forEach(s => {
      const q = JSON.parse(JSON.stringify(s));
      q.id = s.id + 'q'; q.name = 'Quickened ' + s.name; q.actionSlot = 1;
      q.ext = Object.assign(q.ext || {}, { resource: res, resourceCost: cost, req: [{ has: { res, min: cost } }], wtOnly: true, meta: 'Quickened' });
      sb.spells.push(q);
    });
    return 'modelled';
  } },
  // found by the held-out sheets (docs/ai-v2.md "Phase 9", validation): each a shape that already existed
  { id: 'evasion', kind: 'class', re: /^evasion$/, apply: c => (c.lv('rogue') >= 7 || c.lv('monk') >= 7 || c.named.some(x => x.key === 'evasion')) ? (c.ext.evasion = true, 'modelled') : null },
  { id: 'divine fury', kind: 'class', cls: 'barbarian', min: 3, re: /^divine fury$/, apply: c => {
    addTrait(c, { name: 'Divine Fury', when: 'onHit', once: 'turn', if: [{ ownTurn: true }, { buffOn: 'Rage' }, { spell: false }], do: [{ extraDamage: { dice: `1d6 + ${Math.floor(c.lv('barbarian') / 2)}`, type: 'radiant' } }] });
    return 'modelled';
  } },
  { id: 'mobile', kind: 'feat', re: /^mobile$/, apply: c => { c.ext.meleeHitNoOA = true; return 'modelled'; } },       // 2014: no opportunity attack from a creature it attacked in melee (its speed is in the sheet's)
  { id: 'war priest', kind: 'class', cls: 'cleric', min: 3, re: /^war priest$/, apply: c => {
    if (!c.lead) return { off: 'no weapon attack on the sheet' };
    const v = JSON.parse(JSON.stringify(c.lead));
    Object.assign(v, { id: c.aid(), name: `${c.lead.name.replace(/ ×\d+.*$/, '')} (War Priest)`, actionSlot: 1, targets: 1, freq: { reset: 'sr', uses: Math.max(1, c.M(4)) } });
    v.ext.wtOnly = undefined;
    c.actions.push(v);
    return 'modelled';
  } },
  { id: 'aura of devotion', kind: 'class', cls: 'paladin', min: 7, re: /^aura of devotion$/, apply: c => {
    const R = c.lv('paladin') >= 18 ? 30 : 10;
    c.ext.auraImmune = { conds: ((c.ext.auraImmune && c.ext.auraImmune.conds) || []).concat(['Charmed']), within: R };
    return 'modelled';
  } },
  { id: 'innate sorcery', kind: 'class', cls: 'sorcerer', min: 1, re: /^innate sorcery$/, apply: c => {
    c.add({ name: 'Innate Sorcery', actionSlot: 1, freq: { reset: 'lr', uses: 2 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', toHit: 2 } });   // Advantage on its spell attacks, as the roster's +2
    return 'modelled';
  } },
  { id: 'halfling luck', kind: 'species', re: /^(?:halfling )?luck$/, apply: c => {      // a 1 on a d20 test is rolled again (the vocabulary's roll word, as Halfling Luck in docs/custom-mechanics.md)
    addTrait(c, { name: 'Luck', when: 'roll', if: [{ natural: 1 }], do: [{ reroll: 'must' }] });
    return 'modelled';
  } },
  { id: 'thought shield', kind: 'class', cls: 'warlock', min: 10, re: /^thought shield$/, apply: c => { addResist(c.ext, 'psychic'); return 'modelled'; } },
  { id: 'draconic resilience', kind: 'class', re: /^draconic resilience$/, apply: COUNTED },
  { id: 'roving', kind: 'class', re: /^roving$/, apply: COUNTED },
  { id: 'favored enemy', kind: 'class', re: /^favou?red enemy$/, apply: c => /hunter's mark/i.test(JSON.stringify((c.ext.spellbook || { spells: [] }).spells.map(s => s.name))) ? 'modelled' : null, phase: 'spells' },
  { id: 'paladins smite', kind: 'class', cls: 'paladin', min: 2, re: /^paladin['’]?s smite$/, apply: c => c.ext.resources && c.ext.resources["Paladin's Smite"] ? 'modelled' : null, phase: 'spells' },
  { id: 'off held-out', kind: 'class', each: true, re: /^(?:destroy undead|wild magic surge|projected ward|shadow step|shadow arts|self-restoration|eldritch hex|spell breaker|spell resistance|wild companion)$/,
    apply: (c, e) => ({ off: { 'destroy undead': 'a 2014 rule: undead that fail Turn Undead are turned, not destroyed', 'wild magic surge': 'the Wild Magic Surge table is not played',
      'projected ward': 'the Arcane Ward taking a hit for another creature: not played', 'shadow step': 'a bonus-action teleport between dim squares with Advantage after: not played',
      'shadow arts': 'Darkness cast with a Focus Point: not played', 'self-restoration': 'ending Charmed or Frightened on itself at the end of its turn: not played',
      'eldritch hex': 'not played', 'spell breaker': 'not played', 'spell resistance': 'Advantage on saves against spells and Resistance to their damage: not played',
      'wild companion': 'Find Familiar cast with a Wild Shape use: not played (cast with a slot, when the sheet lists it, it is)' }[e.key] || 'not played' }) },
  // Remarkable Athlete (Champion 3, 2024): Advantage on Initiative (played); on Athletics checks and the half move after a critical hit (not played)
  { id: 'remarkable athlete', kind: 'class', cls: 'fighter', min: 3, re: /^remarkable athlete$/, apply: c => { c.ext.initAdvantage = true; c.notes.push('Remarkable Athlete: Advantage on Initiative is played; on Athletics checks and the half move after a critical hit it is not.'); return 'modelled'; } },
  // feats in the sheet's numbers
  { id: 'tough', kind: 'feat', re: /^tough$/, apply: COUNTED },
  { id: 'alert', kind: 'feat', re: /^alert$/, apply: COUNTED },                      // 2024: Initiative + PB (in the sheet's Initiative); the swap is not modelled
  { id: 'resilient', kind: 'feat', re: /^resilient(?: \(.*\))?$/, apply: COUNTED },
  { id: 'ability score improvement', kind: 'feat', re: /^ability score (?:improvement|increase)s?$/, apply: COUNTED },
  { id: 'weapon mastery', kind: 'class', re: /^weapon mastery$/, apply: c => c.wActs.some(w => w.row.mastery) ? 'modelled' : { off: 'no mastery property on the sheet\'s weapons' } },
  // species
  { id: 'celestial resistance', kind: 'species', re: /^celestial resistance$/, apply: c => { addResist(c.ext, 'necrotic'); addResist(c.ext, 'radiant'); return 'modelled'; } },
  // Phase 16, part 2 (docs/ai-v2.md): the engine plays these from ext
  { id: 'uncanny metabolism', kind: 'class', cls: 'monk', min: 2, auto: 'Uncanny Metabolism', re: /^uncanny metabolism$/, apply: c => {
    const mo = c.lv('monk');
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Uncanny Metabolism': { uses: 1, reset: 'lr' } });
    c.ext.metabolism = { die: mo >= 17 ? 'd12' : mo >= 11 ? 'd10' : mo >= 5 ? 'd8' : 'd6', level: mo };
    return 'modelled';
  } },
  { id: 'step of the wind', kind: 'class', cls: 'monk', min: 2, each: true, auto: 'Step of the Wind', re: /^(?:step of the wind|monk['’]?s focus)$/, apply: c => {
    if (!c.ext.bonusMove) { c.ext.bonusMove = 'speed'; c.ext.bonusMoveName = 'Step of the Wind'; }
    c.ext.stepDis = true;      // a Focus Point makes it a Disengage as well (knowledge.js canBonusDisengage)
    return 'modelled';
  } },
  { id: 'nimble escape', kind: 'species', each: true, re: /^nimble escape(?:\b.*)?$/, apply: c => {
    c.ext.bonusDisengage = true;
    if (!c.actions.some(a => /: Hide$/.test(a.name))) {
      c.add({ name: 'Nimble Escape: Hide', actionSlot: 1, condition: 'is available', type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { successChance: 0.75 } });
      // above the slot's at-will default (Martial Arts), which would otherwise hide it from the plain picker (checkRealSchema)
      const h = c.actions.pop(), i = c.actions.findIndex(a => a.actionSlot === 1 && a.condition === 'default' && a.freq === 'at will');
      c.actions.splice(i < 0 ? c.actions.length : i, 0, h);
    }
    return 'modelled';
  } },
  { id: 'magical cunning', kind: 'class', cls: 'warlock', min: 2, auto: 'Magical Cunning', re: /^magical cunning$/, apply: c => { c.ext.magicalCunning = true; return 'modelled'; } },
  // Fey Touched: Misty Step and one level-1 divination or enchantment spell, each once a long rest without a slot
  { id: 'fey touched', kind: 'feat', phase: 'spells', re: /^fey[- ]touched$/, apply: c => touched(c, 'Fey Touched', 'misty step', FEY_SPELLS) },
  { id: 'darkvision', kind: 'species', re: /^(?:superior )?darkvision$/, apply: (c, e) => { addSense(c.ext, 'dark', /superior/i.test(e.name || '') || /\b120\s*(?:ft|feet)/i.test(e.body || '') ? 120 : 60); return 'modelled'; } },
  { id: "devil's sight", kind: 'class', re: /^devil'?s sight$/, apply: c => { addSense(c.ext, 'devil', 120); return 'modelled'; } },
  { id: 'mountain born', kind: 'species', re: /^mountain born$/, apply: c => { addResist(c.ext, 'cold'); return 'modelled'; } },
  // 2024 species traits (docs/ai-v2.md "2024 coverage")
  { id: 'celestial revelation', kind: 'species', re: /^(?:celestial revelation\b.*|necrotic shroud|inner radiance|heavenly wings)$/, apply: (c, e) => {
    const t = [e.name, e.body || '', String(c.f.featuresText || ''), c.named.map(x => x.name).join(' | ')].join(' | ').toLowerCase();
    const form = /necrotic shroud/.test(t) && !/heavenly wings/.test(t) ? 'Necrotic Shroud' : /inner radiance/.test(t) && !/heavenly wings/.test(t) ? 'Inner Radiance' : 'Heavenly Wings';
    const type = form === 'Necrotic Shroud' ? 'necrotic' : 'radiant';
    if (c.level < 3) return { off: 'gained at level 3' };
    c.add({ name: `Celestial Revelation (${form})`, actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
      ext: Object.assign({ endsOnIncap: true }, form === 'Heavenly Wings' ? { grantFly: c.ext.speed || 30 } : null) });
    addTrait(c, { name: 'Celestial Revelation damage', when: 'onHit', once: 'turn', if: [{ buffOn: 'Celestial Revelation' }], do: [{ extraDamage: { dice: String(c.pb), type } }] });
    if (form === 'Inner Radiance') addTrait(c, { name: 'Inner Radiance', when: 'nearTurnStart', if: [{ within: 10 }, { foe: true }, { buffOn: 'Celestial Revelation' }], do: [{ damage: { dice: String(c.pb), type: 'radiant', to: 'other' } }] });
    if (form === 'Necrotic Shroud') c.notes.push('Necrotic Shroud: the extra damage is played; the fright when it is used is not.');
    return 'modelled';
  } },
  { id: 'adrenaline rush', kind: 'species', re: /^adrenaline rush$/, apply: c => {
    if (c.ext.bonusMove) return { off: 'it already has a bonus action that moves it' };
    c.add({ name: 'Adrenaline Rush', actionSlot: 1, freq: { reset: 'sr', uses: c.pb }, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, bonusMoveOf: true, bonusMoveTemp: c.pb, wtOnly: true } });
    c.ext.bonusMove = 'speed'; c.ext.bonusMoveName = 'Adrenaline Rush'; c.ext.bonusMoveAct = 'Adrenaline Rush';
    addSense(c.ext, 'dark', 120);
    return 'modelled';
  } },
  { id: 'relentless endurance', kind: 'species', re: /^relentless endurance$/, apply: c => {
    if (c.ext.undying) return { off: 'another feature already keeps it up at 0 hit points' };
    c.ext.undying = { bare: true, res: 'Relentless Endurance' };     // bare: 1 HP and nothing more
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Relentless Endurance': { uses: 1, reset: 'lr' } });
    return 'modelled';
  } },
  { id: 'damage resistance', kind: 'species', re: /^(?:draconic ancestry|damage resistance|draconic resistance)\b.*$/, each: true, apply: (c, e) => {
    const t = dragonType(c, e);
    if (!t) return { off: 'the sheet does not name its dragon colour or damage type' };
    addResist(c.ext, t);
    return 'modelled';
  } },
  { id: 'breath weapon', kind: 'species', re: /^breath weapon\b.*$/, apply: (c, e) => {
    const t = dragonType(c, e);
    if (!t) return { off: 'the sheet does not name its dragon colour or damage type' };
    breathWeapon(c, t);
    return 'modelled';
  } },
  { id: 'draconic flight', kind: 'species', re: /^draconic flight$/, apply: c => {
    if (c.level < 5) return { off: 'gained at level 5' };
    c.add({ name: 'Draconic Flight', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, grantFly: c.ext.speed || 30, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'giant ancestry', kind: 'species', each: true, re: /^(?:giant ancestry|fire'?s burn|frost'?s chill|hill'?s tumble|storm'?s thunder|cloud'?s jaunt)\b.*$/, apply: (c, e) => {
    const k = e.key.replace(/'/g, '');
    if (/^giant ancestry/.test(k)) return c.named.some(x => /^(?:fire|frost|hill|storm|cloud|stone)'?s /.test(x.key)) ? 'counted' : { off: 'the sheet does not say which boon' };
    const uses = { uses: c.pb, reset: 'lr' }, res = n => { c.ext.resources = Object.assign(c.ext.resources || {}, { [n]: Object.assign({}, uses) }); return [{ has: { res: n } }]; };
    if (/^fires burn/.test(k)) addTrait(c, { name: "Fire's Burn", when: 'onHit', if: res("Fire's Burn"), do: [{ extraDamage: { dice: '1d10', type: 'fire' } }, { lose: { res: "Fire's Burn", n: 1 } }] });
    else if (/^frosts chill/.test(k)) addTrait(c, { name: "Frost's Chill", when: 'onHit', if: res("Frost's Chill"), do: [{ extraDamage: { dice: '1d6', type: 'cold' } }, { speed: { ft: -10, lasts: 'round', to: 'other' } }, { lose: { res: "Frost's Chill", n: 1 } }] });
    else if (/^hills tumble/.test(k)) addTrait(c, { name: "Hill's Tumble", when: 'onHit', once: 'turn', if: res("Hill's Tumble"), do: [{ condition: { name: 'Prone', to: 'other' } }, { lose: { res: "Hill's Tumble", n: 1 } }] });
    else if (/^storms thunder/.test(k)) addTrait(c, { name: "Storm's Thunder", when: 'afterDamaged', reaction: true, if: [{ within: 60 }, { canAct: true }].concat(res("Storm's Thunder")), do: [{ damage: { dice: '1d8', type: 'thunder', to: 'other' } }, { lose: { res: "Storm's Thunder", n: 1 } }] });
    else c.add({ name: "Cloud's Jaunt", actionSlot: 1, freq: { reset: 'lr', uses: c.pb }, condition: 'default', type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, teleport: 30, wtOnly: true, magical: true } });
    return 'modelled';
  } },
  { id: 'large form', kind: 'species', re: /^large form$/, apply: c => {
    if (c.level < 5) return { off: 'gained at level 5' };
    c.add({ name: 'Large Form', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, speedBonus: 10, wtOnly: true } });
    c.notes.push('Large Form: the 10 ft of Speed is played; the bigger body and Advantage on Strength checks are not.');
    return 'modelled';
  } },
  { id: 'fiendish legacy', kind: 'species', re: /^(?:fiendish legacy|(?:abyssal|chthonic|infernal) (?:legacy|tiefling))\b.*$/, apply: (c, e) => {
    const t = [e.name, e.body || '', String(c.f.featuresText || ''), c.named.map(x => x.name).join(' | ')].join(' | ').toLowerCase();
    const type = /abyssal/.test(t) ? 'poison' : /chthonic/.test(t) ? 'necrotic' : /infernal/.test(t) ? 'fire' : '';
    if (!type) return { off: 'the sheet does not say which legacy (Abyssal, Chthonic, Infernal)' };
    addResist(c.ext, type);
    return 'modelled';
  } },
  { id: 'resourceful', kind: 'species', re: /^resourceful$/, apply: c => { c.ext.luck = (c.ext.luck || 0) + 1; return 'modelled'; } },   // Heroic Inspiration after a long rest, spent as a luck point
  { id: 'gnomish cunning', kind: 'species', re: /^gnom(?:e|ish) cunning$/, apply: c => { c.ext.saveAdvAbilities = ['int', 'wis', 'cha']; return 'modelled'; } },
  { id: 'elven lineage', kind: 'species', re: /^elven lineage\b.*$/, apply: (c, e) => {
    if (/\bdrow\b/i.test([e.name, e.body || '', String(c.f.featuresText || '')].join(' '))) addSense(c.ext, 'dark', 120);
    return 'counted';
  } },
  { id: 'halfling nimbleness', kind: 'species', re: /^halfling nimbleness$/, apply: c => { c.ext.nimble = true; return 'modelled'; } },
  { id: 'species no fight rule', kind: 'species', each: true, re: /^(?:dwarven toughness|gnomish lineage|keen senses|trance|skillful|versatile|light bearer|otherworldly presence|naturally stealthy|stonecunning)$/, apply: () => 'counted' },
  // 2024 feats (docs/ai-v2.md "2024 coverage"); they sit after Battle Master so its copies of the lead attack are flagged too
  { id: 'savage attacker', kind: 'feat', re: /^savage attacker$/, apply: c => { c.ext.savageAttacker = true; return 'modelled'; } },
  { id: 'tavern brawler', kind: 'feat', re: /^tavern brawler$/, apply: c => {
    c.actions.filter(a => a.type === 'atk' && /unarmed|punch|fist/i.test(a.name)).forEach(a => { a.ext.dieFx = { reroll: 1 }; });
    c.notes.push('Tavern Brawler: the Unarmed Strike die is in the sheet\'s attack and its 1s are rerolled; the 5-ft push and improvised weapons are not played.');
    return 'modelled';
  } },
  { id: 'charger', kind: 'feat', re: /^charger$/, apply: c => {
    addTrait(c, { name: 'Charge Attack', when: 'onHit', once: 'turn', if: [{ charge: 10 }, { melee: true }, { spell: false }], do: [{ extraDamage: { dice: '1d8' } }] });
    return 'modelled';
  } },
  { id: 'crusher', kind: 'feat', re: /^crusher$/, apply: c => {
    const got = damageActs(c, 'bludgeoning');
    if (!got.length) return { off: 'no bludgeoning attack on the sheet' };
    addTrait(c, { name: 'Crusher', when: 'onHit', if: [{ crit: true }, anyWeapon(got)], do: [{ condition: { name: 'Is attacked with Advantage', lasts: 'round' } }] });
    c.notes.push('Crusher: the critical hit\'s Advantage is played; the 5-ft move is not.');
    return 'modelled';
  } },
  { id: 'piercer', kind: 'feat', re: /^piercer$/, apply: c => {
    const got = damageActs(c, 'piercing');
    if (!got.length) return { off: 'no piercing attack on the sheet' };
    got.forEach(a => { a.ext.rerollOne = true; a.ext.critDie = true; });
    return 'modelled';
  } },
  { id: 'slasher', kind: 'feat', re: /^slasher$/, apply: c => {
    const got = damageActs(c, 'slashing');
    if (!got.length) return { off: 'no slashing attack on the sheet' };
    addTrait(c, { name: 'Slasher: Hamstring', when: 'onHit', once: 'turn', if: [anyWeapon(got)], do: [{ speed: { ft: -10, lasts: 'round', to: 'other' } }] });
    addTrait(c, { name: 'Slasher: Enhanced Critical', when: 'onHit', if: [{ crit: true }, anyWeapon(got)], do: [{ condition: { name: 'Attacks with Disadvantage', lasts: 'round' } }] });
    return 'modelled';
  } },
  { id: 'defensive duelist', kind: 'feat', re: /^defensive duelist$/, apply: c => {
    if (!c.wActs.some(w => w.row.range <= 10 && /rapier|dagger|shortsword|scimitar|whip|dart/i.test(w.row.name))) return { off: 'no Finesse melee weapon on the sheet' };
    c.add({ name: 'Parry (Defensive Duelist)', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', ac: c.pb }, ext: { range: 0, react: { against: 'melee' }, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'durable', kind: 'feat', re: /^durable$/, apply: c => {
    const hd = c.ext.hitDice;
    const die = hd ? hd.die : 8, con = hd ? hd.con : c.M(2);
    c.add({ name: 'Durable (Speedy Recovery)', actionSlot: 1, condition: 'is under half HP', type: 'heal', amount: `1d${die}` + (con ? ` ${con < 0 ? '-' : '+'} ${Math.abs(con)}` : ''), target: 'self', ext: { range: 0, hitDie: true, wtOnly: true } });
    c.notes.push('Durable: healing from a Hit Die as a bonus action is played; Advantage on death saves is not.');
    return 'modelled';
  } },
  { id: 'grappler', kind: 'feat', re: /^grappler$/, apply: c => {
    c.actions.filter(a => a.type === 'atk' && !a.useSaves).forEach(a => { a.ext.advGrappled = true; });
    c.notes.push('Grappler: Advantage against a creature it grapples is played; Punch and Grab and moving a grappled creature at full speed are not.');
    return 'modelled';
  } },
  { id: 'mage slayer', kind: 'feat', re: /^mage slayer$/, apply: c => {
    c.ext.mageSlayer = true; c.ext.guardedMind = 'Guarded Mind';
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Guarded Mind': { uses: 1, reset: 'sr' } });
    return 'modelled';
  } },
  { id: 'shield master', kind: 'feat', re: /^shield master$/, apply: c => {
    if (hasShield(c.f) === false) return { off: 'needs a shield, and the sheet\'s gear has none' };
    addTrait(c, { name: 'Shield Bash', when: 'onHit', once: 'turn', if: [{ melee: true }, { spell: false }, { ownTurn: true }], do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 8 + c.pb + c.M(0) }, lasts: 'fight' } }] });
    c.ext.interpose = true;
    return 'modelled';
  } },
  { id: 'inspiring leader', kind: 'feat', re: /^inspiring leader$/, apply: c => { c.ext.inspire = c.level + Math.max(c.M(4), c.M(5)); return 'modelled'; } },
  { id: 'musician', kind: 'feat', re: /^musician$/, apply: c => { c.ext.musician = c.pb; return 'modelled'; } },
  { id: 'healer', kind: 'feat', re: /^healer$/, apply: c => {
    c.add({ name: 'Healer (Battle Medic)', actionSlot: 0, freq: { reset: 'lr', uses: 5 }, condition: 'ally under half HP', type: 'heal', amount: `1d8 + ${c.pb}`, target: 'ally with the least HP', ext: { range: 5, wtOnly: true } });
    c.notes.push('Healer: Battle Medic is played as 1d8 + Proficiency Bonus, five times a day (the real die is the patient\'s Hit Die, which it spends).');
    return 'modelled';
  } },
  { id: 'poisoner', kind: 'feat', re: /^poisoner$/, apply: c => {
    c.ext.resources = Object.assign(c.ext.resources || {}, { Poison: { uses: c.pb, reset: 'lr' } });
    addTrait(c, { name: 'Poisoner', when: 'onHit', once: 'turn', if: [{ has: { res: 'Poison' } }, { spell: false }], do: [{ damage: { dice: '2d8', type: 'poison', save: { ability: 'con', dc: 8 + c.pb + Math.max(c.M(3), c.M(4)) } } }, { lose: { res: 'Poison', n: 1 } }] });
    c.notes.push('Poisoner: the brewed doses\' 2d8 poison is played; the Poisoned condition and the bonus action to coat the weapon are not.');
    return 'modelled';
  } },
  { id: 'skulker', kind: 'feat', re: /^skulker$/, apply: c => { addSense(c.ext, 'blind', 10); c.notes.push('Skulker: Blindsight 10 ft is played; its stealth benefits are not.'); return 'modelled'; } },
  { id: 'speedy', kind: 'feat', re: /^speedy$/, apply: c => { c.ext.oaDis = true; return 'modelled'; } },      // its +10 ft is in the sheet's Speed
  { id: 'mounted combatant', kind: 'feat', re: /^mounted combatant$/, apply: c => { c.ext.mountedAdv = true; c.notes.push('Mounted Combatant: Advantage against smaller unmounted creatures is played while mounted; Veer and the redirected hit are not.'); return 'modelled'; } },
  { id: 'dual wielder', kind: 'feat', re: /^dual wielder$/, apply: c => offHand(c, c.named.some(x => /^two[- ]weapon fighting$/.test(x.key)), true) || { off: 'no Light weapon with a second melee weapon on the sheet' } },
  { id: 'shadow touched', kind: 'feat', phase: 'spells', re: /^shadow[- ]touched$/, apply: c => touched(c, 'Shadow Touched', 'invisibility', SHADOW_SPELLS) },
  { id: 'spell sniper', kind: 'feat', phase: 'spells', re: /^spell sniper$/, apply: c => {
    const atk = (c.ext.spellbook ? c.ext.spellbook.spells : []).filter(s => s.type === 'atk' && !s.useSaves);
    if (!atk.length) return { off: 'no spell with an attack roll on the sheet' };
    atk.forEach(s => { s.ext = Object.assign({}, s.ext, { closeShot: true }); });
    addTrait(c, { name: 'Spell Sniper', when: 'beforeAction', if: [{ spell: true }], do: [{ ignoreCover: true }] });
    return 'modelled';
  } },
  { id: 'elemental adept', kind: 'feat', phase: 'spells', each: true, re: /^elemental adept\b.*$/, apply: (c, e) => {
    const text = [e.name, e.body || '', String(c.f.featuresText || '')].join(' ').toLowerCase();
    const m = text.match(/elemental adept[^|\n]{0,12}?\b(acid|cold|fire|lightning|thunder)\b/) || String(e.body || '').toLowerCase().match(/\b(acid|cold|fire|lightning|thunder)\b/);
    if (!m) return { off: 'the sheet does not say which damage type' };
    const got = (c.ext.spellbook ? c.ext.spellbook.spells : []).filter(s => String((s.ext && s.ext.damageType) || '').toLowerCase() === m[1]);
    if (!got.length) return { off: `no ${m[1]} spell on the sheet` };
    got.forEach(s => { s.ext = Object.assign({}, s.ext, { ignoreRes: true, dieFx: { floor: 2 } }); });
    return 'modelled';
  } },
  { id: 'feats in the numbers', kind: 'feat', each: true, re: /^(?:athlete|medium armou?r master|martial weapon training|(?:lightly|moderately|heavily) armou?red|weapon master)$/, apply: () => 'counted' },
  { id: 'feats no fight rule', kind: 'feat', each: true, re: /^(?:actor|chef|crafter|keen mind|observant|ritual caster|skill expert|skilled|telepathic)$/, apply: () => 'counted' },
  { id: 'telekinetic', kind: 'feat', re: /^telekinetic$/, apply: () => ({ off: 'the bonus-action 5-ft shove with the mind is not played' }) },
  // 2024 subclass features (docs/ai-v2.md "2024 coverage"), level 3-10 first
  { id: 'colossus slayer', kind: 'class', cls: 'ranger', min: 3, each: true, re: /^(?:colossus slayer|hunter'?s prey(?!.*horde).*)$/, apply: c => {
    // the sheet may name both "Hunter's Prey" and the choice: one rule, and none beside Horde Breaker
    if (c.named.some(x => /horde breaker/.test(x.key))) return 'counted';
    if ((c.ext.traits || []).some(t => t.name === 'Colossus Slayer')) return 'modelled';
    addTrait(c,{ name: 'Colossus Slayer', when: 'onHit', once: 'turn', if: [{ targetHurt: true }, { spell: false }, { ownTurn: true }], do: [{ extraDamage: { dice: '1d8' } }] });
    return 'modelled';
  } },
  { id: 'horde breaker', kind: 'class', cls: 'ranger', min: 3, re: /^(?:hunter'?s prey.*horde breaker.*|horde breaker)$/, apply: c => { c.ext.hordeBreaker = true; return 'modelled'; } },
  { id: 'defensive tactics', kind: 'class', cls: 'ranger', min: 7, each: true, re: /^(?:defensive tactics.*|escape the horde|multiattack defense)$/, apply: (c, e) => {
    if (/multiattack/.test(e.key)) return { off: 'Disadvantage on later attacks from a creature that hit it: not played' };
    c.ext.oaDis = true;      // Escape the Horde: opportunity attacks against it have Disadvantage
    return 'modelled';
  } },
  { id: 'cutting words', kind: 'class', cls: 'bard', min: 3, re: /^cutting words$/, apply: c => {
    const b = c.lv('bard');
    c.ext.cutting = { die: b >= 15 ? 'd12' : b >= 10 ? 'd10' : b >= 5 ? 'd8' : 'd6' };
    c.notes.push('Cutting Words: played on attack rolls (a narrow hit turned); not on damage or checks.');
    return 'modelled';
  } },
  { id: 'iron mind', kind: 'class', cls: 'ranger', min: 7, re: /^iron mind$/, apply: COUNTED },
  { id: 'dread ambusher', kind: 'class', cls: 'ranger', min: 3, re: /^dread ambusher$/, apply: c => {
    const rl = c.lv('ranger');
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Dreadful Strike': { uses: Math.max(1, c.M(4)), reset: 'lr' } });
    addTrait(c, { name: 'Dreadful Strike', when: 'onHit', once: 'turn', if: [{ has: { res: 'Dreadful Strike' } }, { spell: false }], do: [{ extraDamage: { dice: rl >= 11 ? '2d8' : '2d6', type: 'psychic' } }, { lose: { res: 'Dreadful Strike', n: 1 } }] });
    return 'modelled';
  } },
  { id: 'umbral sight', kind: 'class', cls: 'ranger', min: 3, re: /^umbral sight$/, apply: c => { addSense(c.ext, 'dark', ((c.ext.senses || {}).dark || 0) + 60); return 'modelled'; } },
  { id: 'dreadful strikes', kind: 'class', cls: 'ranger', min: 3, re: /^dreadful strikes$/, apply: c => {
    addTrait(c, { name: 'Dreadful Strikes', when: 'onHit', once: 'turn', if: [{ spell: false }], do: [{ extraDamage: { dice: c.lv('ranger') >= 11 ? '1d6' : '1d4', type: 'psychic' } }] });
    return 'modelled';
  } },
  { id: 'tireless', kind: 'class', cls: 'ranger', min: 10, re: /^tireless$/, apply: c => { c.ext.vigor = Math.max(c.ext.vigor || 0, 4 + Math.max(1, c.M(4))); return 'modelled'; } },
  { id: 'psionic power', kind: 'class', min: 3, re: /^psionic power$/, apply: c => {
    if (!(c.lv('fighter') >= 3 && /psi/i.test(c.sub('fighter')))) return 'counted';       // a Soulknife's: its checks and whispers have no fight rule
    const fl = c.lv('fighter'), die = fl >= 17 ? 'd12' : fl >= 11 ? 'd10' : fl >= 5 ? 'd8' : 'd6', n = fl >= 17 ? 12 : fl >= 13 ? 10 : fl >= 9 ? 8 : fl >= 5 ? 6 : 4;
    const res = 'Psionic Energy', dice = `1${die}` + (c.M(3) > 0 ? ` + ${c.M(3)}` : '');
    c.ext.resources = Object.assign(c.ext.resources || {}, { [res]: { uses: n, reset: 'lr', srGain: 1 } });
    addTrait(c, { name: 'Psionic Strike', when: 'onHit', once: 'turn', if: [{ has: { res } }, { spell: false }], do: [{ extraDamage: { dice, type: 'force' } }, { lose: { res, n: 1 } }] });
    addTrait(c, { name: 'Protective Field', when: 'allyDamaged', reaction: true, if: [{ within: 30 }, { canAct: true }, { has: { res } }], do: [{ reduce: dice }, { lose: { res, n: 1 } }] });
    return 'modelled';
  } },
  { id: 'psychic blades', kind: 'class', cls: 'rogue', min: 3, re: /^(?:psychic blades|soul blades)$/, each: true, apply: (c, e) => e.key === 'soul blades' ? { off: 'Homing Strikes and Psychic Teleportation are not played' } : 'modelled' },
  { id: 'guided strike', kind: 'class', cls: 'cleric', min: 3, re: /^(?:channel divinity: )?guided strike$/, apply: c => {
    c.ext.toHitBoost = (c.ext.toHitBoost || []).concat([{ res: cdPool(c), flat: 10, name: 'Guided Strike' }]);
    return 'modelled';
  } },
  { id: 'radiance of the dawn', kind: 'class', cls: 'cleric', min: 3, sub: /light/i, auto: 'Radiance of the Dawn', subOnly: true, re: /^(?:channel divinity: )?radiance of the dawn$/, apply: c => {
    c.add({ name: 'Radiance of the Dawn (Channel Divinity)', actionSlot: 0, condition: 'default', targets: 8, type: 'atk', useSaves: true, halfOnSave: true, toHit: 8 + c.pb + c.M(4), dpr: `2d10 + ${c.lv('cleric')}`, target: 'enemy with least HP',
      ext: { range: 30, area: { shape: 'emanation', size: 30 }, saveAbility: 'con', damageType: 'radiant', magical: true, selective: true, resource: cdPool(c) } });
    return 'modelled';
  } },
  { id: 'warding flare', kind: 'class', cls: 'cleric', min: 3, sub: /light/i, auto: 'Warding Flare', re: /^(?:improved )?warding flare$/, apply: c => {
    c.ext.wardingFlare = 'Warding Flare';
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Warding Flare': { uses: Math.max(1, c.M(4)), reset: c.lv('cleric') >= 6 ? 'sr' : 'lr' } });
    return 'modelled';
  } },
  { id: "nature's wrath", kind: 'class', cls: 'paladin', min: 3, re: /^(?:channel divinity: )?nature'?s wrath$/, apply: c => {
    c.add({ name: "Nature's Wrath (Channel Divinity)", actionSlot: 0, condition: 'default', targets: 8, type: 'debuff', saveDC: 8 + c.pb + c.M(5), target: 'enemy with highest DPR',
      buff: { duration: 'repeat the save each round', condition: 'Restrained' }, ext: { range: 15, area: { shape: 'emanation', size: 15 }, saveAbility: 'str', magical: true, selective: true, resource: cdPool(c) } });
    return 'modelled';
  } },
  { id: "land's aid", kind: 'class', cls: 'druid', min: 3, re: /^land'?s aid$/, apply: c => {
    const dl = c.lv('druid');
    c.add({ name: "Land's Aid (Wild Shape)", actionSlot: 0, freq: { reset: 'sr', uses: dl >= 17 ? 4 : dl >= 6 ? 3 : 2 }, condition: 'default', targets: 4, type: 'atk', useSaves: true, halfOnSave: true, toHit: 8 + c.pb + c.M(4), dpr: `${dl >= 14 ? 4 : dl >= 10 ? 3 : 2}d6`, target: 'enemy with least HP',
      ext: { range: 60, area: { shape: 'sphere', size: 10 }, saveAbility: 'con', damageType: 'necrotic', magical: true, selective: true } });
    c.notes.push("Land's Aid: the damage is played (its uses are its own, not Wild Shape's); the healing flower is not.");
    return 'modelled';
  } },
  { id: 'hand of harm', kind: 'class', cls: 'monk', min: 3, sub: /mercy/i, auto: 'Hand of Harm', re: /^hand of harm$/, apply: c => {
    addTrait(c, { name: 'Hand of Harm', when: 'onHit', once: 'turn', if: [{ melee: true }, { spell: false }, { has: { res: 'Focus Points' } }], do: [{ extraDamage: { dice: `1${martialDie(c)}` + (c.M(4) > 0 ? ` + ${c.M(4)}` : ''), type: 'necrotic' } }, { lose: { res: 'Focus Points', n: 1 } }] });
    return 'modelled';
  } },
  { id: 'hand of healing', kind: 'class', cls: 'monk', min: 3, sub: /mercy/i, auto: 'Hand of Healing', re: /^hand of healing$/, apply: c => {
    c.add({ name: 'Hand of Healing (1 Focus Point)', actionSlot: 1, condition: 'ally under half HP', type: 'heal', amount: `1${martialDie(c)}` + (c.M(4) > 0 ? ` + ${c.M(4)}` : ''), target: 'ally with the least HP', ext: { range: 5, resource: 'Focus Points' } });
    return 'modelled';
  } },
  { id: 'elemental burst', kind: 'class', cls: 'monk', min: 6, sub: /element/i, auto: 'Elemental Burst', re: /^elemental burst$/, apply: c => {
    c.add({ name: 'Elemental Burst (2 Focus Points)', actionSlot: 0, condition: 'default', targets: 8, type: 'atk', useSaves: true, halfOnSave: true, toHit: 8 + c.pb + c.M(4), dpr: `3${martialDie(c)}`, target: 'enemy with least HP',
      ext: { range: 120, area: { shape: 'sphere', size: 20 }, saveAbility: 'dex', damageType: 'fire', magical: true, selective: true, resource: 'Focus Points', resourceCost: 2 } });
    return 'modelled';
  } },
  { id: 'open hand technique', kind: 'class', cls: 'monk', min: 3, phase: 'spells', re: /^open hand technique$/, apply: c => {   // after Flurry of Blows is built
    const fl = c.actions.find(a => /^Flurry of Blows/.test(a.name));
    if (!fl) return { off: 'no Flurry of Blows on the sheet' };
    addTrait(c, { name: 'Open Hand Technique', when: 'onHit', once: 'turn', if: [{ weapon: fl.name }], do: [{ condition: { name: 'Prone', save: { ability: 'dex', dc: 8 + c.pb + c.M(4) }, lasts: 'fight' } }] });
    return 'modelled';
  } },
  { id: "dark one's blessing", kind: 'class', cls: 'warlock', min: 3, re: /^dark one'?s blessing$/, apply: c => { c.ext.killTemp = Math.max(1, c.M(5) + c.lv('warlock')); return 'modelled'; } },
  { id: 'pact of the blade', kind: 'class', cls: 'warlock', re: /^pact of the blade$/, apply: () => 'counted' },
  { id: 'thirsting blade', kind: 'class', cls: 'warlock', min: 5, each: true, re: /^(?:thirsting|devouring) blade$/, apply: () => 'modelled' },       // the extra attacks (build)
  { id: 'lifedrinker', kind: 'class', cls: 'warlock', min: 9, re: /^lifedrinker$/, apply: c => {
    addTrait(c, { name: 'Lifedrinker', when: 'onHit', once: 'turn', if: [{ spell: false }], do: [{ extraDamage: { dice: '1d6', type: 'necrotic' } }] });
    return 'modelled';
  } },
  { id: 'fiendish vigor', kind: 'class', cls: 'warlock', min: 2, re: /^fiendish vigor$/, apply: c => { c.ext.vigor = Math.max(c.ext.vigor || 0, 12); return 'modelled'; } },
  { id: 'eldritch mind', kind: 'class', cls: 'warlock', min: 2, re: /^eldritch mind$/, apply: c => { c.ext.warCaster = true; return 'modelled'; } },
  { id: 'armor of shadows', kind: 'class', cls: 'warlock', re: /^(?:armor of shadows|lessons of the first ones|pact of the tome|eldritch spear)$/, each: true, apply: () => 'counted' },
  { id: 'witch sight', kind: 'class', cls: 'warlock', min: 2, re: /^witch sight$/, apply: c => { addSense(c.ext, 'truth', 30); return 'modelled'; } },
  { id: 'radiant soul', kind: 'class', cls: 'warlock', min: 6, sub: /celestial/i, auto: 'Radiant Soul', re: /^radiant soul$/, apply: c => { addResist(c.ext, 'radiant'); c.notes.push('Radiant Soul: the Radiant resistance is played; the Charisma added to a spell\'s damage is not.'); return 'modelled'; } },
  { id: 'celestial resilience', kind: 'class', cls: 'warlock', min: 10, re: /^celestial resilience$/, apply: c => { c.ext.vigor = Math.max(c.ext.vigor || 0, c.lv('warlock') + Math.max(0, c.M(5))); return 'modelled'; } },
  { id: 'searing vengeance', kind: 'class', cls: 'warlock', min: 14, re: /^searing vengeance$/, apply: c => {
    if (c.ext.undying) return { off: 'another feature already keeps it up at 0 hit points' };
    c.ext.undying = { half: true, res: 'Searing Vengeance' };
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Searing Vengeance': { uses: 1, reset: 'lr' } });
    c.notes.push('Searing Vengeance: getting back up with half its hit points is played; the burst of radiance is not.');
    return 'modelled';
  } },
  { id: 'steps of the fey', kind: 'class', cls: 'warlock', min: 3, phase: 'spells', re: /^steps of the fey$/, apply: c => {
    const s = c.ext.spellbook && c.ext.spellbook.spells.find(x => x.name.toLowerCase() === 'misty step');
    if (!s) return { off: 'Misty Step is not in the sheet\'s spell list' };
    const k = 'Steps of the Fey';
    s.ext = Object.assign({}, s.ext, { freeCast: k });
    c.ext.resources = Object.assign(c.ext.resources || {}, { [k]: { uses: Math.max(1, c.M(5)), reset: 'lr' } });
    return 'modelled';
  } },
  { id: 'psychic defenses', kind: 'class', cls: 'sorcerer', min: 6, re: /^psychic defen[cs]es$/, apply: c => { addResist(c.ext, 'psychic'); addAdvVs(c.ext, 'charmed'); addAdvVs(c.ext, 'frightened'); return 'modelled'; } },
  { id: 'tides of chaos', kind: 'class', cls: 'sorcerer', min: 3, re: /^tides of chaos$/, apply: c => { c.ext.luck = (c.ext.luck || 0) + 1; c.notes.push('Tides of Chaos: its Advantage is played as one luck point a day; no Wild Magic Surge.'); return 'modelled'; } },
  { id: 'psi guarded mind', kind: 'class', cls: 'fighter', min: 10, sub: /psi/i, re: /^guarded mind$/, apply: c => { addResist(c.ext, 'psychic'); return 'modelled'; } },
  { id: 'arcane ward', kind: 'class', cls: 'wizard', min: 3, sub: /abjur/i, auto: 'Arcane Ward', re: /^arcane ward$/, apply: c => {
    c.ext.arcaneWard = 2 * c.lv('wizard') + Math.max(0, c.M(3));
    c.notes.push('Arcane Ward: the ward starts each fight full; it is not refilled by casting Abjuration spells.');
    return 'modelled';
  } },
  { id: 'rage of the wilds', kind: 'class', cls: 'barbarian', min: 3, re: /^rage of the wilds.*$/, apply: (c, e) => {
    const rage = c.actions.find(a => a.name === 'Rage');
    const t = [e.name, e.body || '', String(c.f.featuresText || '')].join(' ').toLowerCase();
    if (!rage) return { off: 'no Rage on the sheet' };
    if (/\b(?:eagle|wolf)\b/.test(t) && !/\bbear\b/.test(t)) return { off: 'the Eagle and Wolf options are not played' };
    rage.ext.resist = ['acid', 'bludgeoning', 'cold', 'fire', 'lightning', 'piercing', 'poison', 'slashing', 'thunder'];
    c.notes.push('Rage of the Wilds: played as the Bear (resistance to all but Force, Necrotic, Psychic and Radiant).');
    return 'modelled';
  } },
  { id: 'vitality of the tree', kind: 'class', cls: 'barbarian', min: 3, re: /^vitality of the tree$/, apply: c => { c.ext.vigor = Math.max(c.ext.vigor || 0, c.lv('barbarian')); c.notes.push('Vitality of the Tree: the Vitality Surge is played once after each rest; the Life-Giving Force is not.'); return 'modelled'; } },
  { id: 'warrior of the gods', kind: 'class', cls: 'barbarian', min: 3, re: /^warrior of the gods$/, apply: c => {
    const bl = c.lv('barbarian'), n = bl >= 17 ? 7 : bl >= 12 ? 6 : bl >= 6 ? 5 : 4;
    c.add({ name: 'Warrior of the Gods', actionSlot: 1, freq: { reset: 'lr', uses: n }, condition: 'is under half HP', type: 'heal', amount: `${Math.ceil(n / 2)}d12`, target: 'self', ext: { range: 0, pool: { dice: n, die: 12, maxPer: Math.ceil(n / 2) } } });
    return 'modelled';
  } },
  // names with no rule of their own: spell lists (the sheet's spells are read), proficiencies and out-of-fight features
  { id: '2024 counted', kind: 'class', each: true, re: /^(?:(?:oath of [a-z' ]+|[a-z]+ domain|archfey|celestial|fiend|great old one|draconic|psionic|clockwork|gloom stalker|fey wanderer) spells|.* savant|bonus proficiencies|magical discoveries|divine sense|animal speaker|manipulate elements|war bond|mage hand legerdemain|implements of mercy)$/, apply: () => 'counted' },
  // Pact of the Chain: the familiar cast before the day, an Owl (no form is on the sheets); it cannot attack and takes the Help action
  { id: 'pact of the chain', kind: 'class', cls: 'warlock', re: /^pact of the chain$/, apply: c => {
    c.ext.companion = [].concat(c.ext.companion || [], [owlFamiliar()]).filter(Boolean);
    return 'modelled';
  } },
  // the action itself is made with Trip and Poison (build), before this phase
  { id: 'cunning strike withdraw', kind: 'class', phase: 'spells', re: /^cunning strike(?::| -)? ?withdraw$/, apply: c => c.actions.some(a => a.ext && a.ext.withdraw) ? 'modelled' : { off: 'no melee or ranged attack with Sneak Attack to withdraw after' } },
  // the other Metamagic options the War Table plays (docs/ai-v2.md "Phase 14"): copies of the best spells that fit, each for its Sorcery Points
  { id: 'twinned spell', kind: 'class', cls: 'sorcerer', min: 2, phase: 'spells', re: /^(?:metamagic: )?twinned spell$/, apply: c => metaCopies(c, 'Twinned', 1,
    s => s.level > 0 && s.upcastTargets > 0 && !(s.ext && s.ext.darts), q => { q.targets = (q.targets || 1) + q.upcastTargets; }) },
  { id: 'heightened spell', kind: 'class', cls: 'sorcerer', min: 2, phase: 'spells', re: /^(?:metamagic: )?heightened spell$/, apply: c => metaCopies(c, 'Heightened', 2,
    s => (s.useSaves || s.type === 'debuff') && (s.targets || 1) === 1 && !(s.ext && s.ext.area), q => { q.ext.heighten = true; }) },
  { id: 'careful spell', kind: 'class', cls: 'sorcerer', min: 2, phase: 'spells', re: /^(?:metamagic: )?careful spell$/, apply: c => metaCopies(c, 'Careful', 1,
    s => (s.useSaves || s.type === 'debuff') && !!(s.ext && s.ext.area) && !(s.ext.area.selective), q => { q.ext.careful = true; }) },
  { id: 'empowered spell', kind: 'class', cls: 'sorcerer', min: 2, phase: 'spells', re: /^(?:metamagic: )?empowered spell$/, apply: c => metaCopies(c, 'Empowered', 1,
    s => s.type === 'atk' && /d\d/.test(String(s.dpr || '')), q => { q.ext.dieFx = { empower: Math.max(1, c.M(5)) }; }, true) },
  { id: 'subtle spell', kind: 'class', cls: 'sorcerer', min: 2, phase: 'spells', re: /^(?:metamagic: )?subtle spell$/, apply: c => metaCopies(c, 'Subtle', 1,
    s => s.level > 0, q => { q.ext.subtle = true; }) },
  { id: 'metamagic other', kind: 'class', each: true, re: /^(?:distant|extended|transmuted|seeking) spell$/, apply: () => ({ off: 'this Metamagic option is not modelled' }) },
  // Paladin (Vengeance, 2024): Vow of Enmity, Advantage on attack rolls against one creature within 30 ft for a Channel Divinity use; it moves when that creature drops.
  // Used with its first Attack action against a foe in 30 ft (encounter.js vowUp); the 1-minute length is the fight
  { id: 'vow of enmity', kind: 'class', cls: 'paladin', min: 3, sub: /vengeance/i, auto: 'Vow of Enmity', subOnly: true, re: /^(?:channel divinity: )?vow of enmity$/, apply: c => {
    c.add({ name: 'Vow of Enmity (Channel Divinity)', actionSlot: 5, type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { resource: cdPool(c), vow: true, mark: { range: 30 }, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'maneuver other', kind: 'class', each: true, re: /^(?:evasive footwork|feinting attack|lunging attack|rally|commander's strike|bait and switch|commanding presence|tactical assessment|ambush|grappling strike|quick toss|sweeping attack)$/,
    apply: () => ({ off: 'a maneuver with no model (decided after the roll, an ally, or a check)' }) },
  // Phase 15: levels 11-20 (docs/ai-v2.md "Phase 15")
  { id: 'elusive', kind: 'class', cls: 'rogue', min: 18, auto: 'Elusive', re: /^elusive$/, apply: c => { c.ext.elusive = true; return 'modelled'; } },
  { id: 'stroke of luck', kind: 'class', cls: 'rogue', min: 20, auto: 'Stroke of Luck', re: /^stroke of luck$/, apply: c => {
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Stroke of Luck': { uses: 1, reset: 'sr' } });
    c.ext.strokeLuck = 'Stroke of Luck';
    return 'modelled';
  } },
  { id: 'death strike', kind: 'class', cls: 'rogue', min: 17, sub: /assassin/i, auto: 'Death Strike', subOnly: true, re: /^death strike$/, apply: c => { c.ext.deathStrike = 8 + c.M(1) + c.pb; return 'modelled'; } },
  { id: 'slippery mind', kind: 'class', re: /^slippery mind$/, apply: COUNTED },
  { id: 'improved cunning strike', kind: 'class', re: /^improved cunning strike$/, apply: () => ({ off: 'two Cunning Strike effects on one hit: a hit carries one rider here' }) },
  { id: 'devious strikes daze', kind: 'class', re: /^(?:devious strikes?(?::| -)? ?)?daze$/, apply: () => ({ off: 'Daze (only one of move, action or bonus action on its next turn) has no rule' }) },
  { id: 'rogue 13-17 other', kind: 'class', each: true, re: /^(?:envenom weapons|thief's reflexes|use magic device|spell thief|versatile trickster|rend mind|psychic veil)$/, apply: (c, e) => ({ off: {
    'envenom weapons': 'the Poison option\'s 2d6 a failed save: Cunning Strike Poison is a condition only here', "thief's reflexes": 'two turns in the first round: no second turn in the order',
    'use magic device': 'magic item charges and scrolls (out of the fight)', 'spell thief': 'a reaction that takes a spell from its caster: no rule',
    'versatile trickster': 'Mage Hand trips: no Mage Hand on the board', 'rend mind': 'a Psychic Blade rider (Soulknife): no Psychic Blade model',
    'psychic veil': 'an hour of Invisibility before the fight: no pre-fight invisibility' }[e.key] }) },
  { id: "nature's veil", kind: 'class', cls: 'ranger', min: 14, auto: "Nature's Veil", re: /^nature's veil$/, apply: c => {
    c.add({ name: "Nature's Veil", actionSlot: 1, freq: { reset: 'lr', uses: Math.max(1, c.M(4)) }, condition: 'default', type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { range: 0, magical: true } });
    return 'modelled';
  } },
  { id: 'feral senses', kind: 'class', cls: 'ranger', min: 18, auto: 'Feral Senses', re: /^feral senses$/, apply: c => { c.ext.blindsight = true; addSense(c.ext, 'blind', 30); return 'modelled'; } },
  { id: "superior hunter's defense", kind: 'class', cls: 'ranger', min: 15, sub: /hunter/i, auto: "Superior Hunter's Defense", subOnly: true, re: /^superior hunter'?s defen[cs]e$/, apply: c => {
    c.add({ name: "Superior Hunter's Defense", actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { react: { roll: true } } });
    return 'modelled';
  } },
  { id: 'ranger 11-15 other', kind: 'class', each: true, re: /^(?:superior hunter'?s prey|stalker'?s flurry|shadowy dodge|fey reinforcements|misty wanderer|share spells)$/, apply: (c, e) => ({ off: {
    "superior hunter's prey": 'the mark\'s die on a second creature within 30 ft: no rule for damage that leaps', "superior hunters prey": 'the mark\'s die on a second creature within 30 ft: no rule for damage that leaps',
    "stalker's flurry": 'the second attack or fright after Dreadful Strike is not played','shadowy dodge': 'a reaction teleport after an attack: no rule',
    'fey reinforcements': 'a free Summon Fey: give the spell its slot', 'misty wanderer': 'free Misty Steps with an ally along: no rule for taking an ally',
    'share spells': 'a self spell on the beast too: no rule' }[e.key] || 'not modelled' }) },
  { id: 'body and mind', kind: 'class', re: /^body and mind$/, apply: COUNTED },
  { id: 'eldritch master', kind: 'class', cls: 'warlock', min: 20, re: /^eldritch master$/, apply: () => ({ off: 'Magical Cunning gives back every Pact slot: Magical Cunning (between fights) is not modelled' }) },
  // Phase 15 step 6: Cleric and Druid 11-20 (docs/ai-v2.md "Phase 15")
  { id: 'sear undead', kind: 'class', cls: 'cleric', min: 5, auto: 'Sear Undead', re: /^sear undead$/, apply: c => {
    const tu = c.actions.find(a => /^Turn Undead/.test(a.name));
    if (!tu) return { off: 'no Turn Undead to ride on' };
    tu.ext = Object.assign({}, tu.ext, { failDmg: { dice: Math.max(1, c.M(4)) + 'd8', type: 'radiant' } });
    return 'modelled';
  } },
  { id: 'disciple of life', kind: 'class', cls: 'cleric', min: 3, sub: /life/i, auto: 'Disciple of Life', subOnly: true, re: /^disciple of life$/, apply: c => { c.ext.disciple = true; return 'modelled'; } },
  { id: 'blessed healer', kind: 'class', cls: 'cleric', min: 6, sub: /life/i, auto: 'Blessed Healer', subOnly: true, re: /^blessed healer$/, apply: c => { c.ext.blessedHealer = true; return 'modelled'; } },
  { id: 'supreme healing', kind: 'class', cls: 'cleric', min: 17, sub: /life/i, auto: 'Supreme Healing', subOnly: true, re: /^supreme healing$/, apply: c => { c.ext.healMax = true; return 'modelled'; } },
  { id: 'avatar of battle', kind: 'class', cls: 'cleric', min: 17, sub: /war/i, auto: 'Avatar of Battle', subOnly: true, re: /^avatar of battle$/, apply: c => {
    const r = listOfTypes(c.ext.resist);
    ['bludgeoning', 'piercing', 'slashing'].forEach(t => { if (r.indexOf(t) < 0) r.push(t); });
    c.ext.resist = r;
    return 'modelled';
  } },
  { id: 'greater divine intervention', kind: 'class', re: /^greater divine intervention$/, apply: () => ({ off: 'Wish has no model (unbounded)' }) },
  { id: 'cleric 17 other', kind: 'class', each: true, re: /^(?:corona of light|improved duplicity|keeper of souls|stormborn|wrath of the storm)$/, apply: (c, e) => ({ off: {
    'corona of light': 'Disadvantage on saves against fire and radiant spells in its light: no Radiance of the Dawn or per-spell save rule',
    'improved duplicity': 'no Invoke Duplicity illusion on the board', 'keeper of souls': 'not modelled', 'stormborn': 'not modelled', 'wrath of the storm': 'not modelled' }[e.key] }) },
  { id: 'lunar form', kind: 'class', cls: 'druid', min: 14, sub: /moon/i, auto: 'Lunar Form', subOnly: true, re: /^lunar form$/, apply: c => {
    addTrait(c, { name: 'Lunar Form', when: 'onHit', once: 'turn', if: [{ shaped: true }, { spell: false }], do: [{ extraDamage: { dice: '2d10', type: 'radiant' } }] });
    return 'modelled';
  } },
  { id: 'moonlight step', kind: 'class', cls: 'druid', min: 10, sub: /moon/i, auto: 'Moonlight Step', subOnly: true, re: /^moonlight step$/, apply: c => {
    c.add({ name: 'Moonlight Step', actionSlot: 1, freq: { reset: 'lr', uses: Math.max(1, c.M(4)) }, condition: 'default', type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, teleport: 30, wtOnly: true, advOnce: true, magical: true } });
    return 'modelled';
  } },
  { id: "nature's ward", kind: 'class', cls: 'druid', min: 10, sub: /land/i, auto: "Nature's Ward", subOnly: true, re: /^nature'?s ward$/, apply: c => {
    c.ext.condImmune = (c.ext.condImmune || []).concat((c.ext.condImmune || []).indexOf('poisoned') < 0 ? ['poisoned'] : []);
    const land = (c.sub('druid') + ' ' + String(c.f.featuresText || '')).toLowerCase().match(/\b(arid|polar|temperate|tropical)\b/);
    if (land) { const t = { arid: 'fire', polar: 'cold', temperate: 'lightning', tropical: 'poison' }[land[1]], r = listOfTypes(c.ext.resist); if (r.indexOf(t) < 0) r.push(t); c.ext.resist = r; }
    else c.notes.push("Nature's Ward: the sheet does not name its land, so only the Poisoned immunity is played.");
    return 'modelled';
  } },
  // Circle of the Stars (docs/ai-v2.md "Phase 13b as built"; Tasha's wording, not checked against the 2024 book). Cosmic Omen: the day's Weal or Woe
  // (omenRoll at each long rest), Wis-modifier uses; Woe is a Cutting Words d6 on a foe's attack roll within 30 ft, Weal a d6 on a failed save of its side
  { id: 'cosmic omen', kind: 'class', cls: 'druid', min: 6, sub: /stars/i, auto: 'Cosmic Omen', subOnly: true, re: /^cosmic omen$/, apply: c => {
    if (c.ext.cutting) return { off: 'Cutting Words already uses the same reaction slot on this sheet' };
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Cosmic Omen': { uses: Math.max(1, c.M(4)), reset: 'lr' } });
    c.ext.cosmicOmen = true;
    c.ext.cutting = { die: 'd6', res: 'Cosmic Omen', name: 'Cosmic Omen (Woe)', range: 30, omen: 'woe' };
    c.add({ name: 'Cosmic Omen (Weal)', actionSlot: 4, condition: 'default', targets: 1, type: 'buff', target: 'ally with the least HP', buff: { duration: '1 round' },
      ext: { boost: { die: 'd6', within: 30, self: true, others: true }, react: { on: ['save'] }, resource: 'Cosmic Omen', omen: 'weal', wtOnly: true } });
    c.notes.push('Cosmic Omen: Woe is played on foes\' attack rolls and Weal on its side\'s saves; Woe on saves and Weal on attack rolls are not.');
    return 'modelled';
  } },
  { id: 'twinkling constellations', kind: 'class', cls: 'druid', min: 10, sub: /stars/i, auto: 'Twinkling Constellations', subOnly: true, re: /^twinkling constellations$/, apply: c => starUpgrade(c, 'twinkling') },
  { id: 'full of stars', kind: 'class', cls: 'druid', min: 14, sub: /stars/i, auto: 'Full of Stars', subOnly: true, re: /^full of stars$/, apply: c => starUpgrade(c, 'full') },
  { id: 'druid 10-15 other', kind: 'class', each: true, re: /^(?:wild resurgence|nature'?s sanctuary|oceanic gift)$/, apply: (c, e) => ({ off: {
    'wild resurgence': 'trading slots and Wild Shape uses in a fight: no rule', "nature's sanctuary": 'a moving cube of half cover: no rule', "natures sanctuary": 'a moving cube of half cover: no rule',
    'oceanic gift': 'no Wrath of the Sea model' }[e.key] || 'not modelled' }) },
  { id: 'primal order', kind: 'class', re: /^primal order.*$/, apply: COUNTED },
  { id: 'circle and domain spells', kind: 'class', re: /^(?:circle of the [a-z ]+ spells|[a-z ]+ domain spells|circle spells|domain spells)$/, apply: COUNTED },
  // the spell side, once the list is built: Blessed Strikes and Elemental Fury (a choice of two), Divine Intervention
  { id: 'blessed strikes', kind: 'class', cls: 'cleric', min: 7, phase: 'spells', re: /^(?:blessed strikes|potent spellcasting|blessed strikes:? ?\(?potent spellcasting\)?)$/, apply: (c, e) => {
    if (c.ledger.some(l => l.id === 'divine strike')) { c.blessed = 'strike'; return 'modelled'; }
    const t = (e.name + ' ' + (e.body || '') + ' | ' + c.named.map(x => x.key).join(' | ')).toLowerCase();     // the option named on its own line counts
    let o = /potent spellcasting/.test(t) ? 'potent' : /divine strike/.test(t) ? 'strike' : '';
    if (o === 'potent') c.used.push('potent spellcasting');
    if (!o) { o = dmgCantrip(c) ? 'potent' : 'strike'; c.notes.push(`Blessed Strikes: the sheet does not say which option, so it is played as ${o === 'potent' ? 'Potent Spellcasting (it has a damage cantrip)' : 'Divine Strike (no damage cantrip)'}.`); }
    c.blessed = o;
    if (o === 'potent') { potentOn(c); return 'modelled'; }
    divineStrike(c);
    return 'modelled';
  } },
  { id: 'improved blessed strikes', kind: 'class', cls: 'cleric', min: 14, phase: 'spells', re: /^improved blessed strikes$/, apply: c =>
    c.blessed === 'potent' ? { off: 'Potent Spellcasting\'s temporary HP when a cantrip deals damage: not modelled' } : c.blessed === 'strike' ? 'modelled' : { off: 'no Blessed Strikes read' } },
  { id: 'elemental fury', kind: 'class', cls: 'druid', min: 7, phase: 'spells', re: /^(?:elemental fury|primal strike|elemental fury:? ?\(?(?:primal strike|potent spellcasting)\)?)$/, apply: (c, e) => {
    const t = (e.name + ' ' + (e.body || '') + ' | ' + c.named.map(x => x.key).join(' | ')).toLowerCase(), moon = /moon/i.test(c.sub('druid'));
    let o = /primal strike/.test(t) ? 'primal' : /potent spellcasting/.test(t) ? 'potent' : '';
    if (o) c.used.push(o === 'primal' ? 'primal strike' : 'potent spellcasting');
    if (!o) { o = moon || !dmgCantrip(c) ? 'primal' : 'potent'; c.notes.push(`Elemental Fury: the sheet does not say which option, so it is played as ${o === 'primal' ? 'Primal Strike' + (moon ? ' (Circle of the Moon)' : ' (no damage cantrip)') : 'Potent Spellcasting'}.`); }
    c.fury = o;
    if (o === 'potent') { potentOn(c); return 'modelled'; }
    addTrait(c, { name: 'Primal Strike', when: 'onHit', once: 'turn', if: [{ spell: false }], do: [{ extraDamage: { dice: c.lv('druid') >= 15 ? '2d8' : '1d8', type: 'thunder' } }] });
    return 'modelled';
  } },
  { id: 'improved elemental fury', kind: 'class', cls: 'druid', min: 15, phase: 'spells', re: /^improved elemental fury$/, apply: c => {
    if (c.fury === 'primal') return 'modelled';
    if (c.fury !== 'potent') return { off: 'no Elemental Fury read' };
    (c.ext.spellbook ? c.ext.spellbook.spells : []).forEach(s => { if (!s.level && s.ext && s.ext.range >= 10) s.ext = Object.assign({}, s.ext, { range: s.ext.range + 300 }); });
    return 'modelled';
  } },
  // Phase 15 step 7: Wizard, Sorcerer and Bard 11-20 (docs/ai-v2.md "Phase 15")
  { id: 'spell mastery', kind: 'class', cls: 'wizard', min: 18, phase: 'spells', auto: 'Spell Mastery', re: /^spell mastery$/, apply: (c, e) => {
    const got = [1, 2].map(L => pickSpells(c, e, L, 1)[0]).filter(Boolean);
    if (!got.length) return { off: 'no 1st- or 2nd-level spell cast as an action' };
    got.forEach(s => { const k = `Spell Mastery (${s.name})`; s.ext = Object.assign({}, s.ext, { freeCast: k }); c.ext.resources = Object.assign(c.ext.resources || {}, { [k]: { uses: 999, reset: 'fight', atWill: true } }); });
    c.notes.push('Spell Mastery: ' + got.map(s => s.name).join(' and ') + ' at will.');
    return 'modelled';
  } },
  { id: 'signature spells', kind: 'class', cls: 'wizard', min: 20, phase: 'spells', auto: 'Signature Spells', re: /^signature spells?$/, apply: (c, e) => {
    const got = pickSpells(c, e, 3, 2);
    if (!got.length) return { off: 'no 3rd-level spell cast as an action' };
    got.forEach(s => { const k = `Signature Spell (${s.name})`; s.ext = Object.assign({}, s.ext, { freeCast: k }); c.ext.resources = Object.assign(c.ext.resources || {}, { [k]: { uses: 1, reset: 'sr' } }); });
    c.notes.push('Signature Spells: ' + got.map(s => s.name).join(' and ') + ', once a short rest each without a slot.');
    return 'modelled';
  } },
  { id: 'potent cantrip', kind: 'class', cls: 'wizard', min: 3, sub: /evoc/i, auto: 'Potent Cantrip', subOnly: true, phase: 'spells', re: /^potent cantrip$/, apply: c => {
    const sb = c.ext.spellbook;
    if (!sb) return { off: 'no spell list on the sheet' };
    sb.spells.forEach(s => { if (s.level || s.type !== 'atk' || !s.dpr) return; if (s.useSaves) s.halfOnSave = true; else s.ext = Object.assign({}, s.ext, { missHalf: true }); });
    return 'modelled';
  } },
  { id: 'sculpt spells', kind: 'class', cls: 'wizard', min: 6, sub: /evoc/i, auto: 'Sculpt Spells', subOnly: true, phase: 'spells', re: /^sculpt spells$/, apply: c => {
    evocations(c).forEach(s => { if (s.ext && s.ext.area && !s.ext.area.selective) s.ext = Object.assign({}, s.ext, { careful: true }); });
    return 'modelled';
  } },
  { id: 'empowered evocation', kind: 'class', cls: 'wizard', min: 10, sub: /evoc/i, auto: 'Empowered Evocation', subOnly: true, phase: 'spells', re: /^empowered evocation$/, apply: c => {
    const n = c.M(3);
    if (n > 0) evocations(c).forEach(s => { if (oneRoll(s)) { s.dpr = s.dpr + ' + ' + n; if (s.ext && s.ext.wtDpr) s.ext = Object.assign({}, s.ext, { wtDpr: s.ext.wtDpr + ' + ' + n }); } });
    return 'modelled';
  } },
  { id: 'overchannel', kind: 'class', cls: 'wizard', min: 14, sub: /evoc/i, auto: 'Overchannel', subOnly: true, phase: 'spells', re: /^overchannel$/, apply: c => {
    const sb = c.ext.spellbook, fit = sb ? sb.spells.filter(s => s.level >= 1 && s.level <= 5 && s.type === 'atk' && s.dpr && !(s.ext && s.ext.darts)) : [];
    if (!fit.length) return { off: 'no damage spell of levels 1-5' };
    fit.forEach(s => { s.ext = Object.assign({}, s.ext, { overchannel: true }); });
    c.ext.resources = Object.assign(c.ext.resources || {}, { Overchannel: { uses: 1, reset: 'lr' } });
    return 'modelled';
  } },
  { id: 'arcane apotheosis', kind: 'class', cls: 'sorcerer', min: 20, auto: 'Arcane Apotheosis', re: /^arcane apotheosis$/, apply: c => { c.ext.apotheosis = true; return 'modelled'; } },
  { id: 'elemental affinity', kind: 'class', cls: 'sorcerer', min: 6, sub: /dragon|draconic/i, auto: 'Elemental Affinity', subOnly: true, phase: 'spells', re: /^(?:draconic )?elemental affinity.*$/, apply: (c, e) => {
    const t = [c.sub('sorcerer'), e.name, e.body || '', c.named.map(x => x.name).join(' | '), String(c.f.featuresText || '')].join(' | ').toLowerCase();
    const m = t.match(/\b(acid|cold|fire|lightning|poison)\b/) || t.match(/\b(red|gold|brass|blue|bronze|white|silver|black|copper|green)\b/);
    if (!m) return { off: 'the sheet does not name the damage type' };
    const ty = { red: 'fire', gold: 'fire', brass: 'fire', blue: 'lightning', bronze: 'lightning', white: 'cold', silver: 'cold', black: 'acid', copper: 'acid', green: 'poison' }[m[1]] || m[1];
    const r = listOfTypes(c.ext.resist); if (r.indexOf(ty) < 0) r.push(ty); c.ext.resist = r;
    const n = c.M(5);
    if (n > 0 && c.ext.spellbook) c.ext.spellbook.spells.forEach(s => { if (oneRoll(s) && s.ext && s.ext.damageType === ty) { s.dpr = s.dpr + ' + ' + n; if (s.ext.wtDpr) s.ext = Object.assign({}, s.ext, { wtDpr: s.ext.wtDpr + ' + ' + n }); } });
    c.notes.push(`Elemental Affinity: ${ty}.`);
    return 'modelled';
  } },
  { id: 'dragon wings', kind: 'class', cls: 'sorcerer', min: 14, sub: /dragon|draconic/i, auto: 'Dragon Wings', subOnly: true, re: /^dragon wings$/, apply: c => {
    c.add({ name: 'Dragon Wings', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, grantFly: 60 } });
    return 'modelled';
  } },
  { id: 'dragon companion', kind: 'class', cls: 'sorcerer', min: 18, sub: /dragon|draconic/i, auto: 'Dragon Companion', subOnly: true, phase: 'spells', re: /^dragon companion$/, apply: c => {
    const sd = c.ext.spellbook && c.ext.spellbook.spells.find(s => /^summon dragon$/i.test(s.name));
    if (!sd) return { off: 'Summon Dragon is not in its spell list' };
    sd.ext = Object.assign({}, sd.ext, { freeCast: 'Dragon Companion' });
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Dragon Companion': { uses: 1, reset: 'lr' } });
    return 'modelled';
  } },
  { id: 'battle magic', kind: 'class', cls: 'bard', min: 14, sub: /valou?r/i, auto: 'Battle Magic', subOnly: true, re: /^battle magic$/, apply: c => {
    const w = c.melee[0] || c.ranged[0];
    if (!w) return { off: 'no weapon on the sheet' };
    c.add({ name: `${w.name} (Battle Magic)`, actionSlot: 1, type: 'atk', dpr: w.dmg, toHit: w.toHit, target: 'enemy with least HP', ext: Object.assign({ range: w.range, afterSpell: true }, w.type ? { damageType: w.type } : null) });
    return 'modelled';
  } },
  { id: 'martial training', kind: 'class', re: /^martial training$/, apply: COUNTED },
  { id: 'caster 7-20 other', kind: 'class', each: true, re: /^(?:sorcery incarnate|countercharm|words of creation)$/, apply: (c, e) => ({ off: {
    'sorcery incarnate': 'a third Innate Sorcery for 2 points and two Metamagic options on a spell: not modelled', countercharm: 'a reaction reroll of a save against Charmed or Frightened: no rule',
    'words of creation': 'a second Power Word target within 10 ft of the first: no rule for a target tied to another' }[e.key] }) },
  // Phase 15 step 8: Barbarian 11-20 (docs/ai-v2.md "Phase 15")
  { id: 'brutal strike', kind: 'class', cls: 'barbarian', min: 9, auto: 'Brutal Strike', re: /^brutal strike$/, apply: c => { c.ext.brutal = { dice: c.lv('barbarian') >= 17 ? '2d10' : '1d10' }; return 'modelled'; } },
  { id: 'improved brutal strike', kind: 'class', cls: 'barbarian', min: 13, re: /^improved brutal strike$/, apply: c => {
    if (!c.ext.brutal) return { off: 'no Brutal Strike read' };
    c.notes.push('Improved Brutal Strike: the 2d10 at level 17 is played; Staggering Blow, Sundering Blow and a second effect per hit are not.');
    return 'modelled';
  } },
  { id: 'indomitable might', kind: 'class', cls: 'barbarian', min: 18, auto: 'Indomitable Might', re: /^indomitable might$/, apply: c => { c.ext.might = +(c.f.scores || [])[0] || 0; return c.ext.might ? 'modelled' : { off: 'no Strength score on the sheet' }; } },
  { id: 'primal champion', kind: 'class', re: /^primal champion$/, apply: COUNTED },
  { id: 'retaliation', kind: 'class', cls: 'barbarian', min: 10, sub: /berserk/i, auto: 'Retaliation', subOnly: true, re: /^retaliation$/, apply: c => {
    c.add({ name: 'Retaliation', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, retaliate: {}, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'intimidating presence', kind: 'class', cls: 'barbarian', min: 14, sub: /berserk/i, auto: 'Intimidating Presence', subOnly: true, re: /^intimidating presence$/, apply: c => {
    c.add({ name: 'Intimidating Presence', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'default', targets: 8, type: 'debuff', saveDC: 8 + c.M(0) + c.pb, target: 'enemy with highest DPR',
      buff: { duration: 'repeat the save each round', condition: 'Frightened' }, ext: { range: 30, area: { shape: 'emanation', size: 30 }, saveAbility: 'wis', selective: true } });
    return 'modelled';
  } },
  { id: 'barbarian 7-14 other', kind: 'class', each: true, re: /^(?:instinctive pounce|battering roots|travel along the tree|zealous presence|rage of the gods|power of the wilds)$/, apply: (c, e) => ({ off: {
    'instinctive pounce': 'half a move with the Rage bonus action: no move on a bonus action', 'battering roots': 'a second mastery property and reach: not modelled',
    'travel along the tree': 'a teleport with Rage: not modelled', 'zealous presence': 'Advantage on attacks and saves for ten allies: no rule for that buff',
    'rage of the gods': 'a flying form with resistances and a reaction revival: not modelled', 'power of the wilds': 'the Falcon, Lion and Ram options: not modelled' }[e.key] }) },
  { id: 'nature speaker', kind: 'class', re: /^nature speaker$/, apply: COUNTED },
  { id: 'boon of irresistible offense', kind: 'feat', re: /^(?:epic boon: )?boon of irresistible offen[cs]e$/, apply: c => {
    addTrait(c, { name: 'Irresistible Offense', when: 'beforeAction', if: [{ spell: false }], do: [{ ignoreResistance: 'all' }] });
    c.notes.push('Boon of Irresistible Offense: weapon damage ignores resistance (the extra damage on a 20 is not played).');
    return 'modelled';
  } },
  // Paladin 9-20 (docs/ai-v2.md "Phase 15", step 9)
  { id: 'abjure foes', kind: 'class', cls: 'paladin', min: 9, auto: 'Abjure Foes', re: /^(?:channel divinity: )?abjure foes$/, apply: c => {
    c.add({ name: 'Abjure Foes (Channel Divinity)', actionSlot: 0, condition: 'default', targets: Math.max(1, c.M(5)), type: 'debuff', saveDC: 8 + c.pb + c.M(5), target: 'enemy with highest DPR',
      buff: { duration: 'entire encounter', condition: 'Frightened' }, ext: { range: 60, saveAbility: 'wis', endsOnDamage: true, magical: true, resource: cdPool(c) } });
    return 'modelled';
  } },
  { id: 'restoring touch', kind: 'class', cls: 'paladin', min: 14, auto: 'Restoring Touch', re: /^restoring touch$/, apply: c => {
    const loh = c.actions.find(a => /^lay on hands$/i.test(a.name));
    if (!loh) return { off: 'no Lay on Hands on the sheet' };
    c.add({ name: 'Restoring Touch (Lay on Hands)', actionSlot: 1, condition: 'default', type: 'buff', target: 'ally with the least HP', buff: { duration: '1 round' },
      ext: { range: 5, cure: ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Paralyzed', 'Stunned'], poolFrom: loh.id, poolCost: 5, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'relentless avenger', kind: 'class', cls: 'paladin', min: 7, sub: /vengeance/i, auto: 'Relentless Avenger', subOnly: true, re: /^relentless avenger$/, apply: c => {
    c.ext.oaStop = true;
    c.notes.push('Relentless Avenger: an opportunity attack that hits stops the target (the half move after it is not played).');
    return 'modelled';
  } },
  { id: 'soul of vengeance', kind: 'class', cls: 'paladin', min: 15, sub: /vengeance/i, auto: 'Soul of Vengeance', subOnly: true, re: /^soul of vengeance$/, apply: c => {
    c.add({ name: 'Soul of Vengeance', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, vengeance: {}, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'undying sentinel', kind: 'class', cls: 'paladin', min: 15, sub: /ancients/i, auto: 'Undying Sentinel', subOnly: true, re: /^undying sentinel$/, apply: c => {
    c.ext.undying = { hp: 3 * c.lv('paladin'), res: 'Undying Sentinel' };
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Undying Sentinel': { uses: 1, reset: 'lr' } });
    return 'modelled';
  } },
  { id: 'paladin capstone', kind: 'class', cls: 'paladin', min: 20, sub: /vengeance|devotion|glory|ancients/i, subOnly: true, each: true, re: /^(?:avenging angel|holy nimbus|living legend|elder champion)$/, apply: paladinCapstone },
  { id: 'paladin other', kind: 'class', each: true, re: /^(?:faithful steed|glorious defense|aura of alacrity|aura of warding|smite of protection)$/, apply: (c, e) => ({ off: {
    'faithful steed': 'a free Find Steed outside the fight: mounts are set on the War Table (Rides)', 'glorious defense': 'a reaction that raises another creature\'s AC: reactions guard only their own creature',
    'aura of alacrity': 'Speed for allies entering the aura: not modelled', 'aura of warding': 'resistances for allies in the aura: not modelled',
    'smite of protection': 'Half Cover for allies in the aura after a smite: not modelled' }[e.key] }) },
  // Fighter 9-20 (docs/ai-v2.md "Phase 15", step 9)
  { id: 'studied attacks', kind: 'class', cls: 'fighter', min: 13, auto: 'Studied Attacks', re: /^studied attacks$/, apply: c => { c.ext.studied = true; return 'modelled'; } },
  { id: 'heroic warrior', kind: 'class', cls: 'fighter', min: 10, sub: /champion/i, auto: 'Heroic Warrior', subOnly: true, re: /^heroic warrior$/, apply: c => { c.ext.heroicWarrior = true; return 'modelled'; } },
  { id: 'survivor', kind: 'class', cls: 'fighter', min: 18, sub: /champion/i, auto: 'Survivor', subOnly: true, re: /^(?:survivor|defy death|heroic rally)$/, apply: c => {
    c.ext.defyDeath = true;
    addTrait(c, { name: 'Heroic Rally', when: 'turnStart', if: [{ hpBelow: 50 }, { standing: true }], do: [{ heal: { n: String(5 + c.M(2)) } }] });
    return 'modelled';
  } },
  { id: 'relentless', kind: 'class', cls: 'fighter', min: 15, sub: /battle ?master/i, auto: 'Relentless', subOnly: true, re: /^relentless$/, apply: c => {
    c.ext.relentlessMan = true;
    c.notes.push('Relentless: the first maneuver of a turn rolls a free d8 (it still needs a Superiority Die left to be picked; Riposte always spends one).');
    return 'modelled';
  } },
  { id: 'eldritch strike', kind: 'class', cls: 'fighter', min: 10, sub: /eldritch/i, auto: 'Eldritch Strike', subOnly: true, re: /^eldritch strike$/, apply: c => { c.ext.eldritchStrike = true; return 'modelled'; } },
  { id: 'improved combat superiority', kind: 'class', re: /^(?:improved|ultimate) combat superiority$/, each: true, apply: c => c.ext.resources && c.ext.resources['Superiority Dice'] ? 'modelled' : null },
  { id: 'fighter other', kind: 'class', each: true, re: /^(?:tactical mind|tactical shift|tactical master|know your enemy|arcane charge|war magic|improved war magic|bulwark of force|telekinetic master)$/, apply: (c, e) => ({ off: {
    'tactical mind': 'a Second Wind use on a failed ability check: checks are not played', 'tactical shift': 'half a move with Second Wind: no move on a bonus action',
    'tactical master': 'swaps a weapon mastery property: needs the sheet\'s mastery properties', 'know your enemy': 'what the player learns: the AI\'s knowledge mode decides what it knows',
    'arcane charge': 'a teleport with Action Surge: not modelled', 'war magic': 'a cantrip in place of an attack: not modelled', 'improved war magic': 'a spell in place of two attacks: not modelled',
    'bulwark of force': 'Half Cover granted to allies: not modelled', 'telekinetic master': 'Telekinesis is not playable' }[e.key] }) },
  { id: 'boon of combat prowess', kind: 'feat', re: /^(?:epic boon: )?boon of combat prowess$/, apply: c => { c.ext.prowess = true; return 'modelled'; } },
  { id: 'boon of spell recall', kind: 'feat', re: /^(?:epic boon: )?boon of spell recall$/, apply: c => { c.ext.spellRecall = true; return 'modelled'; } },
  // the other Epic Boons (docs/ai-v2.md "Phase 15", step 10)
  { id: 'boon of truesight', kind: 'feat', re: /^(?:epic boon: )?boon of truesight$/, apply: c => { addSense(c.ext, 'truth', 60); return 'modelled'; } },
  { id: 'boon of recovery', kind: 'feat', re: /^(?:epic boon: )?boon of recovery$/, apply: c => {
    if (!c.ext.undying) {            // Last Stand: 1 HP and half the maximum more, once a long rest (Undying Sentinel's rule; a paladin with both keeps its own)
      c.ext.undying = { half: true, res: 'Last Stand' };
      c.ext.resources = Object.assign(c.ext.resources || {}, { 'Last Stand': { uses: 1, reset: 'lr' } });
    }
    c.add({ name: 'Recover Vitality', actionSlot: 1, freq: { reset: 'lr', uses: 10 }, condition: 'self under half HP', type: 'heal', amount: '1d10', target: 'self', ext: { range: 0, pool: { dice: 10, die: 10, maxPer: 10 } } });
    return 'modelled';
  } },
  { id: 'boon of fortitude', kind: 'feat', re: /^(?:epic boon: )?boon of fortitude$/, apply: c => { c.notes.push('Boon of Fortitude: the 40 HP are in the sheet\'s maximum; the extra Con on healing is not played.'); return 'counted'; } },
  { id: 'boon of speed', kind: 'feat', re: /^(?:epic boon: )?boon of speed$/, apply: c => { c.notes.push('Boon of Speed: the 30 ft are in the sheet\'s Speed; the bonus-action Disengage is not played.'); return 'counted'; } },
  { id: 'wholeness of body', kind: 'class', cls: 'monk', min: 6, sub: /open hand/i, auto: 'Wholeness of Body', subOnly: true, re: /^wholeness of body$/, apply: c => {
    const lv = c.lv('monk'), die = lv >= 17 ? 'd12' : lv >= 11 ? 'd10' : lv >= 5 ? 'd8' : 'd6', w = Math.max(1, c.M(4));
    c.add({ name: 'Wholeness of Body', actionSlot: 1, freq: { reset: 'lr', uses: w }, condition: 'self under half HP', type: 'heal', amount: `1${die} + ${w}`, target: 'self', ext: { range: 0 } });
    return 'modelled';
  } },
  { id: 'phase 15 other', kind: 'class', each: true, re: /^(?:acrobatic movement|fleet step|halfling nimbleness|dark one's own luck|fiendish resilience|hurl through hell)$/, apply: (c, e) => ({ off: {
    'acrobatic movement': 'moving along walls and over water: not modelled', 'fleet step': 'Step of the Wind after another bonus action: Step of the Wind is not played',
    'halfling nimbleness': 'moving through larger creatures\' spaces: not modelled', 'dark one\'s own luck': 'a d10 on a save or check chosen after the roll: not modelled',
    'fiendish resilience': 'the resisted type is chosen at each rest and the sheet does not say which', 'hurl through hell': 'a once-a-day banishment on a hit: not modelled' }[e.key] }) },
  { id: 'powerful build', kind: 'species', re: /^powerful build$/, apply: () => ({ off: 'Advantage on checks to end Grappled: escape checks are rolled plain' }) },
  { id: 'boons other', kind: 'feat', each: true, re: /^(?:epic boon: )?boon of (?:fate|dimensional travel|the night spirit|energy resistance)$/, apply: (c, e) => ({ off: {
    'fate': '2d4 on any creature\'s d20 test within 60 ft, chosen after the roll: not modelled', 'dimensional travel': 'a 30 ft teleport after the Attack or Magic action: no move after an action',
    'the night spirit': 'invisibility and resistances in dim light or darkness: not modelled', 'energy resistance': 'the two types are chosen each day and the sheet does not say which' }[e.key.replace(/^(?:epic boon: )?boon of /, '')] }) },
  { id: 'divine intervention', kind: 'class', cls: 'cleric', min: 10, phase: 'spells', auto: 'Divine Intervention', re: /^divine intervention$/, apply: c => {
    const sb = c.ext.spellbook;
    if (!sb) return { off: 'no spell list on the sheet' };
    const ok = sb.spells.filter(s => s.level >= 1 && s.level <= 5 && s.actionSlot === 0 && !(s.ext && s.ext.freeCast));
    if (!ok.length) return { off: 'no spell of levels 1-5 cast as an action' };
    ok.forEach(s => { s.ext = Object.assign({}, s.ext, { freeCast: 'Divine Intervention' }); });
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Divine Intervention': { uses: 1, reset: 'lr' } });
    return 'modelled';
  } },
  // 2024 subclasses, second pass (docs/ai-v2.md "2024 coverage, second pass")
  { id: 'battering roots', kind: 'class', cls: 'barbarian', min: 10, re: /^battering roots$/, apply: c => {
    const long = /greataxe|greatsword|maul|glaive|halberd|pike|battleaxe|longsword|warhammer|quarterstaff|spear|trident|war pick|lance/i;
    let got = false;
    for (const w of c.wActs) if (long.test(w.row.name) && (w.act.ext.range || 5) <= 10) { w.act.ext.range = (w.act.ext.range || 5) + 10; got = true; }
    if (got) c.notes.push('Battering Roots: the extra reach is played; the added Push or Topple is not.');
    return got ? 'modelled' : { off: 'no Heavy or Versatile melee weapon on the sheet' };
  } },
  { id: 'fanatical focus', kind: 'class', cls: 'barbarian', min: 6, re: /^fanatical focus$/, apply: c => {
    if (c.ext.indomitable) return { off: 'another feature already rerolls its failed saves' };
    const bl = c.lv('barbarian');
    c.ext.indomitable = { uses: 2, bonus: bl >= 16 ? 4 : bl >= 9 ? 3 : 2, name: 'Fanatical Focus' };
    return 'modelled';
  } },
  { id: 'dazzling footwork', kind: 'class', cls: 'bard', min: 3, re: /^dazzling footwork$/, apply: c => {
    const b = c.lv('bard'), die = b >= 15 ? 'd12' : b >= 10 ? 'd10' : b >= 5 ? 'd8' : 'd6', dx = c.M(1);
    c.add({ name: 'Unarmed Strike (Agile Strikes)', actionSlot: 1, freq: { reset: b >= 5 ? 'sr' : 'lr', uses: Math.max(1, c.M(5)) }, type: 'atk', toHit: c.pb + dx, dpr: `1${die}` + (dx > 0 ? ` + ${dx}` : ''), target: 'enemy with least HP', ext: { range: 5, damageType: 'bludgeoning' } });
    c.notes.push('Dazzling Footwork: the unarmed strike is a bonus action with uses of its own.');
    return 'modelled';
  } },
  { id: 'leading evasion', kind: 'class', cls: 'bard', min: 14, re: /^leading evasion$/, apply: c => { c.ext.evasion = true; return 'modelled'; } },
  { id: 'peerless skill', kind: 'class', cls: 'bard', min: 14, re: /^peerless skill$/, apply: c => {
    c.ext.toHitBoost = (c.ext.toHitBoost || []).concat([{ act: 'Bardic Inspiration', die: 'd' + (c.lv('bard') >= 15 ? 12 : 10), name: 'Peerless Skill' }]);
    return 'modelled';
  } },
  { id: 'mantle of inspiration', kind: 'class', cls: 'bard', min: 3, re: /^mantle of inspiration$/, apply: c => {
    const b = c.lv('bard'), die = b >= 15 ? 'd12' : b >= 10 ? 'd10' : b >= 5 ? 'd8' : 'd6', n = Math.max(1, c.M(5));
    c.add({ name: 'Mantle of Inspiration', actionSlot: 1, freq: { reset: b >= 5 ? 'sr' : 'lr', uses: n }, condition: 'default', targets: n, type: 'heal', tempHP: true, amount: `2${die}`, target: 'ally with the least HP', ext: { range: 60 } });
    return 'modelled';
  } },
  { id: 'beguiling magic', kind: 'class', cls: 'bard', min: 3, re: /^beguiling magic$/, apply: c => {
    c.add({ name: 'Beguiling Magic', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'default', type: 'debuff', saveDC: 8 + c.pb + c.M(5), target: 'enemy with highest DPR', buff: { duration: 'repeat the save each round', condition: 'Frightened' }, ext: { range: 60, saveAbility: 'wis', magical: true } });
    c.notes.push('Beguiling Magic: played as a bonus action once a day, not tied to casting a spell.');
    return 'modelled';
  } },
  { id: 'mantle of majesty', kind: 'class', cls: 'bard', min: 6, phase: 'spells', re: /^mantle of majesty$/, apply: c => {
    const sb = c.ext.spellbook, s = sb && sb.spells.find(x => x.name.toLowerCase() === 'command');
    if (!s) return { off: 'Command is not in the sheet\'s spell list' };
    const k = 'Mantle of Majesty';
    sb.spells.push(Object.assign(JSON.parse(JSON.stringify(s)), { id: s.id + 'mm', name: `${k}: Command`, actionSlot: 1, ext: Object.assign({}, s.ext, { freeCast: k, wtOnly: true }) }));
    c.ext.resources = Object.assign(c.ext.resources || {}, { [k]: { uses: 3, reset: 'lr' } });
    c.notes.push('Mantle of Majesty: three bonus-action Commands a day.');
    return 'modelled';
  } },
  { id: 'unbreakable majesty', kind: 'class', cls: 'bard', min: 14, re: /^unbreakable majesty$/, apply: c => {
    c.add({ name: 'Unbreakable Majesty', actionSlot: 1, freq: { reset: 'sr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, majesty: 8 + c.pb + c.M(5), capstone: { guard: 0.3 }, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'improved warding flare', kind: 'class', cls: 'cleric', min: 6, re: /^improved warding flare$/, apply: c => {
    c.ext.flareTemp = '2d6' + (c.M(4) > 0 ? ` + ${c.M(4)}` : '');
    if (!c.ext.wardingFlare) { c.ext.wardingFlare = 'Warding Flare'; c.ext.resources = Object.assign(c.ext.resources || {}, { 'Warding Flare': { uses: Math.max(1, c.M(4)), reset: 'sr' } }); }
    return 'modelled';
  } },
  { id: 'invoke duplicity', kind: 'class', cls: 'cleric', min: 3, sub: /trick/i, auto: 'Invoke Duplicity', re: /^(?:channel divinity: )?(?:invoke duplicity|improved duplicity)$/, apply: c => {
    const near = c.lv('cleric') < 17;
    if (near && !c.melee.length) return { off: 'it needs a melee attack to use the illusion\'s Advantage' };
    c.add({ name: 'Invoke Duplicity (Channel Divinity)', actionSlot: 1, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, capstone: { attackAdv: 1 }, resource: cdPool(c), wtOnly: true } });
    addTrait(c, { name: 'Invoke Duplicity', when: 'beforeAction', if: [{ buffOn: 'Invoke Duplicity' }].concat(near ? [{ melee: true }] : []), do: [{ advantage: true }] });
    c.notes.push('Invoke Duplicity: Advantage on its own attacks once the illusion is up; where the illusion stands is not tracked.');
    return 'modelled';
  } },
  { id: "war god's blessing", kind: 'class', cls: 'cleric', min: 6, phase: 'spells', re: /^war god'?s blessing$/, apply: c => {
    const sb = c.ext.spellbook, got = sb ? sb.spells.filter(s => /^(?:shield of faith|spiritual weapon)$/i.test(s.name)) : [];
    if (!got.length) return { off: 'neither Shield of Faith nor Spiritual Weapon is in the sheet\'s spell list' };
    const res = cdPool(c);
    for (const s of got) {
      const q = JSON.parse(JSON.stringify(s));
      q.id = s.id + 'wg'; q.name = `War God's Blessing: ${s.name}`; q.ext = Object.assign(q.ext || {}, { freeCast: res, wtOnly: true });
      delete q.concentration;       // 2024: cast this way, neither spell takes Concentration
      if (/spiritual/i.test(s.name)) {
        // without Concentration there is no held spell to strike again with: the cast puts up the weapon, and a strike of its own needs it
        delete q.ext.sustain;
        q.ext.grantsBuff = { id: q.id, name: q.name };
        c.add({ name: `${q.name} (strike)`, actionSlot: 1, type: 'atk', dpr: q.dpr, toHit: q.toHit, target: 'enemy with least HP',
          ext: { range: q.ext.range || 60, damageType: 'force', magical: true, melee: true, closeShot: true, requiresBuff: q.id, wtOnly: true } });
      }
      sb.spells.push(q);
    }
    c.notes.push("War God's Blessing: cast with Channel Divinity, Shield of Faith and Spiritual Weapon need no Concentration.");
    return 'modelled';
  } },
  { id: 'portent', kind: 'class', cls: 'wizard', min: 3, sub: /divin/i, auto: 'Portent', each: true, re: /^(?:greater )?portent$/, apply: c => { c.ext.portent = c.lv('wizard') >= 14 ? 3 : 2; return 'modelled'; } },
  { id: 'illusory self', kind: 'class', cls: 'wizard', min: 10, sub: /illusion/i, auto: 'Illusory Self', re: /^illusory self$/, apply: c => {
    c.add({ name: 'Illusory Self', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', ac: 100 }, ext: { range: 0, react: { roll: true }, resource: 'Illusory Self', wtOnly: true } });
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Illusory Self': { uses: 1, reset: 'sr' } });
    return 'modelled';
  } },
  { id: 'warping implosion', kind: 'class', cls: 'sorcerer', min: 18, re: /^warping implosion$/, apply: c => {
    c.add({ name: 'Warping Implosion', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'default', targets: 8, type: 'atk', useSaves: true, halfOnSave: true, toHit: 8 + c.pb + c.M(5), dpr: '3d10', target: 'enemy with least HP',
      ext: { range: 30, area: { shape: 'emanation', size: 30 }, saveAbility: 'str', damageType: 'force', magical: true, selective: true } });
    c.notes.push('Warping Implosion: the burst is played around where it stands; the teleport and pull are not.');
    return 'modelled';
  } },
  { id: 'revelation in flesh', kind: 'class', cls: 'sorcerer', min: 14, re: /^revelation in flesh$/, apply: c => {
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Sorcery Points': { uses: c.lv('sorcerer'), reset: 'lr' } });
    c.add({ name: 'Revelation in Flesh (1 Sorcery Point)', actionSlot: 1, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, grantFly: c.ext.speed || 30, resource: 'Sorcery Points', wtOnly: true } });
    c.notes.push('Revelation in Flesh: the flight is played; its other forms are not.');
    return 'modelled';
  } },
  { id: 'restore balance', kind: 'class', cls: 'sorcerer', min: 3, re: /^restore balance$/, apply: c => {
    c.ext.restoreBalance = 'Restore Balance';
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Restore Balance': { uses: Math.max(1, c.M(5)), reset: 'lr' } });
    c.notes.push('Restore Balance: takes away an attacker\'s Advantage; it does not remove Disadvantage, or act on saves.');
    return 'modelled';
  } },
  { id: 'bastion of law', kind: 'class', cls: 'sorcerer', min: 6, re: /^bastion of law$/, apply: c => {
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Sorcery Points': { uses: c.lv('sorcerer'), reset: 'lr' } });
    c.add({ name: 'Bastion of Law (5 Sorcery Points)', actionSlot: 0, condition: 'default', type: 'heal', tempHP: true, amount: '5d8', target: 'ally with the least HP', ext: { range: 30, resource: 'Sorcery Points', resourceCost: 5 } });
    c.notes.push('Bastion of Law: played as temporary hit points.');
    return 'modelled';
  } },
  { id: 'trance of order', kind: 'class', cls: 'sorcerer', min: 14, re: /^trance of order$/, apply: c => {
    c.add({ name: 'Trance of Order', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, noAdv: true, d20Min: 10, capstone: { guard: 0.25 }, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'clockwork cavalcade', kind: 'class', cls: 'sorcerer', min: 18, re: /^clockwork cavalcade$/, apply: c => {
    c.add({ name: 'Clockwork Cavalcade', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'ally under half HP', targets: 3, type: 'heal', amount: '33', target: 'ally with the least HP', ext: { range: 30 } });
    c.notes.push('Clockwork Cavalcade: the 100 hit points are played (33 to each of three); ending spells is not.');
    return 'modelled';
  } },
  { id: 'bend luck', kind: 'class', cls: 'sorcerer', min: 6, re: /^bend luck$/, apply: c => {
    if (c.ext.cutting) return { off: 'Cutting Words already uses the reaction on a hit' };
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Sorcery Points': { uses: c.lv('sorcerer'), reset: 'lr' } });
    c.ext.cutting = { die: 'd4', res: 'Sorcery Points', name: 'Bend Luck' };
    c.notes.push('Bend Luck: played to turn a narrow hit into a miss; not on saves or checks.');
    return 'modelled';
  } },
  { id: 'beguiling defenses', kind: 'class', cls: 'warlock', min: 10, re: /^beguiling defen[cs]es$/, apply: c => {
    c.ext.condImmune = Array.from(new Set((c.ext.condImmune || []).concat(['charmed'])));
    c.add({ name: 'Beguiling Defenses', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { react: { roll: true }, resource: 'Beguiling Defenses', wtOnly: true } });
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Beguiling Defenses': { uses: 1, reset: 'lr' } });
    c.notes.push('Beguiling Defenses: the halved hit and the Charmed immunity are played; the Psychic damage back is not.');
    return 'modelled';
  } },
  { id: 'thought shield', kind: 'class', cls: 'warlock', min: 10, re: /^thought shield$/, apply: c => { addResist(c.ext, 'psychic'); return 'modelled'; } },
  { id: 'eldritch smite', kind: 'class', cls: 'warlock', min: 5, phase: 'spells', re: /^eldritch smite$/, apply: c => {
    const sb = c.ext.spellbook;
    if (!sb) return { off: 'no spell list on the sheet' };
    sb.spells.push({ id: c.aid(), name: 'Eldritch Smite', level: 1, actionSlot: 1, targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack made', damage: '2d8' },
      ext: { range: 0, smite: { dice: '2d8', up: 1, max: 6, type: 'force', foes: [], rider: { condition: 'Prone', until: 'until it stands up' } }, wtOnly: true } });
    return 'modelled';
  } },
  { id: 'gift of the protectors', kind: 'class', cls: 'warlock', min: 9, re: /^gift of the protectors$/, apply: c => {
    if (c.ext.undying) return { off: 'another feature already keeps it up at 0 hit points' };
    c.ext.undying = { bare: true, res: 'Gift of the Protectors' };
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Gift of the Protectors': { uses: 1, reset: 'lr' } });
    c.notes.push('Gift of the Protectors: played for the warlock itself, not the others in its book.');
    return 'modelled';
  } },
  { id: 'mystic arcanum', kind: 'class', cls: 'warlock', min: 11, phase: 'spells', re: /^mystic arcanum$/, apply: c => c.used.indexOf('mystic arcanum') >= 0 ? 'modelled' : { off: 'no spell of level 6 or higher in the sheet\'s spell list' } },
  { id: 'wrath of the sea', kind: 'class', cls: 'druid', min: 3, sub: /sea/i, auto: 'Wrath of the Sea', re: /^wrath of the sea$/, apply: c => {
    const dl = c.lv('druid'), wis = Math.max(1, c.M(4));
    c.add({ name: 'Wrath of the Sea (Wild Shape)', actionSlot: 1, freq: { reset: 'sr', uses: (dl >= 17 ? 4 : dl >= 6 ? 3 : 2) * 3 }, condition: 'default', type: 'atk', useSaves: true, toHit: 8 + c.pb + c.M(4), dpr: `${wis}d6`, target: 'enemy with least HP',
      ext: { range: dl >= 6 ? 10 : 5, saveAbility: 'con', damageType: 'cold', magical: true, onHit: { push: 15 } } });
    c.notes.push('Wrath of the Sea: each Wild Shape use is counted as three rounds of the spray.');
    return 'modelled';
  } },
  { id: 'star map', kind: 'class', cls: 'druid', min: 3, phase: 'spells', re: /^star map$/, apply: c => {
    const sb = c.ext.spellbook, s = sb && sb.spells.find(x => x.name.toLowerCase() === 'guiding bolt');
    if (!s) return { off: 'Guiding Bolt is not in the sheet\'s spell list' };
    s.ext = Object.assign({}, s.ext, { freeCast: 'Star Map' });
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Star Map': { uses: Math.max(1, c.M(4)), reset: 'lr' } });
    return 'modelled';
  } },
  { id: 'telekinetic adept', kind: 'class', cls: 'fighter', min: 7, sub: /psi/i, re: /^telekinetic adept$/, apply: c => {
    const t = (c.ext.traits || []).find(x => x.name === 'Psionic Strike');
    if (!t) return { off: 'no Psionic Strike on the sheet' };
    t.do.splice(1, 0, { condition: { name: 'Prone', save: { ability: 'str', dc: 8 + c.pb + c.M(3) }, lasts: 'fight' } });
    c.notes.push('Telekinetic Adept: the Prone from Psionic Strike is played; the leap is not.');
    return 'modelled';
  } },
  { id: "physician's touch", kind: 'class', cls: 'monk', min: 6, re: /^physician'?s touch$/, apply: c => {
    const t = (c.ext.traits || []).find(x => x.name === 'Hand of Harm');
    if (!t) return { off: 'no Hand of Harm on the sheet' };
    t.do.splice(1, 0, { condition: { name: 'Poisoned', lasts: 'next' } });
    c.notes.push('Physician\'s Touch: Hand of Harm poisons; Hand of Healing ending conditions is not played.');
    return 'modelled';
  } },
  { id: 'flurry of healing and harm', kind: 'class', cls: 'monk', min: 11, re: /^flurry of healing and harm$/, apply: c => {
    const r = c.ext.resources && c.ext.resources['Focus Points'];
    if (!r) return { off: 'no Focus Points on the sheet' };
    c.ext.resources['Focus Points'] = Object.assign({}, r, { uses: (+r.uses || 0) + Math.max(1, c.M(4)) });
    c.notes.push('Flurry of Healing and Harm: its free uses are counted as extra Focus Points.');
    return 'modelled';
  } },
  { id: 'hand of ultimate mercy', kind: 'class', cls: 'monk', min: 17, re: /^hand of ultimate mercy$/, apply: c => {
    c.add({ name: 'Hand of Ultimate Mercy (5 Focus Points)', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'ally at 0 HP', type: 'heal', amount: '4d10' + (c.M(4) > 0 ? ` + ${c.M(4)}` : ''), target: 'ally with the least HP',
      ext: { range: 5, revivify: true, wtOnly: true, resource: 'Focus Points', resourceCost: 5 } });
    return 'modelled';
  } },
  { id: 'cloak of shadows', kind: 'class', cls: 'monk', min: 17, re: /^cloak of shadows$/, apply: c => {
    c.add({ name: 'Cloak of Shadows (3 Focus Points)', actionSlot: 0, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: { range: 0, resource: 'Focus Points', resourceCost: 3, capstone: { attackAdv: 1, guard: 0.25 }, wtOnly: true } });
    c.notes.push('Cloak of Shadows: the invisibility is played, whatever the light.');
    return 'modelled';
  } },
  { id: 'stride of the elements', kind: 'class', cls: 'monk', min: 11, re: /^stride of the elements$/, apply: c => {
    const a = c.actions.find(x => /^Elemental Attunement/.test(x.name));
    if (!a) return { off: 'no Elemental Attunement on the sheet' };
    a.ext.grantFly = c.ext.speed || 30;
    return 'modelled';
  } },
  { id: 'elemental epitome', kind: 'class', cls: 'monk', min: 17, re: /^elemental epitome$/, apply: c => {
    addTrait(c, { name: 'Elemental Epitome', when: 'onHit', once: 'turn', if: [{ buffOn: 'Elemental Attunement' }, { spell: false }], do: [{ extraDamage: { dice: `1${martialDie(c)}`, type: 'fire' } }] });
    addResist(c.ext, 'fire');
    c.notes.push('Elemental Epitome: Fire is taken as its chosen type; Destructive Stride is not played.');
    return 'modelled';
  } },
  { id: 'inspiring smite', kind: 'class', cls: 'paladin', min: 3, re: /^inspiring smite$/, apply: c => {
    c.add({ name: 'Inspiring Smite (Channel Divinity)', actionSlot: 1, condition: 'default', targets: 3, type: 'heal', tempHP: true, amount: String(Math.round((9 + c.lv('paladin')) / 3)), target: 'ally with the least HP', ext: { range: 30, resource: cdPool(c) } });
    c.notes.push('Inspiring Smite: played as temporary hit points to three, not tied to a smite.');
    return 'modelled';
  } },
  { id: 'glorious defense', kind: 'class', cls: 'paladin', min: 15, re: /^glorious defen[cs]e$/, apply: c => {
    const n = Math.max(1, c.M(5));
    c.add({ name: 'Glorious Defense', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', ac: n }, ext: { range: 0, react: { roll: true }, resource: 'Glorious Defense', wtOnly: true } });
    c.ext.resources = Object.assign(c.ext.resources || {}, { 'Glorious Defense': { uses: n, reset: 'lr' } });
    c.notes.push('Glorious Defense: played for the paladin itself; the counterattack and allies are not.');
    return 'modelled';
  } },
  { id: 'bestial fury', kind: 'class', cls: 'ranger', min: 11, re: /^bestial fury$/, apply: c => /beast ?master/i.test(c.sub('ranger')) ? 'modelled' : { off: 'no Beast Master companion on the sheet' } },
  { id: 'beguiling twist', kind: 'class', cls: 'ranger', min: 7, re: /^beguiling twist$/, apply: c => { addAdvVs(c.ext, 'charmed'); addAdvVs(c.ext, 'frightened'); c.notes.push('Beguiling Twist: the Advantage on saves is played; turning the effect on another creature is not.'); return 'modelled'; } },
  { id: '2024 second pass off', kind: 'class', each: true, re: /^(?:branches of the tree|inspiring movement|tandem footwork|trickster'?s transposition|expert divination|phantasmal creatures|illusory reality|psionic sorcery|controlled chaos|tamed surge|misty escape|bewitching magic|clairvoyant combatant|create thrall|improved shadow step|supreme sneak|magical ambush|exceptional training|investment of the chain master|one with shadows)$/, apply: (c, e) => ({ off: {
    'branches of the tree': 'pulling a foe to its side as that foe\'s turn starts: not played', 'inspiring movement': 'a move on the reaction: not played', 'tandem footwork': 'a die added to Initiative: not played',
    'tricksters transposition': 'swapping places with the illusion: not played', 'expert divination': 'getting a spell slot back from a Divination spell: not played',
    'phantasmal creatures': 'the free half-strength summons are not played; cast with slots they play', 'illusory reality': 'a real object made from an illusion: not played',
    'psionic sorcery': 'casting with Sorcery Points instead of a slot: not played', 'controlled chaos': 'the Wild Magic Surge table is not played', 'tamed surge': 'the Wild Magic Surge table is not played',
    'misty escape': 'Misty Step on the reaction: not played', 'bewitching magic': 'a free Misty Step after an Enchantment or Illusion spell: not played',
    'clairvoyant combatant': 'Advantage against one creature for the warlock alone: not played', 'create thrall': 'the stronger Summon Aberration is not played; the plain spell is',
    'improved shadow step': 'Shadow Step is not played', 'supreme sneak': 'keeping hidden after attacking: not played', 'magical ambush': 'Disadvantage on saves against a hidden caster: not played',
    'exceptional training': 'the beast\'s bonus Dash, Disengage, Dodge or Help: not played', 'investment of the chain master': 'a familiar\'s attacks are not played', 'one with shadows': 'invisibility in dim light: not played' }[e.key.replace(/'/g, '')] }) },
];
/* Phase 15 helpers: a resist list as an array; a damage cantrip in the list; Potent Spellcasting (Wis on each damage cantrip); Divine Strike's trait */
/* a Dragonborn's damage type: from a colour or a damage type named on the trait, or the feature text */
const DRAGON_TYPE = { black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid', gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold' };
function dragonType(c, e) {
  const own = [e.name, e.body || '', c.named.filter(x => /^(?:draconic ancestry|breath weapon|damage resistance)/.test(x.key)).map(x => x.name + ' ' + (x.body || '')).join(' | ')].join(' | ').toLowerCase();
  for (const t of [own, String(c.f.featuresText || '').toLowerCase()]) {
    const col = t.match(/\b(black|blue|brass|bronze|copper|gold|green|red|silver|white)\b/);
    if (col) return DRAGON_TYPE[col[1]];
    const ty = t.match(/\b(acid|lightning|fire|poison|cold)\b/);
    if (ty) return ty[1];
  }
  return '';
}
/* Breath Weapon (2024): a 15-ft cone, Dex save for half, 1d10 (2d10 at 5, 3d10 at 11, 4d10 at 17), in place of one attack, PB times a long rest.
   With Extra Attack it is also a routine of the lead weapon's other swings and the breath (ext.seq, ext.swapAct: the parser's "one of them a …") */
function breathWeapon(c, type) {
  const L = c.level, dice = (L >= 17 ? 4 : L >= 11 ? 3 : L >= 5 ? 2 : 1) + 'd10';
  c.add({ name: 'Breath Weapon', actionSlot: 0, type: 'atk', useSaves: true, toHit: 8 + c.pb + c.M(2), halfOnSave: true, dpr: dice, targets: 3, freq: { reset: 'lr', uses: c.pb }, target: 'enemy with least HP',
    ext: { range: 15, area: { shape: 'cone', size: 15 }, saveAbility: 'dex',damageType: type, wtOnly: true } });
  const w = c.lead, n = w ? w.targets || 1 : 1;
  if (!w || n < 2) return;
  const seq = [];
  for (let i = 0; i < n - 1; i++) seq.push({ dpr: w.dpr, toHit: w.toHit });
  seq.push({ act: 'Breath Weapon', dpr: w.dpr, toHit: w.toHit });
  const q = JSON.parse(JSON.stringify(w));
  Object.assign(q, { id: c.aid(), name: `${w.name.replace(/ ×\d+.*$/, '')} + Breath Weapon` });
  q.ext = Object.assign({}, q.ext, { seq, swapAct: ['Breath Weapon'], wtOnly: true });
  delete q.ext.nick;
  c.actions.push(q);
}
function listOfTypes(r) { return Array.isArray(r) ? r.slice() : r ? String(r).split(/\s*,\s*/).filter(Boolean) : []; }
function dmgCantrip(c) { return !!(c.ext.spellbook && c.ext.spellbook.spells.some(s => !s.level && s.type === 'atk' && s.dpr)); }
function potentOn(c) {
  const w = c.M(4);
  if (!(w > 0) || !c.ext.spellbook) return;
  c.ext.spellbook.spells.forEach(s => {
    if (s.level || s.type !== 'atk' || !s.dpr) return;
    s.dpr = s.dpr + ' + ' + w;
    if (s.ext && s.ext.wtDpr) s.ext = Object.assign({}, s.ext, { wtDpr: s.ext.wtDpr + ' + ' + w });
  });
}
/* the wizard's evocation spells (school from docs/spells-2024.json): Sculpt Spells, Empowered Evocation */
const EVOCATION = ['acid splash', 'fire bolt', 'light', 'ray of frost', 'shocking grasp', 'thunderclap', 'burning hands', 'chromatic orb', 'magic missile', 'thunderwave', 'witch bolt',
  'continual flame', 'darkness', 'gust of wind', "melf's acid arrow", 'scorching ray', 'shatter', 'fireball', "leomund's tiny hut", 'lightning bolt', 'fire shield', 'ice storm',
  "otiluke's resilient sphere", 'vitriolic sphere', 'wall of fire', "bigby's hand", 'cone of cold', "jallarzi's storm of radiance", 'wall of force', 'wall of stone', 'chain lightning',
  "otiluke's freezing sphere", 'sunbeam', 'wall of ice', 'delayed blast fireball', 'forcecage', "mordenkainen's sword", 'prismatic spray', 'sunburst', 'meteor swarm'];
/* a damage spell whose damage is one roll (a save spell, or one attack): "add X to one damage roll" adds to all its damage; several rays
   or darts are several rolls, and the + X on one of them is left out */
function oneRoll(s) { return s.type === 'atk' && !!s.dpr && !(s.ext && (s.ext.darts || s.ext.separate)) && (s.useSaves || (s.targets || 1) === 1); }
function evocations(c) { return c.ext.spellbook ? c.ext.spellbook.spells.filter(s => EVOCATION.indexOf(String(s.name).toLowerCase().replace(/’/g, "'")) >= 0) : []; }
/* n spells of level L cast as an action: those the feature's text names first, then the most average damage (all targets), then list order */
function pickSpells(c, e, L, n) {
  const sb = c.ext.spellbook;
  if (!sb) return [];
  const ok = sb.spells.filter(s => s.level === L && s.actionSlot === 0 && !(s.ext && s.ext.freeCast));
  const said = String((e.body || '') + ' ' + e.name).toLowerCase();
  const val = s => s.type === 'atk' && s.dpr ? avgSpell(s.dpr) * (s.targets || 1) : 0;
  return ok.map((s, i) => ({ s, i, named: said.indexOf(String(s.name).toLowerCase()) >= 0 }))
    .sort((a, b) => (b.named - a.named) || (val(b.s) - val(a.s)) || (a.i - b.i)).slice(0, n).map(x => x.s);
}
function avgSpell(d) { return String(d || '').split(/\s*\+\s*/).reduce((t, p) => { const m = p.match(/^(\d*)d(\d+)$/); return t + (m ? (+m[1] || 1) * (+m[2] + 1) / 2 : +p || 0); }, 0); }
function divineStrike(c) {
  addTrait(c, { name: 'Divine Strike', when: 'onHit', once: 'turn', if: [{ ownTurn: true }, { spell: false }], do: [{ extraDamage: { dice: c.lv('cleric') >= 14 ? '2d8' : '1d8', type: 'radiant' } }] });
}
// sheet bookkeeping and out-of-fight features: listed as "no fight rule", never as a gap
const BOOKKEEPING = /^(?:(?:medium |small )?size|creature type|hit points|languages?|(?:skill |tool |weapon |armor )?proficienc(?:y|ies)|speed|.*ability score (?:improvements?|increases?)|expertise|thieves' cant|druidic|scholar|memorize spell|keen senses|trance|.*lineage\.?|light bearer|skilled|crafter|musician|healer|.*tools|primal path|ritual (?:adept|caster)|spellcasting|pact magic|font of magic|channel divinity|eldritch invocations|subclass|sorcery points|focus points|read a .*|slow fall|training in war and song|mask of many faces|little giant|gaze of two minds|celestial revelation \(.*\)|metamagic|monk's focus|student of war|deft explorer|jack of all trades|reliable talent|primal knowledge|additional fighting style|dragon ancestor|evocation savant|magical secrets|awakened mind|psychic spells|aspect of the wilds|improved illusions|telepathic speech|the third eye|aquatic affinity|otherworldly glamour|peerless athlete|blessing of the trickster|ascendant step|gift of the depths|master of myriad forms|misty visions|otherworldly leap|visions of distant realms|whispers of the grave|contact patron|fast hands|second-story work|naturally stealthy|stonecunning|dwarven toughness|fiendish legacy|otherworldly presence|natural recovery|sorcerous restoration|consult the spirits|empowered strikes|divine order.*|light bearer|eldritch invocations?|fighting style|hunter's lore|infiltration expertise|(?:epic boon: )?boon of skill)$/;
// weapon properties (2024 PHB) by WEAPONS key
const WPROP = {
  heavy: /^(?:glaive|greataxe|greatsword|halberd|lance|maul|pike|heavy crossbow|longbow|musket)$/,
  two: /^(?:glaive|greataxe|greatsword|halberd|lance|maul|pike|greatclub|heavy crossbow|longbow|shortbow|light crossbow|musket)$/,
  versatile: /^(?:battleaxe|longsword|quarterstaff|spear|trident|warhammer|war pick)$/,
  light: /^(?:club|dagger|handaxe|light hammer|sickle|scimitar|shortsword|hand crossbow)$/,
  polearm: /^(?:glaive|halberd|quarterstaff|spear|pike)$/,
};
const wKey = row => { const w = weaponOf(row.name); return w ? w.key : ''; };
const wIs = (row, p) => WPROP[p].test(wKey(row));
/* a trait in the custom-mechanics vocabulary (docs/custom-mechanics.md) on the creature */
function addTrait(c, t) { c.ext.traits = (c.ext.traits || []).concat([t]); c.ext.traitsV = 1; }
/* a Metamagic option as copies of the best spells it fits (docs/ai-v2.md "Phase 14"): the two highest-level action spells `ok` accepts (and the best
   damage cantrip when `cantrip`), each made by `patch`, drawing `cost` from the Sorcery Points pool Quickened Spell uses */
function metaCopies(c, label, cost, ok, patch, cantrip) {
  const sb = c.ext.spellbook;
  if (!sb) return { off: 'no spell list on the sheet' };
  const res = 'Sorcery Points', base = s => s.actionSlot === 0 && (s.type === 'atk' || s.type === 'debuff') && !(s.ext && (s.ext.summon || s.ext.wtOnly)) && ok(s);
  c.ext.resources = Object.assign(c.ext.resources || {}, { [res]: { uses: c.lv('sorcerer'), reset: 'lr' } });
  const avg = s => String(s.dpr || '').split(/\s*\+\s*/).reduce((t, p) => { const m = p.match(/^(\d*)d(\d+)$/); return t + (m ? (+m[1] || 1) * (+m[2] + 1) / 2 : +p || 0); }, 0) * (s.targets || 1);
  const pick = sb.spells.filter(s => base(s) && s.level > 0).sort((a, b) => b.level - a.level || avg(b) - avg(a)).slice(0, 2);
  const ct = cantrip ? sb.spells.filter(s => base(s) && !s.level).sort((a, b) => avg(b) - avg(a))[0] : null;
  const list = (ct ? [ct] : []).concat(pick);
  if (!list.length) return { off: 'no spell on the sheet it fits' };
  list.forEach(s => {
    const q = JSON.parse(JSON.stringify(s));
    q.id = s.id + label.slice(0, 2).toLowerCase(); q.name = label + ' ' + s.name;
    q.ext = Object.assign(q.ext || {}, { resource: res, resourceCost: cost, req: [{ has: { res, min: cost } }], wtOnly: true, meta: label });
    patch(q);
    sb.spells.push(q);
  });
  return 'modelled';
}
/* 2024 Channel Divinity: one pool for every feature that spends it (docs/ai-v2.md "Phase 14"): Cleric 2 uses (3 at 6, 4 at 18), Paladin 2 from
   level 3 (3 at 11); one back on a Short Rest, all on a Long Rest. Returns the pool's name for ext.resource */
function cdPool(c) {
  const cl = c.lv('cleric'), pl = c.lv('paladin');
  const n = Math.max(cl >= 18 ? 4 : cl >= 6 ? 3 : cl >= 2 ? 2 : 0, pl >= 11 ? 3 : pl >= 3 ? 2 : 0) || 1;
  c.ext.resources = Object.assign(c.ext.resources || {}, { 'Channel Divinity': { uses: n, reset: 'lr', srGain: 1 } });
  return 'Channel Divinity';
}
/* Paladin 20 (docs/ai-v2.md "Phase 15", step 9): a bonus-action buff for the fight, once a long rest; its aura is an ext.traits entry that reads
   the buff (buffOn), in the Aura of Protection's reach; ext.capstone tells v2 what it is worth (v2CapValue) */
function paladinCapstone(c, e) {
  const R = c.lv('paladin') >= 18 ? 30 : 10, dc = 8 + c.pb + c.M(5), name = titleCase(e.key);
  const buff = { name, actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0 } };
  if (e.key === 'avenging angel') {
    Object.assign(buff.ext, { grantFly: 60, capstone: { within: R, fright: dc } });
    addTrait(c, { name: 'Frightful Aura', when: 'nearTurnStart', if: [{ buffOn: name }, { within: R }, { foe: true }, { canAct: true }], do: [{ condition: { name: 'Frightened', save: { ability: 'wis', dc }, lasts: 'damage' } }] });
    c.notes.push('Avenging Angel: Fly 60 and the Frightful Aura are played; Advantage on attacks against the frightened is not.');
  } else if (e.key === 'holy nimbus') {
    const d = String(Math.max(1, c.M(5) + c.pb));
    Object.assign(buff.ext, { capstone: { within: R, auraDmg: d } });
    addTrait(c, { name: 'Holy Nimbus', when: 'nearTurnStart', if: [{ buffOn: name }, { within: R }, { foe: true }], do: [{ damage: { dice: d, type: 'radiant' } }] });
    c.notes.push('Holy Nimbus: the Radiant damage is played; Holy Ward and the sunlight are not.');
  } else if (e.key === 'living legend') {
    Object.assign(buff.ext, { missToHit: true, saveReroll: true, capstone: { sureHit: true } });
  } else {
    Object.assign(buff.ext, { capstone: { regen: 10 } });
    addTrait(c, { name: 'Elder Champion', when: 'turnStart', if: [{ buffOn: name }], do: [{ heal: { n: '10' } }] });
    c.notes.push('Elder Champion: the 10 HP a turn is played; Diminish Defiance and Swift Spells are not.');
  }
  c.add(buff);
  return 'modelled';
}
/* does the sheet carry a shield? (null: no inventory to tell) */
function hasShield(f) { const inv = f.inventory || f.items || []; return inv.length ? inv.some(x => /\bshield\b/i.test(x.name || x)) : null; }
/* the bonus-action attack with a second Light weapon after the Attack action (2024 and 2014): its dice, with the modifier only for Two-Weapon Fighting (or a negative one) */
/* dual: Dual Wielder's bonus attack, with any other one-handed melee weapon */
function offHand(c, style, dual) {
  if (!dual && c.actions.some(a => a.ext && a.ext.nick)) return { off: 'Nick puts the off-hand attack into the Attack action' };
  if (c.actions.some(a => a.actionSlot === 1 && /\(off-hand\)$/.test(a.name))) return 'modelled';
  const lights = c.melee.filter(r => wIs(r, 'light') && r.range <= 10);
  const spare = dual ? c.melee.filter(r => r.range <= 10 && !wIs(r, 'two')) : lights;
  if (!lights.length || (spare.length < 2 && !(spare.length === 1 && (spare[0].qty || 0) >= 2))) return null;
  const main = c.wActs.find(w => w.act === c.lead);
  if (!main || lights.indexOf(main.row) < 0) return { off: 'its main attack is not with a Light weapon' };   // the attack it leads with must be Light too
  const off = spare.find(r => r !== main.row) || main.row;
  const dice = diceOnly(off.dmg), mod = (String(off.dmg).match(/([+-])\s*(\d+)\s*$/) || []);
  const m = mod.length ? (mod[1] === '-' ? -1 : 1) * +mod[2] : 0;
  const dpr = style || m < 0 ? cleanDmg(dice + (m ? ` ${m < 0 ? '-' : '+'} ${Math.abs(m)}` : '')) : dice;
  const a = { name: `${off.name} (off-hand)`, actionSlot: 1, type: 'atk', dpr, toHit: off.toHit, target: 'enemy with least HP', ext: { range: off.range, damageType: off.type || 'piercing', afterAttack: true } };
  if (main && main.act.ext.sneak) { a.dpr = `${dpr} + ${c.ext.sneakAttack.dice}`; a.ext.wtDpr = dpr; a.ext.sneak = true; }
  c.add(a);
  return 'modelled';
}
function diceOnly(s) { const p = String(s).replace(/\s+/g, '').match(/[+-]?[^+-]+/g) || []; return p.filter(x => /d\d/i.test(x)).map(x => x.replace(/^\+/, '')).join(' + ') || '1'; }
function cleanDmg(s) { return String(s).replace(/\s+/g, ' ').replace(/\s*\+\s*/g, ' + ').replace(/\s*-\s*/g, ' - ').trim(); }
/* Battle Master: the Superiority Dice pool (short rest), each named maneuver as a variant of the lead attack (ext.maneuver: one die on the action's first hit, with the
   rider; ext.req: a die left), Riposte as a reaction. Goading, Precision, Disarming and the rest are listed as not modelled (FEATURES 'maneuver other') */
const MANEUVERS = {
  'trip attack': (dc) => ({ riderEffect: { dc, buff: { duration: '1 round', condition: 'Is attacked with Advantage' } }, ext: { riderSave: 'str', prone: true } }),
  'menacing attack': (dc) => ({ riderEffect: { dc, buff: { duration: '1 round', condition: 'Frightened' } }, ext: { riderSave: 'wis' } }),
  'pushing attack': (dc, lead) => ({ riderEffect: { dc, buff: { duration: '1 round' } }, ext: { riderSave: 'str', onHit: Object.assign({}, lead.ext.onHit, { push: 15, pushOnRider: true }) } }),
  'distracting strike': () => ({ riderEffect: { dc: 99, buff: { duration: 'until next attack taken', condition: 'Is attacked with Advantage' } }, ext: {} }),
  // Goading Attack: a failed Wisdom save gives Disadvantage against anyone but the goader (the engine's duel flag); Disarming and Maneuvering add the die only
  'goading attack': dc => ({ riderEffect: { dc, buff: { duration: '1 round' } }, ext: { riderSave: 'wis', duel: true } }),
  'disarming attack': () => ({ ext: {} }),
  'maneuvering attack': () => ({ ext: {} }),
};
function battleMaster(c) {
  const fl = c.lv('fighter'), die = fl >= 18 ? 'd12' : fl >= 10 ? 'd10' : 'd8', n = fl >= 15 ? 6 : fl >= 7 ? 5 : 4, res = 'Superiority Dice';
  c.ext.resources = Object.assign(c.ext.resources || {}, { [res]: { uses: n, reset: 'sr' } });
  const dc = 8 + c.pb + Math.max(c.M(0), c.M(1)), got = [];
  const lead = c.lead;
  for (const x of c.named) {
    const k = x.key.replace(/^maneuvers?(?::\s*|\s+)/, '');
    if (k === 'riposte') {
      c.add({ name: `Riposte (Superiority Die)`, actionSlot: 4, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, riposte: { bonus: '1' + die }, wtOnly: true, resource: res } });
      got.push(x); continue;
    }
    if (k === 'precision attack') { c.ext.toHitBoost = (c.ext.toHitBoost || []).concat([{ res, die, name: 'Precision Attack' }]); got.push(x); continue; }
    if (k === 'parry') {
      const dx = c.M(1);
      addTrait(c, { name: 'Parry (maneuver)', when: 'beforeDamaged', reaction: true, if: [{ attack: true }, { canAct: true }, { has: { res } }], do: [{ reduce: `1${die}` + (dx > 0 ? ` + ${dx}` : '') }, { lose: { res, n: 1 } }] });
      got.push(x); continue;
    }
    if (!MANEUVERS[k] || !lead) continue;
    const m = MANEUVERS[k](dc, lead), v = JSON.parse(JSON.stringify(lead));
    v.id = c.aid(); v.name = `${titleCase(k)} (${lead.name.replace(/ \(Extra Attack\)/, '')})`;
    if (m.riderEffect) v.riderEffect = m.riderEffect;
    v.ext = Object.assign(v.ext, m.ext, { maneuver: { res, die, name: titleCase(k) }, req: [{ has: { res } }], wtOnly: true });
    c.actions.push(v); got.push(x);
  }
  got.forEach(x => { c.used.push(x.key); c.ledger.push({ id: 'maneuver ' + x.key, key: x.key, name: x.name, how: 'modelled', why: '' }); });
  if (!got.length) c.notes.push(`Superiority Dice (${n}${die}) are read, but the sheet names no maneuver the War Table plays (Trip, Menacing, Pushing, Distracting Strike, Riposte).`);
  return 'modelled';
}
const martialDie = c => { const m = c.lv('monk'); return m >= 17 ? 'd12' : m >= 11 ? 'd10' : m >= 5 ? 'd8' : 'd6'; };
function addAdvVs(ext, cond) { ext.saveAdvVs = Array.from(new Set((ext.saveAdvVs || []).concat([cond]))); }
/* damage added to a weapon action's hits (and to its War Table formula) */
function addDmg(c, act, s) { act.dpr = cleanDmg(act.dpr + ' + ' + s); if (act.ext.wtDpr) act.ext.wtDpr = cleanDmg(act.ext.wtDpr + ' + ' + s); }
/* the 2014 power attack (Great Weapon Master, Sharpshooter): a War Table variant of the weapon at −5 to hit and +10 damage; v2 picks it by expected value against the AC it knows */
function powerAttack(c, w, feat) {
  const v = JSON.parse(JSON.stringify(w.act));
  v.id = c.aid(); v.name = w.act.name.replace(/ \(Extra Attack\)/, '') + ` (${feat}, −5/+10)`; v.toHit = w.act.toHit - 5;
  v.ext.wtOnly = true;
  addDmg(c, v, '10');
  c.actions.push(v);
}
function addResist(ext, t) { ext.resist = Array.from(new Set((ext.resist || []).concat([t]))); }
/* a sense with its range in feet (ext.senses: dark, blind, tremor, truth, devil; docs/ai-v2.md "Phase 10"); the longer range wins */
function addSense(ext, k, ft) { ext.senses = ext.senses || {}; ext.senses[k] = Math.max(ext.senses[k] || 0, ft); }
/* Fey Touched and Shadow Touched: the named spell and one more of its schools, each once a long rest without a slot */
function touched(c, label, first, others) {
  const sb = c.ext.spellbook;
  if (!sb) return { off: 'no spell list on the sheet' };
  const at = n => sb.spells.find(s => s.name.toLowerCase().replace(/’/g, "'") === n);
  const got = [at(first), others.map(at).find(Boolean)].filter(Boolean);
  if (!got.length) return { off: `${titleCase(first)} is not in the sheet's spell list` };
  got.forEach(s => {
    if (s.ext && s.ext.freeCast) return;
    const k = `${label} (${s.name})`;
    s.ext = Object.assign({}, s.ext, { freeCast: k });
    c.ext.resources = Object.assign(c.ext.resources || {}, { [k]: { uses: 1, reset: 'lr' } });
  });
  return 'modelled';
}
/* the weapon attacks of one damage type (Crusher, Piercer, Slasher), and a trait condition that names them */
function damageActs(c, type) { return c.actions.filter(a => a.type === 'atk' && !a.useSaves && !(a.ext && (a.ext.innateSpell || a.ext.magical)) && String((a.ext && a.ext.damageType) || '').toLowerCase() === type); }
function anyWeapon(acts) { return { any: Array.from(new Set(acts.map(a => a.name))).map(n => ({ weapon: n })) }; }
/* run the catalog's entries of one phase over the sheet's named features; each found entry goes in c.ledger once */
function applyFeatures(c, phase) {
  const text = String(c.f.featuresText || '');
  for (const e of FEATURES) {
    if ((e.phase || 'weapons') !== phase) continue;
    if (e.cls && c.lv(e.cls) < (e.min || 1)) continue;
    let hit = c.named.find(x => e.re.test(x.key));
    if (!hit && e.free && e.name && new RegExp('\\b' + e.name + '\\b', 'i').test(text)) hit = { name: e.name, key: e.name, body: '' };
    if (!hit && e.sub && e.auto && e.sub.test(c.sub(e.cls)) && c.lv(e.cls) >= (e.min || 1)) hit ={ name: e.auto, key: featNorm(e.auto), body: '' };    // the subclass gives it
    if (!hit && e.auto && !e.sub && !e.subOnly &&!(c.f.featList && c.f.featList.length) && !(c.f.featNames && c.f.featNames.length) && c.lv(e.cls) >= (e.min || 1)) hit = { name: e.auto, key: featNorm(e.auto), body: '', auto: true };
    if (!hit || c.ledger.some(l => l.id === e.id)) continue;
    // each: a group of names (the "… other" entries) answers every one of them the sheet names, not only the first
    for (const h of e.each ? c.named.filter(x => e.re.test(x.key)) : [hit]) {
      const y2014 = /[-−–]\s*5 penalty|\+\s*10 (?:to the attack's damage|damage)|take a [-−–]5/i.test(h.body || '');
      const r = e.apply(c, Object.assign({ y2014 }, h));
      if (!r) continue;
      const how = r === 'modelled' || r === 'counted' ? r : 'not modelled';
      c.ledger.push({ id: e.id, key: h.key, name: h.name, how, why: r.off || '' });
      if (how !== 'not modelled') c.used.push(h.name.toLowerCase().replace(/’/g, "'"), h.key);
    }
  }
  // two Light melee weapons: the off-hand bonus attack is everyone's rule, the style only adds the modifier
  if (phase === 'weapons' && !c.ledger.some(l => l.id === 'two-weapon fighting' || l.id === 'dual wielder')) offHand(c, false);
}
/* what the sheet names, each with what the War Table does with it (ext.features; the coverage tool prints it): modelled, counted (in the sheet's numbers), not modelled */
function featureLedger(c) {
  const out = [];
  for (const x of c.named) {
    const l = c.ledger.find(y => y.key === x.key);
    if (l) { out.push({ name: x.name, how: l.how, why: l.why || undefined }); continue; }
    const k = x.name.toLowerCase().replace(/’/g, "'");
    if (STATED.test(x.key)) { out.push({ name: x.name, how: 'counted' }); continue; }
    const acted = x.key.length > 3 && c.actions.concat(c.ext.spellbook ? c.ext.spellbook.spells : []).some(a => featNorm(a.name).indexOf(x.key) === 0);    // Second Wind, Rage, Divine Smite…: an action or spell of that name
    if (acted || c.used.indexOf(k) >= 0 || c.used.indexOf(x.key) >= 0) { out.push({ name: x.name, how: 'modelled' }); continue; }
    out.push({ name: x.name, how: BOOKKEEPING.test(x.key) ? 'no fight rule' : 'not modelled' });
  }
  for (const l of c.ledger) if (!c.named.some(x => x.key === l.key)) out.push({ name: l.name, how: l.how, why: l.why || undefined });   // found in free text or by level
  if (out.length) c.ext.features = out;
  const cnt = c.ledger.filter(l => l.how === 'counted').map(l => l.name), off = c.ledger.filter(l => l.how === 'not modelled');
  if (cnt.length) c.notes.push('In the sheet\'s numbers already: ' + cnt.join(', ') + '.');
  if (off.length) c.notes.push('Read, not modelled: ' + off.map(l => `${l.name} (${l.why})`).join('; ') + '.');
}

/* ---------- magic items ---------- */
/* The sheet's magic items, as what the engine already plays: numbers (AC, saves, spell attack and DC), damage types, a passive, a weapon's
   damage rider, or an action drawing on a pool of uses (potions, scrolls, charges). Design and the catalog: docs/ai-v2.md "Magic items".
   attune: true (anyone), 'caster' (a spellcaster), or a list of classes. Healing potions keep their own builder (build). */
const CASTERS = ['artificer', 'bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard'];
const SCROLL_DC = [[13, 5], [13, 5], [13, 5], [15, 7], [15, 7], [17, 9], [17, 9], [18, 10], [18, 10], [19, 11]];   // a Spell Scroll's save DC and attack bonus by spell level (2024)
const plusOf = n => { const m = String(n).match(/\+\s*([1-3])\b/); return m ? +m[1] : 1; };
const typeIn = n => { const m = String(n).match(DTYPES); return m ? m[1].toLowerCase() : ''; };
const ITEMS = [
  { id: 'protection', re: /\b(?:cloak|ring) of protection\b/i, attune: true, worn: true, ac: 1, saves: 1 },
  { id: 'luckstone', re: /\b(?:stone of good luck|luckstone)\b/i, attune: true, worn: true, saves: 1 },
  { id: 'bracers', re: /\bbracers of defen[cs]e\b/i, attune: true, worn: true, ac: 2, bare: true },
  { id: 'resistance', re: /\b(?:ring|armou?r)\b[^,;]*\bresistance\b/i, attune: true, worn: true, resist: n => typeIn(n) },
  { id: 'brooch', re: /\bbrooch of shielding\b/i, attune: true, worn: true, resist: () => 'force' },
  { id: 'periapt', re: /\bperiapt of proof against poison\b/i, worn: true, immune: 'poison' },
  { id: 'mantle', re: /\bmantle of spell resistance\b/i, attune: true, worn: true, vsMagic: true },
  { id: 'pactRod', re: /\brod of the pact keeper\b/i, attune: ['warlock'], worn: true, focus: { atk: true, dc: true } },
  { id: 'devout', re: /\bamulet of the devout\b/i, attune: ['cleric', 'paladin'], worn: true, focus: { atk: true, dc: true } },
  { id: 'warMage', re: /\bwand of the war mage\b/i, attune: 'caster', worn: true, focus: { atk: true } },
  { id: 'flameTongue', re: /\bflame tongue\b/i, attune: true, rider: { dice: '2d6', type: 'fire' } },
  // SRD 5.2: +1 (in the sheet's numbers), "an extra 3d6 damage of the weapon's type if the target is a Dragon"; Giant Slayer: "extra 2d6 ... and must succeed on a DC 15 Strength saving throw or have the Prone condition". No attunement.
  { id: 'dragonSlayer', re: /\bdragon slayer\b/i, slay: { types: ['dragon'], dice: '3d6' } },
  { id: 'giantSlayer', re: /\bgiant slayer\b/i, slay: { types: ['giant'], dice: '2d6', prone: true, dc: 15 } },
  { id: 'frostBrand', re: /\bfrost brand\b/i, attune: true, rider: { dice: '1d6', type: 'cold' }, resist: () => 'fire' },
  { id: 'heroism', re: /\bpotion of heroism\b/i, potion: { buff: { toHit: '1d4', save: '1d4' } } },
  { id: 'invulnerability', re: /\bpotion of invulnerability\b/i, potion: { buff: { damageTakenMultiplier: 0.5 } } },
  // SRD 5.2: "the effect of the Haste spell for 1 minute (no Concentration required) without the wave of lethargy": Haste's own flags and buff, held by nothing, so no lethargy ends it
  { id: 'speed', re: /\bpotion of speed\b/i, potion: { buff: { ac: 2 }, ext: { haste: true, speedMult: 2 } } },
  // SRD 5.2: a bonus action doubles Speed, opportunity attacks against the wearer have Disadvantage; the magic stops after 10 minutes in all until a Long Rest.
  // The buff lasts the fight; 10 minutes is 100 rounds, so ten uses a day (a fight of ten rounds each: more than a day holds)
  { id: 'bootsSpeed', re: /\bboots of speed\b/i, attune: true, worn: true, potion: { uses: 10, buff: {}, ext: { speedMult: 2, oaDis: true } } },
  { id: 'potionResist', re: /\bpotion of\b[^,;]*\bresistance\b/i, potion: { resist: true } },
  { id: 'scroll', re: /\bscroll\b/i, scroll: true },
  { id: 'wandMissiles', re: /\bwand of magic missiles?\b/i, charges: 7, up: 3, spells: [['magic missile', 1]] },   // SRD 5.2: 1 to 3 charges, +1 spell level per charge beyond the first
  { id: 'wandWeb', re: /\bwand of web\b/i, attune: 'caster', charges: 7, spells: [['web', 1]], dc: 15 },
  { id: 'wandFireballs', re: /\bwand of fireballs?\b/i, attune: 'caster', charges: 7, up: 3, spells: [['fireball', 1]], dc: 15 },
  { id: 'wandLightning', re: /\bwand of lightning bolts?\b/i, attune: 'caster', charges: 7, up: 3, spells: [['lightning bolt', 1]], dc: 15 },
  // SRD 5.2: 1d6 + 3 beads (7 here, the average rounded up: a bead count in the name wins), a bead is a level 3 Fireball (DC 15), +1d6 per bead after the first, 12d6 at most (5 beads)
  { id: 'necklaceFireballs', re: /\bnecklace of fireballs?\b/i, charges: 7, beads: 5, spells: [['fireball', 1]], dc: 15 },
  { id: 'staffFire', re: /\bstaff of fire\b/i, attune: ['druid', 'sorcerer', 'warlock', 'wizard'], charges: 10, spells: [['burning hands', 1], ['fireball', 3], ['wall of fire', 4]], resist: () => 'fire' },   // SRD 5.2: Burning Hands 1, Fireball 3, Wall of Fire 4 charges
  { id: 'staffHealing', re: /\bstaff of healing\b/i, attune: ['bard', 'cleric', 'druid'], charges: 10, spells: [['cure wounds', 1], ['mass cure wounds', 5]] },
];
// a magic weapon's attack: the +N is in the sheet's numbers, being magical is not (it beats "nonmagical" resistance)
const MAGIC_WEAPON = /\+\s*[1-3]\b|\b(?:flame tongue|frost brand|sun blade|javelin of lightning|dragon slayer|giant slayer|vicious|holy avenger|vorpal|luck blade|nine lives stealer|sword of (?:sharpness|wounding|life stealing)|dancing sword|mace of (?:disruption|smiting|terror)|oathbow|dagger of venom|berserker axe|defender|hammer of thunderbolts|scimitar of speed|trident of fish command|dwarven thrower|weapon of warning)\b/i;
const itemDef = name => { const n = String(name); if (potionTier(n)) return null; return ITEMS.find(d => d.re.test(n)) || null; };
const needsAttune = (d, classes) => d.attune === true || d.attune === 'caster' || Array.isArray(d.attune);
const attuneOk = (d, classes) => d.attune === 'caster' ? classes.some(c => CASTERS.includes(c)) : Array.isArray(d.attune) ? classes.some(c => d.attune.includes(c)) : true;
/* which of the sheet's items work: { active: [{ def, item }], notes } — three attuned items at most (2024), the marked ones first, then the
   unmarked in the sheet's order; one marked not attuned, a fourth one, or one its attunement's class rules out, works not */
function itemsOf(list, classes) {
  const active = [], off = [], out = [];
  const seen = {};
  (list || []).forEach(it => {
    if (typeof it === 'string') it = { name: it, qty: 1 };
    const def = it && it.name ? itemDef(it.name) : null;
    if (!def) return;
    const key = it.name.toLowerCase().replace(/\s*\(attuned\)\s*/, '').trim();
    if (seen[key]) { seen[key].qty += it.qty > 0 ? it.qty : 1; if (it.attuned) seen[key].attuned = true; return; }
    const x = { def, item: Object.assign({}, it, { qty: it.qty > 0 ? it.qty : 1, attuned: it.attuned || /\(attuned\)/i.test(it.name) || undefined }) };
    if (/\(attuned\)/i.test(it.name)) x.item.name = it.name.replace(/\s*\(attuned\)\s*/i, ' ').trim();
    seen[key] = x.item;
    if (def.worn && x.item.equipped === false) { off.push(x.item.name + ' (not equipped)'); return; }
    if (needsAttune(def) && !attuneOk(def, classes)) { off.push(x.item.name + ' (its attunement needs ' + (def.attune === 'caster' ? 'a spellcaster' : 'a ' + def.attune.join(' or ')) + ')'); return; }
    if (needsAttune(def) && it.attuned === false) { off.push(x.item.name + ' (not attuned)'); return; }
    out.push(x);
  });
  const att = out.filter(x => needsAttune(x.def)), marked = att.filter(x => x.item.attuned), plain = att.filter(x => !x.item.attuned);
  const keep = marked.concat(plain).slice(0, 3);
  out.forEach(x => { if (!needsAttune(x.def) || keep.indexOf(x) >= 0) active.push(x); else off.push(x.item.name + ' (a fourth attuned item)'); });
  return { active, off };
}
/* weapon items on the sheet's attack list (before the attacks become actions): magical, and a damage rider on the item's own weapon */
const avgOf = d => String(d).split(/\s*([+-])\s*/).reduce((s, p, i, arr) => { if (i % 2) return s; const sign = i && arr[i - 1] === '-' ? -1 : 1; const dm = p.match(/^(\d*)d(\d+)$/); return s + sign * (dm ? (+dm[1] || 1) * (+dm[2] + 1) / 2 : +p || 0); }, 0);
const listOf = v => Array.isArray(v) ? v.slice() : v ? [v] : [];
/* a thrown melee weapon (handaxe, javelin, spear…) listed at its throwing range is two attacks: the swing at 5 ft (so it can smite and take
   opportunity attacks) and "(Thrown)" at that range */
/* Weapon Mastery (2024; docs/ai-v2.md "2024 coverage"): each weapon's property is fixed by the weapon (SRD 5.2 weapon table) and the class says how
   many weapons the character has mastered. The rows the sheet marks itself ("Rapier  On Hit  Vex") stand. Else the sheet's "Weapon Mastery: …" line or
   feature text names the weapons; else its best melee weapon, its best ranged one, then the next melee ones are taken, up to the class's number. */
const MASTERY = { club: 'slow', dagger: 'nick', greatclub: 'push', handaxe: 'vex', javelin: 'slow', 'light hammer': 'nick', mace: 'sap', quarterstaff: 'topple', sickle: 'nick', spear: 'sap',
  'light crossbow': 'slow', dart: 'vex', shortbow: 'vex', sling: 'slow', battleaxe: 'topple', flail: 'sap', glaive: 'graze', greataxe: 'cleave', greatsword: 'graze', halberd: 'cleave',
  lance: 'topple', longsword: 'sap', maul: 'topple', morningstar: 'sap', pike: 'push', rapier: 'vex', scimitar: 'nick', shortsword: 'vex', trident: 'topple', warhammer: 'push', 'war pick': 'sap',
  whip: 'slow', blowgun: 'vex', 'hand crossbow': 'vex', 'heavy crossbow': 'push', longbow: 'slow', musket: 'slow', pistol: 'vex' };
const masteryKey = name => { const n = String(name).toLowerCase().replace(/shortsword|short sword/, 'shortsword'); let best = ''; for (const k in MASTERY) if (n.indexOf(k) >= 0 && k.length > best.length) best = k; return best; };
function masteryCount(f) {
  let n = 0;
  for (const c of f.classes) {
    const L = c.level;
    const k = c.name === 'fighter' ? (L >= 16 ? 6 : L >= 10 ? 5 : L >= 4 ? 4 : 3) : c.name === 'barbarian' ? (L >= 10 ? 4 : L >= 4 ? 3 : 2) : c.name === 'paladin' || c.name === 'ranger' || c.name === 'rogue' ? 2 : 0;
    n = Math.max(n, k);
  }
  return n;
}
function weaponMasteries(f, notes) {
  const n = masteryCount(f);
  const atks = (f.attacks || []).filter(a => a.dmg && masteryKey(a.name));
  if (!n || !atks.length || atks.some(a => a.mastery)) return;
  const listed = (f.featList && f.featList.length) || (f.featNames && f.featNames.length);
  const named = [].concat((f.featList || []).map(x => x.name), f.featNames || [], f.traits || [], f.feats || [], f.features || []).map(x => String(x));
  if (listed && !named.some(x => /weapon master(?:y|ies)/i.test(x))) return;          // a feature list without it: a 2014 sheet
  const body = String(((f.featList || []).find(x => /^weapon mastery/i.test(x.name)) || {}).body || '') + ' ' + named.filter(x => /weapon master(?:y|ies)\s*[:(]/i.test(x)).join(' ') + ' ' + (f.masteryLine || '');
  const says = atks.filter(a => new RegExp('\\b' + masteryKey(a.name).replace('shortsword', 'short ?sword') + 's?\\b', 'i').test(body));
  let pick = says;
  if (!pick.length) {
    const val = a => (String(a.dmg).match(/\d*d\d+|[+-]\s*\d+|^\d+/g) || []).reduce((s, p) => { const d = p.match(/^(\d*)d(\d+)$/); return s + (d ? (+d[1] || 1) * (+d[2] + 1) / 2 : +p.replace(/\s/g, '') || 0); }, 0) * (20 + (+a.toHit || 0));
    const sorted = atks.slice().sort((a, b) => val(b) - val(a)), melee = sorted.filter(a => !(a.range > 10)), ranged = sorted.filter(a => a.range > 10);
    pick = [].concat(melee.slice(0, 1), ranged.slice(0, 1), melee.slice(1), ranged.slice(1));
  }
  const kinds = [];
  for (const a of pick) {
    const k = masteryKey(a.name);
    if (kinds.indexOf(k) < 0 && kinds.length >= n) continue;
    if (kinds.indexOf(k) < 0) kinds.push(k);
    a.mastery = MASTERY[k];
  }
  if (kinds.length) notes.push('Weapon Mastery: ' + kinds.map(k => `${titleCase(k)} (${titleCase(MASTERY[k])})`).join(', ') + (says.length ? '.' : ' (the sheet does not name them, so its best weapons are taken).'));
}
function splitThrown(f) {
  // "Dagger (Thrown)", "Dagger-ranged" and "Dagger - melee" are one weapon
  const out = [], base = n => String(n).toLowerCase().replace(/\s*(?:\((?:thrown|melee|ranged?)\)|[-–,]?\s*\b(?:thrown|melee|ranged?)\b)\s*/g, ' ').trim();
  (f.attacks || []).forEach(a => {
    const w = weaponOf(a.name);
    // a row named as the throw ("Dagger Thrown", "Javelin (Thrown)") that the sheet gives only its reach: the weapon's thrown range
    if (w && /\bthrown\b/i.test(a.name) && !(a.range > 10) && w.w[3] !== 'r' && LONG_RANGE[w.key]) { out.push(Object.assign({}, a, { range: LONG_RANGE[w.key][0], long: LONG_RANGE[w.key][1], ranged: true })); return; }
    if (!(a.range > 10) || !w || w.w[3] === 'r' || w.w[2] > 5 || /thrown|\branged?\b/i.test(a.name)) { out.push(a); return; }
    if (!f.attacks.some(o => o !== a && o.range <= 10 && base(o.name) === base(a.name))) out.push(Object.assign({}, a, { range: 5, ranged: false }));
    out.push(Object.assign({}, a, { name: a.name + ' (Thrown)' }));
  });
  if (f.attacks) f.attacks = out;
}
function weaponItems(active, attacks) {
  (attacks || []).forEach(a => { if (MAGIC_WEAPON.test(a.name)) a.magic = true; });
  const used = [];
  active.filter(x => x.def.rider || x.def.slay).forEach(x => {
    const r = x.def.rider, w = weaponOf(x.item.name);
    let mine = (attacks || []).filter(a => x.def.re.test(a.name));
    if (!mine.length && w) { const byBase = (attacks || []).filter(a => { const b = weaponOf(a.name); return b && b.key === w.key && a.range <= 10; }); if (byBase.length === 1) mine = byBase; }
    if (!mine.length) return;
    mine.forEach(a => {
      a.magic = true;
      if (x.def.slay) { a.slay = Object.assign({ name: x.item.name }, x.def.slay); return; }       // Dragon Slayer, Giant Slayer: conditional dice, read by attackOnce
      if ((a.dmg.match(/\d*d\d+/g) || []).length > 1) return;             // the sheet already wrote the extra dice
      a.mix = [[a.type || 'slashing', avgOf(a.dmg)], [r.type, avgOf(r.dice)]];
      a.dmg = `${a.dmg} + ${r.dice}`;
    });
    used.push(x.item.name);
  });
  return used;
}
/* the active items onto a creature c ({ id, AC, ext, actions }); ctx: { counted: { ac, saves: [abilities], dc, atk }, classes, unarmored, shield,
   spell: { dc, atk, mod, cantripDice } (the wielder's own, for staffs), riders (true: weapon riders still to do, by action name) }.
   Returns the names of the items it used and the notes for the rest. */
function applyItems(c, active, ctx) {
  ctx = ctx || {};
  const ext = c.ext = c.ext || {}, counted = ctx.counted || {}, used = [], notes = [];
  const spellAction = root.StatblockParser && root.StatblockParser._internals.spellAction, SD = root.SpellData || {};
  let n = 0;
  const idOf = () => `${c.id}-i${++n}`;
  const pool = (name, uses) => { ext.resources = Object.assign(ext.resources || {}, { [name]: { uses: ((ext.resources || {})[name] ? ext.resources[name].uses : 0) + uses, reset: 'lr' } }); };
  const addRes = list => { const r = new Set(listOf(ext.resist)); list.filter(Boolean).forEach(t => r.add(t)); if (r.size) ext.resist = Array.from(r); };
  const casting = ctx.classes && ctx.classes.some(k => CASTERS.includes(k));
  // atLevel: cast above the spell's level (a wand's extra charges, a necklace's extra beads): the spell reader's "level N version"
  const spellCast = (nm, x, sctx, cost, atLevel) => {
    const d = SD[nm];
    if (!d || !spellAction) return null;
    const up = atLevel && atLevel > d.L ? atLevel : 0, L = up || d.L;
    const a = spellAction(nm, d, sctx, up ? { freq: 'at will', atLevel: up } : { freq: 'at will' });
    delete a._avg;
    a.name = `${titleSmall(nm)} (${x.item.name}${up ? `, ${cost} charges` : ''})`;
    a.id = idOf();
    a.ext = Object.assign({}, a.ext, { innateSpell: true, item: x.item.name, resource: x.item.name }, L ? { innateLevel: L } : {}, cost > 1 ? { resourceCost: cost } : {}, d.c ? { itemSpell: { level: L, conc: true } } : {});
    if (a.type === 'template') { a.freq = 'at will'; a.condition = 'default'; }
    return a;
  };
  active.forEach(x => {
    const d = x.def, it = x.item;
    let did = false;
    if (d.ac && !counted.ac && !(d.bare && (!ctx.unarmored || ctx.shield))) { c.AC += d.ac; did = true; }
    if (d.saves && ext.saves) { Object.keys(ext.saves).forEach(k => { if (!(counted.saves || []).includes(k)) ext.saves[k] += d.saves; }); did = true; }
    if (d.ac && counted.ac) did = true;                                 // in the sheet's own AC already
    if (d.resist) { const t = d.resist(it.name); if (t) { addRes([t]); did = true; } else notes.push(`${it.name}: no damage type in its name, so no resistance.`); }
    if (d.immune) { ext.immune = Array.from(new Set(listOf(ext.immune).concat([d.immune]))); did = true; }
    if (d.vsMagic) { c.actions.push({ id: idOf(), name: it.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0, vsMagic: true, item: it.name } }); did = true; }
    if (d.focus) {
      const p = plusOf(it.name), sp = ext.spellbook && ext.spellbook.spells || [];
      sp.forEach(s => {
        if (d.focus.dc && !counted.dc) { if (s.useSaves && typeof s.toHit === 'number') s.toHit += p; if (s.type === 'debuff' && typeof s.saveDC === 'number' && s.saveDC < 99) s.saveDC += p; }
        if (d.focus.atk && !counted.atk && s.type === 'atk' && !s.useSaves && typeof s.toHit === 'number' && s.toHit < 50) s.toHit += p;
      });
      did = sp.length > 0;
    }
    // ctx.weapon (an item given by hand, giveItem): the attacks that are that weapon (its clones too); else the ones the item's name is in
    const weapons = () => c.actions.filter(a => a.type === 'atk' && !(a.ext && a.ext.innateSpell) && (ctx.weapon ? ctx.weapon(a) : d.re.test(a.name)));
    if (d.rider && ctx.riders) {
      weapons().forEach(a => {
        a.ext = Object.assign({}, a.ext, { magical: true });
        if (!ctx.weapon && (String(a.dpr).match(/\d*d\d+/g) || []).length > 1) return;
        a.ext.damageMix = [[a.ext.damageType || 'slashing', avgOf(a.dpr)], [d.rider.type, avgOf(d.rider.dice)]];
        a.ext.damageType = `${a.ext.damageType || 'slashing'} + ${d.rider.type}`;
        a.dpr = `${a.dpr} + ${d.rider.dice}`;
        did = true;
      });
    } else if (d.rider) did = true;
    if (d.slay && ctx.riders) {
      weapons().forEach(a => { a.ext = Object.assign({}, a.ext, { magical: true, slay: Object.assign({ name: it.name }, JSON.parse(JSON.stringify(d.slay))) }); did = true; });
    } else if (d.slay) did = true;
    if (d.potion) {
      const b = Object.assign({ duration: 'entire encounter' }, d.potion.buff || {}), t = d.potion.resist ? typeIn(it.name) : '';
      if (d.potion.resist && !t) notes.push(`${it.name}: no damage type in its name, so not used.`);
      else {
        pool(it.name, (d.potion.uses || 1) * it.qty);
        c.actions.push({ id: idOf(), name: it.name, actionSlot: 1, freq: 'at will', condition: 'not used yet', targets: 1, type: 'buff', target: 'self', buff: b, ext: Object.assign({ range: 0, resource: it.name, potion: true, item: it.name }, d.potion.ext || {}, t ? { resist: [t] } : {}) });
        did = true;
      }
    }
    if (d.scroll) {
      const m = it.name.match(/\bscroll\b\s*(?:of\s+|[:(\-–]\s*)([^)]+)/i), cn = m ? canonSpell(m[1].replace(/^(?:the\s+)?/i, '').trim()) : null, sd = cn && SD[cn.key];
      if (!sd) notes.push(`${it.name}: no spell it has rules for in its name.`);
      else if (!casting) notes.push(`${it.name}: only a spellcaster can read it.`);
      else {
        const [dc, atk] = SCROLL_DC[sd.L] || SCROLL_DC[9];
        const a = spellCast(cn.key, x, { dc, atk, mod: ctx.spell ? ctx.spell.mod : 0, cantripDice: ctx.spell ? ctx.spell.cantripDice : 1 }, 1);
        if (a) { pool(it.name, it.qty); c.actions.push(a); did = true; }
      }
    }
    if (d.spells) {
      const own = ctx.spell || { dc: 13, atk: 5, mod: 0, cantripDice: 1 };
      const sctx = d.dc ? { dc: d.dc, atk: d.dc - 8, mod: own.mod, cantripDice: own.cantripDice } : own;
      const acts = d.spells.map(([nm, cost]) => spellCast(nm, x, sctx, cost)).filter(Boolean);
      // "expend 1 to 3 charges: +1 spell level for each charge beyond the first" (SRD 5.2): one action per number of charges
      if (d.up) d.spells.forEach(([nm, cost]) => { const sd = SD[nm]; for (let k = 1; sd && k < d.up; k++) { const a = spellCast(nm, x, sctx, cost + k, sd.L + k); if (a) acts.push(a); } });
      // Necklace of Fireballs: several beads at once, +1d6 for each after the first, the spell still level 3 (a Counterspell reads level 3)
      if (d.beads) d.spells.forEach(([nm]) => { const sd = SD[nm]; for (let k = 2; sd && k <= d.beads; k++) { const a = spellCast(nm, x, sctx, k, sd.L + k - 1); if (a) { a.name = `${titleSmall(nm)} (${x.item.name}, ${k} beads)`; a.ext.innateLevel = sd.L; acts.push(a); } } });
      const nBeads = d.beads ? (+(String(it.name).match(/\b(\d+)\s*beads?\b/i) || [])[1] || d.charges) : 0;       // "(5 beads)" in the name, else the average of 1d6 + 3
      if (acts.length) { pool(it.name, (nBeads || d.charges) * it.qty); acts.forEach(a => c.actions.push(a)); did = true; }
    }
    if (did) used.push(it.name);
  });
  if (c.ext.saves) c.saveBonus = Math.round(ABS.reduce((t, k) => t + (c.ext.saves[k] || 0), 0) / 6 * 100) / 100;
  if (used.length) ext.items = used.slice();
  return { used, notes };
}

// the names the Forge's item box suggests (any name the catalog reads works: "Ring of Resistance (Cold)", "Spell Scroll (Lightning Bolt)"; a test checks each is read)
const ITEM_NAMES = ['Cloak of Protection', 'Ring of Protection', 'Stone of Good Luck', 'Bracers of Defense', 'Ring of Resistance (Fire)', 'Brooch of Shielding', 'Periapt of Proof against Poison',
  'Mantle of Spell Resistance', 'Rod of the Pact Keeper +1', 'Amulet of the Devout +1', 'Wand of the War Mage +1', 'Flame Tongue', 'Frost Brand', 'Dragon Slayer', 'Giant Slayer',
  'Potion of Heroism', 'Potion of Invulnerability', 'Potion of Speed', 'Potion of Fire Resistance', 'Spell Scroll (Fireball)', 'Wand of Magic Missiles', 'Wand of Web', 'Wand of Fireballs',
  'Wand of Lightning Bolts', 'Necklace of Fireballs (7 beads)', 'Staff of Fire', 'Staff of Healing', 'Boots of Speed'];
/* Give a party member an item by hand (the Forge's "Magic items" panel; docs/ai-v2.md "Magic items 2"): the catalog's effect goes on the creature as a sheet's item
   would, with attunement checked against what it already holds (c.ext.items). A weapon item (Flame Tongue, a slayer) goes on the attack named opts.weapon (and its
   copies, like Action Surge's), the first melee attack if none. A bonus the creature's numbers already hold cannot be told apart here: AC, saves and spell numbers
   are raised as the item says. Returns { ok, note }. It adds only: taking an item away is a re-import. */
function giveItem(c, name, opts) {
  opts = opts || {};
  const nm = String(name || '').trim(), d = nm ? itemDef(nm) : null;
  if (!d) return { ok: false, note: nm ? `${nm}: no rules for it in a fight.` : 'Name an item.' };
  const ext = c.ext = c.ext || {}, have = (ext.items || []).slice();
  if (have.some(x => x.toLowerCase() === nm.toLowerCase())) return { ok: false, note: `${nm}: it already has it.` };
  const classes = c.class && c.class.type ? [String(c.class.type).toLowerCase()] : [];
  const pc = !!c.class;      // (a monster attunes to what it is given: no class to ask for, no limit of three)
  if (pc && !attuneOk(d, classes)) return { ok: false, note: `${nm}: its attunement needs ${d.attune === 'caster' ? 'a spellcaster' : 'a ' + d.attune.join(' or ')}.` };
  if (pc && needsAttune(d) && have.filter(x => { const dd = itemDef(x); return dd && needsAttune(dd); }).length >= 3) return { ok: false, note: `${nm}: it is attuned to three items already (2024: at most three).` };
  const sb = (ext.spellbook && ext.spellbook.spells) || [], lvl = (c.class && +c.class.level) || 1;
  const dcs = sb.filter(s => s.useSaves && typeof s.toHit === 'number' && s.toHit < 50).map(s => s.toHit), atks = sb.filter(s => s.type === 'atk' && !s.useSaves && typeof s.toHit === 'number' && s.toHit < 50).map(s => s.toHit);
  const pb = Math.ceil(lvl / 4) + 1, dc = dcs.length ? Math.max.apply(null, dcs) : 13, atk = atks.length ? Math.max.apply(null, atks) : dc - 8;
  const ctx = { counted: {}, classes: pc ? classes : CASTERS, spell: { dc, atk, mod: Math.max(0, dc - 8 - pb), cantripDice: lvl >= 17 ? 4 : lvl >= 11 ? 3 : lvl >= 5 ? 2 : 1 } };
  if (d.rider || d.slay) {
    const atkAct = (c.actions || []).filter(a => a.type === 'atk' && !(a.ext && a.ext.innateSpell));
    const pick = (opts.weapon && atkAct.find(a => a.name === opts.weapon)) || atkAct.find(a => ((a.ext && a.ext.range) || 5) <= 10);
    if (!pick) return { ok: false, note: `${nm}: it has no weapon attack to put it on.` };
    ctx.riders = true;
    ctx.weapon = a => a === pick || (a.dpr === pick.dpr && a.toHit === pick.toHit && ((a.ext && a.ext.range) || 5) === ((pick.ext && pick.ext.range) || 5));
  }
  const r = applyItems(c, [{ def: d, item: { name: nm, qty: Math.max(1, opts.qty | 0), attuned: true } }], ctx);
  ext.items = have.concat(r.used);
  return r.used.length ? { ok: true, note: r.notes.join(' ') } : { ok: false, note: r.notes.join(' ') || `${nm}: it does nothing this creature can use.` };
}

/* a JSON character in a layout no reader above knows ({ "ability_scores": { "str": 10 }, "hit_points": { "max": 9 }, "classes": [{ "name", "level" }] }):
   written out as the labelled text a pasted sheet would be, for fromText. Keys become labels ("hit_points" → "hit points"); a named object is
   "Label: Name (subtype)", a list of them one line each ("Name 3" with a level; "Name. description" with one), flags set to true a list of their keys. */
function jsonText(o) {
  const out = [], label = k => String(k).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  const GENERIC = /^(?:value|max|maximum|total|base|score|walk|current)$/i;
  const prim = v => v !== null && typeof v !== 'object';
  const nameOf = x => x && typeof x === 'object' && !Array.isArray(x) && typeof x.name === 'string' ? x.name : null;
  const sub = x => { const s = x.subtype || x.subclass || x.archetype; return typeof s === 'string' && s ? ` (${s})` : ''; };
  const walk = (v, k, depth) => {
    if (depth > 6 || v === null || v === undefined) return;
    const L = label(k);
    if (prim(v)) { if (typeof v !== 'boolean' && String(v).trim()) out.push(L ? `${L}: ${v}` : String(v)); return; }
    if (Array.isArray(v)) {
      if (v.every(prim)) { if (v.length) out.push(`${L}: ${v.join(', ')}`); return; }
      const named = v.filter(nameOf);
      if (named.some(x => typeof x.level === 'number') && /class/i.test(L)) { out.push(`Class: ${named.map(x => x.name + ' ' + (x.level || '') + sub(x)).join(' / ')}`); named.forEach(x => Object.keys(x).forEach(ck => { if (!/^(?:name|level|subtype|subclass|archetype)$/i.test(ck)) walk(x[ck], ck, depth + 1); })); return; }
      if (named.length) { out.push(`${L}: ${named.map(x => x.name).join(', ')}`, ''); named.forEach(x => { const d = typeof x.description === 'string' ? x.description.replace(/\s*\n\s*/g, ' ') : ''; out.push(x.name + sub(x) + (d ? '. ' + d : '')); }); out.push(''); return; }
      v.forEach(x => walk(x, k, depth + 1));
      return;
    }
    const keys = Object.keys(v);
    if (keys.length && keys.every(ck => typeof v[ck] === 'boolean')) { const on = keys.filter(ck => v[ck]); if (on.length) out.push(`${L}: ${on.join(', ')}`); return; }
    if (nameOf(v) && L) { out.push(`${L}: ${v.name}${sub(v)}`); keys.forEach(ck => { if (!/^(?:name|subtype|subclass|archetype)$/i.test(ck)) walk(v[ck], ck, depth + 1); }); return; }
    const main = keys.find(ck => /^(?:max|maximum|value|total|walk)$/i.test(ck) && prim(v[ck]));
    if (main && L) { out.push(`${L}: ${v[main]}`); keys.forEach(ck => { if (ck !== main && !GENERIC.test(ck)) walk(v[ck], ck, depth + 1); }); return; }
    keys.forEach(ck => walk(v[ck], GENERIC.test(ck) && L ? k : ck, depth + 1));
  };
  walk(o, '', 0);
  return out.join('\n');
}

/* what kind of input it is, then the facts, then the creature */
function read(input, opts) {
  opts = opts || {};
  let obj = input;
  if (typeof input === 'string') {
    const s = input.trim();
    if (/^[{[]/.test(s)) { try { obj = JSON.parse(s); } catch (e) { obj = null; } } else obj = null;
    if (!obj) {
      const f = fromText(s);
      // nothing a sheet says (no class, score, HP or AC): refuse, rather than make a level-1 Fighter out of any text
      if (!f.classes.length && !f.hp && !f.ac && f.scores.every(v => v === 10) && /^No score found for STR, DEX, CON, INT, WIS, CHA/m.test(f.notes.join('\n'))) throw new Error("That doesn't look like a character sheet: no class, ability scores, hit points or Armor Class found.");
      return { player: build(f, { text: s, id: opts.id }), source: 'text' };
    }
  }
  if (obj && obj.data && (obj.data.stats || obj.data.classes)) obj = obj.data;          // the character-service wrapper
  if (obj && obj.stats && obj.classes && (obj.inventory || obj.modifiers)) return { player: build(fromDDB(obj), { id: opts.id, text: JSON.stringify(obj.classes) + JSON.stringify(obj.options || '') }), source: 'D&D Beyond' };
  if (obj && (obj.system || obj.data) && Array.isArray(obj.items) && (obj.type === 'character' || obj.type === 'npc' || (obj.system || obj.data).abilities)) return { player: build(fromFoundry(obj), { id: opts.id, text: JSON.stringify(obj.items.map(i => i.name)) }), source: 'Foundry VTT' };
  const r20 = roll20Rows(obj);
  if (r20) { const f = fromRoll20(obj, r20); return { player: build(f, { id: opts.id, text: f.featuresText }), source: 'Roll20' }; }
  if (obj && obj.classes && obj.scores) return { player: build(Object.assign({ notes: [], src: obj.src || 'Claude', spells: [], attacks: [], saveProf: [] }, obj), { id: opts.id, text: (obj.features || []).join('\n') }), source: obj.src || 'Claude' };
  if (obj && (obj.players || obj.encounters)) throw new Error('That is a day file. Load it from Save & load (Load just the party).');
  // any other JSON: read as the labelled text it holds; a level, score, hit points and Armor Class must all be there, or it is no character
  if (obj && typeof obj === 'object') {
    const s = jsonText(obj), f = s ? fromText(s) : null;
    if (f && f.classes.length && f.hp && f.ac && !f.noScore.length) {
      f.notes.push('Read from a JSON layout it has no reader for, by its labels: check the numbers.');
      return { player: build(f, { text: s, id: opts.id }), source: 'JSON' };
    }
  }
  throw new Error("That JSON isn't a character sheet it knows (D&D Beyond, Foundry VTT or Roll20). Paste the sheet's text instead.");
}
root.SheetReader = { read, featNorm, fromText,fromDDB, fromFoundry, build, layoutText, canonSpell, CUSTOM, ITEMS, itemsOf, applyItems, giveItem, itemDef, ITEM_NAMES, POTIONS, potionTier, companions: { eldritchCannon, steelDefender, primalCompanion } };
})(typeof globalThis !== 'undefined' ? globalThis : this);
