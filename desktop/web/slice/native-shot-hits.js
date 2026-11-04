// Recorded shot targets in Halo 3 weapon_fire (queue event 14), halo3.dll retail
// b209d845. Pure: no renderer state, so seek/restore is a rebuild (contract C4).
//
// Native rule:
//  - Decode 0x90d84 carries up to 4 shot records (event+0xD4 count, stride 0x20 at
//    +0xD8): +0 projectile index (0..3), +4 positionPresent, +8 node-relative
//    position, +0x14 node, +0x18 reference index, +0x1C field1aPresent, +0x1E field1a.
//  - Apply 0x1800910D0..913D2 resolves the reference datum (0x52030), checks
//    node < object+0x136/0x34, and transforms the position by that node's 4x3
//    matrix at object+0x138+node*0x34 (0x120998), giving a world point.
//  - Barrel fire 0x1803683A0 (via 0x18035EC84, predicted=1): for projectile index i,
//    0x1803695B7..369648 finds the record with positionPresent and index i and
//    sets direction = normalize(point - projectile origin), replacing the error
//    direction from 0x180109648. The gate byte [rsp+43h] is 1 for this call in
//    every simulation mode (0x1803684EE..180368618).
//  - With no record, 0x180109648 rotates the aim by an angle drawn in
//    [min, max] error from the LCG seed*0x19660D+0x3C6EF35F at TLS block +0x550.
//    The film records that state per update (flmh +0x130 seed, update
//    `random` before simulation), but which draw a shot uses is unvalidated
//    (native-shot-spread.js), so these directions stay unreproduced unless
//    both error bounds are zero (rotation 0).
const finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);

// Records of one decoded weapon_fire event. Records without a resolvable
// reference are kept with targetDatum null (apply skips their position).
export function shotHitRecords(event){
 const p=event?.payload;if(event?.type!==14||!p)return [];
 const refs=[];for(let i=0;i<(p.referenceCount|0);i++)refs.push({kind:p[`reference${i}.kind`],datum:p[`reference${i}.datum`]});
 const records=[];
 for(let i=0;i<(p.shotCount|0);i++){
  const n='shot'+i,index=p[n+'.field00'];
  // Apply 0x180091325 drops records whose projectile index is above 3.
  if(!Number.isInteger(index)||index<0||index>3)continue;
  const record={key:[event.clock,event.order],sourceBit:event.sourceBit,shooterDatum:event.participants?.[0]?.datum??null,
   weaponTagIndex:p.weaponDefinition?.tagIndex??null,barrel:p.barrel,projectileIndex:index,
   targetDatum:null,referenceKind:null,node:null,localPosition:null,field1a:p[n+'.field1aPresent']?p[n+'.field1a']:null};
  if(p[n+'.positionPresent']){
   const ref=refs[p[n+'.referenceIndex']],xyz=p[n+'.position']?.xyz;
   if(ref&&Number.isInteger(ref.datum)&&finite3(xyz)){
    record.targetDatum=(ref.datum>>>0).toString(16).padStart(8,'0');record.referenceKind=ref.kind;
    record.node=p[n+'.node'];record.localPosition=xyz.slice();
   }
  }
  if(record.localPosition||record.field1a!==null)records.push(record);
 }
 return records;
}

// 0x120998: world = node 4x3 transform of the local point. nodeWorld is a
// column-major 4x4 (Three.js Matrix4.elements) of the target node at the apply tick.
export function shotHitWorldPoint(record,nodeWorld){
 if(!record?.localPosition||!Array.isArray(nodeWorld)&&!(nodeWorld instanceof Float32Array||nodeWorld instanceof Float64Array))return null;
 const [x,y,z]=record.localPosition,m=nodeWorld;
 const w=[m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];
 return w.every(Number.isFinite)?w:null;
}

// 0x1803695E7..369648: direction toward the recorded point. A zero-length
// offset leaves the native normalize undefined, so return null.
export function shotHitDirection(origin,point){
 if(!finite3(origin)||!finite3(point))return null;
 const d=point.map((v,i)=>v-origin[i]),l=Math.hypot(...d);
 return l>1e-8?d.map(v=>v/l):null;
}

// How a projectile's direction is decided when no record names it.
// errorAngles: the barrel's single-wield error bounds in radians [min,max].
export function unrecordedShotDirection(errorAngles){
 if(!Array.isArray(errorAngles)||errorAngles.length!==2||!errorAngles.every(Number.isFinite))return {status:'unknown',reason:'barrel-error-angles-unavailable'};
 if(errorAngles[0]===0&&errorAngles[1]===0)return {status:'recorded-aim'};
 return {status:'seed-dependent',reason:'0x180109648 draws from the TLS+0x550 LCG; the per-shot draw index is not validated'};
}

// Film summary: how many fire events and projectiles have a recorded target.
export function shotHitCoverage(events){
 let fire=0,withRecords=0,positioned=0;const byWeapon=new Map();
 for(const event of events||[]){if(event?.type!==14)continue;fire++;
  const records=shotHitRecords(event),hits=records.filter(r=>r.localPosition).length;
  if(records.length)withRecords++;positioned+=hits;
  const key=event.payload?.weaponDefinition?.tagIndex??null,row=byWeapon.get(key)||{fire:0,positioned:0};row.fire++;row.positioned+=hits;byWeapon.set(key,row);
 }
 return {fireEvents:fire,eventsWithRecords:withRecords,positionedRecords:positioned,byWeapon:Object.fromEntries(byWeapon)};
}
