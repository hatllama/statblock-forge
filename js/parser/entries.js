/* STATBLOCK PARSER (see js/statblock-parser.js): the body split into "Name. text" entries, and reading one entry's mechanics (attacks, save effects, heals).
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { SIZES, ABIL_NAMES, sectionOf, dropMarks, CONDITION_WORDS, avgDice, round1, cap, num, cleanDice, SMALL, TYPES } = KIT;

/* ---------- body: traits and the action sections, each split into "Name. text" entries ---------- */
function looksLikeName(n) {
  const words = n.replace(/\([^)]*\)/g, '').replace(/^\s*\+\d\s+(?=[A-Z])|\s\+[1-3]\s*$/, '').replace(/^(\s*(?!(?:Levels?|Rounds?|Turns?|Tier|Stage|Failure|Speed|DC)\b)[A-Z][A-Za-z' -]+?) \d\s*$/, '$1').trim().split(/\s+/);      // ("+3 Longsword. Melee Weapon Attack: …", "Dagger +2. …", "Multiattack 2: …")
  if (!words.length || words.length > 7 || !words[0]) return false;
  return words.every((w, i) => /^[A-Z'"(]/.test(w) || (i > 0 && (SMALL.has(w.toLowerCase()) || /^[/&+-]$/.test(w))) || /^\d+\/(day|turn|rest)/i.test(w));
}
/* a name written with small letters after its first word ("Dragon's fortitude. …"): only where the line before it has ended its sentence, and never a short
   sentence ("The target dies. …") */
const plainName = (n, before) => (!before || /[.!?:)"]\s*$/.test(before)) && /^[A-Z][\w'-]+(?: [\w'-]+){1,3}$/.test(n) && !/\d/.test(n) &&
  !/^(?:The|It|Its|This|If|On|An?|Each|Any|All|When|Whenever|He|She|They|That|These|Those|Until|While|As|At|In|Then|Once|Otherwise|Creatures?|Targets?|Roll|You|Your|For|To|From|After|Before|During|Some|Most|Many|No|Every|Such|There)\b/.test(n) &&
  !/ (?:is|are|was|can|has|have|may|must|dies?|takes?|becomes?|gains?|makes?|ends?|does|do|will|regains?|falls?|loses?|returns?|moves?)\b/i.test(n);
/* the statblock's own field labels, whole ("Speed", "Damage Resistances"): "Damage Transfer." and "Treasure Toss." are features */
const LABEL_RE = /^(?:Armor Class|AC|Hit Points|HP|Speed|STR|DEX|CON|INT|WIS|CHA|Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma|MOD|SAVE|Saving Throws?|Saves|Skills|Senses|Languages|Challenge(?: Rating)?|CR|Damage (?:Resistances?|Immunit(?:y|ies)|Vulnerabilit(?:y|ies))|Condition Immunit(?:y|ies)|Immunit(?:y|ies)|Resistances?|Vulnerabilit(?:y|ies)|Gear|Equipment|Proficiency Bonus|PB|XP|Initiative|Habitat|Treasure|Environment|Source|Alignment)$/i;
/* a heading with its cost, recharge or uses, however it is capitalised: "Light in the fog (Costs 2 Actions)" */
const TAGGED = /^[A-Z][\w'’-]*(?: [\w'’-]+){0,6} ?\((?:Costs? \d|Recharge|\d+ ?\/ ?(?:Day|Turn|Long|Short|Rest))[^)]*\)$/;
/* the words that start a part of an entry, not an entry */
const PART_RE = /^(?:Hit(?! (?:and\b|&))|Miss|Failure|Success|Failed Save|Successful Save|Hit or Miss|Failure or Success|(?:First|Second|Third) Failure|Trigger|Response|At[- ]Will|Constant|Cantrips|Cantrip \(at will|\d+\/(?:Day|Week|Long Rest|Short Rest)|\d+(?:st|nd|rd|th)[- ]level|Legendary Action Uses|Legendary Resistance Uses|Mythic Trait|(?:Melee|Ranged|Melee or Ranged)(?: Weapon| Spell)?(?: Attack)?(?: Rolls?)?)\b/i;
/* "Lance (one Neural Lance attack); Rewrite (costs 2: one creature … )": a list of named options on one line, or null */
function inlineList(s) {
  const parts = []; let d = 0, cur = '';
  for (const ch of s.replace(/\.\s*$/, '')) { if (ch === '(') d++; else if (ch === ')') d = Math.max(0, d - 1); if (ch === ';' && !d) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur);
  const out = parts.map(p => {
    const m = p.trim().match(/^([A-Z][^()]{1,50}?)\s*\((.*)\)$/) || p.trim().match(/^([A-Z][^():.]{1,50}?)\s*:\s*(.+)$/);
    if (!m) return null;
    const c = m[2].match(/^costs? (\d) *(?:actions?)?[:,;]\s*(.*)$/i);
    return { raw: m[1].trim() + (c ? ` (Costs ${c[1]} Actions)` : ''), text: plainWords((c ? c[2] : m[2]).trim().replace(/([^.])$/, '$1.')) };
  });
  return out.length && out.every(Boolean) ? out : null;
}
/* the short hand many fanmade statblocks are written in, put into the wording the readers below know (docs/ai-v2.md "Fanmade statblocks"):
   "DC 17 DEX save", "a Wisdom save (DC 15)" → "DC 17 Dexterity saving throw"; "Ranged spell attack, 120 ft., +13 to hit, 4d10 psychic damage" →
   "Ranged Spell Attack: +13 to hit, range 120 ft., one target. Hit: 4d10 psychic damage" */
const FULL_ABIL = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const ABIL_RE = '(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma|strength|dexterity|constitution|intelligence|wisdom|charisma|STR|DEX|CON|INT|WIS|CHA|Str|Dex|Con|Int|Wis|Cha)';
const SAVE_A = new RegExp('\\bDC[ :-]*(\\d+) ' + ABIL_RE + '\\.? (?:save|saving throw)(?!s)\\b', 'g');
const SAVE_B = new RegExp('\\b' + ABIL_RE + '\\.? (?:save|saving throw),? (?:\\(?(?:with a |of |at )?DC[ :=]*(\\d+)\\b(?!\\s*(?:plus\\b|\\+))\\)?|(?:against|versus|vs\\.?) (?:a )?DC (\\d+)\\b(?!\\s*(?:plus\\b|\\+)))', 'g');
const abil = a => FULL_ABIL[a.slice(0, 3).toLowerCase()];
function plainWords(text) {
  let t = String(text).replace(/\bparalysed\b/g, 'paralyzed').replace(/\bParalysed\b/g, 'Paralyzed')
    .replace(/\b(with|uses?|using|of|at|or|to|on|starts?|ends?|makes?|and) it['’]s\b(?= [a-z])/g, '$1 its').replace(/(\d+) feat\b/g, '$1 feet').replace(/(\d+) hit point\b(?= (?:at|when|on)\b)/g, '$1 hit points');      // "at the start of it's turn", "within 10 feat"
  t = t.replace(/\b((?:each|every|all|any) creatures?(?: of [^.,]{1,30})?) within (?:\d+|a) miles? of\b/gi, '$1 within 500 feet of');      // the whole map

  // (what the second hand-checked sample wrote its own way; docs/ai-v2.md "Accuracy check on fanmade imports")
  t = t.replace(/\b(\d+)(ft\.?|feet)(?=[\s,.;)])/g, '$1 $2').replace(/\b(creatures?|targets?|enem(?:y|ies)) with (\d+ (?:feet|ft\.?) of)\b/gi, '$1 within $2')
    .replace(/( to hit,?\s*)(?=\d+\s*\/\s*\d+\s*(?:ft|feet)\b)/i, '$1range ').replace(/( to hit,?\s*)(?:unlimited|infinite) range\b/i, '$1range 500 ft.')
    .replace(/\bDC(?=\d)/g, 'DC ').replace(/\b(DC \d+ (?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)) Save\b/g, '$1 save').replace(/\bon a (successful|failed) safe\b/gi, 'on a $1 save')
    .replace(/\blaunch(?:es|ing)(?: itself| himself| herself)? (\d+) (?:feet|ft\.?) in a straight line\b/gi, 'moving in a line $1 feet long')
    .replace(/\b(an? (?:additional|extra)) \((\d*d\d+(?:\s*[+-]\s*\d+)?)\)(?=\s*[a-z]+ damage)/gi, (m, w, d) => `${w} ${Math.floor(avgDice(d.replace(/\s/g, '')))} (${d})`);

  // kinds of damage the rules have another word for
  t = t.replace(/(\d\)?\s+(?:points? of )?)(crushing|frost|ice|electric|electrical|electricity|holy|sonic)(?= damage\b)/gi, (m, n, w) => n + ({ crushing: 'bludgeoning', frost: 'cold', ice: 'cold', holy: 'radiant', sonic: 'thunder' }[w.toLowerCase()] || 'lightning'));
  // "Each animal and plant within 30 feet", "Each humanoid and beast within …": an area all the same (the kinds are named in the notes)
  t = t.replace(/\b(each|every|all) (animal|beast|humanoid|plant|undead|fiend)s?,? (?:and|or) (animal|beast|humanoid|plant|undead|fiend)s?(?= within \d)/gi, '$1 creature that is a $2 or $3');
  // a sign left out or put behind ("Melee Weapon Attack: 9+ to hit", "Attack: 18 to hit")
  t = t.replace(/(\bAttack(?: Roll)?\s*:\s*)(\d{1,2})\s?\+?(?= to hit\b)/i, '$1+$2');
  // "regains 24 HP", "gains 10 temp HP"
  t = t.replace(/\b((?:re)?gains?|heals?(?: for)?) ((?:an? (?:extra|additional) )?\d[\dd+ ()-]*) ?(?:(temp(?:orary)?)\.? )?(?:HP|hp|hit point)\b(?!s)/g, (m, v, n, tmp) => `${/^heal/i.test(v) ? 'regains' : v} ${n.trim()} ${tmp ? 'temporary ' : ''}hit points`);
  // the full stop left out before a new sentence ("is poisoned for 1 hour If the saving throw fails by 5 or more, …"; docs/ai-v2.md "Accuracy check on fanmade imports")
  t = t.replace(/([a-z0-9)]) (If the (?:saving throw|save|target|creature)\b)/g, '$1. $2');
  // "Melee Weapon Attack: +10 to hit, range 60/180 ft.": two ranges are a shot or a throw, whatever the label says
  t = t.replace(/\bMelee(?=\s*(?:Weapon|Spell)?\s*Attack\s*:\s*[+-]\d+ to hit,?\s*range\s*\d+\s*\/\s*\d+)/i, 'Ranged');
  // the wrong word for how far: "Ranged Spell Attack: +5 to hit, reach 90 ft.", "Melee Weapon Attack: +4 to hit, range 10 ft."
  t = t.replace(/((?:^|[^r] |[.*] ?)Ranged\s*(?:Weapon|Spell)?\s*Attack\s*:\s*[+-]\d+ to hit,?\s*)reach(?=\s*\d+(?:\s*\/\s*\d+)?\s*(?:ft|feet))/i, '$1range')
    .replace(/(\bMelee\s*(?:Weapon|Spell)?\s*Attack\s*:\s*[+-]\d+ to hit,?\s*)range(?=\s*\d+\s*(?:ft|feet))/i, '$1reach');
  if (/\bDC\b/.test(t)) t = t.replace(SAVE_A, (m, dc, a) => `DC ${dc} ${abil(a)} saving throw`).replace(SAVE_B, (m, a, d1, d2) => `DC ${d1 || d2} ${abil(a)} saving throw`);
  if (/[+-]\d+ to hit\b/i.test(t) && !/(?:Melee|Ranged)\s*(?:Weapon|Spell)?\s*Attack(?:\s*Roll)?\s*:\s*[+-]\d+/i.test(t) && !/to hit with spell attacks/i.test(t)) {
    const m = t.match(/([+-]\d+) to hit\b[,;:.]?\s*/i), lead = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
    // "gains +1 to hit": a bonus, not an attack
    // (a net or a shove deals none: "+5 to hit, the target is pushed 10 feet and knocked prone")
    if (!/\d+d\d+|\d+ [a-z]+ damage|\bHit\s*:|\b(?:is|are|be) (?:\w+ )?(?:pushed|grappled|restrained|knocked prone|poisoned|stunned|blinded|frightened|paralyzed)\b/i.test(after) || /\b(?:an?|bonus|extra|gains?|have|with|additional|another)\s*$/i.test(lead)) return t;
    const hitAt = after.search(/\bHit\s*:/i), clause = lead.slice(lead.lastIndexOf('. ') + 1) + ' ' + (hitAt >= 0 ? after.slice(0, hitAt) : after.split(/\d+d\d+|\d+ \(/)[0]);
    const rm = clause.match(/\brange(?!d)[^\d.]{0,6}(\d+)(?:\s*\/\s*(\d+))?/i) || clause.match(/\b(\d+)\s*\/\s*(\d+)\s*(?:ft|feet)/i) || after.match(/\.\s*Range[^\d.]{0,3}(\d+)\s*\/\s*(\d+)/);      // ("1d6+3 piercing damage. Range 20/60.")
    const reach = clause.match(/\breach[^\d.]{0,6}(\d+)/i) || clause.match(/\b(\d+)[- ]?(?:ft|foot|feet)\.? reach/i) || after.match(/\.\s*Reach[^\d.]{0,3}(\d+)\s*(?:ft|feet)/), bare = clause.match(/\b(\d+)\s*(?:ft|feet)\b/i);
    const both = /\bmelee or ranged\b/i.test(clause) || (!!reach && !!rm && !/\b(?:melee|ranged)\b/i.test(clause));      // ("+7 to hit, reach 5 ft. or range 60 ft.")
    const ranged = both || /\branged\b/i.test(clause) || (!!rm && !reach && !/\bmelee\b/i.test(clause)), r = rm || (ranged ? bare : null), spell = /\bspell\b/i.test(clause);
    const where = [!ranged || both || reach ? `reach ${reach ? reach[1] : 5} ft.` : '', ranged && r ? `range ${r[1]}${r[2] ? '/' + r[2] : ''} ft.` : ''].filter(Boolean).join(' or ');
    const told = lead.slice(0, lead.lastIndexOf('. ') + 1).trim();
    const hit = hitAt >= 0 ? after.slice(hitAt) : 'Hit: ' + after.replace(/^\(?(?:(?:reach|range|ranged)\b[^.,;()]*|\d+(?:\s*\/\s*\d+)?\s*(?:ft|feet)\b(?: reach| range)?)\.?\)?[,;.]?\s*/i, '').replace(/^(?:one|a single) (?:target|creature)[.,;:]\s*/i, '');
    const many = lead.match(/(?:^|[.:]\s+)(two|three|four|five)\s+(?:[a-z]+\s+){0,2}attacks?,?\s*\(?$/i);      // "Three rapid attacks, +7 to hit, 1d6+4 damage": that many swings
    t = `${told ? told + ' ' : ''}${both ? 'Melee or Ranged' : ranged ? 'Ranged' : 'Melee'} ${spell ? 'Spell' : 'Weapon'} Attack: ${m[1]} to hit${where ? ', ' + where : ''}, one target${many ? `, ${many[1].toLowerCase()} swings` : ''}. ${hit}`;
  }
  return t;
}
/* a lair section's intro ("On initiative count 20 (losing initiative ties), X takes a lair action to cause one of the following effects:") */
const LAIR_INTRO = /\bon initiative count 20\b|\blair actions?\b|\bone of the following\b|\bcan't use the same\b|\bsame (?:lair )?(?:action|effect) two rounds\b/i;
/* an unnamed lair effect's name: its first two words, three after an article ("Magma Erupts", "A Tremor Shakes") */
function looseName(t) {
  const w = t.split(/[,.;:(]/)[0].trim().split(/\s+/).filter(Boolean);
  return w.slice(0, /^(?:a|an|the)$/i.test(w[0] || '') ? 3 : 2).map(x => x.charAt(0).toUpperCase() + x.slice(1)).join(' ') || 'Lair Effect';
}
const STAT_LINE = /^(Armor Class|AC\b|Hit Points|HP\b|Speed|(?:STR|DEX|CON|INT|WIS|CHA|Str|Dex|Con|Int|Wis|Cha)\b|MOD\b|Saving Throws|Skills|Senses|Languages|Challenge|CR\b|Damage|Condition|Immunities|Resistances|Vulnerabilities|Gear|Proficiency Bonus|Initiative|Habitat|Treasure(?! Sense))/;      // (the Xorn's "Treasure Sense." trait is an entry, not the Treasure line)
function parseBody(lines) {
  const sections = { traits: [], actions: [], 'bonus actions': [], reactions: [], 'legendary actions': [], 'lair actions': [], 'mythic actions': [], 'regional effects': [] };
  sections.lost = [];
  let cur = 'traits', entry = null, started = false, intro = [], inVariant = false, rayList = '';
  const push = () => {
    if (entry && !entry._loose) entry.text = plainWords(entry.text);
    if (entry && entry._loose) {          // an unnamed lair chunk: the section's intro, or an effect named from its first words
      if (LAIR_INTRO.test(entry.text) && !/\bDC\s*\d|\d+d\d+/i.test(entry.text)) intro.push(entry.text);
      else {
        let name = looseName(entry.text), k = 2;
        while (sections[cur].some(x => x.raw === name)) name = looseName(entry.text) + ' ' + k++;
        sections[cur].push({ raw: name, text: entry.text, _unnamed: true });
      }
    } else if (entry) sections[cur].push(entry);
    entry = null;
  };
  for (let i = 1; i < lines.length; i++) {
    let l = lines[i], bullet = false;
    // a bulleted list right after an action that offers options ("Choose one option:") belongs to that action
    if (l.charAt(0) === '\u0007') {
      l = l.slice(1).trim(); bullet = true;
      // (a coin's calls, "calls heads or tails and flips its coin", are options too); each bullet is kept on its own as well (_bullets: per-attack choices, coin calls)
      // (in a list where every feature is a bullet, the next bullet is the next feature unless this one just said "choose one:")
      if (entry && !entry._loose && cur !== 'traits' && (entry._options || (entry._bullet ? /:\s*$/ : /:\s*$|choose one|one of the following|options?\b|\bcalls? heads or tails\b/i).test(entry.text))) {
        l = dropMarks(l);
        entry._options = true; entry.text += ' ' + l;
        Object.defineProperty(entry, '_bullets', { value: (entry._bullets || []).concat([l]), enumerable: false, configurable: true });
        continue;
      }
    }
    const sec = sectionOf(l);
    // "Variant: Grippli Psion" on a line of its own: what follows describes another version of the creature, not this one (its attacks and spells used to be
    // added here); a section this statblock has not had yet ends it
    const vr = !sec && started && dropMarks(l).trim().match(/^Variant(?: Rules?| Equipment)?\s*:\s*([A-Z][^.:!?]{1,60})$/);
    if (vr) { push(); (sections.variants = sections.variants || []).push({ name: vr[1].trim(), has: [] }); inVariant = true; continue; }
    if (inVariant) {
      if (sec && sec.sec !== 'traits' && !sections[sec.sec].length) inVariant = false;
      else {      // (its entries are named in the note)
        const v = dropMarks(l).trim().match(/^([A-Z][^.:!?]{1,50}?)\s*[.:]\s+\S/), of = sections.variants[sections.variants.length - 1];
        if (!sec && v && looksLikeName(v[1]) && !STAT_LINE.test(v[1])) of.has.push(v[1].trim());
        continue;
      }
    }
    if (sec) {
      push(); cur = sec.sec; started = true;
      if (sec.tag) intro.push(sec.tag);
      if (!sec.rest) continue;
      const list = inlineList(sec.rest);
      if (list) { sections[cur].push(...list); continue; }
      l = sec.rest;
    }
    // "shoots three of the following rays …:" and then "1. Charm Ray. The target …": each ray is an entry of its own, numbered or not (docs/ai-v2.md
    // "Accuracy check on fanmade imports"); a numbered table of results stays with its entry (tableRows)
    if (/^\d{1,2}[.)]\s+[\u0006A-Z]/.test(l) && cur !== 'traits') {
      if (entry && /\bfollowing\b[^.:]*\brays?\b[^:]*:\s*$/i.test(entry.text)) rayList = cur;
      if (rayList === cur) l = l.replace(/^\d{1,2}[.)]\s+/, '');
    }
    l = l.replace(/^([^.:]{2,60}\([^)]{1,60}\))\s*\.\.(?=\s)/, '$1.');      // "Spit Oil (Recharges after a Short or Long Rest).. The dragon …"
    // "Acid Cloud. (Costs 3 Actions) The dragon …": the usage tag after the full stop is part of the heading
    l = l.replace(/^(\u0006?[A-Z][^.:\u0006()]{2,50}?)\.?(\u0006?)\.?\s*(\((?:Costs? \d Actions?|Recharges? [^)]{1,40}|\d+ ?\/ ?(?:Day|Turn|(?:Short |Long )?Rest)[^)]{0,30})\))\.?\s+(?=[A-Z])/, '$1 $3$2. ');
    // "Blood Frenzy If the cerberus is …", "Aggressive As a bonus action, …": the full stop after the name left out
    if (l.charAt(0) !== '\u0006' && cur === 'traits' && entry && /[.!?)”"]\s*$/.test(entry.text) && !STAT_LINE.test(l))
      l = l.replace(/^((?!(?:The|It|Its|This|If|On|An?|Each|Any|All|When|Whenever|And|But|Or|Then|Also|Even|Only|Except|Hit|Miss)\b)[A-Z][\w'’-]+(?: [A-Z][\w'’-]+){0,3}) (?=(?:If the|If it|When(?:ever)? (?:the|it|a)|While (?:the|it)|As an? (?:bonus )?action,?) )/, '$1. ');
    // a name the paste sets in bold or italics (markNames), however it is capitalised; else a line that starts as a name does
    if (/^Multiattack (?=(?:The |[A-Z])[\w'’ -]{1,40}? (?:makes?|can (?:make|use)|uses|attacks) )/.test(l)) l = 'Multiattack. ' + l.slice(12);      // the full stop after the name left out
    // (so is the one before an attack's label: "(Mirror Blade) +1 Magical Short Sword Melee Weapon Attack: +7 to hit …", "Blacksteel longsword +3(Vampire Form Only). Melee …")
    const atkAt = l.match(/^([A-Z(+\d][^:!?]{1,70}?)\s*\.?\s+((?:Melee or Ranged|Melee|Ranged) (?:Weapon |Spell )?Attack(?: Roll)?\s*:)/);
    if (atkAt && l.charAt(0) !== '\u0006' && (cur !== 'traits' || /^[A-Z][^.]{1,50}\. (?:Melee|Ranged)/.test(l)) && !/\.\s/.test(atkAt[1])) {
      push(); started = true;
      entry = { raw: atkAt[1].trim(), text: dropMarks(l.slice(l.indexOf(atkAt[2], atkAt[1].length))).trim() };
      if (bullet) Object.defineProperty(entry, '_bullet', { value: true, enumerable: false });
      continue;
    }
    const mk = l.charAt(0) === '\u0006' ? l.match(/^\u0006([^\u0006]+)\u0006\s*[.:]?\s*(.*)$/) : null;
    l = dropMarks(l);
    const strong = mk && [mk[0], mk[1].replace(/[.:]\s*(\))?\s*$/, '$1'), mk[2]];
    const em = strong || l.match(/^([^.:!?]{1,70}?(?:\s*\([^)]*\))?)\s*[.:!?]\s+(.*)$/) || l.match(/^([^.:]{1,70}?\([^)]*\))\s*[.:]?\s+(.*)$/) ||
      l.match(/^([^.:!?]{2,60}\([^)]*(?:Recharge|\/\s*Day|\/\s*(?:Short |Long )?Rest|Costs?)[^)]*\))\s*[.:]?()$/i);
    const nameOnly = !em && /^[^.:!?]{2,45}[.:]$/.test(l) && !/\bspells?\b|\blevels?\b/i.test(l) && (!entry || /[.!?)"]$/.test(entry.text)) ? [l, l.slice(0, -1), ''] : null, got = em || nameOnly;
    // a stat line ("Speed 30 ft. …") is no entry; "Treasure Toss. …" and "Damage Transfer. …" are
    // "Powers (at will): detect magic, …" under Spellcasting: one of its lists, whatever its label
    if (entry && /spellcasting|psionics|pact magic/i.test(entry.raw) && /^[^.:]{1,40}\((?:[Aa]t[- ][Ww]ill|\d+\s*\/\s*(?:[Dd]ay|[Ll]ong [Rr]est|[Ss]hort [Rr]est)[^)]*)\)\s*:\s*[a-z]/.test(l)) { entry.text += '\n' + l; continue; }
    const stat = got && (LABEL_RE.test(got[1].trim()) || (!strong && STAT_LINE.test(l) && !(/^(?:Speed|Treasure|Damage|Condition|Challenge|Initiative|CR)\b/.test(l) && em && em[2].length > 15 && !/[,\d]/.test(got[1]) &&
      !/^(?:Damage (?:Resist|Immun|Vulner)|Condition Immun|Challenge Rating)/i.test(got[1]))));
    if (got && !stat && !PART_RE.test(got[1].trim()) && (strong ? got[1].replace(/\([^)]*\)/g, '').trim().split(/\s+/).length <= 10 : looksLikeName(got[1]) || (em && em[2].length > 20 && /^[A-Z"']/.test(em[2]) && (plainName(got[1].trim(), entry && entry.text) || (TAGGED.test(got[1]) && !/^(?:The|It|If|On|An?|Each|When|He|She|They)\b/.test(got[1])))))) {
      push(); started = true;
      entry = { raw: got[1].trim(), text: got[2].trim() };
      if (bullet) Object.defineProperty(entry, '_bullet', { value: true, enumerable: false });
      continue;
    }
    // the 2014 lair list: effects with no name ("Magma erupts from a point …"); a bullet, or a sentence that starts its own line, starts one (docs/ai-v2.md "Unnamed lair effects")
    if (cur === 'lair actions' && (!entry || entry._loose) && (bullet || !entry || (/[.:]\s*$/.test(entry.text) && /^[A-Z]/.test(l)))) { push(); started = true; entry = { text: l, _loose: true }; continue; }
    // a long paragraph under an attack that speaks of no target, save, distance or damage is about the creature, not the attack ("Chosen ones were once …")
    if (entry && cur !== 'traits' && cur !== 'lair actions' && l.length > 160 && /^[A-Z“"]/.test(l) && /[.!?)”"]\s*$/.test(entry.text) && /\bAttack(?: Roll)?\s*:/.test(entry.text) &&
      !/\b(?:targets?|saving throws?|DC ?\d|hit points?|\d+d\d+|\d+ (?:feet|ft)|bonus action|reaction)\b/i.test(l)) continue;
    if (entry) { entry.text += (/[:]$/.test(entry.text) || /^(Cantrips|At[- ]Will|\d|[A-Z][a-z]+ level)/i.test(l) ? '\n' : ' ') + l; continue; }
    if (started && cur !== 'traits') intro.push(l);   // e.g. "The dragon can take 3 legendary actions…"
    // rules with no name before the first feature: said in the notes, never dropped in silence
    if (l.length > 25 && !STAT_LINE.test(l) && !LAIR_INTRO.test(l) && /\bDC \d|\d+d\d+|\bsaving throw|\bdamage\b|\b(?:dis)?advantage on\b/i.test(l) && !/^[\d\s()+-]*$/.test(l)) sections.lost.push(l);
  }
  push();
  // the heading "Actions" left out: an attack listed among the traits is an action, and so is the routine that makes it
  const isAtk = e => /^(?:Melee or Ranged|Melee|Ranged) (?:Weapon |Spell )?Attack(?: Roll)?\s*:/i.test(e.text);
  if (sections.traits.some(isAtk)) {
    const bare = !sections.actions.length, move = sections.traits.filter(e => isAtk(e) || (bare && /^multiattack\b/i.test(e.raw)));
    sections.traits = sections.traits.filter(e => move.indexOf(e) < 0);
    sections.actions = move.concat(sections.actions);
  }
  // "Pikes (swarm has more than half HP)" and "Pikes (swarm has half HP or less)": one attack, the second's dice while it is Bloodied (readAttack, ext.bloodied)
  const L = sections.actions, LESS = /\((?:[\w'’ -]+ )?(?:has |with |at )?half (?:of )?(?:its |their )?(?:HP|hit points) or (?:less|fewer|lower)\)/i, MORE = /\((?:[\w'’ -]+ )?(?:has |with )?(?:more than|above|over) half (?:of )?(?:its |their )?(?:HP|hit points)\)/i;
  for (const e of L.filter(x => MORE.test(x.raw))) {
    const nm = nameAndUsage(e.raw).name, w = L.find(x => x !== e && LESS.test(x.raw) && nameAndUsage(x.raw).name === nm), d = w && w.text.match(/\bHit:\s*(\d+ ?\([^)]+\) [a-z]+ damage)/i);
    if (!d || !/\bHit:\s*\d+ ?\([^)]+\) [a-z]+ damage/i.test(e.text)) continue;
    e.text = e.text.replace(/(\bHit:\s*\d+ ?\([^)]+\) [a-z]+ damage)/i, `$1, or ${d[1]} if the swarm has half of its hit points or fewer`);
    e.raw = e.raw.replace(MORE, '').replace(/\s+/g, ' ').trim();
    L.splice(L.indexOf(w), 1);
  }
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
    // (the other ways fanmade statblocks write a limit: "Recharging 6", "3/Short or Long Rest", "Recharges after a Long Rest", "1/week", "-2 Actions")
    // (or the bare numbers: "Unholy Smite (5-6)")
    if ((m = t.match(/Recharg(?:e|es|ing)[:\s]*(?:on\s+)?(?:an?\s+)?(\d)(?:\s*(?:-|–|to|or)\s*(\d))?/i) || t.match(/^\s*([2-5])\s*(?:-|–|to|or)\s*(6)\s*$/i))) {
      const faces = m[2] ? (+m[2] - +m[1] + 1) : 1;
      out.freq = { reset: 'recharge', cooldownRounds: Math.max(2, Math.round(6 / faces)) }; out.recharge = true;
    } else if ((m = t.match(/(\d+)\s*(?:\/|(?:times? )?(?:per|a)\b)\s*(?:Day|Week|Long Rest)/i))) out.freq = +m[1] === 1 || /week/i.test(m[0]) ? '1/day' : { reset: 'lr', uses: +m[1] };
    else if (/\bonce (?:per|a) (?:day|week|long rest)\b|Recharges? (?:after|on) a Long Rest/i.test(t)) out.freq = '1/day';
    else if (/Recharges? (?:after|on) a Short\b|(?:\/|\bper)\s*Short\b/i.test(t)) { m = t.match(/(\d+)/); out.freq = { reset: 'sr', uses: m ? +m[1] : 1 }; }
    else if ((m = t.match(/Costs?:?\s*(\d+)\s*(?:Legendary\s*)?Actions?/i) || t.match(/^-?\s*(\d)\s*(?:Legendary\s*)?Actions$/i) || t.match(/^Costs?:?\s*(\d)$/i))) out.cost = +m[1];
    else (out.tags = out.tags || []).push(t.trim());
  }
  return out;
}

