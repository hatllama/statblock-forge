/* Target value, and the v2 custom mechanics in the scoring (part custom). */
'use strict';
const { check, section, part } = require('./harness.js');
const { cells } = require('./lib-rules.js');
const { R2 } = require('./lib-builders.js');

if (part('custom')) {
section('Target value: open mode reads a caster\'s kit (kDprKit, ordinary monsters)');
{
  const b = R2.board([[R2.pc('Wizard'), 3, 5], [R2.pc('Cleric'), 3, 7], [R2.pc('Fighter'), 5, 6]], [[R2.srd('Gladiator'), 10, 6], [R2.srd('Adult Red Dragon'), 14, 6]], {});
  const [wiz, cle, fig] = b.p, glad = b.f[0], drag = b.f[1], S = b.s;
  check(glad.v2P.w.dprKit === 1 && drag.v2P.w.dprKit === 0 && !wiz.v2P.w.dprKitPC, 'the kit reading is on for an ordinary monster, off for the boss tier and the party');
  const w0 = S.kDpr(glad, wiz), c0 = S.kDpr(glad, cle), f0 = S.kDpr(glad, fig);
  check(w0 > wiz.dpr * 3 && Math.abs(f0 - fig.dpr) < 0.01, `a Wizard with slots reads at its best spell (${w0.toFixed(1)} against the sheet's ${wiz.dpr}); a Fighter reads its sheet (${f0.toFixed(1)})`);
  fig.hp = 5;
  const c1 = S.kDpr(glad, cle);
  check(c1 > c0 + 10, `the Cleric reads higher once an ally is hurt: a heal undoes our damage (${c0.toFixed(1)} → ${c1.toFixed(1)})`);
  wiz.slots = wiz.slots.map(() => 0);
  check(Math.abs(S.kDpr(glad, wiz) - Math.max(wiz.dpr, 9)) < 4.6, `a Wizard out of slots reads as its cantrip (${S.kDpr(glad, wiz).toFixed(1)})`);
  check(Math.abs(S.kDpr(drag, cle) - S.kDprOpen(drag, cle)) < 1e-9, 'the boss tier keeps kDprOpen');
}

section('Target value 2: what a caster holds (kHeld, ordinary monsters)');
{
  const b = R2.board([[R2.pc('Wizard'), 3, 5], [R2.pc('Cleric'), 3, 7]], [[R2.srd('Gladiator'), 10, 6], [R2.srd('Adult Red Dragon'), 14, 6]], {});
  const [wiz, cle] = b.p, glad = b.f[0], drag = b.f[1], S = b.s;
  S.encountersLeft = 0;
  check(S.kHeld(glad, wiz) === 0 && S.kHeld(glad, cle) === 0, 'one fight alone: no slots are kept for later, nothing held');
  S.encountersLeft = 2;
  const w = S.kHeld(glad, wiz), c = S.kHeld(glad, cle);
  const lv = x => x.slots.reduce((s, n, k) => s + n * (k + 1), 0), P = glad.v2P;
  check(Math.abs(w - lv(wiz) * 2 / 3 * P.pacing.slot * P.w.heldSlot) < 1e-9, `two fights to come: two thirds of the Wizard's slot levels at pacing's price (${w.toFixed(1)})`);
  check(Math.abs(c - lv(cle) * 2 / 3 * P.pacing.slot * P.w.heldSlot * P.w.kitHeal) < 1e-9 && c > w * 2, `the Cleric's slots are heals in reserve, × kitHeal (${c.toFixed(1)})`);
  check(S.kHeld(drag, cle) === 0 && S.kHeld(wiz, glad) === 0, 'the boss tier and the party read nothing held');
  const ctx = S.v2Ctx(glad, 30);
  check(ctx.posture.kind === 'focus' && ctx.posture.t === cle, `the Gladiator's pick with fights to come: the Cleric (${ctx.posture.kind}:${ctx.posture.t && ctx.posture.t.name})`);
}

section('AI backlog 2: kept slots reckoned in learn and blind (kSlotsHeld, heldSeen)');
{
  const b = R2.board([[R2.pc('Wizard'), 3, 5], [R2.pc('Cleric'), 3, 7]], [[R2.srd('Gladiator'), 10, 6]], {});
  const [wiz, cle] = b.p, glad = b.f[0], S = b.s;
  S.encountersLeft = 2; S.expectFights = 3; S.fightNo = 0;
  S.know = { party: 'open', foes: 'learn' };
  check(S.kSlotsHeld(glad, cle, 'learn') === 0 && S.kHeld(glad, cle) === 0, 'nothing seen cast: no slots reckoned, nothing held');
  S.seeSlot(cle, 3, 3);
  const P = glad.v2P.w.heldPrior;
  check(S.kSlotsHeld(glad, cle, 'learn') === P[2] - 3, `seen casting a 3rd-level spell: a full caster's ${P[2]} slot levels less the 3 seen spent (${S.kSlotsHeld(glad, cle, 'learn')})`);
  const h = S.kHeld(glad, cle);
  check(h > 0, `learn reads it as held (${h.toFixed(1)})`);
  cle.slotSeenF = 0; cle.slotTopF = 0;          // a new fight: blind remembers nothing of the last one, learn the day
  check(S.kSlotsHeld(glad, cle, 'blind') === 0 && S.kSlotsHeld(glad, cle, 'learn') === P[2] - 3, 'blind forgets the last fight; learn keeps the day');
  S.know = { party: 'open', foes: 'open' };
  const open = S.kHeld(glad, cle), lv = cle.slots.reduce((s, n, k) => s + n * (k + 1), 0);
  check(open > 0 && lv > 0, `open mode still reads the real slots (${lv} slot levels, ${open.toFixed(1)})`);
  check(S.kHeld(wiz, glad) === 0, 'the party reads nothing held (dprKitPC 0)');
}

section('AI backlog 1: our hit points are not all worth the same (worthRiskPC, worthHeal)');
{
  const b = R2.board([[R2.pc('Fighter'), 3, 5], [R2.pc('Cleric'), 3, 7], [R2.pc('Rogue'), 4, 6]], [[R2.srd('Gladiator'), 10, 6]], {});
  const [fig, cle] = b.p, glad = b.f[0], S = b.s, W = cle.v2P.w;
  const fv = S.v2WorthOf(fig, fig, 1), cv = S.v2WorthOf(cle, cle, 1);
  check(W.worthRiskPC > 0 && !glad.v2P.w.worthRisk, 'the party guards its key members\' hit points; monsters do not (worthRisk 0)');
  check(cv > fv, `the Cleric is worth more per hit point than the Fighter (${cv.toFixed(2)} against ${fv.toFixed(2)})`);
  const was = W.worthHeal; W.worthHeal = 0; S._worthC = null;
  const c0 = S.v2WorthOf(cle, cle, 1);
  W.worthHeal = was; S._worthC = null;
  check(c0 < cv, `her heals count in her worth before anyone is hurt (${c0.toFixed(2)} without, ${cv.toFixed(2)} with)`);
}

section('Target value: drawing fire off the others (danger.draw)');
{
  // a Gladiator at (10, 6) reaches the Wizard at (5, 6); the Fighter weighs a square in its reach against one far away
  const b = R2.board([[R2.pc('Fighter'), 2, 2], [R2.pc('Wizard'), 5, 6]], [[R2.srd('Gladiator'), 10, 6]], {});
  const [fig] = b.p, S = b.s, ctx = S.v2Ctx(fig, 30);
  const near = ctx.danger.draw(9, 6), far = ctx.danger.draw(2, 15);
  check(fig.v2P.w.drawFire > 0 && near > 0 && far === 0, `a square the Gladiator reaches takes some of its attacks off the Wizard (${near.toFixed(1)}), one it can't reach none (${far})`);
  const z = R2.board([[R2.pc('Fighter'), 2, 2]], [[R2.srd('Zombie'), 10, 6], [R2.srd('Zombie'), 12, 6]], {});
  check(z.f[0].v2P.w.drawFire === 0, 'mindless monsters weigh no fire drawn for others');
}

section('Target value: Parry is worth the hit it stops, nothing after it');
{
  const b = R2.board([[R2.pc('Fighter'), 9, 6]], [[R2.srd('Gladiator'), 10, 6]], {});
  const fig = b.p[0], gl = b.f[0], S = b.s, parry = gl.actions.find(x => x.actionSlot === 4 && x.buff && x.buff.ac !== undefined);
  const a = fig.actions.find(x => x.type === 'atk' && x.actionSlot === 0), ac = S.ac(gl);
  const S0 = m => ({ att: fig, tgt: gl, a, r: 14, d: 14, toHit: 0, total: ac + m, ac, hit: true, crit: false });
  S._strikeBy = fig; S._strikesLeft = 1;
  const stops = S.reactShieldValue(S0(1), gl, parry), wont = S.reactShieldValue(S0(6), gl, parry);
  const asShield = S.reactShieldValue(S0(6), gl, Object.assign({}, parry, { buff: Object.assign({}, parry.buff, { duration: '1 round' }) }));
  S._strikeBy = null; S._strikesLeft = 0;
  check(parry && parry.buff.duration === 'until next attack taken' && stops > 0 && wont === 0 && asShield > 0,
    `Parry: the hit it turns into a miss (${stops.toFixed(1)}), nothing for one it can't stop (${wont}); the same bonus lasting the round would be worth the swing still to come (${asShield.toFixed(1)})`);
}

section('Target value: a push from a failed save is worth where it lands (v2PushValue)');
{
  // a Druid at (9, 5) beside a Bandit Captain at (10, 5); the ledge board puts both on a 20-ft rise (x 9-11) above open ground
  const ledge = {}; for (let y = 0; y < 16; y++) for (let x = 9; x <= 11; x++) ledge[x + ',' + y] = { h: 4 };
  const mk = cells => { const b = R2.board([[R2.pc('Druid'), 9, 5]], [[R2.srd('Bandit Captain'), 10, 5]], { cells }); const d = b.p[0]; return { S: b.s, d, cap: b.f[0], tw: d.actions.find(a => /^Thunderwave/.test(a.name)) }; };
  const L = mk(ledge), F = mk({});
  const pp = L.S.pushPath(L.d, L.cap, 10);
  check(L.tw && pp.x === 12 && pp.y === 5 && pp.drop === 4, `pushPath: 10 ft off the rise to (${pp.x}, ${pp.y}), a 20-ft drop (${pp.drop})`);
  const hp0 = L.cap.hp; L.S.push(L.d, L.cap, 10);
  check(L.cap.x === pp.x && L.cap.y === pp.y && L.cap.hp < hp0 && L.S.has(L.cap, ['Prone']), 'push lands where pushPath said, and the fall hurts and knocks it prone');
  const L2 = mk(ledge), vL = L2.S.v2PushValue(L2.d, L2.tw, L2.cap, L2.S.v2Ctx(L2.d, 30)), vF = F.S.v2PushValue(F.d, F.tw, F.cap, F.S.v2Ctx(F.d, 30));
  check(vF > 0 && vL > vF + 5, `Thunderwave's push: out of reach on flat ground (${vF.toFixed(1)}), off a ledge more (the fall and Prone: ${vL.toFixed(1)})`);
}

section('The v2 custom mechanics in the scoring: what each side knows of a trait (kTraits)');
const VOC = (() => {
  const warden = () => R2.file('ashen-warden.txt');
  // a board with the trait holders found (tNearSetup), knowledge `know` for both sides
  const board = (party, foes, opts) => { const b = R2.board(party, foes, opts); b.s.tNearSetup(); return b; };
  const spell = (u, re) => u.actions.find(a => re.test(a.name));
  return { warden, board, spell };
})();
for (const know of ['open', 'blind', 'learn']) {
  const b = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 5]], { know: { party: know, foes: know } });
  const S = b.s, w = b.p[0], aw = b.f[0];
  const names = () => S.kTraits(w, aw, 'beforeDamaged').map(t => t.name).join(',');
  const before = names();
  check(S.kTraits(aw, aw, 'beforeDamaged').length === 1, `${know}: its own side reads its traits`);
  S.damage(w, aw, 12, { type: 'fire' });
  const after = names();
  check(know === 'open' ? before === 'Fire Absorption' && after === before : before === '' && after === 'Fire Absorption',
    `${know}: Fire Absorption known ${know === 'open' ? 'from the start' : 'only once the party has seen it absorb a hit'} (before "${before}", after "${after}")`);
  if (know !== 'open') {
    // the next fight: a fresh Warden of the same kind; blind forgets, learn remembers for the day
    const S2 = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 5]], { know: { party: know, foes: know } }).s;
    S2.mem = S.mem;
    const w2 = S2.units[0], aw2 = S2.units[1];
    check(S2.kTraits(w2, aw2, 'beforeDamaged').length === (know === 'learn' ? 1 : 0), `${know}: next fight, the same kind of creature: ${know === 'learn' ? 'remembered' : 'not known again until seen'}`);
  }
}
{
  // a bare +N to a roll is never "seen"
  const b = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 5]], { know: { party: 'blind', foes: 'blind' } });
  const kw = b.s.units[1].traits.nearSave[0];
  b.s.learnTrait(b.s.units[1], kw);
  check(b.s.kTraits(b.p[0], b.s.units[1], 'nearSave').length === 0, 'Kindled Ward (+2 to saves) is not something the table sees fire');
}

