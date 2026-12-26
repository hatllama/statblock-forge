/* TACTICAL ENGINE: a turn and a fight (file list and how the parts share names: js/engine/base.js).
   A creature's turn (turn: carries out what either AI decided), flying height, legendary & lair actions, morale,
   running an encounter, placing units. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { rollDice, avgDice, ADV_TARGET, ADV_SELF, freqKind, rcKey, Sim, MAX_ALT,isReckless, homeElsewhere, commandAction, AI_BASE, sizeIdx, otherTeam, HAZARDS, liveBuffs } = ENG;

/* ----- a creature's turn ----- */
Sim.prototype.turn = function (u) {
  // start of turn
  this._mn = u.n || 1;   // distXY measures from the acting creature's footprint
  u.turnNo = (u.turnNo || 0) + 1;
  u.fightTurns = (u.fightTurns || 0) + 1;
  this.turnSeq = (this.turnSeq || 0) + 1;
  this._flyMapVer = -1;   // effects run out at turn boundaries
  u._settled = false;
  if (u.alt > 0) this.fallCheck(u);
  u.tookTurn = true; u.movedThisTurn = false; u._steps = 0; u._walked = 0; u._sx = u.x; u._sy = u.y;     // where the turn started (charge)
  if (u.sqN) this.squeezeSet(u);                              // carried out of a gap by something other than its own walk: whole again (docs/ai-v2.md "Squeezing")
  if (u.buffs.length) this.dropBuffs(u, b => b.startTurn !== undefined && b.startTurn <= u.turnNo);     // "until the start of its next turn" (docs/custom-mechanics.md D7)
  if (u.heroicW) u.uses.set('__hero', 1);                     // Heroic Warrior (Champion 10): Heroic Inspiration at the start of each of its turns
  if (u.prowess) u.prowessUsed = false;                        // Boon of Combat Prowess: back at the start of its turn
  if (u.traits && u.traits.turnStart) this.traitRun(u, 'turnStart', {});
  if (u.regen) { this.regenTick(u, 'start'); u.regenDealt = ''; }      // Regeneration (core.js)
  // ongoing damage (Tasha's Caustic Brew, burning…) at the start of the creature's turn
  for (const b of liveBuffs(u).slice()) if (b.dot && !u.dead) {
    const src = this.byId[b.src] || u, at = this.mark();
    const d = this.damage(src, u, Math.max(0, Math.floor(rollDice(b.dot, this.R, false))), { a: b.dtype ? { _spell: b.dmagic, ext: { damageType: b.dtype } } : null });
    this.ev('digest', `${u.name} takes ${d} damage from ${b.name}`, { uid: u.uid, target: u.uid, dmg: d });
    this.hoist(at);
  }
  // held by a grab that hurts (ext.grapple.dot; docs/ai-v2.md "Fanmade statblocks, round 2")
  if (u.grappledBy && u.grappleInfo && u.grappleInfo.dot && !u.dead) {
    const g = u.grappleInfo, src = this.byId[u.grappledBy] || u, at = this.mark();
    const d = this.damage(src, u, Math.max(0, Math.floor(rollDice(g.dot.dice, this.R, false))), { a: g.dot.type ? { ext: { damageType: g.dot.type } } : null });
    this.ev('digest', `${u.name} takes ${d} damage from ${g.name}`, { uid: u.uid, target: u.uid, dmg: d });
    this.hoist(at);
  }
  this.zoneTick(u);
  if (this.T.anyHz) { this.hazardHit(u, true); this._hzStop = false; }      // starting its turn in fire, acid or lava (docs/ai-v2.md "Map features"); not ice or a trap (Phase 14)
  if (this.tNear && this.tNear.nearTurnStart && !u.dead && u.onBoard) this.tNearRun('nearTurnStart', u, {});    // auras that hurt whoever starts a turn in them
  if (u.dead) return;
  if (this.incap(u)) this.dropBuffs(u, b => b.endsOnIncap);
  for (const x of this.units) this.dropBuffs(x, b => b.src === u.uid && b.expiry === '1 round');
  u.reaction = true; u.readied = null; u.legendaryLeft = u.legendaryMax; u.legUsed = null;
  if (u.noOAvs) u.noOAvs = null;                 // Pistol Whip's hold on its opportunity attacks ends as its turn starts
  if (u.held || u.heldFx) this.heldLost(u);                // held attacks not made by the start of its next turn are lost (Held Shot)
  if (u.starSwap && u.buffs.length && u.v2P) this.starSwap(u);           // Twinkling Constellations: the constellation may change as its turn starts (shape.js)
  if (u.attachedTo && this.anyAttach) { const t = this.byId[u.attachedTo]; if (!t || t.dead || t.hp <= 0 || !t.onBoard || this.dist(u, t) > 5) this.detach(u, t && t.hp > 0 ? 'out of reach' : 'its target is down'); }
  if (u.heads && u.heads.oa) u.oaHeads = Math.max(0, u.headsN - 1);        // Reactive Heads: an opportunity-attack reaction for each head beyond one
  // Phase 12: Heroism's temporary HP at the start of its turn; a slowed creature has no reactions
  for (const b of u.buffs) { if (b.heroism && u.temp < b.heroism) { u.temp = b.heroism; u.tempTimed = true; } if (b.slowed || b.confuse) u.reaction = false; }
  // Reactive (Marilith): its Reaction comes back at the start of every creature's turn, not only its own
  if (this.anyReactive) for (const x of this.units) if (x.reactive && x !== u && !x.dead && !x.buffs.some(b => b.slowed || b.confuse)) x.reaction = true;
  // a foe's reaction to u starting its turn near it (Unnerving Gaze; reactions.js trigStrike)
  if (this.trigN && u.onBoard && !u.dead) { this.trigFoes(u, 'turnStart'); if (u.dead) return; }
  const rcRolled = {};      // one roll for the options that share a recharge (ext.shareRc)
  for (const a of u.actions) {
    const sh = a.ext && a.ext.shareRc, key = rcKey(a);
    if ((freqKind(a.freq) !== 'recharge' && !sh) || u.recharge.get(key) !== false || (sh && rcRolled[key])) continue;
    rcRolled[key] = true;
    const faces = Math.max(1, Math.round(6 / Math.max(1, (sh ? sh.rounds : a.freq.cooldownRounds) || 2)));
    const r = this.R.d(6);
    if (r > 6 - faces) { u.recharge.set(key, true); this.ev('recharge', `${u.name}'s ${sh ? sh.of : a.name} recharges (rolled ${r})`, { uid: u.uid }); }
  }
  if (u.berserk) this.berserkTick(u);
  // digest whoever is inside
  for (const vid of u.inside.slice()) {
    const v = this.byId[vid];
    if (v && !v.dead && v.swallowInfo && !v.swallowInfo.when) this.digestOne(u, v);
  }
  if (u.dead) return;
  // death saves
  if (u.isPC && u.hp <= 0) {
    if (u.stable) return;
    let r = this.R.d(20);
    if (u.defyDeath) { r = Math.max(r, this.R.d(20)); if (r >= 18) r = 20; }      // Survivor (Champion 18): Advantage, and 18-20 counts as a 20
    if (r === 20 && (u.buffs.length || u.curse || this.noHealN) && this.healBlocked(u)) u.deathS++;          // cursed (Rotting Fist): it can't regain the hit point; a success
    else if (r === 20) { this.boardChanged(); u.hp = 1; u.deathS = 0; u.deathF = 0; this.revives[u.team] = (this.revives[u.team] || 0) + 1; this.ev('deathsave', `${u.name} rolls a natural 20 on a death save and gets up!`, { uid: u.uid }); }
    else if (r === 1) u.deathF += 2;
    else if (r >= 10) u.deathS++;
    else u.deathF++;
    if (u.hp <= 0) {
      this.ev('deathsave', `${u.name} death save: ${r} (${u.deathS}✓ ${u.deathF}✗)`, { uid: u.uid });
      if (u.deathF >= 3) this.kill(u, u, 'failed death saves');
      else if (u.deathS >= 3) { u.stable = true; this.ev('deathsave', `${u.name} is stable`, { uid: u.uid }); }
      return;
    }
  }
  const slip = u.freeMove && this.freeMoveTick(u);                  // Freedom of Movement: 5 ft of its move out of a grapple
  this.standUp(u);                  // prone: stands, for half its speed (2024)
  if (slip) { u.stoodFt = (u.stoodTurn === this.turnSeq ? u.stoodFt : 0) + 5; u.stoodTurn = this.turnSeq; }
  // passives (Other 1 / Other 2): self buffs keep themselves up
  for (const a of u.actions) {
    if ((a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'buff' && this.usable(u, a) && this.condOk(u, a)) {
      if (isReckless(a)) continue;     // v2 weighs Reckless Attack each turn (v2Reckless)
      const already = u.buffs.some(b => b.id === a.id);
      if (a.ext && a.ext.vow) { this.vowUp(u, a, already); continue; }
      if (!already) { this.spend(u, a); this.doAction(u, a, { targets: this.plan(u, a, 0) ? this.plan(u, a, 0).targets : [u] }); }
    }
  }
  if (this.surpriseRules === '2014' && this.round === 1 && this.surprised[u.team]) { this.ev('skip', `${u.name} is surprised`, { uid: u.uid }); return; }
  if (this.anyLure && !u.swallowedBy) { this.lureStep(u); if (u.dead || u.hp <= 0) { this.endTurn(u); return; } }      // Luring Song: walked toward the harpy (it is Incapacitated)
  if (this.incap(u)) { this.ev('skip', `${u.name} can't act`, { uid: u.uid }); this.endTurn(u); return; }
  // a controlled mount moves and acts on its rider's turn (mountAct; Phase 11)
  if (u.rider && this.anyMount) { const r = this.byId[u.rider]; if (r && r.mountedOn === u.uid && r.mountCtl === 'controlled') { this.ev('skip', `${u.name} moves on ${r.name}'s turn`, { uid: u.uid }); this.endTurn(u); return; } }

  if (u.swallowedBy) { this.insideTurn(u); this.endTurn(u); return; }
  if (u.idle === 'none') { this.ev('skip', `${u.name} waits for a command`, { uid: u.uid }); this.endTurn(u); return; }   // an uncommanded cannon (companionTurn)
  const cf = u.buffs.length ? u.buffs.find(b => b.confuse) : null;          // Confused: its d10 says what it does; no bonus actions either way
  if (cf && this.confusedTurn(u, cf)) { this.endTurn(u); return; }

  let actionUsed = false;
  const lost = u.buffs.find(b => b.loseAction);
  if (lost) {
    actionUsed = true;
    u.buffs = u.buffs.filter(b => b !== lost);
    this.ev('skip', `${u.name} spends its action on ${lost.name}`, { uid: u.uid });
  }
  // grappled: maybe spend the action breaking free
  // ('always' forces it; 'smart' leaves it to v2's Escape option, Phase 11; 'never' never)
  if (u.grappledBy) {
    if (this.escapePolicy === 'always') {
      const r = this.d20(!!u.escapeAdv, false, false, u, 'check') + u.escapeBonus - this.drainEsc(u);
      actionUsed = true;
      const dc = u.grappleInfo.escapeDC;
      if (r >= dc) { u.grappledBy = null; u.grappleInfo = null; this.ev('escape', `${u.name} breaks free (${r} vs DC ${dc})`, { uid: u.uid }); }
      else this.ev('escape', `${u.name} fails to break free (${r} vs DC ${u.grappleInfo.escapeDC})`, { uid: u.uid });
    }
  }
  // what will the action be?
  let choice = null, moved = false, bonusSpent = !!cf, hideAfter = null, v2tp = null, backDis = false;
  const out = () => u.dead || u.hp <= 0 || this.incap(u);          // dropped or disabled partway through: the rest of the turn is lost
  // self-buffs that change how the turn goes (Bladesong's speed and AC, Rage…) are invoked before moving
  if (!actionUsed && !cf) {
    const pre = this.v2Bonus(u, 'pre');
    if (pre && pre.a.type === 'buff' && pre.a.target === 'self' && !(pre.a._spell && pre.a._spell.level) && !(pre.a.buff && pre.a.buff.condition === 'Invisible')) {
      this.spend(u, pre.a); this.doAction(u, pre.a, pre.p); bonusSpent = true;
    }
  }
  let speed = (this.has(u, ['Restrained']) || u.grappledBy) ? 0 : this.speedOf(u);
  if (u.mountedOn && this.anyMount && !actionUsed) speed = this.mountAct(u, speed, bonusSpent);     // its controlled mount's action first (Phase 11)
  if (!actionUsed) {
    const tp = this.v2Turn(u, speed, bonusSpent);
    v2tp = tp; this.v2Say(u, tp); if (tp && tp.hold) this.v2NotePacing(u, null);
    if (tp && tp.bonusMove) {        // Leap, a bonus Dash; Hasten's Disengage at once and its recharge ("The last of the SRD", 4)
      bonusSpent = true;
      const ba = this.bonusMoveAction(u);
      if (ba) this.spend(u, ba);
      if (ba && ba.ext.bonusMoveTemp > 0) this.heal(u, u, ba.ext.bonusMoveTemp, true);      // Adrenaline Rush: temporary HP with the Dash
      if (u.bonusMoveDis) u.disengaged = true;
      this.ev('dash', `${u.name} uses ${u.bonusMoveName} (bonus action) to move farther${u.bonusMoveDis ? ' and disengage' : ''}`, { uid: u.uid });
    }
    // a bonus action an action waits on (trait word `used`; v2Turn), taken first
    if (tp && tp.preBonus && !bonusSpent && this.usable(u, tp.preBonus)) { bonusSpent = true; this.spend(u, tp.preBonus); this.doAction(u, tp.preBonus, { targets: [u] }); }
    if (tp && tp.leap) { bonusSpent = true; this.ev('dash', `${u.name} uses ${u.jump.name} (bonus action) to jump`, { uid: u.uid }); }      // the jump is a step of its path (moveAlongSteps)
    if (tp && tp.letGo) for (const t of tp.letGo) if (t.grappledBy === u.uid) { t.grappledBy = null; t.grappleInfo = null; this.ev('effect', `${u.name} lets go of ${t.name}`, { uid: t.uid }); }   // to move at full speed (Phase 11)
    if (tp) {
      if (tp.mode === 'act' || tp.mode === 'bonusDis' || (tp.mode === 'jump' && tp.off)) {
        choice = { a: tp.off.pl.a, p: { targets: [tp.off.t], path: tp.path, why: '' } };
        choice.p.castL = tp.off.pl.castL;
      }
      if (tp.mode === 'jump') {
        this.spend(u, tp.jumpA); bonusSpent = true;
        if (tp.note && this.record) this.ev('intent', tp.note, { uid: u.uid });
        tp.note = '';
        this.hopTo(u, tp.x, tp.y, tp.jumpA);
      }
      if (tp.mode === 'tp') {           // an action-slot teleport (docs/ai-v2.md "Boss kit self-care")
        actionUsed = true; this.spend(u, tp.tpA);
        if (tp.note && this.record) this.ev('intent', tp.note, { uid: u.uid });
        tp.note = '';
        this.hopTo(u, tp.x, tp.y, tp.tpA);
      }
      if (tp.note && this.record) this.ev('intent', tp.note, { uid: u.uid });
      if (tp.mode === 'bonusDis' || tp.mode === 'actionDis') {
        u.disengaged = true;
        if (tp.mode === 'bonusDis') { bonusSpent = true; this.payDisengage(u); } else actionUsed = true;
        this.ev('disengage', `${u.name} takes the Disengage action${tp.mode === 'bonusDis' ? ' (bonus action)' : ''}`, { uid: u.uid });
      }
      if (tp.mode === 'dash') {
        actionUsed = true;
        if (u.dashFree && this.dashFreeOk(u)) { u.disengaged = true; this.ev('dash', `${u.name} uses ${u.dashFree.name}: it dashes without provoking`, { uid: u.uid }); }
        else this.ev('dash', `${u.name} dashes`, { uid: u.uid });
      }
      if (tp.dig) {          // under the board (docs/ai-v2.md "Burrowing"): it comes up to act, else it stays down and its turn is over
        this.digTo(u, tp.x, tp.y, tp.steps, tp.mode !== 'act');
        if (tp.mode !== 'act') { this.endTurn(u); return; }
      } else this.moveAlong(u, tp.path);
      moved = true;
      if (tp.mode === 'ready' && !out()) {
        actionUsed = true; u.readied = { a: tp.readyA, round: this.round };
        this.ev('buff', `${u.name} readies ${tp.readyA.name} against the first foe to come into reach`, { uid: u.uid });
      }
      if (tp.mode === 'hold' && !out()) {          // Held Shot with nobody in range: the whole routine held (docs/ai-v2.md "Violana Minuzzi")
        actionUsed = true; this.spend(u, tp.holdA); this.heldSet(u, tp.holdA, tp.holdN);
      }
      if ((tp.mode === 'dodge' || tp.mode === 'hide') && !out()) {
        actionUsed = true;
        this.addBuff(u, u, { id: 'dodge', name: 'Dodge' }, { duration: '1 round', condition: 'Is attacked with Disadvantage' });
        this.ev('buff', `${u.name} takes the Dodge action`, { uid: u.uid });
      }
      if (tp.mode === 'hide' && !bonusSpent && !out() && this.slipAndHide(u, 0)) bonusSpent = true;
      if (tp.mode === 'act' && tp.hideAfter !== undefined) hideAfter = tp.hideAfter;
      if (tp.mode === 'act' && tp.back && tp.back.how === 'dis') backDis = true;      // the bonus action is kept for the Disengage after the action
    }
  }
  if (u.under) { this.endTurn(u); return; }            // still under the ground (nothing to come up for): nothing it does reaches the board
  if (!actionUsed && !choice && !moved) choice = this.choose(u, 0, speed);
  if (!actionUsed && !choice && !moved && u.actions.some(a => a.actionSlot === 0 && this.usable(u, a) && this.holdsResource(u, a))) {
    u._noHold = true; choice = this.choose(u, 0, speed); u._noHold = false;     // better a saved spell than a wasted turn
  }
  if (u.steadyAim && (v2tp && v2tp.aim && !v2tp.back) && hideAfter === null && !bonusSpent && !actionUsed && choice && choice.a.type === 'atk' && !choice.a.useSaves && !u.movedThisTurn &&
      !(choice.p.path && choice.p.path.length) && choice.p.targets && choice.p.targets[0]) {
    const t = choice.p.targets[0];
    const tc = this.conds(t), atc = this.conds(u);
    const already = ADV_TARGET.some(x => tc.has(x)) || ADV_SELF.some(x => atc.has(x)) || !!this.featureAdv(u, t);
    // a hurt rogue next to enemies would rather Hide or slip away with its bonus action
    const wantsOut = u.hp < u.maxHp * 0.5 && this.adjacentEnemies(u, u.x, u.y).length > 0;
    if (!already && !wantsOut) {
      bonusSpent = true;
      this.addBuff(u, u, { id: 'steady-aim', name: 'Steady Aim' }, { duration: 'until next attack made', condition: 'Attacks with Advantage' });
      this.ev('buff', `${u.name} uses Steady Aim (advantage, can't move this turn)`, { uid: u.uid });
    }
  }
  if (choice && !moved) { this.moveAlong(u, choice.p.path); moved = true; }
  u.disengaged = false;
  if (u.dead || u.hp <= 0) return;
  const used = () => { if (u.traits) { if (actionUsed) u._actSeq = this.turnSeq; if (bonusSpent) u._bonSeq = this.turnSeq; } };   // for turnEnd (Patience)
  if (this.incap(u)) { used(); this.endTurn(u); return; }

  // bonus action: first usable one, before or after the action depending on what it is
  u.reserveSlot = !!(choice && !actionUsed && choice.a._spell && choice.a._spell.level);
  if (u.buffs.some(b => b.slowed || b.oneAct) && (actionUsed || choice)) bonusSpent = true;          // Slow: an action or a bonus action
  const bonus = bonusSpent || backDis ? null : this.v2Bonus(u, 'post', choice && !actionUsed ? choice : null);
  u.reserveSlot = false;
  u.smiteSeq = !bonusSpent && !backDis && !bonus && u.smiteA ? this.turnSeq : 0;     // the bonus action is free for a Divine Smite on a hit
  u.freeBonusSeq = !bonusSpent && !backDis && !bonus ? this.turnSeq : 0;              // … or for Great Weapon Master's Hew
  const coinAfter = !!(bonus && bonus.a.ext && bonus.a.ext.coin && bonus.a.ext.coin.after);     // a coin called after the action (Testa o Croce)
  const after = bonus && (bonus.a.type === 'atk' || (bonus.a.buff && bonus.a.buff.condition === 'Invisible') || coinAfter);
  if (bonus && !after) { u.castAt = bonus.p.castL || 0; this.spend(u, bonus.a); u.castAt = 0; this.doAction(u, bonus.a, bonus.p); }
  if (choice && !actionUsed && !out()) {
    // re-plan from where it ended up: it may have been stopped, or the target may have dropped
    let a = choice.a, p = null;
    // a flyer comes level with the creature it planned to touch before it aims again: from the air the ground is out of reach
    if (u.fly && choice.p && choice.p.targets && choice.p.targets[0]) this.settleAltitude(u, choice.a, choice.p);
    { const c2 = out() ? null : this.v2Act(u, choice); if (c2) { a = c2.a; p = c2.p; } }
    if (p && p.targets.length && u.fly) {
      this.settleAltitude(u, a, p);
      // couldn't get level with it this turn: a melee swing can't reach
      const t0 = p.targets[0];
      if (t0 && t0 !== u && a.type === 'atk' && !a.useSaves && this.dist(u, t0) > Math.max(5, a._range || 5)) { this.ev('skip', `${u.name} can't reach ${t0.name} from ${(u.alt || 0) * 5} ft up`, { uid: u.uid }); p = null; }
      if (out()) p = null;                                       // rising or dropping can draw an opportunity attack
    }
    if (p && p.targets.length) {
      this.v2Reckless(u, a, p);
      u.castAt = p.castL || 0;
      this.spend(u, a); u.castAt = 0; this.doAction(u, a, p, { finishDowned: !!(p.targets[0] && p.targets[0].hp <= 0) });
      if ((a.type === 'atk' || a.type === 'debuff') && p.targets[0] && p.targets[0] !== u) u.focus = p.targets[0].uid;
      // the action made a companion that needs a command (the Eldritch Cannon): the bonus action, still free, may command it now
      if (a.ext && a.ext.summon && !bonusSpent && !backDis && !bonus && !out()) {
        const b2 = this.v2Bonus(u, 'post', null);
        if (b2 && b2.a.ext && b2.a.ext.command) { this.spend(u, b2.a); this.doAction(u, b2.a, b2.p); bonusSpent = true; u.smiteSeq = 0; u.freeBonusSeq = 0; }
      }
    }
  }
  if (hideAfter !== null && !bonusSpent && !backDis && !(bonus && !after) && u.smoteSeq !== this.turnSeq && !out()) {
    const left = Math.floor(speed / 5) - (u._steps || 0);
    if (this.slipAndHide(u, hideAfter !== null ? Math.min(hideAfter, left) : left)) bonusSpent = true;
  }
  if (coinAfter && !bonusSpent && !out()) {
    // weighed again now the action is over (what it holds is known): the best bonus option it has left, if it is one it takes where it stands
    const b2 = this.v2Bonus(u, 'post', null);
    if (b2 && (b2.a.target === 'self' || b2.a._range === 0)) { u.castAt = b2.p.castL || 0; this.spend(u, b2.a); u.castAt = 0; this.doAction(u, b2.a, b2.p); bonusSpent = true; }
  }
  if (bonus && after && !coinAfter && !bonusSpent && !out() && !(bonus.a.ext && bonus.a.ext.afterAttack && u.atkSeq !== this.turnSeq)) {     // an off-hand attack needs the Attack action taken
    const p = this.v2Aim(u, bonus.a, bonus.p.targets[0]);
    if (p) { this.v2Reckless(u, bonus.a, p); u.castAt = p.castL || 0; this.spend(u, bonus.a); u.castAt = 0; this.doAction(u, bonus.a, p); }
  }
  if (u.surges && u.surges.length && !u.dead && u.hp > 0 && !this.incap(u)) this.v2Surge(u);
  if (u.buffs.length && !out()) this.extraSwings(u);          // Haste, Swift Quiver
  if (u.rampage && u.rampDrop === this.turnSeq && !out() && !(u.rampage.bonus && (bonusSpent || bonus)) && !(u.rampage.react && !u.reaction) && this.rampageGo(u)) { if (u.rampage.bonus) bonusSpent = true; if (u.rampage.react) u.reaction = false; }
  // the second leg: the rest of its move after the action, to the square the plan picked (docs/ai-v2.md "Strike, then step back")
  if (v2tp && v2tp.mode === 'act' && v2tp.back && choice && !out() && this.stepBack(u, v2tp.back, bonusSpent)) bonusSpent = true;
  // a flyer that didn't need a particular height this turn settles out of reach with what movement it has left
  if (u.fly && !u._settled && !out()) this.settleAltitude(u, null, null);
  used();
  this.endTurn(u);
};
/* Haste (one more weapon attack) and Swift Quiver (two), after its action, from where it stands (docs/ai-v2.md "Phase 12") */
Sim.prototype.extraSwings = function (u) {
  let n = 0;
  for (const b of liveBuffs(u)) { if (b.haste) n += 1; if (b.extraSwings) n += b.extraSwings; }
  if (!n) return;
  const w = this.swingAction(u);
  if (!w) return;
  const range = Math.max(5, w._range || 5);
  for (let i = 0; i < n && !u.dead && u.hp > 0; i++) {
    const opts = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && this.dist(u, e) <= range && this.canSee(u.x, u.y, e, u));
    if (!opts.length) return;
    this.resolveAttackAction(u, Object.assign({}, w, { targets: 1 }), [opts.length > 1 ? this.v2Repick(u, w, opts, 1) : opts[0]], {});
  }
};
/* Strike, then step back (docs/ai-v2.md): the rest of its move after the action. back = { x, y, how, val }: how 'dis' takes the
   bonus-action Disengage first (Cunning Action, Nimble Escape), 'free' needs nothing (Flyby), 'walk' is a plain walk that provokes
   nothing (it is not taken if the way out would). The planned square if it can still get there, else the reachable square the plan's
   end values (val, per square) rate best and better than where it stands. Returns true when it spent the bonus action. */
