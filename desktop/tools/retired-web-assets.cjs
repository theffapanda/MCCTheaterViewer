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
];
module.exports = {retiredWebAssets};
