/* =====================================================================
   SPELL DATA — the combat-relevant spells a monster statblock is likely to list,
   in a compact form the statblock parser turns into actions.
   Fields:
     L      spell level (0 = cantrip)
     k      'atk' (spell attack) · 'save' (save for damage) · 'heal' · 'buff' · 'debuff' · 'shield'
     d      damage / healing dice at base level (cantrips: per die count, scaled by caster level)
     mod    true: add the spellcasting modifier to the dice (Cure Wounds, Healing Word…)
     sv     save ability · h: half damage on a save
     a      area [shape, size] · r: range in feet (0 = self) · t: creatures caught / hits made
     c      concentration · u: extra dice per slot level above · ut: extra targets per slot level
     b      buff object (buff/debuff spells) · tg: 'self' | 'ally' for buffs
     dm     k 'atk': add the spellcasting modifier to the damage (Spiritual Weapon)
     bonus  cast as a bonus action · react: cast as a reaction
     tmp    heal is temporary hit points · types: only works on these creature types
     e      extra ext fields (War Table)
     dt     damage type (set from the DT table at the bottom)
     sm     k 'summon': the creature it makes and how (ext.summon: docs/ai-v2.md "Summons and companions"); the plain export leaves it out (wtOnly)
   Spells not listed here (utility, movement, the 2024 Conjure spells, which are areas of spirits) are skipped with a note.
   ===================================================================== */
