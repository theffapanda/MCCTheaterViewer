// Installed22F710/26BFEC/26C138/2330CC. Requires resolved native descriptors
// and weights; no film-clock cursor, simulationRandom or velocity substitution.
const f=Math.fround;
export const NATIVE_ROOT_WEIGHT_SCALE=1/8192; //26C3E4/26C418 literal39000000.
export function nativeRootPrimaryPackedWeight(additional){
 let value=8192;
 for(const e of additional){if(!Number.isInteger(e.animationId)||!Number.isInteger(e.packedWeight)||e.packedWeight< -32768||e.packedWeight>32767)throw Error('Native signed additional ID/weight required');if(e.animationId>=0&&e.packedWeight>0)value=((value-e.packedWeight)<<16)>>16;}
 return value;
}
const valid=c=>c&&c.initialized&&c.graphHandle!==0xffffffff&&c.animationId>=0;
export function nativeRootMotionChannel(manager){return valid(manager?.additional)?manager.additional:valid(manager?.primary)?manager.primary:null;}
export function nativeResourceMotion(resource,frame){
 const {type,frameCount,values}=resource;
 if(!Number.isInteger(frameCount)||frameCount<1||!Number.isInteger(frame)||frame<0||frame>=frameCount)throw Error('Native root frame outside resource');
 if(!Array.isArray(values)||values.length!==frameCount)throw Error('Native movement frames required');
 const row=values[frame];if(!row||row.some(v=>!Number.isFinite(v)))throw Error('Invalid native movement frame');
 if(type===0)return {translation:[0,0,0],yaw:0};
 if(type===1&&row.length===2)return {translation:[f(row[0]),f(row[1]),0],yaw:0};
 if(type===2&&row.length===3)return {translation:[f(row[0]),f(row[1]),0],yaw:f(row[2])};
 if(type===3&&row.length===4)return {translation:row.slice(0,3).map(f),yaw:f(row[3])};
 throw Error('Unverified native movement type/layout');
}
export function nativeChannelRootMotion(channel,{resource,additional=[]}={}){
 if(!valid(channel))return {translation:[0,0,0],yaw:0};
 if(!Number.isFinite(channel.speed)||!Number.isFinite(channel.frame))throw Error('Resolved native cursor/speed required');
 const baseWeight=f(nativeRootPrimaryPackedWeight(additional)*NATIVE_ROOT_WEIGHT_SCALE);
 const frame=Math.trunc(f(channel.frame)),base=nativeResourceMotion(resource,frame),translation=base.translation.map(v=>f(v*f(baseWeight)));let yaw=f(base.yaw*f(baseWeight));
 for(const entry of additional){
  if(entry.animationId<0||entry.packedWeight<=0)continue;
  const ratio=f(f(entry.resource.frameCount)/f(resource.frameCount));
  // 232878: requested base integer frame * frame-count ratio, clampedlast.
  const mapped=Math.trunc(Math.max(0,Math.min(entry.resource.frameCount-1,f(ratio*f(frame))))),motion=nativeResourceMotion(entry.resource,mapped),weight=f(f(entry.packedWeight)*NATIVE_ROOT_WEIGHT_SCALE),factor=f(weight*ratio);
  for(let i=0;i<3;i++)translation[i]=f(translation[i]+f(motion.translation[i]*factor));
  yaw=f(yaw+f(f(motion.yaw*weight)*ratio));
 }
 const speed=f(f(channel.speed)*f(30));return {translation:translation.map(v=>f(v*speed)),yaw:f(yaw*speed)};
}
export function nativeManagerRootMotion(manager,resolve){
 const channel=nativeRootMotionChannel(manager);if(!channel)return {translation:[0,0,0],yaw:0,channel:null};
 if(typeof resolve!=='function')throw Error('Native root resource/weight resolver required');
 return {...nativeChannelRootMotion(channel,resolve(channel)),channel:channel===manager.additional?'additional':'primary'};
}
