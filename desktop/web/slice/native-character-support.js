// Installed Halo 3 B209D845...: 218FFC, candidate loop 2191C8..219414.
// Contacts are native controller records, in native iterator order. This stage
// selects a record; it does not manufacture a manifold from render geometry.
const f=Math.fround,maximum=f(3.4028234663852886e38),epsilon=f(.0001);
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const dot=(a,b)=>f(f(f(f(a[0])*f(b[0]))+f(f(a[1])*f(b[1])))+f(f(a[2])*f(b[2])));
// The velocity dot has a different addition order in the installed code.
const motionDot=(a,b)=>f(f(f(f(a[1])*f(b[1]))+f(f(a[0])*f(b[0])))+f(f(a[2])*f(b[2])));
const cross=(a,b)=>[f(f(a[1]*b[2])-f(a[2]*b[1])),f(f(a[2]*b[0])-f(a[0]*b[2])),f(f(a[0]*b[1])-f(a[1]*b[0]))];
function normalize(v,fallback){const length=f(Math.sqrt(dot(v,v)));return Math.abs(length)<epsilon?(fallback?[...fallback]:v):v.map(x=>f(x*f(1/length)));}
// 21A56C: normal combination for the one/two/three selected constraints.
// The caller resolves native filtering/transforms before passing normals.
export function nativeCharacterSupportNormal(reference,normals){
 if(!vector(reference)||!Array.isArray(normals)||normals.length>3||!normals.every(vector))throw Error('Native support reference and at most three contact normals required');
 const ns=normals.map(n=>n.map(f));let negative=-1,lowest=0;
 for(let i=0;i<ns.length;i++)if(ns[i][2]<lowest&&ns[i][2]>f(-.999)){lowest=ns[i][2];negative=i;}
 let result=[0,0,1];
 if(ns.length===1)result=ns[0];
 else if(ns.length===3&&negative>=0){const n=ns[negative],z=f(-n[2]);result=[f(f(n[0]*z)+0),f(f(n[1]*z)+0),f(f(n[2]*z)+1)];}
 else if(ns.length===2){
  if(negative>=0){const edge=cross(ns[0],ns[1]);result=negative===0?cross(edge,ns[0]):cross(ns[1],edge);}
  else{const mean=normalize(ns[0].map((v,i)=>f(v+ns[1][i])));result=dot(reference,mean)>dot(reference,ns[0])?ns[0]:mean;}
 }
 return normalize(result,[0,0,1]);
}
// 219F1D..21A375: project the native support query onto at most three
// constraints. Eligibility and any rotated basis are supplied by the caller.
export function nativeCharacterSupportConstraints(direction,contacts,{specialMode=false}={}){
 if(!vector(direction)||!contacts.every(c=>vector(c.normal)&&typeof c.eligible==='boolean'))throw Error('Native constraint query inputs required');
 let reference=normalize(direction.map(f)),projected=[...reference];const selected=[];
 if(dot(reference,reference)!==0)for(let pass=0;pass<3;pass++){
  let best=-1,score=maximum;
  for(let i=0;i<contacts.length;i++){
   const c=contacts[i];if(!c.eligible)continue;
   const a=dot(projected,c.normal),b=motionDot(reference,c.normal);
   if(a<f(-.025)&&a<score&&b<f(-.025)){best=i;score=a;}
  }
  if(best<0){
   if(selected.length||!specialMode)break;
   best=contacts.findIndex(c=>c.eligible);if(best<0)break;
   reference=contacts[best].normal.map(x=>f(-x));projected=[...reference];score=-1;
  }
  selected.push(best);
  if(selected.length===1)projected=reference.map((x,i)=>f(x-f(contacts[best].normal[i]*score)));
  else if(selected.length===2){const edge=normalize(cross(contacts[selected[0]].normal,contacts[best].normal));const amount=motionDot(edge,reference);projected=edge.map(x=>f(x*amount));}
 }
 return {selected,normal:nativeCharacterSupportNormal(reference,selected.map(i=>contacts[i].normal))};
}
// 2199C4's unrotated, static-body path. Dynamic previous-body constraints,
// material40 slope overrides, and object filtering must be resolved before
// this entry point can be used. They are not silently treated as static.
export function nativeStaticCharacterSupport({flags,contextField0C,bodyMotion,controllerVelocity,previousNormal,throttle,minimumNormalZ,moving,contacts}){
 if(!Number.isInteger(flags)||(flags&0x40)||!Number.isInteger(contextField0C)||![bodyMotion,controllerVelocity,previousNormal,throttle].every(vector)||!Number.isFinite(minimumNormalZ)||typeof moving!=='boolean'||!contacts.every(c=>vector(c.normal)&&c.object===-1&&c.body===-1&&!(c.flags&0x40)))throw Error('Explicit unrotated native static support context required');
 if(!moving&&contextField0C!==-1&&(flags&0x80))throw Error('Native parent-relative motion required');
 let direction=bodyMotion.map(f);
 if(moving)direction=direction.map((v,i)=>f(v-f(controllerVelocity[i])));
 if(flags&2)direction=direction.map((v,i)=>f(v-f(previousNormal[i])));
 else if(!(flags&0x20)){
  if(contextField0C!==0)direction=[0,0,-1];
  else if(direction[2]<0)direction[2]=f(direction[2]*30);
  if(dot(throttle,throttle)===0)direction=[0,0,-1];
 }
 const result=nativeCharacterSupportConstraints(direction,contacts.map(c=>({normal:c.normal,eligible:true})),{specialMode:!!(flags&0x20)});
 return {...result,supported:result.selected.length>0&&(!!(flags&0x20)||result.normal[2]>f(minimumNormalZ))};
}
export function nativeCharacterSupportCandidates({flags,up,motion,motionScale,bodyMotion,minimumNormalZ,specialEnabled,contacts}){
 if(!Number.isInteger(flags)||![up,motion,bodyMotion].every(vector)||![motionScale,minimumNormalZ].every(Number.isFinite)||typeof specialEnabled!=='boolean'||!Array.isArray(contacts))throw Error('Explicit native character-contact inputs required');
 // Early bypass at 219085..2190A7; the outer routine handles its flags.
 if((flags&4)||(flags&3)===1||(flags&0x18))return {bypass:true};
 const bit5=!!(flags&0x20),specialMode=bit5&&(!(flags&0x40)||!!(flags&2));
 let selected=-1,highest=-1,alignment=-maximum,highestAlignment=-maximum;
 let selectedSpecial=false,selectedHasObject=false,selectedClosing=-maximum,distance=maximum,anyFlag2=false;
 for(let i=0;i<contacts.length;i++){
  const c=contacts[i];
  if(!vector(c.normal)||!vector(c.transformedNormal)||!Number.isFinite(c.distance)||![c.flags,c.object,c.body].every(Number.isInteger))throw Error('Incomplete native contact record '+i);
  const n=c.normal.map(f),transformed=c.transformedNormal.map(f);
  const normalUp=dot(n,up),towardMotion=f(-f(dot(n,motion)*f(motionScale)));
  const alongBody=motionDot(n,bodyMotion),closing=f(-alongBody);
  const alongBodyXY=f(f(n[1]*f(bodyMotion[1]))+f(n[0]*f(bodyMotion[0])));
  const special=!!(((specialMode&&specialEnabled)||((c.flags&4)&&!(flags&0x100)))&&(towardMotion>=f(-.001)||specialMode));
  if(normalUp>highestAlignment){highestAlignment=normalUp;highest=i;}
  if(motionDot(transformed,n)<=f(-.002)||(c.body===-1&&closing<=0))continue;
  let choose=false;
  if(selectedHasObject&&c.object===-1)choose=true;
  else if(special){
   if(bit5||alongBodyXY<=f(.5))choose=!selectedSpecial||closing>selectedClosing;
  }else if(!selectedSpecial){
   if(n[2]>=f(minimumNormalZ))choose=distance>f(c.distance);
   else if(normalUp>=f(alignment+epsilon))choose=true;
   else if(normalUp>f(alignment-epsilon))choose=distance>f(c.distance);
  }
  anyFlag2 ||= !!(c.flags&2);
  if(choose){selected=i;selectedSpecial=special;alignment=Math.max(alignment,normalUp);selectedClosing=closing;selectedHasObject=c.object!==-1;distance=f(c.distance);}
 }
 return {bypass:false,selected,highest,selectedSpecial,anyFlag2,alignment,highestAlignment,selectedClosing,distance};
}

