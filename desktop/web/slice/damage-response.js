// Player damage responses (drdf) for the followed player: screen flash, motion blur
// adjustment, camera impulse and camera shake. Trace: .local-smoke/fidelity-agents/camera-fx/findings.md.
//
// Film damage_aftermath -> client apply (tag_test 140A5C460) -> per user mapped to the victim's
// player (unit +0x178, 1403E9A40/3EA300; in Theater the director maps the viewing user to the
// watched player, 1403E9AC0) -> 1405B8720/1405B8770 (halo3.dll 1801B370C/1801B38B4):
//   drdf = jpt! +0x90 datum, NONE -> matg player information[0] +0xBC;
//   class = first whose type != 1 when shield vitality (object +0xF8) > 0, else first whose type != 0;
//   aftermath +0x30 "scale" (film field2c, 5 bits over [0,2]) scales the screen flash only;
//   aftermath +0x34 "shake scale" (film field30, 5 bits over [0,2]) scales motion blur,
//   rumble, camera impulse and camera shake (args [rsp+E8]/[rsp+F0] of 1405B8770);
//   damage flag bit 3 (film field34.bit3) starts screen flash + directional flash; without it
//   a class with flags bit 0 is skipped entirely, otherwise only the two flashes are skipped.
// Per-user state (player_effect_globals +0x34 + user * 0xA4) counts down one tick per game
// update (1405B8DF0); start flags (+0x8C bits 1/2/4/8) survive until the next update.
// Camera: 1404DE1F0 (halo3.dll 18017DF44) applies 1405B7100 (halo3.dll 1801B403C) when the
// director perspective is <= 2 (first_person 0, following/dead/orbiting 1; flying = 3 is
// excluded), not in a cinematic and not while game time is paused: camera = camera * impulse * shake,
// in the camera frame (x forward, y left, z up).
import {transitionEvaluate,secondsToTicks} from './directional-damage-arrows.js';
import {chudCompositor} from './chud-pass.js';

export const DAMAGE_RESPONSE={epsilon:1e-4,frames30:30};
const f32=Math.fround,before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
const shieldAt=(track,key)=>(track?.vitality||[]).filter(s=>s.shield&&before(s.key,key)).at(-1)?.shield.value;
// maxss x, 0 (NaN -> 0), the clamp every native max-with-zero here uses.
const max0=x=>x>0?x:0;
// Linear-congruential generator of the native random seeds (1405B91E0, 14034E360).
export function lcg(state){state.seed=(Math.imul(state.seed>>>0,0x19660D)+0x3C6EF35F)>>>0;return state.seed>>>16;}
const real=state=>lcg(state)*f32(1/65535);

export function decodePlayerEffectTables(json){
 if(json?.schema!=='halo3-player-effect-tables/v1')throw Error('Player effect tables required');
 const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const periodic=bytes(json.periodicTable),dirs=bytes(json.randomDirections);
 if(periodic.length!==12*1024||dirs.length!==1026*12)throw Error('Invalid player effect tables');
 return {periodic,directions:new Float32Array(dirs.buffer,dirs.byteOffset,1026*3)};
}
// 1404CB000 (halo3.dll 1801712A8): periodic function value; 0 = one. NaN propagates exactly
// as the float code does (a zero wobble period makes the shake amplitude NaN, i.e. 0 after maxss).
export function periodicEvaluate(table,type,input){
 if(!type)return 1;
 const x=f32(input*f32(36.57143)),frac=x%1,whole=x-frac;
 const shifted=f32(whole+(whole>=0?.5:-.5)),index=Number.isFinite(shifted)?Math.trunc(shifted)&0x3FF:0;
 const row=type*1024,v0=table[row+index]/255;let v1=table[row+((index+1)&0x3FF)]/255;
 if(type===6||type===7){if(v0>.75&&.25>v1)v1+=1;const v=(1-frac)*v0+v1*frac;return v>1?v-1:v;}
 return (1-frac)*v0+v1*frac;
}
// 14034E340: one of the 1026 static unit vectors.
function randomDirection(tables,state){const i=((lcg(state)*0x402)>>>16)*3;return [tables.directions[i],tables.directions[i+1],tables.directions[i+2]];}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const normalize=v=>{const l=Math.hypot(...v);return l>0?v.map(x=>x/l):v;};
// 14041FF20: rotation by +angle about a unit axis; rows forward/left/up are R e_x, R e_y, R e_z.
function rotation(a,s,c){const [x,y,z]=a,t=1-c;
 return [[c+x*x*t,x*y*t+z*s,x*z*t-y*s],[x*y*t-z*s,c+y*y*t,y*z*t+x*s],[x*z*t+y*s,y*z*t-x*s,c+z*z*t]];}

