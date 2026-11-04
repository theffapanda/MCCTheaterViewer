// Film fields: foreground, background, flags, primary/secondary/background color.
// MCC halo3.dll 18033059C binds the widget's background to t0 and foreground
// to t1. 1803AE464 supplies matg.PlayerColors and the three flag constants.
// Composition follows the installed player_emblem_screen PC shader; see the
// exporter README for the source identities and constant/register mapping.
const clamp=v=>Math.max(0,Math.min(1,v));
export function resolveRecordedScoreboardEmblem(fields,profile){
 if(!profile)return {status:'emblem-source-unavailable'};
 if(!Array.isArray(fields)||fields.length!==6||fields.some(n=>!Number.isInteger(n)||n<0))return {status:'emblem-appearance-unavailable'};
 const [foreground,background,flags,...indices]=fields;
 if(foreground>=profile.count||background>=profile.count||flags>7)return {status:'emblem-selector-unresolved'};
 const colors=indices.map(i=>profile.palette[i]);
 if(colors.some(c=>!Array.isArray(c)||c.length!==3||c.some(n=>!Number.isFinite(n))))return {status:'emblem-color-unresolved'};
 return {status:'recorded-emblem',foreground,background,flags,colors,key:fields.join(':')};
}

export function recordedEmblemPixel(primary,secondary,background,colors,flags,fade=1){
 if(flags&2){primary=1-primary;secondary=1-secondary;}
 if(flags&4)background=1-background;
 const enabled=!(flags&1),secondaryMask=enabled?secondary:0;
 const foregroundAlpha=clamp(primary+secondaryMask),alpha=clamp(foregroundAlpha+background);
 const rgb=colors[0].map((p,i)=>(p*primary*(1-secondaryMask)+colors[1][i]*secondaryMask+
  colors[2][i]*background*(1-foregroundAlpha))/Math.max(alpha,.001));
 // Native shader caps coverage by the vertex alpha; it does not multiply it.
 return [...rgb,Math.min(alpha,clamp(fade))];
}

function mask(atlas,index,u,v,channel){
 const {width:w,height:h,columns,pixels}=atlas,stride=w*columns;
 const ox=(index%columns)*w,oy=Math.floor(index/columns)*h;
 const x=u*w-.5,y=v*h-.5,x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;
 const at=(i,j)=>pixels[((oy+Math.min(h-1,Math.max(0,j)))*stride+ox+Math.min(w-1,Math.max(0,i)))*4+channel]/255;
 const a=at(x0,y0),b=at(x0+1,y0),c=at(x0,y0+1),d=at(x0+1,y0+1);
 return (a+(b-a)*fx)*(1-fy)+(c+(d-c)*fx)*fy;
}

export function composeRecordedEmblem(atlas,state,rect,fade=1){
 const left=Math.ceil(rect.x0-.5),top=Math.ceil(rect.y0-.5),right=Math.ceil(rect.x1-.5),bottom=Math.ceil(rect.y1-.5);
 const width=Math.max(0,right-left),height=Math.max(0,bottom-top),pixels=new Float32Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const u=(left+x+.5-rect.x0)/(rect.x1-rect.x0),v=(top+y+.5-rect.y0)/(rect.y1-rect.y0);
  pixels.set(recordedEmblemPixel(mask(atlas,state.foreground,u,v,1),mask(atlas,state.foreground,u,v,0),
   mask(atlas,state.background,u,v,2),state.colors,state.flags,fade),(y*width+x)*4);
 }
 return {left,top,width,height,pixels};
}
