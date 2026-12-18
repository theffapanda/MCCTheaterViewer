import {imageLoaded} from './image-loaded.js';
// Stateless CHUD scope composition. Accepted zoom state is supplied by mechanics.
import './native-particle-functions.js';
import {chudDisplayChannel} from './chud-simple.mjs';
// ui\chud\spartan_laser.chud_definition (H3EK export), scope collection: battery_meter and charge_meter
// both run chud_meter_gradient and hold ui\chud\animations\beam_rifle_meter_left as their active
// animation, whose two rotation keyframes are both -90 degrees. scope-hud.json carries neither the
// rotation nor the render scalars, so they are transcribed here. Scalar outputs: A meter amount (external
// input A), B gradient width (battery: external input A; charge: custom scalar A 20), C custom scalar B 5,
// D custom scalar C .1, E meter max (custom scalar D: battery 100, charge 255). Colour outputs: A/B
// battery highlight/secondary background, charge flash/flash; C custom colour A (0); D secondary background.
const LASER_METERS={
 battery_meter:{rotationDegrees:-90,max:100,gradientWidth:null,gradientAlphaScale:5,emptyAlphaScale:.1,primary:'highlight',secondary:'secondaryBackground',empty:'secondaryBackground'},
 charge_meter:{rotationDegrees:-90,max:255,gradientWidth:20,gradientAlphaScale:5,emptyAlphaScale:.1,primary:'flash',secondary:'flash',empty:'secondaryBackground'}};
// chud_meter_gradient.hlsl pc path (H3EK tags\shaders\chud_meter_gradient_hlsl): the meter value is
// implicit, E x texcoord.x over the bitmap. Texels at or under the amount take A/B blended by bitmap G
// plus C x flash^4 at alpha a(1-f) + a C f; the rest take colour D at alpha a D. Colours are linear tag
// values the sRGB RTV encodes.
export function chudMeterGradientPixels(source,width,height,{amount,gradientWidth,gradientAlphaScale,emptyAlphaScale,max,primary,secondary,gradient=[0,0,0],empty},out=new Uint8ClampedArray(width*height*4)){
 let gmin=amount-gradientWidth,gmax=amount;const blend=gradientWidth*.25,toEnd=max-amount;
 if(toEnd<blend){gmin+=blend-toEnd;gmax+=blend-toEnd;}
 const emptyRgb=empty.map(c=>chudDisplayChannel(c/255));
 for(let x=0;x<width;x++){
  const m=max*(x+.5)/width,full=m<=amount,f=(m>gmin?(m<=gmax?(m-gmin)/(gmax-gmin):1):0)**4;
  for(let y=0;y<height;y++){
   const i=(y*width+x)*4,a=source[i+3]/255,g=source[i+1]/255;
   if(full){for(let c=0;c<3;c++)out[i+c]=chudDisplayChannel((primary[c]*(1-g)+secondary[c]*g+gradient[c]*f)/255);out[i+3]=255*Math.min(1,a*(1-f)+a*gradientAlphaScale*f);}
   else{out[i]=emptyRgb[0];out[i+1]=emptyRgb[1];out[i+2]=emptyRgb[2];out[i+3]=255*a*emptyAlphaScale;}
  }
 }
 return out;
}
// chud_simple.hlsl pc path (H3EK tags\shaders\chud_simple_hlsl): colour = A x G + B x (1 - G), blended to D by scalar A
// (flash, 0 here), plus C x bitmap B; alpha = bitmap A (x scalar F, 1 here). The widget's colors[0..2] name outputs A..C:
// a skin colour, or LocalA, the widget's local colour (black in every scope widget). The laser's number_field bitmap is
// a black plate (G 0.13), so it shows near black with the highlight colour only faintly, as MCC draws it.
const SKIN_OUTPUT={HighlightForeground:'highlight',PrimaryBackground:'primaryBackground',SecondaryBackground:'secondaryBackground',WarningFlash:'flash',
 CrosshairNormal:'crosshairNormal',CrosshairEnemy:'crosshairEnemy',CrosshairFriendly:'crosshairFriendly'};
