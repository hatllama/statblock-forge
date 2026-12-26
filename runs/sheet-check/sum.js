// node sum.js <out.txt> <dir|file>...: one readable block per sheet (what the reader made); OUTJSON=<f> also writes the players
const fs=require('fs'),path=require('path'),vm=require('vm');const R=path.resolve(process.env.CODE||path.join(__dirname,'../..'));
const {PARSER_FILES}=require(path.join(R,'tools/parser-files.js'));['js/spell-data.js',...PARSER_FILES,'js/sheet-reader.js'].forEach(f=>vm.runInThisContext(fs.readFileSync(path.join(R,f),'utf8'),{filename:f}));
const files=[];for(const a of process.argv.slice(3)){const st=fs.statSync(a);if(st.isDirectory())fs.readdirSync(a).filter(f=>/\.(txt|md|json)$/.test(f)&&!/README/.test(f)).forEach(f=>files.push(path.join(a,f)));else files.push(a);}
const out=[],js={};
const sc=s=>s?['str','dex','con','int','wis','cha'].map(k=>k+s[k]).join(' '):'-';
for(const f of files){const key=path.relative(path.join(__dirname,'../..'),f).replace(/\\/g,'/');let L=['=== '+key];
 try{const r=SheetReader.read(fs.readFileSync(f,'utf8'),{id:'x'}),p=r.player,x=p.ext||{};js[key]=p;
  const cl=x.classes?x.classes.map(c=>c.type+c.level+(c.sub?'('+c.sub+')':'')).join('/'):(p.class?p.class.type+p.class.level+(p.class.sub?'('+p.class.sub+')':''):'?');
  L.push(`${r.source} | ${p.name} | ${cl} [${x.build||""}] | AC${p.AC} HP${p.hp} spd${x.speed}${x.fly?' fly'+x.fly:''}${x.swim?' swim'+x.swim:''} init${x.initBonus} size${x.size||'-'}`);
  L.push('scores '+sc(x.scores)+(x.scoresEst?' (est)':'')+' | saves '+sc(x.saves));
  if(x.resist||x.immune||x.condImmune)L.push('resist '+(x.resist||[]).join(',')+' immune '+(x.immune||[]).join(',')+' cimm '+(x.condImmune||[]).join(','));
  if(x.senses)L.push('senses '+JSON.stringify(x.senses));
  for(const a of p.actions||[]){const e=a.ext||{};L.push(`  A[${a.actionSlot}] ${a.name} ${a.type}${a.type==='atk'?(a.useSaves?' DC'+a.toHit+(e.saveAbility||''):' +'+a.toHit)+' '+a.dpr+' '+(e.damageType||'')+(a.targets>1?' x'+a.targets:'')+(e.range?' r'+e.range:''):a.type==='heal'?' '+(a.dpr||a.heal||''):''}${a.freq?' ['+JSON.stringify(a.freq)+']':''}${e.resource?' res:'+e.resource:''}`);}
  const sb=x.spellbook;if(sb){L.push(`  slots ${JSON.stringify(sb.slots)} ${sb.slotReset||''}`);const by={};for(const s of sb.spells)(by[s.level]=by[s.level]||[]).push(s.name+(s.type==='atk'?(s.useSaves?'(DC'+s.toHit+')':'(+'+s.toHit+')'):''));for(const l in by)L.push(`  L${l}: ${by[l].join(', ')}`);}
  if(x.resources)L.push('  res '+JSON.stringify(x.resources));
  if(x.features)L.push('  feats '+x.features.map(q=>q.name+':'+(q.how==='modelled'?'M':q.how==='counted'?'C':q.how==='no fight rule'?'-':q.how)).join('; '));
  for(const n of p._notes||[])L.push('  note '+n.slice(0,400));
 }catch(e){L.push('ERR '+e.message.slice(0,300));}
 out.push(L.join('\n'));}
fs.writeFileSync(process.argv[2],out.join('\n\n')+'\n');if(process.env.OUTJSON)fs.writeFileSync(process.env.OUTJSON,JSON.stringify(js));console.log(files.length+' sheets');
