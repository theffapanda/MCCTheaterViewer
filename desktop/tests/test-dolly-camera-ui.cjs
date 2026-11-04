'use strict';
// Real editor controls, persistence and recording lifecycle without a film/GPU scene.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const web=path.resolve(__dirname,'../web'),out=path.resolve(__dirname,'../../.local-smoke/dolly-camera-ui');fs.mkdirSync(out,{recursive:true});
const browser=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if(!browser)throw Error('Edge or Chrome is required for the browser check.');
const script=()=>{
 const checks=[],check=(condition,message)=>{if(!condition)throw Error(message);checks.push(message);};
 try {
  localStorage.clear();
  let clock=0,playing=false,dolly;
  const camera={mode:'3d',center:[0,0,2],azimuth:0,elevation:.2,distance:.1,fov:1.2};
  const pause=()=>{playing=false;};
  dolly=HaloDollyCamera.attach({replay:{firstClock:0,lastClock:6000,film:{sha256:'test-film'},map:{sha256:'test-map'}},camera,
   stage:document.getElementById('stage'),inspector:document.querySelector('.inspector'),button:document.getElementById('dollyCamera'),
   getClock:()=>clock,isPlaying:()=>playing,pause,play:()=>{playing=true;dolly.onPlay();},
   seek:value=>{dolly.beforeSeek();clock=value;dolly.onSeek();},ensureFree:()=>dolly?.setFree(true),invalidate:()=>{}});
  const panel=document.getElementById('dollyPanel'),action=name=>panel.querySelector(`[data-action="${name}"]`),field=name=>panel.querySelector(`[data-field="${name}"]`);
  const stored=()=>JSON.parse(localStorage.getItem('mcc-dolly-v1:test-film:test-map'));
  const fingerprint=(value=dolly.path)=>JSON.stringify({motion:value.motion,keys:value.keys.map(k=>[k.id,k.clock,k.enabled,...k.position,k.azimuth,k.elevation,k.fov])});
  document.getElementById('dollyCamera').click();
  check(action('clear').disabled,'empty path disables Delete all');
  check(field('interval').value==='0.25','default recording interval is 0.25 seconds');
  for(const value of ['', '0', '-1', '0.1']){
   field('interval').value=value;action('record').click();
   check(!dolly.state.recording&&!playing&&dolly.path.keys.length===0,'invalid interval rejected: '+value);
  }
  field('interval').value='2';action('record').click();
  check(dolly.state.recording&&field('interval').disabled,'interval is fixed during the take');
  clock=119;dolly.sync();check(dolly.path.keys.length===1,'two-second interval does not capture early');
  clock=120;camera.center[0]=2;dolly.sync();check(dolly.path.keys.length===2,'two-second interval captures at 120 ticks');
  clock=139;action('record').click();
  check(!playing&&dolly.path.keys.at(-1).clock===139,'stop includes final pose between intervals');
  check(stored().keys.length===3,'recording persisted');
  const rows=panel.querySelectorAll('.dolly-key');rows[1].querySelector('input').click();rows[2].querySelector('button:last-child').click();
  const before=fingerprint(),deleted=JSON.stringify(dolly.path.deleted),nextId=dolly.path.nextId;
  dolly.path.sample(60); // Prime the cached path before clearing.
  const cameraBefore=JSON.stringify(camera),clockBefore=clock;
  action('clear').click();
  check(!playing&&!dolly.state.driving&&dolly.state.selected===null,'clear releases camera and selection');
  check(!dolly.path.keys.length&&!dolly.path.active().length&&dolly.path.sample(60)===null,'clear removes enabled and disabled keys and cached samples');
  check(!stored().keys.length&&!dolly.path.deleted.length&&dolly.path.nextId===1,'clear persists empty path and resets numbering/history');
  check(JSON.stringify(camera)===cameraBefore&&clock===clockBefore,'clear retains current pose and film time');
  check(document.getElementById('dollyPathOverlay').hidden&&document.getElementById('dollyOverview').hidden,'clear hides path overlays');
  check(!document.querySelectorAll('#dollyTimeline button').length&&action('play').disabled&&action('update').disabled,'clear removes timeline markers and disables path controls');
  check(action('undo-recording').disabled&&action('undo').textContent==='Undo clear'&&!action('undo').disabled,'clear offers undo without stale recording undo');
  action('undo').click();
  check(fingerprint()===before&&JSON.stringify(dolly.path.deleted)===deleted&&dolly.path.nextId===nextId,'Undo clear restores keys, disabled flags, numbering and delete history');
  action('undo').click();check(dolly.path.keys.length===3,'individual delete undo still works after Undo clear');
  action('play').click();check(playing&&dolly.state.driving,'path playback starts');
  action('clear').click();check(!playing&&!dolly.state.driving,'clear stops path playback');
  action('add').click();check(dolly.path.keys[0].id===1&&action('undo').disabled,'first new key is K1 and editing invalidates Undo clear');
  clock=300;action('record').click();clock=420;dolly.sync();
  check(dolly.state.recording&&!action('clear').disabled,'Delete all stays available during recording');
  action('clear').click();
  check(!dolly.state.recording&&!playing&&!dolly.path.keys.length&&document.getElementById('dollyRecordingIndicator').hidden,'clear ends recording and removes its samples');
  clock=600;dolly.onPlay();dolly.sync();dolly.beforeSeek();
  check(!dolly.path.keys.length&&!stored().keys.length,'later playback and seeking cannot resurrect a cleared take');
  action('undo').click();check(dolly.path.keys.length===3&&!dolly.state.recording,'Undo clear restores a stopped take without resuming capture');
  const restored=new HaloDollyCamera.Path(0,6000);restored.restore(stored());
  check(fingerprint(restored)===fingerprint(),'saved restored path round trips');
  action('clear').click();action('record').click();
  check(dolly.state.recording&&action('undo').disabled,'new recording invalidates Undo clear');
  clock=720;dolly.sync();action('record').click();
  document.body.dataset.dollyTest=JSON.stringify({checks,errors:[]});
 }catch(error){document.body.dataset.dollyTest=JSON.stringify({checks,errors:[error.stack||error.message]});}
};
const page=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dolly-camera.css"><style>
*{box-sizing:border-box}
body{margin:20px;background:#111914;--panel:#17201a;--text:#f8f6ef;--muted:#b2beb7;--line:#425245;--accent:#e7bb72;font-family:Segoe UI}
.inspector{width:280px}#stage{position:absolute;left:340px;top:20px;width:600px;height:500px}button,input,select{background:#243129;color:var(--text);border:1px solid #647361;border-radius:5px}button:disabled{opacity:.45}
</style></head><body><button id="dollyCamera">Dolly cam</button><div class="inspector"></div><div id="stage"></div><div class="timeline-tracks"></div><script src="/renderer.js"></script><script src="/dolly-camera.js"></script><script>(${script})();</script></body></html>`;
const server=http.createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(page);return;}
 const name=req.url.slice(1);
 if(!['dolly-camera.css','dolly-camera.js','renderer.js'].includes(name)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');res.end(fs.readFileSync(path.join(web,name)));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let child;
 try{
  const stdout=await new Promise((resolve,reject)=>{
   child=spawn(browser,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--window-size=1000,1100','--virtual-time-budget=1000','--user-data-dir='+path.join(out,'profile'),'--screenshot='+path.join(out,'editor.png'),'--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
   let output='',errors='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>{if(errors.length<3000)errors+=d;});
   const timeout=setTimeout(()=>{child.kill();reject(Error('Browser timed out: '+errors));},45000);
   child.once('error',e=>{clearTimeout(timeout);reject(e);});child.once('exit',code=>{clearTimeout(timeout);code===0?resolve(output):reject(Error('Browser exit '+code+': '+errors));});
  });
  fs.writeFileSync(path.join(out,'result.html'),stdout);
  const match=stdout.match(/data-dolly-test="([^"]*)"/);assert(match,'Browser did not complete tests. See '+path.join(out,'result.html'));
  const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.deepEqual(result.errors,[]);console.log('Dolly editor: '+result.checks.length+' browser checks passed (clear/undo, playback, recording, custom interval and persistence).');
 }finally{child?.kill();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
