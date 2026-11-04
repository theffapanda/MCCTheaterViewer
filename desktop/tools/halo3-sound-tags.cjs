'use strict';
// H3EK tag XML readers for the audio library. Sound definitions here must
// reproduce the packaged audio-scene fields exactly; test-equipment-audio.cjs
// checks this derivation against every packaged sound that has an H3EK tag.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');

// cachedOnly reads previously exported XML without starting tool.exe.
function createTagReader(h3ek,cacheDir,{cachedOnly=false}={}){
 fs.mkdirSync(cacheDir,{recursive:true});
 const parsed=new Map();
 function xml(tagPath,group){
  const key=tagPath+'.'+group;if(parsed.has(key))return parsed.get(key);
  const source=path.join(h3ek,'tags',tagPath+'.'+group);
  if(!fs.existsSync(source)){parsed.set(key,null);return null;}
  const out=path.join(cacheDir,key.replace(/[\\/.: ]/g,'_')+'.xml');
  if(!fs.existsSync(out)&&cachedOnly)return undefined;
  if(!fs.existsSync(out)){
   const r=spawnSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',source,out],{cwd:h3ek,encoding:'utf8'});
   if(r.status!==0||!fs.existsSync(out))throw Error('tool.exe export failed for '+source+'\n'+r.stdout+r.stderr);
  }
  const root=parse(fs.readFileSync(out,'latin1'));parsed.set(key,root);return root;
 }
 return {xml};
}

// Minimal tree: {fields:{name:value}, blocks:{name:[element]}} for the tool's
// xml_format_version 1 export. Repeated field names keep their first value.
function parse(text){
 const root={fields:{},blocks:{},list:[]},stack=[root];let block=null;const blocks=[];
 for(const raw of text.split(/\r?\n/)){
  const line=raw.trim();let m;
  if((m=/^<field name="([^"]*)" value="([^"]*)"/.exec(line))){const top=stack.at(-1);if(!(m[1] in top.fields))top.fields[m[1]]=decode(m[2]);top.list.push([m[1],decode(m[2])]);}
  else if((m=/^<block name="([^"]*)"/.exec(line))){const top=stack.at(-1);blocks.push(top.blocks[m[1]] ||= []);}
  else if(line==='</block>')blocks.pop();
  else if((m=/^<element index="(\d+)"/.exec(line))){const e={fields:{},blocks:{},list:[]};blocks.at(-1).push(e);stack.push(e);}
  else if(line==='</element>')stack.pop();
 }
 return root;
}
const decode=s=>s.replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
const reference=v=>{if(v==null)return null;const i=v.lastIndexOf(',');const p=v.slice(0,i),g=v.slice(i+1);return p&&!/ÿ/.test(g)&&g!=='-1'?{path:p,group:g}:null;};
const real=v=>Number(v);
const pair=v=>String(v).split(',').map(Number);

// Native class enum names (sound_classes.sound_classes element names) in the
// packaged scene's PascalCase spelling, e.g. weapon_fire_lod -> WeaponFireLod.
const className=name=>name.split('_').map(s=>s[0].toUpperCase()+s.slice(1)).join('');

function soundClasses(reader){
 const tag=reader.xml('sound\\sound_classes','sound_classes');assert(tag,'sound_classes tag missing');
 return (tag.blocks['sound classes']||[]).map(e=>({maxPerTag:real(e.fields['max sounds per tag [1,16]']),priority:real(e.fields.priority),distance:pair(e.fields['distance bounds']),gain:pair(e.fields['gain bounds'])}));
}

// FMOD bank records in subsound order: {u32 hash, u32 pcm16Bytes, u32, u32 channels, u32 loopStart, u32 loopEnd, path@24}.
function bankRecords(infoPath){
 const info=fs.readFileSync(infoPath),records=[],byPath=new Map();
 for(let o=0,i=0;o+280<=info.length;o+=280,i++){
  const r={subsound:i,hash:info.readUInt32LE(o),pcm16Bytes:info.readUInt32LE(o+4),channels:info.readUInt32LE(o+12),loopStart:info.readUInt32LE(o+16),loopEnd:info.readUInt32LE(o+20),path:info.toString('latin1',o+24,o+280).split('\0')[0]};
  records.push(r);const k=r.path.toLowerCase();byPath.has(k)?byPath.get(k).push(r):byPath.set(k,[r]);
 }
 return {records,byPath};
}

const CLASS_NAMES=['projectile_impact','projectile_detonation','projectile_flyby','projectile_detonation_lod','weapon_fire','weapon_ready','weapon_reload','weapon_empty','weapon_charge','weapon_overheat','weapon_idle','weapon_melee','weapon_animation','object_impacts','particle_impacts','weapon_fire_lod','unused1_impacts!','unused2_impacts!','unit_footsteps','unit_dialog','unit_animation','unit_unused!','vehicle_collision','vehicle_engine','vehicle_animation','vehicle_engine_lod','device_door','device_unused0!','device_machinery','device_stationary','device_unused1!','device_unused2!','music','ambient_nature','ambient_machinery','ambient_stationary','huge_ass','object_looping','cinematic_music','unknown_unused0!','unknown_unused1!','ambient_flock','no_pad','no_pad_stationary','mission_unused0!','cortana_mission','cortana_gravemind_channel','mission_dialog','cinematic_dialog','scripted_cinematic_foley','game_event','ui','test','multilingual_test'];

// Packaged scene definition for one snd! tag. Returns {definition} or
// {unresolved}; samples are bank records matched by authored source path.
function soundDefinition(reader,classes,bank,bankHash,tagPath){
 const t=reader.xml(tagPath,'sound');if(!t)return {unresolved:'missing H3EK sound tag'};
 const f=t.fields,ci=CLASS_NAMES.indexOf(f.class),c=classes[ci];if(!c)return {unresolved:'unknown sound class '+f.class};
 const variants=[],missing=[];
 for(const [pitchRange,range] of (t.blocks['pitch ranges']||[]).entries())for(const p of range.blocks.permutations||[]){
  const records=bank.byPath.get(('data\\'+tagPath+'\\'+p.fields.name+'.aif').toLowerCase())||[];
  if(records.length!==1){missing.push(p.fields.name);continue;}
  // Library sample ids print the bank hash without zero padding.
  variants.push({sample:`${bankHash.slice(0,12)}-${records[0].hash.toString(16)}`,gainDb:real(p.fields.gain),pitchRange,record:records[0]});
 }
 if(missing.length)return {unresolved:'unmatched bank samples '+missing.join(',')};
 const [min,max]=[real(f['minimum distance']),real(f['maximum distance'])],pitch=pair(f['random pitch bounds']),modifier=pair(f['gain modifier']);
 return {definition:{name:tagPath,variants,className:className(f.class),gainDb:real(f['gain base'])+real(f['gain variance'])+c.gain[0],functionGainBoundsDb:[c.gain[0]+modifier[0],c.gain[1]+modifier[1]],functionGainBaseDb:c.gain[0],range:max>0?[min,max]:c.distance.slice(),maxVoices:c.maxPerTag,priority:c.priority},pitchBounds:pitch};
}

module.exports={createTagReader,parse,reference,real,pair,className,soundClasses,bankRecords,soundDefinition,CLASS_NAMES};
