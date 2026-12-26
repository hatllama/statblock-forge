/* TACTICAL ENGINE: rolling (file list and how the parts share names: js/engine/base.js).
   The d20 (advantage, Elven Accuracy, `roll` traits), d20 fields and roll replacement, saving throws (saveRoll: Magic Resistance, Luck,
   Indomitable, Legendary Resistance) and attack rolls (attackRoll: conditions, sight, cover, the reactions to a hit, Mirror Image).
   Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { Sim, rollDice, avgDice, ADV_TARGET, ADV_SELF, DIS_TARGET, DIS_SELF, otherTeam, magicSource, liveBuffs, AI_BASE, turnEffect, spellAttack } = ENG;
// the lowest d20 that crits: the creature's (Improved Critical) or the swing's own (ext.critOn, a bolt chosen for it: Vein; docs/ai-v2.md "Violana Minuzzi")
const critOf = (att, a) => Math.min(att.critOn || 20, (a.ext && a.ext.critOn) || 20);

/* ----- rolling ----- */
/* who (optional) is the roller and kind 'attack' | 'save' | 'check': its `roll` traits (Halfling Luck) may reroll each die it shows */
/* d20 fields and roll replacement (docs/custom-mechanics.md D1, D2) are read only while one is up (this.rollFx); every roller's last d20 is kept (lastD20) */
Sim.prototype.d20 = function (adv, dis, elven, who, kind) {
  const R = this.R;
  if (this.rollFx && who) return this.d20Fx(adv, dis, elven, who, kind);
  const d = who && who.traits && who.traits.roll ? () => this.tD20(who, kind) : () => R.d(20);
  let v;
  if (adv && !dis) { const n = elven ? 3 : 2; v = 0; for (let i = 0; i < n; i++) v = Math.max(v, d()); }
  else if (dis && !adv) v = Math.min(d(), d());
  else v = d();
  if (who) who.lastD20 = v;
  return v;
};
/* Portent (u.portentDice, rolled by runDay at the start of each day): the diviner on u's side who has a stored die with the wished result (`ok`) spends
   it, once a turn, when the plain roll's chance of that result (p) is at most react.portentNeed. The rule spends it before the roll: p, not the roll, decides.
   Returns the die, or 0 */
