// Authored walk/run speeds drive the same blend in body pose and foot contacts.
export function groundedGait(localVelocity,clip){
 const [x,y]=localVelocity,speed=Math.hypot(x,y);if(speed<=.001)return null;
 const direction=name=>{const walk=clip('walk_'+name)?.speed,run=clip('move_'+name)?.speed;if(!(walk>0&&run>walk))return null;return {name,runWeight:Math.max(0,Math.min(1,(speed-walk)/(run-walk))),weight:Math.min(1,speed/walk)};};
 const a=direction(x>=0?'front':'back'),b=direction(y>=0?'left':'right');if(!a||!b)return null;
 const sideWeight=Math.abs(y)/(Math.abs(x)+Math.abs(y));
 return {a,b,sideWeight,weight:a.weight*(1-sideWeight)+b.weight*sideWeight};
}
// Native replicated velocity drives pose selection only; never player translation.
export function recordedMotion(track,clock,{order=Infinity,maxGap=.25,maxJump=4,maxSpeed=60}={}){
 const eligible=k=>k[0]<clock||k[0]===clock&&k[1]<=order;
 if(!eligible(track.start)||track.end&&eligible(track.end))return {velocity:[0,0,0],source:'outside-lifetime'};
 const rows=track.motion||[];let lo=0,hi=rows.length;
 while(lo<hi){const m=(lo+hi)>>1;if(eligible(rows[m].key))lo=m+1;else hi=m;}
 const motion=rows[lo-1];
 if(motion&&motion.velocity?.every(Number.isFinite))return {velocity:[...motion.velocity],source:'replicated-linear-velocity',key:motion.key,sourceBit:motion.sourceBit};
 // Replication is a delta stream: a velocity stays authoritative until replaced.
 // Old cache/export fallback: derive from a bounded recorded segment, rather
 // than two unrelated held snapshots on either side of the render clock.
 const positions=track.positions;lo=0;hi=positions.length;
 while(lo<hi){const m=(lo+hi)>>1;if(eligible(positions[m]))lo=m+1;else hi=m;}
 let a=positions[lo-1],b=positions[lo];
 if(a?.[0]===clock){let i=lo-2;while(i>=0&&positions[i][0]===clock)i--;if(positions[i]){b=a;a=positions[i];}}
 if(!a||!b||a[7]||b[7]||b[0]<=a[0]||b[0]-a[0]>maxGap*60||clock<b[0]&&order!==Infinity)return {velocity:[0,0,0],source:'unavailable'};
 const delta=b.slice(3,6).map((x,i)=>x-a[i+3]),distance=Math.hypot(...delta),seconds=(b[0]-a[0])/60;
 if(distance>maxJump||distance/seconds>maxSpeed)return {velocity:[0,0,0],source:'discontinuity'};
 return {velocity:delta.map(x=>x/seconds),source:'recorded-position-segment',keys:[a.slice(0,2),b.slice(0,2)]};
}
