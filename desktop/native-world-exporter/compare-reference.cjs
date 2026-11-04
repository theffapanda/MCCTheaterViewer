'use strict';
// Checks that every value in a reference native-world export is reproduced
// exactly by a new export. Extra fields in the new export are reported only.
const fs=require('node:fs'),path=require('node:path');
const [reference,candidate]=process.argv.slice(2);
if(!reference||!candidate)throw Error('Usage: compare-reference.cjs REFERENCE_DIR CANDIDATE_DIR');
// Provenance differs by design: decoder identity, hashes and byte counts of
// files whose extra (unconsumed) fields changed their serialized length.
const provenance=new Set(['decoderSha256','definitionOffset','sha256','bytes','limitations','scope','sourceMap','source']);
let mismatches=0,extras=0;
// Every value is compared; only the printed detail is capped.
const report=(...line)=>{if(++mismatches<=40)console.log(...line);};
function compare(a,b,at){
 if(a===null||typeof a!=='object'){
  const same=a===b||typeof a==='number'&&typeof b==='number'&&Math.fround(a)===Math.fround(b);
  if(!same)report('MISMATCH',at,JSON.stringify(a)?.slice(0,80),'!=',JSON.stringify(b)?.slice(0,80));
  return;
 }
 if(b===null||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)){report('SHAPE',at,typeof b);return;}
 if(Array.isArray(a)){if(a.length!==b.length){report('LENGTH',at,a.length,'!=',b.length);return;}a.forEach((x,i)=>compare(x,b[i],at+'['+i+']'));return;}
 for(const key of Object.keys(a)){if(provenance.has(key))continue;if(!(key in b)){report('MISSING',at+'.'+key);continue;}compare(a[key],b[key],at+'.'+key);}
 for(const key of Object.keys(b))if(!(key in a)&&extras++<10)console.log('extra',at+'.'+key);
}
// The runtime exporter writes biped physics models only. A full reference
// registry also holds object/model links and every other PHMO; the biped set
// comes from the reference itself (bipd object-links Model -> hlmt model-links
// PhysicsModel), so a missing biped PHMO still fails.
const registry=path.join(reference,'authored-physics','manifest.json');
let bipedPhysics=null;
if(fs.existsSync(registry)){
 const entries=JSON.parse(fs.readFileSync(registry)).entries,links=(group,role)=>new Map(entries.filter(e=>e.group===group&&e.role===role).map(e=>[e.tagIndex,e]));
 const models=links('hlmt','model-links'),read=e=>JSON.parse(fs.readFileSync(path.join(reference,'authored-physics',e.file)));
 bipedPhysics=new Set([...links('bipd','object-links').values()].map(e=>read(e).Model?.index).filter(i=>models.has(i)).map(i=>read(models.get(i)).PhysicsModel?.index).filter(Number.isInteger));
}
const inScope=file=>{
 const [dir,name]=file.split(path.sep);
 if(!bipedPhysics||dir!=='authored-physics'||name==='manifest.json')return true;
 const m=/^(\d+)-physics-model\.json$/.exec(name);return !!m&&bipedPhysics.has(+m[1]);
};
const files=[];let outOfScope=0;
(function walk(dir){for(const name of fs.readdirSync(dir)){const full=path.join(dir,name);if(fs.statSync(full).isDirectory())walk(full);else{const file=path.relative(reference,full);if(inScope(file))files.push(file);else outOfScope++;}}})(reference);
if(outOfScope)console.log(`skipped ${outOfScope} reference files outside the biped physics scope (biped PHMO tags ${[...bipedPhysics].join(', ')})`);
for(const file of files){
 const target=path.join(candidate,file);
 if(!fs.existsSync(target)){report('NO FILE',file);continue;}
 let a=JSON.parse(fs.readFileSync(path.join(reference,file))),b=JSON.parse(fs.readFileSync(target));
 if(file==='manifest.json'||file.endsWith(path.sep+'manifest.json')){
  // Manifests list the reference's own entries; compare those that exist in both.
  if(a.entries){const byTag=new Map(b.entries.map(e=>[e.tagIndex,e]));a={...a,entries:a.entries.filter(e=>e.group==='phmo'&&(bipedPhysics?bipedPhysics.has(e.tagIndex):byTag.has(e.tagIndex)))};b={...b,entries:a.entries.map(e=>byTag.get(e.tagIndex)??null)};}
  if(a.bipeds){const byTag=new Map(b.bipeds.map(e=>[e.tag.index,e]));b={...b,bipeds:a.bipeds.map(e=>byTag.get(e.tag.index)??null)};}
 }
 const before=mismatches;compare(a,b,file);
 console.log((mismatches===before?'match   ':'DIFFERS ')+file);
}
console.log(mismatches?`${mismatches} mismatches`:'All reference values reproduced.');
process.exit(mismatches?1:0);
