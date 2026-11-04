// Diagnostic-only CPU/allocation profile for playback-matrix.mjs
// (--cdp-profile). Attaches to the viewer page via WebView2 remote debugging
// on 127.0.0.1:9231, waits for the first measured window (window.__pMeasuring),
// skips 3 s, profiles 20 s, then writes <base>.cpuprofile and a bounded
// <base>-cpu-summary.json (top self/inclusive functions, allocation sites).
// Optional fourth argument cpu-only uses 1 ms CPU samples and no heap sampler.
import fs from 'node:fs';
const base = process.argv[2]; if (!base) throw Error('usage: cdp-profile.mjs <output-base>');
const seconds = Number(process.argv[3] || 20);
const cpuOnly = process.argv[4] === 'cpu-only';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let page;
for (let i = 0; i < 300 && !page; i++) { try { page = (await (await fetch('http://127.0.0.1:9231/json')).json()).find(p => p.type === 'page' && p.url.includes('mcc-theater.local/')); } catch {} if (!page) await sleep(1000); }
if (!page) { console.error('CDP target unavailable'); process.exit(0); }
const ws = new WebSocket(page.webSocketDebuggerUrl), pending = new Map(); let id = 0;
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
ws.onmessage = event => { const m = JSON.parse(event.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result); } };
const call = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, {resolve, reject}); ws.send(JSON.stringify({id, method, params})); });
let measuring = null;
for (let i = 0; i < 900 && !measuring; i++) {
  try { const r = await call('Runtime.evaluate', {expression: 'window.__pMeasuring||null', returnByValue: true}); measuring = r.result?.value; } catch {}
  if (!measuring) await sleep(500);
}
if (!measuring) { console.error('No measured window observed'); ws.close(); process.exit(0); }
await sleep(3000);
await call('Profiler.enable'); await call('Profiler.setSamplingInterval', {interval: cpuOnly ? 1000 : 200}); await call('Profiler.start');
if (!cpuOnly) await call('HeapProfiler.startSampling', {samplingInterval: 262144, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true});
await sleep(seconds * 1000);
const profile = (await call('Profiler.stop')).profile, alloc = cpuOnly ? null : (await call('HeapProfiler.stopSampling')).profile;
await call('Profiler.disable'); ws.close();
fs.writeFileSync(base + '.cpuprofile', JSON.stringify(profile));
const key = f => (f.functionName || '(anonymous)') + ' ' + (f.url || '').split('/').pop() + ':' + (f.lineNumber + 1) + ':' + (f.columnNumber + 1);
const nodes = new Map(profile.nodes.map(n => [n.id, n])), parents = new Map(), self = new Map(), inclusive = new Map(), byFile = new Map();
for (const n of profile.nodes) for (const c of n.children || []) parents.set(c, n.id);
for (let i = 0; i < profile.samples.length; i++) {
  let nid = profile.samples[i]; const ms = (profile.timeDeltas[i] || 0) / 1000, own = nodes.get(nid).callFrame;
  self.set(key(own), (self.get(key(own)) || 0) + ms);
  const file = (own.url || own.functionName || '?').split('/').pop() || own.functionName; byFile.set(file, (byFile.get(file) || 0) + ms);
  const visited = new Set();
  while (nid) { const k = key(nodes.get(nid).callFrame); if (!visited.has(k)) { visited.add(k); inclusive.set(k, (inclusive.get(k) || 0) + ms); } nid = parents.get(nid); }
}
const sizes = new Map(); if (alloc) (function visit(n) { const k = key(n.callFrame); sizes.set(k, (sizes.get(k) || 0) + n.selfSize); for (const c of n.children || []) visit(c); })(alloc.head);
const r = v => Math.round(v * 10) / 10;
fs.writeFileSync(base + '-cpu-summary.json', JSON.stringify({window: measuring, cpuOnly, samplingIntervalUs: cpuOnly ? 1000 : 200, durationMs: (profile.endTime - profile.startTime) / 1000,
  selfMsByFile: [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => [k, r(v)]),
  selfMs: [...self].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => [k, r(v)]),
  inclusiveMs: [...inclusive].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => [k, r(v)]),
  allocationSampledMiB: cpuOnly ? null : r([...sizes.values()].reduce((a, b) => a + b, 0) / 1048576),
  allocationTopMiB: [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => [k, Math.round(v / 1048576 * 100) / 100])}, null, 1));
console.log('profiled', measuring);
