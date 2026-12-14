import {imageLoaded} from './image-loaded.js';
// Halo 3 ui\halox\scoreboard screen, drawn from installed MCC layout data
// (slice/assets/native-scoreboard-screen.json) over the 3D view.
//
// Item visibility follows tag_test 14098AE80: player rows show base_color,
// name, score (+place without teams) and player_emblem, or the dead bitmap
// instead while the row's dead value is set (14098B1B8..14098B1E7); team rows
// show team_bar bitmap/text, score and place. ring_of_light,
// connectivity_rating and observer are hidden (no voice or session data in
// films). Tints follow 14098B320/140978060. No list item has focus in theater,
// so the row hilites hold standard_list_bitmaps' ambient-unfocused color
// (invisible); the screen title is "game" (14098A2F2..14098A36B).
// Output: user_interface_render draws into the sRGB display target with
// gamma2 off, so linear shader output is sRGB-encoded (chudDisplayChannel); with the
// CHUD pass (chud-pass.js) it also blends linearly, after the CHUD and before the flash.
// Not yet reproduced: text drop shadows (text widget flags bit 15 "single drop shadow" /
// bit 16 "no drop shadow", tag_test flag table; wigl "shadow color" 0.5,0,0,0; the
// renderer's shadow offsets are untraced) and the session-dependent message text.
import {chudDisplayChannel} from './chud-simple.mjs';
import {composeUiEmblem} from './mcc-emblems.js';
import {ChudRecorder,chudCompositor} from './chud-pass.js';

