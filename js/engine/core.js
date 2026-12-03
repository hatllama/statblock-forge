/* TACTICAL ENGINE, part 5: the rules (file list and how the parts share names: js/engine/base.js).
   The event log and unit state, buffs & conditions, uses and pools, target selection, carrying out a move,
   rolling (d20, saveRoll, attackRoll), damage/healing/death, damage zones, reactions on taking damage, triggers,
   executing actions (resolveAttackAction, doAction). Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { parseDice, rollDice, avgDice, rollDiceFx, isAttackAction, typeOk, diceOnly, INCAP, DANGER_CONDS, ADV_TARGET, ADV_SELF, DIS_TARGET, DIS_SELF, sizeIdx, listOf, damageMultFor, bestTypeFor, isHpPool, freqKind, Sim, isHideAction, gapAxis, otherTeam, TRAIT_NEAR, tTypeShare, concSpell, makeUnit, summonTemplate, AI_BASE, areaSpec, sneakLess, rageBonus, HAZARDS, FIRE } = ENG;

Sim.prototype.ev = function (kind, text, data) {
  if (!this.record) return;
  const e = Object.assign({ kind, text, round: this.round }, data || {});
  e.state = this.diffState();
  this.events.push(e);
};
Sim.prototype.mark = function () { return this.events.length; };
Sim.prototype.hoist = function (at) {
  if (!this.record || this.events.length - 1 <= at) return;
  const e = this.events.pop();
  // the state change it caused was captured by the later events; keep the line itself first
  this.events.splice(at, 0, Object.assign(e, { state: {} }));
};
Sim.prototype.unitState = function (u) {
  return { x: u.x, y: u.y, hp: Math.round(u.hp * 10) / 10, maxHp: u.maxHp0 !== undefined && u.maxHp !== u.maxHp0 ? u.maxHp : undefined, temp: u.temp, onBoard: u.onBoard, dead: !!u.dead, down: u.hp <= 0 && !u.dead,
           conds: Array.from(this.conds(u)).sort(), stable: u.stable, ds: u.deathS, df: u.deathF,
           grappledBy: u.grappledBy, swallowedBy: u.swallowedBy,
           slots: u.slots ? u.slots.map((n, i) => n + '/' + u.slotsMax[i]).slice(0, u.slotsMax.reduce((m, n, i) => n ? i + 1 : m, 0)).join(' ') : undefined,
           conc: u.concentrating ? ((u.actions.find(a => a.id === u.concentrating) || {}).name || 'a spell') : undefined,
           alt: u.fly || u.alt ? (u.alt || 0) * 5 : undefined,
           // for the token inspector: what's on it, what it has left
           ac: this.ac(u), ground: this.T.anyH ? this.T.h[u.x + u.y * this.W] * 5 : 0,
           buffs: u.buffs.length ? u.buffs.map(b => this.buffInfo(u, b)) : undefined,
           uses: this.usesInfo(u),
           react: u.reaction ? undefined : false,
           leg: u.hasLegendary ? u.legendaryLeft + '/' + u.legendaryMax : undefined,
           legRes: u.legResMax ? u.uses.get('__legres') + '/' + u.legResMax : undefined,
           luck: u.luckMax ? u.uses.get('__luck') + '/' + u.luckMax : undefined,
           fled: u.fled || undefined, away: u.removed ? u.removed.kind : undefined };
};
/* one line per effect on a creature: [name, what it does, how long, who put it there] */
const EXPIRY_TEXT = { 'entire encounter': 'the whole fight', '1 round': 'until its maker\'s next turn', lair: 'until initiative count 20 next round', 'until next attack made': 'until its next attack', 'next attack roll': 'until its next attack roll', 'until next attack taken': 'until it is next attacked',
  'until it stands up': 'until it stands (half its speed)', 'repeat the save each round': 'save each turn to end', hide: 'until it attacks or moves into view' };
Sim.prototype.buffInfo = function (u, b) {
  const d = b.data || {}, bits = [];
  const sign = v => (typeof v === 'number' && v >= 0 ? '+' : (typeof v === 'string' && !/^[-+]/.test(v) ? '+' : '')) + v;
  if (d.condition && b.expiry !== 'hide') bits.push(d.condition);
  if (d.ac) bits.push(sign(d.ac) + ' AC');
  if (d.toHit) bits.push(sign(d.toHit) + ' to hit');
  if (d.save) bits.push(sign(d.save) + ' to saves');
  if (d.damage) bits.push(sign(d.damage) + ' damage');
  if (d.damageReduction) bits.push('−' + d.damageReduction + ' damage taken');
  if (typeof d.damageMultiplier === 'number' && d.damageMultiplier !== 1) bits.push('×' + d.damageMultiplier + ' damage');
  if (typeof d.damageTakenMultiplier === 'number' && d.damageTakenMultiplier !== 1) bits.push('×' + d.damageTakenMultiplier + ' damage taken');
  if (b.resist) bits.push('resists ' + b.resist.join(', '));
  if (b.speedBonus) bits.push(sign(b.speedBonus) + ' ft speed');
  if (b.speedMult !== undefined) bits.push('speed ×' + b.speedMult);
  if (b.mirror) bits.push(b.mirror + ' images');
  if (b.loseAction) bits.push('loses its action');
  if (b.expiry === 'hide') bits.push('hidden');
  const src = b.src && b.src !== u.uid ? (this.units.find(o => o.uid === b.src) || {}).name : '';
  return [b.name, bits.join(', '), EXPIRY_TEXT[b.expiry] || b.expiry || '', src || ''];
};
/* limited uses left: "Rage 2/3", recharges, once-a-fight features */
Sim.prototype.usesInfo = function (u) {
  const out = [];
  if (u.resMax) for (const k in u.resMax) out.push(`${k} ${u.uses.get('res:' + k) || 0}/${u.resMax[k].uses}`);
  if (u.indomitable) out.push(`Indomitable ${u.uses.get('__indom') || 0}/${u.indomitable.uses}`);
  for (const a of u.surges || []) { const k = freqKind(a.freq); if (k !== 'at will') out.push(`${a.name} ${u.uses.get(a.id) || 0}/${a.freq.uses || 1}`); }
  for (const a of u.actions) {
    if (a._spell) continue;
    const k = freqKind(a.freq);
    if (a.ext && a.ext.pool) out.push(`${a.name} ${u.uses.get(a.id)}/${a.ext.pool.dice || 1}`);
    else if (k === 'sr' || k === 'lr' || k === '1/day') out.push(`${a.name} ${u.uses.get(a.id) || 0}/${k === '1/day' ? 1 : (a.freq.uses || 1)}${k === 'sr' ? ' (short rest)' : ''}`);
    else if (k === '1/fight') out.push(`${a.name} ${u.fightUses.get(a.id) ? 'used' : 'ready'}`);
    else if (k === 'recharge') out.push(`${a.name} ${u.recharge.get(a.id) === false ? 'recharging' : 'ready'}`);
  }
  return out.length ? out : undefined;
};
Sim.prototype.diffState = function () {
  const out = {};
  for (const u of this.units) {
    const s = this.unitState(u);
    const k = JSON.stringify(s);
    if (this._last[u.uid] !== k) { this._last[u.uid] = k; out[u.uid] = s; }
  }
  return out;
};

/* ----- buffs & conditions ----- */
Sim.prototype.conds = function (u) {
  const s = new Set();
  for (const b of u.buffs) { if (b.data.condition) s.add(b.data.condition); if (b.also) for (const c of b.also) s.add(c); }     // also: a spell's further conditions
  if (!u.dead && u.hp <= 0 && u.isPC) s.add('Unconscious');
  if (u.grappledBy && u.grappleInfo && u.grappleInfo.restrains) s.add('Restrained');
  if (u.swallowedBy) { s.add('Blinded'); s.add('Restrained'); }
  if (this.auraImm && s.size) for (const c of this.auraImmuneOf(u)) s.delete(c);     // Aura of Courage (docs/ai-v2.md "Phase 9")
  return s;
};
/* the conditions an ally's aura keeps off u (ext.auraImmune: { conds, within }, the holder able to act); this.auraImm is null when nobody has one */
Sim.prototype.auraImmuneOf = function (u) {
  let out = [];
  for (const h of this.auraImm) if (h.team === u.team && !h.dead && h.hp > 0 && h.onBoard && u.onBoard && (h === u || this.dist(h, u) <= h.auraImmune.within) && !h.buffs.some(b => INCAP.indexOf(b.data.condition) >= 0)) out = out.concat(h.auraImmune.conds);
  return out;
};
/* Ancestral Protectors: the creature it marked (t.protBy) has Disadvantage on attacks at anyone else, and they resist its damage, until the holder's next turn */
Sim.prototype.protBy = function (u) {
  const p = u.protBy, h = p && this.byId[p.uid];
  return h && !h.dead && h.hp > 0 && (h.turnNo || 0) === p.turn ? h : null;
};
Sim.prototype.has = function (u, list) { const c = this.conds(u); return list.some(x => c.has(x)); };
Sim.prototype.incap = function (u) { return u.dead || this.has(u, INCAP); };
/* Charmed (2024): u can't attack t, nor aim a harmful ability at it, when t is the creature that charmed it (docs/ai-v2.md "Phase 8") */
Sim.prototype.charmedBy = function (u, t) {
  if (!t) return false;
  for (const b of u.buffs) if (b.data.condition === 'Charmed' && b.src === t.uid) return true;
  return false;
};
/* Frightened (2024): the units u fears. `list` are live sources; `loose` is true when some Frightened buff has no source to check (its own, gone or unknown) */
Sim.prototype.fearOf = function (u) {
  let list = null, loose = false;
  if (!u.buffs) return null;
  if (this.auraImm && this.auraImmuneOf(u).indexOf('Frightened') >= 0) return null;     // Aura of Courage
  for (const b of u.buffs) if (b.data.condition === 'Frightened') {
    const s = b.src !== u.uid ? this.byId[b.src] : null;
    if (s && !s.dead && s.hp > 0) (list = list || []).push(s); else loose = true;
  }
  return list || loose ? { list: list || [], loose } : null;
};
/* the Disadvantage of being Frightened applies only while the source is in sight (or when no source is known) */
Sim.prototype.fearSeen = function (u) {
  const f = this.fearOf(u);
  if (!f) return false;
  return f.loose || f.list.some(s => !s.onBoard || this.losU(s, u));
};
/* a creature's d20 Test penalty from Exhaustion (2024: −2 per level) */
Sim.prototype.exhPen = function (u) { return 2 * (u.exh || 0); };
Sim.prototype.sumBuff = function (u, field, roll, vs) {
  let t = 0;
  for (const b of u.buffs) if (b.data[field] !== undefined && b.data[field] !== '' && !(field === 'damage' && 'mark' in b && (!vs || b.mark !== vs.uid))) t += roll ? rollDice(b.data[field], this.R, false) : avgDice(b.data[field]);   // a mark's damage is for its creature only
  return t;
};
/* Hunter's Mark / Hex (ext.mark, docs/ai-v2.md "Phase 8", 3): a mark whose creature is gone is loose, and its action moves it for free */
Sim.prototype.markLoose = function (u, a) {
  if (!(a.ext && a.ext.mark)) return false;
  const b = u.buffs.find(x => x.id === a.id && x.src === u.uid && 'mark' in x);
  if (!b) return false;
  const m = b.mark ? this.byId[b.mark] : null;
  return !m || m.dead || !m.onBoard || m.hp <= 0;
};
/* who a mark would go on: the foe in range it pays on most (how long it lives, × `far` when it is out of reach this turn); { t, life } or null */
Sim.prototype.markPick = function (u, a, ctx) {
  const range = Math.max(5, (a.ext.mark && a.ext.mark.range) || 90), W = AI_BASE.mark;
  const c = ctx || this.v2Ctx(u, this.speedOf(u));
  const reach = (c.main ? Math.max(5, c.main.a._range || 5) : 5) + this.speedOf(u);
  const pace = Math.max(4, c.focusDpr), R = Math.max(1, c.rounds);
  let best = null;
  for (const e of c.foes) {
    if (!e.onBoard || e.hp <= 0 || this.dist(u, e) > range || this.charmedBy(u, e)) continue;
    const life = Math.min(R, this.kHp(u, e) / pace + 0.5), v = life * (this.dist(u, e) <= reach ? 1 : W.far);
    if (!best || v > best.v) best = { t: e, life, v };
  }
  if (!best) return null;
  const others = c.foes.filter(e => e !== best.t).length;
  best.rounds = Math.min(R, best.life) + (others ? Math.max(0, R - best.life) * W.move : 0);
  return best;
};
Sim.prototype.multBuff = function (u, field) {
  let t = 1;
  for (const b of u.buffs) if (typeof b.data[field] === 'number') t *= b.data[field];
  return t;
};
Sim.prototype.ac = function (u) {
  let ac = u.baseAC + this.sumBuff(u, 'ac', false);
  for (const b of u.buffs) if (b.acMin > ac) ac = b.acMin;          // Barkskin
  return ac;
};
/* the weapon attack an extra swing makes: its best at-will one */
Sim.prototype.swingAction = function (u) {
  let best = null, bv = 0;
  for (const a of u.actions) {
    if (a.actionSlot !== 0 || a.type !== 'atk' || a.useSaves || a._spell || a.man || a.freq && a.freq !== 'at will') continue;
    const v = avgDice((a.ext && a.ext.wtDpr) || a.dpr);
    if (v > bv) { bv = v; best = a; }
  }
  return best;
};
/* a smite's rider (ext.smite.rider, docs/ai-v2.md "Phase 12"): a save keeps off the condition and push; a burn (rider.dot) lasts until rider.repeat saves */
Sim.prototype.smiteRider = function (u, t, s, sd) {
  const R = sd.rider;
  if (!R || t.dead || !t.onBoard) return;
  const dc = +sd.dc || 13;
  if (R.save) {
    this._saveCond = R.condition || null;
    const sv = this.saveRoll(t, dc, u, R.save, { magic: true });
    this._saveCond = null;
    if (sv.success) { this.ev('save', `${t.name} resists ${s.name} (${sv.total} vs DC ${dc})`, { uid: t.uid }); return; }
  }
  if (R.push) this.push(u, t, R.push);
  if (R.burst) this.burstAt(u, t, R.burst, s.name, dc, s._spell && u.castLevel ? u.castLevel - s._spell.level : 0);
  const prone = R.condition === 'Prone';
  if (R.condition || R.dot) {
    this.addBuff(t, u, { id: s.id, name: s.name, ext: prone ? { prone: true } : {} }, { duration: R.until || 'repeat the save each round', condition: prone ? 'Is attacked with Advantage' : R.condition },
      Object.assign({ dc, saveAbility: R.repeat || R.save }, R.dot ? { dot: R.dot } : {}));
    this.ev('effect', `${t.name} is affected by ${s.name}${R.condition ? ': ' + R.condition : ''}`, { uid: t.uid });
  }
};
/* Dispel Magic and the restorations (ext.cure): the buffs a foe put on t that this would take off it */
Sim.prototype.curable = function (a, t) {
  const x = a.ext || {};
  return t.buffs.filter(b => {
    const src = this.byId[b.src];
    if (!src || src.team === t.team) return false;
    return x.dispel ? !!b.magic : (x.cure || []).indexOf(b.data.condition) >= 0;
  });
};
Sim.prototype.cureCast = function (u, a, t) {
  let list = this.curable(a, t);
  if (a.ext.dispel) {          // a spell above the slot's level: an ability check, DC 10 + its level
    const L = u.castLevel || 3, mod = Math.max(0, ((u.tpl.ext && +u.tpl.ext.heroism) || 0));
    list = list.filter(b => {
      const src = this.byId[b.src], lv = src && src.concentrating === b.id ? src.concLevel || 0 : 0;
      return lv <= L || this.d20(false, false, false, u, 'check') + 3 + mod >= 10 + lv;
    });
  }
  if (!a.ext.dispel) list = list.slice(0, 1);          // a restoration ends one condition
  if (!list.length) { this.ev('buff', `${u.name}: ${a.name} on ${t.name} ends nothing`, { uid: u.uid, target: t.uid }); return; }
  this.dropBuffs(t, b => list.indexOf(b) >= 0);
  for (const b of list) {
    const src = this.byId[b.src];
    if (src && src.concentrating === b.id && !this.units.some(o => o.buffs.some(x => x.src === b.src && x.id === b.id))) this.endConcentration(src, 'dispelled');
  }
  this.ev('buff', `${u.name}: ${a.name} frees ${t.name} (${list.map(b => b.name).join(', ')})`, { uid: u.uid, target: t.uid });
};
Sim.prototype.addBuff = function (holder, src, action, data, extra) {
  // Exhaustion (2024): levels on the creature, not a buff (docs/ai-v2.md "Phase 8"); level 6 is death
  const exN = data && holder !== src ? (data.exhaustion || (data.condition === 'Exhausted' && action.ext && action.ext.exhaust) || 0) : 0;     // the export says Exhausted; ext.exhaust says how many levels
  if (exN) {
    if (holder.condImmune && holder.condImmune.indexOf('exhaustion') >= 0) { if (this.record) this.ev('effect', `${holder.name} is immune to exhaustion`, { uid: holder.uid }); return { id: action.id, name: action.name, data: {}, immune: true }; }
    holder.exh = Math.min(6, (holder.exh || 0) + exN);
    this.ev('effect', `${holder.name} gains ${exN} level${exN > 1 ? 's' : ''} of exhaustion (now ${holder.exh})`, { uid: holder.uid });
    if (holder.exh >= 6 && !holder.dead) this.kill(holder, src, 'exhaustion');
    return { id: action.id, name: action.name, data: {}, exhaust: true };
  }
  // Charmed: the export plays it as Incapacitated; here it is its own condition whose source is the charmer (ext.charm)
  if (data && data.condition === 'Incapacitated' && action.ext && action.ext.charm && holder !== src) data = Object.assign({}, data, { condition: 'Charmed' });
  // knocked Prone (a rider, a mastery): the export says "Is attacked with Advantage"; here it is the real Prone, until it stands up (ext.prone)
  if (data && data.condition === 'Is attacked with Advantage' && action.ext && action.ext.prone && holder !== src) {
    if (this.has(holder, ['Prone'])) return { id: action.id, name: action.name, data: {}, already: true };
    data = Object.assign({}, data, { condition: 'Prone', duration: 'until it stands up' });
  }
  if (data && data.condition && holder !== src && holder.condImmune && holder.condImmune.indexOf(String(data.condition).toLowerCase()) >= 0) {
    (holder.seenImmune = holder.seenImmune || []).push(String(data.condition).toLowerCase());
    if (this.record) this.ev('effect', `${holder.name} is immune to being ${String(data.condition).toLowerCase()}`, { uid: holder.uid });
    return { id: action.id, name: action.name, data: {}, immune: true };
  }
  if (data && data.condition === 'Frightened' && holder.buffs.some(b => b.heroism)) return { id: action.id, name: action.name, data: {}, immune: true };     // Heroism
  // mounts (Phase 11, 2024): a rider knocked Prone keeps its seat on a DC 10 Dexterity save (and is not Prone), else falls off;
  // a mount knocked Prone throws its rider (its Reaction lands it on its feet)
  if (this.anyMount && data && data.condition === 'Prone') {
    if (holder.mountedOn) { if (this.saveRoll(holder, 10, null, 'dex').success) { if (this.record) this.ev('effect', `${holder.name} keeps its seat`, { uid: holder.uid }); return { id: action.id, name: action.name, data: {}, already: true }; } this.dismount(holder, 'knocked from the saddle', false); }
    else if (holder.rider) this.mountDown(holder, 'its mount is knocked prone');
  }
  if (data && data.condition && src.team && holder !== src) this.learnCond(src, holder, data.condition);
  holder.buffs = holder.buffs.filter(b => !(b.id === action.id && b.src === src.uid));
  const b = { id: action.id, name: action.name || 'effect', src: src.uid, data: Object.assign({}, data), expiry: data.duration };
  const ax = action.ext || {};
  if (typeof ax.speedBonus === 'number') b.speedBonus = ax.speedBonus;          // Bladesong +10 ft, Longstrider…
  if (typeof ax.speedMult === 'number') b.speedMult = ax.speedMult;            // Chain Bolts: speed halved
  if (typeof ax.concBonus === 'number') b.concBonus = ax.concBonus;           // Bladesong adds Int to concentration saves
  if (ax.endsOnIncap) b.endsOnIncap = true;
  if (ax.resist) b.resist = listOf(ax.resist);                                  // Rage: resistance while it lasts
  if (ax.endsOnDamage) b.endsOnDamage = true;
  // Phase 12 spell effects (docs/ai-v2.md "Phase 12")
  if (ax.haste) b.haste = true;
  if (ax.extraSwings) b.extraSwings = ax.extraSwings;          // Swift Quiver
  if (ax.slowed && holder !== src) { b.slowed = true; holder.reaction = false; }
  if (ax.heroism) b.heroism = +ax.heroism || 1;
  if (ax.acMin) b.acMin = ax.acMin;
  if (ax.atkPen) b.atkPen = ax.atkPen;
  if (ax.share && holder !== src) b.share = true;
  if (ax.guardTypes) b.guardTypes = ax.guardTypes.slice();
  if (typeof ax.grantFly === 'number' && holder === src && !concSpell(action)) { holder.fly = Math.max(holder.fly || 0, ax.grantFly); holder.speed = Math.max(holder.speed, ax.grantFly); }
  else if (typeof ax.grantFly === 'number') {     // Fly on another creature (docs/ai-v2.md "Phase 10"): its fly speed goes when the spell does (endConcentration)
    b.flyWas = { fly: holder.fly || 0, speed: holder.speed }; holder.fly = Math.max(holder.fly || 0, ax.grantFly); holder.speed = Math.max(holder.speed, ax.grantFly); holder.hover = holder.hover || 'spell';
  }
  if (ax.breakOnAct) b.breakOnAct = true;          // Invisibility: ends after the holder attacks, deals damage or casts a spell
  if (ax.seeInvis) holder.seeInvis = true;         // See Invisibility (the rest of the fight)
  if (typeof ax.mirror === 'number') { b.mirror = ax.mirror; delete b.data.damageTakenMultiplier; }
  // "…or use its action on its next turn…": the export calls it Incapacitated; here it only costs that action
  if (ax.loseAction && holder !== src) { delete b.data.condition; b.loseAction = true; }
  if (ax.saveOnDamage && holder !== src) b.saveOnDamage = ax.saveOnDamage;
  if (ax.rollEcho && holder !== src) { b.rollEcho = true; this.rollFx = true; }      // its next d20 is its previous one (docs/custom-mechanics.md D2)
  if (b.data.noSpells) holder.noSpellsOn = true;                                       // no spellcasting while it lasts (D6)
  if (ax.damageType) { b.dtype = ax.damageType; b.dmagic = !!(action._spell || ax.magical); }
  if (magicSource(action)) b.magic = true;                                    // its repeat saves are against magic
  // the rest of the 2024 spells (docs/ai-v2.md "The rest of the spells")
  if (ax.also) { const al = ax.also.filter(c => !(holder.condImmune && holder.condImmune.indexOf(String(c).toLowerCase()) >= 0)); if (al.length) b.also = al; }
  if (ax.duel && holder !== src) b.duel = true;
  if (ax.sanctuary) b.sanctuary = +ax.sanctuary || 13;
  if (ax.oncePerTurn) b.oncePerTurn = true;
  if (ax.thenOn && holder !== src) b.thenOn = ax.thenOn;
  if (ax.failDmg && holder !== src) b.failDmg = ax.failDmg;
  if (ax.grantDark && holder.senses) holder.senses = Object.assign({}, holder.senses, { dark: Math.max(holder.senses.dark || 0, ax.grantDark) });     // 8 hours: the rest of the fight
  if (ax.realTypes && ax.resist) delete b.data.damageTakenMultiplier;          // Stoneskin: the real types, not the export's average
  // Magic Resistance's "advantage on saves" is against magic only (by name too: creatures saved before ext.vsMagic)
  if (data && data.condition === 'Saves with Advantage' && (ax.vsMagic || /magic resistance/i.test(action.name || ''))) b.vsMagic = true;
  // the export's averaged resistance gives way to the real damage types when the creature lists them
  if (ax.avgResist && holder.dmgMods && typeof b.data.damageTakenMultiplier === 'number') b.data.damageTakenMultiplier = Math.round(b.data.damageTakenMultiplier / ax.avgResist * 100) / 100;   // real duplicates here, an average in the export
  if (extra) Object.assign(b, extra);
  if (this._lairNow && b.expiry === '1 round') b.expiry = 'lair';      // from a lair action: until initiative count 20 on the next round (encounter.js lair)
  // Hiding (self-applied Invisible) lasts until the creature attacks or its next turn ends (2024 Hide)
  if (holder === src && data.condition === 'Invisible' && data.duration === '1 round') { b.expiry = 'hide'; b.madeOnTurn = holder.turnNo || 0; b.dc = this._hideDc || 15; this._hideDc = 0; }
  holder.buffs.push(b);
  if (this.anyGrapple && b.data.condition && INCAP.indexOf(b.data.condition) >= 0) this.releaseGrappleOf(holder);    // an Incapacitated grappler lets go (2024)
  if (b.data.condition) { this._rmCache = null; this._sightOn = undefined; }   // an Incapacitated creature's space can be walked through: the movement maps change; Invisible / Blinded turn sight on
  if (holder.fly) this._flyMapVer = -1;   // knocked out of the air, or given wings
  if (holder.alt > 0) this.fallCheck(holder);
  return b;
};
/* Invisibility (2024) ends right after its holder attacks, deals damage or casts a spell: the buff goes, and the caster's concentration with it
   once nobody holds that spell any more (docs/ai-v2.md "Phase 10") */
Sim.prototype.breakInvis = function (u, why) {
  const gone = u.buffs.filter(b => b.breakOnAct);
  if (!gone.length) return;
  this.dropBuffs(u, b => b.breakOnAct);
  if (this.record) this.ev('effect', `${u.name} is no longer invisible (${why})`, { uid: u.uid });
  for (const b of gone) {
    const src = this.byId && this.byId[b.src];
    if (src && src.concentrating === b.id && !this.units.some(o => o.buffs.some(x => x.src === b.src && x.id === b.id))) this.endConcentration(src);
  }
};
Sim.prototype.dropBuffs = function (u, pred) {
  const n = u.buffs.length;
  u.buffs = u.buffs.filter(b => !pred(b));
  if (u.buffs.length !== n) { this._rmCache = null; this._sightOn = undefined; }     // a condition may have ended (see addBuff)
  if (u.fly) this._flyMapVer = -1;
};

