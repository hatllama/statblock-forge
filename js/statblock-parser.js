/* =====================================================================
   STATBLOCK PARSER — turns pasted 5e statblocks into Forge creatures, no AI needed.
   Reads the 2014 (Monster Manual / SRD 5.1) layout, the 2024 layout (Melee Attack Roll,
   "Dexterity Saving Throw: DC 15 … Failure: … Success: …", the MOD/SAVE ability table),
   and D&D Beyond / 5etools copy-pastes where every label sits on its own line.
   Pure JS, no DOM. Exposes global `StatblockParser` and needs `SpellData` (js/spell-data.js).

   parse(text) → { monsters: [creature…], skipped: [string…] }
   Each creature carries `_notes`: what the parser assumed or couldn't model, shown on its card.

   Load order: after js/spell-data.js, before js/sheet-reader.js. Must stay DOM-free: tested under Node.
   Contents (grep the banner text, in file order):
     - small helpers, text clean-up
     - the header: name, size/type, AC, HP, speed, abilities, saves, CR
     - body: traits and the action sections, each split into "Name. text" entries
     - reading one entry's mechanics
     - spellcasting, traits
     - Multiattack: which attacks, how many of each
     - one statblock (parseOne), then the parse() entry point
   ===================================================================== */
(function (root) {
'use strict';

const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
const TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead'];
const ABIL = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ABIL_NAMES = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, twice: 2, thrice: 3 };
const SECTION_RE = /^(traits|actions|bonus actions|reactions|legendary actions|lair actions|mythic actions|regional effects)\s*:?$/i;
const CONDITION_WORDS = [
  ['paralyzed', 'Paralyzed'], ['stunned', 'Stunned'], ['petrified', 'Petrified'], ['unconscious', 'Unconscious'],
  ['restrained', 'Restrained'], ['frightened', 'Frightened'], ['poisoned', 'Poisoned'], ['blinded', 'Blinded'],
  ['incapacitated', 'Incapacitated'], ['charmed', 'Incapacitated'], ['prone', 'Is attacked with Advantage'],
];
const CR_LIST = ['0', '1/8', '1/4', '1/2'].concat(Array.from({ length: 30 }, (_, i) => String(i + 1)));

/* ---------- small helpers ---------- */
const avgDice = expr => {
  let t = 0;
  String(expr).replace(/\s+/g, '').replace(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+(?:\.\d+)?)/gi, (m, s1, n, d, s2, flat) => {
    if (d) t += (s1 === '-' ? -1 : 1) * (n === '' ? 1 : +n) * (+d + 1) / 2;
    else if (flat) t += (s2 === '-' ? -1 : 1) * +flat;
    return m;
  });
  return t;
};
const round1 = x => Math.round(x * 100) / 100;
const cap = s => s.replace(/\b\w/g, c => c.toUpperCase());
const num = w => { if (w === undefined || w === null) return NaN; const k = String(w).toLowerCase(); return NUM_WORDS[k] !== undefined ? NUM_WORDS[k] : parseInt(k, 10); };
const STD_DIE = { 4: 1, 6: 1, 8: 1, 10: 1, 12: 1, 20: 1, 100: 1 };
// a dice expression the simulator can read; odd dice (d3, d7…) become their average
function cleanDice(expr) {
  const s = String(expr).replace(/[×x]/g, '*').replace(/\s+/g, ' ').trim();
  if (/d(\d+)/.test(s) && (s.match(/d(\d+)/g) || []).some(m => !STD_DIE[+m.slice(1)])) return String(round1(avgDice(s)));
  return s.replace(/\s*([+-])\s*/g, ' $1 ').replace(/^ \+ /, '').trim();
}
const profByCR = cr => { const v = cr.includes('/') ? 0 : +cr; return v >= 29 ? 9 : v >= 25 ? 8 : v >= 21 ? 7 : v >= 17 ? 6 : v >= 13 ? 5 : v >= 9 ? 4 : v >= 5 ? 3 : 2; };

/* ---------- text clean-up ---------- */
function normalize(text) {
  return String(text)
    .replace(/\r\n?/g, '\n').replace(/[\u2028\u2029\u0085\u000b\u000c]/g, '\n')   // some page copies use line/paragraph separators
    // markdown from Homebrewery / GM Binder / 5etools exports
    .replace(/^\s*>\s?/gm, '').replace(/^\s*#{1,6}\s*/gm, '').replace(/^\s*_{3,}\s*$/gm, '').replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, '')
    .replace(/\*\*\*?|__/g, '').replace(/(^|\s)\*(?=\S)/gm, '$1').replace(/(\S)\*(?=\s|[.,:;]|$)/gm, '$1').replace(/\|/g, ' ')
    .replace(/^\s*[-•]\s+(?=[A-Z])/gm, '\u0007')          // list bullets: a marker parseBody reads (options of an action)
    .replace(/[−‒–—](?=\s*\d)/g, '-')          // −1, –1 → -1 (minus signs before numbers)
    .replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2')             // Recharge 5–6 → 5-6
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/ /g, ' ').replace(/\t+/g, ' ')
    .replace(/[ ]{2,}/g, ' ');
}

/* several statblocks in one paste: split on lines of dashes, or at each name line that sits
   right above a "Size type, alignment" line */
const META_RE = /^(?:Tiny|Small|Medium|Large|Huge|Gargantuan|TINY|SMALL|MEDIUM|LARGE|HUGE|GARGANTUAN)\b(?:\s+or\s+\w+)?\s+(?:swarm of \w+ )?[A-Za-z]+/;
/* a statblock pasted with its line breaks lost (copied from a web page or a chat): put them back at the
   field labels, the section headings and the "Name." / "Name (Recharge 5-6)." starts of each feature.
   Only when no line starts with Armor Class / Hit Points, so a normal block is never touched. */
const FLAT_LABELS = 'Armor Class(?=\\s*:?\\s*\\d)|Hit Points(?=\\s*:?\\s*\\d)|Speed(?=\\s*:?\\s*\\d)|Saving Throws(?=\\s+[A-Z][a-z]+\\s+[+-]\\d)|Skills(?=\\s+[A-Z][a-z]+\\s+[+-]\\d)|Damage Vulnerabilities|Damage Resistances|Damage Immunities|Condition Immunities|Senses(?=\\s+[a-z]|\\s+passive)|Languages(?=\\s+[A-Z\\u2014-])|Challenge(?=\\s+\\d)|(?:STR|DEX|CON|INT|WIS|CHA)(?=\\s+\\d+\\s*\\()';
const FLAT_NAME_WORD = "[A-Z][A-Za-z'-]*";
const FLAT_NAME = '(?:' + FLAT_NAME_WORD + '(?: (?:of|the|and|in|to|a|on|for|or|with|' + FLAT_NAME_WORD + ')){0,5})(?: \\([^()]{1,60}\\))?';
function isFlat(p) {
  const rows = p.split('\n').filter(l => l.trim()).length;
  return p.length > 400 && p.length / rows > 300 && !/^[\s\u0007]*(?:Armor Class|AC|Hit Points|HP)\b/m.test(p) && /Armor Class\s*:?\s*\d/.test(p) && /Hit Points\s*:?\s*\d/.test(p);
}
/* a block where SOME line breaks were lost (a copy from a rendered page): a known label, section heading or
   feature start stuck to the word before it with no space, or a very long line holding several labels.
   A normal statblock has neither, so it is never touched. */
const FLAT_HEADS = 'BONUS ACTIONS|LEGENDARY ACTIONS|LAIR ACTIONS|MYTHIC ACTIONS|REGIONAL EFFECTS|REACTIONS|ACTIONS|TRAITS';
const GLUED_RES = [
  new RegExp('[A-Za-z0-9.,;:)](?:' + FLAT_LABELS + ')'),
  new RegExp('[a-z.!?)\\d](?:' + FLAT_HEADS + ')(?![a-z])'),
  new RegExp('(?:' + FLAT_HEADS + ')(?=[A-Z][a-z])'),
  new RegExp('[a-z0-9)][.!?](?=' + FLAT_NAME + '\\.(?:\\s|$))'),
  /[A-Za-z](?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?: or \w+)? (?:swarm of \w+ )?[a-z]+(?: \([^()]{1,40}\))?,/
];
const MIDLINE_RE = new RegExp('\\S[ ]+(?:' + FLAT_LABELS + '|' + FLAT_HEADS + ')', 'g');
const LONG_LINE = 400;
function isMangled(p) {
  if (p.length < 60) return false;
  if (!/Armor Class\s*:?\s*\d|Hit Points\s*:?\s*\d/.test(p) && !/(?:ACTIONS|REACTIONS)/.test(p)) return false;
  if (GLUED_RES.some(re => re.test(p))) return true;
  return p.split('\n').some(l => l.length > LONG_LINE && (l.match(MIDLINE_RE) || []).length >= 2);
}
function reflow(p) {
  const old = isFlat(p);
  if (!old && !isMangled(p)) return splitTitle(p);
  let t = old ? p.replace(/\n+/g, ' ') : p;   // a mixed paste keeps the breaks it still has
  // the name runs straight into "Medium humanoid (…), alignment"
  if (!/^\s*(?:Tiny|Small|Medium|Large|Huge|Gargantuan)\b/i.test(t)) t = t.replace(/^(.{1,80}?)\s*(?=(?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?: or \w+)? (?:swarm of \w+ )?[a-z]+[^,.]{0,40},)/, '$1\n');
  t = t.replace(new RegExp('\\s*(' + FLAT_LABELS + ')', 'g'), '\n$1');
  t = t.replace(/\s*\b(BONUS ACTIONS|LEGENDARY ACTIONS|LAIR ACTIONS|MYTHIC ACTIONS|REGIONAL EFFECTS|REACTIONS|ACTIONS|TRAITS)(?=[A-Z\s])\s*/g, '\n$1\n');
  t = t.replace(/([.)])\s*(Bonus Actions|Legendary Actions|Lair Actions|Mythic Actions|Reactions|Actions)\s+(?=[A-Z])/g, '$1\n$2\n');
  // a feature starts where a sentence has just ended and "Name." or "Name (tag)." follows
  t = t.replace(new RegExp('([.!?)])[ ]*(?=' + FLAT_NAME + '\\.(?:\\s|$))', 'g'), (m, c, off, whole) => whole.charAt(off - 1) === '\n' ? m : c + '\n');
  return splitTitle(t.replace(/\n[ ]+/g, '\n').replace(/\n{2,}/g, '\n'));
}
/* "NAME Medium humanoid (titan), lawful neutral" on one line: the name and the size/type/alignment are two lines.
   Needs a size word, a creature type and an alignment after it, so "Tiny Dragon Hatchling" stays a name. */
