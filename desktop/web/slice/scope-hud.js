// Stateless CHUD scope composition. Accepted zoom state is supplied by mechanics.
import './native-particle-functions.js';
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
  this.profile=await fetch('assets/scope-hud.json').then(r=>{if(!r.ok)throw Error('Scope HUD unavailable');return r.json();});this.images={};this.tintedImages={};this.rawImages={};
  await Promise.all(Object.entries(this.profile.assets).map(async([id,a])=>{const image=new Image();image.src='assets/'+a.file;await image.decode();
   // Simple CHUD's alpha is bitmap A, independent of local color alpha.
   // These scope widgets select black LocalA for all three colors.
   const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');x.drawImage(image,0,0);x.globalCompositeOperation='source-in';x.fillStyle='#000';x.fillRect(0,0,c.width,c.height);this.images[id]=c;
   const cyan=document.createElement('canvas');cyan.width=image.width;cyan.height=image.height;const y=cyan.getContext('2d');y.drawImage(image,0,0);y.globalCompositeOperation='source-in';y.fillStyle='#9bdcff';y.fillRect(0,0,cyan.width,cyan.height);this.tintedImages[id]=cyan;this.rawImages[id]=image;
  }));
 }
 draw(ctx,weaponId,zoom,viewport=null,laserCharge=null,ammo=null){
  this.hide();const baseContext=ctx;
  const weapon=this.profile?.weapons[weaponId];
  if(!this.active(weaponId,zoom))return {visible:false};
  const drawn=[],withheld=[];
  for(const w of weapon.widgets){
   if(!(w.zoomFlags&(1<<zoom.level)))continue;
   const laser=weaponId==='spartan-laser',laserLayer=laser&&['outer_crosshair','meter_backgrounds','battery_meter','charge_meter','zoom_protratction','number_field'].includes(w.name);
   if(!laserLayer&&(!w.supported||w.colors.some(c=>c!=='LocalA')||w.localColors[0].Red||w.localColors[0].Green||w.localColors[0].Blue)){withheld.push(w.name);continue;}
   let animation=null;ctx=baseContext;
   // In the CHUD pass the animated depth rides on the recorded quads (chud VS depth term);
   // otherwise it needs its own projected canvas layer.
   const recorded=typeof baseContext.beginLayer==='function';
   if(w.animation&&!laserLayer){animation=this.animationAt(w.animation,zoom.hudElapsedMs);if(!animation||!(recorded||this.layerProjection)||!viewport){withheld.push(w.name);continue;}
    if(recorded)ctx=baseContext.beginLayer({depth:animation.depth});
    else{this.layer.hidden=false;ctx=this.layerProjection.begin(viewport.width,viewport.height,viewport.dpr,true,animation.depth);}
    ctx.globalAlpha=animation.alpha;
   }
   const image=laserLayer?(w.shader==='MeterGradient'?this.rawImages[w.bitmap]:this.tintedImages[w.bitmap]):this.images[w.bitmap],a=this.profile.assets[w.bitmap],s=a.sequences[w.sequence]||{Left:0,Top:0,Right:1,Bottom:1},p=w.placement;
   const sx=s.Left*image.width,sy=s.Top*image.height,sw=(s.Right-s.Left)*image.width,sh=(s.Bottom-s.Top)*image.height;
   const width=sw*p.Scale.X,height=sh*p.Scale.Y,left=p.Offset.X-(p.Origin.X+1)*width/2,top=p.Offset.Y-(p.Origin.Y+1)*height/2;
   const mx=w.flags.includes('MirrorHorizontally')?[1,-1]:[1],my=w.flags.includes('MirrorVertically')?[1,-1]:[1];
   for(const fx of mx)for(const fy of my){ctx.save();ctx.translate(640,360);ctx.scale(fx,fy);ctx.translate(left,top);ctx.scale(Math.sign(width),Math.sign(height));
    if(laserLayer&&w.shader==='MeterGradient'){
     const fraction=w.name==='battery_meter'?Math.max(0,Math.min(1,(ammo?.loaded??0)/(ammo?.capacity||100))):Math.max(0,Math.min(1,laserCharge?.fraction??0));
     ctx.beginPath();ctx.rect(0,Math.abs(height)*(1-fraction),Math.abs(width),Math.abs(height)*fraction);ctx.clip();
    }
    // 1409A3DA0 takes its "extend border" path (flag 0x4) instead of the 2-texel border.
    const extend=w.flags.includes('ExtendBorder'),primitive=ctx.chudPrimitive;if(extend)ctx.chudPrimitive='raw';
    ctx.drawImage(image,sx,sy,sw,sh,0,0,Math.abs(width),Math.abs(height));
    if(extend){
     // Clamp the outer source texels into the CHUD overscan region.
     ctx.drawImage(image,sx+sw-1,sy,1,sh,Math.abs(width),0,1408,Math.abs(height));
     ctx.drawImage(image,sx,sy+sh-1,sw,1,0,Math.abs(height),Math.abs(width),848);
     ctx.drawImage(image,sx+sw-1,sy+sh-1,1,1,Math.abs(width),Math.abs(height),1408,848);
    }
    ctx.chudPrimitive=primitive;
    ctx.restore();
   }
   drawn.push(w.name);
   if(animation){ctx.globalAlpha=1;if(recorded)ctx.endLayer();else this.layerProjection.end();}
  }
  return {visible:drawn.length>0,level:zoom.level,source:zoom.source,drawn,withheld,sceneEffects:this.sceneEffects(weaponId,zoom)};
 }
}
