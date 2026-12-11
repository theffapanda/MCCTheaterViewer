import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {updateModelWorld} from './model-world-matrices.js';
const graphVariantMemo=new WeakMap();
export class VehicleSeats {
 constructor(data,eliteData=null){
  if(data?.schema!=='halo3-authored-seat-animations/v1'||!data.source.defaultModel.exactChecksumMatch)throw Error('Certified seat animation source required');
  this.data=data;this.evaluator=new NativeBodyEvaluator(data.graph,data.resources);
  this.defaults={nodes:data.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:data.defaults.map(d=>({p:new T.Vector3(d.Translation.X,d.Translation.Y,d.Translation.Z),q:new T.Quaternion(d.Rotation.X,d.Rotation.Y,d.Rotation.Z,d.Rotation.W),s:d.Scale}))};
  // The Spartan body: the map's masterchief graph. The Elite body (11-27): the map's own Elite graph with its seat modes'
  // decoded clips (build-elite-seat-assets.cjs), evaluated exactly like the Spartan's. Before, one sampled Elite clip existed
  // (the Shrine Mongoose driver) and every other seated Elite fell back to the capsule.
  this.spartan={data,evaluator:this.evaluator,defaults:this.defaults};this.elite=null;
  if(eliteData){
   if(eliteData.schema!=='halo3-elite-seat-animations/v1'||eliteData.mapSha256!==data.mapSha256||!Array.isArray(eliteData.graph?.SkeletonNodes)||!eliteData.graph.SkeletonNodes.length||
    !Array.isArray(eliteData.graph.Modes)||!Array.isArray(eliteData.defaults)||eliteData.defaults.length!==eliteData.graph.SkeletonNodes.length||
    eliteData.defaults.some((d,i)=>d.Name!==eliteData.graph.SkeletonNodes[i].Name))throw Error('Elite seat source identity mismatch');
   this.elite={data:eliteData,evaluator:new NativeBodyEvaluator(eliteData.graph,eliteData.resources),
    defaults:{nodes:eliteData.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:eliteData.defaults.map(d=>({p:new T.Vector3(d.Translation.X,d.Translation.Y,d.Translation.Z),q:new T.Quaternion(d.Rotation.X,d.Rotation.Y,d.Rotation.Z,d.Rotation.W),s:d.Scale}))}};
  }
 }
 body(actor){return actor.rigVariant==='elite'?this.elite:this.spartan;}
 supportStatus(actor,sample){
  const seat=sample?.vehicleSeat;
  if(!seat)return {supported:false,reason:'recorded-seat-unavailable'};
  const elite=actor.rigVariant==='elite',body=this.body(actor);
  if(!body)return {supported:false,reason:'map-elite-seat-clip-unavailable'};
  const route=this.route(seat,body,sample?.riderWeapon??null),resource=body.data.resources[route?.Animation];
  if(!resource||resource.animationType!=='Base')return {supported:false,reason:elite?'map-elite-seat-clip-unavailable':'map-seat-clip-unavailable'};
  const bones=actor.rig?.data?.bones;
  if(!bones||bones.length!==body.defaults.nodes.length||bones.some((bone,i)=>bone.name!==body.defaults.nodes[i].name||bone.parent!==body.defaults.nodes[i].parent))
   return {supported:false,reason:elite?'elite-seat-skeleton-mismatch':'spartan-seat-skeleton-mismatch'};
  return {supported:true,reason:null};
 }
 supports(actor,sample){return this.supportStatus(actor,sample).supported;}
 // The seat mode's playback clip in the unit's own graph: idle, else enter (class 'any', type 'any').
 //  rider: {weaponClass, weaponType} of the rider's held weapon (its animation profile labels), or null. The idle is looked up
 //  the way the graph resolves a route (native-graph-routes.js 26F250, within the seat mode): class + type, class + any,
 //  any + type, any + any. 11-28: the Elite Warthog passenger has idles only under weapon classes (unarmed, rifle, pistol,
 //  sword, ...); without the rider's class it kept the enter clip's last frame. The Spartan assets carry class idles for passenger
 //  seats too (warthog_p, mongoose_p, hornet_p: there the class idle now wins over the class 'any' one, as in the graph). A
 //  class idle whose clip is not decoded is passed over.
 route(seat,body=this.spartan,rider=null){
  const mode=body.data.graph.Modes.find(m=>m.Name===seat.label),actions=mode?.WeaponClass.find(c=>c.Label==='any')?.WeaponType.find(t=>t.Label==='any')?.Set.Actions;
  const idleAt=(c,t)=>mode?.WeaponClass.find(x=>x.Label===c)?.WeaponType.find(x=>x.Label===t)?.Set.Actions.find(a=>a.Label==='idle'&&a.GraphIndex===-1)??null;
  const rc=rider?.weaponClass||null,rt=rider?.weaponType||null;
  if(rc){const tried=new Set();for(const [c,t] of [[rc,rt??'any'],[rc,'any'],['any',rt??'any'],['any','any']]){const k=c+'|'+t;if(tried.has(k))continue;tried.add(k);const idle=idleAt(c,t),r=idle&&body.data.resources[idle.Animation];if(r?.animationType==='Base'&&r.frames>0)return idle;}}
  const idle=actions?.find(a=>a.Label==='idle'&&a.GraphIndex===-1);if(idle)return idle;
  // No class-'any' idle and none for the rider's class: the ONE weapon class with a type-'any' idle, when only one has it (the
  // Elite Warthog gunner's 'fixed', the turret's class); a seat with several class idles and no rider class keeps the enter clip's
  // last frame (only the Elite gunner seats have one sole class).
  if(body===this.elite){
   const sole=(mode?.WeaponClass??[]).filter(c=>c.Label!=='any').map(c=>c.WeaponType.find(t=>t.Label==='any')?.Set.Actions.find(a=>a.Label==='idle'&&a.GraphIndex===-1)).filter(Boolean);
   if(sole.length===1)return sole[0];
  }
  return actions?.find(a=>a.Label==='enter'&&a.GraphIndex===-1);
 }
 spartanRoute(seat){return this.route(seat,this.spartan);}
 // Map-graph clip names for one seat mode and action label, split into the
 // weapon class/type segments between mode and action ('' or 'any' = any).
 graphVariants(mode,label,body=this.spartan){
  // The full map graph name list is required: a list holding only decoded
  // clips would hide candidates and make the selection look decidable.
  const names=body.data.graphAnimationNames;
  if(!Array.isArray(names)||!names.length)return null;
  // Memoised per name list and (mode, label): transitionRoute asks up to six labels per seated rider per frame, and each scan
  // split the whole graph name list (11-28 Sandtrap: 16-26 ms/s of the 3D frame thread). Callers only read the result.
  let memo=graphVariantMemo.get(names);if(!memo)graphVariantMemo.set(names,memo=new Map());
  const key=mode+'\u0000'+label;let out=memo.get(key);
  if(!out){out=names.map(n=>String(n).split(':')).filter(p=>p.length>=2&&p[0]===mode&&p[p.length-1]===label)
   .map(p=>p.slice(1,-1).filter(s=>s&&s!=='any'));memo.set(key,out);}
  return out;
 }
 // Seat transition clip from recorded entry/exit keys, or null when the clip
 // cannot be selected from source evidence.
 //  - exit: event 13 apply 18008993C -> action 13 -> state 0x20 -> 1803DF6D8
 //    plays action "exit" (0x55) in the seat mode until the recorded detach.
 //  - enter: 18038E598 attaches and plays 1803510FC's choice among
 //    {enter, enter_a..enter_d} (0x180814C00), the clip whose evaluated start is
 //    nearest the unit. Only a mode with exactly one candidate is decidable here.
 //  A clip with weapon-class-specific variants needs the rider's class, which
 //  this sample does not carry, so it is not selected.
 transitionRoute(seat,clock,body=this.spartan){
  const mode=body.data.graph.Modes.find(m=>m.Name===seat.label);
  const actions=mode?.WeaponClass.find(c=>c.Label==='any')?.WeaponType.find(t=>t.Label==='any')?.Set.Actions??[];
  const decoded=label=>{
   const variants=this.graphVariants(seat.label,label,body);
   if(!variants?.length||variants.some(v=>v.length))return null;
   const action=actions.find(a=>a.Label===label&&a.GraphIndex===-1),resource=body.data.resources[action?.Animation];
   return resource?.animationType==='Base'&&resource.frames>0?{action,resource}:null;
  };
  if(Array.isArray(seat.exitKey)&&clock>=seat.exitKey[0]){
   const exit=decoded('exit');
   if(exit)return {...exit,frame:Math.min((clock-seat.exitKey[0])*30/60,exit.resource.frames-1),
    status:'authored-seat-exit-recorded-request',phaseSource:'recorded-exit-request/film-clock-30fps'};
   return null;
  }
  // A boarding seat is reached through unit_board_vehicle (event 8), whose
  // animation path is untraced; only ordinary seat entry is selected here.
  if(Array.isArray(seat.entryKey)&&!/BoardingSeat/.test(String(seat.flags??''))){
   if(!this.graphVariants(seat.label,'enter',body))return null;
   const candidates=['enter','enter_a','enter_b','enter_c','enter_d'].filter(label=>this.graphVariants(seat.label,label,body).length);
   const frame=(clock-seat.entryKey[0])*30/60;
   if(candidates.length!==1||candidates[0]!=='enter')return null;
   const enter=decoded('enter');
   if(enter&&frame>=0&&frame<=enter.resource.frames-1)return {...enter,frame,
    status:'authored-seat-enter-recorded-attach',phaseSource:'recorded-unit-parent-attach/film-clock-30fps'};
  }
  return null;
 }
 // The Elite rig's bones are the Elite graph's skeleton in order (supportStatus); the pose is written by index.
 write(actor,pose,library){
  if(actor.rigVariant!=='elite'){library.applyDirect([actor.rig],pose);return;}
  for(let i=0;i<pose.poses.length;i++){const p=pose.poses[i],bone=actor.rig.bones[i];bone.position.copy(p.p);bone.quaternion.copy(p.q);bone.scale.setScalar(p.s);}
 }
// rider: {weaponClass, weaponType} of the held weapon (route), or null.
 apply(actor,sample,clock,library,rider=null){
  const seat=sample.vehicleSeat;if(!seat)return false;
  if(rider)sample={...sample,riderWeapon:rider};
  const support=this.supportStatus(actor,sample);
  if(!support.supported){actor.nativePoseStatus='unsupported-seat-pose:'+seat.label+':'+support.reason;return false;}
  const elite=actor.rigVariant==='elite',body=this.body(actor),species=elite?{species:'elite'}:{};
  const transition=this.transitionRoute(seat,clock,body);
  if(transition){
   const pose=body.evaluator.base(body.defaults,transition.action.Animation,transition.frame);
   this.write(actor,pose,library);
   actor.nativePoseStatus=transition.status;
   actor.seatAnimation={...species,label:seat.label,index:transition.action.Animation,name:transition.resource.name,frame:transition.frame,
    selection:transition.action.Label,phaseSource:transition.phaseSource,nativeVerified:false};
  }else{
   const route=this.route(seat,body,rider),resource=body.data.resources[route?.Animation];
   const origin=(seat.runKey??seat.key)[0];
   const frame=route.Label==='idle'?((clock-origin)*30/60)%resource.frames:resource.frames-1,pose=body.evaluator.base(body.defaults,route.Animation,frame);
   this.write(actor,pose,library);
   actor.nativePoseStatus=route.Label==='idle'?(elite?'authored-elite-seat-idle-reconstructed-phase':'authored-seat-idle-reconstructed-phase'):'authored-seat-enter-terminal-reconstruction';
   actor.seatAnimation={...species,label:seat.label,index:route.Animation,name:resource.name,frame,selection:route.Label,...(rider?.weaponClass?{riderWeaponClass:rider.weaponClass,riderWeaponType:rider.weaponType??null}:{}),...(elite?{phaseSource:body.data.phase??'film-clock/30fps-reconstruction'}:{}),nativeVerified:false};
  }
  const b=seat.transform.orientation;actor.rig.root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...b.forward),new T.Vector3(...b.left),new T.Vector3(...b.up)));actor.rig.root.scale.setScalar(seat.transform.scale);updateModelWorld(actor.rig.root);
  return true;
 }
 // The shared pool of decoded Elite seat clips (keyed by the SHA-256 of the map's raw clip bytes), fetched once.
 static eliteClips(index){
  const entry=index.eliteClips;if(!entry?.file||!entry.sha256)throw Error('Elite seat clip pool missing');
  return VehicleSeats.eliteClipPool??=(async()=>{
   const bytes=await fetch(new URL('./assets/'+entry.file,import.meta.url)).then(r=>{if(!r.ok)throw Error('Elite seat clips unavailable');return r.arrayBuffer();});
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');if(sha!==entry.sha256)throw Error('Elite seat clip pool hash mismatch');
   const pool=JSON.parse(new TextDecoder().decode(bytes));if(pool.schema!=='halo3-elite-seat-clips/v1')throw Error('Elite seat clip pool schema mismatch');
   return pool.clips;
  })().catch(error=>{VehicleSeats.eliteClipPool=null;throw error;});
 }
 // The map's Elite seat file + the pool -> the graph and resources NativeBodyEvaluator takes (the Spartan asset's shape).
 static eliteSource(file,clips){
  if(file?.schema!=='halo3-elite-seat-animations/v1'||!Array.isArray(file.skeleton)||!Array.isArray(file.modes)||!Array.isArray(file.graphAnimationNames)||!file.clips)throw Error('Elite seat source schema mismatch');
  const resources={},animations=file.graphAnimationNames.map(Name=>({Name}));
  for(const [key,clip]of Object.entries(file.clips)){
   const index=Number(key),decoded=clips[clip.sha256];
   if(!Number.isInteger(index)||!decoded||file.graphAnimationNames[index]!==clip.name||decoded.frames!==clip.frames)throw Error('Elite seat clip missing from the pool: '+clip.name);
   resources[index]={...decoded,name:clip.name,index};
   animations[index]={Name:clip.name,AnimationData:{FrameCount:decoded.frames,NodeCount:decoded.nodes,AnimationType:decoded.animationType}};
  }
  return {schema:file.schema,mapSha256:file.mapSha256,graphTagId:file.graphTagId,phase:file.phase,
   graph:{SkeletonNodes:file.skeleton,Animations:animations,Modes:file.modes},defaults:file.defaults,resources,graphAnimationNames:file.graphAnimationNames};
 }
 static async load(mapHash){
  const index=await fetch(new URL('./assets/vehicle-seats-index.json',import.meta.url)).then(r=>{if(!r.ok)throw Error('Seat asset index missing');return r.json();});
  const entry=index.maps[mapHash];if(!entry)return null;
  const bytes=await fetch(new URL('./assets/'+entry.file,import.meta.url)).then(r=>{if(!r.ok)throw Error('Seat assets unavailable');return r.arrayBuffer();});
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');if(sha!==entry.sha256)throw Error('Seat asset hash mismatch');
  const data=JSON.parse(new TextDecoder().decode(bytes));if(data.mapSha256!==mapHash)throw Error('Seat asset map mismatch');
  let eliteData=null;
  if(entry.eliteFile){
   if(!entry.eliteSha256)throw Error('Elite seat asset hash missing');
   const eliteBytes=await fetch(new URL('./assets/'+entry.eliteFile,import.meta.url)).then(r=>{if(!r.ok)throw Error('Elite seat assets unavailable');return r.arrayBuffer();});
   const eliteSha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',eliteBytes)),v=>v.toString(16).padStart(2,'0')).join('');
   if(eliteSha!==entry.eliteSha256)throw Error('Elite seat asset hash mismatch');
   // A bad Elite source must not take the Spartan seats with it: seated Elites then fall back to the capsule alone.
   try{eliteData=VehicleSeats.eliteSource(JSON.parse(new TextDecoder().decode(eliteBytes)),await VehicleSeats.eliteClips(index));}
   catch(error){eliteData=null;console.error('Elite seat source unavailable',error);}
  }
  return new VehicleSeats(data,eliteData);
 }
}