const TITLE_RE = /^(.{1,80}?)[ ]+((?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?: or \w+)? (?:swarm of \w+ )?(?:aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)s?(?: \([^()]{1,40}\))?, ?[a-z][a-z ,'-]{2,40})$/i;
function splitTitle(p) {
  return p.split('\n').map(l => { const m = TITLE_RE.exec(l.trim()); return m && !/[.:]$|\bor$/i.test(m[1]) && !/^(?:Tiny|Small|Medium|Large|Huge|Gargantuan)$/i.test(m[1]) ? m[1] + '\n' + m[2] : l; }).join('\n');
}

function splitBlocks(text) {
  const parts = normalize(text).split(/\n\s*-{3,}\s*\n/).map(reflow);
  const out = [];
  for (const p of parts) {
    const lines = p.split('\n');
    const starts = [];
    lines.forEach((l, i) => { if (META_RE.test(l.trim()) && i > 0 && lines[i - 1].trim() && !/[.:]$/.test(lines[i - 1].trim())) starts.push(i - 1); });
    if (starts.length <= 1) { if (p.trim()) out.push(p.trim()); continue; }
    starts.forEach((s, k) => { const chunk = lines.slice(k === 0 ? 0 : s, starts[k + 1] === undefined ? lines.length : starts[k + 1]).join('\n').trim(); if (chunk) out.push(chunk); });
  }
  return out;
}

/* ---------- the header: name, size/type, AC, HP, speed, abilities, saves, CR ---------- */
function parseHeader(lines, flat, notes) {
  const h = { ext: {} };
  // name: the first line that isn't the size/type line
  const nameIsMeta = META_RE.test(lines[0] || '') && !(lines[1] && META_RE.test(lines[1]));   // "Tiny Dragon Hatchling" above its own size line is a name
  h.name = lines[0] && !nameIsMeta ? lines[0].replace(/[*_#]/g, '').trim() : 'Unnamed creature';
  if (h.name === h.name.toUpperCase() && /[A-Z]{3}/.test(h.name)) h.name = h.name.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/(\S\s+)(The|Of|And|A|An|In|On|To|For|At|By|From|With)(?=\s)/g, (m, a, w) => a + w.toLowerCase());
  const meta = lines.find((l, i) => META_RE.test(l) && !(i === 0 && !nameIsMeta)) || '';
  const sm = meta.match(/^(Tiny|Small|Medium|Large|Huge|Gargantuan)/i);
  h.ext.size = sm ? cap(sm[1].toLowerCase()) : 'Medium';
  const tm = meta.toLowerCase().match(/\b(aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)s?\b/);
  h.type = tm ? tm[1] : 'monstrosity';
  if (!tm) notes.push('Creature type not recognised; set to monstrosity.');

  const acm = flat.match(/\b(?:Armor Class|AC)\b\s*:?\s*(\d+)/i);
  h.AC = acm ? +acm[1] : 10;
  if (!acm) notes.push('No Armor Class found; using 10.');
  const hpm = flat.match(/\b(?:Hit Points|HP)\b\s*:?\s*(\d+)(?:\s*\(([^)]*)\))?/i);
  h.hp = hpm ? +hpm[1] : 10;
  if (!hpm) notes.push('No hit points found; using 10.');

  const spm = flat.match(/\bSpeed\b\s*:?\s*([^\n]*?)(?=\s+(?:STR|Str\b|MOD\b|Saving|Skills|Senses|Damage|Condition|Immunities|Resistances|Languages|Challenge|CR\b|Initiative|Hit Points|HP\b|Armor Class|AC\b)|\n|$)/);
  if (spm) {
    const sp = spm[1];
    const walk = sp.match(/^\s*(\d+)\s*ft/i);
    const other = {};
    sp.replace(/\b(fly|swim|burrow|climb)\s*(\d+)\s*ft/gi, (m, k, v) => { other[k.toLowerCase()] = +v; return m; });
    h.ext.speed = walk ? +walk[1] : Math.max(30, other.burrow || 0, other.swim || 0);
    if (!walk && (other.burrow || other.swim)) h.ext.speed = Math.max(other.burrow || 0, other.swim || 0);
    if (other.fly) h.ext.fly = other.fly;
    if (other.fly && /\(\s*hover\s*\)|\bhover\b/i.test(sp)) h.ext.hover = true;
    if (other.climb) h.ext.climb = other.climb;
  }
  const im = flat.match(/\bInitiative\b\s*:?\s*([+-]\d+)/i);

  // ability scores (and the 2024 table's save column)
  const scores = {}, saves = {};
  let m;
  const t2024 = /\b(Str|Dex|Con|Int|Wis|Cha)\b\s+(\d{1,2})\s+([+-]\d+)\s+([+-]\d+)/gi;
  while ((m = t2024.exec(flat))) { const k = m[1].toLowerCase(); scores[k] = +m[2]; saves[k] = +m[4]; }
  if (Object.keys(scores).length < 6) {
    const ddb = /\b(STR|DEX|CON|INT|WIS|CHA)\b\s*:?\s*(\d{1,2})\s*\(\s*([+-]?\d+)\s*\)/gi;
    while ((m = ddb.exec(flat))) scores[m[1].toLowerCase()] = +m[2];
  }
  if (Object.keys(scores).length < 6) {
    const hdr = flat.search(/\bSTR\s+DEX\s+CON\s+INT\s+WIS\s+CHA\b/i);
    if (hdr >= 0) {
      const vals = [], re = /(\d{1,2})\s*\(\s*[+-]?\d+\s*\)/g;
      re.lastIndex = hdr;
      while (vals.length < 6 && (m = re.exec(flat))) vals.push(+m[1]);
      if (vals.length === 6) ABIL.forEach((k, i) => { scores[k] = vals[i]; });
    }
  }
  const have = ABIL.filter(k => scores[k] !== undefined).length === 6;
  if (!have) notes.push('Ability scores not found; saves fall back to proficiency by CR.');
  h.scores = have ? scores : null;

  // challenge rating and proficiency bonus
  const crm = flat.match(/\b(?:Challenge|CR)\b\s*:?\s*(\d+\/\d+|\d+)/i);
  h.cr = crm && CR_LIST.includes(crm[1]) ? crm[1] : '1';
  if (!crm) notes.push('No challenge rating found; using CR 1.');
  const pbm = flat.match(/\b(?:PB|Proficiency Bonus)\b\s*:?\s*\+?(\d+)/i);
  h.pb = pbm ? +pbm[1] : profByCR(h.cr);

  // saves: stated "Saving Throws Dex +4, Con +6" (2014) beats the table, which beats plain modifiers
  const mod = k => (have ? Math.floor((scores[k] - 10) / 2) : 0);
  const stm = flat.match(/\bSaving Throws\b\s*:?\s*([^\n]*)/i);
  const stated = {};
  if (stm) stm[1].replace(/\b(Str|Dex|Con|Int|Wis|Cha)\w*\s*([+-]\d+)/gi, (x, k, v) => { stated[k.toLowerCase().slice(0, 3)] = +v; return x; });
  h.ext.saves = {};
  ABIL.forEach(k => { h.ext.saves[k] = stated[k] !== undefined ? stated[k] : saves[k] !== undefined ? saves[k] : have ? mod(k) : h.pb; });
  h.saveBonus = round1(ABIL.reduce((t, k) => t + h.ext.saves[k], 0) / 6);
  h.ext.initBonus = im ? +im[1] : mod('dex');
  h.mod = mod;

  // senses, skills
  if (/\bblindsight\b/i.test(flat)) h.ext.blindsight = true;
  // the senses with their ranges (docs/ai-v2.md "Phase 10"): "Blindsight 30 ft., Darkvision 60 ft. (blind beyond this radius), Passive Perception 10"
  const sensesOf = {};
  flat.replace(/\b(darkvision|blindsight|tremorsense|truesight)\s+(\d+)\s*(?:ft|feet)/gi, (x, k, v) => { const key = { darkvision: 'dark', blindsight: 'blind', tremorsense: 'tremor', truesight: 'truth' }[k.toLowerCase()]; sensesOf[key] = Math.max(sensesOf[key] || 0, +v); return x; });
  if (/devil'?s sight/i.test(flat)) sensesOf.devil = 120;
  if (Object.keys(sensesOf).length) h.ext.senses = sensesOf;
  const pp = flat.match(/\bpassive Perception\s*(\d+)/i);
  if (pp) h.ext.passive = +pp[1];
  const stealth = flat.match(/\bStealth\s*([+-]\d+)/i);
  h.stealth = stealth ? +stealth[1] : mod('dex');
  // Athletics climbs ledges on the War Table; the better of Athletics / Acrobatics breaks grapples
  const ath = flat.match(/\bAthletics\s*([+-]\d+)/i), acro = flat.match(/\bAcrobatics\s*([+-]\d+)/i);
  h.ext.athletics = ath ? +ath[1] : mod('str');
  h.ext.escapeBonus = Math.max(h.ext.athletics, acro ? +acro[1] : mod('dex'));

  // how it fights
  const int = have ? scores.int : 10;
  if (have) h.ext.scores = { int: scores.int, wis: scores.wis };      // AI tiers (docs/ai-v2.md)
  h.ext.ai = int <= 3 || ['ooze', 'plant'].includes(h.type) ? 'beast' : int >= 10 ? 'tactical' : 'regular';

  // damage resistances / immunities / vulnerabilities → one passive damage-taken multiplier
  const line = re => { const x = flat.match(re); return x ? x[1].toLowerCase() : ''; };
  const res = line(/\bDamage Resistances\b\s*:?\s*([^\n]*)/i) || line(/(?:^|\n)\s*Resistances\b\s*:?\s*([^\n]*)/i);
  let imm = line(/\bDamage Immunities\b\s*:?\s*([^\n]*)/i) || line(/(?:^|\n)\s*Immunities\b\s*:?\s*([^\n;]*)/i);
  const vul = line(/\bDamage Vulnerabilities\b\s*:?\s*([^\n]*)/i) || line(/(?:^|\n)\s*Vulnerabilities\b\s*:?\s*([^\n]*)/i);
  const condLine = line(/\bCondition Immunities\b\s*:?\s*([^\n]*)/i);
  const condWords = (condLine + ' ' + imm).match(/\b(blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)\b/g) || [];
  imm = imm.replace(/\b(blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)\b/g, '');
  // the War Table uses the real types; the export keeps one averaged multiplier (below)
  const typesIn = txt => {
    const out = [];
    for (const seg of txt.split(/;/)) {
      const nonmag = /nonmagical|non-magical|that aren't|aren't silvered|not made with/.test(seg);
      for (const w of seg.match(/\b(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\b/g) || []) {
        const v = nonmag && /bludgeoning|piercing|slashing/.test(w) ? 'nonmagical ' + w : w;
        if (!out.includes(v)) out.push(v);
      }
    }
    return out;
  };
  if (typesIn(res).length) h.ext.resist = typesIn(res);
  if (typesIn(imm).length) h.ext.immune = typesIn(imm);
  if (typesIn(vul).length) h.ext.vulnerable = typesIn(vul);
  if (condWords.length) h.ext.condImmune = condWords.map(cap).filter((c, i, arr) => arr.indexOf(c) === i);
  h.damageMult = damageMultiplier(res, imm, vul);
  h.resText = [res && 'resists ' + res, imm.replace(/[;,\s]+$/, '').trim() && 'immune to ' + imm.replace(/[;,\s]+$/, '').trim(), vul && 'vulnerable to ' + vul].filter(Boolean).join('; ');
  return h;
}

/* weapon damage resistance covers most of what a party deals; a single energy type covers little */
function damageMultiplier(res, imm, vul) {
  const share = txt => {
    if (!txt) return 0;
    let s = 0;
    const bps = /bludgeoning|piercing|slashing/.test(txt);
    if (bps) s += /nonmagical|non-magical|that aren't|aren't silvered|not made with|from nonmagical/.test(txt) ? 0.45 : 0.6;
    const energies = (txt.match(/\b(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\b/g) || []);
    s += energies.reduce((t, e) => t + ({ fire: 0.1, poison: 0.06, radiant: 0.08, necrotic: 0.07, force: 0.07, cold: 0.06, lightning: 0.05, psychic: 0.05, acid: 0.04, thunder: 0.04 })[e], 0);
    return Math.min(0.85, s);
  };
  let m = 1 - share(res) * 0.5 - share(imm);
  m += share(vul);
  return Math.max(0.15, round1(m));
}

/* ---------- body: traits and the action sections, each split into "Name. text" entries ---------- */
const SMALL = new Set(['of', 'the', 'a', 'an', 'and', 'or', 'to', 'in', 'on', 'with', 'from', 'by', 'at', 'for', 'its', 'de', 'du']);
function looksLikeName(n) {
  const words = n.replace(/\([^)]*\)/g, '').trim().split(/\s+/);
  if (!words.length || words.length > 7 || !words[0]) return false;
  return words.every((w, i) => /^[A-Z'"(]/.test(w) || (i > 0 && SMALL.has(w.toLowerCase())) || /^\d+\/(day|turn|rest)/i.test(w));
}
const STAT_LINE = /^(Armor Class|AC\b|Hit Points|HP\b|Speed|STR\b|Str\b|MOD\b|Saving Throws|Skills|Senses|Languages|Challenge|CR\b|Damage|Condition|Immunities|Resistances|Vulnerabilities|Gear|Proficiency Bonus|Initiative|Habitat|Treasure)/;
function parseBody(lines) {
  const sections = { traits: [], actions: [], 'bonus actions': [], reactions: [], 'legendary actions': [], 'lair actions': [], 'mythic actions': [], 'regional effects': [] };
  let cur = 'traits', entry = null, started = false, intro = [];
  const push = () => { if (entry) sections[cur].push(entry); entry = null; };
  for (let i = 1; i < lines.length; i++) {
    let l = lines[i];
    // a bulleted list right after an action that offers options ("Choose one option:") belongs to that action
    if (l.charAt(0) === '\u0007') {
      l = l.slice(1).trim();
      if (entry && cur !== 'traits' && (entry._options || /:\s*$|choose one|one of the following|options?\b/i.test(entry.text))) { entry._options = true; entry.text += ' ' + l; continue; }
    }
    const sec = l.match(SECTION_RE);
    if (sec) { push(); cur = sec[1].toLowerCase(); started = true; continue; }
    const em = l.match(/^([^.:]{1,70}?(?:\s*\([^)]*\))?)\s*[.:]\s+(.*)$/) || l.match(/^([^.:]{1,70}?\([^)]*\))\s*[.:]?\s+(.*)$/);
    if (em && looksLikeName(em[1]) && !STAT_LINE.test(l) && !/^(Hit|Miss|Failure|Success|Failure or Success|Trigger|Response|At Will|Cantrips|\d+\/Day|\d+(st|nd|rd|th) level|Legendary Action Uses|Legendary Resistance Uses|Mythic Trait)\b/i.test(em[1].trim())) {
      push(); started = true;
      entry = { raw: em[1].trim(), text: em[2].trim() };
      continue;
    }
    if (entry) { entry.text += (/[:]$/.test(entry.text) || /^(Cantrips|At Will|\d|[A-Z][a-z]+ level)/i.test(l) ? '\n' : ' ') + l; continue; }
    if (started && cur !== 'traits') intro.push(l);   // e.g. "The dragon can take 3 legendary actions…"
  }
  push();
  sections.intro = intro.join(' ');
  return sections;
}

/* entry name + its usage tag: Recharge 5-6, 3/Day, Costs 2 Actions… */
function nameAndUsage(raw) {
  const out = { name: raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim(), freq: 'at will', cost: 1, recharge: false };
  const tags = (raw.match(/\(([^)]*)\)/g) || []).map(t => t.slice(1, -1));
  for (const t of tags) {
    let m;
    // "(3/Day, Concentration, up to 1 minute)": held by concentration, for so long (docs/custom-mechanics.md D3)
    if (/\bconcentration\b/i.test(t)) out.conc = true;
    if ((m = t.match(/\bup to (\d+|one|ten) (minutes?|rounds?|hours?)\b/i))) { const n = /^\d/.test(m[1]) ? +m[1] : m[1].toLowerCase() === 'ten' ? 10 : 1; out.hold = Math.min(100, /^m/i.test(m[2]) ? n * 10 : /^h/i.test(m[2]) ? 100 : n); }
    if ((m = t.match(/Recharge\s*(\d)(?:\s*-\s*(\d))?/i))) {
      const faces = m[2] ? (+m[2] - +m[1] + 1) : 1;
      out.freq = { reset: 'recharge', cooldownRounds: Math.max(2, Math.round(6 / faces)) }; out.recharge = true;
    } else if ((m = t.match(/(\d+)\s*\/\s*Day/i))) out.freq = +m[1] === 1 ? '1/day' : { reset: 'lr', uses: +m[1] };
    else if (/Recharges? after a Short or Long Rest|\/\s*Short Rest/i.test(t)) { m = t.match(/(\d+)/); out.freq = { reset: 'sr', uses: m ? +m[1] : 1 }; }
    else if ((m = t.match(/Costs?\s*(\d+)\s*Actions?/i))) out.cost = +m[1];
    else (out.tags = out.tags || []).push(t.trim());
  }
  return out;
}

/* ---------- reading one entry's mechanics ---------- */
function damageParts(txt) {
  // "13 (2d8 + 4) bludgeoning damage", "plus 7 (2d6) fire damage"; skips conditional extras ("if…", "instead")
  const parts = [];
  const re = /(\d+)\s*\(\s*([\dd+\-\s×x*]+)\s*\)\s*([a-z]+)?\s*damage/gi;
  let m;
  while ((m = re.exec(txt))) {
    const rest = txt.slice(re.lastIndex);
    const after = rest.split(/[.,;]|\bplus\b|\band\b/i)[0] || '';
    if (/\bif\b|\binstead\b|\bwhile\b|two hands|when used/i.test(after)) { if (parts.length) continue; }
    parts.push({ avg: +m[1], dice: cleanDice(m[2]), type: (m[3] || '').toLowerCase() });
  }
  if (!parts.length) { const f = txt.match(/(?:Hit:|take|takes|taking)\s*(\d+)\s+([a-z]+)\s+damage/i); if (f) parts.push({ avg: +f[1], dice: f[1], type: f[2].toLowerCase() }); }
  return parts;
}
/* the damage type of an action from its damage parts: "fire", or "slashing + fire" with each part's share */
const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
function setDamageType(a, parts) {
  const typed = parts.filter(p => DAMAGE_TYPES.includes(p.type));
  if (!typed.length) return;
  const by = {};
  typed.forEach(p => { by[p.type] = (by[p.type] || 0) + p.avg; });
  const names = Object.keys(by);
  a.ext.damageType = names.join(' + ');
  if (names.length > 1) a.ext.damageMix = names.map(n => [n, by[n]]);
}
const SKILL_ABIL = { athletics: 'str', acrobatics: 'dex', stealth: 'dex', sleight: 'dex', arcana: 'int', history: 'int', investigation: 'int', nature: 'int', religion: 'int',
  insight: 'wis', medicine: 'wis', perception: 'wis', survival: 'wis', animal: 'wis', deception: 'cha', intimidation: 'cha', performance: 'cha', persuasion: 'cha' };
function saveInfo(txt) {
  let m = txt.match(/DC\s*(\d+)\s*(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*saving throw/i);
  if (m) return { dc: +m[1], ab: ABIL_NAMES[m[2].toLowerCase()] };
  m = txt.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*Saving Throw\s*:\s*DC\s*(\d+)/i);
  if (m) return { dc: +m[2], ab: ABIL_NAMES[m[1].toLowerCase()] };
  m = txt.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*\(?\s*DC\s*(\d+)\s*\)?\s*saving throw/i);
  if (m) return { dc: +m[2], ab: ABIL_NAMES[m[1].toLowerCase()] };
  // "a DC 22 History or Intelligence check": an ability check to resist, rolled like a save of that ability
  m = txt.match(/DC\s*(\d+)\s*((?:\(?[A-Z][a-z]+\)?\s*(?:or|\/)?\s*){1,3})(?:ability\s*)?check/);
  if (m) {
    const words = m[2].replace(/[()]/g, ' ').split(/\s+|\bor\b|\//).map(w => w.toLowerCase()).filter(Boolean);
    const ab = words.map(w => ABIL_NAMES[w] || SKILL_ABIL[w]).filter(Boolean)[0];
    if (ab) return { dc: +m[1], ab, check: true };
  }
  return null;
}
function areaInfo(txt, self) {
  let m = txt.match(/(\d+)[- ](?:foot|feet|ft\.?)[- ]long[^.]{0,30}?\bline\b/i);
  if (m) return { shape: 'line', size: +m[1] };
  m = txt.match(/(\d+)[- ](?:foot|feet|ft\.?)[- ](?:radius\s+)?(cone|line|cube|sphere|cylinder|emanation|radius|square)/i);
  if (m) {
    const size = +m[1], k = m[2].toLowerCase();
    const shape = k === 'radius' || k === 'cylinder' ? 'sphere' : k === 'square' ? 'cube' : k;
    // "a 20-foot-radius sphere centered on itself" or "within 10 feet of it" are emanations
    if ((shape === 'sphere') && /cent(?:er|re)d on (?:itself|himself|herself|themselves|it|the \w+)\b/i.test(txt)) return { shape: 'emanation', size };
    // "a 20-foot Cube originating from Demir" / "centered on itself": a square around the creature, which it isn't caught in
    const me = self ? '|' + self.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    if (shape === 'cube' && new RegExp('(?:originating from|centered on|centred on|around) (?:itself|it|him|her|them|the \\w+' + me + ')\\b', 'i').test(txt)) return { shape: 'emanation', size: Math.max(5, Math.floor(size / 10) * 5), square: true };
    return { shape, size };
  }
  m = txt.match(/(?:each|every|all|any) (?:other )?creatures?[^.]{0,60}?within (\d+) (?:feet|ft\.?)(?! of (?:a|an|the) (?:point|target))/i);
  if (m) return { shape: 'emanation', size: +m[1] };
  return null;
}
function areaTargets(a) {
  if (!a) return 1;
  const s = a.size;
  switch (a.shape) {
    case 'cone': return s >= 60 ? 4 : s >= 30 ? 3 : 2;
    case 'line': return s >= 60 ? 2 : 1;
    case 'cube': return s >= 30 ? 4 : s >= 20 ? 3 : s >= 15 ? 2 : 1;
    case 'sphere': return s >= 30 ? 4 : s >= 20 ? 3 : s >= 10 ? 2 : 1;
    case 'emanation': return s >= 30 ? 4 : s >= 15 ? 3 : 2;
  }
  return 2;
}
function conditionIn(txt) {
  if (/disadvantage on attack rolls|make the attack with disadvantage|makes? (?:the|its|that) attack (?:roll )?with disadvantage|attack rolls? (?:\w+ ){0,3}(?:has|have|are made with) disadvantage/i.test(txt)) return 'Attacks with Disadvantage';
  if (/(?:attack rolls )?against (?:it|them|the target) (?:have|has|are made with) advantage/i.test(txt)) return 'Is attacked with Advantage';
  if (/\bcompelled\b|\b(?:must|or) (?:use its (?:action|turn)|spend its action)/i.test(txt)) return 'Incapacitated';
  for (const [w, c] of CONDITION_WORDS) if (new RegExp('\\b(?:be|is|become|becomes|are|has the|have the|knocked)\\s+(?:\\w+\\s+){0,2}' + w, 'i').test(txt) || new RegExp('\\b' + w + '\\b condition', 'i').test(txt)) return c;
  return null;
}
/* "… or be charmed by …": the day export has no Charmed, so the buff stays Incapacitated there and ext.charm says what it is on the War Table (docs/ai-v2.md "Phase 8") */
function charmIn(txt, cond) {
  return cond === 'Incapacitated' && /\b(?:be|is|become|becomes|are|has the|have the)\s+(?:\w+\s+){0,2}charmed\b|\bcharmed\b condition/i.test(txt) && !/\bincapacitated\b|\bcompelled\b/i.test(txt);
}
/* "knocked prone": the export's stand-in is "Is attacked with Advantage"; ext.prone makes it the real Prone on the War Table (docs/ai-v2.md "Phase 8", 2) */
function proneIn(txt, cond) { return cond === 'Is attacked with Advantage' && /\bprone\b/i.test(txt); }
/* "gains one level of Exhaustion", "suffers two Exhaustion levels": how many levels, 0 when it says none */
function exhaustIn(txt) {
  const m = String(txt || '').match(/\b(?:gains?|suffers?|takes?|has|have)\s+(\w+)\s+(?:levels?\s+of\s+exhaustion|exhaustion\s+levels?)|\b(\w+)\s+levels?\s+of\s+exhaustion\b/i);
  if (!m) return 0;
  const n = num(m[1] || m[2]);
  return isNaN(n) ? 1 : n;
}
function durationIn(txt, cond) {
  if (cond === 'Is attacked with Advantage') return '1 round';                       // prone: stands up next turn
  if (/repeat the (?:saving throw|save)|at the end of each of its turns|end of each of (?:its|their) turns/i.test(txt)) return 'repeat the save each round';
  if (/until the (?:end|start) of (?:its|his|her|their|the \w+'s|your|the target's) next turn|until the end of the target's next turn/i.test(txt)) return '1 round';
  if (/\b(?:1|one) minute|\bhour|until it is freed|until the grapple ends|escape DC/i.test(txt)) return 'repeat the save each round';
  return '1 round';
}
function rangeOf(txt, fallback) {
  let m = txt.match(/reach\s*(\d+)\s*ft/i);
  const reach = m ? +m[1] : null;
  m = txt.match(/range\s*(\d+)(?:\s*\/\s*\d+)?\s*ft/i);
  const range = m ? +m[1] : null;
  if (reach !== null && range !== null) return { melee: reach, ranged: range };
  if (range !== null) return { ranged: range };
  if (reach !== null) return { melee: reach };
  m = txt.match(/within\s*(\d+)\s*(?:feet|ft)/i);
  if (m) return { ranged: +m[1] };
  return fallback ? { ranged: fallback } : {};
}

/* which attacks a reaction answers, from its wording: "against one melee attack", "hit by a ranged attack roll"; '' (any) when it names neither or both */
function attackScope(txt) {
  if (/\bmelee or ranged\b|\branged or melee\b/i.test(txt)) return '';
  const re = /\b(?:by|against)\s+(?:a|an|one|the|that)\s+(melee|ranged)\b[^.]{0,20}?\battack/gi;
  const seen = {};
  let m;
  while ((m = re.exec(txt))) seen[m[1].toLowerCase()] = true;
  return seen.melee && !seen.ranged ? 'melee' : seen.ranged && !seen.melee ? 'ranged' : '';
}

/* does an entry that forces a save say its effect is magic? "nonmagical", "magic weapons", the Magic action and sentences about ending an effect
   by magic don't make it one (ext.magicEffect: Magic Resistance applies; anything unsaid is not magical) */
function magicText(txt) {
  const t = String(txt || '');
  if (!/saving throw|\bDC\s*\d/i.test(t)) return false;
  return t.replace(/\bnon-?magical\b|\bmagic (?:resistance|weapons?|action)\b/gi, ' ').split(/\.\s+/)
    .filter(s => !/\bby magic\b|\bmagical (?:means|healing)\b|\b(?:only|except) (?:by|with)\b[^.]*\bmagic/i.test(s))
    .some(s => /\bmagic(?:al|ally)?\b/i.test(s));
}

function movementEffect(txt) {
  const ext = {};
  if (/speed (?:is |becomes )?(?:reduced to|becomes|is) 0|speed of 0|can't move|cannot move|spend(?:s)? (?:all )?its movement|uses? (?:all )?its movement/i.test(txt)) ext.speedBonus = -60;
  else if (/speed (?:is )?halved|half (?:its|their) speed|speed (?:is )?reduced by half/i.test(txt)) { ext.speedBonus = -15; Object.defineProperty(ext, 'half', { value: true, enumerable: false }); }   // half: a save effect makes it × 0.5 (saveRiders)
  else { const m = txt.match(/speed (?:is )?reduced by (\d+) (?:feet|ft)/i); if (m) ext.speedBonus = -(+m[1]); }
  if (/can't take reactions|unable to take reactions|cannot take reactions|no reactions/i.test(txt)) ext.onHit = { noReactions: true };
  return Object.keys(ext).length ? ext : null;
}

/* a push in an effect's text ("pushed up to 20 feet straight away from the elemental", "pushes the target 10 feet away"), as ext.onHit fields:
   the size limit its sentence or the targeting clause gives ("one Medium or smaller creature"), else any size. `at` is where it says it */
const PUSHED = '\\b(?:pushed|pushes (?:the target|the creature|that creature|it|them|him|her))\\s+';
const PUSH_RES = [new RegExp(PUSHED + '(?:up to\\s+)?(\\d+)\\s*(?:feet|ft\\.?)\\s*(?:straight\\s+)?(?:away|back)', 'i'),
  new RegExp(PUSHED + '(?:straight\\s+)?away\\b[^.]{0,40}?\\b(\\d+)\\s*(?:feet|ft)', 'i')];
const SIZE_WORDS = '(Tiny|Small|Medium|Large|Huge|Gargantuan)';
function pushIn(txt, whole) {
  const t = String(txt || ''), m = t.match(PUSH_RES[0]) || t.match(PUSH_RES[1]);
  if (!m) return null;
  const from = t.lastIndexOf('. ', m.index) + 1, to = t.indexOf('. ', m.index + m[0].length);
  const sz = t.slice(from, to < 0 ? t.length : to).match(new RegExp(SIZE_WORDS + '\\s+or\\s+smaller', 'i')) ||
    String(whole || t).match(new RegExp('\\b(?:one|each|a|any)\\s+' + SIZE_WORDS + '\\s+or\\s+smaller\\s+creature', 'i'));
  return { at: m.index, onHit: { push: +m[1], pushMaxSize: sz ? cap(sz[1].toLowerCase()) : 'Gargantuan' } };
}

/* one attack roll: Melee Weapon Attack: +4 to hit / Melee Attack Roll: +4 */
function readAttack(entry, nm, notes) {
  const t = entry.text;
  const am = t.match(/(Melee or Ranged|Melee|Ranged)\s*(?:Weapon|Spell)?\s*Attack(?:\s*Roll)?\s*:\s*([+-]\d+)/i);
  if (!am) return null;
  const toHit = +am[2];
  const hitText = (t.split(/\bHit\s*:/i)[1] || t);
  const parts = damageParts(hitText.split(/\bMiss\s*:/i)[0]);
  if (!parts.length) { notes.push(`${nm.name}: no damage found in the hit.`); }
  const dpr = parts.length ? cleanDice(parts.map(p => p.dice).join(' + ')) : '1';
  const rg = rangeOf(t);
  const kind = am[1].toLowerCase();
  const a = { name: nm.name, actionSlot: 0, freq: nm.freq, condition: 'default', targets: 1, type: 'atk', dpr, toHit, target: 'enemy with most HP', ext: {} };
  a.ext.range = kind === 'ranged' ? (rg.ranged || 60) : (rg.melee || 5);
  // "Melee or Ranged" with one range and no long range (Arcane Burst, Eldritch Burst: a spell, not a thrown weapon): usable at that range, and up close as a melee attack
  if (kind === 'melee or ranged' && rg.ranged && !/range\s*\d+\s*\/\s*\d+/i.test(t)) { a.ext.range = rg.ranged; a.ext.anyRange = true; a._either = true; }
  a._melee = kind !== 'ranged';
  if (kind !== 'ranged' && !a.ext.anyRange && a.ext.range > 10) a.ext.melee = true;      // a 15-ft reach is still a melee attack (Parry)
  a._ranged = kind !== 'melee' ? (rg.ranged || 20) : 0;
  a._avg = parts.reduce((s, p) => s + p.avg, 0) || avgDice(dpr);
  setDamageType(a, parts);
  // "+4 (with Advantage if the target is Grappled by the bugbear)": Advantage against what it holds (docs/ai-v2.md "Phase 11")
  if (/with Advantage if the target is Grappled by (?:the |it\b|him\b|her\b|them\b|[A-Z])/i.test(t.split(/\bHit\s*:/i)[0])) { a.ext.advGrappled = true; notes.push(`${nm.name}: Advantage against a creature it grapples (War Table).`); }
  // "plus 3 (1d6) piercing damage if the target is within 15 feet": rolled on a hit at that distance, and counted by the AI there (damageParts skips it as conditional)
  const nb = hitText.match(/\bplus\s+(\d+)\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage if the (?:target|creature) is within (\d+) (?:feet|ft)/i);
  if (nb) { a.ext.nearBonus = { dice: cleanDice(nb[2]), type: (nb[3] || '').toLowerCase(), within: +nb[4] }; notes.push(`${nm.name}: +${a.ext.nearBonus.dice} damage when the target is within ${nb[4]} ft (War Table only; the export doesn't have it).`); }

  // grapples (2014 "the target is grappled (escape DC 13)", 2024 "has the Grappled condition (escape DC 13)")
  const gm = hitText.match(/grappled[^(]*\(\s*escape DC\s*(\d+)\s*\)|Grappled condition\s*\(\s*escape DC\s*(\d+)/i);
  if (gm) {
    const sz = hitText.match(/(Tiny|Small|Medium|Large|Huge|Gargantuan)\s+or\s+smaller/i);
    a.ext.grapple = { escapeDC: +(gm[1] || gm[2]), maxSize: sz ? cap(sz[1].toLowerCase()) : SIZES[Math.min(5, SIZES.indexOf(entry._size || 'Medium') + 1)], restrains: /restrained|Restrained condition/i.test(hitText) };
  }
  // a rider on the hit: "must succeed on a DC 11 Strength saving throw or be knocked prone"
  const sv = saveInfo(hitText);
  const cond = conditionIn(hitText.replace(/grappled|Grappled condition|restrained, and|Until this grapple ends, the target (?:is|has the) Restrained[^.]*\./gi, ''));
  const extra = sv ? damageParts(hitText.slice(hitText.search(/saving throw|Saving Throw/i))) : [];
  if (sv && extra.length) {
    // extra damage on a failed save (poisoned bites): count it at the rate it usually lands
    const half = /half as much|Half damage/i.test(hitText);
    const exp = extra.reduce((s, p) => s + p.avg, 0) * (half ? 0.75 : 0.55);
    a.dpr = cleanDice(a.dpr + ' + ' + round1(exp));
    a._avg += exp;
    a._noteExtra = true;
  }
  if (cond && !gm) {
    a.riderEffect = { dc: sv ? sv.dc : 99, buff: { duration: durationIn(hitText, cond), condition: cond } };
    if (sv && sv.ab) a.ext.riderSave = sv.ab;
    if (charmIn(hitText, cond)) a.ext.charm = true;
    if (proneIn(hitText, cond)) a.ext.prone = true;
  } else if (!gm && exhaustIn(hitText)) {      // "…the target gains one level of Exhaustion" (2024: −2 to d20 Tests and −5 ft of speed a level; War Table)
    a.riderEffect = { dc: sv ? sv.dc : 99, buff: { duration: 'entire encounter', condition: 'Exhausted' } };
    a.ext.exhaust = exhaustIn(hitText);
    if (sv && sv.ab) a.ext.riderSave = sv.ab;
  }
  // "… reduces/alters its AC (…) by 3": a lower AC until it wears off
  const acm = !a.riderEffect && !gm && (hitText.match(/(?:reduc|lower|decreas|alter|subtract)\w*[^.]{0,80}?\bAC\b[^.]{0,70}?\bby\s*(\d+)/i) || hitText.match(/\b(?:-|minus\s*|penalty of\s*)(\d+)\s*(?:penalty\s*)?to (?:its|their|the target's) AC/i));
  if (acm) {
    a.riderEffect = { dc: sv ? sv.dc : 99, buff: { duration: durationIn(hitText, null), ac: -(+acm[1]) } };
    if (sv && sv.ab) a.ext.riderSave = sv.ab;
    if (/\bor\b[^.]{0,40}(?:speed|saving throw)|one key statistic|one of/i.test(hitText)) notes.push(`${nm.name}: of the statistics it can lower, the War Table uses AC (−${acm[1]}).`);
  }
  if (/\bsaving throw\b/i.test(hitText) && !sv) notes.push(`${nm.name}: has a save on hit whose DC wasn't readable.`);
  // "the target's speed is reduced by 10 feet" / "can't take reactions" on a hit (War Table only)
  const mvh = !sv ? movementEffect(hitText) : null;
  if (mvh) {
    a.ext.onHit = Object.assign({}, a.ext.onHit, mvh.onHit || {}, mvh.speedBonus ? { slow: -mvh.speedBonus } : {});
    notes.push(`${nm.name}: ${mvh.speedBonus ? (mvh.speedBonus <= -60 ? 'stops the target moving' : 'slows the target') : ''}${mvh.speedBonus && mvh.onHit ? ' and ' : ''}${mvh.onHit ? 'blocks its reactions' : ''} on a hit — War Table only.`);
  }
  // a push on a hit; after a save clause of its own it waits for that save to fail
  const missless = hitText.split(/\bMiss\s*:/i)[0], pu = pushIn(missless, t);
  if (pu) {
    const gated = sv && sv.ab && missless.slice(0, pu.at).search(/saving throw/i) >= 0;
    a.ext.onHit = Object.assign({}, a.ext.onHit, pu.onHit, !gated ? {} : a.riderEffect && a.riderEffect.dc === sv.dc ? { pushOnRider: true } : { pushSave: { dc: sv.dc, ab: sv.ab } });
    notes.push(`${nm.name}: pushes the target ${pu.onHit.push} ft away on ${gated ? 'a failed save' : 'a hit'} (War Table; walls and creatures stop it).`);
  }
  return a;
}

/* a coin flip: "flips the coin. On heads, …. On tails, …." → { p: 0.5, heads, tails }, an outcome being { miss, buff: { condition }, hitDmg, hitType, lasts: 'turn' | 'next' } */
function readCoin(t) {
  if (!/\bflips? (?:the|a) coin\b/i.test(t)) return null;
  const hm = t.match(/\bOn heads,?\s*([^]*?)(?=\bOn tails\b|$)/i), tm = t.match(/\bOn tails,?\s*([^]*)$/i);
  if (!hm || !tm) return null;
  const outcome = s => {
    const o = {}, buff = {};
    if (/\battack misses instead\b/i.test(s)) o.miss = true;
    if (/\bhas advantage\b|\badvantage on (?:his|her|its|their) next attack/i.test(s)) buff.condition = 'Attacks with Advantage';
    else if (/disadvantage/i.test(s)) buff.condition = 'Attacks with Disadvantage';
    const dm = s.match(/\b(?:deals?|takes?)\s+an extra\s+\d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage/i);
    if (dm) { o.hitDmg = cleanDice(dm[1]); if (dm[2]) o.hitType = dm[2].toLowerCase(); }
    if (buff.condition || o.hitDmg) { o.buff = buff; o.lasts = /(?:before|until) the end of (?:his|her|its|their) next turn/i.test(s) ? 'next' : 'turn'; }
    return o;
  };
  return { p: 0.5, heads: outcome(hm[1]), tails: outcome(tm[1]) };
}
function coinSays(o) {
  const bits = [];
  if (o.miss) bits.push('the attack misses');
  if (o.buff && o.buff.condition) bits.push(o.buff.condition === 'Attacks with Advantage' ? 'advantage on its next attack roll' : 'disadvantage on its next attack roll');
  if (o.hitDmg) bits.push(`+${o.hitDmg}${o.hitType ? ' ' + o.hitType : ''} on a hit`);
  return bits.join(', ') || 'nothing';
}

/* what a failed save does beyond damage and the conditions (docs/custom-mechanics.md D2, D6): its next d20 is its last one (rollEcho), its
   concentration spell is lost (endConc; only one concentrating can be its target: targetIf), no spellcasting (noSpells); null when none */
function saveRiders(t) {
  const x = {};
  if (/\bnext d20 roll\b[^.]*?\bis replaced (?:by|with) (?:the result of )?(?:its|their|his|her|the target's) (?:previous|last|most recent) d20 roll/i.test(t)) x.rollEcho = true;
  const conc = /\b(?:that|who) is concentrating on a spell\b|\bconcentrating on a spell\b/i.test(t);
  if (conc && /\b(?:forgets?|loses?|losing|lose) (?:it|the spell|that spell|its concentration)\b|\b(?:its|the) concentration (?:ends|is broken)\b|\bthe spell ends\b/i.test(t)) { x.endConc = true; x.targetIf = 'concentrating'; }
  if (/\b(?:can't|cannot|can not|is unable to) cast spells\b/i.test(t)) x.noSpells = true;
  return Object.keys(x).length ? x : null;
}
function riderWords(x) {
  return [x.rollEcho ? 'its next d20 is its previous d20 roll' : '', x.endConc ? 'a creature holding a concentration spell loses it (only such a creature is a target)' : '', x.noSpells ? 'it can\'t cast spells' : '']
    .filter(Boolean).join('; ');
}
/* how long a save effect lasts in the target's own turns: "until the start / end of its next turn" (D7); '' when it says neither */
function lastsIn(t) {
  if (/\buntil the start of (?:its|their|his|her|the target's|that creature's) next turn\b/i.test(t)) return 'startNext';
  if (/\b(?:until|before) the end of (?:its|their|his|her|the target's|that creature's) next turn\b/i.test(t)) return 'endNext';
  return '';
}
/* a save effect: breath weapons, auras, Frightful Presence… */
function readSaveEffect(entry, nm, notes, h) {
  const t = entry.text;
  const sv = saveInfo(t);
  if (!sv) return null;
  const rx = saveRiders(t);
  const area = areaInfo(t, entry._selfName);
  const rg = rangeOf(t, area ? area.size : 60);
  const parts = damageParts(t);
  // "one creature … that has the Grappled, Incapacitated, or Restrained condition" says who it can target, not what it does
  const cond = conditionIn(t.replace(/\b(?:that|who) (?:is willing or that )?(?:has|have) the [A-Za-z, ]+? conditions?/gi, ''));
  let targets = area ? areaTargets(area) : 1;
  const upTo = t.match(/(?:up to|choose up to)\s*(\w+)\s*(?:creatures|targets)/i);
  if (upTo && !isNaN(num(upTo[1]))) targets = num(upTo[1]);
  // "three different points … each creature in a 10-foot radius of each point": one area per point
  const pts = area && !upTo && t.match(/\b(two|three|four|five|six)\s+(?:different\s+)?(?:points|spots|locations)\b/i);
  if (pts && !isNaN(num(pts[1]))) { targets *= num(pts[1]); }
  if (/each creature of [^.]{0,30}choice/i.test(t) && !area) targets = 4;
  const nCreat = !area && !upTo && t.match(/\b(two|three|four|five|six)\s+(?:other\s+)?creatures\b/i);
  if (nCreat) targets = num(nCreat[1]);
  const a = { name: nm.name, actionSlot: 0, freq: nm.freq, condition: 'default', targets: Math.max(1, targets), target: 'enemy with most HP', ext: { range: area && (['cone', 'line', 'emanation'].includes(area.shape) || (area.shape === 'cube' && !/can see|a point|centered|centred|within \d+/i.test(t))) ? area.size : (area ? (rangeOf(t).ranged || 120) : (rg.ranged || rg.melee || 60)), saveAbility: sv.ab } };
  if (pts && !isNaN(num(pts[1]))) a.ext.areaCount = num(pts[1]);
  if (area) a.ext.area = area.square ? { shape: area.shape, size: area.size, square: true } : { shape: area.shape, size: area.size };
  // "each creature of Sevrin's choice within 60 feet": its own side is never caught (docs/custom-mechanics.md D7)
  if (area && area.shape === 'emanation' && /\beach creature of [^.]{0,30}\bchoice\b/i.test(t)) a.ext.area.selective = true;
  if (/difficult terrain/i.test(t) && area) a.ext.zone = { difficult: true };
  const mv = movementEffect(t);
  const pu = pushIn(t.split(/\bSuccess(?:ful)?\s*:/i)[0], t);      // on a failed save
  if (parts.length) {
    Object.assign(a, { type: 'atk', dpr: cleanDice(parts.map(p => p.dice).join(' + ')), toHit: sv.dc, useSaves: true });
    setDamageType(a, parts);
    if (mv) { if (mv.onHit) a.ext.onHit = Object.assign({}, a.ext.onHit, mv.onHit); if (mv.speedBonus) a.ext.onHit = Object.assign({}, a.ext.onHit, { slow: -mv.speedBonus }); }
    if (/half as much|Success\s*:\s*Half damage|half damage on a success/i.test(t)) a.halfOnSave = true;
    if (cond) { a.riderEffect = { dc: 99, buff: { duration: durationIn(t, cond), condition: cond } }; if (charmIn(t, cond)) a.ext.charm = true; if (proneIn(t, cond)) a.ext.prone = true; }
    a._avg = parts.reduce((s, p) => s + p.avg, 0) * targets;
  } else if (cond) {
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: durationIn(t, cond), condition: cond } });
    if (charmIn(t, cond)) a.ext.charm = true;
    if (proneIn(t, cond)) a.ext.prone = true;
    if (mv) Object.assign(a.ext, mv);
    // "… or use its action on its next turn …": on the War Table it only loses its action (it can still move and react)
    if (cond === 'Incapacitated' && /\b(?:must|or) (?:use|spend) its action/i.test(t) && !/incapacitated/i.test(t)) a.ext.loseAction = true;
    // "…and each time it takes damage, it repeats the saving throw (with advantage)"
    const sod = t.match(/(?:each time|whenever|every time)[^.]*?takes damage[^.]*?(?:saving throw|save)[^.]*\.?/i);
    if (sod) a.ext.saveOnDamage = /advantage/i.test(sod[0]) ? 'adv' : true;
    if (/within (?:reach|5 (?:feet|ft)) of each other/i.test(t)) a.ext.pairWithin = 5;
    a._avg = 4 * targets;
    if (rx) Object.assign(a.ext, rx);
  } else if (exhaustIn(t)) {
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: 'entire encounter', condition: 'Exhausted' } });
    a.ext.exhaust = exhaustIn(t);
    a._avg = 4 * targets;
  } else if (mv) {
    // only movement / reactions: modelled on the War Table, with no other effect to export
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: durationIn(t, null) } });
    Object.assign(a.ext, mv, { wtOnly: true }, rx || {});
    // halved speed is × 0.5, and it lasts as long as it says in the target's turns (docs/custom-mechanics.md D7)
    if (mv.half) { delete a.ext.speedBonus; a.ext.speedMult = 0.5; }
    const ls = lastsIn(t);
    if (ls) a.ext.lasts = ls;
    a._avg = 2 * targets;
    notes.push(`${nm.name}: ${mv.speedBonus ? (mv.speedBonus <= -60 ? 'stops the target moving' : mv.half ? 'halves the target\'s speed' : 'slows the target') : ''}${mv.speedBonus && mv.onHit ? ' and ' : ''}${mv.onHit ? 'blocks its reactions' : ''}${ls ? ' until the ' + (ls === 'startNext' ? 'start' : 'end') + ' of its next turn' : ''}${rx ? '; ' + riderWords(rx) : ''} — War Table only; the exported day has no ${mv.speedBonus ? 'movement' : 'reactions'}.`);
  } else if (rx) {
    // only a rider of D2 / D6 (Precedent's replaced roll, Stale Memory's lost spell): War Table only
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: durationIn(t, null) } });
    Object.assign(a.ext, rx, { wtOnly: true });
    const ls = lastsIn(t);
    if (ls) a.ext.lasts = ls;
    if (rx.rollEcho && !ls) a.ext.lasts = 'endNext';
    a._avg = 3 * targets;
    notes.push(`${nm.name}: on a failed save ${riderWords(rx)} (War Table only; the exported day has no such effect).`);
  } else if (pu) {
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: durationIn(t, null) } });
    a.ext.wtOnly = true;
    a._avg = 2 * targets;
  } else {
    notes.push(`${nm.name}: a save with no damage or condition the simulator can use; left out.`);
    return null;
  }
  if (pu) {
    a.ext.onHit = Object.assign({}, a.ext.onHit, pu.onHit);
    const follow = /\b(?:can then|then can|can)\s+move[sd]? up to \d+ (?:feet|ft\.?) toward/i.test(t);
    notes.push(`${nm.name}: pushes ${pu.onHit.push} ft away on a failed save (War Table; walls and creatures stop it)${follow ? '; the move after it is left out' : ''}${a.ext.wtOnly ? '; the exported day has no push' : ''}.`);
  }
  return a;
}

