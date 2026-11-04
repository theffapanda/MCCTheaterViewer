import {createPlaybackZoomTimeline} from './slice/playback-zoom.js';
import {createRecordedZoomControls,createAcceptedZoomTimeline} from './slice/native-weapon-zoom.js';
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
const at=(rows,key)=>{let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(cmp(rows[m].key,key)<=0)lo=m+1;else hi=m;}return rows[lo-1];};
// Use the exact displayed presentation reconstruction; never relabel it as
// native acceptance. Sampling boundaries is pure and independent of seeking.
export function createRecordedZoomAudio(replay,scene,roster,actions){
 const controls=createRecordedZoomControls(replay,roster),timeline=createPlaybackZoomTimeline(replay,controls,actions),accepted=createAcceptedZoomTimeline(replay),records=[];
 const emit=(track,key,tag,from,to)=>records.push({id:`playback:${track.id}:${key.join(':')}:${tag}:${from}:${to}`,key:[...key],trackId:track.id,weaponTag:tag,fromLevel:from,toLevel:to,weaponLifetime:`presentation:${track.lifetime}:${tag}`,provenance:'recorded-playback',reason:'displayed-zoom-transition'});
 for(const track of replay.tracks){
  const keys=[...track.inventory.map(r=>r.key),...(replay.playerInputFrames||[]).filter(f=>f.actions?.some(a=>a.player===track.slot)).map(f=>f.key),...(replay.nativeFilmInputs?.records||[]).filter(r=>r.trackId===track.id&&r.kind==='weapon-definition').map(r=>r.key)];
  for(const a of actions?.all||[])if(a.trackId===track.id)keys.push(a.start,a.end);
  const ordered=[...new Map(keys.filter(k=>k&&cmp(k,track.start)>=0&&(!track.end||cmp(k,track.end)<0)).map(k=>[k.join(':'),k])).values()].sort(cmp);let prior={tag:null,level:-1};
  for(const key of ordered){
   const inv=at(track.inventory,key),tag=inv?.weapons?.[inv.primary]?.tagIndex,definition=scene.weapons[tag]?.zoom;
   const state=timeline.sample(track,...key,definition,tag),next={tag,level:state?.level??-1};
   if(!accepted.sample(track,...key,tag)){
    if(prior.tag!==tag){if(prior.level>=0)emit(track,key,prior.tag,prior.level,-1);if(next.level>=0)emit(track,key,tag,-1,next.level);}
    else if(prior.level!==next.level)emit(track,key,tag,prior.level,next.level);
   }
   prior=next;
  }
 }
 return {schema:'halo3-recorded-playback-zoom-audio/v1',mapHash:scene.mapHash,filmHash:replay.film?.sha256,records:records.sort((a,b)=>cmp(a.key,b.key)||a.trackId-b.trackId)};
}
