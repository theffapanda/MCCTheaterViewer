// Ordered film evidence only. Damage aftermath is not a contact manifold,
// an animation-channel selection, or a per-body impulse.
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
const contains=(track,key)=>compare(track.start,key)<=0&&(!track.end||compare(key,track.end)<0);
export function recordedDeathMotion(track,key){
 // Exact death-transition row only; inherited/stale state must not masquerade
 // as a newly recorded corpse velocity. This is root motion, not a body force.
 if(!track||!contains(track,key))return null;
 const row=(track.motion||[]).find(r=>!r.inherited&&compare(r.key,key)===0);
 if(row?.velocity?.length!==3||!row.velocity.every(Number.isFinite))return null;
 return {key:[...row.key],velocity:[...row.velocity],sourceBit:row.sourceBit,datum:track.datum,lifetime:track.lifetime,source:'replicated-root-velocity'};
}
