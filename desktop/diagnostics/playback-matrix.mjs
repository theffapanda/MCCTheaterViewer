// Playback smoothness matrix for the packaged MCCTheaterViewer.
//
//   node desktop/diagnostics/playback-matrix.mjs run --map cyberdyne|construct|guardian --plan steady|transitions|cold|diagnostic
//        --archive-sha EXPECTED_SHA256 [--label name] [--data-dir dir] [--out-dir dir] [--exe path] [--seconds 60] [--cdp-profile]
//        [--cdp-memory [--gc-every 30] [--promoted-seconds 60]]  (memory-profile.mjs; forced GCs, not a pacing run)
//        [--cdp-cpu-only] (1 ms CPU sampling without allocation sampling; diagnostic timing only)
//        [--window WxH@X,Y (default1440x960@1877,164)] [--canvas WxH (fixed backing size)] [--expected-canvas WxH (size assertion)] [--candidates retry-nonblocking|grouping (diagnostic A/B only)]
//        [--cameras first,orbit,follow] [--window-start clock] [--wait-for-idle] [--material-probe]
//   --plan transitions --pov-switches: also switches the followed player (4 others, then back).
//   --plan diagnostic --gpu-segments: per-framebuffer-segment GPU TIME_ELAPSED (result.gpuSegments).
//   --plan diagnostic --architecture audit|no-readiness|no-world|no-world-or-readiness|no-gpu-draw:
//     architecture ceiling experiment; bypass modes deliberately produce invalid images.
//     audit counts traverseVisible calls/visited nodes and adds instrumentation overhead.
//   Additional --architecture modes: cpu-audit (nested method timings + GL call counts),
//     no-map-submit, no-three-submit, no-object-lighting (invalid-image ceiling probes).
//   --plan glstate [--cameras first,orbit] [--window-start clock] [--gl-frames 6]: complete-state GL
//     record of LocalScene.draw() on paused fixed frames; compare two runs with
//     `node desktop/diagnostics/playback-matrix.mjs compare-glstate a.json b.json [--unordered-fb auto-depth]`.
//   Every window reports `scheduling` (parent rAFs seeing window preparation / corpse-ahead /
//   scene-material or other pending) and each stall carries the same counts in `sched`.
//   node desktop/diagnostics/playback-matrix.mjs summarize [--out-dir dir] [--repeats 3] [--parts warmup,steady,death,transitions,cold]
//   node desktop/diagnostics/playback-matrix.mjs verify-report report.json --archive-sha SHA --exe PATH --data-dir DIR --map MAP
//   Without explicit expected identity, verify-report is behavioral diagnostics only, never app acceptance.
// Exit 1 means failed execution/coverage or a failed steady pacing gate. Explicit partial
// summaries never claim fullAcceptance. Warmup and diagnostic runs are execution-only.
//
// The in-page harness streams HaloFrameTrace events through a wrapped
// record() (no 10,000-event rollover is possible because nothing is stored),
// pairs submission-start/renderer-complete by frame ID, dedupes completions,
// counts orphans and aggregates bounded per-window statistics. Acceptance
// plans (steady/transitions/cold) add no GL hooks; the diagnostic plan adds
// draw-phase timings, EXT_disjoint_timer_query_webgl2 TIME_ELAPSED queries and
// nonblocking fences around each parent render.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn, execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {evaluatePlaybackResult, evaluateSteadyWindow, evaluateMatrixSuite, evaluateProcessReport, evaluateFullSceneReadiness, evaluatePlaybackAppIdentity} from '../tools/acceptance-gates.mjs';
const require = createRequire(import.meta.url);

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const args = process.argv.slice(2);
const flag = (name, fallback = null) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const has = name => args.includes(name);
const films = {
  guardian: path.join(root, 'desktop/tools/fixtures/fidelity-compare/reference-films/40047013a71ae5b872a35ae37ad3b5be79ea8a57fd40ea286ab20b3294ae7bdc.mov'),
  cyberdyne: path.join(root, 'desktop/tools/fixtures/fidelity-compare/reference-films/6eef7f40ef7d73bc93d3a5111269d37f68fd45ebe3e212474b3c4d679eccb066.mov'),
  construct: path.join(root, 'desktop/tools/fixtures/fidelity-compare/reference-films/93aa65da0012d56b7e753f1d5684e1157ae71865622d8d40535e19b79f963b8a.mov')
};
const outDir = path.resolve(flag('--out-dir', path.join(root, '.local-smoke/fidelity-continuation/perf')));

