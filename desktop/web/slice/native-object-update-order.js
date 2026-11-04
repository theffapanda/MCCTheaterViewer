// Native per-tick object update order (halo3.dll MCC retail b209d845).
//
// Tick phase 0x1800EF120 calls, in order: ... 0x1800D91B8 (gate), 0x1802D2310,
// 0x1800E444C (film command chain E7C68 -> E7EFC -> E8DD8 -> E8FE4), 0x1800AB650,
// 0x1800F1214, 0x18056C4B8, 0x1801C75C4, 0x1800FD418, 0x180122FE4, a loop over
// 0x18034674C/0x18018BB08, 0x1801E1D20/0x180105398, 0x180104840, 0x1800F0D00,
// 0x18039BDBC, 0x18039C3E0, objects_update 0x18034067C, 0x18036D640, ...,
// post pass 0x1803407D8, 0x1803408F0, ... So film commands queued by 0x1800E444C
// are applied before objects update within the same tick.
//
// objects_update 0x18034067C:
//  1. Early movers: list TLS[0x170]+0x2600 (count +0x2680, max 32). Object creation
//     0x1803423E2..0x180342411 appends an object whose definition flags (+0x2) have
//     bit 6 ("early mover") set, if the list has room, and sets object+0xA8 bit 0.
//     Deletion 0x1803970E7..0x180397151 clears bit 0 and moves the LAST entry into the
//     removed slot (swap-remove). Each live entry whose header flags & 0x0B == 0x03 is
//     updated (0x180347DFC, then 0x180397444; 0x180397224 when header flags & 0x0C == 4).
//  2. Every other object header in datum-index order (iterator 0x18034C400 walks the
//     header array index by index) with header flags & 0x0B == 0x03 and object+0xA8
//     bit 0 clear is updated by 0x180347DFC.
// The post pass 0x1803407D8 repeats the same two-part order with 0x1803483A4.
//
// Definition flags come from weapon-state.json `objectFlags` (WeaponStateAssets.cs,
// object def +0x2 FlagsMCC). Inputs the film does not carry are returned as
// unresolved, never guessed:
//  - header flags bits 0/1/3 (which objects are active/awake and top-level): these
//    only skip objects; they never reorder the listed ones,
//  - early-mover definition flags for tags without an exported value (the record is
//    then source 'unresolved', because the early list could reorder objects),
//  - objects absent from the accessor lifetimes (weapons, equipment, projectiles...).
//
// Cost: events are sorted once and the early list is replayed once at construction;
// orderAt() is a binary search plus a bounded memo of frozen per-segment results, so
// a presented frame does not allocate once its segment has been seen.
const indexOf=objectId=>parseInt(objectId.slice(-4),16);
export const EARLY_MOVER_FLAG=1<<6;
const EARLY_LIST_MAX=32;// 0x1803423F3
const MEMO_MAX=256;
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
export function createNativeObjectUpdateOrder(lifetimes,{objectFlagsByTag=new Map(),coveredKinds=null}={}){
 const events=[];
 for(const l of lifetimes){events.push({key:l.start,type:'create',l});if(l.end)events.push({key:l.end,type:'delete',l});}
 // Same key: native order of create vs delete inside one film order is unresolved;
 // deletions are applied first here only so a reused datum cannot collide.
 events.sort((a,b)=>cmp(a.key,b.key)||(a.type===b.type?0:a.type==='delete'?-1:1));
 // Replay the early-mover list once; segment i = state after events[0..i].
 const earlyAt=new Array(events.length),unknownAt=new Int32Array(events.length);
 {
  let early=Object.freeze([]),unknown=0;const flagUnknown=new Set();
  events.forEach((e,i)=>{
   // Unit lifetimes carry their object definition as unitTagIndex.
   const flags=objectFlagsByTag.get(e.l.tagIndex??e.l.unitTagIndex);
   if(e.type==='create'){
    if(flags===undefined||flags===null){flagUnknown.add(e.l.lifetimeId);unknown++;}
    else if((flags&EARLY_MOVER_FLAG)&&early.length<EARLY_LIST_MAX)early=Object.freeze([...early,e.l.lifetimeId]);
   }else{
    if(flagUnknown.delete(e.l.lifetimeId))unknown--;
    const j=early.indexOf(e.l.lifetimeId);
    if(j>=0){const next=[...early];next[j]=next[next.length-1];next.pop();early=Object.freeze(next);}
   }
   earlyAt[i]=early;unknownAt[i]=unknown;
  });
 }
 // Last event index with key <= k (-1 before the first event).
 function segmentOf(k){let lo=0,hi=events.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(events[m].key,k)<=0)lo=m+1;else hi=m;}return lo-1;}
 const memo=new Map();
 const rule='0x18034067C (early movers 0x2600 list, then header index order 0x18034C400)';
 function build(seg){
  const key=seg<0?[-Infinity,-Infinity]:events[seg].key,early=seg<0?Object.freeze([]):earlyAt[seg];
  const live=lifetimes.filter(l=>cmp(l.start,key)<=0&&!(l.end&&cmp(l.end,key)<=0));
  const earlySet=new Set(early);
  const others=Object.freeze(live.filter(l=>!earlySet.has(l.lifetimeId)).sort((a,b)=>indexOf(a.objectId)-indexOf(b.objectId)).map(l=>l.lifetimeId));
  const unresolved=['object-header-flags-active-awake-child(+0x2 bits 0,1,3; skip only)'];
  const flagsUnknown=seg>=0&&unknownAt[seg]>0;
  if(flagsUnknown)unresolved.push('early-mover-definition-flags');
  if(coveredKinds)unresolved.push('objects-outside-film-lifetimes:'+coveredKinds);
  return Object.freeze({validFrom:seg<0?null:Object.freeze([...key]),validUntil:seg+1<events.length?Object.freeze([...events[seg+1].key]):null,
   earlyMovers:early,others,field:'objects.updateOrder',source:flagsUnknown?'unresolved':'native-derived',fidelity:'approximate',rule,unresolved:Object.freeze(unresolved)});
 }
 function orderAt(tick,order=Infinity){
  const seg=segmentOf([tick,order]);let r=memo.get(seg);
  if(!r){if(memo.size>=MEMO_MAX)memo.clear();r=build(seg);memo.set(seg,r);}
  return r;
 }
 return {orderAt,segments:events.length+1};
}