// Damage-response starts of one victim lifetime (followed track), oldest first.
// facingAt(tick, order) -> player-control facing when this damage event was applied.
export function damageResponseStarts({events,track,responses,rate=60,facingAt=null}){
 const starts=[],unsupported=new Set();
 if(!track?.datum||!responses)return {starts,unsupported:['missing-map-damage-responses']};
 for(const event of events||[]){
  if(event?.name!=='damage_aftermath'||!Number.isFinite(event.clock))continue;
  if(event.participants?.find(p=>p.index===0)?.datum!==track.datum)continue;
  const key=[event.clock,event.order??0];
  if(Array.isArray(track.start)&&!before(track.start,key)||Array.isArray(track.end)&&!before(key,track.end))continue;
  const p=event.payload||{},tag=p.damage?.damageTagIndex??p.damageDefinition?.tagIndex;
  if(!Number.isInteger(tag)||!(String(tag) in responses.effects)){unsupported.add('unknown-damage-effect');continue;}
  const index=responses.effects[tag]??responses.defaultResponse,response=index===null||index===undefined?null:responses.responses[index];
  if(!response){unsupported.add('missing-damage-response');continue;}
  const shield=shieldAt(track,key);
  if(!Number.isFinite(shield)){unsupported.add('missing-recorded-shield-vitality');continue;}
  const excluded=shield>0?1:0,classIndex=response.classes.findIndex(c=>c.type!==excluded),c=response.classes[classIndex];
  if(!c)continue;
  const flashes=!!p['field34.bit3'];
  if(!flashes&&(c.flags&1))continue;
  // Film field2c/field30: decoder-worker scalar(q,0,2,5) == halo3.dll 1800A35F8 (reader 180084A81..AD3).
  const q=(v)=>Number.isInteger(v)?(v===0?0:v>=31?2:f32(f32(v*2)/31)):null,scale=p.aftermath?.scale??q(p.field2c),shakeScale=p.aftermath?.shakeScale??q(p.field30);
  if(scale===null||shakeScale===null){unsupported.add('missing-aftermath-scale');continue;}
  const direction=p['field0a.present']&&Array.isArray(p.field0c?.direction)?p.field0c.direction:[0,0,0];
  starts.push({key,tick:event.clock,response:response.path,classIndex,cls:c,flashes,scale,shakeScale,direction,
   facing:facingAt?.(event.clock,key[1])??null,attackerWeaponPositionRequired:!p['field34.bit2']&&!p['field08.none']});
 }
 starts.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {starts,unsupported:[...unsupported]};
}

