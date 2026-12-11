/* Embedded geometry browser: usable without a film or a game installation.
   Campaign maps have no embedded geometry. Each is opened one section (scenario structure BSP)
   at a time, prepared from the installed game files; a floor outline of the section's bounds
   stands in until that scene is ready. Scene name: "<map>@<section index>".
   "<map>@all" draws every section of the mission together (maps-overview.js), preparing each in turn. */
(async function () {
  const $=id=>document.getElementById(id),canvas=$('map-canvas'),keys=new Set();
  let renderer,overview,map,bounds,drag=null,dirty=true,lastTime=0,framed=false,flySpeed=1;
  // Display names only; the host lists whichever multi-section maps are installed.
  const missions={'005_intro':'Arrival','010_jungle':'Sierra 117','020_base':"Crow's Nest",'030_outskirts':'Tsavo Highway','040_voi':'The Storm','050_floodvoi':'Floodgate','070_waste':'The Ark','100_citadel':'The Covenant','110_hc':'Cortana','120_halo':'Halo','130_epilogue':'Epilogue'};
  const base64=typed=>{const bytes=new Uint8Array(typed.buffer);let text='';for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(text);};
  const validBounds=b=>Array.isArray(b)&&b.length===3&&b.every(a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)&&a[0]<a[1]);
  function sectionPlaceholder(info){
    const [x,y,z]=info.bounds;if(!validBounds(info.bounds))throw Error('The map section has no valid bounds.');
    return {name:info.name,title:(missions[info.map]||info.map)+' · section '+(info.section+1)+' of '+info.count,sourceMapHash:info.sourceMapHash,hasGeometry:true,vertexCount:4,triangleCount:2,campaignSection:info,
      positions:base64(new Float32Array([x[0],y[0],z[0],x[1],y[0],z[0],x[1],y[1],z[0],x[0],y[1],z[0]])),indices:base64(new Uint32Array([0,1,2,0,2,3]))};
  }
  const camera={mode:'3d',center:[0,0,0],scale:1,azimuth:-.45,elevation:.65};
  function fail(message){$('message').hidden=false;$('message-title').textContent='Unable to display this map';$('message-detail').textContent=message;$('retry').hidden=false;}
  $('retry').onclick=()=>location.reload();
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fail('The graphics context was lost. Retry to restore the map.');});
  // Campaign sections are not clipped to their bounds: instanced geometry reaches past the structure's box.
  function draw(){if(overview)overview.draw(camera);else if(renderer)renderer.draw(camera,bounds,[],{clipGeometry:!!renderer.localScene&&!map.campaignSection&&!camera.perspective,heightRange:bounds[2],xray:false});}
  function fit(){if(camera.perspective)setFly(false);camera.center=bounds.map(a=>(a[0]+a[1])/2);camera.scale=.8*Math.min(canvas.clientWidth,canvas.clientHeight)/Math.max(1,...bounds.map(a=>a[1]-a[0]));dirty=true;}
  // Fly: a perspective camera at camera.center. Drag looks, WASD moves along the view, Q/E moves down/up.
  const forward=()=>{const a=camera.azimuth,e=camera.elevation;return [Math.sin(a)*Math.cos(e),Math.cos(a)*Math.cos(e),-Math.sin(e)];};
  function setFly(on){
    if(on===!!camera.perspective)return;
    if(on){if(camera.mode==='2d'){camera.mode='3d';$('mode').setAttribute('aria-pressed','false');}
      const span=Math.max(1,...bounds.map(a=>a[1]-a[0]));
      Object.assign(camera,{perspective:true,fov:75*Math.PI/180,distance:.1,safeDistance:.1,near:.1,far:overview?Math.max(500,span*2.5):500,elevation:Math.max(-1.2,Math.min(1.2,camera.elevation))});
      flySpeed=1;
    }else for(const key of ['perspective','fov','distance','safeDistance','near','far'])delete camera[key];
    $('fly').setAttribute('aria-pressed',String(on));$('hint').textContent=on?'Drag to look · WASD to fly · Q/E down/up · Shift for speed · Scroll changes speed':'Drag to orbit · Right-drag to pan · Scroll to zoom · WASD to move · Q/E to move down/up · Shift for speed';
    framed=true;dirty=true;
  }
  $('fit').onclick=fit;
  $('fly').onclick=()=>{if(renderer||overview)setFly(!camera.perspective);};
  $('mode').onclick=()=>{if(camera.perspective)setFly(false);camera.mode=camera.mode==='3d'?'2d':'3d';$('mode').setAttribute('aria-pressed',String(camera.mode==='2d'));dirty=true;};
  $('map-select').onchange=()=>location.assign('maps.html?map='+encodeURIComponent($('map-select').value));
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,pan:e.button===2||e.shiftKey};canvas.setPointerCapture(e.pointerId);};
  canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
  canvas.onpointermove=e=>{if(!drag||!(renderer||overview))return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;framed=true;
    if(camera.perspective){camera.azimuth-=dx*.004;camera.elevation=Math.max(-1.5,Math.min(1.5,camera.elevation-dy*.004));}
    else if(drag.pan||camera.mode==='2d'){const a=camera.mode==='2d'?0:camera.azimuth;camera.center[0]-=(dx*Math.cos(a)+dy*Math.sin(a))/camera.scale;camera.center[1]+=(dx*Math.sin(a)-dy*Math.cos(a))/camera.scale;}
    else{camera.azimuth+=dx*.008;camera.elevation=Math.max(-1.5,Math.min(1.5,camera.elevation+dy*.008));}dirty=true;};
  canvas.addEventListener('wheel',e=>{e.preventDefault();framed=true;
    if(camera.perspective)flySpeed=Math.max(.1,Math.min(40,flySpeed*Math.exp(-e.deltaY*.001)));
    else camera.scale=Math.max(.01,Math.min(1000,camera.scale*Math.exp(-e.deltaY*.001)));dirty=true;},{passive:false});
  addEventListener('resize',()=>{dirty=true;});
  addEventListener('keydown',e=>{if(/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))return;const k=e.key.toLowerCase();if(['w','a','s','d','q','e','pageup','pagedown','shift'].includes(k)){keys.add(k);e.preventDefault();}});
  addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));addEventListener('blur',()=>keys.clear());
  function frame(time){const dt=Math.min(.05,(time-lastTime)/1000||0);lastTime=time;
    if((renderer||overview)&&keys.size){const a=camera.mode==='2d'?0:camera.azimuth;
      const x=Number(keys.has('d'))-Number(keys.has('a')),y=Number(keys.has('w'))-Number(keys.has('s')),z=Number(keys.has('e')||keys.has('pageup'))-Number(keys.has('q')||keys.has('pagedown'));
      if(camera.perspective){const step=dt*6*flySpeed*(keys.has('shift')?4:1),f=forward();
        camera.center[0]+=step*(x*Math.cos(a)+y*f[0]);camera.center[1]+=step*(-x*Math.sin(a)+y*f[1]);camera.center[2]+=step*(y*f[2]+z);}
      else{const step=dt*(keys.has('shift')?40:10);
        camera.center[0]+=step*(x*Math.cos(a)+y*Math.sin(a));camera.center[1]+=step*(-x*Math.sin(a)+y*Math.cos(a));camera.center[2]+=step*z;}
      if(x||y||z){framed=true;dirty=true;}}
    if(dirty&&(renderer||overview)){try{draw();dirty=false;}catch(e){fail(e.message);return;}}requestAnimationFrame(frame);}
  // Whole mission: prepare each section in turn (cached ones are immediate) and add it to the combined view.
  async function openMission(name,mission){
    const title=missions[name]||name,total=mission.sections.length,native=window.MCCDesktop.native,failures=[];
    overview=window.HaloMissionOverview.create(canvas);overview.onchange=()=>{dirty=true;};
    map={name:name+'@all',title:title+' · whole mission'};
    const boxes=mission.sections.map(s=>s.bounds).filter(validBounds);
    bounds=boxes.length?[0,1,2].map(a=>[Math.min(...boxes.map(b=>b[a][0])),Math.max(...boxes.map(b=>b[a][1]))]):[[-50,50],[-50,50],[0,20]];
    fit();framed=false;$('message').hidden=true;
    const report=text=>{$('stats').textContent=title+' · whole mission · '+overview.sections.length+' of '+total+' sections · '+Math.round(overview.triangles).toLocaleString()+' triangles'+(text?' · '+text:'');};
    window.HaloMapPreview={name:map.name,camera,draw,setFly,overview,failures,get done(){return overview.sections.length+failures.length===total;},get triangles(){return overview.triangles;},get enhanced(){return overview.sections.length>0;}};
    report('starting');requestAnimationFrame(frame);
    await native('status',{text:title+' · whole campaign mission'});
    for(const section of mission.sections){
      const sceneName=name+'@'+section.index,label='section '+(section.index+1);
      try{
        report('preparing '+label+' from your game files');await native('scene-prepare',{map:sceneName});
        let status;for(;;){status=await native('scene-state',{map:sceneName});if(status.state==='ready'||status.state==='error')break;if(status.state==='idle')throw Error('Preparation was interrupted');report(label+': '+status.message);await new Promise(r=>setTimeout(r,700));}
        if(status.state==='error')throw Error(status.message);
        report('loading '+label);await overview.addSection(new URL(status.url,location.href).href,label);
        if(!framed&&overview.bounds){bounds=overview.bounds.map(a=>[...a]);fit();framed=false;}else if(overview.bounds)bounds=overview.bounds.map(a=>[...a]);
        dirty=true;
      }catch(error){failures.push(label+': '+(/No textured geometry/.test(error.message)?'holds no drawable geometry':error.message));console.warn('Mission section unavailable',sceneName,error);}
    }
    report(failures.length?failures.length+' section'+(failures.length===1?'':'s')+' not shown (hover for details)':'base textures, simple light');
    if(failures.length)$('stats').title=failures.join('\n');
    if(!overview.sections.length)fail('No section of this mission could be prepared. '+failures[0]);
  }
  try{
    const entries=await window.MCCDesktop.native('maps');
    for(const entry of entries){const option=document.createElement('option');option.value=entry.name;option.textContent=entry.name;$('map-select').append(option);}
    // Installed campaign maps; an unreadable maps folder leaves the multiplayer list as it is.
    let campaign=[];try{campaign=await window.MCCDesktop.native('campaign-maps');}catch(e){console.warn('Campaign maps unavailable',e);}
    for(const mission of campaign){const group=document.createElement('optgroup');group.label=(missions[mission.name]||mission.name)+' · campaign';
      const whole=document.createElement('option');whole.value=mission.name+'@all';whole.textContent=(missions[mission.name]||mission.name)+' · whole mission';group.append(whole);
      for(const section of mission.sections){const option=document.createElement('option');option.value=mission.name+'@'+section.index;option.textContent=(missions[mission.name]||mission.name)+' · section '+(section.index+1)+' of '+mission.sections.length;group.append(option);}
      $('map-select').append(group);}
    const requested=new URLSearchParams(location.search).get('map')||'construct',entry=entries.find(m=>m.name===requested);
    const section=/^[a-z0-9_]+@[0-9]{1,2}$/.test(requested),whole=/^([a-z0-9_]+)@all$/.exec(requested);let refitted=!section;
    if(whole){
      const mission=campaign.find(m=>m.name===whole[1]);if(!mission)throw Error('This campaign map is not installed.');
      $('map-select').value=requested;await openMission(whole[1],mission);return;
    }
    if(section){
      $('message-title').textContent='Opening map section…';$('message-detail').textContent='Campaign sections are prepared from your installed game files.';
      const info=await window.MCCDesktop.native('campaign-section',{map:requested});
      $('map-select').value=requested;map=sectionPlaceholder(info);
      renderer=new window.HaloRenderer.Renderer(canvas,map);bounds=info.bounds.map(a=>[...a]);
      fit();draw();$('message').hidden=true;$('stats').textContent=map.title+' · preparing from your game files';
    }else{
    if(!entry)throw Error('This map is not included. Choose one of the bundled multiplayer maps.');
    $('map-select').value=entry.name;$('message-title').textContent='Opening '+entry.name+'…';
    const response=await fetch(entry.url);if(!response.ok)throw Error('Embedded geometry could not be read. Restart the application to restore its assets.');
    map=await response.json();if(!map.hasGeometry||map.vertexCount<3||map.triangleCount<1)throw Error('The embedded map contains no geometry.');
    renderer=new window.HaloRenderer.Renderer(canvas,map);bounds=[[Infinity,-Infinity],[Infinity,-Infinity],[Infinity,-Infinity]];
    for(let i=0;i<renderer.positions.length;i++){const a=i%3,v=renderer.positions[i];if(!Number.isFinite(v))throw Error('Invalid map vertex.');bounds[a][0]=Math.min(bounds[a][0],v);bounds[a][1]=Math.max(bounds[a][1],v);}
    fit();draw();$('message').hidden=true;$('stats').textContent=map.name+' · '+map.triangleCount.toLocaleString()+' triangles · Embedded';
    }
    framed=false;
    window.HaloMapPreview={name:map.name,camera,draw,setFly,triangles:map.triangleCount,get enhanced(){return !!renderer.localScene;},get exposure(){return renderer.localScene?.autoExposure;},setAutoExposure(enabled){renderer.localScene.autoExposureEnabled=enabled;draw();},setBakedLighting(enabled){renderer.localScene.bakedEnabled=enabled;draw();return renderer.localScene.scene.lighting.coverage;}};
    // A section's tag bounds can span the whole mission; frame the prepared geometry once it is shown.
    window.HaloLocalVisuals?.attach(renderer,map,()=>{const sceneBounds=renderer.localScene?.scene?.bounds;
      if(!refitted&&validBounds(sceneBounds)){refitted=true;bounds=sceneBounds.map(a=>[...a]);if(!framed){fit();framed=false;}}
      dirty=true;});
    await window.MCCDesktop.native('status',{text:section?map.name+' · campaign map section':map.name+' · embedded multiplayer map'});requestAnimationFrame(frame);
  }catch(e){fail(e.message);}
})();
