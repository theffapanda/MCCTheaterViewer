'use strict';

// Keep retirement persistent: selective packaging must not bring these back.
// Evidence and scope: docs/DEVELOPMENT.md.
const retiredWebAssets = [
  // Native recording moved to MCC Theater Capture on 2026-10-30.
  'native-state-stream.js', 'native-state-client.js', 'native-state-worker.js',
  'native-state-prefetch-core.js', 'slice/native-camera-override.js', 'slice/chud-native-inputs.js',
  'native-state/NativeStateRecorder.exe', 'native-state/freetype.dll',
  'native-state/THIRD_PARTY_LICENSES.txt', 'native-state/FreeType-FTL.txt',
  // Unloaded experiments: no page, worker, import, host, or runtime string reference.
  'halo3-actor-blend.js', 'halo3-actor-material.js', 'halo3-actor-sampler.js', 'halo3-actor-shader.js',
  'slice/native-collision-quality.js', 'slice/native-contact-process.js',
  'slice/prototype-target-bounds.js', 'slice/icebox-damage-screen-flash.js',
  'slice/foot-contact-effects.mjs', 'slice/foot-contact-profiles.mjs',
  // 2026-11-19 unused-item audit: unreachable modules (comment-only mentions) and packaged data no loader names.
  'halo3-simple-lights.js', 'slice/native-film-connection.js',
  'animated/viewfinder-assets/ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6.json',
  'native-actor-shaders/25384.json',
  'native-actor-shaders/25418.json',
  'native-actor-shaders/25428.json',
  'native-actor-shaders/25434.json',
  'native-actor-shaders/25444.json',
  'native-actor-shaders/25454.json',
  'native-actor-shaders/25460.json',
  'native-actor-shaders/25953.json',
  'native-actor-shaders/26424.json',
  'native-actor-shaders/26431.json',
  'native-actor-shaders/26637.json',
  'native-actor-shaders/26644.json',
  'native-actor-shaders/27725.json',
  'native-actor-shaders/27793.json',
  'native-actor-shaders/27805.json',
  'native-actor-shaders/27814.json',
  'native-actor-shaders/27821.json',
  'native-actor-shaders/27990.json',
  'native-actor-shaders/27991.json',
  'native-actor-shaders/manifest.json',
  'vehicle-animation-assets/sidewinder.json',
  // 2026-11-29 troubleshooting log tab, withdrawn the same day.
  'logging-panel.js', 'logging-panel.css',
  // 2026-12-14 removable-code audit: modules nothing loads (globals read by no page, frame, worker or host) and data read only for an always-hidden element.
  'match-ui-data.js', 'weapon-audio.js', 'mcc-results-geometry.js',
  'halo3-actor-programs.js', 'halo3-native-actor-inputs.js', 'halo3-actor-geometry.js', 'halo3-actor-palette.js',
  'vehicle-shader-source.js', 'vehicle-submission.js', 'vehicle-render-inputs.js', 'vehicle-instances.js',
  'slice/object-pass-replay.js', 'slice/frame-pixel-beacon.mjs', 'slice/retained-traversal.js',
  'slice/lighting-frame-identity.js', 'slice/recorded-scoreboard-emblems.js',
  // 2026-12-14 audit group B, browser projected shadows: the WebGL caster / volume / receiver passes, drawn only by the removed browser renderer path.
  'halo3-shadow-caster-pass.js', 'halo3-projected-shadows.js', 'halo3-shadow-receiver-pass.js', 'halo3-shadow-volume-pass.js', 'halo3-shadow-receiver.js', 'halo3-caster-vertices.js', 'slice/native-shadow-casters.js',
  // 2026-12-14: Cyberdyne / Sidewinder vehicle meshes and textures, read only by the removed vehicle-instances.js.
  ...require('./retired-vehicle-assets.json'),
];
module.exports = {retiredWebAssets};
