// Original MCC thumbnails, bundled locally (see map-artwork/README.md).
(() => {
  const keys = new Set(['ASSEMBLY','AVALANCHE','BLACKOUT','CITADEL','COLDSTORAGE','CONSTRUCT','EPITAPH','FOUNDRY','GHOSTTOWN','GUARDIAN','HERETIC','HIGHGROUND','ISOLATION','LASTRESORT','LONGSHORE','NARROWS','ORBITAL','RATSNEST','S3D_EDGE','S3D_ICEBOX','S3D_WATERFALL','SANDBOX','SANDTRAP','SNOWBOUND','STANDOFF','THEPIT','VALHALLA']);
  window.Halo3MapArtwork = name => {
    const label = window.Halo3MapNames?.display(name) || String(name || '');
    const normalized = label.replace(/[^a-z0-9]/gi, '').toUpperCase();
    const key = ({EDGE:'S3D_EDGE',ICEBOX:'S3D_ICEBOX',WATERFALL:'S3D_WATERFALL'})[normalized] || normalized;
    return keys.has(key) ? `map-artwork/${key}.png` : null;
  };
})();
