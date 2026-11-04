/* Film-clock dolly paths. Camera poses store the eye, never the orbit pivot. */
(function (root) {
  'use strict';
  const TAU = Math.PI * 2, LIMIT = 200, EPSILON = .001;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const angle = v => ((v + Math.PI) % TAU + TAU) % TAU - Math.PI;
  const copyPose = p => ({position: [...p.position], azimuth: p.azimuth, elevation: p.elevation, fov: p.fov});
  const validPose = p => p && Array.isArray(p.position) && p.position.length === 3 &&
    p.position.every(v => Number.isFinite(v) && Math.abs(v) < 1e7) &&
    [p.azimuth, p.elevation, p.fov].every(Number.isFinite) && Math.abs(p.elevation) <= Math.PI / 2 && p.fov > .01 && p.fov < Math.PI;
  function forward(p) { return [Math.sin(p.azimuth) * Math.cos(p.elevation), Math.cos(p.azimuth) * Math.cos(p.elevation), -Math.sin(p.elevation)]; }
  function fromCamera(camera) {
    const m = root.HaloRenderer.basis(camera), distance = camera.safeDistance ?? camera.distance ?? .1;
    return {position: camera.center.map((v, i) => v + m[i * 3 + 2] * distance),
      azimuth: camera.azimuth, elevation: camera.elevation, fov: camera.fov || 75 * Math.PI / 180};
  }
  function applyCamera(camera, pose) {
    const f = forward(pose);
    Object.assign(camera, {mode: '3d', perspective: true, distance: .1, safeDistance: .1,
      azimuth: pose.azimuth, elevation: pose.elevation, fov: pose.fov, thirdPerson: false,
      center: pose.position.map((v, i) => v + f[i] * .1)});
    delete camera.viewBasis;
  }
  const cubic = (a, b, m0, m1) => [a, m0, 3 * (b - a) - 2 * m0 - m1, 2 * (a - b) + m0 + m1];
  const evaluate = (c, t) => ((c[3] * t + c[2]) * t + c[1]) * t + c[0];
  // Shared derivatives avoid easing to a stop at every recorded key. Monotone
  // slopes keep film time and bounded channels (pitch/FOV) from overshooting.
  function slopes(times, values, monotone = false) {
    const h = times.slice(1).map((t, i) => t - times[i]);
    const d = h.map((v, i) => (values[i + 1] - values[i]) / v);
    return values.map((_, i) => {
      if (!i) return d[0];
      if (i === values.length - 1) return d.at(-1);
      const a = h[i - 1], b = h[i];
      if (!monotone) return (b * d[i - 1] + a * d[i]) / (a + b);
      if (d[i - 1] * d[i] <= 0) return 0;
      const w0 = 2 * b + a, w1 = b + 2 * a;
      return (w0 + w1) / (w0 / d[i - 1] + w1 / d[i]);
    });
  }
  function channel(times, values, monotone = false) {
    const m = slopes(times, values, monotone);
    return times.slice(1).map((t, i) => cubic(values[i], values[i + 1], m[i] * (t - times[i]), m[i + 1] * (t - times[i])));
  }
  function compile(keys) {
    const times = keys.map(k => k.clock), knots = [0];
    for (let i = 1; i < keys.length; i++) {
      const distance = Math.hypot(...keys[i].position.map((v, axis) => v - keys[i - 1].position[axis]));
      knots.push(knots[i - 1] + Math.sqrt(Math.max(distance, 1e-6)));
    }
    // MCCToolbox's centripetal Catmull–Rom geometry, expressed as Hermite
    // coefficients. A monotone film-time -> knot map also joins velocities
    // across uneven key times, without moving the authored timestamps.
    const timing = channel(times, knots, true);
    const position = [0, 1, 2].map(axis => {
      const values = keys.map(k => k.position[axis]), m = slopes(knots, values);
      for (let i = 0; i < keys.length - 1; i++) {
        if (keys[i].position.every((v, j) => v === keys[i + 1].position[j])) m[i] = m[i + 1] = 0;
      }
      return times.slice(1).map((_, i) => cubic(values[i], values[i + 1], m[i] * (knots[i + 1] - knots[i]), m[i + 1] * (knots[i + 1] - knots[i])));
    });
    // As in Toolbox, curve the look vector then normalize, rather than easing
    // each Euler segment independently. Use a continuous unwrapped-angle curve
    // for opposite directions / pole crossings, where a look vector is singular.
    const directions = keys.map(forward), direction = [0, 1, 2].map(axis => channel(times, directions.map(d => d[axis])));
    let angularFallback = keys.some(k => Math.abs(k.elevation) > 1.4) ||
      directions.some((d, i) => i && d.reduce((sum, v, axis) => sum + v * directions[i - 1][axis], 0) < -.95);
    for (let i = 0; i < keys.length - 1 && !angularFallback; i++) {
      for (let j = 0; j <= 32; j++) {
        const d = direction.map(c => evaluate(c[i], j / 32));
        if (Math.hypot(...d) < .1 || Math.hypot(d[0], d[1]) < .02) { angularFallback = true; break; }
      }
    }
    const yaw = [keys[0].azimuth];
    for (let i = 1; i < keys.length; i++) yaw.push(yaw[i - 1] + angle(keys[i].azimuth - keys[i - 1].azimuth));
    return {knots, timing, position, direction, angularFallback,
      yaw: channel(times, yaw, true), pitch: channel(times, keys.map(k => k.elevation), true),
      fov: channel(times, keys.map(k => k.fov), true)};
  }
  class Path {
    constructor(firstClock, lastClock) {
      this.firstClock = firstClock; this.lastClock = lastClock;
      this.keys = []; this.nextId = 1; this.motion = 'smooth'; this.revision = 0; this.deleted = [];
    }
    active() {
      if (this.activeRevision !== this.revision) { this.activeKeys = this.keys.filter(k => k.enabled).sort((a, b) => a.clock - b.clock); this.activeRevision = this.revision; }
      return this.activeKeys;
    }
    validate(clock, pose, except) {
      if (!Number.isFinite(clock) || clock < this.firstClock || clock > this.lastClock) throw Error('Choose a time inside this film.');
      if (!validPose(pose)) throw Error('Enter a valid camera position and rotation.');
      if (this.keys.some(k => k.id !== except && Math.abs(k.clock - clock) < EPSILON)) throw Error('A keyframe already exists at this time. Select it to update, or choose another time.');
    }
    set(clock, pose, id = null) {
      this.validate(clock, pose, id);
      let key = this.keys.find(k => k.id === id);
      if (id !== null && !key) throw Error('Select a keyframe to update.');
      if (!key) {
        if (this.keys.length >= LIMIT) throw Error('This path has reached its 200-keyframe limit.');
        key = {id: this.nextId++, enabled: true}; this.keys.push(key);
      }
      Object.assign(key, copyPose(pose), {clock}); this.keys.sort((a, b) => a.clock - b.clock); this.revision++;
      return key;
    }
    toggle(id, enabled) { const key = this.keys.find(k => k.id === id); if (key) { key.enabled = !!enabled; this.revision++; } }
    remove(id) {
      const key = this.keys.find(k => k.id === id); if (!key) return;
      this.deleted.push(key); this.keys = this.keys.filter(k => k.id !== id); this.revision++;
    }
    undo() {
      const key = this.deleted.at(-1); if (!key) return null;
      this.validate(key.clock, key); if (this.keys.length >= LIMIT) throw Error('Delete another keyframe before restoring this one.');
      this.deleted.pop(); this.keys.push(key); this.keys.sort((a, b) => a.clock - b.clock); this.revision++; return key;
    }
    sample(clock) {
      const keys = this.active(); if (!keys.length) return null;
      if (keys.length === 1 || clock <= keys[0].clock) return copyPose(keys[0]);
      if (clock >= keys.at(-1).clock) return copyPose(keys.at(-1));
      let i = 0, end = keys.length - 1;
      while (end - i > 1) { const mid = (i + end) >> 1; if (clock < keys[mid].clock) end = mid; else i = mid; }
      const a = keys[i], b = keys[i + 1], span = b.clock - a.clock, t = (clock - a.clock) / span;
      if (t === 0) return copyPose(a);
      if (this.motion !== 'smooth') return {position: a.position.map((v, axis) => v + (b.position[axis] - v) * t),
        azimuth: a.azimuth + angle(b.azimuth - a.azimuth) * t,
        elevation: a.elevation + (b.elevation - a.elevation) * t, fov: a.fov + (b.fov - a.fov) * t};
      if (this.compiledRevision !== this.revision) { this.compiled = compile(keys); this.compiledRevision = this.revision; }
      const c = this.compiled, u = clamp((evaluate(c.timing[i], t) - c.knots[i]) / (c.knots[i + 1] - c.knots[i]), 0, 1);
      const d = c.direction.map(axis => evaluate(axis[i], t));
      return {position: c.position.map(axis => evaluate(axis[i], u)),
        azimuth: c.angularFallback ? evaluate(c.yaw[i], t) : Math.atan2(d[0], d[1]),
        elevation: c.angularFallback ? evaluate(c.pitch[i], t) : Math.atan2(-d[2], Math.hypot(d[0], d[1])),
        fov: evaluate(c.fov[i], t)};
    }
    serialize() { return {schema: 'mcc-dolly-path/v1', motion: this.motion, keys: this.keys.map(k => ({...k, position: [...k.position]}))}; }
    restore(value) {
      if (!value || value.schema !== 'mcc-dolly-path/v1' || !Array.isArray(value.keys) || value.keys.length > LIMIT) throw Error('Saved dolly path is not valid.');
      const candidate = new Path(this.firstClock, this.lastClock), ids = new Set();
      for (const k of value.keys) {
        if (!Number.isSafeInteger(k.id) || k.id < 1 || ids.has(k.id) || typeof k.enabled !== 'boolean') throw Error('Saved keyframe is not valid.');
        candidate.validate(k.clock, k); candidate.keys.push({...copyPose(k), id: k.id, clock: k.clock, enabled: k.enabled}); ids.add(k.id);
      }
      this.keys = candidate.keys.sort((a, b) => a.clock - b.clock); this.nextId = Math.max(0, ...ids) + 1;
      this.motion = value.motion === 'linear' ? 'linear' : 'smooth'; this.deleted = []; this.revision++;
    }
  }

  // Sample actual film-clock observations, not wall time. Never invent intermediate
  // poses after a render stall, and replace only the interval captured by this take.
  class MovementRecording {
    constructor(path, clock, pose, interval = 15) {
      if (!Number.isFinite(interval) || interval <= 0) throw Error('Choose a positive recording interval.');
      this.path = path; this.before = path.serialize(); this.beforeNextId = path.nextId;
      this.beforeDeleted = path.deleted.map(k => ({...k, ...copyPose(k)}));
      this.start = clock; this.interval = interval; this.samples = []; this.lastClock = clock;
      this.capture(clock, pose, true);
    }
    capture(clock, pose, final = false) {
      if (!Number.isFinite(clock) || clock < this.path.firstClock || clock > this.path.lastClock || !validPose(pose)) throw Error('Cannot record an invalid camera pose or film time.');
      if (clock < this.lastClock - EPSILON) throw Error('Stop recording before seeking backwards.');
      if (!final && this.samples.length && clock - this.lastClock < this.interval) return false;
      const samples = this.samples.slice(), previous = samples.at(-1);
      const sameTime = previous && Math.abs(previous.clock - clock) < EPSILON;
      const key = {...copyPose(pose), clock: sameTime ? previous.clock : clock, id: sameTime ? previous.id : this.path.nextId, enabled: true};
      if (sameTime) samples[samples.length - 1] = key; else samples.push(key);
      const keys = this.before.keys.filter(k => k.clock < this.start - EPSILON || k.clock > key.clock + EPSILON).concat(samples).sort((a,b) => a.clock - b.clock);
      if (keys.length > LIMIT) throw Error('Recording stopped at the 200-keyframe limit. Delete unused keyframes to record more.');
      // Commit only after checking capacity, so a failed sample cannot remove old points.
      this.path.keys = keys; this.path.nextId = Math.max(this.path.nextId, key.id + 1); this.path.revision++;
      this.samples = samples; this.lastClock = key.clock; return true;
    }
    undo() { this.path.restore(this.before); this.path.nextId = this.beforeNextId; this.path.deleted = this.beforeDeleted; }
  }

  // Near-plane clipping prevents paths behind the eye from streaking across the screen.
  function segment(a, b, camera, width, height, project) {
    let qa = project(a, camera, width, height), qb = project(b, camera, width, height);
    if (camera.perspective) {
      const near = Math.max(.1, camera.near || .1);
      if (qa.depth < near && qb.depth < near) return null;
      if (qa.depth < near || qb.depth < near) {
        const t = (near - qa.depth) / (qb.depth - qa.depth), p = a.map((v, i) => v + (b[i] - v) * t);
        if (qa.depth < near) qa = project(p, camera, width, height); else qb = project(p, camera, width, height);
      }
    }
    return [qa, qb];
  }
  function attach(options) {
    const {replay, camera, stage, inspector, button, getClock, isPlaying, seek, pause, play, ensureFree, invalidate} = options;
    const path = new Path(replay.firstClock, replay.lastClock), storageKey = `mcc-dolly-v1:${replay.film.sha256}:${replay.map.sha256}`;
    const rate = 60, radians = Math.PI / 180;
    let selected = null, opened = false, free = false, enabled = true, driving = false, runToEnd = false, showPath = true;
    let recording = null, undoRecording = null, undoClear = null;
    let saved = true, savedMessage = '', points = [], pointsRevision = -1, lastUiAt = 0;
    try { const value = localStorage.getItem(storageKey); if (value) path.restore(JSON.parse(value)); }
    catch { savedMessage = 'The saved path could not be loaded. New edits will replace it.'; }
    const panel = document.createElement('section'); panel.id = 'dollyPanel'; panel.hidden = true; panel.setAttribute('aria-label', 'Dolly camera editor');
    panel.innerHTML = `<div class="dolly-heading"><h2>Dolly cam</h2><button type="button" data-action="close" aria-label="Close dolly editor">×</button></div>
      <div class="dolly-toggles"><label><input data-field="enabled" type="checkbox" checked> Enable dolly</label><label><input data-field="path" type="checkbox" checked> Show 3D path</label></div>
      <div class="dolly-actions"><button type="button" data-action="record" aria-pressed="false">Record movement</button><button type="button" data-action="undo-recording" disabled>Undo recording</button></div>
      <label class="dolly-record-interval">Keyframe interval · seconds<input data-field="interval" type="number" min="0.25" step="any" value="0.25" aria-describedby="dollyIntervalHelp"></label>
      <p id="dollyIntervalHelp" class="dolly-help dolly-record-help">Time between recorded keys (minimum 0.25 seconds). Larger intervals create fewer keys, up to 200 total. The final pose is always captured. Replaces overlapping keyframes; Undo recording restores them.</p>
      <div class="dolly-playback"><button type="button" data-action="play">Play path</button><button type="button" data-action="stop">Stop</button></div>
      <div class="dolly-actions"><button type="button" data-action="add" class="primary">+ Set keyframe</button><button type="button" data-action="update">Update selected</button></div>
      <div class="dolly-subheading"><strong>Keyframes</strong><span data-output="count"></span></div><div class="dolly-keyframes"></div>
      <div class="dolly-actions"><button type="button" data-action="clear" disabled>Delete all keyframes</button></div>
      <div class="dolly-subheading"><strong>Current camera pose</strong><span data-output="selection">No selection</span></div>
      <div class="dolly-fields"><label>Film time · s<input data-field="time" type="number" min="0" step="any"></label><label>Height · Z<input data-field="z" type="number" step="any"></label><label>Position · X<input data-field="x" type="number" step="any"></label><label>Position · Y<input data-field="y" type="number" step="any"></label><label>Yaw · °<input data-field="yaw" type="number" step="any"></label><label>Pitch · °<input data-field="pitch" type="number" min="-83" max="83" step="any"></label></div>
      <div class="dolly-actions"><label>Motion <select data-field="motion"><option value="smooth">Smooth</option><option value="linear">Linear</option></select></label><button type="button" data-action="undo" disabled>Undo delete</button></div>
      <p class="dolly-help">WASD move · Q/E height · drag to look. Move to a film time, frame the shot, then set a keyframe. Disabled points keep their times.</p>
      <p class="dolly-status" role="status" aria-live="polite"></p><small data-output="storage"></small>`;
    inspector.prepend(panel);
    const $ = name => panel.querySelector(`[data-field="${name}"]`), action = name => panel.querySelector(`[data-action="${name}"]`);
    const list = panel.querySelector('.dolly-keyframes'), status = text => { panel.querySelector('.dolly-status').textContent = text; };
    const world = document.createElement('canvas'); world.id = 'dollyPathOverlay'; world.hidden = true; world.setAttribute('aria-hidden', 'true'); stage.append(world);
    const overview = document.createElement('section'); overview.id = 'dollyOverview'; overview.hidden = true; overview.setAttribute('aria-label', 'Live 3D dolly path overview');
    overview.innerHTML = '<div><strong>3D PATH</strong><span data-time></span></div><canvas aria-label="Camera path with keyframes and current camera direction" role="img"></canvas><small>Solid: enabled · hollow: disabled</small>'; stage.append(overview);
    const mini = overview.querySelector('canvas');
    const recordingIndicator = document.createElement('button'); recordingIndicator.id = 'dollyRecordingIndicator'; recordingIndicator.type = 'button'; recordingIndicator.hidden = true; recordingIndicator.setAttribute('aria-label', 'Stop recording camera movement'); stage.append(recordingIndicator);
    const timeline = document.createElement('section'); timeline.id = 'dollyTimeline'; timeline.hidden = true; timeline.setAttribute('aria-label', 'Dolly keyframe timeline');
    timeline.innerHTML = '<span>Dolly</span><div></div>'; document.querySelector('.timeline-tracks').prepend(timeline);
    const timeText = clock => { const s = Math.max(0, (clock - replay.firstClock) / rate); return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`; };
    function save() {
      try { localStorage.setItem(storageKey, JSON.stringify(path.serialize())); saved = true; savedMessage = ''; }
      catch { saved = false; savedMessage = 'Browser storage is full or unavailable. This path is only kept until the film closes.'; }
      storageLabel();
    }
    function storageLabel() { panel.querySelector('[data-output="storage"]').textContent = savedMessage || (saved ? 'Saved locally for this film.' : 'Not saved.'); }
    function editing() { if (recording) return; if (driving || runToEnd) pause(); driving = false; runToEnd = false; }
    function updatePoseFields() {
      const pose = fromCamera(camera), fields = {time: (getClock() - replay.firstClock) / rate, x: pose.position[0], y: pose.position[1], z: pose.position[2], yaw: angle(pose.azimuth) / radians, pitch: -pose.elevation / radians};
      for (const [name, value] of Object.entries(fields)) if (document.activeElement !== $(name)) $(name).value = Number(value.toFixed(3));
    }
    function controls() {
      action('play').disabled = !!recording || !enabled || path.active().length < 2; action('play').textContent = isPlaying() && driving ? 'Pause path' : 'Play path';
      action('add').disabled = !!recording; action('update').disabled = !!recording || !path.keys.some(k => k.id === selected); action('undo').disabled = !!recording || (!undoClear && !path.deleted.length);
      action('undo').textContent = undoClear ? 'Undo clear' : 'Undo delete'; action('clear').disabled = !path.keys.length && !path.deleted.length;
      action('record').textContent = recording ? 'Stop recording' : 'Record movement'; action('record').setAttribute('aria-pressed', String(!!recording));
      action('undo-recording').disabled = !!recording || !undoRecording;
      for (const name of ['enabled','motion','time','interval']) $(name).disabled = !!recording;
      for (const control of list.querySelectorAll('button,input')) control.disabled = !!recording;
      for (const control of timeline.querySelectorAll('button')) control.disabled = !!recording;
      recordingIndicator.hidden = !recording;
      if (recording) { const seconds = Math.max(0,(getClock()-recording.start)/rate).toFixed(1); recordingIndicator.textContent = `${isPlaying() ? '● Recording' : 'Ⅱ Recording paused'} · ${seconds}s · ${recording.samples.length} keys · Stop`; }
      panel.querySelector('[data-output="count"]').textContent = `${path.active().length} active / ${path.keys.length}`;
      panel.querySelector('[data-output="selection"]').textContent = selected ? `K${selected} selected` : 'No selection';
    }
    function rebuild() {
      list.replaceChildren(); timeline.lastElementChild.replaceChildren();
      if (!path.keys.length) { const empty = document.createElement('p'); empty.className = 'dolly-help'; empty.textContent = 'Set two keyframes at different film times to start a path.'; list.append(empty); }
      for (const k of path.keys) {
        const row = document.createElement('div'); row.className = 'dolly-key' + (selected === k.id ? ' selected' : '') + (!k.enabled ? ' disabled' : '');
        const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.checked = k.enabled; toggle.setAttribute('aria-label', `Enable keyframe K${k.id}`);
        toggle.onchange = () => { editing(); path.toggle(k.id, toggle.checked); changed(`K${k.id} ${k.enabled ? 'enabled' : 'disabled; its time and pose are kept'}.`); };
        const choose = document.createElement('button'); choose.type = 'button'; choose.className = 'dolly-select'; choose.textContent = `K${k.id}${k.enabled ? '' : ' · off'}   ${timeText(k.clock)}`; choose.setAttribute('aria-pressed', String(selected === k.id)); choose.onclick = () => select(k);
        const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `Delete keyframe K${k.id}`);
        remove.onclick = () => { editing(); path.remove(k.id); if (selected === k.id) selected = null; changed(`K${k.id} deleted. Undo is available.`); };
        row.append(toggle, choose, remove); list.append(row);
        const marker = document.createElement('button'); marker.type = 'button'; marker.className = k.enabled ? '' : 'disabled'; marker.textContent = '◆'; marker.style.left = `${100 * (k.clock - replay.firstClock) / Math.max(1, replay.lastClock - replay.firstClock)}%`; marker.title = marker.ariaLabel = `K${k.id} · ${timeText(k.clock)}${k.enabled ? '' : ' · disabled'}`; marker.onclick = () => select(k); timeline.lastElementChild.append(marker);
      }
      $('motion').value = path.motion; controls(); updatePoseFields(); storageLabel();
    }
    function changed(message, keepRecordingUndo = false, keepClearUndo = false) { if (!keepRecordingUndo) undoRecording = null; if (!keepClearUndo) undoClear = null; save(); rebuild(); status(message); invalidate(); draw(); }
    function select(k) { ensureFree(); free = true; seek(k.clock); editing(); selected = k.id; applyCamera(camera, k); rebuild(); status(`K${k.id} loaded. Move or rotate, then Update selected.`); invalidate(); draw(); }
    function setOpened(value) {
      if (!value && recording) stopRecording('Recording saved.');
      opened = value; panel.hidden = !opened; inspector.classList.toggle('dolly-editing', opened); document.body.classList.toggle('dolly-open', opened);
      button.setAttribute('aria-pressed', String(opened)); button.setAttribute('aria-expanded', String(opened)); timeline.hidden = !opened;
      if (opened) { ensureFree(); free = true; rebuild(); status(path.keys.length ? 'Path ready. Select a keyframe to edit it.' : 'Frame the first shot and choose Set keyframe.'); }
      invalidate(); draw(); root.dispatchEvent(new Event('resize'));
    }
    button.onclick = () => setOpened(!opened); action('close').onclick = () => setOpened(false);
    function attempt(fn) { try { fn(); } catch (error) { status(error.message); } }
    function stopRecording(message = 'Recording saved.', pauseFilm = true) {
      if (!recording) return;
      const take = recording;
      try { take.capture(getClock(), fromCamera(camera), true); } catch (error) { message = error.message; }
      recording = null; undoRecording = take; driving = false; runToEnd = false;
      selected = take.samples.at(-1)?.id ?? null;
      if (pauseFilm) pause();
      changed(`${message} ${take.samples.length} editable keyframes captured.`, true);
    }
    action('record').onclick = () => attempt(() => {
      if (recording) { stopRecording(); return; }
      if (getClock() >= replay.lastClock) throw Error('Move to an earlier film time before recording.');
      const interval = Number($('interval').value);
      if (!$('interval').validity.valid || !Number.isFinite(interval) || interval < .25) throw Error('Enter a keyframe interval of at least 0.25 seconds.');
      ensureFree(); free = true; editing();
      const take = new MovementRecording(path, getClock(), fromCamera(camera), interval * rate);
      recording = take; undoRecording = null; undoClear = null; driving = false; runToEnd = false; selected = null; enabled = true; $('enabled').checked = true;
      save(); rebuild(); play(); controls(); status('Recording movement. Fly and look freely; Stop recording keeps the take.'); invalidate(); draw();
    });
    recordingIndicator.onclick = () => stopRecording();
    action('undo-recording').onclick = () => {
      if (!undoRecording || recording) return;
      editing(); undoRecording.undo(); undoRecording = null; selected = null; changed('Recording undone. Previous keyframes restored.');
    };
    for (const type of ['add', 'update']) action(type).onclick = () => attempt(() => {
      ensureFree(); free = true; editing();
      const k = path.set(getClock(), fromCamera(camera), type === 'update' ? selected : null); selected = k.id;
      changed(`K${k.id} ${type === 'add' ? 'set' : 'updated'} at ${timeText(k.clock)}.`);
    });
    action('clear').onclick = () => {
      if (recording) stopRecording();
      pause(); driving = false; runToEnd = false;
      undoClear = {value: path.serialize(), nextId: path.nextId, deleted: path.deleted.slice(), selected};
      path.restore({schema: 'mcc-dolly-path/v1', motion: path.motion, keys: []}); selected = null;
      changed('All keyframes deleted. Undo clear is available until the next path edit or recording.', false, true);
    };
    action('undo').onclick = () => attempt(() => {
      editing();
      if (undoClear) {
        path.restore(undoClear.value); path.nextId = undoClear.nextId; path.deleted = undoClear.deleted; selected = undoClear.selected;
        changed('Cleared keyframes restored.'); return;
      }
      const k = path.undo(); if (k) { selected = k.id; changed(`K${k.id} restored.`); }
    });
    action('play').onclick = () => {
      if (isPlaying() && driving) { pause(); controls(); status('Path paused.'); return; }
      const active = path.active(); if (!enabled || active.length < 2) return;
      ensureFree(); free = true;
      if (getClock() < active[0].clock || getClock() >= active.at(-1).clock) seek(active[0].clock);
      driving = true; runToEnd = true; apply(); play(); controls(); status('Playing path with the film. Move the camera to pause and edit.');
    };
    action('stop').onclick = () => { if (recording) { stopRecording(); return; } pause(); const first = path.active()[0]; if (first) seek(first.clock); runToEnd = false; controls(); status('Path stopped.'); };
    $('enabled').onchange = () => { editing(); enabled = $('enabled').checked; controls(); status(enabled ? 'Dolly enabled. Play or scrub to follow the path.' : 'Dolly disabled. Keyframes are kept; freecam is available.'); invalidate(); draw(); };
    $('path').onchange = () => { showPath = $('path').checked; invalidate(); draw(); };
    $('motion').onchange = () => { editing(); path.motion = $('motion').value; path.revision++; changed(`Motion: ${path.motion}.`); };
    $('time').max = String((replay.lastClock - replay.firstClock) / rate);
    $('time').onchange = () => {
      if (!$('time').validity.valid || $('time').value === '') { status('Choose a time inside this film.'); return; }
      const pose = fromCamera(camera); pause(); seek(replay.firstClock + Number($('time').value) * rate); editing(); applyCamera(camera, pose); updatePoseFields(); status('Capture time changed. Current camera pose is retained.'); invalidate(); draw();
    };
    for (const name of ['x', 'y', 'z', 'yaw', 'pitch']) $(name).oninput = () => {
      if (!$(name).validity.valid || $(name).value === '' || !Number.isFinite(Number($(name).value))) return;
      ensureFree(); free = true; editing(); const pose = fromCamera(camera), value = Number($(name).value);
      if (name === 'yaw') pose.azimuth = angle(value * radians); else if (name === 'pitch') pose.elevation = -clamp(value, -83, 83) * radians; else pose.position[['x', 'y', 'z'].indexOf(name)] = value;
      if (!validPose(pose)) { status('Position is outside the supported world range.'); return; }
      applyCamera(camera, pose); status(recording ? 'Recording camera movement.' : 'Unsaved pose. Set a keyframe or update the selected one.'); controls(); invalidate(); draw();
    };
    function apply() { if (free && enabled && driving) { const pose = path.sample(getClock()); if (pose) applyCamera(camera, pose); } }
    function sync() {
      if (recording) {
        if (getClock() >= replay.lastClock) { stopRecording('Recording reached the end of the film.'); return; }
        if (isPlaying()) {
          try {
            if (recording.capture(getClock(), fromCamera(camera))) { save(); rebuild(); invalidate(); }
          } catch (error) { stopRecording(error.message); }
        }
        return;
      }
      if (free && enabled && driving && runToEnd && isPlaying()) {
        const last = path.active().at(-1);
        if (last && getClock() >= last.clock) { pause(); runToEnd = false; seek(last.clock); status('Path finished.'); }
      }
      apply();
    }
    function polyline() {
      if (pointsRevision === path.revision) return points;
      const active = path.active(); points = [];
      for (let i = 0; i + 1 < active.length; i++) for (let n = 0; n < 24; n++) points.push(path.sample(active[i].clock + (active[i + 1].clock - active[i].clock) * n / 24).position);
      if (active.length) points.push([...active.at(-1).position]); pointsRevision = path.revision; return points;
    }
    function canvasContext(canvas) {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(root.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) { canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr); }
      const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); return {ctx, w, h};
    }
    function paint(canvas, view, miniature, current) {
      const {ctx, w, h} = canvasContext(canvas); if (!w || !h) return;
      const R = root.HaloRenderer, accent = enabled ? '#e7bb72' : '#9ba8ae';
      const line = (a, b, color, width = 1, dashed = false) => { const pair = segment(a, b, view, w, h, R.project); if (!pair) return; ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dashed ? [4, 4] : []); ctx.moveTo(pair[0].x, pair[0].y); ctx.lineTo(pair[1].x, pair[1].y); ctx.stroke(); ctx.setLineDash([]); };
      const span = view.dollySpan || 4;
      if (miniature) {
        const z = view.groundZ, c = view.center, step = span / 8;
        for (let i = -4; i <= 4; i++) { line([c[0]+i*step,c[1]-span/2,z], [c[0]+i*step,c[1]+span/2,z], '#344438'); line([c[0]-span/2,c[1]+i*step,z], [c[0]+span/2,c[1]+i*step,z], '#344438'); }
      }
      const points = polyline();
      // One stroke for the route instead of thousands of canvas submissions.
      ctx.beginPath(); ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.setLineDash(enabled ? [] : [4, 4]);
      let previous = null;
      for (let i = 1; i < points.length; i++) {
        const pair = segment(points[i - 1], points[i], view, w, h, R.project);
        if (!pair) { previous = null; continue; }
        if (!previous || previous.x !== pair[0].x || previous.y !== pair[0].y) ctx.moveTo(pair[0].x, pair[0].y);
        ctx.lineTo(pair[1].x, pair[1].y); previous = pair[1];
      }
      ctx.stroke(); ctx.setLineDash([]);
      for (const k of path.keys) {
        const q = R.project(k.position, view, w, h); if (q.visible === false || q.x < 0 || q.y < 0 || q.x > w || q.y > h) continue;
        if (miniature) line([k.position[0], k.position[1], view.groundZ], k.position, '#6b7b70', 1, true);
        const f = forward(k), length = miniature ? span * .055 : .7;
        line(k.position, k.position.map((v, i) => v + f[i]*length), k.enabled ? accent : '#98a49e', 1.5, !k.enabled);
        ctx.beginPath(); ctx.arc(q.x,q.y,k.id === selected ? 5 : 3.5,0,TAU); ctx.fillStyle = k.enabled ? accent : '#111914'; ctx.fill(); ctx.strokeStyle = k.enabled ? accent : '#98a49e'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.font = '11px Segoe UI'; ctx.lineWidth = 3; ctx.strokeStyle = '#101913'; ctx.fillStyle = '#fff4dc'; const label = `K${k.id}${k.enabled ? '' : ' off'}`;
        const x = Math.min(w - ctx.measureText(label).width - 3, q.x + 8), y = Math.max(13, q.y - 8); ctx.strokeText(label,x,y); ctx.fillText(label,x,y);
      }
      if (miniature && current) {
        const p = current.position, f = forward(current), right = [Math.cos(current.azimuth), -Math.sin(current.azimuth), 0], m = root.HaloRenderer.basis({mode:'3d',azimuth:current.azimuth,elevation:current.elevation}), size = span*.08;
        const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) => p.map((v,i) => v + f[i]*size + right[i]*x*size*.5 + m[i*3+1]*y*size*.3));
        corners.forEach((c,i) => {line(p,c,'#e9f3ef',1.5); line(c,corners[(i+1)%4],'#e9f3ef',1.5);});
      }
    }
    function draw() {
      const visible = free && showPath && path.keys.length > 0 && !root.HaloPresentation?.cleanFeed;
      world.hidden = overview.hidden = !visible; if (!visible) return;
      const presented = options.presentedView?.(), view = presented?.camera || (!options.isDetailed?.() ? camera : null);
      // While the child retains an older frame, project against that frame's camera.
      if (view) paint(world, view, false); else canvasContext(world);
      const pose = view ? fromCamera(view) : fromCamera(camera), positions = path.keys.map(k => k.position).concat([pose.position]);
      const lo = [0,1,2].map(i => Math.min(...positions.map(p => p[i]))), hi = [0,1,2].map(i => Math.max(...positions.map(p => p[i])));
      const span = Math.max(4,...hi.map((v,i) => v-lo[i]))*1.5;
      const miniCamera = {mode:'3d', center:lo.map((v,i)=>(v+hi[i])/2), azimuth:-.6, elevation:.7, scale:Math.min(mini.clientWidth,mini.clientHeight)/span*.85, dollySpan:span, groundZ:lo[2]};
      paint(mini,miniCamera,true,pose); overview.querySelector('[data-time]').textContent = timeText(presented?.clock ?? getClock());
      if (opened && performance.now() - lastUiAt > 100) { updatePoseFields(); controls(); lastUiAt = performance.now(); }
    }
    const observer = new ResizeObserver(() => draw()); observer.observe(stage);
    root.addEventListener('pagehide', () => { if (recording) stopRecording('Recording saved.', false); observer.disconnect(); }, {once:true});
    rebuild(); storageLabel();
    return {path, draw, sync,
      get visible() { return free && showPath && path.keys.length > 0 && !root.HaloPresentation?.cleanFeed; },
      setFree(value) { if (!value && recording) stopRecording('Recording ended when leaving Freecam.', false); free = value; if (!value) { driving = false; runToEnd = false; if (opened) setOpened(false); } draw(); },
      beforeSeek() { if (recording) stopRecording('Recording ended before seeking.', false); },
      onSeek() { if (free && enabled) { driving = true; apply(); } if (opened) {updatePoseFields(); controls();} },
      onPlay() { if (!recording && free && enabled && path.active().length >= 2) { driving = true; apply(); } controls(); },
      manual() { if (!free || recording) return; editing(); if (opened) { status('Editing freecam. Set a keyframe or update the selected one.'); controls(); } },
      refresh() { if (opened && (!isPlaying() || performance.now() - lastUiAt > 100)) { updatePoseFields(); controls(); lastUiAt = performance.now(); } draw(); },
      get state() { return {enabled,driving,opened,showPath,selected,keys:path.keys.length,active:path.active().length,saved,recording:!!recording,recordedKeys:recording?.samples.length??0}; }
    };
  }
  root.HaloDollyCamera = {Path, MovementRecording, fromCamera, applyCamera, forward, segment, attach};
})(typeof window === 'undefined' ? globalThis : window);
