'use strict';
// Builds desktop/web/slice/assets/vehicle-cameras.json from vehicle-camera-exporter output
// (one vehicle-cameras-<map>.json per installed map). Usage:
//   dotnet build desktop/tools/vehicle-camera-exporter -c Release -p:VendorDir=<TagTool bin> -o <bin>
//   dotnet <bin>/vehicle-camera-exporter.dll <source dir> <map>.map ...
//   node desktop/tools/build-vehicle-camera-assets.cjs <source dir>
// Each map must match a packaged interaction asset (same SHA-256, same vehicle tags and seat
// labels), so the camera rows bind to the vehicle definitions vehicle-playback.js already uses.
const fs=require('node:fs'),path=require('node:path');
const {openArchive}=require('./asset-archive.cjs');
const input=path.resolve(process.argv[2]||''),repo=path.resolve(__dirname,'../..');
const output=path.join(repo,'desktop/web/slice/assets/vehicle-cameras.json');
if(!process.argv[2]||!fs.existsSync(input))throw Error('Usage: build-vehicle-camera-assets.cjs <exporter output dir>');
const manifest=JSON.parse(fs.readFileSync(path.join(repo,'desktop/generated/assets-manifest.json'),'utf8'));
const stored=new Map(manifest.files.map(f=>[f.name,f.archivePath??f.name]));
const archive=openArchive(path.join(repo,'desktop/generated/assets.zip'));
const read=name=>{if(!stored.has(name))throw Error('Packaged asset missing: '+name);return JSON.parse(archive.read(stored.get(name)).toString('utf8'));};
const finite=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
// Physics bodies of the vehicle's default model variant: per physics region, the permutation named
// like the variant's render permutation (the vehicle-playback.js selection() rule), else the region's
// only permutation. Damage-state permutation changes are not followed.
function activeBodies(v,definition,model){
 const bodies=v.rigidBodies||[],regions=v.physicsRegions||[];
 if(!regions.length)return {indices:bodies.map((b,i)=>i),unresolved:[]};
 const variants=model?.variants||[],name=definition.defaultVariant?.key;
 const variant=variants.find(x=>x.Name.key===name)??variants.find(x=>x.Name.key==='default')??variants[0];
 const chosen=new Map();
 for(const r of variant?.Regions||[]){
  const region=model.render.regions[r.RenderModelRegionIndex],p=r.Permutations?.find(p=>p.Probability>0)??r.Permutations?.[0];
  const permutation=region?.Permutations?.[p?.RenderModelPermutationIndex];
  if(region?.Name?.key&&permutation?.Name?.key)chosen.set(region.Name.key,permutation.Name.key);
 }
 const indices=[],unresolved=[];
 for(const region of regions){
  const permutation=region.permutations.find(p=>p.name===chosen.get(region.name))??(region.permutations.length===1?region.permutations[0]:null);
  if(!permutation){unresolved.push(region.name);continue;}
  indices.push(...permutation.rigidBodies);
 }
 return {indices:[...new Set(indices)].sort((a,b)=>a-b),unresolved};
}
// Focus of a third-person driver seat (0x180345004 -> 0x18015F178): the havok component's root rigid
// body centre of mass. 0x180166557..0x1801665E7 picks the first body on node -1, else the lowest
// node index (ties keep the first). 0x180166218 builds one havok body per node from the active
// bodies (0x180166650); a single-body group is that tag body's centre of mass exactly, and a merged
// group uses the mass-weighted centre of its tag bodies (the havok mass-property combine inside
// 0x180166650 is not traced).
function rootRigidBody(v,definition,model){
 const bodies=v.rigidBodies||[];if(!bodies.length)return null;
 const {indices,unresolved}=activeBodies(v,definition,model);
 if(!indices.length)return {unresolved:'no active physics bodies',regions:unresolved};
 let root=null,lowest=0x7FFFFFFF;
 for(const i of indices){const b=bodies[i];if(b.node===-1){root=b;break;}if(b.node<lowest){root=b;lowest=b.node;}}
 const group=indices.filter(i=>bodies[i].node===root.node),f=Math.fround;
 for(const i of group)if(!finite(bodies[i].centerOfMass,3)||!(bodies[i].mass>0))throw Error(v.name+': rigid body mass properties invalid');
 const mass=group.reduce((s,i)=>f(s+bodies[i].mass),0);
 const centerOfMass=group.length===1?bodies[group[0]].centerOfMass:[0,1,2].map(k=>f(group.reduce((s,i)=>f(s+f(bodies[i].mass*bodies[i].centerOfMass[k])),0)/mass));
 return {node:root.node,bodies:group,mass,centerOfMass,source:group.length===1?'tag-rigid-body':'mass-weighted-tag-bodies',unresolvedRegions:unresolved};
}
function camera(c,tracks){
 if(!c||!finite(c.pitchRange,2)||!Number.isFinite(c.pitchAutoLevel))throw Error('Unit camera invalid');
 for(const t of c.tracks)if(t!==null&&!tracks.has(t))throw Error('Unit camera track missing: '+t);
 for(const a of c.acceleration)if(a.axes.length!==3||!Number.isFinite(a.maximumVelocity)||a.axes.some(x=>!['k','scale','power','maximum','axial','perpendicular'].every(k=>Number.isFinite(x[k]))))throw Error('Camera acceleration invalid');
 return {flags:c.flags,marker:c.marker,pitchAutoLevel:c.pitchAutoLevel,pitchRange:c.pitchRange,tracks:c.tracks,acceleration:c.acceleration};
}
try{
 const index=read('animated/interactions/index.json'),maps={};
 for(const file of fs.readdirSync(input).filter(n=>/^vehicle-cameras-.+\.json$/.test(n)).sort()){
  const source=JSON.parse(fs.readFileSync(path.join(input,file),'utf8'));
  if(source.schema!=='halo3-vehicle-cameras-source/v1'||!/^[a-f0-9]{64}$/.test(source.mapSha256))throw Error('Invalid vehicle camera source '+file);
  const entry=index.maps[source.mapSha256];if(!entry)throw Error(file+': map is not a packaged interaction map');
  const interactions=read('animated/interactions/'+entry.file);
  const sourceTracks=new Map(Object.entries(source.tracks).map(([k,v])=>[Number(k),v]));
  const used=new Set(),vehicles={};
  for(const definition of interactions.vehicles){
   const v=source.vehicles[definition.id];if(!v)throw Error(`${file}: vehicle ${definition.id} missing`);
   if(v.name!==definition.name)throw Error(`${file}: vehicle ${definition.id} is ${v.name}, interactions name ${definition.name}`);
   if(v.seats.length!==definition.seats.length||v.seats.some((s,i)=>(s.label??'invalid')!==definition.seats[i].Label.key))throw Error(`${file}: ${v.name} seats differ from the interaction asset`);
   const cameras=[v.unitCamera,...v.seats.map(s=>s.unitCamera)];
   for(const c of cameras)for(const t of c.tracks)if(t!==null)used.add(t);
   const model=interactions.models.find(m=>m.id===definition.model?.id);
   vehicles[definition.id]={name:v.name,physicsType:v.physicsType,alienScoutFlags:v.alienScoutFlags,rootRigidBody:rootRigidBody(v,definition,model),
    unitCamera:camera(v.unitCamera,sourceTracks),seats:v.seats.map(s=>({flags:s.flagsValue,label:s.label,unitCamera:camera(s.unitCamera,sourceTracks)}))};
  }
  const g=source.globalsCamera?.fields??{},field=key=>{const k=Object.keys(g).find(n=>n.startsWith(key+' '));if(!k)throw Error(`${file}: globals camera ${key} missing`);return g[k];};
  const defaultTrack=field('0x000').track??null;if(defaultTrack!==null)used.add(defaultTrack);
  const enter=field('0x098'),exit=field('0x09C');
  if(!Number.isFinite(enter)||!Number.isFinite(exit))throw Error(`${file}: globals camera transition times invalid`);
  const tracks={};
  for(const t of [...used].sort((a,b)=>a-b)){
   const track=sourceTracks.get(t);if(!track)throw Error(`${file}: camera track ${t} missing`);
   if(!track.points.every(p=>finite(p.position,3)&&finite(p.orientation,4)))throw Error(`${file}: camera track ${t} invalid`);
   tracks[t]={name:track.name,points:track.points};
  }
  maps[source.mapSha256]={map:source.map,globals:{defaultTrack,enterVehicleTransitionTime:enter,exitVehicleTransitionTime:exit},vehicles,tracks};
  console.log(`${source.map} ${source.mapSha256.slice(0,12)}: ${Object.keys(vehicles).length} vehicles, ${Object.keys(tracks).length} tracks`);
 }
 const missing=Object.entries(index.maps).filter(([hash])=>!maps[hash]).map(([,e])=>e.name);
 fs.writeFileSync(output,JSON.stringify({schema:'halo3-vehicle-cameras/v1',
  source:'desktop/tools/vehicle-camera-exporter (TagTool; halo3.dll b209d845 tag offsets pinned)',missingMaps:missing,maps})+'\n');
 console.log('Vehicle camera profiles: '+Object.keys(maps).length+' maps'+(missing.length?' (not installed: '+missing.join(', ')+')':''));
}finally{archive.close();}
