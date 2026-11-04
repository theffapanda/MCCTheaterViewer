// Vehicle ground sounds require an accepted, material-resolved contact record.
// Sparse film body transforms and speed do not establish tire or hull contact.
const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<b[1];
const hash=s=>Array.from(String(s)).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,2166136261);
const validKey=k=>Array.isArray(k)&&k.length===2&&k.every(Number.isFinite);
const validPosition=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const kinds=new Set(['collision','scrape','suspension']);

/**
 * Compile independent, source-bound impulses for the replay audio mixer.
 * input: replay.nativeVehicleContacts (recorded-native-vehicle-contact/v1),
 *        exact-map vehicle-ground-index.json, optional exact-map scene index.
 * output.records: existing mixer-compatible impulse cues with sample identity.
 * No current film is claimed to contain accepted vehicle contacts.
 */
export function createRecordedVehicleGroundAudio(replay,ground,index=ground){
 const mapHash=replay?.map?.sha256,filmHash=replay?.film?.sha256,film=replay?.vehicles,source=replay?.nativeVehicleContacts;
 const stats={inputRecords:source?.records?.length||0,emitted:0,rejected:{},unsupported:['Native wheel contact, tire rolling, skid slip, continuous grinding and suspension compression are absent unless supplied in accepted contact records']};
 const reject=reason=>{stats.rejected[reason]=(stats.rejected[reason]||0)+1;};
 if(!mapHash||!filmHash||ground?.schema!=='halo3-vehicle-ground-audio/v1'||!ground.maps?.[mapHash])throw Error('Exact-map vehicle ground audio bindings required');
 // No accepted contact input means nothing can be emitted; do not require the
 // film vehicle timeline (absent for maps without vehicle-route coverage).
 if(!source)return {schema:'halo3-recorded-vehicle-ground-audio/v1',mapHash,filmHash,records:[],stats};
 if(film?.schema!=='halo3-film-vehicles/v1'||film.mapSha256!==mapHash||film.filmSha256!==filmHash)throw Error('Exact-film vehicle lifetimes required');
 if(source.schema!=='recorded-native-vehicle-contact/v1'||source.mapHash!==mapHash||source.filmHash!==filmHash||!Array.isArray(source.records))throw Error('Vehicle contact input identity mismatch');
 const bindings=ground.maps[mapHash],lifetimes=new Map(film.vehicles.map(v=>[v.id,v])),records=[],seen=new Set();
 for(const event of source.records){
  if(!event||typeof event.id!=='string'||!event.id||seen.has(event.id)){reject('duplicate-or-missing-id');continue;}seen.add(event.id);
  if(!validKey(event.key)||!validPosition(event.position)||!Number.isInteger(event.material)||event.material<0||!kinds.has(event.contactKind)||event.source!=='native-vehicle-contact'){reject('invalid-contact-evidence');continue;}
  const vehicle=lifetimes.get(event.vehicleId);
  if(!vehicle||vehicle.datum!==event.vehicleDatum||before(event.key,vehicle.start)||vehicle.end&&!before(event.key,vehicle.end)){reject('vehicle-lifetime-mismatch');continue;}
  const authored=bindings.vehicles[vehicle.tagIndex];if(!authored){reject('unbound-vehicle');continue;}
  let soundTag=null,materialEffectSlot=null;
  if(event.contactKind==='suspension'){
   if(!(event.compressionVelocity>0)&&!(event.compressionImpulse>0)){reject('missing-compression');continue;}
   soundTag=authored.suspension;
  }else{
   const quantity=event.contactKind==='collision'?event.normalImpulse:event.slidingSpeed;
   if(!(quantity>0)||!Number.isInteger(event.materialEffectSlot)){reject('missing-contact-state');continue;}
   materialEffectSlot=event.materialEffectSlot;
   if(event.contactKind==='collision'&&![11,12].includes(materialEffectSlot)||event.contactKind==='scrape'&&materialEffectSlot!==14){reject('contact-slot-mismatch');continue;}
   const rows=authored.slots[materialEffectSlot];
   if(!rows){reject('unknown-material-effect-slot');continue;}
   const row=rows.find(r=>r.material===event.material);
   if(!row){reject('unbound-material');continue;}
   // Null is an authored silent row. Secondary/sweetener selection needs its
   // own native event and cannot be inferred from a material match.
   soundTag=row.primary;
  }
  if(!soundTag){reject('authored-silence');continue;}
  const sound=bindings.sounds[soundTag],variants=sound?.variants?.filter(v=>index.samples?.[v.sample]);
  if(!sound?.playable||!variants?.length){reject('sample-unavailable');continue;}
  const ranges=[...new Set(variants.map(v=>v.pitchRange))];
  if(ranges.length>1&&!Number.isInteger(event.pitchRange)){reject('missing-native-pitch-range');continue;}
  const chosenRange=event.pitchRange??ranges[0],choices=variants.filter(v=>v.pitchRange===chosenRange);
  if(!choices.length){reject('unbound-pitch-range');continue;}
  const variant=choices[hash(event.id)%choices.length],sample=index.samples[variant.sample];
  if(!sample?.sha256||!sample?.url||!(sample.duration>0)){reject('sample-unavailable');continue;}
  records.push({id:'vehicle-ground:'+event.id,start:event.key[0],order:event.key[1],end:event.key[0]+sample.duration*(replay.rate?.value||60),sample:variant.sample,soundTag,vehicleId:vehicle.id,vehicleTag:vehicle.tagIndex,contactKind:event.contactKind,material:event.material,materialEffectSlot,position:event.position.slice(),gain:Math.pow(10,((sound.gainDb||0)+(variant.gainDb||0))/20),range:sound.range,maxVoices:sound.maxVoices,priority:sound.priority,category:'effects',evidence:'recorded-native-vehicle-contact/authored-material-sound',nativeVerified:false});
 }
 records.sort((a,b)=>a.start-b.start||a.order-b.order||a.id.localeCompare(b.id));stats.emitted=records.length;
 return {schema:'halo3-recorded-vehicle-ground-audio/v1',mapHash,filmHash,records,stats};
}

export async function loadRecordedVehicleGroundAudio(replay,fetcher=fetch){
 const response=await fetcher('audio/vehicle-ground-index.json');if(!response.ok)throw Error('Vehicle ground audio index unavailable');
 const ground=await response.json();return createRecordedVehicleGroundAudio(replay,ground);
}
