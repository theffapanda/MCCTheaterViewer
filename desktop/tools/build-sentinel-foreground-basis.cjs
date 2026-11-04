'use strict';
// Stage verified first-person arm tangent frames from the installed Cyberdyne
// model. This updates a reviewed web source, never the packaged asset archive.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {openArchive}=require('./asset-archive.cjs');

const root=path.resolve(__dirname,'../..');
const evidence=path.join(root,'desktop/tools/fixtures/first-person-source-screen');
const output=path.join(root,'desktop/web/slice/assets/native-model-tangents.json');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const bytes=value=>Buffer.from(value,'base64');
const read=name=>fs.readFileSync(path.join(evidence,name));
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
try{
 const index=JSON.parse(archive.read('slice/assets/native-model-tangents.json'));
 assert.equal(index.schema,'halo3-authored-model-basis/v1');
 const specs=[
  {asset:'native-cyberdyne-4917.json',source:'sentinel-gun-authored-basis-source.json',iceboxSource:'sentinel-gun-icebox-authored-basis-source.json',sourceMeshIds:[0],stage:false},
  {asset:'native-cyberdyne-7325.json',source:'sentinel-arms-authored-basis-source.json',iceboxSource:'sentinel-arms-icebox-authored-basis-source.json',sourceMeshIds:[1,2],stage:true}
 ];
 const report={schema:'sentinel-authored-basis-audit/v1',sourceMapHash:'ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6',rigs:[]};
 for(const spec of specs){
  const modelBytes=archive.read('slice/assets/'+spec.asset),model=JSON.parse(modelBytes);
  const sourceBytes=read(spec.source),source=JSON.parse(sourceBytes);
  const icebox=JSON.parse(read(spec.iceboxSource));
  assert.equal(source.sourceMapHash,report.sourceMapHash);
  assert.equal(icebox.sourceMapHash,'92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7');
  assert.equal(model.tag,source.tag);
  assert.equal(icebox.tag,source.tag);
  assert.equal(model.meshes.length,spec.sourceMeshIds.length);
  const meshes=[];
  for(const [index,sourceMeshId] of spec.sourceMeshIds.entries()){
   const packaged=model.meshes[index],native=source.meshes[sourceMeshId];
   assert(native&&packaged,'Missing selected source mesh');
   const iceboxMesh=icebox.meshes[sourceMeshId];
   assert(iceboxMesh,'Missing Icebox source mesh');
   assert.equal(packaged.vertexCount,native.vertexCount);
   for(const field of ['positions','normals','uvs','joints','weights','indices'])
    assert.equal(packaged[field],native[field],`${spec.asset} mesh ${index}: ${field} vertex/order mismatch`);
   for(const field of ['positions','normals','uvs','joints','weights','indices','tangents','binormals'])
    assert.equal(iceboxMesh[field],native[field],`${spec.asset} mesh ${index}: Icebox ${field} source mismatch`);
   const tangent=bytes(native.tangents),binormal=bytes(native.binormals),normal=bytes(native.normals);
   assert.equal(tangent.length,native.vertexCount*12);
   assert.equal(binormal.length,tangent.length);
   let nonOrthogonal=0,degenerate=0,positive=0,negative=0;
   for(let vertex=0;vertex<native.vertexCount;vertex++){
    const at=vertex*12;
    const t=[0,4,8].map(offset=>tangent.readFloatLE(at+offset));
    const b=[0,4,8].map(offset=>binormal.readFloatLE(at+offset));
    const n=[0,4,8].map(offset=>normal.readFloatLE(at+offset));
    assert([...t,...b,...n].every(Number.isFinite),`${spec.asset} non-finite basis ${vertex}`);
    const norm=v=>Math.hypot(...v),dot=(a,c)=>a.reduce((sum,value,i)=>sum+value*c[i],0);
    const hand=dot([t[1]*b[2]-t[2]*b[1],t[2]*b[0]-t[0]*b[2],t[0]*b[1]-t[1]*b[0]],n);
    if(norm(t)<.95||norm(b)<.95||norm(n)<.95||Math.abs(dot(t,b))>.02||Math.abs(dot(t,n))>.02||Math.abs(dot(b,n))>.02)nonOrthogonal++;
    if(Math.abs(hand)<.95)degenerate++;
    else if(hand>0)positive++;else negative++;
   }
   meshes.push({positionSha256:sha(bytes(native.positions)),tangents:native.tangents,binormals:native.binormals});
   report.rigs.push({asset:spec.asset,packagedMesh:index,sourceMesh:sourceMeshId,vertices:native.vertexCount,
    vertexStreamsExact:true,iceboxSourceExact:true,nonOrthogonal,degenerate,positive,negative,staged:spec.stage});
  }
  if(spec.stage){
   assert(report.rigs.filter(row=>row.asset===spec.asset).every(row=>row.nonOrthogonal===0&&row.degenerate===0),'Arm basis must be orthonormal');
   index.entries[spec.asset]={modelSha256:sha(modelBytes),sourceMapHash:report.sourceMapHash,tag:model.tag,
    sourceFile:spec.source,sourceSha256:sha(sourceBytes),meshes};
  }else{
   assert(report.rigs.some(row=>row.asset===spec.asset&&row.degenerate>0),'Gun basis needs a new investigation before staging');
   delete index.entries[spec.asset];
  }
 }
 fs.writeFileSync(output,JSON.stringify(index)+'\n');
 fs.writeFileSync(path.join(evidence,'sentinel-authored-basis-audit.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report.rigs));
}finally{archive.close();}
