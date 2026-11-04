'use strict';
// Native mixer parity for desktop/web/replay-audio.js. Reference values come from MCC's own
// xaudio2_9redist.dll (5F39B8E9) driven with halo3.dll's setup by tools/native-audio-reference
// (fixtures/native-audio-reference.json); the engine-side rules are transcribed here from the
// halo3.dll b209d845 instructions cited in replay-audio.js, independently of its code.
// Usage: node desktop/tests/test-native-audio-mix.cjs
//        node desktop/tests/test-native-audio-mix.cjs --write-reverb-cases <acoustics.json> [out.json]
//   (writes the flat XAUDIO2FX_REVERB_I3DL2_PARAMETERS inputs for native-audio-reference build.ps1 -ReverbCases)
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const audio=require('../web/replay-audio.js');
const fixtures=path.join(__dirname,'fixtures'),f=Math.fround;

if(process.argv[2]==='--write-reverb-cases'){
 const acoustics=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));assert.equal(acoustics.schema,'mcc-acoustics/v1');
 const cases=Object.entries(acoustics.environments).map(([name,e])=>({name,frames:Math.ceil(48000*Math.min(8,(e.decayTime||1)*Math.max(1,e.decayHfRatio||1)*1.5+.4)),fullIr:0,...audio.nativeI3dl2FromEnvironment(e)}));
 const out=process.argv[4]||path.join(fixtures,'native-audio-reverb-cases.json');
 fs.writeFileSync(out,JSON.stringify(cases,null,1));console.log(`wrote ${cases.length} reverb cases to ${out}`);
 process.exit(0);
}

const ref=JSON.parse(fs.readFileSync(path.join(fixtures,'native-audio-reference.json'),'utf8'));
assert.equal(ref.schema,'mcc-native-audio-reference/v1');
const close=(a,b,tol,msg)=>assert.ok(Math.abs(a-b)<=tol,`${msg}: ${a} vs ${b}`);
let checked=0;

// 1. X3DAudioCalculate terms for the engine's emitter/listener (flags 0x1003D, 5.1).
assert.equal(ref.x3d.speakerMask,0x3F);assert.equal(ref.x3d.flags,audio.X3D_FLAGS);close(ref.x3d.speedOfSound,audio.X3D_SPEED_OF_SOUND,1e-4,'speed of sound');
let skippedNearAxis=0,worstMatrix=0;
for(const c of ref.x3d.cases){
 const t=audio.nativeX3dTerms(c.position,c.velocity),horizontal=Math.hypot(c.position[0],c.position[1]);
 assert.equal(t.lpfDirect,c.lpfDirect,'LPF direct coefficient');assert.equal(t.lpfReverb,c.lpfReverb,'LPF reverb coefficient');
 assert.equal(t.reverbLevel,c.reverbLevel,'reverb level');assert.equal(t.doppler,c.doppler,'X3DAudio Doppler factor');
 close(t.distance,c.distance,1e-6*Math.max(1,c.distance),'emitter distance');
 close(t.emitterVelocityComponent,c.emitterVelocityComponent,1e-5*Math.max(1,Math.abs(c.emitterVelocityComponent)),'emitter velocity component');
 // X3DAudio blends toward the overhead distribution for horizontal offsets under ~2e-6 wu (not ported).
 if(horizontal>0&&horizontal<2e-6){skippedNearAxis++;continue;}
 for(let s=0;s<c.channels;s++)for(let d=0;d<6;d++){const e=Math.abs(t.matrix[d]-c.matrix[d*c.channels+s]);worstMatrix=Math.max(worstMatrix,e);assert.ok(e<=2e-6,`matrix ${c.position} ch${s} dst${d}: ${t.matrix[d]} vs ${c.matrix[d*c.channels+s]}`);}
 checked++;
}
console.log(`X3DAudio terms: ${checked} cases (worst matrix error ${worstMatrix.toExponential(2)}; ${skippedNearAxis} near-axis cases skipped)`);

