import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const assets=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../web/slice/assets');
const source=path.resolve(assets,'../../../tools/shield-collapse-source');
const index=JSON.parse(fs.readFileSync(path.join(assets,'shield-collapse-index.json')));
const shell=JSON.parse(fs.readFileSync(path.join(assets,'shield-index.json')));
function readAudits(folder){
 const result=new Map();
 for(const file of fs.readdirSync(path.join(source,folder)).filter(name=>name.endsWith('.json'))){
  const data=JSON.parse(fs.readFileSync(path.join(source,folder,file),'utf8').replace(/^\uFEFF/,''));
  result.set(data.map,data);
 }
 return result;
}
const spartans=new Map([...readAudits('mp-spartan-full'),...readAudits('campaign-spartan-full')]);
const elites=readAudits('elite-full');
const expected={
 'shield-collapse-energy-pulse.png':'5097d1a3ad41f2d963bf7f04ef82da5ce3f469cb3d837de76025f845bcbc3e08',
 'shield-collapse-energy-pulse-gold.png':'b318c2302f1092730e57e457f4b5e11782ebf2362ddeb9d65c7b2dcd9ddc8bf5',
 'shield-collapse-energy-pulse-blue.png':'6528a775b2b403191b6041e53d8e4a04a0d98f4b6a5c8e793a547fe9e4382ca6'
};
for(const [file,sha] of Object.entries(expected))
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(assets,file))).digest('hex'),sha,`${file}: source bitmap changed`);

let mapCount=0,layerCount=0;
for(const [hash,{file}] of Object.entries(index.maps)){
 const profile=JSON.parse(fs.readFileSync(path.join(assets,file)));
 assert.equal(profile.sourceMapHash,hash);
 const mapName=shell.maps[hash].name,sourceMap=mapName==='REMOVED_riverworld'?'riverworld':mapName;
 const spartanAudit=spartans.get(sourceMap),eliteAudit=elites.get(sourceMap);
 assert.ok(spartanAudit&&eliteAudit,`${file}: missing decoded source audit`);
 for(const [definition,palette,audit] of [[profile.definition,'shield-collapse-energy-pulse-gold.png',spartanAudit],
  ...Object.values(profile.definitions||{}).map(item=>[item,'shield-collapse-energy-pulse-blue.png',eliteAudit])]){
  const pulses=definition.layers.filter(layer=>layer.style==='Vertical');
  assert.equal(pulses.length,1,`${file}: expected one source pulse per bound model`);
  const layer=pulses[0];
  assert.equal(layer.sourceEffectTag,definition.tagIndex,`${file}: map-local effect mismatch`);
  assert.equal(layer.sourceEffectTag,audit.effectTag,`${file}: decoded effect mismatch`);
  const system=audit.events[0].systems.find(item=>item.Style===4);
  assert.equal(layer.sourceParticleTag,system.particleTag,`${file}: decoded particle mismatch`);
  assert.deepEqual(system.shaders[0].textures.map(texture=>texture.pngSha256),
   [expected['shield-collapse-energy-pulse.png'],expected[palette],expected['shield-collapse-energy-pulse.png']]);
  assert.equal(system.emitters[0].Shape,4);
  assert.equal(system.emitters[0].count,15);
  assert.ok(Number.isInteger(layer.sourceParticleTag),`${file}: missing map-local particle`);
  assert.equal(layer.shape,'Tube');
  assert.equal(layer.cameraMode,'ThirdPersonOnly');
  assert.equal(layer.count,15);
  assert.equal(layer.rate,0);
  assert.equal(layer.radius,.125);
  assert.deepEqual(layer.shaderOptions,[3,8,0,0,1,0,1,0,0,0]);
  assert.equal(layer.shaderTextures[0].file,'shield-collapse-energy-pulse.png');
  assert.equal(layer.shaderTextures[1].file,palette);
  assert.equal(layer.shaderTextures[2].file,'shield-collapse-energy-pulse.png');
  assert.deepEqual(layer.frames,[[0,0,1,1]]);
  assert.equal(layer.profiles.length,33);
  assert.ok(layer.profiles.every(row=>row.length===9&&row.every(Number.isFinite)));
  assert.ok(Math.abs(layer.lifeBounds[0]-.2)<1e-6&&Math.abs(layer.lifeBounds[1]-.3)<1e-6);
  assert.ok(definition.lifetime>=layer.delay+layer.duration+layer.lifeBounds[1]);
  for(const binding of layer.shaderTextures){
   assert.equal(profile.textures[binding.file],expected[binding.file]);
   assert.ok(fs.existsSync(path.join(assets,binding.file)),`${file}: missing loose bitmap ${binding.file}`);
  }
  layerCount++;
 }
 assert.equal(profile.warnings.filter(warning=>warning.reason?.includes('orientation: Vertical')).length,0);
 assert.ok(profile.warnings.some(warning=>warning.reason?.includes('VelocityHorizontalParticleModels')),
  `${file}: ring must remain explicitly unsupported`);
 mapCount++;
}
assert.equal(mapCount,38);
assert.ok(layerCount>=76);
const ring=JSON.parse(fs.readFileSync(path.join(assets,'shield-collapse-ring-geometry.json')));
assert.equal(ring.schema,'halo3-shield-ring-mesh/v1');
assert.equal(ring.positions.length,219);
assert.equal(ring.triangles.length,217*3);
assert.ok(ring.triangles.every(index=>Number.isInteger(index)&&index>=0&&index<ring.positions.length));
console.log(`Source-backed shield pulses passed on ${mapCount} maps and ${layerCount} bound models; ring geometry extracted but renderer unsupported.`);
