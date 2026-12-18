/* The AI: martial features, pacing, profiles, knowledge, casters (part ai2). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, fixture, check, section, part } = require('./harness.js');
const { walled, INCAP, scanRules } = require('./lib-rules.js');

if (part('ai2')) {
// The AI (docs/ai-v2.md): the martial features, pacing, profiles and knowledge modes; then the casters. The rule checks (walls, the dead,
// hiding, odds) run above as the per-fixture sections, and again below for caster-heavy days.
{
  section('AI v2 (non-casters)');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') +
    ';globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const pc = n => cp(ctx.CB.find(c => c.name === n));
  const srd = (name, count) => {
    const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]);
    m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; });
    if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
    return m;
  };
  const martials = () => ['Barbarian', 'Fighter', 'Monk', 'Rogue'].map(pc);
  const hard = fixture('hard-day.json');
  let err = 0;
  const run = (day, opts) => { try { return Tac.runDay(day, opts); } catch (e) { err++; console.log('  ', e.stack.split('\n').slice(0, 3).join(' ')); return []; } };

  // one fight on v2: the default party, its Paladin too (step 3a)
  const mixed = run({ players: cp(ctx.PP), encounters: cp(hard.encounters) }, { seed: 77, record: true, _keep: true });
  const S = mixed._sim, by = n => S && S.units.find(u => u.name === n);
  check(S && ['Fighter', 'Rogue', 'Wizard', 'Cleric', 'Bard', 'Paladin'].every(n => by(n).v2P), 'the AI drives the Fighter, Rogue, the full casters and the Paladin, a half caster');
  check(mixed.some(r => r.events.some(e => e.kind === 'attack' && /^Fighter →/.test(e.text))) && mixed.some(r => r.events.some(e => /^Wizard → .*(Fire Bolt|Magic Missile|Fireball|Ray of Frost|Scorching|Lightning|Burning|Shocking)/.test(e.text))), 'both act in the same fights');

  // the martial roster: Rage, Reckless each turn, Action Surge, Stunning Strike / Flurry, Sneak Attack, Second Wind
  const seen = {};
  for (let i = 0; i < 10; i++) for (const r of run({ players: martials(), encounters: cp(fixture('bandit-day.json').encounters) }, { seed: 300 + i * 13, record: true })) {
    let reckless = 0;
    for (const e of r.events) {
      const t = e.text || '';
      if (/^Barbarian: Rage$/.test(t)) seen.rage = 1;
      if (/^Barbarian: Reckless Attack$/.test(t)) reckless++;
      if (/^Fighter → .*Action Surge/.test(t)) seen.surge = 1;
      if (/^Monk → .*(Stunning Strike|Flurry of Blows)/.test(t)) seen.monk = 1;
      if (/^Rogue → .*Sneak Attack/.test(t)) seen.sneak = 1;
    }
    if (reckless > 1) seen.recklessTurns = 1;     // applied turn by turn, not once for the fight
  }
  check(seen.rage && seen.surge && seen.monk && seen.sneak && seen.recklessTurns, `v2 uses Rage, Reckless Attack turn by turn, Action Surge, the Monk's features and Sneak Attack (${Object.keys(seen).join(', ')})`);

  // pacing: three easy fights then a hard one; the Barbarian still has a Rage for the boss
  let boss = 0, bossDays = 0;
  for (let i = 0; i < 8; i++) {
    const res = run({ players: martials(), encounters: [0, 1, 2].map(() => ({ monsters: [srd('Goblin Warrior', 3)] })).concat([{ monsters: [srd('Troll'), srd('Ogre')] }]) }, { seed: 900 + i * 7919, record: true });
    // only days on which the Barbarian got to act in the boss fight count (the Troll sometimes drops it before its first turn)
    if (res.length === 4 && res[3].events.some(e => /^Barbarian →/.test(e.text))) { bossDays++; if (res[3].events.some(e => /^Barbarian: Rage$/.test(e.text))) boss++; }
  }
  check(bossDays > 0 && boss === bossDays, `v2 paces Rage over the day: raged at the boss on ${boss} of ${bossDays} days`);

  // a Goliath's Stone's Endurance (3 a day) waits for a hit worth it
  const goliath = pc('Fighter');
  goliath.actions.push({ id: 'g-stone', name: "Stone's Endurance", actionSlot: 4, freq: { reset: 'lr', uses: 3 }, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageReduction: '1d12 + 3' } });
  let small = 0, uses = 0;
  for (let i = 0; i < 6; i++) for (const r of run({ players: [cp(goliath), pc('Rogue')], encounters: [{ monsters: [srd('Goblin Warrior', 10)] }, { monsters: [srd('Ogre', 3)] }] }, { seed: 50 + i * 7919, record: true }))
    { const st = {}; for (const e of r.events) { const m = e.kind === 'react' && /Stone's Endurance \((\d+) →/.exec(e.text); if (m) { uses++; if (+m[1] < 7 && !(st[e.uid] && st[e.uid].hp <= +m[1])) small++; } for (const k in e.state || {}) st[k] = e.state[k]; } }
  check(uses > 0 && small === 0, `Stone's Endurance is kept for real hits: a big one or one that would drop it (${uses} uses, ${small} on hits under 7 that would not)`);

  // no Dodge-crawling toward archers: the Monk dashes in instead
  let crawl = 0;
  for (let i = 0; i < 6; i++) for (const r of run({ players: [pc('Monk'), pc('Rogue')], encounters: [{ monsters: [srd('Goblin Warrior', 6)] }] }, { seed: 60 + i * 7919, record: true, layouts: { 0: { gapFt: 60 } } }))
    crawl += r.events.filter(e => e.kind === 'buff' && /^Monk .*Dodg/.test(e.text)).length;
  check(crawl <= 1, `the Monk closes on archers without Dodge-crawling (${crawl} Dodge turns)`);

  // profiles: plain data, merged over a preset; ext.aiProfile opts a monster in and Reckless 'always' holds
  check(['balanced', 'aggressive', 'cautious', 'protector', 'assassin', 'berserker', 'skirmisher'].every(k => Tac.AI_PROFILES[k]) &&
    JSON.stringify(JSON.parse(JSON.stringify(Tac.AI_PROFILES))) === JSON.stringify(Tac.AI_PROFILES), 'seven presets, all plain serializable data');
  const mp = Tac.aiProfile({ base: 'cautious', w: { risk: 2 } });
  check(mp.w.risk === 2 && mp.w.oa === Tac.AI_PROFILES.cautious.w.oa && Tac.AI_PROFILES.cautious.w.risk !== 2 && Tac.aiProfile('nonsense') === Tac.AI_PROFILES.balanced, 'a profile override merges over its preset without changing it');
  const ogre = srd('Ogre');
  const prof = run({ players: martials(), encounters: [{ monsters: [Object.assign(cp(ogre), { ext: Object.assign({}, ogre.ext, { aiProfile: 'berserker' }) }), cp(ogre)] }] }, { seed: 5, _keep: true });
  const ogres = prof._sim ? prof._sim.units.filter(u => u.team === 'foes') : [];
  check(ogres.length === 2 && ogres[0].v2P.reckless === 'always' && ogres[1].v2P.reckless !== 'always', 'ext.aiProfile picks a monster\'s profile on top of its tier; the one without keeps the tier\'s');
  const berserk = pc('Barbarian'); berserk.ext.aiProfile = 'berserker';
  let swingTurns = 0, recklessTurns = 0;
  for (let i = 0; i < 4; i++) for (const r of run({ players: [berserk, pc('Fighter')], encounters: [{ monsters: [srd('Ogre', 2)] }] }, { seed: 70 + i, record: true })) {
    let turn = false, swung = false, rk = false;
    const flush = () => { if (turn && swung) { swingTurns++; if (rk) recklessTurns++; } };
    for (const e of r.events) {
      if (e.kind === 'turn') { flush(); turn = /^Barbarian's turn/.test(e.text); swung = rk = false; }
      else if (turn && /^Barbarian → .*Greataxe/.test(e.text)) swung = true;
      else if (turn && /^Barbarian: Reckless Attack$/.test(e.text)) rk = true;
    }
    flush();
  }
  check(swingTurns > 0 && recklessTurns === swingTurns, `a berserker profile is Reckless on every melee turn (${recklessTurns}/${swingTurns})`);

  // combat style (docs/ai-v2.md "Combat style"): the sliders multiply plain data after the preset; 0 or none changes nothing
  const B = Tac.AI_PROFILES.balanced, SL = Tac.AI_SLIDERS, sl = (sliders, base) => Tac.aiProfile({ base: base || 'balanced', sliders });
  const paths = Object.keys(SL).reduce((t, k) => t.concat(Object.keys(SL[k])), []);
  const bad = Object.keys(SL).reduce((t, k) => t.concat(Object.keys(SL[k]).filter(path => { const [g, key] = path.split('.'), m = SL[k][path]; return !(m.length === 5 && m[2] === 1 && typeof B[g][key] === 'number'); })), []);
  check(!bad.length && new Set(paths).size === paths.length, 'every slider setting names a number in the profile, once, with five steps and 1 in the middle' + (bad.length ? ': ' + bad.join(', ') : ''));
  const same = (a, b) => JSON.stringify([a.w, a.pacing, a.posture]) === JSON.stringify([b.w, b.pacing, b.posture]);
  check(same(sl({ focus: 0, target: 0, spend: 0, risk: 0 }), B) && same(sl({}), B) && same(sl({ risk: 'x' }), B) && same(sl({ risk: 9 }), sl({ risk: 2 })), 'sliders at 0 leave the profile as it was; a step outside -2..2 is clamped');
  const f2 = sl({ focus: 2 }), fm = sl({ focus: -2 }), bold = sl({ risk: 2 }), care = sl({ risk: -2 }, 'cautious'), hoard = sl({ spend: -2 }), spend = sl({ spend: 2 }), back = sl({ target: 2 });
  check(f2.w.focus === B.w.focus * 3 && fm.w.focus === -B.w.focus && fm.w.wounded === 0, 'focus: +2 piles on, -2 keeps off a foe others are on');
  check(bold.w.risk < B.w.risk && bold.posture.retreatHp < B.posture.retreatHp && care.w.risk === Tac.AI_PROFILES.cautious.w.risk * 2 && care.posture.retreatHp <= 0.8, 'risk: bold weighs danger less; careful on top of the cautious preset doubles its weight, retreat capped');
  check(hoard.pacing.slot > B.pacing.slot && spend.pacing.slot < B.pacing.slot && hoard.pacing.overTax <= 0.95, 'resources: hoarding raises a slot\'s price, spending freely lowers it; a tax stays under 0.95');
  check(back.w.healer > B.w.healer && back.w.keyPick === 2 && back.w.guard < B.w.guard && same(Tac.AI_PROFILES.balanced, B) && B.w.keyPick === 1, 'targets: +2 goes for casters and healers; the shared profile is not changed');
  const tp = Tac.tierProfile('mindless', { base: 'balanced', sliders: { risk: -2 } }), tc = Tac.tierProfile('cunning', { sliders: { risk: -2 }, finishDowned: 'always' });
  check(tp.w.risk === 0 && tc.w.risk === Tac.TIER_PROFILES.cunning.w.risk * 2 && tc.finishDowned === 'always' && Tac.TIER_PROFILES.cunning.finishDowned === 'second-down', 'a monster\'s sliders apply on top of its tier: a weight of 0 (mindless) stays 0; finishDowned is a setting too');
  // finishDowned reaches the plain picker too (legendary actions below the boss tier, lair actions)
  const sim = run({ players: martials(), encounters: [{ monsters: [ogre] }] }, { seed: 5, _keep: true })._sim;
  const foe = sim.units.find(u => u.team === 'foes'), pcDown = Object.assign({}, sim.units.find(u => u.team === 'party'), { hp: 0, dead: false, onBoard: true, downs: 1 });
  const may = (pol, downs) => { foe.v2P = Object.assign({}, foe.v2P, { finishDowned: pol }); return sim.mayHitDowned(foe, Object.assign({}, pcDown, { downs })); };
  check(!may('second-down', 1) && may('second-down', 2) && may('always', 1) && !may('never', 3), 'mayHitDowned follows finishDowned: never, from the second fall (default), always');
  // and a styled party fights
  const styled = martials(); styled.forEach(p => { p.ext = Object.assign({}, p.ext, { aiProfile: { base: 'aggressive', sliders: { focus: 2, target: 2, spend: 2, risk: 2 } } }); });
  check(run({ players: styled, encounters: [{ monsters: [srd('Ogre', 2)] }] }, { seed: 9 }).length === 1, 'a party with every slider set plays a fight');

  // knowledge modes: v2 reads the other side only through the k* estimates and runs blind and learning
  for (const mode of ['blind', 'learn']) for (let i = 0; i < 3; i++) run({ players: cp(ctx.PP).concat(martials()), encounters: cp(hard.encounters) }, { seed: 400 + i, know: { party: mode, foes: mode }, morale: 'on' });
  check(err === 0, `${err} v2 days threw`);

  section('AI v2 (casters)');
  // who counts as a caster
  const kinds = Object.fromEntries(ctx.CB.map(c => [c.name, Tac.casterKind(c)]));
  const ek = pc('Fighter'); ek.ext.spellbook = cp(pc('Wizard').ext.spellbook);
  const mageTpl = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'mage-2014.txt'), 'utf8')).monsters[0];
  mageTpl.id = 'mage'; mageTpl.mode = 'custom'; mageTpl.actions.forEach((a, i) => { a.id = 'mage' + i; }); mageTpl.ext.spellbook.spells.forEach((x, i) => { x.id = 'mages' + i; });
  check(['Wizard', 'Sorcerer', 'Warlock', 'Cleric', 'Druid', 'Bard'].every(n => kinds[n] === 'full') && ['Paladin', 'Ranger', 'Artificer'].every(n => kinds[n] === 'half') &&
    ['Fighter', 'Rogue', 'Monk', 'Barbarian'].every(n => kinds[n] === 'none') && Tac.casterKind(ek) === 'third' && Tac.casterKind(mageTpl) === 'full' &&
    Tac.casterKind(Object.assign(cp(ek), { ext: Object.assign({}, ek.ext, { casterKind: 'full' }) })) === 'full', `caster kinds (${JSON.stringify(kinds)})`);
  // full casters, half casters and martials in one fight; a spellbook monster on v2 too
  const actedBy = new Set();
  let MS = null;
  for (let i = 0; i < 4; i++) {
    const mix = run({ players: ['Fighter', 'Wizard', 'Cleric', 'Paladin', 'Ranger'].map(pc), encounters: [{ monsters: [Object.assign(cp(mageTpl), { count: 2 }), srd('Guard', 3)] }] }, { seed: 3 + i, record: true, _keep: true });
    MS = mix._sim;
    for (const r of mix) for (const e of r.events) if (['attack', 'save', 'heal', 'buff', 'aoe'].includes(e.kind)) { const u = MS.units.find(x => x.uid === e.uid); if (u) actedBy.add(u.name.replace(/ \d+$/, '')); }
  }
  const unit = n => MS.units.find(u => u.name === n);
  check(MS && ['Fighter', 'Wizard', 'Cleric'].every(n => unit(n).v2P) && ['Paladin', 'Ranger'].every(n => unit(n).v2P) && unit('Mage 1').v2P,
    'full casters, half casters and a spellbook monster all have the AI profile in one fight');
  check(['Wizard', 'Cleric', 'Paladin', 'Ranger', 'Mage'].every(n => actedBy.has(n)), `they all act (${[...actedBy].join(', ')})`);

  // spend honours the slot level v2 picked; without it, the lowest free slot (the old rule)
  const wz = Tac.expandTeam([pc('Wizard')], 'party', true)[0], mm = wz.actions.find(a => /Magic Missile/.test(a.name));
  const sim0 = new Tac.Sim({ seed: 1 });
  wz.castAt = 3; sim0.spend(wz, mm);
  const at3 = wz.slots.join(','), lvl3 = wz.castLevel;
  sim0.spend(wz, mm);
  check(at3 === '4,3,1,0,0,0,0,0,0' && lvl3 === 3 && wz.slots.join(',') === '3,3,1,0,0,0,0,0,0' && !wz.castAt, `a chosen slot level is spent, then the default again (${at3} → ${wz.slots.join(',')})`);
  // Legendary Resistance as each side knows it
  const gl = srd('Gladiator'); gl.ext.legendaryResistance = 3;
  const kS = new Tac.Sim({ seed: 1, know: { party: 'blind' } });
  const lrBoss = Tac.expandTeam([gl], 'foes', false)[0], hero = Tac.expandTeam([pc('Wizard')], 'party', true)[0];
  const blind0 = kS.kLegRes(hero, lrBoss); lrBoss.legSeen = 1; lrBoss.uses.set('__legres', 2);
  check(new Tac.Sim({ seed: 1 }).kLegRes(hero, lrBoss) === 2 && blind0 === 0 && kS.kLegRes(hero, lrBoss) === 2, 'kLegRes: the real count in open mode; unseen, then counted down once used, when blind');
  // step 2.9: no guess from size. A Huge unknown has none as far as blind and learn can tell; one use seen means the usual three less the uses seen
  // (learn remembers it for the kind)
  const dr = srd('Adult Red Dragon'); dr.ext.legendaryResistance = 3;
  const bigFoe = Tac.expandTeam([dr], 'foes', false)[0], bigFoe2 = Tac.expandTeam([dr], 'foes', false)[0];
  const lS = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false }), g0 = kS.kLegRes(hero, bigFoe), l0 = lS.kLegRes(hero, bigFoe);
  bigFoe.legSeen = 1; lS.kind('party', bigFoe).legRes = 1;
  check(g0 === 0 && l0 === 0 && kS.kLegRes(hero, bigFoe) === 2 && lS.kLegRes(hero, bigFoe) === 2 && lS.kLegRes(hero, bigFoe2) === 3 && new Tac.Sim({ seed: 1 }).kLegRes(hero, bigFoe) === 3,
    `kLegRes: a Huge unknown is not assumed to have any (${g0}, ${l0}); after a use, 3 less the uses seen; open reads the real count`);
  // step 2.7: a boss's HP in learn mode starts from a boss prior and gives way to what was seen; immunities are known when open or once seen
  {
    const lS2 = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false }), bS = new Tac.Sim({ seed: 1, know: { party: 'blind' } });
    const dr2 = Tac.expandTeam([srd('Adult Red Dragon')], 'foes', false)[0];
    const h0 = lS2.kBossHp(hero, dr2), flat = lS2.kHp(hero, dr2), blindHp = bS.kBossHp(hero, dr2), blindFlat = bS.kHp(hero, dr2);
    dr2.visLost = 150; lS2.kind('party', dr2).hpLo = 151;
    const h1 = lS2.kBossHp(hero, dr2);
    check(h0 > flat && h0 === 225 && blindHp === blindFlat && h1 < h0 && h1 > 120, `kBossHp: learn starts from the boss prior (${h0} vs flat ${flat}), blind keeps the flat one, damage seen brings it down (${Math.round(h1)})`);
    dr2.condImmune = ['paralyzed'];
    const im = [new Tac.Sim({ seed: 1 }).kImmune(hero, dr2, 'Paralyzed'), bS.kImmune(hero, dr2, 'Paralyzed'), lS2.kImmune(hero, dr2, 'Paralyzed')];
    dr2.seenImmune = ['paralyzed'];
    check(im[0] === true && im[1] === false && im[2] === false && lS2.kImmune(hero, dr2, 'Paralyzed') === true, 'kImmune: the sheet when open, nothing when blind, learned once seen');
  }
  // bloodied is a disclosure, and the threat estimate reads strength from what it sees (docs/ai-v2.md)
  {
    const keen = (extra) => { const S = new Tac.Sim(Object.assign({ seed: 1, know: { party: 'learn' }, threat: true }, extra)); S.ev = (kind, text) => { S.events.push({ kind, text }); }; return S; };
    const foeWith = (hp, count) => { const m = srd('Ogre'); m.hp = hp; m.count = count || 1; return Tac.expandTeam([m], 'foes', false); };
    const pc1 = () => Tac.expandTeam([srd('Ogre')], 'party', true)[0];
    const said = (S, re) => S.events.filter(e => re.test(e.text || '')).length;
    {
      const S = keen(), me = pc1(), [t] = foeWith(100); S.units = [me, t];
      const k = S.kind('party', t);
      S.damage(me, t, 30, { attack: true });
      check(!t.bloodied && k.hpLo === 61 && k.hpHi === Infinity && t.netLost === 30, `not bloodied after 30 net damage: max > 60 (floor ${k.hpLo})`);
      S.damage(me, t, 20, { attack: true });
      check(t.hp === 50 && t.bloodied && k.hpHi === 100 && k.hpLo === 61 && said(S, /is bloodied/) === 1, `exactly half is bloodied and told: max <= 100, range ${k.hpLo}-${k.hpHi}`);
      S.heal(t, t, 20);
      check(!t.bloodied && t.netLost === 30 && said(S, /no longer bloodied/) === 1, 'healing above half removes the flag, the party is told, and net damage falls by the healing seen');
      S.damage(me, t, 25, { attack: true });
      check(t.bloodied && t.netLost === 55 && k.hpHi === 100 && k.hpLo === 61, `bloodied again after 55 net: the bounds stand (${k.hpLo}-${k.hpHi})`);
    }
    {
      const S = keen(), me = pc1(), [t] = foeWith(97); S.units = [me, t];
      const k = S.kind('party', t);
      S.damage(me, t, 150, { attack: true });
      const vals = Object.keys(k).filter(x => typeof k[x] === 'number').map(x => k[x]);
      check(k.hpHi === 150 && t.dead && vals.indexOf(97) < 0 && JSON.stringify(k).indexOf('97') < 0, `an overkill bounds max by the hit as rolled (<= ${k.hpHi}); the record holds no true HP`);
    }
    // the same with the bloodied reading alone
    {
      const S = keen({ threat: 'bounds' }), me = pc1(), [t] = foeWith(100); S.units = [me, t];
      const k = S.kind('party', t);
      S.damage(me, t, 50, { attack: true });
      check(t.hp === 50 && t.bloodied && k.hpHi === 100 && k.hpLo === 51 && said(S, /is bloodied/) === 1, `exactly half reads as bloodied: max ${k.hpLo}-${k.hpHi}`);
      S.heal(t, t, 1);
      check(!t.bloodied && t.netLost === 49 && said(S, /no longer bloodied/) === 1 && k.hpHi === 100 && k.hpLo === 99, `one point healed above half and the flag leaves: max ${k.hpLo}-${k.hpHi}`);
      const C = keen({ threat: undefined }), [c] = foeWith(97), me2 = pc1(), kc = C.kind('party', c); C.units = [me2, c];
      C.damage(me2, c, 60, { attack: true });
      const noTrue = () => Object.keys(kc).every(x => kc[x] !== 97) && JSON.stringify(kc).indexOf('97') < 0;
      check(c.bloodied && noTrue(), 'the record holds no true HP while it stands');
      C.damage(me2, c, 60, { attack: true });
      check(c.dead && kc.hpHi === 120 && noTrue() && C.kMax(me2, c) !== 97, `a kill bounds max by the hits as rolled (<= ${kc.hpHi}), not the true 97 (reads ${Math.round(C.kMax(me2, c))})`);
      const O = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false }), [o] = foeWith(97), me3 = pc1(); O.units = [me3, o];
      O.damage(me3, o, 150, { attack: true });
      check(O.kind('party', o).hpHi === 97, 'threat: false keeps the classic reading (it writes the exact maximum on a kill)');
    }
    {
      const S = keen(), me = pc1(), [t] = foeWith(300); S.units = [me, t];
      const low = S.kMax(me, t), ac0 = S.kAc(me, t), k = S.kind('party', t), c0 = S.threat('party', t).th;
      S.damage(me, t, 140, { attack: true });
      const kept = S.kMax(me, t), th1 = k.th;
      S.damage(me, t, 20, { attack: true });
      check(c0 > 0 && low < 281 && kept >= 281 && th1 > c0 && S.kAc(me, t) > ac0, `140 damage and not bloodied moves the score itself: CR ${c0.toFixed(1)} → ${th1.toFixed(1)}, HP ${Math.round(low)} → ${Math.round(kept)}, AC too`);
      check(S.kBossHp(me, t) === S.kHp(me, t), 'the size-based boss prior is gone from learn on v2');
      const est = S.kMax(me, t); check(t.bloodied && est > 280 && est <= 320 && S.kHp(me, t) <= est * 0.45, `the bloodied moment pins it: max ${Math.round(est)} (true 300), under half left`);
    }
    {
      const lone = keen(), me = pc1(), one = foeWith(50), many = foeWith(50, 8), S8 = keen();
      lone.units = [me].concat(one); S8.units = [me].concat(many);
      const a = lone.threat('party', one[0]).thPrior, b = S8.threat('party', many[0]).thPrior;
      check(a > b, `the prior shares the party's level out over the enemies (CR ${a.toFixed(1)} alone, ${b.toFixed(1)} of 8)`);
      const S16 = keen(), many16 = foeWith(50, 16); S16.units = [me].concat(many16);
      const c16 = S16.threat('party', many16[0]).thPrior;
      check(c16 < 0.5, `in a crowd the budget buys weaker creatures: 16 enemies read about CR ${c16.toFixed(2)}, not the CR 1 a plain share gives`);
      const v = keen(); const m2 = foeWith(100), u2 = pc1(); v.units = [u2].concat(m2);
      v.learnAtk(m2[0], u2, 15, true, true); v.learnDc(m2[0], u2, 19); const ks = v.threat('party', m2[0]);
      check(ks.dc === 19 && ks.atk.length === 1 && ks.th > ks.thPrior, 'an announced high save DC raises the score');
    }
    {
      const lv = new Tac.Sim({ seed: 1, know: { party: 'learn' } }), bl = new Tac.Sim({ seed: 1, know: { party: 'blind' }, threat: true }), bd = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: 'bounds' }), off = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false });
      check(lv.keen('party') && lv.threatOn('party') && !bl.keen('party') && !new Tac.Sim({ seed: 1, threat: true }).keen('party') && bd.keen('party') && !bd.threatOn('party') && !off.keen('party'), 'the threat estimate is the default for learn only: not blind, not open; threat: bounds is the bloodied reading alone, false the classic reading');
      const S = keen({ know: { party: 'open', foes: 'learn' } }), me = pc1(), [t] = foeWith(60); me.maxHp = 80; me.hp = 80; me.startFull = true; S.units = [me, t];
      S.damage(t, me, 45, { attack: true });
      const k = S.kind('foes', me);
      check(me.bloodied && k.hpHi === 90 && k.hpLo === 46 && !S.threatOn('foes') && S.keen('foes'), 'the same flag and bounds for a foe side that learns; it keeps its size priors');
    }
  }

  // control into Legendary Resistance is priced by the uses left; the burn plan is open mode's alone (docs/ai-v2.md)
  {
    const holdWizard = () => { const u = Tac.expandTeam([pc('Wizard')], 'party', true)[0]; return u; };
    const S = new Tac.Sim({ seed: 1 }), me = holdWizard(), m = srd('Ogre'); m.ext.legendaryResistance = 3;
    const [t] = Tac.expandTeam([m], 'foes', false); S.units = [me, t]; me.onBoard = t.onBoard = true; S.v2Setup(me);
    const a = me.actions.find(x => x.type === 'debuff' && x.buff && x.buff.condition === 'Paralyzed');
    const ctx = S.v2Ctx(me, 30), full = S.v2Control(me, a, t, ctx, true), at = n => { t.uses.set('__legres', n); ctx.burn = null; return S.v2Control(me, a, t, ctx); };
    const v3 = at(3), v2 = at(2), v1 = at(1), v0 = at(0);
    check(v3 < v2 && v2 < v1 && v1 < full && Math.abs(v0 - full) < 1e-6, `control into LR is worth more as uses run out (3: ${v3.toFixed(1)}, 2: ${v2.toFixed(1)}, 1: ${v1.toFixed(1)}, none: ${v0.toFixed(1)})`);
    const cast = know => { const L = new Tac.Sim({ seed: 1, know: { party: know } }), w = holdWizard(), [b] = Tac.expandTeam([m], 'foes', false); L.units = [w, b]; w.onBoard = b.onBoard = true; L.v2Setup(w); b.legSeen = 1; L.kind('party', b).legRes = 1; return L.v2Burn(w, L.v2Ctx(w, 30)); };
    check(cast('learn') === null && cast('blind') === null, 'no burn plan in learn or blind, even once Legendary Resistance has been seen');
  }

  // burn the dragon's Legendary Resistance or race its HP (docs/ai-v2.md): the plan follows the numbers
  {
    const dragon = (lr, wis) => { const d = srd('Adult Red Dragon'); d.ext.legendaryResistance = lr; d.ext.fly = 0; d.ext.saves = Object.assign({}, d.ext.saves, wis === 'all' ? { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 } : { wis }); d.actions.forEach(a => { if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.35)); }); return d; };
    const party = () => {
      const w = pc('Wizard'), hm = cp(w.ext.spellbook.spells.find(s => s.name === 'Hold Person')), c = pc('Cleric'), cmd = cp(pc('Paladin').ext.spellbook.spells.find(s => s.name === 'Command'));
      hm.name = 'Hold Monster'; hm.level = 5; hm.id = 'hm'; delete hm.ext.targetTypes; w.ext.spellbook.spells.push(hm); w.ext.spellbook.slots[4] = 1;
      cmd.id = 'cmd'; c.ext.spellbook.spells.push(cmd);
      return [pc('Fighter'), pc('Barbarian'), w, c];
    };
    const tally = (boss, bias) => {
      const t = { burn: 0, race: 0, lr: 0, n: 6 };
      for (let i = 0; i < t.n; i++) {
        const pl = party(); if (bias !== undefined) pl.forEach(p => { p.ext.aiProfile = { burn: { bias } }; });
        for (const r of run({ players: pl, encounters: [{ monsters: [boss()] }] }, { seed: 900 + i * 13, record: true })) {
          if (r.events.some(e => e.kind === 'intent' && /wants the party to burn/.test(e.text))) t.burn++;
          if (r.events.some(e => e.kind === 'intent' && /reckons the party should race/.test(e.text))) t.race++;
          t.lr += r.events.filter(e => /uses Legendary Resistance/.test(e.text || '')).length;
        }
      }
      return t;
    };
    const weak = tally(() => dragon(3, -1)), tough = tally(() => dragon(3, 'all')), off = tally(() => dragon(3, -1), 0), forced = tally(() => dragon(3, -1), 30);
    // (the dragon plays its boss tier now, and a fight sometimes ends before the plan is spoken or the dragon needs a resistance: a day short is allowed)
    check(weak.burn >= 3 && weak.lr >= weak.n * 0.3, `a dragon with a poor Wisdom save: the party plans a burn (${weak.burn}/${weak.n} days) and burns Legendary Resistance (${weak.lr} uses)`);
    check(tough.burn === 0 && tough.race >= tough.n - 1 && tough.lr === 0, `high saves all round: it races, nothing is burned (${JSON.stringify(tough)})`);
    check(off.burn === 0 && off.lr < forced.lr, `burn.bias 0 never plans a burn (${off.lr} uses against ${forced.lr} when forced)`);
  }
  // learning monsters read a hero's damage per turn it touched them, from a hero's prior (docs/ai-v2.md "Smarter monsters in learn")
  {
    const S = new Tac.Sim({ seed: 1, know: { party: 'open', foes: 'learn' } }), B = new Tac.Sim({ seed: 1, know: { party: 'open', foes: 'blind' } });
    const [ogre] = Tac.expandTeam([srd('Ogre')], 'foes', false), [hero] = Tac.expandTeam([srd('Ogre')], 'party', true);
    S.units = B.units = [ogre, hero];
    ogre.v2P = Tac.TIER_PROFILES.cunning; hero.v2P = Tac.AI_BASE;
    const pc = Tac.AI_BASE.threat.pc;
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    check(near(S.kDpr(ogre, hero), pc.dpr) && S.kMax(ogre, hero) === pc.hp && B.kMax(ogre, hero) === 70 && near(B.kDpr(ogre, hero), 16),
      `before anything is seen a learning monster reads a hero by the roster (${pc.hp} HP, ${pc.dpr} a round); blind keeps its size (70, 16)`);
    hero.fightTurns = 3; ogre.fightTurns = 1; S.damage(hero, ogre, 20, { attack: true });
    hero.fightTurns = 4; S.damage(hero, ogre, 1, { attack: true }); S.damage(hero, ogre, 1, { attack: true });
    const per = S.kDpr(ogre, hero), want = (22 + pc.dpr * 1.5) / (2 + 1.5);
    check(hero.hostTurns === 2 && Math.abs(per - want) < 1e-9, `4 turns, 2 of them touching it: 22 damage reads ${per.toFixed(1)} a round, not ${((22 + pc.dpr * 1.5) / 5.5).toFixed(1)}`);
    const flat = Object.assign({}, Tac.TIER_PROFILES.cunning, { w: Object.assign({}, Tac.TIER_PROFILES.cunning.w, { dprActive: 0 }) }); ogre.v2P = flat;
    check(Math.abs(S.kDpr(ogre, hero) - (22 + pc.dpr * 1.5) / 5.5) < 1e-9, 'w.dprActive 0 reads per turn of the fight (the party\'s dprActivePC is 0)');
    // step 2: a hero that has shown no area attack may hold one; the guess halves each turn it fights without one, and blind keeps none
    ogre.v2P = Tac.TIER_PROFILES.cunning;
    const A = Tac.AI_BASE.threat.pcArea, [h2] = Tac.expandTeam([srd('Ogre')], 'party', true); S.units.push(h2);
    const a0 = S.kAreasNext(ogre, h2), a2 = S.kAreasNext(ogre, hero);
    check(a0.length === 1 && near(a0[0].ready, A.share) && a2.length === 1 && near(a2[0].ready, A.share * A.fade * A.fade) && B.kAreasNext(ogre, h2).length === 0,
      `an unseen hero reads as ${A.share} likely to hold a ${A.size}-ft area, ${a2.length && a2[0].ready.toFixed(2)} after two turns without one; blind: none`);
    S.learnAction(h2, { id: 'fb', name: 'Fireball', type: 'atk', actionSlot: 0, useSaves: true, dpr: '8d6', _range: 150, ext: { area: { shape: 'sphere', size: 20 } } });
    const a3 = S.kAreasNext(ogre, h2);
    check(a3.length === 1 && a3[0].id === 'fb', 'the first area it shows replaces the guess');
  }

  // caster-heavy days on v2: the same rule checks as above, slots never below zero, little friendly fire, sane odds
  const cday = () => ({ players: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer', 'Bard', 'Druid', 'Warlock'].map(pc),
    encounters: [{ monsters: [srd('Goblin Warrior', 8)] }, { monsters: [srd('Ogre', 2), srd('Bandit', 3)], shortRest: true }, { monsters: [Object.assign(cp(mageTpl), { count: 2 }), srd('Guard', 3)] }] });
  for (const layout of [null, walled]) {
    const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 }, runs = [];
    let negSlots = 0, ff = 0, days = 0;
    for (let i = 0; i < 12; i++) {
      const res = run(cday(), { seed: 700 + i * 7919, record: true, layouts: layout ? { 0: layout, 1: layout, 2: layout } : undefined });
      runs.push({ seed: 700 + i * 7919, res }); days++;
      for (const r of res) {
        scanRules(r, layout, acc);
        for (const e of r.events) {
          for (const k in e.state || {}) if (e.state[k].slots && /(^|\s)-/.test(e.state[k].slots)) negSlots++;
          const m = e.kind === 'aoe' && r.units.some(u => u.uid === e.uid && u.team === 'party') && /\((\d+) of them on its own side\)/.exec(e.text);
          if (m) ff += +m[1];
        }
      }
    }
    const Sx = Tac.summarize(cday(), runs, {});
    check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `casters on v2, ${layout ? 'walled map' : 'open field'}: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides`);
    check(negSlots === 0, `${negSlots} negative slot counts`);
    check(ff <= days * 0.5, `friendly fire from area spells stays rare (${ff} allies caught in ${days} days)`);
    check(Sx.encounters.every(e => e.winRate >= 0 && e.winRate <= 1 && e.anyDeath >= 0 && e.anyDeath <= 1), 'caster odds are probabilities');
  }

  // what the caster terms are for (tests/ai-compare.js has the scenario tables)
  let fodder = 0, lr = 0, stacked = 0, dropped = 0, fire = 0, hold = 0, misty = 0;
  const walkR = (r, fn) => { let prev = {}; for (const e of r.events) { const cur = Object.assign({}, prev); for (const k in e.state || {}) cur[k] = Object.assign({}, prev[k] || {}, e.state[k]); fn(e, prev); prev = cur; } };
  for (let i = 0; i < 8; i++) {
    // an easy opener before ogres: the 2nd-level and higher slots wait, the cantrips do the work
    const d1 = run({ players: ['Fighter', 'Wizard', 'Cleric', 'Bard'].map(pc), encounters: [{ monsters: [srd('Goblin Warrior', 3)] }, { monsters: [srd('Ogre', 2)] }] }, { seed: 40 + i * 7919, record: true });
    if (d1[0]) fodder += d1[0].events.filter(e => e.kind !== 'intent' && /^(Wizard|Cleric|Bard) (→ [^:]*: [^,]*\(L[2-9]\)|unleashes [^,]*\(L[2-9]\))/.test(e.text || '')).length;
    if (d1[0] && d1[0].events.some(e => e.kind === 'intent' && /holds its spell slots/.test(e.text))) hold++;
    // a boss with Legendary Resistance and a good Wisdom save: no Hold Person into it
    const g2 = srd('Gladiator'); g2.ext.legendaryResistance = 3;
    const d2 = run({ players: ['Fighter', 'Wizard', 'Cleric', 'Bard'].map(pc), encounters: [{ monsters: [g2, srd('Bandit', 2)] }] }, { seed: 50 + i * 7919, record: true });
    // (a control spell is a save with no damage: "— affected" / "— saved"; damage saves can burn a use too, and that's fine)
    if (d2[0]) walkR(d2[0], (e, prev) => { if (e.kind === 'save' && /^(Wizard|Cleric|Bard) → Gladiator[^:]*: .*, DC \d+ \w+ — (auto-fails, )?(affected|saved)/.test(e.text) && !/damage/.test(e.text) && prev[e.target] && /^[1-9]/.test(prev[e.target].legRes || '')) lr++; });
    // a Bard and a Cleric against four ogres: the pattern is kept, nothing is stacked on a disabled ogre
    const d3 = run({ players: ['Cleric', 'Bard', 'Barbarian', 'Fighter'].map(pc), encounters: [{ monsters: [srd('Ogre', 4)] }] }, { seed: 60 + i * 7919, record: true });
    if (d3[0]) walkR(d3[0], (e, prev) => {
      if (e.kind === 'effect' && /snaps out of it/.test(e.text) && e.uid && prev[e.uid]) prev[e.uid].conds = [];   // that line carries no state of its own
      if (e.kind === 'save' && /^(Bard|Cleric) → Ogre[^:]*: [^,]*, DC \d+ \w+ — (affected|saved)/.test(e.text) && prev[e.target] && (prev[e.target].conds || []).some(c => INCAP.includes(c))) stacked++;
      const held = e.uid && prev[e.uid] && prev[e.uid].conc, now = e.uid && e.state && e.state[e.uid] && e.state[e.uid].conc;
      if (held === 'Hypnotic Pattern' && now && now !== held && Object.keys(prev).some(k => prev[k].hp > 0 && (prev[k].buffs || []).some(b => /Hypnotic Pattern/.test(b[0])))) dropped++;
    });
    // a Sorcerer with Fireball against a crowd says what it's doing
    const d4 = run({ players: ['Fighter', 'Sorcerer'].map(pc), encounters: [{ monsters: [srd('Goblin Warrior', 8)] }] }, { seed: 70 + i * 7919, record: true });
    if (d4[0] && d4[0].events.some(e => e.kind === 'intent' && /^Sorcerer casts (Fireball|Lightning Bolt) to catch [2-9]/.test(e.text))) fire++;
    // a Wizard with cantrips and Misty Step, between two slow Basilisks: walking off provokes, Disengage costs its action
    const wm = pc('Wizard'); wm.ext.spellbook.spells = wm.ext.spellbook.spells.filter(x => !x.level || /Misty/.test(x.name));
    const bas = srd('Basilisk', 2), mpos = { 'party|c5-wizard|0': { x: 10, y: 8 }, 'party|c5-fighter|0': { x: 3, y: 8 } };
    mpos['foes|' + bas.id + '|0'] = { x: 11, y: 8 }; mpos['foes|' + bas.id + '|1'] = { x: 9, y: 8 };
    const d5 = run({ players: [wm, pc('Fighter')], encounters: [{ monsters: [bas] }] }, { seed: 80 + i * 7919, record: true, layouts: { 0: { positions: mpos } } });
    if (d5[0] && d5[0].events.some(e => e.kind === 'move' && /^Wizard teleports/.test(e.text))) misty++;
  }
  check(fodder <= 1, `v2 keeps 2nd-level and higher slots off a trivial opener (${fodder} such casts in 8 days)`);
  check(hold >= 4, `…and says it is holding them (${hold} of 8 days)`);
  check(lr <= 1, `v2 doesn't throw save-or-suck into Legendary Resistance (${lr} control spells at the boss in 8 days)`);
  check(stacked <= 1 && dropped <= 1, `v2 keeps a working Hypnotic Pattern and doesn't stack control on a disabled ogre (${dropped} dropped, ${stacked} stacked in 8 days)`);
  check(fire >= 6, `a Sorcerer explains its Fireball against a crowd (${fire} of 8 days)`);
  check(misty >= 5, `a Wizard caught in melee teleports out with Misty Step (${misty} of 8 days)`);
  check(['controller', 'artillery', 'support'].every(k => Tac.AI_PROFILES[k]) && Tac.AI_PROFILES.berserker.w.risk === 0.1 && Tac.AI_PROFILES.balanced.pacing.slot > 0, 'caster presets, and the martial ones unchanged');
  check(err === 0, `${err} v2 days threw`);
}
} // part ai2