/* ----- uses ----- */
Sim.prototype.slotFor = function (u, level) {
  if (!level) return 0;
  for (let l = level; l <= 9; l++) if (u.slots[l - 1] > 0) return l;
  return -1;
};
Sim.prototype.usable = function (u, a) {
  if (a.ext && (a.ext.prefight || a.ext.revivify)) return false;     // pre-fight buffs are cast in the morning only (morningCasts), Revivify when the fight ends (endFightRevives)
  if (a.ext && a.ext.command) { const c = this.byId && this.byId[a.ext.command]; return !!(c && !c.dead && c.onBoard && !c.commanded); }   // a companion it can command now
  if (a.ext && a.ext.arcOf) {                                       // Witch Bolt's follow-up: on a later turn, while the arc holds
    const k = u.arc;
    return !!(k && k.id === a.ext.arcOf && u.concentrating === k.id && this.round <= (u.concUntil || 0) && (u.turnNo || 0) > k.turn && !this.arcBroken(u));
  }
  if (a.ext && a.ext.req && !this.tCond(u, a.ext.req, { a })) return false;   // a precondition in the trait words (Aimed Shot: has not moved this turn)
  if (a.ext && a.ext.remove && a.ext.remove.rule === '2014' && this.rules.planeShift !== '2014') return false;   // Plane Shift on a foe: the 2014 text only
  if (u.noSpellsOn && (a._spell || (a.ext && (a.ext.innateSpell || a.ext.itemSpell))) && u.buffs.some(b => b.data.noSpells)) return false;   // Feeblemind: no spellcasting (D6)
  if (a.ext && a.ext.swapAct && !a.ext.swapAct.every(n => this.swapAction(u, a, n))) return false;     // a routine with a swapped swing needs that action ready (Fire Breath recharged, a slot for the spell)
  if (a.ext && a.ext.mark && this.markLoose(u, a)) return true;     // moving a mark whose creature is gone: a bonus action, nothing else
  if (a._spell) {
    if (!a._spell.level) return true;
    if (a.actionSlot === 4 && u.reviver && this.v2Eats(u, this.slotFor(u, a._spell.level))) return false;   // no scorer for reactions yet (roadmap phase 3): they leave a kept slot alone
    if (this.sustaining(u, a)) return true;                                                  // moving Moonbeam, another Call Lightning bolt: no new slot
    if (a._spell.conc && a.ext && a.ext.zone && a.ext.zone.dmg && u.concentrating === a.id && (this.zones || []).some(z => z.src === u.uid && z.id === a.id)) return false;   // it's already up
    if (a.actionSlot !== 4 && u.slotTurn === u.turnNo && this.current === u) return false;   // one spell slot per turn (2024 rules)
    if (a.actionSlot === 1 && u.reserveSlot) return false;                                  // the action is going to need it
    return this.slotFor(u, a._spell.level) > 0;
  }
  if (a.ext && a.ext.pool) return (u.uses.get(a.id) || 0) >= 1;
  if (a.ext && a.ext.resource && !((u.uses.get('res:' + a.ext.resource) || 0) >= (a.ext.resourceCost || 1))) return false;   // a superiority die to spend
  if (a.ext && a.ext.noRepeat) return u.lastRound.get(a.id) !== this.round - 1;   // "can't use the same lair action two rounds in a row" (docs/custom-mechanics.md D7)
  const k = freqKind(a.freq);
  if (k === 'at will') return true;
  if (k === '1/fight') return !u.fightUses.has(a.id);
  if (k === 'recharge') return u.recharge.get(a.id) !== false;
  return (u.uses.get(a.id) || 0) > 0;
};
/* a concentration spell the caster is already holding that its action re-uses for free (ext.sustain), within its duration */
Sim.prototype.sustaining = function (u, a) {
  return !!(a._spell && a._spell.conc && a.ext && a.ext.sustain && u.concentrating === a.id && this.round <= (u.concUntil || 0));
};
Sim.prototype.spend = function (u, a) {
  u.usedThisFight.add(a.id);
  if (u.traits && this.current === u) { if (a.actionSlot === 0) u._actSeq = this.turnSeq; else if (a.actionSlot === 1) u._bonSeq = this.turnSeq; }   // what turnEnd counts as used
  if (a.ext && a.ext.pool) return;       // dice are taken from the pool when the healing is rolled
  if (a.ext && a.ext.mark && this.markLoose(u, a)) { u.castAt = 0; return; }       // the move is free (no slot, no use, concentration stays)
  if (a._spell && this.sustaining(u, a)) { u.castAt = 0; u.castLevel = u.concLevel || a._spell.level; return; }
  if (a._spell) {
    u.castLevel = a._spell.level;
    if (a.ext && a.ext.resource) u.uses.set('res:' + a.ext.resource, Math.max(0, (u.uses.get('res:' + a.ext.resource) || 0) - (a.ext.resourceCost || 1)));   // Quickened Spell's Sorcery Points
    if (a._spell.level) {
      // AI v2 may pick a higher slot on purpose (u.castAt, set just before this); otherwise the lowest free one
      const want = u.castAt; u.castAt = 0;
      const l = want && want >= a._spell.level && u.slots[want - 1] > 0 ? want : this.slotFor(u, a._spell.level);
      if (l > 0) { u.slots[l - 1]--; u.castLevel = l; }
      if (this.current === u) u.slotTurn = u.turnNo;
    }
    if (a._spell.conc) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = u.castLevel; u.concUntil = this.round + ((a.ext && a.ext.hold) || 100) - 1; }
    return;
  }
  if (a.ext && a.ext.noRepeat) { u.lastRound.set(a.id, this.round); return; }      // not again next round; no recharge roll
  if (a.ext && a.ext.resource) u.uses.set('res:' + a.ext.resource, Math.max(0, (u.uses.get('res:' + a.ext.resource) || 0) - (a.ext.resourceCost || 1)));
  // a concentration spell cast from a magic item (Wand of Web): concentration as for a spellbook spell
  if (a.ext && a.ext.itemSpell && a.ext.itemSpell.conc) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = a.ext.itemSpell.level || 1; u.concUntil = this.round + (a.ext.hold || 100) - 1; }
  // a feature that needs concentration ("(3/Day, Concentration, up to 1 minute)": docs/custom-mechanics.md D3)
  else if (a.ext && a.ext.conc) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = 0; u.concUntil = this.round + (a.ext.hold || 10) - 1; }
  const k = freqKind(a.freq);
  if (k === '1/fight') u.fightUses.set(a.id, true);
  else if (k === 'recharge') u.recharge.set(a.id, false);
  else if (k !== 'at will') u.uses.set(a.id, Math.max(0, (u.uses.get(a.id) || 0) - 1));
};

/* a lasting effect this creature already has running (on anyone still standing) is not cast again —
   it behaves like a concentration spell: re-casting would only replace it */
Sim.prototype.stillRunning = function (u, a) {
  if (a.type !== 'buff' && a.type !== 'debuff') return false;
  const d = a.buff && a.buff.duration;
  if (d !== 'entire encounter' && d !== 'repeat the save each round') return false;
  if (a.ext && a.ext.mark && this.markLoose(u, a)) return false;
  return this.units.some(o => o.onBoard && this.alive(o) && o.buffs.some(b => b.id === a.id && b.src === u.uid));
};
/* is u's side in trouble? someone down, or clearly behind on hit points */
Sim.prototype.losing = function (u) {
  const frac = team => {
    let hp = 0, max = 0;
    for (const o of this.units) if (o.team === team && (o.onBoard || o.isPC) && !(o.dead && !o.isPC) && !o.removed) { hp += Math.max(0, o.dead ? 0 : this.kHp(u, o)); max += this.kMax(u, o); }
    return max ? hp / max : 1;
  };
  const mine = frac(u.team), theirs = frac(u.team === 'party' ? 'foes' : 'party');
  if (this.alliesOf(u).some(o => o.dead || (o.hp <= 0 && o.isPC))) return true;
  return mine < 0.4 || mine < theirs - 0.2;
};
Sim.prototype.condOk = function (u, a) {
  if (this.stillRunning(u, a)) return false;
  const allies = this.alliesOf(u).filter(x => x !== u);
  const foes = this.enemiesOf(u).filter(x => this.alive(x));
  const ex = a.ext || {};
  if (ex.restHeal) return false;          // Prayer of Healing: ten minutes, cast at a short rest (day.js)
  if (ex.onlyIfEnemiesSurprised && !(this.round === 1 && this.surprised[u.team === 'party' ? 'foes' : 'party'])) return false;
  if (ex.requiresBuff && !u.buffs.some(b => b.id === ex.requiresBuff)) return false;     // e.g. Wrath of the Sea strikes need the spray up
  if (ex.grantsBuff && u.buffs.some(b => b.id === ex.grantsBuff.id)) return false;        // …and it isn't manifested twice
  if (ex.wtWhen === 'losing' && !this.losing(u)) return false;                             // Fog Cloud & co.: a way out, not an opener
  switch (a.condition) {
    case 'ally at 0 HP': return allies.some(x => !x.dead && x.hp <= 0);
    case 'ally under half HP': return allies.some(x => !x.dead && x.hp < x.maxHp / 2);
    case 'is under half HP': return u.hp < u.maxHp / 2;
    case 'has no THP': return !u.temp;
    case 'not used yet': return !u.usedThisFight.has(a.id);
    case 'enemy count one': return foes.length === 1;
    case 'enemy count multiple': return foes.length > 1;
    default: return true;
  }
};

/* ----- target selection ----- */
Sim.prototype.selectorKey = function (sel) {
  switch (sel) {
    case 'enemy with least HP': case 'ally with the least HP': return u => u.hp;
    case 'enemy with most HP': case 'ally with the most HP': return u => -u.hp;
    case 'enemy with highest DPR': case 'ally with the highest DPR': return u => -u.dpr;
    case 'enemy with lowest AC': case 'ally with the lowest AC': return u => this.ac(u);
    case 'enemy with highest AC': case 'ally with the highest AC': return u => -this.ac(u);
    default: return u => u.hp;
  }
};
Sim.prototype.orderBySelector = function (list, sel) {
  const k = this.selectorKey(sel);
  return list.slice().sort((a, b) => (k(a) - k(b)) || (this.R() - 0.5));
};

/* A move passes through friends' squares, but it can stop short (a failed climb, an opportunity attack, a slip) on one of
   them: back up along the way to the last square nobody stands on. */
Sim.prototype.moveAlong = function (u, path) {
  if (!path.length) return;
  const trail = [{ x: u.x, y: u.y }];
  this.moveAlongSteps(u, path, trail);
  if (u.dead || !u.onBoard) return;
  const o = this.occupant(u.x, u.y, u.n, u);
  if (!o) return;
  for (let i = trail.length - 1; i >= 0; i--) {
    if (this.occupant(trail[i].x, trail[i].y, u.n, u)) continue;
    const from = { x: u.x, y: u.y };
    u.x = trail[i].x; u.y = trail[i].y; this.boardChanged();
    this.ev('move', `${u.name} can't stop on ${o.name}'s square and steps back`, { uid: u.uid, path: [{ x: u.x, y: u.y }], from });
    return;
  }
};
Sim.prototype.moveAlongSteps = function (u, path, trail) {
  let seg = [], from = { x: u.x, y: u.y };
  const flush = () => {
    if (seg.length) this.ev('move', `${u.name} moves ${seg.length * 5} ft`, { uid: u.uid, path: seg.slice(), from: Object.assign({}, from) });
    seg = []; from = { x: u.x, y: u.y };
  };
  for (const step of path) {
    const after = new Set(this.adjacentEnemies(u, step.x, step.y));
    // Disengage holds off everyone but a Sentinel (docs/ai-v2.md "Phase 9")
    for (const e of (u.disengaged ? (this.sentinels ? this.adjacentEnemies(u, u.x, u.y).filter(o => o.sentinel) : []) : this.adjacentEnemies(u, u.x, u.y))) {
      if (after.has(e) || !e.reaction || this.incap(e) || e.noOA || this.charmedBy(e, u)) continue;
      if (u.mhHit && u.mhHit.seq === this.turnSeq && u.mhHit.set.has(e.uid)) continue;     // Trained Fighter: hit it with a melee attack this turn
      const atk = e.actions.find(a => a.type === 'atk' && !a.useSaves && a.actionSlot === 0 && a._range <= 10 && !(a.ext && a.ext.swallow));
      if (!atk) continue;
      flush();
      e.reaction = false;
      this.ev('oa', `${e.name} takes an opportunity attack at ${u.name}`, { uid: e.uid, target: u.uid });
      const oaR = this.attackOnce(e, atk, u, { oa: true });
      if (u.dead || u.hp <= 0) return;
      if (e.sentinel && oaR && oaR.hit) {                                  // Sentinel's Halt: its speed is 0 for the rest of the turn
        flush();
        this.addBuff(u, e, { id: 'stop:' + e.uid, name: 'Sentinel', ext: { speedMult: 0 } }, { duration: 'until the end of its turn' }, { endTurn: this.current === u ? (u.turnNo || 0) : (u.turnNo || 0) + 1 });
        this.ev('effect', `${u.name} is stopped in place (Sentinel)`, { uid: u.uid });
        return;
      }
      if (u.grappledBy || this.incap(u) || this.has(u, ['Restrained'])) { flush(); this.ev('effect', `${u.name} is stopped in place`, { uid: u.uid }); return; }
    }
    const rise = this.T.anyH && !u.fly ? this.hAt(step.x, step.y) - this.hAt(u.x, u.y) : 0;
    if ((rise >= 2 || rise <= -2) && !u.climb) {
      // scaling a ledge of 10 ft or more: Athletics check
      const r = this.d20(false, false, false, u, 'check'), tot = r + (u.athletics || 0), dc = this.climbDC;
      if (tot < dc) {
        flush();
        if (rise > 0) { this.ev('effect', `${u.name} fails to climb the ${rise * 5}-ft ledge (Athletics ${tot} vs DC ${dc >= 99 ? '—' : dc})`, { uid: u.uid }); return; }
        // climbing down and slipping: it falls the rest of the way
        u.x = step.x; u.y = step.y; trail.push({ x: step.x, y: step.y }); this.boardChanged();
        this.ev('move', `${u.name} slips climbing down`, { uid: u.uid, path: [{ x: step.x, y: step.y }], from: Object.assign({}, from) });
        const d = this.damage(u, u, Math.floor(rollDice(Math.floor(-rise / 2) + 'd6', this.R, false)), { type: 'bludgeoning' });
        u.dmgDealt -= d;   // it hurt itself; don't count it as damage dealt
        this.fallProne(u);
        this.ev('effect', `${u.name} falls ${-rise * 5} ft (Athletics ${tot} vs DC ${dc}; ${d} damage) and lands prone`, { uid: u.uid, dmg: d });
        return;
      }
      if (this.record) { flush(); this.ev('effect', `${u.name} climbs ${rise > 0 ? 'up' : 'down'} the ${Math.abs(rise) * 5}-ft ledge (Athletics ${tot} vs DC ${dc})`, { uid: u.uid }); }
    }
    const was = this._braceCheck ? null : this.enemiesOf(u).filter(e => e.reaction && e.onBoard && !e.dead && (e.readied || e.actions.some(y => y.actionSlot === 4 && y.ext && y.ext.brace)) && this.dist(e, u) > this.meleeReach(e));
    const pre = this.tNear && this.tNear.foeEnters ? this.tNear.foeEnters.map(h => (h.team !== u.team && h.onBoard && !h.dead ? this.dist(h, u) : -1)) : null;   // ext.traits foeEnters
    const px = u.x, py = u.y;
    u.x = step.x; u.y = step.y; trail.push({ x: step.x, y: step.y }); seg.push({ x: step.x, y: step.y }); u.movedThisTurn = true; this.boardChanged();
    if (this.anyMount && (u.mountedOn || u.rider)) this.mountSync(u);                     // rider and mount move as one (Phase 11)
    if (this.anyGrapple && this.dragging(u)) { flush(); this.dragAlong(u, px, py); }      // what it grapples comes along (Phase 11)
    if (this.arcN) this.arcCheck();
    if (this.T.anyHz && this.hazardOn(u.x, u.y, u.n || 1, u.alt || 0)) {      // a painted hazard (docs/ai-v2.md "Map features")
      flush(); this.hazardHit(u);
      if (u.dead || u.hp <= 0) return;
    }
    if (u.traits) u._walked = (u._walked || 0) + 1;      // condition moved (a charge)
    if (pre && pre.some(d => d >= 0)) {
      const stopped = this.tEnter(u, pre, flush);       // the walk so far is logged first, only when a trait fires
      if (u.dead || u.hp <= 0) return;
      if (stopped) { flush(); return; }
    }
    if (was && was.length) for (const e of was) if (this.dist(e, u) <= this.meleeReach(e)) {
      flush(); this._braceCheck = true;
      try { if (!this.readyStrike(e, u)) this.counterAttack(e, u, 'brace'); } finally { this._braceCheck = false; }
      if (u.dead || u.hp <= 0) return;
    }
    // rough ground (not for flyers), or another creature's space (2024: difficult terrain for anyone)
    const rough = (!u.fly && this.T.any && (this.T.rough[step.x + step.y * this.W] || this.T.cover[step.x + step.y * this.W])) || !!this.occupant(step.x, step.y, u.n, u);
    u._steps = (u._steps || 0) + (rough ? 2 : 1) + (u.fly || (u.climb && Math.abs(rise) >= 2) ? 0 : (Math.abs(rise) >= 2 ? Math.abs(rise) : Math.max(0, rise)));
  }
  flush();
  this.zoneEnter(u);
  this.spotHidden(u);         // within 5 ft, or seen with a passive Perception at least its Stealth (docs/ai-v2.md "Phase 10")
  for (const t of this.units) if (t.grappledBy === u.uid && this.dist(u, t) > this.gripRange(t)) {
    t.grappledBy = null; t.grappleInfo = null;
    this.ev('effect', `${t.name} is no longer grappled`, { uid: t.uid });
  }
};
/* ----- grapples, shoves, Help, escape (Phase 11; docs/ai-v2.md) ----- */
/* how far apart a grapple holds (2024: it ends past the grapple's range): an Unarmed Strike 5 ft, a statblock grab its reach */
Sim.prototype.gripRange = function (t) { return (t.grappleInfo && t.grappleInfo.range) || 5; };
/* the creatures u holds that it must drag when it moves (each foot costs one more unless Tiny or two sizes smaller, or ext.dragFree) */
Sim.prototype.dragging = function (u) {
  if (!this.anyGrapple) return null;
  let out = null;
  for (const t of this.units) if (t.grappledBy === u.uid && t.onBoard && !t.dead) (out = out || []).push(t);
  return out;
};
Sim.prototype.dragHalves = function (u) {
  const d = this.dragging(u);
  return !!d && !u.dragFree && d.some(t => t.size !== 'Tiny' && sizeIdx(u.size, 2) - sizeIdx(t.size, 2) < 2);
};
/* u has moved one step from (px, py): what it holds and is now out of its grip comes along, into the square u's body left or the nearest
   free one beside u (dragged: no opportunity attacks; a hazard there hits it) */
Sim.prototype.dragAlong = function (u, px, py) {
  for (const t of this.dragging(u) || []) {
    if (this.dist(u, t) <= this.gripRange(t)) continue;
    if (t.mountedOn || t.rider) this.mountOff(t, 'dragged away');
    const from = { x: t.x, y: t.y };
    let spot = null;
    if (this.fits(t, px, py) && this.gapTo(px, py, t.n, u) * 5 <= this.gripRange(t)) spot = { x: px, y: py };
    else {
      let bd = Infinity;
      const r = (t.n || 1) + (u.n || 1);
      for (let y = u.y - r; y <= u.y + r; y++) for (let x = u.x - r; x <= u.x + r; x++) {
        if (!this.fits(t, x, y) || this.gapTo(x, y, t.n, u) * 5 > this.gripRange(t)) continue;
        const d = Math.max(Math.abs(x - t.x), Math.abs(y - t.y));
        if (d < bd) { bd = d; spot = { x, y }; }
      }
    }
    if (!spot) continue;                     // nowhere to put it: the grapple ends at the end of the walk (moveAlongSteps)
    t.x = spot.x; t.y = spot.y; this.boardChanged();
    this.ev('move', `${u.name} drags ${t.name}`, { uid: t.uid, path: [{ x: spot.x, y: spot.y }], from });
    if (this.T.anyHz && this.hazardOn(t.x, t.y, t.n || 1, t.alt || 0)) this.hazardHit(t);
  }
};
/* ----- mounts (Phase 11; docs/ai-v2.md): the rider sits in its mount's space ----- */
/* the one that moved (rider or mount) takes the other along */
Sim.prototype.mountSync = function (u) {
  const o = this.byId[u.mountedOn || u.rider];
  if (!o) return;
  o.x = u.x; o.y = u.y; o.alt = u.alt || 0;
};
/* the rider comes off: its own body again, in the nearest free square within 5 ft of the mount (stay: where it is now, e.g. pushed off);
   prone: it lands Prone */
Sim.prototype.dismount = function (r, why, prone, stay) {
  const m = this.byId[r.mountedOn];
  r.mountedOn = null; r.mountCtl = '';
  if (m) m.rider = null;
  if (r.footN) { r.n = r.footN; r.footN = 0; }
  this.boardChanged();
  if (!stay && m && r.onBoard && !r.dead) {
    let spot = null, bd = Infinity;
    for (let y = m.y - r.n; y <= m.y + m.n; y++) for (let x = m.x - r.n; x <= m.x + m.n; x++) {
      if (!this.fits(r, x, y) || this.gapTo(x, y, r.n, m) > 1) continue;
      const d = Math.abs(x - r.x) + Math.abs(y - r.y);
      if (d < bd) { bd = d; spot = { x, y }; }
    }
    if (spot) { const from = { x: r.x, y: r.y }; r.x = spot.x; r.y = spot.y; this.boardChanged(); this.ev('move', `${r.name} comes off ${m.name}`, { uid: r.uid, path: [spot], from }); }
  }
  if (this.record && why) this.ev('effect', `${r.name} ${prone ? 'falls off' : 'is off'} ${m ? m.name : 'its mount'} (${why})`, { uid: r.uid });
  if (prone && !r.dead && r.hp > 0 && !this.has(r, ['Prone'])) this.fallProne(r);
  if (r.alt > 0) this.fallCheck(r);
};
/* the mount goes down, is knocked Prone or leaves: its rider's Reaction lands it on its feet, else it falls Prone (2024) */
Sim.prototype.mountDown = function (m, why) {
  const r = this.byId[m.rider];
  if (!r || r.mountedOn !== m.uid) { m.rider = null; return; }
  const feet = r.reaction && !this.incap(r) && !r.dead && r.hp > 0;
  if (feet) r.reaction = false;
  this.dismount(r, why + (feet ? ', it lands on its feet with its reaction' : ''), !feet);
};
/* u drops, dies, flees, is removed, swallowed, teleports or is dragged: the pair comes apart */
Sim.prototype.mountOff = function (u, why) {
  if (!this.anyMount) return;
  if (u.rider) this.mountDown(u, why);
  if (u.mountedOn) this.dismount(u, '', false, true);
};
/* an effect moved the mount against its will, or knocked the rider Prone: a DC 10 Dexterity save keeps the rider on; true if it stays */
Sim.prototype.keepSeat = function (r, why) {
  const s = this.saveRoll(r, 10, null, 'dex');
  if (s.success) return true;
  this.dismount(r, why, true);
  return false;
};
/* Help's mark on t works for att: a creature on the helper's side other than the helper, before the helper's next turn starts */
Sim.prototype.helpOn = function (t, att) {
  const h = t.helped, by = h && this.byId[h.by];
  return !!(by && h.team === att.team && att !== by && !by.dead && (by.turnNo || 0) === h.turn);
};
/* a maneuver (a.man): grapple / shove (a save, Str or Dex at its pick, against u.grappleDC; then the Attack action's other swings), help, escape */
Sim.prototype.manDo = function (u, a, plan) {
  const t = plan && plan.targets && plan.targets[0];
  if (!t || t.dead) return false;
  const k = a.man;
  if (k === 'help') {
    if (this.dist(u, t) > 5 || !t.onBoard) return false;
    t.helped = { team: u.team, by: u.uid, turn: u.turnNo || 0 };
    this.ev('effect', `${u.name} takes the Help action: the next attack on ${t.name} has Advantage`, { uid: u.uid, target: t.uid });
    return true;
  }
  if (k === 'escape') {
    const g = this.byId[u.grappledBy];
    if (!g || !u.grappleInfo) return false;
    const r = this.d20(false, false, false, u, 'check') + u.escapeBonus, dc = u.grappleInfo.escapeDC;
    if (r >= dc) { u.grappledBy = null; u.grappleInfo = null; this.boardChanged(); this.ev('escape', `${u.name} breaks free (${r} vs DC ${dc})`, { uid: u.uid }); }
    else this.ev('escape', `${u.name} fails to break free (${r} vs DC ${dc})`, { uid: u.uid });
    return true;
  }
  // Grapple and Shove: one attack of the Attack action
  if (this.current === u) u.atkSeq = this.turnSeq;
  if (this.dist(u, t) <= 5 && t.onBoard && t.hp > 0 && sizeIdx(t.size, 2) <= sizeIdx(u.size, 2) + 1 && !(k === 'grapple' && (t.grappledBy || t.swallowedBy))) {
    const dc = u.grappleDC, s = this.saveRoll(t, dc, u, 'strdex');
    let what = '';
    if (!s.success) {
      if (k === 'grapple') {
        t.grappledBy = u.uid; this.anyGrapple = true; this.boardChanged();
        t.grappleInfo = { escapeDC: dc, restrains: false, name: 'Grapple', range: 5 };
        what = 'grappled';
      } else if (this.v2ShovePick(u, t) === 'push') { what = 'pushed'; }
      else what = this.has(t, ['Prone']) ? 'already prone' : 'knocked prone';
    }
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc} save ${s.total} — ${s.success ? 'resisted' : what}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0 });
    if (!s.success) {
      if (what === 'pushed') this.push(u, t, 5);
      else if (what === 'knocked prone') this.fallProne(t);
      else if (what === 'grappled' && t.alt > 0 && !(u.alt > 0)) this.fallCheck(t);
    }
  }
  // the Attack action's other swings: its best melee weapon (Extra Attack)
  const w = this.manWeapon(u);
  if (w && (w.targets || 1) > 1 && !u.dead && u.hp > 0 && !this.incap(u)) this.resolveSwings(u, w, [t], {}, null, (w.targets || 1) - 1);
  return true;
};
/* the weapon attack of u's Attack action (the most expected damage of its at-will melee weapon attacks), or null */
Sim.prototype.manWeapon = function (u) {
  let best = null, bv = -1;
  for (const a of u.actions) {
    if (a.actionSlot !== 0 || a.type !== 'atk' || a.useSaves || a._spell || (a.ext && (a.ext.innateSpell || a.ext.swallow || a.ext.resource || a.ext.pool || a.ext.seq)) || (a._range || 5) > 10 || freqKind(a.freq) !== 'at will') continue;
    const v = avgDice((a.ext && a.ext.wtDpr) || a.dpr) * (a.targets || 1);
    if (v > bv) { bv = v; best = a; }
  }
  return best;
};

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
  if (!sv || !ab) return t.saveBonus;
  if (ab === 'strdex') return Math.max(typeof sv.str === 'number' ? sv.str : t.saveBonus, typeof sv.dex === 'number' ? sv.dex : t.saveBonus);
  const v = typeof sv[ab] === 'number' ? sv[ab] : t.saveBonus;
  return ab === 'dex' && t.buffs && t.buffs.some(b => b.slowed) ? v - 2 : v;     // Slow
};
/* the flat part of a concentration save on top of a normal Con save: Bladesong adds Int (a buff's concBonus) */
Sim.prototype.concBonusOf = function (t) {
  return t.buffs.reduce((n, b) => n + (b.concBonus || 0), 0);
};
/* what a concentration save adds to the d20 on average, as the roll will use it (AI estimates call this) */
Sim.prototype.concMod = function (t) {
  return this.saveBonusFor(t, 'con') + this.sumBuff(t, 'save', false) + this.concBonusOf(t);
};
/* an action whose saving throws are saves against magic: a spell, an innate spell, an action marked magical, or an entry whose own text says so (ext.magicEffect) */
function magicSource(a) { return !!(a && (a._spell || (a.ext && (a.ext.innateSpell || a.ext.magical || a.ext.magicEffect)))); }
/* Advantage on a save from a 'Saves with Advantage' buff t carries (Magic Resistance's, b.vsMagic, only against magic) */
Sim.prototype.saveBuffAdv = function (t, magic) {
  return t.buffs.some(b => b.data.condition === 'Saves with Advantage' && (magic || !b.vsMagic));
};
/* the same, and a trait's "advantage against magic": what t really has against `source` (the action forcing the save, or true for "magic") */
Sim.prototype.saveAdvantage = function (t, source) {
  const magic = source === true || magicSource(source);
  if (this.saveBuffAdv(t, magic)) return true;
  return !!(magic && t.traits && t.traits.onSave && t.traits.onSave.some(r => r.if.some(c => c.vs === 'magic') && r.do.some(e => e.advantage)));
};
/* an estimate's chance p that t passes a save against `source` (an action, or true for "magic"), with t's Advantage when u reads t's sheet (open mode);
   a learning or blind side is not told and only sees the results */
