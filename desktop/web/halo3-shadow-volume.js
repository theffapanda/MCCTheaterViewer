/* Native halo3.dll 801310 packed volume quads; 2a337a expands each quad
 * into (0,1,2),(0,2,3). Verified against all 12 captured volume draws. */
(function(root){'use strict';
const quads=new Int16Array([32767,32767,13573,0,32767,13573,32767,0,32767,13573,-32767,0,32767,32767,-13573,0,32767,13573,32767,0,32767,-13573,32767,0,32767,-13573,-32767,0,32767,13573,-32767,0,32767,-13573,32767,0,32767,-32767,13573,0,32767,-32767,-13573,0,32767,-13573,-32767,0,-21845,32767,13573,0,-21845,32767,-13573,0,-32767,13573,-32767,0,-32767,13573,32767,0,-32767,13573,32767,0,-32767,13573,-32767,0,-32767,-13573,-32767,0,-32767,-13573,32767,0,-32767,-13573,32767,0,-32767,-13573,-32767,0,-21845,-32767,-13573,0,-21845,-32767,13573,0,32767,32767,13573,0,32767,32767,-13573,0,-21845,32767,-13573,0,-21845,32767,13573,0,32767,-32767,13573,0,-21845,-32767,13573,0,-21845,-32767,-13573,0,32767,-32767,-13573,0,32767,13573,32767,0,-32767,13573,32767,0,-32767,-13573,32767,0,32767,-13573,32767,0,32767,13573,-32767,0,32767,-13573,-32767,0,-32767,-13573,-32767,0,-32767,13573,-32767,0,32767,13573,32767,0,32767,32767,13573,0,-21845,32767,13573,0,-32767,13573,32767,0,32767,-13573,-32767,0,32767,-32767,-13573,0,-21845,-32767,-13573,0,-32767,-13573,-32767,0,32767,32767,-13573,0,32767,13573,-32767,0,-32767,13573,-32767,0,-21845,32767,-13573,0,32767,-13573,32767,0,-32767,-13573,32767,0,-21845,-32767,13573,0,32767,-32767,13573,0]);
function vertices(){const out=new Int16Array(84*4);let offset=0;for(let q=0;q<14;q++)for(const i of[0,1,2,0,2,3]){out.set(quads.subarray((q*4+i)*4,(q*4+i+1)*4),offset);offset+=4;}return out;}
// 28e74c packs the scaled native 4x3 transform into three GPU rows.
function packet(transform,viewRows){
 if(transform?.length!==16||viewRows?.length!==16||![...transform,...viewRows].every(Number.isFinite))throw Error('Native volume transform and camera rows required');
 const nodes=new Float32Array(12);for(let row=0;row<3;row++){for(let column=0;column<3;column++)nodes[row*4+column]=Math.fround(transform[1+column*3+row]*transform[0]);nodes[row*4+3]=transform[10+row];}
 return{nodeRows:nodes,viewRows:new Float32Array(viewRows),compression:new Float32Array([transform[13],transform[14],transform[15],1,0,0,0,0,0,0,0,0])};
}
const api={vertices,packet};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ShadowVolume=api;
})(typeof window!=='undefined'?window:globalThis);