Sim.prototype.portentPick = function (u, ok, p) {
  if (p > AI_BASE.react.portentNeed) return 0;
  for (const o of this.units) {
    if (o.isPC !== u.isPC || !o.portentDice || !o.portentDice.length || o.portentSeq === this.turnSeq || !o.onBoard || !this.alive(o) || this.incap(o)) continue;
    const i = o.portentDice.findIndex(ok);
    if (i < 0) continue;
    const d = o.portentDice.splice(i, 1)[0];
    o.portentSeq = this.turnSeq;
    this.ev('react', `${o.name} foresaw this roll (Portent): the d20 is ${d}`, { uid: o.uid });
    return d;
  }
  return 0;
};
Sim.prototype.d20Fx = function (adv, dis, elven, who, kind) {
  // roll replacement (Precedent): the whole roll is its previous result; with none, nothing happens and the effect is spent
  const eb = who.buffs.find(b => b.rollEcho);
  if (eb) {
    this.dropBuffs(who, b => b === eb);
    if (who.lastD20 !== undefined) {
      if (this.record) this.ev('effect', `${who.name}'s d20 is replaced by its previous roll, ${who.lastD20} (${eb.name})`, { uid: who.uid });
      return who.lastD20;
    }
  }
  const maps = this.fieldMaps(who, kind);
  const base = who.traits && who.traits.roll ? () => this.tD20(who, kind) : () => this.R.d(20);
  const d = maps ? () => this.fieldDie(base(), maps, who, kind) : base;
  let v;
  if (adv && !dis) { const n = elven ? 3 : 2; v = 0; for (let i = 0; i < n; i++) v = Math.max(v, d()); }
  else if (dis && !adv) v = Math.min(d(), d());
  else v = d();
  who.lastD20 = v;
  return v;
};
/* the fields that change who's d20 of this kind: those it is in, of that kind, that do not leave it out; null when none */
Sim.prototype.fieldMaps = function (who, kind) {
  let out = null;
  for (const f of this.fields || []) {
    if (f.kinds.indexOf(kind) < 0 || (f.except && f.src === who.uid)) continue;
    if (!f.all) { const s = this.byId[f.src]; if (!s || !s.onBoard || s.dead || !who.onBoard || this.dist(s, who) > f.radius) continue; }
    (out = out || []).push(f);
  }
  return out;
};
/* one die through the fields: the first that maps its natural result decides */
Sim.prototype.fieldDie = function (v, maps, who, kind) {
  for (const f of maps) {
    const to = f.map[v];
    if (to === undefined) continue;
    if (this.record) this.ev('effect', `${who.name}'s natural ${v} counts as a ${to} (${f.name})`, { uid: who.uid });
    return to;
  }
  return v;
};
/* a d20 field goes up (ext.rollField; docs/custom-mechanics.md D1): u's, for action a; one per action and source */
Sim.prototype.fieldUp = function (u, a) {
  const F = a.ext.rollField, id = a.id;
  this.fields = (this.fields || []).filter(f => !(f.src === u.uid && f.id === id));
  const map = {};
  for (const k in F.map) map[k] = +F.map[k];
  const lasts = F.lasts === 'conc' && !(u.concentrating === id) ? 1 : F.lasts;
  const until = lasts === 'conc' ? u.concUntil : lasts === 'lair' ? Infinity : this.round + Math.max(1, +lasts || 1) - 1;
  this.fields.push({ id, src: u.uid, name: String(a.name || 'field').replace(/ \(L\d\)$/, ''), map, kinds: (F.kinds || ['attack', 'save', 'check']).slice(),
    radius: F.all ? 0 : (F.radius || 30), all: !!F.all, except: F.except === 'self', lasts, until, conc: lasts === 'conc' });
  this.rollFx = true;
  if (this.record) this.ev('effect', `${a.name}: natural ${Object.keys(map).join(' and ')} on ${(F.kinds || ['attack', 'save', 'check']).map(k => k === 'attack' ? 'attack rolls' : k === 'save' ? 'saving throws' : 'ability checks').join(', ')} count as ${Object.keys(map).map(k => map[k]).filter((x, i, l) => l.indexOf(x) === i).join(' / ')} ${F.all ? 'for everyone' + (F.except === 'self' ? ' but ' + u.name : '') : 'within ' + (F.radius || 30) + ' ft of ' + u.name}`, { uid: u.uid });
};
/* start of a round (lair: the lair turn): fields whose time is up go */
Sim.prototype.expireFields = function (lair) {
  if (!this.fields || !this.fields.length) return;
  for (const f of this.fields.slice()) {
    const done = lair ? f.lasts === 'lair' : f.lasts !== 'lair' && this.round > f.until;
    if (!done) continue;
    const s = this.byId[f.src];
    if (f.conc && s && s.concentrating === f.id) { this.endConcentration(s, 'it runs out'); continue; }
    this.fields = this.fields.filter(x => x !== f);
    if (this.record) this.ev('effect', `${f.name} ends`, { uid: f.src });
  }
};
Sim.prototype.tD20 = function (who, kind) {
  const v = this.R.d(20), o = this.traitRun(who, 'roll', { natural: v, kind });
  if (!o || !o.reroll) return v;
  const v2 = this.R.d(20);
  if (this.record) this.ev('react', `${who.name} rerolls a natural ${v} (${kind}): ${v2}`, { uid: who.uid });
  return v2;
};
/* the creature's bonus for a given saving throw: its real save when known, else the average */
Sim.prototype.saveBonusFor = function (t, ab) {
  const sv = t.saves;
  if (!sv || !ab) return t.drained && ab && ab !== 'strdex' ? t.saveBonus - this.drainMod(t, ab) : t.saveBonus;
  const low = x => (t.drained ? this.drainMod(t, x) : 0);           // a lowered score (drainScore, core.js)
  if (ab === 'strdex') return Math.max((typeof sv.str === 'number' ? sv.str : t.saveBonus) - low('str'), (typeof sv.dex === 'number' ? sv.dex : t.saveBonus) - low('dex'));
  const v = (typeof sv[ab] === 'number' ? sv[ab] : t.saveBonus) - low(ab);
  return ab === 'dex' && t.buffs && t.buffs.some(b => b.slowed) ? v - 2 : v;     // Slow
};
/* the flat part of a concentration save on top of a normal Con save: Bladesong adds Int (a buff's concBonus) */
Sim.prototype.concBonusOf = function (t) {
  return liveBuffs(t).reduce((n, b) => n + (b.concBonus || 0), 0);
};
/* what a concentration save adds to the d20 on average, as the roll will use it (AI estimates call this) */
Sim.prototype.concMod = function (t) {
  return this.saveBonusFor(t, 'con') + this.sumBuff(t, 'save', false) + this.concBonusOf(t);
};
/* Advantage on a save from a 'Saves with Advantage' buff t carries (Magic Resistance's, b.vsMagic, only against magic) */
Sim.prototype.saveBuffAdv = function (t, magic) {
  return t.buffs.some(b => b.data.condition === 'Saves with Advantage' && (magic || !b.vsMagic));
};
/* the same, and a trait's "advantage against magic": what t really has against `source` (the action forcing the save, or true for "magic") */
Sim.prototype.saveAdvantage = function (t, source) {
  const magic = source === true || magicSource(source);
  if (this.saveBuffAdv(t, magic)) return true;
  if (this.turnN && turnEffect(source) && this.turnWardOn(t)) return true;                 // Turn Resistance
  return !!(magic && t.traits && t.traits.onSave && t.traits.onSave.some(r => r.if.some(c => c.vs === 'magic') && r.do.some(e => e.advantage)));
};
/* an estimate's chance p that t passes a save against `source` (an action, or true for "magic"), with t's Advantage when u reads t's sheet (open mode);
   a learning or blind side is not told and only sees the results */
