#!/usr/bin/env node
// Workstream C: objects whose render method sets "use custom setting" (render flags bit 1) get the
// map's custom atmosphere setting every frame (NativeObjectLighting.syncAtmosphere), the same
// per-material selection LocalScene.bindNativeMaterial applies to map parts. The value assigned
// at bind time is only the initial (disabled) placeholder.
'use strict';
const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const source=fs.readFileSync(path.resolve(__dirname,'..','web','slice','native-object-lighting.js'),'utf8');
const N=vm.runInNewContext(source.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'')+'\nNativeObjectLighting',{Float32Array,Math,Number,Set,Map,Array,String,Object,Error,T:{},window:{HaloPrototype:{}},globalThis:{}});
const disabled=new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),frame=Float32Array.from({length:28},(_,i)=>i+1);
const custom=Array.from({length:28},(_,i)=>100+i),calls=[];
class LocalScene{static atmosphereBlendConstants(settings,weights,realSun){calls.push({settings,weights,realSun});return Float32Array.from(custom);}}
const local=new LocalScene();
Object.assign(local,{frameAtmosphere:frame,frameEye:[1,2,3],nativeCameraLocation:{bsp:0},nativeRealSun:{resolved:false},scene:{atmosphere:{settings:[{flags:0,name:'plain'},{flags:1,name:'needs real sun'},{flags:3,name:'overrides'}]}}});
const lighting=Object.create(N.prototype);
const entry=(fogCustom)=>({fogCustom,uniforms:{objectAtmosphere:{value:fogCustom===null?null:new Float32Array(disabled)}}});
const plain=entry(0),needsSun=entry(1),overrides=entry(2),ordinary=entry(null);ordinary.uniforms.objectAtmosphere.value=null;
Object.assign(lighting,{local,disabledAtmosphere:disabled,frameAtmosphere:new Float32Array(28),fogEye:{value:{fromArray(a){this.v=a;}}},fogEyeValid:{value:false},customAtmospheres:new Map(),entries:new Map([['a',plain],['b',needsSun],['c',overrides],['d',ordinary]])});
lighting.syncAtmosphere();
assert.deepEqual(Array.from(lighting.frameAtmosphere),Array.from(frame),'ordinary materials share the frame atmosphere');
assert.deepEqual(Array.from(plain.uniforms.objectAtmosphere.value),custom,'custom setting 0 is applied, not disabled');
assert.deepEqual(Array.from(overrides.uniforms.objectAtmosphere.value),custom,'setting with flags 1|2 is applied');
assert.deepEqual(Array.from(needsSun.uniforms.objectAtmosphere.value),Array.from(disabled),'flags 1 without bit 1 and an unresolved real sun: disabled, as for map parts');
assert.equal(calls.length,2);assert.deepEqual(calls[0].weights,[1]);
local.nativeRealSun={resolved:true};lighting.syncAtmosphere();
assert.deepEqual(Array.from(needsSun.uniforms.objectAtmosphere.value),custom,'resolved real sun: applied');
assert.ok(source.includes('this.objects?.syncAtmosphere()')||fs.readFileSync(path.resolve(__dirname,'..','web','slice','authored-lighting-playback.js'),'utf8').includes('this.objects?.syncAtmosphere()'),'playback syncs object atmospheres every frame');
console.log('object custom fog: per-material custom atmosphere settings applied each frame (map rule), placeholder replaced, real-sun gate kept');