const tintColor=(layout,kind,tint)=>{
 const list=layout.tints[kind+(tint.table==='team'?'Team':'Player')];
 // 140978060: out-of-range indices keep the default white tint (14159FF78).
 const argb=Number.isInteger(tint.index)&&tint.index>=0&&tint.index<list.length?list[tint.index]:[1,1,1,1];
 return argb;
};
const srgbDecode=c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
// fade_in_250: keyframed ARGB, default transition function 0 (linear).
function fadeAlpha(fade,ms){
 const k=fade.keyframes;if(!Number.isFinite(ms)||ms>=k.at(-1).ms)return k.at(-1).argb[0];
 for(let i=1;i<k.length;i++)if(ms<=k[i].ms){const a=k[i-1],b=k[i],t=(ms-a.ms)/Math.max(1,b.ms-a.ms);return a.argb[0]+(b.argb[0]-a.argb[0])*t;}
 return k[0].argb[0];
}
const loadImage=async file=>{const image=new Image();image.src='assets/'+file;await imageLoaded(image);return image;};
export class NativeScoreboardScreen{
 constructor(stage){
  this.stage=stage;this.canvas=document.createElement('canvas');this.canvas.id='native-scoreboard';
  this.canvas.setAttribute('aria-hidden','true');this.canvas.hidden=true;
  Object.assign(this.canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none',zIndex:'6'});
  stage.append(this.canvas);this.canvasContext=this.ctx=this.canvas.getContext('2d');this.images={};this.tinted=new Map();this.emblems=new Map();this.emblemAtlas=null;this.mcc=null;
  // user_interface_render runs after chud_draw_screen in the same sRGB pass (chud-pass.js);
  // UI quads are planar and untessellated, in the stage's device pixels.
  this.recorder=new ChudRecorder({mode:'screen'});this.uiLayer={name:'ui-scoreboard',order:30,kind:'quads',mode:'screen',recorder:this.recorder,visible:false,screenSize:null};
  chudCompositor().setLayer('ui-scoreboard',this.uiLayer);
 }
 async load(sourceMapHash){
  const response=await fetch('assets/native-scoreboard-screen.json');if(!response.ok)throw Error('Native scoreboard screen missing');
  this.layout=await response.json();
  if(this.layout.schema!=='halo3-native-scoreboard-screen/v2')throw Error('Unexpected native scoreboard screen schema');
  const emblemResponse=await fetch('assets/recorded-scoreboard-emblems.json');
  if(!emblemResponse.ok)throw Error('Recorded scoreboard emblem sources missing');
  const index=await emblemResponse.json();
  if(index.schema!=='halo3-recorded-scoreboard-emblems/v1')throw Error('Unexpected recorded scoreboard emblem schema');
  const route=index.maps[sourceMapHash??this.layout.mccSource?.mapSha256],profile=index.profiles[route?.profile];
  this.emblemAtlas=null;this.emblems.clear();
  if(profile){
   const image=await loadImage(profile.file),c=document.createElement('canvas');
   c.width=profile.width*profile.columns;c.height=profile.height*profile.rows;
   if(image.width!==c.width||image.height!==c.height)throw Error('Recorded emblem atlas dimensions changed');
   const x=c.getContext('2d');x.drawImage(image,0,0);
   this.emblemAtlas={...profile,pixels:x.getImageData(0,0,c.width,c.height).data};
  }
  await Promise.all(Object.entries(this.layout.bitmaps).map(async([tag,b])=>{
   this.images[tag]=await Promise.all(b.images.map(async i=>{
    const image=await loadImage(i.file);
    if(image.width!==i.width||image.height!==i.height)throw Error('Scoreboard bitmap dimensions changed');
    return {image,view:i.view};
   }));
  }));
  this.font=window.HaloScoreboardBodyFont||(window.HaloHost||window.parent)?.HaloScoreboardBodyFont;
  if(!this.font)throw Error('Scoreboard body font missing');
  const glyphs=new Image();glyphs.src=this.font.atlas;await imageLoaded(glyphs);this.atlas=glyphs;
  this.kerning=new Map(this.font.kerning.map(([a,b,x])=>[a+':'+b,x]));
 }
 // c_gui_bitmap_widget sprite lookup (tag_test 140A011A0): without sequences
 // the frame is the bitmap index; an index past the group draws nothing.
 sprite(widget){
  const group=this.layout.bitmaps[widget.bitmap];
  if(!group||group.sequences)return null;
  return this.images[widget.bitmap]?.[widget.frame]??null;
 }
 bitmap(widget,argb){
  const key=widget.bitmap+'|'+widget.frame+'|'+argb.join(',');let c=this.tinted.get(key);if(c)return c;
  const sprite=this.sprite(widget);if(!sprite)return null;
  const {image,view}=sprite;c=document.createElement('canvas');c.width=image.width;c.height=image.height;
  const x=c.getContext('2d');x.drawImage(image,0,0);const px=x.getImageData(0,0,c.width,c.height),d=px.data;
  const texel=view==='srgb'?v=>srgbDecode(v/255):v=>v/255;
  for(let i=0;i<d.length;i+=4){
   d[i]=chudDisplayChannel(texel(d[i])*argb[1]);d[i+1]=chudDisplayChannel(texel(d[i+1])*argb[2]);
   d[i+2]=chudDisplayChannel(texel(d[i+2])*argb[3]);d[i+3]*=argb[0];
  }
  x.putImageData(px,0,0);
  // GUI bitmap widgets sample with clamped addressing: MCC's rows (352x1 player_ui / scoreboard_ui) and title bar (1x1
  // black_25) are uniform from edge to edge (Capture recordings, end-of-game board). The CHUD pass and the host HUD draw
  // sample a source against one transparent texel of padding (border addressing), which fades a stretched 1-texel source
  // to half alpha at its edges. The copy therefore carries its own edge texels one texel out on every side and is drawn
  // from the inner rectangle (drawBitmap), so the filter meets the edge colour instead of the padding.
  const p=document.createElement('canvas'),w=c.width,h=c.height;p.width=w+2;p.height=h+2;const q=p.getContext('2d');q.imageSmoothingEnabled=false;
  q.drawImage(c,1,1);
  q.drawImage(c,0,0,w,1,1,0,w,1);q.drawImage(c,0,h-1,w,1,1,h+1,w,1);q.drawImage(c,0,0,1,h,0,1,1,h);q.drawImage(c,w-1,0,1,h,w+1,1,1,h);
  q.drawImage(c,0,0,1,1,0,0,1,1);q.drawImage(c,w-1,0,1,1,w+1,0,1,1);q.drawImage(c,0,h-1,1,1,0,h+1,1,1);q.drawImage(c,w-1,h-1,1,1,w+1,h+1,1,1);
  p.sourceWidth=w;p.sourceHeight=h;
  if(this.tinted.size>256)this.tinted.clear();this.tinted.set(key,p);return p;
 }
 measure(text){
  const f=this.font,unit=1/f.fontScale;let pen=0,prev=null;
  for(const ch of text){const code=ch.codePointAt(0),g=f.glyphs[code]||f.glyphs[63];if(prev!==null)pen+=(this.kerning.get(prev+':'+code)||0)*unit;pen+=g.advance*unit;prev=code;}
  return pen;
 }
 // Text sits on the widget's top edge (glyph ascent from the top bound);
 // horizontal placement follows the widget's justification flags.
 text(widget,text,argb,alpha,ox,oy){
  if(!text)return;
  const f=this.font,unit=1/f.fontScale,b=widget.bounds,width=this.measure(text);
  const left=widget.flags.includes('left justify')?b.left:widget.flags.includes('right justify')?b.right-width:(b.left+b.right-width)/2;
  const tinted=this.glyphs(argb);let pen=ox+left,prev=null;const x=this.ctx;x.globalAlpha=alpha;
  for(const ch of text){
   const code=ch.codePointAt(0),g=f.glyphs[code]||f.glyphs[63];
   if(prev!==null)pen+=(this.kerning.get(prev+':'+code)||0)*unit;
   if(g.w&&g.h)x.drawImage(tinted,g.x,g.y,g.w,g.h,pen+g.originX*unit,oy+b.top+(f.ascent-g.originY)*unit,g.w*unit,g.h*unit);
   pen+=g.advance*unit;prev=code;
  }
  x.globalAlpha=1;
 }
 glyphs(argb){
  const key='font|'+argb.join(',');let c=this.tinted.get(key);if(c)return c;
  c=document.createElement('canvas');c.width=this.atlas.width;c.height=this.atlas.height;const x=c.getContext('2d');
  const [a,r,g,b]=argb;
  x.drawImage(this.atlas,0,0);x.globalCompositeOperation='source-in';
  x.fillStyle=`rgba(${Math.round(chudDisplayChannel(r))},${Math.round(chudDisplayChannel(g))},${Math.round(chudDisplayChannel(b))},${a})`;x.fillRect(0,0,c.width,c.height);
  // The native HUD stream (native-view-hud.js) draws the untinted atlas with this colour instead of sending the copy.
  c.chudTint={source:this.atlas,color:x.fillStyle};
  this.tinted.set(key,c);return c;
 }
 drawBitmap(widget,argb,alpha,ox,oy){
  const b=widget.bounds,image=alpha>0&&this.bitmap(widget,argb);if(!image)return;
  // "scale to fit bounds": the selected bitmap stretches over the bounds;
  // otherwise it keeps its own size at the top-left corner (dead: 26x26).
  const fit=widget.flags.includes('scale to fit bounds');
  const sw=image.sourceWidth,sh=image.sourceHeight;
  this.ctx.globalAlpha=alpha;this.ctx.drawImage(image,1,1,sw,sh,ox+b.left,oy+b.top,fit?b.right-b.left:sw,fit?b.bottom-b.top:sh);this.ctx.globalAlpha=1;
 }
 // MCC host records by film identifier (preview.js loadMccEmblems), the same entries the
 // shoulder decals use.
 setMccEmblems(entries){this.mcc=entries??null;this.emblems.clear();}
 // MCC slot 72 (1401E6A70 -> 140330C10) draws the GUI emblem from the host's record for the
 // player's XUID (mcc-emblems.js composeUiEmblem); the newest local carnage report holding
 // that XUID is the closest local copy, as for the shoulder decals.
 emblem(fields,rect,fade,id=null){
  const host=id==null?null:this.mcc?.get(id);
  // Viewer rule (user, 2026-12-02): no emblem is drawn for a player whose MCC record is unknown.
  if(host?.status!=='mcc-record')return {status:'mcc-host-no-record',reason:host?.reason??'mcc-host-data-unavailable'};
  const state={status:'mcc-host-record',key:`mcc:${id}:${host.reportModifiedUtc}`};
  const alpha=Math.round(Math.max(0,Math.min(1,fade))*255)/255;
  const key=[state.key,rect.x0,rect.y0,rect.x1,rect.y1].map(v=>typeof v==='number'?v.toFixed(3):v).join('|')+'|'+alpha;
  let c=this.emblems.get(key);
  if(!c){
   const ui=composeUiEmblem(host.uiMasks,host.record.colors,rect,alpha);
   c=document.createElement('canvas');c.width=Math.max(1,ui.width);c.height=Math.max(1,ui.height);c.left=ui.left;c.top=ui.top;
   const x=c.getContext('2d'),out=x.createImageData(c.width,c.height),d=out.data;
   for(let i=0;i<ui.width*ui.height;i++){
    for(let k=0;k<3;k++)d[i*4+k]=chudDisplayChannel(ui.pixels[i*4+k]);
    d[i*4+3]=Math.round(ui.pixels[i*4+3]*255);
   }
   x.putImageData(out,0,0);if(this.emblems.size>128)this.emblems.clear();this.emblems.set(key,c);
  }
  return {status:state.status,canvas:c};
 }
 animated(widget,elapsedMs){
  const held=widget.animation?this.layout.unfocusedAlpha?.[widget.animation]:undefined;
  if(Number.isFinite(held))return held;
  const to=widget.animation&&this.layout.fadeCollections[widget.animation];
  return to?fadeAlpha(this.layout.fade,elapsedMs):1;
 }
 draw(model){
  const c=this.canvas,visible=!!(model?.visible&&this.layout&&this.font),pass=chudCompositor().active();
  this.uiLayer.visible=false;this.ctx=pass?this.recorder:this.canvasContext;
  c.hidden=pass||!visible;if(!visible)return {visible:false,reason:model?.reason??'not-loaded'};
  const rect=this.stage.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
  const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
  if(pass){this.recorder.reset();this.uiLayer.screenSize=[w,h];}
  else if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
  const x=this.ctx;x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,w,h);
  // Preserve MCC's 16:9 UI proportions when the Viewer stage is wider.
  // A separate X stretch distorts text, emblems and the scoreboard columns.
  // MCC at 16:9 scales the screen by height / 640: Capture recordings at 1920x1080 show a 47.25 px row pitch (28 units),
  // not the 46.67 px of a 1152-unit width fit. A stage narrower than 16:9 still fits its width.
  const scale=Math.min(w/(640*16/9),h/640),offsetX=(w-1152*scale)/2,offsetY=(h-640*scale)/2;
  x.setTransform(scale,0,0,scale,offsetX,offsetY);
  const L=this.layout,screen=L.screen.bounds,sx=576+screen.left,sy=320+screen.top;
  const group=L.screen.groups.find(g=>g.name===model.group),skin=L.skins[model.group],ms=model.elapsedMs;
  const gx=sx+group.bounds.left,gy=sy+group.bounds.top,white=[1,1,1,1];
  for(const b of group.bitmaps)this.drawBitmap(b,white,this.animated(b,ms),gx,gy);
  for(const t of group.texts)this.text(t,L.strings[t.value]??'',white,this.animated(t,ms),gx,gy);
  // Base group title; its message text is session-dependent and not reproduced.
  const title=L.screen.groups.find(g=>g.name==='')?.texts.find(t=>t.name==='title');
  // Base group message: the game-over state string (native-scoreboard.js result), on the widget's own bounds and fade.
  const message=L.screen.groups.find(g=>g.name==='')?.texts.find(t=>t.name==='message'),outcome=model.result,M=L.strings.messages;
  if(message&&outcome&&M){
   const value=outcome.kind==='tie'?M.tied:outcome.kind==='team'?M.wonTeam.replace('#winning_team',L.strings.teams[outcome.team]??''):M.wonFfa.replace('#winning_player',outcome.name??'');
   this.text(message,value,white,this.animated(message,ms),sx,sy);
  }
  // The board the engine opens out of round is titled "Players" in MCC film playback (Capture recordings, game end);
  // strings.title ("Players (Film)") stays for the respawn-time board, for which no MCC frame has been compared.
  if(title)this.text(title,(model.trigger==='respawn'?L.strings.title:L.strings.game??L.strings.title)??'',white,this.animated(title,ms),sx,sy);
  const list=group.list,lx=gx+list.bounds.left,ly=gy+list.bounds.top,byName=Object.fromEntries([...skin.texts,...skin.bitmaps].map(w=>[w.kind+':'+w.name,w]));
  const drawn=[];
  model.rows.slice(0,list.itemTops.length).forEach((row,i)=>{
   const ox=lx,oy=ly+list.itemTops[i],team=row.type==='team';
   const textTint=tintColor(L,'text',row.tint),bitmapTint=tintColor(L,'bitmap',row.tint);
   const show=(kind,name,argb,value)=>{const w=byName[kind+':'+name];if(!w)return;const a=this.animated(w,ms);if(kind==='bitmap')this.drawBitmap(w,argb,a,ox,oy);else this.text(w,value,argb,a,ox,oy);};
   if(team)show('bitmap','team_bar',tintColor(L,'bitmap',{table:'team',index:row.team}));else show('bitmap','base_color',bitmapTint);
   show('bitmap','top_hilite',white);show('bitmap','bottom_hilite',white);
   let emblem=null;
   // The dead bitmap keeps its own colors (red in blue rows on the native Icebox frame).
   if(!team&&row.dead){show('bitmap','dead',white);emblem='dead';}
   else if(!team){
    const widget=byName['bitmap:player_emblem'],b=widget.bounds;
    const e=this.emblem(row.emblemFields,{x0:(ox+b.left)*scale+offsetX,y0:(oy+b.top)*scale+offsetY,x1:(ox+b.right)*scale+offsetX,y1:(oy+b.bottom)*scale+offsetY},this.animated(widget,ms),row.id);emblem=e.status;
    if(e.canvas){x.save();x.setTransform(1,0,0,1,0,0);x.drawImage(e.canvas,e.canvas.left,e.canvas.top);x.restore();}
   }
   if(team)show('text','team_bar',textTint,L.strings.teams[row.team]??'');
   else{show('text','name',textTint,row.name);show('text','service_tag',textTint,row.serviceTag);}
   if(row.placeVisible)show('text','place',textTint,L.strings.places[row.placeIndex]??'');
   show('text','score',textTint,String(row.score));
   if(model.group==='round_score')show('text','round_score',textTint,String(row.roundScore));
   drawn.push({type:row.type,team:row.team??null,id:row.id??null,top:oy,emblem,dead:!!row.dead});
  });
  x.setTransform(1,0,0,1,0,0);
  if(pass)this.uiLayer.visible=true;
  return {visible:true,group:model.group,rows:drawn,elapsedMs:ms,chudPass:pass};
 }
}
