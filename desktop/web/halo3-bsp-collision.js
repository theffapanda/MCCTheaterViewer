/* Native compact BSP traversal2559ac/256424 and surface lookup256cfc/26fa5c.
 * Original compact collision BSP data only; no broad-phase scene substitution. */
(function(root){'use strict';
const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b));
const sign24=v=>(v<<8)>>8,axes=[[2,1],[1,2],[0,2],[2,0],[1,0],[0,1]];
function decode(source){
 if(!source?.Bsp3dNodes||!source?.Bsp2dNodes||!source?.Surfaces)throw Error('Original compact collision BSP required');
 const nodes=source.Bsp3dNodes.map(n=>{if(typeof n.Value?.uint64!=='string')throw Error('Lossless64-bit collision node required');const v=BigInt(n.Value.uint64);return {plane:Number(v&65535n),back:sign24(Number((v>>16n)&16777215n)),front:sign24(Number((v>>40n)&16777215n))};});
 const planes=source.Planes.map(p=>[p.Value.I,p.Value.J,p.Value.K,p.Value.Distance].map(f));
 return {nodes,planes,leaves:source.Leaves,references:source.Bsp2dReferences,nodes2d:source.Bsp2dNodes,surfaces:source.Surfaces,edges:source.Edges,vertices:source.Vertices.map(v=>[v.Point.X,v.Point.Y,v.Point.Z].map(f))};
}
function polygonContains(bsp,index,order,q,breakableState=null){
 const s=bsp.surfaces[index];
 if(breakableState!==null&&(s.Flags.value&8)&&s.BreakableSurfaceIndex>=0&&s.BreakableSurfaceIndex<breakableState.count){
  const bit=s.BreakableSurfaceSet,word=s.BreakableSurfaceIndex*14+(bit>>5)+2;
  if(!Number.isInteger(breakableState.count)||word<0||word>=breakableState.words.length)throw Error('Original native breakable state words required');
  if(!(breakableState.words[word]&(1<<(bit&31))))return false;
 }
 let edge=s.FirstEdge,operations=0;
 do{
  if(++operations>bsp.edges.length)throw Error('Invalid native polygon edge cycle');
  const e=bsp.edges[edge];if(!e)throw Error('Invalid native polygon edge');
  const reverse=e.RightSurface===index,start=bsp.vertices[reverse?e.EndVertex:e.StartVertex],end=bsp.vertices[reverse?e.StartVertex:e.EndVertex],[x,y]=order;
  const cross=sub(mul(sub(end[y],start[y]),sub(q[0],start[x])),mul(sub(end[x],start[x]),sub(q[1],start[y])));
  if(cross>0)return false;edge=reverse?e.ReverseEdge:e.ForwardEdge;
 }while(edge!==s.FirstEdge);
 return true;
}
function cast(bsp,{origin,direction,flags,maxFraction=1,materialMask=null,breakableState=null}){
 if(![origin,direction].every(v=>v?.length===3&&v.every(Number.isFinite))||!Number.isInteger(flags)||!Number.isFinite(maxFraction))throw Error('Native BSP ray inputs required');
 origin=origin.map(f);direction=direction.map(f);
 const state={previousLeaf:-1,previousType:0,plane:-1},result={hit:false,fraction:Math.max(f(maxFraction),0),leaves:[],overflowLeaf:null};let operations=0;
 const dot=(a,b)=>add(add(mul(a[1],b[1]),mul(a[0],b[0])),mul(a[2],b[2]));
 function surface(leafIndex,planeIndex,t,special){
  const leaf=bsp.leaves[leafIndex];if(!leaf)throw Error('Invalid native leaf');
  for(let i=leaf.FirstBsp2dReference,end=i+leaf.Bsp2dReferenceCount;i<end;i++){
   const ref=bsp.references[i];if(!ref)throw Error('Invalid native2D reference');
   if((ref.PlaneIndex&32767)!==planeIndex)continue;
   const p=bsp.planes[planeIndex],a=p.slice(0,3).map(Math.abs),axis=a[2]>=a[1]&&a[2]>=a[0]?2:a[1]>=a[0]?1:0;
   const side=(p[axis]>0?1:0)^((ref.PlaneIndex>>>15)&1),order=axes[axis*2+side],point=origin.map((x,k)=>add(mul(t,direction[k]),x)),q=order.map(k=>point[k]);
   let node=ref.Bsp2dNodeIndex;
   while(!(node&32768)){
    if(++operations>1000000)throw Error('Invalid cyclic native BSP');
    const n=bsp.nodes2d[node&32767];if(!n)throw Error('Invalid native2D node');
    const distance=sub(add(mul(q[1],n.Plane.J),mul(q[0],n.Plane.I)),n.Plane.Distance);node=distance>=0?n.RightChild:n.LeftChild;
   }
   const index=node===-1?-1:node&32767,s=bsp.surfaces[index];if(!s)throw Error('Native2D leaf has no surface');
   if(materialMask!==null&&s.MaterialIndex!==-1&&!(materialMask[s.MaterialIndex>>>5]&(1<<(s.MaterialIndex&31))))continue;
   if(special&&!polygonContains(bsp,index,order,q,breakableState))continue;
   return index;
  }
  return -1;
 }
 function visit(node,lo,hi){
  while(!(node&8388608)){
   if(++operations>1000000)throw Error('Invalid cyclic native BSP');
   const n=bsp.nodes[node&8388607];if(!n)throw Error('Invalid native3D node');const p=bsp.planes[n.plane];if(!p)throw Error('Invalid native plane');
   const base=sub(dot(p,origin),p[3]),slope=dot(p,direction),start=add(mul(slope,lo),base)>=0,end=add(mul(slope,hi),base)>=0;
   if(start===end){node=start?n.front:n.back;continue;}
   const split=-f(base/slope);
   if(visit(slope>0?n.back:n.front,lo,split))return true;
   if(split>=result.fraction)return false;
   lo=split;state.plane=n.plane;node=slope>0?n.front:n.back;
  }
  const leaf=node===-1?-1:node&8388607,type=leaf===-1?3:(bsp.leaves[leaf].Flags.value&1)+1;
  let selected=-1,special=false;
  if((flags&1)&&state.previousType>=1&&state.previousType<=2&&type===3)selected=state.previousLeaf;
  else if((flags&2)&&state.previousType===3&&type>=1&&type<=2)selected=leaf;
  else if(!(flags&4)&&state.previousType===2&&type===2){selected=flags&1?state.previousLeaf:leaf;special=true;}
  if(selected!==-1){
   const index=surface(selected,state.plane,lo,special);
   if(index!==-1){const s=bsp.surfaces[index],sf=s.Flags.value;
    if(!((sf&2)&&(flags&8))&&!((sf&8)&&(flags&16))){Object.assign(result,{hit:true,fraction:lo,leaf:selected,surface:index,plane:state.plane,surfacePlane:s.Plane&32767,flipped:!!(s.Plane&32768),surfaceFlags:sf,material:s.MaterialIndex});return true;}
   }
  }
  if(leaf!==-1){if(result.leaves.length<=255)result.leaves.push(leaf);else result.overflowLeaf=leaf;}
  state.previousLeaf=leaf;state.previousType=type;return false;
 }
 visit(0,0,Math.min(1,result.fraction));return result;
}
// Native120bbc/120c9c preserve the instance's authored13-float transform.
function inverseRay(transform,ray){
 if(transform?.length!==13||!Array.from(transform).every(Number.isFinite)||![ray.origin,ray.direction].every(v=>v?.length===3&&v.every(Number.isFinite)))throw Error('Native instance transform and ray required');
 const t=Array.from(transform,f),scale=t[0],reciprocal=scale===1?1:f(1/(scale>=0?Math.max(scale,f(.0001)):Math.min(scale,f(-.0001))));
 function convert(input,point){
  const v=input.map((x,i)=>point?sub(x,t[10+i]):f(x));if(scale!==1)for(let i=0;i<3;i++)v[i]=mul(v[i],reciprocal);
  return [1,4,7].map(i=>add(add(mul(v[1],t[i+1]),mul(v[0],t[i])),mul(v[2],t[i+2])));
 }
 return {...ray,origin:convert(ray.origin,true),direction:convert(ray.direction,false)};
}
function castInstance(bsp,transform,ray){return cast(bsp,inverseRay(transform,ray));}
function sphereCandidate(origin,direction,center,radius){
 const delta=origin.map((v,i)=>sub(v,center[i])),dot=(a,b)=>add(add(mul(a[1],b[1]),mul(a[0],b[0])),mul(a[2],b[2]));
 const outside=sub(dot(delta,delta),mul(radius,radius));if(outside<0)return true;
 const approach=dot(delta,direction);if(approach>=0)return false;
 const length=dot(direction,direction),discriminant=sub(mul(approach,approach),mul(length,outside));if(discriminant<=0)return false;
 const far=sub(-length,approach);return far<0||discriminant>mul(far,far);
}
// Candidate IDs and query masks are supplied by the original scene dispatcher.
// This preserves1fcf3c's per-instance rejection, sphere test and local BSP ray.
function instanceCandidate(bsp,instance,ray,{queryFlags,lightmapRecords=null}){
 if(!Number.isInteger(queryFlags)||!Number.isInteger(instance?.index)||!Number.isInteger(instance.flags)||instance.transform?.length!==13||instance.center?.length!==3||!Number.isFinite(instance.radius))throw Error('Resolved native instance candidate required');
 if(instance.flags&2||(queryFlags&1024)&&(instance.flags&4)||bsp.surfaces.length===0)return null;
 if((queryFlags&64)&&lightmapRecords!==null&&(instance.index<0||instance.index>=lightmapRecords.length||lightmapRecords[instance.index]===-1))return null;
 if(!sphereCandidate(ray.origin,ray.direction,instance.center,instance.radius))return null;
 // 1fd054-1fd077 (16a46c with r9b=1): query flag 0x10 casts element 0 of the definition's render BSP
 // block (+0x74/+0x78) when that block is not empty, in place of the inline collision BSP (+0x14).
 // The surface-count rejection above (1fc398) stays on the inline BSP.
 const target=(queryFlags&16)&&instance.renderBsp?instance.renderBsp:bsp;
 const result=castInstance(target,instance.transform,ray);if(!result.hit)return null;
 const t=instance.transform.map(f),p=target.planes[result.plane],normal=[1,2,3].map(i=>add(add(mul(p[1],t[i+3]),mul(p[0],t[i])),mul(p[2],t[i+6])));
 const distance=add(add(add(mul(t[11],normal[1]),mul(t[10],normal[0])),mul(t[12],normal[2])),mul(p[3],t[0]));
 return {...result,instance:instance.index,worldPlane:[...normal,distance].map(v=>result.flipped?-v:v)};
}
const api={decode,cast,inverseRay,castInstance,sphereCandidate,instanceCandidate,polygonContains};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3BspCollision=api;
})(typeof window!=='undefined'?window:globalThis);
