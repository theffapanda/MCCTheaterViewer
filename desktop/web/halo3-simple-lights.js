// Halo 3 dynamic "simple light" register contract (C4 lighting input).
// Source: H3EK simple_lights.fx, hlsl_constant_persist.fx, decorators_registers.fx,
// decorators.hlsl, utilities.fx (retained shader source).
//  - PC builds: k_maximum_simple_light_count = 8 (hlsl_constant_persist.fx), so
//    the decorator cbuffer is v_simple_lights[5 * 8] = 40 float4 plus
//    v_simple_light_count (x = count). Object/BSP pixel shaders use
//    simple_lights[8][5] + simple_light_count with the same per-light layout.
//  - Per light, DX11 LIGHT_DATA(offset) = SIMPLE_LIGHT_DATA[light*5 + offset]:
//      0: position.xyz, size.w     1: direction.xyz, sphere.w
//      2: color.xyz,   smooth.w    3: falloff scale.xy, falloff offset.zw
//      4: x = bounding value compared against SQUARED distance (dist2 >= x skips)
// Status: register layout and shader math DECODED. The CPU fill (which engine
// lights are selected, their order, and how light tag fields become size /
// falloff / sphere / smooth / bounding values) is ABSENT: it is not traced in
// halo3.dll yet, so producers must hand over native register values, never
// derived tuning. An empty list (count 0) is the only native-safe default.
export const SIMPLE_LIGHT_MAX=8,SIMPLE_LIGHT_VEC4S=5;

const finite=(v,n,name)=>{if(!Array.isArray(v)||v.length!==n||!v.every(Number.isFinite))throw Error('Simple light '+name+' requires '+n+' finite values');return v;};

// lights: [{position[3],size,direction[3],sphere,color[3],smooth,falloffScale[2],falloffOffset[2],boundingDistance2}]
// Returns the exact cbuffer image: data (Float32Array 40*4) and count (float4, x=count).
export function packSimpleLights(lights){
 if(!Array.isArray(lights)||lights.length>SIMPLE_LIGHT_MAX)throw Error('Native simple light list holds at most '+SIMPLE_LIGHT_MAX+' lights (PC k_maximum_simple_light_count)');
 const data=new Float32Array(SIMPLE_LIGHT_MAX*SIMPLE_LIGHT_VEC4S*4);
 lights.forEach((l,i)=>{const o=i*SIMPLE_LIGHT_VEC4S*4;
  data.set([...finite(l.position,3,'position'),finite([l.size],1,'size')[0]],o);
  data.set([...finite(l.direction,3,'direction'),finite([l.sphere],1,'sphere')[0]],o+4);
  data.set([...finite(l.color,3,'color'),finite([l.smooth],1,'smooth')[0]],o+8);
  data.set([...finite(l.falloffScale,2,'falloffScale'),...finite(l.falloffOffset,2,'falloffOffset')],o+12);
  data.set([finite([l.boundingDistance2],1,'boundingDistance2')[0],0,0,0],o+16);
 });
 return {data,count:new Float32Array([lights.length,0,0,0])};
}

const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],sat=x=>Math.min(1,Math.max(0,x));
const reg=(packed,i,o)=>packed.data.subarray((i*SIMPLE_LIGHT_VEC4S+o)*4,(i*SIMPLE_LIGHT_VEC4S+o)*4+4);
// safe_pow (utilities.fx, DX11): 1 when y==0.
const safePow=(x,y)=>y===0?1:Math.pow(x,y);

