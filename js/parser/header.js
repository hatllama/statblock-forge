/* STATBLOCK PARSER (see js/statblock-parser.js): the header: name, size/type, AC, HP, speed, abilities, saves, CR.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { ABIL, CR_LIST, round1, cap, profByCR, META_RE } = KIT;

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
  // more than one number on the line (docs/ai-v2.md "Accuracy check on fanmade imports"): a shapechanger's fighting form, one per side, with Mage Armor up
  const acLine = acm ? flat.slice(acm.index).split('\n')[0].split(/\b(?:Hit Points|HP|Speed|Initiative)\b/)[0] : '';
  const acForm = acLine.match(/(\d+)\s*(?:\([^)]*\)\s*)?in (?:[a-z' -]+?(?:,? or |, ))?hybrid\b/i), acMage = acLine.match(/(\d+)\)? with (?:the )?mage armor\b/i);
  const sides = acLine.match(/\d+ ?\((?:front|back|rear|sides?|flanks?|top|bottom)\)/gi);
  if (acForm && +acForm[1] !== h.AC) { notes.push(`AC ${acForm[1]}, its hybrid form's, is used (${h.AC} in another form).`); h.AC = +acForm[1]; }
  else if (sides && sides.length > 1) notes.push(`An Armor Class for each side (${sides.join(', ')}): the War Table has no facing, so AC ${h.AC} is used.`);
  else if (acMage && +acMage[1] > h.AC) { notes.push(`AC ${acMage[1]} counts Mage Armor, cast before the fight (${h.AC} without it).`); h.AC = +acMage[1]; }
  const acPlain = !!acm && !acForm && !acMage && !/\(/.test(acLine);
  const hpm = flat.match(/\b(?:Hit Points|HP)\b\s*:?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\s*\(([^)]*)\))?/i);      // ("1,200" too)
  h.hp = hpm ? +hpm[1].replace(/,/g, '') : 10;
  if (!hpm) notes.push('No hit points found; using 10.');

  // (its own line first: "Armor Class 16 …, 14 in Speed form" names a speed too)
  const spm = flat.match(/(?:^|\n)\s*Speed\b\s*:?\s*((?:walk(?:ing)?:?\s*|(?:fly|swim|burrow|climb)(?:ing|ming)?:?\s*(?:speed\s*)?(?:of\s*)?)?\d[^\n]*?)(?=\s+(?:STR|Str\b|MOD\b|Saving|Skills|Senses|Damage|Condition|Immunities|Resistances|Languages|Challenge|CR\b|Initiative|Hit Points|HP\b|Armor Class|AC\b)|\n|$)/) || flat.match(/\bSpeed\b\s*:?\s*([^\n]*?)(?=\s+(?:STR|Str\b|MOD\b|Saving|Skills|Senses|Damage|Condition|Immunities|Resistances|Languages|Challenge|CR\b|Initiative|Hit Points|HP\b|Armor Class|AC\b)|\n|$)/);
  if (spm) {
    const sp = spm[1];
    const walk = sp.match(/^\s*(?:walk(?:ing)?:?\s*)?(\d+)\s*(?:ft|feet|')/i);
    const other = {};
    sp.replace(/\b(fly|swim|burrow|climb)(?:ing|ming)?:?\s*(?:speed\s*)?(?:of\s*)?(\d+)\s*(?:ft|feet|')/gi, (m, k, v) => { other[k.toLowerCase()] = +v; return m; });
    h.ext.speed = walk ? +walk[1] : Math.max(30, other.burrow || 0, other.swim || 0);
    if (!walk && (other.burrow || other.swim)) h.ext.speed = Math.max(other.burrow || 0, other.swim || 0);
    else if (!walk && other.fly) h.ext.speed = 0;            // "Speed fly 60 ft.": it has no walking speed
    // "30 ft. (50 ft. in wolf or hybrid form)"
    const spForm = walk && sp.match(/(?:\(|, |; )(\d+) ?(?:ft|feet)\.? in (?:[a-z' -]+?(?:,? or |, ))?hybrid\b/i);
    if (spForm && +spForm[1] !== h.ext.speed) { notes.push(`Speed ${spForm[1]} ft, its hybrid form's, is used (${h.ext.speed} ft in another form).`); h.ext.speed = +spForm[1]; }
    if (other.fly) h.ext.fly = other.fly;
    if (other.fly && /\(\s*hover\s*\)|\bhover\b/i.test(sp)) h.ext.hover = true;
    if (other.climb) h.ext.climb = other.climb;
    if (other.swim) h.ext.swim = other.swim;                 // deep water costs it nothing extra (roughAt)
    if (other.burrow) h.ext.burrow = other.burrow;           // digs under the board (docs/ai-v2.md "Burrowing"; digTo)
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
  // "Armor Class 13" with Dexterity 16 and Mage Armor among its spells: the number without the spell, which it would have up
  const dexMod = have ? Math.floor((scores.dex - 10) / 2) : 0;
  if (acPlain && have && h.AC === 10 + dexMod && /\bspellcast/i.test(flat) && /\bmage armor\b/i.test(flat)) {
    notes.push(`AC ${13 + dexMod} counts Mage Armor, cast before the fight (${h.AC} without it).`); h.AC = 13 + dexMod;
  }

  // challenge rating and proficiency bonus
  const crm = flat.match(/\b(?:Challenge|CR)\b\s*:?\s*(\d+\/\d+|\d+)/i);
  h.cr = crm && CR_LIST.includes(crm[1]) ? crm[1] : '1';
  if (!crm) notes.push('No challenge rating found; using CR 1.');
  else if (!CR_LIST.includes(crm[1])) {        // a CR past the rules' 30, or one that is no CR
    if (+crm[1] > 30) { h.cr = '30'; notes.push(`Challenge rating ${crm[1]} is past the highest there is; CR 30 is used.`); }
    else notes.push(`Challenge rating ${crm[1]} isn't one the rules have; using CR 1.`);
  }
  const pbm = flat.match(/\b(?:PB|Proficiency Bonus)\b\s*:?\s*\+?(\d+)/i);
  h.pb = pbm ? +pbm[1] : profByCR(h.cr);

  // saves: stated "Saving Throws Dex +4, Con +6" (2014) beats the table, which beats plain modifiers
  const mod = k => (have ? Math.floor((scores[k] - 10) / 2) : 0);
  const st1 = flat.match(/\bSaving Throws\b\s*:?\s*([^\n]*)/i);
  const stm = st1 && /^(?:Str|Dex|Con|Int|Wis|Cha)[a-z]*\W*\d/i.test(st1[1]) ? st1 : flat.match(/\bSaves\b\s*:?\s*((?:Str|Dex|Con|Int|Wis|Cha)[a-z]*\s*[+-]\d[^\n]*)/) || st1;      // ("Saves Str +1, Con +2")
  const stated = {};
  if (stm) stm[1].replace(/\b(Str|Dex|Con|Int|Wis|Cha)\w*\s*([+-]\d+)/gi, (x, k, v) => { stated[k.toLowerCase().slice(0, 3)] = +v; return x; });
  h.ext.saves = {};
  h._saidSaves = ABIL.filter(k => stated[k] !== undefined || saves[k] !== undefined);      // (an item's bonus is in these already: raiseSaves, items.js)
  ABIL.forEach(k => { h.ext.saves[k] = stated[k] !== undefined ? stated[k] : saves[k] !== undefined ? saves[k] : have ? mod(k) : h.pb; });
  h.saveBonus = round1(ABIL.reduce((t, k) => t + h.ext.saves[k], 0) / 6);
  h.ext.initBonus = im ? +im[1] : mod('dex');
  h._saidInit = !!im;      // (a printed Initiative holds a trait's bonus already: pattern `initiative`)
  h.mod = mod;

  // senses, skills
  if (/\bblindsight\b/i.test(flat)) h.ext.blindsight = true;
  // the senses with their ranges (docs/ai-v2.md "Phase 10"): "Blindsight 30 ft., Darkvision 60 ft. (blind beyond this radius), Passive Perception 10"
  const sensesOf = {};
  flat.replace(/\b(darkvision|blindsight|tremorsense|truesight)\s+(\d+)\s*(?:ft|feet)/gi, (x, k, v) => { const key = { darkvision: 'dark', blindsight: 'blind', tremorsense: 'tremor', truesight: 'truth' }[k.toLowerCase()]; sensesOf[key] = Math.max(sensesOf[key] || 0, +v); return x; });
  if (/devil'?s sight/i.test(flat)) sensesOf.devil = 120;
  else if (/\bmagical darkness (?:doesn['’]?t|does not) impede\b/i.test(flat)) sensesOf.devil = sensesOf.dark || 120;      // (whatever the trait is called)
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
  if (have) { h.ext.scores = {}; ABIL.forEach(k => { h.ext.scores[k] = scores[k]; }); }      // AI tiers (Int, Wis) and lowered scores (docs/ai-v2.md)
  h.ext.ai = int <= 3 || ['ooze', 'plant'].includes(h.type) ? 'beast' : int >= 10 ? 'tactical' : 'regular';

  // damage resistances / immunities / vulnerabilities → one passive damage-taken multiplier
  const line = re => { const x = flat.match(re); return x ? x[1].toLowerCase() : ''; };
  // "force from creatures with at least three boons that are under …", "from weapons wielded by creatures under the effect of a Bless spell": only from those,
  // so not always (docs/ai-v2.md "Accuracy check on fanmade imports")
  const always = txt => txt.split(';').filter(seg => {
    if (!/\b(?:from|by) (?:an? |any )?(?:[a-z]+ )?creatures? (?:with|that|who|under)\b/.test(seg)) return true;
    notes.push(`"${seg.trim()}" on its damage lines depends on who deals it; not modelled.`); return false;
  }).join(';');
  const res = always(line(/\bDamage Resistances\b\s*:?\s*([^\n]*)/i) || line(/(?:^|\n)\s*Resistances\b\s*:?\s*([^\n]*)/i));
  let imm = always(line(/\bDamage Immunities\b\s*:?\s*([^\n]*)/i) || line(/(?:^|\n)\s*Immunities\b\s*:?\s*([^\n]*)/i));
  const vul = always(line(/\bDamage Vulnerabilities\b\s*:?\s*([^\n]*)/i) || line(/(?:^|\n)\s*Vulnerabilities\b\s*:?\s*([^\n]*)/i));
  // the 2024 layout puts both on one line, damage types then conditions: "Immunities Poison; Charmed, Exhaustion, Poisoned"
  const condLine = line(/\bCondition Immunities\b\s*:?\s*([^\n]*)/i) + ' ' + line(/(?:^|\n)\s*Immunities\b\s*:?\s*([^\n]*)/i);
  // ("Condition Immunities poison, fear": the condition by its short name)
  const SHORT = { poison: 'poisoned', charm: 'charmed', fear: 'frightened', fright: 'frightened', paralysis: 'paralyzed', petrification: 'petrified', stun: 'stunned', blindness: 'blinded', deafness: 'deafened' };
  const byShort = (line(/\bCondition Immunities\b\s*:?\s*([^\n]*)/i).split(/\b(?:senses|languages|challenge|damage)\b/)[0].match(/\b(?:poison|charm|fear|fright|paralysis|petrification|stun|blindness|deafness)\b/g) || []).map(w => SHORT[w]).join(' ');
  const condWords = (condLine + ' ' + byShort + ' ' + imm).match(/\b(blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)\b/g) || [];
  imm = imm.replace(/\b(blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)\b/g, '');
  // the War Table uses the real types; the export keeps one averaged multiplier (below)
  const typesIn = txt => {
    const out = [];
    // ("bludgeoning; piercing; slashing that is nonmagical": one group, whatever stands between them)
    for (const seg of txt.replace(/\b(bludgeoning|piercing|slashing)\s*;\s*(?=(?:and |or )?(?:bludgeoning|piercing|slashing)\b)/g, '$1, ').split(/;/)) {
      const nonmag = /non[- ]?magical|that aren't|aren't silvered|not made with/.test(seg);
      for (const w of seg.match(/\b(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\b/g) || []) {
        const v = nonmag && /bludgeoning|piercing|slashing/.test(w) ? 'nonmagical ' + w : w;
        if (!out.includes(v)) out.push(v);
      }
      if (/\bdamage (?:from|dealt by) (?:magic )?spells\b/.test(seg) && !out.includes('spells')) out.push('spells');      // whatever its type (typeMult, engine/base.js)
    }
    return out;
  };
  if (typesIn(res).length) h.ext.resist = typesIn(res);
  if (typesIn(imm).length) h.ext.immune = typesIn(imm);
  if (typesIn(vul).length) h.ext.vulnerable = typesIn(vul);
  if (condWords.length) h.ext.condImmune = condWords.map(cap).filter((c, i, arr) => arr.indexOf(c) === i);
  h.damageMult = damageMultiplier(res, imm, vul);
  imm = imm.replace(/(?:[,;\s]+)([,;])/g, '$1').replace(/^[,;\s]+/, '').replace(/,(?=\S)/g, ', ');      // what the conditions taken out left between the commas
  h.resText = [res && 'resists ' + res, imm.replace(/[;,\s]+$/, '').trim() && 'immune to ' + imm.replace(/[;,\s]+$/, '').trim(), vul && 'vulnerable to ' + vul].filter(Boolean).join('; ');
  return h;
}

/* weapon damage resistance covers most of what a party deals; a single energy type covers little */
function damageMultiplier(res, imm, vul) {
  const share = txt => {
    if (!txt) return 0;
    let s = 0;
    const bps = /bludgeoning|piercing|slashing/.test(txt);
    if (bps) s += /non[- ]?magical|that aren't|aren't silvered|not made with|from nonmagical/.test(txt) ? 0.45 : 0.6;
    const energies = (txt.match(/\b(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\b/g) || []);
    s += energies.reduce((t, e) => t + ({ fire: 0.1, poison: 0.06, radiant: 0.08, necrotic: 0.07, force: 0.07, cold: 0.06, lightning: 0.05, psychic: 0.05, acid: 0.04, thunder: 0.04 })[e], 0);
    return Math.min(0.85, s);
  };
  let m = 1 - share(res) * 0.5 - share(imm);
  m += share(vul);
  return Math.max(0.15, round1(m));
}

Object.assign(KIT, { parseHeader, damageMultiplier });
})(typeof window !== 'undefined' ? window : globalThis);
