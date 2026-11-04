// Installed B209D845... 15EDBC/15EF38/15E050: controller-facing contact
// records. Collision callbacks supply identities and geometry; this module
// preserves native capacity, replacement ordering, and iterator filtering.
export const nativeContactRecordSize=0x44;
export const nativeContactCapacity=60;
export class NativeContactRecords {
 constructor(buffer=new ArrayBuffer(nativeContactRecordSize*nativeContactCapacity),count=0){
  if(buffer.byteLength!==nativeContactRecordSize*nativeContactCapacity||!Number.isInteger(count)||count<0||count>nativeContactCapacity)throw Error('Native contact storage required');
  this.bytes=new Uint8Array(buffer);this.view=new DataView(buffer);this.count=count;
 }
 remove(index,releaseAttachment){
  if(!Number.isInteger(index)||index<0||index>=this.count)throw Error('Native contact index');
  const p=index*nativeContactRecordSize,attachment=this.view.getInt32(p+4,true);
  if(attachment!==-1){if(typeof releaseAttachment!=='function')throw Error('Native contact attachment release required');releaseAttachment(attachment);this.view.setInt32(p+4,-1,true);}
  this.count--;this.bytes.copyWithin(p,this.count*nativeContactRecordSize,(this.count+1)*nativeContactRecordSize);
 }
 append(input){
  const fields=['contactId','bsp','geometryKey','shapeKey','material0','material1','body','object','flags','ownShape','otherShape'];
  if(!fields.every(k=>Number.isInteger(input[k]))||!Number.isFinite(input.friction)||!Number.isFinite(input.restitution)||typeof input.allowReplacement!=='boolean')throw Error('Explicit native contact metadata required');
  if(this.count===nativeContactCapacity){
   if(!input.allowReplacement)return -1;
   let selected=-1,lowest=Math.fround(3.4028234663852886e38);
   for(let i=0;i<this.count;i++){const p=i*nativeContactRecordSize,z=this.view.getFloat32(p+0x2c,true);if(z<lowest&&this.view.getInt32(p+4,true)===-1){selected=i;lowest=z;}}
   if(selected<0)return -1;this.remove(selected);
  }
  const index=this.count++,p=index*nativeContactRecordSize,v=this.view;
  for(const [offset,value]of [[0,input.geometryKey],[4,-1],[8,input.shapeKey],[0x10,input.body],[0x14,input.object]])v.setInt32(p+offset,value,true);
  for(const [offset,value]of [[0x0c,input.material0],[0x0e,input.material1],[0x3c,input.contactId],[0x3e,1]])v.setUint16(p+offset,value,true);
  v.setFloat32(p+0x34,input.friction,true);v.setFloat32(p+0x38,input.restitution,true);
  for(const [offset,value]of [[0x40,input.flags],[0x41,input.ownShape],[0x42,input.otherShape],[0x43,input.bsp]])v.setInt8(p+offset,value);
  return index;
 }
 updateGeometry(index,{point,normal,distance,flipNormal}){
  if(index<0||index>=this.count||!Number.isInteger(index)||point.length!==3||normal.length!==3||![...point,...normal,distance].every(Number.isFinite)||typeof flipNormal!=='boolean')throw Error('Native contact geometry required');
  const p=index*nativeContactRecordSize;
  for(let i=0;i<3;i++){this.view.setFloat32(p+0x18+i*4,point[i],true);this.view.setFloat32(p+0x24+i*4,Math.fround(normal[i])*(flipNormal?-1:1),true);}
  this.view.setFloat32(p+0x30,distance,true);
 }
 // 15EFE8/15E050. Refresh only identities present in this callback output;
 // absence is not removal. Filtered records are included in the native scan.
 // Distance comes from the contact manager BEFORE 41D2C0 publishes output.
 refresh({bsp,body,ownShape,otherShape,flipNormal},output,managerPoints,updateMaterial){
  if(![bsp,body,ownShape,otherShape].every(Number.isInteger)||typeof flipNormal!=='boolean'||!Array.isArray(output)||!(managerPoints instanceof Map)||(!flipNormal&&typeof updateMaterial!=='function'))throw Error('Native contact refresh context required');
  for(const point of output){
   for(let i=0;i<this.count;i++){
    const p=i*nativeContactRecordSize,v=this.view;
    if(v.getUint16(p+0x3c,true)!==point.contactId||v.getInt8(p+0x43)!==bsp||v.getInt32(p+0x10,true)!==body||v.getInt8(p+0x41)!==ownShape||v.getInt8(p+0x42)!==otherShape)continue;
    const retained=managerPoints.get(point.contactId);if(!retained)throw Error('Native retained contact point required');
    this.updateGeometry(i,{point:point.point,normal:point.normal,distance:retained.distance,flipNormal});
    if(!flipNormal)updateMaterial(i,point.contactId);
   }
  }
 }
 // 21D6A0: native removal callback matches the complete contact identity.
 // Deferred removals are immediately hidden from the default iterator.
 endContact({contactId,bsp,body,ownShape,otherShape},deferred,releaseAttachment){
  if(![contactId,bsp,body,ownShape,otherShape].every(Number.isInteger)||typeof deferred!=='boolean')throw Error('Native contact removal identity required');
  for(let i=0;i<this.count;i++){
   const p=i*nativeContactRecordSize,v=this.view;
   if(v.getUint16(p+0x3c,true)!==(contactId&65535)||v.getInt8(p+0x43)!==bsp||v.getInt32(p+0x10,true)!==body||v.getInt8(p+0x41)!==ownShape||v.getInt8(p+0x42)!==otherShape)continue;
   const flags=v.getUint16(p+0x3e,true);if(deferred&&(flags&2))continue;
   if(deferred)v.setUint16(p+0x3e,flags|2,true);else this.remove(i,releaseAttachment);
   return;
  }
 }
 *indices(includeFiltered=false){for(let i=0;i<this.count;i++)if(includeFiltered||!(this.view.getUint16(i*nativeContactRecordSize+0x3e,true)&2))yield i;}
}
