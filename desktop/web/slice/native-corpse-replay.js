import * as T from './three.module.js';
import {createBakeRig} from './ragdoll-bake-core.js';
import {replicatedCorrectionPlan,haloMatrixFromColumns,deathEntryBlendWeight,blendDeathEntry} from './corpse-ragdoll-gate.js';
export const NATIVE_CORPSE_VERSION='authored-native-corpse-v9';
// Helper capability for the queue-time replicated object update (57A24/57EA0).
export const NATIVE_CORPSE_REPLICATED_CORRECTION='h3-object-update-57a24-v2';
// Helper capability for the powered relaxation ragdoll (B25580/B259C0/B251C0/B25B30).
export const NATIVE_CORPSE_RAGDOLL_RELAXATION='h3-ragdoll-relaxation-v1';
export const NATIVE_CORPSE_CONTACT_RESPONSE='h3-surface-material-v1';
function verifyContactResponse(opened){if(opened.identity?.result?.contactResponse!==NATIVE_CORPSE_CONTACT_RESPONSE)throw Error('Native corpse per-surface contact response unavailable');}
// The Spartan corpse model is selected by tag name from each map's own PHMO
// registry. Tag indices differ per map (Guardian 7777, Zanzibar 608, ...).
export const CORPSE_PHYSICS_MODEL='objects\\characters\\masterchief\\masterchief';
// mp_elite.model -> objects\characters\elite\elite.phmo (H3EK). Optional per map.
export const CORPSE_PHYSICS_MODELS=Object.freeze({spartan:CORPSE_PHYSICS_MODEL,elite:'objects\\characters\\elite\\elite'});
// Authored rigid-body flags (bit0 no collisions w/self, bit1 only collide w/env):
// masterchief.phmo bodies are 3, elite.phmo bodies are 1 (H3EK physics_model XML).
const CORPSE_BODY_FLAGS=Object.freeze({spartan:3,elite:1});
const vector=e=>[e.I,e.J,e.K];
// Tag enum and hkMotion enum have different numbering (413C70 motion branches).
const nativeMotionTypes=Object.freeze({Sphere:2,StabilizedSphere:4,Box:3,StabilizedBox:5,Keyframed:6,Fixed:7});
// Explicit reconstruction policy. None of these settings is advertised as a
// captured runtime selection or a synchronized MCC death checkpoint.
// Authored PHMO motors are switched on at construction (H3EK 477CD0 -> A4090 /
// 7B9D0; retail 1635FD / 1637FC) whenever the bake also runs their relaxation.
export const CORPSE_POLICY=Object.freeze({quality:7,collisionFilter:65536,motorsEnabled:'with-relaxation',entryFlags:8,collisionPolicy:'authored-corpse-no-self'});
// Ragdoll activation linear velocity (H3EK b25ce0). Before rebuilding the
// component it saves the root body's cached velocity (47b760: body record +34),
// refreshed only at registration and pre-force (15d8f0). Before the ragdoll a
// dead biped's component is its character-physics body (47c780 -> 471150), whose
// velocity character physics assigns each tick (5bc0d0 -> a4eaa0). The dead
// motor runs that physics (ad1370 at b244dd) before the gate (b2452e), so the
// object operand is this tick's character-physics output, which the film does
// not carry; its gate-tick row is post-ragdoll. The cached operand is the
// velocity assigned on the previous tick: the replicated row before the gate,
// provided the character body is not keyframed or fixed (43c9d0 skips 6/7).
// b25ce0 keeps the object operand only when its float32 squared speed is
// strictly greater (b25eee comiss/cmova); a tie keeps the cache. The angular
// pointer is null, so no spin is assigned here.
const squaredSpeed=v=>{const [x,y,z]=v.map(Math.fround);return Math.fround(Math.fround(Math.fround(x*x)+Math.fround(y*y))+Math.fround(z*z));};
export function selectActivationVelocity(objectVelocity,cachedVelocity){
 return squaredSpeed(objectVelocity)>squaredSpeed(cachedVelocity)?{velocity:[...objectVelocity],selected:'object'}:{velocity:[...cachedVelocity],selected:'cached-root-body'};
}
// Powered ragdoll relaxation inputs (docs/death-native-delta-2026-10-27.md).
// B251C0 drives each motorised joint toward node B's relaxation_poses rotation
// relative to its default, evaluated inside B259C0 (A3E5A0 with +460 bit 9
// set, which skips the physics pass 470720). B25580 picks the frame from the
// render model's `body` marker on spine1: at creation the gate pose still holds
// the node matrices (`gateLocal(name)`); afterwards 470720 -> 470CA0 places every
// ancestor of a body node that has no body (spine, spine1, neck, clavicles) at
// its default local, so the marker chain is the default one. The relaxation
// state request takes no blend of its own (695EB0 flags 4 -> 694420 fallback ->
// 691910 at 691CBD); a death entry blend still running (aaa020) mixes in the
// captured `living` pose at the phase of the selection. `bones` (rig order).
export function relaxationTables({evaluator,defaults,relax,bones,gateLocal,living=null,gateTicks,rate}){
 const names=defaults.nodes.map(n=>n.name),index=new Map(names.map((n,i)=>[n,i]));
 const root=index.get('pelvis'),markerNode=index.get(relax.bodyMarker.node),chainNodes=[];
 for(let i=markerNode??-1;i>=0&&i!==root;i=defaults.nodes[i].parent)chainNodes.unshift(i);
 if(root===undefined||markerNode===undefined||defaults.nodes[chainNodes[0]]?.parent!==root||bones.some(b=>!index.has(b)))return {omitted:'body marker chain to the root body unavailable'};
 const marker=new T.Quaternion(...relax.bodyMarker.rotation);
 const chain=local=>{const out=new T.Quaternion();for(const i of chainNodes)out.multiply(local(i));return out.multiply(marker).toArray();};
 const creationSelection=chain(i=>gateLocal(names[i])),defaultSelection=chain(i=>defaults.poses[i].q),frames=Array.from({length:relax.frames},(_,f)=>f);
 const framePose=(f,weight)=>{const pose=evaluator.base(defaults,relax.index,f);return weight<1&&living?blendDeathEntry(living,pose,weight):pose;};
 const locals=pose=>bones.flatMap(name=>{const n=pose.poses[index.get(name)];return [n.p.x,n.p.y,n.p.z,n.q.x,n.q.y,n.q.z,n.q.w,n.s];});
 const tables=weight=>{const poses=frames.map(f=>framePose(f,weight));return {frames:poses.map(p=>p.poses.map(n=>n.q.toArray())),selection:frames.map(()=>defaultSelection),presentation:poses.map(locals)};};
 const steady=tables(1),phased=[];
 for(let phase=0;phase<=300&&living;phase++){const weight=deathEntryBlendWeight(gateTicks+phase,rate);if(weight>=1)break;phased.push({phase,...tables(weight)});}
 return {relaxation:{nodes:names,nodeDefaults:defaults.poses.map(p=>p.q.toArray()),frames:steady.frames,selection:steady.selection,creationSelection,
  phased:phased.map(({phase,frames,selection})=>({phase,frames,selection})),
  presentation:{poses:steady.presentation,phased:Object.fromEntries(phased.map(p=>[p.phase,p.presentation])),defaults:locals(defaults)},
  source:{clip:relax.name,index:relax.index,frames:relax.frames,bodyMarker:relax.bodyMarker.source,livingEntryBlend:living?phased.length+' phases':'living pose unavailable'}}};
}
// Bakes are independent: each runs in its own fresh helper world, so running
// several at once changes only when a result is ready, never its contents.
// Two slots and one warm world keep the look-ahead ahead of the ragdoll gates
// without stacking helper CPU load onto death-heavy moments.
export const NATIVE_CORPSE_BAKE_CONCURRENCY=2;
const WARM_WORLDS=1,STEPS_PER_EXECUTE=60;
// Bake horizon (gap #37). MCC keeps simulating a ragdoll and applying the
// film's corpse updates (57A24) for the corpse's whole life. The first 300
// ticks are baked and published exactly as before, so a corpse that crosses its
// gate waits no longer; the same session then continues to `horizonTicks` (the
// corpse's recorded end). It stops early once every body's island is
// deactivated and no explicit update remains: a sleeping island is not
// simulated, the relaxation update is skipped while no body is active (B25B30)
// and re-selection reads an unchanged root, so every later sample equals the
// last one, which presentation already holds (restore clamps to samples-1).
// A helper that does not report activity runs to the horizon instead.
// Opt out: HaloPrototype.nativeCorpseLifetimeBake=false (legacy 300 ticks).
// The extension keeps its bake slot until it finishes (measured on Construct:
// about +0.2 s per corpse, at most 1.05 s); playback never waits on it.
export const NATIVE_CORPSE_PUBLISHED_TICKS=300;
export class NativeCorpseBakeCache{
 constructor(native,config){this.native=native;this.config=config;this.clients=[this];this.cache=new Map();this.active=0;this.waiting=[];this.demand=new Set();this.generation=0;this.sequence=0;this.status='uninitialized';this.spares=[];this.claimed=new WeakSet();this.worldStats={opened:0,spareUsed:0,spareLost:0};}
 // First-use cost: each world open starts a helper process and builds the
 // static map world (about 1 s warm, plus the one-time NativeWorldAssets
 // export when cold). A world whose only operation was the read-only PHMO
 // catalog is bitwise identical to a fresh one for a bake (3010 body rows,
 // max transform delta 0; .local-smoke/corpse-worker/spare-session-check.cjs),
 // so fresh worlds are opened ahead and kept warm for the next bakes. The
 // bridge hosts each world in its own process; this cache is its only client.
 openWorld(){this.worldStats.opened++;return this.native('native-world-open',{...this.config,collisionPolicy:CORPSE_POLICY.collisionPolicy});}
 async takeWorld(){
  // Only worlds already warming are tried; their refills serve later bakes.
  for(let tries=this.spares.length;tries>0&&this.spares.length;tries--){
   const spare=this.spares.shift();this.claimed.add(spare);this.warmSpare();
   const opened=await spare.catch(()=>null);if(opened){this.worldStats.spareUsed++;return {opened,spare:true};}
  }
  return {opened:await this.openWorld(),spare:false};
 }
 warmSpare(){
  while(this.status!=='disposed'&&this.spares.length<WARM_WORLDS){
   const opened=this.openWorld();this.spares.push(opened);
   // A world taken by a bake while still opening belongs to that bake.
   opened.then(o=>{if(this.claimed.has(opened))return;if(this.status==='disposed'||!this.spares.includes(opened))return this.native('native-world-close',{session:o.session});verifyContactResponse(o);},()=>{const i=this.spares.indexOf(opened);if(i>=0)this.spares.splice(i,1);}).catch(()=>{});
  }
 }
 closeSpare(){const spares=this.spares;this.spares=[];for(const spare of spares)spare.then(o=>this.native('native-world-close',{session:o.session}),()=>{}).catch(()=>{});}
 // A seek changes demand, not immutable physics inputs. Current prefixes precede
 // stale look-ahead prefixes, and every prefix precedes a lifetime extension.
 prioritize(lives){this.demand=new Set(lives);}
 slot(life,extension=false){
  if(this.active<NATIVE_CORPSE_BAKE_CONCURRENCY){this.active++;return Promise.resolve();}
  return new Promise(resolve=>this.waiting.push({resolve,life,extension}));
 }
 release(){
  const rank=job=>job.extension?2:this.demand.has(job.life)?0:1;
  let best=0;for(let i=1;i<this.waiting.length;i++)if(rank(this.waiting[i])<rank(this.waiting[best]))best=i;
  const next=this.waiting.splice(best,1)[0];if(next)next.resolve();else this.active--;
 }
 async yieldExtension(life){if(this.waiting.length){this.release();await this.slot(life,true);}}
 async initialize(identity){
  this.cancel();this.mapIdentity=identity;this.cache.clear();this.physicsModelTag=null;this.physicsModelTags={spartan:null,elite:null};
  // Opening a world proves the installed map has native collision assets; the
  // caller falls back to the software solver when this throws.
  this.closeSpare();
  const opened=await this.openWorld();let keep=false;
  try{
   verifyContactResponse(opened);
   const r=await this.native('native-world-execute',{session:opened.session,operations:[{id:1,op:'authored-models'}]});
   if(r.session!==opened.session||r.results.length!==1||!r.results[0].ok)throw Error('Native PHMO registry unavailable');
   const rows=r.results[0].result.filter(row=>row.tagName===CORPSE_PHYSICS_MODEL);
   if(rows.length!==1)throw Error('Map has no unique authored Spartan corpse physics model');
   this.physicsModelTag=rows[0].tagIndex;this.physicsModelTags.spartan=rows[0].tagIndex;
   const elite=r.results[0].result.filter(row=>row.tagName===CORPSE_PHYSICS_MODELS.elite);this.physicsModelTags.elite=elite.length===1?elite[0].tagIndex:null;
   keep=true;
  }finally{if(keep)this.spares.push(Promise.resolve(opened));else await this.native('native-world-close',{session:opened.session});}
  this.status='ready';this.warmSpare();
 }
 cancel(){this.generation++;this.status='cancelled';}
 dispose(){this.cancel();this.cache.clear();this.closeSpare();this.status='disposed';}
 // Resolves with the first 300 ticks as soon as they exist. When the corpse
 // outlives them, that result carries `extension`, a promise of the complete
 // bake that the same session finishes in the same slot (gap #37).
 prepare(life,context,payload){
  const key=JSON.stringify([NATIVE_CORPSE_VERSION,this.mapIdentity,life,context,CORPSE_POLICY,payload.species??'spartan',payload.horizonTicks??NATIVE_CORPSE_PUBLISHED_TICKS]);if(this.cache.has(key))return this.cache.get(key);
  const generation=this.generation;let publish;const promise=new Promise((resolve,reject)=>{publish={resolve,reject};});
  const full=this.slot(life).then(()=>this.bake(life,context,payload,generation,first=>{first.extension=full;publish.resolve(first);}).finally(()=>this.release()));
  full.then(result=>publish.resolve(result),error=>publish.reject(error));
  this.cache.set(key,promise);promise.catch(()=>{if(this.cache.get(key)===promise)this.cache.delete(key);});return promise;
 }
 async bake(life,context,p,generation,onPublished=null){
  const check=()=>{if(generation!==this.generation)throw Error('Native corpse preparation cancelled');};check();this.status='preparing';
  const anchors=new Float64Array(p.anchors);if(anchors.length!==903||!anchors.every(Number.isFinite))throw Error('Native corpse requires 301 finite recorded anchors');
  if(!Number.isFinite(p.profile.gravity)||p.profile.gravity<0)throw Error('Explicit reconstructed gravity required');
  let {opened,spare}=await this.takeWorld(),session=opened.session;
  let id=0;
  const execute=async operations=>{check();const r=await this.native('native-world-execute',{session,operations:operations.map(op=>({id:++id,...op}))});check();if(r.session!==session||r.results.length!==operations.length||r.results.some(x=>!x.ok))throw Error('Native corpse operation identity/failure');return r.results.map(x=>x.result);};
  try{
   verifyContactResponse(opened);
   const species=p.species??'spartan',tagIndex=this.physicsModelTags?.[species];if(!Number.isInteger(tagIndex))throw Error('Native corpse physics model not resolved for '+species);
   let described;
   try{described=(await execute([{op:'authored-model',tagIndex}]))[0];}
   catch(error){
    // A warm world can be lost (helper exit, bridge reset) before use. Nothing
    // has been simulated in it, so this is the only retry.
    if(!spare||generation!==this.generation)throw error;this.worldStats.spareLost++;
    opened=await this.openWorld();session=opened.session;spare=false;id=0;verifyContactResponse(opened);
    described=(await execute([{op:'authored-model',tagIndex}]))[0];
   }
   const model=described.definition,rig=createBakeRig(p.rig);
   if(model.RigidBodies.length!==p.profile.bodies.length)throw Error('Native corpse source body mapping differs from profile');
   const bindings=model.RigidBodies.map((b,i)=>{
    const name=model.Nodes[b.Node].Name,profile=p.profile.bodies[i],bone=rig.byName[name];
    if(!bone||profile.name!==name)throw Error('Authored corpse node mapping unavailable: '+name);
    if((b.Flags.value&3)!==CORPSE_BODY_FLAGS[species])throw Error('Corpse body flags differ from the authored '+species+' model');
    const array={Pill:'Pills',Polyhedron:'Polyhedra'}[b.ShapeType.name],shape=model[array]?.[b.ShapeIndex];if(!shape)throw Error('Unsupported corpse source shape');
    return {name,bodyIndex:i,node:b.Node,centerOfMass:vector(b.CenterOfMass),mass:b.Mass,lifetime:life+':'+i,
     state:{position:bone.getWorldPosition(new T.Vector3()).toArray(),rotation:bone.getWorldQuaternion(new T.Quaternion()).toArray(),velocity:null,angularVelocity:[0,0,0]},
     runtime:{motionType:nativeMotionTypes[b.MotionType.name],quality:CORPSE_POLICY.quality,collisionFilter:CORPSE_POLICY.collisionFilter,friction:shape.Friction,restitution:shape.Restitution}};
   });
   // Only the cached operand is available, so it is applied unselected; a
   // faster gate-tick character-physics velocity would replace it in H3.
   const cachedVelocity=[...(p.nativeVelocity||[0,0,0])],activation={velocity:cachedVelocity,selected:'cached-character-body-only',cachedVelocity,objectVelocity:null,
    cache:'replicated object velocity before the gate, as assigned to the character body; H3EK 471150 creates it with motion type (~(2*objectHeader[+2]) & 2) | 5 (14047120E..14047121F -> 473730): 5 (dynamic) when header +2 bit 0 is set, else 7 (fixed, cache stale); that bit is taken to be the active flag (hypothesis)',objectOperand:'unavailable: gate-tick character-physics output is not replicated'};
   // a4eaa0 -> 43c9d0 applies the selected velocity to every dynamic body.
   for(const binding of bindings)binding.state.velocity=[...activation.velocity];
   const relax=p.relaxation??null;
   if(relax&&opened.identity?.result?.ragdollRelaxation!==NATIVE_CORPSE_RAGDOLL_RELAXATION)throw Error('Native helper lacks ragdoll relaxation');
   const created=(await execute([{op:'create-authored-model',tagIndex,motorsEnabled:!!relax,bodies:bindings}]))[0];
   const published=NATIVE_CORPSE_PUBLISHED_TICKS,horizon=Number.isInteger(p.horizonTicks)&&p.horizonTicks>published?p.horizonTicks:published;
   const capacity=horizon+1,bodyCount=bindings.length,states=new Float64Array(capacity*bodyCount*7),centers=new Float64Array(capacity*3);
   // B25CE0 -> B25580/B259C0 right after creation, before any step. Node rows go
   // in PHMO node order: B251C0 indexes hlmt defaults and node orientations by
   // the PHMO body's node, and the PHMO, render model and graph share one list.
   let relaxation=null;
   if(relax){
    const order=model.Nodes.map(n=>{const i=relax.nodes.indexOf(n.Name);if(i<0)throw Error('Relaxation skeleton lacks PHMO node '+n.Name);return i;});
    const remap=rows=>order.map(i=>rows[i]),root=bindings.reduce((a,b)=>relax.nodes.indexOf(b.name)<relax.nodes.indexOf(a.name)?b:a);
    const started=(await execute([{op:'ragdoll-relaxation',lifetimes:bindings.map(b=>b.lifetime),rootLifetime:root.lifetime,nodeDefaults:remap(relax.nodeDefaults),
     frames:relax.frames.map(remap),selection:relax.selection,creationSelection:relax.creationSelection,phased:relax.phased.map(r=>({phase:r.phase,frames:r.frames.map(remap),selection:r.selection}))}]))[0];
    relaxation={frames:new Uint8Array(capacity),strength:new Float32Array(capacity),presentation:relax.presentation,reselections:0,airborneUnresolvedChecks:0,creation:started};
    relaxation.frames[0]=started.frame;relaxation.strength[0]=started.strength;
   }
   const write=(rows,index)=>{const byId=new Map(rows.map(r=>[r.lifetime,r.body]));let offset=index*bodyCount*7;const center=new T.Vector3();let mass=0;
    for(const binding of bindings){const body=byId.get(binding.lifetime);if(!body||!body.transform?.every(Number.isFinite))throw Error('Native corpse returned invalid body transform');
     const rotation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().fromArray(body.transform)).normalize();
     const position=new T.Vector3(...body.position).add(new T.Vector3(...binding.centerOfMass).applyQuaternion(rotation));
     position.toArray(states,offset);rotation.toArray(states,offset+3);offset+=7;center.addScaledVector(position,binding.mass);mass+=binding.mass;
    }center.divideScalar(mass).toArray(centers,index*3);
   };write(created.bodies,0);
   const impulse=Math.fround(-Math.fround(p.profile.gravity)*Math.fround(1/this.config.tickRate));
   // Replicated corrections: each explicit corpse update of clock c is applied
   // natively right before the step producing clock c (queue application
   // precedes objects and physics, H3EK 36DAE0). Root default is the render
   // model chain to the root body's node (1647C0 multiplies its inverse).
   const rc=p.replicatedCorrections??null,lifetimes=bindings.map(b=>b.lifetime);let correctionPlan=null,rootDefault=null,rootLifetime=null;
   if(rc){
    if(opened.identity?.result?.replicatedCorrection!==NATIVE_CORPSE_REPLICATED_CORRECTION)throw Error('Native helper lacks replicated object correction');
    correctionPlan=replicatedCorrectionPlan(rc.inputs,{startClock:rc.startClock,samples:capacity,authority:rc.authority});
    const root=bindings.find(b=>b.name===rc.rootNode);if(!root||!Array.isArray(rc.rootDefault))throw Error('Replicated correction root body/default unavailable');
    rootLifetime=root.lifetime;rootDefault=rc.rootDefault.length===16?haloMatrixFromColumns(rc.rootDefault):rc.rootDefault;
   }
   // A refused selector input (untraced branch) stops further corrections in the
   // helper; the bake stays native and the stop is reported, never a fallback.
   const corrections=[];let correctionStopped=null,nativeContacts=0,asleep=false,activityReported=true;
   // After sample s every update of clock <= startClock+s has been applied.
   const settled=s=>activityReported&&asleep&&(!correctionPlan||!!correctionStopped||correctionPlan.lastClock===null||correctionPlan.lastClock<=rc.startClock+s);
   // Steps ticks [from, to); returns the sample count (stops at the first
   // settled sample when `stopAtRest`, independent of execute batching).
   const run=async(from,to,stopAtRest)=>{
    for(let start=from;start<to;start+=STEPS_PER_EXECUTE){
     if(stopAtRest){await this.yieldExtension(life);check();}
     const operations=[],kinds=[];
     for(let tick=start;tick<Math.min(start+STEPS_PER_EXECUTE,to);tick++){
      for(const u of correctionPlan?.updatesAt(rc.startClock+tick+1)??[]){operations.push({op:'replicated-object-update',lifetimes,rootLifetime,rootDefault,selector:u.selector,update:u.update});kinds.push({clock:rc.startClock+tick+1,key:u.key});}
      // Bake snapshots carry only stored values; older helpers ignore the option.
      operations.push({op:'step',tick,snapshot:'bake',velocityChanges:[],gameForceGroups:[{entryFlags:CORPSE_POLICY.entryFlags,lifetimes,value:[0,0,impulse]}]});kinds.push(null);
     }
     const results=await execute(operations);
     for(let i=0;i<results.length;i++){const result=results[i];
      if(kinds[i]){if(result.applied)corrections.push({clock:kinds[i].clock,key:kinds[i].key,mode:result.mode,error:Math.sqrt(result.errorSquared)});else if(result.refused&&!correctionStopped)correctionStopped={clock:kinds[i].clock,key:kinds[i].key,reason:result.refused};continue;}
      write(result.bodies,result.tick+1);nativeContacts+=result.bodies.reduce((n,b)=>n+(b.contactCount??b.collision?.contacts.length??0),0);
      if(result.bodies.some(b=>typeof b.active!=='boolean'))activityReported=false;asleep=result.bodies.every(b=>b.active===false);
      if(relaxation){const r=result.relaxation;if(!r)throw Error('Native step lacks relaxation state');relaxation.frames[result.tick+1]=r.frame;relaxation.strength[result.tick+1]=r.strength;relaxation.reselections=r.reselections;relaxation.airborneUnresolvedChecks=r.airborneUnresolvedChecks;}
      if(stopAtRest&&settled(result.tick+1))return result.tick+2;
     }
    }
    return to+1;
   };
   const make=(samples,stop)=>{
    const stride=bodyCount*7;let relaxed=null;
    if(relaxation){relaxed={...relaxation,frames:relaxation.frames.slice(0,samples),strength:relaxation.strength.slice(0,samples)};
     // Sample at which B259C0 last evaluated the frozen orientations (frame change).
     relaxed.selectedAt=new Uint16Array(samples);for(let i=1;i<samples;i++)relaxed.selectedAt[i]=relaxed.frames[i]!==relaxed.frames[i-1]?i:relaxed.selectedAt[i-1];}
    return {backend:'native',version:NATIVE_CORPSE_VERSION,mapIdentity:this.mapIdentity,contextKey:context,lifeIdentity:life,startTick:0,samples,bodyCount,bindings,rig:p.rig,states:states.slice(0,samples*stride),centers:centers.slice(0,samples*3),anchors,nativeContacts,relaxation:relaxed,
    provenance:{mapSha256:this.config.mapSha256,species,phmoTagName:CORPSE_PHYSICS_MODELS[species],phmoTagIndex:tagIndex,contactResponse:opened.identity.result.contactResponse,
     bakeHorizon:{horizonTicks:horizon,simulatedTicks:samples-1,stop,rule:'publish 300 ticks, then simulate to the corpse\'s recorded end; stop once every island is deactivated and no explicit update remains'},
     ragdollRelaxation:relaxed?{capability:NATIVE_CORPSE_RAGDOLL_RELAXATION,motors:'authored PHMO motors active (477CD0)',reselections:relaxed.reselections,
      airborneSelection:relaxed.airborneUnresolvedChecks?'unresolved at '+relaxed.airborneUnresolvedChecks+' re-selection checks after 11+ ticks without contact (B23DA0 dead counter not hosted; grounded frames used)':'not reached (no re-selection after 11 ticks without contact)',
      source:relax.source}:'omitted: '+(p.relaxationOmitted??'caller supplied no relaxation inputs')+'; authored motors disabled',
     initialMotion:p.initialMotion??null,activationVelocity:{...activation,rule:'b25ce0 strict float32 squared-speed selection (source-traced); object operand missing'},handoffVelocitySelectionVerified:false,
     replicatedPhysicsCorrection:correctionPlan?{applied:[...corrections],stopped:correctionStopped,explicitUpdates:correctionPlan.count,skipped:correctionPlan.skipped,...correctionPlan.provenance}:typeof p.replicatedCorrectionOmitted==='string'?'omitted: '+p.replicatedCorrectionOmitted:'not-supplied: caller provided no film correction inputs (game options, reason writes, explicit updates)',
     dynamicObjectCollision:species==='elite'?'unresolved: elite.phmo bodies may collide with objects (flag bit 1 clear); the bake world holds only authored static environment':'not-applicable (only-environment bodies)',phmoSha256:described.source.sha256,nativeDllSha256:opened.identity.result.nativeDllSha256,policy:CORPSE_POLICY,initialState:'reconstructed gate bones; b25ce0-selected linear velocity; angular velocity zero (rebuild 47c780 spin state untraced)',gravitySource:p.profile.gravitySource??'caller-supplied reconstruction gravity',recordedRoot:'render-model root origin xyz with defaults; legacy mass-center drift xy otherwise',runtimeSelectionVerified:false,mccTrajectoryVerified:false,dynamicEnvironmentCollisionVerified:false}};
   };
   // First 300 ticks: unchanged from the legacy bake and published at once.
   await run(0,published,false);
   const first=make(published+1,horizon>published?(settled(published)?'settled-by-300':'extending'):'published-horizon');
   this.status='ready';
   if(horizon===published||settled(published))return first;
   onPublished?.(first);
   const samples=await run(published,horizon,true);
   return make(samples,samples<=horizon?'at-rest-no-later-updates':activityReported?'corpse-lifetime':'corpse-lifetime (helper reports no island activity)');
  }finally{await this.native('native-world-close',{session});this.warmSpare();}
 }
  restore(pose,anchor,result,index){if(result.mapIdentity!==this.mapIdentity||result.version!==NATIVE_CORPSE_VERSION)throw Error('Stale native corpse cache');pose.restore(result,index);sampleVector(result.anchors,index,anchor);}
}
// Presentation reads the native bake without invoking software contacts/joints.
const scratch={origin:new T.Vector3(),arm:new T.Vector3(),center:new T.Vector3(),rotation:new T.Quaternion()};
function sampleVector(values,index,out){
 const tick=Math.floor(index),weight=index-tick,offset=tick*3;out.fromArray(values,offset);
 if(weight)out.set(out.x+(values[offset+3]-out.x)*weight,out.y+(values[offset+4]-out.y)*weight,out.z+(values[offset+5]-out.z)*weight);
 return out;
}
export class NativeCorpsePose{
 constructor(rig,result){this.attachRig(rig);this.result=result;this.tick=0;this.presentationOffset=new T.Vector3();this.freeRootOrigin=null;this.anchorMode=null;this.bodies=result.bindings.map(b=>({def:{name:b.name},center:new T.Vector3(...b.centerOfMass),position:new T.Vector3(),rotation:new T.Quaternion()}));}
 attachRig(rig){if(this.rig===rig)return;this.rig=rig;this.boneBodies=null;this.boneAncestors=null;this.rootIndex=undefined;this.rootDefaults=null;}
 endPresentation(){}
 restore(result,index){
  if(!Number.isFinite(index)||index<0||index>result.samples-1||result.lifeIdentity!==this.result.lifeIdentity)throw Error('Native corpse cache tick/lifetime mismatch');
  this.tick=index;this.result=result;const tick=Math.floor(index),weight=index-tick,stride=result.bodyCount*7;
  for(let i=0;i<this.bodies.length;i++){
   const o=(tick*result.bodyCount+i)*7,b=this.bodies[i];b.position.fromArray(result.states,o);b.rotation.fromArray(result.states,o+3);
   // Film anchors and the playback clock are fractional. Holding articulation
   // at floor(clock) while its origin moves creates a visible tickwise hitch.
   // Preserve exact baked samples on integral ticks; between them interpolate
   // translation and normalize rotation on the nearer quaternion hemisphere,
   // as the engine's node interpolator does (2eb130 / 2f1040 / 2f0900).
   if(weight){
    const next=o+stride,s=result.states,p=b.position,q=b.rotation;
    p.set(p.x+(s[next]-p.x)*weight,p.y+(s[next+1]-p.y)*weight,p.z+(s[next+2]-p.z)*weight);
    const sign=q.x*s[next+3]+q.y*s[next+4]+q.z*s[next+5]+q.w*s[next+6]<0?-weight:weight,keep=1-weight;
    q.set(q.x*keep+s[next+3]*sign,q.y*keep+s[next+4]*sign,q.z*keep+s[next+5]*sign,q.w*keep+s[next+6]*sign).normalize();
   }
  }
 }
 // A ragdoll's object origin (the corpse origin the film records) is the root
 // body's frame times its render-model node's default_inverse_matrix (H3EK
 // 4751B0 multi-body branch -> 47587E; root = the body on the lowest render-model
 // node index, chosen in 471E30). `defaults` are the render-model node default
 // poses in skeleton order. With them the bake is shifted so that origin lands
 // on the recorded origin in all three axes.
 rootOrigin(defaults,out){
  this.boneBodies??=this.rig.bones.map(bone=>this.bodies.find(b=>b.def.name===bone.name)??null);
  if(this.rootIndex===undefined||this.rootDefaults!==defaults){
   this.rootDefaults=defaults;
   this.rootIndex=this.boneBodies.findIndex(b=>b);
   const object=new T.Matrix4(),local=new T.Matrix4(),chain=[];
   for(let i=this.rootIndex;i>=0;i=defaults.nodes[i].parent)chain.unshift(i);
   for(const i of chain){const p=defaults.poses[i];object.multiply(local.compose(p.p,p.q,new T.Vector3(p.s,p.s,p.s)));}
   this.rootDefaultInverse=object.invert();
  }
  const b=this.boneBodies[this.rootIndex];
  const node=new T.Matrix4().compose(scratch.origin.copy(b.position).sub(scratch.arm.copy(b.center).applyQuaternion(b.rotation)),b.rotation,new T.Vector3(1,1,1));
  return out.setFromMatrixPosition(node.multiply(this.rootDefaultInverse));
 }
 apply(anchor,defaults=null){const {rig,result,tick}=this;
  const center=sampleVector(result.centers,tick,scratch.center);
  // Expose the correction independently from the free simulated bodies. A
  // contact's separation changes by normal dot offset during presentation;
  // matching the film root is not evidence that its floor contact matches.
  const offset=this.presentationOffset;
  if(defaults&&defaults.nodes.length===rig.bones.length){
   this.freeRootOrigin??=new T.Vector3();this.rootOrigin(defaults,this.freeRootOrigin);
   // A playback client draws its own ragdoll: node matrices come from its rigid
   // bodies and the object origin from the root body (4751B0). Film updates only
   // reach those bodies through selector 57A24 / hard setter 58890, which the
   // bake already ran natively. Shifting it onto the host's root every frame
   // lifts or sinks a body that settled in another pose than the host's.
   if(typeof result.provenance?.replicatedPhysicsCorrection==='object'){
    this.anchorMode='native-client-simulation';offset.set(0,0,0);rig.root.position.copy(this.freeRootOrigin);rig.root.parent?.worldToLocal(rig.root.position);
   }else{this.anchorMode='render-model-root-origin-xyz';offset.copy(anchor).sub(this.freeRootOrigin);}
  }else{
   this.anchorMode='mass-center-drift-xy';this.freeRootOrigin=null;
   offset.set(anchor.x-result.anchors[0]-(center.x-result.centers[0]),anchor.y-result.anchors[1]-(center.y-result.centers[1]),0);
  }
  rig.root.quaternion.fromArray(result.rig.root.rotation);rig.bones.forEach((b,i)=>{const source=result.rig.bones[i];b.position.fromArray(source.position);b.quaternion.fromArray(source.rotation);b.scale.fromArray(source.scale);});
  // Presentation runs every frame for every corpse: resolve bone bodies once
  // per rig and reuse scratch values instead of allocating per bone.
  this.boneBodies??=rig.bones.map(bone=>this.bodies.find(b=>b.def.name===bone.name)??null);
  // Bones without a rigid body (470720 -> 470CA0): ancestors of a body node take
  // their default local; the rest keep the node orientations B259C0 evaluated
  // for the relaxation_poses frame (frozen, so the entry-blend phase of that
  // selection). The frame switches on whole ticks.
  const relax=result.relaxation;
  if(relax){
   if(!this.boneAncestors){const at=new Map(rig.bones.map((b,i)=>[b,i]));this.boneAncestors=rig.bones.map(()=>false);
    rig.bones.forEach((b,i)=>{if(!this.boneBodies[i])return;for(let p=b.parent;at.has(p);p=p.parent)this.boneAncestors[at.get(p)]=true;});}
   const sample=Math.floor(tick),frame=relax.frames[sample],at=relax.selectedAt[sample],poses=relax.presentation.phased?.[at]?.[frame]??relax.presentation.poses[frame],rest=relax.presentation.defaults;
   rig.bones.forEach((b,i)=>{if(this.boneBodies[i])return;const source=this.boneAncestors[i]?rest:poses,o=i*8;b.position.set(source[o],source[o+1],source[o+2]);b.quaternion.set(source[o+3],source[o+4],source[o+5],source[o+6]);b.scale.setScalar(source[o+7]);});}
  rig.root.updateMatrixWorld(true);
  const origin=scratch.origin,arm=scratch.arm,parentRotation=scratch.rotation;
  rig.bones.forEach((bone,i)=>{const b=this.boneBodies[i];if(!b)return;origin.copy(b.position).add(offset).sub(arm.copy(b.center).applyQuaternion(b.rotation));bone.position.copy(bone.parent.worldToLocal(origin));bone.quaternion.copy(bone.parent.getWorldQuaternion(parentRotation).invert().multiply(b.rotation));bone.updateMatrixWorld(true);});rig.root.updateMatrixWorld(true);
 }
}