// ---------------------------------------------------------------- page side
async function pageHarness() {
  const S = window.__pSettings, started = performance.now(), deadline = started + (S.budgetMs || 280000);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const nextFrame = () => new Promise(r => requestAnimationFrame(r));
  const frameEl = () => document.querySelector('.animated-beta-frame');
  const child = () => frameEl()?.contentWindow;
  const api = () => child()?.slicePreview;
  const replay = window.HALO_REPLAY, rate = replay?.rate?.value || 60;
  window.__mccScenePreparationEvidence = {phase: 'preparing', stage: 'start'};
  delete window.__mccFollowCheck;
  const out = {schema: 'mcc-p-playback-matrix/v1', settings: S, env: {}, windows: [], errors: [], timeline: []};
  if(S.canvas){const style=document.createElement('style'),dpr=Math.min(devicePixelRatio,2);style.textContent='.animated-beta-frame{width:'+(S.canvas.width/dpr)+'px!important;height:'+(S.canvas.height/dpr)+'px!important;max-width:none!important;max-height:none!important;}';document.head.appendChild(style);}
  // 3D resolution (app setting 'mcc-render-scale', slice/preview.js worldRenderScale). Unset = 100%.
  try{if(S.renderScale)localStorage.setItem('mcc-render-scale',String(S.renderScale));else localStorage.removeItem('mcc-render-scale');}catch{}
  document.querySelector('iframe.animated-beta-frame')?.contentWindow?.dispatchEvent(new Event('resize'));
  const note = (stage, extra = {}) => { if (out.timeline.length < 200) out.timeline.push({stage, atMs: Math.round(performance.now() - started), ...extra}); };
  const browserErrors = [];
  const onError = e => { if (browserErrors.length < 20) browserErrors.push(String(e.message || e.reason?.message || e.reason || 'error')); };
  const watched = new Set();
  const watch = w => { if (!w || watched.has(w)) return; w.addEventListener('error', onError); w.addEventListener('unhandledrejection', onError); watched.add(w); };
  const failure = () => { const p = api(), prep = window.HaloPlaybackPreparation; return p?.error || p?.pending?.error || p?.state?.visuals?.error || (prep?.status === 'error' ? prep.error || 'Playback preparation failed' : null); };
  async function until(label, predicate, timeout = 60000) {
    window.__mccScenePreparationEvidence.stage = label;
    const end = Math.min(deadline, performance.now() + timeout);
    while (performance.now() < end) {
      watch(child());
      const f = failure(); if (f) throw Error(label + ': ' + f);
      if (await predicate()) return true;
      await sleep(50);
    }
    throw Error(label + ': timed out ' + JSON.stringify({clock: api()?.state?.clock, mode: api()?.state?.camera?.mode,
      pending: api()?.pending?.reason ?? null, visuals: api()?.state?.visuals?.status ?? null, sceneReadiness: out.sceneReadiness ?? null, note: document.querySelector('.animated-beta-note')?.textContent}));
  }
  const click = id => { const c = document.getElementById(id); if (!c || c.disabled) throw Error('UI control unavailable: ' + id); c.click(); };
  const seek = clock => { const t = document.getElementById('timeline'); t.value = String(clock); t.dispatchEvent(new Event('input', {bubbles: true})); };
  const isPlaying = () => /pause/i.test(document.getElementById('play')?.textContent || '');
  const setPlaying = on => { if (isPlaying() !== on) click('play'); };
  const visibleFrame = () => { const f = frameEl(); return !!f && !f.hidden && f.style.visibility !== 'hidden'; };
  const ready = (mode, clock) => {
    const p = api(), prep = window.HaloPlaybackPreparation;
    return !!p?.ready && p.state?.visuals?.status === 'ready' && !p.pending && !p.visualsLoading &&
      !(prep?.status === 'preparing' && prep.scope === 'film') && prep?.status !== 'error' &&
      (!mode || p.state.camera?.mode === mode) && (clock == null || Math.abs(p.state.clock - clock) < .01) && visibleFrame();
  };
  const sceneManifests = new Map(); let hostSceneState = null, nextHostSceneStateAt = 0;
  const sceneSourceUrl = () => document.getElementById('local-visuals')?.dataset.sourceUrl ?? null;
  function sceneSnapshot() {
    const p = api(), lighting = p?.state?.visuals?.lighting, sourceUrl = sceneSourceUrl();
    return {sourceUrl, manifest: sceneManifests.get(sourceUrl) ?? null, preparation: p?.visualsPreparation ?? null,
      corpsePreparation: window.HaloPlaybackPreparation?.scope === 'film' ? {status: window.HaloPlaybackPreparation.status, done: window.HaloPlaybackPreparation.done ?? 0, total: window.HaloPlaybackPreparation.total ?? window.HaloPlaybackPreparation.window?.requestedDeaths ?? null, ms: window.HaloPlaybackPreparation.ms ?? null, bytes: window.HaloPlaybackPreparation.bytes ?? null, seekReady: window.HaloPlaybackPreparation.seekReady === true} : null,
      ready: ready(null, null), pending: !!p?.pending, visualsLoading: !!p?.visualsLoading,
      lighting: {mode: lighting?.mode ?? null, objectsState: lighting?.objects?.state ?? null, objectsReason: lighting?.objects?.reason ?? null, pendingMaterials: lighting?.objects?.pendingMaterials ?? null, exposure: lighting?.exposure ?? null}, hostSceneState};
  }
  async function observeFullScene(mode = null, clock = null) {
    const sourceUrl = sceneSourceUrl();
    if (sourceUrl && !sceneManifests.has(sourceUrl)) {
      try { const response = await fetch(sourceUrl); if (!response.ok) throw Error('HTTP ' + response.status); const m = await response.json(); sceneManifests.set(sourceUrl, {schema: m.schema, sourceMapHash: m.sourceMapHash, nativeLightingQuerySchema: m.nativeLightingQuery?.schema ?? null, full: !!m.nativeLightingQuery && typeof m.nativeLightingQuery === 'object' && !Array.isArray(m.nativeLightingQuery)}); }
      catch (e) { sceneManifests.set(sourceUrl, {error: String(e), full: false}); }
    }
    if (performance.now() >= nextHostSceneStateAt) { nextHostSceneStateAt = performance.now() + 1000; try { hostSceneState = await window.MCCDesktop.native('scene-state', {map: S.map}); } catch (e) { hostSceneState = {error: String(e)}; } }
    const snapshot = sceneSnapshot(), verdict = window.__pEvaluateFullSceneReadiness(snapshot, replay?.map?.sha256);
    out.sceneReadiness = {...snapshot, verdict};
    return sourceUrl === sceneSourceUrl() && ready(mode, clock) && verdict.passed;
  }
  function setCamera(mode) {
    if (mode === 'first') click('animatedBeta');
    else if (mode === 'orbit') click('view3d');
    else if (mode === 'follow') { if (api()?.state?.camera?.mode !== 'follow') click('followCamera'); }
    else throw Error('Unknown camera ' + mode);
  }
  function selectPlayer(name) {
    const b = [...document.querySelectorAll('#roster .player')].find(x => x.querySelector('strong')?.textContent === name);
    if (!b) throw Error('Roster player unavailable: ' + name); b.click();
  }
  // ---- data-driven action window: most fire events + deaths in a window
  function chooseWindow(lengthTicks, fixedStart) {
    const fires = replay.events.filter(e => e.type === 14);
    const ends = replay.tracks.filter(t => t.slot >= 0 && t.end?.[0] < replay.lastClock - rate).map(t => t.end[0]);
    let best = null;
    const candidates = fixedStart != null ? [fixedStart] : [];
    if (fixedStart == null) for (let s = Math.ceil(replay.firstClock + rate * 5); s + lengthTicks <= replay.lastClock - rate * 2; s += rate * 5) candidates.push(s);
    if (!candidates.length) candidates.push(Math.ceil(replay.firstClock + rate * 2));
    for (const s of candidates) {
      const e = s + lengthTicks;
      const f = fires.filter(x => x.clock >= s && x.clock < e).length, d = ends.filter(x => x >= s && x < e).length;
      const score = f + 20 * d;
      if (!best || score > best.score) best = {start: s, end: e, fires: f, deaths: d, score};
    }
    // Focus: valid living on-foot player at start with most fires in window.
    const byPlayer = new Map();
    for (const ev of fires) if (ev.clock >= best.start && ev.clock < best.end) {
      const datum = ev.participants?.[0]?.datum, t = replay.tracks.find(t => t.datum === datum && t.slot >= 0 && t.start[0] <= ev.clock && (!t.end || t.end[0] > ev.clock));
      if (t) byPlayer.set(t.playerId, (byPlayer.get(t.playerId) || 0) + 1);
    }
    const valid = pid => replay.tracks.some(t => t.playerId === pid && t.slot >= 0 && t.positions?.length && t.aims?.length && [best.start, best.start + rate].every(clock => {
      if (t.start[0] > clock || (t.end && t.end[0] <= clock)) return false;
      const s = window.HaloPlayback.sampleTrack(t, clock, {order: Infinity, rate, interpolate: true, interpolateAim: true, staleAfter: Infinity});
      return s?.position?.every(Number.isFinite) && s?.aim?.direction?.every(Number.isFinite) && !s.vehicleSeat && s.status !== 'saturated coordinate';
    }));
    const ranked = replay.players.map(p => ({p, n: byPlayer.get(p.identifier) || 0})).sort((a, b) => b.n - a.n);
    const pick = ranked.find(x => valid(x.p.identifier));
    if (!pick) throw Error('No valid focus player at window start ' + best.start);
    return {...best, player: pick.p.gamertag, playerFires: pick.n};
  }
  // ---- streaming trace aggregation
  const childGl = () => child()?.document.querySelector('#stage canvas')?.getContext('webgl2') ?? null;
  const q = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] : null;
  const stats = values => {
    const a = values.filter(Number.isFinite).sort((x, y) => x - y);
    if (!a.length) return {n: 0};
    const r = v => Math.round(v * 1000) / 1000;
    return {n: a.length, mean: r(a.reduce((s, v) => s + v, 0) / a.length), p50: r(q(a, .5)), p95: r(q(a, .95)), p99: r(q(a, .99)), max: r(a.at(-1))};
  };
  async function measure(name, durationMs, opts = {}) {
    if (!opts.allowPreview) await until('full-scene-before-' + name, () => observeFullScene(), 240000);
    const sceneStart = sceneSnapshot(); let lastSceneSourceUrl = sceneSourceUrl(), sceneSourceChanges = 0;
    const measuredCanvas = child()?.document.querySelector('#stage canvas');
    const canvasStart = {width: measuredCanvas?.width ?? null, height: measuredCanvas?.height ?? null}; let canvasChanges = 0;
    if (!(canvasStart.width > 0 && canvasStart.height > 0)) throw Error('Nonempty measured canvas required before ' + name);
    if (S.expectedCanvas && (canvasStart.width !== S.expectedCanvas.width || canvasStart.height !== S.expectedCanvas.height)) throw Error('Measured canvas differs from explicit expected size: ' + JSON.stringify({actual: canvasStart, expected: S.expectedCanvas}));
    const trace = window.HaloFrameTrace;
    if (!trace || trace.schema !== 'halo3-frame-trace/v1') throw Error('HaloFrameTrace unavailable');
    const diag = !!S.diagnostic, gl = childGl();
    const glBefore=gl?.getError()??null;if(glBefore!==0)throw Error('WebGL error before timed window: '+glBefore);
    // --gpu-segments replaces the whole-render query with one query per framebuffer-bind
    // segment (TIME_ELAPSED queries cannot nest), via gl-instruments.cjs.
    const segExt = diag && S.gpuSegments && gl ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    const segments = segExt ? window.__pGl.installGpuSegments(gl, segExt) : null;
    const postPrototype=segments?window.Halo3Postprocess?.prototype:null,postTarget=postPrototype?.target;
    if(postTarget)postPrototype.target=function(name,...args){const target=postTarget.call(this,name,...args);if(this.gl===gl)segments.labelFramebuffer(target?.framebuffer,name);return target;};
    const timerExt = diag && gl && !segments ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    const subs = new Map(), seen = new Set(), completions = [], modes = [], renderEnds = [], submitToComplete = [];
    window.__pMeasuring = name;
    const c = {requested: 0, submissions: 0, completionEvents: 0, orphans: 0, duplicates: 0, coalesced: 0, coalescedVisibleRetained: 0, submissionPending: {}, coalescedPending: {}, blockedTransports: 0, transports: 0, parentRaf: 0, submissionErrors: 0, seeks: 0};
    const coalescedLag = [];
    let activeQuery = null; const pendingQueries = [], gpuMs = []; let gpuDisjoint = 0;
    const fences = [], fenceLatency = [];
    const phaseValues = new Map();
    const t0 = performance.now();
    const original = trace.record, hadOwn = Object.hasOwn(trace, 'record');
    trace.record = function (kind, fields) {
      if (!this.enabled) return;
      const at = performance.now();
      switch (kind) {
        case 'requested': c.requested++; break;
        case 'submission-start': c.submissions++; subs.set(fields.frameId, {at, clock: fields.clock, requestId: fields.requestId}); break;
        case 'submission-return': if (fields.pending) c.submissionPending[fields.pending] = (c.submissionPending[fields.pending] || 0) + 1; break;
        case 'submission-error': c.submissionErrors++; break;
        case 'renderer-complete': {
          c.completionEvents++;
          const s = subs.get(fields.frameId);
          if (seen.has(fields.frameId)) c.duplicates++;
          else if (!s || fields.clock !== s.clock || (fields.requestId != null && s.requestId != null && fields.requestId !== s.requestId)) c.orphans++;
          else { seen.add(fields.frameId); subs.delete(fields.frameId); completions.push(at, fields.clock); if (modes.length < 40000) modes.push(api()?.state?.camera?.mode ?? null); submitToComplete.push(at - s.at); }
          break;
        }
        case 'coalesced':
          c.coalesced++; if (fields.retained && fields.visible) c.coalescedVisibleRetained++;
          if (fields.pending) c.coalescedPending[fields.pending] = (c.coalescedPending[fields.pending] || 0) + 1;
          if (Number.isFinite(fields.clock) && Number.isFinite(fields.rendererCompleteClock)) coalescedLag.push(fields.clock - fields.rendererCompleteClock);
          break;
        case 'transport': c.transports++; if (fields.blocked) c.blockedTransports++; break;
        case 'parent-raf': c.parentRaf++; break;
        case 'seek': c.seeks++; break;
        case 'parent-render-start':
          segments?.beginFrame();
          if (timerExt && !activeQuery) { activeQuery = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, activeQuery); }
          break;
        case 'parent-render-end':
          renderEnds.push(at, fields.durationMs);
          segments?.endFrame();
          if (timerExt && activeQuery) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); pendingQueries.push(activeQuery); activeQuery = null; }
          if (diag && gl && fences.length < 64) fences.push({sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), at});
          break;
      }
    };
    trace.enabled = true;
    // Long tasks (parent and child share the renderer main thread).
    const longTasks = [];
    const observers = [];
    for (const w of [window, child()]) {
      try { const o = new w.PerformanceObserver(list => { for (const e of list.getEntries()) if (longTasks.length < 400) longTasks.push([e.startTime + (w.performance.timeOrigin - performance.timeOrigin), e.duration]); });
        o.observe({type: 'longtask', buffered: false}); observers.push(o); } catch {}
    }
    const rafCodes = [];
    const heap = [], rafs = [], lagSamples = [], drawMs = [], drawCalls = [], triangles = [], clockSamples = [];
    let lastCompletions = 0, lastNewAt = null, longestRepeat = 0, longestRepeatAt = null, displayEligibleNew = 0, prepRafs = 0, blockedRafs = 0, hiddenRafs = 0;
    let lastHeapAt = -Infinity; const actions = (opts.actions || []).map(a => ({...a, done: false}));
    const actionLog = [];
    const startClock = window.HaloTransport?.clock ?? api()?.state?.clock;
    if (opts.play) setPlaying(true);
    const playAt = performance.now();
    let endedEarly = null;
    try {
      while (performance.now() - playAt < durationMs) {
        const now = await nextFrame();
        const t = performance.now(), p = api();
        const currentSceneSourceUrl = sceneSourceUrl(); if (currentSceneSourceUrl !== lastSceneSourceUrl) { sceneSourceChanges++; lastSceneSourceUrl = currentSceneSourceUrl; }
        if (measuredCanvas.width !== canvasStart.width || measuredCanvas.height !== canvasStart.height) canvasChanges++;
        rafs.push(t);
        // Per-rAF scheduling state (bounded small ints) so stalls can be attributed:
        // bit0 window preparation 'preparing', bit1 its window is corpse-ahead,
        // bit2 renderer pending scene-materials, bit3 any other renderer pending reason.
        { const prep = window.HaloPlaybackPreparation, pend = p?.pending?.reason;
          rafCodes.push((prep?.status === 'preparing' ? 1 : 0) | (prep?.window?.ahead ? 2 : 0) | (pend === 'scene-materials' ? 4 : 0) | (pend && pend !== 'scene-materials' ? 8 : 0)); }
        if (document.visibilityState !== 'visible') hiddenRafs++;
        const pc = window.HaloTransport?.clock, cc = p?.state?.clock;
        if (Number.isFinite(pc) && Number.isFinite(cc)) lagSamples.push(pc - cc);
        if (window.HaloTransport?.blocked) blockedRafs++;
        if (window.HaloPlaybackPreparation?.status === 'preparing') prepRafs++;
        if (completions.length !== lastCompletions) {
          const newCount = (completions.length - lastCompletions) / 2;
          lastCompletions = completions.length; displayEligibleNew++;
          if (lastNewAt != null && t - lastNewAt > longestRepeat) { longestRepeat = t - lastNewAt; longestRepeatAt = lastNewAt - playAt; }
          lastNewAt = t;
          const perf = p?.performance; if (perf && Number.isFinite(perf.drawMs)) drawMs.push(perf.drawMs);
          if (Number.isFinite(p?.state?.drawCalls)) drawCalls.push(p.state.drawCalls);
          if (Number.isFinite(p?.state?.triangles)) triangles.push(p.state.triangles);
          if (diag && perf?.drawPhaseTimings) for (const group of ['phases', 'nativePhases', 'worldPassPhases', 'visibleWorldPhases'])
            for (const ph of perf.drawPhaseTimings[group] || []) { const k = group + ':' + ph.name; let arr = phaseValues.get(k); if (!arr) phaseValues.set(k, arr = []); if (arr.length < 20000) arr.push(ph.elapsedMs); }
          void newCount;
        }
        if (t - lastHeapAt >= 250) { lastHeapAt = t; const m = child()?.performance?.memory; if (m) heap.push([Math.round(t - playAt), m.usedJSHeapSize]); if (Number.isFinite(pc)) clockSamples.push([t - playAt, pc]); }
        // GPU timer / fence polling (diagnostic only; nonblocking).
        segments?.poll();
        if (timerExt) {
          if (gl.getParameter(timerExt.GPU_DISJOINT_EXT)) { gpuDisjoint++; for (const qq of pendingQueries.splice(0)) gl.deleteQuery(qq); }
          while (pendingQueries.length && gl.getQueryParameter(pendingQueries[0], gl.QUERY_RESULT_AVAILABLE)) {
            const qq = pendingQueries.shift(); gpuMs.push(gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(qq);
          }
        }
        if (fences.length) {
          while (fences.length && gl.getSyncParameter(fences[0].sync, gl.SYNC_STATUS) === gl.SIGNALED) { const f = fences.shift(); fenceLatency.push(t - f.at); gl.deleteSync(f.sync); }
        }
        for (const a of actions) if (!a.done && t - playAt >= a.atMs) {
          a.done = true; const before = {clock: window.HaloTransport?.clock, mode: p?.state?.camera?.mode, completions: completions.length / 2};
          let target = null;
          try { target = a.run() ?? null; } catch (e) { out.errors.push(name + ' action ' + a.kind + ': ' + e); }
          actionLog.push({kind: a.kind, atMs: t - playAt, before, expectMode: a.expectMode ?? null, target});
        }
        if (window.HaloTransport?.clock >= replay.lastClock - 1) { endedEarly = 'film-end'; break; }
        const f = failure(); if (f) { endedEarly = 'error: ' + f; break; }
      }
    } finally {
      trace.enabled = false; window.__pMeasuring = null;
      if (hadOwn) trace.record = original; else delete trace.record;
      for (const o of observers) o.disconnect();
      if (activeQuery && timerExt) { try { gl.endQuery(timerExt.TIME_ELAPSED_EXT); } catch {} }
      // Drain outstanding segment queries (bounded) so the summary is not cut short by in-flight frames.
      if (segments) { try { segments.endFrame(); segments.poll(); for (let i = 0; i < 60 && segments.pendingCount(); i++) { await nextFrame(); segments.poll(); } } catch {} }
      for (const f of fences) gl.deleteSync(f.sync);
    }
    const playEnd = performance.now(), elapsed = playEnd - playAt;
    const glAfter=gl.getError(),glLost=gl.isContextLost();if(glAfter!==0||glLost)out.errors.push(name+': WebGL validation failed '+JSON.stringify({before:glBefore,after:glAfter,contextLost:glLost}));
    const endClock = window.HaloTransport?.clock;
    if (opts.pauseAfter !== false) setPlaying(false);
    // genuine = matched, deduped completion whose clock differs from the prior genuine completion
    const genuine = [], repeats = [];
    for (let i = 0; i < completions.length; i += 2) {
      const at = completions[i], clock = completions[i + 1];
      if (at < playAt) continue;
      if (genuine.length && genuine.at(-1)[1] === clock) { repeats.push(at); continue; }
      genuine.push([at, clock, modes[i / 2] ?? null]);
    }
    const intervals = [];
    for (let i = 1; i < genuine.length; i++) intervals.push(genuine[i][0] - genuine[i - 1][0]);
    const leadIn = genuine.length ? genuine[0][0] - playAt : null, tail = genuine.length ? playEnd - genuine.at(-1)[0] : elapsed;
    const sortedDesc = [...intervals].sort((a, b) => b - a), worst = sortedDesc.slice(0, Math.max(1, Math.ceil(intervals.length * .01)));
    const budget = 1000 / 60;
    const renderEndPairs = []; for (let i = 0; i < renderEnds.length; i += 2) renderEndPairs.push([renderEnds[i], renderEnds[i + 1]]);
    const stalls = [];
    for (let i = 1; i < genuine.length; i++) {
      const dt = genuine[i][0] - genuine[i - 1][0]; if (dt <= 2 * budget) continue;
      const a = genuine[i - 1][0], b = genuine[i][0];
      const lt = longTasks.filter(([s, d]) => s < b && s + d > a);
      const renders = renderEndPairs.filter(([e, d]) => e > a && e <= b + 1).map(([, d]) => Math.round(d * 10) / 10);
      const near = actionLog.find(x => playAt + x.atMs <= b && playAt + x.atMs >= a - 2000);
      // Scheduling state seen by parent rAFs inside the stall (counts per flag).
      const sched = {rafs: 0, preparing: 0, ahead: 0, sceneMaterials: 0, otherPending: 0};
      for (let k = 0; k < rafs.length; k++) if (rafs[k] > a && rafs[k] < b) { const v = rafCodes[k]; sched.rafs++; if (v & 1) sched.preparing++; if (v & 2) sched.ahead++; if (v & 4) sched.sceneMaterials++; if (v & 8) sched.otherPending++; }
      stalls.push({atMs: Math.round(a - playAt), intervalMs: Math.round(dt * 10) / 10, fromClock: genuine[i - 1][1], toClock: genuine[i][1],
        longTaskMs: lt.reduce((s, [, d]) => s + d, 0), parentRenderMs: renders.slice(0, 6), sched, accountedBy: near ? near.kind : null});
    }
    const unaccountedStallCount = stalls.filter(s => !s.accountedBy).length, stallCount = stalls.length;
    stalls.sort((x, y) => y.intervalMs - x.intervalMs); stalls.length = Math.min(stalls.length, 40);
    // replay lag: expected 1x advance vs actual transport advance
    const expectedTicks = elapsed / 1000 * rate, actualTicks = (endClock ?? NaN) - (startClock ?? NaN);
    let slope = null;
    if (clockSamples.length > 8) {
      const xs = clockSamples.map(x => x[0] / 1000), ys = clockSamples.map(x => x[1] - startClock - x[0] / 1000 * rate);
      const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
      slope = xs.reduce((s, v, i) => s + (v - mx) * (ys[i] - my), 0) / xs.reduce((s, v) => s + (v - mx) ** 2, 0);
    }
    const rafIntervals = []; for (let i = 1; i < rafs.length; i++) rafIntervals.push(rafs[i] - rafs[i - 1]);
    const heapDrops = []; for (let i = 1; i < heap.length; i++) if (heap[i - 1][1] - heap[i][1] > 4 * 1048576) heapDrops.push([heap[i][0], Math.round((heap[i - 1][1] - heap[i][1]) / 1048576)]);
    const recovery = actionLog.map(x => {
      const at = playAt + x.atMs;
      const ok = g => g[0] > at && (!x.expectMode || g[2] === x.expectMode) &&
        (x.target == null || (x.target.direction === 'forward' ? g[1] >= x.target.clock : g[1] >= x.target.clock && g[1] < x.target.from));
      const firstIdx = genuine.findIndex(ok);
      const first = firstIdx >= 0 ? genuine[firstIdx] : null;
      // stable: first genuine frame after which 60 consecutive intervals are all <= 16.67 ms
      let stableAt = null;
      if (firstIdx >= 0) for (let i = firstIdx; i + 60 < genuine.length; i++) {
        let good = true; for (let j = i + 1; j <= i + 60; j++) if (genuine[j][0] - genuine[j - 1][0] > budget) { good = false; i = j - 1; break; }
        if (good) { stableAt = genuine[i][0]; break; }
      }
      // stable33: first genuine frame after which 1 s of frames has no interval > 33.33 ms
      let stable33At = null;
      if (firstIdx >= 0) for (let i = firstIdx; i < genuine.length; i++) {
        let j = i + 1, good = true; for (; j < genuine.length && genuine[j][0] - genuine[i][0] <= 1000; j++) if (genuine[j][0] - genuine[j - 1][0] > 2 * budget) { good = false; i = j - 1; break; }
        if (good && j < genuine.length) { stable33At = genuine[i][0]; break; }
      }
      return {...x, stable33Ms: stable33At != null ? Math.round((stable33At - at) * 10) / 10 : null, atMs: Math.round(x.atMs), firstFrameMs: first ? Math.round((first[0] - at) * 10) / 10 : null, firstFrameClock: first?.[1] ?? null,
        stableMs: stableAt != null ? Math.round((stableAt - at) * 10) / 10 : null};
    });
    const phaseStats = {}; for (const [k, v] of phaseValues) phaseStats[k] = stats(v);
    const lagSorted = [...lagSamples].sort((a, b) => a - b);
    const result = {
      name, camera: opts.camera ?? null, plan: S.plan, startClock, endClock, focus: opts.focus ?? null, endedEarly,
      glValidation:{before:glBefore,after:glAfter,contextLost:glLost},
      sceneReadiness: {scope: opts.allowPreview ? 'cold-first-includes-preview-and-upgrade' : 'full-scene', start: sceneStart, sourceChanges: sceneSourceChanges, endSourceUrl: sceneSourceUrl(), endLoadedUrl: api()?.visualsPreparation?.url ?? null},
      canvas: {start: canvasStart, end: {width: measuredCanvas.width, height: measuredCanvas.height}, changedFrames: canvasChanges},
      elapsedMs: Math.round(elapsed), measuredFrom: 'play press (includes first-frame lead-in and all in-playback stalls)',
      uniqueCompletionsPerSec: Math.round(genuine.length / elapsed * 1000 * 100) / 100, genuineCompletions: genuine.length,
      repeatedClockCompletions: repeats.length, displayEligibleNewFramesPerSec: Math.round(displayEligibleNew / elapsed * 1000 * 100) / 100,
      intervalMs: stats(intervals), onePercentLowFps: intervals.length ? Math.round(1000 / (worst.reduce((s, v) => s + v, 0) / worst.length) * 10) / 10 : null,
      p99Fps: intervals.length ? Math.round(1000 / q([...intervals].sort((a, b) => a - b), .99) * 10) / 10 : null,
      over16_67: intervals.filter(v => v > budget).length, over33_33: intervals.filter(v => v > 2 * budget).length, over50: intervals.filter(v => v > 50).length,
      leadInMs: leadIn == null ? null : Math.round(leadIn * 10) / 10, unrenderedTailMs: Math.round(tail * 10) / 10,
      longestRepeatedFrameMs: Math.round(longestRepeat * 10) / 10, longestRepeatedFrameAtMs: longestRepeatAt == null ? null : Math.round(longestRepeatAt),
      requestedMinusRenderedTicks: {n: lagSorted.length, p50: q(lagSorted, .5), p95: q(lagSorted, .95), max: lagSorted.at(-1) ?? null},
      replayLag: {expectedTicks: Math.round(expectedTicks * 10) / 10, actualTicks: Math.round(actualTicks * 10) / 10, deficitTicks: Math.round((expectedTicks - actualTicks) * 10) / 10,
        deficitSlopeTicksPerSec: slope == null ? null : Math.round(slope * 1000) / 1000},
      trace: {...c, matchedCompletions: completions.length / 2, unpairedSubmissionsAtEnd: subs.size, dropped: window.HaloFrameTrace.dropped, eventsStored: window.HaloFrameTrace.events.length,
        coalescedLagTicks: (() => { const s = [...coalescedLag].sort((a, b) => a - b); return {n: s.length, p95: q(s, .95), max: s.at(-1) ?? null}; })()},
      submitToCompleteMs: stats(submitToComplete), parentRenderMs: stats(renderEndPairs.map(x => x[1])), childDrawMs: stats(drawMs),
      drawCalls: stats(drawCalls), triangles: stats(triangles),
      parentRafIntervalMs: stats(rafIntervals), parentRafPerSec: Math.round(rafs.length / elapsed * 1000 * 10) / 10,
      hiddenRafs, blockedRafs, preparingRafs: prepRafs,
      scheduling: rafCodes.reduce((s, v) => { if (v & 1) s.preparing++; if (v & 2) s.ahead++; if (v & 4) s.sceneMaterials++; if (v & 8) s.otherPending++; return s; }, {rafs: rafCodes.length, preparing: 0, ahead: 0, sceneMaterials: 0, otherPending: 0}),
      longTasks: {count: longTasks.length, totalMs: Math.round(longTasks.reduce((s, x) => s + x[1], 0)), max: Math.round(Math.max(0, ...longTasks.map(x => x[1]))), over100: longTasks.filter(x => x[1] > 100).length},
      heapMiB: heap.length ? {start: Math.round(heap[0][1] / 1048576), end: Math.round(heap.at(-1)[1] / 1048576), max: Math.round(Math.max(...heap.map(h => h[1])) / 1048576), drops: heapDrops.length, dropsMiB: heapDrops.slice(0, 40)} : null,
      stallCount, unaccountedStallCount, stalls, recovery,
      gpuSegments: segments ? (() => { const r = segments.summary(); segments.uninstall(); if(postTarget)postPrototype.target=postTarget; if (!r.complete) out.errors.push(name + ': incomplete GPU segment capture (' + r.invalidReasons.join(', ') + ')');
        return {...r, note: 'TIME_ELAPSED per framebuffer-bind segment of the parent render; framebuffers = per framebuffer id per complete frame (fb0 = default), segments key = fbN#k (k-th bind of that framebuffer in the frame), frameTotalMs = sum of a complete frame; includes CPU-submission gaps inside a segment; complete=false means the capture cannot establish total GPU time'}; })() : null,
      gpu: diag ? {timerQuery: !!timerExt, timeElapsedMs: stats(gpuMs), disjoint: gpuDisjoint, fenceLatencyMs: stats(fenceLatency),
        fenceNote: 'fence latency = parent-render-end to first rAF poll seeing SIGNALED (upper bound, rAF-resolution)'} : null,
      phases: diag ? phaseStats : null,
      histogram: (() => { const h = {}; for (const v of intervals) { const k = v > 100 ? '>100' : String(Math.floor(v)); h[k] = (h[k] || 0) + 1; } return h; })()
    };
    out.windows.push(result);
    note('measured', {name, fps: result.uniqueCompletionsPerSec, p95: result.intervalMs.p95});
    return result;
  }
  async function prepareView(camera, clock, player) {
    setPlaying(false);
    if (player) selectPlayer(player);
    const detailed = document.getElementById('detailedPlayers');
    if (detailed && !detailed.checked) { detailed.checked = true; detailed.dispatchEvent(new Event('input', {bubbles: true})); }
    setCamera(camera); seek(clock);
    await until('ready-' + camera + '-' + clock, () => observeFullScene(camera, clock), 240000);
    await sleep(500);
  }
  try {
    watch(window); watch(child());
    if (!replay) throw Error('Decoded replay unavailable');
    if (!/^[a-f0-9]{64}$/i.test(S.expectedArchiveSha256 ?? '') || window.HaloBuildIdentity?.archiveSha256?.toLowerCase() !== S.expectedArchiveSha256.toLowerCase()) throw Error('Observed archive differs from expected candidate; no timed windows allowed');
    if (!/^[a-f0-9]{64}$/i.test(S.expectedFilmSha256 ?? '') || replay.film?.sha256?.toLowerCase() !== S.expectedFilmSha256.toLowerCase()) throw Error('Observed film differs from pinned reference; no timed windows allowed');
    const speed = document.getElementById('speed'); if (speed && Number(speed.value) !== 1) { speed.value = '1'; speed.dispatchEvent(new Event('input', {bubbles: true})); speed.dispatchEvent(new Event('change', {bubbles: true})); }
    const debug = (() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl?.getExtension('WEBGL_debug_renderer_info'); const r = d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : null; gl?.getExtension('WEBGL_lose_context')?.loseContext(); return r; })();
    out.env = {build: window.HaloBuildIdentity ?? null, filmSha256: replay.film?.sha256, mapSha256: replay.map?.sha256, firstClock: replay.firstClock, lastClock: replay.lastClock, rate,
      players: replay.players.length, userAgent: navigator.userAgent, gpu: debug, dpr: window.devicePixelRatio, screen: [screen.width, screen.height], availScreen: [screen.availWidth, screen.availHeight],
      window: [window.innerWidth, window.innerHeight], outer: [window.outerWidth, window.outerHeight], visibility: document.visibilityState, speed: speed?.value ?? null,
      crossOriginIsolated: window.crossOriginIsolated, hardwareConcurrency: navigator.hardwareConcurrency};
    if (S.candidates?.includes('retry-nonblocking')) {
      // Diagnostic A/B for the P-8 animated-beta diff: when the renderer signals
      // readiness while a scene-material hold is active and only a nonblocking
      // (corpse-ahead) window preparation is in flight, re-present the held packet
      // now instead of waiting for that unrelated bake to settle.
      out.env.candidateRetry = {installed: true, retries: 0};
      window.addEventListener('halo-animated-ready', () => queueMicrotask(() => {
        const live = child()?.slicePreview, prep = window.HaloPlaybackPreparation, frame = window.HaloAnimatedInput?.frame;
        if (!live || live.error || live.pending?.reason !== 'scene-materials' || prep?.status !== 'preparing' || prep.scope !== 'window' || !frame) return;
        if (!Number.isFinite(frame.frameTraceId) || frame.clock !== live.pending.clock) return;
        out.env.candidateRetry.retries++;
        try { live.setReplayFrame(frame); } catch (e) { out.errors.push('candidate retry: ' + e); }
      }));
    }
    if (S.candidates?.includes('grouping')) {
      const opaque = (part, materials) => { const mode = materials[part.material]?.alphaMode; return mode !== 'blend' && mode !== 'pre_multiplied' && mode !== 'additive'; };
      window.__pInstallGrouping(window.HaloPrototypeMapGrouping, opaque); out.env.candidateGrouping = 'installed (runtime-injected candidate)';
    }
    note('opened', {loadingHidden: document.getElementById('loading')?.classList.contains('hidden')});
    const secs = (S.seconds || 60) * 1000;
    const action = chooseWindow(Math.round((S.seconds || 60) * rate + rate * 4), S.windowStart ?? null);
    out.actionWindow = action;
    // hold the prepared full scene (cold plan measures the upgrade itself)
    if (S.plan === 'steady' || S.plan === 'diagnostic') {
      for (const camera of S.cameras || ['first', 'orbit', 'follow']) {
        await prepareView(camera, action.start, action.player);
        const w = child(), savedFlags = w.HaloPrototype;
        if (S.diagnostic) w.HaloPrototype = {...savedFlags, drawPhaseTimings: true, ...(S.materialProbe ? {sceneMaterialTimings: true} : {})};
        // Diagnostic-only: count MapGrouping plan rebuilds and why they happen.
        let groupingRestore = null; const grouping = {orders: 0, builds: 0, buildMs: 0, paddingChanged: 0, rowsChanged: 0, firstBuild: 0, paddings: {}, parts: {}, universe: {}, cameras: {}};
        const G = S.groupingProbe ? (window.HaloPrototypeMapGrouping ?? w.HaloPrototypeMapGrouping) : null;
        if (G) {
          const po = G.prototype.order, pb = G.prototype.build;
          G.prototype.order = function (owner, parts, bounds, materials, camera, universe = parts) {
            grouping.orders++;
            const plan = this.plans.get(owner), padding = .25 + 16 * camera.far * camera.far / camera.near * Math.pow(2, -23);
            const eligible = !(!camera.perspective || camera.nativeViewProjection || !(camera.near >= .025 && camera.far > camera.near && camera.far <= 500) || !(camera.fov > 0 && camera.fov <= 2.5));
            if (eligible) {
              const ck = `${camera.near}/${camera.far}`; if (Object.keys(grouping.cameras).length < 30 || grouping.cameras[ck]) grouping.cameras[ck] = (grouping.cameras[ck] || 0) + 1;
              if (!plan) grouping.firstBuild++; else if (plan.padding !== padding) grouping.paddingChanged++; else if (!this.matches(plan, universe, bounds, materials)) {
                grouping.rowsChanged++;
                // first failing check, bounded
                let why = 'unknown';
                if (plan.rows.length !== universe.length) why = 'row-count';
                else for (let i = 0; i < universe.length; i++) {
                  const p = universe[i], r = plan.rows[i], b = bounds.get(p);
                  if (r.part !== p) { why = 'part-identity'; break; }
                  const mode = materials[p.material]?.alphaMode, op = mode !== 'blend' && mode !== 'pre_multiplied' && mode !== 'additive';
                  if (r.opaque !== op) { why = 'opaque:' + i; break; }
                  if (r.box !== b) { why = 'box-identity'; break; }
                  const v = r.values, f = ['start', 'count', 'material', 'lightAtlas', 'reflectionCube', 'singleProbe'];
                  const k = f.findIndex((name, j) => v[j] !== p[name]); if (k >= 0) { why = 'field:' + f[k] + ':' + String(v[k]) + '->' + String(p[f[k]]); break; }
                  if ([0, 1, 2].some(j => !Object.is(r.center[j], b?.center?.[j]) || !Object.is(r.radius[j], b?.radius?.[j]))) { why = 'center/radius:' + JSON.stringify([r.center, b?.center, r.radius, b?.radius]); break; }
                }
                grouping.reasons ??= {}; const key = why.slice(0, 120); if (Object.keys(grouping.reasons).length < 20 || grouping.reasons[key]) grouping.reasons[key] = (grouping.reasons[key] || 0) + 1;
              }
              grouping.owners ??= new WeakMap(); if (!grouping.owners.has(owner)) grouping.owners.set(owner, grouping.ownerCount = (grouping.ownerCount || 0) + 1);
              grouping.ownerCalls ??= {}; const oid = grouping.owners.get(owner) + ':' + (materials === owner?.scene?.materials ? 'scene-mat' : 'other-mat') + ':' + (bounds === owner?.partBounds ? 'own-bounds' : 'other-bounds');
              grouping.ownerCalls[oid] = (grouping.ownerCalls[oid] || 0) + 1;
              grouping.parts[parts.length] = (grouping.parts[parts.length] || 0) + 1; grouping.universe[universe.length] = (grouping.universe[universe.length] || 0) + 1;
            }
            return po.call(this, owner, parts, bounds, materials, camera, universe);
          };
          G.prototype.build = function (...a) { const s = performance.now(); try { return pb.apply(this, a); } finally { grouping.builds++; grouping.buildMs += performance.now() - s; } };
          groupingRestore = () => { G.prototype.order = po; G.prototype.build = pb; };
        }
        if(S.architecture)await until('architecture debugger modules',()=>!!w.__pArchitectureModules,30000);
        const architecture = S.architecture ? await window.__pArchitecture(w,S.architecture) : null;
        if(architecture)out.env.architecture={mode:S.architecture,invalidImage:architecture.stats.invalidImage,scope:'diagnostic ceiling only; never playback acceptance'};
        out.env.canvas = (() => { const c = child()?.document.querySelector('#stage canvas'); return c ? {width: c.width, height: c.height, clientWidth: c.clientWidth, clientHeight: c.clientHeight, childDpr: child().devicePixelRatio} : null; })();
        try { const r = await measure(camera + '@' + action.start, S.diagnostic ? (S.diagSeconds || 30) * 1000 : secs, {play: true, camera, focus: action.player}); if (architecture)r.architecture={...architecture.stats}; if (G) r.grouping = {...grouping, owners: undefined, buildMs: Math.round(grouping.buildMs)};
          if (S.materialProbe) { const t = api()?.sceneMaterialTimings; r.sceneMaterials = t ? JSON.parse(JSON.stringify({checkCount: t.checkCount, misses: (t.misses || []).slice(-16).map(m => ({reason: m.reason, at: Math.round(m.startedAt), clock: m.parentRequestedClock, pendingCount: m.pendingObjects?.pendingCount, unresolved: m.pendingObjects?.count, objects: (m.pendingObjects?.objects || []).slice(0, 8).map(o => ({path: o.path, type: o.type, skinned: o.skinned, materials: o.materials.map(x => x.name + ':' + x.type + ':' + (x.source?.tag ?? x.source?.kind ?? '')).slice(0, 3), sig: o.signature?.slice(-160)}))})), preparations: (t.preparations || []).map(p => ({state: p.state, ms: p.endedAt ? Math.round(p.endedAt - p.startedAt) : null, clock: p.parentRequestedClock, totalObjects: p.timings?.totalObjects, batches: p.timings?.batchCount, stages: (p.timings?.stages || []).map(s => s.name + ':' + Math.round(s.elapsedMs || 0))}))})) : null; } }
        finally { architecture?.restore(); if (S.diagnostic && w.HaloPrototype !== savedFlags) w.HaloPrototype = savedFlags; groupingRestore?.(); }
      }
    } else if (S.plan === 'transitions') {
      await prepareView('first', action.start, action.player);
      const s = action.start, sc = x => Math.max(replay.firstClock + rate, Math.min(replay.lastClock - rate * 20, x));
      const acts = [];
      let t = 6000;
      const add = (kind, run, extra = {}) => { acts.push({kind, atMs: t, run, ...extra}); t += 7000; };
      for (let rep = 0; rep < 2; rep++) {
        add('seek-forward', () => sc(window.HaloTransport.clock + 1800), {dynamicTarget: 'forward'});
        add('seek-reverse', () => sc(window.HaloTransport.clock - 2400), {dynamicTarget: 'reverse'});
        add('camera-first-to-orbit', () => setCamera('orbit'), {expectMode: 'orbit'});
        add('camera-orbit-to-follow', () => setCamera('follow'), {expectMode: 'follow'});
        add('camera-follow-to-first', () => setCamera('first'), {expectMode: 'first'});
        add('seek-forward-small', () => sc(window.HaloTransport.clock + 300), {dynamicTarget: 'forward'});
      }
      // --pov-switches: first-person POV jumps between roster players, then back.
      if (S.povSwitches) {
        const others = [...document.querySelectorAll('#roster .player strong')].map(x => x.textContent).filter(n => n && n !== action.player);
        for (const name of others.slice(0, 4)) add('pov-switch', () => selectPlayer(name));
        add('pov-switch-back', () => selectPlayer(action.player));
      }
      // Seek targets depend on the clock at action time: run() returns them.
      for (const a of acts) if (a.dynamicTarget) {
        const targetOf = a.run; a.run = () => { const before = window.HaloTransport.clock, clock = Math.round(targetOf()); seek(clock); return {direction: a.dynamicTarget, clock, from: before}; };
      }
      await measure('transitions@' + s, t + 3000, {play: true, camera: 'mixed', focus: action.player, actions: acts});
      if (S.machineStart != null) {
        await prepareView('orbit', S.machineStart, null);
        await measure('machine-orbit@' + S.machineStart, secs, {play: true, camera: 'orbit', focus: null});
      }
    } else if (S.plan === 'glstate') {
      await prepareView((S.cameras || ['first', 'orbit'])[0], S.windowStart ?? action.start, action.player);
      // Complete-state GL recording of LocalScene.draw() on fixed paused frames
      // (gl-instruments.cjs). Compare two runs with `compare-glstate`.
      const Scene = window.HaloLocalScene, gl = childGl();
      if (!Scene?.prototype?.draw || !gl) throw Error('LocalScene.draw or child WebGL2 context unavailable');
      const recorder = window.__pGl.installGlStateRecorder(gl, {maxRecords: S.glMaxRecords || 20000});
      const unscope = recorder.scoped(Scene.prototype, 'draw');
      out.glstate = [];
      try {
        const clock = S.windowStart ?? action.start;
        for (const camera of S.cameras || ['first', 'orbit']) {
          await prepareView(camera, clock, action.player);
          if(S.architecture)await until('architecture debugger modules',()=>!!child().__pArchitectureModules,30000);
          const architecture=S.architecture?await window.__pArchitecture(child(),S.architecture):null;
          const frames = [];
          try{
          for (let k = 0; k < (S.glFrames || 6); k++) {
            // Exposure adaptation settles while paused; keep the last frames.
            await sleep(k ? 700 : 2500);
            const before = api()?.state?.frameTraceId;
            recorder.arm(camera + '@' + clock + '#' + k); seek(clock);
            const end = performance.now() + 5000;
            while (performance.now() < end && api()?.state?.frameTraceId === before) await nextFrame();
            await nextFrame();
            const f = recorder.disarm(); frames.push(recorder.summarize(f));
          }
          out.glstate.push({camera, clock, sceneReadiness: sceneSnapshot(), overflow: recorder.overflow(), frames: frames.slice(-2)});
          note('glstate', {camera, records: frames.at(-1)?.records.length});
          }finally{architecture?.restore();}
        }
      } finally { unscope(); recorder.uninstall(); }
    } else if (S.plan === 'cold') {
      // Cold first use: measure from the first usable frame, including any
      // preview->full scene upgrade that happens during playback.
      const visualsAtOpen = {status: api()?.state?.visuals?.status ?? null, revision: api()?.state?.visuals?.revision ?? null};
      setPlaying(false); selectPlayer(action.player);
      const detailed = document.getElementById('detailedPlayers');
      if (detailed && !detailed.checked) { detailed.checked = true; detailed.dispatchEvent(new Event('input', {bubbles: true})); }
      setCamera('first'); seek(action.start);
      const firstAsk = performance.now();
      await until('cold-first-frame', () => api()?.ready && Number.isFinite(api()?.state?.clock) && visibleFrame(), 200000);
      out.cold = {visualsAtOpen, firstVisibleFrameMs: Math.round(performance.now() - firstAsk), visualsAtFirstFrame: {status: api()?.state?.visuals?.status ?? null, pending: api()?.pending?.reason ?? null}};
      const r = await measure('cold-first@' + action.start, secs, {play: true, camera: 'first', focus: action.player, allowPreview: true});
      out.cold.afterWindow = {visuals: api()?.state?.visuals?.status ?? null, revision: api()?.state?.visuals?.revision ?? null, source: document.getElementById('local-visuals')?.dataset?.sourceUrl ?? null};
      void r;
      try { await until('cold-full-ready', () => observeFullScene(), 240000); out.cold.fullReadyAfterWindowMs = Math.round(performance.now() - firstAsk); } catch (e) { out.errors.push(String(e)); }
      if (performance.now() + secs + 20000 < deadline) {
        await prepareView('orbit', action.start, action.player);
        await measure('cold-second-use-orbit@' + action.start, Math.min(secs, deadline - performance.now() - 15000), {play: true, camera: 'orbit', focus: action.player});
      } else out.errors.push('budget exhausted before cold second-use orbit window');
    }
  } catch (e) {
    out.errors.push(String(e && e.stack || e));
  } finally {
    try { setPlaying(false); } catch {}
    for (const w of watched) { w.removeEventListener('error', onError); w.removeEventListener('unhandledrejection', onError); }
    out.browserErrors = browserErrors;
    out.elapsedMs = Math.round(performance.now() - started);
    out.env.canvas ??= (() => { const c = child()?.document.querySelector('#stage canvas'); return c ? {width: c.width, height: c.height, clientWidth: c.clientWidth, clientHeight: c.clientHeight, childDpr: child().devicePixelRatio} : null; })();
    out.passedExecution = out.errors.length === 0 && browserErrors.length === 0 && (out.windows.length > 0 || (S.plan === 'glstate' && out.glstate?.length > 0 && out.glstate.every(g => g.frames.at(-1)?.records.length > 0)));
    window.__mccScenePreparationEvidence = {phase: 'complete'};
    window.__mccFollowCheck = {passed: out.passedExecution, perf: out};
  }
}

