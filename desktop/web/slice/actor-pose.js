// Actor pose data path of the 3D frame (docs/threading-plan.md, Stage 2 step 2), extracted from
// slice/preview.js on 2026-11-17 without behaviour change: crouch, body stance, the player support world and
// grounding timelines, airborne and landing state, the leg-base memo, ground fitting, native locomotion and
// facing timelines, body pose histories, the unit action resolution, the film owner's motion simulation and
// the standard living Spartan body pose. Everything here is pure data against three.js math objects: the
// render thread (preview.js) runs it on its scene rigs, and the frame's sim worker runs the same code on
// bone-only rigs over its own replay copy (frame-sim-worker.js), shipping the bone transforms back.
//
// createActorPoseSystem(env) binds the code to its host: env.window (HaloHost, HaloPrototype, slicePreview),
// env.embedded, and accessors for the state preview.js owns and changes over time: data() (the current frame
// packet), mapData(), mapMesh() (environment triangle hook), mapCollision() (map mesh collision),
// collisionSource() (the local scene's collision surfaces), bipedCamera(), playerGroundingIndex(),
// weaponBundles(), animationLibrary() (the active profile's), actors().
import * as T from './three.module.js';
import {updateModelWorld} from './model-world-matrices.js';
import { recordedMotion } from './recorded-motion.js';
import { PlaybackGroundingTimeline, playerCollisionWorld, playerGroundingProfile } from './playback-grounding.js';
import { BodyPoseHistory, historicalBodySample } from './body-pose-history.js';
import { recordedAppearance } from './armor.js';
import { alignHelmet } from './helmet.js';
import { playerTimeline, filmThrottle, filmFacing } from './player-timeline.js';
import { NativePlayerMotion, ShippedPlayerMotion } from './native-player-motion.js';
import { HostedPlayerBodies } from './hosted-player-body.js';
import { playerMovementTraits } from './player-traits.js';
import { NativeLocomotionTimeline, nativeActionDirection, nativeLandingState, nativeLandingDip } from './native-locomotion.js';
import { NativeGroundFitTimeline, nativeLegSolve, nativeFootGroundTurn } from './native-ground-fitting.js';
import { PLAYER_SUPPORT_CLEARANCE } from './playback-airborne.js';
import { NativeFacingTimeline, wrapAngle } from './native-facing.js';
import { crouchTimeline, crouchAt, crouchFlagState } from './first-person-eye.mjs';
import { nativeBodyStance } from './native-body-mode.js';
import { dualHands } from './native-dual-wield.js';
import { unitActionPhase, unitHeatAction, unitRoundAction } from './animations.js';
import { blendDeathEntry } from './corpse-ragdoll-gate.js';
export function createActorPoseSystem(env){
const window=env.window,embedded=env.embedded;
const workerTicking=env.workerTicking??(()=>false);
const motionSource=env.motionSource??(()=>'local'),tileDraw=env.tileDraw??(()=>false);
// env.machineSupport() -> MachineCollision | null (slice/machine-collision.js): device machines in their pose of a tick.
const machineSupport=env.machineSupport??(()=>null);
// env.placedSupport() -> {query(box, callback), key} | null (machine-physics-shapes.js createPlacedSupport): the physics
// shapes of placed scenery, which the structure collision does not hold (a player on Blackout's wall shelves had no floor).
const placedSupport=env.placedSupport??(()=>null);
// env.crateSupport() -> {query(box, callback), key} | null: the page's authored crate triangles (the pose worker only).
const crateSupport=env.crateSupport??(()=>null);
const data=env.data,mapData=env.mapData,mapMesh=env.mapMesh,mapCollision=env.mapCollision,collisionSource=env.collisionSource,bipedCamera=env.bipedCamera,playerGroundingIndex=env.playerGroundingIndex,weaponBundles=env.weaponBundles,animationLibrary=env.animationLibrary,actors=env.actors;
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),q=()=>new T.Quaternion(),axisZ=v(0,0,1);
let crouchTimelines=new Map(),crouchReplay=null;
function crouchTimelineFor(track){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY;
 if(crouchReplay!==replay){crouchTimelines.clear();crouchReplay=replay;}
 let timeline=crouchTimelines.get(track.id);
 if(!timeline){timeline=crouchTimeline(replay.playerInputFrames,track,bipedCamera(),replay.rate.value);crouchTimelines.set(track.id,timeline);}
 return timeline;
}
// Third-person stance (native-body-mode.js); null when the library has no crouch graph (Elites).
function bodyStance(track,clock,library){
 if(!bipedCamera()?.supported||!library.nativeCrouch||!Number.isInteger(track.slot))return null;
 return nativeBodyStance({flagState:crouchFlagState(crouchTimelineFor(track),clock),rate:(window.HaloHost||window.parent).HALO_REPLAY.rate.value,lifetime:track.lifetime,hasCrouch:library.hasNativeCrouch(library.profile.id)});
}
function withBodyStance(frame,track,clock,library){const stance=bodyStance(track,clock,library);if(stance)(frame.nativeBodyStance??={})[track.id]=stance;else if(frame.nativeBodyStance)delete frame.nativeBodyStance[track.id];
 if(window.HaloPrototype?.nativeLocomotion!==false)frame.nativeLocomotion=nativeLocomotion;else delete frame.nativeLocomotion;
 if(embedded&&(window.HaloHost||window.parent).HaloBodyAnimationSource&&clock<(track.end?.[0]??Infinity)&&(frame.order??Infinity)===Infinity)frame.nativeBodyHistory=bodyPoseHistory;else delete frame.nativeBodyHistory;return frame;}
