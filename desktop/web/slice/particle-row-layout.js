// Per-instance layout of one batched particle (particle-batches.js createBatch / materialFor and the
// particle-rows.js layer objects share it): 33 floats per instance, in attribute order.
export const rowFields={batchView:3,batchColumn0Rotation:4,batchColumn1:3,batchCenter:2,batchColor:4,batchFrame:4,batchNext:4,batchScales:2,batchMirrorScroll:4,batchProperties:3};
export const rowStride=Object.values(rowFields).reduce((a,b)=>a+b,0);
const rowOffsets={};{let offset=0;for(const [name,size]of Object.entries(rowFields)){rowOffsets[name]=offset;offset+=size;}}
// The quad every instance draws (same vertices as the batcher).
export const rowQuadPositions=[-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0],rowQuadUvs=[0,0,1,0,1,1,0,1],rowQuadIndex=[0,1,2,0,2,3];
// One instance from a presented sprite exactly as the batcher reads it at draw time: object world
// matrix columns, sprite centre, material colour/opacity/rotation and every native uniform. mv is
// the camera-space matrix of the object (camera.matrixWorldInverse x object.matrixWorld).
export function writeSpriteRow(out,base,object,material,mv){
 const u=material.userData.nativeUniforms,e=object.matrixWorld.elements;
 out[base]=mv[12];out[base+1]=mv[13];out[base+2]=mv[14];out[base+3]=e[0];out[base+4]=e[1];out[base+5]=e[2];out[base+6]=material.rotation;out[base+7]=e[4];out[base+8]=e[5];out[base+9]=e[6];object.center.toArray(out,base+10);material.color.toArray(out,base+12);out[base+15]=material.opacity;
 u.nativeFrame.value.toArray(out,base+16);u.nativeFrameNext.value.toArray(out,base+20);u.nativeFrameUvScales.value.toArray(out,base+24);u.nativeMirror.value.toArray(out,base+26);u.nativeScroll.value.toArray(out,base+28);out[base+30]=u.nativePaletteV.value;out[base+31]=u.nativeBlackPoint.value;out[base+32]=u.nativeFrameBlend.value;
}
// The same instance from an evaluated particle sample (equipment-particles.js) of a screen-facing
// layer, without a Sprite or a material: the values the sprite path would have written into them.
// The view position (fields 0..2) is filled per camera by particle-rows.js; the world point goes
// to `world` (doubles, as a sprite's matrixWorld translation is a double).
// Billboard types (H3EK particle_render_hlsl billboard_basis) whose plane the host builds per view from an axis (NativeRenderer
// ParticleSource spritePlane): 2 along the velocity, 3 across it, 4 world vertical. Every other sprite type is drawn facing the screen.
// 6 (local vertical) is type 2's plane about the emitter's up axis (equipment-particles.js supplies it as the row's axis).
export const billboardStyle=e=>e.model?0:e.style===6?2:e.style===2||e.style===3||e.style===4?e.style:0;
// The world axis of such a row, scaled to the column's length (the browser's shader reads only that length), else screen x.
const VERTICAL=[0,0,1];
function billboardAxis(p,e){const style=billboardStyle(e),a=style===4?VERTICAL:style?p.axis:null;if(!a)return null;const l=Math.hypot(a[0],a[1],a[2]);return l>0&&Number.isFinite(l)?[a[0]/l,a[1]/l,a[2]/l]:null;}
export function writeSampleRow(out,base,world,at,p,e,clock){
 const bounds=e.spriteBounds?.[0]||[-1,-1,2,2],frame=e.frames[p.frameIndex]||[0,0,1,1],next=e.frames[(p.frameIndex+1)%e.frames.length]||frame;
 world[at]=p.position[0];world[at+1]=p.position[1];world[at+2]=p.position[2];
 const wide=p.size*bounds[2]*p.aspect,axis=billboardAxis(p,e);if(axis){out[base+3]=axis[0]*wide;out[base+4]=axis[1]*wide;out[base+5]=axis[2]*wide;}else{out[base+3]=wide;out[base+4]=0;out[base+5]=0;}
 // Appearance bit 5 (source bitmap vertical): a quarter turn more.
 out[base+6]=p.rotation+(e.appearanceFlags&32?Math.PI/2:0);out[base+7]=0;out[base+8]=p.size*bounds[3];out[base+9]=0;
 out[base+10]=-bounds[0]/bounds[2];out[base+11]=-bounds[1]/bounds[3];
 out[base+12]=p.color[0];out[base+13]=p.color[1];out[base+14]=p.color[2];out[base+15]=Math.max(0,p.alpha); // particle_render_hlsl: OUT.m_color.w is not clamped; blended *= IN.m_color, the blend clamps the product
 out[base+16]=frame[0];out[base+17]=frame[1];out[base+18]=frame[2];out[base+19]=frame[3];out[base+20]=next[0];out[base+21]=next[1];out[base+22]=next[2];out[base+23]=next[3];
 out[base+24]=1;out[base+25]=1;out[base+26]=p.mirrorU?1:0;out[base+27]=p.mirrorV?1:0;out[base+28]=(e.uvScroll?.[0]||0)*clock/60;out[base+29]=(e.uvScroll?.[1]||0)*clock/60;
 out[base+30]=p.palette;out[base+31]=p.blackPoint;out[base+32]=e.shaderOptions?.[8]&&!(e.animationFlags&4)?p.frameBlend:0;
}
// Camera-space position of one row from its world point, with the batcher's arithmetic
// (Matrix4.multiplyMatrices translation terms, doubles, then the Float32 store).
export function writeRowView(out,base,world,at,ae){
 const x=world[at],y=world[at+1],z=world[at+2];
 out[base]=ae[0]*x+ae[4]*y+ae[8]*z+ae[12];out[base+1]=ae[1]*x+ae[5]*y+ae[9]*z+ae[13];out[base+2]=ae[2]*x+ae[6]*y+ae[10]*z+ae[14];
}
