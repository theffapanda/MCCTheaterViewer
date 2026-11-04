import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const source=fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../web/slice/authored-lighting-playback.js'),'utf8');
const context=vm.createContext({window:{parent:{}},performance});
class ViewerExposureClock { sample(clock){return {tick:clock,fresh:false,advance:false};} }
const periodicTable=new Uint8Array(12*1024);let dynamicFrame;
const exportsByModule={
 './native-object-lighting.js':{NativeObjectLighting:class{},nativePeriodicTable:()=>periodicTable},
 './native-frame-state.js':{NativeFrameState:class{}},
 './native-world-pass.js':{NativeWorldPass:class{}},
 './viewer-exposure-state.js':{ViewerExposureClock,seedViewerExposure(){}},
 './gpu-log.js':{gpuLog(){}},
 './motion-blur-history.mjs':{motionBlurAvailability:{supported:false}},
 './area-screen-effects.js':{cameraEyeForward:()=>({eye:[0,0,0],forward:[0,0,-1]}),accumulateAreaScreenEffects:()=>({screen:[0],applied:0,unsupported:[]})},
 './native-dynamic-lights.js':{NativeDynamicLights:class{update(frame){dynamicFrame=frame;this.count=0;this.status={state:'ready'};}},viewScaleFromCamera:()=>1},
};
const module=new vm.SourceTextModule(source,{context});
await module.link(specifier=>{
 const values=exportsByModule[specifier];if(!values)throw Error('Unexpected import: '+specifier);
 return new vm.SyntheticModule(Object.keys(values),function(){for(const [name,value]of Object.entries(values))this.setExport(name,value);},{context});
});
await module.evaluate();
const {AuthoredLightingPlayback}=module.namespace;
context.window.parent.Halo3Postprocess=class {};
const renderer={getContext:()=>({})};
assert.ok(new AuthoredLightingPlayback(renderer,{}).objects,'normal playback must bind authored object materials');
context.window.HaloPrototype={objectLighting:false};
assert.equal(new AuthoredLightingPlayback(renderer,{}).objects,null,'explicit diagnostic opt-out remains available');
delete context.window.HaloPrototype;
const drawPhase={mark(){}};
const frame={scene:{background:null,overrideMaterial:null},worldCamera:{position:{toArray:()=>[0,0,0]}},clock:4200,viewKey:'first',drawPhaseTimings:drawPhase};
const instance=Object.create(AuthoredLightingPlayback.prototype);
let lightingFrame;
frame.foregroundPass={cameraFor(){}};
instance.objects={update(scene,options){lightingFrame={scene,...options};},status:{state:'ready'}};
instance.post={program:true};instance.view={};instance.frames={};instance.exposureClock=new ViewerExposureClock();
instance.local={program:{},programPreparation:{requireReady(){}},scene:{lightingSpatial:{bsps:[{index:0}]},cameraFx:{}},exposureWeight:1,exposure:1};
instance.api={Halo3Spatial:{locate:()=>({})},Halo3FinalComposite:{screenEffectBase:()=>({}),compositeParameters:()=>({}),hueColumns:()=>[]}};
instance.renderer={getContext:()=>({RGBA8:1}),domElement:{width:929,height:516}};
instance.world={draw(){}};instance.status={};instance.initialize=()=>({});
const output=instance.frameContext({nativeViewProjection:null},4200/60,{},frame,{cameraKey:'first'});
assert.equal(output.mapOptions.drawPhaseTimings,drawPhase,'the active frame must own native pass marks');
assert.equal(typeof output.mapOptions.drawWorld,'function');
assert.equal(lightingFrame.foregroundPass,frame.foregroundPass,'object lighting receives this frame\'s foreground projection');
assert.equal(lightingFrame.worldCamera,frame.worldCamera);
frame.dynamicLights={shots:[{clock:4200,weaponSlot:1}],weapons:[]};instance.objects.queries={};
instance.frameContext({nativeViewProjection:null},4200/60,{},frame,{cameraKey:'first'});
assert.equal(dynamicFrame.periodicTable,periodicTable,'attachment and material functions share the native periodic table');
assert.equal(dynamicFrame.shots,frame.dynamicLights.shots,'the shared firing inputs reach the view unchanged');
console.log('authored lighting frame context binds current world timing without a runtime reference error');