(function (root) {
'use strict';
// the undead of Animate Dead and Create Undead (SRD 5.2 stat blocks, as the statblock reader writes them)
const SKELETON = { name: 'Skeleton', type: 'undead', hp: 13, AC: 14, saveBonus: 0, ext: { size: 'Medium', speed: 30, initBonus: 3, senses: { dark: 60 }, passive: 9, scores: { str: 10, dex: 16, con: 15, int: 6, wis: 8, cha: 5 },
  saves: { str: 0, dex: 3, con: 2, int: -2, wis: -1, cha: -3 }, immune: ['poison'], vulnerable: ['bludgeoning'], condImmune: ['exhaustion', 'poisoned'] },
  actions: [{ name: 'Shortsword', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6 + 3', toHit: 5, target: 'enemy with most HP', ext: { range: 5, damageType: 'piercing' } },
    { name: 'Shortbow', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6 + 3', toHit: 5, target: 'enemy with most HP', ext: { range: 80, damageType: 'piercing' } }] };
const GHOUL = { name: 'Ghoul', type: 'undead', hp: 22, AC: 12, saveBonus: 0, ext: { size: 'Medium', speed: 30, initBonus: 2, senses: { dark: 60 }, passive: 10, scores: { str: 13, dex: 15, con: 10, int: 7, wis: 10, cha: 6 },
  saves: { str: 1, dex: 2, con: 0, int: -2, wis: 0, cha: -2 }, immune: ['poison'], condImmune: ['charmed', 'exhaustion', 'poisoned'] },
  actions: [{ name: 'Multiattack (2 Bite)', actionSlot: 0, freq: 'at will', condition: 'default', targets: 2, type: 'atk', dpr: '1d6 + 2 + 1d6', toHit: 4, target: 'enemy with most HP',
      ext: { range: 5, damageType: 'piercing + necrotic', damageMix: [['piercing', 5], ['necrotic', 3]] } },
    { name: 'Claw', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d4 + 2', toHit: 4, target: 'enemy with most HP', ext: { range: 5, damageType: 'slashing', riderSave: 'con' },
      riderEffect: { dc: 10, buff: { duration: '1 round', condition: 'Paralyzed' } } }] };
const S = {
  // ---- cantrips ----
  'acid splash':      { L: 0, k: 'save', d: '1d6', sv: 'dex', a: ['sphere', 5], r: 60, t: 2 },
  'chill touch':      { L: 0, k: 'atk', d: '1d10', r: 5, e: { onHit: { noHeal: 'end' } } },          // the target regains no hit points until the end of the caster's next turn
  'eldritch blast':   { L: 0, k: 'atk', d: '1d10', r: 120, beams: true },
  'fire bolt':        { L: 0, k: 'atk', d: '1d10', r: 120 },
  'frostbite':        { L: 0, k: 'save', d: '1d6', sv: 'con', r: 60 },
  'infestation':      { L: 0, k: 'save', d: '1d6', sv: 'con', r: 30 },
  'mind sliver':      { L: 0, k: 'save', d: '1d6', sv: 'int', r: 60, rider: { duration: '1 round', save: '-1d4', nextSave: true } },
  'poison spray':     { L: 0, k: 'atk', d: '1d12', r: 30 },
  'primal savagery':  { L: 0, k: 'atk', d: '1d10', r: 5 },
  'produce flame':    { L: 0, k: 'atk', d: '1d8', r: 60 },          // the hurl (a Magic action); lighting it (a bonus action) is left out
  'ray of frost':     { L: 0, k: 'atk', d: '1d8', r: 60, e: { onHit: { slow: 10 } } },
  'sacred flame':     { L: 0, k: 'save', d: '1d8', sv: 'dex', r: 60 },
  'shocking grasp':   { L: 0, k: 'atk', d: '1d8', r: 5, e: { onHit: { noReactions: true } } },
  'sorcerous burst':  { L: 0, k: 'atk', d: '1d8', r: 120, e: { explode: true } },
  'starry wisp':      { L: 0, k: 'atk', d: '1d8', r: 60 },
  'sword burst':      { L: 0, k: 'save', d: '1d6', sv: 'dex', a: ['emanation', 5], r: 5, t: 2 },
  'thorn whip':       { L: 0, k: 'atk', d: '1d6', r: 30, e: { onHit: { pull: 10 } } },
  'toll the dead':    { L: 0, k: 'save', d: '1d8', sv: 'wis', r: 60, e: { dprIfHurt: '1d12' } },
  'vicious mockery':  { L: 0, k: 'save', d: '1d6', sv: 'wis', r: 60, rider: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' } },
  'word of radiance': { L: 0, k: 'save', d: '1d6', sv: 'con', a: ['emanation', 5], r: 5, t: 2 },
  // ---- 1st level ----
  'arms of hadar':    { L: 1, k: 'save', d: '2d6', sv: 'str', h: true, a: ['emanation', 10], r: 10, t: 3, u: '1d6', e: { onHit: { noReactions: true } } },
  'armor of agathys': { L: 1, k: 'heal', d: '5', tmp: true, bonus: true, tg: 'self', u: '5', e: { retaliate: { dmg: 5, perLevel: true } } },
  'bane':             { L: 1, k: 'debuff', sv: 'cha', c: true, r: 30, t: 3, ut: 1, b: { duration: 'entire encounter', toHit: '-1d4', save: '-1d4' } },
  'bless':            { L: 1, k: 'buff', c: true, r: 30, t: 3, ut: 1, tg: 'ally', b: { duration: 'entire encounter', toHit: '1d4', save: '1d4' } },
  'burning hands':    { L: 1, k: 'save', d: '3d6', sv: 'dex', h: true, a: ['cone', 15], r: 15, t: 2, u: '1d6' },
  'cause fear':       { L: 1, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, ut: 1, b: { duration: 'repeat the save each round', condition: 'Frightened' } },
  'chromatic orb':    { L: 1, k: 'atk', d: '3d8', r: 90, u: '1d8', e: { leap: { range: 30 } } },
  'command':          { L: 1, k: 'debuff', sv: 'wis', r: 60, t: 1, ut: 1, b: { duration: '1 round', condition: 'Incapacitated' } },
  'cure wounds':      { L: 1, k: 'heal', d: '2d8', mod: true, r: 5, u: '2d8' },
  'dissonant whispers': { L: 1, k: 'save', d: '3d6', sv: 'wis', h: true, r: 60, u: '1d6', e: { onHit: { flee: true } } },
  'divine favor':     { L: 1, k: 'buff', bonus: true, tg: 'self', b: { duration: 'entire encounter', damage: '1d4' } },
  'entangle':         { L: 1, k: 'debuff', sv: 'str', c: true, a: ['cube', 20], r: 90, t: 3, b: { duration: 'repeat the save each round', condition: 'Restrained' }, e: { zone: { difficult: true }, minCatch: 3 } },
  'faerie fire':      { L: 1, k: 'debuff', sv: 'dex', c: true, a: ['cube', 20], r: 60, t: 3, b: { duration: 'entire encounter', condition: 'Is attacked with Advantage' } },
  'false life':       { L: 1, k: 'heal', d: '2d4 + 4', tmp: true, tg: 'self', u: '5' },
  'guiding bolt':     { L: 1, k: 'atk', d: '4d6', r: 120, u: '1d6', rider: { duration: 'until next attack taken', condition: 'Is attacked with Advantage' } },
  'healing word':     { L: 1, k: 'heal', d: '2d4', mod: true, bonus: true, r: 60, u: '2d4' },
  'hellish rebuke':   { L: 1, k: 'save', d: '2d10', sv: 'dex', h: true, react: true, r: 60, u: '1d10' },
  'hex':              { L: 1, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'entire encounter', damage: '1d6' }, e: { mark: { range: 90 }, sustain: true } },          // one creature; moving it is free (docs/ai-v2.md "Phase 8", 3)
  "hunter's mark":    { L: 1, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'entire encounter', damage: '1d6' }, e: { mark: { range: 90 }, sustain: true } },
  // the export adds the two; here the shard is the attack and the cold bursts on the target and those within 5 ft, hit or miss (upcast on the burst)
  'ice knife':        { L: 1, k: 'atk', d: '1d10 + 2d6', r: 60, e: { wtDpr: '1d10', burst: { radius: 5, dice: '2d6', up: '1d6', save: 'dex', type: 'cold', self: true } } },
  'inflict wounds':   { L: 1, k: 'save', d: '2d10', sv: 'con', h: true, r: 5, u: '1d10' },
  'magic missile':    { L: 1, k: 'atk', d: '1d4 + 1', r: 120, hits: 3, ut: 1, auto: true, e: { darts: true } },
  'ray of sickness':  { L: 1, k: 'atk', d: '2d8', r: 60, u: '1d8', rider: { duration: '1 round', condition: 'Poisoned' } },
  'shield':           { L: 1, k: 'shield', react: true },
  'shield of faith':  { L: 1, k: 'buff', bonus: true, c: true, tg: 'ally', r: 60, b: { duration: 'entire encounter', ac: 2 } },
  "tasha's hideous laughter": { L: 1, k: 'debuff', sv: 'wis', c: true, r: 30, t: 1, ut: 1, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { saveOnDamage: 'adv', also: ['Prone'] } },
  'hideous laughter': { L: 1, k: 'debuff', sv: 'wis', c: true, r: 30, t: 1, ut: 1, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { saveOnDamage: 'adv', also: ['Prone'] } },
  'fog cloud':        { L: 1, k: 'debuff', c: true, a: ['sphere', 20], r: 120, t: 4, b: { duration: 'entire encounter', condition: 'Attacks with Disadvantage' }, e: { zone: { fog: true }, wtOnly: true, wtWhen: 'losing' } },
  'thunderwave':      { L: 1, k: 'save', d: '2d8', sv: 'con', h: true, a: ['cube', 15], r: 15, t: 2, u: '1d8', e: { onHit: { push: 10 } } },
  'witch bolt':       { L: 1, k: 'atk', d: '2d12', c: true, r: 60, u: '1d12', e: { wtDpr: '2d12', arc: '1d12', hold: 10 } },          // later turns: a bonus action for automatic 1d12 (docs/ai-v2.md "Witch Bolt")
  // ---- 2nd level ----
  'aganazzar\'s scorcher': { L: 2, k: 'save', d: '3d8', sv: 'dex', h: true, a: ['line', 30], r: 30, t: 2, u: '1d8' },
  'blindness/deafness': { L: 2, k: 'debuff', sv: 'con', r: 120, t: 1, ut: 1, b: { duration: 'repeat the save each round', condition: 'Blinded' } },
  'blur':             { L: 2, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', condition: 'Is attacked with Disadvantage' } },
  'flaming sphere':   { L: 2, k: 'save', d: '2d6', sv: 'dex', h: true, c: true, a: ['sphere', 5], r: 60, t: 1, u: '1d6', e: { zone: { dmg: true }, hold: 10 } },
  'hold person':      { L: 2, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, ut: 1, types: ['humanoid'], b: { duration: 'repeat the save each round', condition: 'Paralyzed' } },
  "melf's acid arrow": { L: 2, k: 'atk', d: '4d4 + 2d4', r: 90, u: '1d4', e: { wtDpr: '4d4', missHalf: true, later: { dice: '2d4', up: '1d4' } } },
  'acid arrow':       { L: 2, k: 'atk', d: '4d4 + 2d4', r: 90, u: '1d4', e: { wtDpr: '4d4', missHalf: true, later: { dice: '2d4', up: '1d4' } } },
  'misty step':       { L: 2, k: 'buff', bonus: true, tg: 'self', b: { duration: '1 round' }, e: { teleport: 30, wtOnly: true } },
  // light and sight (2024 text; docs/ai-v2.md "Phase 10"): Darkness is magical darkness (darkvision can't see through it; a zone like fog that
  // truesight and Devil's Sight see into); Invisibility ends when the target attacks, deals damage or casts (breakOnAct); See Invisibility
  // sees the Invisible; the buffs are War-Table-only stand-ins in a plain export
  'darkness':         { L: 2, k: 'debuff', c: true, a: ['sphere', 15], r: 60, t: 4, b: { duration: 'entire encounter', condition: 'Attacks with Disadvantage' }, e: { zone: { dark: true }, wtOnly: true } },
  'invisibility':     { L: 2, k: 'buff', c: true, r: 5, ut: 1, tg: 'ally', b: { duration: 'entire encounter', condition: 'Invisible' }, e: { breakOnAct: true } },
  'see invisibility': { L: 2, k: 'buff', tg: 'self', b: { duration: 'entire encounter' }, e: { seeInvis: true, wtOnly: true } },
  'mirror image':     { L: 2, k: 'buff', tg: 'self', b: { duration: 'entire encounter', damageTakenMultiplier: 0.29 }, e: { mirror: 3 } },
  'spiritual weapon': { L: 2, k: 'atk', d: '1d8', dm: true, bonus: true, c: true, r: 60, u: '1d8', e: { sustain: true, magical: true, melee: true, closeShot: true } },          // cast with its first attack, then a free bonus-action attack while it is held (dm: + the spellcasting modifier); a melee spell attack (no Disadvantage with a foe next to the caster)
  'moonbeam':       { L: 2, k: 'save', d: '2d10', sv: 'con', h: true, c: true, a: ['sphere', 5], r: 120, t: 1, u: '1d10', e: { zone: { dmg: true }, hold: 10, sustain: true } },
  'mind spike':       { L: 2, k: 'save', d: '3d8', sv: 'wis', h: true, c: true, r: 120, t: 1, u: '1d8' },          // the concentration only tracks where the target is (no fight effect: it ends as idle)
  'phantasmal force': { L: 2, k: 'save', d: '2d8', sv: 'int', c: true, r: 60, t: 1, e: { wtDpr: '2d8', dot: { dice: '2d8' } } },
  'ray of enfeeblement': { L: 2, k: 'debuff', sv: 'con', c: true, r: 60, t: 1, b: { duration: 'repeat the save each round', condition: 'Attacks with Disadvantage', damage: '-1d8' } },          // all its attacks (the text: Strength-based tests)
  'scorching ray':    { L: 2, k: 'atk', d: '2d6', r: 120, hits: 3 },
  'shatter':          { L: 2, k: 'save', d: '3d8', sv: 'con', h: true, a: ['sphere', 10], r: 60, t: 3, u: '1d8' },
  'suggestion':       { L: 2, k: 'debuff', sv: 'wis', c: true, r: 30, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { endsOnDamage: true } },
  'web':              { L: 2, k: 'debuff', sv: 'dex', c: true, a: ['cube', 20], r: 60, t: 3, b: { duration: 'repeat the save each round', condition: 'Restrained' }, e: { zone: { difficult: true } } },
  // ---- 3rd level ----
  // Daylight: sunlight in a 60-ft sphere, dim light 60 ft more; it ends a Darkness of 3rd level or lower it overlaps (zone.light). Fly: a fly speed of 60
  'daylight':         { L: 3, k: 'debuff', a: ['sphere', 60], r: 60, t: 4, b: { duration: 'entire encounter' }, e: { zone: { light: true }, wtOnly: true } },
  'fly':              { L: 3, k: 'buff', c: true, r: 5, ut: 1, tg: 'ally', b: { duration: 'entire encounter' }, e: { grantFly: 60 } },
  'bestow curse':     { L: 3, k: 'debuff', sv: 'wis', c: true, r: 5, t: 1, b: { duration: 'entire encounter', condition: 'Attacks with Disadvantage' } },
  'call lightning':   { L: 3, k: 'save', d: '3d10', sv: 'dex', h: true, c: true, a: ['sphere', 5], r: 120, t: 1, u: '1d10', e: { hold: 100, sustain: true } },
  'erupting earth':   { L: 3, k: 'save', d: '3d12', sv: 'dex', h: true, a: ['cube', 20], r: 120, t: 3, u: '1d12' },
  'fear':             { L: 3, k: 'debuff', sv: 'wis', c: true, a: ['cone', 30], r: 30, t: 3, b: { duration: 'repeat the save each round', condition: 'Frightened' } },
  'fireball':         { L: 3, k: 'save', d: '8d6', sv: 'dex', h: true, a: ['sphere', 20], r: 150, t: 4, u: '1d6' },
  'hypnotic pattern': { L: 3, k: 'debuff', sv: 'wis', c: true, a: ['cube', 30], r: 120, t: 4, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { endsOnDamage: true, speedMult: 0 } },
  'lightning bolt':   { L: 3, k: 'save', d: '8d6', sv: 'dex', h: true, a: ['line', 100], r: 100, t: 2, u: '1d6' },
  'mass healing word': { L: 3, k: 'heal', d: '2d4', mod: true, bonus: true, r: 60, t: 6, u: '1d4' },
  // a reaction against a spell cast within 60 ft (reactions.js counterCheck); the same action the sheet reader builds (CUSTOM there wins for sheets)
  'counterspell':     { L: 3, k: 'buff', react: true, tg: 'self', r: 60, b: { duration: '1 round' }, e: { counterspell: true, wtOnly: true } },
  'slow':             { L: 3, k: 'debuff', sv: 'wis', c: true, a: ['cube', 40], r: 120, t: 3, b: { duration: 'repeat the save each round', ac: -2 }, e: { slowed: true, speedMult: 0.5 } },
  'hunger of hadar':  { L: 3, k: 'save', d: '2d6', sv: 'dex', c: true, a: ['sphere', 20], r: 150, t: 4, u: '1d6', e: { zone: { dmg: true, difficult: true }, hold: 10 } },   // the cold damage on starting or entering; the acid at the end of the turn and the blinding dark are not modelled
  'spirit guardians': { L: 3, k: 'save', d: '3d8', sv: 'wis', h: true, c: true, a: ['emanation', 15], r: 15, t: 2, u: '1d8', selective: true, e: { zone: { dmg: true, follow: true, halve: true }, hold: 100 } },
  'stinking cloud':   { L: 3, k: 'debuff', sv: 'con', c: true, a: ['sphere', 20], r: 90, t: 3, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { also: ['Poisoned'] } },
  'vampiric touch':   { L: 3, k: 'atk', d: '3d6', c: true, r: 5, u: '1d6', e: { onHit: { drain: true } } },
  // ---- 4th level ----
  // removals (docs/ai-v2.md "Removed from the fight"): the target leaves the board; e.remove says how it comes back. The buff is the plain export's stand-in
  'banishment':       { L: 4, k: 'debuff', sv: 'cha', c: true, r: 30, t: 1, ut: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'banishment', conc: true }, hold: 10 } },
  // shape-change (docs/ai-v2.md "Phase 13"): the target takes a beast's body; the buff is the plain export's stand-in
  'polymorph':        { L: 4, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { shape: { kind: 'polymorph' }, hold: 10 } },
  'blight':           { L: 4, k: 'save', d: '8d8', sv: 'con', h: true, r: 30, t: 1, u: '1d8' },
  // an action-slot teleport of 500 ft (bringing a creature along is not modelled; docs/ai-v2.md "Boss kit self-care")
  'dimension door':   { L: 4, k: 'buff', tg: 'self', b: { duration: '1 round' }, e: { teleport: 500, wtOnly: true } },
  'confusion':        { L: 4, k: 'debuff', sv: 'wis', c: true, a: ['sphere', 10], r: 90, t: 3, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { confuse: true } },      // its d10 each turn (confusedTurn, encounter.js)
  "evard's black tentacles": { L: 4, k: 'save', d: '3d6', sv: 'str', c: true, a: ['cube', 20], r: 90, t: 3, rider: { duration: 'repeat the save each round', condition: 'Restrained' }, e: { zone: { dmg: true, difficult: true }, hold: 10 } },
  'black tentacles':  { L: 4, k: 'save', d: '3d6', sv: 'str', c: true, a: ['cube', 20], r: 90, t: 3, rider: { duration: 'repeat the save each round', condition: 'Restrained' }, e: { zone: { dmg: true, difficult: true }, hold: 10 } },
  'greater invisibility': { L: 4, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', condition: 'Invisible' } },
  'ice storm':        { L: 4, k: 'save', d: '2d10 + 4d6', sv: 'dex', h: true, a: ['sphere', 20], r: 300, t: 3, u: '1d10' },
  // a failure: Disadvantage, and the damage again on each failed repeat
  'phantasmal killer': { L: 4, k: 'save', d: '4d10', sv: 'wis', h: true, c: true, r: 120, t: 1, u: '1d10', rider: { duration: 'repeat the save each round', condition: 'Attacks with Disadvantage' }, e: { failDmg: { dice: '4d10', up: '1d10', type: 'psychic' } } },
  // the export keeps the average cut; here the three damage types are resisted
  'stoneskin':        { L: 4, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', damageTakenMultiplier: 0.6 }, e: { resist: ['bludgeoning', 'piercing', 'slashing'], realTypes: true } },
  'wall of fire':     { L: 4, k: 'save', d: '5d8', sv: 'dex', h: true, c: true, a: ['line', 60], r: 120, t: 2, u: '1d8', e: { zone: { dmg: true, opaque: true }, hold: 10 } },          // the wall is opaque (Phase 14)
  // ---- 5th level ----
  'cloudkill':        { L: 5, k: 'save', d: '5d8', sv: 'con', h: true, c: true, a: ['sphere', 20], r: 120, t: 3, u: '1d8', e: { zone: { dmg: true }, hold: 10 } },
  'cone of cold':     { L: 5, k: 'save', d: '8d8', sv: 'con', h: true, a: ['cone', 60], r: 60, t: 4, u: '1d8' },
  'destructive wave': { L: 5, k: 'save', d: '10d6', sv: 'con', h: true, a: ['emanation', 30], r: 30, t: 3, selective: true, rider: { duration: 'entire encounter', condition: 'Is attacked with Advantage' }, e: { prone: true } },
  'dominate person':  { L: 5, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, types: ['humanoid'], b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { foeAdv: true, saveOnDamage: true } },          // foeAdv: Advantage on the save when you are fighting it
  'flame strike':     { L: 5, k: 'save', d: '10d6', sv: 'dex', h: true, a: ['sphere', 10], r: 60, t: 2, u: '2d6' },
  'hold monster':     { L: 5, k: 'debuff', sv: 'wis', c: true, r: 90, t: 1, ut: 1, b: { duration: 'repeat the save each round', condition: 'Paralyzed' } },
  'insect plague':    { L: 5, k: 'save', d: '4d10', sv: 'con', h: true, c: true, a: ['sphere', 20], r: 300, t: 3, u: '1d10', e: { zone: { dmg: true, difficult: true }, hold: 100 } },
  'mass cure wounds': { L: 5, k: 'heal', d: '5d8', mod: true, r: 60, t: 6, u: '1d8' },
  'synaptic static':  { L: 5, k: 'save', d: '8d6', sv: 'int', h: true, a: ['sphere', 20], r: 120, t: 4, rider: { duration: 'repeat the save each round', toHit: '-1d6' }, e: { concBonus: -3 } },          // -1d6 on attacks; on concentration saves its average
  'steel wind strike': { L: 5, k: 'atk', d: '6d10', r: 30, hits: 5, e: { distinct: true } },          // one swing at each of up to five creatures; the teleport after is left out
  // ---- 6th level ----
  'chain lightning':  { L: 6, k: 'save', d: '10d8', sv: 'dex', h: true, r: 150, t: 4, ut: 1 },
  'circle of death':  { L: 6, k: 'save', d: '8d8', sv: 'con', h: true, a: ['sphere', 60], r: 150, t: 4, u: '2d8' },
  'disintegrate':     { L: 6, k: 'save', d: '10d6 + 40', sv: 'dex', r: 60, t: 1, u: '3d6' },
  'eyebite':          { L: 6, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' } },
  'harm':             { L: 6, k: 'save', d: '14d6', sv: 'con', h: true, r: 60, t: 1 },
  'heal':             { L: 6, k: 'heal', d: '70', r: 60, u: '10', e: { endCure: ['Blinded', 'Deafened', 'Poisoned'] } },
  // the damage lands on a success too (saveFull); a failure holds it in place: leaving the illusion would cost it 10d10, so it stays (speed 0 while concentration lasts)
  'mental prison':    { L: 6, k: 'save', d: '5d10', sv: 'int', c: true, r: 60, t: 1, dt: 'psychic', rider: { duration: 'entire encounter' }, e: { saveFull: true, speedMult: 0, hold: 10 } },
  'sunbeam':          { L: 6, k: 'save', d: '6d8', sv: 'con', h: true, c: true, a: ['line', 60], r: 60, t: 2, rider: { duration: '1 round', condition: 'Blinded' }, e: { hold: 10, sustain: true } },
  // ---- 7th–9th level ----
  'delayed blast fireball': { L: 7, k: 'save', d: '12d6', sv: 'dex', h: true, c: true, a: ['sphere', 20], r: 150, t: 4, u: '1d6' },
  'finger of death':  { L: 7, k: 'save', d: '7d8 + 30', sv: 'con', h: true, r: 60, t: 1 },
  // no save to stay in: the creatures in the 10-ft cage can't leave it (speed 0; teleporting out is not modelled); an hour, no concentration
  'forcecage':        { L: 7, k: 'debuff', c: true, a: ['cube', 10], r: 100, t: 1, b: { duration: 'entire encounter' }, e: { speedMult: 0 } },
  'fire storm':       { L: 7, k: 'save', d: '7d10', sv: 'dex', h: true, a: ['cube', 30], r: 150, t: 4 },
  'prismatic spray':  { L: 7, k: 'save', d: '10d6', sv: 'dex', h: true, a: ['cone', 60], r: 60, t: 4 },
  // the 2014 text's hostile use (touch: melee spell attack, then a Charisma save, gone for good); SRD 5.2 has none, so only under opts.rules.planeShift '2014'
  'plane shift':      { L: 7, k: 'debuff', sv: 'cha', r: 5, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'planeShift', attack: true, forGood: true, rule: '2014' }, wtOnly: true } },
  // 2014 Feeblemind: 4d6 psychic whatever the save; on a failure no spellcasting for the fight (its repeat save comes every 30 days)
  'feeblemind':       { L: 8, k: 'save', d: '4d6', sv: 'int', r: 150, t: 1, dt: 'psychic', rider: { duration: 'entire encounter', noSpells: true }, e: { saveFull: true } },
  'dominate monster': { L: 8, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { foeAdv: true, saveOnDamage: true } },
  'maze':             { L: 8, k: 'debuff', c: true, r: 60, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'maze', conc: true, dc: 20 }, hold: 100 } },
  'incendiary cloud':{ L: 8, k: 'save', d: '10d8', sv: 'dex', h: true, c: true, a: ['sphere', 20], r: 150, t: 4, e: { zone: { dmg: true }, hold: 10 } },
  // no save at 150 HP or fewer (the save is the repeat); above that its Speed is 0 until the caster's next turn
  'power word stun':  { L: 8, k: 'debuff', sv: 'con', r: 60, t: 1, b: { duration: 'repeat the save each round', condition: 'Stunned' }, e: { hpGate: { max: 150, stun: true } } },
  'sunburst':         { L: 8, k: 'save', d: '12d6', sv: 'con', h: true, a: ['sphere', 60], r: 150, t: 4, rider: { duration: 'repeat the save each round', condition: 'Blinded' } },
  'meteor swarm':     { L: 9, k: 'save', d: '40d6', sv: 'dex', h: true, a: ['sphere', 40], r: 1000, t: 4, e: { areaCount: 4 } },   // four spheres, a creature in several caught once (areaMulti)
  'psychic scream':   { L: 9, k: 'save', d: '14d6', sv: 'int', h: true, r: 90, t: 4, rider: { duration: 'repeat the save each round', condition: 'Stunned' } },
  // ---- Phase 12 batch 1: spells in shapes the engine already has (docs/ai-v2.md "Phase 12"); each comment says what is left out ----
  // cantrips (Lightning Lure's pull is left out; Create Bonfire stays where it is cast)
  'thunderclap':      { L: 0, k: 'save', d: '1d6', sv: 'con', a: ['emanation', 5], r: 5, t: 2 },
  'create bonfire':   { L: 0, k: 'save', d: '1d8', sv: 'dex', c: true, a: ['cube', 5], r: 60, t: 1, e: { zone: { dmg: true }, hold: 10 } },
  'lightning lure':   { L: 0, k: 'save', d: '1d8', sv: 'str', r: 15, t: 1 },
  'resistance':       { L: 0, k: 'buff', c: true, r: 5, tg: 'ally', b: { duration: 'entire encounter', damageReduction: '1d4' }, e: { oncePerTurn: true } },          // once a turn; the one chosen damage type is not tracked
  'blade ward':       { L: 0, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter' }, e: { atkPen: '1d4', wtOnly: true } },
  'spare the dying':  { L: 0, k: 'buff', r: 15, tg: 'ally', b: { duration: '1 round' }, e: { stabilize: true, wtOnly: true } },
  // 1st level
  'color spray':      { L: 1, k: 'debuff', sv: 'con', a: ['cone', 15], r: 15, t: 2, b: { duration: '1 round', condition: 'Blinded' } },
  'grease':           { L: 1, k: 'debuff', sv: 'dex', a: ['cube', 10], r: 60, t: 2, b: { duration: 'entire encounter', condition: 'Is attacked with Advantage' }, e: { prone: true, zone: { difficult: true } } },
  // 2024 Sleep: Incapacitated; failing the save again leaves it Unconscious for the duration; damage wakes it
  'sleep':            { L: 1, k: 'debuff', sv: 'wis', c: true, a: ['sphere', 5], r: 60, t: 2, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { endsOnDamage: true, thenOn: 'Unconscious' } },
  'charm person':     { L: 1, k: 'debuff', sv: 'wis', r: 30, t: 1, ut: 1, types: ['humanoid'], b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { charm: true, endsOnDamage: true, foeAdv: true } },
  'animal friendship': { L: 1, k: 'debuff', sv: 'wis', r: 30, t: 1, ut: 1, types: ['beast'], b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { charm: true, endsOnDamage: true } },
  'heroism':          { L: 1, k: 'buff', c: true, r: 5, ut: 1, tg: 'ally', b: { duration: 'entire encounter' }, e: { heroism: true, wtOnly: true } },
  'protection from evil and good': { L: 1, k: 'buff', c: true, r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { guardTypes: ['aberration', 'celestial', 'elemental', 'fey', 'fiend', 'undead'], wtOnly: true } },
  // smites (2024: a bonus action right after a hit; e.smite says its dice, e.rider what the save keeps off)
  'searing smite':    { L: 1, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '1d6' }, e: { smite: { dice: '1d6', up: 1, max: 9, type: 'fire', foes: [], rider: { dot: '1d6', repeat: 'con' } }, wtOnly: true } },
  'thunderous smite': { L: 1, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '2d6' }, e: { smite: { dice: '2d6', up: 1, max: 10, type: 'thunder', foes: [], rider: { save: 'str', condition: 'Prone', push: 10, until: 'until it stands up' } }, wtOnly: true } },
  'wrathful smite':   { L: 1, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '1d6' }, e: { smite: { dice: '1d6', up: 1, max: 9, type: 'necrotic', foes: [], rider: { save: 'wis', condition: 'Frightened', until: 'repeat the save each round' } }, wtOnly: true } },
  'ensnaring strike': { L: 1, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'until next attack made' }, e: { smite: { dice: '0d6', up: 0, max: 9, type: 'piercing', foes: [], rider: { save: 'str', condition: 'Restrained', until: 'repeat the save each round', dot: '1d6' } }, wtOnly: true } },
  // the burst: a Dexterity save for the target and each creature within 5 ft of it
  'hail of thorns':   { L: 1, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '1d10' }, e: { smite: { dice: '0d10', up: 0, max: 6, type: 'piercing', foes: [], ranged: true, rider: { burst: { radius: 5, dice: '1d10', up: '1d10', save: 'dex', type: 'piercing', self: true } } }, wtOnly: true } },
  // 2nd level
  'cloud of daggers': { L: 2, k: 'save', d: '4d4', sv: 'dex', c: true, a: ['cube', 5], r: 60, t: 1, u: '2d4', e: { saveFull: true, zone: { dmg: true }, hold: 10 } },
  'spike growth':     { L: 2, k: 'save', d: '2d4', sv: 'dex', c: true, a: ['sphere', 20], r: 150, t: 3, e: { saveFull: true, zone: { dmg: true, difficult: true }, hold: 100 } },   // the dice land on entering or starting there, not per 5 ft
  'gust of wind':     { L: 2, k: 'debuff', sv: 'str', c: true, a: ['line', 60], r: 60, t: 2, b: { duration: '1 round' }, e: { onHit: { push: 15 }, zone: { difficult: true } } },
  'crown of madness': { L: 2, k: 'debuff', sv: 'wis', c: true, r: 120, t: 1, types: ['humanoid'], b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { charm: true } },   // its forced attacks are left out
  'flame blade':      { L: 2, k: 'atk', d: '3d6', dm: true, c: true,          // each swing is a Magic action (evoking it, a bonus action, is folded into the first)
 r: 5, u: '1d6', e: { sustain: true, magical: true, hold: 100 } },
  'heat metal':       { L: 2, k: 'save', d: '2d8', sv: 'con', c: true, r: 60, t: 1, u: '1d8', e: { saveFull: true, sustain: true, hold: 10 }, rider: { duration: '1 round', condition: 'Attacks with Disadvantage' } },
  'shadow blade':     { L: 2, k: 'atk', d: '2d8', dm: true, c: true, r: 20, u: '1d8', e: { sustain: true, magical: true, hold: 10 } },
  'levitate':         { L: 2, k: 'debuff', sv: 'con', c: true, r: 60, t: 1, b: { duration: 'entire encounter' }, e: { speedMult: 0, wtOnly: true } },
  'enlarge/reduce':   { L: 2, k: 'buff', c: true, r: 30, tg: 'ally', b: { duration: 'entire encounter', damage: '1d4' }, e: { enlarge: true } },          // Enlarge on an ally (a size bigger, Advantage on Strength saves: ext.enlarge); Reduce on a foe is the second option makeUnit adds (reduceActs, base.js)
  'magic weapon':     { L: 2, k: 'buff', bonus: true, c: false, r: 5, tg: 'ally', b: { duration: 'entire encounter', toHit: '1', damage: '1' }, e: { upBuff: { 3: { toHit: '2', damage: '2' }, 6: { toHit: '3', damage: '3' } } } },
  'barkskin':         { L: 2, k: 'buff', bonus: true, r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { acMin: 17, wtOnly: true } },
  'warding bond':     { L: 2, k: 'buff', r: 5, tg: 'ally', b: { duration: 'entire encounter', ac: 1, save: '1', damageTakenMultiplier: 0.5 }, e: { share: true, wtOnly: true } },
  'protection from poison': { L: 2, k: 'buff', r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { resist: ['poison'], wtOnly: true } },
  'lesser restoration': { L: 2, k: 'buff', bonus: true, r: 5, tg: 'ally', b: { duration: '1 round' }, e: { cure: ['Blinded', 'Paralyzed', 'Poisoned'], wtOnly: true } },
  'prayer of healing': { L: 2, k: 'heal', d: '2d8', r: 30, t: 5, u: '1d8', e: { restHeal: true, wtOnly: true } },
  // 3rd level
  'sleet storm':      { L: 3, k: 'debuff', sv: 'dex', c: true, a: ['sphere', 20], r: 150, t: 3, b: { duration: 'entire encounter', condition: 'Is attacked with Advantage' }, e: { prone: true, breakConc: true, zone: { difficult: true } } },   // its heavy obscurement is left out
  'conjure barrage':  { L: 3, k: 'save', d: '5d8', sv: 'dex', h: true, a: ['cone', 60], r: 60, t: 4, u: '1d8', selective: true },
  'tidal wave':       { L: 3, k: 'save', d: '4d8', sv: 'dex', h: true, a: ['line', 30], r: 120, t: 3, rider: { duration: 'entire encounter', condition: 'Is attacked with Advantage' }, e: { prone: true } },
  'thunder step':     { L: 3, k: 'save', d: '3d10', sv: 'con', h: true, a: ['emanation', 10], r: 10, t: 2, u: '1d10' },          // the teleport is left out
  'conjure animals':  { L: 3, k: 'save', d: '3d10', sv: 'dex', c: true, a: ['sphere', 10], r: 60, t: 2, u: '1d10', e: { zone: { dmg: true }, hold: 100, sustain: true } },   // 2024: a pack of spirits the caster moves; allies' Advantage is left out
  'spirit shroud':    { L: 3, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'entire encounter', damage: '1d8' } },          // only within 10 ft, and its slowing aura, are left out
  "crusader's mantle": { L: 3, k: 'buff', c: true, tg: 'ally', r: 30, t: 4, b: { duration: 'entire encounter', damage: '1d4' } },
  'elemental weapon': { L: 3, k: 'buff', c: true, r: 5, tg: 'ally', b: { duration: 'entire encounter', toHit: '1', damage: '1d4' }, e: { upBuff: { 5: { toHit: '2', damage: '2d4' }, 7: { toHit: '3', damage: '3d4' } } } },
  'aura of vitality': { L: 3, k: 'heal', d: '2d6', bonus: true, c: true, r: 30, e: { sustain: true, hold: 10, wtOnly: true } },
  'haste':            { L: 3, k: 'buff', c: true, r: 30, tg: 'ally', b: { duration: 'entire encounter', ac: 2 }, e: { haste: true, speedMult: 2 } },
  'blink':            { L: 3, k: 'buff', tg: 'self', b: { duration: 'entire encounter', damageTakenMultiplier: 0.5 }, e: { wtOnly: true } },   // away half the time: half the damage on average
  'beacon of hope':   { L: 3, k: 'buff', c: true, r: 30, t: 3, tg: 'ally', b: { duration: 'entire encounter', condition: 'Saves with Advantage' } },   // all saves here (the spell: Wisdom and death saves)
  'protection from energy': { L: 3, k: 'buff', c: true, r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { resist: ['fire'], wtOnly: true } },          // fire, the commonest
  'dispel magic':     { L: 3, k: 'buff', r: 120, tg: 'ally', b: { duration: '1 round' }, e: { cure: [], dispel: true, wtOnly: true } },
  'blinding smite':   { L: 3, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '3d8' }, e: { smite: { dice: '3d8', up: 1, max: 9, type: 'radiant', foes: [], rider: { save: 'con', condition: 'Blinded', until: 'repeat the save each round' } }, wtOnly: true } },
  // the shot's own damage is replaced by the lightning, then a burst round the target (the half damage on a miss is left out)
  'lightning arrow':  { L: 3, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '4d8' }, e: { smite: { dice: '4d8', up: 1, max: 10, type: 'lightning', foes: [], ranged: true, replace: true, rider: { burst: { radius: 10, dice: '2d8', up: '1d8', save: 'dex', type: 'lightning' } } }, wtOnly: true } },
  // 4th level
  'vitriolic sphere': { L: 4, k: 'save', d: '10d4', sv: 'dex', h: true, a: ['sphere', 20], r: 150, t: 4, u: '2d4', e: { later: { dice: '5d4' } } },
  "raulothim's psychic lance": { L: 4, k: 'save', d: '7d6', sv: 'int', h: true, r: 120, t: 1, u: '1d6', rider: { duration: '1 round', condition: 'Incapacitated' } },
  'sickening radiance': { L: 4, k: 'save', d: '4d10', sv: 'con', c: true, a: ['sphere', 30], r: 120, t: 3, e: { zone: { dmg: true }, hold: 100 } },          // its exhaustion is left out
  'guardian of faith': { L: 4, k: 'save', d: '20', sv: 'dex', h: true, a: ['sphere', 10], r: 30, t: 2, e: { zone: { dmg: true }, hold: 10 } },          // flat 20; its 60-damage limit is left out
  'charm monster':    { L: 4, k: 'debuff', sv: 'wis', r: 30, t: 1, ut: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { charm: true, endsOnDamage: true, foeAdv: true } },
  'compulsion':       { L: 4, k: 'debuff', sv: 'wis', c: true, r: 30, t: 4, b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { charm: true } },
  'dominate beast':   { L: 4, k: 'debuff', sv: 'wis', c: true, r: 60, t: 1, types: ['beast'], b: { duration: 'repeat the save each round', condition: 'Incapacitated' }, e: { foeAdv: true, saveOnDamage: true } },
  'conjure woodland beings': { L: 4, k: 'save', d: '5d8', sv: 'wis', h: true, c: true, a: ['emanation', 10], r: 10, t: 2, u: '1d8', selective: true, e: { zone: { dmg: true, follow: true }, hold: 100 } },
  'conjure minor elementals': { L: 4, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', damage: '2d8' } },
  'fount of moonlight': { L: 4, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', damage: '2d6' }, e: { resist: ['radiant'] } },
  'shadow of moil':   { L: 4, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', condition: 'Is attacked with Disadvantage' }, e: { resist: ['radiant'] } },
  'fire shield':      { L: 4, k: 'heal', d: '1', tmp: true, tg: 'self', e: { retaliate: { dmg: 9, type: 'fire' }, tempBuff: { duration: 'entire encounter' }, wtOnly: true } },
  // 2024: an action; the hound stays and bites (Dexterity save) what comes near; no concentration
  "mordenkainen's faithful hound": { L: 4, k: 'save', d: '4d8', sv: 'dex', a: ['sphere', 5], r: 30, t: 1, selective: true, e: { zone: { dmg: true }, hold: 10 } },
  "otiluke's resilient sphere": { L: 4, k: 'debuff', sv: 'dex', c: true, r: 30, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'sphere', conc: true }, hold: 10 } },
  'aura of life':     { L: 4, k: 'buff', c: true, r: 30, t: 4, tg: 'ally', b: { duration: 'entire encounter' }, e: { resist: ['necrotic'], wtOnly: true } },
  'aura of purity':   { L: 4, k: 'buff', c: true, r: 30, t: 4, tg: 'ally', b: { duration: 'entire encounter' }, e: { resist: ['poison'], wtOnly: true } },
  'staggering smite': { L: 4, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '4d6' }, e: { smite: { dice: '4d6', up: 1, max: 9, type: 'psychic', foes: [], rider: { save: 'wis', condition: 'Stunned', until: '1 round' } }, wtOnly: true } },
  // 5th level
  'enervation':       { L: 5, k: 'save', d: '4d8', sv: 'dex', h: true, c: true, r: 60, t: 1, u: '1d8', e: { sustain: true, hold: 10 } },          // the healing back is left out
  'immolation':       { L: 5, k: 'save', d: '8d6', sv: 'dex', h: true, c: true, r: 90, t: 1, e: { onHit: { dot: { dice: '4d6' } } } },
  'negative energy flood': { L: 5, k: 'save', d: '5d12', sv: 'con', h: true, r: 60, t: 1 },
  'conjure volley':   { L: 5, k: 'save', d: '8d8', sv: 'dex', h: true, a: ['sphere', 40], r: 150, t: 4, selective: true },
  'conjure elemental': { L: 5, k: 'save', d: '8d8', sv: 'dex', h: true, c: true, a: ['sphere', 5], r: 60, t: 1, u: '1d8', rider: { duration: 'repeat the save each round', condition: 'Restrained' }, e: { zone: { dmg: true }, hold: 100, failDmg: '4d8' } },
  "bigby's hand":     { L: 5, k: 'atk', d: '5d8', bonus: true, c: true, r: 120, u: '2d8', e: { sustain: true, magical: true, hold: 10 } },          // Clenched Fist only
  'maelstrom':        { L: 5, k: 'save', d: '6d6', sv: 'str', h: true, c: true, a: ['sphere', 30], r: 120, t: 3, e: { zone: { dmg: true, difficult: true }, hold: 10 } },
  'contagion':        { L: 5, k: 'save', d: '11d8', sv: 'con', r: 5, t: 1, rider: { duration: 'repeat the save each round', condition: 'Poisoned' } },
  'holy weapon':      { L: 5, k: 'buff', bonus: true, c: true, r: 5, tg: 'ally', b: { duration: 'entire encounter', damage: '2d8' } },
  'circle of power':  { L: 5, k: 'buff', c: true, r: 30, t: 4, tg: 'ally', b: { duration: 'entire encounter', condition: 'Saves with Advantage' }, e: { vsMagic: true } },
  'telekinesis':      { L: 5, k: 'debuff', sv: 'str', c: true, r: 60, t: 1, b: { duration: 'repeat the save each round', condition: 'Restrained' } },
  'wall of force':    { L: 5, k: 'debuff', c: true, r: 120, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'wall', conc: true }, hold: 100 } },   // a dome shuts one creature away; walls as terrain are left out
  'wall of stone':    { L: 5, k: 'debuff', sv: 'dex', c: true, r: 120, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'wall', conc: true }, hold: 100 } },
  'banishing smite':  { L: 5, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'until next attack made', damage: '5d10' }, e: { smite: { dice: '5d10', up: 0, max: 5, type: 'force', foes: [] }, wtOnly: true } },          // the banishment under 50 HP is left out
  'greater restoration': { L: 5, k: 'buff', r: 5, tg: 'ally', b: { duration: '1 round' }, e: { cure: ['Charmed', 'Petrified'], restoreScores: true, wtOnly: true } },
  'zephyr strike':    { L: 1, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '1d8' }, e: { smite: { dice: '1d8', up: 0, max: 1, type: 'force', foes: [] }, wtOnly: true } },          // its speed is left out
  'expeditious retreat': { L: 1, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'entire encounter' }, e: { speedMult: 2, wtOnly: true } },          // a Dash each turn, as double speed
  'branding smite':   { L: 2, k: 'buff', bonus: true, tg: 'self', b: { duration: 'until next attack made', damage: '2d6' }, e: { smite: { dice: '2d6', up: 1, max: 10, type: 'radiant', foes: [], rider: { condition: 'Is attacked with Advantage', until: 'repeat the save each round', repeat: 'cha' } }, wtOnly: true } },
  'calm emotions':    { L: 2, k: 'buff', c: true, r: 60, tg: 'ally', b: { duration: '1 round' }, e: { cure: ['Charmed', 'Frightened'], wtOnly: true } },
  'grasping vine':    { L: 4, k: 'atk', d: '4d8', bonus: true, c: true, r: 60, e: { sustain: true, magical: true, hold: 10 } },          // its pull and grapple are left out
  'freedom of movement': { L: 4, k: 'buff', r: 5, tg: 'ally', b: { duration: '1 round' }, e: { cure: ['Restrained', 'Paralyzed'], wtOnly: true } },          // as a way out; the lasting immunity is left out
  'dispel evil and good': { L: 5, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter' }, e: { guardTypes: ['celestial', 'elemental', 'fey', 'fiend', 'undead'], wtOnly: true } },
  'mislead':          { L: 5, k: 'buff', c: true, tg: 'self', b: { duration: 'entire encounter', condition: 'Invisible' }, e: { breakOnAct: true } },          // the double is left out
  'swift quiver':     { L: 5, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'entire encounter' }, e: { extraSwings: 2, wtOnly: true } },
  'find steed':       { L: 2, k: 'summon', r: 30, sm: spirit('Otherworldly Steed', 25, 12, 10, 'celestial', 'Large', { speed: 60 }, [18, 12, 14, 6, 12, 8], 0.5, [weapon('Slam', '1d8 + 6', 5, 'radiant')]) },
  'giant insect':     { L: 4, k: 'summon', c: true, r: 60, sm: spirit('Giant Insect', 30, 15, 10, 'beast', 'Large', { speed: 40, climb: 40 }, [17, 13, 15, 4, 14, 3], 0.5, [weapon('Poison Jab', '1d6 + 7', 10, 'piercing')]) },
  'animate objects':  { L: 5, k: 'summon', c: true, r: 120, sm: spirit('Animated Object', 40, 15, 0, 'construct', 'Medium', { speed: 30, immune: ['poison'] }, [16, 10, 10, 3, 3, 1], 0.7, [weapon('Slam', '2d6 + 6', 5, 'force')]) },          // the objects as one creature
  // ---- added after the 2024 check (docs/spells-2024.json); each comment says what is left out ----
  'shining smite':    { L: 2, k: 'buff', bonus: true, c: true, tg: 'self', b: { duration: 'until next attack made', damage: '2d6' }, e: { smite: { dice: '2d6', up: 1, max: 9, type: 'radiant', foes: [], rider: { condition: 'Is attacked with Advantage', until: 'entire encounter' } }, wtOnly: true } },
  'wind wall':        { L: 3, k: 'save', d: '4d8', sv: 'str', h: true, c: true, a: ['line', 50], r: 120, t: 2 },          // its stopping of arrows is left out
  // heavy obscurement is a Blinded round here; the ban on verbal spells and Deafened are left out
  "jallarzi's storm of radiance": { L: 5, k: 'save', d: '2d10 + 2d10', sv: 'con', h: true, c: true, a: ['sphere', 10], r: 120, t: 2, u: '2d10', rider: { duration: '1 round', condition: 'Blinded' }, e: { zone: { dmg: true }, hold: 10 } },
  "yolande's regal presence": { L: 5, k: 'save', d: '4d6', sv: 'wis', h: true, c: true, a: ['emanation', 10], r: 10, t: 2, selective: true, e: { zone: { dmg: true, follow: true }, prone: true, onHit: { push: 10 }, hold: 10 }, rider: { duration: 'entire encounter', condition: 'Is attacked with Advantage' } },
  // 6th level
  'blade barrier':    { L: 6, k: 'save', d: '6d10', sv: 'dex', h: true, c: true, a: ['line', 100], r: 90, t: 3, e: { zone: { dmg: true, difficult: true, cover: 5 }, hold: 100 } },          // three-quarters cover through it
  "otiluke's freezing sphere": { L: 6, k: 'save', d: '10d6', sv: 'con', h: true, a: ['sphere', 60], r: 300, t: 4, u: '1d6' },
  'wall of thorns':   { L: 6, k: 'save', d: '7d8', sv: 'dex', h: true, c: true, a: ['line', 60], r: 120, t: 3, u: '1d8', e: { zone: { dmg: true, difficult: true, opaque: true }, hold: 100 } },          // it blocks line of sight (Phase 14)
  'wall of ice':      { L: 6, k: 'save', d: '10d6', sv: 'dex', h: true, c: true, a: ['line', 100], r: 120, t: 3, u: '2d6', e: { zone: { wall: true }, hold: 100 } },          // the damage as it appears, then the wall stands (Phase 14); creatures in it keep their squares
  'flesh to stone':   { L: 6, k: 'debuff', sv: 'con', c: true, r: 60, t: 1, b: { duration: 'repeat the save each round', condition: 'Restrained' } },          // turning to stone is left out
  "otto's irresistible dance": { L: 6, k: 'debuff', sv: 'wis', c: true, r: 30, t: 1, b: { duration: 'repeat the save each round', condition: 'Restrained' } },          // Restrained stands in (same rolls, no movement); a success costs nothing here
  'mass suggestion':  { L: 6, k: 'debuff', sv: 'wis', r: 60, t: 12, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { charm: true, endsOnDamage: true } },
  'conjure fey':      { L: 6, k: 'atk', d: '3d12', dm: true, bonus: true, c: true, r: 60, u: '1d12', rider: { duration: '1 round', condition: 'Frightened' }, e: { sustain: true, magical: true, hold: 10 } },
  'true seeing':      { L: 6, k: 'buff', r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { seeInvis: true, wtOnly: true } },
  // 7th to 9th level
  "mordenkainen's sword": { L: 7, k: 'atk', d: '4d12', dm: true, bonus: true, c: true, r: 90, e: { sustain: true, magical: true, hold: 10 } },
  'conjure celestial': { L: 7, k: 'save', d: '6d12', sv: 'dex', h: true, c: true, a: ['sphere', 10], r: 90, t: 2, u: '1d12', selective: true, e: { zone: { dmg: true }, hold: 100, sustain: true } },          // its healing light is left out
  'befuddlement':     { L: 8, k: 'save', d: '10d12', sv: 'int', h: true, r: 150, t: 1, rider: { duration: 'entire encounter', noSpells: true } },
  'weird':            { L: 9, k: 'save', d: '10d10', sv: 'wis', h: true, c: true, a: ['sphere', 30], r: 120, t: 4, selective: true, rider: { duration: 'repeat the save each round', condition: 'Frightened' } },          // the damage on each failed repeat is left out
  'mass heal':        { L: 9, k: 'heal', d: '140', r: 60, t: 5, e: { endCure: ['Blinded', 'Deafened', 'Poisoned'] } },          // 700 Hit Points split evenly over five
  'power word heal':  { L: 9, k: 'heal', d: '700', r: 60, e: { endCure: ['Charmed', 'Frightened', 'Paralyzed', 'Poisoned', 'Stunned'] } },          // all its Hit Points
  'summon dragon':    { L: 5, k: 'summon', c: true, r: 60, sm: spirit('Draconic Spirit', 50, 19, 10, 'dragon', 'Large', { speed: 30, fly: 60, resist: ['acid', 'cold', 'fire', 'lightning', 'poison'], condImmune: ['charmed', 'frightened', 'poisoned'] }, [19, 14, 17, 10, 14, 14], 0.5,
                          [weapon('Rend', '1d6 + 9', 10, 'piercing')]) },          // its breath weapon is left out
  // ---- summons (2024; docs/ai-v2.md "Summons and companions") ----
  // the spirit's numbers at the spell's own level; per level above it scale adds hp / ac / dmg, and its attacks a turn are floor(level × attacks).
  // Its attacks use the caster's spell attack bonus. One form each (the land beast, the skeletal undead, the earth elemental…); moods and other forms are not modelled
  'summon beast':     { L: 2, k: 'summon', c: true, r: 90, sm: spirit('Bestial Spirit', 30, 13, 5, 'beast', 'Small', { speed: 30, climb: 30, packTactics: true }, [18, 11, 16, 4, 14, 5], 0.5, [weapon('Rend', '1d8 + 6', 5, 'piercing')]) },
  'summon fey':       { L: 3, k: 'summon', c: true, r: 90, sm: spirit('Fey Spirit', 30, 15, 10, 'fey', 'Small', { speed: 30, condImmune: ['charmed'] }, [13, 16, 14, 14, 11, 16], 0.5,
                          [weapon('Fey Blade', '2d6 + 6', 5, 'force'), { name: 'Fey Step', actionSlot: 1, type: 'buff', target: 'self', freq: 'at will', condition: 'default', targets: 1, buff: { duration: '1 round' }, ext: { teleport: 30, range: 0 } }]) },
  'summon undead':    { L: 3, k: 'summon', c: true, r: 90, sm: spirit('Undead Spirit', 20, 14, 10, 'undead', 'Medium', { speed: 30, immune: ['necrotic', 'poison'], condImmune: ['exhaustion', 'frightened', 'paralyzed', 'poisoned'] }, [12, 16, 15, 4, 10, 9], 0.5,
                          [weapon('Grave Bolt', '2d4 + 6', 150, 'necrotic')]) },
  'summon aberration': { L: 4, k: 'summon', c: true, r: 90, sm: spirit('Aberrant Spirit', 40, 15, 10, 'aberration', 'Medium', { speed: 30, fly: 30, hover: true }, [16, 10, 15, 16, 10, 6], 0.5, [weapon('Eye Ray', '1d8 + 7', 150, 'psychic')]) },
  'summon construct': { L: 4, k: 'summon', c: true, r: 90, sm: spirit('Construct Spirit', 40, 17, 15, 'construct', 'Medium', { speed: 30, immune: ['poison'], condImmune: ['charmed', 'exhaustion', 'frightened', 'incapacitated', 'paralyzed', 'petrified', 'poisoned'] }, [18, 10, 18, 14, 11, 5], 0.5,
                          [weapon('Slam', '1d8 + 8', 5, 'bludgeoning')]) },
  'summon elemental': { L: 4, k: 'summon', c: true, r: 90, sm: spirit('Elemental Spirit', 50, 15, 10, 'elemental', 'Large', { speed: 40, resist: ['piercing', 'slashing'], immune: ['poison'], condImmune: ['exhaustion', 'paralyzed', 'petrified', 'poisoned', 'unconscious'] }, [18, 15, 17, 4, 10, 16], 0.5,
                          [weapon('Slam', '1d10 + 8', 5, 'bludgeoning')]) },
  'summon celestial': { L: 5, k: 'summon', c: true, r: 90, sm: spirit('Celestial Spirit', 40, 16, 10, 'celestial', 'Large', { speed: 30, fly: 40, resist: ['radiant'], condImmune: ['charmed', 'frightened'] }, [16, 14, 16, 10, 14, 16], 0.5,
                          [weapon('Radiant Bow', '2d6 + 7', 150, 'radiant')]) },
  'summon fiend':     { L: 6, k: 'summon', c: true, r: 90, sm: spirit('Fiendish Spirit', 50, 18, 15, 'fiend', 'Large', { speed: 40, climb: 40, resist: ['fire'], immune: ['poison'], condImmune: ['poisoned'] }, [13, 16, 15, 10, 10, 16], 0.5,
                          [weapon('Bite', '1d12 + 9', 5, 'necrotic')]) },
  // ---- the rest of the 2024 list (docs/ai-v2.md "The rest of the spells"); each comment says what is left out ----
  'compelled duel':   { L: 1, k: 'debuff', sv: 'wis', bonus: true, c: true, r: 30, t: 1, b: { duration: 'entire encounter' }, e: { duel: true, wtOnly: true } },          // the 30-foot leash is left out
  'goodberry':        { L: 1, k: 'heal', d: '10', r: 5, e: { restHeal: true, wtOnly: true } },          // the ten berries, eaten at a short rest
  'longstrider':      { L: 1, k: 'buff', r: 5, ut: 1, tg: 'ally', b: { duration: 'entire encounter' }, e: { speedBonus: 10, wtOnly: true } },
  'jump':             { L: 1, k: 'buff', bonus: true, r: 5, ut: 1, tg: 'ally', b: { duration: 'entire encounter' }, e: { speedBonus: 20, wtOnly: true } },          // a 30-ft jump for 10 ft of movement once a turn: +20 ft (it does not clear walls or heights)
  'spider climb':     { L: 2, k: 'buff', c: true, r: 5, ut: 1, tg: 'ally', b: { duration: 'entire encounter' }, e: { grantClimb: true, wtOnly: true } },          // a Climb Speed equal to its Speed: heights cost no extra (hands free is not a rule here)
  'pass without trace': { L: 2, k: 'buff', c: true, r: 0, tg: 'self', b: { duration: 'entire encounter' }, e: { stealth: 10, wtOnly: true } },          // +10 to Hide for its side within 30 ft (tracks are not a rule here)
  'time stop':        { L: 9, k: 'buff', r: 0, tg: 'self', b: { duration: '1 round' }, e: { timeStop: '1d4 + 1', wtOnly: true } },          // the 1,000-ft leash is left out
  'sanctuary':        { L: 1, k: 'buff', bonus: true, r: 30, tg: 'ally', b: { duration: 'entire encounter' }, e: { sanctuary: true, breakOnAct: true, wtOnly: true } },          // an attacker that fails loses the attack (no new target)
  'arcane vigor':     { L: 2, k: 'heal', d: '2d8', mod: true, bonus: true, tg: 'self', u: '1d8' },          // two Hit Dice as d8s; they are not taken off the creature's own
  'cordon of arrows': { L: 2, k: 'save', d: '2d4', sv: 'dex', a: ['sphere', 30], r: 5, t: 1, selective: true, e: { zone: { dmg: true }, hold: 4 } },          // four arrows as four rounds
  'darkvision':       { L: 2, k: 'buff', r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { grantDark: 150, wtOnly: true } },
  "dragon's breath":  { L: 2, k: 'save', d: '3d6', sv: 'dex', h: true, c: true, a: ['cone', 15], r: 15, t: 2, u: '1d6', e: { sustain: true, hold: 10 } },          // on the caster itself; the bonus-action casting is folded into the first breath
  'divine word':      { L: 7, k: 'debuff', sv: 'cha', bonus: true, r: 30, t: 12, b: { duration: 'entire encounter' }, e: { hpTiers: [[20, 'die'], [30, ['Stunned', 'Blinded', 'Deafened']], [40, ['Blinded', 'Deafened']], [50, ['Deafened']]], banish: ['celestial', 'elemental', 'fey', 'fiend'], wtOnly: true } },
  'power word fortify': { L: 7, k: 'heal', d: '20', tmp: true, r: 60, t: 6 },          // 120 temporary Hit Points split evenly over six
  'reverse gravity':  { L: 7, k: 'debuff', sv: 'dex', c: true, a: ['sphere', 50], r: 100, t: 4, b: { duration: 'entire encounter' }, e: { speedMult: 0, wtOnly: true } },          // held in the air; the fall is left out
  'earthquake':       { L: 8, k: 'debuff', sv: 'dex', c: true, a: ['sphere', 100], r: 500, t: 6, b: { duration: '1 round', condition: 'Is attacked with Advantage' }, e: { prone: true, breakConc: true, zone: { difficult: true } } },          // once, as it appears; fissures and structures are left out
  'holy aura':        { L: 8, k: 'buff', c: true, r: 30, t: 6, tg: 'ally', b: { duration: 'entire encounter', condition: 'Saves with Advantage' }, e: { also: ['Is attacked with Disadvantage'] } },          // blinding the fiend or undead that hits is left out
  'power word kill':  { L: 9, k: 'debuff', r: 60, t: 1, b: { duration: '1 round' }, e: { hpGate: { max: 100, kill: true, dice: '12d12', type: 'psychic' }, wtOnly: true } },
  // ---- the last spells (docs/ai-v2.md "The last spells"); each comment says what is left out ----
  // cast in the morning (day.js PREFIGHT_SPELLS): inert in a fight
  'foresight':        { L: 9, k: 'buff', r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { prefight: 'foresight', wtOnly: true } },          // ability checks are not rolled here
  "heroes' feast":    { L: 6, k: 'buff', r: 0, t: 12, tg: 'ally', b: { duration: 'entire encounter' }, e: { prefight: 'feast', wtOnly: true } },
  'mind blank':       { L: 8, k: 'buff', r: 5, tg: 'ally', b: { duration: 'entire encounter' }, e: { prefight: 'blank', wtOnly: true } },          // only the immunities matter in a fight
  // a 1-minute cast: at a short rest; the 1 HP a turn for the hour runs out during the rest
  'regenerate':       { L: 7, k: 'heal', d: '4d8 + 15', r: 5, e: { restHeal: true, wtOnly: true } },
  // companions cast before the day (day.js PREFIGHT_SPELLS.summon, ext.daySummon); SRD 5.2 stat blocks
  'find familiar':    { L: 1, k: 'buff', r: 10, b: { duration: 'entire encounter' }, e: { prefight: 'summon', wtOnly: true, daySummon: { ritual: true, name: 'Familiar (Owl)', command: 'free', turn: 'roll',
                        creature: { name: 'Owl', type: 'celestial', hp: 1, AC: 11, saveBonus: 0, ext: { size: 'Tiny', speed: 5, fly: 60, senses: { dark: 120 }, passive: 15, initBonus: 1,
                          saves: { str: -4, dex: 1, con: -1, int: -4, wis: 1, cha: -2 }, scores: { str: 3, dex: 13, con: 8, int: 2, wis: 12, cha: 7 } }, actions: [] } } } },          // it Helps; Flyby and the shared senses are left out
  'animate dead':     { L: 3, k: 'buff', r: 10, b: { duration: 'entire encounter' }, e: { prefight: 'summon', wtOnly: true, daySummon: { count: 1, up: 2, command: 'bonus', creature: SKELETON } } },     // Skeletons (the Zombie is the weaker choice)
  'create undead':    { L: 6, k: 'buff', r: 10, b: { duration: 'entire encounter' }, e: { prefight: 'summon', wtOnly: true, daySummon: { count: 3, up: 1, command: 'bonus', creature: GHOUL } } },        // Ghouls; the Ghasts, Wights and Mummies of higher slots are left out
  'simulacrum':       { L: 7, k: 'buff', r: 5, b: { duration: 'entire encounter' }, e: { prefight: 'summon', wtOnly: true, daySummon: { copy: true, noSlot: true, command: 'free', turn: 'after' } } },      // made before the run (12 hours), once
  // zones (actions.js, board.js applyZones)
  'silence':          { L: 2, k: 'debuff', c: true, a: ['sphere', 20], r: 120, t: 4, b: { duration: 'entire encounter' }, e: { zone: { silence: true }, wtOnly: true, hold: 100 } },      // Deafened has no rule of its own here
  'globe of invulnerability': { L: 6, k: 'buff', c: true, r: 0, tg: 'self', b: { duration: 'entire encounter' }, e: { zone: { globe: true, size: 10 }, wtOnly: true } },      // immobile where it was cast
  'plant growth':     { L: 3, k: 'debuff', a: ['sphere', 100], r: 150, t: 4, b: { duration: 'entire encounter' }, e: { zone: { overgrow: true, rough: 3 }, wtOnly: true } },      // Overgrowth only (the 8-hour Enrichment has no combat effect)
  // shape-change (js/engine/shape.js): the forms are SHAPE_FORMS; they end with the fight
  'shapechange':      { L: 9, k: 'buff', c: true, r: 0, tg: 'self', b: { duration: 'entire encounter' }, e: { shape: { kind: 'change' }, hold: 100 } },          // no Magic action to change form again
  'animal shapes':    { L: 8, k: 'buff', r: 30, t: 12, tg: 'ally', b: { duration: 'entire encounter' }, e: { shape: { kind: 'animal' } } },      // no Magic action to change form again
  'true polymorph':   { L: 9, k: 'debuff', sv: 'wis', c: true, r: 30, t: 1, b: { duration: 'entire encounter', condition: 'Incapacitated' }, e: { remove: { kind: 'object', conc: true }, hold: 100 } },   // creature into object only; the object is not on the board
  'alter self':       { L: 2, k: 'atk', d: '1d6', dm: true, c: true, r: 5, e: { sustain: true } },          // Natural Weapons only; the casting turn's strike stands for the Attack action it leaves
};
/* a summon spell's creature (k 'summon'): name, hp and AC at the spell's level, hp per level above it, type, size, ext extras, the six scores, attacks per level */
function spirit(name, hp, ac, hpUp, type, size, ext, sc, atkPer, actions) {
  const ab = ['str', 'dex', 'con', 'int', 'wis', 'cha'], scores = {}, saves = {};
  ab.forEach((k, i) => { scores[k] = sc[i]; saves[k] = Math.floor((sc[i] - 10) / 2); });
  return { name, spellAtk: true, scale: { hp: hpUp, ac: 1, dmg: 1, attacks: atkPer },
    creature: { name, type, hp, AC: ac, saveBonus: saves.con, ext: Object.assign({ size, scores, saves }, ext), actions } };
}
function weapon(name, dpr, range, type) {
  return { name, actionSlot: 0, type: 'atk', dpr, toHit: 5, targets: 1, target: 'enemy with least HP', freq: 'at will', condition: 'default', ext: { range, damageType: type, magical: true } };
}
// damage type of each damage spell: 'a/b/c' = the caster picks one; 'a + b' = half each
const DT = { "alter self": "slashing", "spiritual weapon": "force", "hunger of hadar": "cold","acid splash": "acid", "chill touch": "necrotic", "eldritch blast": "force", "fire bolt": "fire", "frostbite": "cold", "infestation": "poison", "mind sliver": "psychic", "poison spray": "poison", "primal savagery": "piercing", "produce flame": "fire", "ray of frost": "cold", "sacred flame": "radiant", "shocking grasp": "lightning", "sorcerous burst": "acid/cold/fire/lightning/poison/psychic/thunder", "starry wisp": "radiant", "sword burst": "force", "thorn whip": "piercing", "toll the dead": "necrotic", "vicious mockery": "psychic", "word of radiance": "radiant", "arms of hadar": "necrotic", "burning hands": "fire", "chromatic orb": "acid/cold/fire/lightning/poison/thunder", "dissonant whispers": "psychic", "guiding bolt": "radiant", "hellish rebuke": "fire", "ice knife": "cold", "inflict wounds": "necrotic", "contagion": "necrotic","magic missile": "force", "ray of sickness": "poison", "thunderwave": "thunder", "witch bolt": "lightning", "aganazzar's scorcher": "fire", "flaming sphere": "fire", "melf's acid arrow": "acid", "acid arrow": "acid", "moonbeam": "radiant", "phantasmal force": "psychic", "scorching ray": "fire", "shatter": "thunder", "call lightning": "lightning", "erupting earth": "bludgeoning", "fireball": "fire", "lightning bolt": "lightning", "spirit guardians": "radiant", "vampiric touch": "necrotic", "blight": "necrotic", "evard's black tentacles": "bludgeoning", "black tentacles": "bludgeoning", "ice storm": "bludgeoning + cold", "phantasmal killer": "psychic", "wall of fire": "fire", "cloudkill": "poison", "cone of cold": "cold", "destructive wave": "thunder + radiant", "flame strike": "fire + radiant", "insect plague": "piercing", "synaptic static": "psychic", "steel wind strike": "force", "chain lightning": "lightning", "circle of death": "necrotic", "disintegrate": "force", "harm": "necrotic", "sunbeam": "radiant", "delayed blast fireball": "fire", "finger of death": "necrotic", "fire storm": "fire", "prismatic spray": "fire/acid/lightning/poison/cold", "incendiary cloud": "fire", "sunburst": "radiant", "meteor swarm": "fire + bludgeoning", "psychic scream": "psychic", "armor of agathys": "cold", "hex": "necrotic" };
for (const k in DT) if (S[k]) S[k].dt = DT[k];
// damage types of the Phase 12 spells
const DT12 = { thunder: ['thunderclap', 'thunder step'], fire: ['create bonfire', 'heat metal', 'flame blade', 'immolation', 'conjure elemental'], lightning: ['lightning lure'],
  slashing: ['cloud of daggers', 'conjure animals'], piercing: ['spike growth'], psychic: ['shadow blade', "raulothim's psychic lance"], bludgeoning: ['tidal wave', 'maelstrom'],
  acid: ['vitriolic sphere'], radiant: ['sickening radiance', 'guardian of faith'], necrotic: ['enervation', 'negative energy flood'],
  force: ["mordenkainen's faithful hound", 'conjure barrage', 'conjure volley', 'conjure woodland beings', "bigby's hand"] };
