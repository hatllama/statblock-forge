/* TACTICAL ENGINE: the rules (file list and how the parts share names: js/engine/base.js).
   The event log and unit state, buffs & conditions, uses and pools, target selection, carrying out a move,
   damage/healing/death and concentration, reactions on taking damage, triggers. The rest of the rules follow in rolls.js, maneuvers.js,
   board.js, traits.js and actions.js. Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { rollDice, avgDice, INCAP, listOf, damageMultFor, bestTypeFor, freqKind, rcKey, Sim, otherTeam, concSpell,effectName, liveBuffs, AI_BASE, makeUnit, summonTemplate, SIZES, footOf, gearWeapon, sizeIdx, spellAttack, scoreGiven, abilityMod, undrain, DRAIN_ENDS } = ENG;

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
  // keep the line itself first. What changed since the event before it (the blow's hit points, after a reaction's own line) belongs at the
  // end of what it caused: it goes there as `late`, which only the replay reads (not enumerable, so recorded logs are as they were)
  if (e.state && Object.keys(e.state).length) {
    const last = this.events[this.events.length - 1];
    if (!last.late) Object.defineProperty(last, 'late', { value: {} });
    Object.assign(last.late, e.state);
  }
  this.events.splice(at, 0, Object.assign(e, { state: {} }));
};
Sim.prototype.unitState = function (u) {
  return { x: u.x, y: u.y, hp: Math.round(u.hp * 10) / 10, maxHp: u.maxHp0 !== undefined && u.maxHp !== u.maxHp0 ? u.maxHp : undefined, temp: u.temp, onBoard: u.onBoard, dead: !!u.dead, down: u.hp <= 0 && !u.dead,
           conds: Array.from(this.conds(u)).sort(), stable: u.stable, ds: u.deathS, df: u.deathF,
           grappledBy: u.grappledBy, swallowedBy: u.swallowedBy,
           slots: u.slots ? u.slots.map((n, i) => n + '/' + u.slotsMax[i]).slice(0, u.slotsMax.reduce((m, n, i) => n ? i + 1 : m, 0)).join(' ') : undefined,
           conc: u.concentrating ? ((u.actions.find(a => a.id === u.concentrating) || {}).name || 'a spell') : undefined,
           alt: u.fly || u.alt ? (u.alt || 0) * 5 : undefined,
           n: this.shapeSeen && this.shapeSeen.has(u.uid) ? u.n : undefined,      // a body that has changed size (Phase 13): the replay draws it
           // for the token inspector: what's on it, what it has left
           ac: this.ac(u), ground: this.T.anyH ? this.T.h[u.x + u.y * this.W] * 5 : 0,
           buffs: u.buffs.length || u.drained ? u.buffs.map(b => this.buffInfo(u, b)).concat(Object.keys(u.drained || {}).map(ab =>
             [ABIL_WORD[ab] + ' lowered', `−${u.drained[ab].lost} (score ${this.scoreOf(u, ab)})`, { fight: 'the whole fight', rest: 'until a rest', lr: 'until a long rest' }[u.drained[ab].lasts], ''])) : undefined,
           uses: this.usesInfo(u),
           react: u.reaction ? undefined : false,
           leg: u.hasLegendary ? u.legendaryLeft + '/' + u.legendaryMax : undefined,
           legRes: u.legResMax ? u.uses.get('__legres') + '/' + u.legResMax : undefined,
           luck: u.luckMax ? u.uses.get('__luck') + '/' + u.luckMax : undefined,
           fled: u.fled || undefined, away: u.removed ? u.removed.kind : u.under ? 'under' : undefined };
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
  if (b.oneAct) bits.push('an action or a bonus action, not both');
  if (b.confuse) bits.push('confused');
  if (b.noHeal) bits.push('regains no hit points');
  if (b.expiry === 'hide') bits.push('hidden');
  const src = b.src && b.src !== u.uid ? (this.units.find(o => o.uid === b.src) || {}).name : '';
  return [b.name, bits.join(', '), EXPIRY_TEXT[b.expiry] || b.expiry || '', src || ''];
};
/* limited uses left: "Rage 2/3", recharges, once-a-fight features */
Sim.prototype.usesInfo = function (u) {
  const out = [];
  if (u.resMax) for (const k in u.resMax) out.push(`${k} ${u.uses.get('res:' + k) || 0}/${u.resMax[k].uses}`);
  if (u.indomitable && !u.indomitable.res) out.push(`Indomitable ${u.uses.get('__indom') || 0}/${u.indomitable.uses}`);
  for (const a of u.surges || []) { const k = freqKind(a.freq); if (k !== 'at will') out.push(`${a.name} ${u.uses.get(a.id) || 0}/${a.freq.uses || 1}`); }
  for (const a of u.actions) {
    if (a._spell) continue;
    const k = freqKind(a.freq);
    if (a.ext && a.ext.pool) out.push(`${a.name} ${u.uses.get(a.id)}/${a.ext.pool.dice || 1}`);
    else if (k === 'sr' || k === 'lr' || k === '1/day') out.push(`${a.name} ${u.uses.get(a.id) || 0}/${k === '1/day' ? 1 : (a.freq.uses || 1)}${k === 'sr' ? ' (short rest)' : ''}`);
    else if (k === '1/fight') out.push(`${a.name} ${u.fightUses.get(a.id) ? 'used' : 'ready'}`);
    else if (k === 'recharge') out.push(`${a.name} ${u.recharge.get(rcKey(a)) === false ? 'recharging' : 'ready'}`);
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
  if (u.grappledBy && u.grappleInfo && u.grappleInfo.cond) s.add(u.grappleInfo.cond);      // "stunned until this grapple ends" (ext.grapple.cond)
  if (u.swallowedBy) { s.add('Blinded'); s.add('Restrained'); }
  if (u.invis) s.add('Invisible');                     // "has the Invisible condition" as a trait (Invisible Stalker): always
  if (u.blurred && !INCAP.some(c => s.has(c))) s.add('Is attacked with Disadvantage');     // Blurred Form: unless it is Incapacitated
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
Sim.prototype.has = function (u, list) {
  if (!u.buffs.length && (u.hp > 0 || u.dead || !u.isPC) && !u.grappledBy && !u.swallowedBy && !u.invis && !u.blurred) return false;     // nothing conds would read
  const c = this.conds(u); return list.some(x => c.has(x));
};
Sim.prototype.incap = function (u) { return u.dead || this.has(u, INCAP); };
/* Charmed (2024): u can't attack t, nor aim a harmful ability at it, when t is the creature that charmed it (docs/ai-v2.md "Phase 8") */
Sim.prototype.charmedBy = function (u, t) {
  if (!t) return false;
  for (const b of u.buffs) if ((b.data.condition === 'Charmed' || (b.also && b.also.indexOf('Charmed') >= 0)) && b.src === t.uid) return true;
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
/* a creature's d20 Test penalty from Exhaustion (2024: −2 per level) and from being raised from the dead (Raise Dead: −4, one less a long rest; docs/ai-v2.md "Phase 14") */
Sim.prototype.exhPen = function (u) { return 2 * (u.exh || 0) + (u.raisePen || 0); };
Sim.prototype.sumBuff = function (u, field, roll, vs) {
  let t = 0;
  for (const b of liveBuffs(u)) if (b.data[field] !== undefined && b.data[field] !== '' && !(field === 'damage' && 'mark' in b && (!vs || b.mark !== vs.uid))) t += roll ? rollDice(b.data[field], this.R, false) : avgDice(b.data[field]);   // a mark's damage is for its creature only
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
    if (e.spellWard && this.kWarded(u, { _spell: a._spell, ext: a.ext, type: 'debuff' }, e)) continue;    // Limited Magic Immunity it knows of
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
  for (const b of liveBuffs(u)) if (typeof b.data[field] === 'number') t *= b.data[field];
  return t;
};
Sim.prototype.ac = function (u) {
  let ac = u.baseAC + this.sumBuff(u, 'ac', false);
  if (u.traits && u.traits.passive) ac += this.tPassiveAc(u);     // a standing bonus while its conditions hold (Formation; docs/custom-mechanics.md G)
  for (const b of u.buffs) if (b.acMin > ac) ac = b.acMin;          // Barkskin
  if (u.gear && u.gear.armor) ac -= u.gear.armor;                      // corroded armor (Antennae; corrodeOn)
  if (u.drained && u.drained.dex) ac -= this.drainAc(u);
  return ac;
};
/* attached (ext.attach, the Darkmantle's Crush; docs/ai-v2.md "The last of the SRD", 5): u holds on to t (u.attachedTo, u.attach), its speed 0 (speedOf),
   it goes where t goes (attachFollow after every move of t), it attacks only t (v2PoolFor) with Advantage when the text says (attackRoll); t's condition
   while it holds on (a buff from u, attachCond). It lets go when either drops or leaves the board, or t detaches it (manDo 'detach': its action, a check
   against the DC) */
Sim.prototype.attachOn = function (u, t, A, hadAdv) {
  const again = u.attachedTo === t.uid;          // a later hit while attached: it may now cover the target
  u.attachedTo = t.uid; u.attach = A; this.anyAttach = true;
  if (!again) this.ev('effect', `${u.name} attaches to ${t.name}`, { uid: u.uid, target: t.uid });
  if (A.cond && sizeIdx(t.size, 2) <= sizeIdx(A.cond.maxSize, 2) && (!A.cond.needAdv || hadAdv) && !t.buffs.some(b => b.id === 'attach:' + u.uid)) {
    const b = this.addBuff(t, u, { id: 'attach:' + u.uid, name: u.name + ' (attached)', ext: {} }, { condition: A.cond.name, duration: 'entire encounter' });
    if (b && !b.immune) this.ev('effect', `${t.name} is ${A.cond.name.toLowerCase()} while ${u.name} covers it`, { uid: t.uid });
  }
  this.boardChanged();
};
Sim.prototype.detach = function (u, why) {
  const t = this.byId[u.attachedTo];
  u.attachedTo = null; u.attach = null;
  if (t) this.dropBuffs(t, b => b.id === 'attach:' + u.uid);
  if (why) this.ev('effect', `${u.name} lets go${t ? ' of ' + t.name : ''} (${why})`, { uid: u.uid });
  this.boardChanged();
};
/* t moved (walked, pushed, teleported): whatever is attached to it comes along, to the free square next to it closest to where it was */
Sim.prototype.attachFollow = function (t) {
  for (const o of this.units) {
    if (o.attachedTo !== t.uid || o.dead) continue;
    if (t.dead || !t.onBoard || t.hp <= 0) { this.detach(o, t.dead || t.hp <= 0 ? t.name + ' is down' : t.name + ' is gone'); continue; }
    if (this.dist(o, t) <= 5) continue;
    let best = null, bd = Infinity;
    for (let dy = -(o.n || 1); dy <= (t.n || 1); dy++) for (let dx = -(o.n || 1); dx <= (t.n || 1); dx++) {
      const x = t.x + dx, y = t.y + dy;
      if (x < 0 || y < 0 || x >= this.W || y >= this.H || !this.fits(o, x, y)) continue;
      const d = Math.abs(x - o.x) + Math.abs(y - o.y);
      if (d < bd && this.distXY(x, y, t) <= 5) { bd = d; best = { x, y }; }
    }
    if (!best) { this.detach(o, 'no room beside ' + t.name); continue; }
    o.x = best.x; o.y = best.y; this.boardChanged();
  }
};
/* gear that corrodes (docs/ai-v2.md "The last of the SRD", 5): o's nonmagical weapon (the action `w`, by name) takes a cumulative -n to its attack rolls,
   destroyed at -max (usable says no); its armor -n to the AC it gives, destroyed when that leaves AC 10. Kept on the unit for the day (Mending is not
   cast). Returns what changed, for the log */
Sim.prototype.gearPen = function (u, a) { const g = u.gear && u.gear.w; return g && g[a.name] && gearWeapon(a) ? g[a.name].pen : 0; };
Sim.prototype.gearGone = function (u, a) { const g = u.gear && u.gear.w; return !!(g && g[a.name] && g[a.name].pen >= g[a.name].max && gearWeapon(a)); };
Sim.prototype.corrodeOn = function (o, kind, n, max, src, w) {
  const g = o.gear || (o.gear = { w: {}, armor: 0 });
  n = n || 1;
  if (kind === 'weapon') {
    if (!w || !gearWeapon(w)) return '';
    const c = g.w[w.name] || (g.w[w.name] = { pen: 0, max: max || 5 });
    if (c.pen >= c.max) return '';
    c.pen = Math.min(c.max, c.pen + n);
    return c.pen >= c.max ? `${o.name}'s ${w.name} is destroyed` : `${o.name}'s ${w.name} corrodes (-${c.pen} to hit)`;
  }
  const room = Math.max(0, this.ac(o) - 10);
  if (!room) return '';
  g.armor += Math.min(n, room);
  return this.ac(o) <= 10 ? `${o.name}'s armor is destroyed (AC ${this.ac(o)})` : `${o.name}'s armor corrodes (AC ${this.ac(o)})`;
};
/* lowered ability scores (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained"): u.drained = { str: { lost, hp, lasts } }, null for nearly
   everyone. scoreOf: the score as it stands (printed, else estimated from its modifier); drainMod: how many points its modifier has fallen; drainAtk: the same for the
   ability a uses (a spell attack its best mental one, a ranged attack Dexterity, a melee one the better of Strength and Dexterity) */
const ABIL_WORD = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const modOf = score => Math.floor((score - 10) / 2);
const scoreFull = (u, ab) => { const g = scoreGiven(u, ab); return g !== null ? g : Math.max(1, 10 + 2 * abilityMod(u, ab)); };
Sim.prototype.scoreOf = function (u, ab) { return Math.max(0, scoreFull(u, ab) - (u.drained && u.drained[ab] ? u.drained[ab].lost : 0)); };
Sim.prototype.drainMod = function (u, ab) { return u.drained && u.drained[ab] ? modOf(scoreFull(u, ab)) - modOf(this.scoreOf(u, ab)) : 0; };
const mindOf = u => ['int', 'wis', 'cha'].reduce((p, q) => abilityMod(u, q) > abilityMod(u, p) ? q : p);
Sim.prototype.atkAbility = function (u, a) {
  if (spellAttack(a)) return mindOf(u);
  if ((a._range || 5) > 10 && !(a.ext && a.ext.melee)) return 'dex';
  return abilityMod(u, 'str') >= abilityMod(u, 'dex') ? 'str' : 'dex';
};
Sim.prototype.drainAtk = function (u, a) { return u.drained ? this.drainMod(u, this.atkAbility(u, a)) : 0; };
// off the save DC of its spells; off its escape bonus (the better of Athletics and Acrobatics); off its AC (what a positive Dexterity modifier gave)
Sim.prototype.drainDc = function (u) { return u.drained && u.hasSpells ? this.drainMod(u, mindOf(u)) : 0; };
Sim.prototype.drainEsc = function (u) {
  if (!u.drained) return 0;
  const s = abilityMod(u, 'str'), d = abilityMod(u, 'dex');
  return Math.max(s, d) - Math.max(s - this.drainMod(u, 'str'), d - this.drainMod(u, 'dex'));
};
Sim.prototype.drainAc = function (u) { const d = abilityMod(u, 'dex'); return Math.max(0, d) - Math.max(0, d - this.drainMod(u, 'dex')); };
/* t loses D.dice from each score D names (ext.onHit.scoreDrain = { ab: [abilities], dice, zero: 'dies' | a condition, lasts: 'fight' | 'rest' | 'lr' }), and
   what a score of 0 does */
Sim.prototype.drainScore = function (u, t, D, name) {
  for (const ab of D.ab) {
    if (t.dead) return;
    const was = this.scoreOf(t, ab), now = Math.max(0, was - Math.max(0, Math.floor(rollDice(D.dice, this.R, false))));
    if (now < was) {
      const m0 = this.drainMod(t, ab), lasts = DRAIN_ENDS[D.lasts] === undefined ? 'lr' : D.lasts;
      t.drained = t.drained || {};
      const d = t.drained[ab] || (t.drained[ab] = { lost: 0, hp: 0, lasts });
      d.lost += was - now;
      if (DRAIN_ENDS[lasts] > DRAIN_ENDS[d.lasts]) d.lasts = lasts;
      const m = this.drainMod(t, ab) - m0;
      let hp = 0;
      if (ab === 'con' && m > 0 && !t.shape) {          // a hit point a Hit Die for each point of the modifier
        hp = Math.min(t.maxHp - 1, m * (t.hd ? t.hd.max : Math.max(1, Math.round(t.maxHp / 8))));
        t.maxHp -= hp; d.hp += hp; if (t.hp > t.maxHp) t.hp = t.maxHp;
      }
      this.ev('effect', `${t.name}'s ${ABIL_WORD[ab]} score drops by ${was - now} to ${now} (${name})${m > 0 ? `: its modifier is ${m} lower` : ''}${hp ? `, and its Hit Point maximum ${hp}` : ''}`, { uid: t.uid });
    }
    if (now > 0 || !D.zero) continue;
    if (D.zero === 'dies') { this.kill(t, u, `its ${ABIL_WORD[ab]} is 0`); return; }
    if (t.hp > 0 && !t.buffs.some(b => b.id === 'zero:' + ab)) {
      const b = this.addBuff(t, u, { id: 'zero:' + ab, name: ABIL_WORD[ab] + ' 0', ext: {} }, { duration: 'entire encounter', condition: D.zero });
      if (b && !b.immune) {
        this.ev('effect', `${t.name} is ${D.zero.toLowerCase()}: its ${ABIL_WORD[ab]} is 0`, { uid: t.uid });
        if (t.concentrating && this.incap(t)) this.endConcentration(t, 'incapacitated');
      }
    }
  }
};
/* a bonus on u's next attack roll (the trait word nextAttack, ext.onHit.nextHit): u.nextHit = [{ n, name, vs }], vs a uid when only a roll at that creature takes it.
   One of the same name and source does not add to itself */
Sim.prototype.nextHitAdd = function (u, n, name, src, vs) {
  const key = src.uid + ':' + name;
  u.nextHit = (u.nextHit || []).filter(x => x.key !== key).concat([{ key, n, name, vs: vs ? src.uid : null }]);
};
Sim.prototype.nextHitAvg = function (u, t) { return u.nextHit.reduce((s, x) => s + (!x.vs || x.vs === t.uid ? avgDice(x.n) : 0), 0); };
Sim.prototype.nextHitRoll = function (u, t) {
  const now = u.nextHit.filter(x => !x.vs || x.vs === t.uid);
  if (!now.length) return 0;
  const left = u.nextHit.filter(x => now.indexOf(x) < 0);
  u.nextHit = left.length ? left : null;
  const sum = now.reduce((s, x) => s + rollDice(x.n, this.R, false), 0);
  if (this.record) this.ev('effect', `${u.name} adds ${sum} to its attack roll (${now.map(x => x.name).join(', ')})`, { uid: u.uid });
  return sum;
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
    if (x.restoreScores && String(b.id).indexOf('zero:') === 0) return true;      // what an ability score of 0 does (drainScore)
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
  // Greater Restoration: a lowered ability score (and what a score of 0 did), when there is no other condition to end
  if (a.ext.restoreScores && t.drained && (!list.length || String(list[0].id).indexOf('zero:') === 0)) {
    const back = undrain(t, 2);
    this.dropBuffs(t, b => back.some(ab => b.id === 'zero:' + ab));
    this.ev('buff', `${u.name}: ${a.name} restores ${t.name}'s ${back.map(ab => ABIL_WORD[ab]).join(' and ')}`, { uid: u.uid, target: t.uid });
    return;
  }
  if (!list.length) { this.ev('buff', `${u.name}: ${a.name} on ${t.name} ends nothing`, { uid: u.uid, target: t.uid }); return; }
  this.dropBuffs(t, b => list.indexOf(b) >= 0);
  for (const b of list) {
    const src = this.byId[b.src];
    if (src && src.concentrating === b.id && !this.units.some(o => o.buffs.some(x => x.src === b.src && x.id === b.id))) this.endConcentration(src, 'dispelled');
  }
  this.ev('buff', `${u.name}: ${a.name} frees ${t.name} (${list.map(b => b.name).join(', ')})`, { uid: u.uid, target: t.uid });
};
/* can't holder be given condition cond: its statblock's condition immunities, or a spell's (Heroes' Feast, Mind Blank)? When so, its foes see it
   (seenImmune, read by kImmune in learn mode) and the log says so */
Sim.prototype.immuneTo = function (holder, cond) {
  const c = String(cond).toLowerCase();
  if (!((holder.condImmune && holder.condImmune.indexOf(c) >= 0) || holder.buffs.some(b => b.condImm && b.condImm.indexOf(c) >= 0))) return false;
  (holder.seenImmune = holder.seenImmune || []).push(c);
  if (this.record) this.ev('effect', `${holder.name} is immune to being ${c}`, { uid: holder.uid });
  return true;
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
  // Confused (docs/ai-v2.md "Fanmade statblocks, round 2"): the export plays it as Incapacitated; here its turns go as its d10 says (confusedTurn)
  if (data && data.condition === 'Incapacitated' && action.ext && action.ext.confuse && holder !== src) { data = Object.assign({}, data); delete data.condition; }
  // Freedom of Movement: magic can't make it Restrained
  if (data && data.condition === 'Restrained' && holder.freeMove && holder !== src && magicSource(action)) {
    if (this.record) this.ev('effect', `${holder.name} can't be restrained by magic`, { uid: holder.uid });
    return { id: action.id, name: action.name, data: {}, immune: true };
  }
  // Charmed: the export plays it as Incapacitated; here it is its own condition whose source is the charmer (ext.charm)
  if (data && data.condition === 'Incapacitated' && action.ext && action.ext.charm && holder !== src) data = Object.assign({}, data, { condition: 'Charmed' });
  // knocked Prone (a rider, a mastery): the export says "Is attacked with Advantage"; here it is the real Prone, until it stands up (ext.prone)
  if (data && data.condition === 'Is attacked with Advantage' && action.ext && action.ext.prone && holder !== src) {
    if (this.has(holder, ['Prone'])) return { id: action.id, name: action.name, data: {}, already: true };
    data = Object.assign({}, data, { condition: 'Prone', duration: 'until it stands up' });
  }
  if (data && data.condition && holder !== src && this.immuneTo(holder, data.condition)) return { id: action.id, name: action.name, data: {}, immune: true };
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
  if (ax.concDis) b.concDis = true;                                            // Cloud of Insects: Disadvantage on Concentration saves
  if (ax.endsOnIncap) b.endsOnIncap = true;
  if (ax.resist) b.resist = listOf(ax.resist);                                  // Rage: resistance while it lasts
  if (ax.dmgImmune) b.dmgImmune = listOf(ax.dmgImmune);                         // Mind Blank: immunity to a damage type (docs/ai-v2.md "The last spells")
  if (ax.condImm) b.condImm = listOf(ax.condImm);                               // Heroes' Feast, Mind Blank: conditions it cannot have
  if (ax.endsOnDamage) b.endsOnDamage = true;
  if (ax.advOnce) b.advOnce = true;                                             // Moonlight Step: Advantage on its next attack roll (Phase 15)
  if (ax.markAdv) b.markAdv = true;                                             // Precise Hunter: Advantage against the marked creature (docs/ai-v2.md "Phase 15")
  if (ax.missToHit) b.missToHit = true;                                         // Living Legend: once a turn a missed weapon attack hits
  if (ax.saveReroll) b.saveReroll = true;                                       // Living Legend: a failed save rerolled on the reaction
  if (ax.noAdv) b.noAdv = true;                                                 // Trance of Order: no attack roll against it has Advantage
  if (ax.d20Min) b.d20Min = +ax.d20Min;                                         // …and its own d20s count as that at the least
  if (ax.majesty) b.majesty = +ax.majesty;                                      // Unbreakable Majesty: the save DC against hitting it
  // Phase 12 spell effects (docs/ai-v2.md "Phase 12")
  if (ax.haste) b.haste = true;
  if (ax.oaDis) b.oaDis = true;                                // Boots of Speed: opportunity attacks against the wearer have Disadvantage (docs/ai-v2.md "Magic items 2")
  if (ax.extraSwings) b.extraSwings = ax.extraSwings;          // Swift Quiver
  if (ax.slowed && holder !== src) { b.slowed = true; holder.reaction = false; }
  if (ax.oneAct && holder !== src) b.oneAct = true;            // "either an action or a bonus action on its turn, not both" (Slowing Breath, Fetid Cloud)
  if (ax.confuse && holder !== src) { b.confuse = ax.confuse; holder.reaction = false; }
  if (ax.noHeal && holder !== src) b.noHeal = true;            // it regains no hit points while this lasts (healBlocked)
  if (ax.riderDot && holder !== src) { b.dot = ax.riderDot.dice; b.dtype = ax.riderDot.type; }     // damage at the start of each of its turns while this lasts
  if (ax.heroism) b.heroism = +ax.heroism || 1;
  if (ax.acMin) b.acMin = ax.acMin;
  if (ax.atkPen) b.atkPen = ax.atkPen;
  if (ax.share && holder !== src) b.share = true;
  if (ax.guardTypes) b.guardTypes = ax.guardTypes.slice();
  // Starry Form (docs/ai-v2.md "Phase 13b as built"): the constellation (one at a time), Chalice's heal rider, Dragon's floor on concentration saves
  if (ax.starry) b.starry = ax.starry;
  if (ax.healRider) b.healRider = ax.healRider;
  if (ax.concMin) b.concMin = +ax.concMin;
  if (typeof ax.grantFly === 'number' && holder === src && !concSpell(action) && !ax.starry) { holder.fly = Math.max(holder.fly || 0, ax.grantFly); holder.speed = Math.max(holder.speed, ax.grantFly); }
  else if (typeof ax.grantFly === 'number') {     // Fly on another creature (docs/ai-v2.md "Phase 10"): its fly speed goes when the spell does (endConcentration), or the buff (dropBuffs: Starry Form's Dragon)
    b.flyWas = { fly: holder.fly || 0, speed: holder.speed }; holder.fly = Math.max(holder.fly || 0, ax.grantFly); holder.speed = Math.max(holder.speed, ax.grantFly); holder.hover = holder.hover || 'spell';
  }
  if (ax.enlarge) {            // Enlarge (docs/ai-v2.md "Rules backlog", 3): Advantage on Strength saves and checks, one size bigger while it lasts (endConcentration, the fight's end)
    b.strAdv = true;
    const again = holder.sizeWas, was = again || this.sizeGrow(holder);         // cast again on it: it stays grown
    if (was) b.sizeWas = was;
    if (was && !again) { if (this.record) this.ev('effect', `${holder.name} grows to ${holder.size}`, { uid: holder.uid }); }
  }
  if (ax.strDis && holder !== src) b.strDis = true;     // Weakening Breath: Disadvantage on its Strength saves too
  if (ax.reduce && holder !== src) {   // Reduce (docs/ai-v2.md "Rules backlog, group 2", 1): Disadvantage on Strength saves and checks, 1d4 less attack damage (not below 1), one size smaller
    b.strDis = true; b.reduce = true; b.data.damage = '-1d4';
    const again = holder.sizeWas, was = again || this.sizeGrow(holder, -1);
    if (was) b.sizeWas = was;
    if (was && !again) { if (this.record) this.ev('effect', `${holder.name} shrinks to ${holder.size}`, { uid: holder.uid }); }
  }
  if (ax.grantClimb && !(holder.climb >= holder.speed)) { b.climbWas = holder.climb || 0; holder.climb = holder.speed; this._rmCache = null; }    // Spider Climb: goes when the spell does (endConcentration)
  if (ax.stealth) { b.stealth = +ax.stealth; this.anyStealth = true; }      // Pass without Trace: its side within 30 ft add it to Hide (stealthOf)
  if (ax.vow) { b.vow = true; src.vowOn = true; }                            // Vow of Enmity: Advantage on attacks against the marked creature (featureAdv)
  if (ax.breakOnAct) b.breakOnAct = true;          // Invisibility: ends after the holder attacks, deals damage or casts a spell
  if (Array.isArray(ax.breakOnUse)) b.breakOnUse = ax.breakOnUse;      // and after it uses one of these (Vanish: Consume Life)
  if (ax.seeInvis) holder.seeInvis = true;         // See Invisibility (the rest of the fight)
  if (typeof ax.mirror === 'number') { b.mirror = ax.mirror; delete b.data.damageTakenMultiplier; }
  // "…or use its action on its next turn…": the export calls it Incapacitated; here it only costs that action
  if (ax.loseAction && holder !== src) { delete b.data.condition; b.loseAction = true; }
  if (ax.saveOnDamage && holder !== src) b.saveOnDamage = ax.saveOnDamage;
  if (ax.lure && holder !== src) { b.lure = ax.lure; this.anyLure = true; }       // Luring Song: pulled toward its source on its turns (lureStep, encounter.js)
  if (ax.rollEcho && holder !== src) { b.rollEcho = true; this.rollFx = true; }      // its next d20 is its previous one (docs/custom-mechanics.md D2)
  if (b.data.noSpells) holder.noSpellsOn = true;                                       // no spellcasting while it lasts (D6)
  if (ax.damageType) { b.dtype = ax.damageType; b.dmagic = !!(action._spell || ax.magical); }
  if (magicSource(action)) b.magic = true;                                    // its repeat saves are against magic
  // the rest of the 2024 spells (docs/ai-v2.md "The rest of the spells")
  if (ax.also) { const al = ax.also.filter(c => !(holder.condImmune && holder.condImmune.indexOf(String(c).toLowerCase()) >= 0)); if (al.length) b.also = al; }
  if (ax.duel && holder !== src) b.duel = true;
  if (ax.sanctuary) b.sanctuary = +ax.sanctuary || 13;
  if (ax.oncePerTurn) b.oncePerTurn = true;
  if (ax.thenOn && holder !== src) { b.thenOn = ax.thenOn; if (ax.thenRepeat) b.thenRepeat = true; }
  if (ax.failDmg && holder !== src) b.failDmg = ax.failDmg;
  if (ax.grantDark && holder.senses) holder.senses = Object.assign({}, holder.senses, { dark: Math.max(holder.senses.dark || 0, ax.grantDark) });     // 8 hours: the rest of the fight
  if (ax.realTypes && ax.resist) delete b.data.damageTakenMultiplier;          // Stoneskin: the real types, not the export's average
  // Magic Resistance's "advantage on saves" is against magic only (by name too: creatures saved before ext.vsMagic)
  if (data && data.condition === 'Saves with Advantage' && (ax.vsMagic || /magic resistance/i.test(action.name || ''))) b.vsMagic = true;
  // the export's averaged resistance gives way to the real damage types when the creature lists them
  if (ax.avgResist && holder.dmgMods && typeof b.data.damageTakenMultiplier === 'number') b.data.damageTakenMultiplier = Math.round(b.data.damageTakenMultiplier / ax.avgResist * 100) / 100;   // real duplicates here, an average in the export
  if (extra) Object.assign(b, extra);
  if (!holder.dup && holder.buffs.length) { const n = effectName(b.name); if (holder.buffs.some(x => effectName(x.name) === n)) holder.dup = true; }   // two of a name: liveBuffs
  if (this._lairNow && b.expiry === '1 round') b.expiry = 'lair';      // from a lair action: until initiative count 20 on the next round (encounter.js lair)
  // Hiding (self-applied Invisible) lasts until the creature attacks or its next turn ends (2024 Hide)
  if (holder === src && data.condition === 'Invisible' && data.duration === '1 round') { b.expiry = 'hide'; b.madeOnTurn = holder.turnNo || 0; b.dc = this._hideDc || 15; this._hideDc = 0; }
  holder.buffs.push(b);
  if (this.anyGrapple && b.data.condition && INCAP.indexOf(b.data.condition) >= 0) this.releaseGrappleOf(holder);    // an Incapacitated grappler lets go (2024)
  if (holder.concentrating && (b.data.condition || b.also) && this.incap(holder)) this.endConcentration(holder, 'incapacitated');   // and its concentration ends (2024)
  if (ax.lead && ax.lead.dice) { b.lead = { dice: String(ax.lead.dice), within: +ax.lead.within || 30 }; holder.leadHeard = true; }      // Leadership (leadOf, traits.js)
  if (this.leadN && (b.data.condition || b.also) && this.incap(holder)) this.leadEnd(holder);
  if (ax.hideGlow) { b.hideGlow = true; this._lm = null; }      // Vanish: "the wisp and its light have the Invisible condition" (lightMap)
  if (b.data.condition) { this._rmCache = null; this._sightOn = undefined; }   // an Incapacitated creature's space can be walked through: the movement maps change; Invisible / Blinded turn sight on
  if (holder.fly) this._flyMapVer = -1;   // knocked out of the air, or given wings
  if (holder.alt > 0) this.fallCheck(holder);
  if (holder.shape && holder.shape.kind === 'wild' && !holder.shape.pool && b.data.condition && INCAP.indexOf(b.data.condition) >= 0) this.shapeBack(holder, 'incapacitated');
  // the effect's other conditions, each with a length of its own (ext.andCond; docs/ai-v2.md "Fanmade statblocks, round 2")
  if (ax.andCond && holder !== src) for (const c of ax.andCond) {
    const pr = c.condition === 'Prone';
    this.addBuff(holder, src, { id: action.id + ':' + c.condition, name: action.name, _spell: action._spell, ext: Object.assign({}, pr ? { prone: true } : {}, ax.magical ? { magical: true } : {}, ax.innateSpell ? { innateSpell: true } : {}) },
      { duration: c.duration, condition: pr ? 'Is attacked with Advantage' : c.condition }, extra && { dc: extra.dc, saveAbility: extra.saveAbility });
  }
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
  let flown = null;
  u.buffs = u.buffs.filter(b => { if (!pred(b)) return true; if (b.flyWas) (flown || (flown = [])).push(b); return false; });
  if (u.buffs.length !== n) { this._rmCache = null; this._sightOn = undefined; if (u.glow) this._lm = null; }     // a condition may have ended (see addBuff); a hidden light shows again
  if (flown) for (const b of flown) {            // a fly speed the buff gave goes with it (Starry Form's Dragon on Incapacitated), and a creature up in the air falls
    u.fly = b.flyWas.fly; u.speed = b.flyWas.speed; if (u.hover === 'spell') u.hover = false;
    this._flyMapVer = -1; this.fallCheck(u);
  }
  if (u.fly) this._flyMapVer = -1;
};
/* an action whose saving throws are saves against magic: a spell, an innate spell, an action marked magical, or an entry whose own text says so (ext.magicEffect) */
function magicSource(a) { return !!(a && (a._spell || (a.ext && (a.ext.innateSpell || a.ext.magical || a.ext.magicEffect)))); }

/* ----- uses ----- */
Sim.prototype.slotFor = function (u, level) {
  if (!level) return 0;
  for (let l = level; l <= 9; l++) if (u.slots[l - 1] > 0) return l;
  return -1;
};
Sim.prototype.usable = function (u, a) {
  if (a.ext && a.ext.hitDie && !(u.hd && u.hd.left > 0)) return false;      // Durable: a Hit Die spent in the fight
  if (a.ext && (a.ext.prefight || a.ext.revivify || a.ext.raise)) return false;    // Raise Dead & co.: at a rest only (day.js restRaises)     // pre-fight buffs are cast in the morning only (morningCasts), Revivify when the fight ends (endFightRevives)
  if (a.ext && a.ext.shape) {                                       // Wild Shape only in its own form; leaving it only in one
    if (a.ext.shape.kind === 'revert') return !!u.shape;
    if ((a.ext.shape.kind === 'wild' || a.ext.shape.kind === 'change') && !this.canShape(u)) return false;
    if (a.ext.shape.kind === 'self' && !this.canSelfShape(u, a)) return false;      // a monster's own forms (docs/ai-v2.md "Phase 13b as built")
  }
  if (this.anySilence && (a._spell || (a.ext && a.ext.innateSpell)) && !(a.ext && a.ext.noV) && this.silentAt(u)) return false;     // Silence: no Verbal component
  if (a.ext && a.ext.command) return (a.ext.group || [a.ext.command]).some(id => { const c = this.byId && this.byId[id]; return !!(c && !c.dead && c.onBoard && !c.commanded); });   // a companion it can command now
  if (a.ext && a.ext.arcOf) {                                       // Witch Bolt's follow-up: on a later turn, while the arc holds
    const k = u.arc;
    return !!(k && k.id === a.ext.arcOf && u.concentrating === k.id && this.round <= (u.concUntil || 0) && (u.turnNo || 0) > k.turn && !this.arcBroken(u));
  }
  if (a.ext && a.ext.req && !this.tCond(u, a.ext.req, { a })) return false;   // a precondition in the trait words (Aimed Shot: has not moved this turn)
  if (a.ext && a.ext.consume && !this.enemiesOf(u).some(t => this.consumable(t))) return false;     // Consume Life: nobody is down
  // an action paid in movement (Deadly Leap: "spends 5 feet of movement to jump"): not at speed 0 (Grappled, Restrained) or with too little left
  if (a.ext && a.ext.moveCost && (u.grappledBy || this.has(u, ['Restrained']) || this.speedOf(u) - (this.current === u ? (u._steps || 0) * 5 : 0) < a.ext.moveCost)) return false;
  if (a.ext && a.ext.summon && (a.ext.summon.corpse || a.ext.summon.max) && !this.summonRoom(u, a)) return false;     // Create Specter: a fresh corpse, fewer than its cap
  if (a.ext && a.ext.remove && a.ext.remove.rule === '2014' && this.rules.planeShift !== '2014') return false;   // Plane Shift on a foe: the 2014 text only
  if (u.noSpellsOn && (a._spell || (a.ext && (a.ext.innateSpell || a.ext.itemSpell))) && u.buffs.some(b => b.data.noSpells)) return false;   // Feeblemind: no spellcasting (D6)
  if (u.grappledBy && u.grappleInfo && u.grappleInfo.noSpells && (a._spell || (a.ext && a.ext.innateSpell))) return false;      // held so that it can't speak (Vortex)
  if (a.ext && a.ext.swapAct && !a.ext.swapAct.every(n => this.swapAction(u, a, n))) return false;     // a routine with a swapped swing needs that action ready (Fire Breath recharged, a slot for the spell)
  if (a.ext && a.ext.mark && this.markLoose(u, a)) return true;     // moving a mark whose creature is gone: a bonus action, nothing else
  if (a._spell) {
    if (!a._spell.level) return true;
    if (a.actionSlot === 4 && u.reviver && this.v2Eats(u, this.slotFor(u, a._spell.level))) return false;   // no scorer for reactions yet (roadmap phase 3): they leave a kept slot alone
    if (this.sustaining(u, a)) return true;                                                  // moving Moonbeam, another Call Lightning bolt: no new slot
    if (this.freeCast(u, a)) return true;                                                    // Paladin's Smite: no slot needed
    if (a._spell.conc && a.ext && a.ext.zone && a.ext.zone.dmg && u.concentrating === a.id && (this.zones || []).some(z => z.src === u.uid && z.id === a.id)) return false;   // it's already up
    if (a.actionSlot !== 4 && u.slotTurn === u.turnNo && this.current === u) return false;   // one spell slot per turn (2024 rules)
    if (a.actionSlot === 1 && u.reserveSlot) return false;                                  // the action is going to need it
    const sl = this.slotFor(u, a._spell.level);
    return sl > 0 && !(a.ext && a.ext.maxSlot && sl > a.ext.maxSlot);                        // "using a spell slot of 3rd level or lower" (castAnyActs)
  }
  if (a.ext && a.ext.pool) return (u.uses.get(a.id) || 0) >= 1;
  if (a.ext && a.ext.poolFrom) return (u.uses.get(a.ext.poolFrom) || 0) >= (a.ext.poolCost || 1);    // Restoring Touch: points of Lay on Hands' pool (Phase 15)
  if (a.ext && a.ext.resource && !((u.uses.get('res:' + a.ext.resource) || 0) >= (a.ext.resourceCost || 1))) return false;   // a superiority die to spend
  if (a.ext && a.ext.inOrder && (u.uses.get('res:' + a.ext.inOrder.pool) || 0) !== a.ext.inOrder.of - a.ext.inOrder.i) return false;   // the next roar of the sequence only (Roar)
  if (u.gear && this.gearGone(u, a)) return false;     // its weapon is destroyed (corrodeOn)
  if (a.ext && a.ext.innateSpell) {                    // an innate spell it holds: used again free (ext.sustain), else not cast again while its area is up
    if (this.sustaining(u, a)) return true;
    if (a.ext.conc && a.ext.zone && a.ext.zone.dmg && u.concentrating === a.id && (this.zones || []).some(z => z.src === u.uid && z.id === a.id)) return false;
  }
  if (a.ext && a.ext.noRepeat) return u.lastRound.get(a.id) !== this.round - 1;   // "can't use the same lair action two rounds in a row" (docs/custom-mechanics.md D7)
  if (a.ext && a.ext.shareRc && u.recharge.get(rcKey(a)) === false) return false;      // another option of the same recharge was used (Breath Weapons)
  const k = freqKind(a.freq);
  if (k === 'at will') return true;
  if (k === '1/fight') return !u.fightUses.has(a.id);
  if (k === 'recharge') return u.recharge.get(rcKey(a)) !== false;
  return (u.uses.get(a.id) || 0) > 0;
};
/* a spell with a use that takes no slot left (ext.freeCast names its pool in ext.resources: Paladin's Smite) */
/* Arcane Apotheosis: with Innate Sorcery up, the first Metamagic copy of its turn costs no Sorcery Points */
Sim.prototype.freeMeta = function (u, a) {
  return !!(u.apotheosis && a.ext && a.ext.meta && this.current === u && u._apoTurn !== this.turnSeq && u.buffs.some(b => /^Innate Sorcery/.test(b.name || '')));
};
Sim.prototype.freeCast = function (u, a) {
  const k = a._spell && a.ext && a.ext.freeCast;
  return !!k && (u.uses.get('res:' + k) || 0) >= 1;
};
/* a concentration spell the caster is already holding that its action re-uses for free (ext.sustain), within its duration */
Sim.prototype.sustaining = function (u, a) {
  return !!(a.ext && a.ext.sustain && concSpell(a) && u.concentrating === a.id && this.round <= (u.concUntil || 0));
};
Sim.prototype.spend = function (u, a) {
  u.usedThisFight.add(a.id);
  if (a.ext && a.ext.hitDie && u.hd) u.hd.left--;
  if (u.traits && this.current === u) { if (a.actionSlot === 0) u._actSeq = this.turnSeq; else if (a.actionSlot === 1) u._bonSeq = this.turnSeq; }   // what turnEnd counts as used
  if (u.usesUsed && this.current === u && a.name) u.usedAt[String(a.name).toLowerCase()] = this.turnSeq;      // trait word `used` ("if it used Hasten this turn")
  if (a.ext && a.ext.pool) return;       // dice are taken from the pool when the healing is rolled
  if (a.ext && a.ext.poolFrom) { u.uses.set(a.ext.poolFrom, Math.max(0, (u.uses.get(a.ext.poolFrom) || 0) - (a.ext.poolCost || 1))); return; }
  if (a._spell || (a.ext && a.ext.innateSpell)) { u.reuse = null; u.slotPaid = 0; }      // reuse: this use casts nothing (no Counterspell); slotPaid: the slot it took, to give back if countered
  if (a.ext && a.ext.mark && this.markLoose(u, a)) { u.reuse = a.id; u.castAt = 0; return; }       // the move is free (no slot, no use, concentration stays)
  if (this.sustaining(u, a)) { u.reuse = a.id; u.castAt = 0; u.castLevel = u.concLevel || (a._spell ? a._spell.level : 0); u.slotCast = 0; return; }
  if (a._spell) {
    u.castLevel = a._spell.level; u.slotCast = 0;           // slotCast: the slot spent on it, 0 for none (Disciple of Life, Phase 15)
    if (a.actionSlot === 0 && this.current === u) u.spellSeq = this.turnSeq;      // a spell cast as an action this turn (Battle Magic)
    if (this.freeMeta(u, a)) { u._apoTurn = this.turnSeq; this.ev('effect', `${u.name}: Arcane Apotheosis, the Metamagic costs nothing`, { uid: u.uid }); }
    else if (a.ext && a.ext.resource) u.uses.set('res:' + a.ext.resource, Math.max(0, (u.uses.get('res:' + a.ext.resource) || 0) - (a.ext.resourceCost || 1)));   // Quickened Spell's Sorcery Points
    // the free cast, unless a slot level was asked for: it is not the turn's slot
    if (a._spell.level && !u.castAt && this.freeCast(u, a)) u.uses.set('res:' + a.ext.freeCast, u.uses.get('res:' + a.ext.freeCast) - 1);
    else if (a._spell.level) {
      // AI v2 may pick a higher slot on purpose (u.castAt, set just before this); otherwise the lowest free one
      const want = u.castAt; u.castAt = 0;
      const l = want && want >= a._spell.level && u.slots[want - 1] > 0 ? want : this.slotFor(u, a._spell.level);
      if (l > 0) {
        // Boon of Spell Recall (docs/ai-v2.md "Phase 15"): a slot of level 1-4 is kept when a d4 rolls its level
        if (u.spellRecall && l <= 4 && this.R.d(4) === l) this.ev('effect', `${u.name}: Spell Recall, the level ${l} slot is kept`, { uid: u.uid });
        else { u.slots[l - 1]--; u.slotPaid = l; }
        u.castLevel = l; u.slotCast = l;
      }
      if (this.current === u) u.slotTurn = u.turnNo;
    }
    if (a._spell.level) this.seeSlot(u, u.castLevel || a._spell.level, u.slotCast);
    if (a._spell.conc) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = u.castLevel; u.concUntil = this.round + ((a.ext && a.ext.hold) || 100) - 1; }
    return;
  }
  if (a.ext && a.ext.noRepeat) { u.lastRound.set(a.id, this.round); return; }      // not again next round; no recharge roll
  if (a.ext && a.ext.resource) u.uses.set('res:' + a.ext.resource, Math.max(0, (u.uses.get('res:' + a.ext.resource) || 0) - (a.ext.resourceCost || 1)));
  // a concentration spell cast from a magic item (Wand of Web): concentration as for a spellbook spell
  if (a.ext && a.ext.itemSpell && a.ext.itemSpell.conc) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = a.ext.itemSpell.level || 1; u.concUntil = this.round + (a.ext.hold || 100) - 1; }
  // a feature that needs concentration ("(3/Day, Concentration, up to 1 minute)": docs/custom-mechanics.md D3)
  else if (a.ext && a.ext.conc) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = +a.ext.innateLevel || 0; u.concUntil = this.round + (a.ext.hold || (a.ext.innateSpell ? 100 : 10)) - 1; }
  const k = freqKind(a.freq);
  if (k === 'recharge' || (a.ext && a.ext.shareRc)) u.recharge.set(rcKey(a), false);
  if (k === 'recharge') return;
  if (k === '1/fight') u.fightUses.set(a.id, true);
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
  if (ex.omen && u.omen !== ex.omen) return false;                                         // Cosmic Omen: Weal or Woe, rolled for the day (omenRoll)
  if (ex.starry && u.buffs.some(b => b.starry)) return false;                           // one Starry Form at a time (another needs Twinkling Constellations: starSwap)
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
/* "the target can't make opportunity attacks against Violana until the start of its next turn" (ext.onHit.noOAvs; docs/ai-v2.md "Violana Minuzzi"):
   e.noOAvs = { [uid]: true } for the creatures it can't make one against, cleared at the start of e's turn (turn) and of each fight (resetFightState) */
Sim.prototype.oaBarred = function (e, u) { return !!(e.noOAvs && e.noOAvs[u.uid]); };
/* o can see t: a line of sight and, under the light rules, sight of it ("a creature she can see") */
Sim.prototype.seesCr = function (o, t) { return !!(o && t && t.onBoard !== false && this.losU(o, t) && this.sees(o, t)); };
Sim.prototype.moveAlong = function (u, path) {
  if (!path.length) return;
  const trail = [{ x: u.x, y: u.y }];
  this.moveAlongSteps(u, path, trail);
  if (u.dead || !u.onBoard) return;
  const share = this.sharing(u), o = this.occupant(u.x, u.y, u.n, u, share);
  if (o) for (let i = trail.length - 1; i >= 0; i--) {
    if (this.occupant(trail[i].x, trail[i].y, u.n, u, share)) continue;
    const from = { x: u.x, y: u.y };
    u.x = trail[i].x; u.y = trail[i].y; this.boardChanged();
    if (u.sqN || u.n > 1) this.squeezeSet(u);
    this.ev('move', `${u.name} can't stop on ${o.name}'s square and steps back`, { uid: u.uid, path: [{ x: u.x, y: u.y }], from });
    break;
  }
  if (this.anyAttach) this.attachFollow(u);          // what holds on to it comes along (attachOn)
  if (this.moveN && !u.dead && u.onBoard) this.moveEnded(u);      // it ended a move: Pull Back (moveEnds), held attacks (traits.js)
};
Sim.prototype.moveAlongSteps = function (u, path, trail) {
  let seg = [], from = { x: u.x, y: u.y };
  const flush = () => {
    if (seg.length) this.ev('move', `${u.name} moves ${seg.length * 5} ft`, { uid: u.uid, path: seg.slice(), from: Object.assign({}, from) });
    seg = []; from = { x: u.x, y: u.y };
  };
  for (const step of path) {
    let after = new Set(this.adjacentEnemies(u, step.x, step.y)), near = null;
    if (step.jump) {        // a jump (docs/ai-v2.md "Burning and jumps"): leaving a reach in the air provokes too, on each square it passes over
      const left = [];
      let px = u.x, py = u.y;
      for (const v of (step.over || []).concat([step])) {
        const nx = new Set(this.adjacentEnemies(u, v.x, v.y));
        for (const e of this.adjacentEnemies(u, px, py)) if (!nx.has(e) && left.indexOf(e) < 0) left.push(e);
        px = v.x; py = v.y;
      }
      near = left; after = new Set();
    }
    // Disengage holds off everyone but a Sentinel (docs/ai-v2.md "Phase 9"); a Flyby flight provokes nothing ("Strike, then step back")
    for (const e of ((u.flyby && u.fly) || u.agile ? [] : u.disengaged ?(this.sentinels ? (near || this.adjacentEnemies(u, u.x, u.y)).filter(o => o.sentinel) : []) : (near || this.adjacentEnemies(u, u.x, u.y)))) {
      if (after.has(e) || !this.oaReady(e) || this.incap(e) || e.noOA || this.charmedBy(e, u) || e.attachedTo === u.uid) continue;      // attached: it comes along (attachFollow)
      if (e.noOAvs && this.oaBarred(e, u)) continue;          // Pistol Whip: it can't make opportunity attacks against u (onHit.noOAvs)
      if (u.mhHit && u.mhHit.seq === this.turnSeq && u.mhHit.set.has(e.uid)) continue;     // Trained Fighter: hit it with a melee attack this turn
      const atk = this.oaAttack(e, this.dist(e, u));
      if (!atk) continue;
      flush();
      this.oaSpend(e);
      this.ev('oa', `${e.name} takes an opportunity attack at ${u.name}`, { uid: e.uid, target: u.uid });
      const oaR = this.attackOnce(e, atk, u, { oa: true });
      if (u.dead || u.hp <= 0) return;
      if ((e.sentinel || e.oaStop) && oaR && oaR.hit) {                    // Sentinel's Halt, Relentless Avenger: its speed is 0 for the rest of the turn
        flush();
        const why = e.sentinel ? 'Sentinel' : 'Relentless Avenger';
        this.addBuff(u, e, { id: 'stop:' + e.uid, name: why, ext: { speedMult: 0 } }, { duration: 'until the end of its turn' }, { endTurn: this.current === u ? (u.turnNo || 0) : (u.turnNo || 0) + 1 });
        this.ev('effect', `${u.name} is stopped in place (${why})`, { uid: u.uid });
        return;
      }
      if (u.grappledBy || this.incap(u) || this.has(u, ['Restrained'])) { flush(); this.ev('effect', `${u.name} is stopped in place`, { uid: u.uid }); return; }
    }
    const rise = this.T.anyH && !u.fly ? this.hAt(step.x, step.y) - this.hAt(u.x, u.y) : 0;
    if ((rise >= 2 || rise <= -2) && !u.climb && !step.jump) {
      // scaling a ledge of 10 ft or more: Athletics check
      const r = this.d20(false, false, false, u, 'check'), tot = r + (u.athletics || 0) - this.drainMod(u, 'str'), dc = this.climbDC;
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
    const watch = this.trigN ? this.trigBefore(u) : null;     // reactions waiting for a step (ext.trig enter, move)
    const px = u.x, py = u.y;
    if (step.jump) flush();
    u.x = step.x; u.y = step.y; trail.push({ x: step.x, y: step.y }); seg.push({ x: step.x, y: step.y }); u.movedThisTurn = true; this.boardChanged();
    if ((u.sqN || u.n > 1) && this.squeezeSet(u) && this.record) { flush(); this.ev('effect', `${u.name} squeezes through a tight space (Disadvantage on its attacks and Dex saves; attacks against it have Advantage)`, { uid: u.uid }); }
    if (step.jump) {
      const ft = Math.max(Math.abs(step.x - px), Math.abs(step.y - py), Math.abs(rise)) * 5;
      this.ev('move', `${u.name} jumps ${ft} ft (${u.jump ? u.jump.name : 'a jump'})`, { uid: u.uid, path: [{ x: step.x, y: step.y }], from: Object.assign({}, from), jump: true });
      seg = []; from = { x: u.x, y: u.y };
    }
    if (this.anyMount && (u.mountedOn || u.rider)) this.mountSync(u);                     // rider and mount move as one (Phase 11)
    if (this.anyGrapple && this.dragging(u)) { flush(); this.dragAlong(u, px, py); }      // what it grapples comes along (Phase 11)
    if (this.arcN) this.arcCheck();
    if (this.T.anyHz && this.hazardOn(u.x, u.y, u.n || 1, u.alt || 0)) {      // a painted hazard (docs/ai-v2.md "Map features")
      flush(); this.hazardHit(u);
      if (u.dead || u.hp <= 0) return;
      if (this._hzStop) { this._hzStop = false; return; }       // caught in a web, slipped on ice, fell in a pit: the walk ends here (Phase 14)
    }
    if (this.T.shut) this.openDoor(u);                          // walking through a shut door opens it (Phase 14)
    if (u.enterHit) {                                           // Fire Form: the first time on a turn it enters a creature's space, that creature burns
      const eh = u.enterHit;
      if (u._enteredSeq !== this.turnSeq) { u._enteredSeq = this.turnSeq; u._entered = {}; }
      for (const o of this.units.slice()) if (o !== u && o.onBoard && this.alive(o) && !u._entered[o.uid] && this.gapTo(u.x, u.y, u.n, o) === 0) {
        u._entered[o.uid] = 1; flush();
        const d = this.damage(u, o, rollDice(eh.dice, this.R, false), { type: eh.type });
        this.ev('digest', `${o.name} takes ${d}${eh.type ? ' ' + eh.type : ''} damage as ${u.name} moves into its space`, { uid: u.uid, target: o.uid, dmg: d });
      }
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
    if (watch && watch.length) {
      flush(); this.trigStep(u, watch);
      if (u.dead || u.hp <= 0) return;
    }
    // rough ground (not for flyers), or another creature's space (2024: difficult terrain for anyone)
    const si = step.x + step.y * this.W;
    if (step.jump) { u._steps = (u._steps || 0) + (step.cost > 0 ? step.cost : 1); continue; }       // a jump: its own cost, over rough ground and climbs alike
    const rough = (!u.fly && this.T.any ? Math.max(this.roughAt(u, si), this.T.cover[si] ? 1 : 0) : 0) || (this.occupant(step.x, step.y, u.n, u) ? 1 : 0);    // 3: Plant Growth
    u._steps = (u._steps || 0) + 1 + rough + (u.fly || (u.climb && Math.abs(rise) >= 2) ? 0 : (Math.abs(rise) >= 2 ? Math.abs(rise) : Math.max(0, rise)));
  }
  flush();
  this.zoneEnter(u);
  this.spotHidden(u);         // within 5 ft, or seen with a passive Perception at least its Stealth (docs/ai-v2.md "Phase 10")
  for (const t of this.units) if (t.grappledBy === u.uid && this.dist(u, t) > this.gripRange(t)) {
    t.grappledBy = null; t.grappleInfo = null;
    this.ev('effect', `${t.name} is no longer grappled`, { uid: t.uid });
  }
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
/* the type of a damage instance, for the trait words: the caller's, else its action's */
const tTypeOf = info => String(info.type || (info.a && info.a.ext && info.a.ext.damageType) || '').toLowerCase();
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
  let tm0 = info.a || info.type ? damageMultFor(info.a, tgt, info.type) : 1;
  if (this.anySilence && /^thunder$/i.test(String(info.type || (info.a && info.a.ext && info.a.ext.damageType) || '').trim()) && this.silentAt(tgt)) tm0 = 0;     // Silence: immune to Thunder inside
  const igRes = info.ignoreRes || !!(info.a && info.a.ext && info.a.ext.ignoreRes);                 // ext.ignoreRes: Elemental Adept
  const tm = igRes && tm0 > 0 && tm0 < 1 ? 1 : tm0;                 // Call the Shot's insane shot: resistance ignored, immunity not
  if (raw > 0) this.learnType(tgt, info, tm);                                // what the table saw
  if (tm !== 1 && raw > 0) {
    info.typeNote = tm === 0 ? 'immune' : tm < 1 ? 'resisted' : tm > 1 ? 'vulnerable' : '';
    if (tm === 0 && this.record) this.ev('effect', `${tgt.name} is immune to ${info.type || (info.a && (bestTypeFor(info.a, tgt) || info.a.ext.damageType))} damage`, { uid: tgt.uid });
  }
  const dtm = this.multBuff(tgt, 'damageTakenMultiplier');
  let cut = this.sumBuff(tgt, 'damageReduction', false);
  for (const b of liveBuffs(tgt)) if (b.oncePerTurn && b.data.damageReduction !== undefined) {          // Resistance: once a turn
    if (b.usedSeq === this.turnSeq) cut -= avgDice(b.data.damageReduction); else if (raw > 0 && tm > 0) b.usedSeq = this.turnSeq;
  }
  let dmg = Math.max(0, raw * tm * (igRes && dtm < 1 ? 1 : dtm) - cut);
  dmg = Math.floor(dmg);
  if (dmg <= 0) {      // Split: "subjected to" Lightning or Slashing damage splits it even when it is immune to it
    if (tgt.split && raw > 0 && tgt.onBoard && tgt.hp > 0) { const ty = tTypeOf(info); if (ty && tgt.split.types.some(s => ty.indexOf(s) >= 0)) this.splitUp(tgt); }
    return 0;
  }
  if (src && src.team !== tgt.team) this.seeDealt(src, info, dmg);          // what types src is seen to deal (kTypeShare; nothing in play reads it otherwise)
  // a defensive reaction on the target that reduces damage (e.g. "until next attack taken" resistance)
  if (info.attack && tgt.reaction && !this.incap(tgt) && tgt.hp > 0) {
    const r = tgt.actions.find(x => x.actionSlot === 4 && x.type === 'buff' && x.target === 'self' && x.buff && x.buff.ac === undefined &&
      (x.buff.damageTakenMultiplier !== undefined || x.buff.damageReduction !== undefined) && reactFits(x, info) && this.usable(tgt, x) && this.condOk(tgt, x) &&
      !(x.ext && x.ext.react && x.ext.react.sees && !this.seesCr(tgt, src)));      // "When a creature she can see hits her" (Give)
    if (r && this.v2ReactOk(tgt, r, dmg, src, info)) {
      tgt.reaction = false; this.spend(tgt, r);
      const red = Math.floor(Math.max(0, dmg * (typeof r.buff.damageTakenMultiplier === 'number' ? r.buff.damageTakenMultiplier : 1) - avgDice(r.buff.damageReduction || 0)));
      this.ev('react', `${tgt.name} uses ${r.name} (${dmg} → ${red})`, { uid: tgt.uid });
      // "…then moves up to 10 feet without provoking opportunity attacks" (ext.react.shift): once the hit is over (attackOnce, shiftAfter)
      if (r.ext && r.ext.react && r.ext.react.shift) tgt.shiftAfter = { ft: r.ext.react.shift, why: r.name };
      dmg = red;
      if (dmg <= 0) { if (r.ext && r.ext.react && r.ext.react.redirect) this.reactRedirect(tgt, r, src, info); return 0; }
    }
  }
  src.dmgDealt += dmg; tgt.dmgTaken += dmg;
  if (info.roll) src.dmgRoll = (src.dmgRoll || 0) + dmg;            // dealt by an attack roll (kRollShare)
  // Regeneration's clauses (regenTick): damage of a type that stops it, damage of a type it needs to have dealt on its turn
  if (tgt.regenStop && tgt.regenStop.length) { const ty = tTypeOf(info); if (ty && tgt.regenStop.some(s => ty.indexOf(s) >= 0)) tgt.regenOff = true; }
  if (src.regen && this.current === src) src.regenDealt = (src.regenDealt || '') + '|' + tTypeOf(info);
  if (tgt.heads && dmg > 0) this.headsHit(tgt, dmg, info);           // Multiple Heads: damage in one turn kills a head
  if (tgt.sever && dmg > 0 && tTypeOf(info).indexOf('slashing') >= 0) {      // Loathsome Limbs: Slashing damage taken this turn (severCheck)
    if (tgt.slashSeq !== this.turnSeq) { tgt.slashSeq = this.turnSeq; tgt.slashDmg = 0; }
    tgt.slashDmg += dmg;
  }
  if (tgt.traits && tgt.traits.onDamaged) this.traitRun(tgt, 'onDamaged', { src, a: info.a, attack: !!info.roll, dmg, dtype: tTypeOf(info), unseen: !!info.unseen });    // Patience: half of it lost to any damage, on its own turn too; a retaliation (damage to: other)
  this.learnDmg(src, tgt, dmg, info);
  if (info.attack && src.team !== tgt.team) tgt.lastAttacker = src.uid;
  if (src.swallowedBy === tgt.uid) tgt.insideDamage.set(src.uid, (tgt.insideDamage.get(src.uid) || 0) + dmg);
  if (tgt.ward > 0 && dmg > 0) { const a = Math.min(tgt.ward, dmg); tgt.ward -= a; dmg -= a; }      // Arcane Ward takes it first
  if (tgt.temp) { const a = Math.min(tgt.temp, dmg); tgt.temp -= a; dmg -= a; if (tgt.temp <= 0) { tgt.tempTimed = false; this.dropBuffs(tgt, b => b.whileTemp); } }
  if (tgt.shape && tgt.shape.kind === 'polymorph' && !(tgt.temp > 0)) this.shapeBack(tgt, 'no temporary HP left');
  // 2014 Wild Shape (docs/ai-v2.md "Phase 14"): the beast at 0 HP gives the druid back, and what is left of the hit comes off its own HP
  if (tgt.shape && tgt.shape.pool && dmg >= tgt.hp && tgt.hp > 0) {
    const formHp = tgt.hp;
    tgt.visLost = (tgt.visLost || 0) + formHp; tgt.netLost = (tgt.netLost || 0) + formHp;
    this.shapeBack(tgt, 'the beast drops to 0 HP');
    dmg -= formHp;
    if (dmg <= 0) return formHp;
  }
  if (tgt.buffs.some(b => b.endsOnDamage)) {
    const woke = tgt.buffs.filter(b => b.endsOnDamage);
    this.dropBuffs(tgt, b => b.endsOnDamage); this.ev('effect', `${tgt.name} snaps out of it`, { uid: tgt.uid });
    for (const b of woke) this.concIdle(b.src, b.id);
  }
  if (tgt.hp <= 0) {
    if (tgt.isPC && !tgt.dead) {
      if (dmg >= tgt.maxHp) { this.kill(tgt, src, 'massive damage'); return dmg; }
      tgt.stable = false;
      tgt.deathF += info.crit ? 2 : 1;
      this.ev('deathsave', `${tgt.name} takes damage while down (${tgt.deathF} failure${tgt.deathF > 1 ? 's' : ''})`, { uid: tgt.uid });
      if (tgt.deathF >= 3) this.kill(tgt, src, 'death saves');
    }
    // down with Regeneration that holds: damage that stops the trait means it cannot get up (it would die at the start of its turn)
    if (tgt.regenDown && tgt.regenOff && !tgt.dead) { this.regenKnown(tgt); this.kill(tgt, src, 'it cannot regenerate'); }
    return dmg;
  }
  const overflow = dmg - tgt.hp;
  tgt.visLost = (tgt.visLost || 0) + Math.min(dmg, tgt.hp);
  tgt.netLost = (tgt.netLost || 0) + dmg;                 // the hit as the table saw it, not cut to the HP it had left
  tgt.hp = Math.max(0, tgt.hp - dmg);
  // Death Ward (pre-fight): the first drop to 0 HP, or a killing blow, leaves it at 1 HP and the spell ends
  if (tgt.hp <= 0 && tgt.deathWard) { tgt.deathWard = false; tgt.hp = 1; this.ev('react', `${tgt.name}'s Death Ward holds: 1 HP instead of 0`, { uid: tgt.uid }); }
  // Undying Sentinel (Oath of the Ancients 15), Last Stand (Boon of Recovery): dropped to 0 and not killed outright, 1 HP and 3 × Paladin level
  // (half the maximum) more, once a long rest (a pool)
  if (tgt.hp <= 0 && tgt.undying && !(tgt.isPC && overflow >= tgt.maxHp) && (tgt.uses.get('res:' + tgt.undying.res) || 0) > 0) {
    tgt.uses.set('res:' + tgt.undying.res, tgt.uses.get('res:' + tgt.undying.res) - 1);
    tgt.hp = Math.min(tgt.maxHp, 1 + (tgt.undying.half ? Math.floor(tgt.maxHp / 2) : tgt.undying.hp));
    this.ev('react', `${tgt.name}'s ${tgt.undying.res}: up at ${tgt.hp} HP instead of 0`, { uid: tgt.uid });
  }
  // Relentless Rage: dropped to 0 while raging, a Con save (DC 10, +5 each time) leaves it standing
  if (tgt.hp <= 0 && tgt.relentless && !(tgt.isPC && overflow >= tgt.maxHp) && tgt.buffs.some(b => b.name === 'Rage')) {
    const n = tgt.uses.get('__relentless') || 0, dc = 10 + 5 * n, roll = this.R.d(20) + this.saveBonusFor(tgt, 'con');
    tgt.uses.set('__relentless', n + 1);
    if (roll >= dc) { tgt.hp = tgt.relentless.hp; this.ev('react', `${tgt.name}'s Relentless Rage keeps it up (Con ${Math.round(roll)} vs DC ${dc}, ${tgt.hp} HP)`, { uid: tgt.uid }); }
  }
  // a monster's Relentless (once a fight, a small blow that would drop it leaves it at 1 HP) and Undead Fortitude (a Con save, DC 5 + the damage, unless
  // the damage is Radiant or a critical hit); docs/custom-mechanics.md I
  if (tgt.hp <= 0 && tgt.relentlessMon && !tgt.isPC && dmg <= tgt.relentlessMon.max && !tgt.uses.get('__relmon')) {
    tgt.uses.set('__relmon', 1); tgt.hp = 1;
    this.ev('react', `${tgt.name}'s Relentless keeps it up at 1 HP`, { uid: tgt.uid });
  }
  if (tgt.hp <= 0 && tgt.undeadFort && !tgt.isPC && !(tgt.undeadFort.crit && info.crit) && !(tgt.undeadFort.radiant && tTypeOf(info).indexOf('radiant') >= 0)) {
    const dc = 5 + Math.round(dmg), roll = this.R.d(20) + this.saveBonusFor(tgt, 'con');
    if (roll >= dc) { tgt.hp = 1; this.ev('react', `${tgt.name}'s Undead Fortitude: it drops to 1 HP instead of 0 (Con ${Math.round(roll)} vs DC ${dc})`, { uid: tgt.uid }); }
  }
  // custom mechanics after the damage came off (ext.traits, afterDamaged): a phase at a share of its HP; one that heals it at 0 keeps it up
  if (tgt._feedAfter) {        // "whenever it takes acid damage, it gains temporary hit points equal to half the damage taken" (tAbsorb, traits.js)
    const fs = tgt._feedAfter; tgt._feedAfter = null;
    if (tgt.hp > 0 && !tgt.dead) for (const f of fs) if (f.n > 0) { this.heal(tgt, tgt, f.n, f.temp); this.ev('heal', `${tgt.name} feeds on the ${f.ty || 'damage'} (${f.name}): ${f.n}${f.temp ? ' temporary' : ''} HP`, { uid: tgt.uid, target: tgt.uid }); }
  }
  if (tgt.traits && tgt.traits.afterDamaged) this.traitRun(tgt, 'afterDamaged', { src, a: info.a, attack: !!info.roll, dmg, dtype: tTypeOf(info) });
  this.learnHp(tgt);
  if (tgt.hp <= 0) {
    if (tgt.isPC && overflow >= tgt.maxHp) this.kill(tgt, src, 'massive damage');
    else if (tgt.isPC) this.downPC(tgt);
    else if (tgt.regenHold && !tgt.regenOff) this.regenFall(tgt);           // "dies only if it starts its turn with 0 Hit Points and doesn't regenerate"
    else this.kill(tgt, src, '');
    this.trigger(src, -2, tgt);
    if (src && src.killHeal) this.killGain(src, tgt);
    if (!tgt.regenDown && (!tgt.dead || !tgt.isPC)) this.trigger(tgt, -1, src);
    if (this.trigN && src && src.team !== tgt.team) this.trigAllies(tgt, src, 'allyDown');
  } else if (src && src !== tgt && src.team !== tgt.team) {
    // a reaction to damage from a creature (Hellish Rebuke, a retort): any damage a foe deals, by any route; never an ally's (docs/ai-v2.md "Rules backlog", 2)
    this.onDamaged(tgt, src);
  }
  if (tgt.heads && tgt.headsN <= 0 && !tgt.dead) { this.kill(tgt, src, 'its last head dies'); this.trigger(src, -2, tgt); }
  // Split (docs/ai-v2.md "Creatures made mid-fight"): Bloodied by this hit, or damage of a type that splits it
  if (tgt.split && dmg > 0 && tgt.hp > 0 && !tgt.dead && tgt.onBoard) {
    const S = tgt.split, ty = tTypeOf(info), was = tgt.hp + dmg;
    if ((S.bloodied && was > tgt.maxHp / 2 && tgt.hp <= tgt.maxHp / 2) || (ty && S.types.some(s => ty.indexOf(s) >= 0))) this.splitUp(tgt);
  }
  if (this.trigN && dmg > 0 && tgt.hp > 0 && src && src.team !== tgt.team) this.trigAllies(tgt, src, 'allyDamaged');
  // Retaliation (Berserker 10, docs/ai-v2.md "Phase 15"): damaged by a creature within 5 ft, a melee attack back on the reaction
  if (tgt.retal && dmg > 0 && tgt.hp > 0 && !tgt.dead && src && src !== tgt && src.team !== tgt.team && !src.dead && src.onBoard && this.dist(tgt, src) <= 5) this.counterAttack(tgt, src, 'retaliate');
  // concentration check: Con save, DC 10 or half the damage, at most 30 (2024)
  const held = tgt.concentrating ? tgt.actions.find(x => x.id === tgt.concentrating) : null;      // Relentless Hunter: a spell damage cannot break (ext.concSafe)
  if (tgt.concentrating && tgt.hp > 0 && !tgt.dead && dmg > 0 && !(held && held.ext && held.ext.concSafe)) {
    const dc = Math.min(30, Math.max(10, Math.floor(dmg / 2)));
    // the normal save path (Con bonus, Bless/Bane, advantage and disadvantage, Luck, Indomitable); this runs inside other
    // rolls, so the save context they set (_saveDmg…) is put aside and restored. Luck, Indomitable and the other rerolls read the
    // stakes, which saveRoll sets when the held spell is worth keeping (concStake; docs/ai-v2.md "Rules backlog", 1); the boss tier's weighed Legendary Resistance prices
    // the spell it would lose (from: the damager, read only by that weighing; docs/ai-v2.md "Scan findings 7, 9 and 10", step 10).
    const keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf];
    this._saveDmg = 0; this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveHalf = 0;
    const s = this.saveRoll(tgt, dc, null, 'con', { bonus: this.concBonusOf(tgt), conc: true, adv: tgt.warCaster, from: src });
    [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf] = keep;
    if (!s.success) this.endConcentration(tgt, `Con save ${Math.round(s.total)} vs DC ${dc}`);
  }
  // "…each time it takes damage, it repeats the save" (Hideous Laughter: with advantage)
  if (tgt.hp > 0 && !tgt.dead && dmg > 0) for (const b of tgt.buffs.slice()) {
    if (!b.saveOnDamage || typeof b.dc !== 'number' || b.dc >= 99 || tgt.buffs.indexOf(b) < 0) continue;
    if (b.saveOnDamage === 'other' && src && src.uid === b.src) continue;      // "damage from a source other than the harpy" (Luring Song)
    this._saveMagic = !!b.magic;
    const s = this.saveRoll(tgt, b.dc, this.byId[b.src] || null, b.saveAbility, { adv: b.saveOnDamage === 'adv' });
    this._saveMagic = false;
    if (s.success) { tgt.buffs = tgt.buffs.filter(x => x !== b); this._flyMapVer = -1; this._rmCache = null; this.ev('save', `${tgt.name} is hurt out of ${b.name} (${s.total} vs DC ${b.dc}${b.saveOnDamage === 'adv' ? ', advantage' : ''})`, { uid: tgt.uid }); this.concIdle(b.src, b.id); }
  }
  return dmg;
};
Sim.prototype.endConcentration = function (u, why) {
  if (!u.concentrating) return;
  const id = u.concentrating;
  if ((this.zones || []).some(z => z.src === u.uid && z.id === id)) {
    this.zones.filter(z => z.src === u.uid && z.id === id).forEach(z => this.ev('zoneEnd', z.dmg ? `${z.name} fades` : z.wall ? `${z.name || 'the wall'} is gone` : `the ${z.fog ? 'fog' : z.dark ? 'darkness' : z.light ? 'sunlight' : 'difficult ground'} fades`, { uid: u.uid, zid: z.zid }));
    this.zones = this.zones.filter(z => !(z.src === u.uid && z.id === id)); this.applyZones();
  }
  u.concentrating = null;
  if (this.shapeN) for (const o of this.units) if (o.shape && (o.shape.kind === 'polymorph' || o.shape.kind === 'change') && o.shape.src === u.uid && o.shape.id === id) this.shapeBack(o, 'the spell ends');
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
    // heldBy: an effect the spell granted under an id of its own (ext.grantsBuff: Spiritual Weapon)
    const gone = o.buffs.filter(b => b.src === u.uid && (b.id === id || b.heldBy === id));
    if (!gone.length) continue;
    o.buffs = o.buffs.filter(b => gone.indexOf(b) < 0); any = true;
    // Haste ends: Incapacitated with speed 0 until the end of its next turn
    if (gone.some(b => b.haste) && !o.dead) {
      o.buffs.push({ id: 'lethargy', name: 'Lethargy', src: o.uid, data: { condition: 'Incapacitated' }, expiry: 'until the end of its next turn', speedMult: 0, endTurn: (o.turnNo || 0) + 1 });
      if (this.record) this.ev('effect', `${o.name} is overcome by lethargy as Haste ends`, { uid: o.uid });
      if (o.concentrating) this.endConcentration(o, 'incapacitated');
    }
    for (const b of gone) if (b.flyWas) {           // Fly ends: the speed it gave goes, and a creature up in the air falls
      o.fly = b.flyWas.fly; o.speed = b.flyWas.speed; if (o.hover === 'spell') o.hover = false;
      this._flyMapVer = -1; this.fallCheck(o);
    }
    for (const b of gone) if (b.climbWas !== undefined) o.climb = b.climbWas;      // Spider Climb ends
    if (gone.some(b => b.sizeWas) && o.sizeWas && !o.buffs.some(b => b.sizeWas)) this.sizeBack(o);      // Enlarge ends: its own size
  }
  if (any) { this._rmCache = null; this._sightOn = undefined; this._lm = null; }
  const sp = u.actions.find(a => a.id === id);
  if (any && why && !/^casts /.test(why)) this.ev('effect', `${u.name} loses concentration on ${sp ? sp.name : 'a spell'}${why ? ' (' + why + ')' : ''}`, { uid: u.uid });
};
/* concentration with nothing left to hold (every target saved, or the last one shook it off) is let go: ending it is free under the
   rules (docs/ai-v2.md "Concentration with nothing to hold"). Called after a cast and after a save that takes an effect off */
Sim.prototype.concIdle = function (uid, id) {
  const u = this.byId[uid];
  if (!u || u.concentrating !== id) return;
  const sp = u.actions.find(a => a.id === id) || (u.smites || []).find(a => a.id === id), x = (sp && sp.ext) || {};
  if (x.sustain) return;                                                        // re-used on later turns
  if (this.units.some(o => o.buffs.some(b => b.src === uid && (b.id === id || b.heldBy === id)))) return;     // heldBy: what it granted is still up
  if ((this.zones || []).some(z => z.src === uid && z.id === id) || (this.fields || []).some(f => f.src === uid && f.id === id)) return;
  if (u.arc && u.arc.id === id) return;                                         // Witch Bolt's arc forms hit or miss
  if (this.units.some(o => (o.removed && o.removed.by === uid && o.removed.id === id) || (o.shape && o.shape.src === uid && o.shape.id === id) ||
      (o.summon && o.summon.by === uid && o.summon.id === id && !o.dead))) return;
  this.endConcentration(u);
  if (this.record) this.ev('effect', `${u.name}'s ${sp ? sp.name : 'spell'} takes no hold: concentration ends`, { uid });
};
Sim.prototype.downPC = function (u) {
  this.boardChanged();
  if (u.poss) this.possessEnd(u, 'the body drops');
  if (u.shape) this.shapeBack(u, 'knocked out');
  this.endConcentration(u, 'knocked out');
  this.dropBuffs(u, b => b.endsOnIncap);
  if (this.leadN) this.leadEnd(u);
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
  if (u.poss) this.possessEnd(u, 'the body dies');
  if (u.shape) this.shapeBack(u, 'slain');
  this.endConcentration(u, 'slain');
  u.hp = 0; u.dead = true;
  // Dark One's Blessing: temporary hit points when it drops a foe
  if (src && src.killTemp && src.isPC !== u.isPC && src.hp > 0 && src.killTemp > src.temp) { src.temp = src.killTemp; src.tempTimed = false; }
  if (u.isPC) { u.diedRound = this.round; u.diedFight = this.fightSeq; }      // fightSeq: the fight's number in the whole run (fightNo starts again each day)
  u.diedAt = this.round;                                                      // a fresh corpse (Create Specter: corpseFor)
  this.releaseGrappleOf(u);
  if (this.anyAttach) { if (u.attachedTo) this.detach(u, ''); this.attachFollow(u); }      // attachOn: either one down lets go
  this.mountOff(u, 'its mount drops');
  // whoever it swallowed tumbles out
  for (const vid of u.inside.slice()) this.expel(u, this.byId[vid], 'freed');
  if (u.swallowedBy) { const w = this.byId[u.swallowedBy]; if (w) w.inside = w.inside.filter(x => x !== u.uid); }
  if (!u.isPC) u.onBoard = false;
  if (this.anyFollow) this.zoneFollow(u);                 // an aura of its body goes with it (Aberrant Ground)
  this.ev('death',u.isPC ? `${u.name} dies${why ? ' (' + why + ')' : ''}` : u.summon && !u.summon.real ? `${u.name} drops to 0 HP and disappears` : `${u.name} is slain`, { uid: u.uid });
  if (u.summon && u.summon.conc) this.summonGone(u);
  // what lives only while its maker does (Animate Trees: "until … the treant dies")
  if (this.summonN) for (const o of this.units) if (o.summon && o.summon.withOwner && o.summon.by === u.uid && !o.dead) this.dismiss(o, u.name + ' is slain');
};
/* "When it reduces a creature to 0 hit points, it regains 15 hit points" (ext.killHeal: { n, temp }): u dropped a creature of the other side */
Sim.prototype.killGain = function (u, o) {
  if (u.team === o.team || u.hp <= 0 || u.dead) return;
  const was = u.hp, n = Math.round(rollDice(u.killHeal.n, this.R, false));
  this.heal(u, u, n, u.killHeal.temp);
  if (u.killHeal.temp || u.hp > was) this.ev('heal', `${u.name} drops ${o.name}: +${u.killHeal.temp ? n + ' temp' : u.hp - was} HP`, { uid: u.uid, target: u.uid });
};
/* a living creature at 0 HP and not yet dead: what Consume Life can be used on (ext.consume) */
Sim.prototype.consumable = function (t) {
  return !t.dead && t.hp <= 0 && t.onBoard && !['undead', 'construct'].includes(String(t.isPC ? 'humanoid' : (t.tpl.type || '')).toLowerCase());
};
/* Regeneration (docs/ai-v2.md "Boss kit self-care"): a passive self heal at the start of its turn, or at the end with ext.regen.at 'end';
   ext.regen.stopBy: damage of those types since the last check turns it off once; ext.regen.ifDealt: only if it dealt that type this turn */
Sim.prototype.regenTick = function (u, when) {
  let checked = false;
  // down at 0 HP (ext.regen.hold): it starts its turn there, so it regenerates and gets up, or it dies
  if (u.regenDown && when === 'start' && !u.dead) {
    const a = u.regen.find(x => !(x.ext && x.ext.regen && x.ext.regen.at === 'end') && this.usable(u, x));
    if (!a || u.regenOff) { if (u.regenOff) this.regenKnown(u); u.regenOff = false; this.kill(u, null, 'it does not regenerate'); return; }
    u.regenDown = false; this.spend(u, a);
    this.heal(u, u, rollDice(a.amount, this.R, false));
    this.ev('heal', `${u.name} regenerates: back up at ${u.hp} HP (${a.name})`, { uid: u.uid, target: u.uid });
    return;
  }
  for (const a of u.regen) {
    const R = (a.ext && a.ext.regen) || {};
    if ((R.at === 'end' ? 'end' : 'start') !== when) continue;
    if (u.dead || u.hp <= 0 || !u.onBoard) break;
    if (R.stopBy) { checked = true; if (u.regenOff) { this.regenKnown(u); if (this.record) this.ev('effect', `${u.name}'s ${a.name} doesn't work this turn`, { uid: u.uid }); continue; } }
    if (R.ifDealt && (u.regenDealt || '').indexOf(String(R.ifDealt).toLowerCase()) < 0) continue;
    if (u.hp >= u.maxHp || !this.usable(u, a) || !this.condOk(u, a)) continue;
    this.spend(u, a);
    const was = u.hp;
    this.heal(u, u, rollDice(a.amount, this.R, false));
    if (this.record) this.ev('heal', `${u.name} regains ${u.hp - was} HP (${a.name})`, { uid: u.uid, target: u.uid });
  }
  if (checked) u.regenOff = false;
};
/* Regeneration that holds at 0 HP (ext.regen.hold; docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): it falls Prone at 0 HP, not dead; alive() is false,
   so it does not keep its side in the fight; regenTick gets it up or kills it at the start of its turn */
Sim.prototype.regenFall = function (u) {
  this.boardChanged();
  u.hp = 0; u.regenDown = true; u.alt = 0;
  u.regenFallSeen = true; if (this.learning(otherTeam(u.team))) this.kind(otherTeam(u.team), u).regenHold = true;     // kRegenHold
  this.endConcentration(u, 'knocked out');
  this.dropBuffs(u, b => b.endsOnIncap);
  this.releaseGrappleOf(u);
  this.mountOff(u, 'its mount drops');
  for (const vid of u.inside.slice()) this.expel(u, this.byId[vid], 'freed');
  if (!this.has(u, ['Prone'])) this.fallProne(u);
  this.ev('down', `${u.name} drops to 0 HP and falls; it may regenerate at the start of its turn`, { uid: u.uid });
};
/* the other side has now seen what stops its Regeneration (kRegenStop): blind and learn read it from here */
Sim.prototype.regenKnown = function (u) {
  u.regenSeen = true;
  if (this.learning(otherTeam(u.team))) this.kind(otherTeam(u.team), u).regenStop = true;
};
/* Loathsome Limbs (ext.sever): after any creature's turn, a holder that is Bloodied and took sever.slash Slashing damage during that turn loses a limb (n a day):
   a creature of its own (sever.creature) by it, acting right after it; a level of Exhaustion for each missing limb until it regains hit points (heal) */
Sim.prototype.severCheck = function () {
  for (const u of this.units) {
    if (!u.sever || u.dead || !u.onBoard || u.slashSeq !== this.turnSeq || (u.slashDmg || 0) < u.sever.slash || u.hp > u.maxHp / 2) continue;
    const used = u.uses.get('__sever') || 0;
    if (used >= u.sever.n) continue;
    u.uses.set('__sever', used + 1); u.slashDmg = 0;
    u.limbsOff = (u.limbsOff || 0) + 1;
    u.exh = Math.min(6, (u.exh || 0) + 1);
    this.ev('effect', `${u.name} loses a limb (${u.limbsOff} missing, Exhaustion ${u.exh})`, { uid: u.uid });
    if (u.exh >= 6) { this.kill(u, null, 'exhaustion'); continue; }
    const c = u.sever.creature;
    if (!c) continue;
    const def = { creature: c, name: u.sever.into, count: 1 };
    const o = makeUnit(summonTemplate(def, 0, 0, u, 'sever'), u.team, used, u.sever.n, false);
    this.summonSeq = (this.summonSeq || 0) + 1;
    o.uid += '#' + this.summonSeq; o.key += '#' + this.summonSeq;
    o.owner = u.uid;
    o.summon = { by: u.uid, id: 'sever', conc: false, until: 1e9, command: 'free', idle: 'dodge', turn: 'after', name: u.sever.into };
    const at = this.summonSpot(o, u, 5);
    if (!at) { this.ev('effect', `${u.name}'s severed limb has no room to land`, { uid: u.uid }); continue; }
    o.x = at.x; o.y = at.y;
    this.addUnit(o, u);
    this.ev('summon', `${u.name}'s severed limb becomes a ${o.name}`, { uid: u.uid, target: o.uid, made: [o.uid] });
  }
};
/* Split (ext.split = { sizes, minHp, types, bloodied, reaction }; docs/ai-v2.md "Creatures made mid-fight"): while one of those sizes with minHp+ HP,
   it splits into two of itself one size smaller, its HP shared between them (round down). u stays as one half; the other joins the order right
   after it (on its initiative), a creature of its own (summon.real: slain, not gone; it stays when u dies) */
Sim.prototype.splitUp = function (u) {
  const S = u.split, i = SIZES.indexOf(u.size || 'Medium');
  if (S.sizes.indexOf(u.size) < 0 || u.hp < S.minHp || i <= 0 || u.removed || u.swallowedBy) return;
  if (S.reaction) { if (!u.reaction || this.incap(u)) return; u.reaction = false; }
  const half = Math.floor(u.hp / 2), size = SIZES[i - 1], n = footOf(size);
  const o = makeUnit(u.tpl, u.team, 0, 1, false);
  this.summonSeq = (this.summonSeq || 0) + 1;
  o.uid += '#' + this.summonSeq; o.key += '#' + this.summonSeq;
  o.owner = u.uid;
  o.summon = { by: u.uid, id: 'split', conc: false, until: 1e9, command: 'free', idle: 'dodge', turn: 'after', name: u.name, real: true };
  o.reaction = false;                       // the reaction was this split's
  for (const x of [u, o]) { x.hp = x.maxHp = half; x.size = size; }
  if (o.n !== n) o.n = n;
  if (u.n !== n) { u.n = n; this.shapeDirty(u); }
  const at = this.summonSpot(o, u, 10);
  const what = `${u.name} splits in two (${half} HP each, ${size})`;
  if (!at) { this.ev('effect', what + '; there is no room for the other half', { uid: u.uid }); return; }
  o.x = at.x; o.y = at.y; o.alt = u.alt || 0;
  this.addUnit(o, u);
  this.ev('summon', what, { uid: u.uid, target: o.uid, made: [o.uid] });
};
/* Multiple Heads (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): the damage it takes in one turn (this.turnSeq) kills a head once it reaches
   heads.dmg, once a turn; damage of a heads.stopBy type stops the regrowth at the end of its next turn. With no head left it dies (damage) */
Sim.prototype.headsHit = function (u, dmg, info) {
  const H = u.heads, ty = tTypeOf(info);
  if (ty && H.stopBy.some(s => ty.indexOf(s) >= 0)) u.headFire = true;
  if (u.headSeq !== this.turnSeq) { u.headSeq = this.turnSeq; u.headDmg = 0; u.headCut = false; }
  u.headDmg += dmg;
  if (!H.dmg || u.headCut || u.headDmg < H.dmg || u.headsN <= 0) return;
  u.headCut = true; u.headsN--; u.headsLost = (u.headsLost || 0) + 1;
  if (u.oaHeads > Math.max(0, u.headsN - 1)) u.oaHeads = Math.max(0, u.headsN - 1);
  this.ev('effect', `${u.name} loses a head (${u.headDmg} damage this turn): ${u.headsN} left`, { uid: u.uid });
};
/* the end of its own turn: each head lost since its last turn grows back as heads.grow, and it regains heads.heal HP, unless a stopBy type hurt it since */
Sim.prototype.headsGrow = function (u) {
  const H = u.heads, lost = u.headsLost || 0, fire = !!u.headFire;
  u.headsLost = 0; u.headFire = false;
  if (!lost || !H.grow || u.headsN <= 0) return;
  if (fire) { this.ev('effect', `${u.name} grows no new heads (it took ${H.stopBy.join(' or ')} damage)`, { uid: u.uid }); return; }
  const add = lost * H.grow, was = u.hp;
  u.headsN += add;
  if (H.heal) this.heal(u, u, H.healPer === 'head' ? H.heal * add : H.heal);
  this.ev('heal', `${u.name} grows ${add} new head${add > 1 ? 's' : ''} (${u.headsN} now)${u.hp > was ? ' and regains ' + (u.hp - was) + ' HP' : ''}`, { uid: u.uid, target: u.uid });
};
/* an opportunity attack: its reaction, or (Reactive Heads) one of the extra reactions its heads give for them */
Sim.prototype.oaReady = function (e) { return !!e.reaction || e.oaHeads > 0; };
Sim.prototype.oaSpend = function (e) { if (e.oaHeads > 0) e.oaHeads--; else e.reaction = false; };
/* what keeps t from regaining hit points now, by name, or '' (docs/ai-v2.md "Fanmade statblocks, round 2"): a curse, a buff with noHeal, a foe's aura
   (this.noHealN: those with ext.noHealAura, found per fight) */
Sim.prototype.healBlocked = function (t) {
  if (t.noHeal) return 'its nature';
  if (t.curse && t.curse.noHeal) return 'its curse';
  if (t.buffs.length) { const b = t.buffs.find(x => x.noHeal); if (b) return b.name; }
  if (this.noHealN && t.onBoard) for (const h of this.noHealN) {
    const A = h.noHealAura;
    if (h !== t && !h.dead && h.hp > 0 && h.onBoard && !this.incap(h) && !(A.spare && h.team === t.team) && !(A.not && A.not.indexOf(t.isPC ? 'humanoid' : String(t.tpl.type || '').toLowerCase()) >= 0) && this.dist(h, t) <= A.within) return A.name;
  }
  return '';
};
Sim.prototype.heal = function (src, tgt, amt, temp, timed) {
  if (tgt.dead || tgt.noHeal) return;             // a swarm regains no hit points and gains no temporary ones
  if (tgt.curse && tgt.curse.noHeal && !temp) { this.ev('heal', `${tgt.name} is cursed and regains no hit points`, { uid: tgt.uid }); return; }     // Rotting Fist
  if (!temp && (this.noHealN || tgt.buffs.length)) { const by = this.healBlocked(tgt); if (by) { this.ev('heal', `${tgt.name} regains no hit points (${by})`, { uid: tgt.uid }); return; } }
  amt = Math.max(0, Math.round(amt));
  if (temp) {
    // scaled temp HP for spells cast with bigger slots (Armor of Agathys 5 per level) is already in amt
    // `timed`: the source ends with its own duration (Armor of Agathys), so a short rest ends it; any other lasts until used or a long rest (2024)
    if (amt > tgt.temp) { tgt.temp = amt; tgt.tempTimed = !!timed; }
    return;
  }
  const was = tgt.hp;
  tgt.hp = Math.min(tgt.maxHp, tgt.hp + amt);
  if (was <= 0) this.boardChanged();
  // Loathsome Limbs: it grows its missing limbs back the next time it regains hit points (their Exhaustion goes)
  if (tgt.limbsOff > 0 && tgt.hp > was) { tgt.exh = Math.max(0, (tgt.exh || 0) - tgt.limbsOff); this.ev('effect', `${tgt.name} grows back ${tgt.limbsOff} limb${tgt.limbsOff > 1 ? 's' : ''} (Exhaustion ${tgt.exh})`, { uid: tgt.uid }); tgt.limbsOff = 0; }
  src.healed += tgt.hp - was;
  tgt.visLost = Math.max(0, (tgt.visLost || 0) - (tgt.hp - was));
  tgt.netLost = Math.max(0, (tgt.netLost || 0) - (tgt.hp - was));
  this.seeBloodied(tgt);
  if (tgt.hp > was && tgt.startFull && this.keen(otherTeam(tgt.team))) this.learnBounds(tgt, this.kind(otherTeam(tgt.team), tgt));
  if (src !== tgt && tgt.hp > was) this.learnHeal(src);
  if (was <= 0 && tgt.hp > 0) { tgt.deathS = 0; tgt.deathF = 0; tgt.stable = false; this.revives[tgt.team] = (this.revives[tgt.team] || 0) + 1; }
};
/* every creature u grapples or that grapples u, on the board and alive (Barbed Hide; docs/ai-v2.md "The last of the SRD", 2) */
Sim.prototype.heldWith = function (u) {
  return this.units.filter(o => o !== u && !o.dead && o.onBoard && (o.grappledBy === u.uid || u.grappledBy === o.uid));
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
    const g = a.ext && a.ext.trig;                    // its own trigger (trigStrike): only a damage one is answered here
    if (g && (g.on !== 'damage' || (g.within && this.dist(tgt, src) > g.within))) continue;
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

Object.assign(ENG, { reactFits, magicSource, tTypeOf });
})(typeof window !== 'undefined' ? window : globalThis);
