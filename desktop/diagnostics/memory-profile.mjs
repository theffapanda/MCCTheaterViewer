// Diagnostic-only memory profile for playback-matrix.mjs (--cdp-memory).
// Attaches to the viewer page via WebView2 remote debugging on 127.0.0.1:9231,
// waits for the first measured window (window.__pMeasuring), then for <seconds>:
//   - samples the JS heap every 2 s (Runtime.getHeapUsage: the GC sawtooth);
//   - every <gc-every> s forces a full GC (HeapProfiler.collectGarbage) and
//     records the heap that survives it (retained), plus per-process private
//     bytes / GPU dedicated memory for the viewer's process tree;
//   - first <promoted> s: sampling heap profile that keeps objects freed by a
//     major GC but drops those freed by a scavenge, i.e. allocation sites whose
//     objects were promoted to the old generation (what drives the sawtooth);
//   - the rest: plain sampling heap profile, i.e. sites of objects allocated in
//     the window and still alive after the final GC (what a leak looks like).
// Writes <base>-memory.json. Forced GCs pause the page; never use this run for pacing.
//   node desktop/diagnostics/memory-profile.mjs <output-base> [seconds=240] [viewer-pid] [gc-every=30] [promoted=60]
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const [base, secondsArg, pidArg, gcEveryArg, promotedArg] = process.argv.slice(2);
if (!base) throw Error('usage: memory-profile.mjs <output-base> [seconds] [viewer-pid] [gc-every] [promoted]');
const seconds = Number(secondsArg || 240), viewerPid = Number(pidArg) || null, gcEvery = Number(gcEveryArg || 30), promotedSeconds = Math.min(Number(promotedArg || 60), seconds / 2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MiB = n => Math.round(n / 1048576 * 10) / 10;

// Viewer process tree: host exe, WebView2 browser/renderer/GPU/utility, native helpers.
function processTree() {
  if (!viewerPid) return null;
  try {
    const ps = `$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,PrivatePageCount,WorkingSetSize;$all | ConvertTo-Json -Compress`;
    const rows = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {encoding: 'utf8', maxBuffer: 64 << 20, timeout: 20000}));
    const children = new Map(); for (const r of rows) { if (!children.has(r.ParentProcessId)) children.set(r.ParentProcessId, []); children.get(r.ParentProcessId).push(r); }
    const out = [], visit = (pid, depth) => { for (const r of children.get(pid) || []) { if (depth > 6) continue; out.push(r); visit(r.ProcessId, depth + 1); } };
    const self = rows.find(r => r.ProcessId === viewerPid); if (self) out.push(self); visit(viewerPid, 0);
    const kind = r => { const t = /--type=([\w-]+)/.exec(r.CommandLine || '')?.[1]; if (t === 'utility') return 'utility:' + (/--utility-sub-type=([\w.]+)/.exec(r.CommandLine)?.[1] || '?'); return t || (/msedgewebview2/i.test(r.Name) ? 'browser' : r.Name.replace(/\.exe$/i, '')); };
    return out.map(r => ({pid: r.ProcessId, kind: kind(r), privateMiB: MiB(Number(r.PrivatePageCount) || 0), workingSetMiB: MiB(Number(r.WorkingSetSize) || 0)}));
  } catch (e) { return {error: String(e.message || e).slice(0, 200)}; }
}
function gpuDedicated(pids) {
  if (!Array.isArray(pids) || !pids.length) return null;
  try {
    const ps = `(Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples | Select-Object InstanceName,CookedValue | ConvertTo-Json -Compress`;
    const rows = [].concat(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {encoding: 'utf8', maxBuffer: 16 << 20, timeout: 30000}) || '[]'));
    const byPid = {}; for (const r of rows) { const pid = Number(/pid_(\d+)/.exec(r.InstanceName)?.[1]); if (pids.includes(pid)) byPid[pid] = MiB((byPid[pid] || 0) * 1048576 + r.CookedValue); }
    return byPid;
  } catch (e) { return {error: String(e.message || e).slice(0, 200)}; }
}

// Self-test only (test-memory-profile-tool.mjs): MEMORY_PROFILE_PORT / MEMORY_PROFILE_TARGET=node attach to a Node inspector.
const port = Number(process.env.MEMORY_PROFILE_PORT || 9231), nodeTarget = process.env.MEMORY_PROFILE_TARGET === 'node';
let page;
for (let i = 0; i < 300 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => nodeTarget ? p.type === 'node' : p.type === 'page' && p.url.includes('mcc-theater.local/')); } catch {} if (!page) await sleep(1000); }
if (!page) { console.error('CDP target unavailable'); process.exit(0); }
const ws = new WebSocket(page.webSocketDebuggerUrl), pending = new Map(); let id = 0;
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
ws.onmessage = event => { const m = JSON.parse(event.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result); } };
const call = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, {resolve, reject}); ws.send(JSON.stringify({id, method, params})); });
const evaluate = async expression => { try { return (await call('Runtime.evaluate', {expression, returnByValue: true})).result?.value ?? null; } catch { return null; } };
let measuring = null;
for (let i = 0; i < 900 && !measuring; i++) { measuring = await evaluate('window.__pMeasuring||null'); if (!measuring) await sleep(500); }
if (!measuring) { console.error('No measured window observed'); ws.close(); process.exit(0); }
await sleep(3000);

// Small bounded page-side counters; read only at GC points.
const pageStats = `(()=>{const f=document.querySelector('iframe.animated-beta-frame')?.contentWindow,s=f?.slicePreview,ph=s?.physics;
 return {clock:window.HaloTransport?.clock??null,playing:!!window.HaloTransport?.playing,presented:s?.state?.clock??null,drawCalls:s?.state?.drawCalls??null,
  preparedLives:ph?.preparedLives??null,lifeCache:ph?.lifeCache??null,memory:s?.memoryStats?.()??null};})()`;
