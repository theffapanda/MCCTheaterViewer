import {imageLoaded} from './image-loaded.js';
// Installed font-package glyph pixels, bearings, advances and kerning.
// No browser font substitution or synthetic glyphs.
export class NativeHudText {
 constructor(data){
  if(data?.schema!=='halo3-native-hud-font/v1')throw Error('Native HUD font data required');
  this.data=data;this.kern=new Map(data.kerning.map(k=>[k.FirstCharacter+':'+k.SecondCharacter,k.Offset]));this.tints=new Map();
 }
 async load(){this.image=new Image();this.image.src=this.data.atlas;await imageLoaded(this.image);}
 // CHUD placement addresses the font's layout rectangle, not its baseline.
 // Origins -1, 0, +1 select the leading edge, center and trailing edge.
 placed(ctx,text,ax,ay,placement){
  const [dx,dy]=placement['origin offset'].split(',').map(Number),[ox,oy]=placement['widget origin'].split(',').map(Number),scale=Number(placement['widget scale'].split(',')[0])||1;
  const width=this.measure(text,scale),unit=scale/this.data.fontScale,height=(this.data.ascent+this.data.descent)*unit;
  const left=ax+dx-width*(ox+1)/2,top=ay+dy-height*(oy+1)/2;
  this.draw(ctx,text,left,top+this.data.ascent*unit,{scale});
  return {x:left,y:top,width,height};
 }
 measure(text,scale=1){
  let width=0,previous=null;const unit=scale/this.data.fontScale;
  for(const ch of String(text)){const code=ch.codePointAt(0),g=this.data.glyphs[code];if(!g)throw Error('Native HUD glyph unavailable: '+code);width+=g.advance*scale/(g.fontScale||this.data.fontScale)+(previous===null?0:this.kern.get(previous+':'+code)||0)*unit;previous=code;}
  return width;
 }
 draw(ctx,text,x,baseline,{scale=1,align='left',color=ctx.fillStyle}={}){
  text=String(text);const width=this.measure(text,scale),unit=scale/this.data.fontScale;
  let atlas=this.tints.get(color);if(!atlas){atlas=document.createElement('canvas');atlas.width=this.image.width;atlas.height=this.image.height;const c=atlas.getContext('2d');c.drawImage(this.image,0,0);c.globalCompositeOperation='source-in';c.fillStyle=color;c.fillRect(0,0,atlas.width,atlas.height);atlas.chudTint={source:this.image,color};this.tints.set(color,atlas);}
  let pen=x-(align==='right'?width:align==='center'?width/2:0),previous=null;
  // MCC RVA 0x20e34d reads bitmap_origin_x; 0x20e36b adds it to the pen.
  for(const ch of text){const code=ch.codePointAt(0),g=this.data.glyphs[code],glyphUnit=scale/(g.fontScale||this.data.fontScale);if(previous!==null)pen+=(this.kern.get(previous+':'+code)||0)*unit;ctx.drawImage(atlas,g.x,g.y,g.w,g.h,pen+g.originX*glyphUnit,baseline-g.originY*glyphUnit,g.w*glyphUnit,g.h*glyphUnit);pen+=g.advance*glyphUnit;previous=code;}
  return {width,font:this.data.font};
 }
}
