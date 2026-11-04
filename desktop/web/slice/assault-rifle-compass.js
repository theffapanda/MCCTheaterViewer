import './native-particle-functions.js';

const f=Math.fround,PI=f(Math.PI),TAU=f(2*Math.PI);
const model='objects\\weapons\\rifle\\assault_rifle\\fp_assault_rifle\\fp_assault_rifle';

// Retail halo3.dll b209d845...efb63, object import 'compass' (0x202),
// 180348811..1803488A4: atan2(forward.x, forward.y) minus scenario north.
// Near vertical returns zero; a zero horizontal angle exports one, not zero.
export function compassInput(direction,north){
 if(!direction?.every(Number.isFinite)||!Number.isFinite(north))return null;
 const [x,y,z]=direction,length=Math.hypot(x,y,z);
 if(!length)return null;
 if(Math.abs(f(z/length))>=f(.995))return 0;
 let angle=f(f(Math.atan2(f(x/length),f(y/length)))-f(north));
 if(angle>=PI)angle=f(angle-TAU);
 if(angle<=-PI)angle=f(angle+TAU);
 if(angle<0)angle=f(angle+TAU);
 const input=f(angle/TAU);
 return input>0?Math.min(1,input):1;
}

export function sampleCompass(direction,profile,count=8){
 const input=compassInput(direction,profile?.north);
 if(input===null)return null;
 const animation=profile.shader.animations.find(a=>a.name==='self_illum_map')?.functions;
 if(animation?.length!==1||animation[0].type!==7||animation[0].input!=='compass'||animation[0].range)return null;
 const fn=animation[0],F=globalThis.HaloNativeFunctions;
 const value=F.definitionScalar(fn.data,F.definitionCurve(fn.data,input,0));
 // 180289D5D..180289DBB: floorf(fmodf(mapped frame, bitmap count)).
 const frame=Math.floor(f(value%count));
 return Number.isFinite(frame)&&frame>=0&&frame<count?{input,frame,north:profile.north}:null;
}

export class AssaultRifleCompass{
 constructor(T,texture,index,mapHash){
  this.T=T;this.profile=index.maps?.[mapHash];
  this.frames=index.frames.map(frame=>texture(frame.file,T.SRGBColorSpace));
 }
 attach(data,materials){
  if(data.tag!==model||!this.profile)return;
  const i=data.materials.findIndex(m=>m.name==='compass');if(i<0)return;
  const T=this.T,args=new Map(this.profile.shader.arguments.map(a=>[a.name,a.value]));
  const tint=args.get('self_illum_color').slice(0,3),gain=args.get('self_illum_intensity')[0];
  const material=new T.MeshBasicMaterial({map:this.frames[0],color:new T.Color(...tint).multiplyScalar(gain),
   transparent:true,premultipliedAlpha:true,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,
   depthWrite:false,side:T.DoubleSide,toneMapped:false});
  // simple_with_alpha_mask multiplies RGB by bitmap alpha before additive blending.
  material.userData.nativeDisplay={tint,gain};material.userData.assaultRifleCompass=true;
  materials[i].dispose();materials[i]=material;
 }
 update(rig,direction){
  if(rig.data.tag!==model)return null;
  const material=rig.materials.find(m=>m.userData.assaultRifleCompass);
  const state=material?sampleCompass(direction,this.profile,this.frames.length):null;
  if(state)material.map=this.frames[state.frame];
  rig.displayedCompass=state;return state;
 }
}
