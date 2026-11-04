/* Native render-triangle containment/weights, halo3.dll229f50.
 * Candidates must come from the collision surface's authored render mappings. */
(function(root){'use strict';
const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),minss=(a,b)=>a<b?a:b;
function triangleWeights(point,vertices){
 if(point?.length!==3||!point.every(Number.isFinite)||vertices?.length!==3||!vertices.every(p=>p.length===3&&p.every(Number.isFinite)))throw Error('Native point and selected triangle required');
 const [a,b,c]=vertices,q=point.map((v,i)=>sub(v,a[i])),v=b.map((x,i)=>sub(x,a[i])),w=c.map((x,i)=>sub(x,a[i]));
 const n=[sub(mul(w[2],v[1]),mul(w[1],v[2])),sub(mul(w[0],v[2]),mul(w[2],v[0])),sub(mul(w[1],v[0]),mul(w[0],v[1]))];
 const magnitude=n.map(Math.abs),axis=magnitude[2]>=magnitude[1]&&magnitude[2]>=magnitude[0]?2:magnitude[1]>=magnitude[0]?1:0;
 const order=[[2,1],[1,2],[0,2],[2,0],[1,0],[0,1]][axis*2+(n[axis]>0?1:0)],[i,j]=order,epsilon=f(.0001);
 const first=sub(mul(q[j],v[i]),mul(q[i],v[j]));let score=first;
 if(first<=-epsilon)return {score,u:0,v:0};
 const second=sub(mul(w[j],q[i]),mul(w[i],q[j]));score=minss(second,first);
 if(second<=-epsilon)return {score,u:0,v:0};
 const determinant=sub(mul(w[j],v[i]),mul(w[i],v[j])),sum=add(second,first);
 score=minss(sub(determinant,sum),score);
 if(determinant>=-epsilon&&determinant<=epsilon||add(determinant,epsilon)<sum)return {score,u:0,v:0};
 const reciprocal=f(1/determinant);return {score,u:mul(reciprocal,second),v:mul(reciprocal,first)};
}
// 229a3c/229854 packed36 and229ab8 float44 vertex paths. Authored triangle
// indices point at the last index of the triangle, not a triangle ordinal.
function readTriangle(vertices,indices,triangleIndex,{format,bounds=null}){
 if(!(vertices instanceof DataView)||!(indices instanceof Uint16Array)||!Number.isInteger(triangleIndex)||triangleIndex<2||triangleIndex>=indices.length||!['packed36','float44'].includes(format))throw Error('Original native vertex/index buffers and mapped triangle index required');
 if(bounds!==null&&(bounds.length!==5||!bounds.every(b=>b.length===2&&b.every(Number.isFinite))))throw Error('Native position/UV compression bounds required');
 const stride=format==='packed36'?36:44,result={positions:[],uvs:[],normals:[],indices:[]};
 for(let i=triangleIndex-2;i<=triangleIndex;i++){
  const index=indices[i],offset=index*stride;if(offset+stride>vertices.byteLength)throw Error('Native triangle vertex outside resource');result.indices.push(index);
  const values=format==='packed36'?[0,2,4,8,10].map(o=>f(vertices.getUint16(offset+o,true)/65535)):[0,4,8,12,16].map(o=>vertices.getFloat32(offset+o,true));
  if(format==='packed36'&&bounds)for(let k=0;k<5;k++)values[k]=add(mul(sub(bounds[k][1],bounds[k][0]),values[k]),bounds[k][0]);
  result.positions.push(values.slice(0,3));result.uvs.push(values.slice(3));
  const normal=offset+(format==='packed36'?12:20);result.normals.push([0,2,4].map(o=>Math.max(-1,mul(vertices.getInt16(normal+o,true),f(1/32767)))));
 }
 return result;
}
// Native228cd0 world-surface mapping loop2294ad..2296a7. Keep authored
// order, strict improvement and the native acceptance tolerance. Even when
// every triangle is outside tolerance, the native route keeps its best score.
function selectMappedTriangle(point,mappings,read){
 let selected=null,score=-f(3.4028234663852886e38);
 for(let i=0;i<mappings.length;i++){
  const triangle=read(mappings[i]);if(triangle===null)continue;
  const weights=triangleWeights(point,triangle.positions);
  if(weights.score>score){score=weights.score;selected={mappingIndex:i,mapping:mappings[i],triangle,...weights};if(score>-f(.0001))break;}
 }
 return selected;
}
const api={triangleWeights,readTriangle,selectMappedTriangle};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3SurfaceQuery=api;
})(typeof window!=='undefined'?window:globalThis);
