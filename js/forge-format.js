/* =====================================================================
   FORGE — the day save-file format: validation (validateMonster and its parts), the spellbook compiled into plain
   actions on export (compileSpellbook, exportCreature), the day export (buildDayObject, the Download / Copy / preview
   buttons) and checkRealSchema. Part of the Forge view, split out of js/forge.js.
   Load order: the first Forge file (after js/sheet-reader.js, before js/forge-editors.js). Plain globals like the rest of
   the Forge; the functions here are called only after every script has loaded, so they may use what js/forge.js declares
   (encounters, LIGHTS, scheduleSave, describeAction…).
   Contents (grep the banner text, in file order):
     - Validation (mirrors the day save-file enums)
     - Spellcasting on export (compileSpellbook, exportCreature, validateSpellbook)
     - Export, Utils (escapeHtml), Real schema check (checkRealSchema)
   ===================================================================== */

/* ---------------------------------------------------------
   Validation — mirrors the enums of the day save-file format's
   src/model/enums.ts, so problems surface here instead of
   as a bare "Invalid schema" on the actual site.
--------------------------------------------------------- */
const VALID_CREATURE_TYPES = ['aberration','beast','celestial','construct','dragon','elemental','fey','fiend','giant','humanoid','monstrosity','ooze','plant','undead'];
const VALID_CR = ['0','1/8','1/4','1/2','1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18','19','20','21','22','23','24','25','26','27','28','29','30','—'];
const VALID_ENEMY_TARGETS = ['enemy with least HP','enemy with most HP','enemy with highest DPR','enemy with lowest AC','enemy with highest AC'];
const VALID_ALLY_TARGETS = ['ally with the least HP','ally with the most HP','ally with the highest DPR','ally with the lowest AC','ally with the highest AC','self'];
const VALID_CONDITIONS = ['default','ally at 0 HP','ally under half HP','is available','is under half HP','has no THP','not used yet','enemy count one','enemy count multiple'];
const VALID_CREATURE_CONDITIONS = ['Blinded','Frightened','Incapacitated','Invisible','Paralyzed','Petrified','Poisoned','Restrained','Stunned','Unconscious','Exhausted','Attacks with Advantage','Attacks with Disadvantage','Is attacked with Advantage','Is attacked with Disadvantage','Attacks and is attacked with Advantage','Attacks and saves with Disadvantage','Saves with Advantage','Save with Disadvantage'];
const VALID_BUFF_DURATIONS = ['until next attack made','until next attack taken','1 round','repeat the save each round','entire encounter'];
const VALID_FREQ_STRINGS = ['at will','1/fight','1/day'];
// action ext words the War Table acts on by themselves, so a buff or debuff carrying one needs no buff field
const EFFECT_EXT = ['teleport','grantFly','speedBonus','rollField','rollEcho','endConc','counterspell','mirror','concBonus','stepAway','resist','riposte','brace',
  'spellbreaker','extraAction','grantsBuff','shape','sanctuary','zone','glowToggle','corrode','stealth','boost','reel','cure','dispel','grapple','guardTypes',
  'bonusMoveOf','summon','seeInvis','prefight','daySummon','hpGate','also','consume','bonusMoveTemp','starry','coin',
  'atkPen','stabilize','heroism','acMin','extraSwings','duel','grantClimb','timeStop','grantDark','hpTiers','smite','noSpells','lead',
  'confuse','noHeal','oneAct','andCond','riderDot','castAny','possess','dmgImmune','condImm','refresh'];      // spells whose whole effect is their own ext word (docs/ai-v2.md "Fanmade statblocks")
const VALID_TARGET_IF = ['concentrating','grappled','inSpace','down','charmed','heldOrCharmed','prone','incap','heldOrIncap'];

function isDiceFormula(v){
  if(typeof v === 'number') return !isNaN(v);
  if(typeof v !== 'string') return false;
  if(v.trim() === '') return false;
  if(!isNaN(+v)) return true;
  // permissive dice-notation check: numbers, d, +, -, *, /, spaces, parens
  // labelled dice like 1d6[HEX] are valid in the save format's dice
  return /^[\d\sd+\-*/().]+$/i.test(v.replace(/\[[^\]]*\]/g,'').trim());
}

function validateFreq(f){
  if(typeof f === 'string') return VALID_FREQ_STRINGS.includes(f);
  if(f && typeof f === 'object'){
    if(f.reset === 'sr' || f.reset === 'lr') return typeof f.uses === 'number' && f.uses >= 1;
    if(f.reset === 'recharge') return typeof f.cooldownRounds === 'number' && f.cooldownRounds >= 2;
  }
  return false;
}

