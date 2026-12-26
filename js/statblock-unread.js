/* =====================================================================
   UNREAD RULES — which sentences of a pasted statblock the reader made nothing of (docs/ai-v2.md "Unread rules").
   The test knows no wording. It reads the statblock again with a sentence, a clause or a number of one entry changed: when the creature that comes out is the
   same, that text was not read. What is about the world and not the fight, or what every fight already does, is then left out by wording (IDLE), the way
   OUT_OF_FIGHT does it for whole entries.
   StatblockParser.unread(creature) → [{ sec, name, text, parts, note }]: the entry ('' for a line of the header), the sentence, the words of it that were not
   read (none: the whole sentence was not) and what the reader's own note says of them, if it wrote one. `unreadJob(creature)` is the same work in steps, one
   entry each ({ step(), done, list }), so a page can stay awake. Both need the text the creature was read from (`_src`, set by parse(), never saved), so they
   are asked right after an import. Around thirty short readings for a plain creature, a tenth of a second; seconds for a page-long one.
   Load order: after js/statblock-parser.js. DOM-free: tested under Node (tests/suite-unread.js).
   ===================================================================== */
(function (root) {
'use strict';
const { nameAndUsage } = root.ParserKit;
const readAs = root.StatblockParser._internals.parseWith;

const SECS = [['traits', 'Trait'], ['actions', 'Action'], ['bonus actions', 'Bonus action'], ['reactions', 'Reaction'], ['legendary actions', 'Legendary action'],
  ['lair actions', 'Lair action'], ['mythic actions', 'Mythic action']];
const CONDS = 'blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|invisible|paraly[sz]ed|petrified|poisoned|prone|restrained|stunned|unconscious';
/* words a rule of a fight is made of; a sentence or clause with none of them is about something else */
const RULE = new RegExp('\\d+d\\d+|\\bDC\\s?\\d|\\b(?:' + CONDS + ')\\b|\\b(?:damage|saving throws?|(?:dis)?advantage on|with (?:dis)?advantage|has (?:dis)?advantage|hit points?|(?:resistance|resistant|immunity|immune|vulnerability|vulnerable) to|' +
  'attack rolls?|(?:makes?|with|another|extra|additional|bite|claw|melee|ranged|weapon|opportunity) (?:\\w+ ){0,4}attacks?|armor class|AC|speed (?:is|by|of|becomes|increases|decreases)|(?:its|their|\\w+ing) speed|teleports?|initiative|reactions|(?:its|a|their) reaction|' +
  'bonus actions?|(?:an|its|legendary|their|additional) actions?|takes? (?:no )?actions?|difficult terrain|critical(?: hit)?|half cover|spell slots?|concentration|(?:it|creature|target) (?:instantly )?dies|casts?|pushed|pulled|knocked|regains?|summons?|' +
  '[+-]\\d+ (?:bonus|penalty))\\b', 'i');
/* a clause that only says when: the clause it opens says what (on a failure nothing else can hold) */
const LEAD = new RegExp('^\\W*(?:(?:and|or|but|then)\\s+)?(?:' + [
  '(?:on|with|after) (?:an? )?(?:failed|failure|successful|success)(?: (?:on )?(?:this |the |that )?(?:save|saving throw|check))?',
  '(?:if|when) (?:it|the (?:target|creature)|a creature) (?:fails|succeeds(?: on)?|misses)(?: (?:the|this|its|that) (?:save|saving throw))?',
  '(?:on a )?(?:hit|failure|success|trigger|response)',
  "at the (?:start|end) of (?:each of )?(?:its|the [\\w' -]+?|each of the [\\w' -]+?|his|her|their) turns?",
  'as an? (?:bonus )?action', 'if (?:it|he|she|they) ha(?:s|ve) at least 1 hit point',
  "(?:isn't|is not|are not|doesn't|aren't|not) (?:\\w+ )*(?:affected|pushed|knocked|" + CONDS + ')[^.,;]*',
  'immediately (?:before|after)[^.,;]*', '[^.,;]*\\bmakes? \\w+ (?:melee |ranged |weapon )*attacks?',
  '(?:only )?half (?:as much |the |this |of the )?(?:\\w+ )?damage[^.,;]*', '(?:it|he|she) takes no damage',
].join('|') + ')\\W*$', 'i');

/* sentences: cut after . ! ? (with a closing quote or bracket) before a capital; "ft. Hit:" and "vs. AC" are no ends */
function sentences(t) {
  const out = [], re = /[.!?]["”’)]*\s+(?=["“(]?[A-Z0-9•])|\n+/g;
  let m, at = 0;
  while ((m = re.exec(t))) {
    const upTo = t.slice(at, m.index + 1);
    if (/\b(?:ft|vs|e\.g|i\.e|etc|lbs?|Mr|Dr|St)\.$/i.test(upTo) && !/^\s*(?:Hit|On|The|If|Each|A|An|It|He|She|They)\b/.test(t.slice(re.lastIndex))) continue;
    out.push({ at, end: m.index + m[0].length }); at = m.index + m[0].length;
  }
  if (at < t.length) out.push({ at, end: t.length });
  return out.map(s => Object.assign(s, { text: t.slice(s.at, s.end).trim() })).filter(s => /[a-z]/i.test(s.text));
}
/* where one clause of a sentence ends and the next begins */
function clauses(s) {
  const cuts = [0], re = /[,;:]\s+|\s(?=(?:and|or|but|then|if|unless|while|until|when|whenever|except|which|plus)\b)/g;
  let m;
  while ((m = re.exec(s))) if (m.index > 0) cuts.push(/\s/.test(m[0].charAt(0)) ? m.index : m.index + 1);
  return cuts.map((c, i) => ({ at: c, end: i + 1 < cuts.length ? cuts[i + 1] : s.replace(/[.!?]\s*$/, '').length })).filter(c => c.end - c.at > 6);
}
/* the facts of a sentence that can be read or not on their own, each with other words to put there: [{ at, end, to, say }] */
function facts(s) {
  const out = [], add = (m, to) => out.push({ at: m.index, end: m.index + m[0].length, to, say: m[0] });
  let m, re;
  // "10 (3d6)", "3d6"
  re = /(\d+)\s*\(\s*(\d+)d(\d+)([^)]*)\)|(\d+)d(\d+)/g;
  while ((m = re.exec(s))) add(m, m[2] ? [`${+m[1] * 3 + 1} (${+m[2] * 3 + 1}d${m[3]}${m[4]})`] : [`${+m[5] * 3 + 1}d${m[6]}`]);
  re = /\bDC\s?(\d+)|(\d+)[- ]?(?:feet|foot|ft\b\.?)|\+(\d+) to hit\b/gi;
  while ((m = re.exec(s))) { const n = +(m[1] || m[2] || m[3]); add(m, m[1] ? [m[0].replace(m[1], n + 5)] : m[2] ? [m[0].replace(m[2], n + 45), m[0].replace(m[2], n > 5 ? 5 : 10)] : [m[0].replace(m[3], n + 3)]); }
  // the level a spell is cast at, where the spell itself was read
  re = /\b([a-z][a-z'’]+(?: [a-z][a-z'’]+)?) \((?:cast )?(?:at |as )?(?:a |an )?(?:level )?(\d)(?:st|nd|rd|th)?(?:[- ]level)?(?: version| spell)?\)/gi;
  while ((m = re.exec(s))) if (/level/i.test(m[0])) { const n = m[0].lastIndexOf('('); out.push({ at: m.index + n, end: m.index + m[0].length, to: [m[0].slice(n).replace(/\d/, d => d > 7 ? d - 1 : +d + 1)], say: m[0], spell: m[1].toLowerCase() }); }
  // how many it takes in, how many attacks
  re = /\b(?:each|every|all|any|up to (?:two|three|four|five|six|\d+)|one or more|two|three|four|five) (?:other |hostile |enemy |friendly |different |of the following )?(?:creatures?|targets?|enem(?:y|ies)|all(?:y|ies)|humanoids?)\b(?= (?:within|in|of|it|he|she|that|it|on|other)\b|,)/gi;
  while ((m = re.exec(s))) { add(m, ['one creature', 'one target']); out[out.length - 1].many = true; }
  re = /\b(two|three|four|five|six)(?= (?:[\w'’-]+ ){0,3}(?:attacks?|strikes?)\b)/gi;
  while ((m = re.exec(s))) add(m, [/^two$/i.test(m[1]) ? 'three' : 'two', 'seven']);
  re = new RegExp('\\b(?:' + CONDS + ')\\b', 'gi');
  while ((m = re.exec(s))) if (!/(?:\bnot|n't)(?: \w+)? $/i.test(s.slice(0, m.index))) add(m, ['', /^blinded$/i.test(m[0]) ? 'stunned' : 'blinded']);
  return out.sort((a, b) => a.at - b.at);
}

/* wordings nobody has to be told of: what every fight on the War Table already does, what the reader takes for granted, and what comes up in no fight. They are
   blanked out (`rest`), so the words left of a sentence are the ones that have to have been read */
const ABIL = '(?:strength|dexterity|constitution|intelligence|wisdom|charisma)', FT = '\\d+[- ]?(?:feet|foot|ft\\.?)';
const IDLE = [
  // saves: once a turn at its end is what a lasting effect does unless the text says otherwise; immunity for a day
  /(?:\band )?(?:\bat the end of (?:each|every) of (?:its|their|his|her) turns?,? )?(?:\bthe |\ban? |\bit |\beach )?\b(?:affected |\w+ed )?(?:target|creature|it|they)?(?: can| may)? ?(?:repeats?|rerolls?) (?:the|this|their|its) (?:save|saving throw)(?: at the end of (?:each|every) of (?:its|their|his|her) turns| at the end of (?:its|their) (?:next )?turns?(?: if it is still \w+)?)?(?:, ending (?:the|this) (?:effect|condition) (?:on itself )?on a success)?/gi,
  /\b(?:the |a |that )?(?:target|creature)?(?:'s saving throw is successful| succeeds on the save| is successful)?[^.]{0,60}?\b(?:is|becomes|are) immune to (?:this|the|that|its|it)\b[^.]*?\b(?:for (?:the next )?24 hours|for (?:the next )?1 day)/gi,
  /\b(?:first|second) failure: the target has the (?:restrained|petrified) condition(?:,? instead of the restrained condition)?/gi,
  /\bmust make the following saving throw\b/gi,
  // ability checks and help, which nobody on the War Table spends an action on
  new RegExp('\\b(?:the target or |if )?(?:a|an|any|another) (?:other )?creature (?:within ' + FT + ' of (?:it|the [\\w-]+|him|her) )?(?:can )?(?:takes?|uses?|use|detach|ends? this [\\w ]+ by using|can end this effect by taking) [^.]{0,30}\\baction to [^.]*', 'gi'),
  new RegExp('\\b(?:doing so )?(?:by succeeding on |by making |with |on |(?:to |can (?:also )?|must )?makes? (?:on )?)?(?:an? )?(?:successful )?DC \\d+ ' + ABIL + ' (?:\\([^)]*\\) )?(?:ability )?check[^.,;]*', 'gi'),
  new RegExp('\\b(?:dis)?advantage on (?:all |any |its |their )?(?:' + ABIL + ' |ability )?(?:\\([^)]*\\) )?(?:ability )?checks?\\b[^.,;]*', 'gi'),
  // spells: the ability and the numbers of a spell that rolls nothing change nothing
  /,?\s*(?:requiring|without (?:requiring|needing)) (?:no|any)\b[^.:]*?components?(?: and)?/gi, /,?\s*(?:and )?using [^,.:(]*(?:as (?:the|its|his|her|their) spellcasting ability)/gi, /\bspell ?casting ability is \w+/gi,
  /\(?\bspell save DC \d+(?:,? (?:and )?\+\d+ to hit with (?:spell attacks?|attack spells))?\)?/gi, /\+\d+ to hit with (?:spell attacks?|attack spells)/gi, /\bcasts? one of the following spells\b/gi, /\bcan (?:innately )?cast the following (?:additional )?spells\b/gi,
  /\b[^.]*\bregains? (?:all |its )?(?:expended )?spell slots when\b[^.]*/gi,
  // the usual words of the traits known by name
  /\badvantage on (?:an? )?attack rolls? against (?:a|any) creature if at least one of [^.]*\ballies is within 5 (?:feet|ft\.?) of the creature[^.]*/gi,
  /\badvantage on saving throws (?:made )?against (?:spells and other magical effects|any effect that turns undead)\b/gi, /\b(?:if|when|whenever) [^.,]{2,40} fails a saving throw, (?:it|he|she|they) can (?:ignore the failure and )?(?:choose to )?succeed instead\b/gi,
  /\b(?:can't|cannot) (?:use|take) this (?:trait|reaction|action) (?:if|while)\b[^.]*\bincapacitated\b[^.]*/gi, /\b(?:unless|if|while|and|provided|until) [^.,]*\b(?:isn't|is not|doesn't have the|has the|is) incapacitated\b(?: condition)?/gi,
  /\b(?:can )?takes? the (?:dash|disengage|hide)(?:,? (?:or )?(?:dash|disengage|hide))* action(?: as a bonus action)?(?: on each of (?:its|his|her|their) turns)?/gi,
  /\b(?:on each of (?:its|his|her|their) turns, )/gi, /\badvantage on attack rolls against any creature (?:it|he|she|they) (?:has|have) surprised\b/gi,
  /\bif (?:it|he|she|they) ha(?:s|ve) at least 1 hit point\b/gi, /\bthe rage lasts\b[^.]*/gi,
  /\b(?:target|creature|it) dies if this (?:effect|attack|damage)? ?reduces its hit point maximum to 0\b/gi, /\bif this (?:damage|effect) reduces (?:its|the target's) hit point maximum to 0\b[^.]*/gi,
  /\b(?:body|corpse|it) becomes a pile of\b/gi,
  // what a legendary flight adds after its attack; the War Table moves creatures itself
  /\bcan then fly up to half (?:its|his|her|their) fly(?:ing)? speed\b/gi,
  // things and places the War Table has none of
  /\b(?:magically )?returns? to (?:the |its |his |her )[^.]*?\bhand\b[^.]*/gi, /[^.]*\bunderwater\b[^.]*/gi, /\bnonmagical ammunition\b[^.]*/gi,
  /\b[^.,]*\b(?:attacks?|damages?|damage to|targets?|is an?|or an?|or) (?:an? |any |large(?: or smaller)? |nonmagical )*objects?\b[^.,]*/gi, /\bdisintegrated without a saving throw\b/gi,
  /\b(?:armor|weapons?) (?:\w+ ){0,6}is destroyed\b[^.]*/gi, /[^.]*\bon the (?:ethereal|astral) plane\b[^.]*/gi, /[^.]*\b(?:inside|within|in) an object\b[^.]*/gi,
  /\b(?:\d+|\d+d\d+) (?:hours?|days?) later\b[^.]*/gi, /\bthe following sunset\b[^.]*/gi, /\brises\b[^.]*\bunder (?:its|the [\w' -]+) control\b[^.]*/gi, /[^.]*\b(?:finish(?:es|ing) a long rest|every 24 hours|the next 24 hours)\b[^.]*/gi,
  // a creature held or swallowed: what the rule of it already is
  /\btotal cover against\b[^.,]*/gi, /\bcan have only one (?:creature|target) \w+(?: by this action)? at a time\b/gi, /\bmoves? with (?:it|him|her|them|the [\w -]+), costing\b[^.]*/gi,
  /\b(?:while swallowed|(?:a|any) swallowed creature|the swallowed (?:creature|target))\b[^.]{0,60}?\b(?:blinded and restrained|restrained)(?: conditions?)?/gi,
  /[^.]*\b(?:swallowed (?:creature|target)|target)\b[^.]*\bcan escape from the corpse\b[^.]*/gi, /\bregurgitates?\b[^.]*/gi, /\b(?:is )?no longer (?:has the )?(?:grappled|restrained)\b(?: condition)?/gi, /\bthe (?:grappled condition|grapple) ends\b/gi,
  /\bcreature grappled by the [\w -]+ \([^)]*swallowed at a time\)/gi, /\b(?:the )?(?:rope|web|ice|net|webbing|vines?|tentacle)s? (?:is|are|can (?:also )?be) (?:destroyed|attacked)\b[^.]*/gi,
  /\bit can't benefit from any bonus to its speed\b/gi,
  // a condition named only as the time something else lasts
  new RegExp("\\b(?:while|until) (?:(?:the (?:target|creature)|it|he|she)(?: is|'s)? |still )*(?:" + CONDS + ')(?= by\\b|,| in this way| this way| target)(?: by [^.,]*| in this way| this way)?', 'gi'),
  // the width of a line where the War Table has squares; tall areas; a reach beside a range
  new RegExp('\\b' + FT + '[- ]?(?:wide|high|tall)\\b', 'gi'), new RegExp('\\breach ' + FT + '(?= or range)', 'gi'),
  // one hand or two, a throw that hurts as much as a stab: one of them is played
  /\bor \d+ ?\([^)]*\) [a-z]+ damage (?:if|when) (?:used|wielded|held) (?:with|in) (?:two|both) hands\b[^.,;]*/gi, /\bdamage in melee,? or \d+ ?\([^)]*\) [a-z]+ damage at range\b/gi,
  // "(included in the attack)": its numbers hold it
  /[^.,;]*\((?:already )?included(?: in)?[^)]*\)/gi,
  // the total before the list of them ("makes three attacks: one with its bite and two with its claws")
  /\bmakes? (?:up to )?\w+ (?:melee |ranged |weapon )*attacks?(?=\s*[:;,]? (?:only )?(?:one|two|three|four|\d) )/gi,
  // the rest of an attack's own line, a list of spells, a held target's save said twice
  /\bmell?ee weapon attack\.?$/gi, /\bdoesn't make an attack roll\b[^.]*/gi, /\bcan cast the following (?:[\w-]+ ){0,3}spells\b/gi, /\bwith no spell components\b/gi, /\bobeys? (?:the |its |his |her )?[^.]*\bcommands\b/gi,
  /\bknows which effect\b[^.]*/gi, /\bcan (?:only )?have (?:only )?one (?:creature|target) (?:\w+ )+at a time\b/gi, /\bto resist spells and other magical effects\b/gi,
  // whose turn it is after
  /\b(?:takes? its turn|acts?) (?:immediately after|on (?:its|the same))[^.,]*/gi,
];
const blank = s => ' '.repeat(s.length);
const rest = s => IDLE.reduce((t, re) => t.replace(re, blank), s.replace(/[’‘]/g, "'"));

/* a note that tells how the words were taken: they were read. The others say what is missing */
const MISSING = /isn't modelled|not modelled|is not (?:used|read|played)|aren't modelled|left out|wasn't|weren't|was not read|not found|nothing the simulator|not understood|isn't checked|has no combat number|couldn't|no list of spells|always deals|the only one|movement only|flavour text/i;
const SETTLED = /has no effect in a fight|already counted in|one-handed damage is used|nothing to model/i;
const fine = n => !MISSING.test(n) || (SETTLED.test(n) && !/flavour text/.test(n));
const taken = said => said.length > 0 && said.every(fine);
/* what "movement only" covers: the move itself, not what comes with it */
const MOVES = /[^.,;]*\b(?:moves?|flies|fly|swims?|jumps?|leaps?|climbs?|teleports?|burrows?)\b(?! (?:it|the target|each|them)\b)[^.;]*?\b(?:speed|feet|ft|space|plane)\b[^.,;]*/gi;
/* traits whose name says the whole rule, however it is worded below it */
const BY_NAME = /^(?:legendary resistance|magic resistance)s?$/;
/* the header's lists: every item of one is read or named */
const HEAD = /^(?:Damage )?(?:Resistances?|Immunit(?:y|ies)|Vulnerabilit(?:y|ies))\b|^Condition Immunities\b|^Saving Throws\b|^Speed\b/i;

function unreadJob(mon) {
  const src = mon && mon._src, list = [], todo = [];
  const job = { list, probes: 0, done: !src, step: () => {} };
  if (!src) return job;
  const run = (edit, block) => {
    job.probes++;
    let m;
    try { m = readAs(block || src.block, JSON.parse(JSON.stringify(src.items || [])), null, edit); } catch (e) { return { sig: 'x' + job.probes, notes: [] }; }
    const notes = m._notes || [];
    delete m._notes;
    return { sig: JSON.stringify(m), notes, acts: m.actions.map(a => a.name.toLowerCase()), made: m.actions };
  };
  const base = run(b => SECS.forEach(([sec, word]) => (b[sec] || []).forEach((e, i) => todo.push({ sec, word, i, text: e.text, name: nameAndUsage(e.raw).name }))));
  const same = r => r.sig === base.sig, lost = r => base.notes.filter(n => r.notes.indexOf(n) < 0);
  const folded = base.notes.some(n => /^Extra save-for-damage on hits is folded/.test(n));
  // a reading with this entry's text cut from `at` to `end` and `to` put there
  const alter = (x, at, end, to) => run(b => {
    const e = b[x.sec][x.i], cut = x.text.slice(at, end).trim();
    e.text = (x.text.slice(0, at) + to + x.text.slice(end)).replace(/ {2,}/g, ' ');
    if (e._bullets) Object.defineProperty(e, '_bullets', { value: e._bullets.map(l => l.indexOf(cut) >= 0 ? l.replace(cut, to) : l), enumerable: false, configurable: true });
  });
  const say = (x, text, parts, notes) => list.push({ sec: x.word, name: x.name, text: text.replace(/<\/?\w[^>]*>/g, '').trim(), parts, note: notes.find(n => MISSING.test(n)) || '' });

  const header = () => {
    const lines = src.block.split('\n'), head = lines.findIndex((l, i) => i > 3 && /^(?:Traits|Actions)\s*$/i.test(l.trim()));
    lines.slice(0, head > 0 ? head : 30).forEach((l, i) => {
      if (!HEAD.test(l.replace(/^[\u0006\u0007]+/, '')) || l.length > 400) return;
      const items = l.replace(/^[^\d]*?(?:Resistances?|Immunit(?:y|ies)|Vulnerabilit(?:y|ies)|Saving Throws|Speed)\b\s*:?/i, blank), re = /[^,;]+/g, miss = [];
      let m;
      while ((m = re.exec(items))) {
        const w = m[0].trim();
        if (w.length < 3 || /\bor\b|^\W*$|^(?:and )?(?:invisible|exhaustion|diseased?|in \w+ form)$/i.test(w)) continue;
        const cut = lines.slice();
        // (a speed is what a creature has when nothing says so: another number there)
        cut[i] = (l.slice(0, m.index) + (/^\W*Speed/i.test(l) && /\d/.test(w) ? m[0].replace(/\d+/, d => +d + 25) : '') + l.slice(m.index + m[0].length)).replace(/([,;])\s*[,;]/, '$1').replace(/[,;]\s*$/, '');
        const r = run(null, cut.join('\n'));
        if (same(r) && !taken(lost(r))) miss.push({ say: w, at: m.index });
      }
      if (miss.length) say({ word: 'Header', name: '' }, l.replace(/[\u0006\u0007]/g, ''), miss.map(p => p.say), []);
    });
  };
  const entry = x => {
    const low = x.name.toLowerCase(), about = base.notes.filter(n => n.toLowerCase().indexOf(low) >= 0), own = base.acts.indexOf(low) >= 0;
    const says = sentences(x.text).filter(s => { s.left = rest(s.text); return RULE.test(s.left); });
    if (!says.length) return;
    // the whole entry made nothing
    if (same(run(b => { b[x.sec].splice(x.i, 1); }))) {
      if (about.some(n => SETTLED.test(n) && !/flavour text/.test(n)) && !about.some(n => /isn't modelled|not modelled|left out/.test(n))) return;
      const moves = about.some(n => /movement only/.test(n)), plain = about.some(n => /flavour text/.test(n));
      const got = says.filter(s => !(moves && !RULE.test(s.left.replace(MOVES, blank))) && !(plain && !new RegExp('\\d|damage|advantage|saving throw|armou?r|\\bAC\\b|ignore|' + CONDS, 'i').test(s.left)));
      if (got.length) say(x, got.map(s => s.text).join(' '), [], about);
      return;
    }
    if (BY_NAME.test(low)) return;
    for (const s of says) {
      const r = alter(x, s.at, s.end, '');
      if (same(r)) { if (!taken(lost(r))) say(x, s.text, [], lost(r)); continue; }
      const parts = [], lead = s.at + x.text.slice(s.at).indexOf(s.text);
      for (const c of clauses(s.text)) {
        const w = s.left.slice(c.at, c.end);
        if (!RULE.test(w) || LEAD.test(w)) continue;
        const q = alter(x, lead + c.at, lead + c.end, '');
        if (same(q)) parts.push({ say: s.text.slice(c.at, c.end), at: c.at, end: c.end, notes: lost(q) });
      }
      for (const f of facts(s.left)) {
        if (parts.some(p => f.at < p.end && f.end > p.at)) continue;
        if (!own && /reach $/.test(s.left.slice(0, f.at))) continue;      // an attack that is only part of a routine takes the routine's reach
        // "each creature in a 15-foot cone": the shape said it already. It matters where the action made of it takes one target
        if (f.many) { const of = base.made.filter(a => a.name.toLowerCase() === low); if (!of.length || of.some(a => a.targets !== 1 || (a.ext && (a.ext.area || a.ext.distinct)))) continue; }
        if (f.spell && !/spellcasting|psionics|pact magic|\bspells\b/.test(low)) continue;      // ("uses Spellcasting to cast Shatter (level 3 version)": the list says the level)
        if (f.spell && !base.acts.some(n => f.spell === n || f.spell.slice(f.spell.indexOf(' ') + 1) === n)) continue;
        if (folded && /^DC/i.test(f.say) && /\bHit:/.test(s.text)) continue;      // (said once for all: its save is in the hit's average)
        const rs = f.to.map(t => alter(x, lead + f.at, lead + f.end, t));
        if (rs.every(same)) parts.push({ say: f.say, at: f.at, end: f.end, notes: [].concat(...rs.map(lost)) });
      }
      const miss = parts.filter(p => !taken(p.notes)).sort((a, b) => a.at - b.at);
      if (miss.length) say(x, s.text, miss.map(p => p.say.replace(/^[\s,;:]+|[\s,;:]+$/g, '')), [].concat(...miss.map(p => p.notes)));
    }
  };
  todo.unshift(null);
  job.step = () => { if (todo.length) { const x = todo.shift(); if (x) entry(x); else header(); } job.done = !todo.length; };
  return job;
}
function unread(mon) {
  const job = unreadJob(mon);
  while (!job.done) job.step();
  return job.list;
}
Object.assign(root.StatblockParser, { unread, unreadJob });
})(typeof window !== 'undefined' ? window : globalThis);
