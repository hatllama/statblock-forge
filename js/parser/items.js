/* STATBLOCK PARSER (see js/statblock-parser.js): items (docs/ai-v2.md "Statblocks with items"). Which items a statblock says its creature has, item
   write-ups ("Name", then "Wondrous item, rare (requires attunement)") turned into entries the readers of traits and actions take, and the pattern
   library's wordings for what an item does. The catalog of known items is js/sheet-reader.js's; it is asked at run time, not when this loads.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { ABIL_NAMES, NUM_WORDS, CONDITION_WORDS, avgDice, round1, cap, num, cleanDice, dropMarks, META_RE, DAMAGE_TYPES, nameAndUsage, damageParts, saveInfo, areaInfo,
  TRAIT_PATTERNS, PATTERN_SLOT, spellAction, MAGIC_NAME } = KIT;

const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TYPE_ALT = DAMAGE_TYPES.join('|');
const typesIn = s => (String(s).toLowerCase().match(new RegExp('\\b(?:' + TYPE_ALT + ')\\b', 'g')) || []).filter((t, i, L) => L.indexOf(t) === i);
const CONDS = 'blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious';
const addTo = (ext, key, list) => { const have = ext[key] ? [].concat(ext[key]) : []; list.forEach(x => { if (have.indexOf(x) < 0) have.push(x); }); if (have.length) ext[key] = have; };

/* ---------- the items a statblock names ---------- */
const EQUIP_NAME = /^(?:(?:special|magic(?:al)?|attuned|unique|personal|carried) )?(?:equipment|items?|gear|possessions|belongings)(?: carried)?$/i;
/* gear with nothing magical about it: what it does is in the numbers and the attacks already */
const PLAIN_GEAR = new RegExp('^(?:\\d+ |an? |the |set of |pair of |suit of )*(?:[a-z\'’-]+ ){0,2}(?:club|daggers?|greatclub|handaxes?|javelins?|hammers?|mace|quarterstaff|staff|sickle|spears?|crossbow|darts?|shortbow|longbow|bow|sling|battleaxe|flail|glaive|greataxe|axe|greatsword|halberd|lance|longsword|sword|maul|morningstar|pike|rapier|scimitars?|shortswords?|trident|warhammer|war pick|whip|blowgun|net|musket|pistol|' +
  'padded|leather|armou?r|hide|shirt|scale mail|breastplate|half plate|ring mail|chain mail|splint|plate|plate mail|chain mail|shield|bolts?|arrows?|bullets?|quiver|wand|rod|orb|component pouch|pouch|holy symbol|spellbook|focus|kit|tools?|supplies|clothes|clothing|robes?|cloak|boots|rope|torch(?:es)?|rations|backpack|book|lantern|manacles|shackles|keys?|instrument|lute|flute|horn|natural armor|mage armor)(?: armou?r)?$', 'i');
/* magic items with no effect on a fight here: [the name, why] */
const IDLE_ITEMS = [
  [/\b(?:bag of (?:holding|tricks|beans|devouring)|handy haversack|portable hole|efficient quiver|robe of useful items)\b/i, 'it carries things'],
  [/\b(?:amulet of the planes|cubic gate|helm of teleportation|well of many worlds|plate armou?r of etherealness|oil of etherealness)\b/i, 'it would leave the plane the fight is on'],
  [/\b(?:helm|hat) of (?:comprehending languages|telepathy|disguise)\b|\bmedallion of thoughts\b|\bcrystal ball\b|\bring of (?:mind shielding|animal influence)\b|\bpotion of (?:mind reading|clairvoyance|animal friendship|comprehension)\b|\bphilter of love\b/i, 'talk, disguise and reading thoughts'],
  [/\b(?:amulet of proof against detection and location|cloak of nondetection|wand of (?:magic detection|enemy detection|secrets)|gem of seeing|lantern of revealing|eyes of (?:minute seeing|the eagle))\b/i, 'finding things and hiding from divination'],
  [/\b(?:ring|cloak|cap|necklace|potion|helm|mask) of (?:swimming|water walking|water breathing|the manta ray|adaptation|warmth|feather falling|jumping|ventilation|climbing)\b|\bdecanter of endless water\b|\bfolding boat\b|\bimmovable rod\b|\brope of climbing\b|\bgloves of (?:swimming and climbing|thievery)\b/i, 'travel, water and climbing'],
  [/\bgoggles of night\b/i, 'the darkvision it gives is in the Senses line'],
  [/\bglamou?red\b/i, 'only its looks change; its armor bonus is in the Armor Class'],
  [/\bbelt of (?:\w+ )?(?:giant strength|dwarvenkind)\b|\bgauntlets of ogre power\b|\bheadband of intellect\b|\bamulet of health\b|\b(?:manual|tome) of\b|\bioun stone of (?:insight|strength|agility|fortitude|intellect|leadership|mastery)\b/i, 'the ability score it gives is in the statblock\'s scores'],
  [/\b(?:wings of flying|winged boots|broom of flying|carpet of flying)\b/i, 'the flying speed it gives is in the Speed line'],
  [/\b(?:boots|cloak) of elvenkind\b/i, 'Stealth is in the Skills line'],
];
const idleItem = n => { const x = IDLE_ITEMS.find(([re]) => re.test(n)); return x ? x[1] : ''; };
const LIST_VERB = /\b(?:wears?|wields?|carr(?:y|ies)|holds?|bears?|possess(?:es)?|owns?|has|have|uses?|is (?:also )?(?:armed|equipped|outfitted) with|is (?:also )?attuned to|wearing|wielding|carrying|holding)\s+/i;
/* one phrase of such a list: its name, how many, and what is said beside it ("a +1 dagger that deals an extra 3 (1d6) fire damage") */
function itemPhrase(p) {
  let s = p.replace(/\([^)]*\)/g, ' ').replace(/[.;]\s*$/, '').trim(), qty = 1;
  const paren = (p.match(/\(([^)]*)\)/) || [])[1] || '';
  s = s.replace(/^(?:and|or|as well as|both|also)\s+/i, '');
  const q = s.match(/^(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?=[a-z])/i);
  if (q) { qty = num(q[1]) || 1; s = s.slice(q[0].length); }
  if (/^\d+$/.test(paren.trim())) qty = +paren;
  s = s.replace(/^(?:an?|the|his|her|its|their|some|several)\s+/i, '').replace(/^(?:(?:pair|set|suit|vial|flask|bottle)s? of)\s+/i, '').replace(/^magical (?:artifact|item|weapon)\s+/i, '')
    .replace(/\s+(?:that|which|with|disguised|whose|made|where|when|while|as|for|on (?:its|his|her))\b.*$/i, '').replace(/\s{2,}/g, ' ').trim();
  if (/^(?:unique |powerful |legendary |ancient |enchanted )?(?:magic(?:al)? )?(?:weapons?|items?|artifacts?|equipment)$/i.test(s)) return null;      // ("the crossblade Chalicar, a magic weapon")
  if (/\b(?:rolls?|saves?|saving throws?|bonus|(?:dis)?advantage|hit points?|damage|checks?|AC|statistics|in (?:its|his|her|their))\b/i.test(s)) return null;      // (what an item does, not an item)
  return s && s.length < 60 ? { name: s, qty, paren, said: p } : null;
}
const splitList = s => { const out = []; let d = 0, cur = ''; for (const w of s.split(/(,\s*(?:and\s+)?|\s+and\s+(?=(?:an?|the|his|her|its|their|two|three|four|five|\+?\d)\s?|[A-Z])|[()])/i)) { if (w === '(') d++; if (w === ')') d--; if (!d && w && /^(?:,|\s+and\b)/i.test(w)) { out.push(cur); cur = ''; } else cur += w || ''; } out.push(cur); return out.map(x => x.trim()).filter(Boolean); };
const COUNTED_RE = /\b(?:included|accounted for|factored|counted|calculated|reflected|in (?:its|his|her|their) statistics)\b/i;
/* what a statblock names: the "Special Equipment" entries (taken out of the traits; what else they say comes back as traits of their own), the Gear line,
   and the words beside the Armor Class. [{ name, qty, from: 'gear' | 'ac' | 'said', counted, said }] */
