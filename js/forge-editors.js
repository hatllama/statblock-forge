/* =====================================================================
   FORGE — the editors on a creature's sheet: the visual action editor (actionEditor, actionForm, mechanicsPanel,
   freqFields, handleFieldChange, handleEditorClick), the spellcasting editor (spellbookPanel), the action audit
   (tactics tips, warnings), the six saving throws, the creature's War Table fields (data-ext) and its combat style
   (stylePanel/setStyle/migrateStyle). Part of the Forge view, split out of js/forge.js.
   Load order: after js/forge-format.js, before js/forge-import.js. Plain globals like the rest of the Forge. At load it
   only wires its listeners on #forgeDynamic (before js/forge.js wires the panel's own ones, as it always has); the
   functions are called after every script has loaded, so they may use what js/forge.js declares (encounters,
   renderForge, renderPartyBar, uid…).
   Contents (grep the banner text, in file order):
     - Visual action editor
     - Spellcasting editor
     - action audit, the six saving throws (ext.saves), combat style, the creature's ext fields
   ===================================================================== */

/* ---------------------------------------------------------
   Visual action editor
--------------------------------------------------------- */
const SLOT_DEFS = [
  {v:0,  label:'Action'},
  {v:1,  label:'Bonus Action'},
  {v:4,  label:'Reaction'},
  {v:2,  label:'Legendary Action'},
  {v:3,  label:'Lair Action'},
  {v:5,  label:'Other 1 (passive)'},
  {v:6,  label:'Other 2 (passive)'},
  {v:-3, label:'Before the encounter starts'},
  {v:-1, label:'When reduced to 0 HP'},
  {v:-2, label:'When it drops an enemy to 0 HP'},
];
const SLOT_LABEL = Object.fromEntries(SLOT_DEFS.map(s=>[s.v, s.label]));
const TYPE_LABELS = { atk:'Attack / damage', heal:'Heal', buff:'Buff (self or ally)', debuff:'Debuff (enemy, save-based)' };
const CONDITION_LABELS = {
  'default':'Always (fallback)',
  'is available':'Is available (e.g. recharge ready)',
  'not used yet':'Not used yet this fight',
  'is under half HP':'This creature is under half HP',
  'has no THP':'This creature has no temp HP',
  'ally at 0 HP':'An ally is at 0 HP',
  'ally under half HP':'An ally is under half HP',
  'enemy count one':'Only one enemy left',
  'enemy count multiple':'Multiple enemies left',
};
const FREQ_KINDS = [
  ['at will','At will'], ['1/fight','Once per fight'], ['1/day','Once per day'],
  ['recharge','Recharge (cooldown)'], ['sr','Uses per short rest'], ['lr','Uses per long rest'],
];
const openActions = new Set();
const openJson = new Set();

function freqKind(f){
  if(typeof f === 'string') return f;
  if(f && f.reset) return f.reset;
  return 'at will';
}
function freqLabel(f){
  if(typeof f === 'string') return f === 'at will' ? 'at will' : f === '1/fight' ? '1/fight' : '1/day';
  if(f?.reset === 'recharge') return `recharge every ${f.cooldownRounds} rds`;
  if(f?.reset === 'sr') return `${f.uses}/short rest`;
  if(f?.reset === 'lr') return `${f.uses}/long rest`;
  return '?';
}
function describeBuff(b){
  if(!b) return 'no effect';
  const parts = [];
  const sign = v => (typeof v === 'number' || /^\d/.test(String(v))) ? '+'+v : v;
  if(b.ac !== undefined) parts.push(`${sign(b.ac)} AC`);
  if(b.toHit !== undefined) parts.push(`${sign(b.toHit)} to hit`);
  if(b.save !== undefined) parts.push(`${sign(b.save)} to saves`);
  if(b.damage !== undefined) parts.push(`${sign(b.damage)} dmg`);
  if(b.damageReduction !== undefined) parts.push(`−${b.damageReduction} dmg taken/hit`);
  if(b.damageMultiplier !== undefined) parts.push(`×${b.damageMultiplier} dmg dealt`);
  if(b.damageTakenMultiplier !== undefined) parts.push(`×${b.damageTakenMultiplier} dmg taken`);
  if(b.condition) parts.push(b.condition);
  return (parts.join(', ') || 'no effect') + ` (${b.duration || '?'})`;
}
function describeAction(a){
  if(a.type === 'template') return `Built-in template: ${a.templateOptions?.templateName || '?'}`;
  const bits = [];
  if(a.type === 'atk'){
    if(a.useSaves) bits.push(`DC ${a.toHit} ${a.ext && a.ext.saveAbility ? a.ext.saveAbility.toUpperCase() + ' ' : ''}save, ${a.dpr} dmg${a.halfOnSave?' (half on save)':''} · up to ${a.targets} target${a.targets==1?'':'s'}`);
    else bits.push(`${a.targets > 1 ? a.targets+' hits × ' : ''}${a.dpr} dmg · +${String(a.toHit).replace(/^\+/,'')} to hit`);
    if(a.riderEffect) bits.push(`+ ${describeBuff(a.riderEffect.buff)}`);
  } else if(a.type === 'heal'){
    bits.push(`heals ${a.amount}${a.tempHP?' temp HP':''}`);
  } else if(a.type === 'buff'){
    bits.push(describeBuff(a.buff));
  } else if(a.type === 'debuff'){
    bits.push(`DC ${a.saveDC} ${a.ext && a.ext.saveAbility ? a.ext.saveAbility.toUpperCase() + ' ' : ''}save → ${describeBuff(a.buff)}`);
  }
  bits.push(...extBits(a));
  bits.push(freqLabel(a.freq));
  if(a.condition && a.condition !== 'default') bits.push(`when: ${a.condition}`);
  return bits.join(' · ');
}
/* the War Table mechanics on an action, in a few words each */
function extBits(a){
  const bits = [];
  const ex = a.ext || {};
  if(ex.grapple) bits.push(`grapples (escape DC ${ex.grapple.escapeDC ?? '?'})`);
  if(ex.swallow) bits.push(`swallows ≤${ex.swallow.maxSize || 'Medium'}${ex.swallow.digest ? `, ${ex.swallow.digest}/turn inside` : ''}${ex.swallow.regurgitate?.threshold ? `, regurgitates on ${ex.swallow.regurgitate.threshold}+ (DC ${ex.swallow.regurgitate.dc ?? '?'})` : ''}`);
  if(ex.onlyIfEnemiesSurprised) bits.push('only if enemies surprised');
  if(ex.successChance !== undefined) bits.push(`works ${Math.round(ex.successChance*100)}% of the time`);
  if(ex.sneak) bits.push('Sneak Attack');
  if(ex.onHit && ex.onHit.vex) bits.push('Vex');
  if(ex.leap) bits.push('leaps');
  if(ex.dot) bits.push(`${ex.dot.dice} each turn`);
  if(ex.arc) bits.push(`then ${ex.arc} as a bonus action`);
  if(ex.speedBonus) bits.push(`${ex.speedBonus > 0 ? '+' : ''}${ex.speedBonus} ft speed`);
  if(ex.mirror) bits.push(`${ex.mirror} duplicates`);
  if(ex.onHit && ex.onHit.push) bits.push(`pushes ${ex.onHit.push} ft`);
  if(ex.legendaryCost > 1) bits.push(`costs ${ex.legendaryCost} legendary actions`);
  if(ex.selfOnly) bits.push('self only');
  if(ex.stepAway) bits.push(`steps ${ex.stepAway} ft away when a foe ends its turn next to it`);
  if(ex.loseAction) bits.push('costs its action');
  if(ex.damageType) bits.push(ex.damageType);
  if(ex.saveOnDamage) bits.push('save again when hurt');
  if(ex.minCatch) bits.push(`needs ${ex.minCatch}+ enemies`);
  if(ex.wtWhen === 'losing') bits.push('when losing');
  if(a.type === 'debuff' && ex.speedBonus < 0) bits.push(ex.speedBonus <= -60 ? 'stops movement' : `speed ${ex.speedBonus} ft`);
  if(a.type === 'debuff' && ex.onHit && ex.onHit.noReactions) bits.push('no reactions');
  if(ex.onHit && ex.onHit.drain) bits.push('drains');
  if(ex.zone && ex.zone.difficult) bits.push('difficult terrain');
  if(ex.zone && ex.zone.fog) bits.push('blocks sight');
  if(ex.endsOnDamage) bits.push('ends on damage');
  if(ex.teleport) bits.push(`teleports ${ex.teleport} ft`);
  if(ex.grantFly) bits.push(`fly ${ex.grantFly} ft`);
  if(ex.pool) bits.push(`pool of ${ex.pool.dice}d${ex.pool.die || 6}`);
  if(ex.aid) bits.push('+max HP');
  if(ex.retaliate) bits.push(`${ex.retaliate.dmg}${ex.retaliate.perLevel ? '/slot level' : ''} back at melee attackers`);
  if(ex.tempBuff && ex.tempBuff.ac) bits.push(`+${ex.tempBuff.ac} AC while temp HP lasts`);
  if(ex.bolt) bits.push(ex.bolt.effect && ex.bolt.effect.slowHalf ? `halves speed a hit while ${ex.bolt.resource} lasts` : `+${ex.bolt.dice} a hit while ${ex.bolt.resource} lasts`);
  if(ex.seq) bits.push(`${ex.seq.length} unlike swings`);
  if(ex.condDmg) ex.condDmg.forEach(c => bits.push(`+${c.dice} ${c.when === 'adv' ? 'with Advantage' : c.when === 'held' ? 'on what it grapples' : c.when === 'bloodied' ? 'on a Bloodied target' : c.when === 'prone' ? 'on a Prone target' : 'against ' + (c.types || []).join(', ')}`));
  if(ex.nearBonus) bits.push(`+${ex.nearBonus.dice} within ${ex.nearBonus.within} ft`);
  if(ex.coin){ const w = o => (o && (o.miss ? 'the attack misses' : (o.buff && o.buff.condition ? o.buff.condition.replace('Attacks with ', '').toLowerCase() : '') + (o.hitDmg ? ' +' + o.hitDmg : ''))) || 'nothing'; bits.push(`coin flip: heads ${w(ex.coin.heads)}, tails ${w(ex.coin.tails)}`); }
  if(ex.wtOnly) bits.push('War Table only');
  if(ex.wtSkip) bits.push('export only');
  if(typeof ex.range === 'number') bits.push(ex.range <= 5 ? 'melee' : `${ex.range} ft`);
  return bits;
}
function spellIssues(a){
  if(a.type === 'template') return [];
  const out = [];
  validateAction(Object.assign({}, a, { freq: 'at will', condition: 'default', actionSlot: typeof a.actionSlot === 'number' ? a.actionSlot : 0 }), out, '');
  return out.map(x=>x.replace(/^: /,''));
}
function actionIssues(a){
  if(a.type === 'template') return [];
  const out = [];
  validateAction(a, out, '');
  return out.map(s=>s.replace(/^: /,''));
}

