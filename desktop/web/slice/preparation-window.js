// Scheduling changes only which exact lives are prepared first. A selected
// life still uses its complete recorded-anchor/collision bake at the same rate.
export function deathPreparationKey({track,death}){
 return JSON.stringify([track.id,track.lifetime,death.key]);
}
export function currentDeathDescriptors(frame){
 if(frame.playerModels===false)return [];
 return (frame.tracks||[]).filter(track=>frame.deadTracks?.includes(track.id)&&frame.deaths?.[track.id]).map(track=>({track,death:frame.deaths[track.id]}));
}
export function selectPreparationWindow(descriptors,frame,{lookaheadTicks=120}={}){
 if(frame.playerModels===false)return [];
 const current=currentDeathDescriptors(frame),seen=new Set(current.map(deathPreparationKey)),radius=Math.max(0,lookaheadTicks);
 // A symmetric interval also prepares nearby reverse playback. Current corpses
 // always come first, even if their death lies far outside this interval.
 const nearby=descriptors.filter(row=>Math.abs(row.death.key[0]-frame.clock)<=radius).sort((a,b)=>Math.abs(a.death.key[0]-frame.clock)-Math.abs(b.death.key[0]-frame.clock));
 for(const row of nearby){const key=deathPreparationKey(row);if(!seen.has(key)){seen.add(key);current.push(row);}}
 return current;
}
export function playbackPreparationKey(frame){
 return JSON.stringify([frame.playerModels,frame.nativePoseIdentity,frame.visuals?.url??null,frame.visuals?.revision??null]);
}
