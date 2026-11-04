/* halo3.dll 266838 builds render palettes by composing each final native pose
 * with its authored inverse bind (120df8), then packing three scaled GPU rows.
 * Inputs retain the native 13-float layout. No Three decomposition/interpolation. */
(function(root){'use strict';
const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b));
function compose(a,b){
 if(a?.length!==13||b?.length!==13||![...a,...b].every(Number.isFinite))throw Error('Native 13-float transforms required');
 const out=new Float32Array(13);out[0]=mul(a[0],b[0]);
 for(let column=0;column<3;column++)for(let row=0;row<3;row++)out[1+column*3+row]=add(add(mul(a[1+row],b[1+column*3]),mul(a[4+row],b[2+column*3])),mul(a[7+row],b[3+column*3]));
 for(let row=0;row<3;row++)out[10+row]=add(mul(add(add(mul(b[10],a[1+row]),mul(b[11],a[4+row])),mul(b[12],a[7+row])),a[0]),a[10+row]);
 return out;
}
function rows(transform){
 const result=new Float32Array(12);
 for(let row=0;row<3;row++){for(let column=0;column<3;column++)result[row*4+column]=mul(transform[1+column*3+row],transform[0]);result[row*4+3]=transform[10+row];}
 return result;
}
function palette(model,pose,section){
 if(!(pose instanceof Float32Array)||pose.length!==model.nodes.length*13)throw Error('Exact native model pose required');
 if(![1,2].includes(section.vertexFormat))throw Error('Unsupported native palette format');
 if((model.flags&4)&&!section.nodeMap?.length)throw Error('Native local-node model requires its authored node map');
 let selected;
 // 266ade: authored node maps supersede the section rigid-node/identity path.
 if(section.nodeMap?.length)selected=section.nodeMap;
 else if(section.vertexFormat===1){if(section.rigidNode===255)throw Error('Rigid section has no authored node');selected=[section.rigidNode];}
 else selected=model.nodes.map((_,i)=>i);
 if(selected.length>70||section.vertexFormat===1&&selected.length!==1)throw Error('Unsupported native palette size');
 const result=new Float32Array(section.vertexFormat===2?840:12);
 selected.forEach((node,i)=>{if(!Number.isInteger(node)||node<0||node>=model.nodes.length)throw Error('Invalid native node map');result.set(rows(compose(pose.subarray(node*13,node*13+13),model.nodes[node].inverse)),i*12);});
 return result;
}
const api={compose,rows,palette};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ActorPalette=api;
})(typeof window!=='undefined'?window:globalThis);
