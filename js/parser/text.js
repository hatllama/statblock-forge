/* STATBLOCK PARSER (see js/statblock-parser.js): small helpers and text clean-up: the shared word lists, dice, splitting a paste into statblocks.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});

const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
const TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead'];
const ABIL = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ABIL_NAMES = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, twice: 2, thrice: 3 };
const SECTION_RE = /^(traits|actions|bonus actions|reactions|legendary actions|lair actions|mythic actions|regional effects)\s*:?$/i;
/* a section heading, however the writer words it ("Special Abilities", "Reaction", "Legendary Actions (3/round):"), or null; `rest` is what follows it on
   the same line after a colon ("Legendary Actions (3/round): Lance (one Neural Lance attack); Phase (teleports up to 60 feet).") */
const SECTION_WORDS = { traits: 'traits', 'special traits': 'traits', 'special abilities': 'traits', 'special ability': 'traits', features: 'traits', passives: 'traits', 'passive abilities': 'traits', 'passive traits': 'traits',
  action: 'actions', actions: 'actions', 'bonus action': 'bonus actions', 'bonus actions': 'bonus actions', reaction: 'reactions', reactions: 'reactions', 'legendary action': 'legendary actions', 'legendary actions': 'legendary actions',
  'lair action': 'lair actions', 'lair actions': 'lair actions', 'mythic action': 'mythic actions', 'mythic actions': 'mythic actions', 'regional effect': 'regional effects', 'regional effects': 'regional effects' };
function sectionOf(line) {
  const l = dropMarks(line).replace(/^\u0007/, '').trim();
  const m = l.match(/^((?:special |passive |bonus |legendary |lair |mythic |regional )?(?:traits?|abilit(?:y|ies)|features|passives|actions?|reactions?|effects?))\s*(\([^()]{1,60}\))?\s*(?:[:.]\s*(.*))?$/i);
  if (!m) return null;
  const sec = SECTION_WORDS[m[1].toLowerCase()], rest = (m[3] || '').trim();
  if (!sec || (rest && !/:/.test(l.slice(m[1].length, l.length - rest.length)))) return null;
  // "Reaction: when hit, …" is an entry's text, not a heading: a line that goes on needs the plural
  if (rest && !/s$/i.test(m[1])) return null;
  return { sec, tag: m[2] || '', rest };
}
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
/* what a page's markup leaves in a paste (docs/ai-v2.md "Fanmade statblocks"): HTML tags and entities, Homebrewery's {{…}} blocks and "::", 5etools' {@tags},
   links, a wiki's or Reddit's backslashes. Only known tags go, so "HP < 10" stays. */