Sim.prototype.kAdv = function (u, t, source, p) {
  // a known aura on its saves (C2: Aura of Authority's advantage), when u's side reads auras (vocab.auraSave)
  const au = this.tNear && this.tNear.nearSave && u && u.v2P && u.v2P.vocab.auraSave ? this.kAuraSave(u, t) : null;
  // foeAdv is the caster's own spell's rule, so every knowledge mode counts it
  const foe = !!(source && source.ext && source.ext.foeAdv);
  const adv = foe || (!this.kOf(u, t) && this.saveAdvantage(t, source)) || !!(au && au.adv), dis = !!(au && au.dis);
  if (au) return adv && !dis ? 1 - (1 - p) * (1 - p) : dis && !adv ? p * p : p;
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
  const tS = t.traits && t.traits.onSave ? this.traitRun(t, 'onSave', { a: this._saveA || this._actA, src, magic }) : null;    // the Suit: advantage against magic
  const nS = this.tNear && this.tNear.nearSave ? this.tNearRun('nearSave', t, { a: this._saveA || this._actA, magic }) : null;   // an aura on saves (Aura of Authority)
  // foeAdv (Charm Person, the Dominate spells): the target saves with Advantage when the caster's side is fighting it
  const adv = !!(this._saveA && this._saveA.ext && this._saveA.ext.foeAdv) || this.saveBuffAdv(t, magic) || !!(sopt && sopt.adv) ||!!(tS && tS.advantage) || !!(nS && nS.advantage) || (ab === 'dex' && t.buffs.some(b => b.haste)) || (t.dexAdv && ab === 'dex' && !this.incap(t) && !c.has('Blinded') && !c.has('Deafened')) || (!!this._saveCond && t.saveAdvVs.length > 0 && t.saveAdvVs.includes(String(this._saveA && this._saveA.ext && this._saveA.ext.charm && this._saveCond === 'Incapacitated' ? 'Charmed' : this._saveCond).toLowerCase()));
  const dis = c.has('Save with Disadvantage') || c.has('Attacks and saves with Disadvantage') || ((ab === 'dex') && c.has('Restrained')) || !!(nS && nS.disadvantage);
  let r = this.d20(adv, dis, false, t, 'save');
  const flat = ((sopt && sopt.bonus) || 0) + ((tS && tS.bonus) || 0) + ((nS && nS.bonus) || 0);            // a flat extra the caller owns (Bladesong on a concentration save); a trait's or an aura's bonus
  let total = r + this.saveBonusFor(t, ab) + this.sumBuff(t, 'save', true) + flat - this.exhPen(t);
  if (t.buffs.some(b => b.data.nextSave)) t.buffs = t.buffs.filter(b => !b.data.nextSave);     // Mind Sliver: the next save only
  // half cover helps Dexterity saves against something coming from elsewhere (the area's point, or the caster)
  if (ab === 'dex' && src && src !== t && this.T.any && !this._ignoreCover) {
    const from = this._coverFrom || src;
    if (this.gapTo(from.x, from.y, from.n, t) > 1) total += this.coverBetween(from.x, from.y, t.x, t.y, from.alt || 0, t.alt || 0);
  }
  if (total < dc && t.luckMax && (t.uses.get('__luck') || 0) > 0 && (this._saveStakes || 0) >= 1) {
    t.uses.set('__luck', t.uses.get('__luck') - 1);
    const r2 = this.R.d(20);
    if (r2 > r) { total += r2 - r; r = r2; }
    this.ev('react', `${t.name} spends a luck point on the save`, { uid: t.uid });
  }
  // Legendary Resistance: only when failing would be dangerous — a disabling condition (paralysed, stunned,
  // restrained, frightened, blinded…), or damage that would drop it or take a big bite out of what it has left
  if (!(sopt && sopt.conc)) this.learnSave(t, dc, ab, total >= dc);      // nobody watches a concentration roll
  this.learnDc(src, t, dc);
  const failDmg = this._saveDmg || 0;
  // Indomitable: reroll a failed save with a bonus (saved for ones that matter)
  if (total < dc && t.indomitable && (t.uses.get('__indom') || 0) > 0 && dc < 99 &&
      ((this._saveStakes || 0) >= 1 || failDmg >= t.hp * 0.25)) {
    t.uses.set('__indom', t.uses.get('__indom') - 1);
    const r2 = this.d20(adv, dis, false, t, 'save');
    const tot2 = r2 + this.saveBonusFor(t, ab) + this.sumBuff(t, 'save', true) + flat + t.indomitable.bonus - this.exhPen(t);
    this.ev('react', `${t.name} uses Indomitable: rerolls the save (${Math.round(total)} → ${Math.round(tot2)})`, { uid: t.uid });
    r = r2; total = tot2;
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
  // the boss tier weighs the use (bossLR) and remembers the worst effect it has been shown (learn learns the party's save-or-suck spells)
  const weighLR = t.legResMax && t.v2P.boss.legRes === 'weigh' && dc < 99 && src && src.team && src.team !== t.team;
  let seenLR = 0;
  if (weighLR) { seenLR = t.lrSeen || 0; t.lrSeen = Math.max(seenLR, this.bossEffectOf(t, dc, ab)); }
  const dangerous = weighLR ? total < dc && (t.uses.get('__legres') || 0) > 0 && this.bossLR(t, dc, ab, failDmg, seenLR)
    : (this._saveStakes || 0) >= 1 || failDmg >= t.hp || failDmg >= Math.max(t.maxHp * 0.1, t.hp * 0.25);
  if (total < dc && t.legResMax && (t.uses.get('__legres') || 0) > 0 && dc < 99 && dangerous) {
    t.uses.set('__legres', t.uses.get('__legres') - 1);
    t.legSeen = (t.legSeen || 0) + 1;
    if (this.learning(otherTeam(t.team))) { const k = this.kind(otherTeam(t.team), t); k.legRes = Math.max(k.legRes || 0, t.legSeen); k.seen++; }
    this.ev('react', `${t.name} uses ${t.legResName ? t.legResName + ' (Legendary Resistance, ' : 'Legendary Resistance ('}${t.uses.get('__legres')} left)`, { uid: t.uid });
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
Sim.prototype.featureAdv = function (att, tgt) {
  if (att.assassinate && this.round === 1 && !tgt.tookTurn) return 'assassinate';
  if (att.vex && att.vex.t === tgt.uid) return 'vex';
  if (att.packTactics && this.alliesOf(att).some(o => o !== att && o.onBoard && this.alive(o) && !this.incap(o) && this.dist(o, tgt) <= 5)) return 'pack';
  return '';
};
Sim.prototype.attackRoll = function (att, tgt, a, opt) {
  opt = opt || {};
  const ac0 = att, tc = this.conds(tgt), atc = this.conds(att);
  // unseen attackers and targets (2024; docs/ai-v2.md "Phase 10"): with a light rule in the fight, sight decides (below), not the conditions
  const sightR = !opt.inside && this.sightOn();
  if (sightR) { atc.delete('Blinded'); atc.delete('Invisible'); tc.delete('Invisible'); tc.delete('Blinded'); }
  else if (att.blindsight) { atc.delete('Blinded'); tc.delete('Invisible'); }
  if (opt.inside) atc.add('Blinded');
  if (atc.has('Frightened') && !this.fearSeen(att)) atc.delete('Frightened');     // its fear needs the source in sight
  const fa = opt.inside ? '' : this.featureAdv(att, tgt);
  if (fa === 'vex') att.vex = null;   // Vex is spent on the next attack against that creature
  let adv = ADV_TARGET.some(x => tc.has(x)) || ADV_SELF.some(x => atc.has(x)) || !!fa;
  let dis = DIS_TARGET.some(x => tc.has(x)) || DIS_SELF.some(x => atc.has(x));
  if (tc.has('Prone') && !opt.inside) { if (this.dist(att, tgt) <= 5) adv = true; else dis = true; }      // prone: easy up close, hard from afar
  if (sightR) { if (!this.sees(att, tgt)) dis = true; if (!this.sees(tgt, att)) adv = true; }
  if (att.sunSens && !opt.inside && this.lightOn(att.x, att.y, att.n) === 3) dis = true;      // Sunlight Sensitivity
  // ranged attack with any enemy (that can see you and isn't incapacitated) within 5 ft
  if ((a._range || 5) > 10 && !opt.inside && !att.closeShot && this.enemiesOf(att).some(e => e.onBoard && this.alive(e) && !this.incap(e) && this.dist(e, att) <= 5 && (sightR ? this.sees(e, att) : !this.isHidden(att)))) dis = true;
  const tw = att.traits ? this.tSwing(att, a) : null;       // this swing's trait effects (Aimed Shot, Call the Shot)
  if (tw && tw.advantage) adv = true;
  const nA = this.tNear && this.tNear.nearAttack && !opt.inside ? this.tNearRun('nearAttack', att, { a, vs: tgt }) : null;     // an aura on attack rolls
  if (nA) { if (nA.advantage) adv = true; if (nA.disadvantage) dis = true; }
  if (att.protBy && !opt.inside) { const ph = this.protBy(att); if (ph && ph !== tgt) dis = true; }     // Ancestral Protectors
  // Phase 11 (docs/ai-v2.md): Grappled (2024) gives Disadvantage on attack rolls against anyone but the grappler; a statblock's "with Advantage
  // if the target is Grappled by it" (ext.advGrappled); Help: the next attack roll by one of the helper's allies against it has Advantage
  if (!opt.inside) {
    if (att.grappledBy && att.grappledBy !== tgt.uid) dis = true;
    if (a.ext && a.ext.advGrappled && tgt.grappledBy === att.uid) adv = true;
    if (tgt.helped && this.helpOn(tgt, att)) { adv = true; tgt.helped = null; }
  }
  for (const b of att.buffs) if (b.duel && b.src !== tgt.uid) dis = true;          // Compelled Duel
  let pen = 0;          // Blade Ward, Protection from Evil and Good (Phase 12)
  for (const b of tgt.buffs) {
    if (b.atkPen && !opt.inside) pen += rollDice(b.atkPen, this.R, false);
    if (b.guardTypes && !att.isPC && b.guardTypes.indexOf(String((att.tpl && att.tpl.type) || '').toLowerCase()) >= 0) dis = true;
  }
  let r = this.d20(adv, dis, att.elvenAccuracy, att, 'attack');
  const toHit = Number(avgDice(a.toHit)) + this.sumBuff(att, 'toHit', true) + (nA ? nA.bonus : 0) - this.exhPen(att) - pen;
  let total = r + toHit;
  let ac = this.ac(tgt) + (tw && tw.ignoreCover ? 0 : this.coverAC(att, tgt));
  let hit = r === 20 || (r !== 1 && total >= ac);
  let crit = r === 20 || (hit && !a._spell && r >= (att.critOn || 20));
  if (tw && tw.autoHit) { hit = true; opt = Object.assign({}, opt, { noReact: true }); }    // no roll to change: no Shield, no Push Your Luck
  if (tw && tw.autoCrit && hit) crit = true;
  if (r !== 20 && r !== 1 && !opt.inside && !(tw && tw.autoHit)) this.learnAC(att, tgt, total + this.exhPen(att) - this.sumBuff(tgt, 'ac', false) - this.coverAC(att, tgt), hit);
  if (!(tw && tw.autoHit)) this.learnAtk(att, tgt, ac, r !== 20 && r !== 1 && !adv && !dis, hit);
  // reactions on the target's side (docs/ai-v2.md, "Reactions as a layer"): every creature scores its own
  const S = { att, tgt, a, r, d: r, toHit, total, hit, crit, ac, adv, dis };
  // Push Your Luck: its own miss, rerolled for a price in hit points (v2 decides)
  if (!hit && att.pushLuck && !opt.noReact && this.pushLuckTry(S)) { r = S.d; total = S.total; hit = S.hit; crit = S.hit && (S.d === 20 || (!a._spell && S.d >= (att.critOn || 20))); }
  if (hit && !opt.noReact) {
    this.reactHitV2(S, opt);
    total = S.total; hit = S.hit; crit = S.crit; ac = S.ac;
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
  // attack-scoped buffs are spent
  this.dropBuffs(att, b => b.expiry === 'until next attack made' || b.expiry === 'hide');
  if (att.buffs.length && att.buffs.some(b => b.breakOnAct)) this.breakInvis(att, 'attacks');
  let coinHit = null;   // a coin's buff (ext.coin) is spent by the roll; the extra damage it carries is added by attackOnce on a hit
  if (att.buffs.some(b => b.expiry === 'next attack roll')) { coinHit = att.buffs.filter(b => b.expiry === 'next attack roll' && b.hitDmg); if (!coinHit.length) coinHit = null; this.dropBuffs(att, b => b.expiry === 'next attack roll'); }
  this.dropBuffs(tgt, b => b.expiry === 'until next attack taken');
  return { hit, crit, total: Math.round(total * 10) / 10, ac: Math.round(ac * 10) / 10, roll: r, adv: adv && !dis, dis: dis && !adv, mirror, fa, coinHit,
           auto: !!(tw && tw.autoHit), ignoreRes: !!(tw && tw.ignoreResistance) };
};

/* ----- damage, healing, death ----- */
/* a damage-cutting reaction's own limits (ext.react): roll — only an attack roll that hit (Uncanny Dodge, Deflect Attacks); types — the damage must
   include one of these (Deflect Attacks: bludgeoning, piercing, slashing). Untyped damage passes: the engine can't tell */
function reactFits(x, info) {
  const rx = x.ext && x.ext.react;
  if (!rx) return true;
  if (rx.against && info.melee !== undefined && (rx.against === 'melee') !== info.melee) return false;      // "against one melee attack" (Parry)
  if (rx.roll && !info.roll) return false;
  if (rx.types) {
    const type = String(info.type || (info.a && info.a.ext && info.a.ext.damageType) || '').toLowerCase();
    if (type && !rx.types.some(t => type.indexOf(t) >= 0)) return false;
  }
  return true;
}
Sim.prototype.damage = function (src, tgt, raw, info) {
  info = info || {};
  if (tgt.dead) return 0;
  // Warding Bond: the caster takes the same damage (the bond halves the target's; the caster's own resistances apply to its share)
  if (raw > 0 && !info.shared) for (const b of tgt.buffs) if (b.share) {
    const c = this.byId[b.src];
    if (c && c !== tgt && !c.dead && c.onBoard) this.damage(src, c, Math.floor(raw / 2), { shared: true, type: info.type, a: info.a });
  }
  // a guard on its side takes the hit instead (ext.traits allyDamaged + redirect; this.tNear is null when nobody guards)
  if (this.tNear && this.tNear.allyDamaged && info.attack && !info.redirected && raw > 0) { raw = this.tGuard(src, tgt, raw, info); if (raw <= 0) return 0; }
  // absorption and flat cuts before resistances (ext.traits beforeDamaged: absorb, reduce)
  if (tgt.traits && tgt.traits.beforeDamaged && raw > 0) { raw = this.tAbsorb(src, tgt, raw, info); if (raw <= 0) return 0; }
  if (src && src.protBy && src !== tgt && raw > 0) { const ph = this.protBy(src); if (ph && ph !== tgt) raw = Math.floor(raw / 2); }   // Ancestral Protectors: the others resist it
  // damage type against resistances, immunities and vulnerabilities
  const tm0 = info.a || info.type ? damageMultFor(info.a, tgt, info.type) : 1;
  const tm = info.ignoreRes && tm0 > 0 && tm0 < 1 ? 1 : tm0;                 // Call the Shot's insane shot: resistance ignored, immunity not
  if (raw > 0) this.learnType(tgt, info, tm);                                // what the table saw
  if (tm !== 1 && raw > 0) {
    info.typeNote = tm === 0 ? 'immune' : tm < 1 ? 'resisted' : tm > 1 ? 'vulnerable' : '';
    if (tm === 0 && this.record) this.ev('effect', `${tgt.name} is immune to ${info.type || (info.a && (bestTypeFor(info.a, tgt) || info.a.ext.damageType))} damage`, { uid: tgt.uid });
  }
  const dtm = this.multBuff(tgt, 'damageTakenMultiplier');
  let cut = this.sumBuff(tgt, 'damageReduction', false);
  for (const b of tgt.buffs) if (b.oncePerTurn && b.data.damageReduction !== undefined) {          // Resistance: once a turn
    if (b.usedSeq === this.turnSeq) cut -= avgDice(b.data.damageReduction); else if (raw > 0 && tm > 0) b.usedSeq = this.turnSeq;
  }
  let dmg = Math.max(0, raw * tm * (info.ignoreRes && dtm < 1 ? 1 : dtm) - cut);
  dmg = Math.floor(dmg);
  if (dmg <= 0) return 0;
  if (src && src.team !== tgt.team) this.seeDealt(src, info, dmg);          // what types src is seen to deal (kTypeShare; nothing in play reads it otherwise)
  // a defensive reaction on the target that reduces damage (e.g. "until next attack taken" resistance)
  if (info.attack && tgt.reaction && !this.incap(tgt) && tgt.hp > 0) {
    const r = tgt.actions.find(x => x.actionSlot === 4 && x.type === 'buff' && x.target === 'self' && x.buff && x.buff.ac === undefined &&
      (x.buff.damageTakenMultiplier !== undefined || x.buff.damageReduction !== undefined) && reactFits(x, info) && this.usable(tgt, x) && this.condOk(tgt, x));
    if (r && this.v2ReactOk(tgt, r, dmg, src, info)) {
      tgt.reaction = false; this.spend(tgt, r);
      const red = Math.floor(Math.max(0, dmg * (typeof r.buff.damageTakenMultiplier === 'number' ? r.buff.damageTakenMultiplier : 1) - avgDice(r.buff.damageReduction || 0)));
      this.ev('react', `${tgt.name} uses ${r.name} (${dmg} → ${red})`, { uid: tgt.uid });
      dmg = red;
      if (dmg <= 0) { if (r.ext && r.ext.react && r.ext.react.redirect) this.reactRedirect(tgt, r, src, info); return 0; }
    }
  }
  src.dmgDealt += dmg; tgt.dmgTaken += dmg;
  // Regeneration's clauses (regenTick): damage of a type that stops it, damage of a type it needs to have dealt on its turn
  if (tgt.regenStop && tgt.regenStop.length) { const ty = tTypeOf(info); if (ty && tgt.regenStop.some(s => ty.indexOf(s) >= 0)) tgt.regenOff = true; }
  if (src.regen && this.current === src) src.regenDealt = (src.regenDealt || '') + '|' + tTypeOf(info);
  if (tgt.traits && tgt.traits.onDamaged) this.traitRun(tgt, 'onDamaged', { src, a: info.a, attack: !!info.roll, dmg, dtype: tTypeOf(info) });    // Patience: half of it lost to any damage, on its own turn too; a retaliation (damage to: other)
  this.learnDmg(src, tgt, dmg, info);
  if (info.attack && src.team !== tgt.team) tgt.lastAttacker = src.uid;
  if (src.swallowedBy === tgt.uid) tgt.insideDamage.set(src.uid, (tgt.insideDamage.get(src.uid) || 0) + dmg);
  if (tgt.temp) { const a = Math.min(tgt.temp, dmg); tgt.temp -= a; dmg -= a; if (tgt.temp <= 0) this.dropBuffs(tgt, b => b.whileTemp); }
  if (tgt.buffs.some(b => b.endsOnDamage)) { this.dropBuffs(tgt, b => b.endsOnDamage); this.ev('effect', `${tgt.name} snaps out of it`, { uid: tgt.uid }); }
  if (tgt.hp <= 0) {
    if (tgt.isPC && !tgt.dead) {
      if (dmg >= tgt.maxHp) { this.kill(tgt, src, 'massive damage'); return dmg; }
      tgt.stable = false;
      tgt.deathF += info.crit ? 2 : 1;
      this.ev('deathsave', `${tgt.name} takes damage while down (${tgt.deathF} failure${tgt.deathF > 1 ? 's' : ''})`, { uid: tgt.uid });
      if (tgt.deathF >= 3) this.kill(tgt, src, 'death saves');
    }
    return dmg;
  }
  const overflow = dmg - tgt.hp;
  tgt.visLost = (tgt.visLost || 0) + Math.min(dmg, tgt.hp);
  tgt.netLost = (tgt.netLost || 0) + dmg;                 // the hit as the table saw it, not cut to the HP it had left
  tgt.hp = Math.max(0, tgt.hp - dmg);
  // Death Ward (pre-fight): the first drop to 0 HP, or a killing blow, leaves it at 1 HP and the spell ends
  if (tgt.hp <= 0 && tgt.deathWard) { tgt.deathWard = false; tgt.hp = 1; this.ev('react', `${tgt.name}'s Death Ward holds: 1 HP instead of 0`, { uid: tgt.uid }); }
  // Relentless Rage: dropped to 0 while raging, a Con save (DC 10, +5 each time) leaves it standing
  if (tgt.hp <= 0 && tgt.relentless && !(tgt.isPC && overflow >= tgt.maxHp) && tgt.buffs.some(b => b.name === 'Rage')) {
    const n = tgt.uses.get('__relentless') || 0, dc = 10 + 5 * n, roll = this.R.d(20) + this.saveBonusFor(tgt, 'con');
    tgt.uses.set('__relentless', n + 1);
    if (roll >= dc) { tgt.hp = tgt.relentless.hp; this.ev('react', `${tgt.name}'s Relentless Rage keeps it up (Con ${Math.round(roll)} vs DC ${dc}, ${tgt.hp} HP)`, { uid: tgt.uid }); }
  }
  // custom mechanics after the damage came off (ext.traits, afterDamaged): a phase at a share of its HP; one that heals it at 0 keeps it up
  if (tgt.traits && tgt.traits.afterDamaged) this.traitRun(tgt, 'afterDamaged', { src, a: info.a, attack: !!info.roll, dmg, dtype: tTypeOf(info) });
  this.learnHp(tgt);
  if (tgt.hp <= 0) {
    if (tgt.isPC && overflow >= tgt.maxHp) this.kill(tgt, src, 'massive damage');
    else if (tgt.isPC) this.downPC(tgt);
    else this.kill(tgt, src, '');
    this.trigger(src, -2, tgt);
    if (!tgt.dead || !tgt.isPC) this.trigger(tgt, -1, src);
  } else if (info.attack && src !== tgt) {
    this.onDamaged(tgt, src);
  }
  // concentration check: Con save, DC 10 or half the damage, at most 30 (2024)
  if (tgt.concentrating && tgt.hp > 0 && !tgt.dead && dmg > 0) {
    const dc = Math.min(30, Math.max(10, Math.floor(dmg / 2)));
    // the normal save path (Con bonus, Bless/Bane, advantage and disadvantage, Luck, Indomitable); this runs inside other
    // rolls, so the save context they set (_saveDmg…) is put aside and restored. Legendary Resistance and Luck read the
    // stakes, and a lost spell is not a danger condition, so neither is spent here.
    const keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf];
    this._saveDmg = 0; this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveHalf = 0;
    const s = this.saveRoll(tgt, dc, null, 'con', { bonus: this.concBonusOf(tgt), conc: true, adv: tgt.warCaster });
    [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf] = keep;
    if (!s.success) this.endConcentration(tgt, `Con save ${Math.round(s.total)} vs DC ${dc}`);
  }
  // "…each time it takes damage, it repeats the save" (Hideous Laughter: with advantage)
  if (tgt.hp > 0 && !tgt.dead && dmg > 0) for (const b of tgt.buffs.slice()) {
    if (!b.saveOnDamage || typeof b.dc !== 'number' || b.dc >= 99 || tgt.buffs.indexOf(b) < 0) continue;
    this._saveMagic = !!b.magic;
    const s = this.saveRoll(tgt, b.dc, this.byId[b.src] || null, b.saveAbility, { adv: b.saveOnDamage === 'adv' });
    this._saveMagic = false;
    if (s.success) { tgt.buffs = tgt.buffs.filter(x => x !== b); this._flyMapVer = -1; this._rmCache = null; this.ev('save', `${tgt.name} is hurt out of ${b.name} (${s.total} vs DC ${b.dc}${b.saveOnDamage === 'adv' ? ', advantage' : ''})`, { uid: tgt.uid }); }
  }
  return dmg;
};
Sim.prototype.applyZones = function () {
  const T = this.T, N = this.W * this.H;
  if (!T.baseRough) T.baseRough = T.rough.slice();
  T.rough = T.baseRough.slice();
  for (const z of this.zones || []) if (z.rough) z.cells.forEach(i => { if (i >= 0 && i < N) T.rough[i] = 1; });
  // sight (docs/ai-v2.md "Phase 10"): T.fog blocks sight (fog and magical darkness), T.fogOnly the fog alone, T.mdark magical darkness,
  // T.sunZ sunlight from a spell (3 inside, 1 in the dim ring as far again around it)
  const fogZ = (this.zones || []).filter(z => z.fog || z.dark), only = fogZ.filter(z => z.fog), dark = fogZ.filter(z => z.dark), sun = (this.zones || []).filter(z => z.light);
  const mark = (list, init) => { if (!list.length) return null; const m = new Uint8Array(N); for (const z of list) z.cells.forEach(i => { if (i >= 0 && i < N) m[i] = init; }); return m; };
  T.fog = mark(fogZ, 1); T.fogOnly = mark(only, 1); T.mdark = mark(dark, 1);
  T.sunZ = null;
  if (sun.length) {
    T.sunZ = new Uint8Array(N);
    for (const z of sun) {
      const r = (z.radius || 60) / 5, cx = z.at ? z.at.x : 0, cy = z.at ? z.at.y : 0;
      for (let y = Math.max(0, cy - 2 * r); y <= Math.min(this.H - 1, cy + 2 * r); y++) for (let x = Math.max(0, cx - 2 * r); x <= Math.min(this.W - 1, cx + 2 * r); x++) { const i = x + y * this.W; if (!T.sunZ[i]) T.sunZ[i] = 1; }
      z.cells.forEach(i => { if (i >= 0 && i < N) T.sunZ[i] = 3; });
    }
  }
  T.losC = new Map(); T.covC = new Map(); T.fogOC = new Map(); this._sightOn = undefined; this._lm = null;
  T.any = T.any || (this.zones || []).length > 0;
  this.boardChanged();
};
/* ----- damage zones (ext.zone.dmg): Spirit Guardians, Moonbeam, Wall of Fire… hurt whoever is in them as the rounds go by.
   A creature takes the spell's save-for-damage when it starts its turn in the zone or moves into it (or the zone moves onto it),
   at most once a round per zone; the cast itself counts as that round's hit. A zone with ext.zone.follow moves with its caster;
   it ends when concentration does, or after ext.hold rounds ----- */
Sim.prototype.zoneCells = function (z) {
  if (!z.follow) return z.cells;
  const s = this.byId[z.src];
  if (!s || s.x === undefined) return z.cells;
  if (s.removed) return NO_CELLS;                       // it went with its caster (Maze): nothing here is in it
  const key = s.x + ',' + s.y;
  if (z._at !== key) { z._at = key; z._cells = new Set(this.cellsFor(z.spec, s.x, s.y, s.x, s.y, s.x, s.y).map(c => c[0] + c[1] * this.W)); }   // walls and sight lines cut it, as for an instant burst
  return z._cells;
};
const NO_CELLS = new Set();
Sim.prototype.zoneHit = function (z, t) {
  const s = this.byId[z.src];
  if (!s || t.dead || !t.onBoard || z.hit[t.uid] === this.round) return;
  if (z.spare && t.team === s.team) return;            // the creatures the caster picked to spare
  z.hit[t.uid] = this.round;
  let act = z.act;
  if (act.riderEffect && t.buffs.some(b => b.id === act.id && b.src === s.uid)) act = Object.assign({}, act, { riderEffect: null });   // already held
  const at = this.mark(), keepC = this._coverFrom;
  this._coverFrom = null;
  try { this.resolveAttackAction(s, act, [t], { aura: true }); } finally { this._coverFrom = keepC; }
  this.hoist(at);
};
/* start of u's turn */
Sim.prototype.zoneTick = function (u) {
  if (!this.zones || !this.zones.length || !u.onBoard) return;
  for (const z of this.zones.slice()) if (z.dmg && !u.dead && this.coversIn(this.zoneCells(z), u)) this.zoneHit(z, u);
};
/* after u has moved: it walked into a zone, or it is the caster and its zone has moved onto others */
Sim.prototype.zoneEnter = function (u) {
  if (!this.zones || !this.zones.length) return;
  for (const z of this.zones.slice()) {
    if (!z.dmg) continue;
    if (z.follow && z.src === u.uid) {
      this.zoneShift(z);
      for (const o of this.units.slice()) if (o !== u && o.onBoard && !o.dead && this.coversIn(this.zoneCells(z), o)) this.zoneHit(z, o);
    } else if (!u.dead && u.onBoard && this.coversIn(this.zoneCells(z), u)) this.zoneHit(z, u);
  }
};
Sim.prototype.zoneShift = function (z) {
  if (!this.record) return;
  const cells = [...this.zoneCells(z)];
  this.ev('zoneEnd', `${z.name} moves`, { uid: z.src, zid: z.zid });
  z.zid = this.zoneSeq = (this.zoneSeq || 0) + 1;
  this.ev('zone', `${z.name} follows its caster`, { uid: z.src, zid: z.zid, cells: cells.map(i => [i % this.W, (i / this.W) | 0]), zkind: 'dmg' });
};
/* a damage zone whose duration has run out */
Sim.prototype.expireZones = function () {
  for (const z of (this.zones || []).slice()) {
    if (!z.dmg || this.round <= z.until) continue;
    const s = this.byId[z.src];
    if (s && s.concentrating === z.id) this.endConcentration(s, 'the spell runs out');
    else if (this.zones.includes(z)) { this.zones = this.zones.filter(x => x !== z); this.ev('zoneEnd', `${z.name} fades`, { uid: z.src, zid: z.zid }); this.applyZones(); }
  }
};
/* an area attack that deals fire damage (it sets fuel alight) */
const fireArea = a => !!(a && a.ext && /\bfire\b/i.test(String(a.ext.damageType || '')));
/* ----- painted hazards and fire (docs/ai-v2.md "Map features") -----
   A creature on a hazard square (the worst under its body, on the ground) takes its damage when it enters (each step, a push, a landing) or
   starts its turn there, once a round per hazard kind. */
Sim.prototype.hazardHit = function (u) {
  if (!this.T.anyHz || !u || u.dead || !u.onBoard) return 0;
  const hz = this.hazardOn(u.x, u.y, u.n || 1, u.alt || 0);
  if (!hz) return 0;
  const key = u.uid + ':' + hz.id;
  if (!this.hzHits) this.hzHits = new Map();
  if (this.hzHits.get(key) === this.round) return 0;
  this.hzHits.set(key, this.round);
  const at = this.mark();
  const d = this.damage(u, u, Math.max(0, Math.floor(rollDice(hz.dice, this.R, false))), { type: hz.type });
  u.dmgDealt -= d;      // the ground hurt it; it is no one's damage dealt
  this.ev('digest', `${u.name} takes ${d} ${hz.type} damage from the ${hz.name}`, { uid: u.uid, target: u.uid, dmg: d });
  this.hoist(at);
  return d;
};
/* the fire state for this fight: per square 0 not burning, n > 0 the rounds a fuel square has burnt, -1 burnt out (null: no fuel on the map) */
Sim.prototype.fireSetup = function () {
  const T = this.T;
  this.fire = null; this.hzHits = new Map();
  if (!T.anyFuel) return;
  const N = this.W * this.H, f = this.fire = new Int8Array(N);
  if (T.hz) for (let i = 0; i < N; i++) if (T.fuel[i] && T.hz[i] === HAZARDS.fire.id) f[i] = 1;
};
/* fuel squares caught by a fire area (Fireball, Burning Hands, a red dragon's breath) catch fire */
Sim.prototype.ignite = function (cells, u) {
  if (!this.fire) return 0;
  const T = this.T, W = this.W, lit = [];
  for (const c of cells) {
    const i = c[0] + c[1] * W;
    if (i < 0 || i >= this.fire.length || !T.fuel[i] || this.fire[i] !== 0 || (T.hz && T.hz[i])) continue;
    lit.push(i);
  }
  if (!lit.length) return 0;
  this.fireSet(lit, [], u ? `${u.name}'s fire sets ${lit.length} square${lit.length > 1 ? 's' : ''} alight` : '');
  return lit.length;
};
Sim.prototype.fireSet = function (lit, out, why) {
  const T = this.T, W = this.W, N = W * this.H;
  if (!T.hz) T.hz = new Uint8Array(N);
  for (const i of lit) { T.hz[i] = HAZARDS.fire.id; this.fire[i] = 1; }
  for (const i of out) { T.hz[i] = 0; this.fire[i] = -1; }
  T.anyHz = false;
  for (let i = 0; i < N; i++) if (T.hz[i]) { T.anyHz = true; break; }
  this.lightPaint();
  this.boardChanged();
  if (this.record) {
    const xy = list => list.map(i => [i % W, (i / W) | 0]);
    if (lit.length) { const zid = this.zoneSeq = (this.zoneSeq || 0) + 1; this.ev('zone', why || `the fire spreads (${lit.length} square${lit.length > 1 ? 's' : ''})`, { zid, cells: xy(lit), zkind: 'fire' }); }
    if (out.length) { const zid = this.zoneSeq = (this.zoneSeq || 0) + 1; this.ev('zone', `the fire burns out on ${out.length} square${out.length > 1 ? 's' : ''}`, { zid, cells: xy(out), zkind: 'ash' }); }
  }
};
/* the start of a round: every burning fuel square sets each fuel neighbour alight with chance FIRE.spread, and burns out after FIRE.burn rounds.
   Nothing is rolled while no fuel burns. */
Sim.prototype.fireTick = function () {
  const f = this.fire;
  if (!f) return;
  const T = this.T, W = this.W, H = this.H, lit = [], out = [], seen = new Set();
  let any = false;
  for (let i = 0; i < f.length; i++) if (f[i] > 0) { any = true; break; }
  if (!any) return;
  for (let i = 0; i < f.length; i++) {
    if (!(f[i] > 0)) continue;
    const x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = nx + ny * W;
      if (!T.fuel[n] || f[n] !== 0 || T.hz[n] || seen.has(n)) continue;
      if (this.R() < FIRE.spread) { lit.push(n); seen.add(n); }
    }
    if (++f[i] > FIRE.burn) out.push(i);
  }
  if (lit.length || out.length) this.fireSet(lit, out);
};
Sim.prototype.endConcentration = function (u, why) {
  if (!u.concentrating) return;
  const id = u.concentrating;
  if ((this.zones || []).some(z => z.src === u.uid && z.id === id)) {
    this.zones.filter(z => z.src === u.uid && z.id === id).forEach(z => this.ev('zoneEnd', z.dmg ? `${z.name} fades` : `the ${z.fog ? 'fog' : z.dark ? 'darkness' : z.light ? 'sunlight' : 'difficult ground'} fades`, { uid: u.uid, zid: z.zid }));
    this.zones = this.zones.filter(z => !(z.src === u.uid && z.id === id)); this.applyZones();
  }
  u.concentrating = null;
  if (u.arc && why && !/^casts /.test(why) && this.record) this.ev('effect', `${u.name}'s Witch Bolt ends (${why})`, { uid: u.uid });
  u.arc = null;
  if (this.fields &&this.fields.length && this.fields.some(f => f.src === u.uid && f.id === id)) {      // a d20 field held by concentration (D1)
    this.fields = this.fields.filter(f => !(f.src === u.uid && f.id === id));
    if (this.record) this.ev('effect', `${(u.actions.find(a => a.id === id) || {}).name || 'The field'} ends`, { uid: u.uid });
  }
  if (this.awayN) for (const o of this.units) if (o.removed && o.removed.by === u.uid && o.removed.id === id) this.comeBack(o, why);   // the spell ends: Banishment's, Maze's target returns
  if (this.summonN) for (const o of this.units) if (o.summon && o.summon.conc && o.summon.by === u.uid && o.summon.id === id && !o.dead) this.dismiss(o, /^casts /.test(why || '') ? u.name + ' ' + why : u.name + ' loses concentration' + (why ? ': ' + why : ''));   // its summons vanish
  let any = false;
  this._flyMapVer = -1;
  for (const o of this.units) {
    const gone = o.buffs.filter(b => b.src === u.uid && b.id === id);
    if (!gone.length) continue;
    o.buffs = o.buffs.filter(b => !(b.src === u.uid && b.id === id)); any = true;
    // Haste ends: Incapacitated with speed 0 until the end of its next turn
    if (gone.some(b => b.haste) && !o.dead) {
      o.buffs.push({ id: 'lethargy', name: 'Lethargy', src: o.uid, data: { condition: 'Incapacitated' }, expiry: 'until the end of its next turn', speedMult: 0, endTurn: (o.turnNo || 0) + 1 });
      if (this.record) this.ev('effect', `${o.name} is overcome by lethargy as Haste ends`, { uid: o.uid });
    }
    for (const b of gone) if (b.flyWas) {           // Fly ends: the speed it gave goes, and a creature up in the air falls
      o.fly = b.flyWas.fly; o.speed = b.flyWas.speed; if (o.hover === 'spell') o.hover = false;
      this._flyMapVer = -1; this.fallCheck(o);
    }
  }
  if (any) { this._rmCache = null; this._sightOn = undefined; }
  const sp = u.actions.find(a => a.id === id);
  if (any && why && !/^casts /.test(why)) this.ev('effect', `${u.name} loses concentration on ${sp ? sp.name : 'a spell'}${why ? ' (' + why + ')' : ''}`, { uid: u.uid });
};
Sim.prototype.downPC = function (u) {
  this.boardChanged();
  this.endConcentration(u, 'knocked out');
  this.dropBuffs(u, b => b.endsOnIncap);
  u.hp = 0; u.deathS = 0; u.deathF = 0; u.stable = false; u.everDowned = true; u.downs++;
  this.dropBuffs(u, b => b.data.duration !== 'entire encounter');
  this.releaseGrappleOf(u);
  this.mountOff(u, 'its mount drops');
  this.ev('down', `${u.name} drops to 0 HP and falls unconscious`, { uid: u.uid });
  if (u.alt > 0) this.fallCheck(u);
};
Sim.prototype.kill = function (u, src, why) {
  this.boardChanged();
  u.alt = 0;
  this.endConcentration(u, 'slain');
  u.hp = 0; u.dead = true;
  if (u.isPC) { u.diedRound = this.round; u.diedFight = this.fightNo; }
  this.releaseGrappleOf(u);
  this.mountOff(u, 'its mount drops');
  // whoever it swallowed tumbles out
  for (const vid of u.inside.slice()) this.expel(u, this.byId[vid], 'freed');
  if (u.swallowedBy) { const w = this.byId[u.swallowedBy]; if (w) w.inside = w.inside.filter(x => x !== u.uid); }
  if (!u.isPC) u.onBoard = false;
  this.ev('death', u.isPC ? `${u.name} dies${why ? ' (' + why + ')' : ''}` : u.summon ? `${u.name} drops to 0 HP and disappears` : `${u.name} is slain`, { uid: u.uid });
  if (u.summon && u.summon.conc) this.summonGone(u);
};
/* ----- summons and companions (docs/ai-v2.md "Summons and companions") ----- */
/* casting a summon (ext.summon): its creatures, made at the slot level it was cast at, appear near the caster and join the order */
Sim.prototype.summonCast = function (u, a) {
  const def = a.ext.summon, base = a._spell ? a._spell.level : (+def.level || 0), L = a._spell && a._spell.level ? (u.castLevel || base) : base;
  const k = Math.max(0, L - base), n = Math.max(1, Math.floor((+def.count || 1) + (+def.countUp || 0) * k));
  const conc = !!(concSpell(a) && u.concentrating === a.id);         // spend() took up the concentration
  // what this action made before goes (one Eldritch Cannon at a time); a concentration spell's went when spend() ended the old casting
  if (this.summonN) for (const o of this.units) if (o.summon && o.summon.by === u.uid && o.summon.id === a.id && !o.dead) this.dismiss(o, 'replaced');
  const name = String(a.name).replace(/ \(L\d\)$/, ''), made = [];
  for (let i = 0; i < n; i++) {
    const o = makeUnit(summonTemplate(def, L, base, u, a.id), u.team, i, n, false);
    this.summonSeq = (this.summonSeq || 0) + 1;
    o.uid += '#' + this.summonSeq; o.key += '#' + this.summonSeq;
    o.owner = u.uid;
    o.summon = { by: u.uid, id: a.id, conc, until: a.ext.hold ? this.round + a.ext.hold - 1 : 1e9, command: def.command === 'bonus' ? 'bonus' : 'free',
      idle: def.idle === 'none' ? 'none' : 'dodge', turn: def.turn === 'roll' ? 'roll' : 'after', name };
    const at = this.summonSpot(o, u, +def.near || 30);
    if (!at) break;                                                       // no room for it
    o.x = at.x; o.y = at.y;
    this.addUnit(o, u);
    made.push(o);
  }
  this.ev('summon', made.length ? `${u.name}: ${name} — ${made.map(o => o.name).join(', ')} appear${made.length === 1 ? 's' : ''}` : `${u.name}: ${name} — there is no room for it`, { uid: u.uid, target: made[0] && made[0].uid, made: made.map(o => o.uid) });
  return true;
};
/* where a summon appears: a square its body fits, within near ft of its owner and in its sight, from which it can act soonest (closest to
   being in reach of a foe with its best attack), then nearest its owner */
Sim.prototype.summonSpot = function (o, u, near) {
  const R = Math.max(1, Math.round(near / 5)), foes = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e));
  let reach = 5;
  for (const a of o.actions) if (a.type === 'atk' && a.actionSlot === 0) reach = Math.max(reach, a._range || 5);
  const mn = this._mn; this._mn = o.n || 1;
  let best = null;
  for (let y = u.y - R; y <= u.y + R; y++) for (let x = u.x - R; x <= u.x + R; x++) {
    if (!this.fits(o, x, y) || this.gapTo(x, y, o.n, u) * 5 > near || !this.losB(u.x, u.y, u.n, x, y, o.n)) continue;
    let gap = 0;
    if (foes.length) { gap = Infinity; for (const e of foes) gap = Math.min(gap, Math.max(0, this.distXY(x, y, e) - reach)); }
    const sc = gap * 100 + this.gapTo(x, y, o.n, u);
    if (!best || sc < best.sc) best = { x, y, sc };
  }
  this._mn = mn;
  return best;
};
/* a summon goes: its spell ends, its time runs out, the fight ends, something replaces it. Off the board for good */
Sim.prototype.dismiss = function (o, why) {
  if (o.dead) return;
  this.boardChanged(); this._flyMapVer = -1;
  if (o.removed) { o.removed = null; this.awayN = Math.max(0, (this.awayN || 0) - 1); }      // away when its spell ended: it does not come back
  o.alt = 0;
  this.endConcentration(o, 'gone');
  o.dead = true; o.fled = 'vanished'; o.onBoard = false;
  this.releaseGrappleOf(o);
  if (o.grappledBy) { o.grappledBy = null; o.grappleInfo = null; }
  for (const vid of o.inside.slice()) this.expel(o, this.byId[vid], 'freed');
  if (o.swallowedBy) { const w = this.byId[o.swallowedBy]; if (w) w.inside = w.inside.filter(x => x !== o.uid); o.swallowedBy = null; }
  this.ev('flee', `${o.name} vanishes${why ? ' (' + why + ')' : ''}`, { uid: o.uid });
};
/* the last creature a concentration summon made is gone: the spell has nothing left to hold, its caster stops concentrating on it */
Sim.prototype.summonGone = function (o) {
  const S = o.summon, ow = this.byId[S.by];
  if (!ow || ow.concentrating !== S.id) return;
  if (this.units.some(x => x !== o && x.summon && x.summon.by === S.by && x.summon.id === S.id && !x.dead)) return;
  this.endConcentration(ow, 'its summons are gone');
  if (this.record) this.ev('effect', `${ow.name}'s ${S.name} ends: nothing is left of it`, { uid: ow.uid });
};
/* round start: summons whose time is up go */
Sim.prototype.summonTick = function () {
  for (const o of this.units) if (o.summon && !o.dead && this.round > o.summon.until) {
    const ow = this.byId[o.summon.by];
    if (o.summon.conc && ow && ow.concentrating === o.summon.id) this.endConcentration(ow, 'the spell runs out');
    else this.dismiss(o, 'the spell runs out');
  }
};
/* a 'bonus' companion acts freely when its owner is not there to command it (incapacitated, down, away, gone) */
Sim.prototype.ownerCommands = function (o) {
  const ow = this.byId[o.owner];
  return !!(ow && !ow.dead && ow.hp > 0 && ow.onBoard && !ow.removed && !this.incap(ow));
};
/* ----- removed from the fight: Banishment, Maze, Plane Shift (docs/ai-v2.md "Removed from the fight") -----
   A removed creature is off the board (onBoard false, as a swallowed one), so nothing targets, catches or meets it; t.removed says what
   holds it there: { kind, by (caster uid), id (the spell's action id: the caster's concentration), name, home, until (last round), dc } */