// Replays the per-user state machine through tick `now` (inclusive of starts at or before
// [now, order]). Remaining ticks = max(0, N - (t - t0)); start flags hold during tick t0.
export function damageResponseReplay(starts,now,order=Infinity,rate=60){
 const spt=f32(1/rate),secs=t=>f32(t*spt);
 const st={flash:null,blur:null,impulse:null,shake:null},remaining=(s,t)=>s?Math.max(0,s.ticks-(t-s.t0)):0;
 for(const s of starts){
  if(!before(s.key,[now,order]))break;
  const t=s.tick,c=s.cls;
  if(s.flashes){ // 1405B9410
   const old=st.flash,d=c.screenFlash;
   if(!(old&&old.priority>d.priority&&secs(remaining(old,t))>d.duration)&&!(DAMAGE_RESPONSE.epsilon>d.intensity)){
    const durT=f32(rate*d.duration);st.flash={...d,t0:t,durT,ticks:Math.trunc(durT),intensity:f32(d.intensity*s.scale),start:s};
   }
  }
  { // 1405B8A4B..8AC6: motion blur
   const old=st.blur,d=c.motionBlur;
   if(!(old&&old.priority>d.priority&&secs(remaining(old,t))>d.duration)){
    const durT=f32(rate*d.duration);st.blur={...d,t0:t,durT,ticks:Math.trunc(durT),capScale:f32(d.capScale*s.shakeScale),effectScale:f32(d.effectScale*s.shakeScale),centerFalloffScale:f32(d.centerFalloffScale*s.shakeScale),start:s};
   }
  }
  { // 1405B8F60: camera impulse
   const old=st.impulse,d=c.cameraImpulse,ticks=old?remaining(old,t):0,scale=old?old.scale:0;
   let go=d.duration>ticks||s.shakeScale>scale;
   if(!go&&!(scale>s.shakeScale))go=d.duration>secs(ticks);
   const dir=normalize([s.direction[0],s.direction[1],0]),face=s.facing?normalize([s.facing[0],s.facing[1],0]):null;
   if(go&&face&&Math.abs(Math.hypot(...dir)**2-1)<DAMAGE_RESPONSE.epsilon&&Math.abs(Math.hypot(...face)**2-1)<DAMAGE_RESPONSE.epsilon){
    // 1402F3E90: signed angle facing -> damage direction (positive towards +left).
    let angle=Math.acos(Math.max(-1,Math.min(1,face[0]*dir[0]+face[1]*dir[1])));if(0>dir[1]*face[0]-dir[0]*face[1])angle=-angle;
    let durT=f32(rate*d.duration),n=Math.trunc(durT);
    if(Math.trunc(f32(d.duration*DAMAGE_RESPONSE.frames30))===1){const k=Math.trunc(rate/30);durT=f32(durT/k);n=Math.trunc(n/k);}
    const local=[Math.cos(angle),Math.sin(angle),0];
    // Jitter: magnitude in [min,max], random roll about the local direction. The native seed
    // (halo3.dll 182D6731C) is not in the film; a per-start seed keeps seeks stable.
    const rng={seed:(s.key[0]*65599+s.key[1])>>>0},j=d.jitter[0]+real(rng)*(d.jitter[1]-d.jitter[0]),roll=real(rng)*f32(6.283185);
    const perp=normalize(cross(local,[0,0,1])),r=rotation(local,Math.sin(roll),Math.cos(roll));
    const rolled=[0,1,2].map(i=>perp[0]*r[0][i]+perp[1]*r[1][i]+perp[2]*r[2][i]).map(x=>x*j);
    st.impulse={...d,t0:t,durT,ticks:n,scale:s.shakeScale,local,jitterVector:rolled,start:s};
   }
  }
  { // 1405B9360: camera shake
   const old=st.shake,d=c.cameraShake,ticks=old?remaining(old,t):0,scale=old?old.scale:0;
   let go=d.duration>secs(ticks)||s.shakeScale>scale;
   if(!go&&!(scale>s.shakeScale))go=d.duration>secs(ticks);
   if(go)st.shake={...d,t0:t,ticks:secondsToTicks(d.duration,rate),scale:s.shakeScale,start:s};
  }
 }
 return {state:st,remaining};
}

// Preparation, exposure and UI invalidations can redraw the same replay frame.
// Keep that frame's shake as well as its RNG position: evaluating it with dt=0
// would remove the shake and move the camera relative to the foreground rig.
// A seek or a changed victim/effect source starts a new presentation history.
export class DamageResponsePlayback {
 sample(input,epoch=null){
  const {clock,order=Infinity,rate=60,starts,table,tables,rng}=input,previous=this.frame;
  const same=previous&&previous.epoch===epoch&&previous.starts===starts&&previous.table===table&&previous.tables===tables&&previous.rng===rng&&previous.rate===rate;
  if(same&&previous.clock===clock&&previous.order===order)return previous.result;
  const dt=same&&clock>previous.clock?(clock-previous.clock)/rate:0;
  const result={sample:sampleDamageResponse({...input,dt}),dt};
  this.frame={epoch,starts,table,tables,rng,rate,clock,order,result};
  return result;
 }
}

