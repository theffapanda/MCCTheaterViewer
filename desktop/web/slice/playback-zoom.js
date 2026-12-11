import {nativeZoomMagnification,nativeZoomCameraFov} from './native-weapon-zoom.js';

const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
const at=(rows,key)=>{let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(compare(rows[mid].key,key)<=0)lo=mid+1;else hi=mid;}return rows[lo-1];};
const blocking=new Set(['reload','reload_enter','reload_continue','reload_exit','melee','put_away','ready']);

// Presentation reconstruction from recorded controls and the viewer's action
// timeline. This does not publish native accepted-state or native audio events.
export function createPlaybackZoomTimeline(replay,controls,actions){
 const selections=new Map(),blocks=new Map();
 for(const track of replay.tracks){
  const rows=[];let previous=null;
  for(const row of track.inventory||[]){
   const w=row.weapons?.[row.primary],identity=JSON.stringify([row.primary,w?.tagIndex,w?.variant,w?.flags]);
   if(identity!==previous){rows.push({key:[...row.key],tag:w?.tagIndex??null});previous=identity;}
  }
  selections.set(track.id,rows);
 }
 // A same-tag replacement may leave the displayed inventory signature intact.
 // Use the decoded allocation boundary when it is available.
 const tracks=new Map(replay.tracks.map(t=>[t.id,t]));
 for(const record of replay.nativeFilmInputs?.records||[]){
  if(record.kind!=='weapon-definition')continue;
  const track=tracks.get(record.trackId),inventory=track&&at(track.inventory||[],record.key);
  if(inventory?.primary===record.slot)selections.get(track.id).push({key:[...record.key],tag:record.tagIndex===-1?null:record.tagIndex});
 }
 for(const rows of selections.values())rows.sort((a,b)=>compare(a.key,b.key));
 for(const action of actions?.all||[])if(blocking.has(action.kind)){
  const rows=blocks.get(action.trackId)||[];rows.push(action);blocks.set(action.trackId,rows);
 }
 // Merge overlapping interruptions; sampling and reverse seeking stay pure.
 for(const [id,rows]of blocks){
  rows.sort((a,b)=>compare(a.start,b.start));const merged=[];
  for(const row of rows){const last=merged.at(-1);if(last&&compare(row.start,last.end)<=0){if(compare(row.end,last.end)>0)last.end=[...row.end];}else merged.push({key:[...row.start],end:[...row.end]});}
  blocks.set(id,merged);
 }
 return {sample(track,clock,order=Infinity,definition,weaponTag){
  if(!definition||definition.levels<=0)return null;
  const requested=controls.sample(track,clock,order);if(!requested)return null;
  const key=[clock,order],selection=at(selections.get(track.id)||[],key);
  if(!selection||selection.tag!==weaponTag)return null;
  const interruption=at(blocks.get(track.id)||[],key);
  const interrupted=interruption&&compare(key,interruption.end)<0;
  const fresh=compare(requested.key,selection.key)>=0;
  const level=fresh&&!interrupted&&requested.level>=0&&requested.level<definition.levels?requested.level:-1;
  let since=requested.levelKey||requested.key;const levelSince=since;
  if(compare(selection.key,since)>0)since=selection.key;
  if(interruption&&compare(interruption.end,key)<=0&&compare(interruption.end,since)>0)since=interruption.end;
  const selectionReset=selection&&requested.previousKey&&compare(selection.key,requested.previousKey)>0;
  const resumedAfterBlock=interruption&&compare(interruption.end,key)<=0&&compare(requested.key,interruption.end)<0;
  // The level a change came from only applies to the blend that starts at that change. When the clock was
  // restarted by a weapon selection or the end of a reload/melee, there is no blend from the old level
  // (halo3.dll held 95 deg through ticks 2722 and 3015 of 6eef7f40, slot 1, where this blended up from 23.8).
  const fromLevel=fresh&&!interrupted&&!selectionReset&&!resumedAfterBlock&&since===levelSince?(requested.previousLevel??-1):-1;
  // A reload, melee, put-away or ready that starts while zoomed does not snap the camera back: halo3.dll blends
  // out over the zoom time from the tick the action starts (6eef7f40's map-mate film bffc84a3, slot 1: reloads at
  // 3282 and 3985, FOV 47.5 on that tick, then 47.7, 49.2 ... 95 twelve ticks later, with the zoom command still held).
  if(interrupted){
   const held=controls.sample(track,interruption.key[0],interruption.key[1]);
   if(held&&held.level>=0&&held.level<definition.levels&&compare(held.key,selection.key)>=0&&compare(selection.key,interruption.key)<=0)
    return {definition,level:-1,fromLevel:held.level,provenance:'recorded-playback',trackId:track.id,weaponTag,key:[...interruption.key],hudElapsedMs:Math.max(0,(clock-interruption.key[0])*1000/replay.rate.value)};
  }
  return {definition,level,fromLevel,provenance:'recorded-playback',trackId:track.id,weaponTag,key:[...since],hudElapsedMs:Math.max(0,(clock-since[0])*1000/replay.rate.value)};
 }};
}

export function resolvePlaybackZoom({definition,level,fromLevel,hudElapsedMs,baseFovRadians,provenance}){
 if(provenance!=='recorded-playback')throw Error('Recorded playback zoom required');
 const magnification=nativeZoomMagnification(definition,level);
 const camera=nativeZoomCameraFov({definition,level,fromLevel,hudElapsedMs,baseFovRadians});
 return {level,magnification,...camera,weaponZoom:level>=0&&level<definition.levels,provenance};
}

export function playbackScopeZoom(state){
 if(state?.provenance!=='recorded-playback'||!Number.isInteger(state.level)||!Number.isInteger(state.definition?.levels))return null;
 const supported=state.definition.levels>0,active=supported&&state.level>=0&&state.level<state.definition.levels;
 return {active,level:active?state.level+1:0,source:'recorded-playback',supported,hudElapsedMs:state.hudElapsedMs};
}
