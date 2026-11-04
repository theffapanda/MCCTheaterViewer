'use strict';
// Scoped off-screen navpoint arrow, native frame 10 of .local-smoke/native-compare-2026-10-29/
// native-filmcursor2990-0.5s.mp4 (Cyberdyne 6eef7f40, game tick 2980, The FFA Panda, BR zoomed).
// Native draws one yellow right-pointing arrow, tip at (1138,424) of 1280x720 (2560x1440 / 2).
// It is the ally seajaybee4656 (slot 5, team 1 like the viewer): replicated status byte 1 at
// [2975,46423] (firing; his rounds drop 15->14->13 at native ticks 2976/2980) -> E+0x10 |= 4
// (18020241E..20244B) -> status 2 (2DD074) -> icon colour 0x18+1 = 25 (1802F3FA6..3FDA), FFFF19.
// Gate 1802F3E4D..3E77: status != -1 and [[tls+0x110]+0xB4] == 1 -> radius 0.8 (1802F3E9F) into
// 2F2424, which projects with the CURRENT render camera ([1846BB978]+8, the zoomed one: 2A70A4
// over the viewport rect +0x38) after the 75-degree fold 2F2804, and moves a point outside the
// 0.8 ellipse (or behind) onto it with overflow > 0 (1802F267E..26C1). 1802F3F0B..3F24 then draws
// the icon (edge-facing, 2EE0D8) although the point is off screen. HippieRager (slot 2, no status)
// is off screen too and gets nothing, as in native.
// Inputs below are the native recording's values at tick 2980 (CAMR camera = observer +0x11C/
// +0x144/+0x150/+0x15C; seajaybee unit e3e40175 node 15 'head'), so no recording is needed here.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{pathToFileURL}=require('node:url');
const web=path.join(__dirname,'../web');
const N=require(path.join(web,'halo3-player-navpoints.js')),R=require(path.join(web,'player-navpoint-renderer.js')),P=require(path.join(web,'player-navpoint-projection.js'));
const {forReplay}=require(path.join(web,'roster.js'));
const hudContext={window:{}};vm.runInNewContext(fs.readFileSync(path.join(web,'hud-projection.js'),'utf8'),hudContext);
const dataContext={};vm.runInNewContext(fs.readFileSync(path.join(web,'player-navpoint-data.js'),'utf8'),dataContext);
const iconContext={};vm.runInNewContext(fs.readFileSync(path.join(web,'player-navpoint-icon-data.js'),'utf8'),iconContext);
const CYBERDYNE='ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6';
const skin=dataContext.HaloPlayerNavpointData.maps[CYBERDYNE].skins.find(s=>s.type===0);
const camera={position:[-13.169873237609863,7.783642292022705,2.9228761196136475],forward:[0.9812096953392029,-0.19050855934619904,-0.030559837818145752],
 up:[0.029999684542417526,-0.0058243307285010815,0.9995328783988953],observerHorizontalFov:0.8290314078330994};
