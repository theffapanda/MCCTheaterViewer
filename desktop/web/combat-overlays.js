/* Optional, seekable recorded vitality and configured frag/plasma blast ranges. */
(function (root) {
  'use strict';
  function indexAt(rows, clock, order) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (root.HaloPlayback.beforeOrAt(rows[mid].key, clock, order)) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }
  function vitality(track, clock, order = Infinity) {
    if (!track || track.slot < 0 || !root.HaloPlayback.beforeOrAt(track.start, clock, order) || track.end && root.HaloPlayback.beforeOrAt(track.end, clock, order)) return null;
    const rows = track.vitality || [], row = rows[indexAt(rows, clock, order)];
    return { health: row?.health?.value ?? null, shield: row?.shield?.value ?? null, source: row || null };
  }
  // A full shield can round to 64/254*4. Do not label its half-bin error an overshield.
  const displayShield = value => Number.isFinite(value) && Math.abs(value - 1) <= 2 / 254 + 1e-6 ? 1 : value;
  const percent = value => Number.isFinite(value) ? Math.round(Math.max(0, value) * 100) + '%' : '—';
  function label(value) { return `Health ${percent(value?.health)} · Shield ${percent(displayShield(value?.shield))}`; }
  function bars(ctx, value, x, y, width = 86, alpha = 1) {
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.fillStyle = '#091018eb'; ctx.fillRect(x - 3, y - 3, width + 6, 32);
    ctx.font = '10px Segoe UI, sans-serif'; ctx.textAlign = 'left';
    ctx.fillStyle = '#edf4ff'; ctx.fillText(`H ${percent(value?.health)}  S ${percent(displayShield(value?.shield))}`, x, y + 7);
    for (const [i, name, color] of [[0, 'health', '#f08080'], [1, 'shield', '#7edcff']]) {
      const v = name === 'shield' ? displayShield(value?.shield) : value?.health, top = y + 11 + i * 8;
      ctx.fillStyle = '#354351'; ctx.fillRect(x, top, width, 5);
      if (Number.isFinite(v)) {
        ctx.fillStyle = color; ctx.fillRect(x, top, width * Math.max(0, Math.min(1, v)), 5);
        if (name === 'shield' && v > 1) {
          ctx.fillStyle = '#ffd56e'; ctx.fillRect(x, top, width * Math.min(1, v - 1), 2);
        }
      }
    }
    ctx.restore();
  }
  function blasts(replay, clock, order = Infinity, rate = replay.rate.value) {
    const rows = replay.blasts || [], result = [], duration = rate * .8;
    for (let i = indexAt(rows, clock, order); i >= 0 && clock - rows[i].key[0] < duration; i--) {
      const b = rows[i]; result.push({ ...b, fade: 1 - (clock - b.key[0]) / duration });
    }
    return result;
  }
  const tint = b => b.kind === 'plasma' ? [.36, .82, 1] : [1, .64, .24];
  function rings(blasts) {
    const result = [];
    for (const b of blasts) for (let axis = 0; axis < 3; axis++) {
      const trail = [];
      for (let i = 0; i <= 64; i++) {
        const p = b.position.slice(), angle = i * Math.PI * 2 / 64;
        p[(axis + 1) % 3] += b.radius * Math.cos(angle);
        p[(axis + 2) % 3] += b.radius * Math.sin(angle);
        trail.push(p);
      }
      result.push({ position: b.position, trail, tracer: true, color: tint(b).map(v => v * (.25 + .75 * b.fade)) });
    }
    return result;
  }
  function draw2d(ctx, blasts, camera, width, height, bounds) {
    ctx.save();
    for (const b of blasts) {
      const zDistance = Math.max(bounds[2][0] - b.position[2], b.position[2] - bounds[2][1], 0);
      if (zDistance >= b.radius) continue;
      const radius = Math.sqrt(b.radius ** 2 - zDistance ** 2), q = root.HaloRenderer.project(b.position, camera, width, height);
      const edge = root.HaloRenderer.project([b.position[0] + radius, b.position[1], b.position[2]], camera, width, height);
      const size = Math.hypot(edge.x - q.x, edge.y - q.y), rgb = tint(b).map(v => Math.round(v * 255));
      ctx.beginPath(); ctx.arc(q.x, q.y, size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb},${.07 * b.fade})`; ctx.fill();
      ctx.strokeStyle = `rgba(${rgb},${b.fade})`; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();
  }
  root.HaloCombatOverlays = { vitality, percent, displayShield, label, bars, blasts, rings, draw2d };
})(globalThis);
