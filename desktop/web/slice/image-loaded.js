// Resolves once an image element has its picture (drawImage then decodes it where it is drawn, the same pixels).
// image.decode() answered the same question through the compositor of a page that is still hidden: while the GPU process
// compiled a map's shaders for the first time the load waited ~7 s for it, and some first loads never got an answer.
export function imageLoaded(image){
 const usable=()=>image.naturalWidth>0&&image.naturalHeight>0;
 if(image.complete&&usable())return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error('Image unavailable: '+image.src));
  if(image.complete&&image.src&&!usable()){fail();return;}
  image.addEventListener('load',()=>usable()?resolve():fail(),{once:true});image.addEventListener('error',fail,{once:true});
 });
}
