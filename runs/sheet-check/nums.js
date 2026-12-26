// node nums.js <players.json> : compare scores/AC/HP/level the reader made with numbers found in the source text by plain label search
const fs=require('fs'),path=require('path');const P=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const R=path.join(__dirname,'../..');
const AB=[['str','STR|Strength'],['dex','DEX|Dexterity'],['con','CON|Constitution'],['int','INT|Intelligence'],['wis','WIS|Wisdom'],['cha','CHA|Charisma']];
let bad=0;
for(const k in P){const p=P[k],x=p.ext||{};let t=fs.readFileSync(path.join(R,k),'utf8');if(/\.json$/.test(k))continue;
 t=t.replace(/<[^>]+>/g,' ').replace(/\*\*|__|\\/g,'');const msg=[];
 // table form: a row naming the six, the next row the numbers
 const found={};const lines=t.split(/\r?\n/);
 for(let i=0;i<lines.length-1;i++){const h=lines[i].split('|').map(s=>s.trim().toUpperCase().slice(0,3));const idx=AB.map(([a])=>h.indexOf(a.toUpperCase()));if(idx.every(j=>j>=0)){for(let n=i+1;n<Math.min(i+3,lines.length);n++){const v=lines[n].split('|').map(s=>s.trim());const nums=idx.map(j=>(v[j]||'').match(/^(\d{1,2})\b/));if(nums.every(Boolean)){AB.forEach(([a],q)=>found[a]=+nums[q][1]);break;}}if(found.str)break;}}
 if(!found.str)for(const [a,re] of AB){const m=t.match(new RegExp('(?:^|[^A-Za-z])(?:'+re+')\\b[^\\n\\d+-]{0,12}(\\d{1,2})(?!\\d)(?:\\s*\\(?\\s*[+-−–]\\d)?','i'));if(m)found[a]=+m[1];}
 const sc=x.scores||{};const diff=AB.filter(([a])=>found[a]!=null&&found[a]!==sc[a]).map(([a])=>a+' src'+found[a]+'/got'+sc[a]);if(diff.length)msg.push('scores '+diff.join(' '));
 if(AB.some(([a])=>found[a]==null))msg.push('src scores not all found: '+AB.filter(([a])=>found[a]==null).map(([a])=>a));
 const ac=t.match(/(?:Armou?r Class|\bAC)\b[^\d\n]{0,6}(\d{1,2})\b/i);if(ac&&+ac[1]!==p.AC)msg.push('AC src'+ac[1]+'/got'+p.AC);
 const hp=t.match(/(?:Hit Points|\bHP|Hit Point Maximum|Max HP)\b[^\d\n]{0,10}(\d{1,3})\b/i);if(hp&&+hp[1]!==p.hp)msg.push('HP src'+hp[1]+'/got'+p.hp);
 if(msg.length){bad++;console.log(k+'\n   '+msg.join('\n   '));}}
console.log('flagged',bad);
