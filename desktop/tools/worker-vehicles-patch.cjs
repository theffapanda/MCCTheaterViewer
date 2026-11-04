'use strict';
const fs=require('node:fs'),path=require('node:path');
function patchWorkerVehicles(input){
 const eol=input.includes('\r\n')?'\r\n':'\n';
 let source=input.replaceAll('\r\n','\n');
 const start='"playback/vehicles.js": function(module, exports, require, __dirname) {\n';
 const first=source.indexOf(start),last=source.indexOf('\n},\n"',first+start.length);
 if(first<0||last<0||source.indexOf(start,first+start.length)>=0)throw Error('Vehicle worker module boundary changed');
 const reviewed=fs.readFileSync(path.resolve(__dirname,'../web/vehicles.js'),'utf8').replaceAll('\r\n','\n').trimEnd();
 source=source.slice(0,first+start.length)+reviewed+'\n'+source.slice(last);
 const replaceOnce=(needle,replacement)=>{
  if(source.includes(replacement))return;
  if(!source.includes(needle)||source.indexOf(needle)!==source.lastIndexOf(needle))throw Error('Vehicle vitality worker adapter changed');
  source=source.replace(needle,replacement);
 };
 replaceOnce("const decodedVehicle=decodeQueueItem({type:c.type,hex:c.rawHex},manifest.map);",
  "const decodedVehicle=decodeQueueItem({type:c.type,hex:c.rawHex},manifest.map);\n        c.vitality??=vitality(decodedVehicle,c.sourceBit);");
 replaceOnce("if (d.entityType === 15) { c.deathInput=compactDeathInput(d);",
  "if (d.entityType === 19) c.vitality = vitality(d, sourceBit);\n            if (d.entityType === 15) { c.deathInput=compactDeathInput(d);");
 return source.replaceAll('\n',eol);
}
module.exports={patchWorkerVehicles};
