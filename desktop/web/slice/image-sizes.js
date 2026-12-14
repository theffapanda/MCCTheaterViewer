// Width and height of PNG files the host renderer draws from its own copy of the file. The 3D view needs only the size
// of such an image (a host-drawn scene's object textures, the native view's model textures); it used to download each
// file whole to learn it: 306 files, 115 MB, in flight for 4.7 s of a 16 s Lockout open (measured 12-14). The host reads
// the two numbers from each file's header (/image-sizes/..., App.cs) and one request carries every name asked in the
// same turn of the event loop. of() resolves to [width, height], or to null when the size is not available, and the
// caller then loads the image the way it always did. HaloPrototype.imageSizes=false turns it off.
(function(){
 'use strict';
 const on=window.HaloPrototype?.imageSizes!==false,status=window.HaloImageSizes={enabled:on,asked:0,answered:0,requests:0,missing:0,of:()=>Promise.resolve(null)};
 if(!on)return;
 const known=new Map(),waiting=new Map(),LIMIT=6000;
 async function send(base,names){
  let sizes={};
  try{status.requests++;const r=await fetch('/image-sizes/'+base+'?names='+names.map(encodeURIComponent).join(','),{cache:'no-store'});if(r.ok)sizes=await r.json();}catch{}
  return sizes;
 }
 function flush(base){
  const batch=waiting.get(base);waiting.delete(base);const names=[...batch.keys()],parts=[];
  // One address per request stays well under the length a request line may have.
  for(let i=0,part=[],length=0;i<=names.length;i++){if(i===names.length||length+names[i].length+1>LIMIT&&part.length){parts.push(part);part=[];length=0;}if(i<names.length){part.push(names[i]);length+=names[i].length+1;}}
  for(const part of parts)send(base,part).then(sizes=>{for(const name of part){const s=sizes[name],ok=Array.isArray(s)&&s.length===2&&s[0]>0&&s[1]>0;ok?status.answered++:status.missing++;batch.get(name)(ok?[s[0],s[1]]:null);}});
 }
 // base: 'assets' (slice/assets/<name>) or 'scene/<64 hex key>' (a prepared scene's folder).
 status.of=(base,name)=>{
  const key=base+'|'+name;let p=known.get(key);if(p)return p;status.asked++;
  p=new Promise(resolve=>{let batch=waiting.get(base);if(!batch){waiting.set(base,batch=new Map());setTimeout(flush,0,base);}batch.set(name,resolve);});
  known.set(key,p);return p;
 };
})();