Sim.prototype.removeFrom = function (t, u, a) {
  const X = a.ext.remove;
  this.boardChanged();
  if (X.forGood) { this.goneForGood(t, `${u.name}'s ${a.name}`); return; }
  t.removed = { kind: X.kind, by: u.uid, id: a.id, name: String(a.name).replace(/ \(L\d\)$/, ''), home: { x: t.x, y: t.y }, until: X.conc ? u.concUntil : this.round, dc: X.dc || 0 };
  this.awayN = (this.awayN || 0) + 1;
  this.mountOff(t, 'its mount vanishes');
  t.onBoard = false; this._flyMapVer = -1;
  this.releaseGrappleOf(t);
  if (t.grappledBy) { t.grappledBy = null; t.grappleInfo = null; }
  for (const vid of t.inside.slice()) this.expel(t, this.byId[vid], 'freed');
  this.ev('effect', X.kind === 'wall' || X.kind === 'sphere' ? `${t.name} is shut away behind ${t.removed.name}` : X.kind === 'maze' ? `${t.name} vanishes into a labyrinthine demiplane (${t.removed.name})` : `${t.name} is banished to a harmless demiplane (${t.removed.name})`, { uid: u.uid, target: t.uid });
  if (X.kind === 'banishment') this.endConcentration(t, 'banished');     // Incapacitated there: its own concentration ends (2024)
};
/* out for the rest of the day: Banishment's full minute on an Aberration, Celestial, Elemental, Fey or Fiend; 2014 Plane Shift */
Sim.prototype.goneForGood = function (t, why) {
  this.boardChanged();
  if (t.removed) { t.removed = null; this.awayN = Math.max(0, (this.awayN || 0) - 1); }
  t.alt = 0;
  this.endConcentration(t, 'gone');
  this.mountOff(t, 'its mount vanishes');
  t.dead = true; t.fled = 'banished'; t.onBoard = false;
  this.releaseGrappleOf(t);
  if (t.grappledBy) { t.grappledBy = null; t.grappleInfo = null; }
  for (const vid of t.inside.slice()) this.expel(t, this.byId[vid], 'freed');
  this.ev('flee', `${t.name} is sent to another plane for good (${why})`, { uid: t.uid });
};
/* the spell that holds it ends: back in the space it left, or the nearest one its body fits */
Sim.prototype.comeBack = function (o, why) {
  const R = o.removed;
  if (!R) return;
  o.removed = null; this.awayN = Math.max(0, (this.awayN || 0) - 1);
  if (o.dead) return;
  let at = this.fits(o, R.home.x, R.home.y) ? R.home : null;
  for (let r = 1; !at && r < Math.max(this.W, this.H); r++) for (let dy = -r; dy <= r && !at; dy++) for (let dx = -r; dx <= r && !at; dx++)
    if (Math.max(Math.abs(dx), Math.abs(dy)) === r && this.fits(o, R.home.x + dx, R.home.y + dy)) at = { x: R.home.x + dx, y: R.home.y + dy };
  if (!at) at = R.home;
  o.x = at.x; o.y = at.y; o.onBoard = true;
  this.boardChanged(); this._flyMapVer = -1;
  this.ev('effect', `${o.name} reappears${at === R.home ? '' : ' nearby'}: ${R.name} ends (${why || 'the spell ends'})`, { uid: o.uid });
  if (o.alt > 0) this.fallCheck(o);
};
/* an Intelligence check (Maze's Study): the Int modifier from the statblock's scores, else its Int save */
Sim.prototype.intCheck = function (u) {
  const sc = u.tpl && u.tpl.ext && u.tpl.ext.scores;
  return sc && typeof sc.int === 'number' ? Math.floor((sc.int - 10) / 2) : this.saveBonusFor(u, 'int');
};
/* casting a removal (a debuff with ext.remove): Plane Shift's touch first, then the save (Maze: none), then away it goes */
Sim.prototype.removeCast = function (u, a, targets) {
  const X = a.ext.remove;
  // an innate copy (a statblock's "1/day: Banishment") has no spellbook concentration: the spell brings its own
  if (X.conc && u.concentrating !== a.id) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = u.castLevel || 0; u.concUntil = this.round + ((a.ext && a.ext.hold) || 10) - 1; }
  for (const t of targets) {
    if (t.team === u.team || t.dead || !t.onBoard) continue;
    if (X.attack) {
      const atk = Object.assign({}, a, { type: 'atk', toHit: X.toHit !== undefined ? X.toHit : Number(avgDice(a.saveDC)) - 8, _range: 5 });
      const r = this.attackRoll(u, t, atk);
      if (!r.hit) { this.ev('attack', `${u.name} → ${t.name}: ${a.name}, melee spell attack ${r.total} vs AC ${r.ac} — misses`, { uid: u.uid, target: t.uid, hit: false, dmg: 0 }); continue; }
    }
    const dc = Number(avgDice(a.saveDC)), sab = a.ext.saveAbility;
    let s = { success: false };
    if (dc < 99) {
      this._saveStakes = 1; this._saveA = a; this._saveCond = a.buff && a.buff.condition; this._saveDmg = X.forGood ? t.hp : 0;   // for good: as bad as dropping
      s = this.saveRoll(t, dc, u, sab);
      this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveDmg = 0;
    }
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc >= 99 ? '—' : dc}${sab && dc < 99 ? ' ' + sab.toUpperCase() : ''} — ${s.success ? 'saved' : 'affected (' + (X.forGood ? 'sent away' : 'removed') + ')'}`,
      { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: this.dist(u, t) > 5 });
    if (!s.success) this.removeFrom(t, u, a);
  }
  return true;
};
/* Regeneration (docs/ai-v2.md "Boss kit self-care"): a passive self heal at the start of its turn, or at the end with ext.regen.at 'end';
   ext.regen.stopBy: damage of those types since the last check turns it off once; ext.regen.ifDealt: only if it dealt that type this turn */
Sim.prototype.regenTick = function (u, when) {
  let checked = false;
  for (const a of u.regen) {
    const R = (a.ext && a.ext.regen) || {};
    if ((R.at === 'end' ? 'end' : 'start') !== when) continue;
    if (u.dead || u.hp <= 0 || !u.onBoard) break;
    if (R.stopBy) { checked = true; if (u.regenOff) { if (this.record) this.ev('effect', `${u.name}'s ${a.name} doesn't work this turn`, { uid: u.uid }); continue; } }
    if (R.ifDealt && (u.regenDealt || '').indexOf(String(R.ifDealt).toLowerCase()) < 0) continue;
    if (u.hp >= u.maxHp || !this.usable(u, a) || !this.condOk(u, a)) continue;
    this.spend(u, a);
    const was = u.hp;
    this.heal(u, u, rollDice(a.amount, this.R, false));
    if (this.record) this.ev('heal', `${u.name} regains ${u.hp - was} HP (${a.name})`, { uid: u.uid, target: u.uid });
  }
  if (checked) u.regenOff = false;
};
Sim.prototype.heal = function (src, tgt, amt, temp) {
  if (tgt.dead) return;
  amt = Math.max(0, Math.round(amt));
  if (temp) {
    // scaled temp HP for spells cast with bigger slots (Armor of Agathys 5 per level) is already in amt
    tgt.temp = Math.max(tgt.temp, amt); return;
  }
  const was = tgt.hp;
  tgt.hp = Math.min(tgt.maxHp, tgt.hp + amt);
  if (was <= 0) this.boardChanged();
  src.healed += tgt.hp - was;
  tgt.visLost = Math.max(0, (tgt.visLost || 0) - (tgt.hp - was));
  tgt.netLost = Math.max(0, (tgt.netLost || 0) - (tgt.hp - was));
  this.seeBloodied(tgt);
  if (tgt.hp > was && tgt.startFull && this.keen(otherTeam(tgt.team))) this.learnBounds(tgt, this.kind(otherTeam(tgt.team), tgt));
  if (src !== tgt && tgt.hp > was) this.learnHeal(src);
  if (was <= 0 && tgt.hp > 0) { tgt.deathS = 0; tgt.deathF = 0; tgt.stable = false; this.revives[tgt.team] = (this.revives[tgt.team] || 0) + 1; }
};
Sim.prototype.releaseGrappleOf = function (u) {
  // u can no longer hold anyone
  for (const t of this.units) if (t.grappledBy === u.uid) { t.grappledBy = null; t.grappleInfo = null; }
};

/* ----- reactions on taking damage ----- */
Sim.prototype.onDamaged = function (tgt, src) {
  if (!tgt.reaction || this.incap(tgt) || tgt.hp <= 0) return;
  for (const a of tgt.actions) {
    if (a.actionSlot !== 4 || !this.usable(tgt, a) || !this.condOk(tgt, a)) continue;
    if (a.type === 'atk' && src.onBoard && this.alive(src) && this.dist(tgt, src) <= Math.max(5, a._range) && this.losU(tgt, src)) {
      // a levelled reaction spell (Hellish Rebuke) is only worth a slot when the damage matters
      let act = a;
      if (a._spell && a._spell.level) {
        const L = this.slotFor(tgt, a._spell.level), k = L - a._spell.level;
        if (k > 0 && a._spell.upcast) act = Object.assign({}, a, { dpr: a.dpr + ' + ' + Array(k).fill(a._spell.upcast).join(' + ') });
        const exp = avgDice(act.dpr) * (a.useSaves ? (a.halfOnSave ? 0.75 : 0.55) : 0.6);
        const worth = Math.min(exp, src.hp) * (src.hp <= exp ? 1.6 : 1) + (src.dpr || 0) * (src.hp <= exp ? 1 : 0);
        if (worth < this.slotCost(tgt, L)) continue;
        act = Object.assign({}, act, { name: `${a.name} (L${L})` });
      }
      tgt.reaction = false; this.spend(tgt, a);
      this.ev('react', `${tgt.name} reacts with ${act.name} against ${src.name}`, { uid: tgt.uid, target: src.uid });
      this.resolveAttackAction(tgt, act, [src], { reaction: true });
      return;
    }
    if (a.type === 'heal' && a.target === 'self') {
      tgt.reaction = false; this.spend(tgt, a);
      const amt = rollDice(a.amount, this.R, false);
      this.heal(tgt, tgt, amt, a.tempHP);
      this.ev('heal', `${tgt.name} reacts with ${a.name} (+${Math.round(amt)} HP)`, { uid: tgt.uid, target: tgt.uid });
      return;
    }
  }
};

/* ----- triggers: -1 reduced to 0, -2 reduced an enemy to 0, -3 before the encounter ----- */
Sim.prototype.trigger = function (u, slot, other) {
  for (const a of u.actions) {
    if (a.actionSlot !== slot || !this.usable(u, a) || !this.condOk(u, a)) continue;
    if (slot !== -1 && this.incap(u)) continue;
    this.spend(u, a);
    this.ev('trigger', `${u.name}: ${a.name}`, { uid: u.uid });
    this.doAction(u, a, null, { trigger: true, other });
  }
};

/* ----- executing actions ----- */
Sim.prototype.resolveAttackAction = function (u, a, targets, opt) {
  opt = opt || {};
  if (a.useSaves) {
    let dmgRoll = rollDice(a.dpr, this.R, false) + this.sumBuff(u, 'damage', true);
    const mult = this.multBuff(u, 'damageMultiplier');
    // separate uses (a routine of one save action n times): each its own roll, and the same target again when fewer are in reach
    const sep = !!(a.ext && a.ext.separate);
    if (sep) { const live = targets.filter(t => !t.dead); targets = live.slice(); for (let i = 0; live.length && targets.length < (a.targets || 1); i++) targets.push(live[i % live.length]); }
    for (let ti = 0; ti < targets.length; ti++) {
      const t = targets[ti];
      if (t.dead) continue;
      if (sep && ti > 0) dmgRoll = rollDice(a.dpr, this.R, false) + this.sumBuff(u, 'damage', true);
      // ext.saveFull: the damage lands either way, the save only keeps the rider off (Mental Prison, Feeblemind), so it saves no damage
      this._saveDmg = a.ext && a.ext.saveFull ? 0 : dmgRoll * (a.ext && a.ext.dot ? 3 : 1); this._saveHalf = a.halfOnSave ? 1 : 0; this._saveA = a;
      if (a.riderEffect && a.riderEffect.buff && DANGER_CONDS.includes(a.riderEffect.buff.condition)) this._saveStakes = 1;
      this._saveCond = a.riderEffect && a.riderEffect.buff ? a.riderEffect.buff.condition : null;
      const s = this.saveRoll(t, Number(avgDice(a.toHit)), u, a.ext && a.ext.saveAbility);
      this._saveDmg = 0; this._saveStakes = 0; this._saveCond = null; this._saveA = null;
      const at = this.mark();
      const roll = (a.ext && a.ext.dprIfHurt && t.hp < t.maxHp) ? rollDice(a.ext.dprIfHurt, this.R, false) + this.sumBuff(u, 'damage', true) : dmgRoll;
      let dmg = s.success ? (a.ext && a.ext.saveFull ? Math.floor(roll * mult) : a.halfOnSave ? Math.floor(roll * mult / 2) : 0) : Math.floor(roll * mult);
      // Evasion (Rogue, Monk 7): a Dexterity save for half takes none on a success and half on a failure, while it can act (docs/ai-v2.md "Phase 9")
      if (t.evasion && a.halfOnSave && !(a.ext && a.ext.saveFull) && a.ext && a.ext.saveAbility === 'dex' && !this.incap(t)) dmg = s.success ? 0 : Math.floor(roll * mult / 2);
      if (a.ext && a.ext.dot) {
        // no damage up front: the target is covered and burns at the start of each of its turns
        dmg = 0;
        if (!s.success) {
          const k = a._spell && u.castLevel ? u.castLevel - a._spell.level : 0;
          const dice = [a.ext.dot.dice].concat(k > 0 && a.ext.dot.upcast ? Array(k).fill(a.ext.dot.upcast) : []).join(' + ');
          this.addBuff(t, u, a, { duration: 'entire encounter' }, { dot: dice });
        }
      }
      const dealt = dmg > 0 ? this.damage(u, t, dmg, { attack: !opt.aura, a }) : 0;
      this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${avgDice(a.toHit)}${a.ext && a.ext.saveAbility && a.ext.saveAbility !== 'strdex' ? ' ' + a.ext.saveAbility.toUpperCase() : ''} save ${s.autoFail ? 'auto-fail' : s.total >= 0 ? s.total : 'auto-fail'} — ${s.success ? 'saved' : 'failed'}${dealt ? `, ${dealt} damage` : ''}`,
        { uid: u.uid, target: t.uid, hit: !s.success, dmg: dealt, ranged: this.dist(u, t) > 5 });
      this.hoist(at);
      if (!s.success && a.riderEffect) this.applyRider(u, t, a);
      if (!s.success && a.ext && a.ext.onHit) this.onHitEffects(u, t, a, dealt);    // on a failed save (Arms of Hadar: no reactions)
      this.afterHitExt(u, t, a, !s.success);
      if (!s.success && a.ext && (a.ext.later || a.ext.breakConc)) this.afterEffects(u, t, a);
    }
    this.dropBuffs(u, b => b.expiry === 'until next attack made');
    return;
  }
  if (a.ext && a.ext.arcOf) { this.arcStrike(u, a); return; }
  // attack rolls: `targets` = number of attacks, re-aimed if the target drops or leaves the board (fled, swallowed):
  // each swing then picks its own target among those in range from where it stands (v2Repick, the same scoring as the first pick)
  const tA = this._tAct && this._tAct.u === u && this._tAct.id === a.id ? this._tAct.out : null;      // Aimed Shot's swings bought with Patience
  let n = (a.targets || 1) + (tA ? tA.extra : 0);
  if (!(a.ext && a.ext.darts) && u.buffs.some(b => b.slowed)) n = 1;          // Slow: one attack
  const keepMan = this._manUsed; this._manUsed = false;                    // a maneuver: once an action (attackOnce)
  const cast = targets[0];
  try { this.resolveSwings(u, a, targets, opt, tA, n); } finally { this._manUsed = keepMan; }
  // Witch Bolt: the arc forms hit or miss; the follow-up is there from the next turn
  if (a.ext && a.ext.arc && cast && !u.dead && u.concentrating === a.id) {
    u.arc = { id: a.id, t: cast.uid, turn: u.turnNo || 0 };
    this.arcN = 1;
    this.arcCheck();
  }
};
/* after a hit or a failed save: more damage at the end of its next turn (ext.later), concentration broken (ext.breakConc) */
Sim.prototype.afterEffects = function (u, t, a) {
  const x = a.ext;
  if (x.breakConc && t.concentrating) this.endConcentration(t, `${u.name}'s ${a.name}`);
  if (x.later && !t.dead) {
    const k = a._spell && u.castLevel ? u.castLevel - a._spell.level : 0;
    const dice = [x.later.dice].concat(k > 0 && x.later.up ? Array(k).fill(x.later.up) : []).join(' + ');
    t.buffs.push({ id: 'later:' + a.id, name: a.name, src: u.uid, data: {}, expiry: 'entire encounter', later: dice, laterTurn: (t.turnNo || 0) + 1, dtype: x.damageType, dmagic: true });
  }
};
/* an area round a target (ext.burst, a smite rider's burst): a save for half of nothing — the full dice on a failure, none on a success unless
   `half`; `self` includes the target itself. Every creature in it but the caster */