/* Uncanny Metabolism (Monk 2, once a long rest; docs/ai-v2.md "Phase 16", part 2): on rolling Initiative every Focus Point back and Monk level + the
   Martial Arts die HP. Used when enough points are spent (metaFocus), enough HP is missing (metaHurt), or with anything to gain in the day's last fight */
Sim.prototype.metabolize = function (u) {
  const pool = u.resMax && u.resMax['Focus Points'], m = u.metabolism;
  if (!pool || !((u.uses.get('res:Uncanny Metabolism') || 0) > 0)) return;
  const max = +pool.uses || 0, spent = max - (u.uses.get('res:Focus Points') || 0), missing = u.maxHp - u.hp, W = u.v2P.w;
  const avg = m.level + (+String(m.die).slice(1) + 1) / 2;
  if (!(spent >= max * W.metaFocus || missing >= avg * W.metaHurt || (!this.leftFor(u) && (spent > 0 || missing > 0)))) return;
  u.uses.set('res:Uncanny Metabolism', 0);
  u.uses.set('res:Focus Points', max);
  this.ev('intent', `${u.name} uses Uncanny Metabolism: Focus Points back`, { uid: u.uid });
  this.heal(u, u, m.level + rollDice('1' + m.die, this.R, false));
};
Sim.prototype.stepBack = function (u, back, bonusSpent) {
  if (u.dead || u.hp <= 0 || !u.onBoard || u.mountedOn || u.rider || u.grappledBy || this.has(u, ['Restrained']) || (this.anyGrapple && this.dragging(u))) return false;
  // a burrower dives back under where it stands with what is left of its burrow speed (docs/ai-v2.md "Burrowing")
  if (back.how === 'dig') {
    if (this.digLeft(u) < 1 || u.alt > 0) return false;
    if (this.record) this.ev('intent', `${u.name} goes back under after acting`, { uid: u.uid });
    this.digTo(u, u.x, u.y, 1, true);
    return false;
  }
  // Cunning Strike: Withdraw: after a hit it moves half its speed (on top of what it has moved) without opportunity attacks; a miss leaves a plain walk
  const withdraw = back.how === 'withdraw' && u.withdrew === this.turnSeq;
  const left = withdraw ? Math.floor(this.speedOf(u) / 10) : Math.floor(this.speedOf(u) / 5) - (u._steps || 0);
  if (left <= 0) return false;
  const W = this.W, rm = this.reachMap(u, left * 5), free = i => rm.dist[i] > 0 && !this.occupant(i % W, (i / W) | 0, u.n, u);
  let pick = free(back.x + back.y * W) ? back.x + back.y * W : -1;
  if (pick < 0 && back.val) {
    let top = back.val[u.x + u.y * W];
    for (let i = 0; i < rm.dist.length; i++) if (back.val[i] > top && free(i)) { top = back.val[i]; pick = i; }
  }
  if (pick < 0) return false;
  const path = this.pathTo(rm, pick % W, (pick / W) | 0);
  if (!path.length) return false;
  // who would take an opportunity attack as it goes (none for a Flyby flight)
  const provokes = (x, y) => !((u.flyby && u.fly) || u.agile) && this.adjacentEnemies(u, x, y).some(e => e.reaction && !e.noOA && !this.incap(e) && !(e.noOAvs && this.oaBarred(e, u)));
  let dis = false;
  if (back.how === 'dis') {
    if (provokes(u.x, u.y)) {
      if (bonusSpent || !this.canBonusDisengage(u)) return false;
      dis = true;
    }
  } else if (!withdraw && (back.how === 'walk' || back.how === 'withdraw') && (provokes(u.x, u.y) || path.some(st => provokes(st.x, st.y)))) return false;
  if (this.record) this.ev('intent', withdraw ? `${u.name} withdraws after the hit (Cunning Strike)` : `${u.name} steps back after ${dis ? 'striking' : 'acting'}`, { uid: u.uid });
  if (dis) {
    this.payDisengage(u);
    this.ev('disengage', `${u.name} takes the Disengage action (bonus action)`, { uid: u.uid });
  }
  u.disengaged = dis || withdraw;
  try { this.moveAlong(u, path); } finally { u.disengaged = false; }
  return dis;
};
/* Burrowing (docs/ai-v2.md "Burrowing"): a move of `steps` squares of its burrow speed under the board, from where it stands (or lies under) to
   (x, y). stay: it ends underground: off the board (nothing sees, targets or catches it, and another creature may stand over it), u.under; else it
   comes up there. Under the ground nothing reaches it on the way: no opportunity attack, no hazard, no zone. */