/* ---------- reading one entry's mechanics ---------- */
const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
const TYPE_WORDS = DAMAGE_TYPES.join('|');
function damageParts(txt) {
  // "20 (6d4 + 6) bludgeoning damage, plus (8d4) acid damage": the average left out; a building that falls on a creature is no part of an effect
  txt = String(txt || '').replace(/\b(plus|and)\s+\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)(?=\s*[a-z]+ damage)/gi, (x, w, d) => `${w} ${Math.floor(avgDice(d.replace(/\s/g, '')))} (${d})`)
    .replace(/\bIf a creature is near a structure that collapses\b[^]*$/i, '')
    .replace(/(\d+)\s*\((\d+d\d+)\)\s*\+\s*(\d+)(?=\s+[a-z]+ damage)/gi, (x, n, d, k) => `${n} (${d} + ${k})`);      // "38 (4d10) + 7 necrotic damage"
  // "13 (2d8 + 4) bludgeoning damage", "plus 7 (2d6) fire damage"; skips conditional extras ("if…", "instead")
  const parts = [];
  // ("10 (3d6) magical slashing damage", "… points of cold damage", "9 (2d8) bludgeoning, piercing, or slashing damage"; "5 (1d6 + 2) slashing and 3 (1d6) fire damage")
  const re = new RegExp('(\\d+)\\s*\\(\\s*([\\dd+\\-\\s×x*]+)\\s*\\)\\s*(?:points? of )?(?:(?:magical|nonmagical|extra|additional|[a-z]{4,14}(?=\\s+(?:' + TYPE_WORDS + ')\\s+damage))\\s+)?(?:(' + TYPE_WORDS + ')(?:(?:,? (?:or|and)|,|/) ?(?:' + TYPE_WORDS + '))+\\s*damage|([a-z]+)?\\s*damage|(' + TYPE_WORDS + ')(?=,?\\s*and the (?:target|creature)\\b|\\s*(?:,|and|plus|\\+)\\s*(?:plus\\s*)?(?:an extra\\s*)?\\d+\\s*\\())', 'gi');
  let m, lastEnd = 0;
  const flat = txt.match(/^\s*(\d+)\s+([a-z]+)\s+damage/i);    // "1 Piercing damage[ plus …]": a small creature's hit has no dice, and "Hit:" is already cut off
  if (flat) parts.push({ avg: +flat[1], dice: flat[1], type: flat[2].toLowerCase() });
  while ((m = re.exec(txt))) {
    const rest = txt.slice(re.lastIndex);
    const after = rest.split(/[.,;]|\bplus\b|\band\b/i)[0] || '';
    if (/\bif\b|\binstead\b|\bwhile\b|two hands|when used|^\s*on a critical(?: hit)?\b/i.test(after)) { if (parts.length) continue; }
    // "9 (1d10 + 4) slashing damage in melee, or 9 (1d10 + 4) slashing damage at range": one or the other, not both
    if (lastEnd && /^[^.;()]{0,30}\b(?:in melee|at range|as a (?:melee|ranged) attack|with (?:one|two) hands?)?,?\s+or\s+$/i.test(txt.slice(lastEnd, m.index)) && /^\s*(?:damage )?(?:at range|in melee|at a distance|as a (?:melee|ranged)|when thrown|if thrown)/i.test(rest)) continue;
    lastEnd = re.lastIndex;
    parts.push({ avg: +m[1], dice: cleanDice(m[2]), type: (m[3] || m[4] || m[5] || '').toLowerCase() });
  }
  // "1 piercing damage + 4d6 poison damage": the flat hit, then dice with no average
  const fb = flat && parts.length === 1 && txt.slice(flat[0].length).match(new RegExp('^\\s*(?:\\+|plus|and)\\s*(\\d*d\\d+(?:\\s*[+-]\\s*\\d+)?)\\s*(' + TYPE_WORDS + ')\\b', 'i'));
  if (fb) parts.push({ avg: round1(avgDice(fb[1])), dice: cleanDice(fb[1]), type: fb[2].toLowerCase() });
  if (!parts.length) { const f = txt.match(/(?:Hit:|take|takes|taking)\s*(\d+)\s+([a-z]+)\s+damage/i); if (f) parts.push({ avg: +f[1], dice: f[1], type: f[2].toLowerCase() }); }
  // dice with no average written ("4d10 psychic damage", "2d6+3 slashing plus 1d6 fire", "8d6 fire, DC 15 …"); never "an extra 1d6", a rider's
  if (!parts.length) {
    const bare = new RegExp('(\\d*d\\d+(?:\\s*[+-]\\s*\\d+)?(?!\\d))\\)?\\s*(?:(?:points? )?of )?(?:magical\\s+)?(?:(' + TYPE_WORDS + ')\\b(?:\\s*damage)?|damage)', 'gi');
    while ((m = bare.exec(txt))) {
      if (/\b(?:extra|additional|regains?|gains?|by|reduced?)\s*(?:\d+\s*)?\(?$/i.test(txt.slice(0, m.index)) || (parts.length && /\bif\b|\binstead\b|\bwhile\b|two hands/i.test(txt.slice(bare.lastIndex).split(/[.,;]|\bplus\b|\band\b/i)[0]))) continue;
      const between = parts.length ? txt.slice(parts[parts.length - 1].end, m.index) : '';
      if (parts.length && !/^\s*(?:,|and|plus|\+|,? (?:and|plus)(?: an extra)?)\s*$/i.test(between)) break;      // a second sentence's dice are not this hit's
      parts.push({ avg: round1(avgDice(m[1])), dice: cleanDice(m[1]), type: (m[2] || '').toLowerCase(), end: bare.lastIndex });
    }
  }
  return parts;
}
/* the damage type of an action from its damage parts: "fire", or "slashing + fire" with each part's share */
/* "half as much on a success", however it is said ("or half on a success", "saving throw for half", "taking half damage on a successful save") */
const HALF_RE = /half as much|Success\s*:\s*Half damage|half (?:the |that |of the )?(?:damage )?(?:only )?(?:on|with) a succe|half (?:the |that )?damage (?:if|when) (?:it|they|the target) succe|\b(?:save|saving throw|check) (?:for|to take) half|\bfor half (?:the )?damage\b|succe(?:ss|ssful(?: save| saving throw)?|eds?)[^.]{0,25}\bhalf (?:the )?damage|halve(?:s|d)? the damage on a succe|\bon a succe(?:ss|ssful (?:save|saving throw)),? [^.]{0,30}\btakes? half (?:of )?(?:the |its )?(?:[a-z]+ )?damage|\bor half on a (?:successful )?save\b/i;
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
  // the first save the text names is the effect's own; a later one is a further rule (the Behir's Swallow is a Dexterity save, its "DC 14
  // Constitution saving throw" is the regurgitation; docs/ai-v2.md "The last of the SRD", 5)
  const ms = [[txt.match(/DC\s*(\d+)\s*(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*saving throw/i), 1, 2],
    [txt.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*Saving Throw\s*:\s*DC\s*(\d+)/i), 2, 1],
    [txt.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*\(?\s*DC\s*(\d+)\s*\)?\s*saving throw/i), 2, 1]].filter(x => x[0]);
  if (ms.length) { const f = ms.sort((p, q) => p[0].index - q[0].index)[0]; return { dc: +f[0][f[1]], ab: ABIL_NAMES[f[0][f[2]].toLowerCase()] }; }
  let m;
  // "a DC 22 History or Intelligence check": an ability check to resist, rolled like a save of that ability
  m = txt.match(/DC\s*(\d+)\s*((?:\(?[A-Z][a-z]+\)?\s*(?:or|\/)?\s*){1,3})(?:ability\s*)?check/);
  if (m) {
    const words = m[2].replace(/[()]/g, ' ').split(/\s+|\bor\b|\//).map(w => w.toLowerCase()).filter(Boolean);
    const ab = words.map(w => ABIL_NAMES[w] || SKILL_ABIL[w]).filter(Boolean)[0];
    if (ab) return { dc: +m[1], ab, check: true };
  }
  return null;
}
/* who an area takes in: "each creature", "every target", "each enemy", "all hostile creatures", "each non-undead creature" */
const AREA_WHO = '\\b(?:each|every|all|any) (?:other )?(?:(?:hostile|enemy|living|non-?[a-z]+|undead|humanoid|friendly|conscious) )?(?:creatures?|targets?|enem(?:y|ies)|foes?)\\b';
function areaInfo(txt, self) {
  txt = String(txt || '').replace(/\bft\.(?= (?:wide|long|high|tall|deep|radius|cone|line|cube|sphere|and|by|of)\b)/gi, 'feet');      // ("in a line 1 ft. wide and 30 ft. long": the point ends no sentence)
  let m =txt.match(/(\d+)[- ]?(?:foot|feet|ft\.?)[- ]*long[^.]{0,30}?\bline\b/i) || txt.match(/\bline (?:that is |of \w+ )?(\d+) (?:feet|ft\.?) long\b/i) ||
    // "a beam of light that is five feet wide and can be up to 400 feet long", "a line of lightning that is 10 feet wide and up to 400 feet long"
    txt.match(/\b(?:line|beam)\b[^.]{0,40}? wide and (?:can be )?(?:up to )?(\d+) (?:feet|ft\.?) long\b/i);
  if (m) return { shape: 'line', size: +m[1] };
  // "a 20-foot by 240-foot line": the longer side is its length
  m = txt.match(/(\d+)[- ]?(?:foot|feet|ft\.?)[- ]*by[- ]*(\d+)[- ]?(?:foot|feet|ft\.?)[- ]*line\b/i);
  if (m) return { shape: 'line', size: Math.max(+m[1], +m[2]) };
  m = txt.match(/(\d+)[- ]?(?:foot|feet|ft\.?)[- ]*(?:by[- ]\d+[- ]?(?:foot|feet|ft\.?)[- ]*)?(?:radius[- ]+)?(cone|line|cube|sphere|cylinder|emanation|radius|square)/i);
  if (m) {
    const size = +m[1], k = m[2].toLowerCase();
    const shape = k === 'radius' || k === 'cylinder' ? 'sphere' : k === 'square' ? 'cube' : k;
    // "a 20-foot-radius sphere centered on itself" or "within 10 feet of it" are emanations
    // ("all creatures within a 10-foot radius of him" too)
    if (shape === 'sphere' && (/\bradius of (?:it|him|her|them|itself|himself|herself|themselves)\b/i.test(txt) || (self && new RegExp('\\bradius of (?:the )?' + self.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(txt)))) return { shape: 'emanation', size };
    // ("the ground in a 20-foot radius aura around the orcwort", "in a 15-foot radius around its body")
    const ring = shape === 'sphere' && txt.match(/\bradius (?:aura )?(?:around|surrounding) (?:(it|itself|him|himself|her|herself|them|themselves)\b|(?:its|his|her|their) body\b|(?:the )?([\w'’-]+))/i);
    if (ring && (!ring[2] || (self && ring[2].toLowerCase() === self.toLowerCase()))) return { shape: 'emanation', size };
    // "darkens the area around its body in a 15-foot radius"
    if (shape === 'sphere' && /\baround (?:itself|himself|herself|(?:its|his|her) body) in an? [\d-]+[- ]?(?:foot|feet|ft\.?)[- ]radius\b/i.test(txt)) return { shape: 'emanation', size };
    if ((shape === 'sphere') && /cent(?:er|re)d on (?:itself|himself|herself|themselves|it|the \w+)\b/i.test(txt)) return { shape: 'emanation', size };
    // "Each creature of its choice in a 10 ft. radius must …", with no point named: round itself
    if (shape === 'sphere' && new RegExp(AREA_WHO + '[^.]{0,40}? (?:with)?in an? \\d+[- ]?(?:foot|feet|ft\\.?)[- ]radius,? (?:must|makes?|takes?|have to|has to|is|are)\\b', 'i').test(txt) && !/\bpoint\b|\bcent(?:er|re)d\b|\bwithin \d/i.test(txt)) return { shape: 'emanation', size };
    // "a 20-foot Cube originating from Demir" / "centered on itself": a square around the creature, which it isn't caught in
    const me = self ? '|' + self.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    if (shape === 'cube' && new RegExp('(?:originating from|centered on|centred on|around) (?:itself|it|him|her|them|the \\w+' + me + ')\\b', 'i').test(txt)) return { shape: 'emanation', size: Math.max(5, Math.floor(size / 10) * 5), square: true };
    return { shape, size };
  }
  // "Magma erupts from a point … Each creature within 10 feet of that point …": a sphere on that point
  m = txt.match(/(?:each|every|all|any) (?:other )?creatures?[^.]{0,60}?within (\d+) (?:feet|ft\.?) of (?:that|the|this) point\b/i);
  if (m) return { shape: 'sphere', size: +m[1] };
  m = txt.match(new RegExp(AREA_WHO + '[^.]{0,60}?within (\\d+) (?:feet|ft\\.?)(?! of (?:a|an|the) (?:point|target))', 'i'));
  if (!m) m = txt.match(/(?:^|[.:]\s+)(?:Other |Enemy |Hostile )?creatures within (?:a )?(\d+)[- ](?:feet|ft\.?|foot radius)(?! of (?:a|an|the) (?:point|target))[^.]{0,60}?\b(?:must|makes?|take)\b/i);      // "Creatures within 60 feet must succeed on …"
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
/* the part of a save entry its effect is read from (docs/ai-v2.md "Fanmade statblocks, round 2"): from the sentence with the save on, when a condition is
   named there; without the sentences on averting one's eyes and on teleporting out of an area, which name conditions the effect does not give */
function effectText(txt) {
  const ss = String(txt || '').split(/\.\s+(?=[A-Z])/), keep = [];
  let avert = false;
  for (const s of ss) {
    if (/\bavert(?:s|ing)?\b/i.test(s)) { avert = true; continue; }
    if (avert && /^If (?:it|he|she|they|the (?:creature|target)|a (?:creature|target)) (?:does|do|did) so\b|^If (?:it|the creature|the target) looks at\b/i.test(s)) continue;
    if (/\btries to (?:use|leave)\b[^.]*\b(?:teleport|interplanar)/i.test(s)) continue;
    keep.push(s);
  }
  const at = keep.findIndex(s => /\bsaving throw\b/i.test(s) && /\bDC\b/.test(s)), from = at > 0 ? keep.slice(at).join('. ') : '';
  return from && conditionIn(from) ? from : keep.join('. ');
}
const NAMED_CONDS = ['Paralyzed', 'Stunned', 'Petrified', 'Unconscious', 'Restrained', 'Frightened', 'Poisoned', 'Blinded'];
/* "has disadvantage on its next attack", "on the next attack roll it makes before the end of its next turn": one attack, not every one */
const NEXT_ATTACK = /\bdisadvantage on (?:the|its|his|her|their) next (?:weapon |melee |ranged )?attack\b/i;
const NO_ACTIONS = /\b(?:can(?:'|’)?t|cannot|can not|unable to) take (?:any )?actions?\b(?! other)/i;      // ("retches and can't take actions for 1 minute")
function conditionIn(txt) {
  if (NEXT_ATTACK.test(txt) && !namedCondition(txt)) return 'Attacks with Disadvantage';
  if (/disadvantage on (?:ability checks(?: and|,) )?(?:(?:all|each) )?(?:weapon )?attack rolls?\b|make the attack with disadvantage|makes? (?:the|its|that) attack (?:roll )?with disadvantage|attack rolls? (?:\w+ ){0,3}(?:has|have|are made with) disadvantage/i.test(txt)) {
    // "is frightened for 1 minute. While frightened, it has disadvantage on attack rolls …": the condition named, not what comes with it
    const c = namedCondition(txt);
    return NAMED_CONDS.indexOf(c) >= 0 ? c : 'Attacks with Disadvantage';
  }
  if (/(?:attack rolls )?against (?:it|them|the target) (?:have|has|are made with) advantage|\bgrants? advantage on (?:all )?attack rolls against (?:it|them|the target|that creature)\b/i.test(txt)) return 'Is attacked with Advantage';
  if (/\bcompelled\b|\b(?:must|or) (?:use its (?:action|turn)|spend its action)/i.test(txt)) return 'Incapacitated';
  return namedCondition(txt) || (NO_ACTIONS.test(txt) ? 'Incapacitated' : null);
}
function namedCondition(txt) {
  for (const [w, c] of CONDITION_WORDS) if (new RegExp('\\b(?:be|is|become|becomes|becoming|are|has the|have the|knocked|falls?)\\s+(?:\\w+\\s+){0,2}' + w, 'i').test(txt) || new RegExp('\\b' + w + '\\b condition', 'i').test(txt)) return c;
  // after a save, with no verb of its own: "8d8 psychic damage and stunned until the end of its next turn", "DC 15 Wisdom saving throw or frightened for 1 minute"
  if (/\bDC \d/.test(txt)) for (const [w, c] of CONDITION_WORDS) if (new RegExp('(?:\\band|\\bor|,|:)\\s+(?:is\\s+)?' + w + '\\b\\s*(?:for\\b|until\\b|and\\b|as (?:its|his|her|their|the)\\b|on a fail|\\(|[.;,]|$)', 'i').test(txt)) return c;
  if (/\b(?:or|and|creature|target|it) (?:magically )?(?:falls?|be put) (?:in a deep |into a (?:deep |magical )?)?(?:asleep|sleep)\b/i.test(txt)) return 'Unconscious';
  return null;
}
/* "its Hit Point maximum decreases by an amount equal to the (Necrotic) damage taken" (ext.onHit.maxDrain: the share of the damage dealt, that
   type's part of the dice when it names one) and "the vampire regains Hit Points equal to that amount" (ext.onHit.drain, the same share) */
/* a curse that stops healing (Rotting Fist): { noHeal, noLongRest, hpMaxDaily: dice lost each 24 hours, dust: dies at 0 from the attack }; null without one */
function curseIn(txt) {
  const s = String(txt || '');
  // (2014: "or be cursed with mummy rot. The cursed target can't regain hit points, and its hit point maximum decreases by 10 (3d6) for every 24 hours")
  if (!/\b(?:is|be|becomes?) (?:cursed|diseased)\b/i.test(s) || !/\b(?:While (?:cursed|diseased), the target|The (?:cursed|diseased) (?:target|creature)) (?:can(?:'|’)?t|cannot|can not) regain hit ?points\b/i.test(s)) return null;
  const mx = s.match(/\bhit ?point max\w* (?:decreases|is reduced) by \d+ \(([\dd+\-\s]+)\) (?:for )?every 24 hours\b/i);
  const out = { noHeal: true };
  if (/\bgains no benefit from finishing a Long Rest\b/i.test(s)) out.noLongRest = true;
  if (mx) out.hpMaxDaily = cleanDice(mx[1]);
  if (/\bdies and turns to dust if reduced to 0 Hit Points by this attack\b/i.test(s)) out.dust = true;
  return out;
}
/* "The target can't regain hit points until the start of the knight's next turn", "While poisoned in this way, it can't regain hit points" (docs/ai-v2.md
   "Fanmade statblocks, round 2"): { when: 'start' | 'end' (of its next turn), or 'cond' (as long as the effect it comes with) }, or null. Healing barred only
   from a rest, by one kind of magic or off some place is not this */
function healStop(txt) {
  const m = String(txt || '').match(/\b(?:can(?:'|’)?t|cannot|can not) regain (?:any )?hit ?points\b([^.;]*)/i);
  if (!m) return null;
  if (/\b(?:from resting|by nonmagical|by finishing|during a|unless)\b/i.test(m[1])) return { odd: true };
  const u = m[1].match(/\buntil the (start|end) of\b[^.;]*?\bnext turn\b/i);
  return { when: u ? u[1].toLowerCase() : 'cond' };
}
const healStopSays = w => w === 'start' ? 'until the start of its next turn' : w === 'end' ? 'until the end of its next turn' : 'while the effect lasts';
/* the Confusion spell's effect by reference or in words ("be subjected to the confusion spell for 1 minute", "become confused until the end of its next
   turn. While confused … it uses its action to make a melee or ranged attack against a randomly determined creature"): the text with the effect written as
   Incapacitated, for the readers below, and kind, what ext.confuse holds (true: the spell's d10; 'attack': always the attack). null when it says none */
const CONFUSE_RE = /\b(?:be (?:subjected to|affected by|under)|is (?:subjected to|affected by|under)|functions? under|(?:automatically )?becomes? affected by|suffers?) (?:the )?(?:effects? of (?:the |a )?)?confusion(?: spell)?(?! of\b)\b|\b(?:be|becomes?|is) confused\b(?! (?:with|by|for(?! (?:\d|an? |one |the next ))) ?\b)|\bhas the Confused condition\b/i;
function confuseIn(txt) {
  const s = String(txt || ''), m = s.match(CONFUSE_RE);
  if (!m || /\bany combination of\b/i.test(s.slice(m.index, m.index + 60))) return null;
  const attack = /\bconfused\b[^.]*\baction to (?:make|attack)\b[^.]*\brandom/i.test(s);
  const rest = s.slice(m.index), timed = /^[^.]*\buntil the (?:start|end) of\b/i.test(rest) || /\brepeats? the (?:saving throw|save)\b/i.test(rest);
  return { text: s.slice(0, m.index) + 'has the Incapacitated condition' + s.slice(m.index + m[0].length).replace(/\bWhile (?:the \w+ is )?confused\b[^.]*\./i, '') + (timed ? '' : ' It repeats the save at the end of each of its turns.'), kind: attack ? 'attack' : true };
}
const confuseSays = k => k === 'attack' ? 'a confused creature strikes at a random creature in reach on its turn and has no reactions (War Table; a plain export has it Incapacitated)'
  : 'a confused creature rolls a d10 each turn as the Confusion spell says, with no reactions or bonus actions (War Table; a plain export has it Incapacitated)';
/* damage at the start of each of its turns ("While poisoned in this way, it takes 7 (2d6) fire damage at the start of each of its turns", "or lose 21 (6d6)
   hit points at the start of each of its turns due to a bleeding wound"; docs/ai-v2.md "Fanmade statblocks, round 2"): { text: the text without those words,
   at: where they stood, dot: { dice, type }, douse: a fire put out with an action }, or null. What a swallowed or engulfed creature takes, and what comes from
   standing in an area, is read elsewhere */
const TURN_DMG = '(?:\\d+\\s*\\(\\s*([\\dd+\\-\\s]+?)\\s*\\)|(\\d*d\\d+(?:\\s*[+-]\\s*\\d+)?))\\s*(?:([a-z]+)\\s+damage|hit ?points)';
const WHOSE_TURN = "(?:its|his|her|their|his or her|(?:the )?[\\w'’\"-]+(?: [\\w'’\"-]+){0,3}['’]s?) turns?";
const DOT_RES = [
  new RegExp('(?:,?\\s*\\b(?:and|also)\\s+)?(?:\\b(?:it|he|she|they|the (?:\\w+ )?(?:target|creature)|(?:a|an) (?:\\w+ )?(?:creature|target))\\s+(?:also )?)?\\b(?:takes?|loses?)\\s+' + TURN_DMG
    + '[^.;]{0,60}?\\s+at the (?:start|beginning) of (?:each of )?' + WHOSE_TURN + '\\b', 'i'),
  new RegExp('\\bAt the (?:start|beginning) of (?:each (?:of ' + WHOSE_TURN.slice(0, -7) + ' turns|turn)|' + WHOSE_TURN + '),? (?:the (?:\\w+ )?(?:target|creature)|that creature|it) takes? ' + TURN_DMG, 'i'),
  // "or ignite in flames. At the start of each of the target's turns, the target makes another Constitution saving throw, taking 4 (1d8) fire damage on a
  // failed save, or ending the effect on a success": the save it lasts by
  new RegExp('\\bAt the (?:start|beginning) of (?:each of )?' + WHOSE_TURN + ',? (?:the (?:target|creature)|it) (?:must )?(?:makes?|repeats?) (?:another|a|the)(?: DC \\d+)?(?: \\w+)? saving throw, taking '
    + TURN_DMG + ' on a fail(?:ed save|ure),? (?:or|and) ending the effect(?: on itself)? on a success(?:ful save)?', 'i')];
function dotIn(txt) {
  const t = String(txt || '');
  for (const re of DOT_RES) {
    const m = re.exec(t);
    if (!m) continue;
    const from = t.lastIndexOf('. ', m.index) + 1, to = t.indexOf('. ', m.index + m[0].length), s = t.slice(from, to < 0 ? t.length : to);
    if (/\b(?:swallow|engulf|absorb|inside|attached|aura|infesting)\w*\b|\beach (?:target|creature)\b[^.]*\bgrappled by\b|\bcreature (?:that|who) (?:starts|ends|enters|touches)\b/i.test(s)) continue;
    const dice = cleanDice(m[1] || m[2]).replace(/^d/, '1d'), type = DAMAGE_TYPES.indexOf((m[3] || '').toLowerCase()) >= 0 ? m[3].toLowerCase() : '';
    // (fire a creature puts out with its action is the Burning of the rules, with these dice)
    const douse = type === 'fire' && /\baction to (?:douse|extinguish|put out|smother)\b/i.test(t) && !/\bsaving throw\b/i.test(t.slice(m.index));
    return { text: t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length), at: m.index, dot: { dice, type }, douse };
  }
  return null;
}
const dotNote = (name, d, gated) => `${name}: ${gated ? 'on a failed save the target takes' : 'the target takes'} ${d.dice} ${d.type ? d.type + ' ' : ''}damage at the start of each of its turns while it lasts (War Table; a plain export leaves it out).`;
/* "starts burning" (SRD 5.2 Burning: 1d4 Fire at the start of each of its turns until put out; docs/ai-v2.md "Burning and jumps"): per sentence,
   { creature: a creature it lands on starts burning, object: flammable objects do too (the map's fuel) }, or null. A sentence naming only objects
   ("If the target is a flammable object that isn't being worn or carried, it starts burning") gives { creature: false, object: true } */
function burnIn(txt) {
  let out = null;
  for (const s of String(txt || '').split(/\.\s+/)) {
    if (!/\bstarts? burning\b|\bcatch(?:es)? fire\b|\bis set (?:on fire|ablaze)\b/i.test(s)) continue;
    out = out || { creature: false, object: false };
    if (/\bcreatures?\b|\btarget is a creature\b/i.test(s)) out.creature = true;
    if (/\bobjects?\b/i.test(s)) out.object = true;
  }
  return out;
}
const burnNote = (name, who, dice) => `${name}: ${who} starts burning: ${dice || '1d4'} fire damage at the start of each of its turns until it puts the fire out (its action, and it lies prone) or goes into deep water (War Table).`;
const drainNote = (name, dr) => `${name}: it regains ${dr.drain < 1 ? Math.round(dr.drain * 100) + '% of ' : ''}the damage it deals as hit points (War Table).`;
function drainIn(txt, parts) {
  const m = String(txt || '').match(/Hit Point maximum (?:decreases|is (?:also )?(?:reduced|decreased)) by (?:an amount equal to )?the (?:(\w+) )?damage (?:taken|dealt)/i);
  // "The gravecrawler regains a number of hit points equal to half the amount of damage dealt": the heal alone
  const hb = !m && String(txt || '').match(/\bregains (?:a number of )?hit ?points equal to (half (?:of )?)?(?:the )?(?:(?:amount|total) of )?(?:([a-z]+) )?damage (?:dealt|taken|done|inflicted|the target (?:takes|took))/i);
  if (hb) {
    const y = (hb[2] || '').toLowerCase(), a = parts.reduce((s, p) => s + p.avg, 0), b = DAMAGE_TYPES.includes(y) ? parts.filter(p => p.type === y).reduce((s, p) => s + p.avg, 0) : a;
    return a > 0 && b > 0 ? { drain: Math.round((hb[1] ? 50 : 100) * b / a) / 100 } : null;
  }
  if (!m) return null;
  const ty = m[1] && DAMAGE_TYPES.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : null;
  const all = parts.reduce((s, p) => s + p.avg, 0), part = ty ? parts.filter(p => p.type === ty).reduce((s, p) => s + p.avg, 0) : all;
  const share = all > 0 && part > 0 ? Math.round(100 * part / all) / 100 : 1;
  const out = { maxDrain: share };
  if (/\bregains Hit Points equal to that amount\b/i.test(txt)) out.drain = share;
  return out;
}
/* a two-stage save (2024: "First Failure: The target has the Restrained condition and repeats the save at the end of its next turn … Second Failure:
   The target has the Petrified condition instead of the Restrained condition"): the first condition, the worse one, whether the worse one repeats
   its own save (Paralyzing Breath) and whether it ends on damage (Sleep Breath); null without a "Second Failure:". The engine's ext.thenOn. */
function twoStage(txt) {
  const m = String(txt || '').match(/\b(?:First )?Failure\s*:\s*([^]*?)\bSecond Failure\s*:\s*([^]*?)(?=\b(?:Success|Failure)\s*:|$)/i);
  if (!m) {
    // 2014: "begins to turn to stone and is restrained. It must repeat the saving throw at the end of its next turn. On a success, the effect ends. On a
    // failure, the creature is petrified until freed …", "a restrained creature repeats the save at the end of its next turn: on a failure it is petrified"
    const s = String(txt || ''), r = s.match(/\brepeats? the (?:saving throw|save) at the end of (?:its|their) next turn\b/i);
    if (!r) return null;
    const w = s.slice(r.index + r[0].length).match(/\bon a (?:failure|failed (?:save|saving throw)),? ([^.]*)/i);
    const b = s.slice(0, r.index).replace(/[^.]*\bby 5 or more\b[^.]*(?:\.|$)/gi, ' ');
    const first = conditionIn(b), then = w ? conditionIn(w[1]) : null;
    return first && then && first !== then ? { first, then, repeat: false, wake: false } : null;
  }
  const first = conditionIn(m[1]), then = conditionIn(m[2].replace(/,?\s*instead of the \w+ condition/gi, ''));
  if (!first || !then || first === then) return null;
  return { first, then, repeat: /\brepeats the save at the end of each of its turns\b/i.test(m[2]), wake: /\bends (?:for the target )?if it takes damage\b/i.test(m[2]) };
}
const twoStageOn = (ts, buff, ext) => {
  buff.duration = 'repeat the save each round'; buff.condition = ts.first;
  ext.thenOn = ts.then;
  if (ts.repeat) ext.thenRepeat = true;
  if (ts.wake) ext.endsOnDamage = true;
};
/* the further conditions of one effect (docs/ai-v2.md "The last of the SRD", 1): "has the Frightened and Incapacitated conditions", "While Poisoned, the
   target has the Paralyzed condition", "has the Deafened condition". The strongest is the buff's condition (what the export and the AI's effect value
   read), the rest ext.also (War Table; the export keeps one). A swallow's or a grapple's own pair is not one (ext.swallow, ext.grapple). null: one condition. */
const COND_STRENGTH = ['Paralyzed', 'Stunned', 'Petrified', 'Unconscious', 'Incapacitated', 'Restrained', 'Blinded', 'Frightened', 'Poisoned', 'Attacks with Disadvantage', 'Is attacked with Advantage'];
const condWord = w => { const c = CONDITION_WORDS.find(([x]) => x === String(w).toLowerCase()); return c ? c[1] : /^deafened$/i.test(w) ? 'Deafened' : null; };
function condsAlso(txt, cond) {
  const t = String(txt || '').replace(/[^.]*\b(?:swallow|grappl|grapple ends)[^.]*\./gi, ' ');
  const got = [];
  const pair = t.match(/\bhas the (\w+)(?:, (\w+),)? and (\w+) conditions\b/i);
  if (pair) [pair[1], pair[2], pair[3]].forEach(w => { const c = w && condWord(w); if (c) got.push(c); });
  // the 2014 wording ("is blinded and deafened", "becomes frightened, poisoned, and stunned")
  const pr14 = !pair && t.match(/\b(?:be|is|are|becomes?) (?:magically )?(\w+)(?:, (\w+),?)?(?:, (\w+),?)? and (\w+)\b/i);
  if (pr14) { const cs = [pr14[1], pr14[2], pr14[3], pr14[4]].filter(w => w && !/^invisible$/i.test(w)).map(condWord); if (cs.every(Boolean)) cs.forEach(c => got.push(c)); }
  const wh = t.match(/\bWhile (\w+), the target (?:also )?has the (\w+) condition\b/i) || t.match(/\bWhile (\w+)(?: (?:in )?this way)?, (?:the|a) (?:target|creature) is (?:also )?(\w+)\b/i);
  if (wh && condWord(wh[2]) && !/^(?:charmed|grappled)$/i.test(wh[1])) [wh[1], wh[2]].forEach(w => { const c = condWord(w); if (c) got.push(c); });
  // "has the Charmed condition … While Charmed, the target has the Incapacitated condition" (Luring Song): Charmed is a condition of its own on the War
  // Table (condWord reads it as the export's Incapacitated), held beside the other in ext.also (charmedBy reads it there)
  const chm = wh && /^charmed$/i.test(wh[1]) && /\bhas the Charmed condition\b|\b(?:be|is|becomes?) (?:magically )?charmed\b/i.test(t) ? condWord(wh[2]) : null;
  if (chm) return { cond: chm, also: ['Charmed'] };
  if (/\bDeafened condition\b|\b(?:is|be|becomes?|becoming) (?:also )?(?:\w+,? and )?deafened\b/i.test(t)) got.push('Deafened');
  if (cond) got.push(cond);
  const all = got.filter((c, i) => got.indexOf(c) === i);
  if (all.length < 2 && !(all.length === 1 && all[0] === 'Deafened' && !cond)) return null;
  const rank = c => { const i = COND_STRENGTH.indexOf(c); return i < 0 ? 99 : i; };
  const main = all.filter(c => c !== 'Deafened').sort((a, b) => rank(a) - rank(b))[0] || null;
  return { cond: main, also: all.filter(c => c !== main) };
}
/* two conditions with a length each (docs/ai-v2.md "Fanmade statblocks, round 2"): "is poisoned for 1 minute and stunned until the end of its next turn",
   "knocked prone and restrained", "paralyzed until … When the paralysis ends, the target is frightened for 1 minute". The stronger is the buff
   ({ cond, duration }), the other a buff of its own beside it (ext.andCond); null without such a pair */
const COND_ALT = '(paralyzed|stunned|petrified|unconscious|restrained|frightened|poisoned|blinded|incapacitated)';
const TIMED_RE = new RegExp('\\b' + COND_ALT + '(?: with [a-z\' ]{2,20}?)? ((?:for|until)\\b[^.;]{3,60}?),?(?: and|,)(?: also)?(?: is| be| becomes?)? ' + COND_ALT + '\\b([^.;]*)', 'i');
const PRONE_AND_RE = new RegExp('\\bknocked prone,? and (?:is |be |becomes? )?' + COND_ALT + '\\b([^.;]*)', 'i'), AND_PRONE_RE = new RegExp('\\b(?:be|is|becomes?) ' + COND_ALT + ' and (?:is )?(?:knocked )?prone\\b', 'i');
const AFTER_RE = new RegExp('\\bWhen the \\w+ ends, (?:the |that )?(?:target|creature|it) is ' + COND_ALT + '\\b([^.;]*)', 'i');
function condTimes(txt) {
  const t = String(txt || ''), again = /\brepeats? the (?:saving throw|save)/i.test(t);
  const len = (piece, c) => { const d = durationIn(piece, c); return d === 'repeat the save each round' && !again ? 'entire encounter' : d; };
  const af = t.match(AFTER_RE), first = af && conditionIn(t.slice(0, af.index));
  if (af && first) return { cond: first, duration: '1 round', and: [{ condition: condWord(af[1]), duration: len(af[2], null) }] };
  const pr = t.match(PRONE_AND_RE) || t.match(AND_PRONE_RE);
  if (pr) { const c = condWord(pr[1]); return { cond: c, duration: durationIn(pr[2] && /\b(?:for|until)\b/i.test(pr[2]) ? pr[2] : t, c), and: [{ condition: 'Prone', duration: 'until it stands up' }] }; }
  const m = t.match(TIMED_RE);
  if (!m || /\bwhile\b/i.test(m[2])) return null;
  const a = { c: condWord(m[1]), d: len(m[2], null) }, b = { c: condWord(m[3]), d: /\b(?:for|until)\b/i.test(m[4]) ? len(m[4], null) : len(m[2], null) };
  if (!a.c || !b.c || a.c === b.c) return null;
  const [hi, lo] = COND_STRENGTH.indexOf(a.c) <= COND_STRENGTH.indexOf(b.c) ? [a, b] : [b, a];
  return { cond: hi.c, duration: hi.d, and: [{ condition: lo.c, duration: lo.d }] };
}
function andCondOn(ct, buff, ext, name, notes) {
  if (!buff || buff.condition !== ct.cond) return;
  buff.duration = ct.duration;
  ext.andCond = ct.and;
  if (!notes.some(n => n.indexOf(name + ': also ') === 0)) notes.push(`${name}: also ${ct.and.map(c => c.condition.toLowerCase() + ' (' + c.duration + ')').join(', ')}, with a length of its own (War Table; the exported day has ${ct.cond} alone).`);
}
/* a table of numbered results ("1. Name. …", "2-3. Name. …") inside one entry: the row whose damage is nearest the rows' average stands for the table, since
   only one of them happens. { text, name, n } or null */
function tableRows(txt) {
  const re = /(?:^|\s)(\d{1,2})(?:-(\d{1,2}))?[.:)]\s+([A-Z][\w' -]{1,40}?)[.:]\s+/g, at = [];
  let m;
  while ((m = re.exec(txt))) { if (+m[1] === (at.length ? at[at.length - 1].hi + 1 : 1)) at.push({ i: m.index, end: m.index + m[0].length, hi: +(m[2] || m[1]), w: +(m[2] || m[1]) - +m[1] + 1, name: m[3].trim() }); }
  if (at.length < 3) return null;
  const rows = at.map((r, k) => ({ name: r.name, w: r.w, text: txt.slice(r.end, at[k + 1] ? at[k + 1].i : txt.length).trim() }));
  rows.forEach(r => { r.avg = damageParts(r.text).reduce((s, p) => s + p.avg, 0); });
  const mean = rows.reduce((s, r) => s + r.avg * r.w, 0) / rows.reduce((s, r) => s + r.w, 0), saves = rows.filter(r => saveInfo(r.text)), from = saves.length ? saves : rows;
  const best = from.slice().sort((a, b) => Math.abs(a.avg - mean) - Math.abs(b.avg - mean))[0], head = txt.slice(0, at[0].i).trim();
  return { text: head + ' ' + best.text, name: best.name, n: rows.length };
}
/* a save by degrees (2024: "Failure: … Failure by 5 or More: …", the Homunculus, the Pseudodragon): the plain failure's text and the worse one's condition,
   with the plain one kept beside it (ext.by5). null without it. The worse one lasts the fight when it names minutes or hours and no repeated save. */
function byFive(txt) {
  const s = String(txt || ''), m = s.match(/\bFailure by 5 or More\s*:\s*([^]*?)(?=\bSuccess(?:ful)?\s*:|$)/i);
  if (!m) {
    // 2014: "If the saving throw fails by 5 or more, the target is also paralyzed for the same duration.", "… is also unconscious while poisoned in this
    // way. The target wakes up if it takes damage …", "… is instantly petrified. Otherwise, a creature that fails the save …"
    const o = s.match(/(^|[.]\s+)(?:If|A|Any|Each) [^.]{0,60}?\bfail(?:s|ed)?\b[^.]{0,40}?\bby 5 or more,?([^.]*)\.?/i);
    if (!o) return null;
    const base = s.slice(0, o.index) + o[1] + s.slice(o.index + o[0].length), cz = confuseIn(o[2]), cond = cz ? 'Incapacitated' : conditionIn(o[2].replace(/\bwhile \w+ in this way\b/i, '')) || (/\bfalls? prone\b/i.test(o[2]) ? 'Is attacked with Advantage' : null);
    if (!cond) return null;
    const b = conditionIn(effectText(base)), same = /\bfor the same duration\b|\bwhile \w+ in this way\b/i.test(o[2]);
    const when = same || !/\b(?:for|until)\b/i.test(o[2]) ? base : o[2], dur = durationIn(when, cond);
    return { base, cond, confuse: cz ? cz.kind : false, also: /\balso\b/i.test(o[2]) && b && b !== cond ? [b] : [], prone: cond === 'Is attacked with Advantage',
      duration: cond === 'Petrified' || (dur === 'repeat the save each round' && !/\brepeats? the (?:save|saving throw)/i.test(s)) ? 'entire encounter' : dur, wake: /\bwakes? up if (?:it|they) takes? damage\b/i.test(s) };
  }
  const base = s.slice(0, m.index), worse = m[1], w = conditionIn(worse.replace(/^While \w+, /i, ''));
  if (!w) return null;
  const b = conditionIn(base.replace(/^[^]*?\bFailure\s*:/i, ''));
  return { base, cond: w, also: b && b !== w ? [b] : [], duration: /\b(?:1|one) minute|\bhour/i.test(worse + ' ' + base) && !/\brepeats? the (?:save|saving throw)/i.test(worse) ? 'entire encounter' : durationIn(worse, w),
           wake: /\bends early if the target takes (?:any )?damage\b/i.test(worse) };
}
const byFiveExt = b5 => Object.assign({ condition: b5.cond, duration: b5.duration }, b5.also.length ? { also: b5.also } : {}, b5.wake ? { wake: true } : {}, b5.prone ? { prone: true } : {}, b5.confuse ? { confuse: b5.confuse } : {});
const byFiveNote = (nm, cond, b5) => `${nm}: a failed save gives ${cond || 'its effect'}; failing by 5 or more gives ${b5.prone ? 'Prone' : b5.confuse ? 'the Confusion spell\'s effect' : b5.cond}${b5.also.length ? ' with ' + b5.also.join(', ') : ''}${b5.duration === 'entire encounter' ? ' for the fight' : ''}${b5.wake ? ', the ' + b5.cond + ' ending when it takes damage' : ''} (War Table; the export keeps the plain failure).`;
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
  if (cond === 'Attacks with Disadvantage' && NEXT_ATTACK.test(txt)) return 'until next attack made';
  // how long a failed save lasts is said before the success ("Success: The target is immune to this devil's Unnerving Gaze for 24 hours" is not it)
  const fs = txt.search(/\bFailure\s*:/i), ss = txt.search(/\bSuccess\s*:/i);
  if (fs >= 0 && ss > fs) txt = txt.slice(0, ss);
  if (/repeats? the (?:saving throw|save)|at the end of each of its turns|end of each of (?:its|their) turns/i.test(txt)) return 'repeat the save each round';
  if (/until the (?:end|start) of (?:its|his|her|their|your|(?:the )?[\w'-]+(?: [\w'-]+)?'s?) next turn/i.test(txt)) return '1 round';
  // "restrained … can use its action to make a DC 12 Strength check to break free": it lasts until it gets out
  if (cond === 'Restrained' && /\b(?:its|an|their) action\b[^.]*\bDC \d+[^.]*\bcheck\b|\bDC \d+[^.]*\bcheck\b[^.]*\b(?:free|escape|end)/i.test(txt)) return 'repeat the save each round';
  if (/\b(?:1|one) minute|\bhour|until it is freed|until the grapple ends|escape DC/i.test(txt)) return 'repeat the save each round';
  return '1 round';
}
function rangeOf(txt, fallback) {
  let m = txt.match(/reach\s*(\d+)\s*(?:ft|feet)/i);
  const reach = m ? +m[1] : null;
  m = txt.match(/range\s*(\d+)(?:\s*\/\s*(\d+))?\s*(?:ft|feet)/i) || txt.match(/\brange\s*(\d+)\s*\/\s*(\d+)\b/i);      // ("range 80/320, one target")
  const range = m ? +m[1] : null, long = m && m[2] && +m[2] > +m[1] ? +m[2] : 0;     // "range 30/120 ft.": the long range (docs/ai-v2.md "Long range and the next turn's attack")
  if (reach !== null && range !== null) return long ? { melee: reach, ranged: range, long } : { melee: reach, ranged: range };
  if (range !== null) return long ? { ranged: range, long } : { ranged: range };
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
  if (/speed (?:is |becomes )?(?:reduced to|becomes|is) 0|speed of 0|\bspeed 0\b|can't move|cannot move|spend(?:s)? (?:all )?its movement|uses? (?:all )?its movement/i.test(txt)) ext.speedBonus = -60;
  else if (/speed (?:is )?halved|half (?:its|their) speed|speed (?:is )?(?:reduced|decreased) by half/i.test(txt)) { ext.speedBonus = -15; Object.defineProperty(ext, 'half', { value: true, enumerable: false }); }   // half: a save effect makes it × 0.5 (saveRiders)
  else { const m = txt.match(/speed (?:(?:is )?reduced|decreases) by (\d+) (?:feet|ft)/i); if (m) ext.speedBonus = -(+m[1]); }
  if (/\b(?:can(?:'|’)t|cannot|can not|unable to) (?:take|use|make) (?:any )?(?:a )?reactions?\b|\bno reactions\b/i.test(txt)) ext.onHit = { noReactions: true };
  // "This reduction stacks, to a maximum of 20 feet" and how long it lasts (docs/ai-v2.md "Violana Minuzzi"): read by the hit's caller, not part of the save path
  if (ext.speedBonus && ext.speedBonus > -60 && !ext.half) {
    const st = txt.match(/\b(?:this reduction|the reduction|it|these reductions) stacks?,?\s*(?:up )?to a maximum of (\d+) (?:feet|ft)/i);
    if (st) Object.defineProperty(ext, 'slowCap', { value: +st[1], enumerable: false });
    const ls = /until the end of (?:its|their|the target's) next turn/i.test(txt) ? 'endNext' : /until the start of (?:its|their|the target's) next turn/i.test(txt) ? 'startNext' : '';
    if (ls) Object.defineProperty(ext, 'slowLasts', { value: ls, enumerable: false });
  }
  return Object.keys(ext).length ? ext : null;
}
/* a hit's own slow as onHit fields: the plain one (slow, until the start of the attacker's next turn, as before), or a stacking one with its cap and length */
const slowFields = mv => Object.assign({ slow: -mv.speedBonus }, mv.slowCap ? { slowCap: mv.slowCap, slowLasts: mv.slowLasts || 'startNext' } : {});
/* "Violana chooses a bolt for each attack: - Hobble. … - Vein. …" (docs/ai-v2.md "Violana Minuzzi"): an option chosen for each swing (ext.pick). txt is what
   follows the colon, bullets the entry's own bullets when it had them. Each option's effect is read by its wording: a slow (stacking or not), a crit range,
   extra damage on a hit, reactions blocked; an option with nothing readable is left out with a note. Returns [{ name, onHit, critOn, extra }] */
/* a crit range of its own: "scores a critical hit on a roll of 19 or 20", "… 18, 19 or 20", "… 18–20"; the lowest number (15-19), else 0 */
function critRange(t) {
  // (also "critically hits on a 19 or 20", "this attack is a critical hit on a die roll of 18–20", "crits on a 19-20")
  const m = String(t || '').match(/\b(?:scores? a critical hit|critically hits?|(?:is )?a critical hit|crits?) on an? (?:(?:natural |attack |die |d20 )*rolls? of (?:an? )?|natural )?(\d+)(?:\s*[–-]\s*20\b|(?:,\s*\d+)*,?\s+or\s+(?:a )?20\b)/i);
  return m && +m[1] >= 15 && +m[1] < 20 ? +m[1] : 0;
}
function pickOptions(txt, bullets, notes, nm) {
  const raw = bullets && bullets.length ? bullets.slice() : String(txt || '').split(/\s(?=[A-Z][\w'’-]*(?: [A-Z][\w'’-]*){0,3}\.\s)/);
  const out = [];
  for (const b of raw) {
    const m = String(b).trim().match(/^([A-Z][\w'’ -]{0,40}?)\.\s+([\s\S]*)$/);
    if (!m) continue;
    const name = m[1].trim(), t = m[2], o = { name };
    const mv = movementEffect(t);
    if (mv && mv.speedBonus) o.onHit = slowFields(mv);
    if (mv && mv.onHit) o.onHit = Object.assign({}, o.onHit, mv.onHit);
    const cr = critRange(t);
    if (cr) o.critOn = cr;
    const ex = t.match(/\bdeals? an extra \d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage/i);
    if (ex) o.extra = { dice: cleanDice(ex[1]), type: (ex[2] || '').toLowerCase() };
    if (Object.keys(o).length > 1) out.push(o);
    else notes.push(`${nm.name}: the option "${name}" has no effect the War Table reads; left out.`);
  }
  return out;
}
const pickWords = o => [o.onHit && o.onHit.slow ? `speed −${o.onHit.slow} ft${o.onHit.slowCap ? ' (stacks to ' + o.onHit.slowCap + ')' : ''}` : '', o.onHit && o.onHit.noReactions ? 'no reactions' : '',
  o.critOn ? `crits on ${o.critOn}-20` : '', o.extra ? `+${o.extra.dice}${o.extra.type ? ' ' + o.extra.type : ''}` : ''].filter(Boolean).join(', ');

/* a push in an effect's text ("pushed up to 20 feet straight away from the elemental", "pushes the target 10 feet away"), as ext.onHit fields:
   the size limit its sentence or the targeting clause gives ("one Medium or smaller creature"), else any size. `at` is where it says it */
const NO_VERBAL = /\b(?:can(?:'|’)t|cannot|can not|unable to) (?:speak or |breathe or |breathe,? speak,? or )?cast (?:any )?spells\b/i;      // while it is held (ext.grapple.noSpells)
const PUSHED ='\\b(?:pushed|knocked|thrown|hurled|flung|shoved|(?:pushes|knocks|throws|hurls|flings) (?:the target|the creature|that creature|it|them|him|her))\\s+';
const PUSH_RES = [new RegExp(PUSHED + '(?:up to\\s+)?(\\d+)\\s*(?:feet|ft\\.?)\\s*(?:straight\\s+)?(?:away|back)', 'i'),
  new RegExp(PUSHED + '(?:straight\\s+)?away\\b[^.]{0,40}?\\b(\\d+)\\s*(?:feet|ft)', 'i'),
  // "pushed back 5 ft", "thrown 30 feet in a straight line, the direction being …"
  new RegExp(PUSHED + 'back(?:wards?)?\\s+(?:up to\\s+)?(\\d+)\\s*(?:feet|ft)', 'i'), new RegExp(PUSHED + '(?:up to\\s+)?(\\d+)\\s*(?:feet|ft\\.?)\\s+\\w+ (?:a|any) (?:straight line|(?:random )?direction)', 'i'),
  // "pushed 10 feet and knocked prone": no direction said is away
  new RegExp(PUSHED + '(?:up to\\s+)?(\\d+)\\s*(?:feet|ft\\.?)(?=\\s*(?:[.,;*)]|and\\b|or\\b|on\\b|if\\b|$))', 'i')];
const SIZE_WORDS = '(Tiny|Small|Medium|Large|Huge|Gargantuan)';
function pushIn(txt, whole) {
  const t = String(txt || ''), m = t.match(PUSH_RES[0]) || t.match(PUSH_RES[1]) || t.match(PUSH_RES[2]) || t.match(PUSH_RES[3]) || t.match(PUSH_RES[4]);
  // ("have its weapon knocked 10 feet in a random direction", "Spore Grenade (thrown 60 ft)": a thing, not the creature)
  if (!m || /\b(?:weapon|item|object|shield|it holds|holding) (?:is |are |be )?$/i.test(t.slice(0, m.index)) || (/^(?:thrown|hurled)/i.test(m[0]) && !/\b(?:is|are|be|being|and|or|gets?) $/i.test(t.slice(0, m.index)))) return null;
  const from = t.lastIndexOf('. ', m.index) + 1, to = t.indexOf('. ', m.index + m[0].length);
  const sz = t.slice(from, to < 0 ? t.length : to).match(new RegExp(SIZE_WORDS + '\\s+or\\s+smaller', 'i')) ||
    String(whole || t).match(new RegExp('\\b(?:one|each|a|any)\\s+' + SIZE_WORDS + '\\s+or\\s+smaller\\s+creature', 'i'));
  return { at: m.index, onHit: { push: +m[1], pushMaxSize: sz ? cap(sz[1].toLowerCase()) : 'Gargantuan' } };
}

/* what an attack does round its target whether it hits or not (docs/ai-v2.md "Fanmade statblocks, round 2"): { said: that sentence, burst: ext.burst, dc },
   or null. Only a burst with a save, damage and a radius round the target */
function burstIn(txt) {
  const m = String(txt || '').match(/\bHit or Miss\s*:\s*((?:The target and )?(?:each|all|every|any) (?:other )?creatures? [^.]{0,30}?\bwithin (\d+) (?:feet|ft) of (?:the target|it)\b[^.]*(?:\.|$))/i);
  const sv = m && saveInfo(m[1]), ps = m ? damageParts(m[1]) : [];
  if (!m) {
    // "7 (1d10 + 2) bludgeoning damage, and each creature other than the bender within 10 feet that can … must succeed on a DC 12 Constitution saving throw or
    // take 11 (2d10) thunder damage": on a hit, round the attacker (burst.from 'self'; burst.hit: not on a miss)
    const h = String(txt || '').match(/(?:,? and |\. )(each (?:other )?creature (?:other than (?:the )?([\w'’ -]{1,40}?) )?(?:that is )?within (\d+) (?:feet|ft)(?: of (it|him|her|them|the target|the [\w'’ -]{1,40}?))?(?=[ ,])[^.]*\bsaving throw\b[^.]*(?:\.|$))/i);
    const s2 = h && saveInfo(h[1]), p2 = h ? damageParts(h[1]) : [];
    if (!s2 || !s2.ab || !p2.length || (!h[2] && !h[4]) || /\bgrappl|\bswallow/i.test(h[1])) return null;
    const round = /^the target$/i.test(h[4] || '') || (!h[2] && /^(?:it|him|her|them)$/i.test(h[4] || '')) ? null : 'self';      // ("within 5 feet of it", said of the target)
    const b2 = { radius: +h[3], dice: cleanDice(p2.map(p => p.dice).join(' + ')), save: s2.ab, type: p2[0].type, hit: true };
    if (round) { b2.from = round; b2.self = true; }
    if (HALF_RE.test(h[1]) || /\bor half (?:that|as much|the damage)\b/i.test(h[1])) b2.half = true;
    return { said: h[0], burst: b2, dc: s2.dc };
  }
  if (!sv || !sv.ab || !ps.length) return null;
  const b = { radius: +m[2], dice: cleanDice(ps.map(p => p.dice).join(' + ')), save: sv.ab, type: ps[0].type };
  if (/^The target and\b|\bincluding the (?:initial |original )?target\b/i.test(m[1])) b.self = true;
  if (HALF_RE.test(m[1]) || /\bor half (?:that|as much|the damage)\b/i.test(m[1])) b.half = true;
  return { said: m[0], burst: b, dc: sv.dc };
}

/* rules inside an entry that are about something else than its own failed save or hit (docs/ai-v2.md "Accuracy check on fanmade imports"): what a helper pays to
   free a creature, what it costs to end the effect early, what a score of 0 does. Taken out, so their dice and conditions join nothing, and named */
const SIDE_RULES = [
  /,? (?:and )?tak(?:ing|es) (?:\d+ ?\()?\d*d\d+[^.;]*?damage (?:for each attempt|for each try|each time (?:it|they) (?:tries|try|does so))/i,
  /(?:^|[.;]\s+)(?:An?|Any|The|Each) (?:\w+ )?(?:creature|target) that does so (?:also )?(?:takes?|must|loses?) [^.]*/i,
  /(?:^|\.\s+)If (?:this|the|that) [^.,]{1,40}? (?:reduces?|drops?|lowers?) [^.,]{1,40}? score to 0(?: or (?:less|lower))?,[^.]*/i,
  // what touching the ground it leaves does, and what it does to itself when its own check fails ("The soldier has to succeed a DC 17 … or take 22 (4d10) …")
  /(?:^|\.\s+)(?:An?|Any|Each) (?:creature|object)(?: or (?:creature|object))? that touches (?:one of )?(?:this|these|the) (?:surfaces?|pools?|ground|area|puddles?)\b[^.]*\bdamage\b[^.]*/i,
  /(?:^|\.\s+)The (?!(?:target|creature)\b)[\w'’ -]{2,40}? has to (?:first )?(?:succeed|make)\b[^.]*\bor takes? \d[^.]*/i,
  // damage by the foot walked or thrown, and damage each time something else happens
  /(?:^|\.\s+)[^.]*\bdamage (?:for (?:each|every) (?:\d+|five|ten) (?:feet|ft\.?|foot)\b)[^.]*/i,
  /(?:^|\.\s+)For (?:each|every) (?:\d+|five|ten) (?:feet|ft\.?) [^.]*\bdamage\b[^.]*/i,
  /(?:^|\.\s+|,? and )(?:(?:it|he|she|they|the (?:target|creature)|a creature) )?takes \d+ ?\([^)]*\) [a-z]+ damage (?:whenever|each time|every time) (?:it|he|she|they) (?:sees?|hears?|moves?|attacks?|casts?|makes?|deals?)\b[^.]*/i];
function sideRules(txt, name, notes) {
  let t = String(txt || '');
  for (const re of SIDE_RULES) {
    const m = t.match(re);
    if (!m) continue;
    t = t.slice(0, m.index) + t.slice(m.index + m[0].length);
    notes.push(`${name}: "${m[0].replace(/^[.,\s]+/, '').trim()}" isn't modelled.`);
  }
  return t;
}

/* a lowered ability score (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained"): "the target's Strength score is reduced by 1d4", "have their
   Constitution score reduced by 1d8", "The target dies if this reduces its Strength to 0", "This reduction lasts until the target finishes a short or long
   rest". { D: ext.onHit.scoreDrain, said (what a 0 does that isn't modelled), at (where it stands), text: the rest, so its dice and conditions join nothing };
   null when nothing says so, or when it comes by the turn, the hour or the week (named by sayMissed) */
const ABS = '(?:strength|dexterity|constitution|intelligence|wisdom|charisma)', AB_KEY = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const ABL = `(${ABS}(?:(?:,? and |,? or |, )(?:(?:its|his|her|their) )?${ABS})*)`, AMT = '(\\d+(?: ?\\(\\d+d\\d+(?: ?[+-] ?\\d+)?\\)|d\\d+(?: ?[+-] ?\\d+)?)?)';
const SCORE_RES = [
  new RegExp(`(?:,? (?:and|or) )*(?:(?:the |that |a |an )?(?:[a-z]+ )?(?:target|creature|victim)(?:['’]s)? |(?:its|his|her|their|the) )?${ABL} (?:ability )?scores?(?: of (?:the |all |each )?(?:affected )?(?:creatures?|targets?))? (?:(?:is|are) (?:also )?)?(?:reduced|decreased|lowered|decreases?|drops?) by ${AMT}(?! ?(?:every|each|per|feet|ft))(?: points?)?`, 'i'),
  new RegExp(`(?:,? (?:and|or))* ?\\b(?:have|has|having) (?:its|it['’]s|his|her|their) ${ABL}(?: ability)?(?: scores?)? (?:reduced|decreased|lowered) by ${AMT}(?! ?(?:every|each|per|feet|ft))(?: points?)?`, 'i'),
  new RegExp(`(?:,? (?:and|or))* ?\\b(?:lose|loses|losing) ${AMT} (?:points? (?:of|from) (?:(?:its|his|her|their) )?)?${ABL}(?: score)?(?! (?:saving|check|modifier))`, 'i')];
const amtDice = s => { const m = s.match(/\(([^)]+)\)/); return (m ? m[1] : s).replace(/\s/g, ''); };
function scoreIn(txt) {
  let t = String(txt || ''), D = null, at = -1;
  for (let k = 0; k < 4; k++) {
    let hit = null, dice = '', abs = '';
    SCORE_RES.forEach((re, i) => { const m = t.match(re); if (m && (!hit || m.index < hit.index)) { hit = m; dice = i === 2 ? m[1] : m[2]; abs = i === 2 ? m[2] : m[1]; } });
    if (!hit) break;
    const from = t.lastIndexOf('. ', hit.index) + 1, stop = t.slice(hit.index + hit[0].length).search(/\.(?:\s|$)/), end = stop < 0 ? t.length : hit.index + hit[0].length + stop, says = t.slice(from, end);
    if (/\b(?:every|each) (?:\w+ )?(?:hour|day|week|month|night)|\b(?:start|end) of (?:each|every|its|his|her|their)\b[^.]*\bturn|\bcumulative|\bhours? later|\bafter (?:taking|finishing) a|^\s*while (?:poisoned|cursed|diseased|infected)\b/i.test(says)) return null;
    if (!D) {
      D = { ab: abs.toLowerCase().match(new RegExp(ABS, 'g')).map(x => AB_KEY[x]), dice: amtDice(dice) };
      if (/^[^.]{0,40}\bfor (?:\d+|an?|one|ten) (?:minutes?|hours?|rounds?)\b/i.test(t.slice(hit.index + hit[0].length))) D.lasts = 'fight';
      at = hit.index;
    }
    const lead = hit[0].match(/^(?:\s*,?\s*(?:and|or)\s)*/i)[0];
    // a sentence's own beginning keeps nothing; "takes 22 (4d10) poison damage and has its Strength score reduced by 1d6." keeps what stood before the "and"
    t = t.slice(0, hit.index) + (lead ? '' : ' ') + t.slice(hit.index + hit[0].length).replace(/^ for (?:\d+|an?|one|ten) (?:minutes?|hours?|rounds?)\b/i, '');
  }
  if (!D) return null;
  let said = '';
  const cut = re => { const m = t.match(re); if (m) t = t.slice(0, m.index) + t.slice(m.index + m[0].length); return m; };
  const z = cut(/ ?\([^()]*\bto (?:0|zero)\b[^()]*\)/i) || cut(/(?:^|\.\s+|[;•]\s*)[^.]*\b(?:reduces?|reduced|drops?|lowers?|lowered)\b[^.]*\b(?:score|strength|dexterity|constitution|intelligence|wisdom|charisma)\b[^.]*\bto (?:0|zero)\b[^.]*/i) ||
    cut(/(?:^|\.\s+|[;•]\s*)[^.]*\b(?:strength|dexterity|constitution|intelligence|wisdom|charisma)(?: score)? (?:is (?:reduced|lowered) to|reaches|drops to|falls to) (?:0|zero)\b[^.]*/i);
  if (z && !/\bhit points?\b/i.test(z[0].split(/\bto (?:0|zero)\b/i)[0])) {
    const w = z[0], c = w.match(/\b(unconscious|stunned|paralyzed|petrified|incapacitated)\b/i);
    D.zero = /\bdies?\b|\bis (?:killed|slain|destroyed)\b/i.test(w) ? 'dies' : c ? c[1][0].toUpperCase() + c[1].slice(1).toLowerCase() : undefined;
    if (!D.zero) { delete D.zero; said = w.replace(/^[.;•\s(]+|[)\s]+$/g, ''); }
  }
  const l = cut(/(?:^|\.\s+)(?:Otherwise,? )?(?:(?:This|The|That|These) (?:\w+ )?(?:reductions?|loss|decrease|effect|damage)|(?:The|A) (?:target|creature) regains?)\b[^.]*\b(?:short|long) rest\b[^.]*/i);
  D.lasts = D.lasts || (l && /\bshort\b/i.test(l[0]) ? 'rest' : 'lr');
  return { D, said, at, text: t };
}
const ABIL_SAYS = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
function scoreNote(name, sc, how) {
  const D = sc.D;
  return `${name}: ${how} the target's ${D.ab.map(x => ABIL_SAYS[x]).join(' and ')} score${D.ab.length > 1 ? 's drop' : ' drops'} by ${D.dice} ${{ fight: 'for the fight', rest: 'until a rest', lr: 'until a long rest' }[D.lasts]}, which weakens what uses ${D.ab.length > 1 ? 'them' : 'it'}${D.zero ? `; at 0 it ${D.zero === 'dies' ? 'dies' : 'is ' + D.zero}` : ''} (War Table only).${sc.said ? ` "${sc.said}" isn't modelled.` : ''}`;
}
/* uses that come back as part of an entry: "The porter then regains any expended uses of its songs", "regains use of Consume", "recharges its Breath Weapon".
   { what: [names as written], n (0 or none: every use) } or null; the names are matched to its actions once all are read (refreshNames, statblock-parser.js) */
const SELF_SUBJ = "(?:^|[.;,]\\s+|\\band )(?:(?:then|also|and) )*(?:the (?!target|creature|affected|ally)[\\w'’-]+(?: [\\w'’-]+){0,3}?|it|he|she|they|[A-Z][\\w'’-]+(?: [A-Z][\\w'’-]+)?)? ?(?:(?:then|also|immediately|magically) )*";
const REFRESH_RES = [
  new RegExp(SELF_SUBJ + "(?:regains?|recovers?) (?:(any|all|one|an?|1|two|2|three|3)(?: of)? )?(?:(?:its|his|her|their|the) )?(?:(?:expended|spent|remaining) )?(uses?) of (?:(?:any|all) )?(?:(?:its|his|her|their|the) )?(?:(?:expended|spent) )?([^.;,]+)", 'i'),
  new RegExp(SELF_SUBJ + "(?:regains?|recovers?) (any|all|one|an?|1|two|2|three|3)(?: of)? (?:(?:its|his|her|their) )?(?:expended|spent)( )([^.;,]+)", 'i'),
  new RegExp(SELF_SUBJ + "recharges( )()(?:(?:its|his|her|their|the) )([^.;,]+)", 'i')];
function refreshIn(txt) {
  const t = String(txt || '');
  for (const re of REFRESH_RES) {
    const m = t.match(re);
    if (!m) continue;
    const from = t.lastIndexOf('. ', m.index + 1) + 1, stop = t.indexOf('.', m.index + m[0].length - 1), says = t.slice(from, stop < 0 ? t.length : stop);
    if (/\b(?:short|long) rest|\bfinish|\b(?:if|when|whenever|unless|until)\b|\bat (?:dawn|dusk)|\b(?:each|every) \w+|\b(?:start|end) of\b/i.test(says) || /^\s*(?:and )?(?:immediately )?uses? (?:it|them)\b/i.test(says.slice(says.indexOf(m[3]) + m[3].length)) || /\band (?:immediately )?uses (?:it|them)\b/i.test(m[3])) continue;
    const what = m[3].replace(/ (?:and|then) (?:it |he |she |they |the [\w'’-]+ )?(?:then )?(?:heals?|regains?|gains?|can|may|moves?|makes?|takes?|deals?|has|is|teleports?)\b.*$/i, '').trim()
      .split(/,| and | or /).map(s => s.replace(/^(?:(?:its|his|her|their|the|an?|any|all|one) )+/i, '').replace(/ (?:traits?|abilit(?:y|ies)|features?|actions?)$/i, '').trim()).filter(Boolean);
    if (!what.length || what.some(w => /^(?:legendary|this|it|that|them|reaction|spell slots?|energy|legendary actions?)$/i.test(w))) continue;
    const q = (m[1] || '').toLowerCase().trim(), n = { one: 1, a: 1, an: 1, '1': 1, two: 2, '2': 2, three: 3, '3': 3 }[q] || (!q && /^use$/i.test(m[2]) ? 1 : 0);
    return n ? { what, n } : { what };
  }
  return null;
}
/* hit points an entry gives its own creature, in a sentence of their own ("The porter then … and heals 5 hit points."): the dice, or null */
function selfHealIn(txt) {
  const m = String(txt || '').match(new RegExp("(?:^|\\.\\s+)(?:the (?!target|creature|affected|ally)[\\w'’-]+(?: [\\w'’-]+){0,3}?|it|he|she|they|[A-Z][\\w'’-]+(?: [A-Z][\\w'’-]+)?) (?:(?:then|also) )?(?:[^.]*? and (?:then |also )?)?(?:regains?|heals?(?: for)?|recovers?) (\\d+(?: ?\\(\\d+d\\d+(?: ?[+-] ?\\d+)?\\)|d\\d+(?: ?[+-] ?\\d+)?)?) (?:hit ?points|HP|points of damage)\\b[^.]*", 'i'));
  if (!m || /\b(?:temporary|if|when|whenever|for each|for every|per|unless|instead|each time|equal|target|creatures?|all(?:y|ies))\b/i.test(m[0])) return null;
  return amtDice(m[1]);
}

/* one attack roll: Melee Weapon Attack: +4 to hit / Melee Attack Roll: +4 */
const MAGIC_NAME = /(?:^|[\s(])\+\s?[1-5]\b|\b(?:magic|magical|enchanted|vorpal|flame ?tongue|frost ?brand|holy avenger|sun ?blade)\b/i;
const MAGIC_SAID = /\b(?:is|are|counts? as|considered|with (?:this|its)|using this) (?:an? )?(?:considered )?(?:\+\s?\d )?(?:[a-z]+ )?magic(?:al)? (?:weapon|sword|axe|bow|ammunition|attack)|\bthis magic(?:al)? weapon\b|\bthe (?:weapon|damage|attack) (?:is|counts as) magic(?:al)?\b|\bmagical (?:bludgeoning|piercing|slashing)\b/i;
const magicWeapon = (raw, text) => MAGIC_NAME.test(raw) || MAGIC_SAID.test(text);
function readAttack(entry, nm, notes) {
  const t = entry.text;
  const am = t.match(/(Melee or Ranged|Melee|Ranged)\s*(?:Weapon|Spell)?\s*Attack(?:\s*Roll)?\s*:\s*([+-]\d+)/i);
  if (!am) return null;
  const toHit = +am[2];
  let hitText = (t.split(/\bHit\s*:/i)[1] || t);
  // "Each time X hits a creature that he has already hit this turn, the target takes an extra 9 (2d8) piercing damage" (docs/custom-mechanics.md G):
  // not on every hit; the caller makes it an onHit trait behind hitBefore (a._repeatHit), so it leaves the swing's own damage
  const rh = hitText.match(/\s*\b(?:each|every) time (?:it|he|she|they|[A-Z][\w'’-]+(?: [A-Z][\w'’-]+)?) hits a (?:creature|target) (?:that |whom |which )?(?:it|he|she|they) (?:has|have) already hit (?:this|that|on the same) turn,? (?:the|that) (?:target|creature) takes an extra \d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage\.?/i);
  if (rh) hitText = hitText.replace(rh[0], ' ');
  // "Violana chooses a bolt for each attack:" and the options after it: taken out of the hit (each is read on its own: pickOptions)
  const pk = hitText.match(/\s*\b(?:[A-Z][\w'’-]+(?: [A-Z][\w'’-]+)?|it|he|she|they|the [\w'’-]+) chooses? (?:an? |one )([\w'’-]+(?: [\w'’-]+)?) for each (?:attack|hit|shot|strike|swing)\s*:\s*/i);
  const pickTxt = pk ? hitText.slice(pk.index + pk[0].length) : '';
  if (pk) hitText = hitText.slice(0, pk.index);
  // what can happen to the attacker itself ("If the X takes 30 damage or more in a single turn while it is grappling a creature, it must succeed on a DC 17
  // Strength saving throw or release …", "If the X receives damage from a critical hit during this time … deals 8 (2d8) force damage to each creature within a
  // 5 foot radius"): no part of the hit; nor is what a building does to a creature under it
  const own = hitText.search(/\bIf the (?!target\b|creature\b|\w+ (?:target|creature)\b)[\w'’-]+(?: [\w'’-]+)? (?:receives|takes) (?:damage from a critical hit|\d+ (?:or more )?(?:points? of )?damage)\b/i);
  if (own >= 0 && !/\bregurgitate|\binside it\b/i.test(hitText.slice(own))) {      // (what a swallowed creature's damage does is the swallow's)
    const cutTxt = hitText.slice(own);
    if (/\bDC \d|\d+d\d+/.test(cutTxt)) notes.push(`${nm.name}: "${cutTxt.split('. ')[0].trim()}…" isn't modelled.`);
    hitText = hitText.slice(0, own);
  }
  const sc = scoreIn(hitText), scGate = sc && hitText.slice(0, sc.at).search(/\bsaving throw\b/i) >= 0 ? saveInfo(hitText) : null;      // a lowered ability score, behind the hit's save or not
  if (sc) hitText = sc.text;
  // "On a hit, the porter gains a +2 bonus to its next attack roll": its own (ext.onHit.nextHit)
  const nx = hitText.match(/,? ?(?:and )?\bthe (?!target|creature)[\w'’-]+(?: [\w'’-]+){0,3}? (?:gains?|has) an? \+?(\d+|\d*d\d+) (?:bonus )?(?:bonus to|to|on) (?:its|his|her|their) next attack roll\b[^.]*/i);
  if (nx) hitText = hitText.replace(nx[0], ' ');
  hitText = sideRules(hitText, nm.name, notes);
  // "Instead of dealing damage, the vampire can grapple the target (escape DC 18)": one or the other; the damage is what it does
  const insteadG = hitText.match(/\bInstead of dealing (?:this |the )?damage, [^.]*\bgrapple[^.]*(?:\.|$)/i);
  if (insteadG) { hitText = hitText.replace(insteadG[0], ' '); notes.push(`${nm.name}: it always deals its damage; "${insteadG[0].trim()}" isn't modelled.`); }
  // "Hit or Miss: Each creature within 5 feet of the target must make a DC 14 Dexterity saving throw or take 10 (3d6) acid damage": a burst round the target
  const bst = burstIn(hitText);
  if (bst) hitText = hitText.replace(bst.said, ' ');
  // ("Hit or miss: All creatures in a cone beginning at the X and ending at the target … must make a DC 13 Dexterity saving throw or take …": no template of ours)
  const hom = !bst && hitText.match(/\bHit or Miss\s*:\s*(?:Each|All|Every|Any)\b[^.]*\bDC \d+[^.]*(?:\.|$)/i);
  if (hom) { hitText = hitText.replace(hom[0], ' '); notes.push(`${nm.name}: "${hom[0].trim()}" isn't modelled; the hit alone is played.`); }
  // "Each creature in a 5 foot wide line between the target and the atronach … also takes 13 (3d8) lightning damage", "All creatures within 10 ft. of the
  // target take 6 (2d6) force damage": other creatures' damage, not the target's
  const spill = !bst && hitText.replace(/\bft\./g, 'ft ').match(/(?:^|\.\s+)((?:Each|All|Every|Any) (?:other )?(?:creatures?|targets?|enem(?:y|ies)) (?:[^.]*\bline between\b|(?:that (?:is|are) )?within \d+ (?:feet|ft) +of (?:the target|it)\b)[^.]*\btakes? \d[^.]*(?:\.|$))/i);
  if (spill && !/\bincluding the target\b/i.test(spill[1])) { hitText = hitText.replace(/\bft\./g, 'ft ').replace(spill[1], ' '); notes.push(`${nm.name}: "${spill[1].replace(/\s+/g, ' ').replace(/\.$/, '').trim()}" isn't modelled; the target's own damage is.`); }
  // "or 8 (1d8 + 4) with shillelagh": its damage with something else first
  const wth = hitText.match(/,? or \d+ ?\([^)]+\)(?: [a-z]+ damage)? with (?!(?:one|two|both|its|his|her|their|a|an|the)\b)[a-z][a-z' -]{2,30}?(?=[.,;]|$)/i);
  if (wth) { hitText = hitText.replace(wth[0], ''); notes.push(`${nm.name}: "${wth[0].replace(/^,? /, '')}" isn't modelled; the plain damage is used.`); }
  // "Every hour the infected creature must succeed on a DC 17 Constitution saving throw or take 11 (2d10) necrotic damage …": hours after the fight
  const hrs = hitText.match(/(?:^|\.\s+)((?:Every|Each) (?:hour|day|24 hours)\b[^.]*\.?)/);
  if (hrs) { hitText = hitText.replace(hrs[1], ' '); notes.push(`${nm.name}: what follows every hour or day after the hit has no effect in a fight.`); }
  // "it must succeed on a DC 19 Dexterity saving throw or be swallowed …": what follows is the swallow's (ext.onHit.swallow, statblock-parser.js), not the hit's
  // (nor what follows "3 (1d6) acid damage and the target is swallowed if it is Medium or smaller")
  let swAt = hitText.search(/[^.]*\bsaving throw or be swallowed\b/i);
  if (swAt < 0 && !/\bgrappl/i.test(hitText)) swAt = hitText.search(/,? and (?:the target|the creature|it) is swallowed\b/i);
  if (swAt >= 0) hitText = hitText.slice(0, swAt);
  const cz = confuseIn(hitText);              // "or become confused until the end of its next turn": read as Incapacitated, ext.confuse says what it is
  if (cz) { hitText = cz.text; notes.push(`${nm.name}: ${confuseSays(cz.kind)}.`); }
  const dt = dotIn(hitText);                  // damage each turn: not part of the hit
  if (dt) hitText = dt.text;
  // "On a critical hit, the target takes an additional 9 (2d8) acid damage": only then (an onHit trait behind crit, made by the caller: a._critHit)
  const onCr = hitText.match(/\b(?:On|If (?:it|the attack|this attack|that attack) (?:is|scores|was)|When (?:it|the [\w'’-]+) (?:scores|rolls)) a critical hit,? (?:the|that) (?:target|creature) takes (?:an )?(?:extra |additional )?\d+ ?\(([\dd+\-\s]+)\) ?(?:(?:extra|additional) )?([a-z]+)? ?damage[^.]*\.?/i);
  if (onCr) hitText = hitText.replace(onCr[0], ' ');
  // "If the target is a fiend or undead, it takes an additional 4 (1d8) force damage": only those (ext.slay). A list with humanoids in it is the party itself
  const sl = hitText.match(/\bIf the (?:target|creature) is an? ((?:(?:, |,? or (?:an? )?)?(?:aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|monstrosity|ooze|plant|undead)\b)+),? (?:it|the target|the creature|that creature) takes (?:an )?(?:extra |additional )?\d+ ?\(([\dd+\-\s]+)\) ?(?:(?:extra|additional) )?([a-z]+)? ?damage[^.]*\.?/i);
  if (sl) hitText = hitText.replace(sl[0], ' ');
  // "If the target is prone, it takes an additional 14 (4d6) piercing damage": only then (ext.condDmg, below), and it knocks nobody down
  const pn = hitText.match(/\bIf the (?:target|creature) is (?:already )?(?:knocked )?prone,? (?:it|he|she|they|the target|the creature|that creature) takes? (?:an )?(?:extra |additional )\d+ ?\(([\dd+\-\s]+)\) ?(?:(?:extra|additional) )?([a-z]+)? ?damage[^.]*\.?/i);
  if (pn) hitText = hitText.replace(pn[0], ' ');
  const parts = damageParts(hitText.split(/\bMiss\s*:/i)[0]);
  // a hit that only does something else (the Roper's Tentacle grabs) does no damage; one that names damage the reader can't size is noted
  const unsized = !parts.length && /\bdamage\b/i.test(hitText.split('.')[0]);
  if (unsized) { notes.push(`${nm.name}: no damage found in the hit.`); }
  const dpr = parts.length ? cleanDice(parts.map(p => p.dice).join(' + ')) : unsized ? '1' : '0';
  const rg = rangeOf(t);
  const kind = am[1].toLowerCase();
  const many = t.match(/\bone target, (two|three|four|five) swings\b/) || t.split(/\bHit\s*:/i)[0].match(/\bft\.?, (two|three|four|five) rays?\b/i);      // (plainWords; "range 120 ft., three rays")
  // "reach 5 ft., up to three targets", "reach 0 ft., all targets in the army's space": one roll at each of so many different creatures (ext.distinct)
  const aim = t.slice(am.index + am[0].length).split(/\bHit(?: or Miss)?\s*:/i)[0], crowd = !many && (aim.match(/(?:,|\bor|^)\s*(?:up to )?(two|three|four|five|six|[2-6]) (?:different )?(?:targets|creatures)\b/i) || aim.match(/,\s*(?:all|each|every|multiple|several) (?:other )?(?:targets?|creatures?)\b/i));
  const each = crowd ? (crowd[1] ? num(crowd[1]) : 3) : 0;
  const a = { name: nm.name, actionSlot: 0, freq: nm.freq, condition: 'default', targets: many ? num(many[1]) : each || 1, type: 'atk', dpr, toHit, target: 'enemy with most HP', ext: {} };
  if (each) { a.ext.distinct = true; notes.push(`${nm.name}: one attack roll at each of up to ${each} different creatures (War Table).`); }
  a.ext.range = kind === 'ranged' ? (rg.ranged || 60) : (rg.melee || 5);
  // "reach 5 ft., one prone creature", "one grappled or incapacitated target": whom it may be made against (ext.targetIf, a rule)
  const before = t.split(/\bHit\s*:/i)[0], only = before.match(/\bone (prone|grappled or incapacitated|incapacitated or grappled|grappled|incapacitated|stunned|unconscious) (?:target|creature|humanoid)\b([^.]{0,30}\bgrappled by\b)?/i);
  // "one creature that is grappled by the vampire, incapacitated or restrained", "one willing creature, or a creature that is grappled by it, incapacitated, or restrained"
  const lies = !only && before.match(/\b(?:creature|target|humanoid) (?:that is |that's |who is )?(?:(?:either )?(grappled by [^,.]{2,40}?)(,? or |, )(?:is )?)?(incapacitated|restrained|paralyzed|stunned|unconscious|prone)\b/i);
  if (lies || (!only && /\b(?:creature|target|humanoid) (?:that is |that's |who is )?grappled by (?:the |it\b|him\b|her\b|them\b|[A-Z])/i.test(before) && !/\badvantage\b/i.test(before))) {
    a.ext.targetIf = !lies ? 'grappled' : lies[1] || /\brestrained\b/i.test(before) ? 'heldOrIncap' : /^prone$/i.test(lies[3]) ? 'prone' : 'incap';
    notes.push(`${nm.name}: only against ${{ prone: 'a prone creature', grappled: 'a creature it holds', heldOrIncap: 'a creature it holds or one that is incapacitated', incap: 'an incapacitated creature' }[a.ext.targetIf]} (War Table).`);
  }
  if (only) {
    const w = only[1].toLowerCase();
    a.ext.targetIf = only[2] ? 'grappled' : / or /.test(w) ? 'heldOrIncap' : w === 'prone' || w === 'grappled' ? w : 'incap';
    notes.push(`${nm.name}: only against ${{ prone: 'a prone creature', grappled: 'a creature it holds', heldOrIncap: 'a creature it holds or one that is incapacitated', incap: 'an incapacitated creature' }[a.ext.targetIf]} (War Table).`);
  }
  if (bst) {
    a.ext.burst = bst.burst; a.ext.dc = bst.dc;
    if (bst.burst.from) notes.push(`${nm.name}: on a hit, each other creature within ${bst.burst.radius} ft of it makes a DC ${bst.dc} save against ${bst.burst.dice} ${bst.burst.type} damage (War Table; a plain export has the hit alone).`);
    else notes.push(`${nm.name}: ${bst.burst.hit ? 'on a hit' : 'hit or miss'}, ${bst.burst.self ? 'the target and each creature' : 'each creature'} within ${bst.burst.radius} ft ${bst.burst.self ? 'of it ' : 'of the target '}makes a DC ${bst.dc} save against ${bst.burst.dice} ${bst.burst.type} damage (War Table; a plain export has the hit alone).`);
  }
  // "Melee or Ranged" with one range and no long range (Arcane Burst, Eldritch Burst: a spell, not a thrown weapon): usable at that range, and up close as a melee attack
  if (kind === 'melee or ranged' && rg.ranged && !/range\s*\d+\s*\/\s*\d+/i.test(t)) { a.ext.range = rg.ranged; a.ext.anyRange = true; a._either = true; }
  // "Melee or Ranged" with a long range (a thrown weapon: Bugbear's Light Hammer, range 20/60): thrown from beside a foe it is still the weapon's own melee attack, no Disadvantage
  if (kind === 'melee or ranged' && rg.ranged && !a.ext.anyRange) a.ext.anyRange = true;
  // its long range, past which it rolls with Disadvantage: the engine reads it on the ranged use only (makeUnit; a melee swing never has one)
  if (kind !== 'melee' && rg.long) a.ext.longRange = rg.long;
  a._melee = kind !== 'ranged';
  if (kind !== 'ranged' && !a.ext.anyRange && a.ext.range > 10) a.ext.melee = true;      // a 15-ft reach is still a melee attack (Parry)
  a._ranged = kind !== 'melee' ? (rg.ranged || (rg.melee ? 0 : 20)) : 0;      // ("Melee or Ranged …, reach 10 ft." with no range given: a melee attack)
  a._avg = parts.reduce((s, p) => s + p.avg, 0) || avgDice(dpr);
  setDamageType(a, parts);
  if (onCr) a._critHit = { dice: cleanDice(onCr[1]), type: (onCr[2] || '').toLowerCase() };
  if (sl) {
    const kinds = sl[1].toLowerCase().match(/[a-z]{3,}/g).filter(x => x !== 'or');
    a.ext.slay = { name: nm.name, types: kinds, dice: cleanDice(sl[2]) };
    notes.push(`${nm.name}: +${a.ext.slay.dice} ${sl[3] ? sl[3].toLowerCase() + ' ' : ''}damage against ${kinds.join(' or ')} creatures only (War Table).`);
  }
  if (pn) { a.ext.condDmg = [{ when: 'prone', dice: cleanDice(pn[1]) }]; notes.push(`${nm.name}: +${cleanDice(pn[1])} damage against a Prone target (War Table; the export has the plain hit).`); }
  if (rh) a._repeatHit ={ dice: cleanDice(rh[1]), type: (rh[2] || '').toLowerCase() };
  // "+4 (with Advantage if the target is Grappled by the bugbear)": Advantage against what it holds (docs/ai-v2.md "Phase 11")
  // (or, after the hit that grabs: "the ant can bite only the grappled creature and has advantage on attack rolls to do so")
  if (/with Advantage if the target is Grappled by (?:the |it\b|him\b|her\b|them\b|[A-Z])/i.test(t.split(/\bHit\s*:/i)[0]) || /\bonly (?:the|a|its) grappled (?:creature|target)\b[^.]*\badvantage on (?:the )?attack rolls? to do so\b/i.test(hitText)) { a.ext.advGrappled = true; notes.push(`${nm.name}: Advantage against a creature it grapples (War Table).`); }
  // "plus 3 (1d6) piercing damage if the target is within 15 feet": rolled on a hit at that distance, and counted by the AI there (damageParts skips it as conditional)
  const nb = hitText.match(/\bplus\s+(\d+)\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage if the (?:target|creature) is within (\d+) (?:feet|ft)/i);
  if (nb) { a.ext.nearBonus = { dice: cleanDice(nb[2]), type: (nb[3] || '').toLowerCase(), within: +nb[4] }; notes.push(`${nm.name}: +${a.ext.nearBonus.dice} damage when the target is within ${nb[4]} ft (War Table only; the export doesn't have it).`); }
  // a swarm's "5 (2d4) Piercing damage, or 2 (1d4) Piercing damage if the swarm is Bloodied": the smaller dice while it is Bloodied (ext.bloodied)
  const bl = hitText.match(/\bor\s+\d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*(?:[a-z]+\s+)?damage if (?!the (?:target|creature)\b)(?:the )?[\w'’ -]+? (?:is Bloodied\b|has half (?:of )?(?:its|his|her|their) hit points or fewer)/i);
  if (bl) { a.ext.bloodied = { dpr: cleanDice(bl[1]) }; notes.push(`${nm.name}: ${a.ext.bloodied.dpr} damage while it is Bloodied (War Table only; the export keeps the full dice).`); }

  // extra dice on a condition: "plus 2 (1d4) Slashing damage if the attack roll had Advantage", "or 12 (2d8 + 3) … if the target is Grappled by the mimic",
  // "plus 7 (2d6) radiant damage if the target is a fiend" (ext.condDmg, condDmgOn); after a run at it, a charge (docs/ai-v2.md "Fanmade statblocks, round 2")
  const cdRe = /\b(or|plus)\s+(\d+)\s*\(\s*([\dd+\-\s]+?)\s*\)\s*(?:([a-z]+)\s+)?damage,? (?:if|against) ([^.,;—]+)/gi;
  let cd;
  while ((cd = cdRe.exec(hitText))) {
    const c = cd[5], base = parts[0], tw = c.match(/\b(aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)s?\b/gi);
    const run = c.match(/\bmoved (?:at least )?(\d+)\+? (?:or more )?(?:feet|ft\.?)(?: or more)? straight toward/i);
    const when = run ? 'run' : /\b(?:attack roll (?:had|has) advantage|(?:had|has) advantage on the (?:attack )?roll)\b/i.test(c) ? 'adv' : /\bgrappled by\b/i.test(c) ? 'held'
      : /\b(?:target|creature) is bloodied\b/i.test(c) ? 'bloodied' : tw && /^(?:the target is (?:an? )?)?\w+(?:s|(?:,? or (?:an? )?\w+))*$/i.test(c.trim()) ? 'type' : null;
    if (!when || (/^or$/i.test(cd[1]) && !base)) continue;
    // "or 12 (2d8 + 3)" in place of 7 (1d8 + 3): one more d8; of unlike dice, the difference of the averages
    let dice = cleanDice(cd[3]);
    if (/^or$/i.test(cd[1])) {
      const p = String(base.dice).match(/^(\d+)d(\d+)(.*)$/), q = dice.match(/^(\d+)d(\d+)(.*)$/);
      dice = p && q && p[2] === q[2] && p[3].trim() === q[3].trim() && +q[1] > +p[1] ? `${q[1] - p[1]}d${q[2]}` : String(Math.max(0, Math.round(+cd[2] - base.avg)));
      if (dice === '0') continue;
    }
    if (when === 'run') { a._runDmg = { ft: +run[1], dice, type: (cd[4] || '').toLowerCase() }; continue; }
    (a.ext.condDmg = a.ext.condDmg || []).push(Object.assign({ when, dice }, when === 'type' ? { types: tw.map(x => x.toLowerCase().replace(/s$/, '')) } : {}));
    notes.push(`${nm.name}: +${dice} damage ${when === 'adv' ? 'when its attack roll had Advantage' : when === 'held' ? 'against a creature it grapples' : when === 'bloodied' ? 'against a Bloodied target' : 'against ' + tw.join(', ').toLowerCase()} (War Table; the export has the plain hit).`);
  }

  // grapples (2014 "the target is grappled (escape DC 13)", 2024 "has the Grappled condition (escape DC 13)")
  let gm = hitText.match(/grappled[^(]*\(\s*escape DC\s*(\d+)\s*\)|Grappled condition\s*\(\s*escape DC\s*(\d+)/i);
  // a grab written another way ("is grappled and restrained", "grappled (save DC 18)", "or become grappled", "DC 13 to escape"): the DC it states, else
  // 8 + its attack bonus (its proficiency and Strength), with a note
  let grabSave = null;
  if (!gm && /\b(?:is|be|becomes?|are) (?:also )?grappled\b(?! by\b)|\bgrappled and restrained\b|\bhas the Grappled condition\b(?! from)/i.test(hitText.replace(/\b(?:if|while|against|unless)\b[^.,]*/gi, ' '))) {
    const said = hitText.match(/\bgrappled\b[^.]{0,50}?\(?(?:save|escape)?\s*DC:?\s*(\d+)/i) || hitText.match(/\bDC\s*(\d+)\s*(?:to escape|[^.]{0,40}\bto (?:escape|break free))/i), dc = said ? +said[1] : Math.max(8, 8 + toHit);
    const sv0 = saveInfo(hitText);
    if (sv0 && sv0.ab && !sv0.check && hitText.search(/saving throw/i) < hitText.search(/grappled/i)) grabSave = { dc: sv0.dc, ab: sv0.ab };
    gm = [null, String(dc)];
    if (!said) notes.push(`${nm.name}: grapples, but no escape DC is given; ${dc} is used (8 + its attack bonus).`);
  }
  if (gm) {
    const sz = hitText.match(/(Tiny|Small|Medium|Large|Huge|Gargantuan)\s+or\s+smaller/i);
    a.ext.grapple = { escapeDC: +(gm[1] || gm[2]), maxSize: sz ? cap(sz[1].toLowerCase()) : SIZES[Math.min(5, SIZES.indexOf(entry._size || 'Medium') + 1)], restrains: /restrained|Restrained condition/i.test(hitText) };
    if (NO_VERBAL.test(hitText)) a.ext.grapple.noSpells = true;
    if (grabSave) a.ext.grapple.save = grabSave;
    if (/\bchecks? made to escape this grapple (?:have|has|are made with) Disadvantage\b/i.test(hitText)) a.ext.grapple.escDis = true;     // the Mimic's Pseudopod (actions.js afterHitExt)
  }
  // a rider on the hit: "must succeed on a DC 11 Strength saving throw or be knocked prone"
  const sv = saveInfo(hitText);
  const b5 = sv && byFive(hitText);              // "Failure by 5 or More:" (the Homunculus): the plain failure's condition, the worse one in ext.by5
  const ct = !b5 && !gm && condTimes(hitText);
  const cond0 = ct ? ct.cond : conditionIn((b5 ? b5.base : hitText).replace(/grappled|Grappled condition|restrained, and|Until this grapple ends, the target (?:is|has the) Restrained[^.]*\./gi, ''));
  const ca = !gm && !ct && (cond0 || (sv && /\bdeafened\b/i.test(hitText))) && condsAlso(b5 ? b5.base : hitText, cond0), cond = ca ? ca.cond : cond0;
  let extra = sv ? damageParts(hitText.slice(hitText.search(/saving throw|Saving Throw/i))) : [];
  // "1d10 + 3 piercing damage + 4d6 poison damage (DC 12 Constitution saving throw for half)": the damage said last is what the save halves
  if (sv && !extra.length && parts.length > 1 && /\bdamage\s*\(DC \d+ \w+ saving throw (?:for half|halves)\b/i.test(hitText)) extra = parts.slice(-1);
  if (sv && extra.length) {
    // extra damage on a failed save (poisoned bites): count it at the rate it usually lands, and only once: `parts` was read from the whole hit, so what the
    // save deals is at its end too. "Hit: the target must succeed on a DC 14 Dexterity saving throw or take 71 (10d12 + 6) …" does nothing without the save
    const half = /half as much|Half damage|saving throw (?:for half|halves)/i.test(hitText), rate = half ? 0.75 : 0.55;
    const exp = extra.reduce((s, p) => s + p.avg, 0) * rate, cut = parts.length - extra.length;
    if (cut >= 0 && extra.every((p, i) => p.dice === parts[cut + i].dice && p.type === parts[cut + i].type)) {
      const own = parts.slice(0, cut);
      a.dpr = own.length ? cleanDice(own.map(p => p.dice).join(' + ')) : '0';
      a._avg = own.reduce((s, p) => s + p.avg, 0);
      setDamageType(a, own.concat(extra.map(p => ({ avg: round1(p.avg * rate), dice: p.dice, type: p.type }))));
    }
    a.dpr = a.dpr === '0' ? String(round1(exp)) : cleanDice(a.dpr + ' + ' + round1(exp));
    a._avg += exp;
    a._noteExtra = true;
  }
  // a grab with a save of its own beside it ("is grappled (escape DC 15) and must succeed on a DC 15 Intelligence saving throw or be stunned until this
  // grapple ends"): the condition holds as long as the grip (ext.grapple.cond), one with its own length is a rider like any other
  if (gm && sv && sv.ab && !grabSave) {
    const after = hitText.slice(hitText.search(/saving throw/i)).split(/\.\s+(?:The target is also grappled|If the target is)/i)[0], c = conditionIn(after.replace(/\bgrappled\b/gi, ''));
    if (c && c !== 'Restrained') {
      if (/\b(?:until|while) (?:this|the) grapple (?:ends|lasts)/i.test(after)) {
        a.ext.grapple.cond = { name: c, dc: sv.dc, ab: sv.ab };
        notes.push(`${nm.name}: what it grapples makes a DC ${sv.dc} save or is ${c.toLowerCase()} until the grapple ends (War Table; a plain export has the grab alone).`);
      } else {
        a.riderEffect = { dc: sv.dc, buff: { duration: durationIn(after, c), condition: c } };
        a.ext.riderSave = sv.ab;
        if (charmIn(after, c)) a.ext.charm = true;
        if (proneIn(after, c)) a.ext.prone = true;
      }
    } else if (!c && !extra.length && !/\bpulled (?:in)?to an unoccupied space\b/i.test(hitText)) notes.push(`${nm.name}: what the DC ${sv.dc} save on its hit does isn't modelled; only its damage and its grab are read.`);
  }
  if (cond && !gm) {
    a.riderEffect = { dc: sv ? sv.dc : 99, buff: { duration: durationIn(hitText, cond), condition: cond } };
    if (sv && sv.ab) a.ext.riderSave = sv.ab;
    if (charmIn(hitText, cond)) a.ext.charm = true;
    if (proneIn(hitText, cond)) a.ext.prone = true;
    const ts = sv && twoStage(hitText);
    if (ts) twoStageOn(ts, a.riderEffect.buff, a.ext);           // the Cockatrice's Petrifying Bite
    else if (ct) andCondOn(ct, a.riderEffect.buff, a.ext, nm.name, notes);
    if (ca && ca.also.length) a.ext.also = ca.also;
    if (b5) { a.ext.by5 = byFiveExt(b5); notes.push(byFiveNote(nm.name, cond, b5)); }
  } else if (!gm && exhaustIn(hitText)) {      // "…the target gains one level of Exhaustion" (2024: −2 to d20 Tests and −5 ft of speed a level; War Table)
    a.riderEffect = { dc: sv ? sv.dc : 99, buff: { duration: 'entire encounter', condition: 'Exhausted' } };
    a.ext.exhaust = exhaustIn(hitText);
    if (sv && sv.ab) a.ext.riderSave = sv.ab;
  } else if (sv && sv.ab && !gm) {
    // a failed save that slows it (halved, by so many feet, or as the slow spell), or stops its spellcasting; one that only does more by 5
    const deaf = ca && ca.also.length > 0, weak = halfDamageIn(hitText);
    const sl = /\b(?:slow spell|be slowed|is slowed|becomes? slowed)\b/i.test(hitText), ms = sl ? null : movementEffect(hitText), ns = /\b(?:can't|cannot|can not|(?:is|be) unable to) cast (?:any )?spells\b(?! with\b)/i.test(hitText);
    if (sl || ns || deaf || weak || (ms && ms.speedBonus)) {
      a.riderEffect = { dc: sv.dc, buff: Object.assign({ duration: durationIn(hitText, null) }, sl ? { ac: -2 } : {}, ns ? { noSpells: true } : {}, weak ? { damageMultiplier: 0.5 } : {}) };
      a.ext.riderSave = sv.ab;
      if (deaf) a.ext.also = ca.also;
      if (sl) { a.ext.slowed = true; a.ext.speedMult = 0.5; }
      else if (ms && ms.speedBonus) { if (ms.half) a.ext.speedMult = 0.5; else if (ms.speedBonus <= -60) a.ext.speedMult = 0; else a.ext.speedBonus = ms.speedBonus; }
      notes.push(`${nm.name}: on a failed save ${[sl ? 'the target is slowed as by the Slow spell' : ms && ms.speedBonus ? (ms.half ? 'its speed is halved' : ms.speedBonus <= -60 ? 'it can\'t move' : `its speed drops by ${-ms.speedBonus} ft`) : '', ns ? 'it can\'t cast spells' : '', deaf ? 'it is Deafened' : '', weak ? 'it deals half damage' : ''].filter(Boolean).join(' and ')} (War Table).`);
    } else if (b5) {
      a.riderEffect = { dc: sv.dc, buff: { duration: '1 round' } };      // something for the worse failure to hang on
      a.ext.riderSave = sv.ab;
      a.ext.by5 = byFiveExt(b5); notes.push(byFiveNote(nm.name, null, b5));
    }
  }
  // damage at the start of each of its turns (dotIn): while the grab holds, with the condition it comes with, or a rider of its own; a fire it can put out burns
  if (dt && dt.douse && !gm) {
    a.ext.onHit = Object.assign({}, a.ext.onHit, { burning: dt.dot.dice });
    notes.push(burnNote(nm.name, 'a creature it hits', dt.dot.dice));
  } else if (dt && gm) { a.ext.grapple.dot = dt.dot; notes.push(dotNote(nm.name, dt.dot).replace('while it lasts', 'while it is held')); }
  else if (dt) {
    const gated = !!(a.riderEffect ? a.riderEffect.dc < 99 : sv && sv.ab && hitText.slice(0, dt.at).search(/\bsav(?:e|ing throw)\b/i) >= 0);
    if (!a.riderEffect) {
      const ends = /until the (?:start|end) of (?:its|his|her|their|the target's) next turn/i.test(hitText);
      a.riderEffect = { dc: gated ? sv.dc : 99, buff: { duration: ends ? '1 round' : gated ? 'repeat the save each round' : 'entire encounter' } };
      if (gated) a.ext.riderSave = sv.ab;
    }
    a.ext.riderDot = dt.dot;
    notes.push(dotNote(nm.name, dt.dot, gated));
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
    a.ext.onHit = Object.assign({}, a.ext.onHit, mvh.onHit || {}, mvh.speedBonus ? slowFields(mvh) : {});
    notes.push(`${nm.name}: ${mvh.speedBonus ? (mvh.speedBonus <= -60 ? 'stops the target moving' : 'slows the target') : ''}${mvh.speedBonus && mvh.onHit ? ' and ' : ''}${mvh.onHit ? 'blocks its reactions' : ''} on a hit — War Table only.`);
  }
  if (sc) {
    if (scGate && scGate.ab) sc.D.save = { dc: scGate.dc, ab: scGate.ab };
    a.ext.onHit = Object.assign({}, a.ext.onHit, { scoreDrain: sc.D });
    notes.push(scoreNote(nm.name, sc, sc.D.save ? 'on a failed save' : 'on a hit'));
  }
  if (nx) { a.ext.onHit = Object.assign({}, a.ext.onHit, { nextHit: /d/.test(nx[1]) ? nx[1] : +nx[1] }); notes.push(`${nm.name}: a hit gives it +${nx[1]} on its next attack roll (War Table only).`); }
  // Life Drain, the Clay Golem's Slam: the target's Hit Point maximum drops by the damage taken (on a hit with no save of its own)
  const dr = drainIn(hitText, parts), drGate = dr && sv && sv.ab && hitText.search(/saving throw/i) < hitText.search(/hit point maximum/i);      // (2014: "must succeed on a DC 13 Constitution saving throw or its hit point maximum is reduced…")
  if (dr && drGate) { a.ext.onHit = Object.assign({}, a.ext.onHit, { maxDrain: dr.maxDrain, drainSave: { dc: sv.dc, ab: sv.ab } }); notes.push(`${nm.name}: on a failed save the target's Hit Point maximum drops by the damage taken, for the rest of the day (War Table).`); }
  else if (dr) { a.ext.onHit = Object.assign({}, a.ext.onHit, dr); notes.push(!dr.maxDrain ? drainNote(nm.name, dr) : `${nm.name}: the target's Hit Point maximum drops by ${dr.maxDrain < 1 ? Math.round(dr.maxDrain * 100) + '% of ' : ''}the damage taken, for the rest of the day (War Table).`); }
  // a curse on a hit (Rotting Fist; docs/ai-v2.md "The last of the SRD", 5): "If the target is a creature, it is cursed. While cursed, the target can't
  // regain Hit Points, it gains no benefit from finishing a Long Rest, and its Hit Point maximum decreases by 10 (3d6) every 24 hours that elapse. A creature
  // dies and turns to dust if reduced to 0 Hit Points by this attack." → ext.onHit.curse (cursedBy, core.js)
  const cu = (!sv || (sv.ab && !a.riderEffect)) && curseIn(hitText);
  if (cu && sv) cu.save = { dc: sv.dc, ab: sv.ab };      // 2014 Rotting Fist: a save against the curse
  const hs = !cu && healStop(hitText);
  if (hs && hs.odd) notes.push(`${nm.name}: what it says about regaining hit points isn't modelled (it stops only some healing).`);
  else if (hs) {
    const behind = sv && sv.ab && hitText.search(/saving throw/i) < hitText.search(/\bregain (?:any )?hit ?points/i);
    if (a.riderEffect && (behind || hs.when === 'cond')) a.ext.noHeal = true;
    else a.ext.onHit = Object.assign({}, a.ext.onHit, { noHeal: hs.when === 'cond' ? 'fight' : hs.when }, behind ? { healSave: { dc: sv.dc, ab: sv.ab } } : {});
    notes.push(`${nm.name}: ${behind ? 'on a failed save' : 'on a hit'} the target regains no hit points ${healStopSays(a.ext.noHeal ? 'cond' : hs.when)} (War Table only).`);
  }
  if (cz && a.riderEffect) a.ext.confuse = cz.kind;
  if (cu) { a.ext.onHit = Object.assign({}, a.ext.onHit, { curse: cu }); notes.push(`${nm.name}: a hit ${cu.save ? 'and a failed save curse' : 'curses'} the target: it regains no hit points${cu.noLongRest ? ', a long rest does nothing for it' : ''}${cu.hpMaxDaily ? `, its Hit Point maximum drops by ${cu.hpMaxDaily} at each long rest` : ''}${cu.dust ? '; dropped to 0 by it, it dies and turns to dust (no death saves, no revival)' : ''} (War Table; until the end of the run).`); }
  // "If the target is a creature or a flammable object, it starts burning" (docs/ai-v2.md "Burning and jumps"): ext.onHit.burning
  const bu = burnIn(hitText);
  if (bu && bu.creature) { a.ext.onHit = Object.assign({}, a.ext.onHit, { burning: true }); notes.push(burnNote(nm.name, 'a creature it hits')); }
  else if (bu) notes.push(`${nm.name}: only objects start burning; no object is a target in a fight.`);
  // a push on a hit; after a save clause of its own it waits for that save to fail
  const missless = hitText.split(/\bMiss\s*:/i)[0], pu = pushIn(missless, t);
  if (pu) {
    const gated = sv && sv.ab && missless.slice(0, pu.at).search(/saving throw/i) >= 0;
    a.ext.onHit = Object.assign({}, a.ext.onHit, pu.onHit, !gated ? {} : a.riderEffect && a.riderEffect.dc === sv.dc ? { pushOnRider: true } : { pushSave: { dc: sv.dc, ab: sv.ab } });
    notes.push(`${nm.name}: pushes the target ${pu.onHit.push} ft away on ${gated ? 'a failed save' : 'a hit'} (War Table; walls and creatures stop it).`);
  }
  // "… and the target can't make opportunity attacks against Violana until the start of its next turn" (Pistol Whip; docs/ai-v2.md "Violana Minuzzi")
  if (!sv && /\b(?:the target|it|that creature) can(?:'|’)?t (?:make|take) opportunity attacks against (?:it|him|her|them|the [\w'’-]+|[A-Z][\w'’-]+)(?: until the start of (?:its|the target's) next turn)?/i.test(hitText)) {
    a.ext.onHit = Object.assign({}, a.ext.onHit, { noOAvs: true });
    notes.push(`${nm.name}: the target can't make opportunity attacks against it until the start of the target's next turn (War Table).`);
  }
  // a save on the hit that none of the readers above could use: said, never dropped in silence
  if (sv && !a.riderEffect && !extra.length && !a.ext.grapple && !/\bpull(?:ed|s)\b[^.]*\b(?:toward|closer|into an unoccupied space within)/i.test(hitText) && !(a.ext.onHit && (a.ext.onHit.pushSave || a.ext.onHit.drainSave || a.ext.onHit.burning || a.ext.onHit.healSave || a.ext.onHit.curse)))
    // (a werebeast's curse: it only turns a creature that drops to 0, under the GM's control)
    notes.push(/\bcursed\b[^]*\bdrops to 0 hit points, it instead becomes\b|\blycanthropy\b/i.test(hitText) ? `${nm.name}: the curse on its hit (DC ${sv.dc}) turns a creature that has dropped, under the GM's control; on the War Table that creature stays down.`
      : `${nm.name}: what the DC ${sv.dc} save on its hit does isn't modelled; only its damage is read.`);
  // a pull ("be pulled up to 25 feet toward it"), after its save when it has one
  // ("be pulled into an unoccupied space within 5 feet of the dragon": as far as its reach)
  const near = hitText.match(/\bpulled (?:in)?to an unoccupied space (?:within 5 (?:feet|ft)|adjacent)/i);
  const pullM = !(a.ext.onHit && a.ext.onHit.pull) && near && a.ext.range > 5 ? Object.assign([near[0], String(a.ext.range - 5)], { index: near.index }) : !(a.ext.onHit && a.ext.onHit.pull) && hitText.match(/\b(?:pulled|pulls (?:the target|the creature|that creature|it|them|him|her)) (?:up to )?(\d+) (?:feet|ft\.?)(?: straight)? (?:closer|toward)/i);
  if (pullM) {
    a.ext.onHit = Object.assign({}, a.ext.onHit, { pull: +pullM[1] }, sv && sv.ab && hitText.search(/saving throw/i) < pullM.index ? { pullSave: { dc: sv.dc, ab: sv.ab } } : {});
    notes.push(`${nm.name}: pulls the target up to ${pullM[1]} ft toward it${a.ext.onHit.pullSave ? ' on a failed save' : ''} (Large or smaller; War Table).`);
  }
  // "and the pirate has Advantage on the next attack roll it makes before the end of this turn" (ext.onHit.nextAdv; vex when it is against the same target)
  const na = hitText.match(/\b(?:it|he|she|they|the (?!target|creature)[\w'’-]+(?: [\w'’-]+)?|[A-Z][\w'’-]+) (?:has|have|gains?) advantage on (?:the|its|his|her|their) next (?:melee |ranged |weapon )?attack(?: rolls?)?((?: \w+){0,2})( against (?:the target|that target|that creature|it|them|the same target))?((?: \w+){0,2}) (?:before|until) the end of (this|the current|its|his|her|their)(?: (?:next|current))? turn/i);
  if (na) {
    const now = /this|current/i.test(na[4]);
    a.ext.onHit = Object.assign({}, a.ext.onHit, na[2] && !now ? { vex: true } : { nextAdv: now ? 'turn' : 'next' });
    notes.push(`${nm.name}: a hit gives it Advantage on its next attack roll${na[2] ? ' at that target' : ''}, before the end of ${now ? 'this' : 'its next'} turn (War Table).`);
  }
  // a crit range of its own ("scores a critical hit on a roll of 19 or 20" in its hit text)
  const cr = critRange(hitText);
  if (cr) a.ext.critOn = cr;
  // a weapon that says it is magical ("+2 Greatsword", "This is a magic weapon"): past resistance to nonmagical damage (docs/ai-v2.md "Statblocks with items")
  if (/\bWeapon Attack\b|\bAttack Roll\b/i.test(am[0]) && magicWeapon(entry.raw, t)) a.ext.magicWeapon = true;
  // an option chosen for each attack (ext.pick)
  if (pk) {
    const opts = pickOptions(pickTxt, entry._bullets, notes, nm), noun = pk[1].toLowerCase();
    if (opts.length) {
      a.ext.pick = opts;
      notes.push(`${nm.name}: ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun} chosen for each attack (the AI picks): ${opts.map(o => o.name + ' (' + pickWords(o) + ')').join('; ')} (War Table; a plain export has the attack without them).`);
    }
  }
  return a;
}

/* a coin flip: "flips the coin. On heads, …. On tails, …." → { p: 0.5, heads, tails }, an outcome being { miss, buff: { condition }, hitDmg, hitType, lasts: 'turn' | 'next' } */
function readCoin(t) {
  // a die read for even or odd ("Roll a d20. On an even number, … On an odd number, …": The Copper, docs/custom-mechanics.md G): the outcome named first is "heads"
  const dm0 = t.match(/\broll (?:a|one) d(\d+)\b/i);
  const em = dm0 && t.match(/\bOn an? even (?:number|roll|result),?\s*([^]*?)(?=\bOn an? odd (?:number|roll|result)\b|$)/i);
  const om = dm0 && t.match(/\bOn an? odd (?:number|roll|result),?\s*([^]*?)(?=\bOn an? even (?:number|roll|result)\b|$)/i);
  let hm, tm, die = null;
  if (em && om) { const evenFirst = em.index < om.index; die = { die: +dm0[1], on: evenFirst ? 'even' : 'odd' }; hm = evenFirst ? em : om; tm = evenFirst ? om : em; }
  else {
    if (!/\bflips? (?:the|a|an|his|her|its|their)\s+(?:[a-z]+\s+){0,2}coin\b/i.test(t)) return null;
    hm = t.match(/\bOn heads,?\s*([^]*?)(?=\bOn tails\b|$)/i); tm = t.match(/\bOn tails,?\s*([^]*)$/i);
  }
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
  const c = { p: 0.5, heads: outcome(hm[1]), tails: outcome(tm[1]) };
  if (die) { c.die = die.die; c.on = die.on; c.p = die.die % 2 ? (die.on === 'even' ? Math.floor(die.die / 2) : Math.ceil(die.die / 2)) / die.die : 0.5; }
  return c;
}
/* a coin with calls (docs/ai-v2.md "Violana Minuzzi"): "X calls heads or tails and flips its coin. - X calls Testa (heads), and takes it now. If the coin lands
   heads, … If it lands tails, … - X calls Croce (tails), … If the coin lands tails, … If it lands heads, …" → one coin per call: [{ label, call, coin }].
   Outcomes read here beyond readCoin's: an attack at once ("immediately makes one W attack with advantage": attack), Disadvantage on every attack roll
   until the end of this turn (all), and what the held attacks get (held: { dice, type } or { dis: true }) until the start of its next turn */
function readCoinCalls(t, bullets) {
  if (!/\bcalls? heads or tails\b/i.test(t) || !/\bcoin\b/i.test(t)) return null;
  const parts = bullets && bullets.length ? bullets : String(t).split(/\s(?=(?:[A-Z][\w'’-]*|she|he|it|they) calls? [A-Z][\w'’ -]*\((?:heads|tails)\))/i).slice(1);
  const out = [];
  for (const b of parts) {
    const m = String(b).match(/\bcalls? ([A-Z][\w'’ -]*?)\s*\((heads|tails)\)/i);
    if (!m) continue;
    const hm = b.match(/\b(?:the coin |it )?lands heads,?\s*([^]*?)(?=\bIf (?:the coin|it) lands tails\b|$)/i), tm = b.match(/\b(?:the coin |it )?lands tails,?\s*([^]*?)(?=\bIf (?:the coin|it) lands heads\b|$)/i);
    if (!hm || !tm) continue;
    const coin = { p: 0.5, call: m[2].toLowerCase(), heads: callOutcome(hm[1]), tails: callOutcome(tm[1]) };
    // nothing in it helps the next attack roll: taken once its action is done (a turn of Disadvantage then costs nothing)
    const helps = o => !!(o.buff && (o.buff.condition === 'Attacks with Advantage' || o.hitDmg) && !o.all);
    if (!helps(coin.heads) && !helps(coin.tails)) coin.after = true;
    out.push({ label: m[1].trim(), call: coin.call, coin });
  }
  return out.length ? out : null;
}
function callOutcome(s) {
  const o = {};
  const at = s.match(/\bimmediately makes? one ([A-Z][\w'’ -]*?) attack(?: (with advantage))?/i);
  if (at) o.attack = { weapon: at[1].trim(), adv: !!at[2] };
  const held = /\bheld attacks?\b/i.test(s);
  const dm = s.match(/\b(?:deals?|takes?)\s+an extra\s+\d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage/i);
  if (held && dm) { o.held = { dice: cleanDice(dm[1]), type: (dm[2] || '').toLowerCase() }; o.lasts = 'startNext'; }
  else if (held && /\bdisadvantage\b/i.test(s)) { o.held = { dis: true }; o.lasts = 'startNext'; }
  else if (!at && /\bdisadvantage on attack rolls until the end of (?:this|(?:his|her|its|their) current) turn\b/i.test(s)) { o.buff = { condition: 'Attacks with Disadvantage' }; o.all = true; o.lasts = 'turn'; }
  else if (!at && /\badvantage on attack rolls until the end of (?:this|(?:his|her|its|their) current) turn\b/i.test(s)) { o.buff = { condition: 'Attacks with Advantage' }; o.all = true; o.lasts = 'turn'; }
  return o;
}
function coinSays(o) {
  const bits = [];
  if (o.attack) bits.push(`one ${o.attack.weapon} attack at once${o.attack.adv ? ' with advantage' : ''}`);
  if (o.all) bits.push(o.buff.condition === 'Attacks with Advantage' ? 'advantage on its attack rolls this turn' : 'disadvantage on its attack rolls this turn');
  if (o.held) bits.push(o.held.dis ? 'its held attacks have disadvantage instead of advantage until its next turn' : `its held attacks deal +${o.held.dice}${o.held.type ? ' ' + o.held.type : ''} on a hit until its next turn`);
  if (o.miss) bits.push('the attack misses');
  if (o.buff && o.buff.condition && !o.all) bits.push(o.buff.condition === 'Attacks with Advantage' ? 'advantage on its next attack roll' : 'disadvantage on its next attack roll');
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
  else if (/\bsaving throw or (?:lose|have its) concentration(?: broken| on (?:a|any|its) spells?)?(?=[.,;]|$)/i.test(t)) { x.endConc = true; x.targetIf = 'concentrating'; }
  if (/\b(?:can't|cannot|can not|(?:is|be) unable to) cast (?:any )?spells\b(?! with\b(?! an? verbal\b| verbal\b))/i.test(t)) x.noSpells = true;
  return Object.keys(x).length ? x : null;
}
function riderWords(x) {
  return [x.rollEcho ? 'its next d20 is its previous d20 roll' : '', x.endConc ? 'a creature holding a concentration spell loses it (only such a creature is a target)' : '', x.noSpells ? 'it can\'t cast spells' : '']
    .filter(Boolean).join('; ');
}
/* an HP line with no save, as Power Word Kill and Stun have it ("If the target has 60 Hit Points or fewer, it dies. Otherwise, it takes 21 (6d6)
   Psychic damage"; "…or fewer, it has the Stunned condition"): ext.hpGate, played by hpGateHit and priced by v2Control as a sure drop
   (docs/ai-v2.md "Monsters that do weirder things", 5). null when the entry says no such thing, or gives the target a save first */
function readHpGate(e, nm, notes) {
  const t = e.text, m = t.match(/\bif (?:the target|it|that creature) has (\d+) Hit Points or (?:fewer|less), (?:it|the target) (dies|has the Stunned condition)\b/i);
  if (!m || /\bSaving Throw\s*:|\bmust (?:succeed on|make) a\b/i.test(t)) return null;
  const kill = /dies/i.test(m[2]), rest = t.slice(t.indexOf(m[0]) + m[0].length);
  const dm = kill ? rest.match(/\bOtherwise,[^.]*?(\d+d\d+(?:\s*[+-]\s*\d+)?)\)?\s+(\w+) damage/i) : null;
  const range = rangeOf(t).ranged || ((t.match(/\bwithin (\d+) (?:feet|ft)/i) || [])[1] | 0) || 60;
  const gate = kill ? { max: +m[1], kill: true, dice: dm ? dm[1].replace(/\s+/g, '') : '0', type: dm ? dm[2].toLowerCase() : 'psychic' } : { max: +m[1], stun: true };
  notes.push(`${nm.name}: ${kill ? 'drops' : 'stuns'} a creature at ${m[1]} HP or fewer, no save${kill && dm ? '; ' + dm[1].replace(/\s+/g, '') + ' ' + dm[2].toLowerCase() + ' damage above that' : ''} (War Table only).`);
  return { name: nm.name, freq: nm.freq, condition: nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'debuff', target: 'enemy with least HP', saveDC: 99,
    buff: kill ? { duration: '1 round' } : { duration: 'until the end of its next turn', condition: 'Stunned' }, ext: { range, hpGate: gate, wtOnly: true } };
}
/* how long a save effect lasts in the target's own turns: "until the start / end of its next turn" (D7); '' when it says neither */
function lastsIn(t) {
  if (/\buntil the start of (?:its|their|his|her|the target's|that creature's) next turn\b/i.test(t)) return 'startNext';
  if (/\b(?:until|before) the end of (?:its|their|his|her|the target's|that creature's) next turn\b/i.test(t)) return 'endNext';
  // "until the end of its turn": the turn it is in if it is the target's own (a reaction as its turn starts: Unnerving Gaze), else its next
  if (/\buntil the end of (?:its|their|his|her|the target's|that creature's) turn\b/i.test(t)) return 'endTurn';
  return '';
}
/* a save effect: breath weapons, auras, Frightful Presence… */
/* a weakening on a failed save: "Disadvantage on Strength-based D20 Tests" (str) and "subtracts 2 (1d4) from its damage rolls" (dice) */
function weakIn(txt) {
  // (2014: "disadvantage on Strength-based attack rolls, Strength checks, and Strength saving throws")
  const str = /\bDisadvantage on Strength-based (?:D20 Tests|attack rolls)\b/i.test(txt), m = txt.match(/\bsubtracts? (?:\d+ \()?(\d+d\d+)\)? from (?:its|their) damage rolls\b/i);
  return str || m ? { str, dice: m ? m[1] : null } : null;
}
/* "deals only half damage with weapon attacks that use Strength" (2014's Ray of Enfeeblement): its damage × 0.5 */
const halfDamageIn = txt => /\bdeals? (?:only )?half (?:the )?(?:normal )?damage with (?:its |all )?(?:weapon |melee )?attacks\b/i.test(txt);
/* what the creature does to itself with a save effect ("Vell takes 13 (2d12) psychic damage, and each creature within 60 feet …", "After using this action,
   the ooze takes 5 acid damage."): not what the save deals. { text (without it), dice } or null */
function selfHurt(txt, self) {
  const nm = String(self || '').trim().split(/[\s,]+/).filter(w => /^[A-Z]/.test(w) && w.length > 2).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const m = txt.match(new RegExp("(^|[.]\\s+)(?:After (?:using|taking) this (?:action|ability|feature|attack), )?(?:the (?!target|creature|attacker|other)[\\w'-]+(?: [\\w'-]+)?" + (nm.length ? '|(?:' + nm.join('|') + ')(?: [\\w\'-]+)?' : '')
    + ") takes (\\d+ ?\\([^)]*\\)|\\d+) (?:\\w+ )?damage(?:, and |\\.\\s*|$)", 'i'));
  if (!m) return null;
  const rest = txt.slice(m.index + m[0].length);
  return { text: txt.slice(0, m.index) + m[1] + rest.charAt(0).toUpperCase() + rest.slice(1), dice: m[2] };
}
function readSaveEffect(entry, nm, notes, h) {
  let t = entry.text.replace(/\bIf a creature is near a structure that collapses\b[^]*$/i, '');
  if (t !== entry.text) notes.push(`${nm.name}: what a collapsing building does to those near it isn't modelled (the War Table has no buildings).`);
  const sv = saveInfo(t);
  if (!sv) return null;
  const sc = tableRows(t) ? null : scoreIn(t);           // a lowered ability score ("Lowered scores, a next attack's bonus, uses regained")
  if (sc) t = sc.text;
  t = sideRules(t, nm.name, notes);
  // a second save after the first one's effect ("takes 18 (4d8) bludgeoning damage, falls prone, and must succeed on a DC 15 Constitution saving throw or be
  // blinded …") and a second area ("All creatures within a 20-foot cube … must then make a DC 24 …"): one save is played, the other named
  // (the sentence that says who must save comes first: what is cut stands after the first save)
  const s1 = t.search(/\bsaving throw\b/i), rest = s1 >= 0 ? t.slice(s1 + 12) : '';
  const more = rest.match(/(?:^|\.\s+)(?:Each|All|Any|Every) [^.]*\bmust then \w+ an? DC \d+[^]*$/i) || rest.match(/,? and (?:(?:it|he|she|they|the (?:target|creature)) )?must (?:also |then )?(?:succeed on|make) an? (?:second |another )?DC \d+ \w+ saving throw[^.]*/i);
  if (more) {
    t = t.slice(0, s1 + 12) + rest.slice(0, more.index) + rest.slice(more.index + more[0].length);
    notes.push(`${nm.name}: its first save is played; "${more[0].replace(/^[.,\s]+(?:and )?/, '').split('. ')[0].replace(/\.$/, '')}" isn't modelled.`);
  }
  // "On a failure, a creature drops to 0 hit points. On a success, the creature takes 22 (4d10) psychic damage": the damage either way (ext.saveFull)
  const fall = t.match(/\bOn a (?:failure|failed (?:save|saving throw)),? [^.]*\bdrops? to 0 hit ?points\b[^.]*\.?/i), least = !!fall && damageParts(t.replace(fall[0], ' ')).length > 0;
  if (least) { t = t.replace(fall[0], ' '); notes.push(`${nm.name}: that a failed save drops a creature to 0 hit points isn't modelled; the damage a success takes is dealt either way.`); }
  const own = selfHurt(t, entry._selfName);
  if (own) { t = own.text; notes.push(`${nm.name}: the ${own.dice} damage it deals itself is left out.`); }
  // a numbered table of results ("1. Red. … 10 (3d6) fire damage … 2. Orange. …"): one row happens, not all of them
  const rows = tableRows(t);
  if (rows) { t = rows.text; notes.push(`${nm.name}: ${rows.n} results on a table; the War Table always plays "${rows.name}", the one whose damage is nearest the average.`); }
  const heals = selfHealIn(t);                           // hit points it gives itself
  // "one living creature the wisp can see within 5 feet that has 0 Hit Points. Failure: The target dies, and the wisp regains 10 (3d6) Hit Points."
  // (Consume Life; docs/ai-v2.md "SRD warnings"): it finishes a downed creature and only then heals (ext.consume)
  // (2014: "targets one creature it can see within 5 feet of it that has 0 hit points and is still alive. The target must succeed on a DC 10 Constitution
  // saving throw against this magic or die. If the target dies, the wisp regains 10 (3d6) hit points.")
  const cm = t.match(/\bone living creature\b[^.]*?\bwithin (\d+) (?:feet|ft)\b[^.]*?\bhas 0 Hit Points\b[\s\S]*?\bFailure\s*:\s*The target dies,? and [^.]*?\bregains \d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*Hit Points/i) ||
    t.match(/\bone creature\b[^.]*?\bwithin (\d+) (?:feet|ft)\b[^.]*?\bhas 0 hit points\b[^.]*\.[^.]*\bsaving throw\b[^.]*\bor die\. If the target dies, [^.]*?\bregains \d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*hit points/i);
  if (cm) return { name: nm.name, actionSlot: 0, freq: nm.freq, condition: 'default', targets: 1, target: 'enemy with least HP', type: 'debuff', saveDC: sv.dc, buff: { duration: '1 round' },
                   ext: { range: +cm[1], saveAbility: sv.ab, consume: { heal: cleanDice(cm[2]) }, targetIf: 'down', wtOnly: true }, _avg: avgDice(cleanDice(cm[2])) };
  const by5c = byFive(t), cz = by5c && CONFUSE_RE.test(t) && !CONFUSE_RE.test(by5c.base) ? null : confuseIn(t);
  if (cz) { t = cz.text; notes.push(`${nm.name}: ${confuseSays(cz.kind)}.`); }
  const dt = dotIn(t);                                             // damage each turn: not part of what the save deals at once
  if (dt) t = dt.text;
  const hs = healStop(t.split(/\bSuccess(?:ful)?\s*:/i)[0]);
  const rx = saveRiders(t);
  const area = areaInfo(t, entry._selfName);
  const touch = !area && !/\bwithin \d+ (?:feet|ft)|\breach \d/i.test(t) && /\b(?:direct |physical )contact with\b|\bcreatures? (?:that |who )?touch(?:es)?\b|^[^.]*\b(?:kisses|touches|bites|embraces|licks)\b/i.test(t);      // "another creature comes into direct contact with its body"
  const over = !area && !/\bwithin \d/i.test(t) && /\b(?:directly|immediately) (?:above|below|beneath|under|on top of) (?:it|him|her|them)\b/i.test(t);
  const rg = rangeOf(t, area ? area.size : touch || over ? 5 : entry._menuFt || 60);
  const parts = damageParts(t);
  // a grab on a failed save (2024 Constrict, Engulf, Whelm, Vortex: "Failure: … the target has the Grappled condition (escape DC 14), and it has the
  // Restrained condition until the grapple ends"): the same ext.grapple as an attack's, which afterHitExt applies on a failed save
  const fail = t.split(/\bSuccess(?:ful)?\s*:/i)[0];
  const gm = fail.match(/Grappled condition\s*\(\s*escape DC\s*(\d+)\s*\)|\bgrappled(?: and restrained)?\s*\(\s*escape DC\s*(\d+)\s*\)/i);
  const holdWords = /,? and (?:it|the target) has the Restrained condition until the grapple ends|Until (?:this|the) grapple ends, the target (?:is|has the) Restrained( condition)?/gi;
  // "one creature … that has the Grappled, Incapacitated, or Restrained condition" says who it can target, not what it does
  // "one creature within 30 feet that is Charmed or Grappled by the aboleth" says who it may target, not what it does (targetIf below)
  // (2014: "The fiend kisses a creature charmed by it or a willing creature")
  const byHolder = /\b(?:that is|creature|humanoid) (?:Charmed|Grappled)(?: or (?:Charmed|Grappled))? by (?:the [\w'’-]+|(?:it|him|her|them)\b)/i;
  const b5 = byFive(t), ct = !b5 && !gm && condTimes(t), tc = effectText(b5 ? b5.base : t).replace(/\b(?:that|who) (?:is willing or that )?(?:has|have) the [A-Za-z, ]+? conditions?/gi, '').replace(gm ? holdWords : /$^/, '').replace(byHolder, '');
  const cond0 = ct ? ct.cond : conditionIn(tc), ca = !ct && condsAlso(tc.split(/\bSuccess(?:ful)?\s*:/i)[0], cond0), cond = ca ? ca.cond : cond0;     // its further conditions (ext.also), a worse one by 5 (ext.by5)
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
  if (!area && /^[^.]*\bone creature (?:that has the Grappled condition from|Grappled by) the [\w'’-]+/i.test(t)) a.ext.targetIf = 'grappled';     // only a creature it holds (Chuul's Paralyzing Tentacles)
  const bh = !area && t.split(/\.\s/)[0].match(byHolder);
  // "deals 21 (6d6) damage to each creature it is grappling"
  if (!area && !a.ext.targetIf && /\b(?:creatures?|targets?) (?:that )?(?:it|he|she|they|the [\w'’-]+(?: [\w'’-]+)?) (?:is|are) (?:currently )?grappling\b/i.test(t.split(/\.\s/)[0])) a.ext.targetIf = 'grappled';
  if (bh) a.ext.targetIf =/Charmed/i.test(bh[0]) ? (/Grappled/i.test(bh[0]) ? 'heldOrCharmed' : 'charmed') : 'grappled';     // Consume Memories: only one it holds or charms
  if (!area && /^[^.]*\bone creature in the [\w'’-]+(?: of [\w'’-]+)?['’]s? space\b/i.test(t)) { a.ext.targetIf = 'inSpace'; a.ext.range = 5; }     // only one sharing its space (a swarm's Cacophony)
  if (area) a.ext.area = area.square ? { shape: area.shape, size: area.size, square: true } : { shape: area.shape, size: area.size };
  // "each creature of Sevrin's choice within 60 feet": its own side is never caught (docs/custom-mechanics.md D7)
  if (area && area.shape === 'emanation' && /\b(?:each|every|any) (?:other )?(?:creature|target) of [^.]{0,30}\bchoice\b|\b(?:each|every|all|any) (?:enem(?:y|ies)|foes?|(?:hostile|enemy) (?:creatures?|targets?))\b/i.test(t)) a.ext.area.selective = true;
  if (/difficult terrain/i.test(t) && area) a.ext.zone = { difficult: true };
  const mv = movementEffect(t);
  const pu = pushIn(t.split(/\bSuccess(?:ful)?\s*:/i)[0], t);      // on a failed save
  if (parts.length) {
    Object.assign(a, { type: 'atk', dpr: cleanDice(parts.map(p => p.dice).join(' + ')), toHit: sv.dc, useSaves: true });
    setDamageType(a, parts);
    if (mv) { if (mv.onHit) a.ext.onHit = Object.assign({}, a.ext.onHit, mv.onHit); if (mv.speedBonus) a.ext.onHit = Object.assign({}, a.ext.onHit, mv.half ? { slowHalf: true } : { slow: -mv.speedBonus }); }     // halved: × 0.5 (Scorching Sands)
    if (least) a.ext.saveFull = true;
    else if (HALF_RE.test(t)) a.halfOnSave = true;
    // "Success: Half damage, and the target is pushed 5 feet straight away from the bulette" (Deadly Leap): a push on a success (ext.savedPush)
    // (2014: "On a successful save, the target takes no damage and is pushed 5 feet")
    const okM = t.match(/\bon a success(?:ful (?:save|saving throw))?,?\s+([^.]*)/i);
    const puS = pushIn(t.split(/\bSuccess(?:ful)?\s*:/i)[1] || (okM && !/\b(?:isn't|not|aren't) (?:\w+ )?pushed/i.test(okM[1]) ? okM[1] : ''), t);
    if (puS) a.ext.savedPush = puS.onHit;
    // "the target has Disadvantage on saving throws to maintain Concentration until the end of its next turn" (Cloud of Insects), on a failed save
    if (/\bDisadvantage on saving throws to maintain Concentration\b/i.test(fail)) { a.ext.onHit = Object.assign({}, a.ext.onHit, { concDis: true }); notes.push(`${nm.name}: on a failed save, Disadvantage on Concentration saves until the end of its next turn (War Table).`); }
    // the vampire's Bite, the Wight's Life Drain: the Hit Point maximum drops by the (Necrotic) damage taken, and the biter may regain that much
    const dr = drainIn(t, parts);
    if (dr) { a.ext.onHit = Object.assign({}, a.ext.onHit, dr); notes.push(!dr.maxDrain ? drainNote(nm.name, dr) : `${nm.name}: the target's Hit Point maximum drops by ${dr.maxDrain < 1 ? 'its ' + Math.round(dr.maxDrain * 100) + '% share of ' : ''}the damage taken, for the rest of the day${dr.drain ? '; it regains that much' : ''} (War Table).`); }
    // a save effect that sets creatures alight ("each creature that fails … starts burning"): ext.burns on a failed save, ext.ignite for the fuel it covers
    const bu = burnIn(t);
    if (bu && bu.creature) { a.ext.burns = true; if (bu.object) a.ext.ignite = true; notes.push(burnNote(nm.name, 'a creature that fails the save')); }
    if (cond) { a.riderEffect = { dc: 99, buff: { duration: durationIn(b5 ? b5.base : t, cond), condition: cond } }; if (charmIn(t, cond)) a.ext.charm = true; if (proneIn(t, cond)) a.ext.prone = true; }
    else if (ca && ca.also.length) a.riderEffect = { dc: 99, buff: { duration: durationIn(t, null) } };       // a condition the export has no word for (Deafened): War Table only
    if (a.riderEffect && ca && ca.also.length) a.ext.also = ca.also;
    if (b5 && !a.riderEffect) a.riderEffect = { dc: 99, buff: { duration: '1 round' } };      // the plain failure is damage alone: something for the worse one to hang on
    if (b5) { a.ext.by5 = byFiveExt(b5); notes.push(byFiveNote(nm.name, cond, b5)); }
    a._avg = parts.reduce((s, p) => s + p.avg, 0) * targets;
  } else if (cond) {
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: durationIn(t, cond), condition: cond } });
    if (ca && ca.also.length) a.ext.also = ca.also;
    if (b5) { a.ext.by5 = byFiveExt(b5); notes.push(byFiveNote(nm.name, cond, b5)); }
    if (charmIn(t, cond)) a.ext.charm = true;
    if (proneIn(t, cond)) a.ext.prone = true;
    if (mv) Object.assign(a.ext, mv);
    // "is frightened for 1 minute or until it takes any damage" (the failure's own words, not what a success does)
    if (/\bfor \w+ (?:minutes?|hours?|rounds?),? or until (?:it|he|she|they|the (?:target|creature)) takes? (?:any )?damage\b/i.test(fail.split(/\bon a success/i)[0])) a.ext.endsOnDamage = true;
    // "… or use its action on its next turn …": on the War Table it only loses its action (it can still move and react)
    if (cond === 'Incapacitated' && /\b(?:must|or) (?:use|spend) its action/i.test(t) && !/incapacitated/i.test(t)) a.ext.loseAction = true;
    // "can't take actions until the end of its next turn": the same; for longer it is Incapacitated, the nearest there is
    if (cond === 'Incapacitated' && !/incapacitated/i.test(t) && NO_ACTIONS.test(t)) {
      if (a.buff.duration === '1 round' && !/\breactions?\b/i.test(t)) a.ext.loseAction = true;
      else notes.push(`${nm.name}: a creature that can't take actions is Incapacitated on the War Table.`);
    }
    // "…and each time it takes damage, it repeats the saving throw (with advantage)"
    const sod = t.match(/(?:each time|whenever|every time)[^.]*?takes damage[^.]*?(?:saving throw|save)[^.]*\.?/i);
    if (sod) a.ext.saveOnDamage = /advantage/i.test(sod[0]) ? 'adv' : /\bfrom a source other than the [\w'’ -]+?\b/i.test(sod[0]) ? 'other' : true;
    // Luring Song (docs/ai-v2.md "The last of the SRD", 5): "which lasts until the harpy's Concentration ends on it" is held by concentration (ext.conc);
    // "each Humanoid and Giant in a … Emanation" only touches those types (ext.targetTypes); "the target moves on its turn toward the harpy by the
    // most direct route, trying to get within 5 feet of the harpy" pulls it on its turns (ext.lure, lureStep in encounter.js)
    if (/\blasts until the [\w'’ -]+?['’]s Concentration ends\b/i.test(t)) a.ext.conc = true;
    const tty = t.match(/\beach ((?:[A-Z][a-z]+)(?:(?:, | and | or |, and |, or )[A-Z][a-z]+)*) (?:in|within)\b/);
    if (tty && area && tty[1].split(/, and |, or | and | or |, /).every(x => TYPES.indexOf(x.toLowerCase()) >= 0)) a.ext.targetTypes = tty[1].split(/, and |, or | and | or |, /).map(x => x.toLowerCase());
    if (/\bmoves on its turn toward the [\w'’ -]+? by the most direct route\b/i.test(t)) a.ext.lure = { within: 5 };
    if (/within (?:reach|5 (?:feet|ft)) of each other/i.test(t)) a.ext.pairWithin = 5;
    a._avg = 4 * targets;
    if (rx) Object.assign(a.ext, rx);
  } else if ((ca && ca.also.length) || halfDamageIn(fail)) {
    // only Deafened, or only half damage
    const deaf = !!(ca && ca.also.length), hd = halfDamageIn(fail);
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: Object.assign({ duration: durationIn(t, null) }, hd ? { damageMultiplier: 0.5 } : {}) });
    if (deaf) a.ext.also = ca.also;
    if (!hd) a.ext.wtOnly = true;
    a._avg = (hd ? 4 : 1) * targets;
    notes.push(`${nm.name}: on a failed save ${[deaf ? 'it is Deafened' : '', hd ? 'it deals half damage' : ''].filter(Boolean).join(' and ')} (War Table).`);
  } else if (weakIn(fail)) {
    // "Disadvantage on Strength-based D20 Tests and subtracts 2 (1d4) from its damage rolls" (Weakening Breath): as Ray of Enfeeblement, its attack
    // rolls at Disadvantage (the part of the D20 Tests the War Table plays for attacks) and its Strength saves (ext.strDis), its damage less the dice
    const w = weakIn(fail);
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: durationIn(t, 'Attacks with Disadvantage'), condition: 'Attacks with Disadvantage' } });
    if (w.dice) a.buff.damage = '-' + w.dice;
    if (w.str) a.ext.strDis = true;
    a._avg = 4 * targets;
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
  } else if (gm) {
    // only the grab (no damage, no other condition)
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: '1 round' } });
    a.ext.wtOnly = true;
    a._avg = 3 * targets;
  } else if (hs && !hs.odd) {
    // only the healing it stops (ext.noHeal on the debuff itself)
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: hs.when === 'cond' ? durationIn(t, null) : '1 round' } });
    a.ext.wtOnly = true;
    a._avg = 2 * targets;
  } else if (dt) {
    // only the damage each turn (ext.riderDot on the debuff itself)
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: /until the (?:start|end) of (?:its|his|her|their|the target's) next turn/i.test(t) ? '1 round' : 'repeat the save each round' } });
    a.ext.wtOnly = true;
    a._avg = 2 * avgDice(dt.dot.dice) * targets;
  } else if (sc) {
    // only the score it lowers (ext.onHit.scoreDrain)
    Object.assign(a, { type: 'debuff', saveDC: sv.dc, buff: { duration: '1 round' } });
    a.ext.wtOnly = true;
    a._avg = 2 * avgDice(sc.D.dice) * targets;
  } else {
    notes.push(`${nm.name}: a save with no damage or condition the simulator can use; left out.`);
    return null;
  }
  if (sc) { a.ext.onHit = Object.assign({}, a.ext.onHit, { scoreDrain: sc.D }); notes.push(scoreNote(nm.name, sc, 'on a failed save')); }
  if (heals && !a.ext.selfHeal) { a.ext.selfHeal = heals; notes.push(`${nm.name}: it regains ${heals} hit points when it uses this (War Table only).`); }
  // "it can take either an action or a bonus action on its turn, not both" (ext.oneAct), while the effect lasts
  if ((a.type === 'debuff' || a.riderEffect) && /\beither (?:an? )?action or (?:an? )?bonus action\b[^.]*\bnot both\b/i.test(fail)) {
    a.ext.oneAct = true; notes.push(`${nm.name}: on a failed save a creature takes an action or a bonus action on its turn, not both (War Table; the AI does not price it).`);
  }
  // (what stops its spellcasting is the buff's own word, as Feeblemind's)
  if (rx && rx.noSpells && !gm) {
    if (a.type !== 'debuff') { a.riderEffect = a.riderEffect || { dc: 99, buff: { duration: durationIn(t, null) } }; a.riderEffect.buff.noSpells = true; notes.push(`${nm.name}: on a failed save it can't cast spells (War Table).`); }
    else { a.buff.noSpells = true; delete a.ext.noSpells; }
  }
  if (dt) {
    if (gm) notes.push(dotNote(nm.name, dt.dot, true).replace('while it lasts', 'while it is held'));       // (on the grab itself, below)
    else {
      if (a.type !== 'debuff' && !a.riderEffect) a.riderEffect = { dc: 99, buff: { duration: /until the (?:start|end) of (?:its|his|her|their|the target's) next turn/i.test(t) ? '1 round' : 'repeat the save each round' } };
      a.ext.riderDot = dt.dot;
      notes.push(dotNote(nm.name, dt.dot, true));
    }
  }
  if (cz) { if (a.type === 'debuff' ? cond : a.riderEffect) a.ext.confuse = cz.kind; }
  if (hs && hs.odd) notes.push(`${nm.name}: what it says about regaining hit points isn't modelled (it stops only some healing).`);
  else if (hs) {
    // with a condition, or alone in a debuff, it lasts as long as that does; beside damage alone, until its next turn's start or end
    if (a.type === 'debuff' || (a.riderEffect && hs.when === 'cond')) a.ext.noHeal = true;
    else a.ext.onHit = Object.assign({}, a.ext.onHit, { noHeal: hs.when === 'cond' ? 'fight' : hs.when });
    notes.push(`${nm.name}: on a failed save the target regains no hit points ${healStopSays(a.ext.noHeal ? 'cond' : hs.when)} (War Table only).`);
  }
  const ts = twoStage(t);                                        // Sleep Breath, Paralyzing Breath, Petrifying Gaze and Breath
  if (ts && a.type === 'debuff' && a.buff) twoStageOn(ts, a.buff, a.ext);
  else if (ts && a.riderEffect) twoStageOn(ts, a.riderEffect.buff, a.ext);
  if (ct && !ts) andCondOn(ct, a.type === 'debuff' ? a.buff : a.riderEffect && a.riderEffect.buff, a.ext, nm.name, notes);
  if (gm) {
    const sz = fail.match(/(Tiny|Small|Medium|Large|Huge|Gargantuan)\s+or\s+smaller/i);
    a.ext.grapple = { escapeDC: +(gm[1] || gm[2]), maxSize: sz ? cap(sz[1].toLowerCase()) : SIZES[Math.min(5, SIZES.indexOf(entry._size || 'Medium') + 1)], restrains: /Restrained/.test(fail.slice(fail.search(/Grappled condition|\bgrappled\b/i))) };
    if (dt) a.ext.grapple.dot = dt.dot;
    if (NO_VERBAL.test(fail)) a.ext.grapple.noSpells = true;
  }
  if (pu) {
    a.ext.onHit = Object.assign({}, a.ext.onHit, pu.onHit);
    const follow = /\b(?:can then|then can|can)\s+move[sd]? up to \d+ (?:feet|ft\.?) toward/i.test(t);
    notes.push(`${nm.name}: pushes ${pu.onHit.push} ft away on a failed save (War Table; walls and creatures stop it)${follow ? '; the move after it is left out' : ''}${a.ext.wtOnly ? '; the exported day has no push' : ''}.`);
  }
  // "is pulled up to 60 feet directly towards the cosmoknight" on a failed save (docs/ai-v2.md "Fanmade statblocks, round 3")
  const pl = !(a.ext.onHit && (a.ext.onHit.pull || a.ext.onHit.push)) && t.split(/\bSuccess(?:ful)?\s*:/i)[0].match(/\b(?:pulled|dragged) (?:up to )?(\d+) (?:feet|ft\.?)(?: (?:straight|directly))? (?:closer|towards?) (?!the (?:target|cent|point|middle|nearest)|a |its cent)/i);
  if (pl) { a.ext.onHit = Object.assign({}, a.ext.onHit, { pull: +pl[1] }); notes.push(`${nm.name}: pulls the target up to ${pl[1]} ft toward it on a failed save (Large or smaller; War Table).`); }
  return a;
}

/* healing: "regains 10 hit points", "regains 22 (4d8 + 4) hit points" */
function readHeal(entry, nm, notes) {
  // dice with no average ("can drink a Potion of Healing to regain 2d4 + 2 hit points"): the average put in front of them
  const t = entry.text.replace(/\b(regains?|gains?) (?:up to )?(\d*d\d+(?:\s*[+-]\s*\d+)?)(?=\s+(?:temporary )?hit points)/gi, (x, w, d) => `${w} ${Math.floor(avgDice(d.replace(/\s/g, '')))} (${d})`);
  const m = t.match(/regains?\s*(?:(\d+)\s*\(\s*([^)]+)\)|(\d+))\s*hit points/i) || t.match(/(\d+)\s*\(\s*([^)]+)\)\s*temporary hit points/i) || t.match(/gains?\s*(\d+)\s*temporary hit points/i);
  if (!m) return null;
  // hit points that come only of something else ("If the attack scores a critical hit, the soldier gains …"; "can take the damage instead. Both … gain …"):
  // not a heal of its own
  const sent = t.slice(t.lastIndexOf('. ', m.index) + 1, m.index).trim();
  if (/^If the attack\b|^If (?:it|the [\w'’ -]+?) (?:scores?|hits?|kills?)\b/i.test(sent) || /\btakes? the damage instead\b/i.test(t.slice(0, m.index))) return null;
  const temp = /temporary hit points/i.test(t);
  const amount = m[2] ? cleanDice(m[2]) : String(m[1] || m[3]);
  // "the troll regains…", "it gains…", or the creature's own name ("Demir regains…")
  const who = entry._selfName ? '|' + entry._selfName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const drinks = /\b(?:drinks?|quaffs?|imbibes?|consumes?|eats?)\b[^.]*\b(?:to |and )?regains?\b/i.test(t) && !/\bpotions? to\b|\bgives?\b|\badministers?\b/i.test(t);      // its own potion
  // "Each beast or plant creature of its choice within 30 feet … regains 3 (1d6) hit points", "all allies within 120 feet …. … gain 10 temporary hit points":
  // several creatures at once (docs/ai-v2.md "Accuracy check on fanmade imports")
  const lead = t.slice(0, m.index), many = !/\b(?:tak(?:es?|ing)|deals?|dealt|equal to) [^.]*\bdamage\b/i.test(lead) && lead.match(/\b(?:each|every|all|any number of|up to (\w+)) (?:of (?:its|his|her|their) )?((?:[\w'’,-]+ ){0,4}?)(?:creatures?|all(?:y|ies)|humanoids?|companions?)\b[^.]*?\bwithin (\d+) (?:feet|ft)/i);
  const self = !many && (drinks ||new RegExp('\\b(?:the \\w+|it|itself' + who + ')\\s+(?:regains|gains)\\b', 'i').test(t) || /^(?:[A-Z][\w'’-]*(?: [A-Z][\w'’-]*){0,3}|He|She)\s+(?:regains|gains)\b/.test(t)) && !/\b(?:one|a|each|another) (?:creature|ally|willing)/i.test(t);
  // "The giant or one creature of its choice … gains 16 (2d10 + 5) Temporary Hit Points" / "targets itself or one creature it can see within 60 feet":
  // itself or an ally, whoever has the use of it (docs/ai-v2.md "Monsters that do weirder things", 2)
  const either = temp && /\b(?:the [\w'’-]+|it|itself)\s+or\s+(?:one|another)\s+(?:other\s+)?(?:creature|ally)\b/i.test(t);
  const within = t.match(/\bwithin (\d+) (?:feet|ft\.?)/i), sees = /\bthat can (?:see|hear)\b|\bit can see\b/i.test(t);
  const a = { name: nm.name, actionSlot: 0, freq: nm.freq, condition: self ? (temp ? 'has no THP' : 'is under half HP') : either ? 'default' : 'ally under half HP', targets: 1, type: 'heal', amount, ...(temp ? { tempHP: true } : {}), target: self ? 'self' : 'ally with the least HP',
              ext: { range: self ? 0 : (rangeOf(t).ranged || (within ? +within[1] : sees ? 60 : 5)) } };
  if (many) {
    const n = num(many[1] || '');
    // ("tosses a potion into a space within 60 feet of it … Each creature within 5 feet of that space")
    a.targets = n > 0 ? n : 4; a.ext.range = Math.max(...(lead.match(/\bwithin \d+ (?:feet|ft)/gi) || []).map(x => +x.match(/\d+/)[0]));
    const kinds = (many[2].match(/\b(?:aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)s?\b/gi) || []).join(' or ').toLowerCase();
    if (notes) notes.push(`${nm.name}: ${a.targets === 1 ? 'one creature' : 'up to ' + a.targets + ' creatures'} on its side within ${a.ext.range} ft${kinds ? `; that only ${kinds} creatures gain from it isn't modelled` : ''}.`);
  }
  // what comes with the temporary HP for a round: "has Advantage on attack rolls until the start of the giant's next turn" (War Cry), "its AC increases by 2
  // until the end of the unicorn's next turn" (Shimmering Shield): ext.withBuff, a buff of its own beside the temporary HP
  if (temp) {
    const wb = {};
    if (/\bhas Advantage on attack rolls\b/i.test(t)) wb.condition = 'Attacks with Advantage';
    const acm = t.match(/\bAC increases by (\d+)\b/i);
    if (acm) wb.ac = +acm[1];
    if (wb.condition || wb.ac) a.ext.withBuff = Object.assign({ duration: '1 round' }, wb);
  }
  return a;
}

/* ---------- charges (docs/ai-v2.md "Charges and reaction triggers") ----------
   "If X moves at least 20 feet straight toward a creature and then hits it with a gore attack on the same turn, …" (a trait) and "If the target is a
   Large or smaller creature and X moved 10+ feet straight toward it immediately before the hit, …" (inside an attack). null: not a charge, or one
   that does nothing the War Table knows (extra damage, Prone, a push). text: the entry with ft. written out; start/end: the charge's own sentences. */
function readCharge(raw) {
  const text = raw.replace(/\bft\.\s+(?=[a-z])/g, 'ft ');
  const m = text.match(/\bif (?:the (?:target|creature) is (?:an? )?(Tiny|Small|Medium|Large|Huge) or smaller(?: creature)? and )?(?:the [\w'’-]+(?: [\w'’-]+)?|it|he|she|they|[A-Z][\w'’-]+(?: [A-Z][\w'’-]+)?) (?:has |is flying and )?(?:moves?|moved|flies|flew|dives?|dived|charges?|charged|swoops?|runs?|leaps?) (?:at least )?(\d+)\+? ?(?:feet|ft)\b(?: or more)?[^.]{0,20}?\b(?:straight|towards?)\b/i);
  if (!m) return null;
  const sentences = text.slice(m.index).match(/[^.]+(?:\.|$)/g) || [];
  let clause = '', end = m.index, bonus = false;
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    if (i && !/^\s*(?:if the (?:target|creature) is (?:a creature|prone|(?:an? )?(?:Tiny|Small|Medium|Large|Huge) or smaller)|(?:that|the) (?:target|creature) (?:must|is|has|takes))/i.test(s)) break;
    end += s.length;
    if (/^\s*if the (?:target|creature) is prone\b/i.test(s)) bonus = true; else clause += s;
  }
  if (!/\b(?:hit|hits|hitting)\b/i.test(clause)) return null;
  // "… hits it with a kick attack on the same turn, and if the target fails and is knocked prone, it can make one stomp attack": the kick's own save, not the charge's
  if (/\bif the (?:target|creature) (?:fails|is knocked prone)\b/i.test(clause)) return null;
  const wm = clause.match(/\b(?:hits?|hitting) (?:(?:it|a|the|that)(?: target| creature)? )?with (?:an? |its |the )?([A-Za-z' -]+?)(?: attacks?\b| on the same turn|,)/i);
  const extra = clause.match(/\bextra \d+\s*\(\s*([\dd+\-\s]+?)\s*\)\s*([a-z]+)?\s*damage/i) || clause.match(/,\s*\+\s*(\d*d\d+(?:\s*\+\s*\d+)?)\s*([a-z]+)?\s*damage/i);      // ("… and hits with Tusk, +2d6 piercing damage")
  const prone = /knocked prone|Prone condition|falls? prone/i.test(clause);
  const push = clause.match(/\bpushe[ds] (?:the target )?(?:up to )?(\d+) (?:feet|ft)/i);
  if (!extra && !prone && !push) return null;
  const size = m[1] || (clause.match(/\b(Tiny|Small|Medium|Large|Huge) or smaller/i) || [])[1];
  let weapon = wm ? wm[1].trim() : '';
  if (/^(?:melee|weapon|melee weapon)?$/i.test(weapon)) weapon = '';
  return { text, start: m.index, end, ft: +m[2], size: size ? cap(size.toLowerCase()) : '', weapon, bonus,
    dice: extra ? cleanDice(extra[1]) : '', type: extra && DAMAGE_TYPES.includes((extra[2] || '').toLowerCase()) ? extra[2].toLowerCase() : '',
    prone, save: prone || push ? saveInfo(clause) : null, push: push ? +push[1] : 0 };
}

/* ---------- reaction triggers (docs/ai-v2.md "Charges and reaction triggers") ----------
   What sets a reaction off, from its trigger clause: { on, within, melee, ranged }, or null (no clause, or a trigger the War Table has no event for).
   self: a regex source for the ways the entry names its own creature. */
function readTrigger(text, self) {
  const tr = text.match(/\bTrigger\s*:\s*([\s\S]*?)\bResponse\b/i);
  let c = tr ? tr[1] : '';
  if (!c) {
    const w = text.match(/\b(?:in response to|when(?:ever)?|if|each time|every time|after)\b[^.]*/i);
    if (!w) return null;
    // the clause ends where the creature's answer starts: ", the knight makes…", ", it can…"
    const cut = w[0].search(new RegExp(',\\s*(?:then )?(?:' + self + '|the [\\w\'’-]+(?: [\\w\'’-]+)?)\\b[^,]{0,40}?\\b(?:can|may|makes?|uses?|forces?|attacks|lashes|strikes|takes? a|responds|moves|adds|gains|regains)\\b', 'i'));
    c = cut >= 0 ? w[0].slice(0, cut) : w[0];
  }
  c = c.trim().replace(/[.,;\s]+$/, '');
  const out = {}, within = c.match(/\bwithin (\d+) ?(?:feet|ft)/i);
  if (within) out.within = +within[1];
  if (/\bmelee\b/i.test(c)) out.melee = true; else if (/\branged (?:weapon |spell )?attack/i.test(c)) out.ranged = true;
  const is = (on, re) => { if (re.test(c)) { out.on = on; return true; } return false; };
  // its own doing ("when the beast hits a creature"): no event of another creature to answer
  if (new RegExp('^(?:(?:in response to|when(?:ever)?|if|each time|every time|after)\\s+)?(?:' + self + ')\\s+(?:hits|misses|reduces|moves|casts|deals|kills)\\b', 'i').test(c)) return null;
  if (is('cast', /\bcasts? an? (?:[\w-]+ )?spell|\bcasting a spell/i)) return out;
  if (/\b(?:ally|allies|friendly creature|companion)\b/i.test(c)) {
    if (is('allyDown', /\bdrops? to 0|\breduced to 0|\bdies\b|\bis killed|\bfalls\b/i) || is('allyHit', /\bis hit\b|\bhits? (?:an?|one of)\b|\bis the target of a hit/i) ||
        is('allyDamaged', /\btakes? (?:[\w-]+ )?damage|\bis damaged|\bdeals? damage/i) || is('allyAttacked', /\battacks?\b|\btargets?\b|\btargeted\b/i)) return out;
    return null;
  }
  if (/\bdrops? to 0|\breduced to 0|\bto 0 hit points|\bdies\b|\bis killed|\bleaves?\b/i.test(c)) return null;
  if (is('attacked', /\bhits? or miss|\bmiss(?:es)? or hits?|\bis (?:targeted|attacked)\b|\btargets? \S+(?: \S+)? with an attack|\bmakes an attack(?: roll)? against|\battacks (?:it|him|her|them)\b/i) ||
      is('miss', /\bmiss(?:es|ed)?\b/i) ||
      is('damage', /\btakes? (?:[\w-]+ )?damage|\bis damaged|\bdamaged by|\bdeals? (?:[\w-]+ )?damage to|\bdealt damage|\bbeing damaged/i) ||
      is('hit', /\bhits?\b|\bbeing hit|\bhit by\b/i) ||
      is('turnEnd', /\bends? (?:its|their|a) turn\b/i) ||
      is('turnStart', /\bstarts? (?:its|their|a) turn\b/i) ||          // Unnerving Gaze (docs/ai-v2.md "Monsters that do weirder things", 3)
      is('enter', /\bmoves? (?:in)?to\b|\bmoves? within|\benters?\b|\bcomes? within|\bapproaches/i) ||
      is('move', /\bmoves?\b|\bmoving\b/i)) return out;
  return null;
}

Object.assign(KIT, { parseBody, nameAndUsage, damageParts, setDamageType, DAMAGE_TYPES, saveInfo, areaInfo, rangeOf, attackScope, magicText, readAttack, readCoin,
  coinSays, readSaveEffect, readHeal, readCharge, readTrigger, lastsIn, readHpGate, burnIn, burnNote, readCoinCalls, movementEffect, HALF_RE, MAGIC_NAME, magicWeapon, refreshIn, selfHealIn });
})(typeof window !== 'undefined' ? window : globalThis);