// 2. XAudio2 default matrices: 6->2 (slot 0 -> stereo master, 1801D7690 leaves it) and 1->6 (reverb).
const m62=ref.defaultMatrices.find(m=>m.source===6&&m.destination===2),m16=ref.defaultMatrices.find(m=>m.source===1&&m.destination===6);
assert.deepEqual(audio.NATIVE_DOWNMIX_51_TO_STEREO.flat().map(f),m62.matrix.map(f),'default 5.1 -> stereo downmix');
assert.deepEqual(m16.matrix,[1,1,0,0,0,0],'mono reverb submix -> FL and FR at 1 (L = R)');

// 3. 1801D4804 bleed and 1801D4958/1801D52A6/1801D547C composition over the reference matrices.
const bleed=(a,b,g0,g1)=>{ // instruction order of 1801D4804
 const p=f(f(b*b)+f(a*a)),x=f(f(a*g0)+f(b*g1)),y=f(f(b*g0)+f(x*g1)),q=f(f(y*y)+f(x*x));
 if(!(q>f(.001)))return [x,y];const s=f(Math.sqrt(f(p/q)));return [f(x*s),f(y*s)];
};
const g0=f(Math.sqrt(f(1-.03))),g1=f(Math.sqrt(f(.03)));
assert.deepEqual(audio.nativeBleedPair(1,0,g0,g1),bleed(1,0,g0,g1));
close(audio.nativeBleedPair(1,0,g0,g1)[1],.17066,1e-5,'full-left source bleeds into the right');
const centre=audio.nativeBleedPair(.5,.5,g0,g1);assert.ok(centre[1]>centre[0],'the right output uses the new left value (asymmetric)');
const quiet=audio.nativeBleedPair(.01,0,g0,g1);close(quiet[0],f(.01*g0),1e-9,'no renormalization at power <= 0.001');
let composed=0;
for(const c of ref.x3d.cases.filter(c=>c.channels===1&&!(Math.hypot(c.position[0],c.position[1])>0&&Math.hypot(c.position[0],c.position[1])<2e-6))){
 for(const dg of [1,.31,.02]){
  const m=c.matrix.slice(0,6).map(v=>f(f(dg)*v));[m[0],m[1]]=bleed(m[0],m[1],g0,g1);[m[4],m[5]]=bleed(m[4],m[5],g0,g1);
  const expected=[0,1].map(r=>m.reduce((s,v,i)=>s+m62.matrix[r*6+i]*Math.min(1,v),0)),got=audio.nativeSpatialStereo(c.position,dg);
  close(got[0],expected[0],3e-6,`stereo L ${c.position} dg ${dg}`);close(got[1],expected[1],3e-6,`stereo R ${c.position} dg ${dg}`);composed++;
 }
}
const stereo=audio.nativeSpatialStereo([3,0,0],1,{channels:2}),mono=audio.nativeSpatialStereo([3,0,0],1);
close(stereo[0]/mono[0],Math.pow(10,-6/20),1e-6,'2-channel voices take the sound_mix stereo to 3d gain (-6 dB)');
console.log(`5.1 bleed + downmix composition: ${composed} checks`);
// Behaviour the old stereo-mask law got wrong: hard left at 45 degrees, rear at -3 dB per side.
const left45=audio.nativeSpatialStereo([2,2,0],1),rear=audio.nativeSpatialStereo([-3,0,0],1);
close(left45[0],.98533,1e-4,'45 deg left: L');close(left45[1],.17066,1e-4,'45 deg left: R (bleed only)');
close(rear[0]+rear[1],.707945764*(centre[0]+centre[1]),1e-6,'rear centre folds BL/BR at -3 dB');