Sim.prototype.digTo = function (u, x, y, steps, stay) {
  if (u.dead || u.hp <= 0) return;
  const from = { x: u.x, y: u.y }, was = u.under, ft = steps * 5;
  if (!was) {
    this.mountOff(u, 'its mount burrows');
    this.releaseGrappleOf(u);
    if (u.grappledBy) { u.grappledBy = null; u.grappleInfo = null; }
  }
  u.x = x; u.y = y; u._steps = (u._steps || 0) + steps;
  if (steps) u.movedThisTurn = true;
  // the other side sees it go under or come up (kBurrow)
  if (!!was !== !!stay) { u.digSeen = true; if (this.learning(otherTeam(u.team))) this.kind(otherTeam(u.team), u).burrow = true; }
  u.under = !!stay; u.onBoard = !stay; this._flyMapVer = -1; this.boardChanged();
  const text = stay ? (was ? `${u.name} burrows ${ft} ft underground` : `${u.name} burrows underground${ft > 5 ? ` and ${ft - 5} ft on` : ''}`)
    : was ? `${u.name} burrows ${ft} ft and comes up out of the ground` : `${u.name} burrows ${ft} ft and comes up`;
  this.ev('move', text, { uid: u.uid, path: [{ x, y }], from });
  if (stay) return;
  if (this.arcN) this.arcCheck();
  if (this.T.anyHz) this.hazardHit(u);
  if (u.dead || u.hp <= 0) return;
  this.zoneEnter(u);
  this.spotHidden(u);
  // a foe that readied an attack for it strikes as it comes up within reach
  for (const e of this.enemiesOf(u)) if (e.readied && e.reaction && e.onBoard && this.alive(e) && this.dist(e, u) <= Math.max(5, e.readied.a._range || 5) && this.canSee(e.x, e.y, u, e)) {
    this.readyStrike(e, u);
    if (u.dead || u.hp <= 0) return;
  }
};
/* the squares of burrowing it has left this turn: its burrow speed less what it has moved (2024: a switch of speed subtracts the distance moved) */
Sim.prototype.digLeft = function (u) { return u.burrow ? Math.floor(this.digSpeed(u) / 5) - (u._steps || 0) : 0; };
/* one digestion of v inside w (ext.swallow: digest, or its typed parts; docs/ai-v2.md "The last of the SRD", 5): each part with its own type (the
   Remorhaz's acid and fire), acid when the statblock names none; `once` (the Giant Frog) lets it out after that, alive */