// Native base locomotion per life and clip set (native-locomotion.js; default on, opt out with
// HaloPrototype.nativeLocomotion=false). Per tick: the film command's move direction
// (nativeActionDirection), the stance (bodyStance), the gated playback airborne probe (no grounded
// locomotion while airborne) and the replicated velocity in the body's frame.
// Body facing (native-facing.js; opt out with HaloPrototype.nativeFacing=false): the body holds its
// facing while standing and turns in place past the stationary threshold, and eases toward the aim
// while moving or airborne; its turns become the action's direction. A clip set without decoded
// turns (dual wield, carry) faces the recorded aim, as before.
const locomotionTimelines=new Map(),facingTimelines=new Map();let locomotionReplay=null,locomotionCamera=null,locomotionSource=null;
let groundingReplay=null,groundingSource=null,groundingObjects=false,groundingMachines=null,groundingPlaced=null,groundingCrates=null,groundingWorld=null,groundingIndex=null,groundingSampleKey=null;
const groundingTimelines=new Map();
// Authored crates the map pass still draws (unchanged scenario placements, e.g. Citadel's Forge crates) are
// neither in the authored collision world nor among the placed-object models, so players ran through them
// where MCC's are stopped (2E98E608 ticks 7651, 9680). Their triangles are the map mesh's scenario object
// parts (mapData.scenarioObjectGeometry); the mesh's enabled mask already drops the placements a film object
// replaced. Crates only: scenery parts include shapes with no collision. The pose worker has no map mesh and
// gets the same crates as models (map-variant.js state.support).
// A crate the machine scene poses (a hinged crate: Last Resort's crane, High Ground's wall hatch) is left out: its baked
// upright shape is not where it stands after its hinges are loosened, and the machine support answers for it at every tick.
const posedCrateKeys=()=>{const rows=machineSupport()?.scene?.rows,keys=new Set();if(rows)for(const row of rows)if(row.block==='crates')keys.add('crates:'+row.placement.index);return keys;};
let crateParts=null,cratePartsMap=null,cratePartsRows=null;const crateScratch=[];let crateDepth=0;
// The pose worker's crates (12-17): the page's own baked triangles of the parts above, exported once (authoredCrateExport), so
// both realms' support queries return the same corners in the same order. The worker built them from the crate models instead,
// whose corners differ in the last float digits: a life that touched a crate ended up to 0.11 units apart between the realms.
let crateExport=null;
function authoredCrateExport(){
 const map=mapData(),mesh=mapCollision()?.mesh,rows=machineSupport()?.scene?.rows??null,geometry=mesh?.geometry;if(!geometry?.index||!map?.scenarioObjectGeometry)return null;
 const e=crateExport;if(e&&e.map===map&&e.rows===rows&&e.geometry===geometry)return e.value;
 const posed=posedCrateKeys(),parts=map.scenarioObjectGeometry.parts.filter(p=>p.scenarioPlacement?.kind==='crates'&&!posed.has('crates:'+p.scenarioPlacement.index)).sort((x,y)=>x.start-y.start),source=geometry.attributes.position,index=geometry.index.array;
 const positions=new Float32Array(parts.reduce((n,p)=>n+p.count,0)*3),list=[];let at=0;
 for(const p of parts){const first=at/3;for(let i=p.start;i<p.start+p.count;i++){const v=index[i];positions[3*at]=source.getX(v);positions[3*at+1]=source.getY(v);positions[3*at+2]=source.getZ(v);at++;}list.push([p.scenarioPlacement.index,first,at/3]);}
 let h=2166136261;const bits=new Uint32Array(positions.buffer);for(let i=0;i<bits.length;i++){h^=bits[i];h=Math.imul(h,16777619)>>>0;}
 const value=positions.length?{parts:list,positions,key:list.length+'.'+positions.length/9+'.'+h.toString(16)}:null;
 crateExport={map,rows,geometry,value};return value;
}
function authoredCrateTriangles(box,callback){
 const exported=crateSupport();if(exported)return exported.query(box,callback);
 const map=mapData(),render=mapCollision();if(!render?.tree?.queryTriangleIds)return;
 const rows=machineSupport()?.scene?.rows??null;
 if(cratePartsMap!==map||cratePartsRows!==rows){cratePartsMap=map;cratePartsRows=rows;const posed=posedCrateKeys();crateParts=(map?.scenarioObjectGeometry?.parts||[]).filter(p=>p.scenarioPlacement?.kind==='crates'&&!posed.has('crates:'+p.scenarioPlacement.index)).map(p=>[p.start/3,(p.start+p.count)/3]).sort((x,y)=>x[0]-y[0]);}
 if(!crateParts.length)return;
 const d=crateDepth++;let s=crateScratch[d];if(!s){s={a:new T.Vector3(),b:new T.Vector3(),c:new T.Vector3(),ids:[]};s.collect=t=>{let lo=0,hi=crateParts.length-1;while(lo<=hi){const m=(lo+hi)>>1,r=crateParts[m];if(t<r[0])hi=m-1;else if(t>=r[1])lo=m+1;else{s.ids.push(t);return;}}};crateScratch[d]=s;}
 try{s.ids.length=0;render.tree.queryTriangleIds(box,s.collect);if(!s.ids.length)return;s.ids.sort((x,y)=>x-y);
  const mesh=render.mesh,positions=mesh.geometry.attributes.position,index=mesh.geometry.index.array;
  for(const t of s.ids.slice()){const i=t*3;s.a.fromBufferAttribute(positions,index[i]);s.b.fromBufferAttribute(positions,index[i+1]);s.c.fromBufferAttribute(positions,index[i+2]);callback(s.a,s.b,s.c,-1);}
 }finally{crateDepth--;s.ids.length=0;}
}
function livingCollision(){
 // Placed objects are support too. The authored collision world holds only the map's BSP and
 // instance surfaces, so a player standing on a placed object (a Forge bridge, stairs, a crate)
 // had no contact, was treated as airborne and played the jump pose above it. The map mesh's
 // environment hook (environment.js applyEnvironmentGeometry) already supplies the placed
 // objects' triangles to camera and corpse collision; the support world now delegates to it.
 // Limits: these are the objects' render triangles at their current transforms, not the game's
 // collision models or controller manifold, and a support history rebuilt after a seek sees
 // moving objects where they are now.
 // Device machines (the Last Resort wheel, its lowered crane, gates) are support in their pose of the tick a query is for
 // (MapCollision.atTick; the grounding timeline and the ground fit name it). Without them every player but the film owner
 // (whose motion has its own machine provider) had no floor on a machine: the motor called them airborne, so they held
 // the jump arc above it and the ground fit never ran. A query with no tick (the owner's motion, footsteps) gets none.
 // Limits: the machine's render triangles, not its collision model; only with an authored collision source.
 // Placed scenery with a physics model (placedSupport) is support in every query, with or without a tick: it does not move.
 // Scenery only: crates keep the paths above (their drawn triangles), and scenery without a physics model stays unsolid.
 // Only with an authored collision source, like the machines.
 const source=collisionSource()??null,objects=typeof mapMesh().userData.environmentTriangles==='function',machines=machineSupport()??null,placed=placedSupport()??null,crates=crateSupport()??null;
 if((machines!==groundingMachines||placed!==groundingPlaced||crates!==groundingCrates)&&source===groundingSource&&objects===groundingObjects){groundingMachines=machines;groundingPlaced=placed;groundingCrates=crates;groundingTimelines.clear();locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();legBaseMemo.clear();}
 if(source!==groundingSource||objects!==groundingObjects){groundingMachines=machines;groundingPlaced=placed;groundingCrates=crates;
  if(groundingWorld&&groundingWorld!==mapCollision())groundingWorld.mesh.geometry.dispose();
  groundingSource=source;groundingObjects=objects;groundingWorld=source?playerCollisionWorld(source):mapCollision();
  if(groundingWorld!==mapCollision()){const world=groundingWorld,ma=new T.Vector3(),mb=new T.Vector3(),mc=new T.Vector3();world.mesh.userData.environmentTriangles=(box,callback)=>{mapMesh().userData.environmentTriangles?.(box,callback);authoredCrateTriangles(box,callback);placedSupport()?.query(box,callback);
   const tick=world.tick;if(Number.isFinite(tick))machineSupport()?.box(box.min.toArray(),box.max.toArray(),tick,(a,b,c)=>callback(ma.fromArray(a),mb.fromArray(b),mc.fromArray(c),-1));};}
  groundingTimelines.clear();locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();legBaseMemo.clear();
 }
 return groundingWorld??mapCollision();
}
function bodyAirborne(track,clock){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,collision=livingCollision(),sampling={...data().samplingOptions,interpolateAim:false,order:Infinity,rate:replay?.rate?.value??60};
 const sampleKey=[sampling.interpolate??true,sampling.maxGap??.25,sampling.maxJump??4,sampling.maxSpeed??60,sampling.rate].join('|');
 if(groundingReplay!==replay||groundingIndex!==playerGroundingIndex()||groundingSampleKey!==sampleKey){
  groundingReplay=replay;groundingIndex=playerGroundingIndex();groundingSampleKey=sampleKey;
  groundingTimelines.clear();locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();legBaseMemo.clear();
 }
 if(!track||!Number.isInteger(track.start?.[0]))return null;
 const sim=ownerSimMotion(track),key=sim??track;
 let timeline=groundingTimelines.get(key);
 if(!timeline){timeline=new PlaybackGroundingTimeline(track.start[0],tick=>{
   const sample=(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,tick,sampling);if(!sample?.position)return null;
   const profile=playerGroundingProfile(playerGroundingIndex(),mapData().sourceMapHash,recordedAppearance(track,tick)?.model===1),own=sim?.stateAt(tick);
   return own?{position:own.position,velocity:own.velocity,airborne:own.airborne,profile}:{position:sample.position,velocity:recordedMotion(track,tick).velocity,profile};
  },collision,{rate:sampling.rate});groundingTimelines.set(key,timeline);}
 // Death-entry poses take the last living motor decision, not a second probe
 // of the post-lifetime position with a zeroed recordedMotion result.
 return timeline.at(Math.min(clock,(track.end?.[0]??Infinity)-1));
}
// Body pose airborne state: the motor's (bodyAirborne), and on grounded ticks whose legs still play
// an airborne or land_hard base (the landing tick's airborne base, its 6-tick hold with no move, a hard
// landing: no land clip plays for MP Spartans) the arc held at the last airborne tick's phase.
// The held window is at most 1 landing tick + 6 hold ticks or a 127-tick hard landing; MP Spartan
// hard landings last at most 6 ticks (0.1 s).
const NATIVE_HELD_AIRBORNE_TICKS=24;
function lastMotorAirborne(track,tick,span){
 for(let t=tick;t>=Math.max(track.start[0],tick-span);t--){const a=bodyAirborne(track,t);if(a)return {state:a,tick:t};}
 return null;
}
function bodyPoseAirborne(track,clock){
 const state=bodyAirborne(track,clock);if(!Number.isFinite(clock)||!Number.isInteger(track?.start?.[0]))return state;
 // The pose is airborne exactly while the leg base of this tick is (see the locomotion timeline): not yet on the
 // takeoff tick, still on the landing tick and through a land_hard base, where the arc holds its last phase.
 const tick=Math.floor(clock),base=nativeLegBase(track,tick);if(base==null)return state;
 if(base!=='airborne'&&base!=='land_hard')return null;
 if(state)return withTakeoff(track,tick,clock,state);
 const last=lastMotorAirborne(track,tick-1,NATIVE_HELD_AIRBORNE_TICKS);
 return last?{...last.state,held:true,heldFrom:last.tick}:null;
}
// Takeoff blend: a jump start restarts the unit state-change blend with half the state-change time (0.1333 s, the
// airborne program 1803D060C loads 0x180846B6C; Standoff bffc84a3 owner, all 8 jump starts in ticks 4..1563), so the
// arc blends in from the ground pose of the last grounded tick over 8 ticks (60 Hz), the same smoothstep as the
// landing blend. HaloPrototype.nativeTakeoffBlend=false shows the arc at once.
const NATIVE_TAKEOFF_BLEND_TICKS=8;
function withTakeoff(track,tick,clock,state){
 if(window.HaloPrototype?.nativeTakeoffBlend===false||state.held)return state;
 const tied=t=>{const b=nativeLegBase(track,t);return b==='airborne'||b==='land_hard';};
 let from=-1;for(let t=tick;t>Math.max(track.start[0],tick-NATIVE_TAKEOFF_BLEND_TICKS);t--)if(!tied(t-1)){from=t-1;break;}
 if(from<0)return state;
 const x=Math.min(1,(clock-from)/NATIVE_TAKEOFF_BLEND_TICKS),weight=x*x*(3-2*x);
 return x<1?{...state,takeoff:{from,weight}}:state;
}
// The leg base action of a tick from the life's facing timeline, or null.
// Memoized per (track, tick, owner simulation): the root-motion window (groundFitMovement, 16 ticks) and the
// landing window (bodyLandingBlend, 8 ticks) scan it for every actor on every frame (about 214 facing-state
// reads a frame on Cyberdyne first@5400, measured 2026-11-17). Its inputs are the action source, the weapon
// bundles' clip sets and the facing timelines; the memo is cleared with the facing timelines and whenever a
// weapon bundle is added, so each key still resolves exactly as the uncached call did.
const legBaseMemo=new Map();let legBaseMemoBundles=-1;
function nativeLegBase(track,tick){
 if(window.HaloPrototype?.nativeLocomotion===false)return null;
 if(legBaseMemoBundles!==weaponBundles().size){legBaseMemo.clear();legBaseMemoBundles=weaponBundles().size;}
 const key=track.id+'|'+tick+ownerSimTag(track);
 if(legBaseMemo.has(key))return legBaseMemo.get(key);
 const base=nativeLegBaseNow(track,tick);
 if(legBaseMemo.size>=65536)legBaseMemo.clear();
 legBaseMemo.set(key,base);return base;
}
// The held weapon of a tick (the body animation source's weapon-only lookup when it has one: same result, no action sample).
const heldWeapon=(track,tick)=>typeof locomotionSource?.weapon==='function'?locomotionSource.weapon(track,tick):locomotionSource?.sample(track,tick)?.weapon;
function nativeLegBaseNow(track,tick){
 const weapon=heldWeapon(track,tick);if(dualHands(weapon))return null;
 const library=weaponBundles().get(weapon?.id)?.library||animationLibrary();
 return nativeLocomotion.facingTimeline(track,library.nativeLocomotionClipSet?.())?.state(tick)?.base??null;
}
// Landing blend: the first leg action after an airborne pose blends linearly from the arc pose of
// the tick before over 16 ticks (Cyberdyne 6eef7f40 soft landings, native-locomotion.js header).
const NATIVE_LANDING_BLEND_TICKS=8;
function bodyLandingBlend(track,clock){
 if(!Number.isFinite(clock)||!Number.isInteger(track?.start?.[0]))return null;
 const tick=Math.floor(clock),tied=t=>{const base=nativeLegBase(track,t);return base==='airborne'||base==='land_hard';};
 if(tied(tick))return null;
 // The last tick whose leg base (and so whose pose) was airborne; the leg action starts the tick after.
 let end=-1;for(let t=tick-1;t>=Math.max(track.start[0],tick-NATIVE_LANDING_BLEND_TICKS);t--)if(tied(t)){end=t;break;}
 if(end<0)return null;
 const from=bodyPoseAirborne(track,end);if(!from)return null;
 const x=Math.min(1,(clock-end)/NATIVE_LANDING_BLEND_TICKS),weight=x*x*(3-2*x);
 return x<1?{from:{...from,held:true,heldFrom:from.heldFrom??end},weight}:null;
}
// Biped ground fitting after the body pose (native-ground-fitting.js, 0x180381130; opt out with
// HaloPrototype.nativeGroundFit=false). Per tick: the grounded pass (skipped while airborne or
// seated), the support normal under the recorded origin, unit +0x384 crouch (crouchAt(T-1), see
// firstPersonEyeHeight) and the soft-landing dip of the last landing. The pose terms (pelvis height,
// foot markers, root-movement animation) come from the presented pose.
const groundFitTimelines=new Map();
function supportNormal(collision,position,profile){
 const radius=profile?.radius??.175,minimum=profile?.minimumNormalZ??.64278764,centre=v(position[0],position[1],position[2]+radius);
 let best=null;for(const c of collision.contacts(centre,radius+PLAYER_SUPPORT_CLEARANCE+.0005))if(c.normal.z>minimum&&(!best||c.depth>best.depth))best=c;
 return best?[best.normal.x,best.normal.y,best.normal.z]:[0,0,1];
}
function groundFitTimeline(track){
 bodyAirborne(track,track.start[0]);const grounding=groundingTimelines.get(ownerSimMotion(track)??track);if(!grounding)return null;
 const cached=groundFitTimelines.get(track);if(cached?.grounding===grounding)return cached;
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,rate=replay?.rate?.value??60,end=track.end?.[0]??Infinity,collision=livingCollision();
 const crouch=bipedCamera()?.supported?crouchTimelineFor(track):null,sampling={...data().samplingOptions,interpolateAim:false,order:Infinity,rate};
 const timeline=new NativeGroundFitTimeline(track.start[0],tick=>{
  if(tick>=end||grounding.at(tick))return null;
  const sample=(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,tick,sampling);if(!sample?.position||sample.vehicleSeat)return null;
  const profile=playerGroundingProfile(playerGroundingIndex(),mapData().sourceMapHash,recordedAppearance(track,tick)?.model===1),landing=grounding.landing(tick);
  return {origin:sample.position,rawNormal:typeof collision.atTick==='function'?collision.atTick(tick,()=>supportNormal(collision,sample.position,profile)):supportNormal(collision,sample.position,profile),crouch:crouch?crouchAt(crouch,Math.max(track.start[0],tick-1)):0,
   dip:landing?nativeLandingDip(landing.speed,tick-landing.tick,undefined,rate):0};
 });
 timeline.grounding=grounding;groundFitTimelines.set(track,timeline);return timeline;
}
// Root-movement animation on an active channel (0x18026BEF8): only idle has no frame info; a state
// change keeps the old channel for the 8/30 s blend (16 ticks at 60 Hz).
function groundFitMovement(track,tick){
 for(let t=tick;t>tick-16&&t>=track.start[0];t--)if(nativeLegBase(track,t)!=='idle')return true;
 return false;
}
function applyGroundFit(actor,track,clock){const t0=posePartOn()?performance.now():null;try{return withOwnerSim(track,clock,()=>applyGroundFitNow(actor,track,clock));}finally{posePart('ground-fit',t0);}}
function applyGroundFitNow(actor,track,clock){
 actor.groundFit=null;
 if(window.HaloPrototype?.nativeGroundFit===false||!Number.isFinite(clock)||!Number.isInteger(track?.start?.[0]))return;
 const rig=actor.rig,left=marker(rig,'left_foot'),right=marker(rig,'right_foot');if(!left||!right)return;
 const chain=m=>{const foot=rig.bones[m.bone],calf=foot?.parent,thigh=calf?.parent;return foot&&calf?.isBone&&thigh?.isBone?{foot,calf,thigh}:null;};
 const legs=[chain(left),chain(right)];if(!legs[0]||!legs[1])return;
 const timeline=groundFitTimeline(track);if(!timeline)return;
 const tick=Math.floor(clock);rig.root.updateMatrixWorld(true);
 const origin=rig.root.getWorldPosition(v()),pelvis=rig.bones[0].getWorldPosition(v());
 const frames=[left,right].map(m=>{const bone=rig.bones[m.bone];return {position:bone.localToWorld(v(...m.position)),quaternion:bone.getWorldQuaternion(q()).multiply(q().fromArray(m.rotation))};});
 const pose={pelvisDz:pelvis.z-origin.z,feet:frames.map(f=>({d:[f.position.x-origin.x,f.position.y-origin.y,f.position.z-origin.z]})),movement:groundFitMovement(track,tick)};
 const a=timeline.at(tick,pose);if(!a.now)return;
 const b=clock>tick?timeline.at(tick+1,pose):a,frac=clock-tick,offset=a.offset.map((x,k)=>b.ran?x+(b.offset[k]-x)*frac:x);
 const applied=offset.some(x=>Math.abs(x)>=1e-4);
 actor.groundFit={tick,offset,normal:a.now.normal,dip:a.now.dip,crouch:a.now.crouch,solve:a.now.solve||applied,turnFeet:a.now.turnFeet,movement:pose.movement};
 if(!applied&&!a.now.solve)return;
 // Foot targets in the pre-offset world: the marker's x/y, fitted z, ground-turned rotation.
 const targets=frames.map((f,i)=>({position:f.position.clone().setZ(a.now.feetZ[i]),quaternion:a.now.turnFeet?nativeFootGroundTurn(f.quaternion,a.now.normal,a.now.weights[i]):f.quaternion}));
 if(applied){const p=origin.clone().add(v(...offset));rig.root.position.copy(rig.root.parent?rig.root.parent.worldToLocal(p):p);rig.root.updateMatrixWorld(true);}
 legs.forEach((leg,i)=>{const m=i?right:left,target=targets[i],footQ=target.quaternion.clone().multiply(q().fromArray(m.rotation).invert());
  const scale=leg.foot.getWorldScale(v()).x,footP=target.position.clone().sub(v(...m.position).multiplyScalar(scale).applyQuaternion(footQ));
  nativeLegSolve(leg.thigh,leg.calf,leg.foot,{position:footP,quaternion:footQ});});
}
const rowAt=(rows,tick)=>{let lo=0,hi=rows?.length??0;while(lo<hi){const m=(lo+hi)>>>1;if(rows[m][0]<=tick)lo=m+1;else hi=m;}return lo?rows[lo-1]:null;};
// Whole-body state-change blend from the weapon action channel. halo3.dll restarts the unit's blend (frozen pose,
// 16 ticks) when the action on its replacement channel ends or changes to another one, and when a put-away or a
// ready starts; a fire or grenade action that starts from none does not restart it. Engine channel fields of the
// recording player, film 6eef7f40 ticks 5..305 and 194..1753: ended 12 of 12, changed 17 of 17, put-away/ready
// started 6 of 6, fire/grenade started 0 of 8 (a reload or melee starting from none was not in the recording and
// is left without a restart). The third-person ready lasts 37 ticks there for the magnum, battle rifle and rocket
// launcher (7 of 7), shorter than the first-person clip the action list carries.
const NATIVE_READY_OVERLAY_TICKS=37;
// Overheated spans of each held weapon in engine ticks, from the tag-driven heat state (animated-beta.js
// HaloNativeWeaponHeat). A transition taken from film events is one tick later in the engine, like the fire action
// that causes it; one from the recording player's simulation is on the engine's tick.
const unitHeatSpans=new WeakMap();
function unitHeatSpan(track,weapon,clock){
 const heat=(window.HaloHost||window.parent).HaloNativeWeaponHeat;if(!heat?.transitions||!weapon||window.HaloPrototype?.nativeUnitHeatActions===false)return null;
 let spans=unitHeatSpans.get(heat);
 if(!spans){spans=new Map();
  for(const t of [...heat.transitions].sort((a,b)=>a.clock-b.clock)){const late=t.source==='recorder-fire-simulation'?0:1,rows=spans.get(t.key)??spans.set(t.key,[]).get(t.key),open=rows.at(-1);
   if(t.kind==='overheat')rows.push({enter:t.clock+late,recover:Infinity});else if(t.kind==='overheatExit'&&open&&open.recover===Infinity)open.recover=t.clock+late;}
  unitHeatSpans.set(heat,spans);}
 return spans.get(track.lifetime+'|'+weapon.weaponTagIndex+'|'+weapon.weaponSlot)?.find(x=>clock>x.enter&&clock<x.recover)??null;
}
// The held weapon's latest charging round at a tick (recorder-fire-simulation.js chargeRoundsFor; other players
// only, the recording player's rounds are list actions already).
function unitChargeRound(track,weapon,clock){
 const rounds=window.HaloPrototype?.nativeUnitChargeRounds===false?null:(window.HaloHost||window.parent).HaloRecorderFire?.chargeRoundsFor?.(track.id);if(!rounds?.length||!weapon)return null;
 let lo=0,hi=rounds.length-1,i=-1;while(lo<=hi){const m=lo+hi>>1;if(rounds[m].clock<=clock){i=m;lo=m+1;}else hi=m-1;}
 const r=i>=0?rounds[i]:null;return r&&r.weaponSlot===weapon.weaponSlot&&r.weaponTagIndex===weapon.weaponTagIndex?r:null;
}
// The action the unit is asked to play: the list's, the held weapon's overheat or its latest charging round,
// whichever started last.
function bodyUnitAction(track,clock,sampled,held=false){
 const a=bodyListAction(track,clock,sampled,held),round=unitChargeRound(track,sampled?.weapon,clock);if(!round)return a;
 const rate=(window.HaloHost||window.parent).HALO_REPLAY?.rate?.value??60,library=weaponBundles().get(sampled.weapon.id)?.library||animationLibrary();
 const shot=unitRoundAction(round,clock,rate,library?.profile?.thirdPersonAnimations,library?.clips,sampled.weapon.id);if(!shot)return a;
 return !a||!Number.isInteger(a.start?.[0])||!Number.isFinite(a.age)||round.clock>=a.start[0]+unitActionPhase(a,rate).late?shot:a;
}
function bodyListAction(track,clock,sampled,held=false){
 const rate=(window.HaloHost||window.parent).HALO_REPLAY?.rate?.value??60;let a=sampled?.action??null;
 // A list action that has not shown yet (it starts a tick later in the engine): the unit is still playing what it
 // played on the tick before, one tick further on. Standoff bffc84a3 3321: 'overheating' holds through the tick a
 // forced switch is keyed, where the list's own previous action (the shot) had long been replaced.
 if(a&&Number.isFinite(a.age)&&unitActionPhase(a,rate).phase<0&&window.HaloPrototype?.nativeUnitArmTiming!==false){
  const before=held?null:bodyUnitAction(track,clock-1,locomotionSource?.sample(track,clock-1),true);
  return before&&Number.isFinite(before.age)?{...before,age:before.age+1/rate}:{...a,blendFrom:null};
 }
 const span=unitHeatSpan(track,sampled?.weapon,clock);if(!span)return a;
 const library=weaponBundles().get(sampled.weapon.id)?.library||animationLibrary();
 const heat=unitHeatAction(span,clock,rate,library?.profile?.thirdPersonAnimations,library?.clips,sampled.weapon.id);if(!heat)return a;
 return !a||!Number.isInteger(a.start?.[0])||heat.start[0]>=a.start[0]+unitActionPhase(a,rate).late?heat:a;
}
// The unit's own (third-person) action, as the drawn arms take it (animations.js unitActionPhase / unitBodyAction):
// the kind the unit is playing at a tick, the action before it on the tick a late one has not shown yet.
function overlayActionKind(track,tick,held=false){
 const sampled=locomotionSource?.sample(track,tick),a=bodyUnitAction(track,tick,sampled);if(!a?.kind)return null;
 if(window.HaloPrototype?.nativeOverlayUnitTiming===false)return a.kind==='ready'&&Number.isInteger(a.start?.[0])&&tick>=a.start[0]+NATIVE_READY_OVERLAY_TICKS?null:a.kind;
 if(!Number.isFinite(a.age))return a.kind;
 const library=weaponBundles().get(sampled?.weapon?.id)?.library||animationLibrary(),rate=(window.HaloHost||window.parent).HALO_REPLAY?.rate?.value??60;
 return library.unitBodyAction(a,rate)?.kind??null;
}
// The velocity the legs' channel rate and walk weight read (26CCDC's object velocity, native-locomotion.js): the tick's
// requested ground velocity, before the contact phase trims it. Standoff bffc84a3 owner, engine base channel rate
// (unit +0x1EF4) over every moving tick 8..1000, fed the engine's own per-tick values: the request matches to 0.001
// (152: rate 1.066 from request 2.43 wu/s; the post-contact velocity 2.09 gives 1.007), the post-step velocity is off by
// up to 0.06 after each contact. Inferred from the recording, not traced. The simulation's request when it has one,
// else the film's velocity. HaloPrototype.nativeLegRequest=false reads the post-step velocity.
function legVelocity(sim,track,tick){
 const s=sim?.stateAt(tick);if(!s)return recordedMotion(track,tick).velocity;
 return window.HaloPrototype?.nativeLegRequest!==false&&s.request?s.request:s.velocity;
}
function overlayBlendRestart(track,tick){
 if(window.HaloPrototype?.nativeOverlayBlend===false||!Number.isInteger(tick)||tick<=track.start[0])return false;
 const now=overlayActionKind(track,tick),before=overlayActionKind(track,tick-1);
 return before?now!==before:now==='put_away'||now==='ready';
}
const nativeLocomotion={
 replay(){
  livingCollision();
  const replay=(window.HaloHost||window.parent).HALO_REPLAY;if(!replay||!Array.isArray(replay.playerInputFrames))return null;
  // Stance input changes once the biped camera resolves; cached states would keep the old stance.
  const source=(window.HaloHost||window.parent).HaloBodyAnimationSource;
  if(locomotionReplay!==replay||locomotionCamera!==bipedCamera()||locomotionSource!==source){locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();legBaseMemo.clear();locomotionReplay=replay;locomotionCamera=bipedCamera();locomotionSource=source;}
  return replay;
 },
 setAt(track,tick,fallback){
  if(!fallback?.family||!locomotionSource)return fallback;
  const weapon=heldWeapon(track,tick),library=weaponBundles().get(weapon?.id)?.library;
  if(!library)return null;
  const set=dualHands(weapon)?library.nativeDual?.clipSet():library.nativeLocomotionClipSet();
  return set?.family===fallback.family?set:null;
 },
 facingTimeline(track,set){
  const replay=this.replay();if(!replay||window.HaloPrototype?.nativeFacing===false||!Number.isInteger(track.slot)||!Array.isArray(track.start))return null;
  const sim=ownerSimMotion(track),key=track.id+'|'+(set?.family??set?.id)+ownerSimTag(track);if(facingTimelines.has(key))return facingTimelines.get(key);
  if(!set?.family&&(!set?.turn?.('combat','left')||!set.turn('combat','right'))){facingTimelines.set(key,null);return null;}
  const commands=playerTimeline(replay.playerInputFrames,track),rate=replay.rate.value,end=track.end?.[0]??Infinity;
  const crouch=bipedCamera()?.supported?crouchTimelineFor(track):null,airborne=(p,v,t)=>bodyAirborne(track,t);
  const timeline=new NativeFacingTimeline(track.start[0],tick=>{
   if(tick>=end)return null;
   const selected=this.setAt(track,tick,set);if(!selected)return null;
   const position=rowAt(track.positions,tick),aim=rowAt(track.aims,tick);if(!position||position[7]||!aim)return null;
   const velocity=sim?.stateAt(tick)?.velocity??recordedMotion(track,tick).velocity;
   const mode=crouch&&nativeBodyStance({flagState:crouchFlagState(crouch,tick),rate,lifetime:track.lifetime,hasCrouch:selected.hasCrouch})?.mode==='crouch'?'crouch':'combat';
   const throttleAction=commands.control(tick-1)?.action,throttle=Number.isInteger(throttleAction?.throttleX)&&Number.isInteger(throttleAction?.throttleY)?filmThrottle(throttleAction):null;
   const aimSnap=((throttleAction?.controls??0)&0x800)!==0&&((commands.control(tick-2)?.action?.controls??0)&0x800)===0;
   // The film owner's aim rows trail the owner's commands by a few ticks and repeat (filmOwnerAnchor), so a body
   // yaw turned toward them is not the engine's: against halo3.dll's object forward over ticks 5..305 of 6eef7f40
   // it was off by a median 0.34 deg, p90 4.6, max 6.5, in every turn. The owner's simulation takes the yaw of the
   // command of tick - 1 instead (its body yaw: p90 0.12 deg, max 0.12), and with the simulation present this
   // timeline does the same, so the leg rate (speed along the body's heading) and the blend hold use that yaw.
   const ownAim=sim&&throttleAction&&window.HaloPrototype?.nativeOwnerCommandAim!==false?filmFacing(throttleAction).yaw:null;
   return {aim:Number.isFinite(ownAim)?ownAim:Math.atan2(aim[4],aim[3]),airborne:airborne(position.slice(3,6),velocity,tick),direction:nativeActionDirection(commands,tick),mode,controls:commands.control(tick)?.action?.controls??0,throttle,velocityZ:velocity[2],aimSnap};
  },(mode,side,tick)=>this.setAt(track,tick,set)?.turn(mode,side),{rate,landingState:speed=>nativeLandingState(speed,undefined,Number.isInteger(rate)?rate:60)});
  facingTimelines.set(key,timeline);return timeline;
 },
 timeline(track,set){
  const replay=this.replay();if(!replay||!Number.isInteger(track.slot)||!Array.isArray(track.start))return null;
  const sim=ownerSimMotion(track),key=track.id+'|'+(set.family??set.id)+ownerSimTag(track);let timeline=locomotionTimelines.get(key);if(timeline)return timeline;
  const commands=playerTimeline(replay.playerInputFrames,track),rate=replay.rate.value,end=track.end?.[0]??Infinity,facing=this.facingTimeline(track,set);
  const local=(velocity,yaw)=>{const c=Math.cos(yaw),s=Math.sin(yaw);return [velocity[0]*c+velocity[1]*s,-velocity[0]*s+velocity[1]*c];};
  if(facing)timeline=new NativeLocomotionTimeline(track.start[0],tick=>{
   const selected=this.setAt(track,tick,set);if(!selected)return null;
   const s=facing.state(tick);if(!s||s.action==='outside')return null;
   // The legs play the previous tick's base action (N900 +0x90; the channel updates before this
   // tick's action change): the move quadrant with its 40/50 deg stickiness and 6-tick hold. An
   // airborne or land_hard base keeps the airborne arc (bodyPoseAirborne).
   // The legs play the base action of the same tick. halo3.dll's base channel state against this timeline's base,
   // ticks 194..1753 of Cyberdyne 6eef7f40 (physics probe): airborne/land_hard on the same tick for two other
   // players on all but 10 and 13 ticks (the previous tick's base: 16 and 23 off), move direction changes on the
   // same tick (308, 353, 376...). The motor program leads it by one tick (engine: 1,558 of 1,558), so the takeoff
   // tick still shows the ground action. HaloPrototype.nativeLegBaseDelay=true restores the previous tick's base.
   const b=window.HaloPrototype?.nativeLegBaseDelay===true?facing.state(tick-1)??s:s,base=b?.base;if(base==='airborne'||base==='land_hard')return null;
   return {mode:s.mode,direction:s.action==='turn_left'||s.action==='turn_right'?s.action:base==='move'?b.baseDirection:null,local:local(legVelocity(sim,track,tick),s.facing),clipSet:selected,restart:overlayBlendRestart(track,tick),landing:legLanding(sim,s,tick)};
  },set.clips,{rate});
  else{
   const crouch=set.hasCrouch&&bipedCamera()?.supported?crouchTimelineFor(track):null,airborne=(p,v,t)=>bodyAirborne(track,t);
   timeline=new NativeLocomotionTimeline(track.start[0],tick=>{
    if(tick>=end)return null;
    const selected=this.setAt(track,tick,set);if(!selected)return null;
    const position=rowAt(track.positions,tick),aim=rowAt(track.aims,tick);if(!position||position[7]||!aim)return null;
    const velocity=recordedMotion(track,tick).velocity;
    if(airborne(position.slice(3,6),velocity,tick))return null;
    const mode=crouch&&nativeBodyStance({flagState:crouchFlagState(crouch,tick),rate,lifetime:track.lifetime,hasCrouch:true})?.mode==='crouch'?'crouch':'combat';
    return {mode,direction:nativeActionDirection(commands,tick),local:local(velocity,Math.atan2(aim[4],aim[3])),clipSet:selected};
   },set.clips,{rate});
  }
  if(facing&&window.HaloPrototype?.nativeBlendWorldHold!==false)timeline.bodyYaw=tick=>facing.state(tick)?.facing??NaN;
  locomotionTimelines.set(key,timeline);return timeline;
 },
 // Body facing of a life at a clock for a clip set, or null (aim faces the body).
 facing(track,set,clock){return set?this.facingTimeline(track,set)?.at(clock)??null:null;}
};
// Each life owns a bounded set of composed stance snapshots. Historical
// inventory, aim, velocity, actions and airborne state are sampled together.
const bodyPoseHistories=new Map();
const copyBodyPose=pose=>({...pose,poses:pose.poses.map(p=>({p:p.p.clone(),q:p.q.clone(),s:p.s}))});
function bodyInputsAt(track,clock){
 const replay=nativeLocomotion.replay();if(!replay||clock<track.start[0]||clock>=(track.end?.[0]??Infinity))return null;
 const sampled=locomotionSource?.sample(track,clock),library=weaponBundles().get(sampled?.weapon?.id)?.library||animationLibrary();
 const sample=historicalBodySample((window.HaloHost||window.parent).HaloPlayback,track,clock,replay.rate.value,data().samplingOptions);if(!sample?.position)return null;
 const aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
 const own=ownerSimMotion(track)?.stateAt(Math.floor(clock)),motion=own?{velocity:own.velocity}:recordedMotion(track,clock);
 const facing=window.HaloPrototype?.nativeLocomotion!==false&&!dualHands(sampled?.weapon)?nativeLocomotion.facing(track,library.nativeLocomotionClipSet?.(),clock):null;
 const airborne=facing?bodyPoseAirborne(track,clock):bodyAirborne(track,clock),landing=facing?bodyLandingBlend(track,clock):null;
 const velocity=new T.Vector3(...motion.velocity);velocity.z=0;velocity.applyAxisAngle(axisZ,-(facing?.facing??yaw));
 const stance=bodyStance(track,clock,library),frame={...data(),order:Infinity,nativeBodyHistory:null,nativeLocomotion:window.HaloPrototype?.nativeLocomotion!==false?nativeLocomotion:null,
  nativeBodyStance:{[track.id]:stance},nativeAimYaw:{[track.id]:facing?wrapAngle(yaw-facing.facing):0},nativeLanding:{[track.id]:landing},
  nativeCharacterChannels:{},actorWeapons:{[track.id]:sampled?.weapon},actions:{[track.id]:bodyUnitAction(track,clock,sampled)}};
 return {library,frame,velocity,pitch,airborne,stance};
}
const bodyPoseHistory={pose(track,clock,fallback){return withOwnerSim(track,clock,()=>this.poseNow(track,clock));},
poseNow(track,clock){
 nativeLocomotion.replay();const key=ownerSimMotion(track)??track;let history=bodyPoseHistories.get(key);
 if(!history){const owner={};history=new BodyPoseHistory({rate:(window.HaloHost||window.parent).HALO_REPLAY.rate.value,copy:copyBodyPose,blend:blendDeathEntry,
  stateAt:t=>{const inputs=bodyInputsAt(track,t);return inputs?{...inputs.stance,inputs}:null;},
  evaluate:(t,state)=>{const x=state.inputs;return x.library.withPoseStorage(owner,()=>x.library.thirdPersonPose(track,t,x.frame,x.velocity,x.pitch,x.airborne));}});bodyPoseHistories.set(key,history);}
 const pose=history.at(clock);if(!pose)throw Error('Historical body inputs unavailable for '+track.id+' at '+clock);return pose;
}};
// Native facing of a living third-person Spartan on the standard locomotion path, or null where the
// recorded aim stays the body's facing (native locomotion off, dual wield, no turn clips).
function nativeBodyFacing(track,clock,library){
 if(!embedded||window.HaloPrototype?.nativeLocomotion===false||library.nativeDual&&dualHands(data().actorWeapons?.[track.id]))return null;
 return nativeLocomotion.facing(track,library.nativeLocomotionClipSet?.(),clock);
}
// Elite stance: only for a bundle with verified crouch clips (not campaign sources, not the turret pose).
function eliteStance(track,clock,bundle){
 if(!bundle?.crouchView||!bipedCamera()?.supported||!Number.isInteger(track.slot))return null;
 return nativeBodyStance({flagState:crouchFlagState(crouchTimelineFor(track),clock),rate:(window.HaloHost||window.parent).HALO_REPLAY.rate.value,lifetime:track.lifetime,hasCrouch:true});
}
// Catch-up after a seek or POV change runs in time slices. A fixed 180 ticks per call (three calls a frame) cost
// 90-185 ms per frame for about a second in the app (11-25, Guardian FDB647AF film owner, seeks to 20000 and 11000:
// 540 ticks per frame, 4,000-6,700 ticks to simulate), which froze playback after every seek. A life more than
// NATIVE_MOTION_NEAR ticks behind is stepped for NATIVE_MOTION_SLICE_MS per call; the mirror or the film rows answer meanwhile.
// The callers reach this several times per draw (eye, pose inputs, legs): with a slice per call the draw rate fell from
// about 80 to 41 a second for the 1.5-3 s of a catch-up. One slice, then none for NATIVE_MOTION_REST_MS, whoever asks.
const NATIVE_MOTION_NEAR=12,NATIVE_MOTION_SLICE_MS=2.5,NATIVE_MOTION_REST_MS=6;let nativeMotionSliceEnd=-Infinity;
function nativeMotionCatchUp(motion,target,track=null){
 const started=performance.now();let done=motion.begin+motion.length-1;
 if(done<target&&track&&awaitMotionHandover(track,motion))return false;
 if(started-nativeMotionSliceEnd<NATIVE_MOTION_REST_MS)return done>=target;
 while(done<target){done=Math.min(target,done+4);motion.fill(done);if(performance.now()-started>=NATIVE_MOTION_SLICE_MS)break;}
 nativeMotionSliceEnd=performance.now();
 return done>=target;
}
const NATIVE_MOTION_BLEND=20,NATIVE_MOTION_ANCHOR=Object.freeze({rate:.3,lag:2,deadband:.05}),NATIVE_MOTION_ANCHOR_OTHER=Object.freeze({rate:.6,lag:0,deadband:0});
const nativeMotions=new Map(),nativeOwnerSlots=new WeakMap(),nativeOwnerAnchors=new WeakMap();let nativeMotionKey=null;const nativeMotionBox=new T.Box3();
// Shipped motion (docs/threading-plan.md, multi-view): the sim worker simulates the lives this realm watches
// (every life nativePlayerPosition was asked about in the last two seconds) and ships each tick's new rows;
// the mirrors here answer at(clock) exactly as the worker's simulations do, with no stepping on the render
// thread. A multi-view tile reads only its mirror (the film position while the worker catches up, as the
// local simulation's own catch-up did); the presented view keeps its local simulation warm as the authority
// and reads the mirror while that simulation is catching up (after a POV change or a forward seek).
const shippedMotions=new Map(),motionWatch=new Map(),motionBlends=new Map(),motionStats={shipments:0,rows:0,gaps:0,tileReads:0,tileWaits:0,localReads:0,mirrorAssists:0};
const MOTION_WATCH_MS=2000;
// Hand-over (12-17): after a jump the worker re-simulates the life from its spawn in its own idle time, and this realm's
// simulation takes the finished rows and stepping state (NativePlayerMotion.adopt) instead of stepping the same ticks
// again in slices of the draws (they were ~2.5-5 ms of every draw for up to 1.5 s after a jump). Until then the film
// rows answer, as during the slices. Only while the worker is being asked for ticks (playing), and only for the same support world; with no
// progress for MOTION_HANDOVER_MS, or a refused hand-over, the slices here run as before. HaloPrototype.motionHandover=false
// keeps the slices; motionHandoverCheck=true steps the life here too and compares it (motionStats.handoverCheck).
const MOTION_HANDOVER_MS=400,motionHandovers=new Map();Object.assign(motionStats,{handovers:0,handoverTicks:0,handoversRefused:0,handoverTimeouts:0,handoverMs:0,handoverCheck:null});
function awaitMotionHandover(track,motion){
 if(motion.hosted||window.HaloPrototype?.motionHandover===false||motionSource()!=='worker'||!workerTicking())return false;
 const now=performance.now();let w=motionHandovers.get(track.id);
 if(!w||w.motion!==motion||now-w.asked>1000)motionHandovers.set(track.id,w={motion,since:now,asked:now,progress:now,length:-1,failed:false});
 w.asked=now;motionWatch.set(track.id,now);if(w.failed)return false;
 const mirror=shippedMotions.get(track.id),length=mirror?.lifetime===track.lifetime?mirror.motion?.length??0:0;
 if(length!==w.length){w.length=length;w.progress=now;}
 if(now-w.progress>MOTION_HANDOVER_MS){w.failed=true;motionStats.handoverTimeouts++;return false;}
 return true;
}
function takeMotionHandover(id,mirror,resume,supportKey){
 const w=motionHandovers.get(id),entry=nativeMotions.get(id),motion=entry&&!entry.error?entry.motion:null;
 if(!w||!motion||w.motion!==motion||w.failed)return;
 const before=motion.length;
 if(!mirror.motion||supportKey==null||supportKey!==env.supportKey?.()){w.failed=true;motionStats.handoversRefused++;return;}
 if(before>=mirror.motion.length){motionHandovers.delete(id);return;}
 if(window.HaloPrototype?.motionHandoverCheck===true){motionStats.handoverCheck=compareMotionHandover(id,motion,mirror.motion,resume,motionStats.handoverCheck);motionHandovers.delete(id);return;}
 if(!motion.adopt(mirror.motion,resume)){w.failed=true;motionStats.handoversRefused++;return;}
 motionStats.handovers++;motionStats.handoverTicks+=motion.length-before;motionStats.handoverMs=performance.now()-w.since;motionHandovers.delete(id);
}
// Check: the same ticks stepped here against the worker's rows and state.
function compareMotionHandover(id,motion,source,resume,total){
 const c=total??{lives:0,ticks:0,differentTicks:0,maxPosition:0,list:[]},had=motion.length;motion.fill(source.begin+source.length-1);c.lives++;c.ticks+=source.length;
 let first=-1,max=0,count=0;const widths={positions:3,velocities:3,facings:1,bodies:1,programs:1,groundeds:1,requests:3};
 const differ=i=>Object.keys(widths).filter(k=>{for(let j=0;j<widths[k];j++)if(source[k][i*widths[k]+j]!==motion[k][i*widths[k]+j])return true;return false;});
 for(let i=0;i<source.length;i++){if(!differ(i).length)continue;count++;if(first<0)first=i;for(let k=0;k<3;k++)max=Math.max(max,Math.abs(source.positions[3*i+k]-motion.positions[3*i+k]));}
 c.differentTicks+=count;c.maxPosition=Math.max(c.maxPosition,max);
 const row=(m,i)=>({p:[...m.positions.subarray(3*i,3*i+3)],v:[...m.velocities.subarray(3*i,3*i+3)],r:[...m.requests.subarray(3*i,3*i+3)],f:m.facings[i],b:m.bodies[i],g:m.groundeds[i],a:m.programs[i]});
 if(c.list.length<24)c.list.push({id,begin:source.begin,ticks:source.length,had,count,max,first:first<0?null:source.begin+first,fields:first<0?null:differ(first),worker:first<0?null:row(source,first),local:first<0?null:row(motion,first)});return c;
}
// Hosted player body (slice/hosted-player-body.js): in a realm with the native bridge, the film owner's life is
// moved by halo3.dll's own Havok body instead of the fitted contact model, its rows produced ahead of the clock
// one bridge exchange per tick. Until they reach the clock the reader takes the worker's mirror or the film rows
// (blended in as for any catch-up). The sim worker has no bridge and keeps the fitted body for the owner's legs
// there. A failed session falls back to the fitted body.
// Opt-in (HaloPrototype.hostedPlayerBody=true) since 11-25: the hosted life runs open loop from its spawn, and in the
// app (dist 56d73a1a, Guardian FDB647AF, film owner, ticks 3000..7700) it sat 35-71 wu from the film position, so the
// first-person camera was nowhere near the player; the fitted body stayed within 0.07-0.13 wu on the same ticks.
let hostedBodies=null,hostedReplay=null,hostedFailure=null;const hostedUnitTags=new WeakMap();
function hostedBridge(replay){
 if(window.HaloPrototype?.hostedPlayerBody!==true||hostedFailure)return null;
 const host=window.HaloHost||window.parent,native=host.MCCDesktop?.native;if(typeof native!=='function'||replay?.rate?.value!==60||!replay?.map?.sha256)return null;
 if(hostedReplay!==replay){hostedBodies?.dispose();hostedBodies=null;hostedReplay=replay;}
 if(!hostedBodies){
  let filmId=null;try{filmId=new URL(host.location.href).searchParams.get('film');}catch{}
  if(!filmId)return null;
  // HaloPrototype.hostedPoseTwoPass=false bakes each chunk once, with poses read before its rows exist (film rows).
  hostedBodies=new HostedPlayerBodies(native,{filmId,tickRate:60,mapSha256:replay.map.sha256},{twoPass:window.HaloPrototype?.hostedPoseTwoPass!==false,passes:window.HaloPrototype?.hostedPosePasses,rewind:rewindOwnerSim});
  // A failed exchange leaves the hosted life half-stepped: drop the hosted lives so they rebuild on the fitted body.
  hostedBodies.onFailure=reason=>{hostedFailure=reason;for(const [id,entry] of nativeMotions)if(entry.motion?.hosted)nativeMotions.delete(id);};
 }
 return hostedBodies;
}
// The life's biped definition: the film's unit-create record (decoder native film inputs) for this unit lifetime.
function hostedUnitTag(replay,track){
 let units=hostedUnitTags.get(replay);
 if(!units){units=new Map();const inputs=replay.nativeFilmInputs;if(inputs?.mapHash===replay.map.sha256)for(const r of inputs.records||[])if(r.kind==='unit-create'&&Number.isInteger(r.unitTagIndex))units.set(r.unitLifetime,r.unitTagIndex);hostedUnitTags.set(replay,units);}
 return units.get(track.lifetime)??null;
}
function filmOwnerSlot(replay){
 if(nativeOwnerSlots.has(replay))return nativeOwnerSlots.get(replay);
 const marked=new Set();for(const frame of replay.playerInputFrames||[])for(const a of frame.actions||[])if(a.actionFlags||a.locked)marked.add(a.player);
 const slot=marked.size===1?[...marked][0]:null;nativeOwnerSlots.set(replay,slot);return slot;
}
// The pivot of the ground motion (halo3.dll 180380D60) reads the body's foot markers and pelvis from the pose
// before ground fitting. Here that pose is the track's historical third-person pose (bodyPoseHistory), placed
// at the simulated origin and body yaw. Without it the body-turn term is missing: against the engine's physics
// probe (film 6eef7f40, recording player, no anchor) the flat-ground position error reached 0.2 wu within 100
// ticks, and stayed under 0.02 wu over the same ticks when the engine's own markers drove the pivot.
// HaloPrototype.nativeMotionPose=false leaves it out.
function nativeMotionPose(track){
 if(window.HaloPrototype?.nativeMotionPose===false)return null;
 let feet=null;const point=new T.Vector3();
 // The pose's pelvis and foot points in the body frame (forward, left, up), before they are placed at the
 // simulated origin and body yaw: the film-driven part, which the hosted bake (living-motion-bake) places itself.
 const offsets=tick=>{
  if(!feet){const elite=track.appearance?.[0]?.model===1,rig=(actors().find(a=>a.rig&&a.track?.id===track.id)??actors().find(a=>a.rig&&a.track&&(a.track.appearance?.[0]?.model===1)===elite&&marker(a.rig,'left_foot')))?.rig,found=rig?['left_foot','right_foot'].map(n=>marker(rig,n)):[];if(!found[0]||!found[1])return null;
   feet=found.map(m=>({name:rig.bones[m.bone]?.name,position:m.position}));if(feet.some(x=>!x.name)){feet=null;return null;}}
  let pose=null;try{pose=bodyPoseHistory.pose(track,tick);}catch{return null;}
  if(!pose?.nodes)return null;
  const index=name=>pose.nodes.findIndex(n=>n.name===name),pelvis=index('pelvis'),left=index(feet[0].name),right=index(feet[1].name);if(pelvis<0||left<0||right<0)return null;
  const body=(node,local)=>{point.set(local[0],local[1],local[2]);for(let k=node;k>=0;k=pose.nodes[k].parent){const x=pose.poses[k];point.multiplyScalar(x.s).applyQuaternion(x.q).add(x.p);}return [point.x,point.y,point.z];};
  return {pelvis:body(pelvis,[0,0,0]),leftFoot:body(left,feet[0].position),rightFoot:body(right,feet[1].position)};
 };
 const placed=(tick,frame)=>{
  const q=offsets(tick);if(!q)return null;
  const f=frame.forward,u=frame.up,l=[u[1]*f[2]-u[2]*f[1],u[2]*f[0]-u[0]*f[2],u[0]*f[1]-u[1]*f[0]];
  const world=p=>[0,1,2].map(k=>frame.origin[k]+f[k]*p[0]+l[k]*p[1]+u[k]*p[2]);
  return {pelvis:world(q.pelvis),leftFoot:world(q.leftFoot),rightFoot:world(q.rightFoot)};
 };
 placed.offsets=offsets;return placed;
}
function nativePlayerPosition(track,clock,filmPosition){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,report=state=>{window.slicePreview.nativePlayerMotion=state;return null;};
 if(window.HaloPrototype?.nativePlayerMotion===false)return report({status:'disabled'});
 if(!replay||!Number.isInteger(track?.slot)||!Array.isArray(track.start)||!Number.isFinite(clock))return report({status:'unavailable',reason:'no player life'});
 if(motionSource()==='worker'){
  motionWatch.set(track.id,performance.now());
  if(tileDraw()){const mirror=shippedMotions.get(track.id);motionStats.tileReads++;if(mirror&&mirror.lifetime===track.lifetime)return nativePlayerPositionShipped(track,clock,filmPosition,mirror,report);motionStats.tileWaits++;return report({status:'pending',source:'worker',trackId:track.id,reason:'no rows shipped yet'});}
  motionStats.localReads++;
 }
 // Every other player: their film rows sit a median 0.007..0.018 wu from the engine with no lag (five
 // players, 6,000 ticks of 6eef7f40), and the engine never moves them toward the rows; it simulates them
 // from their commands as well. The same simulation with a firmer, unlagged anchor keeps the rows'
 // accuracy (rate 0.6: xy p50/p90 no worse than the rows for all five) and halves the worst per-tick
 // step errors (p99 0.025..0.036 -> 0.015..0.019 wu).
 const owner=filmOwnerSlot(replay)===track.slot,entry=nativeMotionEntry(track);
 if(entry.error)return report({status:'failed',reason:entry.error});
 const motion=entry.motion,target=Math.min(Math.floor(clock)+1,entry.last),done=motion.begin+motion.length-1;
 if(clock<motion.begin||clock>entry.last)return report({status:'outside-life',trackId:track.id});
 if(motion.live!=null)return report({status:'catching-up',trackId:track.id,simulated:motion.length,remaining:0});
 return nativePlayerPositionNow(track,clock,filmPosition,entry,owner,report);
}
// The film owner's anchor, measured from the film itself. Two films, both against halo3.dll's own positions:
//  lag: the owner's aim rows trail the owner's commands by a whole number of ticks (Cyberdyne 6eef7f40: 3, median
//   yaw error 0.13 deg there against 1.3 and 2.6 beside it; Foundry 6CCBCE29: 2; every other player: 0), and the
//   position rows trail the engine's player by one tick less (offset along the velocity -0.006 wu at 2 ticks on
//   Cyberdyne, +0.002 at 1 on Foundry).
//  trust: rows that jump more than the player can accelerate are not the simulation's positions. Share of moving
//   steps whose second difference exceeds 0.006 wu (twice 9.6 wu/s2 per tick squared): Cyberdyne 9.1 %, rows a
//   median 0.084 wu from the engine even at the right lag; Foundry 1.4 %, rows 0.019 wu. Smooth rows are followed
//   closely (rate 0.6, no deadband: feet xy p50 0.019 / p90 0.033 / max 0.038 on Foundry ticks 1506..3065, where
//   the Cyberdyne setting gave 0.081 / 0.138 / 0.173); jumpy rows keep a deadband (NATIVE_MOTION_ANCHOR).
//   The 5 % line sits between two films only.
function filmOwnerAnchor(replay,slot){
 let cached=nativeOwnerAnchors.get(replay);if(cached?.slot===slot)return cached.anchor;
 let anchor=NATIVE_MOTION_ANCHOR,measured=null;
 try{
  const wrap=d=>{while(d>Math.PI)d-=2*Math.PI;while(d<-Math.PI)d+=2*Math.PI;return d;},errors=[[],[],[],[],[],[]];let turning=0,moving=0,jumps=0;
  for(const track of replay.tracks.filter(t=>t.slot===slot)){
   const timeline=playerTimeline(replay.playerInputFrames||[],track),aims=track.aims||[];
   for(let i=1;i<aims.length&&turning<4000;i++){const r=aims[i],p=aims[i-1];if(r[0]!==p[0]+1)continue;const yaw=Math.atan2(r[4],r[3]);if(Math.abs(wrap(yaw-Math.atan2(p[4],p[3])))<.01)continue;turning++;
    for(let k=0;k<6;k++){const a=timeline.at(r[0]-k)?.action;if(a)errors[k].push(Math.abs(wrap(filmFacing(a).yaw-yaw)));}}
   const at=new Map((track.positions||[]).filter(r=>!r[7]).map(r=>[r[0],r]));
   for(const [t,c] of at){if(moving>=6000)break;const b=at.get(t-1),a=at.get(t-2);if(!a||!b||Math.hypot(c[3]-b[3],c[4]-b[4])<.008)continue;moving++;if(Math.hypot(c[3]-2*b[3]+a[3],c[4]-2*b[4]+a[4])>.006)jumps++;}
  }
  const median=v=>{const x=[...v].sort((a,b)=>a-b);return x.length?x[x.length>>1]:Infinity;},medians=errors.map(median);
  if(turning>=200&&moving>=200){
   let aimLag=0;for(let k=1;k<6;k++)if(medians[k]<medians[aimLag])aimLag=k;
   const lag=Math.max(0,aimLag-1),share=jumps/moving,jumpy=share>.05;
   anchor=Object.freeze(jumpy?{rate:NATIVE_MOTION_ANCHOR.rate,lag,deadband:NATIVE_MOTION_ANCHOR.deadband}:{rate:.6,lag,deadband:0});
   measured={aimLag,jumpShare:share,turning,moving};
  }
 }catch{anchor=NATIVE_MOTION_ANCHOR;}
 nativeOwnerAnchors.set(replay,{slot,anchor,measured});return anchor;
}
// Teleporter sends in a life's film rows (halo3.dll 13FE3C -> 1408D0, native-player-motion.js sendTeleport): film row tick
// -> {position: the arrival row, forward: the receiver's forward}. A send is a step no unit can move (faster than
// TELEPORT_ROW_SPEED, the film sampler's own discontinuity speed) that ends within TELEPORT_ARRIVAL of a live receiver or
// two-way (variant type 11 / 9) whose channel (sharedStorage) has another live sender or two-way (10 / 9): 13FE3C only
// sends to such a partner (140194). Sandbox 0A388466: 51 sends, arrivals 0.00-1.05 wu from the receiver (0.29 typical:
// 1406A8's placement), and on each the game_engine event 0:22 (teleporter used) of the film's player is on the row's tick.
// The departure is not tested against the sender boundary (39959C): one of those 51 left from 33 wu off every placed sender.
const TELEPORT_ROW_SPEED=60,TELEPORT_ARRIVAL=1.5;
const filmTeleportTables=new WeakMap();
function filmTeleports(replay,track){
 let byTrack=filmTeleportTables.get(replay);if(!byTrack)filmTeleportTables.set(replay,byTrack=new Map());
 let table=byTrack.get(track.id);if(table)return table;table=new Map();byTrack.set(track.id,table);
 const variant=replay.mapVariant,scene=variant?.status==='decoded'?variant.scene:null;if(!scene)return table;
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&(a[1]??0)<=(b[1]??0),lives=new Map((variant.runtime?.objects||[]).map(t=>[t.variantIndex,t]));
 const live=(p,key)=>{const t=lives.get(p.variantIndex);return !t||before(t.start,key)&&!(t.end&&before(t.end,key));};
 const placed=[...(scene.objects||[]),...(scene.retainedDefaults||[])].filter(p=>[9,10,11].includes(p.properties?.type)&&Array.isArray(p.position)&&Array.isArray(p.forward));
 if(!placed.length)return table;
 const rows=track.positions||[],rate=replay.rate?.value??60;
 for(let i=1;i<rows.length;i++){
  // Rows of one tick (several ordered updates) count as a one-tick step; the arrival is that tick's last row.
  const a=rows[i-1];let b=rows[i];if(a[7]||b[7]||b[0]<a[0])continue;
  const step=Math.hypot(b[3]-a[3],b[4]-a[4],b[5]-a[5]);if(!(step*rate/Math.max(1,b[0]-a[0])>TELEPORT_ROW_SPEED))continue;
  for(let j=i+1;j<rows.length&&rows[j][0]===b[0]&&!rows[j][7];j++)b=rows[j];
  const key=[b[0],b[1]];let receiver=null,nearest=TELEPORT_ARRIVAL;
  for(const p of placed){if(p.properties.type===10||!live(p,key))continue;const d=Math.hypot(b[3]-p.position[0],b[4]-p.position[1],b[5]-p.position[2]);if(d<nearest){nearest=d;receiver=p;}}
  if(!receiver||!placed.some(p=>p!==receiver&&p.properties.type!==11&&p.properties.sharedStorage===receiver.properties.sharedStorage&&live(p,key)))continue;
  table.set(b[0],{position:b.slice(3,6),forward:[...receiver.forward]});
 }
 return table;
}
// One simulation per life, shared by the first-person eye and (for the film owner) the body pose inputs.
// A landing in progress at a tick (motor M +0x20 != -1, for the half-time state-change blend of the locomotion timeline):
// the owner simulation's own landing (class and length from the impact speed, unit +0x554), else the facing timeline's.
function legLanding(sim,state,tick){
 if(!sim||typeof sim.landing!=='function'||!(tick<sim.begin+sim.length))return !!state?.landing;
 const l=sim.landing(tick);
 return !!l&&l.type!=='none'&&l.age<l.ticks;
}
// Damage pushes on the film owner's own simulation (native-player-motion.js nativeLivingDamagePush): the aftermaths on
// this life with the acceleration flag (bit 7 set, bit 8 clear), magnitude = the map's jpt! +0x40 x the biped's scale
// (assets/melee-struck-materials.json, the table the corpse push reads). HaloPrototype.livingDamagePush=false turns it off.
let livingPushTables=null,livingPushReplay=null,livingPushTable=undefined,livingPushUnitTags=null;
function livingPushSource(replay){
 if(livingPushReplay!==replay){
  livingPushReplay=replay;livingPushTable=undefined;livingPushUnitTags=new Map();
  for(const r of replay?.nativeFilmInputs?.records||[])if(r.kind==='unit-create'&&Number.isInteger(r.unitTagIndex)){if(r.trackId!=null)livingPushUnitTags.set('t'+r.trackId,r.unitTagIndex);if(r.datum!=null)livingPushUnitTags.set('d'+r.datum,r.unitTagIndex);}
  livingPushTables??=fetch(new URL('./assets/melee-struck-materials.json',import.meta.url)).then(r=>r.ok?r.json():null).then(b=>b?.schema==='melee-struck-materials/v1'?b:null).catch(()=>null);
  livingPushTables.then(b=>{if(livingPushReplay===replay)livingPushTable=b?.maps?.[replay?.map?.sha256]??null;});
 }
 return livingPushTable;
}
function livingPushes(replay,track,table){
 const scale=table?.bipedScale?.[livingPushUnitTags.get('t'+track.id)??livingPushUnitTags.get('d'+track.datum)];if(!Number.isFinite(scale))return null;
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1],byTick=new Map();
 for(const e of replay.events||[]){
  if(e.name!=='damage_aftermath'||e.participants?.find(p=>p.index===0)?.datum!==track.datum)continue;
  const at=[e.clock,e.order];if(compare(at,track.start)<0||track.end&&compare(at,track.end)>=0)continue;
  const p=e.payload,direction=p?.field0c?.direction,acceleration=table.acceleration?.[p?.damage?.damageTagIndex??p?.damageDefinition?.tagIndex];
  if(!Array.isArray(direction)||!Number.isFinite(acceleration)||p?.['field34.bit7']!==1||p?.['field34.bit8']===1)continue;
  let rows=byTick.get(e.clock);if(!rows)byTick.set(e.clock,rows=[]);rows.push({direction,magnitude:Math.fround(Math.fround(scale)*Math.fround(acceleration))});
 }
 return byTick.size?tick=>byTick.get(tick)??null:null;
}
// The film owner's melee lunges for its own simulation (native-player-motion.js nativeMeleeLungeTick, the engine's melee
// physics mode). Measured on the Citadel 2E98E608 owner against MCC's own unit:
//  start   a control bit 6 edge at command tick R while a lunging weapon is in hand (the held weapon plays a
//          melee_dash / melee_lunge clip in the action list) that has a target, is not within 8 ticks of the swing before it
//          (still before its hit: 5938 -> 5945 does not lunge) and not within the engine's 1.1 s lunge cooldown of the
//          last lunge (6613 -> 6623, 8618 -> 8629 do not). The mode's first tick is R + 1. A swing without a target
//          moves normally in MCC (5793, 7663, 8390).
//  target  the command's aim-assist target player (targeting record without flag bit 0), else the melee target object
//          the commands carry within 4 ticks of the edge (action +interactionObject), named through the film's
//          aim-assist records (object datum -> player). An object no record names is read as the living player
//          nearest the aim within 3 wu.
//  end     R + 8 (the hammer's blast tick on the unaimed lunges 7650, 9679), or 2 ticks after the owner's first
//          recorded hit when that lands later (aimed lunge 6613: hit 6625, MCC still at rest through 6627). Not traced.
// In app the aimed lunges (aim-assist target) follow MCC (6614: position within 0.17 wu, was 0.42; 8619: 0.04-0.31,
// was 0.49). The unaimed ones (melee target object, 7650 and 9679) start on MCC's ticks at MCC's speed; MCC's owner
// is stopped on their third tick by an authored Forge crate, which the support world lacked (they ran on, 0.49 /
// 0.40 wu off) and now holds (authoredCrateTriangles): 7651 within 0.10 wu, 9680 within 0.03 through the lunge.
// HaloPrototype.livingMeleeLungeUnaimed=false turns the unaimed ones off.
// HaloPrototype.livingMeleeLunge=false turns it off.
const MELEE_MODE_TICKS=8,MELEE_TARGET_WAIT=4,MELEE_TARGET_REACH=3,MELEE_SWING_TICKS=8,MELEE_LUNGE_COOLDOWN=66,MELEE_HIT_REST=2,MELEE_HIT_WAIT=30;
let lungePlayersReplay=null,lungePlayers=null;
function lungeTargetPlayers(replay){
 if(lungePlayersReplay!==replay){lungePlayersReplay=replay;lungePlayers=new Map();
  for(const frame of replay.playerInputFrames||[])for(const a of frame.actions||[]){const g=a.targeting;if(g?.present&&g.objectPresent&&Number.isInteger(g.targetDatum)&&Number.isInteger(g.objectDatum))lungePlayers.set(g.targetDatum>>>0,g.objectDatum);}}
 return lungePlayers;
}
function ownerLunges(replay,track,timeline,sampling,rate){
 const players=lungeTargetPlayers(replay),playback=(window.HaloHost||window.parent).HaloPlayback,sample=(t,tick)=>playback.sampleTrack(t,tick,sampling);
 const bit=a=>(a?.controls>>>6&1)===1,alive=(t,tick)=>t.start[0]<=tick&&(!t.end||tick<t.end[0]);let list=null;
 const unit=(slot,tick)=>replay.tracks.find(t=>t!==track&&t.slot===slot&&alive(t,tick)&&t.positions?.length)??null;
 const last=track.end?.[0]??(replay.playerInputFrames?.at(-1)?.key?.[0]??track.start[0]);
 // The action list is read through the locomotion source (the sample the body pose uses); the list is built on the
 // first tick that finds it.
 const hits=[...new Set((replay.events||[]).filter(e=>e.name==='damage_aftermath'&&e.participants?.find(p=>p.index===1)?.datum===track.datum&&e.participants?.find(p=>p.index===0)?.datum!==track.datum).map(e=>e.clock))].sort((x,y)=>x-y);
 // A lunging weapon is in hand: the weapon held at the edge plays a melee_dash / melee_lunge clip within 40 ticks.
 const armed=new Map(),lungeWeapon=r=>{const id=locomotionSource.sample(track,r+1)?.weapon?.id;if(id==null)return false;if(armed.get(id))return true;
  for(let k=1;k<=40;k++){const x=locomotionSource.sample(track,r+k);if(x?.weapon?.id!==id)break;if(/melee_(dash|lunge)/.test(x.action?.clip||'')){armed.set(id,true);return true;}}return false;};
 const build=()=>{list=[];let swing=-Infinity;
 for(let r=track.start[0];r<last;r++){
  const a=timeline.control(r)?.action;if(!bit(a)||bit(timeline.control(r-1)?.action))continue;
  if(a.controls&1)continue;// melee button held with the trigger: MCC's lunge ends after one tick (5781)
  const busy=r-swing<MELEE_SWING_TICKS;if(!busy)swing=r;
  if(busy||list.length&&r-list.at(-1).request<MELEE_LUNGE_COOLDOWN)continue;
  if(!lungeWeapon(r))continue;
  const g=a.targeting;let target=g?.present&&!(g.flags&1)&&g.objectPresent&&Number.isInteger(g.objectDatum)?unit(g.objectDatum,r):null,source='aim-assist target';
  if(!target&&window.HaloPrototype?.livingMeleeLungeUnaimed!==false)for(let k=0;k<=MELEE_TARGET_WAIT;k++){
   const object=timeline.control(r+k)?.action?.interactionObject;if(object==null)continue;
   const slot=players.get(object>>>0);source='melee target object';
   if(Number.isInteger(slot))target=unit(slot,r);
   else{// not named by any aim-assist record: the living player nearest the aim
    const p=sample(track,r)?.position,yaw=filmFacing(a).yaw,ax=Math.cos(yaw),ay=Math.sin(yaw);let best=-Infinity;source='melee target object (unnamed: nearest the aim)';
    if(p)for(const t of replay.tracks){if(t===track||!(t.slot>=0)||!alive(t,r)||!t.positions?.length)continue;const q=sample(t,r)?.position;if(!q)continue;
     const dx=q[0]-p[0],dy=q[1]-p[1],d=Math.hypot(dx,dy,q[2]-p[2]),h=Math.hypot(dx,dy);if(!(d<=MELEE_TARGET_REACH)||!(h>1e-4))continue;const c=(dx*ax+dy*ay)/h;if(c>.5&&c>best){best=c;target=t;}}
   }
   break;
  }
  if(!target)continue;
  const hit=hits.find(c=>c>=r+2&&c<=r+MELEE_HIT_WAIT);
  list.push({request:r,first:r+1,last:Math.max(r+MELEE_MODE_TICKS,hit==null?0:hit+MELEE_HIT_REST),target,source});
 }
 at.list=list.map(l=>({request:l.request,first:l.first,last:l.last,target:l.target.id,source:l.source}));};
 const at=tick=>{
  if(!list){if(!locomotionSource)return null;build();}
  const l=list.find(x=>tick>=x.first&&tick<=x.last);if(!l)return null;
  const p=alive(l.target,tick-1)?sample(l.target,tick-1)?.position:null,q=p&&alive(l.target,tick-2)?sample(l.target,tick-2)?.position:null;
  return {begin:tick===l.first,target:p?{position:[...p],velocity:q?[(p[0]-q[0])*rate,(p[1]-q[1])*rate,(p[2]-q[2])*rate]:[0,0,0]}:null};
 };
 return at;
}
let nativeMotionSerial=0;
function nativeMotionEntry(track){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,owner=filmOwnerSlot(replay)===track.slot,anchoring=owner?filmOwnerAnchor(replay,track.slot):NATIVE_MOTION_ANCHOR_OTHER;
 const collision=livingCollision(),machines=machineSupport(),key=[replay,collision,machines,placedSupport()??null,crateSupport()??null];
 if(!nativeMotionKey||key.some((x,i)=>x!==nativeMotionKey[i])){nativeMotions.clear();nativeMotionKey=key;}
 let entry=nativeMotions.get(track.id);
 // The owner's life waits for the push table (one fetch per session); the caller reads the film rows meanwhile.
 const pushTable=owner&&window.HaloPrototype?.livingDamagePush!==false?livingPushSource(replay):null;
 if(!entry&&pushTable===undefined)return {error:'damage push table loading'};
 if(!entry){
  try{
   const tree=collision?.tree,mesh=collision?.mesh;if(typeof tree?.queryTriangles!=='function')throw Error('Support collision tree unavailable');
   mesh.updateMatrixWorld();if(!mesh.matrixWorld.equals(new T.Matrix4()))throw Error('Support collision is not in world space');
   const rate=replay.rate?.value??60,sampling={...data().samplingOptions,interpolateAim:false,order:Infinity,rate},timeline=playerTimeline(replay.playerInputFrames||[],track),crouches=crouchTimelineFor(track);
   // A life's first film row and first command can arrive a few ticks after its spawn key: start at the first tick that has both.
   let begin=track.start[0],first=null,command=null;const lastStart=Math.min(begin+120,(track.end?.[0]??Infinity)-1);
   for(;begin<=lastStart;begin++){first=(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,begin,sampling)?.position;command=timeline.at(begin)?.action;if(first&&command)break;}
   // Diagnostic: HaloPrototype.hostedLifeStart={slot,begin,position,velocity} starts the owner's hosted life at a recorded
   // engine state (no film rows before it are simulated), to measure the motion + pose loop apart from the drift since spawn.
   const override=window.HaloPrototype?.hostedLifeStart,overridden=owner&&override?.slot===track.slot&&override.begin>begin&&override.begin<(track.end?.[0]??Infinity)-1&&timeline.at(override.begin)?.action;
   if(overridden){begin=override.begin;first=[...override.position];command=timeline.at(begin).action;}
   if(!first||!command)throw Error('Life start position or command unavailable ('+(first?'no command':'no position')+')');
   // Movement traits (speed / gravity multipliers, e.g. a CTF flag carrier's) from the variant and the carrier rows.
   const traits=playerMovementTraits(replay,track);
   // Start facing: the first owned command's yaw, else (context-0 start) the spawn facing in the replicated aim row.
   const owned=overridden?command:timeline.control(begin)?.action,spawnAim=rowAt(track.aims,begin),startYaw=owned?filmFacing(owned).yaw:spawnAim?Math.atan2(spawnAim[4],spawnAim[3]):filmFacing(command).yaw;
   // Unit control only (playerTimeline.control): a context-0 command never reaches the unit (E4D13), so it moves
   // with no throttle, jump or crouch and keeps its facing until its first owned command.
   // throwStart: the throw grenade request edge (control bit 29, weapon-actions.js throw requests; a command grenade of -1 never throws).
   // OPT-IN again (HaloPrototype.nativeThrowBody=true) since 11-29 night: default playback was reported broken on the build that
   // turned it on, cause not isolated. Why it was turned on: it was opt-in while the hosted bake's leg channel kept
   // its trial rows (rewindOwnerSim): with those gone, the closed loop on Standoff bffc84a3 (owner, own pose, from
   // spawn) stays within 0.014 wu of halo3.dll through tick 600 with the rule and reaches 0.035 by 180 without it (the
   // two throws at 129 and 204). Later it still meets a wall two ticks early at 638 and so lands the 858 jump a tick late.
   const throwBit=a=>(a?.controls>>>29&1)===1;
   const inputs=t=>{const a=timeline.control(t)?.action;if(!a)return null;const m=traits.at(t);return {yaw:filmFacing(a).yaw,throttle:filmThrottle(a),jump:!!(a.controls&2),crouch:crouchAt(crouches,t),speedScale:m.speed,gravityScale:m.gravity,throwStart:window.HaloPrototype?.nativeThrowBody===true&&throwBit(a)&&!throwBit(timeline.control(t-1)?.action)&&a.grenade>=0};};
   // Device machines (the Last Resort wheel, gates, lifts) are objects, not map collision: their triangles join in the
   // pose of the tick being stepped. Without them a player riding the wheel had no floor and hung below the film rows
   // on the anchor alone (0.35 wu low within a second, 0.87 by the next jump: the first-person camera with it).
   // Limits: render triangles, not the machine's collision model; the surface carries no velocity (native-player-motion.js).
   const triangles=(lo,hi,visit,tick)=>{nativeMotionBox.min.set(lo[0],lo[1],lo[2]);nativeMotionBox.max.set(hi[0],hi[1],hi[2]);tree.queryTriangles(nativeMotionBox,(a,b,c)=>visit([a.x,a.y,a.z],[b.x,b.y,b.z],[c.x,c.y,c.z],true));if(machines)machines.box(lo,hi,tick,(a,b,c)=>visit(a,b,c,true));};
   const anchor=t=>(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,t,sampling)?.position??null;
   // Teleporter sends: the film shows the arrival on its row; the owner's rows trail the engine's unit by the anchor lag.
   const sends=filmTeleports(replay,track),teleport=sends.size?t=>sends.get(t+(anchoring.lag|0))??null:null;
   const bipedTag=owner?hostedUnitTag(replay,track):null,hosted=Number.isInteger(bipedTag)&&!!hostedBridge(replay);
   // Hosted: the engine's body carries no anchor (the film rows are the host's delayed view of it).
   if(hosted){const pose=nativeMotionPose(track);entry={motion:new NativePlayerMotion(begin,inputs,{triangles,pose,rate,hosted:true,teleport,start:overridden?{position:[...first],velocity:[...override.velocity],yaw:startYaw,grounded:true}:{position:[...first],yaw:startYaw}}),blend:0,last:(track.end?.[0]??Infinity)-1,bipedTag,poseLocal:pose?.offsets??null};}
   else entry={motion:new NativePlayerMotion(begin,inputs,{triangles,pushes:pushTable?livingPushes(replay,track,pushTable):null,melee:owner&&window.HaloPrototype?.livingMeleeLunge!==false?ownerLunges(replay,track,timeline,sampling,rate):null,pose:nativeMotionPose(track),anchor,anchorRate:owner?window.HaloPrototype?.nativeMotionRate??anchoring.rate:anchoring.rate,anchorLag:anchoring.lag,anchorDeadband:window.HaloPrototype?.nativeMotionDeadband??anchoring.deadband,anchorVerticalDeadband:owner?window.HaloPrototype?.nativeMotionVerticalDeadband??anchoring.vertical??null:null,rate,teleport,start:{position:[...first],yaw:startYaw}}),blend:0,last:(track.end?.[0]??Infinity)-1};
   entry.movementTraits=traits.unresolved;
  }catch(error){entry={error:error.message};}
  entry.serial=++nativeMotionSerial;nativeMotions.set(track.id,entry);
 }
 return entry;
}
// The film owner's body pose inputs come from that simulation. The owner's film rows are the host's delayed view:
// after a landing they hang above the floor for up to 40 ticks (film 6eef7f40, tick 1060: row z 1.935, engine 1.84)
// and their velocity is about 2 ticks late, so support inferred from them held the jump pose 28 and 40 ticks after
// halo3.dll had landed (539-566, 1059-1098). The simulation's motor program disagrees with the engine's on 47-59 of
// 1,559 ticks of that probe, and the engine's leg state is airborne exactly when its program was on the tick before
// (1,558 of 1,558). Inside withOwnerSim the grounding, facing, locomotion and pose history of that life read the
// simulation (position, velocity, program) under their own cache keys; outside it, and while the simulation is
// still catching up, they read the film rows as for every other player. HaloPrototype.nativeOwnerLegs=false opts out.
let ownerSim=null;
const ownerSimMotion=track=>ownerSim&&ownerSim.track===track?ownerSim.motion:null;
const ownerSimTag=track=>ownerSim&&ownerSim.track===track?'|sim'+ownerSim.serial:'';
function ownerSimEntry(track,clock){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY;
 if(window.HaloPrototype?.nativeOwnerLegs===false||window.HaloPrototype?.nativePlayerMotion===false||!embedded||!replay||!Number.isInteger(track?.slot)||!Array.isArray(track.start)||!Number.isFinite(clock)||filmOwnerSlot(replay)!==track.slot)return null;
 let entry=null;try{entry=nativeMotionEntry(track);}catch{return null;}
 if(!entry||entry.error)return null;
 const m=entry.motion,tick=Math.floor(clock),needed=Math.min(clock>tick?tick+1:tick,entry.last);
 if(tick<m.begin||tick>entry.last)return null;
 if(m.live!=null)return needed<=m.live?entry:null;
 const done=m.begin+m.length-1;
 if(m.hosted){hostedBodies?.request(entry,tick);return needed<=done?entry:null;}
 if(needed>done){
  try{if(needed-done>NATIVE_MOTION_NEAR){if(!nativeMotionCatchUp(m,needed,track))return null;}else m.fill(needed);}catch(error){entry.error=error.message;return null;}
 }
 return entry;
}
// A hosted producer replaced the simulation's rows from tick `from` on (hosted-player-body.js: a chunk's trial rows are
// dropped and baked again). Everything integrated from those rows under the simulation's cache keys is forgotten from
// that tick: grounding, facing, the leg channel, the ground fit, the captured blend poses and the leg-base memo. Left in
// place, the leg channel kept the trial pass's rate and walk weight for good: Standoff bffc84a3 owner, after the
// direction change at 146 the clip frame trailed halo3.dll's base channel (unit +0x1EF8) by 0.4-0.6 frames until the
// next action at 260 (rebuilt from the final rows: 0.01-0.03), and the pivot chose the other foot at 262-282.
function rewindOwnerSim(entry,from){
 const m=entry?.motion;if(!m||!Number.isInteger(from))return;
 const tag='|sim'+entry.serial,grounding=groundingTimelines.get(m);
 grounding?.rewind(from);
 for(const t of groundFitTimelines.values())if(grounding&&t.grounding===grounding)t.rewind(from);
 for(const [key,t] of facingTimelines)if(t&&key.endsWith(tag))t.rewind(from);
 for(const [key,t] of locomotionTimelines)if(t&&key.endsWith(tag))t.rewind(from);
 bodyPoseHistories.get(m)?.rewind(from);
 for(const key of legBaseMemo.keys())if(key.endsWith(tag))legBaseMemo.delete(key);
}
function withOwnerSim(track,clock,run){
 if(ownerSim?.track===track)return run();
 const entry=ownerSimEntry(track,clock);if(!entry)return run();
 const outer=ownerSim;ownerSim={track,motion:entry.motion,serial:entry.serial};
 try{return run();}finally{ownerSim=outer;}
}
// The eye's blend from the film row to the simulated position, once a life's simulation has caught up (12-17).
// It used to advance by 1/NATIVE_MOTION_BLEND on every call: two or three calls a draw, so its length followed the draw rate,
// the calls of one draw used different weights, and a stopped view was left part-way until something else drew it (the
// picture then crept on each redraw of the same tick). Now it runs on the wall clock, NATIVE_MOTION_BLEND_MS in all (what 20
// calls came to at 60 draws a second), and a stopped film takes the simulated position at once: there is no motion to hide the
// step in. HaloPrototype.nativeMotionBlendByCalls=true: the per-call blend.
const NATIVE_MOTION_BLEND_MS=150,NATIVE_MOTION_BLEND_STEP_MS=50;
function motionBlendNext(holder,weight){
 const w=typeof window!=='undefined'?window:null;
 if(w?.HaloPrototype?.nativeMotionBlendByCalls===true)return Math.min(1,weight+1/NATIVE_MOTION_BLEND);
 let running=true;try{const t=(w?.HaloHost||w?.parent)?.HaloTransport;if(t&&t.running===false)running=false;}catch{}
 const now=performance.now(),last=holder.blendAt;holder.blendAt=now;
 if(!running)return 1;
 return Math.min(1,weight+(weight>0&&last!=null?Math.min(now-last,NATIVE_MOTION_BLEND_STEP_MS):0)/NATIVE_MOTION_BLEND_MS+(weight>0?0:1e-3));
}
function nativePlayerPositionNow(track,clock,filmPosition,entry,owner,report){
 const motion=entry.motion,target=Math.min(Math.floor(clock)+1,entry.last),done=motion.begin+motion.length-1;
 try{
  if(motion.hosted){
   hostedBodies?.request(entry,Math.floor(clock));
   if(target>done){entry.blend=0;
    const mirror=shippedMotions.get(track.id);if(mirror?.motion&&mirror.lifetime===track.lifetime&&mirror.motion.at(Math.min(clock,mirror.last))){motionStats.mirrorAssists++;return nativePlayerPositionShipped(track,clock,filmPosition,mirror,report);}
    return report({status:'catching-up',source:'hosted',hosted:hostedBodies?{status:hostedBodies.status,failed:hostedBodies.failed,stats:{...hostedBodies.stats}}:null,trackId:track.id,simulated:motion.length,remaining:target-done});}
  }
  else if(target-done>NATIVE_MOTION_NEAR&&!nativeMotionCatchUp(motion,target,track)){entry.blend=0;
   // While this simulation catches up, the worker's mirror of the same life answers when its rows reach the clock.
   const mirror=shippedMotions.get(track.id);if(mirror?.motion&&mirror.lifetime===track.lifetime&&mirror.motion.at(Math.min(clock,mirror.last))){motionStats.mirrorAssists++;return nativePlayerPositionShipped(track,clock,filmPosition,mirror,report);}
   return report({status:'catching-up',trackId:track.id,simulated:motion.length,remaining:target-(motion.begin+motion.length-1)});}
  const state=motion.at(Math.min(clock,entry.last));if(!state)return report({status:'outside-life',trackId:track.id});
  entry.blend=motionBlendNext(entry,entry.blend);
  const w=entry.blend,position=filmPosition?[0,1,2].map(k=>filmPosition[k]+(state.position[k]-filmPosition[k])*w):state.position;
  window.slicePreview.nativePlayerMotion={status:'native',source:motion.hosted?'hosted':'local',movementTraits:entry.movementTraits??null,hosted:motion.hosted&&hostedBodies?{status:hostedBodies.status,stats:{...hostedBodies.stats}}:null,owner,anchor:owner?{rate:motion.anchorRate,lag:motion.anchorLag,deadband:motion.anchorDeadband,measured:nativeOwnerAnchors.get((window.HaloHost||window.parent).HALO_REPLAY)?.measured??null}:null,trackId:track.id,tick:state.tick,simulated:motion.length,blend:w,position:state.position,filmPosition:filmPosition?[...filmPosition]:null,airborne:state.airborne,grounded:state.grounded,landing:motion.landing?.(state.tick)??null,
   difference:filmPosition?Math.hypot(state.position[0]-filmPosition[0],state.position[1]-filmPosition[1],state.position[2]-filmPosition[2]):null};
  return position;
 }catch(error){entry.error=error.message;return report({status:'failed',reason:error.message});}
}
// The mirror's answer for a life (same rows as the worker's simulation; the blend from the film position runs here).
function nativePlayerPositionShipped(track,clock,filmPosition,mirror,report){
 if(mirror.status==='failed'||mirror.status==='unavailable'||mirror.status==='disabled')return report({status:mirror.status,reason:mirror.reason??null,source:'worker',trackId:track.id});
 const m=mirror.motion;if(!m)return report({status:mirror.status??'pending',reason:mirror.reason??null,source:'worker',trackId:track.id});
 if(clock<m.begin||clock>mirror.last)return report({status:'outside-life',source:'worker',trackId:track.id});
 const state=m.at(Math.min(clock,mirror.last));
 if(!state){motionBlends.set(track.id,0);return report({status:'catching-up',source:'worker',trackId:track.id,simulated:m.length,remaining:Math.max(0,Math.min(Math.floor(clock)+1,mirror.last)-m.last)});}
 const w=motionBlendNext(mirror,motionBlends.get(track.id)??0);motionBlends.set(track.id,w);
 const position=filmPosition?[0,1,2].map(k=>filmPosition[k]+(state.position[k]-filmPosition[k])*w):state.position;
 window.slicePreview.nativePlayerMotion={status:'native',source:'worker',owner:!!mirror.owner,anchor:mirror.anchor??null,trackId:track.id,tick:state.tick,simulated:m.length,blend:w,position:state.position,filmPosition:filmPosition?[...filmPosition]:null,airborne:state.airborne,grounded:state.grounded,landing:m.landing?.(state.tick)??null,
  difference:filmPosition?Math.hypot(state.position[0]-filmPosition[0],state.position[1]-filmPosition[1],state.position[2]-filmPosition[2]):null};
 return position;
}
// The lives this realm wants simulated by the worker (asked about within MOTION_WATCH_MS), with the mirrors
// that need a resend from their own length (a shipment that did not continue them).
// Diagnostic: the body-frame pelvis/foot offsets the motion chain's pivot reads for ticks [from, to] of a life (the same
// offsets the hosted bake is sent), evaluated now, so with the life's simulated rows when they cover those ticks.
function nativeMotionPoseOffsets(trackId,from,to){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,track=replay?.tracks?.find(t=>t.id===trackId);if(!track)return null;
 const entry=nativeMotions.get(track.id),offsets=entry?.poseLocal??nativeMotionPose(track)?.offsets;if(!offsets)return null;
 const out={};for(let t=from;t<=to;t++){try{out[t]=offsets(t);}catch{out[t]=null;}}
 return {simulated:entry?.motion?entry.motion.begin+entry.motion.length-1:null,offsets:out};
}
// The simulated state (position, velocity) of a life at a whole tick when a simulation or its mirror already covers it;
// never starts or advances one. Null otherwise.
function simulatedPlayerState(track,tick){
 if(window.HaloPrototype?.nativePlayerMotion===false||!track)return null;
 const mirror=shippedMotions.get(track.id),shipped=mirror?.motion&&mirror.lifetime===track.lifetime?mirror.motion.stateAt(tick):null;if(shipped)return shipped;
 const entry=nativeMotions.get(track.id),motion=entry&&!entry.error?entry.motion:null;
 return motion&&tick>=motion.begin&&tick<motion.begin+motion.length?motion.stateAt(tick):null;
}
function nativeMotionTracks(){
 const now=performance.now(),ids=[];for(const [id,at] of motionWatch){if(now-at>MOTION_WATCH_MS)motionWatch.delete(id);else ids.push(id);}
 const resend={};for(const id of ids){const mirror=shippedMotions.get(id);if(mirror&&mirror.resend!==false&&mirror.resend!=null)resend[id]=mirror.resend;}
 const handover=[];for(const [id,w] of motionHandovers){if(now-w.asked>1000)motionHandovers.delete(id);else if(!w.failed)handover.push(id);}
 return {ids,resend,handover};
}
// Worker side, between ticks: keep stepping the watched lives that have not reached the last clock asked for. True while any is behind.
function nativeMotionContinue(ids,clock,budgetMs){
 const started=performance.now();
 for(const id of ids||[]){
  const entry=nativeMotions.get(id),motion=entry&&!entry.error?entry.motion:null;if(!motion||motion.hosted||motion.live!=null||!(clock>=motion.begin&&clock<=entry.last))continue;
  const target=Math.min(Math.floor(clock)+1,entry.last);let done=motion.begin+motion.length-1;
  try{while(done<target){done=Math.min(target,done+4);motion.fill(done);if(performance.now()-started>=budgetMs){nativeMotionSliceEnd=performance.now();return true;}}}catch(error){entry.error=error.message;}
 }
 return false;
}
// Worker side: the watched lives' states at this clock and their rows not shipped yet (entry.sent), from the
// same simulations the body poses use (withOwnerSim). tracks = the packet's lives at this clock.
function nativeMotionShipment(ids,clock,tracks,handover=null){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,byTrack={},transfer=[];
 for(const id of ids||[]){
  const track=(tracks||[]).find(t=>t.id===id);if(!track){byTrack[id]={id,status:'unavailable',reason:'no life at this tick',lifetime:null,serial:null,begin:null,last:null,rows:null};continue;}
  let status=null;try{nativePlayerPosition(track,clock,null);status=window.slicePreview.nativePlayerMotion;}catch(error){byTrack[id]={id:track.id,status:'failed',reason:String(error?.message??error),lifetime:track.lifetime,serial:null,begin:null,last:null,rows:null};continue;}
  const entry=nativeMotions.get(track.id),motion=entry?.motion??null;
  const record={id:track.id,status:status?.status??'unknown',reason:status?.reason??null,remaining:status?.remaining??null,lifetime:track.lifetime,serial:entry?.serial??null,begin:motion?.begin??null,length:motion?.length??null,last:entry?.last??null,owner:replay?filmOwnerSlot(replay)===track.slot:false,anchor:status?.anchor??null,rows:null};
  if(motion){const from=Number.isInteger(entry.sent)&&entry.sent<=motion.length?entry.sent:0,rows=motion.rows(from);if(rows.count>0){record.rows=rows;transfer.push(rows.positions.buffer,rows.velocities.buffer,rows.facings.buffer,rows.bodies.buffer,rows.programs.buffer,rows.groundeds.buffer,rows.impacts.buffer,rows.landings.buffer,rows.requests.buffer,rows.teleports.buffer);}entry.sent=motion.length;
   // The stepping state behind exactly the rows shipped so far, once the life has reached this clock (see the hand-over above).
   if(handover?.includes(id)&&!motion.hosted&&motion.live==null&&motion.begin+motion.length-1>=Math.min(Math.floor(clock),entry.last))record.resume=motion.resumeState();}
  byTrack[id]=record;
 }
 return {clock,byTrack,transfer};
}
function nativeMotionResend(resend){for(const [key,from] of Object.entries(resend||{})){const entry=nativeMotions.get(Number.isFinite(Number(key))?Number(key):key);if(entry?.motion)entry.sent=Math.max(0,Math.min(from|0,entry.motion.length));}}
// Render side: a shipment's rows go onto the mirrors; a mirror follows the worker's entry (serial, lifetime).
function acceptNativeMotion(shipment){
 if(!shipment?.byTrack)return;motionStats.shipments++;
 for(const [key,record] of Object.entries(shipment.byTrack)){
  // Mirrors are keyed like nativeMotions (the track id as the replay holds it; object keys arrive as strings).
  const id=record.id??(Number.isFinite(Number(key))?Number(key):key);let mirror=shippedMotions.get(id);
  if(!mirror||mirror.serial!==record.serial||mirror.lifetime!==record.lifetime){mirror={serial:record.serial,lifetime:record.lifetime,motion:Number.isInteger(record.begin)?new ShippedPlayerMotion(record.begin):null,last:record.last,owner:record.owner,anchor:record.anchor,status:record.status,reason:record.reason,remaining:record.remaining,resend:false,at:0};shippedMotions.set(id,mirror);motionBlends.delete(id);}
  mirror.status=record.status;mirror.reason=record.reason;mirror.remaining=record.remaining;mirror.last=record.last;mirror.anchor=record.anchor??mirror.anchor;mirror.at=performance.now();
  if(record.rows&&mirror.motion){if(mirror.motion.append(record.rows)){mirror.resend=false;motionStats.rows+=record.rows.count;}else if(mirror.resend===false){mirror.resend=mirror.motion.length;motionStats.gaps++;}}
  // Rows this mirror never saw (a shipment dropped before the embed listened, or ignored): ask for them from here.
  if(mirror.motion&&Number.isInteger(record.length)&&mirror.motion.length<record.length&&mirror.resend===false){mirror.resend=mirror.motion.length;motionStats.gaps++;}
  if(record.resume&&mirror.motion?.length===record.resume.length)takeMotionHandover(id,mirror,record.resume,shipment.supportKey);
 }
}
function marker(rig,name){return rig.data.markers.find(m=>m.name===name)?.instances[0]
 ??(name==='right_hand'&&rig.data.schema==='halo3-elite-base/v1'?rig.data.markers.find(m=>m.name==='right_hand_elite')?.instances[0]:null);}