const HTML_TAGS = 'p|div|span|li|ul|ol|table|tr|td|th|thead|tbody|h[1-6]|b|i|em|strong|u|s|a|img|hr|sup|sub|small|big|font|center|section|article|blockquote|dl|dt|dd|code|pre|figure|figcaption|label|input|button';
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: '\u2014', ndash: '\u2013', minus: '-', times: '\u00d7', bull: '\u2022', hellip: '\u2026', frac12: '\u00bd', frac14: '\u00bc' };
function unmark(s) {
  if (/<[a-z/]/i.test(s)) s = s.replace(/<br\s*\/?>/gi, (m, off, whole) => {
      const row = whole.slice(whole.lastIndexOf('\n', off) + 1, off);
      return /^\s*\|/.test(row) ? ' ' : '\n';                            // inside a table's row it is a space
    }).replace(/<hr\s*\/?>|<\/(?:p|div|li|tr|h[1-6]|dt|dd|blockquote)>/gi, '\n').replace(/<li\b[^<>]*>/gi, '\n- ')
    .replace(new RegExp('</?(?:' + HTML_TAGS + ')(?:\\s[^<>]*)?/?>', 'gi'), '');
  if (s.indexOf('&') >= 0) s = s.replace(/&(#x?[0-9a-f]+|[a-z]+\d*);/gi, (m, e) => {
      if (e.charAt(0) !== '#') return ENTITIES[e.toLowerCase()] !== undefined ? ENTITIES[e.toLowerCase()] : m;
      const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return c > 31 && c < 65536 ? String.fromCharCode(c) : m;
    });
  if (s.indexOf('{') >= 0) s = s.replace(/\{@(\w+)(?: ([^{}]*))?\}/g, (m, k, v) => {
      const first = String(v || '').split('|')[0];
      if (k === 'hit') return (/^[+-]/.test(first) ? '' : '+') + first;
      if (k === 'h') return 'Hit: ';
      if (k === 'dc') return 'DC ' + first;
      if (k === 'recharge') return '(Recharge ' + (first && first !== '6' ? first + '-6' : '6') + ')';
      if (k === 'atk') return ({ mw: 'Melee Weapon Attack:', rw: 'Ranged Weapon Attack:', 'mw,rw': 'Melee or Ranged Weapon Attack:', ms: 'Melee Spell Attack:', rs: 'Ranged Spell Attack:', 'ms,rs': 'Melee or Ranged Spell Attack:' })[first] || first;
      return first;
    }).replace(/^\s*\{\{[^{}\n]*$/gm, '').replace(/^\s*\}\}\s*$/gm, '').replace(/\{\{[\w,:;#.%-]* ?([^{}\n]*)\}\}/g, '$1');
  return s.replace(/^\s*:+\s*$/gm, '').replace(/\s*::\s*/g, ' ').replace(/^\s*\\(?:page|column|pagebreak|columnbreak)\S*\s*$/gm, '')
    .replace(/!?\[([^\]\n]{0,120})\]\((?:https?:|\/|#|\.)[^()\s]*(?:\([^()\s]*\)[^()\s]*)?(?:\s+"[^"\n]*")?\)/g, '$1')
    .replace(/\\([#\-+.!()[\]|>~&'"])/g, '$1')
    .replace(/[\u2010\u2011]/g, '-').replace(/[\u200b-\u200d\ufeff\u00ad]/g, '')
    .replace(/(\d)?\s?\u00bd/g, (m, n) => (n || '') + ' 1/2').replace(/\u00bc/g, '1/4').replace(/\u215b/g, '1/8');
}
/* a feature's name set in bold or italics at the start of its line ("***Dragon's fortitude.*** …", "*   *Shrug it Off*: …") is a name however it is
   capitalised: it goes between two \u0006 marks, which parseBody reads and everything else drops (dropMarks) */
const EM = '(?:\\*\\*_|_\\*{2,3}|\\*{1,3}_?|_{1,3})';
const NAMED_RE = new RegExp('^([ \\t]*(?:[-\u2022*+][ \\t]+)?)' + EM + '(?=\\S)([^*_\\n]{1,90}?)' + EM + '(?:([.:])|(?=\\s))', 'gm');
const markNames = s => s.replace(NAMED_RE, (m, lead, name, after) => (after || /[.:!?]\)?$/.test(name)) ? lead + '\u0006' + name.trim() + '\u0006' + (after || '') + (after ? '' : ' ') : m);
const dropMarks = s => s.replace(/\u0006/g, '');

function normalize(text) {
  return markNames(unmark(String(text)
    .replace(/\r\n?/g, '\n').replace(/[\u2028\u2029\u0085\u000b\u000c]/g, '\n'))   // some page copies use line/paragraph separators
    // markdown from Homebrewery / GM Binder / 5etools exports
    .replace(/^\s*(?:>\s?)+/gm, '').replace(/^\s*#{1,6}\s*/gm, '').replace(/^\s*_{3,}\s*$/gm, '').replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, ''))
    .replace(/^\s*[*+]\s+(?=\S)/gm, '- ')
    .replace(/\*\*\*?|__/g, '').replace(/(^|\s)\*(?=\S)/gm, '$1').replace(/(\S)\*(?=\s|[.,:;]|$)/gm, '$1').replace(/\|/g, ' ')
    .replace(/(^|[\s(\u0006])_+(?=[^\s_])/gm, '$1').replace(/([^\s_])_+(?=[\s.,:;)\u0006]|$)/gm, '$1').replace(/\\([*_])/g, '$1')
    .replace(/^\s*[-•]\s+(?=[A-Z\u0006"])/gm, '\u0007')   // list bullets: a marker parseBody reads (options of an action)
    .replace(/[−‒–—](?=\s*\d)/g, '-')          // −1, –1 → -1 (minus signs before numbers)
    .replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2')             // Recharge 5–6 → 5-6
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\b([Hh]it)([Pp]oints?)\b/g, '$1 $2')      // ("its hitpoint maximum")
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
  return p.split('\n').map(l => { const m = TITLE_RE.exec(l.trim()); return m && !/[.:]$|\bor$/i.test(m[1]) && !/^(?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?: swarm of)?$/i.test(m[1]) ? m[1] + '\n' + m[2] : l; }).join('\n');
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


// the small words a name may hold after its first word; with the joiners of Italian, Spanish and French names ("Testa o Croce", "Lama e Fiore")
const SMALL = new Set(['of', 'the', 'a', 'an', 'and', 'or', 'to', 'in', 'on', 'with', 'from', 'by', 'at', 'for', 'its', 'de', 'du', 'o', 'e', 'y', 'et', 'di', 'da', 'del', 'della', 'la', 'le', 'il', 'lo',
  'it', 'his', 'her', 'their', 'your', 'my', 'me', 'you', 'over', 'under', 'into', 'through', 'without', 'against', 'upon', 'than', 'as', 'up', 'out', 'off', 'per', 'not', 'no', 'is', 'des', 'von', 'van', 'der', 'den', 'du']);

function stripPriv(a) { const o = {}; for (const k in a) if (k[0] !== '_') o[k] = a[k]; if (o.ext && !Object.keys(o.ext).length) delete o.ext; return o; }

Object.assign(KIT, { SIZES, ABIL, ABIL_NAMES, SECTION_RE, CONDITION_WORDS, CR_LIST, avgDice, round1, cap, num, cleanDice, profByCR, META_RE,
  splitBlocks, SMALL, stripPriv, TYPES, sectionOf, dropMarks });
})(typeof window !== 'undefined' ? window : globalThis);