Sim.prototype.digestOne = function (w, v) {
  const S = v.swallowInfo;
  if (!S || !S.digest) return;
  const at = this.mark(), parts = S.parts && S.parts.length ? S.parts : [{ dice: S.digest, type: 'acid' }];
  let d = 0;
  for (const p of parts) { if (v.dead) break; d += this.damage(w, v, Math.max(0, Math.floor(rollDice(p.dice, this.R, false))), { type: p.type || 'acid' }); }
  this.ev('digest', `${w.name} digests ${v.name}: ${d} damage`, { uid: w.uid, target: v.uid, dmg: d });
  this.hoist(at);
  if (S.once && !v.dead && v.swallowedBy === w.uid) { this.expel(w, v, 'disgorged'); if (!this.has(v, ['Prone'])) this.fallProne(v); }
};
Sim.prototype.insideTurn = function (u) {
  const w = this.byId[u.swallowedBy];
  if (!w) return;
  if (u.swallowInfo && u.swallowInfo.when === 'victim') { this.digestOne(w, u); if (u.dead || u.hp <= 0 || !u.swallowedBy) return; }     // "at the start of each of its turns" (the kraken)
  u.insideDamage = new Map();
  w.insideDamage = new Map();
  const a = u.actions.find(x => x.actionSlot === 0 && x.type === 'atk' && this.usable(u, x));
  if (a) { this.spend(u, a); this.resolveAttackAction(u, a, [w], { inside: true }); }
  const b = u.actions.find(x => x.actionSlot === 1 && x.type === 'atk' && this.usable(u, x));
  if (b && !w.dead) { this.spend(u, b); this.resolveAttackAction(u, b, [w], { inside: true }); }
  if (w.dead || !u.swallowInfo) return;
  const rg = u.swallowInfo.regurgitate;
  const took = w.insideDamage.get(u.uid) || 0;
  if (rg && typeof rg.threshold === 'number' && took >= rg.threshold) {
    const bonus = (rg.saveBonus !== undefined && rg.saveBonus !== '') ? Number(rg.saveBonus) : this.saveBonusFor(w, 'con');
    const r = this.R.d(20) + bonus;
    if (r < (rg.dc || 10)) this.expel(w, u, 'regurgitated');
    else this.ev('save', `${w.name} keeps ${u.name} down (Con ${r} vs DC ${rg.dc})`, { uid: w.uid });
  }
};
Sim.prototype.endTurn = function (u) {
  if (u.vex && (u.turnNo || 0) > u.vex.turn) u.vex = null;
  if (u.traits && u.traits.turnEnd && !u.dead) this.traitRun(u, 'turnEnd', { unused: this.tUnused(u) });   // Patience: one for each part of the turn left unused
  if (u.regen && !u.dead) this.regenTick(u, 'end');
  if (u.heads && !u.dead) this.headsGrow(u);                           // Multiple Heads (core.js)
  // "takes 10 (3d6) Acid damage at the end of each of the toad's turns": digestion at the end of the swallower's turn (ext.swallow.when 'end')
  if (u.inside && u.inside.length && !u.dead) for (const vid of u.inside.slice()) { const v = this.byId[vid]; if (v && !v.dead && v.swallowInfo && v.swallowInfo.when === 'end') this.digestOne(u, v); }
  if (this.arcN) this.arcCheck();      // Witch Bolt's range, cover and duration
  // damage that lands at the end of its next turn (Acid Arrow, Vitriolic Sphere)
  for (const b of u.buffs.slice()) if (b.later && (u.turnNo || 0) >= b.laterTurn && !u.dead) {
    u.buffs = u.buffs.filter(x => x !== b);
    const src = this.byId[b.src] || u, at = this.mark();
    const d = this.damage(src, u, Math.max(0, Math.floor(rollDice(b.later, this.R, false))), { a: { _spell: true, ext: { damageType: b.dtype } } });
    this.ev('digest', `${u.name} takes ${d} damage from ${b.name}`, { uid: u.uid, target: u.uid, dmg: d });
    this.hoist(at);
  }
  // "repeat the save each round" effects on this creature
  for (const b of u.buffs.slice()) {
    if (b.expiry === 'repeat the save each round' && typeof b.dc === 'number' && b.dc < 99) {
      this._saveCond = b.data && b.data.condition; this._saveMagic = !!b.magic;
      const s = this.saveRoll(u, b.dc, null, b.saveAbility);
      this._saveCond = null; this._saveMagic = false;
      if (s.success) { u.buffs = u.buffs.filter(x => x !== b); this._flyMapVer = -1; this._rmCache = null; this.ev('save', `${u.name} shakes off ${b.name}`, { uid: u.uid }); this.concIdle(b.src, b.id); }
      else if (b.thenOn && !this.immuneTo(u, b.thenOn)) {          // Sleep: the second failure (not on a creature immune to it)
        // Paralyzing Breath (ext.thenRepeat): the worse condition repeats its own save; Sleep, Petrifying Gaze: it stays
        b.data = Object.assign({}, b.data, { condition: b.thenOn }); if (b.thenRepeat) b.thenOn = null; else b.expiry = 'entire encounter'; this.ev('effect', `${u.name} is now ${b.data.condition} (${b.name})`, { uid: u.uid });
      } else if (b.failDmg) {          // Phantasmal Killer
        const src = this.byId[b.src] || u, at = this.mark();
        const d = this.damage(src, u, Math.floor(rollDice(b.failDmg.dice, this.R, false)), { a: { _spell: true, ext: { damageType: b.failDmg.type } } });
        this.ev('digest', `${u.name} takes ${d} damage from ${b.name}`, { uid: u.uid, target: u.uid, dmg: d });
        this.hoist(at);
      }
    }
  }
  this.dropBuffs(u, b => b.expiry === 'hide' && (u.turnNo || 0) > b.madeOnTurn);
  this.dropBuffs(u, b => b.endTurn !== undefined && b.endTurn <= (u.turnNo || 0));     // a coin's effect (Double Down, Call It in the Air) with a time limit
  // what it gave until the end of its own next turn (Whirlwind of Sand's Blinded; reactHopDo)
  if (this.anySrcEnd) for (const x of this.units) if (x.buffs.length) this.dropBuffs(x, b => b.srcEnd !== undefined && b.src === u.uid && b.srcEnd <= (u.turnNo || 0));
  if (u.tFlags) this.tFlagsEnd(u);                    // a flag until the end of its next turn (Not in the Book; docs/custom-mechanics.md G)
  // passive auras (Other 1 / Other 2 attacks and debuffs) hit enemies around it
  for (const a of u.actions) {
    if ((a.actionSlot !== 5 && a.actionSlot !== 6) || a.type === 'buff' || a.type === 'heal' || !this.usable(u, a) || !this.condOk(u, a)) continue;
    if (u.dead || u.hp <= 0 || u.swallowedBy) break;
    const r = Math.max(5, a._range || 10);
    const victims = this.orderBySelector(this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && this.dist(u, e) <= r && this.losU(u, e)), a.target).slice(0, a.useSaves || a.type === 'debuff' ? (a.targets || 1) : 1);
    if (this.fire && a.ext && a.ext.ignite) {      // "flammable objects in the Emanation start burning": the fuel squares round its body (docs/ai-v2.md "Burning and jumps")
      const n = r / 5, un = u.n || 1, cells = [];
      for (let y = u.y - n; y <= u.y + un - 1 + n; y++) for (let x = u.x - n; x <= u.x + un - 1 + n; x++) if (x >= 0 && y >= 0 && x < this.W && y < this.H) cells.push([x, y]);
      this.ignite(cells, u);
    }
    if (!victims.length) continue;
    this.spend(u, a);
    if (this.record) {
      const n = r / 5, cells = [], un = u.n || 1;
      for (let y = u.y - n; y <= u.y + un - 1 + n; y++) for (let x = u.x - n; x <= u.x + un - 1 + n; x++) if (x >= 0 && y >= 0 && x < this.W && y < this.H) cells.push([x, y]);   // round the whole body
      this.ev('aoe', `${u.name}'s ${a.name} lashes out (${r}-ft aura)`, { uid: u.uid, shape: 'aura', size: r, ox: u.x, oy: u.y, cells, hits: victims.map(t => t.uid), harm: a.type === 'atk' ? 'dmg' : 'cond' });
    }
    if (a.type === 'atk') this.resolveAttackAction(u, a, victims, { aura: true });
    else this.doAction(u, a, { targets: victims });
  }
  if (this.trigN && !u.dead && u.onBoard) this.trigFoes(u, 'turnEnd');
  if (!u.dead && u.onBoard) this.stepAwayFrom(u);
};
/* a free move outside its turn (Pull Back, Give; docs/ai-v2.md "Violana Minuzzi"): up to ft, without provoking opportunity attacks, to the square the AI
   picks (v2ShiftPick; away: only squares farther from that creature). Not while its speed is 0 ("She can't do this if her speed is 0"), grappled,
   restrained, incapacitated, mounted or under the ground; never from inside another free move. Its own turn's walk is left as it was. true if it moved */
Sim.prototype.freeShift = function (u, ft, opt) {
  opt = opt || {};
  if (this._shifting || u.dead || u.hp <= 0 || !u.onBoard || u.under || u.swallowedBy || u.mountedOn || u.rider || u.grappledBy || this.incap(u) || this.has(u, ['Restrained']) || this.speedOf(u) <= 0 || ft < 5) return false;
  const mn0 = this._mn;
  this._mn = u.n || 1;                // distXY from squares of u's body size (v2ShiftPick)
  const rm = this.reachMapRaw(u, ft);
  const pick = u.v2P ? this.v2ShiftPick(u, rm, opt.away || null) : null;
  const path = pick ? this.pathTo(rm, pick.x, pick.y) : [];
  if (!path.length) { this._mn = mn0; return false; }
  this.ev('effect', `${u.name} moves up to ${ft} ft without provoking (${opt.why || 'a free move'})`, { uid: u.uid });
  const keep = { dis: u.disengaged, moved: u.movedThisTurn, steps: u._steps, walked: u._walked, mn: mn0 };
  u.disengaged = true; this._shifting = true;
  try { this.moveAlong(u, path); }
  finally { this._shifting = false; u.disengaged = keep.dis; u.movedThisTurn = keep.moved; u._steps = keep.steps; u._walked = keep.walked; this._mn = keep.mn; }
  return true;
};
/* "When a creature ends its turn within 5 feet of it, it moves up to 10 feet away without provoking":
   enemies next to u with such a reaction slip to the nearby square that is safest from melee */
Sim.prototype.stepAwayFrom = function (u) {
  for (const w of this.enemiesOf(u)) {
    if (!w.onBoard || !this.alive(w) || !w.reaction || this.incap(w) || w.swallowedBy || w.grappledBy || this.has(w, ['Restrained'])) continue;
    if (this.dist(w, u) > 5) continue;
    const ra = w.actions.find(a => a.actionSlot === 4 && a.ext && a.ext.stepAway && this.usable(w, a) && this.condOk(w, a));
    if (!ra) continue;
    const threats = this.enemiesOf(w).filter(e => e.onBoard && this.alive(e) && !this.incap(e) && this.meleeReach(e) > 0);
    const score = (x, y) => {
      let s = 0, near = Infinity;
      for (const e of threats) { const d = this.distXY(x, y, e); if (d <= this.meleeReach(e)) s -= 100; near = Math.min(near, d); }
      return s + Math.min(near, 60) / 5;
    };
    const rm = this.reachMapRaw(w, ra.ext.stepAway);
    let best = null, bs = score(w.x, w.y);
    for (let c = 0; c < rm.dist.length; c++) {
      if (rm.dist[c] <= 0) continue;
      const x = c % this.W, y = (c / this.W) | 0;
      if (this.occupant(x, y, w.n, w)) continue;
      const sc = score(x, y) - rm.dist[c] * 0.01;
      if (sc > bs + 0.5) { bs = sc; best = { x, y }; }
    }
    if (!best) continue;
    w.reaction = false; this.spend(w, ra);
    this.ev('react', `${w.name} uses ${ra.name} and steps away from ${u.name}`, { uid: w.uid, target: u.uid });
    const keep = { dis: w.disengaged, moved: w.movedThisTurn, steps: w._steps };
    w.disengaged = true;
    this.moveAlong(w, this.pathTo(rm, best.x, best.y));
    w.disengaged = keep.dis; w.movedThisTurn = keep.moved; w._steps = keep.steps;
    if (u.dead) return;
  }
};

/* ----- flying height ----- */
/* Where a flyer wants to be this turn: level with its target to fight in melee, or (shooting, casting, or with
   nothing to do) just out of reach of the melee foes around it. Going up or down costs movement, and rising out
   of someone's reach provokes an opportunity attack like any other move. */
Sim.prototype.settleAltitude = function (u, a, p) {
  if (!u.fly || !this.airborne(u) || u._settled) return;
  const g = this.T.anyH ? this.T.h[u.x + u.y * this.W] : 0;
  const t = p && p.targets && p.targets[0];
  const melee = a && t && t !== u && (a.type === 'atk' || a.type === 'debuff' || a.type === 'heal') && Math.max(5, a._range || 5) <= 10 && !(a.useSaves && (a.ext && a.ext.area));
  let want;
  if (melee) want = this.zOf(t) - g;
  else {
    // out of reach of nearby foes that fight on the ground (or can't follow as high)
    const foes = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && !this.incap(e) && this.meleeReach(e) > 0 && this.gapTo(u.x, u.y, u.n, e) <= 8);
    want = foes.length ? Math.max(...foes.map(e => this.zOf(e) + Math.round(this.meleeReach(e) / 5) + 1)) - g : (u.alt || 0);
    if (a && t && t !== u && Math.max(5, a._range || 5) >= 30) want = Math.max(want, 6);       // a shooter or caster stays up, about 30 ft
    // …but the shot or spell still has to reach and see its target
    if (a && t && t !== u) {
      const R = Math.max(1, Math.round(Math.max(5, a._range || 5) / 5));
      want = Math.min(want, this.zOf(t) - g + R);
      while (want > 0 && !this.losB(u.x, u.y, u.n, t.x, t.y, t.n, false, want, t.alt || 0)) want--;
    }
  }
  want = Math.max(0, Math.min(MAX_ALT, Math.round(want)));
  const cur = u.alt || 0;
  if (want === cur) { u._settled = true; return; }
  const left = Math.floor(this.speedOf(u) / 5) - (u._steps || 0);
  if (left <= 0) return;
  const to = cur + Math.max(-left, Math.min(left, want - cur));
  // opportunity attacks from foes it rises (or drops) out of reach of
  if (!u.disengaged && !u.flyby) {
    const before = new Set(this.adjacentEnemies(u, u.x, u.y, cur)), after = new Set(this.adjacentEnemies(u, u.x, u.y, to));
    for (const e of before) {
      if (after.has(e) || !this.oaReady(e) || this.incap(e) || e.noOA || this.charmedBy(e, u) || (e.noOAvs && this.oaBarred(e, u))) continue;
      const atk = this.oaAttack(e, this.dist(e, u));
      if (!atk) continue;
      this.oaSpend(e);
      this.ev('oa', `${e.name} takes an opportunity attack at ${u.name}`, { uid: e.uid, target: u.uid });
      this.attackOnce(e, atk, u, { oa: true });
      if (u.dead || u.hp <= 0 || !this.airborne(u) || this.incap(u)) return;
    }
  }
  u.alt = to; u._steps = (u._steps || 0) + Math.abs(to - cur); u._settled = true;
  if (u.rider && this.anyMount) this.mountSync(u);        // a flying mount carries its rider up and down (Phase 11)
  this.boardChanged();
  this.ev('effect', to === 0 ? `${u.name} lands` : `${u.name} ${to > cur ? 'flies up' : 'drops'} to ${to * 5} ft`, { uid: u.uid });
};

