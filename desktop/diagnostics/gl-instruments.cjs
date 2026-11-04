'use strict';
// P diagnostic GL instruments for playback-matrix.mjs (diagnostic plans only;
// never installed by acceptance plans). Both installers are self-contained so the
// matrix can inject them into the page with Function.prototype.toString().
//
//   installGpuSegments(gl, ext)  -- one EXT_disjoint_timer_query_webgl2 TIME_ELAPSED
//     query per framebuffer-bind segment of each parent render, aggregated per framebuffer,
//     per framebuffer occurrence within the frame, and as complete per-frame totals, with
//     draw counts. Queries are polled nonblockingly; disjoint frames are discarded and
//     summary().complete is false whenever any record is dropped, invalid or unresolved.
//   installGlStateRecorder(gl, {scope}) -- tracks the complete WebGL2 state that a
//     draw can observe and, while armed and inside scope (e.g. LocalScene.draw),
//     records one canonical string per draw (multi-draw sub-draws expanded, clears
//     included). Frames are compared ordered, or per framebuffer segment as
//     multisets (for order-independent depth-only passes).
//   compareRecordedFrames(a, b, {unorderedFramebuffers}) -- Node/page comparator.
//
//   node desktop/diagnostics/gl-instruments.cjs   (self-tests with a mock WebGL2 context)

