// Halo 3 cloth widget (objects\widgets\cloth.cpp), ported from the installed
// game. Addresses: halo3.dll b209d845 (MCC) / H3EK halo3_tag_test.exe 59a78f2c,
// whose asserts name the fields. The two builds use the same constants.
//
//  definition (tool, tag_test AC8860): grid x*y vertices, x = i*spacing_x,
//   y = 0, z = -j*spacing_y, uv = (i*s, (grid_y-1)*s - j*s), s = 1/(max-1);
//   two triangles per cell; links AC68D0: every triangle edge, plus one link
//   between the two vertices opposite a shared edge when their distance is
//   within longest_rod edge lengths.
//  creation (AC72A0): attachments (AC78E0), reset to the default vertices
//   (AC77E0), pin (AC6CF0), five solver calls (AC6140).
//  per game tick (AC7E3B / halo3.dll 3C7DA8, 3C8E14): solver, collision
//   spheres (none on the flag), integrate, vertex normals (AC5940).
//  wind (AC82E0 / halo3.dll 3C8A7C): one global direction that random-walks
//   each tick and a gust strength.
//
// Not reproduced: the game's random stream (its global seed and 1026-entry
// direction table), so the wind direction history differs from any one MCC
// session; the 4-byte packed vertex normal (floats are kept); collision
// spheres. The object speed is taken to be world units per second.
const f=Math.fround,sqrtf=x=>f(Math.sqrt(x)),EPSILON=f(1e-4);
const CLOTH_MAXIMUM_VERTICES=121;
export function clothDefinition({columns,rows,spacingX,spacingY,longestRod=2}){
 let gx=columns|0,gy=rows|0;
 if(gx*gy>CLOTH_MAXIMUM_VERTICES){if(gy<=gx)gx=Math.trunc(CLOTH_MAXIMUM_VERTICES/gy);else gy=Math.trunc(CLOTH_MAXIMUM_VERTICES/gx);}
 if(gx<=1||gy<=1)throw Error('Cloth grid needs two rows and two columns');
 const s=f(1/((gx-1<=gy-1?gy:gx)-1)),count=gx*gy,positions=new Float32Array(count*3),uvs=new Float32Array(count*2);
 for(let j=0;j<gy;j++)for(let i=0;i<gx;i++){
  const v=i+gx*j;positions[v*3]=f(i*f(spacingX));positions[v*3+1]=0;positions[v*3+2]=f(-j*f(spacingY));
  uvs[v*2]=f(i*s);uvs[v*2+1]=f(f((gy-1)*s)-f(j*s));
 }
 const indices=[];
 for(let j=0;j<gy-1;j++)for(let i=0;i<gx-1;i++){const base=j*gx+i;indices.push(base,base+gx,base+1,base+1,base+gx,base+1+gx);}
 const links=[],distance=(a,b)=>{const x=f(positions[b*3]-positions[a*3]),y=f(positions[b*3+1]-positions[a*3+1]),z=f(positions[b*3+2]-positions[a*3+2]);return sqrtf(f(f(f(y*y)+f(x*x))+f(z*z)));};
 const find=(a,b)=>links.findIndex(l=>l.a===a&&l.b===b||l.a===b&&l.b===a);
 const add=(a,b)=>links.push({a,b,rest:distance(a,b)});
 // AC67E0: a new link no longer than longest_rod times the shared edge.
 const addWithin=(a,b,scale)=>{if(a===b||find(a,b)>=0)return;if(f(longestRod)>=f(distance(a,b)*scale))add(a,b);};
 for(let t=0;t<indices.length;t+=3)for(let e=0;e<3;e++){
  const a=indices[t+e],b=indices[t+(e+1)%3],existing=find(a,b);
  if(existing<0){add(a,b);continue;}
  const c=indices[t+(e+2)%3],link=links[existing];let other=-1;
  search:for(let u=0;u<indices.length;u+=3)for(let k=0;k<3;k++){
   const v1=indices[u+k],v2=indices[u+(k+1)%3];
   if(v1===link.a&&v2===link.b||v1===link.b&&v2===link.a){const third=indices[u+(k+2)%3];if(third!==c){other=third;break search;}}
  }
  if(other>=0)addWithin(c,other,f(1/link.rest));
 }
 // AC6B92 revisits each link's triangles (AC8BA0); every pair it offers is
 // already a triangle edge, so it adds nothing.
 return {columns:gx,rows:gy,count,positions,uvs,indices:Uint16Array.from(indices),links};
}
// v' = v cos + (axis x v) sin + axis (axis.v)(1 - cos)  (2F39F0 / 9FB70)
function rotate(v,axis,sin,cos){
 const d=f(f(f(f(axis[0]*v[0])+f(axis[1]*v[1]))+f(axis[2]*v[2]))*f(1-cos));
 const x=f(f(f(axis[0]*d)+f(v[0]*cos))-f(f(f(axis[2]*v[1])-f(v[2]*axis[1]))*sin));
 const y=f(f(f(d*axis[1])+f(v[1]*cos))-f(f(f(axis[0]*v[2])-f(v[0]*axis[2]))*sin));
 const z=f(f(f(d*axis[2])+f(v[2]*cos))-f(f(f(v[0]*axis[1])-f(axis[0]*v[1]))*sin));
 v[0]=x;v[1]=y;v[2]=z;
}
function normalize(v){const length=sqrtf(f(f(f(v[0]*v[0])+f(v[1]*v[1]))+f(v[2]*v[2])));if(EPSILON>Math.abs(length))return 0;const scale=f(1/length);v[0]=f(v[0]*scale);v[1]=f(v[1]*scale);v[2]=f(v[2]*scale);return length;}
// 2E7210: angle between two vectors.
function angleBetween(a,b){
 const product=f(f(f(f(a[0]*a[0])+f(a[1]*a[1]))+f(a[2]*a[2]))*f(f(f(b[0]*b[0])+f(b[1]*b[1]))+f(b[2]*b[2])));if(product===0)return 0;
 const dot=f(f(f(a[0]*b[0])+f(a[1]*b[1]))+f(a[2]*b[2])),cos2=Math.min(1,Math.max(-1,f(f(f(f(dot+dot)*dot)/product)-1))),half=f(f(Math.acos(cos2))*.5);
 return 0>dot?f(f(Math.PI)-half):half;
}
// 3C88FC: keep `v` at least `limit` radians away from `from`.
function keepAway(from,limit,v){
 const a=[...from],w=[...v];normalize(a);const length=normalize(w),angle=angleBetween(a,w);
 if(!(limit>angle))return;
 const axis=[f(f(a[1]*w[2])-f(a[2]*w[1])),f(f(a[2]*w[0])-f(a[0]*w[2])),f(f(a[0]*w[1])-f(a[1]*w[0]))];normalize(axis);
 const turn=f(limit-angle);rotate(w,axis,f(Math.sin(turn)),f(Math.cos(turn)));normalize(w);
 v[0]=f(w[0]*length);v[1]=f(w[1]*length);v[2]=f(w[2]*length);
}
export class NativeClothWind{
 constructor(seed=0x13579bdf){this.seed=seed>>>0;this.direction=[0,0,0];this.initialized=false;this.gust=0;this.tick=-Infinity;this.vector=[0,0,0];}
 random16(){this.seed=(Math.imul(this.seed,0x19660d)+0x3c6ef35f)>>>0;return this.seed>>>16;}
 // Stand-in for the game's direction table: a uniform unit vector.
 randomDirection(){const z=f(this.random16()/65535*2-1),angle=this.random16()/65535*2*Math.PI,r=Math.sqrt(Math.max(0,1-z*z));return [f(r*Math.cos(angle)),f(r*Math.sin(angle)),z];}
 // tick: elapsed game ticks; secondsPerTick: game_time +8.
 sample(tick,secondsPerTick){
  const t=f(f(f(tick*f(secondsPerTick))*30)*f(.3));
  if(!this.initialized){this.direction=this.randomDirection();this.initialized=Math.hypot(...this.direction)>=EPSILON;}
  if(tick>this.tick){
   const c=f(Math.cos(f(t*f(.005)))),angle=f(f(f(f(this.random16()*f(1/65535))*c)*c)*f(.15)),axis=this.randomDirection();
   rotate(this.direction,axis,f(Math.sin(angle)),f(Math.cos(angle)));
   keepAway([0,0,1],f(.3490658402442932),this.direction);
   this.tick=tick;
  }
  // The gust term accumulates on every call (once per cloth per tick).
  const slow=f(Math.cos(f(t*EPSILON)));
  let gust=f(f(f(Math.cos(f(t*.001)))*f(f(Math.cos(f(t*f(.0006))))*f(.01)))*slow);
  gust=f(f(gust+f(f(f(Math.sin(f(t*.005)))*f(.01))*slow))*f(.4));
  this.gust=Math.min(f(.1),Math.max(f(-.1),f(gust+this.gust)));
  const strength=f(f(f(Math.abs(this.gust)+f(.0075))*f(.4))*f(.2));
  this.vector=[f(strength*this.direction[0]),f(strength*this.direction[1]),f(strength*this.direction[2])];
  return this.vector;
 }
}
// properties: iterations, weight, drag, windScale, flappiness (cloth tag).
// frame: {origin, markers (primary marker world positions), secondary (world
// position or null), speed}. It may change between calls; the solver re-pins
// from it before and after every pass, as the game re-reads the markers.
export class NativeCloth{
 constructor(definition,properties){
  this.definition=definition;this.properties=properties;const n=definition.count;
  this.positions=new Float32Array(n*3);this.previous=new Float32Array(n*3);this.normals=new Float32Array(n*3);
  this.pinned=new Uint8Array(n);this.attachments=[];this.ordered=[];this.orderedBuilt=false;this.lastOrigin=[0,0,0];this.speed=0;this.created=false;
 }
 create(frame){
  const {columns:gx,rows:gy,count}=this.definition,markers=frame.markers||[],n=Math.min(6,markers.length),order=[0,1,2,3,4,5],keys=markers.slice(0,n).map(p=>p[2]);
  // AC78E0: markers in ascending world z (cloth flag bit 1 would sort by x).
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(keys[i]>keys[j]){[keys[i],keys[j]]=[keys[j],keys[i]];[order[i],order[j]]=[order[j],order[i]];}
  this.attachments=[];const ratio=f(gy/n);
  for(let k=0;k<n;k++)this.attachments.push({vertex:k===0?0:k===n-1?(gy-1)*gx:Math.trunc(f(f(Math.ceil(f(k*ratio)))*gx)),marker:order[k],secondary:false});
  if(n>0&&n<6&&frame.secondary)this.attachments.push({vertex:count-1,marker:order[n],secondary:true});
  this.ordered=[];this.orderedBuilt=false;this.reset(frame);this.pinned.fill(0);this.pin(frame);
  for(let i=0;i<5;i++)this.solve(frame);
  this.created=this.attachments.length>0;return this.created;
 }
 reset(frame){this.positions.set(this.definition.positions);this.previous.set(this.definition.positions);for(let i=0;i<this.definition.count;i++){this.normals[i*3]=0;this.normals[i*3+1]=0;this.normals[i*3+2]=1;}this.lastOrigin=[0,0,0];this.pin(frame);}
 pin(frame){
  const p=this.positions,q=this.previous,o=frame.origin,last=this.lastOrigin,dx=f(last[0]-o[0]),dy=f(last[1]-o[1]),dz=f(last[2]-o[2]);
  // A jump of more than 0.4 world units carries the whole cloth along at rest.
  if(f(f(f(dy*dy)+f(dx*dx))+f(dz*dz))>f(.16)){
   const mx=f(o[0]-last[0]),my=f(o[1]-last[1]),mz=f(o[2]-last[2]);
   for(let i=0;i<p.length;i+=3){p[i]=f(mx+p[i]);p[i+1]=f(my+p[i+1]);p[i+2]=f(mz+p[i+2]);q[i]=p[i];q[i+1]=p[i+1];q[i+2]=p[i+2];}
  }
  this.speed=f(frame.speed||0);this.lastOrigin=[f(o[0]),f(o[1]),f(o[2])];
  const count=this.attachments.length;
  for(let k=0;k<count;k++){
   const attachment=this.attachments[k],source=attachment.secondary&&k===count-1&&frame.secondary?frame.secondary:frame.markers?.[attachment.marker];
   if(!source)continue;
   p[attachment.vertex*3]=f(source[0]);p[attachment.vertex*3+1]=f(source[1]);p[attachment.vertex*3+2]=f(source[2]);this.pinned[attachment.vertex]=1;
  }
  if(!this.orderedBuilt){
   // Links touching a pinned vertex get the pinned pass; the list holds one more than the attachment count.
   this.definition.links.forEach((link,index)=>{if(this.ordered.length<count+1&&(this.pinned[link.a]||this.pinned[link.b]))this.ordered.push(index);});
   this.orderedBuilt=true;
  }
 }
 solve(frame){
  const p=this.positions,links=this.definition.links,pinned=this.pinned;
  const limit=Math.min(15,Math.max(1,Math.trunc(f(this.properties.iterations+f(this.speed*5)))));
  let pass=0,counter=0;
  do{
   this.pin(frame);let worst=0;
   for(const index of this.ordered){
    const {a,b,rest}=links[index],x=f(p[b*3]-p[a*3]),y=f(p[b*3+1]-p[a*3+1]),z=f(p[b*3+2]-p[a*3+2]);
    const length=sqrtf(f(f(f(y*y)+f(x*x))+f(z*z))),error=f(length-rest),scale=f(f(error*.5)/Math.max(length,EPSILON)),cx=f(scale*x),cy=f(scale*y),cz=f(scale*z);
    // The free end of a pinned link takes the whole correction.
    if(!pinned[a])for(let r=pinned[b]?2:1;r>0;r--){p[a*3]=f(p[a*3]+cx);p[a*3+1]=f(p[a*3+1]+cy);p[a*3+2]=f(p[a*3+2]+cz);}
    if(!pinned[b])for(let r=pinned[a]?2:1;r>0;r--){p[b*3]=f(p[b*3]-cx);p[b*3+1]=f(p[b*3+1]-cy);p[b*3+2]=f(p[b*3+2]-cz);}
    worst=Math.max(worst,Math.abs(error));
   }
   for(const {a,b,rest} of links){
    const x=f(p[b*3]-p[a*3]),y=f(p[b*3+1]-p[a*3+1]),z=f(p[b*3+2]-p[a*3+2]);
    const length=sqrtf(f(f(f(y*y)+f(x*x))+f(z*z))),scale=f(f(f(length-rest)*.5)/Math.max(length,EPSILON)),cx=f(x*scale),cy=f(y*scale),cz=f(z*scale);
    p[a*3]=f(p[a*3]+cx);p[a*3+1]=f(p[a*3+1]+cy);p[a*3+2]=f(p[a*3+2]+cz);p[b*3]=f(p[b*3]-cx);p[b*3+1]=f(p[b*3+1]-cy);p[b*3+2]=f(p[b*3+2]-cz);
   }
   // A pinned link stretched by more than 2 world units restarts the cloth.
   if(worst>2){this.reset(frame);pass--;}
   const saved=counter++;this.pin(frame);
   pass=(saved===15?limit:pass)+1;
  }while(pass<limit);
 }
 // wind: NativeClothWind vector; tickRate: game_time +4.
 integrate(wind,tickRate){
  const p=this.positions,q=this.previous,n=this.normals,{weight,drag,windScale,flappiness}=this.properties,count=this.definition.count;
  const wx=f(wind[0]*f(windScale)),wy=f(wind[1]*f(windScale)),wz=f(wind[2]*f(windScale));
  // A cloth whose object moves at 1.5 or faster is only dragged by its links.
  if(!(f(1.5)>this.speed)){q.set(p);return;}
  const gravity=f(f(f(f(f(f(weight)*f(-9.78))*f(.328084))/f(tickRate))*f(.03125))+0),keep=f(2-f(drag)),lose=f(1-f(drag)),normal=[0,0,0];
  for(let i=0;i<count;i++){
   if(this.pinned[i])continue;const o=i*3;
   normal[0]=n[o];normal[1]=n[o+1];normal[2]=n[o+2];normalize(normal);
   // The wind's part along the cloth surface is damped by flappiness.
   const along=f(f(f(normal[0]*wx)+f(normal[1]*wy))+f(normal[2]*wz));
   const sx=f(f(wx-f(normal[0]*along))*f(flappiness)),sy=f(f(wy-f(normal[1]*along))*f(flappiness)),sz=f(f(wz-f(normal[2]*along))*f(flappiness));
   const x=f(f(f(f(p[o]*keep)-f(q[o]*lose))+0)+f(wx-sx)),y=f(f(f(f(p[o+1]*keep)-f(q[o+1]*lose))+0)+f(wy-sy)),z=f(f(f(f(p[o+2]*keep)-f(q[o+2]*lose))+gravity)+f(wz-sz));
   q[o]=p[o];q[o+1]=p[o+1];q[o+2]=p[o+2];p[o]=x;p[o+1]=y;p[o+2]=z;
  }
 }
 updateNormals(){
  const p=this.positions,n=this.normals,indices=this.definition.indices,sum=new Float32Array(n.length),v=[0,0,0];
  for(let t=0;t<indices.length;t+=3){
   const a=indices[t]*3,b=indices[t+1]*3,c=indices[t+2]*3;
   const ex=f(p[c]-p[a]),ey=f(p[c+1]-p[a+1]),ez=f(p[c+2]-p[a+2]),gx=f(p[b]-p[a]),gy=f(p[b+1]-p[a+1]),gz=f(p[b+2]-p[a+2]);
   v[0]=f(f(ez*gy)-f(ey*gz));v[1]=f(f(ex*gz)-f(ez*gx));v[2]=f(f(ey*gx)-f(ex*gy));normalize(v);
   for(const k of [a,b,c]){sum[k]=f(v[0]+sum[k]);sum[k+1]=f(v[1]+sum[k+1]);sum[k+2]=f(v[2]+sum[k+2]);}
  }
  for(let i=0;i<n.length;i+=3){v[0]=sum[i];v[1]=sum[i+1];v[2]=sum[i+2];if(!normalize(v)){v[0]=0;v[1]=0;v[2]=1;}n[i]=v[0];n[i+1]=v[1];n[i+2]=v[2];}
 }
 tick(frame,wind,tickRate){this.solve(frame);this.integrate(wind,tickRate);this.updateNormals();}
}
