/* =====================================================================
   STATBLOCK PARSER — turns pasted 5e statblocks into Forge creatures, no AI needed.
   Reads the 2014 (Monster Manual / SRD 5.1) layout, the 2024 layout (Melee Attack Roll,
   "Dexterity Saving Throw: DC 15 … Failure: … Success: …", the MOD/SAVE ability table),
   and D&D Beyond / 5etools copy-pastes where every label sits on its own line.
   Pure JS, no DOM. Exposes global `StatblockParser` and needs `SpellData` (js/spell-data.js).

   parse(text) → { monsters: [creature…], skipped: [string…] }
   Each creature carries `_notes`: what the parser assumed or couldn't model, shown on its card.

   Load order: after js/spell-data.js, before js/sheet-reader.js. Must stay DOM-free: tested under Node.
   The parser is nine files, loaded in the order of tools/parser-files.js (which says how they share names):
     js/parser/text.js         small helpers, text clean-up, splitting a paste into statblocks
     js/parser/header.js       the header: name, size/type, AC, HP, speed, abilities, saves, CR
     js/parser/entries.js      the body split into "Name. text" entries; reading one entry's mechanics
     js/parser/traits.js       spellcasting, traits
     js/parser/patterns.js     the pattern library (custom mechanics) and hints for unread traits
     js/parser/patterns-homebrew.js  more of it: the wordings of fanmade statblocks
     js/parser/items.js        the items it carries, item write-ups, the wordings of what items do
     js/parser/multiattack.js  Multiattack: which attacks, how many of each
     js/statblock-parser.js    (this file) one statblock (parseOne), then the parse() entry point
   and after it js/statblock-unread.js: which sentences of a paste nothing was made of (asked after an import)
   ===================================================================== */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { ABIL_NAMES, sectionOf, dropMarks, avgDice, round1, cap, num, cleanDice, splitBlocks, stripPriv, parseHeader, damageMultiplier, parseBody, nameAndUsage,
  damageParts, setDamageType, DAMAGE_TYPES, saveInfo, areaInfo, rangeOf, attackScope, magicText, readAttack, readCoin, coinSays, readSaveEffect, readHeal,
  parseSpellcasting, spellAction, conditionFor, readTrait, hideAction, PWHO, runPatterns, traitHint, poolOf, readMultiattack, comboAction,
  readCharge, readTrigger, lastsIn, readHpGate, outOfFight, readCoinCalls, refreshIn, selfHealIn,
  itemsNamed, cutItems, namesItem, giveEntries, gearNotes, gearSpell, hitRule, applyNamed, sameWeapon, callName, idleItem } = KIT;

// a legendary option once between two of the creature's turns (SRD 5.2 wording)
/* a legendary action's own move ("moves up to half its Speed", "can fly up to half its Fly Speed", "can teleport up to 30 feet"): its verb, then the
   speed it halves or names, or the feet (legMoveFt) */
const LEG_MOVE_RE = /\b(moves?|flies|fly|swims?|teleports?) up to (half (?:its|his|her|their) (?:(fly|swim|climb|burrow) )?speed|(?:its|his|her|their) (?:(fly|swim|climb|burrow) )?speed|(\d+)\s*(?:feet|ft))/i;
const legMoveFt = (m, h) => {
  if (m[5]) return +m[5];
  const kind = (m[3] || m[4] || '').toLowerCase(), base = (kind && h.ext[kind]) || h.ext.speed || 30;
  return /^half/i.test(m[2]) ? Math.floor(base / 2) : base;
};
const LEG_ONCE_SAYS =/\s*(?:the [\w' -]+?|it|[A-Z][\w'-]+) can't (?:take|use) this (?:legendary )?action again until the start of (?:its|his|her|their) next turn\.?\s*$/i;
const TRIG_WORDS = { hit: 'answers a hit on it', miss: 'answers a miss on it', attacked: 'answers an attack on it', enter: 'strikes a foe that comes within reach',
  move: 'strikes a foe that moves near it', turnEnd: 'strikes a foe that ends its turn near it', turnStart: 'answers a foe that starts its turn near it', cast: 'answers a foe\'s spell',
  allyHit: 'answers a hit on an ally', allyAttacked: 'answers an attack on an ally', allyDamaged: 'answers damage to an ally', allyDown: 'answers an ally dropping' };
/* the ways an entry names its own creature, as a regex source */
function selfWords(h) {
  const words = h.name.split(/[\s,]+/).filter(w => w.length > 2 && !/^(?:the|of)$/i.test(w)).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return 'it|he|she|they' + (words.length ? '|(?:the )?(?:' + words.join('|') + ')' : '');
}
/* a charge (readCharge) as an onHit trait; the attack it needs is named once every action is read (charges, below) */
function chargeTrait(h, name, ch, notes, charges) {
  const fx = [];
  if (ch.dice) fx.push({ extraDamage: ch.type ? { dice: ch.dice, type: ch.type } : { dice: ch.dice } });
  const save = ch.save ? { save: { ability: ch.save.ab, dc: ch.save.dc } } : {};
  if (ch.prone) fx.push({ condition: Object.assign({ name: 'Prone' }, save) });
  if (ch.push) fx.push({ push: Object.assign({ ft: ch.push }, save) });
  const t = { name, when: 'onHit', if: [{ charge: ch.size ? { ft: ch.ft, size: ch.size } : ch.ft }, { ownTurn: true }], once: 'turn', do: fx };
  h.ext.traits = h.ext.traits || []; h.ext.traitsV = 1; h.ext.traits.push(t);
  charges.push({ t, weapon: ch.weapon });
  const bits = [];
  if (ch.dice) bits.push(`+${ch.dice}${ch.type ? ' ' + ch.type : ''} damage`);
  if (ch.prone) bits.push(`Prone${ch.save ? ` (DC ${ch.save.dc} ${ch.save.ab.toUpperCase()} save)` : ''}`);
  if (ch.push) bits.push(`pushed ${ch.push} ft`);
  notes.push(`${name}: ${bits.join(', ')} on a hit${ch.weapon ? ' with its ' + ch.weapon : ''} after moving ${ch.ft}+ ft toward the target${ch.size ? `, ${ch.size} or smaller` : ''}, once a turn (War Table).${ch.bonus ? ' The extra attack on a prone target isn\'t modelled.' : ''}`);
}

const PATTERN_SEC = { actions: 'action', 'bonus actions': 'bonus', reactions: 'reaction' };       // a section's word in the pattern library
/* the SRD write-up of an item a statblock names (data/srd-items.js, when loaded): not one it writes about itself, one the sheet reader's catalog has, or one with
   nothing to do in a fight */
