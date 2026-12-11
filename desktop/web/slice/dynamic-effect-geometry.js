import * as T from './three.module.js';

// Reuse GPU buffers for transient effect geometry. Replacing attributes every
// frame orphaned their GL buffers until collection, causing periodic stalls.
export function updateEffectGeometry(geometry,attributes){
 const grows=attributes.some(([name,values])=>!geometry.getAttribute(name)||geometry.getAttribute(name).array.length<values.length);
 if(grows)geometry.dispose();
 for(const [name,values,size]of attributes){
  let attribute=geometry.getAttribute(name);
  if(!attribute||attribute.array.length<values.length){
   attribute=new T.BufferAttribute(new Float32Array(Math.max(values.length,(attribute?.array.length||0)*2)),size).setUsage(T.DynamicDrawUsage);
   geometry.setAttribute(name,attribute);
  }
  attribute.array.set(values);attribute.clearUpdateRanges();attribute.addUpdateRange(0,values.length);attribute.needsUpdate=true;
 }
 // A sequential index over the capacity (0..n-1) so the geometry is pass-eligible (object-bindless-pass.js takes
 // indexed geometry only, 11-20); three and the pass draw the range's first count indices, as the non-indexed
 // draw did. The index grows with the attribute capacity.
 const capacity=geometry.getAttribute(attributes[0][0]).array.length/attributes[0][2];
 if(!geometry.index||geometry.index.count<capacity){const index=new Uint32Array(capacity);for(let i=0;i<capacity;i++)index[i]=i;geometry.setIndex(new T.BufferAttribute(index,1));}
 geometry.setDrawRange(0,attributes[0][1].length/attributes[0][2]);
 // Keep a current conservative visibility bound separate from Three's existing
 // sort center. Updating that center would change transparent submission order.
 const positions=geometry.getAttribute('position').array,count=geometry.drawRange.count;
 const box=geometry.userData.effectBox??=new T.Box3(),sphere=geometry.userData.effectSphere??=new T.Sphere();
 box.makeEmpty();
 for(let i=0;i<count*3;i+=3){box.min.x=Math.min(box.min.x,positions[i]);box.min.y=Math.min(box.min.y,positions[i+1]);box.min.z=Math.min(box.min.z,positions[i+2]);box.max.x=Math.max(box.max.x,positions[i]);box.max.y=Math.max(box.max.y,positions[i+1]);box.max.z=Math.max(box.max.z,positions[i+2]);}
 box.getBoundingSphere(sphere);
}
