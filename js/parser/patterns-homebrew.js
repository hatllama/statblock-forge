/* STATBLOCK PARSER (see js/statblock-parser.js): more of the pattern library (js/parser/patterns.js says how a pattern works). The wordings fanmade
   statblocks use (docs/ai-v2.md "Fanmade statblocks, round 3"). They stand after the older table, so they only see what nothing older took.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { cap, num, cleanDice, pre, TRAIT_PATTERNS, PATTERN_SLOT, DAMAGE_TYPES } = KIT;

/* SUBJ: the creature, however the entry names it ("the bog lurker", "Marta", "it") */
const re = (s, f) => pre(s.replace(/SUBJ/g, "(?:the [\\w'’ -]+?|WHO)"), f);
const ABS = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma';
const ab3 = s => s.slice(0, 3).toLowerCase();
const absIn = s => (s.match(new RegExp(ABS, 'gi')) || []).map(ab3).filter((x, i, L) => L.indexOf(x) === i);
const typed = (dice, type) => { const t = String(type || '').trim().toLowerCase(); return DAMAGE_TYPES.indexOf(t) >= 0 ? { dice, type: t } : { dice }; };
/* a condition the entry sets before its rule ("While it wears its armor, …", "If …"): the rule can't be read as always on */
const gated = t => /^(?:while|when|if|as long as|during)\b/i.test(t);
/* one self-buff on the slot the entry stands in */
const selfBuff = (P, buff, ext) => P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: P.nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'buff', target: 'self',
  buff, ext: Object.assign({ range: 0 }, ext), _cost: P.nm.cost });
/* a reaction the engine spends when it is attacked or hit (reactions.js): AC, or a cut in the damage */
const selfReact = (P, buff, react) => P.action({ name: P.nm.name, actionSlot: 4, freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self',
  buff: Object.assign({ duration: 'until next attack taken' }, buff), ext: react ? { range: 0, react } : { range: 0 } });
const usesOf = f => f === '1/day' ? { uses: 1, reset: 'lr' } : f && typeof f === 'object' && f.uses ? { uses: f.uses, reset: f.reset === 'sr' ? 'sr' : 'lr' } : null;
/* back from 0 hit points (ext.undying): hp more than 1, its uses, or once a fight when the entry gives no number */
function undying(P, hp) {
  const u = usesOf(P.nm.freq);
  P.pool(P.nm.name, u || { uses: 1, reset: 'fight' });
  P.h.ext.undying = Object.assign({ res: P.nm.name }, hp > 1 ? { hp: hp - 1 } : { bare: true });
  return u ? `${u.uses} time${u.uses > 1 ? 's' : ''} a ${u.reset === 'sr' ? 'rest' : 'day'}` : 'once a fight (the text sets no limit; one is played)';
}
const advOn = (P, k) => { (P.h.ext.advOn = P.h.ext.advOn || []).push(k); };