function opts(list, cur){
  return list.map(([v,l])=>`<option value="${escapeAttr(String(v))}" ${String(v)===String(cur)?'selected':''}>${escapeHtml(l)}</option>`).join('');
}
function dataAttrs(mi, aid, k, kind, re){
  return `data-mi="${mi}" data-aid="${aid}" data-k="${k}" data-kind="${kind}"${re?' data-re="1"':''}`;
}
function fInput(label, mi, aid, k, kind, val, help, cls){
  const v = (val === undefined || val === null) ? '' : val;
  return `<div class="ae-f ${cls||''}"><label>${label}</label><input ${dataAttrs(mi,aid,k,kind)} value="${escapeAttr(String(v))}">${help?`<div class="help">${help}</div>`:''}</div>`;
}
function fSelect(label, mi, aid, k, kind, list, cur, re, help, cls){
  return `<div class="ae-f ${cls||''}"><label>${label}</label><select ${dataAttrs(mi,aid,k,kind,re)}>${opts(list,cur)}</select>${help?`<div class="help">${help}</div>`:''}</div>`;
}
function fCheck(label, mi, aid, k, checked){
  return `<label class="ae-check"><input type="checkbox" ${dataAttrs(mi,aid,k,'bool',true)} ${checked?'checked':''}> ${label}</label>`;
}

function buffEditor(mi, aid, prefix, b){
  b = b || {};
  return `<div class="ae-grid">
    ${fSelect('Duration', mi, aid, prefix+'.duration', 'str', VALID_BUFF_DURATIONS.map(d=>[d,d]), b.duration)}
    ${fSelect('Condition', mi, aid, prefix+'.condition', 'optstr', [['','— none —'], ...VALID_CREATURE_CONDITIONS.map(c=>[c,c])], b.condition||'')}
    ${fInput('AC bonus', mi, aid, prefix+'.ac', 'optdice', b.ac, 'e.g. 2 or -2')}
    ${fInput('To-hit bonus', mi, aid, prefix+'.toHit', 'optdice', b.toHit, 'e.g. 2 or 1d4')}
    ${fInput('Bonus damage', mi, aid, prefix+'.damage', 'optdice', b.damage, 'Added to its attacks')}
    ${fInput('Damage reduction', mi, aid, prefix+'.damageReduction', 'optdice', b.damageReduction, 'Flat, per hit taken')}
    ${fInput('Saving throw bonus', mi, aid, prefix+'.save', 'optdice', b.save, 'Bless +1d4, Mind Sliver -1d4')}
    ${fInput('Damage dealt ×', mi, aid, prefix+'.damageMultiplier', 'optnum', b.damageMultiplier, '1 normal · 1.5 = +50%')}
    ${fInput('Damage taken ×', mi, aid, prefix+'.damageTakenMultiplier', 'optnum', b.damageTakenMultiplier, '0.5 resist · 2 vulnerable')}
  </div>`;
}

function spellFields(mi, a){
  if(!isSB(mi)) return '';
  const lvls = [[0,'Cantrip']].concat([1,2,3,4,5,6,7,8,9].map(l=>[l,'Level '+l]));
  return `<div class="ae-grid">
    ${fSelect('Spell level', mi, a.id, '__spLevel', 'str', lvls, a.level || 0, true)}
    ${a.level ? fInput('Upcast: extra per slot level', mi, a.id, '__spUpcast', 'str', a.upcast || '', 'e.g. 1d8. Blank = no benefit') : ''}
    ${a.level && (a.type === 'debuff' || a.type === 'buff' || a.type === 'heal') ? fInput('Extra targets per higher slot', mi, a.id, '__spUpT', 'str', a.upcastTargets || '', 'Hold Person: 1') : ''}
    ${a.level ? fCheck('Concentration', mi, a.id, '__spConc', !!a.concentration) : ''}
  </div>`;
}
function actionForm(mi, a){
  if(a.type === 'template' && isSB(mi)){
    return `<div class="ae-form"><div class="help" style="margin-top:8px;font-size:13px;color:var(--parchment-faint);">Built-in template: ${escapeHtml(a.templateOptions?.templateName||'?')}.</div>${spellFields(mi, a)}</div>`;
  }
  if(a.type === 'template'){
    return `<div class="ae-form"><div class="help" style="margin-top:8px;font-size:13px;color:var(--parchment-faint);">This uses one of the save format's built-in templates (${escapeHtml(a.templateOptions?.templateName||'?')}). Only its frequency and condition are editable here; use Advanced JSON for anything else.</div>
      <div class="ae-grid">${freqFields(mi,a)}${fSelect('Use when', mi, a.id, 'condition', 'str', VALID_CONDITIONS.map(c=>[c, CONDITION_LABELS[c]||c]), a.condition)}</div></div>`;
  }
  const isEnemyT = a.type === 'atk' || a.type === 'debuff';
  const targetList = (isEnemyT ? VALID_ENEMY_TARGETS : VALID_ALLY_TARGETS).map(t=>[t,t]);
  let countLabel = 'Targets', countHelp = '';
  if(a.type === 'atk' && !a.useSaves){ countLabel = 'Number of hits'; countHelp = 'Multiattack: 3 attacks = 3'; }
  else if(a.type === 'atk' || a.type === 'debuff'){ countLabel = 'Creatures caught'; countHelp = 'Each rolls its own save'; }

  let typeFields = '';
  if(a.type === 'atk'){
    const rider = a.riderEffect;
    typeFields = `
      <div class="ae-seg">
        <button data-mi="${mi}" data-aid="${a.id}" data-seg="useSaves" data-val="0" class="${!a.useSaves?'on':''}">Attack roll</button>
        <button data-mi="${mi}" data-aid="${a.id}" data-seg="useSaves" data-val="1" class="${a.useSaves?'on':''}">Saving throw</button>
      </div>
      <div class="ae-grid">
        ${fInput(a.useSaves ? 'Save DC' : 'To-hit bonus', mi, a.id, 'toHit', 'dice', a.toHit)}
        ${a.useSaves ? fSelect('Saving throw', mi, a.id, '__saveAb', 'str', SAVE_OPTS, (a.ext && a.ext.saveAbility) || '') : ''}
        ${fInput(a.useSaves ? 'Damage' : 'Damage per hit', mi, a.id, 'dpr', 'dice', a.dpr, 'e.g. 2d6 + 3, or an average like 8.5')}
        ${a.useSaves ? fCheck('Half damage on a save', mi, a.id, 'halfOnSave', !!a.halfOnSave) : ''}
      </div>
      <div class="ae-sub">
        ${fCheck('Also applies a lingering effect on hit / failed save', mi, a.id, '__riderOn', !!rider)}
        ${rider ? `
          <div class="ae-grid">
            ${fCheck('Same roll as the main effect', mi, a.id, '__riderSame', rider.dc === 99)}
            ${rider.dc !== 99 ? fInput('Separate save DC', mi, a.id, 'riderEffect.dc', 'num', rider.dc) : ''}
            ${rider.dc !== 99 ? fSelect('Its saving throw', mi, a.id, '__riderSave', 'str', SAVE_OPTS, (a.ext && a.ext.riderSave) || '') : ''}
          </div>
          ${buffEditor(mi, a.id, 'riderEffect.buff', rider.buff)}` : ''}
      </div>`;
  } else if(a.type === 'heal'){
    typeFields = `<div class="ae-grid">
      ${fInput('Amount healed', mi, a.id, 'amount', 'dice', a.amount, 'e.g. 2d8 + 3')}
      ${fCheck('Grants temporary HP instead', mi, a.id, 'tempHP', !!a.tempHP)}
    </div>`;
  } else if(a.type === 'buff'){
    typeFields = `<div class="ae-sub"><div class="ae-sub-title">Effect</div>${buffEditor(mi, a.id, 'buff', a.buff)}</div>`;
  } else if(a.type === 'debuff'){
    typeFields = `<div class="ae-grid">${fInput('Save DC', mi, a.id, 'saveDC', 'num', a.saveDC)}${fSelect('Saving throw', mi, a.id, '__saveAb', 'str', SAVE_OPTS, (a.ext && a.ext.saveAbility) || '')}</div>
      <div class="ae-sub"><div class="ae-sub-title">Effect on a failed save</div>${buffEditor(mi, a.id, 'buff', a.buff)}</div>`;
  }

  const sb = isSB(mi);
  return `<div class="ae-form">
    <div class="ae-grid">
      ${fInput('Name', mi, a.id, 'name', 'str', a.name, '', 'wide')}
      ${fSelect('Type', mi, a.id, '__type', 'str', Object.entries(TYPE_LABELS), a.type, true)}
      ${fSelect(sb ? 'Casting time' : 'Slot', mi, a.id, 'actionSlot', 'num', (sb ? SLOT_DEFS.filter(s=>[0,1,4].includes(s.v)) : SLOT_DEFS).map(s=>[s.v, s.label]), a.actionSlot, true)}
      ${sb ? '' : fSelect('Use when', mi, a.id, 'condition', 'str', VALID_CONDITIONS.map(c=>[c, CONDITION_LABELS[c]||c]), a.condition)}
      ${fSelect('Aim at', mi, a.id, 'target', 'str', targetList, a.target)}
      ${fInput(countLabel, mi, a.id, 'targets', 'int', a.targets, countHelp)}
      ${sb ? '' : freqFields(mi, a)}
    </div>
    ${spellFields(mi, a)}
    ${typeFields}
    ${mechanicsPanel(mi, a)}
  </div>`;
}

