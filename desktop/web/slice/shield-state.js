// Player-controlled Halo 3 damage accumulators. Evidence: installed halo3.dll
// 0x3736D4 (aftermath), 0x3727B0 (decay), 0x36EB46 (unit update).
// Film damage is quantized. Native upload/pixel parity remains a separate audit.
import {shieldDamageEvents} from './shield-damage-events.js';
const f=Math.fround,before=(a,b)=>a[0]-b[0]||a[1]-b[1];
function advanceShield(state,ticks,rate){
 const s={...state},step=f(1/f(rate*2)),delay=Math.trunc(f(f(rate*2)+.5));
 for(let i=0;i<ticks&&s.timer!==-1;i++){
  s.timer=Math.min(127,s.timer+1);
  if(s.current>0)s.current=Math.max(0,f(s.current-step));
  if(s.recent>0&&s.timer>=delay)s.recent=Math.max(0,f(s.recent-step));
  if(s.depleted)s.current=0;
  if(s.current===0&&s.recent===0)s.timer=-1;
 }
 return s;
}
function applyShieldDamage(state,damage,force=false){
 const value=force?Math.max(f(damage),1):f(damage);
 if(!(value>f(.0001)))return {...state};
 return {...state,current:Math.min(1,f(state.current+value)),recent:Math.min(1,f(state.recent+value)),timer:0};
}
export function createShieldTimeline(replay){
 const cache=new Map(),rate=replay.rate?.value,lifetimes=new Map();
 for(const track of replay.tracks||[]){const id=track.lifetime??track.id;if(!lifetimes.has(id))lifetimes.set(id,[]);lifetimes.get(id).push(track);}
 const indexed=new Map();
 for(const hit of shieldDamageEvents(replay)){if(!indexed.has(hit.datum))indexed.set(hit.datum,[]);indexed.get(hit.datum).push(hit);}
 function build(track){
  const family=lifetimes.get(track.lifetime??track.id)||[track],start=family.reduce((a,t)=>before(t.start,a)<0?t.start:a,track.start);
  const end=family.some(t=>!t.end)?null:family.reduce((a,t)=>!a||before(t.end,a)>0?t.end:a,null);
  const changes=[];
  for(const hit of indexed.get(track.datum)||[])if(before(hit.key,start)>=0&&(!end||before(hit.key,end)<0))changes.push({key:hit.key,hit});
  const seen=new Set();
  for(const member of family)for(const row of member.vitality||[])if(row.shield&&!row.inherited){const id=row.key.join(':');if(!seen.has(id)){seen.add(id);changes.push({key:row.key,shield:row.shield});}}
  changes.sort((a,b)=>before(a.key,b.key));
  let state={current:0,recent:0,timer:-1,depleted:false,recordedShield:null,lastHit:null,lastBodyHit:null},clock=start[0];const rows=[];
  for(const change of changes){
   state=advanceShield(state,Math.max(0,change.key[0]-clock),rate);clock=change.key[0];
   if(change.hit){state=applyShieldDamage(state,change.hit.shield,change.hit.forceShieldImpact===true);if(change.hit.shield>0||change.hit.forceShieldImpact)state.lastHit={key:change.key,sourceBit:change.hit.sourceBit,damage:change.hit.shield,forced:change.hit.forceShieldImpact===true,impactOffset:change.hit.impactOffset??null};if(change.hit.forceShieldImpact===true)state.lastForced=change.key;if(change.hit.body>0)state.lastBodyHit={key:change.key,sourceBit:change.hit.sourceBit,damage:change.hit.body};}
   if(change.shield){
    // The film writes a shield row only when the value changes, so a life whose first row is the
    // emptying one never had recordedShield set. That row is a break only when the forced shield
    // impact the game sends with the emptying hit is on the same tick.
    const wasUp=state.recordedShield===null?!!state.lastForced&&state.lastForced[0]===change.key[0]&&before(state.lastForced,change.key)<=0:state.recordedShield>0;
    if(change.shield.value<=0&&wasUp)state.lastBreak={key:[...change.key],source:'recorded-shield-vitality'};
    state={...state,depleted:change.shield.value<=0,recordedShield:change.shield.value};
   }
   rows.push({key:change.key,state:{...state}});
  }
  cache.set(track.lifetime??track.id,rows);return rows;
 }
 // Every shield break of the track's life (the rows that set lastBreak), in order: [[tick, order], ...].
 function breaks(track){const out=[],seen=new Set();for(const row of cache.get(track.lifetime??track.id)||build(track)){const k=row.state.lastBreak?.key;
  if(!k||k[0]!==row.key[0]||k[1]!==row.key[1]||seen.has(k.join(':')))continue;seen.add(k.join(':'));out.push([k[0],k[1]]);}return out;}
 return {breaks,sample(track,clock,order=Infinity){
  if(!Number.isInteger(rate)||rate<=0||rate>32767||(!replay.combat?.damageEvents&&!replay.events)||before([clock,order],track.start)<0||track.end&&before([clock,order],track.end)>=0)return null;
  const rows=cache.get(track.lifetime??track.id)||build(track),key=[clock,order];let lo=0,hi=rows.length;
  while(lo<hi){const m=(lo+hi)>>1;if(before(rows[m].key,key)<=0)lo=m+1;else hi=m;}
  const row=rows[lo-1],state=row?.state||{current:0,recent:0,timer:-1,depleted:false,recordedShield:null};
  return {...advanceShield(state,Math.max(0,Math.floor(clock)-(row?.key[0]??track.start[0])),rate),rate,rateVerified:replay.rate.verified===true,source:'native-player-accumulator/quantized-film',shaderBindingVerified:false};
 }};
}

