// This page is served only inside the replay viewer. HaloHost is the frame's one route to the
// viewer page: today the same-origin parent window itself; when the frame is served from its
// own host (docs/threading-plan.md), a data and relay object installed by the boot message.
// Every 3D-frame module reads the page as (window.HaloHost||window.parent), so headless harnesses
// that fake window.parent keep working and an installed HaloHost takes over without a parent.
// The isolated frame opens this page while the film is still being read (frame-boot.js HaloEmbedEarly): embedGo() runs
// when the first frame is composed, before embed-start.js imports preview.js.
if(parent===window||!parent.HaloAnimatedInput&&!parent.HaloEmbedEarly)throw Error('Open animated playback from the replay viewer.');
window.HaloHost=parent;
// embedGo is called once the viewer has an input (map, weapon profiles) and again when that input carries the first composed
// frame (animated-beta.js two-phase start); with the older single call both promises resolve together.
let frameReady;window.HaloEmbedFrame=new Promise(resolve=>{frameReady=resolve;});
window.HaloEmbedGo=new Promise(resolve=>{
 window.embedGo=()=>{const input=window.HaloHost.HaloAnimatedInput;if(!input)return;if(!window.HaloEmbedded){window.HaloEmbedded=input;window.HALO_MAP=input.map;resolve();}if(input.frame)frameReady();};
});
if(window.HaloHost.HaloAnimatedInput)window.embedGo();
