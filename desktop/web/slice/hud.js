import {imageLoaded} from './image-loaded.js';
import {EquipmentHud} from './equipment-hud.js';
import {chudSimplePixels,chudDisplayColor,chudDisplayChannel,chudMeterShieldPixels,chudMeterShieldFlashPixels,chudMeterEmptyTint} from './chud-simple.mjs';
import {ScopeHud,scopeZoomFromNativeState} from './scope-hud.js';
import {playbackScopeZoom} from './playback-zoom.js';
// ui\chud\animations\dimming / center_dimming alpha function (identical data in both tags).
const VISOR_DIMMING_FUNCTION='AiQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD8AAIA/AAAAAAAAgD8EAADNAAAAAAAAAAA=';
import {NativeHudText} from './native-hud-text.js';
import {scoreMeterPixels} from './score-meter.js';
import {drawInteractionPrompt} from './interaction-hud.js';
import {recordedAppearance} from './armor.js';
import {DIRECTIONAL_DAMAGE} from './directional-damage-arrows.js';
import {DirectionalDamageBlobRenderer} from './directional-damage-blobs.js';
import {armingMeterWidget} from './assault-arming-meter.js';
import {MotionSensor,SensorCadence,SAMPLES,mccFrameHz,sensorTraits,blipDraws,relation,rangeMeters,sensorEnabled,rangeLabelBits,ChudWidgetTimer,chadTime,chadChannel} from './motion-sensor.mjs';
import {ChudRecorder,chudCompositor} from './chud-pass.js';
// Glyph quads are single quads (no widget tessellation or 2-texel border) in the CHUD pass.
class ChudHudText extends NativeHudText{
 draw(ctx,...args){const previous=ctx.chudPrimitive;ctx.chudPrimitive='glyph';try{return super.draw(ctx,...args);}finally{ctx.chudPrimitive=previous;}}
}
// H3EK 14094DAEA: chud game state bit per game engine type.
const roundIntroEngineStates={1:0x10,2:0x20,3:0x40,4:0x80,5:0x2000,6:0x800,7:0x100,8:0x200,9:0x400,10:0x1000,12:0x10000};
// H3EK 1403C1190 returns true for engine types 2-5 and types past its table,
// giving game team "doesn't apply" (14094DBE7). The special-player bit that
// would take precedence is written only by 1407DD333 and 1407E5B68.
const roundIntroNeutralEngines=new Set([2,3,4,5,12]);
// CTF, Territories, Assault and VIP: 1403C1190 / MCC 1800BF484 (variant
// noSidedRoles) gives "doesn't apply"; otherwise offense/defense by the
// recorded defending team (scoreboard.js defendingTeam).
const roundIntroSidedEngines=new Set([1,6,8,9]);
// Special player: 1407DD333 (Juggernaut) and 1407E5B68 (VIP) OR 9 into HUD
// state +0x1A4 (user +0x488), i.e. bit 3 of the +0x62C word that 14094DBA1
// tests before anything else: game team |= 8, and for engine type 6 with
// sides also |= 16 "special and defense" (14094DB8A/14094DC08).
function roundIntroSpecial(board,track){
 const type=board.engineType,s=board.gameMode?.sample;
 if(type===7){
  // 1407DD300: player == G+E19C and G+E1A4 == 0.
  const j=s?.juggernaut;if(!j||j.playerIndex===null||j.countdownTicksE1A4===null)return {unsupported:'Juggernaut state not recorded'};
  return {special:track.slot===j.playerIndex&&j.countdownTicksE1A4===0};
 }
 if(type===6){
  // 1407E6CD0: G+E19C[team] == player (team 8 = none); 1407E5B62: the player
  // has a unit, which holds for a live track (slot >= 0, checked by the caller).
  const v=s?.vip;if(!v)return {unsupported:'VIP state not recorded'};
  if(!Number.isInteger(track?.team))return {unsupported:'Viewed player team unavailable'};
  return {special:track.team>=0&&track.team<8&&v.playerE19C[track.team]===track.slot};
 }
 return {special:false};
}
// 0xd2c48: first active designator slot holding the team, else 8.
function roundIntroDesignatorIndex(d,team){for(let i=0;i<9;i++)if(d.activeMask&(1<<i)&&d.teams[i]===team)return i;return 8;}
function roundIntroGameTeam(board,track){
 const type=board?.engineType;
 if(roundIntroNeutralEngines.has(type))return {gameTeam:4};
 if(![6,7,10].includes(type)&&!roundIntroSidedEngines.has(type))return {unsupported:'Game team state unavailable'};
 if([6,7,10].includes(type)&&(!Number.isInteger(track?.slot)||track.slot<0))return {unsupported:'Viewed player slot unavailable'};
 const special=roundIntroSpecial(board,track);if(special.unsupported)return special;
 if(special.special){
  if(type===6&&typeof board.noSidedRoles!=='boolean')return {unsupported:'Variant sided-role flag unavailable'};
  return {gameTeam:type===6&&!board.noSidedRoles?8|16:8,special:true};
 }
 // Juggernaut and Infection never give "doesn't apply" (1403C1190); the role
 // is engine vfunc +0x160: designator slot of the team (0xd2c48) or, for
 // Infection, whether the player is a zombie (1407E3B00). 0 is defense.
 if(type===7){
  const d=board.gameMode?.designators;if(!d)return {unsupported:'Designator teams not recorded'};
  if(!Number.isInteger(track.team))return {unsupported:'Viewed player team unavailable'};
  return {gameTeam:roundIntroDesignatorIndex(d,track.team)===0?2:1};
 }
 if(type===10){
  const p=board.gameMode?.infection?.[track.slot];if(!p||p.zombie===null)return {unsupported:p?.reason??'Infection state not recorded'};
  return {gameTeam:p.zombie?1:2};
 }
 if(typeof board.noSidedRoles!=='boolean')return {unsupported:'Variant sided-role flag unavailable'};
 if(board.noSidedRoles)return {gameTeam:4};
 if(!board.defendingTeam)return {unsupported:'Defending team not recorded for this round'};
 if(!Number.isInteger(track?.team))return {unsupported:'Viewed player team unavailable'};
 return {gameTeam:track.team===board.defendingTeam.team?2:1,defendingTeam:board.defendingTeam};
}
function shieldAt(track,clock,order=Infinity){
 const sample=(track.vitality||[]).filter(s=>(s.key[0]<clock||s.key[0]===clock&&s.key[1]<=order)&&s.shield).at(-1);
 return sample?{value:sample.shield.value,clock:sample.key[0],assumed:false}:{value:1,clock:null,assumed:true};
}
function shieldFlashAt(input,track,clock,order,rate,profile){
 const inactive=reason=>({active:false,reason,ageMs:null,flashAmount:null,opacityScale:null});
 if(!profile)return inactive('authored-flash-profile-unavailable');
 if(!input||input.source!=='halo3-native-player-state/v1'||input.clock!==clock||input.order!==order||input.lifetime!==track?.lifetime)return inactive('unverified-shield-frame');
 if(!input.breaking||!Array.isArray(input.breakKey)||!input.breakKey.every(Number.isFinite))return inactive('no-recorded-shield-break');
 if(!Number.isFinite(rate)||rate<=0)return inactive('recorded-rate-unavailable');
 const [breakClock,breakOrder]=input.breakKey,ageMs=(clock-breakClock)*1000/rate;
 if(breakClock>clock||breakClock===clock&&breakOrder>order)return inactive('break-after-frame-order');
 const animation=profile.animation,c=animation?.coefficients,keys=animation?.keyframes;
 if(!Array.isArray(c)||c.length!==4||!c.every(Number.isFinite)||keys?.length!==2||!keys.every(k=>Number.isFinite(k.timeOffset)&&Number.isFinite(k.value))||
    !Number.isFinite(animation.durationMs)||animation.durationMs<=0||!Number.isFinite(animation.emptyAlphaScale)||!Number.isFinite(animation.filledAlphaScale))return inactive('unsupported-authored-flash-evaluator');
 // ui\chud\animations\shields_out has flags "loop seesaw": while the widget's flash state bit holds (non weapon flash
 // "shield empty"), the Flash channel runs 0 -> 1 -> 0 over twice its 150 ms keyframe span, again and again. Engine video
 // (Assembly asq_descent_4127F544, shield empty from tick 1728 to the death at 1930): the red bar peaks every 18 ticks
 // (ticks ~1827, 1845, 1863), i.e. the phase runs from the break. A one-shot animation plays once, as before.
 const span=animation.durationMs,phase=animation.loopSeesaw&&ageMs>=0?ageMs%(2*span):ageMs;
 const active=animation.loopSeesaw?ageMs>=0:ageMs>=0&&ageMs<span,t=Math.max(0,Math.min(1,(phase>span?2*span-phase:phase)/span));
 // The chad Flash channel runs between its two keyframes along the function's
 // cubic subcurve (Icebox chad 2460: -2t^3+3t^2). The installed chud_meter_hlsl
 // PC path blends empty alpha (output scalar D) to filled alpha (output scalar C)
 // with Meter scalar B, selected by FlashAnimation.
 const flashAmount=keys[0].value+(keys[1].value-keys[0].value)*(((c[0]*t+c[1])*t+c[2])*t+c[3]),opacityScale=animation.emptyAlphaScale+(animation.filledAlphaScale-animation.emptyAlphaScale)*flashAmount;
 return {active,reason:active?null:'outside-authored-duration',ageMs,flashAmount,opacityScale};
}
// Coefficients of a tag function holding one cubic segment over the whole domain:
// type 8, data size 28, one segment whose upper bound is FLT_MAX, then a,b,c,d of
// a*t^3+b*t^2+c*t+d. Any other encoding is left unsupported rather than guessed.
function cubicFunctionCoefficients(hex){
 if(typeof hex!=='string'||!/^[0-9A-F]{120}$/i.test(hex))return null;
 const bytes=new Uint8Array(hex.match(/../g).map(h=>parseInt(h,16))),view=new DataView(bytes.buffer);
 if(bytes[0]!==8||view.getInt32(28,true)!==28||view.getInt32(32,true)!==1||view.getUint32(40,true)!==0x7F7FFFFF)return null;
 const c=[44,48,52,56].map(offset=>view.getFloat32(offset,true));
 return c.every(Number.isFinite)?c:null;
}
// Shield meter profiles from the loaded map's prepared scene (hud-shield.json,
// extractor ChudShieldAssets.cs: globals player representation -> unit HUD chdt ->
// shield widget -> bitmap widgets and chad animations). The HUD drawn here is the one
// whose widgets the packaged layout places; every value is read from the map.
// chud_meter_shield's .25 gradient edge is shader code.
// "flahsy" is the flash widget of every full-size window state (720p fullscreen included); "flahsy_small" is 480i
// quarterscreen only (spartan.chud_definition state data).
const shieldFlashWidget='flahsy',shieldMeterWidget='meter';
function shieldProfilesFromChud(chud,mapHash,widgets){
 const profiles={flash:null,recent:null};
 if(chud?.schema!=='halo3-chud-shield/v2'||chud.sourceMapHash!==mapHash||!Array.isArray(chud.huds))return profiles;
 const keyOf=entry=>entry.hud?.name?.split('\\').at(-1)+'/'+entry.widget?.name+'/';
 const placed=chud.huds.filter(entry=>[shieldFlashWidget,shieldMeterWidget].some(name=>widgets?.[keyOf(entry)+name]));
 if(placed.length!==1)return profiles;
 const entry=placed[0],base=keyOf(entry);
 const bitmapWidget=name=>{const b=entry.widget.bitmaps?.find(row=>row.name===name);return b&&widgets?.[base+name]&&b.bitmap&&b.render?.length===1?b:null;};
 const scalar=(render,output)=>{const i=['LocalA','LocalB','LocalC','LocalD'].indexOf(render.outputScalars?.[output]);return i<0?null:render.localScalars?.[i]??null;};
 const flash=bitmapWidget(shieldFlashWidget),flashRender=flash?.render[0],flashRef=flash?.animation?.[0]?.flashing?.animation;
 const channel=flashRef&&chud.animations?.[flashRef.tagIndex]?.flash;
 if(flashRender?.shaderType==='Meter'&&flashRender.outputScalars?.[1]==='FlashAnimation'&&channel?.length===1)
  profiles.flash={bitmap:flash.bitmap,widget:base+flash.name,trigger:'recorded-shield-vitality-break-only',exactParity:false,
   animation:{tagIndex:flashRef.tagIndex,tag:flashRef.name,channel:'Flash',output:'Meter.OutputScalarB',keyframes:channel[0].keyframes,loopSeesaw:/LoopSeesaw/.test(String(chud.animations[flashRef.tagIndex].flags)),
    durationMs:channel[0].keyframes?.at(-1)?.timeOffset,coefficients:cubicFunctionCoefficients(channel[0].function),
    emptyAlphaScale:scalar(flashRender,3),filledAlphaScale:scalar(flashRender,2)}};
 const meter=bitmapWidget(shieldMeterWidget),meterRender=meter?.render[0];
 if(meterRender?.shaderType==='MeterShield')
  profiles.recent={bitmap:meter.bitmap,widget:base+meter.name,shader:'chud_meter_shield',input:meterRender.externalInput,rangeInput:meterRender.rangeInput,
   gradientFraction:.25,alphaScale:scalar(meterRender,2),timingSource:'chud-user+0x2824 (halo3.dll 1802D07A2) per tick from recorded shield vitality',rangeBindingVerified:true,exactParity:false};
 return profiles;
}
// Range input 7 drives the meter's recent band from the shield S up to the held level R.
function shieldRecentDamageAt(track,clock,order=Infinity,rate=60,profile=null){
 const inactive=reason=>({active:false,reason,current:null,previous:null,extent:0,holdStartTick:null,exactParity:false});
 if(!profile||profile.shader!=='chud_meter_shield'||profile.input!=='ShieldAmount'||profile.rangeInput!=='ShieldRecentDamage'||profile.gradientFraction!==.25||!Number.isFinite(profile.alphaScale))return inactive('authored-meter-profile-unavailable');
 const state=shieldRecentHoldAt(track,clock,order,rate);
 if(!state)return inactive('no-recorded-shield-vitality');
 const extent=state.previous-state.current;
 if(!(extent>0))return inactive(state.holding?'held-level-clamped':'no-held-shield-level');
 return {active:true,reason:null,current:state.current,previous:state.previous,extent,holdStartTick:state.holdStartTick,holdTicks:state.holdTicks,exactParity:false};
}
// CHUD input 7 "shield recent damage" (tag_test input enum table) is per-user CHUD +0x2824
// (halo3.dll 1802CEF12, clamped to [0,1] at 1802CEDB3). The per-user update 1802D0674
// (1802D07A2..1802D08B5, edi = 0 at 1802D069C) compares it, R, with the HUD shield S (+0x438):
// R > S: restart the hold clock T only when the counter C is -1, hold while
//   (now - T) x seconds-per-tick < 0.5 (180846D00), else R = S, C = trunc(C + elapsed), T = now;
// R <= S: R = S, C = -1 when S rose, T = now.
// Game time advances per tick, so the state is evaluated once per tick from the recorded
// shield vitality (C stays -1 or 0: a hold always releases at 0.5 s).
export function shieldRecentHoldAt(track,clock,order=Infinity,rate=60){
 const spt=Math.fround(1/rate),now=Math.floor(clock);
 const samples=(track?.vitality||[]).filter(s=>s.shield&&(s.key[0]<clock||s.key[0]===clock&&s.key[1]<=order));
 if(!samples.length||!(rate>0))return null;
 let hold=Math.max(1,Math.ceil(.5*rate)-1);while(Math.fround(hold*spt)<.5)hold++;
 let R=0,C=-1,T=samples[0].key[0];
 const step=(t,s)=>{
  if(R>s){if(C<0)T=t;if(Math.fround((t-T)*spt)<.5)C=0;else{R=s;C=0;T=t;}}
  else{const old=R;R=s;if(s>old)C=-1;T=t;}
 };
 for(let i=0;i<samples.length;i++){
  const t=samples[i].key[0],next=samples[i+1]?.key[0];
  if(next===t)continue; // one CHUD update per tick sees the tick's last sample
  const s=samples[i].shield.value,end=next===undefined?now:Math.min(now,next-1);
  step(t,s);
  // S stays constant through `end`: a hold releases at T + hold; T follows every update after.
  if(R>s){if(T+hold<=end){step(T+hold,s);T=end;}}
  else T=end;
 }
 const clamp=v=>Math.max(0,Math.min(1,v)),current=samples.at(-1).shield.value;
 return {current:clamp(current),previous:clamp(R),holding:R>current,holdStartTick:R>current?T:null,holdTicks:hold};
}
export function shieldRecentMeterAlpha(bitmapAlpha,meterFraction,current,previous,alphaScale=.7){
 if(!(previous>current)||meterFraction<=current||meterFraction>previous)return 0;
 const ramp=Math.max(0,Math.min(1,(meterFraction-current)/(.25*(previous-current))));
 return Math.round(bitmapAlpha*alphaScale*ramp);
}
function grenadeHudState(samples,clock,order=Infinity,inspection=false){
 const sample=(samples||[]).filter(s=>s.clock<clock||s.clock===clock&&(s.order??-Infinity)<=order).at(-1);
 const counts=inspection?null:sample?.counts??null;
 // Requested inventory dimming; unknown counts are not evidence of absence.
 const selected=inspection||!Number.isInteger(sample?.selected)||sample.selected<0||sample.selected>3?null:sample.selected;
 return {counts,selected,opacity:['frag','plasma','brute','firebomb'].map((_,i)=>counts?.[i]===0?.15:.9)};
}
export function ammoReserveText(ammo,inspection=false){
 if(inspection)return '--';
 // Native Icebox (Sentinel Slayer) frames 614/1808/3607/5405: battery_life shows the infinity
 // glyph under the variant's infinite ammo, so test it before the battery branch.
 if(ammo.infiniteReserve)return '\u221e';
 if(ammo.mode==='battery')return ammo.loaded===null?'?%':String(ammo.loaded)+'%';
 return ammo.reserve===null?'?':String(ammo.reserve);
}
// Weapon chdt ammo_area "meter" on ui\chud\bitmaps\ballistic_meters (H3EK ui\chud\battle_rifle,
// assault_rifle, sniper_rifle.chud_definition; test-chud-ammo-meter.mjs): chud_meter with colour outputs
// A custom color A (0), B highlight, C primary background, D flash; scalar outputs A weapon ammo loaded,
// B flash animation, C custom scalar A (1), D custom scalar B (.1). chud_meter_hlsl pc path
// (build_subpixel_result_shared_pc): 255*b - A < .5 -> A*g + B*(1-g) at alpha*C, else C*(1-F) + D*F at
// alpha*(D*(1-F) + C*F) with F = scalar B. Colours are linear tag values the sRGB RTV encodes. The
// extracted atlas keeps coverage in R (its A is opaque) and the round index in B.
export const BALLISTIC_METER_RENDER={filledAlphaScale:1,emptyAlphaScale:.1};
export function ballisticMeterPixels(source,rect,loaded,flash,skin,render=BALLISTIC_METER_RENDER){
 const {left,top,width,height}=rect,out=new Uint8ClampedArray(width*height*4),F=Math.max(0,Math.min(1,flash||0));
 const empty=[0,1,2].map(c=>chudDisplayChannel((skin.primaryBackground[c]*(1-F)+skin.flash[c]*F)/255)),emptyAlpha=render.emptyAlphaScale*(1-F)+render.filledAlphaScale*F;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const s=((top+y)*source.width+left+x)*4,d=(y*width+x)*4,g=source.data[s+1]/255,full=loaded!==null&&source.data[s+2]-loaded<.5;
  for(let c=0;c<3;c++)out[d+c]=full?chudDisplayChannel(skin.highlight[c]*(1-g)/255):empty[c];
  out[d+3]=source.data[s]*(full?render.filledAlphaScale:emptyAlpha);
 }
 return out;
}
// The meter flashes on weapon flash "ammo loaded low" with ui\chud\animations\flash_test: flags 4
// (loop seesaw), flash keyframes 0:0 400:0 500:1 600:1 800:0, empty default function (linear). Native
// Cyberdyne 6eef7f40 frames (game ticks 2970-2992, empty BR magazine, 72 in reserve) show the linear
// 400->500 rise, the 500->600 hold and the 600->800 fall, and F dropping to 0 the tick the reload starts
// (2992). The phase follows a real-time widget timer (it differs between two recordings of the same
// ticks). Flash bit 0 "ammo loaded low": 1802CD8E8 sets it (1802CDC34..CDC49) when rounds loaded <= the
// weapon chdt's "low ammo loaded threshold" (chdt +0xC) and magazine 0 is not busy (180366354: weapon +0x230
// state 1..6, i.e. not reloading); reserve is not an input. The chdt is the weapon's "chud interface"
// (weapon +0x414, read at 1802CD97D). Thresholds per weapons.json profile, from the H3EK exports
// (test-chud-low-ammo-threshold.cjs re-derives them).
export const LOW_AMMO_FLASH={periodMs:800,loop:false,seesaw:true,flash:{keyframes:[{timeOffset:0,value:0},{timeOffset:400,value:0},{timeOffset:500,value:1},{timeOffset:600,value:1},{timeOffset:800,value:0}],coefficients:[0,0,1,0]}};
export const CHUD_LOW_AMMO_LOADED_THRESHOLDS={
 'battle-rifle':8,'assault-rifle':8,'magnum':3,'sniper-rifle':1,'rocket-launcher':1,'excavator':2,'shotgun':2,'needler':4,
 'spike-rifle':10,'plasma-pistol':0,'primary-skull':0,'secondary-skull':0,'forge-ball':0,'spartan-laser-overloaded':0,
 'energy-blade':0,'plasma-rifle':0,'smg':18,'spartan-laser':0,'brute-shot':2,'gravity-hammer':0,'flak-cannon':2,'beam-rifle':0,
 'sentinel-gun':0,'covenant-carbine':5,'smg-silenced':18,'automag':3,'plasma-rifle-red':0,'golf-club':0,'flag':0,'assault-bomb':0,
 'ball':0,'missile-pod':2,'machinegun-turret':75,'plasma-cannon':75,'flamethrower':0};