Sim.prototype.burstAt = function (u, t, B, name, dc, k) {
  const dice = [B.dice].concat(k > 0 && B.up ? Array(k).fill(B.up) : []).join(' + ');
  const raw = Math.max(0, Math.floor(rollDice(dice, this.R, false)));
  for (const o of this.units) {
    if (o.dead || !o.onBoard || o === u || (o === t && !B.self) || (o !== t && (this.dist(o, t) > B.radius || !this.losU(t, o)))) continue;
    const s = this.saveRoll(o, dc, u, B.save, { magic: true });
    const dmg = s.success ? (B.half ? Math.floor(raw / 2) : 0) : raw;
    const at = this.mark(), d = dmg > 0 ? this.damage(u, o, dmg, { type: B.type, a: { _spell: true, ext: { damageType: B.type } } }) : 0;
    this.ev('save', `${name} bursts on ${o.name}: ${B.save.toUpperCase()} save ${s.success ? 'saved' : 'failed'}${d ? ', ' + d + ' damage' : ''}`, { uid: u.uid, target: o.uid, hit: !s.success, dmg: d, ranged: true });
    this.hoist(at);
  }
};
Sim.prototype.resolveSwings = function (u, a, targets, opt, tA, n) {
  let cur = targets[0];
  const hitOnce = a.ext && a.ext.distinct ? new Set() : null;          // each attack a different creature (Steel Wind Strike)
  for (let i = 0; i < n; i++) {
    if (tA) this._tSwingI = i;
    if (hitOnce) {
      if (i > 0 && cur && hitOnce.has(cur.uid)) {
        const rg = Math.max(5, a._range || 5), more = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && !hitOnce.has(e.uid) && this.dist(u, e) <= rg && this.canSee(u.x, u.y, e, u));
        if (!more.length) break;
        cur = this.orderBySelector(more, a.target)[0];
      }
      if (cur) hitOnce.add(cur.uid);
    }
    if (!cur || cur.dead || (cur.hp <= 0 && !cur.isPC) || (cur.hp <= 0 && !opt.finishDowned) || (!cur.onBoard && !opt.inside)) {
      opt = Object.assign({}, opt, { finishDowned: false });
      const range = Math.max(5, a._range || 5);
      const opts = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && (opt.inside ? e.uid === u.swallowedBy : this.dist(u, e) <= range && this.canSee(u.x, u.y, e, u)));
      if (!opts.length) break;
      cur = !opt.inside && opts.length > 1 ? this.v2Repick(u, a, opts, n - i) : this.orderBySelector(opts, a.target)[0];
    }
    this._strikeBy = u; this._strikesLeft = n - i - 1;       // reactions read how many swings are still to come
    // a routine of unlike swings (ext.seq: "four attacks, one of them a burst"): each swing rolls its own damage and bonus
    const sq = a.ext && a.ext.seq && a.ext.seq[i];
    // a swing the routine swaps for another action ("replace one attack with a use of Life Drain"): played by that action while it is ready, else by the attack it replaces
    const swap = sq && sq.act ? this.swapSwing(u, a, sq, cur) : null;
    if (swap) { this._strikeBy = null; this._strikesLeft = 0; if (u.dead || u.hp <= 0) break; continue; }
    const sw = sq ? Object.assign({}, a, { dpr: sq.dpr, toHit: sq.toHit }) : a;
    this.attackOnce(u, sw, cur, opt);
    this._strikeBy = null; this._strikesLeft = 0;
    if (u.dead || u.hp <= 0) break;
  }
  // Nick (2024 weapon mastery): the extra light-weapon attack is part of the Attack action, once a turn (ext.nick = { name, dpr, toHit })
  const nk = a.ext && a.ext.nick;
  if (nk && u.nickSeq !== this.turnSeq && !u.dead && u.hp > 0 && cur && !cur.dead && cur.hp > 0 && cur.onBoard && !opt.inside) {
    u.nickSeq = this.turnSeq;
    this.attackOnce(u, Object.assign({}, a, { name: nk.name || a.name + ' (Nick)', dpr: nk.dpr, toHit: nk.toHit, targets: 1, ext: Object.assign({}, a.ext, { nick: undefined, seq: undefined, wtDpr: undefined, onHit: nk.onHit })  }), cur, opt);
  }
};
/* the action named by a swapped swing (ext.seq act), if u can play it now */
Sim.prototype.swapAction = function (u, a, name) {
  return u.actions.find(x => x !== a && x.name === name && x.actionSlot === 0 && !(x.ext && x.ext.seq) && this.usable(u, x)) || null;
};
/* play a swapped swing: the other action (a save, a spell; an area is aimed at the target and what stands round it) on the target; false when that action is not ready (the swing is the attack it replaces) */
Sim.prototype.swapSwing = function (u, a, sq, cur) {
  const b = this.swapAction(u, a, sq.act);
  if (!b || !this.condOk(u, b)) return false;
  let targets = [cur];
  if (areaSpec(b)) {
    const ac = this.areaCatch(b, cur, u.x, u.y, this.enemiesOf(u).filter(e => e.onBoard && this.alive(e)), u);
    if (!ac) return false;
    targets = [cur].concat(ac.extra);
  }
  this.spend(u, b);
  this.ev('effect', `${u.name} swaps one attack of ${a.name.replace(/^Multiattack \(.*\)$/, 'its Multiattack')} for ${b.name}`, { uid: u.uid, target: cur.uid });
  this.resolveAttackAction(u, b, targets, {});
  return true;
};
/* can `u` Sneak Attack `t` with this roll? (advantage, or an active ally next to the target; never with disadvantage) */
Sim.prototype.sneakOk = function (u, t, a, r) {
  if (!u.sneak || !(a.ext && a.ext.sneak) || u.saSeq === this.turnSeq || r.dis) return false;
  if (r.adv) return true;
  return this.alliesOf(u).some(o => o !== u && o.onBoard && this.alive(o) && !this.incap(o) && this.dist(o, t) <= 5);
};
/* one Magic Missile dart (ext.darts): no attack roll, so no reactions to a hit, no cover, no attack-roll buffs; its own damage, its own instance.
   Casting still gives away a hidden caster */