// Keys are stable pass identities, not frame positions: the parent render has optional
// passes and variable-length framebuffer ping-pong, so a positional "index:fb" key shifted
// for every later segment and grew without bound (C14: 64 keys full, 32,943 records lost).
// Each segment is aggregated per framebuffer ("fbN") and per occurrence of that framebuffer
// within its frame ("fbN#k"); a frame's total is the sum of its segments, kept only when
// every one of its queries resolved without a disjoint event or a foreign query. Any
// dropped key, invalidated frame or unresolved query makes summary().complete false.
function installGpuSegments(gl, ext, {maxKeys = 256} = {}) {
  const FB = gl.FRAMEBUFFER, DFB = gl.DRAW_FRAMEBUFFER, TE = ext.TIME_ELAPSED_EXT;
  const ids = new WeakMap(), labels=new Map(); let nextId = 1; const fbId = fb => fb ? (ids.get(fb) ?? (ids.set(fb, nextId++), ids.get(fb))) : 0;
  const st = {inFrame: false, active: null, frame: null, fb: null, pending: [], open: new Set(), stats: new Map(), fbStats: new Map(), totals: [], segmentCounts: [],
    frames: 0, completeFrames: 0, invalidFrames: 0, disjoint: 0, conflicts: 0, dropped: 0, ownBegin: false, viewport:null, views:new Map()};
  const orig = {bindFramebuffer: gl.bindFramebuffer, beginQuery: gl.beginQuery, getExtension: gl.getExtension};
  const drawNames = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements'];
  const noteDraw=count=>{if(st.active){st.active.draws+=count;if(st.viewport){let views=st.views.get(st.active.fb);if(!views)st.views.set(st.active.fb,views=new Set());views.add(st.viewport);}}};
  for (const n of drawNames) if (typeof gl[n] === 'function') { orig[n] = gl[n]; gl[n] = function (...a) { noteDraw(1); return orig[n].apply(gl, a); }; }
  if(typeof gl.viewport==='function'){orig.viewport=gl.viewport;gl.viewport=function(...a){const result=orig.viewport.apply(gl,a);st.viewport=a.join(',');return result;};}
  const begin = () => {
    const f = st.frame, id = fbId(st.fb), k = f.occ.get(id) || 0; f.occ.set(id, k + 1); f.queued++;
    const q = gl.createQuery(); st.ownBegin = true; orig.beginQuery.call(gl, TE, q); st.ownBegin = false;
    st.active = {q, frame: f, fb: 'fb' + id, key: 'fb' + id + '#' + k, draws: 0};
  };
  const end = () => { if (!st.active) return; gl.endQuery(TE); st.pending.push(st.active); st.active = null; };
  // A foreign TIME_ELAPSED query cuts the active segment short, so its frame total is untimed.
  gl.beginQuery = function (target, q) { if (target === TE && !st.ownBegin && st.active) { st.conflicts++; st.active.frame.valid = false; end(); } return orig.beginQuery.call(gl, target, q); };
  gl.bindFramebuffer = function (target, fb) {
    const r = orig.bindFramebuffer.call(gl, target, fb);
    if (target === FB || target === DFB) { const changed = fb !== st.fb; st.fb = fb; if (st.inFrame && changed) { end(); begin(); } }
    return r;
  };
  // Multi-draw sub-draws count toward the active segment.
  gl.getExtension = function (name) {
    const e = orig.getExtension.call(gl, name);
    if (name === 'WEBGL_multi_draw' && e && !e.__pSegments) for (const k of Object.keys(Object.getPrototypeOf(e) || {}).concat(Object.keys(e))) if (typeof e[k] === 'function' && /^multiDraw/.test(k)) {
      const f = e[k]; e[k] = function (...a) { noteDraw(Number(a[a.length - 1]) || 0); return f.apply(e, a); }; e.__pSegments = true; }
    return e;
  };
  // WebGL returns the same extension object on every getExtension call, so patching it now
  // also covers callers that cached it before installation (LocalScene.multiDraw).
  gl.getExtension('WEBGL_multi_draw');
  const add = (map, key, ms, draws, segments = 1) => { let s = map.get(key); if (!s) { if (map.size >= maxKeys) { st.dropped++; return; } map.set(key, s = {n: 0, sum: 0, max: 0, draws: 0, segments: 0, values: []}); }
    s.n++; s.sum += ms; s.max = Math.max(s.max, ms); s.draws += draws; s.segments += segments; if (s.values.length < 4000) s.values.push(ms); };
  // Commit a frame once it has ended and all of its queries resolved (or were discarded).
  const settle = f => {
    if (!f.ended || f.resolved < f.queued) return; st.open.delete(f);
    if (!f.valid) { st.invalidFrames++; return; }
    st.completeFrames++; if (st.totals.length < 20000) { st.totals.push(f.sum); st.segmentCounts.push(f.items.length); }
    const perFb = new Map(); for (const it of f.items) { add(st.stats, it.key, it.ms, it.draws); const a = perFb.get(it.fb) || {ms: 0, draws: 0, segments: 0}; a.ms += it.ms; a.draws += it.draws; a.segments++; perFb.set(it.fb, a); }
    for (const [fb, a] of perFb) add(st.fbStats, fb, a.ms, a.draws, a.segments);
  };
  const newFrame = () => { const f = {queued: 0, resolved: 0, ended: false, valid: true, sum: 0, occ: new Map(), items: []}; st.open.add(f); return f; };
  const closeFrame = () => { end(); if (st.frame) { st.frame.ended = true; settle(st.frame); st.frame = null; } st.inFrame = false; };
  return {
    labelFramebuffer(fb,name){if(fb&&typeof name==='string')labels.set('fb'+fbId(fb),name);},
    beginFrame() { closeFrame(); st.inFrame = true; st.frames++; st.frame = newFrame(); begin(); },
    endFrame: closeFrame,
    poll() {
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) { st.disjoint++; for (const p of st.pending.splice(0)) { gl.deleteQuery(p.q); p.frame.valid = false; p.frame.resolved++; settle(p.frame); } return; }
      while (st.pending.length && gl.getQueryParameter(st.pending[0].q, gl.QUERY_RESULT_AVAILABLE)) {
        const p = st.pending.shift(), ms = gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(p.q);
        p.frame.resolved++; p.frame.sum += ms; p.frame.items.push({key: p.key, fb: p.fb, ms, draws: p.draws}); settle(p.frame);
      }
    },
    pendingCount() { return st.pending.length; },
    summary() {
      const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : null; };
      const r = v => v == null ? null : Math.round(v * 1000) / 1000;
      const rows = (map, extra) => [...map].map(([key, s]) => ({key, n: s.n, meanMs: r(s.sum / s.n), p50: r(q(s.values, .5)), p95: r(q(s.values, .95)), max: r(s.max), drawsPerFrame: r(s.draws / s.n), ...extra(s)}));
      const totalSum = st.totals.reduce((a, v) => a + v, 0);
      const invalidReasons = [];
      if (st.dropped) invalidReasons.push('droppedKeys'); if (st.pending.length || st.open.size) invalidReasons.push('unresolvedQueries');
      if (st.disjoint) invalidReasons.push('disjoint'); if (st.conflicts) invalidReasons.push('foreignQueryConflicts'); if (st.invalidFrames) invalidReasons.push('invalidFrames');
      if (!st.completeFrames) invalidReasons.push('noCompleteFrames');
      return {complete: !invalidReasons.length, invalidReasons, frames: st.frames, completeFrames: st.completeFrames, invalidFrames: st.invalidFrames, openFrames: st.open.size,
        disjoint: st.disjoint, conflicts: st.conflicts, droppedKeys: st.dropped, pending: st.pending.length,
        frameTotalMs: {n: st.totals.length, mean: r(st.totals.length ? totalSum / st.totals.length : null), p50: r(q(st.totals, .5)), p95: r(q(st.totals, .95)), max: r(st.totals.length ? Math.max(...st.totals) : null)},
        segmentsPerFrame: {p50: q(st.segmentCounts, .5), p95: q(st.segmentCounts, .95), max: st.segmentCounts.length ? Math.max(...st.segmentCounts) : null},
        // n = complete frames that bound this framebuffer; ms/draws are per such frame (all occurrences summed).
        framebuffers: rows(st.fbStats, s => ({segmentsPerFrame: r(s.segments / s.n), shareOfTotal: r(totalSum ? s.sum / totalSum : null)})).map(row=>({...row,label:labels.get(row.key)??null,viewports:[...(st.views.get(row.key)||[])]})),
        segments: rows(st.stats, () => ({}))};
    },
    uninstall() { end(); for (const [k, f] of Object.entries(orig)) gl[k] = f; }
  };
}

