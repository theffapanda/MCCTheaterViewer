// Shared submission of native player-navpoint bitmap/glyph quads. No CSS text path.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloPlayerNavpointRenderer=api;})(globalThis,function(){
 'use strict';
 const NAVPOINT_LAYER={order:42,mode:'screen'};// native-page-hud.js layer of the navpoints (native-only 3D view)
 const finite=a=>Array.isArray(a)&&a.every(Number.isFinite);
 const native=typeof module==='object'&&module.exports?require('./halo3-player-navpoints.js'):globalThis.HaloPlayerNavpoints;
 const dllSha256='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63';
 const kernings=new WeakMap();
 // MCC host-font glyph loop, halo3.dll 20E060 (b209d845...): for each character the
 // kerning call (host vtable +0x208 -> MCC 140B92164, FT_Get_Kerning scaled by the
 // atlas scale) is made with (current, NEXT) character (20E28A..E2A3; 0 at the end or
 // for >= 0xE000), and that amount is added both to the current glyph's x
 // (20E336..E370) and to the advance (20E557..E585). Measure-only bounds (20E5F0) use
 // max(x + w + 1) and max(y + h + 1); 20CE44 truncates the float extents to int16
 // (cvttss2si). x/w are atlas pixels x 1/[font+0x160] (20C234), i.e. 1/fontScale.
 // Verified against the MCC capture icebox-mcc-9m58s "HyphySpartan-RUD" (r/t pair).
 // Float32 rounding of the native SSE path is below 1e-6 px here and is not reproduced.
 const fr=x=>x;
 function textGeometry(text,font){
  let kern=kernings.get(font);if(!kern){kern=new Map(font.kerning.map(([a,b,x])=>[a+':'+b,x]));kernings.set(font,kern);}
  const unit=fr(1/font.fontScale),codes=[...text].map(ch=>ch.codePointAt(0)),quads=[];
  let pen=0,missing=0,minX=32767,minY=32767,maxX=-32768,maxY=-32768;
  for(let i=0;i<codes.length;i++){
   const code=codes[i],g=font.glyphs[code]||font.glyphs[63];if(!font.glyphs[code])missing++;
   const next=i+1<codes.length&&codes[i+1]<0xE000?codes[i+1]:0,k=fr(unit*(kern.get(code+':'+next)||0));
   const x=fr(fr(fr(unit*g.originX)+k)+pen),y=fr(fr(unit*font.ascent)-fr(unit*g.originY)),w=fr(unit*g.w),h=fr(unit*g.h);
   if(w>0&&h>0){quads.push({g,x,y,w,h});minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,fr(fr(x+w)+1));maxY=Math.max(maxY,fr(fr(y+h)+1));}
   pen=fr(fr(fr(unit*g.advance)+k)+pen);
  }
  // [left, top, right, bottom] as the native int16 rectangle (+0x80..+0x8C -> 20CF0E..CF39).
  return {quads,bounds:quads.length?[minX,minY,maxX,maxY].map(Math.trunc):[0,0,0,0],missing,pen};
 }
 // 2DDD38 (+0x940): rect.right - rect.left of the prefix measured alone (2DDE3D..DE51).
 function textWidth(text,font){const b=textGeometry(text,font).bounds;return b[2]-b[0];}
 function runtimeLabels(frame,roster,key,skin){
  if(!frame||!skin||!Array.isArray(frame.entries))return [];
  return frame.entries.flatMap(entry=>{
   const identity=roster.atSlot(entry.slot,key);
   if(!identity||identity.identifier!==entry.playerId||entry.playerId===frame.selectedPlayerId||!entry.onScreen||!finite(entry.screen))return [];
   const targeted=frame.targetPlayerId===entry.playerId&&!entry.dead;
   // 180202548 (engine vtable +0xC0): enemies need a unit; waypoint trait (player +0x211) 3 shows
   // anyone, 2 allies only. 1802021B8..2021C6 still builds the passed name target when ineligible.
   // entry.waypoint is the composed trait (HaloGameModeState.waypointTrait); absent it, the
   // composition default 2 (1801498D8) applies, i.e. allies eligible, enemies only as name target.
   const waypoint=Number.isInteger(entry.waypoint)?entry.waypoint:2;
   const eligibleCandidate=!(entry.enemy&&entry.dead)&&(waypoint===3||!entry.enemy&&waypoint===2);
   if(!eligibleCandidate&&!targeted)return [];
   const tag=entry.enemy?'':identity.serviceTag||'',prefix=targeted?(identity.name+(tag?'-':'')).slice(0,16):'';
   const relation=entry.enemy?2:entry.dead?3:0,color=skin.colors[15+relation];
   // 180202515..20252D: a teammate without a unit (death point) gets E+0x8 = 1 (sequence 0 X)
   // and relation 3. 18020241E..20244B: only live allies carry the replicated status byte.
   // Engine +0xB8 overrides (VIP star, oddball skull, juggernaut) then edit the built entry.
   const built=native.engineEntryOverride({iconSprite:native.builderIconSprite(entry.enemy,eligibleCandidate),secondarySprite:entry.dead&&!entry.enemy?1:-1,
    flags:entry.enemy||entry.dead?0:native.statusFlags(entry.statusByte)},entry.dead?{}:entry.engineOverride||{});
   // An eligible ally has an icon even when its service tag and name text are empty.
   const text=prefix+tag,{iconSprite,secondarySprite,flags}=built;if(!text&&iconSprite<0&&secondarySprite<0)return [];
   // H3EK 140984847..1409848A5 measures world-space distance directly.
   // Converting it to metres changes the authored scale transition.
   const scale=native.distanceScale(entry.range,skin);
   return [{...entry,text,iconSprite,secondarySprite,relation,flags,targeted,color,scale}];
  });
 }
 // Native per-user navpoint state (MCC 1802DC900 update, 1802F3D80 draw), driven one game
 // tick at a time. Traced:
 // - pool: 20 entries of 0x74, refresh by datum / oldest (1802DC7C8); refresh copies the
 //   caller's 0x30 bytes, sets active +0x30, tick +0x34, status +0x68 = -1, ticks +0x6C = 0.
 // - aging: entry alpha +0x70 = 1 when refreshed this tick, else -= seconds/tick * 4; the
 //   entry dies at <= 0 and clears the name target if it held it (1802DCC69..DCCB9).
 // - name target (+0x918 datum, +0x948 entry, +0x944 reveal, +0x940 prefix width): a new
 //   target takes the slot only when none is held (reveal starts at 0, 1802DCD63); the held
 //   entry's reveal rises 8/s (4/s with a service tag) while still targeted, else falls 4/s
 //   (2/s with no target at all); at 0 the slot is released (1802DCD71..DCE13).
 // - draw: alpha (scalar EF.w) = entry +0x70 x entry +0x14 (1802F44B5..44BF); multiplayer
 //   callers write +0x14 = 1.0 (1802DD5E3, 1802DD71A). The xmm6 products are colour bytes
 //   x 1/255 (180846994), not fades. The name entry draws prefix+tag clipped from the left
 //   at (1 - reveal) x prefix width, origin at the middle of the visible span (1802F42F0..4432);
 //   other entries draw the service tag alone.
 // Multiplayer entries come from the engine builder 180202230 via 180202144 -> 1802D2DC0:
 // E+0x10 is 0x20 (candidate == the passed target player) or 0, plus status bits 0x10/4/8;
 // bit 0 is never set, so the 0.8 edge clamp (1802F3E9F) applies only when a status is active
 // and the global word [tls+0x110]+0xB4 == 1 (1802F3E54..3E77, untraced). Otherwise an
 // offscreen entry (+0x20 projection overflow != 0) draws neither icon nor text, which
 // matches the onscreen-only rule below.
 // Unresolved inputs (packet A): waypoint-visibility trait (engine +0xC0), engine relationship
 // (+0x168), active camo (unit +0x360 > 0.9 zeroes targeted-only alpha, 180202355), status
 // flags (voice 60038C == 2, per-player byte +0x10398: 1 firing, 2 speaking, 3 damaged), the
 // edge-clamp gate above, and dead-teammate positions (per-player +0x10384..0x10390 death
 // point, else the corpse for 3 s, 1802024B1..24CC). Eligibility stays the viewer's
 // approximation: allies always, enemies only while targeted, onscreen only.
 function createRuntimeState(reason='initial'){return {native:native.createState(),tick:null,input:null,identity:null,key:null,pendingReset:reason,heldInputTicks:0};}
 function advanceRuntimeTick(n,input,tick,secondsPerTick){
  // 2DC7C8 copies the builder's 0x30 bytes (E+0x4 icon, +0x8 secondary, +0xC relation, +0x10 flags).
  // The copied 0x30 bytes also carry E+0x14 alpha, E+0x18 text and E+0x24 position (objective
  // producers set them; the player builder writes alpha 1.0 and no text).
  for(const c of input.candidates){
   const r=native.refresh(n,{datum:c.datum??c.playerId,playerId:c.playerId??null,iconSprite:c.iconSprite,secondaryBitmapSequence:c.secondarySprite??-1,relation:c.relation??0,flags:c.flags??0,
    entryAlpha:Number.isFinite(c.alpha)?c.alpha:1,text:typeof c.text==='string'?c.text:'',position:Array.isArray(c.position)?c.position:null},tick);
   if(r.index>=0&&!('alpha' in n.entries[r.index]))n.entries[r.index].alpha=1;
  }
  for(let i=0;i<n.entries.length;i++){
   const e=n.entries[i],wasActive=e.active;native.ageEntry(e,tick,secondsPerTick);
   if(wasActive&&!e.active&&i===n.nameIndex){n.nameIndex=-1;n.targetPlayer=-1;}
  }
  // 1802DD066..DD0E3: each live entry's status from E+0x10, held tickRate/2 ticks after it clears.
  for(const e of n.entries)if(e.active)native.updateStatus(e,Math.round(1/secondsPerTick));
  // 1802DCB45..DCF97: one distance-readout slot (+0x968 pool index, +0x94C reveal) over active
  // E+0x10 bit 0x80 entries, from the camera at this tick (held inputs reuse the posed camera).
  if(input.camera&&Array.isArray(input.camera.position)&&Array.isArray(input.camera.forward)){
   const candidate=native.distanceCandidate(n.entries,input.camera.position,input.camera.forward);
   const step=native.stepDistanceReadout(n.distance,{candidate,entries:n.entries,cameraPosition:input.camera.position,secondsPerTick});
   n.distance=step.state;n.distanceText=step.text;n.distanceReveal=step.reveal;
  }
  const targetIndex=n.entries.findIndex(e=>e.active&&e.datum===input.targetPlayerId);
  if(n.nameIndex===-1&&targetIndex!==-1){n.nameIndex=targetIndex;n.targetPlayer=input.targetPlayerId;n.nameFade=0;}
  if(n.nameIndex!==-1){
   const held=n.entries[n.nameIndex],tagPresent=input.taggedPlayers.has(held.datum);
   n.nameFade=native.transitionFade(n.nameFade,{selected:n.nameIndex===targetIndex,labelPresent:tagPresent,hasTarget:targetIndex!==-1,secondsPerTick});
   if(n.nameFade===0){n.nameIndex=-1;n.targetPlayer=-1;}
  }
 }
 function stepRuntimeNavpoints(state,frame,roster,key,skin,measure){
  const tickRate=frame?.tickRate,tick=Math.floor(frame?.clock);
  if(!Number.isFinite(tickRate)||tickRate<=0||!Number.isFinite(tick))return {labels:runtimeLabels(frame,roster,key,skin).map(l=>({...l,alpha:1,clipX0:null})),unresolved:['tick-rate'],reset:null};
  const s=state,identity=JSON.stringify([frame.filmHash??null,frame.mapHash??null,frame.selectedPlayerId,frame.view??null,tickRate]);
  const currentKey=[frame.clock,frame.order??key?.[1]??Infinity];let reset=null;
  if(s.tick===null)reset=s.pendingReset||'initial';
  else if(s.identity!==identity)reset='view-change';
  else if(currentKey[0]<s.key[0]||currentKey[0]===s.key[0]&&currentKey[1]<s.key[1])reset='seek';
  // A forward clock gap is normal when the render rate is below the film rate or playback
  // is accelerated. Only transport/identity changes reset; the caller explicitly resets
  // forward and same-tick seeks through Renderer.resetRuntime(). C4 checkpoints remain absent.
  if(reset){s.native=native.createState();s.tick=null;s.input=null;s.heldInputTicks=0;}
  s.pendingReset=null;s.identity=identity;s.key=currentKey;
  const candidates=runtimeLabels({...frame,entries:frame.entries.map(e=>({...e,onScreen:true}))},roster,key,skin);
  // Engine objective producers (KotH 1801A17B0) refresh by their own datum; no roster identity.
  const objectives=(frame.objectiveEntries||[]).filter(o=>o&&o.datum!=null&&finite(o.screen)).map(o=>({...o,color:skin.colors[15+o.relation],scale:native.distanceScale(o.range,skin)}));
  // Draw data for every identity-checked entry (an enemy keeps fading after target loss).
  const byPlayer=new Map(frame.entries.flatMap(entry=>{
   const identity=roster.atSlot(entry.slot,key);
   if(!identity||identity.identifier!==entry.playerId||entry.playerId===frame.selectedPlayerId||!finite(entry.screen))return [];
   const relation=entry.enemy?2:entry.dead?3:0;
   return [[entry.playerId,{...entry,targeted:frame.targetPlayerId===entry.playerId&&!entry.dead,color:skin.colors[15+relation],scale:native.distanceScale(entry.range,skin)}]];
  })),secondsPerTick=1/tickRate,n=s.native;
  for(const o of objectives)byPlayer.set(o.datum,o);
  const input={candidates:[...candidates.map(c=>({playerId:c.playerId,iconSprite:c.iconSprite,secondarySprite:c.secondarySprite,relation:c.relation,flags:c.flags,position:c.world??null})),
   ...objectives.map(o=>({datum:o.datum,iconSprite:o.iconSprite,secondarySprite:o.secondarySprite,relation:o.relation,flags:o.flags,alpha:o.alpha,text:o.text,position:o.world??o.position??null}))],targetPlayerId:frame.targetPlayerId,
   camera:frame.camera??null,
   taggedPlayers:new Set([...byPlayer.values()].filter(c=>!c.enemy&&roster.atSlot(c.slot,key)?.serviceTag).map(c=>c.playerId))};
  const advancedTicks=s.tick===null?1:tick-s.tick,heldTicks=Math.max(0,advancedTicks-1);
  // Missing intermediate target/visibility inputs cannot be recovered from the current
  // posed frame. Hold the last observed inputs until the current tick, never backdate the
  // new target. Native per-tick float arithmetic is retained; this input hold is approximate.
  // A later packet for the tick already stepped (paused or re-presented frames: the first packet after a
  // seek can precede the resolved name target) replaces that tick's inputs: restore the state from before
  // the tick and step it again, so a provisional packet does not decide the paused frame.
  if(s.tick===tick&&s.beforeTick){const snap=structuredClone(s.beforeTick);for(const k of Object.keys(n))delete n[k];Object.assign(n,snap);advanceRuntimeTick(n,input,tick,secondsPerTick);}
  else for(let t=s.tick===null?tick:s.tick+1;t<=tick;t++){if(t===tick)s.beforeTick=structuredClone(n);advanceRuntimeTick(n,t===tick?input:s.input,t,secondsPerTick);}
  // A reset (seek, view change, first frame) has no earlier ticks to fade from. The name of a target present on the
  // reset tick is drawn settled: the state the engine reaches after 1/8 s on that target (fade in 8/s), instead of
  // one step of fade-in, which left a paused frame after a seek with a 13% name (12-02, Assembly 1830/1856 vs engine).
  if(reset)s.settleTick=tick;
  if(s.settleTick===tick&&n.nameIndex!==-1&&n.entries[n.nameIndex]?.active&&n.entries[n.nameIndex].datum===input.targetPlayerId)n.nameFade=1;
  s.tick=tick;s.input=input;s.heldInputTicks+=heldTicks;
  const labels=[];
  for(let i=0;i<n.entries.length;i++){
   const e=n.entries[i];if(!e.active)continue;
   const c=byPlayer.get(e.datum);if(!c)continue;
   const objective=c.objective===true;
   const original=objective?c:frame.entries.find(x=>x.playerId===e.datum);if(!original)continue;
   // 1802F3E4D..3EAF + 2F2424: with the edge clamp the entry uses the 0.8-ellipse position and
   // overflow; otherwise overflow is 0 only for an onscreen projection (1802F26D4..2701).
   const clamp=native.edgeClampActive(e)&&!!original.edge&&finite(original.edge.screen),overflow=clamp?original.edge.overflow:original.onScreen?0:1;
   const screen=clamp?original.edge.screen:c.screen;
   const identity=objective?null:roster.atSlot(c.slot,key),tag=objective||c.enemy?'':identity?.serviceTag||'',named=!objective&&i===n.nameIndex;
   // Objective entries draw their own E+0x18 text (assault fuse countdown) instead of a tag.
   const prefix=named?native.namePrefix(identity.name,!!tag):'',text=overflow===0?(objective?e.text||'':prefix+tag):'';
   // 1802F40BD..42B5: the distance-slot entry draws the readout (with overflow 0, 1802F40A9).
   const distanceText=overflow===0&&i===n.distance?.index&&n.distanceText?n.distanceText:null;
   // The icon draws when E+0x4 != -1 and (overflow == 0 or clamped) (1802F3F0B..3F24); text and the
   // secondary sprite only with overflow == 0 (1802F40A9..40B7); empty text is skipped (1802F42D9..42E1).
   const iconSprite=Number.isInteger(e.iconSprite)&&(overflow===0||clamp)?e.iconSprite:-1;
   const secondarySprite=overflow===0&&Number.isInteger(e.secondaryBitmapSequence)?e.secondaryBitmapSequence:-1;
   if(!text&&!distanceText&&iconSprite<0&&secondarySprite<0)continue;
   // +0x940 = native prefix width (2DDD38: rect right - left); measure() supplies it.
   const clipX0=named?(1-n.nameFade)*(prefix?measure(prefix):0):null;
   const iconSlot=native.iconColorSlot(e),textSlot=native.textColorSlot(e);
   // 1802F44B5..44BF: draw alpha = entry +0x70 x E+0x14 (territory 0.25 / pulse; 1.0 otherwise).
   labels.push({...c,screen,text,iconSprite,secondarySprite,edgeFacing:overflow>0,status:e.status,iconColor:skin.colors[iconSlot]??c.color,color:skin.colors[textSlot]??c.color,targeted:named,alpha:e.alpha*(Number.isFinite(e.entryAlpha)?e.entryAlpha:1),clipX0,nameFade:named?n.nameFade:null,
    distanceText,distanceReveal:distanceText?n.distanceReveal:null});
  }
  return {labels,unresolved:[...(Array.isArray(frame.waypointUnresolved)?frame.waypointUnresolved.map(r=>'waypoint-trait:'+r):['waypoint-visibility-trait']),'engine-relationship','active-camo','voice-status',...(s.heldInputTicks?['intermediate-tick-inputs']:[]),
   ...(Array.isArray(frame.objectiveUnresolved)?frame.objectiveUnresolved.map(r=>'objective:'+r):[])],reset,
   temporal:{advancedTicks,heldTicks,heldInputTicks:s.heldInputTicks}};
 }
 // MCC 2DC977..DCA22: the viewed player's unit+0x218 aim-assist block (recorded in every
 // film player action, see HaloPlayerNavpoints.aimAssistIndex) names the target; only when
 // it is unset does the 3-degree cone (frame.targetPlayerId from the slice) apply.
 const aimIndexes=new WeakMap();
 function resolveNameTarget(replay,frame,roster,key){
  // A dead viewed player has no unit, so no aim-assist target: the last recorded block of the ended life must not keep
  // naming the killer through the death camera (engine recording, Assembly asq_descent 1946-2115: no enemy name).
  if(frame?.viewerDead===true)return {playerId:null,source:'viewer-dead'};
  const cone=frame?.targetPlayerId??null,frames=replay?.playerInputFrames;
  if(!Array.isArray(frames)||!frames.length||!frame)return {playerId:cone,source:'cone',reason:'no-recorded-actions'};
  let index=aimIndexes.get(frames);if(!index){index=native.aimAssistIndex(frames);aimIndexes.set(frames,index);}
  let slot=-1;for(let s=0;s<16;s++)if(roster.atSlot(s,key)?.identifier===frame.selectedPlayerId){slot=s;break;}
  if(slot<0)return {playerId:cone,source:'cone',reason:'viewed-slot-unknown'};
  const block=native.aimAssistTarget(index,slot,[frame.clock,frame.order??key?.[1]??Infinity]);
  if(!native.aimAssistSelects(block))return {playerId:cone,source:'cone',reason:block?'aim-assist-unset':'no-action-yet',update:block?.update??null};
  const target=roster.atSlot(block.player,key);
  // A recorded index with no roster identity cannot be drawn; native would still hold it.
  if(!target)return {playerId:null,source:'aim-assist',reason:'target-slot-empty',slot:block.player,update:block.update};
  return {playerId:target.identifier,source:'aim-assist',slot:block.player,object:block.object,update:block.update};
 }
 // H3EK 1409AB3E5..1409AB450: center X and bottom Y of the rendered
 // glyph bounds form the text origin. Retail slot 6 uses the dedicated MCC
 // Conduit atlas, reproduced at the verified 18 points / 96 DPI.
 function runtimeTextQuads(geometry,x,y,scale){
  const b=geometry.bounds,originX=(b[0]+b[2])*.5,originY=b[3];
  return geometry.quads.map(q=>({...q,x:x+(q.x-originX)*scale,y:y+(q.y-originY)*scale,w:q.w*scale,h:q.h*scale}));
 }
 function sample(replay,clock,order,selectedPlayerId,view,viewKey){
  const stream=replay.nativePlayerNavpoints;
  if(!stream)return {ready:false,missing:['nativePlayerNavpoints'],packet:null};
  if(stream.schema!=='halo3-player-navpoint-frames/v1'||stream.filmSha256!==replay.film?.sha256||stream.mapSha256!==replay.map?.sha256)return {ready:false,missing:['native-navpoint-source-identity'],packet:null};
  if(!Array.isArray(stream.frames))return {ready:false,missing:['native-navpoint-frame-stream'],packet:null};
  const keyOrder=order===Infinity?'end':order;
  const packet=stream.frames.find(p=>p&&p.clock===clock&&p.order===keyOrder&&p.selectedPlayerId===selectedPlayerId&&p.view===view&&p.viewKey===viewKey);
  if(packet&&(!viewKey||packet.viewKey!==viewKey))return {ready:false,missing:['native-navpoint-current-view'],packet:null};
  return packet?{ready:true,missing:[],packet}:{ready:false,missing:['native-navpoint-current-frame'],packet:null};
 }
 function compile(packet,roster,key){
  const missing=[];
  if(!packet||!finite(packet.viewport)||packet.viewport.length!==2||packet.viewport.some(v=>!Number.isInteger(v)||v<=0))return {ready:false,missing:['native-navpoint-viewport'],quads:[]};
  if(packet.source?.dllSha256?.toLowerCase()!==dllSha256||packet.source.drawRva!==0x2f3d80)missing.push('native-navpoint-draw-source');
  if(!Array.isArray(packet.entries)||!Array.isArray(packet.quads)||!packet.textures)missing.push('native-navpoint-submission');
  if(missing.length)return {ready:false,missing,quads:[]};
  const entries=new Map();
  for(const entry of packet.entries){
   if(!entry||!Number.isInteger(entry.datum)||!Number.isInteger(entry.slot)||entry.slot<0||entry.slot>=16){missing.push('native-navpoint-entry');continue;}
   const identity=roster.atSlot(entry.slot,key);
   if(!identity||identity.identifier!==entry.playerId){missing.push('native-navpoint-roster:'+entry.slot);continue;}
   // Native layout may add spacing; semantic text must match recorded identity.
   if(entry.name!=null&&entry.name!==identity.name||entry.serviceTag!=null&&entry.serviceTag!==identity.serviceTag)missing.push('native-navpoint-text-identity:'+entry.slot);
   if(entries.has(entry.datum))missing.push('native-navpoint-duplicate-datum');
   entries.set(entry.datum,entry);
  }
  for(const q of packet.quads){
   if(!q||typeof q!=='object'){missing.push('native-navpoint-quad');continue;}
   const texture=packet.textures[q.texture];
   const entry=entries.get(q.datum);
   if(q.kind==='name'&&typeof entry?.name!=='string'||q.kind==='serviceTag'&&typeof entry?.serviceTag!=='string')missing.push('native-navpoint-text-source');
   if(!entries.has(q.datum)||!['name','serviceTag','bitmap'].includes(q.kind)||!texture?.url||!/^[a-f0-9]{64}$/i.test(texture.sha256)||!finite(q.source)||q.source.length!==4||q.source.some(v=>v<0)||q.source.slice(2).some(v=>v<=0)||!finite(q.destination)||q.destination.length!==4||q.destination.slice(2).some(v=>v<=0)||!finite(q.rgba)||q.rgba.length!==4||q.rgba.some(v=>v<0||v>1)||q.clip!=null&&(!finite(q.clip)||q.clip.length!==4||q.clip.slice(2).some(v=>v<0)))missing.push('native-navpoint-quad');
  }
  return {ready:!missing.length,missing:[...new Set(missing)],quads:missing.length?[]:packet.quads,viewport:packet.viewport,textures:packet.textures};
 }
 class Renderer{
  constructor(stage,invalidate=()=>{}){
   this.canvas=document.createElement('canvas');this.canvas.id='player-navpoints';this.canvas.setAttribute('aria-hidden','true');
   this.canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';stage.append(this.canvas);
   this.ctx=this.canvas.getContext('2d');this.images=new Map();this.tints=new Map();this.diagnostics={ready:false,missing:['nativePlayerNavpoints'],submitted:0};this.invalidate=invalidate;
  }
  async texture(spec){
   const id=spec.sha256+':'+spec.url;
   if(!this.images.has(id))this.images.set(id,(async()=>{
    const response=await fetch(spec.url);if(!response.ok)throw Error('Navpoint texture unavailable');
    const bytes=await response.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
    if(hash.toLowerCase()!==spec.sha256.toLowerCase())throw Error('Navpoint texture identity mismatch');
    const image=await createImageBitmap(new Blob([bytes]));return image;
   })());
   return this.images.get(id);
  }
  clear(){this.ctx.setTransform(1,0,0,1,0,0);this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);const sink=this.sink();if(sink)sink.begin('navpoints',NAVPOINT_LAYER);}
  // Native-only 3D view (native-page-hud.js): the navpoints are recorded as a 'screen' layer the host draws (the quads with
  // their linear colours on the runs; icons modulate the texel), the canvas under the host's window stays as it is. The
  // layer follows the canvas's hidden state (app.js syncNavpointVisibility).
  sink(){const hud=globalThis.HaloNativePageHud;if(!hud?.active?.())return null;hud.layer('navpoints',NAVPOINT_LAYER).visible=!this.canvas.hidden;return hud;}
  resetRuntime(reason='seek'){this.runtimeState=createRuntimeState(reason);this.current=null;this.clear();if(this.tiles)for(const t of this.tiles.values()){t.state=createRuntimeState(reason);t.frame=null;}}
  draw(compiled){
   this.current=null;
   this.clear();this.diagnostics={ready:compiled.ready,missing:compiled.missing,submitted:0};
   if(!compiled.ready)return;
   // Never hold a previous observer/tick while asynchronous textures load.
   this.current=compiled;
   Promise.all(Object.entries(compiled.textures).map(async([id,spec])=>[id,await this.texture(spec)])).then(rows=>{
    if(this.current!==compiled)return;
    const images=new Map(rows),width=this.canvas.clientWidth,height=this.canvas.clientHeight,dpr=devicePixelRatio||1;
    this.canvas.width=Math.round(width*dpr);this.canvas.height=Math.round(height*dpr);
    if(this.canvas.width!==compiled.viewport[0]||this.canvas.height!==compiled.viewport[1]){this.diagnostics={ready:false,missing:['native-navpoint-viewport-mismatch'],submitted:0};return;}
    const sink=this.sink();
    if(sink){
     // The compiled quads in the packet's viewport units: a 'screen' layer of that size; texel x colour as the tinted copies.
     const r=sink.begin('navpoints',NAVPOINT_LAYER);sink.layer('navpoints').screenSize=[compiled.viewport[0],compiled.viewport[1]];
     for(const q of compiled.quads){const image=images.get(q.texture);r.save();if(q.clip){r.beginPath();r.rect(...q.clip);r.clip();}r.globalAlpha=q.rgba[3];r.drawImage(sink.tintProxy(image,[q.rgba[0]*255,q.rgba[1]*255,q.rgba[2]*255,255],{linear:true,modulate:true}),...q.source,...q.destination);r.restore();}
     this.diagnostics={ready:true,missing:[],submitted:compiled.quads.length,sink:true};return;
    }
    const c=this.ctx;c.setTransform(width*dpr/compiled.viewport[0],0,0,height*dpr/compiled.viewport[1],0,0);
    for(const q of compiled.quads){
     const image=images.get(q.texture),key=compiled.textures[q.texture].sha256+':'+q.rgba.slice(0,3).join(',');let tinted=this.tints.get(key);
     if(!tinted){
      tinted=document.createElement('canvas');tinted.width=image.width;tinted.height=image.height;const x=tinted.getContext('2d');x.drawImage(image,0,0);
      const pixels=x.getImageData(0,0,tinted.width,tinted.height);for(let i=0;i<pixels.data.length;i+=4)for(let j=0;j<3;j++)pixels.data[i+j]=Math.round(pixels.data[i+j]*q.rgba[j]);x.putImageData(pixels,0,0);if(this.tints.size>=64)this.tints.delete(this.tints.keys().next().value);this.tints.set(key,tinted);
     }
     c.save();if(q.clip){c.beginPath();c.rect(...q.clip);c.clip();}c.globalAlpha=q.rgba[3];c.drawImage(tinted,...q.source,...q.destination);c.restore();
    }
    this.diagnostics={ready:true,missing:[],submitted:compiled.quads.length};
   }).catch(error=>{if(this.current===compiled){this.clear();this.diagnostics={ready:false,missing:[error.message],submitted:0};}});
  }
  // The labels' glyph and icon quads in a w x h screen (each quad keeps its label): the presented view's canvas or a tile's cell.
  layout(labels,w,h){
   const D=globalThis.HaloPlayerNavpointFont,P=globalThis.HaloPlayerNavpointProjection,icons=globalThis.HaloPlayerNavpointIcons;
   const projection=P.create(w,h,globalThis.HaloHudProjection),quads=[],iconQuads=[];let missingGlyphs=0,missingIcons=0,distanceLayout=0;
   for(const label of labels){
    // 1802F3B74: sprite quad (-0.5w..0.5w, 0..h), origin bottom centre, scale = distance
    // scale x 0.5 (1802F3F3F); the text then moves up by the drawn height (1802F3F5D, 4406).
    let offsetY=0;const sprite=label.iconSprite>=0?icons?.sprites?.[label.iconSprite]:null;
    const spriteGeometry=g=>({quads:[{g,x:-g.w*.5,y:0,w:g.w,h:g.h}],bounds:[-g.w*.5,0,g.w*.5,g.h]});
    if(label.iconSprite>=0&&!(sprite&&this.iconReady))missingIcons++;
    else if(sprite){
     const s=label.scale*.5;
     // Icon colour: status 1..4 -> skin colours 24..27, else relation (iconColor, 1802F3FA6..3FDA).
     iconQuads.push(...projection.quads(spriteGeometry(sprite),label.screen[0]*w,label.screen[1]*h,s,null,0,label.edgeFacing).map(q=>({...q,color:label.iconColor??label.color,alpha:label.alpha,label})));
     offsetY=-sprite.h*s;
    }
    if(label.text){
     const geometry=textGeometry(label.text,D);missingGlyphs+=geometry.missing;
     quads.push(...projection.quads(geometry,label.screen[0]*w,label.screen[1]*h,label.scale,label.clipX0,offsetY).map(q=>({...q,color:label.color,alpha:label.alpha,label})));
     // 1802F440F..4453: the secondary sprite moves up by the text bounds height x entry scale.
     offsetY-=(geometry.bounds[3]-geometry.bounds[1])*label.scale;
    }else if(label.distanceText){
     // 1802F40C6..42B5: "%.1fm" readout, font slot 6, text scale x 0.75 (1802F41D1..41E1), laid out
     // by 2F0E04 in a box (+0x964 + w) x reveal wide. That box/anchor is not reproduced: the text
     // takes the entry text position and is drawn only when fully revealed.
     if(label.distanceReveal===1){const geometry=textGeometry(label.distanceText,D);missingGlyphs+=geometry.missing;
      quads.push(...projection.quads(geometry,label.screen[0]*w,label.screen[1]*h,label.scale*.75,null,offsetY).map(q=>({...q,color:label.color,alpha:label.alpha,label})));}
     distanceLayout++;
    }
    // 1802F4501..4533: secondary sprite E+0x8 from sequence 0, scale x 0.5, above icon and text,
    // relation colour (0x1B while status is 4, 1802F457F).
    const secondary=label.secondarySprite>=0?icons?.sequence0?.[label.secondarySprite]:null;
    if(label.secondarySprite>=0&&!(secondary&&this.iconReady))missingIcons++;
    else if(secondary)iconQuads.push(...projection.quads(spriteGeometry(secondary),label.screen[0]*w,label.screen[1]*h,label.scale*.5,null,offsetY).map(q=>({...q,color:label.color,alpha:label.alpha,label})));
   }
   return {quads,iconQuads,missingGlyphs,missingIcons,distanceLayout};
  }
  drawRuntime(replay,frame,roster,key){
   this.current=null;this.clear();
   const D=globalThis.HaloPlayerNavpointFont,P=globalThis.HaloPlayerNavpointProjection,skin=globalThis.HaloPlayerNavpointData?.maps?.[replay.map.sha256.toLowerCase()]?.skins.find(s=>s.type===0);
   if(!D||!P||!skin){this.diagnostics={ready:false,missing:['runtime-navpoint-font-or-skin'],submitted:0};return;}
   // P: build the glyph WebGL surface when its atlas loads (the film's first
   // frames), not inside the first frame that shows a label. Same inputs; a
   // failure leaves it unset so the draw below retries and reports as before.
   const warm=(name,image,options)=>{try{this[name]??=new P.GlyphSurface(image,options);}catch{}};
   if(!this.fontImage){this.fontImage=new Image();this.fontImage.onload=()=>{if(P)warm('glyphSurface',this.fontImage);this.fontReady=true;this.invalidate();};this.fontImage.src=D.atlas;}
   if(!this.fontReady){this.diagnostics={ready:false,missing:['runtime-navpoint-font-loading'],submitted:0};return;}
   this.runtimeState??=createRuntimeState();
   const resolved=resolveNameTarget(replay,frame,roster,key);frame={...frame,targetPlayerId:resolved.playerId};
   const stepped=stepRuntimeNavpoints(this.runtimeState,{...frame,filmHash:replay.film?.sha256,mapHash:replay.map.sha256},roster,key,skin,text=>textWidth(text,D));
   const labels=stepped.labels,w=this.canvas.clientWidth,h=this.canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
   this.canvas.width=Math.round(w*dpr);this.canvas.height=Math.round(h*dpr);const c=this.ctx;c.setTransform(dpr,0,0,dpr,0,0);
   if(!(w>0&&h>0)){this.diagnostics={ready:false,missing:['runtime-navpoint-viewport'],submitted:0};return;}
   const icons=globalThis.HaloPlayerNavpointIcons;
   if(icons&&!this.iconImage){this.iconImage=new Image();this.iconImage.onload=()=>{warm('iconSurface',this.iconImage,{textureRgb:true});this.iconReady=true;this.invalidate();};this.iconImage.src=icons.image;}
   const {quads,iconQuads,missingGlyphs,missingIcons,distanceLayout}=this.layout(labels,w,h);
   const sink=this.sink();
   try{
    if(sink){
     // The glyph surfaces' quads as raw commands: points in stage pixels (a 'screen' layer of the stage size), the atlas
     // rect after the reveal cut, the label colour (linear bytes) on the run; icons modulate the texel (textureRgb).
     const r=sink.begin('navpoints',NAVPOINT_LAYER);sink.layer('navpoints').screenSize=[w,h];
     const push=(list,image,modulate)=>{for(const q of list){const g=q.g,cut=q.cut||0;sink.constructor.pushQuad(r,{source:image,points:q.points.map(p=>[p.x,p.y]),sx:g.x+g.w*cut,sy:g.y,sw:g.w*(1-cut),sh:g.h,color:[q.color>>16&255,q.color>>8&255,q.color&255,255],linear:true,modulate,alpha:Number.isFinite(q.alpha)?q.alpha:1});}};
     push(iconQuads,this.iconImage,true);push(quads,this.fontImage,false);
    }else{
    if(iconQuads.length){this.iconSurface??=new P.GlyphSurface(this.iconImage,{textureRgb:true});c.drawImage(this.iconSurface.draw(iconQuads,w,h,dpr),0,0,w,h);}
    if(quads.length){this.glyphSurface??=new P.GlyphSurface(this.fontImage);c.drawImage(this.glyphSurface.draw(quads,w,h,dpr),0,0,w,h);}
    }
    this.diagnostics={ready:true,missing:[],submitted:labels.length,glyphQuads:quads.length,missingGlyphs,source:'animated-frame',font:D.font,fontSlot:6,pointSize:D.pointSize,dpi:D.dpi,emPixels:D.emPixels,projection:'per-glyph-vertices',textOrigin:'glyph-bounds-center-bottom',distanceUnits:'world',labels:labels.map(({playerId,text,targeted,scale,range,alpha,nameFade})=>({playerId,text,targeted,scale,range,alpha,nameFade})),nameTarget:resolved,fadeState:{reset:stepped.reset,unresolved:[...stepped.unresolved,...(distanceLayout?['distance-text-layout-2f0e04']:[])],...stepped.temporal},iconQuads:iconQuads.length,missingIcons,nativeImageParity:false,
     distanceReadout:labels.filter(l=>l.distanceText).map(l=>({datum:l.datum??l.playerId,text:l.distanceText,reveal:l.distanceReveal}))};
   }catch(error){this.diagnostics={ready:false,missing:[error.message],submitted:0};}
  }
  // A multi-view tile player's labels (app.js updateTileNavpoints; native tiles, 12-03: the grid showed no teammate call signs): that
  // player's teammates' call signs and objective navpoints from the tile's label packet (preview.js nativeTileViewList, built with the
  // tile's own camera), stepped by a runtime of the player's own (fades, name target), recorded as a page HUD layer of the player
  // (native-page-hud.js layer groups) that the host draws in the player's cell. A label at its projected point is anchored to its
  // world point, so the host keeps it on the head with the tile's camera between packets; the layer is begun again only when the
  // picture changes beyond what the anchors carry (text, fade, icon, colour, a point moved 10 cm), as the page groups go in turn.
  drawTile(playerId,replay,frame,roster,key,size){
   const sink=globalThis.HaloNativePageHud;if(!sink?.active?.())return null;
   const id=String(playerId),name='navpoints:'+id,layer={...NAVPOINT_LAYER,player:id};
   const D=globalThis.HaloPlayerNavpointFont,P=globalThis.HaloPlayerNavpointProjection,skin=globalThis.HaloPlayerNavpointData?.maps?.[replay.map.sha256.toLowerCase()]?.skins.find(s=>s.type===0);
   const w=Array.isArray(size)?size[0]:0,h=Array.isArray(size)?size[1]:0;
   if(!frame||!D||!P||!skin||!(w>0&&h>0)||String(frame.selectedPlayerId)!==id){this.clearTile(id);return null;}
   if(!this.fontImage){this.fontImage=new Image();this.fontImage.onload=()=>{this.fontReady=true;this.invalidate();};this.fontImage.src=D.atlas;}
   const icons=globalThis.HaloPlayerNavpointIcons;
   if(icons&&!this.iconImage){this.iconImage=new Image();this.iconImage.onload=()=>{this.iconReady=true;this.invalidate();};this.iconImage.src=icons.image;}
   if(!this.fontReady)return null;
   this.tiles??=new Map();let t=this.tiles.get(id);if(!t)this.tiles.set(id,t={state:createRuntimeState(),frame:null,picture:null,diagnostics:null});
   if(t.frame===frame&&t.w===w&&t.h===h&&t.iconReady===!!this.iconReady)return t.diagnostics;
   t.frame=frame;t.w=w;t.h=h;t.iconReady=!!this.iconReady;
   const resolved=resolveNameTarget(replay,frame,roster,key);
   const stepped=stepRuntimeNavpoints(t.state,{...frame,targetPlayerId:resolved.playerId,filmHash:replay.film?.sha256,mapHash:replay.map.sha256},roster,key,skin,text=>textWidth(text,D));
   const labels=stepped.labels;
   // Anchored: drawn at the projection of its own point (not the edge fold's clamped position) with that point known.
   // A player's label also carries a follow key (its slot + 1): the host moves it to that player's head point of each presentation
   // (renderer-present anchorPoints, preview.js nativeTileAnchorPoints), so it stays on a running player between layer packets
   // (12-10 "names over players' heads don't move smoothly": the point was re-sent only per 0.1 wu moved, and only on the layer's turn).
   const followOf=new Map((frame.entries||[]).filter(e=>Number.isInteger(e.slot)&&e.slot>=0).map(e=>[e.playerId,e.slot+1]));
   const anchorOf=l=>!(l.edge&&l.screen===l.edge.screen)&&finite(l.world)&&l.world.length===3&&finite(l.screen)?[l.world[0],l.world[1],l.world[2],l.screen[0]*w,l.screen[1]*h,l.playerId!=null?followOf.get(l.playerId)??0:0]:null;
   // A followed point needs no new layer for small moves (the host carries it); a coarse 1 wu step still refreshes its fallback point.
   const q=x=>Number.isFinite(x)?Math.round(x*10):null,picture=JSON.stringify([w,h,t.iconReady,labels.map(l=>{const a=anchorOf(l);
    return [l.playerId??l.datum,l.text,l.distanceReveal===1?l.distanceText:null,l.iconSprite,l.secondarySprite,l.color,l.iconColor,Math.round((l.alpha??1)*20),l.clipX0==null?null:Math.round(l.clipX0),q(l.scale),a?a.slice(0,3).map(x=>a[5]?Math.round(x):q(x)):l.screen.map(v=>Math.round(v*400))];})]);
   t.diagnostics={player:id,labels:labels.map(({playerId,text,targeted,alpha,nameFade})=>({playerId,text,targeted,alpha,nameFade})),nameTarget:resolved,reset:stepped.reset};
   if(picture===t.picture)return t.diagnostics;
   t.picture=picture;
   const {quads,iconQuads}=this.layout(labels,w,h),r=sink.begin(name,layer);sink.layer(name).screenSize=[w,h];
   const push=(list,image,modulate)=>{for(const g0 of list){const g=g0.g,cut=g0.cut||0;sink.constructor.pushQuad(r,{source:image,points:g0.points.map(p=>[p.x,p.y]),sx:g.x+g.w*cut,sy:g.y,sw:g.w*(1-cut),sh:g.h,color:[g0.color>>16&255,g0.color>>8&255,g0.color&255,255],linear:true,modulate,alpha:Number.isFinite(g0.alpha)?g0.alpha:1});
    const anchor=g0.label?anchorOf(g0.label):null;if(anchor&&r.commands.length)r.commands[r.commands.length-1].anchor=anchor;}};
   if(this.iconReady)push(iconQuads,this.iconImage,true);push(quads,this.fontImage,false);
   t.diagnostics.quads=r.commands.length;return t.diagnostics;
  }
  // A player gone from the grid (or with no packet): the layer emptied once (the host drops that picture), the runtime forgotten.
  clearTile(playerId){const id=String(playerId),t=this.tiles?.get(id);if(!t)return;this.tiles.delete(id);const sink=globalThis.HaloNativePageHud;if(t.picture&&sink?.active?.())sink.begin('navpoints:'+id,{...NAVPOINT_LAYER,player:id});}
  tileDiagnostics(){return this.tiles?[...this.tiles.values()].map(t=>t.diagnostics):[];}
  update(replay,clock,order,selectedPlayerId,view,roster,viewKey,frame=null){
   this.current=null;
   const context=JSON.stringify([replay.film?.sha256,replay.map?.sha256,selectedPlayerId,view]);
   if(this.runtimeContext!==undefined&&this.runtimeContext!==context)this.resetRuntime('view-change');
   this.runtimeContext=context;
   if(!replay.nativePlayerNavpoints&&frame&&viewKey&&frame.clock===clock&&frame.order===order&&frame.selectedPlayerId===selectedPlayerId&&frame.view===view){this.drawRuntime(replay,frame,roster,[clock,order]);return this.diagnostics;}
   const input=sample(replay,clock,order,selectedPlayerId,view,viewKey);
   const compiled=input.ready?compile(input.packet,roster,[clock,order]):{ready:false,missing:input.missing,quads:[]};
   this.draw(compiled);return this.diagnostics;
  }
 }
 return {sample,compile,runtimeLabels,createRuntimeState,stepRuntimeNavpoints,textGeometry,textWidth,resolveNameTarget,runtimeTextQuads,Renderer};
});