// --------------------------------------------------------------- node side
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function cpuTimes() { return os.cpus().map(c => ({...c.times})); }
function cpuBusy(a, b) {
  let idle = 0, total = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; const t = Object.keys(y).reduce((s, k) => s + y[k] - x[k], 0); total += t; idle += y.idle - x.idle; }
  return total ? Math.round((1 - idle / total) * 1000) / 10 : null;
}
function processSnapshot() {
  try {
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process | ? { $_.Name -match '^(node|MCCTheaterViewer.*|MCC-Win64-Shipping|dotnet|msbuild|halo3_tag_test|SceneExtractor.*)$' } | group Name | % { $_.Name + '=' + $_.Count }"], {encoding: 'utf8', windowsHide: true});
    return raw.trim().split(/\r?\n/).filter(Boolean);
  } catch { return null; }
}
function foregroundSnapshot() {
  try { return execFileSync('powershell.exe', ['-NoProfile', '-Command', "Add-Type -Name W -Namespace U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern int GetWindowThreadProcessId(System.IntPtr h, out int p);'; $p=0; [void][U.W]::GetWindowThreadProcessId([U.W]::GetForegroundWindow(), [ref]$p); (Get-Process -Id $p).Name"], {encoding: 'utf8'}).trim(); } catch { return null; }
}
function gpuSnapshot() {
  try { return execFileSync('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,clocks.gr,pstate', '--format=csv,noheader'], {encoding: 'utf8'}).trim(); } catch { return null; }
}
async function run() {
  const map = flag('--map'), plan = flag('--plan', 'steady');
  if (!films[map]) throw Error('--map cyberdyne|construct|guardian');
  if (!['steady', 'transitions', 'cold', 'diagnostic', 'glstate'].includes(plan)) throw Error('unknown --plan: ' + plan);
  const exe = path.resolve(flag('--exe', path.join(root, 'desktop/dist/MCCTheaterViewer.Beta.exe')));
  const expectedArchiveSha256 = flag('--archive-sha')?.toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedArchiveSha256 ?? '')) throw Error('--archive-sha must be the explicit expected full SHA-256; no app launch without bound candidate identity');
  const expectedFilmSha256 = path.basename(films[map], '.mov');
  if (sha256(films[map]) !== expectedFilmSha256) throw Error('Pinned reference film bytes do not match expected identity');
  const exeSha256 = sha256(exe);
  const label = flag('--label', `${map}-${plan}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const dataDir = path.resolve(flag('--data-dir', path.join(root, '.local-smoke/fidelity-continuation/app-data')));
  fs.mkdirSync(path.join(outDir, 'scripts'), {recursive: true});
  fs.mkdirSync(path.join(outDir, 'runs'), {recursive: true});
  const settings = {label, map, plan, seconds: Number(flag('--seconds', 60)), diagnostic: plan === 'diagnostic', diagSeconds: Number(flag('--diag-seconds', 30)), groupingProbe: has('--grouping-probe'), materialProbe: has('--material-probe'),
    warmup: has('--warmup') || /(?:^|-)WARMUP-/.test(label), expectedArchiveSha256, expectedFilmSha256,
    cameras: flag('--cameras') ? flag('--cameras').split(',') : undefined, windowStart: flag('--window-start') ? Number(flag('--window-start')) : undefined,
    machineStart: map === 'cyberdyne' && plan === 'transitions' ? 1000 : undefined, budgetMs: Number(flag('--budget', 600)) * 1000,
    povSwitches: has('--pov-switches'), gpuSegments: has('--gpu-segments'), glFrames: Number(flag('--gl-frames', 6)), glMaxRecords: Number(flag('--gl-max-records', 20000))};
  if (has('--expected-canvas')) { const size = /^(\d+)x(\d+)$/.exec(flag('--expected-canvas')); if (!size || Number(size[1]) < 1 || Number(size[2]) < 1) throw Error('--expected-canvas WxH requires positive dimensions'); settings.expectedCanvas = {width: Number(size[1]), height: Number(size[2])}; }
  if(has('--canvas')){const size=/^(\d+)x(\d+)$/.exec(flag('--canvas'));if(!size||Number(size[1])<1||Number(size[2])<1)throw Error('--canvas WxH requires positive dimensions');settings.canvas={width:Number(size[1]),height:Number(size[2])};if(settings.expectedCanvas&&(settings.expectedCanvas.width!==settings.canvas.width||settings.expectedCanvas.height!==settings.canvas.height))throw Error('--canvas and --expected-canvas differ');settings.expectedCanvas={...settings.canvas};}
  // --render-scale S: the app's 3D resolution share (0.25..1). The world canvas backing becomes
  // floor(canvas x S); an explicit --canvas assertion is scaled to match.
  if(has('--render-scale')){const s=Number(flag('--render-scale'));if(!(s>=.25&&s<=1))throw Error('--render-scale must be in [0.25, 1]');settings.renderScale=s;if(settings.canvas)settings.expectedCanvas={width:Math.floor(settings.canvas.width*s),height:Math.floor(settings.canvas.height*s)};}
  if (settings.gpuSegments && plan !== 'diagnostic') throw Error('--gpu-segments requires --plan diagnostic');
  if (![settings.seconds, settings.diagSeconds, settings.budgetMs].every(n => Number.isFinite(n) && n > 0)) throw Error('measurement durations and budget must be positive');
  const script = path.join(outDir, 'scripts', label + '.js');
  // Runtime-injected optimization candidates (diagnostic A/B only; never a packaged result).
  const candidates = (flag('--candidates') || '').split(',').filter(Boolean); settings.candidates = candidates;
  if (candidates.length && plan !== 'diagnostic' && plan !== 'glstate') throw Error('--candidates is diagnostic-only');
  let prefix = '';
  if(has('--process-qos')){settings.processQos=flag('--process-qos');if(plan!=='diagnostic'||!['observe','high'].includes(settings.processQos))throw Error('--process-qos requires diagnostic and observe/high');}
  if(has('--architecture')){
    settings.architecture=flag('--architecture');
    if(!['diagnostic','glstate'].includes(plan)||!['audit','no-readiness','no-world','no-world-or-readiness','no-gpu-draw','cpu-audit','no-map-submit','no-three-submit','no-object-lighting'].includes(settings.architecture))throw Error('--architecture requires diagnostic/glstate plan and a known experiment');
    prefix+=`window.__pArchitecture=(${require('./architecture-ablation.cjs').installArchitectureAblation.toString()});\n`;
    if(['cpu-audit','no-map-submit','no-three-submit','no-object-lighting'].includes(settings.architecture))prefix+=`window.__pArchitecture=(${require('./bottleneck-probe.cjs').installBottleneckProbe.toString()});\n`;
  }
  if (settings.gpuSegments || plan === 'glstate') { const I = require('./gl-instruments.cjs'); prefix += `window.__pGl={installGpuSegments:(${I.installGpuSegments}),installGlStateRecorder:(${I.installGlStateRecorder}),compareRecordedFrames:(${I.compareRecordedFrames})};\n`; }
  if (candidates.includes('grouping')) prefix += `window.__pInstallGrouping=(${require('./map-grouping.cjs').installIncrementalGrouping.toString()});\n`;
  fs.writeFileSync(script, prefix + `window.__pSettings=${JSON.stringify(settings)};\nwindow.__pEvaluateFullSceneReadiness=${evaluateFullSceneReadiness.toString()};\n(${pageHarness.toString()})();\n`);
  const report = path.join(outDir, 'runs', label + '.json');
  if (fs.existsSync(report)) throw Error('report already exists; use a fresh label/output directory: ' + report);
  let others = processSnapshot();
  // Timed runs must not overlap another viewer instance: wait (bounded) for it to exit.
  if (!others) throw Error('Cannot establish exclusive viewer ownership');
  for (let i = 0; i < 120 && others?.some(x => x.startsWith('MCCTheaterViewer')) && has('--wait-for-idle'); i++) {
    await new Promise(r => setTimeout(r, 10000)); others = processSnapshot();
  }
  if (!others) throw Error('Cannot establish exclusive viewer ownership');
  if (others.some(x => x.startsWith('MCCTheaterViewer'))) throw Error('Another viewer is running: ' + others.join(', '));
  // --window WxH@X,Y pins the host's persisted window placement (data-dir settings.json)
  // so before/after runs render the same canvas size. The value is recorded in pRun.
  let windowPlacement = null;
  {
    const m = /^(\d+)x(\d+)@(-?\d+),(-?\d+)$/.exec(flag('--window', '1440x960@1877,164'));
    if (!m) throw Error('--window WxH@X,Y');
    const [w, h, x, y] = m.slice(1).map(Number), file = path.join(dataDir, 'settings.json');
    fs.mkdirSync(dataDir, {recursive: true});
    const settingsDoc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    settingsDoc.windowPlacement = {left: x, top: y, right: x + w, bottom: y + h, maximized: false};
    fs.writeFileSync(file, JSON.stringify(settingsDoc)); windowPlacement = settingsDoc.windowPlacement;
  }
  const env = {...process.env};
  if ((has('--cdp-profile') || has('--cdp-cpu-only')) && has('--cdp-memory')) throw Error('--cdp-profile and --cdp-memory share the debugging port; run them separately');
  if (has('--cdp-profile') || has('--cdp-cpu-only') || has('--cdp-memory') || settings.architecture) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9231';
  const before = cpuTimes(), gpuBefore = gpuSnapshot(), startedAt = new Date().toISOString(), t0 = Date.now();
  const hidden = has('--hidden');
  const child = spawn(exe, [...(plan==='cold'?[]:['--require-current-scene']), '--data-dir', dataDir, '--film', films[map], '--focused-smoke-report', report, '--follow-smoke-script', script], {env, windowsHide: hidden, stdio: 'ignore'});
  const qosHelper=settings.processQos?spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'desktop/diagnostics/process-qos.ps1'),'-ViewerProcessId',String(child.pid),'-LogPath',path.join(outDir,'runs',label+'-qos.jsonl'),...(settings.processQos==='high'?['-High']:[])],{stdio:'inherit',windowsHide:true}):null;
  if(qosHelper)child.once('exit',()=>qosHelper.kill());
  const architectureHelper=settings.architecture?spawn(process.execPath,[path.join(root,'desktop/diagnostics/architecture-cdp.mjs')],{stdio:'inherit',windowsHide:true}):null;
  if(architectureHelper)child.once('exit',()=>architectureHelper.kill());
  let timedOut = false, spawnError = null;
  const childDone = new Promise(r => { child.once('exit', r); child.once('error', e => { spawnError = String(e); r(null); }); });
  const killer = setTimeout(() => { timedOut = true; try { child.kill(); } catch {} }, settings.budgetMs + 120000);
  let profilerDone = null;
  if (has('--cdp-profile') || has('--cdp-cpu-only')) { const profiler = spawn(process.execPath, [path.join(root, 'desktop/diagnostics/cdp-profile.mjs'), path.join(outDir, 'runs', label), '20', ...(has('--cdp-cpu-only') ? ['cpu-only'] : [])], {stdio: 'inherit'}); profilerDone = new Promise(r => profiler.on('exit', r)); }
  // Memory run: forced GCs pause the page, so its pacing numbers are not acceptance data.
  if (has('--cdp-memory')) { const profiler = spawn(process.execPath, [path.join(root, 'desktop/diagnostics/memory-profile.mjs'), path.join(outDir, 'runs', label), String(Math.max(30, settings.seconds - 10)), String(child.pid), flag('--gc-every', '30'), flag('--promoted-seconds', '60')], {stdio: 'inherit'}); profilerDone = new Promise(r => profiler.on('exit', r)); }
  const midGpu = [];
  const sampler = setInterval(() => { const g = gpuSnapshot(); if (g && midGpu.length < 40) midGpu.push(g + ' | fg=' + foregroundSnapshot()); }, 15000);
  const code = await childDone;
  clearInterval(sampler); clearTimeout(killer);
  if (profilerDone) await profilerDone;
  const after = cpuTimes();
  const meta = {label, map, plan, exe, exeSha256, expectedArchiveSha256, expectedFilmSha256, dataDir, film: films[map], exitCode: code, timedOut, spawnError, startedAt, wallSeconds: (Date.now() - t0) / 1000,
    machineCpuBusyPercent: cpuBusy(before, after), processesAtLaunch: others, windowPlacement, gpuBefore, gpuDuring: midGpu, windowMode: hidden ? 'hidden (windowsHide)' : 'normal visible window',
    host: {cpu: os.cpus()[0].model, logical: os.cpus().length, totalMemGiB: Math.round(os.totalmem() / 2 ** 30)}};
  let doc = null; try { doc = JSON.parse(fs.readFileSync(report, 'utf8')); } catch (e) { meta.reportError = String(e); }
  if(settings.processQos){
    try{meta.processQos=fs.readFileSync(path.join(outDir,'runs',label+'-qos.jsonl'),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));}catch{meta.processQos=[];}
    if(!meta.processQos.some(row=>row.name==='msedgewebview2.exe'&&(settings.processQos!=='high'||row.applied===true))){if(doc?.followCamera?.perf)doc.followCamera.perf.errors.push('QoS experiment did not instrument a WebView process');}
  }
  const resultVerdict = evaluatePlaybackResult(doc?.followCamera?.perf);
  const behavior = evaluateProcessReport(doc, {exitCode: code, timedOut, spawnError}, resultVerdict);
  const identity = evaluatePlaybackAppIdentity(doc, {archiveSha256: expectedArchiveSha256, filmSha256: expectedFilmSha256, executable: exe, dataRoot: dataDir});
  const verdict = {passed: behavior.passed && identity.passed, appAcceptance: behavior.passed && identity.passed && resultVerdict.scope==='renderer pacing acceptance', failures: [...behavior.failures, ...identity.failures], identity};
  if (doc) { doc.pRun = meta; doc.acceptance = {...verdict, scope: resultVerdict.scope}; fs.writeFileSync(report, JSON.stringify(doc)); }
  else fs.writeFileSync(report, JSON.stringify({pRun: meta}));
  const perf = doc?.followCamera?.perf;
  console.log(JSON.stringify({label, exit: code, ok: doc?.ok, verdict, scope: resultVerdict.scope, wall: meta.wallSeconds, cpuBusy: meta.machineCpuBusyPercent, errors: perf?.errors, env: perf?.env && {dpr: perf.env.dpr, window: perf.env.window, canvas: perf.env.canvas, visibility: perf.env.visibility},
    windows: perf?.windows?.map(w => ({name: w.name, fps: w.uniqueCompletionsPerSec, p50: w.intervalMs.p50, p95: w.intervalMs.p95, p99: w.intervalMs.p99, max: w.intervalMs.max, low1: w.onePercentLowFps, o16: w.over16_67, o33: w.over33_33, o50: w.over50, lag: w.replayLag.deficitTicks, raf: w.parentRafPerSec, render: w.parentRenderMs.p95}))}, null, 1));
  process.exitCode = verdict.passed ? 0 : 1;
}

function summarize() {
  const dir = path.join(outDir, 'runs');
  const rows = [], documents = [], readFailures = [];
  for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => f.endsWith('.json')).sort()) {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '')); }
    catch (e) { readFailures.push(f + ': invalid report: ' + e); continue; }
    documents.push(doc);
    const perf = doc.followCamera?.perf, meta = doc.pRun || {};
    for (const w of perf?.windows || []) {
      // Malformed windows are rejected by evaluateMatrixSuite; do not crash while rendering their summary.
      if (!w?.name || !w.intervalMs || !w.replayLag || !w.trace || !w.requestedMinusRenderedTicks || !w.parentRenderMs || !w.childDrawMs) continue;
      const gate = evaluateSteadyWindow(w).passed;
      rows.push({run: meta.label || f, map: meta.map, plan: meta.plan, exeSha256: meta.exeSha256?.slice(0, 12), archive: perf?.env?.build?.archiveSha256?.slice(0, 12), candidate: perf?.env?.candidateGrouping ? 'runtime-injected P-3 candidate' : undefined, cpuBusy: meta.machineCpuBusyPercent, processes: meta.processesAtLaunch, foreground: [...new Set((meta.gpuDuring || []).map(x => x.split('fg=')[1]).filter(Boolean))],
        window: w.name, camera: w.camera, focus: w.focus, startClock: w.startClock, endClock: w.endClock, elapsedS: w.elapsedMs / 1000,
        fps: w.uniqueCompletionsPerSec, displayEligibleFps: w.displayEligibleNewFramesPerSec, rafHz: w.parentRafPerSec,
        p50: w.intervalMs.p50, p95: w.intervalMs.p95, p99: w.intervalMs.p99, max: w.intervalMs.max, low1: w.onePercentLowFps,
        o16: w.over16_67, o33: w.over33_33, o50: w.over50, longestRepeat: w.longestRepeatedFrameMs, leadIn: w.leadInMs,
        lagP95: w.requestedMinusRenderedTicks.p95, lagMax: w.requestedMinusRenderedTicks.max, replayDeficit: w.replayLag.deficitTicks, deficitSlope: w.replayLag.deficitSlopeTicksPerSec,
        orphans: w.trace.orphans, duplicates: w.trace.duplicates, dropped: w.trace.dropped, parentRenderP95: w.parentRenderMs.p95, parentRenderMax: w.parentRenderMs.max,
        childDrawP95: w.childDrawMs.p95, longTasks: w.longTasks, heap: w.heapMiB && {start: w.heapMiB.start, end: w.heapMiB.end, drops: w.heapMiB.drops},
        canvas: perf?.env?.canvas ? perf.env.canvas.width + 'x' + perf.env.canvas.height : null, windowPlacement: meta.windowPlacement ?? null, scheduling: w.scheduling,
        unaccountedStalls: w.unaccountedStallCount ?? w.stalls.filter(s => !s.accountedBy).length, recovery: w.recovery?.length ? w.recovery.map(r => ({kind: r.kind, firstFrameMs: r.firstFrameMs, stableMs: r.stableMs})) : undefined,
        gpu: w.gpu ? {timeElapsedP95: w.gpu.timeElapsedMs.p95, timeElapsedMax: w.gpu.timeElapsedMs.max, fenceP95: w.gpu.fenceLatencyMs.p95} : undefined,
        gate: w.plan === 'steady' ? gate : 'n/a (not a steady acceptance window)'});
    }
  }
  const agg = (prefix) => { const out = {}; for (const r of rows.filter(r => r.run.startsWith(prefix) && r.plan === 'steady')) { const k = r.map + ':' + r.camera; (out[k] ??= []).push(r); }
    return Object.fromEntries(Object.entries(out).map(([k, rs]) => [k, {repeats: rs.length, fps: rs.map(r => r.fps), p95: rs.map(r => r.p95), p99: rs.map(r => r.p99), max: rs.map(r => r.max), low1: rs.map(r => r.low1), over33: rs.map(r => r.o33), gatePassed: rs.filter(r => r.gate === true).length}])); };
  const verdict = evaluateMatrixSuite(documents, {repeats: Number(flag('--repeats', 3)), parts: flag('--parts', 'warmup,steady,death,transitions,cold').split(',')});
  verdict.failures.push(...readFailures); if (readFailures.length) { verdict.passed = false; verdict.fullAcceptance = false; }
  const outFile = path.join(outDir, 'summary.json');
  fs.mkdirSync(outDir, {recursive: true});
  fs.writeFileSync(outFile, JSON.stringify({schema: 'mcc-p-playback-summary/v1', generatedAt: new Date().toISOString(),
    verdict, gate: '>=60 unique renderer completions/s, p95 interval <=16.67 ms, zero unaccounted stalls >33.33 ms, replay deficit <=2 ticks and loss slope <=2 ticks/minute (renderer-side; displayed pacing unverified)',
    onePercentLowFormula: '1000 / mean of the slowest ceil(1%) genuine completion intervals', baselineSteady: agg('base-'), finalSteady: agg('final-'),
    acceptSteady: agg('ACCEPT-'), contendedSteady: agg('CONTENDED-'), rows}, null, 1));
  console.log(rows.map(r => [r.run.padEnd(34), r.window.padEnd(24), String(r.fps).padStart(7), String(r.p95).padStart(8), String(r.p99).padStart(8), String(r.max).padStart(8), String(r.low1).padStart(6), String(r.o33).padStart(4), String(r.replayDeficit).padStart(6), r.gate].join(' ')).join('\n'));
  console.log(JSON.stringify({verdict, summary: outFile}, null, 1));
  process.exitCode = verdict.passed ? 0 : 1;
}

// compare-glstate <a.json> <b.json> [--unordered-fb framebufferN[,..]|auto-depth]
// Compares the last recorded frame per camera. auto-depth treats framebuffers drawn
// only at the 1024x1024 sun-shadow viewport as order-independent (P-16 depth pass).
function compareGlstate() {
  const {compareRecordedFrames} = require('./gl-instruments.cjs');
  const [fa, fb] = args.slice(1, 3), load = f => JSON.parse(fs.readFileSync(f, 'utf8')).followCamera?.perf?.glstate;
  const A = load(fa), B = load(fb); if (!A || !B) throw Error('both reports need a glstate plan result');
  const opt = flag('--unordered-fb', ''), rows = [];
  for (const a of A) {
    const b = B.find(x => x.camera === a.camera && x.clock === a.clock); if (!b) { rows.push({camera: a.camera, equal: false, reason: 'missing in b'}); continue; }
    const fa1 = a.frames.at(-1), fb1 = b.frames.at(-1);
    let unordered = opt && opt !== 'auto-depth' ? opt.split(',') : [];
    if (opt === 'auto-depth') { const byFb = new Map(); for (const r of [...fa1.records, ...fb1.records]) { const s = byFb.get(r.fb) ?? new Set(); s.add(r.vp); byFb.set(r.fb, s); } unordered = [...byFb].filter(([, vps]) => vps.size === 1 && vps.has('0,0,1024,1024')).map(([f]) => f); }
    const fbCounts = {}; for (const r of fa1.records) fbCounts[r.fb + '@' + r.vp] = (fbCounts[r.fb + '@' + r.vp] || 0) + 1;
    rows.push({camera: a.camera, clock: a.clock, recordsA: fa1.records.length, recordsB: fb1.records.length, overflow: [a.overflow, b.overflow], unordered, framebuffers: fbCounts, ...compareRecordedFrames(fa1, fb1, {unorderedFramebuffers: unordered})});
  }
  console.log(JSON.stringify(rows, null, 1));
  if (rows.some(r => !r.equal)) process.exitCode = 1;
}

if (args[0] === 'run') await run();
else if (args[0] === 'summarize') summarize();
else if (args[0] === 'compare-glstate') compareGlstate();
else if (args[0] === 'verify-report') {
  let doc = null; try { doc = JSON.parse(fs.readFileSync(args[1], 'utf8').replace(/^\uFEFF/, '')); } catch {}
  const m = doc?.pRun ?? {}, resultVerdict=evaluatePlaybackResult(doc?.followCamera?.perf),behavior = evaluateProcessReport(doc, {exitCode: m.exitCode, timedOut: m.timedOut, spawnError: m.spawnError}, resultVerdict);
  const bindingRequested = has('--archive-sha') || has('--exe') || has('--data-dir') || has('--map');
  const identity = evaluatePlaybackAppIdentity(doc, {archiveSha256: flag('--archive-sha'), filmSha256: films[flag('--map')] ? path.basename(films[flag('--map')], '.mov') : null, executable: flag('--exe'), dataRoot: flag('--data-dir')});
  const verdict = {passed: behavior.passed && (!bindingRequested || identity.passed), appAcceptance: behavior.passed && identity.passed && resultVerdict.scope==='renderer pacing acceptance', scope: bindingRequested ? 'explicit candidate identity and report assertions' : 'behavioral report diagnostic; expected identity not bound', failures: [...behavior.failures, ...(bindingRequested ? identity.failures : [])], identity};
  console.log(JSON.stringify(verdict, null, 1)); process.exitCode = verdict.passed ? 0 : 1;
}
else console.log('usage: run --map cyberdyne|construct --plan steady|transitions|cold|diagnostic | summarize');
