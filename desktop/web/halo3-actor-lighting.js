/* Native actor lighting upload: 298b50 -> 298ff0 (normal mode) -> 298cc4,
 * plus 298f68 dominant light. Probe/source selection remains explicit. */
(function(root){'use strict';
const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b));
const probes=typeof module!=='undefined'&&module.exports?require('./halo3-probes.js'):root.Halo3Probes;
function validate(sh){if(sh?.length!==3||sh.some(c=>c.length!==9||!Array.from(c).every(Number.isFinite)))throw Error('Resolved native RGB SH9 required');}
function lightingScale(sh,minimumLighting){
 validate(sh);if(!Number.isFinite(minimumLighting))throw Error('Native minimum lighting control required');
 if(f(minimumLighting)<=0)return 1;
 let magnitude=0;
 for(let i=0;i<4;i++)magnitude=add(magnitude,add(add(mul(Math.abs(f(sh[0][i])),.21265600621700287),mul(Math.abs(f(sh[1][i])),.7151579856872559)),mul(Math.abs(f(sh[2][i])),.07218559831380844)));
 return Math.max(1,f(f(minimumLighting)/Math.max(magnitude,f(.001))));
}
function pack(sh,scale){
 validate(sh);if(!Number.isFinite(scale))throw Error('Native SH upload scale required');
 const result=new Float32Array(40),sqrt3=f(Math.sqrt(3));
 result.set([sh[0][0],sh[1][0],sh[2][0],0]);
 for(let color=0;color<3;color++){
  const c=Float32Array.from(sh[color]),quadratic=mul(sqrt3,c[6]);
  result.set([c[3],c[1],-c[2],0],4+color*4);
  result.set([-c[4],c[5],c[7],0],16+color*4);
  result.set([-c[8],c[8],-quadratic,quadratic],28+color*4);
 }
 for(let i=0;i<40;i++)result[i]=mul(scale,result[i]);
 return result;
}
function packet(probe,{minimumLighting,debugMode}){
 if(!probe?.resolved||debugMode!==0||![probe.direction,probe.intensity].every(v=>v?.length===3&&Array.from(v).every(Number.isFinite)))throw Error('Resolved native probe and normal lighting mode required');
 const scale=lightingScale(probe.sh,minimumLighting);
 return{lighting:pack(probe.sh,scale),dominant:new Float32Array([...probe.direction,1,...probe.intensity,1]),scale};
}
// 298b50 selects an indexed runtime record, but retains the original object's
// minimum-lighting control. These records are not map air-probe indices.
function upload(object,records,{entryPoint,enabled,debugMode}){
 if(!Number.isInteger(entryPoint)||!Number.isInteger(enabled)||enabled<0||enabled>255)throw Error('Native lighting entry point and incoming byte required');
 if(entryPoint>8&&entryPoint!==13||object===null)return {enabled,packet:null};
 if(!object||!Number.isInteger(object.recordIndex)||!Array.isArray(records))throw Error('Native object lighting record table required');
 const source=object.recordIndex>=0&&object.recordIndex<records.length?records[object.recordIndex]:object.probe;
 return {enabled:1,packet:packet(source,{minimumLighting:object.minimumLighting,debugMode})};
}
//600b7c: lookup remains caller-owned. Shared metadata survives the copy of the
//incoming record; blend SH first, then regenerate the dominant light22b560.
function prepareShared(object,records,{selectedIndex,extraScale}){
 if(!object||!Array.isArray(records)||!Number.isInteger(selectedIndex)||selectedIndex< -1||selectedIndex>=records.length)throw Error('Native shared-record lookup result required');
 if(selectedIndex===-1)return {object,records};
 const metadata=records[selectedIndex];validate(object.probe?.sh);validate(metadata?.extraSh);
 if(!Number.isFinite(metadata.coefficientScale)||!Number.isFinite(extraScale))throw Error('Native shared SH multipliers required');
 const sh=object.probe.sh.map((color,c)=>color.map((value,i)=>add(mul(extraScale,metadata.extraSh[c][i]),mul(metadata.coefficientScale,value))));
 const probe={...object.probe,...probes.expandFullSh(sh),resolved:true,sh};
 const next=records.slice();next[selectedIndex]={...metadata,...probe,shadowDirection:probe.direction.map(v=>f(-v))};
 return {object:{...object,recordIndex:selectedIndex},records:next};
}
//2b79f2: caller resolves scenario/zone tag and object-type scalar first.
function minimumLighting(authored,view){
 if(!Number.isFinite(authored))throw Error('Resolved native minimum-lighting scalar required');
 if(f(authored)<=0)return -1;
 if(typeof view?.alternate!=='boolean'||typeof view.cameraPresent!=='boolean')throw Error('Native minimum-lighting view branch required');
 let exposure;
 if(view.alternate&&view.cameraPresent){
  if(!['blend','targetStops','cameraStops','scriptStops','debugStops','cameraBias','scale'].every(k=>Number.isFinite(view[k])))throw Error('Native camera/script exposure inputs required');
  let stops=add(mul(f(1-f(view.blend)),view.cameraStops),mul(view.blend,view.targetStops));
  stops=add(add(add(stops,view.scriptStops),view.debugStops),view.cameraBias);
  exposure=f(mul(f(Math.pow(2,stops)),view.scale)/f(1.4938015937805176));
 }else exposure=f(view.exposure);
 if(!Number.isFinite(exposure)||exposure<=0)throw Error('Positive resolved native exposure required');
 return f(Math.sqrt(f(f(authored)/exposure)));
}
//28b678 prepares shared SH before2b7914 writes the original object's minimum;
//298b50 then uses selected SH with that original object's minimum. Returned
//records preserve the native ordering for subsequent draws in the same frame.
function uploadRuntime(object,records,controls){
 if(typeof controls?.sharedEnabled!=='boolean')throw Error('Native shared-lighting enable flag required');
 const prepared=controls.sharedEnabled?prepareShared(object,records,{...controls,selectedIndex:sharedIndex(records,object.objectDatum)}):{object:{...object,recordIndex:-1},records};
 prepared.object={...prepared.object,minimumLighting:minimumLighting(controls.authoredMinimum,controls.view)};
 return {...upload(prepared.object,prepared.records,controls),...prepared};
}
//24ef04 with allocation disabled, as called by600b7c: first matching datum.
function sharedIndex(records,objectDatum){
 if(!Array.isArray(records)||!Number.isInteger(objectDatum)||objectDatum< -2147483648||objectDatum>2147483647||records.some(r=>!Number.isInteger(r.objectDatum)||r.objectDatum< -2147483648||r.objectDatum>2147483647))throw Error('Native shared-record object datums required');
 return records.findIndex(r=>r.objectDatum===objectDatum);
}
const api={lightingScale,pack,packet,upload,prepareShared,minimumLighting,uploadRuntime,sharedIndex};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ActorLighting=api;
})(typeof window!=='undefined'?window:globalThis);