// One rendered frame. clock: fractional replay tick; dt: game seconds advanced since the previous
// rendered frame (player_effect_globals +0x30, written per frame by 140368E48; 0 while paused).
export function sampleDamageResponse({starts,clock,order=Infinity,rate=60,dt=0,table,tables,rng}){
 const now=Math.floor(clock),frac=clock-now,spt=f32(1/rate),{state,remaining}=damageResponseReplay(starts,now,order,rate);
 const live=s=>s&&(remaining(s,now)>0||s.t0===now);
 const out={screenFlash:null,motionBlur:[1,1,1],impulse:null,shake:null,matrix:null};
 if(live(state.flash)){ // 1405B8060
  const s=state.flash,rem=remaining(s,now);
  let i=s.durT>0?transitionEvaluate(table,s.fade,rem/s.durT)*s.intensity:s.intensity;i=Math.min(1,max0(i));
  out.screenFlash={type:s.type,intensity:i,color:s.color,response:s.start.response};
 }
 if(live(state.blur)){ // 1405B7F70
  const s=state.blur,f=s.durT>0?transitionEvaluate(table,s.fade,remaining(s,now)/s.durT):1;
  out.motionBlur=[max0(1+f*s.capScale),max0(1+f*s.effectScale),max0(1+f*s.centerFalloffScale)];
 }
 let m=[[1,0,0],[0,1,0],[0,0,1]],pos=[0,0,0];
 const compose=(r,t)=>{const p2=[0,1,2].map(i=>pos[i]+m[0][i]*t[0]+m[1][i]*t[1]+m[2][i]*t[2]);
  m=r.map(row=>[0,1,2].map(i=>row[0]*m[0][i]+row[1]*m[1][i]+row[2]*m[2][i]));pos=p2;};
 if(live(state.impulse)){ // 1405B7AA4..7C0E
  const s=state.impulse,flag=s.t0===now&&remaining(s,now)===s.ticks;
  const f=flag?1:transitionEvaluate(table,s.fade,(remaining(s,now)-frac)/s.durT)*s.scale;
  const axis=cross([0,0,1],s.local),angle=f*s.rotation,push=f*s.pushback;
  compose(rotation(axis,Math.sin(angle),Math.cos(angle)),[0,1,2].map(i=>push*s.local[i]+f*s.jitterVector[i]));
  out.impulse={factor:f,angle,pushback:push,response:s.start.response};
 }
 if(live(state.shake)){ // 1405B7C13..7D27
  const s=state.shake,flag=s.t0===now&&remaining(s,now)===s.ticks,rem=remaining(s,now);
  const a=flag?1:transitionEvaluate(table,s.falloff,1-(s.duration-f32((rem-frac)*spt))/s.duration)*s.scale;
  const wobble=periodicEvaluate(tables.periodic,s.wobbleFunction,(s.duration-f32(rem*spt))/s.wobblePeriod);
  const amp=(1-s.wobbleWeight)*a+wobble*a*s.wobbleWeight,translation=max0(amp*s.randomTranslation),rot=max0(amp*s.randomRotation);
  out.shake={amplitude:amp,translation,rotation:rot,response:s.start.response};
  // 1405B6FD0: only when the frame advanced; random axis rotation, then random translation.
  if(dt>0&&(rot!==0||translation!==0)){
   const r=rot!==0?rotation(randomDirection(tables,rng),Math.sin(rot),Math.cos(rot)):[[1,0,0],[0,1,0],[0,0,1]];
   const t=translation!==0?randomDirection(tables,rng).map(x=>x*translation):[0,0,0];
   compose(r,t);
  }
 }
 if(out.impulse||out.shake)out.matrix={rows:m,position:pos};
 return out;
}
// camera * effect (14041F5E0): basis = {forward,left,up,position} world vectors.
export function applyCameraEffect(basis,matrix){
 const {forward:F,left:L,up:U,position:P}=basis,w=v=>[0,1,2].map(i=>F[i]*v[0]+L[i]*v[1]+U[i]*v[2]);
 return {forward:w(matrix.rows[0]),left:w(matrix.rows[1]),up:w(matrix.rows[2]),position:P.map((x,i)=>x+w(matrix.position)[i])};
}

