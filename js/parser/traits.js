/* STATBLOCK PARSER (see js/statblock-parser.js): spellcasting and traits.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { ABIL_NAMES, CONDITION_WORDS, avgDice, round1, cap, num, cleanDice, nameAndUsage, damageParts, setDamageType, saveInfo, magicText, readSaveEffect, burnIn, burnNote, HALF_RE } = KIT;

/* ---------- spellcasting ---------- */
function parseSpellcasting(entry, h, notes, slotKind) {
  const t = entry.text;
  const dcm = t.match(/spell save DC\s*(\d+)/i);
  const hitm = t.match(/([+-]\d+)\s*to hit with spell attacks/i);
  const abm = t.match(/(?:spellcasting ability is|using|uses)\s*(Intelligence|Wisdom|Charisma)/i) || t.match(/spellcasting ability is\s*(Strength|Dexterity|Constitution)/i);
  const lvm = t.match(/(\d+)(?:st|nd|rd|th)[- ]level spellcaster/i);
  const ab = abm ? ABIL_NAMES[abm[1].toLowerCase()] : 'int';
  const mod = h.mod(ab);
  const dc = dcm ? +dcm[1] : 8 + h.pb + mod;
  const atk = hitm ? +hitm[1] : dcm ? dc - 8 : h.pb + mod;      // (a stated save DC and no attack bonus: 8 less, the same sum)
  const lvl = lvm ? +lvm[1] : Math.max(1, Math.round(+(h.cr.includes('/') ? 1 : h.cr)));
  const cantripDice = lvl >= 17 ? 4 : lvl >= 11 ? 3 : lvl >= 5 ? 2 : 1;
  const ctx = { dc, atk, mod, lvl, cantripDice };

  let pact = /pact magic|warlock/i.test(t);
  const slots = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const book = [], innate = [], skipped = [], idle = [], away = [];
  const unread = [];
  // ("1st-5th level (3 5th-level slots):" is a warlock's; "Cantrip (at will):", "1/week:", "3/Long Rest:" are other hands' lists)
  const listLines = t.replace(/(\d(?:st|nd|rd|th)[- ]level):\s*(\(\d+ (?:spell )?slots?\)\s*:)/gi, '$1 $2').split(/\n|(?=\b(?:Cantrips?|At[- ]Will|At will|\d+\/(?:[Dd]ay|[Ww]eek|[Ll]ong [Rr]est|[Ss]hort [Rr]est)(?: [Ee]ach)?|\d+(?:st|nd|rd|th)[- ](?:\d+(?:st|nd|rd|th)[- ])?[Ll]evel)\b(?:[^:()]{0,20}|\s*\([^)]{0,40}\)\s*):)/);
  for (let i = listLines.length - 1; i > 0; i--) if (/\d(?:st|nd|rd|th)[- ]$/.test(listLines[i - 1])) listLines.splice(i - 1, 2, listLines[i - 1] + listLines[i]);      // "1st-" and "3rd level (…):" are one label
  const known = n => !!(root.SpellData && root.SpellData[n.replace(/\(.*?\)/g, '').trim()]);
  for (const ln of listLines) {
    let m;
    const body = ln.split(':').slice(1).join(':');
    if (!body) continue;
    // commas inside a spell's parentheses belong to it: "Shapechange (Beast or Humanoid form only, no Temporary Hit Points …)"
    const parts = []; let depth = 0, cur = '';
    for (const ch of body) { if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1); if (ch === ',' && !depth) { parts.push(cur); cur = ''; } else cur += ch; }
    parts.push(cur);
    const names = parts.map(s => s.replace(/\*|\[.*?\]/g, '').replace(/\((?:at )?(\d)(?:st|nd|rd|th)[- ]level\)/i, '(level $1 version)').replace(/[\s.;–—-]+$/, '').trim().toLowerCase().replace(/^and /, '').replace(/^\d{1,2}:\s*(?=[a-z])/, '')).filter(n => n && !/^roll (?:again|twice)$/.test(n));      // ("1: acid splash, 2: chill touch": a numbered list)
    const label = ln.slice(0, ln.indexOf(':')).replace(/\((one|two|three|four)\b/i, (m0, w) => '(' + num(w));      // "(two 3rd-level slots)"
    if ((m = ln.match(/(\d+)(?:st|nd|rd|th)[- ]level\s*\((\d+)\s*(?:(?:spell )?slots?)?\)/i))) {
      slots[+m[1] - 1] = +m[2];
      names.forEach(n => book.push({ n, lvl: +m[1] }));
    } else if ((m = label.match(/\d+(?:st|nd|rd|th)[- ]\d+(?:st|nd|rd|th)[- ]level\s*\((\d+)\s*(\d+)(?:st|nd|rd|th)[- ]level (?:spell )?slots?\)/i))) {
      // Pact Magic: every slot is of its highest level; each spell is written down at its own
      slots[+m[2] - 1] = +m[1]; pact = true;
      names.forEach(n => { const sp = root.SpellData && root.SpellData[n.replace(/\(.*?\)/g, '').trim()]; book.push({ n, lvl: sp && sp.L ? Math.min(sp.L, +m[2]) : +m[2] }); });
    } else if (/^\s*Cantrips?/i.test(ln)) names.forEach(n => book.push({ n, lvl: 0 }));
    else if (/^\s*(?:Constant|At[- ]will)/i.test(ln) || /\(\s*at will\s*\)\s*$/i.test(label)) names.forEach(n => innate.push({ n, freq: 'at will' }));
    else if ((m = label.match(/(\d+)\s*\/\s*(day|week|(?:short or )?long rest|short rest)/i)) || (m = ln.match(/(\d+)\s*\/\s*(day)/i)))
      names.forEach(n => innate.push({ n, freq: /short/i.test(m[2]) ? { reset: 'sr', uses: +m[1] } : +m[1] === 1 || /week/i.test(m[2]) ? '1/day' : { reset: 'lr', uses: +m[1] } }));
    else if ((m = label.match(/\((?:each )?cast at (\d)(?:st|nd|rd|th)[- ]level\)/i))) names.forEach(n => { const sp = root.SpellData && root.SpellData[n]; innate.push({ n: sp && sp.L < +m[1] ? `${n} (level ${m[1]} version)` : n, freq: 'at will' }); });      // no slots, no uses: as often as it likes, at that level
    else if (names.some(known)) unread.push(`${label.trim().slice(-60)}: ${names.join(', ')}`);
  }
  // no list at all: "can innately cast fog cloud, fire bolt, and thunderwave, requiring no components", its uses in the trait's name
  if (!book.length && !innate.length) {
    const inl = t.match(/\bcasts? (?:the )?([^.:]+?)(?:,? (?:requiring|without|using)\b|\.|$)/i), f = nameAndUsage(entry.raw || '').freq;
    if (inl) inl[1].replace(/\([^)]*\)/g, '').split(/,|\band\b|\bor\b/).map(s => s.trim().toLowerCase().replace(/ spells?$/, '')).filter(known).forEach(n => innate.push({ n, freq: f }));
    if (!innate.length) notes.push(`${nameAndUsage(entry.raw || 'Spellcasting').name}: no list of spells the reader knows was found; no spells were added.`);
  }
  if (unread.length) notes.push(`Spell list lines not read (how often they can be cast isn't clear): ${unread.join('; ')}.`);
  const make = (n0, extra) => {
    const vm = n0.match(/\(level (\d) version\)/i);
    const n = n0.replace(/\(.*?\)/g, '').trim();
    const sp = root.SpellData && root.SpellData[n];
    if (!sp) {
      const why = (root.SpellUnmodelled || {})[n], off = (root.SpellOutOfFight || {})[n];
      if ((root.SpellNoCombat || []).indexOf(n) >= 0) idle.push(n); else if (off) away.push(`${n} (${off})`); else skipped.push(why ? `${n} (${why})` : n);
      return null;
    }
    const a = spellAction(n, sp, ctx, Object.assign({}, extra, vm ? { atLevel: +vm[1] } : {}));
    // "levitate (self only)", "polymorph (self only)": never on another creature
    if (/\((?:[^)]*\b)?(?:self|itself|himself|herself) only\b/i.test(n0)) {
      if (a.type === 'debuff' || a.type === 'atk' || (a.ext && a.ext.shape && a.ext.shape.kind === 'polymorph')) { away.push(`${n} (on itself only)`); return null; }
      if (a.type === 'buff' && a.target !== 'self') a.target = 'self';
    }
    // a shape spell's own terms in its parentheses (the metallic dragons', Couatl's, Deva's Shapechange): the forms it may take, no temporary HP, no concentration
    const pm = n0.match(/\(([^)]*)\)/);
    if (pm && a.ext && a.ext.shape) {
      const fm = pm[1].match(/^([a-z]+(?: or [a-z]+)*) forms? only\b/i);
      if (fm) a.ext.shape.types = fm[1].toLowerCase().split(' or ');
      if (/\bno temporary hit points gained\b/i.test(pm[1])) a.ext.shape.noTemp = true;
      if (/\bno concentration\b/i.test(pm[1])) { a.ext.shape.noConc = true; delete a.concentration; delete a.ext.conc; }
    }
    return a;
  };
  const out = { actions: [], spellbook: null };
  if (book.length && slots.some(Boolean)) {
    const spells = book.map(b => make(b.n, { level: b.lvl })).filter(Boolean);
    if (spells.length) out.spellbook = { slots, slotReset: pact ? 'sr' : 'lr', spells };
  } else book.forEach(b => innate.push({ n: b.n, freq: b.lvl ? '1/day' : 'at will' }));
  innate.forEach(s => { const a = make(s.n, { freq: s.freq }); if (a) { const isp = root.SpellData && root.SpellData[s.n.replace(/\(.*?\)/g, '').trim()], vm = s.n.match(/\(level (\d) version\)/i); a.ext = Object.assign({}, a.ext, { innateSpell: true }, isp && isp.L ? { innateLevel: vm ? +vm[1] : isp.L } : {}); out.actions.push(a); } });   // innateSpell: a spell, for Counterspell
  if (skipped.length) notes.push(`Spells skipped (no combat effect the simulator models, or not in the spell list): ${skipped.join(', ')}.`);
  if (idle.length) notes.push(`Spells with no combat effect: ${idle.join(', ')}.`);
  if (away.length) notes.push(`Spells a monster never casts in a fight: ${away.join(', ')}.`);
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
    // a monster's innate summon (1/Day Each: Summon Beast): made at the spell's level, or the "(level N version)"; held by its concentration
    if (extra.level === undefined) { a.ext.summon.level = sp.L; if (extra.atLevel) a.ext.summon.at = extra.atLevel; if (sp.c) a.ext.conc = true; }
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
    // an innate spell holds concentration like a book one (docs/ai-v2.md "Phase 16"; concSpell reads ext.conc)
    if (sp.c) a.ext.conc = true;
  }
  return a;
}