const SIZE_OPTS = ['Tiny','Small','Medium','Large','Huge','Gargantuan'].map(z=>[z,z]);
function mechanicsPanel(mi, a){
  const ex = a.ext || {};
  const g = ex.grapple, sw = ex.swallow;
  // folded: nearly every field here is rare. The summary says how many are set.
  const set = Object.keys(ex).filter(k=>!['range','damageType','saveAbility','riderSave','fromSpellbook','innateSpell','resource','resourceCost'].includes(k)).length;
  let html = `<details class="ae-sub ae-mech" data-mech="${a.id}" ${openMech.has(a.id) ? 'open' : ''}><summary class="ae-sub-title">Special mechanics, range and area <span class="ext-note">${set ? set + ' set · ' : ''}used by the War Table; the export leaves them out</span></summary>`;
  if(a.type === 'atk'){
    html += fCheck('Grapples the target on a hit', mi, a.id, '__grappleOn', !!g);
    if(g) html += `<div class="ae-grid">
      ${fInput('Escape DC', mi, a.id, 'ext.grapple.escapeDC', 'num', g.escapeDC)}
      ${fSelect('Max target size', mi, a.id, 'ext.grapple.maxSize', 'str', SIZE_OPTS, g.maxSize || 'Medium')}
      ${fInput('Save DC to avoid', mi, a.id, 'ext.grapple.dc', 'optnum', g.dc, 'Blank = automatic on hit')}
      ${fCheck('Grappled target is restrained', mi, a.id, 'ext.grapple.restrains', g.restrains !== false)}
    </div>`;
    html += fCheck('Swallows a creature it is grappling (this attack is used on the grappled target)', mi, a.id, '__swallowOn', !!sw);
    if(sw) html += `<div class="ae-grid">
      ${fSelect('Max size swallowed', mi, a.id, 'ext.swallow.maxSize', 'str', SIZE_OPTS, sw.maxSize || 'Medium')}
      ${fInput('Damage each turn inside', mi, a.id, 'ext.swallow.digest', 'optdice', sw.digest, 'e.g. 2d6 (acid)')}
      ${fInput('Can hold at once', mi, a.id, 'ext.swallow.capacity', 'int', sw.capacity || 1)}
      ${fInput('Regurgitate if it takes', mi, a.id, 'ext.swallow.regurgitate.threshold', 'optnum', sw.regurgitate?.threshold, 'damage in one turn from inside')}
      ${fInput('…then makes a save, DC', mi, a.id, 'ext.swallow.regurgitate.dc', 'optnum', sw.regurgitate?.dc)}
      ${fInput('Its bonus to that save', mi, a.id, 'ext.swallow.regurgitate.saveBonus', 'optnum', sw.regurgitate?.saveBonus, 'Blank = its save bonus')}
    </div>`;
  }
  html += fCheck('Only when the enemies are surprised (round 1)', mi, a.id, '__ambush', !!ex.onlyIfEnemiesSurprised);
  const oh = ex.onHit || {};
  if(a.type === 'atk' && !a.useSaves){
    html += `<div class="ae-grid">
      ${fInput('War Table damage', mi, a.id, 'ext.wtDpr', 'optdice', ex.wtDpr, 'What the War Table rolls, when "Damage" above folds in an average (e.g. 1d8 + 4 without Sneak Attack). Blank = same as Damage.')}
      ${fInput('Slows the target (ft)', mi, a.id, 'ext.onHit.slow', 'optnum', oh.slow, 'Ray of Frost, Slow mastery: speed down until your next turn')}
      ${fInput('Splash to a 2nd enemy within 5 ft', mi, a.id, 'ext.onHit.splash.dmg', 'optdice', oh.splash && oh.splash.dmg, 'Green-Flame Blade: e.g. 4')}
      ${fInput('Ongoing damage after a hit', mi, a.id, 'ext.onHit.dot.dice', 'optdice', oh.dot && oh.dot.dice, 'Damage at the start of each of its turns while concentrating')}
    </div>
    ${fCheck('Sneak Attack can apply (finesse or ranged weapon)', mi, a.id, '__x:sneak', !!ex.sneak)}
    ${fCheck('Vex mastery: a damaging hit gives advantage on your next attack against that target', mi, a.id, '__x:onHit.vex', !!oh.vex)}
    ${fCheck('Target can\'t take reactions after a hit (Shocking Grasp)', mi, a.id, '__x:onHit.noReactions', !!oh.noReactions)}
    ${fCheck('Leaps to another target within 30 ft on doubles (Chromatic Orb)', mi, a.id, '__x:leap', !!ex.leap)}`;
  }
  if(a.type === 'atk'){
    html += `<div class="ae-grid">${fInput('Damage type', mi, a.id, 'ext.damageType', 'optstr', ex.damageType, 'fire · "slashing + fire" for both · "acid/cold/fire" when the attacker picks (Chromatic Orb). Resistances and immunities use it (War Table).')}
      ${fCheck('Magical (beats resistance to nonmagical weapons)', mi, a.id, '__x:magical', !!ex.magical || !!a.level)}</div>`;
    html += `<div class="ae-grid">${fInput('Damage if the target is hurt', mi, a.id, 'ext.dprIfHurt', 'optdice', ex.dprIfHurt, 'Toll the Dead: 1d12 against a creature below max HP')}
      ${fInput('Pushes the target (ft)', mi, a.id, 'ext.onHit.push', 'optnum', oh.push, a.useSaves ? 'On a failed save (Thunderwave 10, Telekinetic Shove 5). War Table: stops at walls and creatures; off a ledge it falls.' : 'On a hit (Shove, Tavern Brawler, Push mastery)')}</div>
    ${fCheck('Heals the attacker for the damage dealt (Vampiric Bite, drain)', mi, a.id, '__x:onHit.drain', !!oh.drain)}`;
  }
  if((a.type === 'atk' || a.type === 'debuff') && ex.area){
    html += `${fCheck('Leaves difficult terrain in the area while concentrating (Entangle, Spike Growth)', mi, a.id, '__x:zone.difficult', !!(ex.zone && ex.zone.difficult))}
    ${fCheck('Heavily obscures the area: nobody sees in, out or through (Fog Cloud, War Table)', mi, a.id, '__x:zone.fog', !!(ex.zone && ex.zone.fog))}`;
  }
  if(a.type === 'debuff'){
    html += fCheck('Ends early if the target takes damage (Suggestion, Sleep)', mi, a.id, '__x:endsOnDamage', !!ex.endsOnDamage);
  }
  if(a.type === 'heal'){
    html += `<div class="ae-grid">
      ${fInput('Dice pool size', mi, a.id, 'ext.pool.dice', 'optnum', ex.pool && ex.pool.dice, 'Healing Light: 1 + warlock level d6s per long rest (War Table spends what the wound needs)')}
      ${ex.pool ? fInput('Pool die', mi, a.id, 'ext.pool.die', 'optnum', ex.pool.die, 'd6 = 6') : ''}
      ${ex.pool ? fInput('Most dice per use', mi, a.id, 'ext.pool.maxPer', 'optnum', ex.pool.maxPer, 'Healing Light: Charisma modifier') : ''}
      ${a.tempHP ? fInput('Damage to melee attackers while temp HP lasts', mi, a.id, 'ext.retaliate.dmg', 'optnum', ex.retaliate && ex.retaliate.dmg, 'Armor of Agathys: 5 cold') : ''}
      ${a.tempHP ? fInput('AC bonus while temp HP lasts', mi, a.id, 'ext.tempBuff.ac', 'optnum', ex.tempBuff && ex.tempBuff.ac, 'e.g. a magic cloak: +2') : ''}
    </div>
    ${fCheck('Raises maximum HP too, for the rest of the day (Aid)', mi, a.id, '__x:aid', !!ex.aid)}
    ${a.tempHP && ex.retaliate ? fCheck('That damage scales with the slot level (Armor of Agathys)', mi, a.id, '__x:retaliate.perLevel', !!ex.retaliate.perLevel) : ''}`;
  }
  if(a.type === 'atk' && a.useSaves){
    html += `<div class="ae-grid">
      ${fInput('Ongoing damage instead', mi, a.id, 'ext.dot.dice', 'optdice', ex.dot && ex.dot.dice, 'Tasha\'s Caustic Brew: 2d4 at the start of each of its turns (War Table). Damage above stays the export estimate.')}
      ${ex.dot ? fInput('Ongoing: extra per higher slot', mi, a.id, 'ext.dot.upcast', 'optdice', ex.dot.upcast) : ''}
    </div>`;
  }
  if(a.type === 'buff'){
    html += `<div class="ae-grid">
      ${fInput('Speed bonus (ft)', mi, a.id, 'ext.speedBonus', 'optnum', ex.speedBonus, 'Bladesong +10, Longstrider +10')}
      ${fInput('Concentration save bonus', mi, a.id, 'ext.concBonus', 'optnum', ex.concBonus, 'Bladesong: + Int modifier')}
      ${fInput('Mirror Image duplicates', mi, a.id, 'ext.mirror', 'optnum', ex.mirror, 'War Table rolls each hit against the duplicates; the export uses the damage-taken × above')}
      ${fInput('Teleport (ft)', mi, a.id, 'ext.teleport', 'optnum', ex.teleport, 'Misty Step 30: the War Table uses it to get out of melee without provoking, then still acts')}
      ${fInput('Grants a fly speed (ft)', mi, a.id, 'ext.grantFly', 'optnum', ex.grantFly, 'Heavenly Wings, Fly: 30 or 60')}
    </div>
    ${fCheck('Ends if the creature is incapacitated or drops to 0 HP', mi, a.id, '__x:endsOnIncap', !!ex.endsOnIncap)}`;
  }
  html += `<div class="ae-grid">
    ${fInput('Turns on a self effect (name)', mi, a.id, '__grantsBuff', 'str', (ex.grantsBuff && ex.grantsBuff.id) || '', 'e.g. wrath-of-the-sea: manifesting it lets other actions that need it be used')}
    ${fInput('Only while this effect is on', mi, a.id, 'ext.requiresBuff', 'optstr', ex.requiresBuff, 'The same name as above (War Table)')}
  </div>`;
  if(a.actionSlot === 2) html += `<div class="ae-grid">${fInput('Legendary action cost', mi, a.id, 'ext.legendaryCost', 'optnum', ex.legendaryCost, 'Costs 2 Actions → 2 (War Table)')}</div>`;
  if(a.actionSlot === 4 && a.type === 'debuff') html += fCheck('Only protects itself (not its allies)', mi, a.id, '__x:selfOnly', !!ex.selfOnly);
  if(a.actionSlot === 4 && a.type === 'buff') html += `<div class="ae-grid">${fInput('Steps away when an enemy ends its turn next to it (ft)', mi, a.id, 'ext.stepAway', 'optnum', ex.stepAway, 'Careful Distance: 10 — moves without provoking (War Table)')}</div>`;
  if(a.type === 'debuff') html += `<div class="ae-grid">${fInput('Target speed change (ft)', mi, a.id, 'ext.speedBonus', 'optnum', ex.speedBonus, 'e.g. -15 for halved speed, -60 to stop movement (War Table)')}</div>
    ${fCheck('Target can\'t take reactions while affected', mi, a.id, '__x:onHit.noReactions', !!(ex.onHit && ex.onHit.noReactions))}
    ${fCheck('Only costs the target its action (it can still move and react), instead of the full condition', mi, a.id, '__x:loseAction', !!ex.loseAction)}
    ${fSelect('Target repeats the save when it takes damage', mi, a.id, '__saveOnDamage', 'str', [['','No'],['true','Yes'],['adv','Yes, with advantage (Hideous Laughter)']], ex.saveOnDamage === true ? 'true' : (ex.saveOnDamage || ''))}
    <div class="ae-grid">${fInput('Extra targets must be within (ft) of the first', mi, a.id, 'ext.pairWithin', 'optnum', ex.pairWithin, 'Grasping Want: 5 (two creatures within reach of each other)')}</div>`;
  if((a.type === 'atk' || a.type === 'debuff') && (ex.area || (a.targets || 1) > 1)) html += `<div class="ae-grid">${fInput('Only worth it on at least (enemies)', mi, a.id, 'ext.minCatch', 'optnum', ex.minCatch, 'Entangle 3: a tool for a crowd of weaker foes, not an opener (War Table)')}</div>`;
  html += fCheck('Only when the fight is going badly for its side (Fog Cloud: a way out, not an opener)', mi, a.id, '__x:wtWhenLosing', ex.wtWhen === 'losing');
  html += fCheck('War Table only (left out of the export)', mi, a.id, '__x:wtOnly', !!ex.wtOnly);
  html += fCheck('Export only (the War Table simulates this natively, e.g. an Assassinate stand-in)', mi, a.id, '__x:wtSkip', !!ex.wtSkip);
  html += `<div class="ae-grid">${fInput('Range / reach (ft)', mi, a.id, 'ext.range', 'optnum', ex.range, 'For the War Table. Blank = guessed from the name')}
    ${(a.type === 'atk' && !a.useSaves) ? fInput('Long range (ft)', mi, a.id, 'ext.longRange', 'optnum', ex.longRange, 'A thrown weapon or bow: reaches this far, with Disadvantage past the range above (War Table). Blank = none') : ''}
    ${(a.type === 'atk' || a.type === 'debuff') ? fInput('Only works on', mi, a.id, '__targetTypes', 'str', (ex.targetTypes || []).join(', '), 'Creature types, e.g. humanoid (Hold Person). Blank = anyone. PCs count as humanoid.') : ''}</div>`;
  if((a.useSaves || a.type === 'debuff') && a.actionSlot !== 5 && a.actionSlot !== 6){
    const ar = ex.area || {};
    let guess = '';
    try{ const g = TacEngine.areaSpec(Object.assign({}, a, { ext: Object.assign({}, ex, { area: undefined }), _range: TacEngine.inferRange(a).range })); guess = g ? ` (looks like a ${g.size}-ft ${g.shape === 'sphere' ? 'burst' : g.shape})` : ' (single target)'; }catch(e){}
    html += `<div class="ae-grid">
      ${fSelect('Area of effect', mi, a.id, '__areaShape', 'str', [['auto','Auto'],['sphere','Burst / sphere (radius)'],['cone','Cone (length)'],['line','Line (length)'],['cube','Cube (side)'],['emanation','Emanation around the caster (radius)']], ar.shape || 'auto', true, 'Auto' + guess + ' hits up to "targets" creatures. Pick a shape to catch everyone inside it on the War Table.')}
      ${ar.shape ? fInput('Area size (ft)', mi, a.id, '__areaSize', 'optnum', ar.size, 'Fireball 20 · Burning Hands 15 · breath cones 15–90') : ''}
    </div>
    ${fCheck('Only affects enemies (Spirit Guardians, Careful Spell). Otherwise the area also hits allies caught in it, and the War Table AI aims to avoid them.', mi, a.id, '__x:area.selective', !!ar.selective)}`;
  }
  html += `<div class="ae-grid">${fInput('Success chance %', mi, a.id, '__successPct', 'str', ex.successChance !== undefined ? Math.round(ex.successChance*1000)/10 : '', 'Blank = always works. e.g. Hide: DC 15 Stealth at +8 = 70. A self-buff that makes you Invisible for 1 round counts as Hide: the War Table only allows it out of every enemy\'s sight.')}</div>`;
  return html + `</details>`;
}
const openMech = new Set();          // action ids whose "Special mechanics" is unfolded
document.getElementById('forgeDynamic').addEventListener('toggle', ev=>{
  const d = ev.target; if(!d.dataset || d.dataset.mech === undefined) return;
  if(d.open) openMech.add(d.dataset.mech); else openMech.delete(d.dataset.mech);
}, true);

