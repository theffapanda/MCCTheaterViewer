import * as T from './three.module.js';
import './native-particle-functions.js';
import {registerEffectOwner,EFFECT_KIND,EFFECT_CONTRACT,viewEffects,liveTracks} from './native-effect-meshes.js';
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
 constructor(scene){this.group=new T.Group();scene.add(this.group);this.meshes=new Map();this.byTag=new Map();this.orientationKeys=new WeakMap();this.revision=0;registerEffectOwner(this);}
 // Native view (native-effect-meshes.js, packet section 16): each texture's billboard list is one effect mesh. update() replaces the
 // attributes every tick (versions restart at 0), so the entry carries this owner's own revision and the host is sent fresh vertices.
 nativeEffectMeshes(out){for(const item of this.meshes.values())if(item.mesh.visible&&item.positions.length)out.push({geometry:item.mesh.geometry,material:item.mesh.material,root:item.mesh,revision:this.revision});}
 setAssets(data,textures){
  this.clear();this.data=data;this.textures=textures;this.byTag=new Map();
  for(const entry of Object.values(data?.projectiles||{})){const volumes=entry.volumes.filter(v=>!v.unsupported).map(v=>({...v,nativeGpu:nativeGpu(v.gpu)}));if(volumes.length)this.byTag.set(entry.projectileTagIndex,volumes);}
 }
 // (tagIndex, location name, attachment marker, position, basis) -> that location's frame or null (projectile-effects.js projectileLocation).
 setLocations(resolve){this.location=resolve;}
 // Projectile tag indices with renderable volumes; recorded-shot reconstruction uses these.
 tags(){return new Set(this.byTag.keys());}
 mesh(texture){
  let item=this.meshes.get(texture);if(item)return item;
  // blend_mode add_src_times_srcalpha: dst+src.rgb*src.a. Viewer alpha stays coverage.
  const material=new T.MeshBasicMaterial({map:this.textures[texture],vertexColors:true,transparent:true,depthTest:true,depthWrite:false,toneMapped:false,side:T.DoubleSide,
   blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.SrcAlphaFactor,blendDst:T.OneFactor,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor});
  // The host's reading (native-effect-meshes.js): plain texture x vertex colour (albedo 0, no palette), additive, double-sided in
  // three's two passes; light_volume_fx default_vs multiplies the colour by V_ILLUM_EXPOSURE, as particles ('emissive').
  material.userData.nativeEffect={kind:EFFECT_KIND.beam,albedo:0,base:this.textures[texture],palette:this.textures[texture],alpha:this.textures[texture],blackPoint:false,premultiplied:false,side:2,twoPass:true,src:material.blendSrc,dst:material.blendDst,srcAlpha:material.blendSrcAlpha,dstAlpha:material.blendDstAlpha,contract:EFFECT_CONTRACT.emissive,fadeMode:0};
  const geometry=new T.BufferGeometry();item={mesh:new T.Mesh(geometry,material),positions:[],colors:[],uvs:[],centers:[],dirs:[],ks:[],lengths:[],ratios:[],spacings:[]};
  item.mesh.frustumCulled=false;item.mesh.userData.nativeLightVolume=true;this.group.add(item.mesh);this.meshes.set(texture,item);return item;
 }
 basis(track,clock,order,position){
  const P=(window.HaloHost||window.parent).HaloPlayback,rows=track.orientations||[];
  let keys=this.orientationKeys.get(track);if(!keys||keys.length!==rows.length){keys=rows.map(o=>o.key);this.orientationKeys.set(track,keys);}
  const row=rows.length?rows[P.lastIndex(keys,clock,order)]:null;
  if(row)return {forward:row.forward,left:row.left,up:row.up};
  // Unoriented recorded tracks: forward is the recorded displacement.
  const next=(window.HaloHost||window.parent).HaloProjectiles.positionAt(track,clock+1,Infinity),previous=(window.HaloHost||window.parent).HaloProjectiles.positionAt(track,clock-1,Infinity);
  const a=previous?.position||position,b=next?.position||position,d=b.map((x,i)=>x-a[i]),length=Math.hypot(...d);
  if(!(length>1e-6))return null;const forward=d.map(x=>x/length),side=[-forward[1],forward[0],0],s=Math.hypot(...side),left=s>1e-6?side.map(x=>x/s):[0,1,0];
  return {forward,left,up:[forward[1]*left[2]-forward[2]*left[1],forward[2]*left[0]-forward[0]*left[2],forward[0]*left[1]-forward[1]*left[0]]};
 }
 update(tracks,clock,order,camera){
  const hostView=viewEffects.host===true;
  for(const item of this.meshes.values()){item.positions.length=item.colors.length=item.uvs.length=item.centers.length=item.dirs.length=item.ks.length=item.lengths.length=item.ratios.length=item.spacings.length=0;}
  let volumes=0,profiles=0;const P=(window.HaloHost||window.parent).HaloPlayback,eye=camera.getWorldPosition(new T.Vector3()).toArray();
  const inputs=new Array(10).fill(0);inputs[1]=(((clock%TICKS_PER_SECOND)+TICKS_PER_SECOND)%TICKS_PER_SECOND)/TICKS_PER_SECOND;
  // Drawn from its start until its end (no end: every tick).
  const accepts=track=>!(!this.byTag.get(track.tagIndex)||!P.beforeOrAt(track.start,clock,order)||track.end&&P.beforeOrAt(track.end,clock,order));
  const live=liveTracks(this,tracks,clock,this.byTag,null,track=>this.byTag.get(track.tagIndex)?[track.start[0],track.end?track.end[0]:Infinity]:null,accepts);
  for(let k=0,n=live?live.length:tracks?.length||0;k<n;k++){const track=live?live[k]:tracks[k];
   const definitions=this.byTag.get(track.tagIndex);
   if(!definitions||!P.beforeOrAt(track.start,clock,order)||track.end&&P.beforeOrAt(track.end,clock,order))continue;
   const sample=(window.HaloHost||window.parent).HaloProjectiles.positionAt(track,clock,order);if(!sample||sample.status==='attached')continue;
   const basis=this.basis(track,clock,order,sample.position);if(!basis)continue;
   const elapsed=(clock-track.start[0])/TICKS_PER_SECOND;
   for(const v of definitions){
    // The volume's event starts after its delay (missile pod 0.35 s); its age runs from there.
    const age=elapsed-v.eventDelay[0];if(age<0)continue;
    const duration=v.eventDuration[0];inputs[2]=duration>0&&age<duration?age/duration:0;inputs[0]=0;
    const at=v.location==='root'&&!this.location?{position:sample.position,...basis}:this.location?.(track.tagIndex,v.location,v.attachmentMarker,sample.position,basis);if(!at)continue;
    const o=v.relativeOffset,origin=at.position.map((p,i)=>p+at.forward[i]*o[0]+at.left[i]*o[1]+at.up[i]*o[2]),dir=at.forward;
    const length=Native.evaluateTagProperty(v.length,inputs),offset=Native.evaluateTagProperty(v.offset,inputs),density=Native.evaluateTagProperty(v.profileDensity,inputs),profileLength=Native.evaluateTagProperty(v.profileLength,inputs);
    const count=Math.trunc(length*density),num=length*density;if(count<=0||!(density>0))continue;
    const spacing=1/density,item=this.mesh(v.texture);volumes++;
    for(let i=0;i<count;i++){
     inputs[0]=i/(num-1);
     // Exported state is clamped to 8-bit color/alpha (s_gpu_storage_argb8).
     const g=v.nativeGpu,color=Native.mapRange(g,COLOR,Native.evaluateProperty(g,COLOR,inputs)),alpha=Native.clamp(Native.evaluateProperty(g,ALPHA,inputs));
     const thickness=Native.evaluateProperty(g,THICKNESS,inputs),intensity=Native.evaluateProperty(g,INTENSITY,inputs);
     // Host mode (native-effect-meshes.js viewEffects): the host builds each profile's billboard, width and alpha from EACH view's eye
     // (flag viewVolume); the vertex carries the profile centre, the direction, thickness / profile count, and profile length /
     // brightness ratio / spacing. Its colour alpha is the profile alpha before the view terms. Before, the main camera's
     // billboards were drawn in every multi-view tile.
     // Plain numbers, no arrays per profile (12-17: this loop was 20 MB/s of garbage in a fight); the arithmetic and its order are unchanged.
     const along=offset+spacing*i,p0=origin[0]+dir[0]*along,p1=origin[1]+dir[1]*along,p2=origin[2]+dir[2]*along,c0=p0-eye[0],c1=p1-eye[1],c2=p2-eye[2],cl=Math.hypot(c0,c1,c2);
     const v0=cl>0?c0/cl:0,v1=cl>0?c1/cl:0,v2=cl>0?c2/cl:0,sinView=Math.hypot(dir[1]*v2-dir[2]*v1,dir[2]*v0-dir[0]*v2,dir[0]*v1-dir[1]*v0),seen=cl>0&&sinView>1e-6;
     if(!seen&&!hostView)continue;
     const width=thickness+(profileLength-thickness)*sinView;
     const r0=seen?(v1*dir[2]-v2*dir[1])/sinView:0,r1=seen?(v2*dir[0]-v0*dir[2])/sinView:0,r2=seen?(v0*dir[1]-v1*dir[0])/sinView:0;
     const q0=v1*r2-v2*r1,q1=v2*r0-v0*r2,q2=v0*r1-v1*r0;
     const overdraw=seen?Math.min(num,width/(spacing*sinView)):1,a=seen?alpha*(v.brightnessRatio+(1-v.brightnessRatio)*sinView)/overdraw:0;
     const red=Native.clamp(color[0])*intensity,green=Native.clamp(color[1])*intensity,blue=Native.clamp(color[2])*intensity;
     for(const corner of corners){const sx=corner[0],sy=corner[1],x=(sx-.5)*width,y=(sy-.5)*thickness;
      item.positions.push(p0+x*q0+y*r0,p1+x*q1+y*r1,p2+x*q2+y*r2);
      item.colors.push(red,green,blue,hostView?alpha:a);
      // HLSL texcoord origin is the image top; loaded textures are flipped.
      item.uvs.push(sx,1-sy);
      if(hostView){item.centers.push(p0,p1,p2);item.dirs.push(dir[0],dir[1],dir[2]);item.ks.push(thickness,num);item.lengths.push(profileLength);item.ratios.push(v.brightnessRatio);item.spacings.push(spacing);}}
     profiles++;
    }
   }
  }
  this.revision++;
  for(const item of this.meshes.values()){
   // New attribute objects every update: three frees only the buffers a geometry holds when it is disposed, so each
   // replaced (or deleted) attribute kept its GL buffer for the session (12-12 Assembly: ~8 buffers a frame, ~200 MB of
   // VRAM after 2 min of play). Disposing first frees last update's buffers; three uploads these on next use.
   const g=item.mesh.geometry;g.dispose();g.setAttribute('position',new T.Float32BufferAttribute(item.positions,3));g.setAttribute('color',new T.Float32BufferAttribute(item.colors,4));g.setAttribute('uv',new T.Float32BufferAttribute(item.uvs,2));
   const effect=item.mesh.material.userData.nativeEffect;if(effect)effect.viewVolume=hostView;
   if(hostView){g.setAttribute('decalCenter',new T.Float32BufferAttribute(item.centers,3));g.setAttribute('decalLight',new T.Float32BufferAttribute(item.dirs,3));g.setAttribute('ribbonK',new T.Float32BufferAttribute(item.ks,2));g.setAttribute('beamPalette',new T.Float32BufferAttribute(item.lengths,1));g.setAttribute('beamBlackPoint',new T.Float32BufferAttribute(item.ratios,1));g.setAttribute('decalFade',new T.Float32BufferAttribute(item.spacings,1));}
   else for(const name of ['decalCenter','decalLight','ribbonK','beamPalette','beamBlackPoint','decalFade'])if(g.getAttribute(name))g.deleteAttribute(name);
   item.mesh.visible=item.positions.length>0;
  }
  return {nativeLightVolumes:volumes,nativeLightVolumeProfiles:profiles};
 }
 clear(){for(const item of this.meshes.values()){item.mesh.geometry.dispose();item.mesh.material.dispose();this.group.remove(item.mesh);}this.meshes.clear();}
 dispose(){this.clear();this.group.removeFromParent();}
}
