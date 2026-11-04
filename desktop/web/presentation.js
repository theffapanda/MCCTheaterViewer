/* Presentation preferences and keyboard routing shared by the lab and embedded camera. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloPresentation=api.attach(root);})(globalThis,function(){
 'use strict';
 const defaults={cleanFeed:'KeyH',playerInfo:'KeyI',deselect:'KeyX',play:'Space',previous:'ArrowLeft',next:'ArrowRight',tactical:'Digit2',orbit:'Digit3',fit:'KeyF'};
 const labels={cleanFeed:'Clean feed',playerInfo:'Player info',deselect:'Deselect player',play:'Play / pause',previous:'Previous record',next:'Next record',tactical:'2D tactical',orbit:'3D orbit',fit:'Fit map'};
 const reserved=new Set(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE']);
 function keyLabel(code){return code?code.replace(/^Key|^Digit/,'').replace('Arrow',''):'Unassigned';}
 function validKey(code){return typeof code==='string'&&!reserved.has(code)&&/^(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Space|Backspace|Delete|Home|End)$/.test(code);}
 function bind(bindings,action,code){
  if(!Object.hasOwn(defaults,action))return 'Unknown action.';
  if(code!==null&&!validKey(code))return 'Choose a letter, number, arrow, Space, Backspace, Delete, Home or End. Camera movement keys are reserved.';
  const conflict=Object.keys(bindings).find(id=>id!==action&&code&&bindings[id]===code);
  if(conflict)return keyLabel(code)+' is already used for '+labels[conflict]+'.';
  bindings[action]=code;return null;
 }
 function readBindings(saved){
  const result={...defaults};
  if(!saved||typeof saved!=='object')return result;
  // Validate the complete map so swapped bindings survive a restart.
  const candidate=Object.fromEntries(Object.keys(defaults).map(id=>[id,Object.hasOwn(saved,id)?saved[id]:defaults[id]]));
  const keys=Object.values(candidate).filter(code=>code!==null);
  return keys.every(validKey)&&new Set(keys).size===keys.length?candidate:result;
 }
 function attach(win){
  const doc=win.document,$=id=>doc.getElementById(id),storageKey='mcc-hotkeys-v1';
  let saved;try{saved=JSON.parse(win.localStorage.getItem(storageKey));}catch{}
  let bindings=readBindings(saved),cleanFeed=false,playerInfo=true,revision=0,actions={},capture=null,timer=0,returnFocus=null;
  try{playerInfo=win.localStorage.getItem('mcc-player-info-v1')!=='false';}catch{}
  const children=new Set(),buttons=new Map();
  const api={get cleanFeed(){return cleanFeed;},get playerInfo(){return playerInfo&&!cleanFeed;},get revision(){return revision;},configure(next){actions=next;},setCleanFeed,togglePlayerInfo,bind:(id,code)=>assign(id,code),get bindings(){return {...bindings};}};
  function sync(){
   doc.body.classList.toggle('clean-feed',cleanFeed);doc.body.classList.toggle('hide-player-info',!playerInfo);
   $('cleanFeed').setAttribute('aria-pressed',String(cleanFeed));$('playerInfo').setAttribute('aria-pressed',String(playerInfo));
   for(const child of children)try{child.document.body.classList.toggle('clean-feed',cleanFeed);child.document.body.classList.toggle('hide-player-info',!playerInfo);}catch{}
   revision++;actions.changed?.();
  }
  function setCleanFeed(value){
   if(cleanFeed===!!value)return;
   cleanFeed=!!value;clearTimeout(timer);
   if(cleanFeed){
    returnFocus=doc.activeElement;
    doc.querySelectorAll('.option-one-menu').forEach(menu=>{menu.open=false;});
    $('stage').focus({preventScroll:true});
    $('cleanFeedHint').textContent='Clean feed · '+(bindings.cleanFeed?keyLabel(bindings.cleanFeed)+' or ':'')+'Esc to exit';
    $('cleanFeedHint').hidden=false;timer=setTimeout(()=>{$('cleanFeedHint').hidden=true;},2200);
   }else{$('cleanFeedHint').hidden=true;if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});}
   sync();win.requestAnimationFrame(()=>win.dispatchEvent(new win.Event('resize')));
  }
  function togglePlayerInfo(){playerInfo=!playerInfo;try{win.localStorage.setItem('mcc-player-info-v1',String(playerInfo));}catch{}sync();}
  function refresh(){
   for(const [id,button]of buttons){button.textContent=capture===id?'Press a key…':keyLabel(bindings[id]);button.setAttribute('aria-label',labels[id]+': '+button.textContent);}
   for(const [id,element]of [['cleanFeed','cleanFeed'],['playerInfo','playerInfo'],['deselect','deselectPlayer'],['play','play'],['previous','previous'],['next','next'],['tactical','view2d'],['orbit','view3d']]){
    const control=$(element);control.title=labels[id]+(bindings[id]?' ('+keyLabel(bindings[id])+')':'');
    if(bindings[id])control.setAttribute('aria-keyshortcuts',bindings[id]==='Space'?'Space':keyLabel(bindings[id]).replace(/^(Left|Right|Up|Down)$/,'Arrow$1'));else control.removeAttribute('aria-keyshortcuts');
   }
  }
  function assign(id,code){const error=bind(bindings,id,code);if(error){$('hotkeyStatus').textContent=error;return error;}try{win.localStorage.setItem(storageKey,JSON.stringify(bindings));}catch{}capture=null;$('hotkeyStatus').textContent=labels[id]+' shortcut saved.';refresh();return null;}
  function keyboard(event){
   if(capture){
    if(event.key==='Tab'){capture=null;refresh();return;}
    event.preventDefault();event.stopImmediatePropagation();
    if(event.key==='Escape'){capture=null;$('hotkeyStatus').textContent='Shortcut change cancelled.';refresh();return;}
    if(event.repeat)return;
    if(event.ctrlKey||event.altKey||event.metaKey||event.shiftKey){$('hotkeyStatus').textContent='Use a single key without modifiers.';return;}
    assign(capture,event.code);return;
   }
   if(event.key==='Escape'&&cleanFeed){event.preventDefault();event.stopImmediatePropagation();setCleanFeed(false);return;}
   if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||event.target?.closest?.('input,select,textarea,[contenteditable]:not([contenteditable="false"]),#matchAnalysis'))return;
   // Let Space/Enter operate focused buttons and disclosure widgets normally.
   if(event.code==='Space'&&event.target?.closest?.('button,summary,a'))return;
   const action=Object.keys(bindings).find(id=>bindings[id]===event.code);
   if(!action||!actions.play)return;
   event.preventDefault();event.stopImmediatePropagation();if(event.repeat)return;
   if(action==='cleanFeed')setCleanFeed(!cleanFeed);else if(action==='playerInfo')togglePlayerInfo();else if(action!=='deselect'||!cleanFeed)actions[action]?.();
  }
  function attachChild(frame){
   function loaded(){try{
    const child=frame.contentWindow;if(!child)return;
    // A WindowProxy survives navigation; track the document separately.
    if(child.document.documentElement.dataset.presentationAttached)return;
    child.document.documentElement.dataset.presentationAttached='true';children.add(child);
    child.document.addEventListener('keydown',event=>{
     keyboard(event);
     if(!event.defaultPrevented&&/^(Key[WASDQE]|PageUp|PageDown|ShiftLeft|ShiftRight)$/.test(event.code)){
      const forwarded=new win.KeyboardEvent('keydown',{key:event.key,code:event.code,shiftKey:event.shiftKey,ctrlKey:event.ctrlKey,altKey:event.altKey,metaKey:event.metaKey,bubbles:true,cancelable:true});
      doc.dispatchEvent(forwarded);if(forwarded.defaultPrevented)event.preventDefault();
     }
    },true);
    child.document.addEventListener('keyup',event=>doc.dispatchEvent(new win.KeyboardEvent('keyup',{key:event.key,code:event.code,bubbles:true})),true);
    const style=child.document.createElement('style');style.textContent='.clean-feed #first-person-hud,.clean-feed #native-scoreboard,.clean-feed #observer-nameplate,.clean-feed #overlay,.clean-feed #crosshair,.clean-feed #ammo,.hide-player-info #first-person-hud,.hide-player-info #native-scoreboard,.hide-player-info #observer-nameplate{display:none!important}';child.document.head.append(style);
    child.document.body.classList.toggle('clean-feed',cleanFeed);child.document.body.classList.toggle('hide-player-info',!playerInfo);
   }catch{}}
   frame.addEventListener('load',loaded);loaded();
  }
  for(const id of Object.keys(defaults)){
   const row=doc.createElement('div');row.className='hotkey-row';
   const label=doc.createElement('span');label.textContent=labels[id];
   const button=doc.createElement('button');button.type='button';buttons.set(id,button);button.onclick=()=>{capture=capture===id?null:id;$('hotkeyStatus').textContent=capture?'Press a key. Esc cancels.':'';refresh();};button.onblur=()=>{if(capture===id){capture=null;refresh();}};
   const clear=doc.createElement('button');clear.type='button';clear.textContent='×';clear.setAttribute('aria-label','Clear '+labels[id]+' shortcut');clear.onclick=()=>assign(id,null);
   row.append(label,button,clear);$('hotkeyRows').append(row);
  }
  $('resetHotkeys').onclick=()=>{bindings={...defaults};capture=null;try{win.localStorage.setItem(storageKey,JSON.stringify(bindings));}catch{}$('hotkeyStatus').textContent='Default shortcuts restored.';refresh();};
  $('cleanFeed').onclick=()=>setCleanFeed(!cleanFeed);$('playerInfo').onclick=togglePlayerInfo;
  doc.addEventListener('keydown',keyboard,true);
  const observer=new win.MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1){if(node.matches('iframe'))attachChild(node);node.querySelectorAll('iframe').forEach(attachChild);}});
  observer.observe($('stage'),{childList:true,subtree:true});doc.querySelectorAll('#stage iframe').forEach(attachChild);
  sync();refresh();return api;
 }
 return {defaults,labels,validKey,bind,readBindings,attach};
});
