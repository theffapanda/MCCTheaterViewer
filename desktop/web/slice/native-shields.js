import * as T from './three.module.js';
import {sourceRadiance} from './scene-radiance.js';

// Shader equations audited against the installed H3EK shield_impact_hlsl.
// Textures and static parameters are extracted from the installed MCC map.
// The impact amplitude is the native-derived accumulator, without an added
// event-age gain: H3EK ShieldImpactPS uses shield_dynamic_quantities.y directly.
// Noise view: the shipped halo3.dll creates the bitmap's shader view through
// 0x1802A233C. cloud_1/cloud_2 are dxt5 (format 16) with curve xRGB (1), so
// the view is DXGI 78 BC3_UNORM_SRGB (table 0x180801C90[16]); the sampler
// returns sRGB-decoded values. The caller passes textures already tagged
// SRGBColorSpace; do not override the colour space here.
export function nativeShieldMaterial(settings,noise1,noise2){
 for(const texture of [noise1,noise2]){if(texture.colorSpace!==T.SRGBColorSpace)throw Error('Shield noise must use the native sRGB view');texture.wrapS=texture.wrapT=T.RepeatWrapping;}
 const color=a=>new T.Vector3(a[0]*a[3],a[1]*a[3],a[2]*a[3]);
 return sourceRadiance(new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
  uniforms:{noise1:{value:noise1},noise2:{value:noise2},extrusion:{value:settings.extrusion},textureScale:{value:settings.textureScale},scrollSpeed:{value:settings.scrollSpeed},plasma1:{value:new T.Vector3(...settings.plasma1)},plasma2:{value:new T.Vector3(...settings.plasma2)},impact1:{value:color(settings.impact1)},impact2:{value:color(settings.impact2)},impactAmbient:{value:color(settings.impactAmbient)},over1:{value:color(settings.overshield1)},over2:{value:color(settings.overshield2)},overAmbient:{value:color(settings.overshieldAmbient)},time:{value:0},shieldDamage:{value:0},overshield:{value:0},exposure:{value:1}},
  vertexShader:`
   #include <common>
   #include <skinning_pars_vertex>
   uniform float extrusion;
   varying vec2 shieldUv;
   void main(){
    shieldUv=uv;
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 worldPosition=modelMatrix*vec4(transformed,1.0);
    vec3 worldNormal=normalize(mat3(modelMatrix)*objectNormal);
    worldPosition.xyz+=worldNormal*extrusion;
    gl_Position=projectionMatrix*viewMatrix*worldPosition;
   }`,
  fragmentShader:`
   uniform sampler2D noise1,noise2;
   uniform float textureScale,scrollSpeed,time,shieldDamage,overshield,exposure;
   uniform vec3 plasma1,plasma2,impact1,impact2,impactAmbient,over1,over2,overAmbient;
   varying vec2 shieldUv;
   void main(){
    float t=scrollSpeed*time;
    float n1=texture2D(noise1,(shieldUv+vec2(t/12.0,t/13.0))*textureScale).r;
    float n2=texture2D(noise2,(shieldUv-vec2(t/11.0,t/17.0))*textureScale).r;
    float base=1.0-abs(n1-n2);
    float p1=max(0.0,(pow(base,plasma1.x)-plasma1.z)*plasma1.y);
    float p2=max(0.0,(pow(base,plasma2.x)-plasma2.z)*plasma2.y);
    float ambient=1.0-min(1.0,p1+p2);
    vec3 impact=shieldDamage*(p1*impact1+p2*impact2+ambient*impactAmbient);
    vec3 over=overshield*(p1*over1+p2*over2+ambient*overAmbient);
    gl_FragColor=vec4((impact+over)*exposure,1.0);
    #include <colorspace_fragment>
   }`
 }),'already-exposed');
}

export function attachNativeShield(rig,material){
 let shells=[];
 const refresh=(sources=rig.bodyMeshes??rig.root.children.filter(m=>m.isSkinnedMesh&&m.material!==material))=>{
  for(const mesh of shells)mesh.removeFromParent();
  shells=sources.map(source=>{const mesh=new T.SkinnedMesh(source.geometry,material);mesh.bind(source.skeleton,source.bindMatrix);mesh.frustumCulled=false;mesh.visible=false;source.parent.add(mesh);return mesh;});
 };
 refresh();
 return {refresh,get visible(){return shells.some(mesh=>mesh.visible);},dispose(){for(const mesh of shells)mesh.removeFromParent();material.dispose();},update(input){
  const valid=input&&['time','shieldDamage','overshield','exposure'].every(k=>Number.isFinite(input[k]))&&input.shieldDamage>=0&&input.overshield>=0&&input.exposure>=0;
  for(const mesh of shells)mesh.visible=!!valid&&(input.shieldDamage>0||input.overshield>0);
  if(valid)for(const k of ['time','shieldDamage','overshield','exposure'])material.uniforms[k].value=input[k];
  return !!valid;
 }};
}

export function shieldInputForActor(input,track,clock,order=Infinity){
 return input&&track&&(input.verified===true||input.source==='halo3-native-player-state/v1')&&input.clock===clock&&input.order===order&&input.lifetime===track.lifetime?input:null;
}