// 4. 1800AF384 Doppler (cents) - transcribed rules.
const c0=f(111.54855346679688),cents=r=>f(f(f(Math.log(f(r)))*1200)/f(Math.LN2));
assert.equal(audio.nativeDopplerCents([10,0,0],[0,0,0],[0,0,0],[0,0,0]),0,'static source and listener');
close(audio.nativeDopplerCents([10,0,0],[-50,0,0],[0,0,0],[0,0,0]),cents(f(c0/f(c0-50))),1e-3,'approaching source');
close(audio.nativeDopplerCents([10,0,0],[50,0,0],[0,0,0],[0,0,0]),cents(f(c0/f(c0+50))),1e-3,'receding source');
close(audio.nativeDopplerCents([10,0,0],[0,0,0],[0,0,0],[30,0,0]),cents(f(f(c0+30)/c0)),1e-3,'listener moving toward a static source');
assert.equal(audio.nativeDopplerCents([10,0,0],[-200,0,0],[0,0,0],[0,0,0]),2400,'ratio clamped to 4 (+2 octaves)');
assert.equal(audio.nativeDopplerCents([10,0,0],[0,0,0],[0,0,0],[-1000,0,0]),-3600,'ratio clamped to 0.125 (-3 octaves)');
assert.equal(audio.nativeDopplerCents([0,0,5e-5],[40,0,0],[0,0,0],[0,0,0]),0,'under 1e-4 the direction stays zero');

// 5. 1800ADBE4 / 1800ADB5C obstruction and occlusion, 0x1800F9B5C bend.
const P=audio.SOUND_CLASS_PROPAGATION;
assert.deepEqual(audio.nativeObstruction('WeaponFire',null),{directMultiplier:0,reverbMultiplier:0,obstruction:0,occlusion:0,directRate:0,reverbRate:0},'no query state');
const clear=audio.nativeObstruction('WeaponFire',[0,0,0],{dt:1/60});assert.equal(clear.obstruction,0);assert.equal(clear.occlusion,0);
close(clear.directRate,f(f(1/60)*2),1e-9,'max bend 0 -> 2.0 per second');
const t=P.WeaponFire.transmission,half=audio.nativeObstruction('WeaponFire',[0,.5,.5]);
close(half.directMultiplier,f(Math.pow(.5,f(1/t))),1e-6,'direct: powf(o, 1/transmission)');
close(half.reverbMultiplier,f(Math.pow(f(1-f(.5*.5)),f(1/t))),1e-6,'reverb: r1 OR r2');
close(half.occlusion,f(.75*half.reverbMultiplier),1e-7,'occlusion = LPF reverb 0.75 * multiplier');
assert.equal(audio.nativeObstruction('WeaponFire',[1,0,0]).obstruction,1,'blocked direct ray');
const cortana=audio.nativeObstruction('WeaponFire',[0,0,0],{cortanaChannel:.01});close(cortana.directMultiplier,f(Math.pow(f(15*.01),f(1/t))),1e-6,'cortana channel factor floor');
const music=audio.nativeObstruction('Music',[0,0,.3]);close(music.directMultiplier,.3,1e-6,'transmission 1');
assert.equal(audio.nativeObstruction('Unused2Impacts',[0,0,.0005]).directMultiplier,0,'o <= 0.001 gives 0');
assert.equal(audio.nativeFilterBend(0,1,.05),f(.05));assert.equal(audio.nativeFilterBend(1,0,.05),f(.95));assert.equal(audio.nativeFilterBend(.2,.21,.05),f(.21));assert.equal(audio.nativeFilterBend(0,1,.05,true),1);
console.log('Obstruction/occlusion and bend checks passed');