// H3EK ShieldImpactPS: y=shield damage; native current_shield_damage getter
// 0x3488EC returns object+0xFC. The DLL resets the object's impact timer at
// 0x37395B on shield damage. Keep that native accumulator unchanged and expose
// an event-age diagnostic for repeated film hits. The shield shader uses the
// damage accumulator directly; this cue is not a captured retail shader input.
export function shieldRenderInput(state,track,clock,order,time,exposure=1){
 if(!state||!Number.isFinite(time)||!Number.isFinite(exposure)||exposure<0)return null;
 // The film carries shield vitality beyond its normal 1.0 capacity during
 // red-powerup charge. Drive the glow from that recorded amount, so seeks and
 // depletion use the same ordered state; do not synthesize a pickup duration.
 const overshield=Number.isFinite(state.recordedShield)?Math.max(0,Math.min(1,state.recordedShield-1)):0;
 const flashTicks=Number.isFinite(state.rate)&&state.rate>0?Math.max(1,Math.round(state.rate*.1)):0;
 // A recorded forceShieldImpact accompanies the hit that empties the shield.
 // The native damage accumulator is raised to one for this transition, but
 // advanceShield clears it on the following tick while vitality is empty.
 // Keep that single break-frame pulse; an older unconditional depletion mask
 // hid the shell at the very moment the film requested its strongest impact.
 // The tick of a fractional presentation clock (12-08): compared raw, the pulse showed only on a presentation exactly on the
 // tick (paused / stepped), so in playback it was drawn for one presentation or none.
 const breakTick=Math.floor(clock);
 const breakImpactFrame=state.depleted&&state.lastHit?.forced===true&&state.lastHit.key[0]===breakTick&&
  state.lastBreak?.key[0]===breakTick&&state.lastHit.key[1]<=state.lastBreak.key[1];
 const shieldDamage=state.depleted&&!breakImpactFrame?0:state.current;
 const impactFlash=shieldDamage<=0||!state.lastHit||state.timer<0||!flashTicks?0:Math.max(0,1-state.timer/flashTicks);
 // The optional damage-aftermath vector is object-relative. It is useful for
 // provenance and future contact effects, but the authored shield shader has
 // no contact-point input, so it must not change the whole-body shell here.
 const impactOffset=shieldDamage>0?state.lastHit?.impactOffset??null:null;
 return {source:'halo3-native-player-state/v1',clock,order,lifetime:track.lifetime,time,overshield,exposure,
  shieldDamage,impactFlash,impactOffset,shieldVitality:state.recordedShield,breaking:state.depleted,breakKey:state.lastBreak?.key??null,breakImpactFrame,
  parity:{quantizedDamage:true,quantizedOvershield:true,rateVerified:state.rateVerified,shaderBindingVerified:false,nativeCompositeVerified:false,impactSurfaceContactVerified:false}};
}
