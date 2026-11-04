// MCC's initial Scaleform geometry, transcribed from the installed host.
// This is a coordinate API; it does not certify or enable a results renderer.
(function(root){
 'use strict';
 const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),div=(a,b)=>f(f(a)/f(b));
 function viewport(width,height,offscreen=false){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0||width>32767||height>32767)throw Error('Unsupported native viewport dimensions');
  const aspect=f(1.7777777910232544),ratio=div(width,height);
  let scissorLeft=0,scissorTop=0,scissorWidth=width,scissorHeight=height;
  // RVA 89131c: full output viewport; aspect-dependent scissor, not a safe inset.
  if(!(f(.001)>Math.abs(sub(aspect,ratio)))){
   const relative=div(ratio,aspect);
   if(aspect<ratio){const next=mul(height,relative);scissorHeight=Math.trunc(next);scissorTop=Math.trunc(mul(sub(height,next),.5));}
   else{const next=div(width,relative);scissorWidth=Math.trunc(next);scissorLeft=Math.trunc(mul(sub(width,next),.5));}
  }
  return {bufferWidth:width,bufferHeight:height,left:0,top:0,width,height,scissorLeft,scissorTop,scissorWidth,scissorHeight,flags:4,scale:offscreen?3:2,aspectRatio:1};
 }
 function initialStageTransform(width,height,stageWidth=1920,stageHeight=1080){
  const nativeViewport=viewport(width,height),frameWidth=mul(stageWidth,20),frameHeight=mul(stageHeight,20),viewWidth=mul(width,20),viewHeight=mul(height,20);
  // Constructor 5f90e4 initializes mode 1 (showAll), alignment 0. 5fa6a4
  // works in twips; 5fad80 produces the stage-to-viewport matrix.
  let left=0,top=0,right,bottom;
  if(div(viewHeight,frameHeight)>div(viewWidth,frameWidth)){
   const extent=div(mul(frameWidth,viewHeight),viewWidth);
   top=sub(mul(frameHeight,.5),mul(extent,.5));right=frameWidth;bottom=add(extent,top);
  }else{
   const extent=div(mul(viewWidth,frameHeight),viewHeight);
   left=sub(mul(frameWidth,.5),mul(extent,.5));right=add(left,extent);bottom=frameHeight;
  }
  const sx=div(width,sub(right,left)),sy=div(height,sub(bottom,top));
  return {nativeViewport,mode:1,modeName:'showAll',alignment:0,viewRectTwips:[left,top,right,bottom],matrix:[mul(sx,20),0,0,mul(sy,20),mul(-left,sx),mul(-top,sy)],scope:'Recovered initial host path; postgame framebuffer parity remains unverified'};
 }
 function multiply(a,b){return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];}
 function placements(layout,width,height){
  const stage=initialStageTransform(width,height,layout.stage.width,layout.stage.height);
  return {stage,placements:layout.placements.map(row=>({...row,screenMatrix:multiply(stage.matrix,row.worldMatrix)})),scope:'First-frame authored placements; host-created rows and text-dependent layout require their native bindings'};
 }
 root.MccResultsGeometry={viewport,initialStageTransform,placements};
})(typeof window!=='undefined'?window:globalThis);
