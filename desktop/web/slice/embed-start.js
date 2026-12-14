// Entry module of slice/embed.html. frame-boot.js opens this page before the film is read (embed-boot.js HaloEmbedGo);
// preview.js reads the film, map and first frame from the viewer as it evaluates, so it is imported once those exist.
await window.HaloEmbedGo;
await import('./preview.js');
// What the page's load event did when preview.js was part of it (animated-beta.js: apply the latest update).
window.parent.HaloEmbedStarted?.();
