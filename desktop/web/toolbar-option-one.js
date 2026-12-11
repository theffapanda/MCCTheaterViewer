// The replay toolbar is part of index.html so its final layout is visible on first paint.
// This script manages menu behavior, view preferences and the active option count.
(() => {
  const byId = id => document.getElementById(id);
  const menus = ['optionOneAnalysis', 'optionOneAppearance', 'optionOneViewOptions', 'optionOneRecording', 'optionOneHotkeys'].map(byId);
  const count = document.querySelector('#optionOneViewOptions .option-one-count');
  const playerLabels = byId('playerLabels');
  try { playerLabels.checked = localStorage.getItem('mcc-player-labels-v1') !== 'false'; } catch {}
  playerLabels.addEventListener('input', () => {
    try { localStorage.setItem('mcc-player-labels-v1', String(playerLabels.checked)); } catch {}
  });
  menus.forEach(current => current.addEventListener('toggle', () => {
    if (current.open) menus.forEach(other => { if (other !== current) other.open = false; });
  }));
  document.addEventListener('pointerdown', event => {
    if (!menus.some(current => current.contains(event.target))) {
      menus.forEach(current => { current.open = false; });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') menus.forEach(current => { current.open = false; });
  });

  const theaterToggle=byId('theaterModeToggle'),theaterExit=byId('theaterModeExit');
  const setTheaterMode=enabled=>{
    if(enabled){
      const cameras=['animatedBeta','thirdPersonCamera','freeCamera'];
      if(!cameras.some(id=>byId(id).getAttribute('aria-pressed')==='true')){
        const firstPerson=byId('animatedBeta');
        if(firstPerson.disabled)return;
        firstPerson.click();
      }
      menus.forEach(menu=>{menu.open=false;});
    }
    document.body.classList.toggle('theater-mode',enabled);
    theaterToggle.setAttribute('aria-pressed',String(enabled));
    (enabled?theaterExit:theaterToggle).focus();
    requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
  };
  theaterToggle.addEventListener('click',()=>setTheaterMode(true));
  theaterExit.addEventListener('click',()=>setTheaterMode(false));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&document.body.classList.contains('theater-mode')){
      event.preventDefault();setTheaterMode(false);
    }
  });

  const updateCount = () => {
    const pressed = ['viewProjectiles', 'viewBlasts', 'viewRanges', 'viewVitals', 'followCamera']
      .filter(id => byId(id).getAttribute('aria-pressed') === 'true').length;
    const checked = ['xray', 'follow', 'playerLabels'].filter(id => byId(id).checked).length;
    count.textContent = String(pressed + checked);
  };
  const observer = new MutationObserver(updateCount);
  ['viewProjectiles', 'viewBlasts', 'viewRanges', 'viewVitals', 'followCamera', 'animatedBeta', 'view2d', 'view3d'].forEach(id =>
    observer.observe(byId(id), {attributes: true, attributeFilter: ['aria-pressed', 'disabled']})
  );
  ['xray', 'follow', 'playerLabels'].forEach(id => byId(id).addEventListener('input', updateCount));
  updateCount();

  const footer=document.querySelector('footer'),resizeHandle=byId('timelineResizeHandle');
  const timelineSections=['eventTimeline','powerTimeline','annotationTimeline'].map(byId);
  const storageKey='mcc-timeline-height-v1';
  const minHeight=()=>window.innerWidth<=700?144:118;
  const maxHeight=()=>Math.max(minHeight(),Math.floor(window.innerHeight*.65));
  const clamp=value=>Math.max(minHeight(),Math.min(maxHeight(),Math.round(value)));
  const syncSize=()=>{
    resizeHandle.setAttribute('aria-valuemin',String(minHeight()));
    resizeHandle.setAttribute('aria-valuemax',String(maxHeight()));
    resizeHandle.setAttribute('aria-valuenow',String(Math.round(footer.getBoundingClientRect().height)));
  };
  const setManualHeight=value=>{
    footer.style.setProperty('--timeline-height',clamp(value)+'px');
    footer.classList.add('timeline-user-resized');
    syncSize();
  };
  const saveHeight=()=>{try{localStorage.setItem(storageKey,String(Math.round(footer.getBoundingClientRect().height)));}catch{}};
  const resetHeight=()=>{
    footer.classList.remove('timeline-user-resized');
    footer.style.removeProperty('--timeline-height');
    try{localStorage.removeItem(storageKey);}catch{}
    requestAnimationFrame(syncSize);
  };
  try{const saved=Number(localStorage.getItem(storageKey));if(Number.isFinite(saved)&&saved>=minHeight())setManualHeight(saved);}catch{}
  const updateCompact=()=>{
    footer.classList.toggle('timeline-empty',timelineSections.every(section=>section.hidden));
    requestAnimationFrame(syncSize);
  };
  const visibility=new MutationObserver(updateCompact);
  timelineSections.forEach(section=>visibility.observe(section,{attributes:true,attributeFilter:['hidden']}));
  // The dolly editor is attached after film loading. Include its track when it arrives.
  const trackObserver=new MutationObserver(()=>{
    const dollyTrack=byId('dollyTimeline');
    if(dollyTrack&&!timelineSections.includes(dollyTrack)){timelineSections.push(dollyTrack);visibility.observe(dollyTrack,{attributes:true,attributeFilter:['hidden']});updateCompact();trackObserver.disconnect();}
  });
  trackObserver.observe(document.querySelector('.timeline-tracks'),{childList:true});
  updateCompact();
  let drag=null;
  resizeHandle.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    event.preventDefault();
    const height=footer.getBoundingClientRect().height;
    drag={pointerId:event.pointerId,startY:event.clientY,startHeight:height};
    setManualHeight(height);
    resizeHandle.setPointerCapture(event.pointerId);
    document.body.classList.add('timeline-resizing');
  });
  resizeHandle.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.pointerId)return;
    setManualHeight(drag.startHeight+drag.startY-event.clientY);
  });
  const finishDrag=event=>{
    if(!drag||event.pointerId!==drag.pointerId)return;
    drag=null;document.body.classList.remove('timeline-resizing');saveHeight();
  };
  resizeHandle.addEventListener('pointerup',finishDrag);
  resizeHandle.addEventListener('pointercancel',finishDrag);
  resizeHandle.addEventListener('dblclick',resetHeight);
  resizeHandle.addEventListener('keydown',event=>{
    const current=footer.getBoundingClientRect().height;
    const next=event.key==='ArrowUp'?current+20:event.key==='ArrowDown'?current-20:event.key==='Home'?minHeight():event.key==='End'?maxHeight():null;
    if(next===null)return;
    event.preventDefault();setManualHeight(next);saveHeight();
  });
  window.addEventListener('resize',()=>{if(footer.classList.contains('timeline-user-resized'))setManualHeight(footer.getBoundingClientRect().height);syncSize();});
})();
