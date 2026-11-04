// Run with the viewer's --focused-smoke-report and --follow-smoke-script options.
// Requires a film containing a death-to-respawn interval longer than two seconds.
(async()=>{const out={passed:false,checks:[]},$=id=>document.getElementById(id),sleep=ms=>new Promise(r=>setTimeout(r,ms));window.__mccScenePreparationEvidence={phase:'preparing'};try{
const r=HALO_REPLAY,ds=HaloPlayback.deaths(r),d=ds.find(d=>d.respawn&&d.respawn[0]-d.start[0]>120),clock=d.start[0]+60;
if(HaloPresentation.cleanFeed)HaloPresentation.setCleanFeed(false);if(!HaloPresentation.playerInfo)HaloPresentation.togglePlayerInfo();
const b=[...document.querySelectorAll('#roster .player')].find(b=>b.querySelector('strong')?.textContent===d.name);b.click();
$('timeline').value=clock;$('timeline').dispatchEvent(new Event('input',{bubbles:true}));
for(const view of ['view2d','view3d']){ $(view).click();for(const scope of ['all','selected']){$('respawnEstimates').value=scope;$('respawnEstimates').dispatchEvent(new Event('input',{bubbles:true}));await sleep(view==='view3d'?10000:1500);const g=HaloSpawnPredictionDebug;out.checks.push({view,scope,clock,debug:g?{active:g.active,scope:g.scope,clock:g.clock,drawn:g.drawn,labels:g.labelsDrawn,mode:g.mode,points:g.points?.length,players:g.players?.length,note:g.note}:null,panel:$('spawnPredictionPanel').innerText,panelHidden:$('spawnPredictionPanel').hidden,panelDisplay:getComputedStyle($('spawnPredictionPanel')).display,overlay:{display:getComputedStyle($('overlay')).display,rect:$('overlay').getBoundingClientRect().toJSON()},bounds:r.viewBounds,stage:$('stage').className});}}
out.passed=out.checks.every(c=>c.debug?.drawn>0&&c.debug.labels>0&&c.debug.scope===c.scope&&c.debug.mode===(c.view==='view2d'?'2d':'3d'));out.film=r.film.sha256;
}catch(e){out.error=e.stack;}window.__mccScenePreparationEvidence={phase:'complete'};window.__mccFollowCheck=out;})();

