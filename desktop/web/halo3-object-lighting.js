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
//346b4c indexes the native object table by the datum's low16 bits, then follows
//parent+0x10 until -1. Preserve full datums for cache identity/salt comparison.
function rootObject(datum,objects){
 if(!Number.isInteger(datum)||datum< -2147483648||datum>2147483647||!objects)throw Error('Native object datum and indexed table required');
 const visited=new Set();let current=datum;
 while(current!==-1){if(visited.has(current))throw Error('Cyclic native object parent chain');visited.add(current);const object=objects[current&65535];if(!object||!Number.isInteger(object.parent)||object.parent< -2147483648||object.parent>2147483647)throw Error('Native parent object record missing');if(object.parent===-1)return current;current=object.parent;}
 return -1;
}
//28b747: copy inherited target/current lighting records, not cache identity,
//timestamps or the other child-owned fields in the0x4d8-byte native cache.
function inheritCache(source,target){
 if(!(source instanceof Uint8Array)||!(target instanceof Uint8Array)||source.length!==0x4d8||target.length!==0x4d8)throw Error('Complete native parent/child lighting caches required');
 const result=target.slice();for(const offset of [0x250,0x20])result.set(source.subarray(offset,offset+0x218),offset);return result;
}
function cachedDatum(objectDatum,mapping,records){
 if(!Number.isInteger(objectDatum)||!mapping||!records)throw Error('Native cache mapping required');
 const datum=mapping[objectDatum&65535];if(!Number.isInteger(datum))throw Error('Native cache slot mapping missing');
 if(datum===-1)return -1;const record=records[datum&65535];if(!record)throw Error('Mapped native cache record missing');
 return record.objectDatum===objectDatum?datum:-1;
}
//28bbb5: supplied order must be the native data-array iterator order after its
//randomized starting position. Negative ages become1000; first >1000 wins.
function evictionCandidate(orderedRecords,frame){
 if(!Array.isArray(orderedRecords)||!Number.isInteger(frame))throw Error('Native cache iteration and frame required');
 let best=-2147483648,result=-1;
 for(const record of orderedRecords){if(!Number.isInteger(record.datum)||!Number.isInteger(record.lastUpdateFrame))throw Error('Native cache age/identity missing');const delta=(frame-record.lastUpdateFrame)|0,age=delta<0?1000:delta;if(age>best){result=record.datum;if(age>1000)break;best=age;}}
 return result;
}
function dataArray(state){
 if(!state||![state.capacity,state.stride,state.firstFree,state.highWater,state.activeCount,state.nextSalt].every(Number.isInteger)||state.capacity<0||state.capacity>65535||state.stride!==0x4d8||state.highWater<0||state.highWater>state.capacity||state.firstFree<0||state.firstFree>state.highWater||state.nextSalt<0||state.nextSalt>65535||!(state.occupancy instanceof Uint32Array)||state.occupancy.length<Math.ceil(state.capacity/32)||!(state.records instanceof Uint8Array)||state.records.length!==state.capacity*state.stride)throw Error('Original native lighting data-array state required');
 return new DataView(state.records.buffer,state.records.byteOffset,state.records.byteLength);
}
function nextCacheDatum(state,previous){
 const view=dataArray(state);if(!Number.isInteger(previous))throw Error('Native iterator datum required');
 for(let index=(previous+1)&65535;index<state.highWater;index++)if(state.occupancy[index>>>5]&(1<<(index&31)))return (view.getUint16(index*state.stride,true)<<16)|index;
 return -1;
}
function allocateCacheDatum(state){
 const view=dataArray(state);let index=state.firstFree;
 while(index<state.highWater&&(state.occupancy[index>>>5]&(1<<(index&31))))index++;
 if(index>=state.highWater){if(state.highWater>=state.capacity)return -1;index=state.highWater;}
 state.occupancy[index>>>5]=(state.occupancy[index>>>5]|(1<<(index&31)))>>>0;state.activeCount++;state.firstFree=index+1;state.highWater=Math.max(state.highWater,index+1);
 state.records.fill(0,index*state.stride,(index+1)*state.stride);const salt=state.nextSalt===65535?32768:state.nextSalt;state.nextSalt=(salt+1)&65535;view.setUint16(index*state.stride,salt,true);return (salt<<16)|index;
}
//28bac4 allocation plus native randomized forward scan. Initialization and
//old-owner destruction follow this decision and remain separate operations.
function acquireCacheSlot(state,frame,randomState){
 const allocated=allocateCacheDatum(state);if(allocated!==-1)return {datum:allocated,allocated:true,randomState};
 if(!Number.isInteger(frame)||!Number.isInteger(randomState))throw Error('Native cache frame and random state required');
 const seed=(Math.imul(randomState,0x19660d)+0x3c6ef35f)>>>0,start=Math.trunc(mul(mul(f(seed>>>16),f(1/65535)),f(state.capacity-32))),view=dataArray(state),ordered=[];
 for(let datum=nextCacheDatum(state,start);datum!==-1;datum=nextCacheDatum(state,datum))ordered.push({datum,lastUpdateFrame:view.getInt32((datum&65535)*state.stride+0x10,true)});
 return {datum:evictionCandidate(ordered,frame),allocated:false,randomState:seed};
}
//34be10's reserve/write/publish order. JS owner is synchronous; this does not
//pretend to emulate engine thread scheduling or consume the command queue.
function enqueueCommand(queue,objectDatum,kind,value){
 if(!queue||!Number.isInteger(queue.count)||queue.count<0||!(queue.ready instanceof Uint32Array)||!(queue.commands instanceof Uint8Array)||queue.count>=queue.ready.length*32||(queue.count+1)*8>queue.commands.length||!Number.isInteger(objectDatum)||![kind,value].every(v=>Number.isInteger(v)&&v>=0&&v<=65535))throw Error('Native lighting command queue and fields required');
 const index=queue.count++,word=index>>>5,bit=1<<(index&31);queue.ready[word]=(queue.ready[word]&~bit)>>>0;
 const view=new DataView(queue.commands.buffer,queue.commands.byteOffset+index*8,8);view.setInt32(0,objectDatum,true);view.setUint16(4,kind,true);view.setUint16(6,value,true);queue.ready[word]=(queue.ready[word]|bit)>>>0;return index;
}
function reserveObjectCache(state,mapping,objectDatum,{frame,randomState,deferredCommands,queue}){
 const view=dataArray(state),records=[];for(let i=0;i<state.highWater;i++)records[i]={objectDatum:view.getInt32(i*state.stride+8,true)};
 const hit=cachedDatum(objectDatum,mapping,records);if(hit!==-1)return {datum:hit,hit:true,needsInitialization:false,randomState};
 if(typeof deferredCommands!=='boolean')throw Error('Native deferred-command mode required');
 const result=acquireCacheSlot(state,frame,randomState);if(result.datum===-1)return {...result,hit:false,needsInitialization:false};
 if(!result.allocated){const previous=view.getInt32((result.datum&65535)*state.stride+8,true);if(previous!==-1){if(deferredCommands)enqueueCommand(queue,previous,0,0);else mapping[previous&65535]=-1;}}
 // Native28bc9c initialization must finish before publishing mapping[object].
 return {...result,hit:false,needsInitialization:true};
}
function initializeCacheRecord(record,objectDatum,{observerDefaults,callbackAddress,permutations}){
 if(!(record instanceof Uint8Array)||record.length!==0x4d8||!(observerDefaults instanceof Uint8Array)||observerDefaults.length!==0x258||!(permutations instanceof Uint8Array)||permutations.length>16||typeof callbackAddress!=='bigint'||callbackAddress<0n||callbackAddress>0xffffffffffffffffn||!Number.isInteger(objectDatum))throw Error('Native observer defaults, callback identity and permutation bytes required');
 const result=record.slice(),view=new DataView(result.buffer,result.byteOffset,result.byteLength);
 view.setUint16(2,0,true);view.setInt32(8,objectDatum,true);view.setInt32(12,-1,true);view.setInt32(16,-1,true);
 result.set(observerDefaults,0x238);view.setBigUint64(0x240,callbackAddress,true);view.setInt32(0x238,objectDatum,true);view.setFloat32(0x230,1,true);
 for(let offset=0x224;offset<=0x22e;offset+=2)view.setUint16(offset,65535,true);
 result[0x490]=255;for(const offset of [0x491,0x4a1,0x4b1,0x4c1])result.set(permutations,offset);return result;
}
function initializeReservedCache(state,mapping,reservation,objectDatum,inputs){
 dataArray(state);if(reservation?.needsInitialization!==true||!Number.isInteger(reservation.datum)||reservation.datum===-1||!inputs)throw Error('Native reserved cache and change-color initializer required');
 const initializeColors=inputs.initializeColors??((datum,force,record)=>{if(inputs.colorState?.deferredCommands===true)enqueueCommand(inputs.colorState.queue,datum,2,force?1:0);else if(inputs.colorState?.deferredCommands===false)writeChangeColors(record,inputs.colorState.colors);else throw Error('Native change-color thread mode required');});
 const index=reservation.datum&65535;if(index>=state.highWater)throw Error('Native reserved slot outside active data array');
 const start=index*state.stride,initialized=initializeCacheRecord(state.records.subarray(start,start+state.stride),objectDatum,inputs);state.records.set(initialized,start);
 mapping[objectDatum&65535]=reservation.datum;initializeColors(objectDatum,true,state.records.subarray(start,start+state.stride));return reservation.datum;
}
function changeColorQueries(colors){if(!Array.isArray(colors)||colors.length!==4||colors.some(c=>c!==null&&(!Array.isArray(c)||c.length!==3||!c.every(Number.isFinite))))throw Error('Four resolved native change-color queries required');}
//28b960 packs a 3466a8 colour: trunc(c*255.0f) per channel (80847428, cvttss2si,
//out of range 0x80000000), (r<<8|g)<<8|b, alpha byte forced to 0xff.
function packChangeColor(color){const integer=x=>{const value=mul(x,255);return value>=2147483648||value< -2147483648?-2147483648:Math.trunc(value);};const [r,g,b]=color.map(integer);return (((r<<8|g)<<8|b)|0xff000000)>>>0;}
//288f7f: ((v>>16)&255,(v>>8)&255,v&255)*(1/255.0f) (80846994); 288c0d sets w=1.
function unpackChangeColor(packed){if(!Number.isInteger(packed)||packed<0||packed>0xffffffff)throw Error('Packed native change color required');const scale=f(1/255);return [packed>>>16&255,packed>>>8&255,packed&255].map(v=>mul(v,scale));}
function writeChangeColors(record,colors){
 if(!(record instanceof Uint8Array)||record.length!==0x4d8)throw Error('Four resolved native change-color queries required');changeColorQueries(colors);
 const view=new DataView(record.buffer,record.byteOffset,record.byteLength);record[0x478]=0;
 colors.forEach((color,i)=>{if(color===null)return;view.setUint32(0x468+i*4,packChangeColor(color),true);record[0x478]++;});
}
//288b68 render_method_extern 15-18 (change color primary..quaternary): object
//draws reach 28ad0c with cache+0x238 ([entry+0x40], 295bf0/2b5548), which copies
//cache+0x468..0x477 to 180a7ac10 whatever the count byte (+0x478) says; 288f8e
//reads 180a7abd4+4*extern. Quinary (19) is (1,1,1,1) at 289045.
function changeColorExtern(record,extern){
 if(!(record instanceof Uint8Array)||record.length!==0x4d8||!Number.isInteger(extern)||extern<15||extern>19)throw Error('Native lighting cache and change-color extern 15-19 required');
 if(extern===19)return [1,1,1,1];
 return [...unpackChangeColor(new DataView(record.buffer,record.byteOffset,record.byteLength).getUint32(0x468+(extern-15)*4,true)),1];
}
//The four constants one object's shader receives. A present query round-trips
//the 8-bit packing. An absent one (null: 3466a8 false, slot >= the object's
//change-color count) is never written after the 2779b0 memset of
//cache+0x238..0x48f at 28bc9c (every new reservation, eviction included), so it
//is 0: black, not white. Same as writeChangeColors on a fresh record + extern.
function shaderChangeColors(colors){changeColorQueries(colors);return colors.map(c=>c===null?[0,0,0]:unpackChangeColor(packChangeColor(c)));}
function ensureObjectCache(state,mapping,objectDatum,controls){
 const reservation=reserveObjectCache(state,mapping,objectDatum,controls);
 if(reservation.needsInitialization){if(controls.initialization?.objectData)initializeCacheFromObject(state,mapping,reservation,objectDatum,controls.initialization.objectData,controls.initialization);else initializeReservedCache(state,mapping,reservation,objectDatum,controls.initialization);}
 return {...reservation,needsInitialization:false};
}
function dispatchCommand(command,{objectExists,deferredCommands,mapping,queue,refresh,colors}){
 if(!command||![command.objectDatum,command.kind,command.value].every(Number.isInteger)||typeof objectExists!=='function'||typeof deferredCommands!=='boolean')throw Error('Native command dispatch state required');
 if(!objectExists(command.objectDatum))return;
 if(command.kind===0){if(deferredCommands)enqueueCommand(queue,command.objectDatum,0,0);else{if(!mapping)throw Error('Native cache mapping required');mapping[command.objectDatum&65535]=-1;}}
 else if(command.kind===1){if(typeof refresh!=='function')throw Error('Native cache refresh producer required');refresh(command.objectDatum);}
 else if(command.kind===2){if(typeof colors!=='function')throw Error('Native change-color producer required');colors(command.objectDatum,command.value!==0);}
}
function commandQueue(queue){
 if(!queue||!Number.isInteger(queue.count)||queue.count<0||queue.count>2048||!(queue.ready instanceof Uint32Array)||queue.ready.length!==64||!(queue.commands instanceof Uint8Array)||queue.commands.length!==2048*8)throw Error('Complete native command queue required');
 return new DataView(queue.commands.buffer,queue.commands.byteOffset,queue.commands.byteLength);
}
function gatherCommands(destination,source){
 commandQueue(destination);const view=commandQueue(source),count=source.count;let dropped=0;
 for(let index=0;index<count;index++)if(source.ready[index>>>5]&(1<<(index&31))){if(destination.count+1>=2048){dropped++;continue;}enqueueCommand(destination,view.getInt32(index*8,true),view.getUint16(index*8+4,true),view.getUint16(index*8+6,true));}
 return dropped;
}
function exchangeCommands(threadQueue,snapshot){
 commandQueue(threadQueue);commandQueue(snapshot);const originalCount=snapshot.count;
 const outwardDropped=gatherCommands(snapshot,threadQueue);threadQueue.count=0;threadQueue.ready.fill(0);const inwardDropped=gatherCommands(threadQueue,snapshot);snapshot.count=originalCount;return {outwardDropped,inwardDropped};
}
function flushCommands(queue,{mode,dispatch,processOtherQueues}){
 const view=commandQueue(queue);if(!Number.isInteger(mode)||typeof dispatch!=='function'||typeof processOtherQueues!=='function')throw Error('Native frame command mode and subsystem barrier callbacks required');
 if(mode!==1){const count=queue.count;for(let i=0;i<count;i++)if(queue.ready[i>>>5]&(1<<(i&31)))dispatch({objectDatum:view.getInt32(i*8,true),kind:view.getUint16(i*8+4,true),value:view.getUint16(i*8+6,true)});processOtherQueues();}
 queue.count=0;queue.ready.fill(0);
}
function objectSlot({records,stride,highWater},datum,typeMask){
 if(!(records instanceof Uint8Array)||!Number.isInteger(stride)||stride<24||!Number.isInteger(highWater)||highWater<0||highWater>65536||highWater*stride>records.length||!Number.isInteger(datum)||!Number.isInteger(typeMask))throw Error('Original object data-array records and lookup controls required');
 datum|=0;if(datum===-1)return -1;const index=datum&65535;if(index>=highWater)return -1;
 const offset=index*stride,view=new DataView(records.buffer,records.byteOffset,records.byteLength),salt=view.getInt16(offset,true);
 if(salt===0||salt!==(datum>>16)||!((typeMask>>>0)&(1<<(records[offset+3]&31))))return -1;
 return index;
}
function objectDataFromTable(table,datum,typeMask,readObject){
 const index=objectSlot(table,datum,typeMask);if(index===-1)return null;
 const pointer=new DataView(table.records.buffer,table.records.byteOffset,table.records.byteLength).getBigUint64(index*table.stride+16,true);
 if(pointer===0n)return null;if(typeof readObject!=='function')throw Error('Frame-aligned native object reader required');
 const data=readObject(pointer);runtimeObject(data);return data;
}
function runtimeObject(data){if(!(data instanceof Uint8Array)||data.length<0x14a)throw Error('Native variable-sized object record required');return new DataView(data.buffer,data.byteOffset,data.byteLength);}
function permutationInputs(data){
 const view=runtimeObject(data),count=Math.trunc((view.getInt16(0x13a,true)-((view.getUint32(4,true)&0x800)?32:0))/10),offset=view.getInt16(0x13c,true)+count*8;
 if(count<0||count>16||offset<0||offset+count>data.length)throw Error('Native permutation block outside object data');
 return {count,offset,bytes:data.slice(offset,offset+count)};
}
function changeColorInput(data,index){
 const view=runtimeObject(data);if(!Number.isInteger(index))throw Error('Native change-color index required');if(index===0)return {present:false,color:[1,1,1]};
 const size=view.getInt16(0x146,true);if(size<0)throw Error('Malformed native color block');const count=Math.trunc(size/24);if(index<1||index>count)return {present:false,color:null};
 const offset=view.getInt16(0x148,true)+(count+index-1)*12;if(offset<0||offset+12>data.length)throw Error('Native color block outside object data');return {present:true,color:[0,4,8].map(i=>view.getFloat32(offset+i,true))};
}
function initializeCacheFromObject(state,mapping,reservation,objectDatum,data,inputs){
 const permutations=permutationInputs(data).bytes,colors=[1,2,3,4].map(index=>{const result=changeColorInput(data,index);return result.present?result.color:null;});
 return initializeReservedCache(state,mapping,reservation,objectDatum,{...inputs,permutations,colorState:{...inputs.colorState,colors}});
}
function updateObjectColors(state,mapping,objectDatum,{deferredCommands,queue,force,objectData,definitionFlags,objectTable,readObject}){
 if(typeof deferredCommands!=='boolean'||typeof force!=='boolean')throw Error('Native change-color dispatch controls required');
 if(deferredCommands){enqueueCommand(queue,objectDatum,2,force?1:0);return;}
 if(objectTable)objectData=objectDataFromTable(objectTable,objectDatum,-1,readObject);
 if(objectData===null)return;
 if(!(mapping instanceof Int32Array))throw Error('Native object cache mapping required');
 const datum=mapping[objectDatum&65535];if(datum===-1)return;
 if(!force){if(!Number.isInteger(definitionFlags))throw Error('Original object definition flags required');if(!(definitionFlags&1))return;}
 dataArray(state);const index=datum&65535;if(index>=state.capacity)throw Error('Native color cache index outside storage');
 const colors=[1,2,3,4].map(i=>{const value=changeColorInput(objectData,i);return value.present?value.color:null;});
 writeChangeColors(state.records.subarray(index*state.stride,(index+1)*state.stride),colors);
}
function refreshObjectCache(state,mapping,objectDatum,controls){
 if(state===null){enqueueCommand(controls.queue,objectDatum,1,0);return null;}
 const result=ensureObjectCache(state,mapping,objectDatum,controls);if(result.datum!==-1)state.records[(result.datum&65535)*state.stride+2]=0;return result;
}
const api={advanceProbe,scheduleProbe,updateAmounts,updateProbeCache,environmentDefaults,selectEnvironmentCube,rootObject,inheritCache,cachedDatum,evictionCandidate,nextCacheDatum,allocateCacheDatum,acquireCacheSlot,enqueueCommand,reserveObjectCache,initializeCacheRecord,initializeReservedCache,writeChangeColors,packChangeColor,unpackChangeColor,changeColorExtern,shaderChangeColors,ensureObjectCache,dispatchCommand,gatherCommands,exchangeCommands,flushCommands,permutationInputs,changeColorInput,initializeCacheFromObject,refreshObjectCache,updateObjectColors,objectSlot,objectDataFromTable};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ObjectLighting=api;
})(typeof window!=='undefined'?window:globalThis);
