'use strict';
// Compare authored BR footstep event frames with posed markers in the packaged
// shared Spartan body. The installed Icebox mode audit independently checks
// that body's rest skeleton and marker offsets against mode 8308.
const fs=require('node:fs');
const path=require('node:path');
const dir=process.argv[2]||path.resolve(__dirname,'../../.local-smoke/icebox-foot-pose');
const animations=JSON.parse(fs.readFileSync(path.join(dir,'animations.json')));
const model=JSON.parse(fs.readFileSync(path.join(dir,'7079.json')));
const events=JSON.parse(fs.readFileSync(path.join(dir,'footstep-animations.json'))).profiles['battle-rifle'];
function mul(a,b){return [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];}
function rotate(q,v){const p=mul(mul(q,[...v,0]),[-q[0],-q[1],-q[2],q[3]]);return p.slice(0,3);}
function footPosition(clip,values,frame,name){const nodes=clip.nodes,cache=[],get=i=>{if(cache[i])return cache[i];const off=(frame*nodes.length+i)*8,local={p:Array.from(values.subarray(off,off+3)),q:Array.from(values.subarray(off+3,off+7)),s:values[off+7]},parent=nodes[i].parent;if(parent<0)return cache[i]=local;const p=get(parent);return cache[i]={p:p.p.map((v,k)=>v+rotate(p.q,local.p.map(n=>n*p.s))[k]),q:mul(p.q,local.q),s:p.s*local.s};};const marker=model.markers.find(m=>m.name===name).instances[0],bone=get(marker.bone),rotated=rotate(bone.q,marker.position.map(n=>n*bone.s));return bone.p.map((v,i)=>v+rotated[i]);};
for(const label of ['move_front','move_back','move_left','move_right']){const c=animations.clips[`combat rifle ${label}.JMA`],bytes=Buffer.from(c.values,'base64'),values=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4),rows=[];
for(const event of events[label].events){const l=footPosition(c,values,event.frame,'left_foot'),r=footPosition(c,values,event.frame,'right_foot');rows.push({frame:event.frame,foot:event.foot,leftZ:l[2],rightZ:r[2],lower:l[2]<r[2]?'left':'right',deltaZ:Math.abs(l[2]-r[2])});}
console.log(label,JSON.stringify(rows));}