function validateBuffObject(buff, issues, prefix, ax){
  if(!buff){ issues.push(`${prefix} is missing`); return; }
  if(!VALID_BUFF_DURATIONS.includes(buff.duration)) issues.push(`${prefix}.duration is not a recognized value`);
  if(buff.condition && !VALID_CREATURE_CONDITIONS.includes(buff.condition)) issues.push(`${prefix}.condition "${buff.condition}" is not recognized`);
  ['ac','toHit','damage','damageReduction','save'].forEach(f=>{
    if(buff[f] !== undefined && !isDiceFormula(buff[f])) issues.push(`${prefix}.${f} "${buff[f]}" doesn't look like a valid number or dice formula`);
  });
  ['damageMultiplier','damageTakenMultiplier'].forEach(f=>{
    if(buff[f] !== undefined){
      if(typeof buff[f] !== 'number') issues.push(`${prefix}.${f} must be a plain number (1 = no change, 0.5 = half, 2 = double) — not a dice string`);
      else if(buff[f] < 0) issues.push(`${prefix}.${f} is negative — multipliers should be >= 0 (1 = baseline)`);
    }
  });
  const hasEffect = ['ac','toHit','damage','damageReduction','damageMultiplier','damageTakenMultiplier','condition','save','noSpells'].some(f=>buff[f] !== undefined);
  // the effect can be the action's own ext word instead of a buff field (docs/ai-v2.md "SRD warnings"); a new word goes in EFFECT_EXT
  if(!hasEffect && !(ax && (typeof ax.speedMult === 'number' || (ax.onHit && (ax.onHit.noReactions || ax.onHit.push || ax.onHit.pull || ax.onHit.scoreDrain)) || EFFECT_EXT.some(k=>ax[k])))) issues.push(`${prefix} has a duration but no actual effect field (ac/toHit/damage/damageReduction/damageMultiplier/damageTakenMultiplier/condition) — it won't do anything`);
}