const seajayHeadNode=[-3.740013837814331,0.4335021674633026,1.861939549446106];
const NATIVE_TIP=[1138,424],W=1280,H=720;
const roster=forReplay({roster:['The FFA Panda','JSkywalker21','HippieRager','AuciiX','Juice Bxes','seajaybee4656'].map((gamertag,slot)=>({slot,identifier:'p'+slot,gamertag,serviceTag:'',clock:0,order:0}))});
const inputs=status=>({schema:'halo3-player-navpoint-inputs/v1',records:[{key:[2938,45891],playerSlot:5,status:0},...(status?[{key:[2975,46423],playerSlot:5,status:1}]:[])]});
(async()=>{
 const {nativeWorldProjection}=await import(pathToFileURL(path.join(web,'slice/first-person-fov.mjs')).href);
 // The viewer's world camera (preview.js applyNativeWorld): three.js perspective from fovY/aspect.
 function viewProjection(horizontalFov){
  const world=nativeWorldProjection({horizontalFovRadians:horizontalFov,viewport:{width:W,height:H}}),ty=Math.tan(world.fovY/2),tx=ty*world.aspect;
  const f=camera.forward,u=camera.up,r=[f[1]*u[2]-f[2]*u[1],f[2]*u[0]-f[0]*u[2],f[0]*u[1]-f[1]*u[0]],n=world.near,fa=world.far;
  return p=>{const d=p.map((v,k)=>v-camera.position[k]),z=d[0]*f[0]+d[1]*f[1]+d[2]*f[2];
   return {x:(d[0]*r[0]+d[1]*r[1]+d[2]*r[2])/z/tx,y:(d[0]*u[0]+d[1]*u[1]+d[2]*u[2])/z/ty,z:(fa+n)/(fa-n)-2*fa*n/((fa-n)*z)};};
 }
 const yawSigns=new Map(),math={atan2f:Math.atan2,sqrtf:Math.sqrt,sinf:Math.sin,cosf:Math.cos};
 // preview.js label entry: head + 0.05 (2023ED), navpointScreen / navpointEdge (2F2804 + 2F2424).
 function frame(project,status,clock=2980){
  const head=[seajayHeadNode[0],seajayHeadNode[1],Math.fround(Math.fround(seajayHeadNode[2])+Math.fround(.05))];
  const delta=head.map((v,k)=>v-camera.position[k]),ndc=project(head);
  const folded=N.clampDirection({direction:delta,forward:camera.forward,maximumAngle:Math.fround(1.3089969158172607),previousYawSign:yawSigns.get(5)??0},math);yawSigns.set(5,folded.yawSign);
  const behind=delta[0]*camera.forward[0]+delta[1]*camera.forward[1]+delta[2]*camera.forward[2]<0;
  const fn=project(camera.position.map((v,k)=>v+folded.direction[k])),e=N.edgeClamp(fn.x,fn.y,behind);
  const entry={playerId:'p5',slot:5,enemy:false,dead:false,range:Math.hypot(...delta),screen:[(ndc.x+1)/2,(1-ndc.y)/2],onScreen:ndc.z>=-1&&ndc.z<=1&&Math.abs(ndc.x)<=1&&Math.abs(ndc.y)<=1,
   statusByte:N.navpointInputAt(N.navpointInputIndex(inputs(status)),5,[clock,Infinity]).statusByte,edge:{screen:[(e.x+1)/2,(1-e.y)/2],overflow:e.overflow,behind},world:head,waypoint:2,engineOverride:{}};
  return {clock,order:Infinity,selectedPlayerId:'p0',view:'first',entries:[entry],objectiveEntries:[],camera:{position:camera.position,forward:camera.forward},targetPlayerId:null,tickRate:30};
 }
 const step=(f,state=R.createRuntimeState('seek'))=>R.stepRuntimeNavpoints(state,{...f,filmHash:'6eef7f40',mapHash:CYBERDYNE},roster,[f.clock,Infinity],skin,()=>0);
 const zoomed=viewProjection(camera.observerHorizontalFov);
 // 1. Scoped, status active: one edge-facing yellow icon on the 0.8 ellipse at the native tip.
 let f=frame(zoomed,true);
 assert.equal(f.entries[0].onScreen,false,'Zoomed BR view: the ally is off screen (NDC x > 1)');
 assert.ok(f.entries[0].edge.overflow>0,'2F2424 radius 0.8: overflow > 0');
 let out=step(f);
 assert.equal(out.labels.length,1);
 const arrow=out.labels[0];
 assert.equal(arrow.playerId,'p5');assert.equal(arrow.edgeFacing,true);assert.equal(arrow.iconSprite,0);assert.equal(arrow.status,2);assert.equal(arrow.text,'');
 assert.equal(arrow.iconColor,skin.colors[25]);assert.equal(skin.colors[25],0xFFFF19,'chud globals colour 25 is the yellow of native frame 10');
 const px=[arrow.screen[0]*W,arrow.screen[1]*H];
 assert.ok(Math.hypot(px[0]-NATIVE_TIP[0],px[1]-NATIVE_TIP[1])<3,'Anchor on the 0.8 ellipse at the native arrow tip: '+px.map(v=>v.toFixed(1)));
 // Held across ticks: the replicated byte stays 1 until its next record.
 const held=R.createRuntimeState('seek');for(let t=2976;t<=2980;t++)out=step(frame(zoomed,true,t),held);
 assert.equal(out.labels.length,1);assert.equal(out.labels[0].edgeFacing,true);
 // 2. No status: the gate leaves radius 0, the off-screen entry draws nothing (1802F3F0B..3F24).
 assert.equal(step(frame(zoomed,false)).labels.length,0,'Off-screen ally without status gets no arrow');
 // 3. Unzoomed (profile 95 degrees = 2 x 47.5): the same ally is inside the 0.8 ellipse, an ordinary icon.
 f=frame(viewProjection(95*Math.PI/180),true);
 assert.equal(f.entries[0].onScreen,true);assert.equal(f.entries[0].edge.overflow,0);
 out=step(f);assert.equal(out.labels.length,1);assert.equal(out.labels[0].edgeFacing,false);
 // 4. Edge-facing quad (1802F3B74 sprite, 2EE0D8 parent): tip side (sprite bottom, local y = 0) faces
 // outward to the right; drawn height = sprite h x 0.5 x distance scale through the HUD projection.
 const sprite=iconContext.HaloPlayerNavpointIcons.sprites[0],projection=P.create(W,H,hudContext.window.HaloHudProjection);
 const quads=projection.quads({quads:[{g:sprite,x:-sprite.w*.5,y:0,w:sprite.w,h:sprite.h}],bounds:[-sprite.w*.5,0,sprite.w*.5,sprite.h]},px[0],px[1],arrow.scale*.5,null,0,true);
 assert.equal(quads.length,1);const q=quads[0].points,mid=(a,b)=>[(a.x+b.x)/2,(a.y+b.y)/2],top=mid(q[0],q[1]),bottom=mid(q[2],q[3]);
 assert.ok(bottom[0]-top[0]>20&&Math.abs(bottom[1]-top[1])<6,'Sprite bottom (tip) points right, toward the screen edge');
 assert.ok(Math.hypot(bottom[0]-px[0],bottom[1]-px[1])<1,'Tip edge sits on the anchor');
 const depth=Math.hypot(bottom[0]-top[0],bottom[1]-top[1]);
 assert.ok(depth>24&&depth<30,'Arrow depth along the edge normal ~26 px as native (1112..1138): '+depth.toFixed(1));
 console.log('Scoped navpoint edge arrow: native 6eef7f40 tick 2980 ally status arrow, gate, zoomed projection and edge-facing quad passed.');
})().catch(e=>{console.error(e);process.exit(1);});
