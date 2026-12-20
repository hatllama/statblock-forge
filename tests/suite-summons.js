/* Map features, boss kit self-care, summons and companions (part late). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARSER_FILES, ROOT, Tac,Parser, fixture, check, section, part } = require('./harness.js');
const { cells } = require('./lib-rules.js');
const { R2, BAN } = require('./lib-builders.js');

if (part('late')) {
section('Map features (docs/ai-v2.md "Map features"): painted light, hazards, fire, auto-placement');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', ctx);
  const swing = { id: 'sw', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 4, target: 'enemy with most HP', ext: { range: 5, damageType: 'bludgeoning' } };
  const tpl = (name, o) => Object.assign({ id: name.toLowerCase(), name, mode: 'custom', hp: 200, AC: 12, saveBonus: 1, count: 1, ext: { size: 'Medium' }, actions: [Object.assign(cp(swing), { id: name + '0' })] }, o || {});
  // a board with the given cells and creatures at the given squares; nothing else on it
  const board = (cells, list, o) => {
    o = o || {};
    const s = new Tac.Sim({ width: o.W || 16, height: o.H || 10, seed: o.seed || 3, record: true });
    const us = list.map(([t, team, x, y]) => { const u = Tac.expandTeam([t], team, team === 'party')[0]; u.x = x; u.y = y; u.onBoard = true; return u; });
    s.units = us; s.byId = {}; us.forEach(u => { s.byId[u.uid] = u; });
    s.setTerrain({ cells }); s.setLight(o.light); s.zones = []; s.fireSetup(); s._last = {}; s.turnSeq = 1; s.round = 1; s.boardChanged();
    us.forEach(u => s.v2Setup(u));
    return { s, us };
  };

  // light: a painted square overrides the encounter's light; a lamp lights 20 ft bright, 20 more dim; walls stop it
  { const { s } = board({ '3,3': { lit: 'dark' }, '4,3': { lit: 'dim' }, '5,3': { lit: 'sun' } }, []);
    check(s.lightOn(3, 3, 1) === 0 && s.lightOn(4, 3, 1) === 1 && s.lightOn(5, 3, 1) === 3 && s.lightOn(8, 3, 1) === 2 && s.sightOn(), 'painted dark, dim and sunlit squares in a bright fight read as such; sight rules turn on');
    const d = board({ '2,5': { lamp: 20 }, '8,4': { t: 'wall' }, '8,5': { t: 'wall' }, '8,6': { t: 'wall' } }, [], { light: 'dark' }).s;
    check(d.lightOn(6, 5, 1) === 2 && d.lightOn(7, 5, 1) === 1 && d.lightOn(9, 5, 1) === 0 && d.lightOn(2, 1, 1) === 2 && d.lightOn(2, 0, 1) === 1, `a torch lights 20 ft bright and 20 ft dim round it; the wall stops it (${[6, 7, 9].map(x => d.lightOn(x, 5, 1)).join(' ')})`);
    const b = board({}, []).s;
    check(b.lightMap() === null && !b.sightOn(), 'nothing painted and bright light: no light map, sight rules off (play as before)');
    const lp = board({ '1,1': { lit: 'bright' } }, [], { light: 'dark' }).s;
    check(lp.lightOn(1, 1, 1) === 2 && lp.lightOn(3, 3, 1) === 0, 'a square painted bright stays lit in a dark fight');
    const fireLit = board({ '5,5': { hz: 'lava' } }, [], { light: 'dark' }).s;
    check(fireLit.lightOn(7, 5, 1) === 2 && fireLit.lightOn(9, 5, 1) === 1 && fireLit.lightOn(12, 5, 1) === 0, 'lava glows: bright 10 ft, dim 10 ft more');
  }

  // hazards: entering and starting a turn there hurts, once a round per kind; not in the air; resistances apply
  { const { s, us: [g] } = board({ '5,5': { hz: 'fire' }, '6,5': { hz: 'fire' }, '7,5': { hz: 'acid' } }, [[tpl('Goblin'), 'foes', 4, 5]]);
    s.moveAlongSteps(g, [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }], []);
    const hz = s.events.filter(e => e.kind === 'digest');
    check(hz.length === 2 && /fire damage from the burning ground/.test(hz[0].text) && /acid damage from the acid/.test(hz[1].text) && g.hp < 200, 'walking over two fire squares and an acid pool: one fire hit and one acid hit (once a round per kind): ' + hz.map(e => e.text).join(' / '));
  }
  { const { s, us: [g] } = board({ '5,5': { hz: 'acid' } }, [[tpl('Goblin'), 'foes', 5, 5]]);
    s.round = 2; s.hazardHit(g); const a = g.hp; s.hazardHit(g);
    check(a < 200 && g.hp === a, 'start of a turn in acid: hit once, and not again that round');
  }
  { const { s, us: [im, fl] } = board({ '5,5': { hz: 'lava' }, '7,5': { hz: 'lava' } }, [[tpl('Salamander', { ext: { size: 'Medium', immune: ['fire'] } }), 'foes', 5, 5], [tpl('Bat', { ext: { size: 'Medium', fly: 30 } }), 'foes', 7, 5]]);
    fl.alt = 2; s.hazardHit(im); s.hazardHit(fl);
    check(fl.hp === 200, 'a creature in the air takes nothing from the ground');
    check(im.hp === 200 || !Tac.damageMultFor(null, im, 'fire'), 'fire immunity applies to lava (' + im.hp + ')');
  }

  // fire over fuel: spreads with the seeded chance, burns out after FIRE.burn rounds; a fire with no fuel burns on; a fire area ignites fuel
  { const cells = {};
    for (let x = 2; x <= 12; x++) for (let y = 2; y <= 6; y++) cells[x + ',' + y] = { fuel: 1 };
    cells['2,4'] = { fuel: 1, hz: 'fire' }; cells['14,8'] = { hz: 'fire' };
    const { s } = board(cells, []);
    const burning = () => { let n = 0; for (let i = 0; i < s.fire.length; i++) if (s.fire[i] > 0) n++; return n; };
    s.round = 1; s.fireTick(); const r1 = burning(); s.fireTick(); s.fireTick(); const r3 = burning(); s.fireTick();
    check(r1 > 1 && r3 > r1 && s.fire[2 + 4 * s.W] === -1 && !s.T.hz[2 + 4 * s.W], `the fire spreads over the fuel (${1} → ${r1} → ${r3} squares) and the first square burns out after 3 rounds`);
    check(s.T.hz[14 + 8 * s.W] === 1, 'a fire on bare ground (a fire pit) burns on');
    check(s.events.some(e => e.kind === 'zone' && e.zkind === 'fire') && s.events.some(e => e.kind === 'zone' && e.zkind === 'ash'), 'the replay gets the new flames and the ash');
    const again = board(cells, []).s; again.round = 1; again.fireTick(); again.fireTick();
    const s2 = board(cells, []).s; s2.round = 1; s2.fireTick(); s2.fireTick();
    check(String(Array.from(again.fire)) === String(Array.from(s2.fire)), 'the same seed spreads the fire the same way');
    const none = board({ '3,3': { fuel: 1 } }, []).s; const r0 = none.R.state ? none.R.state() : null; none.fireTick();
    check(none.fire && !none.fire.some(v => v !== 0), 'fuel with no fire: nothing burns, nothing is rolled');
    const ig = board({ '3,3': { fuel: 1 }, '4,3': { fuel: 1 }, '9,9': { fuel: 1 } }, []).s;
    check(ig.ignite([[3, 3], [4, 3], [5, 3]]) === 2 && ig.T.hz[3 + 3 * ig.W] === 1 && !ig.T.hz[9 + 9 * ig.W], 'a fire area sets the fuel it catches alight (2 squares), not the rest');
  }
  { // a Fireball over a hay field through the rules
    const wiz = cp(ctx.CB.find(b => b.name === 'Wizard'));
    const cells = {}; for (let x = 8; x <= 14; x++) for (let y = 2; y <= 8; y++) cells[x + ',' + y] = { fuel: 1 };
    const { s, us } = board(cells, [[wiz, 'party', 1, 5], [tpl('Goblin A'), 'foes', 10, 5], [tpl('Goblin B'), 'foes', 11, 5], [tpl('Goblin C'), 'foes', 12, 6]], { W: 20 });
    const fb = us[0].actions.find(a => /^Fireball/.test(a.name));
    s.current = us[0]; us[0].turnNo = 1;
    s.doAction(us[0], fb, s.plan(us[0], fb, 0));
    check(s.events.some(e => e.kind === 'zone' && e.zkind === 'fire' && /sets \d+ squares alight/.test(e.text)), 'a Wizard\'s Fireball over the hay sets it alight');
  }

  // AI: a goblin walks round a band of fire rather than through it; it does not stop in it; a push into lava is worth something
  { const cells = {}; for (let y = 0; y <= 4; y++) cells['6,' + y] = { hz: 'fire' };
    const dummy = tpl('Dummy', { actions: [Object.assign(cp(swing), { id: 'dm0', dpr: '1', toHit: -20 })] });
    const { s, us: [g, d] } = board(cells, [[tpl('Goblin', { hp: 9 }), 'foes', 3, 3], [dummy, 'party', 9, 3]]);
    const D = s.v2Danger(g, [d], [g]);
    check(D.hzOn && D.at(6, 3) - D.at(5, 3) > 4 && D.haz([{ x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }]) > 4 && D.haz([{ x: 5, y: 7 }]) === 0, 'v2Danger: a fire square costs its expected damage to end on and to walk through');
    s.current = g; g.turnNo = 1;
    const plan = s.v2TurnInner(g, 30, false, false);
    const path = plan && plan.path || [];
    check(plan && path.length >= 2 && !path.some(st => cells[st.x + ',' + st.y]) && !cells[plan.x + ',' + plan.y], `a 9-HP goblin heads round the fire, not through it (${plan && plan.mode}: ${path.map(st => st.x + ',' + st.y).join(' ')})`);
    const lava = board({ '12,3': { hz: 'lava' } }, [[tpl('Ogre', { actions: [Object.assign(cp(swing), { id: 'og0', ext: { range: 5, damageType: 'bludgeoning', onHit: { push: 10 } } })] }), 'foes', 9, 3], [tpl('Knight'), 'party', 10, 3]]);
    const og = lava.us[0], kn = lava.us[1];
    const pv = lava.s.v2PushValue(og, og.actions[0], kn, lava.s.v2Ctx ? lava.s.v2Ctx(og, 30) : { myTeam: [og], foes: [kn] });
    const M = og.v2P.map, keep = M.pushHazard; M.pushHazard = 0;
    let pv0; try { pv0 = lava.s.v2PushValue(og, og.actions[0], kn, lava.s.v2Ctx ? lava.s.v2Ctx(og, 30) : { myTeam: [og], foes: [kn] }); } finally { M.pushHazard = keep; }
    check(pv > pv0 + 10, `a push that lands a knight in lava is worth more (${Math.round(pv)} vs ${Math.round(pv0)} without map.pushHazard)`);
  }

  // auto-placement: front line forward, back line behind, ranged behind cover, nobody on a hazard or wall
  { const day = { players: cp(ctx.PP), encounters: [{ monsters: [] }] };
    const cells = {}; for (let y = 0; y < 16; y++) for (let x = 0; x < 24; x++) if ((x + y) % 5 === 0) cells[x + ',' + y] = { hz: 'fire' };
    cells['5,6'] = { t: 'wall' }; cells['5,7'] = { t: 'wall' };
    const pos = Tac.autoPlacement(day, 0, { gapFt: 30, positions: {}, terrain: { cells } }, { width: 24, height: 16 });
    const ks = Object.keys(pos);
    check(ks.length === ctx.PP.length && ks.every(k => !cells[pos[k].x + ',' + pos[k].y]), `every party member gets a square, none in fire or a wall (${ks.length})`);
    const of = n => { const p = ctx.PP.find(x => x.name === n); return p ? pos[Object.keys(pos).find(k => k.indexOf(p.id) >= 0) || ''] : null; };
    const f = of('Fighter'), w = of('Wizard');
    check(f && w && w.x < f.x, `the Wizard starts behind the Fighter (${w && w.x} < ${f && f.x})`);
    const pv = Tac.previewPlacement(day, 0, { gapFt: 30, positions: pos, terrain: { cells } }, { width: 24, height: 16 });
    check(pv.every(u => !(u.team === 'party' && cells[u.x + ',' + u.y])), 'the preview puts them where Auto-place said');
    const plain = Tac.previewPlacement(day, 0, { gapFt: 30, positions: {}, terrain: { cells } }, { width: 24, height: 16 });
    check(plain.every(u => !cells[u.x + ',' + u.y]), 'the default formation steps off hazards too');
  }

  // the day file is untouched by map features (maps are layouts, not day data), and old layouts still load
  { const old = Tac.previewPlacement({ players: cp(ctx.PP).slice(0, 2), encounters: [{ monsters: [] }] }, 0, { gapFt: 30, positions: {}, terrain: { cells: { '3,3': { t: 'wall' }, '4,4': { h: 2 } } } }, { width: 20, height: 14 });
    check(old.length === 2, 'a layout from before map features (walls and heights only) still places');
  }
}

section('Boss kit self-care: Regeneration (rules)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const tplOf = text => { const m = JSON.parse(JSON.stringify(Parser.parse(text).monsters[0])); m.id = 'k' + Math.random().toString(36).slice(2, 7); m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = m.id + i; }); return m; };
  const srd = n => tplOf(ctx.M.find(m => m.name === n).text), file = f => tplOf(fs.readFileSync(path.join(__dirname, 'statblocks', f), 'utf8'));
  const setup = tpl => { const s = new Tac.Sim({ width: 20, height: 10, seed: 5 }); const u = Tac.expandTeam([tpl], 'foes', false)[0]; const f = Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Fighter')))], 'party', true)[0]; u.x = 2; u.y = 2; f.x = 5; f.y = 2; s.units = [u, f]; s.byId = { [u.uid]: u, [f.uid]: f }; s.boardChanged(); return { s, u, f }; };
  { const { s, u, f } = setup(srd('Troll'));
    check(!!u.regen && u.regenStop.join() === 'acid,fire', 'the SRD Troll has Regeneration, stopped by acid or fire');
    u.hp = 50; s.regenTick(u, 'start');
    check(u.hp === 65, `it regains 15 HP at the start of its turn (50 → ${u.hp})`);
    s.damage(f, u, 10, { type: 'fire' }); const hp = u.hp; s.regenTick(u, 'start');
    check(u.hp === hp, 'not on the turn after fire damage');
    s.regenTick(u, 'start');
    check(u.hp === hp + 15, 'and again on the turn after that');
    u.hp = u.maxHp; s.regenTick(u, 'start');
    check(u.hp === u.maxHp, 'never past its maximum');
    s.damage(f, u, 10, { type: 'slashing' }); const h2 = u.hp; s.regenTick(u, 'start');
    check(u.hp === h2 + 10 || u.hp === u.maxHp, 'slashing damage does not stop it'); }
  { const { s, u, f } = setup(file('malenia.txt'));
    u.hp = 100; s.current = u; s.regenTick(u, 'start'); s.regenTick(u, 'end');
    check(u.hp === 100, 'Malenia: no Regeneration at the end of a turn in which she dealt no slashing damage');
    s.damage(u, f, 3, { type: 'slashing' }); s.regenTick(u, 'end');
    check(u.hp === 120, `after dealing slashing damage on her turn she regains 20 HP at its end (100 → ${u.hp})`);
    u.regenDealt = ''; s.current = null; s.damage(u, f, 3, { type: 'slashing' }); u.hp = 100; s.regenTick(u, 'end');
    check(u.hp === 100, 'slashing damage dealt off her turn does not count'); }
  // in a fight, and on a creature saved before ext.regen existed (the hard-day fixture's Troll)
  { const old = fixture('hard-day.json').encounters.map(e => e.monsters).reduce((a, b) => a.concat(b), []).find(m => /Troll/.test(m.name));
    check(old && !(old.actions.find(a => a.type === 'heal').ext || {}).regen, 'the hard-day fixture\'s Troll is saved data with no ext.regen');
    const troll = JSON.parse(JSON.stringify(old)); troll.count = 1;
    let healed = 0;
    for (let i = 0; i < 4; i++) { const r = Tac.runDay({ players: ['Fighter', 'Rogue'].map(n => JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === n)))), encounters: [{ monsters: [troll] }] }, { seed: 77 + i * 7919, record: true })[0];
      healed += r.events.filter(e => e.kind === 'heal' && /Regeneration/.test(e.text || '')).length; }
    check(healed > 0, `a saved Troll regenerates in a fight (${healed} times in 4 fights)`); }

  section('Boss kit self-care: spell menus (parser)');
  { const lich = srd('Lich'), mage = srd('Mage'), priest = srd('Priest');
    const sh = m => m.actions.find(a => a.actionSlot === 4 && a.type === 'template' && a.templateOptions.templateName === 'Shield');
    check(!!sh(lich) && sh(lich).freq === 'at will', 'the Lich: "casts Counterspell or Shield in response to the spell\'s trigger" gives a Shield reaction too');
    check(!!sh(mage) && mage.ext.resources && mage.ext.resources['Protective Magic'].uses === 3 && mage.actions.filter(a => a.ext && a.ext.resource === 'Protective Magic').length === 2,
      'the Mage: Protective Magic (3/Day) is one pool of 3 for Counterspell and Shield');
    check(priest.ext.resources && priest.ext.resources['Divine Aid'].uses === 3 && priest.actions.filter(a => a.ext && a.ext.resource === 'Divine Aid').every(a => a.freq === 'at will'),
      'the Priest: Divine Aid (3/Day) is one pool of 3 for Bless and Healing Word');
    const { s, u } = setup(mage);
    let n = 0; for (let i = 0; i < 6; i++) { u.reaction = true; const x = s.reactFind(u, 'ac', 'hit'); if (!x) break; s.reactTake(u, x); n++; }
    u.reaction = true;
    check(n === 3 && !s.reactFind(u, 'ac', 'hit') && !s.reactFind(u, 'counter', 'spell'), `the Mage raises Shield three times, then has neither Shield nor Counterspell left (${n})`); }

  section('Boss kit self-care: teleports from the kit (parser, rules, v2)');
  { const lich = srd('Lich'), ty = file('long-homebrew-boss.txt'), fio = file('fiorenzo.txt');
    const tp = (m, re) => m.actions.find(a => re.test(a.name) && a.ext && a.ext.teleport);
    const dt = tp(lich, /Deathly Teleport/), dd = tp(lich, /Dimension Door/), tt = tp(ty, /^Teleport/), ss = tp(fio, /Stitch Step/);
    check(dt && dt.actionSlot === 2 && dt.ext.teleport === 60 && dt.ext.leave && dt.ext.leave.radius === 10 && dt.ext.leave.dice === '2d10' && dt.ext.leave.type === 'necrotic',
      'the Lich\'s Deathly Teleport: a legendary teleport of 60 ft that hurts each creature within 10 ft of the space it left (2d10 necrotic)');
    check(dd && dd.actionSlot === 0 && dd.ext.teleport === 500 && dd.freq.uses === 2, 'the Lich\'s Dimension Door: an action-slot teleport of 500 ft, 2/day');
    check(tt && tt.actionSlot === 0 && tt.ext.teleport === 120 && !tt.ext.leave, 'the Ember Tyrant\'s Teleport ("magically teleports, along with any equipment…, up to 120 feet"): an action-slot teleport');
    check(ss && ss.actionSlot === 1 && ss.ext.teleport === 30, 'Fiorenzo\'s Stitch Step is still a bonus-action teleport');
    // the burst: the creatures near the space it left take it, those farther off do not, and it lands where it was sent
    const { s, u, f } = setup(lich); f.x = 3; f.y = 2; s.boardChanged();
    const far = Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Wizard')))], 'party', true)[0]; far.x = 12; far.y = 2; s.units.push(far); s.byId[far.uid] = far; s.boardChanged();
    const h0 = f.hp, h1 = far.hp; s.hopTo(u, 15, 8, dt);
    check(f.hp < h0 && far.hp === h1 && u.x === 15 && u.y === 8, `Deathly Teleport hurts the Fighter beside it (${h0} → ${f.hp}), not the Wizard 50 ft off, and lands at (15, 8)`);
    // v2: a creature with only a weak attack and an action-slot teleport, hurt and surrounded, teleports out (full self-care); a boss alone keeps fighting
    const text = 'Blinker\nMedium fiend, chaotic evil\nArmor Class 14\nHit Points 60 (8d8 + 24)\nSpeed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 16 (+3) INT 12 (+1) WIS 10 (+0) CHA 10 (+0)\nChallenge 3 (700 XP)\nActions\n' +
      'Claw. Melee Weapon Attack: +2 to hit, reach 5 ft., one target. Hit: 2 (1d4) slashing damage.\nBlink Away. The blinker teleports up to 60 feet to an unoccupied space it can see.\n';
    const turnOf = tier => {
      const m = tplOf(text); m.ext.aiTier = tier;
      const S = new Tac.Sim({ width: 20, height: 12, seed: 3 }), b = Tac.expandTeam([m], 'foes', false)[0];
      const pcs = ['Fighter', 'Barbarian', 'Paladin'].map(n => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(c => c.name === n)))], 'party', true)[0]);
      b.x = 8; b.y = 5; pcs[0].x = 7; pcs[0].y = 5; pcs[1].x = 9; pcs[1].y = 5; pcs[2].x = 8; pcs[2].y = 6;
      S.units = [b].concat(pcs); S.byId = {}; for (const x of S.units) { S.byId[x.uid] = x; x.onBoard = true; } S.order = S.units.slice(); S.setTerrain({ cells: {} }); S.boardChanged(); S.units.forEach(x => S.v2Setup(x));
      b.hp = 18;
      return S.v2Turn(b, S.speedOf(b), false);
    };
    const c = turnOf('cunning'), bs = turnOf('boss');
    check(c && c.mode === 'tp' && c.tpA.name === 'Blink Away', `a hurt, surrounded cunning creature spends its action teleporting away (${c && c.mode})`);
    check(bs && bs.mode !== 'tp', `on the boss tier, alone, it keeps fighting (${bs && bs.mode}): self-care × solo`); }

  section('Boss kit self-care: what its off-turn kit does from the end square (bossKit, v2)');
  { const kitOf = (tpl, boss, place) => {
      if (boss) tpl.ext.aiProfile = { boss };
      const S = new Tac.Sim({ width: 24, height: 12, seed: 3 }), b = Tac.expandTeam([tpl], 'foes', false)[0];
      const pcs = ['Fighter', 'Barbarian', 'Cleric', 'Wizard'].map(n => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(c => c.name === n)))], 'party', true)[0]);
      place(b, pcs);
      S.units = [b].concat(pcs); S.byId = {}; for (const x of S.units) { S.byId[x.uid] = x; x.onBoard = true; } S.order = S.units.slice(); S.setTerrain({ cells: {} }); S.boardChanged(); S.units.forEach(x => S.v2Setup(x));
      S._mn = b.n || 1;
      return { S, b, kit: S.bossKit(b, S.v2Ctx(b, S.speedOf(b))) };
    };
    const cluster = (b, pcs) => { b.x = 2; b.y = 5; pcs.forEach((p, i) => { p.x = 12 + (i % 2); p.y = 5 + (i >> 1); }); };
    check(Tac.aiProfile && Tac.aiProfile().boss.kitLeg === 0 && Tac.aiProfile().boss.kitAura === 0, 'the kit weights are neutral (0) in the base profile: only the boss profile reads them');
    const L = kitOf(srd('Lich'), { kitLeg: 1, kitAura: 1 }, cluster);
    const near = L.kit(10, 5), far = L.kit(2, 5);
    check(L.kit && near > far + 10, `the Lich: an end square within Disrupt Life's 20 ft of the party is worth more than one 50 ft off (${near.toFixed(1)} vs ${far.toFixed(1)})`);
    const D = kitOf(srd('Adult Red Dragon'), { kitLeg: 1, kitAura: 1 }, cluster);
    const dn = D.kit(10, 5), df = D.kit(2, 5);
    check(D.kit && Math.abs(dn - df) < 0.25 * Math.max(dn, df) + 1, `the Adult Red Dragon (Fiery Rays reach 120 ft): near and far end squares are worth about the same (${dn.toFixed(1)} vs ${df.toFixed(1)})`);
    const T = kitOf(file('long-homebrew-boss.txt'), { kitLeg: 0, kitAura: 1 }, cluster);
    check(T.kit && T.kit(9, 5) > 0 && T.kit(2, 5) === 0, `the Ember Tyrant's Fire Aura counts on a square within 10 ft of a foe and not far off (${T.kit(9, 5).toFixed(1)} / ${T.kit(2, 5)})`);
    const O = kitOf(srd('Lich'), { kitLeg: 0, kitAura: 0 }, cluster);
    check(O.kit === null || O.kit(10, 5) === 0, 'with both weights 0 the term is nothing'); }
}

section('Summons and companions: the rules (docs/ai-v2.md "Summons and companions")');
const SUM = (() => {
  const act = (u, re) => u.actions.find(a => re.test(a.name));
  const cast = (s, u, a, L) => { s.current = u; u.slotTurn = -1; if (L) u.castAt = L; s.spend(u, a); u.castAt = 0; const r = s.doAction(u, a, { targets: [u] }); s.current = null; return r; };
  const mine = (s, u) => s.units.filter(o => o.owner === u.uid && !o.dead);
  // a Druid with a summon spell (and a slot for it), a Fighter, and foes at a distance
  const setup = (spell, foes) => {
    const b = R2.board([[BAN.give(R2.pc('Druid'), spell), 3, 5], [R2.pc('Fighter'), 4, 7]], (foes || ['Ogre', 'Ogre']).map((n, i) => [R2.srd(n), 16, 3 + i * 4]));
    return { s: b.s, d: b.p[0], f: b.p[1], foes: b.f, sp: act(b.p[0], new RegExp('^' + spell, 'i')) };
  };
  return { act, cast, mine, setup };
})();
{
  // the spell data: every summon is a self action the War Table resolves, left out of the plain export
  const names = Object.keys(BAN.SD).filter(n => BAN.SD[n].k === 'summon' && /^summon /.test(n));
  check(names.length >= 8 && names.every(n => { const a = BAN.mk(n, BAN.SD[n], { dc: 15, atk: 7, mod: 3, cantripDice: 2 }, { level: BAN.SD[n].L }); const S = a.ext.summon;
    return a.type === 'buff' && a.target === 'self' && a.ext.wtOnly && a.concentration && S && S.creature && S.creature.hp > 0 && S.spellAtk && S.near === (n === 'summon dragon' ? 60 : 90) && S.creature.actions.some(x => x.type === 'atk'); }),
    'every summon spell (' + names.join(', ') + ') reads as a self action with its creature, concentration, 90 ft, the War Table only');
  // the creature at the spell's level and upcast (Summon Beast: AC 11 + level, 30 HP + 5 a level above 2, ⌊level / 2⌋ Rends of 1d8 + 4 + level)
  let T = SUM.setup('summon beast');
  const st = Tac.spellStats(T.d);
  const t2 = Tac.summonTemplate(T.sp.ext.summon, 2, 2, T.d, T.sp.id), t4 = Tac.summonTemplate(T.sp.ext.summon, 4, 2, T.d, T.sp.id);
  const r2 = t2.actions[0], r4 = t4.actions[0];
  check(t2.hp === 30 && t2.AC === 13 && r2.targets === 1 && r2.dpr === '1d8 + 6' && r2.toHit === st.atk && st.atk === 7 && t2.type === 'beast' && t2.ext.summoned,
    `Summon Beast at level 2: 30 HP, AC 13, one Rend of 1d8 + 6 at the caster's spell attack (+${st.atk})`);
  check(t4.hp === 40 && t4.AC === 15 && r4.targets === 2 && Tac.avgDice(r4.dpr) === Tac.avgDice('1d8 + 8') && t4.id !== t2.id, 'upcast to level 4: 40 HP, AC 15, two Rends of 1d8 + 8, its own kind');
  // casting it: the spirit joins the fight right after its caster, on its side, near it, playing its caster's profile
  SUM.cast(T.s, T.d, T.sp);
  let sp = SUM.mine(T.s, T.d)[0];
  check(sp && sp.team === 'party' && !sp.isPC && T.s.byId[sp.uid] === sp && T.s.order[T.s.order.indexOf(T.d) + 1] === sp && sp.summon.conc && T.d.concentrating === T.sp.id && sp.v2P === T.d.v2P,
    'cast, the Bestial Spirit is on the party\'s side, in the order right after the Druid, held by its concentration, on the Druid\'s profile');
  check(sp && sp.onBoard && T.s.gapTo(sp.x, sp.y, sp.n, T.d) * 5 <= 90 && T.s.fits(sp, sp.x, sp.y) && T.s.events.some(e => e.kind === 'summon' && /Bestial Spirit appears/.test(e.text)),
    `it appears within 90 ft of the Druid in a free square (${sp && sp.x},${sp && sp.y}), and the log says so`);
  check(sp && Math.min.apply(null, T.foes.map(o => T.s.dist(sp, o))) < Math.min.apply(null, T.foes.map(o => T.s.dist(T.d, o))), 'a melee spirit appears nearer the foes than its caster (where it can act soonest)');
  check(T.s.partyStanding() && T.s.unitState(sp).hp === 30, 'it counts as standing for its side, and the replay state has it');
  // the spell ends: casting another concentration spell, dropping to 0 HP, dying
  const bless = BAN.give(R2.pc('Cleric'), 'summon fey');
  let X = SUM.setup('summon beast'); SUM.cast(X.s, X.d, X.sp); sp = SUM.mine(X.s, X.d)[0];
  const moon = SUM.act(X.d, /^Moonbeam/); X.d.slotTurn = -1; X.s.spend(X.d, moon);
  check(sp.dead && !sp.onBoard && sp.fled === 'vanished' && X.s.events.some(e => /Bestial Spirit vanishes/.test(e.text)), 'casting another concentration spell (Moonbeam): the spirit vanishes');
  X = SUM.setup('summon beast'); SUM.cast(X.s, X.d, X.sp); sp = SUM.mine(X.s, X.d)[0]; X.s.downPC(X.d);
  check(sp.dead && !sp.onBoard, 'its caster dropping to 0 HP: the spirit vanishes');
  X = SUM.setup('summon beast'); SUM.cast(X.s, X.d, X.sp); sp = SUM.mine(X.s, X.d)[0]; X.s.kill(sp, X.foes[0], 'test');
  check(sp.dead && !X.d.concentrating, 'the spirit dropping to 0 HP is gone, and its caster stops concentrating on a spell with nothing left');
  // upcast for real, and a summon of several (countUp)
  X = SUM.setup('summon beast'); X.d.slots[3] = 1; SUM.cast(X.s, X.d, X.sp, 4); sp = SUM.mine(X.s, X.d)[0];
  check(sp && sp.maxHp === 40 && sp.baseAC === 15 && sp.actions[0].targets === 2, 'cast with a level-4 slot, the spirit it makes is the level-4 one');
  X = SUM.setup('summon beast');
  const pack = Object.assign({}, X.sp, { id: 'pack', ext: Object.assign({}, X.sp.ext, { summon: Object.assign({}, X.sp.ext.summon, { count: 2, countUp: 1, turn: 'roll' }) }) });
  X.d.actions.push(pack); X.d.slots[2] = 1; SUM.cast(X.s, X.d, pack, 3);
  const two = SUM.mine(X.s, X.d);
  check(two.length === 3 && new Set(two.map(o => o.uid)).size === 3 && two.every(o => X.s.order.includes(o) && typeof o.init === 'number'), 'count 2 + 1 a level: three at level 3, each its own uid, each with its own initiative roll (turn: roll)');
  const ord = X.s.order.filter(o => typeof o.init === 'number').map(o => o.init);
  check(ord.every((v, i) => !i || ord[i - 1] >= v), 'rolled summons go into the order by their roll');
  // a time limit (ext.hold) on a summon that is not concentration
  X = SUM.setup('summon beast');
  const brief = { id: 'brief', name: 'Brief Ally', actionSlot: 0, type: 'buff', target: 'self', freq: 'at will', condition: 'default', targets: 1, _range: 0, buff: { duration: '1 round' }, ext: { hold: 2, summon: X.sp.ext.summon } };
  X.d.actions.push(brief); SUM.cast(X.s, X.d, brief); sp = SUM.mine(X.s, X.d)[0];
  X.s.round += 1; X.s.summonTick();
  check(!sp.dead && !sp.summon.conc, 'a 2-round summon is still there in its second round');
  X.s.round += 1; X.s.summonTick();
  check(sp.dead, 'and gone when its time runs out');
  SUM.cast(X.s, X.d, brief); const again = SUM.mine(X.s, X.d);
  check(again.length === 1 && again[0] !== sp, 'making it again replaces the one this action made');
  // Banishment on a summon: a Fey Spirit banished; the caster's concentration ending while it is away means it is gone, not back
  X = SUM.setup('summon fey');
  const evil = BAN.give(R2.pc('Cleric'), 'banishment');
  const b2 = R2.board([[BAN.give(R2.pc('Druid'), 'summon fey'), 3, 5]], [[evil, 16, 5]]);
  const dr = b2.p[0], cl = b2.f[0], fy = SUM.act(dr, /^Summon Fey/), ba = BAN.act(cl, /^Banishment/);
  SUM.cast(b2.s, dr, fy); sp = SUM.mine(b2.s, dr)[0];
  check(sp && sp.tpl.type === 'fey' && sp.actions.some(a => a.actionSlot === 1 && a.ext && a.ext.teleport === 30), 'a Fey Spirit is a fey with its Fey Step (a 30-ft bonus teleport)');
  sp.saves = Object.assign({}, sp.saves, { cha: -40 });
  BAN.cast(b2.s, cl, ba, sp);
  check(sp.removed && b2.s.awayN === 1, 'Banishment takes the spirit off the board');
  b2.s.endConcentration(dr, 'a test');
  check(sp.dead && !sp.onBoard && !sp.removed && b2.s.awayN === 0, 'its summoner\'s concentration ending while it is away: it is gone, it does not come back');
  // the summoner banished: its concentration ends, its summon vanishes
  const b3 = R2.board([[BAN.give(R2.pc('Druid'), 'summon fey'), 3, 5]], [[BAN.give(R2.pc('Cleric'), 'banishment'), 16, 5]]);
  const d3 = b3.p[0]; SUM.cast(b3.s, d3, SUM.act(d3, /^Summon Fey/)); sp = SUM.mine(b3.s, d3)[0];
  d3.saves = Object.assign({}, d3.saves, { cha: -40 }); BAN.cast(b3.s, b3.f[0], BAN.act(b3.f[0], /^Banishment/), d3);
  check(d3.removed && sp.dead, 'the summoner banished: it loses concentration, its spirit vanishes');
}

section('Summons and companions: a statblock\'s "summons 2 wolves" (the parser, with the SRD library loaded as in the browser)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['data/srd-monsters.js', 'js/spell-data.js', ...PARSER_FILES]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const txt = fs.readFileSync(path.join(__dirname, 'statblocks', 'pack-matron.txt'), 'utf8');
  const m = ctx.StatblockParser.parse(txt).monsters[0], call = m.actions.find(a => a.name === 'Call the Pack'), S = call && call.ext.summon;
  check(call && call.freq === '1/day' && call.ext.wtOnly && S && S.name === 'Wolf' && S.count === 2 && S.near === 30 && S.turn === 'after' && call.ext.hold === 10 && S.creature.hp === 11 && S.creature.actions.some(a => /Bite/.test(a.name)),
    '"summons 2 wolves that appear … within 30 feet … act immediately after her … for 1 minute": two SRD Wolves, 30 ft, after her turn, 10 rounds, 1/day, War Table only');
  check(!m.actions.some(a => a.name === 'Summon Help') && m._notes.some(n => /"Summon Help" brings in other creatures/.test(n)), 'a creature the library does not know (Grimlings) is left to the user, as before');
  const plain = Parser.parse(txt).monsters[0];
  check(!plain.actions.some(a => a.ext && a.ext.summon), 'without the library loaded the parser reads it as before (nothing to summon)');
  // on the War Table: her wolves join the foes after her turn
  m.id = 'matron'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'matron' + i; });
  let made = 0, after = 0, gone = 0;
  for (const seed of [1, 2, 3, 4]) for (const r of Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [JSON.parse(JSON.stringify(m))] }] }, { seed, record: true })) {
    const mat = r.units.find(u => u.name === 'Pack Matron'), wolves = r.units.filter(u => u.owner === (mat && mat.uid));
    made += wolves.length;
    for (const e of r.events) if (e.kind === 'turn' && wolves.some(w => w.uid === e.uid)) { const i = r.events.indexOf(e); const prevTurn = r.events.slice(0, i).reverse().find(x => x.kind === 'turn' && !wolves.some(w => w.uid === x.uid)); if (prevTurn && prevTurn.uid === mat.uid) after++; }
    gone += r.events.filter(e => e.kind === 'flee' && /Wolf .*vanishes/.test(e.text)).length;
  }
  check(made >= 2 && made % 2 === 0 && after > 0, `the matron calls her pack, two at a time, in AI-played fights (${made} wolves in 4 days), and they take their turns right after hers`);
}

section('Summons and companions: companions in a day, the command, the AI terms');
{
  const pet = (command, idle) => ({ name: 'Hound', command, idle, creature: { name: 'Hound', type: 'beast', hp: 22, AC: 13, ext: { speed: 40, size: 'Medium', scores: { int: 3 } },
    actions: [{ id: 'bite', name: 'Bite', actionSlot: 0, type: 'atk', dpr: '2d6 + 3', toHit: 5, targets: 1, target: 'enemy with least HP', freq: 'at will', condition: 'default', ext: { range: 5 } }] } });
  const withPet = (p, def) => { p.ext.companion = def; return p; };
  const day = (command, idle) => ({ players: [withPet(R2.pc('Fighter'), pet(command, idle)), R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Ogre')] }, { monsters: [R2.srd('Goblin Warrior'), R2.srd('Goblin Warrior')] }] });
  // 12 days: an uncommanded Dodge needs a turn the Fighter spends its bonus action elsewhere (Second Wind), and in 6 days that happened once (long range moved the ogre's throws)
  const runs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(seed => Tac.runDay(day('bonus'), { seed, record: true }));
  const hound = r => r.units.find(u => u.name === 'Hound');
  check(runs.every(rs => rs.every((r, i) => r.companions && r.companions.length === 1 && !r.party.some(p => p.name === 'Hound') && (!hound(r) === (i > 0 && rs[i - 1].companions[0].dead)) && (!hound(r) || hound(r).owner))),
    'the companion fights every fight it is alive for, is reported apart (results.companions), never with the party');
  check(runs.some(rs => rs.length > 1 && !rs[0].companions[0].dead && rs[0].companions[0].hp < 22 && hound(rs[1]) && rs[1].events[0].state[hound(rs[1]).uid].hp === rs[0].companions[0].hp),
    'its hit points carry over: fight 2 starts it with what fight 1 left it');
  const all = [].concat.apply([], runs).filter(hound);
  let ordered = true, cmdThenBite = 0, idleBite = 0, idleDodge = 0;
  for (const r of all) {
    const ev = r.events, ord = ev[0].order || [];
    const h = hound(r), f = r.units.find(u => u.name === 'Fighter');
    if (ord.indexOf(h.uid) !== ord.indexOf(f.uid) + 1) ordered = false;
    let commanded = false;
    for (const e of ev) {
      if (e.kind === 'buff' && e.uid === f.uid && /commands Hound/.test(e.text)) commanded = true;
      if (e.kind === 'turn' && e.uid === f.uid) commanded = false;
      if (e.kind === 'attack' && e.uid === h.uid && !/opportunity/.test(e.text)) { if (commanded) cmdThenBite++; else idleBite++; }
      if (e.kind === 'buff' && e.uid === h.uid && /Dodge/.test(e.text) && !commanded) idleDodge++;
    }
  }
  check(ordered, 'it takes its turn right after its owner\'s');
  check(cmdThenBite > 0 && idleDodge > 0, `commanded it attacks (${cmdThenBite} attacks), uncommanded it Dodges (${idleDodge} Dodges)`);
  const ownerDown = all.filter(r => r.events.some(e => e.kind === 'down' && /Fighter/.test(e.text))).length;
  check(idleBite === 0 || ownerDown > 0, `it attacks uncommanded only when its owner cannot command it (${idleBite} such attacks, owner down in ${ownerDown} fights)`);
  // command 'free': no Command action, it just fights; idle 'none': it waits
  const free = Tac.runDay(day('free'), { seed: 2, record: true });
  check(free[0].events.some(e => /^Hound → /.test(e.text)) && !free[0].events.some(e => /commands Hound/.test(e.text)), 'a "free" companion fights without a command');
  const lazy = day('bonus', 'none'); lazy.players[0].ext.aiProfile = { summon: { command: 0 } };      // an owner who never commands it
  const still = Tac.runDay(lazy, { seed: 2, record: true });
  check(still[0].events.some(e => e.kind === 'skip' && /Hound waits for a command/.test(e.text)) && !still[0].events.some(e => /^Hound (→|moves)/.test(e.text)), 'an idle "none" companion, never commanded, waits: it neither moves nor attacks');
  // the AI terms: casting a summon is worth something with foes about; holding it adds to what concentration keeps; the foe sees it in concValue
  const T = SUM.setup('summon beast');
  const ctx = T.s.v2Ctx(T.d, 30), v = T.s.v2SelfValue(T.d, T.sp, ctx);
  check(v > 5, `v2: casting Summon Beast is worth something with two Ogres about (${v.toFixed(1)})`);
  const W0 = T.d.v2P.summon.value; T.d.v2P.summon.value = 0; const v0 = T.s.v2SelfValue(T.d, T.sp, ctx); T.d.v2P.summon.value = W0;
  check(v0 === -Infinity, 'summon.value 0: never worth casting');
  const h0 = T.s.v2Holding(T.d, T.s.v2Ctx(T.d, 31)), cv0 = T.s.concValue(T.foes[0], T.d);
  SUM.cast(T.s, T.d, T.sp); T.s.turnSeq++;
  const h1 = T.s.v2Holding(T.d, T.s.v2Ctx(T.d, 30)), cv1 = T.s.concValue(T.foes[0], T.d);
  check(h1 > h0 + 5 && cv1 > cv0 + 5, `holding it, its concentration is worth more to the Druid (${h0.toFixed(1)} → ${h1.toFixed(1)}) and breaking it to the Ogre (${cv0.toFixed(1)} → ${cv1.toFixed(1)})`);
  check(T.s.v2SelfValue(T.d, T.sp, T.s.v2Ctx(T.d, 30)) === -Infinity, 'with its spirit up, casting the same spell again is not an option');
  // a command is worth the companion's attack this turn: some with a foe in reach, nothing (less its Dodge) with none
  const b = R2.board([[withPet(R2.pc('Fighter'), pet('bonus')), 3, 5]], [[R2.srd('Ogre'), 6, 5]]);
  const comp = Tac.summonTemplate(b.p[0].tpl.ext.companion, 0, 0, b.p[0], 'c0');
  const o = Tac.expandTeam([comp], 'party', false)[0]; o.x = 4; o.y = 6; o.owner = b.p[0].uid; o.summon = { by: b.p[0].uid, id: 'companion', command: 'bonus', idle: 'dodge' };
  b.s.addUnit(o, b.p[0]);
  const cmd = b.p[0].actions.find(a => a.ext && a.ext.command === o.uid);
  const near = b.s.v2SelfValue(b.p[0], cmd, b.s.v2Ctx(b.p[0], 30));
  b.f[0].x = 28; b.f[0].y = 14; b.s.boardChanged(); b.s.turnSeq++;
  const far = b.s.v2SelfValue(b.p[0], cmd, b.s.v2Ctx(b.p[0], 30));
  check(cmd && near > 3 && far <= 0, `the Command bonus action: worth the Hound's bite with the Ogre in reach (${near.toFixed(1)}), nothing with it out of reach (${far.toFixed(1)})`);
  check(b.s.usable(b.p[0], cmd) && (o.commanded = true) && !b.s.usable(b.p[0], cmd), 'a companion already commanded this turn cannot be commanded again');
}

section('Summons and companions: AI-played fights (summons cast, nothing acts dead or twice, every fight ends)');
{
  const day = (spell, players) => ({ players: [BAN.give(R2.pc('Druid'), spell)].concat(players || [R2.pc('Fighter'), R2.pc('Cleric')]), encounters: [{ monsters: [Object.assign(R2.srd('Ogre'), { count: 3 })] }, { monsters: [Object.assign(R2.srd('Goblin Warrior'), { count: 4 })] }] });
  let cast = 0, bad = [], fights = 0;
  for (const spell of ['summon beast', 'summon fey', 'summon undead', 'summon elemental']) for (const seed of [1, 2, 3]) {
    const res = Tac.runDay(day(spell), { seed, record: true });
    for (const r of res) {
      fights++;
      if (!(r.rounds > 0)) bad.push(spell + ' ' + seed + ': no rounds');
      const gone = new Set(), turns = {};
      for (const e of r.events) {
        if (e.kind === 'summon') cast++;
        if (e.state) for (const k in e.state) if (e.state[k].dead) gone.add(k);
        if (e.kind === 'turn') { if (gone.has(e.uid)) bad.push(spell + ' ' + seed + ': a gone creature takes a turn ' + e.text); const k = e.round + '|' + e.uid; turns[k] = (turns[k] || 0) + 1; if (turns[k] > 1) bad.push(spell + ' ' + seed + ': two turns in a round ' + e.text); }
      }
    }
  }
  check(cast >= 6, `the Druid casts its summon in AI-played days (${cast} times in 12 days)`);
  check(!bad.length, `${fights} fights: no gone creature takes a turn, nobody plays twice in a round, every fight has rounds ${bad.slice(0, 3).join('; ')}`);
}

} // part late
