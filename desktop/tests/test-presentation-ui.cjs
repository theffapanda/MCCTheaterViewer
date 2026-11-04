'use strict';
// Real DOM/CSS/keyboard integration, without loading a film or a GPU scene.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const web=path.resolve(__dirname,'../web'),out=path.resolve(__dirname,'../../.local-smoke/presentation-ui');fs.mkdirSync(out,{recursive:true});
const browser=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if(!browser)throw Error('Edge or Chrome is required for the browser check.');
const script=`
addEventListener('DOMContentLoaded',async()=>{
 const errors=[],check=(condition,message)=>{if(!condition)errors.push(message);},$=id=>document.getElementById(id),p=HaloPresentation;
 const tick=()=>new Promise(resolve=>setTimeout(resolve,60));
 const key=(code,key=code.replace(/^Key|^Digit/,''),target=document,extra={})=>target.dispatchEvent(new KeyboardEvent('keydown',{code,key,bubbles:true,cancelable:true,...extra}));
 try{
  let plays=0,deselections=0; p.configure({play:()=>plays++,deselect:()=>deselections++});
  $('loading').classList.add('hidden');
  check($('hotkeyRows').children.length===9,'all shortcut rows exist');
  key('KeyH');check(p.cleanFeed,'H enters clean feed');await tick();
  check(getComputedStyle(document.querySelector('footer')).display==='none','transport hidden');
  check(getComputedStyle($('objectiveHud')).display==='none','scoreboard hidden');
  check(getComputedStyle($('theaterModeExit')).display==='none','theater exit hidden');
  check($('stage').getBoundingClientRect().width===innerWidth,'stage fills viewport');
  key('Space',' ');check(plays===1,'playback remains usable');
  key('KeyX');check(deselections===0,'deselection blocked while clean');
  key('KeyH','H',document,{repeat:true});check(p.cleanFeed,'repeat does not toggle');
  key('Escape','Escape');check(!p.cleanFeed,'Escape exits clean feed');
  key('KeyX');check(deselections===1,'X deselects');
  $('firstPersonFov').focus();key('KeyH','h',$('firstPersonFov'));check(!p.cleanFeed,'editing a field ignores hotkeys');
  const stageBounds=$('stage').getBoundingClientRect();
  const checkFullStage=label=>{const stage=$('stage').getBoundingClientRect(),main=document.querySelector('main').getBoundingClientRect();check(stage.left===main.left&&stage.right===main.right,label);};
  $('stage').focus();key('KeyI');check(!p.playerInfo,'I hides player info');
  checkFullStage('hiding player info gives the stage the full content width');
  p.setCleanFeed(true);p.setCleanFeed(false);check(!p.playerInfo,'clean exit restores hidden player-info preference');
  checkFullStage('full content width survives exiting clean feed');
  $('playerInfo').click();check(p.playerInfo,'button restores player info');
  check($('stage').getBoundingClientRect().left===stageBounds.left&&$('stage').getBoundingClientRect().width===stageBounds.width,'showing player info restores the original stage layout');
  document.body.classList.add('theater-mode');p.setCleanFeed(true);key('Escape','Escape');
  check(document.body.classList.contains('theater-mode'),'Escape exits only clean feed');document.body.classList.remove('theater-mode');
  const hotkey=$('hotkeyRows').children[0].querySelector('button');$('optionOneHotkeys').open=true;hotkey.focus();hotkey.click();key('KeyI','i',hotkey);
  check($('hotkeyStatus').textContent.includes('already used'),'duplicate key explains conflict');
  key('KeyJ','j',hotkey);check(p.bindings.cleanFeed==='KeyJ','keyboard capture changes binding');
  check(JSON.parse(localStorage.getItem('mcc-hotkeys-v1')).cleanFeed==='KeyJ','binding persisted');
  $('stage').focus();key('KeyH');check(!p.cleanFeed,'old shortcut is released');key('KeyJ');check(p.cleanFeed,'new shortcut works');key('Escape','Escape');
  const frame=document.createElement('iframe');frame.className='animated-beta-frame';frame.srcdoc='<body><canvas id="first-person-hud"></canvas><canvas id="native-scoreboard"></canvas></body>';
  $('stage').append(frame);await new Promise(resolve=>frame.addEventListener('load',resolve,{once:true}));await tick();
  key('KeyJ','j',frame.contentDocument);check(p.cleanFeed,'shortcuts work inside embedded camera');
  check(frame.contentWindow.getComputedStyle(frame.contentDocument.getElementById('first-person-hud')).display==='none','embedded HUD fallback hidden');
  key('Escape','Escape',frame.contentDocument);check(!p.cleanFeed,'embedded Escape exits');frame.remove();
  $('resetHotkeys').click();check(p.bindings.cleanFeed==='KeyH','defaults reset');
  $('optionOneHotkeys').open=true;await tick();
 }catch(error){errors.push(error.stack||error.message);}
 document.body.dataset.presentationTest=JSON.stringify({errors});
});`;
const page=fs.readFileSync(path.join(web,'index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,tag=>/src="(?:ui-look|toolbar-option-one|presentation)\.js"/.test(tag)?tag:'').replace('</body>','<script>'+script+'</script></body>');
const server=http.createServer((req,res)=>{
 const name=decodeURIComponent(req.url.split('?')[0]);
 if(name==='/'){res.setHeader('Content-Type','text/html');res.end(page);return;}
 const file=path.resolve(web,'.'+name);if(!file.startsWith(web+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'application/octet-stream');res.end(fs.readFileSync(file));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let child;
 try{
  const stdout=await new Promise((resolve,reject)=>{
   child=spawn(browser,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--window-size='+(process.argv[2]||1440)+',1000','--virtual-time-budget=5000','--user-data-dir='+path.join(out,'profile'),'--screenshot='+path.join(out,'hotkeys.png'),'--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
   let output='',errors='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>{if(errors.length<3000)errors+=d;});
   const timeout=setTimeout(()=>{child.kill();reject(Error('Browser timed out: '+errors));},45000);
   child.once('error',e=>{clearTimeout(timeout);reject(e);});child.once('exit',code=>{clearTimeout(timeout);code===0?resolve(output):reject(Error('Browser exit '+code+': '+errors));});
  });
  fs.writeFileSync(path.join(out,'result.html'),stdout);
  const match=stdout.match(/data-presentation-test="([^"]*)"/);assert(match,'Browser did not complete tests. See '+path.join(out,'result.html'));
  const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.deepEqual(result.errors,[]);console.log('Presentation browser checks passed: visibility, keyboard capture, conflicts, focus, iframe routing and reversible clean feed.');
 }finally{child?.kill();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
