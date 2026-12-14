import {imageLoaded} from './image-loaded.js';
// Theater nameplate bar: ui\halox\director\observer_camera_list_screen (scn3; screen name
// string id 0x800E3, MCCTheaterCapture native/NativeHud.cpp kScreenName) with list
// "camera_list" and skin ui\halox\director\observer_camera_list_screen (skn3).
//
// Native layout (H3EK tags, "bounds 720p" = field "bounds 720p&bounds 16x9 (1152x640)"):
//   screen bounds (-320,-576,320,576) = the whole 1152x640 GUI space
//   list camera_list: top 561, left 462 (rows 0, "list wraps", one item = focused entry)
//   skin widgets (top,left,bottom,right) relative to the item, by render depth bias:
//     83 background  black_25 (0,0,26,228)   a8 = 0xBF          alpha blend
//     83 top_line    white_90 (-2,0,0,228)   BGRA FE FE FE 1A   alpha blend
//     83 bottom_line white_90 (26,0,28,228)  BGRA FE FE FE 1A   alpha blend
//     85 base_color  white_25 (0,0,26,26)    BGRA FE FE FE BF   tinted (below)
//     87 player_emblem (2,2,24,24)           NOT drawn: no native frame shows it (findings B1)
//     90 name  text  (2,28,32,228) body text, left justify, value "name" (player +0xD0)
//     90 dpad_arrows (2,210,32,234) string dpad_key = U+E083 + " Change Camera" (clipped to the
//        bounds natively, only the icon shows). U+E083 is an MCC host icon (NativeFonts.cpp:
//        0xE000..0xE2FF "icons come from the game" via host.font_set_icon); its pixels are not
//        extracted, so it is reported as missing instead of drawn.
//   Bitmap texels: tool.exe export-bitmap-tga of ui\halox\common\common_bitmaps\{black_25,
//   white_25,white_90} (1x1, linear curve).
// GUI -> window: tag_test 140996C80 builds the widget quad and multiplies every x by
//   window width / 1152 (constant 1410BFB44) and every y by window height / 640 (1410BFB40).
//   Native 1280x720 frames confirm: bar at x 514..767, y 629..662 (construct tick 613).
// Tint: tag_test 14099A0B0/14099A260 find list 0x800E5 "camera_list", walk its items and call
//   140978060(base_color widget, value, teamGame) with the datasource integer "team_color"
//   (0x80013, player +0xF0) when 14042BDF0 (team game) else "base_color" (0x8014A, player +0x79
//   = appearance color 0). 140978060 picks ui_shared_globals bitmap tint list team/player
//   (same tables as native-scoreboard-screen.json tints.bitmapTeam / tints.bitmapPlayer); an
//   out-of-range index keeps the white default (14159FF78). Text is not tinted (white).
// Output: user_interface_render draws into the sRGB display target (chudDisplayChannel).
// Known gaps (shared with native-scoreboard-screen.js): browser blending is sRGB not linear,
// and text vertical placement inside bounds is not traced (measured native baseline is
// ~3 px at 720p higher than the scoreboard's top+ascent rule).
import {chudDisplayChannel} from './chud-simple.mjs';

const GUI_W=1152,GUI_H=640,LIST={top:561,left:462};
const TEXEL={black_25:[0,0,0,0xbf/255],white_25:[254/255,254/255,254/255,0xbf/255],white_90:[254/255,254/255,254/255,0x1a/255]};
const SKIN=[
 {name:'background',depth:83,bitmap:'black_25',bounds:[0,0,26,228]},
 {name:'top_line',depth:83,bitmap:'white_90',bounds:[-2,0,0,228]},
 {name:'bottom_line',depth:83,bitmap:'white_90',bounds:[26,0,28,228]},
 {name:'base_color',depth:85,bitmap:'white_25',bounds:[0,0,26,26],tinted:true},
];
const NAME={bounds:[2,28,32,228]};
const WHITE=[1,1,1,1];