// The standard living third-person body of a Spartan actor: native facing, stance, airborne arc and landing
// blend, the clip pose written to the rig's bones, helmet alignment. Ground fitting follows (applyGroundFit).
// The bone writes are the only rig access; the inputs are the actor's track, the packet and the timelines here.
const posePartOn=()=>globalThis.HaloPrototype?.drawPhaseTimings===true;function posePart(k,t0){if(t0===null)return;const ms=performance.now()-t0,p=globalThis.__h3PoseParts??(globalThis.__h3PoseParts={}),e=p[k]??(p[k]=[0,0,0]);e[0]+=ms;e[1]=Math.max(e[1],ms);e[2]++;}
function poseStandardBody(actor,track,clock,{rig,aim,yaw,pitch,velocity,localVelocity}){
 const library=actor.library||animationLibrary();let partT=posePartOn()?performance.now():null;
 // The body faces its native facing (native-facing.js); the aim screen turns the upper body by aim - facing.
 const facing=nativeBodyFacing(track,clock,library);let bodyVelocity=localVelocity;actor.facing=facing;posePart('facing',partT);if(partT!==null)partT=performance.now();
 if(facing){rig.root.rotation.set(0,0,facing.facing);updateModelWorld(rig.root);bodyVelocity=velocity.clone().applyAxisAngle(axisZ,-facing.facing);(data().nativeAimYaw??={})[track.id]=wrapAngle(yaw-facing.facing);}
 else if(data().nativeAimYaw)delete data().nativeAimYaw[track.id];
 const poseAirborne=facing?bodyPoseAirborne(track,clock):actor.airborne;(data().nativeLanding??={})[track.id]=facing?bodyLandingBlend(track,clock):null;posePart('airborne-landing',partT);if(partT!==null)partT=performance.now();
 library.withPoseStorage(actor,()=>{const stance=withBodyStance(data(),track,clock,library);posePart('stance',partT);if(partT!==null)partT=performance.now();return library.applyDirect([rig],library.thirdPerson(track,clock,stance,bodyVelocity,pitch,poseAirborne));});alignHelmet(rig,aim);posePart('third-person',partT);
}
// Timeline pre-fill (11-28). A cold pose fills the grounding, facing and locomotion timelines of the life from its start to
// the asked tick (Sandtrap 16-player seek: ~0.75 s of one draw, headless). prefillTimelines(budgetMs, clock) fills them
// ahead in time slices, lives around the clock first, so a seek finds them warm. The fills are the timelines' own fill()
// over the same input closures a draw creates (each tick depends only on earlier ticks and recorded data), so a pre-filled
// timeline holds exactly what the draw would have filled. Not pre-filled: the film owner's lives (their inputs follow the
// owner simulation's catch-up) and anything before the action, heat and fire sources exist; when one of those changes, the
// timelines pre-fill created are dropped (a draw rebuilds them from the new sources) and pre-fill starts over.
// HaloPrototype.nativeTimelinePrefill=false turns it off.
const PREFILL_CHUNK=64,PREFILL_MAX_TICKS=1500000;
const prefill={signature:null,stableSince:0,created:new Set(),cursor:new Map(),done:new Set(),ticks:0,lives:null,livesReplay:null,lastClock:null,stats:{slices:0,ticks:0,ms:0,dropped:0,lives:0}};
function prefillSignature(){
 const host=window.HaloHost||window.parent;
 return [host.HALO_REPLAY,host.HaloBodyAnimationSource,host.HaloNativeWeaponHeat,host.HaloRecorderFire,weaponBundles().size,bipedCamera(),collisionSource()??null];
}
function prefillDrop(){
 for(const [map,key] of prefill.created)if(map.get(key)?.__prefilled)map.delete(key);
 prefill.stats.dropped+=prefill.created.size;prefill.created.clear();prefill.cursor.clear();prefill.done.clear();prefill.ticks=0;legBaseMemo.clear();
}
// The timelines of one life at a tick, created through the draws' own entry points; new ones are marked as pre-fill's.
function prefillLifeTimelines(track,tick){
 const note=(map,key,had)=>{const t=map.get(key);if(t&&!had){t.__prefilled=true;prefill.created.add([map,key]);}return t;};
 const out=[];
 const gHad=groundingTimelines.has(track);bodyAirborne(track,tick);const g=note(groundingTimelines,track,gHad);if(g)out.push(g);
 const weapon=heldWeapon(track,tick),library=weaponBundles().get(weapon?.id)?.library||animationLibrary();
 const set=dualHands(weapon)?library.nativeDual?.clipSet?.():library.nativeLocomotionClipSet?.();
 if(set&&window.HaloPrototype?.nativeLocomotion!==false){
  const key=track.id+'|'+(set.family??set.id)+ownerSimTag(track),fHad=facingTimelines.has(key),lHad=locomotionTimelines.has(key);
  nativeLocomotion.facingTimeline(track,set);nativeLocomotion.timeline(track,set);
  const facing=note(facingTimelines,key,fHad),loco=note(locomotionTimelines,key,lHad);
  if(facing)out.push(facing);if(loco)out.push(loco);
 }
 return out;
}
function prefillTimelines(budgetMs=4,clock=null){
 if(!embedded||window.HaloPrototype?.nativeTimelinePrefill===false)return {state:'off'};
 const host=window.HaloHost||window.parent,replay=host.HALO_REPLAY;
 if(!data()?.samplingOptions)return {state:'no-frame'};
 if(!replay?.tracks||!host.HaloBodyAnimationSource||!host.HaloNativeWeaponHeat?.transitions||!host.HaloRecorderFire||!weaponBundles().size)return {state:'waiting-sources'};
 const sig=prefillSignature(),now=performance.now();
 if(!prefill.signature||sig.some((v,i)=>v!==prefill.signature[i])){if(prefill.created.size)prefillDrop();prefill.signature=sig;prefill.stableSince=now;return {state:'sources-changed'};}
 if(now-prefill.stableSince<3000)return {state:'settling'};
 if(nativeLocomotion.replay()!==replay)return {state:'no-replay'};
 if(prefill.livesReplay!==replay){prefill.livesReplay=replay;const owner=filmOwnerSlot(replay);prefill.lives=replay.tracks.filter(t=>Number.isInteger(t.slot)&&t.slot>=0&&t.slot!==owner&&Array.isArray(t.start)&&Number.isInteger(t.start[0]));}
 const last=Math.max(0,...(replay.playerInputFrames?.length?[replay.playerInputFrames.at(-1).key?.[0]??0]:[0]));
 const at=Number.isFinite(clock)?clock:prefill.lastClock??0;prefill.lastClock=at;
 // A clear elsewhere (collision world, sampling options) empties the maps: those lives start over.
 for(const [track,tick] of prefill.cursor){const g=groundingTimelines.get(track);if(!g||g.begin+g.length-1<tick){prefill.cursor.delete(track);prefill.done.delete(track);}}
 // Lives containing the clock first, then by distance from it.
 const distance=t=>{const s=t.start[0],e=(t.end?.[0]??last+1)-1;return at<s?s-at:at>e?at-e:-1;};
 const order=prefill.lives.filter(t=>!prefill.done.has(t)).sort((a,b)=>distance(a)-distance(b));
 const t0=performance.now();let filled=0;
 for(const track of order){
  if(performance.now()-t0>=budgetMs||prefill.ticks>=PREFILL_MAX_TICKS)break;
  if(ownerSimMotion(track)){prefill.done.add(track);continue;}
  const end=Math.min((track.end?.[0]??last+1)-1,last);if(!(end>=track.start[0])){prefill.done.add(track);continue;}
  let tick=prefill.cursor.get(track)??track.start[0];
  while(tick<end&&performance.now()-t0<budgetMs){
   tick=Math.min(end,tick+PREFILL_CHUNK);
   const lines=prefillLifeTimelines(track,tick);for(const tl of lines)tl.fill(tick);filled+=PREFILL_CHUNK;
  }
  prefill.cursor.set(track,tick);
  if(tick>=end){
   // A complete life keeps its arrays at their length (grow(n) copies the first `length` entries; a later fill grows again).
   for(const tl of prefillLifeTimelines(track,end))if(tl.capacity>tl.length+1)tl.grow(Math.max(1,tl.length));
   prefill.done.add(track);prefill.stats.lives++;
  }
 }
 prefill.ticks+=filled;prefill.stats.slices++;prefill.stats.ticks+=filled;prefill.stats.ms+=performance.now()-t0;
 return {state:order.length?'filling':'complete',filled,remaining:order.length};
}
const prefillStatus=()=>({...prefill.stats,created:prefill.created.size,done:prefill.done.size,lives:prefill.lives?.length??0,ticks:prefill.ticks});
return {simulatedPlayerState,prefillTimelines,prefillStatus,nativeMotionContinue,authoredCrateExport,crouchTimelineFor,bodyStance,withBodyStance,livingCollision,bodyAirborne,bodyPoseAirborne,nativeLegBase,bodyLandingBlend,groundFitTimeline,applyGroundFit,nativeLocomotion,bodyPoseHistory,rewindOwnerSim,bodyInputsAt,nativeBodyFacing,eliteStance,bodyUnitAction,unitHeatSpan,filmOwnerSlot,nativeMotionEntry,nativeMotionPose,nativeMotionPoseOffsets,ownerSimMotion,ownerSimTag,withOwnerSim,nativePlayerPosition,nativeMotionTracks,nativeMotionShipment,nativeMotionResend,acceptNativeMotion,motionStats,shippedMotions,marker,rowAt,poseStandardBody,
 get locomotionSource(){return locomotionSource;},get groundingTimelines(){return groundingTimelines;},get facingTimelines(){return facingTimelines;},get locomotionTimelines(){return locomotionTimelines;}};
}
