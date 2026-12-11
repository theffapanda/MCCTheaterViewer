// PROTOTYPE C2: page-owned immutable mesh data; skeletons/materials remain per rig.
const compactMaterialSources=new WeakMap();
// Routing is fixed with the geometry's draw groups; slot values remain live.
// Readiness can read the source directly without invoking forwarding accessors.
export const compactMaterialSource=palette=>compactMaterialSources.get(palette);
export class ModelGeometryPool {
 constructor(T,unpack){this.T=T;this.unpack=unpack;this.cache=new WeakMap();this.owned=new Set();this.stats={created:0,hits:0,bytes:0};this.disposed=false;}
 // A source model's palette is shared by every mesh, but each mesh draws only
 // its own groups. Keep source palette writes live while exposing only the
 // used slots to Three and shader readiness. Vertex/index buffers stay shared.
 createSkinnedMesh(source,materials){
  if(!Array.isArray(materials)||!source.groups.length)return new this.T.SkinnedMesh(source,materials);
  this.compactGeometry??=new WeakMap();let compact=this.compactGeometry.get(source);
  if(!compact){
   const slots=[],indices=new Map();for(const group of source.groups)if(!indices.has(group.materialIndex)){indices.set(group.materialIndex,slots.length);slots.push(group.materialIndex);}
   if(slots.some(index=>!Number.isInteger(index)||index<0||index>=materials.length))return new this.T.SkinnedMesh(source,materials);
   const geometry=new this.T.BufferGeometry();geometry.index=source.index;geometry.attributes={...source.attributes};geometry.morphAttributes=source.morphAttributes;geometry.morphTargetsRelative=source.morphTargetsRelative;
   geometry.groups=source.groups.map(group=>({...group,materialIndex:indices.get(group.materialIndex)}));geometry.drawRange={...source.drawRange};geometry.boundingBox=source.boundingBox?.clone()??null;geometry.boundingSphere=source.boundingSphere?.clone()??null;geometry.userData={...source.userData};
   compact={geometry,slots,palettes:new WeakMap()};this.compactGeometry.set(source,compact);this.owned.add(geometry);
  }
  let palette=compact.palettes.get(materials);
  if(!palette){palette=[];for(let i=0;i<compact.slots.length;i++){const sourceIndex=compact.slots[i];Object.defineProperty(palette,i,{enumerable:true,get:()=>materials[sourceIndex],set:value=>{materials[sourceIndex]=value;}});}Object.freeze(palette);compactMaterialSources.set(palette,Object.freeze({materials,slots:Object.freeze(compact.slots)}));compact.palettes.set(materials,palette);}
  this.stats.compactMeshes=(this.stats.compactMeshes||0)+1;this.stats.sourceMaterialSlots=(this.stats.sourceMaterialSlots||0)+materials.length;this.stats.drawMaterialSlots=(this.stats.drawMaterialSlots||0)+palette.length;
  return new this.T.SkinnedMesh(compact.geometry,palette);
 }
 acquire(data,basis,share,coalesceOpaque=false){
  if(this.disposed)throw Error('Prototype geometry pool disposed');
  if(basis&&basis.meshes.length!==data.meshes.length)throw Error('Authored model basis mesh count changed');
  const partial=coalesceOpaque instanceof Set;
  const variant=partial?'partial:'+Array.from(coalesceOpaque).sort((a,b)=>a-b).join(','):coalesceOpaque?'opaque':'source';
  const prior=this.cache.get(data)?.get(basis)?.get(variant);if(share&&prior){this.stats.hits++;return prior;}
  const {T,unpack}=this,result=[];
  try{for(let i=0;i<data.meshes.length;i++){
   const m=data.meshes[i],g=new T.BufferGeometry();result.push(g);
   for(const [name,field,Type,size]of [['position','positions',Float32Array,3],['uv','uvs',Float32Array,2],['skinIndex','joints',Uint16Array,4],['skinWeight','weights',Float32Array,4]])g.setAttribute(name,new T.BufferAttribute(unpack(m[field],Type),size));
   g.setIndex(new T.BufferAttribute(unpack(m.indices,Uint32Array),1));
   if(m.normals)g.setAttribute('normal',new T.BufferAttribute(unpack(m.normals,Float32Array),3));else g.computeVertexNormals();
   m.groups.forEach(s=>g.addGroup(s.start,s.count,Math.max(0,s.material)));
   if(basis){g.setAttribute('nativeTangent',new T.BufferAttribute(unpack(basis.meshes[i].tangents,Float32Array),3));g.setAttribute('nativeBinormal',new T.BufferAttribute(unpack(basis.meshes[i].binormals,Float32Array),3));}
   // Source render-model mesh per vertex range: lets per-vertex map data (object PRT) find its
   // authored mesh after any coalescing below.
   // mesh: the render_model mesh index of an armor mesh (its id), naming its region and parts for the transparent sort.
   g.userData.nativeSourceMeshes=[{tag:data.tag,region:m.region,permutation:m.permutation,mesh:data.armorGeometry===true&&Number.isInteger(m.id)?m.id:undefined,offset:0,count:g.getAttribute('position').count}];
  }}catch(error){for(const g of result)g.dispose();throw error;}
  // Every body mesh binds the same 51-bone skeleton. Opaque source groups may
  // share one geometry and retain their original vertex, weight and tangent
  // streams; this changes submission grouping, never the extracted asset.
  if(coalesceOpaque===true&&result.length>1&&data.materials.every(m=>m.nativeShader?.blend!==1&&m.nativeShader?.blend!==3&&!m.nativeViewfinder)){
   const names=Object.keys(result[0].attributes);
   const compatible=result.every(g=>names.length===Object.keys(g.attributes).length&&names.every(name=>{
    const a=g.getAttribute(name),first=result[0].getAttribute(name);
    return a&&a.itemSize===first.itemSize&&a.normalized===first.normalized&&a.array.constructor===first.array.constructor;
   }));
   if(compatible){
    const merged=new T.BufferGeometry(),offsets=[];let vertices=0;
    for(const g of result){offsets.push(vertices);vertices+=g.getAttribute('position').count;}
    for(const name of names){const first=result[0].getAttribute(name),array=new first.array.constructor(vertices*first.itemSize);let at=0;
     for(const g of result){const source=g.getAttribute(name).array;array.set(source,at);at+=source.length;}
     merged.setAttribute(name,new T.BufferAttribute(array,first.itemSize,first.normalized));
    }
    const byMaterial=Array.from({length:data.materials.length},()=>[]);
    result.forEach((g,i)=>{const source=g.index.array;for(const group of g.groups)for(let at=group.start,end=at+group.count;at<end;at++)byMaterial[group.materialIndex].push(source[at]+offsets[i]);});
    const total=byMaterial.reduce((count,indices)=>count+indices.length,0),index=new Uint32Array(total);let start=0;
    for(let material=0;material<byMaterial.length;material++){const indices=byMaterial[material];if(!indices.length)continue;index.set(indices,start);merged.addGroup(start,indices.length,material);start+=indices.length;}
    merged.setIndex(new T.BufferAttribute(index,1));
    merged.userData.nativeSourceMeshes=result.flatMap((g,i)=>g.userData.nativeSourceMeshes.map(s=>({...s,offset:s.offset+offsets[i]})));
    for(const g of result)g.dispose();result.length=0;result.push(merged);
    this.stats.coalesced=(this.stats.coalesced||0)+1;
   }
  }
  // A bound Elite can contain both opaque armor and translucent decals. Merge
  // only repeated, explicitly opaque material groups. The remaining groups
  // keep their source geometry and draw order, including all alpha surfaces.
  if(partial&&result.length>1){
   const counts=new Map();for(const g of result)for(const group of g.groups)counts.set(group.materialIndex,(counts.get(group.materialIndex)||0)+1);
   const eligible=new Set([...coalesceOpaque].filter(id=>counts.get(id)>1&&data.materials[id]?.nativeShader?.blend===0&&!data.materials[id]?.nativeViewfinder));
   const sources=result.filter(g=>g.groups.some(group=>eligible.has(group.materialIndex)));
   if(sources.length>1){
    const names=Object.keys(sources[0].attributes);
    const compatible=sources.every(g=>names.length===Object.keys(g.attributes).length&&names.every(name=>{
     const a=g.getAttribute(name),first=sources[0].getAttribute(name);
     return a&&a.itemSize===first.itemSize&&a.normalized===first.normalized&&a.array.constructor===first.array.constructor;
    }));
    if(compatible){
     const merged=new T.BufferGeometry(),offsets=new Map();let vertices=0;
     for(const g of sources){offsets.set(g,vertices);vertices+=g.getAttribute('position').count;}
     for(const name of names){const first=sources[0].getAttribute(name),array=new first.array.constructor(vertices*first.itemSize);let at=0;
      for(const g of sources){const source=g.getAttribute(name).array;array.set(source,at);at+=source.length;}
      merged.setAttribute(name,new T.BufferAttribute(array,first.itemSize,first.normalized));
     }
     const byMaterial=new Map();for(const g of sources)for(const group of g.groups){if(!eligible.has(group.materialIndex))continue;
      let indices=byMaterial.get(group.materialIndex);if(!indices)byMaterial.set(group.materialIndex,indices=[]);
      const source=g.index.array,offset=offsets.get(g);for(let at=group.start,end=at+group.count;at<end;at++)indices.push(source[at]+offset);
     }
     const total=[...byMaterial.values()].reduce((count,indices)=>count+indices.length,0),index=new Uint32Array(total);let start=0;
     for(const material of [...byMaterial.keys()].sort((a,b)=>a-b)){const indices=byMaterial.get(material);index.set(indices,start);merged.addGroup(start,indices.length,material);start+=indices.length;}
     merged.setIndex(new T.BufferAttribute(index,1));
     merged.userData.nativeSourceMeshes=sources.flatMap(g=>g.userData.nativeSourceMeshes.map(s=>({...s,offset:s.offset+offsets.get(g)})));
     let removed=0;for(let i=result.length-1;i>=0;i--){const g=result[i],kept=g.groups.filter(group=>!eligible.has(group.materialIndex));removed+=g.groups.length-kept.length;
      if(kept.length)g.groups=kept;else{g.dispose();result.splice(i,1);}
     }
     result.push(merged);this.stats.partialCoalesced=(this.stats.partialCoalesced||0)+1;
     this.stats.partialSavedCalls=(this.stats.partialSavedCalls||0)+removed-merged.groups.length;
    }
   }
  }
  for(const g of result){g.userData.nativeImmutableLayout=true;this.owned.add(g);this.stats.created++;this.stats.bytes+=g.index.array.byteLength+Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0);}
  if(share){let byBasis=this.cache.get(data);if(!byBasis)this.cache.set(data,byBasis=new Map());let variants=byBasis.get(basis);if(!variants)byBasis.set(basis,variants=new Map());variants.set(variant,result);}
  return result;
 }
 // Called only when the owning document ends, after all rig consumers stop.
 dispose(){if(this.disposed)return;this.disposed=true;for(const g of this.owned)g.dispose();this.owned.clear();this.cache=new WeakMap();}
}