export function chudSimpleOutputs(widget,skin){
 return [0,1,2].map(n=>{const name=widget.colors?.[n];if(name==='LocalA'){const c=widget.localColors?.[0];return c?[c.Red,c.Green,c.Blue].map(v=>v*255):null;}
  const value=skin?.[SKIN_OUTPUT[name]];return Array.isArray(value)&&value.length>=3?value:null;});
}
export function chudSimplePixels(source,width,height,[a,b,c],out=new Uint8ClampedArray(width*height*4)){
 for(let i=0;i<width*height*4;i+=4){const g=source[i+1]/255,h=source[i+2]/255;
  for(let k=0;k<3;k++)out[i+k]=chudDisplayChannel((a[k]*g+b[k]*(1-g)+c[k]*h)/255);out[i+3]=source[i+3];}
 return out;
}
// Share the camera's accepted-state carrier; recorded view controls only gate
// first-person rendering and are deliberately not accepted by this adapter.
export function scopeZoomFromNativeState(state){
 if(!state||!['accepted-native-state','review-control'].includes(state.provenance)||!Number.isInteger(state.level)||!Number.isInteger(state.definition?.levels))return null;
 const supported=state.definition.levels>0,active=supported&&state.level>=0&&state.level<state.definition.levels;
 return {active,level:active?state.level+1:0,source:state.provenance==='accepted-native-state'?'recorded':'inspection',supported,...(Number.isFinite(state.hudElapsedMs)&&state.hudElapsedMs>=0?{hudElapsedMs:state.hudElapsedMs}:{})};
}
export class ScopeHud{
 constructor(stage=null,before=null){if(stage){this.layer=document.createElement('canvas');this.layer.hidden=true;this.layer.style.cssText='position:absolute;inset:0;pointer-events:none';stage.insertBefore(this.layer,before);this.layerProjection=window.HaloHudProjection.create(this.layer);}}
 hide(){if(this.layer)this.layer.hidden=true;}
 sceneEffects(weaponId,zoom){
  if(!this.active(weaponId,zoom))return [];
  return this.profile.weapons[weaponId].widgets.filter(w=>w.shader==='DistortionAndBlur'&&(w.zoomFlags&(1<<zoom.level))&&w.withheldReasons.every(r=>r==='dynamic shader/input')).map(w=>({name:w.name,shader:'chud_turbulence',asset:this.profile.assets[w.bitmap]?.file,placement:w.placement,flags:w.flags,rendered:false}));
 }
 animationAt(name,elapsedMs){
  const a=this.profile.animations?.[name];if(!a||!Number.isFinite(elapsedMs)||elapsedMs<0)return null;
  const t=Math.min(1,elapsedMs/a.RuntimePeriodMsec),position=a.Position[0],alpha=a.Alpha[0],f=globalThis.HaloNativeFunctions;
  const blend=f.evaluateTagProperty({Function:position.Function},[t]),opacity=f.evaluateTagProperty({Function:alpha.DefaultFunction},[t]);
  return {depth:position.Keyframes[0].Position.Z+(position.Keyframes[1].Position.Z-position.Keyframes[0].Position.Z)*blend,alpha:alpha.Keyframes[0].ScalarValue+(alpha.Keyframes[1].ScalarValue-alpha.Keyframes[0].ScalarValue)*opacity};
 }
 active(weaponId,zoom){return zoom?.active===true&&zoom.supported===true&&['recorded','recorded-playback','inspection'].includes(zoom.source)&&[1,2].includes(zoom.level)&&!!this.profile?.weapons[weaponId]?.widgets.some(w=>w.supported&&w.flags.includes('ExtendBorder')&&(w.zoomFlags&(1<<zoom.level))&&(!w.animation||Number.isFinite(zoom.hudElapsedMs)&&zoom.hudElapsedMs>=0));}
 async load(){
  this.profile=await fetch('assets/scope-hud.json').then(r=>{if(!r.ok)throw Error('Scope HUD unavailable');return r.json();});this.images={};this.tintedImages={};this.rawImages={};this.rawPixels={};this.meterCanvases={};
  await Promise.all(Object.entries(this.profile.assets).map(async([id,a])=>{const image=new Image();image.src='assets/'+a.file;await imageLoaded(image);
   // Simple CHUD's alpha is bitmap A, independent of local color alpha.
   // These scope widgets select black LocalA for all three colors.
   const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');x.drawImage(image,0,0);x.globalCompositeOperation='source-in';x.fillStyle='#000';x.fillRect(0,0,c.width,c.height);this.images[id]=c;
   const cyan=document.createElement('canvas');cyan.width=image.width;cyan.height=image.height;const y=cyan.getContext('2d');y.drawImage(image,0,0);y.globalCompositeOperation='source-in';y.fillStyle='#9bdcff';y.fillRect(0,0,cyan.width,cyan.height);this.tintedImages[id]=cyan;this.rawImages[id]=image;
   const raw=document.createElement('canvas');raw.width=image.width;raw.height=image.height;const z=raw.getContext('2d',{willReadFrequently:true});z.drawImage(image,0,0);this.rawPixels[id]=z.getImageData(0,0,raw.width,raw.height);
  }));
 }
 // The meter bitmap is shader data (G ramp, half alpha); this is the shaded result for one amount.
 meterCanvas(w,meter,fraction,skin){
  const source=this.rawPixels[w.bitmap],amount=Math.round(fraction*source.width*4)/(source.width*4)*meter.max,key=[amount,skin[meter.primary],skin[meter.secondary],skin[meter.empty]].join('|');
  // One canvas per widget AND value (12-08), a few kept: with one canvas per widget the main view and a zoomed multi-view tile
  // with another amount repainted the same host texture in turn (each showed the other's value between its packets, and every
  // presentation paid two repaints and uploads).
  const slots=this.meterSlots??=new Map(),slot=w.name+'@'+key,hit=slots.get(slot);
  if(hit){slots.delete(slot);slots.set(slot,hit);return hit;}
  let reuse=null;if(slots.size>=12){const oldest=slots.keys().next().value;reuse=slots.get(oldest);slots.delete(oldest);}
  const cached=reuse?{canvas:reuse}:null;
  const canvas=cached?.canvas||document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;slots.set(slot,canvas);
  const x=canvas.getContext('2d'),pixels=x.createImageData(source.width,source.height);
  chudMeterGradientPixels(source.data,source.width,source.height,{amount,gradientWidth:meter.gradientWidth??amount,gradientAlphaScale:meter.gradientAlphaScale,emptyAlphaScale:meter.emptyAlphaScale,max:meter.max,primary:skin[meter.primary],secondary:skin[meter.secondary],empty:skin[meter.empty]},pixels.data);
  x.putImageData(pixels,0,0);canvas.chudVersion=(canvas.chudVersion|0)+1;this.meterCanvases[w.name]={key,canvas};return canvas;
 }
 // A chud_simple widget shaded with its colour outputs; null while a skin colour is unresolved.
 simpleCanvas(w,skin){
  const outputs=chudSimpleOutputs(w,skin),source=this.rawPixels[w.bitmap];if(!source||outputs.some(o=>!o))return null;
  const key=w.bitmap+'|'+outputs.map(o=>o.slice(0,3).join(',')).join('|'),cache=this.simpleCanvases??=new Map(),hit=cache.get(key);if(hit)return hit;
  const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
  const x=canvas.getContext('2d'),pixels=x.createImageData(source.width,source.height);chudSimplePixels(source.data,source.width,source.height,outputs,pixels.data);
  x.putImageData(pixels,0,0);cache.set(key,canvas);return canvas;
 }
 // heat: the held weapon's WeaponHeatFraction, the charge_meter's tag input (spartan_laser.chud_definition). It is not the
 // trigger's charge: MCC leaves the meter empty while charging and fills it at the discharge (heat 1.000 for the burst,
 // then -0.4/s), Longshore 95A5D8E6 1650 / 4866 / 5160 empty, 5172 / 11618 full. Unknown heat draws it empty.
 draw(ctx,weaponId,zoom,viewport=null,laserCharge=null,ammo=null,skin=null,heat=null){
  this.hide();const baseContext=ctx;
  const weapon=this.profile?.weapons[weaponId];
  if(!this.active(weaponId,zoom))return {visible:false};
  const drawn=[],withheld=[];
  for(const w of weapon.widgets){
   if(!(w.zoomFlags&(1<<zoom.level)))continue;
   const laser=weaponId==='spartan-laser',laserLayer=laser&&['outer_crosshair','meter_backgrounds','battery_meter','charge_meter','zoom_protratction','number_field'].includes(w.name);
   if(!laserLayer&&(!w.supported||w.colors.some(c=>c!=='LocalA')||w.localColors[0].Red||w.localColors[0].Green||w.localColors[0].Blue)){withheld.push(w.name);continue;}
   const meter=laserLayer&&w.shader==='MeterGradient'?LASER_METERS[w.name]:null;
   if(laserLayer&&w.shader==='MeterGradient'&&!(meter&&skin?.[meter.primary]&&skin[meter.secondary]&&skin[meter.empty]&&this.rawPixels[w.bitmap])){withheld.push(w.name);continue;}
   let animation=null;ctx=baseContext;
   // In the CHUD pass the animated depth rides on the recorded quads (chud VS depth term);
   // otherwise it needs its own projected canvas layer.
   const recorded=typeof baseContext.beginLayer==='function';
   if(w.animation&&!laserLayer){animation=this.animationAt(w.animation,zoom.hudElapsedMs);if(!animation||!(recorded||this.layerProjection)||!viewport){withheld.push(w.name);continue;}
    if(recorded)ctx=baseContext.beginLayer({depth:animation.depth});
    else{this.layer.hidden=false;ctx=this.layerProjection.begin(viewport.width,viewport.height,viewport.dpr,true,animation.depth);}
    ctx.globalAlpha=animation.alpha;
   }
   const meterFraction=!meter?0:w.name==='battery_meter'?Math.max(0,Math.min(1,(ammo?.loaded??0)/(ammo?.capacity||100))):Math.max(0,Math.min(1,Number.isFinite(heat)?heat:0));
   // Laser simple layers: the chud_simple shading (simpleCanvas); the flat cyan tint only while the skin is unresolved.
   const image=meter?this.meterCanvas(w,meter,meterFraction,skin):laserLayer?(w.shader==='Simple'&&this.simpleCanvas(w,skin)||this.tintedImages[w.bitmap]):this.images[w.bitmap],a=this.profile.assets[w.bitmap],s=a.sequences[w.sequence]||{Left:0,Top:0,Right:1,Bottom:1},p=w.placement;
   const sx=s.Left*image.width,sy=s.Top*image.height,sw=(s.Right-s.Left)*image.width,sh=(s.Bottom-s.Top)*image.height;
   const width=sw*p.Scale.X,height=sh*p.Scale.Y,left=p.Offset.X-(p.Origin.X+1)*width/2,top=p.Offset.Y-(p.Origin.Y+1)*height/2;
   const mx=w.flags.includes('MirrorHorizontally')?[1,-1]:[1],my=w.flags.includes('MirrorVertically')?[1,-1]:[1];
   for(const fx of mx)for(const fy of my){ctx.save();ctx.translate(640,360);ctx.scale(fx,fy);
    // Widget rotation turns about the placement origin (the anchor offset): -90 degrees stands each
    // bar up inside its meter_backgrounds outline, empty end (u = 0) at the bottom.
    // zoom_protratction's active animation ui\chud\animations\laser_zoom_level turns it 0 -> -90 degrees over 180 ms
    // from the zoom (then holds): the arc settles top-left, as MCC shows (Longshore 95A5D8E6 1650 / 4866).
    const turn=meter?meter.rotationDegrees:laser&&w.name==='zoom_protratction'?-90*(Number.isFinite(zoom.hudElapsedMs)?Math.max(0,Math.min(1,zoom.hudElapsedMs/180)):1):0;
    if(turn){ctx.translate(p.Offset.X,p.Offset.Y);ctx.rotate(turn*Math.PI/180);ctx.translate(-p.Offset.X,-p.Offset.Y);}
    ctx.translate(left,top);ctx.scale(Math.sign(width),Math.sign(height));
    // 1409A3DA0 takes its "extend border" path (flag 0x4) instead of the 2-texel border.
    const extend=w.flags.includes('ExtendBorder'),primitive=ctx.chudPrimitive;if(extend)ctx.chudPrimitive='raw';
    if(extend){
     // tag_test 1409A3EC8..1409A3F20 (widget flag 0x4): ONE quad per mirrored quadrant. Its
     // size is 0.75 x the CHUD screen (1413CE83C) divided by the widget scale, i.e. 960 x 540
     // virtual pixels after scaling, and u1/v1 grow by the same factor, so the texture
     // coordinates run past the bitmap with no 2-texel border; address mode 3 ([rsi+30h])
     // holds the edge texel. The CHUD pass samples with a transparent border, so the
     // clamp is spelled out: texel centres bound the bitmap span and the first and last
     // texel columns/rows fill the rest. Stitched 1-texel strips faded to the border
     // instead (light seams on the mirror axes and at the bitmap edge, a paler surround).
     const W=Math.abs(width),H=Math.abs(height),kx=W/sw,ky=H/sh,e=1/1024;
     const spans=(s,n,k,extent)=>[[s+.5-e/2,e,0,.5*k],[s+.5,n-1,.5*k,(n-1)*k],[s+n-.5-e/2,e,(n-.5)*k,extent-(n-.5)*k]].filter(v=>v[3]>0);
     for(const [u,uw,x0,xw]of spans(sx,sw,kx,Math.max(W,960)))for(const [v,vh,y0,yh]of spans(sy,sh,ky,Math.max(H,540)))ctx.drawImage(image,u,v,uw,vh,x0,y0,xw,yh);
    }else ctx.drawImage(image,sx,sy,sw,sh,0,0,Math.abs(width),Math.abs(height));
    ctx.chudPrimitive=primitive;
    ctx.restore();
   }
   drawn.push(w.name);
   if(animation){ctx.globalAlpha=1;if(recorded)ctx.endLayer();else this.layerProjection.end();}
  }
  return {visible:drawn.length>0,level:zoom.level,source:zoom.source,drawn,withheld,sceneEffects:this.sceneEffects(weaponId,zoom)};
 }
}
