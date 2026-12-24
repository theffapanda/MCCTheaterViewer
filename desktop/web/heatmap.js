/* Time-weighted presence in native Halo coordinates. No action or death inference. */
(function (root) {
  'use strict';
  class Heatmap {
    constructor(replay, bounds) {
      this.replay = replay;
      this.bounds = bounds;
      const spanX = bounds[0][1] - bounds[0][0], spanY = bounds[1][1] - bounds[1][0];
      this.cell = Math.max(spanX, spanY) / 256;
      this.width = Math.max(1, Math.ceil(spanX / this.cell));
      this.height = Math.max(1, Math.ceil(spanY / this.cell));
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.width; this.canvas.height = this.height;
      this.context = this.canvas.getContext('2d');
      this.key = null;
    }
    compute(options) {
      const key = JSON.stringify(options);
      if (key === this.key) return this.result;
      const { start, end, rate, maxGap, playerId, team, zMin, zMax, radius } = options;
      const { width, height, cell, bounds } = this;
      const grid = new Float64Array(width * height);
      // A separate volume keeps stacked floors apart in the orbit view. The
      // tactical raster still combines selected heights into an X/Y projection.
      const volume = options.spatial ? this.createVolume() : null;
      let seconds = 0, outsideSeconds = 0;
      const contributors = new Set();
      for (const track of this.replay.tracks) {
        if (track.slot < 0 || playerId !== null && track.playerId !== playerId || team !== null && track.team !== team) continue;
        if (track.start[0] >= end || track.end && track.end[0] <= start) continue;
        const rows = track.positions;
        // Adjacent pairs stay inside one ownership segment. Same-clock updates
        // have no duration; the last one becomes the start of the next interval.
        for (let i = 1; i < rows.length; i++) {
          const a = rows[i - 1], b = rows[i], ticks = b[0] - a[0], dt = ticks / rate;
          if (a[0] >= end) break;
          if (b[0] <= start || dt <= 0 || dt > maxGap || a[7] || b[7]) continue;
          if (![a[3], a[4], a[5], b[3], b[4], b[5]].every(Number.isFinite)) continue;
          const dx = b[3] - a[3], dy = b[4] - a[4], dz = b[5] - a[5];
          const distance = Math.hypot(dx, dy, dz);
          if (distance > 4 || distance / dt > 60) continue;
          let lo = Math.max(0, (start - a[0]) / ticks, (track.start[0] - a[0]) / ticks);
          let hi = Math.min(1, (end - a[0]) / ticks, track.end ? (track.end[0] - a[0]) / ticks : 1);
          if (zMin !== null) {
            if (dz === 0) { if (a[5] < zMin || a[5] > zMax) continue; }
            else {
              const z0 = (zMin - a[5]) / dz, z1 = (zMax - a[5]) / dz;
              lo = Math.max(lo, Math.min(z0, z1)); hi = Math.min(hi, Math.max(z0, z1));
            }
          }
          if (hi <= lo) continue;
          // Midpoint integration at <= half-cell steps retains total duration.
          const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * (hi - lo) / (cell * .5)), volume ? Math.ceil(Math.abs(dz) * (hi - lo) / (volume.cell[2] * .5)) : 1);
          const weight = dt * (hi - lo) / steps;
          for (let j = 0; j < steps; j++) {
            const f = lo + (j + .5) / steps * (hi - lo);
            const x = Math.floor((a[3] + dx * f - bounds[0][0]) / cell);
            // Canvas row zero is world Y maximum, matching the tactical view.
            const y = Math.floor((bounds[1][1] - a[4] - dy * f) / cell);
            if (x < 0 || x >= width || y < 0 || y >= height) { outsideSeconds += weight; continue; }
            if (volume) {
              const xyz = [a[3] + dx * f, a[4] + dy * f, a[5] + dz * f];
              const cell3 = xyz.map((v, axis) => Math.floor((v - volume.origin[axis]) / volume.cell[axis]));
              if (!cell3.every((v, axis) => v >= 0 && v < volume.size[axis])) { outsideSeconds += weight; continue; }
              volume.values[(cell3[2] * volume.size[1] + cell3[1]) * volume.size[0] + cell3[0]] += weight;
            }
            grid[y * width + x] += weight; seconds += weight; contributors.add(track.playerId);
          }
        }
      }
      const sigma = Math.max(.5, radius / cell), reach = Math.ceil(sigma * 3);
      // The 3D orbit view reads only the volume: the X/Y raster below is the 2D view's.
      if (volume) {
        this.volume = volume; this.smoothVolume(volume, radius); this.key = key;
        return this.result = { seconds, outsideSeconds, players: contributors.size, peakSecondsPerSquareUnit: null,
          peakSecondsPerCubicUnit: volume.peak / volume.cell.reduce((a, b) => a * b, 1) };
      }
      const kernel = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-.5 * ((i - reach) / sigma) ** 2));
      const total = kernel.reduce((a, b) => a + b, 0);
      for (let i = 0; i < kernel.length; i++) kernel[i] /= total;
      const horizontal = new Float64Array(grid.length), smooth = new Float64Array(grid.length);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let value = 0;
        for (let k = -reach; k <= reach; k++) if (x + k >= 0 && x + k < width) value += grid[y * width + x + k] * kernel[k + reach];
        horizontal[y * width + x] = value;
      }
      let peak = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let value = 0;
        for (let k = -reach; k <= reach; k++) if (y + k >= 0 && y + k < height) value += horizontal[(y + k) * width + x] * kernel[k + reach];
        smooth[y * width + x] = value; peak = Math.max(peak, value);
      }
      const pixels = this.context.createImageData(width, height);
      const stops = [[43, 93, 204], [28, 196, 199], [250, 220, 88], [250, 121, 48], [235, 48, 67]];
      if (peak > 0) for (let i = 0; i < smooth.length; i++) {
        const intensity = smooth[i] / peak;
        if (intensity < .005) continue;
        const scaled = intensity * (stops.length - 1), index = Math.min(stops.length - 2, Math.floor(scaled)), f = scaled - index;
        for (let c = 0; c < 3; c++) pixels.data[i * 4 + c] = Math.round(stops[index][c] * (1 - f) + stops[index + 1][c] * f);
        pixels.data[i * 4 + 3] = Math.round(215 * Math.min(1, intensity * 8));
      }
      this.context.putImageData(pixels, 0, 0);
      this.volume = null;
      this.result = { seconds, outsideSeconds, players: contributors.size, peakSecondsPerSquareUnit: peak / (cell * cell),
        peakSecondsPerCubicUnit: null };
      this.key = key;
      return this.result;
    }
    createVolume() {
      const span = this.bounds.map(a => a[1] - a[0]);
      const xyCell = Math.max(span[0], span[1]) / 96;
      const cell = [xyCell, xyCell, Math.max(.35, span[2] / 64)];
      const size = span.map((v, axis) => Math.max(1, Math.ceil(v / cell[axis])));
      return { origin: this.bounds.map(a => a[0]), cell, size, values: new Float32Array(size[0] * size[1] * size[2]) };
    }
    smoothVolume(volume, radius) {
      const { size, cell } = volume;
      let source = volume.values, target = new Float32Array(source.length);
      for (let axis = 0; axis < 3; axis++) {
        // Narrow vertical smoothing prevents a busy floor painting its neighbours.
        const sigma = Math.max(.5, (axis === 2 ? Math.min(.35, radius) : radius) / cell[axis]);
        const reach = Math.ceil(sigma * 3), stride = axis === 0 ? 1 : axis === 1 ? size[0] : size[0] * size[1];
        const kernel = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-.5 * ((i - reach) / sigma) ** 2));
        const total = kernel.reduce((a, b) => a + b, 0);
        for (let i = 0; i < kernel.length; i++) kernel[i] /= total;
        // Spread each occupied cell (most of the map is empty); the kernel is symmetric, so this equals gathering per cell.
        target.fill(0);
        for (let i = 0; i < source.length; i++) {
          const value = source[i];
          if (value === 0) continue;
          const coordinate = Math.floor(i / stride) % size[axis];
          for (let k = Math.max(-reach, -coordinate); k <= Math.min(reach, size[axis] - 1 - coordinate); k++) target[i + k * stride] += value * kernel[k + reach];
        }
        [source, target] = [target, source];
      }
      let peak = 0;
      for (const value of source) peak = Math.max(peak, value);
      volume.peak = peak;
      volume.pixels = new Uint8Array(source.length);
      for (let i = 0; i < source.length; i++) volume.pixels[i] = peak > 0 ? Math.round(source[i] / peak * 255) : 0;
      delete volume.values;
    }
    draw(ctx, camera, width, height) {
      const topLeft = root.HaloRenderer.project([this.bounds[0][0], this.bounds[1][1], 0], camera, width, height);
      ctx.save(); ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.canvas, topLeft.x, topLeft.y, this.width * this.cell * camera.scale, this.height * this.cell * camera.scale);
      ctx.restore();
    }
  }
  root.HaloHeatmap = Heatmap;
})(globalThis);