// 218FFC through its return, for the unrotated static path. In particular,
// supported and landing are DIFFERENT outputs: a fallback normal alone does
// not set result bit 1. Airborne transitions consume that bit, not !bit0.
export function nativeStaticCharacterSupportResult(input){
 const {flags,contacts,islandActive,resultFlags,controllerVelocity,previousNormal}=input;
 if(typeof islandActive!=='boolean'||!Number.isInteger(resultFlags)||(flags&0x40)||Math.fround(input.motionScale)!==Math.fround(input.throttle?.[0])||!contacts.every(c=>c.body===-1&&c.object===-1&&!(c.flags&0x40)))throw Error('Unrotated static result context required');
 const candidate=nativeCharacterSupportCandidates(input);
 let result=resultFlags&~1,normal=[...previousNormal],selected=-1;
 if(candidate.bypass){if(flags&0x18)result|=1;}
 else if(candidate.selected>=0&&candidate.selectedSpecial){normal=normalize(contacts[candidate.selected].normal.map(f),[0,0,1]);result|=2;}
 else{
  const fallback=nativeStaticCharacterSupport({...input,moving:dot(controllerVelocity,controllerVelocity)!==0});
  if(fallback.supported){normal=fallback.normal;if(candidate.selected>=0){result|=2;selected=candidate.selected;}}
  else result|=1;
 }
 if(!islandActive)result&=~1;
 if(candidate.anyFlag2)selected=-1;
 return {resultFlags:result,selected,normal};
}