// 6. Sound environment -> I3DL2 (1801D8E6B) -> native reverb parameters (inline SDK conversion 1801D8550).
const i3=audio.nativeI3dl2FromEnvironment({roomDb:-12,roomHfDb:-5,roomRolloff:0,decayTime:1.5,decayHfRatio:.64,reflectionsDb:-12.11,reflectionsDelay:.012,reverbDb:.83,reverbDelay:.017,diffusion:1,density:1,hfReference:5000});
assert.deepEqual([i3.WetDryMix,i3.Room,i3.RoomHF,i3.Reflections,i3.Reverb,i3.Diffusion,i3.Density],[100,-1200,-500,-1211,83,100,100]);
assert.ok(Array.isArray(ref.reverb)&&ref.reverb.length>0,'fixture has reverb cases (build.ps1 -Run -ReverbCases)');
const cases=JSON.parse(fs.readFileSync(path.join(fixtures,'native-audio-reverb-cases.json'),'utf8'));
let lti=0;
for(const r of ref.reverb){
 const input=cases.find(c=>c.name===r.name);assert.ok(input,`reverb case ${r.name}`);
 for(const [seven,expected] of [[true,r.native],[false,r.nativeNot71]]){
  const got=audio.nativeReverbParameters(input,seven);
  for(const [k,v] of Object.entries(expected))close(got[k],v,Number.isInteger(v)?0:Math.max(1e-6,Math.abs(v)*1e-6),`${r.name} ${k}${seven?'':' (not 7.1)'}`);
 }
 assert.ok(!r.error,`${r.name}: ${r.error}`);
 // Convolution with the rendered response reproduces the reverb (LTI): exact responses are usable.
 assert.ok(r.ltiMaxError<=1e-4*Math.max(1,r.ltiPeak),`${r.name}: XAudio2 reverb is not LTI (max error ${r.ltiMaxError}, peak ${r.ltiPeak})`);lti++;
}
console.log(`Reverb parameter conversion and LTI: ${lti} environments`);