Sim.prototype.dartOnce = function (u, a, t) {
  const at = this.mark();
  this.dropBuffs(u, b => b.expiry === 'hide');
  // Shield (docs/ai-v2.md "Phase 8", 4): the target takes no damage from Magic Missile while it is up, and may cast it in answer to the spell
  if (t.team !== u.team && this.shieldStops(u, a, t)) {
    this.ev('attack', `${u.name} → ${t.name}: ${a.name} dart, stopped by Shield`, { uid: u.uid, target: t.uid, hit: false, dmg: 0, ranged: true });
    this.hoist(at);
    return;
  }
  const raw = rollDice(a.dpr, this.R, false) * this.multBuff(u, 'damageMultiplier');
  const dealt = this.damage(u, t, Math.max(0, Math.floor(raw)), { attack: true, a });
  this.ev('attack', `${u.name} → ${t.name}: ${a.name} dart, ${dealt} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: dealt, ranged: true });
  this.hoist(at);
};
/* Witch Bolt (2024; docs/ai-v2.md "Witch Bolt"): u.arc = { id, t, turn } while it holds. Why it can no longer hold, or '' */
Sim.prototype.arcBroken = function (u) {
  const t = u.arc && this.byId[u.arc.t];
  if (!t || t.dead || !t.onBoard) return 'its target is gone';
  const a = u.actions.find(x => x.id === u.arc.id), range = a ? Math.max(5, a._range || 60) : 60;
  if (this.dist(u, t) > range) return t.name + ' is out of range';
  return this.losU(u, t, true) ? '' : t.name + ' has total cover';
};
/* "the spell ends if the target is ever outside the range or has total cover": asked after a step, a push, a teleport and each turn */
Sim.prototype.arcCheck = function () {
  if (!this.arcN) return;
  for (const u of this.units) {
    if (!u.arc) continue;
    if (u.concentrating !== u.arc.id) { u.arc = null; continue; }
    const why = this.round > (u.concUntil || 0) ? 'the spell runs out' : this.arcBroken(u);
    if (why) this.endConcentration(u, why);
  }
};
/* the follow-up: automatic damage along the arc, no attack roll */
Sim.prototype.arcStrike = function (u, a) {
  const t = u.arc && this.byId[u.arc.t];
  if (!t) return;
  const at = this.mark();
  const raw = rollDice(a.dpr, this.R, false) * this.multBuff(u, 'damageMultiplier');
  const dealt = this.damage(u, t, Math.max(0, Math.floor(raw)), { a });
  this.ev('attack', `${u.name} → ${t.name}: ${a.name}, ${dealt} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: dealt, ranged: true });
  this.hoist(at);
};
Sim.prototype.attackOnce = function (u, a, t, opt) {
  opt = opt || {};
  if (a.ext && a.ext.darts) return this.dartOnce(u, a, t);
  // Sanctuary: whoever targets the warded creature saves or loses the attack
  const ward = t.buffs.length && !opt.inside ? t.buffs.find(b => b.sanctuary && b.src !== u.uid) : null;
  if (ward && u.team !== t.team && !this.saveRoll(u, ward.sanctuary, this.byId[ward.src] || null, 'wis', { magic: true }).success) {
    this.ev('effect', `${u.name} cannot bring itself to attack ${t.name} (${ward.name})`, { uid: u.uid, target: t.uid });
    return;
  }
  const r = this.attackRoll(u, t, a, opt);
  let dealt = 0, sa = false, smTag = '', boltFx = null, manNow = false;
  const at = this.mark();
  const ex = a.ext || {};
  const agathys = r.hit && this.dist(u, t) <= 5 ? t.buffs.find(b => b.retaliate > 0) : null;
  if (r.hit) {
    let formula = (ex.dprIfHurt && t.hp < t.maxHp) ? ex.dprIfHurt : (ex.wtDpr || a.dpr);
    // a hit rider that draws on a pool (ext.bolt: Hold the Door's hammer bolts): one per hit; with the pool empty the swing is its base damage
    const boltKey = ex.bolt ? 'res:' + ex.bolt.resource : '', boltOn = !!ex.bolt && (u.uses.get(boltKey) || 0) >= (ex.bolt.cost || 1);
    if (ex.bolt && !boltOn && ex.bolt.base !== undefined) formula = ex.bolt.base;      // an effect-only bolt (Chain Bolts) has no base: the hit is the same without it
    let raw;
    if (ex.leap) {
      // roll the dice one by one: two of the same number on the spell's dice let it leap
      const pd = parseDice(formula), die = pd.dice[0], seen = new Set();
      raw = pd.flat; opt = Object.assign({}, opt, { doubles: false });
      for (const g of pd.dice) for (let i = 0; i < g.n * (r.crit ? 2 : 1); i++) {
        const v = this.R.d(g.d); raw += g.s * v;
        if (die && g.d === die.d) { if (seen.has(v)) opt.doubles = true; seen.add(v); }
      }
      raw += this.rollBuffDamage(u, r.crit, t);
    } else raw = rollDiceFx(formula, this.R, r.crit, ex.dieFx) + this.rollBuffDamage(u, r.crit, t);     // ext.dieFx: Great Weapon Fighting (rollDiceFx)
    // Sorcerous Burst: each highest roll adds another die, up to ext.explode of them
    if (ex.explode > 0) {
      const pd = parseDice(formula).dice[0];
      if (pd) {
        let left = ex.explode, pending = 0;
        for (let i = 0; i < pd.n * (r.crit ? 2 : 1); i++) if (this.R.d(pd.d) === pd.d) pending++;     // the chance a die of the roll was its highest
        while (pending > 0 && left > 0) { pending--; left--; const v = this.R.d(pd.d); raw += v; if (v === pd.d) pending++; }
      }
    }
    if (r.crit && u.brutalCrit && !a._spell && this.dist(u, t) <= 10) { const bd = parseDice(formula).dice[0]; if (bd) raw += rollDice(`${u.brutalCrit}d${bd.d}`, this.R, false); }   // Brutal Critical
    if (this.sneakOk(u, t, a, r)) {
      sa = true; u.saSeq = this.turnSeq;
      raw += rollDice(sneakLess(u.sneak.dice, ex.sneakLess), this.R, r.crit);      // Cunning Strike spends dice (ext.sneakLess)
      if (u.sneak.assassinate && this.round === 1) raw += u.sneak.assassinate;     // Assassinate: Surprising Strikes
    }
    // Frenzy (Berserker): the first hit each turn while raging adds as many d6s as the Rage damage (a Strength weapon attack in melee)
    if (u.frenzy && u.frenzySeq !== this.turnSeq && (a._range || 5) <= 10 && !a._spell && !a.useSaves && rageBonus(u) > 0) { u.frenzySeq = this.turnSeq; raw += rollDice(rageBonus(u) + 'd6', this.R, r.crit); smTag += ' + Frenzy'; }
    // a Battle Master maneuver (ext.maneuver = { res, die, name }): on the first hit of the action, one superiority die spent for its damage and the rider
    if (ex.maneuver && !this._manUsed) {
      const mk = 'res:' + ex.maneuver.res, have = u.uses.get(mk) || 0;
      if (have > 0) { manNow = true; this._manUsed = true; u.uses.set(mk, have - 1); raw += rollDice('1' + ex.maneuver.die, this.R, r.crit); smTag += ' + ' + ex.maneuver.name; }
    }
    if (boltOn) { u.uses.set(boltKey, u.uses.get(boltKey) - (ex.bolt.cost || 1)); smTag += ' + ' + (ex.bolt.name || 'bolt'); boltFx = ex.bolt.effect || null; }
    if (ex.nearBonus && this.dist(u, t) <= ex.nearBonus.within) raw += rollDice(ex.nearBonus.dice, this.R, r.crit);     // "plus 3 (1d6) … if the target is within 15 feet"
    if (r.coinHit && r.coinHit.length) for (const cb of r.coinHit) { raw += rollDice(cb.hitDmg, this.R, r.crit); smTag += ' + ' + (cb.name || 'coin'); }   // Double Down's extra damage
    if (u.followThrough) {
      // Follow Through: once a turn, the second hit on one target
      const ft = u.ftHits && u.ftHits.seq === this.turnSeq ? u.ftHits : (u.ftHits = { seq: this.turnSeq, n: {}, used: false });
      ft.n[t.uid] = (ft.n[t.uid] || 0) + 1;
      if (ft.n[t.uid] >= 2 && !ft.used) { ft.used = true; raw += rollDice(u.followThrough.dice, this.R, r.crit); smTag += ' + Follow Through'; }
    }
    if (u.meleeHitNoOA && this.current === u && (a._range || 5) <= 10 && !opt.oa) {
      // Trained Fighter: that creature gets no opportunity attack when it leaves this turn
      if (!u.mhHit || u.mhHit.seq !== this.turnSeq) u.mhHit = { seq: this.turnSeq, set: new Set() };
      u.mhHit.set.add(t.uid);
    }
    // custom mechanics on a hit (ext.traits, onHit: Sniper's Eye): extra dice in the same damage instance, doubled on a critical hit
    if (u.traits && u.traits.onHit) {
      const th = u.tHits && u.tHits.seq === this.turnSeq ? u.tHits : (u.tHits = { seq: this.turnSeq, n: {} });
      th.n[t.uid] = (th.n[t.uid] || 0) + 1;
      const hx = this.traitRun(u, 'onHit', { a, tgt: t, nth: th.n[t.uid], crit: r.crit });
      if (hx) for (const d of hx.dmg) { raw += rollDice(d.dice, this.R, r.crit); smTag += ' + ' + d.name; }
    }
    // Divine Smite (v2 only): decided now the hit is known, one damage instance with the weapon's, each part of its own type
    const sm = u.smiteSeq === this.turnSeq ? this.v2SmiteHit(u, a, t, r.crit, raw) : null;
    raw *= this.multBuff(u, 'damageMultiplier');
    let apart = 0;
    if (sm) {
      smTag += sm.tag;
      const sR = sm.raw * this.multBuff(u, 'damageMultiplier'), tmW = damageMultFor(a, t), tmS = damageMultFor(null, t, sm.type);
      if (sR > 0) this.learnType(t, { type: sm.type }, tmS);
      if (sm.replace) { raw = 0; apart = sR; }          // Lightning Arrow: instead of the shot's damage
      else if (tmW > 0) raw += sR * tmS / tmW; else apart = sR;
    }
    dealt = this.damage(u, t, Math.max(0, Math.floor(raw)), r.ignoreRes ? { attack: true, roll: true, crit: r.crit, a, ignoreRes: true } : { attack: true, roll: true, crit: r.crit, a });
    if (apart > 0 && !t.dead) dealt += this.damage(u, t, Math.floor(apart), { attack: true, crit: r.crit, type: sm.type });
  }
  const tag = (r.adv ? ' (adv' + (r.fa === 'assassinate' ? ', Assassinate' : r.fa === 'vex' ? ', Vex' : r.fa === 'pack' ? ', Pack Tactics' : '') + ')' : r.dis ? ' (dis)' : '') + (sa ? ' + Sneak Attack' : '') + smTag;
  this.ev('attack', `${u.name} → ${t.name}: ${a.name}${tag}, ${r.total} vs AC ${r.ac} — ${r.crit && r.hit ? 'CRIT' : r.hit ? 'hit' : r.mirror ? 'image' : 'miss'}${r.hit ? `, ${dealt} damage` : ''}`,
    { uid: u.uid, target: t.uid, hit: r.hit, crit: r.crit && r.hit, dmg: dealt, ranged: this.dist(u, t) > 5, oa: !!opt.oa });
  this.hoist(at);
  // Acid Arrow's splash on a miss, its later acid on a hit; Ice Knife's burst either way
  if (ex.missHalf && !r.hit && !r.mirror && !t.dead) {
    const at3 = this.mark(), d = this.damage(u, t, Math.floor(rollDice(ex.wtDpr || a.dpr, this.R, false) / 2), { a });
    this.ev('attack', `${a.name} splashes ${t.name}, ${d} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: d, ranged: true });
    this.hoist(at3);
  }
  if (ex.later && r.hit) this.afterEffects(u, t, a);
  if (ex.burst) this.burstAt(u, t, ex.burst, a.name, ex.dc || 13, a._spell && u.castLevel ? u.castLevel - a._spell.level : 0);
  if (agathys && !u.dead) {
    const at2 = this.mark();
    const d = this.damage(t, u, agathys.retaliate, { type: agathys.retaliateType || 'cold' });
    this.ev('attack', `${t.name}'s ${agathys.name} bites back at ${u.name}, ${d} damage`, { uid: t.uid, target: u.uid, hit: true, dmg: d });
    this.hoist(at2);
  }
  if (r.hit && a.riderEffect && (!ex.maneuver || manNow)) this.applyRider(u, t, a);     // a maneuver's rider only with its die
  if (r.hit && ex.onHit) this.onHitEffects(u, t, a, dealt);
  // weapon masteries (docs/ai-v2.md "Phase 8", 2): Cleave on a melee hit, Graze on a miss
  if (r.hit && ex.onHit && ex.onHit.cleave && !opt.cleave && !u.dead) this.cleaveFrom(u, a, t, opt);
  if (!r.hit && !r.mirror && ex.onHit && ex.onHit.graze > 0 && !a.useSaves && !u.dead && !t.dead && t.onBoard) {
    const gt = this.mark(), gd = this.damage(u, t, ex.onHit.graze, { a, type: ex.damageType && ex.damageType.indexOf('+') < 0 ? ex.damageType : undefined });
    this.ev('attack', `${u.name} grazes ${t.name} (${a.name}), ${gd} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: gd, ranged: this.dist(u, t) > 5 });
    this.hoist(gt);
  }
  // a bolt with an effect (Chain Bolts): speed halved until the end of the target's next turn
  if (boltFx && boltFx.slowHalf && !t.dead) {
    this.addBuff(t, u, { id: 'chain:' + u.uid, name: 'Chain bolt', ext: { speedMult: 0.5 } }, { duration: 'until the end of its next turn' }, { endTurn: (t.turnNo || 0) + 1 });
    this.ev('effect', `${t.name}'s speed is halved until the end of its next turn`, { uid: t.uid });
  }
  if (r.hit && ex.leap) this.leap(u, a, t, opt);
  if (!r.hit && u.traits && u.traits.onMiss) this.traitRun(u, 'onMiss', { a, tgt: t });
  this.afterHitExt(u, t, a, r.hit);
  // Ancestral Protectors: the first creature it hits on its turn while raging
  if (u.protectors && r.hit && this.current === u && u.protSeq !== this.turnSeq && !t.dead && t.team !== u.team && rageBonus(u) > 0) {
    u.protSeq = this.turnSeq; t.protBy = { uid: u.uid, turn: u.turnNo || 0 };
    this.ev('effect', `${t.name} is hounded by ${u.name}'s ancestral protectors: Disadvantage on attacks at anyone else, who resist its damage`, { uid: u.uid, target: t.uid });
  }
  // Great Weapon Master's Hew (docs/ai-v2.md "Phase 9"): a critical hit or a kill with a melee weapon on its own turn, the bonus action still free: one more attack
  if (u.hew && r.hit && (r.crit || t.hp <= 0) && !opt.hew && !opt.oa && !opt.counter && !opt.inside && this.current === u && u.freeBonusSeq === this.turnSeq && u.smoteSeq !== this.turnSeq &&
      (a._range || 5) <= 10 && isAttackAction(a) && !u.dead && u.hp > 0) this.hewFrom(u, a, t);
  // Sentinel's Guardian: a foe that hits someone else beside a Sentinel draws its opportunity attack (this.sentinels: per fight, null with none)
  if (r.hit && this.sentinels && !opt.oa && !opt.counter && !opt.inside && !u.dead && u.onBoard) this.sentinelStrike(u, t);
  if (!r.hit && !opt.inside && !a.useSaves && (a._range || 5) <= 10 && !u.dead && u.onBoard) this.counterAttack(t, u, 'riposte');
  return r;
};
Sim.prototype.hewFrom = function (u, a, t) {
  const reach = Math.max(5, a._range || 5);
  const o = t.hp > 0 && !t.dead && t.onBoard ? t : this.enemiesOf(u).filter(e => e.onBoard && e.hp > 0 && !e.dead && !this.charmedBy(u, e) && this.dist(u, e) <= reach).sort((p, q) => p.hp - q.hp)[0];
  if (!o) return;
  u.freeBonusSeq = 0; u.smiteSeq = 0; u.smoteSeq = this.turnSeq;           // the bonus action is spent (smoteSeq: "spent on the hits", read before a Hide after)
  this.ev('effect', `${u.name} hews on (Great Weapon Master, bonus action)`, { uid: u.uid, target: o.uid });
  this.attackOnce(u, Object.assign({}, a, { name: a.name.replace(/ ×\d+.*$/, '') + ' (Hew)', targets: 1 }), o, { hew: true });
};
Sim.prototype.sentinelStrike = function (att, tgt) {
  for (const e of this.sentinels) {
    if (e === tgt || e.team === att.team || e.dead || e.hp <= 0 || !e.onBoard || !e.reaction || this.incap(e) || this.charmedBy(e, att) || this.dist(e, att) > 5) continue;
    const atk = e.actions.find(x => x.type === 'atk' && !x.useSaves && x.actionSlot === 0 && (x._range || 5) <= 10 && !(x.ext && x.ext.swallow));
    if (!atk) continue;
    e.reaction = false;
    this.ev('oa', `${e.name} strikes ${att.name} for attacking ${tgt.name} (Sentinel)`, { uid: e.uid, target: att.uid });
    this.attackOnce(e, Object.assign({}, atk, { targets: 1 }), att, { oa: true });
    return;
  }
};
/* Riposte / Brace: a reaction that answers with one melee attack (ext.riposte or ext.brace: { bonus: '1d10' }) */
/* how much of e's damage is struck in melee, as u reads it: open, the best melee action against the best ranged one; otherwise only what has been seen of its reach */
Sim.prototype.meleeShare = function (u, e) {
  if (this.kOf(u, e)) return this.kReach(u, e) <= 10 ? 1 : 0;
  let m = 0, r = 0;
  for (const o of e.actions) {
    if (o.type !== 'atk' || o.actionSlot !== 0 || (o.ext && (o.ext.swallow || o.ext.wtOnly))) continue;
    const d = avgDice((o.ext && o.ext.wtDpr) || o.dpr) * (o.useSaves ? 1 : Math.max(1, o.targets || 1));
    if ((o._range || 5) <= 10) m = Math.max(m, d); else r = Math.max(r, d);
  }
  return m + r > 0 ? m / (m + r) : 1;
};
/* a readied attack (the Ready action, docs/ai-v2.md): the first foe to come into reach takes one swing, on the reaction */
Sim.prototype.readyStrike = function (e, u) {
  const rd = e.readied;
  if (!rd || !e.reaction || e.dead || e.hp <= 0 || this.incap(e) || !e.onBoard) return false;
  e.readied = null; e.reaction = false;
  const strike = Object.assign({}, rd.a, { targets: 1 });
  this.ev('react', `${e.name}'s readied attack: ${u.name} comes into reach`, { uid: e.uid, target: u.uid });
  this.attackOnce(e, strike, u, { counter: true });
  return true;
};
Sim.prototype.counterAttack = function (t, u, kind) {
  if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t) || !t.onBoard || t.team === u.team) return false;
  const x = t.actions.find(y => y.actionSlot === 4 && y.ext && y.ext[kind] && this.usable(t, y) && this.condOk(t, y));
  if (!x) return false;
  const melee = t.actions.filter(o => o.type === 'atk' && !o.useSaves && o.actionSlot === 0 && (o._range || 5) <= 10 && !(o.ext && (o.ext.swallow || o.ext.resource)))
    .map(o => ({ o, per: avgDice((o.ext && o.ext.wtDpr) || o.dpr) }))
    .filter(m => this.dist(t, u) <= Math.max(5, m.o._range || 5));
  if (!melee.length) return false;
  const best = melee.sort((p, q) => q.per - p.per)[0].o;
  t.reaction = false; this.spend(t, x);
  const bonus = x.ext[kind].bonus;
  const strike = Object.assign({}, best, { name: x.name, targets: 1, dpr: bonus ? cleanDiceE(best.dpr + ' + ' + bonus) : best.dpr, ext: Object.assign({}, best.ext, { wtDpr: undefined }) });
  this.ev('react', kind === 'riposte' ? `${t.name} ripostes as ${u.name} misses` : `${t.name} braces as ${u.name} comes into reach`, { uid: t.uid, target: u.uid });
  this.attackOnce(t, strike, u, { counter: true });
  return true;
};
function cleanDiceE(s) { return String(s).replace(/\s+/g, ' ').replace(/\s*\+\s*/g, ' + ').trim(); }
/* Cleave (2024 weapon mastery): after a melee hit, one more attack at a second creature within 5 ft of the first and in reach, once a turn; no ability modifier on its damage */
Sim.prototype.cleaveFrom = function (u, a, t, opt) {
  if (u.cleaveSeq === this.turnSeq || (a._range || 5) > 10) return;
  const reach = Math.max(5, a._range || 5);
  const o = this.enemiesOf(u).filter(e => e !== t && e.onBoard && this.alive(e) && !this.charmedBy(u, e) && this.dist(e, t) <= 5 && this.dist(u, e) <= reach).sort((p, q) => p.hp - q.hp)[0];
  if (!o) return;
  u.cleaveSeq = this.turnSeq;
  this.ev('effect', `${u.name} cleaves on to ${o.name}`, { uid: u.uid, target: o.uid });
  this.attackOnce(u, Object.assign({}, a, { name: a.name + ' (Cleave)', dpr: diceOnly(a.ext && a.ext.wtDpr || a.dpr), targets: 1, ext: Object.assign({}, a.ext, { wtDpr: undefined, seq: undefined, onHit: Object.assign({}, a.ext.onHit, { cleave: undefined }) }) }), o, Object.assign({}, opt, { cleave: true }));
};
/* ext.onHit: { vex, slow: ft, noReactions, splash: { dmg, range } } */
Sim.prototype.onHitEffects = function (u, t, a, dealt) {
  const oh = a.ext.onHit;
  if (oh.vex && dealt > 0 && !t.dead) u.vex = { t: t.uid, turn: u.turnNo || 0 };   // lasts until the end of the attacker's next turn
  if (oh.slow && !t.dead) this.addBuff(t, u, { id: 'slow:' + u.uid, name: 'Slowed', ext: { speedBonus: -oh.slow } }, { duration: '1 round' });
  if (oh.noReactions && !t.dead) t.reaction = false;
  // Thorn Whip: pulled up to 10 ft toward the caster (Large or smaller); Dissonant Whispers: its Reaction, away at its speed (no opportunity attacks here)
  if (oh.pull && !t.dead && t.onBoard && sizeIdx(t.size, 2) <= sizeIdx('Large', 3)) this.push(u, t, -Math.min(oh.pull, Math.max(0, this.dist(u, t) - 5)));
  if (oh.flee && !t.dead && t.onBoard && t.reaction && !this.incap(t) && this.speedOf(t) > 0) { t.reaction = false; this.push(u, t, this.speedOf(t)); }
  // Topple: a Constitution save or Prone (docs/ai-v2.md "Phase 8", 2)
  if (oh.topple && !t.dead && t.onBoard && !this.has(t, ['Prone'])) {
    const ts = this.saveRoll(t, oh.topple.dc, u, 'con');
    if (ts.success) this.ev('save', `${t.name} stays on its feet (Topple ${ts.total} vs DC ${oh.topple.dc})`, { uid: t.uid });
    else { this.fallProne(t); this.ev('effect', `${t.name} is toppled (${a.name}): Prone`, { uid: t.uid }); }
  }
  if (oh.drain && dealt > 0 && !u.dead) { this.heal(u, u, dealt, false); this.ev('heal', `${u.name} drains ${dealt} HP`, { uid: u.uid, target: u.uid }); }
  // a push (pushSave: only if that save fails; pushOnRider: applyRider does it, with the save that gives the condition)
  if (oh.push && !oh.pushOnRider && !t.dead && t.onBoard && !(oh.pushSave && this.saveRoll(t, oh.pushSave.dc, u, oh.pushSave.ab, { magic: magicSource(a) }).success)) this.pushOn(u, t, oh);
  if (oh.dot && !t.dead) {
    const k = a._spell && u.castLevel ? u.castLevel - a._spell.level : 0;
    const dice = [oh.dot.dice || oh.dot].concat(k > 0 && oh.dot.upcast ? Array(k).fill(oh.dot.upcast) : []).join(' + ');
    this.addBuff(t, u, a, { duration: 'entire encounter' }, { dot: dice });
  }
  if (oh.splash) {
    const o = this.enemiesOf(u).find(e => e !== t && e.onBoard && this.alive(e) && this.dist(e, t) <= (oh.splash.range || 5));
    if (o) {
      const at = this.mark();
      const d = this.damage(u, o, Math.max(0, Math.floor(rollDice(oh.splash.dmg, this.R, false))), { a, type: oh.splash.type || undefined });
      this.ev('attack', `${a.name} leaps to ${o.name}, ${d} damage`, { uid: u.uid, target: o.uid, hit: true, dmg: d, ranged: true });
      this.hoist(at);
    }
  }
};
/* ext.onHit's push, within its size limit */
Sim.prototype.pushOn = function (u, t, oh) {
  if (!t.dead && t.onBoard && sizeIdx(t.size, 2) <= sizeIdx(oh.pushMaxSize || 'Huge', 4)) this.push(u, t, oh.push);
};
/* forced movement: straight away from the source, stopping at walls, creatures and the map edge.
   No opportunity attacks; a drop of 10 ft or more means falling damage (1d6 per 10 ft) and landing prone. */
/* where a push would take t, without moving it: { path, x, y, drop } (drop: squares of height fallen; 2 or more is a fall). push() and the AI's
   estimate of a push (v2PushValue) both read it */
Sim.prototype.pushPath = function (src, t, ft) {
  // straight away from the nearest part of the pusher's body (a big pusher doesn't shove sideways what stands in front of it)
  const tn = t.n || 1, sn = src.n || 1;
  const toward = ft < 0 ? -1 : 1;          // a pull is a push the other way
  const dx = gapAxis(t.x, tn, src.x, sn) ? Math.sign(t.x - src.x) * toward : 0, dy = gapAxis(t.y, tn, src.y, sn) ? Math.sign(t.y - src.y) * toward : 0;
  const path = [];
  let cx = t.x, cy = t.y;
  if (dx || dy) for (let i = 0; i < Math.round(Math.abs(ft) / 5); i++) {
    const nx = cx + dx, ny = cy + dy;
    if (!this.fits(t, nx, ny)) break;
    if (dx && dy && this.T.any && this.T.wall[nx + cy * this.W] && this.T.wall[cx + ny * this.W]) break;      // no slipping between two walls
    if (!t.fly && this.T.anyH && this.hAt(nx, ny) > this.hAt(cx, cy)) break;     // can't be shoved up a ledge
    cx = nx; cy = ny; path.push({ x: nx, y: ny });
  }
  return { path, x: cx, y: cy, drop: path.length && this.T.anyH && !t.fly ? this.hAt(t.x, t.y) - this.hAt(cx, cy) : 0 };
};
Sim.prototype.push = function (src, t, ft) {
  if (this.anyMount && t.mountedOn) this.dismount(t, 'pushed out of the saddle', false, true);      // a rider pushed comes off (Phase 11)
  const from = { x: t.x, y: t.y }, pp = this.pushPath(src, t, ft), path = pp.path;
  if (!path.length) return;
  t.x = pp.x; t.y = pp.y;
  this.boardChanged();
  this.ev('move', `${t.name} is pushed ${path.length * 5} ft`, { uid: t.uid, path, from });
  if (this.anyMount && t.rider) { const r = this.byId[t.rider]; if (r && this.keepSeat(r, 'its mount is shoved')) this.mountSync(t); }     // the mount moved against its will: DC 10 Dex or fall off
  if (this.arcN) this.arcCheck();
  for (const o of this.units) if (o.grappledBy && (o.grappledBy === t.uid || o === t)) {
    const g = o === t ? this.byId[t.grappledBy] : t;
    if (g && this.dist(o, g) > this.gripRange(o)) { o.grappledBy = null; o.grappleInfo = null; this.ev('effect', `${o.name} is no longer grappled`, { uid: o.uid }); }
  }
  const drop = this.T.anyH && !t.fly ? this.hAt(from.x, from.y) - this.hAt(t.x, t.y) : 0;
  if (drop >= 2) {
    const d = this.damage(src, t, Math.floor(rollDice(Math.floor(drop / 2) + 'd6', this.R, false)), { type: 'bludgeoning' });
    this.fallProne(t);
    this.ev('effect', `${t.name} falls ${drop * 5} ft (${d} damage) and lands prone`, { uid: t.uid, dmg: d });
  }
  if (this.T.anyHz) this.hazardHit(t);      // pushed into fire, acid or lava
};
/* Chromatic Orb: doubles on the damage dice make it leap to a new target, up to once per slot level */
Sim.prototype.leap = function (u, a, t, opt) {
  const L = a.ext.leap, max = (a._spell && u.castLevel) || L.max || 1;
  const done = (opt && opt.leapDone) || new Set([t.uid]);
  if (done.size > max) return;
  if (!opt || !opt.doubles) return;
  const next = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && !done.has(e.uid) && this.dist(e, t) <= (L.range || 30) && this.losU(t, e));
  if (!next.length) return;
  const nt = this.orderBySelector(next, a.target)[0];
  done.add(nt.uid);
  this.ev('effect', `${a.name} rolled doubles and leaps ${this.dist(t, nt)} ft from ${t.name} to ${nt.name}`, { uid: u.uid, target: nt.uid, from: t.uid });
  this.attackOnce(u, Object.assign({}, a, { name: a.name + ' (leap)' }), nt, Object.assign({}, opt, { leapDone: done }));
};
Sim.prototype.rollBuffDamage = function (u, crit, vs) {
  let t = 0;
  for (const b of u.buffs) if (b.data.damage !== undefined && b.data.damage !== '' && !('mark' in b && (!vs || b.mark !== vs.uid))) t += rollDice(b.data.damage, this.R, crit);
  return t;
};
Sim.prototype.applyRider = function (u, t, a) {
  if (t.dead) return;
  const re = a.riderEffect;
  const rab = a.ext && (a.ext.riderSave || a.ext.saveAbility);
  // a save spell's rider that repeats its save keeps the spell's own DC for the repeats (dc 99 means "no second save to take it on")
  const keepDc = re.dc >= 99 && a.useSaves && re.buff && re.buff.duration === 'repeat the save each round' ? Number(avgDice(a.toHit)) : re.dc;
  if (re.dc < 99) {
    this._saveStakes = re.buff && DANGER_CONDS.includes(re.buff.condition) ? 1 : 0; this._saveA = a;
    this._saveCond = re.buff && re.buff.condition;
    const s = this.saveRoll(t, re.dc, u, rab);
    this._saveStakes = 0; this._saveCond = null; this._saveA = null;
    if (s.success) { this.ev('save', `${t.name} resists ${a.name}'s effect (${s.total} vs DC ${re.dc})`, { uid: t.uid }); return; }
  }
  this.addBuff(t, u, a, re.buff, { dc: keepDc, saveAbility: rab });
  this.ev('effect', `${t.name} is affected by ${a.name}${re.buff.condition ? ': ' + re.buff.condition : ''}`, { uid: t.uid });
  const oh = a.ext && a.ext.onHit;
  if (oh && oh.pushOnRider) this.pushOn(u, t, oh);
};
/* a coin flip (ext.coin = { p: 0.5, heads: OUTCOME, tails: OUTCOME }, docs/ai-v2.md "Pasquale Minuzzi"): the seeded generator decides; the outcome's buff goes
   on the flipper (spent by its next attack roll, ended by `lasts`: 'turn' this turn, 'next' its next turn), with the extra damage carried on it.
   Returns { heads, out }; `out.miss` is for the caller (a reaction that turns a hit into a miss). */
/* the coin itself, one draw of the seeded generator: heads with chance c.p (default even). Shared by ext.coin and the trait word `coin` */
Sim.prototype.coinHeads = function (c) { return this.R() < (typeof c.p === 'number' ? c.p : 0.5); };
Sim.prototype.coinFlip = function (u, a) {
  const c = a.ext.coin, heads = this.coinHeads(c), out = (heads ? c.heads : c.tails) || {};
  if (out.buff) {
    const extra = {};
    if (out.lasts === 'turn') extra.endTurn = u.turnNo || 0;
    else if (out.lasts === 'next') extra.endTurn = (u.turnNo || 0) + 1;
    if (out.hitDmg) { extra.hitDmg = out.hitDmg; extra.hitType = out.hitType; }
    this.addBuff(u, u, { id: a.id + ':coin', name: a.name }, Object.assign({}, out.buff, { duration: 'next attack roll' }), extra);
  }
  return { heads, out };
};
/* ----- custom mechanics: the trait hooks (ext.traits; docs/custom-mechanics.md) -----
   traitRun(u, when, sc) runs u's traits for one trigger: each one whose conditions hold (and whose `once` is free) applies its effects to `out`,
   which the caller reads: { first, all, dmg, extra, burn, advantage, reroll }. sc is the scope: { a, tgt, natural, kind, nth, unused, src, targets }.
   beforeAction runs the coins first (a burn stops everything after it, nothing is paid), then the rest. Returns null when nothing fired. */
