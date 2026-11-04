const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
let decodes=0;const scope={Uint8Array,atob:s=>{decodes++;return Buffer.from(s,'base64').toString('latin1');}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/slice/native-particle-functions.js'),'utf8'),scope);
const api=scope.HaloNativeFunctions,bytes=new Uint8Array(160),v=new DataView(bytes.buffer);
bytes[0]=4;v.setFloat32(4,.2,true);v.setFloat32(8,.9,true);v.setFloat32(32,.75,true);v.setFloat32(36,.125,true);
const encoded=Buffer.from(bytes).toString('base64');
for(let i=0;i<1000;i++){const x=(i%101)/100;assert.equal(api.definitionCurve(encoded,x,0),api.definitionCurve(bytes,x,0));assert.equal(api.definitionScalar(encoded,x),api.definitionScalar(bytes,x));assert.deepEqual([...api.definitionColor(encoded,x)],[...api.definitionColor(bytes,x)]);}
assert.equal(decodes,1,'one immutable definition decodes once across all evaluators');
// Lighting, attachments, equipment and HUD code create lightweight property
// wrappers around the same tag string. Their identity must not force another
// byte decode (and compiled evaluator allocation) on every material/frame.
for(let i=0;i<1000;i++){
 const x=(i%101)/100,expected=api.definitionScalar(encoded,api.definitionCurve(encoded,x,0));
 assert.equal(api.evaluateTagProperty({Function:{Data:encoded}},[x]),expected);
 assert.equal(api.evaluateTagProperty({MappingFunction:{Data:encoded}},[x]),expected);
}
assert.equal(decodes,1,'fresh property wrappers share immutable decoded bytes and evaluator');
v.setFloat32(32,.25,true);assert.notEqual(api.definitionCurve(bytes,.5,0),api.definitionCurve(encoded,.5,0),'mutable byte input is still read live');
const changed=Buffer.from(bytes).toString('base64');api.definitionCurve(changed,.5,0);assert.equal(decodes,2,'changed tag content has its own identity');
for(let i=0;i<4100;i++){v.setFloat32(36,i,true);api.definitionCurve(Buffer.from(bytes).toString('base64'),.5,0);}
const before=decodes;api.definitionCurve(encoded,.5,0);assert.equal(decodes,before+1,'old definitions are evicted from the bounded cache');
console.log('Native tag function bytes: exact scalar/curve/color equivalence, mutable input, content changes and bounded eviction passed.');
