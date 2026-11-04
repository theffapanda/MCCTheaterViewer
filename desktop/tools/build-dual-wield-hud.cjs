'use strict';
// Left-hand (dual wield) weapon CHUD from H3EK chud definitions.
// Each weapon chdt is evaluated per hand with "weapon armed state" = right hand (primary) or left
// hand (secondary); a dual-wielding unit draws the left weapon's "left hand" collections (top-left
// ammo area) and its crosshair collection at the crosshair anchor next to the right weapon's.
// Writes hud-layout.json weaponHud["<profile>/<collection>"] for every left-hand collection, in the
// schema of the existing missile-pod entry, and animated/weapons.json hud.leftHand = {group,
// weaponWidget, ammoWidget, reticleWidget} for the profiles that have one.
// Usage: node desktop/tools/build-dual-wield-hud.cjs [--h3ek dir] [--work dir]
const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=arg('--h3ek','C:/Program Files (x86)/Steam/steamapps/common/H3EK'),work=arg('--work',fs.mkdtempSync(path.join(os.tmpdir(),'dual-hud-')));
const web=path.join(__dirname,'..','web'),weaponsPath=path.join(web,'animated','weapons.json'),layoutPath=path.join(web,'slice','assets','hud-layout.json');
const weapons=JSON.parse(fs.readFileSync(weaponsPath,'utf8')),layout=JSON.parse(fs.readFileSync(layoutPath,'utf8'));
const exportTag=(tag,out)=>{if(!fs.existsSync(out))execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',tag),out],{cwd:h3ek,stdio:'ignore'});return fs.readFileSync(out,'latin1');};
// Minimal tree for tool.exe tag XML: element {name, fields, flags, blocks}.
function parse(xml){
 const root={name:'root',fields:{},flags:{},blocks:{}},stack=[root];let block=null,blockStack=[];
 const re=/<block name="([^"]*)"[^>]*>|<\/block>|<element index="\d+" name="([^"]*)">|<\/element>|<field name="([^"]*)" value="([^"]*)" type="([^"]*)"\s*(\/)?>|<\/field>|([^<]+)/g;let m,openField=null;
 while((m=re.exec(xml))){
  if(m[1]!==undefined){block=[];stack.at(-1).blocks[m[1]]=block;blockStack.push(block);}
  else if(m[0]==='</block>'){blockStack.pop();block=blockStack.at(-1)??null;}
  else if(m[2]!==undefined){const e={name:m[2],fields:{},flags:{},blocks:{}};blockStack.at(-1).push(e);stack.push(e);}
  else if(m[0]==='</element>')stack.pop();
  else if(m[3]!==undefined){stack.at(-1).fields[m[3]]=m[4];if(!m[6]){openField=m[3];stack.at(-1).flags[m[3]]=[];}}
  else if(m[0]==='</field>')openField=null;
  else if(m[7]!==undefined&&openField){const v=m[7].trim();if(v)stack.at(-1).flags[openField].push(...v.split(/\r?\n/).map(s=>s.trim()).filter(Boolean));}
 }
 return root;
}
// Cache conventions (the extractor's per-map ammoGroups): PascalCase anchor names, and a zero scale
// component stored as 1 (the tag export prints the unset default as 0).
const anchorName=s=>s.split(' ').map(w=>w[0].toUpperCase()+w.slice(1)).join('');
const scale=s=>s.split(',').map(v=>Number(v)===0?'1':v).join(',');
const placement=e=>{const p=e?.blocks['placement data']?.[0];return p?{'anchor type':anchorName(p.fields['anchor type']),'widget origin':p.fields['widget origin'],'origin offset':p.fields['origin offset'],'widget scale':scale(p.fields['widget scale'])}:null;};
const armed=e=>e?.blocks['state data']?.[0]?.flags['weapon armed state']??[];
const camel=s=>s.replace(/(^|_)([a-z])/g,(_,a,b)=>b.toUpperCase());
let updated=0;
for(const profile of weapons.profiles){
 if(!profile.tagPath)continue;
 const weaponXml=exportTag(profile.tagPath+'.weapon',path.join(work,profile.id+'.weapon.xml'));
 const chdt=/name="chud interface" value="([^,"]+),chdt"/.exec(weaponXml)?.[1];if(!chdt)continue;
 const tree=parse(exportTag(chdt+'.chud_definition',path.join(work,profile.id+'.chdt.xml')));
 const collections=tree.blocks['widget collections']||[];
 const left=collections.find(c=>{const a=armed(c);return a.includes('left hand')&&!a.includes('right hand');});
 const crosshair=collections.find(c=>(c.blocks['bitmap widgets']||[]).some(b=>placement(b)?.['anchor type']==='Crosshair')&&armed(c).includes('left hand')&&(c.blocks['state data']?.[0]?.flags['window state']||[]).some(w=>/fullscreen/.test(w)));
 if(!left)continue;
 const group=profile.id+'/'+left.name,bitmaps={},texts={};
 for(const b of left.blocks['bitmap widgets']||[]){const p=placement(b);if(p)bitmaps[b.name]={...p,bitmap:b.fields.bitmap,'sequence index':b.fields['sequence index']};}
 for(const t of left.blocks['text widgets']||[]){const p=placement(t);if(p)texts[t.name]=p;}
 layout.weaponHud[group]={tag:{name:chdt},hand:'left',placement:placement(left),bitmaps,texts,source:'H3EK '+chdt+'.chud_definition (weapon armed state = left hand)'};
 const pick=re=>Object.keys(bitmaps).find(n=>re.test(n));
 const reticle=crosshair?(crosshair.blocks['bitmap widgets']||[]).find(b=>placement(b)?.['anchor type']==='Crosshair'):null;
 profile.hud={...profile.hud,leftHand:{group,weaponWidget:pick(/scematic/)?group+'/'+pick(/scematic/):null,ammoWidget:pick(/meter/)?group+'/'+pick(/meter/):null,reticleWidget:reticle?profile.id+'/'+crosshair.name+'/'+reticle.name:profile.hud?.reticleWidget??null}};
 updated++;
}
// hud-layout.json keeps its hand formatting: rewrite only the left-hand weaponHud entries in place.
{
 let text=fs.readFileSync(layoutPath,'utf8');const eol=text.includes('\r\n')?'\r\n':'\n',original=JSON.parse(text);
 for(const key of Object.keys(original.weaponHud).filter(k=>original.weaponHud[k]?.hand==='left')){
  const section=text.search(/"weaponHud": \{/),start=text.indexOf(JSON.stringify(key)+': {',section);if(section<0||start<0)throw Error('cannot locate '+key);
  let depth=0,i=text.indexOf('{',start);for(;i<text.length;i++){if(text[i]==='{')depth++;else if(text[i]==='}'&&--depth===0)break;}
  let end=i+1;if(text[end]===',')end++;while(text[end]==='\r'||text[end]==='\n')end++;
  const lineStart=text.lastIndexOf('\n',start)+1;text=text.slice(0,lineStart)+text.slice(end);
 }
 const m=/(\n)( *)"weaponHud": \{\r?\n/.exec(text);if(!m)throw Error('weaponHud not found');
 const indent=m[2]+'  ',added=Object.keys(layout.weaponHud).filter(k=>layout.weaponHud[k]?.hand==='left');
 const entries=added.map(k=>indent+JSON.stringify(k)+': '+JSON.stringify(layout.weaponHud[k],null,2).replace(/\n/g,eol+indent)+',').join(eol)+eol;
 text=text.slice(0,m.index+m[0].length)+entries+text.slice(m.index+m[0].length);
 const check=JSON.parse(text);for(const k of added)if(JSON.stringify(check.weaponHud[k])!==JSON.stringify(layout.weaponHud[k]))throw Error('mismatch '+k);
 fs.writeFileSync(layoutPath,text);
}
fs.writeFileSync(weaponsPath,JSON.stringify(weapons,null,2)+'\n');
console.log(JSON.stringify({updated,work}));
