import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../web/slice/three.module.js';
import {nativeParticleMaterial} from '../web/slice/native-particle-material.js';
const reference=process.argv[2];
if(!reference)throw Error('Pass the pre-change native-particle-material.js');
const root=new URL('../web/slice/',import.meta.url);
const source=fs.readFileSync(reference,'utf8').replace(/from '(\.\/[^']+)'/g,(_,name)=>`from '${new URL(name,root).href}'`);
const before=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const texture=new T.Texture(),textures={test:texture};let cases=0;
for(const style of ['Billboard','Vertical'])for(let albedo=0;albedo<6;albedo++)for(let lighting=0;lighting<3;lighting++)for(let blend=0;blend<=10;blend++)for(const option of [0,1]){
 const layer={texture:'test',style,blend,shaderOptions:[albedo,0,0,lighting,0,option,option]};
 const old=before.nativeParticleMaterial(layer,textures),a=nativeParticleMaterial(layer,textures),b=nativeParticleMaterial(layer,textures);
 const lib=style==='Vertical'?T.ShaderLib.basic:T.ShaderLib.sprite;
 for(const suffix of ['', '\n// upstream hook variant']){
  const shader=()=>({uniforms:{},vertexShader:lib.vertexShader+suffix,fragmentShader:lib.fragmentShader+suffix});
  const expected=shader(),first=shader(),cached=shader();old.onBeforeCompile(expected);a.onBeforeCompile(first);b.onBeforeCompile(cached);
  assert.equal(first.vertexShader,expected.vertexShader);assert.equal(first.fragmentShader,expected.fragmentShader);
  assert.equal(cached.vertexShader,expected.vertexShader);assert.equal(cached.fragmentShader,expected.fragmentShader);
  assert.deepEqual(Object.keys(cached.uniforms),Object.keys(expected.uniforms));
  assert.notEqual(cached.uniforms.nativeFrame,first.uniforms.nativeFrame,'cached shader text must not share mutable material uniforms');
  cases++;
 }
 assert.equal(a.customProgramCacheKey(),old.customProgramCacheKey());
 for(const material of [old,a,b]){material.map.dispose();material.dispose();}
}
texture.dispose();console.log(JSON.stringify({ok:true,exactShaderComparisons:cases}));
