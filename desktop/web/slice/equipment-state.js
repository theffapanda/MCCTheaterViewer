// Ordered object and replicated unit evidence. Pickups do not synthesize coating state.
const le=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
function last(rows,key,keyOf){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(le(keyOf(rows[m]),key))lo=m+1;else hi=m;}return rows[lo-1]??null;}
export function equipmentAt(timeline,assets,clock,order=Infinity){
 const key=[clock,order],defs=new Map((assets?.definitions||[]).map(d=>[d.tagIndex,d])),placements=new Map((assets?.placements||[]).map(p=>[p.index,p])),result=[];
 for(const o of timeline?.objects||[]){
  if(!le(o.start,key)||o.end&&le(o.end,key))continue;
  // Held equipment leaves the world; the recorded slot drives its HUD icon.
  if((timeline.units||[]).some(u=>u.datum&&le(u.start,key)&&(!u.end||!le(u.end,key))&&last(u.states,key,r=>r.key)?.heldDatum===o.datum))continue;
  const definition=defs.get(o.tagIndex);if(!definition)continue;
  const row=last(o.positions,key,r=>r),placement=o.variantPlacement||placements.get(o.scenarioPlacement);
  // Reject clipped coordinates and palette mismatches. Never substitute a thrower position.
  const position=row&&!row[7]?row.slice(3,6):!row&&placement?.tagIndex===o.tagIndex?placement.position:null;
  if(!position?.every(Number.isFinite))continue;
  const orientation=last(o.orientations,key,r=>r.key)||(o.variantPlacement?{key:o.start,forward:o.variantPlacement.forward,left:o.variantPlacement.left,up:o.variantPlacement.up}:null),attachment=last(o.attachments,key,r=>r.key);
  result.push({object:o,definition,position,orientation,attachment,placement:!row?placement:null});
 }
 return result;
}
export function equipmentInventoryAt(timeline,track,clock,order=Infinity){
 const key=[clock,order],u=(timeline?.units||[]).find(u=>u.datum===track?.datum&&le(u.start,key)&&(!u.end||!le(u.end,key)));
 const state=u&&last(u.states,key,r=>r.key);if(!state)return {state:'unknown',count:null,tagIndex:null,heldDatum:null};
 const use=last((timeline.events||[]).filter(e=>e.unitDatum===u.datum&&e.kind==='use-request'&&le(state.key,e.key)),key,r=>r.key);
 return {...state,state:state.heldDatum?(use?'using':'held'):'empty',useKey:use?.key??null};
}
// Coating input is deliberately separate from shield health and object deletion.
export function verifiedCoating(input,track,clock,order){
 return track&&input?.verified===true&&input.clock===clock&&input.order===order&&input.lifetime===track.lifetime?input:null;
}
export function recordedCamoAt(timeline,track,clock,order=Infinity){
 const key=[clock,order],u=(timeline?.units||[]).find(u=>u.datum===track?.datum&&le(u.start,key)&&(!u.end||!le(u.end,key)));
 const row=u&&last(u.coatings||[],key,r=>r.key);
 if(!row||!Number.isInteger(row.currentRaw))return null;
 // Unit updater 0x350600 approaches the target at the replicated rate between
 // updates. Sampling from the last ordered row also makes reverse seeks stable.
 // Six-bit midpoint quantization reserves 63; endpoint 62 is full camouflage.
 const current=Math.max(0,Math.min(1,row.currentRaw/62)),target=row.enabled?Math.max(0,Math.min(1,row.targetRaw/62)):0;
 const step=Math.max(0,clock-row.key[0])/(timeline.clockRate||60)*Math.max(0,row.rateRaw/62);
 const amount=current+Math.sign(target-current)*Math.min(Math.abs(target-current),step);
 return {source:'recorded-unit-camouflage',clock,order,lifetime:track.lifetime,key:row.key,amount};
}