/* ext.leave = { radius, dice, type } on a teleport: each other creature within radius of the space it leaves takes the damage (one roll,
   no attack roll, no save: the statblock gives none; docs/ai-v2.md "Boss kit self-care") */
Sim.prototype.leaveBurst = function (u, a) {
  const L = a.ext.leave, hit = this.units.filter(t => t !== u && !t.dead && t.onBoard && this.dist(u, t) <= L.radius);
  if (!hit.length) return;
  const amt = Math.max(0, Math.floor(rollDice(L.dice, this.R, false)));
  if (this.record) {
    const n = L.radius / 5, cells = [], un = u.n || 1;
    for (let y = u.y - n; y <= u.y + un - 1 + n; y++) for (let x = u.x - n; x <= u.x + un - 1 + n; x++) if (x >= 0 && y >= 0 && x < this.W && y < this.H) cells.push([x, y]);
    this.ev('aoe', `${u.name}'s ${a.name} bursts where it stood (${L.radius} ft)`, { uid: u.uid, shape: 'aura', size: L.radius, ox: u.x, oy: u.y, cells, hits: hit.map(t => t.uid), harm: 'dmg' });
  }
  for (const t of hit) {
    const at = this.mark(), d = this.damage(u, t, amt, { type: L.type, a: { ext: { damageType: L.type, magicEffect: true } } });
    if (this.record) this.ev('digest', `${t.name} takes ${d} ${L.type} damage (${a.name})`, { uid: u.uid, target: t.uid, dmg: d });
    this.hoist(at);
  }
};
/* a teleport or a jump that provokes nothing (Misty Step, Rabbit Hop: ext.teleport) to (x, y); grapples on either side end */
/* a bonus action that moves it farther (u.bonusMove): the action whose uses it spends (Hasten, Recharge 5–6), and whether it can take it now
   (that action ready; Aquatic Charge: it starts in deep water). docs/ai-v2.md "The last of the SRD", 4 */
Sim.prototype.bonusMoveAction = function (u) {
  return u.bonusMoveAct ? u.actions.find(a => a.name === u.bonusMoveAct && a.ext && a.ext.bonusMoveOf) || null : null;
};
/* Bubble Dash (u.dashFree): its Dash provokes nothing, from deep water when it says underwater */
Sim.prototype.dashFreeOk = function (u) {
  if (!u.dashFree) return false;
  if (u.dashFree.in === 'water') { const hz = this.T.anyHz ? this.hazardOn(u.x, u.y, u.n || 1, 0) : null; if (!hz || hz.id !== HAZARDS.water.id) return false; }
  return true;
};
Sim.prototype.bonusMoveOk = function (u) {
  if (u.bonusMoveAct) { const a = this.bonusMoveAction(u); if (!a || !this.usable(u, a)) return false; }
  if (u.bonusMoveIn === 'water') { const hz = this.T.anyHz ? this.hazardOn(u.x, u.y, u.n || 1, 0) : null; if (!hz || hz.id !== HAZARDS.water.id) return false; }
  return true;
};
Sim.prototype.hopTo = function (u, x, y, a) {
  if (a.ext && a.ext.leave) this.leaveBurst(u, a);      // Deathly Teleport: the space it leaves hurts whoever is near it
  if (u.dead || u.hp <= 0) return;
  this.mountOff(u, 'its mount teleports away');          // a rider teleports out of the saddle; a mount leaves its rider behind (Phase 11)
  if (this.learning(otherTeam(u.team)) && !(a.ext && a.ext.jump)) this.kind(otherTeam(u.team), u).teleport = true;      // a learning side has seen it teleport (kTeleport)
  const from = { x: u.x, y: u.y };
  u.x = x; u.y = y; this.boardChanged();
  if (u.sqN || u.n > 1) this.squeezeSet(u);
  this.ev('move', `${u.name} ${a.ext && a.ext.legWalk ? 'moves' : a.ext && a.ext.jump ? 'jumps' : 'teleports'} ${Math.max(Math.abs(x - from.x), Math.abs(y - from.y)) * 5} ft (${a.name})`, { uid: u.uid, path: [{ x, y }], from });
  for (const t of this.units) if (t.grappledBy === u.uid) { t.grappledBy = null; t.grappleInfo = null; }
  if (u.grappledBy) { u.grappledBy = null; u.grappleInfo = null; }
  if (this.anyAttach) { if (u.attachedTo) this.detach(u, 'it teleports'); this.attachFollow(u); }
  if (this.arcN) this.arcCheck();
  if (this.T.anyHz) this.hazardHit(u);
};
/* ----- legendary & lair ----- */
/* 2024 / SRD 5.2: "immediately after another creature's turn" (an ally's too, never its own), one legendary action per window;
   the uses come back at the start of its own turn (turn) */
Sim.prototype.legendary = function (after) {
  for (const u of this.units) {
    if (u === after || !this.alive(u) || !u.onBoard || u.legendaryLeft <= 0 || this.incap(u)) continue;
    // actions that cost more than the uses left are hidden for this pick
    // and an option "it can't take again until the start of its next turn" once it has been taken (ext.legOnce; u.legUsed, cleared on its turn)
    const hidden = u.actions.filter(a => a.actionSlot === 2 && (((a.ext && a.ext.legendaryCost) || 1) > u.legendaryLeft || (a.ext && a.ext.legOnce && u.legUsed && u.legUsed.indexOf(a.ext.legOnce) >= 0)));
    hidden.forEach(a => { a.actionSlot = -99; });
    const mn = this._mn;
    this._mn = u.n || 1;     // it measures from its own body, not the creature whose turn just ended
    const c = u.v2P && u.v2P.boss.legendary === 'weigh' ? this.bossLegendary(u, after) : this.choose(u, 2, 0);   // the boss tier weighs which and when
    hidden.forEach(a => { a.actionSlot = 2; });
    if (!c) { this._mn = mn; continue; }
    u.legendaryLeft -= (c.a.ext && c.a.ext.legendaryCost) || 1;
    if (c.a.ext && c.a.ext.legOnce) (u.legUsed = u.legUsed || []).push(c.a.ext.legOnce);
    this.spend(u, c.a);
    this.ev('legendary', `${u.name} uses a legendary action: ${c.a.name}`, { uid: u.uid });
    if (c.a.ext && c.a.ext.walk) {          // a legendary walk that provokes ("Rules backlog, group 2", 2): its path, opportunity attacks and all
      if (c.p && c.p.path && c.p.path.length) { this.moveAlong(u, c.p.path); if (u.dead || u.hp <= 0 || this.over()) { this._mn = mn; return; } }
    } else if (c.a.ext && c.a.ext.teleport) { if (c.p && c.p.dest) this.hopTo(u, c.p.dest.x, c.p.dest.y, c.a); }    // a hop between turns (docs/custom-mechanics.md D5)
    else {
      const L = c.a.ext || {};
      if (L.legTeleport && !L.legAfter && c.p) {         // a teleport first (Arcane Prowl): to its square, or to where a walk would have ended
        const to = c.p.dest || (c.p.path && c.p.path.length ? c.p.path[c.p.path.length - 1] : null);
        if (to) this.hopTo(u, to.x, to.y, c.a);
      } else if (L.legMove && !L.legAfter && c.p && c.p.path && c.p.path.length) { this.moveAlong(u, c.p.path); if (u.dead || u.hp <= 0 || this.over()) { this._mn = mn; return; } }       // the walk of a legendary move (ext.legMove)
      this.doAction(u, c.a, c.p);
      // its own move after (Cloaked Flight: "and it can fly up to half its Fly Speed"; docs/ai-v2.md "The last of the SRD", 4)
      if (L.legAfter && c.p && c.p.after && !u.dead && u.hp > 0 && !this.over()) {
        if (L.legTeleport) this.hopTo(u, c.p.after.dest.x, c.p.after.dest.y, c.a);
        else if (c.p.after.path && c.p.after.path.length) this.moveAlong(u, c.p.after.path);
      }
    }
    this._mn = mn;
    if (this.over()) return;
  }
};
Sim.prototype.lair = function () {
  this.expireFields(true);         // "until initiative count 20 on the next round" (a lair action's d20 field)
  // a lair action's one-round effects last until the next lair turn, not until its creature's own turn (which may come right after it)
  for (const o of this.units) if (o.buffs.length && o.buffs.some(b => b.expiry === 'lair')) this.dropBuffs(o, b => b.expiry === 'lair');
  if (!this.lairOn) return;        // the encounter's lair toggle (lairActions: false)
  this._lairNow = true;
  try { this.lairTurns(); } finally { this._lairNow = false; }
};
Sim.prototype.lairTurns = function () {
  for (const u of this.units) {
    if (!this.alive(u) || !u.onBoard) continue;
    let c;
    if (u.v2P && u.v2P.boss.lair === 'weigh') {     // the boss tier: the lair action worth most now, measured from its own body
      if (!u.actions.some(a => a.actionSlot === 3)) continue;
      const mn = this._mn; this._mn = u.n || 1; c = this.bossLair(u); this._mn = mn;
    } else c = this.choose(u, 3, 0);
    if (!c) continue;
    this.spend(u, c.a);
    this.ev('lair', `Lair action (${u.name}): ${c.a.name}`, { uid: u.uid });
    this.doAction(u, c.a, c.p);
  }
};

/* Morale (optional): a monster that's bloodied, sees half its side fall, or loses its leader makes a DC 10 Wisdom
   save at the start of its turn when its side is losing; on a failure it flees, or surrenders if it can't get away.
   Either way it's out of the fight and counts as defeated. Mindless creatures and legendary ones fight on. */
