/* Native object illumination cache interpolation, halo3.dll 28be18/28bd80.
 * Probe selection and update scheduling remain caller-owned native inputs. */
(function(root){'use strict';
const directions=typeof module!=='undefined'&&module.exports?require('./halo3-shadows.js'):root.Halo3Shadows;
const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),div=(a,b)=>f(f(a)/f(b));
function valid(p){return p?.resolved===true&&p.sh?.length===3&&p.sh.every(c=>Array.isArray(c)&&c.length===9&&c.every(Number.isFinite))&&[p.direction,p.intensity].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))&&Number.isFinite(p.scalar1ec);}
function scheduleProbe(state,input){
 const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 if(![state?.lastProbeFrame,state?.lastUpdateFrame,input?.frame].every(v=>Number.isInteger(v)&&v>=-2147483648&&v<=2147483647)||![state.currentValid,state.targetValid,state.converged,input.allowStationaryRefresh].every(v=>typeof v==='boolean')||!vector(state.position)||!vector(input.position)||!vector(input.motion)||!Number.isFinite(input.radius)||!Number.isFinite(input.importance))throw Error('Native object cache scheduling inputs required');
 let age=(input.frame-state.lastProbeFrame)|0;
 if(age===0)return {skipped:true};
 const updateAge=(input.frame-state.lastUpdateFrame)|0,initial=!state.currentValid||!state.targetValid;
 if(age<0)age=1;
 const delta=input.position.map((v,i)=>sub(v,state.position[i]));
 const distance=f(Math.sqrt(add(add(mul(delta[1],delta[1]),mul(delta[0],delta[0])),mul(delta[2],delta[2]))));
 const missedUpdate=state.lastUpdateFrame===-1||updateAge>1;
 let query=false,forceSnap=false,converged=state.converged;
 if(initial){query=true;forceSnap=true;}
 else{
  const threshold=Math.max(f(.05),mul(Math.max(div(.2,Math.max(f(age),1)),f(.05)),input.radius));
  if(distance>threshold&&age>2)query=true;
  if(!missedUpdate&&!input.allowStationaryRefresh){
   const v=input.motion,speed=f(Math.sqrt(add(add(mul(v[0],v[0]),mul(v[1],v[1])),mul(v[2],v[2]))));
   if(speed<f(.0001)){query=false;converged=true;forceSnap=true;}
  }
 }
 const updateRequested=query;
 if(!initial&&query&&state.lastProbeFrame!==-1&&updateAge<2){
  const importance=f(input.importance),minimumAge=importance>400?2:importance>200?5:importance>100?8:importance>50?15:importance>10?45:60;
  query=age>minimumAge;
 }
 if(updateRequested&&missedUpdate)forceSnap=true;
 return {skipped:false,query,updateRequested,forceSnap,converged};
}
function updateAmounts(motion,radius,phase,controls){
 if(!Array.isArray(motion)||motion.length!==3||!motion.every(Number.isFinite)||![radius,phase,controls?.gameScale,controls?.secondaryScale].every(Number.isFinite)||![controls.gameScaleEnabled,controls.secondaryScaleEnabled].every(v=>typeof v==='boolean'))throw Error('Native object lighting motion/radius/time controls required');
 const speed=f(Math.sqrt(add(add(mul(motion[0],motion[0]),mul(motion[1],motion[1])),mul(motion[2],motion[2]))));
 const clamp=v=>Math.min(1,Math.max(0,v));
 const motionAmount=clamp(div(sub(speed,.15),29.85)),size=f(radius)>f(.0001)?f(radius):1;
 const scale=mul(controls.secondaryScaleEnabled?controls.secondaryScale:1,controls.gameScaleEnabled?controls.gameScale:1);
 const raw=Math.max(f(.08),mul(mul(clamp(div(motionAmount,size)),.2),scale));
 return {probe:clamp(raw),shadow:mul(raw,.1),phase:Math.min(1,add(phase,mul(raw,.5)))};
}
function advanceProbe(previous,target,amount){
 if(!valid(previous)||!valid(target)||!Number.isFinite(amount)||amount<0||amount>1)throw Error('Resolved native probe cache packets and blend amount required');
 const t=f(amount),oneMinus=sub(1,t),magnitude=c=>Math.max(f(.00001),f(Math.sqrt(c.reduce((s,v)=>add(s,mul(v,v)),0))));
 const oldLength=previous.sh.map(magnitude),newLength=target.sh.map(magnitude);
 const magnitudeBlend=(a,b)=>{const oldLog=f(Math.log(a)),newLog=f(Math.log(b));return f(Math.exp(Math.abs(sub(oldLog,newLog))<5?add(mul(oneMinus,oldLog),mul(newLog,t)):mul(add(newLog,oldLog),.5)));};
 const lengths=oldLength.map((v,i)=>magnitudeBlend(v,newLength[i]));
 const sh=previous.sh.map((c,i)=>c.map((v,j)=>mul(add(mul(div(target.sh[i][j],newLength[i]),t),mul(div(v,oldLength[i]),oneMinus)),lengths[i])));
 const intensity=previous.intensity.map((v,i)=>add(mul(v,oneMinus),mul(target.intensity[i],t)));
 const direction=directions.advanceDirection(previous.direction,target.direction,t);
 const scalar1ec=add(mul(target.scalar1ec,t),mul(previous.scalar1ec,oneMinus));
 let difference=0;for(let j=0;j<9;j++)for(let i=0;i<3;i++)difference=add(difference,Math.abs(sub(sh[i][j],target.sh[i][j])));
 for(let i=0;i<3;i++)difference=add(difference,Math.abs(sub(intensity[i],target.intensity[i])));
 for(let i=0;i<3;i++)difference=add(difference,Math.abs(sub(direction[i],target.direction[i])));
 const threshold=mul(add(add(newLength[1],newLength[0]),newLength[2]),.05);
 return {resolved:true,sh,intensity,direction,scalar1ec,converged:threshold>difference};
}
//28c2c4 normal-object probe cache lifecycle, including the projected-shadow
//direction pair (target cache+0x20, current cache+0x250). Sky state is separate.
//The producer callback is synchronous and must report native query acceptance
//and whether its packet permits interpolation (native packet byte1f0).
// 2779b0 record defaults at cache+0x454 (record+0x21c): location 0xffff,
// point/cube -1 for current and previous, blend (+0x460) 1.0.
function environmentDefaults(){return{bsp:-1,cluster:-1,point:-1,cube:-1,previousBsp:-1,previousCluster:-1,previousPoint:-1,previousCube:-1};}
// 2b6bc8: nearest cluster cubemap point (structure bsp cluster stride 0x118,
// +0x10c count, +0x110 16-byte {point3, scenario index, bitmap index @+0xe}).
// Retains the current point inside the same cluster unless the nearest point
// is closer than |p-current|^2*(1-0.1)^2 (0.1 = 80846b30). Returns null when
// unchanged. points(bsp,cluster) must return native cluster cubemaps or null.
function selectEnvironmentCube(env,location,position,points,hysteresis=f(.1)){
 if(!env||typeof points!=='function'||!Array.isArray(position)||position.length!==3||!position.every(Number.isFinite))throw Error('Native environment state, position and cluster cubemaps required');
 if(!location||!Number.isInteger(location.bsp)||location.bsp<0||location.bsp>254||!Number.isInteger(location.cluster)||location.cluster<0||location.cluster>255)return null;
 const p=position.map(f),d2=q=>add(add(mul(sub(p[1],q[1]),sub(p[1],q[1])),mul(sub(p[0],q[0]),sub(p[0],q[0]))),mul(sub(p[2],q[2]),sub(p[2],q[2])));
 let old=null;
 if(env.bsp!==-1&&env.point!==-1){const list=points(env.bsp,env.cluster);if(Array.isArray(list)&&env.point<list.length)old=list[env.point];}
 const list=points(location.bsp,location.cluster);if(!Array.isArray(list))throw Error('Native cluster cubemaps missing for BSP '+location.bsp+' cluster '+location.cluster);
 let best=-1,minimum=f(3.4028234663852886e38);
 list.forEach((q,i)=>{const d=d2(q.position);if(minimum>d){minimum=d;best=i;}});
 if(best<0)return null;
 let change=true;
 if(old&&env.bsp===location.bsp&&env.cluster===location.cluster){const k=sub(1,hysteresis);change=mul(d2(old.position),mul(k,k))>minimum;}
 if(!change)return null;
 const next={...env,previousBsp:env.bsp,previousCluster:env.cluster,previousPoint:env.point,previousCube:env.cube,bsp:location.bsp,cluster:location.cluster,point:best,cube:list[best].bitmap};
 let blend=0;if(!old){next.previousBsp=next.bsp;next.previousCluster=next.cluster;next.previousPoint=next.point;next.previousCube=next.cube;blend=1;}
 return{environment:next,blend};
}
function updateProbeCache(state,input,produce){
 if(typeof produce!=='function'||!Number.isFinite(state.phase))throw Error('Native probe producer and cache phase required');
 const decision=scheduleProbe(state,input),next={...state,lastUpdateFrame:input.frame};
 // The cache "phase" is the dynamic_environment_blend at +0x460. A record
 // first seen with environment tracking starts from the 2779b0 defaults.
 if(input.environment&&!next.environment){next.environment=environmentDefaults();next.phase=1;}
 if(decision.skipped)return next;
 next.converged=decision.converged;let forceSnap=decision.forceSnap;
 // 28c67b-28c6b6: only on a query, and only after the previous blend reached 1.
 if(decision.query&&input.environment&&next.phase>=1){
  const selected=selectEnvironmentCube(next.environment,input.environment.location,input.position,input.environment.points);
  if(selected){next.environment=selected.environment;next.phase=selected.blend;}
 }
 if(decision.query){
  next.lastProbeFrame=input.frame;
  const result=produce({currentValid:state.currentValid,position:input.position});
  if(typeof result?.accepted!=='boolean')throw Error('Native probe query acceptance required');
  if(result.probe)next.target=result.probe;
  if(result.accepted){
   if(!valid(next.target)||typeof result.canInterpolate!=='boolean')throw Error('Accepted native probe packet and interpolation flag required');
   next.targetValid=true;next.position=input.position.map(f);next.converged=false;
   forceSnap||=!result.canInterpolate;
   // 28c6f5-28c77c: cache+0x20 target shadow direction = normalized negated
   // accepted probe direction (+0x200); length < .01 uses (0,0,-1).
   next.shadowTarget=directions.targetDirection(next.target);
  }
 }
 if((decision.updateRequested&&next.targetValid)||!next.converged){
  if(!valid(next.target))throw Error('Native target cache contents required before probe update');
  // 28c8fa snap copies target direction+packet to current (+0x250/+0x25c).
  if(!next.currentValid||forceSnap){next.current=structuredClone(next.target);next.converged=true;if(next.shadowTarget)next.shadowCurrent=next.shadowTarget.slice();}
  else{
   const amounts=updateAmounts(input.motion,input.radius,next.phase,input.timeControls),blended=advanceProbe(next.current,next.target,amounts.probe);
   next.current={...next.current,...blended};next.converged=blended.converged;next.phase=amounts.phase;
   // 28c8de-28c8f0: 28ca54 rotates current toward target by raw*0.1 (80846b30).
   if(next.shadowTarget)next.shadowCurrent=next.shadowCurrent?directions.advanceDirection(next.shadowCurrent,next.shadowTarget,amounts.shadow):next.shadowTarget.slice();
  }
  next.currentValid=true;
 }else next.phase=Math.min(1,add(next.phase,1));
 // 28c9e4-28ca25 runs after both branches: z=-|z|, at most -0.1, no renormalize.
 if(next.shadowCurrent)next.shadowCurrent=directions.constrainCachedDirection(next.shadowCurrent);
 return next;
}
function changeColorQueries(colors){if(!Array.isArray(colors)||colors.length!==4||colors.some(c=>c!==null&&(!Array.isArray(c)||c.length!==3||!c.every(Number.isFinite))))throw Error('Four resolved native change-color queries required');}
//28b960 packs a 3466a8 colour: trunc(c*255.0f) per channel (80847428, cvttss2si,
//out of range 0x80000000), (r<<8|g)<<8|b, alpha byte forced to 0xff.
function packChangeColor(color){const integer=x=>{const value=mul(x,255);return value>=2147483648||value< -2147483648?-2147483648:Math.trunc(value);};const [r,g,b]=color.map(integer);return (((r<<8|g)<<8|b)|0xff000000)>>>0;}
//288f7f: ((v>>16)&255,(v>>8)&255,v&255)*(1/255.0f) (80846994); 288c0d sets w=1.
function unpackChangeColor(packed){if(!Number.isInteger(packed)||packed<0||packed>0xffffffff)throw Error('Packed native change color required');const scale=f(1/255);return [packed>>>16&255,packed>>>8&255,packed&255].map(v=>mul(v,scale));}
//The four constants one object's shader receives. A present query round-trips
//the 8-bit packing. An absent one (null: 3466a8 false, slot >= the object's
//change-color count) is never written after the 2779b0 memset of
//cache+0x238..0x48f at 28bc9c (every new reservation, eviction included), so it
//is 0: black, not white.
function shaderChangeColors(colors){changeColorQueries(colors);return colors.map(c=>c===null?[0,0,0]:unpackChangeColor(packChangeColor(c)));}
const api={advanceProbe,scheduleProbe,updateAmounts,updateProbeCache,environmentDefaults,selectEnvironmentCube,packChangeColor,unpackChangeColor,shaderChangeColors};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ObjectLighting=api;
})(typeof window!=='undefined'?window:globalThis);
