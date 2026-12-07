/* Light and sight, maneuvers and mounts, the spell reference (part late) and the Phase 12 spells (part spells). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARSER_FILES, ROOT, Tac,Parser, check, section, part } = require('./harness.js');
const { cells, scanRules } = require('./lib-rules.js');
const { R2, BAN, P9 } = require('./lib-builders.js');

if (part('late')) {
section('Phase 10 senses: ranges from the Senses line and from sheets (docs/ai-v2.md "Phase 10")');
{
  const ygd = R2.srd('Young Green Dragon'), lich = R2.srd('Lich'), gob = R2.srd('Goblin Warrior');
  check(ygd.ext.senses.dark === 120 && ygd.ext.senses.blind === 30 && ygd.ext.passive === 17 && lich.ext.senses.truth === 120 && gob.ext.senses.dark === 60,
    'the Senses line gives each sense its range and the passive Perception');
  const u = Tac.expandTeam([ygd], 'foes', false)[0], old = Tac.expandTeam([{ id: 'o', name: 'Old', mode: 'custom', count: 1, hp: 10, AC: 10, actions: [], ext: { blindsight: true } }], 'foes', false)[0];
  check(u.senses.dark === 120 && u.senses.blind === 30 && u.passive === 17 && old.senses.blind === 30 && old.senses.dark === 0, 'units carry them; an old blindsight flag without a range is 30 ft');
  const dv = P9.sheet('Fighter', ['Species Traits: Darkvision', 'Fighting Style: Blind Fighting']), sdv = P9.sheet('Warlock', ['Species Traits: Superior Darkvision', "Invocations: Devil's Sight"]);
  check(dv.ext.senses.dark === 60 && dv.ext.senses.blind === 10 && P9.feat(dv, /Darkvision/).how === 'modelled' && sdv.ext.senses.dark === 120 && sdv.ext.senses.devil === 120,
    "sheets: Darkvision 60, Superior Darkvision 120, Devil's Sight 120, Blind Fighting blindsight 10 (2024)");
}

section('Phase 10 senses a sheet states outside its feature list: D&D Beyond modifiers, a senses line, Foundry, the Claude facts');
{
  const SR = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); for (const f of ['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f }); return c.SheetReader; })();
  const file = n => fs.readFileSync(path.join(__dirname, 'sheets', n), 'utf8');
  const sn = x => JSON.stringify((SR.read(x).player.ext || {}).senses || null);
  const kr = sn(file('kraax-ddb.json')), el = sn(file('eldar-yollavien.txt'));
  check(kr === '{"dark":60}', "Kraax's D&D Beyond JSON: darkvision 60 from the species' set-base modifier: " + kr);
  check(el === '{"dark":60}', "Eldar's sheet: darkvision 60 from the senses box, no Darkvision trait named: " + el);
  const ddb = JSON.parse(file('ddb.json')), d0 = ddb.data || ddb;
  check(sn(JSON.stringify(ddb)) === 'null', 'a D&D Beyond character with no sense modifier gets none');
  d0.modifiers.race.push({ type: 'set-base', subType: 'darkvision', value: 60 });
  d0.modifiers.class.push({ type: 'bonus', subType: 'darkvision', value: 60 }, { type: 'sense', subType: 'blindsight', fixedValue: 10 });
  const both = sn(JSON.stringify(ddb));
  check(both === '{"dark":120,"blind":10}', 'D&D Beyond: a bonus adds to the base range, and a "sense" modifier counts: ' + both);
  const typed = 'Name: Vee\nClass: Fighter 5\nSTR 16 DEX 14 CON 14 INT 10 WIS 12 CHA 8\nAC 16\nHP 44\n';
  const line = sn(typed + 'Senses: Darkvision 120 ft., Blindsight 10 ft., passive Perception 13');
  check(line === '{"dark":120,"blind":10}', 'a typed Senses line: each sense with its range: ' + line);
  check(sn(typed + 'DARKVISION\nYou have darkvision with a range of 60 feet while the spell lasts\nSenses darkvision 60 ft., passive Perception 13') === 'null',
    "a spell's name or text, and a beast statblock's Senses line, give the character nothing");
  const fnd = o => sn(JSON.stringify({ name: 'F', type: 'character', items: [], system: { abilities: {}, attributes: { senses: o } } }));
  check(fnd({ darkvision: 60, blindsight: 0 }) === '{"dark":60}' && fnd({ ranges: { truesight: 30 } }) === '{"truth":30}', 'Foundry: attributes.senses, flat or under ranges');
  const cl = sn(JSON.stringify({ name: 'C', classes: [{ name: 'fighter', level: 5 }], scores: [16, 14, 14, 10, 12, 8], hp: 44, ac: 16, senses: { darkvision: 60 } }));
  check(cl === '{"dark":60}', 'the "convert with Claude" facts carry senses: ' + cl);
}

section('Phase 10 light and sight: torches in the dark, darkvision, unseen attackers and targets, targeting (docs/ai-v2.md "Phase 10")');
const P10 = (() => {
  // a Fighter (no darkvision) at (px, 5) and a Goblin Warrior (darkvision 60) at (gx, 5)
  const duel = (px, gx, light, opts) => { const b = R2.board([[R2.pc('Fighter'), px, 5]], [[R2.srd('Goblin Warrior'), gx, 5]], opts); b.s.setLight(light); return { s: b.s, F: b.p[0], G: b.f[0] }; };
  const atk = u => u.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && !a.useSaves);
  const bow = u => u.actions.find(a => a.type === 'atk' && (a._range || 5) > 10) || atk(u);
  return { duel, atk, bow };
})();
{
  const B = P10.duel(5, 15);
  check(!B.s.sightOn() && B.s.sees(B.F, B.G) && B.s.sees(B.G, B.F), 'no light setting: no light rule, everyone in the open is seen (play as before)');
  const D = P10.duel(5, 15, 'dark');
  check(D.s.sightOn() && D.s.lightOn(5, 5, 1) === 2 && D.s.lightOn(9, 5, 1) === 2 && D.s.lightOn(10, 5, 1) === 1 && D.s.lightOn(13, 5, 1) === 1 && D.s.lightOn(14, 5, 1) === 0, "the Fighter's torch: bright 20 ft, dim 20 ft more, dark beyond");
  check(!D.s.sees(D.F, D.G) && D.s.sees(D.G, D.F), 'the goblin 50 ft off in the dark is unseen by the Fighter; its darkvision sees the torch-bearer');
  const g = D.s.attackRoll(D.G, D.F, P10.bow(D.G)), f = D.s.attackRoll(D.F, D.G, P10.bow(D.F));
  check(g.adv && !g.dis && f.dis && !f.adv, 'unseen attacker: Advantage; unseen target: Disadvantage (2024)');
  check(D.s.hitChance(D.G, D.F, P10.bow(D.G)) > B.s.hitChance(B.G, B.F, P10.bow(B.G)) && D.s.hitChance(D.F, D.G, P10.bow(D.F)) < B.s.hitChance(B.F, B.G, P10.bow(B.F)), 'the hit chance the AI reads moves the same way');
  check(D.s.canSee(5, 5, D.G, D.F, false) && !D.s.canSee(5, 5, D.G, D.F, true), 'an attack can still go at its known location; "a creature you can see" cannot');
  const N = P10.duel(5, 12, 'dark');
  check(N.s.sees(N.F, N.G), 'within the torch\'s dim light it is seen');
  const M = P10.duel(5, 15, 'dim');
  check(M.s.sees(M.F, M.G) && M.s.sees(M.G, M.F), 'dim light: everyone is seen (lightly obscured only)');
  // invisibility, blindsight in range, hidden
  const I = P10.duel(5, 7);
  I.s.addBuff(I.G, I.G, { id: 'inv', name: 'Invisibility' }, { duration: 'entire encounter', condition: 'Invisible' });
  check(I.s.sightOn() && !I.s.sees(I.F, I.G) && I.s.sees(I.G, I.F) && I.s.attackRoll(I.G, I.F, P10.atk(I.G)).adv, 'an invisible goblin is unseen and attacks with Advantage');
  I.F.senses = Object.assign({}, I.F.senses, { blind: 10 });
  check(I.s.sees(I.F, I.G), 'blindsight 10 ft finds it at 10 ft');
  I.G.x = 9; I.s.boardChanged();
  check(!I.s.sees(I.F, I.G), '…but not at 20 ft (blindsight has a range now)');
  const H = P10.duel(5, 10);
  H.s.addBuff(H.G, H.G, { id: 'h', name: 'Hide' }, { duration: '1 round', condition: 'Invisible' });
  check(H.s.isHidden(H.G) && !H.s.canSee(5, 5, H.G, H.F, false), 'a hidden creature\'s location is unknown: no attack targets it');
  // fog: unseen, not untargetable
  const fogCells = new Set(); for (let y = 3; y <= 7; y++) for (let x = 12; x <= 16; x++) fogCells.add(x + y * 30);
  const Fg = P10.duel(5, 14); Fg.s.zones = [{ zid: 1, src: Fg.G.uid, id: 'fog', cells: fogCells, fog: true }]; Fg.s.applyZones();
  const fr = Fg.s.attackRoll(Fg.F, Fg.G, P10.bow(Fg.F));
  check(Fg.s.canSee(5, 5, Fg.G, Fg.F, false) && !Fg.s.sees(Fg.F, Fg.G) && !Fg.s.sees(Fg.G, Fg.F) && !fr.adv && !fr.dis, 'a creature in fog can be attacked; both unseen, Advantage and Disadvantage cancel');
}

section('Phase 10 Hide: by sight, the Stealth total, found by passive Perception (docs/ai-v2.md "Phase 10")');
{
  const D = P10.duel(5, 15, 'dark'), B = P10.duel(5, 15);
  check(D.s.concealedAt(D.G, 15, 5) && !B.s.concealedAt(B.G, 15, 5), 'a goblin can hide in the dark beyond the torchlight, not in the open in bright light');
  D.F.senses = Object.assign({}, D.F.senses, { dark: 60 });
  check(!D.s.concealedAt(D.G, 15, 5), '…but not from an enemy with darkvision');
  const I = P10.duel(5, 15);
  I.s.addBuff(I.G, I.G, { id: 'inv', name: 'Invisibility' }, { duration: 'entire encounter', condition: 'Invisible' });
  check(I.s.concealedAt(I.G, 15, 5), 'an invisible creature can hide in the open');
  const hide = R2.srd('Goblin Warrior').actions.find(a => /Hide/.test(a.name));
  const H = P10.duel(5, 15, 'dark'), hd = H.G.actions.find(a => /Hide/.test(a.name));
  H.s.doAction(H.G, Object.assign({}, hd, { ext: Object.assign({}, hd.ext, { successChance: 1 }) }), { targets: [H.G] });
  const hb = H.G.buffs.find(b => b.expiry === 'hide');
  check(hide && hb && hb.dc === 20 && H.s.isHidden(H.G), 'a sure Hide gives the top Stealth total as the DC to find it');
  H.F.passive = 10; H.s.moveAlongSteps(H.F, [{ x: 6, y: 5 }, { x: 7, y: 5 }], []);
  check(H.s.isHidden(H.G), 'a Fighter walking into torch range with passive Perception 10 does not find it');
  hb.dc = 12; H.F.passive = 13; H.s.moveAlongSteps(H.F, [{ x: 8, y: 5 }], []);
  check(!H.s.isHidden(H.G) && H.s.events.some(e => /finds Goblin/.test(e.text || '')), 'with passive Perception at least the Stealth total, seeing its square finds it');
}

section('Phase 10 spells: Darkness, Daylight, Invisibility, See Invisibility, Fly; Sunlight Sensitivity (docs/ai-v2.md "Phase 10")');
{
  const mage = R2.srd('Mage'), kob = R2.srd('Kobold Warrior');
  const spells = (mage.ext.spellbook ? mage.ext.spellbook.spells : []).concat(mage.actions);
  check(spells.some(a => a.name === 'Invisibility' && a.ext.breakOnAct) && spells.some(a => a.name === 'Fly' && a.ext.grantFly === 60) && kob.ext.sunSens === true,
    'the SRD Mage gets Invisibility and Fly; Sunlight Sensitivity is read');
  const zoneSpell = (name, lvl) => ({ id: name, name, type: 'debuff', actionSlot: 0, targets: 4, _range: 60, _spell: { level: lvl, conc: name === 'Darkness' }, buff: { duration: 'entire encounter' }, ext: { zone: name === 'Darkness' ? { dark: true } : { light: true }, area: { shape: 'sphere', size: name === 'Darkness' ? 15 : 60 } } });
  const cast = (k, u, a, x, y, size) => { const cells = []; for (let j = -size / 5; j <= size / 5; j++) for (let i = -size / 5; i <= size / 5; i++) if (x + i >= 0 && y + j >= 0 && x + i < 30 && y + j < 16) cells.push([x + i, y + j]); k.s.doAction(u, a, { targets: [k.G], area: { shape: 'sphere', size, tx: x, ty: y, cells } }); };
  const K = P10.duel(5, 10);
  cast(K, K.G, zoneSpell('Darkness', 2), 10, 5, 15);
  K.F.senses = Object.assign({}, K.F.senses, { dark: 60 });
  check(K.s.sightOn() && K.s.lightOn(10, 5, 1) === -1 && !K.s.sees(K.F, K.G) && !K.s.sees(K.G, K.F), 'magical darkness: darkvision does not see the goblin inside it, nor the goblin out');
  K.F.senses.devil = 120;
  check(K.s.sees(K.F, K.G), "Devil's Sight does");
  cast(K, K.F, zoneSpell('Daylight', 3), 8, 5, 60);
  check(!K.s.zones.some(z => z.dark) && K.s.lightOn(10, 5, 1) === 3, 'Daylight ends the Darkness it overlaps and is sunlight');
  const S = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Kobold Warrior'), 6, 5]]);
  const ka = S.f[0].actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  check(!S.s.attackRoll(S.f[0], S.p[0], ka).dis, 'a kobold in bright light: no Disadvantage');
  S.s.setLight('sun');
  check(S.s.attackRoll(S.f[0], S.p[0], ka).dis && S.s.hitChance(S.f[0], S.p[0], ka) < 0.5, '…in sunlight: Disadvantage (the AI reads it too)');
  // Invisibility ends after an attack; the caster's concentration with it
  const V = P10.duel(5, 6), inv = { id: 'inv', name: 'Invisibility', type: 'buff', actionSlot: 0, targets: 1, _spell: { level: 2, conc: true }, buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: { breakOnAct: true } };
  V.F.concentrating = 'inv'; V.s.addBuff(V.F, V.F, inv, inv.buff);
  const r = V.s.attackRoll(V.F, V.G, P10.atk(V.F));
  check(r.adv && !V.s.has(V.F, ['Invisible']) && !V.F.concentrating, 'an invisible attacker gets Advantage, then Invisibility ends, and the concentration with it');
  V.s.addBuff(V.G, V.G, inv, inv.buff);
  V.s.addBuff(V.F, V.F, { id: 'si', name: 'See Invisibility', ext: { seeInvis: true } }, { duration: 'entire encounter' });
  check(V.s.sees(V.F, V.G), 'See Invisibility sees an invisible creature');
  // Fly on an ally: the speed goes with the concentration, and it falls
  const Y = R2.board([[R2.pc('Wizard'), 5, 5], [R2.pc('Fighter'), 6, 5]], [[R2.srd('Goblin Warrior'), 20, 5]]);
  const fly = { id: 'fly', name: 'Fly', type: 'buff', actionSlot: 0, targets: 1, _spell: { level: 3, conc: true }, buff: { duration: 'entire encounter' }, ext: { grantFly: 60 } };
  const W0 = Y.p[0], F0 = Y.p[1], sp0 = F0.speed;
  W0.concentrating = 'fly'; Y.s.addBuff(F0, W0, fly, fly.buff);
  check(F0.fly === 60 && F0.speed === 60, 'Fly gives the Fighter a fly speed of 60');
  F0.alt = 4; Y.s.endConcentration(W0, 'test');
  check(!F0.fly && F0.speed === sp0 && F0.alt === 0 && F0.hp < F0.maxHp, 'when it ends the speed goes and the Fighter falls');
}

section('Phase 10 AI: obscuring zones, sight from a square, Invisibility, hidden foes (docs/ai-v2.md "Phase 10")');
{
  const zone = (kind, size) => ({ id: 'z' + kind, name: kind, type: 'debuff', actionSlot: 0, targets: 4, target: 'enemy', _range: 60, _spell: { level: 2, conc: true }, buff: { duration: 'entire encounter' }, ext: { zone: { [kind]: true }, area: { shape: 'sphere', size } } });
  const F = P10.duel(5, 7);
  const fogV = F.s.v2ObscureValue(F.F, zone('fog', 20), F.G, [F.G], F.F.x, F.F.y);
  check(Math.abs(fogV) < 1, `Fog Cloud over a fighter and a goblin: both unseen, the attack rolls cancel, worth about nothing (${fogV.toFixed(2)})`);
  const W = R2.board([[R2.pc('Warlock'), 5, 5]], [[R2.srd('Goblin Warrior'), 7, 5], [R2.srd('Goblin Warrior'), 8, 6]]);
  const wl = W.p[0], plain = W.s.v2ObscureValue(wl, zone('dark', 15), W.f[0], W.f, wl.x, wl.y);
  wl.senses = Object.assign({}, wl.senses, { devil: 120 });
  const devil = W.s.v2ObscureValue(wl, zone('dark', 15), W.f[0], W.f, wl.x, wl.y);
  check(devil > 0 && devil > plain + 5, `Darkness on the goblins and itself is worth casting for a Warlock with Devil's Sight (${devil.toFixed(1)}), not without it (${plain.toFixed(1)})`);
  // the goblins in the dark beyond the torch: a square where they can't see us is safer
  const D = P10.duel(5, 18, 'dark');
  D.s.units.forEach(u => D.s.v2Setup(u));
  const ctxD = D.s.v2Ctx(D.G, 30);
  check(ctxD && D.s.kSeesAt(D.F, D.G, 5, 5, 1) && !D.s.kSees(D.F, D.F, D.G), 'the Fighter in its torchlight is seen by the goblin in the dark; it does not see the goblin');
  // a hidden foe is in no target pool
  const H = P10.duel(5, 10);
  H.s.addBuff(H.G, H.G, { id: 'h', name: 'Hide' }, { duration: '1 round', condition: 'Invisible' });
  check(H.s.v2PoolFor(H.F, P10.atk(H.F), H.s.v2Ctx(H.F, 30)).length === 0, 'a hidden goblin is in no target pool (its square is unknown)');
  // Invisibility (until its next attack) is worth less than Greater Invisibility (the fight)
  const I = P10.duel(5, 6), ctxI = Object.assign(I.s.v2Ctx(I.F, 30), { rounds: 4 });
  const inv = { id: 'i', name: 'Invisibility', type: 'buff', target: 'self', actionSlot: 0, targets: 1, buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: { breakOnAct: true } };
  const ginv = { id: 'g', name: 'Greater Invisibility', type: 'buff', target: 'self', actionSlot: 0, targets: 1, buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: {} };
  const vi = I.s.v2SelfValue(I.F, inv, ctxI), vg = I.s.v2SelfValue(I.F, ginv, ctxI);
  check(vi > 0 && vg > vi, `Invisibility is worth one round of being unseen (${vi.toFixed(1)}), Greater Invisibility the fight (${vg.toFixed(1)})`);
}

section('Areas catch the unseen: a hidden or invisible creature inside one is hit (docs/ai-v2.md "Phase 10")');
{
  const HIDE = [{ id: 'h', name: 'Hide' }, { duration: '1 round', condition: 'Invisible' }];
  const INVIS = [{ id: 'inv', name: 'Invisibility' }, { duration: 'entire encounter', condition: 'Invisible' }];
  // a Wizard, an Ogre it aims at and a second Ogre beside it that is hidden or invisible; the third argument puts the second one elsewhere
  const board = (spell, how, x2) => {
    const B = R2.board([[BAN.give(R2.pc('Wizard'), spell, 40), 3, 5]], [[R2.srd('Ogre'), 6, 5], [R2.srd('Ogre'), x2 || 8, 5]]);
    const u = B.p[0], t = B.f[0], o = B.f[1], a = u.actions.find(x => x._spell && x.name.toLowerCase() === spell);
    t.hp = t.maxHp = o.hp = o.maxHp = 500;
    B.s.addBuff(o, o, how[0], how[1]);
    return { s: B.s, u, t, o, a };
  };
  const castAimed = k => {
    k.s.current = k.u;
    const p = k.s.v2Aim(k.u, k.a, k.t);
    if (p) { k.s.spend(k.u, k.a); k.s.doAction(k.u, k.a, p); }
    return p;
  };
  for (const spell of ['synaptic static', 'fireball', 'cone of cold']) {
    for (const [word, how] of [['hidden', HIDE], ['invisible', INVIS]]) {
      const k = board(spell, how), p = castAimed(k);
      check(!!p && k.t.hp < 500 && k.o.hp < 500, `${spell}: the ${word} Ogre in the area is hurt too (${p ? 500 - k.o.hp : 'no aim'})`);
    }
    const h = board(spell, HIDE), p = (h.s.current = h.u, h.s.v2Aim(h.u, h.a, h.t));
    check(!!p && p.targets.indexOf(h.o) < 0 && h.s.isHidden(h.o), `${spell}: the aim itself does not count the hidden one`);
  }
  const far = board('fireball', HIDE, 22);
  castAimed(far);
  check(far.t.hp < 500 && far.o.hp === 500, 'a hidden creature outside the area is untouched');
  const only = board('fireball', HIDE);
  only.t.dead = true; only.t.onBoard = false; only.s.boardChanged();
  check(!castAimed(only), 'with nobody it knows of, nothing is aimed (no guessing a hidden square)');
  for (const how of [HIDE, INVIS]) {
    const k = board('hold person', how);
    BAN.retype(k.o, 'humanoid'); BAN.retype(k.t, 'humanoid');
    k.s.current = k.u;
    const p = k.s.v2Aim(k.u, k.a, k.o);
    check(!p || p.targets.indexOf(k.o) < 0, `"a creature you can see": Hold Person does not target the ${how[0].name === 'Hide' ? 'hidden' : 'invisible'} one`);
  }
}

section('Phase 10 custom mechanics: the light where it stands (inLight; docs/custom-mechanics.md F)');
{
  const txt = 'Shade\nMedium humanoid, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nSenses Darkvision 60 ft., Passive Perception 10\nChallenge 1 (200 XP)\n' +
    'Shadow Stealth. While in dim light or darkness, the shade has Advantage on attack rolls.\nActions\nClaw. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage.';
  const m = R2.ready(R2.cp(Parser.parse(txt).monsters[0]), 'shade');
  check(m.ext.traits && m.ext.traits[0].if[0].inLight === 'dim' && m.ext.traits[0].if[0].orDarker === true && Tac.validateTraits(m.ext.traits).length === 0, '"While in dim light or darkness … Advantage on attack rolls" reads as an inLight trait that validates');
  const mk = light => { const b = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.cp(m), 20, 5]]); b.s.setLight(light); return b; };
  const B = mk(''), D = mk('dark'), cl = x => x.f[0].actions.find(a => /Claw/.test(a.name));
  check(!B.s.tCond(B.f[0], m.ext.traits[0].if, {}) && D.s.tCond(D.f[0], m.ext.traits[0].if, {}), 'it holds in the dark, 75 ft from the torch, and not in bright light');
}

section('Phase 11 maneuvers: Grapple, Shove, Help, Escape, dragging (docs/ai-v2.md "Phase 11")');
{
  const atk = u => u.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && !a.useSaves);
  const man = (u, k) => u.manActs.find(a => a.man === k);
  // try a maneuver on fresh boards until it lands (the save is rolled)
  const landed = (k, pcName, foeName, test) => {
    for (let i = 0; i < 40; i++) {
      const b = R2.board([[R2.pc(pcName), 5, 5], [R2.pc('Rogue'), 5, 6]], [[R2.srd(foeName), 6, 5]], { seed: 11 + i });
      b.s.current = b.p[0];
      b.s.manDo(b.p[0], man(b.p[0], k), { targets: [b.f[0]] });
      if (test(b)) return b;
    }
    return null;
  };
  const B = R2.board([[R2.pc('Barbarian'), 5, 5]], [[R2.srd('Goblin Warrior'), 6, 5]]);
  check(B.p[0].manActs.map(a => a.man).join() === 'grapple,shove,help' && B.f[0].manActs.map(a => a.man).join() === 'help' && !B.p[0].actions.some(a => a.man), 'a party member has Grapple, Shove and Help, a monster Help only; none is in its action list (nothing exported)');
  check(B.p[0].grappleDC === 15, `the Barbarian's grapple DC is 8 + Str + PB = 15 (${B.p[0].grappleDC})`);
  const G = landed('grapple', 'Barbarian', 'Mage', b => !!b.f[0].grappledBy);
  check(!!G && G.f[0].grappledBy === G.p[0].uid && G.f[0].grappleInfo.escapeDC === 15 && !G.s.has(G.f[0], ['Restrained']), 'Grapple: a failed Str/Dex save leaves the Mage Grappled (escape DC 15), not Restrained');
  if (G) {
    const Gg = R2.board([[R2.pc('Barbarian'), 5, 5], [R2.pc('Rogue'), 5, 6]], [[R2.srd('Goblin Warrior'), 6, 5]]), gob = Gg.f[0], ga = atk(gob);
    gob.grappledBy = Gg.p[0].uid; gob.grappleInfo = { escapeDC: 15, restrains: false, name: 'Grapple', range: 5 }; Gg.s.anyGrapple = true;
    check(Gg.s.attackRoll(gob, Gg.p[1], ga).dis && !Gg.s.attackRoll(gob, Gg.p[0], ga).dis, 'Grappled (2024): Disadvantage on attacks against anyone but the grappler');
    check(Gg.s.hitChance(gob, Gg.p[1], ga) < Gg.s.hitChance(gob, Gg.p[0], ga) - 0.05, 'the hit chance the AI reads has the same Disadvantage');
    check(G.s.speedOf(G.p[0]) === 20, `the Barbarian drags the Mage at half speed (40 → ${G.s.speedOf(G.p[0])})`);
    G.s.moveAlong(G.p[0], [{ x: 4, y: 4 }, { x: 3, y: 4 }]);
    check(G.f[0].grappledBy === G.p[0].uid && G.s.dist(G.p[0], G.f[0]) <= 5 && G.f[0].x === 4 && G.f[0].y === 4, `dragging: the Mage comes along into the square the Barbarian left (${G.f[0].x},${G.f[0].y})`);
    G.s.addBuff(G.p[0], G.f[0], { id: 'st', name: 'Stun' }, { duration: '1 round', condition: 'Stunned' });
    check(!G.f[0].grappledBy, 'an Incapacitated grappler lets go');
  }
  const S = landed('shove', 'Fighter', 'Goblin Warrior', b => b.s.has(b.f[0], ['Prone']) || b.f[0].x !== 6);
  check(!!S, 'Shove: on a failed save the goblin is knocked Prone or pushed 5 ft');
  const big = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Hill Giant'), 6, 5]]);
  check(!big.s.v2PoolFor(big.p[0], man(big.p[0], 'grapple'), big.s.v2Ctx(big.p[0], 30)).length, 'no Grapple or Shove on a creature more than one size larger');
  // Help
  const H = R2.board([[R2.pc('Wizard'), 5, 5], [R2.pc('Fighter'), 5, 6]], [[R2.srd('Goblin Warrior'), 6, 5]]);
  H.s.current = H.p[0]; H.p[0].turnNo = 1;
  H.s.manDo(H.p[0], man(H.p[0], 'help'), { targets: [H.f[0]] });
  check(!H.s.attackRoll(H.p[0], H.f[0], atk(H.p[0])).adv && !!H.f[0].helped, 'Help: not for the helper itself');
  const r1 = H.s.attackRoll(H.p[1], H.f[0], atk(H.p[1])), r2 = H.s.attackRoll(H.p[1], H.f[0], atk(H.p[1]));
  check(r1.adv && !r2.adv && !H.f[0].helped, "Help: the ally's next attack roll has Advantage, and only that one");
  H.s.manDo(H.p[0], man(H.p[0], 'help'), { targets: [H.f[0]] }); H.p[0].turnNo = 2;
  check(!H.s.attackRoll(H.p[1], H.f[0], atk(H.p[1])).adv, "Help ends at the start of the helper's next turn");
  // statblock wording: Abduct, Advantage against what it grapples
  const bug = R2.srd('Bugbear Warrior');
  check(bug.ext.dragFree === true && bug.actions.find(a => a.name === 'Light Hammer').ext.advGrappled === true && bug.actions.find(a => a.name === 'Grab').ext.grapple, "Bugbear Warrior: Abduct reads as dragging at full speed, the Light Hammer's Advantage against a creature it grapples");
  const Bb = R2.board([[R2.pc('Wizard'), 7, 5]], [[bug, 5, 5]]);     // 10 ft: within the Grab's reach, and nobody beside the bugbear to spoil its throw
  Bb.p[0].grappledBy = Bb.f[0].uid; Bb.p[0].grappleInfo = { escapeDC: 12, restrains: false, name: 'Grab', range: 10 }; Bb.s.anyGrapple = true;
  const lh = Bb.f[0].actions.find(a => a.name === 'Light Hammer');
  check(Bb.s.attackRoll(Bb.f[0], Bb.p[0], lh).adv && Bb.s.speedOf(Bb.f[0]) === 30, 'the bugbear hammers what it holds with Advantage and drags it at full speed');
  Bb.s.moveAlong(Bb.f[0], [{ x: 4, y: 5 }]);
  check(Bb.p[0].grappledBy === Bb.f[0].uid && Bb.s.dist(Bb.f[0], Bb.p[0]) <= 10, 'a reach-10 grab holds at 10 ft and drags the Wizard along when the bugbear steps back');
  // AI: the terms exist and are positive where they should be
  const A = R2.board([[R2.pc('Barbarian'), 5, 5], [R2.pc('Rogue'), 5, 7]], [[R2.file('mage-2014.txt'), 6, 5]]);
  const ctx = A.s.v2Ctx(A.p[0], 40), gv = A.s.v2Value(A.p[0], man(A.p[0], 'grapple'), A.f[0], ctx).val, hv = A.s.v2Value(A.p[1], man(A.p[1], 'help'), A.f[0], A.s.v2Ctx(A.p[1], 30)).val;
  check(gv > 0 && hv > 0 && A.s.v2Value(A.p[0], man(A.p[0], 'shove'), A.f[0], ctx).val > 0, `v2 prices Grapple (${gv.toFixed(1)}), Shove and Help (${hv.toFixed(1)}) on a Mage`);
  A.p[1].grappledBy = A.f[0].uid; A.p[1].grappleInfo = { escapeDC: 12, restrains: true, name: 'x', range: 5 };
  check(A.s.v2ManActs(A.p[1]).some(a => a.man === 'escape') && A.s.v2EscapeValue(A.p[1], A.s.v2Ctx(A.p[1], 0)) > 0, 'a grappled creature weighs Escape (War Table "When grappled": smart)');
}

section('Phase 11 mounts: controlled and independent, falling off (docs/ai-v2.md "Phase 11")');
{
  const riders = (ctl, seed) => {
    const boss = R2.srd('Goblin Boss'), wolf = R2.srd('Dire Wolf');
    boss.count = 2; wolf.count = 2;
    if (ctl) boss.ext.rides = { id: wolf.id, ctl };
    return Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric'), R2.pc('Wizard')], encounters: [{ monsters: [boss, wolf] }] }, { seed, record: true, _keep: true });
  };
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  let same = 0, apart = 0, rideTurns = 0, mountSkips = 0, dodges = 0, falls = 0;
  for (const ctl of ['controlled', 'independent']) for (let i = 0; i < 4; i++) {
    const res = riders(ctl, 40 + i);
    for (const r of res) {
      scanRules(r, null, acc);
      for (const e of r.events) {
        if (/moves on Goblin Boss \d's turn/.test(e.text || '')) mountSkips++;
        if (/Dodge action at Goblin Boss/.test(e.text || '')) dodges++;
        if (/ (falls off|is off|comes off) /.test(e.text || '')) falls++;
      }
    }
    const s = res._sim, b = s.units.filter(u => /^Goblin Boss/.test(u.name));
    for (const u of b) if (u.mountedOn) { rideTurns++; const m = s.byId[u.mountedOn]; if (m.x === u.x && m.y === u.y) same++; else apart++; }
  }
  check(acc.wallSteps === 0 && acc.deadActs === 0 && acc.throughWalls === 0, `mounted fights: ${acc.wallSteps} wall steps, ${acc.deadActs} acts by the dead, ${acc.throughWalls} shots through walls`);
  check(mountSkips > 0 && dodges > 0, `a controlled mount moves on its rider's turn and Dodges at its command (${mountSkips} turns, ${dodges} Dodges)`);
  check(apart === 0, `a rider still mounted at the end is in its mount's space (${same} in place, ${apart} apart)`);
  check(falls > 0, `riders come off when their mount drops (${falls})`);
  // a hand-set pair: the board counts them once, the rider moves with the mount's speed
  const boss = R2.srd('Goblin Boss'), wolf = R2.srd('Dire Wolf');
  boss.ext.rides = { id: 'Dire Wolf', ctl: 'controlled' };
  const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[wolf, 10, 5], [boss, 10, 5]]);
  B.f[1].tpl.ext.rides.id = B.f[0].tplId; B.s.mountSetup();
  const [W, G] = B.f;
  check(G.mountedOn === W.uid && W.rider === G.uid && G.n === W.n && G.footN === 1, 'mountSetup seats the Small boss on the Large wolf; its body is the wolf\'s while it rides');
  check(B.s.occupant(10, 5, 1, null) === W && !B.s.occupant(10, 5, 1, G) && B.s.speedOf(G) === B.s.speedOf(W), 'the pair counts once on the board; the rider moves with the mount\'s speed');
  B.s.moveAlong(G, [{ x: 9, y: 5 }, { x: 8, y: 5 }]);
  check(W.x === 8 && G.x === 8 && W.y === G.y, 'the mount moves with its controlled rider');
  for (let i = 0; i < 30 && G.mountedOn; i++) B.s.addBuff(G, B.p[0], { id: 'trip' + i, name: 'Trip' }, { duration: 'until it stands up', condition: 'Prone' });
  check(!G.mountedOn && G.n === 1 && B.s.has(G, ['Prone']) && B.s.dist(G, W) <= 5, 'a rider knocked Prone keeps its seat on a DC 10 Dexterity save, else falls off Prone within 5 ft');
}

section('Spell reference: every spell model agrees with docs/spells-2024.json, or says why not (docs/ai-v2.md "Spell verification")');
{
  const SC = require('../tools/spell-check.js'), ctx = require('../tools/load-sources.js').load();
  const got = SC.check(ctx), un = SC.unexplained(got.diffs);
  check(!un.length, 'no unexplained difference (tools/spell-check.js): ' + un.map(d => d.key + ' ' + d.field + ' ' + d.model + ' / ' + d.listed).join('; '));
  const stale = Object.keys(SC.KNOWN).filter(k => !got.diffs.some(d => d.key + '|' + d.field === k));
  check(!stale.length, 'no stale reason in tools/spell-known.js: ' + stale.join('; '));
  // a model whose spell is not in the list cannot be checked: the set is fixed, so a new misspelt key shows up here
  check(got.missing.length === 30, 'models not on the 2024 list: ' + got.missing.length + ' (' + got.missing.join(', ') + ')');

  // every listed spell is in exactly one place: a model, SpellNoCombat or SpellUnmodelled (with a reason)
  const by = SC.index(SC.ref()), place = new Map();
  const put = (name, where) => { const r = SC.lookup(by, name); if (r) { if (!place.has(r.name)) place.set(r.name, new Set()); place.get(r.name).add(where); } };
  SC.models(ctx).forEach(m => put(m.key, 'model'));
  Object.keys(ctx.SpellUnmodelled).forEach(n => put(n, 'unmodelled'));
  [...ctx.SpellNoCombat].forEach(n => put(n, 'no combat'));
  const nowhere = SC.ref().filter(r => !place.has(r.name)).map(r => r.name), twice = [...place].filter(([, w]) => w.size > 1).map(([n, w]) => n + ' (' + [...w].join(', ') + ')');
  check(!nowhere.length, 'every listed spell has a model or says why not: ' + nowhere.join(', '));
  check(!twice.length, 'and only one of the three: ' + twice.join('; '));
  check(Object.values(ctx.SpellUnmodelled).every(why => typeof why === 'string' && why.length > 5), 'every unmodelled spell has a reason');

  // conditions and how effects end (tools/spell-conditions.js)
  const CO = require('../tools/spell-conditions.js'), cd = CO.check(ctx), cun = CO.unexplained(cd);
  check(!cun.length, 'conditions and end conditions agree, or say why not: ' + cun.map(d => d.key + ' ' + d.field).join('; '));
  const cstale = Object.keys(CO.WHY).filter(k => !cd.some(d => d.key + '|' + d.field === k));
  check(!cstale.length, 'no stale reason in tools/spell-conditions.js: ' + cstale.join('; '));
}

} // part late
if (part('spells')) {
section('Phase 12 spells: one expectation per new spell (docs/ai-v2.md "Phase 12")');
{
  // what each does when cast with a DC nobody saves against: dmg (the foe loses HP), cond (a condition on the foe), away (shut out of the fight),
  // buff:<field of the buff or of its data> on the ally or caster, smite, summon, heal, other (checked by a rule below)
  const WANT = {
    dmg: ['thunderclap', 'create bonfire', 'lightning lure', 'cloud of daggers', 'spike growth', 'flame blade', 'heat metal', 'shadow blade', 'conjure barrage', 'tidal wave', 'thunder step', 'conjure animals',
      'vitriolic sphere', "raulothim's psychic lance", 'sickening radiance', 'guardian of faith', 'conjure woodland beings', "mordenkainen's faithful hound", 'grasping vine', 'enervation', 'immolation',
      'negative energy flood', 'conjure volley', 'conjure elemental', "bigby's hand", 'maelstrom',
      'wind wall', "jallarzi's storm of radiance", "yolande's regal presence", 'blade barrier', "otiluke's freezing sphere", 'wall of thorns', 'wall of ice', 'conjure fey', "mordenkainen's sword",
      'conjure celestial', 'befuddlement', 'weird'],
    cond: { 'flesh to stone': 'Restrained', "otto's irresistible dance": 'Restrained', 'mass suggestion': 'Charmed', 'color spray': 'Blinded', grease: 'Prone', sleep: 'Incapacitated', 'charm person': 'Charmed', 'animal friendship': 'Charmed', 'crown of madness': 'Charmed', 'sleet storm': 'Prone', 'charm monster': 'Charmed',
      compulsion: 'Charmed', 'dominate beast': 'Incapacitated', contagion: 'Poisoned', telekinesis: 'Restrained' },
    away: ["otiluke's resilient sphere", 'wall of force', 'wall of stone'],
    buff: { resistance: 'damageReduction', 'blade ward': 'atkPen', heroism: 'heroism', 'protection from evil and good': 'guardTypes', 'enlarge/reduce': 'damage', 'magic weapon': 'toHit', barkskin: 'acMin', 'warding bond': 'share',
      'protection from poison': 'resist', 'spirit shroud': 'damage', "crusader's mantle": 'damage', 'elemental weapon': 'damage', haste: 'haste', blink: 'damageTakenMultiplier', 'beacon of hope': 'condition',
      'protection from energy': 'resist', 'conjure minor elementals': 'damage', 'fount of moonlight': 'damage', 'shadow of moil': 'condition', 'aura of life': 'resist', 'aura of purity': 'resist', 'holy weapon': 'damage',
      'circle of power': 'condition', 'expeditious retreat': 'speedMult', 'dispel evil and good': 'guardTypes', mislead: 'condition', 'swift quiver': 'extraSwings' },
    smite: ['searing smite', 'thunderous smite', 'wrathful smite', 'ensnaring strike', 'hail of thorns', 'blinding smite', 'lightning arrow', 'staggering smite', 'banishing smite', 'zephyr strike', 'branding smite', 'shining smite'],
    summon: ['find steed', 'giant insect', 'animate objects', 'summon dragon'],
    heal: ['aura of vitality', 'fire shield', 'mass heal', 'power word heal'],
    other: ['gust of wind', 'levitate', 'spare the dying', 'lesser restoration', 'greater restoration', 'dispel magic', 'calm emotions', 'freedom of movement', 'prayer of healing', 'true seeing'],
  };
  const smiteOfT = a => a.ext && a.ext.smite && a._spell;
  const setup = (name, foeName) => {
    const B = R2.board([[BAN.give(R2.pc('Wizard'), name, 40), 3, 5], [R2.pc('Fighter'), 4, 7]], [[R2.srd(foeName || 'Ogre'), 5, 5]]);
    const u = B.p[0], a = u.actions.find(x => x._spell && x.name.toLowerCase() === name), t = B.f[0];
    t.hp = t.maxHp = 500; B.s.mountSetup && B.s.mountSetup();
    return { s: B.s, u, f: B.p[1], t, a };
  };
  const types = { 'charm person': 'Bandit', 'crown of madness': 'Bandit', 'animal friendship': 'Wolf', 'dominate beast': 'Wolf' };
  const bad = [];
  const all = WANT.dmg.concat(Object.keys(WANT.cond), WANT.away, Object.keys(WANT.buff), WANT.smite, WANT.summon, WANT.heal, WANT.other);
  for (const name of all) {
    const k = setup(name, types[name]);
    if (!k.a) { bad.push(name + ' (no action)'); continue; }
    try {
      let ok = true;
      if (WANT.dmg.includes(name)) { for (let i = 0; i < 6 && k.t.hp === 500; i++) { k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.t); } ok = k.t.hp < 500; }
      else if (WANT.cond[name]) { BAN.cast(k.s, k.u, k.a, k.t); ok = k.s.has(k.t, [WANT.cond[name]]); }
      else if (WANT.away.includes(name)) { BAN.cast(k.s, k.u, k.a, k.t); ok = !k.t.onBoard && !!k.t.removed; }
      else if (WANT.buff[name]) {
        const who = k.a.target === 'self' ? k.u : k.f, key = WANT.buff[name];
        BAN.cast(k.s, k.u, k.a, who);
        ok = who.buffs.some(b => b[key] !== undefined || b.data[key] !== undefined);
      } else if (WANT.smite.includes(name)) ok = !!smiteOfT(k.a) && k.a.actionSlot === 1 && !!k.a.ext.smite.dice && (!k.a.ext.smite.rider || !!k.a.ext.smite.rider.burst || (k.s.smiteRider(k.u, k.t, k.a, k.a.ext.smite), k.t.buffs.length > 0));
      else if (WANT.summon.includes(name)) { const n = k.s.units.length; BAN.cast(k.s, k.u, k.a, k.u); ok = k.s.units.length === n + 1; }
      else if (WANT.heal.includes(name)) { const who = k.a.target === 'self' ? k.u : k.f; who.hp = 1; who.temp = 0; BAN.cast(k.s, k.u, k.a, who); ok = who.hp > 1 || who.temp > 0; }
      else ok = !!k.a.ext;
      if (!ok) bad.push(name);
    } catch (e) { bad.push(name + ' (' + e.message + ')'); }
  }
  check(!bad.length, `${all.length} new spells do what they say; failing: ${bad.join(', ')}`);
  const missing = all.filter(n => !BAN.SD[n]);
  check(!missing.length, 'every one has a spell-data entry: ' + missing);

  // the rest of the 2024 spells (docs/ai-v2.md "The rest of the spells")
  { const k = setup('hideous laughter'); BAN.cast(k.s, k.u, k.a, k.t); check(k.s.has(k.t, ['Incapacitated']) && k.s.has(k.t, ['Prone']), 'Hideous Laughter: Incapacitated and Prone'); }
  { const k = setup('power word stun'); k.t.hp = 500; BAN.cast(k.s, k.u, k.a, k.t); const high = k.s.has(k.t, ['Stunned']); k.t.hp = 100; k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.t);
    check(!high && k.s.has(k.t, ['Stunned']), 'Power Word Stun: only at 150 Hit Points or fewer'); }
  { const k = setup('power word kill'); k.t.hp = 90; BAN.cast(k.s, k.u, k.a, k.t); check(k.t.hp <= 0, 'Power Word Kill: dies at 100 Hit Points or fewer'); }
  { const k = setup('acid arrow'); let hp = 500;
    for (let i = 0; i < 20 && 500 - hp < 12; i++) { k.t.hp = 500; k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.t); hp = k.t.hp; }      // a hit, not the half on a miss
    k.t.turnNo = (k.t.turnNo || 0) + 1; k.s.endTurn(k.t); check(hp < 500 && k.t.hp < hp, `Acid Arrow: more acid at the end of its next turn (${hp} -> ${k.t.hp})`); }
  { const k = setup('sanctuary'); BAN.cast(k.s, k.u, k.a, k.f); check(k.f.buffs.some(b => b.sanctuary), 'Sanctuary: wards the ally'); }
  { const k = setup('compelled duel'); BAN.cast(k.s, k.u, k.a, k.t); check(k.t.buffs.some(b => b.duel), 'Compelled Duel: marks the foe'); }
  { const k = setup('mind sliver'); BAN.cast(k.s, k.u, k.a, k.t); const had = k.t.buffs.some(b => b.data.nextSave); k.s.saveRoll(k.t, 10, k.u, 'wis');
    check(had && !k.t.buffs.some(b => b.data.nextSave), 'Mind Sliver: only the next saving throw is lowered'); }
  { const k = setup('heal'); k.f.hp = 1; k.s.addBuff(k.f, k.t, { id: 'bl', name: 'Blind', level: 1, _spell: { level: 1 }, ext: {} }, { duration: 'entire encounter', condition: 'Blinded' }); BAN.cast(k.s, k.u, k.a, k.f);
    check(!k.s.has(k.f, ['Blinded']) && k.f.hp > 1, 'Heal ends Blinded'); }

  // the new rules
  { const k = setup('gust of wind'); const x = k.t.x; BAN.cast(k.s, k.u, k.a, k.t); check(k.t.x > x, `Gust of Wind pushes on a failed save (${x} -> ${k.t.x})`); }
  { const k = setup('levitate'); BAN.cast(k.s, k.u, k.a, k.t); check(k.s.speedOf(k.t) === 0, 'Levitate holds the creature up: speed 0'); }
  { const k = setup('spare the dying'); k.f.hp = 0; k.f.deathF = 2; const pool = k.s.v2PoolFor(k.u, k.a, k.s.v2Ctx(k.u, 30)); const val = k.s.v2AllyValue(k.u, k.a, k.f, k.s.v2Ctx(k.u, 30)); BAN.cast(k.s, k.u, k.a, k.f);
    check(pool.length === 1 && val > 0 && k.f.stable && k.f.deathF === 0, `Spare the Dying: offered for the dying ally (${val.toFixed(1)}) and stabilizes it`); }
  for (const [name, cond] of [['lesser restoration', 'Paralyzed'], ['greater restoration', 'Petrified'], ['dispel magic', 'Restrained'], ['calm emotions', 'Frightened'], ['freedom of movement', 'Restrained']]) {
    const k = setup(name);
    k.s.addBuff(k.f, k.t, { id: 'foe-spell', name: 'Foe Spell', level: 1, _spell: { level: 1 }, ext: {} }, { duration: 'entire encounter', condition: cond });
    const ctx = k.s.v2Ctx(k.u, 30), pool = k.s.v2PoolFor(k.u, k.a, ctx), val = k.s.v2AllyValue(k.u, k.a, k.f, ctx);
    for (let i = 0; i < 8 && k.f.buffs.length; i++) { k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.f); }
    check(pool.includes(k.f) && val > 0 && !k.f.buffs.length, `${name} ends ${cond} put on an ally by a foe, and v2 values it (${val.toFixed(1)})`);
  }
  { const k = setup('prayer of healing'); check(!k.s.usable(k.u, k.a) || !k.s.condOk(k.u, k.a), 'Prayer of Healing is never a turn option');
    const caster = BAN.give(R2.pc('Cleric'), 'prayer of healing');
    let notes = '';
    for (let seed = 1; seed < 30 && !/over the rest/.test(notes); seed++) {
      const ogres = () => { const m = R2.srd('Ogre'); m.count = 3; return m; };
      const r = Tac.runDay({ players: [caster, R2.pc('Fighter'), R2.pc('Barbarian'), R2.pc('Rogue')], encounters: [{ monsters: [ogres()] }, { shortRest: true, monsters: [R2.srd('Ogre')] }] }, { seed, record: true });
      notes = JSON.stringify(r);
    }
    check(/Prayer Of Healing over the rest/i.test(notes), 'Prayer of Healing is cast at a short rest when two or more are hurt'); }
  { const k = setup('haste'), ac = k.s.ac(k.f), sp = k.s.speedOf(k.f);
    const val = k.s.v2AllyValue(k.u, k.a, k.f, k.s.v2Ctx(k.u, 30));
    BAN.cast(k.s, k.u, k.a, k.f);
    check(val > 0 && k.s.ac(k.f) === ac + 2 && k.s.speedOf(k.f) === sp * 2, `Haste: +2 AC, double speed, valued by v2 (${val.toFixed(1)})`);
    const hp = k.t.hp; k.t.x = k.f.x + 1; k.t.y = k.f.y; k.s.boardChanged(); for (let i = 0; i < 6 && k.t.hp === hp; i++) k.s.extraSwings(k.f);
    check(k.t.hp < hp, 'Haste: an extra weapon attack');
    k.s.endConcentration(k.u, 'test');
    check(k.s.incap(k.f) && k.s.speedOf(k.f) === 0, 'Haste ends in lethargy: Incapacitated, speed 0'); }
  { const k = setup('slow'); const dex = k.s.saveBonusFor(k.t, 'dex'), sp = k.s.speedOf(k.t), ac = k.s.ac(k.t); const a = k.a || {};
    BAN.cast(k.s, k.u, a, k.t);
    check(k.s.saveBonusFor(k.t, 'dex') === dex - 2 && k.s.ac(k.t) === ac - 2 && k.s.speedOf(k.t) <= Math.ceil(sp / 2) && !k.t.reaction, 'Slow: -2 AC and Dexterity saves, half speed, no reactions'); }
  { const k = setup('barkskin'); k.f.baseAC = 12; BAN.cast(k.s, k.u, k.a, k.f); check(k.s.ac(k.f) === 17, 'Barkskin: AC at least 17'); }
  { const k = setup('warding bond'); BAN.cast(k.s, k.u, k.a, k.f); const h = k.u.hp, hf = k.f.hp; k.s.damage(k.t, k.f, 10, {}); check(hf - k.f.hp === 5 && h - k.u.hp === 5, `Warding Bond: half to the target, the same to the caster (${hf - k.f.hp}, ${h - k.u.hp})`); }
  { const k = setup('heroism'); BAN.cast(k.s, k.u, k.a, k.f); k.s.addBuff(k.f, k.t, { id: 'fr', name: 'Fear', ext: {} }, { duration: 'entire encounter', condition: 'Frightened' });
    check(!k.s.has(k.f, ['Frightened']), 'Heroism: immune to Frightened'); k.s.current = k.f; k.s.turn(k.f); check(k.f.temp > 0 || k.f.hp < k.f.maxHp, 'Heroism: temporary HP at the start of its turn'); }
  { const k = setup('searing smite'); k.u.v2P.spell.rider = 1; const v = k.s.v2RiderValue(k.u, k.a, k.a.ext.smite, k.t); check(v > 0, `a smite's rider is worth something to v2 (${v.toFixed(1)})`); }
  { const k = setup('wrathful smite'); const v = k.s.v2RiderValue(k.u, k.a, k.a.ext.smite, k.t); check(v > 0 && k.a.ext.smite.dc === 40, `a rider's save uses the caster's DC (${v.toFixed(1)})`); }
  // sheets: the weapon cantrips, and a spell with no combat effect that says nothing
  { const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
    for (const f of ['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
    const c = ctx.SheetReader.read('Tester\nLevel 5 Human Wizard\nArmor Class 12 Hit Points 30 Speed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 14 (+2) INT 18 (+4) WIS 10 (+0) CHA 10 (+0)\nAttacks\nQuarterstaff | +3 | 1d6 bludgeoning\nSpells: Booming Blade, True Strike, Mage Hand, Haste').player;
    const names = c.ext.spellbook.spells.map(s => s.name), bb = c.ext.spellbook.spells.find(s => /booming/i.test(s.name)), ts = c.ext.spellbook.spells.find(s => /true strike/i.test(s.name));
    check(['Booming Blade', 'True Strike', 'Haste'].every(n => names.some(x => x.toLowerCase() === n.toLowerCase())) && /d8/.test(bb.dpr) && /\+ 4/.test(ts.dpr), `a sheet reads the weapon cantrips and Haste (${names.join(', ')}; ${bb && bb.dpr}; ${ts && ts.dpr})`);
    check(!(c._notes || []).some(n => /Mage Hand/.test(n)), 'a spell with no combat effect gets no "not modelled" note'); }
  // a whole day with a caster holding many of the new spells: it validates and fights without errors
  { let err = '';
    const picks = [['Wizard', ['haste', 'slow', 'levitate', 'grease', 'cloud of daggers']], ['Cleric', ['aura of vitality', 'spare the dying', 'lesser restoration', 'dispel magic', 'warding bond']], ['Paladin', ['searing smite', 'wrathful smite', 'heroism', 'magic weapon']], ['Ranger', ['ensnaring strike', 'hail of thorns', 'swift quiver', 'zephyr strike']]];
    try {
      for (let seed = 1; seed <= 12; seed++) {
        const party = picks.map(([n, list]) => list.reduce((c, s) => BAN.give(c, s), R2.pc(n)));
        const ogres = R2.srd('Ogre'); ogres.count = 3;
        Tac.runDay({ players: party, encounters: [{ monsters: [ogres] }, { shortRest: true, monsters: [R2.srd('Mage'), R2.srd('Hill Giant')] }] }, { seed, record: seed % 3 === 0 });
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the new spells in four casters run: ' + err); }
}

section('Phase 13 shape-change: Wild Shape and Polymorph (docs/ai-v2.md "Phase 13")');
{
  const o = { scores: 'STR 10 (+0)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 18 (+4)  CHA 10 (+0)', attacks: ['Quarterstaff | +2 | 1d6 bludgeoning'], ac: 14, hp: 38 };
  const moon = P9.sheet('Druid (Circle of the Moon)', [], o), land = P9.sheet('Druid', [], Object.assign({ id: 'land' }, o));
  const ws = c => P9.act(c, /^Wild Shape$/);
  check(!!ws(moon) && ws(moon).ext.shape.temp === 15 && ws(moon).ext.shape.minAC === 17 && ws(moon).ext.shape.moon, `a level 5 Moon druid sheet: Wild Shape with 15 temporary HP and AC 17 (${JSON.stringify(ws(moon) && ws(moon).ext.shape)})`);
  check(!!ws(land) && ws(land).ext.shape.temp === 5 && !ws(land).ext.shape.moon, 'another druid: temporary HP equal to the level');
  const board = (c, rule) => R2.board([[R2.cp(c), 5, 5]], [[R2.srd('Ogre'), 12, 5]], { rules: { wildShape: rule || '2024' } });
  {
    const { s, p } = board(moon), u = p[0], a = BAN.act(u, /^Wild Shape$/), hp = u.hp;
    BAN.cast(s, u, a, u);
    check(u.shape && u.shape.form !== 'Giant Rat' && u.temp === 15 && u.hp === hp && u.baseAC === 17, `Wild Shape: a ${u.shape && u.shape.form}, HP kept, temporary HP ${u.temp}, AC ${u.baseAC}`);
    check(u.n === 2 && u.actions.some(x => x.name === 'Bite') && u.actions.some(x => x.name === 'Leave Wild Shape') && !u.hasSpells, 'a Large form takes four squares, bites, and casts nothing');
    check(!s.usable(u, a) && s.usable(u, BAN.act(u, /Leave/)), 'no second Wild Shape inside the first; leaving is open');
    BAN.cast(s, u, BAN.act(u, /Leave/), u);
    check(!u.shape && u.n === 1 && !!u.hasSpells === !!u.slots && u.actions.some(x => x.name === 'Wild Shape') && u.temp === 15, 'leaving gives back the body; the temporary HP stay');
  }
  {
    const { s, p, f } = board(moon), u = p[0];
    BAN.cast(s, u, BAN.act(u, /^Wild Shape$/), u);
    s.damage(f[0], u, 20, {});
    check(!!u.shape && u.temp === 0 && u.hp === 33, `Wild Shape outlasts its temporary HP, the rest comes off its own (${u.hp})`);
    s.damage(f[0], u, 200, {});
    check(!u.shape && u.n === 1, 'dropping to 0 HP ends the form');
  }
  {
    const wiz = BAN.give(R2.pc('Wizard'), 'polymorph', 30);
    const { s, p, f } = R2.board([[wiz, 5, 5]], [[R2.srd('Ogre'), 9, 5]]), u = p[0], t = f[0], a = BAN.act(u, /^Polymorph$/), hp = t.hp, dpr = t.dpr;
    BAN.cast(s, u, a, t);
    check(t.shape && t.shape.form === 'Giant Rat' && t.temp === 7 && t.hp === hp && t.n === 1 && u.concentrating === a.id, `Polymorph: the Ogre is a ${t.shape && t.shape.form} with ${t.temp} temporary HP, concentration held`);
    s.damage(u, t, 10, {});
    check(!t.shape && t.n === 2 && t.dpr === dpr && t.hp === hp - 3, `it ends with the temporary HP, the excess comes off its own HP (${hp} -> ${t.hp})`);
    s.endConcentration(u); u.slots = u.slotsMax.slice(); BAN.cast(s, u, a, t); s.endConcentration(u, 'test');
    check(!t.shape && t.actions.every(x => !/^shape:/.test(x.id)), 'losing concentration gives the Ogre back');
  }
  // Phase 14: the 2014 rule (an option): the beast's HP are a second pool, the rest of a hit carries over
  {
    const { s, p, f } = board(moon, '2014'), u = p[0], hp = u.hp, mx = u.maxHp;
    check(s.rules.wildShape === '2014' && new Tac.Sim({}).rules.wildShape === '2024' && new Tac.Sim({ rules: { rest: 'full' } }).rules.wildShape === '2024', 'the 2024 Wild Shape is the default rule, 2014 the option');
    BAN.cast(s, u, BAN.act(u, /^Wild Shape$/), u);
    const beast = u.maxHp;
    check(!!u.shape && u.shape.pool && !u.temp && u.hp === beast && beast !== mx, `2014: a ${u.shape && u.shape.form} with its own ${beast} HP, no temporary HP (${u.temp})`);
    s.damage(f[0], u, 5, {});
    check(!!u.shape && u.hp === beast - 5, 'a hit comes off the beast');
    s.damage(f[0], u, beast - 5 + 7, {});
    check(!u.shape && u.hp === hp - 7 && u.maxHp === mx && !u.dead, `the beast at 0 HP: the druid is back, the 7 left over off its own HP (${hp} -> ${u.hp})`);
    BAN.cast(s, u, BAN.act(u, /^Wild Shape$/), u);
    s.addBuff(u, f[0], { id: 'stun', name: 'Stun', ext: {} }, { duration: '1 round', condition: 'Stunned' });
    check(!!u.shape, '2014: Incapacitated does not end the form');
    BAN.cast(s, u, BAN.act(u, /Leave/), u);
    check(!u.shape && u.hp === hp - 7, 'leaving gives back the HP it had');
  }
  {
    const { s } = board(moon, '2014');
    const caps = (rule) => { s.rules.wildShape = rule; return s.shapeForms({ ext: { shape: { kind: 'wild', moon: true, level: 4 } } }).map(f => f.cr).sort().pop(); };
    check(caps('2014') === 1 && caps('2024') === 1, 'Moon level 4: CR 1 under both rules');
    s.rules.wildShape = '2014';
    check(s.shapeForms({ ext: { shape: { kind: 'wild', moon: true, level: 9 } } }).every(f => f.cr <= 3), 'Moon level 9: CR 3 (2014)');
  }
  {
    let acted = 0, bonus = 0, err = '';
    const druid = R2.cp(land);
    try {
      for (let seed = 1; seed <= 12; seed++) {
        const res = Tac.runDay({ players: [druid, R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Ogre')] }] }, { seed, record: true });
        for (const e of res[0].events) if (/becomes a/.test(e.text || '')) acted++;
      }
      const sim = new Tac.Sim({ rules: { wildShape: '2014' } }), u =Tac.expandTeam([R2.cp(land)], 'party', true)[0];
      sim.shapeDay([u]); bonus = u.actions.find(a => a.name === 'Wild Shape').actionSlot;
      const sim2 = new Tac.Sim({ rules: { wildShape: '2024' } }), u2 = Tac.expandTeam([R2.cp(land)], 'party', true)[0];
      sim2.shapeDay([u2]);
      check(bonus === 0 && u2.actions.find(a => a.name === 'Wild Shape').actionSlot === 1 && u2.actions.find(a => a.name === 'Wild Shape').freq.srGain === 1, `2014: Wild Shape is an action for a druid not of the Moon (2024: a bonus action, one use back on a short rest)`);
    } catch (e) { err = e.stack; }
    check(!err, '2014 Wild Shape days run: ' + err);
  }
  {
    let err = '', shifts = 0, polys = 0;
    try {
      for (let seed = 1; seed <= 20; seed++) {
        const ogres = R2.srd('Ogre'); ogres.count = 3;
        const res = Tac.runDay({ players: [R2.cp(moon), BAN.give(R2.pc('Wizard'), 'polymorph'), R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [ogres] }, { shortRest: true, monsters: [R2.srd('Hill Giant'), R2.srd('Mage')] }] }, { seed, record: true });
        for (const r of res) for (const e of r.events) { if (/becomes a/.test(e.text || '')) shifts++; if (/Polymorph, DC/.test(e.text || '')) polys++; }
      }
    } catch (e) { err = e.stack; }
    check(!err, 'whole days with a Moon druid and Polymorph run: ' + err);
    check(shifts > 0, `the AI changes shape (${shifts} changes, ${polys} Polymorphs in 20 days)`);
  }
}

} // part spells
