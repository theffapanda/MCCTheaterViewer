// Accepted graph outputs at native simulation ticks. Never hold an airborne
// frame across a missing tick, object lifetime, film, map, or graph identity.
export function createNativeCharacterChannelTimeline(replay){
 const source=replay.nativeCharacterChannels,rows=new Map();
 if(!source)return {sample:()=>null};
 if(source.schema!=='native-character-channels/v1'||source.filmSha256!==replay.film?.sha256||source.mapSha256!==replay.map?.sha256||source.nativeDllSha256!=='B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63')throw Error('Native character channel identity mismatch');
 for(const r of source.records){
  if(r.provenance!=='accepted-native-channel'||!Number.isInteger(r.key?.[0])||!Number.isFinite(r.key?.[1])||!(typeof r.trackId==='string'||Number.isInteger(r.trackId))||!Number.isInteger(r.sequence)||typeof r.lifetime!=='string'||typeof r.active!=='boolean')throw Error('Complete native airborne channel record required');
  if(r.active&&(!Number.isInteger(r.animationId)||!Number.isFinite(r.phase)||!/^[a-f0-9]{64}$/i.test(r.graphSha256)||!r.animationName?.endsWith(':airborne_arc')))throw Error('Complete native airborne channel record required');
  const key=`${r.trackId}:${r.lifetime}:${r.key[0]}`,list=rows.get(key)||[];
  list.push(structuredClone(r));rows.set(key,list);
 }
 for(const list of rows.values())list.sort((a,b)=>a.key[1]-b.key[1]||a.sequence-b.sequence);
 return {sample(track,clock,order=Infinity){
  const tick=Math.floor(clock),list=rows.get(`${track.id}:${track.lifetime}:${tick}`);
  const r=list?.findLast(r=>tick<clock||r.key[1]<=order);
  return r?.active?{...r,clock}:null;
 }};
}
