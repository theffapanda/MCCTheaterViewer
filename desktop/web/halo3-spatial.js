/* Native H3 camera location: collision traversal 0x16a4c4, leaf mapping
 * 0x9be68, active BSP order 0x9be08 and out-of-world fallback 0x279938. */
(function(root){'use strict';const f=Math.fround;
function leaf(bsp,point){
 let node=0;const mask=bsp.childBits===24?0x7fffff:0x7fffffff;
 if(![24,32].includes(bsp.childBits)||point.length!==3||!point.every(Number.isFinite))throw Error('Invalid native BSP query');
 for(let depth=0;depth<=bsp.nodes.length;depth++){
  const n=bsp.nodes[node];if(!n)throw Error('BSP node out of bounds');const p=bsp.planes[n[0]];if(!p)throw Error('BSP plane out of bounds');
  const distance=f(f(f(f(f(p[1])*f(point[1]))+f(f(p[0])*f(point[0])))+f(f(p[2])*f(point[2])))-f(p[3]));
  const child=n[distance>=0?2:1];if(child<0)return child===-1?-1:child&mask;node=child;
 }
 throw Error('Cyclic BSP location tree');
}
function locate(data,point,activeMask,previous){
 if(data.schema!=='mcc-lighting-spatial/v1'||!Number.isInteger(activeMask))throw Error('Native spatial data and active BSP mask required');
 const active=data.bsps.filter(b=>b.index<16&&(activeMask&(1<<b.index))).sort((a,b)=>a.index-b.index);
 for(const bsp of active){const index=leaf(bsp,point);if(index===-1)continue;const cluster=bsp.leaves[index];if(cluster===undefined||cluster>=bsp.clusters.length)throw Error('Invalid native leaf-to-cluster mapping');return {bsp:bsp.index,cluster,outside:false};}
 const retained=active.find(b=>b.index===previous?.bsp)||active[0];
 if(!retained)return {bsp:-1,cluster:-1,outside:true};
 return {bsp:retained.index,cluster:Math.min(previous?.cluster===undefined?0:previous.cluster&255,retained.clusters.length-1),outside:true};
}

const mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b));
const dot=(a,b)=>add(add(mul(a[0],b[0]),mul(a[1],b[1])),mul(a[2],b[2]));
function portalIntersects(bsp,portal,point,radius){
 const n=bsp.planes[portal.plane],d=sub(dot(n,point),n[3]);if(!(Math.abs(d)<radius))return false;
 const delta=portal.center.map((v,i)=>sub(v,point[i])),sum=add(radius,portal.radius);
 if(!(add(add(mul(delta[1],delta[1]),mul(delta[0],delta[0])),mul(delta[2],delta[2]))<mul(sum,sum)))return false;
 const a=n.slice(0,3).map(Math.abs),axis=a[2]>=a[1]&&a[2]>=a[0]?2:a[1]>=a[0]?1:0;
 const axes=axis===2?[1,0]:axis===1?[0,2]:[2,1];if(n[axis]>0)axes.reverse();
 const q=point.map((v,i)=>add(v,mul(n[i],-d))),r=f(Math.sqrt(sub(mul(radius,radius),mul(d,d)))),r2=mul(r,r);
 for(let i=0;i<portal.vertices.length;i++){
  const v=portal.vertices[i],w=portal.vertices[(i+1)%portal.vertices.length],x=sub(q[axes[0]],v[axes[0]]),y=sub(q[axes[1]],v[axes[1]]),dx=sub(w[axes[0]],v[axes[0]]),dy=sub(w[axes[1]],v[axes[1]]),length=add(mul(dy,dy),mul(dx,dx));
  if(length!==0){const cross=sub(mul(x,dy),mul(y,dx));if(cross>0&&mul(cross,cross)>mul(length,r2))return false;}
 }
 return true;
}
function portalDistance(bsp,portal,point){
 const n=bsp.planes[portal.plane],delta=point.map((v,i)=>sub(v,portal.center[i])),along=dot(n,delta),normal=n.slice(0,3).map(v=>mul(v,along)),radial=delta.map((v,i)=>sub(v,normal[i]));
 const distance=add(add(mul(normal[1],n[1]),mul(normal[0],n[0])),mul(normal[2],n[2])),r2=dot(radial,radial);
 if(mul(portal.radius,portal.radius)>=r2)return Math.abs(distance);
 const excess=sub(f(Math.sqrt(r2)),portal.radius);return f(Math.sqrt(add(mul(excess,excess),mul(distance,distance))));
}
function nearbyClusters(bsp,point,cluster,radius){
 const stack=[cluster],seen=new Set(stack),result=[];
 while(stack.length){const c=stack.pop(),record=bsp.clusters[c];if(!record)throw Error('Invalid camera cluster');if(record.seams){const error=new Error('Native cross-BSP seam traversal unresolved');error.code='NATIVE_ATMOSPHERE_SEAMS';throw error;}result.push(c);
  for(const pi of record.portals){const p=bsp.portals[pi],other=p.back===c?p.front:p.back;if(!seen.has(other)&&portalIntersects(bsp,p,point,radius)){seen.add(other);stack.push(other);}}
 }
 return result.slice(0,100);
}
// tag_test 1405F4B90 resets both per-setting accumulators (+0x9C weight, +0xA0
// effect weight). Simple path (game mode 2, <=1 scenario palette): the camera
// cluster's setting gets 1 for both (1405F4C77/4C81). Blended path: weight +=
// w/sum (1405F4FEB); effect weight is 1 for the camera cluster's setting when
// skya flags bit 0 is set (1405F4FFB..5007), otherwise it accumulates w/sum
// like the weight (1405F5013). Effect weight is the weather effect's location
// lod (emission rate / max count "Times location lod").
function atmosphereBlend(spatial,authored,point,location,gameMode){
 if(!Number.isInteger(gameMode))throw Error('Native game mode required');
 const bsp=spatial.bsps.find(b=>b.index===location.bsp),palette=authored.bsps.find(b=>b.tag===bsp?.tag)?.palette;
 if(!bsp||!palette||!authored.controls)throw Error('Missing native atmosphere spatial inputs');
 const c=authored.controls,ids=gameMode===2&&authored.scenarioPalette.length<=1?[location.cluster]:nearbyClusters(bsp,point,location.cluster,Math.max(20,mul(c.clusterSearchRadius,3)));
 const weights=ids.map(id=>{if(c.falloffStartDistance>=c.clusterSearchRadius||ids.length===1)return 1;let distance=0;if(id!==location.cluster){distance=3.4028234663852886e38;for(const p of bsp.clusters[id].portals)distance=Math.min(distance,portalDistance(bsp,bsp.portals[p],point));}return f(Math.pow(Math.max(0,Math.min(1,f(sub(c.clusterSearchRadius,distance)/sub(c.clusterSearchRadius,c.falloffStartDistance)))),f(c.distanceFalloffPower)));});
 let sum=0;for(const w of weights)sum=add(sum,w);if(!(sum>0))throw Error('Native atmosphere has zero total weight');
 const result=new Array(authored.settings.length).fill(0),effect=new Array(authored.settings.length).fill(0),cameraOnly=(c.flags&1)!==0;
 ids.forEach((id,i)=>{const paletteIndex=bsp.clusters[id].atmosphere,setting=paletteIndex===-1?0:palette[paletteIndex]?.setting;if(setting>=0&&setting<result.length){const w=f(weights[i]/sum);result[setting]=add(result[setting],w);if(!cameraOnly)effect[setting]=add(effect[setting],w);else if(id===location.cluster)effect[setting]=1;}});
 return {weights:result,effectWeights:effect};
}
function atmosphereWeights(spatial,authored,point,location,gameMode){return atmosphereBlend(spatial,authored,point,location,gameMode).weights;}
function atmosphereEffectWeights(spatial,authored,point,location,gameMode){return atmosphereBlend(spatial,authored,point,location,gameMode).effectWeights;}

const api={leaf,locate,portalIntersects,portalDistance,nearbyClusters,atmosphereWeights,atmosphereEffectWeights,atmosphereBlend};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3Spatial=api;
})(typeof window!=='undefined'?window:globalThis);
