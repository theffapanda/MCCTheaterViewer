// Per-hand first-person actions while dual wielding (halo3.dll MCC retail b209d845).
//  Each hand slot built by 0x1802C4990 is its own first-person state machine; the hands
//  model takes slot 0's pose, then slot 1's left-arm members (native-dual-wield.js).
//  Weapon states reach a slot through 0x18036ACD4 (tt 0x140A8CEB0): the hand is 0 when the
//   weapon is the one in the unit's primary hand slot (+0x262), else 1. The first-person handler
//   0x1802C1E60 (tt 0x140968EB0) maps the weapon state to a label (tt 0x14096A110): fire_1/fire_2
//   (states 1/2), reload_* (7..12), overcharged/overheating/o_h_exit (13..15) follow the weapon.
//  Unit actions go through 0x1803AF764 (tt 0x140B0B020): states 19/21 (secondary put_away/ready)
//   go to hand 1; melee (17, 29..43), throws (26..28) and primary ready/put_away go to hand 0.
//  Film: weapon_fire (event 14) carries weaponSlotPlusOne; weapon_reload (event 15, apply
//   0x180091694): field00 = cancel, field01 = primary hand (+0x262), field02 = secondary (+0x263).
//  weapon-actions.js keys a reload to the primary slot, so field02 reloads are added here.
//  Its single timeline lets one hand's action cut the other's; each hand is re-serialized here.
//  Labels resolve per weapon under class "dual" with the any-fallback (native-graph-entry.mjs);
//  the dual class has no melee/throw labels, so those resolve to the class "any" clips.
//  Variant chains (dual fire_1 var0/var1, dual reload_* var0..2): the first-person animation
//  manager picks with the local time-seeded LCG 0x182D6731C (manager init 0x18022D750 with the
//  deterministic flag clear at 0x1802C519A), which is not in the film; the chain head is used.
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
function at(rows,k){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(rows[m].key,k)<=0)lo=m+1;else hi=m;}return rows[lo-1];}
const dual=r=>r&&Number.isInteger(r.primary)&&r.primary>=0&&Number.isInteger(r.secondary)&&r.secondary>=0?r:null;
export function firstPersonLabelOf(clip){return String(clip||'').replace(/^first_person /,'').replace(/\.JM.$/,'').replace(/ var\d+$/,'');}
const UNIT_ACTION_KINDS=new Set(['melee','grenade','equipment']);
const WEAPON_ACTION_KINDS=new Set(['fire','reload','overheat','overheatExit','ready','put_away']);
export const DUAL_HAND_LABELS=Object.freeze(['fire_1','fire_2','reload_empty','reload_full','ready','put_away','overcharged','overheating','o_h_exit',
 'melee','melee_strike_1','melee_strike_2','melee_strike_3','melee_strike_4','throw_grenade','throw_equipment']);

// Hand of one weapon-actions.js action at its start, or null when not dual / not a hand action.
export function dualHandOf(action,row){
 if(!dual(row))return null;
 if(UNIT_ACTION_KINDS.has(action.kind))return 0;
 if(!WEAPON_ACTION_KINDS.has(action.kind))return null;
 return action.slot===row.primary?0:action.slot===row.secondary?1:null;
}

function entry(hand,a,extra={}){
 return {hand,kind:a.kind,label:firstPersonLabelOf(a.clip),clip:a.clip,start:[...a.start],cancelKey:a.cancelKey?[...a.cancelKey]:null,
  poseDuration:a.poseDuration>0?a.poseDuration:null,releaseAge:a.releaseAge??null,markers:a.markers||[],profileId:a.profileId??null,
  weaponSlot:a.slot??null,source:a.source??null,actionId:a.id??null,continuousFire:!!a.continuousFire,lifetimeEnd:a.lifetimeEnd?[...a.lifetimeEnd]:null,...extra};
}