// threshold: CHUD_LOW_AMMO_LOADED_THRESHOLDS of the weapon (null when unknown: no flash).
export function lowAmmoFlashing(ammo,inspection=false,threshold=null){
 return !inspection&&!!ammo&&ammo.mode!=='battery'&&ammo.mode!=='none'&&Number.isInteger(threshold)&&ammo.reloading===false&&Number.isFinite(ammo.loaded)&&ammo.loaded<=threshold;
}
export function lowAmmoFlashAmount(ms){return chadChannel(LOW_AMMO_FLASH.flash,chadTime(ms,LOW_AMMO_FLASH),LOW_AMMO_FLASH.periodMs,0);}
// Ammo-area widgets of zoomable weapons that do not draw at every zoom level: [unit zoom state, hidden
// state] of the widget or collection state data in the H3EK ui\chud\<weapon>.chud_definition that the
// weapons.json profile's .weapon tag references ("magnification levels" > 0; test-chud-weapon-zoom-hidden.cjs
// re-derives the table). halo3.dll 1802CC530 builds the user words: unit zoom state +0x41A = unzoomed 1 /
// zoom lvl 1 2 / zoom lvl 2 4 from zoom level +0x454 = -1/0/1 (1802CD54C..CD56D); hidden state +0x424 bit 0
// "zoomed" = a unit and zoom level != -1 (1802CD852..CD884). 1802CE574 needs every nonzero word to intersect
// (zoom: state +0x16); 1802CE814 sets widget flag +5 bit 0 when the widget's or its collection's hidden word
// (+0x28) meets +0x424, and the bitmap and text draws skip it (1802EEBF9, 1802F0CB9). The flash words do not
// gate drawing. Map copies of these chdts (layout mapSpecificHud) carry no state data; their state words are
// assumed equal to H3EK's and are unverified.
export const CHUD_WEAPON_ZOOM_STATES={
 'sniper-rifle/ammo_area/meter':[7,1],'rocket-launcher/ammo_area/meter':[0,1],'flak-cannon/ammo_area/meter':[0,1],
 'spartan-laser/ammo_area_right/meter':[0,1],'spartan-laser/ammo_area_right/meter_border':[0,1],
 'beam-rifle/ammo_area_right/meter':[1,0],'beam-rifle/ammo_area_right/meter_border':[1,0]};
// zoom: the CHUD's scope zoom ({active, level 1|2} = native zoom level + 1). The widget entry and its
// collection entry must both pass.
export function chudWeaponZoomVisible(key,zoom){
 const zoomed=zoom?.active===true,bit=!zoomed?1:zoom.level===2?4:2,[weapon,collection]=String(key).split('/');
 return [key,weapon+'/'+collection].every(k=>{const s=CHUD_WEAPON_ZOOM_STATES[k];return !s||(!s[0]||(s[0]&bit)!==0)&&!(zoomed&&s[1]&1);});
}
// Motion sensor inputs for slice/motion-sensor.mjs (native halo3.dll 0x18032D374 / 0x18032DA98).
// Objects: the frame's live player bipeds. Stand-ins (reported in `unresolved`): object position =
// recorded origin (native object +0x1C bounding centre); velocity = recorded origin delta over the
// last tick x tick rate (native physics velocity); firing = a recorded shot of that lifetime within
// the unit's 0.3 s fire timer (native unit +0x24C/+0x24D set by weapon event types 1..4,
// 0x180379F64); yaw = recorded aim (native per-user facing [tls+0xC0]+0x514); respawn timer =
// track start (spawn) + tps x max(variant +0x10F, 1) ticks (0x1800E7AEC).
// `at(c)` gives the inputs at an earlier clock c of the same draw interval (the MCC frames between
// two viewer draws): motion, aim, fire and respawn timers are resampled at c, while liveness
// (deaths, vitality, the frame's tracks) stays the frame's.
// A track's player has a live unit at clock (the sensor's player unit test, DLL 0x1802D349C).
function motionSensorTrackAlive(data,clock){
 const order=data.order??Infinity,dead=new Set(data.deadTracks||[]);
 const before=(key,c=clock,o=order)=>key[0]<c||key[0]===c&&key[1]<=o;
 return t=>{
  if(t.slot<0||dead.has(t.id)||!before(t.start)||t.end&&before(t.end))return false;
  // A zero health row is not a death (HaloPlayback.animatedFocus): the unit is live until its track ends.
  return true;
 };
}
function motionSensorInputs(data,focus,clock,sampleTrack,replay,modes){
 const order=data.order??Infinity,options={...data.samplingOptions,order},dead=new Set(data.deadTracks||[]),unresolved=new Set();
 const before=(key,c=clock,o=order)=>key[0]<c||key[0]===c&&key[1]<=o;
 const alive=motionSensorTrackAlive(data,clock);
 if(!alive(focus))return null;
 const frameOwn=data.actorSamples?.[focus.id]||sampleTrack(focus,clock,options);if(!frameOwn?.position)return null;
 const tps=Number.isFinite(data.rate?.value)&&data.rate.value>0?data.rate.value:replay?.rate?.value;
 if(!(tps>0))return null;
 const word=o=>modes?.wrapperInt16?modes.wrapperInt16(replay,o):null,traits=sensorTraits(word);
 traits.unresolved.forEach(r=>unresolved.add(r));
 const duration=modes?.wrapperByte?modes.wrapperByte(replay,0x10f):null,teamsEnabled=!!replay?.gameVariant?.teamsEnabled;
 const fireTicks=Math.round(.3*tps);
 // Corpses stay biped objects natively; whether death clears unit +0x178 (player) -- which picks the
 // 0.03 vs sneak-speed threshold -- is untraced, so they are not tracked.
 if(dead.size)unresolved.add('corpse-unit-player-untraced');
 unresolved.add('vehicles-not-in-hud-frame');
 const live=data.tracks.filter(alive),velocities=new Map();
 const at=c=>{
  const exact=c===clock,o=exact?order:Infinity,own=exact?frameOwn:sampleTrack(focus,c,options);if(!own?.position)return null;
  const aim=own.aim?.direction||[1,0,0],yaw=Math.atan2(aim[1],aim[0]),tick=Math.floor(c),objects=[];
  for(const t of live){
   if(!before(t.start,c,o))continue;
   const self=t.id===focus.id,s=self?own:exact&&data.actorSamples?.[t.id]||sampleTrack(t,c,options);
   if(!s?.position||['stale','saturated coordinate'].includes(s.status))continue;
   let velocity=velocities.get(t.id+':'+tick);
   if(velocity===undefined){
    const p1=sampleTrack(t,tick,{...options,order:Infinity}),p0=sampleTrack(t,tick-1,{...options,order:Infinity});
    velocity=p1?.position&&p0?.position&&tick-1>=t.start[0]?p1.position.map((v,i)=>(v-p0.position[i])*tps):null;velocities.set(t.id+':'+tick,velocity);
   }
   const firing=(data.shots||[]).some(x=>x.lifetime===t.lifetime&&before([x.clock,x.order??Infinity],c,o)&&x.clock>c-fireTicks);
   const respawnTimerActive=duration===null?null:c-t.start[0]<tps*Math.max(duration,1);
   const obj={id:t.id,type:'biped',self,team:t.team,viewerTeam:focus.team,teamsEnabled,hasPlayer:true,position:s.position,velocity,firing,respawnTimerActive,crouchBit:false,blipSize:0};
   // Tracking gate and blip type read the native relation (motion-sensor.mjs relation()).
   obj.relation=relation(obj);
   objects.push(obj);
  }
  return {traits,objects,origin:own.position,yaw,ticksPerSecond:tps,teamsEnabled,unresolved};
 };
 unresolved.add('position-object-origin');unresolved.add('velocity-from-recorded-origin-delta');unresolved.add('crouch-bit-unapplied');
 return {...at(clock),at};
}
// Navpoint entries with E+0x10 & 0x40 (KotH hill 0x40/0x41, oddball 0x41, VIP player 0x41) from the
// previous frame's published navpoint state (preview.js builds them after the HUD pass, while native
// builds them just before the sensor sample: one-frame lag, reported).
function motionSensorNavpoints(state,focus){
 if(!state||state.selectedPlayerId!==focus.playerId)return {entries:[],lagged:false};
 const entries=[];
 for(const e of state.objectiveEntries||[])if(Array.isArray(e.world)&&e.flags&0x40)entries.push({active:true,flags:e.flags,position:e.world,alpha:1,id:e.datum});
 for(const e of state.entries||[]){
  if(!e.engineOverride?.vip||e.dead||!Array.isArray(e.world))continue;
  const waypoint=Number.isInteger(e.waypoint)?e.waypoint:2,targeted=state.targetPlayerId===e.playerId;
  if(!(waypoint===3||!e.enemy&&waypoint===2)&&!targeted)continue;
  entries.push({active:true,flags:0x41,position:e.world,alpha:1,id:'p:'+e.playerId});
 }
 return {entries,lagged:true};
}