function validateAction(a, issues, prefix){
  if(!a.name || !String(a.name).trim()) issues.push(`${prefix}: missing/blank name`);
  if(typeof a.actionSlot !== 'number') issues.push(`${prefix}: actionSlot must be a number`);
  if(!validateFreq(a.freq)) issues.push(`${prefix}: invalid "freq" value`);
  if(!VALID_CONDITIONS.includes(a.condition)) issues.push(`${prefix}: condition "${a.condition}" is not a recognized value`);
  if(typeof a.targets !== 'number') issues.push(`${prefix}: targets must be a number`);

  if(a.type === 'atk'){
    if(!isDiceFormula(a.dpr)) issues.push(`${prefix}: dpr "${a.dpr}" doesn't look like a valid number or dice formula`);
    if(!isDiceFormula(a.toHit)) issues.push(`${prefix}: toHit "${a.toHit}" doesn't look like a valid number or dice formula`);
    if(!VALID_ENEMY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized enemy-target value`);
    // "Multiattack (1 Bite)" or a routine with other acts in it (ext.steps) is one swing on purpose
    if(!a.useSaves && a.targets === 1 && !(a.ext && a.ext.steps) && !/\(1 /.test(a.name||'') && /\bx\s*\d|multiattack|\btwice\b|\bthree times\b/i.test(a.name||'')){
      issues.push(`${prefix}: name suggests a multiattack, but "targets" is 1 — for a non-save attack, "targets" should equal the number of hits (e.g. 3 for a 3-attack multiattack), with "dpr" as the damage of a single hit.`);
    }
    if(a.riderEffect){
      if(typeof a.riderEffect.dc !== 'number') issues.push(`${prefix}: riderEffect.dc must be a number`);
      validateBuffObject(a.riderEffect.buff, issues, `${prefix}: riderEffect.buff`, a.ext);
    }
  } else if(a.type === 'heal'){
    if(!isDiceFormula(a.amount)) issues.push(`${prefix}: amount "${a.amount}" doesn't look like a valid number or dice formula`);
    if(!VALID_ALLY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized ally-target value`);
  } else if(a.type === 'buff'){
    if(!VALID_ALLY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized ally-target value (buffs can only target allies/self — enemy targets need type "debuff" instead)`);
    validateBuffObject(a.buff, issues, `${prefix}: buff`, a.ext);
  } else if(a.type === 'debuff'){
    if(!VALID_ENEMY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized enemy-target value`);
    if(typeof a.saveDC !== 'number') issues.push(`${prefix}: saveDC must be a number`);
    validateBuffObject(a.buff, issues, `${prefix}: buff`, a.ext);
  } else {
    issues.push(`${prefix}: unrecognized action type "${a.type}"`);
  }
}

function validateOrdering(m, issues){
  // Mirrors simulation.ts: for each actionSlot, the sim filters that slot's
  // actions in array order and uses ONLY the first usable+matching one.
  // A "default" action sitting above other actions in the same slot will
  // always win and starve everything below it.
  const bySlot = {};
  (m.actions||[]).forEach((a,idx)=>{
    if(typeof a.actionSlot !== 'number' || (a.ext && a.ext.wtOnly)) return;
    (bySlot[a.actionSlot] = bySlot[a.actionSlot] || []).push({idx, a});
  });
  Object.entries(bySlot).forEach(([slot, list])=>{
    if(list.length < 2) return;
    // Only an AT-WILL "default" action blocks what's below it forever; a limited-use one
    // stops matching once spent, so the actions under it still get their turn afterwards.
    // gated forge actions (swallow, ambush-only) don't always apply, so they never block what's below
    const isGated = a => !!(a.ext && (a.ext.swallow || a.ext.onlyIfEnemiesSurprised || a.ext.resource || a.ext.requiresBuff));   // a shared pool runs dry, a needed buff may be down
    const blocking = list.filter(e=>e.a.condition === 'default' && e.a.freq === 'at will' && !isGated(e.a));
    if(blocking.length > 1){
      issues.push(`Slot ${slot} has ${blocking.length} at-will actions with condition "default" (${blocking.map(e=>e.a.name).join(', ')}) — only the first will ever fire, the rest are permanently dead.`);
    }
    list.forEach((entry, i)=>{
      if(entry.a.condition === 'default' && entry.a.freq === 'at will' && !isGated(entry.a) && i < list.length - 1){
        const shadowed = list.slice(i+1).map(e=>e.a.name).join(', ');
        issues.push(`"${entry.a.name}" (slot ${slot}) has condition "default" but sits above ${list.length - 1 - i} other action(s) in that slot (${shadowed}) — it's at will, so it fires every round and those actions will never trigger. Move it to the bottom of the slot (↓).`);
      }
    });
  });
}

/* a party member's face: ext.face is a small picture as a data URL (the Forge shrinks an upload to FACE_PX square, JPEG);
   only a small image data URL is accepted, so it is safe as an <img> source and a file stays small. Absent = no face. */