function installGlStateRecorder(gl, {maxRecords = 20000} = {}) {
  const ids = new WeakMap(), kinds = {}; const id = (o, kind) => { if (!o) return 0; let v = ids.get(o); if (!v) { kinds[kind] = (kinds[kind] || 0) + 1; v = kind + kinds[kind]; ids.set(o, v); } return v; };
  const C = gl;
  const vaoState = new Map(); const vao = () => { const k = s.vao || 'default'; let v = vaoState.get(k); if (!v) vaoState.set(k, v = {element: 0, attribs: {}}); return v; };
  const texParams = new Map(), samplerParams = new Map(), uniforms = new Map(), locationNames = new WeakMap();
  const s = {program: 0, fbDraw: 0, fbRead: 0, vao: 0, arrayBuffer: 0, unit: C.TEXTURE0, units: {}, samplers: {}, caps: {}, viewport: null, scissor: null, blendFunc: null, blendEq: null, blendColor: null,
    depthFunc: null, depthMask: null, depthRange: null, colorMask: null, cullFace: null, frontFace: null, polygonOffset: null, stencil: {}, drawBuffers: {}, clearColor: null, clearDepth: null, clearStencil: null, lineWidth: null};
  const orig = {}, wrap = (name, after) => { if (typeof gl[name] !== 'function') return; const f = orig[name] = gl[name]; gl[name] = function (...a) { const r = f.apply(gl, a); after(a, r); return r; }; };
  const arr = v => v && typeof v === 'object' && 'length' in v ? Array.from(v) : v;
  for (const n of ['createTexture', 'createFramebuffer', 'createProgram', 'createVertexArray', 'createBuffer', 'createSampler', 'createRenderbuffer']) wrap(n, (a, r) => id(r, n.slice(6).toLowerCase()));
  wrap('useProgram', a => { s.program = id(a[0], 'program'); });
  wrap('bindFramebuffer', a => { const v = id(a[1], 'framebuffer'); if (a[0] === C.FRAMEBUFFER) { s.fbDraw = s.fbRead = v; } else if (a[0] === C.DRAW_FRAMEBUFFER) s.fbDraw = v; else if (a[0] === C.READ_FRAMEBUFFER) s.fbRead = v; });
  wrap('bindVertexArray', a => { s.vao = id(a[0], 'vertexarray'); });
  wrap('bindBuffer', a => { const v = id(a[1], 'buffer'); if (a[0] === C.ELEMENT_ARRAY_BUFFER) vao().element = v; else if (a[0] === C.ARRAY_BUFFER) s.arrayBuffer = v; });
  wrap('vertexAttribPointer', a => { vao().attribs[a[0]] = {...vao().attribs[a[0]], ptr: [s.arrayBuffer, a[1], a[2], a[3], a[4], a[5]]}; });
  wrap('vertexAttribIPointer', a => { vao().attribs[a[0]] = {...vao().attribs[a[0]], ptr: ['i', s.arrayBuffer, a[1], a[2], a[3], a[4]]}; });
  wrap('enableVertexAttribArray', a => { vao().attribs[a[0]] = {...vao().attribs[a[0]], on: true}; });
  wrap('disableVertexAttribArray', a => { vao().attribs[a[0]] = {...vao().attribs[a[0]], on: false}; });
  wrap('vertexAttribDivisor', a => { vao().attribs[a[0]] = {...vao().attribs[a[0]], div: a[1]}; });
  wrap('activeTexture', a => { s.unit = a[0]; });
  wrap('bindTexture', a => { s.units[(s.unit - C.TEXTURE0) + ':' + a[0]] = id(a[1], 'texture'); });
  wrap('bindSampler', a => { s.samplers[a[0]] = id(a[1], 'sampler'); });
  const boundTexture = target => s.units[(s.unit - C.TEXTURE0) + ':' + target];
  for (const n of ['texParameteri', 'texParameterf']) wrap(n, a => { const t = boundTexture(a[0]); if (t) { let p = texParams.get(t); if (!p) texParams.set(t, p = {}); p[a[1]] = a[2]; } });
  for (const n of ['texImage2D', 'texImage3D', 'texStorage2D', 'texStorage3D', 'compressedTexImage2D', 'texSubImage2D', 'texSubImage3D', 'generateMipmap', 'copyTexImage2D']) wrap(n, a => { const t = boundTexture(a[0]); if (t) { let p = texParams.get(t); if (!p) texParams.set(t, p = {}); p.uploads = (p.uploads || 0) + 1; p.image = [n, ...a.slice(1, 6).map(v => typeof v === 'object' ? null : v)].join(','); } });
  for (const n of ['samplerParameteri', 'samplerParameterf']) wrap(n, a => { const k = id(a[0], 'sampler'); let p = samplerParams.get(k); if (!p) samplerParams.set(k, p = {}); p[a[1]] = a[2]; });
  wrap('getUniformLocation', (a, r) => { if (r) locationNames.set(r, id(a[0], 'program') + ':' + a[1]); });
  for (const n of Object.keys(Object.getPrototypeOf(gl) || {}).concat(Object.keys(gl)).filter(n => /^uniform(Matrix)?[1-4](x[2-4])?[fiu]?v?$/.test(n) || /^uniform[1-4]u?i?v?$/.test(n))) wrap(n, a => {
    if (!a[0]) return; const key = locationNames.get(a[0]) || 'unknown'; const isMatrix = /Matrix/.test(n), value = isMatrix ? [n, a[1], arr(a[2])] : a.length === 2 && typeof a[1] === 'object' ? [n, arr(a[1])] : [n, ...a.slice(1)];
    uniforms.set(key, JSON.stringify(value)); });
  wrap('enable', a => { s.caps[a[0]] = true; }); wrap('disable', a => { s.caps[a[0]] = false; });
  wrap('viewport', a => { s.viewport = a.join(','); }); wrap('scissor', a => { s.scissor = a.join(','); });
  wrap('blendFunc', a => { s.blendFunc = [a[0], a[1], a[0], a[1]].join(','); }); wrap('blendFuncSeparate', a => { s.blendFunc = a.join(','); });
  wrap('blendEquation', a => { s.blendEq = a[0] + ',' + a[0]; }); wrap('blendEquationSeparate', a => { s.blendEq = a.join(','); }); wrap('blendColor', a => { s.blendColor = a.join(','); });
  wrap('depthFunc', a => { s.depthFunc = a[0]; }); wrap('depthMask', a => { s.depthMask = !!a[0]; }); wrap('depthRange', a => { s.depthRange = a.map(Math.fround).join(','); });
  wrap('colorMask', a => { s.colorMask = a.map(Boolean).join(','); }); wrap('cullFace', a => { s.cullFace = a[0]; }); wrap('frontFace', a => { s.frontFace = a[0]; });
  wrap('polygonOffset', a => { s.polygonOffset = a.map(Math.fround).join(','); }); wrap('lineWidth', a => { s.lineWidth = a[0]; });
  wrap('stencilFunc', a => { s.stencil.funcF = s.stencil.funcB = a.join(','); }); wrap('stencilFuncSeparate', a => { if (a[0] !== C.BACK) s.stencil.funcF = a.slice(1).join(','); if (a[0] !== C.FRONT) s.stencil.funcB = a.slice(1).join(','); });
  wrap('stencilOp', a => { s.stencil.opF = s.stencil.opB = a.join(','); }); wrap('stencilOpSeparate', a => { if (a[0] !== C.BACK) s.stencil.opF = a.slice(1).join(','); if (a[0] !== C.FRONT) s.stencil.opB = a.slice(1).join(','); });
  wrap('stencilMask', a => { s.stencil.maskF = s.stencil.maskB = a[0]; }); wrap('stencilMaskSeparate', a => { if (a[0] !== C.BACK) s.stencil.maskF = a[1]; if (a[0] !== C.FRONT) s.stencil.maskB = a[1]; });
  wrap('drawBuffers', a => { s.drawBuffers[s.fbDraw] = arr(a[0]).join(','); });
  // Framebuffer attachments (per framebuffer object) and indexed buffer bindings (UBOs).
  const attachments = new Map(), fbFor = target => target === C.READ_FRAMEBUFFER ? s.fbRead : s.fbDraw;
  const attach = (target, point, value) => { const f = fbFor(target); let m = attachments.get(f); if (!m) attachments.set(f, m = {}); m[point] = value; };
  wrap('framebufferTexture2D', a => attach(a[0], a[1], [id(a[3], 'texture'), a[2], a[4]].join(',')));
  wrap('framebufferTextureLayer', a => attach(a[0], a[1], [id(a[2], 'texture'), a[3], a[4]].join(',')));
  wrap('framebufferRenderbuffer', a => attach(a[0], a[1], 'rb' + id(a[3], 'renderbuffer')));
  const indexed = {}; wrap('bindBufferBase', a => { indexed[a[0] + ':' + a[1]] = id(a[2], 'buffer'); }); wrap('bindBufferRange', a => { indexed[a[0] + ':' + a[1]] = [id(a[2], 'buffer'), a[3], a[4]].join(','); });
  wrap('uniformBlockBinding', a => { uniforms.set(id(a[0], 'program') + ':block' + a[1], String(a[2])); });
  wrap('clearColor', a => { s.clearColor = a.map(Math.fround).join(','); }); wrap('clearDepth', a => { s.clearDepth = Math.fround(a[0]); }); wrap('clearStencil', a => { s.clearStencil = a[0]; });
  const rec = {armed: false, depth: 0, frames: [], current: null, overflow: 0};
  const snapshot = () => {
    const programUniforms = []; const prefix = s.program + ':'; for (const [k, v] of uniforms) if (k.startsWith(prefix)) programUniforms.push(k + '=' + v); programUniforms.sort();
    const units = Object.entries(s.units).filter(([, v]) => v).map(([k, v]) => k + '=' + v + (texParams.has(v) ? JSON.stringify(texParams.get(v)) : '')).sort();
    const samplers = Object.entries(s.samplers).filter(([, v]) => v).map(([k, v]) => k + '=' + v + (samplerParams.has(v) ? JSON.stringify(samplerParams.get(v)) : '')).sort();
    const caps = Object.entries(s.caps).map(([k, v]) => k + '=' + v).sort();
    const v = vao(), attribs = Object.entries(v.attribs).filter(([, x]) => x.on).map(([k, x]) => k + '=' + JSON.stringify(x)).sort();
    return JSON.stringify([s.program, programUniforms, s.fbDraw, s.drawBuffers[s.fbDraw] ?? null, s.viewport, s.scissor, caps, s.blendFunc, s.blendEq, s.blendColor, s.depthFunc, s.depthMask, s.depthRange, s.colorMask, s.cullFace, s.frontFace, s.polygonOffset, s.stencil, s.lineWidth, s.vao, v.element, attribs, units, samplers, JSON.stringify(attachments.get(s.fbDraw) ?? null), JSON.stringify(indexed)]);
  };
  // Clears observe only the target, scissor, write masks and clear values (not program, textures, viewport).
  const clearSnapshot = () => JSON.stringify([JSON.stringify(attachments.get(s.fbDraw) ?? null), s.fbDraw, s.drawBuffers[s.fbDraw] ?? null, !!s.caps[C.SCISSOR_TEST ?? 0x0C11], s.scissor, s.colorMask, s.depthMask, s.stencil.maskF, s.stencil.maskB, s.clearColor, s.clearDepth, s.clearStencil, !!s.caps[C.RASTERIZER_DISCARD ?? 0x8C89]]);
  const emit = (kind, args) => { if (!rec.armed || rec.depth <= 0 || !rec.current) return; if (rec.current.records.length >= maxRecords) { rec.overflow++; return; } rec.current.records.push({fb: s.fbDraw, vp: s.viewport, text: kind + JSON.stringify(args) + (/^clear/.test(kind) ? clearSnapshot() : snapshot())}); };
  for (const n of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) wrap(n, a => emit(n, a));
  wrap('clear', a => emit('clear', [a[0]]));
  for (const n of ['clearBufferfv', 'clearBufferiv', 'clearBufferuiv', 'clearBufferfi']) wrap(n, a => emit(n, a.map(arr)));
  const getExt = gl.getExtension; orig.getExtension = getExt;
  gl.getExtension = function (name) {
    const e = getExt.call(gl, name);
    if (name === 'WEBGL_multi_draw' && e && !e.__pRecorder) {
      e.__pRecorder = true;
      const md = e.multiDrawElementsWEBGL; if (md) e.multiDrawElementsWEBGL = function (mode, counts, co, type, offsets, oo, n) { const r = md.apply(e, arguments); for (let i = 0; i < n; i++) emit('drawElements', [mode, counts[co + i], type, offsets[oo + i]]); return r; };
      const ma = e.multiDrawArraysWEBGL; if (ma) e.multiDrawArraysWEBGL = function (mode, firsts, fo, counts, co, n) { const r = ma.apply(e, arguments); for (let i = 0; i < n; i++) emit('drawArrays', [mode, firsts[fo + i], counts[co + i]]); return r; };
    }
    return e;
  };
  gl.getExtension('WEBGL_multi_draw'); // patch the shared extension object for earlier callers too
  return {
    arm(label) { rec.armed = true; rec.current = {label, records: []}; },
    disarm() { rec.armed = false; const f = rec.current; rec.current = null; if (f) rec.frames.push(f); return f; },
    enterScope() { rec.depth++; }, leaveScope() { rec.depth--; },
    scoped(owner, method) { const f = owner[method], self = this; owner[method] = function (...a) { self.enterScope(); try { return f.apply(this, a); } finally { self.leaveScope(); } }; return () => { owner[method] = f; }; },
    frames: rec.frames, overflow: () => rec.overflow,
    summarize(frame) { const h = t => { let x = 2166136261; for (let i = 0; i < t.length; i++) x = Math.imul(x ^ t.charCodeAt(i), 16777619) >>> 0; return x.toString(16).padStart(8, '0'); }; return {label: frame.label, records: frame.records.map(r => ({fb: r.fb, vp: r.vp, hash: h(r.text)}))}; },
    uninstall() { for (const [k, f] of Object.entries(orig)) gl[k] = f; }
  };
}