export class FirstPersonHud{
 constructor(stage){this.stage=stage;
  // Directional damage blob/apply output (chud_draw_screen_LDR, before the main CHUD): a
  // screen-space layer beneath the CHUD canvas.
  this.blobCanvas=document.createElement('canvas');this.blobCanvas.id='directional-damage-blobs';this.blobCanvas.setAttribute('aria-hidden','true');
  Object.assign(this.blobCanvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none'});stage.append(this.blobCanvas);
  this.canvas=document.createElement('canvas');this.canvas.id='first-person-hud';this.canvas.setAttribute('aria-label','First-person HUD');stage.append(this.canvas);this.projection=window.HaloHudProjection.create(this.canvas);this.ctx=this.projection.ctx;this.assets={};
  // In-pipeline CHUD (chud-pass.js): widgets record here and draw after the final composite.
  this.recorder=new ChudRecorder();this.chudLayer={name:'chud',order:10,kind:'quads',mode:'chud',recorder:this.recorder,visible:false};
  chudCompositor().setLayer('chud',this.chudLayer);
  // Directional damage arrows (12-04): their own layer, flagged ldr, because the engine draws them in chud_draw_screen_LDR
  // (H3EK 0x1408DB120 -> 0x14094F120 -> 0x1409A93E0: the arrow loop, then the blob pass + apply) BEFORE postprocess; the host
  // draws ldr layers into its scene LDR target ahead of the post chain. Order 8.5: under the blobs (9), under the CHUD (10).
  this.arrowRecorder=new ChudRecorder();this.arrowLayer={name:'damage-arrows',order:8.5,kind:'quads',mode:'chud',recorder:this.arrowRecorder,visible:false,ldr:true};
  chudCompositor().setLayer('damage-arrows',this.arrowLayer);}
 // Post-composite hook (preview.js): CHUD, UI screen and screen flash into the frame.
 compose(renderer){const state=chudCompositor().compose(renderer);if(globalThis.window?.slicePreview)window.slicePreview.chudPass=state;return state;}
 // The image element for one HUD file: the one load() requested ahead (warmImages), else a new request.
 hudImage(src){const warmed=this.warmImages?.get(src);if(warmed)return warmed;const image=new Image();image.src=src;return image;}
 async load(){
  this.nativeText=new ChudHudText(window.HaloNativeHudData||(window.HaloHost||window.parent).HaloNativeHudData);await this.nativeText.load();
  this.scoreLayout=await fetch('assets/native-scoreboard.json').then(r=>{if(!r.ok)throw Error('Native scoreboard definition missing');return r.json();});
  // Authored highlight is linear; the display RTV sRGB-encodes it on screen.
  this.scoreHighlight='rgb('+chudDisplayColor(this.scoreLayout.highlight.match(/^#(..)(..)(..)$/).slice(1).map(h=>parseInt(h,16))).join(',')+')';
  const response=await fetch('assets/hud-layout.json');if(!response.ok)throw Error('HUD layout missing');this.layout=await response.json();
  const mapHash=(window.HALO_MAP?.sourceMapHash||(window.HaloHost||window.parent)?.HALO_MAP?.sourceMapHash||'').toLowerCase();
  const vehiclePresentation=(window.HaloHost||window.parent)?.HaloVehiclePresentation??window.HaloVehiclePresentation;
  const vehicleWidgets=[...Object.values(vehiclePresentation?.vehicles??{}).flatMap(v=>v.hud?.widgets??[]),...Object.values(this.layout.supportReticles||{})];
  // Every image this load reads one after another is requested here at once (hudImage hands the same element to the step
  // that used to create it), so the steps below no longer each wait a turn in the host's answer queue behind the model and
  // scene images requested at the same moment (measured 12-14: 0.55 s + 0.19 s + six short waits in a 1.5 s stage).
  // Each step still reads its own image in the same order. HaloPrototype.hudWarm=false (host: MCC_HUD_WARM=0) turns it off.
  this.warmImages=null;
  if(window.HaloPrototype?.hudWarm!==false&&window.HaloHudWarm!==false){
   const warm=this.warmImages=new Map(),add=file=>{const src='assets/'+file;if(typeof file==='string'&&!warm.has(src)){const image=new Image();image.src=src;warm.set(src,image);}};
   const tracked=this.layout.motionTracker?.bitmaps??{};
   for(const widget of vehicleWidgets)if(/^vehicle-hud-[a-f0-9]{64}\.png$/.test(widget.file))add(widget.file);
   for(const name of Object.keys(this.layout.sprites))if(!(name in tracked))add('hud-'+name+'-mask.png');
   for(const bitmap of Object.values(tracked))add(bitmap.file);
   add(this.layout.motionTracker?.blips?.bitmap?.file);add(this.layout.mapSpecificHud?.[mapHash]?.energyBorder?.file);
   for(const name of ['top_edge','top_middle','bottom_edge','bottom_middle','ballistic_meters','scoreboard_meter','posession','directional_arrow'])add('hud-'+name+'-native.png');
  }
  this.vehicleHudAssets=new Set();
  await Promise.all([...new Set(vehicleWidgets.map(w=>w.file))].map(async file=>{
   if(!/^vehicle-hud-[a-f0-9]{64}\.png$/.test(file))throw Error('Invalid vehicle HUD bitmap');
   const image=this.hudImage('assets/'+file);await imageLoaded(image);
   const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
   const x=c.getContext('2d');x.drawImage(image,0,0);const pixels=x.getImageData(0,0,c.width,c.height);
   for(let i=0;i<pixels.data.length;i+=4){const alpha=pixels.data[i];pixels.data[i]=155;pixels.data[i+1]=220;pixels.data[i+2]=255;pixels.data[i+3]=alpha;}
   x.putImageData(pixels,0,0);this.assets[file]=c;this.vehicleHudAssets.add(file);
  }));
  // Shield flash and recent-damage meter profiles arrive with the prepared scene (syncShieldSource).
  this.shieldFlashProfile=this.shieldRecentProfile=null;this.shieldSource=null;this.shieldGeneration=0;
  this.energyBorderProfile=this.layout.mapSpecificHud?.[mapHash]?.energyBorder??null;
  // Motion tracker bitmaps load below from their native images; only their
  // sprite rectangles come from layout.sprites.
  const trackerBitmaps=this.layout.motionTracker?.bitmaps??{};
  await Promise.all(Object.keys(this.layout.sprites).filter(name=>!(name in trackerBitmaps)).map(async name=>{
   const image=this.hudImage('assets/hud-'+name+'-mask.png');await imageLoaded(image);
   const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');x.drawImage(image,0,0);const pixels=x.getImageData(0,0,c.width,c.height);
   for(let i=0;i<pixels.data.length;i+=4){const a=pixels.data[i];pixels.data[i]=155;pixels.data[i+1]=220;pixels.data[i+2]=255;pixels.data[i+3]=a;}x.putImageData(pixels,0,0);this.assets[name]=c;
  }));
  // H3EK motion tracker bitmaps through their authored simple-shader colors, once per unit HUD
  // variant (spartan chdt + default skin, elite chdt + dervish skin) and for the ping widget's colours.
  const tracker=this.layout.motionTracker;
  await Promise.all(Object.entries(tracker.bitmaps).map(async([name,bitmap])=>{
   const image=this.hudImage('assets/'+bitmap.file);await imageLoaded(image);
   if(image.width!==bitmap.width||image.height!==bitmap.height)throw Error('Authored motion tracker bitmap dimensions changed');
   const tinted=(key,colors)=>{
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const context=canvas.getContext('2d');context.drawImage(image,0,0);
    const pixels=context.getImageData(0,0,image.width,image.height);
    pixels.data.set(chudSimplePixels(pixels.data,colors));
    context.putImageData(pixels,0,0);this.assets[key]=canvas;this.layout.sprites[key]??=this.layout.sprites[name];
   };
   tinted(name,tracker.shaderColors);
   for(const [variant,v] of Object.entries(tracker.variants??{})){
    if(variant==='provenance')continue;
    tinted(name+'@'+variant,v.shaderColors);
    if(name==='motion_tracker')tinted(name+'@'+variant+'-ping',v.pingShaderColors);
   }
  }));
  // chud_sensor (H3EK chud_sensor_hlsl): bitmap x vertex colour; the sprite rectangles are used raw
  // (DLL 0x1802F3326..3356 copies sprite 0 left/right/top/bottom as the quad UVs).
  {const blips=tracker.blips,image=this.hudImage('assets/'+blips.bitmap.file);await imageLoaded(image);
   if(image.width!==blips.bitmap.width||image.height!==blips.bitmap.height)throw Error('Authored sensor blip bitmap dimensions changed');
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
   const context=canvas.getContext('2d');context.drawImage(image,0,0);
   this.sensorBlipPixels=context.getImageData(0,0,image.width,image.height);this.sensorBlipSprites=new Map();this.motionSensor=new MotionSensor();this.sensorCadence=new SensorCadence();
   this.pingTimer=new ChudWidgetTimer();this.pingClock=null;this.pingDebt=0;}
  if(this.energyBorderProfile){
   const border=this.energyBorderProfile,image=this.hudImage('assets/'+border.file);await imageLoaded(image);
   if(image.width!==border.width||image.height!==border.height)throw Error('Authored energy border bitmap dimensions changed');
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
   const context=canvas.getContext('2d');context.drawImage(image,0,0);
   const pixels=context.getImageData(0,0,image.width,image.height);
   pixels.data.set(chudSimplePixels(pixels.data,border.shaderColors));
   context.putImageData(pixels,0,0);this.assets.energy_borders=canvas;
   this.layout.sprites.energy_borders=[];this.layout.sprites.energy_borders[border.sequence]=border.sprite;
  }
  await Promise.all(['top_edge','top_middle','bottom_edge','bottom_middle'].map(async name=>{
   const image=this.hudImage('assets/hud-'+name+'-native.png');await imageLoaded(image);
   const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');
   x.drawImage(image,0,0);x.globalCompositeOperation='source-in';x.fillStyle='#9bdcff';x.fillRect(0,0,c.width,c.height);
   this.assets[name]=c;
  }));
  const meterImage=this.hudImage('assets/hud-ballistic_meters-native.png');await imageLoaded(meterImage);
  const meterCanvas=document.createElement('canvas');meterCanvas.width=meterImage.width;meterCanvas.height=meterImage.height;
  const meterContext=meterCanvas.getContext('2d');meterContext.drawImage(meterImage,0,0);
  this.nativeMeter=meterContext.getImageData(0,0,meterImage.width,meterImage.height);this.meterCache=new Map();this.meterFlashCache=new Map();
  this.ammoFlashTimer=new ChudWidgetTimer();this.ammoFlashClock=null;
  const scoreImage=this.hudImage('assets/hud-scoreboard_meter-native.png');await imageLoaded(scoreImage);
  const scoreCanvas=document.createElement('canvas');scoreCanvas.width=scoreImage.width;scoreCanvas.height=scoreImage.height;
  const scoreContext=scoreCanvas.getContext('2d');scoreContext.drawImage(scoreImage,0,0);this.scorePixels=scoreContext.getImageData(0,0,scoreImage.width,scoreImage.height);this.scoreCache=new Map();
  const arrowImage=this.hudImage('assets/hud-posession-native.png');await imageLoaded(arrowImage);
  const arrow=this.scoreLayout.arrow;this.scoreArrow=document.createElement('canvas');this.scoreArrow.width=arrow.width;this.scoreArrow.height=arrow.height;
  const arrowContext=this.scoreArrow.getContext('2d');arrowContext.drawImage(arrowImage,arrow.x,arrow.y,arrow.width,arrow.height,0,0,arrow.width,arrow.height);
  arrowContext.globalCompositeOperation='source-in';arrowContext.fillStyle=this.scoreHighlight;arrowContext.fillRect(0,0,arrow.width,arrow.height);
  // ui\chud\bitmaps\posession (128x128, sprite spacing 4) sequence 4 = hill crown: left 0, right
  // 0.421875, top 0.375, bottom 0.75 -> the same padded-cell rule as scoreLayout.arrow (sequence 0).
  this.possessionImage=arrowImage;this.possessionSprites={4:{x:4,y:52,width:46,height:40}};this.possessionTints=new Map();
  this.armingAssets=await fetch('assets/assault-arming-meter.json').then(r=>r.ok?r.json():null).catch(()=>null);
  this.roundIntro=await fetch('assets/multiplayer-intro.json').then(r=>{if(!r.ok)throw Error('Multiplayer intro CHUD missing');return r.json();});
  this.roundIntroPixels={};this.roundIntroCache=new Map();
  await Promise.all(Object.entries(this.roundIntro.bitmaps).map(async([name,bitmap])=>{
   const image=this.hudImage('assets/'+bitmap.file);await imageLoaded(image);
   if(image.width!==bitmap.width||image.height!==bitmap.height)throw Error('Authored intro bitmap dimensions changed');
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
   const context=canvas.getContext('2d');context.drawImage(image,0,0);this.roundIntroPixels[name]=context.getImageData(0,0,image.width,image.height);
  }));
  // hud globals "damage arrow reference" through chud_simple with the arrow pass draw
  // state (9A4050 zeroed, 1409A9822 colour B = 1,0,0,1): primary, highlight and flash 0.
  const directionalArrow=this.hudImage('assets/hud-directional_arrow-native.png');await imageLoaded(directionalArrow);
  const arrowCanvas=document.createElement('canvas');arrowCanvas.width=directionalArrow.width;arrowCanvas.height=directionalArrow.height;
  const arrowPixels=(()=>{const x=arrowCanvas.getContext('2d');x.drawImage(directionalArrow,0,0);return x.getImageData(0,0,arrowCanvas.width,arrowCanvas.height);})();
  arrowPixels.data.set(chudSimplePixels(arrowPixels.data,{primary:[0,0,0],secondary:[255,0,0],highlight:[0,0,0]}));
  arrowCanvas.getContext('2d').putImageData(arrowPixels,0,0);this.directionalArrow=arrowCanvas;
  // Blob/apply passes are optional assets: without them the arrows still draw.
  this.directionalBlobs=null;this.directionalBlobsUnavailable=null;
  try{
   const blobTable=await fetch('assets/directional-damage-blob.json').then(r=>{if(!r.ok)throw Error('directional-damage-blob.json missing');return r.json();});
   if(blobTable.schema!=='halo3-directional-damage-blob/v1')throw Error('Unexpected directional damage blob schema');
   const renderer=new DirectionalDamageBlobRenderer(this.blobCanvas,window.HaloHudProjection.project);
   await Promise.all(Object.entries(blobTable.microtexture.bitmaps).map(async([tag,bitmap])=>{const image=this.hudImage('assets/'+bitmap.file);await imageLoaded(image);renderer.setMicrotexture(tag,image);}));
   this.directionalBlobs={table:blobTable,renderer};
  }catch(error){this.directionalBlobsUnavailable=String(error?.message||error);}
  this.equipmentHud=new EquipmentHud();await this.equipmentHud.load();
  this.scopeHud=new ScopeHud(this.stage,this.canvas);await this.scopeHud.load();
  const base=this.assets.hud_reticles,red=document.createElement('canvas');red.width=base.width;red.height=base.height;
  // ui\chud\globals skins[0] (default) "crosshair enemy)" = 0xF60606, shown through the CHUD sRGB
  // output like every other tag colour (chudDisplayColor).
  const rx=red.getContext('2d');rx.drawImage(base,0,0);rx.globalCompositeOperation='source-in';rx.fillStyle='rgb('+chudDisplayColor([0xF6,0x06,0x06]).join(',')+')';rx.fillRect(0,0,red.width,red.height);this.enemyReticles=red;
  // "crosshair friendly" = 0x00FF00 in the same skin.
  const green=document.createElement('canvas');green.width=base.width;green.height=base.height;
  const gx=green.getContext('2d');gx.drawImage(base,0,0);gx.globalCompositeOperation='source-in';gx.fillStyle='rgb('+chudDisplayColor([0x00,0xFF,0x00]).join(',')+')';gx.fillRect(0,0,green.width,green.height);this.friendlyReticles=green;
  // Per-species unit HUD (spartan chdt + "default" skin, elite chdt + "dervish" skin). Without it
  // every player keeps the Spartan HUD above. HaloPrototype.nativeUnitHud=false opts out.
  this.speciesHud=null;this.speciesHudUnavailable=null;
  if((window.HaloPrototype??(window.HaloHost||window.parent)?.HaloPrototype)?.nativeUnitHud===false)this.speciesHudUnavailable='HaloPrototype.nativeUnitHud=false';
  else try{this.speciesHud=await this.loadSpeciesHud();}catch(error){this.speciesHudUnavailable=String(error?.message||error);}
  this.warmImages=null;
 }
 // hud-species.json (build-hud-species.cjs): the visor and shield meter widgets through their chud
 // shaders with the species' chgd skin, and the crosshair colours of each skin.
 async loadSpeciesHud(){
  const table=await fetch('assets/hud-species.json').then(r=>{if(!r.ok)throw Error('hud-species.json missing');return r.json();});
  if(table.schema!=='halo3-hud-species/v1')throw Error('Unexpected HUD species schema');
  const skinColor={'primary background':'primaryBackground','secondary background':'secondaryBackground',highlight:'highlight',flash:'flash','crosshair normal':'crosshairNormal','crosshair enemy':'crosshairEnemy','crosshair friendly':'crosshairFriendly'};
  const color=(species,render,output)=>{
   const custom=/^custom color ([A-D])$/.exec(output),value=custom?render.customColors['ABCD'.indexOf(custom[1])]:table.skins[species]?.[skinColor[output]];
   if(!value)throw Error('Unresolved CHUD colour output '+output);return value;
  };
  const scalar=(render,output)=>{
   const custom=/^custom scalar ([A-D])$/.exec(output);if(!custom)throw Error('Unresolved CHUD scalar output '+output);
   return render.customScalars['ABCD'.indexOf(custom[1])];
  };
  // Channels intact: Elite bitmaps from the table, the Spartan visor/meter from their native PNGs.
  // shield_border has only its mask (coverage); its colour outputs are all "highlight".
  const pixels=new Map(),nativePixels=name=>{
   if(!pixels.has(name))pixels.set(name,(async()=>{
    const file=table.bitmaps[name]?.native??(['top_edge','top_middle','bottom_edge','bottom_middle','shield_meter'].includes(name)?'hud-'+name+'-native.png':null);
    if(!file){const mask=this.assets[name];if(!mask)throw Error('HUD bitmap missing: '+name);return {pixels:mask.getContext('2d').getImageData(0,0,mask.width,mask.height),coverageOnly:true};}
    const image=this.hudImage('assets/'+file);await imageLoaded(image);
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);
    return {pixels:context.getImageData(0,0,image.width,image.height),coverageOnly:false};
   })());
   return pixels.get(name);
  };
  const store=(key,suffix,source,data,widget)=>{
   const name='unit-hud:'+key+suffix,canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
   const context=canvas.getContext('2d'),image=context.createImageData(source.width,source.height);image.data.set(data);context.putImageData(image,0,0);
   const bitmap=widget.bitmap.split('\\').at(-1).split(',')[0];
   this.assets[name]=canvas;if(this.layout.sprites[bitmap])this.layout.sprites[name]=this.layout.sprites[bitmap];
   return {...widget,bitmap:'unit-hud\\'+name+',bitm'};
  };
  const widget=key=>{const entry=table.widgets[key],placed=key.startsWith('spartan/')?this.layout.widgets[key]:entry;if(!entry?.render||!placed)throw Error('Unit HUD widget missing: '+key);return {entry,placed};};
  const hud={skins:table.skins,widgets:table.widgets,visor:{},shield:{},reticles:{}};
  for(const key of ['spartan/in_helmet_top/corners_720','spartan/in_helmet_top/center_720','spartan/in_helmet_bottom/corners_720','spartan/in_helmet_bottom/middle_bar_720','elite/in_helmet/upper_corners_720','elite/in_helmet/lower_corners_720','elite/in_helmet/center_720']){
   const {entry,placed}=widget(key),r=entry.render,species=key.split('/')[0];
   if(r.shader!=='simple'&&r.shader!=='really simple')throw Error('Unexpected visor shader '+r.shader);
   const {pixels:source,coverageOnly}=await nativePixels(placed.bitmap.split('\\').at(-1).split(',')[0]);if(coverageOnly)throw Error('Visor bitmap without channels: '+key);
   // chud_simple: A*g + B*(1-g) + C*b; scalar A (flash) is input "zero".
   hud.visor[key]=store(key,'',source,chudSimplePixels(source.data,{primary:color(species,r,r.colorOutputs[0]),secondary:color(species,r,r.colorOutputs[1]),highlight:color(species,r,r.colorOutputs[2])}),placed);
  }
  for(const species of ['spartan','elite'])for(const part of ['border','meter','meter_sup2','meter_sup3','meter_sup4']){
   const key=species+'/shield_meter/'+part,{entry,placed}=widget(key),r=entry.render;
   if(r.shader!=='meter shield')throw Error('Unexpected shield meter shader '+r.shader);
   const [primary,secondary,,empty]=r.colorOutputs.slice(0,4).map(output=>color(species,r,output)),emptyAlphaScale=scalar(r,r.scalarOutputs[3]);
   const {pixels:source,coverageOnly}=await nativePixels(placed.bitmap.split('\\').at(-1).split(',')[0]);
   if(coverageOnly&&primary.some((c,i)=>c!==secondary[i]))throw Error('Shield meter needs bitmap channels: '+key);
   const parts=chudMeterShieldPixels(source.data,{primary,secondary,empty,emptyAlphaScale});
   hud.shield[key]={filled:store(key,':filled',source,parts.filled,placed),empty:emptyAlphaScale>0?store(key,':empty',source,parts.empty,placed):null,anchor:entry.anchorPoint??[640,0],input:r.externalInputs[0],
    // Flash term of the empty region (chud-simple.mjs chudMeterShieldFlashPixels): colour output E at scalar output E.
    flash:emptyAlphaScale>0&&r.scalarOutputs[4]==='flash animation'?{source,empty,color:color(species,r,r.colorOutputs[4]),emptyAlphaScale}:null};
  }
  // Shield flash bleed ("flahsy", chud_meter): the Elite's bitmap is in the table; the Spartan's arrives with the map's
  // prepared scene (syncShieldSource). mirror horizontal: spartan.chud_definition flahsy bitmap flags = 1.
  hud.shieldBleed={};hud.bleedTint=(species,source)=>{
   const key=species+'/shield_meter/flahsy',entry=table.widgets[key],placed=species==='spartan'?this.layout.widgets[key]:entry,r=entry?.render;
   if(!r||!placed||r.shader!=='meter'||r.scalarOutputs[1]!=='flash animation')return null;
   const data=chudMeterEmptyTint(source.data,color(species,r,r.colorOutputs[2]),color(species,r,r.colorOutputs[3]));if(!data)return null;
   return hud.shieldBleed[species]={widget:store(key,'',source,data,placed),anchor:entry.anchorPoint??[640,0],mirrorX:species==='spartan'||entry.mirrorHorizontal===true,
    emptyAlphaScale:scalar(r,r.scalarOutputs[3]),filledAlphaScale:scalar(r,r.scalarOutputs[2])};
  };
  try{const {pixels:source,coverageOnly}=await nativePixels('elite_shield_flash_bleed');if(!coverageOnly)hud.bleedTint('elite',source);}catch{}
  // chud_crosshair colour outputs A/B/C = crosshair normal/enemy/friendly of the skin.
  const base=this.assets.hud_reticles,flat=rgb=>{
   const canvas=document.createElement('canvas');canvas.width=base.width;canvas.height=base.height;const context=canvas.getContext('2d');
   context.drawImage(base,0,0);context.globalCompositeOperation='source-in';context.fillStyle='rgb('+chudDisplayColor(rgb).join(',')+')';context.fillRect(0,0,canvas.width,canvas.height);return canvas;
  };
  for(const [species,skin] of Object.entries(table.skins))hud.reticles[species]={normal:flat(skin.crosshairNormal),enemy:flat(skin.crosshairEnemy),friendly:flat(skin.crosshairFriendly)};
  return hud;
 }
  sprite(name,sequence,cx,cy,scale=1,opacity=1,fill=1,fillFrom=0){
  const source=this.assets[name],raw=this.layout.sprites[name]?.[sequence];if(!source)return;
  // Non-atlased meter bitmaps have no sprite block: use the full bitmap.
  const s=raw?.left!==undefined?raw:{left:0,top:0,right:1,bottom:1};
  const l=+s.left*source.width,t=+s.top*source.height,w=(+s.right-+s.left)*source.width,h=(+s.bottom-+s.top)*source.height;
   const [sx,sy]=Array.isArray(scale)?scale:[scale,scale],width=w*Math.abs(sx),height=h*Math.abs(sy);
   // Clip only along the fill edges, so the CHUD pass keeps the widget's 2-texel border elsewhere.
   const x=this.ctx,x0=fillFrom>0?-width/2+width*fillFrom:-width,x1=fill<1?-width/2+width*fill:width;
   x.save();x.globalAlpha=opacity;x.translate(cx,cy);x.scale(Math.sign(sx)||1,Math.sign(sy)||1);x.beginPath();x.rect(x0,-height,x1-x0,2*height);x.clip();x.drawImage(source,l,t,w,h,-width/2,-height/2,width,height);x.restore();return {width,height,x:cx-width/2,y:cy-height/2,flipX:sx<0,flipY:sy<0};
 }
 widget(key,cx,cy,opacity=1,fill=1){const w=this.layout.widgets[key],name=w.bitmap.split('\\').at(-1).split(',')[0],scale=Number(w['widget scale'].split(',')[0])||1;return this.sprite(name,+w['sequence index'],cx,cy,scale,opacity,fill);}
  unavailableWidget(key,reason){
   (this.resourceDiagnostics??=new Map()).set(key,reason);
   if(globalThis.window?.slicePreview)window.slicePreview.hudResourceDiagnostics=Object.fromEntries(this.resourceDiagnostics);
   return null;
  }
  placedWidget(key,ax,ay,opacity=1,fill=1,definition=null,fillFrom=0){
   const definitionWidget=definition||this.layout.widgets[key];
   if(!definitionWidget?.bitmap)return this.unavailableWidget(key,'widget definition unavailable');
   const w=definition||this.layout.widgets[key],name=w.bitmap.split('\\').at(-1).split(',')[0],source=this.assets[name],raw=this.layout.sprites[name]?.[+w['sequence index']],s=raw?.left!==undefined?raw:{left:0,right:1,top:0,bottom:1};
   if(!source)return this.unavailableWidget(key,'bitmap unavailable: '+name);
   const [xs,ys]=w['widget scale'].split(',').map(Number),scale=[xs||1,ys||1],[ox,oy]=w['widget origin'].split(',').map(Number),[dx,dy]=w['origin offset'].split(',').map(Number);
   return this.sprite(name,+w['sequence index'],ax+dx-ox*(s.right-s.left)*source.width*scale[0]/2,ay+dy-oy*(s.bottom-s.top)*source.height*scale[1]/2,scale,opacity,fill,fillFrom);
 }
  // ammo_area "divider" (ui\chud\bitmaps\divider: 2x24, every texel g = b = 1 at alpha .5) through chud_simple
  // with colour outputs A highlight, B and C custom color A (0): the skin highlight at half coverage.
  dividerWidget(widget,skin){
   const source=this.roundIntroPixels?.divider;if(!source||!skin||!widget)return null;
   const name='divider@'+skin.name;
   if(!this.assets[name]){
    const c=document.createElement('canvas');c.width=source.width;c.height=source.height;const x=c.getContext('2d'),image=x.createImageData(source.width,source.height);
    image.data.set(chudSimplePixels(source.data,{primary:skin.highlight,secondary:[0,0,0],highlight:[0,0,0]}));x.putImageData(image,0,0);this.assets[name]=c;
   }
   return {...widget,bitmap:'ui\\chud\\bitmaps\\'+name+',bitm'};
  }
  // CHUD skin colours (hud-species.json; else the chud globals default skin of multiplayer-intro.json).
  chudSkin(unit){
   const s=this.speciesHud?.skins?.[unit];if(s)return {name:unit,highlight:s.highlight,primaryBackground:s.primaryBackground,flash:s.flash};
   const c=this.roundIntro?.colors;return c?{name:'default',highlight:c.highlight,primaryBackground:c['primary background'],flash:c.flash}:null;
  }
  ammoMeter(key,ax,ay,loaded,definition=null,flash=0,skin=null){
   const bounds=this.placedWidget(key,ax,ay,0,1,definition),widget=definition||this.layout.widgets[key];
   if(!bounds)return null;
   const sequence=+widget['sequence index'];
   if(widget.bitmap.split('\\').at(-1).split(',')[0]!=='ballistic_meters'||!this.layout.sprites.ballistic_meters?.[sequence]||!this.nativeMeter)return this.unavailableWidget(key,'ballistic meter source unavailable');
   if(!skin)return this.unavailableWidget(key,'CHUD skin colours unavailable');
  // Keyed by rounds and skin too: dual wielding draws two meters of the same sequence each frame. A
  // flashing meter redraws one canvas per key each frame (chudVersion tells the CHUD pass).
  const cacheKey=sequence+':'+loaded+':'+skin.name,flashing=flash>0;let cached=(flashing?this.meterFlashCache:this.meterCache).get(cacheKey);
  if(!cached||flashing&&cached.flash!==flash){
   const s=this.layout.sprites.ballistic_meters[sequence],native=this.nativeMeter;
   const left=Math.round(s.left*native.width),top=Math.round(s.top*native.height),width=Math.round((s.right-s.left)*native.width),height=Math.round((s.bottom-s.top)*native.height);
   const canvas=cached?.canvas||document.createElement('canvas');canvas.width=width;canvas.height=height;
   const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(width,height);
   // Native chud_meter: 255 * bitmap.b - rounds < .5. The atlas encodes
   // each round, including row order and padding; never divide into a grid.
   pixels.data.set(ballisticMeterPixels(native,{left,top,width,height},loaded,flash,skin));
   ctx.putImageData(pixels,0,0);canvas.chudVersion=(canvas.chudVersion|0)+1;cached={loaded,flash,canvas};(flashing?this.meterFlashCache:this.meterCache).set(cacheKey,cached);
  }
   this.ctx.save();this.ctx.translate(bounds.x+bounds.width/2,bounds.y+bounds.height/2);this.ctx.scale(bounds.flipX?-1:1,bounds.flipY?-1:1);this.ctx.drawImage(cached.canvas,-bounds.width/2,-bounds.height/2,bounds.width,bounds.height);this.ctx.restore();return bounds;
 }
 // CHUD inputs read from the loaded map's prepared scene.
 syncMapSources(local){this.syncShieldSource(local);this.equipmentHud?.syncSource(local);}
 // Spartan shield flash/recent-damage inputs from the loaded map's prepared scene
 // (hud-shield.json and its bitmaps, verified by SHA-256). Until they load, or when a
 // map does not author them, both effects stay inactive with an explicit reason.
 syncShieldSource(local){
  if(!this.layout||this.shieldSource===local)return;
  this.shieldSource=local;this.shieldFlashProfile=this.shieldRecentProfile=null;this.nativeShieldMeter=null;this.recentShieldCanvas=null;
  delete this.assets.shield_flash_bleed;delete this.assets.shield_recent_damage;
  for(const key of this.recentShieldCanvases?.keys()??[])delete this.assets['shield_recent_damage@'+key];this.recentShieldCanvases=new Map();
  const entry=local?.scene?.hudShield,generation=++this.shieldGeneration;
  this.shieldSourceStatus=entry?{state:'loading'}:{state:'unavailable',reason:local?'scene-has-no-hud-shield':'scene-unavailable'};
  if(!entry)return;
  (async()=>{
   if(entry.schema!=='halo3-chud-shield/v2'||entry.url!=='hud-shield.json')throw Error('HUD shield manifest invalid');
   const read=async file=>{const response=await fetch(new URL(file,local.sourceUrl));if(!response.ok)throw Error('HUD shield source '+file+' unavailable');return response;};
   const chud=await(await read(entry.url)).json();
   const {flash,recent}=shieldProfilesFromChud(chud,local.scene.sourceMapHash,this.layout.widgets);
   const image=async bitmap=>{
    if(!/^hud-bitmap-\d+\.png$/.test(bitmap.file))throw Error('Invalid HUD shield bitmap');
    const bytes=await(await read(bitmap.file)).arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(digest!==bitmap.sha256)throw Error('HUD shield bitmap identity mismatch: '+bitmap.file);
    const decoded=await createImageBitmap(new Blob([bytes],{type:'image/png'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'});
    if(decoded.width!==bitmap.width||decoded.height!==bitmap.height)throw Error('HUD shield bitmap dimensions changed: '+bitmap.file);
    return decoded;
   };
   const [flashImage,meterImage]=await Promise.all([flash?image(flash.bitmap):null,recent?image(recent.bitmap):null]);
   if(generation!==this.shieldGeneration)return;
   if(flash){this.assets.shield_flash_bleed=flashImage;this.shieldFlashProfile=flash;
    const canvas=document.createElement('canvas');canvas.width=flashImage.width;canvas.height=flashImage.height;const context=canvas.getContext('2d');context.drawImage(flashImage,0,0);
    this.spartanBleedPixels=context.getImageData(0,0,flashImage.width,flashImage.height);if(this.speciesHud)this.speciesHud.shieldBleed.spartan=null;}
   if(recent){
    const canvas=document.createElement('canvas');canvas.width=meterImage.width;canvas.height=meterImage.height;
    const context=canvas.getContext('2d');context.drawImage(meterImage,0,0);
    this.nativeShieldMeter=context.getImageData(0,0,meterImage.width,meterImage.height);
    this.recentShieldCanvas=document.createElement('canvas');this.recentShieldCanvas.width=meterImage.width;this.recentShieldCanvas.height=meterImage.height;
    this.assets.shield_recent_damage=this.recentShieldCanvas;this.shieldRecentProfile=recent;
   }
   this.shieldSourceStatus={state:'ready',mapSha256:chud.sourceMapHash,flash:!!flash,recentDamage:!!recent};
  })().catch(error=>{if(generation===this.shieldGeneration)this.shieldSourceStatus={state:'error',reason:error.message};});
 }
 drawShieldRecentDamage(cue){
  if(!cue.active||!this.nativeShieldMeter||!this.recentShieldCanvas)return;
  // A tile player's band (drawTileShield) has a canvas of its own: the main view's and every tile's go to the host in one presentation.
  const key=this.recentCanvasKey,name=key==null?'shield_recent_damage':'shield_recent_damage@'+key;let canvas=this.recentShieldCanvas;
  if(key!=null){canvas=(this.recentShieldCanvases??=new Map()).get(key);if(!canvas){canvas=document.createElement('canvas');canvas.width=this.recentShieldCanvas.width;canvas.height=this.recentShieldCanvas.height;this.recentShieldCanvases.set(key,canvas);this.assets[name]=canvas;if(this.layout.sprites.shield_recent_damage)this.layout.sprites[name]=this.layout.sprites.shield_recent_damage;}}
  const source=this.nativeShieldMeter,{width,height}=source,context=canvas.getContext('2d'),out=context.createImageData(width,height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const fraction=(x+.5)/width,i=(y*width+x)*4;
   // The meter's ColorC is authored white (Icebox); output scalar C (the map's
   // LocalC, .7 on Icebox) scales its alpha. The native bitmap supplies pixel alpha.
   // The range is CHUD input 7 (shieldRecentHoldAt); this band composite stays a CPU port.
   out.data[i]=255;out.data[i+1]=255;out.data[i+2]=255;
   out.data[i+3]=shieldRecentMeterAlpha(source.data[i+3],fraction,cue.current,cue.previous,this.shieldRecentProfile.alphaScale);
  }
  context.putImageData(out,0,0);canvas.chudVersion=(canvas.chudVersion|0)+1;
  const widget=this.layout.widgets[this.shieldRecentProfile.widget];
  this.placedWidget(this.shieldRecentProfile.widget,640,0,1,1,{...widget,bitmap:'ui\\chud\\bitmaps\\'+name+',bitm'});
 }
 // 1409A93E0 arrow loop: per live slot, the arrow quad rotated by the slot angle about a
 // pivot 160 units out, anchored on the CHUD crosshair point (halo3.dll 1802EE234 case 16),
 // alpha = HUD alpha x slot intensity (scalar EF.w). This pass runs in
 // chud_draw_screen_LDR, before the main CHUD, so it is drawn under every widget.
 drawDirectionalArrows(arrows){
  if(!arrows?.length||!this.directionalArrow)return;
  const x=this.ctx,q=DIRECTIONAL_DAMAGE.quad;
  for(const arrow of arrows){
   x.save();x.globalAlpha=Math.min(1,arrow.intensity);x.translate(640,360);x.rotate(arrow.angle);
   x.drawImage(this.directionalArrow,q.x0-q.pivotX,q.y0-q.pivotY,q.x1-q.x0,q.y1-q.y0);x.restore();
  }
 }
 // Blob pass 1409ABCA0 + apply quad (end of 1409A93E0). The skin element supplies the
 // microtexture (+0xE8), else chud globals +0x78. Skin choice (tag_test 94F820, halo3.dll
 // 1802D2D2C): the first chgd skin whose type is the player's species (1800E5ECC: MP player
 // +0x1D7, 0 -> skin 0 "default", 1 -> type-1 skin "dervish"); the species is read from the
 // recorded biped model (Elite model = species 1), not from player +0x1D7. LDR alpha
 // (g_exposure.w) is 1: 1408A3DA0 is called with 1.0 between the two passes (1408DB163).
 drawDirectionalBlobs(sample,skinIndex,rect,dpr){
  const blobs=this.directionalBlobs;
  if(!blobs){this.blobCanvas.hidden=true;return {drawn:false,reason:this.directionalBlobsUnavailable||'blob-assets-unavailable'};}
  const micro=blobs.table.microtexture,skin=micro.skins.find(s=>s.index===skinIndex),microtexture=skin?.microtexture||micro.root;
  const drawn=blobs.renderer.draw(sample,{width:rect.width,height:rect.height,dpr,microtexture,microScale:micro.scale,ldrAlpha:1});
  return {drawn,reason:drawn?null:sample?.live?'microtexture-unavailable':'no-live-slot',microtexture,skinIndex,skinFromRecordedModel:true};
 }
 // CHUD widget animations of the in-helmet visor (H3EK ui\chud\spartan / elite .chud_definition,
 // bitmap widget animation data; ui\chud\animations\*.chud_animation_definition alpha tracks):
 //  corners / middle bar / elite pieces: initializing 'dimming' 1 -> 0.25 over 1500 ms, active
 //   'dim_lines' holds 0.25;
 //  spartan top centre: initializing 'center_dimming' 1 -> 0.4 over 1500 ms, active 'center_hack'
 //   holds 0.25 (its texture window, scale 0.5,1 offset 0.25,0, is not applied here).
 // Both initializing tracks share one transition function. The widget starts initializing when its
 // collection state (unzoomed AND first person) turns true; after a seek that moment is unknown
 // and the active value is used.
 visorOpacity(visible,clock){
  const previous=this.visorTiming,continuous=previous&&Number.isFinite(clock)&&clock>=previous.clock&&clock-previous.clock<=30;
  let since=null;if(visible&&continuous)since=previous.visible?previous.since:clock;
  this.visorTiming={visible,clock,since};
  const steady={lines:.25,center:.25};if(!visible||since===null)return steady;
  const ms=(clock-since)*1000/60;if(ms>=1500)return steady;
  try{
   const blend=globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:VISOR_DIMMING_FUNCTION},__enums:{InputVariable:0,RangeVariable:1}},[ms/1500,0]);
   if(!Number.isFinite(blend))throw Error('nonfinite');
   return {lines:1+(.25-1)*blend,center:1+(.4-1)*blend};
  }catch(error){this.visorFadeUnavailable=error.message;return steady;}
 }
 drawHelmetVisor(unit='spartan',opacity={lines:.25,center:.25}){
  const x=this.ctx,visor=this.speciesHud?.visor;
  // Bitmap widget flags "mirror horizontal"/"mirror vertical" add copies reflected about the
  // widget's anchor point (both flags: the doubly reflected copy too).
  const draw=(key,ax,ay,mirrorX,mirrorY)=>{
   const definition=visor?.[key]??null,copies=[[0,0]];
   if(mirrorX)copies.push([1,0]);if(mirrorY)copies.push([0,1]);if(mirrorX&&mirrorY)copies.push([1,1]);
   for(const [mx,my] of copies){
    x.save();x.translate(mx?2*ax:0,my?2*ay:0);x.scale(mx?-1:1,my?-1:1);this.placedWidget(key,ax,ay,key==='spartan/in_helmet_top/center_720'?opacity.center:opacity.lines,1,definition);x.restore();
   }
  };
  if(unit==='elite'&&visor){
   for(const key of ['elite/in_helmet/upper_corners_720','elite/in_helmet/lower_corners_720','elite/in_helmet/center_720']){
    const w=this.speciesHud.widgets[key];draw(key,w.anchorPoint[0],w.anchorPoint[1],w.mirrorHorizontal?1:0,w.mirrorVertical?1:0);
   }
   return;
  }
  // The native 720p collections are centered at (640, 360-86) and (640, 360).
  draw('spartan/in_helmet_top/corners_720',640,274,1,0);
  draw('spartan/in_helmet_top/center_720',640,274,0,0);
  draw('spartan/in_helmet_bottom/corners_720',640,360,1,0);
  draw('spartan/in_helmet_bottom/middle_bar_720',640,360,1,0);
 }
 // The shield meter's widgets in tag order (draw() and the multi-view tile shield layer); record=false only computes the states.
 drawShieldWidgets(data,track,clock,inspection,zoomed,spartan,unit,record=true){
  const shield=inspection?null:shieldAt(track,clock,data.order??Infinity),fill=shield?Math.max(0,Math.min(1,shield.value)):0;
  const flashProfile=this.shieldFlashProfile;
  // Elites share the Spartan widget's flash animation (both chdts name ui\chud\animations\shields_out).
  const shieldFlash=!inspection&&(spartan||!!this.speciesHud?.shieldBleed?.[unit])?shieldFlashAt(data.shieldInputs?.[track.id],track,clock,data.order??Infinity,data.rate?.value,flashProfile):{active:false,reason:inspection?'inspection':'non-spartan-model',ageMs:null};
  let bleedDrawn=false;const flashing=shieldFlash.active?shieldFlash.flashAmount:null;
  if(record&&!zoomed){if(this.speciesHud){
   // Tag order: flahsy (the bleed) first, then border and meter. While the shield is empty all three are in their
   // flashing state with the same looped Flash amount.
   if(flashing!==null){
    let bleed=this.speciesHud.shieldBleed[unit];
    if(bleed==null&&unit==='spartan'&&this.spartanBleedPixels)bleed=this.speciesHud.bleedTint('spartan',this.spartanBleedPixels)??(this.speciesHud.shieldBleed.spartan=false);
    if(bleed){const x=this.ctx,[ax,ay]=bleed.anchor,opacity=bleed.emptyAlphaScale+(bleed.filledAlphaScale-bleed.emptyAlphaScale)*flashing;
     for(const mirrored of bleed.mirrorX?[0,1]:[0]){x.save();x.translate(mirrored?2*ax:0,0);x.scale(mirrored?-1:1,1);this.placedWidget(null,ax,ay,opacity,1,bleed.widget);x.restore();}bleedDrawn=true;}
   }
   const flashEmpty=(part,m)=>{
    const f=m.flash,key=this.recentCanvasKey,name='unit-hud:'+unit+'/shield_meter/'+part+':flash'+(key==null?'':'@'+key);let canvas=this.assets[name];
    if(!canvas){canvas=document.createElement('canvas');canvas.width=f.source.width;canvas.height=f.source.height;this.assets[name]=canvas;const base=m.empty.bitmap.split('\\').at(-1).split(',')[0];if(this.layout.sprites[base])this.layout.sprites[name]=this.layout.sprites[base];}
    const context=canvas.getContext('2d'),image=context.createImageData(canvas.width,canvas.height);
    chudMeterShieldFlashPixels(f.source.data,{empty:f.empty,flash:f.color,emptyAlphaScale:f.emptyAlphaScale},flashing,image.data);
    context.putImageData(image,0,0);canvas.chudVersion=(canvas.chudVersion|0)+1;
    return {...m.empty,bitmap:'unit-hud\\'+name+',bitm'};
   };
   // chud_meter_shield with scalar A = clamp(input,0,1)*255 (halo3.dll 1802CEDB3..CEDC3, 255.0 at
   // 180847428): texels at u <= value are filled, the rest take the empty colour. border's input A
   // is "zero"; meter_sup2/3/4 draw while their overshield state bit is set (shield > 1/2/3).
   const meter=(part,value)=>{
    const m=this.speciesHud.shield[unit+'/shield_meter/'+part],[ax,ay]=m.anchor;
    if(value>0)this.placedWidget(null,ax,ay,1,value,m.filled);
    if(value<1&&m.empty)this.placedWidget(null,ax,ay,1,1,flashing!==null&&m.flash?flashEmpty(part,m):m.empty,value);
   };
   meter('border',0);meter('meter',fill);
   if(shield)for(const n of [2,3,4])if(shield.value>n-1)meter('meter_sup'+n,Math.max(0,Math.min(1,shield.value-(n-1))));
  }else{
  this.placedWidget('spartan/shield_meter/border',640,0,.9);this.placedWidget('spartan/shield_meter/meter',640,0,.75,fill);
  // Overshield layers meter_sup2/3/4 (spartan.chud_definition, drawn after "meter" in tag order).
  // halo3.dll chud external-input switch 1802CED1F: "shield amount" (6) = clamp(shield,0,1)
  // (1802CEE4D -> CEDB3); "shield amount 2/3/4" (22/24/26) = clamp(shield - 1/2/3, 0, 1)
  // (1802CF092 / CF04B / CF0B6 -> CEDB3). shield = unit +0xF8 copied to user +0x438 (1802CC691);
  // the film's shield vitality decodes over 0..4. Widget state: unit misc "overshield 2/3/4"
  // (4096/8192/16384) set at 1802CD6A7 / CD696 / CD67E when shield > 1 / 2 / 3.
  // Tint: colour outputs A/B = custom color C (0x00FF00, 0xFFAF00, 0xE3FFFF) through the sRGB
  // display encode; the "meter shield" shader combination stays untraced, as for the base meter.
  if(shield)for(const [n,threshold,rgb] of [[2,1,[0,255,0]],[3,2,[255,175,0]],[4,3,[227,255,255]]]){
   if(!(shield.value>threshold))continue;
   const name='shield_meter_sup'+n,widget=this.layout.widgets['spartan/shield_meter/meter_sup'+n],base=this.assets.shield_meter;
   if(!this.assets[name]&&base){const c=document.createElement('canvas');c.width=base.width;c.height=base.height;const t=c.getContext('2d');t.drawImage(base,0,0);t.globalCompositeOperation='source-in';t.fillStyle='rgb('+chudDisplayColor(rgb).join(',')+')';t.fillRect(0,0,c.width,c.height);this.assets[name]=c;this.layout.sprites[name]=this.layout.sprites.shield_meter;}
   if(widget&&this.assets[name])this.placedWidget(null,640,0,.75,Math.max(0,Math.min(1,shield.value-threshold)),{...widget,bitmap:'ui\\chud\\bitmaps\\'+name+',bitm'});
  }
  }}
  const shieldRecentDamage=!inspection&&spartan?shieldRecentDamageAt(track,clock,data.order??Infinity,data.rate?.value??60,this.shieldRecentProfile):{active:false,reason:inspection?'inspection':'non-spartan-model',exactParity:false};
  if(record&&shieldRecentDamage.active&&!zoomed)this.drawShieldRecentDamage(shieldRecentDamage);
  // H3EK's non-weapon Flash bit 0x0002 means "shield empty" for this widget;
  // TagTool labels the same H3 bit ShieldsHeavyDamage. Recorded vitality
  // supplies the empty transition; the pulse is the looped Flash channel (shieldFlashAt).
  // Opacity follows the authored Flash channel and Meter scalar-B alpha blend.
  if(record&&shieldFlash.active&&!zoomed&&!bleedDrawn&&!this.speciesHud)this.placedWidget(flashProfile.widget,640,0,shieldFlash.opacityScale);
  return {shield,shieldRecentDamage,shieldFlash,flashProfile};
 }
 // One multi-view tile player's shield widgets into `recorder` (preview.js drawTileShield): the CHUD rules of draw() for that player
 // (species, zoom hides the meter, recorded vitality / shield inputs), with a recent-damage band canvas of the player's own (`key`),
 // since the tile layers of one presentation go to the host together.
 drawTileShield(recorder,data,track,clock,zoomed,key){
  if(!this.layout||!recorder)return null;const saved=this.ctx,savedKey=this.recentCanvasKey;this.ctx=recorder;this.recentCanvasKey=key;
  try{const spartan=recordedAppearance(track,clock,data.order??Infinity)?.model!==1,unit=this.speciesHud&&!spartan?'elite':'spartan';
   const r=this.drawShieldWidgets(data,track,clock,false,zoomed,spartan,unit,true);return {shield:r.shield?.value??null,recent:r.shieldRecentDamage.active===true,flash:r.shieldFlash.active===true};}
  finally{this.ctx=saved;this.recentCanvasKey=savedKey;}
 }
 // Widget timers and the motion sensor belong to one player's CHUD (the engine keeps them in the per-user CHUD state). This one
 // instance also draws every multi-view tile HUD, so each player gets its own set (12-08): shared, each tile draw restarted the
 // main view's low-ammo flash and ping sweep and cleared the sensor's tracked objects and blip trails, and the reverse.
 useViewState(track){
  const id=track?.playerId??track?.slot??track?.id??null;if(id===this.viewStateId)return;
  const fields=['ammoFlashTimer','ammoFlashClock','pingTimer','pingClock','pingDebt','motionSensor','sensorCadence'],sets=this.viewStates??=new Map();
  if(this.viewStateId!==undefined){const own={};for(const f of fields)own[f]=this[f];sets.set(this.viewStateId,own);}
  const next=sets.get(id);
  if(next)for(const f of fields)this[f]=next[f];
  else if(this.viewStateId!==undefined){this.ammoFlashTimer=new ChudWidgetTimer();this.ammoFlashClock=null;if(this.pingTimer){this.pingTimer=new ChudWidgetTimer();this.pingClock=null;this.pingDebt=0;}if(this.motionSensor){this.motionSensor=new MotionSensor();this.sensorCadence=new SensorCadence();}}
  if(sets.size>32)sets.clear();
  this.viewStateId=id;
 }
 draw(data,track,clock,ammo,visible,inspection,target=null,interactionVisible=()=>true){
  this.useViewState(track);
  // Diagnostic (HaloPrototype.drawPhaseTimings): draw sub-parts into globalThis.__h3HudParts ('hd:<part>').
  const hdt=globalThis.window?.HaloPrototype?.drawPhaseTimings===true;let hdT=hdt?performance.now():0;const HL=k=>{if(!hdt)return;const now=performance.now(),p=globalThis.__h3HudParts??(globalThis.__h3HudParts={}),e=p['hd:'+k]??(p['hd:'+k]=[0,0,0]);e[0]++;e[1]+=now-hdT;hdT=now;};
  // The pass records into this.recorder; otherwise widgets draw into the projected canvas.
  const pass=chudCompositor().active();this.ctx=pass?this.recorder:this.projection.ctx;this.chudLayer.visible=false;if(this.sideLayers!==false)this.arrowLayer.visible=false;
  // visible==='dead': the viewed player's death camera. The unit HUD is gone, but uichudscoreboard.chud_definition
  // (variant_name, friendly/enemy_area, time_remaining; state data = skin + game engine state, no unit condition) keeps
  // drawing until the scoreboard screen opens (engine recording, Assembly asq_descent 1946-2115 shown, 2130-2215 not).
  // The block fades out against the board's fade-in (ui fade_in_250: alpha 0 until 125 ms, 1 at 250 ms).
  const deadOnly=visible==='dead',boardMs=data.nativeScoreboard?.visible===true?data.nativeScoreboard.elapsedMs??Infinity:-1,boardAlpha=boardMs>=250?1:boardMs>125?(boardMs-125)/125:0;
  if(deadOnly&&(inspection||boardAlpha>=1))visible=false;
  this.canvas.hidden=pass||!visible;if(this.sideLayers!==false)this.blobCanvas.hidden=!visible||deadOnly;if(!visible||!this.layout){this.scopeHud?.hide();
   // A hidden HUD (the viewed player is dead) has no damage glow: drop the layer the host keeps drawing in the native view.
   if(this.sideLayers!==false)chudCompositor().setLayer('damage-blobs',null);
   this.directionalBlobState={drawn:false,reason:'hud-hidden'};return null;}
  if(deadOnly){
   const rect=this.stage.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
   this.scopeHud?.hide();if(this.sideLayers!==false)chudCompositor().setLayer('damage-blobs',null);this.directionalBlobState={drawn:false,reason:'hud-hidden'};
   if(pass)this.recorder.reset();else this.projection.begin(rect.width,rect.height,dpr,false);
   const x=this.ctx,alpha=x.globalAlpha;x.globalAlpha=1-boardAlpha;const scores=this.drawScores(data.scoreboard,track);x.globalAlpha=alpha;
   if(pass)this.chudLayer.visible=true;else this.projection.end();
   return {deadOnly:true,scores,chudPass:{active:pass,commands:pass?this.recorder.commands.length:null}};
  }
  HL('entry');const c=this.canvas,x=this.ctx,rect=this.stage.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);HL('rect');
  // Camera and CHUD use the same source precedence and activation age:
  // native acceptance, recorded playback reconstruction, then inspection.
  const scopeZoom=scopeZoomFromNativeState(data.nativeZoom)??playbackScopeZoom(data.playbackZoom)??data.zoom;
  // CHUD state data hides these while the unit is zoomed: H3EK ui\chud\spartan.chud_definition
  // in_helmet_top/bottom ("unzoomed AND first person"), shield_meter and motion_tracker (hidden state
  // "zoomed"), and ui\chud\scoreboard.chud_definition variant_name, friendly/enemy_area,
  // time_remaining and posession_markers (hidden state "zoomed").
  const zoomed=scopeZoom?.active===true;
  const scopeWeaponId=data.vehicleHud?null:data.weaponProfile?.nativeMetadataId||data.weaponProfile?.id;
  if(pass)this.recorder.reset();else this.projection.begin(rect.width,rect.height,dpr,this.scopeHud?.active(scopeWeaponId,scopeZoom));
  // The presented view's arrows go to the ldr layer (a multi-view tile draw keeps them in its own picture, as it does the blobs).
  if(pass&&this.sideLayers!==false){const saved=this.ctx;this.arrowRecorder.reset();this.ctx=this.arrowRecorder;try{this.drawDirectionalArrows(this.directionalDamage);}finally{this.ctx=saved;}this.arrowLayer.visible=this.arrowRecorder.commands.length>0;}
  else this.drawDirectionalArrows(this.directionalDamage);
  const helmetVisor=!zoomed&&!data.vehicleHudThirdPerson&&!data.followCamera&&!data.orbitCamera&&data.mode!=='death';
  // The unit HUD follows the recorded biped: Elite players get the elite chdt and dervish skin.
  const spartan=recordedAppearance(track,clock,data.order??Infinity)?.model!==1,unit=this.speciesHud&&!spartan?'elite':'spartan';
  const visorOpacity=this.visorOpacity(helmetVisor,clock);if(helmetVisor)this.drawHelmetVisor(unit,visorOpacity);
  this.scopeState=this.scopeHud?.draw(x,scopeWeaponId,scopeZoom,{width:rect.width,height:rect.height,dpr},data.laserCharge,ammo,this.speciesHud?.skins?.[unit]??null,data.weaponHeatFraction??null)??{visible:false};
  HL('arrows+visor+scope');const scale=2;
  x.fillStyle='#9bdcff';x.font='italic 20px system-ui';
  const text=(s,a,b)=>this.nativeText.draw(x,s,a,b);
  // Safe frame is applied by CHUD projection, never added to widget anchors.
  const safeX=0,safeY=0;
  this.equipmentState=this.equipmentHud?.draw(x,data,track,clock,{safeX,safeY},inspection)??null;
  HL('equipment');const grenadeState=grenadeHudState(data.grenades,clock,data.order??Infinity,inspection),counts=grenadeState.counts;
  for(const [i,kind]of ['frag','plasma','brute','firebomb'].entries()){
   const definition=this.scoreLayout.grenades.widgets[kind],[dx,dy]=definition.placement['origin offset'].split(',').map(Number),a=i*this.scoreLayout.grenades.spacing+dx,opacity=grenadeState.opacity[i];
   x.globalAlpha=opacity;this.nativeText.placed(x,Number.isFinite(counts?.[i])?String(counts[i]):'?',a,dy,definition.text);
   const grenadeWidget=part=>unit==='elite'?this.speciesHud.widgets['elite/'+kind+'_grenade/'+part]:null;
   this.placedWidget('spartan/'+kind+'_grenade/schematic',a,dy,opacity,1,grenadeWidget('schematic'));
   // <unit>.chud_definition <kind>_grenade/hilight while selected: grenade_scematics sequence 4
   // (spartan) or 5 at its own offset/scale (elite).
   if(grenadeState.selected===i)this.placedWidget('spartan/'+kind+'_grenade/hilight',a,dy,opacity,1,grenadeWidget('hilight'));
  }x.globalAlpha=1;HL('grenades');
  // The shield meter widgets (meter, overshield layers, recent-damage band, flash). A multi-view tile HUD picture leaves them out
  // (omitShield): preview.js draws them for every tile player each presentation (drawTileShield) so they flash live in the cells.
  const {shield,shieldRecentDamage,shieldFlash,flashProfile}=this.drawShieldWidgets(data,track,clock,inspection,zoomed,spartan,unit,this.omitShield!==true);
  // A multi-view tile draw (preview.js drawTile) leaves the blob canvas to the presented view.
  if(this.sideLayers!==false)this.directionalBlobState=this.drawDirectionalBlobs(this.directionalDamageBlobs,spartan?0:1,rect,dpr);
  HL('shield+blobs');let reticleSize={width:0},weaponMeter={source:null,borderVisible:false,fillVisible:false,valueKnown:false};this.dualHudState=null;
  let lowAmmoFlash={active:false,amount:0,timerMs:0};
  if(data.weaponSupported!==false&&!data.vehicleHud){
  const right=1280-safeX,config=data.weaponProfile?.hud||{},capacity=ammo.capacity||36,chudSkin=this.chudSkin(unit);
  // Low-ammo flash widget timer: restarts when the flashing state changes and advances by real frame time
  // while playing, as the motion tracker ping's; held while paused or across a seek.
  {const lowThreshold=CHUD_LOW_AMMO_LOADED_THRESHOLDS[data.weaponProfile?.id]??null,active=lowAmmoFlashing(ammo,inspection,lowThreshold),now=performance.now(),prev=this.ammoFlashClock,epoch=data.pipeline?.epoch??null;
   const playing=!!prev&&prev.epoch===epoch&&clock!==prev.clock&&now>prev.now;this.ammoFlashClock={now,clock,epoch};
   const timerMs=this.ammoFlashTimer.step(active?1:0,playing?now-prev.now:0,LOW_AMMO_FLASH.periodMs);
   lowAmmoFlash={active,amount:active?lowAmmoFlashAmount(timerMs):0,timerMs,threshold:lowThreshold,rule:'loaded <= chdt low ammo loaded threshold, not reloading (1802CD8E8)'};}
   if(config.textAmmo){text(data.weaponProfile.name,right-125,safeY+15,16);text(inspection?'--':String(ammo.loaded??'--')+' / '+capacity,right-125,safeY+40,22);}
   // One weapon's ammo area: right hand (primary) or, when dual wielding, the left-hand collection
   // of the secondary weapon's chdt (weapon armed state "left hand", top-left anchor).
   const ammoArea=(config,ammo,fallbackText,flash=0)=>{
   // A weapon without ammunition still has its chdt ammo area when that area's meter reads "weapon battery" (golf_club.chud_definition
   // = the hammer's layout: scematic, divider, meter on energy_meters, battery_life). Engine video (Assembly asq_descent_4127F544,
   // ticks 1793..1819, golf club, infinite ammo variant): club icon, divider, infinity glyph and a full bar.
   const batteryArea=ammo.mode==='battery'||ammo.mode==='none'&&/energy_meter/.test(this.layout.widgets[config.ammoWidget]?.bitmap||'');
   if(ammo.mode==='none'&&!batteryArea||config.textAmmo)return null;
   let weaponMeter={source:null,borderVisible:false,fillVisible:false,valueKnown:false};
   const weaponKey=config.weaponWidget||'battle-rifle/ammo_area/scematic',ammoKey=config.ammoWidget||'battle-rifle/ammo_area/meter',groupKey=weaponKey.split('/').slice(0,-1).join('/');
   const sourceMapHash=(window.HALO_MAP?.sourceMapHash||(window.HaloHost||window.parent)?.HALO_MAP?.sourceMapHash||'').toLowerCase();
   const authored=this.layout.mapSpecificHud?.[sourceMapHash]?.ammoGroups?.[groupKey]??this.layout.weaponHud?.[groupKey];
   const parent=authored?.placement,[parentDx,parentDy]=(parent?.['origin offset']||'12,-8').split(',').map(Number);
   const anchor=parent?.['anchor type']||'TopRight',ax=(anchor==='TopLeft'?0:1280)+parentDx,ay=parentDy;
   const bitmap=key=>authored?.bitmaps?.[key.split('/').at(-1)]||null;
   // State data that hides a meter at this zoom (CHUD_WEAPON_ZOOM_STATES): e.g. the sniper rifle's ticks.
   const shown=key=>chudWeaponZoomVisible(key,scopeZoom);
   this.placedWidget(weaponKey,ax,ay,.95,1,bitmap(weaponKey));
   // The "|" between the count and the schematic: the collection's "divider" widget (no state data in
   // ui\chud\battle_rifle.chud_definition ammo_area: origin -1,-1, offset -126,7, scale 0 = 1).
   const dividerKey=groupKey+'/divider',divider=bitmap(dividerKey)||this.layout.widgets[dividerKey];
   if(divider)this.placedWidget(dividerKey,ax,ay,1,1,this.dividerWidget(divider,chudSkin));
  const loaded=inspection?null:ammo.loaded,capacity=ammo.capacity||36;
  if(batteryArea){
    // Icebox's Sentinel Beam chdt 5085 drives this meter from H3 MCC
    // WeaponHeatFraction (external input 10), not weapon battery. The film
    // has no heat sample, so preserve the authored border without inventing
    // a filled amount from its unknown battery percentage.
    const heatMeter=authored?.meterInput==='WeaponHeatFraction'&&authored.meterInputCode===10;
    if(heatMeter){
     const borderKey=groupKey+'/meter_border',border=authored.bitmaps?.meter_border,borderShown=!!border&&!!this.assets.energy_borders&&shown(borderKey);
     if(borderShown)this.placedWidget(borderKey,ax,ay,1,1,border);
     weaponMeter={source:'WeaponHeatFraction',borderVisible:borderShown,fillVisible:false,valueKnown:false};
    }else{
     if(shown(ammoKey)){this.placedWidget(ammoKey,ax,ay,.15,1,bitmap(ammoKey));
     this.placedWidget(ammoKey,ax,ay,.95,(loaded??0)/capacity,bitmap(ammoKey));}
     weaponMeter={source:'weapon-battery',borderVisible:false,fillVisible:loaded!==null&&shown(ammoKey),valueKnown:loaded!==null};
    }
   }else if(config.linearAmmoMeter&&authored?.meterInputCode===8){
    const borderShown=shown(groupKey+'/meter_border');
    if(borderShown)this.placedWidget(groupKey+'/meter_border',ax,ay,1,1,authored.bitmaps.meter_border);
    if(shown(ammoKey))this.placedWidget(ammoKey,ax,ay,.95,Math.max(0,Math.min(1,(loaded??0)/capacity)),bitmap(ammoKey));
    weaponMeter={source:'RoundsLoaded',borderVisible:borderShown,fillVisible:loaded!==null&&shown(ammoKey),valueKnown:loaded!==null};
   }else if(shown(ammoKey))this.ammoMeter(ammoKey,ax,ay,loaded??null,bitmap(ammoKey),flash,chudSkin);
   weaponMeter.zoomHidden=[ammoKey,groupKey+'/meter_border'].filter(key=>!shown(key));
   const ammoText=config.ammoTextInput==='loaded'?(inspection?'--':loaded===null?'?':String(loaded)):ammoReserveText(batteryArea?{...ammo,mode:'battery'}:ammo,inspection);
   // A right-hand area without an authored group still has the chdt text widget: ammo_count / battery_life sit at
   // parent offset -155,19 with widget origin 0,0 in every weapon chdt (sword, hammer, battle_rifle.chud_definition
   // and all authored groups), i.e. centred on that point. Engine video (Heretic, battle rifle "108"): ink centre 31
   // units left of the divider, clear of it. Drawing from the anchor instead ran three characters through the divider.
   const textPlacement=authored?.texts?.[batteryArea?'battery_life':'ammo_count']??(fallbackText?{'origin offset':'-155,19','widget origin':'0,0','widget scale':'1,1'}:null);
   if(textPlacement)this.nativeText.placed(x,ammoText,ax,ay,textPlacement);
   return weaponMeter;
   };
   weaponMeter=ammoArea(config,ammo,true,lowAmmoFlash.amount)??weaponMeter;
   const left=data.firstPersonDual?.left,leftConfig=left?.hud?.leftHand;
   this.dualHudState=left?{profileId:left.profileId,drawn:false,reason:!leftConfig?'no left-hand chdt collection':!left.ammo?'left weapon profile unavailable':null}:null;
   if(leftConfig&&left.ammo){ammoArea({...left.hud,weaponWidget:leftConfig.weaponWidget,ammoWidget:leftConfig.ammoWidget},left.ammo,false);this.dualHudState.drawn=true;}
  if(inspection)text('CLIP INSPECTION',right-130,safeY+79,10);
  // Native tag scale; projection supplies the screen-space size.
  const laser=scopeWeaponId==='spartan-laser'||scopeWeaponId==='spartan-laser-overloaded';
  if(config.textAmmo){x.save();x.strokeStyle='#b9e5ff';x.lineWidth=1.5;x.beginPath();x.arc(640,360,14,0,Math.PI*2);x.stroke();x.restore();reticleSize={width:28};}
  else if(config.supportReticle){
   const w=this.layout.supportReticles?.[config.supportReticle],source=w&&this.assets[w.file];
   if(source){const p=w.placement,s=w.sprite,[sx,sy]=p.scale,[ox,oy]=p.origin,[dx,dy]=p.offset,width=(s.right-s.left)*source.width*sx,height=(s.bottom-s.top)*source.height*sy;
    this.layout.sprites[w.file]??=[];this.layout.sprites[w.file][w.sequence]=s;reticleSize=this.sprite(w.file,w.sequence,640+dx-ox*width/2,360+dy-oy*height/2,[sx,sy],1);
   }
  }else {
  const reticleKey=laser&&this.scopeState.visible?'spartan-laser/crosshair/zoomed_crosshair':config.reticleWidget||'battle-rifle/crosshair/br_crosshair';
  const reticle=this.layout.widgets[reticleKey],reticleBitmap=reticle.bitmap.split('\\').at(-1).split(',')[0],normal=this.assets.hud_reticles;
  // chud_crosshair colour outputs A/B/C: crosshair normal/enemy/friendly of the unit's skin.
  if(reticleBitmap==='hud_reticles'){
   const skin=this.speciesHud?.reticles[unit]??{normal,enemy:this.enemyReticles,friendly:this.friendlyReticles};
   this.assets.hud_reticles=target?.state==='enemy'?skin.enemy:target?.state==='friendly'?skin.friendly:skin.normal;
  }
  // Full widget alpha: chud_crosshair has no extra opacity, and the native reticle core reaches the
  // skin colour exactly (128,201,255 for "default" on the film-matched captures).
  reticleSize=this.sprite(reticleBitmap,+reticle['sequence index'],640,360,+reticle['widget scale'].split(',')[0]*(config.reticleScale??1),1);
  // Dual wield: the left weapon's crosshair collection ("right hand OR left hand") draws at the same anchor.
  const leftReticle=leftConfig&&this.layout.widgets[leftConfig.reticleWidget];
  if(leftReticle){const b=leftReticle.bitmap.split('\\').at(-1).split(',')[0];this.sprite(b,+leftReticle['sequence index'],640,360,+leftReticle['widget scale'].split(',')[0],1);if(this.dualHudState)this.dualHudState.reticle=leftConfig.reticleWidget;}
  this.assets.hud_reticles=normal;
  }
  if(laser){
   const ring=this.layout.widgets['spartan-laser/crosshair_ring/'+(this.scopeState.visible?'zoomed_crosshair':'unzoomed_crosshair')],unzoom=this.layout.spartanLaser?.unzoomAnimation;
   const zoomTransition=data.nativeZoom??data.playbackZoom,unzoomAge=zoomTransition?.level<0&&zoomTransition?.fromLevel>=0?zoomTransition.hudElapsedMs:null;
   const unzoomBlend=Number.isFinite(unzoomAge)?Math.max(0,Math.min(1,unzoomAge/(unzoom?.durationMs||180))):1;
   // Zoomed: crosshair_ring/zoomed_crosshair's active animation ui\chud\animations\laser_zoom_fade_level runs 180 ms from
   // the zoom: rotation 0 -> -90 degrees, scale 1 -> 0.75, alpha 1 -> 0.2 (then holds), so MCC shows the ring only faintly.
   const zoomAge=this.scopeState.visible&&zoomTransition?.level>=0?zoomTransition.hudElapsedMs:null,zoomBlend=Number.isFinite(zoomAge)?Math.max(0,Math.min(1,zoomAge/180)):1;
   x.save();x.translate(640,360);
   if(this.scopeState.visible){x.rotate(-Math.PI/2*zoomBlend);this.sprite('spartan_outerring',+ring['sequence index'],0,0,+ring['widget scale'].split(',')[0]*(1-.25*zoomBlend),1-.8*zoomBlend);}
   else{x.rotate((unzoom?.fromRadians||0)*(1-unzoomBlend)+(unzoom?.toRadians||0)*unzoomBlend);this.sprite('spartan_outerring',+ring['sequence index'],0,0,+ring['widget scale'].split(',')[0],.9);}
   x.restore();
   const charge=this.layout.spartanLaser?.chargeAnimation,fraction=Math.max(0,Math.min(1,data.laserCharge?.fraction||0)),triangle=this.layout.widgets['spartan-laser/crosshair/charge_triangle'];
   const triangleSprite=this.layout.sprites.spartan_laser_reticule[+triangle['sequence index']],triangleScale=+triangle['widget scale'].split(',')[1];
   const triangleHeight=(+triangleSprite.bottom-+triangleSprite.top)*this.assets.spartan_laser_reticule.height*triangleScale;
   // The extracted crosshair cell is 176px wide at 0.59 scale. The arrow's
   // opaque tip sits about a quarter sprite-height above its center, so orbit
   // that center just outside the reticle instead of using widget Origin -10
   // as a 100px radial offset.
   const chargeRadius=reticleSize.height/2+triangleHeight/4;
   x.save();x.translate(640,360);x.rotate((charge?.fromRadians||0)+((charge?.toRadians||0)-(charge?.fromRadians||0))*fraction);
   this.sprite('spartan_laser_reticule',+triangle['sequence index'],0,chargeRadius,+triangle['widget scale'].split(',')[0],data.laserCharge?.phase==='discharging'?1:.82);
   x.restore();
  }
  }
  HL('ammo+reticle');const vehicleHud={visible:false,weaponTagId:data.vehicleHud?.weaponTagId??null};
  if(!inspection&&data.vehicleHud)for(const w of data.vehicleHud.widgets){
   if(!this.vehicleHudAssets.has(w.file))continue;
   const p=w.placement,s=w.sprite,source=this.assets[w.file];
   const [sx,sy]=p.scale,[ox,oy]=p.origin,[dx,dy]=p.offset;
   const width=(s.right-s.left)*source.width*sx,height=(s.bottom-s.top)*source.height*sy;
   this.layout.sprites[w.file]??=[];this.layout.sprites[w.file][w.sequence]=s;
   reticleSize=this.sprite(w.file,w.sequence,640+dx-ox*width/2,360+dy-oy*height/2,[sx,sy],.95);
   vehicleHud.visible=true;
  }
  // Native weapon CHUD backpack collection: top-right anchor, unzoomed.
  // Each weapon supplies its own schematic, scale, origin and offset.
  // Every weapon chdt backpack is "unzoomed" (unit zoom state, on the collection or its scematic) or
  // hidden "zoomed" (rocket, automag, smg_silenced), so none draws while the unit is zoomed, scope
  // overlay or not (CHUD_WEAPON_ZOOM_STATES; test-chud-weapon-zoom-hidden.cjs).
  const backpack=[];
  if(!inspection&&!data.vehicleHud&&!zoomed)for(const slot of data.actorCarried?.[track.id]?.slots||[]){
   if(!slot.backpackWidget||!this.layout.widgets[slot.backpackWidget])continue;
   const bounds=this.placedWidget(slot.backpackWidget,1280,0);
   backpack.push({slot:slot.slot,profileId:slot.profileId,widget:slot.backpackWidget,bounds});
  }
  HL('vehicle+backpack');const [rx,ry]=this.layout.globals['sensor origin'].split(',').map(Number),radius=+this.layout.globals['sensor radius'];
  // Unit HUD chdt collection 3 (spartan, or elite for an Elite player, with that player's chgd skin):
  // bottom-left anchor; drawn while "motion sensor enabled" (a live unit, sensors not Off) and not zoomed.
  const tracker=this.layout.motionTracker,trackerVariant=tracker.variants?.[spartan?'spartan':'elite']?(spartan?'spartan':'elite'):null;
  // The sensor updates once per CHUD update (every rendered frame, DLL 0x1802CFB7F/0x1802CFB8A)
  // whether or not the widget draws: one update per MCC frame since the previous draw
  // (motion-sensor.mjs SensorCadence). HaloPrototype.motionTrackerCadence=false samples once per draw.
  const sensorParent=(window.HaloHost||window.parent)??window,sensorInputs=inspection?null:motionSensorInputs(data,track,clock,window.HaloPlayback.sampleTrack,sensorParent.HALO_REPLAY,sensorParent.HaloGameModeState);
  HL('s:inputs');const sensorOn=inspection||(sensorInputs?sensorEnabled(sensorInputs.traits):motionSensorTrackAlive(data,clock)(track));
  const trackerVisible=!zoomed&&sensorOn;
  const sensorNavpoints=motionSensorNavpoints(window.slicePreview?.state?.playerNavpoints,track);
  const cadence=sensorInputs&&sensorParent.HaloPrototype?.motionTrackerCadence!==false?mccFrameHz(sensorParent.HaloMccFrameCadence):null,tps=sensorInputs?.ticksPerSecond;
  // A seek (pipeline epoch) or another life restarts the ring; 4x is the transport's fastest speed.
  const sensorViewKey=JSON.stringify([data.pipeline?.epoch??null,track.id,track.lifetime]);
  if(hdt){const p=globalThis.__h3HudParts,e=p['hd:s:steps']??(p['hd:s:steps']=[0,0,0]);e[0]++;}const sensorSteps=!sensorInputs?[]:cadence?.hz?this.sensorCadence.steps({now:performance.now(),clock,hz:cadence.hz,key:sensorViewKey,maxAdvance:ms=>4*tps*ms/1000+1,cap:SAMPLES+tps}):[clock];
  const sensorUpdates=sensorSteps.map(c=>c===clock?sensorInputs:sensorInputs.at(c)).filter(Boolean).map(inputs=>this.motionSensor.update({...inputs,viewKey:sensorViewKey,navpoints:sensorNavpoints.entries,sneakForward:tracker.blips.sneakForward}));
  HL('s:update');  if(hdt){const p=globalThis.__h3HudParts,e=p['hd:s:steps'];e[1]+=sensorSteps.length;}const sensorUnresolved=sensorInputs?[...new Set([...sensorInputs.unresolved,...(cadence?.unresolved??[]),...sensorUpdates.flatMap(u=>u.unresolved),...(sensorNavpoints.lagged?['navpoint-custom-blips-previous-frame']:[])])]:[];
  // MCC keeps sampling while theater is paused; until the ring holds only this clock the preview
  // redraws once the parent stops presenting (preview.js scheduleSensorSettle).
  const sensorSettleMs=cadence?.hz&&!this.sensorCadence.settled(clock)?Math.ceil(SAMPLES*1000/cadence.hz):0;
  const contacts=[];
  // Range label: hindsight state "sensor range" bits (motion-sensor.mjs rangeLabelBits); outside a
  // recorded game (inspection) the engine uses 25 m.
  const rangeLabelMeters=sensorInputs?rangeMeters(sensorInputs.traits.range):25,rangeBits=rangeLabelBits(rangeLabelMeters);
  const rangeLabel=tracker.rangeLabels?.[rangeBits]??null;
  // Ping (bitmap widget 1, motion_tracker_ping chad, input time): its widget timer restarts whenever
  // the collection starts drawing (state 0 -> 2) or the unit HUD changes, and advances by the real
  // frame time, per MCC frame when the presented rate is known. A new life of the same player went
  // through a hidden frame natively, so it restarts too.
  const ping=tracker.ping,pingAnimation=ping?.animation;
  if(pingAnimation&&this.pingTimer){
   const now=performance.now(),prev=this.pingClock,player=track.playerId??track.slot,epoch=data.pipeline?.epoch??null;
   this.pingClock={now,clock,variant:trackerVariant,epoch,player,lifetime:track.lifetime};
   const restart=!!prev&&(prev.variant!==trackerVariant||prev.player===player&&prev.lifetime!==track.lifetime);
   const state=trackerVisible&&!restart?2:0;
   // Held while theater playback is paused or across a seek (0x1800F3710 pause gate, see unsupported).
   const playing=!!prev&&!restart&&prev.epoch===epoch&&clock!==prev.clock&&now>prev.now,dt=playing?now-prev.now:0;
   let dtMs=dt;
   if(cadence?.hz){this.pingDebt=playing?this.pingDebt+dt*cadence.hz/1000:0;const n=Math.floor(this.pingDebt);this.pingDebt-=n;dtMs=n*Math.trunc(1000/cadence.hz);}
   this.pingTimer.step(state,dtMs,pingAnimation.loop||pingAnimation.seesaw?pingAnimation.periodMs:0);
  }
  const pingTime=pingAnimation&&this.pingTimer?chadTime(this.pingTimer.ms,pingAnimation):null;
  const pingScale=pingTime===null?null:chadChannel(pingAnimation.scale,pingTime,pingAnimation.periodMs,[1,1]);
  const pingAlpha=pingTime===null?null:chadChannel(pingAnimation.alpha,pingTime,pingAnimation.periodMs,1);
  HL('s:ping');if(trackerVisible){
   const [tx,ty]=tracker.parent.originOffset,ax=tx,ay=720+ty,suffix=trackerVariant?'@'+trackerVariant:'';
   const variantWidget=(key,bitmap)=>({...this.layout.widgets[key],bitmap:'ui\\chud\\bitmaps\\'+bitmap+',bitm'});
   this.placedWidget(null,ax,ay,1,1,variantWidget('spartan/motion_tracker/motion_tracker','motion_tracker'+suffix));
   if(pingTime!==null&&trackerVariant&&pingAlpha>0&&pingScale[0]>0&&pingScale[1]>0){
    const w=variantWidget(ping.widget,'motion_tracker@'+trackerVariant+'-ping'),[wx,wy]=w['widget scale'].split(',').map(Number);
    this.placedWidget(null,ax,ay,pingAlpha,1,{...w,'widget scale':wx*pingScale[0]+','+wy*pingScale[1]});
   }
   if(rangeLabel)this.placedWidget(null,ax,ay,1,1,variantWidget(rangeLabel,'motion_tracker_meters'+suffix));
   // DLL 0x1802F3904: no clip; quads per 0x1802F329C, colour = skin slot, alpha byte per age.
   if(sensorInputs)for(const d of blipDraws(this.motionSensor,{...tracker.blips,origin:[rx,ry],radius,blipRadius:+this.layout.globals['blip radius']})){
    // Sensor quads use the raw sprite rectangle (no widget border or tessellation).
    const [p0,p1,,p3]=d.corners;x.save();x.globalAlpha=d.alpha/255;x.chudPrimitive='quad';
    x.transform(p1[0]-p0[0],p1[1]-p0[1],p3[0]-p0[0],p3[1]-p0[1],p0[0],p0[1]);x.drawImage(this.sensorBlipSprite(d.sequence,d.colorSlot,trackerVariant),0,0,1,1);x.chudPrimitive=null;x.restore();
    contacts.push({id:d.id??null,type:d.type,alpha:d.alpha,corners:d.corners});
   }
  }
  // Not drawn: scoreboard.chud_definition team_broadcast_indicator/broadcast_no (the no-voice icon, ui\chud\bitmaps\vox
  // sequence 4) on game team "VOICE banned" (0x40). halo3.dll sets it at 1802CCF06..CCF20 when 1806005A0 gives voice
  // state 1 or 2: no MCC host (0x180A3CAB8 null) or host vtable +0xE0 (slot 28) returning 0 or 3 for the xuid of the
  // CHUD user's session player (1802B9024), once 180600414 matches that player's xuid (+0x60) to a local user's
  // (else state 0, "VOICE no" 0x20). 1802CC530 alone writes the word, so film playback never sets it. The recorder's
  // slot 28 is a zero-returning stub (MCCTheaterCapture native-state-recorder/HostServices.cpp), which is why its
  // frames show the icon; what MCC's host returns in theater is not in halo3.dll.
  HL('sensor');if(zoomed){this.whoAmIState={placement:null,reason:'zoomed'};this.possessionState={visible:false,reason:'zoomed'};}
  const scores=inspection||zoomed?[]:this.drawScores(data.scoreboard,track);
  const roundIntro=inspection?{visible:false,unsupported:'inspection'}:this.drawRoundIntro(data.scoreboard,track);
  const gunGameTimer=inspection?{visible:false,reason:'inspection'}:this.drawGunGameTimer(data.scoreboard,track,!zoomed);const gunGameNextTier=inspection?{visible:false,reason:'inspection'}:this.drawGunGameNextTier(data.scoreboard,track,!zoomed);
  const armingMeter=inspection?{active:false,reason:'inspection'}:this.drawArmingMeter(data.scoreboard,track);
  // The frame may carry a native pickup packet for inspection. Text stays
  // hidden until the native selector and final glyph/layout are captured.
  HL('scores+intro+gungame+arming');const pickupPrompt=data.pickupPrompt?.schema==='halo3-pickup-prompt-state/v1'?data.pickupPrompt:null;
  // Theater playback: the prompt producer is player_control state of the local output user
  // (tag_test 1404488B0), not film data; native theater frames never show it.
  const interactions=drawInteractionPrompt(x,this.nativeText,null,interactionVisible);
  if(pass)this.chudLayer.visible=true;else this.projection.end();
  this.canvas.setAttribute('aria-label',interactions.visible?'First-person HUD: '+interactions.text:'First-person HUD');
  HL('prompt+aria');if(hdt){const p=globalThis.__h3HudParts,e=p['hd:commands']??(p['hd:commands']=[0,0,0]);e[0]++;e[1]+=pass?this.recorder.commands.length:0;}const chudPass={active:pass,commands:pass?this.recorder.commands.length:null,unsupported:pass?[...this.recorder.unsupported]:[],reason:pass?null:chudCompositor().failed??(chudCompositor().hookSeen?'HaloPrototype.chudPass=false':'post-composite-hook-not-seen')};
  return {chudPass,unitHud:{unit,species:spartan?'spartan':'elite',native:!!this.speciesHud,reason:this.speciesHudUnavailable},dualHud:this.dualHudState??null,scope:this.scopeState,directionalBlobs:this.directionalBlobState,vehicleHud,helmetVisor,zoomed,scores,backpack,shield:shield?.value??null,shieldAssumed:shield?.assumed??false,shieldSource:shield?.source??null,shieldRecentDamage:{...shieldRecentDamage,sourceTag:this.shieldRecentProfile?.bitmap.tag??null,rangeInput:this.shieldRecentProfile?.rangeInput??null,rangeBindingVerified:this.shieldRecentProfile?.rangeBindingVerified===true,exactParity:false},shieldFlash:{...shieldFlash,sourceTag:flashProfile?.bitmap.tag??null,trigger:flashProfile?.trigger??null,authoredState:flashProfile?.authoredState??null,curveApplied:flashProfile?.animation?.curve==='Spline2-cubic-smoothstep',meterScalarMappingVerified:flashProfile?.animation?.curve==='Spline2-cubic-smoothstep',shieldEmptyFlagVerified:flashProfile?.authoredState==='H3EK Flash.NonWeapon.ShieldEmpty',nativeFlashTransitionVerified:false,exactParity:false},grenades:counts??null,contacts,motionTracker:{visible:trackerVisible,enabled:sensorOn,variant:trackerVariant,rangeMeters:rangeLabelMeters,rangeLabel,rangeLabelBits:rangeBits,ping:pingTime===null?null:{timerMs:this.pingTimer.ms,timeMs:pingTime,scale:pingScale,alpha:pingAlpha},rangeWorldUnits:this.motionSensor.cbc,trackingRadius:this.motionSensor.cb8,traitFlags:this.motionSensor.flags,newestSample:this.motionSensor.newest,custom:this.motionSensor.custom.length,cadenceHz:cadence?.hz??null,updates:sensorSteps.length,settleMs:sensorSettleMs,unresolved:sensorUnresolved,source:'halo3.dll 0x18032D374/0x18032DA98/0x1802F3904'},ammo:inspection?null:ammo,weaponMeter,lowAmmoFlash,pickupPrompt,interactions,roundIntro,armingMeter,gunGameTimer,gunGameNextTier,possession:this.possessionState??null,whoAmI:inspection?null:this.whoAmIState??null,nativeArtwork:true,uniformScale:scale,reticle:{enemy:target?.state==='enemy',state:target?.state??'normal',source:target?.source??null,targetId:target?.id??null,width:reticleSize.width}};
 }
 // chud_sensor pixel: bitmap x vertex colour (skin colour through the display encode, as the other
 // CHUD colours); the vertex alpha byte is applied by the caller.
 sensorBlipSprite(sequence,colorSlot,variant=null){
  const key=sequence+':'+colorSlot+':'+variant;let sprite=this.sensorBlipSprites.get(key);if(sprite)return sprite;
  const b=this.layout.motionTracker.blips,[l,r,t,bo]=b.bitmap.sequences[sequence],src=this.sensorBlipPixels,w=src.width;
  const sx=Math.round(l*w),sy=Math.round(t*src.height),sw=Math.round((r-l)*w),sh=Math.round((bo-t)*src.height);
  const rgb=chudDisplayColor((this.layout.motionTracker.variants?.[variant]?.skinColors??b.skinColors)[colorSlot]);
  sprite=document.createElement('canvas');sprite.width=sw;sprite.height=sh;
  const context=sprite.getContext('2d'),region=context.createImageData(sw,sh);
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){const s=((sy+y)*w+sx+x)*4,d=(y*sw+x)*4;for(let c=0;c<3;c++)region.data[d+c]=Math.round(src.data[s+c]*rgb[c]/255);region.data[d+3]=src.data[s+3];}
  context.putImageData(region,0,0);this.sensorBlipSprites.set(key,sprite);return sprite;
 }
 // A tinted sprite region of an intro bitmap through chud_simple.
 roundIntroArt(name,sequence,rgb){
  const key=name+':'+sequence+':'+rgb.join(',');let art=this.roundIntroCache.get(key);if(art)return art;
  const bitmap=this.roundIntro.bitmaps[name],source=this.roundIntroPixels[name],s=bitmap.sequences.length?bitmap.sequences[sequence]:null;
  if(bitmap.sequences.length&&!s)throw Error('Intro sprite sequence unavailable: '+name+' '+sequence);
  // CHUD excludes the atlas sprite spacing from quad geometry.
  const pad=s?bitmap.spriteSpacing:0,sx=s?Math.round(s.left*bitmap.width)+pad:0,sy=s?Math.round(s.top*bitmap.height)+pad:0;
  const sw=s?Math.round((s.right-s.left)*bitmap.width)-2*pad:bitmap.width,sh=s?Math.round((s.bottom-s.top)*bitmap.height)-2*pad:bitmap.height;
  const canvas=document.createElement('canvas');canvas.width=sw;canvas.height=sh;
  const context=canvas.getContext('2d'),region=context.createImageData(sw,sh);
  for(let y=0;y<sh;y++)region.data.set(source.data.subarray(((sy+y)*bitmap.width+sx)*4,((sy+y)*bitmap.width+sx+sw)*4),y*sw*4);
  region.data.set(chudSimplePixels(region.data,{primary:rgb[0],secondary:rgb[1],highlight:rgb[2]}));context.putImageData(region,0,0);
  art={canvas,width:sw,height:sh};this.roundIntroCache.set(key,art);return art;
 }
 // multiplayer_globals "<engine> intro message" CHUD, shown while the
 // chud game engine state has "round start period" (0x800).
 drawRoundIntro(board,track){
  const intro=this.roundIntro,engine=intro?.engines[board?.engineType];
  const status={visible:false,engineType:board?.engineType??null,roundStartPeriod:board?.roundStartPeriod??null,tag:engine?.tag??null,collections:[],unsupported:null,timing:'host round timer',exactParity:false};
  if(!board?.roundStartPeriod)return status;
  if(!engine?.collections){status.unsupported=engine?.unsupported??'No intro CHUD for engine type';return status;}
  if(typeof board.teamsEnabled!=='boolean'){status.unsupported='Game team state unavailable';return status;}
  const role=roundIntroGameTeam(board,track);
  if(role.unsupported){status.unsupported=role.unsupported;return status;}
  status.gameTeam=role.gameTeam;status.defendingTeam=role.defendingTeam??null;
  const x=this.ctx,team=this.scoreLayout.teamColors[track.team];
  // 14094D9A9/14094DAC2: multi ffa (4) or multi team (8), plus the engine bit.
  const current={gameState:(board.teamsEnabled?8:4)|roundIntroEngineStates[board.engineType],gameTeam:role.gameTeam,gameEngineState:0x800};
  // 140956370: each nonzero word must intersect the current word. Weapon words
  // are skipped for this weapon-less slot (builder: skippedWeaponState).
  const shown=state=>Object.entries(state).every(([word,bits])=>word==='skippedWeaponState'||(current[word]&bits)!==0);
  const color=(name,render)=>name.startsWith('custom color ')?render.custom[name.at(-1)]:name==='scoreboard friendly'?team?.map(c=>c*255)??null:intro.colors[name]??null;
  const skip=reason=>{status.unsupported??=reason;};
  // Multi-line layout and button glyphs (e.g. Forge's U+E463 prompt) are not
  // traced; a banner missing its message is not drawn at all.
  const unlaid=engine.collections.filter(c=>shown(c.state)).flatMap(c=>c.texts).find(w=>shown(w.state)&&(/[\r\n]/.test(w.text)||[...w.text].some(ch=>!this.nativeText.data.glyphs[ch.codePointAt(0)])));
  if(unlaid){status.unsupported='Unsupported intro text layout '+unlaid.name;return status;}
  // Widget collections and widgets draw in tag order.
  for(const collection of engine.collections){
   if(!shown(collection.state))continue;
   if(collection.placement.anchor!=='crosshair'){skip('Unsupported intro anchor '+collection.placement.anchor);continue;}
   // Parent collections place by their offset only, as the weapon CHUD does.
   const px=640+collection.placement.offset[0],py=360+collection.placement.offset[1];
   status.collections.push(collection.name);
   for(const w of collection.bitmaps){
    if(!shown(w.state))continue;
    const rgb=w.render.outputs.map(name=>color(name,w.render));
    // Bitmap widget flags (mirror, extend border, wrap sampling, stretch...) change the quad.
    if(w.placement.anchor!=='parent'||w.flags!==0||w.render.shader!=='simple'||rgb.some(c=>!c)){skip('Unsupported intro bitmap '+w.name);continue;}
    const art=this.roundIntroArt(w.bitmap,w.sequence,rgb),[sx,sy]=w.placement.scale,[ox,oy]=w.placement.origin,[dx,dy]=w.placement.offset;
    // 1409A5100: the origin pivots on the bitmap bounds.
    const width=art.width*sx,height=art.height*sy,left=px+dx-ox*width/2-width/2,top=py+dy-oy*height/2-height/2;
    // 1409A3DA0: the quad and its UVs extend 2 texels (1413CE8CC) past each
    // edge, sampled with black border unless "use wrap sampling" is set.
    // drawImage clips source rects outside the art to transparent, as a
    // black border does. Constant chud_animation texture transform: uv * scale + offset.
    const t=w.texture??{scale:[1,1],offset:[0,0]},e=2;
    // Already extended here: the CHUD pass must not add its own 2-texel border.
    x.chudPrimitive='extended';
    x.drawImage(art.canvas,(t.offset[0]-t.scale[0]*e/art.width)*art.width,(t.offset[1]-t.scale[1]*e/art.height)*art.height,t.scale[0]*(art.width+2*e),t.scale[1]*(art.height+2*e),left-e*sx,top-e*sy,width+2*e*sx,height+2*e*sy);
    x.chudPrimitive=null;status.visible=true;
   }
   for(const w of collection.texts){
    if(!shown(w.state))continue;
    // chud_simple at a white glyph texel (G = B = 1): primary (output A) + highlight (output C);
    // secondary weighs (1 - G) = 0. Standoff bffc84a3 tick 60/180: "Capture the enemy Flag" =
    // red friendly (0.384,0.043,0.043) + custom A 88 -> (222,167,167) on screen, engine (222,172,164).
    const outs=w.render.outputs.map(name=>color(name,w.render)),rgb=outs[0]&&[0,1,2].map(c=>Math.min(255,outs[0][c]+(outs[2]?.[c]??0)));
    // The scoreboard draws this font type with the same installed font.
    if(w.placement.anchor!=='parent'||w.font!=='full screen hud message'||!['simple','text simple'].includes(w.render.shader)||!rgb){skip('Unsupported intro text '+w.name);continue;}
    x.save();x.fillStyle='rgb('+chudDisplayColor(rgb).join(',')+')';
    this.nativeText.placed(x,w.text,px,py,{'origin offset':w.placement.offset.join(','),'widget origin':w.placement.origin.join(','),'widget scale':w.placement.scale.join(',')});
    x.restore();status.visible=true;
   }
  }
  return status;
 }
 drawScores(board,track){
  if(!board?.available||!this.scorePixels)return [];
  const teamGame=board.teams.length>1,rows=teamGame?board.teams:board.players.filter(p=>p.score!==null),own=rows.find(p=>teamGame?p.team===track.team:p.identifier===track.playerId);
  const rival=rows.filter(p=>p!==own).sort((a,b)=>b.score-a.score)[0],shown=(own&&rival&&own.score>rival.score?[own,rival]:[rival,own]).filter(Boolean);
  const x=this.ctx,colors=this.scoreLayout.teamColors;
  // CHUD excludes the bitmap's authored SpriteSpacing from quad geometry.
  // Sequence 0 is 136x23 inside its padded 144x31 atlas region.
  // Rows spaced by the globals' authored 26 units. Native HUD falls back to
  // max(1, visible scores) when the variant has no positive score-to-win.
  const sprite=this.scoreLayout.sprite,{width,height}=sprite;
  const max=Number.isFinite(board.scoreLimit)&&board.scoreLimit>0?board.scoreLimit:Math.max(1,...shown.map(row=>row.score));
  shown.forEach((row,i)=>{const widget=this.scoreLayout.widgets[row===own?'friendly_area':'enemy_area'],render=widget.bitmaps[0].render,rgb=(colors[teamGame?row.team:row===own?1:0]||colors[1]).map(v=>v*255),color=[...rgb,row.score,max,render['custom scalar B'],render['custom scalar C']].join(',');let art=this.scoreCache.get(color);
   if(!art){art=document.createElement('canvas');art.width=width;art.height=height;const c=art.getContext('2d'),pixels=c.createImageData(width,height);
    pixels.data.set(scoreMeterPixels(this.scorePixels,sprite,rgb,row.score,max,render));c.putImageData(pixels,0,0);if(this.scoreCache.size>=64)this.scoreCache.clear();this.scoreCache.set(color,art);}
   const bottom=720-(shown.length-1-i)*this.scoreLayout.spacing,[dx,dy]=widget.placement['origin offset'].split(',').map(Number);x.save();x.drawImage(art,1280+dx-width,bottom+dy-height);x.fillStyle=this.scoreHighlight;this.nativeText.placed(x,row.score,1280+dx,bottom+dy,widget.texts[0].placement);x.restore();
  });
  // Score-offset anchors 29/30 ("s.b. friendly/enemy score offset", tag_test anchor enum) at
  // halo3.dll 1802EEA0D/1802EE978: x = 1280 - user +0x1400, the truncated (cvttss2si) widest
  // score text (1802D0DA3..1802D0E39); y = the friendly/enemy row (anchors 10/11 share it).
  const scoreWidth=shown.length?Math.trunc(Math.max(...shown.map(row=>this.nativeText.measure(row.score)))):0;
  // who_am_i (anchor 29) marks the friendly row natively. The earlier user-requested
  // leading-row marker stays available as HaloPrototype.whoAmILeadingRow=true.
  this.whoAmIState=null;
  if(shown.length&&this.scoreArrow){
   const marker=this.scoreLayout.widgets.posession_markers.bitmaps.find(b=>b.fields['artist name']==='who_am_i'),p=marker.placement;
   const [dx,dy]=p['origin offset'].split(',').map(Number),[ox,oy]=p['widget origin'].split(',').map(Number),scale=+p['widget scale'].split(',')[0]||1;
   const width=this.scoreArrow.width*scale,height=this.scoreArrow.height*scale;
   const leading=(window.HaloPrototype??(window.HaloHost||window.parent)?.HaloPrototype)?.whoAmILeadingRow===true,row=leading?0:shown.indexOf(own);
   if(row>=0){
    const rowBottom=720-(shown.length-1-row)*this.scoreLayout.spacing;
    x.drawImage(this.scoreArrow,1280+dx-scoreWidth-(ox+1)*width/2,rowBottom+dy-(oy+1)*height/2,width,height);
    this.whoAmIState={placement:leading?'leading-row (HaloPrototype.whoAmILeadingRow)':'friendly-row (anchor 29)',row,scoreWidth};
   }else this.whoAmIState={placement:null,reason:'friendly-row-unavailable'};
  }
  // scoreboard posession_markers hill_friendly / hill_enemy: game state "mp king" AND misc state
  // friendly (0x40) / enemy (0x80) possession, from the KotH HUD vfunc 0x1a18c4 (scoreboard.js
  // kothOccupantTeams). Anchors "s.b. friendly/enemy score offset" use the friendly / rival row;
  // the horizontal anchor is the score-offset rule above. hill_friendly colour output A =
  // highlight; hill_enemy = "navpt enemy" (chud globals skin 0: 14168626 = 0xD83232).
  const occupantTeams=board.gameMode?.kothOccupantTeams,possession=[];
  if(board.engineType===4&&Array.isArray(occupantTeams)&&shown.length&&this.possessionSprites&&Number.isInteger(track.team)){
   const markers=this.scoreLayout.widgets.posession_markers.bitmaps;
   const enemyColor='rgb('+chudDisplayColor([0xD8,0x32,0x32]).join(',')+')';
   for(const [name,active,row,color] of [['hill_friendly',occupantTeams.includes(track.team),own,this.scoreHighlight],['hill_enemy',occupantTeams.some(t=>t!==track.team),rival,enemyColor]]){
    const i=row?shown.indexOf(row):-1,marker=markers.find(b=>b.fields['artist name']===name);if(!active||i<0||!marker)continue;
    const sprite=this.possessionSprites[+marker.fields['sequence index']];if(!sprite)continue;
    let art=this.possessionTints.get(name+color);
    if(!art){art=document.createElement('canvas');art.width=sprite.width;art.height=sprite.height;const c=art.getContext('2d');c.drawImage(this.possessionImage,sprite.x,sprite.y,sprite.width,sprite.height,0,0,sprite.width,sprite.height);c.globalCompositeOperation='source-in';c.fillStyle=color;c.fillRect(0,0,sprite.width,sprite.height);this.possessionTints.set(name+color,art);}
    const p=marker.placement,[dx,dy]=p['origin offset'].split(',').map(Number),[ox,oy]=p['widget origin'].split(',').map(Number),scale=+p['widget scale'].split(',')[0]||1;
    const width=art.width*scale,height=art.height*scale,rowBottom=720-(shown.length-1-i)*this.scoreLayout.spacing;
    x.drawImage(art,1280+dx-scoreWidth-(ox+1)*width/2,rowBottom+dy-(oy+1)*height/2,width,height);possession.push(name);
   }
  }
  this.possessionState={markers:possession,source:'0x1a18c4'};
  x.save();x.fillStyle=this.scoreHighlight;const label=(name,value)=>{const widget=this.scoreLayout.widgets[name],offset=widget.placement['origin offset'].split(',').map(Number);this.nativeText.placed(x,value,1280+offset[0],720+offset[1],widget.texts[0].placement);};if(board.variantName)label('variant_name',board.variantName);if(Number.isFinite(board.gameSecondsRemaining)){const t=Math.max(0,Math.ceil(board.gameSecondsRemaining));label('time_remaining',Math.floor(t/60)+':'+String(t%60).padStart(2,'0'));}x.restore();
  return shown.map(row=>({team:row.team??null,playerId:row.identifier??null,score:row.score,maxScore:max,fill:Math.max(0,Math.min(1,row.score/max)),scoreLimitKnown:Number.isFinite(board.scoreLimit)}));
 }
 // spartan.chud_definition gun_game_info (game state "mp gun game"): text widgets
 // next_tier_shared_timer (misc "variant custom c") and next_tier_self_timer ("variant custom b"),
 // both "AND unzoomed", anchor bottom center, widget origin (0,-1), origin offset (0,-110), scale
 // 1.2, font "full screen hud message", text simple colour output A = highlight. Strings
 // ui\hud\hud_messages gun_game_next_tier_timer_shared "NEXT SHARED TIER IN " and
 // gun_game_next_tier_timer "NEXT PERSONAL TIER IN " (English); U+E470 -> 0x1802ea528.
 // Text widget next_tier ("variant custom a AND unzoomed", origin offset (0,-80), widget scale (0,0) = unscaled, same
 // font, no render block): string gun_game_next_tier = U+E471 alone, expanded by 0x1802ea5b4 into the next tier's item
 // icon characters (game-mode-state.js gunGameChud nextTierText; glyphs = MCC font_package_icon_x3 icon_x3ixedsys-hud).
 // Engine video (Assembly asq_descent_4127F544, tick 2353) draws the icons in the timer text's colour.
 drawGunGameTimer(board,track,unzoomed){
  if(board?.engineType!==12)return {visible:false,reason:'not-gun-game'};
  const state=Number.isInteger(track?.slot)?board.gameMode?.gunGame?.[track.slot]:null;
  if(!state)return {visible:false,reason:'gun-game-state-unavailable'};
  if(!unzoomed)return {visible:false,reason:'zoomed',state};
  const label=state.customC?'NEXT SHARED TIER IN ':state.customB?'NEXT PERSONAL TIER IN ':null;
  if(!label||state.timerText===null)return {visible:false,reason:label?'timer-unavailable':'custom-bits-clear',state};
  const text=label+state.timerText;
  try{this.nativeText.measure(text);}catch(error){return {visible:false,reason:error.message,state};}
  const x=this.ctx;x.save();x.fillStyle=this.scoreHighlight;
  const bounds=this.nativeText.placed(x,text,640,720,{'origin offset':'0,-110','widget origin':'0,-1','widget scale':'1.2,1.2'});x.restore();
  return {visible:true,text,bounds,widget:state.customC?'next_tier_shared_timer':'next_tier_self_timer',state};
 }
 drawGunGameNextTier(board,track,unzoomed){
  if(board?.engineType!==12)return {visible:false,reason:'not-gun-game'};
  const state=Number.isInteger(track?.slot)?board.gameMode?.gunGame?.[track.slot]:null;
  if(!state)return {visible:false,reason:'gun-game-state-unavailable'};
  if(!unzoomed)return {visible:false,reason:'zoomed'};
  if(!state.customA)return {visible:false,reason:'custom-a-clear'};
  const text=state.nextTierText;if(text==null)return {visible:false,reason:'icons-unavailable'};
  if(!text)return {visible:true,text,bounds:null,widget:'next_tier'};
  try{this.nativeText.measure(text);}catch(error){return {visible:false,reason:error.message};}
  const x=this.ctx;x.save();x.fillStyle=this.scoreHighlight;
  const bounds=this.nativeText.placed(x,text,640,720,{'origin offset':'0,-80','widget origin':'0,-1','widget scale':'1,1'});x.restore();
  return {visible:true,text,bounds,widget:'next_tier'};
 }
 // Assault arming meter (scoreboard CHUD "arming_meter", halo3.dll 0x1aaab0).
 // Drawn only when every native input resolves; the carried-bomb test (weapon
 // tag +0x3E4 type 1) and the meter colour 0x0cfc8(team) are not wired yet, so
 // the status names what is missing.
 drawArmingMeter(board,track){
  if(board?.engineType!==9)return {active:false,reason:'not-assault'};
  if(!board.gameMode)return {active:false,reason:'game-mode-state-unavailable'};
  const meter=Number.isInteger(track?.team)?board.gameMode.armingMeter?.[track.team]:null;
  const selection=armingMeterWidget(this.armingAssets,{meter,firstPerson:true});
  if(!selection.active)return selection;
  return {active:false,reason:'arming-meter-team-color-untraced',frac:selection.amount};
 }
}
