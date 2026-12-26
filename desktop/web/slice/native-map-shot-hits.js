// Map impacts of instantaneous shots that the film does not record (D-2c). Halo 3 records
// weapon_fire (event 14) for every round, with a target point only when the round hit an
// object (native-shot-hits.js); projectile impact events 5/6 are recorded for flying
// projectiles only. An instantaneous projectile that hits the structure or instanced geometry
// is resolved locally by projectile collision 0x180387EA8, so the viewer repeats that test:
//  - ray = recorded shot origin + recorded aim (decoder replay.shots). The origin is estimated
//    from the shooter's recorded position, and the aim is the pre-spread fire direction: the
//    error cone 0x180109648 draw is not reproduced (unvalidated);
//  - range = the barrel's projectile maximum range;
//  - tick = the shot's tick plus the round's flight time to the surface (flying-round-hits.js instantRoundTicks);
//  - surfaces = the map's BSP collision resource (extractor MapEffects.ExportMapCollision,
//    collision-surfaces.bin): one-sided unless two-sided (flag 1), wound to face their plane;
//    invisible surfaces (flag 2) are not hit (which collision test flags projectiles pass is
//    untraced); breakable surfaces are hit regardless of their broken state;
//  - effects = native-object-hits.js mapHitCreations (material response, effect type,
//    incidence gate, material effects, projectile impact effect).
// Rounds whose weapon_fire names an object target and barrels with several projectiles per shot are excluded and counted. A
// projectile with a conical spread (shotgun, mauler) hits with each of its pellets (shot-spread.js); pellets that meet a player
// first leave no mark on the map behind. Flying rounds come in as `rounds` (LocalProjectiles.mapRounds): only those of locally
// predicted barrels, whose impacts the film does not record; their hit tick is the flight time to the surface.
// Pure: records are a function of the replay and assets, so seek is an exact rebuild.
import {shotHitRecords} from './native-shot-hits.js';
import {mapHitCreations} from './native-object-hits.js';
import {instantRoundTicks,roundMapImpact} from './flying-round-hits.js';
import {hasConicalSpread,recordedPelletSeeds,shotPellets,bodyBlocks} from './shot-spread.js';