const FACE_PX = 96, FACE_MAX = 60000;
function faceOk(s){ return typeof s === 'string' && s.length <= FACE_MAX && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/]+=*$/.test(s); }
function faceOf(c){ return c && c.ext && faceOk(c.ext.face) ? c.ext.face : ''; }
function validateExt(m, issues){
  const acts = m.actions || [];
  if(m.ext && m.ext.face !== undefined && !faceOk(m.ext.face)) issues.push('Face must be a small picture (a JPEG, PNG or WebP data URL under ' + Math.round(FACE_MAX / 1000) + ' KB)');
  const SZ = ['Tiny','Small','Medium','Large','Huge','Gargantuan'];
  if(m.ext && m.ext.size && !SZ.includes(m.ext.size)) issues.push(`Size "${m.ext.size}" isn't one of ${SZ.join(', ')}`);
  acts.forEach(a=>{
    const ex = a.ext; if(!ex) return;
    const nm = a.name || 'unnamed';
    if(ex.saveAbility && !['str','dex','con','int','wis','cha'].includes(ex.saveAbility)) issues.push(`"${nm}": saving throw must be str, dex, con, int, wis or cha`);
    if(ex.area && !['sphere','cone','line','cube','emanation'].includes(ex.area.shape)) issues.push(`"${nm}": area shape must be sphere, cone, line, cube or emanation`);
    if(ex.area && !(a.useSaves || a.type === 'debuff')) issues.push(`"${nm}": an area only applies to save-based attacks and debuffs`);
    if(ex.successChance !== undefined && !(typeof ex.successChance === 'number' && ex.successChance >= 0 && ex.successChance <= 1)) issues.push(`"${nm}": success chance must be between 0 and 1`);
    // d20 fields and the other Sevrin words (docs/custom-mechanics.md D)
    if(ex.rollField){
      const F = ex.rollField, KINDS = ['attack','save','check'];
      if(!F.map || typeof F.map !== 'object' || !Object.keys(F.map).length || Object.keys(F.map).some(k=>!(+k >= 1 && +k <= 20) || !(+F.map[k] >= 1 && +F.map[k] <= 20))) issues.push(`"${nm}": a d20 field needs a map of natural results (1-20) to numbers (1-20)`);
      if(!Array.isArray(F.kinds) || !F.kinds.length || F.kinds.some(k=>!KINDS.includes(k))) issues.push(`"${nm}": a d20 field's kinds must be attack, save and/or check`);
      if(!F.all && !(F.radius > 0)) issues.push(`"${nm}": a d20 field needs a radius or "all"`);
      if(!(F.lasts === 'conc' || F.lasts === 'lair' || F.lasts === 'fight' || (typeof F.lasts === 'number' && F.lasts >= 1))) issues.push(`"${nm}": a d20 field lasts 'conc', 'lair', 'fight' or a number of rounds`);
      if(F.lasts === 'conc' && !ex.conc) issues.push(`"${nm}": a d20 field held by concentration needs the action to be a concentration one`);
    }
    if(typeof ex.speedMult === 'number' && !(ex.speedMult >= 0 && ex.speedMult <= 2)) issues.push(`"${nm}": a speed multiplier must be between 0 and 2`);      // 2: Haste, Potion of Speed, Boots of Speed
    if(ex.lasts !== undefined && !['startNext','endNext','endTurn'].includes(ex.lasts)) issues.push(`"${nm}": "lasts" must be startNext, endNext or endTurn`);
    if(ex.targetIf !== undefined && !VALID_TARGET_IF.includes(ex.targetIf)) issues.push(`"${nm}": "targetIf" can only be ${VALID_TARGET_IF.join(', ')}`);
    if(ex.resource && !(m.ext && m.ext.resources && m.ext.resources[ex.resource])) issues.push(`"${nm}": it spends from "${ex.resource}", which is not one of this creature's pools`);
    if(ex.grapple){
      if(typeof ex.grapple.escapeDC !== 'number') issues.push(`"${nm}": grapple needs a numeric escape DC`);
      if(ex.grapple.maxSize && !SZ.includes(ex.grapple.maxSize)) issues.push(`"${nm}": grapple max size isn't a valid size`);
    }
    if(ex.swallow){
      if(a.type !== 'atk') issues.push(`"${nm}": swallow only works on an attack`);
      if(!acts.some(b=>b.ext && b.ext.grapple)) issues.push(`"${nm}": swallows a grappled creature, but none of this creature's attacks grapple — it will never fire`);
      if(ex.swallow.digest !== undefined && !isDiceFormula(ex.swallow.digest)) issues.push(`"${nm}": damage inside "${ex.swallow.digest}" isn't a valid dice formula`);
      const r = ex.swallow.regurgitate;
      if(r && r.threshold !== undefined && typeof r.dc !== 'number') issues.push(`"${nm}": regurgitation has a damage threshold but no save DC`);
      const sameSlot = acts.filter(b=>b.actionSlot === a.actionSlot);
      if(sameSlot.indexOf(a) === sameSlot.length - 1 && sameSlot.length > 1) issues.push(`"${nm}": swallow is the last action in its slot — put it ABOVE the grappling attack, so the creature swallows when it has someone grappled and attacks otherwise`);
    }
  });
}

function validateMonster(m){
  const issues = [];
  if((m.actions||[]).some(a=>a.ext && a.ext.fromSpellbook)) m = Object.assign({}, m, { actions: m.actions.filter(a=>!(a.ext && a.ext.fromSpellbook)) });
  if(!m.name || !String(m.name).trim()) issues.push('Monster name is blank');
  if(m.type && !VALID_CREATURE_TYPES.includes(m.type)) issues.push(`Creature type "${m.type}" is not recognized`);
  if(m.cr && !VALID_CR.includes(String(m.cr))) issues.push(`CR "${m.cr}" is not a recognized value`);
  if(typeof m.hp !== 'number') issues.push('HP must be a number');
  if(typeof m.AC !== 'number') issues.push('AC must be a number');
  if(typeof m.saveBonus !== 'number') issues.push('Save Bonus must be a number');
  if(typeof m.count !== 'number') issues.push('Count must be a number');
  (m.actions||[]).forEach((a,i)=>{ if(a.type !== 'template') validateAction(a, issues, `Action ${i+1} (${a.name||'unnamed'})`); });
  validateOrdering(m, issues);
  validateExt(m, issues);
  validateSpellbook(m, issues);
  // custom mechanics (ext.traits, an action's ext.req): the engine's own vocabulary check, so the Forge refuses exactly what the War Table would skip
  if(m.ext && (m.ext.traits !== undefined || m.ext.traitsV !== undefined || (m.actions || []).some(a=>a.ext && a.ext.req)) && typeof TacEngine !== 'undefined' && TacEngine.validateTraits)
    TacEngine.validateTraits(m.ext, m.actions || []).forEach(w=>issues.push(w));
  return issues;
}