section('The v2 custom mechanics in the scoring: absorption (C7, vocab.absorb)');
{
  // the Wizard 40 ft from the Warden (Fire Absorption) and from a plain twin with no traits
  const twin = () => { const m = VOC.warden(); m.id = 'twin'; m.name = 'Plain Warden'; delete m.ext.traits; return m; };
  const b = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 3], [twin(), 12, 9]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, w = b.p[0], [aw, pw] = b.f, ctx = S.v2Ctx(w, 30), fb = VOC.spell(w, /^Fire Bolt/), rf = VOC.spell(w, /^Ray Of Frost/);
  const vA = S.v2Value(w, fb, aw, ctx), vP = S.v2Value(w, fb, pw, ctx), fo = {};
  const eA = S.expected(w, fb, aw, fo);
  check(eA === 0 && fo.feed > 5 && S.expected(w, fb, pw) > 5, `Fire Bolt on Fire Absorption: no damage expected (${eA}), ${fo.feed.toFixed(1)} HP fed; on the plain twin ${S.expected(w, fb, pw).toFixed(1)}`);
  check(vA.val < 0 && vP.val > 0,`so it is worth less than nothing (${vA.val.toFixed(1)}) where the twin is worth ${vP.val.toFixed(1)}`);
  check(Math.abs(S.v2Value(w, rf, aw, ctx).val - S.v2Value(w, rf, pw, ctx).val) < 1e-9, 'Ray of Frost (cold) is worth the same on both');
  // off: the old reading
  w.v2P = JSON.parse(JSON.stringify(w.v2P)); w.v2P.vocab.absorb = 0;
  check(S.expected(w, fb, aw) === S.expected(w, fb, pw), 'vocab.absorb 0: the absorption is not read (the old play)');
}
{
  // a mix: "slashing + fire" half absorbed, a reduce word per instance
  const m = VOC.warden(); m.ext.traits = [{ name: 'Ember Hide', when: 'beforeDamaged', if: [{ dmgType: ['fire'] }], do: [{ absorb: true }] }, { name: 'Plates', when: 'beforeDamaged', do: [{ reduce: 3 }] }];
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[m, 5, 5]], { know: { party: 'open', foes: 'open' } });
  const f = b.p[0], aw = b.f[0], sw = f.actions.find(a => a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5);
  const k1 = b.s.kAbsorb(f, Object.assign({}, sw, { ext: Object.assign({}, sw.ext, { damageType: 'slashing + fire' }) }), aw), k2 = b.s.kAbsorb(f, sw, aw);
  check(k1 && k1.share === 0.5 && k1.reduce === 3 && k2 && k2.share === 0 && k2.reduce === 3, `kAbsorb: a mixed slashing + fire swing half absorbed after 3 off (${JSON.stringify(k1)}); plain slashing only reduced (${JSON.stringify(k2)})`);
}
{
  // its own side: a Fireball that catches an absorbing ally is cheaper than one that catches a plain one (vocab.absorbAlly)
  const mage = () => R2.file('mage-2014.txt');
  const b = VOC.board([[R2.pc('Fighter'), 20, 5]], [[mage(), 4, 5], [VOC.warden(), 19, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, mg = b.f[0], aw = b.f[1], fbl = VOC.spell(mg, /^Fireball/);
  const twin = R2.file('ashen-warden.txt'); delete twin.ext.traits;
  const b2 = VOC.board([[R2.pc('Fighter'), 20, 5]], [[mage(), 4, 5], [twin, 19, 5]], { know: { party: 'open', foes: 'open' } });
  aw.hp = 60; b2.f[1].hp = 60;
  check(fbl && S.friendPenalty(mg, fbl, [aw]) < 0 && b2.s.friendPenalty(b2.f[0], VOC.spell(b2.f[0], /^Fireball/), [b2.f[1]]) > 0,
    `a Mage's Fireball on a hurt Warden ally is a heal (${S.friendPenalty(mg, fbl, [aw]).toFixed(1)}), on a plain twin a cost (${b2.s.friendPenalty(b2.f[0], VOC.spell(b2.f[0], /^Fireball/), [b2.f[1]]).toFixed(1)})`);
}

section('The v2 custom mechanics in the scoring: retaliation (C3, vocab.retaliate)');
{
  const thorns = [{ name: 'Thorns', when: 'onDamaged', if: [{ attack: true }, { melee: true }, { within: 5 }], do: [{ damage: { dice: '2d10', type: 'fire' } }] }];
  const ogre = tr => { const m = R2.srd('Ogre'); m.ext.traits = tr; return m; };
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[ogre(thorns), 5, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], o = b.f[0];
  const melee = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5), bow = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && (a._range || 5) > 30);
  const r5 = S.v2Retal(f, melee, o, 5), r10 = S.v2Retal(f, melee, o, 10), rb = bow ? S.v2Retal(f, bow, o, 5) : 0;
  check(r5 > 5 && r5 < 22 && r10 === 0 && rb === 0, `Thorns: a melee swing from 5 ft expects ${r5.toFixed(1)} back (hits × 11), from 10 ft none (${r10}), a bow shot none (${rb})`);
  const blind = VOC.board([[R2.pc('Fighter'), 4, 5]], [[ogre(thorns), 5, 5]], { know: { party: 'blind', foes: 'blind' } });
  check(blind.s.v2Retal(blind.p[0], melee, blind.f[0], 5) === 0, 'blind: unknown until it has hurt someone');
  const once = VOC.board([[R2.pc('Fighter'), 4, 5]], [[ogre([Object.assign({}, thorns[0], { reaction: true })]), 5, 5]], { know: { party: 'open', foes: 'open' } });
  const ro = once.s.v2Retal(once.p[0], melee, once.f[0], 5);
  check(ro > 0 && ro < r5, `a reaction retaliation fires once: ${ro.toFixed(1)} expected (the chance any hit lands × 11) against ${r5.toFixed(1)}`);
}

section('The v2 custom mechanics in the scoring: phases (C1, kRevive; vocab.revive off by default)');
{
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 5, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], aw = b.f[0];
  check(S.kRevive(f, aw) === 95, `Undying Core: it comes back with half of 190 (${S.kRevive(f, aw)})`);
  S.tMark(aw, aw.traits.afterDamaged.find(t => t.name === 'Undying Core'));
  check(S.kRevive(f, aw) === 0, 'used (once a day): nothing left to come back with');
  const bb = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 5, 5]], { know: { party: 'blind', foes: 'blind' } });
  check(bb.s.kRevive(bb.p[0], bb.f[0]) === 0, 'blind: unknown before it is seen (and once seen it is spent)');
  // with the weight on, a near-dead Warden's kill is worth less than a near-dead twin's
  const twin = R2.file('ashen-warden.txt'); delete twin.ext.traits;
  const b2 = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 5, 5], [twin, 5, 7]], { know: { party: 'open', foes: 'open' } });
  const F = b2.p[0]; F.v2P = JSON.parse(JSON.stringify(F.v2P)); F.v2P.vocab.revive = 1;
  b2.f.forEach(o => { o.hp = 8; });
  const sw = F.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5), cx = b2.s.v2Ctx(F, 30);
  const vR = b2.s.v2Value(F, sw, b2.f[0], cx).val, vT = b2.s.v2Value(F, sw, b2.f[1], cx).val;
  check(vR < vT - 5, `vocab.revive 1: dropping it is not a kill (${vR.toFixed(1)} against ${vT.toFixed(1)} for the twin)`);
}