/* ----- morale, ending an encounter, placing units ----- */
const FEARLESS = ['undead', 'construct', 'ooze', 'plant'];
Sim.prototype.moraleBreaks = function (u) {
  if (!this.morale || u.team !== 'foes' || u.isPC || u.legResMax || u.hasLegendary) return false;
  if (FEARLESS.includes(String(u.tpl.type || '').toLowerCase()) || (u.tpl.ext && u.tpl.ext.fearless)) return false;
  const M = u.v2P && u.v2P.morale;      // its profile says which triggers count (a tier's nerve)
  if (M && M.fearless) return false;
  const side = this.units.filter(o => o.team === u.team);
  const fallen = side.filter(o => o.dead || o.hp <= 0 || o.removed).length;     // a banished ally is gone as far as its side can see
  const leader = side.reduce((m, o) => (!m || o.maxHp > m.maxHp ? o : m), null);
  const triggers = [];
  if (u.hp < u.maxHp / 2 && (!M || M.bloodied)) triggers.push('bloodied');
  if (side.length > 1 && fallen * 2 >= side.length && (!M || M.half)) triggers.push('half');
  if (leader && leader !== u && (leader.dead || leader.hp <= 0 || leader.removed) && leader.maxHp > u.maxHp && (!M || M.leader)) triggers.push('leader');
  u.moraleSeen = u.moraleSeen || {};
  const fresh = triggers.filter(k => !u.moraleSeen[k]);
  if (!fresh.length || !this.losing(u)) return false;
  fresh.forEach(k => { u.moraleSeen[k] = true; });
  const r = this.d20(false, false, false, u, 'save') + this.saveBonusFor(u, 'wis');
  return r < (M && M.dc || 10);
};
Sim.prototype.leave = function (u) {
  const caught = !!u.grappledBy || this.has(u, ['Restrained', 'Paralyzed', 'Stunned', 'Unconscious', 'Petrified']) || this.speedOf(u) <= 0 ||
    this.adjacentEnemies(u, u.x, u.y).some(e => this.alive(e) && !this.incap(e) && this.speedOf(e) >= this.speedOf(u));
  this.boardChanged();
  u.alt = 0;
  this.endConcentration(u, caught ? 'surrenders' : 'flees');
  this.mountOff(u, 'its mount bolts');
  u.dead = true; u.fled = caught ? 'surrendered' : 'fled';
  this.releaseGrappleOf(u);
  for (const vid of u.inside.slice()) this.expel(u, this.byId[vid], 'freed');
  u.onBoard = false;
  this.ev('flee', caught ? `${u.name} throws down its weapons and surrenders` : `${u.name} loses its nerve and flees the fight`, { uid: u.uid });
};
/* ----- away from the fight (docs/ai-v2.md "Removed from the fight") ----- */
/* a removed creature's turn: what it made that lasts "until its next turn" ends; in a maze it studies a way out; nothing else */
Sim.prototype.awayTurn = function (u) {
  u.turnNo = (u.turnNo || 0) + 1; u.fightTurns = (u.fightTurns || 0) + 1;
  this.turnSeq = (this.turnSeq || 0) + 1;
  for (const x of this.units) this.dropBuffs(x, b => b.src === u.uid && b.expiry === '1 round');
  const R = u.removed;
  if (R.kind !== 'maze') { this.ev('skip', `${u.name} is away (${R.name})`, { uid: u.uid }); return; }
  const dc = R.dc || 20, tot = this.d20(false, false, false, u, 'check') + this.intCheck(u);
  this.ev('escape', `${u.name} studies the maze for a way out (${tot} vs DC ${dc})${tot >= dc ? ': it finds one' : ''}`, { uid: u.uid });
  if (tot >= dc) this.endAway(u, `${u.name} escapes the maze`);
};
/* the spell holding u ends now: through its caster's concentration when it still holds it */
Sim.prototype.endAway = function (u, why) {
  const R = u.removed, src = R && this.byId[R.by];
  if (src && src.concentrating === R.id) this.endConcentration(src, why); else this.comeBack(u, why);
};
/* start of a round: a removal that has run its whole duration ends (a Banishment's minute: one of the five types stays gone), a maze
   escape found while the other side waited (waitOut) comes through */
Sim.prototype.removalTick = function () {
  if (!this.awayN) return;
  for (const o of this.units) if (o.removed && o.removed.escapeAt && this.round >= o.removed.escapeAt) this.endAway(o, `${o.name} escapes the maze`);
  const due = this.units.filter(o => o.removed && this.round > o.removed.until), spent = [];
  // those that stay away go first, so the spell ending does not bring them back with the rest
  for (const o of due) if (o.removed.kind === 'banishment' && homeElsewhere(o)) { spent.push(o.removed); this.goneForGood(o, `${o.removed.name} lasted the full minute`); }
  for (const o of due) if (o.removed) this.endAway(o, 'the spell runs out');
  for (const R of spent) { const src = this.byId[R.by]; if (src && src.concentrating === R.id) this.endConcentration(src, 'the spell runs out'); }
};
/* one side has nobody on the board who is not dead, and someone of its side is away: the other side waits it out. No turns are played;
   time moves on to the first removal that ends (a Banishment's minute, a maze's first good Study check, up to its ten minutes); the
   waiting side's downed are stabilised. Those rounds count in the fight, not against the round cap. Returns true when it waited. */
Sim.prototype.waitOut = function () {
  const onField = team => this.units.some(o => o.team === team && !o.dead && !o.removed && (o.onBoard || o.swallowedBy));
  let side = null;
  for (const team of ['foes', 'party']) if (!onField(team) && this.units.some(o => o.team === team && o.removed && !o.dead)) side = team;
  if (!side) return false;
  const other = side === 'foes' ? 'party' : 'foes';
  if (!this.units.some(o => o.team === other && this.alive(o) && !o.removed)) return false;      // nobody to wait: the cap decides
  let first = null;
  for (const o of this.units) {
    const R = o.removed;
    if (!R || o.dead) continue;
    let at = R.until + 1, esc = false;
    if (R.kind === 'maze') for (let rd = this.round + 1; rd <= R.until; rd++) if (this.d20(false, false, false, o, 'check') + this.intCheck(o) >= (R.dc || 20)) { at = rd; esc = true; break; }
    if (!first || at < first.at) first = { o, at, esc };
  }
  if (!first) return false;
  for (const o of this.units) if (o.team === other && o.isPC && !o.dead && o.hp <= 0 && !o.stable) { o.stable = true; this.ev('deathsave', `${o.name} is stabilised while the fight waits`, { uid: o.uid }); }
  const k = Math.max(0, first.at - this.round - 1);
  this.ev('wait', `${other === 'party' ? 'The party waits' : 'The foes wait'} for ${first.o.name} (${first.o.removed.name}): ${k + 1} round${k ? 's' : ''} pass with nobody to fight`, { uid: first.o.uid });
  if (first.esc) first.o.removed.escapeAt = first.at;
  this.waitRounds = (this.waitRounds || 0) + k;
  this.round = first.at - 1;       // the round loop's ++ starts round first.at
  return true;
};
/* ----- summons and companions (docs/ai-v2.md "Summons and companions") ----- */
/* a creature joins the fight now: the unit lists, its AI (a summon plays on its owner's profile unless its statblock names one), the
   owner's command for a 'bonus' companion, and its place in the order: right after its owner's (and its owner's other summons), or by its
   own roll (a place already passed this round: it acts next round); the lair action's place moves with it */
Sim.prototype.addUnit = function (o, owner) {
  this.summonN = (this.summonN || 0) + 1;
  this.units.push(o); this.byId[o.uid] = o;
  if (o.hostsOthers) this.anyHost = true;
  o.maxHp0 = o.maxHp;
  this.v2Setup(o);                     // (on its owner's profile: v2Setup)
  if (owner && o.summon.command === 'bonus') owner.actions.push(commandAction(o));
  let j;
  if (o.summon.turn === 'roll' || !owner || this.order.indexOf(owner) < 0) {
    o.init = this.d20(o.initAdv, false, false, o, 'check') + o.initBonus + this.R() * 0.01;
    j = this.order.findIndex(x => x.init < o.init);
    if (j < 0) j = this.order.length;
  } else {
    o.init = owner.init;
    j = this.order.indexOf(owner) + 1;
    while (j < this.order.length && this.order[j].owner === owner.uid) j++;
  }
  this.order.splice(j, 0, o);
  if (j < this.lairIdx || (j === this.lairIdx && Math.floor(o.init) >= 20)) this.lairIdx++;
  if (j <= (this.oi || 0)) this.oi = (this.oi || 0) + 1;
  if (o.traits || o.turnWard || o.lead || o.actions.some(a => a.ext && (a.ext.trig || a.ext.lead))) this.tNearSetup();
  this.boardChanged();
};
/* a companion that needs its owner's bonus action (command 'bonus'): commanded, or with its owner unable to command it, it plays its turn;
   otherwise it only moves and Dodges (idle 'dodge': its actions are put aside for the turn), or does nothing (idle 'none') */
/* lured (ext.lure, the Harpy's Luring Song; docs/ai-v2.md "The last of the SRD", 5): on its turn it walks toward the source by the most direct route,
   to within lure.within ft, provoking as it goes; before a path into a hazard it repeats the save (a success ends the effect) */
Sim.prototype.lureStep = function (u) {
  const b = u.buffs.find(x => x.lure && this.byId[x.src] && this.alive(this.byId[x.src]) && this.byId[x.src].onBoard);
  if (!b) return;
  const s = this.byId[b.src];
  if (this.dist(u, s) <= b.lure.within) return;
  const rm = this.reachMap(u, this.speedOf(u));
  let best = null, bd = this.dist(u, s), bs = 0;
  const mn = this._mn; this._mn = u.n || 1;
  for (let c = 0; c < rm.dist.length; c++) {
    if (rm.dist[c] <= 0) continue;
    const x = c % this.W, y = (c / this.W) | 0;
    if (this.occupant(x, y, u.n, u)) continue;
    const d = this.distXY(x, y, s);
    if (d < bd || (d === bd && best && rm.dist[c] < bs)) { bd = d; bs = rm.dist[c]; best = { x, y }; }
  }
  this._mn = mn;
  if (!best) return;
  const path = this.pathTo(rm, best.x, best.y);
  if (this.T.anyHz && path.some(p => this.hazardOn(p.x, p.y, u.n, u.alt || 0))) {
    const sv = this.saveRoll(u, b.dc, s, b.saveAbility, {});
    if (sv.success) { this.dropBuffs(u, x => x === b); this.ev('save', `${u.name} stops at the edge and shakes off ${b.name} (${sv.total} vs DC ${b.dc})`, { uid: u.uid }); return; }
  }
  this.ev('effect', `${u.name} is drawn toward ${s.name} (${b.name})`, { uid: u.uid });
  this.moveAlong(u, path);
};
/* ----- docs/ai-v2.md "Fanmade statblocks, round 2" -----
   a confused creature's turn (2024 Confusion): a d10. 1 it walks a random way, 2-6 nothing, 7-8 one melee attack on a random creature in reach, 9-10 it
   acts as it likes. b.confuse 'attack': always the attack, with any weapon. true: the turn is over */
Sim.prototype.confusedTurn = function (u, b) {
  const r = b.confuse === 'attack' ? 7 : this.R.d(10);
  if (r >= 9) { this.ev('effect', `${u.name} is confused but keeps its head this turn (${r})`, { uid: u.uid }); return false; }
  if (r === 1) {
    const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][this.R.d(4) - 1], sp = this.has(u, ['Restrained']) || u.grappledBy ? 0 : this.speedOf(u);
    this.ev('effect', `${u.name} is confused and wanders off (${r})`, { uid: u.uid });
    if (sp >= 5) {
      const rm = this.reachMap(u, sp);
      let end = null;
      for (let k = 1; k <= sp / 5; k++) {
        const x = u.x + dx * k, y = u.y + dy * k;
        if (x < 0 || y < 0 || x >= this.W || y >= this.H || !(rm.dist[x + y * this.W] > 0)) break;
        if (!this.occupant(x, y, u.n, u)) end = { x, y };
      }
      if (end) this.moveAlong(u, this.pathTo(rm, end.x, end.y));
    }
    return true;
  }
  if (r <= 6) { this.ev('skip', `${u.name} is confused and does nothing (${r})`, { uid: u.uid }); return true; }
  const acts = u.actions.filter(a => a.type === 'atk' && !a.useSaves && a.actionSlot === 0 && !a._spell && freqKind(a.freq) === 'at will' && !(a.ext && a.ext.swallow) && this.usable(u, a) && (b.confuse === 'attack' || (a._range || 5) <= 15));
  const each = a => avgDice(a.dpr), near = a => this.units.filter(o => o !== u && o.onBoard && !o.dead && o.hp > 0 && this.dist(u, o) <= Math.max(5, a._range || 5) && this.losU(u, o));
  const a = acts.filter(x => near(x).length).sort((p, q) => each(q) - each(p))[0];
  if (!a) { this.ev('skip', `${u.name} is confused and strikes at nothing (${r})`, { uid: u.uid }); return true; }
  const opts = near(a), t = opts[this.R.d(opts.length) - 1];
  this.ev('effect', `${u.name} is confused and lashes out at ${t.name} (${r})`, { uid: u.uid, target: t.uid });
  this.attackOnce(u, Object.assign({}, a, { targets: 1 }), t, {});
  return true;
};
/* Freedom of Movement: out of a grapple or a nonmagical restraint as its turn starts, for 5 feet of its move. true when it paid */
Sim.prototype.freeMoveTick = function (u) {
  if (u.swallowedBy || this.incap(u) || this.rawSpeed(u) < 5) return false;
  const held = !!u.grappledBy, tied = u.buffs.some(b => b.data.condition === 'Restrained' && !b.magic);
  if (!held && !tied) return false;
  if (held) { u.grappledBy = null; u.grappleInfo = null; }
  if (tied) this.dropBuffs(u, b => b.data.condition === 'Restrained' && !b.magic);
  this.showRule(u, 'freeMove');
  this.ev('escape', `${u.name} slips free (5 ft of its movement)`, { uid: u.uid });
  return true;
};
/* Rampage: after it dropped a creature with a melee attack on its turn, a move of up to half its speed and one attack (ext.rampage.attack by name, else its
   best melee attack), at the foe the AI rates best among those the move brings into reach (still: "against a creature within its reach", no move). true when it was used */