const tLow = s => String(s || '').replace(/ \(L\d\)$/, '').trim().toLowerCase();
Sim.prototype.tCond = function (u, list, sc) {
  for (const c of list || []) for (const k in c) {
    const v = c[k], a = sc.a;
    if (k === 'notMoved') { if (u.movedThisTurn) return false; }
    else if (k === 'has') { if ((u.uses.get('res:' + v.res) || 0) < (v.min === undefined ? 1 : v.min)) return false; }
    else if (k === 'action') { if (!a || tLow(a.name) !== tLow(v)) return false; }
    else if (k === 'weapon') { if (!a || (tLow(a.name) !== tLow(v) && !(a.ext && a.ext.weapon && tLow(a.ext.weapon) === tLow(v)))) return false; }
    else if (k === 'ranged') { if (!a || ((a._range || 5) > 10) !== v) return false; }
    else if (k === 'melee') { if (!a || ((a._range || 5) <= 10) !== v) return false; }
    else if (k === 'natural') { if (sc.natural !== v) return false; }
    else if (k === 'rollIs') { if (v.indexOf(sc.kind) < 0) return false; }
    else if (k === 'vs') { if (!(typeof sc.magic === 'boolean' ? sc.magic : magicSource(a))) return false; }
    else if (k === 'nthHit') { if (sc.nth !== v) return false; }
    else if (k === 'ownTurn') { if ((this.current === u) !== v) return false; }
    // v2 words (docs/custom-mechanics.md "Vocabulary v2")
    else if (k === 'hpBelow') { if (u.hp * 100 > v * u.maxHp) return false; }
    else if (k === 'flag') { if (!(u.tFlags && u.tFlags[v])) return false; }
    else if (k === 'noFlag') { if (u.tFlags && u.tFlags[v]) return false; }
    else if (k === 'within') { const o = tOther(sc); if (!o || !o.onBoard || (o !== u && this.dist(u, o) > v) || (sc.pre !== undefined && sc.pre <= v)) return false; }   // foeEnters: it was outside before the step
    else if (k === 'moved') { if (((u._walked || 0) * 5) < v) return false; }
    else if (k === 'dmgType') { if (!(tTypeShare(sc.dtype, v) > 0)) return false; }
    else if (k === 'crit') { if (!!sc.crit !== v) return false; }
    else if (k === 'allyWithin' || k === 'noAllyWithin' || k === 'foeWithin' || k === 'noFoeWithin') {
      const ally = k === 'allyWithin' || k === 'noAllyWithin', any = this.units.some(o => o !== u && o.onBoard && !o.dead && o.hp > 0 && (o.team === u.team) === ally && this.dist(u, o) <= v);
      if (any !== (k === 'allyWithin' || k === 'foeWithin')) return false;
    }
    else if (k === 'ally') { const o = tOther(sc); if (!o || o.team !== u.team) return false; }
    else if (k === 'foe') { const o = tOther(sc); if (!o || o.team === u.team) return false; }
    else if (k === 'canAct') { if (u.hp <= 0 || this.incap(u)) return false; }
    else if (k === 'attack') { if (!!sc.attack !== v) return false; }
    else if (k === 'marked') { const o = tOther(sc); if (!o || tMarksOn(o, u, v.name) < (v.min === undefined ? 1 : v.min)) return false; }
    // Phase 9: the attack roll's target (nearAttack), a buff up on the holder
    else if (k === 'targetAlly') { const o = sc.vs; if (!o || o === u || o.team !== u.team) return false; }
    else if (k === 'targetWithin') { const o = sc.vs; if (!o || !o.onBoard || this.dist(u, o) > v) return false; }
    else if (k === 'spell') { if (!a || (!!(a._spell || (a.ext && a.ext.innateSpell))) !== v) return false; }
    else if (k === 'buffOn') { const n = tLow(v); if (!u.buffs.some(b => tLow(b.name || '').indexOf(n) === 0)) return false; }
    // Phase 10: the light where it stands (orDarker / orBrighter widen inLight; read with it)
    else if (k === 'inLight') {
      const want = { dark: 0, dim: 1, bright: 2, sun: 3 }[v], lv = Math.max(0, this.lightOn(u.x, u.y, u.n));
      const ok = list.some(c => c && c.orDarker) ? lv <= want : list.some(c => c && c.orBrighter) ? lv >= want : (want === 2 ? lv >= 2 : lv === want);
      if (!ok) return false;
    }
    else if (k === 'orDarker' || k === 'orBrighter') { /* read with inLight */ }
    else return false;                                   // a word this engine does not know: the trait never fires
  }
  return true;
};
/* the scope's other creature: the target of its attack, or whoever is hurting it (v2 words with to: 'other') */
const tOther = sc => (sc && (sc.tgt || sc.src)) || null;
/* the marks holder u has left on o under one name (kept on o, per holder: o.tMarks['uid|name'], cleared each fight) */
const tMarksOn = (o, u, name) => (o.tMarks && o.tMarks[u.uid + '|' + name]) || 0;
/* the type of a damage instance, for the trait words: the caller's, else its action's */
const tTypeOf = info => String(info.type || (info.a && info.a.ext && info.a.ext.damageType) || '').toLowerCase();
/* per fight: who holds a trait about what other creatures do (auras, movement, guards); null when nobody does, so the hooks cost one test */
Sim.prototype.tNearSetup = function () {
  let n = null;
  for (const u of this.units) if (u.traits) for (const w of TRAIT_NEAR) if (u.traits[w]) ((n = n || {})[w] = n[w] || []).push(u);
  this.tNear = n;
  this.sentinels = this.units.some(u => u.sentinel) ? this.units.filter(u => u.sentinel) : null;      // Sentinel holders (docs/ai-v2.md "Phase 9")
  this.auraImm = this.units.some(u => u.auraImmune) ? this.units.filter(u => u.auraImmune) : null;    // Aura of Courage holders
};
/* every holder's `when` traits about creature o (its turn starting, its attack roll, its save): the effects that land on the roll, summed */
Sim.prototype.tNearRun = function (when, o, sc) {
  const hs = this.tNear && this.tNear[when];
  if (!hs) return null;
  let res = null;
  for (const h of hs) {
    if (h.dead || !h.onBoard || h.hp <= 0 || (when === 'nearTurnStart' && h === o)) continue;     // its own turn is turnStart's
    const r = this.traitRun(h, when, Object.assign({}, sc, { tgt: o }));
    if (!r) continue;
    res = res || { advantage: false, disadvantage: false, bonus: 0 };
    if (r.advantage) res.advantage = true;
    if (r.disadvantage) res.disadvantage = true;
    res.bonus += r.bonus || 0;
  }
  return res;
};
const tOnceKey = (s, t) => t.once === 'round' ? 'r' + s.round : t.once === 'fight' ? 'f' : 't' + s.turnSeq;
Sim.prototype.tOnceFree = function (u, t) {
  if (!t.once) return true;
  if (t.once === 'day') return !u.uses.get('__tday' + t.idx);      // u.uses lives all day (a party member's), a monster's only its fight
  return !(u.tOnce && u.tOnce[t.idx] === tOnceKey(this, t));
};
Sim.prototype.tMark = function (u, t) {
  if (!t.once) return;
  if (t.once === 'day') { u.uses.set('__tday' + t.idx, 1); return; }
  (u.tOnce = u.tOnce || {})[t.idx] = tOnceKey(this, t);
};
Sim.prototype.traitRun = function (u, when, sc) {
  const list = u.traits && u.traits[when];
  if (!list) return null;
  sc = sc || {};
  // reaction: true spends its reaction, so it needs one and must be able to act
  const live = list.filter(t => this.tOnceFree(u, t) && (!t.reaction || (u.reaction && u.hp > 0 && !u.dead && !this.incap(u))) && this.tCond(u, t.if, sc));
  if (!live.length) return null;
  if (sc.before) sc.before();                     // the caller's log first (a walk so far, foeEnters)
  const out = { first: {}, all: {}, dmg: [], extra: 0, burn: false, advantage: false, reroll: false, said: [] };
  live.forEach(t => { this.tMark(u, t); this.learnTrait(u, t); if (t.reaction) { u.reaction = false; out.said.push(`${u.name} uses its reaction (${t.name || 'a trait'})`); } });
  const isCoin = e => e && Object.prototype.hasOwnProperty.call(e, 'coin');
  const passes = when === 'beforeAction' ? [true, false] : [null];
  for (const coins of passes) for (const t of live) {
    if (out.burn) break;
    for (const e of t.do) if (coins === null || isCoin(e) === coins) { this.tDo(u, t, e, sc, out); if (out.burn) break; }
  }
  if (out.said.length && this.record) this.ev('effect', out.said.join('; '), { uid: u.uid });
  return out;
};
Sim.prototype.tDo = function (u, t, e, sc, out) {
  const k = Object.keys(e)[0], v = e[k], nm = t.name || 'a trait';
  if (k === 'gain' || k === 'lose') {
    const key = 'res:' + v.res, pool = u.resMax && u.resMax[v.res];
    if (!pool) return;
    const cur = u.uses.get(key) || 0, cap = typeof v.cap === 'number' ? v.cap : +pool.uses || 0;
    let n;
    if (k === 'gain') n = (typeof v.n === 'number' ? v.n : 1) * (v.perUnused ? v.perUnused.filter(p => (sc.unused || []).indexOf(p) >= 0).length : 1);
    else n = typeof v.n === 'number' ? v.n : (v.round === 'down' ? Math.floor : Math.ceil)(cur * v.frac - 1e-9);
    const now = k === 'gain' ? Math.max(cur, Math.min(cap, cur + n)) : Math.max(0, cur - n);
    if (now === cur) return;
    u.uses.set(key, now);
    out.said.push(`${u.name} ${k === 'gain' ? 'gains' : 'loses'} ${Math.abs(now - cur)} ${v.res} (${nm}): ${now}/${cap}`);
  } else if (k === 'extraAttacks') {
    const key = 'res:' + v.pay, have = u.uses.get(key) || 0, top = Math.min(have, typeof v.max === 'number' ? v.max : have);
    const n = t.optional ? Math.max(0, Math.min(top, Math.round(this.v2ExtraAttacks(u, sc.a, sc.targets || [], top, out)))) : top;
    if (n > 0) { u.uses.set(key, have - n); out.extra += n; out.said.push(`${u.name} spends ${n} ${v.pay} for ${n} more attack${n > 1 ? 's' : ''} (${nm})`); }
  } else if (k === 'coin') {
    if (t.optional && !this.v2FlipBefore(u, sc.a, sc.targets || [], v, out)) return;
    const heads = this.coinHeads(v), fx = (heads ? v.heads : v.tails) || [];
    out.said.push(`${u.name} flips the coin (${nm}): ${heads ? 'heads' : 'tails'}${fx.length ? ' — ' + fx.map(x => Object.keys(x)[0]).join(', ') : ''}`);
    out.coin = heads ? 'heads' : 'tails';
    for (const x of fx) { this.tDo(u, t, x, sc, out); if (out.burn) break; }
  } else if (k === 'autoHit' || k === 'autoCrit' || k === 'ignoreResistance') (v === 'first' ? out.first : out.all)[k] = true;
  else if (k === 'ignoreCover') out.all.ignoreCover = true;
  else if (k === 'extraDamage') out.dmg.push({ dice: v.dice, type: v.type || '', name: nm });
  else if (k === 'advantage') out.advantage = true;
  else if (k === 'reroll') out.reroll = true;
  else if (k === 'burn') { out.burn = true; out.said.push(`${u.name}'s ${sc.a ? sc.a.name : 'action'} is burnt: no attack`); }
  // noLongRangeDisadvantage, ignoreLoading: accepted, nothing to do (the War Table never shoots at long range and never models loading)
  else this.tDo2(u, t, k, v, sc, out, nm);
};
/* the v2 words' effects (docs/custom-mechanics.md "Vocabulary v2"); `to: 'other'` aims a word at the scope's other creature */
Sim.prototype.tDo2 = function (u, t, k, v, sc, out, nm) {
  const who = to => (to === 'other' ? tOther(sc) : u);
  if (k === 'heal' || k === 'tempHp') {
    const o = who(v.to);
    if (!o || o.dead) return;
    const amt = Math.max(0, Math.round(v.pct !== undefined ? o.maxHp * v.pct / 100 : rollDice(v.n, this.R, false)));
    if (k === 'tempHp') { this.heal(u, o, amt, true); out.said.push(`${o.name} gains ${amt} temporary hit points (${nm})`); return; }
    const was = o.hp;
    if (o.hp <= 0 && !o.isPC) { o.hp = Math.min(o.maxHp, amt); this.boardChanged(); this.seeBloodied(o); }   // a phase that catches it at 0 (afterDamaged): it never went down
    else this.heal(u, o, amt);
    out.said.push(`${o.name} regains ${o.hp - was} hit points (${nm}): ${o.hp}/${o.maxHp}`);
  } else if (k === 'flag' || k === 'unflag') {
    if (k === 'flag') { if (u.tFlags && u.tFlags[v]) return; (u.tFlags = u.tFlags || {})[v] = true; out.said.push(`${u.name}: ${v} (${nm})`); }
    else if (u.tFlags && u.tFlags[v]) { delete u.tFlags[v]; out.said.push(`${u.name}: no longer ${v} (${nm})`); }
  } else if (k === 'buff') {
    const data = { duration: 'entire encounter' };
    ['ac', 'toHit', 'save', 'damage', 'damageReduction'].forEach(f => { if (v[f] !== undefined) data[f] = v[f]; });
    this.addBuff(u, u, { id: 'trait:' + t.idx, name: nm, ext: v.resist ? { resist: v.resist.map(x => String(x).toLowerCase()) } : {} }, data);
    out.said.push(`${u.name}: ${Object.keys(v).map(f => f === 'resist' ? 'resists ' + v.resist.join(', ') : (f === 'damage' || f === 'damageReduction' ? f + ' ' + v[f] : f + ' ' + (v[f] >= 0 ? '+' : '') + v[f])).join(', ')} for the rest of the fight (${nm})`);
  } else if (k === 'fly') {
    if ((u.fly || 0) >= v) return;
    u.fly = v; if (u.speed < v) { if (!u.tSpeed0) u.tSpeed0 = u.speed; u.speed = v; }
    this._flyMapVer = -1; this.boardChanged();
    out.said.push(`${u.name} gains a flying speed of ${v} ft (${nm})`);
  } else if (k === 'cleanse') {
    const n = u.buffs.filter(b => b.data && b.data.condition && b.src !== u.uid).length;
    this.dropBuffs(u, b => b.data && b.data.condition && b.src !== u.uid);
    if (u.grappledBy) { u.grappledBy = null; u.grappleInfo = null; }
    if (n) out.said.push(`${u.name} shakes off every condition on it (${nm})`);
  } else if (k === 'use') {
    // takes that action now, outside its turn's economy (Goddess of Rot "uses her Scarlet Aeonia"); never from inside another `use`
    const a = u.actions.find(x => tLow(x.name) === tLow(v));
    if (!a || this._tUse || u.hp <= 0 || u.dead || !u.onBoard || this.incap(u) || !this.usable(u, a)) return;
    if (out.said.length && this.record) { this.ev('effect', out.said.join('; '), { uid: u.uid }); out.said = []; }
    const mn = this._mn, keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf, this._strikeBy, this._strikesLeft];
    this._mn = u.n || 1; this._tUse = true;
    this._saveDmg = 0; this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveHalf = 0; this._strikeBy = null; this._strikesLeft = 0;
    try {
      this.spend(u, a);
      this.ev('effect', `${u.name} uses ${a.name} (${nm})`, { uid: u.uid });
      const at = this.mark(); this.doAction(u, a, null); this.hoist(at);
    } finally { this._mn = mn; this._tUse = false; [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf, this._strikeBy, this._strikesLeft] = keep; }
  } else if (k === 'bonus') out.bonus = (out.bonus || 0) + v;
  else if (k === 'disadvantage') out.disadvantage = true;
  else if (k === 'damage') this.tHurt(u, who(v.to || 'other'), v, nm);
  else if (k === 'redirect') out.redirect = out.redirect === 'all' ? 'all' : v;
  else if (k === 'recharge') {
    // a recharge roll won, a 1/fight use back, one more use of a limited one (never above its count)
    const all = tLow(v) === 'all', back = [];
    for (const a of u.actions.concat(u.surges || [])) {
      if (!all && tLow(a.name) !== tLow(v)) continue;
      const f = freqKind(a.freq);
      if (f === 'recharge' && u.recharge.get(a.id) === false) { u.recharge.set(a.id, true); back.push(a.name); }
      else if (f === '1/fight' && u.fightUses.has(a.id)) { u.fightUses.delete(a.id); back.push(a.name); }
      else if ((f === 'sr' || f === 'lr' || f === '1/day') && !(a.ext && a.ext.pool)) {
        const max = f === '1/day' ? 1 : (a.freq.uses || 1), cur = u.uses.get(a.id) || 0;
        if (cur < max) { u.uses.set(a.id, cur + 1); back.push(a.name); }
      }
    }
    if (back.length) out.said.push(`${u.name}'s ${back.join(', ')} ${back.length > 1 ? 'recharge' : 'recharges'} (${nm})`);
  }
  else if (k === 'condition' || k === 'push') this.tAfflict(u, who(v.to || 'other'), k, v, nm, out);
  else if (k === 'reduce') {
    const n = typeof v === 'number' ? v : Math.max(0, rollDice(v, this.R, false)), who = sc.tgt && sc.tgt !== u && sc.tgt.team === u.team ? sc.tgt : u;   // allyDamaged: the ally
    out.reduce = (out.reduce || 0) + n; out.said.push(`${who.name} takes ${n} less damage (${who === u ? '' : u.name + "'s "}${nm})`);
  }
  else if (k === 'absorb') {
    const c = (t.if || []).find(x => x && x.dmgType);           // the types it absorbs: its trait's dmgType, or all of it
    out.absorb = out.absorb === true || !c ? true : (out.absorb || []).concat(c.dmgType);
    out.absorbName = nm;
  }
  else if (k === 'stop') {
    const o = tOther(sc);
    if (!o || o.dead) return;
    if (v.save) {
      const s = this.saveRoll(o, v.save.dc, u, v.save.ability);
      if (s.success) { out.said.push(`${o.name} pushes on past ${u.name}'s ${nm} (${v.save.ability.toUpperCase()} ${Math.round(s.total)} vs DC ${v.save.dc})`); return; }
    }
    out.stop = true;
    this.addBuff(o, u, { id: 'stop:' + u.uid, name: nm, ext: { speedMult: 0 } }, { duration: 'until the end of its turn' }, { endTurn: this.current === o ? (o.turnNo || 0) : (o.turnNo || 0) + 1 });
    out.said.push(`${o.name} is stopped in its tracks (${u.name}'s ${nm}): speed 0 until the end of its turn`);
  }
  else if (k === 'mark' || k === 'unmark') {
    const o = tOther(sc);
    if (!o || o === u) return;
    const name = k === 'mark' ? v.name : v, key = u.uid + '|' + name, cur = tMarksOn(o, u, name);
    const now = k === 'mark' ? Math.max(cur, Math.min(typeof v.cap === 'number' ? v.cap : 99, cur + (typeof v.n === 'number' ? v.n : 1))) : 0;
    if (now === cur) return;
    (o.tMarks = o.tMarks || {})[key] = now;
    out.said.push(k === 'mark' ? `${o.name} carries ${now} ${name} (${u.name}'s ${nm})` : `${o.name}'s ${name} ${cur > 1 ? 'are' : 'is'} cleared (${nm})`);
  }
};
/* a foe of each foeEnters holder took one step (pre: its distances before the step, -1 for a holder it does not concern): the traits of every
   holder it came within reach of run, with it as the other creature. true when one of them stopped it (the mover's walk ends there) */
Sim.prototype.tEnter = function (u, pre, before) {
  let stop = false, fired = false;
  this.tNear.foeEnters.forEach((h, i) => {
    if (pre[i] < 0 || h.dead || !h.onBoard || h.hp <= 0 || u.dead || !u.onBoard) return;
    const r = this.traitRun(h, 'foeEnters', { tgt: u, pre: pre[i], before });
    if (r) fired = true;
    if (r && r.stop) stop = true;
  });
  // a trait that restrained, grappled or incapacitated it ends its walk too
  return stop || (fired && !u.dead && (!!u.grappledBy || this.incap(u) || this.has(u, ['Restrained']) || this.speedOf(u) <= 0));
};
/* beforeDamaged: `reduce` takes n off, then `absorb` turns the share of the damage its trait's dmgType names (all of it without one) into healing.
   Returns what is left to go on through resistances */
Sim.prototype.tAbsorb = function (src, tgt, raw, info) {
  const ty = tTypeOf(info), r = this.traitRun(tgt, 'beforeDamaged', { src, a: info.a, attack: !!info.roll, dmg: raw, dtype: ty });
  if (!r) return raw;
  if (r.reduce) raw = Math.max(0, raw - r.reduce);
  if (r.absorb && raw > 0) {
    const back = Math.floor(raw * (r.absorb === true ? 1 : tTypeShare(ty, r.absorb)));
    if (back > 0) {
      const was = tgt.hp;
      this.heal(tgt, tgt, back);
      raw -= back;
      this.ev('heal', `${tgt.name} absorbs ${back} ${ty || ''} damage (${r.absorbName}): +${tgt.hp - was} HP`.replace('  ', ' '), { uid: tgt.uid, target: tgt.uid });
    }
  }
  return raw;
};
/* interposing (allyDamaged + redirect): an attack's damage is about to reach tgt; the first guard on its side whose trait fires takes all of it,
   or half, as its own damage instance (its own resistances). Returns what is left for tgt. */
Sim.prototype.tGuard = function (src, tgt, raw, info) {
  for (const h of this.tNear.allyDamaged) {
    if (h === tgt || h.team !== tgt.team || h.dead || !h.onBoard || h.hp <= 0) continue;
    const r = this.traitRun(h, 'allyDamaged', { tgt, src, a: info.a, attack: !!info.roll, dmg: raw, dtype: tTypeOf(info) });
    if (r && r.reduce && !r.redirect) return Math.max(0, raw - r.reduce);         // a guard that cuts it (Spirit Shield, Interception)
    if (!r || !r.redirect) continue;
    const share = r.redirect === 'half' ? Math.floor(raw / 2) : raw;
    this.ev('react', `${h.name} takes ${r.redirect === 'half' ? 'half of ' : ''}the hit meant for ${tgt.name}`, { uid: h.uid, target: tgt.uid });
    if (share > 0) this.damage(src, h, share, Object.assign({}, info, { redirected: true }));
    return raw - share;
  }
  return raw;
};
/* a trait's condition or push on o (a save first when it has one): lasts round / next / save / fight (docs/custom-mechanics.md C9) */
Sim.prototype.tAfflict = function (u, o, k, v, nm, out) {
  if (!o || o.dead || !o.onBoard) return;
  const cond = k === 'condition' ? String(v.name).trim().toLowerCase().replace(/^./, c => c.toUpperCase()) : null;
  if (v.save) {
    const keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf];
    this._saveDmg = 0; this._saveStakes = cond && DANGER_CONDS.includes(cond) ? 1 : 0; this._saveCond = cond; this._saveA = null; this._saveHalf = 0;
    const s = this.saveRoll(o, v.save.dc, u, v.save.ability);
    [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf] = keep;
    if (s.success) { out.said.push(`${o.name} resists ${u.name}'s ${nm} (${v.save.ability.toUpperCase()} ${Math.round(s.total)} vs DC ${v.save.dc})`); return; }
  }
  if (k === 'push') { if (o !== u) { const at = this.mark(); this.push(u, o, v.ft); this.hoist(at); } return; }
  if (cond === 'Prone') { if (!this.has(o, ['Prone'])) { this.fallProne(o); out.said.push(`${o.name} is knocked prone (${u.name}'s ${nm})`); } return; }
  const lasts = v.lasts || (v.save ? 'save' : 'next');
  const data = { condition: cond, duration: lasts === 'round' ? '1 round' : lasts === 'save' ? 'repeat the save each round' : lasts === 'fight' ? 'entire encounter' : 'until the end of its next turn' };
  const extra = lasts === 'save' ? { dc: v.save.dc, saveAbility: v.save.ability } : lasts === 'next' ? { endTurn: (o.turnNo || 0) + 1 } : null;
  const b = this.addBuff(o, u, { id: 'trait:' + u.uid + ':' + nm, name: nm }, data, extra);
  if (!b.immune) out.said.push(`${o.name} is ${cond.toLowerCase()} (${u.name}'s ${nm}${lasts === 'save' ? ', save ends' : lasts === 'round' ? ', until its next turn' : lasts === 'fight' ? ', for the fight' : ', until the end of its next turn'})`);
};
/* a trait's damage (an aura, a retaliation): its own instance, a save first if it has one; trait damage never sets off more trait damage */
Sim.prototype.tHurt = function (u, o, v, nm) {
  if (!o || o.dead || !o.onBoard || this._tHurt || (o === u && v.to !== 'self')) return;     // hurting itself only when the trait says to: 'self'
  let amt = Math.max(0, Math.floor(rollDice(v.dice, this.R, false))), note = '';
  if (v.save) {
    const keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf];
    this._saveDmg = amt; this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveHalf = v.save.half ? Math.floor(amt / 2) : 0;
    const s = this.saveRoll(o, v.save.dc, u, v.save.ability);
    [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf] = keep;
    note = ` (${v.save.ability.toUpperCase()} ${Math.round(s.total)} vs DC ${v.save.dc}${s.success ? ', saved' : ''})`;
    if (s.success) amt = v.save.half ? Math.floor(amt / 2) : 0;
  }
  const at = this.mark();
  this._tHurt = true;
  let d = 0;
  try { d = amt > 0 ? this.damage(u, o, amt, { type: v.type || '' }) : 0; } finally { this._tHurt = false; }
  this.ev('attack', `${u.name}'s ${nm} hurts ${o.name}${note}: ${d} damage`, { uid: u.uid, target: o.uid, hit: d > 0, dmg: d });
  this.hoist(at);
};
/* the trait effects that apply to one swing of u's action a (beforeAction's, set by doAction): { autoHit, autoCrit, ignoreResistance, ignoreCover, advantage } or null */
Sim.prototype.tSwing = function (u, a) {
  const T = this._tAct;
  if (!T || T.u !== u || T.id !== a.id) return null;
  const f = this._tSwingI === 0 ? T.out.first : {};
  return { autoHit: !!(T.out.all.autoHit || f.autoHit), autoCrit: !!(T.out.all.autoCrit || f.autoCrit), ignoreResistance: !!(T.out.all.ignoreResistance || f.ignoreResistance),
           ignoreCover: !!T.out.all.ignoreCover, advantage: !!T.out.advantage };
};
/* which parts of u's turn went unused, for turnEnd (a burnt action counts as used: it was spent) */
Sim.prototype.tUnused = function (u) {
  const s = this.turnSeq, out = [];
  if (!u.movedThisTurn && !((u._steps || 0) > 0) && u.stoodTurn !== s) out.push('move');
  if (u._bonSeq !== s) out.push('bonus');
  if (u._actSeq !== s) out.push('action');
  return out;
};
Sim.prototype.coinWords = function (out) {
  const bits = [];
  if (out.miss) bits.push('the attack misses instead');
  if (out.buff && out.buff.condition === 'Attacks with Advantage') bits.push('advantage on its next attack roll');
  if (out.buff && out.buff.condition === 'Attacks with Disadvantage') bits.push('disadvantage on its next attack roll');
  if (out.hitDmg) bits.push(`+${out.hitDmg}${out.hitType ? ' ' + out.hitType : ''} on a hit`);
  return bits.join(', ') || 'nothing';
};
Sim.prototype.afterHitExt = function (u, t, a, hit) {
  const ex = a.ext || {};
  if (!hit || t.dead) return;   // a creature knocked to 0 can still be grabbed or swallowed
  if (ex.grapple && !t.grappledBy && !t.swallowedBy && sizeIdx(t.size, 2) <= sizeIdx(ex.grapple.maxSize, 2)) {
    let ok = true;
    if (typeof ex.grapple.dc === 'number') ok = !this.saveRoll(t, ex.grapple.dc, u, 'strdex', { magic: magicSource(a) }).success;
    if (ok) {
      t.grappledBy = u.uid; this.anyGrapple = true;
      t.grappleInfo = { escapeDC: ex.grapple.escapeDC || 10, restrains: ex.grapple.restrains !== false, name: a.name, range: Math.max(5, Math.min(10, a._range || 5)) };
      this.ev('effect', `${t.name} is grappled by ${u.name}${t.grappleInfo.restrains ? ' and restrained' : ''}`, { uid: t.uid });
      if (t.alt > 0 && !(u.alt > 0)) this.fallCheck(t);
    }
  }
  if (ex.swallow && t.grappledBy === u.uid) {
    const cap = ex.swallow.capacity || 1;
    if (u.inside.length < cap) {
      t.grappledBy = null; t.grappleInfo = null;
      this.mountOff(t, 'its mount is swallowed');
      t.swallowedBy = u.uid; t.swallowInfo = ex.swallow; t.onBoard = false; this.boardChanged();
      u.inside.push(t.uid);
      this.ev('swallow', `${u.name} swallows ${t.name}!`, { uid: u.uid, target: t.uid });
    }
  }
};
Sim.prototype.expel = function (w, v, why) {
  if (!v) return;
  w.inside = w.inside.filter(x => x !== v.uid);
  v.swallowedBy = null; v.swallowInfo = null; v.onBoard = true;
  // land in the nearest free square
  let best = null, bd = Infinity;
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
    const x = w.x + dx, y = w.y + dy;
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) continue;
    if ((this.occupant(x, y, v.n) && !(w.dead && x === w.x && y === w.y)) || this.isWall(x, y)) continue;
    const d = Math.max(Math.abs(dx), Math.abs(dy)) + this.R() * 0.1;
    if (d < bd) { bd = d; best = { x, y }; }
  }
  if (best) { v.x = best.x; v.y = best.y; }
  this.boardChanged();
  this.fallProne(v);
  this.ev('expel', why === 'freed' ? `${v.name} crawls out of ${w.name}` : `${w.name} regurgitates ${v.name}, who lands prone`, { uid: v.uid, target: w.uid });
};

