'use strict';
// MapGrouping opaque-order plan must not run its O(n^2) rebuild every frame
// when only animated machine part bounds change (Cyberdyne fans/doors replace
// LocalScene.partBounds entries each frame via native-machine-scene.js).
//
// installIncrementalGrouping(MapGrouping, opaque) is the exact candidate that
// the local-scene.js implementation applies. If local-scene.js already provides
// MapGrouping.prototype.update, the test exercises that shipped code instead.
//
// Checks: randomized equivalence (ordered part identity + dependency count)
// between a fresh full build and the incremental path over many bound
// mutations, structural changes falling back to a full build, and timing.
const assert = require('node:assert/strict');
const path = require('node:path');

function installIncrementalGrouping(MapGrouping, opaque) {
  const fields = ['start', 'count', 'material', 'lightAtlas', 'reflectionCube', 'singleProbe'];
  const P = MapGrouping.prototype;
  MapGrouping.nodeBounds = function (n, padding) {
    const r = n.row;
    n.valid = r.center.every(Number.isFinite) && r.radius.every(v => Number.isFinite(v) && v >= 0);
    n.low = r.center.map((v, i) => v - r.radius[i] - padding); n.high = r.center.map((v, i) => v + r.radius[i] + padding);
  };
  MapGrouping.separated = (a, b) => a.valid && b.valid && (a.high[0] < b.low[0] || b.high[0] < a.low[0] || a.high[1] < b.low[1] || b.high[1] < a.low[1] || a.high[2] < b.low[2] || b.high[2] < a.low[2]);
  MapGrouping.sort = function (nodes, groups, rows) {
    for (const n of nodes) { n.degree = 0; n.done = false; }
    let dependencies = 0;
    for (const n of nodes) for (const j of n.edges) { nodes[j].degree++; dependencies++; }
    const ready = Array.from({length: groups}, () => []), ordered = []; for (const n of nodes) if (!n.degree) ready[n.group].push(n);
    let left = nodes.length;
    while (left) {
      let group = -1, first = Infinity; for (let i = 0; i < ready.length; i++) if (ready[i].length && ready[i][0].index < first) { first = ready[i][0].index; group = i; }
      if (group < 0) throw Error('Invalid opaque submission dependency graph');
      const queue = ready[group]; for (let q = 0; q < queue.length; q++) { const n = queue[q]; ordered.push(n.row.part); n.done = true; left--; for (const next of n.edges) { const target = nodes[next]; if (--target.degree === 0) ready[target.group].push(target); } } queue.length = 0;
    }
    for (const r of rows) if (!r.opaque) ordered.push(r.part);
    return {ordered, dependencies};
  };
  P.order = function (owner, parts, bounds, materials, camera, universe = parts) {
    if (!camera.perspective || camera.nativeViewProjection || !(camera.near >= .025 && camera.far > camera.near && camera.far <= 500) || !(camera.fov > 0 && camera.fov <= 2.5)) return parts;
    const padding = .25 + 16 * camera.far * camera.far / camera.near * Math.pow(2, -23);
    let plan = this.plans.get(owner);
    if (!plan || plan.padding !== padding || !this.matches(plan, universe, bounds, materials)) {
      const started = performance.now();
      // Animated machine parts replace only their bounds. Re-test only their
      // pairs; the dependency graph and order equal a full rebuild.
      const updated = plan && plan.padding === padding ? this.update(plan, universe, bounds, materials) : null;
      if (updated) { plan = updated; this.stats.updates = (this.stats.updates || 0) + 1; }
      else { plan = this.build(universe, bounds, materials, padding); this.plans.set(owner, plan); this.stats.builds++; }
      this.stats.parts = parts.length; this.stats.dependencies = plan.dependencies; this.stats.buildMs += performance.now() - started;
    } else this.stats.hits++;
    if (parts === universe) return plan.ordered;
    if (plan.subset?.length === parts.length && parts.every((p, i) => p === plan.subset[i])) return plan.filtered;
    const sourceIndex = plan.sourceIndex ??= new Map(universe.map((p, i) => [p, i])); let last = -1;
    for (const p of parts) { const index = sourceIndex.get(p); if (index === undefined || index <= last) return parts; last = index; }
    const active = new Set(parts); plan.subset = parts.slice(); plan.filtered = plan.ordered.filter(p => active.has(p)); return plan.filtered;
  };
  P.build = function (parts, bounds, materials, padding) {
    const rows = parts.map(part => { const box = bounds.get(part); return {part, box, values: fields.map(k => part[k]), opaque: opaque(part, materials), center: [0, 1, 2].map(k => box?.center?.[k]), radius: [0, 1, 2].map(k => box?.radius?.[k])}; });
    const nodes = [], nodeOfRow = new Int32Array(rows.length).fill(-1);
    for (let i = 0; i < rows.length; i++) if (rows[i].opaque) { nodeOfRow[i] = nodes.length; nodes.push({row: rows[i], index: nodes.length, edges: [], degree: 0, done: false}); }
    const tree = new Map(); let groups = 0;
    for (const n of nodes) {
      let t = tree; for (const key of ['material', 'lightAtlas', 'reflectionCube', 'singleProbe']) { const value = n.row.part[key]; if (!t.has(value)) t.set(value, new Map()); t = t.get(value); }
      if (!t.has('group')) t.set('group', groups++); n.group = t.get('group');
      MapGrouping.nodeBounds(n, padding);
    }
    // A DAG records source order for every touching/overlapping pair. Unknown
    // bounds act as barriers; they are never treated as safe to reorder.
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (!MapGrouping.separated(nodes[i], nodes[j])) nodes[i].edges.push(j);
    const {ordered, dependencies} = MapGrouping.sort(nodes, groups, rows);
    return {padding, rows, nodes, nodeOfRow, groups, ordered, dependencies, sourceIndex: new Map(parts.map((p, i) => [p, i]))};
  };
  P.update = function (plan, parts, bounds, materials) {
    if (!plan.nodes || plan.rows.length !== parts.length) return null;
    const changed = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], r = plan.rows[i];
      if (r.part !== p || r.opaque !== opaque(p, materials)) return null;
      for (let k = 0; k < fields.length; k++) if (r.values[k] !== p[fields[k]]) return null;
      const b = bounds.get(p); let moved = r.box !== b;
      for (let k = 0; k < 3 && !moved; k++) moved = !Object.is(r.center[k], b?.center?.[k]) || !Object.is(r.radius[k], b?.radius?.[k]);
      if (moved) changed.push(i);
    }
    const nodes = plan.nodes, flag = new Uint8Array(nodes.length), moved = [];
    for (const i of changed) {
      const r = plan.rows[i], b = bounds.get(r.part); r.box = b; r.center = [0, 1, 2].map(k => b?.center?.[k]); r.radius = [0, 1, 2].map(k => b?.radius?.[k]);
      const index = plan.nodeOfRow[i]; if (index >= 0) { MapGrouping.nodeBounds(nodes[index], plan.padding); flag[index] = 1; moved.push(index); }
    }
    if (!moved.length) return plan;
    if (moved.length * 8 > nodes.length) return null;
    // Rotating machines usually keep the same overlap relation. If every moved
    // node overlaps exactly the nodes it overlapped when the graph was last
    // rewritten, the DAG (and therefore the order and its subset cache) is unchanged.
    const overlaps = moved.map(m => { const list = []; for (let j = 0; j < nodes.length; j++) if (j !== m && !MapGrouping.separated(nodes[m], nodes[j])) list.push(j); return list; });
    if (moved.every((m, k) => { const old = nodes[m].overlaps; return old && old.length === overlaps[k].length && old.every((v, i) => v === overlaps[k][i]); })) { this.stats.relationUnchanged = (this.stats.relationUnchanged || 0) + 1; return plan; }
    plan.subset = null; plan.filtered = null;
    // Cached relations of nodes not moved now may be stale after this rewrite.
    for (const n of plan.overlapCached ?? []) n.overlaps = null;
    plan.overlapCached = moved.map((m, k) => { nodes[m].overlaps = overlaps[k]; return nodes[m]; });
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (flag[i]) { n.edges = []; for (let j = i + 1; j < nodes.length; j++) if (!MapGrouping.separated(n, nodes[j])) n.edges.push(j); continue; }
      let edges = n.edges; if (edges.some(j => flag[j])) edges = edges.filter(j => !flag[j]);
      let added = false; for (const m of moved) if (m > i && !MapGrouping.separated(n, nodes[m])) { if (edges === n.edges) edges = edges.slice(); edges.push(m); added = true; }
      if (added) edges.sort((a, b) => a - b);
      n.edges = edges;
    }
    const {ordered, dependencies} = MapGrouping.sort(nodes, plan.groups, plan.rows);
    plan.ordered = ordered; plan.dependencies = dependencies;
    return plan;
  };
  return MapGrouping;
}
module.exports = {installIncrementalGrouping};