// "While the abyssal shard orbits his head, …": worn, said in the item's own way
const orbits = (s, of) => { const m = of && s.match(/^(?:While|As long as|When)\s+([^,]{3,60}),\s*/i); return m && /\b(?:orbits?|rests?|sits?|hangs?|floats?|is (?:worn|held|equipped|on|around|in))\b/i.test(m[1]) && m[1].toLowerCase().indexOf(callName(of.name).toLowerCase()) >= 0 ? cap1(s.slice(m[0].length)) : s; };
function itemsNamed(body, flat, acNote) {
  const out = [], add = (x, from, counted) => { if (!x) return; const k = x.name.toLowerCase(); const had = out.find(o => o.name.toLowerCase() === k); if (had) { if (from !== 'ac') had.from = from; return; } out.push(Object.assign(x, { from, counted })); };
  const extra = [];
  body.traits = body.traits.filter(e => {
    const nm = nameAndUsage(e.raw);
    if (!EQUIP_NAME.test(nm.name)) return true;
    let last = null;
    for (const s0 of sentences(e.text)) {
      const s = s0.replace(/^In addition to (?:its|his|her|their) [^,]{1,40}, (?=\S)/i, '').replace(/^[a-z]/, c => c.toUpperCase());
      const rule =/^(?:While|When|If|As long as|Whenever|Any|Each|Once|This|It|The [\w' -]+ (?:has|grants|gives)|Furthermore|In addition|After|Roll|As an?)\b/.test(s) || /^[^,]{0,40}\bhas (?:advantage|disadvantage|resistance|immunity|a [+])/i.test(s);
      const v = s.match(LIST_VERB);
      if (v && !rule) { splitList(s.slice(v.index + v[0].length).replace(/\b(?:and|,)?\s*(?:also )?(?:is attuned to|wears|wields|carries|has)\s+/gi, ', ')).forEach(p => { const x = itemPhrase(p); if (x) { add(x, 'said', COUNTED_RE.test(s)); last = x; } }); }
      else if (!v && !rule && !last) splitList(s).forEach(p => { const x = itemPhrase(p); if (x) { add(x, 'said', COUNTED_RE.test(s)); last = x; } });
      else {      // (the item the sentence speaks of: "this armor", "the shard", else the last one named)
        const w = s.match(/\b(?:this|the|its|his|her|that) (?:[\w'’-]+ )?(armou?r|shield|cloak|ring|amulet|staff|wand|rod|robe|sword|axe|bow|hammer|dagger|spear|mace|boots|gloves|gauntlets|belt|helm|crown|mask|orb|shard|stone)\b/i);
        const of = w && out.find(o => o.name.toLowerCase().indexOf(w[1].toLowerCase()) >= 0 || /^armou?r$/i.test(w[1]) && /\b(?:plate|mail|leather|scale|hide|breastplate|splint)\b/i.test(o.name)) || last;
        const left = of && s.match(/\bhas (\d+)(?: \([^)]*\))? charges?\b/i);
        if (left) { of.charges = +left[1]; continue; }      // ("The staff has 15 (3d4 + 8) charges remaining.")
        extra.push({ raw: of ? cap1(of.name) : nm.name, text: bareRule(orbits(s.replace(/^(?:Furthermore|In addition),?\s*/i, ''), of)), _gearOf: of ? of.name : '' });
      }
    }
    return false;
  });
  // rules said of one item, sentence by sentence, are one entry
  const joined = [];
  extra.forEach(e => { const l = joined[joined.length - 1]; if (l && l.raw === e.raw) l.text += ' ' + e.text; else joined.push(e); });
  joined.forEach(e => { if (/\d|advantage|resist|immun|critical|can't|attack|damage|sav(?:e|ing)/i.test(e.text)) { body.traits.push(e); const o = out.find(x => x.name === e._gearOf); if (o) o.told = true; } });
  const gl = flat.match(/(?:^|\n)\s*(?:Gear|Equipment|Items|Treasure)\b\s*:?\s+(?!Toss|Transfer)([A-Z+\d][^\n]*)/);
  if (gl && !/[.!?]\s+[A-Z]/.test(gl[1])) splitList(gl[1].replace(/\.\s*$/, '')).forEach(p => add(itemPhrase(p), 'gear', false));
  if (acNote) splitList(acNote).forEach(p => { const x = itemPhrase(p); if (x && !/\d{2}/.test(x.name)) add(x, 'ac', true); });
  return out;
}
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
/* sentences, without breaking at "ft." and the like */
function sentences(t) {
  const out = []; let cur = '';
  String(t).split(/(\.["”')]?\s+(?=["“(]?[A-Z\d•]))/).forEach((p, i) => { cur += p; if (i % 2 && !/\b(?:ft|vs|St|Mr|Mrs|Dr|lbs?|e\.g|i\.e)\.\s+$/.test(cur)) { out.push(cur.trim()); cur = ''; } });
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/* ---------- "you" into "it", and the conditions its wearer always meets taken off ---------- */
const WORN = "(?:wearing|holding|wielding|carrying|attuned to|bearing|using|donning|in possession of|you (?:wear|hold|wield|carry|are attuned to))";
const WORN_LEAD = new RegExp("^(?:While|When|As long as|If|For as long as|Whilst)\\s+(?:(?:you|it|he|she|they|the [\\w' -]+?|[A-Z][\\w'-]+(?: [A-Z][\\w'-]+)?)(?:'re| are| is|'s)?\\s+)?(?:both )?(?:(?:actively |also |already )?" + WORN + "|wears?|holds?|wields?|carr(?:y|ies)|bears?|(?:are |is )?attuned)\\b(?![^,]*\\b(?:and (?:you|it) (?:are|is|have|has|take|don't)|(?:hit|attack|raging|bloodied|below|fewer|no armor|not wearing))\\b)[^,]*,\\s*", 'i');
const WORN_TAIL = new RegExp("\\s*,?\\s*\\b(?:while|as long as|when)\\s+(?:(?:you|it)(?:'re| are| is)?\\s+)?(?:" + WORN + "|wears?|holds?|wields?|carr(?:y|ies))\\s+(?:and attuned to )?(?:it|this|the|these|them)\\b[^.,;]*", 'gi');
const bareRule = s => { const a = s.replace(WORN_LEAD, ''), b = a.replace(WORN_TAIL, '').trim(); return cap1(b.length > 12 || a.length < 13 ? b : a.trim()); };      // (never the whole sentence)
const KEEP = /^(?:can|can't|cannot|may|must|might|will|won't|would|could|should|shall|also|each|both|and|or|to|within|on|in|with|for|from|by|of|as|at|if|when|while|until|unless|that|who|is|was|had|did|against|into|onto|through|along|toward|towards|under|over|around|without|instead|again|so|because|but|than|after|before|first|next|the|a|an|this|these|has|does|becomes|takes|gains|makes|deals|regains|using|wearing|holding)$/i;
const ADVERB = /^(?:also|immediately|magically|instead|then|always|never|still|automatically|only|instantly|both|no longer|already|simply|merely|suddenly|now)$/i;
const verbS = w => { const l = w.toLowerCase(); if (l === 'have') return 'has'; if (l === 'are' || l === "aren't") return l === 'are' ? 'is' : "isn't"; if (l === 'were') return 'was'; if (l === 'do') return 'does'; if (l === "don't") return "doesn't"; if (l === "haven't") return "hasn't"; if (l === 'go') return 'goes';
  if (KEEP.test(w) || /ed$|ss$/.test(l) && !/^(?:miss|pass|possess|cross|press|toss|succeed|need|exceed|proceed|feed|bleed|shed)$/.test(l) || /^(?:hit|cast|put|wore|took|made|held|spent|chose|had|were)$/.test(l) && l !== 'hit' && l !== 'cast' && l !== 'put') return w;
  if (/(?:s|x|z|ch|sh)$/.test(l)) return w + 'es'; if (/[^aeiou]y$/.test(l)) return w.slice(0, -1) + 'ies'; return w + 's'; };
function third(t) {
  return String(t)
    // "While wearing these robes you have …": the comma the leads are found by; "These bracers give you …", "Upon donning the cloak, …"
    .replace(/^((?:While|When|As long as) (?:you(?:['’]re| are) )?(?:wearing|holding|wielding|carrying|attuned to) (?:this|the|these|it|them)\b[\w'’ -]{0,30}?) (?=you (?:have|gain|are|can|may|take|regain|add)\b)/i, '$1, ')
    .replace(/^Upon donning [^,.]{2,30}, /i, '').replace(/^These (?=[\w'’-]+(?: [\w'’-]+)? (?:gives?|grants?|provides?) )/, 'The ').replace(/\bnon-magical\b/gi, 'nonmagical')
    .replace(/\b[Yy]ou (?:will )?heal (?:for )?(?=[\dd+ ()]+ (?:hit points|HP)\b)/g, 'You regain ')
    .replace(/\b[Tt]he (?:wearer|wielder|bearer|attuned (?:creature|character|user|wearer)|user|holder|owner) of (?:this|the|these) [\w'’ -]{2,40}?(?=\s(?:can|has|have|gains?|is|are|takes?|may|must|regains?)\b)/g, 'it').replace(/\b[Tt]he (?:wearer|wielder|bearer|attuned (?:creature|character|user|wearer)|user|holder|drinker|owner)(['’]s)?\b/g, (m, p) => (p ? 'its' : 'it'))
    .replace(/\b[Yy]ou['’]re\b/g, 'it is').replace(/\b[Yy]ou['’]ve\b/g, 'it has').replace(/\b[Yy]ou['’]ll\b/g, 'it will').replace(/\b[Yy]ou['’]d\b/g, 'it would')
    .replace(/\b[Yy]ourself\b/g, 'itself').replace(/\b[Yy]ours\b/g, 'its').replace(/\b[Yy]our\b/g, 'its')
    .replace(/\b[Yy]ou((?: (?:also|immediately|magically|instead|then|always|never|ever|already|first|next|simply|successfully|still|automatically|only|instantly|both|now))*) ([A-Za-z']+)/g, (m, adv, w, off, all) => {
      if (/\b(?:hits?|against|targets?|attacks?|damages?|to|of|from|within|on|with|by|near|for|around|toward|towards|between|touch(?:es)?|sees?|toward|let|allows?|grants?|gives?|makes?|causes?|turns?|teleports?|lets?|behind|beside|and) $/i.test(all.slice(Math.max(0, off - 12), off)) && (KEEP.test(w) && !/^(?:can|can't|cannot|may|must)$/i.test(w) || /^(?:a|an|the|has|have|takes?)$/i.test(w) && !/^have$/i.test(w))) return 'it' + adv + ' ' + w;
      if (/\b(?:lets?|makes?|allows?|allowing|letting|making|causes?|causing|gives?|giving|grants?|granting|provides?|providing) $/i.test(all.slice(Math.max(0, off - 12), off))) return 'it' + adv + ' ' + w;
      return 'it' + adv + ' ' + verbS(w); })
    .replace(/\b[Yy]ou\b/g, 'it')
    .replace(/(^|[.!?]\s+)it(s?)\b/g, (m, a, s) => a + 'It' + s).replace(/\bit(?:s)? and regain\b/g, m => m)
    .replace(/\b(It|it) ((?:can )?[a-z]+s?) ([^.]{0,60}?) and (regain|gain|have|take|become|teleport|use|roll|hit|touch|speak|throw|press|cast|expend|deal)\b/g, (m, s, v, mid, w) => /^(?:can |may$|must$|might$|could$|would$|will$)/.test(v) ? m : `${s} ${v} ${mid} and ${verbS(w)}`);
}

/* ---------- an item's write-up ---------- */
const RARITY = '(?:(?:very )?rare|(?:un)?common|legendary|artifact|unique|mythic|rarity (?:varies|by [a-z ]+)|varies|unknown(?: rarity)?|none)';
const KIND = '(?:wondrous items?|weapons?|armou?r|rings?|rods?|staff|staves|wands?|potions?|scrolls?|shields?|ammunition|adventuring gear|instrument|poison|tattoo|amulet)';
const ITEM_META = new RegExp('^(?:' + KIND + '\\b(?:\\s*\\([^)]*\\))?[^.:!?]{0,60}?,\\s*' + RARITY + '\\b|' + RARITY + '\\s+(?:magic )?' + KIND + '\\b)[^.:!?]{0,120}$', 'i');
/* the write-ups in one block of a paste: { rest: the block without them, items: [{ name, meta, text }] } */
function cutItems(block) {
  const lines = block.split('\n'), plain = lines.map(l => dropMarks(l.replace(/^\u0007/, '')).trim());
  const heads = [];
  plain.forEach((l, i) => { if (i > 0 && ITEM_META.test(l) && plain[i - 1] && plain[i - 1].length < 70 && !/[.:;,]$/.test(plain[i - 1]) && !META_RE.test(plain[i - 1])) heads.push(i - 1); });
  if (!heads.length) return { rest: block, items: [] };
  // a statblock that starts after an item ends it
  const sb = []; plain.forEach((l, i) => { if (i > 0 && META_RE.test(l) && /,|\b(?:humanoid|undead|beast|fiend|giant|dragon|fey|construct|elemental|ooze|plant|monstrosity|aberration|celestial)\b/i.test(l) && plain[i - 1] && !/[.:]$/.test(plain[i - 1])) sb.push(i - 1); });
  const keep = lines.map(() => true), items = [];
  heads.forEach((s, k) => {
    const end = Math.min(heads[k + 1] === undefined ? lines.length : heads[k + 1], ...sb.filter(x => x > s), lines.length);
    for (let i = s; i < end; i++) keep[i] = false;
    items.push({ name: plain[s].replace(/[*_#]/g, '').trim(), meta: plain[s + 1], text: lines.slice(s + 2, end).filter(l => l.trim()).join('\n') });
  });
  return { rest: lines.filter((l, i) => keep[i]).join('\n').trim(), items };
}
/* what an item is called in a creature's text: "Garkagzul's Amulet", "Blade of Grass, +2" as "Blade of Grass" */
const callName = n => n.replace(/\([^)]*\)/g, '').replace(/,?\s*\+\s?\d\b|\b\+\s?\d\s*/g, '').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
const namesItem = (text, item) => { const c = callName(item.name); return c.length > 3 && new RegExp('\\b' + esc(c).replace(/['’]/g, "['’]?") + '\\b', 'i').test(text); };

const LIMIT_RE = /\b(?:can't|cannot|can not) (?:be used|be activated|be cast|use|do so|activate|cast|take|benefit|be|drink)\b[^.]*\b(?:until|again (?:for|before)|for (?:the next )?(?:\d+|one|a) (?:hours?|days?|week))\b[^.]*|\bonce (?:per|a|each|every) (?:day|long rest|short rest|dawn|week)\b|\b(?:until|before) (?:the next|the following|next) (?:dawn|dusk|sunset|midnight|day|morning)\b|\bregains? (?:the ability to|all|its|this|\d|expended)[^.]*\b(?:dawn|dusk|long rest|midnight)\b|\b(\w+) times? (?:per|a|each) (?:day|long rest)\b|\b(\w+)\/(?:day|long rest)\b/i;
/* the use limit a sentence states, as a tag for the entry's name ("(1/Day)", "(3/Short Rest)"), or '' */
function limitIn(s) {
  const m = s.match(LIMIT_RE);
  if (!m) return '';
  const times = s.match(/\b(\d+|once|twice|two|three|four|five|six) (?:times? )?(?:per|a|each|\/)\s*(?:day|long rest|dawn)\b/i) || s.match(/\b(two|three|four|five|six|\d+) times\b/i);
  const n = times ? ({ once: 1, twice: 2 })[times[1].toLowerCase()] || num(times[1]) || 1 : 1;
  return /\bshort\b/i.test(s) && !/\blong rest\b(?![^.]*short)/i.test(s) || /\bshort or long rest\b/i.test(s) ? `(${n}/Short Rest)` : `(${n}/Day)`;
}
const ACT_RE = /\b(?:use|uses|using|take|takes|taking|spend|spends|as|with|requires?) (?:an|its|a|one)?\s*(?:magic |utilize )?(bonus action|reaction|action)\b/i;
const DRINK_RE = /\b(?:when|if|after|upon|once) (?:it )?(?:drinks?|drinking|eats?|eating|consum(?:es?|ing)|quaff(?:s|ing)?|ingest(?:s|ing)?|imbib(?:es?|ing)|swallow(?:s|ing)?|appl(?:ies|ying))\b|^(?:drinking|eating|consuming) (?:this|the|it)\b|\bthe (?:creature|character) (?:who|that) drinks\b/i;
const HIT_RE = /^[A-Z][\w'’]+(?: [A-Z][\w'’]+)* (?:also )?deals? an? (?:extra|additional) |\bwhen(?:ever)? (?:this|the) (?:[a-z]+ )?(?:weapon|arrow|bolt|blade|sword|dagger|spear|javelin|ammunition) hits\b|\b(?:when(?:ever)?|if|each time|every time|once (?:per|on each of its) turns?,? (?:when)?|the first time) (?:it )?(?:hits?|scores? a critical|rolls? a (?:natural )?20|lands? a|makes? a successful|deals? damage|strikes?|damages?)\b|^On a (?:critical )?hit\b|\b(?:attacks?|hits?) (?:made )?with this (?:magic )?(?:weapon|sword|blade|axe|bow|dagger|staff|hammer|mace|spear)\b|\b(?:weapon|sword|blade|axe|bow|dagger|arrow|bolt|hammer|mace|spear|staff|it) (?:also )?deals? an? (?:extra|additional)\b|\b(?:and|also|it|weapon|this \w+) (?:deals?|inflicts?|does) (?:an? )?(?:extra |additional |bonus )[\dd+ ()]+|\bcreatures? (?:hit|struck|damaged) (?:by|with) (?:this|the|an attack)/i;
const RULE_RE = /\d+d\d+|\bDC\b|[+-]\d|\b(?:dis)?advantage\b|\bresistan|\bimmun|\bhit points?\b|\bspeed\b|\bdamage\b|\bAC\b|\bArmor Class\b|\bsaving throw|\bcasts?\b|\binvisib|\bteleport|\bcritical hit|\bcan't be\b|\b(?:charmed|frightened|poisoned|paralyzed|stunned|prone|restrained|blinded)\b|\bdarkvision\b|\bblindsight\b|\btruesight\b|\bconcentrat|\bre-?rolls?\b|\bsummon|\btemporary hit|\binitiative\b|\battacks? its target\b/i;
const OPENER = /^(?:When|Once|If|Upon being) (?:(?:it|this item|the [\w'’-]+) is |being )?(?:activated|opened|uncorked|unstoppered|triggered|used|shattered|detonated|blown|rung|ignited|squeezed)(?: (?:as an action|by it))?, /i;
const LORE_NAME =/^(?:sentien(?:ce|t)|personality|history|destroying|creating|curse[ds]?|random properties|base items?|proficiency|languages?|appearance|lore|origin|legend|price|cost|weight|crafting|subtype|kit|source|variant|tenets?|beneficial|detrimental|purpose|features \(gm\))\b/i;
/* an item's write-up as entries of the creature that has it: { traits, actions, 'bonus actions', reactions } of { raw, text, _gear }, its pool of charges,
   and notes. counted: the creature's numbers hold the item's bonuses already (a statblock); false: it was given by hand */
function itemEntries(item, counted) {
  const out = { traits: [], actions: [], 'bonus actions': [], reactions: [], notes: [], pool: null, name: callName(item.name) };
  const nm = out.name || item.name, consumable = /^(?:potion|scroll|poison)|\b(?:potion|elixir|philter|oil|draught|brew|bomb|grenade|pill|tonic|ointment|salve|dust|powder)\b/i.test(item.meta + ' ' + item.name) || /\bshattering (?:it )?on impact\b/i.test(item.text);
  // (a jar of 1d4 + 1 doses: as many uses)
  const ds = consumable && item.text.match(/\b(\d*d\d+(?:\s*\+\s*\d+)?|\d+|two|three|four|five|six) (?:doses|uses|pinches|applications)\b/i), doses = ds ? Math.max(1, Math.floor(/d/.test(ds[1]) && /\d/.test(ds[1]) ? avgDice(ds[1].replace(/\s/g, '')) : num(ds[1]) || 1)) : 1;
  const weaponWord = ((item.meta.match(/\(([^)]*)\)/) || [])[1] || '').replace(/\b(?:any|one|of|your|choice|a|an|or|\+\d|requires.*)\b/gi, ' ').trim();
  const isWeapon = /^weapon|\bweapon\b/i.test(item.meta) || /\bthis (?:magic )?(?:weapon|sword|blade|axe|bow|dagger|hammer|mace|spear)\b/i.test(item.text);
  // ("a Constitution saving throw (save DC 12)", "a Charisma saving throw with a DC of 15": said as every other save)
  const text = item.text.replace(/\bft\.(?=\s+[a-z])/g, 'feet')
    .replace(/\b(an? )?((?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) (?:saving throw|save))(?: \((?:save )?DC (?:of )?(\d+)\)|,? (?:with|against|at) (?:an? )?DC (?:of )?(\d+))/gi, (m, a, s, x, y) => `${a ? 'a ' : ''}DC ${x || y} ${s}`);
  // charges: "This staff has 10 charges", "The wand has 1d4 + 3 charges"
  const ch = text.match(/\b(?:has|have|holds?|contains?|with|starts? with)\s+(?:up to |a maximum of )?(\d*d\d+(?:\s*\+\s*\d+)?|\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty) (?:charges?|uses)\b/i);
  if (ch) {
    const n = /d/.test(ch[1]) ? Math.floor(avgDice(ch[1].replace(/\s/g, ''))) : num(ch[1]);
    if (n > 0) { out.pool = { name: nm, uses: n }; if (/d/.test(ch[1])) out.notes.push(`${nm}: ${n} charges (the average of ${ch[1]}).`); }
  }
  const all = [];
  let lore = '';
  const paras = text.split('\n').map(p => ({ b: /^\u0007|^\s*[-•*] /.test(p), t: dropMarks(p.replace(/^\u0007|^\s*[-•*] /, '')).trim() })).filter(p => p.t);
  let cur = null;
  const open = (sec, s, label, extra) => { cur = { sec, text: s, label: label || '', limit: '', cost: 0 }; Object.assign(cur, extra); all.push(cur); return cur; };
  for (const para of paras) {
    let label = '', t = para.t;
    const hd = t.match(/^([A-Z][A-Za-z'’ ,-]{1,44}?)(?:\s*\(([^)]{1,60})\))?\s*[.:]\s+(?=[A-Z])/);
    let headTag = '', headCost = 0;
    if (hd && hd[1].split(' ').length <= 6 && !/\b(?:is|are|has|have|can|you)\b/i.test(hd[1]) && !/^(?:The|This|It|While|When|If|You)\b/.test(hd[1])) {
      if (LORE_NAME.test(hd[1])) { if (/^curse/i.test(hd[1]) && RULE_RE.test(t)) out.notes.push(`${nm}: its curse isn't played.`); lore = hd[1]; continue; }
      label = hd[1].trim(); t = t.slice(hd[0].length); lore = ''; if (!para.b) cur = null;
      if (hd[2]) { headTag = limitIn(hd[2]) || (/recharge/i.test(hd[2]) ? `(${hd[2]})` : ''); const c = hd[2].match(/(\d+|one|two|three|four|five) charges?/i); if (c) headCost = num(c[1]); }
    } else if (lore && !para.b) lore = '';
    if (lore) continue;
    if (/^(?:\d+(?:\s*[-–]\s*\d+)?|d\d+)\s+\S/.test(t) && cur) { cur.table = true; continue; }      // a row of a random table
    if (para.b && cur && !label && !/^(?:You|While|As an?|When)\b/.test(t)) { cur.text += ' ' + third(t); continue; }
    if (!cur || !/^(?:On a|Make an? |The (?:target|creature|effect|spell)|If|Once|After|A creature|(?:Each|Any|All) (?:other )?creatures? (?:with)?in (?:the|that|its) |At the end of each of (?:its|their) turns|This (?:property|effect))\b/.test(t)) cur = null;
    // ("…, and you can also, as an action, …": two rules in one sentence)
    for (let s of sentences(t.replace(/,? and you can (?:also)?,?\s*(?=(?:as an? |use (?:an?|your) )(?:bonus )?(?:re)?action\b)/gi, '. You can '))) {
      if (/\bregains?\b[^.]*\b(?:charges?|expended|uses)\b|\b(?:expends?|uses?) (?:the|its|your)(?: [\w'’-]+){0,3} last charge\b|^On a (?:1|20), the (?:staff|wand|rod|ring|item|weapon)\b|\b(?:on|if|roll(?:s)?) a 1\b[^.]*\b(?:crumbles?|destroyed|ashes|turns?)/i.test(s) && !/\bhit points\b/i.test(s)) { if (cur && !out.pool && LIMIT_RE.test(s)) cur.limit = limitIn(s); continue; }
      let r = third(s);
      // a save its user makes ("You must also make a DC 15 Strength saving throw or be knocked prone"): nothing the target suffers
      if (cur && /^(?:But |However, )?You must (?:also |then )?(?:make|succeed)\b[^.]*\bDC \d+/i.test(s)) { out.notes.push(`${nm}: the save its user must make is left out.`); continue; }
      if (cur && cur.sec !== 'traits' && !cur.limit && !cur.cost && /^(?:The|This) [\w'’ -]{2,30}? (?:(?:is|are) (?:then |also )?(?:consumed|destroyed|used up|expended)|[^.]{0,30}? and is destroyed)\b(?![^.]*\b(?:unless|if)\b)/i.test(s)) cur.limit = '(1/Day)';
      if (cur && /\bready (?:again |for use )[^.]*\b(?:dawn|dusk|day)\b/i.test(s)) { cur.limit = cur.limit || '(1/Day)'; continue; }
      const costM = r.match(/\bexpends? (?:up to )?(\d+|one|two|three|four|five|six|seven|all|any number)(?: (?:of (?:its|the)|or more(?: of (?:its|the)?)?|to (?:\d+|\w+)))*\s*charges?\b|\b(?:costs?|uses?|expending|using|spend(?:s|ing)?) (\d+|one|two|three|four|five) charges?\b|\bexpends? (?:an?|1 or more) (?:of its )?charges?\b/i);
      const cost = costM ? num(costM[1] || costM[2]) || 1 : 0;
      if (/^[^.]*\b(?:has|holds?|contains?) (?:up to )?[\dd+ ]*\w* charges?\b/i.test(r) && !costM) { r = r.replace(/^[^.]*?\bcharges?\b(?:[^.,]*?,? (?:and|which)\s+)?/i, ''); if (!RULE_RE.test(r)) continue; }
      r = bareRule(r.replace(/\s*\bto expend [^.]{1,30}? charges?\b(?: (?:and|to)\b)?/i, ' to').replace(/\b(?:it (?:can|may) )?expends? [^.]{1,30}? charges? (?:to|and)\s+/i, m => /^it/i.test(m) ? 'It can ' : '').replace(/\bcan (casts|makes|teleports|becomes|gains|regains|forces)\b/i, (m, w) => 'can ' + w.replace(/s$/, '')));
      if (LIMIT_RE.test(s) && /^(?:Once|After|This property|It can(?:'t|not)|The [\w' ]+ can(?:'t|not)|You can(?:'t|not)|It has \w+ uses|When (?:it|this))/i.test(third(s)) && !ACT_RE.test(r) && !/\bre-?rolls?\b|\d+d\d+/i.test(r) && !/\bcasts?\b(?!\s*(?:it|this|that|again|one of these))/.test(r.replace(/\buntil\b.*/, ''))) {
        const lim = limitIn(s), t0 = cur || all[all.length - 1]; if (t0) { t0.limit = t0.limit || lim; t0.each = /\bthat spell\b/i.test(s); } continue; }
      const act = r.match(ACT_RE), drink = DRINK_RE.test(r) || consumable && !all.length && /^(?:It|A creature|For)\b/.test(r) && RULE_RE.test(r) && !act;
      const hit = !act && HIT_RE.test(r), cont = cur && /^(?:The (?:target|creature|effect|spell|wind|light|area|save|targets?|creatures?)|On a|Make an? |If|A (?:target|creature)|Each|It (?:must|takes)|They|Otherwise|During|For the duration|This (?:effect|spell|lasts)|These|Any|After|At the end|Until|When (?:the (?:duration|effect|spell)|this effect)|While (?:active|activated|transformed)|All|Creatures|(?:It|The \w+) (?:lasts|remains|disappears|also|then|ends))\b/i.test(r);
      if (cur && cur.table) continue;
      // what stops or limits what was just said: "If it takes damage, the property ceases to function until …"
      const prev = all[all.length - 1];
      if (!act && prev && !label && /\b(?:this|the|these|those) (?:property|effect|benefit|illusion|properties|benefits|bonus)\b/i.test(r) && !/\d+d\d+|\bDC\b/.test(r)) { prev.text += ' ' + r; continue; }
      // a weapon lit or woken by an action, then what its hits do: played as on for the whole fight
      if (hit && cur && cur.sec !== 'traits' && isWeapon && !RULE_RE.test(cur.text)) { all.splice(all.indexOf(cur), 1); out.notes.push(`${nm}: played as switched on for the whole fight.`); label = label || cur.label; cur = null; }
      if (hit && !(cur && cur.sec !== 'traits' && cont)) { open('traits', r, label, { hit: true, limit: headTag || limitIn(s), cost: cost || headCost }); label = ''; continue; }
      if (act || (drink && !cur)) {
        const slot = drink && !act ? 'bonus actions' : /bonus/i.test(act[1]) ? 'bonus actions' : /reaction/i.test(act[1]) ? 'reactions' : 'actions';
        // (what an action ends or repeats: "it can use an action to end the effect", "until it takes a Bonus Action to become visible again")
        if (act && cur && /\baction to (?:end|dismiss|stop|deactivate|repeat|speak the command word again|make a|try|attempt|free|extinguish|return|cause it to (?:fly|return|move)|become visible)\b|\bearly\b|^As part of the same\b|\b(?:until|ends if|ends when)\b[^.]*\baction\b/i.test(r)) { cur.text += ' ' + r; continue; }
        open(slot, r, label, { limit: headTag || limitIn(s), cost: cost || headCost, used: consumable }); label = ''; continue;
      }
      // "Pomegrenades can also be thrown up to 30 feet, exploding …": an action, though it doesn't say so
      if (!cur && /\bcan (?:also )?be (?:thrown|hurled)\b|^(?:It )?(?:can )?(?:throws?|hurls?) (?:the|this|a)\b/i.test(r)) { open('actions', r, label, { limit: headTag || limitIn(s), used: consumable || !isWeapon }); label = ''; continue; }
      // "When activated, it fires a 25 foot cone of energy." (what the area does comes after)
      if (!cur && !hit && OPENER.test(r)) { const o = r.replace(OPENER, ''); if (/^[^.]*\b(?:\d+[- ](?:foot|feet|ft)|creatures?|releas|fires?|burst|cloud|explo)/i.test(o)) { open('actions', cap1(o), label, { limit: headTag || limitIn(s), cost: cost || headCost, used: consumable }); label = ''; continue; } }
      // (in the paragraph of an activation, what follows is what it does, unless it says it holds whenever the item is worn)
      if (cur && (cont || cur.hit || cur.sec !== 'traits' && !(WORN_LEAD.test(third(s)) && /^It (?:gains?|has|have|is) (?:a|an|resistance|immun|advantage|\+)/i.test(r)))) { cur.text += ' ' + r; if (!cur.limit) cur.limit = limitIn(s); if (cost && !cur.cost) cur.cost = cost; continue; }
      if (cur && cur.sec !== 'traits' && /\bfor (?:1|one|10|ten|the next|\d+d\d+) (?:minutes?|hours?|rounds?)\b|\buntil\b/i.test(cur.text)) { cur.text += ' ' + r; continue; }
      if (/\bcasts?\b/i.test(r) && RULE_RE.test(r) && !/\b(?:when|whenever|if|each time|after) (?:it|a creature) casts?\b|\bspells? (?:it|cast)\b/i.test(r)) { open('actions', r, label, { limit: headTag || limitIn(s), cost: cost || headCost, used: consumable }); label = ''; continue; }
      if (!RULE_RE.test(r)) { cur = null; continue; }
      open('traits', r, label, { limit: headTag }); cur = null;
    }
  }
  // charges, and one thing to do with it that doesn't say what it costs: one each
  const does = all.filter(e => e.sec !== 'traits');
  if (out.pool && does.length === 1 && !all.some(e => e.cost || e.limit) && !/\bcharges? (?:\)|each|per)|\(\d charges?\)/i.test(does[0].text)) does[0].cost = 1;
  // names: the item's own, with the paragraph's heading, numbered when several have none
  let k = 0;
  const seen = {};
  for (const e of all) {
    let name = e.label ? `${nm}: ${e.label}` : nm;
    if (seen[name]) name = `${name}, ${++k + 1}`;
    seen[name] = true;
    const gear = { item: nm, pool: out.pool && e.cost ? out.pool.name : null, cost: e.cost || 0, hit: !!e.hit, weapon: weaponWord, isWeapon, counted };
    if (item.on && isWeapon) gear.on = item.on;      // given by hand: the attack it was put on
    if (/^ammunition|\((?:arrow|bolt|ammunition)/i.test(item.meta) || /^(?:arrows?|bolts?) of\b/i.test(nm)) gear.ammo = true;
    const lim = e.limit && !gear.pool ? ' ' + e.limit : e.used && !gear.pool ? ` (${doses}/Day)` : '';
    const spells = e.sec !== 'traits' ? spellsIn(e.text) : null;
    if (spells && spells.length) {
      const dc = (e.text.match(/\bDC (\d+)/) || [])[1], atk = (e.text.match(/([+-]\d+) (?:to hit|bonus)/i) || [])[1];
      spells.forEach(sp => out[e.sec].push({ raw: `${name}${spells.length > 1 ? ' ' : ''}${lim}`.trim(), text: '', _gear: Object.assign({}, gear, { spell: sp.name, level: sp.level, dc: dc ? +dc : 0, atk: atk ? +atk : null, cost: out.pool ? (sp.cost !== null ? sp.cost : e.cost) : 0, pool: out.pool && (sp.cost !== null ? sp.cost : e.cost) ? out.pool.name : null, each: !!e.each, many: spells.length, self: /\b(?:on|upon|targeting) itself\b/i.test(e.text), noConc: /\bno concentration\b|\bwithout (?:requiring |needing )?concentration\b|\b(?:doesn't|does not) require concentration\b/i.test(e.text) }) }));
      continue;
    }
    // the lead that says it takes an action is what the section says
    let tx = e.text.replace(/^(?:As an? (?:bonus |magic )?(?:action|reaction)|(?:It )?(?:can |may )?(?:use|take)s? (?:an?|its) (?:bonus |magic )?(?:action|reaction))(?: on its turn)?,?\s*(?:(?:to|and)\s+)?(?:it (?:can|may) )?(?:(?:speaks?|uses?) (?:the|its|this|a)[^,.]{0,30}? ?command word(?: and|,|, and| to)?\s*)?/i, m => '\u0001');
    // "When it drinks this potion, it has …": the drinking is the action
    tx = tx.replace(/^(?:When|If|After|Upon|Once) (?:it )?(?:drinks?|drinking|eats?|eating|consum\w+|quaff\w*|swallow\w*|imbib\w+)[^,.]{0,40},\s*/i, '').replace(/^[a-z]/, c => c.toUpperCase());
    if (tx.charAt(0) === '\u0001') { const b = tx.slice(1).replace(/^(?:it (?:can|may) )/i, ''); const w = b.match(/^([a-z']+)\b/); tx = /^(?:it|the|each|a|an|its)\b/i.test(b) || !w ? cap1(b) : 'It ' + verbS(w[1]) + b.slice(w[1].length); }
    out[e.sec].push({ raw: name + lim, text: tx.trim(), _gear: gear });
  }
  if (out.pool && !['actions', 'bonus actions', 'reactions', 'traits'].some(k => out[k].some(e => e._gear.pool))) { out.pool = null; out.notes = out.notes.filter(n => !/ charges \(the average/.test(n)); }
  return out;
}
/* the spells an activation casts: "cast fireball (save DC 15)", "cast one of the following spells: burning hands (1 charge), fireball (3 charges)" */
function spellsIn(t) {
  const SD = root.SpellData || {}, idle = root.SpellNoCombat || [], un = root.SpellUnmodelled || {};
  const list = t.indexOf('Spells: cast '), parts = (list >= 0 ? t.slice(list) : t).split(/\bcasts?\b/i);
  if (parts.length < 2) return null;
  const names = [];
  // each "cast" leads its own list ("… to cast cure wounds, or it can expend 4 charges to cast greater restoration")
  for (let i = 1; i < parts.length; i++) {
    const c = i > 1 ? parts[i - 1].match(/\bexpends? (\d+|one|two|three|four|five|six|seven) (?:of its )?charges? (?:to|and)\s*$/i) : null;
    spellsAfter(parts[i], SD, idle, un).forEach(s => { if (c && s.cost === null) s.cost = num(c[1]); if (!names.some(y => y.name === s.name)) names.push(s); });
  }
  return names;
}
function spellsAfter(txt, SD, idle, un) {
  const names = [];
  const src = txt.toLowerCase().replace(/’/g, "'").replace(/\*|_/g, '');
  const known = Object.keys(SD).concat(idle, Object.keys(un)).filter(n => n.length > 2);
  const hits = [];
  // a name counts where a list or the verb leads to it, never inside a sentence about something else
  known.forEach(n => { const re = new RegExp('(^|[\\s,:;(])' + esc(n) + '(?=$|[\\s,.;:()])', 'g'); let x; while ((x = re.exec(src))) hits.push({ n, at: x.index + x[1].length }); });
  hits.sort((a, b) => a.at - b.at || b.n.length - a.n.length);
  let end = -1;
  for (const x of hits) {
    if (x.at < end) continue;
    const before = src.slice(end < 0 ? 0 : end, x.at);
    if (end < 0 ? !/^\s*(?:the |a |an |either |one of |any |following |spells?|these |at will|[:,(\s\d]|from |it|that |[a-z]+ version of |of |its choice |by |expending |\([^)]*\) ?|using |its spell dc |spell attack bonus |with )*$/i.test(before) || before.length > 110 : !/^(?:'s)?\s*(?:spells?)?\s*(?:\([^)]*\)|as an? [\w -]{3,20} spell|at (?:its )?\w+(?:st|nd|rd|th)?[- ]level|using \d charges?)?\s*(?:[,;.]|\bor\b|\band\b|spells?|the|\bof\b|on itself|[-–—:]|\s|\d+ charges?|\(\d charges?\))*$/i.test(before) || before.length > 120) { if (end < 0) continue; break; }
    end = x.at + x.n.length;
    const after = src.slice(end, end + 70), cost = after.match(/^\s*(?:spell)?\s*(?:\([^)]*\)\s*)?\((?:[^)]*?\b)?(\d+|one|two|three|four|five|six|seven) charges?/), lv = after.match(/^\s*(?:spell)?[^.,;]{0,30}?\b(?:at |as an? )?(\d)(?:st|nd|rd|th)[- ]level\b/) || after.match(/^\s*(?:spell)?\s*\(?(?:at )?level (\d)/);
    if (!names.some(y => y.name === x.n)) names.push({ name: x.n, cost: cost ? num(cost[1]) : null, level: lv ? +lv[1] : 0 });
  }
  return names;
}
/* the entries of a write-up onto a body, before anything is read */
function giveEntries(h, body, item, counted, notes) {
  const g = itemEntries(item, counted), n = ['traits', 'actions', 'bonus actions', 'reactions'].reduce((s, k) => s + g[k].length, 0);
  if (g.pool) { h.ext.resources = h.ext.resources || {}; h.ext.resources[g.pool.name] = { uses: g.pool.uses, reset: 'lr' }; }
  // an ability score it sets: in a statblock's numbers already, not worked out for one given by hand
  const sc = !counted && String(item.text || '').match(/\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: score)? (?:is|becomes|changes to|equals) (\d\d)\b/i);
  notes.push(n ? `Carries ${g.name}: its write-up is read as entries of its own${g.pool ? `, with ${g.pool.uses} charges` : ''}.` : sc ? `Carries ${g.name}.` : `Carries ${g.name}: its write-up says nothing that matters in a fight.`);
  if (sc) notes.push(`${g.name}: makes its ${sc[1]} ${sc[2]}, which isn't worked out; change its attack bonus, damage, saves, AC or hit points on the sheet.`);
  g.notes.forEach(x => notes.push(x));
  // "Make a ranged attack … On a hit, the target takes 1d8 lightning damage": an attack of the holder's, at the bonus it says or the one its other attacks have
  const own = (body.actions.map(e => (e.text.match(/([+-]\d+) to hit|\bAttack(?: Roll)?:\s*([+-]\d+)/i) || [])).find(m => m[0]) || []), hit0 = own[1] || own[2] || h._ownHit;
  ['actions', 'bonus actions'].forEach(k => g[k].forEach(e => {
    const m = e.text.match(/\bmakes? an? (ranged|melee)? ?(weapon |spell )?attack\b(?: roll)?/i), h1 = e.text.search(/\bon a hit\b/i);
    if (!m || h1 < m.index || e._gear.spell) return;
    const pre = e.text.slice(0, h1), b = (pre.match(/([+]\d+)(?: to hit| bonus)?/) || [])[1] || hit0, ft = (pre.match(/(\d+) (?:feet|ft)/) || [])[1];
    if (!b) return;
    const far = m[1] ? /ranged/i.test(m[1]) : +ft > 10;
    e._said = e.text; e.text = `${far ? 'Ranged' : 'Melee'} ${/spell/i.test(m[2] || '') ? 'Spell' : 'Weapon'} Attack: ${b} to hit, ${far ? 'range' : 'reach'} ${ft || (far ? 30 : 5)} ft., one target. Hit: ${cap1(e.text.slice(h1).replace(/^on a hit,?\s*/i, ''))}`;
  }));
  for (const k of ['traits', 'actions', 'bonus actions', 'reactions']) g[k].forEach(e => { e._itemOf = g.name; body[k].push(e); });
  return g;
}
/* what of the write-ups nothing plays, one note per item with the words it is about, in place of a note per piece; and the rules that never matter in a fight
   are no loss: identifying, looks, travel, hours and days (IDLE_RULE) */
const IDLE_RULE = /\b(?:hours?|days?|weeks?|miles?|long rest|short rest|dawn|identify|languages?|telepath|Stealth|Perception|Investigation|Insight|Persuasion|Deception|Intimidation|Athletics|Acrobatics|Survival|Arcana|ability checks?|Hit Point maximum|breathe?|underwater|temperature|plane of existence|extradimensional|teleport circle|found|one-way|reopened|ounces?|vials?|ink|paint|telescop|lantern|boat|rope|vehicle|garment|Study action|Magic action to (?:end|remove|dismiss)|detect|locate|open(?:s|ed)?|lock(?:s|ed)?|weigh[st]?|pounds|cubic|gallons?|attuned|attunement|proficien|falls?|falling|jump|float|disguise|appearance|illusion|age|sleep|food|water|gp|spell slot|prepare)\b/i;
const FIGHT_RULE = /\bDC\b|\bdamage\b|\battack|\bAC\b|\bArmor Class\b|\bsaving throw|\bresistan|\bimmun|\bregains?\b[^.]*\bhit points\b|\bcritical\b|\bre-?rolls?\b|\bsummon|\btemporary hit|\bdrops to 0 hit points\b|\bunder its control|\bobeys?\b/i;
function gearNotes(gifts, body, notes) {
  for (const g of gifts) {
    const lost = [], text = {}; let idle = false;
    for (const k of ['traits', 'actions', 'bonus actions', 'reactions']) g[k].forEach(e => {
      // (a pattern took a clause of it: only what is left counts, and only the sentences that say a rule)
      text[nameAndUsage(e.raw).name] = !e._both ? e.text : sentences(e._rest).filter(s => FIGHT_RULE.test(s) && /^[^a-z]*[A-Za-z][^.]*\b[a-z]+s\b/.test(s) && !/\bbonus is in addition\b/i.test(s) && s.replace(/^\W+/, '').length > 25 || /\b(?:resistance|immunity) to\b/i.test(s)).join(' ');
    });
    for (let i = notes.length - 1; i >= 0; i--) {
      const m = notes[i].match(/^(?:Trait|Action|Bonus Action|Reaction|Bonus action) "([^"]+)"(?::| )?.*(?:isn't modelled|not modelled|nothing the simulator can model|left out|no combat number)/i) || notes[i].match(/^"([^"]+)" (?:is flavour text|brings in other creatures|has no effect in a fight|is movement only)/i) || notes[i].match(/^([^"]+): a save with no damage or condition/);
      if (!m || text[m[1]] === undefined) continue;
      const t = text[m[1]];
      notes.splice(i, 1);
      if (!t) continue;
      if (/is movement only|has no effect in a fight/.test(m[0]) || !FIGHT_RULE.test(t) && IDLE_RULE.test(t) || /\bevery \d+ (?:minutes|hours)\b/i.test(t)) { idle = true; continue; }
      const q = `"${t.length > 70 ? t.slice(0, 67).replace(/\s\S*$/, '') + '…' : t}"`;
      if (lost.indexOf(q) < 0) lost.unshift(q);
    }
    if (lost.length) notes.push(`${g.name}: not modelled: ${lost.join('; ')}.`);
    else if (idle) notes.push(`${g.name}: some of what it does is for outside a fight.`);
    const nth = new RegExp('^' + esc(g.name) + ', \\d+(?=:)');      // (which of its entries: nothing to a reader)
    notes.forEach((n, i) => { notes[i] = n.replace(nth, g.name); });
  }
}
/* one spell of an item's write-up, as an action (or a note); ctx: the holder's own spell numbers */
function gearSpell(e, slot, nm, ctx, notes) {
  const G = e._gear, SD = root.SpellData || {}, sp = SD[G.spell];
  if (!sp) {
    const why = (root.SpellUnmodelled || {})[G.spell];
    notes.push(why ? `${nm.name}: casts ${G.spell} (${why}).` : `${nm.name}: casts ${G.spell}, a spell with no combat effect.`);
    return null;
  }
  if (G.self && (sp.k === 'atk' || sp.k === 'debuff' || sp.k === 'save')) { notes.push(`${nm.name}: casts ${G.spell} on itself; not modelled.`); return null; }
  const own = G.dc ?Object.assign({}, ctx, { dc: G.dc, atk: G.atk !== null ? G.atk : G.dc - 8 }) : G.atk !== null ? Object.assign({}, ctx, { atk: G.atk }) : ctx;
  const freq = G.pool ? 'at will' : nm.freq;
  const a = spellAction(G.spell, sp, own, Object.assign({ freq }, G.level > (sp.L || 0) ? { atLevel: G.level } : {}));
  a.name = `${cap(G.spell)} (${G.item})`;
  a.actionSlot = sp.react ? 4 : slot;
  const L = G.level > (sp.L || 0) ? G.level : sp.L;
  a.ext = Object.assign({}, a.ext, { innateSpell: true, item: G.item }, L ? { innateLevel: L } : {}, G.pool ? Object.assign({ resource: G.pool }, G.cost > 1 ? { resourceCost: G.cost } : {}) : {});
  if (G.noConc) { delete a.ext.conc; delete a.concentration; }
  if (G.self && a.type === 'buff') a.target = 'self';
  return a;
}

/* ---------- what a hit with an item's weapon does ----------
   "When it hits a creature with this weapon, the target takes an extra 1d6 fire damage", "… must succeed on a DC 15 Constitution saving throw or be poisoned until …",
   "When it rolls a 20 …": onHit traits. Returns { traits, said, already } or null */
const LASTS = t => /\b(?:repeats? the sav|(?:make|makes|repeat) (?:a new|another|the) (?:saving throw|save)|saving throw at the (?:end|start) of each)/i.test(t) ? 'save' : /\buntil the start of (?:its|the target's|the creature's) next turn\b/i.test(t) ? 'startNext' : /\buntil the (?:end|start) of (?:its|the target's|the [\w']+) next turn\b|\bfor 1 round\b/i.test(t) ? 'next' : /\bminutes?|\bhours?/i.test(t) ? 'fight' : 'next';
const KINDS = 'aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead';
function hitRule(e, nm) {
  const t = e.text, G = e._gear || {}, out = [], said = [];
  const crit = /\brolls? a (?:natural )?20\b|\bcritical hit\b/i.test(t.split(/\btakes?\b|\bmust\b|\bdeals?\b/i)[0]);
  const turn = /\bonce (?:per|on each of its|a|each) turns?\b|\bfirst time\b[^.]*\bturn\b/i.test(t);
  const once = turn ? 'turn' : nm.freq !== 'at will' || G.pool ? 'day' : null;
  const mk = (cond, fx) => out.push(Object.assign({ name: nm.name, when: 'onHit', if: (crit ? [{ crit: true }] : []).concat(cond) }, once ? { once } : {}, { do: fx }));
  const kind = t.match(new RegExp('\\b(?:if|against|hits?)\\b[^.]{0,40}?\\b(?:an? )?((?:(?:' + KINDS + ')s?(?:, | or |, or an? | or an? | and )?)+)\\b', 'i'));
  const re = new RegExp('\\b(?:an? )?(?:extra|additional|bonus) (?:(\\d+) ?\\(([\\dd+\\-\\s]+)\\)|(\\d*d\\d+(?:\\s*\\+\\s*\\d+)?)|(\\d+))\\s*(?:points? of )?(?:(' + TYPE_ALT + ')\\b)?|\\b(?:takes?|deals?) (?:(\\d+) ?\\(([\\dd+\\-\\s]+)\\)|(\\d*d\\d+(?:\\s*\\+\\s*\\d+)?)) (' + TYPE_ALT + ') damage', 'gi');
  // on some hits only, and nothing here checks which ("If it hits a prone creature", "a Noble", "if it is in darkness"): not every hit, so not read
  if (!kind) {
    const first = t.split(/\bDC \d|\bmust\b/)[0].replace(/\bwhile (?:it is |it's |the [\w']+ is )?(?:on fire|ablaze|aflame|lit|active|activated|ignited|burning|in this form)\b/gi, '');
    const who = t.match(/\bhits? an? (?!(?:creature|target|foe|enemy|opponent|living creature|critical|natural|hostile creature|successful)\b)[\w'’-]+/i);
    const only = first.replace(/^(?:If|When(?:ever)?|While) (?:it|a creature|an attack|this [\w']+)\b/i, '').match(/\b(?:if(?! the (?:attack|target) (?:hits|fails))|while|against|unless|provided|as long as|instead)\b/i);
    if (who || only) return null;
  }
  // "any time it hits a creature with a melee attack": melee (or ranged) hits only
  const how = G.isWeapon ? null : t.match(/\bhits?\b[^.,]{0,40}?\b(?:with|using) (?:an? |its )?(melee|ranged)\b/i);
  const reach = how ? [/melee/i.test(how[1]) ? { melee: true } : { ranged: true }] : [];
  const parts = []; let m;
  while ((m = re.exec(t))) { if (!/\bdamage\b/i.test(t.slice(m.index, m.index + m[0].length + 30))) continue; const dice = cleanDice(m[2] || m[3] || m[4] || m[7] || m[8]); parts.push({ dice, type: (m[5] || m[9] || '').toLowerCase(), at: m.index }); if (parts.length > 1) break; }
  const sv = /\bDC \d+/.test(t) ? saveInfo(t) : null;
  const savePos = t.search(/\bDC \d+/);
  const slay = [];
  parts.slice(0, 1).forEach(p => {
    const bySave = sv && sv.ab && savePos >= 0 && savePos < p.at && /\bmust\b/i.test(t.slice(0, p.at));
    if (kind) { slay.push({ types: kind[1].toLowerCase().match(new RegExp(KINDS, 'g')), dice: p.dice }); said.push(`+${p.dice}${p.type ? ' ' + p.type : ''} damage against ${kind[1].trim().replace(/,? (?:or|and)$/, '')} creatures`); return; }
    if (bySave) { mk([], [{ damage: { dice: p.dice, type: p.type || undefined, save: { ability: sv.ab, dc: sv.dc, half: /\bhalf\b/i.test(t) } } }]); said.push(`${p.dice}${p.type ? ' ' + p.type : ''} damage on a failed DC ${sv.dc} save`); }
    else { mk([], [{ extraDamage: p.type ? { dice: p.dice, type: p.type } : { dice: p.dice } }]); said.push(`+${p.dice}${p.type ? ' ' + p.type : ''} damage`); }
  });
  const cm = t.match(new RegExp('\\b(?:be|is|becomes?|become|and is|knocked|the) (blinded|charmed|deafened|frightened|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)\\b', 'i'));
  if (cm && sv && sv.ab && !kind) { const c = cap(cm[1].toLowerCase()), L = LASTS(t); mk([], [{ condition: Object.assign({ name: c, save: { ability: sv.ab, dc: sv.dc } }, c === 'Prone' ? {} : { lasts: L }) }]); said.push(`${c} on a failed DC ${sv.dc} save`); }
  const pu = t.match(/\b(?:pushed|knocked|thrown|flung) (?:back |up to |away )*(\d+) (?:feet|ft)/i);
  if (pu && !kind) { mk([], [{ push: Object.assign({ ft: +pu[1] }, sv && sv.ab ? { save: { ability: sv.ab, dc: sv.dc } } : {}) }]); said.push(`pushed ${pu[1]} ft${sv && sv.ab ? ' on a failed save' : ''}`); }
  const hl = t.match(/\b(?:it|and) (?:also )?regains? (?:(\d+) ?\(([\dd+\-\s]+)\)|(\d*d\d+(?:\s*\+\s*\d+)?|\d+)) hit points/i);
  if (hl && !kind) { mk([], [{ heal: { n: cleanDice(hl[2] || hl[3]), to: 'self' } }]); said.push(`regains ${cleanDice(hl[2] || hl[3])} hit points`); }
  out.forEach(x => { x.if = x.if.concat(reach); if (!x.if.length) delete x.if; });
  // (undefined keys would be saved as nothing and checked as something)
  out.forEach(x => x.do.forEach(d => { if (d.damage && d.damage.type === undefined) delete d.damage.type; if (d.damage && !d.damage.save.half) delete d.damage.save.half; }));
  return out.length || slay.length ? { traits: out, slay, said: (crit ? 'on a critical hit, ' : '') + said.join('; ') + (once === 'turn' ? ', once a turn' : once ? ', once a day' : ''), crit } : null;
}

/* ---------- the wordings of what an item gives its wearer (the pattern library, js/parser/patterns.js) ---------- */
const SUB = "(?:it|he|she|they|the [\\w'’ -]+?|[A-Z][\\w'’-]+(?: [A-Z][\\w'’-]+)?)";
const p = (s, f) => new RegExp(s.replace(/SUBJ/g, SUB), f || 'i');
/* a clause that isn't always on: it starts with a condition, or it ends */
const sentenceAt = (t, i, len) => { const st = t.lastIndexOf('. ', i) + 1, en = t.indexOf('.', i + (len || 1) - 1); return { from: st ? st + 1 : 0, s: t.slice(st ? st + 1 : 0, en < 0 ? undefined : en) }; };
const OTHERS = /\b(?:creatures?|all(?:y|ies)|enem(?:y|ies)|targets?|skeletons?|minions?|familiar|mount|illusion|duplicate|wall|section|door|object|these|those|others?|undead|beasts?|to gain this benefit)\b/i;
/* whose is it: the clause's subject must be the creature itself ("Friendly creatures within 5 feet of the wintertouched have …" is not) */
const itself = (P, m) => {
  const { from, s } = sentenceAt(P.text, m.index, m[0].length);
  const subj = (P.text.slice(from, m.index) + m[0]).split(/\b(?:has|have|gains?|grants?|gives?|is|are|can't|cannot|speed)\b/i)[0];
  if (OTHERS.test(subj)) return false;
  if (P.h._gearNow || /^\s*(?:it|he|she|they|its|his|her)\b/i.test(subj.replace(/^.*[,;]\s*(?:and\s+)?/, ''))) return true;
  const own = String(P.h.name || '').toLowerCase().split(/[^a-z'’]+/).filter(w => w.length > 2 && w !== 'the');
  return !subj.trim() || !/\bthe [\w'’ -]+$|^[A-Z]/.test(subj.trim()) || own.some(w => subj.toLowerCase().indexOf(w) >= 0) || !s;
};
// part: only the clause up to the next comma counts ("a +1 bonus to AC, it has Advantage on saves against …")
const sometimes = (P, m, part) => !itself(P, m) ||/\b(?:while|when|whenever|if|until|for (?:\d|one|an?|the next|each|every)|during|once|as long as|instead|against|only|choose|chosen|each creature|allies)\b/i.test((part ? P.text.slice(sentenceAt(P.text, m.index, m[0].length).from, m.index + m[0].length) + P.text.slice(m.index + m[0].length).split(/[.,;]/)[0] : sentenceAt(P.text, m.index, m[0].length).s).replace(/\bwhile leaving\b/i, ''));
/* damage types in "all damage except force and psychic", "acid, cold and nonmagical slashing damage" */
const resistIn = (txt, after) => {
  if (!/^all\b/i.test(txt)) return typesIn(txt);
  const ex = String(after || '').match(/^,? (?:except|other than|but)(?: for)? ([a-z, ]+)/i), not = ex ? typesIn(ex[1]) : [];
  return DAMAGE_TYPES.filter(t => not.indexOf(t) < 0);
};
const typeWords = L => (L.length === DAMAGE_TYPES.length ? 'all' : L.length > DAMAGE_TYPES.length / 2 ? 'all but ' + DAMAGE_TYPES.filter(t => L.indexOf(t) < 0).join(', ') : L.join(', '));
const GIVES = "(?:has|have|gains?|grants?(?: it)?|is granted|gives?(?: it)?)";
const selfBuff = (P, buff, ext) => P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: P.nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'buff', target: 'self',
  buff, ext: Object.assign({ range: 0 }, ext), _cost: P.nm.cost });
TRAIT_PATTERNS.push(
  { id: 'item-resist', kind: 'defence', where: ['trait'], both: true, re: p("\\bSUBJ (?:also )?" + GIVES + "(?: (?:an?|immunity) [^.;]{4,60}?,? and)? resistance to ((?:(?:all|nonmagical) )?[a-z][a-z, ]*? damage(?: and [a-z]+ damage)?)"),
    apply(m, P) {
      if (sometimes(P, m)) return false;
      const t = resistIn(m[1], P.text.slice(m.index + m[0].length));
      if (!t.length) return false;
      if (/nonmagical/i.test(m[0] + P.text.slice(m.index + m[0].length, m.index + m[0].length + 40))) {      // (from weapons that aren't magical)
        const w = t.filter(x => /bludgeoning|piercing|slashing/.test(x)); if (!w.length) return false;
        addTo(P.h.ext, 'resist', w.map(x => 'nonmagical ' + x)); return `resistance to nonmagical ${w.join(', ')} damage (War Table).`;
      }
      addTo(P.h.ext, 'resist', t); return `resistance to ${typeWords(t)} damage (War Table).`;
    } },
  { id: 'item-immune', kind: 'defence', where: ['trait'], both: true, re: p("\\bSUBJ (?:is|are|(?:has|have|gains?) immunity) (?:also )?(?:immune )?to ([a-z][a-z, ]*? damage)(?:[^.]*?\\b(?:the|being) ((?:(?:" + CONDS + ")(?:, | and |, and )?)+) conditions?)?"),
    apply(m, P) {
      const t = typesIn(m[1]);
      if (sometimes(P, m) || !t.length) return false;
      addTo(P.h.ext, 'immune', t);
      const c = (m[2] || '').match(new RegExp(CONDS, 'g')) || []; if (c.length) addTo(P.h.ext, 'condImmune', c.map(cap));
      return `immune to ${t.join(', ')} damage${c.length ? ` and to being ${c.join(', ')}` : ''} (War Table).`;
    } },
  { id: 'item-cond-immune', kind: 'defence', where: ['trait'], both: true,
    re: new RegExp("\\b(?:immune to|(?:can't|cannot|can not) (?:be|become)|immunity to) (?:being |the |becoming |effects that would make it )?((?:(?:" + CONDS + ")(?:, or |, and |, | and | or )?)+)(?! (?:target|creature)| by (?:it|the)| by [\\w-]+-based)(?! ?(?:or )?(?:damaged|harmed|hurt)\\b)", 'i'),      // ("can't be blinded or damaged by sand-based attacks")
    apply(m, P) {
      const c = m[1].match(new RegExp(CONDS, 'gi')).map(x => cap(x.toLowerCase()));
      if (sometimes(P, m) || OTHERS.test(P.text.slice(Math.max(0, P.text.lastIndexOf('. ', m.index)), m.index))) return false;
      addTo(P.h.ext, 'condImmune', c); return `can't be ${c.join(', ')} (War Table).`;
    } },
  { id: 'item-ac-saves', kind: 'defence', where: ['trait'], both: true, re: p("\\b(?:SUBJ " + GIVES + "|with) (?:an? )?(?:magical |additional )?\\+(\\d)(?: bonus| modifier)? to (?:its |all )?(AC|Armor Class|saving throws|all saving throws)(?:(?:,| and|, and) (?:to )?(?:its )?(?:all )?(AC|Armor Class|saving throws))?|\\b(AC|Armor Class) and saving throws are increased by (\\d)"),
    apply(m, P) {
      if (sometimes(P, m, true)) return false;
      const n = +(m[1] || m[5]), w = (m[2] || '') + ' ' + (m[3] || '') + ' ' + (m[4] ? 'AC saving' : ''), ac = /AC|Armor/i.test(w), sv = /sav/i.test(w), G = P.h._gearNow;
      if (G && G.counted === false) { if (ac) P.h.AC += n; if (sv) Object.keys(P.h.ext.saves || {}).forEach(k => { P.h.ext.saves[k] += n; }); return `+${n} to ${[ac && 'AC', sv && 'saving throws'].filter(Boolean).join(' and ')}.`; }
      const up = sv ? raiseSaves(P.h, n, COUNTED_RE.test(P.text) || !G) : [];
      return `${ac ? 'its Armor Class counts it already' : ''}${ac && sv ? '; ' : ''}${sv ? (up.length ? `+${n} on its ${up.map(x => x.toUpperCase()).join(', ')} saves` : 'its saving throws count it already') : ''}.`;
    } },
  { id: 'item-one-save', kind: 'defence', where: ['trait'], both: true, re: p("\\bSUBJ " + GIVES + " (?:an? )?\\+(\\d)(?: bonus)? to (?:its |all )?((?:(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?:, and |, | and )?)+) (?:saving throws|saves)\\b(?! (?:against|to|made))"),
    apply(m, P) {
      if (sometimes(P, m, true)) return false;
      const G = P.h._gearNow, n = +m[1], abs = m[2].match(/Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma/gi).map(x => x.slice(0, 3).toLowerCase());
      if (!G) return false;
      if (G.counted === false) { abs.forEach(k => { P.h.ext.saves[k] += n; }); return `+${n} to its ${abs.map(x => x.toUpperCase()).join(', ')} saves.`; }
      const up = raiseSaves(P.h, n, COUNTED_RE.test(P.text), abs);
      return up.length ? `+${n} on its ${up.map(x => x.toUpperCase()).join(', ')} saves.` : 'its saving throws count it already.';
    } },
  { id: 'item-damage-type', kind: 'attack', where: ['trait'], both: true, re: new RegExp('\\b(?:deals?|does|inflicts?) (' + TYPE_ALT + ')(?: damage)?,? (?:instead of|rather than) (?:its |the )?(?:normal |usual )?(?:' + TYPE_ALT + '|damage)', 'i'),
    apply(m, P) {
      const G = P.h._gearNow;
      if (!G || !G.isWeapon || /\b(?:(?:can|may) (?:choose|have|make)|when|while|if|for \d|until|once|critical)\b/i.test(sentenceAt(P.text, m.index, m[0].length).s)) return false;
      P.h._gearType = (P.h._gearType || []).concat([{ G, type: m[1].toLowerCase() }]);
      return `its attacks deal ${m[1].toLowerCase()} damage.`;
    } },
  { id: 'item-ac-base', kind: 'defence', where: ['trait'], both: true, re: /\b(?:its )?(?:base )?(?:AC|Armor Class) (?:is|becomes|equals) (\d+) ?(?:\+|plus) (?:its )?Dex(?:terity)? modifier/i,
    apply(m, P) {
      const G = P.h._gearNow, n = +m[1] + (P.h.mod ? P.h.mod('dex') : 0);
      if (!G) return false;
      if (G.counted !== false) return 'its Armor Class counts it already.';
      if (n > P.h.AC) P.h.AC = n;
      return `Armor Class ${P.h.AC}.`;
    } },
  { id: 'item-weapon-bonus', kind: 'attack', where: ['trait'], both: true, re: p("\\b(?:SUBJ )?(?:" + GIVES + "|adds?|with|is|receives?) (?:an? )?\\+(\\d)(?: magical| magic)?(?: bonus| modifier)? (?:to|on) (?:the |its |all )*(?:to )?(?:attacks?|hit)(?: rolls?)?(?:,? and(?: to)? (?:its )?damage(?: rolls?)?)?(?: (?:it makes|made))?(?: (?:with|using)[^.,]*)?|\\b(?:" + GIVES + ") an? \\+(\\d) bonus to damage rolls (?:it makes |made )?(?:with|using)[^.,]*"),
    apply(m, P) {
      const G = P.h._gearNow;
      if (!m[1]) m[1] = m[2];
      if (!G || !G.isWeapon && !/\b(?:with|using)\b/i.test(m[0]) || /\bunarmed\b|\bspell/i.test(m[0])) return false;
      P.h._gearBonus = (P.h._gearBonus || []).concat([{ G, n: +m[1], hit: /attack/i.test(m[0]), dmg: /damage/i.test(m[0]) }]);
      return G.counted === false ? `+${m[1]} on its attacks with it; it is a magic weapon.` : 'its attacks count the bonus already; it is a magic weapon.';
    } },
  { id: 'item-spell-bonus', kind: 'attack', where: ['trait'], both: true, re: /\+(\d) bonus to (?:its )?(?:(?:AC|Armor Class), saving throws,? and )?(?:spell attack rolls|spell save DC|spell attack and damage|(?:the )?saving throw DCs?)[^.]*|\bspell save DC and spell attack bonus (?:each |both )?increase by (\d)/i,
    apply(m, P) {
      const G = P.h._gearNow, dc = /\bDC/i.test(m[0]), atk = /attack/i.test(m[0]); if (!m[1]) m[1] = m[2];
      if (!G) return false;
      if (G.counted === false) { P.h._gearSpell = { n: +m[1], dc, atk }; return `+${m[1]} to its ${[atk && 'spell attacks', dc && 'spell save DC'].filter(Boolean).join(' and ')}.`; }
      return 'its spell numbers count the bonus already.';
    } },
  { id: 'item-speed', kind: 'movement', where: ['trait'], both: true,
    re: p("\\bSUBJ (?:also )?" + GIVES + " an? (?:magical )?(flying|swimming|climbing|burrowing|fly|swim|climb|burrow|walking) speed (?:of (\\d+) (?:feet|ft)|equal to its (?:walking |base )?(?:walking )?speed)|\\b(?:its|[A-Z][\\w'’-]+'s) (?:walking |base |movement )*speed (?:increases by|is increased by) (\\d+) (?:feet|ft)|\\bits (?:walking |base )?speed (becomes (\\d+)|is doubled|doubles)"),
    apply(m, P) {
      const x = P.h.ext;
      if (sometimes(P, m)) return false;
      const ft = m[3] ? (x.speed || 30) + +m[3] : m[5] ? Math.max(x.speed || 30, +m[5]) : m[4] ? (x.speed || 30) * 2 : 0;
      const G = P.h._gearNow;
      if (ft) { if (G && G.counted === false) { x.speed = ft; return `its speed is ${ft} ft.`; } return 'its Speed line counts it already.'; }
      const kind = m[1].toLowerCase().replace(/^(fly|swim|climb|burrow|walk)\w*$/, '$1').replace(/^swimm$/, 'swim'), n = m[2] ? +m[2] : x.speed || 30, key = kind === 'walk' ? 'speed' : kind;
      if ((x[key] || 0) >= n) return `its Speed line has the ${kind} speed already.`;
      x[key] = n; return `a ${kind} speed of ${n} ft.`;
    } },
  { id: 'item-senses', kind: 'sense', where: ['trait'], both: true, re: p("\\bSUBJ (?:also )?" + GIVES + " (darkvision|blindsight|truesight|tremorsense) (?:out )?(?:to (?:a range of )?|with a range of |of )?(\\d+) (?:feet|ft)"),
    apply(m, P) {
      if (sometimes(P, m)) return false;
      const k = { darkvision: 'dark', blindsight: 'blind', tremorsense: 'tremor', truesight: 'truth' }[m[1].toLowerCase()], s = P.h.ext.senses = P.h.ext.senses || {};
      s[k] = Math.max(s[k] || 0, +m[2]); if (k === 'blind') P.h.ext.blindsight = true;
      return `${m[1].toLowerCase()} ${m[2]} ft.`;
    } },
  { id: 'item-displace', kind: 'defence', where: ['trait'], re: p("^(?:(?:any |all )?(?:creatures have disadvantage on )?attack rolls against (?:it|SUBJ) (?:have|are made (?:with|at)) disadvantage|creatures have disadvantage on attack rolls against SUBJ|[^.]*\\billusion\\b[^.]*\\b(?:any|each|every|other) creatures? (?:to have |has |have )disadvantage on attack rolls against it)(?=[.,;]|$)"),
    apply(m, P) {
      if (/\b(?:ranged|spell|melee) attack/i.test(m[0])) return false;
      P.action({ name: P.nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Is attacked with Disadvantage' }, ext: { range: 0 } });
      return `attack rolls against it have Disadvantage${/\btakes? damage\b|\bincapacitated\b/i.test(P.text) ? '; what stops that for a while isn\'t played' : ''}.`;
    } },
  { id: 'item-magic-saves', kind: 'defence', where: ['trait'], re: p("^SUBJ " + GIVES + " advantage on (?:all )?saving throws against (?:spells|magic)(?: and (?:other )?magical effects)?\\.?$"),
    apply(m, P) {
      P.action({ name: P.nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0, vsMagic: true } });
      return 'Advantage on saves against spells.';
    } },
  { id: 'item-all-saves', kind: 'defence', where: ['trait'], both: true, re: p("^SUBJ " + GIVES + " advantage on (?:all )?(?:its )?saving throws(?=\\.|$)"),
    apply(m, P) {
      if (!itself(P, m)) return false;
      P.action({ name: P.nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0 } });
      return 'Advantage on every saving throw.';
    } },
  { id: 'item-invisible', kind: 'defence', where: ['action', 'bonus'], re: p("^(?:SUBJ (?:can |may )?(?:turns? (?:itself )?|becomes?|is|magically |has the |gains the |gives itself the )*invisible\\b|(?:Causes?|It causes) [^.]{0,40}\\bturn (?:it|itself) invisible)"),
    apply(m, P) {
      if (!itself(P, m) || /^[^.]*\b(?:when|often)\b/i.test(P.text)) return false;
      const brk = /\b(?:ends?|until|unless)\b[^.]*\b(?:attacks?|casts?|deals? damage)\b/i.test(P.text), round = /\buntil the (?:end|start) of (?:its|the) next turn\b/i.test(P.text);
      selfBuff(P, { duration: round ? '1 round' : 'entire encounter', condition: 'Invisible' }, Object.assign({ wtOnly: true }, brk ? { breakOnAct: true } : {}));
      return `Invisible${round ? ' for a round' : ''}${brk ? ' until it attacks or casts' : ''} (War Table).`;
    } },
  // "It is affected by the haste spell for 1 minute", "It gains the benefits of the enlarge/reduce spell": the spell on itself, with no concentration unless said
  { id: 'item-as-spell', kind: 'spell', where: ['action', 'bonus'], re: /\b(?:affected by|under|gains?|has|is granted|grants? it) (?:the )?(?:effects?|benefits?|effect and benefits)?\s*(?:of |from )?(?:the |an? )?["“]?([a-z][a-z/' -]{2,28}?)["”]? spell\b/i,
    apply(m, P) {
      const n = m[1].toLowerCase().trim().replace(/^(?:as if by|as though by|the) /, '').replace(/^enlarge(?:\/reduce)?.*$/, 'enlarge/reduce'), SD = root.SpellData || {}, sp = SD[n];
      if (!sp || (sp.k !== 'buff' && sp.k !== 'heal') || (sp.e && sp.e.prefight)) return false;
      const a = spellAction(n, sp, { dc: 13, atk: 5, mod: 0, lvl: 5, cantripDice: 1 }, { freq: P.nm.freq });
      delete a.ext.conc; delete a.concentration;
      if (a.buff && /\buntil the (?:end|start) of (?:its|the) (?:next )?turn\b|\bfor (?:1|one) round\b/i.test(P.text)) a.buff.duration = '1 round';
      a.name = P.nm.name; a.actionSlot = PATTERN_SLOT[P.where]; a.target = 'self'; a.ext.range = 0; a.ext.magical = true;
      P.action(a); return `${cap(n)} on itself${/\bconcentration\b/i.test(P.text) ? '' : ', with no concentration'}.`;
    } },
  // a while of something: resistance, Advantage, AC, speed, flight ("For 1 minute, it has resistance to fire damage and a flying speed of 30 feet")
  { id: 'item-buff', kind: 'buff', where: ['action', 'bonus'], re: /\b(?:for (?:the next )?(?:\d+|one|ten|an?|\d*d\d+)(?: ?\+ ?\d+)? (?:minutes?|hours?|rounds?|days?)|until the (?:end|start) of (?:its|the) (?:next |current )?turn|during this time|for the duration)\b/i,
    apply(m, P) {
      const t = P.text, b = { duration: /\buntil the (?:end|start) of (?:its|the) (?:next |current )?turn\b|\b(?:1|one) round\b/i.test(m[0]) ? '1 round' : 'entire encounter' }, x = {}, said = [];
      if (/\bDC \d+|\b(?:creatures?|targets?|ally|allies|willing|wall|section|illusion|duplicate|familiar)\b[^.]{0,40}\b(?:gains?|has|have|takes?|must)\b|\b(?:against|when both)\b[^.]*\b(?:that|the) (?:creature|target)\b/i.test(t)) return false;
      let q;
      if ((q = t.match(/\bresistance to ((?:(?:all|nonmagical) )?[a-z][a-z, ]*? damage)/i))) { const L = resistIn(q[1], t.slice(q.index + q[0].length)); if (L.length) { x.resist = L; said.push('resistance to ' + typeWords(L) + ' damage'); } }
      if ((q = t.match(/\bimmun(?:e|ity) to ([a-z][a-z, ]*? damage)/i))) { const L = typesIn(q[1]); if (L.length) { x.dmgImmune = L; said.push('immunity to ' + L.join(', ') + ' damage'); } }
      if ((q = t.match(/\+(\d) bonus to (?:its )?(?:AC|Armor Class)|\b(?:AC|Armor Class) (?:is increased|increases) by (\d)/i))) { b.ac = +(q[1] || q[2]); said.push(`+${b.ac} AC`); }
      if (/\badvantage on (?:all |its |any )?(?:melee |weapon |melee weapon )?attack rolls\b/i.test(t)) { b.condition = 'Attacks with Advantage'; said.push('Advantage on attack rolls'); }
      else if (/\battack rolls against it (?:have|are made with) disadvantage\b/i.test(t)) { b.condition = 'Is attacked with Disadvantage'; said.push('Disadvantage on attacks against it'); }
      else if ((q = t.match(/\badvantage on (?:all )?saving throws( (?:made )?against (?:spells|magic))?(?! (?:made )?against)/i))) { b.condition = 'Saves with Advantage'; if (q[1]) x.vsMagic = true; said.push(`Advantage on saves${q[1] ? ' against spells' : ''}`); }
      if ((q = t.match(/\+(\d) bonus to (?:its )?attack rolls|\bbonus to (?:its )?attack rolls of \+(\d)|\badds? (\d*d\d+) to (?:its )?attack rolls/i))) { b.toHit = q[3] || +(q[1] || q[2]); said.push(`+${b.toHit} to hit`); }
      if ((q = t.match(/\+(\d) bonus to (?:its )?(?:attack rolls and )?damage rolls/i))) { b.damage = +q[1]; said.push(`+${b.damage} damage`); }
      if ((q = t.match(/\b(?:flying|fly) speed of (\d+)/i))) { x.grantFly = +q[1]; said.push(`a flying speed of ${q[1]} ft`); }
      if ((q = t.match(/\bspeed (?:increases by|is increased by) (\d+)/i))) { x.speedBonus = +q[1]; said.push(`+${q[1]} ft speed`); }
      else if (/\bspeed (?:is doubled|doubles)\b|\bdoubles? its (?:walking )?speed\b/i.test(t)) { x.speedMult = 2; said.push('double speed'); }
      if (!said.length) return false;
      if (!b.ac && !b.condition && !b.toHit && !b.damage) x.wtOnly = true;
      selfBuff(P, b, x);
      return `${said.join(', ')} ${b.duration === '1 round' ? 'for a round' : 'for the fight'} (War Table).`;
    } }
);
/* a save bonus onto the saves that don't hold it: one the statblock doesn't state, equal to the plain modifier. Returns the ones raised */
function raiseSaves(h, n, counted, only) {
  if (counted || !h.mod || !h.scores) return [];
  const up = [];
  for (const k in h.ext.saves) { if (only && only.indexOf(k) < 0 ||(h._saidSaves || []).indexOf(k) >= 0) continue; const v = h.ext.saves[k], base = h.mod(k); if (v === base || v === base + h.pb) { h.ext.saves[k] = v + n; up.push(k); } }
  if (up.length) h.saveBonus = round1(Object.keys(h.ext.saves).reduce((t, k) => t + h.ext.saves[k], 0) / 6);
  return up;
}

/* ---------- known items onto the creature (the sheet reader's catalog) ----------
   list: itemsNamed's; own: names the statblock writes an entry about; actions: its attacks, not yet put into routines. Returns the actions to add */
const BASE_WEAPON = /\b(club|dagger|greatclub|handaxe|javelin|light hammer|mace|quarterstaff|staff|sickle|spear|crossbow|dart|shortbow|longbow|bow|sling|battleaxe|flail|glaive|greataxe|axe|greatsword|halberd|lance|longsword|shortsword|sword|maul|morningstar|pike|rapier|scimitar|trident|warhammer|hammer|war pick|whip|blade|knife)s?\b/i;
const sameWeapon = (item, a) => { const n = a.name.toLowerCase(), c = callName(item).toLowerCase(); if (c && (n.indexOf(c) >= 0 || c.indexOf(n) >= 0)) return true; const w = item.match(BASE_WEAPON); return !!w && new RegExp('\\b' + w[1] + 's?\\b', 'i').test(a.name); };
function applyNamed(h, list, own, attacks, ctx, notes) {
  const SR = root.SheetReader, made = [], idle = [], magicW = [], unknown = [], numbers = [];
  for (const it of list) {
    const low = it.name.toLowerCase(), c = callName(it.name).toLowerCase();
    if (c.length > 3 && own.some(n => n === c || n.indexOf(c) >= 0)) { if (MAGIC_NAME.test(it.name)) attacks.forEach(a => { if (sameWeapon(it.name, a)) a.ext.magicWeapon = true; }); continue; }
    const magical = MAGIC_NAME.test(it.name) || /\+\s?\d\b/.test(it.said) && BASE_WEAPON.test(it.said) || SR && SR.itemDef(it.name) && BASE_WEAPON.test(it.name) || /\bmagic(?:al)? weapon\b/i.test(it.said);
    const mine = magical ? attacks.filter(a => sameWeapon(it.name, a) || BASE_WEAPON.test(it.said) && sameWeapon(it.said, a)) : [];
    if (mine.length) { mine.forEach(a => { a.ext.magicWeapon = true; }); magicW.push(it.name); }
    const tier = SR && SR.potionTier ? SR.potionTier(it.name) : null;
    if (tier) {
      const [pn, amt] = SR.POTIONS[tier];
      h.ext.resources = h.ext.resources || {}; h.ext.resources[pn] = { uses: it.qty, reset: 'lr' };
      made.push({ name: pn, actionSlot: 1, freq: 'at will', condition: 'is under half HP', targets: 1, type: 'heal', amount: amt, target: 'self', ext: { range: 0, resource: pn, potion: true, item: pn } });
      notes.push(`Carries ${it.qty > 1 ? it.qty + ' × ' : ''}${pn}: a bonus action, ${amt} hit points.`);
      continue;
    }
    const def = SR ? SR.itemDef(it.name) : null;
    if (def) {
      const c0 = { id: 'it', AC: h.AC, ext: h.ext, actions: [] }, before = attacks.map(a => a.dpr);
      if (def.rider || def.slay) c0.actions = attacks.slice();
      const n0 = c0.actions.length, saves = Object.assign({}, h.ext.saves);
      // (a save bonus: raiseSaves, which knows what the statblock's numbers hold)
      const r = SR.applyItems(c0, [{ def, item: { name: it.name, qty: it.qty, attuned: true } }], { counted: { ac: true, atk: true, dc: true, saves: Object.keys(saves) }, classes: ['wizard', 'cleric', 'druid', 'sorcerer', 'warlock', 'bard'], riders: true, spell: ctx, weapon: a => sameWeapon(it.name, a) });
      const up = def.saves ? raiseSaves(h, def.saves, it.counted && it.from !== 'ac') : [];
      attacks.forEach((a, i) => { if (a.dpr !== before[i]) a._avg = avgDice(a.dpr); if (a.ext.magical && a.type === 'atk' && !a.useSaves) { delete a.ext.magical; a.ext.magicWeapon = true; } });
      c0.actions.slice(n0).forEach(a => { delete a.id; made.push(a); });
      const pool = h.ext.resources && h.ext.resources[it.name];
      if (r.used.length || up.length || def.focus) notes.push(`Carries ${it.name}: ${[def.ac && 'its Armor Class counts it already', def.focus && 'its spell numbers count it already', def.saves && (up.length ? `+${def.saves} on its ${up.map(x => x.toUpperCase()).join(', ')} saves` : 'its saves count it already'),
        def.resist && r.used.length && 'resistance to ' + def.resist(it.name), def.immune && 'immunity to ' + def.immune, def.vsMagic && 'Advantage on saves against spells', def.reflect && '', (def.rider || def.slay) && (mine.length || attacks.some((a, i) => a.dpr !== before[i]) ? 'on its attack with it' : 'no attack with it was found'),
        def.senses && 'its senses', def.condImmune && 'can\'t be ' + def.condImmune.join(' or '), c0.actions.length > n0 && `${c0.actions.slice(n0).map(a => a.name.replace(/ \(.*$/, '')).filter((x, i, L) => L.indexOf(x) === i).join(', ')}${pool ? `, ${pool.uses} ${pool.uses > 1 ? 'uses' : 'use'}` : ''}`].filter(Boolean).join('; ')} (from the item catalog).`);
      else r.notes.forEach(x => notes.push('Carries ' + x));
      continue;
    }
    const why = idleItem(it.name);
    if (why) { idle.push(`${it.name} (${why})`); continue; }
    if (mine.length) continue;
    // armor and shields with a bonus: in the Armor Class
    if (/\+\s?\d/.test(it.name) || it.from === 'ac') { numbers.push(it.name); continue; }
    if (it.from === 'gear' && !MAGIC_NAME.test(it.name) && !/\bof\b(?! (?:arrows|bolts|rope|darts))/i.test(it.name)) continue;      // mundane gear
    if (PLAIN_GEAR.test(low) && !/\bof\b/i.test(low)) continue;
    if (!it.told) unknown.push(it.name);      // (told: the statblock says what it does, and that was read)
  }
  if (magicW.length) notes.push(`${magicW.join(', ')}: magic, so ${magicW.length > 1 ? 'they get' : 'it gets'} past resistance to nonmagical damage; the bonus is in its attacks already.`);
  if (idle.length) notes.push(`Carries ${idle.join(', ')}: no effect in a fight that isn't in the statblock.`);
  if (unknown.length) notes.push(`Carries ${unknown.join(', ')}: the Forge has no rules for ${unknown.length > 1 ? 'them' : 'it'}. Paste the item's own text with the statblock (its name, then a line like "Wondrous item, rare") to have it read.`);
  return made;
}

Object.assign(KIT, { itemsNamed, cutItems, namesItem, itemEntries, giveEntries, gearNotes, gearSpell, hitRule, applyNamed, sameWeapon, callName, idleItem, sentences });
})(typeof window !== 'undefined' ? window : globalThis);