Sim.prototype.rampageGo = function (u) {
  const R = u.rampage, melee = u.actions.filter(a => a.type === 'atk' && !a.useSaves && !a._spell && (a._range || 5) <= 15 && (a.actionSlot === 0 || a.actionSlot === 7) && freqKind(a.freq) === 'at will' && !(a.ext && a.ext.swallow));
  const named = R.attack ? melee.filter(a => String(a.name).toLowerCase().indexOf(R.attack.toLowerCase()) >= 0) : [], w = (named.length ? named : melee).sort((p, q) => avgDice(q.dpr) - avgDice(p.dpr))[0];
  if (!w) return false;
  const act = Object.assign({}, w, { name: String(w.name).replace(/ ×\d+.*$/, '') + ' (' + R.name + ')', targets: 1 }), reach = Math.max(5, w._range || 5), W = this.W;
  const sp = R.still || this.has(u, ['Restrained']) || u.grappledBy ? 0 : Math.floor(this.speedOf(u) / 10) * 5, rm = sp >= 5 ? this.reachMap(u, sp) : null;
  const spot = new Map(), mn = this._mn;
  this._mn = u.n || 1;
  for (const e of this.enemiesOf(u)) {
    if (!e.onBoard || !this.alive(e) || this.charmedBy(u, e) || this.isHidden(e)) continue;
    let best = this.dist(u, e) <= reach ? { d: 0 } : null;
    if (!best && rm) for (let i = 0; i < rm.dist.length; i++) {
      const d = rm.dist[i], x = i % W, y = (i / W) | 0;
      if (d > 0 && (!best || d < best.d) && this.distXY(x, y, e) <= reach && !this.occupant(x, y, u.n, u)) best = { d, x, y };
    }
    if (best) spot.set(e, best);
  }
  this._mn = mn;
  const opts = Array.from(spot.keys());
  if (!opts.length) return false;
  const t = opts.length > 1 ? this.v2Repick(u, act, opts, 1) || opts[0] : opts[0], s = spot.get(t);
  this.ev('effect', `${u.name} goes on a rampage (${R.name}${R.bonus ? ', bonus action' : ''})`, { uid: u.uid, target: t.uid });
  if (s.d > 0) { this.moveAlong(u, this.pathTo(rm, s.x, s.y)); if (u.dead || u.hp <= 0 || this.incap(u) || this.dist(u, t) > reach || t.dead) return true; }
  this.attackOnce(u, act, t, {});
  return true;
};
/* Berserk (ext.berserk, the golems; docs/ai-v2.md "The last of the SRD", 5): starting its turn Bloodied it rolls the die and goes berserk on the number;
   while berserk (until it is no longer Bloodied) the creature it fights is the nearest one it can see, friend or foe (berserkFoe, read by v2Ctx) */
Sim.prototype.berserkTick = function (u) {
  const B = u.berserk, bl = u.hp > 0 && u.hp <= u.maxHp / 2;
  if (u.berserkOn && !bl && B.untilHealed) { u.berserkOn = false; this.ev('effect', `${u.name} is no longer berserk`, { uid: u.uid }); }
  if (u.berserkOn || !bl) return;
  const r = this.R.d(B.die);
  if (r >= B.on) { u.berserkOn = true; this.ev('effect', `${u.name} goes berserk (rolled ${r})`, { uid: u.uid }); }
};
/* the creature a berserk u attacks: the nearest one it can see, of either side (null: none, it fights as usual) */
Sim.prototype.berserkFoe = function (u) {
  let best = null, bd = Infinity;
  for (const o of this.units) {
    if (o === u || !o.onBoard || !this.alive(o)) continue;
    if (!this.losU(u, o) || !this.sees(u, o)) continue;
    const d = this.dist(u, o);
    if (d < bd) { bd = d; best = o; }
  }
  return best;
};
Sim.prototype.companionTurn = function (u) {
  if (u.commanded || !this.ownerCommands(u)) { this.turn(u); u.commanded = false; return; }
  const hid = u.actions.filter(a => a.actionSlot === 0 || a.actionSlot === 1);
  hid.forEach(a => { a._slot0 = a.actionSlot; a.actionSlot = -98; });
  u._mr = undefined; u.idle = u.summon.idle;
  try { this.turn(u); } finally { hid.forEach(a => { a.actionSlot = a._slot0; }); u._mr = undefined; u.idle = null; }
};
Sim.prototype.partyStanding = function () { return this.units.some(u => u.team === 'party' && this.alive(u)); };
Sim.prototype.foesStanding = function () { return this.units.some(u => u.team === 'foes' && this.alive(u)); };
Sim.prototype.over = function () { return !this.partyStanding() || !this.foesStanding(); };

Sim.prototype.runEncounter = function (party, foes, enc, layout) {
  this.units = party.concat(foes);
  this.anyReactive = this.units.some(x => x.reactive);     // Reactive (turn): summons added mid-fight never have it
  this.anyBoost = this.units.some(x => x.actions.some(a => a.actionSlot === 4 && a.ext && a.ext.boost));     // Burst of Ingenuity (reactBoost)
  this.byId = {}; this.units.forEach(u => this.byId[u.uid] = u);
  this.units.forEach(u => { u.maxHp0 = u.maxHp; });     // max HP as the fight starts: the replay's unit table; a change in the fight (Aid) goes in the frame state (unitState)
  this._last = {};
  this.surprised = { party: !!enc.playersSurprised, foes: !!enc.monstersSurprised };
  this.revives = { party: 0, foes: 0 };
  this.round = 0;
  this.setTerrain(layout && layout.terrain);
  this.setLight(enc.light);           // the encounter's light: absent = bright (docs/ai-v2.md "Phase 10")
  this.zones = [];
  this.fireSetup();                   // painted fire over fuel (docs/ai-v2.md "Map features")
  this.fields = []; this.rollFx = false;             // d20 fields and roll replacement (docs/custom-mechanics.md D1, D2): none until one goes up
  this.units.forEach(u => { u.lastD20 = undefined; });
  this.mountSetup();                  // riders on their mounts (ext.rides; docs/ai-v2.md "Phase 11")
  this.place(party, foes, layout);
  this.boardChanged();
  this.units.forEach(u => this.v2Setup(u));
  this.tNearSetup();       // who holds an aura, movement or guard trait this fight (null: nobody)
  if (this.units.some(u => u.auraZone)) this.auraZones();       // ground auras of a body (Aberrant Ground; board.js)
  // initiative (2024: surprised creatures roll with disadvantage)
  // the dead (a party member lost in an earlier fight and not revived) take no part: no roll, no place in the order
  // (a revive happens between fights, endFightRevives, so a revived one rolls like anyone else in the next fight)
  // a companion that takes its turn right after its owner's (docs/ai-v2.md "Summons and companions") shares its count; with its owner gone it rolls
  const follows = u => !!(u.summon && u.summon.turn === 'after' && this.byId[u.owner] && !this.byId[u.owner].dead);
  this.summonN = 0;
  for (const u of this.units) {
    if (u.dead) { u.init = undefined; continue; }
    if (u.summon) { u.commanded = false; this.summonN++; if (follows(u)) continue; }
    const sur = this.surprised[u.team] && this.surpriseRules === '2024';
    u.init = this.d20(u.initAdv, sur, false, u, 'check') + u.initBonus + this.R() * 0.01;
  }
  this.order = this.units.filter(u => !u.dead && !(this.summonN && follows(u))).sort((a, b) => b.init - a.init);
  if (this.summonN) for (const u of this.units) if (!u.dead && follows(u)) {
    const ow = this.byId[u.owner]; u.init = ow.init;
    let j = this.order.indexOf(ow) + 1;
    while (j < this.order.length && this.order[j].owner === ow.uid) j++;
    this.order.splice(j, 0, u);
  }
  this.ev('start', 'Initiative: ' + this.order.map(u => `${u.name} ${Math.floor(u.init)}`).join(', '), { order: this.order.map(u => u.uid) });
  this.round = 1;
  if (this.morningNotes && this.morningNotes.length) { this.morningNotes.forEach(n => this.ev('heal', n.text, { uid: n.uid })); this.morningNotes = null; }
  for (const u of this.order) if (u.metabolism && this.alive(u)) this.metabolize(u);
  for (const u of this.order) if (u.traits && u.traits.fightStart) this.traitRun(u, 'fightStart', {});     // the fight begins (surprised; docs/custom-mechanics.md G)
  for (const u of this.order) if (this.alive(u)) this.trigger(u, -3, null);
  this.awayN = 0; this.waitRounds = 0;      // removed creatures (Banishment, Maze) and the rounds waited for them (not counted against the cap)
  this.anySever = this.units.some(u => u.sever);      // Loathsome Limbs in the fight (severCheck after every turn)
  // lair actions: on initiative count 20, losing ties (after everyone at 20 or more; docs/custom-mechanics.md D7); lairIdx: the first to act after it
  this.lairOn = enc.lairActions !== false;
  this.lairIdx = this.order.findIndex(u => Math.floor(u.init) < 20);
  if (this.lairIdx < 0) this.lairIdx = this.order.length;
  while (this.round - this.waitRounds <= this.maxRounds && !this.over()) {
    this.ev('round', `Round ${this.round}`, {});
    this.expireZones();
    if (this.fire) this.fireTick();
    this.expireFields(false);
    this.removalTick();
    if (this.summonN) this.summonTick();
    let lairDone = false;
    // this.oi: the place in the order now playing (a summon that joins before it moves it on: addUnit)
    for (this.oi = 0; this.oi <= this.order.length; this.oi++) {
      if (!lairDone && this.oi === this.lairIdx) { lairDone = true; this.lair(); }
      if (this.oi === this.order.length) break;
      const u = this.order[this.oi];
      if (this.over()) break;
      if (this.awayN && this.waitOut()) break;
      if (u.dead) continue;
      if (u.team === 'foes' && !u.onBoard && !u.removed && !u.under) continue;
      this.ev('turn', `${u.name}'s turn`, { uid: u.uid });
      if (u.removed) { this.current = u; this.awayTurn(u); this.current = null; if (this.over()) break; this.legendary(u); continue; }
      if (u.hp > 0 && !this.incap(u) && this.moraleBreaks(u)) { this.leave(u); if (this.over()) break; continue; }
      this.current = u;
      if (u.summon && u.summon.command === 'bonus') this.companionTurn(u); else this.turn(u);
      if (u.timeStop > 0) this.stoppedTime(u);
      this.current = null;
      if (this.anySever) this.severCheck();             // Loathsome Limbs: "ends any turn Bloodied and took 15+ Slashing damage during that turn" (core.js)
      if (this.over()) break;
      this.legendary(u);
    }
    this.round++;
  }
  this.oi = 0;
  if (this.shapeN) for (const u of this.units) if (u.shape) this.shapeBack(u, 'the fight is over');     // forms end with the fight (Phase 13)
  if (this.shapeSeen) for (const u of this.units) if (u.sizeWas) this.sizeBack(u);                     // Enlarge ends with the fight (docs/ai-v2.md "Rules backlog", 3)
  const won = !this.foesStanding() && this.partyStanding();
  if (this.possN) for (const u of this.units) if (u.poss) this.possessEnd(u, 'the fight is over');     // docs/ai-v2.md "Fanmade statblocks, round 3"
  if (won) for (const u of this.units) if (u.regenDown && !u.dead) this.kill(u, null, 'finished off after the fight');     // a troll down at 0 HP: the party burns it at leisure
  if (won) this.endFightRevives();
  if (this.tpkKills && !this.partyStanding() && this.foesStanding()) for (const u of this.units) if (u.team === 'party' && !u.dead) this.kill(u, null, 'the whole party is down');
  this.ev('end', won ? 'The party wins' : this.partyStanding() ? 'The fight drags on — stopped' : 'The party falls', { won });
  return { won, rounds: Math.min(this.round - 1, this.maxRounds + this.waitRounds) };
};

