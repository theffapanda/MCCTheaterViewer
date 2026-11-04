const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const reference=process.argv[2];if(!reference)throw Error('Pass the pre-change native-particle-functions.js reference');
function load(file){const scope={Uint8Array,DataView,atob};vm.runInNewContext(fs.readFileSync(file,'utf8'),scope);return scope.HaloNativeFunctions;}
const before=load(reference),after=load(path.join(__dirname,'../web/slice/native-particle-functions.js'));
const table=Uint8Array.from({length:12288},(_,i)=>(i*53+7)%256);before.setPeriodicTable(table);after.setPeriodicTable(table);
let seed=9127,count=0;const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
for(let opcode=0;opcode<=10;opcode++)for(let sample=0;sample<32;sample++){
 const bytes=new Uint8Array(256),view=new DataView(bytes.buffer);for(let i=4;i<256;i+=4)view.setFloat32(i,(random()-.25)*4,true);bytes[0]=opcode;bytes[1]=sample%16;
 if(opcode===2){bytes[32]=sample%8;bytes[44]=(sample+3)%8;}
 if(opcode===3){bytes[32]=sample%12;bytes[52]=(sample+5)%12;}
 if(opcode===8){let offset=32;for(let curve=0;curve<2;curve++){view.setInt32(offset,3,true);offset+=4;for(const [i,type]of [4,7,10].entries()){bytes[offset]=type;view.setFloat32(offset+4,i*.5,true);offset+=type===4?16:type===7?24:36;}}}
 for(const input of [-Infinity,-1,-0,0,.01,.25,.5,.99,1,2,Infinity,NaN,...Array.from({length:16},()=>random()*3-1)])for(const range of [0,.5,1]){
  const expected=before.definitionCurve(bytes,input,range),actual=after.definitionCurve(bytes,input,range);assert.ok(Object.is(actual,expected),`opcode ${opcode}: ${input}/${range}: ${actual} != ${expected}`);count++;
 }
}
const bytes=new Uint8Array(48),view=new DataView(bytes.buffer);bytes[0]=4;view.setFloat32(32,2,true);view.setFloat32(36,1,true);
for(const api of [before,after]){const range={valueOf(){api.definitionCurve(bytes,9,0);return .5;}};assert.equal(api.definitionCurve(bytes,.25,range),1.5);}
view.setFloat32(32,7,true);view.setFloat32(36,-2,true);
assert.ok(Object.is(after.definitionCurve(bytes,.75,.2),before.definitionCurve(bytes,.75,.2)),'cached evaluator reads edited coefficients');
bytes[0]=0;bytes[1]=4;
assert.ok(Object.is(after.definitionCurve(bytes,2,.2),before.definitionCurve(bytes,2,.2)),'cached evaluator reads edited opcode and flags');
let outputComparisons=0;
const exact=(actual,expected,label)=>{if(Array.isArray(expected)){assert.equal(actual.length,expected.length);for(let i=0;i<expected.length;i++)exact(actual[i],expected[i],label);}else assert.ok(Object.is(actual,expected),label);outputComparisons++;};
// Include colour/scalar mapping, byte-offset views, live edits, flags and both
// particle property routes. These are the consumers of the shared DataView.
for(let sample=0;sample<256;sample++){
 const backing=new Uint8Array(96),b=backing.subarray(16,80),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 b[0]=sample%2?4:1;b[1]=sample%16;b[2]=sample%6;
 for(let offset=4;offset<64;offset+=4)v.setFloat32(offset,(random()-.5)*4,true);
 for(const y of [-Infinity,-1,-0,0,.01,.25,1/3,.5,2/3,.99,1,2,Infinity,NaN]){
  exact(after.definitionScalar(b,y),before.definitionScalar(b,y),'scalar mapping');
  exact(after.definitionColor(b,y),before.definitionColor(b,y),'colour mapping');
 }
 v.setUint32(4,0x94ABCDEF,true);v.setUint32(16,0x638721F0,true);
 exact(after.definitionColor(b,.37),before.definitionColor(b,.37),'live colour bytes');
 const property={Function:{Data:Buffer.from(b).toString('base64')},__enums:{InputVariable:1,RangeVariable:2,OutputModifier:sample%3,OutputModifierInput:3}};
 for(const color of [false,true])exact(after.evaluateTagProperty(property,[0,.37,.81,1.7],color),before.evaluateTagProperty(property,[0,.37,.81,1.7],color),'tag property route');
 for(const api of [before,after]){const input={valueOf(){api.definitionColor(b,.9);return .37;}};exact(api.definitionColor(b,input),api.definitionColor(b,.37),'reentrant colour coercion');}
}
// The cached view must follow resizable buffers and reject detached storage.
const resizable=new ArrayBuffer(64,{maxByteLength:128}),live=new Uint8Array(resizable);live[0]=4;live[2]=2;
exact(after.definitionColor(live,.5),before.definitionColor(live,.5),'initial resizable storage');
resizable.resize(128);new DataView(resizable).setUint32(16,0xFF123456,true);
exact(after.definitionColor(live,.5),before.definitionColor(live,.5),'grown storage');
resizable.resize(32);exact(after.definitionColor(live,.5),before.definitionColor(live,.5),'shrunk storage');
structuredClone(resizable,{transfer:[resizable]});
for(const api of [before,after])assert.throws(()=>api.definitionColor(live,.5));
console.log(JSON.stringify({ok:true,bitExactComparisons:count,outputComparisons,reentrantCoercion:true,resizableAndDetachedBuffers:true}));