// player_effect_render 1405B8450 -> 1408D74F0 with blend mode 1408A1990(ebx): the flash colour
// (8-bit truncated, 1405C93E0) is drawn only when its alpha byte > 0. The display RTV is sRGB, so
// colours are encoded for CSS; CSS blends in sRGB (the native blend is linear): approximate.
const enc=v=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
const byte=v=>Math.trunc(Math.min(1,max0(v))*255)/255;
// MCC player_effect_render 1801B34BC: flash type -> blend mode (halo3.dll 180277D38 table, see
// chud-pass.js) and vertex colour (a, r, g, b) x intensity I, packed by truncation (x 255.0 at
// 180847428) into one D3DCOLOR; drawn as a full-screen quad only when the alpha byte > 0.
// Types 1 and 3 lerp the colour toward 1 by (1 - I); type 5 scales alpha by I twice; type 6
// keeps the colour and uses (1 - I) x alpha.
export function screenFlashPass(flash){
 if(!flash)return {drawn:false,reason:'no-active-screen-flash'};
 const [a,r,g,b]=flash.color,I=flash.intensity,lerp=v=>v*I+1-I;let blendMode,c;
 switch(flash.type){
  case 0:blendMode=1;c=[r*I,g*I,b*I,a*I];break;
  case 1:blendMode=2;c=[lerp(r),lerp(g),lerp(b),lerp(a)];break;
  case 2:blendMode=3;c=[r,g,b,a*I];break;
  case 3:blendMode=4;c=[lerp(r),lerp(g),lerp(b),lerp(a)];break;
  case 4:blendMode=6;c=[r*I,g*I,b*I,a*I];break;
  case 5:blendMode=7;c=[r*I,g*I,b*I,a*I*I];break;
  case 6:blendMode=10;c=[r,g,b,(1-I)*a];break;
  default:return {drawn:false,reason:'screen-flash-type-'+flash.type+'-unsupported'};
 }
 const color=c.map(byte);
 if(!(color[3]>0))return {drawn:false,reason:'zero-alpha-byte',blendMode};
 return {drawn:true,reason:null,blendMode,color,type:flash.type,response:flash.response};
}
// With the CHUD pass active the flash is a compositor layer drawn after the CHUD and the UI
// screen; the CSS layers then stay empty.
const flashLayer={name:'screen-flash',order:90,kind:'flash',visible:false,blendMode:null,color:null};
export function screenFlashLayers(flash){
 const compositor=chudCompositor();compositor.setLayer('screen-flash',flashLayer);
 if(compositor.active()){
  const pass=screenFlashPass(flash);
  Object.assign(flashLayer,{visible:pass.drawn,blendMode:pass.blendMode??null,color:pass.color??null});
  return {layers:[],reason:pass.reason,chudPass:pass};
 }
 flashLayer.visible=false;
 if(!flash)return {layers:[],reason:'no-active-screen-flash'};
 const [a,r,g,b]=flash.color,I=flash.intensity,rgb=[r,g,b];let src,alpha,blend,extra=null;
 switch(flash.type){
  case 0:src=rgb.map(x=>x*I);alpha=a*I;blend='plus-lighter';break;             // add: ONE/ONE
  case 1:src=rgb.map(x=>x*I+1-I);alpha=a*I+1-I;blend='multiply';break;         // multiply: DEST_COLOR/ZERO
  case 2:src=rgb;alpha=a*I;blend='normal';break;                               // alpha blend
  case 4:src=rgb.map(x=>x*I);alpha=a*I;blend='lighten';break;                  // max: ONE/ONE MAX
  case 5:src=rgb.map(x=>x*I);alpha=a*I*I;blend='plus-lighter';extra=1-byte(alpha);break; // multiply add: ONE/INV_SRC_ALPHA
  case 6:src=rgb;alpha=(1-I)*a;blend='normal';break;                           // inv alpha blend: INV_SRC_ALPHA/SRC_ALPHA
  default:return {layers:[],reason:'screen-flash-type-'+flash.type+'-unsupported'}; // 3 double multiply: 2*src*dst
 }
 if(!(byte(alpha)>0))return {layers:[],reason:'zero-alpha-byte'};
 const css=v=>Math.round(enc(byte(v))*255),color=`rgb(${src.map(css).join(' ')})`;
 const layers=[];
 if(extra!==null)layers.push({background:`rgb(${[extra,extra,extra].map(css).join(' ')})`,opacity:1,blend:'multiply'});
 layers.push({background:color,opacity:blend==='normal'?(flash.type===6?1-byte(alpha):byte(alpha)):1,blend});
 return {layers,reason:null};
}
