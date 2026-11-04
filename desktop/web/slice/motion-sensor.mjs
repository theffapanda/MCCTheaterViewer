// Native Halo 3 (MCC halo3.dll) CHUD motion sensor: tracking, sampling and blip geometry.
// Every rule cites the shipped halo3.dll (DLL) or halo3_tag_test (TT) instruction range.
// Sensor block = chud user +0x244 (DLL 1802CFA33): +0x000 tracked[20] x 12 {object, dist^2, counter};
// +0x0F0 samples[10] x 0x104 {count, blips[16] x 16}; +0xB18 custom[20] x 16; +0xC58 custom alpha[20];
// +0xCA8 trait flags; +0xCAC custom count; +0xCB4 newest sample; +0xCB8 rounded range; +0xCBC range;
// +0xCC0 1/range. Blip = {x, y, -, -, +0xC type, +0xD size, +0xE sprite sequence}.
const f=Math.fround;
export const TRACKED=20,SAMPLES=10,SAMPLE_BLIPS=16,CUSTOM_BLIPS=20,MAX_DRAWN=100;
const METERS_TO_WORLD=f(0.328084); // DLL 0x180846C38
// DLL 0x180149430: range trait word 1..7 -> metres; anything else 0.
export function rangeMeters(range){return {1:10,2:15,3:25,4:50,5:75,6:100,7:150}[range]??0;}
// DLL 0x1802CFB19..CFB76 (TT 1409B76F6..7752): setting word (0 -> 3) to sensor flags +0xCA8.
// bit0 friends, bit1 enemies, bit2 friends always (no movement needed), bit3 enemies always, bit4 neutral.
export function settingFlags(setting){
 const v=setting||3;
 if(v===2)return 0x11;if(v===3)return 0x13;if(v===4)return 0x1f;return 0;
}
// DLL 0x1801498D8: composed traits start at sensors word pair (3,3) (dword 0x30003 at traits +0x18);
// 0x1801492D0 replaces only nonzero words (setting <5, range <8). Base traits = variant wrapper
// +0x134 (hud3 waypoint trait +0x15 = 0x149), so sensors = wrapper +0x14C (setting) / +0x14E (range).
// Other trait layers (engine, powerups, respawn) are reported, not guessed.
const LAYERS={respawn:0x128,powerupRed:0x16c,powerupBlue:0x188,powerupYellow:0x1a4,oddballCarrier:0x1dc,vipTeam:0x1de,vipProximity:0x1fa,vip:0x216};
export function sensorTraits(wrapperWord){
 const out={setting:3,range:3,unresolved:[],source:'0x1801498D8'};
 const s=wrapperWord(0x14c),r=wrapperWord(0x14e);
 if(s===null||r===null){out.unresolved.push('base-sensor-trait-bytes-unavailable');return out;}
 if(s>0&&s<5)out.setting=s;if(r>0&&r<8)out.range=r;
 for(const [name,o] of Object.entries(LAYERS)){const a=wrapperWord(o),b=wrapperWord(o+2);if(a||b)out.unresolved.push('sensor-trait-layer:'+name);}
 return out;
}
// DLL 0x1802CFA9D..CFB11: +0xCBC = metres x 0.328084, +0xCC0 = 1/+0xCBC (0 when not positive),
// +0xCB8 = (int)(range + 0.5 x sign) as a float (the object tracking radius).
export function rangeState(meters){
 const cbc=f(f(meters)*METERS_TO_WORLD),cc0=cbc>0?f(1/cbc):0,cb8=Math.trunc(f(cbc+f((cbc>=0?1:-1)*.5)));
 return {cbc,cc0,cb8};
}
// DLL 0x18032DD74 (TT 1409B6D10) relation of an object to the viewing player:
// 1 self (object == player +0x28 unit), units: vehicle with +0x168 player -> enemy(3) when
// 0x180199A8C(team) else falls to occupants +0x2A4 / +0x2A0 (enemy 3 / friend 2), none -> 4 neutral;
// biped: 3 enemy / 2 friend by team; creature: 0 in multiplayer; equipment 3; others 0.
export function relation(o){
 if(o.self)return 1;
 const enemy=team=>o.viewerTeam==null||team==null||team<0||o.viewerTeam<0||!o.teamsEnabled||team!==o.viewerTeam;
 if(o.type==='vehicle'){
  if(o.playerTeam!=null&&enemy(o.playerTeam))return 3;
  const occupant=o.occupantTeam;if(occupant===undefined||occupant===null)return 4;
  return enemy(occupant)?3:2;
 }
 if(o.type==='biped')return enemy(o.team)?3:2;
 if(o.type==='equipment')return 3;
 return 0;
}
// DLL 0x18032D1D0 (TT 1409B6ED0): object tracking test. Horizontal distance against +0xCB8 (the
// ROUNDED range); multiplayer relation gate on +0xCA8: 1 self, 2 friend (flags & 5), 3 enemy
// (flags & 0xA), 4 neutral (bit 4), 5..7 always; relation 0 -> no.
export function displayable(s,o,origin){
 const dx=f(o.position[0]-origin[0]),dy=f(o.position[1]-origin[1]);
 if(!(f(s.cb8*s.cb8)>f(f(dx*dx)+f(dy*dy))))return false;
 const rel=o.relation;
 if(rel===0)return false;
 if(rel===1)return true;if(rel===2)return !!(s.flags&5);if(rel===3)return !!(s.flags&0xa);if(rel===4)return !!(s.flags&0x10);
 return true;
}
// DLL 0x18032DFAC (TT 1409B71F0): |v| with z x 0.33 and, for player units with unit +0x170 bit 22
// (mirrors unit +0x188 bit 0, DLL 1803AB81E..AB85A) xy x 0.5; player units need
// >= globals player information "sneak forward" (+0x14, 0.9) x 1.05, other objects >= 0.03.
export function velocityMoving(o,sneakForward){
 if(!o.velocity)return null;
 let [x,y,z]=o.velocity.map(f);z=f(z*f(.33));
 if(o.hasPlayer&&o.crouchBit){x=f(x*.5);y=f(y*.5);}
 const speed=f(Math.sqrt(f(f(f(y*y)+f(x*x))+f(z*z))));
 return o.hasPlayer?speed>=f(f(sneakForward)*f(1.05)):speed>=f(.03);
}
export class MotionSensor{
 constructor(){this.tracked=Array.from({length:TRACKED},()=>({id:null,dist:0,counter:0}));
  this.samples=Array.from({length:SAMPLES},()=>({count:0,blips:[]}));this.newest=0;this.custom=[];this.flags=0;Object.assign(this,rangeState(25));}
 // One call per CHUD update (DLL 0x1802D1390 -> 0x1802CF7F8, once per rendered frame from the main
 // frame function 0x1800B2B0B; not per game tick).
 update({traits,objects,origin,yaw,navpoints=[],ticksPerSecond,teamsEnabled,sneakForward,viewKey}){
  // Samples are relative to the viewing player. Never reuse their coordinates or
  // self/team classifications after changing POV, respawning, or seeking.
  if(viewKey!==this.viewKey){
   for(const t of this.tracked){t.id=null;t.dist=0;t.counter=0;}
   for(const sample of this.samples){sample.count=0;sample.blips=[];}
   this.newest=0;this.custom=[];this.viewKey=viewKey;
  }
  const unresolved=new Set();
  this.flags=settingFlags(traits.setting);Object.assign(this,rangeState(rangeMeters(traits.range)));
  const byId=new Map(objects.map(o=>[o.id,o]));
  // 0x18032D3FA..D45A: refresh tracked entries; drop those failing 0x18032D1D0.
  for(const t of this.tracked){if(t.id===null)continue;const o=byId.get(t.id);if(!o||!displayable(this,o,origin)){t.id=null;continue;}this.measure(t,o,origin);}
  // 0x18032D482..D640: every unit/equipment object not yet tracked (0x1846AA1B0 generation table)
  // and displayable takes the first free slot, else the farthest (strict >) slot.
  const tracked=new Set(this.tracked.filter(t=>t.id!==null).map(t=>t.id));
  for(const o of objects){
   if(tracked.has(o.id)||!displayable(this,o,origin))continue;
   let slot=this.tracked.findIndex(t=>t.id===null);
   if(slot<0){let max=0;this.tracked.forEach((t,i)=>{if(t.dist>max){max=t.dist;slot=i;}});}
   if(slot<0)continue;
   const t=this.tracked[slot];t.id=o.id;t.dist=0;t.counter=0;tracked.add(o.id);
   // 0x18032D577..D611: multiplayer, teams game (0x1800D2B34), a unit with a player whose respawn
   // timer player +0x1D4 > 0 (set to tps x max(variant +0x10F,1) at spawn 0x1800E7AEC, -1 per tick
   // 0x1800FCDA3) and on another team (0x1800D2C08) -> counter = ticks per second.
   if(teamsEnabled&&o.hasPlayer&&o.relation===3){if(o.respawnTimerActive===null)unresolved.add('respawn-timer-unavailable');else if(o.respawnTimerActive)t.counter=ticksPerSecond;}
   this.measure(t,o,origin);
  }
  // 0x18032DA98: sample into the next ring slot.
  const slot=(this.newest+1)%SAMPLES,sample=this.samples[slot];sample.count=0;sample.blips=[];this.custom=[];
  // theta = -(yaw + pi/2); DLL 1806F5606 = sin, 1806F55BE = cos (TT B38E68 / B38FE8).
  const theta=f(-f(f(yaw)+f(1.5707963705062866))),sin=f(Math.sin(theta)),cos=f(Math.cos(theta));
  const rotate=(dx,dy)=>[f(f(f(dy*sin)-f(dx*cos))*this.cc0),f(f(f(dx*sin)+f(dy*cos))*this.cc0)];
  // 0x18032DB86..DBEB / 0x18032D9A8: navpoint entries active (E+0x30) with E+0x10 & 0x40 -> custom
  // blips: inside +0xCBC -> type 5 sequence 1, else clamped to the edge -> type 6 sequence 2;
  // alpha = E+0x14 (stored at +0xC58).
  for(const e of navpoints){
   if(!e.active||!(e.flags&0x40)||this.custom.length>CUSTOM_BLIPS-1)continue;
   let dx=f(e.position[0]-origin[0]),dy=f(e.position[1]-origin[1]);
   const inside=f(this.cbc*this.cbc)>f(f(dx*dx)+f(dy*dy));
   if(!inside){const l=Math.hypot(dx,dy);if(l>0){dx=f(f(dx/l)*this.cbc);dy=f(f(dy/l)*this.cbc);}}
   const [x,y]=rotate(dx,dy);this.custom.push({x,y,type:inside?5:6,size:0,sequence:inside?1:2,alpha:e.alpha,id:e.id});
  }
  // 0x18032DBF0..DCAF: tracked entries in slot order (equipment skipped) -> 0x18032D680; a positive
  // counter that is a multiple of 6 duplicates the blip as a ping (type 7, sequence 3).
  for(const t of this.tracked){
   const o=t.id===null?null:byId.get(t.id);if(o?.type==='equipment')continue;if(sample.count>=SAMPLE_BLIPS)continue;
   const b=o?this.blip(o,t,origin,rotate,sneakForward,unresolved):null;if(!b)continue;
   sample.blips.push(b);sample.count++;
   if(sample.count<SAMPLE_BLIPS&&t.counter>0&&t.counter%6===0){sample.blips.push({...b,type:7,sequence:3});sample.count++;}
  }
  this.newest=slot;
  return {unresolved:[...unresolved]};
 }
 // 0x18032D2F8: distance^2 from the reference to the object, counter -1 while positive.
 measure(t,o,origin){const d=o.position.map((v,i)=>f(origin[i]-v));t.dist=f(f(f(d[1]*d[1])+f(d[0]*d[0]))+f(d[2]*d[2]));if(t.counter>0)t.counter--;}
 // 0x18032D680 (TT 1409B65D0).
 blip(o,t,origin,rotate,sneakForward,unresolved){
  const dx=f(o.position[0]-origin[0]),dy=f(o.position[1]-origin[1]);
  if(!(f(this.cbc*this.cbc)>f(f(dx*dx)+f(dy*dy))))return null;
  // Moving: friends with flags bit 2 / enemies with bit 3 always; else 0x18032DFAC.
  let moving;
  if(o.relation===2&&this.flags&4||o.relation===3&&this.flags&8)moving=true;
  else{moving=velocityMoving(o,sneakForward);if(moving===null){unresolved.add('velocity-unavailable');moving=false;}}
  // Units: unit +0x24C / +0x24D > 0 (0.3 s fire timers, DLL 0x180379FBE..A005, -1 per tick 0x18034EDE0).
  const firing=!!o.firing;
  // Units: byte at unit + [unit +0x166] + 6 not 0 and not 3 (TT 140A7EAA0) -- not recorded.
  if(o.type==='biped'||o.type==='vehicle')unresolved.add('unit-state-0x164-byte6');
  if(!(t.counter>0||firing||moving))return null;
  const [x,y]=rotate(dx,dy);
  return {x,y,type:o.relation,size:o.blipSize??0,sequence:0,id:o.id};
 }
}
// MCC frame cadence. The main frame 0x1800B2B0B calls the CHUD update 0x1802D1390 -> 0x1802CF7F8
// (sensor refresh 0x18032D374, sample 0x18032DA98) once per frame, gated only by game-in-progress
// 0x180036114: there is no tick or theater-pause gate. The ring therefore holds the last 10 frames
// MCC presented (about 38 ms at 239 Hz, 300 ms on a 30 fps Xbox 360), and the ping counter counts
// frames. The presented rate is the host's MCC setting: GameUserSettings.ini bUseVSync /
// FrameRateLimit against the display refresh (desktop App.cs ReadMccFrameCadence).
export function mccFrameHz(c){
 if(!c?.available||!(c.refreshHz>0))return {hz:null,unresolved:['mcc-frame-cadence-unavailable']};
 const limit=c.frameRateLimit>0?c.frameRateLimit:null;
 if(c.vSync)return {hz:limit?Math.min(limit,c.refreshHz):c.refreshHz,unresolved:['mcc-presented-rate-assumed-sustained']};
 return limit?{hz:limit,unresolved:['mcc-presented-rate-assumed-sustained']}:{hz:c.refreshHz,unresolved:['mcc-uncapped-rate-taken-as-refresh']};
}
// Playback clocks of the MCC frames between two viewer draws, oldest first: one per 1/hz s of real
// time, the newest at the draw, each interpolated over the draw interval (a held or paused clock
// gives repeated clocks, as MCC keeps sampling a paused game). A seek (key change), backwards clock
// or a jump faster than maxAdvance(ms) refills the ring at the draw clock. After a long gap only the
// newest `cap` frames are replayed.
export class SensorCadence{
 constructor(){this.last=null;this.debt=0;this.recent=[];}
 steps({now,clock,hz,key,maxAdvance,cap}){
  const prev=this.last;this.last={now,clock,key};let out;
  if(!prev||prev.key!==key||clock<prev.clock||now<prev.now||clock-prev.clock>maxAdvance(now-prev.now)){this.debt=0;out=Array(SAMPLES).fill(clock);}
  else{
   const span=now-prev.now;this.debt+=span*hz/1000;const n=Math.floor(this.debt);this.debt-=n;out=[];
   for(let j=Math.min(n,cap)-1;j>=0;j--)out.push(j?clock-(clock-prev.clock)*Math.min(1,j*1000/hz/span):clock);
  }
  this.recent=this.recent.concat(out).slice(-SAMPLES);
  return out;
 }
 // Every ring slot sampled at this clock: the trail has collapsed onto the current blips.
 settled(clock){return this.recent.length===SAMPLES&&this.recent.every(c=>c===clock);}
}
// CHUD state for the motion_tracker collection (DLL state builder 0x1802CC530, user state +0x404..).
// Unit misc state +0x41E bit 0 "motion sensor enabled" = byte +0x469 = 0x1802D349C: a live player
// unit and a composed sensor setting word (traits +0x214) other than 1 (Off); otherwise bit 1 is set
// instead. The spartan and elite chdt motion_tracker collections require bit 0 (and hide when zoomed),
// so an Off gametype draws no tracker at all.
export function sensorEnabled(traits){return traits?.setting!==1;}
// Hindsight state +0x414 bits 0..3 = "sensor range 10m/25m/75m/150m" (DLL 0x1802CD2FA..CD3D6):
// metres = 0x180149430(traits) inside a game engine (0x1800EFF44), else 25, stored at +0x46C; each bit
// is set when |metres - r| < 1e-4. 15, 50 and 100 m set none, so those ranges draw no label widget.
const RANGE_LABEL_BITS=[[10,1],[25,2],[75,4],[150,8]];
export function rangeLabelBits(meters){
 let bits=0;for(const [r,bit] of RANGE_LABEL_BITS)if(Math.abs(f(f(meters)-r))<f(1e-4))bits|=bit;
 return bits;
}
// CHUD widget animation timer, per widget entry (+6 state, +8 int16 ms; DLL 0x1802CFEF4..CFF5F).
// A changed state (0x1802CEB54: 0 gone, 1 initializing, 2 active, 4 readying, 5 unreadying, 6
// impulse) zeroes it. Otherwise, unless the game is paused (0x1800F3710), it adds the CHUD update's
// real dt truncated to whole ms (0x1802CF823: (int)(dt x 1000)), saturating at 0x7FFF, then wraps at
// twice a looping animation's period (0x18032CDE4 -> 0x18032CD88: chad +0x58 when flags & 6).
export class ChudWidgetTimer{
 constructor(){this.state=0;this.ms=0;}
 step(state,dtMs,loopPeriodMs=0){
  if(state!==this.state){this.state=state;this.ms=0;return 0;}
  this.ms+=Math.min(Math.max(0,Math.trunc(dtMs)),0x7fff-this.ms);
  if(loopPeriodMs>0)this.ms%=2*loopPeriodMs;
  return this.ms;
 }
}
// chad playback time (DLL 0x1802EF098..EF153): time input = widget timer ms; period = chad +0x58;
// loop (flags & 2) = fmodf(t, period); seesaw (flags & 4) mirrors over 2 x period; never negative.
export function chadTime(ms,animation){
 const p=animation.periodMs;if(!(p>0))return 0;
 let t=f(ms);
 if(animation.loop)t=f(t%p);
 else if(animation.seesaw){const two=f(2*p);t=f(t%two);if(t>=p)t=f(two-t);}
 return Math.max(0,t);
}
// One chad channel (DLL 0x1802EF240; alpha, scale, position and colour share the pattern):
// u = clamp(t / period, 0, 1); warped = f(u) x period with f the channel's default function (a single
// cubic segment, 0x180250190); the segment is the last keyframe whose time <= t (raw, searched down
// from count - 2); value = k[i] + (k[i+1] - k[i]) x clamp((warped - time[i]) / (time[i+1] - time[i]), 0, 1).
export function chadChannel(channel,t,periodMs,fallback){
 const k=channel?.keyframes,c=channel?.coefficients;
 if(!Array.isArray(k)||k.length<2||!Array.isArray(c)||c.length!==4)return fallback;
 const clamp=v=>v>0?Math.min(1,v):0,u=clamp(f(t/periodMs)),warped=f(f(((c[0]*u+c[1])*u+c[2])*u+c[3])*periodMs);
 let i=k.length-2;while(i>0&&!(t>=k[i].timeOffset))i--;
 const a=k[i],b=k[i+1],s=clamp(f(f(warped-a.timeOffset)/f(b.timeOffset-a.timeOffset)));
 const lerp=(x,y)=>f(f(f(y-x)*s)+x);
 return Array.isArray(a.value)?a.value.map((v,j)=>lerp(v,b.value[j])):lerp(a.value,b.value);
}
// Drawing: DLL 0x1802F3904 (samples oldest first, age a = (i+1)/10) -> 0x1802F36B8 -> 0x1802F329C;
// then the custom blips with size 1.5 and their stored alpha.
// chud globals +0x80 blip scales [medium, small, large] indexed by blip size (enum
// global_chud_blip_type_definition: medium 0, small 1, large 2), +0x8C max age size, +0x90 size
// power, +0x94 alpha power; curvature info sensor origin/radius/blip radius (DLL 0x180AD3160..316C).
export const BLIP_COLOR_SLOT={0:7,1:8,2:11,3:9,4:10,5:13,6:14,7:12}; // DLL 1802F35F4..3665
export function rangeScale(cbc){
 const m=f(cbc/METERS_TO_WORLD);let s=1;
 if(Math.abs(m-10)<1)s=2;if(Math.abs(m-75)<1)s=.5;if(Math.abs(m-150)<1)s=f(.33);
 return s;
}
export function blipDraws(sensor,g){
 const out=[],scale=rangeScale(sensor.cbc);
 for(let i=0;i<SAMPLES&&out.length<MAX_DRAWN;i++){
  const a=f((i+1)/10),p=f(Math.pow(a,g.sizePower)),alpha=Math.trunc(f(Math.pow(a,g.alphaPower))*255),pingAlpha=Math.trunc(f(Math.sqrt(a))*255);
  for(const b of sensor.samples[(sensor.newest+1+i)%SAMPLES].blips){
   if(out.length>=MAX_DRAWN)break;
   const age=f(f(f(1-p)*(b.type===7?3:g.maxAgeSize))+p);
   out.push(quad(b,f(f(age*g.blipScales[b.size])*f(g.blipRadius*scale)),b.type===7?pingAlpha:alpha,g));
  }
 }
 for(const c of sensor.custom)out.push(quad(c,f(f(1.5*g.blipScales[c.size])*g.blipRadius),Math.trunc(f(c.alpha)*255),g));
 return out;
}
// 0x1802F329C: centre = sensor origin + blip x sensor radius; half size h. Type 6 is an outward
// quad: v0 = C + h n, v1 = C - h n, v2 = v1 + 2h u, v3 = v0 + 2h u (u = (x, y), n = (y, -x)) with
// texture top on the circle edge; others axis-aligned C +- h. UVs = sprite 0 of sequence +0xE.
function quad(b,h,alpha,g){
 const cx=f(g.origin[0]+f(b.x*g.radius)),cy=f(g.origin[1]+f(b.y*g.radius));
 const corners=b.type===6?[[cx+h*b.y,cy-h*b.x],[cx-h*b.y,cy+h*b.x],[cx-h*b.y+2*h*b.x,cy+h*b.x+2*h*b.y],[cx+h*b.y+2*h*b.x,cy-h*b.x+2*h*b.y]]
  :[[cx-h,cy-h],[cx+h,cy-h],[cx+h,cy+h],[cx-h,cy+h]];
 return {corners,sequence:b.sequence,colorSlot:BLIP_COLOR_SLOT[b.type],alpha,type:b.type,id:b.id};
}
