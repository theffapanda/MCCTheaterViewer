/* Recorded projectile sampling and schematic geometry; no ballistic simulation. */
(function (root) {
  'use strict';
  const tint = [1, .76, .24];
  // Film time base of a recorded projectile (measured 2026-12-06 against the MCC state recording of Citadel film
  // 2E98E608, baseline/mcc/citadel): the game shows the position row labelled K on game tick K+1 (2,039 of 2,472 moving
  // rows equal MCC's object position at K+1 to < 0.01 wu; the viewer's camera equals MCC's at offset 0), the object first
  // exists on tick start+2 and is last drawn on tick end (33 of 33 grenades). Rows are one game tick apart in motion but
  // a burst can carry the same label twice; the earlier row of such a pair is the tick before (299 rows match at K).
  // Reconstructed tracks (local-projectiles.js) are built on game ticks already and keep their keys.
  const FILM_ROW_DELAY = 1, rowTickCache = new WeakMap();
  function rowTicks(track) {
    let ticks = rowTickCache.get(track.positions);
    if (!ticks) {
      const rows = track.positions; ticks = new Float64Array(rows.length);
      for (let i = rows.length - 1; i >= 0; i--) ticks[i] = i + 1 < rows.length ? Math.min(rows[i][0] + FILM_ROW_DELAY, ticks[i + 1] - 1) : rows[i][0] + FILM_ROW_DELAY;
      rowTickCache.set(rows, ticks);
    }
    return ticks;
  }
  function recordedPositionAt(track, clock, interpolate, rate, resolveAttachment) {
    const P=root.HaloPlayback,film=clock-FILM_ROW_DELAY,transition=track.transitions[P.lastIndex(track.transitions,film,Infinity)];
    if(transition?.[2]==='relative'){
      const resolved=resolveAttachment?.(track,transition,clock,Infinity),position=resolved?.position??resolved;
      return position?.length===3&&position.every(Number.isFinite)?{position,orientation:resolved?.orientation,status:'attached-relative'}:null;
    }
    if(transition?.[2]==='fixed')return {position:transition[3],status:'attached'};
    const ticks=rowTicks(track);let lo=0,hi=ticks.length-1,index=-1;
    while(lo<=hi){const mid=(lo+hi)>>1;if(ticks[mid]<=clock){index=mid;lo=mid+1;}else hi=mid-1;}
    const a=track.positions[index],b=track.positions[index+1];
    if(!a||a[7]||transition&&!P.beforeOrAt(transition,a[0],a[1]))return null;
    const nextTransition=track.transitions[P.lastIndex(track.transitions,a[0],a[1])+1];
    let position=a.slice(3,6),status=clock===ticks[index]?'recorded':'held';
    if(interpolate&&b&&!b[7]&&ticks[index+1]-ticks[index]<=.25*rate&&(!nextTransition||!P.beforeOrAt(nextTransition,b[0],b[1]))){
      const f=(clock-ticks[index])/(ticks[index+1]-ticks[index]);position=position.map((v,i)=>v+f*(b[i+3]-v));status='interpolated';
    }
    return {position,status,index};
  }
  function positionAt(track, clock, order = Infinity, interpolate = true, rate = 60, resolveAttachment = null) {
    if(!track.reconstructed)return recordedPositionAt(track,clock,interpolate,rate,resolveAttachment);
    const P=root.HaloPlayback,transition=track.transitions[P.lastIndex(track.transitions,clock,order)];
    if(transition?.[2]==='relative'){
      const resolved=resolveAttachment?.(track,transition,clock,order),position=resolved?.position??resolved;
      return position?.length===3&&position.every(Number.isFinite)?{position,orientation:resolved?.orientation,status:'attached-relative'}:null;
    }
    if(transition?.[2]==='fixed')return {position:transition[3],status:'attached'};
    const index=P.lastIndex(track.positions,clock,order),a=track.positions[index],b=track.positions[index+1];
    if(!a||a[7]||transition&&!P.beforeOrAt(transition,a[0],a[1]))return null;
    const nextTransition=track.transitions[P.lastIndex(track.transitions,a[0],a[1])+1];
    let position=a.slice(3,6),status=clock===a[0]?'recorded':'held';
    if(interpolate&&b&&!b[7]&&b[0]>a[0]&&b[0]-a[0]<=.25*rate&&(!nextTransition||!P.beforeOrAt(nextTransition,b[0],b[1]))){
      const f=(clock-a[0])/(b[0]-a[0]);position=position.map((v,i)=>v+f*(b[i+3]-v));status='interpolated';
    }
    return {position,status};
  }
  function sample(replay, clock, order = Infinity, interpolate = true, rate = replay.rate.value, resolveAttachment = null) {
    const P = root.HaloPlayback, result = [], maxGap = .25 * rate;
    for (const track of replay.projectiles || []) {
      if (!track.reconstructed) {
        // Recorded track on the game's ticks: drawn from tick start+2 to tick end, rows one tick after their label.
        const film = clock - FILM_ROW_DELAY;
        if (!(film > track.start[0]) || track.end && !(film < track.end[0])) continue;
        const transition = track.transitions[P.lastIndex(track.transitions, film, Infinity)];
        const orientation=(track.orientations||[]).filter(row=>P.beforeOrAt(row.key,film,Infinity)).at(-1)??null;
        const sampled=recordedPositionAt(track,clock,interpolate,rate,resolveAttachment);if(!sampled)continue;
        const {position,status}=sampled;
        if(status==='attached'||status==='attached-relative'){result.push({track,position,orientation:sampled.orientation??orientation,trail:[],status});continue;}
        const ticks=rowTicks(track),index=sampled.index,a=track.positions[index];
        const joined = (x, y, i) => x && y && !x[7] && !y[7] && ticks[i + 1] - ticks[i] <= maxGap;
        const trail = [position];
        if (clock > ticks[index]) trail.unshift(a.slice(3, 6));
        for (let i = index - 1; i >= 0; i--) {
          const p = track.positions[i], next = track.positions[i + 1];
          if (clock - ticks[i] > .35 * rate || !joined(p, next, i) || transition && !P.beforeOrAt(transition, p[0], p[1])) break;
          trail.unshift(p.slice(3, 6));
        }
        result.push({ track, position, orientation, trail, status });
        continue;
      }
      if (!P.beforeOrAt(track.start, clock, order) || track.end && P.beforeOrAt(track.end, clock, order)) continue;
      const transition = track.transitions[P.lastIndex(track.transitions, clock, order)];
      const orientation=(track.orientations||[]).filter(row=>P.beforeOrAt(row.key,clock,order)).at(-1)??null;
      const sampled=positionAt(track,clock,order,interpolate,rate,resolveAttachment);if(!sampled)continue;
      const {position,status}=sampled;
      if(status==='attached'||status==='attached-relative'){result.push({track,position,orientation:sampled.orientation??orientation,trail:[],status});continue;}
      const index = P.lastIndex(track.positions, clock, order), a = track.positions[index];
      const continuous = (x, y) => x && y && !x[7] && !y[7] && y[0] > x[0] && y[0] - x[0] <= maxGap;
      const trail = [position];
      if (clock > a[0]) trail.unshift(a.slice(3, 6));
      for (let i = index - 1; i >= 0; i--) {
        const p = track.positions[i], next = track.positions[i + 1];
        if (clock - p[0] > .35 * rate || !continuous(p, next) || transition && !P.beforeOrAt(transition, p[0], p[1])) break;
        trail.unshift(p.slice(3, 6));
      }
      result.push({ track, position, orientation, trail, status });
    }
    return result;
  }
  function mesh(states, camera) {
    const data = [], m = root.HaloRenderer.basis(camera), view = [m[2], m[5], m[8]];
    const vertex = (p, rgb) => data.push(...p, ...rgb, 1);
    for (const s of states) {
      const radius = camera.perspective ? .16 : Math.max(.16, 2.5 / (camera.scale || 10)), p = s.position;
      const ring = [[radius,0,0],[0,radius,0],[-radius,0,0],[0,-radius,0]];
      if (!s.tracer) for (let i = 0; i < 4; i++) for (const sign of [-1, 1]) {
        for (const v of [[0,0,sign*radius],ring[i],ring[(i+1)%4]]) vertex(v.map((n,j)=>n+p[j]), tint);
      }
      for (let i = 1; i < s.trail.length; i++) {
        const a = s.trail[i-1], b = s.trail[i], d = b.map((v,j)=>v-a[j]);
        let side = [d[1]*view[2]-d[2]*view[1],d[2]*view[0]-d[0]*view[2],d[0]*view[1]-d[1]*view[0]];
        const length = Math.hypot(...side); if (length < 1e-8) continue;
        const halfWidth = s.halfWidth ?? (s.tracer ? (camera.perspective ? .015 : Math.max(.015, .65/(camera.scale || 10))) : .035);
        side = side.map(v=>v/length*halfWidth);
        const points = [a.map((v,j)=>v-side[j]),a.map((v,j)=>v+side[j]),b.map((v,j)=>v-side[j]),b.map((v,j)=>v+side[j])];
        const color = s.color || tint.map(v=>v*(.35+.65*i/s.trail.length));
        for (const k of [0,1,2,2,1,3]) vertex(points[k], color);
      }
    }
    return new Float32Array(data);
  }
  function draw2d(ctx, states, camera, width, height, bounds) {
    ctx.save(); ctx.strokeStyle = '#ffc23d'; ctx.fillStyle = '#ffda78'; ctx.lineWidth = 2;
    for (const s of states) {
      if (s.position.some((v,i)=>v<bounds[i][0]||v>bounds[i][1])) continue;
      ctx.beginPath();
      let pen = false;
      for (const p of s.trail) {
        if (p.some((v,i)=>v<bounds[i][0]||v>bounds[i][1])) { pen = false; continue; }
        const q = root.HaloRenderer.project(p,camera,width,height);
        if (pen) ctx.lineTo(q.x,q.y); else ctx.moveTo(q.x,q.y); pen = true;
      }
      ctx.stroke();
      const q = root.HaloRenderer.project(s.position,camera,width,height);
      ctx.beginPath();ctx.arc(q.x,q.y,4,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle = '#352813';ctx.stroke();ctx.strokeStyle = '#ffc23d';
    }
    ctx.restore();
  }
  root.HaloProjectiles = { sample, positionAt, mesh, draw2d, FILM_ROW_DELAY };
})(globalThis);