// Per-track hand lists from the weapon-actions.js track record and the film's events.
export function buildDualHandLists(record,events,tags={}){
 const rows=record?.rows||[],hands=[[],[]];
 if(!rows.some(dual))return hands;
 for(const a of record.actions||[]){
  const hand=dualHandOf(a,at(rows,a.start));
  if(hand!==null)hands[hand].push(entry(hand,a));
 }
 const track=record.track,key=e=>[e.clock,e.order??0];
 const own=(events||[]).filter(e=>e.participants?.[0]?.datum===track?.datum&&(!track.start||cmp(key(e),track.start)>=0)&&(!track.end||cmp(key(e),track.end)<0));
 const native=e=>e.name==='weapon_reload'&&[e.payload?.field00,e.payload?.field01,e.payload?.field02].every(Number.isInteger);
 const cancels=own.filter(e=>native(e)&&e.payload.field00!==0&&e.payload.field02);
 for(const e of own){
  if(!native(e)||e.payload.field00!==0||!e.payload.field02)continue;
  const k=key(e),row=dual(at(rows,k));if(!row)continue;
  const before=at(rows,[e.clock,(e.order??0)-1]),w=row.weapons?.[row.secondary],loaded=before?.weapons?.[row.secondary]?.loaded;
  const clip=loaded===0?'first_person reload_empty.JMM':'first_person reload_full.JMM';
  const cancel=cancels.find(c=>cmp(key(c),k)>0);
  hands[1].push(entry(1,{kind:'reload',clip,start:k,slot:row.secondary,profileId:tags[w?.tagIndex]??null,source:'event:weapon_reload.field02',cancelKey:cancel?key(cancel):null,lifetimeEnd:track?.end??null},{loadedBefore:loaded??null}));
 }
 // Secondary ready (state 21 -> hand 1 through 0x1803AF764) when a second weapon enters the left hand.
 // Like the forced remote switch in weapon-actions.js, it starts in the replicated tick; a recorder's
 // local switch delay (0x1803B0198 put-away first) is not modelled for the left hand.
 let prior=null;
 for(const row of rows){
  const d=dual(row),was=dual(prior),id=d?`${d.secondary}:${d.weapons?.[d.secondary]?.tagIndex}`:null,wasId=was?`${was.secondary}:${was.weapons?.[was.secondary]?.tagIndex}`:null;
  if(d&&id!==wasId&&Number.isInteger(d.weapons?.[d.secondary]?.tagIndex))
   hands[1].push(entry(1,{kind:'ready',clip:'first_person ready.JMM',start:row.key,slot:d.secondary,profileId:tags[d.weapons[d.secondary].tagIndex]??null,source:'inventory-transition',lifetimeEnd:track?.end??null}));
  prior=row;
 }
 for(const list of hands)list.sort((a,b)=>cmp(a.start,b.start));
 return hands;
}

// Active state of one hand at [clock, order]. durationOf(entry) -> seconds of the clip the slot plays
// (the dual clip when the graph has one), or null when the clip is unavailable.
// Each new state replaces the previous one in that slot (native set-state), so an action ends at the
// next action's start, its own cancel key, its clip end or the life's end.
export function sampleDualHand(list,clock,order,durationOf,rate=60){
 const k=[clock,order];let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(list[m].start,k)<=0)lo=m+1;else hi=m;}
 const endOf=(e,i)=>{
  const d=durationOf(e);if(!(d>0))return null;
  let end=[e.start[0]+(e.poseDuration??d)*rate,-1];
  for(const cut of [e.cancelKey,e.lifetimeEnd,list[i+1]?.start])if(cut&&cmp(cut,end)<0)end=[...cut];
  return end;
 };
 const i=lo-1;if(i<0)return null;
 const current=list[i],end=endOf(current,i);
 if(!end)return {status:'clip-unavailable',entry:current};
 if(cmp(k,end)<0){
  // The outgoing pose at the switch: the previous action if it was still playing, else idle.
  const p=list[i-1],pEnd=p?endOf(p,i-1):null;
  const previous=p&&pEnd&&cmp(current.start,pEnd)<=0&&cmp(p.start,current.start)<=0?{entry:p,age:(current.start[0]-p.start[0])/rate}:null;
  return {status:'action',entry:current,age:(clock-current.start[0])/rate,previous};
 }
 return {status:'idle',ended:{entry:current,age:(end[0]-current.start[0])/rate,since:(clock-end[0])/rate}};
}

export function createDualHandActions(replay,actions,{tags={}}={}){
 const cache=new Map();
 function lists(trackId){
  let v=cache.get(trackId);
  if(!v){const record=actions?.tracks?.get(trackId);v=record?buildDualHandLists(record,replay?.events,tags):[[],[]];cache.set(trackId,v);}
  return v;
 }
 return {lists,
  // Plain per-hand entries for the frame packet: the latest started action and the one before it.
  window(trackId,clock,order=Infinity){
   const k=[clock,order];
   return lists(trackId).map(list=>{let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(list[m].start,k)<=0)lo=m+1;else hi=m;}return list.slice(Math.max(0,lo-2),lo+1);});
  }};
}