function sanitizeMonster(m){
  // Drop obviously-junk placeholder actions (blank name with zero dpr/toHit) —
  // these come from over-eager slot padding and should never have been generated.
  m.actions = (m.actions||[]).filter(a=>{
    const blankName = !a.name || !String(a.name).trim();
    const zeroAtk = a.type==='atk' && (a.dpr===0 || a.dpr==='0') && (a.toHit===0 || a.toHit==='0');
    return !(blankName && zeroAtk);
  });
  return m;
}

/* ---------------------------------------------------------
   Spellcasting: spell slots + a spell list (ext.spellbook)
   The War Table picks a spell every turn from the whole list, by what the situation needs and what
   the slot is worth. The exported JSON only understands fixed actions, so on
   export the list is compiled into ordinary limited-use actions (ext.fromSpellbook): the slots are
   shared out between the levelled spells and each gets a sensible "use when" condition.
   (The spellbook editor, spellbookPanel, is in js/forge-editors.js.)
--------------------------------------------------------- */
const avgD = x => { try{ return TacEngine.avgDice(x); }catch(e){ return parseFloat(x) || 0; } };
function spellCond(sp){
  if(sp.actionSlot === 4) return 'default';
  if(sp.type === 'heal') return sp.target === 'self' ? (sp.tempHP ? 'has no THP' : 'is under half HP') : 'ally under half HP';
  const lasting = sp.buff && (sp.buff.duration === 'entire encounter' || sp.buff.duration === 'repeat the save each round');
  if((sp.type === 'buff' || sp.type === 'debuff') && lasting) return 'not used yet';
  if(sp.type === 'atk' && sp.useSaves && (sp.targets || 1) > 1) return 'enemy count multiple';
  return 'default';
}
function spellDamage(sp){
  if(sp.type !== 'atk') return 0;
  const d = avgD(sp.dpr);
  return sp.useSaves ? d * 0.6 * (sp.targets || 1) : d * 0.65 * (sp.targets || 1);
}
function compileSpellbook(c){
  const own = (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
  const sb = c.ext && c.ext.spellbook;
  if(!sb || !Array.isArray(sb.spells) || !sb.spells.length) return own;
  const reset = sb.slotReset === 'sr' ? 'sr' : 'lr';
  const slots = Array.from({ length: 9 }, (_, i) => Math.max(0, parseInt((sb.slots || [])[i], 10) || 0));
  const spells = sb.spells.filter(sp=>sp && sp.type && !(sp.ext && sp.ext.wtOnly));
  const lvl = sp => Math.max(0, Math.min(9, parseInt(sp.level, 10) || 0));
  const levelled = spells.filter(sp=>lvl(sp) > 0);
  const weight = sp => sp.actionSlot === 4 ? 1 : sp.type === 'debuff' ? 3 : sp.type === 'heal' ? 2.5 : sp.type === 'buff' ? 2 : (sp.useSaves && (sp.targets || 1) > 1) ? 2.5 : 1.5;
  const uses = new Map(levelled.map(sp=>[sp.id, 0]));
  for(let L = 9; L >= 1; L--){
    const n = slots[L-1]; if(!n) continue;
    const elig = levelled.filter(sp=>lvl(sp) <= L);
    if(!elig.length) continue;
    const w = elig.map(sp=>weight(sp) * (lvl(sp) === L ? 2 : 1));
    const tot = w.reduce((a,b)=>a+b, 0);
    const share = w.map(x=>x / tot * n), got = share.map(Math.floor);
    let left = n - got.reduce((a,b)=>a+b, 0);
    share.map((x,i)=>[x - got[i], i]).sort((a,b)=>b[0]-a[0]).forEach(([,i])=>{ if(left > 0){ got[i]++; left--; } });
    elig.forEach((sp,i)=>uses.set(sp.id, uses.get(sp.id) + got[i]));
  }
  const mk = (sp, freq) => {
    const ext = Object.assign({}, sp.ext || {}, { fromSpellbook: true });
    if(sp.type === 'template') return { type: 'template', id: 'sbc-' + sp.id, freq, condition: spellCond(sp), templateOptions: sp.templateOptions, ext };
    const { level, concentration, upcast, ...rest } = sp;
    return Object.assign({}, rest, { id: 'sbc-' + sp.id, name: sp.name, actionSlot: typeof sp.actionSlot === 'number' ? sp.actionSlot : 0,
      freq, condition: spellCond(sp), targets: sp.targets || 1, ext });
  };
  const rank = sp => sp.type === 'heal' ? 0 : sp.type === 'debuff' ? 1 : sp.type === 'buff' ? 2 : (sp.useSaves && (sp.targets || 1) > 1) ? 3 : 4;
  const comp = levelled.filter(sp=>uses.get(sp.id) > 0).sort((a,b)=>rank(a) - rank(b) || lvl(b) - lvl(a)).map(sp=>mk(sp, { reset, uses: uses.get(sp.id) }));
  // cantrips: the strongest damage cantrip per slot, if it beats the creature's own at-will attack there
  [0, 1].forEach(slot=>{
    const best = spells.filter(sp=>!lvl(sp) && (sp.actionSlot ?? 0) === slot && sp.type === 'atk').sort((a,b)=>spellDamage(b) - spellDamage(a))[0];
    if(!best) return;
    const mine = own.filter(a=>a.actionSlot === slot && a.type === 'atk' && a.freq === 'at will' && a.condition === 'default').reduce((m,a)=>Math.max(m, spellDamage(a)), 0);
    if(spellDamage(best) > mine) comp.push(mk(best, 'at will'));
  });
  // each compiled action goes above the first at-will "default" action of its slot (the export is read top-down)
  const out = own.slice();
  comp.forEach(ca=>{
    const i = out.findIndex(x=>x.actionSlot === ca.actionSlot && x.freq === 'at will' && x.condition === 'default' && !(x.ext && x.ext.fromSpellbook));
    if(i < 0) out.push(ca); else out.splice(i, 0, ca);
  });
  return out;
}
function exportCreature(m){
  let c = stripInternal(m);
  // ext.scores (the six ability scores: the War Table's monster tiers, lowered scores) is not part of the save-file format: a plain export is the same as before tiers
  // ext.aiPlan (a boss's authored hints, War Table only) is not part of it either
  // ext.hitDice (a party member's Hit Dice for the War Table's short rest) is not part of it either, nor ext.companion (a companion the War Table makes)
  if(c.ext && (c.ext.scores || c.ext.aiPlan || c.ext.hitDice || c.ext.companion)){ const { scores, aiPlan, hitDice, companion, ...rest } = c.ext; c = Object.assign({}, c, { ext: rest }); if(!Object.keys(rest).length) delete c.ext; }
  if((c.actions || []).some(a=>a.ext && a.ext.wtOnly)) c = Object.assign({}, c, { actions: c.actions.filter(a=>!(a.ext && a.ext.wtOnly)) });
  // a swallow needs a grab: when the only one was War-Table-only (Behir's Constrict is a save), the swallow can never fire in the export either
  if((c.actions || []).some(a=>a.ext && a.ext.swallow) && !c.actions.some(a=>a.ext && a.ext.grapple)) c = Object.assign({}, c, { actions: c.actions.filter(a=>!(a.ext && a.ext.swallow)) });
  if(!(c.ext && c.ext.spellbook) && !(c.actions || []).some(a=>a.ext && a.ext.fromSpellbook)) return c;
  return Object.assign({}, c, { actions: compileSpellbook(c) });
}
function validateSpellbook(m, issues){
  const sb = m.ext && m.ext.spellbook;
  if(!sb) return;
  const slots = Array.from({ length: 9 }, (_, i) => parseInt((sb.slots || [])[i], 10) || 0);
  (sb.spells || []).forEach(sp=>{
    const nm = sp.name || sp.templateOptions?.templateName || 'unnamed';
    if(sp.type !== 'template' && !(sp.ext && sp.ext.wtOnly)) validateAction(Object.assign({}, sp, { freq: 'at will', condition: 'default', actionSlot: typeof sp.actionSlot === 'number' ? sp.actionSlot : 0 }), issues, `Spell "${nm}"`);
    const L = parseInt(sp.level, 10) || 0;
    if(L > 0 && !slots.slice(L - 1).some(n=>n > 0)) issues.push(`Spell "${nm}" is level ${L}, but there are no level ${L}+ spell slots, so it can never be cast`);
  });
}

/* ---------------------------------------------------------
   Export
--------------------------------------------------------- */
function stripInternal(m){
  const { _warnings, _notes, _unread, ...clean } = m;
  return clean;
}

/* an encounter's long rest and exhaustion before it (docs/ai-v2.md "Phase 14"): absent = none */
function encDayFields(e){
  return Object.assign({}, e && e.longRest ? { longRest: true } : {}, e && +e.exhaustion > 0 ? { exhaustion: Math.min(6, Math.floor(+e.exhaustion)) } : {});
}
function encMapField(i){
  const m = typeof window !== 'undefined' && window.WarTable && window.WarTable.mapOf ? window.WarTable.mapOf(i) : null;
  return m ? { map: m } : {};
}
/* the shape of a saved map: { w, h, gapFt, cells: { "x,y": { t, h, hz, fuel, lamp, lit } }, positions: { key: { x, y } } } */
function checkMap(m, where, errors){
  if(!m || typeof m !== 'object' || Array.isArray(m)){ errors.push(`${where}: map must be an object`); return; }
  for(const k of ['w', 'h', 'gapFt']) if(k in m && !(typeof m[k] === 'number' && m[k] >= 0)) errors.push(`${where}: map.${k} must be a number`);
  if('cells' in m && (!m.cells || typeof m.cells !== 'object' || Object.keys(m.cells).some(k => !/^\d+,\d+$/.test(k) || !m.cells[k] || typeof m.cells[k] !== 'object'))) errors.push(`${where}: map.cells must map "x,y" to a square's features`);
  if('positions' in m && (!m.positions || typeof m.positions !== 'object' || Object.values(m.positions).some(p => !p || typeof p.x !== 'number' || typeof p.y !== 'number'))) errors.push(`${where}: map.positions must map creatures to { x, y }`);
}
function buildDayObject(){
  return {
    updated: Date.now(),
    name: document.getElementById('dayNameInput').value || 'Adventuring Day',
    players: PARTY_PLAYERS.map(exportCreature),
    encounters: encounters.map((e, i)=>({
      ...(e.name ? { name: e.name } : {}),
      monsters: e.monsters.map(exportCreature),
      playersSurprised: !!e.playersSurprised,
      monstersSurprised: !!e.monstersSurprised,
      ...(e.shortRest ? { shortRest: true } : {}),
      ...(e.lairActions === false ? { lairActions: false } : {}),    // the lair toggle: absent = lair actions on
      ...(LIGHTS[e.light] ? { light: e.light } : {}),                 // the light (docs/ai-v2.md "Phase 10"): absent = bright
      ...encDayFields(e),
      ...encMapField(i)                                                // its War Table map (docs/ai-v2.md "Phase 14"): absent = none painted
    }))
  };
}

function refreshPreview(){
  updateSchemaStatus();
  scheduleSave();
  const pre = document.getElementById('jsonPreview');
  if(pre.style.display !== 'none'){
    pre.textContent = JSON.stringify(buildDayObject(), null, 2);
  }
}

document.getElementById('previewToggle').addEventListener('click', ()=>{
  const pre = document.getElementById('jsonPreview');
  const showing = pre.style.display !== 'none';
  pre.style.display = showing ? 'none' : 'block';
  document.getElementById('previewToggle').textContent = (showing?'▸':'▾') + ' show JSON preview';
  if(!showing) refreshPreview();
});

document.getElementById('downloadBtn').addEventListener('click', ()=>{
  const obj = buildDayObject();
  const blob = new Blob([JSON.stringify(obj, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (obj.name || 'adventuring-day').replace(/[^a-z0-9\\-_]+/gi,'_') + '.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

document.getElementById('copyBtn').addEventListener('click', async ()=>{
  const obj = buildDayObject();
  try{
    await navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
    setStatus('parseStatus', 'Copied full day JSON to clipboard.', 'ok');
  }catch(err){
    setStatus('parseStatus', "Couldn't copy — use Download instead.", 'err');
  }
});

document.getElementById('dayNameInput').addEventListener('input', refreshPreview);

/* ---------------------------------------------------------
   Utils
--------------------------------------------------------- */
function escapeHtml(str){
  return String(str).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(str){ return escapeHtml(str); }


/* ---------------------------------------------------------
   Real schema check — the Forge's own save-format validators
   in the engine script above, so "valid here" = "loads on the site".
--------------------------------------------------------- */
/* Checks a day against the day save-file format using the Forge's own validators
   (the same rules the cards' warnings use: required fields, allowed values, number formats). */
/* How many creatures one side of a fight holds at most (TacEngine.MAX_SIDE; 60 if the engine is not loaded) and how many an
   encounter's list has. The count boxes keep to it, the day check names a file that goes over, the engine drops the rest. */
const sideCap = () => (typeof TacEngine !== 'undefined' && TacEngine.MAX_SIDE) || 60;
const sideTotal = list => (list || []).reduce((n, m)=>n + Math.max(1, (m && m.count) || 1), 0);
/* a count for the creature at index `at` of `list`, kept so the side stays within the cap (and at least 1); `cut` says it was lowered */
function fitCount(list, at, want){
  const others = sideTotal(list) - Math.max(1, (list[at] && list[at].count) || 1);
  const room = Math.max(1, sideCap() - others);
  const n = Math.max(1, Math.floor(want) || 1);
  return { n: Math.min(n, room), cut: n > room, cap: sideCap() };
}
const capNote = cap => `At most ${cap} creatures fit in one encounter (a bigger crowd makes a fight take minutes), so the count stops there.`;

function checkRealSchema(day){
  const errors = [];
  if(!day || typeof day !== 'object') return { ok:false, errors:['Not a day object.'] };
  if(!Array.isArray(day.players)) errors.push('players: missing or not a list');
  if(!Array.isArray(day.encounters)) errors.push('encounters: missing or not a list');
  const checkCreature = (c, where) => {
    if(!c || typeof c !== 'object'){ errors.push(`${where}: not a creature`); return; }
    if(!c.id) errors.push(`${where}: missing id`);
    if(!['custom','monster','player'].includes(c.mode)) errors.push(`${where} (${c.name || '?'}): mode must be custom, monster or player`);
    (c.actions || []).forEach((a, i)=>{ if(!a.id) errors.push(`${where} (${c.name || '?'}) action ${i + 1}: missing id`); });
    validateMonster(c).forEach(w=>errors.push(`${where} (${c.name || '?'}): ${w}`));
  };
  (day.players || []).forEach((p, i)=>checkCreature(p, `players[${i}]`));
  (day.encounters || []).forEach((e, i)=>{
    if(!e || !Array.isArray(e.monsters)){ errors.push(`encounters[${i}]: missing monsters list`); return; }
    if('lairActions' in e && typeof e.lairActions !== 'boolean') errors.push(`encounters[${i}]: lairActions must be true or false`);   // the lair toggle (absent = on)
    if('light' in e && !LIGHTS[e.light]) errors.push(`encounters[${i}]: light must be one of ${Object.keys(LIGHTS).join(', ')}`);   // the light (absent = bright)
    if('longRest' in e && typeof e.longRest !== 'boolean') errors.push(`encounters[${i}]: longRest must be true or false`);   // a long rest before it (docs/ai-v2.md "Phase 14")
    if('exhaustion' in e && !(Number.isInteger(e.exhaustion) && e.exhaustion >= 0 && e.exhaustion <= 6)) errors.push(`encounters[${i}]: exhaustion must be a whole number from 0 to 6`);
    if('map' in e) checkMap(e.map, `encounters[${i}]`, errors);
    e.monsters.forEach((m, j)=>checkCreature(m, `encounters[${i}].monsters[${j}]`));
    if(sideTotal(e.monsters) > sideCap()) errors.push(`encounters[${i}]: ${sideTotal(e.monsters)} creatures in all, over the limit of ${sideCap()} (lower the counts)`);
  });
  if(sideTotal(day.players) > sideCap()) errors.push(`players: ${sideTotal(day.players)} creatures in all, over the limit of ${sideCap()} (lower the counts)`);
  return { ok: !errors.length, errors };
}

function updateSchemaStatus(){
  const el = document.getElementById('schemaStatus');
  if(!el) return;
  const res = checkRealSchema(buildDayObject());
  if(res.ok){
    el.className = 'status ok';
    el.innerHTML = '✓ Passes the Forge\'s save-file format checks — ready to export.';
  } else {
    el.className = 'status err';
    el.innerHTML = `✕ This file has ${res.errors.length} format issue${res.errors.length===1?'':'s'}:<ul class="schema-errors">${res.errors.slice(0,12).map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
  }
}