TRAIT_PATTERNS.push(
  // ---------- saves ----------
  // "has advantage on Strength and Dexterity saving throws made against effects that would knock it prone"
  { id: 'sure-footed', kind: 'save advantage', where: ['trait'], also: true, both: true,
    re: /\badvantage on (?:[A-Za-z, ]+? )?saving throws (?:made )?against (?:any )?effects? that would knock (?:it|him|her|them) prone/i,
    apply(m, P) {
      const L = P.h.ext.saveAdvVs = P.h.ext.saveAdvVs || [];
      if (L.some(x => /prone/i.test(x))) return null;
      L.push('prone'); return 'Advantage on saves against being knocked Prone (War Table).';
    } },
  // "has advantage on ability checks and saving throws made to escape a grapple"
  { id: 'slippery', kind: 'escape', where: ['trait'],
    re: /\badvantage on (?:ability checks|saving throws|all checks|checks)[^.]{0,60}?\b(?:made )?to escape (?:a |from a |any )?grapples?\b/i,
    apply(m, P) { P.h.ext.escapeAdv = true; return 'Advantage on what it rolls to escape a grapple (War Table).'; } },
  // "Any creature within 30 feet … has disadvantage on Constitution saving throws", "X and friendly creatures within 30 feet … have advantage on Wisdom saving throws"
  { id: 'aura-saves', kind: 'aura', where: ['trait'],
    re: re("^(SUBJ and )?(?:(?:a|any|each|every|all) )?((?:hostile |enemy |friendly |allied )?(?:creatures?|allies|enemies)(?: of (?:SUBJ's|POSS) choice)?)(?: that starts (?:its|their) turn)? within (\\d+) (?:feet|ft\\.?) of (?:SUBJ)(?: that [^.,]{1,30})? (?:has|have|makes?|suffers?) (advantage|disadvantage) on ((?:(?:" + ABS + ")(?:,? and |,? or |, )?)*) ?saving throws(?! (?:to|against|made)\\b)"),
    apply(m, P) {
      const good = /^adv/i.test(m[4]), abs = absIn(m[5]), ally = /friendly|allied|allies/i.test(m[2]), all = !ally && !/hostile|enem|choice/i.test(m[2]);
      if (good && !ally) return false;
      const cond = [{ within: +m[3] }, good ? { ally: true } : { foe: true }].concat(abs.length ? [{ saveIs: abs }] : [], /\bconscious\b|\bincapacitated\b/i.test(P.text) ? [{ canAct: true }] : []);
      P.trait({ name: P.nm.name, when: 'nearSave', if: cond, do: [good ? { advantage: true } : { disadvantage: true }] });
      return `an aura: ${good ? 'it and its allies' : 'its enemies'} within ${m[3]} ft have ${good ? 'Advantage' : 'Disadvantage'} on ${abs.length ? abs.map(x => x.toUpperCase()).join('/') + ' ' : ''}saving throws (War Table${all ? '; its own side is spared' : ''}).`;
    } },
  // "Alert": "+5 bonus to initiative", "advantage on initiative rolls", "can't be surprised"
  { id: 'initiative', kind: 'initiative', where: ['trait'], also: true, both: true,
    re: /\b(advantage) on (?:all )?(?:Dexterity checks for )?initiative\b|(?:\+|a )(\d+) bonus to initiative\b/i,
    apply(m, P) {
      if (gated(P.text)) return false;
      if (m[1]) { if (P.h.ext.initAdvantage) return null; P.h.ext.initAdvantage = true; }
      else { if (P.h._saidInit) return `+${m[2]} to initiative, already in the initiative it states.`; P.h.ext.initBonus = (P.h.ext.initBonus || 0) + +m[2]; }
      return `${m[1] ? 'Advantage on' : '+' + m[2] + ' to'} initiative (War Table)${/surprise/i.test(P.text) ? '; that it can\'t be surprised isn\'t checked' : ''}.`;
    } },
  // "advantage on all Intelligence, Wisdom, and Charisma saving throws", "advantage on all ability checks and saving throws he makes"
  { id: 'save-adv-abilities', kind: 'save advantage', where: ['trait'], also: true, both: true,
    re: new RegExp('\\badvantage on (?:initiative and )?(?:all )?(?:ability checks and )?(?:all )?((?:(?:' + ABS + ')(?:,? and |,? or |, )?)*) ?saving throws\\b(?! against| to\\b| made (?:against|to)\\b| (?:it|he|she|they) can see| made with)(?=[^.]*)', 'i'),
    apply(m, P) {
      const s = P.text.slice(0, m.index).split('.').pop();
      if (/\b(?:while|if|when|until|unless|as long as|during|creatures?|allies|aura|within|target)\b/i.test(s) || /^[^.]*\b(?:while|if|when|until|unless|as long as|provided|against|as a result)\b/i.test(P.text.slice(m.index + m[0].length))) return false;
      if (/\b(?:in|its|his|her|this) [\w -]*form\b/i.test(P.text)) return false;      // (what it has in one of its forms)
      const L = P.h.ext.saveAdvAbilities = P.h.ext.saveAdvAbilities || [], abs = absIn(m[1]).length ? absIn(m[1]) : ['str', 'dex', 'con', 'int', 'wis', 'cha'], add = abs.filter(x => L.indexOf(x) < 0);
      if (!add.length) return null;
      add.forEach(x => L.push(x));
      return `Advantage on ${abs.length === 6 ? 'all' : abs.map(x => x.toUpperCase()).join(', ')} saving throws (War Table).`;
    } },
  { id: 'dex-save-seen', kind: 'save advantage', where: ['trait'],
    re: /\badvantage on Dexterity saving throws against (?:sources|effects|attacks and effects) (?:that )?(?:it|he|she|they) can see\b/i,
    apply(m, P) { P.h.ext.dexSaveAdvantage = true; return 'Advantage on Dexterity saves against what it can see (War Table).'; } },
  { id: 'steady-focus', kind: 'concentration', where: ['trait'], also: true, both: true,
    re: /\badvantage on (?:Constitution )?saving throws (?:(?:made )?to maintain|to keep) (?:(?:its|his|her|their) )?concentration\b/i,
    apply(m, P) {
      if (P.h.ext.warCaster) return null;
      P.h.ext.warCaster = true; return 'Advantage on Constitution saves to keep concentration (War Table).';
    } },
  // "automatically fails Dexterity saving throws"
  { id: 'fails-saves', kind: 'weakness', where: ['trait'],
    re: re("^SUBJ (?:always |automatically )fails? (?:all )?((?:(?:" + ABS + ")(?:,? and |,? or |, )?)+) ?saving throws"),
    apply(m, P) {
      const s = P.h.ext.saves = P.h.ext.saves || {};
      absIn(m[1]).forEach(x => { s[x] = -99; });
      return `it always fails ${absIn(m[1]).map(x => x.toUpperCase()).join(', ')} saves (War Table: played as a -99).`;
    } },
  // "Friendly creatures within 30 feet … can't be frightened"
  { id: 'aura-immune', kind: 'aura', where: ['trait'], also: true, both: true,
    re: re("\\b(?:SUBJ and )?(?:(?:any|all|each) )?(?:friendly creatures?|allies|allied creatures)(?: of POSS choice)? within (\\d+) (?:feet|ft\\.?) of (?:SUBJ) (?:have [^.]*? and )?(?:can't be|cannot be|are immune to being|are immune to the) ((?:frightened|charmed)(?:(?:, (?:or |and )?| or | and )(?:frightened|charmed|possessed))*)"),
    apply(m, P) {
      if (P.h.ext.auraImmune) return null;
      const conds = (m[2].match(/frightened|charmed/gi) || []).map(x => cap(x.toLowerCase()));
      P.h.ext.auraImmune = { conds, within: +m[1] };
      return `it and its allies within ${m[1]} ft can't be ${conds.join(' or ')} (War Table).`;
    } },

  // ---------- its attack rolls ----------
  // "At the start of its turn, X can gain advantage on all melee attacks during that turn, but attack rolls against it have advantage …"
  { id: 'reckless', kind: 'attack advantage', where: ['trait'],
    re: re("\\b(?:gains?|have|has|makes?)\\b[^.]*\\badvantage\\b[^.]*\\b(?:attack rolls|attacks) (?:made )?against (?:it|him|her|them) (?:also )?(?:have|has|are made with|gain) advantage\\b"),
    apply(m, P) {
      if (!/\bcan\b|\bchoose/i.test(P.text)) return false;
      P.action({ name: P.nm.name, actionSlot: 5, freq: 'at will', condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Attacks and is attacked with Advantage' }, ext: { range: 0 } });
      return 'Advantage on its melee attacks for a turn against Advantage on attacks against it; on the War Table the AI weighs it each turn, a plain export has it on all the time.';
    } },
  { id: 'advantage-on', kind: 'attack advantage', where: ['trait'], also: true, both: true,
    re: /\badvantage on (?:all )?(?:its |his |her |their )?(melee )?(?:weapon )?(?:attack rolls|attacks)(?: rolls)?(?: (?:made )?(?:against|on|if|when)\b)([^.]*)/i,
    apply(m, P) {
      if (/^(?:if|when|while|during|at the start)\b/i.test(P.text) || /\b(?:allies|creatures|enemies)\b[^.]*\b(?:has|have|gains?) *$/i.test(P.text.slice(0, m.index).split('.').pop())) return false;
      const s = m[2].toLowerCase(), k = m[1] ? { melee: true } : {}, own = m[0].toLowerCase();
      let q, say;
      const CONDS = ['frightened', 'poisoned', 'charmed', 'restrained', 'prone', 'blinded', 'stunned', 'paralyzed', 'incapacitated', 'deafened'];
      if (/\bsurpris|\bhasn't taken|\bmetal|\bwants\b/.test(s)) return false;
      if (/grappled by|(?:it|he|she|they) (?:is|has|are) (?:grappling|grappled)/.test(s)) { k.held = true; say = 'a creature it is grappling'; }
      else if (/\bgrappled\b/.test(s)) { k.grappled = true; say = 'a grappled creature'; }
      else if (/doesn't have all|does not have all|missing (?:any )?hit points|below (?:its|their) (?:hit point )?maximum|is (?:wounded|injured)/.test(s)) { k.hurt = true; say = 'a creature that is missing hit points'; }
      else if (/(?:fewer|less) than half|below half|half (?:of )?(?:its|their) (?:maximum )?hit points or (?:fewer|less)|\bbloodied\b/.test(s) && !/\bif (?:it|he|she|they) (?:is|has|are)\b/.test(s)) { k.below = 50; say = 'a creature at half its hit points or fewer'; }
      else if (/\bif (?:it |he |she |they )?(?:is |are |has )?(?:below|under|at or below) (?:half|50%)/.test(own)) { k.self = 50; say = 'any creature while it is at half its own hit points or fewer'; }
      else if ((q = CONDS.filter(c => new RegExp('\\b' + c + '\\b').test(s))).length) { k.conds = q.map(cap); say = `a ${q.join(' or ')} creature`; }
      else if ((q = s.match(/\bone or more of (?:its|their) allies within (\d+)/))) { k.crowd = +q[1]; say = `a creature with one of its own allies within ${q[1]} ft`; }
      else if ((q = s.match(/\ballies (?:is|are) within (\d+) (?:feet|ft)/) || P.text.toLowerCase().match(/\bif at least one of (?:its|his|her|their) allies (?:is|are) within (\d+) (?:feet|ft)/))) { k.ally = +q[1]; say = `a creature with one of its allies within ${q[1]} ft of it`; }
      else if ((q = s.match(/\b(?:no|doesn't have any|without any|has no) (?:other )?(?:allies|ally|creatures?)[^.]*?within (\d+)/))) { k.alone = +q[1]; say = `a creature with no ally within ${q[1]} ft`; }
      else if ((q = s.match(/\b(tiny|small|medium|large|huge|gargantuan)\b/g)) && /creatures?|targets?/.test(s)) {
        const SZ = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'], up = /\bor (?:larger|bigger)\b|\blarger than\b/.test(s), dn = /\bor smaller\b|\bsmaller than\b/.test(s), i = SZ.indexOf(cap(q[0])), not = / than\b/.test(s) ? 1 : 0;
        k.sizes = up ? SZ.slice(i + not) : dn ? SZ.slice(0, i + 1 - not) : q.map(cap);
        say = up || dn ? `creatures ${not ? (up ? 'larger' : 'smaller') + ' than ' + SZ[i] : SZ[i] + (up ? ' or larger' : ' or smaller')}` : q.join(' or ') + ' creatures';
      }
      else if ((q = s.match(/\b(humanoid|beast|undead|fiend|celestial|dragon|elemental|fey|giant|monstrosit|ooze|plant|construct|aberration)/g))) { k.types = q.map(x => x === 'monstrosit' ? 'monstrosity' : x); say = q.join(' or ') + ' creatures'; }
      else return false;
      if (/\bif\b|\bwhile\b|\bunless\b/.test(s) && !k.self && !k.ally) return false;
      advOn(P, k);
      return `Advantage on ${m[1] ? 'melee ' : ''}attack rolls against ${say} (War Table).`;
    } },
  // "scores a critical hit on a roll of 19 or 20", "18-20", "15 or higher"; "rolls damage dice three times, instead of twice"
  { id: 'crit-range', kind: 'critical', where: ['trait'], also: true, both: true,
    re: /\bcritical hits? (?:on|upon) (?:an? |rolls? of |a (?:die )?roll of |a |the )*(1[5-9])(?:(?:, 19,)? or 20|(?:, 19,)? and 20|\s?[-–]\s?20| or (?:higher|greater|more)| to 20)/i,
    apply(m, P) {
      if (/^[^.]*\bwhile\b/i.test(P.text) && !/\bfor example\b/i.test(P.text)) return false;
      if (/\bfor example\b/i.test(P.text) || P.h.ext.critRange <= +m[1]) return P.h.ext.critRange ? null : false;      // (two traits: the wider range)
      P.h.ext.critRange = +m[1];
      return `critical hits on ${m[1]}-20 (War Table).`;
    } },
  { id: 'crit-dice', kind: 'critical', where: ['trait'], also: true, both: true,
    re: /\bdamage dice three times,? (?:instead of|rather than) twice\b|\bcritical hit\b[^.]*\b(?:one|(\d+)|two|three) (?:additional|extra|more) (?:weapon damage |damage )?(?:die|dice)\b/i,
    apply(m, P) {
      if (P.h.ext.brutalCritical || P.h.ext.critDice) return null;
      const w = m[0].match(/\b(one|two|three|\d+) (?:additional|extra|more)/i);
      P.h.ext.critDice = w ? num(w[1].toLowerCase()) || 1 : 1;
      return `a critical hit rolls ${P.h.ext.critDice} more of the weapon's dice (War Table).`;
    } },
  { id: 'crit-proof', kind: 'defence', where: ['trait'], also: true, both: true,
    re: /\b(?:any )?critical hits? (?:against|on|scored against) [^.]{1,40}? (?:becomes?|is treated as|are treated as|counts? as) (?:an? )?normal hits?\b|\b(?:can't|cannot) (?:suffer|be) critical(?:ly)? hits?\b|\bimmune to critical hits\b/i,
    apply(m, P) { P.h.ext.critProof = true; return `a critical hit against it is a normal hit (War Table${/\badamantine weapons?\b/i.test(P.text) ? '; adamantine weapons aren\'t told apart' : ''}).`; } },
  { id: 'ignores-long-range', kind: 'attack advantage', where: ['trait'],
    re: /\bno disadvantage on ranged attacks at long range\b/i,
    apply(m, P) { P.trait({ name: P.nm.name, when: 'beforeAction', if: [{ ranged: true }], do: [{ noLongRangeDisadvantage: true }] }); return 'no Disadvantage on ranged attacks at long range (War Table).'; } },
  // "Hostile creatures within 5 feet … have disadvantage on attack rolls against creatures other than X"
  { id: 'taunt-aura', kind: 'aura', where: ['trait'],
    re: re("\\b(?:hostile creatures|enemies|(?:any|each|a) (?:hostile )?creature) within (\\d+) (?:feet|ft\\.?) of SUBJ[^.]*? (?:has|have) disadvantage on (melee )?attack rolls against (?:creatures|targets|any creature|anyone) other than\\b"),
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'nearAttack', if: [{ within: +m[1] }, { foe: true }, { targetAlly: true }], do: [{ disadvantage: true }] });
      return `foes within ${m[1]} ft have Disadvantage on attacks aimed at anyone but it (War Table).`;
    } },
  // "Creatures within 30 feet have disadvantage on attack rolls" (always on)
  { id: 'aura-weaken', kind: 'aura', where: ['trait'],
    re: re("^(?:hostile creatures|enemies|(?:any|each|all) (?:hostile |enemy )?creatures?) within (\\d+) (?:feet|ft\\.?) of SUBJ (?:has|have) disadvantage on (?:all )?(attack rolls|attack rolls and saving throws|saving throws and attack rolls)\\.?(?: |$)"),
    apply(m, P) {
      (/saving/i.test(m[2]) ? ['nearAttack', 'nearSave'] : ['nearAttack']).forEach(when => P.trait({ name: P.nm.name, when, if: [{ within: +m[1] }, { foe: true }], do: [{ disadvantage: true }] }));
      return `an aura: its enemies within ${m[1]} ft have Disadvantage on ${m[2].toLowerCase()} (War Table; its own side is spared).`;
    } },

  // ---------- damage it adds ----------
  // "deals an additional 4 (1d8) damage with its weapons when it hits a creature below its hit point maximum" (Colossus Slayer), "… if an ally is within 5 feet of the target"
  { id: 'extra-vs-hurt', kind: 'rider', where: ['trait'],
    re: re("\\bdeals? (?:an? )?(?:additional|extra) (?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?)\\)? ?([a-z]+ )?damage\\b[^.]*?\\b(?:(below (?:its|their) (?:hit point )?maximum|missing (?:any )?(?:of its )?hit points|doesn't have all (?:of )?its hit points)|if (?:an|one of (?:its|his|her|their)|at least one of (?:its|his|her|their)|another) (?:ally|allies|enemy of the target) is within (\\d+) (?:feet|ft\\.?) of (?:the target|it))"),
    apply(m, P) {
      const fx = typed(cleanDice(m[1]), m[2]), hurt = !!m[3];
      P.trait(Object.assign({ name: P.nm.name, when: 'onHit', if: [hurt ? { targetHurt: true } : { targetNearAlly: +m[4] }], do: [{ extraDamage: fx }] }, /\bonce (?:per|a|each|on each)\b|\bonly once\b/i.test(P.text) || hurt ? { once: 'turn' } : {}));
      return `+${fx.dice}${fx.type ? ' ' + fx.type : ''} on a hit${hurt ? ' once a turn against a creature missing hit points' : ` when an ally is within ${m[4]} ft of the target`} (War Table).`;
    } },
  // "If X flies 30 feet before making an attack, it deals 7 (2d6) extra damage", "moves at least 20 feet … deals an extra …"
  { id: 'run-up', kind: 'charge', where: ['trait'],
    re: re("^If SUBJ (flies|moves|runs) (?:at least )?(\\d+) (?:feet|ft\\.?)[^.]*? (?:before|and then|prior to)[^.]*?\\battack[^.]*? deals? (?:an? )?(?:extra |additional )?(?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?)\\)? ?(?:extra |additional )?([a-z]+ )?damage"),
    apply(m, P) {
      const fx = typed(cleanDice(m[3]), m[4]);
      P.trait({ name: P.nm.name, when: 'onHit', if: [{ ownTurn: true }, { moved: +m[2] }], once: 'turn', do: [{ extraDamage: fx }] });
      return `+${fx.dice}${fx.type ? ' ' + fx.type : ''} on a hit after moving ${m[2]}+ ft that turn (War Table${/flies/i.test(m[1]) ? '; that it flew is not checked' : ''}).`;
    } },
  // "deals an additional 2d6 Force damage on each of its attacks with its natural weapons"
  { id: 'extra-every-hit', kind: 'rider', where: ['trait', 'action'],
    re: re("^(?:SUBJ|SUBJ(?:'s)? (?:weapon |melee |natural )*attacks) deals? an (?:additional|extra) (?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?)\\)? ?([a-z]+ )?damage (?:on|with) (?:each of |all (?:of )?|every one of )?(?:its|his|her|their) (melee |weapon )?attacks\\b"),
    apply(m, P) {
      if (/\bincluded\b|\balready\b/i.test(P.text)) return false;
      const fx = typed(cleanDice(m[1]), m[2]);
      P.trait({ name: P.nm.name, when: 'onHit', if: /melee/i.test(m[3] || '') ? [{ melee: true }] : [], do: [{ extraDamage: fx }] });
      return `+${fx.dice}${fx.type ? ' ' + fx.type : ''} on each hit (War Table).`;
    } },
  // "adds 10 (3d6) necrotic damage to its next vine grasp attack"
  { id: 'next-attack', kind: 'rider', where: ['bonus', 'action'],
    re: re("^SUBJ (?:adds?|deals?) (?:an (?:extra|additional) )?(?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?)\\)? ?([a-z]+ )?damage (?:to|on|with) (?:its|his|her|their) next [^.]*?\\b(?:attack|hit)"),
    apply(m, P) {
      selfBuff(P, { duration: 'until next attack made', damage: cleanDice(m[1]) });
      return `+${cleanDice(m[1])} on its next attack${m[2] ? ` (its ${m[2].trim()} type is not kept apart)` : ''}.`;
    } },

  // "The wight's next attack with its crossbow deals an extra 21 (6d6) necrotic damage. On a hit, the target must succeed on a DC 16 …" (docs/ai-v2.md
  // "Accuracy check on fanmade imports"): before the save reader, which would make a save of it
  { id: 'next-attack-of', kind: 'rider', where: ['bonus', 'action'], first: true,
    re: re("^(?:The [\\w'’ -]+?['’]s|WHO['’]s|Its|His|Her|Their) next [^.]*?\\b(?:attack|hit)\\b[^.]*?\\bdeals? (?:an? )?(?:extra|additional) (?:\\d+ ?\\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?)\\)? ?([a-z]+ )?damage"),
    apply(m, P) {
      const rest = P.text.slice(m[0].length).replace(/^[.\s]+/, '').split(/\.\s/)[0].replace(/\.$/, '');
      selfBuff(P, { duration: 'until next attack made', damage: cleanDice(m[1]) });
      return `+${cleanDice(m[1])} on its next attack${m[2] ? ` (its ${m[2].trim()} type is not kept apart)` : ''}.${rest ? ` "${rest}" isn't modelled.` : ''}`;
    } },
  // "For the next minute, the captain gains a +2 bonus to her saving throws and attack rolls, and she regains 3 hit points at the start of each of her turns"
  { id: 'empower', kind: 'buff', where: ['bonus', 'action'], first: true,
    re: re("\\bfor (?:the next|1|one) minute,? (?:SUBJ|he|she|they) (?:gains?|has|have) an? \\+(\\d+) bonus to ((?:[^.,;]|, (?:and )?(?=(?:attack rolls|damage rolls|saving throws)))*)"),
    apply(m, P) {
      if (/\b(?:each|every|one|all|any) (?:other )?(?:willing )?(?:creature|all(?:y|ies)|target)\b/i.test(P.text)) return false;
      const what = m[2].split(/,? and (?:he|she|it|they|the) /i)[0], buff = { duration: 'entire encounter' }, got = [];
      if (/\battack rolls\b/i.test(what)) { buff.toHit = +m[1]; got.push('attack rolls'); }
      if (/\bsaving throws\b/i.test(what)) { buff.save = +m[1]; got.push('saving throws'); }
      if (/\bdamage rolls\b/i.test(what)) { buff.damage = +m[1]; got.push('damage rolls'); }
      if (!got.length) return false;
      selfBuff(P, buff);
      const rest = P.text.slice(m.index + m[0].length).split(/\.(?:\s|$)/)[0].replace(/^[,\s]*(?:and )?/, '');
      return `+${m[1]} to its ${got.join(' and ')} for the fight.${rest ? ` "${rest}" isn't modelled.` : ''}`;
    } },

  // ---------- at 0 hit points ----------
  { id: 'fortitude-2', kind: 'survival', where: ['trait'],
    re: re("\\bif damage reduces SUBJ to 0 hit points,? (?:SUBJ )?(?:must )?makes? a Constitution saving throw\\b[^.]*\\b5 (?:\\+|plus) the damage[\\s\\S]*?drops? to 1 hit point"),
    apply(m, P) {
      const radiant = /\bradiant\b/i.test(P.text), crit = /\bcritical hit\b/i.test(P.text);
      P.h.ext.undeadFortitude = { radiant, crit };
      return `at 0 hit points a Constitution save (DC 5 + the damage) leaves it at 1 hit point${radiant || crit ? ', unless the damage is ' + [radiant ? 'radiant' : '', crit ? 'from a critical hit' : ''].filter(Boolean).join(' or ') : ''} (War Table).`;
    } },
  { id: 'relentless-2', kind: 'survival', where: ['trait'],
    re: re("\\bif SUBJ takes? (\\d+) (?:points of )?damage or less that would reduce (?:it|him|her|them) to 0 hit points,? (?:it|he|she|they) (?:is|are|drops?) (?:reduced )?to 1 hit point"),
    apply(m, P) { P.h.ext.relentless = { max: +m[1] }; return `damage of ${m[1]} or less that would drop it to 0 leaves it at 1 hit point, once a fight (War Table).`; } },
  // "When X is reduced to 0 hit points (and not killed outright), it can choose to drop to 1 hit point instead"
  { id: 'drop-to-one', kind: 'survival', where: ['trait', 'reaction'],
    re: re("\\b(?:when|if|the first time)(?:ever)? (?:SUBJ (?:is|are|would be|drops?|would drop|falls?) (?:reduced )?|damage (?:would )?reduces? SUBJ )to 0 hit points?\\b[^.]*?,? (?:SUBJ )?(?:can (?:choose to )?|chooses to |instead )?(?:drops?|falls?|is reduced|be reduced|remains?|go(?:es)?) (?:instead )?(?:to|at|with) 1 hit point"),
    apply(m, P) {
      const how = undying(P, 1);
      return `at 0 hit points it is at 1 instead, ${how} (War Table).${/\bcritical hit\b/i.test(P.text) ? ' That a critical hit gets through isn\'t checked.' : ''}`;
    } },
  // "its current hit point total is instead reset to 184 hit points", "instantly resets to 460 hit points", "causing her to regain 444 hit points"
  { id: 'second-life', kind: 'phase', where: ['trait'],
    re: re("\\b(?:when|if)(?:ever)? SUBJ (?:is|would be|reaches|drops?|falls?)(?: reduced)?(?: to)? 0 hit points\\b[\\s\\S]*?\\b(?:resets? to|reset to|regains?|returns? (?:to life )?with|comes? back with|rises? (?:again )?with) (\\d+) hit points"),
    apply(m, P) {
      const how = undying(P, +m[1]);
      return `at 0 hit points it is back at ${m[1]}, ${how} (War Table).${/\brecharges?\b|\bregains? any\b|\bresets? it/i.test(P.text) ? ' What it gets back or does besides at that moment is left out.' : ''}`;
    } },
  // "Upon death, explodes dealing 3d6 fire damage in a 10-foot radius", "each creature within 15 feet takes 22 (4d10) radiant damage"
  { id: 'burst-no-save', kind: 'death burst', where: ['trait'],
    re: /\b(?:(?:upon|on) (?:its |his |her )?death|(?:when|if|whenever)\b[^.]{0,80}?\b(?:dies|reduced to 0 (?:hp|hit points)|drops to 0 (?:hp|hit points))|explodes upon death)\b/i,
    apply(m, P) {
      if (/\bDC\s*\d|\bharmless/i.test(P.text)) return false;
      const d = P.text.match(/(?:(\d+) \()?(\d+d\d+(?: ?\+ ?\d+)?)\)? ?([a-z]+ )?(?:damage|,)|\btakes? (\d+) ([a-z]+ )?damage/i), r = P.text.match(/(\d+)[- ]?(?:foot|feet|ft\.?)/i);
      if (!d || !r || !/\bexplo|\beach creature|\ball creatures|\bburst/i.test(P.text)) return false;
      const type = String(d[3] || d[5] || '').trim().toLowerCase(), ft = +r[1];
      P.action(Object.assign({ name: P.nm.name, actionSlot: -1, freq: 'at will', condition: 'default', targets: ft >= 15 ? 3 : ft >= 10 ? 2 : 1, type: 'atk', dpr: d[2] ? cleanDice(d[2]) : +d[4], toHit: 30, useSaves: true, target: 'enemy with most HP',
        ext: Object.assign({ range: ft, saveAbility: 'dex', noSave: true, area: { shape: 'emanation', size: ft } }, DAMAGE_TYPES.indexOf(type) >= 0 ? { damageType: type } : {}) }));
      return `when it drops, ${d[2] ? cleanDice(d[2]) : d[4]} ${type} damage to every creature within ${ft} ft with no save${/\bcritical hit\b/i.test(P.text) ? ' (not on a critical hit against it)' : ''} (War Table).`;
    } },
  // "When it hits a creature with an attack, the target must succeed on a DC 16 Wisdom saving throw or become frightened for 1 minute": on every hit
  { id: 'every-hit-save', kind: 'hit rider', where: ['trait'],
    re: re("^(?:when|whenever|each time) SUBJ hits (?:a|another) (?:creature|target)(?: with (?:an?|its|his|her) (melee |ranged )?(?:weapon )?attacks?)?,? (?:the target|that creature|the creature|it) must (?:succeed on|make) an? DC (\\d+) (" + ABS + ") saving throw or (?:be|become|is|be knocked) (blinded|frightened|incapacitated|paralyzed|poisoned|prone|restrained|stunned)\\b([^.]*)"),
    apply(m, P) {
      const c = m[4].charAt(0).toUpperCase() + m[4].slice(1).toLowerCase(), t = P.text, save = { ability: ab3(m[3]), dc: +m[2] };
      const lasts = /\brepeats? the saving throw\b/i.test(t) ? 'save' : /\buntil the start of (?:its|the target's|the creature's) next turn\b/i.test(m[5]) ? 'startNext' : /\bnext turn\b|\b(?:1|one) round\b/i.test(m[5]) ? 'next' : 'fight';
      const immune = /\bimmune to\b[^.]*\b24 hours\b/i.test(t);
      P.trait({ name: P.nm.name, when: 'onHit', if: /melee/i.test(m[1] || '') ? [{ melee: true }] : /ranged/i.test(m[1] || '') ? [{ ranged: true }] : [],
        do: [{ condition: Object.assign({ name: c, save }, c === 'Prone' ? {} : { lasts }, immune ? { immune: true } : {}) }] });
      return `a creature it hits makes a DC ${m[2]} ${m[3]} save or is ${m[4].toLowerCase()}${lasts === 'save' ? ' (save ends)' : ''}${immune ? '; a success makes it immune for the rest of the fight' : ''} (War Table).${/\bspeed (?:becomes|is|is reduced to) 0\b/i.test(t) ? ' That its speed is 0 isn\'t modelled.' : ''}`;
    } },
  // "A creature that touches it, hits it with a melee attack while within 5 feet of it, or starts its turn within 10 feet of it takes 13 (3d8) lightning damage"
  { id: 'touch-or-near', kind: 'retaliation', where: ['trait'],
    re: re("^(?:a|any) creature that (?:touches SUBJ(?:,| or) )?(?:or )?hits (?:it|him|her|them|SUBJ) with a melee (?:weapon )?attack(?: while within (\\d+) (?:feet|ft\\.?) of (?:it|him|her|them))?,? or starts its turn within (\\d+) (?:feet|ft\\.?) of SUBJ,? takes (?:\\d+ \\()?(\\d*d\\d+(?: ?\\+ ?\\d+)?)\\)? ([a-z]+) damage"),
    apply(m, P) {
      const dmg = typed(cleanDice(m[3]), m[4]);
      P.trait({ name: P.nm.name, when: 'onDamaged', if: [{ attack: true }, { melee: true }].concat(m[1] ? [{ within: +m[1] }] : []), do: [{ damage: dmg }] });
      P.trait({ name: P.nm.name, when: 'nearTurnStart', if: [{ within: +m[2] }], do: [{ damage: Object.assign({}, dmg) }] });
      return `${dmg.dice} ${m[4].toLowerCase()} damage to whoever hits it in melee${m[1] ? ' within ' + m[1] + ' ft' : ''}, and to a creature that starts its turn within ${m[2]} ft (War Table).`;
    } },
  // "… takes 4 (1d8) poison damage and adheres to it. A Huge or smaller creature adhered to it is also grappled by it (escape DC 12)"
  { id: 'adhere', kind: 'grab', where: ['trait'], also: true, both: true,
    re: re("\\badheres? to (?:SUBJ|anything that touches (?:it|him|her|them))\\. A (Tiny|Small|Medium|Large|Huge|Gargantuan) or smaller creature adhered to SUBJ is (?:also )?grappled by (?:it|him|her|them) \\(escape DC (\\d+)\\)(\\. Ability checks made to escape this grapple have disadvantage)?"),
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'onDamaged', if: [{ attack: true }, { melee: true }], do: [{ grapple: Object.assign({ escape: +m[2], maxSize: m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() }, m[3] ? { dis: true } : {}) }] });
      return `a ${m[1]} or smaller creature that hits it with a melee attack is stuck to it: grappled, escape DC ${m[2]}${m[3] ? ' at Disadvantage' : ''} (War Table).`;
    } },
  // Disciple of Life: "Whenever it uses a spell of 1st level or higher to restore hit points to a creature, the creature regains additional hit points equal to 2 + the spell's level"
  { id: 'disciple-of-life', kind: 'healing', where: ['trait'],
    re: re("\\b(?:when|whenever|if) SUBJ (?:uses|casts) a spell\\b[^.]*\\b(?:restores?|regains?) hit points\\b[^.]*\\b(?:additional|extra) (?:number of )?hit points equal to 2 ?(?:\\+|plus) the spell's level"),
    apply(m, P) { P.h.ext.disciple = true; return 'its healing spells restore 2 + the spell\'s level more hit points (War Table).'; } },
  // "When X reduces a creature to 0 hit points, it regains 15 hit points"
  { id: 'kill-heal', kind: 'healing', where: ['trait'],
    re: re("\\bwhen(?:ever)? SUBJ (?:reduces|drops|kills) (?:a|an|another) (?:hostile |living )?creature(?: to 0 hit points)?[^.,]*,? (?:SUBJ )?(regains?|gains?) (?:\\d+ \\()?(\\d+(?:d\\d+(?: ?\\+ ?\\d+)?)?)\\)? (temporary )?hit points"),
    apply(m, P) {
      const v = /d/.test(m[2]) ? cleanDice(m[2]) : +m[2];
      P.h.ext.killHeal = Object.assign({ n: v }, m[3] ? { temp: true } : {});
      return `${v} ${m[3] ? 'temporary ' : ''}hit points when it drops a creature (War Table).`;
    } },

  // ---------- hit points every turn ----------
  { id: 'turn-temp', kind: 'healing', where: ['trait'],
    re: re("\\bgains? (?:\\d+ \\()?(\\d+(?:d\\d+(?: ?\\+ ?\\d+)?)?)\\)? temporary hit points (?:at|if)?\\b[^.]*"),
    apply(m, P) {
      if (!/\b(?:start|beginning) of (?:each of )?(?:its|his|her|their) turns?\b|\bstarts? (?:its|his|her|their) turn\b/i.test(P.text.split('. ')[0]) || /\b(?:allies|creatures?) within\b/i.test(P.text)) return false;
      const v = /d/.test(m[1]) ? cleanDice(m[1]) : +m[1];
      P.trait({ name: P.nm.name, when: 'turnStart', if: [{ standing: true }], do: [{ tempHp: { n: v } }] });
      return `${v} temporary hit points at the start of each of its turns (War Table).${/\bsunlight\b|\brunning water\b/i.test(P.text) ? ' Fewer in sunlight or running water isn\'t checked.' : ''}`;
    } },
  { id: 'turn-heal', kind: 'healing', where: ['trait'],
    re: re("\\bregains? (?:\\d+ \\()?(\\d+(?:d\\d+(?: ?\\+ ?\\d+)?)?)\\)? (?:missing )?hit points (?:at the (?:start|beginning) of (?:each of )?(?:its|his|her|their) turns?|if (?:it|he|she|they) starts? (?:its|his|her|their) turn)\\b([^.]*)"),
    apply(m, P) {
      const rest = m[2] || '', cond = [{ standing: true }];
      let say = '';
      if (/\bdim light or darkness\b/i.test(rest)) { cond.push({ inLight: 'dim', orDarker: true }); say = ' in dim light or darkness'; }
      else if (/\b(?:isn't|not) in sunlight\b/i.test(rest)) { cond.push({ inLight: 'bright', orDarker: true }); say = ' out of sunlight'; }
      else if (/\bin (?:direct )?sunlight\b/i.test(rest)) { cond.push({ inLight: 'sun' }); say = ' in sunlight'; }
      else if (rest.replace(/\b(?:if|and|while|with|as long as|it|he|she|they|has|have|is|at least 1|hit points?|alive|conscious)\b|[\s,]/gi, '')) return false;
      const v = /d/.test(m[1]) ? cleanDice(m[1]) : +m[1];
      P.trait({ name: P.nm.name, when: 'turnStart', if: cond, do: [{ heal: { n: v } }] });
      return `${v} hit points back at the start of each of its turns${say} (War Table).${/\btakes [^.]*damage\b[^.]*\b(?:doesn't|does not) function\b/i.test(P.text) ? ' The damage that stops it isn\'t checked.' : ''}`;
    } },
  { id: 'hit-heal', kind: 'healing', where: ['trait'],
    re: re("\\bSUBJ regains? (?:\\d+ \\()?(\\d+(?:d\\d+(?: ?\\+ ?\\d+)?)?)\\)? hit points when(?:ever)? (?:it|he|she|they) hits? (?:a|any|another) creature with an? (melee )?(?:weapon )?attack"),
    apply(m, P) {
      const v = /d/.test(m[1]) ? cleanDice(m[1]) : +m[1];
      P.trait({ name: P.nm.name, when: 'onHit', if: m[2] ? [{ melee: true }] : [], do: [{ heal: { n: v } }] });
      return `${v} hit points back on each ${m[2] ? 'melee ' : ''}hit (War Table).${/\b(?:undead|construct|blood)\b/i.test(P.text) ? ' Which creatures it works on isn\'t checked.' : ''}`;
    } },

  // ---------- hurting whoever hits it ----------
  // "Any melee attacker that hits X takes 21 (1d20 + 9) acid damage", "When a creature hits X with an unarmed strike, that creature takes …", "use its reaction to deal 7 (2d6) … to the attacker"
  { id: 'retaliate-2', kind: 'retaliation', where: ['trait', 'reaction'], also: true,
    re: re("\\b(?:when(?:ever)?|if|each time|any time|any|a|each)\\b[^.]{0,60}?\\b(?:hits?|is hit|damages?|is damaged|takes damage|attacks?)\\b[^.]*?\\b(?:(?:takes?|suffers?) (?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?|\\d+)\\)? ([a-z]+) damage|deals? (?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?|\\d+)\\)? ([a-z]+) damage to (?:the attacker|that creature|the creature|it))"),
    apply(m, P) {
      if ((P.h.ext.traits || []).some(t => t.name === P.nm.name) || (P.where === 'trait' && /\bSUBJ hits\b/.test(m[0]))) return false;
      const say = m[0].toLowerCase(), dice = m[1] || m[3], type = (m[2] || m[4]).toLowerCase();
      if (DAMAGE_TYPES.indexOf(type) < 0 || /\bDC\s*\d|\bsaving throw\b/i.test(P.text) || /\b(?:start|end)s? (?:of )?(?:its|their) turn|\bwithin (?:1|2|3|4|6)\d* (?:feet|ft)/i.test(say)) return false;
      // whoever is hit must be this creature: "a creature hits it", "it is hit"; not "when it hits a creature"
      const own = String(P.h.name || '').split(/[\s,]+/).filter(w => w.length > 2).map(w => w.toLowerCase().replace(/[^\w'’-]/g, ''));
      const obj = say.match(/\b(?:hits?|damages?|attacks?) (?:it|him|her|them|(?:the )?([\w'’-]+(?: [\w'’-]+){0,3}?))(?= with| takes|,| while| from|$)/), self = /\b(?:is hit|takes damage|is damaged)\b/.test(say);
      if (!self && !(obj && (!obj[1] || own.some(w => obj[1].indexOf(w) >= 0)))) return false;
      if (/^(?:when(?:ever)?|if) (?:it|he|she) hits/.test(say)) return false;
      const cond = [{ attack: true }], melee = /\bmelee\b|\bunarmed strike\b|\btouch/.test(say), ranged = !melee && /\branged\b/.test(say);
      if (melee) cond.push({ melee: true }); else if (ranged) cond.push({ ranged: true });
      const near = say.match(/within (\d+) (?:feet|ft)/); if (near) cond.push({ within: +near[1] });
      const react = P.where === 'reaction' || /\breaction\b/.test(say);
      P.trait(Object.assign({ name: P.nm.name, when: 'onDamaged', if: cond, do: [{ damage: { dice: /d/.test(dice) ? cleanDice(dice) : dice, type } }] }, react ? { reaction: true } : {}));
      return `retaliation: whoever hits it${melee ? ' in melee' : ranged ? ' at range' : ''} takes ${cleanDice(dice)} ${type}${react ? ', its reaction' : ''} (War Table, on a hit that deals damage${/unarmed/.test(say) ? '; any melee hit, not only an unarmed one' : ''}).`;
    } },
  { id: 'retaliate-save', kind: 'retaliation', where: ['trait', 'reaction'],
    re: re("\\bwhen(?:ever)? (?:a|an|any) (?:creature|attacker|enemy)\\b[^.]*? hits (?:SUBJ) with an? (melee |ranged )?(?:weapon )?attack\\b[\\s\\S]*?\\bDC (\\d+) (" + ABS + ") saving throw(?: or take|[\\s\\S]*?\\btak(?:es|ing)) (?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?)\\)? ([a-z]+) damage"),
    apply(m, P) {
      const half = /\bhalf (?:as much|the|that)\b/i.test(P.text), type = m[5].toLowerCase();
      if (DAMAGE_TYPES.indexOf(type) < 0) return false;
      const react = P.where === 'reaction', cond = [{ attack: true }].concat(/melee/i.test(m[1] || '') ? [{ melee: true }] : /ranged/i.test(m[1] || '') ? [{ ranged: true }] : []);
      P.trait(Object.assign({ name: P.nm.name, when: 'onDamaged', if: cond, do: [{ damage: { dice: cleanDice(m[4]), type, save: Object.assign({ ability: ab3(m[3]), dc: +m[2] }, half ? { half: true } : {}) } }] }, react ? { reaction: true } : {}));
      return `retaliation: whoever hits it${m[1] ? ` with a ${m[1].trim()} attack` : ''} makes a DC ${m[2]} ${m[3]} save against ${cleanDice(m[4])} ${type}${half ? ', half on a success' : ''}${react ? ' (its reaction)' : ''} (War Table).`;
    } },

  // ---------- ground and movement ----------
  { id: 'rough-aura', kind: 'aura', where: ['trait'], also: true, both: true,
    re: re("\\bthe (?:ground|area|floor|terrain)(?: in a radius of)? within (\\d+) (?:feet|ft\\.?) of SUBJ is (?:considered )?difficult terrain\\b"),
    apply(m, P) {
      if (P.h.ext.auraZone || gated(P.text)) return false;
      P.h.ext.auraZone = { name: P.nm.name, size: +m[1], rough: 1 };
      return `the ground within ${m[1]} ft of it is difficult terrain, moving with it (War Table).${/\bcan't take reactions|\bcannot take reactions/i.test(P.text) ? ' That creatures there can\'t take reactions isn\'t modelled.' : ''}`;
    } },
  { id: 'bonus-dash', kind: 'movement', where: ['bonus', 'trait'],
    re: re("^(?:As a bonus action,? |On each of POSS turns,? )?SUBJ (?:can )?(?:use (?:its|his|her|their|a) bonus action to )?(?:takes?|uses?) the (Dash|Disengage)(?:(?:, | or |, or )(?:the )?(Dash|Disengage|Hide|Dodge))*(?: actions?)?(?: as a bonus action)?(?: on each of (?:its|his|her|their) turns)?\\.?$"),
    apply(m, P) {
      if (P.where === 'trait' && !/bonus action/i.test(P.text)) return false;
      if (/\bDash\b/i.test(P.text)) { P.h.ext.bonusMove = 'speed'; P.h.ext.bonusMoveName = P.nm.name; }
      if (/\bDisengage\b/i.test(P.text)) P.h.ext.bonusDisengage = true;
      return `a bonus action to ${[/\bDash\b/i.test(P.text) ? 'Dash' : '', /\bDisengage\b/i.test(P.text) ? 'Disengage' : ''].filter(Boolean).join(' or ')} (War Table).`;
    } },

  // "The harlequin may dash as a bonus action."
  { id: 'bonus-dash-as', kind: 'movement', where: ['bonus', 'trait'],
    re: re("^SUBJ (?:can|may) (dash|disengage)(?:(?:, | or |, or )(dash|disengage|hide))* as a bonus action\\b"),
    apply(m, P) {
      const dash = /\bdash\b/i.test(m[0]), dis = /\bdisengage\b/i.test(m[0]);
      if (dash) { P.h.ext.bonusMove = 'speed'; P.h.ext.bonusMoveName = P.nm.name; }
      if (dis) P.h.ext.bonusDisengage = true;
      return `a bonus action to ${[dash ? 'Dash' : '', dis ? 'Disengage' : ''].filter(Boolean).join(' or ')} (War Table).`;
    } },
  // "Magical darkness doesn't impede the minion's darkvision", whatever the trait is called (the header reads it: ext.senses.devil)
  { id: 'dark-sight', kind: 'senses', where: ['trait'],
    re: /\bmagical darkness (?:doesn['’]?t|does not) impede\b/i,
    apply() { return 'it sees through magical darkness (War Table).'; } },
  // "Moving through nonmagical difficult terrain doesn't cost the harlequin extra feet of movement"
  { id: 'light-step', kind: 'movement', where: ['trait'], also: true, both: true,
    re: /\b(?:moving|movement) through (?:non-?magical )?difficult terrain (?:doesn['’]?t cost|does not cost|costs)\b[^.]*\b(?:extra|no additional)\b[^.]*/i,
    apply() { return 'that difficult terrain costs it no extra movement isn\'t modelled.'; } },

  // ---------- AC and other things it does for itself ----------
  // "gains resistance to bludgeoning, … damage and a +2 bonus to its AC until the start of its next turn"
  { id: 'brace-up', kind: 'defence', where: ['action', 'bonus', 'legendary', 'lair'],
    re: re("^SUBJ (?:gains?|has|adds?|gets?)\\b[^.]*?(?:\\+(\\d+)(?: bonus)?|(\\d+)) to (?:its|his|her|their|it's) (?:AC|Armor Class)\\b[^.]*?\\buntil the (?:start|end|beginning) of (?:its|his|her|their) next turn"),
    apply(m, P) {
      const ac = +(m[1] || m[2]), r = m[0].match(/\bresistance to ([^.]*?) damage/i), types = r ? (r[1].toLowerCase().match(/[a-z]+/g) || []).filter(x => DAMAGE_TYPES.indexOf(x) >= 0) : [];
      selfBuff(P, { duration: '1 round', ac }, types.length ? { resist: types } : {});
      return `+${ac} AC${types.length ? ' and resistance to ' + types.join(', ') : ''} for a round.`;
    } },
  { id: 'fade', kind: 'defence', where: ['action', 'bonus', 'legendary'],
    re: re("^SUBJ (?:magically )?(?:becomes?|turns?) invisible (?:until|for)\\b"),
    apply(m, P) {
      const s = P.text.split('.')[0], brk = /\b(?:attacks|makes an attack|casts)\b/i.test(s), conc = /\bconcentration\b/i.test(s), round = /\bturn\b|\bfor 1 round\b/i.test(s);
      if (!brk && !conc && !round && !/\bminute|\bhour/i.test(s)) return false;
      selfBuff(P, { duration: round ? '1 round' : 'entire encounter', condition: 'Invisible' }, Object.assign({ wtOnly: true }, brk ? { breakOnAct: true } : {}, conc ? { conc: true } : {}));
      return `Invisible ${round ? 'for a round' : 'for the fight'}${brk ? ', until it attacks or casts' : ''}${conc ? ', while it concentrates' : ''} (War Table).`;
    } },
  // "becomes invisible and can teleport to an unoccupied space … The invisibility lasts until she moves, attacks, or takes an action"
  { id: 'fade-hop', kind: 'defence', where: ['action', 'bonus', 'legendary'],
    re: re("^SUBJ (?:magically )?(?:becomes?|turns?) invisible and (?:can |may )?(?:magically )?teleports?\\b[^.]*"),
    apply(m, P) {
      const lasts = P.text.slice(m[0].length), brk = /\b(?:attacks|makes an attack|casts|takes an action)\b/i.test(lasts), round = !brk || /\bnext turn\b/i.test(lasts);
      selfBuff(P, { duration: round ? '1 round' : 'entire encounter', condition: 'Invisible' }, Object.assign({ wtOnly: true }, brk ? { breakOnAct: true } : {}));
      return `Invisible ${brk ? 'until it attacks or casts' : 'for a round'} (War Table); the teleport${/\bmoves\b/i.test(lasts) ? ' and that moving ends it' : ''} isn't modelled.`;
    } },
  { id: 'self-heal', kind: 'healing', where: ['action', 'bonus', 'legendary', 'lair'],
    re: re("^SUBJ (?:magically )?regains? (?:\\d+ \\()?(\\d+d\\d+(?: ?\\+ ?\\d+)?|\\d+)\\)? hit points\\b"),
    apply(m, P) {
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: P.nm.freq === 'at will' ? 'default' : 'not used yet', targets: 1, type: 'heal', amount: /d/.test(m[1]) ? cleanDice(m[1]) : m[1], target: 'self', ext: { range: 0 }, _cost: P.nm.cost });
      return null;
    } },
  // "enters a rage … advantage on Strength checks and Strength saving throws … +3 bonus to the damage roll … resistance to bludgeoning, piercing, and slashing"
  { id: 'rage', kind: 'rage', where: ['bonus', 'action', 'trait'],
    re: re("\\b(?:enters?|can enter|flies into|goes into) (?:into )?(?:a |an? [a-z]+ )(?:state of )?(?:rage|frenzy|fury)\\b"),
    apply(m, P) {
      if (/\bhalf (?:of )?(?:its|his|her|their) hit points\b/i.test(P.text)) return false;      // (set off by its wounds: the frenzy pattern)
      if (P.where === 'trait' && !/\bbonus action\b/i.test(P.text)) return false;
      const dm = P.text.match(/\+(\d+) bonus to (?:the |its |his |her |their )?(?:melee )?(?:weapon )?damage|\bextra (?:\d+ \()?(\d+d\d+(?: ?\+ ?\d+)?|\d+)\)? (?:[a-z]+ )?damage|\badds? (\d+) to (?:the )?damage/i);
      const rs = P.text.match(/\bresistance to ([^.;]*?) damage\b/i), all = rs && /^all\b/i.test(rs[1]);
      const types = !rs ? [] : all ? DAMAGE_TYPES.filter(x => !new RegExp('\\b' + x + '\\b').test((rs[1].match(/except ([^]*)$/i) || ['', ''])[1])) : (rs[1].toLowerCase().match(/[a-z]+/g) || []).filter(x => DAMAGE_TYPES.indexOf(x) >= 0);
      const str = /\badvantage on\b[^.;]*\bStrength\b[^.;]*\bsaving throws\b/i.test(P.text), atk = /\badvantage on (?:all )?(?:melee )?(?:weapon )?attack/i.test(P.text);
      if (!dm && !types.length && !atk) return false;
      const buff = { duration: 'entire encounter' }, v = dm && (dm[1] || dm[2] || dm[3]);
      if (v) buff.damage = cleanDice(v);
      if (atk) buff.condition = 'Attacks with Advantage';
      P.action({ name: P.nm.name, actionSlot: P.where === 'action' ? 0 : 1, freq: P.nm.freq === 'at will' ? { reset: 'sr', uses: 1 } : P.nm.freq, condition: 'not used yet', targets: 1, type: 'buff', target: 'self', buff,
        ext: Object.assign({ range: 0, endsOnIncap: true }, types.length ? { resist: types } : {}, str ? { strAdv: true } : {}) });
      return `a rage for the fight, ended by Incapacitated: ${[v ? `+${cleanDice(v)} damage` : '', types.length ? 'resistance to ' + types.join(', ') : '', atk ? 'Advantage on its attacks' : '', str ? 'Advantage on Strength saves' : ''].filter(Boolean).join(', ')}${P.nm.freq === 'at will' ? '; once a fight' : ''}.`;
    } },
  // "When the X is reduced to half its hit points or fewer, it enters a frenzy … advantage on melee attack rolls and its melee attacks deal an additional 10 (3d6) fire damage"
  { id: 'wounded-frenzy', kind: 'phase', where: ['trait'],
    re: re("\\b(?:when|while|if|once)(?:ever)? SUBJ (?:is|has|drops|falls)[^.,]*\\b(half|one-quarter|a quarter|one quarter|below 50%|50%) ?(?:of )?(?:(?:its|his|her|their) )?(?:maximum )?(?:hit points?|hp)?"),
    apply(m, P) {
      const pct = /quarter/i.test(m[1]) ? 25 : 50, rest = P.text.slice(m.index + m[0].length), said = [];
      const adv = rest.match(/\badvantage on (?:all )?(melee )?(?:weapon )?attack/i), dm = rest.match(/\bdeals? an (?:additional|extra) (?:\d+ \()?(\d+d\d+(?: ?\+ ?\d+)?|\d+)\)? ([a-z]+ )?damage/i);
      if (!adv && !dm) return false;
      if (adv) { P.trait({ name: P.nm.name, when: 'beforeAction', if: [{ hpBelow: pct }].concat(adv[1] ? [{ melee: true }] : []), do: [{ advantage: true }] }); said.push(`Advantage on its ${adv[1] ? 'melee ' : ''}attacks`); }
      if (dm && !/\bincluded in\b/i.test(rest)) { const fx = typed(cleanDice(dm[1]), dm[2]); P.trait({ name: P.nm.name, when: 'onHit', if: [{ hpBelow: pct }], do: [{ extraDamage: fx }] }); said.push(`+${fx.dice}${fx.type ? ' ' + fx.type : ''} a hit`); }
      if (!said.length) return false;
      return `at ${pct === 25 ? 'a quarter' : 'half'} of its hit points or fewer: ${said.join(', ')} (War Table).`;
    } },

  // ---------- reactions ----------
  // "adds +4 to it's AC against one melee attack that would hit it", "When attacked with a melee weapon it gets +2 AC"
  { id: 'parry-loose', kind: 'defence', where: ['reaction'],
    re: re("\\b(?:adds?|gains?|gets?|has|increases?)\\b[^.]*?\\+?(\\d+)(?: bonus)? (?:to (?:it's|its|his|her|their|the)? ?)?(?:AC|Armor Class)\\b"),
    apply(m, P) {
      // (whose AC: "the wearer gains", "that creature gains" is someone else's)
      if (/\b(?:that|the) creature's AC|\bally|\ballies|\btarget's AC|\b(?:wearer|target|creature|rider|mount|bearer) (?:gains?|adds?|gets?|has)\b/i.test(P.text)) return false;
      const ag = /\bmelee\b/i.test(P.text) ? 'melee' : /\branged\b/i.test(P.text) ? 'ranged' : null;
      selfReact(P, { ac: +m[1] }, ag ? { against: ag } : null);
      return `+${m[1]} AC against ${ag ? `a ${ag}` : 'an'} attack that would hit it.`;
    } },
  { id: 'shield-other', kind: 'defence', where: ['reaction', 'trait'],
    re: re("\\bwithin (\\d+) (?:feet|ft\\.?)[^.]*[\\s\\S]*?\\b(?:adds? (\\d+) to (?:that creature's|the creature's|the target's|its ally's|the ally's) AC|(?:that creature|the creature|the target|the ally) gains? a \\+(\\d+) bonus to (?:its |their )?AC)"),
    apply(m, P) {
      if (!/\battack/i.test(P.text) || (P.where === 'trait' && !/\breaction\b/i.test(P.text))) return false;
      P.trait({ name: P.nm.name, when: 'nearAttack', reaction: true, if: [{ foe: true }, { within: 600 }, { targetAlly: true }, { targetWithin: +m[1] }], do: [{ bonus: -(+(m[2] || m[3])) }] });
      return `its reaction gives an ally within ${m[1]} ft +${m[2] || m[3]} AC against an attack (War Table).`;
    } },
  // "When a creature attacks a target other than it that is within 5 feet of it, … impose disadvantage"
  { id: 'protection', kind: 'interpose', where: ['reaction', 'trait'],
    re: /\bwithin (\d+) (?:feet|ft\.?)\b[\s\S]*?\bimposes? disadvantage on (?:the|that) attack(?: roll)?\b|\bimposes? disadvantage on (?:the|that|an) attack(?: roll)? (?:made )?against (?:a creature|an ally|another creature)\b[^.]*?within (\d+) (?:feet|ft\.?)/i,
    apply(m, P) {
      if (!/\b(?:other than|an ally|another creature|friendly creature|one of (?:its|his|her|their) allies|creature within \d+ (?:feet|ft\.?) of [^.]*? is (?:hit|attacked|targeted))\b/i.test(P.text) || (P.where === 'trait' && !/\breaction\b/i.test(P.text))) return false;
      P.trait({ name: P.nm.name, when: 'nearAttack', reaction: true, if: [{ foe: true }, { within: 600 }, { targetAlly: true }, { targetWithin: +(m[1] || m[2]) }], do: [{ disadvantage: true }] });
      return `its reaction gives an attack on an ally within ${m[1] || m[2]} ft Disadvantage (War Table${/\bis hit\b/i.test(P.text) ? '; before the roll, not after the hit' : ''}).`;
    } },
  { id: 'dodge-one', kind: 'defence', where: ['reaction', 'trait'],
    re: re("\\bwhen(?:ever)? (?:a|an) (?:creature|attacker|enemy|attack)\\b[^.]*?(?:targets?|makes an attack (?:roll )?against|attacks) (?:SUBJ)\\b[\\s\\S]*?\\bimposes? disadvantage on (?:the|that) (?:attack(?: roll)?|roll)\\b"),
    apply(m, P) {
      if (P.where === 'trait' && !/\breaction\b/i.test(P.text)) return false;
      P.action({ name: P.nm.name, actionSlot: 4, freq: P.nm.freq, condition: 'default', targets: 1, type: 'debuff', saveDC: 99, target: 'enemy with highest DPR', buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' }, ext: { range: 60, selfOnly: true } });
      return 'its reaction gives an attack against it Disadvantage.';
    } },
  // "the damage it takes from the attack is reduced by 1d10 + 27", "reduces the damage by 16 (1d12 + 10)", for itself or "within 30 feet of it"
  { id: 'cut-damage', kind: 'defence', where: ['reaction', 'trait'],
    re: /\b(?:damage[^.]{0,50}? is reduced by|reduc(?:es?|ing) the (?:attack's |triggering )?damage(?: (?:it|he|she|they|taken|dealt|the \w+)[^.]{0,30}?)? by) (?:an amount equal to )?(?:\d+ \()?(\d+d\d+(?: ?\+ ?\d+)?|\d+)\)?(?! [a-z]+ damage)/i,
    apply(m, P) {
      if (/\bfall/i.test(P.text) || !/\battack|\bhit\b|\bmissile/i.test(P.text) || (P.where === 'trait' && !/\breaction\b/i.test(P.text))) return false;
      const n = /d/.test(m[1]) ? cleanDice(m[1]) : m[1], other = P.text.match(/\b(?:creature|ally|allies)\b[^.]{0,60}?\bwithin (\d+) (?:feet|ft\.?)[^.]*?\b(?:takes damage|is hit|is damaged)\b/i);
      if (other) {
        P.trait({ name: P.nm.name, when: 'allyDamaged', reaction: true, if: [{ within: +other[1] }, { attack: true }], do: [{ reduce: /d/.test(n) ? n : +n }] });
        return `its reaction takes ${n} off the damage of an attack on an ally within ${other[1]} ft (War Table).`;
      }
      const ag = /\branged\b|\bmissile\b/i.test(P.text) && !/\bmelee\b/i.test(P.text) ? 'ranged' : /\bmelee\b/i.test(P.text) && !/\branged\b/i.test(P.text) ? 'melee' : null;
      selfReact(P, { damageReduction: n }, Object.assign({ roll: true }, ag ? { against: ag } : {}));
      return `its reaction takes ${n} off the damage of a${ag ? ` ${ag}` : 'n'} attack that hits it (War Table).${/\bthrow|\bcatches\b/i.test(P.text) ? ' Catching or throwing it back is left out.' : ''}`;
    } },
  { id: 'resist-one', kind: 'defence', where: ['reaction'],
    re: re("\\b(?:gains?|has) resistance to (?:that|the|the triggering) (?:attack|damage|attack's damage|instance of damage)\\b"),
    apply(m, P) { if (/\bstill (?:deals?|does) its (?:original|full|normal|usual)\b/i.test(P.text)) return false; selfReact(P, { damageTakenMultiplier: 0.5 }, /\battack\b/i.test(P.text) ? { roll: true } : null); return 'its reaction halves the damage of a hit (War Table).'; } },
  // "When a creature it can see within 60 feet takes damage, it can take the damage instead"
  { id: 'take-the-hit', kind: 'interpose', where: ['reaction', 'trait'],
    re: /\bwithin (\d+) (?:feet|ft\.?)\b[^.]*?\b(?:takes? damage|is hit|is targeted|is attacked)\b[^.]*?\b(?:takes?|suffers?|becomes the target of) (?:all (?:of )?)?(?:the|that) (?:damage|attack|hit)(?: instead)?\b/i,
    apply(m, P) {
      if (P.where === 'trait' && !/\breaction\b/i.test(P.text)) return false;
      P.trait({ name: P.nm.name, when: 'allyDamaged', reaction: true, if: [{ within: +m[1] }, { attack: true }], do: [{ redirect: 'all' }] });
      return `its reaction takes a hit in place of an ally within ${m[1]} ft (War Table).${/\bBoth\b|\btemporary hit points\b|\badvantage\b/i.test(P.text) ? ' What else it gives is left out.' : ''}`;
    } },
  // "When a creature within 20 feet fails a saving throw, X gains 10 temporary hit points" / "regains 5 hit points"
  { id: 'reactive-heads-count', kind: 'reaction economy', where: ['trait'],
    re: re("\\bcan take (?:up to )?(one|two|three|four|five|\\d+) reactions? (?:each round|per round|a round|(?:on|in) (?:every|each) (?:turn|creature's turn)|per turn)|\\bcan take (?:one|a) reaction (?:on|in) (?:each|every)(?: creature's)? turn"),
    apply(m, P) {
      if (!/\b(?:every|each|per)\b[^.]*\bturn\b/i.test(m[0])) return false;
      P.h.ext.reactive = true;
      return 'a reaction on every turn (War Table).';
    } },

  // ---------- possession (docs/ai-v2.md "Fanmade statblocks, round 3") ----------
  { id: 'possession', kind: 'possession', where: ['action'], first: true,
    re: re("\\b(?:one|a) (?:([a-z]+)\\b[^.]*?)?within (\\d+) (?:feet|ft\\.?)[^.]*?\\bDC (\\d+) (" + ABS + ") saving throw or be possessed by\\b|\\b(" + ABS + ") Saving Throw: DC (\\d+), one ([a-z]+)?[^.]*?within (\\d+) (?:feet|ft\\.?)[^]*?\\bFailure:[^.]*\\bpossessed by\\b"),
    apply(m, P) {
      const KIND = ['humanoid', 'beast', 'undead', 'corpse', 'construct', 'giant'], k = String(m[1] || m[7] || '').toLowerCase();
      if (k === 'corpse') return false;
      const dc = +(m[3] || m[6]), ab = ab3(m[4] || m[5]), ft = +(m[2] || m[8]);
      P.action({ name: P.nm.name, actionSlot: 0, freq: P.nm.freq, condition: P.nm.freq === 'at will' ? 'default' : 'is available', targets: 1, type: 'debuff', saveDC: dc, target: 'enemy with highest DPR', buff: { duration: 'entire encounter', condition: 'Incapacitated' },
        ext: Object.assign({ range: ft, saveAbility: ab, possess: true }, KIND.indexOf(k) >= 0 ? { targetTypes: [k] } : {}) });
      return `on a failed DC ${dc} save it disappears into the target and fights with its body (the body's weapon attacks alone) until the body drops to 0 hit points or the fight ends (War Table; the export has the target Incapacitated). It never leaves the body on its own, and turning or Dispel Evil and Good doesn't drive it out.`;
    } },

  // ---------- a second try, a second action, hard to hit ----------
  // "The knight can reroll a saving throw it fails. It must use the new roll."
  { id: 'reroll-save', kind: 'defence', where: ['trait'],
    re: re("^SUBJ (?:can |may )?re-?rolls? a (?:failed saving throw|saving throw (?:that )?(?:it|he|she|they) fails?)\\b"),
    apply(m, P) {
      const uses = P.nm.freq && typeof P.nm.freq === 'object' && P.nm.freq.uses ? P.nm.freq.uses : 1;
      P.h.ext.indomitable = { uses, bonus: 0 };
      return `rerolls a failed save that matters, ${uses} a day (War Table).`;
    } },
  // "On the goblin's turn, it can take one additional action on top of its regular action and a possible bonus action"
  { id: 'extra-action', kind: 'action economy', where: ['trait'],
    re: re("\\b(?:SUBJ|it|he|she|they) can take (?:one|an) (?:additional|extra) action\\b(?! (?:that|to|only|each|on each))"),
    apply(m, P) {
      if (P.nm.freq === 'at will') return false;      // (no limit given: a routine of its own, not a surge)
      P.action({ name: P.nm.name, actionSlot: 1, freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, extraAction: true, wtOnly: true } });
      return `one more action on its turn (War Table only; the export leaves it out).${/\bWhen (?:it|he|she) does so\b/i.test(P.text) ? ' What it gives its allies is left out.' : ''}`;
    } },
  { id: 'blurred-2', kind: 'defence', where: ['trait'],
    re: re("^Attack rolls against SUBJ (?:are made with|have) disadvantage unless (?:SUBJ|it|he|she) (?:is|has the) (?:incapacitated|restrained)"),
    apply(m, P) { P.h.ext.blurred = true; return `attack rolls against it have Disadvantage while it is not Incapacitated (War Table).${/restrained/i.test(P.text) ? ' That being Restrained ends it is left out.' : ''}`; } },
  // "If the mystic starts its turn with at least 1 hit point, it gains 5 temporary hit points"
  { id: 'turn-temp-2', kind: 'healing', where: ['trait'],
    re: re("^If SUBJ starts (?:its|his|her|their) turn with at least 1 hit point, (?:it|he|she|they) gains? (?:\\d+ \\()?(\\d+(?:d\\d+(?: ?\\+ ?\\d+)?)?)\\)? temporary hit points"),
    apply(m, P) {
      const v = /d/.test(m[1]) ? cleanDice(m[1]) : +m[1];
      P.trait({ name: P.nm.name, when: 'turnStart', if: [{ standing: true }], do: [{ tempHp: { n: v } }] });
      return `${v} temporary hit points at the start of each of its turns (War Table).`;
    } },

  // ---------- casting any spell it knows (ext.castAny) ----------
  { id: 'cast-any', kind: 'casting', where: ['legendary', 'bonus'],
    re: re("^(?:SUBJ (?:makes [^.]*? (?:or|and) |uses a spell slot to |uses [^.,]*?,? or |can )?)casts? (?:a|any|one)(?: of (?:its|his|her|their))? (cantrips?|(?:at[- ]will )?spells?|((?:\\d|1st|2nd|3rd)[^.]*?)[- ]level spell)\\b([^.]*)"),
    apply(m, P) {
      const t = P.text, all = m[0].toLowerCase(), C = {};
      if (/\b(?:must|command|creature)\b/i.test(all.split(/\bcasts?\b/)[0])) return false;
      const more = /\bmakes [^.]*? (or|and) casts?\b/i.exec(m[0]);
      const lv = t.match(/\b(?:slot of |level )?(\d)(?:st|nd|rd|th)?[- ]level (?:or lower|spell slot or lower)\b|\bof (\d)(?:st|nd|rd|th) level or lower\b|\blevel (\d) or lower\b/i);
      const named = (all.match(/\b\d(?=st|nd|rd|th)/g) || []).map(Number);
      if (/cantrip|at[- ]will/.test(t.toLowerCase())) C.cantrip = true;
      if (lv) C.max = +(lv[1] || lv[2] || lv[3]);
      else if (named.length) C.max = Math.max.apply(null, named);
      else if (/^(?:at[- ]will )?spells?$/i.test(m[1]) && !/at[- ]will/i.test(m[1])) { C.max = 9; C.cantrip = true; }
      if (/\b1 legendary action per (?:spell )?level\b|\bcosts? (?:a number of )?(?:legendary )?actions? equal to\b/i.test(t)) C.perLevel = true;
      if (!C.max && !C.cantrip) return false;
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, wtOnly: true, castAny: C }, _cost: P.nm.cost });
      return `casts ${C.max === 9 ? 'any spell it can cast with its action' : [C.cantrip ? 'a cantrip or at-will spell' : '', C.max ? `a spell of level ${C.max} or lower` : ''].filter(Boolean).join(' or ')}, spending the slot or use it takes (War Table; one option per spell).${more ? ` The attack it may make ${more[1].toLowerCase() === 'or' ? 'instead' : 'as well'} is left out.` : ''}`;
    } }
);

})(typeof window !== 'undefined' ? window : globalThis);