export function parseMapCollision(buffer,meta){
 const v=meta?.vertexCount,t=meta?.triangleCount;
 if(meta?.schema!=='halo3-map-collision/v1'||!Number.isInteger(v)||!Number.isInteger(t)||v<3||t<1)throw Error('Invalid map collision descriptor');
 const bytes=v*12+t*12+t*2+t*2;if(buffer.byteLength<bytes||buffer.byteLength>bytes+3)throw Error('Map collision size mismatch');
 let at=0;const take=(Type,count)=>{const a=new Type(buffer,at,count);at+=count*Type.BYTES_PER_ELEMENT;return a;};
 const positions=take(Float32Array,v*3),indices=take(Uint32Array,t*3),materials=take(Int16Array,t),flags=new Uint8Array(buffer,at,t),sources=new Uint8Array(buffer,at+t,t);
 for(let i=0;i<indices.length;i++)if(indices[i]>=v)throw Error('Map collision index out of range');
 for(let i=0;i<positions.length;i++)if(!Number.isFinite(positions[i]))throw Error('Map collision position not finite');
 return {positions,indices,materials,flags,sources};
}
const SURFACE_TWO_SIDED=1,SURFACE_INVISIBLE=2;
export const mapCollisionTriangleEnabled=collision=>t=>!(collision.flags[t]&SURFACE_INVISIBLE);
// raycastNearest(origin, direction, far) -> {distance, triangle} | null, two-sided, over enabled
// triangles. Back faces of one-sided surfaces are passed through (the ray continues).
function mapShotSurfaceHit(collision,raycastNearest,origin,direction,maximum){
 let start=origin.slice(),travelled=0;
 for(let step=0;step<16&&travelled<maximum;step++){
  const hit=raycastNearest(start,direction,maximum-travelled);if(!hit)return null;
  const t=hit.triangle,i=collision.indices,p=collision.positions,a=i[t*3]*3,b=i[t*3+1]*3,c=i[t*3+2]*3;
  const e1=[p[b]-p[a],p[b+1]-p[a+1],p[b+2]-p[a+2]],e2=[p[c]-p[a],p[c+1]-p[a+1],p[c+2]-p[a+2]];
  let n=[e1[1]*e2[2]-e1[2]*e2[1],e1[2]*e2[0]-e1[0]*e2[2],e1[0]*e2[1]-e1[1]*e2[0]];const l=Math.hypot(...n);if(!(l>0))return null;n=n.map(x=>x/l);
  const facing=n[0]*direction[0]+n[1]*direction[1]+n[2]*direction[2];
  const distance=travelled+hit.distance;
  if(facing<0||collision.flags[t]&SURFACE_TWO_SIDED){
   const normal=facing<0?n:n.map(x=>-x);
   return {distance,position:origin.map((x,k)=>x+direction[k]*distance),normal,triangle:t,material:collision.materials[t],flags:collision.flags[t],source:collision.sources[t]};
  }
  const skip=hit.distance+1e-3;travelled+=skip;start=start.map((x,k)=>x+direction[k]*skip);
 }
 return null;
}
// Creation records for every unrecorded instantaneous round of the film.
// machineSegment(a, b, tick) -> {distance} | null (slice/machine-collision.js): a device machine in its pose of the tick the round arrives.
// A round it stops before the map surface gets no map impact (the machine hit has no collision material to dispatch from).
export function mapShotImpactRecords({shots,events,weapons,dispatch,projectileAssets,collision,raycastNearest,machineSegment=null,rounds=[],tracks=[]}){
 const stats={shots:0,instantaneous:0,objectTargetRecorded:0,multiProjectile:0,pellets:{shots:0,recordedSeeds:0,rays:0,bodyBlocked:0},noOrigin:0,missed:0,hits:0,records:0,rejected:{},grazing:0,machineBlocked:0,hitSources:{structure:0,instance:0},flying:{rounds:0,missed:0,machineBlocked:0,hits:0}};
 const records=[];
 if(!collision||!dispatch)return {records,stats};
 const byWeapon=new Map(Object.values(weapons||{}).map(w=>[w.weaponTagIndex,w]));
 const projectilesByTag=new Map(dispatch.projectiles.map(p=>[p.tagIndex,p])),assetsByPath=new Map((projectileAssets||[]).map(p=>[p.path,p]));
 const objectTargets=new Set();
 for(const event of events||[])if(event.type===14)for(const r of shotHitRecords(event))if(r.localPosition&&r.projectileIndex===0)objectTargets.add(event.sourceBit);
 let seeds=null;
 // Film positions of the living players other than the shooter at a tick.
 const playersAt=(clock,shot)=>{const out=[];for(const t of tracks||[]){if(t.id===shot.trackId||t.lifetime===shot.lifetime||shot.datum&&t.datum===shot.datum||t.start[0]>clock||t.end&&t.end[0]<clock)continue;const rows=t.positions||[];let lo=0,hi=rows.length;while(lo<hi){const m=lo+hi>>1;if(rows[m][0]<=clock)lo=m+1;else hi=m;}const r=rows[lo-1];if(r)out.push([r[3],r[4],r[5]]);}return out;};
 for(const shot of shots||[]){
  stats.shots++;
  const barrel=byWeapon.get(shot.weaponTagIndex)?.barrels?.[shot.barrel||0];
  if(!barrel?.instantaneous)continue;stats.instantaneous++;
  const conical=projectilesByTag.get(barrel.projectileTagIndex)?.conicalSpread,pellets=hasConicalSpread(conical);
  // A single round that reached a unit stops there; pellets pass beside it.
  if(shot.unitHit&&!pellets){stats.objectTargetRecorded++;continue;}
  if(!pellets&&objectTargets.has(shot.sourceBit)){stats.objectTargetRecorded++;continue;}
  if((barrel.projectilesPerShot??1)!==1){stats.multiProjectile++;continue;}
  const origin=shot.origin,d=shot.direction,l=d&&Math.hypot(...d);
  if(!Array.isArray(origin)||!origin.every(Number.isFinite)||!(l>0)){stats.noOrigin++;continue;}
  const direction=d.map(x=>x/l),maximum=barrel.maximumRange>0?barrel.maximumRange:1000;
  let rays=[direction],players=null;
  if(pellets){
   const set=shotPellets(conical,shot,direction,seeds??=recordedPelletSeeds(events));rays=set.directions;players=playersAt(shot.clock,shot);
   stats.pellets.shots++;stats.pellets.rays+=rays.length;if(set.recorded)stats.pellets.recordedSeeds++;
  }
  for(const [pellet,direction]of rays.entries()){
  const hit=mapShotSurfaceHit(collision,raycastNearest,origin,direction,maximum);
  if(!hit){stats.missed++;continue;}
  if(players?.some(feet=>bodyBlocks(origin,direction,hit.distance,feet))){stats.pellets.bodyBlocked++;continue;}
  const clock=shot.clock+instantRoundTicks(barrel,hit.distance);
  if(machineSegment&&machineSegment(origin,hit.position,clock)){stats.machineBlocked++;continue;}
  stats.hits++;stats.hitSources[hit.source===1?'instance':'structure']++;
  const projectile=projectilesByTag.get(barrel.projectileTagIndex),assets=projectile&&assetsByPath.get(projectile.path);
  if(!projectile||!assets){const reason=!projectile?'projectile-not-in-dispatch':'projectile-responses-unavailable';stats.rejected[reason]=(stats.rejected[reason]||0)+1;continue;}
  // Recorder shots (recorder-fire-simulation.js) have no film source bit.
  const id=(shot.sourceBit!=null?`map-shot:${shot.sourceBit}`:`map-shot:recorder:${shot.lifetime}:${shot.clock}:${shot.weaponSlot}:${shot.barrel||0}`)+(pellets?`:p${pellet}`:'');
  const result=mapHitCreations({dispatch,projectile,projectileAssets:assets,hit:{...hit,direction},key:[clock,shot.order],id,speed:barrel.initialVelocity??null});
  if(result.reason==='grazing-incidence'){stats.grazing++;continue;}
  if(!result.records?.length){const reason=result.reason||'no-effects';stats.rejected[reason]=(stats.rejected[reason]||0)+1;continue;}
  for(const r of result.records)records.push({...r,lead:shot.recorderFire?1:0,sourceBit:shot.sourceBit,surfaceTriangle:hit.triangle,surfaceSource:hit.source===1?'instance':'structure'});
  }
 }
 for(const round of rounds||[]){
  stats.flying.rounds++;
  const {barrel}=round,impact=roundMapImpact({...round,surfaceAt:(o,d,far)=>mapShotSurfaceHit(collision,raycastNearest,o,d,far)});
  if(!impact){stats.flying.missed++;continue;}
  const clock=Math.max(round.key[0],Math.ceil(round.key[0]+impact.ticks-(round.lead||0)));
  if(machineSegment&&machineSegment(round.origin,impact.hit.position,clock)){stats.flying.machineBlocked++;continue;}
  stats.flying.hits++;
  const projectile=projectilesByTag.get(barrel.projectileTagIndex),assets=projectile&&assetsByPath.get(projectile.path);
  if(!projectile||!assets){const reason=!projectile?'projectile-not-in-dispatch':'projectile-responses-unavailable';stats.rejected[reason]=(stats.rejected[reason]||0)+1;continue;}
  const result=mapHitCreations({dispatch,projectile,projectileAssets:assets,hit:{...impact.hit,direction:impact.direction},key:[clock,round.key[1]],id:'map-round:'+round.id,speed:impact.speed});
  if(result.reason==='grazing-incidence'){stats.grazing++;continue;}
  if(!result.records?.length){const reason=result.reason||'no-effects';stats.rejected[reason]=(stats.rejected[reason]||0)+1;continue;}
  for(const r of result.records)records.push({...r,lead:1,sourceBit:round.sourceBit,surfaceTriangle:impact.hit.triangle,surfaceSource:impact.hit.source===1?'instance':'structure'});
 }
 stats.records=records.length;
 return {records,stats};
}
