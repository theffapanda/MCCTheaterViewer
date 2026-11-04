// Report-only acceptance rules. These functions never launch a viewer or change runtime state.
// evaluateAcceptedState is also serialized into the focused app harness: keep it self-contained.
import path from 'node:path';

export function evaluateAcceptedAppIdentity(doc, expected = {}) {
  const failures = [], observed = doc?.followCamera?.perf?.observedIdentity;
  const normalize = value => typeof value === 'string' && value.length ? path.resolve(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : null;
  const bound = ['archiveSha256', 'filmSha256', 'executable', 'dataRoot'].every(k => typeof expected[k] === 'string' && expected[k].length > 0);
  if (!bound) return {passed: false, bound: false, failures: ['expected archive, film, executable and data-root identities are required for app acceptance']};
  if (!/^[a-f0-9]{64}$/i.test(expected.archiveSha256) || typeof observed?.archiveSha256 !== 'string' || observed.archiveSha256.toLowerCase() !== expected.archiveSha256.toLowerCase()) failures.push('observed archive identity missing or mismatched');
  if (!/^[a-f0-9]{64}$/i.test(expected.filmSha256) || typeof observed?.filmSha256 !== 'string' || observed.filmSha256.toLowerCase() !== expected.filmSha256.toLowerCase()) failures.push('observed film identity missing or mismatched');
  if (!normalize(doc?.executable) || normalize(doc.executable) !== normalize(expected.executable)) failures.push('host executable path missing or mismatched');
  if (!normalize(doc?.dataRoot) || normalize(doc.dataRoot) !== normalize(expected.dataRoot)) failures.push('host data-root path missing or mismatched');
  return {passed: failures.length === 0, bound: true, failures};
}

export function evaluatePlaybackAppIdentity(doc, expected = {}) {
  const env = doc?.followCamera?.perf?.env;
  return evaluateAcceptedAppIdentity({...doc, followCamera: {perf: {observedIdentity: {
    archiveSha256: env?.build?.archiveSha256, filmSha256: env?.filmSha256
  }}}}, expected);
}

export function evaluateAcceptedState(result) {
  const failures = [], need = (condition, message) => { if (!condition) failures.push(message); };
  const positive = n => Number.isInteger(n) && n > 0;
  need(result?.schema === 'mcc-a-app-accepted-state/v1', 'accepted-state result missing or wrong schema');
  need(Array.isArray(result?.errors) && result.errors.length === 0, 'execution errors or missing errors array');
  const c = result?.checks ?? {}, expected = c.expected ?? {}, transfer = c.transferSwitch ?? {};
  const references = {
    construct: {film: '93aa65da0012d56b7e753f1d5684e1157ae71865622d8d40535e19b79f963b8a', recorder: 20, transfers: [[7,1602,19147,1669,1669,20137],[16,2960,38735,3027,3026,40014],[44,5904,85410,5971,5971,87091],[16,7443,123908,7510,7510,124964],[78,7930,130726,7997,7997,131652],[124,12436,218854,12503,12502,220770],[122,12664,224263,12731,12731,225944],[124,13098,232146,13165,13164,232964],[129,13585,239846,13652,13652,241127]]},
    cyberdyne: {film: '6eef7f40ef7d73bc93d3a5111269d37f68fd45ebe3e212474b3c4d679eccb066', recorder: 32, transfers: [[46,10117,157495,10184,10184,158566]]}
  }, reference = references[c.film?.map];
  need(!!reference && c.film?.sha256 === reference.film, 'pinned film identity not verified');
  need(c.scene?.identityOk === true, 'weapon-state/map identity not verified');
  need(positive(expected.nativeDerivedEventReloads), 'no native-derived event reload coverage');
  need(!!reference && expected.transferCases === reference.transfers.length && transfer.checked === reference.transfers.length, 'pinned transfer coverage incomplete');
  need(positive(transfer.checked) && transfer.actorsInFrame === transfer.checked, 'transfer action missing from a submitted frame');
  need(transfer.nativeTransferred === transfer.checked && transfer.filmPhaseSwitched === transfer.checked, 'native transfer or recorded presentation boundary failed');
  need(transfer.knownOneTickDifferences === (c.film?.map === 'construct' ? 3 : 0), 'known transfer disagreements changed');
  need(Array.isArray(transfer.rows) && transfer.rows.length === transfer.checked, 'transfer rows missing');
  const seenTransfers = new Set();
  for (const row of transfer.rows ?? []) {
    const key = [row.track, row.start?.[0], row.start?.[1], row.transferTick, row.refillKey?.[0], row.refillKey?.[1]].join(':');
    need(reference?.transfers.some(pin => pin.join(':') === key) && !seenTransfers.has(key), 'unknown or duplicate pinned transfer: ' + key);seenTransfers.add(key);
    need(row.inFrame === true && row.before?.mag === 'native-derived' && row.before?.magTransferred === false && row.at?.magTransferred === true &&
      row.at?.mag === 'native-derived' && row.at?.roundsLoadedSource === 'native-derived' &&
      row.filmBefore?.phase === 'reload' && row.filmBefore?.transferred === false && row.filmAt?.phase === 'recovery' && row.filmAt?.transferred === true &&
      row.filmBefore?.src === 'film-replicated' && row.filmAt?.src === 'film-replicated', `incorrect native/film transfer state for track ${row.track}@${row.transferTick}`);
  }
  const magazine = c.magazineProvenance ?? {};
  const plannedMagazine = Math.min(12, expected.nativeDerivedEventReloads ?? 0);
  need(positive(plannedMagazine) && magazine.sampled === plannedMagazine, 'incomplete magazine sample coverage');
  need(magazine.bySource?.['native-derived'] === magazine.sampled &&
    Object.keys(magazine.bySource ?? {}).every(k => k === 'native-derived'), 'missing or unexpected magazine provenance');
  const recorder = c.recorder ?? {};
  need(!!reference && expected.recorderReloads === reference.recorder && recorder.checked === reference.recorder,
    'pinned recorder reload coverage incomplete');
  need(Array.isArray(recorder.rows) && recorder.rows.length === recorder.checked, 'recorder rows missing');
  for (const row of recorder.rows ?? []) need(row.inFrame === true && row.source === 'native-derived' &&
    /^film-anchored:/.test(row.startSource ?? '') && /control queue.*not traced/.test(row.startUnresolved ?? ''),
    `missing recorder action or timing provenance for track ${row.track}@${row.start?.[0]}`);
  const seek = c.seekConsistency ?? {};
  need(positive(seek.ticks), 'no seek coverage');
  need(seek.visits === seek.ticks * 3, 'not every planned seek visit completed');
  need(seek.mismatches === 0, 'seek state mismatch');
  if (result?.incomplete === true) failures.push('execution budget exhausted');
  return {passed: failures.length === 0, failures, scope: 'accepted-state app assertions; native matching unverified'};
}

export function evaluateProcessReport(doc, {exitCode, timedOut = false, spawnError = null} = {}, resultVerdict) {
  const failures = [];
  if (exitCode !== 0) failures.push(`child exit was ${String(exitCode)}`);
  if (timedOut) failures.push('child timed out');
  if (spawnError) failures.push(`child launch failed: ${spawnError}`);
  if (doc?.ok !== true) failures.push('focused report missing, malformed or not ok');
  if (doc?.followCamera?.passed !== true) failures.push('focused check did not pass');
  if (resultVerdict?.passed !== true) failures.push(...(resultVerdict?.failures ?? ['result assertions missing']));
  return {passed: failures.length === 0, failures};
}

export function evaluateSteadyWindow(w) {
  const failures = [], need = (v, m) => { if (!v) failures.push(m); };
  need(Number.isFinite(w?.uniqueCompletionsPerSec) && w.uniqueCompletionsPerSec >= 60, 'unique renderer completions <60/s or missing');
  need(Number.isFinite(w?.intervalMs?.p95) && w.intervalMs.p95 <= 1000 / 60, 'p95 frame interval >16.67 ms or missing');
  need(w?.unaccountedStallCount === 0, 'unexplained stalls or missing stall count');
  need(Number.isFinite(w?.replayLag?.deficitTicks) && w.replayLag.deficitTicks <= 2, 'replay deficit >2 ticks or missing');
  // The measured slope is actual minus expected clock progression: negative means accumulating lag.
  need(Number.isFinite(w?.replayLag?.deficitSlopeTicksPerSec) && w.replayLag.deficitSlopeTicksPerSec >= -2 / 60,
    'accumulating replay lag (>2 ticks/minute) or missing slope');
  return {passed: failures.length === 0, failures};
}

// Also serialized into the performance page harness; keep this function self-contained.
export function evaluateFullSceneReadiness(evidence, expectedMapHash) {
  const failures = [], need = (value, message) => { if (!value) failures.push(message); };
  const e = evidence ?? {}, m = e.manifest ?? {}, p = e.preparation ?? {}, l = e.lighting ?? {};
  need(typeof e.sourceUrl === 'string' && e.sourceUrl.length > 0 && p.url === e.sourceUrl, 'loaded scene URL missing or differs from requested source');
  need(m.schema === 'mcc-local-scene/v1' && m.full === true && m.nativeLightingQuerySchema === 'mcc-native-lighting-query/v1', 'full native scene manifest missing');
  need(/^[a-f0-9]{64}$/i.test(expectedMapHash ?? '') && m.sourceMapHash === expectedMapHash, 'full scene map identity missing or mismatched');
  for (const key of ['resourcesReady', 'programsReady', 'initialReady', 'currentReady']) need(p[key] === true, key + ' not ready');
  need(e.ready === true && e.pending === false && e.visualsLoading === false, 'presented visuals not settled');
  need(l.mode === 'authored-postprocess' && l.objectsState === 'ready', 'full object lighting not ready');
  need(l.pendingMaterials === 0, 'object materials pending or coverage missing');
  need(Number.isFinite(l.exposure) && l.exposure > 0, 'positive finite exposure missing');
  return {passed: failures.length === 0, failures};
}

export function evaluatePlaybackResult(perf, {performanceGate = true} = {}) {
  const failures = [], need = (v, m) => { if (!v) failures.push(m); };
  const s = perf?.settings ?? {}, windows = Array.isArray(perf?.windows) ? perf.windows : [], plan = s.plan;
  need(perf?.schema === 'mcc-p-playback-matrix/v1', 'playback report missing or wrong schema');
  need(Array.isArray(perf?.errors) && perf.errors.length === 0, 'execution errors or missing errors array');
  need(Array.isArray(perf?.browserErrors) && perf.browserErrors.length === 0, 'browser errors or missing browser-errors array');
  need(['construct', 'cyberdyne', 'guardian'].includes(s.map), 'unknown map');
  need(['steady', 'diagnostic', 'transitions', 'cold', 'glstate'].includes(plan), 'unknown plan');
  const requestedCameras = s.cameras ?? (plan === 'glstate' ? ['first', 'orbit'] : ['first', 'orbit', 'follow']);
  const cameras = Array.isArray(requestedCameras) ? requestedCameras : [];
  need(cameras.length > 0 && cameras.every(c => ['first', 'orbit', 'follow'].includes(c)) && new Set(cameras).size === cameras.length, 'invalid or duplicate cameras');
  const seconds = s.diagnostic ? (s.diagSeconds ?? 30) : (s.seconds ?? 60);
  need(Number.isFinite(seconds) && seconds > 0, 'invalid measurement duration');
  const warmup = s.warmup === true || /(?:^|-)WARMUP-/.test(s.label ?? '');
  if (plan === 'steady' && !warmup) need(seconds >= 60, 'steady acceptance needs at least 60 seconds');
  const expected = plan === 'cold' ? [{camera: 'first', prefix: 'cold-first@', ms: seconds * 1000}, {camera: 'orbit', prefix: 'cold-second-use-orbit@', ms: seconds * 1000}]
    : plan === 'transitions' ? [{camera: 'mixed', prefix: 'transitions@', ms: 93000}, ...(s.map === 'cyberdyne' ? [{camera: 'orbit', prefix: 'machine-orbit@', ms: seconds * 1000}] : [])]
    : cameras.map(camera => ({camera, prefix: camera + '@', ms: seconds * 1000}));
  if (plan === 'glstate') {
    const captures = Array.isArray(perf?.glstate) ? perf.glstate : [];
    need(Array.isArray(perf?.glstate) && captures.length === cameras.length, 'incomplete GL-state camera coverage');
    for (const camera of cameras) {
      const rows = captures.filter(x => x?.camera === camera), r = rows[0];
      need(rows.length === 1 && r?.overflow === 0 && Array.isArray(r.frames) && r.frames.length > 0 && r.frames.every(f => Array.isArray(f?.records) && f.records.length > 0), `incomplete/overflowed GL-state capture: ${camera}`);
      failures.push(...evaluateFullSceneReadiness(r?.sceneReadiness, perf?.env?.mapSha256).failures.map(f => camera + ': ' + f));
    }
  } else {
    need(Array.isArray(perf?.windows), 'measurement windows missing or not an array');
    need(windows.length === expected.length, `expected ${expected.length} measurement windows, got ${windows.length}`);
    for (const e of expected) {
      const matches = windows.filter(w => w?.camera === e.camera && typeof w.name === 'string' && w.name.startsWith(e.prefix)), w = matches[0];
      need(matches.length === 1, `missing or duplicate window: ${e.prefix}`);
      if (!w) continue;
      const prefix = w.name + ': ';
      need(w.plan === plan, prefix + 'plan mismatch');
      if(Object.hasOwn(w,'glValidation'))need(w.glValidation?.before===0&&w.glValidation?.after===0&&w.glValidation?.contextLost===false,prefix+'WebGL error or context loss');
      need(w.endedEarly == null, prefix + 'ended early');
      need(Number.isFinite(w.elapsedMs) && w.elapsedMs >= e.ms - 1, prefix + 'measurement duration incomplete');
      need(Number.isInteger(w.genuineCompletions) && w.genuineCompletions > 1 && w.intervalMs?.n > 0, prefix + 'missing frame samples');
      need(w.trace?.orphans === 0 && w.trace?.dropped === 0, prefix + 'orphaned/dropped trace events or missing counters');
      need(w.hiddenRafs === 0, prefix + 'hidden during measurement or visibility missing');
      const canvas = w.canvas;
      need(canvas?.start?.width > 0 && canvas?.start?.height > 0 && canvas.changedFrames === 0 && canvas.end?.width === canvas.start.width && canvas.end?.height === canvas.start.height, prefix + 'measured canvas missing or changed during window');
      need(canvas?.start?.width === perf?.env?.canvas?.width && canvas?.start?.height === perf?.env?.canvas?.height, prefix + 'window canvas differs from reported environment');
      if (s.expectedCanvas) need(canvas?.start?.width === s.expectedCanvas.width && canvas?.start?.height === s.expectedCanvas.height, prefix + 'canvas differs from explicitly requested size');
      // Cold-first deliberately includes preview/upgrade work. Every other window must start full,
      // retain that source through measurement, and finish bound to the same loaded scene.
      if (!(plan === 'cold' && e.prefix === 'cold-first@')) {
        const scene = w.sceneReadiness;
        failures.push(...evaluateFullSceneReadiness(scene?.start, perf?.env?.mapSha256).failures.map(f => prefix + f));
        need(scene?.sourceChanges === 0 && !!scene?.start?.sourceUrl && scene?.endSourceUrl === scene.start.sourceUrl && scene?.endLoadedUrl === scene.start.sourceUrl, prefix + 'full scene changed or lost binding during measurement');
      } else need(w.sceneReadiness?.scope === 'cold-first-includes-preview-and-upgrade', prefix + 'cold preview scope missing');
      if (e.camera === 'mixed') {
        const kinds = ['seek-forward', 'seek-reverse', 'camera-first-to-orbit', 'camera-orbit-to-follow', 'camera-follow-to-first', 'seek-forward-small'];
        const recovery = Array.isArray(w.recovery) ? w.recovery : [];
        need(recovery.length === 12 && kinds.every(k => recovery.filter(r => r?.kind === k).length === 2), prefix + 'transition actions incomplete');
        need(Array.isArray(w.recovery) && recovery.every(r => Number.isFinite(r?.firstFrameMs) && r.firstFrameMs >= 0), prefix + 'missing transition recovery frame');
      }
      if (performanceGate && plan === 'steady' && !warmup) failures.push(...evaluateSteadyWindow(w).failures.map(f => prefix + f));
    }
    if (plan === 'cold') need(Number.isFinite(perf?.cold?.firstVisibleFrameMs) && Number.isFinite(perf?.cold?.fullReadyAfterWindowMs), 'cold readiness milestones incomplete');
  }
  return {passed: failures.length === 0, failures, warmup, scope: plan === 'steady' && !warmup && performanceGate ? 'renderer pacing acceptance' : 'execution and coverage only; pacing not accepted'};
}

export function evaluateMatrixSuite(documents, {repeats = 3, parts = ['warmup', 'steady', 'death', 'transitions', 'cold']} = {}) {
  const failures = [], need = (v, m) => { if (!v) failures.push(m); };
  const allParts = ['warmup', 'steady', 'death', 'transitions', 'cold'];
  need(Number.isInteger(repeats) && repeats >= 3, 'full acceptance requires at least three repeats');
  need(Array.isArray(parts) && parts.length > 0 && parts.every(p => allParts.includes(p)) && new Set(parts).size === parts.length, 'invalid matrix parts');
  parts = Array.isArray(parts) ? parts : [];
  need(Array.isArray(documents) && documents.length > 0, 'no matrix reports');
  const groups = new Map(), labels = new Set(), exes = new Set(), archives = new Set(), canvases = new Set();
  for (const doc of Array.isArray(documents) ? documents : []) {
    const m = doc?.pRun ?? {}, p = doc?.followCamera?.perf, s = p?.settings ?? {}, label = typeof m.label === 'string' ? m.label : '(invalid label)';
    need(!labels.has(label), `duplicate report label: ${label}`); labels.add(label);
    const verdict = evaluateProcessReport(doc, {exitCode: m.exitCode, timedOut: m.timedOut, spawnError: m.spawnError}, evaluatePlaybackResult(p));
    failures.push(...verdict.failures.map(f => label + ': ' + f));
    const identity = evaluatePlaybackAppIdentity(doc, {archiveSha256: m.expectedArchiveSha256, filmSha256: m.expectedFilmSha256, executable: m.exe, dataRoot: m.dataDir});
    failures.push(...identity.failures.map(f => label + ': ' + f));
    need(typeof m.label === 'string' && m.label.length > 0 && s.label === m.label && s.map === m.map && s.plan === m.plan, label + ': run/settings identity mismatch');
    need(!label.startsWith('CONTENDED-'), label + ': contended run cannot count as acceptance');
    const processes = Array.isArray(m.processesAtLaunch) ? m.processesAtLaunch : [];
    need(Array.isArray(m.processesAtLaunch) && processes.every(x => typeof x === 'string'), label + ': process inventory missing or malformed');
    need(!processes.some(x => /^(MCCTheaterViewer|MCC-Win64-Shipping|dotnet|msbuild|SceneExtractor)/i.test(x)), label + ': competing viewer/game/build/export process at launch');
    need(!s.candidates?.length && !s.diagnostic && !s.groupingProbe && !s.materialProbe && !s.gpuSegments, label + ': diagnostic instrumentation/candidate cannot count as acceptance');
    need(typeof m.exeSha256 === 'string' && /^[a-f0-9]{64}$/i.test(m.exeSha256), label + ': full executable identity missing');
    need(typeof p?.env?.build?.archiveSha256 === 'string' && /^[a-f0-9]{64}$/i.test(p.env.build.archiveSha256), label + ': full archive identity missing');
    if (typeof m.exeSha256 === 'string') exes.add(m.exeSha256.toLowerCase());
    if (typeof p?.env?.build?.archiveSha256 === 'string') archives.add(p.env.build.archiveSha256.toLowerCase());
    if (s.plan === 'steady') {
      need(p?.env?.canvas?.width > 0 && p?.env?.canvas?.height > 0, label + ': measured canvas missing');
      if (p?.env?.canvas) canvases.add(p.env.canvas.width + 'x' + p.env.canvas.height);
    }
    const category = s.plan === 'steady' ? (s.warmup || /(?:^|-)WARMUP-/.test(label) ? 'warmup' : s.windowStart === 900 ? 'death' : 'steady') : s.plan;
    need(parts.includes(category), label + ': unexpected plan/category ' + category);
    const key = `${category}:${s.map}`; groups.set(key, (groups.get(key) ?? 0) + 1);
    const cameras = s.cameras ?? ['first', 'orbit', 'follow'];
    if (category === 'steady') need(Array.isArray(cameras) && cameras.join(',') === 'first,orbit,follow', label + ': full steady camera set required');
    if (category === 'death') need(s.map === 'construct' && Array.isArray(s.cameras) && s.cameras.join(',') === 'first,follow', label + ': death window requires Construct first/follow');
  }
  for (const part of parts) for (const map of part === 'death' ? ['construct'] : ['construct', 'cyberdyne']) {
    const expected = part === 'steady' ? repeats : 1, actual = groups.get(`${part}:${map}`) ?? 0;
    need(actual === expected, `${part}:${map}: expected ${expected} runs, got ${actual}`);
  }
  need(exes.size === 1 && archives.size === 1, 'matrix mixes or lacks executable/archive identities');
  need(canvases.size === 1, 'matrix mixes or lacks measured steady canvas sizes');
  const fullMatrix = allParts.every(p => parts.includes(p));
  return {passed: failures.length === 0, fullAcceptance: fullMatrix && failures.length === 0, fullMatrix, failures,
    scope: fullMatrix ? 'complete renderer-side matrix; screen presentation unverified' : 'explicit partial matrix; full acceptance not established'};
}
