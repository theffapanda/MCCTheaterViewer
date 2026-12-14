// Native 3D view, HUD stream (host NativeRenderer.cs DrawHud). In native-only mode (HaloPrototype.nativeView=true
// without nativeViewMirror) the browser draws nothing into its own frame; the CHUD compositor's layers
// (slice/chud-pass.js: recorded drawImage commands over bitmap sources) are turned into the same quads the
// browser's pass would draw and written into the host's shared buffer as one packet per presentation, which
// the host draws over its final composite with the pass's exact rules: an sRGB view of the display surface,
// premultiplied sources (one transparent texel of padding), ONE / INV_SRC_ALPHA, the chud vertex projection,
// and the screen flash as a full-screen blend.
//
// Packet (little-endian words at the HUD region of the shared buffer):
//  header 16 words: magic 'NVH1' 0x3148564E, version 1, width, height, layerCount, textureCount, runCount,
//   vertexFloats, texturesOffset, layersOffset, runsOffset, verticesOffset, textureBytes, totalBytes, 0, 0
//  textures: 8 words each: id, version, w, h, dataOffset, dataBytes, rowStart, rowCount; data = straight display-encoded
//   RGBA8 rows (top row first), as the browser hands texImage2D the source; the host premultiplies and pads. A source larger
//   than the packet's free space goes over as row ranges across packets (rowCount < h; the host assembles the rows and
//   creates the texture once every row has arrived): the 1024x2796 HUD font atlas is 11.45 MB against an 8 MiB slot.
//  layers: 16 words each: kind (0 quads, 1 flash, 2 damage blobs), mode (0 chud, 1 screen), screenW, screenH, blendMode,
//   colour r g b a, runStart, runCount, ldr (1 = drawn before postprocess, chud_draw_screen_LDR: the damage arrows layer), 0... A blobs layer (slice/directional-damage-blobs.js recordDamageBlobs): colour
//   words = ldrAlpha, microScale, 0, 0; one run whose source is the microtexture and whose 4 "vertices" hold the 16 blob
//   colour floats then the 16 data floats (the chud_directional_damage constants); the host draws both passes.
//  runs: 8 words each: textureId, firstVertex, vertexCount, sourceW, sourceH, tint (RGBA8 packed, r lowest), flags, 0
//   flags: 1 = tinted: the run samples the UNTINTED source and takes the tint's colour with the source's alpha (the browser
//   draws a source-in copy per colour: NativeHudText.tints, the scoreboard glyphs; tagged chudTint = {source, color} on the
//   copy, so the copies' pixels never go over: one 11.45 MB atlas per colour did, and never fit); 2 = the tint is linear
//   (the host does not decode it: navpoint colours); 4 = modulate: the texel's colour times the tint (chud_navpoint icons),
//   instead of the tint alone. A command may carry its own tint (cmd.tint = {color, linear, modulate}: raw quads).
//  vertices: 8 floats each (commandVertices: x, y, u, v, clipU, clipV, alpha, depth)
//  anchors (header words 14 anchorsOffset, 15 anchorCount; run word 7 = anchor index + 1, 0 none): 8 floats each: world x, y, z,
//   then where that point projected when the run was drawn (screen layer px), a follow key (0 none), 0 0. The host shifts the run by
//   its own camera's projection of the point minus that one, every frame: app.js orbit names stay on their players while the orbit
//   turns between packets. A follow key (tile navpoints: player slot + 1) names a point of the presentation's anchorPoints
//   (renderer-present, preview.js): the host projects that current point instead, so a label moves with its player every picture.
import { commandVertices, commandVerticesInto, VertexBuilder, VERTEX_FLOATS, presentationLayerVisible } from './chud-pass.js';