// Compare two recorded/summarized frames. Records carry {fb, hash|text}. By default the
// whole sequence must be identical; for framebuffers listed in unorderedFramebuffers,
// consecutive records targeting that framebuffer form a segment compared as a multiset.
function compareRecordedFrames(a, b, {unorderedFramebuffers = []} = {}) {
  const key = r => r.hash ?? r.text, unordered = new Set(unorderedFramebuffers);
  const segments = f => { const out = []; for (const r of f.records) { const last = out[out.length - 1]; if (last && last.fb === r.fb && unordered.has(r.fb)) last.items.push(key(r)); else out.push({fb: r.fb, items: [key(r)], unordered: unordered.has(r.fb)}); } return out; };
  const sa = segments(a), sb = segments(b);
  if (sa.length !== sb.length) return {equal: false, reason: 'segment count ' + sa.length + ' vs ' + sb.length, records: [a.records.length, b.records.length]};
  for (let i = 0; i < sa.length; i++) {
    const x = sa[i], y = sb[i]; if (x.fb !== y.fb) return {equal: false, reason: 'framebuffer differs at segment ' + i};
    const xi = x.unordered ? [...x.items].sort() : x.items, yi = y.unordered ? [...y.items].sort() : y.items;
    if (xi.length !== yi.length) return {equal: false, reason: 'segment ' + i + ' length ' + xi.length + ' vs ' + yi.length};
    for (let k = 0; k < xi.length; k++) if (xi[k] !== yi[k]) return {equal: false, reason: 'segment ' + i + ' record ' + k + (x.unordered ? ' (multiset)' : ''), a: xi[k], b: yi[k]};
  }
  return {equal: true, segments: sa.length, records: a.records.length};
}

