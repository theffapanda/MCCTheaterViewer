'use strict';

// Read-only per-map package coverage matrix for the fidelity backlog. A cell
// records packaged index presence, including validated Spartan shared-source
// routes. It never establishes playback wiring or native parity. Native pose
// captures are film-specific: a map cell is not coverage of every film on it.
const path = require('node:path');
const {openArchive} = require('./asset-archive.cjs');
const archive = openArchive(path.resolve(__dirname, '../generated/assets.zip'));
async function report() { try {
  const read = name => JSON.parse(archive.read(name).toString('utf8'));
  const keysOf = (file, field = 'maps') => archive.entries.has(file) ? new Set(Object.keys(read(file)[field] || {})) : new Set();
  const filmEntries = file => archive.entries.has(file) ? read(file).entries || [] : [];
  const names = new Map();
  for (const [hash, map] of Object.entries(read('animated/map-weapons.json').maps)) names.set(hash, map.name || map.scenario || hash.slice(0, 12));
  for (const file of ['slice/assets/shield-index.json', 'audio/index.json', 'slice/assets/native-shot-effects-index.json']) {
    for (const [hash, entry] of Object.entries(read(file).maps || {})) if (entry?.name && !names.has(hash)) names.set(hash, entry.name);
  }
  const armorMesh = read('slice/assets/armor-mesh-index.json');
  // Follow preview.js's direct-source preference and shared-source fallback,
  // then run the same packaged resolver rather than counting route keys alone.
  const {resolveSpartanArmorMapSource} = await import('data:text/javascript;base64,' + archive.read('slice/armor-spartan-map-source.js').toString('base64'));
  const armorSources = new Map(), spartanEvidence = {body: {direct: [], routed: []}, gear: {direct: [], routed: []}, invalid: []};
  const armorSource = file => {
    const asset = path.posix.join('slice/assets', file);
    if (!archive.entries.has(asset)) throw Error('Missing packaged source: ' + asset);
    if (!armorSources.has(asset)) armorSources.set(asset, read(asset));
    return armorSources.get(asset);
  };
  function spartanCoverage(field, part) {
    const direct = armorMesh[field] || {}, routes = armorMesh.spartanRoutes || {}, valid = new Set();
    for (const hash of new Set([...Object.keys(direct), ...Object.keys(routes)])) {
      try {
        const route = routes[hash], own = direct[hash], file = own ?? direct[route?.sharedGeometrySourceMapHash];
        if (!file) throw Error('No indexed ' + part + ' geometry source');
        let source = armorSource(file);
        if (!own) source = resolveSpartanArmorMapSource(hash, route, source, part);
        if (source.sourceMapHash !== hash || source.schema !== 'halo3-armor-meshes/v1' ||
            (source.characterModel ?? 0) !== 0 || !source.meshes?.some(Boolean)) throw Error('Invalid Spartan ' + part + ' geometry');
        valid.add(hash); spartanEvidence[part][own ? 'direct' : 'routed'].push(hash);
      } catch (error) { spartanEvidence.invalid.push({mapSha256: hash, part, reason: error.message}); }
    }
    return valid;
  }
  const nativePoses = filmEntries('slice/assets/native-pose-index.json');
  const nativeFrameStream = filmEntries('slice/assets/native-animation-frame-stream-index.json');
  const filmCoverage = Object.fromEntries(Object.entries({nativePoses, nativeFrameStream}).map(([kind, entries]) => [kind, {
    scope: 'Indexed capture for these exact film/map identities only; not all films on these maps or matched image parity.',
    films: new Set(entries.map(entry => entry.filmSha256)).size,
    maps: new Set(entries.map(entry => entry.mapSha256)).size,
    entries,
  }]));
  const columns = {
    spartanMesh: spartanCoverage('maps', 'body'),
    spartanGear: spartanCoverage('gearMaps', 'gear'),
    eliteMesh: new Set(Object.keys(armorMesh.eliteMaps || {})),
    eliteModel: keysOf('slice/assets/elite-model-index.json'),
    armorColors: keysOf('slice/assets/armor-customization-index.json'),
    shotEffects: keysOf('slice/assets/native-shot-effects-index.json'),
    explosions: keysOf('slice/assets/projectile-particles-index.json'),
    lightVolumes: keysOf('slice/assets/projectile-light-volumes-index.json'),
    shields: keysOf('slice/assets/shield-index.json'),
    shieldCollapse: keysOf('slice/assets/shield-collapse-index.json'),
    vehicleSeats: keysOf('slice/assets/vehicle-seats-index.json'),
    interactions: keysOf('animated/interactions/index.json'),
    audio: keysOf('audio/index.json'),
    vehicleGroundAudio: keysOf('audio/vehicle-ground-index.json'),
    nativePoses: new Set(nativePoses.map(entry => entry.mapSha256)),
    nativeFrameStream: new Set(nativeFrameStream.map(entry => entry.mapSha256)),
  };
  const hashes = new Set(names.keys());
  for (const set of Object.values(columns)) for (const hash of set) hashes.add(hash);
  const rows = [...hashes].map(hash => ({map: names.get(hash) || hash.slice(0, 12), hash: hash.slice(0, 12),
    ...Object.fromEntries(Object.entries(columns).map(([key, set]) => [key, set.has(hash)]))}))
    .sort((a, b) => a.map.localeCompare(b.map));
  const totals = Object.fromEntries(Object.keys(columns).map(key => [key, rows.filter(row => row[key]).length]));
  if (process.argv.includes('--markdown')) {
    const keys = Object.keys(columns);
    console.log('| map | ' + keys.join(' | ') + ' |');
    console.log('|---|' + keys.map(() => ':-:').join('|') + '|');
    for (const row of rows) console.log('| ' + row.map + ' | ' + keys.map(key => row[key] ? '●' : '·').join(' | ') + ' |');
    console.log('| **maps with profile** | ' + keys.map(key => totals[key]).join(' | ') + ' |');
    console.log('\nSpartan body: ' + spartanEvidence.body.direct.length + ' direct + ' + spartanEvidence.body.routed.length + ' validated shared routes. Gear: ' + spartanEvidence.gear.direct.length + ' direct + ' + spartanEvidence.gear.routed.length + ' validated shared routes. Invalid routes: ' + spartanEvidence.invalid.length + '.');
    for (const [kind, coverage] of Object.entries(filmCoverage)) console.log('\n' + kind + ': ' + coverage.films + ' captured film(s) across ' + coverage.maps + ' map(s). Map cells cover only the indexed film identities, not every film on the map.');
    if (spartanEvidence.invalid.length) console.log('\nRejected Spartan routes: ' + JSON.stringify(spartanEvidence.invalid));
  } else {
    console.log(JSON.stringify({schema: 'halo3-fidelity-coverage-matrix/v1', scope: 'Packaged index presence with validated Spartan routes; not wiring or parity. Native capture columns are film-specific.', totals, spartanEvidence, filmCoverage, rows}, null, 2));
  }
} finally { archive.close(); } }
report().catch(error => { console.error(error); process.exitCode = 1; });