section('The v2 custom mechanics in the scoring: movement triggers (C6, vocab.enter)');
{
  // a Barbarian 35 ft from an Ogre whose reach of 10 ft stops anyone who walks in (no save): walking in leaves it 10 ft short, a handaxe does not
  const halt = [{ name: 'Halt', when: 'foeEnters', if: [{ within: 10 }, { foe: true }], do: [{ stop: true }] }];
  const pick = off => {
    const og = R2.srd('Ogre'); og.ext.traits = halt;
    const b = VOC.board([[R2.pc('Barbarian'), 3, 5]], [[og, 11, 5]], { know: { party: 'open', foes: 'open' } });
    const S = b.s, br = b.p[0];
    if (off) { br.v2P = JSON.parse(JSON.stringify(br.v2P)); br.v2P.vocab.enter = 0; }
    S.current = br; br.turnNo = 1; S._mn = br.n || 1;
    const o = S.v2Turn(br, 40, false);
    return { a: o && o.off ? o.off.pl.a.name : o && o.mode, d: o ? S.distXY(o.x, o.y, b.f[0]) : -1 };
  };
  const on = pick(false), off = pick(true);
  check(/Handaxe/.test(on.a) && on.d > 10 && /Greataxe/.test(off.a) && off.d <= 5,
    `a known stop on entering: it throws a handaxe from outside the reach (${on.a} at ${on.d} ft); vocab.enter 0: it walks in for the greataxe (${off.a} at ${off.d} ft)`);
}

