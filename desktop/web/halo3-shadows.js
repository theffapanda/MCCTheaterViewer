/* Native projected-shadow setup, halo3.dll 29dd68 / 29e848.
 * Inputs must come from resolved native object/light state. These helpers do
 * not choose a replacement light or enable an approximate shadow renderer. */
(function(root){'use strict';
const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b));
function vector(v){return Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);}
function expandProjectionBounds(bounds,origin,direction,sphere){
 if(!vector(origin)||!vector(direction)||!vector(sphere?.center)||!Number.isFinite(sphere.radius)||sphere.radius<0||!Number.isFinite(bounds?.radial)||!Number.isFinite(bounds?.axial))throw Error('Resolved native shadow bounds inputs required');
 const delta=sphere.center.map((v,i)=>sub(v,origin[i]));
 const dot=add(add(mul(direction[0],delta[0]),mul(direction[1],delta[1])),mul(direction[2],delta[2]));
 const axial=direction.map(v=>mul(v,dot)),radial=delta.map((v,i)=>sub(v,axial[i]));
 const length=v=>f(Math.sqrt(add(add(mul(v[0],v[0]),mul(v[1],v[1])),mul(v[2],v[2]))));
 return {radial:Math.max(f(bounds.radial),add(length(radial),sphere.radius)),axial:Math.max(f(bounds.axial),add(length(axial),sphere.radius))};
}
function projectionTarget(projectedScale,baseResolution,{specialMode,forceHigh}={}){
 if(!Number.isFinite(projectedScale)||!Number.isInteger(baseResolution)||baseResolution<0||baseResolution>2147483647||typeof specialMode!=='boolean'||typeof forceHigh!=='boolean')throw Error('Explicit native shadow projection controls required');
 const scale=f(projectedScale),product=mul(f(baseResolution),scale);
 // CVTTSS2SI returns INT_MIN for a value outside its signed 32-bit range.
 const truncated=product>=2147483648||product< -2147483648?-2147483648:Math.trunc(product);
 return {size:Math.min(512,Math.max(16,truncated)),resourceSelector:specialMode||forceHigh?78:scale>=1?77:scale<=f(.18)?76:79};
}
// 28c6f5-28c77c: the resolved probe direction is negated before becoming
// the cache's target shadow direction. The cache may blend toward this target.
function targetDirection(probe){
 if(probe?.resolved!==true||!vector(probe.direction))throw Error('Resolved native object illumination required');
 const v=probe.direction.map(x=>f(-f(x))),length=f(Math.sqrt(add(add(mul(v[0],v[0]),mul(v[1],v[1])),mul(v[2],v[2]))));
 if(length<f(.01))return [0,0,-1];
 const inverse=f(1/length);return v.map(x=>mul(x,inverse));
}
// 28c9e4-28ca25: apply after cache interpolation, not to its target before
// interpolation. Native code does not renormalize after enforcing this Z.
function constrainCachedDirection(direction){
 if(!vector(direction))throw Error('Native cached shadow direction required');
 return [f(direction[0]),f(direction[1]),Math.min(f(-Math.abs(f(direction[2]))),f(-.1))];
}
// 28ca54: rotate toward the new direction and approach its magnitude.
// Near parallel/opposed or tiny vectors use bounded component updates instead.
// Caller supplies the engine's update amount; this is not a wall-clock lerp.
function advanceDirection(previous,target,amount){
 if(!vector(previous)||!vector(target)||!Number.isFinite(amount)||amount<0)throw Error('Native shadow direction state and update amount required');
 const a=previous.map(f),b=target.map(f),step=f(amount),epsilon=f(.0001);
 const length=v=>f(Math.sqrt(add(add(mul(v[0],v[0]),mul(v[1],v[1])),mul(v[2],v[2]))));
 const la=Math.min(10,Math.max(epsilon,length(a))),lb=Math.min(10,Math.max(epsilon,length(b)));
 const an=a.map(v=>mul(v,f(1/la))),bn=b.map(v=>mul(v,f(1/lb)));
 const dot=add(add(mul(bn[1],an[1]),mul(bn[0],an[0])),mul(bn[2],an[2]));
 const clampDelta=v=>Math.min(step,Math.max(f(-step),v));
 if(Math.abs(dot)>=f(.9999)||la<=epsilon||lb<=epsilon)return a.map((v,i)=>add(v,clampDelta(sub(b[i],v))));
 const angle=mul(f(Math.acos(Math.min(1,Math.max(-1,dot)))),step);
 let axis=[sub(mul(bn[2],an[1]),mul(bn[1],an[2])),sub(mul(bn[0],an[2]),mul(bn[2],an[0])),sub(mul(bn[1],an[0]),mul(bn[0],an[1]))];
 const axisLength=length(axis);if(axisLength>=epsilon)axis=axis.map(v=>mul(v,f(1/axisLength)));
 const cosine=f(Math.cos(angle)),sine=f(Math.sin(angle));
 const along=mul(add(add(mul(axis[0],an[0]),mul(axis[1],an[1])),mul(axis[2],an[2])),sub(1,cosine));
 const rotated=[
  sub(add(mul(axis[0],along),mul(an[0],cosine)),mul(sub(mul(axis[2],an[1]),mul(an[2],axis[1])),sine)),
  sub(add(mul(along,axis[1]),mul(an[1],cosine)),mul(sub(mul(axis[0],an[2]),mul(an[0],axis[2])),sine)),
  sub(add(mul(along,axis[2]),mul(an[2],cosine)),mul(sub(mul(an[0],axis[1]),mul(axis[0],an[1])),sine))
 ];
 const magnitude=add(la,clampDelta(sub(lb,la)));return rotated.map(v=>mul(v,magnitude));
}
const api={expandProjectionBounds,projectionTarget,targetDirection,constrainCachedDirection,advanceDirection};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3Shadows=api;
})(typeof window!=='undefined'?window:globalThis);
