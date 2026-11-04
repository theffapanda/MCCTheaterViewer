'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {defaults,bind,readBindings}=require('../web/presentation.js');
const bindings={...defaults};
assert.match(bind(bindings,'cleanFeed','KeyI'),/already used/);
assert.equal(bindings.cleanFeed,'KeyH');
assert.match(bind(bindings,'cleanFeed','KeyW'),/reserved/);
assert.match(bind(bindings,'cleanFeed','Escape'),/reserved/);
assert.equal(bind(bindings,'playerInfo',null),null);
assert.equal(bind(bindings,'cleanFeed','KeyI'),null);
assert.equal(bind(bindings,'playerInfo','KeyH'),null);
assert.deepEqual(readBindings(JSON.parse(JSON.stringify(bindings))),bindings,'swapped keys survive restart');
assert.deepEqual(readBindings({cleanFeed:'KeyW'}),defaults,'invalid saved bindings recover');
assert.deepEqual(readBindings({cleanFeed:'KeyI'}),defaults,'duplicate saved bindings recover');

const source=fs.readFileSync(require.resolve('../web/app.js'),'utf8');
const camera={center:[10,20,30],scale:42,azimuth:1,elevation:.5,mode:'3d'};
const controls={follow:{checked:true},deselectPlayer:{disabled:false},stage:{clientWidth:800,clientHeight:600},playerLabels:{checked:true}};
let navpointArgs;
const playerNavpoints={canvas:{hidden:false},diagnostics:{submitted:1},update(...args){navpointArgs=args;this.diagnostics.submitted=args[3]==null?0:1;}};
const context=vm.createContext({camera,controls,document:{body:{classList:{toggle(){}}}},presentation:{cleanFeed:false},
 playerNavpoints,playerInfoVisible:()=>true,window:{HaloPlayerNavpointRenderer:{runtimeLabels:()=>[{}]}},order:Infinity,
 markPlaybackInteraction(){},P:{stateAt(){return {controlled:[]};}},options(){return {};},replay:{},clock:50,
 followCamera:false,freeCamera:false,animatedBeta:{enabled:true,orbiting:true},activeDeath(){return null;},eventTimeline:{select(){}},updatePanels(){}});
vm.runInContext(`let selected='one',cameraTarget='one',lastPanelTime=1,lastHeatAt=1,dirty=false,followSmooth={},lastCameraTick=1,snapshot={},fitted=false;
const $=id=>controls[id];const cameraPlayerId=()=>selected??cameraTarget;const selectedState=()=>snapshot.controlled?.find(s=>s.track.playerId===selected);
let navpointView='map',navpointCanvasEmpty=false;const navpointRoster={},navpointSkin={};
${source.slice(source.indexOf('    const syncNavpointVisibility='),source.indexOf("    $('playerLabels').addEventListener"))}
${source.slice(source.indexOf('    function updatePlayerNavpoints('),source.indexOf('    window.HaloPlayerNavpointDiagnostics='))}
${source.slice(source.indexOf('    function focus()'),source.indexOf('    function stopFollowCamera()'))}
globalThis.read=()=>({selected,target:cameraPlayerId(),clock});globalThis.clear=deselectPlayer;globalThis.select=selectPlayer;globalThis.navpoints=updatePlayerNavpoints;`,context);
const before=JSON.stringify(camera);context.clear();
assert.equal(context.read().selected,null);assert.equal(context.read().target,'one');assert.equal(context.read().clock,50);
assert.equal(JSON.stringify(camera),before,'deselection preserves camera');assert.equal(controls.follow.checked,false);
assert.equal(playerNavpoints.canvas.hidden,true,'deselect immediately hides the retained team markers, including while paused');
context.navpoints('follow','view-key',{clock:50,order:Infinity,selectedPlayerId:'one',view:'follow'});
assert.equal(navpointArgs[3],null,'marker perspective does not inherit the camera target');
assert.equal(navpointArgs[7],null,'retained player marker packet is discarded');
context.select('two');assert.equal(context.read().selected,'two');assert.equal(context.read().target,'two');
assert.equal(playerNavpoints.canvas.hidden,false,'reselecting restores player markers');
const markerFrame={clock:50,order:Infinity,selectedPlayerId:'two',view:'follow'};
context.navpoints('follow','view-key',markerFrame);assert.equal(navpointArgs[3],'two');assert.equal(navpointArgs[7],markerFrame);
context.presentation.cleanFeed=true;context.select('one');context.clear();assert.equal(context.read().selected,'two','clean feed prevents accidental selection changes');

// Exercise the app's audio routing with a retained visual target after deselection.
let audioState;
Object.assign(context,{weaponAudio:{enabled:true,setTimeline(){},update(state){audioState=state;}},
 audioPerspective:{value:'player'},audioSettings:{open:false},document:{hidden:false,body:{classList:{toggle(){}}}},
 playing:true,rate:60,order:Infinity,transportBlocked:()=>false,overlay:{clientHeight:600},
 R:{basis:()=>[1,0,0,0,1,0,0,0,1]},playerTimeline:()=>({frame:()=>({direction:[0,1,0]})})});
