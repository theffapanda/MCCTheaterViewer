// Page-level HUD overlays in native-only mode (HaloPrototype.nativeView without nativeViewMirror): the host's Direct3D
// child window covers the stage, so the page's own canvases over it (kill feed, medals) are invisible there. Those
// modules draw into CHUD recorders here instead (slice/chud-pass.js ChudRecorder: the same drawImage calls, in the
// CHUD's 1280x720 authored space), and once per page frame the layers go to the host as a HUD packet (the frame's
// format, slice/native-view-hud.js) in the page's own region of the shared buffer; the host draws them after its own
// HUD in the main view (NativeRenderer.cs, the "page" HudStore). Glyphs tinted on the run (chudTint) blend in linear
// light on the host as the engine's do, which the page's display-space canvases could not (native-kill-feed.js note).
import {ChudRecorder,presentationLayerVisible} from './slice/chud-pass.js';
import {NativeViewHud,PAGE_HUD_REGION_OFFSET,PAGE_HUD_REGION_BYTES} from './slice/native-view-hud.js';

export class PageHud{
 constructor({native=null,sharedBuffer=null,presentation=null,prototype=null}={}){
  this.layers=new Map();this.hud=null;this.inFlight=false;this.status=null;
  // Layer groups: the main view's layers (no player) and one per multi-view tile player; each goes as its own packet (store
  // 'page', player), in turn, one in flight, when a layer of it was begun since its last packet or its picture emptied/filled.
  this.groups=new Map();this.turn=0;
  this.nativeFn=native;this.sharedBufferFn=sharedBuffer;this.presentationFn=presentation;this.prototypeFn=prototype;
  this.tintProxies=new Map();
  this.stats={packets:0,skipped:0,empty:0,lastError:null,layers:0,runs:0};
 }
 native(){if(this.nativeFn)return this.nativeFn();const n=typeof window!=='undefined'?window.MCCDesktop?.native:null;return typeof n==='function'?n:null;}
 buffer(){const fn=this.sharedBufferFn??(typeof window!=='undefined'?window.MCCDesktop?.sharedBuffer:null);const b=typeof fn==='function'?fn('native-view'):null;return b&&b.byteLength>=PAGE_HUD_REGION_OFFSET+PAGE_HUD_REGION_BYTES?b:null;}
 prototype(){return this.prototypeFn?this.prototypeFn():(typeof window!=='undefined'?window.HaloPrototype:null);}
 presentation(){return this.presentationFn?this.presentationFn():(typeof window!=='undefined'?window.HaloPresentation:null);}
 // Native-only: the host draws the page's layers; otherwise the modules draw their own canvases as before.
 active(){const p=this.prototype();return p?.nativeView===true&&p?.nativeViewMirror!==true&&typeof this.native()==='function';}
 // A module's recorder layer, created once; mode 'chud': commands in the CHUD's authored 1280x720 space, projected by the
 // host; 'screen': stage pixels (screenSize). `primitive` is the chud primitive the module's commands take after a begin().
 // `player`: a multi-view tile player's layer (drawn by the host in that player's cell); null = the main view's.
 layer(name,{order=40,mode='chud',primitive=null,screenSize=null,player=null}={}){
  let l=this.layers.get(name);
  if(!l){l={name,order,kind:'quads',mode,recorder:new ChudRecorder({mode}),visible:true,screenSize,primitive,player:player==null?null:String(player),dirty:true};this.layers.set(name,l);}
  return l;
 }
 // A module's redraw starts here: the layer's recorder emptied, its primitive set. The commands stay until the next begin.
 begin(name,options){const l=this.layer(name,options);l.recorder.reset();l.dirty=true;if(l.primitive)l.recorder.chudPrimitive=l.primitive;return l.recorder;}
 // An untinted source drawn with a colour: the stream tints the run (slice/native-view-hud.js chudTint), no per-colour canvas.
 // colour: a CSS string, or [r, g, b, a] bytes; linear: the bytes are linear (not decoded by the host); modulate: the texel's
 // colour times the tint (the navpoint icons) instead of the tint with the texel's alpha.
 tintProxy(source,color,{linear=false,modulate=false}={}){
  let m=this.tintProxies.get(source);if(!m){m=new Map();this.tintProxies.set(source,m);}
  const key=(Array.isArray(color)?color.join(','):String(color))+(linear?'|l':'')+(modulate?'|m':'');
  let p=m.get(key);if(!p){p={width:source.naturalWidth||source.width,height:source.naturalHeight||source.height,chudTint:{source,color,linear,modulate}};if(m.size>=64)m.clear();m.set(key,p);}
  return p;
 }
 // A raw quad of a source: four points in the layer's space (chud-pass.js commandVertices quad path: the navpoints' per-vertex
 // projected glyphs and icons), the uv rect in source pixels, the tint on the run.
 static pushQuad(recorder,{source,points,sx,sy,sw,sh,color=null,linear=false,modulate=false,alpha=1,depth=0}){
  const width=source.naturalWidth||source.width,height=source.naturalHeight||source.height;if(!(width>0&&height>0))return;
  recorder.commands.push({source,width,height,quad:points,uv:[sx/width,sy/height,(sx+sw)/width,(sy+sh)/height],alpha,depth,version:source.chudVersion??0,primitive:'ui',tint:color?{color,linear,modulate}:null});
 }
 orderedLayers(player=null){const presentation=this.presentation();return [...this.layers.values()].filter(l=>(l.player??null)===(player==null?null:String(player))&&l.visible&&presentationLayerVisible(l,presentation)&&l.recorder.commands.length).sort((a,b)=>a.order-b.order);}
 // Once per page frame: one group's layers as a HUD packet to the host, one in flight, the groups taken in turn. A group goes
 // when a layer of it was begun since its last packet or its visible picture emptied or filled (the kill feed redraws on change,
 // the medals every frame while shown); an empty picture goes once (the host drops that picture: no overlay shown, native-only
 // mode left, a player gone from the grid), then nothing until a layer has commands again (run 80: 1,078 of 1,413 packets were
 // empty). A missing-texture or reset reply marks every group so the next packets carry the sources again.
 present(width,height){
  if(this.inFlight)return null;
  const active=this.active(),presentation=this.presentation(),pictures=new Map();
  for(const l of this.layers.values()){
   const k=l.player??'';let g=this.groups.get(k);if(!g){g={player:l.player,lastEmpty:true,dirty:false};this.groups.set(k,g);}
   if(l.dirty){g.dirty=true;l.dirty=false;}
   if(active&&l.visible&&presentationLayerVisible(l,presentation)&&l.recorder.commands.length){let p=pictures.get(k);if(!p)pictures.set(k,p=[]);p.push(l);}
  }
  const keys=[...this.groups.keys()];
  // The main view's group ('') goes first whenever the previous packet was a tile's (12-04 latency fix): since the tiles carry
  // their players' navpoints (12-03) their groups change on most frames, and in strict turn the main view's kill feed / medals
  // waited behind every tile (up to 8 frames). Tiles still get every other packet while the main group keeps changing.
  const main=this.lastPlayer!==''&&keys.includes('')?1:0;
  for(let i=-main;i<keys.length;i++){
   const at=i<0?keys.indexOf(''):(this.turn+i)%keys.length,k=keys[at],g=this.groups.get(k),layers=(pictures.get(k)??[]).sort((a,b)=>a.order-b.order),empty=!layers.length;
   if(empty&&g.lastEmpty){g.dirty=false;continue;}
   if(!g.dirty&&empty===g.lastEmpty)continue;
   const native=this.native(),buffer=this.buffer();if(!native||!buffer){this.stats.skipped++;return null;}
   this.hud??=new NativeViewHud();
   const frame=this.hud.record(layers,width|0,height|0);
   const descriptor=this.hud.write(frame,buffer,PAGE_HUD_REGION_OFFSET,PAGE_HUD_REGION_BYTES);if(!descriptor){this.stats.skipped++;continue;}
   this.stats.layers=frame.layers.length;this.stats.runs=frame.runs.length;this.stats.packets++;if(empty)this.stats.empty++;
   g.lastEmpty=empty;g.dirty=false;if(i>=0)this.turn=at+1;this.lastPlayer=k;this.inFlight=true;
   const message={...descriptor,store:'page'};if(g.player!=null)message.player=g.player;
   // `evicted`: sources the host's 600-frame rule dropped; forgotten at once (no redraw needed: the next packet naming one carries it).
   Promise.resolve().then(()=>native('renderer-hud',message)).then(r=>{this.status=r;if(Array.isArray(r?.missing)&&r.missing.length){this.hud.forget(r.missing);this.markDirty();}if(Array.isArray(r?.evicted)&&r.evicted.length)this.hud.forget(r.evicted);if(r?.reset===true){this.hud.forget(null);this.markDirty();}},e=>{const text=String(e?.message||e);this.status={error:text};this.stats.lastError=text;this.markDirty();}).finally(()=>{this.inFlight=false;});
   return message;
  }
  return null;
 }
 markDirty(){for(const g of this.groups.values())g.dirty=true;}
 snapshot(){return {...this.stats,active:this.active(),inFlight:this.inFlight,hud:this.hud?.snapshot()??null,host:this.status,groups:[...this.groups.values()].map(g=>[g.player,g.lastEmpty,g.dirty]),layers:[...this.layers.values()].map(l=>[l.name,l.recorder.commands.length,l.player])};}
}
export const pageHud=new PageHud();
if(typeof window!=='undefined')window.HaloNativePageHud=pageHud;
