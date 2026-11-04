'use strict';

// Extend the multiplayer collapse index to the eleven playable campaign maps.
// Inputs come from installed-map model/effect audits made with Reclaimer. Only
// graph-identical Spartan/Elite effects and model-local tag bindings are routed.
const fs=require('node:fs');
const path=require('node:path');

const evidenceRoot=path.resolve(process.argv[2]||'');
if(process.argv.length!==3||!fs.existsSync(evidenceRoot))
 throw Error('Usage: node build-shield-collapse-campaign.cjs SHIELD_MAPWIDE_EVIDENCE_DIRECTORY');
const assets=path.resolve(__dirname,'../web/slice/assets');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const shell=read(path.join(assets,'shield-index.json'));
const index=read(path.join(assets,'shield-collapse-index.json'));
const source=read(path.join(assets,'shield-collapse-92d261eba365.json'));
const spartanBaseline=read(path.join(evidenceRoot,'icebox-spartan-effect.json'));
const eliteBaseline=read(path.join(evidenceRoot,'elite-effects','s3d_turf.json'));
const normalize=value=>{
 if(Array.isArray(value))return value.map(normalize);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value)
  .filter(([key])=>!['map','modelTag','effectTag','particleTag','tagIndex'].includes(key))
  .sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,normalize(item)]));
 return value;
};
const baselines={spartan:JSON.stringify(normalize(spartanBaseline)),elite:JSON.stringify(normalize(eliteBaseline))};
const arc=(audit,color)=>audit.events[0].systems.find(system=>system?.particle===`fx\\particles\\energy\\electric_arcs_${color}`);
const spartanArc=arc(spartanBaseline,'gold'),eliteArc=arc(eliteBaseline,'blue');
if(!spartanArc||!eliteArc)throw Error('Missing exemplar electric arcs');
const mpEliteTag='objects\\characters\\elite\\mp_elite\\mp_elite';
let count=0;
for(const [hash,entry]of Object.entries(shell.maps)){
 if(!/^\d/.test(entry.name))continue;
 const stem=entry.file.replace(/^shield-assets-/,'').replace(/\.json$/,'');
 const profile=read(path.join(assets,entry.file));
 const spartan=read(path.join(evidenceRoot,'campaign-effects',stem+'-spartan.json'));
 const elite=read(path.join(evidenceRoot,'campaign-effects',stem+'-elite.json'));
 if(JSON.stringify(normalize(spartan))!==baselines.spartan||JSON.stringify(normalize(elite))!==baselines.elite)
  throw Error(`${stem} has a different authored shield collapse effect`);
 const bindings=new Map(fs.readFileSync(path.join(evidenceRoot,'campaign-bindings',stem+'.txt'),'utf8')
  .trim().split(/\r?\n/).map(line=>{const [tagIndex,tag,effectIndex,effect]=line.split('\t');return[tag,{tagIndex:Number(tagIndex),effectIndex:Number(effectIndex),effect}];}));
 const chief=profile.models.find(model=>model.tag.endsWith('masterchief\\masterchief'));
 if(!chief||chief.tagIndex!==spartan.modelTag||bindings.get(chief.tag)?.effectIndex!==spartan.effectTag)
  throw Error(`${stem} Master Chief model binding differs`);
 const out=structuredClone(source);
 out.sourceMapHash=hash;
 out.model={tagIndex:chief.tagIndex,tag:chief.tag};
 out.definition.tagIndex=spartan.effectTag;
 out.definition.tag=spartan.effect;
 out.definition.layers[0].sourceEffectTag=spartan.effectTag;
 out.definition.layers[0].source=`map-particle-tag-${arc(spartan,'gold').particleTag}`;
 out.definitions={};
 const unsupported=[];
 for(const model of profile.models){
  if(model.tag===chief.tag)continue;
  const binding=bindings.get(model.tag);
  if(!binding||binding.effectIndex<0){unsupported.push(model.tag);continue;}
  if(binding.tagIndex!==model.tagIndex||binding.effectIndex!==elite.effectTag||binding.effect!==elite.effect)
   throw Error(`${stem} ${model.tag} uses a different shield collapse effect`);
  const definition=structuredClone(source.definitions[mpEliteTag]);
  definition.tagIndex=elite.effectTag;
  definition.tag=elite.effect;
  for(const layer of definition.layers){
   layer.sourceEffectTag=elite.effectTag;
   layer.source=`map-particle-tag-${arc(elite,'blue').particleTag}`;
  }
  out.definitions[model.tag]=definition;
 }
 if(!Object.keys(out.definitions).length)throw Error(`${stem} has no Elite or Dervish model binding`);
 out.evidence={spartan:{modelTagIndex:chief.tagIndex,shieldDepletedEffectTagIndex:spartan.effectTag,
  particleTagIndex:arc(spartan,'gold').particleTag,paletteBitmapTagIndex:arc(spartan,'gold').shaders[0].textures[1].tagIndex,
  crossMapEffectGraph:'identical-after-local-tag-ids'},
  elite:{shieldDepletedEffectTagIndex:elite.effectTag,particleTagIndex:arc(elite,'blue').particleTag,
   paletteBitmapTagIndex:arc(elite,'blue').shaders[0].textures[1].tagIndex,
   animationRate:3,crossMapEffectGraph:'identical-after-local-tag-ids'},
  unboundModelTags:unsupported};
 const filename=`shield-collapse-${hash.slice(0,12)}.json`;
 fs.writeFileSync(path.join(assets,filename),JSON.stringify(out)+'\n');
 index.maps[hash]={file:filename};count++;
}
if(count!==11)throw Error(`Expected 11 campaign scenes, got ${count}`);
index.unavailable=Object.fromEntries(Object.entries(shell.unavailable||{}).map(([hash,item])=>[hash,{name:item.name,reason:'resource-cache-without-a-playable-shield-model'}]));
fs.writeFileSync(path.join(assets,'shield-collapse-index.json'),JSON.stringify(index,null,2)+'\n');
console.log(`Wrote ${count} campaign collapse profiles; total ${Object.keys(index.maps).length} playable maps.`);
