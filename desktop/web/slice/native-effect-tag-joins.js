import {effectTextureSrgb} from './effect-texture-views.js';
// Numeric IDs are map-local. Join the full effects source, not the body-only
// model registry, so a model-less barrel can still reach its native effects.
export function nativeEffectTagJoins(data,mapHash){
 if(data.sourceMapHash!==mapHash)throw Error('Native effects map hash mismatch');
 return {weapons:Object.fromEntries(Object.entries(data.weapons).map(([path,w])=>[w.weaponTagIndex,path])),projectiles:Object.fromEntries(Object.entries(data.projectiles).map(([path,p])=>[p.projectileTagIndex,path]))};
}

// Direct barrel contrails are the visible source effect for model-less rifle
// bullets. Include their authored textures alongside projectile and beam layers.
// Views: effect-texture-views.js (load its table first).
export function nativeEffectTextureBindings(data){
 const contrails=[...Object.values(data.weapons||{}).flatMap(w=>(w.barrels||[]).flatMap(b=>b.contrails||[])),...Object.values(data.projectiles||{}).flatMap(p=>p.contrails||[])],beams=Object.values(data.beams||{}),layers=[...contrails,...beams];
 const srgb=effectTextureSrgb(beams,'beam_system',effectTextureSrgb(contrails,'contrail_system'));
 const bindings=new Map();
 for(const layer of layers){
  const authored=(layer.shaderTextures||[]).filter(Boolean);
  for(const file of new Set([layer.texture,...authored.map(binding=>binding.file)].filter(Boolean))){
   bindings.set(file,srgb.get(file)?'srgb':'linear');
  }
 }
 return bindings;
}