/* mounts (Phase 11; docs/ai-v2.md): ext.rides = { id, ctl } names the template of its mount on its own side; the i-th rider of a template rides
   the i-th creature of the mount's template. The mount must be larger. A rider's body is its mount's while mounted (u.n = the mount's; footN keeps its own). */
/* Time Stop (docs/ai-v2.md "The last spells"): its caster's turns in a row. Time is stopped for everyone else: no reactions (opportunity attacks,
   Counterspell, readied attacks), no legendary actions between them. doAction ends it early when an action reaches another creature. */
Sim.prototype.stoppedTime = function (u) {
  const held = this.units.filter(o => o !== u && o.reaction);
  for (const o of held) o.reaction = false;
  while (u.timeStop > 0 && !u.dead && u.hp > 0 && !this.incap(u) && !this.over()) {
    u.timeStop--;
    this.ev('turn', `${u.name}'s turn (time is stopped)`, { uid: u.uid });
    this.turn(u);
  }
  u.timeStop = 0;
  for (const o of held) if (!o.dead) o.reaction = true;
};
/* Vow of Enmity (2024 Oath of Vengeance; docs/ai-v2.md "The last spells"): with a foe it can see within 30 ft, one Channel Divinity use for Advantage
   on attacks against it for the fight; when that foe drops, the vow moves free to another within 30 ft */
Sim.prototype.vowUp = function (u, a, already) {
  if ((already && !this.markLoose(u, a)) || this.incap(u) || !this.markPick(u, a)) return;
  this.spend(u, a);                  // free when the vow moves (markLoose)
  this.doAction(u, a, { targets: [u] });
};
Sim.prototype.mountSetup = function () {
  this.anyMount = false;
  this.anyHost = this.units.some(u => u.hostsOthers && !u.dead);      // a swarm on the board: others may end in its space (fits, takenFor)
  const by = {};
  for (const u of this.units) if (!u.dead && u.onBoard) (by[u.team + '|' + u.tplId] = by[u.team + '|' + u.tplId] || []).push(u);
  for (const u of this.units) {
    const r = u.tpl.ext && u.tpl.ext.rides;
    if (!r || !r.id || u.dead || !u.onBoard || u.owner) continue;
    const mine = by[u.team + '|' + u.tplId] || [], m = (by[u.team + '|' + r.id] || [])[mine.indexOf(u)];
    if (!m || m === u || m.rider || m.mountedOn || m.tpl.ext && m.tpl.ext.rides || sizeIdx(m.size, 2) <= sizeIdx(u.size, 2)) continue;
    u.mountedOn = m.uid; m.rider = u.uid; u.mountCtl = r.ctl === 'independent' ? 'independent' : 'controlled';
    u.footN = u.n; u.n = m.n; this.anyMount = true;
    // Confer Fire Resistance (the Nightmare): its rider resists those types while it is on it (dropped by dismount)
    const rr = m.tpl.ext && m.tpl.ext.riderResist;
    if (rr && rr.length) this.addBuff(u, m, { id: 'riderResist:' + m.uid, name: 'Resistance from ' + m.name, ext: {} }, { duration: 'entire encounter' }, { resist: rr.slice() });
  }
};
/* a controlled mount (Phase 11): on its rider's turn, before the rider moves. It Dashes when the rider has nothing in reach otherwise (the
   rider then moves twice the mount's speed), else Dodges (its only other options are Disengage and Dodge). Returns the rider's speed. */
Sim.prototype.mountAct = function (u, speed, bonusSpent) {
  const m = this.byId[u.mountedOn];
  if (!m || u.mountCtl !== 'controlled' || this.incap(m) || m.mountActed === this.round || speed <= 0) return speed;
  m.mountActed = this.round;
  const tp = this.v2Turn(u, speed, bonusSpent);
  if (tp && tp.mode === 'dash') {
    u.mountDash = this.turnSeq;
    this.ev('dash', `${m.name} dashes at ${u.name}'s command`, { uid: m.uid });
    return this.speedOf(u);
  }
  this.addBuff(m, u, { id: 'dodge', name: 'Dodge' }, { duration: '1 round', condition: 'Is attacked with Disadvantage' });
  this.ev('buff', `${m.name} takes the Dodge action at ${u.name}'s command`, { uid: m.uid });
  return speed;
};
Sim.prototype.place = function (party, foes, layout) {
  const W = this.W, H = this.H;
  const pos = (layout && layout.positions) || {};
  const gap = Math.max(1, Math.round(((layout && layout.gapFt) || 30) / 5));
  const taken = new Set();
  const put = (u, x, y) => { u.x = x; u.y = y; const n = u.n || 1; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) taken.add((x + i) + ',' + (y + j)); };
  // a square chosen for it (not one the layout names) is never on a painted hazard or below ground level (docs/ai-v2.md "Map features"):
  // a big body pushed aside by its neighbours would otherwise start down a chasm
  const free1 = (x, y, safe) => x >= 0 && y >= 0 && x < W && y < H && !taken.has(x + ',' + y) && !this.isWall(x, y) && !(safe && ((this.T.anyHz && this.T.hz[x + y * W]) || (this.T.anyH && this.T.h[x + y * W] < 0)));
  const free = (x, y, n, safe) => { for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (!free1(x + i, y + j, safe)) return false; return true; };
  const nearestFree = (x, y, n, safe) => {
    for (let r = 0; r < Math.max(W, H); r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (free(x + dx, y + dy, n || 1, safe)) return [x + dx, y + dy];
    }
    return [x, y];
  };
  const formation = (list, frontX, dir) => {
    const rows = Math.min(list.length, Math.max(3, Math.ceil(list.length / 2)));
    list.forEach((u, i) => {
      if (pos[u.key]) { const [x, y] = nearestFree(pos[u.key].x, pos[u.key].y, u.n); put(u, x, y); return; }
      const col = Math.floor(i / rows), row = i % rows;
      const y = Math.round(H / 2 - rows + row * 2 + (col % 2));
      const [x, yy] = nearestFree(frontX - dir * col * 2, Math.max(0, Math.min(H - 1, y)), u.n, true);
      put(u, x, yy);
    });
  };
  const partyFront = Math.max(2, Math.floor((W - gap) / 2) - 1);
  formation(party.filter(u => u.onBoard && !u.dead && !u.owner && !u.mountedOn), partyFront, 1);
  formation(foes.filter(u => !u.owner && !u.mountedOn), Math.min(W - 3, partyFront + gap), -1);
  // a rider starts in its mount's space (Phase 11)
  if (this.anyMount) for (const u of party.concat(foes)) if (u.mountedOn) { const m = this.byId[u.mountedOn]; u.x = m.x; u.y = m.y; u.alt = m.alt || 0; }
  // companions (docs/ai-v2.md "Summons and companions"): where the layout puts them, else beside their owner
  for (const u of party.concat(foes)) if (u.owner && u.onBoard && !u.dead) {
    const ow = this.byId[u.owner], at = pos[u.key] || (ow ? { x: ow.x, y: ow.y + (ow.n || 1) } : { x: partyFront, y: Math.floor(H / 2) });
    const [x, y] = nearestFree(at.x, at.y, u.n, !pos[u.key]); put(u, x, y);
  }
  party.filter(u => u.dead).forEach(u => { u.onBoard = false; });
};

/* Auto-place (docs/ai-v2.md "Map features"): where each creature should start, for the War Table's button; it never runs in a fight.
   Each side keeps its half of the map with the layout's starting distance between the front lines; each creature (largest first, then the
   front line, then the back line) takes the free square that scores best by AI_BASE.map.place. Returns { key: { x, y } } for every creature
   but companions (they start beside their owners). */
Sim.prototype.autoPlace = function (party, foes, layout) {
  const W = this.W, H = this.H, T = this.T, P = AI_BASE.map.place;
  const gap = Math.max(1, Math.round(((layout && layout.gapFt) || 30) / 5));
  const partyFront = Math.max(2, Math.floor((W - gap) / 2) - 1), foeFront = Math.min(W - 3, partyFront + gap);
  const taken = new Uint8Array(W * H), out = {};
  const amb = this.ambient === undefined ? 2 : this.ambient;
  if (T.lampDirty) this.lampLight();
  const lightAt = i => Math.max(T.lit && T.lit[i] >= 0 ? T.lit[i] : amb, T.lampMap ? T.lampMap[i] : -9);
  const side = (list, front, dir) => {
    const back = u => this.backLine(u) || !this.hasMelee(u);
    const order = list.slice().sort((a, b) => (b.n || 1) - (a.n || 1) || (back(a) ? 1 : 0) - (back(b) ? 1 : 0));
    const placed = [];
    for (const u of order) {
      const n = u.n || 1, ranged = back(u), wantX = (dir > 0 ? front - (n - 1) : front) - dir * (this.backLine(u) ? Math.round(P.backFt / 5) : 0);
      const x0 = dir > 0 ? 0 : foeFront, x1 = dir > 0 ? front - (n - 1) : W - n;
      let best = null;
      for (let y = 0; y <= H - n; y++) for (let x = x0; x <= x1; x++) {
        let ok = true, hz = 0, fuel = 0, dark = 0, high = 0;
        for (let j = 0; j < n && ok; j++) for (let i = 0; i < n; i++) {
          const k = x + i + (y + j) * W;
          if (taken[k] || T.wall[k]) { ok = false; break; }
          if (T.hz && T.hz[k]) hz = 1;
          if (T.fuel && T.fuel[k]) fuel = 1;
          if (lightAt(k) <= 0 && !(u.senses && u.senses.dark)) dark = 1;
          if (T.h[k] > high) high = T.h[k];
        }
        if (!ok) continue;
        let s = -P.depth * Math.abs(x - wantX) - P.spread * Math.abs(y + n / 2 - H / 2) - P.hazard * hz - P.fuel * fuel - P.dark * dark;
        if (ranged) {
          const ax = dir > 0 ? x + n : x - 1;
          let cov = 0;
          if (ax >= 0 && ax < W) for (let j = 0; j < n; j++) { const k = ax + (y + j) * W; if (T.wall[k] || T.cover[k] || T.h[k] > T.h[x + (y + j) * W]) cov = 1; }
          s += P.cover * cov + P.high * Math.min(2, Math.max(0, high));
        }
        for (const o of placed) if (this.gapTo(x, y, n, o) <= 1) s -= P.crowd;
        if (!best || s > best.s) best = { x, y, s };
      }
      if (!best) continue;
      u.x = best.x; u.y = best.y;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) taken[best.x + i + (best.y + j) * W] = 1;
      placed.push(u);
      out[u.key] = { x: best.x, y: best.y };
    }
  };
  side(party.filter(u => u.onBoard && !u.dead && !u.owner), partyFront, 1);
  side(foes.filter(u => !u.owner), foeFront, -1);
  return out;
};

})(typeof window !== 'undefined' ? window : globalThis);