section('The v2 custom mechanics in the scoring: interposing (C5, vocab.guard, vocab.guardPos)');
{
  // a Fighter beside a Goblin Warrior that the Warden (Shield the Forge, 5 ft) stands next to, and beside a lone one
  const gob = () => R2.srd('Goblin Warrior');
  const b = VOC.board([[R2.pc('Fighter'), 9, 5], [R2.pc('Fighter'), 9, 12]], [[VOC.warden(), 11, 4], [gob(), 10, 5], [gob(), 10, 12]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], [aw, g1, g2] = b.f, ctx = S.v2Ctx(f, 30);
  const sw = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5);
  const G = S.v2Guards(f, sw, g1);
  check(G && G[0].g === aw && G[0].frac > 0.4 && G[0].frac <= 1 && !S.v2Guards(f, sw, g2), `the Warden guards the goblin beside it: it takes ${G ? (G[0].frac * 100).toFixed(0) : '-'}% of a two-swing routine's damage (the first hit); the lone goblin has no guard`);
  const c1 = S.v2Value(f, sw, g1, ctx), v1 = c1.val, W = f.v2P.w;
  S.v2GuardAdj(f, sw, g1, ctx, c1);
  const moved = S.expected(f, sw, g1) * G[0].frac, onG = Math.min(moved * S.kMult(f, sw, aw), S.kHp(f, aw) + W.overkill) * (1 + S.kDprW(f, aw) / W.dprScale) * W.damage;
  check(Math.abs(c1.val - (v1 * (1 - G[0].frac) + onG)) < 1e-6 && onG > 0,
    `so the swing is worth the goblin's share (${(v1 * (1 - G[0].frac)).toFixed(1)} of ${v1.toFixed(1)}) plus the moved hit on the Warden at the Warden's worth (${onG.toFixed(1)})`);
  aw.reaction = false;
  check(!S.v2Guards(f, sw, g1), 'with its reaction spent, it guards nobody this round');
  // the guard: a square by a goblin about to be hit is worth something
  aw.reaction = true;
  const spots = S.v2GuardSpots(aw, S.v2Ctx(aw, 30));
  check(spots.length >= 1 && spots.every(s => s.R === 5 && s.v > 0), `Shield the Forge: squares within 5 ft of a goblin under pressure are worth ${spots.map(s => s.v.toFixed(1)).join(', ')}`);
}