module.exports = {installGpuSegments, installGlStateRecorder, compareRecordedFrames};

// ------------------------------------------------------------------ self-tests
if (require.main === module) {
  const assert = require('node:assert/strict');
  function mockGL({timer = true} = {}) {
    const C = {FRAMEBUFFER: 0x8D40, DRAW_FRAMEBUFFER: 0x8CA9, READ_FRAMEBUFFER: 0x8CA8, TEXTURE0: 0x84C0, TEXTURE_2D: 0x0DE1, ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, FRONT: 0x0404, BACK: 0x0405,
      CULL_FACE: 0x0B44, DEPTH_TEST: 0x0B71, BLEND: 0x0BE2, TRIANGLES: 4, UNSIGNED_INT: 0x1405, QUERY_RESULT_AVAILABLE: 0x8867, QUERY_RESULT: 0x8866, COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x100};
    let qn = 0; const queries = new Map(); let disjoint = false, active = null; const log = [];
    class Mock {} const proto = Mock.prototype;
    const noop = ['enable', 'disable', 'viewport', 'scissor', 'blendFunc', 'blendFuncSeparate', 'blendEquation', 'blendEquationSeparate', 'blendColor', 'depthFunc', 'depthMask', 'depthRange', 'colorMask', 'cullFace', 'frontFace', 'polygonOffset', 'lineWidth', 'stencilFunc', 'stencilFuncSeparate', 'stencilOp', 'stencilOpSeparate', 'stencilMask', 'stencilMaskSeparate', 'drawBuffers', 'clearColor', 'clearDepth', 'clearStencil', 'clear', 'clearBufferfv', 'clearBufferiv', 'clearBufferuiv', 'clearBufferfi',
      'useProgram', 'bindFramebuffer', 'bindVertexArray', 'bindBuffer', 'vertexAttribPointer', 'vertexAttribIPointer', 'enableVertexAttribArray', 'disableVertexAttribArray', 'vertexAttribDivisor', 'activeTexture', 'bindTexture', 'bindSampler', 'texParameteri', 'texParameterf', 'texImage2D', 'texImage3D', 'texStorage2D', 'texStorage3D', 'compressedTexImage2D', 'texSubImage2D', 'texSubImage3D', 'generateMipmap', 'copyTexImage2D', 'samplerParameteri', 'samplerParameterf',
      'uniform1i', 'uniform1f', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniform2f', 'uniform4f', 'uniform1iv', 'uniformMatrix3fv', 'uniformMatrix4fv', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'deleteQuery'];
    for (const n of noop) proto[n] = function () { log.push(n); };
    proto.drawElements = function () { log.push('drawElements'); };
    for (const n of ['createTexture', 'createFramebuffer', 'createProgram', 'createVertexArray', 'createBuffer', 'createSampler', 'createRenderbuffer']) proto[n] = function () { return {kind: n}; };
    proto.getUniformLocation = function (p, name) { p.locs ??= {}; return p.locs[name] ??= {name}; };
    proto.createQuery = function () { return {n: ++qn}; };
    proto.beginQuery = function (t, q) { assert.equal(active, null, 'nested TIME_ELAPSED query'); active = q; queries.set(q, {start: log.length}); };
    proto.endQuery = function () { assert.ok(active, 'endQuery without active'); queries.get(active).end = log.length; active = null; };
    proto.getQueryParameter = function (q, p) { const r = queries.get(q); return p === C.QUERY_RESULT_AVAILABLE ? r.end !== undefined : (r.end - r.start) * 1e6; };
    proto.getParameter = function (p) { if (p === 0x8FBB) { const d = disjoint; disjoint = false; return d; } return null; };
    proto.getExtension = function (n) {
      if (n === 'EXT_disjoint_timer_query_webgl2' && timer) return {TIME_ELAPSED_EXT: 0x88BF, GPU_DISJOINT_EXT: 0x8FBB};
      if (n === 'WEBGL_multi_draw') return this.__md ??= {multiDrawElementsWEBGL: (mode, counts, co, type, offsets, oo, k) => { for (let i = 0; i < k; i++) log.push('drawElements'); }};
      return null;
    };
    const gl = Object.assign(new Mock(), C); return {gl, log, setDisjoint: () => { disjoint = true; }};
  }
  // ---- GPU segments
  {
    const {gl, setDisjoint} = mockGL(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const seg = installGpuSegments(gl, ext); const fbA = gl.createFramebuffer(), fbB = gl.createFramebuffer(), md = gl.getExtension('WEBGL_multi_draw');
    seg.labelFramebuffer(fbA,'sceneLdr');gl.viewport(0,0,1920,1080);
    for (let f = 0; f < 3; f++) {
      if (f === 1) setDisjoint();
      seg.beginFrame(); gl.drawElements(4, 3, 0x1405, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, fbA); gl.drawElements(4, 3, 0x1405, 0); gl.drawElements(4, 3, 0x1405, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbA); /* same fb: no new segment */ md.multiDrawElementsWEBGL(4, [3, 3], 0, 0x1405, [0, 12], 0, 2);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbB); gl.drawElements(4, 3, 0x1405, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); seg.endFrame();
      // foreign query inside a frame is detected, not nested
      seg.poll();
    }
    gl.beginQuery(ext.TIME_ELAPSED_EXT, gl.createQuery()); gl.endQuery(ext.TIME_ELAPSED_EXT); // outside frames: allowed
    seg.poll(); const sum = seg.summary();
    assert.equal(sum.frames, 3); assert.equal(sum.disjoint, 1); assert.equal(sum.completeFrames, 2); assert.equal(sum.invalidFrames, 1);
    assert.equal(sum.complete, false, 'a disjoint frame makes the capture incomplete'); assert.deepEqual(sum.invalidReasons, ['disjoint', 'invalidFrames']);
    const byKey = Object.fromEntries(sum.segments.map(s => [s.key, s]));
    assert.deepEqual(Object.keys(byKey).sort(), ['fb0#0', 'fb1#0', 'fb2#0', 'fb0#1'].sort(), 'segment keys: ' + Object.keys(byKey));
    assert.equal(byKey['fb1#0'].drawsPerFrame, 4); assert.equal(byKey['fb0#0'].drawsPerFrame, 1); assert.equal(byKey['fb2#0'].drawsPerFrame, 1);
    assert.equal(byKey['fb1#0'].n, 2, 'disjoint frame excluded');
    const fb0 = sum.framebuffers.find(s => s.key === 'fb0'); assert.equal(fb0.segmentsPerFrame, 2); assert.equal(fb0.drawsPerFrame, 1);
    const named=sum.framebuffers.find(s=>s.label==='sceneLdr');assert.equal(named.key,'fb1');assert.deepEqual(named.viewports,['0,0,1920,1080']);
    assert.equal(sum.frameTotalMs.n, 2);
    seg.uninstall();
  }
  // ---- GPU segments: optional passes and variable ping-pong keep keys bounded and stable
  {
    const {gl} = mockGL(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), seg = installGpuSegments(gl, ext);
    const opt = gl.createFramebuffer(), x = gl.createFramebuffer(), y = gl.createFramebuffer();
    let expectedLoops = 0;
    for (let f = 0; f < 120; f++) {
      seg.beginFrame();
      if (f % 3 === 0) { gl.bindFramebuffer(gl.FRAMEBUFFER, opt); gl.drawElements(4, 3, 0x1405, 0); }
      const loops = f % 7 + 1; expectedLoops += loops;
      for (let i = 0; i < loops; i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, x); gl.drawElements(4, 3, 0x1405, 0); gl.drawElements(4, 3, 0x1405, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, y); gl.drawElements(4, 3, 0x1405, 0); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); seg.endFrame(); if (f % 5 === 4) seg.poll(); // delayed collection
    }
    seg.poll(); const sum = seg.summary();
    assert.equal(sum.complete, true, 'complete capture: ' + sum.invalidReasons); assert.equal(sum.droppedKeys, 0); assert.equal(sum.completeFrames, 120); assert.equal(sum.frameTotalMs.n, 120);
    assert.equal(sum.segments.length, 1 + 7 + 7 + 2, 'opt#0 + x#0..6 + y#0..6 + fb0#0..1: ' + sum.segments.map(s => s.key));
    const fbx = sum.framebuffers.find(s => s.key === 'fb2'), fbOpt = sum.framebuffers.find(s => s.key === 'fb1');
    assert.equal(fbx.n, 120); assert.equal(fbx.segmentsPerFrame, Math.round(expectedLoops / 120 * 1000) / 1000); assert.equal(fbOpt.n, 40);
    assert.equal(sum.segments.find(s => s.key === 'fb2#0').drawsPerFrame, 2, 'x#0 identity does not depend on the optional pass');
    const shares = sum.framebuffers.reduce((a, s) => a + s.shareOfTotal * 1000, 0) / 1000; assert.ok(Math.abs(shares - 1) < 0.01, 'framebuffer shares sum to the frame total: ' + shares);
    seg.uninstall();
  }
  // ---- GPU segments: unresolved queries, key overflow and foreign queries are reported incomplete
  {
    const {gl} = mockGL(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), seg = installGpuSegments(gl, ext);
    seg.beginFrame(); gl.drawElements(4, 3, 0x1405, 0); seg.endFrame();
    const sum = seg.summary(); assert.equal(sum.complete, false); assert.ok(sum.invalidReasons.includes('unresolvedQueries')); assert.equal(seg.pendingCount(), 1);
    seg.poll(); assert.equal(seg.pendingCount(), 0); assert.equal(seg.summary().complete, true, 'draining resolves the capture'); seg.uninstall();
  }
  {
    const {gl} = mockGL(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), seg = installGpuSegments(gl, ext, {maxKeys: 2});
    seg.beginFrame(); for (let i = 0; i < 3; i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.drawElements(4, 3, 0x1405, 0); } seg.endFrame(); seg.poll();
    const sum = seg.summary(); assert.ok(sum.droppedKeys > 0); assert.equal(sum.complete, false); assert.ok(sum.invalidReasons.includes('droppedKeys')); seg.uninstall();
  }
  {
    const {gl} = mockGL(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), seg = installGpuSegments(gl, ext);
    seg.beginFrame(); gl.drawElements(4, 3, 0x1405, 0); gl.beginQuery(ext.TIME_ELAPSED_EXT, gl.createQuery()); gl.endQuery(ext.TIME_ELAPSED_EXT); seg.endFrame(); seg.poll();
    const sum = seg.summary(); assert.equal(sum.conflicts, 1); assert.equal(sum.invalidFrames, 1); assert.equal(sum.complete, false); assert.equal(sum.frameTotalMs.n, 0); seg.uninstall();
  }
  // ---- State recorder: redundant calls collapse, real differences are caught, multi-draw expands
  const scenario = (gl, variant) => {
    const p = gl.createProgram(), fb = gl.createFramebuffer(), t1 = gl.createTexture(), t2 = gl.createTexture(), vao = gl.createVertexArray(), ib = gl.createBuffer();
    const u = gl.getUniformLocation(p, 'tile'), c = gl.getUniformLocation(p, 'cutoff');
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, 1024, 1024);
    const md = gl.getExtension('WEBGL_multi_draw'); const parts = [[t1, 1, 0], [t1, 1, 12], [t2, 2, 24], [t1, 1, 36]];
    if (variant === 'reference' || variant === 'differs') for (const [t, tile, off] of parts) { gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform2fv(u, [tile, variant === 'differs' && off === 36 ? 9 : tile]); gl.uniform1f(c, 0); gl.enable(gl.CULL_FACE); gl.drawElements(4, 3, gl.UNSIGNED_INT, off); }
    else if (variant === 'deduped') { let last = null; gl.activeTexture(gl.TEXTURE0 + 7); gl.uniform1f(c, 0); gl.enable(gl.CULL_FACE); for (const [t, tile, off] of parts) { if (t !== last) { gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform2fv(u, [tile, tile]); last = t; } gl.drawElements(4, 3, gl.UNSIGNED_INT, off); } }
    else if (variant === 'grouped') { gl.activeTexture(gl.TEXTURE0 + 7); gl.uniform1f(c, 0); gl.enable(gl.CULL_FACE); gl.bindTexture(gl.TEXTURE_2D, t1); gl.uniform2fv(u, [1, 1]); md.multiDrawElementsWEBGL(4, [3, 3, 3], 0, gl.UNSIGNED_INT, [0, 12, 36], 0, 3); gl.bindTexture(gl.TEXTURE_2D, t2); gl.uniform2fv(u, [2, 2]); gl.drawElements(4, 3, gl.UNSIGNED_INT, 24); gl.bindTexture(gl.TEXTURE_2D, t1); /* P-16 restores the source-order final binding */ }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clear(gl.COLOR_BUFFER_BIT);
  };
  const record = variant => { const {gl} = mockGL(), r = installGlStateRecorder(gl); const owner = {draw() { scenario(gl, variant); }}; r.scoped(owner, 'draw'); r.arm(variant); owner.draw(); scenario(gl, variant); /* outside scope: ignored */ const f = r.disarm(); return {raw: f, sum: r.summarize(f)}; };
  const ref = record('reference'), ded = record('deduped'), dif = record('differs'), grp = record('grouped');
  assert.equal(ref.raw.records.length, 5, 'records only inside scope: 4 draws + 1 clear');
  assert.equal(compareRecordedFrames(ref.sum, ded.sum).equal, true, 'redundant-call elimination must compare equal');
  assert.equal(compareRecordedFrames(ref.sum, dif.sum).equal, false, 'a uniform difference must be detected');
  assert.equal(compareRecordedFrames(ref.sum, grp.sum).equal, false, 'reordered multi-draw differs as an ordered sequence');
  const fbShadow = ref.raw.records[0].fb;
  assert.equal(compareRecordedFrames(ref.sum, grp.sum, {unorderedFramebuffers: [fbShadow]}).equal, true, 'reordered multi-draw equals as a multiset within its framebuffer');
  assert.equal(compareRecordedFrames(ref.sum, dif.sum, {unorderedFramebuffers: [fbShadow]}).equal, false, 'multiset still detects a state difference');
  // an extension object cached before installation (as LocalScene.multiDraw is) is still recorded
  {
    const {gl} = mockGL(), early = gl.getExtension('WEBGL_multi_draw'), r = installGlStateRecorder(gl), seg = installGpuSegments(gl, gl.getExtension('EXT_disjoint_timer_query_webgl2'));
    const owner = {draw() { early.multiDrawElementsWEBGL(4, [3, 3, 3], 0, 0x1405, [0, 12, 24], 0, 3); }}; r.scoped(owner, 'draw');
    seg.beginFrame(); r.arm('early'); owner.draw(); const f = r.disarm(); seg.endFrame(); seg.poll();
    assert.equal(f.records.length, 3, 'pre-cached multi-draw sub-draws recorded'); assert.equal(seg.summary().segments[0].drawsPerFrame, 3, 'pre-cached multi-draw counted');
  }
  // texture parameter changes are part of the state
  {
    const {gl} = mockGL(), r = installGlStateRecorder(gl), t = gl.createTexture(); const owner = {draw(x) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, 0x2801, x); gl.drawArrays(4, 0, 3); }}; r.scoped(owner, 'draw');
    r.arm('a'); owner.draw(0x2601); const a = r.summarize(r.disarm()); r.arm('b'); owner.draw(0x2600); const b = r.summarize(r.disarm());
    assert.equal(compareRecordedFrames(a, b).equal, false, 'texture filter change must be detected');
  }
  console.log(JSON.stringify({test: 'P-gl-instruments', ok: true, checks: ['gpu-segments keys/draws/disjoint/no-nesting', 'gpu-segments stable bounded keys/frame totals', 'gpu-segments incomplete detection','recorder scope', 'dedupe-equal', 'uniform-diff', 'multidraw-expansion', 'unordered-multiset', 'texparam-diff']}));
}
