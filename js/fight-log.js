/* =====================================================================
   FIGHT LOG MODEL — turns a recorded fight (the engine's events and the frames built from them) into what the War Table's log shows:
   rounds, each creature's turn, and one compact entry per event with its roll, damage and hit points. It only reads events: it
   changes nothing in the engine, so play is the same with or without it. DOM-free (tested under Node); war-table.js draws it.
   ===================================================================== */
(function(root){
'use strict';

/* the filter groups, in the order of their buttons; downs and deaths are always shown */
const CATS = [['attack', 'Attacks'], ['spell', 'Spells & reactions'], ['heal', 'Healing'], ['effect', 'Effects'], ['move', 'Movement'], ['thought', 'Reasoning']];
const DEFAULT_HIDDEN = { move: true };
const KIND_CAT = { attack: 'attack', oa: 'attack', digest: 'attack', save: 'spell', aoe: 'spell', zone: 'spell', zoneEnd: 'spell', react: 'spell', legendary: 'spell', lair: 'spell', summon: 'spell',
  heal: 'heal', move: 'move', dash: 'move', disengage: 'move', intent: 'thought', down: 'death', death: 'death', deathsave: 'death', flee: 'death', swallow: 'death', end: 'death' };
const KIND_ICON = { attack: '⚔', oa: '⚔', digest: '⚔', save: '✦', aoe: '✸', zone: '◌', zoneEnd: '◌', react: '↩', legendary: '★', lair: '★', summon: '✚', heal: '♥', move: '→', dash: '»', disengage: '→',
  intent: '…', down: '▼', death: '☠', deathsave: '⚀', flee: '⚐', swallow: '◉', expel: '◉', buff: '▲', effect: '●', escape: '●', skip: '–', fail: '–', recharge: '↻', wait: '–', end: '⚑', order: '☞' };

const ATTACK = /^(.*?) → (.*?): (.*?), (?:melee spell attack )?(-?\d+) vs AC (\d+) — (CRIT|hit|misses|miss|image)(?:, (\d+) damage)?$/;
const SAVE = /^(.*?) → (.*?): (.*), (?:DC (\d+)(?: ([A-Z]{3}))?(?: save (-?\d+|auto-fail))?|no save) — (failed|saved|resisted|affected(?: \((.*)\))?)(?:, (\d+) damage)?$/;
const AUTO = /^(.*?) → (.*?): (.*?), (\d+) damage$/;              // no roll: a Magic Missile dart, an automatic hit
const HEAL = /^(.*?) → (.*?): (.*?), (\+\d+(?: temp)? HP|max HP \+\d+)$/;
const COUNTER = /^(.*?) casts (.*?)(?: at level \d+)?: (.*?)'s (.*) fizzles(?: \((.*)\))?$/;

const round1 = n => Math.max(0, Math.round(n));

/* "Shortbow (adv, Vex) + Sneak Attack" → the action without its roll notes, and the notes as tags */
function splitAction(s){
  const tags = [];
  const what = String(s).replace(/ \(((?:adv|dis)\b[^()]*)\)/g, (m, inner)=>{ inner.split(', ').forEach(t=>tags.push(t)); return ''; });
  return { what, tags };
}

/* the board after each event: what each creature's state was last recorded as (`late`: see the engine's hoist) */
function framesOf(events){
  const frames = []; let cur = {};
  events.forEach(e=>{ cur = Object.assign({}, cur, e.state, e.late); frames.push(cur); });
  return frames;
}

/* hit points of `uid` around event i: [before, after], or null when they did not move. A line is sometimes put in front of what it
   caused (the engine's hoist) and sometimes comes after it, so look a few events ahead first, then a few back. */
function hpChange(events, frames, uid, i, sign){
  const at = j => frames[j] && frames[j][uid] ? frames[j][uid].hp : undefined;
  const moved = j => {
    const a = at(j - 1), b = at(j);
    return a !== undefined && b !== undefined && (b - a) * sign > 0 ? [round1(a), round1(b)] : null;
  };
  const stop = j => !events[j] || events[j].kind === 'turn' || events[j].kind === 'round';
  for(let j = i; j < i + 6; j++){
    if(j > i && (stop(j) || (events[j].target === uid && events[j].dmg))) break;
    const m = moved(j); if(m) return m;
  }
  for(let j = i - 1; j > i - 4 && j > 0; j--){
    if(stop(j) || (events[j].target === uid && events[j].dmg)) break;
    const m = moved(j); if(m) return m;
  }
  return null;
}

/* one event as a log entry. actor: whose turn it is (its own name is left off its lines) */
function entry(events, frames, units, i, actor){
  const e = events[i], name = uid => units[uid] ? units[uid].name : '';
  const kind = e.kind, me = name(e.uid);
  const o = { i, kind, cat: KIND_CAT[kind] || 'effect', icon: KIND_ICON[kind] || '●', uid: e.uid || null, target: e.target || null,
    who: '', to: '', what: e.text, roll: '', result: '', tone: '', tags: [], hp: '', key: '', full: e.text };
  const own = e.uid === actor;
  // drop the actor's own name from the front of a line about it
  const trim = t => own && me && t.indexOf(me + ' ') === 0 ? t.slice(me.length + 1) : own && me && t.indexOf(me + ': ') === 0 ? t.slice(me.length + 2) : t;
  o.what = trim(e.text);
  let m;
  const hpOf = (uid, sign) => {
    const c = uid && hpChange(events, frames, uid, i, sign);
    if(!c) return '';
    if(sign < 0 && e.dmg && c[0] - c[1] > e.dmg && c[1] > 0) c[0] = c[1] + e.dmg;      // an earlier blow showed up late: only this one's share
    return `${name(uid)} ${c[0]}→${c[1]}`;
  };
  if(kind === 'attack' && (m = e.text.match(ATTACK))){
    const a = splitAction(m[3]);
    Object.assign(o, { who: own ? '' : m[1], to: m[2], what: a.what, tags: a.tags, roll: `${m[4]} vs AC ${m[5]}` });
    if(m[6] === 'CRIT'){ o.result = `CRIT ${m[7] || e.dmg || 0}`; o.tone = 'crit'; }
    else if(m[6] === 'hit'){ o.result = `HIT ${m[7] || e.dmg || 0}`; o.tone = 'hit'; }
    else { o.result = m[6] === 'image' ? 'HIT AN IMAGE' : 'MISS'; o.tone = 'miss'; o.icon = '○'; }
  } else if(kind === 'attack' && (m = e.text.match(AUTO))){
    Object.assign(o, { who: own ? '' : m[1], to: m[2], what: m[3], result: `HIT ${m[4]}`, tone: 'hit' });
  } else if(kind === 'save' && (m = e.text.match(SAVE))){
    const failed = m[7] !== 'saved' && m[7] !== 'resisted';
    Object.assign(o, { who: own ? '' : m[1], to: m[2], what: m[3], roll: m[4] ? `${m[5] ? m[5] + ' ' : ''}${m[6] ? (m[6] === 'auto-fail' ? 'auto-fail' : m[6]) + ' vs ' : ''}DC ${m[4]}` : 'no save' });
    o.result = (!failed ? m[7].toUpperCase() : m[8] ? m[8].toUpperCase() : 'FAILED') + (m[9] ? ' ' + m[9] : '');
    o.tone = failed ? 'hit' : 'miss';
  } else if(kind === 'heal' && (m = e.text.match(HEAL))){
    Object.assign(o, { who: own ? '' : m[1], to: m[2] === m[1] ? '' : m[2], what: m[3], result: m[4], tone: 'heal' });
    o.hp = hpOf(e.target, 1);
  } else if(kind === 'react' && (m = e.text.match(COUNTER))){
    // a Counterspell meets a spell being cast now (docs/ai-v2.md "Using a running spell is not casting it")
    Object.assign(o, { who: m[1], what: `counters ${m[3]} casting ${m[4]}`, result: 'COUNTERED', tone: 'counter', icon: '✋', key: 'counter', roll: m[5] || '' });
    o.cat = 'spell';
  } else if(/loses concentration|concentration ends/.test(e.text)){
    Object.assign(o, { icon: '◈', tone: 'conc', key: 'conc' });
  } else if(kind === 'death'){ o.tone = 'death'; o.key = 'death'; }
  else if(kind === 'down' || kind === 'swallow'){ o.tone = 'death'; o.key = 'down'; }
  else if(kind === 'heal') o.tone = 'heal';
  else if(kind === 'intent') o.tone = 'why';
  if(e.dmg && e.target && !o.hp) o.hp = hpOf(e.target, -1);
  else if(e.dmg && !e.target && !o.hp) o.hp = hpOf(e.uid, -1);
  if(!o.result && e.dmg) o.tone = o.tone || 'hit';
  return o;
}

/* the whole fight: [{ round, title, turns: [{ i, uid, name, team, hp, rows, dealt, downs }] }]. i is the event a header jumps to. */
function build(events, frames, units){
  const rounds = [];
  let R = null, T = null, aoe = false;
  const openRound = (round, title) => { R = { round, title, turns: [] }; rounds.push(R); T = null; };
  const openTurn = (i, uid, label) => {
    const u = units[uid], st = (frames[i] || {})[uid];
    T = { i, uid: uid || null, name: u ? u.name : label || '', team: u ? u.team : '', hp: st && u ? `${round1(st.hp)}/${st.maxHp || u.maxHp} HP` : '', rows: [], dealt: 0, downs: 0 };
    R.turns.push(T);
  };
  events.forEach((e, i)=>{
    if(e.kind === 'trigger') return;                    // the effect it produces has its own line
    if(e.kind === 'round'){ openRound(e.round, `Round ${e.round}`); return; }
    if(!R || (e.round === 0 && R.round !== 0)) openRound(e.round, e.round > 0 ? `Round ${e.round}` : 'Before the fight');
    if(e.kind === 'turn'){ openTurn(i, e.uid); aoe = false; return; }
    if(!T) openTurn(i, null, R.round > 0 ? 'Start of the round' : 'Set-up');
    const row = entry(events, frames, units, i, T.uid);
    if(e.kind === 'aoe') aoe = true; else if(e.kind !== 'save') aoe = false;
    row.sub = aoe && e.kind === 'save';
    row.team = units[e.uid] ? units[e.uid].team : T.team;
    T.rows.push(row);
    if(e.dmg && T.uid && e.uid === T.uid) T.dealt += e.dmg;
    if(e.kind === 'down' || e.kind === 'death') T.downs++;
  });
  return rounds;
}

/* does a row pass the filter { side: 'all'|'party'|'foes', actor: uid or '', hidden: { cat: true } } */
function visible(row, f){
  if(f.hidden && f.hidden[row.cat]) return false;
  if(f.side && f.side !== 'all' && row.team !== f.side) return false;
  if(f.actor && row.uid !== f.actor && row.target !== f.actor) return false;
  return true;
}

/* short labels for the badges over tokens and in the initiative list */
const COND_SHORT = { Blinded: 'Blind', Charmed: 'Charm', Deafened: 'Deaf', Frightened: 'Fear', Grappled: 'Grap', Incapacitated: 'Incap', Invisible: 'Invis', Paralyzed: 'Para', Petrified: 'Stone',
  Poisoned: 'Pois', Prone: 'Prone', Restrained: 'Restr', Stunned: 'Stun', Unconscious: 'KO', 'Attacks with Disadvantage': 'Atk−', 'Attacks with Advantage': 'Atk+',
  'Is attacked with Advantage': 'Open', 'Is attacked with Disadvantage': 'Guard' };
const condShort = c => COND_SHORT[c] || String(c).slice(0, 6);

root.FightLog = { CATS, DEFAULT_HIDDEN, framesOf, build, entry, visible, condShort };
})(typeof globalThis !== 'undefined' ? globalThis : this);