if (require.main === module) {
  globalThis.window = globalThis;
  const shipped = require(path.join(__dirname, '../web/local-scene.js'));
  delete require.cache[require.resolve(path.join(__dirname, '../web/local-scene.js'))];
  const reference = require(path.join(__dirname, '../web/local-scene.js')); // independent class copy for full-build reference
  const {opaque} = shipped;
  const shippedIncremental = typeof shipped.MapGrouping.prototype.update === 'function' && !process.argv.includes('--candidate');
  const Candidate = shippedIncremental ? shipped.MapGrouping : installIncrementalGrouping(class extends reference.MapGrouping {}, opaque);
  // Full-build reference: a pristine class whose plans are always rebuilt.
  delete require.cache[require.resolve(path.join(__dirname, '../web/local-scene.js'))];
  const Full = require(path.join(__dirname, '../web/local-scene.js')).MapGrouping;
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
  const camera = {perspective: true, near: .025, far: 180, fov: 1.2};
  function scene(n) {
    const materials = Array.from({length: 40}, (_, i) => ({alphaMode: i % 9 === 0 ? 'blend' : i % 13 === 0 ? 'additive' : 'opaque'}));
    const parts = Array.from({length: n}, (_, i) => ({start: i * 3, count: 3, material: Math.floor(rnd() * 40), lightAtlas: Math.floor(rnd() * 4), reflectionCube: Math.floor(rnd() * 3), singleProbe: rnd() < .1 ? 1 : null}));
    const bounds = new Map(parts.map(p => [p, {center: [rnd() * 200, rnd() * 200, rnd() * 40], radius: [rnd() * 6, rnd() * 6, rnd() * 3]}]));
    if (n > 10) bounds.set(parts[3], {center: [NaN, 0, 0], radius: [1, 1, 1]}); // unknown bounds barrier
    return {materials, parts, bounds};
  }
  const fullOrder = s => new Full().order({}, s.parts, s.bounds, s.materials, camera, s.parts);
  let cases = 0;
  for (const n of [5, 40, 300, 1200]) {
    const s = scene(n), owner = {}, g = new Candidate(); globalThis.__pGroupings = (globalThis.__pGroupings || []).concat(g);
    assert.deepEqual(g.order(owner, s.parts, s.bounds, s.materials, camera, s.parts), fullOrder(s));
    for (let step = 0; step < 150; step++) {
      // move 1-6 parts (new objects, like native-machine-scene.js), occasionally mutate in place
      const k = 1 + Math.floor(rnd() * 6);
      for (let m = 0; m < k; m++) {
        // mix: a fixed animated set with tiny jitter (relation usually unchanged) and random large jumps
        const fixed = rnd() < .6, p = fixed ? s.parts[(m * 7 + 10) % n] : s.parts[Math.floor(rnd() * n)], old = s.bounds.get(p), dx = (rnd() - .5) * (fixed && rnd() < .8 ? .2 : 30);
        if (rnd() < .2) old.center[0] += dx; else s.bounds.set(p, {center: [old.center[0] + dx, old.center[1] + (rnd() - .5) * 30, old.center[2]], radius: [rnd() * 6, rnd() * 6, rnd() * 3]});
      }
      const got = g.order(owner, s.parts, s.bounds, s.materials, camera, s.parts), want = fullOrder(s);
      assert.equal(got.length, want.length); assert.ok(got.every((p, i) => p === want[i]), `order differs n=${n} step=${step}`);
      // culled subset path also matches
      const subset = s.parts.filter((p, i) => i % 3 !== 0);
      const gs = g.order(owner, subset, s.bounds, s.materials, camera, s.parts), ws = new Full().order({}, subset, s.bounds, s.materials, camera, s.parts);
      assert.ok(gs.length === ws.length && gs.every((p, i) => p === ws[i]), 'subset order differs');
      cases++;
    }
    // structural change -> full build fallback
    s.parts[1].material = (s.parts[1].material + 1) % 40;
    const before = g.stats.builds; const got = g.order(owner, s.parts, s.bounds, s.materials, camera, s.parts);
    assert.ok(got.every((p, i) => p === fullOrder(s)[i])); assert.equal(g.stats.builds, before + 1, 'structural change must rebuild');
  }
  // Stale-cache scenario: A moves (cached), B moves away (rewrite), A moves back
  // into B: the skip must not reuse A's stale relation.
  {
    const materials = [{alphaMode: 'opaque'}, {alphaMode: 'opaque'}];
    const parts = Array.from({length: 24}, (_, i) => ({start: i, count: 1, material: i % 2, lightAtlas: 0, reflectionCube: 0, singleProbe: null}));
    const bounds = new Map(parts.map((p, i) => [p, {center: [i * 10, 0, 0], radius: [1, 1, 1]}]));
    const s = {materials, parts, bounds}, owner = {}, g = new Candidate(), A = parts[0], B = parts[1];
    const step = (p, x) => { bounds.set(p, {center: [x, 0, 0], radius: [1, 1, 1]}); const got = g.order(owner, parts, bounds, materials, camera, parts), want = fullOrder(s); assert.ok(got.every((q, i) => q === want[i]), 'stale cache order differs'); };
    g.order(owner, parts, bounds, materials, camera, parts);
    step(A, 9); step(A, 9.01); step(B, 300); step(A, 299.5); step(A, 299.6); step(B, 10); step(A, 9.5); step(A, 9.6);
    cases += 8;
  }  // timing at Cyberdyne scale (2330 parts, 8 animated parts per frame)
  const s = scene(2330), owner = {}, g = new Candidate(), full = new Full();
  g.order(owner, s.parts, s.bounds, s.materials, camera, s.parts);
  const animated = s.parts.slice(100, 108); let tInc = 0, tFull = 0;
  for (let f = 0; f < 30; f++) {
    for (const p of animated) { const b = s.bounds.get(p); s.bounds.set(p, {center: [b.center[0] + .01, b.center[1], b.center[2]], radius: b.radius.slice()}); }
    let t = performance.now(); g.order(owner, s.parts, s.bounds, s.materials, camera, s.parts); tInc += performance.now() - t;
    t = performance.now(); full.order({}, s.parts, s.bounds, s.materials, camera, s.parts); tFull += performance.now() - t;
  }
  console.log(JSON.stringify({ok: true, shippedIncremental, randomizedCases: cases, relationUnchangedSkips: globalThis.__pGroupings.reduce((a, x) => a + (x.stats.relationUnchanged || 0), 0), incrementalUpdates: globalThis.__pGroupings.reduce((a, x) => a + (x.stats.updates || 0), 0), cyberdyneScale: {parts: 2330, animatedPerFrame: 8, fullRebuildMsPerFrame: +(tFull / 30).toFixed(2), incrementalMsPerFrame: +(tInc / 30).toFixed(2), updates: g.stats.updates, builds: g.stats.builds}}));
}
