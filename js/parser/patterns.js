/* STATBLOCK PARSER (see js/statblock-parser.js): the pattern library (custom mechanics: wording, not names) and the hints for unread traits.
   Pure JS, no DOM: tested under Node. The files and their order are tools/parser-files.js. */
(function (root) {
'use strict';
const KIT = root.ParserKit || (root.ParserKit = {});
const { cap, num, cleanDice, stripPriv, nameAndUsage, areaInfo, DAMAGE_TYPES } = KIT;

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
  // "While Bloodied, the boar has Advantage on attack rolls" (Bloodied Fury), "… on attack rolls and saving throws" (Bloodied Frenzy; docs/ai-v2.md "The rest of the SRD")
  // "The stalker's attacks don't have Disadvantage at long range" / "Attacking at long range doesn't impose Disadvantage on its ranged attack rolls"
  // (Sharpshooter's Long Shots on a statblock; docs/ai-v2.md "Long range and the next turn's attack"). One action named: the aimed-action pattern below.
  { id: 'long-shots', kind: 'roll advantage', where: ['trait'],
    re: /\b(?:attacks?|attack rolls?)\b[^.]{0,40}\b(?:don't|do not|doesn't|does not|never) (?:have|suffer) disadvantage (?:at|from|for) long range|\blong range (?:doesn't|does not|never) imposes? disadvantage on [^.]{0,40}\battack rolls?|\bno disadvantage (?:at|from|for) long range\b/i,
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'beforeAction', if: [{ ranged: true }], do: [{ noLongRangeDisadvantage: true }] });
      return 'no Disadvantage on ranged attacks at long range (War Table; the AI plans shots with it).';
    } },
  { id: 'bloodied-advantage', kind: 'roll advantage', where: ['trait'],
    re: pre("^(?:While Bloodied, (?:the [\\w'’-]+|WHO) has Advantage on (attack rolls|saving throws)(?: and (attack rolls|saving throws))?|(?:the [\\w'’-]+|WHO) has Advantage on (melee attack rolls|attack rolls) while (?:it|he|she|they) (?:is|are) Bloodied)\\.?$"),
    apply(m, P) {
      const on = [m[1], m[2], m[3]].filter(Boolean).map(s => s.toLowerCase()), melee = on.indexOf('melee attack rolls') >= 0;
      if (melee) on[on.indexOf('melee attack rolls')] = 'attack rolls';
      if (on.indexOf('attack rolls') >= 0) P.trait({ name: P.nm.name, when: 'beforeAction', if: [{ hpBelow: 50 }].concat(melee ? [{ melee: true }] : []), do: [{ advantage: true }] });
      if (on.indexOf('saving throws') >= 0) P.trait({ name: P.nm.name, when: 'onSave', if: [{ hpBelow: 50 }], do: [{ advantage: true }] });
      return `while Bloodied (half its hit points or fewer), Advantage on ${on.join(' and ')} (War Table).`;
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
    // "…hits a creature with Le Gemelle that is at least 15 feet and no more than 30 feet away from her, …" (Sweet Spot): a distance band, the trait
    // words beyond and within (docs/ai-v2.md "Violana Minuzzi")
    re: pre("\\bonce (on each of POSS turns|per turn|each turn),? when WHO hits (?:a creature|a target|an enemy) with (?:an? (melee|ranged|weapon) attack|(?:POSS )?([A-Z][\\w'’ -]+?))(?: (?:that|who) is ([^,]+?))?,\\s*the target takes an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)?\\s*damage"),
    apply(m, P) {
      const cond = [];
      if (/each of/i.test(m[1])) cond.push({ ownTurn: true });
      if (m[2] === 'melee') cond.push({ melee: true }); else if (m[2] === 'ranged') cond.push({ ranged: true });
      if (m[3]) cond.unshift({ weapon: m[3].trim() });
      let band = '';
      if (m[4]) {
        const lo = m[4].match(/\bat least (\d+) (?:feet|ft)/i), hi = m[4].match(/\b(?:no more than|at most|within|no farther than|no further than) (\d+) (?:feet|ft)/i);
        if (!lo && !hi) return false;
        if (lo) cond.push({ beyond: +lo[1] });
        if (hi) cond.push({ within: +hi[1] });
        band = lo && hi ? ` ${lo[1]}-${hi[1]} ft away` : lo ? ` at least ${lo[1]} ft away` : ` within ${hi[1]} ft`;
      }
      m = [m[0], m[1], m[2], m[3], m[5], m[6]];
      const dice = cleanDice(m[4]), type = (m[5] || '').toLowerCase();
      P.trait({ name: P.nm.name, when: 'onHit', if: cond, once: 'turn', do: [{ extraDamage: type ? { dice, type } : { dice } }] });
      if (m[3]) P.later(acts => { const w = m[3].trim().toLowerCase(); if (!acts.actions.concat(acts['bonus actions']).some(a => a.name.toLowerCase() === w)) P.notes.push(`${P.nm.name}: no action called ${m[3].trim()} was found, so it never fires.`); });
      return `+${dice}${type ? ' ' + type : ''} on a hit with ${m[3] ? m[3].trim() : 'a' + (m[2] === 'ranged' ? ' ranged' : m[2] === 'melee' ? ' melee' : '') + ' attack'}${band ? ' on a target' + band : ''}, once ${cond.some(c => c.ownTurn) ? 'on each of its turns' : 'a turn'} (War Table; v2's damage estimate counts it).`;
    } },
  // "When Violana uses Multiattack, she can hold any number of its Le Gemelle attacks instead of making them. Until the start of her next turn, immediately
  // after a creature she can see within 30 feet of her moves, makes an attack, casts a spell or uses an object, she can make one held attack against that
  // creature, with advantage. …" (Held Shot; docs/ai-v2.md "Violana Minuzzi"): the routine's ext.heldShot, read by resolveSwings/heldTrig (actions.js)
  { id: 'held-attacks', kind: 'held attacks', where: ['trait'],
    re: pre("\\bwhen WHO uses? ([A-Z][\\w'’ -]+?),? WHO can hold (any number of|up to (one|two|three|four|five|\\d+) of|one of) (?:its|POSS|the) ([A-Z][\\w'’ -]+?) attacks? instead of making (?:them|it)\\b"),
    apply(m, P) {
      const t = P.text, via = m[1].trim(), weapon = m[4].trim();
      const after = t.slice(t.indexOf(m[0]) + m[0].length);
      const trig = after.match(/\bimmediately after (?:a|an|any) (creature|enemy|foe|hostile creature)( (?:it|he|she|they) can see)? within (\d+) (?:feet|ft)[^,]*?,?\s*((?:moves|makes an attack|casts a spell|uses an object)(?:(?:,|,? or|,? and) (?:moves|makes an attack|casts a spell|uses an object))*)/i);
      if (!trig) return false;
      const on = [];
      if (/\bmoves\b/i.test(trig[4])) on.push('move');
      if (/makes an attack/i.test(trig[4])) on.push('attack');
      if (/casts a spell/i.test(trig[4])) on.push('spell');
      if (/uses an object/i.test(trig[4])) on.push('object');
      const hold = { via, weapon, within: +trig[3], on, sees: !!trig[2], lasts: /\buntil the end of (?:its|his|her|their) next turn\b/i.test(after) ? 'endNext' : 'startNext' };
      const mx = m[3] ? num(m[3]) : /^one of/i.test(m[2]) ? 1 : 0;
      if (mx) hold.max = mx;
      const rest = after.slice(after.indexOf(trig[0]) + trig[0].length);
      if (/^\s*[^.]*?\bwith advantage\b/i.test(rest)) hold.adv = true;
      const far = rest.match(/\bif the target is at least (\d+) (?:feet|ft)[^,]*?,\s*a held attack that hits deals an extra \d+\s*\(([\dd+\-\s]+)\)\s*([a-z]+)?\s*damage/i);
      if (far) hold.far = { ft: +far[1], dice: cleanDice(far[2]), type: (far[3] || '').toLowerCase() };
      hold.react = !pre("\\b(?:making|a) held attacks? (?:doesn't|does not|don't|do not) (?:use|take|cost) POSS reaction").test(rest);
      if (/\b(?:taken|takes|took) the Dodge action (?:doesn't|does not|can't|cannot) trigger\b/i.test(rest)) hold.noDodge = true;
      P.later(acts => {
        const w = acts.actions.find(a => a.type === 'atk' && !a.useSaves && a.name.toLowerCase() === weapon.toLowerCase());
        if (!w) { P.notes.push(`${P.nm.name}: no attack called ${weapon} was found; left out.`); return; }
        Object.defineProperty(w, '_hold', { value: hold, enumerable: false, configurable: true });     // the routine that makes it takes it (comboAction)
      });
      return `${via}: any of its ${weapon} attacks${hold.max ? ' (up to ' + hold.max + ')' : ''} can be held until the ${hold.lasts === 'endNext' ? 'end' : 'start'} of its next turn; one is made at a creature${hold.sees ? ' it can see' : ''} within ${hold.within} ft right after it ${on.map(x => x === 'move' ? 'moves' : x === 'attack' ? 'makes an attack' : x === 'spell' ? 'casts a spell' : 'uses an object').join(', ')}${hold.adv ? ', with advantage' : ''}${hold.far ? `, +${hold.far.dice}${hold.far.type ? ' ' + hold.far.type : ''} on a hit at ${hold.far.ft} ft or more` : ''}${hold.react ? '; each uses its reaction' : '; no reaction used'}${hold.noDodge ? '; a creature that took the Dodge action does not trigger it' : ''} (War Table; the AI decides how many to hold and when to fire).`;
    } },
  // "Once per round, when a creature ends its move within 15 feet of Violana, she can move up to 15 feet without provoking opportunity attacks." (Pull Back):
  // the trait word moveEnds with the effect shift (a free move, none with a speed of 0; docs/ai-v2.md "Violana Minuzzi")
  { id: 'pull-back', kind: 'free move', where: ['trait', 'reaction'],
    re: pre("\\bwhen (?:a|an|any) (creature|enemy|foe|hostile creature|ally)( (?:it|he|she|they) can see)? ends? its (?:move|movement|turn) within (\\d+) (?:feet|ft)(?: of (?:WHO|it|him|her|them|the [\\w'’-]+))?,? WHO can (?:use POSS reaction to )?move up to (\\d+) (?:feet|ft)(?: away from (?:it|that creature))? without provoking opportunity attacks"),
    apply(m, P) {
      const turnEnd = /ends? its turn/i.test(m[0]);
      if (turnEnd) return false;                                  // "ends its turn within 5 feet": the older step-away reader's
      const f = P.nm.freq, once = /\bonce (?:per|each) round\b/i.test(P.text) ? 'round' : /\bonce (?:per|each) turn\b/i.test(P.text) ? 'turn' : null;
      const cond = [{ within: +m[3] }];
      if (/enemy|foe|hostile/i.test(m[1])) cond.push({ foe: true }); else if (/ally/i.test(m[1])) cond.push({ ally: true });
      const away = /\baway from (?:it|that creature)\b/i.test(m[0]);
      const tr = { name: P.nm.name, when: 'moveEnds', if: cond, do: [{ shift: away ? { ft: +m[4], away: true } : { ft: +m[4] } }] };
      if (once) tr.once = once;
      if (P.where === 'reaction' || pre('\\buses? POSS reaction\\b').test(P.text)) tr.reaction = true;
      if (f && f !== 'at will' && !once) return false;           // a per-day count the trait words do not hold
      P.trait(tr);
      return `when a ${m[1].toLowerCase()} ends its move within ${m[3]} ft, it may move up to ${m[4]} ft${away ? ' away' : ''} without provoking opportunity attacks${once ? ', once a ' + once : ''}${tr.reaction ? ' (its reaction)' : ''}; not with a speed of 0 (War Table; the AI picks the square).`;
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
      if (fx.some(x => x.noLongRangeDisadvantage)) bits.push('no Disadvantage at long range');
      if (fx.some(x => x.ignoreLoading)) bits.push('loading needs nothing (the War Table never models loading)');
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
  // Leadership (docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership"): "whenever a nonhostile creature that it can see within 30 feet of it makes
  // an attack roll or a saving throw. The creature can add a d4 to its roll", "allies within 30 feet add 1d4 to attack rolls and saves". With a minute or a
  // limited use it is an action; a trait with neither is always on
  { id: 'leadership', kind: 'aura', where: ['trait', 'action', 'bonus'],
    re: /\b(?:nonhostile|non-hostile|friendly|allied) creatures?\b[^.]*?\bwithin (\d+) (?:feet|ft\.?)[^.]*?\bmakes? an attack roll or (?:a )?saving throw\b[^.]*\.[^.]*?\badds? an? (?:1)?(d\d+) to (?:its|the|that|their) (?:roll|d20)|\ballies within (\d+) (?:feet|ft\.?)(?: of [^.,]{1,30}?)? (?:can )?adds? (?:an? )?(?:1)?(d\d+) to (?:their |all )?attack rolls and (?:saving throws|saves)\b/i,
    apply(m, P) {
      const L = { dice: '1' + (m[2] || m[4]).toLowerCase(), within: +(m[1] || m[3]) };
      const who = `the other creatures on its side within ${L.within} ft that it can see add ${L.dice} to attack rolls and saves`;
      if (P.where === 'trait' && P.nm.freq === 'at will' && !/\bfor (?:1|one) minute\b/i.test(P.text)) { P.h.ext.lead = L; return `${who} while it can act (War Table).`; }
      P.action({ name: P.nm.name, actionSlot: P.where === 'trait' ? 0 : PATTERN_SLOT[P.where], freq: P.nm.freq, condition: P.nm.freq === 'at will' ? 'default' : 'is available', targets: 1, type: 'buff', target: 'self',
        buff: { duration: 'entire encounter' }, ext: { range: 0, lead: L, wtOnly: true }, _cost: P.nm.cost });
      return `for a minute ${who}; it ends if the leader is Incapacitated (War Table; the AI uses it when the die is worth more than its attack).`;
    } },
  { id: 'retaliate', kind: 'retaliation', where: ['trait'],
    re: pre("\\b(?:(?:a|any) creature that touches (?:the )?[^\\s.,]+(?: [^\\s.,]+){0,4}? or hits (?:it|him|her|them) with a (melee) attack(?: while within (\\d+) (?:feet|ft\\.?) of (?:it|him|her|them))?|(?:whenever|each time|when) a creature (?:within (\\d+) (?:feet|ft\\.?) of WHO )?hits WHO with an? (?:(melee|ranged) )?(?:weapon )?attack),? (?:(?:the attacker|that creature|the creature|it) )?takes (\\d+) \\(([\\dd+\\-\\s]+)\\) ([a-z]+) damage"),
    apply(m, P) {
      const ft = +(m[2] || m[3]) || 0, kind = (m[1] || m[4] || '').toLowerCase(), dice = cleanDice(m[6]), type = m[7].toLowerCase();
      const cond = [{ attack: true }];
      if (kind === 'melee') cond.push({ melee: true }); else if (kind === 'ranged') cond.push({ ranged: true });
      if (ft) cond.push({ within: ft });
      // "… and adheres to it. A Huge or smaller creature adhered to it is also grappled by it (escape DC 12)": held by it too
      const ad = P.text.match(/\badheres? to\b[\s\S]*?\bA (Tiny|Small|Medium|Large|Huge|Gargantuan) or smaller creature adhered to [^.]{2,40}? (?:is (?:also )?grappled by \w+|has the Grappled condition) \(escape DC (\d+)\)/i);
      P.trait({ name: P.nm.name, when: 'onDamaged', if: cond, do: [{ damage: { dice, type } }].concat(ad ? [{ grapple: { escape: +ad[2], maxSize: cap(ad[1].toLowerCase()) } }] : []) });
      return `retaliation: a creature that hits it with ${kind ? 'a ' + kind : 'an'} attack${ft ? ' within ' + ft + ' ft' : ''} takes ${dice} ${type}${ad ? ` and, if ${cap(ad[1].toLowerCase())} or smaller, is stuck to it (grappled, escape DC ${ad[2]})` : ''} (War Table, on a hit that deals damage${/touches/i.test(m[0]) ? '; touching it is not modelled' : ''}; the AI does not plan for it).`;
    } },
  // "Each time it is hit, the attacker gains a +2 bonus to its next attack roll (against it)" (docs/custom-mechanics.md L)
  { id: 'gives-next-attack', kind: 'next attack', where: ['trait'],
    re: pre("\\b(?:whenever|each time|every time|when|if) (?:WHO|the [\\w'’ -]+?) (?:is hit(?: (?:by|with) an? (?:(melee|ranged) )?(?:weapon )?attack(?: roll)?)?|takes damage from an? (?:(melee|ranged) )?attack),? (?:the attacker|the attacking creature|that creature|the creature that hit (?:it|him|her|them)) (?:gains?|has|adds?) (?:an? )?(?:bonus of )?\\+?(\\d*d\\d+|\\d+) (?:bonus )?(?:to|on) (?:its|his|her|their|the) next attack roll(?: (?:it|they) makes?)?(?: (?:made )?against ([^.,]+))?"),
    apply(m, P) {
      const kind = (m[1] || m[2] || '').toLowerCase(), n = /d/i.test(m[3]) ? m[3].toLowerCase() : +m[3], vs = (m[4] || '').trim(), me = String((P.h && P.h.name) || '').toLowerCase().split(/\s+/);
      // at the creature itself: "against it", "against the porter"
      const own = !!vs && (/^(?:it|him|her|them)\b/i.test(vs) || me.indexOf(vs.replace(/^the\s+/i, '').split(/\s+/).pop().toLowerCase()) >= 0);
      P.trait({ name: P.nm.name, when: 'onDamaged', if: [{ attack: true }].concat(kind === 'melee' ? [{ melee: true }] : kind === 'ranged' ? [{ ranged: true }] : []), do: [{ nextAttack: Object.assign({ n }, own ? { vs: 'holder' } : {}) }] });
      return `a creature that hits it${kind ? ' with a ' + kind + ' attack' : ''} has +${n} on its next attack roll${own ? ' against it' : ''} (War Table).${vs && !own ? ` The War Table doesn't track "against ${vs}": the bonus counts whoever that attack is aimed at.` : ''}`;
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
  // a condition aura (docs/ai-v2.md "The last of the SRD", 1): "… an aura in a 20-foot Emanation while it doesn't have the Incapacitated condition. Wisdom Saving
  // Throw: DC 21, any enemy that starts its turn in the aura. Failure: The target has the Frightened condition until the start of its next turn. Success: The
  // target is immune to this pit fiend's aura for 24 hours." (Fear Aura): a nearTurnStart trait (the source's text writes "20foot")
  { id: 'aura-condition', kind: 'aura', where: ['trait'],
    re: pre("\\b(?:in an? (\\d+)[- ]?(?:foot|ft\\.?) Emanation|within (\\d+) (?:feet|ft\\.?))[^]*?\\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw: DC (\\d+), (?:any|each) (enemy|creature) that starts (?:its|their) turn in the aura\\.\\s*Failure:\\s*The target has the (\\w+) condition( until the (start|end) of its next turn)?([^.]*\\brepeats the save)?"),
    apply(m, P) {
      const ft = +(m[1] || m[2]), cond = m[6].toLowerCase();
      if (!(ft > 0) || /^(?:grappled|charmed|invisible|exhaustion)$/.test(cond)) return false;
      const lasts = m[9] ? 'save' : m[8] ? (m[8].toLowerCase() === 'start' ? 'startNext' : 'next') : 'fight';
      const save = { ability: m[3].slice(0, 3).toLowerCase(), dc: +m[4] }, immune = /\bSuccess:[^.]*\bimmune to\b/i.test(P.text);
      const ifs = [{ within: ft }].concat(/enemy/i.test(m[5]) ? [{ foe: true }] : [], /\b(?:while (?:it|he|she|they) (?:doesn't|does not|don't) have the Incapacitated condition|isn't Incapacitated)\b/i.test(P.text) ? [{ canAct: true }] : []);
      P.trait({ name: P.nm.name, when: 'nearTurnStart', if: ifs, do: [{ condition: Object.assign({ name: m[6], save, lasts }, immune ? { immune: true } : {}) }] });
      return `an aura: ${/enemy/i.test(m[5]) ? 'an enemy' : 'a creature'} starting its turn within ${ft} ft makes a DC ${save.dc} ${m[3]} save or is ${cond} ${lasts === 'startNext' ? 'until the start of its next turn' : lasts === 'next' ? 'until the end of its next turn' : lasts === 'save' ? '(save ends)' : 'for the fight'}${immune ? '; a success makes it immune for the rest of the fight' : ''}${ifs.some(c => c.canAct) ? '; off while it is incapacitated' : ''} (War Table; the AI prices the squares in it).`;
    } },
  // ---- the last of the SRD, 2 (docs/ai-v2.md "The last of the SRD", 2): one creature's rule each, in words any statblock may use ----
  // "If the golem takes Fire damage, it has Disadvantage on attack rolls and ability checks until the end of its next turn" (Aversion to Fire),
  // "If the elemental takes Cold damage, its Speed decreases by 20 feet until the end of its next turn" (Freeze)
  { id: 'damage-type-penalty', kind: 'weakness', where: ['trait'],
    re: pre("^(?:If|When|Whenever) (?:the [\\w'’-]+|WHO) takes ([a-z]+(?:(?:,| or) [a-z]+)*) damage, (?:it|he|she|they|POSS Speed|its Speed)\\b ?(has Disadvantage on attack rolls(?: and ability checks)?|decreases by (\\d+) feet) until the end of POSS next turn\\.?$"),
    apply(m, P) {
      const types = m[1].toLowerCase().split(/,? or |, /).map(x => x.trim()).filter(Boolean);
      const fx = m[3] ? { speed: { ft: -(+m[3]), lasts: 'next', to: 'self' } } : { condition: { name: 'Attacks with Disadvantage', to: 'self', lasts: 'next' } };
      P.trait({ name: P.nm.name, when: 'afterDamaged', if: [{ dmgType: types }], do: [fx] });
      return `${types.join(' or ')} damage gives it ${m[3] ? m[3] + ' ft less speed' : 'Disadvantage on attack rolls'} until the end of its next turn (War Table; a foe that knows it values that damage type more${m[3] ? '' : '; ability checks are its escapes and climbs'}).`;
    } },
  // "At the start of each of its turns, the devil deals 5 (1d10) Piercing damage to any creature it is grappling or any creature grappling it" (Barbed Hide)
  { id: 'held-damage', kind: 'retaliation', where: ['trait'],
    re: pre("^At the start of each of POSS turns, (?:the [\\w'’-]+|WHO) deals \\d+ \\(([\\dd+\\-\\s]+)\\) ([a-z]+) damage to any creature (?:it is|WHO is) grappling (?:or|and) any creature grappling (?:it|him|her|them)\\.?$"),
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'turnStart', do: [{ damage: { dice: cleanDice(m[1]), type: m[2].toLowerCase(), to: 'held' } }] });
      return `at the start of its turns, ${cleanDice(m[1])} ${m[2].toLowerCase()} to each creature it grapples or that grapples it (War Table; a foe's grapple on it is priced with the damage).`;
    } },
  // "The mimic adheres to anything that touches it. A Huge or smaller creature adhered to the mimic has the Grappled condition (escape DC 13). Ability checks
  // made to escape this grapple have Disadvantage." (Adhesive): a creature that hits it with a melee attack is held
  { id: 'adhesive', kind: 'grab', where: ['trait'],
    re: pre("^(?:the [\\w'’-]+|WHO) adheres to anything that touches (?:it|him|her|them)\\. A (Tiny|Small|Medium|Large|Huge|Gargantuan) or smaller creature adhered to (?:the [\\w'’-]+|WHO) has the Grappled condition \\(escape DC (\\d+)\\)(\\. Ability checks made to escape this grapple have Disadvantage)?"),
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'onDamaged', if: [{ attack: true }, { melee: true }], do: [{ grapple: Object.assign({ escape: +m[2], maxSize: cap(m[1].toLowerCase()) }, m[3] ? { dis: true } : {}) }] });
      return `a ${m[1]} or smaller creature that hits it with a melee attack is stuck to it: grappled, escape DC ${m[2]}${m[3] ? ' at Disadvantage' : ''} (War Table; a shape-shifter whose trait works only in its object form fights in that form, which keeps its statistics; a Grapple or Shove on it touches it too).`;
    } },
  // "Attack rolls against the mephit are made with Disadvantage unless the mephit has the Incapacitated condition" (Blurred Form)
  { id: 'blurred', kind: 'defence', where: ['trait'],
    re: pre("^Attack rolls against (?:the [\\w'’-]+|WHO) (?:are made with|have) Disadvantage unless (?:the [\\w'’-]+|WHO|it) (?:has the Incapacitated condition|is Incapacitated)\\.?$"),
    apply(m, P) { P.h.ext.blurred = true; return 'attack rolls against it have Disadvantage while it is not Incapacitated (War Table).'; } },
  // "If the tarrasque is targeted by a Magic Missile spell or a spell that requires a ranged attack roll, roll 1d6. On a 1–5, the tarrasque is unaffected.
  // On a 6, the tarrasque is unaffected and reflects the spell, turning the caster into the target." (Reflective Carapace)
  { id: 'reflect-spells', kind: 'defence', where: ['trait'],
    re: pre("^(?:If|Any ?time) (?:the [\\w'’-]+|WHO) is targeted by a Magic Missile spell(?:, a line spell)?,? or a spell that requires a ranged attack roll, roll (?:1|a )d(\\d+)\\. On a 1(?:[–-]| to )(\\d+), [^.]*\\bunaffected\\. On a (\\d+), [^.]*\\b(?:reflects the spell|reflected back)"),
    apply(m, P) {
      const sides = +m[1], back = sides - +m[2];
      if (!(back > 0)) return false;
      P.h.ext.reflect = { p: Math.round(back / sides * 1000) / 1000 };
      return `Magic Missile and ranged spell attacks do nothing to it; on a ${m[3]} (${back} in ${sides}) the spell is made against its caster (War Table).`;
    } },
  // "The elemental takes 3 (1d6) Cold damage for every 5 feet the elemental moves in water or for every gallon of water splashed on it" (Water Susceptibility)
  { id: 'water-hurt', kind: 'weakness', where: ['trait'],
    re: pre("^(?:the [\\w'’-]+|WHO) takes \\d+ \\(([\\dd+\\-\\s]+)\\) ([a-z]+) damage for every 5 feet (?:the [\\w'’-]+|it|he|she|they) moves? in water"),
    apply(m, P) {
      P.h.ext.waterHurt = { dice: cleanDice(m[1]), type: m[2].toLowerCase() };
      return `${cleanDice(m[1])} ${m[2].toLowerCase()} for each 5 ft it moves in the map's deep water (War Table; a foe that knows it prices water squares for it)${/splash/i.test(P.text) ? '; water splashed on it is a table call (how much of a spell\'s water lands on it), not played' : ''}.`;
    } },
  // "Any nonmagical weapon takes a cumulative −1 penalty to attack rolls immediately after dealing damage to the ooze and coming into contact with it. The weapon
  // is destroyed if the penalty reaches −5." (Corrosive Form; docs/ai-v2.md "The last of the SRD", 5): a melee hit with such a weapon corrodes it (word corrode);
  // "A creature that hits the pudding with a melee attack roll takes 4 (1d8) Acid damage" in the same trait: a retaliation
  // "Whenever the golem starts its turn Bloodied, roll 1d6. On a 6, the golem goes berserk. On each of its turns while berserk, the golem attacks the nearest
  // creature it can see. … it remains so until it is destroyed or it is no longer Bloodied." (Berserk, the golems): ext.berserk (berserkTick, encounter.js;
  // the AI's foes are the nearest creature, v2Ctx). Calming it needs its creator, who is never in the fight
  { id: 'berserk', kind: 'compulsion', where: ['trait'],
    re: /\bstarts its turn Bloodied, roll (?:a )?1?d(\d+)\. On an? (\d+)(?: or higher)?, the [\w'’ -]+? goes berserk\. On each of its turns while berserk, the [\w'’ -]+? attacks the nearest creature it can see/i,
    apply(m, P) {
      P.h.ext.berserk = { die: +m[1], on: +m[2], untilHealed: /\bno longer Bloodied\b/i.test(P.text) };
      return `starting a turn Bloodied, it goes berserk on a ${m[2]}${+m[2] < +m[1] ? '+' : ''} on 1d${m[1]}: it then attacks the nearest creature it can see, friend or foe, until it is no longer Bloodied (War Table; its creator's calming is not in the fight)`;
    } },
  // "The nightmare can grant Resistance to Fire damage to a rider while it is on the nightmare." (Confer Fire Resistance): ext.riderResist (mountSetup,
  // encounter.js: a buff on its rider until it comes off)
  // "Trigger: The sphinx or another creature within 30 feet makes an ability check or a saving throw. Response: The sphinx adds 2 to the roll." (Burst of
  // Ingenuity): a reaction that adds to a roll after it is seen to fail (ext.boost; reactBoost, reactions.js). Any creature: the AI's own side only
  { id: 'boost-roll', kind: 'reaction', where: ['reaction'],
    re: /\bTrigger:\s*The [\w'’ -]+?( or another creature| or one of its allies| or an ally|, or another creature)? within (\d+) (?:feet|ft\.?) (?:of it )?makes an? (ability check or a saving throw|saving throw or an ability check|saving throw|ability check)\.\s*Response:\s*The [\w'’ -]+? adds (\d+) to the roll\b/i,
    apply(m, P) {
      const on = /saving/i.test(m[3]) ? (/ability/i.test(m[3]) ? ['save', 'check'] : ['save']) : ['check'];
      P.action({ name: P.nm.name, actionSlot: 4, freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'ally with the least HP', buff: { duration: '1 round' },
        ext: { boost: { add: +m[4], within: +m[2], self: true, others: !!m[1] }, react: { on }, wtOnly: true } });
      return `when it or a creature of its side within ${m[2]} ft fails ${on.length > 1 ? 'a save or check' : 'a ' + on[0]} by ${m[4]} or less, it adds ${m[4]} (War Table: only when that turns the roll and is worth the use)`;
    } },
  // "While underwater, the seahorse moves up to its Swim Speed without provoking Opportunity Attacks." (Bubble Dash, an action): its Dash provokes nothing
  // (ext.dashFree; turn in encounter.js, the dash option's risk in v2TurnInner), only from deep water when the text says underwater
  { id: 'dash-free', kind: 'movement', where: ['action'],
    re: pre("^(?:(While underwater|While in water), )?(?:the [\\w'’-]+|WHO) moves up to (?:its|his|her|their) (?:Swim |Walk |Fly )?Speed without provoking Opportunity Attacks\\.?$"),
    apply(m, P) {
      P.h.ext.dashFree = Object.assign({ name: P.nm.name }, m[1] ? { in: 'water' } : {});
      return `its Dash provokes no opportunity attacks${m[1] ? ' while it is in deep water' : ''} (War Table).`;
    } },
  { id: 'rider-resist', kind: 'mount', where: ['trait'],
    re: /\bcan grant Resistance to ((?:[A-Z][a-z]+)(?:(?:, | and | or |, and |, or )[A-Z][a-z]+)*) damage to a rider while it is on (?:it|the [\w'’ -]+?)\./i,
    apply(m, P) {
      P.h.ext.riderResist = m[1].split(/, and |, or | and | or |, /).map(x => x.toLowerCase());
      return `its rider resists ${P.h.ext.riderResist.join(', ')} damage while on it (War Table: a creature whose Rides names it)`;
    } },
  { id: 'corrosive-form', kind: 'retaliation', where: ['trait'],
    re: /\bAny nonmagical weapon takes a cumulative [−–-](\d+) penalty to attack rolls (?:immediately )?after dealing damage to [^.]*?\.\s*The weapon is destroyed if the penalty reaches [−–-](\d+)/i,
    apply(m, P) {
      P.trait({ name: P.nm.name, when: 'onDamaged', if: [{ attack: true }, { melee: true }, { gear: true }], do: [{ corrode: { kind: 'weapon', n: +m[1], max: +m[2] } }] });
      const hit = P.text.match(/\bA creature that hits (?:the [\w'’-]+|it) with a melee attack(?: roll)? takes \d+ \(([\dd+\-\s]+)\) ([a-z]+) damage/i);
      if (hit) P.trait({ name: P.nm.name, when: 'onDamaged', if: [{ attack: true }, { melee: true }], do: [{ damage: { dice: cleanDice(hit[1]), type: hit[2].toLowerCase() } }] });
      return `a nonmagical weapon that hits it in melee takes -${m[1]} to its attack rolls, destroyed at -${m[2]} (War Table, for the day)${hit ? `; a melee hit on it costs the attacker ${cleanDice(hit[1])} ${hit[2].toLowerCase()}` : ''}; ammunition is never counted, so its loss is not.`;
    } },
  // "The rust monster targets one nonmagical metal object—armor or a weapon—worn or carried by a creature within 5 feet of itself. Dexterity Saving Throw: DC 11,
  // the creature with the object. Failure: The object takes a −1 penalty to the AC it offers (armor) or to its attack rolls (weapon). Armor is destroyed if the
  // penalty reduces its AC to 10, and a weapon is destroyed if its penalty reaches −5." (Antennae): ext.corrode on a save action (corrodeDo, actions.js)
  { id: 'corrode-gear', kind: 'gear', where: ['action', 'bonus', 'reaction'],
    re: /\btargets one nonmagical metal object[^.]*?within (\d+) (?:feet|ft)[^.]*\.\s*(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw: DC (\d+)[^.]*\.\s*Failure: The object takes a [−–-](\d+) penalty to the AC it offers \(armor\) or to its attack rolls \(weapon\)[^.]*\.(?:[^.]*\bweapon is destroyed if its penalty reaches [−–-](\d+))?/i,
    apply(m, P) {
      const ab = m[2].slice(0, 3).toLowerCase();
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'debuff', target: 'enemy with most HP', saveDC: +m[3],
        buff: { duration: 'entire encounter' }, ext: { range: +m[1], saveAbility: ab, corrode: { n: +m[4], max: +(m[5] || 5) } } });
      return `a DC ${m[3]} ${m[2]} save or one nonmagical metal object of a creature within ${m[1]} ft corrodes: -${m[4]} to the AC its armor gives or to its weapon's attack rolls (War Table, for the day; the armor when it wears some, else the weapon).`;
    } },
  // "The ettercap pulls one creature within 30 feet of itself that is Restrained by its Web Strand up to 25 feet straight toward itself." / "The roper
  // pulls each creature Grappled by it up to 30 feet straight toward it." (Reel): ext.reel (reelDo; a routine that "uses Reel" plays it at its place)
  { id: 'reel', kind: 'movement', where: ['action', 'bonus'],
    re: pre("^(?:The [\\w'’ -]+?|WHO) pulls (one|each) creature (?:within (\\d+) (?:feet|ft\\.?) of (?:itself|it|him|her) )?(?:that is |that's )?(Restrained|Grappled) by (?:(?:its|his|her) ([A-Z][\\w'’ ]*?[\\w'’])|it|him|her) up to (\\d+) (?:feet|ft\\.?) straight toward (?:itself|it|him|her)\\.?$"),
    apply(m, P) {
      const R = { ft: +m[5], all: m[1].toLowerCase() === 'each', held: m[3].toLowerCase() };
      if (m[2]) R.within = +m[2];
      if (m[4]) R.by = m[4].trim();
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
                 ext: { range: R.within || 0, reel: R, wtOnly: true }, _cost: P.nm.cost });
      return `pulls ${R.all ? 'each' : 'one'} creature ${R.held} by ${R.by ? 'its ' + R.by : 'it'}${R.within ? ' within ' + R.within + ' ft' : ''} up to ${R.ft} ft toward it (War Table).`;
    } },
  // ---- zones and light that go with a creature (docs/ai-v2.md "The last of the SRD", 3) ----
  // "The ground in a 10-foot Emanation originating from the mouther is Difficult Terrain." (Aberrant Ground): always on, it moves with it
  { id: 'aura-ground', kind: 'aura', where: ['trait'],
    re: pre("^The ground in an? (\\d+)-?foot Emanation originating from (?:the [\\w'’ -]+?|WHO) is Difficult Terrain\\.?$"),
    apply(m, P) {
      P.h.ext.auraZone = { name: P.nm.name, size: +m[1], rough: 1 };
      return `the ground within ${m[1]} ft of it is difficult terrain, moving with it, its own walk included (War Table).`;
    } },
  // "Magical Darkness fills a 15-foot Emanation originating from the darkmantle. This effect lasts while the darkmantle maintains Concentration on it,
  // up to 10 minutes. Darkvision can't penetrate this area, and no light can illuminate it." (Darkness Aura): a magical darkness zone that moves with it
  { id: 'darkness-emanation', kind: 'zone', where: ['action', 'bonus'],
    re: pre("^(?:Magical )?Darkness fills an? (\\d+)-?foot Emanation originating from (?:the [\\w'’ -]+?|WHO)\\.\\s*This effect lasts while (?:the [\\w'’ -]+?|WHO) maintains Concentration on it, up to (\\d+|one|ten) (minutes?|rounds?|hours?)\\b"),
    apply(m, P) {
      const n = /^\d/.test(m[2]) ? +m[2] : num(m[2]) || 1, hold = Math.min(100, n * (/^m/i.test(m[3]) ? 10 : /^h/i.test(m[3]) ? 600 : 1));
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'debuff', saveDC: 99, target: 'enemy with most HP', buff: { duration: 'entire encounter' },
                 ext: { range: +m[1], area: { shape: 'emanation', size: +m[1] }, zone: { dark: true, follow: true }, conc: true, hold, magicEffect: true, wtOnly: true }, _cost: P.nm.cost });
      return `magical darkness ${m[1]} ft around it, its own space included, moving with it while it concentrates (up to ${hold} rounds; War Table).`;
    } },
  // "The wisp and its light have the Invisible condition until the wisp's Concentration ends on this effect, which ends early immediately after the
  // wisp makes an attack roll or uses Consume Life." (Vanish): Invisible on itself, held by concentration, broken by the acts it names
  { id: 'vanish', kind: 'stealth', where: ['action', 'bonus'],
    re: pre("^(?:The [\\w'’ -]+?|WHO)( and (?:its|his|her|their) light)? (?:has|have) the Invisible condition until (?:the [\\w'’ -]+?'s|POSS) Concentration ends on this effect, which ends early (?:immediately )?after (?:the [\\w'’ -]+?|WHO) makes an attack roll(?: or uses ([A-Z][\\w'’ ]*?[\\w'’]))?\\.?$"),
    apply(m, P) {
      const ext = { range: 0, conc: true, hold: 100, breakOnAct: true, wtOnly: true };
      if (m[1]) ext.hideGlow = true;
      if (m[2]) ext.breakOnUse = [m[2].trim()];
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self',
                 buff: { duration: 'entire encounter', condition: 'Invisible' }, ext, _cost: P.nm.cost });
      return `Invisible while it concentrates${m[1] ? ', its light too' : ''}; it ends after its next attack roll${m[2] ? ' or ' + m[2].trim() : ''} (War Table).`;
    } },
  // "The magmin sets itself ablaze or extinguishes its flames. While ablaze, the magmin sheds Bright Light in a 10-foot radius and Dim Light for an
  // additional 10 feet." (Ignited Illumination): a light it switches; out when the fight starts
  { id: 'light-switch', kind: 'light', where: ['action', 'bonus'],
    re: pre("^(?:The [\\w'’ -]+?|WHO) (?:sets (?:itself|himself|herself) ablaze|lights (?:itself|its \\w+)|ignites (?:itself|its \\w+)) or (?:extinguishes|puts out|douses) (?:its|his|her) (?:flames|fire|light)\\.\\s*While (?:ablaze|lit|burning|glowing), (?:the [\\w'’ -]+?|WHO) sheds Bright Light in an? (\\d+)-?foot radius(?: and Dim Light for an additional (\\d+) feet)?"),
    apply(m, P) {
      P.h.ext.glowSwitch = { bright: +m[1], dim: m[2] ? +m[2] : 0 };
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
                 ext: { range: 0, glowToggle: true, wtOnly: true }, _cost: P.nm.cost });
      return `lights or puts out its own light (bright ${m[1]} ft${m[2] ? ', dim ' + m[2] + ' ft more' : ''}); out when a fight starts (War Table, in dim or dark light).`;
    } },
  { id: 'absorb', kind: 'absorption', where: ['trait'],
    // (docs/ai-v2.md "Fanmade statblocks, round 2": "gains a number of hit points", "is targeted by a spell or effect that does lightning damage", half of
    // it, temporary hit points; "takes no damage" or "instead" says the damage itself is gone, else it still hurts)
    re: pre("\\b(?:whenever|when|if|each time|any time) (?:the [a-z'’-]+(?: [a-z'’-]+){0,3}?|WHO) (?:is subjected to|takes|would take|is dealt|is targeted by an? (?:spell|attack|effect)(?: or (?:spell|attack|effect))? that (?:does|deals)) ([a-z]+(?:(?:, or|, and|,| or| and) [a-z]+)*) damage,? (?:WHO |the [a-z'’-]+ )?((?:takes no damage,? and )?(?:instead )?)(regains?|gains?|heals? for|absorbs? it and (?:re)?gains?) (?:a number of |an amount of )?(temporary )?(?:hit points )?(?:equal to )?(half )?(?:the |that )?(?:amount of |amount )?(?:[a-z]+ (?:or [a-z]+ )?)?damage", 'i'),
    apply(m, P) {
      const types = m[1].toLowerCase().split(/, or |, and | or | and |, /).map(x => x.trim()).filter(Boolean);
      if (types.some(x => DAMAGE_TYPES.indexOf(x) < 0)) return false;
      const temp = !!m[4], none = !!m[2].trim() || (!temp && !m[5]) || /\bwould(?:'ve| have) taken\b/i.test(P.text), share = m[5] ? 0.5 : 1;
      const how = share === 1 && !temp && none ? true : Object.assign({}, share < 1 ? { share } : {}, temp ? { temp: true } : {}, none ? {} : { hurts: true });
      P.trait({ name: P.nm.name, when: 'beforeDamaged', if: [{ dmgType: types }], do: [{ absorb: how }] });
      return `${types.join(' and ')} damage ${how === true ? 'heals it instead of hurting it' : `${none ? 'does not hurt it and ' : ''}gives it ${share < 1 ? 'half of it' : 'as much'} in ${temp ? 'temporary ' : ''}hit points`} (War Table).${/\band adds?\b/i.test(P.text) ? ' What it adds to its rolls then is left out.' : ''}`;
    } },
  // ---------- docs/ai-v2.md "Fanmade statblocks, round 2" ----------
  // "ignores difficult terrain, and magical effects can't reduce its speed or cause it to be restrained. It can spend 5 feet of movement to escape from
  // nonmagical restraints or being grappled."
  { id: 'freedom-of-movement', kind: 'movement', where: ['trait'],
    re: /\bmagical effects (?:can(?:'|’)?t|cannot|can not) reduce \w+ speed or cause \w+ to be restrained\b|\bspend 5 feet of movement to escape from nonmagical restraints\b/i,
    apply(m, P) { P.h.ext.freeMove = true; return 'ignores difficult terrain, magic can neither slow nor restrain it, and 5 feet of its movement gets it out of a grapple or a nonmagical restraint (War Table).'; } },
  // "Creatures within 30 feet of the atropal can't regain hit points" (`also`: the damage in the same aura is read elsewhere)
  { id: 'heal-aura', kind: 'aura', where: ['trait'], also: true, both: true,
    re: /\b((?:non-?undead |living |other |hostile |enemy )?)creatures\b([^.]*?)\bwithin (\d+) (?:feet|ft\.?)[^.]*?\b(?:can(?:'|’)?t|cannot|can not) regain (?:any )?hit points\b|\b((?:non-?undead |living )?)creatures (?:can(?:'|’)?t|cannot|can not) regain (?:any )?hit points\b[^.]*?\bwhile within (\d+) (?:feet|ft\.?)/i,
    apply(m, P) {
      if (/^[^.]*\b(?:while|unless|if) (?!within)/i.test(P.text.slice(m.index + m[0].length))) return false;      // only on some ground, only while something holds: not always on
      const w = ((m[1] || m[4]) || '').trim().toLowerCase();
      P.h.ext.noHealAura = Object.assign({ within: +(m[3] || m[5]), name: P.nm.name }, /undead|living/.test(w) ? { not: w === 'living' ? ['undead', 'construct'] : ['undead'] } : {}, /hostile|enemy/.test(w) ? { spare: true } : {});
      return `${w ? w + ' ' : ''}creatures within ${P.h.ext.noHealAura.within} ft of it regain no hit points (War Table).`;
    } },
  // "Any creature that takes fire damage from the werehound can't regain hit points until the start of the werehound's next turn"
  { id: 'heal-stop-hits', kind: 'hit rider', where: ['trait'], also: true, both: true,
    re: /\b(?:any|a|each) creature (?:that takes|hit by|that is hit by|damaged by)\b([^.]*?)\b(?:can(?:'|’)?t|cannot|can not) regain (?:any )?hit points until the (start|end) of\b[^.]*\bnext turn\b/i,
    apply(m, P) {
      P.later(acts => { for (const k in acts) for (const a of acts[k] || []) if (a && a.type === 'atk' && !a.useSaves && a.ext && !a._spell) a.ext.onHit = Object.assign({}, a.ext.onHit, { noHeal: m[2].toLowerCase() }); });
      return `its attacks keep what they hit from regaining hit points until the ${m[2].toLowerCase()} of its next turn (War Table).`;
    } },
  // "When a creature targets the X with a spell attack and misses, or the X succeeds on its saving throw against a spell …, the effect is reflected back at the caster"
  { id: 'reflect-saved', kind: 'defence', where: ['trait'],
    re: /\bspell attack\b[^.]*\bmiss[^.]*\bsucceeds? on (?:its|a|his|her|their) sav(?:ing throw|e)\b[^.]*\bspell\b[^.]*\breflected\b|\bsucceeds? on (?:its|a|his|her|their) sav(?:ing throw|e) against (?:a|any) spell\b[^.]*\bspell attack\b[^.]*\bmisses\b[^.]*\breflected\b/i,
    apply(m, P) { P.h.ext.reflect = { p: 1, on: 'save' }; return 'a spell attack that misses it, or a spell it saves against, is turned back on its caster (War Table).'; } },
  // "If the clannfear takes damage from a nonmagical melee weapon attack, it makes a Constitution saving throw with a DC equal to the damage taken and if it
  // succeeds, the attacker takes force damage equal to the damage dealt"
  { id: 'reflect-hurt', kind: 'retaliation', where: ['trait'],
    re: pre("\\btakes damage from a nonmagical melee (?:weapon )?attack,? (?:WHO|the [\\w'’-]+) (?:must )?makes? an? (\\w+) saving throw with a DC equal to the damage(?: taken| dealt)?,?[^.]*?\\bsucce[^.]*?\\battacker takes ([a-z]+ )?damage equal to the damage"),
    apply(m, P) {
      const ab = m[1].slice(0, 3).toLowerCase();
      if (['str', 'dex', 'con', 'int', 'wis', 'cha'].indexOf(ab) < 0) return false;
      P.h.ext.reflectHurt = { ability: ab, type: (m[2] || 'force').trim().toLowerCase(), name: P.nm.name };
      return `a nonmagical melee hit makes it roll a ${m[1]} save (DC the damage it took); on a success the attacker takes as much ${P.h.ext.reflectHurt.type} damage (War Table).`;
    } },
  // "incapacitated while in the area of an antimagic field. If targeted by dispel magic, the X must succeed on a Constitution saving throw against the
  // caster's spell save DC or fall unconscious for 1 minute."
  { id: 'antimagic-weak', kind: 'weakness', where: ['trait'],
    re: /\bif targeted by dispel magic\b[^.]*\bConstitution saving throw\b[^.]*\bunconscious\b/i,
    apply(m, P) { P.h.ext.dispelWeak = true; return 'a caster with Dispel Magic can knock it unconscious (a Constitution save against the caster\'s DC; War Table). There is no antimagic field on the War Table to leave it incapacitated.'; } },
  // "When the X reduces a creature to 0 hit points with a melee attack on its turn, the X moves up to half its speed and makes a bite attack" / "can take a
  // bonus action to move up to half its speed and make another attack" / Cleave: "makes a melee attack against a creature within its reach"
  // (first: in an action section it is asked before the readers that would make "makes a bite attack" an option of its own on every turn)
  { id: 'rampage', kind: 'extra attack', where: ['trait', 'action', 'bonus', 'reaction'], first: true,
    re: pre("\\bwhen(?:ever)? (?:the [\\w'’ -]+?|WHO) reduces a creature(?: or an? [\\w ]*?object)? to 0 hit points(?: with a melee attack)?(?: on POSS turn)?,\\s*(?:the [\\w'’-]+(?: [\\w'’-]+)?|[\\w'’-]+(?: [\\w'’-]+)?) (can )?([^.]*?)\\b(?:makes?|uses?)\\s+(?:POSS|(?:POSS )?(?:an?|one|another)(?: additional)?) ([\\w'’ -]*?)\\s*(?:attack\\b|as a bonus action\\b|(?=[.,]|$))([^.]*)"),
    apply(m, P) {
      const move = /\bhalf (?:its|his|her|their) speed\b/i.test(m[2]), reach = /\b(?:within|in) (?:(?:its|his|her|their) )?reach\b/i.test(m[4]);
      if ((!move && !reach) || P.h.ext.rampage) return false;
      const react = P.where === 'reaction', bonus = P.where === 'bonus' || /\bbonus action\b/i.test(m[0]), w = m[3].replace(/\b(?:melee|weapon|one|additional|single)\b/gi, '').trim();
      P.h.ext.rampage = Object.assign({ name: P.nm.name }, w ? { attack: w } : {}, bonus ? { bonus: true } : {}, react ? { react: true } : {}, move ? {} : { still: true });
      return `when it drops a creature with a melee attack on its turn it ${move ? 'moves up to half its speed and ' : ''}makes one ${w ? w + ' ' : 'melee '}attack${bonus ? ' as a bonus action' : react ? ' with its reaction' : ''} (War Table).${/\brecharges\b/i.test(P.text) ? ' What it recharges is left out.' : ''}`;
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
  // a monster's own forms (docs/ai-v2.md "Phase 13b as built", gap 3): "The werewolf shape-shifts into a Large wolf-humanoid hybrid or a Medium wolf, or it returns
  // to its true humanoid form. Its game statistics, other than its size, are the same in each form." When the statblock is one form of several ("Werewolf, Human
  // Form"), the others are statblocks of their own ("Werewolf, Hybrid Form"), found by parse() in the paste or the Library (ext.shape.forms); with none found
  // parse() drops the action and the entry has no effect, as before. "If the vampire isn't in sunlight …": no change in sunlight (noSun). "While in mist
  // form, … It has Resistance to all damage … can enter an enemy's space and stop there": what that form's own statblock leaves out (fx)
  { id: 'shape-shift-forms', kind: 'shape-change', where: ['bonus', 'action'],
    re: /\bshape-?shifts? into\b[\s\S]*?\bgame statistics\b[^.]*?\b(?:are the same|are unchanged)\b/i,
    apply(m, P) {
      const own = String(P.h.name || '').match(/^(.+?),\s*(.+? Form)$/i);
      if (!own) return false;
      const S = { kind: 'self', base: own[1].trim(), home: own[2].trim(), forms: null };
      if (pre("\\bif (?:the [\\w'’ -]+?|WHO) (?:isn't|is not) in sunlight\\b").test(P.text)) S.noSun = true;
      const fx = {};
      P.text.replace(/\bWhile in (\w+) form,([\s\S]*?)(?=\bWhile in \w+ form,|$)/gi, (w, f, rest) => {
        const o = {};
        if (/\bResistance to all damage\b/i.test(rest)) o.resistAll = true;
        if (/\bcan enter an enemy['’]s space and stop there\b/i.test(rest)) o.enterSpace = 'enemy';
        if (/\bcan['’]t take any actions\b/i.test(rest)) o.noActions = true;
        if (Object.keys(o).length) fx[f.toLowerCase()] = o;
        return w;
      });
      if (Object.keys(fx).length) S.fx = fx;
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { range: 0, wtOnly: true, shape: S }, _cost: P.nm.cost });
      return `changes between its forms (${S.base}'s other "… Form" statblocks): each form's own statblock (attacks, AC, speeds, size), its hit points and conditions kept${S.noSun ? '; not in sunlight' : ''} (War Table only).`;
    } },
  // its own jump distances (docs/ai-v2.md "Burning and jumps"; ext.jump): "The frog's Long Jump is up to 20 feet and its High Jump is up to 10 feet with or
  // without a running start" (Standing Leap) and "With a 10-foot running start, the lion can Long Jump up to 25 feet" (Running Leap). A foot of
  // movement a foot jumped; a High Jump the text leaves out is 5 ft (one step, as a walk up a step)
  { id: 'jump-distance', kind: 'movement', where: ['trait'],
    re: pre("^(?:(?:the [\\w’-]+(?: [\\w-]+)?|WHO)['’]s Long Jump is up to (\\d+) (?:feet|ft\\.?) and POSS High Jump is up to (\\d+) (?:feet|ft\\.?)(,? with or without a running start)?|With an? (\\d+)-(?:foot|ft\\.?) running start, (?:the [\\w'’-]+|WHO) can Long Jump up to (\\d+) (?:feet|ft\\.?))\\.?$"),
    apply(m, P) {
      const j = m[1] ? { long: +m[1], high: +m[2], name: P.nm.name } : { long: +m[5], high: 5, run: +m[4], name: P.nm.name };
      if (m[1] && !m[3]) j.run = 10;      // the plain rule: the full jump after 10 ft of movement (a standing one is half: not played)
      P.h.ext.jump = j;
      return `jumps up to ${j.long} ft across${j.high ? ` or ${j.high} ft up` : ''}${j.run ? ` after ${j.run} ft of movement this turn` : ''}, a foot of movement a foot jumped; it clears rough ground, hazards, low walls and creatures up to its clearance (War Table only).`;
    } },
  // a bonus action that moves it farther (docs/ai-v2.md "The rest of the SRD"): "The lamia jumps up to 30 feet by spending 10 feet of movement" (Leap: 20 ft
  // more this turn) and "The vampire takes the Dash or Disengage action" (Deathless Agility: a bonus Dash, and Disengage after striking)
  { id: 'bonus-move', kind: 'movement', where: ['bonus'],
    // "The golem takes the Dash and Disengage actions." (Hasten, Recharge 5–6): both at once, the walk provoking nothing (ext.bonusMoveDis); a limited one
    // is an action of its own that the move spends (ext.bonusMoveAct, docs/ai-v2.md "The last of the SRD", 4). "The sahuagin swims up to its Swim Speed
    // straight toward an enemy it can see." (Aquatic Charge): its swim speed more, only from deep water (ext.bonusMoveIn 'water')
    re: pre("^(?:the [\\w'’-]+|WHO) (?:jumps? up to (\\d+) (?:feet|ft\\.?) by spending (\\d+) (?:feet|ft\\.?) of movement|takes the Dash(?: (or|and) Disengage)? actions?|swims up to (?:its|his|her|their) (Swim) Speed straight toward an enemy (?:it|he|she|they) can see)\\.?$"),
    apply(m, P) {
      if (m[1]) {      // Leap: one jump a turn as part of its move, the bonus action (docs/ai-v2.md "Burning and jumps"; ext.jump)
        if (!(+m[1] > +m[2])) return false;
        P.h.ext.jump = { long: +m[1], high: +m[1], cost: +m[2], bonus: true, name: P.nm.name };
        return `a bonus action: one jump of up to ${m[1]} ft (across or up) as part of its move, for ${m[2]} ft of movement; it clears rough ground, hazards, low walls and creatures up to its clearance (War Table only).`;
      }
      const limited = P.nm.freq && P.nm.freq !== 'at will';
      if (limited) {
        P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
                   ext: { range: 0, bonusMoveOf: true, wtOnly: true }, _cost: P.nm.cost });
        P.h.ext.bonusMoveAct = P.nm.name;
      }
      if (m[4]) {
        const sw = P.h.ext.swim || 0;
        if (!(sw > 0)) return false;
        Object.assign(P.h.ext, { bonusMove: sw, bonusMoveName: P.nm.name, bonusMoveIn: 'water' });
        return `a bonus action that adds its swim speed (${sw} ft) to its move when it starts in deep water (War Table only; the path is not held to the water).`;
      }
      Object.assign(P.h.ext, { bonusMove: 'speed', bonusMoveName: P.nm.name });
      if (m[3] && m[3].toLowerCase() === 'or') P.h.ext.bonusDisengage = true;
      if (m[3] && m[3].toLowerCase() === 'and') P.h.ext.bonusMoveDis = true;
      return `a bonus-action Dash${m[3] ? (m[3].toLowerCase() === 'and' ? ' and Disengage at once (its walk provokes nothing)' : ' or Disengage (Disengage: it steps back after striking)') : ''}${limited ? ', ' + (P.nm.freq.reset === 'recharge' ? 'on its recharge' : 'on its uses') : ''} (War Table only).`;
    } },
  // a legendary move with nothing else in it, that provokes no opportunity attacks ("The vampire moves up to its Speed without provoking Opportunity
  // Attacks"): the hop's shape, priced by bossHop (docs/ai-v2.md "Rules backlog", 4). One that provokes stays a note (a walk the legendary planner has no shape for)
  { id: 'legendary-move', kind: 'movement', where: ['legendary'],
    re: pre("^(?:the [\\w'’-]+|WHO) (?:moves?|flies|fly|swims?|walks?) up to (half )?(?:(?:its|his|her|their) (fly(?:ing)? |swim(?:ming)? |climb(?:ing)? |burrow(?:ing)? |walking )?speed|(\\d+) (?:feet|ft\\.?))" +
      ",? without provoking opportunity attacks\\.?$"),
    apply(m, P) {
      const kind = (m[2] || '').trim().replace(/ing$/, '').replace(/^walk$/, ''), sp = P.h.ext || {};
      const base = m[3] ? +m[3] : (kind === 'fly' ? sp.fly : kind === 'swim' ? sp.swim : kind === 'climb' ? sp.climb : kind === 'burrow' ? sp.burrow : sp.speed) || sp.speed || 30;
      const ft = m[3] ? base : m[1] ? Math.floor(base / 2) : base;
      if (!(ft >= 5)) return false;
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, teleport: ft, jump: true, legWalk: true, wtOnly: true }, _cost: P.nm.cost });
      return `a legendary move of up to ${ft} ft that provokes no opportunity attacks (played as a hop to a square it can see, the path not traced; the AI uses it to get clear; War Table only).`;
    } },
  // the same move without "without provoking" ("The tarrasque moves up to half its speed."): a walk that provokes (ext.walk; legendary() walks the
  // path, opportunity attacks and all; bossHop prices them; docs/ai-v2.md "Rules backlog, group 2", 2)
  { id: 'legendary-walk', kind: 'movement', where: ['legendary'],
    re: pre("^(?:the [\\w'’-]+|WHO) (?:moves?|flies|fly|swims?|walks?) up to (half )?(?:(?:its|his|her|their) (fly(?:ing)? |swim(?:ming)? |climb(?:ing)? |burrow(?:ing)? |walking )?speed|(\\d+) (?:feet|ft\\.?))\\.?$"),
    apply(m, P) {
      const kind = (m[2] || '').trim().replace(/ing$/, '').replace(/^walk$/, ''), sp = P.h.ext || {};
      const base = m[3] ? +m[3] : (kind === 'fly' ? sp.fly : kind === 'swim' ? sp.swim : kind === 'climb' ? sp.climb : kind === 'burrow' ? sp.burrow : sp.speed) || sp.speed || 30;
      const ft = m[3] ? base : m[1] ? Math.floor(base / 2) : base;
      if (!(ft >= 5)) return false;
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { range: 0, teleport: ft, walk: true, legWalk: true, wtOnly: true }, _cost: P.nm.cost });
      return `a legendary walk of up to ${ft} ft that provokes opportunity attacks (War Table only; the AI weighs the attacks on its path against where it ends).`;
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
  // ---- commanders, formation, luck (docs/custom-mechanics.md G) ----
  // "While at least one ally is within 5 feet of Ruggero, he has a +2 bonus to AC": a passive AC bonus behind a distance word
  { id: 'ally-ac', kind: 'formation', where: ['trait'],
    re: pre("\\b(?:while|if|as long as) (no|an?|at least one|one or more) (?:ally|allies|other creature friendly to WHO|friendly creatures?)(?: of (?:its|his|her|their|WHO's))? (?:is|are) within (\\d+) (?:feet|ft\\.?) of (?:it|him|her|them|WHO),? WHO (?:has|have|gains?) a \\+(\\d+) bonus to (?:its |his |her |their )?(?:AC|Armor Class)\\b"),
    apply(m, P) {
      const none = /^no$/i.test(m[1]);
      P.trait({ name: P.nm.name, when: 'passive', if: [none ? { noAllyWithin: +m[2] } : { allyWithin: +m[2] }], do: [{ ac: +m[3] }] });
      return `+${m[3]} AC while ${none ? 'no ally is' : 'an ally is'} within ${m[2]} ft of it (War Table; the AI weighs where it stands for it).`;
    } },
  // "If X is surprised, or the first time in a combat that he takes damage from a creature he could not see or from an ability he has not seen before,
  // he cannot use Orders and cannot make Second Reading attacks until the end of his next turn": a flag until the end of its next turn that the named
  // actions need down (ext.req noFlag). An attack name the statblock does not have is read as its weapon attack, with a note.
  { id: 'shaken', kind: 'suppression', where: ['trait'],
    re: pre("\\b(?:if WHO is surprised|the first time (?:in (?:a |each )?(?:combat|fight|encounter) )?(?:that )?WHO takes damage from ([^,]+?(?:,? or from [^,]+?)?)),?(?: or (?:if )?(?:the first time (?:in (?:a |each )?(?:combat|fight|encounter) )?(?:that )?WHO takes damage from ([^,]+?(?:,? or from [^,]+?)?)))?,? WHO (?:cannot|can't|can not) ([^.]+?) until the end of POSS next turn"),
    apply(m, P) {
      const src = ((m[1] || '') + ' ' + (m[2] || '')).toLowerCase(), surprised = /\bis surprised\b/i.test(m[0]);
      const any = [];
      if (/\bcreature (?:it|he|she|they) (?:could not|couldn't|can't|cannot) see\b/.test(src)) any.push({ srcUnseen: true });
      if (/\b(?:ability|attack|feature|spell|trick) (?:it|he|she|they) (?:has|have|had) (?:not|never) seen(?: before)?\b/.test(src)) any.push({ newAbility: true });
      if (!surprised && !any.length) return false;
      const flag = P.nm.name;
      if (surprised) P.trait({ name: P.nm.name, when: 'fightStart', if: [{ surprised: true }], once: 'fight', do: [{ flag: { name: flag, lasts: 'next' } }] });
      if (any.length) P.trait({ name: P.nm.name, when: 'onDamaged', if: [any.length > 1 ? { any } : any[0]], once: 'fight', do: [{ flag: { name: flag, lasts: 'next' } }] });
      // what it cannot do: "use Orders", "make Second Reading attacks", "take the Dash action", "cast spells"
      const items = m[3].split(/,?\s*\b(?:and|or)\s+(?:cannot |can't |can not )?|,\s*/i).map(s => s.trim()).filter(Boolean);
      const said = [];
      P.later(acts => {
        const all = [].concat(acts.actions, acts['bonus actions'], acts.reactions, acts['legendary actions']);
        const gate = a => { a.ext = a.ext || {}; a.ext.req = (a.ext.req || []).concat([{ noFlag: flag }]); };
        for (const it of items) {
          const atk = /\battacks?$/i.test(it), shown = it.replace(/^(?:use|make|take|cast|activate)\s+(?:the |its |his |her |their |an? )?/i, '').replace(/\s+(?:attacks?|actions?)$/i, '').replace(/^the\s+/i, '').trim(), nmIt = shown.toLowerCase();
          let hit = all.filter(a => a.name.toLowerCase() === nmIt || a.name.toLowerCase().replace(/^the\s+/, '') === nmIt);
          if (!hit.length && atk) {
            hit = acts.actions.filter(a => a.type === 'atk' && !a.useSaves && !(a.ext && a.ext.area));
            if (hit.length) P.notes.push(`${P.nm.name}: no entry called "${shown}"; read as ${hit.map(a => a.name).join(', ')} (its weapon attack${hit.length > 1 ? 's' : ''}) and any Multiattack made of ${hit.length > 1 ? 'them' : 'it'}.`);
          }
          if (!hit.length) { P.notes.push(`${P.nm.name}: "${it}" names nothing it has; that part is not modelled.`); continue; }
          hit.forEach(gate);
          said.push(hit.map(a => a.name).join(', '));
        }
      });
      const when = [surprised ? 'when it is surprised' : '', any.length ? `the first time in a fight it takes damage from ${any.map(c => c.srcUnseen ? 'a creature it cannot see' : 'an ability it has not seen before').join(' or ')}` : ''].filter(Boolean).join(', or ');
      return `${when}: it cannot ${m[3].trim()} until the end of its next turn (War Table).`;
    } },
  // "X speaks a command to one ally within 60 feet that can hear him. The ally immediately does one of the following: Advance. … Fire. … Hold. …":
  // ext.order on the action, its modes read from what each option says (move / strike on its reaction / +AC until the commander's next turn)
  { id: 'orders', kind: 'command', where: ['bonus', 'action'],
    re: pre("\\bWHO (?:speaks|gives|issues|shouts|barks|calls out) (?:a |an )?(?:command|order)s? to (?:one|an) (?:ally|creature friendly to (?:it|him|her|them)|friendly creature)(?: of (?:its|his|her|their) choice)? (?:that WHO can see )?within (\\d+) (?:feet|ft\\.?)(?: of (?:it|him|her|them))?(?: (?:that|who) can (hear|see|hear and see|see and hear) (?:it|him|her|them))?"),
    apply(m, P) {
      const range = +m[1], body = P.text.slice(m.index + m[0].length);
      // the options: "Name. sentence" pieces after the list opens (a single-mode order has no names: the whole text is its one option)
      const opts = [], re = /(?:^|[.:]\s+)([A-Z][\w'’-]*(?: [A-Z][\w'’-]*){0,3})\.\s+([^]*?)(?=[.]\s+[A-Z][\w'’-]*(?: [A-Z][\w'’-]*){0,3}\.\s|$)/g;
      const listAt = body.search(/\bone of the following\b[^:.]*[:.]/i);
      if (listAt >= 0) { const list = body.slice(listAt).replace(/^[^:.]*[:.]\s*/, ''); let x; while ((x = re.exec(list)) !== null) { opts.push({ name: x[1], text: x[2] }); if (x[0].length === 0) re.lastIndex++; } }
      if (!opts.length) opts.push({ name: '', text: body });
      const modes = [], skipped = [];
      for (const o of opts) {
        const mv = o.text.match(/\bmoves? up to (half (?:its|their) speed|(?:its|their) speed|(\d+) (?:feet|ft\.?))( without provoking opportunity attacks)?/i);
        const st = /\buses? (?:its|their) reaction to make (?:one|a single|a) (?:weapon |melee |ranged |melee weapon |ranged weapon )?attack/i.test(o.text);
        const ac = o.text.match(/\bgains? a \+(\d+) bonus to (?:its |their )?(?:AC|Armor Class)\b/i);
        if (mv) modes.push({ kind: 'move', name: o.name, frac: mv[2] ? null : /half/i.test(mv[1]) ? 0.5 : 1, feet: mv[2] ? +mv[2] : undefined, noOA: !!mv[3] });
        else if (st) modes.push({ kind: 'strike', name: o.name });
        else if (ac) modes.push({ kind: 'ac', name: o.name, n: +ac[1], approx: !/until the start of [^.]*next turn/i.test(o.text) });
        else skipped.push(o.name || 'the order');
      }
      if (!modes.length) return false;
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'ally with the highest DPR', buff: { duration: '1 round' },
                 ext: { range, order: { range, hear: m[2] ? m[2].toLowerCase() : 'hear', modes: modes.map(md => { const o = { kind: md.kind, name: md.name }; if (md.kind === 'move') { if (md.feet) o.feet = md.feet; else o.frac = md.frac; o.noOA = md.noOA; } if (md.kind === 'ac') o.n = md.n; return o; }) }, wtOnly: true }, _cost: P.nm.cost });
      const say = modes.map(md => `${md.name || md.kind}: ${md.kind === 'move' ? (md.feet ? 'moves up to ' + md.feet + ' ft' : md.frac === 0.5 ? 'moves up to half its speed' : 'moves up to its speed') + (md.noOA ? ' without opportunity attacks' : '')
        : md.kind === 'strike' ? 'one weapon attack with its reaction' : `+${md.n} AC until the start of the commander's next turn${md.approx ? ' (read as that; the statblock says otherwise)' : ''}`}`);
      return `an order to one ally within ${range} ft that can ${m[2] ? m[2].toLowerCase() : 'hear'} it (Deafened allies can't): ${say.join('; ')}${skipped.length ? '; not modelled: ' + skipped.join(', ') : ''}. The AI picks the ally and the order by what each is worth (War Table only).`;
    } },
  // ---- common monster traits (docs/custom-mechanics.md I) ----
  // "Once per turn, the hobgoblin can deal an extra 7 (2d6) damage to a creature it hits with a weapon attack if that creature is within 5 feet of an ally of the hobgoblin that isn't incapacitated."
  { id: 'martial-advantage', kind: 'rider', where: ['trait'],
    re: pre("\\b(?:once per turn,? )?WHO can deal an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)?\\s*damage to (?:a|any) (?:creature|target) WHO hits with an? (?:weapon|melee|ranged) attack if that (?:creature|target) is within (\\d+) (?:feet|ft\\.?) of an ally of [^.]*?that (?:isn't|is not) incapacitated"),
    apply(m, P) {
      const dice = cleanDice(m[1]), type = (m[2] || '').toLowerCase();
      P.trait({ name: P.nm.name, when: 'onHit', if: [{ targetNearAlly: +m[3] }], once: 'turn', do: [{ extraDamage: type ? { dice, type } : { dice } }] });
      return `+${dice}${type ? ' ' + type : ''} on a hit once a turn when the target is within ${m[3]} ft of a standing ally that is not incapacitated (War Table; v2's damage estimate counts it).`;
    } },
  // "Once per turn, the assassin deals an extra 14 (4d6) damage when it hits a target with a weapon attack and has advantage on the attack roll, or when the target is within 5 feet of an ally of the assassin that isn't incapacitated and the assassin doesn't have disadvantage on the attack roll."
  { id: 'monster-sneak-attack', kind: 'rider', where: ['trait'],
    re: pre("\\b(?:once per turn,? )?WHO deals an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)?\\s*damage when WHO hits (?:a|the) (?:target|creature) with an? (?:weapon|melee|ranged) attack and ha(?:s|ve) advantage on the attack roll,? or when the (?:target|creature) is within 5 (?:feet|ft\\.?) of an ally of [^.]*?that (?:isn't|is not) incapacitated and WHO (?:doesn't|does not) have disadvantage"),
    apply(m, P) {
      const dice = cleanDice(m[1]), type = (m[2] || '').toLowerCase();
      P.trait({ name: P.nm.name, when: 'onHit', if: [{ sneak: true }], once: 'turn', do: [{ extraDamage: type ? { dice, type } : { dice } }] });
      return `+${dice}${type ? ' ' + type : ''} on a hit once a turn with Advantage, or near a standing ally with no Disadvantage (War Table; v2's damage estimate counts it).`;
    } },
  // "Blood Frenzy. The sahuagin has advantage on melee attack rolls against any creature that doesn't have all its hit points."
  { id: 'blood-frenzy', kind: 'advantage', where: ['trait'],
    re: pre("\\badvantage on (melee )?attack rolls against any creature that (?:doesn't|does not) have all (?:of )?POSS hit points"),
    apply(m, P) {
      const cond = [{ targetHurt: true }]; if (m[1]) cond.unshift({ melee: true });
      P.trait({ name: P.nm.name, when: 'beforeAction', if: cond, do: [{ advantage: true }] });
      return `advantage on ${m[1] ? 'melee ' : ''}attack rolls against a creature that is missing hit points (War Table; the AI does not plan for it).`;
    } },
  // "While it has 10 hit points or fewer, the X has advantage on attack rolls. In addition, it deals an extra 7 (2d6) damage to any target it hits with a melee attack."
  { id: 'wounded-fury', kind: 'phase', where: ['trait'],
    re: pre("\\bwhile WHO has (\\d+) hit points or fewer,? WHO has advantage on attack rolls\\.?\\s*(?:In addition,? WHO deals an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)?\\s*damage to any (?:target|creature) WHO hits with a melee attack)?"),
    apply(m, P) {
      const hp = +P.h.hp, pct = hp > 0 ? Math.min(100, (+m[1]) * 100 / hp) : 0;
      if (!(pct > 0)) return false;
      P.trait({ name: P.nm.name, when: 'beforeAction', if: [{ hpBelow: pct }], do: [{ advantage: true }] });
      let said = `advantage on attack rolls while it has ${m[1]} hit points or fewer`;
      if (m[2]) {
        const dice = cleanDice(m[2]), type = (m[3] || '').toLowerCase();
        P.trait({ name: P.nm.name, when: 'onHit', if: [{ hpBelow: pct }, { melee: true }], do: [{ extraDamage: type ? { dice, type } : { dice } }] });
        said += ` and +${dice}${type ? ' ' + type : ''} on a melee hit`;
      }
      return said + ' (War Table; the AI does not plan for it).';
    } },
  // "When the angel hits with any weapon, the weapon deals an extra 9 (2d8) necrotic damage": on every weapon hit, when the attacks don't count it already
  // ("included in the attack")
  { id: 'every-weapon-hit', kind: 'rider', where: ['trait'],
    re: pre("\\bwhen WHO hits with any weapon,? the weapon deals an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)\\s+damage(?! \\((?:already )?(?:included|good)\\b)"),
    apply(m, P) {
      const dice = cleanDice(m[1]), type = m[2].toLowerCase();
      P.trait({ name: P.nm.name, when: 'onHit', if: [{ spell: false }], do: [{ extraDamage: { dice, type } }] });
      return `+${dice} ${type} on every weapon hit (War Table).`;
    } },
  // "If the griffon is flying and dives at least 30 feet straight toward a target and then hits it with a melee weapon attack, the attack deals an extra 9 (2d8) damage to the target."
  { id: 'dive-attack', kind: 'charge', where: ['trait'],
    re: pre("\\bif WHO is flying and dives at least (\\d+) (?:feet|ft\\.?) straight toward a (?:target|creature) and then hits it with an? (?:melee )?(?:weapon )?attack,? the attack deals an extra \\d+ \\(([\\dd+\\-\\s]+)\\)\\s*([a-z]+)?\\s*damage"),
    apply(m, P) {
      const dice = cleanDice(m[2]), type = (m[3] || '').toLowerCase();
      P.trait({ name: P.nm.name, when: 'onHit', if: [{ ownTurn: true }, { melee: true }, { charge: +m[1] }], do: [{ extraDamage: type ? { dice, type } : { dice } }] });
      return `+${dice}${type ? ' ' + type : ''} on a melee hit after moving ${m[1]}+ ft straight toward the target (War Table; that it must be flying is not checked).`;
    } },
  // "If damage reduces the zombie to 0 hit points, it must make a Constitution saving throw with a DC of 5 + the damage taken, unless the damage is radiant or from a critical hit. On a success, the zombie drops to 1 hit point instead."
  { id: 'undead-fortitude', kind: 'survival', where: ['trait'],
    re: pre("\\bif damage reduces WHO to 0 hit points,? WHO (?:must )?makes? a Constitution saving throw(?: with a DC of| \\(DC)? ?5 (?:\\+|plus) the damage taken[^.]*?(?:\\.|$)[\\s\\S]*?drops? to 1 hit point"),
    apply(m, P) {
      const radiant = /\bunless the damage is radiant\b|\bradiant\b[^.]*\bcritical hit\b/i.test(P.text), crit = /\bcritical hit\b/i.test(P.text);
      P.h.ext.undeadFortitude = { radiant, crit };
      return `at 0 hit points a Constitution save (DC 5 + the damage) leaves it at 1 hit point${radiant || crit ? ', unless the damage is ' + [radiant ? 'radiant' : '', crit ? 'from a critical hit' : ''].filter(Boolean).join(' or ') : ''} (War Table).`;
    } },
  // "Relentless (Recharges after a Short or Long Rest). If the boar takes 7 damage or less that would reduce it to 0 hit points, it is reduced to 1 hit point instead."
  { id: 'relentless-monster', kind: 'survival', where: ['trait'],
    re: pre("\\bif WHO takes (\\d+) damage or less that would reduce WHO to 0 hit points,? WHO is reduced to 1 hit point instead"),
    apply(m, P) {
      P.h.ext.relentless = { max: +m[1] };
      return `damage of ${m[1]} or less that would drop it to 0 leaves it at 1 hit point, once a fight (War Table; it recharges between fights).`;
    } },
  // ---- Redirect Attack, heads, limbs (docs/custom-mechanics.md J) ----
  // 2024: "Trigger: A creature the goblin can see makes an attack roll against it. Response: The goblin chooses a Small or Medium ally within 5 feet of itself.
  // The goblin and that ally swap places, and the ally becomes the target of the attack instead."
  // 2014: "When a creature the goblin can see targets it with an attack, the goblin chooses another goblin within 5 feet of it. The two goblins swap places, and the chosen goblin becomes the target instead."
  { id: 'redirect-attack', kind: 'reaction', where: ['reaction', 'trait'],
    re: pre("\\b(?:makes an attack roll against|targets) (?:it|him|her|them)\\b[^.]*\\.?[\\s\\S]*?\\bchooses (?:an? |another |one )?((?:(?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?:,? or |, | ))*)([a-z]+)[^.]*?\\bwithin (\\d+) (?:feet|ft\\.?)[\\s\\S]*?\\bswap places,?[\\s\\S]*?\\bbecomes the target\\b"),
    apply(m, P) {
      const sizes = (m[1].match(/Tiny|Small|Medium|Large|Huge|Gargantuan/gi) || []).map(s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
      const word = m[2].toLowerCase(), kind = /^(?:ally|allies|creature|creatures)$/.test(word) ? '' : word.replace(/s$/, '');
      const sees = /\bcan see\b/i.test(P.text.slice(0, m.index + m[0].indexOf('chooses')));
      P.h.ext.redirectAttack = { within: +m[3], sizes, kind, sees };
      return `when a foe${sees ? ' it can see' : ''} makes an attack roll against it, it may swap places with ${sizes.length ? 'a ' + sizes.join(' or ') + ' ' : 'an '}${kind || 'ally'} within ${m[3]} ft, who becomes the target (its reaction; War Table: the AI weighs the hit on itself against the hit on the ally).`;
    } },
  // "The hydra has five heads. Whenever the hydra takes 25 damage or more on a single turn, one of its heads dies. The hydra dies if all its heads are dead. At the end of
  // each of its turns when it has at least one living head, the hydra grows two heads for each of its heads that died since its last turn, unless it has taken Fire damage
  // since its last turn. The hydra regains 20 Hit Points when it grows new heads." (2014: "… regains 10 hit points for each head regrown in this way.")
  { id: 'multiple-heads', kind: 'heads', where: ['trait'], also: true,
    re: pre("\\bhas (\\w+) heads\\b[\\s\\S]*?\\btakes (\\d+) (?:damage )?or more (?:damage )?(?:on|in|during) a single turn,? one of POSS heads dies"),
    apply(m, P) {
      const n = num(m[1]);
      if (!(n > 0)) return false;
      const t = P.text, gm = t.match(/\bgrows? (\w+) heads? for each\b/i), st = t.match(/\bunless (?:it|he|she|they|[A-Z][\w'-]+) (?:has|have) taken ((?:[a-z]+)(?:(?:,\s*|,?\s+or\s+)[a-z]+)*) damage\b/i);
      const hm = t.match(/\bregains? (\d+) hit points? (for each head|when (?:it|he|she|they|[A-Z][\w'-]+) grows?)/i);
      const grow = gm ? num(gm[1]) : 0;
      const H = { n, dmg: +m[2], grow: grow > 0 ? grow : 0, stopBy: st ? st[1].split(/,\s*|,?\s+or\s+/).map(s => s.trim().toLowerCase()).filter(Boolean) : [], heal: hm ? +hm[1] : 0, healPer: hm && /each head/i.test(hm[2]) ? 'head' : 'grow' };
      P.h.ext.heads = Object.assign(P.h.ext.heads || {}, H);
      return `${n} heads: ${H.dmg}+ damage in one turn kills one (it dies with the last)${H.grow ? `; at the end of its turn each lost head grows back as ${H.grow}${H.stopBy.length ? ' unless it took ' + H.stopBy.join(' or ') + ' damage' : ''}${H.heal ? `, and it regains ${H.heal} HP${H.healPer === 'head' ? ' a head' : ''}` : ''}` : ''}; its Multiattack makes a swing per head (War Table; the AI's estimates read the starting heads).`;
    } },
  // "Loathsome Limbs (4/Day). If the troll ends any turn Bloodied and took 15+ Slashing damage during that turn, one of the troll's limbs is severed, falls into the troll's
  // space, and becomes a Troll Limb. The limb acts immediately after the troll's turn. The troll has 1 Exhaustion level for each missing limb, and it grows replacement
  // limbs the next time it regains Hit Points." The limb's statblock is found by `parse` (the same paste, else the Library)
  { id: 'loathsome-limbs', kind: 'limbs', where: ['trait'],
    re: pre("\\bif WHO ends any turn bloodied and took (\\d+)\\+? (?:or more )?slashing damage during that turn,? one of [^.]*?\\blimbs is severed\\b[^.]*?\\bbecomes an? ([A-Z][\\w'’ -]*?[\\w'’])\\s*\\."),
    apply(m, P) {
      const n = P.nm.freq && P.nm.freq.uses ? P.nm.freq.uses : P.nm.freq === '1/day' ? 1 : 4;
      P.h.ext.sever = { n, slash: +m[1], into: m[2].trim() };
      const exh = /\bexhaustion level for each missing limb\b/i.test(P.text);
      return `ending a turn Bloodied after ${m[1]}+ Slashing damage that turn severs a limb (${n} a day), which becomes a ${m[2].trim()} acting right after it${exh ? '; a level of Exhaustion for each missing limb until it regains hit points' : ''} (War Table).`;
    } },
  // "For each head the hydra has beyond one, it gets an extra Reaction that can be used only for Opportunity Attacks."
  { id: 'reactive-heads', kind: 'heads', where: ['trait'],
    re: pre("\\bfor each head WHO has beyond one,? WHO gets an extra reaction that can be used only for opportunity attacks"),
    apply(m, P) {
      P.h.ext.heads = Object.assign(P.h.ext.heads || {}, { oa: true });
      return 'an extra reaction for opportunity attacks for each head beyond one (War Table).';
    } },
  // ---- creatures made mid-fight (docs/ai-v2.md "Creatures made mid-fight") ----
  // "The wraith targets a Humanoid corpse within 10 feet of itself that has been dead for no longer than 1 minute. The target's spirit rises as a Specter in the space of
  // its corpse or in the nearest unoccupied space. The specter is under the wraith's control. The wraith can have no more than seven specters under its control at a time."
  { id: 'raise-corpse', kind: 'creation', where: ['action', 'bonus'],
    re: pre("\\btargets an? ([A-Z]?[a-z]+) corpse within (\\d+) (?:feet|ft\\.?)[^.]*?\\bdead for no longer than (\\d+|one|ten) (minutes?|rounds?)\\b[\\s\\S]*?\\brises as an? ([A-Z][\\w'’ -]*?[\\w'’]) in\\b[\\s\\S]*?\\bunder the [\\w'’ -]+?'s control\\b"),
    apply(m, P) {
      const cap = P.text.match(/\bno more than (\w+) [\w'’ -]+? under (?:its|his|her|their) control\b/i), max = cap ? num(cap[1]) : 0;
      const fresh = Math.min(100, (/^\d/.test(m[3]) ? +m[3] : num(m[3])) * (/^m/i.test(m[4]) ? 10 : 1));
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
                 ext: { range: 0, wtOnly: true, summon: { into: m[5].trim(), name: m[5].trim(), count: 1, keep: true, max: max || undefined, near: 5, real: true, corpse: { types: [m[1].toLowerCase()], within: +m[2], fresh } } }, _cost: P.nm.cost });
      return `a ${m[1]} corpse within ${m[2]} ft, dead no longer than ${fresh} rounds, rises as a ${m[5].trim()} on its side${max ? ' (at most ' + max + ' at a time)' : ''}; the ${m[5].trim()} statblock comes from the paste or the Library (War Table).`;
    } },
  // "The treant magically animates up to two trees it can see within 60 feet of itself. Each tree uses the Treant stat block, except it has Intelligence and Charisma
  // scores of 1, it can't speak, and it lacks this action. The tree takes its turn immediately after the treant … A tree remains animate for 1 day or until it dies,
  // the treant dies, or it is more than 120 feet from the treant."
  { id: 'animate-kin', kind: 'creation', where: ['action', 'bonus'],
    re: pre("\\banimates up to (\\w+) ([a-z]+?)s? (?:it|he|she|they) can see within (\\d+) (?:feet|ft\\.?)[^.]*\\.\\s*Each \\2 uses the ([A-Z][\\w'’ -]*?) stat block\\b"),
    apply(m, P) {
      const t = P.text, own = String(P.h.name || '').toLowerCase() === m[4].toLowerCase();
      if (!own) return false;                                    // another creature's statblock: not read yet
      const leash = t.match(/\bmore than (\d+) (?:feet|ft\.?) from the\b/i), lone = /\buntil it dies, the [\w'’ -]+? dies\b/i.test(t);
      const nm = m[2].charAt(0).toUpperCase() + m[2].slice(1);
      P.action({ name: P.nm.name, actionSlot: PATTERN_SLOT[P.where], freq: P.nm.freq, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' },
                 ext: { range: 0, wtOnly: true, summon: { into: 'self', name: 'Animated ' + nm, count: num(m[1]) || 1, near: +m[3], real: true, withOwner: lone, leash: leash ? +leash[1] : undefined,
                   dull: /\bIntelligence and Charisma scores of 1\b/i.test(t) } }, _cost: P.nm.cost });
      return `${num(m[1]) || 1} ${m[2]}s within ${m[3]} ft come alive as copies of it without this action, acting right after it${lone ? ', until it dies' : ''}${leash ? ' or they are more than ' + leash[1] + ' ft from it' : ''}; the War Table assumes the ${m[2]}s stand near (it has no ${m[2]}s on the map) (War Table).`;
    } },
  // "Split. Trigger: While the pudding is Large or Medium and has 10+ Hit Points, it becomes Bloodied or is subjected to Lightning or Slashing damage. Response: The pudding
  // splits into two new Black Puddings. Each new pudding is one size smaller than the original pudding and acts on its Initiative. The original pudding's Hit Points are
  // divided evenly between the new puddings (round down)."
  { id: 'split', kind: 'creation', where: ['reaction', 'trait'],
    re: pre("\\bwhile (?:the [\\w'’ -]+?|it) is ((?:Huge|Large|Medium|Small)(?:,? or (?:Huge|Large|Medium|Small))*) and has (\\d+)\\+? (?:Hit Points|hit points)\\b,? (?:it )?((?:becomes Bloodied|is subjected to [A-Za-z]+(?: or [A-Za-z]+)* damage)(?: or (?:becomes Bloodied|is subjected to [A-Za-z]+(?: or [A-Za-z]+)* damage))*)[\\s\\S]*?\\bsplits into two new\\b"),
    apply(m, P) {
      const sizes = m[1].match(/Huge|Large|Medium|Small/g), dm = m[3].match(/subjected to ([A-Za-z]+(?: or [A-Za-z]+)*) damage/i);
      const types = dm ? dm[1].toLowerCase().split(' or ') : [], bloodied = /becomes Bloodied/i.test(m[3]);
      P.h.ext.split = { sizes, minHp: +m[2], types, bloodied, reaction: P.where === 'reaction' };
      return `when it ${[bloodied ? 'becomes Bloodied' : '', types.length ? 'takes ' + types.join(' or ') + ' damage' : ''].filter(Boolean).join(' or ')} while ${sizes.join(' or ')} with ${m[2]}+ HP, it splits in two, a size smaller, its HP shared (${P.where === 'reaction' ? 'its reaction; ' : ''}War Table; the AI does not plan for it).`;
    } },
];
const PATTERN_SLOT ={ trait: 5, action: 0, bonus: 1, reaction: 4, legendary: 2, lair: 3 };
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
/* the first pattern that recognises this entry writes it; returns its id, or null. alsoOnly: an entry an older reader took, offered to the patterns marked
   `also` (a second clause the older reader does not read: the 2014 hydra's save advantage and its heads) */
const REST_RULE = /\d|\b(?:dis)?advantage\b|\bdamage\b|\bAC\b|\bsav(?:e|es|ing)\b|\bresist|\bimmun|\bhit points?\b|\bcan(?:'|’|no)?t\b|\bspeed\b|\breactions?\b|\bbonus\b|\bconcentrat|\bspells?\b|\bterrain\b|\bother creatures\b/i;
function runPatterns(where, entry, h, notes, out, later, alsoOnly) {
  const nm = nameAndUsage(entry.raw), t = entry.text;
  for (const p of TRAIT_PATTERNS) {
    if (p.where.indexOf(where) < 0 || (alsoOnly === 'first' ? !p.first : alsoOnly && !p.also)) continue;
    const m = t.match(p.re);
    if (!m) continue;
    const note = p.apply(m, patternKit(h, nm, t, notes, out, later, where, entry._body));
    if (note === false) continue;
    if (note) notes.push(`${nm.name}: ${note}`);
    if (p.both) {                                        // one clause of the entry: what else it says is still read, when it says anything more
      entry._rest = (entry._rest === undefined ? t : entry._rest).replace(m[0], ' ');
      if (!alsoOnly && !REST_RULE.test(entry._rest)) return p.id;
      entry._both = true; continue;
    }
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

Object.assign(KIT, { PWHO, pre, runPatterns, traitHint, poolOf, TRAIT_PATTERNS, PATTERN_SLOT });      // (patterns-homebrew.js adds to the table)
})(typeof window !== 'undefined' ? window : globalThis);