function srdItem(name, own) {
  const L = typeof SRD_ITEMS !== 'undefined' && Array.isArray(SRD_ITEMS) ? SRD_ITEMS : null, SR = root.SheetReader, c = callName(name).toLowerCase().replace(/’/g, "'");
  if (!L || c.length < 4 || idleItem(name) || own.some(n => n === c || n.indexOf(c) >= 0) || (SR && (SR.itemDef(name) || SR.potionTier(name)))) return null;
  return L.find(x => callName(x.name).toLowerCase().replace(/’/g, "'") === c) || null;
}
const FROM_ITEM = /\bcasts? (?:a|an|one|any) (?:[\w-]+ )?spells? (?:from|stored in|held in|using|with) (?:the |its |his |her |their )?([A-Za-z][\w'’ -]*?)(?:,[^.]*)?\.?\s*$/i;
/* what a hit with an item's weapon adds (hitRule), as onHit traits on that weapon's attacks; dice an attack holds already are not added again */
function itemHits(h, hits, attacks, notes) {
  for (const { e, nm, r } of hits) {
    const G = e._gear, named = attacks.filter(a => sameWeapon(G.item, a)), byKind = named.length || !G.weapon ? named : attacks.filter(a => sameWeapon(G.weapon, a));
    // (a magic arrow: its bow or crossbow, once a day, since it is spent)
    const mine = G.on ? attacks.filter(a => a.name === G.on) : G.ammo && !named.length ? attacks.filter(a => (a.ext.range || 0) > 20 && /bow|sling|arrow|bolt/i.test(a.name)) : byKind;
    if (G.ammo) r.traits.forEach(t => { t.once = 'day'; });
    if ((G.isWeapon || G.ammo) && !mine.length) { notes.push(`${nm.name}: ${r.said || 'what its hits do'}, but no attack with ${G.item} was found; not modelled.`); continue; }
    if (G.isWeapon) mine.forEach(a => { a.ext.magicWeapon = true; });
    const held = d => mine.length && mine.every(a => String(a.dpr).split(' + ').slice(1).indexOf(d) >= 0);
    let kept = 0, had = 0;
    r.traits.forEach(t => {
      const fx = t.do[0], dice = fx.extraDamage ? fx.extraDamage.dice : fx.damage ? fx.damage.dice : '';
      if (dice && held(dice)) { had++; return; }
      if (fx.condition && mine.length && mine.every(a => a.riderEffect)) { had++; return; }
      const w = mine.length ? [mine.length > 1 ? { any: mine.map(a => ({ weapon: a.name })) } : { weapon: mine[0].name }] : [];
      if (G.pool) fx.cost = undefined;
      h.ext.traits = h.ext.traits || []; h.ext.traitsV = 1;
      if (w.length) t.if = (t.if || []).concat(w);
      delete fx.cost;
      t.name = t.name.replace(/, \d+$/, '');      // (the entry's number says nothing in a replay)
      h.ext.traits.push(t); kept++;
    });
    if (r.slay.length) (mine.length ? mine : attacks).forEach(a => { a.ext.slay = r.slay[0]; });
    notes.push(`${nm.name}: ${r.said}${had && !kept && !r.slay.length ? ', in its attack already' : ` on a hit${mine.length ? ' with ' + mine.map(a => a.name).join(', ') : ''} (War Table)`}.`);
  }
}
/* ---------- one statblock ----------
   items: write-ups the paste gives this creature ({ name, meta, text }, js/parser/items.js); byHand: given in the Forge, so its numbers don't hold them yet */
function parseOne(block, items, byHand, probe) {
  const notes = [];
  const bodyLines = block.split('\n').map(l => l.trim()).filter(Boolean);
  const lines = bodyLines.map(l => dropMarks(l.replace(/^\u0007/, '')));
  // D&D Beyond puts labels on their own line ("Armor Class" / "11 (hide armor)"): join them back up
  const joined = [], bullet = [], marked = [];      // marked: the line with its name marks (markNames), for parseBody
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    bullet.push(bodyLines[i].charAt(0) === '\u0007');
    marked.push(bodyLines[i].indexOf('\u0006') >= 0 ? bodyLines[i].replace(/^\u0007/, '') : null);
    if (/^(Armor Class|Hit Points|Speed|Saving Throws|Skills|Senses|Languages|Challenge|Proficiency Bonus|Damage Resistances|Damage Immunities|Damage Vulnerabilities|Condition Immunities|STR|DEX|CON|INT|WIS|CHA|Initiative)$/i.test(l) && lines[i + 1] && !sectionOf(lines[i + 1])) { joined.push(l + ' ' + lines[i + 1]); i++; }
    else joined.push(l);
  }
  const flat = joined.join('\n');
  const h = parseHeader(joined, flat, notes);
  if (byHand) { h._ctx = byHand.ctx; h._ownHit = byHand.hit; }
  const body = parseBody(joined.map((l, i) => (bullet[i] ? '\u0007' : '') + (marked[i] || l)));
  if (probe) probe(body);      // js/statblock-unread.js: the entries as they are read, or with a few words changed
  const foldedIn = [];      // the attacks whose save-for-damage went into the hit's average
  if (body.variants) notes.push(`The statblock also describes ${body.variants.length > 1 ? 'variants' : 'a variant'} (${body.variants.map(v => v.name + (v.has.length ? ', with ' + v.has.join(', ') : '')).join('; ')}): not part of this creature, so ${body.variants.length > 1 ? 'they were' : 'it was'} not read. Add what you want from ${body.variants.length > 1 ? 'them' : 'it'} in the editor.`);
  body.lost.forEach(l =>notes.push(`This line has no name of its own, so it was not read: "${l.length > 90 ? l.slice(0, 87) + '…' : l}"`));

  const actions = [];
  const spellOut = [];
  let spellbook = null;
  const firstDC = (flat.match(/DC\s*(\d+)/) || [])[1];
  if (firstDC) h._dc = +firstDC;

  // traits
  const selfName = (h.name.split(/[\s,]+/)[0] || '').length > 2 ? h.name.split(/[\s,]+/)[0] : '';
  const acNote = (flat.match(/\b(?:Armor Class|AC)\b\s*:?\s*\d+\s*\(([^)]*)\)/i) || [])[1] || '';
  // what it carries (docs/ai-v2.md "Statblocks with items"): an item with an entry or a write-up of its own is read from that, the rest from the item catalog
  const carried = itemsNamed(body, flat, acNote), ownWords = [];
  const written = [];      // (what the statblock says itself of an item: not the attack with it, nor "casts a spell from her staff of power")
  for (const k in body) if (Array.isArray(body[k])) body[k].forEach(e => {
    if (!e || !e.raw || e._gearOf) return;
    const n = nameAndUsage(e.raw).name.toLowerCase();
    ownWords.push(n);
    if (!/^(?:Melee|Ranged)\b[^.:]*\bAttack(?: Roll)?\s*:/i.test(e.text) && !FROM_ITEM.test(e.text)) written.push(n);
  });
  const gifts = [], give = it => { ownWords.push(callName(it.name).toLowerCase()); gifts.push(giveEntries(h, body, it, !byHand, notes)); };
  (items || []).forEach(give);
  // an official item it only names, which the catalog (js/sheet-reader.js) has no entry for: read from its SRD text
  carried.forEach(c => { const it = srdItem(c.name, written); if (it) { written.push(callName(it.name).toLowerCase()); give(it); const g = gifts[gifts.length - 1]; if (c.charges && g.pool) h.ext.resources[g.pool.name].uses = c.charges; } });
  const itemHit = [];
  for (const k in body) if (Array.isArray(body[k])) body[k].forEach(e => { if (e && typeof e === 'object') { e._selfName = selfName; Object.defineProperty(e, '_body', { value: body, enumerable: false, configurable: true }); } });   // _body (hidden, it is circular): a pattern may read other entries' names (a phase's "(Molten Form Only)")
  const riders = [], slowBolts = [], later = [], charges = [];      // later: the pattern library's work that needs every action read (Aimed Shot copies La Pazienza)
  for (const e of body.traits) {
    // "Rabbit Hop (5/Day). As a bonus action, …": a bonus action listed among the traits is read as one (docs/custom-mechanics.md D4)
    // ("Taunt (2/Day). X can use a bonus action on his turn to target one creature …" too)
    const asBonus = /^as a bonus action,?\s+|^[^.,]{1,40}? can use (?:a|its|his|her|their) bonus action (?:on (?:its|his|her|their) turns? )?to (?=(?:target|choose)s? )/i;
    if (asBonus.test(e.text)) {
      const b = { raw: e.raw, text: e.text.replace(asBonus, '').replace(/^[a-z]/, c => c.toUpperCase()), _selfName: e._selfName };
      Object.defineProperty(b, '_body', { value: body, enumerable: false, configurable: true });
      body['bonus actions'].unshift(b);
      continue;
    }
    const nm0 = nameAndUsage(e.raw);
    h._gearNow = e._gear || null;
    // what a hit with an item does ("When it hits a creature with this weapon, the target takes an extra 1d6 fire damage")
    if (e._gear && e._gear.hit) {
      const r = hitRule(e, nm0);
      if (r) { itemHit.push({ e, nm: nm0, r }); continue; }
      // (never a passive that goes off every turn: "When this arrow hits your target … all creatures within 30 feet must make …")
      if (!runPatterns('trait', e, h, notes, actions, later)) notes.push(`Trait "${nm0.name}" isn't modelled.`);
      continue;
    }
    // "Can't make opportunity attacks" (War Table)
    const noOA = /(?:can't|cannot|can not|doesn't|does not|never) (?:make|take) opportunity attacks/i.test(e.text);
    if (noOA) h.ext.noOpportunityAttacks = true;
    // the trait that explains its AC ("Armor Class 18 (Calculated Defense)") is already in the number
    // (one that also says something the pattern library reads, like the Suit's advantage against spells, keeps that too)
    if (acNote && acNote.toLowerCase().indexOf(nm0.name.toLowerCase()) >= 0) { if (!e._gear) notes.push(`"${nm0.name}" is already counted in its Armor Class.`); runPatterns('trait', e, h, notes, actions, later); continue; }
    if (noOA && !/\d|\bDC\b|advantage|resist|immun|saving throw|hit points|damage/i.test(e.text.replace(/opportunity attacks?/gi, ''))) { notes.push(`"${nm0.name}": can't make opportunity attacks (War Table).`); continue; }
    const r = readTrait(e, h, notes, actions);
    if (r && r !== 'spell') runPatterns('trait', e, h, notes, actions, later, true);      // a second clause an older reader leaves (patterns marked `also`)
    if (r === 'spell') { const so = parseSpellcasting(e, h, notes); if (so.spellbook) spellbook = so.spellbook; spellOut.push(...so.actions); }
    else if (!r) {
      const nm = nameAndUsage(e.raw);
      const ch = readCharge(e.text);
      if (ch) { chargeTrait(h, nm.name, ch, notes, charges); continue; }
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
      // set off by something happening ("If the beast moves…", "When it dies…"), not an aura; one on a turn's start or end, or on entering it, is
      const bloodied = /^(?:if|when(?:ever)?|the first time)\b[^.]{0,60}?\b(?:drops? to half|reduced to half|(?:is|becomes) (?:first )?bloodied|half (?:of )?(?:its|his|her|their) hit points? or (?:fewer|less|lower))/i.test(e.text);
      const clause = e.text.split(/[,.]/)[0];      // the trigger itself: "until the end of its next turn" later on says nothing about it
      // (what its landing does is no aura either, nor what touching it does)
      const landing = /\blanding (?:point|spot|space)\b|\bwhere (?:it|he|she|they) lands?\b|^(?:if|when(?:ever)?) (?:a|another|any) creature comes into (?:direct |physical )?contact with\b/i.test(e.text);
      const event = !bloodied && landing || !bloodied && /^(?:if|when(?:ever)?|each time|every time|the first time)\b.*?\b(?:moves?|moved|dives?|charges?|hits?|misses|drops?|dies|takes?|reduced|reduces|surprises?)\b/i.test(clause) &&
        !/\b(?:starts?|ends?) (?:its|their|his|her|a) turn|\b(?:start|end) of\b|\benters?\b/i.test(clause);
      // no aura either: one with no word on how near ("The first time a creature sees it …", "Creatures grappled by it …", "When it enters an enemy's space …",
      // a maneuver's "The target must succeed …"), and one it aims itself ("can use two of its fire points to choose one creature it can see")
      const near = !!areaInfo(e.text, e._selfName) || /\bwithin (?:\d+|\w+) ?(?:feet|ft|foot|miles?)|\btouch|\bcontact with|\bhits? (?:it|him|her|them|the)\b|\bstarts? (?:its|their|his|her) turn/i.test(e.text);
      const aimed = /^Attempting to\b/i.test(e.text) || /\b(?:chooses?|targets?) (?:one|a|an) (?:creature|target|enemy)\b/i.test(e.text) && !/\bstarts? (?:its|their) turn/i.test(e.text);
      // (an item's rule that forces a save with no word on turns or entering is set off by something, not an aura)
      const idleGear = e._gear && !/\b(?:starts?|ends?) (?:its|their) turns?\b|\b(?:start|end) of (?:each of )?(?:its|their)\b|\benters?\b/i.test(e.text);
      const a = event || idleGear ? null : readAttack(e, nm, notes) || (near && !aimed ? readSaveEffect(e, nm, notes, h) : null);
      if (a && a._noteExtra) foldedIn.push(nm.name.toLowerCase());
      if (a) {
        // ("The X can use its action to create a blinding sandstorm …" is an action it takes, wherever it is listed)
        a.actionSlot = /\b(?:can|may) use (?:an|its|his|her|their) action to\b|^As an action\b/i.test(e.text.split(/\bDC\b/)[0]) ? 0 : 5; actions.push(a);
        if (bloodied) {      // once it is at half its hit points, once a rest
          a.ext.req = [{ hpBelow: 50 }];
          if (a.freq === 'at will') { a.freq = { reset: 'sr', uses: 1 }; a.condition = 'not used yet'; }
          notes.push(`${nm.name}: used once it is at half its hit points or fewer, at the end of its next turn (War Table; the exported day has no such gate).`);
        }
      }
      else if (!/^(Amphibious|Keen|Standing Leap|Spider Climb|Water Breathing|Hold Breath|False Appearance|Sunlight Sensitivity|Devil's Sight|Shapechanger|Echolocation|Flyby|Aggressive|Charge|Pounce|Trampling Charge|Siege Monster|Dark Devotion|Brave|Mimicry|Illumination|Web Sense|Web Walker|Limited Amphibiousness|Beast of Burden|Labyrinthine Recall|Fey Ancestry|Avoidance|Turn Immunity|Turn Resistance|Undead Fortitude|Immutable Form|Magic Weapons|Rejuvenation|Incorporeal Movement|Ethereal Sight)/i.test(nm.name))
        notes.push(e._both ? `Trait "${nm.name}": the rest of it isn't modelled.` : noOA ? `Trait "${nm.name}": can't make opportunity attacks (War Table); the rest isn't modelled.` :`Trait "${nm.name}" isn't modelled.${traitHint(e.text)}`);
      else notes.push(`Trait "${nm.name}" has no combat number; left out.`);
    }
  }
  // action sections
  const slotOf = { actions: 0, 'bonus actions': 1, reactions: 4, 'legendary actions': 2, 'mythic actions': 2, 'lair actions': 3 };
  const noRepeatLair = /can't use the same (?:lair )?(?:action|effect) two rounds in a row|can't (?:use|take) the same one two rounds/i.test(body.intro || '') || /can't use the same lair action two rounds in a row/i.test(flat);
  const parsedBySection = {};
  const multis = [], refs = [], optionOf = {};
  const entries = [];       // where each entry's actions start, for what its text says about all of them (magicText)
  for (const sec of ['actions', 'bonus actions', 'reactions', 'legendary actions', 'mythic actions', 'lair actions']) {
    parsedBySection[sec] = [];
    let menuFt = 0;       // "shoots three of the following rays …, choosing targets it can see within 120 feet of it:": how far the entries after it reach
    for (let e of body[sec]) {
      e._size = h.ext.size;
      const nm = nameAndUsage(e.raw);
      const menuM = /\bfollowing\b/i.test(e.text) && /:\s*$/.test(e.text) && e.text.match(/\bwithin (\d+) (?:feet|ft)/i);
      if (menuM) menuFt = +menuM[1];
      else if (/\battack(?: roll)?\s*:/i.test(e.text)) menuFt = 0;
      e._menuFt = menuFt;
      const low = nm.name.toLowerCase();
      h._gearNow = e._gear || null;
      if (e._gear && e._gear.spell) { const x = gearSpell(e, slotOf[sec], nm, spellCtx(h, flat), notes); if (x) { spellOut.push(x); notes.push(`${nm.name}: casts ${e._gear.spell}${e._gear.dc ? ` (DC ${e._gear.dc})` : ''}${e._gear.pool ? `, ${e._gear.cost || 1} charge${e._gear.cost > 1 ? 's' : ''}` : ''}.`); } continue; }
      if (e._unnamed) notes.push(`Lair effect "${nm.name}": the statblock gives it no name, so it is named from its first words.`);
      if (/^multiattack/.test(low)) { multis.push({ e, sec }); continue; }
      // "Rabbit Hop. See Rabbit Hop above.": the same feature listed twice, read once (D4)
      const seeM = e.text.match(/^see (?:the )?([A-Z][\w'’ -]*?)(?: (?:trait|action|entry|feature))? (?:above|below|earlier)\.?$/i);
      if (seeM) { notes.push(`${nm.name}: the same as ${seeM[1].trim()}, read once.`); continue; }
      if (sec in PATTERN_SEC && runPatterns(PATTERN_SEC[sec], e, h, notes, parsedBySection[sec], later, 'first')) continue;
      // "Sevrin uses Rabbit Hop." / "Sevrin casts mind sliver.": a copy of that action or spell, resolved once everything is read (D4)
      // a reaction's "Trigger: An attack roll hits the rust monster. Response: The rust monster uses Antennae.": the response is the reference, the trigger what sets it off
      const respM = sec === 'reactions' ? e.text.match(/^Trigger\s*:[\s\S]*?\bResponse\s*:\s*/i) : null;
      let refT = respM ? e.text.slice(respM[0].length) : e.text;
      // "If the aboleth has at least one creature Charmed or Grappled, it uses Consume Memories and regains 5 (1d10) Hit Points" (Psychic Drain): the
      // condition is the used action's own target rule (checked below), the HP it regains a self heal after it (ext.selfHeal; docs/ai-v2.md
      // "Monsters that do weirder things", 2)
      const ifHeld = refT.match(/^If (?:the [\w'’-]+|it) has (?:at least one|a) creature (?:Charmed|Grappled)(?: or (?:Charmed|Grappled))?,\s*/i);
      if (ifHeld) refT = refT.slice(ifHeld[0].length);
      const regM = refT.match(/\s+and regains (?:\d+\s*\(([^)]+)\)|(\d+)) Hit Points\.?$/i);
      if (regM) refT = refT.slice(0, regM.index) + '.';
      const refM = sec !== 'actions' && !/\buses spellcasting to cast\b/i.test(refT) && refT.replace(LEG_ONCE_SAYS, '').trim().match(new RegExp('^(?:' + PWHO + '|[Tt]he [a-z][\\w\'’-]*(?: [a-z][\\w\'’-]*)?)\\s+(uses|casts)\\s+(?:its |his |her |their |the )?([A-Za-z][\\w\'’ -]*?)(?:\\s+(?:spell|action|ability|trait|feature))?(?:,\\s*using [^.]*)?\\.?$', 'i'));
      if (refM && !(/,\s*using /i.test(refT) && /\bor\b/i.test(refM[2]))) {
        const trig = respM ? readTrigger(e.text, selfWords(h)) : null;
        if (respM && !trig) { notes.push(`Reaction "${nm.name}": what sets it off isn't modelled; left out.`); continue; }
        refs.push({ sec, nm, verb: refM[1].toLowerCase(), what: refM[2].replace(/\s+in response to\b.*$/i, '').trim(), trig, ifHeld: !!ifHeld, heal: regM ? cleanDice(regM[1] || regM[2]) : null }); continue;
      }
      // "Roar (3/Day). … Whenever it roars, the roar has a different effect, as detailed below (the sequence resets …)": the entries after it named
      // "First Roar", "Second Roar"… are its options; each spends one of its uses (an ext.resources pool), in that order when it says so
      // (ext.inOrder; docs/ai-v2.md "The last of the SRD", 5)
      if (/\bas (?:detailed|described|listed) below\b/i.test(e.text) && nm.freq && nm.freq !== 'at will' && nm.freq.uses) {
        const kids = body[sec].filter(y => y !== e && new RegExp('^\\w+\\s+' + nm.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i').test(nameAndUsage(y.raw).name));
        if (kids.length) {
          h.ext.resources = h.ext.resources || {};
          h.ext.resources[nm.name] = { uses: nm.freq.uses, reset: nm.freq.reset || 'lr' };
          const order = /\bsequence\b|\bdifferent effect\b/i.test(e.text);
          kids.forEach((y, i) => { optionOf[nameAndUsage(y.raw).name] = { pool: nm.name, i: order ? i : -1, of: nm.freq.uses }; });
          notes.push(`${nm.name}: ${kids.map(y => nameAndUsage(y.raw).name).join(', ')} share its ${nm.freq.uses} uses${order ? ', in that order' : ''} (War Table).`);
          continue;
        }
      }
      // "Breath Weapons (Recharge 5-6). The dragon uses one of the following breath weapons:": the entries after it are its options, one recharge (or one
      // count of uses) for all of them (ext.shareRc, an ext.resources pool; docs/ai-v2.md "Fanmade statblocks, round 2")
      if (nm.freq && nm.freq !== 'at will' && /\b(?:uses?|makes?|chooses?|creates?|releases?|exhales?|unleashes|performs?) (?:one|either) of the following\b|\bdepend(?:ent|ing) on (?:its|his|her|their) [a-z]+\s*:\.?\s*$/i.test(e.text) && !/\d+d\d+|\bDC\s*\d/.test(e.text)) {
        const kids = [], byForm = !/of the following\b/i.test(e.text), tail = s => s.split(/\s+/).pop().toLowerCase();
        for (const y of body[sec].slice(body[sec].indexOf(e) + 1)) {
          const yn = nameAndUsage(y.raw);
          if (byForm && kids.length && tail(yn.name) !== tail(kids[0])) break;      // (Solar Phase, Lunar Phase, and then another action)
          if ((yn.freq && yn.freq !== 'at will') || /^multiattack/i.test(yn.name) || /\bpolymorphs?\b|\btransforms? into\b/i.test(y.text) || !/\d+d\d+|\bDC\s*\d|\bto hit\b|\battack\b/i.test(y.text)) break;
          if (/\b(?:Melee|Ranged)\b[^.:]*\bAttack(?: Roll)?\s*:/i.test(y.text) && !/\b(?:attacks?|options?)\b/i.test(e.text)) break;      // (a weapon is no breath)
          kids.push(yn.name);
        }
        if (kids.length > 1) {
          // the parent's area is each option's, when it names none ("exhales a wave of energy in a 120-foot cone, dependent on its form:")
          if (areaInfo(e.text, e._selfName)) body[sec].forEach(y => { if (kids.indexOf(nameAndUsage(y.raw).name) >= 0 && !areaInfo(y.text, y._selfName) && /\bDC\s*\d/.test(y.text)) y.text = e.text.replace(/\s*[:.]+\s*$/, '. ') + y.text; });
          const rc = typeof nm.freq === 'object' && nm.freq.reset === 'recharge';
          const once = /\bonce (?:an?|the) [\w'’ -]+? is used\b[^.]*\bcan't use (?:it|that [\w'’ -]+?) again until\b[^.]*\b(short|long) rest\b/i.exec(e.text);
          if (!rc) { h.ext.resources = h.ext.resources || {}; h.ext.resources[nm.name] = { uses: nm.freq === '1/day' ? 1 : nm.freq.uses || 1, reset: nm.freq.reset === 'sr' ? 'sr' : 'lr' }; }
          kids.forEach(k => { optionOf[k] = rc ? { rc: nm.name, rounds: nm.freq.cooldownRounds || 2, freq: once ? (/short/i.test(once[1]) ? { reset: 'sr', uses: 1 } : '1/day') : nm.freq } : { pool: nm.name, i: -1 }; });
          notes.push(`${nm.name}: ${kids.join(', ')} share its ${rc ? 'recharge' : 'uses'}${once ? ', each once a rest' : ''} (War Table${rc ? '; the exported day recharges each on its own' : ''}).`);
          continue;
        }
      }
      // "The monk makes one weapon attack. On a hit, the attack deals an additional 9 (2d8) thunder damage and the target must …": its best weapon attack with that added
      const plus = sec === 'actions' && e.text.match(/^[^.]{1,60}\bmakes (?:one|a) (melee |ranged )?weapon attack\. On a hit, (?:the attack|it) deals an? (?:additional|extra) (\d+ \([^)]+\) [a-z]+ damage)([^]*)$/i);
      if (plus) {
        const bases = body.actions.filter(y => y !== e && /\b(?:Melee|Ranged|Melee or Ranged) Weapon Attack\s*:/i.test(y.text) && nameAndUsage(y.raw).freq === 'at will' && !(plus[1] && !new RegExp(plus[1].trim(), 'i').test(y.text)))
          .map(y => ({ y, hit: y.text.match(/^([^]*?\bHit\s*:\s*[^.]*?damage)/i) })).filter(x => x.hit).map(x => ({ y: x.y, hit: x.hit[1], v: damageParts(x.hit[1].split(/\bHit\s*:/i)[1]).reduce((s, p) => s + p.avg, 0) }));
        const b = bases.sort((p, q) => q.v - p.v)[0];
        if (b) {
          const e2 = { raw: e.raw, text: `${b.hit.replace(/,? or \d+ \([^)]+\) [a-z]+ damage$/i, '')} plus ${plus[2]}${plus[3]}`, _selfName: e._selfName, _size: e._size };
          Object.defineProperty(e2, '_body', { value: body, enumerable: false, configurable: true });
          e = e2; notes.push(`${nm.name}: made with ${nameAndUsage(b.y.raw).name}, its best weapon attack.`);
        }
      }
      entries.push({ sec, start: parsedBySection[sec].length, text: e.text });
      // "If the target is a creature other than an elf or undead, it must …", "If the target is a human, …", "each … that is a celestial or …": said, not checked
      const kinds = /\bDC\s*\d/.test(e.text) && !/\bcursed?\b/i.test(e.text) &&      // (a lycanthrope's curse has a note of its own)
 e.text.match(/\b(?:other than|that (?:isn['’]t|is not|aren['’]t|is)|if the target is) an? (?:(?:elf|undead|constructs?|humans?|humanoid|celestial|fiend|beast|dragon|plant|ooze|giant|fey|elemental|dwarf|halfling)\b(?:,? (?:or|and) (?:an? )?|, (?:an? )?)?)+/i);
      if (kinds) notes.push(`${nm.name}: which kinds of creature its effect works on ("${kinds[0].replace(/[,\s]+(?:or|and)?\s*(?:an?)?\s*$/i, '').trim()}") isn't checked; it works on any.`);
      // a charge written into an attack ("…moved 10+ feet straight toward it immediately before the hit, …"): taken out of the hit, kept as a trait
      const ch = /Attack(?:\s*Roll)?\s*:/i.test(e.text) ? readCharge(e.text) : null;
      if (ch) {
        chargeTrait(h, nm.name + ' (charge)', Object.assign(ch, { weapon: nm.name }), notes, charges);
        const cut = { raw: e.raw, text: (ch.text.slice(0, ch.start) + ch.text.slice(ch.end)).trim(), _selfName: e._selfName, _size: e._size };
        Object.defineProperty(cut, '_body', { value: body, enumerable: false, configurable: true });
        e = cut;
      }
      const pool = poolOf(h, nm);
      const resExt = pool ? { resource: pool } : {};
      // a coin flip ("Pasquale flips the coin. On heads, … On tails, …"): ext.coin, a bonus action or a reaction (docs/ai-v2.md "Pasquale Minuzzi")
      // a coin with calls ("calls heads or tails and flips her coin", then one bullet per call): one action per call (docs/ai-v2.md "Violana Minuzzi")
      const calls = (sec === 'bonus actions' || sec === 'actions') ? readCoinCalls(e.text, e._bullets) : null;
      if (calls) {
        for (const cl of calls) {
          parsedBySection[sec].push({ name: `${nm.name} (${cl.label})`, actionSlot: slotOf[sec], freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
            ext: Object.assign({ range: 0, coin: cl.coin, wtOnly: true }, resExt) });
          notes.push(`${nm.name}: calls ${cl.label} (${cl.call}) on the War Table: heads, ${coinSays(cl.coin.heads)}; tails, ${coinSays(cl.coin.tails)}${cl.coin.after ? ' (taken after its action)' : ''}; a plain export leaves the coin out.`);
        }
        continue;
      }
      const coin = (sec === 'bonus actions' || sec === 'reactions') ? readCoin(e.text) : null;
      if (coin) {
        const hb = [coin.heads, coin.tails].find(o => o.buff), stand = { duration: hb ? 'until next attack made' : '1 round' };
        if (hb && hb.buff.condition) stand.condition = hb.buff.condition;
        if (hb && hb.hitDmg) stand.damage = hb.hitDmg;
        parsedBySection[sec].push({ name: nm.name, actionSlot: slotOf[sec], freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: stand, ext: Object.assign({ range: 0, coin, wtOnly: true }, resExt) });
        if (coin.die) notes.push(`${nm.name}: a d${coin.die} roll on the War Table (${coin.on}: ${coinSays(coin.heads)}; ${coin.on === 'even' ? 'odd' : 'even'}: ${coinSays(coin.tails)}); a plain export would be wrong about it, so it leaves it out.`);
        else notes.push(`${nm.name}: a coin flip on the War Table (heads: ${coinSays(coin.heads)}; tails: ${coinSays(coin.tails)}); a plain export would be wrong about a coin, so it leaves it out.`);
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
      // (Legendary Resistance and an innate or differently named spell list written under a heading of actions are the traits they always are)
      if (/^legendary resistance/.test(low) && !h.ext.legendaryResistance) { readTrait(e, h, notes, actions); continue; }
      if (/^(?:innate )?spellcasting/.test(low) || /\bis an? \d+(?:st|nd|rd|th)[- ]level spellcaster\b/i.test(e.text)) { const so = parseSpellcasting(e, h, notes); if (so.spellbook) spellbook = so.spellbook; so.actions.forEach(a => { if (sec === 'bonus actions' && a.actionSlot === 0) a.actionSlot = 1; spellOut.push(a); }); continue; }
      // bonus-action spell menus ("Divine Aid (3/Day). The priest casts Bless, …, Healing Word …")
      // ("casts the Sleep spell, requiring no spell components…", "uses Spellcasting to cast Guiding Bolt (level 2 version)." at the end of the entry)
      // (2014 books write a spell's name small: "casts the suggestion spell (spell save DC 15) without requiring …")
      const castsLow = e.text.match(/\bcasts?\s+(?:the\s+)?([a-z][a-z'’/ -]{2,30}?)(?:\s+spell)?(?=\s*(?:\(|,|\.|without\b|requiring\b|$))/), lowName = castsLow && castsLow[1].replace(/’/g, "'").trim();
      const castsList = e.text.match(/\bcasts?\s+(?:the\s+)?(?:one of the following spells?:?\s*)?([A-Z][^.]*?)(?:\s+spell)?(?:,\s*(?:using|requiring)|\.\s|\.?\s*$)/) ||
        (lowName && root.SpellData && root.SpellData[lowName] ? [castsLow[0], lowName] : null);
      if (castsList && !/Attack|saving throw/i.test(e.text)) {
        // "…cast Invisibility on itself, and it can fly up to half its Fly Speed" (Cloaked Flight): the spell, then its own move (ext.legMove, legAfter)
        const tail = castsList[1].match(/,?\s*and (?:it|he|she|they|the [\w'’ -]+?) (?:can )?(?:moves?|flies|fly|swims?|teleports?) up to\b.*$/i);
        const mvAfter = tail && sec === 'legendary actions' ? tail[0].match(LEG_MOVE_RE) : null;
        const raw = (tail ? castsList[1].slice(0, tail.index) : castsList[1]).replace(/\((?:at )?(\d)(?:st|nd|rd|th)[- ]level\)/gi, '(level $1 version)').split(/,|\bor\b/).map(s => s.trim().toLowerCase()).filter(Boolean);
        const onSelf = raw.length === 1 && /\bon itself\b/.test(raw[0]);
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
          if (onSelf && a.type === 'buff') a.target = 'self';
          if (mvAfter) { a.ext.legMove = legMoveFt(mvAfter, h); a.ext.legAfter = true; if (/^teleport/i.test(mvAfter[1])) a.ext.legTeleport = true; }
          spellOut.push(a);
        });
        if (mvAfter) notes.push(`${nm.name}: then ${/^teleport/i.test(mvAfter[1]) ? 'teleports' : 'moves'} up to ${legMoveFt(mvAfter, h)} ft (War Table; it moves where it is safest).`);
        if (shared) notes.push(`${nm.name}: ${got.map(cap).join(', ')} share its ${h.ext.resources[nm.name].uses} use${h.ext.resources[nm.name].uses > 1 ? 's' : ''}.`);
        const OFF = root.SpellOutOfFight || {};
        const idle = names.filter(n => !got.includes(n) && (root.SpellNoCombat || []).indexOf(n) >= 0), away = names.filter(n => !got.includes(n) && idle.indexOf(n) < 0 && OFF[n]);
        const miss = names.filter(n => !got.includes(n) && idle.indexOf(n) < 0 && !OFF[n]);
        if (idle.length) notes.push(`Spells with no combat effect: ${idle.join(', ')}.`);
        if (away.length) notes.push(`Spells a monster never casts in a fight: ${away.map(n => `${n} (${OFF[n]})`).join(', ')}.`);
        if (miss.length) notes.push(`${nm.name}: ${miss.map(n => (root.SpellUnmodelled || {})[n] ? `${n} (${root.SpellUnmodelled[n]})` : n).join(', ')} not modelled.`);
        continue;
      }
      if (/nimble escape|cunning action/i.test(low) || (/\bHide action\b/i.test(e.text) && sec === 'bonus actions')) { if (!/shadow stealth/i.test(low) && (/nimble escape|cunning action/i.test(low) || /\bDisengage\b/i.test(e.text))) h.ext.bonusDisengage = true; parsedBySection[sec].push(hideAction(h, 'Hide (' + nm.name + ')')); continue; }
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
        const ra = { name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', ac }, ext: against ? { range: 0, react: { against } } : { range: 0 } };
        // "…and the mummy teleports up to 60 feet to an unoccupied space it can see. Each creature of its choice that it can see within 5 feet of its
        // destination space has the Blinded condition until the end of the mummy's next turn." (Whirlwind of Sand): ext.reactHop (docs/ai-v2.md "The last of the SRD", 4)
        const hop = e.text.match(/\bteleports? up to (\d+) (?:feet|ft\.?) to an unoccupied space (?:it|he|she|they) can see\b/i);
        if (hop) {
          ra.ext.reactHop = { ft: +hop[1] };
          const bl = e.text.match(/\bEach creature (?:of (?:its|his|her|their) choice )?(?:that )?(?:it|he|she|they) can see within (\d+) (?:feet|ft\.?) of (?:its|his|her|their) destination space has the (\w+) condition until the end of (?:the [\w'’ -]+?'s|its|his|her|their) next turn\b/i);
          if (bl) ra.ext.reactHop.cond = { within: +bl[1], condition: cap(bl[2].toLowerCase()) };
          ra.ext.wtOnly = true;
          notes.push(`${nm.name}: +${ac} AC against the attack, then a teleport of up to ${hop[1]} ft${bl ? `; foes within ${bl[1]} ft of where it lands are ${bl[2]} until the end of its next turn` : ''} (War Table).`);
        }
        parsedBySection[sec].push(ra);
        continue;
      }
      // "When a creature Violana can see hits her with an attack, she halves the attack's damage against her, then moves up to 10 feet without provoking
      // opportunity attacks" (Give; the Uncanny Dodge of a statblock, docs/ai-v2.md "Violana Minuzzi"): a damage-cutting reaction (the 'cut' kind, at
      // the damage), ext.react.sees (only an attacker it can see), ext.react.shift (the free move after it, the AI's square: freeShift)
      const cutM = sec === 'reactions' && e.text.match(new RegExp("\\bwhen (?:a|an|one) (creature|attacker|enemy)( (?:" + PWHO + ") can see)? hits (?:it|him|her|them|" + PWHO + ") with an? (melee |ranged )?(?:weapon )?attack(?: roll)?,\\s*(?:" + PWHO + ") (?:halves|can halve) (?:the|that) attack's damage(?: against (?:it|him|her|them|itself|herself|himself|themselves))?(?:,? then (?:" + PWHO + " )?moves? up to (\\d+) (?:feet|ft)(?: away)? without provoking(?: opportunity attacks)?)?", 'i'));
      if (cutM) {
        const rx = { roll: true };
        if (cutM[2]) rx.sees = true;
        if (cutM[3]) rx.against = cutM[3].trim().toLowerCase();
        if (cutM[4]) rx.shift = +cutM[4];
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { range: 0, react: rx } });
        notes.push(`${nm.name}: halves the damage of a hit${rx.against ? ' by a ' + rx.against + ' attack' : ''}${rx.sees ? ' from an attacker it can see' : ''}${rx.shift ? `, then moves up to ${rx.shift} ft without provoking (the AI picks the square)` : ''} (War Table; the AI weighs the use).`);
        continue;
      }
      // the same said shorter ("The moon rat halves the damage from an attack that hits it", "can use its reaction to halve the attack's damage against it")
      if (sec === 'reactions' && /\b(?:halves?|halving) (?:the|that) (?:attack's )?damage\b/i.test(e.text) && /\battack/i.test(e.text) && !/\b(?:ally|allies|another creature|other than)\b/i.test(e.text) && !saveInfo(e.text)) {
        const rx = { roll: true };
        if (/\b(?:see the attacker|attacker (?:that )?(?:it|he|she|they) can see)\b/i.test(e.text)) rx.sees = true;
        parsedBySection[sec].push({ name: nm.name, actionSlot: 4, freq: nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { range: 0, react: rx } });
        notes.push(`${nm.name}: halves the damage of a hit${rx.sees ? ' from an attacker it can see' : ''} (War Table; the AI weighs the use).`);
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
      const n0 = notes.length;
      let a = readHpGate(e, nm, notes) || readAttack(e, nm, notes) || readSaveEffect(e, nm, notes, h) || readHeal(e, nm, notes);
      if (a && a._noteExtra) foldedIn.push(nm.name.toLowerCase());
      // the save reader's "left out" note is withdrawn when another reader takes the entry, or when it has no fight effect anyway
      const notLeftOut = () => { const i = notes.indexOf(`${nm.name}: a save with no damage or condition the simulator can use; left out.`, n0); if (i >= 0) notes.splice(i, 1); };
      if (a) notLeftOut();
      if (a && a._runDmg) chargeTrait(h, nm.name + ' (charge)', Object.assign({ weapon: nm.name, size: '', prone: false, push: 0, save: null, bonus: false }, a._runDmg), notes, charges);      // "or 2 (1d4) … if the goat moved 20+ feet straight toward the target"
      let alts = [], alt0 = null;      // "makes one Claw or Tail attack": one option per named attack (docs/ai-v2.md "Rules backlog", 4)
      if (!a && reuse) {
        const same = n => parsedBySection.actions.find(x => x.type === 'atk' && x.name.toLowerCase().replace(/s$/, '') === n.toLowerCase().replace(/s$/, ''));
        const bases = reuse[1].split(/\s*,\s*(?:or\s+)?|\s+or\s+/).map(same).filter(Boolean);
        const copy = base => Object.assign(JSON.parse(JSON.stringify(stripPriv(base))), { name: nm.name, _avg: base._avg, _melee: base._melee, _ranged: base._ranged });
        if (bases.length) { a = copy(bases[0]); alt0 = bases[0]; }
        if (bases.length > 1) { alts = bases.slice(1).map(b => Object.assign(copy(b), { name: `${nm.name} (${b.name})` })); a.name = `${nm.name} (${bases[0].name})`; }
      }
      // "makes one attack with her stinger", "makes one unarmed strike": the attack of that name; "makes one melee weapon attack": its hardest-hitting one
      // that fits (docs/ai-v2.md "Fanmade statblocks")
      if (!a && sec !== 'reactions') {
        const mk = e.text.match(/^(?:[^.,]{0,60}? )?(?:makes|make|can make|takes|can take) (?:one|an?|a single) (?:([\w' -]+?) )?(?:attack|strike)(?: with (?:its|his|her|their|the) ([\w' -]+?))?(?: against [^.]*)?\.?$/i);
        if (mk) {
          const stem = s => s.toLowerCase().replace(/(?:er)?s?$/, ''), pool = parsedBySection.actions.filter(x => x.type === 'atk' && !x.useSaves && !x.ext.swallow);
          const kind = (mk[1] || '').toLowerCase(), plain = !kind || /^(?:melee|ranged|weapon|melee weapon|ranged weapon|additional)$/.test(kind), want = mk[2] || (plain ? '' : kind);
          const fits = want ? pool.filter(x => stem(x.name).indexOf(stem(want)) >= 0 || (kind === 'unarmed' && /unarmed/i.test(x.name))) : pool.filter(x => /ranged/.test(kind) ? x._ranged : /melee/.test(kind) ? x._melee : true);
          const base = fits.sort((p, q) => q._avg - p._avg)[0];
          if (base) a = Object.assign(JSON.parse(JSON.stringify(stripPriv(base))), { name: nm.name, _avg: base._avg, _melee: base._melee, _ranged: base._ranged });
        }
      }
      // "The boneyard makes one tail attack against … If the attack hits, the target takes an additional 61 (10d10 + 6) bludgeoning damage": the named attack
      // with that much more (docs/ai-v2.md "Fanmade statblocks, round 2")
      const exH = a && a.type === 'atk' && !a.useSaves && !/Attack(?:\s*Roll)?\s*:/i.test(e.text) &&
        (e.text.match(/\b(?:On a hit|If (?:it|the attack|this attack|that attack) hits),?[^.]*?\b(?:an? )?(?:extra|additional) (\d+) ?\(([\dd+\-\s]+)\) ?([a-z]+)?\s*damage/i) ||
         e.text.match(/\b(?:On a hit|If (?:it|the attack|this attack|that attack) hits),?[^.]*?\bdeals (\d+) ?\(([\dd+\-\s]+)\) extra ([a-z]+)?\s*damage/i) ||
         // "makes a Greatsword attack that does an extra 5 slashing damage"
         e.text.match(/\battack,? (?:that|which) (?:does|deals) (?:an? )?(?:extra|additional) (\d+)(?: ?\(([\dd+\-\s]+)\))? ?([a-z]+)?\s*damage/i));
      if (exH) [a].concat(alts).forEach(x => {
        const add = cleanDice(exH[2] || exH[1]), t = (exH[3] || '').toLowerCase(), before = x._avg;
        x.dpr = cleanDice(x.dpr + ' + ' + add); x._avg = (x._avg || 0) + avgDice(add);
        if (DAMAGE_TYPES.includes(t) && t !== x.ext.damageType) {
          const mix = {}; (x.ext.damageMix || [[x.ext.damageType, before]]).forEach(([k, w]) => { if (k) mix[k] = (mix[k] || 0) + w; });
          mix[t] = (mix[t] || 0) + avgDice(add);
          const ns = Object.keys(mix); x.ext.damageType = ns.join(' + '); if (ns.length > 1) x.ext.damageMix = ns.map(k => [k, round1(mix[k])]);
        }
      });
      // looser still (docs/ai-v2.md "Fanmade statblocks, round 3"): "makes two weapon attacks", "makes either a hoof strike or a tail strike", "makes a Bite, Claw,
      // or Whip attack", "attacks with its tail", "One claw attack.", "makes a claw", whatever is written after that sentence; "or uses its Glare" is one more option
      let looseUses = null;
      if (!a) {
        const la = looseAttack(sec === 'reactions' ? e.text.replace(/^[^,]*?\b(?:when|if|whenever|after)\b[^,]*,\s*/i, '') : e.text, parsedBySection.actions);
        if (la) {
          const mk1 = (b, name) => {
            const x = Object.assign(JSON.parse(JSON.stringify(stripPriv(b))), { name, _avg: b._avg, _melee: b._melee, _ranged: b._ranged });
            if (la.n > 1) x.targets = la.n;
            delete x.id; return x;
          };
          a = mk1(la.bases[0], la.bases.length > 1 ? `${nm.name} (${la.bases[0].name})` : nm.name); alt0 = la.bases[0];
          if (la.n < 2 && a.targets > 1 && !a.useSaves) a.targets = 1;
          alts = la.bases.slice(1).map(b => mk1(b, `${nm.name} (${b.name})`));
          looseUses = la.uses;
        }
      }
      // "one claw attack against each creature within 5 feet of it", "a rope lash attack against all creatures it can reach": one roll at each (ext.distinct)
      if (a && a.type === 'atk' && !a.useSaves && !a.ext.distinct && !/Attack(?:\s*Roll)?\s*:/i.test(e.text) && /\battacks? (?:roll )?against (?:each|every|all|any number of) (?:other )?(?:creatures?|targets?|enem(?:y|ies)|foes?)\b/i.test(e.text)) {
        [a].concat(alts).forEach(x => { x.targets = 3; x.ext = Object.assign({}, x.ext, { distinct: true }); });
        notes.push(`${nm.name}: one attack roll at each of up to 3 different creatures (War Table).`);
      }
      if (looseUses && looseUses.length) looseUses.forEach(w => refs.push({ sec, nm: Object.assign({}, nm, { name: `${nm.name} (${cap(w)})` }), verb: 'uses', what: w, trig: null, ifHeld: false, heal: null }));
      // a reaction's "makes one melee attack" with no named weapon: its hardest-hitting one
      if (!a && sec === 'reactions' && /\bmakes? (?:one|a|an) (?:melee(?: weapon)?|weapon) attack/i.test(e.text)) {
        // (one that needs a prone or held target only when it has no other)
        const base = parsedBySection.actions.filter(x => x.type === 'atk' && !x.useSaves && x._melee).sort((p, q) => !!(p.ext && p.ext.targetIf) - !!(q.ext && q.ext.targetIf) || q._avg - p._avg)[0];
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
      if (!a && runPatterns(sec === 'actions' ? 'action' : sec === 'bonus actions' ? 'bonus' : sec === 'reactions' ? 'reaction' : sec === 'lair actions' ? 'lair' : 'legendary', e, h, notes, parsedBySection[sec], later)) { notLeftOut(); continue; }
      // "The porter then regains any expended uses of its songs" beside what it does, or as all it does (ext.refresh; an attack's, on a hit: onHit.refresh)
      const rf = sec !== 'reactions' && refreshIn(/\bHit\s*:/i.test(e.text) ? e.text.split(/\bHit\s*:/i)[1] : e.text);
      if (rf && !a) {
        const sh = selfHealIn(e.text);
        a = { name: nm.name, actionSlot: slotOf[sec], freq: nm.freq, condition: nm.freq === 'at will' ? 'default' : 'is available', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: Object.assign({ range: 0, wtOnly: true }, sh ? { selfHeal: sh } : {}), _avg: 0 };
      }
      if (!a) {
        if (/swallow/i.test(low) && /\bswallow(?:s|ed)?\b|\bgrappl/i.test(e.text)) a = readSwallow(e, nm, parsedBySection.actions, notes);
        else if (/\barrive|\bsummons?\b|\bappear(?:s)? in|\bcalls? (?:forth|in)|reinforcements/i.test(e.text)) {
          a = readSummon(e, nm, notes);       // "summons 2 wolves": a creature the library knows (docs/ai-v2.md "Summons and companions")
          if (!a) { notes.push(`"${nm.name}" brings in other creatures — add them to the encounter yourself.`); continue; }
        }
        else if (/\bmoves? up to|\bteleports?\b|\bfly up to|without provoking/i.test(e.text)) { 
          // ("can move up to 20 feet toward it and make a bite attack against it": the move is the War Table's, the attack is not made)
          // (one that does something besides, in dice, a save or a change to attacks: that part is not made)
          if (/\d+d\d+|\bDC ?\d|\bsaving throw\b|\battacks? (?:rolls? )?(?:are )?(?:made )?against [^.]*\b(?:dis)?advantage\b/i.test(e.text)) { notes.push(`"${nm.name}": what it does besides moving isn't modelled; left out.`); continue; }
          notes.push(/\bmakes? (?:an?|one|two|three|its) [^.]*\battacks?\b/i.test(e.text) ? `"${nm.name}": the attack it makes after its move isn't modelled; left out.` : `"${nm.name}" is movement only; the War Table already positions it.`); continue; }
        else if (outOfFight(e.text)) { notLeftOut(); notes.push(`"${nm.name}" has no effect in a fight (${outOfFight(e.text)}); nothing to model.`); continue; }
        // "The warlord has Advantage on attack rolls until the end of its turn": a round of Advantage on itself
        else if (/^The [\w'’ -]+? has Advantage on attack rolls(?: until the (?:end of its turn|start of its next turn|end of its next turn))?\.?$/i.test(e.text.trim())) {
          a = { name: nm.name, actionSlot: slotOf[sec], freq: nm.freq, condition: nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Attacks with Advantage' }, ext: { range: 0 } };
        }
        // another entry waits on this one ("…if it used Howl this turn", trait word `used`): kept, with no effect of its own, so it can be taken first
        else if (new RegExp('\\bused (?:its )?' + nm.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' this turn\\b').test(flat)) {
          a = { name: nm.name, actionSlot: slotOf[sec], freq: nm.freq, condition: nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, wtOnly: true } };
          notes.push(`${nm.name}: its own effect is not modelled, kept because another action needs it used first (War Table).`);
        }
        else { notes.push(`${cap(sec.replace(/s$/, ''))} "${nm.name}" has nothing the simulator can model; left out.`); continue; }
        if (!a) { notes.push(`${cap(sec.replace(/s$/, ''))} "${nm.name}": the swallow could not be read (no attack that delivers it was found); left out.`); continue; }
      }
      a.actionSlot = slotOf[sec];
      a._src = e.text;
      if (a.freq === 'at will' && nm.freq !== 'at will') a.freq = nm.freq;
      if (sec === 'lair actions' && noRepeatLair && a.freq === 'at will') { a.freq = { reset: 'recharge', cooldownRounds: 2 }; a.condition = 'is available'; }
      a._cost = nm.cost;
      if (rf) {          // (matched to its actions once every section is read)
        const x = a, hit = a.type === 'atk' && !a.useSaves;
        x.ext = Object.assign({}, x.ext, hit ? { onHit: Object.assign({}, x.ext && x.ext.onHit, { refresh: rf }) } : { refresh: rf });
        later.push(acts => refreshNames(h, acts, x, hit, notes));
      }
      // a legendary action that moves first ("moves up to half its Speed, and it makes one Rend attack"): the move comes before the attack on the War Table (ext.legMove, ft)
      // "can teleport up to 30 feet to an unoccupied space it can see, and it makes one Claw attack" (Arcane Prowl): the same, a teleport (ext.legTeleport)
      const lmv = sec === 'legendary actions' && (a.type === 'atk' || a.type === 'debuff') && e.text.match(LEG_MOVE_RE);
      if (lmv) {
        a.ext = Object.assign({}, a.ext, { legMove: legMoveFt(lmv, h) }, /^teleport/i.test(lmv[1]) ? { legTeleport: true } : {});
        notes.push(`${nm.name}: ${a.ext.legTeleport ?'teleports' : 'moves'} up to ${a.ext.legMove} ft first, then acts (War Table; the exported day has no movement).`);
      }
      // "…and the darkmantle attaches to the target. … While attached to a target, the darkmantle can attack only the target but has Advantage on its attack
      // rolls. Its Speed becomes 0, … and it moves with the target. A creature can take an action to try to detach the darkmantle …, doing so with a
      // successful DC 13 Strength (Athletics) check." (Crush; docs/ai-v2.md "The last of the SRD", 5): ext.attach (attachOn, core.js). The DC is the
      // detaching check's, not a save against a rider. Only an attachment that says it moves with the target (the Stirge's and the Cloaker's keep their reading)
      if (a.type === 'atk' && !a.useSaves && /\battaches (?:itself )?to (?:the target|it)\b/i.test(e.text) && /\bSpeed becomes 0\b[^.]*\bmoves with the target\b/i.test(e.text)) {
        const ddc = e.text.match(/\bdetach[^.]*?\bDC (\d+) (Strength|Dexterity)/i), bl = e.text.match(/\bIf the target is an? (Tiny|Small|Medium|Large|Huge) or smaller creature( and [^,]*?had Advantage on the attack roll)?, it [^.]*?\bhas the (\w+) condition/i);
        a.ext = Object.assign({}, a.ext, { attach: { only: /\bcan attack only the target\b/i.test(e.text), adv: /\bhas Advantage on its attack rolls\b/i.test(e.text),
          dc: ddc ? +ddc[1] : 10, ability: ddc ? ddc[2].slice(0, 3).toLowerCase() : 'str', cond: bl ? { name: bl[3], maxSize: cap(bl[1].toLowerCase()), needAdv: !!bl[2] } : null } });
        delete a.riderEffect; delete a.ext.riderSave;
        notes.push(`${nm.name}: on a hit it attaches to the target and moves with it (speed 0), attacks only it${a.ext.attach.adv ? ' with Advantage' : ''}${bl ? `, and a ${bl[1]} or smaller target is ${bl[3]}${bl[2] ? ' when the hit had Advantage' : ''}` : ''}; the target can spend its action on a DC ${a.ext.attach.dc} check to detach it (War Table; suffocation is longer than a fight).`);
      }
      // what sets a reaction off (docs/ai-v2.md "Charges and reaction triggers"): without ext.trig it answers damage
      if (sec === 'reactions' && (a.type === 'atk' || a.type === 'heal')) {
        const g = readTrigger(e.text, selfWords(h));
        if (g && g.on === 'damage' && (g.melee || g.ranged)) g.on = 'hit';
        if (!g || (a.type === 'heal' && g.on !== 'damage' && g.on !== 'hit' && g.on !== 'attacked')) { notes.push(`Reaction "${nm.name}": what sets it off isn't modelled; left out.`); continue; }
        if (a.type === 'atk' && !(g.on === 'damage' && !g.within)) {
          a.ext = Object.assign({}, a.ext, { trig: g }, g.on === 'damage' ? {} : { wtOnly: true });
          if (g.on !== 'damage') notes.push(`${nm.name}: ${TRIG_WORDS[g.on]}${g.melee ? ' (melee attacks)' : g.ranged ? ' (ranged attacks)' : ''}${g.within ? `, within ${g.within} ft` : ''} (War Table only; the export leaves it out).`);
        }
      }
      // a save effect as a reaction to a foe starting its turn near it ("Trigger: A creature the devil can see starts its turn within 30 feet of the
      // devil … Response—Wisdom Saving Throw …", Unnerving Gaze); "Success: The target is immune to this devil's Unnerving Gaze for 24 hours":
      // ext.saveImmune (docs/ai-v2.md "Monsters that do weirder things", 3)
      if (sec === 'reactions' && a.type === 'debuff') {
        const g = /\bTrigger\s*:/i.test(e.text) ? readTrigger(e.text, selfWords(h)) : null;
        if (g && g.on === 'turnStart') {
          a.ext = Object.assign({}, a.ext, { trig: g, wtOnly: true }, /\bSuccess\s*:[^.]*\bimmune to (?:this|the) [\w'’ -]+/i.test(e.text) ? { saveImmune: true } : {});
          if (!a.ext.lasts && lastsIn(e.text)) a.ext.lasts = lastsIn(e.text);       // "Frightened condition until the end of its turn"
          notes.push(`${nm.name}: ${TRIG_WORDS.turnStart}${g.within ? `, within ${g.within} ft` : ''}${a.ext.saveImmune ? '; a creature that saves is immune to it for the day' : ''} (War Table only).`);
        }
      }
      if (pool) { a.ext = Object.assign({}, a.ext, { resource: pool }); a._pool = pool; }
      if (a.type === 'heal' && a.tempHP) {
        const bite = e.text.match(/(?:hits?|touches?) (?:it|him|her|them|[A-Z][\w'-]+) with a melee attack takes? (\d+)(?:\s*\([^)]*\))? (\w+) damage/i);
        if (bite) a.ext = Object.assign({}, a.ext, { retaliate: { dmg: +bite[1], type: bite[2].toLowerCase() } });
      }
      // a hit that swallows at once, no grab first ("If the target is a Large or smaller creature, it must succeed on a DC 19 Dexterity saving throw or be
      // swallowed by the worm"): ext.onHit.swallow, the swallow's own fields with its save (docs/ai-v2.md "Fanmade statblocks, round 2")
      const swS = a.type === 'atk' && !a.useSaves && e.text.match(/[^.]*\bsaving throw or be swallowed\b/i), swV = swS && saveInfo(swS[0]);
      // (or with no save: "Hit: 3 (1d6) acid damage and the target is swallowed if it is Medium or smaller")
      const swN = !swS && a.type === 'atk' && !a.useSaves && !/\bgrappl/i.test(e.text) && e.text.match(/\bHit\s*:[^.]*\bis swallowed\b/i);
      if ((swV && swV.ab) || swN) {
        const s = readSwallow({ raw: e.raw, text: e.text.slice((swS || swN).index) }, nm, [a], notes);
        const sw = Object.assign(s.ext.swallow, swN ? {} : { dc: swV.dc, ab: swV.ab });
        if (!/\bcan have (?:only |up to )?\w+ (?:targets?|creatures?) swallowed|\bat a time\b/i.test(e.text)) sw.capacity = 6;      // (no limit is stated)
        a.ext.onHit = Object.assign({}, a.ext.onHit, { swallow: sw });
        notes.push(`${nm.name}: a ${sw.maxSize} or smaller creature it hits is swallowed${sw.dc ? ` on a failed DC ${sw.dc} save` : ''}, ${sw.digest} damage a round inside (War Table; a plain export has the hit alone).`);
      } else if (/swallow/i.test(low) && a.type === 'atk' && !a.ext.swallow) { const s = readSwallow(e, nm, parsedBySection.actions, notes, a); if (s) a = Object.assign(s, { actionSlot: a.actionSlot }); }
      // any entry that waits on another action this turn ("…can use this only if it used its Battle Roar this turn", "can't … unless it used X
      // this turn"): the trait word `used` as its precondition, the same one a Multiattack alternative gets (docs/ai-v2.md "Monsters that do weirder things", 1)
      const usedM = e.text.match(/\b(?:only (?:if|when|after)|unless) (?:it|the [\w'’-]+) (?:has )?(?:used|took) (?:its |the )?([A-Z][A-Za-z'’ -]*?)(?: action)?(?: earlier)? this turn\b/);
      if (usedM) {
        a.ext = Object.assign({}, a.ext, { req: ((a.ext && a.ext.req) || []).concat([{ used: usedM[1].trim() }]) });
        notes.push(`${nm.name}: only in a turn it used ${usedM[1].trim()} (War Table; the exported day has no such gate).`);
      }
      parsedBySection[sec].push(a);
      for (const b of alts) {     // the other attacks it may choose: the same slot, cost, use and move (one is picked each time)
        for (const k of ['actionSlot', '_src', '_cost', '_pool']) if (a[k] !== undefined) b[k] = a[k];
        if (a.freq !== b.freq && nm.freq !== 'at will') b.freq = a.freq;
        if (a.condition) b.condition = a.condition;
        const keep = {}; for (const k in (a.ext || {})) if (!(alt0.ext && k in alt0.ext)) keep[k] = a.ext[k];      // what the entry added (legMove, a pool, a cost)
        b.ext = Object.assign({}, b.ext, keep);
        parsedBySection[sec].push(b);
      }
      if (alts.length) notes.push(`${nm.name}: one option per attack it may make (${[a].concat(alts).map(x => x.name).join(', ')}).`);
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

  // "Each time X hits a creature that he has already hit this turn, the target takes an extra 9 (2d8)": an onHit trait behind hitBefore (docs/custom-mechanics.md G)
  for (const a of parsedBySection.actions) {
    if (!a._repeatHit) continue;
    const rx = a._repeatHit;
    h.ext.traits = h.ext.traits || []; h.ext.traitsV = 1;
    h.ext.traits.push({ name: a.name + ' (repeat hit)', when: 'onHit', if: [{ weapon: a.name }, { hitBefore: true }], do: [{ extraDamage: rx.type ? { dice: rx.dice, type: rx.type } : { dice: rx.dice } }] });
    notes.push(`${a.name}: +${rx.dice}${rx.type ? ' ' + rx.type : ''} on each hit against a creature it has already hit this turn (War Table; an export counts only the plain hit).`);
  }
  // "On a critical hit, the target takes an additional 9 (2d8) acid damage": an onHit trait behind crit (docs/ai-v2.md "Fanmade statblocks, round 3")
  for (const a of parsedBySection.actions) {
    if (!a._critHit) continue;
    const cx = a._critHit, inside = parsedBySection.actions.filter(x => /^Multiattack/.test(x.name) && x.name.indexOf(a.name) >= 0 && !(x.ext && x.ext.weapon === a.name)).map(x => ({ action: x.name }));
    h.ext.traits = h.ext.traits || []; h.ext.traitsV = 1;
    h.ext.traits.push({ name: a.name + ' (critical hit)', when: 'onHit', if: [{ crit: true }, inside.length ? { any: [{ weapon: a.name }].concat(inside) } : { weapon: a.name }], do: [{ extraDamage: cx.type ? { dice: cx.dice, type: cx.type } : { dice: cx.dice } }] });
    notes.push(`${a.name}: +${cx.dice}${cx.type ? ' ' + cx.type : ''} on a critical hit (War Table).`);
  }
  later.forEach(fn => fn(parsedBySection));
  h._gearNow = null;
  // an item's charges pay for what its entries made (docs/ai-v2.md "Statblocks with items")
  for (const sec in parsedBySection) for (const e of body[sec] || []) {
    const G = e._gear, en = G && G.pool && !G.spell ? nameAndUsage(e.raw).name : '';
    if (en) parsedBySection[sec].forEach(a => { if (a.name === en || a.name.indexOf(en + ' (') === 0) { a.ext = Object.assign({}, a.ext, { resource: G.pool }, G.cost > 1 ? { resourceCost: G.cost } : {}); a.freq = 'at will'; if (a.condition === 'not used yet') a.condition = 'default'; } });
  }
  // the known items it names (the item catalog), their weapons' magic, what an item's weapon does on a hit
  {
    if (byHand) parsedBySection.actions.push(...byHand.attacks);      // the creature's own attacks, for the item to work on (giveWriteUp)
    const weapons = parsedBySection.actions.filter(a => a.type === 'atk' && !a.useSaves);
    (h._gearBonus || []).forEach(({ G, n, hit, dmg }) => weapons.filter(a => (G.on ? a.name === G.on : sameWeapon(G.item, a) || (G.weapon && sameWeapon(G.weapon, a)))).forEach(a => {
      a.ext.magicWeapon = true;
      if (G.counted === false) { if (hit) a.toHit += n; if (dmg) { a.dpr = cleanDice(a.dpr + ' + ' + n); a._avg += n; } }
    }));
    (h._gearType || []).forEach(({ G, type }) => weapons.filter(a => (G.on ? a.name === G.on : sameWeapon(G.item, a) || (G.weapon && sameWeapon(G.weapon, a)))).forEach(a => {
      if (!a.ext.damageMix) a.ext.damageType = type;      // ("deal cold damage instead of piercing"; a mix is written out already)
    }));
    if (carried.length) applyNamed(h, carried, ownWords, weapons, spellCtx(h, flat), notes).forEach(a => {
      const sec = Object.keys(slotOf).find(k => slotOf[k] === a.actionSlot);
      if (sec) { a._avg = a._avg || (a.dpr ? avgDice(a.dpr) : 0); parsedBySection[sec].push(a); } else actions.push(a);
    });
    if (itemHit.length) itemHits(h, itemHit, weapons, notes);
    if (byHand) parsedBySection.actions = parsedBySection.actions.filter(a => byHand.attacks.indexOf(a) < 0);
  }
  // the options of an entry "as detailed below" (Roar): its pool, in order
  for (const sec in parsedBySection) for (const a of parsedBySection[sec]) {
    const op = optionOf[a.name];
    if (!op) continue;
    if (op.rc) { a.freq = JSON.parse(JSON.stringify(op.freq)); a.condition = 'not used yet'; a.ext = Object.assign({}, a.ext, { shareRc: { of: op.rc, rounds: op.rounds } }); continue; }
    a.freq = 'at will'; a.condition = 'default';
    a.ext = Object.assign({}, a.ext, { resource: op.pool });
    if (op.i >= 0) a.ext.inOrder = { pool: op.pool, i: op.i, of: op.of };
  }

  // multiattack: replace its component attacks with one routine
  const attackNames = parsedBySection.actions.filter(a => a.type === 'atk' && !a.useSaves).map(a => a.name);   // (for the charges, before a routine takes them in)
  let slot0 = parsedBySection.actions;
  // thrown weapons ("Melee or Ranged … reach 5 ft. or range 20/60 ft."): read as their melee swing, so a throw is its own option (below)
  const thrown = slot0.filter(a => a.type === 'atk' && !a.useSaves && a.actionSlot === 0 && a.freq === 'at will' && a._melee && a.ext.anyRange && (a._ranged || 0) > 10 && (a.ext.range || 5) <= 10);
  const taken = [];
  const headsM =flat.match(/\bhas (two|three|four|five|six|seven|eight|\d+) heads\b/i);
  for (const { e, label } of multis) {
    if (headsM) e._heads = isNaN(num(headsM[1])) ? 0 : num(headsM[1]);
    const others = slot0.filter(a => a.type !== 'atk' || a.useSaves);
    // (a second routine, "Multiattack 2: …", may use the attacks the first one took in)
    const ma = readMultiattack(e, slot0.concat(taken.filter(a => !slot0.includes(a))), notes, others, spellOut, nm => { const x = body.actions.find(y => nameAndUsage(y.raw).name === nm); return x ? x.text : ''; },
      spellbook ? spellbook.spells.filter(s => !s.level) : spellOut.filter(s => s.ext && s.ext.innateSpell && !s.ext.innateLevel && s.freq === 'at will' && !s.concentration));
    if (!ma) continue;
    if (ma.main.concat(...ma.alts).some(c => c.a.ext.distinct)) notes.push('Multiattack: an attack at several creatures at once is made at one of them when it is part of the routine.');
    const used = new Set(ma.main.map(c => c.a));
    const multi = comboAction('Multiattack', ma.main);
    multi.name = (label || 'Multiattack') + ' (' + ma.main.map(c => `${c.n} ${c.a.name}`).join(', ') + ')';
    // "If both claw attacks hit the same creature, the target is grappled (escape DC 17)": said, not dropped
    const bothM = e.text.match(/\bIf (?:both|all|two(?: or more)?|three|the first two)\b[^.]*\b(?:hits?|land)\b[^.]*(?:\.|$)/i);
    if (bothM && !/\binstead\b/i.test(bothM[0])) notes.push(`${label || 'Multiattack'}: "${bothM[0].trim()}" isn't modelled; each attack is played on its own.`);
    if (headsM && ma.main.length === 1 && /as many [A-Za-z' -]+? attacks as it has heads/i.test(e.text)) multi.ext.perHead = true;
    if (ma.swingAlt) { multi.ext.swingAlt = ma.swingAlt.slice(); notes.push(`${label || 'Multiattack'}: any swing can be ${ma.swingAlt.join(' or ')} instead (War Table: the AI picks swing by swing).`); }
    if (multi.ext.heldShot) notes.push(`${label || 'Multiattack'}: up to ${multi.ext.heldShot.max} ${multi.ext.heldShot.weapon} swings can be held (War Table).`);
    if (ma.steps && ma.steps.length) { multi.ext.steps = ma.steps; notes.push(`${label || 'Multiattack'} also uses ${ma.steps.map(s => (s.acts ? s.acts.join(' or ') : s.act) + (s.n > 1 ? ' ×' + s.n : '') + ' after ' + s.at + ' swing' + (s.at === 1 ? '' : 's')).join(', ')}, each turn it is ready (War Table).`); }      // one swing per living head (ext.heads; docs/custom-mechanics.md J)
    const optOut = label && e.text.match(/\bor\s+uses?\s+(?:its\s+)?([A-Z][\w' ]+?)(?:\s+once)?\s*\.?$/);
    if (optOut && !slot0.concat(spellOut).some(a => a.name.toLowerCase() === optOut[1].trim().toLowerCase())) notes.push(`${label}: the ${optOut[1].trim()} option isn't modelled; it always makes the attacks.`);
    const altActs = ma.alts.map((c, i) => { c.forEach(x => { if (!x.act) used.add(x.a); }); const x = comboAction('Multiattack' + (ma.alts.length > 1 ? ` ${i + 2}` : ' (alternative)'), c); x.name = 'Multiattack (' + c.map(y => `${y.n} ${y.a.name}`).join(', ') + ')'; x.ext.wtOnly = true; x._alt = true;
      if (c.steps) { x.ext.steps = c.steps; x.name = x.name.replace(/\)$/, ', then ' + c.steps.map(s => s.acts ? s.acts.join(' or ') : s.act).join(', ') + ')'); notes.push(`${label || 'Multiattack'} can instead make ${c.map(y => `${y.n} ${y.a.name}`).join(', ')} and then ${c.steps.map(s => s.acts ? s.acts.join(' or ') : s.act).join(', ')} in place of the rest (War Table: the AI's pick each turn).`); }
      return x; });
    // Frightful Presence & co. used as part of the routine: fire them before the fight starts
    ma.pre.forEach(p => { p.actionSlot = -3; p.condition = 'default'; p.freq = 'at will'; p._pre = true; });
    used.forEach(a => { if (!taken.includes(a)) taken.push(a); });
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
    // a routine of thrown weapons only ("two Javelin attacks"): the same routine thrown, at the weapons' short range (War Table)
    if (ma.main.length && ma.main.every(c => !c.act && thrown.includes(c.a))) {
      const x = comboAction('Multiattack (thrown)', Object.assign(ma.main.slice(), { ranged: true }));
      x.name = (label || 'Multiattack') + ' (' + ma.main.map(c => `${c.n} ${c.a.name}`).join(', ') + ', thrown)'; x.ext.wtOnly = true; x.ext.anyRange = true; x._alt = true;
      altActs.push(x);
    }
    slot0.push(multi, ...altActs, ...variants);
    if (ma.replace) notes.push('Multiattack can swap an attack for something else; only the attack routine is modelled.');
  }
  parsedBySection.actions = slot0;
  // Magic Weapons: every weapon attack it makes (ext.magicWeapon, read by typeMult's callers and gearWeapon in base.js)
  if (h._magicWeapons) for (const sec in parsedBySection) for (const a of parsedBySection[sec]) if (a.type === 'atk' && !a.useSaves) a.ext = Object.assign({}, a.ext, { magicWeapon: true });

  // a charge needs a hit with its attack: that weapon, or a Multiattack with it in; no such attack: any melee one
  for (const c of charges) {
    const stem = s => s.toLowerCase().replace(/s$/, '');
    const w = c.weapon && (attackNames.find(n => stem(n) === stem(c.weapon)) || attackNames.find(n => stem(n).indexOf(stem(c.weapon)) >= 0));
    if (!w) { if (c.weapon) notes.push(`${c.t.name}: no attack called ${c.weapon} was found, so any melee hit counts.`); c.t.if.push({ melee: true }); continue; }
    const multi = slot0.filter(a => /\(.*\)$| with /.test(a.name) && a.type === 'atk' && stem(a.name).indexOf(w.toLowerCase()) >= 0 && attackNames.indexOf(a.name) < 0);
    c.t.if.push(multi.length ? { any: [{ weapon: w }].concat(multi.map(a => ({ action: a.name }))) } : { weapon: w });
  }

  // references (docs/custom-mechanics.md D4): "X uses Y" copies Y, "X casts Z" the spell Z; Y's limited uses become a pool every copy spends from
  for (const r of refs) {
    const w = r.what.toLowerCase(), same = a => { const n = String(a.name || '').toLowerCase(); return n === w || n.indexOf(w + ' (') === 0; };
    const everywhere = actions.concat(...Object.keys(parsedBySection).map(k => parsedBySection[k]), spellOut);
    let src = null, spell = false;
    // "Soelma casts a spell from her staff of power": every spell the item gives, on the same charges
    const from = r.verb === 'casts' && ('casts ' + r.what).match(FROM_ITEM), of = from && from[1].toLowerCase();
    const held = of ? everywhere.filter(a => a.ext && a.ext.innateSpell && a.ext.item && a.actionSlot !== slotOf[r.sec] && (callName(a.ext.item).toLowerCase().indexOf(callName(of).toLowerCase()) >= 0)) : [];
    if (held.length) {
      held.forEach(x => {
        const a = JSON.parse(JSON.stringify(stripPriv(x)));
        delete a.id; Object.assign(a, { name: `${r.nm.name}: ${x.name.replace(/ \([^)]*\)$/, '')}`, actionSlot: slotOf[r.sec], _cost: r.nm.cost, _avg: x._avg, _melee: x._melee, _ranged: x._ranged });
        parsedBySection[r.sec].push(a);
      });
      notes.push(`${r.nm.name}: one option per spell of the item (${held.map(x => x.name.replace(/ \([^)]*\)$/, '')).join(', ')})${held[0].ext.resource ? ', on the same charges' : ''}.`);
      continue;
    }
    // "casts one spell from its Innate Spellcasting": each of those, sharing its uses
    const innate = of && /\binnate spellcasting\b/i.test(of) ? spellOut.filter(a => a.actionSlot === 0) : [];
    if (innate.length) { innate.forEach(x => refs.push(Object.assign({}, r, { verb: 'uses', what: x.name, nm: Object.assign({}, r.nm, { name: `${r.nm.name}: ${x.name}` }) }))); continue; }
    if (from) { notes.push(`${r.nm.name}: which spells ${from[1]} holds isn't in the statblock; left out.`); continue; }
    if (r.verb === 'casts') {
      const book = spellbook ? spellbook.spells.find(same) : null;
      if (book && book.level) { notes.push(`${r.nm.name}: casting ${r.what} out of turn spends a spell slot; not modelled, left out.`); continue; }
      src = book || spellOut.find(same) || null;
      const sd = !src && root.SpellData && root.SpellData[w];
      // a cantrip, or a leveled spell with its own uses ("Spiritual Weapon (2/Day)": cast on its own uses, no slot), or any spell of a creature that
      // has no spell slots to spend ("The giant casts the Misty Step spell": as often as the entry can be used)
      if (!src && sd && (!sd.L || r.nm.freq !== 'at will' || !spellbook)) src = spellAction(w, sd, spellCtx(h, flat), { freq: r.nm.freq !== 'at will' ? r.nm.freq : 'at will' });
      spell = !!src;
    } else src = everywhere.find(a => same(a) && a.actionSlot !== slotOf[r.sec]) || everywhere.find(same) || null;
    if (!src) { notes.push(`${r.nm.name}: no ${r.verb === 'casts' ? 'spell' : 'action'} called ${r.what} was found; left out.`); continue; }
    // "If it has a creature Charmed or Grappled, it uses X": only when X itself targets only such a creature (else the condition would be lost)
    if (r.ifHeld && !(src.ext && ['grappled', 'charmed', 'heldOrCharmed'].indexOf(src.ext.targetIf) >= 0)) { notes.push(`${r.nm.name}: its condition on a held or charmed creature isn't one ${src.name} keeps; left out.`); continue; }
    const a = JSON.parse(JSON.stringify(stripPriv(src)));
    if (r.heal) a.ext = Object.assign({}, a.ext, { selfHeal: r.heal });
    delete a.level; delete a.concentration; delete a.upcast; delete a.upcastTargets; delete a.id;
    Object.assign(a, { name: r.nm.name, actionSlot: slotOf[r.sec], condition: 'default', _cost: r.nm.cost, _avg: src._avg, _melee: src._melee, _ranged: src._ranged });
    a.ext = Object.assign({}, a.ext, spell ? { innateSpell: true } : {}, src.concentration ? { conc: true } : {}, r.trig ? { trig: r.trig } : {});
    if (r.trig) notes.push(`${r.nm.name}: ${TRIG_WORDS[r.trig.on] || r.trig.on} (War Table).`);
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

  // a spell on its list that is written out as an entry too ("fire bolt (see "Actions" below)"): the entry is the spell, once
  for (let i = spellOut.length - 1; i >= 0; i--) {
    const s = spellOut[i], n = s.name.toLowerCase(), own = s.ext && s.ext.innateSpell && Object.keys(parsedBySection).some(k => parsedBySection[k].some(a => a.actionSlot === s.actionSlot && a.name.toLowerCase() === n && a.type === s.type));
    if (own) { spellOut.splice(i, 1); notes.push(`${s.name}: on its spell list and written out as an entry; the entry is used.`); }
  }

  // assemble every slot
  const all =actions.concat(parsedBySection.actions, parsedBySection['bonus actions'], parsedBySection.reactions, parsedBySection['legendary actions'], parsedBySection['mythic actions'], parsedBySection['lair actions'], spellOut);
  // "The dragon can't take this action again until the start of its next turn": once between two of its turns (ext.legOnce, the entry's name;
  // every action made from the entry shares it: a spell it casts, the attacks of "one Claw or Tail attack")
  for (const sec of ['legendary actions', 'mythic actions']) for (const e of body[sec]) {
    if (!LEG_ONCE_SAYS.test(e.text)) continue;
    const en = nameAndUsage(e.raw).name, el = en.toLowerCase();
    all.filter(a => a.actionSlot === 2).forEach(a => { const n = a.name.toLowerCase(); if (n === el || n.indexOf(el + ' (') === 0 || n.slice(-el.length - 2) === '(' + el + ')') a.ext = Object.assign({}, a.ext, { legOnce: en }); });
    notes.push(`${en}: once between two of its turns (War Table).`);
  }
  // "The bulette spends 5 feet of movement to jump to …": the action needs that much movement left (ext.moveCost; none while Grappled or Restrained)
  for (const sec of ['actions', 'bonus actions']) for (const e of body[sec] || []) {
    const mc = /\bspends (\d+) feet of movement to (?:jump|leap|move)\b/i.exec(e.text);
    if (!mc) continue;
    const el = nameAndUsage(e.raw).name.toLowerCase();
    all.filter(a => { const n = a.name.toLowerCase(); return n === el || n.indexOf(el + ' (') === 0; }).forEach(a => { a.ext = Object.assign({}, a.ext, { moveCost: +mc[1] }); });
  }
  // a routine of several weapons, one of them named by a trait ("when it hits with its longsword"): its swings say whose they are
  const named = JSON.stringify(h.ext.traits || []).toLowerCase();
  all.forEach(a => { if (a._swings && a._swings.some(p => named.indexOf('"weapon":' + JSON.stringify(p.name).toLowerCase()) >= 0)) a.ext.swings = a._swings; });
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
  for (const [k, w] of [['resist', 'half'], ['immune', 'no'], ['vulnerable', 'double']])
    if (h.ext[k] && h.ext[k].indexOf('spells') >= 0) notes.push(`It takes ${w} damage from spells, whatever its type (War Table).`);
  // "Damage Resistances see Power of Gluttony below": the line points at a trait
  if (/\bsee [\w' -]+ (?:below|above)\b/i.test(h.resText || '')) notes.push('Its damage resistances point at a trait ("see … below"): what that trait adds isn\'t in the numbers unless its own note says so.');
  // passive self-buffs (Magic Resistance, resistances…) merge into one, so they all fit the two passive slots
  // (one with a condition of another kind stays a passive of its own: the Magic Resistance of one trait, the attackers' Disadvantage of a cloak)
  const passAll = all.filter(a => (a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'buff' && a.target === 'self' && a.buff && a.buff.duration === 'entire encounter' && !(a.ext && a.ext.wtSkip));
  const passCond = (passAll.find(a => a.buff.condition) || { buff: {} }).buff.condition, passBuffs = passAll.filter(a => !a.buff.condition || a.buff.condition === passCond);
  if (passBuffs.length > 1) {
    const merged = { name: passBuffs.map(a => a.name).join(' + '), actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0 } };
    passBuffs.forEach(a => { if (a.ext && a.ext.avgResist) merged.ext.avgResist = round1((merged.ext.avgResist || 1) * a.ext.avgResist); });
    const savers = passBuffs.filter(a => a.buff.condition === 'Saves with Advantage');
    if (savers.length && savers.every(a => a.ext && a.ext.vsMagic)) merged.ext.vsMagic = true;
    for (const a of passBuffs) for (const [k, v] of Object.entries(a.buff)) {
      if (k === 'duration') continue;
      if (k === 'damageTakenMultiplier' || k === 'damageMultiplier') merged.buff[k] = round1((merged.buff[k] || 1) * v);
      else if (k === 'condition') { if (!merged.buff.condition) merged.buff.condition = v; else if (merged.buff.condition !== v) notes.push(`"${a.name}" (${v}) couldn't be combined with ${merged.buff.condition}; dropped.`); }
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
    const isDefault = a => a.condition === 'default' && a.freq === 'at will' && !(a.ext && (a.ext.wtOnly || a.ext.swallow || a.ext.onlyIfEnemiesSurprised || a.ext.resource));     // one that spends a pool is never always on
    const defs = list.filter(isDefault);
    if (defs.length > 1) {
      // keep the hardest-hitting option as the exported default; the rest stay War Table alternatives
      const worth = a => (a._avg || 0) * (a.useSaves || a.type !== 'atk' ? 1 : (a.targets || 1) > 1 && a.name.startsWith('Multiattack') ? 1 : (a.targets || 1)) * (a._melee ? 1.3 : 1);
      const keep = defs.slice().sort((p, q) => worth(q) - worth(p))[0];
      defs.forEach(a => { if (a !== keep) { a.ext.wtOnly = true; if (a._ranged && keep._melee) a.ext.range = a._ranged; } });
    }
    // a thrown weapon with no ranged use left (the Guard's lone Spear, or one a Multiattack takes in as a melee swing): one throw at its short range,
    // beside the melee swing, which keeps the reach and the opportunity attacks (War Table; a weapon left beside a routine or a better default is a throw already)
    if (slot === 0) for (const a of thrown) {
      if (list.some(b => (b.name === a.name || (b._alt && b.name.indexOf(a.name + ', thrown)') >= 0)) && (b.ext.range || 5) > 10)) continue;
      const c = Object.assign(JSON.parse(JSON.stringify(stripPriv(a))), { name: a.name + ' (thrown)', _avg: a._avg, _melee: a._melee, _ranged: a._ranged });
      c.ext.range = a._ranged; c.ext.wtOnly = true;
      list.push(c);
    }
    const rank = a => a.ext.swallow ? 0 : a._below ? 6 : a.condition !== 'default' ? (a.freq && a.freq.reset === 'recharge' ? 1 : 2) : isDefault(a) ? 4 : a._alt ? 4.5 : a.ext.wtOnly ? 5 : 3;   // a whole routine with other weapons beats one swing
    list = list.map((a, i) => ({ a, i })).sort((p, q) => rank(p.a) - rank(q.a) || p.i - q.i).map(x => x.a);
    out.push(...list);
  }
  const lam = flat.match(/(?:can take|gets?|has|have) (\d+) legendary action(?:s|\(s\))|Legendary Action Uses:\s*(\d+)/i);
  if (lam) h.ext.legendaryActions = +(lam[1] || lam[2]);
  const mon = { name: h.name, type: h.type, cr: h.cr, src: 'Custom', count: 1, hp: h.hp, AC: h.AC, saveBonus: h.saveBonus, ext: h.ext, actions: out.map(stripPriv) };
  if (spellbook) mon.ext.spellbook = spellbook;
  // nothing to attack with: the statblock's own doing when every entry was accounted for (Seahorse, Shrieker Fungus), else something was lost
  if (!mon.actions.length && !spellbook) {
    const accounted = notes.some(x => /has no effect in a fight|is flavour text|is movement only/.test(x)) && !notes.some(x => /left out|isn't modelled|not modelled/.test(x));
    notes.push(accounted ? 'Its statblock gives it nothing to attack with.' : 'No usable actions found — add them in the editor.');
  }
  if (!parsedBySection['lair actions'].length && /lair action/i.test(flat)) notes.push('Lair actions found but none could be converted.');
  if (foldedIn.length) notes.push('Extra save-for-damage on hits is folded into the hit damage at its usual success rate.');
  sayMissed(mon, body, notes, foldedIn);
  if (gifts.length) {
    gearNotes(gifts, body, notes);
    gifts.forEach(g => {
      // an entry's number says nothing when no other action has the item's name; charges nothing reads are no pool
      mon.actions.forEach(a => { const n = a.name.replace(/, \d+$/, ''); if (n !== a.name && n.indexOf(g.name) === 0 && !mon.actions.some(b => b !== a && b.name.replace(/, \d+$/, '') === n)) a.name = n; });
      const R = mon.ext.resources;
      if (g.pool && R && R[g.pool.name] && JSON.stringify([mon.actions, mon.ext.traits || [], mon.ext.spellbook || []]).indexOf('"resource":' + JSON.stringify(g.pool.name)) < 0) { delete R[g.pool.name]; if (!Object.keys(R).length) delete mon.ext.resources; }
    });
  }
  mon._notes = notes;
  if (byHand) mon._hand = { bonus: h._gearBonus || [], spell: h._gearSpell || null };
  return mon;
}
/* ---------- an item given to a creature by hand (docs/ai-v2.md "Statblocks with items") ----------
   the weapons its attacks are made with: a lone attack's name, a routine's parts ("Multiattack (2 Longsword, 1 Dagger)") */
const plainName = s => String(s || '').replace(/ \(L\d\)$/, '').trim();
function routineParts(a) {
  if (a.ext && a.ext.weapon) return [{ n: a.targets || 1, name: a.ext.weapon }];
  const m = String(a.name).match(/\((\d+ [^()]+(?:\([^()]*\)[^()]*)*)\)$/);
  const ps = m ? m[1].split(/, (?:then )?(?=\d)/).map(x => x.match(/^(\d+) ([^,]+)/)).filter(Boolean).map(x => ({ n: +x[1], name: x[2].trim() })) : [];
  return ps.length ? ps : [{ n: a.targets || 1, name: plainName(a.name) }];
}
const swung = c => (c.actions || []).filter(a => a.type === 'atk' && !a.useSaves && !(a.ext && (a.ext.innateSpell || a.ext.darts)));
function weaponsOf(c) {
  const out = [];
  swung(c).forEach(a => routineParts(a).forEach(p => { if (!out.some(n => n.toLowerCase() === p.name.toLowerCase())) out.push(p.name); }));
  return out;
}
/* item: its write-up as text (the name on a line of its own first), or { name, meta, text }. Read on a stand-in with the creature's numbers, once with it and once
   without; what differs is put on the creature, bonuses too. opts.weapon: the attack a weapon goes on (weaponsOf), else its first melee one.
   Returns { ok, name, notes } */
function giveWriteUp(c, item, opts) {
  opts = opts || {};
  let it = item;
  if (typeof item === 'string') {
    const ls = item.replace(/\r/g, '').split('\n').filter(l => l.trim());
    if (ls.length < 2) return { ok: false, name: '', notes: ['An item\'s write-up starts with its name on a line of its own, then what it does.'] };
    const cut = cutItems('-\n' + ls.join('\n')).items;
    if (cut.length > 1) return { ok: false, name: '', notes: [`That is ${cut.length} items (${cut.map(x => x.name).join(', ')}): give them one at a time.`] };
    it = cut[0] || { name: ls[0].replace(/[*_#]/g, '').trim(), meta: 'Wondrous item', text: ls.slice(1).join('\n') };
  }
  const ext = c.ext = c.ext || {}, have = ext.items || [], name = it.name, SR = root.SheetReader;
  if (have.some(x => x.toLowerCase() === name.toLowerCase())) return { ok: false, name, notes: [`${name}: it already has it.`] };
  const attuned = n => { const s = typeof SRD_ITEMS !== 'undefined' && SRD_ITEMS.find(x => x.name.toLowerCase() === n.toLowerCase()), d = SR && SR.itemDef(n); return !!((s && /attunement/i.test(s.meta)) || (d && d.attune)); };
  if (c.class && /attunement/i.test(it.meta) && have.filter(attuned).length >= 3) return { ok: false, name, notes: [`${name}: it is attuned to three items already (2024: at most three).`] };
  // the stand-in: the creature's numbers, and one attack for each of its weapons
  const sv = ext.saves || {}, lvl = (c.class && +c.class.level) || 0, cr = c.cr !== undefined && /^\d+(?:\/\d+)?$/.test(String(c.cr)) ? String(c.cr) : String(Math.max(1, lvl));
  const md = { dex: Math.min(...[sv.dex, ext.initBonus].filter(x => typeof x === 'number').concat(typeof sv.dex === 'number' || typeof ext.initBonus === 'number' ? [] : [0])) };
  const score = k => 10 + 2 * (md[k] !== undefined ? md[k] : sv[k] || 0), sign = n => (n < 0 ? '' : '+') + n;
  const block = [String(c.name || 'Creature').replace(/\n/g, ' '), `${ext.size || 'Medium'} ${c.type || 'humanoid'}`, `Armor Class ${c.AC}`, `Hit Points ${c.hp}`, `Speed ${ext.speed || 30} ft.${ext.fly ? `, fly ${ext.fly} ft.` : ''}`,
    ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k => `${k.toUpperCase()} ${score(k)} (${sign((score(k) - 10) / 2)})`).join(' '),
    'Saving Throws ' + ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k => cap(k) + ' ' + sign(sv[k] || 0)).join(', '), `Challenge ${cr}`].join('\n');
  const own = swung(c), names = weaponsOf(c);
  const made = () => names.map(n => {
    const single = own.find(a => plainName(a.name).toLowerCase() === n.toLowerCase()), a = single || own.find(x => routineParts(x).some(p => p.name.toLowerCase() === n.toLowerCase()));
    return { name: n, actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(a.dpr), toHit: a.toHit, target: a.target, ext: { range: (a.ext && a.ext.range) || 5 }, _avg: avgDice(String(a.dpr)) };
  });
  const pick = names.find(n => n.toLowerCase() === String(opts.weapon || '').toLowerCase()) || (made().find(a => a.ext.range <= 10) || made()[0] || {}).name;
  const book = ((ext.spellbook && ext.spellbook.spells) || []).concat((c.actions || []).filter(a => a.ext && a.ext.innateSpell)), top = list => list.length ? Math.max(...list) : 0;
  const pb = lvl ? Math.ceil(lvl / 4) + 1 : 2 + Math.floor(Math.max(0, (+cr || 1) - 1) / 4), best = top(['int', 'wis', 'cha'].map(k => sv[k] || 0));
  const dc = top(book.map(s => s.useSaves ? s.toHit : s.type === 'debuff' ? s.saveDC : 0).filter(n => typeof n === 'number' && n < 50)) || 8 + pb + best;
  const atk = top(book.filter(s => s.type === 'atk' && !s.useSaves && typeof s.toHit === 'number' && s.toHit < 50).map(s => s.toHit)) || dc - 8, L = lvl || Math.max(1, +cr || 1);
  const ctx = { dc, atk, mod: Math.max(0, dc - 8 - pb), lvl: L, cantripDice: L >= 17 ? 4 : L >= 11 ? 3 : L >= 5 ? 2 : 1 };
  const hand = () => ({ attacks: made(), ctx, hit: own.length ? sign(own[0].toHit) : sign(pb + (sv.str || 0)) });
  const h1 = hand(), base = parseOne(block, [], hand()), got = parseOne(block, [Object.assign({}, it, { on: pick })], h1);
  const said = base._notes.slice(), notes = got._notes.filter(n => { const i = said.indexOf(n); if (i < 0) return true; said.splice(i, 1); return false; }).filter(n => !/^(?:Its statblock gives it nothing to attack with|No usable actions found)/.test(n));   // (said of the stand-in, not of the creature)
  let did = 0;
  // its own actions: beside what the creature has, never a second always-on default
  for (const a of got.actions) {
    if (base.actions.some(b => b.name === a.name)) continue;
    const same = c.actions.filter(b => b.actionSlot === a.actionSlot);
    a.ext = a.ext || {};
    if (a.actionSlot === 5 && same.length) { a.actionSlot = 6; if (c.actions.some(b => b.actionSlot === 6)) a.ext.wtOnly = true; }
    else if (a.freq === 'at will' && a.condition === 'default' && !a.ext.resource && same.length) a.ext.wtOnly = true;
    // (what has a use limit goes before the creature's every-round default)
    const at = a.ext.wtOnly || a.actionSlot > 4 ? -1 : c.actions.findIndex(b => b.actionSlot === a.actionSlot && b.freq === 'at will' && b.condition === 'default' && !(b.ext && b.ext.resource));
    if (at < 0) c.actions.push(a); else c.actions.splice(at, 0, a);
    did++;
  }
  // the attacks made with the weapon it went on: that attack, its copies (the same numbers), and its swings in a routine
  const hit0 = made().find(a => a.name === pick), hit1 = h1.attacks.find(a => a.name === pick);
  if (hit0) {
    const up = hit1.toHit - hit0.toHit, B = got._hand.bonus.filter(b => b.G.counted === false && b.dmg).reduce((s, b) => s + b.n, 0), magic = !!hit1.ext.magicWeapon, slay = hit1.ext.slay, kind = hit1.ext.damageType;
    const like = a => a.toHit === hit0.toHit && String(a.dpr) === hit0.dpr && ((a.ext && a.ext.range) || 5) === hit0.ext.range;
    const alias = [], plus = d => { const f = String(d).match(/^(.*d\d+(?: \+ [^+]*d\d+)*) ([+-]) (\d+)$/), t = f ? +(f[2] + f[3]) + B : 0; return typeof d === 'number' ? d + B : !B ? d : f ? f[1] + (t ? (t < 0 ? ' - ' : ' + ') + Math.abs(t) : '') : cleanDice(d + ' + ' + B); }, traits = got.ext.traits || [];
    own.map(a => ({ a, parts: routineParts(a), eq: like(a) })).forEach(({ a, parts, eq }) => {
      const mine = parts.filter(p => p.name.toLowerCase() === pick.toLowerCase()), n = mine.reduce((s, p) => s + p.n, 0), all = parts.reduce((s, p) => s + p.n, 0);
      a.ext = a.ext || {};
      if (n === all || (eq && parts.length === 1)) {
        if (up) a.toHit += up;
        if (B) { a.dpr = plus(a.dpr); if (a.ext.wtDpr) a.ext.wtDpr = plus(a.ext.wtDpr); (a.ext.seq || []).forEach(s => { s.dpr = plus(s.dpr); }); }
        if (up) (a.ext.seq || []).forEach(s => { if (typeof s.toHit === 'number') s.toHit += up; });
        if (magic) a.ext.magicWeapon = true;
        if (slay) a.ext.slay = slay;
        if (kind && !a.ext.damageMix) a.ext.damageType = kind;
        if (n !== all) alias.push(plainName(a.name));
      } else if (n) {
        if (a.ext.seq) { let at = 0; parts.forEach(p => { for (let i = 0; i < p.n; i++, at++) if (mine.indexOf(p) >= 0 && a.ext.seq[at]) { a.ext.seq[at].toHit += up; a.ext.seq[at].dpr = plus(a.ext.seq[at].dpr); } }); }
        if (B) a.dpr = typeof a.dpr === 'number' || /^[\d.]+$/.test(String(a.dpr)) ? round1(+a.dpr + B * n / all) : cleanDice(a.dpr + ' + ' + Math.round(B * n / all));
        a.toHit = Math.round(a.toHit + up * n / all);
        if (JSON.stringify(traits).indexOf('"weapon":' + JSON.stringify(pick)) >= 0) a.ext.swings = parts;
      }
    });
    if (alias.length) traits.forEach(t => (t.if || []).forEach((w, i) => { if (w.weapon === pick) t.if[i] = { any: [pick].concat(alias).map(n => ({ weapon: n })) }; }));
    if (up || B || magic || slay || kind) did++;
  }
  // spell attacks and save DC
  const sp = got._hand.spell;
  if (sp) { book.forEach(s => {
    if (sp.dc && s.useSaves && typeof s.toHit === 'number' && s.toHit < 50) s.toHit += sp.n;
    if (sp.dc && s.type === 'debuff' && typeof s.saveDC === 'number' && s.saveDC < 50) s.saveDC += sp.n;
    if (sp.atk && s.type === 'atk' && !s.useSaves && typeof s.toHit === 'number' && s.toHit < 50) s.toHit += sp.n;
  }); if (book.length) did++; else notes.push(`${name}: it has no spells for the bonus to work on.`); }
  // AC, saves, speed, resistances, traits, pools: what the stand-in has with the item and not without it
  if (got.AC !== base.AC) { c.AC += got.AC - base.AC; did++; }
  for (const k in got.ext) {
    const v = got.ext[k], b = base.ext[k];
    if (JSON.stringify(v) === JSON.stringify(b) || k === 'traitsV') continue;
    if (k === 'resources') continue;
    did++;
    if (k === 'traits') { ext.traits = (ext.traits || []).concat(v); ext.traitsV = 1; }
    else if (k === 'saves') { let up = 0; ext.saves = ext.saves || {}; for (const s in v) { ext.saves[s] = (ext.saves[s] || 0) + v[s] - b[s]; up += v[s] - b[s]; } c.saveBonus = round1((c.saveBonus || 0) + up / 6); }
    else if (Array.isArray(v)) { const old = Array.isArray(ext[k]) ? ext[k] : ext[k] ? [ext[k]] : []; ext[k] = old.concat(v.filter(x => !old.some(y => JSON.stringify(y) === JSON.stringify(x)))); }
    else if (typeof v === 'number' && typeof ext[k] === 'number') ext[k] = Math.max(ext[k], v);
    else ext[k] = v;
  }
  if (did && got.ext.resources) ext.resources = Object.assign({}, got.ext.resources, ext.resources || {});
  if (did) ext.items = have.concat([name]);
  return { ok: did > 0, name, notes };
}
/* nothing is dropped in silence (docs/ai-v2.md "Fanmade statblocks, round 2"): once everything is read, each entry's damage dice, save DCs and conditions are
   looked for in what was made of it (its actions, traits, the routine that took it in) and in the notes about it; what is in neither is named here. An entry
   nothing mentions at all is named whole */
const MISS_COND = ['blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];
const MISS_RE = MISS_COND.map(c => [c, new RegExp('\\b(?:be|is|become|becomes|are|also|knocked|and|or) ' + c + '\\b(?! (?:by|creature|target|humanoid)\\b)')]);
const COND_KEYS = { prone: /prone/, charmed: /charm/, grappled: /grappl/, restrained: /restrain/, unconscious: /unconscious|thenon/ };
/* clauses that say when, or against what: not what the entry does */
const MISS_SKIP = /\b(?:freed (?:of|from)|can't (?:cause|make))\b[^.]*|\bthat ha(?:s|ve) the [^.:;]*? condition\b|\b(?:if|while|when|whenever|unless|against|until|immune|immunity|ends? (?:the|any|one)|advantage on|can't be|cannot be|already|that is|that are|who is|who are|creatures? is|causing)\b[^.,;]*/g;
/* what an entry can say with no dice, DC or condition: [the words, what would show that it was built or already noted (in the entry's own actions, traits and
   notes, lower case), how the note calls it] */
const SAY_RULES = [
  [/\b(?:can(?:'|’)t|cannot|can not) (?:take|use|make) (?:any )?(?:a )?reactions?\b|\bloses? (?:its|their|the use of its) reactions?\b/i, /react|incapac|stunn|paraly|unconsc|confus|slowed/, 'that the target can\'t take reactions'],
  [/\b(?:can(?:'|’)t|cannot|can not) regain (?:any )?hit points\b/i, /noheal|regain|heal/, 'that the target can\'t regain hit points'],
  [/\b(?:speeds?|movement) (?:is |are |becomes? )?(?:reduced|halved|decreases?|0\b)|\breduc(?:es?|ing) (?:its|the target's|their|the creature's|that creature's) (?:movement )?speed\b/i, /speed|slow|restrain|grappl|paraly|stunn|petrif|movecost|swallow/, 'the loss of speed'],
  [/\bhit point maximum (?:is |are )?(?:also )?(?:reduced|decreases?)|\breduc(?:es?|ing) (?:its|the target's|their|the creature's) (?:hit point maximum|maximum hit points)/i, /drain|maximum|maxhp/, 'the loss of hit point maximum'],
  [/\bdisadvantage on (?:all |any |its |the next |its next )?(?:[a-z]+ )?(?:attack|weapon)|\battacks? (?:rolls? )?(?:are|is|be) made with disadvantage/i, /disadvantage|poison|fright|restrain|blind|prone|"dis(?!tinct)|atkpen|invisib/, 'the Disadvantage on attack rolls'],
  [/\bdisadvantage on (?:all |any |its |the next |its next )?(?:[a-z]+(?:,? (?:and|or) [a-z]+)? )?(?:saving throws?|saves?)\b/i, /disadvantage|restrain|savedis|slow|save/, 'the Disadvantage on saving throws'],
  [/\badvantage on (?:all |any |its |the next |its next |the )?(?:[a-z]+ )?(?:attack|weapon)/i, /advantage|"adv|advon|advonce|invisib|prone|restrain|blind|stunn|paraly/, 'the Advantage on attack rolls'],
  [/\btemporary hit points\b/i, /temp/, 'the temporary hit points'],
  [/\b(?:it|he|she|they|the [\w'’-]+) (?:also )?regains? (?:\d+|a number of|an amount of|half|all|hit points|that many)\b(?! spell)/i, /heal|regain|drain|absorb|steal|regen/, 'the hit points it regains'],
  [/(?!^thrown\b)\b(?:pushed|knocked back|knocks? [\w ]{0,20}back|hurled|flung|thrown|pulled|dragged|(?:pushes|hurls|flings|pulls|drags) (?:the target|the creature|that creature|them|him|her)) (?!at\b)[^.]{0,40}?\d+ (?:feet|ft)/i, /push|pull|throw|thrown|drag|hurl|reel|fling/, 'the forced movement'],
  [/\b(?:can(?:'|’)t|cannot|can not) (?:take (?:any )?(?:actions|bonus actions)|cast (?:any )?spells)\b/i, /incapac|nospells|stunn|paraly|unconsc|swallow|petrif|silen|shape|polymorph|confus|cast|animat|summon/, 'what the target can\'t do'],
  [/\b(?:it|he|she|they|the [\w'’-]+) (?:can |may |magically |immediately |then )*teleports?\b/i, /teleport|hop|banish/, 'the teleport'],
  [/\bdifficult terrain\b/i, /rough|terrain|difficult/, 'the difficult terrain'],
  [/\bdrops? (?:whatever|what|everything|anything|an? (?:item|object|weapon)|one (?:item|object)|(?:its|their) (?:weapon|held))\b/i, /drop|disarm|holding/, 'that the target drops what it holds'],
  [/\b(?:gains?|has|have) (?:resistance|vulnerability|immunity) to\b/i, /resist|vulnerab|immun|damagemult|damagetaken/, 'the change to its resistances'],
  [/\b(?:has|have|gains?|and|with) (?:resistance|vulnerability) to all (?:types of )?damage\b/i, /resist|vulnerab|damagemult|damagetaken/, 'the change to what damage does to the target'],
  [/\bmakes? (?:one|a|an|two) [^.,]{0,40}?\battacks? with advantage\b/i, /advon|"adv|with advantage(?!")|advantage on/, 'the Advantage on the attack'],
  [/\brolls? a d\d+ to (?:determine|decide|see) what\b/i, /confus/, 'what the die decides the target does'],
  [/\b(?:strength|dexterity|constitution|intelligence|wisdom|charisma) score is (?:reduced|lowered|decreased)\b/i, /score/, 'the loss of ability score'],
  [/\b(?:is|are) (?:also )?(?:freed|cured|healed) (?:of|from) (?:any|all|one|every)\b/i, /"cure"|cures?\b/, 'the conditions it ends'],
  [/\bexpends? (?:one|an?|two) (?:[\w'-]+ )?(?:die|dice)\b/i, /"resource"|the die it costs/, 'the die it costs'],
  [/\bcreates? an? [\w ]*?(?:elemental|weird|zombie|skeleton|shadow|specter|ghoul|golem)\b/i, /summon|creates|rises/, 'the creature it makes'],
  [/\bends? (?:its|their) turn more than \d+ (?:feet|ft) (?:away )?from\b[^.]*\brepeat\b/i, /more than \d+ f/, 'how far away it must be to repeat the save'],
  [/\b(?:suffers? any harm|is harmed|takes any damage)\b[^.]*\brepeat the sav/i, /harm|endsondamage|damaged/, 'that harm lets the target repeat the save'],
  [/\bmakes? (?:one|an|another) [\w ]*?attack against (?:it|the target|that creature) as a bonus action\b/i, /bonus attack|as a bonus action/, 'the bonus attack'],
  [/\b(?:catch(?:es)?|(?:is|are) set on|bursts? into) (?:fire|flames)\b|\bignites?\b/i, /burn|fire|dot|ignit/, 'the burning'],
  [/\b(?:-\s?\d+|\d+) penalty to (?:its |their )?(?:AC|attack rolls|damage rolls|saving throws)|\bAC (?:is |are )?reduced by\b|\breduces? (?:its|the target's) AC\b/i, /"ac"|corrode|penalt|"tohit"|"save"|atkpen| ac\b/, 'the penalty it gives'],
  [/\bloses? (?:a|one|its|any|\d+) [^.]{0,30}?\bspell slots?\b|\bexpends? [^.]{0,30}?\bspell slots?\b[^.]*\bwith no effect\b/i, /spell ?slots?/, 'the lost spell slots'],
  [/\b(?:its|his|her|their) (?:\w+ )?recharges?\b|\brecharges? (?:its|his|her|their)\b|\bregains? (?:all|one|any|an?) (?:of (?:its|his|her|their) )?(?:expended|spent)\b/i, /recharge|regain|spent|expended|uses?\b/, 'the uses it gets back'],
  [/\beither (?:an? )?action or (?:an? )?bonus action\b[^.]*\b(?:not both|but not)\b/i, /slowed|oneact/, 'that the target must choose between an action and a bonus action'],
  [/\bto use this (?:action|ability|feature|reaction)[^.]*\btakes? \d+/i, /deals itself|costs it/, 'the damage it takes to use it'],
  [/\b(?:expends?|spends?|consumes?) (?:one|an?|two|\d) (?:[\w'-]+ )?souls?\b/i, /souls? (?:it|he|she|they)? ?(?:costs?|spends?)/, 'the souls it costs'],
  [/\bexpends? (?:one|an?|two|\d) (?:[\w'-]+ )?spell slots?\b/i, /spell ?slots?/, 'the spell slot it costs'],
  [/\b(?:can(?:'|’)t|cannot|can not) be used (?:if|while|when|unless)\b/i, /only against|"targetif"|only while/, 'when it can\'t be used'],
  [/\b(?:attack rolls?|attacks) (?:made )?against (?:itself|himself|herself|it|him|her) (?:has|have|are made with|gains?) advantage\b/i, /advantage|reckless/, 'the Advantage its enemies get'],
  [/\b(?:attack rolls?|attacks) against (?:it|the target|that creature|the creature|him|her|them) (?:has|have|are made with|gains?) advantage\b/i, /advantage|prone|restrain|blind|stunn|paraly|unconsc|petrif|"grantsadv|glow/, 'the Advantage against the target'],
];
/* words in those entries that are about something else: what it is immune to, what ends or prevents an effect, saves and checks against something */
const SAY_SKIP = /\b(?:advantage|disadvantage) on (?:all |any )?(?:[\w-]+ ){0,3}(?:\([^)]*\) ?)?(?:ability )?checks?\b|\b(?:immune|immunity) to[^.;]*|\b(?:unless|even if|instead of|rather than|without|doesn['’]t (?:have|suffer|impose)|don['’]t (?:have|suffer)|does not (?:have|suffer)|can['’]t (?:have|be)|ignor(?:es?|ing))\b[^.,;]*/gi;
const DISEASE_RE = /\b(?:or|and|must|to|it|target|creature) (?:also )?contracts? (?!with)(?:a |an |the )?[A-Za-z' ]*?(?:fever|plague|rot|disease|pox|sickness|curse|blight|flu|lycanthropy)?\b|\b(?:becomes?|be|is) (?:diseased|infected|infested)\b/;
/* what an entry's "regains any expended uses of its songs" gives back (a.ext.refresh, or an attack's onHit.refresh), as names of its limited actions and pools: one of
   that name, else every one with that word in its name ("songs": Song of Rust, Drowning Song), Legendary Resistance, or all of them ("its abilities");
   what matches nothing is said */
function refreshNames(h, acts, a, hit, notes) {
  const R = hit ? a.ext.onHit.refresh : a.ext.refresh, names = [], none = [];
  const flatN = s => String(s || '').toLowerCase().replace(/’/g, "'").replace(/ \(l\d\)$/, '').trim(), one = s => s.replace(/(?:es|s)$/, '');
  const lim = [];
  for (const k in acts) for (const x of acts[k] || []) if (x !== a && x && !/^at will$/.test(typeof x.freq === 'string' ? x.freq : '')) lim.push(x.name); else if (x !== a && x && x.ext && x.ext.resource) lim.push(x.ext.resource);
  for (const k in (h.ext && h.ext.resources) || {}) lim.push(k);
  for (const w0 of R.what) {
    const w = flatN(w0);
    if (/^legendary resist/.test(w) && h.ext.legendaryResistance) { names.push('Legendary Resistance'); continue; }
    if (/^(?:abilit(?:y|ies)|actions?|features?|powers?|limited abilities|other abilities)$/.test(w) && lim.length) { names.push.apply(names, lim); continue; }
    let got = lim.filter(x => flatN(x) === w || one(flatN(x)) === one(w));
    if (!got.length) { const re = new RegExp('\\b' + one(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:s|es)?\\b'); got = lim.filter(x => re.test(flatN(x))); }
    if (got.length) names.push.apply(names, got); else none.push(w0);
  }
  const uniq = names.filter((x, i) => names.indexOf(x) === i);
  if (uniq.length) { R.what = uniq; notes.push(`${a.name}: ${hit ? 'a hit gives it back' : 'it gets back'} ${R.n ? (R.n === 1 ? 'one use' : R.n + ' uses') : 'every use'} of ${uniq.join(', ')} (War Table only).`); }
  else if (hit) delete a.ext.onHit.refresh;
  else delete a.ext.refresh;
  if (none.length) notes.push(`${a.name}: it regains uses of "${none.join('", "')}", but nothing of that name with limited uses was found in the statblock.`);
}
function sayMissed(mon, body, notes, folded) {
  const secs = [['traits', 'Trait'], ['actions', 'Action'], ['bonus actions', 'Bonus action'], ['reactions', 'Reaction'], ['legendary actions', 'Legendary action'], ['lair actions', 'Lair action'], ['mythic actions', 'Mythic action']];
  const flat = s => String(s).toLowerCase().replace(/\s+/g, ''), all = JSON.stringify(mon).toLowerCase(), said = notes.join('\n').toLowerCase();
  const TR = mon.ext.traits || [];
  for (const [sec, word] of secs) for (const e of body[sec] || []) {
    const nm = nameAndUsage(e.raw).name, low = nm.toLowerCase();
    if (!low || /spellcasting|psionics|^multiattack|^legendary (?:resist|action)/.test(low)) continue;
    const about = notes.filter(n => n.toLowerCase().indexOf(low) >= 0).join('\n').toLowerCase();
    if (/isn't modelled|not modelled|left out|not read|no effect in a fight|flavour|nothing to model/.test(about)) continue;
    const got = mon.actions.filter(a => { const an = a.name.toLowerCase(); return an.indexOf(low) >= 0 || low.indexOf(an) >= 0; }), tr = TR.filter(t => t.name && t.name.toLowerCase().indexOf(low) >= 0);
    // nothing made of it and no word about it anywhere
    // (an entry that casts a spell is told by the notes on the spell)
    if (!got.length && !tr.length && !about && !/\bcasts?\b/i.test(e.text) && all.indexOf(low) < 0 && all.indexOf(low.replace(/[^a-z]/g, '')) < 0) {
      if (/\d|\bdc\b|advantage|resist|immun|saving throw|hit points|damage|attack|condition|speed|reaction|bonus action|terrain|movement|\bturns?\b|\bdies\b/i.test(e.text)) notes.push(`${word} "${nm}" isn't modelled.`);
      else notes.push(`"${nm}" is flavour text; nothing to model.`);
      continue;
    }
    // an entry that only casts a spell nothing was made of ("The hag casts Disguise Self …"): which spell, and whether it would matter
    if (!got.length && !tr.length && !about && /\bcasts?\b/i.test(e.text)) {
      const known = Object.keys(root.SpellData || {}).concat(root.SpellNoCombat || [], Object.keys(root.SpellUnmodelled || {}), Object.keys(root.SpellOutOfFight || {}));
      const low2 = e.text.toLowerCase().replace(/’/g, "'"), sp = known.filter(n => new RegExp("\\bcasts? [^.]*\\b" + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(low2)).sort((p, q) => q.length - p.length)[0];
      if (sp && (said.indexOf(sp) >= 0 || all.indexOf(sp) >= 0)) continue;
      const idle = sp && ((root.SpellNoCombat || []).indexOf(sp) >= 0 || (root.SpellOutOfFight || {})[sp]);
      notes.push(idle ? `"${nm}" casts ${sp}, which has no effect in a fight; nothing to model.` : `${word} "${nm}"${sp ? ` (it casts ${sp})` : ''} isn't modelled.`);
      continue;
    }
    const text = e.text.toLowerCase(), hitAt =text.search(/\b(?:hit(?: or miss)?|failure)\s*:/), does = (hitAt >= 0 ? text.slice(hitAt) : text).replace(MISS_SKIP, ' ');      // (before "Hit:" is who it can be aimed at)
    const inHit = folded.indexOf(low) >= 0;      // its save's damage is in the hit's average (said in the notes)
    // (a lowered score is not a loss of hit points: "drain" is)
    const own = (got.length || tr.length ? JSON.stringify([got, tr]).toLowerCase() + about : all + said).replace(/scoredrain/g, 'score lowered');
    const miss = [];
    // (its dice in any order of terms: "2d6 + 4" inside "2d6 + 4 + 1d8")
    const seen = {}, mixed = got.some(a => typeof a.dpr === 'number');      // a routine of unlike attacks holds their average, not their dice
    const onCond = /"conddmg"|"bloodied"|"nearbonus"|"charge"/.test(own);
    let hands = false;
    if (!mixed && !inHit) e.text.replace(/\((\d+d\d+)[^)]*\)\s*(?:[a-z]+\s+){0,2}damage|\b(\d+d\d+)(?:\s*[+-]\s*\d+)?\s+(?:(?:[a-z]+\s+){0,2}damage|sneak attack)/gi, (m, d1, d2, at) => {
      const d = (d1 || d2).toLowerCase(), next = e.text.slice(at + m.length, at + m.length + 60);
      if (/d(?:2|3|5|7|9)$/.test(d) || /^[^.]*\bincluded in\b/i.test(e.text.slice(at))) return m;      // (dice with no die of that size are kept as their average)
      if (seen[d] || flat(own).indexOf(d) >= 0 || all.indexOf(d) >= 0) return m;
      seen[d] = 1;
      if (/^,? (?:if|when) (?:used|wielded|held) (?:with|in) (?:two|both) hands/i.test(next)) { hands = true; return m; }
      // what a condition adds is read as its own rule; harm for ending a turn inside an object never comes up (the War Table never ends a turn in one)
      if ((onCond && /^,? (?:if|against|while|when)\b/i.test(next)) || /^ if (?:it|he|she|they) ends? (?:its|his|her|their) turn inside an? /i.test(next)) return m;
      miss.push(`${d} damage`); return m;
    });
    if (hands) notes.push(`${nm}: its one-handed damage is used; the two-handed damage is not.`);
    const dc = text.match(/\bdc\s*(\d+)\s*(?:[a-z]+ )?sav/) || text.match(/saving throw: dc (\d+)/);
    if (dc && !inHit && !new RegExp('\\b' + dc[1] + '\\b').test(own) && !new RegExp('\\b' + dc[1] + '\\b').test(all)) miss.push(`the DC ${dc[1]} save`);
    const eats = /"swallow"/.test(own);        // a swallowed creature is Blinded and Restrained by the rule of it
    for (const [c, re] of MISS_RE) if (!(eats && /blinded|restrained/.test(c)) && re.test(does) && !(COND_KEYS[c] || new RegExp(c)).test(own)) miss.push(cap(c));
    // what a successful save still does ("On a successful save, it is pushed 10 feet and isn't knocked prone"), when nothing plays it (ext.savedPush)
    const okS = got.length && !/"savedpush"/.test(own) && e.text.match(/\bon a success(?:ful (?:save|saving throw))?,?\s+([^.]*)/i);
    if (okS && /\bpushed (?:up to )?\d+|\bspeed (?:is |becomes )?(?:halved|reduced|0)\b|\bknocked prone\b/i.test(okS[1].replace(/(?:\bisn't|\baren't|\bnot|\bdoesn't|\bwithout)\b[^,]*(?:,? or [^,]*)?/gi, ' '))) miss.push('what a successful save still does');
    // a parry that also hurts the attacker ("If the attack is still successful, the attacker takes 5 (1d10) fire damage")
    const back = sec === 'reactions' && got.length && got.every(a => a.type === 'buff') && !/"thorns"|"retal|"reflect|damage"/.test(own) && e.text.match(/\bthe attacker takes? (?:\d+ ?\()?(\d+(?:d\d+)?[^)]*?)\)? (?:[a-z]+ )?damage/i);
    if (back && miss.every(x => x.indexOf('damage') < 0)) miss.push(`the ${back[1].trim()} damage the attacker takes`);
    if (got.length && /\bsuffers? one of the following effects\b/i.test(e.text)) miss.push('the choice between its effects (one is played each time)');
    if (got.length && /^(?:the [\w'’ -]+?|it|he|she|they|[A-Z][\w'’-]+) (?:can )?makes? [^.]*\battacks? with disadvantage\b/i.test(e.text)) miss.push('the Disadvantage on the attack');
    // rules with no dice, DC or condition (docs/ai-v2.md "Fanmade statblocks, round 3", Notes)
    // (a sentence about hours, days or a rest is after the fight)
    const rules = /movement only|pack ?tactics/.test(own + low) ? '' : e.text.replace(/\([^)]*\)/g, ' ').replace(/[^.]*\bfinish(?:es|ing) a long rest, (?:it is subjected|and it repeats)\b[^]*$/i, ' ').replace(/[^.]*\b(?:every|each|for|after|within) (?:\w+ )?(?:24 hours|hours?|days?)\b[^.]*/gi, ' ').replace(SAY_SKIP, ' ');
    for (const [re, shown, label] of SAY_RULES) if (re.test(rules) && !shown.test(own)) miss.push(label);
    if (/\bignores? (?:the )?(?:AC|armor class|benefits? of)\b/i.test(e.text) && !/ignor|"cover/.test(about + own)) miss.push('what its attacks ignore');
    if (DISEASE_RE.test(e.text) && got.length && !/disease|infect|contract/.test(about)) notes.push(`${nm}: the disease it passes on works over hours or days, after the fight; only what it does at once is played.`);
    if (miss.length) notes.push(`${nm}: ${miss.length > 1 ? miss.slice(0, -1).join(', ') + ' and ' + miss[miss.length - 1] : miss[0]} in its text isn't modelled.`);
  }
}
/* which of its attacks a sentence makes: { n, bases, uses } (how many, one entry per attack it may be, the other actions it may take instead), or null.
   Only the first sentence counts, and only one that says nothing else: a save, dice or a condition in it is another reader's */
function looseAttack(text, acts) {
  const s = (String(text).match(/^[^.:]*/) || [''])[0].trim();
  if (!s || s.length > 160 || /^(?:if|when|whenever|while|until|each|any)\b|\bDC\b|\d+d\d+|\badvantage\b|\bsaving\b|\bcasts?\b|\bmoves?\b|\bteleports?\b|\bflies\b|\bup to (?:its|his|her|their|\d)/i.test(s)) return null;
  const stem = x => x.toLowerCase().replace(/[^a-z' ]/g, '').trim().replace(/(?:er)?s?$/, ''), swings = acts.filter(x => x.type === 'atk' && !x.useSaves && x.actionSlot === 0 && !(x.ext && x.ext.swallow));
  let m = s.match(/^(?:[^,]{0,60}? )?(?:makes?|can make|may make) (?:either )?(one|two|three|four|five|[1-5]|a single|an?) (.+)$/i), n = 1, rest = '';
  if (m) { n = /^(?:a|an|a single)$/i.test(m[1]) ? 1 : num(m[1].toLowerCase()) || 1; rest = m[2]; }
  else if ((m = s.match(/^(?:[^,]{0,50}? )?(?:attacks|(?:can|may) attack) (?:(once|twice) )?with (?:one of )?(?:(?:its|his|her|their|the|an?) )?(.+)$/i))) { n = /twice/i.test(m[1] || '') ? 2 : 1; rest = m[2] + ' attack'; }
  else if ((m = s.match(/^(one|two|three) ([\w' -]+? attacks?)$/i))) { n = num(m[1].toLowerCase()) || 1; rest = m[2]; }
  else return null;
  const uses = [];
  rest = rest.replace(/,? or uses? (?:its|his|her|their|the) ([\w'’ -]+?)(?: action| ability)?(?=,|$)/ig, (x, w) => { uses.push(w.trim()); return ''; }).replace(/,? (?:against|at|on|targeting) .*$/i, '').trim();
  const withM = rest.match(/^(?:[\w ]*?)(?:attacks?|strikes?) with (?:one of )?(?:its|his|her|their|the|an?) (.+)$/i);
  if (withM) rest = withM[1];
  const parts = rest.split(/,\s*(?:or\s+)?|\s+or\s+/i).map(x => x.replace(/^(?:either|an?|one|its|his|her|their|the|additional|with)\s+/i, '').replace(/\s*\b(?:attacks?|strikes?)$/i, '').trim());
  const bases = [];
  for (const p of parts) {
    let hit;
    if (!p || /^(?:melee|ranged|weapon|melee weapon|ranged weapon|additional|basic|normal|single)$/i.test(p)) {
      if (!/\b(?:attacks?|strikes?)\b/i.test(s)) return null;
      hit = swings.filter(x => /ranged/i.test(p) ? x._ranged : /melee/i.test(p) ? x._melee : true).sort((q, r) => r._avg - q._avg)[0];
    } else hit = swings.find(x => stem(x.name) === stem(p)) || swings.find(x => new RegExp('\\b' + stem(p).replace(/[^a-z' ]/g, '')).test(x.name.toLowerCase()));
    if (!hit) return null;
    if (bases.indexOf(hit) < 0) bases.push(hit);
  }
  return bases.length ? { n, bases, uses } : null;
}
function spellCtx(h, flat) {
  if (h._ctx) return h._ctx;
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
/* a swallow (docs/ai-v2.md "The last of the SRD", 5): a save action ("Dexterity Saving Throw: DC 25, one creature Grappled by the kraken") is that save on
   a creature it holds, swallowing on a failure; otherwise its bite, swallowing what it holds on a hit. The digestion is the damage of the sentence that
   says when it lands (every part and type: the Remorhaz's acid plus fire), at the start of the swallower's turns (the default), the end of them
   ("at the end of each of the toad's turns": 'end') or the start of the swallowed creature's ("at the start of each of its turns", the kraken: 'victim') */
function readSwallow(e, nm, attacks, notes, made) {
  const t = e.text;
  const bite = attacks.find(a => /bite/i.test(a.name) && a.type === 'atk') || attacks.find(a => a.type === 'atk');
  // ("makes one bite attack against a target it is grappling. If the attack hits, …": the bite, whatever save a later sentence asks of the swallower)
  const saved = made && made.useSaves && made.type === 'atk' && !(bite && /\bmakes? (?:an?|one) [\w'’ -]*?attack\b[^.]*\.\s*If (?:the|that|this) attack hits\b/i.test(t));
  if (!bite && !saved) return null;
  const sz = t.match(/(Tiny|Small|Medium|Large|Huge)\s+or\s+smaller/i);
  const sents = t.split(/\.\s+/);
  const digS = sents.find(s => /\btakes? \d+ \([^)]*\)[^.]*damage\b/i.test(s) && /\b(?:at the (?:start|end) of each of|at the end of (?:the [\w'’ -]+?'s|its) next turn)\b/i.test(s) && !/\bFailure\s*:/i.test(s));
  const dig = digS ? damageParts(digS) : damageParts(t.slice(t.search(/swallowed/i) >= 0 ? t.search(/swallowed/i) : 0));
  const thr = t.match(/takes?\s*(\d+)\s*damage or more (?:on|in|during) a single turn from (?:a creature inside|(?:a|the) swallowed (?:creature|target))/i);
  const rdc = t.match(/DC\s*(\d+)\s*Constitution saving throw/i);
  const cap1 = t.match(/can have (?:only |up to )?(\w+) (?:targets?|creatures?) swallowed/i);
  const a = JSON.parse(JSON.stringify(stripPriv(saved ? made : bite)));
  a.name = nm.name; a.freq = 'at will'; a.condition = 'default';
  delete a.ext.grapple; delete a.ext.wtOnly; delete a.riderEffect;
  if (saved) {           // its reach is the hold's: the longest reach of an attack that grapples
    a.ext.targetIf = 'grappled';
    // its own damage is what the failure deals now (the kraken's 3d8 + 10 Piercing), never the digestion the save reader also found
    const now = damageParts(digS ? t.replace(digS, '') : t);
    a.dpr = now.length ? cleanDice(now.map(p => p.dice).join(' + ')) : '0';
    delete a.ext.damageType; delete a.ext.damageMix;
    if (now.length) setDamageType(a, now);
    const grab = attacks.filter(x => x.ext && x.ext.grapple).sort((p, q) => (q.ext.range || 5) - (p.ext.range || 5))[0];
    if (grab) a.ext.range = Math.max(a.ext.range || 5, grab.ext.range || 5);
  }
  const when = digS && /\bat the end of\b/i.test(digS) ? 'end' : digS && /\beach of (?:its|his|her|their) turns\b/i.test(digS) ? 'victim' : undefined;
  const types = dig.map(p => p.type).filter(x => DAMAGE_TYPES.includes(x));
  a.ext.swallow = { maxSize: sz ? cap(sz[1].toLowerCase()) : 'Medium', digest: dig.length ? cleanDice(dig.map(p => p.dice).join(' + ')) : '2d6', capacity: cap1 && !isNaN(num(cap1[1])) ? num(cap1[1]) : 1 };
  if (types.length) a.ext.swallow.parts = dig.filter(p => DAMAGE_TYPES.includes(p.type)).map(p => ({ dice: p.dice, type: p.type }));
  if (when) a.ext.swallow.when = when;
  if (/\b(?:disgorges?|spits? out|regurgitates?) it\b/i.test(t) && /\bnext turn\b/i.test(digS || '')) a.ext.swallow.once = true;      // the Giant Frog: one digestion, then out
  if (thr && rdc) a.ext.swallow.regurgitate = { threshold: +thr[1], dc: +rdc[1], saveBonus: 0 };
  return a;
}

function parse(text) {
  const blocks = splitBlocks(text);
  const monsters = [], skipped = [];
  // item write-ups in the paste go to the creature that names them, or to the only creature there is (docs/ai-v2.md "Statblocks with items")
  const cut = blocks.map(cutItems), items = [].concat(...cut.map(c => c.items)), bodies = cut.map(c => c.rest).filter(r => r.trim()), gifts = bodies.map(() => []);
  items.forEach(it => {
    const to = bodies.map((b, i) => i).filter(i => namesItem(bodies[i], it));
    if (!to.length && bodies.length === 1) to.push(0);
    to.forEach(i => gifts[i].push(it));
    if (!to.length) skipped.push(`${it.name}: an item, and ${bodies.length ? 'no creature in this paste names it' : 'there is no creature with it'}. Paste it into the Magic items box of the creature that has it.`);
  });
  for (const b of bodies) {
    try {
      const m = parseOne(b, gifts[bodies.indexOf(b)]);
      // text with nothing of a statblock in it (no AC, hit points, ability scores, CR or actions) is not a creature: say so instead of adding an AC 10, 10 HP blank
      const nt = m._notes || [];
      if (!m.actions.length && ['No Armor Class found', 'No hit points found', 'Ability scores not found', 'No challenge rating found'].every(x => nt.some(n => n.indexOf(x) === 0))) {
        throw new Error("this doesn't look like a statblock (no Armor Class, Hit Points, ability scores, challenge rating or actions found)");
      }
      Object.defineProperty(m, '_src', { value: { block: b, items: gifts[bodies.indexOf(b)] }, enumerable: false, configurable: true });      // what it was read from, for unread() (js/statblock-unread.js); never saved
      monsters.push(m);
    }
    catch (err) { skipped.push((b.split('\n')[0] || 'statblock') + ': ' + err.message); }
  }
  // Loathsome Limbs (ext.sever.into): the severed limb's statblock, from the same paste, else the Library (docs/custom-mechanics.md J)
  for (const m of monsters) {
    const sv = m.ext && m.ext.sever;
    if (!sv || sv.creature) continue;
    let got = monsters.find(o => o !== m && String(o.name).toLowerCase() === sv.into.toLowerCase()) || null;
    if (!got) { const lib = libraryCreature(sv.into); if (lib) got = parse(lib.text).monsters[0] || null; }
    if (!got) { (m._notes = m._notes || []).push(`Loathsome Limbs: no "${sv.into}" statblock in this paste or the Library, so no limb appears (the Exhaustion still counts); paste the ${sv.into} with it.`); continue; }
    const creature = JSON.parse(JSON.stringify(stripPriv(got)));
    if (creature.ext) delete creature.ext.sever;
    (creature.actions || []).forEach((x, i) => { x.id = x.id || 'limb' + i; });
    sv.creature = creature;
  }
  // creatures made mid-fight (ext.summon.into, docs/ai-v2.md "Creatures made mid-fight"): 'self' is a copy of the maker without the action (Animate Trees),
  // a name is that statblock from the same paste, else the Library (Create Specter's Specter). Without it the action is dropped, with a note
  for (const m of monsters) {
    m.actions = (m.actions || []).filter(a => {
      const S = a.ext && a.ext.summon;
      if (!S || !S.into || S.creature) return true;
      let got = null;
      if (S.into === 'self') got = m;
      else {
        got = monsters.find(o => o !== m && String(o.name).toLowerCase() === S.into.toLowerCase()) || null;
        if (!got) { const lib = libraryCreature(S.into); if (lib) got = parse(lib.text).monsters[0] || null; }
      }
      if (!got) { (m._notes = m._notes || []).push(`${a.name}: no "${S.into}" statblock in this paste or the Library, so the action is left out; paste the ${S.into} with it.`); return false; }
      const c = JSON.parse(JSON.stringify(stripPriv(got)));
      c.actions = (c.actions || []).filter(x => !(x.ext && x.ext.summon && x.ext.summon.into));      // a copy makes no copies (it "lacks this action")
      if (S.dull && c.ext) c.ext.scores = Object.assign({}, c.ext.scores, { int: 1, cha: 1 });
      if (c.ext) { delete c.ext.sever; delete c.ext.aiTier; }
      c.actions.forEach((x, i) => { x.id = x.id || 'made' + i; });
      S.creature = c;
      return true;
    });
  }
  // a monster's own forms (ext.shape.kind 'self', docs/ai-v2.md "Phase 13b as built", gap 3): the other "<base>, … Form" statblocks of the same paste, else
  // of the Library. A form's copy has no Shape-Shift of its own (the War Table keeps the true form's) and takes what the Shape-Shift text says of it (fx).
  // None found: the action is dropped and the entry has no effect, as before. formDepth: a form read from the Library does not look for its own forms
  if (!formDepth) for (const m of monsters) {
    m.actions = (m.actions || []).filter(a => {
      const S = a.ext && a.ext.shape;
      if (!S || S.kind !== 'self' || S.forms) return true;
      const lead = S.base.toLowerCase() + ', ', home = String(m.name).toLowerCase();
      const isForm = n => { const s = String(n).toLowerCase(); return s.indexOf(lead) === 0 && / form$/.test(s) && s !== home; };
      let got = monsters.filter(o => o !== m && isForm(o.name));
      const lib = summonLibrary();
      if (!got.length && lib) {
        formDepth++;
        try { got = lib.filter(x => isForm(x.name)).map(x => parse(x.text).monsters[0]).filter(Boolean); } finally { formDepth--; }
      }
      const nts = m._notes || (m._notes = []), ni = nts.findIndex(n => n.indexOf(`${a.name}: changes between its forms`) === 0);
      if (!got.length) {
        const say = `"${a.name}" has no effect in a fight (no other "${S.base}, … Form" statblock in this paste or the Library: its game statistics stay the same); nothing to model.`;
        if (ni >= 0) nts[ni] = say; else nts.push(say);
        return false;
      }
      S.forms = got.map(o => {
        const c = JSON.parse(JSON.stringify(stripPriv(o)));
        c.actions = (c.actions || []).filter(x => !(x.ext && x.ext.shape && x.ext.shape.kind === 'self'));
        if (c.ext) { delete c.ext.aiTier; delete c.ext.sever; }
        const word = String(c.name).slice(lead.length).replace(/ form$/i, '').toLowerCase(), fx = S.fx && S.fx[word];
        if (fx && fx.resistAll) c.ext.resist = DAMAGE_TYPES.slice();
        if (fx && fx.enterSpace) c.ext.enterSpace = fx.enterSpace;
        if (fx && fx.noActions) c.actions = c.actions.filter(x => x.actionSlot !== 0);      // "can't take any actions": its Actions (the bonus and legendary ones the form's statblock lists stay)
        c.id = 'form:' + c.name;
        c.actions.forEach((x, i) => { x.id = x.id || 'form' + i; });
        return c;
      });
      if (ni >= 0) nts[ni] = `${a.name}: changes between its forms (${S.forms.map(c => c.name).join(', ')}, and back to ${m.name}): each form's own statblock (attacks, AC, speeds, size, resistances), its hit points, conditions and legendary and recharge uses kept${S.noSun ? '; not while in sunlight' : ''} (War Table only).`;
      return true;
    });
  }
  return { monsters, skipped, items };
}
let formDepth = 0;

root.StatblockParser = { parse, splitBlocks, giveWriteUp, weaponsOf,_internals: { parseWith: parseOne, avgDice, cleanDice, damageMultiplier, areaInfo, saveInfo, spellAction } };
})(typeof window !== 'undefined' ? window : globalThis);
