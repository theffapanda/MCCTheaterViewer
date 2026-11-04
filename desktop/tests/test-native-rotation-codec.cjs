'use strict';
// Codec 3/4/6 rotation sampling (linear blend + normalize, halo3.dll 1802373C0 /
// 180239B9C) and
// sampler frame snapping (18023FF04) in native-body-evaluator.js, checked
// against the retail DLL and compared with the previous slerp path on every
// real bundle that feeds NativeBodyEvaluator.
// Usage: node desktop/tests/test-native-rotation-codec.cjs [candidate native-body-evaluator.js] [Cyberdyne scene dir]
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url'),{openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),slice=path.join(root,'desktop/web/slice');
const candidate=path.resolve(process.argv[2]||path.join(slice,'native-body-evaluator.js'));
const scene=path.resolve(process.argv[3]||path.join(root,'.local-smoke/fidelity-continuation/app-data/LocalScenes/9e6f3ef6499b0e92908107bb6389e517765835e3e2e625e17adc2ecf02c1f3e8'));
const dllPath='C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/halo3.dll';
const parse=b=>JSON.parse(String(b).replace(/^\uFEFF/,''));

function stage(dir,entries,overrides={}){
 const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
 try{const pending=[...entries],done=new Set();
  while(pending.length){const name=pending.pop();if(done.has(name))continue;done.add(name);
   const text=overrides[name]??(fs.existsSync(path.join(slice,name))?fs.readFileSync(path.join(slice,name),'utf8'):archive.read('slice/'+name).toString());
   fs.writeFileSync(path.join(dir,name),text);for(const m of text.matchAll(/(?:import|export)[^'"]*?from\s*['"]\.\/([^'"]+)['"]/g))pending.push(m[1]);}
 }finally{archive.close();}
}
function pe(file){const b=fs.readFileSync(file),p=b.readUInt32LE(0x3c),o=p+24,base=Number(b.readBigUInt64LE(o+24));
 const sec=Array.from({length:b.readUInt16LE(p+6)},(_,i)=>{const s=o+b.readUInt16LE(p+20)+40*i;return {va:b.readUInt32LE(s+12),raw:b.readUInt32LE(s+20),size:b.readUInt32LE(s+16)};});
 const off=va=>{const rva=va-base,s=sec.find(s=>rva>=s.va&&rva<s.va+s.size);return s.raw+rva-s.va;};
 return {b,bytes:(va,n)=>b.subarray(off(va),off(va)+n),u64:va=>b.readBigUInt64LE(off(va)),f32:va=>b.readFloatLE(off(va)),cstr:va=>b.toString('latin1',off(va),off(va)+64).split('\0')[0]};}

(async()=>{
 if(fs.existsSync(dllPath)){
  const d=pe(dllPath);assert.equal(crypto.createHash('sha256').update(d.b).digest('hex'),'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63');
  // Codec descriptor table: name, ids, functions; rotation sampler slot.
  const codec=(record,name,rotation)=>{assert.equal(d.cstr(Number(d.u64(record))),name);assert.equal(Number(d.u64(record+0x48)),rotation,name+' rotation sampler');};
  codec(0x18094DE10,'_8byte_quantized_rotation_only_codec',0x1802373C0);
  codec(0x18094DE70,'byte_keyframe_lightly_quantized',0x180239B9C);codec(0x18094DF30,'reverse_byte_keyframe_lightly_quantized',0x180239B9C);
  // Word-keyframe codecs 5/7 use a different sampler in that slot (untraced here).
  codec(0x18094DED0,'word_keyframe_lightly_quantized',0x18023CB24);codec(0x18094DF90,'reverse_word_keyframe_lightly_quantized',0x18023CB24);
  for(const [i,name] of ['_no_compression_codec','_uncompressed_static_data_codec','_uncompressed_animated_data_codec','_8byte_quantized_rotation_only_codec'].entries())
   assert.equal(d.cstr(Number(d.u64(0x18094DCF0+i*0x60))),name,'codec '+i);
  // Codec 3: decode signed shorts / 32767, weight both raw quaternions, then
  // normalize the sum. No hemisphere correction and no spherical blend.
  assert.equal(d.f32(0x180846914),Math.fround(1/32767));
  assert.equal(d.bytes(0x18023767C,25).toString('hex'),'f3410f59c2f3450f59c3f3450f59ccf3450f59c2f3440f58c8','codec 3 component weighted sum');
  assert.equal(d.bytes(0x180237733,5).toString('hex'),'e8dade4b00','codec 3 length -> sqrtf');
  assert.equal(d.bytes(0x18023773E,4).toString('hex'),'f30f5ed0','codec 3 reciprocal length');
  // Weighted sum then 1/length (sqrtf thunk 1806F5612), no dot-product test.
  assert.equal(d.bytes(0x180239FD9,16).toString('hex'),'f30f58c2f30f58c1e82cb64b00410f28','sum of squares -> sqrtf');
  assert.equal(d.bytes(0x180239FE6,8).toString('hex'),'410f28caf30f5ec8','1/length');
  // Snapping constants and branch.
  assert.equal(d.f32(0x18084692C),Math.fround(.0001));assert.equal(d.f32(0x180846EB8),Math.fround(.9999));
  assert.equal(d.bytes(0x18024038A,9).toString('hex'),'440f2fee7708 0f2ff1'.replace(/ /g,''),'fraction < 1e-4 / > 0.9999');
  assert.equal(d.bytes(0x18024035C,5).toString('hex'),'453be8743a','last frame: no interpolation');
  console.log('dll codec table, codec 3/4/6 rotation samplers and snapping anchors match');
 }
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'b-codec-'));
 const oldDir=path.join(dir,'old'),newDir=path.join(dir,'new');fs.mkdirSync(oldDir);fs.mkdirSync(newDir);
 const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));let packaged;try{packaged=archive.read('slice/native-body-evaluator.js').toString();}finally{archive.close();}
 stage(oldDir,['native-body-evaluator.js'],{'native-body-evaluator.js':packaged});
 stage(newDir,['native-body-evaluator.js'],{'native-body-evaluator.js':fs.readFileSync(candidate,'utf8')});
 const Old=await import(pathToFileURL(path.join(oldDir,'native-body-evaluator.js')).href),New=await import(pathToFileURL(path.join(newDir,'native-body-evaluator.js')).href);
 assert.deepEqual([...New.NATIVE_LINEAR_ROTATION_CODECS],[3,4,6],'candidate implements traced codecs 3/4/6 only');
 // Opposite-hemisphere codec 3 keys follow the stored path. A non-midpoint
 // sample also distinguishes normalized linear interpolation from slerp.
 const A={X:0,Y:0,Z:0,W:1},B={X:0,Y:0,Z:Math.sqrt(3)/2,W:-.5};
 const fixture=new New.NativeBodyEvaluator({SkeletonNodes:[{Name:'pelvis'}],Animations:[{Name:'codec3-fixture'}]},
  {0:{index:0,name:'codec3-fixture',frames:2,nodes:1,animationType:'Base',staticFlags:{},animatedFlags:{rotation:[true]},staticData:{},animationData:{Codec:3,Rotations:[[A,B]],RotationKeyFrames:[[0,1]]}}});
 const q=fixture.sample(0,.25)[0].q,z=Math.sqrt(3)/8,w=5/8,length=Math.hypot(z,w);
 assert.ok(Math.abs(q.z-z/length)<1e-12&&Math.abs(q.w-w/length)<1e-12,'codec 3 weights stored components before normalization');
 const S=New.nativeSnappedFrame;
 assert.equal(S(3.00005,10),3);assert.equal(S(3.99995,10),4);assert.equal(S(3.5,10),3.5);assert.equal(S(9,10),9);assert.equal(S(8.99995,10),9);assert.equal(S(8.5,10),8.5);
 // Bundles.
 const a=openArchive(path.join(root,'desktop/generated/assets.zip'));const read=n=>fs.existsSync(path.join(slice,'assets',n))?parse(fs.readFileSync(path.join(slice,'assets',n))):parse(a.read('slice/assets/'+n));
 const bundles=[];
 try{
  const loco=read('native-weapon-locomotion.json');
  bundles.push(['native-weapon-locomotion',loco.graph,loco.resources],['native-death-animations',loco.graph,read('native-death-animations.json').resources],
   ['native-crouch-locomotion',loco.graph,read('native-crouch-locomotion.json').resources]);
  const elite=read('elite-death-animations.json');bundles.push(['elite-death-animations',elite.graph,elite.resources]);
  for(const n of fs.readdirSync(path.join(slice,'assets')).filter(n=>/^vehicle-seats-.*\.json$/.test(n)).slice(0,5)){const v=read(n);bundles.push([n.replace('.json',''),v.graph,v.resources]);}
 }finally{a.close();}
 const devices=path.join(scene,'devices.json');
 if(fs.existsSync(devices)){const j=parse(fs.readFileSync(devices));for(const [id,def] of Object.entries(j.definitions||{}))if(def.machineBindings?.graph)bundles.push(['cyberdyne-machine-'+id,def.machineBindings.graph,def.machineBindings.resources]);}
 const angle=(p,q)=>2*Math.acos(Math.min(1,Math.abs(p.x*q.x+p.y*q.y+p.z*q.z+p.w*q.w)));
 const report={};
 for(const [name,graph,resources] of bundles){
  const o=new Old.NativeBodyEvaluator(graph,resources),n=new New.NativeBodyEvaluator(graph,resources);
  const stat={codecs:{},maxRotationDeltaRad:0,maxRotationDeltaCodec:null,maxSnapOnlyDeltaRad:0,maxTranslationDelta:0,hemisphereFlipPairs:0,samples:0};
  for(const d of Object.values(resources)){
   const codec=d.animationData?.Codec;stat.codecs[codec]=(stat.codecs[codec]??0)+1;
   // Opposite-hemisphere neighbouring keys: where slerp and the native blend differ most.
   for(const values of d.animationData?.Rotations||[])for(let k=1;k<values.length;k++){const A=values[k-1],B=values[k];if(A.X*B.X+A.Y*B.Y+A.Z*B.Z+A.W*B.W<0)stat.hemisphereFlipPairs++;}
   for(let step=0;step<=4*(d.frames-1);step++){
    const frame=step/4+(step%4===1?.00003:0);
    const so=o.sample(d.index,frame),sn=n.sample(d.index,frame),snap=o.sample(d.index,New.nativeSnappedFrame(Math.min(frame,d.frames-1),d.frames));stat.samples++;
    for(let i=0;i<sn.length;i++){
     if(sn[i].q){const delta=angle(so[i].q,sn[i].q);if(delta>stat.maxRotationDeltaRad){stat.maxRotationDeltaRad=delta;stat.maxRotationDeltaCodec=codec;}
      if(!New.NATIVE_LINEAR_ROTATION_CODECS.has(codec))stat.maxSnapOnlyDeltaRad=Math.max(stat.maxSnapOnlyDeltaRad,angle(snap[i].q,sn[i].q));}
     if(sn[i].p)stat.maxTranslationDelta=Math.max(stat.maxTranslationDelta,so[i].p.distanceTo(sn[i].p));
    }
   }
  }
  stat.untracedRotationCodecs=[...n.untracedRotationCodecs];report[name]=stat;
  // Untraced codecs keep the previous path apart from snapping.
  // acos near 1 amplifies float noise (1e-16 -> ~1.5e-8 rad).
  assert.ok(stat.maxSnapOnlyDeltaRad<1e-6,name+': untraced codecs unchanged except snapping '+stat.maxSnapOnlyDeltaRad);
 }
 console.log(JSON.stringify(report,null,1));
 fs.rmSync(dir,{recursive:true,force:true});
 console.log('test-native-rotation-codec: PASS (codec 3/4/6 linear blend + normalize, snapping, untraced codecs on the previous path)');
})().catch(e=>{console.error(e);process.exitCode=1;});