function freqFields(mi, a){
  const k = freqKind(a.freq);
  let extra = '';
  const owner = creatureByKey(mi), pools = Object.keys((owner && owner.ext && owner.ext.resources) || {});
  const ex = a.ext || {};
  if(pools.length || ex.resource){
    const names = pools.indexOf(ex.resource) < 0 && ex.resource ? pools.concat([ex.resource]) : pools;
    extra += fSelect('Spends from', mi, a.id, '__resource', 'str', [['', 'Nothing']].concat(names.map(n=>[n, n])), ex.resource || '', true, 'A shared pool set under Resources (Focus Points, Superiority Dice…). It can only be used while the pool has enough left.');
    if(ex.resource) extra += fInput('Cost', mi, a.id, '__resourceCost', 'int', ex.resourceCost || 1);
  }
  if(k === 'recharge') extra = fInput('Cooldown (rounds)', mi, a.id, 'freq.cooldownRounds', 'int', a.freq.cooldownRounds, 'Recharge 6 → 6 · 5–6 → 3 · 4–6 → 2');
  if(k === 'sr' || k === 'lr') extra = fInput('Uses', mi, a.id, 'freq.uses', 'int', a.freq.uses);
  return fSelect('Frequency', mi, a.id, '__freqKind', 'str', FREQ_KINDS, k, true) + extra;
}

function actionRow(mi, a, posInSlot, slotCount){
  const open = openActions.has(a.id);
  const sb = isSB(mi);
  const issues = sb ? spellIssues(a) : actionIssues(a);
  return `<div class="ae-row ${open?'open':''}">
    <div class="ae-bar" data-ae-toggle="${a.id}" data-mi="${mi}">
      <div class="ae-prio">${sb ? (a.level ? 'L'+a.level : 'C') : slotCount > 1 ? posInSlot+1 : ''}</div>
      <div class="ae-main">
        <div class="ae-name">${escapeHtml(a.name || a.templateOptions?.templateName || 'Unnamed')}<span id="ae-dot-${a.id}">${issues.length ? `<span class="ae-dot" title="${escapeAttr(issues.join('\n'))}"></span>` : ''}</span></div>
        <div class="ae-sum" id="ae-sum-${a.id}">${escapeHtml(sb ? describeSpell(a) : describeAction(a))}</div>
      </div>
      <div class="ae-tools">
        ${sb ? '' : `<button title="Higher priority" data-ae-move="-1" data-aid="${a.id}" data-mi="${mi}" ${posInSlot===0?'disabled':''}>↑</button>
        <button title="Lower priority" data-ae-move="1" data-aid="${a.id}" data-mi="${mi}" ${posInSlot===slotCount-1?'disabled':''}>↓</button>`}
        <button title="Duplicate" data-ae-dup="${a.id}" data-mi="${mi}">⧉</button>
        <button title="Delete" class="del" data-ae-del="${a.id}" data-mi="${mi}">✕</button>
      </div>
    </div>
    ${open ? actionForm(mi, a) : ''}
  </div>`;
}

function slotOf(a){ return a.type === 'template' && typeof a.actionSlot !== 'number' ? 'template' : a.actionSlot; }