/* healing: "regains 10 hit points", "regains 22 (4d8 + 4) hit points" */
function readHeal(entry, nm) {
  const t = entry.text;
  const m = t.match(/regains?\s*(?:(\d+)\s*\(\s*([^)]+)\)|(\d+))\s*hit points/i) || t.match(/(\d+)\s*\(\s*([^)]+)\)\s*temporary hit points/i) || t.match(/gains?\s*(\d+)\s*temporary hit points/i);
  if (!m) return null;
  const temp = /temporary hit points/i.test(t);
  const amount = m[2] ? cleanDice(m[2]) : String(m[1] || m[3]);
  // "the troll regains…", "it gains…", or the creature's own name ("Demir regains…")
  const who = entry._selfName ? '|' + entry._selfName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const self = new RegExp('\\b(?:the \\w+|it|itself' + who + ')\\s+(?:regains|gains)\\b', 'i').test(t) && !/\b(?:one|a|each|another) (?:creature|ally|willing)/i.test(t);
  return { name: nm.name, actionSlot: 0, freq: nm.freq, condition: self ? (temp ? 'has no THP' : 'is under half HP') : 'ally under half HP', targets: 1, type: 'heal', amount, ...(temp ? { tempHP: true } : {}), target: self ? 'self' : 'ally with the least HP', ext: { range: self ? 0 : (rangeOf(t, 5).ranged || 5) } };
}

/* ---------- spellcasting ---------- */
function parseSpellcasting(entry, h, notes, slotKind) {
  const t = entry.text;
  const dcm = t.match(/spell save DC\s*(\d+)/i);
  const hitm = t.match(/([+-]\d+)\s*to hit with spell attacks/i);
  const abm = t.match(/(?:spellcasting ability is|using|uses)\s*(Intelligence|Wisdom|Charisma)/i);
  const lvm = t.match(/(\d+)(?:st|nd|rd|th)[- ]level spellcaster/i);
  const ab = abm ? ABIL_NAMES[abm[1].toLowerCase()] : 'int';
  const mod = h.mod(ab);
  const dc = dcm ? +dcm[1] : 8 + h.pb + mod;
  const atk = hitm ? +hitm[1] : h.pb + mod;
  const lvl = lvm ? +lvm[1] : Math.max(1, Math.round(+(h.cr.includes('/') ? 1 : h.cr)));
  const cantripDice = lvl >= 17 ? 4 : lvl >= 11 ? 3 : lvl >= 5 ? 2 : 1;
  const ctx = { dc, atk, mod, lvl, cantripDice };

  const slots = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const book = [], innate = [], skipped = [], idle = [];
  const listLines = t.split(/\n|(?=\b(?:Cantrips|At Will|At will|\d+\/[Dd]ay(?: [Ee]ach)?|\d+(?:st|nd|rd|th)[- ][Ll]evel)\b[^:]{0,20}:)/);
  for (const ln of listLines) {
    let m;
    const body = ln.split(':').slice(1).join(':');
    if (!body) continue;
    const names = body.split(',').map(s => s.replace(/\*|\[.*?\]/g, '').trim().toLowerCase()).filter(Boolean);
    if ((m = ln.match(/(\d+)(?:st|nd|rd|th)[- ]level\s*\((\d+)\s*slots?\)/i))) {
      slots[+m[1] - 1] = +m[2];
      names.forEach(n => book.push({ n, lvl: +m[1] }));
    } else if (/^\s*Cantrips/i.test(ln)) names.forEach(n => book.push({ n, lvl: 0 }));
    else if (/^\s*At will/i.test(ln)) names.forEach(n => innate.push({ n, freq: 'at will' }));
    else if ((m = ln.match(/(\d+)\s*\/\s*day/i))) names.forEach(n => innate.push({ n, freq: +m[1] === 1 ? '1/day' : { reset: 'lr', uses: +m[1] } }));
  }
  const make = (n0, extra) => {
    const vm = n0.match(/\(level (\d) version\)/i);
    const n = n0.replace(/\(.*?\)/g, '').trim();
    const sp = root.SpellData && root.SpellData[n];
    if (!sp) { const why = (root.SpellUnmodelled || {})[n]; if ((root.SpellNoCombat || []).indexOf(n) >= 0) idle.push(n); else skipped.push(why ? `${n} (${why})` : n); return null; }
    return spellAction(n, sp, ctx, Object.assign({}, extra, vm ? { atLevel: +vm[1] } : {}));
  };
  const out = { actions: [], spellbook: null };
  if (book.length && slots.some(Boolean)) {
    const spells = book.map(b => make(b.n, { level: b.lvl })).filter(Boolean);
    if (spells.length) out.spellbook = { slots, slotReset: /pact magic|warlock/i.test(t) ? 'sr' : 'lr', spells };
  } else book.forEach(b => innate.push({ n: b.n, freq: b.lvl ? '1/day' : 'at will' }));
  innate.forEach(s => { const a = make(s.n, { freq: s.freq }); if (a) { const isp = root.SpellData && root.SpellData[s.n.replace(/(.*?)/g, '').trim()]; a.ext = Object.assign({}, a.ext, { innateSpell: true }, isp && isp.L ? { innateLevel: isp.L } : {}); out.actions.push(a); } });   // innateSpell: a spell, for Counterspell
  if (skipped.length) notes.push(`Spells skipped (no combat effect the simulator models, or not in the spell list): ${skipped.join(', ')}.`);
  if (idle.length) notes.push(`Spells with no combat effect: ${idle.join(', ')}.`);
  return out;
}

function spellAction(n, sp, ctx, extra) {
  const name = cap(n);
  const slot = sp.react ? 4 : sp.bonus ? 1 : 0;
  const a = { name, actionSlot: slot, targets: sp.t || 1, ext: {} };
  if (sp.r !== undefined) a.ext.range = sp.r;
  let scaled = sp.L === 0 ? String(sp.d).replace(/^(\d*)d(\d+)/, (m, c, d) => `${(+c || 1) * ctx.cantripDice}d${d}`) : sp.d;
  if (extra.atLevel && extra.atLevel > sp.L && sp.u && sp.d) scaled = [sp.d].concat(Array(extra.atLevel - sp.L).fill(sp.u)).join(' + ');
  if (sp.k === 'shield') return Object.assign({ name: 'Shield', actionSlot: 4, type: 'template', templateOptions: { templateName: 'Shield' } }, extra.level !== undefined ? { level: 1 } : { freq: extra.freq, condition: 'default' });
  if (sp.k === 'atk') {
    Object.assign(a, { type: 'atk', dpr: sp.beams ? sp.d : scaled, toHit: sp.auto ? 99 : ctx.atk, target: 'enemy with most HP' });
    if (sp.beams) a.targets = ctx.cantripDice;
    if (sp.dm && ctx.mod) a.dpr = `${a.dpr} + ${ctx.mod}`;      // Spiritual Weapon: the spellcasting modifier on the damage
    if (sp.hits) a.targets = sp.hits;
    if (sp.hits && sp.ut && extra.atLevel > sp.L) a.targets += sp.ut * (extra.atLevel - sp.L);     // "Magic Missile (level 3 version)": more darts
  } else if (sp.k === 'save') {
    Object.assign(a, { type: 'atk', dpr: scaled, toHit: ctx.dc, useSaves: true, target: 'enemy with most HP' });
    if (sp.h) a.halfOnSave = true;
    a.ext.saveAbility = sp.sv;
  } else if (sp.k === 'heal') {
    const amt = sp.mod && ctx.mod ? `${sp.d} + ${ctx.mod}` : sp.d;
    Object.assign(a, { type: 'heal', amount: amt, target: sp.tg === 'self' ? 'self' : 'ally with the least HP' });
    if (sp.tmp) a.tempHP = true;
  } else if (sp.k === 'buff') {
    Object.assign(a, { type: 'buff', target: sp.tg === 'self' ? 'self' : 'ally with the highest DPR', buff: Object.assign({}, sp.b) });
  } else if (sp.k === 'debuff') {
    Object.assign(a, { type: 'debuff', saveDC: sp.sv ? ctx.dc : 99, target: 'enemy with highest DPR', buff: Object.assign({}, sp.b) });
    if (sp.sv) a.ext.saveAbility = sp.sv;
  } else if (sp.k === 'summon') {
    // a summon (docs/ai-v2.md "Summons and companions"): the War Table makes its creature; the plain export has no way to say it (wtOnly)
    Object.assign(a, { type: 'buff', target: 'self', buff: { duration: '1 round' } });
    a.ext.summon = Object.assign({ near: sp.r || 30 }, JSON.parse(JSON.stringify(sp.sm)));
    a.ext.wtOnly = true; a.ext.range = 0;
  }
  if (sp.rider) a.riderEffect = { dc: 99, buff: Object.assign({}, sp.rider) };
  if (sp.dt && a.type === 'atk') a.ext.damageType = sp.dt;
  if (a.type === 'atk') a._avg = avgDice(a.dpr) * (a.targets || 1) * (a.useSaves ? (a.halfOnSave ? 0.75 : 0.55) : 0.65);
  if (sp.a) a.ext.area = { shape: sp.a[0], size: sp.a[1] };
  if (sp.selective && a.ext.area) a.ext.area.selective = true;
  if (sp.types) a.ext.targetTypes = sp.types.slice();
  if (sp.e) Object.assign(a.ext, JSON.parse(JSON.stringify(sp.e)));
  if (a.ext.smite && a.ext.smite.rider) a.ext.smite.dc = ctx.dc;          // Phase 12: a smite rider's save, and Heroism's temporary HP
  if (a.ext.heroism === true) a.ext.heroism = Math.max(1, ctx.mod || 0);
  // docs/ai-v2.md "The rest of the spells": the caster's numbers into the flags that need them
  if (a.ext.explode === true) a.ext.explode = Math.max(0, ctx.mod || 0);
  if (a.ext.sanctuary === true) a.ext.sanctuary = ctx.dc;
  if (a.ext.hpGate || a.ext.burst) a.ext.dc = ctx.dc;
  if (a.ext.burst && a.ext.burst.up && extra.atLevel > sp.L) a.ext.burst.dice = [a.ext.burst.dice].concat(Array(extra.atLevel - sp.L).fill(a.ext.burst.up)).join(' + ');
  if (a.ext.remove && a.ext.remove.attack) a.ext.remove.toHit = ctx.atk;     // Plane Shift's touch: a melee spell attack
  if (extra.level !== undefined) {
    a.level = extra.level;
    if (sp.c) a.concentration = true;
    if (sp.u) a.upcast = sp.u;
    if (sp.ut) a.upcastTargets = sp.ut;
  } else {
    a.freq = extra.freq;
    a.condition = conditionFor(a, extra.freq);
  }
  return a;
}

/* the "when would a sensible creature use this" rules from the Forge's guidance */
function conditionFor(a, freq) {
  const limited = freq !== 'at will';
  const rech = freq && freq.reset === 'recharge';
  if (a.actionSlot === 5 || a.actionSlot === 6) return 'default';
  if (a.type === 'heal') return a.target === 'self' ? (a.tempHP ? 'has no THP' : 'is under half HP') : 'ally under half HP';
  if ((a.type === 'buff' || a.type === 'debuff') && a.buff && ['entire encounter', 'repeat the save each round'].includes(a.buff.duration) && a.actionSlot !== 5 && a.actionSlot !== 6) return 'not used yet';
  if (rech) return 'is available';
  if (limited && (a.useSaves || a.type === 'debuff') && (a.targets || 1) > 1) return 'enemy count multiple';
  return 'default';
}