for (const t in DT12) DT12[t].forEach(k => { if (S[k]) S[k].dt = t; });
const DT24 = { bludgeoning: ['wind wall'], 'radiant + thunder': ["jallarzi's storm of radiance"], psychic: ["yolande's regal presence", 'conjure fey', 'befuddlement', 'weird'], force: ['blade barrier', "mordenkainen's sword"],
  cold: ["otiluke's freezing sphere", 'wall of ice'], piercing: ['wall of thorns', 'cordon of arrows'], radiant: ['conjure celestial'], fire: ["dragon's breath"] };
for (const t in DT24) DT24[t].forEach(k => { if (S[k]) S[k].dt = t; });
// the spells with no Verbal component (docs/spells-2024.json): they can be cast inside a Silence ("The last spells")
['thunderclap', 'true strike', 'ice knife', 'mind spike', 'counterspell', 'hypnotic pattern', 'steel wind strike'].forEach(k => { if (S[k]) S[k].e = Object.assign({}, S[k].e, { noV: true }); });
// spells with no effect in a fight (docs/ai-v2.md "Phase 12"): the sheet reader and the statblock parser say so instead of "not modelled"
const NONE = ['dancing lights', 'druidcraft', 'elementalism', 'friends', 'light', 'mage hand', 'mending', 'message', 'minor illusion', 'prestidigitation', 'thaumaturgy', 'guidance',
  'alarm', 'comprehend languages', 'create or destroy water', 'detect evil and good', 'detect magic', 'detect poison and disease', 'disguise self', 'identify', 'illusory script',
  'purify food and drink', 'silent image', 'speak with animals', "tenser's floating disk", 'unseen servant', 'ceremony',
  'animal messenger', 'arcane lock', 'augury', 'beast sense', 'continual flame', 'detect thoughts', 'enhance ability', 'enthrall', 'find traps', 'gentle repose', 'knock', 'locate animals or plants',
  'locate object', 'magic mouth', "nystul's magic aura", 'rope trick', 'zone of truth',
  'clairvoyance', 'create food and water', 'feign death', "leomund's tiny hut", 'major image', 'meld into stone', 'nondetection', 'remove curse', 'sending', 'speak with dead', 'speak with plants', 'tongues',
  'water breathing', 'water walk',
  'arcane eye', 'divination', 'fabricate', 'hallucinatory terrain', "leomund's secret chest", 'locate creature', "mordenkainen's private sanctum", 'stone shape',
  'awaken', 'commune', 'commune with nature', 'contact other plane', 'creation', 'dream', 'hallow', 'legend lore', 'modify memory', 'passwall', "rary's telepathic bond",
  'scrying', 'seeming', 'teleportation circle', 'tree stride',
  'feather fall', "drawmij's instant summons", 'find the path', 'programmed illusion', "tasha's bubbling cauldron", "mordenkainen's magnificent mansion", 'project image', 'sequester',
  'clone', 'control weather', 'glibness', 'telepathy', 'astral projection'];     // Raise Dead, Reincarnate, Resurrection, True Resurrection: sheet-reader.js CUSTOM (cast at a rest)