Sim.prototype.kAdv = function (u, t, source, p) {
  // a known aura on its saves (C2: Aura of Authority's advantage), when u's side reads auras (vocab.auraSave)
  const au = this.tNear && this.tNear.nearSave && u && u.v2P && u.v2P.vocab.auraSave ? this.kAuraSave(u, t, source && source.ext && source.ext.saveAbility) : null;
  // foeAdv is the caster's own spell's rule, so every knowledge mode counts it
  const foe = !!(source && source.ext && source.ext.foeAdv);
  const adv = foe || (!this.kOf(u, t) && this.saveAdvantage(t, source)) || !!(au && au.adv), dis = !!(au && au.dis) || !!(source && source.ext && source.ext.heighten);   // Heightened Spell: the caster's own rule
  if (au || dis) return adv && !dis ? 1 - (1 - p) * (1 - p) : dis && !adv ? p * p : p;
  return adv ? 1 - (1 - p) * (1 - p) : p;
};
/* an estimate's chance pf that t fails a concentration save, with War Caster's advantage when u reads t's sheet (its own, or open mode) */
Sim.prototype.concFail = function (u, t, pf) { return t.warCaster && (u === t || !this.kOf(u, t)) ? pf * pf : pf; };
Sim.prototype.saveRoll = function (t, dc, src, ab, sopt) {
  if (dc >= 99) return { success: false, roll: 1, total: -99 };
  const c = this.conds(t);
  const physical = ab === 'str' || ab === 'dex' || ab === 'strdex';
  // paralysed, stunned, unconscious or petrified creatures automatically fail Strength and Dexterity saves
  if (physical && ['Paralyzed', 'Stunned', 'Unconscious', 'Petrified'].some(x => c.has(x))) return { success: false, roll: 0, total: 0, autoFail: true };
  // is this a save against a spell or other magical effect (docs/ai-v2.md "Rules accuracy pass 2")? The action forcing it, a lingering buff's flag, or the caller's word
  const magic = !!this._saveMagic || magicSource(this._saveA) || !!(sopt && sopt.magic);
  const tS = t.traits && t.traits.onSave ? this.traitRun(t, 'onSave', { a: this._saveA || this._actA, src, magic, ab }) : null;    // the Suit: advantage against magic
  const nS = this.tNear && this.tNear.nearSave ? this.tNearRun('nearSave', t, { a: this._saveA || this._actA, magic, ab }) : null;   // an aura on saves (Aura of Authority)
  // foeAdv (Charm Person, the Dominate spells): the target saves with Advantage when the caster's side is fighting it
  const adv = !!(this._saveA && this._saveA.ext && this._saveA.ext.foeAdv) || this.saveBuffAdv(t, magic) || (this.turnN && turnEffect(this._saveA) && !!this.turnWardOn(t)) || !!(sopt && sopt.adv) || (!!t.saveAdvAb && t.saveAdvAb.indexOf(ab) >= 0) ||!!(tS && tS.advantage) || !!(nS && nS.advantage) || (ab === 'dex' && t.buffs.some(b => b.haste)) || (ab === 'str' && t.buffs.some(b => b.strAdv)) || (t.dexAdv && ab === 'dex' && !this.incap(t) && !c.has('Blinded') && !c.has('Deafened')) || (!!this._saveCond && t.saveAdvVs.length > 0 && t.saveAdvVs.includes(String(this._saveA && this._saveA.ext && this._saveA.ext.charm && this._saveCond === 'Incapacitated' ? 'Charmed' : this._saveCond).toLowerCase()));
  const dis = c.has('Save with Disadvantage') || c.has('Attacks and saves with Disadvantage') || ((ab === 'dex') && (c.has('Restrained') || !!t.sqN)) || !!(nS && nS.disadvantage) || (ab === 'str' && t.buffs.some(b => b.strDis))   // Reduce
    || !!(this._saveA && this._saveA.ext && this._saveA.ext.heighten && src !== t)           // Heightened Spell (Metamagic, Phase 14): the spell's one target saves with Disadvantage
    || !!(t.eStrike && src && magic && t.eStrike.by === src.uid && (src.turnNo || 0) <= t.eStrike.until)    // Eldritch Strike (Phase 15): its next save against that caster's spell
    || !!(sopt && sopt.conc && t.buffs.length && t.buffs.some(b => b.concDis))     // "Disadvantage on saving throws to maintain Concentration" (Cloud of Insects)
    || !!(sopt && sopt.conc && sopt.from && sopt.from.mageSlayer);                  // Mage Slayer: Concentration Breaker
  if (t.eStrike && src && magic && t.eStrike.by === src.uid) t.eStrike = null;
  let r = this.d20(adv, dis, false, t, 'save');
  const flat0 = ((sopt && sopt.bonus) || 0) + ((tS && tS.bonus) || 0) + ((nS && nS.bonus) || 0) + (this.leadN ? this.leadRoll(t) : 0);            // (leadRoll: a Leadership die) a flat extra the caller owns (Bladesong on a concentration save); a trait's or an aura's bonus
  // (a caster whose mind is drained: its spells' DC is that much lower, counted here so every caller's DC reads the same)
  const flat = flat0 + (src && src.drained && magic ? this.drainDc(src) : 0);
  let total = r + this.saveBonusFor(t, ab) + this.sumBuff(t, 'save', true) + flat - this.exhPen(t);
  if (t.buffs.length && r < 10 && t.buffs.some(b => b.d20Min)) total += 10 - r;                 // Trance of Order
  else if (sopt && sopt.conc && t.buffs.length) { const cm = t.buffs.find(b => b.concMin); if (cm && r < cm.concMin) total += cm.concMin - r; }     // Starry Form: Dragon (Phase 13b)
  // Portent (a Diviner's stored d20s): a foe's save against its side's spell when failing matters, or an ally's when making it does
  if (this.anyPortent && dc < 99) {
    const need = dc - (total - r);
    const stakes = (this._saveStakes || 0) >= 1 || (this._saveDmg || 0) >= t.hp * 0.25;
    const die = (src && src.isPC !== t.isPC && stakes ? this.portentPick(src, d => d < need, (need - 1) / 20) : 0) || (stakes ? this.portentPick(t, d => d >= need, (21 - need) / 20) : 0);
    if (die) total += die - r;
  }
  if (t.buffs.some(b => b.data.nextSave)) t.buffs = t.buffs.filter(b => !b.data.nextSave);     // Mind Sliver: the next save only
  if (t.might && ab === 'str' && total < t.might) total = t.might;                              // Indomitable Might (Barbarian 18): the Strength score at the least
  // half cover helps Dexterity saves against something coming from elsewhere (the area's point, or the caster)
  if (ab === 'dex' && src && src !== t && (this.T.any || this.crowdOn) && !this._ignoreCover) {
    const from = this._coverFrom || src;
    if (this.gapTo(from.x, from.y, from.n, t) > 1) {
      let cv = this.T.any ? this.coverBetween(from.x, from.y, t.x, t.y, from.alt || 0, t.alt || 0) : 0;
      if (cv < 2 && this.crowdOn) cv = Math.max(cv, this.crowdCover(from.x, from.y, from.n || 1, from.alt || 0, from === src ? src : null, t, t.x, t.y));     // a creature in the way (Cover from creatures)
      total += cv;
    }
  }
  // a failed concentration save matters when the held spell is worth keeping (concStake, docs/ai-v2.md "Rules backlog", 1): the rerolls below may be spent on it
  if (total < dc && sopt && sopt.conc && !this._saveStakes && this.concStake(t)) this._saveStakes = 1;
  if (total < dc && t.luckMax && (t.uses.get('__luck') || 0) > 0 && (this._saveStakes || 0) >= 1) {
    t.uses.set('__luck', t.uses.get('__luck') - 1);
    const r2 = this.R.d(20);
    if (r2 > r) { total += r2 - r; r = r2; }
    this.ev('react', `${t.name} spends a luck point on the save${sopt && sopt.conc ? ' to keep concentration' : ''}`, { uid: t.uid });
  }
  // Legendary Resistance: only when failing would be dangerous — a disabling condition (paralysed, stunned,
  // restrained, frightened, blinded…), or damage that would drop it or take a big bite out of what it has left
  if (!(sopt && sopt.conc)) this.learnSave(t, dc, ab, total >= dc);      // nobody watches a concentration roll
  this.learnDc(src, t, dc);
  const failDmg = this._saveDmg || 0;
  // Indomitable: reroll a failed save with a bonus (saved for ones that matter)
  const indK = t.indomitable ? (t.indomitable.res ? 'res:' + t.indomitable.res : '__indom') : '', indN = t.indomitable && t.indomitable.res ? t.indomitable.cost : 1;   // Disciplined Survivor pays from a pool
  if (total < dc && t.indomitable && (t.uses.get(indK) || 0) >= indN && dc < 99 &&
      ((this._saveStakes || 0) >= 1 || failDmg >= t.hp * 0.25)) {
    t.uses.set(indK, t.uses.get(indK) - indN);
    const r2 = this.d20(adv, dis, false, t, 'save');
    const tot2 = r2 + this.saveBonusFor(t, ab) + this.sumBuff(t, 'save', true) + flat + t.indomitable.bonus - this.exhPen(t);
    this.ev('react', `${t.name} uses ${t.indomitable.name || 'Indomitable'}: rerolls the save${sopt && sopt.conc ? ' to keep concentration' : ''} (${Math.round(total)} → ${Math.round(tot2)})`, { uid: t.uid });
    r = r2; total = tot2;
  }
  // Living Legend's reroll (on the reaction) or Heroic Warrior's Heroic Inspiration (Phase 15): a failed save that matters, rolled again
  if (total < dc && dc < 99 && (t.heroicW || t.buffs.length) && ((this._saveStakes || 0) >= 1 || failDmg >= t.hp * 0.25)) {
    const ll = t.reaction && !this.incap(t) && t.buffs.some(b => b.saveReroll), hi = !ll && t.heroicW && (t.uses.get('__hero') || 0) > 0;
    if (ll || hi) {
      if (ll) t.reaction = false; else t.uses.set('__hero', 0);
      const r2 = this.d20(adv, dis, false, t, 'save');
      const tot2 = r2 + this.saveBonusFor(t, ab) + this.sumBuff(t, 'save', true) + flat - this.exhPen(t);
      this.ev('react', `${t.name} rerolls the save (${ll ? 'Living Legend' : 'Heroic Inspiration'}): ${Math.round(total)} → ${Math.round(tot2)}`, { uid: t.uid });
      r = r2; total = tot2;
    }
  }
  // Guarded Mind (Mage Slayer): a failed Intelligence, Wisdom or Charisma save that matters is a success, once a short rest
  if (total < dc && t.guardedMind && (ab === 'int' || ab === 'wis' || ab === 'cha') && (t.uses.get('res:' + t.guardedMind) || 0) > 0 && dc < 99 && ((this._saveStakes || 0) >= 1 || failDmg >= t.hp * 0.25)) {
    t.uses.set('res:' + t.guardedMind, t.uses.get('res:' + t.guardedMind) - 1);
    total = dc;
    this.ev('react', `${t.name} guards its mind: the save succeeds`, { uid: t.uid });
  }
  // Stroke of Luck (Rogue 20): a failed save that matters is treated as a 20 (docs/ai-v2.md "Phase 15")
  if (total < dc && t.strokeLuck && (t.uses.get('res:' + t.strokeLuck) || 0) > 0 && dc < 99 && ((this._saveStakes || 0) >= 1 || failDmg >= t.hp * 0.25)) {
    t.uses.set('res:' + t.strokeLuck, t.uses.get('res:' + t.strokeLuck) - 1);
    total += 20 - r; r = 20;
    this.ev('react', `${t.name} uses Stroke of Luck on the save (${Math.round(total)})`, { uid: t.uid });
  }
  // Silvery Barbs against a save that went our way: reroll, keep the lower die
  if (total >= dc && src && src.team && src.team !== t.team && ((this._saveDmg || 0) > 0 || (this._saveStakes || 0) >= 1)) {
    const pk = this.reactSaveV2(t, dc, src, ab);
    if (pk) {
      this.reactTake(pk.h, pk.x, 0);
      const was = Math.round(total), r2 = Math.min(r, this.R.d(20));
      total += r2 - r; r = r2;
      const ally = this.reactGrantAdv(pk.h);
      this.ev('react', `${pk.h.name} ${pk.x._spell ? 'casts' : 'uses'} ${pk.x.name}: ${t.name}'s save ${was} rerolls to ${Math.round(total)} vs DC ${dc}, ${total >= dc ? 'still passes' : 'now fails'}${ally ? `; ${ally.name} gains advantage` : ''}`, { uid: pk.h.uid, target: t.uid });
    }
  }
  // a bonus to the failed roll from its own side (Burst of Ingenuity; reactBoost): worth the damage and the stakes it saves
  if (this.anyBoost && total < dc && dc < 99 && t.v2P) total = this.reactBoost(t, total, dc, 'save', (this._saveDmg || 0) * (this._saveHalf ? 0.5 : 1) + (this._saveStakes || 0) * t.v2P.react.stakes + (sopt && sopt.conc ? 1 : 0) * t.v2P.react.stakes);
  // the boss tier weighs the use (bossLR) and remembers the worst effect it has been shown (learn learns the party's save-or-suck spells)
  // a concentration save has no src; its damager comes as sopt.from, for this weighing only (step 10: the spell it would lose)
  const conc = !!(sopt && sopt.conc), foe = src || (conc ? sopt.from : null);
  const weighLR = t.legResMax && t.v2P.boss.legRes === 'weigh' && dc < 99 && foe && foe.team && foe.team !== t.team && (!conc || t.v2P.boss.lrConc > 0);
  let seenLR = 0;
  if (weighLR && !conc) { seenLR = t.lrSeen || 0; t.lrSeen = Math.max(seenLR, this.bossEffectOf(t, dc, ab)); }
  const dangerous = weighLR ? total < dc && (t.uses.get('__legres') || 0) > 0 && this.bossLR(t, dc, ab, failDmg, conc ? t.lrSeen || 0 : seenLR, conc)
    : (this._saveStakes || 0) >= 1 || failDmg >= t.hp || failDmg >= Math.max(t.maxHp * 0.1, t.hp * 0.25);
  if (total < dc && t.legResMax && (t.uses.get('__legres') || 0) > 0 && dc < 99 && dangerous) {
    t.uses.set('__legres', t.uses.get('__legres') - 1);
    t.legSeen = (t.legSeen || 0) + 1;
    if (this.learning(otherTeam(t.team))) { const k = this.kind(otherTeam(t.team), t); k.legRes = Math.max(k.legRes || 0, t.legSeen); k.seen++; }
    const held = conc && t.concentrating ? t.actions.find(x => x.id === t.concentrating) : null;
    this.ev('react', `${t.name} uses ${t.legResName ? t.legResName + ' (Legendary Resistance, ' : 'Legendary Resistance ('}${t.uses.get('__legres')} left)${conc ? ' to keep concentration' + (held ? ' on ' + held.name : '') : ''}`, { uid: t.uid });
    return { success: true, roll: r, total: Math.round(total * 10) / 10, legendary: true };
  }
  return { success: total >= dc, roll: r, total: Math.round(total * 10) / 10 };
};

