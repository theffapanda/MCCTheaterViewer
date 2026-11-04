// PROTOTYPE C5: reuse geometry serialization only within one synchronous scan.
// A new scan reads every layout again. No persistent readiness result is trusted.
const attributes=values=>Object.keys(values||{}).sort().map(name=>{const a=values[name];return [name,a.itemSize,a.normalized,a.array?.constructor.name??a.data?.array?.constructor.name,a.isInstancedBufferAttribute===true,a.meshPerAttribute??a.data?.meshPerAttribute??null];});
export function prototypeObjectKey(pass,object,configuration,scan){
 const geometry=object.geometry,cache=scan.prototypeGeometryLayouts??=new WeakMap();let tail=geometry?cache.get(geometry):undefined;
 if(tail===undefined){tail=JSON.stringify([geometry?.type,attributes(geometry?.attributes),Object.keys(geometry?.morphAttributes||{}).sort().map(name=>[name,geometry.morphAttributes[name].length,attributes(geometry.morphAttributes[name][0]?{attribute:geometry.morphAttributes[name][0]}:{})]),geometry?.morphTargetsRelative===true]).slice(1);if(geometry)cache.set(geometry,tail);}
 return configuration+'|'+JSON.stringify([[].concat(object.material||[]).map(m=>pass.materialKey(m,scan)),object.isSkinnedMesh===true,object.isInstancedMesh===true,!!object.instanceColor,!!object.morphTexture,object.isBatchedMesh===true,!!(object._colorsTexture||object.colorTexture),object.isSprite===true,object.isPoints===true,object.isLine===true,object.layers?.mask]).slice(0,-1)+','+tail;
}