const t0 = Date.now(), at = () => Math.round((Date.now() - t0) / 100) / 10;
const heap = [], retained = [], processes = [], errors = [];
const usage = async () => { const u = await call('Runtime.getHeapUsage'); return {usedMiB: MiB(u.usedSize), totalMiB: MiB(u.totalSize), ...(u.backingStorageSize != null ? {backingMiB: MiB(u.backingStorageSize)} : {}), ...(u.embedderHeapUsedSize != null ? {embedderMiB: MiB(u.embedderHeapUsedSize)} : {})}; };
async function gcPoint(label) {
  const before = await usage(), started = Date.now();
  await call('HeapProfiler.collectGarbage');
  const after = await usage(), tree = processTree();
  const gpu = Array.isArray(tree) ? gpuDedicated(tree.filter(p => /gpu-process/.test(p.kind)).map(p => p.pid)) : null;
  retained.push({t: at(), label, beforeMiB: before.usedMiB, ...after, gcMs: Date.now() - started, page: await evaluate(pageStats)});
  processes.push({t: at(), label, tree, gpuDedicatedMiB: gpu});
}
const summarize = profile => {
  const key = f => (f.functionName || '(anonymous)') + ' ' + (f.url || '').split('/').pop() + ':' + (f.lineNumber + 1) + ':' + (f.columnNumber + 1);
  const sites = new Map(), files = new Map(), stacks = new Map();
  (function visit(n, path) {
    const k = key(n.callFrame), here = [...path, k].slice(-6);
    if (n.selfSize) { sites.set(k, (sites.get(k) || 0) + n.selfSize); const file = (n.callFrame.url || n.callFrame.functionName || '?').split('/').pop() || '(builtin)'; files.set(file, (files.get(file) || 0) + n.selfSize);
      // Builtins (map/filter/Set.add...) carry no file; their caller chain names the owner.
      const sk = here.join(' < '); stacks.set(sk, (stacks.get(sk) || 0) + n.selfSize); }
    for (const c of n.children || []) visit(c, here);
  })(profile.head, []);
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, MiB(v)]);
  return {sampledMiB: MiB([...sites.values()].reduce((a, b) => a + b, 0)), sites: top(sites, 40), files: top(files, 25), stacks: top(stacks, 40)};
};
const slope = rows => { // MiB per minute, least squares over (t, usedMiB)
  if (rows.length < 3) return null; const n = rows.length, mx = rows.reduce((a, r) => a + r.t, 0) / n, my = rows.reduce((a, r) => a + r.usedMiB, 0) / n;
  const sxx = rows.reduce((a, r) => a + (r.t - mx) ** 2, 0); return sxx ? Math.round(rows.reduce((a, r) => a + (r.t - mx) * (r.usedMiB - my), 0) / sxx * 60 * 10) / 10 : null;
};

let promoted = null, live = null;
try {
  await call('HeapProfiler.enable');
  await gcPoint('start');
  await call('HeapProfiler.startSampling', {samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: false});
  let phase = 'promoted', nextGc = gcEvery, nextSample = 0;
  while (at() < seconds) {
    if (at() >= nextSample) { nextSample = at() + 2; try { heap.push({t: at(), ...(await usage())}); } catch (e) { errors.push('usage: ' + e.message); } }
    if (phase === 'promoted' && at() >= promotedSeconds) {
      promoted = summarize((await call('HeapProfiler.stopSampling')).profile);
      await gcPoint('promoted-end');
      await call('HeapProfiler.startSampling', {samplingInterval: 32768});
      phase = 'live'; nextGc = at() + gcEvery;
    } else if (at() >= nextGc) { nextGc = at() + gcEvery; await gcPoint('interval'); }
    await sleep(250);
  }
  await call('HeapProfiler.collectGarbage');
  live = summarize((await call('HeapProfiler.stopSampling')).profile);
  await gcPoint('end');
} catch (e) { errors.push(String(e.message || JSON.stringify(e))); }
ws.close();
const peaks = []; for (let i = 1; i < heap.length - 1; i++) if (heap[i].usedMiB > heap[i - 1].usedMiB && heap[i].usedMiB >= heap[i + 1].usedMiB && heap[i].usedMiB - heap[i + 1].usedMiB > 200) peaks.push({t: heap[i].t, peakMiB: heap[i].usedMiB, afterMiB: heap[i + 1].usedMiB});
const growth = []; for (let i = 1; i < heap.length; i++) { const d = heap[i].usedMiB - heap[i - 1].usedMiB; if (d > 0) growth.push(d / (heap[i].t - heap[i - 1].t)); }
const doc = {schema: 'mcc-memory-profile/v1', window: measuring, seconds, gcEverySeconds: gcEvery, promotedSeconds,
  retainedSlopeMiBPerMin: slope(retained.filter(r => r.label !== 'start')), retainedStartMiB: retained[0]?.usedMiB ?? null, retainedEndMiB: retained.at(-1)?.usedMiB ?? null,
  heapGrowthMiBPerMinMedian: growth.length ? Math.round(growth.sort((a, b) => a - b)[growth.length >> 1] * 60) : null, majorDrops: peaks,
  retained, heap, processes, promoted, live, errors};
fs.writeFileSync(base + '-memory.json', JSON.stringify(doc, null, 1));
console.log('memory profile', measuring, 'retained slope MiB/min', doc.retainedSlopeMiBPerMin, 'heap growth MiB/min', doc.heapGrowthMiBPerMinMedian);
