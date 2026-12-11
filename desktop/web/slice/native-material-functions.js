import './native-particle-functions.js';
const decoded=new WeakMap();
// render_method_submit 1802892FC/1802894B0: unnamed inputs use game time;
// named inputs use the owner's object functions. Routing replaces components.
export function animatedMaterialParameter(source,functions,{gameSeconds,objectInput}={}){
 const F=globalThis.HaloNativeFunctions,out=Array.from(source);
 for(const fn of functions||[]){
  if(!Number.isInteger(fn.type)||fn.type<0||fn.type>8||fn.type===7)throw Error('Unsupported material constant animation type '+fn.type);
  let bytes=decoded.get(fn);if(!bytes){bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(fn.data));if(bytes.length<32)throw Error('Invalid material animation');decoded.set(fn,bytes);}
  let result;
  if(!fn.input&&!fn.range)result=F.renderMethodAnimation(bytes,fn.type,fn.period,gameSeconds);
  else{
   // Both names go through the object callback (18028935A..9380); string id
   // zero returns 1 in 1803463B0, including an unnamed range in this branch.
   const x=fn.input?objectInput?.(fn.input):1,r=fn.range?objectInput?.(fn.range):1;
   if(!Number.isFinite(x)||!Number.isFinite(r))throw Error('Material object input unavailable: '+(fn.input||fn.range));
   const y=F.definitionCurve(bytes,x,r);result=fn.type===1?F.definitionColor(bytes,y):F.definitionScalar(bytes,y);
  }
  F.routeRenderMethodAnimation(out,fn.type,result);
 }
 return out;
}