export class ObserverNameplate{
 constructor(stage){
  this.stage=stage;this.canvas=document.createElement('canvas');this.canvas.id='observer-nameplate';
  this.canvas.setAttribute('aria-hidden','true');this.canvas.hidden=true;
  Object.assign(this.canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none',zIndex:'5'});
  stage.append(this.canvas);this.ctx=this.canvasContext=this.canvas.getContext('2d');this.tints=null;this.font=null;this.atlas=null;
 }
 // tints: native-scoreboard-screen.json "tints" (ui_shared_globals, 140978060 tables).
 async load(tints){
  this.tints=tints;
  this.font=window.HaloScoreboardBodyFont||(window.HaloHost||window.parent)?.HaloScoreboardBodyFont;
  if(!this.font)throw Error('Nameplate body font missing');
  const glyphs=new Image();glyphs.src=this.font.atlas;await imageLoaded(glyphs);this.atlas=glyphs;
  this.kerning=new Map(this.font.kerning.map(([a,b,x])=>[a+':'+b,x]));
  const c=document.createElement('canvas');c.width=glyphs.width;c.height=glyphs.height;const x=c.getContext('2d');
  x.drawImage(glyphs,0,0);x.globalCompositeOperation='source-in';
  const v=Math.round(chudDisplayChannel(1));x.fillStyle=`rgb(${v},${v},${v})`;x.fillRect(0,0,c.width,c.height);this.whiteGlyphs=c;c.chudTint={source:glyphs,color:x.fillStyle};
 }
 tint(model){
  const list=model.teamsEnabled?this.tints?.bitmapTeam:this.tints?.bitmapPlayer,index=model.teamsEnabled?model.team:model.colorIndex;
  return Number.isInteger(index)&&index>=0&&index<(list?.length??0)?list[index]:WHITE;
 }
 rect(widget,argb,ox,oy){
  const [t,l,b,r]=widget.bounds,[tr,tg,tb,ta]=TEXEL[widget.bitmap];
  const rgb=[tr*argb[1],tg*argb[2],tb*argb[3]].map(c=>Math.round(chudDisplayChannel(c)));
  this.ctx.fillStyle=`rgba(${rgb[0]},${rgb[1]},${rgb[2]},${ta*argb[0]})`;
  this.ctx.fillRect(ox+l,oy+t,r-l,b-t);
 }
 text(text,ox,oy){
  const f=this.font,unit=1/f.fontScale,[t,l,b,r]=NAME.bounds,x=this.ctx;
  x.save();x.beginPath();x.rect(ox+l,oy+t,r-l,b-t);x.clip();
  let pen=ox+l,prev=null,missing=0;
  for(const ch of text){
   const code=ch.codePointAt(0),g=f.glyphs[code]||f.glyphs[63];if(!f.glyphs[code])missing++;
   if(prev!==null)pen+=(this.kerning.get(prev+':'+code)||0)*unit;
   if(g.w&&g.h)x.drawImage(this.whiteGlyphs,g.x,g.y,g.w,g.h,pen+g.originX*unit,oy+t+(f.ascent-g.originY)*unit,g.w*unit,g.h*unit);
   pen+=g.advance*unit;prev=code;
  }
  x.restore();return missing;
 }
 // model: {name, team, colorIndex, teamsEnabled} for the followed player, or null. With a recorder (native-only 3D view:
 // a 'screen' compositor layer in stage pixels, preview.js) the plate is recorded for the host and the canvas stays hidden.
 draw(model,recorder=null){
  const c=this.canvas,visible=!!(model?.name&&this.atlas&&this.tints);
  c.hidden=!visible||!!recorder;this.ctx=recorder??this.canvasContext;if(recorder)recorder.reset();
  if(!visible)return {visible:false,reason:model?'not-loaded':'no-followed-player'};
  const rect=this.stage.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
  const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
  if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
  const x=this.ctx;x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,w,h);
  // 140996C80: x * width/1152, y * height/640 (non-uniform when the window is not 1152:640).
  x.setTransform(w/GUI_W,0,0,h/GUI_H,0,0);
  const tint=this.tint(model);
  for(const widget of SKIN)this.rect(widget,widget.tinted?tint:WHITE,LIST.left,LIST.top);
  const missingGlyphs=this.text(model.name,LIST.left,LIST.top);
  x.setTransform(1,0,0,1,0,0);
  return {visible:true,tint,missingGlyphs,missing:['dpad_key-icon-U+E083','player_emblem-not-drawn-natively'],nativeImageParity:false,screenSize:[w,h],recorded:!!recorder};
 }
}
