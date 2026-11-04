// Load existing modules in the live iframe's realm through the diagnostic debugger.
// No CSP changes, asset changes, CPU profiling or persistent debugger hooks.
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let ws;const pending=new Map(),contexts=new Map();let id=0;
try{
 let page;
 for(let i=0;i<120&&!page;i++){try{page=(await(await fetch('http://127.0.0.1:9231/json')).json()).find(p=>p.type==='page'&&p.url.includes('mcc-theater.local/'));}catch{}if(!page)await sleep(500);}
 if(!page)throw Error('Architecture CDP target unavailable');
 ws=new WebSocket(page.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.method==='Runtime.executionContextCreated')contexts.set(m.params.context.id,m.params.context);if(m.method==='Runtime.executionContextDestroyed')contexts.delete(m.params.executionContextId);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 const call=(method,params={})=>new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 await call('Runtime.enable');let installed=false;
 for(let i=0;i<240&&!installed;i++){
  for(const [contextId,context]of contexts){
   if(!context.auxData?.isDefault)continue;
   let r;try{r=await call('Runtime.evaluate',{contextId,expression:'!!window.slicePreview?.ready',returnByValue:true});}catch{continue;}
   if(r.result?.value!==true)continue;
   r=await call('Runtime.evaluate',{contextId,expression:'(async()=>{window.__pArchitectureModules={"./three.module.js":await import("./three.module.js"),"./native-world-pass.js":await import("./native-world-pass.js"),"./local-world.js":await import("./local-world.js"),"./native-object-lighting.js":await import("./native-object-lighting.js")};return true;})()',awaitPromise:true,returnByValue:true});
   if(r.exceptionDetails||r.result?.value!==true)throw Error(JSON.stringify(r.exceptionDetails||r));installed=true;break;
  }
  if(!installed)await sleep(500);
 }
 if(!installed)throw Error('Architecture iframe not ready');
 console.log('Architecture modules bound to live iframe.');
}catch(error){console.error(error);process.exitCode=1;}finally{ws?.close();}
