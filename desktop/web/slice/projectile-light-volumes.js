import * as T from './three.module.js';
import './native-particle-functions.js';
const Native=globalThis.HaloNativeFunctions;

// Projectile-attached light_volume_system parts (e.g. plasma bolts).
// CPU state: halo3.dll c_light_volume_gpu::set_shader_state 0x1802A976C and
// render 0x18022706B; per-profile state: light_volume_update.hlsl; billboard and
// overdraw: light_volume.fx default_vs. Inputs (light_volume_state.fx):
//  0 profile percentile, 1 game time = fractional second of the tick clock
//  (0x140737D2E), 2 system age = owning event elapsed/duration while the event
//  is active, otherwise 0 (effect part state 0x1404530B0).
// The volume is kept while its projectile exists. The engine keeps or deletes
// the system after its event by effect-datum flag bit 22, which is untraced; a
// plasma bolt's only visual is this volume, so it must outlive its 1-tick event.
const TICKS_PER_SECOND=60;
// Per-profile state uses the cache's runtime m_gpu_data, exactly what
// light_volume_update.hlsl reads (g_all_properties/functions/colors). Words are
// float32 bit patterns; bitfield operands are integer-valued floats.
const f32=new Float32Array(1),u32=new Uint32Array(f32.buffer),word=x=>{u32[0]=x;return f32[0];};
function nativeGpu(raw){
 return {properties:raw.properties.map(p=>p.map(word)),
  functions:raw.functions.map(w=>{const v=w.map(word);return {type:v[0],domain:v[1],min:v[2],max:v[3],flags:v[4],excludeMin:v[5],excludeMax:v[6],innards:v.slice(8)};}),
  colors:raw.colors.map(c=>c.map(word).slice(0,3))};
}
// light_volume_property.fx e_property.
const THICKNESS=0,COLOR=1,ALPHA=2,INTENSITY=3;
const corners=[[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]];
export class ProjectileLightVolumes{
 constructor(scene){this.group=new T.Group();scene.add(this.group);this.meshes=new Map();this.byTag=new Map();this.orientationKeys=new WeakMap();}
 setAssets(data,textures){
  this.clear();this.data=data;this.textures=textures;this.byTag=new Map();
  for(const entry of Object.values(data?.projectiles||{})){const volumes=entry.volumes.filter(v=>!v.unsupported).map(v=>({...v,nativeGpu:nativeGpu(v.gpu)}));if(volumes.length)this.byTag.set(entry.projectileTagIndex,volumes);}
 }
 // Projectile tag indices with renderable volumes; recorded-shot reconstruction uses these.
 tags(){return new Set(this.byTag.keys());}
 mesh(texture){
  let item=this.meshes.get(texture);if(item)return item;
  // blend_mode add_src_times_srcalpha: dst+src.rgb*src.a. Viewer alpha stays coverage.
  const material=new T.MeshBasicMaterial({map:this.textures[texture],vertexColors:true,transparent:true,depthTest:true,depthWrite:false,toneMapped:false,side:T.DoubleSide,
   blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.SrcAlphaFactor,blendDst:T.OneFactor,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor});
  const geometry=new T.BufferGeometry();item={mesh:new T.Mesh(geometry,material),positions:[],colors:[],uvs:[]};
  item.mesh.frustumCulled=false;item.mesh.userData.nativeLightVolume=true;this.group.add(item.mesh);this.meshes.set(texture,item);return item;
 }
 basis(track,clock,order,position){
  const P=window.parent.HaloPlayback,rows=track.orientations||[];
  let keys=this.orientationKeys.get(track);if(!keys||keys.length!==rows.length){keys=rows.map(o=>o.key);this.orientationKeys.set(track,keys);}
  const row=rows.length?rows[P.lastIndex(keys,clock,order)]:null;
  if(row)return {forward:row.forward,left:row.left,up:row.up};
  // Unoriented recorded tracks: forward is the recorded displacement.
  const next=window.parent.HaloProjectiles.positionAt(track,clock+1,Infinity),previous=window.parent.HaloProjectiles.positionAt(track,clock-1,Infinity);
  const a=previous?.position||position,b=next?.position||position,d=b.map((x,i)=>x-a[i]),length=Math.hypot(...d);
  if(!(length>1e-6))return null;const forward=d.map(x=>x/length),side=[-forward[1],forward[0],0],s=Math.hypot(...side),left=s>1e-6?side.map(x=>x/s):[0,1,0];
  return {forward,left,up:[forward[1]*left[2]-forward[2]*left[1],forward[2]*left[0]-forward[0]*left[2],forward[0]*left[1]-forward[1]*left[0]]};
 }
 update(tracks,clock,order,camera){
  for(const item of this.meshes.values()){item.positions.length=item.colors.length=item.uvs.length=0;}
  let volumes=0,profiles=0;const P=window.parent.HaloPlayback,eye=camera.getWorldPosition(new T.Vector3()).toArray();
  const inputs=new Array(10).fill(0);inputs[1]=(((clock%TICKS_PER_SECOND)+TICKS_PER_SECOND)%TICKS_PER_SECOND)/TICKS_PER_SECOND;
  for(const track of tracks||[]){
   const definitions=this.byTag.get(track.tagIndex);
   if(!definitions||!P.beforeOrAt(track.start,clock,order)||track.end&&P.beforeOrAt(track.end,clock,order))continue;
   const sample=window.parent.HaloProjectiles.positionAt(track,clock,order);if(!sample||sample.status==='attached')continue;
   const basis=this.basis(track,clock,order,sample.position);if(!basis)continue;
   const elapsed=(clock-track.start[0])/TICKS_PER_SECOND;
   for(const v of definitions){
    const duration=v.eventDuration[0];inputs[2]=duration>0&&elapsed<duration?elapsed/duration:0;inputs[0]=0;
    const o=v.relativeOffset,origin=sample.position.map((p,i)=>p+basis.forward[i]*o[0]+basis.left[i]*o[1]+basis.up[i]*o[2]),dir=basis.forward;
    const length=Native.evaluateTagProperty(v.length,inputs),offset=Native.evaluateTagProperty(v.offset,inputs),density=Native.evaluateTagProperty(v.profileDensity,inputs),profileLength=Native.evaluateTagProperty(v.profileLength,inputs);
    const count=Math.trunc(length*density),num=length*density;if(count<=0||!(density>0))continue;
    const spacing=1/density,item=this.mesh(v.texture);volumes++;
    for(let i=0;i<count;i++){
     inputs[0]=i/(num-1);
     // Exported state is clamped to 8-bit color/alpha (s_gpu_storage_argb8).
     const g=v.nativeGpu,color=Native.mapRange(g,COLOR,Native.evaluateProperty(g,COLOR,inputs)).map(Native.clamp),alpha=Native.clamp(Native.evaluateProperty(g,ALPHA,inputs));
     const thickness=Native.evaluateProperty(g,THICKNESS,inputs),intensity=Native.evaluateProperty(g,INTENSITY,inputs);
     const p=origin.map((x,j)=>x+dir[j]*(offset+spacing*i)),c=p.map((x,j)=>x-eye[j]),cl=Math.hypot(...c);if(!(cl>0))continue;
     const view=c.map(x=>x/cl),cross=[dir[1]*view[2]-dir[2]*view[1],dir[2]*view[0]-dir[0]*view[2],dir[0]*view[1]-dir[1]*view[0]],sinView=Math.hypot(...cross);
     if(!(sinView>1e-6))continue;
     const width=thickness+(profileLength-thickness)*sinView;
     const b1=[view[1]*dir[2]-view[2]*dir[1],view[2]*dir[0]-view[0]*dir[2],view[0]*dir[1]-view[1]*dir[0]].map(x=>x/sinView);
     const b0=[view[1]*b1[2]-view[2]*b1[1],view[2]*b1[0]-view[0]*b1[2],view[0]*b1[1]-view[1]*b1[0]];
     const overdraw=Math.min(num,width/(spacing*sinView)),a=alpha*(v.brightnessRatio+(1-v.brightnessRatio)*sinView)/overdraw;
     for(const [sx,sy]of corners){const x=(sx-.5)*width,y=(sy-.5)*thickness;
      item.positions.push(p[0]+x*b0[0]+y*b1[0],p[1]+x*b0[1]+y*b1[1],p[2]+x*b0[2]+y*b1[2]);
      item.colors.push(color[0]*intensity,color[1]*intensity,color[2]*intensity,a);
      // HLSL texcoord origin is the image top; loaded textures are flipped.
      item.uvs.push(sx,1-sy);}
     profiles++;
    }
   }
  }
  for(const item of this.meshes.values()){
   const g=item.mesh.geometry;g.setAttribute('position',new T.Float32BufferAttribute(item.positions,3));g.setAttribute('color',new T.Float32BufferAttribute(item.colors,4));g.setAttribute('uv',new T.Float32BufferAttribute(item.uvs,2));
   item.mesh.visible=item.positions.length>0;
  }
  return {nativeLightVolumes:volumes,nativeLightVolumeProfiles:profiles};
 }
 clear(){for(const item of this.meshes.values()){item.mesh.geometry.dispose();item.mesh.material.dispose();this.group.remove(item.mesh);}this.meshes.clear();}
 dispose(){this.clear();this.group.removeFromParent();}
}