/* the "when would a sensible creature use this" rules from the Forge's guidance */
function conditionFor(a, freq) {
  const limited = freq !== 'at will';
  const rech = freq && freq.reset === 'recharge';
  if (a.actionSlot === 5 || a.actionSlot === 6) return 'default';
  // temporary HP for itself or an ally (War Cry, Shimmering Shield): whoever has none, hurt or not (healNeeded)
  if (a.type === 'heal') return a.target === 'self' ? (a.tempHP ? 'has no THP' : 'is under half HP') : a.tempHP ? 'default' : 'ally under half HP';
  if ((a.type === 'buff' || a.type === 'debuff') && a.buff && ['entire encounter', 'repeat the save each round'].includes(a.buff.duration) && a.actionSlot !== 5 && a.actionSlot !== 6) return 'not used yet';
  if (rech) return 'is available';
  if (limited && (a.useSaves || a.type === 'debuff') && (a.targets || 1) > 1) return 'enemy count multiple';
  return 'default';
}

/* ---------- what a statblock says that has no effect in a fight ----------
   By wording, not by name (a homebrew trait said the same way is read the same way): [what the text says, why it does nothing on the
   War Table]. A trait or an action that matches is named in the notes as "has no effect in a fight (why)", not as left out. */
const OUT_OF_FIGHT = [
  [/\b(?:dies|is destroyed|if destroyed)\b[^.]*\b(?:reviv(?:es|ing)|returns? to life|reforms?|gains? a new body)\b/i, 'it comes back after it dies, days later or on its home plane'],
  [/^While underwater\b/i, 'it works only underwater; the War Table has no underwater fights'],
  [/^(?:the [\w-]+|it) can (?:breathe|hold its breath)\b/i, 'breathing; the War Table has no drowning'],
  [/\bdifficult terrain (?:composed|made) of (?:ice|snow|webs?|webbing|plants|vines|mud|sand|water)\b[^.]*\bextra (?:movement|moment)\b/i, 'ground of that kind is not on the War Table\'s maps'],
  [/\bcan mimic\b/i, 'it imitates sounds'],
  [/\bdamage to objects and structures\b(?![^]*\bwhen (?:it|he|she|they) hits?\b)/i, 'objects and structures are not on the War Table'],
  [/\bcan see [^.]*\binto the Ethereal Plane\b/i, 'it sees into the Ethereal Plane'],
  [/\bcan pinpoint the location of (?!creatures)|\bsenses magic within\b|\bcan smell (?:the location of )?precious\b/i, 'it senses things, not creatures'],
  [/\bNo magic can observe\b|\bInsight\) checks? made to ascertain\b/i, 'divination and Insight checks'],
  [/\bthe Wish spell\b[^.]*\.[^.]*\bon behalf of\b/i, 'wishes granted to others'],
  [/\bGM's choice\b[^.]*\.\s*This choice affects other aspects of the stat block\b/i, 'a choice the statblock already shows'],
  [/\bproficiency in one skill of the GM's choice\b/i, 'skill checks'],
  [/\b(?:amulet's wearer|wears the [\w-]+'s amulet|wearer of the [\w-]+'s amulet)\b/i,'it needs the wearer of its amulet, who is not on the War Table'],
  [/\bdrops to 0 Hit Points\b[^.]*\buses Shape-?Shift to become mist\b/i, 'at 0 Hit Points it leaves the fight as mist instead of dying: out of the fight all the same'],
  [/\bwithin 24 hours\b|\bwithin \d+ hours\b/i, 'it happens hours after the fight'],
  [/\bcan pinpoint the location of precious\b/i, 'it senses things, not creatures'],
  [/\bdriven into the [\w-]+'s heart\b/i, 'a stake through the heart, which no one on the War Table tries'],
  [/\bcheck to notice the [\w-]+ if the creature hasn't witnessed\b/i, 'noticing it before the fight starts'],
  [/\bcan magically (?:control|command) [a-z]+ within\b/i, 'it commands creatures that are not in the encounter'],
  [/^(?![^]*\b(?:creature's|enemy's) space\b)[^]*\bmove through a space as narrow as 1 inch\b/i, 'the War Table has no gaps narrower than a square'],
  [/\bclimb difficult surfaces\b[^.]*\bwithout needing to make an ability check\b/i, 'its Climb Speed already climbs walls with no check on the War Table'],
  [/\bgame statistics\b[^.]*\b(?:are the same|are unchanged)\b|\bretaining its game statistics\b/i, 'its statistics stay the same in each form; the forms that differ are their own statblocks in the Library'],
  [/\bhas an? [\w' ]+\. While (?:holding|bearing|carrying)(?: or (?:holding|bearing|carrying))? (?:it|the [\w' ]+), the [\w-]+ can use (?:its|the) [A-Z][\w' ]+ action\b/, 'the item itself is not on the War Table; the action it allows is read'],
  [/\bif it (?:ends|starts) its turn in running water\b/i, 'the War Table has no running water'],
  [/\bemits a (?:shriek|screech|howl|wail|sound) audible within \d+ feet\b/i, 'an alarm heard far off; who it calls is not in the encounter'],
  // the 2014 wording and what fanmade statblocks say (docs/ai-v2.md "Fanmade statblocks")
  [/^(?![^.]*\bbonus action\b)[^.]*\((?:already )?(?:included|accounted for|factored|counted|calculated)(?: for)? (?:in|into|with)[^()]*\)\.?$/i, 'it is already in the numbers of its attacks'],
  [/^(?!.*(?:saving throw|\bsaves?\b|attack roll|initiative|Athletics))[^.]*\badvantage on (?:any |all )?(?:\w+ ){0,2}(?:\([^)]*\) ?)?(?:ability )?checks\b/i, 'ability checks, which a fight on the War Table does not roll'],
  [/^(?:the [\w'’ "-]+|it|he|she|they|[A-Z][\w'’ -]*?) makes? an? [\w, ]*\([\w, ]+\) check(?: to [^.]*)?\.?$/i, 'an ability check to find or learn something'],
  [/\b(?:doesn't|does not|don't|do not) (?:require|need)(?: to)? (?:air|food|drink|sleep|eat|breathe)\b(?!.*(?:saving throw|damage))/i, 'eating, breathing and sleeping'],
  [/\bcan hold (?:its|his|her|their) breath\b|\bcan breathe (?:air|water|both|under|only|in)\b/i, 'breathing; the War Table has no drowning'],
  [/\bindistinguishable from\b(?!.*\b(?:surprise|advantage|damage)\b)/i, 'a disguise that ends when the fight starts'],
  [/\b(?:deals?|does|do) (?:double|twice the) damage (?:to|against) (?:objects|structures|buildings)/i, 'objects and structures are not on the War Table'],
  [/\b(?:shifts?|enters?|steps?|moves?|slips?)\b[^.]*\b(?:to|into|from) the (?:Border )?Ethereal(?: Plane)?\b|\bfrom the Material Plane\b/i, 'it would leave the plane the fight is on'],
  [/\bstatistics,?(?: other than [^.]*?,)? (?:are|remain) the same (?:in|when)\b/i, 'its statistics stay the same in each form'],
  [/^[^.]*\b(?:can|may) (?:communicate|speak)\b[^.]*\b(?:telepath|with (?:beasts|animals|plants|any))[^.]*\.?$/i, 'talk'],
  // (docs/ai-v2.md "Fanmade statblocks, round 3")
  [/^(?!.*(?:poison|spell|magic|charm|fright))[^.]*\badvantage on (?:all |any )?(?:\w+ )?(?:saving throws|saves)(?: made)? (?:to avoid|against|to resist) (?:being )?(?:(?:nonmagical )?diseases?|exhaustion|falling off|extreme (?:heat|cold)|the effects of extreme|suffocat\w+|thirst|starvation)[^.]*\.?$/i, 'saves against disease, weather, hunger or falling off a mount, which a fight on the War Table does not roll'],
  [/^[^.]*\b(?:doesn't|does not|don't|do not) take (?:any )?damage from falling\b[^.]*\.?$|^[^.]*\bresistance to (?:falling damage|damage (?:taken )?(?:as a result of|from) (?:a )?fall(?:ing)?)[^.]*\.?$/i, 'falling damage, which almost never comes up on the War Table'],
  [/^[^.]*\b(?:can (?:magically )?sense|knows the (?:location|distance|direction)|is aware of|sees a faint aura|can perceive the content)\b[^.]*\b(?:within \d+ (?:feet|miles?)|up to \d+ miles?|telepathic communication)\b(?![^]*\b(?:advantage|damage|saving throw|can't be surprised|invisible|hidden|blindsight)\b)/i, 'it senses things or creatures; it does not change a fight'],
  [/^[^.]*\bimmune to (?:any (?:spell or )?effects? that would )(?:sense|read|detect|steal or modify)\b[^.]*\b(?:emotions?|thoughts?|memories|mind)\b(?![^]*\b(?:charmed|damage)\b)/i, 'reading its thoughts, which no one does in a fight'],
  [/\b(?:if|when|whenever) [^.]{1,60}\b(?:dies|is killed|is destroyed)\b[^.]*\b(?:reborn|comes back to life|returns? to life|respawns?|resurrected)\b[^.]*\b(?:days?|weeks?|months?|years?|hours?)\b/i, 'it comes back after it dies, long after the fight'],
  [/\bknows the target's (?:emotions|alignment|thoughts)\b|\bdestroys a 1-foot Cube of the object\b/i, 'it learns or breaks things, not creatures'],
];
/* a trait that casts only spells with no effect in a fight (Coven Magic: Augury, Find Familiar, Identify…); Find Familiar and the like are cast
   before a fight (ext.prefight), which a monster never does */
const idleCasts = t => {
  const m = /\bcan cast (?:one of )?the following spells\b[^:]*:\s*([^.]+)\./i.exec(t);
  if (!m) return false;
  const SD = root.SpellData || {}, idle = root.SpellNoCombat || [];
  const names = m[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map(s => s.replace(/\(.*?\)/g, '').trim().toLowerCase()).filter(Boolean);
  return names.length > 0 && names.every(n => idle.indexOf(n) >= 0 || (SD[n] && SD[n].e && SD[n].e.prefight));
};
const outOfFight = t => { for (const [re, why] of OUT_OF_FIGHT) if (re.test(t)) return why; return idleCasts(t) ? 'the spells it casts have no effect in a fight' : null; };

/* Limited Magic Immunity (docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership"): the highest spell level that does nothing to it, 0 for cantrips
   alone, or -1. "can't be affected or detected by spells of 6th level or lower", "is immune to spells of level 4 or lower", "is immune to cantrips" */
function spellWardLevel(t) {
  const s = t.split(/\.\s+/).find(x => /\bspells?\b|\bcantrips?\b/i.test(x)) || '';
  if (/^\s*(?:while|when|if|as long as)\b(?! it wishes)/i.test(s)) return -1;
  if (!/\bimmune to\b|\b(?:can't|cannot|can not) be (?:affected|targeted|harmed)\b|\b(?:isn't|is not|aren't) affected by\b|\bunaffected by\b/i.test(s)) return -1;
  const lv = s.match(/\bspells?\b[^.;]{0,30}?\b(\d)(?:st|nd|rd|th)?[- ]level (?:or|and) (?:lower|below|less)\b/i) || s.match(/\blevels? (\d) (?:or|and) (?:lower|below|less)\b/i) ||
    s.match(/\b(\d)(?:st|nd|rd|th)[- ]level (?:or|and) (?:lower|below) spells\b/i);
  if (lv) return +lv[1];
  if (/\bimmune to (?:all )?cantrips\b|\bby cantrips\b/i.test(s)) return 0;
  return /\bimmune to (?:all |any )?spells(?: and (?:other )?magical effects)?\s*(?:$|[.;,])/i.test(s) ? 9 : -1;
}
/* Turn Resistance, Turn Immunity and their auras: ext.turnWard entries, or null. An aura covers undead on its side; the creature itself is always in its own */
const TURN_FX = "(?:(?:any|all|the)?\\s*(?:magic(?:al)? )?(?:effects?|features?|abilit(?:y|ies)|spells?)(?:,? (?:or|and) [a-z]+)? that (?:would )?turns? undead|turn(?:ing)? undead|being turned|turning)\\b";
function turnWards(name, t) {
  const out = [], re = new RegExp('\\b(advantage on (?:all |its |their )?(?:saving throws|saves) (?:against|to resist)|immune to)\\s+' + TURN_FX, 'i');
  for (const s of t.split(/\.\s+/)) {
    const m = s.match(re);
    if (!m) continue;
    const at = s.slice(0, m.index).match(/\bundead\b[^.]*?\bwithin (?:an? )?(\d+)[ -]?(?:feet|foot|ft)/i);
    out.push(Object.assign(/^immune/i.test(m[1]) ? { immune: true } : { adv: true }, { within: at ? +at[1] : 0 }));
  }
  // named and nothing more ("Turn Resistance.")
  const bare = out.length ? '' : t.replace(/[^a-z]/gi, '').length < 4 ? name : t.trim().replace(/\.$/, '');
  if (/^turn(?:ing)? immunity$/i.test(bare)) out.push({ immune: true, within: 0 });
  else if (/^turn(?:ing)? (?:resistance|resistant)$/i.test(bare)) out.push({ adv: true, within: 0 });
  return out.length ? out : null;
}

/* ---------- traits ---------- */
function readTrait(entry, h, notes, out) {
  const nm = nameAndUsage(entry.raw), t = entry.text, low = nm.name.toLowerCase();
  if (/^spellcasting|innate spellcasting/i.test(nm.name) || /\bis an? \d+(?:st|nd|rd|th)[- ]level spellcaster\b/i.test(entry.text)) return 'spell';      // (or whatever its name: "Pact Magic")
  const ward = spellWardLevel(t);
  if (ward >= 0) {
    const atkDis = /\bspell attacks?(?: rolls?)?\b[^.]*\bagainst\b[^.]*\bdisadvantage\b/i.test(t), adv = /\badvantage on (?:all )?(?:saving throws|saves) against\b[^.]*\b(?:spells|magic)/i.test(t);
    h.ext.spellWard = Object.assign({ level: ward }, atkDis ? { atkDis: true } : {});
    if (adv) out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0, vsMagic: true } });
    notes.push(`${nm.name}: ${ward === 0 ? 'cantrips do' : ward >= 9 ? 'spells do' : 'spells cast at level ' + ward + ' or lower do'} nothing to it, unless they are its own side's heals and buffs${adv ? '; Advantage on saves against other magic' : ''}${atkDis ? '; spell attack rolls against it have Disadvantage' : ''} (War Table).`);
    return true;
  }
  const tw = /\bturn/i.test(t + ' ' + low) ? turnWards(nm.name.trim(), t) : null;
  if (tw) {
    h.ext.turnWard = (h.ext.turnWard || []).concat(tw);
    notes.push(`${nm.name}: ${tw.map(w => (w.within ? `it and undead on its side within ${w.within} ft ` : 'it ') + (w.immune ? "can't be turned" : (w.within ? 'have' : 'has') + ' Advantage on saves against being turned')).join('; ')} (War Table).`);
    return true;
  }
  if (/magic resistance/i.test(low)) { out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0, vsMagic: true } }); return true; }      // advantage against spells and magical effects only
  if (/pack tactics/i.test(low)) { h.ext.packTactics = true; return true; }
  // "While in sunlight, the kobold has Disadvantage on ability checks and attack rolls" (docs/ai-v2.md "Phase 10": the encounter's Sunlight, Daylight)
  // (2024 "Disadvantage on D20 Tests" in sunlight: its attack rolls, the part the War Table plays)
  if (/\bin (?:direct )?sunlight\b[^.]{0,80}\bdisadvantage on [^.]{0,40}(?:attack rolls|D20 Tests)/i.test(t)) { h.ext.sunSens = true; notes.push(`${nm.name}: Disadvantage on attack rolls in sunlight (War Table: the encounter's light set to Sunlight, or Daylight).`); return true; }
  // "While in Bright Light, the cloaker has Disadvantage on attack rolls" (Light Sensitivity: bright light or sunlight; no light rule set is bright)
  if (/\bin bright light\b[^.]{0,80}\bdisadvantage on [^.]{0,40}(?:attack rolls|D20 Tests)/i.test(t)) { h.ext.lightSens = true; notes.push(`${nm.name}: Disadvantage on attack rolls in Bright Light or sunlight (War Table: an encounter with no light set is bright).`); return true; }
  // Evasion: "subjected to an effect that allows it to make a Dexterity saving throw to take only half damage, … instead takes no damage if it succeeds"
  if (/\bDexterity saving throw to take only half damage\b[^.]*\binstead takes no damage\b/i.test(t)) { h.ext.evasion = true; notes.push(`${nm.name}: Evasion (no damage on a successful Dexterity save for half, half on a failure; not while Incapacitated).`); return true; }
  // the same trait against any save ("an effect that allows it to make a saving throw to only take half damage": Avoidance), and said in short ("Half damage on
  // failed DEX save, no damage on success")
  if (/\bsaving throw to (?:only )?take (?:only )?half (?:the )?damage\b[^.]*\btakes? no damage\b/i.test(t) || /\bhalf damage on (?:a )?fail[^.]*\bno damage on (?:a )?succe/i.test(t)) {
    h.ext.evasion = /\bDex(?:terity)?\b/i.test(t) && !/\bDex(?:terity)? or\b/i.test(t) ? true : 'all';
    notes.push(`${nm.name}: no damage on a successful ${h.ext.evasion === 'all' ? '' : 'Dexterity '}save for half, half on a failure (not while Incapacitated).`);
    return true;
  }
  // "At the start of its turn, the berserker can gain advantage on all melee weapon attack rolls during that turn, but attack rolls against it have advantage
  // until the start of its next turn" (Reckless): the Barbarian's Reckless Attack, which the AI weighs each turn
  if (/\bat the start of (?:its|his|her|their) turn\b[^.]*\bgain advantage on (?:all )?(?:melee )?(?:weapon )?attack rolls\b[^.]*\bagainst (?:it|him|her|them) have advantage\b/i.test(t)) {
    out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Attacks and is attacked with Advantage' }, ext: { range: 0 } });
    notes.push(`${nm.name}: Advantage on its melee attacks for a turn against Advantage on attacks against it; on the War Table the AI weighs it each turn, a plain export has it on all the time.`);
    return true;
  }
  // "X's weapon attacks are magical" (Magic Weapons): its attack rolls count as magical (ext.magical, set once they are read)
  if (/\bweapons?'? attacks? (?:are|is|count as) (?:considered )?magical\b/i.test(t) && !/\bif\b|\bwhile\b/i.test(t.split('.')[0])) {
    h._magicWeapons = true;
    const more = t.replace(/^[^.]*\./, '').trim();
    if (!more || /\((?:already )?(?:included|accounted for|factored)[^()]*\)\.?$/i.test(more)) { notes.push(`${nm.name}: its weapon attacks are magical (they get past resistance to nonmagical damage)${more ? '; the extra damage is already in its attacks' : ''}.`); return true; }
  }
  // "immune to any spell or effect that would alter its form" (Immutable Form): Polymorph does nothing to it
  if (/\bimmune to any spell or effect that would alter (?:its|his|her|their) form\b/i.test(t)) { h.ext.noShape = true; notes.push(`${nm.name}: Polymorph has no effect on it (War Table).`); return true; }
  // "has advantage on all saving throws", with nothing else said
  if (/^(?:the [\w'’ -]+|it|he|she|they|[A-Z][\w'’-]*(?: [A-Z][\w'’-]*)*)? ?(?:has |have )?advantage on (?:all )?(?:saving throws|saves)\.?$/i.test(t.trim())) {
    out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Saves with Advantage' }, ext: { range: 0 } });
    return true;
  }
  // "The stalker has the Invisible condition." (always: no action makes it, nothing ends it but See Invisibility, blindsight, truesight)
  if (/^(?:the [\w'’ -]+|it) has the Invisible condition\.?$/i.test(t.trim())) { h.ext.invisible = true; notes.push(`${nm.name}: always Invisible (War Table: seen only through See Invisibility, Blindsight or Truesight in range).`); return true; }
  // "The marilith can take one Reaction on every turn of combat."
  if (/\bcan take one Reaction on every turn\b/i.test(t)) { h.ext.reactive = true; notes.push(`${nm.name}: a Reaction on every creature's turn, not one a round.`); return true; }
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
  if (/regeneration/i.test(low) || /\b(?:regains?|heals?|recovers?) \d+(?:\s*\([^)]*\))? (?:hit points|HP) (?:at|on) the (?:start|beginning) of (?:each of )?(?:its|his|her|their) turns?/i.test(t)) {
    const m = t.match(/\b(?:regains?|heals?|recovers?)\s*(\d+)(?:\s*\([^)]*\))?\s*(?:hit points|HP)\b/i);
    if (m) {
      // the clauses the War Table reads (regenTick): when, what damage stops it, what damage it needs to have dealt
      const rg = {}, said = [];
      if (/regains?\s*\d+\s*hit points at the end of/i.test(t)) { rg.at = 'end'; said.push('at the end of its turn'); }
      const st = t.match(/if [^.]{0,40}?\btakes? ((?:[a-z]+)(?:(?:,\s*|,?\s+or\s+)[a-z]+)*) damage,? (?:this trait|the trait|it) (?:doesn't|does not) (?:function|work)/i) ||
        t.match(/\bunless (?:it|he|she|they|the [\w'’ -]+?|[A-Z][\w'-]+) (?:took|takes|has taken|have taken|was dealt) ((?:[a-z]+)(?:(?:,\s*|,?\s+or\s+)[a-z]+)*) damage/i);
      if (st) { rg.stopBy = st[1].split(/,\s*|,?\s+or\s+/).map(s => s.trim().toLowerCase()).filter(Boolean); said.push('not after ' + rg.stopBy.join(' or ') + ' damage'); }
      const dl = t.match(/if (?:it|he|she|they|[A-Z][\w'-]+) (?:has|have) dealt ([a-z]+) damage (?:this|that) turn/i);
      if (dl) { rg.ifDealt = dl[1].toLowerCase(); said.push('only after dealing ' + rg.ifDealt + ' damage that turn'); }
      // "dies only if it starts its turn with 0 Hit Points and doesn't regenerate": at 0 HP it falls and gets back up (docs/custom-mechanics.md J)
      if (rg.at !== 'end' && /\bdies only if (?:it|he|she|they|[A-Z][\w'-]+(?: [A-Z][\w'-]+)?) starts? (?:its|his|her|their) turn with 0 hit points and (?:doesn't|does not) regenerate/i.test(t)) { rg.hold = true; said.push(`at 0 HP it falls and gets back up at the start of its turn${rg.stopBy ? ' unless ' + rg.stopBy.join(' or ') + ' damage stopped it' : ''}`); }
      out.push({ name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'heal', amount: m[1], target: 'self', ext: Object.assign({ range: 0 }, Object.keys(rg).length ? { regen: rg } : {}) });
      notes.push(`${nm.name}: regains ${m[1]} HP ${rg.at === 'end' ? '' : 'at the start of its turn'}${said.length ? (rg.at === 'end' ? '' : ', ') + said.join(', ') : ''} (War Table)${/dies only if|doesn't die unless/i.test(t) && !rg.hold ? '; that it dies only when it starts a turn at 0 hit points is not modelled' : ''}.`);
      return true;
    }
  }
  if (/surprise attack|ambush/i.test(low) && !entry._gear ||/creature it (?:surprised|has surprised)|against any creature it surprised/i.test(t)) {
    const dm = damageParts(t);
    out.push({ name: nm.name, actionSlot: -3, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: dm.length ? { duration: 'until next attack made', damage: dm[0].dice } : { duration: '1 round', condition: 'Attacks with Advantage' }, ext: { range: 0, onlyIfEnemiesSurprised: true } });
    return true;
  }
  // death bursts: "When the X dies, it explodes…"
  // (or "If damage reduces the cadaver to 0 hit points, each creature within 20 feet of it must …")
  // (not one that stays up: "it can instead choose to drop to 1 hit point. If it does so, each creature within …")
  if (/\bdrops? to 1 hit point\b/i.test(t)) { /* the pattern library's drop-to-one */ }
  else if (/\bwhen [^.]{0,40}?\b(?:dies|is reduced to 0 hit points|(?:drops to|reaches) 0 hit points)/i.test(t) || /^If damage reduces [^,.]{1,40} to 0 hit points, (?:each|every|all|any) /i.test(t)) {
    const a = readSaveEffect(entry, nm, notes, h) || null;
    if (a) { a.actionSlot = -1; a.condition = 'default'; out.push(a); return true; }
  }
  // auras: damage to creatures near it at the start/end of turns, with or without a save
  // (2014: "within 10 feet of it"; 2024: "in a 10-foot Emanation originating from it")
  const auraR = /within (\d+) (?:feet|ft)|\bin an? (\d+)-foot Emanation\b/i;
  // one that only touches creatures that are unconscious, asleep or charmed is not an aura on everyone near it
  if (auraR.test(t) && /^(?:Unconscious|Sleeping|Incapacitated|Charmed|Paralyzed|Stunned) creatures\b/i.test(t)) return false;
  if (auraR.test(t) && !outOfFight(t) && /(?:start|end) of (?:each of )?(?:its|their|his|her|(?:the )?[\w'’-]+(?: [\w'’-]+)?['’]s?) turns?|starts its turn|ends its turn|starts their turn|ends their turn/i.test(t)) {
    const parts = damageParts(t);
    // what a hit on it does to the attacker is no aura, whatever a later sentence says of turns ("If the X is hit with a melee attack from behind …, the
    // attacker takes 7 (2d6) slashing damage. A creature can choose … at the start of their turn")
    const onHitM = t.match(/\bis hit (?:with|by) an? [^]{0,80}?\battack\b[^]{0,90}?\bthe attacker takes\b[^.]*/i);      // ("within 5 ft. of it" has a full stop)
    if (onHitM && !/\b(?:start|end)s? (?:of )?(?:each of )?(?:its|their|his|her)\b/i.test(onHitM[0])) return false;
    if (/\bhits \S+(?: \S+){0,3} with a melee (?:weapon )?attack\b[^.]*?,? or starts its turn within\b/i.test(t)) return false;      // (both halves: pattern `touch-or-near`)
    if (parts.length) {
      const sv = saveInfo(t);
      const rm = t.match(auraR), r = +(rm[1] || rm[2]);
      const dc = sv ? sv.dc : (h._dc || 8 + h.pb + Math.max(h.mod('con'), h.mod('cha'), h.mod('wis')));
      const aura = { name: nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: r >= 15 ? 3 : r >= 10 ? 2 : 1, type: 'atk', dpr: cleanDice(parts[0].dice), toHit: dc, useSaves: true, target: 'enemy with most HP', ext: { range: r, ...(sv ? { saveAbility: sv.ab } : {}), ...(magicText(t) ? { magicEffect: true } : {}) }, _aura: true };
      if (sv && HALF_RE.test(t)) aura.halfOnSave = true;
      setDamageType(aura, parts.slice(0, 1));                // "takes 5 (1d10) Fire damage": a fire-immune foe takes none
      out.push(aura);
      // no save in the text: it always lands on the War Table (ext.noSave). The save format has none such, so a plain export keeps the DC above
      if (!sv) { aura.ext.noSave = true; notes.push(`${nm.name}: an aura with no save: on the War Table it always lands (the export has no such thing and gives it a DC ${dc} save).`); }
      // "Creatures and flammable objects in the Emanation start burning" (docs/ai-v2.md "Burning and jumps"): each creature it lands on; the fuel it covers
      const bu = burnIn(t);
      if (bu && bu.creature) { aura.ext.burns = true; if (bu.object) aura.ext.ignite = true; notes.push(burnNote(nm.name, `a creature ${sv ? 'that fails the save' : 'in it'}`) + (bu.object ? ' The map\'s fuel squares in it catch fire.' : '')); }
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
  // (2014: "against being charmed, and magic can't put it to sleep"; in short: "Advantage on saves vs. being frightened")
  const sav = t.match(/advantage on (?:all |any )?(?:Wisdom |Constitution |Charisma )?(?:saving throws|saves) (?:made |(?:it|he|she|they) makes? )?(?:to avoid or end|against(?: being)?|vs\.?(?: being)?|to resist)(?: the)? ([A-Za-z, ]+?)(?: conditions?|,? and (?:magic|it|the)\b|[.;]|$)/i);
  if (sav) {
    const conds = sav[1].split(/,|\bor\b|\band\b/).map(x => x.replace(/knocked/i, '').trim().toLowerCase())
      .map(x => x === 'charmed' ? 'Charmed' : (CONDITION_WORDS.find(([w]) => w === x) || [])[1]).filter((c, i, arr) => c && arr.indexOf(c) === i);   // charmed is its own condition in the engine (ext.charm)
    if (conds.length) {
      h.ext.saveAdvVs = (h.ext.saveAdvVs || []).concat(conds);
      // "it and undead creatures of its choice within 60 feet of it have advantage on …": its own is played
      const shared = /\band (?:[a-z]+ ){0,4}(?:creatures?|all(?:y|ies)|companions?)\b[^.]*\bwithin (\d+) (?:feet|ft)/i.exec(t.slice(0, sav.index));
      notes.push(`${nm.name}: Advantage on saves against ${conds.join(', ')} (War Table).${shared ? ` That creatures within ${shared[1]} ft share it isn't modelled.` : ''}`);
      return true;
    }
  }
  if (/legendary resistance/i.test(low)) {
    const m = (entry.raw + ' ' + t).match(/(\d+)\s*\/\s*Day/i);
    h.ext.legendaryResistance = m ? +m[1] : 3;
    notes.push(`${nm.name}: on the War Table it turns failed saves against dangerous effects (disabling conditions, or damage that would drop it or cost a big share of its hit points) into successes, ${h.ext.legendaryResistance}/day.`);
    return true;
  }
  // Halfling Nimbleness: "can move through the space of any creature that is of a size larger than his" (ext.nimble, docs/custom-mechanics.md G)
  if (/\bcan move through the space of any creature (?:that is )?(?:of )?(?:a size |one size )?larger than (?:his|hers|its|theirs|him|her|it|them|(?:his|her|its|their) own)\b/i.test(t)) {
    h.ext.nimble = true;
    notes.push(`${nm.name}: moves through the space of any larger creature, foe or ally (War Table).`);
    return true;
  }
  // burrowing through stone (docs/ai-v2.md "Burrowing"): "can burrow through solid rock at half its Burrow Speed" (Tunneler) and "can burrow through
  // nonmagical, unworked earth and stone" (Earth Glide): a wall on the map is the cost of a square (2 or 1) to dig through; other burrowers go round it
  const rock = t.match(/\bcan burrow through (?:solid rock|[^.]{0,40}\bstone)\b( at half its Burrow Speed)?/i);
  if (rock) {
    h.ext.digRock = rock[1] ? 2 : 1;
    notes.push(`${nm.name}: it burrows through the map's walls${rock[1] ? ' at half its burrow speed' : ''} (War Table).`);
    return true;
  }
  // sharing a space (docs/ai-v2.md "Sharing and passing through spaces"): a swarm "can occupy another creature's space and vice versa" (ext.swarm),
  // "can't regain Hit Points or gain Temporary Hit Points" (ext.noHeal); Incorporeal Movement "can move through other creatures and objects as if
  // they were Difficult Terrain" (ext.incorporeal); Air/Water/Fire Form "can enter an enemy's (a creature's) space and stop there" (ext.enterSpace
  // 'enemy' | 'any'), Fire Form's "The first time it enters a creature's space on a turn, that creature takes 5 (1d10) Fire damage" (ext.enterHit)
  if (/\bcan occupy another creature's space and vice versa\b/i.test(t)) {
    h.ext.swarm = true;
    if (/\bcan't regain Hit Points or gain Temporary Hit Points\b/i.test(t)) h.ext.noHeal = true;
    notes.push(`${nm.name}: it can end its move in another creature's space and others in its own${h.ext.noHeal ? '; it regains no hit points and gains no temporary ones' : ''} (War Table).`);
    return true;
  }
  if (/\bcan move through other creatures and objects as if they were Difficult Terrain\b/i.test(t)) {
    h.ext.incorporeal = true;
    notes.push(`${nm.name}: it moves through other creatures as difficult terrain and never ends its turn in one; the map's walls still stop it (War Table).`);
    return true;
  }
  const into = t.match(/^The [\w'’ -]+? (?:can move through a space as narrow as 1 inch[^.]*?, and it )?can enter an? (enemy|creature|hostile creature)'s space and stop there\b/i);
  if (into) {
    if (/^hostile/i.test(into[1])) into[1] = 'enemy';
    h.ext.enterSpace = into[1].toLowerCase() === 'enemy' ? 'enemy' : 'any';
    const hit = t.match(/\bThe first time it enters a creature's space on a turn, that creature takes \d+ \((\d+d\d+(?:\s*[+-]\s*\d+)?)\) (\w+) damage\b/i);
    if (hit) h.ext.enterHit = { dice: hit[1].replace(/\s+/g, ''), type: hit[2].toLowerCase() };
    notes.push(`${nm.name}: it moves through and can stop in ${into[1].toLowerCase() === 'enemy' ? "an enemy's" : "another creature's"} space${hit ? `; the first time a turn it enters a creature's space, that creature takes ${hit[1]} ${hit[2].toLowerCase()} damage` : ''} (War Table).`);
    return true;
  }
  // Agile: "doesn't provoke an Opportunity Attack when it moves out of an enemy's reach" (ext.agile: Flyby for every move; docs/ai-v2.md "The rest of the SRD")
  if (/\b(?:doesn't|does not) provoke (?:an )?opportunity attacks? when (?:it|he|she|they) moves? out of (?:an enemy's|a creature's|an enemy|enemies'|its enemies'|their) reach\b/i.test(t)) {
    h.ext.agile = true;
    notes.push(`${nm.name}: no opportunity attacks when it moves out of a foe's reach (War Table).`);
    return true;
  }
  // Flyby: "doesn't provoke an Opportunity Attack when it flies out of an enemy's reach" (ext.flyby; docs/ai-v2.md "Strike, then step back")
  if (/\b(?:doesn't|does not|don't|do not) provoke (?:an )?opportunity attacks? when (?:it|he|she|they) fl(?:y|ies) out of (?:an enemy's|a creature's|an enemy|enemies'|its enemies'|their) reach\b/i.test(t)) {
    h.ext.flyby = true;
    notes.push(`${nm.name}: no opportunity attacks when it flies out of a foe's reach (War Table).`);
    return true;
  }
  // "sheds Bright Light in a 10-foot radius and Dim Light for an additional 10 feet": its own light in dim or dark fights (ext.glow; lightMap)
  const glow = t.match(/\bsheds? Bright Light in an? (\d+)-?foot radius(?: and Dim Light for an additional (\d+) feet)?/i);
  if (glow && !/\bwhile\b|\bif\b|\bcan\b/i.test(t.slice(0, glow.index))) {
    h.ext.glow = { bright: +glow[1], dim: glow[2] ? +glow[2] : 0 };
    notes.push(`${nm.name}: sheds bright light ${glow[1]} ft${glow[2] ? `, dim ${glow[2]} ft more` : ''} (War Table, in dim or dark light).`);
    return true;
  }
  const off = outOfFight(t);
  if (off) { notes.push(`"${nm.name}" has no effect in a fight (${off}); nothing to model.`); return true; }
  // pure flavour: no numbers, dice, saves or rules words
  if (!/\d|\bDC\b|advantage|disadvantage|resist|immun|saving throw|hit points|damage|attack|condition|speed|reaction|bonus action|regain|recharge|bloodied|critical hit|\bdifficult terrain\b|\bextra movement\b|\bmagical darkness\b|\bif [^.]{1,40}? dies\b|\brises? (?:at|as|again)\b|\bactions?\b|\bunaffected\b|\bignores? the benefits?\b|\binvisible\b|\bteleport|\b(?:bright|sun) ?light\b|\b(?:its|his|her|their|each) turns?\b/i.test(t)) { notes.push(`"${nm.name}" is flavour text; nothing to model.`); return true; }
  return false;
}

function hideAction(h, name) {
  const chance = Math.max(0.05, Math.min(1, (21 + h.stealth - 15) / 20));
  return { name: name || 'Hide', actionSlot: 1, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { range: 0, successChance: round1(chance) } };
}

Object.assign(KIT, { parseSpellcasting, spellAction, conditionFor, readTrait, hideAction, outOfFight });
})(typeof window !== 'undefined' ? window : globalThis);
