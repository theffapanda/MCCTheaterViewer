// A film inventory names definition slots, but does not contain object datums.
// Keep that distinction until a same-capture native object association joins it.
export function createCarriedTimeline(rows){
 return (rows||[]).map(row=>({
  key:row.key,primary:row.primary,secondary:row.secondary,
  slots:Object.entries(row.weapons||{}).filter(([slot,w])=>Number.isInteger(w?.tagIndex)&&Number(slot)!==row.primary&&Number(slot)!==row.secondary)
   .map(([slot,w])=>({slot:Number(slot),tagIndex:w.tagIndex,identity:'definition-only',age:Number.isFinite(w.age)?w.age:null}))
 }));
}

export function resolveCapturedCarry(state,frame,catalog){
 if(!state||!frame||!catalog||!Number.isInteger(frame.sequence))return [];
 const rows=catalog.associations||[];
 return state.slots.flatMap(slot=>{
  const match=rows.find(r=>r.sequence===frame.sequence&&r.clock===frame.clock&&r.unitDatum===frame.datum&&r.slot===slot.slot&&r.tagIndex===slot.tagIndex);
  return match?[{...slot,identity:'generation-verified',unitDatum:match.unitDatum,weaponDatum:match.weaponDatum}]:[];
 });
}
