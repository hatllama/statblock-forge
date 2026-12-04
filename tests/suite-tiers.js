/* Learn mode, reactions, monster intelligence tiers (part tiers). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { scanRules } = require('./lib-rules.js');

if (part('tiers')) {
section('Learn: save priors by ability (Adult Red Dragon log)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const T = Tac.AI_BASE.threat, row = T.table[T.table.length - 1];
  check(['str', 'dex', 'con', 'int', 'wis', 'cha'].every(ab => T.table.every((r, i) => typeof r[ab] === 'number' && (!i || r[ab] >= T.table[i - 1][ab]))), 'the threat table has a save column per ability, rising with CR');
  const boss = { id: 'Boss', name: 'Boss', mode: 'custom', hp: 300, AC: 18, saveBonus: 7, count: 1, speed: 30, actions: [{ id: 'b1', name: 'Rend', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '20', toHit: 12, target: 'enemy with least HP', ext: { range: 5 } }] };
  const probe = {}, proto = Tac.Sim.prototype, turn = proto.turn, share = T.saveShare;
  proto.turn = function (u) {
    if (!probe.done && u.team === 'party') {
      probe.done = true;
      const t = this.units.find(o => o.team === 'foes'), k = this.kind(u.team, t);
      const read = () => { k.thAt = -2; k.saveEst = {}; const o = {}; for (const ab of ['str', 'wis', 'int']) o[ab] = this.kSave(u, t, ab); return o; };
      k.thPrior = 19; probe.strong = read();
      k.thPrior = 0.25; probe.weak = read();
      T.saveShare = 0; k.thPrior = 19; probe.off = read(); T.saveShare = share;
      k.thPrior = undefined; k.thAt = -2; k.saveEst = {};
    }
    return turn.call(this, u);
  };
  Tac.runDay({ players: [build('Wizard'), build('Fighter')], encounters: [{ monsters: [boss] }] }, { seed: 4, know: { party: 'learn' } });
  proto.turn = turn;
  check(probe.strong.str > 2 && probe.strong.wis > 2 && probe.strong.str >= probe.weak.str && probe.strong.wis > probe.weak.wis, `an unseen save reads stronger on a strong creature (Str ${probe.strong.str} / ${probe.weak.str}, Wis ${probe.strong.wis} / ${probe.weak.wis})`);
  check(Math.abs(probe.strong.wis - (2 + share * (row.wis - 2))) <= 1, `it moves saveShare of the way to the column (Wis ${probe.strong.wis}, column ${row.wis})`);
  check(probe.off.str === 2 && probe.off.wis === 2 && probe.off.int === 2, 'saveShare 0 is the old +2 prior');
}

section('AI v2: a touch from the air (Adult Red Dragon log, Niko)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const wyrm = { id: 'Wyrm', name: 'Wyrm', mode: 'custom', hp: 200, AC: 15, saveBonus: 2, count: 1, speed: 30, actions: [{ id: 'w1', name: 'Rend', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '6', toHit: 8, target: 'enemy with least HP', ext: { range: 5 } }] };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  // a Cleric flying 30 ft up, hurt, a downed Fighter on the ground below; Cure Wounds is its only heal
  const scene = (far, seed) => {
    let first = false;
    proto.turn = function (u) {
      if (u.name === 'Cleric' && !first) {
        first = true;
        const f = this.units.find(o => o.name === 'Fighter'), w = this.units.find(o => o.name === 'Wyrm');
        f.hp = 0; f.stable = false; f.x = 8 + far; f.y = 6; w.x = 20; w.y = 14;
        u.x = 8; u.y = 5; u.alt = 6; u.fly = 30; u.hp = 12;
        u.actions = u.actions.filter(a => a.type !== 'heal' || a.name === 'Cure Wounds');
      }
      return turn.call(this, u);
    };
    const r = Tac.runDay({ players: [build('Cleric'), build('Fighter')], encounters: [{ monsters: [cp(wyrm)] }] }, { seed, record: true })[0];
    proto.turn = turn;
    let seen = 0, said = null, healed = null;
    for (const e of r.events) {
      if (e.kind === 'turn' && /Cleric/.test(e.text || '') && ++seen > 1) break;
      if (seen !== 1) continue;
      const m = /^Cleric gets (.+) back up with/.exec(e.text || '');
      if (e.kind === 'intent' && m) said = m[1];
      if (e.kind === 'heal' && /^Cleric →/.test(e.text || '') && !healed) healed = /→ ([^:]+):/.exec(e.text)[1];
    }
    return { said, healed };
  };
  const near = [1, 2, 3, 4, 5, 6].map(s => scene(1, s)), far = [1, 2, 3, 4, 5, 6].map(s => scene(5, s));
  check(near.every(o => o.healed === 'Fighter'), `the ally right below: it comes down and the touch heal lands on it (${near.map(o => o.healed).join(', ')})`);
  check(near.concat(far).every(o => !o.said || o.healed === o.said), `no turn says it gets one ally up and heals another (${near.concat(far).filter(o => o.said && o.healed !== o.said).length})`);
  check(far.every(o => o.said === null), 'an ally it cannot get level with this turn is not planned as a touch');
}

section('Reactions that need an attack roll (Uncanny Dodge, Deflect Attacks)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const goliath = { id: 'g', name: 'Goliath', mode: 'custom', hp: 200, AC: 10, count: 1, actions: [{ id: 'g1', name: "Stone's Endurance", actionSlot: 4, type: 'buff', target: 'self', freq: 'at will', buff: { duration: 'until next attack taken', damageReduction: '10' } }] };
  const party = Tac.expandTeam([build('Rogue'), build('Monk'), goliath], 'party', true);
  const foe = Tac.expandTeam([{ id: 'f', name: 'Foe', mode: 'custom', hp: 50, AC: 10, count: 1, actions: [] }], 'foes', false)[0];
  const sim = new Tac.Sim({ width: 12, height: 8, seed: 3 }); sim.units = party.concat([foe]); sim.setTerrain({ cells: {} }); sim.place(party, [foe], {}); sim.units.forEach(u => sim.v2Setup(u));
  const [rogue, monk, gol] = party;
  const hit = (t, info) => { t.hp = t.maxHp = 200; t.reaction = true; return sim.damage(foe, t, 30, info); };
  const A = type => ({ ext: { damageType: type } });
  check(hit(rogue, { attack: true, roll: true, a: A('slashing') }) === 15, 'Uncanny Dodge halves a hit from an attack roll');
  check(hit(rogue, { attack: true, a: A('fire') }) === 30, 'Uncanny Dodge does nothing against a failed save (a breath, a Fireball)');
  check(hit(monk, { attack: true, roll: true, a: A('slashing') }) < 30, 'Deflect Attacks cuts a slashing hit');
  check(hit(monk, { attack: true, roll: true, a: A('fire') }) === 30, 'Deflect Attacks does nothing against a fire ray');
  check(hit(monk, { attack: true, a: A('bludgeoning') }) === 30, 'Deflect Attacks does nothing against save damage');
  check(hit(gol, { attack: true, a: A('fire') }) === 20, "a reaction without limits (Stone's Endurance) still works on save damage");
}

section('AI v2: the ally about to die comes first (Adult Red Dragon log, Faithwalker)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const ogre = { id: 'Ogre', name: 'Ogre', mode: 'custom', hp: 120, AC: 12, saveBonus: 1, count: 1, speed: 30, actions: [{ id: 'o1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '13', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] };
  const proto = Tac.Sim.prototype, turn = proto.turn, probe = {};
  proto.turn = function (u) {
    if (!probe.done && u.name === 'Cleric') {
      probe.done = true;
      const F = this.units.find(o => o.name === 'Fighter'), Wz = this.units.find(o => o.name === 'Wizard'), o = this.units.find(x => x.team === 'foes');
      for (const t of [F, Wz]) { this.downPC(t); t.deathS = 1; }
      u.x = 5; u.y = 5; F.x = 4; F.y = 6; Wz.x = 6; Wz.y = 6; o.x = 15; o.y = 10;
      const c2 = this.v2Ctx(u, 30), cw = Tac.castCopy(u.actions.find(a => a.name === 'Cure Wounds'), 1);
      const val = () => [this.v2AllyValue(u, cw, F, c2), this.v2AllyValue(u, cw, Wz, c2)];
      F.deathF = 1; Wz.deathF = 2; probe.wizNear = val();
      F.deathF = 2; Wz.deathF = 1; probe.fighterNear = val();
      F.deathF = 0; Wz.deathF = 0; probe.even = val();
      const w = u.v2P.w, keep = w.deathNow; w.deathNow = 0; F.deathF = 1; Wz.deathF = 2; probe.off = val(); w.deathNow = keep;
    }
    return turn.call(this, u);
  };
  Tac.runDay({ players: [build('Cleric'), build('Fighter'), build('Wizard')], encounters: [{ monsters: [cp(ogre)] }] }, { seed: 6 });
  proto.turn = turn;
  const f1 = p => p.map(x => x.toFixed(0)).join(' / ');
  check(probe.wizNear[1] > probe.wizNear[0], `the Wizard at two failures comes before the Fighter at one (Fighter / Wizard ${f1(probe.wizNear)})`);
  check(probe.fighterNear[0] > probe.fighterNear[1], `and the other way round, the Fighter at two failures first (${f1(probe.fighterNear)})`);
  check(probe.even[0] > probe.even[1], `with no failures the stronger ally first (${f1(probe.even)})`);
  check(probe.off[0] > probe.off[1], `with the term off (deathNow 0) the stronger ally won whatever the failures (${f1(probe.off)})`);
}

section('Learn: obvious immunities from a name (Adult Red Dragon log)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const beast = (id, name) => ({ id, name, mode: 'custom', hp: 80, AC: 14, count: 1, speed: 30, actions: [{ id: id + '1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '8', toHit: 5, target: 'enemy with least HP', ext: { range: 5 } }] });
  const fire = { ext: { damageType: 'fire' } }, cold = { ext: { damageType: 'cold' } };
  const read = (know, threat) => {
    const out = {}, proto = Tac.Sim.prototype, turn = proto.turn;
    proto.turn = function (u) {
      if (!out.done && u.team === 'party') {
        out.done = true;
        const by = n => this.units.find(o => o.name === n);
        out.red = this.kMult(u, fire, by('Young Red Dragon')); out.redCold = this.kMult(u, cold, by('Young Red Dragon'));
        out.white = this.kMult(u, cold, by('Ancient White Dragon')); out.giant = this.kMult(u, fire, by('Fire Giant')); out.beetle = this.kMult(u, fire, by('Giant Fire Beetle'));
        const k = this.kind(u.team, by('Young Red Dragon')); k.mods = { resist: [], immune: [], vulnerable: [] }; out.seen = this.kMult(u, fire, by('Young Red Dragon')); k.mods = null;
      }
      return turn.call(this, u);
    };
    Tac.runDay({ players: [build('Wizard'), build('Fighter')], encounters: [{ monsters: [beast('r', 'Young Red Dragon'), beast('w', 'Ancient White Dragon'), beast('g', 'Fire Giant'), beast('b', 'Giant Fire Beetle')] }] }, { seed: 2, threat, know: { party: know } });
    proto.turn = turn;
    return out;
  };
  const L = read('learn');
  check(L.red === 0 && L.white === 0 && L.giant === 0, `learn knows a red dragon, a white dragon and a fire giant are immune to their element (${L.red}, ${L.white}, ${L.giant})`);
  check(L.redCold === 1 && L.beetle === 1, 'nothing else: cold on a red dragon, fire on a Giant Fire Beetle');
  check(L.seen === 1, 'what it has seen the kind take wins over the name');
  const B = read('blind'), V1 = read('learn', false);
  check(B.red === 1 && V1.red === 1, 'blind, and the classic reading (threat: false) in learn, do not read names');
}

section('AI v2: breath and cone spacing, priced in damage');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const srd = name => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = s.id + i; }); return m; };
  const proto = Tac.Sim.prototype, turn = proto.turn, W = Tac.AI_BASE.w;
  // the dragon at (12,6); the Wizard and Cleric bunched 3 squares to its right; the Fighter weighs squares
  const probe = (monster, know, fn) => {
    let out = null;
    proto.turn = function (who) {
      if (!out) {     // before the first turn of the fight, whoever's it is
        const u = this.units.find(o => o.name === 'Fighter');
        this._mn = 1; u.v2P = u.v2P || Tac.aiProfile();
        const d = this.units.find(o => o.team === 'foes'), wz = this.units.find(o => o.name === 'Wizard'), cl = this.units.find(o => o.name === 'Cleric');
        d.x = 12; d.y = 6; wz.x = 12 + d.n + 2; wz.y = 6; cl.x = 12 + d.n + 2; cl.y = 7; u.x = 2; u.y = 2; this.boardChanged();
        out = fn(this, u, d);
      }
      return turn.call(this, who);
    };
    try { Tac.runDay({ players: [build('Fighter'), build('Wizard'), build('Cleric')], encounters: [{ monsters: [monster] }] }, { seed: 9, know: { party: know } }); } finally { proto.turn = turn; }
    return out;
  };
  const costs = (S, u, d) => { const dz = S.v2Danger(u, [d], S.units.filter(o => o.team === 'party')); return { join: dz.spacing(12 + d.n + 2, 8), apart: dz.spacing(10, 7), far: dz.spacing(12 + d.n + 12, 7) }; };
  const breath = d => d.actions.find(a => /Breath/.test(a.name));
  const red = srd('Young Red Dragon'), full = Tac.avgDice(breath(red).dpr) * W.areaSave;
  const open = probe(cp(red), 'open', (S, u, d) => { const a = costs(S, u, d); S.spend(d, breath(d)); const b = costs(S, u, d); const v1 = S.kAreas(u, d).length; d.recharge.set(breath(d).id, true); return { a, b, v1 }; });
  // three of us in reach (N = 3): joining the pair makes a group of 3, adding (2·2 + 1) / 3 creatures caught; alone, 1 / 3
  const J = 5 / 3, A1 = 1 / 3;
  check(Math.abs(open.a.join - full * J) < 0.01 && Math.abs(open.a.apart - full * A1) < 0.01, `open: joining the bunch of two in the cone adds 5/3 of a creature caught (${open.a.join.toFixed(1)} HP, one creature ${full.toFixed(1)}); alone on the far side of the dragon, 1/3 (${open.a.apart.toFixed(1)})`);
  check(Math.abs(open.b.join - full * J / 3) < 0.01 && open.v1 === 0, `open: a spent breath is priced at its recharge chance, 1/3 (${open.b.join.toFixed(1)}); the old AI's kAreas still drops it (${open.v1} areas)`);
  const learn = probe(cp(red), 'learn', (S, u, d) => { const a = costs(S, u, d); S.learnAction(d, breath(d)); const b = costs(S, u, d); d.areaUsed = null; const c = costs(S, u, d); return { a, b, c }; });
  check(learn.a.join === 0 && Math.abs(learn.b.join - full * J / 3) < 0.01 && Math.abs(learn.c.join - full * J) < 0.01, `learn: an unseen breath costs nothing (${learn.a.join}); seen used, its recharge chance (${learn.b.join.toFixed(1)}); seen in an earlier fight and not used in this one, all of it (${learn.c.join.toFixed(1)})`);
  // a Huge body: the bunch on its right; a square beside its left side is out of the bunch's cones, one beside the bunch is not
  const adult = srd('Adult Red Dragon');
  const huge = probe(cp(adult), 'open', (S, u, d) => { const dz = S.v2Danger(u, [d], S.units.filter(o => o.team === 'party')); return { left: dz.spacing(4, 7), right: dz.spacing(12 + d.n + 2, 8), n: d.n }; });
  check(huge.n === 3 && huge.right > 0 && Math.abs(huge.left - huge.right / 5) < 0.01, `a Huge dragon (60-ft cone): well to its left, more than half the cone's length from the bunch on its right, costs a fifth of joining the bunch (${huge.left.toFixed(1)} vs ${huge.right.toFixed(1)})`);
  // the weights are plain data; the old count weight is gone
  check(typeof W.areaRisk === 'number' && typeof W.areaSave === 'number' && typeof W.areaUse === 'number' && W.spacing === undefined, 'areaRisk, areaSave and areaUse live in AI_BASE.w; w.spacing is gone');
}

section('AI v2: reactions as a layer (step 3b)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const zj = JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')), Z = zj.players || zj;
  const zk = n => cp(Z.find(c => c.name.indexOf(n) === 0));
  const srd = (name, count) => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; }); if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; }); return m; };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  // run fn(sim) before the first turn of a fight, then let the fight play
  const probe = (players, monsters, opts, fn) => {
    let out = null;
    proto.turn = function (who) { if (out === null) { out = fn(this) || true; } return turn.call(this, who); };
    try { Tac.runDay({ players, encounters: [{ monsters }] }, Object.assign({ seed: 9 }, opts || {})); } finally { proto.turn = turn; }
    return out;
  };
  const unit = (S, n) => S.units.find(o => o.name.indexOf(n) === 0);

  // the limit flags are data: Uncanny Dodge needs an attack roll that hit, Deflect Attacks also bludgeoning, piercing or slashing
  const lim = probe([zk('Eldar'), zk('Tacitus'), zk('Kraax')], [srd('Ogre')], null, S => {
    const eld = unit(S, 'Eldar'), tac = unit(S, 'Tacitus'), kr = unit(S, 'Kraax');
    return {
      shield: !!S.reactFind(eld, 'ac', 'hit'), barbsHit: !!S.reactFind(eld, 'barbs', 'hit'), barbsSave: !!S.reactFind(eld, 'barbs', 'save', { roll: false }), counter: !!S.reactFind(eld, 'counter', 'spell', { roll: false }),
      shieldOnSpell: !!S.reactFind(eld, 'ac', 'spell'),
      uncannyRoll: !!S.reactFind(tac, 'cut', 'damage', { roll: true }), uncannySave: !!S.reactFind(tac, 'cut', 'damage', { roll: false }),
      deflectSlash: !!S.reactFind(kr, 'cut', 'damage', { roll: true, type: 'slashing' }), deflectFire: !!S.reactFind(kr, 'cut', 'damage', { roll: true, type: 'fire' }),
    };
  });
  check(lim.shield && lim.barbsHit && lim.barbsSave && lim.counter && !lim.shieldOnSpell, 'Eldar: Shield and Silvery Barbs on a hit, Barbs on a save, Counterspell on a spell, and Shield on nothing else');
  check(lim.uncannyRoll && !lim.uncannySave, 'Uncanny Dodge needs an attack roll that hit');
  check(lim.deflectSlash && !lim.deflectFire, 'Deflect Attacks: slashing yes, fire no');

  // Shield: this hit if the margin is under 5, else only the swings still to come
  const sv = probe([zk('Eldar'), build('Fighter')], [srd('Hill Giant')], null, S => {
    const eld = unit(S, 'Eldar'), g = S.units.find(o => o.team === 'foes'), shield = eld.actions.find(x => x.actionSlot === 4 && x.buff && x.buff.ac !== undefined), a = g.actions.find(x => x.type === 'atk' && x.actionSlot === 0);
    const ac = S.ac(eld), S0 = (m) => ({ att: g, tgt: eld, a, r: 14, d: 14, toHit: 0, total: ac + m, ac, hit: true, crit: false });
    S._strikeBy = null; S._strikesLeft = 0;
    const close = S.reactShieldValue(S0(2), eld, shield), far = S.reactShieldValue(S0(9), eld, shield);
    S._strikeBy = g; S._strikesLeft = 2; const later = S.reactShieldValue(S0(9), eld, shield); S._strikeBy = null; S._strikesLeft = 0;
    return { close, far, later, dmg: S.kHitDmg(eld, g, a) };
  });
  check(sv.close >= sv.dmg - 0.01 && sv.far < sv.dmg * 0.1 && sv.later > sv.far, `Shield is worth the hit when it turns it into a miss (${sv.close.toFixed(1)} of ${sv.dmg.toFixed(1)}), little when the hit would land anyway (${sv.far.toFixed(1)}), more with swings still to come (${sv.later.toFixed(1)})`);

  // Uncanny Dodge: the last swing of a multiattack takes it, the first of three waits for a bigger one
  const cut = probe([zk('Tacitus'), build('Fighter')], [srd('Hill Giant')], null, S => {
    const tac = unit(S, 'Tacitus'), g = S.units.find(o => o.team === 'foes'), x = tac.actions.find(a => a.actionSlot === 4 && a.buff && a.buff.damageTakenMultiplier !== undefined);
    tac.hp = tac.maxHp;
    const res = {};
    for (const left of [0, 1, 2]) { S._strikeBy = g; S._strikesLeft = left; res['l' + left] = S.reactCutNow(tac, x, 20, g, { attack: true, roll: true }); }
    S._strikeBy = g; S._strikesLeft = 5; tac.hp = 15; res.drops = S.reactCutNow(tac, x, 20, g, { attack: true, roll: true });
    S._strikeBy = null; S._strikesLeft = 0;
    return res;
  });
  check(cut.l0 && !cut.l2 && cut.drops, `Uncanny Dodge: used on the last swing (${cut.l0}), held on the first of three (${!cut.l2}), always on a hit that would drop it (${cut.drops})`);

  // Counterspell: a Mage's Fireball is countered when the Con save fails (slot kept), goes off when it passes
  const cs = (forced) => probe([zk('Eldar'), build('Fighter')], [srd('Mage')], { know: { party: 'open' } }, S => {
    const eld = unit(S, 'Eldar'), mage = S.units.find(o => o.team === 'foes'), fb = mage.actions.find(a => a.name.indexOf('Fireball') === 0);
    const before = mage.slots ? mage.slots.slice() : null;
    mage.x = eld.x + 8; mage.y = eld.y; S.boardChanged();
    const real = S.saveRoll; S.saveRoll = function (t, dc, src, ab) { return t === mage && ab === 'con' ? { success: forced === 'pass', total: forced === 'pass' ? 30 : 1 } : real.apply(this, arguments); };
    const slots = eld.slots.slice();
    const done = S.counterCheck(mage, fb, { targets: [eld, unit(S, 'Fighter')] });
    S.saveRoll = real;
    return { done, reaction: eld.reaction, slotsUsed: slots.reduce((t, n, i) => t + n * (i + 1), 0) - eld.slots.reduce((t, n, i) => t + n * (i + 1), 0), innate: !!(fb.ext && fb.ext.innateSpell) };
  });
  const fail = cs('fail'), pass = cs('pass');
  check(fail.innate && fail.done && !fail.reaction && fail.slotsUsed === 3, `Counterspell fizzles a Mage's Fireball on a failed Con save and costs the 3rd-level slot (${fail.slotsUsed})`);
  check(!pass.done && !pass.reaction && pass.slotsUsed === 3, 'a passed save: the spell goes off, the counter still cost its slot and the reaction');

  // blind: Counterspell is read from the caster's damage, not from the spell
  const blind = probe([zk('Eldar'), build('Fighter')], [srd('Mage')], { know: { party: 'blind' } }, S => {
    const eld = unit(S, 'Eldar'), mage = S.units.find(o => o.team === 'foes'), fb = mage.actions.find(a => a.name.indexOf('Fireball') === 0);
    return { blind: S.counterValue(eld, mage, fb, { targets: [eld] }), expectedBlind: S.kDpr(eld, mage) * eld.v2P.react.blindRounds };
  });
  check(Math.abs(blind.blind - blind.expectedBlind) < 1e-9, 'blind Counterspell value = the caster\'s damage × blindRounds');

  // Counterspell rules option (docs/ai-v2.md): 2024 Con save (slot kept) vs 2014 SRD 5.1 (auto-fail to 3rd level, a check above, upcast, slot spent)
  check(new Tac.Sim({ seed: 1 }).rules.counterspell === '2024' && new Tac.Sim({ seed: 1, rules: {} }).rules.counterspell === '2024' && new Tac.Sim({ seed: 1, rules: { counterspell: 'junk' } }).rules.counterspell === '2024' && new Tac.Sim({ seed: 1, rules: { counterspell: '2014' } }).rules.counterspell === '2014', 'rules.counterspell defaults to 2024 (unset, empty, unknown value); 2014 when asked');
  const c14 = (setup) => probe([zk('Eldar'), build('Fighter')], [srd('Mage')], { know: { party: 'open' }, rules: { counterspell: setup.rule } }, S => {
    const eld = unit(S, 'Eldar'), mage = S.units.find(o => o.team === 'foes'), fb = mage.actions.find(a => a.name.indexOf('Fireball') === 0);
    mage.x = eld.x + 8; mage.y = eld.y; S.boardChanged();
    if (setup.level) { fb.ext = Object.assign({}, fb.ext, { innateLevel: setup.level }); }
    if (setup.book) { fb._spell = { level: 3 }; mage.slots = [0, 0, 0, 0, 0, 0, 0, 0, 0]; mage.castLevel = 3; }
    if (setup.fourth) { eld.slots[3] = 1; eld.slotsMax[3] = 1; }
    const bonus = S.counterBonus(eld);
    if (setup.free) S.reactPrice = () => 0;       // the pacing price is its own test; here the rule alone
    if (setup.total !== undefined) S.d20 = function () { return Math.max(1, Math.min(20, setup.total - bonus)); };
    const real = S.saveRoll; S.saveRoll = function (t, dc, src, ab) { return t === mage && ab === 'con' ? { success: setup.save === 'pass', total: setup.save === 'pass' ? 30 : 1 } : real.apply(this, arguments); };
    const slots = eld.slots.slice(), evs = []; const ev = S.ev; S.ev = function (k, tx) { evs.push(tx); return ev.apply(this, arguments); };
    const done = S.counterCheck(mage, fb, { targets: [eld, unit(S, 'Fighter')] });
    S.saveRoll = real; S.ev = ev;
    return { done, reaction: eld.reaction, used: slots.map((n, i) => n - eld.slots[i]), mageSlot3: mage.slots && mage.slots[2], bonus, evs: evs.join(' | ') };
  });
  const k24f = c14({ rule: '2024', save: 'fail', book: true }), k24p = c14({ rule: '2024', save: 'pass' });
  check(k24f.done && k24f.mageSlot3 === 1 && k24f.used[2] === 1, `2024: a failed Con save fizzles the spell and gives the caster's slot back (${k24f.mageSlot3}); the counter's 3rd-level slot is spent`);
  check(!k24p.done && k24p.used[2] === 1, '2024: a passed Con save: the spell goes off, the counter still cost its slot');
  const a14 = c14({ rule: '2014', book: true });
  check(a14.done && a14.used[2] === 1 && a14.mageSlot3 === 0 && /fizzles/.test(a14.evs) && !/check/.test(a14.evs), `2014: a 3rd-level spell fails automatically (no check), the caster's slot is not refunded (${a14.mageSlot3}), the counter's slot is spent`);
  const dc14 = 14, bon = a14.bonus;
  const hit = c14({ rule: '2014', level: 4, total: dc14, free: true }), miss = c14({ rule: '2014', level: 4, total: dc14 - 1, free: true });
  check(hit.done && hit.used[2] === 1 && hit.evs.indexOf('check ' + dc14 + ' vs DC 14') >= 0, `2014: a 4th-level spell, check ${dc14} vs DC 14 (10 + 4) succeeds (bonus ${bon}): ${hit.evs}`);
  check(!miss.done && miss.used[2] === 1 && miss.evs.indexOf('check ' + (dc14 - 1) + ' vs DC 14') >= 0, `2014: check ${dc14 - 1} vs DC 14 fails: the spell goes off and the counter's slot is spent: ${miss.evs}`);
  const up = c14({ rule: '2014', level: 4, total: 2, fourth: true, free: true });
  check(up.done && up.used[3] === 1 && up.used[2] === 0 && /at level 4/.test(up.evs) && !/check/.test(up.evs), `2014: upcast Counterspell at 4th level stops a 4th-level spell with no check (${up.evs})`);

  // Ready: a readied attack strikes the first foe to come into reach, once, on the reaction
  const rd = probe([zk('Kraax'), build('Fighter')], [srd('Ogre')], null, S => {
    const kr = unit(S, 'Kraax'), og = S.units.find(o => o.team === 'foes'), a = kr.actions.find(x => x.actionSlot === 0 && x.type === 'atk' && !x.useSaves);
    kr.x = 10; kr.y = 5; og.x = 10 + 4; og.y = 5; og.n = 1; S.boardChanged();
    kr.readied = { a, round: 1 }; kr.reaction = true;
    const evs = []; const ev = S.ev; S.ev = function (k, t) { evs.push(t); return ev.apply(this, arguments); };
    S.moveAlong(og, [{ x: 13, y: 5 }, { x: 12, y: 5 }, { x: 11, y: 5 }]);
    S.ev = ev;
    return { fired: evs.filter(t => /readied attack/.test(t)).length, reaction: kr.reaction, readied: !!kr.readied };
  });
  check(rd.fired === 1 && !rd.reaction && !rd.readied, 'a readied attack fires once when a foe comes into reach and spends the reaction');
  // Deflect Attacks, redirect: a hit cut to 0 costs a Focus Point and may be sent back at the attacker
  const dfl = (fn) => probe([zk('Kraax'), build('Fighter')], [srd('Ogre')], { know: { party: 'open' } }, fn);
  const rdr = dfl(S => {
    const kr = unit(S, 'Kraax'), og = S.units.find(o => o.team === 'foes'), a = og.actions.find(x => x.type === 'atk' && x.actionSlot === 0 && (x._range || 5) <= 10);
    kr.x = 10; kr.y = 5; og.x = 11; og.y = 5; og.n = 1; S.boardChanged(); kr.reaction = true; kr.hp = kr.maxHp;
    const fp0 = kr.uses.get('res:Focus Points'), hp0 = og.hp, evs = []; const ev = S.ev; S.ev = function (k, t) { evs.push(t); return ev.apply(this, arguments); };
    const real = S.saveRoll; S.saveRoll = function (t, dc, src, ab) { return t === og ? { success: false, total: 1 } : real.apply(this, arguments); };
    const took = S.damage(og, kr, 6, { attack: true, roll: true, a, type: 'slashing' });
    S.ev = ev; S.saveRoll = real;
    return { took, fp: fp0 - kr.uses.get('res:Focus Points'), hurt: hp0 - og.hp, line: evs.some(t => /redirects the blow at/.test(t)), data: !!kr.actions.find(x => x.name === 'Deflect Attacks').ext.react.redirect };
  });
  check(rdr.data && rdr.took === 0 && rdr.fp === 1 && rdr.hurt > 0 && rdr.line, `Deflect Attacks cuts a hit to 0 and redirects it for 1 Focus Point (${rdr.hurt} damage back)`);
  const mk = build('Monk'), df = mk.actions.find(x => x.name === 'Deflect Attacks');
  check(df && df.ext.react.redirect && df.ext.react.redirect.resource === 'Focus Points' && df.ext.react.redirect.dice === '2d8 + 4', 'the Monk build carries the redirect');
  // the whole thing is data: the weights live in AI_BASE.react
  check(typeof Tac.AI_BASE.react.base === 'number' && typeof Tac.AI_BASE.react.luck === 'number' && typeof Tac.AI_BASE.react.readyMelee === 'number', 'reaction weights are plain data in AI_BASE.react');
}

section('AI v2: monster intelligence tiers (phase 4)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const pc = n => cp(ctx.CB.find(c => c.name === n));
  const srd = (name, count, tier) => {
    const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]);
    m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; });
    if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
    if (tier) m.ext.aiTier = tier;
    return m;
  };
  // derivation from the statblock
  const tpl = (name, type, int, wis, ext) => ({ name, type, ext: Object.assign({ scores: { int, wis: wis || 10 } }, ext) });
  const T = Tac.tierOf;
  check(T(srd('Wolf')) === 'animal' && T(srd('Dire Wolf')) === 'animal' && T(srd('Hill Giant')) === 'animal', 'a wolf, a dire wolf and a hill giant are animals (instinct)');
  check(T(tpl('Gelatinous Cube', 'ooze', 1)) === 'mindless' && T(srd('Zombie')) === 'mindless' && T(srd('Stone Golem')) === 'mindless' && T(tpl('Swarm of Rats', 'beast', 2)) === 'mindless', 'an ooze, a zombie, a golem and a swarm are mindless');
  check(T(srd('Mage')) === 'cunning' && T(srd('Assassin')) === 'cunning' && T(srd('Young Green Dragon')) === 'cunning', 'a mage, an assassin and a young dragon (Int 16 and up) are cunning: there is no genius tier (a lich and an adult dragon are bosses: see the boss tier)');
  check(T(srd('Goblin Warrior')) === 'cunning' && T(srd('Knight')) === 'cunning' && T(srd('Hobgoblin Captain')) === 'cunning', 'goblins, knights and hobgoblins are cunning');
  check(T(srd('Wolf', 1, 'cunning')) === 'cunning' && T(srd('Wolf', 1, 'genius')) === 'cunning' && T(tpl('X', 'beast', 3, 10, { aiTier: 'bogus' })) === 'animal', 'ext.aiTier overrides (a saved "genius" reads as cunning); an unknown tier is ignored');
  check(T({ name: 'Old Ogre', type: 'giant', ext: { saves: { int: -3 }, ai: 'regular' } }) === 'animal', 'a saved monster without ability scores reads its Int save');
  const parsed = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'mage-2014.txt'), 'utf8')).monsters[0];
  check(parsed.ext.scores && parsed.ext.scores.int === 17, 'the parser keeps the Int and Wis scores for tiers (ext.scores)');
  // each tier plays on v2
  const party = () => ['Fighter', 'Rogue', 'Cleric', 'Wizard'].map(pc);
  let err = 0;
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  const run = (day, opts) => { try { return Tac.runDay(day, opts); } catch (e) { err++; console.log('  ', e.stack.split('\n').slice(0, 3).join(' ')); return []; } };
  const tiers = Tac.AI_TIERS.tiers, seenTier = {};
  for (const tier of tiers) for (let i = 0; i < 3; i++) {
    const res = run({ players: party(), encounters: [{ monsters: [srd('Wolf', 3, tier), srd('Ogre', 1, tier)] }] }, { seed: 30 + i, record: true, _keep: true });
    for (const r of res) scanRules(r, null, acc);
    if (res._sim) for (const u of res._sim.units) if (u.team === 'foes' && u.tier === tier) seenTier[tier] = (seenTier[tier] || 0) + 1;
  }
  check(tiers.every(t => seenTier[t] > 0) && err === 0, `each tier plays on v2 (${JSON.stringify(seenTier)}), ${err} threw`);
  check(Tac.TIER_PROFILES.mindless.know === 'blind' && !Tac.TIER_PROFILES.genius && Tac.AI_TIERS.tiers.join() === 'mindless,animal,cunning,boss' && Tac.TIER_PROFILES.boss.w.caster > Tac.AI_BASE.w.caster && Tac.TIER_PROFILES.cunning.w.caster === Tac.AI_BASE.w.caster, 'a tier is a profile of plain weights over AI_BASE (nothing names a creature)');
  // a swallower plays the AI like any other monster
  const sw = run({ players: party(), encounters: [{ monsters: [Object.assign(srd('Wolf', 1), { actions: srd('Wolf', 1).actions.concat([{ id: 'swx', name: 'Swallow', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with least HP', ext: { range: 5, swallow: { maxSize: 'Medium' } } }]) })] }] }, { seed: 4, _keep: true });
  check(sw._sim && sw._sim.units.every(u => u.v2P), 'a swallower and the party all play the AI');
  // morale: mindless never flee; animals flee once bloodied and losing
  const fled = (name, tier, N) => {
    let n = 0;
    for (let i = 0; i < N; i++) for (const r of run({ players: party(), encounters: [{ monsters: [srd(name, 4, tier)] }] }, { seed: 500 + i * 13, morale: 'on', record: true })) for (const e of r.events) if (e.kind === 'flee') n++;
    return n;
  };
  const zf = fled('Zombie', null, 10), sf = fled('Skeleton', 'mindless', 8), wm = fled('Wolf', 'mindless', 10), wf = fled('Wolf', null, 10);
  check(zf === 0 && sf === 0 && wm === 0, `mindless creatures never flee (zombies ${zf}, skeletons ${sf}, wolves forced mindless ${wm})`);
  check(wf > 0, `animals flee when bloodied and losing (${wf} flights in 10 wolf fights)`);
  // knowledge: in open mode a mindless or animal creature reads the party as blind, a cunning one as open
  const mk = {}, proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    const f = this.units.find(o => o.team === 'foes');
    if (f && !mk[f.tier]) { const t = this.units.find(o => o.team === 'party'); mk[f.tier] = { m: this.kModeFor(f), max: this.kMax(f, t), realMax: t.maxHp }; }
    return turn.call(this, u);
  };
  for (const tier of tiers) run({ players: party(), encounters: [{ monsters: [srd('Wolf', 2, tier)] }] }, { seed: 8, know: { party: 'learn', foes: 'open' } });
  proto.turn = turn;
  check(mk.mindless && mk.animal && mk.cunning && mk.mindless.m === 'blind' && mk.animal.m === 'blind' && mk.cunning.m === 'open' && mk.cunning.max === mk.cunning.realMax && mk.animal.max !== mk.animal.realMax,
    `open mode: mindless and animal read the party blind (a max HP guess of ${mk.animal && Math.round(mk.animal.max)} for ${mk.animal && mk.animal.realMax}), cunning reads it as it is`);
  // blind and learn: every tier, rules intact
  for (const mode of ['blind', 'learn']) for (const tier of tiers) for (let i = 0; i < 3; i++) {
    for (const r of run({ players: party(), encounters: [{ monsters: [srd('Wolf', 2, tier), srd('Mage', 1, tier)] }] }, { seed: 60 + i, know: { party: mode, foes: mode }, morale: 'on', record: true })) scanRules(r, null, acc);
  }
  check(err === 0, `${err} tiered days threw in open, blind and learn`);
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `tiered monsters: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides`);
  // every SRD monster plays as a tiered v2 creature and finishes a fight
  let srdErr = 0, srdFought = 0;
  for (const s of ctx.M) {
    try {
      const res = Tac.runDay({ players: party(), encounters: [{ monsters: [srd(s.name, 1)] }] }, { seed: 3, know: { party: 'learn', foes: 'blind' }, maxRounds: 6, _keep: true });
      if (res.length && res._sim.units.some(u => u.team === 'foes' && u.tier)) srdFought++;
    } catch (e) { srdErr++; console.log('  ', s.name, e.stack.split('\n').slice(0, 2).join(' ')); }
  }
  check(srdErr === 0, `all ${ctx.M.length} SRD monsters fight with tiers and no error (${srdFought} played)`);
}

} // part tiers