controls.speed={value:'1'};
context.replay.tracks=[{id:7,slot:0,playerId:'two'}];
context.P.sampleTrack=track=>({track,position:[1,2,3]});
vm.runInContext(source.slice(source.indexOf('    function syncAudio()'),source.indexOf('    // The display loop already'))+'\nglobalThis.sync=syncAudio;',context);
context.sync();assert.equal(audioState.personal,true);assert.equal(audioState.focusPlayerId,'two');
context.presentation.cleanFeed=false;context.clear();context.sync();
assert.equal(audioState.personal,false);assert.equal(audioState.focusPlayerId,null);assert.equal(audioState.focusTrack,undefined);
assert.deepEqual(Array.from(audioState.listener.position),[10,20,30+600/42/2],'unselected orbit listens at camera, not retained player');
const renderedListener={position:[80,90,100],forward:[1,0,0],up:[0,0,1]};
context.animatedBeta.audioListener=renderedListener;context.animatedBeta.orbiting=false;
for(const mode of ['2d','3d']){camera.mode=mode;context.sync();assert.equal(audioState.personal,false);assert.equal(audioState.listener,renderedListener);}
context.select('two');context.audioPerspective.value='camera';context.sync();
assert.equal(audioState.personal,false,'explicit camera perspective also applies in player camera views');
assert.equal(audioState.focusPlayerId,null);assert.equal(audioState.listener,renderedListener);
context.audioPerspective.value='player';context.sync();assert.equal(audioState.personal,true);
assert.deepEqual(Array.from(audioState.listener.position),[1,2,3.62],'reselecting restores player listening');

const animatedSource=fs.readFileSync(require.resolve('../web/animated-beta.js'),'utf8');
// Camera at [10,20,30], looking +X with +Z up (a rotated camera basis).
const preview={canRetainFrame:true,state:{frameIdentity:{viewMatrix:[0,0,-1,0,1,0,0,0,0,1,0,0,-20,-30,10,1]}}};
const iframe={hidden:false,style:{visibility:'visible'},contentWindow:{slicePreview:preview}};
const listenerContext=vm.createContext({iframe,enabled:true});
vm.runInContext(animatedSource.slice(animatedSource.indexOf('  const audioListener=()=>'),animatedSource.indexOf('  function deathDescriptors()'))+'\nglobalThis.read=audioListener;',listenerContext);
const actual=listenerContext.read();
assert.deepEqual(Array.from(actual.position),[10,20,30]);
assert.deepEqual(Array.from(actual.forward,v=>v||0),[1,0,0]);assert.deepEqual(Array.from(actual.up),[0,0,1]);
iframe.hidden=true;assert.equal(listenerContext.read(),null,'hidden animated camera cannot replace visible camera');

let circles=0;
const overlayContext=vm.createContext({presentation:{cleanFeed:true},playerInfoVisible:()=>false,$:()=>({checked:true}),
 overlay:{width:0,height:0,clientWidth:800,clientHeight:600},devicePixelRatio:1,
 ctx:{setTransform(){},clearRect(){},beginPath(){},arc(){circles++;},fill(){}},cssColor:()=> 'red',R:{project:()=>({x:10,y:10})},mapOverlayEmpty:true,hits:[]});
vm.runInContext(source.slice(source.indexOf('    function drawOverlay('),source.indexOf('    function updatePanels()'))+'\nglobalThis.draw=drawOverlay;',overlayContext);
const units=[{position:[1,2,3],track:{slot:0}},{position:[1,2,3],track:{slot:-1}}];
const view={camera:{mode:'2d'},clock:1,order:1,objectiveState:null};
overlayContext.draw(units,[[0,10],[0,10],[0,10]],view);assert.equal(circles,1,'clean tactical keeps living player dots only');
view.camera.mode='3d';overlayContext.draw(units,[[0,10],[0,10],[0,10]],view);assert.equal(circles,1,'clean orbit draws no overlay markers');

(async()=>{
 const {presentationLayerVisible}=await import('../web/slice/chud-pass.js');
 for(const presentation of [{cleanFeed:true,playerInfo:true},{cleanFeed:false,playerInfo:false}]){
  assert.equal(presentationLayerVisible({kind:'quads'},presentation),false);
  assert.equal(presentationLayerVisible({kind:'flash'},presentation),true,'physical damage effects remain');
 }
 assert.equal(presentationLayerVisible({kind:'quads'},{cleanFeed:false,playerInfo:true}),true);
 console.log('Presentation: shortcut persistence/conflicts, deselection/camera isolation, clean-feed selection lock, tactical dots and native HUD gating pass.');
})().catch(error=>{console.error(error);process.exitCode=1;});
