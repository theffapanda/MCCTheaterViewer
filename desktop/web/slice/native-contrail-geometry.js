import * as T from './three.module.js';

// contrail_render.hlsl: native size is full width; cross-section offsets are +/- .5.
export function contrailBasis(position,direction,eye,ribbon=true){
 const first=new T.Vector3().crossVectors(ribbon?position.clone().sub(eye):direction,ribbon?direction:new T.Vector3(0,0,1));
 if(!ribbon&&first.lengthSq()===0)return [new T.Vector3(0,1,0),new T.Vector3(1,0,0)];
 first.normalize();return [first,new T.Vector3().crossVectors(first,direction).normalize()];
}
export function contrailUv(length,offset,tiling,scroll,time){
 // Contrail data uses X/Y; authored beam records use the tag's I/J fields.
 return [length*(tiling?.X??tiling?.I??1)+(scroll?.X??scroll?.I??0)*time,(offset-.5)*(tiling?.Y??tiling?.J??1)+.5+(scroll?.Y??scroll?.J??0)*time];
}
// Installed H3EK contrail_render_hlsl: ngon uses a world cross-section,
// radius .5*size and clockwise perimeter UVs, not a billboard ribbon.
export function contrailSection(shape,sides,strip,offset){
 if(shape==='Ngon'){
  if(!Number.isInteger(sides)||sides<3)throw Error('Invalid native contrail ngon side count');
  const v=(strip+offset)/sides,a=2*Math.PI*v;
  return {shift:[.5*Math.cos(a),-.5*Math.sin(a)],uvOffset:v};
 }
 return {shift:shape==='Cross'&&strip===1?[0,offset-.5]:[offset-.5,0],uvOffset:offset};
}
