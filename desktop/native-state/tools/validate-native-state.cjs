'use strict';
// A0 gate for a native state recording (made by MCCTheaterCapture/native-state-recorder; a dev check, never
// packaged): structural checks, and (with --film) agreement between the engine's object positions and the
// film's own replicated positions at the replicated ticks.
// The tick offset between film clock and native game ticks, and whether film gamestate datums
// name engine object datums, are MEASURED here and reported; nothing is assumed.
// Usage: node validate-native-state.cjs --state <dir> [--film <film.mov>] [--json <report.json>]
const fs = require('node:fs'), path = require('node:path');
const { openNativeState, nodeMatrix } = require('./native-state-stream.cjs');

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, all) => (value.startsWith('--') ? pairs.concat([[value.slice(2), all[i + 1]]]) : pairs), []));
if (!args.state) { console.error('Usage: node validate-native-state.cjs --state <dir> [--film <film.mov>] [--json <report.json>]'); process.exit(2); }
const quantile = (values, q) => { if (!values.length) return null; const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]; };
const length = v => Math.hypot(v[0], v[1], v[2]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const ARRAY_KEYS = ['effects', 'effectEvents', 'effectLocations', 'effectGeometrySamples', 'screenEffects', 'lights', 'particleSystems', 'particleLocations', 'particleEmitters', 'particles'];

// Per tick, only what the film comparison reads: player slot -> unit datum, object positions by datum.
const compactRecord = r => {
  const objects = (r.objects || []).map(o => [o.datum >>> 0, o.position]).sort((a, b) => a[0] - b[0]);
  return { players: new Map((r.players || []).map(p => [p.index, p.unitDatum >>> 0])), datums: Uint32Array.from(objects, o => o[0]), positions: Float32Array.from(objects.flatMap(o => o[1])) };
};
const positionOf = (t, datum) => {
  for (let lo = 0, hi = t.datums.length - 1; lo <= hi;) {
    const mid = (lo + hi) >> 1, d = t.datums[mid];
    if (d === datum) return [t.positions[mid * 3], t.positions[mid * 3 + 1], t.positions[mid * 3 + 2]];
    if (d < datum) lo = mid + 1; else hi = mid - 1;
  }
  return null;
};

(async () => {
  const stream = openNativeState(args.state);
  const report = { state: path.resolve(args.state), records: stream.records, bytes: stream.index.bytes, wallSeconds: stream.index.wallSeconds, tickHook: stream.index.tickHook ?? null, arrays: stream.index.arrays ?? null, diagnostics: stream.index.diagnostics };
  const ticks = stream.index.entries.map(e => e[0]);
  // Coverage: tick records must move forward one game tick at a time.
  let gaps = 0, nonIncreasing = 0;
  for (let i = 1; i < ticks.length; i++) { if (ticks[i] <= ticks[i - 1]) nonIncreasing++; else if (ticks[i] !== ticks[i - 1] + 1) gaps++; }
  const unique = new Set(ticks), first = ticks.reduce((a, t) => Math.min(a, t), Infinity), last = ticks.reduce((a, t) => Math.max(a, t), -Infinity);
  report.ticks = { first: ticks.length ? first : null, last: ticks.length ? last : null, unique: unique.size, missing: ticks.length ? last - first + 1 - unique.size : 0, nonIncreasing, gaps,
    filmCursorMinusGameTicks: quantile(stream.index.entries.map(e => e[1] - e[0]), .5) };
  if (stream.frames) report.frames = { records: stream.frames.length, ticksWithFrame: new Set(stream.frames.map(f => f[0])).size };
  report.speed = { filmSeconds: unique.size / 60, realTimeFactor: stream.index.wallSeconds > 0 ? (unique.size / 60) / stream.index.wallSeconds : null, bytesPerFilmMinute: unique.size ? stream.index.bytes / (unique.size / 3600) : null };
  // Structure: every node matrix must be a finite, orthonormal basis with positive scale.
  const step = Math.max(1, Math.floor(stream.records / 200));
  const isOrthonormal = m => [m.scale, ...m.forward, ...m.left, ...m.up, ...m.position].every(Number.isFinite) && m.scale > 0 &&
    [m.forward, m.left, m.up].every(v => Math.abs(length(v) - 1) < 1e-3) && Math.abs(dot(m.forward, m.left)) < 1e-3 && Math.abs(dot(m.forward, m.up)) < 1e-3 && Math.abs(dot(m.left, m.up)) < 1e-3;
  let matrices = 0, orthonormal = 0, cameras = 0, firstPersonRecords = 0, firstPersonModels = 0, firstPersonRootsOrthonormal = 0, unitAimUnit = 0, unitRows = 0;
  const objectsPerRecord = [], unitsPerRecord = [], weaponsPerRecord = [], sectionSets = new Map(), types = new Map(), occupancy = {};
  const tally = (name, rows) => { const o = occupancy[name] ??= { records: 0, empty: 0, maxRows: 0 }; o.records++; if (!rows) o.empty++; o.maxRows = Math.max(o.maxRows, rows); };
  // One ordered pass (v2 decodes each chunk once this way): every record feeds the compact table for
  // the film comparison; every step-th record gets the structural checks.
  const table = new Map();
  for (let i = 0; i < stream.records; i += args.film ? 1 : step) {
    const r = stream.readAt(i);
    if (args.film) table.set(ticks[i], compactRecord(r));
    if (i % step) continue;
    const set = r.sections.join(',');
    sectionSets.set(set, (sectionSets.get(set) || 0) + 1);
    if (r.camera) cameras++;
    objectsPerRecord.push(r.objects?.length ?? 0);
    unitsPerRecord.push(r.units?.length ?? 0);
    weaponsPerRecord.push(r.weapons?.length ?? 0);
    for (const o of r.objects || []) {
      types.set(o.headerType, (types.get(o.headerType) || 0) + 1);
      for (let k = 0; k < o.nodes.length / 13; k++) { matrices++; if (isOrthonormal(nodeMatrix(o, k))) orthonormal++; }
    }
    // A traced aim field must hold a unit vector for every live unit that has one.
    for (const u of r.units || []) { unitRows++; if (u.aim && Math.abs(length(u.aim) - 1) < 1e-3) unitAimUnit++; }
    if (r.firstPerson?.models.length) {
      firstPersonRecords++;
      for (const model of r.firstPerson.models) { firstPersonModels++; if (isOrthonormal(nodeMatrix(model, 0))) firstPersonRootsOrthonormal++; }
    }
    for (const key of ARRAY_KEYS) if (r[key]) tally(key, r[key].length);
    for (const [name, array] of Object.entries(r.namedArrays || {})) tally(name, array.rows.length);
  }
  const range = values => ({ min: Math.min(...values), median: quantile(values, .5), max: Math.max(...values) });
  report.structure = { sampledRecords: objectsPerRecord.length, sectionSets: Object.fromEntries(sectionSets), objectsPerRecord: range(objectsPerRecord), unitsPerRecord: range(unitsPerRecord), weaponsPerRecord: range(weaponsPerRecord),
    objectHeaderTypes: Object.fromEntries([...types].sort((a, b) => a[0] - b[0])), nodeMatrices: matrices, orthonormalNodeMatrices: orthonormal, cameraRecords: cameras,
    unitRows, unitRowsWithUnitAim: unitAimUnit, firstPersonRecords, firstPersonModels, firstPersonRootsOrthonormal, arrayOccupancy: occupancy };
  if (args.film) {
    const { decodeFilm } = require(path.join(__dirname, '..', '..', 'tools', 'film-harness.cjs'));
    const decoded = await decodeFilm(path.resolve(args.film));
    if (!decoded.replay) throw Error('Film decode failed: ' + decoded.error);
    report.film = { sha256: decoded.filmSha256, map: decoded.mapId, matchesStream: decoded.filmSha256 === stream.index.filmSha256 };
    // A tick can carry several queued updates for one object; the engine state at the end of that
    // tick follows the last one applied (highest queue order), so compare only that row.
    const lastRow = new Map();
    for (const t of decoded.replay.tracks) for (const p of t.positions) {
      if (p[7]) continue;
      const key = t.datum + ':' + p[0], prior = lastRow.get(key);
      if (!prior || p[1] >= prior.order) lastRow.set(key, { datum: parseInt(t.datum, 16) >>> 0, slot: t.slot, clock: p[0], order: p[1], update: p[2], position: [p[3], p[4], p[5]] });
    }
    const samples = [...lastRow.values()];
    // The film's gamestate datums are a network index space, not engine object datums (the first
    // spike found no datum in common at any offset). Player-owned units are associated through the
    // player slot instead: native players[slot].unitDatum names the engine object.
    const engineObject = (t, s) => Number.isInteger(s.slot) && s.slot >= 0
      ? { position: t.players.has(s.slot) ? positionOf(t, t.players.get(s.slot)) : null, via: 'player-slot' }
      : { position: positionOf(t, s.datum), via: 'datum' };
    // Measure the clock alignment: the offset (native game ticks - film key) with the smallest median
    // error between the replicated position and the associated engine object's position.
    const measure = (offset, key, subset) => {
      const errors = [];let missingTick = 0, missingObject = 0;const via = {};
      for (const s of subset) {
        const t = table.get(s[key] + offset);
        if (!t) { missingTick++; continue; }
        const match = engineObject(t, s), p = match.position;
        if (!p) { missingObject++; continue; }
        via[match.via] = (via[match.via] || 0) + 1;
        errors.push(Math.hypot(p[0] - s.position[0], p[1] - s.position[1], p[2] - s.position[2]));
      }
      return { offset, key, compared: errors.length, via, missingTick, missingObject, median: quantile(errors, .5), p95: quantile(errors, .95), max: errors.length ? Math.max(...errors) : null };
    };
    // Only samples inside the exported tick range can be compared.
    const inRange = samples.filter(s => s.clock >= first - 40 && s.clock <= last + 40);
    const sample = inRange.filter((_, i) => i % Math.max(1, Math.floor(inRange.length / 400)) === 0);
    const candidates = [];
    for (const key of ['clock', 'update']) for (let offset = -40; offset <= 40; offset++) candidates.push(measure(offset, key, sample));
    const usable = candidates.filter(c => c.compared > 0).sort((a, b) => a.median - b.median);
    report.alignment = { replicatedSamples: samples.length, samplesInStreamRange: inRange.length, candidates: usable.slice(0, 5) };
    if (usable[0]) report.agreement = measure(usable[0].offset, usable[0].key, inRange);
  }
  const text = JSON.stringify(report, null, 1);
  if (args.json) fs.writeFileSync(args.json, text);
  console.log(text);
  stream.close();
})().catch(error => { console.error(error); process.exit(1); });