function actionEditor(mi, m){
  const sb = isSB(mi);
  const actions = (m.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
  const groups = [];
  const order = [...SLOT_DEFS.map(s=>s.v), 'template'];
  const seen = new Set(actions.map(slotOf));
  // include any unexpected slot numbers too
  seen.forEach(s=>{ if(!order.includes(s)) order.push(s); });
  order.forEach(s=>{
    const list = actions.filter(a=>slotOf(a) === s);
    if(!list.length) return;
    const label = s === 'template' ? 'Templates' : (SLOT_LABEL[s] || `Slot ${s}`);
    let hint = '';
    if(sb) hint = s === 4 ? 'Cast in response, when it matters' : 'Chosen each turn by what the situation needs';
    else if(typeof s === 'number' && s < 0) hint = 'Triggers by itself';
    else if(list.length > 1) hint = 'Tried top to bottom: the first it can use, whose "use when" fits, is taken';
    groups.push(`<div class="ae-slot"><div class="ae-slot-head">${escapeHtml(label)}<span>${hint}</span></div>
      ${list.map((a,i)=>actionRow(mi, a, i, list.length)).join('')}</div>`);
  });
  return `<div class="ae">
    ${groups.join('') || `<div class="empty-note" style="padding:8px 2px;">${sb ? 'No spells yet.' : 'No actions yet.'}</div>`}
    <div class="ae-add">
      <button class="mini-btn" data-ae-add="atk" data-mi="${mi}">+ Attack</button>
      <button class="mini-btn" data-ae-add="debuff" data-mi="${mi}">+ Debuff</button>
      <button class="mini-btn" data-ae-add="buff" data-mi="${mi}">+ Buff</button>
      <button class="mini-btn" data-ae-add="heal" data-mi="${mi}">+ Heal</button>
    </div>
  </div>`;
}


/* ---------------------------------------------------------
   Spellcasting editor: spell slots + a spell list (ext.spellbook)
   (how the list is compiled into plain actions on export, compileSpellbook, is in js/forge-format.js)
--------------------------------------------------------- */
function describeSpell(a){
  const head = (a.level ? `Level ${a.level}` : 'Cantrip') + (a.concentration ? ' · concentration' : '') + (a.upcast ? ` · +${a.upcast} per higher slot` : '');
  if(a.type === 'template') return head + ' · ' + (a.templateOptions?.templateName || 'template');
  const rest = describeAction(Object.assign({}, a, { freq: 'at will', condition: 'default' })).split(' · ');
  rest.pop();   // the frequency
  return [head, ...rest].join(' · ');
}
function spellbookPanel(key, c){
  const sb = c.ext && c.ext.spellbook;
  if(!sb) return `<div class="sb-box off"><button class="mini-btn" data-sb-on="${key}">+ Spellcasting</button>
    <span class="help">Give it spell slots and a spell list; on the War Table it picks the right spell for the moment instead of following a fixed order.</span></div>`;
  const slots = Array.from({ length: 9 }, (_, i) => parseInt((sb.slots || [])[i], 10) || 0);
  const comp = compileSpellbook(c).filter(a=>a.ext && a.ext.fromSpellbook);
  const total = slots.reduce((t,n)=>t+n, 0);
  return `<div class="sb-box">
    <div class="sb-slots">${slots.map((n,i)=>`<label>L${i+1}<input type="number" min="0" max="9" data-sb-slot="${i}" data-owner="${key}" value="${n || ''}" placeholder="0"></label>`).join('')}</div>
    <div class="ae-grid" style="margin-top:6px;">
      <div class="ae-f"><label>Slots come back on</label><select data-sb-reset data-owner="${key}"><option value="lr" ${sb.slotReset !== 'sr' ? 'selected' : ''}>Long rest</option><option value="sr" ${sb.slotReset === 'sr' ? 'selected' : ''}>Short rest (Pact Magic)</option></select></div>
      <div class="ae-f"><label>Recover on a short rest</label><input type="number" min="0" max="9" data-sb-rec data-owner="${key}" value="${sb.recovery && sb.recovery.levels ? sb.recovery.levels : ''}" placeholder="0"><div class="help">Slot levels, once per long rest (Arcane Recovery: half wizard level, rounded up)</div>${sb.recovery ? `<label class="ae-check"><input type="checkbox" data-sb-anybreak data-owner="${key}" ${sb.recovery.anyBreak ? 'checked' : ''}> Between any two fights, no rest needed (Magical Cunning)</label>` : ''}</div>
      <div class="ae-f"><label>Concentration save bonus</label><input type="number" step="0.5" data-sb-con data-owner="${key}" value="${typeof sb.conSave === 'number' ? sb.conSave : ''}" placeholder="= save bonus"><div class="help">Con save + anything that adds to it (Bladesong…)</div></div>
    </div>
    ${actionEditor(key + '~sb', { actions: sb.spells || [] })}
    <div class="help" style="margin-top:6px;">${total} slot${total === 1 ? '' : 's'}, ${(sb.spells || []).length} spell${(sb.spells || []).length === 1 ? '' : 's'}. The War Table uses the list and slots directly. In the exported JSON it becomes ${comp.length} fixed action${comp.length === 1 ? '' : 's'}: ${escapeHtml(comp.map(a=>(a.name || a.templateOptions?.templateName) + (a.freq && a.freq.uses ? ' ×' + a.freq.uses : a.freq === 'at will' ? ' (at will)' : '')).join(', ') || 'none')}.</div>
    <div class="row-btns"><button class="mini-btn danger" data-sb-off="${key}">Remove spellcasting</button></div>
  </div>`;
}
['forgeDynamic'].forEach(gridId=>{
  const grid = document.getElementById(gridId);
  grid.addEventListener('click', ev=>{
    const on = ev.target.closest('[data-sb-on]'), off = ev.target.closest('[data-sb-off]');
    if(!on && !off) return;
    const key = (on || off).dataset[on ? 'sbOn' : 'sbOff'];
    const c = creatureByKey(key); if(!c) return;
    if(on){ c.ext = c.ext || {}; c.ext.spellbook = { slots: [2,0,0,0,0,0,0,0,0], slotReset: 'lr', spells: [] }; }
    else {
      if(!confirm('Remove the spell slots and spell list?')) return;
      delete c.ext.spellbook; if(!Object.keys(c.ext).length) delete c.ext;
      c.actions = (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
    }
    c._warnings = validateMonster(c); rerenderFor(key);
  });
  const onSB = el=>{
    const c = creatureByKey(el.dataset.owner); if(!c || !c.ext || !c.ext.spellbook) return;
    const sb = c.ext.spellbook;
    if(el.dataset.sbSlot !== undefined){ sb.slots = Array.from({ length: 9 }, (_, i) => parseInt((sb.slots || [])[i], 10) || 0); sb.slots[+el.dataset.sbSlot] = Math.max(0, parseInt(el.value, 10) || 0); }
    else if(el.dataset.sbReset !== undefined) sb.slotReset = el.value;
    else if(el.dataset.sbAnybreak !== undefined){ if(sb.recovery){ if(el.checked) sb.recovery.anyBreak = true; else delete sb.recovery.anyBreak; } }
    else if(el.dataset.sbRec !== undefined){ const n = parseInt(el.value, 10); if(n > 0) sb.recovery = Object.assign({ maxSlot: 5 }, sb.recovery || {}, { levels: n }); else delete sb.recovery; }
    else if(el.dataset.sbCon !== undefined){ if(el.value.trim() === '' || isNaN(+el.value)) delete sb.conSave; else sb.conSave = +el.value; }
    c._warnings = validateMonster(c);
    const w = document.getElementById('warn-' + el.dataset.owner); if(w) w.innerHTML = warningsHtml(c, el.dataset.owner);
    refreshPreview();
  };
  grid.addEventListener('change', ev=>{ const el = ev.target; if(el.dataset.sbSlot !== undefined || el.dataset.sbReset !== undefined || el.dataset.sbCon !== undefined || el.dataset.sbRec !== undefined || el.dataset.sbAnybreak !== undefined) onSB(el); });
});

function newAction(type){
  const base = { id: uid(), name: 'New action', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1 };
  return convertType(base, type);
}

function convertType(a, type){
  const keep = { id:a.id, name:a.name, actionSlot:a.actionSlot, freq:a.freq, condition:a.condition, targets:a.targets ?? 1, type };
  if(a.ext){
    const ext = { ...a.ext };
    if(type !== 'atk'){ delete ext.grapple; delete ext.swallow; }
    if(Object.keys(ext).length) keep.ext = ext;
  }
  const oldBuff = a.buff || a.riderEffect?.buff;
  if(type === 'atk'){
    Object.assign(keep, {
      dpr: a.dpr ?? '1d8 + 3',
      toHit: a.toHit ?? (a.type === 'debuff' ? a.saveDC : 5),
      target: VALID_ENEMY_TARGETS.includes(a.target) ? a.target : 'enemy with most HP',
    });
    if(a.type === 'debuff'){ keep.useSaves = true; if(oldBuff) keep.riderEffect = { dc: 99, buff: oldBuff }; }
    else { if(a.useSaves) keep.useSaves = true; if(a.halfOnSave) keep.halfOnSave = true; if(a.riderEffect) keep.riderEffect = a.riderEffect; }
  } else if(type === 'heal'){
    Object.assign(keep, { amount: a.amount ?? '2d8', target: VALID_ALLY_TARGETS.includes(a.target) ? a.target : 'ally with the least HP' });
    if(a.tempHP) keep.tempHP = true;
  } else if(type === 'buff'){
    Object.assign(keep, { target: VALID_ALLY_TARGETS.includes(a.target) ? a.target : 'self', buff: oldBuff || { duration: 'entire encounter', ac: 2 } });
  } else if(type === 'debuff'){
    Object.assign(keep, {
      target: VALID_ENEMY_TARGETS.includes(a.target) ? a.target : 'enemy with most HP',
      saveDC: a.saveDC ?? (a.useSaves && typeof a.toHit === 'number' ? a.toHit : 13),
      buff: oldBuff || { duration: '1 round', condition: 'Frightened' },
    });
    if(keep.buff.duration === 'until next attack made') keep.buff.duration = '1 round';
  }
  return keep;
}

function setPath(obj, path, val){
  const parts = path.split('.');
  let o = obj;
  for(let i=0;i<parts.length-1;i++){
    if(o[parts[i]] === undefined || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
    o = o[parts[i]];
  }
  const last = parts[parts.length-1];
  if(val === undefined) delete o[last]; else o[last] = val;
}

function parseVal(raw, kind){
  const t = String(raw).trim();
  switch(kind){
    case 'str': return raw;
    case 'optstr': return t === '' ? undefined : raw;
    case 'num': return t === '' ? 0 : parseFloat(t);
    case 'int': return t === '' ? 1 : Math.max(1, parseInt(t,10) || 1);
    case 'optnum': return t === '' || isNaN(+t) ? undefined : parseFloat(t);
    case 'dice': return t === '' ? '' : (isNaN(+t) ? t : +t);
    case 'optdice': return t === '' ? undefined : (isNaN(+t) ? t : +t);
  }
  return raw;
}

const isSB = key => String(key).endsWith('~sb');
function listOf(key, m){
  if(isSB(key)){ m.ext = m.ext || {}; m.ext.spellbook = m.ext.spellbook || { slots: [0,0,0,0,0,0,0,0,0], spells: [] }; m.ext.spellbook.spells = m.ext.spellbook.spells || []; return m.ext.spellbook.spells; }
  m.actions = m.actions || [];
  return m.actions;
}
function creatureByKey(key){
  key = String(key).replace(/~sb$/, '');
  return key[0] === 'p' ? PARTY_PLAYERS[parseInt(key.slice(1),10)] : encounters[activeIdx].monsters[parseInt(key,10)];
}
function rerenderFor(key){
  if(String(key)[0] === 'p') renderPartyBar();
  renderForge();
  refreshPreview();
}
function findAction(mi, aid){
  const m = creatureByKey(mi);
  const L = listOf(mi, m);
  const idx = L.findIndex(a=>a.id === aid);
  return { m, idx, a: L[idx], L };
}

function refreshMonsterLive(mi, a){
  const m = creatureByKey(mi);
  m._warnings = validateMonster(m);
  const sum = document.getElementById('ae-sum-'+a.id);
  if(sum) sum.textContent = isSB(mi) ? describeSpell(a) : describeAction(a);
  const dot = document.getElementById('ae-dot-'+a.id);
  if(dot){ const iss = isSB(mi) ? spellIssues(a) : actionIssues(a); dot.innerHTML = iss.length ? `<span class="ae-dot" title="${escapeAttr(iss.join('\n'))}"></span>` : ''; }
  const base = String(mi).replace(/~sb$/, '');
  const w = document.getElementById('warn-'+base);
  if(w) w.innerHTML = warningsHtml(m, base);
  refreshPreview();
}

function handleFieldChange(el){
  const mi = el.dataset.mi, aid = el.dataset.aid, k = el.dataset.k, kind = el.dataset.kind;
  const { m, idx, a, L } = findAction(mi, aid);
  if(!a) return;
  let rerender = !!el.dataset.re;
  if(k === '__type'){
    const sp = isSB(mi) ? { level: a.level, concentration: a.concentration, upcast: a.upcast } : null;
    L[idx] = convertType(a, el.value);
    if(sp){ Object.entries(sp).forEach(([x,v])=>{ if(v !== undefined) L[idx][x] = v; }); delete L[idx].freq; delete L[idx].condition; }
  } else if(k === '__grantsBuff'){
    const t = el.value.trim();
    a.ext = a.ext || {};
    if(t) a.ext.grantsBuff = Object.assign({}, a.ext.grantsBuff || {}, { id: t, name: (a.ext.grantsBuff && a.ext.grantsBuff.name) || a.name }); else delete a.ext.grantsBuff;
  } else if(k.startsWith('__x:')){
    const path = k.slice(4);
    a.ext = a.ext || {};
    if(path === 'wtWhenLosing') setPath(a.ext, 'wtWhen', el.checked ? 'losing' : undefined);
    else setPath(a.ext, path, el.checked ? (path === 'leap' ? { range: 30 } : true) : undefined);
  } else if(k === '__saveOnDamage'){
    a.ext = a.ext || {};
    if(el.value === 'adv') a.ext.saveOnDamage = 'adv'; else if(el.value === 'true') a.ext.saveOnDamage = true; else delete a.ext.saveOnDamage;
  } else if(k === '__saveAb' || k === '__riderSave'){
    const f = k === '__saveAb' ? 'saveAbility' : 'riderSave';
    a.ext = a.ext || {};
    if(el.value) a.ext[f] = el.value; else delete a.ext[f];
    if(!Object.keys(a.ext).length) delete a.ext;
  } else if(k === '__spLevel'){
    a.level = Math.max(0, Math.min(9, parseInt(el.value,10) || 0));
    if(!a.level){ delete a.upcast; delete a.concentration; }
  } else if(k === '__spUpT'){
    const n = parseInt(el.value, 10);
    if(n > 0) a.upcastTargets = n; else delete a.upcastTargets;
  } else if(k === '__spConc'){
    if(el.checked) a.concentration = true; else delete a.concentration;
  } else if(k === '__spUpcast'){
    const t = el.value.trim();
    if(t) a.upcast = t; else delete a.upcast;
  } else if(k === '__targetTypes'){
    const list = el.value.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
    a.ext = a.ext || {};
    if(list.length) a.ext.targetTypes = list; else delete a.ext.targetTypes;
  } else if(k === '__resource'){
    a.ext = a.ext || {};
    if(el.value) a.ext.resource = el.value; else { delete a.ext.resource; delete a.ext.resourceCost; }
  } else if(k === '__resourceCost'){
    a.ext = a.ext || {};
    const n = parseInt(el.value, 10);
    if(n > 1) a.ext.resourceCost = n; else delete a.ext.resourceCost;
  } else if(k === '__freqKind'){
    const v = el.value;
    if(v === 'recharge') a.freq = { reset:'recharge', cooldownRounds: a.freq?.cooldownRounds || 3 };
    else if(v === 'sr' || v === 'lr') a.freq = { reset: v, uses: a.freq?.uses || 1 };
    else a.freq = v;
  } else if(k === 'actionSlot'){
    a.actionSlot = parseInt(el.value, 10);
    L.splice(idx, 1); L.push(a);   // lands at the bottom (lowest priority) of its new slot
  } else if(k === '__grappleOn'){
    a.ext = a.ext || {};
    if(el.checked) a.ext.grapple = { escapeDC: 12, maxSize: 'Medium', restrains: true }; else delete a.ext.grapple;
  } else if(k === '__swallowOn'){
    a.ext = a.ext || {};
    if(el.checked) a.ext.swallow = { maxSize: 'Medium', digest: '2d6', capacity: 1, regurgitate: { threshold: 10, dc: 13 } }; else delete a.ext.swallow;
  } else if(k === '__ambush'){
    a.ext = a.ext || {};
    if(el.checked) a.ext.onlyIfEnemiesSurprised = true; else delete a.ext.onlyIfEnemiesSurprised;
  } else if(k === '__successPct'){
    const t = el.value.trim();
    a.ext = a.ext || {};
    if(t === '' || isNaN(+t)) delete a.ext.successChance; else a.ext.successChance = Math.min(1, Math.max(0, +t/100));
  } else if(k === '__areaShape'){
    a.ext = a.ext || {};
    if(el.value === 'auto') delete a.ext.area;
    else a.ext.area = { shape: el.value, size: (a.ext.area && a.ext.area.size) || { sphere: 20, cone: 15, line: 60, cube: 15, emanation: 10 }[el.value] };
    if(!Object.keys(a.ext).length) delete a.ext;
  } else if(k === '__areaSize'){
    const t = el.value.trim();
    if(a.ext && a.ext.area && t !== '' && !isNaN(+t)) a.ext.area.size = Math.max(5, Math.round(+t / 5) * 5);
  } else if(k === 'ext.grapple.restrains'){
    a.ext.grapple.restrains = el.checked;
  } else if(k === '__riderOn'){
    if(el.checked) a.riderEffect = { dc: 99, buff: { duration: '1 round' } };
    else delete a.riderEffect;
  } else if(k === '__riderSame'){
    a.riderEffect.dc = el.checked ? 99 : 12;
  } else if(kind === 'bool'){
    if(el.checked) a[k] = true; else delete a[k];
  } else if(k === 'condition' || k === 'target' || k.endsWith('.duration')){
    setPath(a, k, el.value);
  } else {
    const val = el.tagName === 'SELECT' && kind === 'num' ? parseInt(el.value,10) : parseVal(el.value, kind);
    setPath(a, k, val);
  }
  const cur = L[idx];
  const prune = o=>{ Object.keys(o).forEach(x=>{ if(o[x] && typeof o[x] === 'object' && !Array.isArray(o[x])){ prune(o[x]); if(!Object.keys(o[x]).length) delete o[x]; } }); };
  if(cur && cur.ext) prune(cur.ext);
  if(cur && cur.ext){
    const r = cur.ext.swallow && cur.ext.swallow.regurgitate;
    if(r){ Object.keys(r).forEach(x=>{ if(r[x]===undefined) delete r[x]; }); if(!Object.keys(r).length) delete cur.ext.swallow.regurgitate; }
    if(!Object.keys(cur.ext).length) delete cur.ext;
  }
  if(rerender){ m._warnings = validateMonster(m); rerenderFor(mi); }
  else refreshMonsterLive(mi, L[idx]);
}

function handleEditorClick(ev){
  const t = ev.target.closest('[data-ae-move],[data-ae-dup],[data-ae-del],[data-ae-add],[data-seg],[data-ae-toggle],[data-json-toggle]');
  if(!t) return;
  const mi = t.dataset.mi;
  const m = creatureByKey(mi);
  if(t.dataset.jsonToggle !== undefined){
    const key = m.id; openJson.has(key) ? openJson.delete(key) : openJson.add(key);
    rerenderFor(mi); return;
  }
  if(t.dataset.aeAdd){
    const a = newAction(t.dataset.aeAdd);
    if(isSB(mi)){ a.level = 1; a.name = 'New spell'; delete a.freq; delete a.condition; }
    listOf(mi, m).push(a); openActions.add(a.id);
  } else if(t.dataset.aeMove){
    const { idx, a, L } = findAction(mi, t.dataset.aid);
    const dir = parseInt(t.dataset.aeMove);
    const same = L.map((x,i)=>[x,i]).filter(([x])=>slotOf(x) === slotOf(a)).map(([,i])=>i);
    const p = same.indexOf(idx), q = p + dir;
    if(q < 0 || q >= same.length) return;
    const j = same[q];
    [L[idx], L[j]] = [L[j], L[idx]];
  } else if(t.dataset.aeDup){
    const { idx, a, L } = findAction(mi, t.dataset.aeDup);
    const copy = JSON.parse(JSON.stringify(a)); copy.id = uid(); if(copy.name) copy.name += ' (copy)';
    L.splice(idx+1, 0, copy); openActions.add(copy.id);
  } else if(t.dataset.aeDel){
    const { idx, a, L } = findAction(mi, t.dataset.aeDel);
    if(!confirm(`Delete "${a.name || 'this action'}"?`)) return;
    L.splice(idx, 1);
  } else if(t.dataset.seg === 'useSaves'){
    const { a } = findAction(mi, t.dataset.aid);
    if(t.dataset.val === '1') a.useSaves = true; else { delete a.useSaves; delete a.halfOnSave; }
  } else if(t.dataset.aeToggle){
    if(ev.target.closest('.ae-tools')) return;
    const id = t.dataset.aeToggle; openActions.has(id) ? openActions.delete(id) : openActions.add(id);
  }
  m._warnings = validateMonster(m);
  rerenderFor(mi);
}

/* ---------- action audit: "when should this fire?" ----------
   The export format uses the first usable action whose condition matches. A lot of statblocks come in
   with everything on "default", which makes creatures re-cast running buffs, heal healthy allies,
   drink potions at full HP or drop an area spell on a lone enemy. Each tip carries a one-click fix
   that only uses conditions the save format accepts. */
function auditActions(c){
  const tips = [];
  (c.actions||[]).forEach(a=>{
    if(!a || a.type === 'template' || a.condition !== 'default' || (a.ext && a.ext.fromSpellbook)) return;
    if(typeof a.actionSlot !== 'number' || a.actionSlot === 4 || a.actionSlot < 0) return;   // reactions and triggers fire on events, not conditions
    if(a.freq === 'at will' && (a.actionSlot === 5 || a.actionSlot === 6)) return;   // free passives cost nothing to re-apply
    const nm = a.name || 'unnamed';
    const lasting = a.buff && (a.buff.duration === 'entire encounter' || a.buff.duration === 'repeat the save each round');
    if((a.type === 'buff' || a.type === 'debuff') && lasting){
      tips.push({ aid:a.id, to:'not used yet', text:`"${nm}" lasts the whole fight but is set to "default", so it gets cast again every turn it's available. Use it once per fight ("not used yet").` });
    } else if(a.type === 'heal' && a.target === 'self'){
      if(a.tempHP) tips.push({ aid:a.id, to:'has no THP', text:`"${nm}" gives temporary HP on "default", so it's used even while the old temp HP is still up. Only use it when out of temp HP ("has no THP").` });
      else tips.push({ aid:a.id, to:'is under half HP', text:`"${nm}" heals itself on "default", so it's used at full HP. Only use it when hurt ("is under half HP").` });
    } else if(a.type === 'heal' && !a.tempHP){
      tips.push({ aid:a.id, to:'ally under half HP', text:`"${nm}" heals on "default", so it's spent on allies who don't need it. Only heal when someone is hurt ("ally under half HP").` });
    } else if(a.type === 'atk' && a.useSaves && (a.targets||1) > 1 && a.freq !== 'at will'){
      tips.push({ aid:a.id, to:'enemy count multiple', text:`"${nm}" hits up to ${a.targets} creatures but is set to "default", so it can be spent on a single enemy. Save it for groups ("enemy count multiple").` });
    }
  });
  return tips;
}
function applyTip(c, aid, to){
  const a = (c.actions||[]).find(x=>x.id === aid);
  if(a && VALID_CONDITIONS.includes(to)) a.condition = to;
}
function tipsHtml(c, key){
  const tips = auditActions(c);
  if(!tips.length || key === undefined) return '';
  return `<div class="tips"><div class="tips-title">✦ ${tips.length} tactics tip${tips.length===1?'':'s'}${tips.length>1?` <button class="mini-btn" data-tipall="${key}">Apply all</button>`:''}</div><ul>${tips.map(t=>`<li>${escapeHtml(t.text)} <button class="mini-btn" data-tipfix="${key}" data-aid="${escapeAttr(t.aid)}" data-to="${escapeAttr(t.to)}">Apply</button></li>`).join('')}</ul></div>`;
}
['forgeDynamic'].forEach(gridId=>{
  document.getElementById(gridId).addEventListener('click', ev=>{
    const clr = ev.target.closest('[data-clear-notes]');
    if(clr){ ev.stopPropagation(); const c = creatureByKey(clr.dataset.clearNotes); if(c){ delete c._notes; rerenderFor(clr.dataset.clearNotes); if(typeof scheduleSave === 'function') scheduleSave(); } return; }
    const un = ev.target.closest('[data-clear-unread]');
    if(un){ ev.stopPropagation(); const c = creatureByKey(un.dataset.clearUnread); if(c){ delete c._unread; rerenderFor(un.dataset.clearUnread); if(typeof scheduleSave === 'function') scheduleSave(); } return; }
    const one = ev.target.closest('[data-tipfix]'), all = ev.target.closest('[data-tipall]');
    if(!one && !all) return;
    ev.stopPropagation();
    const key = (one || all).dataset[one ? 'tipfix' : 'tipall'];
    const c = creatureByKey(key); if(!c) return;
    if(one) applyTip(c, one.dataset.aid, one.dataset.to);
    else auditActions(c).forEach(t=>applyTip(c, t.aid, t.to));
    c._warnings = validateMonster(c);
    rerenderFor(key);
    if(typeof scheduleSave === 'function') scheduleSave();
  });
});

function notesHtml(m, key){
  if(!m._notes || !m._notes.length) return '';
  return `<details class="parse-notes"><summary>${m._notes.length} parser note${m._notes.length===1?'':'s'} — what was assumed or left out</summary><ul>${m._notes.map(n=>`<li>${escapeHtml(n)}</li>`).join('')}</ul>${key !== undefined ? `<button class="mini-btn" data-clear-notes="${escapeAttr(String(key))}">Dismiss</button>` : ''}</details>`;
}
/* the sentences of the pasted statblock the reader made nothing of (js/statblock-unread.js), found after an import: `_unread` on the creature.
   The words of a sentence that were not read are marked; a sentence with none marked was not read at all */
function unreadHtml(m, key){
  const all = Array.isArray(m._unread) ? m._unread : [];
  if(!all.length) return '';
  const mark = u=>{
    let from = 0, out = '';
    (u.parts || []).forEach(p=>{
      const at = u.text.indexOf(p, from); if(at < 0 || !p) return;
      out += escapeHtml(u.text.slice(from, at)) + `<mark>${escapeHtml(p)}</mark>`; from = at + p.length;
    });
    return out + escapeHtml(u.text.slice(from));
  };
  const by = [];
  all.forEach(u=>{ const last = by[by.length-1]; if(last && last.sec === u.sec && last.name === u.name) last.list.push(u); else by.push({ sec: u.sec, name: u.name, list: [u] }); });
  return `<details class="parse-notes unread" open><summary>${all.length} rule${all.length===1?'':'s'} the reader didn't fully use</summary>
    <p class="help">These won't happen in a fight unless you add them by hand. Marked words are the part that was missed; with nothing marked, the whole sentence was.</p>
    <ul>${by.map(g=>`<li><b>${escapeHtml(g.name || g.sec)}</b>${g.name ? ` <span class="un-sec">${escapeHtml(g.sec)}</span>` : ''}${g.list.map(u=>`<div class="un-text">${mark(u)}</div>`).join('')}</li>`).join('')}</ul>
    ${key !== undefined ? `<button class="mini-btn" data-clear-unread="${escapeAttr(String(key))}">Dismiss</button>` : ''}</details>`;
}
function warningsHtml(m, key){
  const tips = tipsHtml(m, key) + unreadHtml(m, key) + notesHtml(m, key);
  if(!m._warnings || !m._warnings.length) return tips;
  return `<div class="warnings"><div class="warnings-title">⚠ ${m._warnings.length} possible issue${m._warnings.length===1?'':'s'}</div><ul>${m._warnings.map(w=>`<li>${escapeHtml(w)}</li>`).join('')}</ul></div>` + tips;
}


/* ---------- the six saving throws (ext.saves) ----------
   The save format only knows one average "saveBonus". The six real saves live in ext.saves; whenever all six
   are filled in, saveBonus is kept equal to their average so the exported maths stays right. */
const SAVE_ABS = [['str','STR'],['dex','DEX'],['con','CON'],['int','INT'],['wis','WIS'],['cha','CHA']];
['forgeDynamic'].forEach(gridId=>{
  document.getElementById(gridId).addEventListener('input', ev=>{
    const el = ev.target; if(el.dataset.save === undefined) return;
    const c = creatureByKey(el.dataset.owner); if(!c) return;
    c.ext = c.ext || {}; c.ext.saves = Object.assign({}, c.ext.saves || {});
    const v = el.value.trim();
    if(v === '' || isNaN(+v)) delete c.ext.saves[el.dataset.save]; else c.ext.saves[el.dataset.save] = +v;
    if(!Object.keys(c.ext.saves).length) delete c.ext.saves;
    if(!Object.keys(c.ext).length) delete c.ext;
    const sv = c.ext && c.ext.saves;
    if(sv && SAVE_ABS.every(([k])=>typeof sv[k] === 'number')){
      c.saveBonus = Math.round(SAVE_ABS.reduce((t,[k])=>t + sv[k], 0) / 6 * 100) / 100;
      const key = String(el.dataset.owner);
      const box = document.querySelector(`#forgeDynamic input[data-cf="saveBonus"][data-owner="${key}"]`);
      if(box) box.value = c.saveBonus;
    }
    c._warnings = validateMonster(c);
    refreshPreview();
  });
});
const SAVE_OPTS = [['','Average (save bonus)'],['str','Strength'],['dex','Dexterity'],['con','Constitution'],['int','Intelligence'],['wis','Wisdom'],['cha','Charisma']];

function setCreatureExt(c, key, val){
  c.ext = c.ext || {};
  if(val === undefined || val === '' || val === false) delete c.ext[key]; else c.ext[key] = val;
  if(!Object.keys(c.ext).length) delete c.ext;
}

/* ---- combat style (docs/ai-v2.md "Combat style"): ext.aiProfile is nothing, a preset name, or { base, sliders, finishDowned, ...hand-written } ---- */
const STYLE_PRESETS = [
  ['balanced', 'Balanced', 'No lean either way.'],
  ['aggressive', 'Aggressive', 'Takes more risk and spends its resources sooner.'],
  ['cautious', 'Cautious', 'Keeps out of danger, retreats earlier and saves its resources.'],
  ['protector', 'Protector', 'Steps in for allies who are under attack.'],
  ['assassin', 'Assassin', 'Goes for casters, healers and the wounded.'],
  ['berserker', 'Berserker', 'Charges in, never retreats, always Reckless.'],
  ['skirmisher', 'Skirmisher', 'Stays mobile and out of reach.'],
  ['controller', 'Controller', 'Casters: leans on control spells and holds on to concentration.'],
  ['artillery', 'Artillery', 'Casters: area damage from the back.'],
  ['support', 'Support', 'Casters: healing and buffs first.'],
];
const STYLE_SLIDERS = [
  ['focus', 'Focus', 'spread out', 'focus fire'],
  ['target', 'Targets', 'front line', 'casters and healers'],
  ['spend', 'Resources', 'hoard', 'spend freely'],
  ['risk', 'Risk', 'careful', 'bold'],
];
const STYLE_DOWNED = [['never', 'Leave them be'], ['second-down', 'Finish one who falls again'], ['always', 'Finish them']];
const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sliderStep = v => Math.max(-2, Math.min(2, Math.round(+v || 0)));
/* the style as an object, whatever form it was saved in */
function styleObject(c){
  const p = c.ext && c.ext.aiProfile;
  if(typeof p === 'string') return { base: p };
  if(isPlainObject(p)) return JSON.parse(JSON.stringify(p));
  return {};
}
/* change the style (patch: { base }, { finishDowned } or { slider: [name, step] }) and store its shortest form; with no patch it only tidies */
function setStyle(c, patch){
  const s = styleObject(c), sliders = isPlainObject(s.sliders) ? s.sliders : {};
  if(patch && patch.base !== undefined) s.base = patch.base;
  if(patch && patch.finishDowned !== undefined) s.finishDowned = patch.finishDowned;
  if(patch && patch.slider) sliders[patch.slider[0]] = patch.slider[1];
  for(const k in sliders){ const n = sliderStep(sliders[k]); if(n) sliders[k] = n; else delete sliders[k]; }
  if(Object.keys(sliders).length) s.sliders = sliders; else delete s.sliders;
  if(!s.base || s.base === 'balanced') delete s.base;
  if(!s.finishDowned || s.finishDowned === 'second-down') delete s.finishDowned;
  const keys = Object.keys(s);
  setCreatureExt(c, 'aiProfile', !keys.length ? undefined : keys.length === 1 && s.base ? s.base : s);
}
/* saved work: an innate spell imported before "Phase 16" (docs/ai-v2.md) gets the concentration its spell has, as the reader writes it now */
function migrateConc(c){
  if(c && Array.isArray(c.actions)) c.actions.forEach(a=>{
    const x = a && a.ext;
    if(!x || !x.innateSpell || x.conc || x.item || (x.shape && x.shape.noConc)) return;
    const sp = window.SpellData && window.SpellData[String(a.name||'').toLowerCase().replace(/\s*\(.*$/, '').trim()];
    if(sp && sp.c) x.conc = true;
  });
  return c;
}
/* saved work: a combat style comes back in its shortest valid form (older saves hold a preset name or hand-written settings, both kept) */
function migrateStyle(c){
  if(c && c.ext && c.ext.aiProfile !== undefined) setStyle(c);
  return c;
}
const stepWords = (n, lo, hi) => !n ? 'as the preset' : (Math.abs(n) === 2 ? 'strongly ' : 'somewhat ') + (n < 0 ? lo : hi);
function stylePanel(key, c){
  const pc = key[0] === 'p', s = styleObject(c), base = s.base || 'balanced', sliders = isPlainObject(s.sliders) ? s.sliders : {};
  const presets = STYLE_PRESETS.some(p=>p[0] === base) ? STYLE_PRESETS : STYLE_PRESETS.concat([[base, base + ' (unknown: plays Balanced)', '']]);
  const own = Object.keys(s).filter(k=>k !== 'base' && k !== 'sliders' && k !== 'finishDowned');
  return `<section class="sh">
      <h3>Combat style <small>how it leans on the War Table</small></h3>
      <div class="sh-grid wide2">
        <label class="sf"><span>Preset</span><select data-ai="base" data-owner="${key}">${presets.map(([v,l,d])=>`<option value="${escapeAttr(v)}" title="${escapeAttr(d)}" ${base === v ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></label>
        ${pc ? '' : `<label class="sf" title="What it does about a party member at 0 hit points."><span>Downed party members</span><select data-ai="finishDowned" data-owner="${key}">${STYLE_DOWNED.map(([v,l])=>`<option value="${v}" ${(s.finishDowned || 'second-down') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`}
      </div>
      <div class="style-sliders">${STYLE_SLIDERS.map(([k, label, lo, hi])=>{ const n = sliderStep(sliders[k]); return `
        <label class="style-row"><span class="style-name">${label}</span><span class="style-end">${lo}</span>
          <input type="range" min="-2" max="2" step="1" value="${n}" data-ai="${k}" data-owner="${key}" aria-label="${label}: ${lo} to ${hi}" title="${stepWords(n, lo, hi)}">
          <span class="style-end">${hi}</span></label>`; }).join('')}
      </div>
      <p class="help">The sliders push the preset one way or the other; the middle leaves it as it is.${pc ? '' : ' A monster plans only for the one fight, so Resources changes little for it, and a mindless creature never weighs risk, so that slider does nothing for it.'}${own.length ? ` This creature also has hand-written settings (${escapeHtml(own.join(', '))}), which are kept.` : ''}</p>
    </section>`;
}
['forgeDynamic'].forEach(gridId=>{
  const grid = document.getElementById(gridId);
  const onExt = el=>{
    const c = creatureByKey(el.dataset.owner); if(!c) return;
    const k = el.dataset.ext;
    if(k === 'bonusDisengage'){
      const named = (c.actions||[]).some(a=>a.actionSlot===1&&/cunning action|nimble escape|disengage/i.test(a.name||''));
      c.ext = c.ext || {};
      if(el.checked === named) delete c.ext.bonusDisengage; else c.ext.bonusDisengage = el.checked;   // only store it when it overrides the name
      if(!Object.keys(c.ext).length) delete c.ext;
    }
    else if(k === 'blindsight' || k === 'elvenAccuracy' || k === 'initAdvantage' || k === 'steadyAim' || k === 'packTactics' || k === 'hover') setCreatureExt(c, k, el.checked || undefined);
    else if(k === 'assassinate'){
      setCreatureExt(c, k, el.checked || undefined);
      if(c.ext && c.ext.sneakAttack){ if(el.checked) c.ext.sneakAttack.assassinate = (c.class && c.class.level) || c.ext.sneakAttack.assassinate || 0; else delete c.ext.sneakAttack.assassinate; }
    }
    else if(k === 'sneakDice'){
      const t = el.value.trim();
      if(!t) setCreatureExt(c, 'sneakAttack', undefined);
      else setCreatureExt(c, 'sneakAttack', Object.assign({}, (c.ext && c.ext.sneakAttack) || {}, { dice: t }, c.ext && c.ext.assassinate ? { assassinate: (c.class && c.class.level) || 0 } : {}));
    }
    else if(k === 'escapeBonus' || k === 'athletics' || k === 'speed' || k === 'initBonus' || k === 'fly' || k === 'climb' || k === 'luck' || k === 'legendaryResistance' || k === 'legendaryActions') setCreatureExt(c, k, el.value.trim() === '' || ((k === 'fly' || k === 'climb' || k === 'luck' || k === 'legendaryResistance') && !(parseFloat(el.value) > 0)) ? undefined : parseFloat(el.value));
    else if(k === 'resist' || k === 'immune' || k === 'vulnerable' || k === 'condImmune'){
      const list = el.value.split(/[,;]/).map(x=>x.trim()).filter(Boolean).map(x=> k === 'condImmune' ? x.charAt(0).toUpperCase() + x.slice(1).toLowerCase() : x.toLowerCase());
      setCreatureExt(c, k, list.length ? list : undefined);
    }
    else if(k === 'aiTier') setCreatureExt(c, k, el.value === 'auto' ? undefined : el.value);
    else setCreatureExt(c, k, el.value === 'Medium' ? undefined : el.value);   // Medium is the default
    c._warnings = validateMonster(c);
    refreshPreview();
  };
  grid.addEventListener('input', ev=>{ if(ev.target.dataset.ext && ev.target.tagName==='INPUT' && ev.target.type!=='checkbox') onExt(ev.target); });
  grid.addEventListener('change', ev=>{ if(ev.target.dataset.ext && (ev.target.tagName==='SELECT' || ev.target.type==='checkbox')) onExt(ev.target); });
  const onStyle = el=>{
    const c = creatureByKey(el.dataset.owner); if(!c) return;
    const k = el.dataset.ai;
    if(k === 'base' || k === 'finishDowned') setStyle(c, { [k]: el.value });
    else { setStyle(c, { slider: [k, el.value] }); const row = STYLE_SLIDERS.find(x=>x[0] === k); if(row) el.title = stepWords(sliderStep(el.value), row[2], row[3]); }
    refreshPreview();
  };
  grid.addEventListener('input', ev=>{ if(ev.target.dataset.ai && ev.target.tagName==='INPUT') onStyle(ev.target); });
  grid.addEventListener('change', ev=>{ if(ev.target.dataset.ai && ev.target.tagName==='SELECT') onStyle(ev.target); });
});
['forgeDynamic'].forEach(function wireEditor(gridId){
  const grid = document.getElementById(gridId);
  grid.addEventListener('click', handleEditorClick);
  grid.addEventListener('input', ev=>{
    const el = ev.target;
    if(el.tagName === 'INPUT' && el.dataset.aid && el.type !== 'checkbox') handleFieldChange(el);
  });
  grid.addEventListener('change', ev=>{
    const el = ev.target;
    if(!el.dataset.aid) return;
    if(el.tagName === 'SELECT' || el.type === 'checkbox') handleFieldChange(el);
  });
});
