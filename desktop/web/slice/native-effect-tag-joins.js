// Numeric IDs are map-local. Join the full effects source, not the body-only
// model registry, so a model-less barrel can still reach its native effects.
export function nativeEffectTagJoins(data,mapHash){
 if(data.sourceMapHash!==mapHash)throw Error('Native effects map hash mismatch');
 return {weapons:Object.fromEntries(Object.entries(data.weapons).map(([path,w])=>[w.weaponTagIndex,path])),projectiles:Object.fromEntries(Object.entries(data.projectiles).map(([path,p])=>[p.projectileTagIndex,path]))};
}

// Direct barrel contrails are the visible source effect for model-less rifle
// bullets. Include their authored textures alongside projectile and beam layers.
export function nativeEffectTextureBindings(data){
 const layers=[...Object.values(data.weapons||{}).flatMap(w=>(w.barrels||[]).flatMap(b=>b.contrails||[])),...Object.values(data.projectiles||{}).flatMap(p=>p.contrails||[]),...Object.values(data.beams||{})];
 const bindings=new Map();
 for(const layer of layers){
  const authored=(layer.shaderTextures||[]).filter(Boolean);
  for(const file of new Set([layer.texture,...authored.map(binding=>binding.file)].filter(Boolean))){
   const colorSpace=authored.find(binding=>binding.file===file)?.colorSpace||'linear';
   if(bindings.has(file)&&bindings.get(file)!==colorSpace)throw Error('Conflicting native effect texture color spaces: '+file);
   bindings.set(file,colorSpace);
  }
 }
 return bindings;
}
