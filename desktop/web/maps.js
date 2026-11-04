/* Embedded geometry browser: usable without a film or a game installation. */
(async function () {
  const $=id=>document.getElementById(id),canvas=$('map-canvas'),keys=new Set();
  let renderer,map,bounds,drag=null,dirty=true,lastTime=0;
  const camera={mode:'3d',center:[0,0,0],scale:1,azimuth:-.45,elevation:.65};
  function fail(message){$('message').hidden=false;$('message-title').textContent='Unable to display this map';$('message-detail').textContent=message;$('retry').hidden=false;}
  $('retry').onclick=()=>location.reload();
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fail('The graphics context was lost. Retry to restore the map.');});
  function draw(){if(renderer)renderer.draw(camera,bounds,[],{clipGeometry:!!renderer.localScene,heightRange:bounds[2],xray:false});}
  function fit(){camera.center=bounds.map(a=>(a[0]+a[1])/2);camera.scale=.8*Math.min(canvas.clientWidth,canvas.clientHeight)/Math.max(1,...bounds.map(a=>a[1]-a[0]));dirty=true;}
  $('fit').onclick=fit;
  $('mode').onclick=()=>{camera.mode=camera.mode==='3d'?'2d':'3d';$('mode').setAttribute('aria-pressed',String(camera.mode==='2d'));dirty=true;};
  $('map-select').onchange=()=>location.assign('maps.html?map='+encodeURIComponent($('map-select').value));
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,pan:e.button===2||e.shiftKey};canvas.setPointerCapture(e.pointerId);};
  canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
  canvas.onpointermove=e=>{if(!drag||!renderer)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;
    if(drag.pan||camera.mode==='2d'){const a=camera.mode==='2d'?0:camera.azimuth;camera.center[0]-=(dx*Math.cos(a)+dy*Math.sin(a))/camera.scale;camera.center[1]+=(dx*Math.sin(a)-dy*Math.cos(a))/camera.scale;}
    else{camera.azimuth+=dx*.008;camera.elevation=Math.max(-1.5,Math.min(1.5,camera.elevation+dy*.008));}dirty=true;};
  canvas.addEventListener('wheel',e=>{e.preventDefault();camera.scale=Math.max(.01,Math.min(1000,camera.scale*Math.exp(-e.deltaY*.001)));dirty=true;},{passive:false});
  addEventListener('resize',()=>{dirty=true;});
  addEventListener('keydown',e=>{if(/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))return;const k=e.key.toLowerCase();if(['w','a','s','d','q','e','pageup','pagedown','shift'].includes(k)){keys.add(k);e.preventDefault();}});
  addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));addEventListener('blur',()=>keys.clear());
  function frame(time){const dt=Math.min(.05,(time-lastTime)/1000||0);lastTime=time;
    if(renderer&&keys.size){const step=dt*(keys.has('shift')?40:10),a=camera.mode==='2d'?0:camera.azimuth;
      const x=Number(keys.has('d'))-Number(keys.has('a')),y=Number(keys.has('w'))-Number(keys.has('s'));
      camera.center[0]+=step*(x*Math.cos(a)+y*Math.sin(a));camera.center[1]+=step*(-x*Math.sin(a)+y*Math.cos(a));camera.center[2]+=step*(Number(keys.has('e')||keys.has('pageup'))-Number(keys.has('q')||keys.has('pagedown')));dirty=true;}
    if(dirty&&renderer){try{draw();dirty=false;}catch(e){fail(e.message);return;}}requestAnimationFrame(frame);}
  try{
    const entries=await window.MCCDesktop.native('maps');
    for(const entry of entries){const option=document.createElement('option');option.value=entry.name;option.textContent=entry.name;$('map-select').append(option);}
    const requested=new URLSearchParams(location.search).get('map')||'construct',entry=entries.find(m=>m.name===requested);
    if(!entry)throw Error('This map is not included. Choose one of the bundled multiplayer maps.');
    $('map-select').value=entry.name;$('message-title').textContent='Opening '+entry.name+'…';
    const response=await fetch(entry.url);if(!response.ok)throw Error('Embedded geometry could not be read. Restart the application to restore its assets.');
    map=await response.json();if(!map.hasGeometry||map.vertexCount<3||map.triangleCount<1)throw Error('The embedded map contains no geometry.');
    renderer=new window.HaloRenderer.Renderer(canvas,map);bounds=[[Infinity,-Infinity],[Infinity,-Infinity],[Infinity,-Infinity]];
    for(let i=0;i<renderer.positions.length;i++){const a=i%3,v=renderer.positions[i];if(!Number.isFinite(v))throw Error('Invalid map vertex.');bounds[a][0]=Math.min(bounds[a][0],v);bounds[a][1]=Math.max(bounds[a][1],v);}
    fit();draw();$('message').hidden=true;$('stats').textContent=map.name+' · '+map.triangleCount.toLocaleString()+' triangles · Embedded';
    window.HaloMapPreview={name:map.name,camera,draw,triangles:map.triangleCount,get enhanced(){return !!renderer.localScene;},get exposure(){return renderer.localScene?.autoExposure;},setAutoExposure(enabled){renderer.localScene.autoExposureEnabled=enabled;draw();},setBakedLighting(enabled){renderer.localScene.bakedEnabled=enabled;draw();return renderer.localScene.scene.lighting.coverage;}};
    window.HaloLocalVisuals?.attach(renderer,map,()=>{dirty=true;});
    await window.MCCDesktop.native('status',{text:map.name+' · embedded multiplayer map'});requestAnimationFrame(frame);
  }catch(e){fail(e.message);}
})();
