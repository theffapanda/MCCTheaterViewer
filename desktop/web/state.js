/* Pure playback sampling shared by 2D and 3D. No movement simulation. */
(function (root) {
  'use strict';
  const beforeOrAt = (a, clock, order = Infinity) => a[0] < clock || a[0] === clock && a[1] <= order;
  // Resolve once in film order, not viewing order, so seeks cannot change identity.
  function retainTeams(replay) {
    const known = new Map();
    for (const track of [...replay.tracks].sort((a,b)=>a.start[0]-b.start[0]||a.start[1]-b.start[1])) {
      if (track.playerId == null) continue;
      const prior = known.get(track.playerId);
      if (track.team == null && prior) {
        track.team = prior.team;
        track.teamSource = {...prior.teamSource, inherited: true, fromTrack: prior.id};
      }
      // Explicit non-team values also replace the previous state.
      if (track.slot >= 0 && track.team != null) known.set(track.playerId, track);
    }
  }
  function lastIndex(rows, clock, order = Infinity) {
    let lo = 0, hi = rows.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (beforeOrAt(rows[mid], clock, order)) lo = mid + 1; else hi = mid; }
    return lo - 1;
  }
  function sampleTrack(track, clock, options = {}) {
    const sample=sampleWorldTrack(track,clock,options);
    return sample&&root.HaloVisibleVehicleTimeline?.sampleActor?root.HaloVisibleVehicleTimeline.sampleActor(track,clock,options.order??Infinity,sample):sample;
  }
  function sampleWorldTrack(track, clock, options = {}) {
    const { order = Infinity, rate = 60, maxGap = .25, interpolate = true, maxJump = 4, maxSpeed = 60 } = options;
    if (!beforeOrAt(track.start, clock, order) || track.end && beforeOrAt(track.end, clock, order)) return null;
    const i = lastIndex(track.positions, clock, order), a = track.positions[i];
    const out = { track, position: null, status: 'awaiting sample', sample: a || null, nextSample: null, sampleIndex: i, age: null, aim: null };
    const aimIndex = lastIndex(track.aims, clock, order), aim = track.aims[aimIndex];
    if (aim) out.aim = { direction: aim.slice(3, 6), age: (clock - aim[0]) / rate, sample: aim };
    // Presentation only: never blend across long gaps, segment ends or ordered seeks.
    const nextAim = track.aims[aimIndex + 1];
    if (options.interpolateAim && interpolate && order === Infinity && aim && nextAim && clock > aim[0] &&
        nextAim[0] > aim[0] && (nextAim[0] - aim[0]) / rate <= maxGap &&
        (!track.end || nextAim[0] < track.end[0])) {
      const a = aim.slice(3, 6), b = nextAim.slice(3, 6), an = Math.hypot(...a), bn = Math.hypot(...b);
      if (an > 0 && bn > 0) {
        const dot = Math.max(-1, Math.min(1, a.reduce((sum, x, i) => sum + x * b[i], 0) / (an * bn)));
        if (dot > -.999) {
          const f = (clock - aim[0]) / (nextAim[0] - aim[0]), angle = Math.acos(dot), sine = Math.sin(angle);
          const wa = dot > .999 ? 1 - f : Math.sin((1 - f) * angle) / sine;
          const wb = dot > .999 ? f : Math.sin(f * angle) / sine;
          const direction = a.map((x, i) => wa * x / an + wb * b[i] / bn), length = Math.hypot(...direction);
          out.aim = { ...out.aim, direction: direction.map(x => x / length) };
        }
      }
    }
    if (!a) return out;
    out.age = (clock - a[0]) / rate;
    if (a[7]) { out.status = 'saturated coordinate'; return out; }
    out.position = a.slice(3, 6);
    if (clock === a[0]) { out.status = 'recorded'; return out; }
    if (out.age > maxGap) { out.status = 'stale'; return out; }
    out.status = 'held sample';
    const b = track.positions[i + 1];
    if (!interpolate || !b || b[7] || b[0] <= a[0]) return out;
    const dt = (b[0] - a[0]) / rate;
    const distance = Math.hypot(b[3] - a[3], b[4] - a[4], b[5] - a[5]);
    if (dt > maxGap) return out;
    if (distance > maxJump || distance / dt > maxSpeed) { out.status = 'discontinuity'; return out; }
    const f = (clock - a[0]) / (b[0] - a[0]);
    out.position = a.slice(3, 6).map((v, j) => v + f * (b[j + 3] - v));
    out.status = 'interpolated'; out.nextSample = b;
    // Keep aim as the last recorded replicated state, not a guessed camera angle.
    return out;
  }
  function stateAt(replay, clock, options = {}) {
    const units = replay.tracks.map(t => sampleTrack(t, clock, { rate: replay.rate.value, ...options })).filter(Boolean);
    return { clock, units, controlled: units.filter(s => s.track.slot >= 0), unowned: units.filter(s => s.track.slot < 0) };
  }
  // A death is a gap between controlled-unit segments for the same player.
  // Anchor the marker at the last recorded position before control is lost.
  // A player's final unit has no later segment; it is a death (respawn: null)
  // only when the film records one: a death-counter increment at the end
  // clock or a health sample at or below zero.
  function deaths(replay) {
    const result = [];
    const increments = (id, column, clock) => {
      let previous = null; const found = [];
      for (const row of replay.combat?.players?.[id] || []) {
        if (row[0] > clock) break;
        if (row[0] === clock && previous !== null && row[column] > previous) found.push(row);
        if (row[column] !== null) previous = row[column];
      }
      return found;
    };
    const damageByVictim = new Map();
    for (const hit of replay.combat?.damageEvents || []) {
      const key = `${hit.victim}:${hit.key[0]}:${hit.datum}`;
      if (!damageByVictim.has(key)) damageByVictim.set(key, []);
      damageByVictim.get(key).push(hit);
    }
    function attribution(player, track, end) {
      const death = increments(player.identifier, 3, end[0])[0];
      if (!death) return null;
      const hits = (damageByVictim.get(`${player.identifier}:${end[0]}:${track.datum}`) || [])
        .filter(h => h.body > 0 && beforeOrAt(h.key, ...end) && beforeOrAt(track.start, ...h.key));
      const owners = [...new Set(hits.map(h => h.attacker))];
      const credited = owners.filter(id => id && id !== player.identifier && increments(id, 2, end[0]).length);
      const id = credited.length === 1 ? credited[0] : credited.length === 0 && owners.length === 1 ? owners[0] : null;
      const killer = replay.players.find(p => p.identifier === id);
      if (!killer) return null;
      const hit = hits.find(h => h.attacker === id), credit = increments(id, 2, end[0])[0];
      const knownAt = [death, hit.key, ...(credited.length === 1 ? [credit] : [])]
        .map(k => k.slice(0, 2)).sort((a,b) => a[0]-b[0] || a[1]-b[1]).at(-1);
      return { playerId: id, name: killer.gamertag, suicide: id === player.identifier, knownAt,
        sourceBit: hit.sourceBit, evidence: credited.length === 1 ? 'same-clock damage and recorded kill/death increments' : 'sole same-clock body-damage owner and recorded death increment' };
    }
    for (const player of replay.players) {
      const tracks = replay.tracks.filter(t => t.slot >= 0 && t.playerId === player.identifier && t.positions.length)
        .sort((a, b) => a.start[0] - b.start[0] || a.start[1] - b.start[1]);
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i], end = track.end;
        if (!end) continue;
        const next = tracks.slice(i + 1).find(t => t.start[0] > end[0] || t.start[0] === end[0] && t.start[1] > end[1]);
        if (next ? next.start[0] <= end[0] : !increments(player.identifier, 3, end[0]).length &&
            !(track.vitality || []).some(v => v.health?.value <= 0 && beforeOrAt(v.key, ...end))) continue;
        const sample = [...track.positions].reverse().find(p => !p[7]);
        if (sample) result.push({ playerId: player.identifier, name: player.gamertag, start: end, respawn: next ? next.start : null, position: sample.slice(3, 6), track, killer: attribution(player, track, end) });
      }
    }
    return result.sort((a, b) => a.start[0] - b.start[0] || a.start[1] - b.start[1]);
  }
  function killerLabel(death, clock = Infinity, order = Infinity) {
    const killer = death?.killer;
    if (!killer || !beforeOrAt(killer.knownAt, clock, order)) return 'Killer not recorded';
    return killer.suicide ? 'Suicide' : `Killed by ${killer.name}`;
  }
  // Derived from replay time, so pausing and seeking never retain stale messages.
  function killFeed(records, clock, options = {}) {
    const { order = Infinity, rate = 60, seconds = 8, limit = 4 } = options;
    return records.filter(d => beforeOrAt(d.start, clock, order) && clock - d.start[0] < seconds * rate)
      .slice(-limit).map(d => {
        const killer = d.killer && beforeOrAt(d.killer.knownAt, clock, order) ? d.killer : null;
        return { text: killer ? killer.suicide ? `${d.name} committed suicide` : `${killer.name} killed ${d.name}` : `${d.name} died`,
          opacity: Math.min(1, Math.max(0, (seconds - (clock - d.start[0]) / rate) / 1.5)) };
      });
  }
  function trail(track, clock, options = {}) {
    const { order = Infinity, rate = 60, seconds = 3, maxGap = .25, maxJump = 4, maxSpeed = 60 } = options;
    const end = lastIndex(track.positions, clock, order);
    const start = Math.max(0, lastIndex(track.positions, clock - seconds * rate));
    const paths = []; let run = [], previous = null;
    for (let i = start; i <= end; i++) {
      const p = track.positions[i];
      if (p[0] < clock - seconds * rate) continue;
      const dt = previous ? (p[0] - previous[0]) / rate : 0;
      const distance = previous ? Math.hypot(p[3] - previous[3], p[4] - previous[4], p[5] - previous[5]) : 0;
      if (p[7] || previous && (dt > maxGap || distance > maxJump || (dt > 0 ? distance / dt > maxSpeed : distance > 0))) {
        if (run.length) paths.push(run); run = []; previous = null;
      }
      if (!p[7]) { run.push(p); previous = p; }
    }
    if (run.length) paths.push(run);
    return paths;
  }
  // Keep selection attached to a player identity across living and corpse tracks.
  // Corpse tracks lose their owner slot but retain the original unit lifetime.
  function animatedFocus(replay, playerId, clock, options = {}, selectedState = null, frameIndex = null) {
    const order = options.order ?? Infinity;
    // Original replay order is significant when controlled segments overlap.
    // Search from its end; sorting by time would change the existing winner.
    const owned = frameIndex ? frameIndex.players.get(playerId) || [] : replay.tracks;
    let active = null, latest = null;
    for (let i = owned.length - 1; i >= 0; i--) {
      const t = owned[i];
      if (!(t.slot >= 0 && t.playerId === playerId && beforeOrAt(t.start, clock, order))) continue;
      latest ||= t;
      if (!t.end || !beforeOrAt(t.end, clock, order)) { active = t; break; }
    }
    const track = active || latest;
    if (!track) return null;
    const health = latestHealth(track, clock, order);
    // A death is the unit leaving its player. A zero health row is not one: health is replicated in 1/127 steps and a
    // living unit can read 0 (Citadel 2E98E608 owner at 5791, alive in MCC until the hand-off at 6047; across 9 reference
    // films 4 such rows, 7-256 ticks before the death, and none on a death tick).
    const dead = !active && ['ownership-change', 'deletion'].includes(track.endReason);
    if (!dead) return { mode: 'first', track, bodyTrack: track, sample: !options.interpolateAim && selectedState?.track.id === track.id ? selectedState : sampleTrack(track, clock, options) };
    return deathFocus(replay, track, health, clock, options, frameIndex);
  }
  function latestHealth(track, clock, order) {
    const vitality = track.vitality || [];
    for (let i = vitality.length - 1; i >= 0; i--) {
      const row = vitality[i];
      if (beforeOrAt(row.key, clock, order) && row.health) return row;
    }
    return null;
  }
  function deathFocus(replay, track, health, clock, options, frameIndex) {
    const order = options.order ?? Infinity;
    const bodies = frameIndex ? frameIndex.lifetimes.get(track.lifetime) || [] : replay.tracks;
    // Use the most recent recorded corpse position, even after it stops updating
    // or is removed. Never borrow a position from a new unit with a reused datum.
    let bodyTrack = track, position = null;
    for (const body of bodies) {
      if (body.lifetime !== track.lifetime || !beforeOrAt(body.start, clock, order)) continue;
      let p = null;
      for (let i = lastIndex(body.positions, clock, order); i >= 0; i--) {
        if (!body.positions[i][7]) { p = body.positions[i]; break; }
      }
      if (p && (!position || beforeOrAt(position, p[0], p[1]))) { position = p; bodyTrack = body; }
    }
    const aim = bodyTrack.aims[lastIndex(bodyTrack.aims, clock, order)] || track.aims[lastIndex(track.aims, clock, order)];
    const sample = position ? { track: bodyTrack, position: position.slice(3, 6), sample: position, status: 'body', age: (clock-position[0])/(options.rate||60), aim: aim ? { direction: aim.slice(3,6), sample: aim } : { direction: [1,0,0] } } : null;
    return { mode: 'death', track, bodyTrack, sample, deathKey: track.end ?? (health?.health.value <= 0 ? health.key : null) };
  }
  // One synchronous packet owns these tables and its sampled results. Rebuild
  // for every packet: decoded sources can be replaced or edited in place, and
  // vehicle transforms/accessors can change even at an unchanged film clock.
  // No persistent cache or caller-managed source revision is required.
  function createFrame(replay, clock, options = {}) {
    const players = new Map(), lifetimes = new Map(), focuses = new Map();
    for (const track of replay.tracks) {
      if (track.slot >= 0) {
        let owned = players.get(track.playerId);
        if (!owned) players.set(track.playerId, owned = []);
        owned.push(track);
      }
      let bodies = lifetimes.get(track.lifetime);
      if (!bodies) lifetimes.set(track.lifetime, bodies = []);
      bodies.push(track);
    }
    const sampling = {...options}, index = {players, lifetimes};
    return {focus(playerId, selectedState = null) {
      // selectedState can bypass sampling only when aim interpolation is off.
      const selected = sampling.interpolateAim ? null : selectedState;
      let bySelection = focuses.get(playerId);
      if (!bySelection) focuses.set(playerId, bySelection = new Map());
      if (!bySelection.has(selected)) bySelection.set(selected, animatedFocus(replay, playerId, clock, sampling, selectedState, index));
      return bySelection.get(selected);
    },
    // Earlier unit lifetimes stay in the world as corpses until the film's
    // entity_deletion for that unit (buildReplay closes the corpse track with
    // endReason 'deletion'). The native host garbage-collects corpses and the
    // deletion is recorded, so nothing here is timed or capped by the viewer.
    // A player's current life (focus) is excluded through `shownLifetimes`.
    corpses(shownLifetimes = new Set()) {
      const order = sampling.order ?? Infinity, result = [];
      for (const owned of players.values()) {
        const latestByLifetime = new Map();
        for (const t of owned) if (beforeOrAt(t.start, clock, order)) latestByLifetime.set(t.lifetime, t);
        for (const [lifetime, track] of latestByLifetime) {
          if (shownLifetimes.has(lifetime)) continue;
          const life = lifetimes.get(lifetime) || [];
          if (life.some(t => t.endReason === 'deletion' && t.end && beforeOrAt(t.end, clock, order))) continue;
          const health = latestHealth(track, clock, order);
          const ended = track.end && beforeOrAt(track.end, clock, order) && ['ownership-change', 'deletion'].includes(track.endReason);
          if (!ended) continue;
          const corpse = deathFocus(replay, track, health, clock, sampling, index);
          if (corpse.sample?.position) result.push(corpse);
        }
      }
      return result;
    }};
  }
  // Largest number of simultaneously existing unit lifetimes (living or corpse)
  // in the film: creation to recorded deletion, or to the film end.
  function maxConcurrentBodies(replay) {
    const spans = new Map();
    for (const t of replay.tracks) {
      if (t.lifetime == null) continue;
      const span = spans.get(t.lifetime) || { start: t.start[0], end: Infinity };
      span.start = Math.min(span.start, t.start[0]);
      if (t.endReason === 'deletion' && t.end) span.end = t.end[0];
      spans.set(t.lifetime, span);
    }
    const events = [];
    for (const { start, end } of spans.values()) events.push([start, 1], [end, -1]);
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let live = 0, max = 0;
    for (const [, delta] of events) { live += delta; max = Math.max(max, live); }
    return max;
  }
  // Follow a player identity across owned units and the intervening corpse life.
  // Never borrow a future unit position while the new life awaits its first sample.
  function followAnchor(replay, playerId, clock, options = {}, snapshot = null) {
    const current = snapshot?.controlled.find(s => s.track.playerId === playerId && s.position && s.status !== 'stale' && s.status !== 'saturated coordinate');
    if (current) return current;
    const focus = animatedFocus(replay, playerId, clock, options);
    const sample = focus?.sample;
    return sample?.position && sample.status !== 'stale' && sample.status !== 'saturated coordinate' ? sample : null;
  }
  root.HaloPlayback = { retainTeams, beforeOrAt, lastIndex, sampleTrack, stateAt, trail, deaths, killerLabel, killFeed, animatedFocus, createFrame, followAnchor, maxConcurrentBodies };
})(globalThis);
