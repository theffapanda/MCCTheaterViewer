// This page is served only inside the same-origin replay viewer.
if(parent===window||!parent.HaloAnimatedInput)throw Error('Open animated playback from the replay viewer.');
window.HaloEmbedded=parent.HaloAnimatedInput;
window.HALO_MAP=window.HaloEmbedded.map;
