// Run via --focused-smoke-report/--follow-smoke-script, or the standalone page
// staged by test-objective-material.mjs. Actual hill fragment source is rendered
// against independent numeric fixtures; only the vertex inputs are controlled.
(async()=>{
 window.__mccScenePreparationEvidence={phase:'preparing'};
 let renderer,target,material,geometry;
 const checks=[];
 try{
  const T=await import('./slice/three.module.js');
  const {hillMaterial}=await import('./slice/objective-assets.js');
  const {installSceneRadiance,setSceneRadiance}=await import('./slice/scene-radiance.js');
  const response=await fetch('./slice/assets/objectives/index.json');
  if(!response.ok)throw Error('Objective source bindings unavailable: '+response.status);
  const index=await response.json(),shader=index.shaders.find(s=>s.tag.endsWith('koth_shield'));
  const source=name=>shader.constants[shader.arguments.indexOf(name)];
  const samples={self_illum_map:[48,96,144,255],self_illum_detail_map:[80,48,32,255],warp_map:[128,128,0,255],overlay_map:[96,64,32,255]};
  const textures=new Map();
  for(const map of shader.maps){
   const bytes=samples[map.usage]||samples.self_illum_map;
   const texture=new T.DataTexture(new Uint8Array(bytes),1,1);
   texture.needsUpdate=true;texture.minFilter=texture.magFilter=T.NearestFilter;
   texture.wrapS=texture.wrapT=T.RepeatWrapping;textures.set(map.file,texture);
  }
  material=hillMaterial({index,textures});
  const u=material.uniforms;
  u.warpAmount.value.set(0,0);u.tint.value.setRGB(1,.5,.25);
  u.gpuEye={value:new T.Vector3(0,0,1)};
  u.gpuDistanceFade={value:1};
  material.vertexShader='varying vec2 vUv;varying vec3 vNormal,vEye;varying float vDistanceFade;uniform vec3 gpuEye;uniform float gpuDistanceFade;void main(){vUv=vec2(.37,.63);vNormal=vec3(0.,0.,1.);vEye=gpuEye;vDistanceFade=gpuDistanceFade;gl_Position=vec4(position.xy,0.,1.);}';
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
  renderer=new T.WebGLRenderer({canvas,antialias:false,premultipliedAlpha:false});
  renderer.setSize(1,1,false);renderer.autoClear=false;
  target=new T.WebGLRenderTarget(1,1,{count:2,type:T.UnsignedByteType,format:T.RGBAFormat,depthBuffer:false,stencilBuffer:false});
  const scene=new T.Scene(),camera=new T.Camera();
  geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  scene.add(new T.Mesh(geometry,material));
  const entry=installSceneRadiance(material);installSceneRadiance(material);
  if(entry!==material.userData.sceneRadianceBinding)throw Error('Duplicate radiance binding');
  const background=[8/255,13/255,18/255],backgroundAlpha=153/255;
  const normalized=bytes=>bytes.slice(0,3).map(v=>v/255);
  const mask=normalized(samples.self_illum_map),detail=normalized(samples.self_illum_detail_map),lines=normalized(samples.overlay_map),tint=[1,.5,.25];
  const profile={exposure:.6,alternateExposure:.4,bloom:{hdrScale:2}};
  const cases=[
   {name:'authored center',cosine:1},
   {name:'authored edge',cosine:0},
   {name:'authored oblique',cosine:.25},
   {name:'native distance fade',cosine:0,distanceFade:.5},
   {name:'zero detail and overlay',cosine:0,detail:[0,0,0],overlayIntensity:0},
   {name:'colored overlay only',cosine:0,detail:[0,0,0],overlayIntensity:3,overlayTint:[.25,.75,.5]},
   {name:'overlay ignores self-illumination compensation',cosine:0,detail:[0,0,0],overlayIntensity:3,overlayTint:[.25,.75,.5],compensation:.1},
   {name:'single exposure and self-illumination compensation',cosine:0,exposure:.3,compensation:.2},
   {name:'fallback after native draw ignores native compensation',cosine:1,native:false}
  ];
  for(const fixture of cases){
   const actualDetail=fixture.detail||detail,overlayIntensity=fixture.overlayIntensity??source('overlay_intensity')[0],overlayTint=fixture.overlayTint||source('overlay_tint').slice(0,3);
   u.detail.value.image.data.set([...actualDetail.map(v=>Math.round(v*255)),255]);u.detail.value.needsUpdate=true;
   u.overlayIntensity.value=overlayIntensity;u.overlayTint.value.fromArray(overlayTint);
   u.gpuEye.value.set(Math.sqrt(1-fixture.cosine**2),0,fixture.cosine);
   u.gpuDistanceFade.value=fixture.distanceFade??1;
   const exposure=fixture.exposure??profile.exposure,compensation=fixture.compensation??profile.alternateExposure;
   setSceneRadiance(material,{...profile,exposure,alternateExposure:compensation},fixture.native!==false);
   renderer.setRenderTarget(target);renderer.setClearColor(new T.Color(...background),backgroundAlpha);renderer.clear();renderer.render(scene,camera);
   const ldr=new Uint8Array(4),hdr=new Uint8Array(4);
   renderer.readRenderTargetPixels(target,0,0,1,1,ldr,0,0);renderer.readRenderTargetPixels(target,0,0,1,1,hdr,0,1);
   const angular=Math.pow(fixture.cosine,source('edge_fade_power')[0]);
   const emission=mask.map((value,c)=>{
    const edge=source('edge_fade_edge_tint')[c]*(1-angular)+source('edge_fade_center_tint')[c]*angular;
    const self=value*actualDetail[c]*4.59479*source('self_illum_color')[c]*source('self_illum_intensity')[0];
    const overlay=lines[c]*value*4.59479*overlayTint[c]*overlayIntensity;
    return (self*(fixture.native===false?1:compensation)+overlay)*edge*tint[c]*(fixture.native===false?1:exposure)*(fixture.distanceFade??1);
   });
   for(const [label,pixels,scale]of [['scene',ldr,1],['HDR',hdr,2]]){
    const expected=[...emission.map((value,c)=>Math.round(Math.min(1,background[c]+(fixture.native===false&&label==='HDR'?0:value/scale))*255)),153];
    if(pixels.some((value,c)=>Math.abs(value-expected[c])>2))throw Error(fixture.name+' '+label+' pixels '+[...pixels]+' != '+expected);
   }
   checks.push({name:fixture.name,scene:[...ldr],hdr:[...hdr]});
  }
  const glError=renderer.getContext().getError();if(glError)throw Error('Objective WebGL error '+glError);
  window.__mccFollowCheck={passed:true,checks,glError};
 }catch(error){window.__mccFollowCheck={passed:false,error:String(error),stack:error.stack,checks};}
 finally{
  renderer?.setRenderTarget(null);target?.dispose();geometry?.dispose();
  if(material){for(const uniform of Object.values(material.uniforms))if(uniform.value?.isTexture)uniform.value.dispose();material.dispose();}
  renderer?.dispose();window.__mccScenePreparationEvidence={phase:'complete'};
  const output=document.getElementById('result');if(output)output.textContent=JSON.stringify(window.__mccFollowCheck,null,2);
 }
})();
