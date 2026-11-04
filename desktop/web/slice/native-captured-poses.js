import {updateModelWorld} from './model-world-matrices.js';
import * as T from './three.module.js';
export class NativeCapturedPoses {
 constructor({manifest,buffer}){
  if(manifest.schema!=='native-theater-poses/v1'||buffer.byteLength!==manifest.byteLength||manifest.nodeCount!==51)throw Error('Invalid native theater pose resource');
  this.manifest=manifest;this.buffer=buffer;this.streams=new Map();this.mappings=new Map();this.matrix=new T.Matrix4();this.parent=new T.Matrix4();this.local=new T.Matrix4();
  for(const m of manifest.trackMappings){let list=this.mappings.get(m.trackId);if(!list)this.mappings.set(m.trackId,list=[]);list.push({...m,startTick:Math.round(m.start*60),endTick:Math.round(m.end*60)});}
  for(const f of manifest.frames){if(!Number.isSafeInteger(f.offset)||f.offset<0||f.offset+51*52>buffer.byteLength)throw Error('Invalid native pose offset');const key=f.datum;let s=this.streams.get(key);if(!s)this.streams.set(key,s=new Map());const tick=Math.round(f.clock*60);if(s.has(tick))throw Error('Duplicate native generation/tick');s.set(tick,f);}
 }
 sample(track,seconds){const tick=Math.floor(seconds*60+1e-4),mapping=this.mappings.get(track.id)?.find(m=>tick>=m.startTick&&tick<=m.endTick);if(!mapping)return null;const f=this.streams.get(mapping.datum)?.get(tick);return f?{frame:f,values:new Float32Array(this.buffer,f.offset,51*13)}:null;}
 matrixAt(values,index,target){const i=index*13,s=values[i];return target.set(values[i+1]*s,values[i+4]*s,values[i+7]*s,values[i+10],values[i+2]*s,values[i+5]*s,values[i+8]*s,values[i+11],values[i+3]*s,values[i+6]*s,values[i+9]*s,values[i+12],0,0,0,1);}
 apply(rig,sample){if(!sample)return false;if(rig.bones.length!==51||rig.data.bones.some((b,i)=>b.name!==this.manifest.skeleton[i].name||b.parent!==this.manifest.skeleton[i].parent))throw Error('Native pose skeleton mismatch');rig.root.position.set(0,0,0);rig.root.quaternion.identity();rig.root.scale.set(1,1,1);for(let i=0;i<51;i++){const p=rig.data.bones[i].parent;this.matrixAt(sample.values,i,this.matrix);if(p>=0)this.local.copy(this.matrixAt(sample.values,p,this.parent)).invert().multiply(this.matrix);else this.local.copy(this.matrix);this.local.decompose(rig.bones[i].position,rig.bones[i].quaternion,rig.bones[i].scale);}updateModelWorld(rig.root);return true;}
}
