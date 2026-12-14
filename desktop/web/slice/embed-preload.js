// Requests the files a 3D view load needs before the code that waits for them runs (slice/embed.html, before preview.js).
// The load used to find them one import level and one await at a time, each wait adding a trip through the host.
//   modules: <link rel=modulepreload> for the whole import graph, so importing preview.js finds it already fetched.
//   assets:  slice/assets/*.json bytes, fetched a few at a time and handed to the same fetch() calls preview.js always
//            made; every consumer parses and checks its own copy, so nothing about the result changes. Repeated reads of
//            one file during the load share the bytes. Anything that fails is simply fetched again by its consumer.
// The names come from embed-preload-list.js (generated) plus, per map, those the last load of the map asked for.
// release() ends it when the load is complete: the bytes are dropped and fetch() is the browser's again.
// HaloPrototype.embedPreload=false turns it off.
(function(){
 'use strict';
 const list=window.HaloEmbedPreloadList,status=window.HaloEmbedPreload={enabled:false,ahead:0,used:0,shared:0,late:0,failed:0,release(){},map(){},bytes(){return null;}};
 if(!list||window.HaloPrototype?.embedPreload===false)return;
 status.enabled=true;
 for(const name of list.modules){const link=document.createElement('link');link.rel='modulepreload';link.href=name;document.head.append(link);}
 const browserFetch=window.fetch,base=new URL('assets/',location.href).href,known=new Set(list.assets),files=new Map(),asked=new Set(),queue=[];
 let running=0,key=null,done=false;
 const nameOf=input=>{if(typeof input!=='string'&&!(input instanceof URL))return null;const url=new URL(input,location.href).href;if(!url.startsWith(base))return null;const name=url.slice(base.length);return /^[\w./-]+\.json$/.test(name)&&!name.includes('..')?name:null;};
 const read=name=>{let bytes=files.get(name);if(!bytes){bytes=browserFetch.call(window,base+name).then(async r=>{if(!r.ok)throw Error(name+' '+r.status);return {type:r.headers.get('content-type')||'application/json',data:await r.arrayBuffer()};});bytes.catch(()=>{status.failed++;if(files.get(name)===bytes)files.delete(name);});files.set(name,bytes);}return bytes;};
 // The bytes themselves for a consumer that parses them (preview.js load), without a Response around them; null off duty.
 status.bytes=name=>{if(done||nameOf(base+name)!==name)return null;if(files.has(name))asked.has(name)?status.shared++:status.used++;else status.late++;asked.add(name);return read(name).then(file=>file.data);};
 const pump=()=>{while(!done&&running<12&&queue.length){const name=queue.shift();if(files.has(name))continue;running++;status.ahead++;read(name).catch(()=>{}).then(()=>{running--;pump();});}};
 window.fetch=function(input,init){
  const name=!done&&init===undefined?nameOf(input):null;if(!name)return browserFetch.apply(window,arguments);
  if(files.has(name))asked.has(name)?status.shared++:status.used++;else status.late++;
  asked.add(name);
  return read(name).then(file=>new Response(file.data,{status:200,headers:{'content-type':file.type}}),()=>browserFetch.call(window,input));
 };
 const storageKey=()=>'mcc-embed-assets:'+key;
 // The map of this load: the names its last load asked for beyond the shared list.
 status.map=value=>{if(key||!value||done)return;key=String(value);try{const names=JSON.parse(localStorage.getItem(storageKey())||'[]');if(Array.isArray(names))for(const name of names)if(typeof name==='string'&&!known.has(name)&&nameOf(base+name)===name)queue.push(name);}catch{/* no stored names */}pump();};
 status.release=()=>{if(done)return;done=true;window.fetch=browserFetch;queue.length=0;files.clear();if(key)try{const names=[...asked].filter(name=>!known.has(name)).sort(),text=JSON.stringify(names);if(localStorage.getItem(storageKey())!==text)localStorage.setItem(storageKey(),text);}catch{/* storage off: the next load uses the shared list */}};
 queue.push(...list.assets);pump();
})();
