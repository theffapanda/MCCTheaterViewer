/* Native caster input rules. Field offsets remain explicit where semantic
 * names have not been established; callers must supply resolved engine data. */
(function(root){'use strict';
const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),div=(a,b)=>f(f(a)/f(b));
function integer(value,max){return Number.isInteger(value)&&value>=0&&value<=max;}
// 279d44 caller gate before 295680. The lookup result comes from ee48c's
// TLS table; the table's lifetime/reuse semantics need live confirmation.
function producerAllowed({objectIndex,tlsEligibilityWord,lookupResult}){
 if(!Number.isInteger(objectIndex)||!Number.isInteger(tlsEligibilityWord)||!Number.isInteger(lookupResult))throw Error('Resolved native shadow-list caller fields required');
 return objectIndex!==-1&&tlsEligibilityWord===0&&lookupResult!==-1;
}
// 295680 writes the 16-byte visible slots; 2a05f4 consumes them. The buffer
// starts at native list base 917c50 and includes its adjacent object table.
// Special-mode alpha selection also reads a live object pointer (+242), so
// the caller must resolve that byte rather than guessing from list contents.
function decodeVisibleList(snapshot,{special=false,resolveSpecialAlpha}={}){
 const bytes=snapshot instanceof Uint8Array?snapshot:snapshot instanceof ArrayBuffer?new Uint8Array(snapshot):null;
 if(!bytes||bytes.byteLength<0x305c||typeof special!=='boolean'||(special&&typeof resolveSpecialAlpha!=='function'))throw Error('Native visible-list snapshot and alpha mode required');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),capacity=view.getUint16(0,true),count=view.getUint16(2,true);
 if(capacity>0x300||count>capacity||4+count*16>bytes.byteLength)throw Error('Invalid native visible-list header');
 const entries=[];
 for(let slot=0;slot<count;slot++){
  const at=4+slot*16,tableIndex=view.getInt32(at+4,true);
  if(tableIndex<0||tableIndex>=capacity||0x3058+tableIndex*96+4>bytes.byteLength)throw Error('Invalid native visible-list object index');
  const usePrimaryAlpha=special?resolveSpecialAlpha(tableIndex,slot):true;
  if(typeof usePrimaryAlpha!=='boolean')throw Error('Resolved native special alpha byte required');
  entries.push({slot,tableIndex,objectId:view.getUint32(0x3058+tableIndex*96,true),flags:view.getUint16(at,true),count:view.getUint16(at+8,true),alpha8:view.getUint8(at+12),alpha9:view.getUint8(at+13),usePrimaryAlpha});
 }
 return entries;
}
// halo3.dll 28b22c. This predicate is used conditionally by 2a05f4;
// it is not a substitute for the native visible-object list.
function definitionAllowsShadow({objectType,mode,objectFlag6,definitionFlags}){
 if(![objectType,mode,definitionFlags].every(v=>integer(v,65535))||!integer(objectFlag6,255))throw Error('Resolved native object/tag shadow fields required');
 if((objectFlag6&1)||(definitionFlags&1))return false;
 if(mode===0)return objectType<=2;
 if(mode===1)return false;
 return objectType!==3&&objectType!==5&&objectType!==9;
}
// 344d70: the flag test includes every ancestor, using object+10 links.
function hierarchySuppressed(rootId,lookup){
 if(!Number.isInteger(rootId)||rootId===-1||typeof lookup!=='function')throw Error('Native caster hierarchy required');
 const visited=new Set();let id=rootId;
 while(id!==-1){
  if(visited.has(id))throw Error('Cyclic native caster parent chain');visited.add(id);
  const node=lookup(id);
  if(!node||!integer(node.tableFlag2,255)||!integer(node.objectFlag4,255)||!Number.isInteger(node.parent10))throw Error('Native caster parent flags missing');
  if((node.tableFlag2&16)||(node.objectFlag4&1))return true;
  id=node.parent10;
 }
 return false;
}
// 2a704c: input view is the native scaled 4x3 record, not a WebGL matrix.
function projectedDiameter(center,radius,view,pixelsPerUnit){
 if(center?.length!==3||view?.length!==13||![...center,...view,radius,pixelsPerUnit].every(Number.isFinite))throw Error('Native projected sphere inputs required');
 const distance=add(add(add(mul(view[6],center[1]),mul(view[3],center[0])),mul(view[9],center[2])),view[12]);
 return f(mul(add(radius,radius),pixelsPerUnit)/Math.max(Math.abs(distance),f(.1)));
}
// 2a05f4 consumes an existing engine visible list. This deliberately does not
// construct that list from preview frustum tests or actor proximity.
function selectVisible(entries,state,lookup,project){
 if(!Array.isArray(entries)||typeof lookup!=='function'||typeof project!=='function'||!Number.isInteger(state?.budget)||!Number.isInteger(state.excludedObject)||!Number.isInteger(state.flags)||typeof state.freezeBudget!=='boolean'||![state.threshold,state.sizeScale,state.baseSize].every(Number.isFinite)||state.baseSize<=0)throw Error('Resolved native visibility state required');
 const special=!!(state.flags&8),selected=[];
 if(state.budget<=0)return{selected,threshold:state.threshold};
 for(const entry of entries){
  if(!integer(entry.flags,65535)||!integer(entry.count,65535)||!integer(entry.alpha8,255)||!integer(entry.alpha9,255)||typeof entry.usePrimaryAlpha!=='boolean')throw Error('Native visible entry missing fields');
  if((!(entry.flags&2)&&!special)||entry.count===0)continue;
  const object=lookup(entry.objectId);if(!object)throw Error('Native visible object missing');
  if(special&&!(entry.flags&2)&&!definitionAllowsShadow(object)&&object.objectType!==10)continue;
  const suppressed=hierarchySuppressed(entry.objectId,lookup);
  if(entry.objectId===state.excludedObject||object.parent10!==-1||suppressed)continue;
  const intensity=special&&!entry.usePrimaryAlpha?entry.alpha9:entry.alpha8;if(intensity===0)continue;
  let size=0;
  if(state.camera){const value=projectedDiameter(object.center,mul(object.radius,object.scale),state.camera.view,state.camera.pixelsPerUnit);const truncated=Number.isFinite(value)&&value<2147483648&&value>=-2147483648?Math.trunc(value):-2147483648;size=f(mul(truncated,state.sizeScale)/f(state.baseSize));}
  const register=project(entry.objectId);
  if(typeof register!=='boolean'||!Number.isInteger(object.modelReference))throw Error('Native projection/definition result required');
  selected.push({objectId:entry.objectId,alpha:f(intensity/255),size,register,alternate:object.mode===3&&object.modelReference!==-1,modelReference:object.mode===3&&object.modelReference!==-1?object.modelReference:null});
 }
 return{selected,threshold:nextThreshold(state.threshold,selected.length,state.budget,{frozen:state.freezeBudget,special})};
}
// 2a05f4 tail (2A08D4..2A093E): [8AD07C] (initial 1.0, .data) is left unchanged during a
// cinematic (18A1F0) or with throttle flag 8; otherwise count > 2*budget -> *1.1 [846F08],
// count > budget -> *1.01 [846EE0], count < budget-1 -> *0.99 [846E9C] + 0.00999999 [8469D8];
// a value <= 1.0 becomes 1.0. count = casters drawn this frame (esi). A budget <= 0 returns
// before the loop, so the threshold keeps its value.
const INITIAL_THRESHOLD=1;
function nextThreshold(threshold,count,budget,{frozen=false,special=false}={}){
 if(!Number.isFinite(threshold)||!Number.isInteger(count)||count<0||!Number.isInteger(budget))throw Error('Native shadow threshold, caster count and budget required');
 if(budget<=0||frozen||special)return f(threshold);
 let t=f(threshold);
 if(count>budget*2)t=mul(t,1.1);else if(count>budget)t=mul(t,1.01);else if(count<budget-1)t=add(mul(t,.99),f(.009999990463256836));
 return t>1?t:1;
}
// 20B868 LOD fade (bytes out[0..3]). distance is 28B2C0's d (|center - eye| * view+0x34, times the
// age factor). model = the ROOT object's hlmt (346B4C) +0x40 disappear, +0x44 begin fade, +0x4C
// shadow fade (H3EK "reduce to L1", TagTool ShadowFadeDistance), +0x50 instance disappear; null
// when the definition has no model (+0x40 == NONE): the bytes stay 0. radius = object +0x28.
// lodScale = runtime throttle +0x14 object fade modifier (split screen also multiplies the
// per-type table 8AC710; one view here). projectedDiameter: 2a704c of the unscaled radius, used
// only when the model has no fade distances. alwaysVisible = object +4 bit 19 (bytes 0-2 = 255,
// byte 3 left as the caller had it).
function lodFade({distance,radius,threshold,model,lodScale,projectedDiameter=null,alwaysVisible=false}){
 if(alwaysVisible)return{bytes:[255,255,255,null]};
 if(!model)return{bytes:[0,0,0,null]};
 if(![distance,radius,threshold,model.disappear,model.beginFade,model.shadowFade,model.instanceDisappear,lodScale].every(Number.isFinite))throw Error('Native LOD fade inputs required');
 const d=f(distance);let D=f(model.disappear),B=f(model.beginFade),I=f(model.instanceDisappear);
 if(B>0&&sub(D,B)>f(1e-4)){
  let s=f(lodScale);s=s>f(.001)?s:f(.001);s=3>s?s:3;   // [846968] 0.001, [847180] 3.0
  I=mul(I,s);D=mul(D,s);B=mul(B,s);I=D>I?I:D;
 }
 const W=mul(f(radius),7),S=f(model.shadowFade),x=mul(f(threshold),d); // [847288] 7.0
 let shadow=1;
 if(x>=add(S,W))shadow=0;
 else if(x>S){shadow=sub(1,div(sub(x,S),W));shadow=shadow>0?shadow:0;shadow=1>shadow?shadow:1;if(!(f(.03)<shadow))shadow=0;} // [846A40] 0.03
 let lod=1;
 if(D>0&&sub(D,B)>f(1e-4)){
  if(d>=D)lod=0;
  else if(d>B){lod=sub(1,div(sub(d,B),sub(D,B)));lod=lod>0?lod:0;lod=1>lod?lod:1;}
 }else{
  if(!Number.isFinite(projectedDiameter))throw Error('Native projected diameter (2a704c) required for a model without fade distances');
  lod=div(sub(f(projectedDiameter),30),6);lod=lod>0?lod:0;lod=1>lod?lod:1; // [847330] 30, [847254] 6
 }
 let instance=1,I2=0<I?I:W;
 if(I2>0){if(d>=I2)instance=0;else if(d>mul(I2,.7)){const v0=div(sub(I2,d),mul(I2,.3)),v=v0>0?v0:0;if(1>v)instance=v;}} // [846DAC] 0.7, [846C20] 0.3
 const b=v=>{const p=mul(v,255);return p>=2147483648||p< -2147483648?0:Math.trunc(p)&255;};
 const shadowByte=b(shadow);return{bytes:[b(lod),b(instance),shadowByte,shadowByte]};
}
// 28B2C0: per-object fade bytes of a visibility-pass entry. Native inputs:
//  eyeDistance |center - view eye(+8)|, viewScale = render camera +0x34; ageFade = entry byte +1
//  bit 2 with ageSeconds = (game tick - object +0xA4) * seconds per tick (d *= (1-t) + 3.125t,
//  t = clamp(age/20)); special = throttle flag 8; shadowAllowed = 2528AC r12b; scalar1ec = the
//  object's cache +0x448 (current probe packet +0x1EC), null when 28BAC4 has no cache (no term);
//  localPlayerUnit / settledSeconds ((tick - object +0x3A0) * seconds per tick) for the aging
//  term; objectType (entry byte 0) and camo = object +0x360 (active camouflage, also string id
//  0x90 through 350AD0 for biped/vehicle/giant).
function objectFade(input){
 const {eyeDistance,viewScale,ageFade=false,ageSeconds=null,special=false,shadowAllowed,scalar1ec=null,localPlayerUnit=false,settledSeconds=null,objectType,camo=0}=input;
 if(![eyeDistance,viewScale].every(Number.isFinite)||typeof shadowAllowed!=='boolean'||!Number.isInteger(objectType))throw Error('Native object fade inputs required');
 let d=mul(f(eyeDistance),f(viewScale));
 if(ageFade&&!special){
  if(!Number.isFinite(ageSeconds))throw Error('Native object age (+0xA4) required for an age-faded entry');
  let t=div(f(ageSeconds),20);t=t>0?t:0;t=1>t?t:1;d=mul(d,add(sub(1,t),mul(t,f(3.125)))); // [847308] 20, [84719C] 3.125
 }
 const lod=lodFade({...input,distance:d}),bytes=lod.bytes.slice();
 let shadow=bytes[2];
 if(!shadowAllowed)shadow=0;
 else{
  if(shadow&&Number.isFinite(scalar1ec)){
   const s=f(scalar1ec),lo=s>2?s:2,hi=8>lo?lo:8;  // [8470EC] 2, [8472A0] 8
   shadow=Math.trunc(mul(mul(sub(hi,2),f(1/6)),shadow));if(bytes[3]!==null)bytes[3]=Math.trunc(mul(mul(sub(hi,2),f(1/6)),bytes[3])); // [846B94] 1/6
  }
  if(ageFade&&!localPlayerUnit){
   if(!Number.isFinite(settledSeconds))throw Error('Native object settle time (+0x3A0) required for an age-faded entry');
   let k=sub(1,sub(f(settledSeconds),2));k=k>0?k:0;k=1>k?k:1;shadow=Math.trunc(mul(f(shadow),k));
  }
 }
 // 28B3F9..28B4BA: the biped term checks the [0,1] range; the 350AD0 term does not (byte store).
 const c=f(camo);
 if(objectType===0&&c>=0&&1>=c)shadow=Math.trunc(mul(sub(1,c),f(shadow)))&255;
 if(shadow&&(objectType===0||objectType===1||objectType===12))shadow=Math.trunc(mul(sub(1,c),f(shadow)))&255;
 bytes[2]=shadow&255;
 return{bytes,distance:d};
}
// 28B33D: |center - eye| as ((dy^2 + dx^2) + dz^2).
function eyeDistance(center,eye){
 const dx=sub(center[0],eye[0]),dy=sub(center[1],eye[1]),dz=sub(center[2],eye[2]);
 return f(Math.sqrt(add(add(mul(dy,dy),mul(dx,dx)),mul(dz,dz))));
}
// 284638 -> 2A0504: the viewed user's unit casts its own projected shadow when that user's
// director camera perspective is first person (TLS +0x188 user*12 +0x604 == 0, 131A00) and
// throttle flag 4 is clear. Flag 4 is set only by 1800D8733 (MCC ShadowQuality == 0); MCC's
// DisableFirstPersonShadow byte (settings +0x14C) has no reader in this DLL. The unit is then
// excluded from the 2a05f4 world list. alpha = 1 - camo (object +0x360) inside [0,1]; size 1.0.
function firstPersonShadow({flags,perspective,unit,camo=0}){
 if(!Number.isInteger(flags)||!Number.isInteger(perspective))throw Error('Native throttle flags and director perspective required');
 if(perspective!==0||unit==null)return{draw:false,excluded:null,reason:perspective!==0?'director perspective '+perspective+' (not first person)':'no unit for the viewed user'};
 if(flags&4)return{draw:false,excluded:unit,reason:'throttle flag 4 (MCC ShadowQuality 0)'};
 const c=f(camo);return{draw:true,excluded:unit,alpha:c>=0&&1>=c?sub(1,c):1,size:1};
}
const api={producerAllowed,definitionAllowsShadow,hierarchySuppressed,projectedDiameter,decodeVisibleList,selectVisible,INITIAL_THRESHOLD,nextThreshold,lodFade,objectFade,eyeDistance,firstPersonShadow};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ShadowCasters=api;
})(typeof window!=='undefined'?window:globalThis);
