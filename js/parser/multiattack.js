/* STATBLOCK PARSER (see js/statblock-parser.js): Multiattack: which attacks, how many of each.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { avgDice, round1, num, pre } = KIT;

/* ---------- Multiattack: which attacks, how many of each ---------- */
function readMultiattack(entry, attacks, notes, others, spells, textOf, cantrips) {
  // "uses Engram Siphon twice": counts written after the name read as "two Engram Siphon" (docs/custom-mechanics.md D4)
  attacks = attacks.filter(a => !/^multiattack\b/i.test(a.name));      // a routine already read (a variant's second Multiattack) is not an attack
  const TIMES = { once: 'one', twice: 'two', thrice: 'three', 'three times': 'three', 'four times': 'four' };
  // "If he is in his Last Stand, he takes three attacks with … and then one Stunning Kick": another routine for another time, not more swings of this one
  // (docs/ai-v2.md "Accuracy check on fanmade imports"); nor is "It can't use its bite and tail against the same target"
  const only = [];
  const NOT_SAME = /\b(?:can(?:'|’)?t|cannot|can not|may not)\b[^.]*\bsame (?:target|creature)\b|\bmust\b[^.]*\bdifferent (?:targets?|creatures?)\b/i;
  const t = entry.text.replace(/\.$/, '').split(/\.\s+/).filter((x, i) => {
    if (i && /^(?:If|When|While|Once|After) [^,]{4,80}, (?:(?:it|he|she|they|the [\w'’ -]+?|[A-Z][\w'’-]+) )(?:can |may )?(?:only )?(?:instead )?(?:(?:makes?|takes?) (?:one|two|three|four|five|six|an?|\d) (?:[\w'’-]+ ){0,4}?attacks?\b|takes? (?:an? )?(?:extra|additional) \d)/i.test(x)) { only.push(x); return false; }
    return !(i && NOT_SAME.test(x)) && !/in place of|instead of|can replace|\b(?:can|may) (?:substitute|trade|exchange|swap)\b|can use its [\w ]+ (?:in place|instead)/i.test(x);
  }).join('. ')
    .replace(/\+\d (?=[A-Za-z])/g, '')                    // "with her +3 longsword"
    .replace(/\b(?:melee or ranged|ranged or melee)(?= (?:weapon )?attacks\b)/gi, 'weapon')      // "makes two melee or ranged attacks"
    .replace(/\b((?:[A-Z][\w'’-]*\s+)*[A-Z][\w'’-]*)\s+(once|twice|thrice|three times|four times)\b/g, (m, nm, k) => TIMES[k.toLowerCase()] + ' ' + nm);
  const swaps = /in place of|instead of|can replace/i.test(entry.text);
  const byName = attacks.filter(a => a.type === 'atk' && !a.useSaves);
  const named = attacks.filter(a => a.type === 'atk');       // a routine can name a save-for-damage action too ("uses Engram Siphon twice")
  const find = phrase => {
    const p = phrase.toLowerCase().replace(/\battacks?\b|\bwith\b|\bits\b|\bthe\b|\bmelee\b|\branged\b|\busing\b|\bweapon\b/g, ' ').replace(/\s+/g, ' ').trim();
    let best = null;
    for (const a of named) {
      const n = a.name.toLowerCase().replace(/^\+\d /, '');
      const sing = n.replace(/s$/, '');
      if (p.includes(n) || p.includes(sing) || (sing.length > 3 && p.split(' ').some(w => w.replace(/s$/, '') === sing))) { if (!best || n.length > best.name.length) best = a; }
    }
    // "two with its tail" for Tail and Crushing Claws, "its taloned kick" for Talon Kick: the only attack whose name starts or ends that way
    if (!best && p.length > 2) {
      const last = p.split(' ').pop().replace(/s$/, ''), near = byName.filter(a => { const n = a.name.toLowerCase(); return n.indexOf(p + ' ') === 0 || (last.length > 3 && n.replace(/s$/, '').split(' ').pop() === last); });
      if (near.length === 1) best = near[0];
    }
    return best;
  };
  // options: "…or…" between whole routines; take the first as the main one
  // "One of them can be a burst": the routine again with one swing swapped for that attack (added to the alternatives below)
  const swapM = t.match(/(?:\.\s*|^)(?:one|a single one) of (?:them|these|the attacks) (?:can|may) be (?:an? |the )?([A-Za-z' -]+?)\s*(?:attack)?\s*$/i);
  const tt = swapM ? t.slice(0, swapM.index) : t;
  const routines = tt.split(/\.\s+Or\b|\.\s+Alternatively\b,?|;\s*or\b|,? or (?=(?:it |the \w+ )?(?:makes|uses))|,? or (?=(?:it|he|she|they|the \w+) (?:can|may) (?:instead )?(?:make|use)\b)|\bOr the \w+ makes\b|\s+or\s+(?=(?:one|two|three|four|five|six|\d+)\s)/i);
  // "two attacks: one with its bite or tail and one with its claws": the same routine with the other attack in that place
  for (let i = 0; i < routines.length && routines.length < 5; i++) {
    const w = routines[i].match(/\b((?:one|two|three) with )((?:its|his|her|their) )?([\w'’-]+(?: [\w'’-]+)?) or (?:with )?(?:its |his |her |their )?([\w'’-]+(?: [\w'’-]+)?)(?=,? and |\.|,|$)/i);
    if (w && find(w[3]) && find(w[4]) && find(w[3]) !== find(w[4])) { routines.splice(i + 1, 0, routines[i].replace(w[0], w[1] + (w[2] || '') + w[4])); routines[i] = routines[i].replace(w[0], w[1] + (w[2] || '') + w[3]); }
  }
  const parseRoutine = rt => {
    let combo = [];
    const total = rt.match(/(?:makes?|takes?)\s+(?:up to\s+|a total of\s+)?(\w+)\s+(?:melee |ranged |weapon )*attacks?/i);
    // "makes three attacks, only one of which can be with its bite": that one and the best of the rest, or none of it when the rest hits harder
    const lim = total && rt.match(/\bonly (one|two) of which (?:can|may) be (?:made )?(?:with )?(?:an? |its |his |her |their |the )?([A-Za-z' -]+?)(?:\s+attacks?)?\s*(?:[.,]|$)/i);
    if (lim) {
      const x = find(lim[2]), n = num(total[1]) || 0, k = Math.min(n, num(lim[1]) || 1);
      const rest = byName.filter(a => a !== x && (!a.freq || a.freq === 'at will')).sort((p, q) => (q._melee ? 1 : 0) - (p._melee ? 1 : 0) || q._avg - p._avg)[0];
      // (a bite only a held or helpless creature takes: the others are the routine, the bite an option beside it)
      if (x && x.ext.targetIf && rest && !rest.ext.targetIf && n > k) { const r = [{ a: rest, n }], o = [{ a: x, n: k }, { a: rest, n: n - k }]; o.ranged = false; r.others = [o]; return r; }
      if (x && rest && n > k) return x._avg > rest._avg || x.ext.onHit || x.ext.grapple || x.riderEffect ? [{ a: x, n: k }, { a: rest, n: n - k }] : [{ a: rest, n }];
    }
    // "makes one bite, tail, and claw attack": one of each
    rt = rt.replace(/\b(?:one|an?) ([a-z' -]+), ([a-z' -]+?),? and ([a-z' -]+?) attacks?\b/i, (x, p, q, r) => (find(p) && find(q) && find(r) && !/\b(?:one|two|three|four|attacks?|with)\b/i.test([p, q, r].join(' ')) ? `one ${p} attack, one ${q} attack, and one ${r} attack` : x));
    // "one with its bite and two with its claws" / "two Rend attacks" / "two attacks with its longsword"
    const re = /\b(one|two|three|four|five|six|\d+)\s+(?:of\s+)?([A-Za-z' -]+?)(?=,|\band\b|\bor\b|$|\.|:|;)/gi;
    let m, missed = false;
    const body = rt.replace(/^.*?:/, m0 => (/makes/i.test(m0) ? ' ' : m0));
    while ((m = re.exec(body))) {
      const n = num(m[1]), a = find(m[2]);
      if (a && n > 0) combo.push({ a, n });
      else if (n > 0 && /^[A-Z]/.test(m[2].trim())) missed = true;      // it names something that is not an attack here (Replay)
    }
    // "one with its hammer, one with its scimitar and one with either"
    if (combo.length > 1 && /\bone with either\b/i.test(rt)) combo.slice().sort((p, q) => q.a._avg - p.a._avg)[0].n++;
    // a save-for-damage action mixed with attack rolls has no one routine: the attacks, as before
    if (combo.some(c => c.a.useSaves) && combo.some(c => !c.a.useSaves)) combo = combo.filter(c => !c.a.useSaves);
    if (missed) combo.missed = true;
    // "makes two attacks, using Blowpipe or Molten Gather in any combination": each named option, n times (the best is picked below)
    const usingM = !combo.length && total && rt.match(/(?:\busing|\bin any (?:combination|order) of)\s+(?:its\s+)?(.+?)(?:\s+in any (?:combination|order)|\.|$)/i);
    let choice = false;
    // "makes three attacks with his battleaxe or his shortbow": each of them, that many times
    const orM = total && num(total[1]) > 1 && rt.match(/\battacks? (?:with|using) (?:either )?((?:(?:its|his|her|their|an?|the) )?[\w'’ -]+?(?:, [\w'’ -]+?)*,? or (?:with )?[\w'’ -]+?)(?: in any combination)?(?=[.,;]|$)/i);
    const orP = orM && !/\b(?:one|two|three|four|and)\b/i.test(orM[1]) ? orM[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map(x => find(x.replace(/^\s*(?:with\s+)?(?:its|his|her|their|an?|the)\s+/i, '').trim())).filter((a, i, arr) => a && arr.indexOf(a) === i) : [];
    if (orP.length > 1) { combo = orP.map(a => ({ a, n: num(total[1]) })); choice = true; }
    if (usingM) {
      const picks = usingM[1].split(/,|\bor\b|\band\b/).map(x => find(x.replace(/^\s*(?:its|a|an|the)\s+/i, '').trim())).filter((a, i, arr) => a && arr.indexOf(a) === i);
      if (picks.length) { picks.forEach(a => combo.push({ a, n: num(total[1]) })); choice = picks.length > 1; }
    }
    if (!combo.length && total) {
      // "makes two melee attacks" / "makes two attacks" with nothing named: its best melee weapon
      const n = num(total[1]);
      const ranged = /ranged attacks?/i.test(rt) && !/melee/i.test(rt);
      // (not one with a recharge or limited uses, while it has one at will)
      // (nor one that needs its target prone, held or helpless: ext.targetIf)
      const will = byName.some(a => !a.freq || a.freq === 'at will') ? byName.filter(a => !a.freq || a.freq === 'at will') : byName;
      const free = will.some(a => !a.ext.targetIf) ? will.filter(a => !a.ext.targetIf) : will;
      const pick = free.filter(a => ranged ? a._ranged : a._melee).sort((p, q) => q._avg - p._avg)[0] || free[0];
      if (pick && n > 0) combo.push({ a: pick, n });
      // "makes two attacks", "three weapon attacks": as many shots too, with its best ranged attack
      if (combo.length && pick._melee && !/\bmelee\b/i.test(rt)) {
        const shot = free.filter(a => a !== pick && (a._ranged || 0) > 10).sort((p, q) => (p._melee ? 1 : 0) - (q._melee ? 1 : 0) || q._avg - p._avg)[0];
        if (shot) { const r = [{ a: shot, n }]; r.ranged = true; r.twin = true; combo.others = [r]; }
      }
    }
    // "using Mace or Radiant Flame in any combination": the best of those, n times
    if (combo.length > 1 && (choice || /any combination|in any order/i.test(rt))) {
      const n = num(total ? total[1] : combo.length) || combo.length;
      const best = combo.slice().sort((p, q) => q.a._avg - p.a._avg)[0];
      const out = [{ a: best.a, n }];
      // the others as War Table alternatives: n ranged shots when the best is melee, and so on
      out.others = combo.filter(c => c.a !== best.a && (c.a._melee !== best.a._melee || c.a.ext.onHit || (c.a._melee && (c.a.ext.range || 5) > (best.a.ext.range || 5)))).map(c => { const r = [{ a: c.a, n }]; r.ranged = !c.a._melee; return r; });
      // (none of them shoots, but one can be thrown: that routine thrown)
      const toss = !(best.a._ranged > 10) && !out.others.some(r => r.ranged) && combo.find(c => c.a !== best.a && c.a._ranged > 10);
      if (toss) { const r = [{ a: toss.a, n }]; r.ranged = true; out.others.push(r); }
      return out;
    }
    return combo;
  };
  // "makes as many Bite attacks as it has heads" (the hydra): its starting number of heads
  const heads = t.match(/as many ([A-Za-z' -]+?) attacks as it has heads/i);
  if (heads && entry._heads) routines[0] = `makes ${entry._heads} ${heads[1]} attacks`;
  const main = parseRoutine(routines[0]);
  // an alternative that names something it can't do here (Replay) is not one
  // "…or it makes three Slam attacks if it used Hasten this turn": that routine only after that action (trait word `used`, ext.req;
  // docs/ai-v2.md "Monsters that do weirder things", 1)
  const alts = routines.slice(1).map(rt => {
    const c = parseRoutine(rt); c.said = rt;c.ranged = /ranged|throw|shoot|range/i.test(rt) && !/melee/i.test(rt);
    const used = rt.match(/\bif (?:it|the [\w'’-]+) used (?:its )?([A-Z][A-Za-z'’ -]*?) this turn\b/);
    if (used) c.req = [{ used: used[1].trim() }];
    return c;
  }).filter(c => c.length && !c.missed);
  // fewer swings found than it says it makes (one names something that is no attack here): said, not hidden
  const says = routines[0].match(/\bmakes?\s+(?:up to\s+|a total of\s+)?(two|three|four|five|six|seven|eight|\d)\s+(?:[a-z]+\s+){0,2}attacks?\s*[:,]/i), got = main.reduce((s, c) => s + c.n, 0);
  if (says && got && got < num(says[1])) notes.push(`Multiattack: only ${got} of its ${says[1]} attacks could be matched to an attack; the rest isn't modelled.`);
  main.ranged = /ranged attacks?/i.test(routines[0]) && !/melee/i.test(routines[0]);
  if (main.others) alts.push(...main.others.filter(o => !o.twin || !alts.some(c => c.ranged || c.some(x => x.a === o[0].a))));
  only.forEach(x => notes.push(`Multiattack: "${x.replace(/\.$/, '')}" isn't modelled${/\battacks?\b[^,]*$/i.test(x) ? '; it always makes its first routine' : ''}.`));
  // "It can't make both attacks against the same target": every swing at a different creature (ext.distinct), when the rule covers every swing it has
  const same = entry.text.split(/\.\s+/).find(x => NOT_SAME.test(x));
  if (same && main.length) {
    const of = main.filter(c => new RegExp('\\b' + c.a.name.toLowerCase().replace(/[^a-z ]/g, '.').replace(/s$/, ''), 'i').test(same)), all = main.length > 1 ? of.length === main.length && main.every(c => c.n === 1) : false;
    if (all || !of.length) [main].concat(alts).forEach(c => { c.distinct = true; });
    notes.push(all || !of.length ? 'Multiattack: each of its attacks at a different creature (War Table).' : `Multiattack: "${same.replace(/\.$/, '')}" isn't modelled.`);
  }
  // "makes one skeletal hand attack for each arm it has": how many that is, the statblock says elsewhere or nowhere
  const per = entry.text.match(/\b([\w' -]+? attacks?) for (?:each|every) ([\w' -]+?)(?: (?:it|he|she|they) (?:has|have))?(?=[.,;]|$)/i);
  if (per && main.length && !entry._heads) notes.push(`Multiattack: "for each ${per[2]}" isn't modelled; that attack is made once.`);
  if (swapM && main.length) {
    const sw = find(swapM[1]), lead = main.slice().sort((p, q) => q.n - p.n)[0];
    if (sw && lead.a !== sw) {
      const alt = main.map(c => c === lead ? { a: c.a, n: c.n - 1 } : c).filter(c => c.n > 0).concat([{ a: sw, n: 1 }]);
      alt.ranged = main.ranged; alt.seq = true;        // unlike swings: each keeps its own damage (ext.seq)
      alts.push(alt);
    } else notes.push(`Multiattack: "one of them can be ${swapM[1]}" wasn't matched to an attack; not modelled.`);
  }
  // "It may substitute two claw attacks for a tail attack": the routine again with those swings traded (each keeps its own damage: ext.seq)
  const sb = entry.text.match(/\b(?:can|may) (?:substitute|trade|exchange|swap) (one|two|three|four|an?|its|the|\d)\s+([A-Za-z' -]*?)\s*attacks? (?:for|with) (one|two|three|four|an?|its|\d)\s+([A-Za-z' -]+?)(?:\s*attacks?\b|[.,]|$)/i);
  if (sb && main.length) {
    const x = find(sb[2]), y = find(sb[4]), k = num(sb[1]) || 1, n = num(sb[3]) || 1, mc = main.find(c => c.a === x);
    if (mc && y && y !== x && mc.n >= k) {
      const alt = main.map(c => c === mc ? { a: c.a, n: c.n - k } : c).filter(c => c.n > 0).concat([{ a: y, n }]);
      alt.ranged = main.ranged; alt.seq = true;
      alts.push(alt);
    } else notes.push(`Multiattack: "${sb[0]}" wasn't matched to its attacks; not modelled.`);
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
  // (not one that needs a creature it holds: nobody is held before the fight)
  // a step of the routine that acts on what it holds ("…makes two Tentacle attacks, uses Reel, and makes two Bite attacks": ext.reel) is played at
  // its place in the routine, after the swings named before it (steps: [{ act, at }]; docs/ai-v2.md "The last of the SRD", 4)
  // every other action the routine "uses" ("…and uses Unsettling Visage if available", "…uses Fling, Lightning Strike, or Swallow", "…uses two Antennae")
  // is a step of it, played each turn it is ready (docs/ai-v2.md "The last of the SRD", 5): one of the named actions, the AI's pick, `n` times. Only an
  // effect that leaves every creature it touched immune either way (2014 Frightful Presence: "If a creature's saving throw is successful or the effect
  // ends for it, the creature is immune … for the next 24 hours") is used once, before the fight. "or uses X" is a routine of its own, not a step.
  const steps = [];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pool = others.concat((spells || []).filter(s => others.indexOf(s) < 0));
  // the actions a list of names means ("Roar", "Spellcasting", "Spellcasting to cast Mind Spike", "Charm"), as action names; pre: an item alone that
  // leaves every creature it touched immune either way goes before the fight (only for "uses", not for a swap)
  function resolveUses(items, from, preOk) {
    const acts = [];
    for (const it of items) {
      // an entry whose options share its uses ("uses Roar": First, Second, Third Roar; ext.resource)
      const kin = from.filter(x => x.ext && x.ext.resource && x.ext.resource.toLowerCase() === it.toLowerCase() && !from.some(y => y.name.toLowerCase() === it.toLowerCase()));
      if (kin.length) { kin.forEach(x => { if (acts.indexOf(x.name) < 0) acts.push(x.name); }); continue; }
      // "uses Pummel or Spellcasting": any spell it casts as an action
      if (/^Spellcasting$/i.test(it)) { (spells || []).filter(s => s.actionSlot === 0 && s.type !== 'buff' && s.type !== 'heal').forEach(s => { if (acts.indexOf(s.name) < 0) acts.push(s.name); }); continue; }
      const sp = it.match(/^Spellcasting\s+to\s+cast\s+(.+)$/i);
      // "uses Charm": the action named after the spell it casts, "Dominate Person (Charm)"
      const o = sp ? (spells || []).find(s => s.name.toLowerCase().indexOf(sp[1].toLowerCase().replace(/\s*\(.*$/, '')) === 0)
                   : from.find(x => new RegExp('^' + esc(x.name) + '\\b', 'i').test(it)) || from.find(x => new RegExp('\\(' + esc(it) + '\\)$', 'i').test(x.name)) ||
                     from.find(x => x.name.replace(/[^a-z]/gi, '').toLowerCase() === it.replace(/[^a-z]/gi, '').toLowerCase());      // ("uses its portal wake": Portalwake)
      if (!o || main.some(c => c.a === o)) continue;           // a save action the routine counts as swings ("uses two Engram Siphon")
      const tx = textOf ? textOf(o.name) : '';
      if (preOk && items.length === 1 && /\bimmune\b[^.]*\b24 hours\b/i.test(tx) && !/\bSuccess\s*:[^.]*\bimmune\b/i.test(tx) && !(o.ext && o.ext.targetIf) && !/^\s*(?:One|A|The \w+ (?:chooses|targets) (?:one|a)) (?:creature|target)\b/i.test(tx)) { pre.push(o); continue; }
      if (acts.indexOf(o.name) < 0) acts.push(o.name);
    }
    return acts;
  }
  const usesRe = /\b(or\s+)?(?:(?:can|may)\s+)?uses?\s+(?:(?:its|his|her|their)\s+)?(?:either\s+)?([^.]+)/gi;
  let um;
  while ((um = usesRe.exec(t))) {
    if (um[1]) continue;                     // "…or uses Holy Burst twice": the other routine
    let list = um[2].split(/,?\s+and\s+(?:it\s+)?(?:then\s+)?makes?\b|,\s+then\s+(?:it\s+)?makes?\b|,?\s+and\s+(?:it\s+)?can\b|\s+if available\b/i)[0].trim();
    let n = 1;
    const cnt = list.match(/^(one|two|three|four)\s+/i);
    if (cnt) { n = num(cnt[1]) || 1; list = list.slice(cnt[0].length); }
    const items = list.split(/,\s*(?:or\s+)?|\s+or\s+/).map(x => x.trim().replace(/^(?:its|his|her|their) (?=\S)/i, '')).filter(Boolean);
    const acts = resolveUses(items, pool, true);
    if (!acts.length) acts.push(...resolveUses(items, byName, false));      // ("can use its Constrict. It then makes three attacks": an attack roll used as a step)
    if (!acts.length) continue;
    const before = t.slice(0, um.index);
    let at = main.reduce((s, c) => s + (new RegExp('\\b' + esc(c.a.name), 'i').test(before) ? c.n : 0), 0);
    // ("makes two melee attacks … It then uses its Life Drain": the swings before it are not named)
    if (!at && /\bmakes? \w+ (?:\w+ )?attacks?\b/i.test(before)) at = main.reduce((s, c) => s + c.n, 0);
    steps.push(acts.length === 1 && n === 1 ? { act: acts[0], at } : { act: acts[0], acts, n, at });
  }
  // "makes two melee attacks and casts a cantrip", "or uses deepest fears and casts a cantrip": a step at the end, one of its cantrips, the AI's pick
  const cast = t.match(/\bcasts? (?:a|one|any) (cantrip|(?:at[- ]will )?spell)\b/i);
  if (cast && main.length) {
    const book = (cantrips || []).filter(s => s.type === 'atk' || s.type === 'debuff'), can = /cantrip/i.test(cast[1]) ? book : [];
    // "makes two attacks …, or makes an attack and casts a cantrip": part of that other routine, not of the first
    const other = routines[0].indexOf(cast[0]) < 0 && routines.slice(1).some(r => r.indexOf(cast[0]) >= 0), alt = other && alts.find(c => String(c.said || '').indexOf(cast[0]) >= 0);
    if (other && !(alt && can.length)) notes.push(`Multiattack: its other routine, which ${cast[0].replace(/^cast\b/i, 'casts')}, isn't modelled.`);
    else if (alt) alt.steps = [{ act: can[0].name, acts: can.map(s => s.name), n: 1, at: alt.reduce((s, c) => s + c.n, 0) }];
    else if (can.length) steps.push({ act: can[0].name, acts: can.map(s => s.name), n: 1, at: main.reduce((s, c) => s + c.n, 0) });
    else notes.push(`Multiattack: that it also ${cast[0].replace(/^cast\b/i, 'casts')} isn't modelled.`);
  }
  // a swap the one-attack reading above could not place ("…replace one attack with a use of Roar", "…with a use of Spellcasting", "…replace two attacks
  // with a use of Sleep Breath", "…replace any attack with…", "…a use of (A) Spellcasting to cast Guiding Bolt (level 2 version) or (B) Weakening
  // Breath", "…replace one attack with a Bite attack"; docs/ai-v2.md "The last of the SRD", 6): the routine again with those swings taken out and a
  // step at its end that uses one of the named actions, the AI's pick among the ready ones (ext.steps on that alternative)
  // "She can replace any of them with Pistol Whip" (docs/ai-v2.md "Violana Minuzzi"): every swing may be that attack instead, the AI's pick swing by swing
  // (ext.swingAlt on the routine; swingFor, actions.js)
  let swingAlt = null;
  if (swaps && !swapped && main.length) {
    const ra = entry.text.match(/\b(?:can|may) replace (?:any (?:number )?of (?:them|these|those|the attacks|its attacks)|any number of (?:them|these|those|its attacks|the attacks)|each of them)\s+with (?:a |an |one |its )?([A-Z][\w'’ -]*?)(?: attacks?)?\s*(?:[,.]|$)/);
    const y = ra && byName.find(x => x.name.toLowerCase() === ra[1].trim().toLowerCase());
    if (y && !main.some(c => c.a === y)) { swingAlt = [y.name]; swapped = true; }
  }
  if (swaps && !swapped && main.length) {
    const rg = entry.text.match(/\b(?:can|may) replace (one|two|three|any|the)\s+([A-Za-z' -]*?)\s*attacks? with (.+?)\s*(?:\.\s|\.$|$)/i);
    if (rg) {
      const k = /^(?:two|three)$/i.test(rg[1]) ? num(rg[1]) : 1;
      const list = rg[3].replace(/^(?:a use of |one use of |its |an? )/i, '').replace(/\(([A-Z])\)\s*/g, '').replace(/\s*\(level \d+ version\)/gi, '').replace(/\s+if available$/i, '').replace(/\s+attack$/i, '');
      const acts = resolveUses(list.split(/,\s*(?:or\s+)?|\s+or\s+/).map(x => x.replace(/^(?:a use of |an? )/i, '').trim()).filter(Boolean), attacks.concat(pool.filter(x => attacks.indexOf(x) < 0)), false);
      const fa = rg[2] && rg[2].trim() ? find(rg[2]) : null, total = main.reduce((s, c) => s + c.n, 0);
      if (acts.length && total > k) {
        let left = k;
        const from = (fa && main.find(c => c.a === fa)) || main.slice().sort((p, q) => q.n - p.n)[0];
        const alt = main.map(c => { if (c !== from || !left) return c; const d = Math.min(left, c.n); left -= d; return { a: c.a, n: c.n - d }; }).filter(c => c.n > 0);
        alt.ranged = main.ranged;
        alt.steps = [acts.length === 1 ? { act: acts[0], at: total - k } : { act: acts[0], acts, n: 1, at: total - k }];
        alts.push(alt);
        swapped = true;
      } else if (!acts.length && !/Spellcasting/i.test(list)) {
        // "It can replace one attack with a Bite attack" on a werecreature's humanoid form: that form has no such action (it is another form's statblock)
        const has = list.split(/,\s*(?:or\s+)?|\s+or\s+/).some(x => textOf && textOf(x.trim()));
        notes.push(has ? `Multiattack's swap for ${list} isn't modelled: nothing was made of that action.` :`Multiattack's swap for ${list} names an action this statblock does not have (another form's); nothing to model.`);
        swapped = true;
      }
    }
  }
  if (!main.length) { notes.push('Multiattack: couldn\'t tell which attacks it makes; kept the individual attacks instead.'); return null; }
  return { main, alts, pre, steps, replace: swaps && !swapped, swingAlt };
}
/* combo: [{ a, n }]; an entry with `act` is the one swing the routine swaps for another action ("It can replace one attack with a use of Life Drain": a = that action,
   `from` the attack it replaces): it counts in the swings and the average, not in reach, riders or damage types, and the swing is played by that action when it is usable (ext.seq act) */
const HIT_FX = ['targetIf', 'riderSave', 'also', 'by5', 'andCond', 'confuse', 'noHeal', 'prone', 'charm', 'thenOn', 'thenRepeat', 'endsOnDamage', 'exhaust', 'burst', 'dc', 'onHit', 'condDmg', 'riderDot', 'slowed', 'speedMult', 'speedBonus', 'slay'];
/* a copy of what an attack does on a hit besides its damage and its grab (the engine's swingAct clears the same list: actions.js SWING_FX) */
const hitFx = a => { const o = {}; for (const k of HIT_FX) if (a.ext && a.ext[k] !== undefined) o[k] = JSON.parse(JSON.stringify(a.ext[k])); return o; };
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
  if (comboAll.distinct) a.ext.distinct = true;
  const melee = !forceRanged && combo.every(c => c.a._melee);
  a.ext.range = melee ? Math.min(...combo.map(c => c.a.ext.range)) : Math.min(...combo.map(c => c.a._ranged || c.a.ext.range));
  if (combo.length && combo.every(c => c.a.ext && c.a.ext.magicWeapon)) a.ext.magicWeapon = true;
  if (combo.every(c => c.a._either)) a.ext.anyRange = true;
  // a routine thrown or shot: the shortest long range of its parts, when every one has one (docs/ai-v2.md "Long range and the next turn's attack")
  if (!melee && combo.length && combo.every(c => c.a.ext && c.a.ext.longRange > 0)) a.ext.longRange = Math.min(...combo.map(c => c.a.ext.longRange));
  if (melee && !a.ext.anyRange && a.ext.range > 10) a.ext.melee = true;
  // riders and grapples from the attack that makes up most of the routine
  const lead = combo.slice().sort((p, q) => q.n - p.n)[0].a;
  if (lead.riderEffect) a.riderEffect = JSON.parse(JSON.stringify(lead.riderEffect));
  // everything the attack does on a hit besides its damage comes along: the rider's further conditions, its worse one by 5, what makes "Is attacked with
  // Advantage" the real Prone or "Incapacitated" the real Charmed, a burst round the target (docs/ai-v2.md "Fanmade statblocks, round 2")
  Object.assign(a.ext, hitFx(lead));
  if (lead.ext.magicEffect) a.ext.magicEffect = true;
  // attacks that do different things on a hit: each swing does its own (ext.swingFx, one entry per part in swing order; the action keeps the lead one's for the
  // export and for whatever reads a routine as one attack)
  const sig = c => JSON.stringify([c.a.riderEffect || null, hitFx(c.a), c.a.ext.grapple || null]);
  if (combo.length > 1 && !a.useSaves && combo.some(c => sig(c) !== sig(combo[0])))
    a.ext.swingFx = combo.map(c => Object.assign({ n: c.n, name: c.a.name }, c.a.riderEffect ? { riderEffect: JSON.parse(JSON.stringify(c.a.riderEffect)) } : {},
      { ext: Object.assign(hitFx(c.a), c.a.ext.grapple ? { grapple: Object.assign({}, c.a.ext.grapple) } : {}) }));
  // the routine is that one weapon over and over: its trait words (a repeat-hit rider, G; a rider naming the weapon, Sweet Spot) see the weapon's name
  // (every one-weapon routine since Violana: before, only one with a repeat-hit rider did, so "once per turn when it hits with its Bite" missed the
  // routine's bites); its preconditions (ext.req) come along
  if (combo.length === 1 && !acts.length) a.ext.weapon = lead.name;
  else if (combo.length) a._swings = combo.map(c => ({ n: c.n, name: c.a.name }));      // (ext.swings, when a trait names one of them: parseOne)
  // a bolt chosen per swing and a crit range of the weapon's own (ext.pick, ext.critOn; docs/ai-v2.md "Violana Minuzzi")
  if (combo.length === 1 && !acts.length) {
    if (lead.ext.pick) a.ext.pick = JSON.parse(JSON.stringify(lead.ext.pick));
    if (lead.ext.critOn) a.ext.critOn = lead.ext.critOn;
  }
  // held attacks (Held Shot): the weapon's swings this routine may hold, with what a held swing is (its own numbers, its bolt choice).
  // ext.heldShot, not ext.hold: that word is a lasting spell's rounds (expireZones, concUntil)
  const hc = combo.find(c => c.a._hold && !c.act);
  if (hc) {
    const H = hc.a._hold, w = hc.a, S = Object.assign({}, H, { max: Math.min(H.max || hc.n, hc.n), dpr: w.dpr, toHit: w.toHit, range: w._ranged || w.ext.range || 5 });
    delete S.via;
    if (w.ext.longRange) S.longRange = w.ext.longRange;
    if (w.ext.damageType) S.damageType = w.ext.damageType;
    if (w.ext.onHit) S.onHit = JSON.parse(JSON.stringify(w.ext.onHit));
    if (w.ext.pick) S.pick = JSON.parse(JSON.stringify(w.ext.pick));
    if (w.ext.critOn) S.critOn = w.ext.critOn;
    a.ext.heldShot = S;
  }
  const reqs = [].concat(...combo.map(c => (c.a.ext && c.a.ext.req) || []), comboAll.req || []);      // + the routine's own ("if it used Hasten this turn")
  if (reqs.length) a.ext.req = JSON.parse(JSON.stringify(reqs));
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

Object.assign(KIT, { readMultiattack, comboAction });
})(typeof window !== 'undefined' ? window : globalThis);
