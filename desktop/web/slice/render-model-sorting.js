// Native transparent sort point of an object draw (halo3_tag_test 0x140937407 -> 0x140931AC0, 12-04 trace).
// The object's render loop walks its regions r (0..15) and each region's mesh parts; a blended part goes to the transparent
// list with
//   point = (the part's `part sorting position` entry, else the zero point; mesh flag UseRegionIndexForSorting forces the zero
//            point) x the region's first render matrix (0x1407D24B0: render state +4+4r = {first matrix, count}, a rigid
//            mesh's region holds exactly one: its rigid node),
//   key   = -(view depth + 0.1 x r [+ 100000 for a sort-behind-transparents submit]), sorted ascending (far to near).
// Tables: scene.json renderModelSorting (extractor RenderModelSorting.cs) per render_model tag: regions (name, node map
// slice, permutations -> mesh), meshes (type, rigid node, region-sort flag, parts [material index, sort entry]), entry
// positions. The cached region node maps are empty (Construct 12-04: 344 of 344), so a skinned mesh's region takes the
// object's matrix 0 (node 0) and a rigid mesh its rigid node.
// A draw is matched to its part by its material's nativeMaterial {model, name} against the table's render_model material
// names (render method tags; the viewer's own material lists are compacted for armor and reordered elsewhere, so the index
// is used only by a table without names), within the source's render_model mesh (geometry.userData.nativeSourceMeshes
// .mesh, armor) or its region/permutation when it names one, else across the model's regions; the first part in
// region/mesh/part order wins (one draw can carry several parts of one material).
export const SORT_SCHEMA='mcc-render-model-sorting/v1';
let models=null;const resolved=new Map();
// The table's source in this realm: the 3D view (slice/embed.html) runs in its own window, apart from the frame that loads
// the LocalScene, so preview.js names a getter (localWorld.scene.scene.renderModelSorting) and the resolver follows it.
let sourceOf=null,lastTable;
export function setRenderModelSortingSource(fn){sourceOf=typeof fn==='function'?fn:null;}
function sync(){if(!sourceOf)return;let t=null;try{t=sourceOf()??null;}catch{t=null;}if(t!==lastTable){lastTable=t;setRenderModelSorting(t);}}
export function setRenderModelSorting(table){
 resolved.clear();models=null;
 if(!table||table.schema!==SORT_SCHEMA||!Array.isArray(table.models))return false;
 models=new Map();for(const m of table.models)if(typeof m?.tag==='string')models.set(m.tag.toLowerCase(),m);
 return true;
}
export function renderModelSortingReady(){sync();return !!models;}
// {model, region, node, nodeName, local:[x,y,z], bias} or null (no table, model or matching part: the caller keeps its stand-in).
export function resolveSortPart(native,source){
 sync();
 if(!models||!native||typeof native.model!=='string'||!Number.isInteger(native.index))return null;
 const meshId=Number.isInteger(source?.mesh)?source.mesh:-1;
 const key=native.model+'|'+native.index+'|'+(native.name??'')+'|'+(source?.region??'')+'|'+(source?.permutation??'')+'|'+meshId;
 if(resolved.has(key))return resolved.get(key);
 let result=null;const m=models.get(native.model.toLowerCase());
 if(m){
  const regions=m.regions||[],meshes=m.meshes||[];
  // A part's material index points into the render_model's material list; the viewer's lists may be compacted (armor) or
  // reordered, so a table that carries the materials' render method names is matched by name (leaf, case ignored).
  const names=Array.isArray(m.materials)&&m.materials.length?m.materials:null,want=leaf(native.name);
  const matches=part=>names?want!==''&&leaf(names[part[0]])===want:part[0]===native.index;
  const take=(ri,mi)=>{const region=regions[ri],mesh=meshes[mi];
   for(const part of mesh?.parts||[]){if(!matches(part))continue;
    const entry=!mesh.regionSort&&part[1]>=0?m.positions?.[part[1]]:null;
    const node=Array.isArray(region.nodes)&&region.nodes.length?region.nodes[0]:mesh.type==='rigid'&&mesh.rigid>=0?mesh.rigid:0;
    return {model:m,region:ri,mesh:mi,node,nodeName:m.nodes?.[node]??null,local:entry?[entry[0],entry[1],entry[2]]:[0,0,0],entry:!!entry,bias:0.1*ri};}
   return null;};
  const spans=p=>[p.mesh,p.mesh+Math.max(1,p.count|0)];
  // The source's render_model mesh index (armor meshes) names the region and mesh exactly.
  if(meshId>=0)search:for(let ri=0;ri<regions.length;ri++)for(const p of regions[ri].permutations||[]){const [a,b]=spans(p);
   if(meshId>=a&&meshId<b&&p.mesh>=0){result=take(ri,meshId);if(result)break search;}}
  if(!result){
   const named=typeof source?.region==='string'?regions.findIndex(r=>r.name===source.region):-1;
   const order=named>=0?[named]:regions.map((_,i)=>i);
   search:for(const ri of order)for(const p of regions[ri].permutations||[]){
    if(named>=0&&typeof source?.permutation==='string'&&p.name!==source.permutation)continue;
    const [a,b]=spans(p);for(let mi=a;mi>=0&&mi<b&&mi<meshes.length;mi++){result=take(ri,mi);if(result)break search;}}
  }
 }
 resolved.set(key,result);return result;
}
const leaf=name=>typeof name==='string'?name.split(/[\\/]/).pop().toLowerCase():'';
// The world point of a resolved part on a three mesh: skinned, through the node's bone exactly as three skins a vertex
// (matrixWorld x bindMatrixInverse x bone.matrixWorld x boneInverse x bindMatrix); unskinned, the mesh's own matrixWorld
// (its node at the default pose). Writes into out (Float32Array-like, 3) and returns true, or false when the skeleton has no
// bone of the node's name.
function mul(a,b,o){for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return o;}
function apply(e,p){const x=p[0],y=p[1],z=p[2],w=e[3]*x+e[7]*y+e[11]*z+e[15]||1;p[0]=(e[0]*x+e[4]*y+e[8]*z+e[12])/w;p[1]=(e[1]*x+e[5]*y+e[9]*z+e[13])/w;p[2]=(e[2]*x+e[6]*y+e[10]*z+e[14])/w;}
const t1=new Array(16);
export function sortPointWorld(object,skeleton,part,out){
 const p=[part.local[0],part.local[1],part.local[2]];
 if(skeleton){
  const bones=skeleton.bones||[];let bi=part.node<bones.length&&bones[part.node]?.name===part.nodeName?part.node:-1;
  if(bi<0&&part.nodeName)bi=bones.findIndex(b=>b.name===part.nodeName);if(bi<0)return false;
  const inv=skeleton.boneInverses?.[bi];if(!inv)return false;
  apply(object.bindMatrix.elements,p);apply(mul(bones[bi].matrixWorld.elements,inv.elements,t1),p);apply(object.bindMatrixInverse.elements,p);
 }
 apply(object.matrixWorld.elements,p);
 if(!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2]))return false;
 out[0]=p[0];out[1]=p[1];out[2]=p[2];return true;
}