Sim.prototype.doAction = function (u, a, plan, opt) {
  if (a.man) return this.manDo(u, a, plan);          // grapple, shove, Help, escape (Phase 11)
  opt = opt || {};
  this.learnAction(u, a);
  if (isAttackAction(a) && this.current === u) u.atkSeq = this.turnSeq;     // it took the Attack action this turn (ext.afterAttack bonus attacks)
  if (!isHideAction(a) && (a._spell || a.useSaves || a.type === 'debuff') && !(a.type === 'atk' && !a.useSaves) && this.isHidden(u)) {
    this.dropBuffs(u, b => b.expiry === 'hide');
    if (this.record) this.ev('effect', `${u.name} gives away its hiding place`, { uid: u.uid });
  }
  if ((a._spell || (a.ext && a.ext.innateSpell)) && u.buffs.some(b => b.breakOnAct) && !(a.buff && a.buff.condition === 'Invisible') && !(a.type === 'atk' && !a.useSaves)) this.breakInvis(u, 'casts a spell');   // a spell attack: after its roll (attackRoll)
  if (a.ext && a.ext.grantsBuff) {
    const g = a.ext.grantsBuff;
    this.addBuff(u, u, { id: g.id, name: g.name || a.name, ext: { endsOnIncap: g.endsOnIncap !== false } }, { duration: g.duration || 'entire encounter' });
    this.ev('buff', `${u.name}: ${g.name || a.name}`, { uid: u.uid });
  }
  if (a._spell && a._spell.level) {
    const k = (u.castLevel || a._spell.level) - a._spell.level;
    const extra = a._spell.upcast && k > 0 ? Array(k).fill(a._spell.upcast).join(' + ') : '';
    const extraT = a._spell.upcastTargets && k > 0 ? { targets: (a.targets || 1) + a._spell.upcastTargets * k } : {};
    a = Object.assign({}, a, { name: `${a.name} (L${u.castLevel || a._spell.level})` }, extraT,
      extra ? (a.type === 'heal' ? { amount: a.amount + ' + ' + extra } : a.type === 'atk' ? { dpr: a.dpr + ' + ' + extra } : {}) : {});
    if (extra && a.type === 'atk' && a.ext && a.ext.wtDpr) a.ext = Object.assign({}, a.ext, { wtDpr: a.ext.wtDpr + ' + ' + extra });
  }
  if (!plan) plan = this.plan(u, a, 0) || { targets: [] };
  let targets = plan.friends && plan.friends.length ? plan.targets.concat(plan.friends.filter(f => !plan.targets.includes(f) && !f.dead)) : plan.targets;
  if (!targets.length && a.target !== 'self') return false;
  // custom mechanics before the action (ext.traits, beforeAction): a coin first (tails can burn the action), then swings bought, cover ignored…
  const tB = u.traits && u.traits.beforeAction && !opt.inside ? this.traitRun(u, 'beforeAction', { a, targets }) : null;
  if (tB && tB.burn) return true;
  if ((a._spell || (a.ext && a.ext.innateSpell)) && !opt.inside && this.counterCheck(u, a, plan)) return true;      // a foe's Counterspell
  if ((a.type === 'atk' || a.type === 'debuff') && !plan.area && !opt.inside && this.cancelled(u, a, targets)) return true;
  if (a._spell && (a.type === 'atk' || a.type === 'debuff') && !opt.inside) a = this.spellbreak(u, a);
  if (plan.area && a.ext && a.ext.zone) {
    const cells = new Set(plan.area.cells.map(c => c[0] + c[1] * this.W));
    const old = this.zones.filter(z => z.src === u.uid && z.id === a.id);
    this.zones = this.zones.filter(z => !(z.src === u.uid && z.id === a.id));
    old.forEach(z => this.ev('zoneEnd', `${a.name} moves`, { uid: u.uid, zid: z.zid }));
    const zid = this.zoneSeq = (this.zoneSeq || 0) + 1;
    const zn = { zid, src: u.uid, id: a.id, cells, rough: !!a.ext.zone.difficult, fog: !!a.ext.zone.fog, conc: !!(a._spell && a._spell.conc) };
    if (a.ext.zone.halve) { zn.halve = true; this.anyHalve = true; }          // Spirit Guardians: enemies in it move at half speed
    if (a.ext.zone.dmg && a.useSaves) {
      const ar = plan.area;
      Object.assign(zn, { dmg: true, follow: !!a.ext.zone.follow, spec: { shape: ar.shape, size: ar.size, explicit: true, square: !!ar.square, bn: ar.bn }, act: a,
        spare: !!(a.ext.area && a.ext.area.selective), name: a.name.replace(/ \(L\d\)$/, ''), hit: {},
        until: a._spell && a._spell.conc && u.concentrating === a.id && u.concUntil ? u.concUntil : this.round + ((a.ext.hold) || 10) - 1 });
      for (const t of targets) zn.hit[t.uid] = this.round;
    }
    // light and darkness (docs/ai-v2.md "Phase 10"): Darkness is magical darkness; Daylight is sunlight around its point and ends a Darkness
    // of 3rd level or lower that it overlaps
    if (a.ext.zone.dark || a.ext.zone.light) {
      Object.assign(zn, { dark: !!a.ext.zone.dark, light: !!a.ext.zone.light, at: { x: plan.area.tx, y: plan.area.ty }, radius: plan.area.size || 15, lvl: u.castLevel || (a._spell && a._spell.level) || 0 });
      if (zn.light) for (const d of this.zones.filter(z => z.dark && (z.lvl || 0) <= 3 && [...z.cells].some(i => cells.has(i)))) {
        this.zones = this.zones.filter(z => z !== d);
        this.ev('zoneEnd', `${a.name.replace(/ \(L\d\)$/, '')} dispels the darkness`, { uid: u.uid, zid: d.zid });
        const ds = this.byId[d.src];
        if (ds && ds.concentrating === d.id) this.endConcentration(ds, 'dispelled');
      }
    }
    this.zones.push(zn);
    this.applyZones();
    this._pendingZone = { zid, cells: [...cells].map(i => [i % this.W, (i / this.W) | 0]), zkind: a.ext.zone.fog ? 'fog' : zn.dark ? 'dark' : zn.light ? 'light' : zn.dmg ? 'dmg' : 'rough', name: a.name, uid: u.uid };
  }
  if (plan.area && this.fire && a.type === 'atk' && fireArea(a)) this.ignite(plan.area.cells, u);     // fuel it catches burns (docs/ai-v2.md "Map features")
  if (plan.area && this.record) {
    const ar = plan.area;
    const label = { sphere: `${ar.size}-ft-radius burst`, cone: `${ar.size}-ft cone`, line: `${ar.size}-ft line`, cube: `${ar.size}-ft cube`, emanation: ar.square || (a.ext.area && a.ext.area.square) ? `${ar.size * 2}-ft square around it` : `${ar.size} ft around it` }[ar.shape];
    const ff = plan.friends ? plan.friends.filter(f => targets.includes(f)).length : 0;
    this.ev('aoe', `${u.name} unleashes ${a.name} (${label}), catching ${targets.length}${ff ? ` (${ff} of them on its own side)` : ''}`, { uid: u.uid, target: targets[0] && targets[0].uid, shape: ar.shape, size: ar.size, ox: ar.ox, oy: ar.oy, tx: ar.tx, ty: ar.ty, cells: ar.cells, hits: targets.map(t => t.uid), harm: a.type === 'atk' ? 'dmg' : 'cond' });
  }
  if (this._pendingZone) {
    const z = this._pendingZone; this._pendingZone = null;
    this.ev('zone', z.zkind === 'fog' ? `${z.name} fills the area: nobody sees into or out of it` : z.zkind === 'dark' ? `${z.name}: magical darkness fills the area (darkvision can't see through it)` : z.zkind === 'light' ? `${z.name}: sunlight fills the area` : z.zkind === 'dmg' ? `${z.name} lingers: it hurts whoever starts a turn in it or walks in` : `${z.name} turns the ground into difficult terrain`, { uid: z.uid, zid: z.zid, cells: z.cells, zkind: z.zkind });
  }
  if (a.ext && a.ext.zone && (a.ext.zone.fog || a.ext.zone.dark || a.ext.zone.light)) return true;
  if (a.ext && a.ext.targetTypes) targets = targets.filter(t => typeOk(a, t));      // only creatures of those types (Turn Undead's area, docs/ai-v2.md "Phase 9")
  // cover against Dexterity saves is measured from where the effect comes from: a burst's point, else the caster
  const ar0 = plan.area, keepC = this._coverFrom, keepI = this._ignoreCover;   // reactions can resolve inside another action
  this._coverFrom = ar0 && (ar0.shape === 'sphere' || (ar0.shape === 'cube' && Math.max(Math.abs(ar0.tx - ar0.ox), Math.abs(ar0.ty - ar0.oy)) > 1)) ? { x: ar0.tx, y: ar0.ty } : null;
  this._ignoreCover = /sacred flame/i.test(a.name || '') || !!(a.ext && a.ext.ignoreCover);
  if (!u.traits && !this._tAct && !this._actA) { try { return this.doActionInner(u, a, plan, opt, targets); } finally { this._coverFrom = keepC; this._ignoreCover = keepI; } }
  const keepT = this._tAct, keepA = this._actA, keepS = this._tSwingI;
  this._tAct = tB ? { u, id: a.id, out: tB } : null; this._actA = a; this._tSwingI = 0;
  try { return this.doActionInner(u, a, plan, opt, targets); } finally { this._coverFrom = keepC; this._ignoreCover = keepI; this._tAct = keepT; this._actA = keepA; this._tSwingI = keepS; }
};
/* a reaction that voids an attack or spell aimed at its user (ext.cancelAction): the attacker saves or loses the action */
Sim.prototype.cancelReaction = function (t) {
  if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t)) return null;
  return t.actions.find(y => y.actionSlot === 4 && y.ext && y.ext.cancelAction && this.usable(t, y) && this.condOk(t, y)) || null;
};
Sim.prototype.cancelled = function (u, a, targets) {
  for (const t of targets) {
    if (t.team === u.team) continue;
    const x = this.cancelReaction(t);
    if (!x || this.dist(t, u) > Math.max(5, x.ext.range || 60)) continue;
    t.reaction = false; this.spend(t, x);
    t.seenCancel = true;
    if (this.learning(otherTeam(t.team))) this.kind(otherTeam(t.team), t).cancel = true;
    const dc = Number(avgDice(x.saveDC));
    const s = dc < 99 ? this.saveRoll(u, dc, t, x.ext.saveAbility, { magic: magicSource(x) }) : { success: false, total: 0 };
    if (s.success) { this.ev('react', `${t.name} uses ${x.name}, but ${u.name} pushes through (${s.total} vs DC ${dc})`, { uid: t.uid, target: u.uid }); return false; }
    this.ev('react', `${t.name} uses ${x.name}: ${u.name}'s ${a.name} is cancelled${dc < 99 ? ` (${s.total} vs DC ${dc})` : ''}`, { uid: t.uid, target: u.uid });
    return true;
  }
  return false;
};
/* a reaction that strikes at a spell cast next to it (ext.spellbreaker): a damaging spell loses what the blow deals,
   any other spell's DC drops by 2 */
Sim.prototype.spellbreak = function (u, a) {
  for (const t of this.enemiesOf(u)) {
    if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t) || !t.onBoard) continue;
    const x = t.actions.find(y => y.actionSlot === 4 && y.ext && y.ext.spellbreaker && this.usable(t, y) && this.condOk(t, y));
    if (!x || this.dist(t, u) > Math.max(5, x.ext.spellbreaker.range || 5)) continue;
    const w = t.actions.filter(o => o.type === 'atk' && !o.useSaves && o.actionSlot === 0).map(o => avgDice((o.ext && o.ext.wtDpr) || o.dpr) / Math.max(1, o.targets || 1)).sort((p, q) => q - p)[0] || 0;
    t.reaction = false; this.spend(t, x);
    const blow = Math.max(0, Math.round(rollDice(String(Math.round(w * 2) / 2 || 0), this.R, false)));
    if (a.type === 'atk' && a.useSaves) {
      a = Object.assign({}, a, { toHit: Number(avgDice(a.toHit)) - 2, dpr: blow ? a.dpr + ' - ' + Math.round(blow / Math.max(1, a.targets || 1)) : a.dpr });
      this.ev('react', `${t.name} strikes at ${u.name}'s ${a.name}: DC down by 2, ${blow} less damage`, { uid: t.uid, target: u.uid });
    } else if (a.type === 'atk') {
      a = Object.assign({}, a, { dpr: blow ? a.dpr + ' - ' + Math.round(blow / Math.max(1, a.targets || 1)) : a.dpr });
      this.ev('react', `${t.name} strikes at ${u.name}'s ${a.name}: ${blow} less damage`, { uid: t.uid, target: u.uid });
    } else {
      a = Object.assign({}, a, { saveDC: Number(avgDice(a.saveDC)) - 2 });
      this.ev('react', `${t.name} strikes at ${u.name}'s ${a.name}: its DC drops by 2`, { uid: t.uid, target: u.uid });
    }
    return a;
  }
  return a;
};
/* the chance u's action against t goes through, as u's side sees it */
Sim.prototype.throughChance = function (u, t) {
  if (t.team === u.team) return 1;
  const m = this.kOf(u, t);
  if (m && !(t.seenCancel || (m === 'learn' && this.kind(u.team, t).cancel))) return 1;
  const x = this.cancelReaction(t);
  if (!x) return 1;
  const dc = Number(avgDice(x.saveDC));
  if (dc >= 99) return 0.05;
  const pass = Math.min(1, Math.max(0.05, (21 + this.saveBonusFor(u, x.ext.saveAbility) - dc) / 20));
  return this.saveAdvantage(u, x) ? 1 - (1 - pass) * (1 - pass) : pass;      // u knows its own sheet
};
Sim.prototype.doActionInner = function (u, a, plan, opt, targets) {
  if (a.type === 'atk') {
    if (opt.inside) this.resolveAttackAction(u, a, targets, { inside: true });
    else this.resolveAttackAction(u, a, targets, opt);
    return true;
  }
  if (a.type === 'heal') {
    const hx = a.ext || {};
    for (const t of targets) {
      let amt;
      if (hx.pool) {
        // spend as many dice from the pool as the wound needs, up to the per-use cap
        const avgDie = ((hx.pool.die || 6) + 1) / 2, left = u.uses.get(a.id) || 0;
        const need = t.hp <= 0 ? t.maxHp * 0.5 : t.maxHp - t.hp;
        const pick = isHpPool(a) && u._poolPick ? u._poolPick.get(a.id + "|" + t.uid) : 0;      // v2 chose the points (v2HpPool)
        const n = Math.max(1, Math.min(hx.pool.maxPer || left, left, pick || Math.ceil(need / avgDie)));
        u.uses.set(a.id, left - n);
        amt = rollDice(n + 'd' + (hx.pool.die || 6), this.R, false);
      } else amt = rollDice(a.amount, this.R, false);
      if (hx.aid) {
        // Aid: maximum and current hit points both go up, for the rest of the day
        if (!t.aided) { t.aided = true; t.maxHp += Math.round(amt); }
        this.heal(u, t, amt, false);
        this.ev('heal', `${u.name} → ${t.name}: ${a.name}, max HP +${Math.round(amt)}`, { uid: u.uid, target: t.uid });
        continue;
      }
      const hpWas = t.hp;
      this.heal(u, t, amt, a.tempHP);
      if (a.tempHP && (hx.retaliate || hx.tempBuff)) {
        const lvl = (a._spell && u.castLevel) || 1;
        const data = Object.assign({ duration: 'entire encounter' }, hx.tempBuff || {});
        this.addBuff(t, u, a, data, { whileTemp: true, retaliate: hx.retaliate ? hx.retaliate.dmg * (hx.retaliate.perLevel ? lvl : 1) : 0, retaliateType: hx.retaliate && hx.retaliate.type });
      }
      this.ev('heal', `${u.name} → ${t.name}: ${a.name}, +${a.tempHP ? Math.round(amt) : t.hp - hpWas}${a.tempHP ? ' temp' : ''} HP`, { uid: u.uid, target: t.uid });
      if (hx.endCure) this.dropBuffs(t, b => hx.endCure.indexOf(b.data.condition) >= 0);          // Mass Heal, Power Word Heal
    }
    return true;
  }
  if (a.ext && a.ext.command) {
    const c = this.byId[a.ext.command];
    if (c) { c.commanded = true; this.ev('buff', `${u.name} commands ${c.name}`, { uid: u.uid, target: c.uid }); }
    return true;
  }
  if (a.type === 'buff' && a.ext && a.ext.coin) {
    const f = this.coinFlip(u, a);
    this.ev('buff', `${u.name} flips the coin (${a.name}): ${f.heads ? 'heads' : 'tails'} — ${this.coinWords(f.out)}`, { uid: u.uid });
    return true;
  }
  const succ = (a.ext && typeof a.ext.successChance === 'number') ? a.ext.successChance : 1;
  const sr = succ < 1 ? this.R() : -1;
  if (succ < 1 && sr >= succ) { this.ev('fail', `${u.name} tries ${a.name} — fails`, { uid: u.uid }); return true; }
  // Hide: the Stealth total (15 or more) is the DC to find it (docs/ai-v2.md "Phase 10"); read off the same roll: the chance is (21 + Stealth − 15) / 20
  if (isHideAction(a)) this._hideDc = sr < 0 ? 20 : 14 + Math.max(1, Math.ceil((succ - sr) * 20));
  if (a.ext && a.ext.summon) return this.summonCast(u, a);         // docs/ai-v2.md "Summons and companions"
  if (a.type === 'buff' && a.ext && a.ext.cure) { for (const t of targets) this.cureCast(u, a, t); return true; }
  if (a.type === 'buff' && a.ext && a.ext.stabilize) {
    for (const t of targets) if (t.hp <= 0 && !t.dead) { t.stable = true; t.deathF = 0; t.deathS = 0; this.ev('buff', `${u.name}: ${a.name}, ${t.name} is stable`, { uid: u.uid, target: t.uid }); }
    return true;
  }
  if (a.type === 'buff') {
    const mk = a.ext && a.ext.mark ? this.markPick(u, a) : null;       // Hunter's Mark / Hex: one creature (docs/ai-v2.md "Phase 8", 3)
    const bdata = upBuffed(a, u.castLevel);
    for (const t of targets) this.addBuff(t, u, a, bdata, a.ext && a.ext.mark ? { mark: mk ? mk.t.uid : null } : undefined);
    if (a.ext && a.ext.rollField) this.fieldUp(u, a);          // a d20 field (docs/custom-mechanics.md D1)
    this.ev('buff', `${u.name}: ${a.name}${mk ? ' → ' + mk.t.name : targets.length === 1 && targets[0] === u ? '' : ' → ' + targets.map(t => t.name).join(', ')}`, { uid: u.uid, target: mk ? mk.t.uid : targets[0] && targets[0].uid });
    return true;
  }
  if (a.type === 'debuff' && a.ext && a.ext.remove) return this.removeCast(u, a, targets);
  if (a.type === 'debuff') {
    const ax = a.ext || {};
    for (const t of targets) {
      if (ax.targetIf === 'concentrating' && !t.concentrating) { if (this.record) this.ev('effect', `${a.name}: ${t.name} holds no spell, so nothing happens`, { uid: u.uid, target: t.uid }); continue; }
      if (ax.hpGate) { this.hpGateHit(u, a, t); continue; }          // Power Word Stun and Kill
      if (ax.hpTiers) { this.hpTierHit(u, a, t); continue; }          // Divine Word
      const dc = Number(avgDice(a.saveDC));
      const sab = ax.saveAbility;
      this._saveStakes = a.buff && DANGER_CONDS.includes(a.buff.condition) ? 1 : 0; this._saveA = a;
      this._saveCond = a.buff && a.buff.condition;
      const s = this.saveRoll(t, dc, u, sab);
      this._saveStakes = 0; this._saveCond = null; this._saveA = null;
      if (!s.success) {
        // how long it lasts in the target's own turns (docs/custom-mechanics.md D7): until its next turn starts / ends
        const tn = t.turnNo || 0, lx = ax.lasts === 'startNext' ? { startTurn: tn + 1 } : ax.lasts === 'endNext' ? { endTurn: tn + 1 } : null;
        const data = lx ? Object.assign({}, a.buff, { duration: ax.lasts === 'startNext' ? 'until the start of its next turn' : 'until the end of its next turn' }) : a.buff;
        this.addBuff(t, u, a, data, Object.assign({ dc, saveAbility: sab }, lx));
        if (ax.onHit) this.onHitEffects(u, t, a, 0);
        if ((ax.endConc || ax.breakConc) && t.concentrating) this.endConcentration(t, `${u.name}'s ${a.name}`);      // Stale Memory: the spell is lost (D6)
      }
      this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc >= 99 ? '—' : dc}${sab && sab !== 'strdex' && dc < 99 ? ' ' + sab.toUpperCase() : ''} — ${s.autoFail ? 'auto-fails, ' : ''}${s.success ? 'saved' : 'affected' + (a.buff.condition ? ' (' + a.buff.condition + ')' : '')}`,
        { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: this.dist(u, t) > 5 });
    }
    return true;
  }
  return false;
};
/* Power Word Kill / Stun (ext.hpGate = { max, kill | stun, dice, type }): no save; at `max` HP or fewer it dies or is Stunned, above that
   it takes the dice, or (stun) its Speed is 0 until the caster's next turn */
Sim.prototype.hpGateHit = function (u, a, t) {
  const g = a.ext.hpGate, dc = a.ext.dc || Number(avgDice(a.saveDC)) || 13;
  if (g.kill) {
    if (t.hp <= g.max) { this.ev('effect', `${a.name}: ${t.name} dies`, { uid: u.uid, target: t.uid }); t.hp = 0; this.kill(t, u, a.name); return; }
    const at = this.mark(), d = this.damage(u, t, Math.floor(rollDice(g.dice, this.R, false)), { a, type: g.type });
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, ${d} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: d, ranged: true });
    this.hoist(at);
    return;
  }
  if (t.hp <= g.max) {
    this.addBuff(t, u, a, a.buff, { dc: dc, saveAbility: a.ext.saveAbility || 'con' });
    this.ev('effect', `${t.name} is affected by ${a.name}: ${a.buff.condition}`, { uid: u.uid, target: t.uid });
  } else {
    this.addBuff(t, u, { id: a.id, name: a.name, ext: { speedMult: 0 } }, { duration: '1 round' });
    this.ev('effect', `${t.name} cannot move (${a.name})`, { uid: u.uid, target: t.uid });
  }
};
/* Divine Word (ext.hpTiers = [[hp, 'die' | [conditions]], …], ext.banish: types sent away on a failed save) */
Sim.prototype.hpTierHit = function (u, a, t) {
  const s = this.saveRoll(t, Number(avgDice(a.saveDC)), u, a.ext.saveAbility);
  this.ev('save', `${u.name} → ${t.name}: ${a.name} — ${s.success ? 'saved' : 'failed'}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: true });
  if (s.success) return;
  const tier = a.ext.hpTiers.find(x => t.hp <= x[0]);
  if (tier && tier[1] === 'die') { t.hp = 0; this.kill(t, u, a.name); return; }
  if (a.ext.banish && a.ext.banish.indexOf(String((t.tpl && t.tpl.type) || '').toLowerCase()) >= 0) { this.goneForGood(t, a.name); return; }
  if (tier) this.addBuff(t, u, a, { duration: 'entire encounter', condition: tier[1][0] }, { also: tier[1].slice(1) });
};
/* a buff's numbers at the slot it was cast with (ext.upBuff = { level: { toHit, damage } }: Magic Weapon, Elemental Weapon) */
function upBuffed(a, level) {
  const up = a.ext && a.ext.upBuff;
  if (!up || !level) return a.buff;
  let out = a.buff;
  for (const k of Object.keys(up).map(Number).sort((p, q) => p - q)) if (level >= k) out = Object.assign({}, a.buff, up[k]);
  return out;
}

Object.assign(ENG, { reactFits, tMarksOn, upBuffed });
})(typeof window !== 'undefined' ? window : globalThis);