// calculate_simple_light (reference evaluator; GLSL below must stay equal).
export function simpleLightRadiance(packed,i,p){
 const r0=reg(packed,i,0),r1=reg(packed,i,1),r2=reg(packed,i,2),r3=reg(packed,i,3);
 let l=sub(r0,p);const d2=dot(l,l),inv=1/Math.sqrt(d2);l=l.map(v=>v*inv);
 let fx=1/(r0[3]+d2),fy=dot(l,r1);
 fx=Math.max(0.0001,fx*r3[0]+r3[2]);fy=Math.max(0.0001,fy*r3[1]+r3[3]);
 fy=Math.pow(fy,r2[3])+r1[3];
 const f=sat(fx)*sat(fy);return {radiance:[r2[0]*f,r2[1]*f,r2[2]*f],toLight:l};
}
function inRange(packed,i,p){const d=sub(reg(packed,i,0),p);return dot(d,d)<reg(packed,i,4)[0];}
// calc_simple_lights_analytical: diffuse uses max(0.05, N.L); specular scaled by power.
export function simpleLightsAnalytical(packed,p,n,reflect,power){
 const diffuse=[0,0,0],specular=[0,0,0];
 for(let i=0;i<packed.count[0];i++){if(!inRange(packed,i,p))continue;const {radiance,toLight}=simpleLightRadiance(packed,i,p);
  const lobe=Math.max(0.05,dot(n,toLight)),s=safePow(Math.max(0,dot(toLight,reflect)),power);
  for(let c=0;c<3;c++){diffuse[c]+=radiance[c]*lobe;specular[c]+=radiance[c]*s;}}
 return {diffuse,specular:specular.map(v=>v*power)};
}
// calc_simple_lights_analytical_diffuse_translucent (decorators): the lobe is
// commented out in the source, so each in-range light adds its radiance unweighted.
export function simpleLightsDiffuseTranslucent(packed,p){
 const diffuse=[0,0,0];
 for(let i=0;i<packed.count[0];i++){if(!inRange(packed,i,p))continue;const {radiance}=simpleLightRadiance(packed,i,p);for(let c=0;c<3;c++)diffuse[c]+=radiance[c];}
 return diffuse;
}

// GLSL ES 3.0 port. Declare: uniform vec4 simpleLights[40]; uniform vec4 simpleLightCount;
export const SIMPLE_LIGHTS_GLSL=`
uniform vec4 simpleLights[${SIMPLE_LIGHT_MAX*SIMPLE_LIGHT_VEC4S}];uniform vec4 simpleLightCount;
vec3 h3SimpleLight(int i,vec3 p,out vec3 l){vec4 r0=simpleLights[i*5],r1=simpleLights[i*5+1],r2=simpleLights[i*5+2],r3=simpleLights[i*5+3];
 l=r0.xyz-p;float d2=dot(l,l);l*=inversesqrt(d2);vec2 f=vec2(1./(r0.w+d2),dot(l,r1.xyz));f=max(vec2(.0001),f*r3.xy+r3.zw);f.y=pow(f.y,r2.w)+r1.w;return r2.xyz*(clamp(f.x,0.,1.)*clamp(f.y,0.,1.));}
bool h3SimpleLightInRange(int i,vec3 p){vec3 d=simpleLights[i*5].xyz-p;return dot(d,d)<simpleLights[i*5+4].x;}
void h3SimpleLightsAnalytical(vec3 p,vec3 n,vec3 r,float power,out vec3 diffuse,out vec3 specular){diffuse=vec3(0.);specular=vec3(0.);
 for(int i=0;i<${SIMPLE_LIGHT_MAX};i++){if(float(i)>=simpleLightCount.x)break;if(!h3SimpleLightInRange(i,p))continue;vec3 l;vec3 c=h3SimpleLight(i,p,l);
  diffuse+=c*max(.05,dot(n,l));specular+=c*(power==0.?1.:pow(max(0.,dot(l,r)),power));}specular*=power;}
vec3 h3SimpleLightsDiffuseTranslucent(vec3 p){vec3 diffuse=vec3(0.);
 for(int i=0;i<${SIMPLE_LIGHT_MAX};i++){if(float(i)>=simpleLightCount.x)break;if(!h3SimpleLightInRange(i,p))continue;vec3 l;diffuse+=h3SimpleLight(i,p,l);}return diffuse;}
`;