// 7. Mixer runtime with a minimal WebAudio stand-in: a moving positioned voice takes the native
// stereo pair, the Doppler rate and the mono reverb send; the native final-mix seam takes over.
(async()=>{
 const param=v=>({value:v,setTargetAtTime(x){this.value=x;},setValueAtTime(x){this.value=x;},linearRampToValueAtTime(x){this.value=x;},cancelScheduledValues(){},cancelAndHoldAtTime(){}});
 const node=extra=>({connect(){},disconnect(){},gain:param(1),...extra});
 const context={currentTime:0,sampleRate:48000,state:'running',destination:node(),resume:async()=>{},suspend:async()=>{},
  createGain:()=>node(),createChannelSplitter:()=>node(),createChannelMerger:()=>node(),createConvolver:()=>node({buffer:null}),
  createDynamicsCompressor:()=>node({threshold:param(0),knee:param(0),ratio:param(0),attack:param(0),release:param(0)}),
  createBuffer:(n,l,sr)=>{const d=Array.from({length:n},()=>new Float32Array(l));return {numberOfChannels:n,length:l,sampleRate:sr,duration:l/sr,getChannelData:i=>d[i]};},
  createBufferSource:()=>{const s=node({playbackRate:param(1),buffer:null,loop:false,started:null,start(when,offset,duration){s.started={when,offset,duration};},stop(){},onended:null});return s;}};
 const rows=Array.from({length:200},(_,t)=>[t,0,0,20+t*.5,4,0,0,0]);// 30 wu/s along +x at 60 Hz
 // One cluster everywhere, using a real environment's values (sends exist while one is active).
 const environment={roomDb:-12,roomHfDb:-5,roomRolloff:0,decayTime:1.5,decayHfRatio:.64,reflectionsDb:-12.11,reflectionsDelay:.012,reverbDb:.83,reverbDelay:.017,diffusion:1,density:1,hfReference:5000};
 const acoustics={schema:'mcc-acoustics/v1',sourceMapHash:'a'.repeat(64),bsps:[{index:0,clusterLookup:{nodes:[[0,['Leaf',0],['Leaf',0]]],planes:[[0,0,1,-1e4]],leafClusters:[0]},clusters:[{acoustics:0}]}],acousticsPalette:[{name:'test',reverb:{environment:'room',interpolationSpeed:0}}],environments:{room:environment}};
 const replay={rate:{value:60},firstClock:0,lastClock:400,tracks:[{id:'tr',datum:'d',start:[0,0],end:null,positions:rows}],players:[],events:[],film:{sha256:'f'.repeat(64)},map:{sha256:'a'.repeat(64)},acoustics};
 const m=new audio.Mixer(replay,{contextFactory:()=>context});
 m.load=async()=>{m.scene={regions:[]};m.index={samples:{s:{duration:2}}};m.loaded=true;return true;};
 m.rebuild=()=>{};
 const cue={id:'c',start:12,order:0,end:132,sample:'s',soundTag:'t',className:'WeaponFire',gain:1,category:'weapons',trackId:'tr',range:[3,55],camera:'IndependentOfCameraMode',pitchRatio:1};
 m.cues=m.scanCues=[cue];m.persistent=[];m.announcerCues=[];m.maxTail=200;m.buffers.set('s',{duration:2,numberOfChannels:1});
 assert.equal(await m.enable(),true);
 const listener={position:[0,0,0],forward:[1,0,0],up:[0,0,1]},state=clock=>({clock,order:0,playing:true,speed:1,rate:60,listener,focusTrack:null,personal:false});
 for(const clock of [10,11,12])m.update(state(clock));
 const v=m.sources.get('c');assert.ok(v,'voice started');
 const p=rows[12].slice(3,6),dg=audio.nativeDistanceGain(Math.hypot(...p),audio.nativeDistanceBounds(cue)),pair=audio.nativeSpatialStereo(p,dg);
 close(v.pan.target[0],pair[0]/dg,1e-9,'pan L = native pair over the distance gain');close(v.pan.target[1],pair[1]/dg,1e-9,'pan R');
 const dop=Math.pow(2,Math.fround(audio.nativeDopplerCents(p,[30,0,0],[0,0,0],[0,0,0])*1)/1200);
 close(v.source.playbackRate.value,dop,1e-9,'receding source plays lower (native Doppler, film velocity)');assert.ok(dop<1);
 close(v.send.gain.value,Math.min(1,Math.fround(Math.fround(Math.fround(dg)+Math.fround(Math.pow(10,-64/20)))*Math.fround(Math.pow(10,-9/20))))/dg,1e-6,'reverb send (dg*w3D + w2D)*air reverb gain');
 assert.equal(m.stats.soundEnvironmentReverb.source,'synthesized-mono-fallback');assert.equal(m.reverb.slots[m.reverb.active].convolver.buffer.numberOfChannels,1,'mono reverb like the engine');
 assert.deepEqual(m.stats.soundEnvironmentReverb.parameters,audio.nativeReverbParameters(audio.nativeI3dl2FromEnvironment(environment)));
 // An exact response for that parameter set replaces the stand-in.
 assert.equal(audio.setNativeReverbImpulses({schema:'mcc-native-reverb-ir/v1',sampleRate:48000,impulses:[{parameters:m.stats.soundEnvironmentReverb.parameters,samples:[0,.5,.25]}]}),true);
 m.update(state(13));assert.equal(m.stats.soundEnvironmentReverb.source,'native-xaudio2-impulse');assert.deepEqual([...m.reverb.slots[m.reverb.active].convolver.buffer.getChannelData(0)],[0,.5,.25]);
 // Native final mix for the recorded perspective replaces the reconstruction.
 replay.players=[{identifier:'p1'}];replay.nativeAudio={schema:'mcc-native-audio/v1',filmSha256:'f'.repeat(64),mix:{sampleRate:48000,tickRate:60,firstTick:0,perspectivePlayerId:'p1',chunks:[{tick:0,samples:new Float32Array(48000*20)}]}};
 m.update({...state(14),personal:true,focusPlayerId:'p1'});
 assert.equal(m.stats.nativeMix,'native-final-mix');assert.equal(m.sources.size,0);assert.equal(m.nativeMixVoices.length,1);
 close(m.nativeMixVoices[0].offset,14/60,1e-9,'mix offset = film clock');
 m.update(state(15));assert.equal(m.stats.nativeMix,null);assert.equal(m.nativeMixVoices.length,0);
 console.log('Mixer runtime checks passed');
 console.log('test-native-audio-mix: ok');
})().catch(error=>{console.error(error);process.exit(1);});
