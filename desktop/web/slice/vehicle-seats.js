import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {updateModelWorld} from './model-world-matrices.js';
export class VehicleSeats {
 constructor(data,eliteData=null){
  if(data?.schema!=='halo3-authored-seat-animations/v1'||!data.source.defaultModel.exactChecksumMatch)throw Error('Certified seat animation source required');
  this.data=data;this.evaluator=new NativeBodyEvaluator(data.graph,data.resources);
  this.defaults={nodes:data.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:data.defaults.map(d=>({p:new T.Vector3(d.Translation.X,d.Translation.Y,d.Translation.Z),q:new T.Quaternion(d.Rotation.X,d.Rotation.Y,d.Rotation.Z,d.Rotation.W),s:d.Scale}))};
  if(eliteData){
   if(eliteData.schema!=='halo3-elite-seat-poses/v1'||eliteData.sourceMapHash!==data.mapSha256||
    !Number.isInteger(eliteData.graphTagId)||eliteData.graphTagId<0||!Array.isArray(eliteData.skeleton)||!eliteData.skeleton.length||
    !eliteData.skeleton.every((bone,i)=>bone&&typeof bone.name==='string'&&bone.name.length&&Number.isInteger(bone.parent)&&bone.parent<i)||
    !Array.isArray(eliteData.routes)||!eliteData.clips||typeof eliteData.clips!=='object'||Array.isArray(eliteData.clips))
    throw Error('Elite seat source identity mismatch');
   const routes=new Map();
   for(const route of eliteData.routes){
    const matches=Object.entries(eliteData.clips).filter(([name,clip])=>name===clip?.name&&clip.animationIndex===route?.animationIndex);
    const clip=matches.length===1?matches[0][1]:null;
    if(typeof route?.mode!=='string'||!route.mode||typeof route.weaponClass!=='string'||!route.weaponClass||
     typeof route.weaponType!=='string'||!route.weaponType||typeof route.action!=='string'||!route.action||
     !Number.isInteger(route.animationIndex)||
     !clip||(route.clipName&&route.clipName!==clip.name)||
     !Number.isInteger(clip.frameCount)||clip.frameCount<1||clip.nodeCount!==eliteData.skeleton.length||
     !/^[a-f0-9]{64}$/.test(clip.resourceSha256))throw Error('Elite seat route/clip mismatch');
    const raw=atob(clip.values),bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    if(bytes.byteLength!==clip.frameCount*clip.nodeCount*8*4)throw Error('Elite seat pose length mismatch');
    const values=new Float32Array(bytes.buffer);
    for(const value of values)if(!Number.isFinite(value))throw Error('Elite seat pose contains invalid values');
    if(route.weaponClass==='any'&&route.weaponType==='any'&&route.action==='idle'){
     if(routes.has(route.mode))throw Error('Duplicate Elite seat idle route');
     routes.set(route.mode,{route,clip,values});
    }
   }
   this.elite={data:eliteData,routes};
  }
 }
 supportStatus(actor,sample){
  const seat=sample?.vehicleSeat;
  if(!seat)return {supported:false,reason:'recorded-seat-unavailable'};
  if(actor.rigVariant!=='elite'){
   const route=this.spartanRoute(seat),resource=this.data.resources[route?.Animation];
   if(!resource||resource.animationType!=='Base')return {supported:false,reason:'map-seat-clip-unavailable'};
   const bones=actor.rig?.data?.bones;
   if(!bones||bones.length!==this.defaults.nodes.length||bones.some((bone,i)=>bone.name!==this.defaults.nodes[i].name||bone.parent!==this.defaults.nodes[i].parent))
    return {supported:false,reason:'spartan-seat-skeleton-mismatch'};
   return {supported:true,reason:null};
  }
  const elite=this.elite?.routes.get(seat.label);
  if(!elite)return {supported:false,reason:'map-elite-seat-clip-unavailable'};
  const bones=actor.rig?.data?.bones;
  if(!bones||bones.length!==this.elite.data.skeleton.length||bones.some((bone,i)=>bone.name!==this.elite.data.skeleton[i].name||bone.parent!==this.elite.data.skeleton[i].parent))
   return {supported:false,reason:'elite-seat-skeleton-mismatch'};
  return {supported:true,reason:null};
 }
 supports(actor,sample){return this.supportStatus(actor,sample).supported;}
 spartanRoute(seat){
  const mode=this.data.graph.Modes.find(m=>m.Name===seat.label),actions=mode?.WeaponClass.find(c=>c.Label==='any')?.WeaponType.find(t=>t.Label==='any')?.Set.Actions;
  return actions?.find(a=>a.Label==='idle'&&a.GraphIndex===-1)??actions?.find(a=>a.Label==='enter'&&a.GraphIndex===-1);
 }
 // Map-graph clip names for one seat mode and action label, split into the
 // weapon class/type segments between mode and action ('' or 'any' = any).
 graphVariants(mode,label){
  // The full map graph name list is required: a list holding only decoded
  // clips would hide candidates and make the selection look decidable.
  const names=this.data.graphAnimationNames;
  if(!Array.isArray(names)||!names.length)return null;
  return names.map(n=>String(n).split(':')).filter(p=>p.length>=2&&p[0]===mode&&p[p.length-1]===label)
   .map(p=>p.slice(1,-1).filter(s=>s&&s!=='any'));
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
 transitionRoute(seat,clock){
  const mode=this.data.graph.Modes.find(m=>m.Name===seat.label);
  const actions=mode?.WeaponClass.find(c=>c.Label==='any')?.WeaponType.find(t=>t.Label==='any')?.Set.Actions??[];
  const decoded=label=>{
   const variants=this.graphVariants(seat.label,label);
   if(!variants?.length||variants.some(v=>v.length))return null;
   const action=actions.find(a=>a.Label===label&&a.GraphIndex===-1),resource=this.data.resources[action?.Animation];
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
   if(!this.graphVariants(seat.label,'enter'))return null;
   const candidates=['enter','enter_a','enter_b','enter_c','enter_d'].filter(label=>this.graphVariants(seat.label,label).length);
   const frame=(clock-seat.entryKey[0])*30/60;
   if(candidates.length!==1||candidates[0]!=='enter')return null;
   const enter=decoded('enter');
   if(enter&&frame>=0&&frame<=enter.resource.frames-1)return {...enter,frame,
    status:'authored-seat-enter-recorded-attach',phaseSource:'recorded-unit-parent-attach/film-clock-30fps'};
  }
  return null;
 }
 applyElite(actor,seat,clock){
  const {route,clip,values}=this.elite.routes.get(seat.label),bones=actor.rig.bones;
  const phase=(clock-seat.key[0])*30/60,frame=((phase%clip.frameCount)+clip.frameCount)%clip.frameCount;
  const a=Math.floor(frame),b=(a+1)%clip.frameCount,blend=frame-a,stride=bones.length*8;
  for(let i=0;i<bones.length;i++){
   const j=a*stride+i*8,k=b*stride+i*8,bone=bones[i];
   bone.position.set(values[j]*(1-blend)+values[k]*blend,values[j+1]*(1-blend)+values[k+1]*blend,values[j+2]*(1-blend)+values[k+2]*blend);
   const sign=values[j+3]*values[k+3]+values[j+4]*values[k+4]+values[j+5]*values[k+5]+values[j+6]*values[k+6]<0?-1:1;
   bone.quaternion.set(values[j+3]*(1-blend)+sign*values[k+3]*blend,values[j+4]*(1-blend)+sign*values[k+4]*blend,values[j+5]*(1-blend)+sign*values[k+5]*blend,values[j+6]*(1-blend)+sign*values[k+6]*blend).normalize();
   bone.scale.setScalar(values[j+7]*(1-blend)+values[k+7]*blend);
  }
  actor.nativePoseStatus='authored-elite-seat-idle-reconstructed-phase';
  actor.seatAnimation={species:'elite',label:seat.label,index:clip.animationIndex,name:clip.name,frame,
   selection:route.action,phaseSource:this.elite.data.phase??'film-clock/30fps-reconstruction',nativeVerified:false};
 }
 apply(actor,sample,clock,library){
  const seat=sample.vehicleSeat;if(!seat)return false;
  const support=this.supportStatus(actor,sample);
  if(!support.supported){actor.nativePoseStatus='unsupported-seat-pose:'+seat.label+':'+support.reason;return false;}
  if(actor.rigVariant==='elite'){
   this.applyElite(actor,seat,clock);
  }else{
  const transition=this.transitionRoute(seat,clock);
  if(transition){
   const pose=this.evaluator.base(this.defaults,transition.action.Animation,transition.frame);
   library.applyDirect([actor.rig],pose);
   actor.nativePoseStatus=transition.status;
   actor.seatAnimation={label:seat.label,index:transition.action.Animation,name:transition.resource.name,frame:transition.frame,
    selection:transition.action.Label,phaseSource:transition.phaseSource,nativeVerified:false};
  }else{
  const route=this.spartanRoute(seat),resource=this.data.resources[route?.Animation];
  const origin=(seat.runKey??seat.key)[0];
  const frame=route.Label==='idle'?((clock-origin)*30/60)%resource.frames:resource.frames-1,pose=this.evaluator.base(this.defaults,route.Animation,frame);
  library.applyDirect([actor.rig],pose);
  actor.nativePoseStatus=route.Label==='idle'?'authored-seat-idle-reconstructed-phase':'authored-seat-enter-terminal-reconstruction';actor.seatAnimation={label:seat.label,index:route.Animation,name:resource.name,frame,selection:route.Label,nativeVerified:false};
  }
  }
  const b=seat.transform.orientation;actor.rig.root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...b.forward),new T.Vector3(...b.left),new T.Vector3(...b.up)));actor.rig.root.scale.setScalar(seat.transform.scale);updateModelWorld(actor.rig.root);
  return true;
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
   eliteData=JSON.parse(new TextDecoder().decode(eliteBytes));
  }
  return new VehicleSeats(data,eliteData);
 }
}
