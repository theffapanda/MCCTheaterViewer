// Reads data files (.json, .bin) straight from their folders: the 3D view's (slice/embed.html, before embed-preload.js) and,
// since 12-14, the viewer page's and the 3D frame's (index.html, frame.html), whose scene and asset reads sit between the
// film being ready and the first composed frame. MCC_DIRECT_OUTER=0 (host) keeps those two on the usual address.
// A file answered by the host's response stream reaches this page at 130-240 MB/s; a 3D view load reads about 600 MB that
// way (measured 12-13). WebView2 maps two hosts onto the asset bundle and prepared scene folders (App.cs DirectFiles) and
// serves those itself: the same 81 MB file arrived in 55 ms against 630 ms.
// fetch() of a same-origin .json or .bin asks the mapped folder first and the usual address when that has no answer (a file
// the host has not unpacked yet, a scene it no longer serves, the mapping switched off), so every consumer gets the same
// bytes as before. Images, scripts and pages are not touched: a cross-host image would taint the canvases that read it.
// HaloPrototype.directFiles=false turns it off.
(function(){
 'use strict';
 const status=window.HaloDirectFiles={enabled:false,direct:0,fallback:0};
 if(window.HaloPrototype?.directFiles===false||window.HaloDirectOuter===false&&!location.pathname.endsWith('/slice/embed.html'))return;
 status.enabled=true;
 const browserFetch=window.fetch,origin=location.origin,bases=new Map();
 // The folder address for the asset bundle ('assets') or one prepared scene ('scene/<key>'); null when the host has none.
 const base=name=>{let b=bases.get(name);if(!b){b=browserFetch.call(window,origin+'/direct-files/'+name).then(r=>r.ok?r.json():null).then(v=>typeof v?.base==='string'?v.base:null,()=>null);bases.set(name,b);}return b;};
 const target=input=>{
  if(typeof input!=='string'&&!(input instanceof URL))return null;
  let url;try{url=new URL(input,location.href);}catch{return null;}
  if(url.origin!==origin||url.search||url.hash||!/\.(json|bin)$/.test(url.pathname))return null;
  const scene=url.pathname.match(/^\/local-scene\/([a-f0-9]{64})\/([^/]+)$/);
  if(scene)return {name:'scene/'+scene[1],rest:scene[2]};
  if(/^\/(local-scene|input|mcc-emblems|direct-files)\//.test(url.pathname))return null;
  return {name:'assets',rest:url.pathname.slice(1)};
 };
 window.fetch=async function(input,init){
  const plain=init===undefined||(init&&typeof init==='object'&&!init.method&&!init.body&&!init.headers);
  const file=status.enabled&&plain?target(input):null;
  if(!file)return browserFetch.apply(window,arguments);
  const folder=await base(file.name);
  if(!folder){if(file.name==='assets')status.enabled=false;return browserFetch.apply(window,arguments);}
  try{
   const response=await browserFetch.call(window,folder+file.rest,{...(init||{}),cache:'no-store',credentials:'omit'});
   if(response.ok){status.direct++;return response;}
  }catch(error){if(init?.signal?.aborted)throw error;}
  status.fallback++;
  return browserFetch.apply(window,arguments);
 };
})();