section('The v2 custom mechanics in the scoring: auras (C2, vocab.roll, vocab.auraDmg, vocab.auraSave)');
{
  // Kindled Ward (+2 to saves within 10 ft of the Warden): the party's estimate of a goblin's save, beside the Warden and away from it
  const gob = () => R2.srd('Goblin Warrior');
  for (const know of ['open', 'blind']) {
    const b = VOC.board([[R2.pc('Wizard'), 3, 5]], [[VOC.warden(), 12, 5], [gob(), 11, 7], [gob(), 20, 12]], { know: { party: know, foes: know } });
    const S = b.s, w = b.p[0], [, g1, g2] = b.f;
    const d1 = S.kSave(w, g1, 'dex') - S.kSaveBase(w, g1, 'dex'), d2 = S.kSave(w, g2, 'dex') - S.kSaveBase(w, g2, 'dex');
    check(know === 'open' ? d1 === 2 && d2 === 0 : d1 === 0 && d2 === 0,
      `${know}: Kindled Ward adds ${d1} to the goblin beside the Warden, ${d2} to the one away${know === 'blind' ? ' (a quiet +2 is never seen, so blind never counts it)' : ''}`);
  }
  // a foe-side aura on attack rolls (disadvantage within 10 ft): read from the square the attacker would stand on
  const smoky = gob(); smoky.ext.traits = [{ name: 'Smoke Veil', when: 'nearAttack', if: [{ within: 10 }, { foe: true }], do: [{ disadvantage: true }] }]; smoky.ext.traitsV = 1;
  const b = VOC.board([[R2.pc('Fighter'), 3, 5]], [[smoky, 12, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], sg = b.f[0];
  const near = S.v2RollAt(f, 10, 5), far = S.v2RollAt(f, 3, 5);
  check(near && near.dis && !near.adv && !far, `Smoke Veil: a Fighter's attack rolls from 10 ft of it have disadvantage (${JSON.stringify(near)}), from 45 ft nothing (${JSON.stringify(far)})`);
  const bow = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves);
  const p0 = S.hitChance(f, sg, bow), p1 = S.hitChance(f, sg, bow, near);
  check(p1 < p0 - 0.05, `so the hit chance it plans with drops from ${p0.toFixed(2)} to ${p1.toFixed(2)} there`);
  // a damage aura (3d6 fire to a foe starting its turn within 10 ft) is danger on the squares it covers
  const searing = () => { const m = R2.srd('Ogre'); m.ext.traits = [{ name: 'Searing Heat', when: 'nearTurnStart', if: [{ within: 10 }, { foe: true }], do: [{ damage: { dice: '3d6', type: 'fire' } }] }]; m.ext.traitsV = 1; return m; };
  const dz = (m, V) => {
    const bb = VOC.board([[R2.pc('Wizard'), 3, 5]], [[m, 14, 5]], { know: { party: 'open', foes: 'open' } });
    if (V !== undefined) bb.p[0].v2P.vocab = Object.assign({}, bb.p[0].v2P.vocab, { auraDmg: V });
    const D = bb.s.v2Danger(bb.p[0], bb.f, bb.p);
    return D.at(12, 5);
  };
  const dHot = dz(searing()), dPlain = dz(R2.srd('Ogre')), dOff = dz(searing(), 0);
  check(dHot > dPlain + 8 && Math.abs(dOff - dPlain) < 1e-9, `Searing Heat: a square 10 ft from the Ogre is ${dHot.toFixed(1)} danger, ${dPlain.toFixed(1)} without it (${dOff.toFixed(1)} with auraDmg 0)`);
}

section('The v2 custom mechanics in the scoring: target effects (C9, vocab.hitDmg, vocab.hitFx off by default)');
{
  const giant = traits => { const m = R2.srd('Hill Giant'); m.ext.traits = traits; m.ext.traitsV = 1; return m; };
  const trip = [{ name: 'Tripping Slam', when: 'onHit', do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 14 } } }] }];
  const sear = [{ name: 'Searing Club', when: 'onHit', do: [{ damage: { dice: '2d8', type: 'fire' } }] }];
  const second = [{ name: 'Second Blow', when: 'onHit', if: [{ nthHit: 2 }], do: [{ damage: { dice: '2d8', type: 'fire' } }] }];
  const at = (traits, V) => {
    const b = VOC.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Rogue'), 10, 8]], [[giant(traits), 12, 5]], { know: { party: 'open', foes: 'open' } });
    const S = b.s, g = b.f[0], f = b.p[0];
    g.v2P.vocab = Object.assign({}, g.v2P.vocab, V || {});
    const ctx = S.v2Ctx(g, 30), ma = g.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && (a.targets || 1) > 1);
    return { S, g, f, ctx, ma, p: S.hitChance(g, f, ma), fx: () => S.v2HitFx(g, ma, f, ctx, 0) };
  };
  const T0 = at(trip), T1 = at(trip, { hitFx: 1 });
  const tv = T1.fx();
  T1.S.fallProne(T1.f);
  check(T0.fx() === 0 && tv > 0 && T1.fx() === 0, `Tripping Slam: worth ${tv.toFixed(1)} on a standing Fighter with hitFx on, nothing on one already prone, nothing with hitFx 0 (the default)`);
  const D = at(sear), dv = D.fx(), one = D.S.v2FxValue(D.g, D.ma, D.f, sear[0].do, D.ctx).dmg;
  check(one > 0 && Math.abs(dv - D.p * 2 * one) < 1e-9, `Searing Club: each hit's 2d8 fire is priced as damage (${one.toFixed(1)}), × the expected hits of a two-swing Multiattack (${(D.p * 2).toFixed(2)}) = ${dv.toFixed(1)}`);
  const N = at(second), nv = N.fx(), one2 = N.S.v2FxValue(N.g, N.ma, N.f, second[0].do, N.ctx).dmg;
  check(Math.abs(nv - N.p * N.p * one2) < 1e-9, `on the second hit only: the chance both swings hit (${(N.p * N.p).toFixed(2)}) × its worth`);
}

