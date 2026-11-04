// Three and the native passes share one GL context. Native draws can invalidate
// Three's cached active texture/bindings; initTexture must start from a reset
// cache or an upload can target the wrong existing texture. This is a synchronous
// batch between draws, never a render callback or an async state transaction.
export function prepareEffectTextureBatch(renderer,textures,check=()=>{}){
 const gl=renderer.getContext(),names=['UNPACK_FLIP_Y_WEBGL','UNPACK_PREMULTIPLY_ALPHA_WEBGL','UNPACK_COLORSPACE_CONVERSION_WEBGL','UNPACK_ALIGNMENT','UNPACK_ROW_LENGTH','UNPACK_IMAGE_HEIGHT','UNPACK_SKIP_PIXELS','UNPACK_SKIP_ROWS','UNPACK_SKIP_IMAGES'];
 const unpack=names.filter(name=>gl[name]!==undefined).map(name=>[gl[name],gl.getParameter(gl[name])]),buffer=gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
 const current=()=>{check();if(renderer.getContext()!==gl||gl.isContextLost())throw Error('Effect texture preparation context changed');};
 try{
  current();renderer.resetState();
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null);
  for(const name of ['UNPACK_ROW_LENGTH','UNPACK_IMAGE_HEIGHT','UNPACK_SKIP_PIXELS','UNPACK_SKIP_ROWS','UNPACK_SKIP_IMAGES'])if(gl[name]!==undefined)gl.pixelStorei(gl[name],0);
  for(const texture of textures){current();renderer.initTexture(texture);}
  current();
 }finally{
  // Reset the shared-context cache before the next owner binds its own state.
  // Pixel unpack is sticky GL state, so restore it explicitly before yielding.
  // Lost/replaced contexts have no old GPU state to restore into a new context.
  if(!gl.isContextLost()){
   if(renderer.getContext()===gl)renderer.resetState();for(const [parameter,value]of unpack)gl.pixelStorei(parameter,value);gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,buffer);
  }
 }
}
