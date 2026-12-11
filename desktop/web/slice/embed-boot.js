// This page is served only inside the replay viewer. HaloHost is the frame's one route to the
// viewer page: today the same-origin parent window itself; when the frame is served from its
// own host (docs/threading-plan.md), a data and relay object installed by the boot message.
// Every 3D-frame module reads the page as (window.HaloHost||window.parent), so headless harnesses
// that fake window.parent keep working and an installed HaloHost takes over without a parent.
if(parent===window||!parent.HaloAnimatedInput)throw Error('Open animated playback from the replay viewer.');
window.HaloHost=parent;
window.HaloEmbedded=window.HaloHost.HaloAnimatedInput;
window.HALO_MAP=window.HaloEmbedded.map;