// spells that matter in a fight (or before one) but that the War Table cannot play: name -> why, said by the parser and the sheet reader
// each reason says what the War Table would need, and what to do instead (docs/ai-v2.md "The last spells", step 6)
const TRAVEL = 'leaves the fight or the place: the War Table has no escape or second map (a creature that goes is simply gone; take it off the encounter)',
  LONG = m => `its ${m} casting time is longer than a fight; it changes the story, not a round`;
const UNMODELLED = {
  'phantom steed': '1-minute casting, a horse that cannot attack: give the rider a mount on the War Table ("Rides") if it matters',
  'planar ally': '10-minute casting and a bargain with a creature the DM picks: add that creature to the party as a companion',
  'glyph of warding': '1-hour casting, a trap set before the fight: put its spell on the map as a hazard or give a foe the damage as it arrives',
  'symbol': '1-minute casting, a trap set before the fight with eight effects the DM picks: not one rule the table can apply',
  'contingency': '10-minute casting, a spell stored for a trigger the caster words: the trigger is free text',
  'magic circle': '1-minute casting, a cylinder against one creature type set before the fight: barriers against creature types are not a rule here',
  'gaseous form': 'a creature that cannot attack or cast, flies 10 ft and slips through cracks: an escape, and the table does not play escapes',
  'arcane gate': TRAVEL, 'teleport': TRAVEL, 'gate': 'opens a portal to another plane or calls a creature the DM names: add that creature to the encounter',
  'demiplane': TRAVEL, 'etherealness': TRAVEL, 'word of recall': TRAVEL, 'transport via plants': TRAVEL, 'wind walk': LONG('1-minute'),
  'antilife shell': 'a barrier that stops every creature but Undead and Constructs from coming in: movement blocked by creature type is not a rule here',
  'antimagic field': 'suppresses every spell, magic item and magical effect inside: the table cannot switch magic off square by square',
  'prismatic wall': 'seven layers, each with its own save, damage and condition, destroyed one at a time: not a wall the map can carry',
  'control water': 'needs a body of water; the map has none (paint difficult terrain for a flood)',
  'move earth': '2 hours of reshaping 40-ft squares, 10 minutes at a time: paint the result on the map',
  'mirage arcane': LONG('10-minute') + ' (paint the illusory terrain on the map)',
  'geas': LONG('1-minute'), 'planar binding': LONG('1-hour'), 'forbiddance': LONG('10-minute'), 'guards and wards': LONG('1-hour'), 'magic jar': LONG('1-minute'),
  'antipathy/sympathy': LONG('1-hour'), 'imprisonment': LONG('1-minute'), 'tsunami': LONG('1-minute'),
  'wish': 'any 8th-level or lower spell, or anything else the DM allows: give the caster the spell it would copy instead',
  'storm of vengeance': 'a 300-ft storm whose effect changes every round (thunder, acid, lightning, hail, wind): larger than the map and not one zone'
};
root.SpellNoCombat = NONE;
root.SpellUnmodelled = UNMODELLED;
// for a monster's spell list (docs/ai-v2.md "The rest of the SRD"): spells it has that do nothing in a fight the War Table plays, with why. A monster never casts
// before a fight or after one, so a long casting time is no effect; an escape (Teleport, Etherealness…) leaves a fight the table plays to its end: take the
// creature off the encounter by hand if it would flee. The party's sheets keep reading UNMODELLED (a caster may do these between fights).
const OUT = {};
for (const k in UNMODELLED) if (UNMODELLED[k] === TRAVEL || /casting time is longer than a fight/.test(UNMODELLED[k])) OUT[k] = UNMODELLED[k] === TRAVEL ? 'an escape: it leaves the fight, which the War Table plays to its end' : 'its casting time is longer than a fight';
Object.assign(OUT, {
  'gaseous form': 'an escape (it can neither attack nor cast in the form): the War Table plays a fight to its end',
  'raise dead': 'a 1-hour casting on the dead, after the fight', 'resurrection': 'a 1-hour casting on the dead, after the fight', 'true resurrection': 'a 1-hour casting on the dead, after the fight',
  'mage armor': 'cast before the fight; the Armor Class on its statblock already counts it',
  'control water': 'it needs a body of water; the War Table has none',
});
root.SpellOutOfFight = OUT;
root.SpellData = S;
})(typeof window !== 'undefined' ? window : globalThis);