/* ---------- traits ---------- */
function readTrait(entry, h, notes, out) {
  const nm = nameAndUsage(entry.raw), t = entry.text, low = nm.name.toLowerCase();
  if (/^spellcasting|innate spellcasting/i.test(nm.name)) return 'spell';
  if (/magic resistance/i.test(low)) { out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0, vsMagic: true } }); return true; }      // advantage against spells and magical effects only
  if (/pack tactics/i.test(low)) { h.ext.packTactics = true; return true; }
  // "While in sunlight, the kobold has Disadvantage on ability checks and attack rolls" (docs/ai-v2.md "Phase 10": the encounter's Sunlight, Daylight)
  if (/\bin (?:direct )?sunlight\b[^.]{0,80}\bdisadvantage on [^.]{0,40}attack rolls/i.test(t)) { h.ext.sunSens = true; notes.push(`${nm.name}: Disadvantage on attack rolls in sunlight (War Table: the encounter's light set to Sunlight, or Daylight).`); return true; }
  // "ranged attacks he makes within 5 feet of a hostile creature don't have disadvantage" (Crossbow Expert style); loading is not modelled at all
  if (/ranged attacks?[^.]{0,60}within 5 (?:feet|ft)[^.]{0,40}(?:don't|do not|doesn't|does not) (?:have|impose) disadvantage|ranged attacks?[^.]{0,60}(?:aren't|are not) (?:made )?(?:at|with) disadvantage[^.]{0,40}within 5 (?:feet|ft)/i.test(t)) {
    h.ext.closeShot = true;
    notes.push(`${nm.name}: its ranged attacks have no disadvantage within 5 ft of a foe (War Table); ${/loading/i.test(t) ? 'the simulator ignores loading anyway' : 'the rest isn\'t modelled'}.`);
    return true;
  }
  // Abduct: "The bugbear needn't spend extra movement to move a creature it is grappling" (docs/ai-v2.md "Phase 11": dragging costs nothing extra)
  if (/(?:needn't|need not|doesn't need to|does not need to) spend extra movement to (?:move|drag|carry) (?:a|any) creature (?:it|he|she|they) (?:is|are) grappling/i.test(t)) {
    h.ext.dragFree = true;
    notes.push(`${nm.name}: drags a creature it grapples at full speed (War Table).`);
    return true;
  }
  // "ignores the loading property of crossbows": the simulator never models loading, so there is nothing to set
  if (/ignores? the loading (?:property|quality)/i.test(t)) { notes.push(`${nm.name}: ignores the loading property; the simulator never models loading, so every shot is always ready.`); return true; }
  // "When Elia misses with an attack, she can reroll it and must use the new result. She takes 2 (1d4) damage each time she does."
  const pl = t.match(/when [^,.]{0,50}?\bmisses? with an? (?:weapon |ranged |melee )?attack,?\s+(?:she|he|it|they|[A-Z]\w+)\s+(?:can|may) reroll (?:it|the (?:attack )?roll)[^.]*\.\s*(?:She|He|It|They|[A-Z]\w+)\s+takes?\s+\d+\s*\(([\dd+\-\s]+)\)\s*(?:[a-z]+\s+)?damage each time/i);
  if (pl) {
    h.ext.pushLuck = { dice: cleanDice(pl[1]) };
    notes.push(`${nm.name}: rerolls a missed attack roll for ${h.ext.pushLuck.dice} damage to itself, never at or below its highest possible self-damage (War Table, AI v2 only; opponents don't read it). Assumes the coin of First Stake is on it.`);
    return true;
  }
  // "doesn't provoke opportunity attacks from a creature he has hit with a melee attack this turn"
  if (/(?:doesn't|does not|don't|do not|never) provoke opportunity attacks from (?:a|any) creature[^.]{0,60}\bhit(?:s)? (?:it )?with a melee attack this turn/i.test(t) || /(?:doesn't|does not) provoke opportunity attacks from creatures? [^.]{0,40}melee attack[^.]{0,20}this turn/i.test(t)) {
    h.ext.meleeHitNoOA = true;
    notes.push(`${nm.name}: no opportunity attack from a creature it has hit with a melee attack this turn (War Table).`);
    return true;
  }
  // "Once per turn, when X hits a creature with two attacks, the target takes an extra 7 (2d6) bludgeoning damage"
  const ftm = t.match(/once (?:per|each|on each of (?:its|his|her|their)) turn,?\s+when\s+[^,]{0,40}?hits? (?:a|the same) creature with two (?:or more )?attacks?,?[^.]*?(?:takes?|deals?)\s+an extra\s+\d+\s*\(([\dd+\-\s]+)\)\s*([a-z]+)?\s*damage/i);
  if (ftm) {
    h.ext.followThrough = { dice: cleanDice(ftm[1]), type: (ftm[2] || '').toLowerCase() };
    notes.push(`${nm.name}: +${h.ext.followThrough.dice}${h.ext.followThrough.type ? ' ' + h.ext.followThrough.type : ''} on the second hit on one target, once a turn (War Table); v2's damage estimate counts it (the chance two swings of a routine land).`);
    return true;
  }
  if (/nimble escape|cunning action/i.test(low)) { h.ext.bonusDisengage = true; out.push(hideAction(h, 'Hide (' + nm.name + ')')); return true; }
  if (/regeneration/i.test(low) || /regains? \d+ hit points at the start of (?:its|each of its) turn/i.test(t)) {
    const m = t.match(/regains?\s*(\d+)\s*hit points/i);
    if (m) {
      // the clauses the War Table reads (regenTick): when, what damage stops it, what damage it needs to have dealt
      const rg = {}, said = [];
      if (/regains?\s*\d+\s*hit points at the end of/i.test(t)) { rg.at = 'end'; said.push('at the end of its turn'); }
      const st = t.match(/if [^.]{0,40}?\btakes? ((?:[a-z]+)(?:(?:,\s*|,?\s+or\s+)[a-z]+)*) damage,? (?:this trait|the trait|it) (?:doesn't|does not) (?:function|work)/i);
      if (st) { rg.stopBy = st[1].split(/,\s*|,?\s+or\s+/).map(s => s.trim().toLowerCase()).filter(Boolean); said.push('not after ' + rg.stopBy.join(' or ') + ' damage'); }
      const dl = t.match(/if (?:it|he|she|they|[A-Z][\w'-]+) (?:has|have) dealt ([a-z]+) damage (?:this|that) turn/i);
      if (dl) { rg.ifDealt = dl[1].toLowerCase(); said.push('only after dealing ' + rg.ifDealt + ' damage that turn'); }
      out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'heal', amount: m[1], target: 'self', ext: Object.assign({ range: 0 }, Object.keys(rg).length ? { regen: rg } : {}) });
      notes.push(`${nm.name}: regains ${m[1]} HP ${rg.at === 'end' ? '' : 'at the start of its turn'}${said.length ? (rg.at === 'end' ? '' : ', ') + said.join(', ') : ''} (War Table)${/dies only if|doesn't die unless/i.test(t) ? '; that it dies only when it starts a turn at 0 hit points is not modelled' : ''}.`);
      return true;
    }
  }
  if (/surprise attack|ambush/i.test(low) || /creature it (?:surprised|has surprised)|against any creature it surprised/i.test(t)) {
    const dm = damageParts(t);
    out.push({ name: nm.name, actionSlot: -3, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: dm.length ? { duration: 'until next attack made', damage: dm[0].dice } : { duration: '1 round', condition: 'Attacks with Advantage' }, ext: { range: 0, onlyIfEnemiesSurprised: true } });
    return true;
  }
  // death bursts: "When the X dies, it explodes…"
  if (/\bwhen [^.]{0,40}?\b(?:dies|is reduced to 0 hit points|drops to 0 hit points)/i.test(t)) {
    const a = readSaveEffect(entry, nm, notes, h) || null;
    if (a) { a.actionSlot = -1; a.condition = 'default'; out.push(a); return true; }
  }
  // auras: damage to creatures near it at the start/end of turns, with or without a save
  if (/within (\d+) (?:feet|ft)/i.test(t) && /(?:start|end) of (?:each of )?(?:its|their|[\w'’-]+'s?) turns?|starts its turn|ends its turn|starts their turn|ends their turn/i.test(t)) {
    const parts = damageParts(t);
    if (parts.length) {
      const sv = saveInfo(t);
      const r = +t.match(/within (\d+) (?:feet|ft)/i)[1];
      const dc = sv ? sv.dc : (h._dc || 8 + h.pb + Math.max(h.mod('con'), h.mod('cha'), h.mod('wis')));
      out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: r >= 15 ? 3 : r >= 10 ? 2 : 1, type: 'atk', dpr: cleanDice(parts[0].dice), toHit: dc, useSaves: true, target: 'enemy with most HP', ext: { range: r, ...(sv ? { saveAbility: sv.ab } : {}), ...(magicText(t) ? { magicEffect: true } : {}) }, _aura: true });
      if (!sv) notes.push(`${nm.name}: an aura with no save — modelled as a save against DC ${dc} so it doesn't always hit.`);
      return true;
    }
  }
  // a pool other entries spend from: "Superiority Dice (7/Day). … can expend one of these d10s to fuel a maneuver"
  if (nm.freq && typeof nm.freq === 'object' && nm.freq.uses && /\bexpend\b/i.test(t) && !/saving throw|damage/i.test(t.replace(/regains? one/i, ''))) {
    h.ext.resources = h.ext.resources || {};
    const pool = { uses: nm.freq.uses, reset: nm.freq.reset === 'sr' ? 'sr' : 'lr' };
    const re = t.match(/regains? (one|two|\d+)[^.]*?(?:rolls? initiative|initiative)/i);
    if (re && /none|no \w+ (?:left|remaining)/i.test(t)) pool.regainOnInit = num(re[1]) || 1;
    h.ext.resources[nm.name] = pool;
    h._pools = (h._pools || []).concat([nm.name]);
    notes.push(`${nm.name}: a shared pool of ${pool.uses}${pool.regainOnInit ? ` (one back on Initiative when empty)` : ''}; the entries tagged with it spend from it on the War Table.`);
    return true;
  }
  // "If X fails a saving throw, he can reroll it with a +15 bonus"
  const indom = t.match(/fails? a saving throw,?\s*(?:it|he|she|they|[A-Z][\w'-]+)\s+can reroll it(?:[^.]*?(?:with a|adding a?)\s*\+?(\d+)\s*(?:bonus)?)?/i);
  if (indom && !/legendary resistance/i.test(low)) {
    const uses = nm.freq && typeof nm.freq === 'object' ? nm.freq.uses : nm.freq === '1/day' ? 1 : 1;
    h.ext.indomitable = { uses, bonus: indom[1] ? +indom[1] : 0 };
    notes.push(`${nm.name}: rerolls a failed save that matters${indom[1] ? ` with +${indom[1]}` : ''}, ${uses}/day (War Table).`);
    return true;
  }
  // "Advantage on saving throws to avoid or end the Stunned, Paralyzed, or Unconscious condition"
  const sav = t.match(/advantage on saving throws (?:made )?(?:to avoid or end|against(?: being)?|to resist)(?: the)? ([A-Za-z, ]+?)(?: conditions?|\.|$)/i);
  if (sav) {
    const conds = sav[1].split(/,|\bor\b|\band\b/).map(x => x.replace(/knocked/i, '').trim().toLowerCase())
      .map(x => x === 'charmed' ? 'Charmed' : (CONDITION_WORDS.find(([w]) => w === x) || [])[1]).filter((c, i, arr) => c && arr.indexOf(c) === i);   // charmed is its own condition in the engine (ext.charm)
    if (conds.length) {
      h.ext.saveAdvVs = (h.ext.saveAdvVs || []).concat(conds);
      notes.push(`${nm.name}: Advantage on saves against ${conds.join(', ')} (War Table).`);
      return true;
    }
  }
  if (/legendary resistance/i.test(low)) {
    const m = (entry.raw + ' ' + t).match(/(\d+)\s*\/\s*Day/i);
    h.ext.legendaryResistance = m ? +m[1] : 3;
    notes.push(`${nm.name}: on the War Table it turns failed saves against dangerous effects (disabling conditions, or damage that would drop it or cost a big share of its hit points) into successes, ${h.ext.legendaryResistance}/day.`);
    return true;
  }
  // pure flavour: no numbers, dice, saves or rules words
  if (!/\d|\bDC\b|advantage|disadvantage|resist|immun|saving throw|hit points|damage|attack|condition|speed|reaction|bonus action|regain|recharge|bloodied|critical hit/i.test(t)) { notes.push(`"${nm.name}" is flavour text; nothing to model.`); return true; }
  return false;
}
/* ---------- the pattern library (docs/custom-mechanics.md) ----------
   Mechanics recognised by what an entry SAYS, wherever it appears and whatever it is called. Each pattern: an id, the kind of thing it is, where it
   is looked for ('trait' | 'action' | 'bonus' | 'reaction'), a regex on the wording, and apply(m, P), which writes ext data through P and returns the
   note (or false: not this one after all, the next pattern tries). P: P.h the creature, P.nm the entry's name and usage, P.text, P.trait(t) (adds to
   ext.traits), P.pool(name, pool), P.action(a), P.later(fn) (fn(parsedBySection) runs once every action is read: for an entry naming an action
   listed after it). The table runs where the older readers said no, so a pattern can only add what was not read before; one that matched an
   existing test or SRD statblock would change it, which the job that adds it must check. To add one: a new entry here and a test in tests/run.js
   ("Pattern library"). */
const PWHO = "(?:it|he|she|they|[A-Z][\\w'’-]+(?: [A-Z][\\w'’-]+)?)";
const PPOSS = '(?:its|his|her|their)';
const pre = (s, f) => new RegExp(s.replace(/WHO/g, PWHO).replace(/POSS/g, PPOSS), f || 'i');
const ROLL_WORDS = [['attack roll', 'attack'], ['saving throw', 'save'], ['ability check', 'check']];
const FIELD_ROLLS = '(?:an? )?(?:attack rolls?|ability checks?|saving throws?)(?:(?:,|,? or|,? and) (?:an? )?(?:attack rolls?|ability checks?|saving throws?))*';
const TRAIT_PATTERNS = [
  { id: 'reroll-ones', kind: 'reroll', where: ['trait'],
    re: pre('\\bWHO rolls? a 1 on (?:an? |the d20 for an? )?((?:attack roll|ability check|saving throw)(?:(?:,|,? or|,? and) (?:an? )?(?:attack roll|ability check|saving throw))*),? WHO can reroll the die and must use the new roll'),
    apply(m, P) {
      const kinds = ROLL_WORDS.filter(([w]) => m[1].toLowerCase().indexOf(w) >= 0).map(([, k]) => k);
      P.trait({ name: P.nm.name, when: 'roll', if: [{ natural: 1 }, { rollIs: kinds }], do: [{ reroll: 'must' }] });
      return `rerolls a natural 1 on ${kinds.map(k => k === 'attack' ? 'attack rolls' : k === 'save' ? 'saving throws' : 'ability checks').join(', ')} and uses the new roll (War Table; the checks it rolls are initiative, escaping a grapple and climbing).`;
    } },
  { id: 'choose-to-succeed', kind: 'save rescue', where: ['trait'],
    re: pre('\\b(?:if|when) WHO fails? a saving throw,? WHO can choose to succeed instead'),
    apply(m, P) {
      const f = P.nm.freq, uses = f && typeof f === 'object' && f.uses ? f.uses : f === '1/day' ? 1 : 0;
      if (!uses) return false;
      P.h.ext.legendaryResistance = uses; P.h.ext.legResName = P.nm.name;
      return `Legendary Resistance by another name: on the War Table it turns failed saves against dangerous effects into successes, ${uses}/day (the AI weighs it as Legendary Resistance; a creature with it plays on the boss tier unless its Smartness says otherwise).`;
    } },
  { id: 'save-adv-magic', kind: 'save advantage', where: ['trait'],
    re: /\badvantage on saving throws against spells(?: and (?:other )?magical effects)?/i,
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'onSave', if: [{ vs: 'magic' }], do: [{ advantage: true }] });
      const rest = /\bif (?:the|its|his|her|their) [\w ]+ is removed|\bwithout (?:it|the)\b/i.test(P.text) ? '; losing it (no disarm on the War Table) is not modelled' : '';
      return `advantage on saves against spells and other magical effects (spells, innate spells, actions marked magical; War Table)${rest}.`;
    } },
  { id: 'accrue-unused', kind: 'resource', where: ['trait'],
    re: pre("\\bWHO gains? (\\d+|one|an?) ([A-Z][\\w'-]*(?: [A-Z][\\w'-]*)*) at the (end|start) of each of POSS turns(?: for each of the following WHO did not use on that turn: ([^.]+))?\\."),
    apply(m, P) {
      const res = m[2], n = num(m[1]) || 1, when = m[3].toLowerCase() === 'end' ? 'turnEnd' : 'turnStart', list = (m[4] || '').toLowerCase();
      const capM = P.text.match(pre('\\bcan (?:hold|have|store|keep) (?:up to|at most|a maximum of) (\\d+) ' + res.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      const lossM = P.text.match(pre('\\b(?:whenever|each time|when) WHO takes? damage,? WHO loses? (half|all|a third|one|\\d+) (?:of )?(?:POSS )?' + res.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:,? rounded (up|down))?'));
      const cap = capM ? +capM[1] : 10;
      const g = { res, n, cap };
      if (m[4]) {
        if (when !== 'turnEnd') return false;
        const parts = [];
        if (/movement|\bmove\b/.test(list)) parts.push('move');
        if (/bonus action/.test(list)) parts.push('bonus');
        if (/\baction\b/.test(list.replace(/bonus action/g, ''))) parts.push('action');
        if (!parts.length) return false;
        g.perUnused = parts;
      }
      P.pool(res, { uses: cap, start: 0, reset: 'fight' });
      P.trait({ name: P.nm.name, when, do: [{ gain: g }] });
      let lossTxt = '';
      if (lossM) {
        const w = lossM[1].toLowerCase(), frac = w === 'half' ? 0.5 : w === 'all' ? 1 : w === 'a third' ? 1 / 3 : 0, cnt = frac ? 0 : num(w) || 1;
        P.trait({ name: P.nm.name, when: 'onDamaged', do: [{ lose: frac ? { res, frac, round: (lossM[2] || 'up').toLowerCase() } : { res, n: cnt } }] });
        lossTxt = `; loses ${frac ? w + ' of it (rounded ' + (lossM[2] || 'up').toLowerCase() + ')' : cnt} whenever it takes damage (its own turn too)`;
      }
      const burnt = /burnt action counts as used/i.test(P.text) ? ' (a burnt action counts as used)' : '';
      return `a pool of ${res}, 0 at the start of each fight, at most ${cap}${capM ? '' : ' (the statblock gives no cap)'}; +${n} at the ${m[3].toLowerCase()} of each of its turns${g.perUnused ? ' for each of ' + g.perUnused.join(', ') + ' it did not use' + burnt : ''}${lossTxt} (War Table).`;
    } },
  { id: 'weapon-rider-once', kind: 'rider', where: ['trait'],
    re: pre("\\bonce (on each of POSS turns|per turn|each turn),? when WHO hits (?:a creature|a target|an enemy) with (?:an? (melee|ranged|weapon) attack|([A-Z][\\w'’ -]+?)),\\s*the target takes an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)?\\s*damage"),
    apply(m, P) {
      const cond = [];
      if (/each of/i.test(m[1])) cond.push({ ownTurn: true });
      if (m[2] === 'melee') cond.push({ melee: true }); else if (m[2] === 'ranged') cond.push({ ranged: true });
      if (m[3]) cond.unshift({ weapon: m[3].trim() });
      const dice = cleanDice(m[4]), type = (m[5] || '').toLowerCase();
      P.trait({ name: P.nm.name, when: 'onHit', if: cond, once: 'turn', do: [{ extraDamage: type ? { dice, type } : { dice } }] });
      if (m[3]) P.later(acts => { const w = m[3].trim().toLowerCase(); if (!acts.actions.concat(acts['bonus actions']).some(a => a.name.toLowerCase() === w)) P.notes.push(`${P.nm.name}: no action called ${m[3].trim()} was found, so it never fires.`); });
      return `+${dice}${type ? ' ' + type : ''} on a hit with ${m[3] ? m[3].trim() : 'a' + (m[2] === 'ranged' ? ' ranged' : m[2] === 'melee' ? ' melee' : '') + ' attack'}, once ${cond.some(c => c.ownTurn) ? 'on each of its turns' : 'a turn'} (War Table; v2's damage estimate counts it).`;
    } },
  { id: 'aimed-action', kind: 'variable attacks', where: ['action'],
    re: pre("\\bWHO makes? one (?:ranged |melee )?(?:weapon )?attack with ([A-Z][\\w'’ -]+?)[,.]"),
    apply(m, P) {
      const t = P.text, weapon = m[1].trim();
      const still = pre('\\bcan take this action only if WHO (?:has|have|is holding|wields) [^.]*?\\bha(?:s|ve) not moved this turn|\\bonly if WHO ha(?:s|ve)n\'t moved this turn').test(t);
      const pay = t.match(pre("\\bspend any number of POSS ([A-Z][\\w'-]*(?: [A-Z][\\w'-]*)*) to make one additional attack with it for each\\b"));
      const fx = [];
      if (/ignores? half(?: cover)? and three-quarters cover/i.test(t)) fx.push({ ignoreCover: true });
      if (/no disadvantage (?:from|at|for) long range|(?:doesn't|does not) have disadvantage (?:from|at) long range/i.test(t)) fx.push({ noLongRangeDisadvantage: true });
      if (/ignores? the (?:weapon's )?loading (?:property|quality)/i.test(t)) fx.push({ ignoreLoading: true });
      if (!still && !pay && !fx.length) return false;
      P.later(acts => {
        const w = acts.actions.find(a => a.type === 'atk' && !a.useSaves && a.name.toLowerCase() === weapon.toLowerCase());
        if (!w) { P.notes.push(`Action "${P.nm.name}": no attack called ${weapon} was found; left out.`); return; }
        const a = JSON.parse(JSON.stringify(stripPriv(w)));
        Object.assign(a, { name: P.nm.name, freq: P.nm.freq, condition: 'default', _avg: w._avg, _ranged: w._ranged, _melee: w._melee });
        a.ext = Object.assign({}, a.ext, { weapon: w.name, wtOnly: true });
        if (still) a.ext.req = [{ notMoved: true }];
        acts.actions.push(a);
      });
      const doFx = (pay ? [{ extraAttacks: { pay: pay[1] } }] : []).concat(fx);
      if (doFx.length) P.trait(Object.assign({ name: P.nm.name, when: 'beforeAction', if: [{ action: P.nm.name }] }, pay ? { optional: true } : {}, { do: doFx }));
      if (pay && !(P.h.ext.resources && P.h.ext.resources[pay[1]])) P.later(() => { if (!(P.h.ext.resources && P.h.ext.resources[pay[1]])) P.notes.push(`${P.nm.name}: it spends ${pay[1]}, which no trait gives it.`); });
      const bits = [`one attack with ${weapon}`];
      if (still) bits.push('only if it has not moved this turn (a teleport is not a move)');
      if (pay) bits.push(`one more for each ${pay[1]} spent (the AI picks how many)`);
      if (fx.some(x => x.ignoreCover)) bits.push('ignores half and three-quarters cover');
      if (fx.some(x => x.noLongRangeDisadvantage || x.ignoreLoading)) bits.push('long range and loading need nothing (the War Table never shoots at long range and never models loading)');
      return bits.join('; ') + ' (War Table only: the export leaves it out).';
    } },
  { id: 'coin-before-action', kind: 'coin', where: ['action', 'bonus', 'trait'],
    re: pre("\\bwhen WHO takes the ([A-Z][\\w'’ -]+?) action,? WHO can first flip (?:POSS|a|the) coin\\.\\s*On heads,?\\s*([^.]+)\\.\\s*On tails,?\\s*([^.]+)\\."),
    apply(m, P) {
      const act = m[1].trim(), H = m[2].toLowerCase(), Tl = m[3].toLowerCase(), scope = /\bfirst attack\b/.test(H) ? 'first' : 'all';
      const heads = [], tails = [], left = [];
      if (/hits? automatically|automatically hits?/.test(H)) heads.push({ autoHit: scope });
      if (/critical hit/.test(H)) heads.push({ autoCrit: scope });
      if (/ignores? (?:any |all )?resistance/.test(H)) heads.push({ ignoreResistance: scope });
      if (/advantage/.test(H) && !heads.length) heads.push({ advantage: true });
      if (/\bburnt\b|\bis lost\b|\bwasted\b|makes no attacks?/.test(Tl)) tails.push({ burn: true });
      if (/\bloses?\b/.test(Tl)) left.push('what tails takes away');
      if (!heads.length && !tails.length) return false;
      P.trait({ name: P.nm.name, when: 'beforeAction', if: [{ action: act }], optional: true, do: [{ coin: { p: 0.5, heads, tails } }] });
      P.later(acts => { if (!acts.actions.concat(acts['bonus actions']).some(a => a.name.toLowerCase() === act.toLowerCase())) P.notes.push(`${P.nm.name}: no action called ${act} was found, so the coin is never flipped.`); });
      return `before ${act} it may flip a coin (the AI decides): heads, ${heads.map(e => Object.keys(e)[0] + (scope === 'first' ? ' on the first attack' : '')).join(', ') || 'nothing'}; tails, ${tails.length ? 'the action is burnt (no attack, nothing spent on it)' : 'nothing'}${left.length ? '; not modelled: ' + left.join(', ') : ''} (War Table).`;
    } },
  // ---- vocabulary v2 (docs/custom-mechanics.md "Vocabulary v2") ----
  { id: 'zero-hp-phase', kind: 'phase', where: ['trait'],
    re: pre("\\bIf WHO (?:is|are) reduced to 0 hit points,? WHO (?:doesn't|does not|don't|do not) die(?: or fall unconscious)?\\.\\s*Instead,?\\s*([\\s\\S]+)$"),
    apply(m, P) {
      const rest = m[1];
      const n = rest.match(/\bregains? (\d+) hit points/i), all = /\bregains? all (?:of )?(?:its|his|her|their) hit points/i.test(rest), half = /\bregains? (?:hit points equal to )?half (?:of )?(?:its|his|her|their) hit point maximum/i.test(rest);
      if (!n && !all && !half) return false;
      const form = rest.match(pre("\\b(?:transforms? into|takes? on|becomes?) POSS ([A-Z][\\w'’ -]*?) form\\b")), fly = rest.match(/\bgains? a fly(?:ing)? speed of (\d+) (?:feet|ft)/i);
      const use = rest.match(pre("\\buses? POSS ([A-Z][\\w'’ -]*?)(?: (?:ability|action|trait))?(?=[.,;]| and\\b|$)"));
      const flagName = form ? form[1].trim() : P.nm.name, f = P.nm.freq;
      const day = f === '1/day' || (f && typeof f === 'object' && (f.reset === 'sr' || f.reset === 'lr'));
      const fx = [{ heal: n ? { n: +n[1] } : { pct: all ? 100 : 50 } }, { flag: flagName }];
      if (fly) fx.push({ fly: +fly[1] });
      if (use) fx.push({ use: use[1].trim() });
      P.trait({ name: P.nm.name, when: 'afterDamaged', if: [{ hpBelow: 0 }], once: day ? 'day' : 'fight', do: fx });
      if (use) P.later(acts => { const w = use[1].trim().toLowerCase(); if (!Object.keys(acts).some(k => (acts[k] || []).some(a => a && String(a.name || '').toLowerCase() === w))) P.notes.push(`${P.nm.name}: no action called ${use[1].trim()} was found, so it is not used.`); });
      // the phase's own actions: "Core Blast (Molten Form Only)" is usable only once the flag is set (ext.req), War Table only
      const fl = flagName.toLowerCase().replace(/ form$/, ''), only = [];
      for (const k in P.body) (Array.isArray(P.body[k]) ? P.body[k] : []).forEach(e => {
        const tags = e && e.raw ? (e.raw.match(/\(([^)]*)\)/g) || []).map(t => t.slice(1, -1).trim().toLowerCase()) : [];
        if (tags.some(t => t === fl + ' form only' || t === fl + ' only')) only.push(nameAndUsage(e.raw).name.toLowerCase());
      });
      if (only.length) P.later(acts => Object.keys(acts).forEach(k => (acts[k] || []).forEach(a => {
        if (a && only.indexOf(String(a.name || '').toLowerCase()) >= 0) { a.ext = Object.assign({}, a.ext, { req: [{ flag: flagName }], wtOnly: true }); }
      })));
      const lasts = /\blasts? for\b|\bat the end of which\b/i.test(rest) ? '; the form lasts past the fight, so it is not timed' : '';
      return `the first time it drops to 0 hit points ${day ? 'today' : 'in a fight'} it stays up with ${n ? n[1] : all ? 'all its' : 'half its'} hit points${fly ? ', gains a flying speed of ' + fly[1] + ' ft' : ''}${use ? ' and uses ' + use[1].trim() + ' at once' : ''}; flag "${flagName}" is set for actions that need it${only.length ? ' (' + only.length + ' action' + (only.length > 1 ? 's' : '') + ' only in that form)' : ''}${lasts} (War Table; the AI does not plan for it).`;
    } },
  { id: 'aura-rolls', kind: 'aura', where: ['trait'],
    re: pre("\\b(?:while (?:with)?in an? (\\d+)-(?:foot|ft\\.?) emanation originating from WHO,\\s*)?WHO and (?:its|his|her|their) allies(?: within (\\d+) (?:feet|ft\\.?) of (?:it|him|her|them))? (?:have|has|gains?) (advantage|disadvantage|a \\+(\\d+) bonus) (?:on|to) (attack rolls|saving throws)(?: and (attack rolls|saving throws))?"),
    apply(m, P) {
      const ft = +(m[1] || m[2]) || 0;
      if (!ft) return false;
      const fx = /^advantage$/i.test(m[3]) ? { advantage: true } : /^disadvantage$/i.test(m[3]) ? { disadvantage: true } : { bonus: +m[4] };
      const cond = [{ within: ft }, { ally: true }];
      if (/\bincapacitated\b/i.test(P.text)) cond.push({ canAct: true });      // "provided the hobgoblin doesn't have the Incapacitated condition"
      const rolls = [m[5], m[6]].filter(Boolean).map(x => /attack/i.test(x) ? 'nearAttack' : 'nearSave');
      rolls.forEach(when => P.trait({ name: P.nm.name, when, if: cond, do: [fx] }));
      return `an aura: it and its allies within ${ft} ft have ${fx.advantage ? 'advantage' : fx.disadvantage ? 'disadvantage' : '+' + fx.bonus} on ${rolls.map(w => w === 'nearAttack' ? 'attack rolls' : 'saving throws').join(' and ')}${cond.some(c => c.canAct) ? ' while it is not incapacitated' : ''} (War Table; the AI does not plan for it).`;
    } },
  { id: 'retaliate', kind: 'retaliation', where: ['trait'],
    re: pre("\\b(?:a creature that touches WHO or hits (?:it|him|her|them) with a (melee) attack while within (\\d+) (?:feet|ft\\.?) of (?:it|him|her|them)|(?:whenever|each time|when) a creature (?:within (\\d+) (?:feet|ft\\.?) of WHO )?hits WHO with an? (?:(melee|ranged) )?(?:weapon )?attack),? (?:(?:the attacker|that creature|the creature|it) )?takes (\\d+) \\(([\\dd+\\-\\s]+)\\) ([a-z]+) damage"),
    apply(m, P) {
      const ft = +(m[2] || m[3]) || 0, kind = (m[1] || m[4] || '').toLowerCase(), dice = cleanDice(m[6]), type = m[7].toLowerCase();
      const cond = [{ attack: true }];
      if (kind === 'melee') cond.push({ melee: true }); else if (kind === 'ranged') cond.push({ ranged: true });
      if (ft) cond.push({ within: ft });
      P.trait({ name: P.nm.name, when: 'onDamaged', if: cond, do: [{ damage: { dice, type } }] });
      return `retaliation: a creature that hits it with ${kind ? 'a ' + kind : 'an'} attack${ft ? ' within ' + ft + ' ft' : ''} takes ${dice} ${type} (War Table, on a hit that deals damage${/touches/i.test(m[0]) ? '; touching it is not modelled' : ''}; the AI does not plan for it).`;
    } },
  { id: 'guard', kind: 'interpose', where: ['trait', 'reaction'],
    re: pre("\\b(?:when|whenever|if) (?:an ally|a friendly creature|another creature|a creature) (?:that )?(?:WHO can see )?within (\\d+) (?:feet|ft\\.?) of WHO is hit by an attack(?: roll)?,? WHO can (?:use (?:its|his|her|their) reaction to )?(?:take|takes|suffer) (half of )?(?:the|that attack's|that) (?:damage|hit)(?: instead)?"),
    apply(m, P) {
      const t = { name: P.nm.name, when: 'allyDamaged', if: [{ within: +m[1] }, { attack: true }], do: [{ redirect: m[2] ? 'half' : 'all' }] };
      const react = P.where === 'reaction' || /\breaction\b/i.test(P.text);
      if (react) t.reaction = true;
      P.trait(t);
      return `interposes: when an ally within ${m[1]} ft is hit, it takes ${m[2] ? 'half of ' : ''}the damage instead${react ? ' (its reaction)' : ''} (War Table; the AI does not plan for it).`;
    } },
  { id: 'enters-reach', kind: 'movement trigger', where: ['trait'],
    re: pre("\\b(?:when|whenever|each time|if) (?:a|an|any) ((?:hostile |enemy )?creature|enemy)(?: WHO can see)? (?:moves? (?:to|into) a space|enters a space|moves|enters) within (\\d+) (?:feet|ft\\.?) of WHO(?: for the first time (?:on|in) a turn)?,? (?:it|that creature|the creature|the target)(?: must (?:make|succeed on) a DC (\\d+) (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw(?:,| or))?(?: (?:it )?(?:takes?|taking) (\\d+) \\(([\\dd+\\-\\s]+)\\) ([a-z]+) damage)?(,? (?:and )?(?:its speed (?:becomes|is reduced to) 0))?"),
    apply(m, P) {
      if (!m[6] && !m[8]) return false;
      const cond = [{ within: +m[2] }], save = m[3] ? { ability: m[4].slice(0, 3).toLowerCase(), dc: +m[3] } : null, fx = [];
      if (/hostile|enemy/i.test(m[1])) cond.push({ foe: true });
      const firstTime = /for the first time (?:on|in) a turn/i.test(m[0]);      // once a turn (whose turn it is: the mover's, as it walks on its own turn)
      if (m[6]) fx.push({ damage: Object.assign({ dice: cleanDice(m[6]), type: m[7].toLowerCase() }, save ? { save: Object.assign({ half: /half as much/i.test(P.text) }, save) } : {}) });
      if (m[8]) fx.push({ stop: save ? { save } : true });
      const t = Object.assign({ name: P.nm.name, when: 'foeEnters', if: cond }, firstTime ? { once: 'turn' } : {}, { do: fx });
      P.trait(t);
      return `a foe that comes within ${m[2]} ft of it${fx.some(e => e.damage) ? ' takes ' + fx[0].damage.dice + ' ' + fx[0].damage.type : ''}${fx.some(e => e.stop) ? (fx.length > 1 ? ' and' : '') + ' stops there (speed 0 until the end of its turn)' : ''}${save ? ' on a failed DC ' + save.dc + ' ' + m[4] + ' save' + (fx.length > 1 ? ' (one save each on the War Table)' : '') : ''} (War Table; the AI does not plan for it).`;
    } },
  { id: 'absorb', kind: 'absorption', where: ['trait'],
    re: pre("\\b(?:whenever|when|if) WHO (?:is subjected to|takes|would take) ([a-z]+(?:(?:,|,? or|,? and) [a-z]+)*) damage,? (?:WHO )?(?:takes no damage and )?(?:instead )?regains? (?:a number of )?hit points equal to (half )?(?:the|that) (?:[a-z]+ )?damage"),
    apply(m, P) {
      if (m[2]) return false;                                  // half of it: no word for a share yet
      const types = m[1].toLowerCase().split(/,? or |,? and |, /).map(x => x.trim()).filter(Boolean);
      P.trait({ name: P.nm.name, when: 'beforeDamaged', if: [{ dmgType: types }], do: [{ absorb: true }] });
      return `${types.join(' and ')} damage heals it instead of hurting it (War Table; the AI does not plan for it).`;
    } },
  { id: 'recharge-on', kind: 'recharge', where: ['trait'],
    re: pre("\\b(?:when|whenever|the first time|if) WHO (?:(?:is|becomes|first becomes) (?:first )?bloodied(?: for the first time)?|is (?:first )?reduced to half (?:POSS )?hit points or fewer(?: for the first time)?|(scores|rolls) a critical hit),? (?:POSS|WHO['’]s) ([A-Z][\\w'’ -]*?) (?:recharges|is recharged|regains? (?:a|one) use)"),
    apply(m, P) {
      const act = m[2].trim(), crit = !!m[1];
      P.trait(crit ? { name: P.nm.name, when: 'onHit', if: [{ crit: true }], do: [{ recharge: act }] }
                   : { name: P.nm.name, when: 'afterDamaged', if: [{ hpBelow: 50 }], once: 'fight', do: [{ recharge: act }] });
      P.later(acts => { const w = act.toLowerCase(); if (!Object.keys(acts).some(k => (acts[k] || []).some(a => a && String(a.name || '').toLowerCase() === w))) P.notes.push(`${P.nm.name}: no action called ${act} was found, so nothing recharges.`); });
      return `${act} recharges ${crit ? 'when it scores a critical hit' : 'the first time it is bloodied in a fight'} (War Table; the AI does not plan for it).`;
    } },
  { id: 'alone-advantage', kind: 'distance', where: ['trait'],
    re: pre("\\b(?:while|if|as long as) (no|an?|at least one) (?:ally|allies|other creature friendly to WHO|friendly creature)(?: of (?:its|his|her|their|WHO's))? (?:is|are) within (\\d+) (?:feet|ft\\.?) of (?:it|him|her|them|WHO),? WHO ha(?:s|ve) advantage on (attack rolls|saving throws)(?: and (attack rolls|saving throws))?"),
    apply(m, P) {
      const cond = [/^no$/i.test(m[1]) ? { noAllyWithin: +m[2] } : { allyWithin: +m[2] }];
      const rolls = [m[3], m[4]].filter(Boolean).map(x => /attack/i.test(x) ? 'beforeAction' : 'onSave');
      rolls.forEach(when => P.trait({ name: P.nm.name, when, if: cond, do: [{ advantage: true }] }));
      return `advantage on ${rolls.map(w => w === 'beforeAction' ? 'attack rolls' : 'saving throws').join(' and ')} while ${cond[0].noAllyWithin !== undefined ? 'no ally is' : 'an ally is'} within ${m[2]} ft of it (War Table; the AI does not plan for it).`;
    } },
  // the light where it stands (docs/ai-v2.md "Phase 10"): "While in dim light or darkness, X has Advantage on attack rolls (and saving throws)"
  { id: 'light-advantage', kind: 'light', where: ['trait'],
    re: pre("\\b(?:while|when) (?:WHO is )?in (dim light or darkness|darkness|dim light|bright light|sunlight),? WHO ha(?:s|ve) advantage on (attack rolls|saving throws)(?: and (attack rolls|saving throws))?"),
    apply(m, P) {
      const w = m[1].toLowerCase(), cond = [w === 'dim light or darkness' ? { inLight: 'dim', orDarker: true } : { inLight: { darkness: 'dark', 'dim light': 'dim', 'bright light': 'bright', sunlight: 'sun' }[w] }];
      const rolls = [m[2], m[3]].filter(Boolean).map(x => /attack/i.test(x) ? 'beforeAction' : 'onSave');
      rolls.forEach(when => P.trait({ name: P.nm.name, when, if: cond, do: [{ advantage: true }] }));
      return `advantage on ${rolls.map(x => x === 'beforeAction' ? 'attack rolls' : 'saving throws').join(' and ')} while in ${w} (War Table: the encounter's light; the AI does not plan for it).`;
    } },
  // a teleport as a bonus action, an action or a legendary action (docs/ai-v2.md "Boss kit self-care"), with what it does to the space it left
  { id: 'bonus-teleport', kind: 'movement', where: ['bonus', 'action', 'legendary'],
    re: pre("^(?:the [\\w'’-]+|WHO) (?:magically )?teleports?,?(?: along with [^.]*?,)? up to (\\d+) (?:feet|ft\\.?) to an unoccupied space (?:WHO|it|he|she|they) can see" +
      "(?:,? and each (?:other )?creature within (\\d+) (?:feet|ft\\.?) of the space (?:WHO|it|he|she|they) left takes \\d+ \\(([\\dd+\\-\\s]+)\\) ([a-z]+) damage)?\\.?$"),
    apply(m, P) {
      if (P.nm.freq === 'at will' && P.where === 'bonus') return false;      // an at-will bonus hop stays "movement only", as before
      const leave = m[3] ? { radius: +m[2], dice: cleanDice(m[3]), type: m[4].toLowerCase() } : null;
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
                 ext: Object.assign({ range: 0, teleport: +m[1], wtOnly: true }, leave ? { leave } : {}), _cost: P.nm.cost });
      const what = P.where === 'bonus' ? 'a bonus-action' : P.where === 'legendary' ? 'a legendary' : 'an action-slot';
      return `${what} teleport of ${m[1]} ft${leave ? `; each creature within ${leave.radius} ft of the space it left takes ${leave.dice} ${leave.type}` : ''} (the AI uses it to get clear${P.where === 'bonus' ? ' or to reposition' : ''}; War Table only).`;
    } },
  // ---- d20 fields, hops (docs/custom-mechanics.md D) ----
  { id: 'bonus-hop', kind: 'movement', where: ['bonus', 'legendary'],
    re: pre("^WHO (?:can )?(?:jumps?|leaps?|hops?|bounds?|springs?) up to (\\d+) (?:feet|ft\\.?)(?:[^.]*?)\\bwithout provoking opportunity attacks\\.?$"),
    apply(m, P) {
      if (P.nm.freq === 'at will' && P.where === 'bonus') return false;      // at will, as a bonus action: movement only, as an at-will teleport is
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, teleport: +m[1], jump: true, wtOnly: true }, _cost: P.nm.cost });
      return `a ${P.where === 'legendary' ? 'legendary' : 'bonus'}-action jump of up to ${m[1]} ft that provokes no opportunity attacks (Misty Step's shape: the AI uses it to get clear or to reposition; a landing it can see; height is not modelled; War Table only).`;
    } },
  { id: 'roll-field', kind: 'd20 field', where: ['trait', 'action', 'bonus', 'legendary', 'lair'],
    re: pre("\\b(?:whenever|when|if) a creature (?:(?:in|within) (?:the|that|this) (?:sphere|area|emanation|aura|field|cube|cylinder|radius)|within \\d+ (?:feet|ft\\.?) of WHO)(?:,? (?:WHO|[A-Z][\\w'’-]+) included,?)?,? rolls? (?:an? )?(\\d+)((?:,? or (?:an? )?\\d+)*) on the d20 for (" + FIELD_ROLLS + "),? (?:the roll|that roll|it|the die) counts as (?:an? )?(\\d+)"),
    apply(m, P) {
      const area = areaInfo(P.text, P.h.name.split(/[\s,]+/)[0]), wm = P.text.match(/\bwithin (\d+) (?:feet|ft)/i);
      const radius = area ? area.size : wm ? +wm[1] : 0;
      if (!radius) return false;
      return fieldAction(P, [m[1]].concat((m[2] || '').match(/\d+/g) || []), m[3], +m[4], { radius });
    } },
  { id: 'roll-field-all', kind: 'd20 field', where: ['trait', 'action', 'bonus', 'legendary', 'lair'],
    re: pre("\\ba natural (\\d+)((?:,? or (?:an? )?\\d+)*) on (?:an? |any )?(" + FIELD_ROLLS + ") made by (?:any|each|every|a) creature( other than WHO)?,? counts as (?:an? )?(\\d+)"),
    apply(m, P) { return fieldAction(P, [m[1]].concat((m[2] || '').match(/\d+/g) || []), m[3], +m[5], { all: true, except: !!m[4] }); } },
];
const PATTERN_SLOT = { trait: 5, action: 0, bonus: 1, reaction: 4, legendary: 2, lair: 3 };
/* a d20 field action from a pattern (docs/custom-mechanics.md D1): naturals → to, on the rolls named; where: { radius } or { all, except } */
function fieldAction(P, naturals, rolls, to, where) {
  const kinds = ROLL_WORDS.filter(([w]) => rolls.toLowerCase().indexOf(w) >= 0).map(([, k]) => k);
  const map = {};
  naturals.forEach(n => { if (+n >= 1 && +n <= 20) map[+n] = to; });
  if (!kinds.length || !Object.keys(map).length) return false;
  const t = P.text, nm = P.nm;
  const lasts = /\buntil initiative count 20\b/i.test(t) ? 'lair' : nm.conc || /\bconcentration\b/i.test(t) ? 'conc' : P.where === 'trait' ? 'fight'
    : (() => { const d = t.match(/\bfor (\d+|one|ten) (minutes?|rounds?)\b/i) || (nm.hold ? [0, String(nm.hold), 'rounds'] : null); return d ? Math.min(100, (/^\d/.test(d[1]) ? +d[1] : d[1].toLowerCase() === 'ten' ? 10 : 1) * (/^m/i.test(d[2]) ? 10 : 1)) : P.where === 'lair' ? 'lair' : 1; })();
  const F = Object.assign({ map, kinds }, where.all ? { all: true } : { radius: where.radius }, where.except ? { except: 'self' } : {}, { lasts });
  const ext = { range: 0, rollField: F, wtOnly: true };
  if (lasts === 'conc') { ext.conc = true; ext.hold = nm.hold || 10; }
  // 'is available': it can go up again once it has ended (a lost concentration), not once a fight
  P.action({ name: nm.name, actionSlot: PATTERN_SLOT[P.where], freq: nm.freq, condition: P.where === 'trait' ? 'default' : 'is available', targets: 1, type: 'buff', target: 'self',
    buff: { duration: lasts === 'fight' || lasts === 'conc' || lasts > 1 ? 'entire encounter' : '1 round' }, ext, _cost: nm.cost });
  const say = { attack: 'attack rolls', save: 'saving throws', check: 'ability checks' };
  return `a d20 field: natural ${Object.keys(map).join(' and ')} on ${kinds.map(k => say[k]).join(', ')} count as ${to} for ${where.all ? 'every creature' + (where.except ? ' but itself' : '') : 'every creature within ' + where.radius + ' ft of it, itself included'}` +
    `, ${lasts === 'lair' ? 'until the next lair turn' : lasts === 'conc' ? 'while it concentrates (up to ' + ext.hold + ' rounds)' : lasts === 'fight' ? 'all fight' : lasts + ' round' + (lasts > 1 ? 's' : '')} (War Table; a 20 that counts as 10 is no critical hit, a 1 that counts as 10 no automatic miss).`;
}
function patternKit(h, nm, text, notes, out, later, where, body) {
  return { h, nm, text, notes, where, body: body || {},
    trait(t) { h.ext.traits = h.ext.traits || []; h.ext.traitsV = 1; h.ext.traits.push(t); },
    pool(name, p) { h.ext.resources = h.ext.resources || {}; if (!h.ext.resources[name]) h.ext.resources[name] = p; },
    action(a) { out.push(a); },
    later(fn) { later.push(fn); } };
}
/* the first pattern that recognises this entry writes it; returns its id, or null */
function runPatterns(where, entry, h, notes, out, later) {
  const nm = nameAndUsage(entry.raw), t = entry.text;
  for (const p of TRAIT_PATTERNS) {
    if (p.where.indexOf(where) < 0) continue;
    const m = t.match(p.re);
    if (!m) continue;
    const note = p.apply(m, patternKit(h, nm, t, notes, out, later, where, entry._body));
    if (note === false) continue;
    if (note) notes.push(`${nm.name}: ${note}`);
    return p.id;
  }
  return null;
}
/* a trait nothing reads: what kind of thing it looks like, and a stub to start from in Custom mechanics (an empty string: no guess) */
const TRAIT_HINTS = [
  { kind: 'resource', re: /\bcan (?:hold|have|store) up to \d+ ([A-Z][\w'-]+)|\b(?:gains?|regains?) (?:\d+|one|an?) ([A-Z][\w'-]+)\b/,
    stub: m => /^(?:Hit|Temporary|Heads?)$/.test(m[1] || m[2]) ? undefined : ({ when: 'turnEnd', do: [{ gain: { res: m[1] || m[2], n: 1 } }] }) },     // hit points are not a pool
  { kind: 'reroll', re: /\breroll/i, stub: () => ({ when: 'roll', if: [{ natural: 1 }], do: [{ reroll: 'must' }] }) },
  { kind: 'rider', re: /\bextra \d+ \(([\dd+\-\s]+)\)\s*([a-z]+)?\s*damage/i, stub: m => ({ when: 'onHit', once: 'turn', do: [{ extraDamage: m[2] ? { dice: cleanDice(m[1]), type: m[2].toLowerCase() } : { dice: cleanDice(m[1]) } }] }) },
  { kind: 'save advantage', re: /\badvantage on (?:\w+ )?saving throws/i, stub: () => ({ when: 'onSave', do: [{ advantage: true }] }) },
  { kind: 'reaction', re: /\bwhen (?:it|he|she|they|[A-Z][\w'-]+) is (?:hit|targeted|attacked)\b/i, stub: null },
  // vocabulary v2: marks / stacks on a target, and auras, have words now
  { kind: 'mark', re: /\b(?:stacks?|marks?) (?:of|on)\b|\bmarked\b/i, stub: () => ({ when: 'onHit', do: [{ mark: { name: 'Mark', n: 1, cap: 3 } }] }) },
  { kind: 'aura', re: /\bwithin (\d+) (?:feet|ft)\b/i, stub: m => ({ when: 'nearTurnStart', if: [{ within: +m[1] }, { foe: true }], do: [{ damage: { dice: '1d6' } }] }) },
  { kind: 'defence', re: /\bresistan|\bArmor Class\b|\bAC\b/, stub: null },
  { kind: 'movement', re: /\bteleports?\b|\bmoves? up to\b/i, stub: null },
];
function traitHint(text) {
  for (const k of TRAIT_HINTS) {
    const m = text.match(k.re);
    if (!m) continue;
    const s = k.stub ? k.stub(m) : null;
    if (s === undefined) continue;                      // matched the words but not the thing (hit points): the next kind may fit
    const an = /^[aeiou]/.test(k.kind) ? 'an' : 'a';
    return s ? ` It looks like ${an} ${k.kind}; a stub to edit under Custom mechanics: ${JSON.stringify(s)}` : ` It looks like ${an} ${k.kind}; the custom-mechanics vocabulary has no word for it yet.`;
  }
  return '';
}
function poolOf(h, nm) {
  if (!h._pools || !nm.tags) return null;
  for (const tag of nm.tags) {
    const tw = tag.toLowerCase().replace(/^(?:costs?|uses?|spends?)\s+(?:\d+|one|an?)\s+/, '').split(/\s+/)[0];
    const hit = h._pools.find(p => p.toLowerCase().split(/\s+/)[0] === tw);
    if (hit) return hit;
  }
  return null;
}
function hideAction(h, name) {
  const chance = Math.max(0.05, Math.min(1, (21 + h.stealth - 15) / 20));
  return { name: name || 'Hide', actionSlot: 1, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { range: 0, successChance: round1(chance) } };
}

/* ---------- Multiattack: which attacks, how many of each ---------- */
function readMultiattack(entry, attacks, notes, others, spells) {
  // "uses Engram Siphon twice": counts written after the name read as "two Engram Siphon" (docs/custom-mechanics.md D4)
  const TIMES = { once: 'one', twice: 'two', thrice: 'three', 'three times': 'three', 'four times': 'four' };
  const t = entry.text.replace(/\.$/, '').split(/\.\s+/).filter(x => !/in place of|instead of|can replace|can use its [\w ]+ (?:in place|instead)/i.test(x)).join('. ')
    .replace(/\b((?:[A-Z][\w'’-]*\s+)*[A-Z][\w'’-]*)\s+(once|twice|thrice|three times|four times)\b/g, (m, nm, k) => TIMES[k.toLowerCase()] + ' ' + nm);
  const swaps = /in place of|instead of|can replace/i.test(entry.text);
  const byName = attacks.filter(a => a.type === 'atk' && !a.useSaves);
  const named = attacks.filter(a => a.type === 'atk');       // a routine can name a save-for-damage action too ("uses Engram Siphon twice")
  const find = phrase => {
    const p = phrase.toLowerCase().replace(/\battacks?\b|\bwith\b|\bits\b|\bthe\b|\bmelee\b|\branged\b|\busing\b|\bweapon\b/g, ' ').replace(/\s+/g, ' ').trim();
    let best = null;
    for (const a of named) {
      const n = a.name.toLowerCase();
      const sing = n.replace(/s$/, '');
      if (p.includes(n) || p.includes(sing) || (sing.length > 3 && p.split(' ').some(w => w.replace(/s$/, '') === sing))) { if (!best || n.length > best.name.length) best = a; }
    }
    return best;
  };
  // options: "…or…" between whole routines; take the first as the main one
  // "One of them can be a burst": the routine again with one swing swapped for that attack (added to the alternatives below)
  const swapM = t.match(/(?:\.\s*|^)(?:one|a single one) of (?:them|these|the attacks) (?:can|may) be (?:an? |the )?([A-Za-z' -]+?)\s*(?:attack)?\s*$/i);
  const tt = swapM ? t.slice(0, swapM.index) : t;
  const routines = tt.split(/\.\s+Or\b|;\s*or\b|,? or (?=(?:it |the \w+ )?(?:makes|uses))|\bOr the \w+ makes\b|\s+or\s+(?=(?:one|two|three|four|five|six|\d+)\s)/i);
  const parseRoutine = rt => {
    let combo = [];
    const total = rt.match(/makes?\s+(\w+)\s+(?:melee |ranged |weapon )*attacks?/i);
    // "one with its bite and two with its claws" / "two Rend attacks" / "two attacks with its longsword"
    const re = /\b(one|two|three|four|five|six|\d+)\s+(?:of\s+)?([A-Za-z' -]+?)(?=,|\band\b|\bor\b|$|\.|:|;)/gi;
    let m, missed = false;
    const body = rt.replace(/^.*?:/, m0 => (/makes/i.test(m0) ? ' ' : m0));
    while ((m = re.exec(body))) {
      const n = num(m[1]), a = find(m[2]);
      if (a && n > 0) combo.push({ a, n });
      else if (n > 0 && /^[A-Z]/.test(m[2].trim())) missed = true;      // it names something that is not an attack here (Replay)
    }
    // a save-for-damage action mixed with attack rolls has no one routine: the attacks, as before
    if (combo.some(c => c.a.useSaves) && combo.some(c => !c.a.useSaves)) combo = combo.filter(c => !c.a.useSaves);
    if (missed) combo.missed = true;
    // "makes two attacks, using Blowpipe or Molten Gather in any combination": each named option, n times (the best is picked below)
    const usingM = !combo.length && total && rt.match(/(?:\busing|\bin any (?:combination|order) of)\s+(?:its\s+)?(.+?)(?:\s+in any (?:combination|order)|\.|$)/i);
    let choice = false;
    if (usingM) {
      const picks = usingM[1].split(/,|\bor\b|\band\b/).map(x => find(x.replace(/^\s*(?:its|a|an|the)\s+/i, '').trim())).filter((a, i, arr) => a && arr.indexOf(a) === i);
      if (picks.length) { picks.forEach(a => combo.push({ a, n: num(total[1]) })); choice = picks.length > 1; }
    }
    if (!combo.length && total) {
      // "makes two melee attacks" / "makes two attacks" with nothing named: its best melee weapon
      const n = num(total[1]);
      const ranged = /ranged attacks?/i.test(rt) && !/melee/i.test(rt);
      const pick = byName.filter(a => ranged ? a._ranged : a._melee).sort((p, q) => q._avg - p._avg)[0] || byName[0];
      if (pick && n > 0) combo.push({ a: pick, n });
    }
    // "using Mace or Radiant Flame in any combination": the best of those, n times
    if (combo.length > 1 && (choice || /any combination|in any order/i.test(rt))) {
      const n = num(total ? total[1] : combo.length) || combo.length;
      const best = combo.slice().sort((p, q) => q.a._avg - p.a._avg)[0];
      const out = [{ a: best.a, n }];
      // the others as War Table alternatives: n ranged shots when the best is melee, and so on
      out.others = combo.filter(c => c.a !== best.a && (c.a._melee !== best.a._melee || c.a.ext.onHit || (c.a._melee && (c.a.ext.range || 5) > (best.a.ext.range || 5)))).map(c => { const r = [{ a: c.a, n }]; r.ranged = !c.a._melee; return r; });
      return out;
    }
    return combo;
  };
  // "makes as many Bite attacks as it has heads" (the hydra): its starting number of heads
  const heads = t.match(/as many ([A-Za-z' -]+?) attacks as it has heads/i);
  if (heads && entry._heads) routines[0] = `makes ${entry._heads} ${heads[1]} attacks`;
  const main = parseRoutine(routines[0]);
  // an alternative that names something it can't do here (Replay) is not one
  const alts = routines.slice(1).map(rt => { const c = parseRoutine(rt); c.ranged = /ranged|throw|shoot|range/i.test(rt) && !/melee/i.test(rt); return c; }).filter(c => c.length && !c.missed);
  main.ranged = /ranged attacks?/i.test(routines[0]) && !/melee/i.test(routines[0]);
  if (main.others) alts.push(...main.others);
  if (swapM && main.length) {
    const sw = find(swapM[1]), lead = main.slice().sort((p, q) => q.n - p.n)[0];
    if (sw && lead.a !== sw) {
      const alt = main.map(c => c === lead ? { a: c.a, n: c.n - 1 } : c).filter(c => c.n > 0).concat([{ a: sw, n: 1 }]);
      alt.ranged = main.ranged; alt.seq = true;        // unlike swings: each keeps its own damage (ext.seq)
      alts.push(alt);
    } else notes.push(`Multiattack: "one of them can be ${swapM[1]}" wasn't matched to an attack; not modelled.`);
  }
  // "It can replace one attack with a use of Life Drain" / "…the Claw attack with a use of Fire Breath if available" / "…with a use of Spellcasting to cast Scorching Ray" /
  // "It can use its Life Drain in place of one longsword attack": the routine again with one swing played by that action (docs/ai-v2.md "Phase 8", 5)
  const rp1 = entry.text.match(/\b(?:can|may) replace (?:one|the)\s+([A-Za-z' -]*?)\s*attack with (?:a use of |one use of |its |a |an )?([A-Za-z' -]+?)(?:\s+to cast ([A-Za-z' -]+?))?(?:\s*\([^)]*\))?(?:\s+if available)?\s*(?:\.|$)/i);
  const rp2 = !rp1 && entry.text.match(/\b(?:can|may) use (?:its )?([A-Za-z' -]+?) in place of (?:one|the)\s+([A-Za-z' -]*?)\s*attack/i);
  const rep = rp1 ? { from: rp1[1], what: rp1[2], spell: rp1[3] } : rp2 ? { from: rp2[2], what: rp2[1] } : null;
  let swapped = false;
  if (rep && main.length) {
    const spellFind = nm => (spells || []).find(s => s.type === 'atk' && s.name.toLowerCase().indexOf(String(nm).toLowerCase().trim()) === 0);
    const y = rep.spell ? spellFind(rep.spell) : find(rep.what), lead = main.slice().sort((p, q) => q.n - p.n)[0];
    const fa = rep.from && rep.from.trim() && !/^(?:one|an?)$/i.test(rep.from.trim()) ? find(rep.from) : null, from = (fa && main.find(c => c.a === fa)) || lead;
    if (y && y !== from.a && !y.ext.swallow) {
      const alt = main.map(c => c === from ? { a: c.a, n: c.n - 1 } : c).filter(c => c.n > 0).concat([{ a: y, n: 1, act: true, from: from.a }]);
      alt.ranged = main.ranged;
      alts.push(alt);
      swapped = true;
    }
  }
  const pre = [];
  // "…and uses Frightful Presence": a fear effect fires before the fight; a damaging one ("and uses Bite") stays its own option
  for (const o of others) if (o.type !== 'atk' && new RegExp('\\buses?\\s+(?:its\\s+)?' + o.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(t)) pre.push(o);
  if (!main.length) { notes.push('Multiattack: couldn\'t tell which attacks it makes; kept the individual attacks instead.'); return null; }
  return { main, alts, pre, replace: swaps && !swapped };
}
/* combo: [{ a, n }]; an entry with `act` is the one swing the routine swaps for another action ("It can replace one attack with a use of Life Drain": a = that action,
   `from` the attack it replaces): it counts in the swings and the average, not in reach, riders or damage types, and the swing is played by that action when it is usable (ext.seq act) */
function comboAction(name, comboAll) {
  const forceRanged = !!comboAll.ranged, acts = comboAll.filter(c => c.act);
  const combo = acts.length ? Object.assign(comboAll.filter(c => !c.act), { seq: comboAll.seq }) : comboAll;
  const n = comboAll.reduce((s, c) => s + c.n, 0), nReal = combo.reduce((s, c) => s + c.n, 0);
  const same = !acts.length && combo.every(c => c.a.dpr === combo[0].a.dpr && c.a.toHit === combo[0].a.toHit);
  const a = { name, actionSlot: 0, freq: 'at will', condition: 'default', targets: n, type: 'atk', target: 'enemy with most HP', ext: {} };
  // what a swapped swing is worth in the average: that action's expected damage (one creature, so a breath's share), as damage dice at the usual hit rate
  const eq = c => c.act ? (c.a.ext && c.a.ext.area ? c.a._avg / Math.max(1, c.a.targets || 1) : c.a._avg) / 0.65 : avgDice(c.a.dpr);
  if (same) { a.dpr = combo[0].a.dpr; a.toHit = combo[0].a.toHit; }
  else {
    a.dpr = round1(comboAll.reduce((s, c) => s + c.n * eq(c), 0) / n);
    a.toHit = Math.round(combo.reduce((s, c) => s + c.n * c.a.toHit, 0) / nReal);
  }
  if (acts.length) {       // the swapped swing, in order after the plain ones: the action to play, and the attack it replaced for when that action is not ready
    a.ext.seq = [];
    combo.forEach(c => { for (let i = 0; i < c.n; i++) a.ext.seq.push({ dpr: c.a.dpr, toHit: c.a.toHit }); });
    acts.forEach(c => { for (let i = 0; i < c.n; i++) a.ext.seq.push({ act: c.a.name, dpr: c.from.dpr, toHit: c.from.toHit }); });
    a.ext.swapAct = acts.map(c => c.a.name);
  }
  // the same save-for-damage action n times ("uses Engram Siphon twice"): n saves, each its own target
  if (same && combo.every(c => c.a.useSaves)) {
    const s = combo[0].a;
    a.useSaves = true; if (s.halfOnSave) a.halfOnSave = true;
    if (s.ext.saveAbility) a.ext.saveAbility = s.ext.saveAbility;
    if (s.ext.area) a.ext.area = JSON.parse(JSON.stringify(s.ext.area));
    else { a.ext.separate = true; a.ext.pairWithin = 2 * (s.ext.range || 60); }    // each use picks its own target in range (the same one again if it likes)
  }
  const melee = !forceRanged && combo.every(c => c.a._melee);
  a.ext.range = melee ? Math.min(...combo.map(c => c.a.ext.range)) : Math.min(...combo.map(c => c.a._ranged || c.a.ext.range));
  if (combo.every(c => c.a._either)) a.ext.anyRange = true;
  if (melee && !a.ext.anyRange && a.ext.range > 10) a.ext.melee = true;
  // riders and grapples from the attack that makes up most of the routine
  const lead = combo.slice().sort((p, q) => q.n - p.n)[0].a;
  if (lead.riderEffect) a.riderEffect = JSON.parse(JSON.stringify(lead.riderEffect));
  if (lead.ext.riderSave) a.ext.riderSave = lead.ext.riderSave;
  if (lead.ext.magicEffect) a.ext.magicEffect = true;
  if (lead.ext.onHit) a.ext.onHit = JSON.parse(JSON.stringify(lead.ext.onHit));
  // a hit rider on a pool and an extra at close range belong to the one attack the routine repeats (a mixed routine averages its swings, so there is no single base)
  if (same && lead.ext.bolt) a.ext.bolt = JSON.parse(JSON.stringify(lead.ext.bolt));
  // an effect-only bolt (Chain Bolts) has no damage to average: every swing of a mixed routine carries it
  if (!same && lead.ext.bolt && !lead.ext.bolt.dice && combo.every(c => c.a.ext.bolt && c.a.ext.bolt.resource === lead.ext.bolt.resource)) a.ext.bolt = JSON.parse(JSON.stringify(lead.ext.bolt));
  // "four attacks, one of them a burst": the swings in order, each with its own damage and bonus, the routine's dpr/toHit staying their average
  if (combo.seq && !same && combo.every(c => c.a.type === 'atk' && !c.a.useSaves && !c.a.ext.wtDpr)) {
    a.ext.seq = [];
    combo.forEach(c => { for (let i = 0; i < c.n; i++) a.ext.seq.push({ dpr: c.a.dpr, toHit: c.a.toHit }); });
  }
  if (same && lead.ext.nearBonus) a.ext.nearBonus = JSON.parse(JSON.stringify(lead.ext.nearBonus));
  const types = combo.map(c => c.a.ext.damageType).filter(Boolean);
  if (types.length && types.every(t => t === types[0])) { a.ext.damageType = types[0]; if (lead.ext.damageMix) a.ext.damageMix = JSON.parse(JSON.stringify(lead.ext.damageMix)); }
  else if (types.length) {
    const mix = {};
    combo.forEach(c => {
      if (c.a.ext.damageMix) c.a.ext.damageMix.forEach(([t, w]) => { mix[t] = (mix[t] || 0) + c.n * w; });
      else if (c.a.ext.damageType) mix[c.a.ext.damageType] = (mix[c.a.ext.damageType] || 0) + c.n * (c.a._avg || 1);
    });
    a.ext.damageType = Object.keys(mix).join(' + '); a.ext.damageMix = Object.entries(mix).map(([t, w]) => [t, round1(w)]);
  }
  const g = combo.find(c => c.a.ext.grapple);
  if (g) a.ext.grapple = Object.assign({}, g.a.ext.grapple);
  a._avg = combo.reduce((s, c) => s + c.n * c.a._avg, 0) + acts.reduce((s, c) => s + c.n * eq(c) * 0.65, 0);
  a._melee = melee; a._ranged = melee ? 0 : a.ext.range;
  return a;
}

/* ---------- one statblock ---------- */
function parseOne(block) {
  const notes = [];
  const bodyLines = block.split('\n').map(l => l.trim()).filter(Boolean);
  const lines = bodyLines.map(l => l.replace(/^\u0007/, ''));
  // D&D Beyond puts labels on their own line ("Armor Class" / "11 (hide armor)"): join them back up
  const joined = [], bullet = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    bullet.push(bodyLines[i].charAt(0) === '\u0007');
    if (/^(Armor Class|Hit Points|Speed|Saving Throws|Skills|Senses|Languages|Challenge|Proficiency Bonus|Damage Resistances|Damage Immunities|Damage Vulnerabilities|Condition Immunities|STR|DEX|CON|INT|WIS|CHA|Initiative)$/i.test(l) && lines[i + 1] && !SECTION_RE.test(lines[i + 1])) { joined.push(l + ' ' + lines[i + 1]); i++; }
    else joined.push(l);
  }
  const flat = joined.join('\n');
  const h = parseHeader(joined, flat, notes);
  const body = parseBody(joined.map((l, i) => (bullet[i] ? '\u0007' : '') + l));

  const actions = [];
  const spellOut = [];
  let spellbook = null;
  const firstDC = (flat.match(/DC\s*(\d+)/) || [])[1];
  if (firstDC) h._dc = +firstDC;

  // traits
  const selfName = (h.name.split(/[\s,]+/)[0] || '').length > 2 ? h.name.split(/[\s,]+/)[0] : '';
  for (const k in body) if (Array.isArray(body[k])) body[k].forEach(e => { if (e && typeof e === 'object') { e._selfName = selfName; Object.defineProperty(e, '_body', { value: body, enumerable: false, configurable: true }); } });   // _body (hidden, it is circular): a pattern may read other entries' names (a phase's "(Molten Form Only)")
  const acNote = (flat.match(/\b(?:Armor Class|AC)\b\s*:?\s*\d+\s*\(([^)]*)\)/i) || [])[1] || '';
  const riders = [], slowBolts = [], later = [];      // later: the pattern library's work that needs every action read (Aimed Shot copies La Pazienza)
  for (const e of body.traits) {
    // "Rabbit Hop (5/Day). As a bonus action, …": a bonus action listed among the traits is read as one (docs/custom-mechanics.md D4)
    if (/^as a bonus action,?\s+/i.test(e.text)) {
      const b = { raw: e.raw, text: e.text.replace(/^as a bonus action,?\s+/i, ''), _selfName: e._selfName };
      Object.defineProperty(b, '_body', { value: body, enumerable: false, configurable: true });
      body['bonus actions'].unshift(b);
      continue;
    }
    const nm0 = nameAndUsage(e.raw);
    // "Can't make opportunity attacks" (War Table)
    const noOA = /(?:can't|cannot|can not|doesn't|does not|never) (?:make|take) opportunity attacks/i.test(e.text);
    if (noOA) h.ext.noOpportunityAttacks = true;
    // the trait that explains its AC ("Armor Class 18 (Calculated Defense)") is already in the number
    // (one that also says something the pattern library reads, like the Suit's advantage against spells, keeps that too)
    if (acNote && acNote.toLowerCase().indexOf(nm0.name.toLowerCase()) >= 0) { notes.push(`"${nm0.name}" is already counted in its Armor Class.`); runPatterns('trait', e, h, notes, actions, later); continue; }
    if (noOA && !/\d|\bDC\b|advantage|resist|immun|saving throw|hit points|damage/i.test(e.text.replace(/opportunity attacks?/gi, ''))) { notes.push(`"${nm0.name}": can't make opportunity attacks (War Table).`); continue; }
    const r = readTrait(e, h, notes, actions);
    if (r === 'spell') { const so = parseSpellcasting(e, h, notes); if (so.spellbook) spellbook = so.spellbook; spellOut.push(...so.actions); }
    else if (!r) {
      const nm = nameAndUsage(e.raw);
      if (runPatterns('trait', e, h, notes, actions, later)) continue;
      // "Elia carries twelve chain bolts. A creature hit by a chain bolt has its speed halved until the end of its next turn.": a pool of bolts whose hit slows the target
      const cbm = e.text.match(/\bcarr(?:y|ies)\s+(\w+)\s+([a-z' -]+?)\s*\.\s*(?:A|Any|The) (?:creature|target)[^.]{0,30}?\bhit by an? ([a-z' -]+?)\s+has its speed (halved|reduced by half)\b/i);
      if (cbm && !isNaN(num(cbm[1]))) {
        const thing = cbm[3].trim().toLowerCase(), pool = cap(cbm[2].trim().toLowerCase());
        h.ext.resources = h.ext.resources || {}; h.ext.resources[pool] = { uses: num(cbm[1]), reset: 'lr' };
        slowBolts.push({ name: nm.name, pool, thing, count: num(cbm[1]) });
        continue;
      }
      // "Whenever Pasquale hits with a Buonanotte stock strike, he fires a bolt … 7 (2d6) piercing damage and 7 (2d6) force damage. He carries twelve hammer bolts."
      // his own hit, on one of his own actions: an on-hit rider attached to that action after the actions are read (applyHitRiders)
      const hrm = /^(?:whenever|each time|every time)\s+(?:a|an|another|any|each|one)\b/i.test(e.text) ? null : e.text.match(/^(?:whenever|each time|every time)\s+[^,.;]{1,40}?\s+hits?\s+(?:with|using)\s+an?\s+([^,.;]+?)\s*[,;]/i);
      const hrParts = hrm ? damageParts(e.text.slice(hrm[0].length)) : [];
      if (hrm && hrParts.length) {
        const carry = e.text.match(/\b(?:carr(?:y|ies)|has|holds?|keeps?)\s+(\w+)\s+([a-z' -]+?)\s*[.;,]/i);
        const count = carry ? num(carry[1]) : NaN, thing = carry && !isNaN(count) ? carry[2].trim().toLowerCase() : '';
        const pool = thing ? cap(thing.replace(/([^s])$/, '$1s')) : '';
        if (pool) { h.ext.resources = h.ext.resources || {}; h.ext.resources[pool] = { uses: count, reset: 'lr' }; }
        riders.push({ name: nm.name, phrase: hrm[1].toLowerCase(), parts: hrParts, pool, thing: thing.replace(/s$/, '') });
        continue;
      }
      // set off by something other creatures do ("Whenever a creature within 60 feet scores a critical hit…"): not an aura
      if (/^(?:whenever|each time|every time)\b[^.]*\b(?:deals?|scores?|fails?|expends?|casts?|spends?|uses?|makes?|regains?|hits?)\b/i.test(e.text) &&
          !/(?:start|end)s? (?:of )?(?:its|their|each of its) turns?/i.test(e.text)) { notes.push(`Trait "${nm.name}" is set off by what other creatures do; not modelled.`); continue; }
      const a = readAttack(e, nm, notes) || readSaveEffect(e, nm, notes, h);
      if (a) { a.actionSlot = 5; actions.push(a); }
      else if (!/^(Amphibious|Keen|Standing Leap|Spider Climb|Water Breathing|Hold Breath|False Appearance|Sunlight Sensitivity|Devil's Sight|Shapechanger|Echolocation|Flyby|Aggressive|Charge|Pounce|Trampling Charge|Siege Monster|Dark Devotion|Brave|Mimicry|Illumination|Web Sense|Web Walker|Limited Amphibiousness|Beast of Burden|Labyrinthine Recall|Fey Ancestry|Avoidance|Turn Immunity|Turn Resistance|Undead Fortitude|Immutable Form|Magic Weapons|Rejuvenation|Incorporeal Movement|Ethereal Sight)/i.test(nm.name))
        notes.push(noOA ? `Trait "${nm.name}": can't make opportunity attacks (War Table); the rest isn't modelled.` : `Trait "${nm.name}" isn't modelled.${traitHint(e.text)}`);
      else notes.push(`Trait "${nm.name}" has no combat number; left out.`);
    }
  }
  // action sections
  const slotOf = { actions: 0, 'bonus actions': 1, reactions: 4, 'legendary actions': 2, 'mythic actions': 2, 'lair actions': 3 };
  const noRepeatLair = /can't use the same (?:lair )?(?:action|effect) two rounds in a row|can't (?:use|take) the same one two rounds/i.test(body.intro || '') || /can't use the same lair action two rounds in a row/i.test(flat);
  const parsedBySection = {};
  const multis = [], refs = [];
  const entries = [];       // where each entry's actions start, for what its text says about all of them (magicText)
  for (const sec of ['actions', 'bonus actions', 'reactions', 'legendary actions', 'mythic actions', 'lair actions']) {
    parsedBySection[sec] = [];
    for (const e of body[sec]) {
      e._size = h.ext.size;
      const nm = nameAndUsage(e.raw);
      const low = nm.name.toLowerCase();
      if (/^multiattack/.test(low)) { multis.push({ e, sec }); continue; }
      // "Rabbit Hop. See Rabbit Hop above.": the same feature listed twice, read once (D4)
      const seeM = e.text.match(/^see (?:the )?([A-Z][\w'’ -]*?)(?: (?:trait|action|entry|feature))? (?:above|below|earlier)\.?$/i);
      if (seeM) { notes.push(`${nm.name}: the same as ${seeM[1].trim()}, read once.`); continue; }
      // "Sevrin uses Rabbit Hop." / "Sevrin casts mind sliver.": a copy of that action or spell, resolved once everything is read (D4)
      const refM = sec !== 'actions' && e.text.match(new RegExp('^' + PWHO + '\\s+(uses|casts)\\s+(?:its |his |her |their |the )?([A-Za-z][\\w\'’ -]*?)(?:\\s+(?:spell|action|ability|trait|feature))?(?:,\\s*using [^.]*)?\\.?$', 'i'));
      if (refM && !(/,\s*using /i.test(e.text) && /\bor\b/i.test(refM[2]))) { refs.push({ sec, nm, verb: refM[1].toLowerCase(), what: refM[2].trim() }); continue; }
      entries.push({ sec, start: parsedBySection[sec].length, text: e.text });
      const pool = poolOf(h, nm);
      const resExt = pool ? { resource: pool } : {};
      // a coin flip ("Pasquale flips the coin. On heads, … On tails, …"): ext.coin, a bonus action or a reaction (docs/ai-v2.md "Pasquale Minuzzi")
      const coin = (sec === 'bonus actions' || sec === 'reactions') ? readCoin(e.text) : null;
      if (coin) {
        const hb = [coin.heads, coin.tails].find(o => o.buff), stand = { duration: hb ? 'until next attack made' : '1 round' };
        if (hb && hb.buff.condition) stand.condition = hb.buff.condition;
        if (hb && hb.hitDmg) stand.damage = hb.hitDmg;
        parsedBySection[sec].push({ name: nm.name, actionSlot: slotOf[sec], freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: stand, ext: Object.assign({ range: 0, coin, wtOnly: true }, resExt) });
        notes.push(`${nm.name}: a coin flip on the War Table (heads: ${coinSays(coin.heads)}; tails: ${coinSays(coin.tails)}); a plain export would be wrong about a coin, so it leaves it out.`);
        continue;
      }
      // "takes one additional action" (Action Surge): an extra action at the end of its turn; any lasting extra comes along
      if (/\btakes? (?:one|an) (?:additional|extra) action\b/i.test(e.text)) {
        const ex = e.text.match(/deal an extra \d+\s*\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)/i);
        parsedBySection[sec].push({ name: nm.name, actionSlot: 0, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self',
          buff: ex ? { duration: 'entire encounter', damage: cleanDice(ex[1]) } : { duration: '1 round' }, ext: Object.assign({ range: 0, extraAction: true, wtOnly: true }, resExt) });
        notes.push(`${nm.name}: one more action at the end of a turn on the War Table${ex ? `, with +${cleanDice(ex[1])} damage after` : ''}${/two reactions/i.test(e.text) ? ' (the second Reaction each round isn\'t modelled)' : ''}.`);
        continue;
      }
      // a self-buff for a while: "For 1 minute, X's Speed increases by 10 feet, his … attacks deal an extra 4 (1d8) Necrotic damage"
      const sbDmg = e.text.match(/attacks? deals? an extra \d+\s*\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)/i), sbSpd = e.text.match(/speed increases by (\d+) feet/i);
      if ((sbDmg || sbSpd) && !saveInfo(e.text) && !/Attack(?:\s*Roll)?\s*:/i.test(e.text) && /\bfor (?:1|one) minute|\buntil|for \d+ (?:rounds|turns)/i.test(e.text)) {
        const a = { name: nm.name, actionSlot: slotOf[sec], freq: nm.freq, condition: nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'buff', target: 'self',
          buff: Object.assign({ duration: /1 minute|one minute|until/i.test(e.text) ? 'entire encounter' : '1 round' }, sbDmg ? { damage: cleanDice(sbDmg[1]) } : {}), ext: Object.assign({ range: 0 }, sbSpd ? { speedBonus: +sbSpd[1] } : {}, resExt) };
        if (!sbDmg) a.ext.wtOnly = true;
        parsedBySection[sec].push(a);
        if (/\b(?:Bident|Sword|Axe|Spear|Bow|weapon)\b[^.]{0,20}attacks? deal/i.test(e.text) && sbDmg) notes.push(`${nm.name}: the extra damage applies to all its attacks on the War Table, not only the weapon named.`);
        continue;
      }
      // Riposte: "When a creature misses X with a melee attack… X makes one melee attack against it, adding 5 (1d10)"
      const bonusDie = (e.text.match(/adding \d+\s*\((\d+d\d+)\)/i) || [])[1];
      if (sec === 'reactions' && /\bmiss(?:es)?\s+(?:it|him|her|them|the \w+|[A-Z][\w'-]+) with a melee attack/i.test(e.text) && /makes? (?:one|a) (?:melee|weapon) attack/i.test(e.text)) {
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: Object.assign({ range: 0, riposte: bonusDie ? { bonus: bonusDie } : {}, wtOnly: true }, resExt) });
        notes.push(`${nm.name}: answers a melee miss with an attack${bonusDie ? ` (+${bonusDie})` : ''} on the War Table.`);
        continue;
      }
      // Brace: "When a creature moves into X's reach… makes one melee attack against it"
      if (sec === 'reactions' && /moves? into (?:its|his|her|their|the \w+'s|[A-Z][\w'-]+'s) reach/i.test(e.text) && /makes? (?:one|a) (?:melee|weapon) attack/i.test(e.text)) {
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: Object.assign({ range: 0, brace: bonusDie ? { bonus: bonusDie } : {}, wtOnly: true }, resExt) });
        notes.push(`${nm.name}: strikes whoever steps into its reach${bonusDie ? ` (+${bonusDie})` : ''} on the War Table.`);
        continue;
      }
      // a reaction against a spell cast nearby that weakens it ("…deals less damage …; any other spell's save DC drops by 2")
      const sbr = sec === 'reactions' && e.text.match(/casts? a spell within (\d+) (?:feet|ft)/i);
      if (sbr && /attack against the spell|reduc|less damage|DC (?:drops|decreases|by)/i.test(e.text)) {
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: Object.assign({ range: 0, spellbreaker: { range: +sbr[1] }, wtOnly: true }, resExt) });
        notes.push(`${nm.name}: blunts a spell cast within ${sbr[1]} ft (less damage, or its DC down by 2) on the War Table.`);
        continue;
      }
      // a routine under its own name: "Legislative Revision. Elparin makes two Statutory Editing strikes…"
      if (sec === 'actions' && !/\bto hit\b|Attack(?:\s*Roll)?\s*:|saving throw|\bDC\s*\d/i.test(e.text) &&
          /\bmakes?\s+(?:two|three|four|five|six|[2-9])\b[^.]{0,60}?\b(?:attacks?|strikes?)\b/i.test(e.text) && !/swallow/i.test(low + ' ' + e.text)) { multis.push({ e, sec, label: nm.name }); continue; }
      if (/^spellcasting/.test(low)) { const so = parseSpellcasting(e, h, notes); if (so.spellbook) spellbook = so.spellbook; so.actions.forEach(a => { if (sec === 'bonus actions' && a.actionSlot === 0) a.actionSlot = 1; spellOut.push(a); }); continue; }
      // bonus-action spell menus ("Divine Aid (3/Day). The priest casts Bless, …, Healing Word …")
      const castsList = e.text.match(/\bcasts?\s+(?:one of the following spells?:?\s*)?([A-Z][^.]*?)(?:,\s*using|\.\s|$)/);
      if (castsList && !/Attack|saving throw/i.test(e.text)) {
        const raw = castsList[1].split(/,|\bor\b/).map(s => s.trim().toLowerCase()).filter(Boolean);
        // a name followed by more words ("shield in response to the spell's trigger"): the longest known spell name it starts with
        const known = n => { if (!root.SpellData || root.SpellData[n]) return n; let k = ''; for (const s in root.SpellData) if (s.length > k.length && n.indexOf(s + ' ') === 0) k = s; return k || n; };
        const lvOf = {}; const names = raw.map(r => { const n = known(r.replace(/\(.*?\)/g, '').replace(/\bon itself\b|\bat will\b/g, '').trim()); const v = r.match(/level (\d) version/); if (v) lvOf[n] = +v[1]; return n; });
        const got = names.filter(n => root.SpellData && root.SpellData[n]);
        // a limited menu ("Protective Magic (3/Day): Counterspell or Shield") is one pool of uses for all its spells
        const f = nm.freq, shared = got.length > 1 && (f === '1/day' || (f && typeof f === 'object' && f.uses));
        if (shared) { h.ext.resources = h.ext.resources || {}; if (!h.ext.resources[nm.name]) h.ext.resources[nm.name] = { uses: f === '1/day' ? 1 : f.uses, reset: f.reset === 'sr' ? 'sr' : 'lr' }; }
        got.forEach(n => {
          const sp = root.SpellData[n];
          const a = spellAction(n, sp, spellCtx(h, flat), { freq: shared ? 'at will' : nm.freq, atLevel: lvOf[n] });
          a.name = `${cap(n)} (${nm.name})`;
          a.actionSlot = slotOf[sec];
          a.ext = Object.assign({}, a.ext, shared ? { resource: nm.name } : {});      // (a template, Shield, comes with no ext)
          spellOut.push(a);
        });
        if (shared) notes.push(`${nm.name}: ${got.map(cap).join(', ')} share its ${h.ext.resources[nm.name].uses} use${h.ext.resources[nm.name].uses > 1 ? 's' : ''}.`);
        const miss = names.filter(n => !got.includes(n));
        if (miss.length) notes.push(`${nm.name}: ${miss.join(', ')} not modelled.`);
        continue;
      }
      if (/nimble escape|cunning action/i.test(low) || (/\bHide action\b/i.test(e.text) && sec === 'bonus actions')) { h.ext.bonusDisengage = true; parsedBySection[sec].push(hideAction(h, 'Hide (' + nm.name + ')')); continue; }
      // "When a creature targets it with an attack or spell … must succeed on a DC 22 Intelligence saving throw or the action is canceled"
      const firstName = h.name.split(/[\s,]+/)[0];
      if (sec === 'reactions' && /\btargets?\s+(?:it|him|her|them|[A-Z][\w'-]+)\s+with an attack/i.test(e.text) && /\b(?:cancel+ed|negated|wasted|is lost|fails? automatically|has no effect)\b/i.test(e.text)) {
        const sv = saveInfo(e.text);
        const self = new RegExp('targets?\\s+(?:it|him|her|them|' + firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')\\b', 'i').test(e.text) && !/an ally|another creature/i.test(e.text);
        if (self) {
          parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'debuff', saveDC: sv ? sv.dc : 99, target: 'enemy with highest DPR', buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' }, ext: { range: rangeOf(e.text, 60).ranged || 60, cancelAction: true, selfOnly: true, ...(sv ? { saveAbility: sv.ab } : {}) } });
          notes.push(`${nm.name}: on the War Table it can void an attack or spell aimed at ${firstName} (save or the action is lost); the export treats it as disadvantage on that attack.`);
          continue;
        }
      }
      if (sec === 'reactions' && /attack roll against (?:it|him|her|them)|is targeted by an attack|would hit (?:it|him|her)/i.test(e.text) && /disadvantage/i.test(e.text) && !/to (?:its|his|her|their) AC/i.test(e.text)) {
        const sv = saveInfo(e.text);
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'debuff', saveDC: sv ? sv.dc : 99, target: 'enemy with highest DPR', buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' }, ext: { range: rangeOf(e.text, 60).ranged || 60, ...(sv ? { saveAbility: sv.ab } : {}), ...(/against (?:it|him|her|them)self|against (?:it|him|her)\b/i.test(e.text) && !/ally|another creature/i.test(e.text) ? { selfOnly: true } : {}) } });
        continue;
      }
      if (sec === 'reactions' && /(?:adds?|gains?)\s*(?:a\s*)?\+?(\d+)\s*(?:bonus\s*)?to (?:its|his|her|their) AC/i.test(e.text)) {
        const ac = +e.text.match(/(?:adds?|gains?)\s*(?:a\s*)?\+?(\d+)\s*(?:bonus\s*)?to (?:its|his|her|their) AC/i)[1];
        const against = attackScope(e.text);
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', ac }, ext: against ? { range: 0, react: { against } } : { range: 0 } });
        continue;
      }
      // "When a creature ends its turn within 5 feet of it, it moves up to 10 feet away … without provoking"
      const stepM = sec === 'reactions' && /ends its turn within \d+\s*(?:feet|ft)/i.test(e.text) && /without provoking/i.test(e.text) && e.text.match(/moves? up to (\d+)\s*(?:feet|ft)/i);
      if (stepM) {
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, stepAway: +stepM[1], wtOnly: true } });
        notes.push(`${nm.name}: steps ${stepM[1]} ft away when a creature ends its turn next to it — War Table only; the exported day has no movement.`);
        continue;
      }
      // legendary options that just reuse another attack: "The dragon makes a tail attack."
      const reuse = e.text.match(/\b(?:makes|uses)\s+(?:one|a|an|its)\s+([\w' ]+?)\s+attack/i);
      let a = readAttack(e, nm, notes) || readSaveEffect(e, nm, notes, h) || readHeal(e, nm);
      if (!a && reuse) {
        const base = parsedBySection.actions.find(x => x.type === 'atk' && x.name.toLowerCase().replace(/s$/, '') === reuse[1].toLowerCase().replace(/s$/, ''));
        if (base) a = Object.assign(JSON.parse(JSON.stringify(stripPriv(base))), { name: nm.name, _avg: base._avg, _melee: base._melee, _ranged: base._ranged });
      }
      // "Elia expends three pieces of ammunition for one carabina attack. On a hit, it deals 17 (3d8 + 4) piercing damage.": a copy of that attack with the new damage
      if (!a && sec === 'actions') {
        const vm = e.text.match(/\bfor one ([\w' -]+?) attack\.?\s*(?:On a hit,?\s*)?(?:it|the attack)\s+deals?\s+\d+\s*\(([\dd+\-\s]+)\)\s*([a-z]+)?\s*damage/i);
        const vb = vm && parsedBySection.actions.find(x => x.type === 'atk' && !x.useSaves && x.name.toLowerCase().replace(/s$/, '') === vm[1].toLowerCase().replace(/s$/, ''));
        if (vb) {
          a = Object.assign(JSON.parse(JSON.stringify(stripPriv(vb))), { name: nm.name, _avg: avgDice(cleanDice(vm[2])), _melee: vb._melee, _ranged: vb._ranged, _either: vb._either });
          a.dpr = cleanDice(vm[2]);
          if (vm[3] && a.ext) a.ext.damageType = vm[3].toLowerCase();
          const ammo = e.text.match(/\bexpends?\s+(\w+)\s+pieces? of ammunition/i);
          notes.push(`${nm.name}: one ${vb.name} swing with ${a.dpr}${ammo ? `; the ${ammo[1]} pieces of ammunition aren't counted (ammunition is treated as unlimited, the statblock gives no number)` : ''}.`);
        }
      }
      if (!a && runPatterns(sec === 'actions' ? 'action' : sec === 'bonus actions' ? 'bonus' : sec === 'reactions' ? 'reaction' : sec === 'lair actions' ? 'lair' : 'legendary', e, h, notes, parsedBySection[sec], later)) continue;
      if (!a) {
        if (/swallow/i.test(low)) a = readSwallow(e, nm, parsedBySection.actions, notes);
        else if (/\barrive|\bsummons?\b|\bappear(?:s)? in|\bcalls? (?:forth|in)|reinforcements/i.test(e.text)) {
          a = readSummon(e, nm, notes);       // "summons 2 wolves": a creature the library knows (docs/ai-v2.md "Summons and companions")
          if (!a) { notes.push(`"${nm.name}" brings in other creatures — add them to the encounter yourself.`); continue; }
        }
        else if (/\bmoves? up to|\bteleports?\b|\bfly up to|without provoking/i.test(e.text)) { notes.push(`"${nm.name}" is movement only; the War Table already positions it.`); continue; }
        else { notes.push(`${cap(sec.replace(/s$/, ''))} "${nm.name}" has nothing the simulator can model; left out.`); continue; }
        if (!a) { notes.push(`${cap(sec.replace(/s$/, ''))} "${nm.name}": the swallow could not be read (no attack that delivers it was found); left out.`); continue; }
      }
      a.actionSlot = slotOf[sec];
      a._src = e.text;
      if (a.freq === 'at will' && nm.freq !== 'at will') a.freq = nm.freq;
      if (sec === 'lair actions' && noRepeatLair && a.freq === 'at will') { a.freq = { reset: 'recharge', cooldownRounds: 2 }; a.condition = 'is available'; }
      a._cost = nm.cost;
      // a legendary action that moves first ("moves up to half its Speed, and it makes one Rend attack"): the move comes before the attack on the War Table (ext.legMove, ft)
      const lmv = sec === 'legendary actions' && (a.type === 'atk' || a.type === 'debuff') && e.text.match(/\bmoves? up to (half its Speed|its Speed|(\d+)\s*(?:feet|ft))/i);
      if (lmv) {
        a.ext = Object.assign({}, a.ext, { legMove: lmv[2] ? +lmv[2] : /half/i.test(lmv[1]) ? Math.floor((h.ext.speed || 30) / 2) : (h.ext.speed || 30) });
        notes.push(`${nm.name}: moves up to ${a.ext.legMove} ft first, then acts (War Table; the exported day has no movement).`);
      }
      if (pool) { a.ext = Object.assign({}, a.ext, { resource: pool }); a._pool = pool; }
      if (a.type === 'heal' && a.tempHP) {
        const bite = e.text.match(/(?:hits?|touches?) (?:it|him|her|them|[A-Z][\w'-]+) with a melee attack takes? (\d+)(?:\s*\([^)]*\))? (\w+) damage/i);
        if (bite) a.ext = Object.assign({}, a.ext, { retaliate: { dmg: +bite[1], type: bite[2].toLowerCase() } });
      }
      if (/swallow/i.test(low) && a.type === 'atk' && !a.ext.swallow) { const s = readSwallow(e, nm, parsedBySection.actions, notes); if (s) a = Object.assign(s, { actionSlot: a.actionSlot }); }
      parsedBySection[sec].push(a);
    }
  }
  // an entry that says it is magic: the saves it forces are saves against magic
  entries.forEach((en, i) => {
    if (!magicText(en.text)) return;
    const next = entries.slice(i + 1).find(x => x.sec === en.sec);
    parsedBySection[en.sec].slice(en.start, next ? next.start : undefined).forEach(a => { a.ext = Object.assign({}, a.ext, { magicEffect: true }); });
  });

  // hit riders ("Whenever Pasquale hits with a … stock strike, he fires a bolt … He carries twelve hammer bolts"): the damage joins the named attack, a pool pays for it per hit
  // bolts with an effect and no damage (Chain Bolts): the statblock doesn't say which attacks fire one, so every ranged weapon attack takes one per hit while the pool lasts
  for (const sb of slowBolts) {
    const shots = parsedBySection.actions.filter(a => a.type === 'atk' && !a.useSaves && (a._ranged || 0) > 10);
    if (!shots.length) { notes.push(`Trait "${sb.name}" has no ranged attack to fire from; not modelled.`); continue; }
    for (const a of shots) a.ext.bolt = { resource: sb.pool, cost: 1, name: sb.thing, effect: { slowHalf: true } };
    notes.push(`${sb.name}: each hit with ${shots.map(a => a.name).join(', ')} takes one ${sb.thing} from a pool of ${sb.count} (the statblock doesn't say which attacks fire them) and halves the target's speed until the end of its next turn (War Table); with the pool empty the hit is a plain hit.`);
  }
  for (const r of riders) {
    const hit =parsedBySection.actions.filter(a => a.type === 'atk' && !a.useSaves && r.phrase.indexOf(a.name.toLowerCase().replace(/s$/, '')) >= 0);
    if (!hit.length) { notes.push(`Trait "${r.name}" names an attack that wasn't found; not modelled.`); continue; }
    const dice = cleanDice(r.parts.map(p => p.dice).join(' + ')), avg = r.parts.reduce((s, p) => s + p.avg, 0);
    const mixIn = (a, before, parts) => {
      const mix = {};
      if (a.ext.damageMix) a.ext.damageMix.forEach(([t, w]) => { mix[t] = (mix[t] || 0) + w; }); else if (a.ext.damageType) mix[a.ext.damageType] = before;
      parts.forEach(p => { if (DAMAGE_TYPES.includes(p.type)) mix[p.type] = (mix[p.type] || 0) + p.avg; });
      const names = Object.keys(mix);
      if (names.length) { a.ext.damageType = names.join(' + '); if (names.length > 1) a.ext.damageMix = names.map(n => [n, round1(mix[n])]); }
    };
    for (const a of hit) {
      const before = a._avg, base = a.dpr;
      a.dpr = cleanDice(base + ' + ' + dice); a._avg += avg;
      mixIn(a, before, r.parts);
      if (r.pool) a.ext.bolt = { resource: r.pool, cost: 1, base, dice, name: r.thing || 'bolt' };
    }
    const also = [];
    if (r.thing) for (const a of parsedBySection.actions) {
      if (hit.includes(a) || a.type !== 'atk' || a.useSaves || !a._src) continue;
      const m = a._src.match(new RegExp('(\\d+)\\s*\\(\\s*([\\dd+\\-\\s]+?)\\s*\\)\\s*(?:[a-z]+\\s+)?damage from an? ' + r.thing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
      if (!m) continue;
      const bd = cleanDice(m[2]), tail = new RegExp('\\s*\\+\\s*' + bd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$');
      if (r.pool && tail.test(a.dpr)) { a.ext.bolt = { resource: r.pool, cost: 1, base: a.dpr.replace(tail, ''), dice: bd, name: r.thing }; also.push(a.name); }
    }
    notes.push(`${r.name}: +${dice} on every hit with ${hit.map(a => a.name).join(', ')}${also.length ? ' and ' + also.join(', ') : ''}, counted in their damage${r.pool ? `; each hit takes one ${r.thing} from a pool of ${h.ext.resources[r.pool].uses} (${r.pool}), and with none left the attack still works without it (War Table)` : ''}; an export counts it on every hit.`);
  }

  later.forEach(fn => fn(parsedBySection));

  // multiattack: replace its component attacks with one routine
  let slot0 = parsedBySection.actions;
  const headsM = flat.match(/\bhas (two|three|four|five|six|seven|eight|\d+) heads\b/i);
  for (const { e, label } of multis) {
    if (headsM) e._heads = isNaN(num(headsM[1])) ? 0 : num(headsM[1]);
    const others = slot0.filter(a => a.type !== 'atk' || a.useSaves);
    const ma = readMultiattack(e, slot0, notes, others, spellOut);
    if (!ma) continue;
    const used = new Set(ma.main.map(c => c.a));
    const multi = comboAction('Multiattack', ma.main);
    multi.name = (label || 'Multiattack') + ' (' + ma.main.map(c => `${c.n} ${c.a.name}`).join(', ') + ')';
    const optOut = label && e.text.match(/\bor\s+uses?\s+(?:its\s+)?([A-Z][\w' ]+?)(?:\s+once)?\s*\.?$/);
    if (optOut && !slot0.concat(spellOut).some(a => a.name.toLowerCase() === optOut[1].trim().toLowerCase())) notes.push(`${label}: the ${optOut[1].trim()} option isn't modelled; it always makes the attacks.`);
    const altActs = ma.alts.map((c, i) => { c.forEach(x => { if (!x.act) used.add(x.a); }); const x = comboAction('Multiattack' + (ma.alts.length > 1 ? ` ${i + 2}` : ' (alternative)'), c); x.name = 'Multiattack (' + c.map(y => `${y.n} ${y.a.name}`).join(', ') + ')'; x.ext.wtOnly = true; x._alt = true; return x; });
    // Frightful Presence & co. used as part of the routine: fire them before the fight starts
    ma.pre.forEach(p => { p.actionSlot = -3; p.condition = 'default'; p.freq = 'at will'; p._pre = true; });
    slot0 = slot0.filter(a => !used.has(a) || a.ext.swallow);
    // attacks the routine doesn't use stay as War Table alternatives (a bow when nothing is in reach)
    slot0.forEach(a => { if (a.type === 'atk' && !a.useSaves && a.freq === 'at will' && !a.ext.swallow) { a.ext.wtOnly = true; if (a._ranged) a.ext.range = a._ranged; } });
    // single-target limited spells that hit less than the routine: kept for when the routine can't reach (War Table)
    slot0.concat(spellOut).forEach(a => {
      if (a.actionSlot === 0 && a.freq !== 'at will' && !(a.ext && a.ext.area) && a.type !== 'heal' && a.type !== 'buff' && !(a.freq && a.freq.reset === 'recharge') && (a._avg === undefined || a._avg < multi._avg)) { a.ext.wtOnly = true; a._below = true; }
    });
    // maneuvers that are one of the routine's swings with something extra ("Trip Attack (Superiority Die)"): the routine
    // with one swing swapped for it, spending from the pool (War Table)
    const variants = [];
    for (const m of slot0.concat(spellOut)) {
      if (!m._pool || m.type !== 'atk' || m.useSaves || m.actionSlot !== 0) continue;
      const comp = ma.main.find(c => String(m.dpr).replace(/\s+/g, '').indexOf(String(c.a.dpr).replace(/\s+/g, '')) === 0 && c.a._melee === m._melee);
      if (!comp) continue;
      const parts = [{ a: m, n: 1 }].concat(ma.main.map(c => c === comp ? { a: c.a, n: c.n - 1 } : c).filter(c => c.n > 0));
      const v = comboAction('Multiattack', parts);
      v.name = (label || 'Multiattack') + ' with ' + m.name;
      v.ext = Object.assign({}, v.ext, { resource: m._pool, wtOnly: true });
      v.condition = 'is available';     // ahead of the plain routine while there are dice to spend
      if (m.riderEffect) v.riderEffect = JSON.parse(JSON.stringify(m.riderEffect));
      if (m.ext && m.ext.riderSave) v.ext.riderSave = m.ext.riderSave;
      variants.push(v);
    }
    if (variants.length) notes.push(`${variants.map(v => v.name.replace(/^.* with /, '')).join(', ')}: on the War Table, one swing of the routine becomes the maneuver, spending from ${variants[0].ext.resource}.`);
    slot0.push(multi, ...altActs, ...variants);
    if (ma.replace) notes.push('Multiattack can swap an attack for something else; only the attack routine is modelled.');
  }
  parsedBySection.actions = slot0;

  // references (docs/custom-mechanics.md D4): "X uses Y" copies Y, "X casts Z" the spell Z; Y's limited uses become a pool every copy spends from
  for (const r of refs) {
    const w = r.what.toLowerCase(), same = a => { const n = String(a.name || '').toLowerCase(); return n === w || n.indexOf(w + ' (') === 0; };
    const everywhere = actions.concat(...Object.keys(parsedBySection).map(k => parsedBySection[k]), spellOut);
    let src = null, spell = false;
    if (r.verb === 'casts') {
      const book = spellbook ? spellbook.spells.find(same) : null;
      if (book && book.level) { notes.push(`${r.nm.name}: casting ${r.what} out of turn spends a spell slot; not modelled, left out.`); continue; }
      src = book || spellOut.find(same) || null;
      const sd = !src && root.SpellData && root.SpellData[w];
      if (!src && sd && (!sd.L || r.nm.freq !== 'at will')) src = spellAction(w, sd, spellCtx(h, flat), { freq: r.nm.freq !== 'at will' ? r.nm.freq : 'at will' });      // a cantrip, or a leveled spell with its own uses ("Spiritual Weapon (2/Day)": cast on its own uses, no slot)
      spell = !!src;
    } else src = everywhere.find(a => same(a) && a.actionSlot !== slotOf[r.sec]) || everywhere.find(same) || null;
    if (!src) { notes.push(`${r.nm.name}: no ${r.verb === 'casts' ? 'spell' : 'action'} called ${r.what} was found; left out.`); continue; }
    const a = JSON.parse(JSON.stringify(stripPriv(src)));
    delete a.level; delete a.concentration; delete a.upcast; delete a.upcastTargets; delete a.id;
    Object.assign(a, { name: r.nm.name, actionSlot: slotOf[r.sec], condition: 'default', _cost: r.nm.cost, _avg: src._avg, _melee: src._melee, _ranged: src._ranged });
    a.ext = Object.assign({}, a.ext, spell ? { innateSpell: true } : {});
    const f = src.freq, limited = f === '1/day' || (f && typeof f === 'object' && f.uses);
    if (limited && !spell) {
      h.ext.resources = h.ext.resources || {};
      if (!h.ext.resources[src.name]) h.ext.resources[src.name] = { uses: f === '1/day' ? 1 : f.uses, reset: f.reset === 'sr' ? 'sr' : 'lr' };
      src.freq = 'at will'; src.ext = Object.assign({}, src.ext, { resource: src.name });
      a.freq = 'at will'; a.ext.resource = src.name;
      notes.push(`${r.nm.name}: ${src.name} again, sharing its ${h.ext.resources[src.name].uses} uses.`);
    } else {
      a.freq = r.nm.freq !== 'at will' ? r.nm.freq : (f && f.reset === 'recharge' ? f : 'at will');
      notes.push(`${r.nm.name}: ${r.verb === 'casts' ? 'casts ' + r.what : src.name + ' again'}${r.sec === 'legendary actions' ? ' as a legendary action' : ''}.`);
    }
    parsedBySection[r.sec].push(a);
  }
  // a lair action read by the pattern library can't repeat either
  // the War Table reads it as the rule says (ext.noRepeat: not the round after it was used); the recharge is the plain export's stand-in
  if (noRepeatLair) parsedBySection['lair actions'].forEach(a => { if (a.freq === 'at will') { a.freq = { reset: 'recharge', cooldownRounds: 2 }; a.condition = 'is available'; } if (a.freq && a.freq.cooldownRounds === 2) a.ext = Object.assign({}, a.ext, { noRepeat: true }); });

  // assemble every slot
  const all = actions.concat(parsedBySection.actions, parsedBySection['bonus actions'], parsedBySection.reactions, parsedBySection['legendary actions'], parsedBySection['mythic actions'], parsedBySection['lair actions'], spellOut);
  all.forEach(a => { if (!a.condition || a.condition === 'default') a.condition = a._pre ? 'default' : conditionFor(a, a.freq); });
  // legendary actions cost 2+: once in a while
  all.filter(a => a.actionSlot === 2 && a._cost > 1).forEach(a => {
    a.ext.legendaryCost = a._cost;
    if (a.freq === 'at will') { a.freq = { reset: 'recharge', cooldownRounds: Math.min(6, 1 + a._cost) }; a.condition = 'is available'; a.ext.costStandIn = true; }    // the War Table pays the real cost and plays it at will (finalizeAction)
  });

  if (h.damageMult !== 1) {
    all.push({ name: h.damageMult < 1 ? 'Damage resistances' : 'Damage vulnerabilities', actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', damageTakenMultiplier: h.damageMult }, ext: { range: 0, avgResist: h.damageMult } });
    notes.push(`${h.resText.charAt(0).toUpperCase() + h.resText.slice(1)}: modelled on the War Table hit by hit; a plain export can only average it (damage taken ×${h.damageMult}).`);
  }
  // passive self-buffs (Magic Resistance, resistances…) merge into one, so they all fit the two passive slots
  const passBuffs = all.filter(a => (a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'buff' && a.target === 'self' && a.buff && a.buff.duration === 'entire encounter' && !(a.ext && a.ext.wtSkip));
  if (passBuffs.length > 1) {
    const merged = { name: passBuffs.map(a => a.name).join(' + '), actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0 } };
    passBuffs.forEach(a => { if (a.ext && a.ext.avgResist) merged.ext.avgResist = round1((merged.ext.avgResist || 1) * a.ext.avgResist); });
    const savers = passBuffs.filter(a => a.buff.condition === 'Saves with Advantage');
    if (savers.length && savers.every(a => a.ext && a.ext.vsMagic)) merged.ext.vsMagic = true;
    for (const a of passBuffs) for (const [k, v] of Object.entries(a.buff)) {
      if (k === 'duration') continue;
      if (k === 'damageTakenMultiplier' || k === 'damageMultiplier') merged.buff[k] = round1((merged.buff[k] || 1) * v);
      else if (k === 'condition') { if (!merged.buff.condition) merged.buff.condition = v; else notes.push(`"${a.name}" (${v}) couldn't be combined with ${merged.buff.condition}; dropped.`); }
      else merged.buff[k] = merged.buff[k] === undefined ? v : cleanDice(merged.buff[k] + ' + ' + v);
    }
    for (const a of passBuffs) all.splice(all.indexOf(a), 1);
    all.unshift(merged);
  }
  // per slot: no two always-on defaults; most specific first
  const out = [];
  for (const slot of [-3, -1, -2, 0, 1, 2, 3, 4, 5]) {
    let list = all.filter(a => a.actionSlot === slot || (slot === 5 && a.actionSlot === 6));
    if (!list.length) continue;
    if (slot === 5 || slot === 6) { list.forEach((a, i) => { a.actionSlot = i === 0 ? 5 : 6; }); out.push(...list.slice(0, 2)); if (list.length > 2) { list.slice(2).forEach(a => { a.actionSlot = 6; a.ext.wtOnly = true; }); out.push(...list.slice(2)); notes.push('More than two passive traits; the extras are War Table only.'); } continue; }
    const isDefault = a => a.condition === 'default' && a.freq === 'at will' && !(a.ext && (a.ext.wtOnly || a.ext.swallow || a.ext.onlyIfEnemiesSurprised));
    const defs = list.filter(isDefault);
    if (defs.length > 1) {
      // keep the hardest-hitting option as the exported default; the rest stay War Table alternatives
      const worth = a => (a._avg || 0) * (a.useSaves || a.type !== 'atk' ? 1 : (a.targets || 1) > 1 && a.name.startsWith('Multiattack') ? 1 : (a.targets || 1)) * (a._melee ? 1.3 : 1);
      const keep = defs.slice().sort((p, q) => worth(q) - worth(p))[0];
      defs.forEach(a => { if (a !== keep) { a.ext.wtOnly = true; if (a._ranged && keep._melee) a.ext.range = a._ranged; } });
    }
    const rank = a => a.ext.swallow ? 0 : a._below ? 6 : a.condition !== 'default' ? (a.freq && a.freq.reset === 'recharge' ? 1 : 2) : isDefault(a) ? 4 : a._alt ? 4.5 : a.ext.wtOnly ? 5 : 3;   // a whole routine with other weapons beats one swing
    list = list.map((a, i) => ({ a, i })).sort((p, q) => rank(p.a) - rank(q.a) || p.i - q.i).map(x => x.a);
    out.push(...list);
  }
  const lam = flat.match(/can take (\d+) legendary action(?:s|\(s\))|Legendary Action Uses:\s*(\d+)/i);
  if (lam) h.ext.legendaryActions = +(lam[1] || lam[2]);
  const mon = { name: h.name, type: h.type, cr: h.cr, src: 'Custom', count: 1, hp: h.hp, AC: h.AC, saveBonus: h.saveBonus, ext: h.ext, actions: out.map(stripPriv) };
  if (spellbook) mon.ext.spellbook = spellbook;
  if (!mon.actions.length && !spellbook) notes.push('No usable actions found — add them in the editor.');
  if (!parsedBySection['lair actions'].length && /lair action/i.test(flat)) notes.push('Lair actions found but none could be converted.');
  if (parsedBySection.actions.some(a => a._noteExtra)) notes.push('Extra save-for-damage on hits is folded into the hit damage at its usual success rate.');
  mon._notes = notes;
  return mon;
}
function spellCtx(h, flat) {
  const dcm = flat.match(/spell save DC\s*(\d+)/i), hitm = flat.match(/([+-]\d+)\s*to hit with spell attacks/i);
  const abm = flat.match(/(?:spellcasting ability is|using|uses)\s*(Intelligence|Wisdom|Charisma)/i);
  const mod = h.mod(abm ? ABIL_NAMES[abm[1].toLowerCase()] : 'wis');
  const lvl = Math.max(1, +(h.cr.includes('/') ? 1 : h.cr));
  return { dc: dcm ? +dcm[1] : 8 + h.pb + mod, atk: hitm ? +hitm[1] : h.pb + mod, mod, lvl, cantripDice: lvl >= 17 ? 4 : lvl >= 11 ? 3 : lvl >= 5 ? 2 : 1 };
}
/* "The X summons 2 wolves that appear within 30 feet of it" (docs/ai-v2.md "Summons and companions"): when the creature named is one the
   official library (SRD_MONSTERS, loaded before this file) knows, the action makes it on the War Table (ext.summon; the plain export leaves
   it out). How many: a number, "a", "one"…, or dice (their average); where: "within N feet" (else 30); how long: the action's concentration and
   "up to"/"for N minute(s)" (else the fight); when it acts: "immediately after" it, else its own initiative. Anything else (a chance to
   arrive, a choice of creatures) is the note's to say */
const COUNT_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
function summonLibrary() { return typeof SRD_MONSTERS !== 'undefined' && Array.isArray(SRD_MONSTERS) ? SRD_MONSTERS : null; }   // a global of data/srd-monsters.js, when loaded
function libraryCreature(name) {
  const lib = summonLibrary();
  if (!lib) return null;
  const n = name.toLowerCase().replace(/\s+/g, ' ').trim();
  const tries = [n, n.replace(/ves$/, 'f'), n.replace(/ves$/, 'fe'), n.replace(/ies$/, 'y'), n.replace(/es$/, ''), n.replace(/s$/, '')];
  for (const t of tries) { const hit = lib.find(m => m.name.toLowerCase() === t); if (hit) return hit; }
  return null;
}
function readSummon(e, nm, notes) {
  const t = e.text;
  const m = t.match(/\b(?:summons?|calls? forth|conjures?|calls? in)\s+(?:up to\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+|an?|one|two|three|four|five|six|seven|eight)\s+([A-Za-z][A-Za-z' -]{1,40}?)(?=\s*(?:\(|,|\.|;|:|$|\b(?:that|which|who|to|in|into|within|at|near|and|of|from)\b))/i);
  if (!m) return null;
  const lib = libraryCreature(m[2]);
  if (!lib) return null;
  const got = parse(lib.text).monsters[0];
  if (!got) return null;
  const creature = JSON.parse(JSON.stringify(stripPriv(got)));
  (creature.actions || []).forEach((x, i) => { x.id = x.id || 's' + i; });
  if (creature.ext && creature.ext.spellbook) creature.ext.spellbook.spells.forEach((x, i) => { x.id = x.id || 'ss' + i; });
  const k = m[1].toLowerCase(), count = COUNT_WORDS[k] || (/d/.test(k) ? Math.max(1, Math.round(avgDice(cleanDice(k)))) : Math.max(1, parseInt(k, 10) || 1));
  const near = t.match(/\bwithin (\d+) (?:feet|ft)/i), dur = t.match(/\bfor (\d+|one|ten) (minutes?|rounds?|hours?)\b/i);
  const a = { name: nm.name, type: 'buff', target: 'self', targets: 1, buff: { duration: '1 round' }, condition: 'default', freq: nm.freq,
    ext: { range: 0, wtOnly: true, summon: { name: lib.name, count, near: near ? +near[1] : 30, turn: /immediately after|right after|on (?:its|the \w[\w ]*'s) initiative count/i.test(t) ? 'after' : 'roll', creature } } };
  if (/\bmagic(?:al(?:ly)?)?\b/i.test(t)) a.ext.magical = true;
  if (nm.conc) { a.ext.conc = true; a.ext.hold = nm.hold || 10; }
  else if (dur) { const n = /^\d/.test(dur[1]) ? +dur[1] : dur[1].toLowerCase() === 'ten' ? 10 : 1; a.ext.hold = Math.min(100, /^m/i.test(dur[2]) ? n * 10 : /^h/i.test(dur[2]) ? 100 : n); }
  const chance = t.match(/(\d+)\s*(?:percent|%)\s*chance/i);
  if (chance) a.ext.successChance = Math.max(0, Math.min(1, +chance[1] / 100));
  notes.push(`${nm.name}: summons ${count} × ${lib.name} (the War Table makes ${count > 1 ? 'them' : 'it'}; ${a.ext.summon.turn === 'after' ? 'acting right after it' : 'on its own initiative'}${a.ext.hold ? ', for ' + a.ext.hold + ' rounds' : ''}${chance ? ', a ' + chance[1] + '% chance' : ''}); the plain export leaves it out.`);
  return a;
}
function readSwallow(e, nm, attacks, notes) {
  const t = e.text;
  const bite = attacks.find(a => /bite/i.test(a.name) && a.type === 'atk') || attacks.find(a => a.type === 'atk');
  if (!bite) return null;
  const sz = t.match(/(Tiny|Small|Medium|Large|Huge)\s+or\s+smaller/i);
  const dig = damageParts(t.slice(t.search(/swallowed/i) >= 0 ? t.search(/swallowed/i) : 0));
  const thr = t.match(/takes?\s*(\d+)\s*damage or more on a single turn from a creature inside/i);
  const rdc = t.match(/DC\s*(\d+)\s*Constitution saving throw/i);
  const cap1 = t.match(/can have (?:only )?(\w+) (?:targets?|creatures?) swallowed/i);
  const a = JSON.parse(JSON.stringify(stripPriv(bite)));
  a.name = nm.name; a.freq = 'at will'; a.condition = 'default';
  delete a.ext.grapple; delete a.ext.wtOnly; delete a.riderEffect;
  a.ext.swallow = { maxSize: sz ? cap(sz[1].toLowerCase()) : 'Medium', digest: dig.length ? dig[0].dice : '2d6', capacity: cap1 && !isNaN(num(cap1[1])) ? num(cap1[1]) : 1 };
  if (thr && rdc) a.ext.swallow.regurgitate = { threshold: +thr[1], dc: +rdc[1], saveBonus: 0 };
  return a;
}
function stripPriv(a) { const o = {}; for (const k in a) if (k[0] !== '_') o[k] = a[k]; if (o.ext && !Object.keys(o.ext).length) delete o.ext; return o; }

function parse(text) {
  const blocks = splitBlocks(text);
  const monsters = [], skipped = [];
  for (const b of blocks) {
    try {
      const m = parseOne(b);
      // text with nothing of a statblock in it (no AC, hit points, ability scores, CR or actions) is not a creature: say so instead of adding an AC 10, 10 HP blank
      const nt = m._notes || [];
      if (!m.actions.length && ['No Armor Class found', 'No hit points found', 'Ability scores not found', 'No challenge rating found'].every(x => nt.some(n => n.indexOf(x) === 0))) {
        throw new Error("this doesn't look like a statblock (no Armor Class, Hit Points, ability scores, challenge rating or actions found)");
      }
      monsters.push(m);
    }
    catch (err) { skipped.push((b.split('\n')[0] || 'statblock') + ': ' + err.message); }
  }
  return { monsters, skipped };
}

root.StatblockParser = { parse, splitBlocks, _internals: { avgDice, cleanDice, damageMultiplier, areaInfo, saveInfo, spellAction } };
})(typeof window !== 'undefined' ? window : globalThis);
