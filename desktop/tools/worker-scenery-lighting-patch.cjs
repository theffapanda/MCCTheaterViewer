'use strict';

// Forward the host's per-placement scenery identity (MapMetadata.cs sceneryLighting:
// object id, light airprobe and model flags) from the map manifest into replay.map.
// slice/environment.js joins scenery placements to their baked SceneryLightProbes
// with it (halo3.dll 1803426dc). The worker generator is not in this checkout.
function patchWorkerSceneryLighting(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  const source = input.replaceAll('\r\n', '\n');
  const from = 'deadCamera: manifest.map.deadCamera ?? null },';
  const to = 'deadCamera: manifest.map.deadCamera ?? null, sceneryLighting: manifest.map.sceneryLighting ?? null },';
  if (source.includes(to)) return input;
  const first = source.indexOf(from);
  if (first < 0 || source.indexOf(from, first + from.length) >= 0)
    throw Error('Film worker replay map no longer matches generated source');
  return (source.slice(0, first) + to + source.slice(first + from.length)).replaceAll('\n', eol);
}

module.exports = {patchWorkerSceneryLighting};