export const NVH_MAGIC=0x3148564E,NVH_VERSION=1,HEADER_WORDS=16,TEXTURE_WORDS=8,LAYER_WORDS=16,RUN_WORDS=8,ANCHOR_WORDS=8;
// The HUD packet lives in the last 16 MiB of the 64 MiB shared buffer (a full-stage source is 8 MB); the object packet keeps the first 48 MiB.
export const HUD_REGION_OFFSET=48<<20,HUD_REGION_BYTES=16<<20;
// The page's own HUD layers (native-page-hud.js: kill feed, medals) go in a 4 MiB region past the frame's 64 MiB layout
// (App.cs NativeSharedBytes = 68 MiB); the host keeps them in a separate "page" store drawn after its HUD.
export const PAGE_HUD_REGION_OFFSET=64<<20,PAGE_HUD_REGION_BYTES=4<<20;
const pad16=n=>(n+15)&~15;

export class NativeViewHud{
 constructor({readPixels=null}={}){
  this.ids=new WeakMap();this.nextId=1;this.versions=new Map();// id -> {version, source}
  this.sent=new Map();// id -> version the host holds
  this.partial=new Map();// id -> {version, pixels, nextRow}: a source going over as row ranges
  this.tintCache=new Map();
  this.readPixels=readPixels??defaultReadPixels;
  // Pixels of the (source, version) pairs read back, for sending one again without another readback (11-28: the host's main and
  // tile HUD stores evict and report sources one by one while this.sent is shared, so the same unchanged text canvas was read back
  // ~25 times a run, each a synchronous GPU-process round trip of 70-300 ms under load). A (source, version) is unchanged pixels
  // here as for this.sent. Default readback only (a caller's readPixels may reuse its buffer); sources up to 4 MiB; weakly held.
  // HaloPrototype.nativeHudPixelCache=false: read every time.
  this.pixelCache=readPixels?null:new WeakMap();
  this.stats={packets:0,textures:0,textureBytes:0,chunks:0,layers:0,vertices:0,skipped:0,deferredTextures:0,wanted:0,wantedBytes:0,tintedRuns:0,lastError:null};
  this.scratch=null;
 }
 idOf(source){let id=this.ids.get(source);if(!id){id=this.nextId++;this.ids.set(source,id);}return id;}
 // Host restart or eviction: these textures must be sent again.
 // A row-range upload in progress is kept: the host holds its rows until the last one arrives.
 forget(ids){if(!ids){this.sent.clear();this.partial.clear();}else for(const id of ids)this.sent.delete(id);}
 // The compositor's visible layers in draw order (ChudCompositor.compose's filter).
 static orderedLayers(compositor,presentation){
  return [...compositor.layers.values()].filter(l=>l.visible&&presentationLayerVisible(l,presentation)&&(l.kind==='flash'||l.kind==='blobs'&&l.blobs?.micro||l.recorder?.commands.length)).sort((a,b)=>a.order-b.order);
 }
 // Build the frame's HUD picture: layers -> runs + vertices, textures the host lacks -> pixel data.
 record(layers,width,height){
  // HaloPrototype.hudVertexBuilder=false: the vertex array as before (commandVertices into a JS array); hudVertexCheck=true builds
  // both and counts commands whose floats differ (stats.vertexCheck).
  const P=globalThis.window?.HaloPrototype,fast=P?.hudVertexBuilder!==false,check=fast&&P?.hudVertexCheck===true;
  const B=fast?(this.vertexBuilder??=new VertexBuilder()).reset():null;
  const frame={width,height,layers:[],runs:[],vertices:B?{get length(){return B.n;}}:[],textures:[],anchors:[]};
  const want=new Map();// id -> {source, version, w, h}
  for(const layer of layers){
   if(layer.kind==='flash'){frame.layers.push({kind:1,mode:0,screenW:width,screenH:height,blendMode:layer.blendMode|0,color:Array.from(layer.color??[0,0,0,0]),runStart:frame.runs.length,runCount:0});continue;}
   if(layer.kind==='blobs'){
    const b=layer.blobs,source=b.micro,[mw,mh]=sourceSize(source);if(!(mw>0&&mh>0))continue;
    const id=this.idOf(source),version=source.chudVersion??0,first=frame.vertices.length/VERTEX_FLOATS;
    if(B){B.pushAll(b.colors);B.pushAll(b.data);}else frame.vertices.push(...b.colors,...b.data);
    frame.runs.push({textureId:id,version,tint:0,flags:0,anchor:0,first,count:4,w:mw,h:mh});
    if(!want.has(id))want.set(id,{source,version,w:mw,h:mh});
    frame.layers.push({kind:2,mode:0,screenW:width,screenH:height,blendMode:0,color:[b.ldrAlpha??1,b.microScale??1,0,0],runStart:frame.runs.length-1,runCount:1});
    continue;
   }
   const commands=layer.recorder?.commands??[];if(!commands.length)continue;
   const runStart=frame.runs.length,data=frame.vertices,layerStart=data.length;
   let last=null;
   for(const cmd of commands){
    const before=data.length;
    if(B){commandVerticesInto(cmd,B);
     if(check){const ref=commandVertices(cmd,[]),c=this.stats.vertexCheck??(this.stats.vertexCheck={commands:0,differ:0,floats:0});c.commands++;c.floats+=ref.length;let bad=ref.length!==B.n-before;for(let k=0;!bad&&k<ref.length;k++){const x=ref[k],y=B.a[before+k];if(!(Object.is(x,y)||x===undefined&&Number.isNaN(y)))bad=true;}if(bad)c.differ++;}}
    else commandVertices(cmd,data);
    if(data.length===before)continue;
    // A tinted copy of a source (chudTint) draws as the source with the tint; a copy of another size keeps its own pixels.
    // A command's own tint (raw quads) applies to its source as is.
    const copyTag=cmd.source.chudTint,tag=cmd.tint??(copyTag&&copyTag.source&&sourceSize(copyTag.source)[0]===cmd.width&&sourceSize(copyTag.source)[1]===cmd.height?copyTag:null),tinted=!!tag;
    const source=tinted&&tag.source?tag.source:cmd.source,version=tinted&&tag.source?(source.chudVersion??0):cmd.version;
    const tint=tinted?tintWord(tintBytes(tag.color,this.tintCache)):0,flags=tinted?1|(tag.linear?2:0)|(tag.modulate?4:0):0;
    const id=this.idOf(source),anchor=layer.mode==='screen'&&cmd.anchor?.length>=5?cmd.anchor:null;
    if(last&&!anchor&&!last.anchor&&last.textureId===id&&last.version===version&&last.tint===tint&&last.flags===flags)last.count+=(data.length-before)/VERTEX_FLOATS;
    else{if(anchor)frame.anchors.push(anchor);last={textureId:id,version,tint,flags,anchor:anchor?frame.anchors.length:0,first:before/VERTEX_FLOATS,count:(data.length-before)/VERTEX_FLOATS,w:cmd.width,h:cmd.height};frame.runs.push(last);if(tinted)this.stats.tintedRuns++;}
    if(!want.has(id))want.set(id,{source,version,w:cmd.width,h:cmd.height});
   }
   if(data.length===layerStart)continue;
   const [sw,sh]=layer.screenSize??[width,height];
   frame.layers.push({kind:0,mode:layer.mode==='screen'?1:0,screenW:sw,screenH:sh,blendMode:0,color:[0,0,0,0],runStart,runCount:frame.runs.length-runStart,ldr:layer.ldr===true});
  }
  if(B)frame.vertices=B.a.slice(0,B.n);
  for(const [id,t] of want){if(this.sent.get(id)===t.version)continue;frame.textures.push({id,...t});}
  // Smaller sources first: they settle at once while a large one takes the leftover space of each packet.
  frame.textures.sort((a,b)=>a.w*a.h-b.w*b.h);
  if(globalThis.window?.HaloPrototype?.drawPhaseTimings===true){const p=globalThis.__h3HudParts??(globalThis.__h3HudParts={});for(const [k,v] of [['rec:runs',frame.runs.length],['rec:vertexFloats',frame.vertices.length],['rec:textures',frame.textures.length]]){const e=p[k]??(p[k]=[0,0,0]);e[0]++;e[1]+=v;}}
  this.stats.layerKinds=frame.layers.map(l=>l.kind);this.stats.wanted=frame.textures.length;this.stats.wantedBytes=frame.textures.reduce((n,t)=>n+t.w*t.h*4,0);
  return frame;
 }
 // Write the frame into `buffer` at `offset` (capacity bytes). A texture takes as many whole rows as fit (the rest follows
 // in later packets; the host assembles them); one whose first row does not fit waits (its runs still reference it; the
 // host draws nothing for a texture it lacks and reports it missing).
 write(frame,buffer,offset=0,capacity=buffer.byteLength-offset){
  if(!buffer||capacity<HEADER_WORDS*4)return null;
  const u32=new Uint32Array(buffer,offset,capacity>>2),f32=new Float32Array(buffer,offset,capacity>>2),u8=new Uint8Array(buffer,offset,capacity);
  const layerBytes=frame.layers.length*LAYER_WORDS*4,runBytes=frame.runs.length*RUN_WORDS*4,vertexBytes=pad16(frame.vertices.length*4);
  const anchorBytes=frame.anchors.length*ANCHOR_WORDS*4,fixed=HEADER_WORDS*4+layerBytes+runBytes+vertexBytes+anchorBytes;
  if(fixed>capacity){this.stats.skipped++;this.stats.lastError='HUD picture larger than its region';return null;}
  // Textures first (their pixel data follows the records): whole sources that fit, row ranges of the ones that do not.
  const textures=[];let textureBytes=0;
  for(const t of frame.textures){
   const rowBytes=t.w*4,p=this.partial.get(t.id),rowStart=p&&p.version===t.version?p.nextRow:0,rowsLeft=t.h-rowStart;
   const avail=capacity-fixed-(textures.length+1)*TEXTURE_WORDS*4-textureBytes-15,rows=Math.min(rowsLeft,Math.floor(avail/rowBytes));
   if(!(rows>0)){this.stats.deferredTextures++;continue;}
   textures.push({...t,rowStart,rows});textureBytes+=pad16(rows*rowBytes);
  }
  let at=HEADER_WORDS*4;const texturesOffset=at;at+=textures.length*TEXTURE_WORDS*4;const dataStart=at;
  let dataAt=dataStart;
  for(let i=0;i<textures.length;i++){
   const t=textures[i],rowBytes=t.w*4,bytes=t.rows*rowBytes,rec=(texturesOffset>>2)+i*TEXTURE_WORDS,p=this.partial.get(t.id);
   let pixels=null;
   if(p&&p.version===t.version&&t.rowStart>0)pixels=p.pixels;
   else pixels=this.pixelsOf(t);
   if(!pixels||pixels.length!==t.w*t.h*4){this.partial.delete(t.id);u32[rec]=0;u32[rec+1]=0;u32[rec+2]=0;u32[rec+3]=0;u32[rec+4]=dataAt;u32[rec+5]=0;u32[rec+6]=0;u32[rec+7]=0;dataAt+=pad16(bytes);continue;}
   u32[rec]=t.id;u32[rec+1]=t.version>>>0;u32[rec+2]=t.w;u32[rec+3]=t.h;u32[rec+4]=dataAt;u32[rec+5]=bytes;u32[rec+6]=t.rowStart;u32[rec+7]=t.rows;
   u8.set(pixels.subarray(t.rowStart*rowBytes,t.rowStart*rowBytes+bytes),dataAt);dataAt+=pad16(bytes);
   if(t.rowStart+t.rows>=t.h){this.partial.delete(t.id);this.sent.set(t.id,t.version);this.stats.textures++;this.stats.textureBytes+=t.w*t.h*4;(this.stats.lastTextures??=[]).push([t.id,t.w,t.h,t.version]);if(this.stats.lastTextures.length>24)this.stats.lastTextures.shift();}
   else{this.partial.set(t.id,{version:t.version,pixels,nextRow:t.rowStart+t.rows});this.stats.chunks++;}
  }
  at=dataAt;
  const layersOffset=at;for(let i=0;i<frame.layers.length;i++){const l=frame.layers[i],w=(at>>2)+i*LAYER_WORDS;u32[w]=l.kind;u32[w+1]=l.mode;f32[w+2]=l.screenW;f32[w+3]=l.screenH;u32[w+4]=l.blendMode;f32[w+5]=l.color[0]??0;f32[w+6]=l.color[1]??0;f32[w+7]=l.color[2]??0;f32[w+8]=l.color[3]??0;u32[w+9]=l.runStart;u32[w+10]=l.runCount;for(let k=11;k<LAYER_WORDS;k++)u32[w+k]=0;u32[w+11]=l.ldr?1:0;}
  at+=layerBytes;
  const runsOffset=at;for(let i=0;i<frame.runs.length;i++){const r=frame.runs[i],w=(at>>2)+i*RUN_WORDS;u32[w]=r.textureId;u32[w+1]=r.first;u32[w+2]=r.count;u32[w+3]=r.w;u32[w+4]=r.h;u32[w+5]=r.tint>>>0;u32[w+6]=r.flags|0;u32[w+7]=r.anchor|0;}
  at+=runBytes;
  const verticesOffset=at;f32.set(frame.vertices,at>>2);at+=vertexBytes;
  const anchorsOffset=at;for(let i=0;i<frame.anchors.length;i++){const a=frame.anchors[i],w=(at>>2)+i*ANCHOR_WORDS;for(let k=0;k<ANCHOR_WORDS;k++)f32[w+k]=k<5?a[k]:k===5&&Number.isFinite(a[5])?a[5]:0;}at+=anchorBytes;
  const h=u32;h[0]=NVH_MAGIC;h[1]=NVH_VERSION;h[2]=frame.width;h[3]=frame.height;h[4]=frame.layers.length;h[5]=textures.length;h[6]=frame.runs.length;h[7]=frame.vertices.length;h[8]=texturesOffset;h[9]=layersOffset;h[10]=runsOffset;h[11]=verticesOffset;h[12]=dataAt-dataStart;h[13]=at;h[14]=frame.anchors.length?anchorsOffset:0;h[15]=frame.anchors.length;
  this.stats.packets++;this.stats.layers=frame.layers.length;this.stats.vertices=frame.vertices.length/VERTEX_FLOATS;
  return {offset,bytes:at,width:frame.width,height:frame.height,layers:frame.layers.length,textures:textures.length,runs:frame.runs.length};
 }
 // The pixels of a texture {source, version, w, h}: the kept copy, or a readback that is kept (4 MB at most).
 pixelsOf(t){
  const cache=this.pixelCache&&globalThis.window?.HaloPrototype?.nativeHudPixelCache!==false&&t.source&&typeof t.source==='object'?this.pixelCache:null,hit=cache?.get(t.source);
  if(hit&&hit.version===t.version&&hit.w===t.w&&hit.h===t.h){this.stats.cachedReads=(this.stats.cachedReads|0)+1;return hit.pixels;}
  let pixels=null;try{pixels=this.readPixels(t.source,t.w,t.h,this);}catch(error){this.stats.lastError='texture pixels: '+String(error?.message||error);}
  if(cache&&pixels&&pixels.length===t.w*t.h*4&&pixels.length<=4<<20)cache.set(t.source,{version:t.version,w:t.w,h:t.h,pixels});
  return pixels;
 }
 // Reads a source back before any picture needs it (preview.js firstPersonWarmStep): the first first-person picture read back
 // every HUD bitmap at once (34 ms over its first two pictures, 12-13). False: nothing to read, or already kept.
 warm(source){
  const [w,h]=sourceSize(source);if(!this.pixelCache||!(w>0&&h>0)||w*h*4>4<<20)return false;
  const version=source.chudVersion??0,hit=this.pixelCache.get(source);if(hit&&hit.version===version&&hit.w===w&&hit.h===h)return false;
  this.pixelsOf({source,version,w,h});return true;
 }
 snapshot(){return {...this.stats,sentTextures:this.sent.size,partial:[...this.partial].map(([id,p])=>[id,p.nextRow])};}
}
const sourceSize=s=>[s.naturalWidth||s.videoWidth||s.width||0,s.naturalHeight||s.videoHeight||s.height||0];
// A CSS colour as the 8-bit straight RGBA the browser's source-in fill writes: '#rgb', '#rgba', '#rrggbb', '#rrggbbaa',
// 'rgb(r, g, b)', 'rgba(r, g, b, a)' (channels as numbers or percentages); anything else through a 1x1 canvas fill.
const channel8=(v,alpha)=>{const p=v.endsWith('%'),n=parseFloat(v);return Math.max(0,Math.min(255,Math.round(p?n*255/100:alpha?n*255:n)));};
export function tintBytes(color,cache=null){
 if(Array.isArray(color))return [0,1,2,3].map(i=>Math.max(0,Math.min(255,Math.round(color[i]??255))));
 const key=String(color).trim(),hit=cache?.get(key);if(hit)return hit;
 let out=null,m;
 if((m=/^#([0-9a-f]{3,8})$/i.exec(key))){const h=m[1];if(h.length===3||h.length===4)out=[...h].map(c=>parseInt(c+c,16));else if(h.length===6||h.length===8)out=h.match(/../g).map(c=>parseInt(c,16));if(out&&out.length===3)out.push(255);if(out&&out.length!==4)out=null;}
 else if((m=/^rgba?\(([^)]*)\)$/i.exec(key))){const parts=m[1].split(/[\s,/]+/).filter(Boolean);if(parts.length===3||parts.length===4){out=parts.slice(0,3).map(v=>channel8(v,false));out.push(parts.length===4?channel8(parts[3],true):255);if(out.some(v=>!Number.isFinite(v)))out=null;}}
 if(!out){
  if(typeof document==='undefined')throw Error('HUD tint colour unsupported: '+key);
  const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.fillStyle=key;x.fillRect(0,0,1,1);out=Array.from(x.getImageData(0,0,1,1).data);
 }
 cache?.set(key,out);return out;
}
export const tintWord=([r,g,b,a])=>((r&255)|(g&255)<<8|(b&255)<<16|(a&255)<<24)>>>0;
// Straight RGBA8 bytes of a source (canvas, image, bitmap): drawn into a scratch 2D canvas and read back. Only on a
// (source, version) the host does not hold, so this readback is rare in steady state.
function defaultReadPixels(source,w,h,hud){
 let ctx=null;
 if(typeof source.getContext==='function'){try{ctx=source.getContext('2d');}catch{ctx=null;}}
 if(ctx&&typeof ctx.getImageData==='function')return new Uint8Array(ctx.getImageData(0,0,w,h).data.buffer);
 if(!hud.scratch||hud.scratch.width!==w||hud.scratch.height!==h){hud.scratch=typeof OffscreenCanvas==='function'?new OffscreenCanvas(w,h):Object.assign(document.createElement('canvas'),{width:w,height:h});}
 const x=hud.scratch.getContext('2d',{willReadFrequently:true});x.clearRect(0,0,w,h);x.drawImage(source,0,0,w,h);
 return new Uint8Array(x.getImageData(0,0,w,h).data.buffer);
}
// Read a packet back (tests and diagnostics).