section('The v2 custom mechanics in the scoring: marks (C4, vocab.mark, vocab.markBreak)');
{
  // a Hill Giant with the Cinder Brand (every hit marks, up to 2; a hit on 2 marks: Str DC 16 or Prone, and clear) and a two-swing Multiattack
  const brand = [
    { name: 'Cinder Brand', when: 'onHit', if: [{ marked: { name: 'Cinder', min: 2 } }], do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 16 } } }, { unmark: 'Cinder' }] },
    { name: 'Cinder Brand', when: 'onHit', do: [{ mark: { name: 'Cinder', cap: 2 } }] },
  ];
  const at = know => {
    const m = R2.srd('Hill Giant'); m.ext.traits = brand; m.ext.traitsV = 1;
    const b = VOC.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Monk'), 10, 9]], [[m, 12, 5]], { know: { party: know, foes: know } });
    const S = b.s, g = b.f[0], f = b.p[0], ma = g.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && (a.targets || 1) > 1);
    return { S, g, f, ma, ctx: S.v2Ctx(g, 30), p: S.hitChance(g, f, ma), set: n => { f.tMarks = { [g.uid + '|Cinder']: n }; } };
  };
  const B = at('open'), one = B.S.v2FxValue(B.g, B.ma, B.f, brand[0].do, B.ctx).ctl, got = [];
  for (const n of [0, 1, 2]) { B.set(n); got.push(B.S.v2HitFx(B.g, B.ma, B.f, B.ctx, 0)); }
  const want = [0, B.p * B.p * one, (1 - Math.pow(1 - B.p, 2)) * one];
  check(one > 0 && got.every((x, i) => Math.abs(x - want[i]) < 1e-9), `the giant's two swings set the Brand off: with 0 marks never, 1 mark both must hit (${got[1].toFixed(2)}), 2 marks any hit (${got[2].toFixed(2)})`);
  // the marked side: the giant is worth more to drop while a Fighter carries a mark one hit short
  B.set(0); const t0 = B.S.v2MarkThreat(B.f, B.g, B.S.v2Ctx(B.f, 30));
  B.set(1); const t1 = B.S.v2MarkThreat(B.f, B.g, B.S.v2Ctx(B.f, 30));
  const L = at('blind'); L.set(1); const tb = L.S.v2MarkThreat(L.f, L.g, L.S.v2Ctx(L.f, 30));
  check(t0 === 0 && t1 > 0 && tb === 0, `the party prices the pending Brand at ${t1.toFixed(1)} with a mark on the Fighter (0 with none; 0 in blind before it has seen the Brand go off)`);
}

section('The v2 custom mechanics in the scoring: distance conditions (C10, vocab.dist)');
{
  // Lone Furnace (advantage while no ally is within 30 ft), read on the square the Warden would attack from
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 14, 5], [R2.srd('Goblin Warrior'), 24, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, aw = b.f[0], own = S.v2OwnRoll(aw);
  S._mn = aw.n;
  const far = S.v2RollAt(aw, 6, 5, own), near = S.v2RollAt(aw, 18, 5, own);
  check(own && own.length === 1 && own[0].name === 'Lone Furnace' && far && far.adv && !near, `Lone Furnace: attacking from 35 ft or more off the goblin the Warden has advantage (${JSON.stringify(far)}), from beside it none (${JSON.stringify(near)})`);
  aw.v2P.vocab = Object.assign({}, aw.v2P.vocab, { dist: 0 });
  check(!S.v2RollAt(aw, 6, 5, own), 'with vocab.dist 0 it is not read');
}

} // part custom