/* is this swing a melee attack (docs/ai-v2.md "Rules accuracy pass 2")? ext.melee where the reach test would be wrong (a reach over 10 ft);
   a "Melee or Ranged" attack with one long range is a melee attack up close; else a reach of 10 ft or less */
Sim.prototype.meleeSwing = function (att, tgt, a) {
  const ex = a.ext || {};
  if (typeof ex.melee === 'boolean') return ex.melee;
  if (ex.anyRange && this.dist(att, tgt) <= 5) return true;
  return (a._range || 5) <= 10;
};
/* attack roll; returns {hit, crit, total, ac} */
/* feature-based advantage: Assassinate (round 1, target hasn't acted) and Vex (weapon mastery) */
Sim.prototype.featureAdv = function (att, tgt, a) {
  if (att.assassinate && this.round === 1 && !tgt.tookTurn) return 'assassinate';
  if (att.vex && (att.vex.any || att.vex.t === tgt.uid)) return 'vex';
  if (att.vowOn && att.buffs.some(b => b.vow && b.mark === tgt.uid)) return 'vow';       // Vow of Enmity
  if (att.buffs.length && att.buffs.some(b => b.markAdv && b.mark === tgt.uid)) return 'mark';   // Precise Hunter (docs/ai-v2.md "Phase 15")
  if (att.buffs.length && att.buffs.some(b => b.advOnce)) return 'once';                        // Moonlight Step: its next attack roll
  if (att.studyOn && att.studyOn.uid === tgt.uid && (att.turnNo || 0) <= att.studyOn.until) return 'study';   // Studied Attacks (Fighter 13): after a miss at it
  if (att.packTactics && this.alliesOf(att).some(o => o !== att && o.onBoard && this.alive(o) && !this.incap(o) && this.dist(o, tgt) <= 5)) return 'pack';
  if (att.advOn && att.advOn.some(k => this.advFits(att, tgt, a, k))) return 'kind';
  return '';
};
/* ext.advOn (docs/ai-v2.md "Fanmade statblocks, round 3"): Advantage on attack rolls against a target that fits every key of one entry */
Sim.prototype.advFits = function (att, tgt, a, k) {
  if (k.melee && a && !this.meleeSwing(att, tgt, a)) return false;
  if (k.hurt && tgt.hp >= tgt.maxHp) return false;
  if (k.below && tgt.hp > tgt.maxHp * k.below / 100) return false;
  if (k.self && att.hp > att.maxHp * k.self / 100) return false;
  if (k.held && tgt.grappledBy !== att.uid) return false;
  if (k.grappled && !tgt.grappledBy) return false;
  if (k.conds) { const c = this.conds(tgt); if (!k.conds.some(x => c.has(x))) return false; }
  if (k.sizes && k.sizes.indexOf(tgt.size || 'Medium') < 0) return false;
  if (k.types && k.types.indexOf(String(tgt.isPC ? 'humanoid' : (tgt.tpl && tgt.tpl.type) || '').toLowerCase()) < 0) return false;
  if (k.ally && !this.alliesOf(att).some(o => o !== att && o.onBoard && this.alive(o) && !this.incap(o) && this.dist(o, tgt) <= k.ally)) return false;
  if (k.alone && this.alliesOf(tgt).some(o => o !== tgt && o.onBoard && this.alive(o) && this.dist(o, tgt) <= k.alone)) return false;
  if (k.crowd && !this.alliesOf(tgt).some(o => o !== tgt && o.onBoard && this.alive(o) && this.dist(o, tgt) <= k.crowd)) return false;
  return true;
};
Sim.prototype.attackRoll = function (att, tgt, a, opt) {
  opt = opt || {};
  const tc = this.conds(tgt), atc = this.conds(att);
  // unseen attackers and targets (2024; docs/ai-v2.md "Phase 10"): with a light rule in the fight, sight decides (below), not the conditions
  const sightR = !opt.inside && this.sightOn();
  // could the target not see the attacker (srcUnseen, docs/custom-mechanics.md G)? Read before the roll gives it away; only for a target that has damage traits
  const unseen = tgt.traits && tgt.traits.onDamaged && !opt.inside ? this.tUnseen(tgt, att, {}) : false;
  if (sightR) { atc.delete('Blinded'); atc.delete('Invisible'); tc.delete('Invisible'); tc.delete('Blinded'); }
  else if (att.blindsight) { atc.delete('Blinded'); tc.delete('Invisible'); }
  if (opt.inside) atc.add('Blinded');
  if (atc.has('Frightened') && !this.fearSeen(att)) atc.delete('Frightened');     // its fear needs the source in sight
  const fa = opt.inside ? '' : this.featureAdv(att, tgt, a);
  if (fa === 'vex') att.vex = null;   // Vex is spent on the next attack against that creature
  if (fa === 'once') this.dropBuffs(att, b => b.advOnce);
  if (fa === 'study') att.studyOn = null;
  let adv = ADV_TARGET.some(x => tc.has(x)) || ADV_SELF.some(x => atc.has(x)) || !!fa;
  let dis = DIS_TARGET.some(x => tc.has(x)) || DIS_SELF.some(x => atc.has(x));
  if (tc.has('Prone') && !opt.inside) { if (this.dist(att, tgt) <= 5) adv = true; else dis = true; }      // prone: easy up close, hard from afar
  if (!opt.inside) { if (att.sqN) dis = true; if (tgt.sqN) adv = true; }       // squeezing through a gap (docs/ai-v2.md "Squeezing")
  if (sightR) { if (!this.sees(att, tgt)) dis = true; if (!this.sees(tgt, att)) adv = true; }
  if (att.sunSens && !opt.inside && this.lightOn(att.x, att.y, att.n) >= att.sunSens) dis = true;      // Sunlight Sensitivity (3), Light Sensitivity (2: bright)
  // ranged attack with any enemy (that can see you and isn't incapacitated) within 5 ft
  if (opt.oa && (tgt.oaDis || (tgt.buffs.length && liveBuffs(tgt).some(b => b.oaDis)))) dis = true;     // Speedy, Boots of Speed: opportunity attacks against it
  // Mounted Combatant: Advantage in melee against an unmounted creature smaller than the mount
  if (att.mountedAdv && att.mountedOn && (a._range || 5) <= 10 && !tgt.mountedOn && this.byId[att.mountedOn] && (tgt.footN || tgt.n) < this.byId[att.mountedOn].n) adv = true;
  if (!opt.inside && !this.meleeSwing(att, tgt, a) && !att.closeShot && !(a.ext && a.ext.closeShot) && this.enemiesOf(att).some(e => e.onBoard && this.alive(e) && !this.incap(e) && this.dist(e, att) <= 5 && (sightR ? this.sees(e, att) : !this.isHidden(att)))) dis = true;
  const tw = att.traits ? this.tSwing(att, a) : null;       // this swing's trait effects (Aimed Shot, Call the Shot)
  if (tw && tw.advantage) adv = true;
  const nA = this.tNear && this.tNear.nearAttack && !opt.inside ? this.tNearRun('nearAttack', att, { a, vs: tgt }) : null;     // an aura on attack rolls
  if (nA) { if (nA.advantage) adv = true; if (nA.disadvantage) dis = true; }
  if (tgt.spellWard && tgt.spellWard.atkDis && spellAttack(a)) dis = true;       // "any creature that makes a spell attack against it has disadvantage"
  if (att.protBy && !opt.inside) { const ph = this.protBy(att); if (ph && ph !== tgt) dis = true; }     // Ancestral Protectors
  // long range: past the normal range, Disadvantage, unless a trait of the swing takes it away (Sharpshooter; docs/ai-v2.md "Long range and the next turn's attack")
  const far = !!(a._near && !opt.inside && this.dist(att, tgt) > a._near);
  if (far && !(tw && tw.noLong)) dis = true;
  // Phase 11 (docs/ai-v2.md): Grappled (2024) gives Disadvantage on attack rolls against anyone but the grappler; a statblock's "with Advantage
  // if the target is Grappled by it" (ext.advGrappled); Help: the next attack roll by one of the helper's allies against it has Advantage
  if (!opt.inside) {
    if (att.grappledBy && att.grappledBy !== tgt.uid) dis = true;
    if (a.ext && a.ext.advGrappled && tgt.grappledBy === att.uid) adv = true;
    if (att.attachedTo === tgt.uid && att.attach && att.attach.adv) adv = true;      // attached (attachOn): Advantage on its target
    if (tgt.helped && this.helpOn(tgt, att)) { adv = true; tgt.helped = null; }
  }
  for (const b of att.buffs) if (b.duel && b.src !== tgt.uid) dis = true;          // Compelled Duel
  // a held attack's Advantage (or the coin's Disadvantage instead), a coin's attack "with advantage" (heldShot, coinAttack; docs/ai-v2.md "Violana Minuzzi")
  if (opt.advX) adv = true;
  if (opt.disX) dis = true;
  let pen = 0;          // Blade Ward, Protection from Evil and Good (Phase 12)
  for (const b of liveBuffs(tgt)) {
    if (b.atkPen && !opt.inside) pen += rollDice(b.atkPen, this.R, false);
    if (b.guardTypes && !att.isPC && b.guardTypes.indexOf(String((att.tpl && att.tpl.type) || '').toLowerCase()) >= 0) dis = true;
  }
  if (adv && tgt.elusive && !this.incap(tgt)) adv = false;                         // Elusive (Rogue 18)
  // Brutal Strike (Barbarian 9, docs/ai-v2.md "Phase 15"): with Reckless Attack up, the Advantage of one melee attack a turn given up for the extra dice
  // (and a 15 ft push) on a hit, when the hit chance without it times the damage with the dice beats the chance with it times the plain damage
  let brutal = false;
  if (att.brutal && adv && !dis && !opt.inside && !opt.oa && !opt.counter && this.current === att && att.brutalSeq !== this.turnSeq && !a._spell && !a.useSaves && (a._range || 5) <= 10 && atc.has('Attacks and is attacked with Advantage')) {
    const p = Math.min(0.95, Math.max(0.05, (21 + Number(avgDice(a.toHit)) - this.kAc(att, tgt)) / 20)), pa = 1 - (1 - p) * (1 - p);
    const D = avgDice((a.ext && a.ext.wtDpr) || a.dpr), B = avgDice(att.brutal.dice) * (att.v2P ? att.v2P.react.brutal : 1);
    if (p * (D + B) > pa * D) { adv = false; brutal = true; att.brutalSeq = this.turnSeq; }
  }
  // Warding Flare (Light Domain): a reaction, Disadvantage on an attack against it from within 30 ft
  if (tgt.flare && !dis && !opt.inside && tgt.reaction && !this.incap(tgt) && (tgt.uses.get('res:' + tgt.flare) || 0) > 0 && this.dist(att, tgt) <= 30) {
    tgt.reaction = false; tgt.uses.set('res:' + tgt.flare, tgt.uses.get('res:' + tgt.flare) - 1); dis = true;
    this.ev('react', `${tgt.name} flares light in ${att.name}'s eyes (Warding Flare)`, { uid: tgt.uid, target: att.uid });
    if (tgt.flareTemp) this.heal(tgt, tgt, rollDice(tgt.flareTemp, this.R, false), true);      // Improved Warding Flare
  }
  // Trance of Order: no Advantage against it. Restore Balance (Clockwork): a reaction that takes an attacker's Advantage away, within 60 ft
  if (adv && tgt.buffs.length && tgt.buffs.some(b => b.noAdv)) adv = false;
  if (adv && !dis && !opt.inside) {
    for (const o of this.enemiesOf(att)) {
      if (!o.restore || !o.onBoard || !o.reaction || !this.alive(o) || this.incap(o) || this.dist(o, att) > 60 || !((o.uses.get('res:' + o.restore) || 0) > 0)) continue;
      o.reaction = false; o.uses.set('res:' + o.restore, o.uses.get('res:' + o.restore) - 1); adv = false;
      this.ev('react', `${o.name} restores balance: ${att.name}'s Advantage is gone`, { uid: o.uid, target: att.uid });
      break;
    }
  }
  let r = this.d20(adv, dis, att.elvenAccuracy, att, 'attack');
  const toHit =Number(avgDice(a.toHit)) + this.sumBuff(att, 'toHit', true) + (nA ? nA.bonus : 0) + (this.leadN && !opt.inside ? this.leadRoll(att) : 0) - this.exhPen(att) - pen - (att.gear ? this.gearPen(att, a) : 0)   // a corroded weapon
    - (att.drained ? this.drainAtk(att, a) : 0) + (att.nextHit && !opt.inside ? this.nextHitRoll(att, tgt) : 0);   // a lowered score, a bonus given for its next attack roll (core.js)
  let ac = this.ac(tgt) + (tw && tw.ignoreCover ? 0 : this.coverAC(att, tgt));
  if (r < 10 && att.buffs.length && att.buffs.some(b => b.d20Min)) r = 10;                       // Trance of Order
  if (this.anyPortent && !opt.inside) {          // Portent: a die that turns the roll its side's way, when the roll is unlikely to do it alone
    const need = ac - toHit;
    const die = this.portentPick(att, d => d >= need, (21 - need) / 20) || this.portentPick(tgt, d => d < need, (need - 1) / 20);
    if (die) r = die;
  }
  let total = r + toHit;
  let hit = r === 20 || (r !== 1 && total >= ac);
  let crit = r === 20 || (hit && !a._spell && r >= critOf(att, a));
  if (tw && tw.autoHit) { hit = true; opt = Object.assign({}, opt, { noReact: true }); }    // no roll to change: no Shield, no Push Your Luck
  if (tw && tw.autoCrit && hit) crit = true;
  if (r !== 20 && r !== 1 && !opt.inside && !(tw && tw.autoHit)) this.learnAC(att, tgt, total + this.exhPen(att) - this.sumBuff(tgt, 'ac', false) - this.coverAC(att, tgt), hit);
  if (!(tw && tw.autoHit)) this.learnAtk(att, tgt, ac, r !== 20 && r !== 1 && !adv && !dis, hit);
  // reactions on the target's side (docs/ai-v2.md, "Reactions as a layer"): every creature scores its own
  const S = { att, tgt, a, r, d: r, toHit, total, hit, crit, ac, adv, dis };
  // Push Your Luck: its own miss, rerolled for a price in hit points (v2 decides)
  if (!hit && att.pushLuck && !opt.noReact && this.pushLuckTry(S)) { r = S.d; total = S.total; hit = S.hit; crit = S.hit && (S.d === 20 || (!a._spell && S.d >= critOf(att, a))); }
  // Stroke of Luck (Rogue 20): its own miss becomes a hit, spent on a swing that carries most of its turn's damage (react.stroke)
  if (!hit && att.strokeLuck && !opt.noReact && !opt.inside && (att.uses.get('res:' + att.strokeLuck) || 0) > 0 && att.v2P &&
      avgDice(a.dpr || 0) >= att.v2P.react.stroke * Math.max(1, att.dpr)) {
    att.uses.set('res:' + att.strokeLuck, att.uses.get('res:' + att.strokeLuck) - 1);
    hit = true; total = Math.max(total, ac); S.hit = true; S.total = total;
    this.ev('react', `${att.name} uses Stroke of Luck: the miss becomes a hit`, { uid: att.uid, target: tgt.uid });
  }
  // Boon of Combat Prowess (once until the start of its next turn), Living Legend's Unerring Strike (a weapon attack, once a turn)
  // (docs/ai-v2.md "Phase 15"): a miss becomes a hit
  if (!hit && !opt.inside && ((att.prowess && !att.prowessUsed) ||
      (att.prowessSeq !== this.turnSeq && att.buffs.length && !a._spell && !a.useSaves && !(a.ext && a.ext.innateSpell) && att.buffs.some(b => b.missToHit)))) {
    if (att.prowess && !att.prowessUsed) att.prowessUsed = true; else att.prowessSeq = this.turnSeq;
    hit = true; total = Math.max(total, ac); S.hit = true; S.total = total;
    this.ev('react', `${att.name}'s miss becomes a hit (${att.prowess ? 'Combat Prowess' : 'Living Legend'})`, { uid: att.uid, target: tgt.uid });
  }
  // Heroic Warrior (Champion 10): its Heroic Inspiration, back at the start of each of its turns, rerolls its own missed attack roll
  if (!hit && att.heroicW && !opt.inside && (att.uses.get('__hero') || 0) > 0) {
    att.uses.set('__hero', 0);
    const was = Math.round(total);
    r = this.d20(adv, dis, att.elvenAccuracy, att, 'attack');
    total = r + toHit; hit = r === 20 || (r !== 1 && total >= ac); crit = r === 20 || (hit && !a._spell && r >= critOf(att, a));
    Object.assign(S, { r, d: r, total, hit, crit });
    this.ev('react', `${att.name} spends Heroic Inspiration: the attack roll ${was} rerolls to ${Math.round(total)} vs AC ${Math.round(ac)}${hit ? ', a hit' : ''}`, { uid: att.uid, target: tgt.uid });
  }
  // after the roll (docs/ai-v2.md "2024 coverage"): a near miss raised by Precision Attack's die or Guided Strike's +10 (ext.toHitBoost: one, when it
  // is likely to be enough), and a narrow hit lowered by a bard's Cutting Words (ext.cutting, its reaction and one Bardic Inspiration)
  if (!hit && r !== 1 && !opt.inside && !opt.noReact && att.toHitBoost) {
    for (const b of att.toHitBoost) {
      const sides = b.die ? +String(b.die).slice(1) : 0, most = b.flat || sides, need = ac - total;
      const key = b.act ? (att.actions.find(x => x.name === b.act) || {}).id : 'res:' + b.res;          // b.act: that action's own uses (Peerless Skill's Bardic Inspiration)
      if (need > (b.flat || Math.ceil(sides / 2) + 1) || need > most || !((att.uses.get(key) || 0) > 0)) continue;
      att.uses.set(key, att.uses.get(key) - 1);
      total += b.flat || this.R.d(sides); hit = total >= ac; S.total = total; S.hit = hit;
      this.ev('react', `${att.name} uses ${b.name}: ${Math.round(total)} vs AC ${Math.round(ac)}${hit ? ', a hit' : ''}`, { uid: att.uid, target: tgt.uid });
      break;
    }
  }
  if (hit && !crit && !opt.noReact && !opt.inside) {
    for (const o of this.enemiesOf(att)) {
      if (!o.cutting || !o.onBoard || !o.reaction || !this.alive(o) || this.incap(o) || this.dist(o, att) > (o.cutting.range || 60)) continue;
      if (o.cutting.omen && o.omen !== o.cutting.omen) continue;            // Cosmic Omen's Woe (docs/ai-v2.md "Phase 13b as built"): only on a Woe day
      const bi = o.cutting.res ? null : o.actions.find(x => x.name === 'Bardic Inspiration'), sides = +String(o.cutting.die).slice(1);
      const key = o.cutting.res ? 'res:' + o.cutting.res : bi && bi.id;          // res: a pool instead (Bend Luck's Sorcery Point)
      if (!key || !((o.uses.get(key) || 0) > 0) || total - ac >= Math.ceil(sides / 2)) continue;
      o.reaction = false; o.uses.set(key, o.uses.get(key) - 1);
      total -= this.R.d(sides); hit = total >= ac; S.total = total; S.hit = hit;
      this.ev('react', `${o.name} uses ${o.cutting.name || 'Cutting Words'} on ${att.name}: ${Math.round(total)} vs AC ${Math.round(ac)}${hit ? '' : ', a miss'}`, { uid: o.uid, target: att.uid });
      break;
    }
  }
  if (hit && !opt.noReact) {
    this.reactHitV2(S, opt);
    total = S.total; hit = S.hit; crit = S.crit; ac = S.ac;
  }
  // Unbreakable Majesty (Glamour): the first hit each turn is a Charisma save for the attacker, or it misses
  if (hit && !opt.inside && tgt.buffs.length && att.majSeq !== this.turnSeq) {
    const mj = tgt.buffs.find(b => b.majesty);
    if (mj) {
      att.majSeq = this.turnSeq;
      if (!this.saveRoll(att, mj.majesty, tgt, 'cha', { magic: true }).success) { hit = false; crit = false; this.ev('react', `${tgt.name}'s majesty turns ${att.name}'s hit aside`, { uid: tgt.uid, target: att.uid }); }
    }
  }
  // Mirror Image: each duplicate left gives a d6; any 3+ means a duplicate took the hit instead
  let mirror = false;
  if (hit && !opt.inside) {
    const mb = tgt.buffs.find(b => b.mirror > 0);
    if (mb && !att.blindsight && !(sightR ? !this.sees(att, tgt) : atc.has('Blinded'))) {
      let fooled = false;
      for (let i = 0; i < mb.mirror; i++) if (this.R.d(6) >= 3) fooled = true;
      if (fooled) { mb.mirror--; hit = false; crit = false; mirror = true; this.ev('react', `${att.name} strikes one of ${tgt.name}'s mirror images (${mb.mirror} left)`, { uid: tgt.uid }); if (!mb.mirror) tgt.buffs = tgt.buffs.filter(b => b !== mb); }
    }
  }
  // Paralyzed / unconscious targets within 5 ft take a critical hit
  if (hit && this.dist(att, tgt) <= 5 && !opt.inside && (tc.has('Paralyzed') || tc.has('Unconscious'))) crit = true;
  if (tgt.critProof) crit = false;            // "any critical hit against it becomes a normal hit" (docs/ai-v2.md "Fanmade statblocks, round 3")
  // attack-scoped buffs are spent
  this.dropBuffs(att, b => b.expiry === 'until next attack made' || b.expiry === 'hide');
  if (att.buffs.length && att.buffs.some(b => b.breakOnAct)) this.breakInvis(att, 'attacks');
  let coinHit = null;   // a coin's buff (ext.coin) is spent by the roll; the extra damage it carries is added by attackOnce on a hit
  if (att.buffs.some(b => b.expiry === 'next attack roll')) { coinHit = att.buffs.filter(b => b.expiry === 'next attack roll' && b.hitDmg); if (!coinHit.length) coinHit = null; this.dropBuffs(att, b => b.expiry === 'next attack roll'); }
  this.dropBuffs(tgt, b => b.expiry === 'until next attack taken');
  return { hit, crit, total: Math.round(total * 10) / 10, ac: Math.round(ac * 10) / 10, roll: r, adv: adv && !dis, dis: dis && !adv, mirror, fa, coinHit,
           auto: !!(tw && tw.autoHit), ignoreRes: !!(tw && tw.ignoreResistance), brutal, unseen, far };
};
})(typeof window !== 'undefined' ? window : globalThis);
