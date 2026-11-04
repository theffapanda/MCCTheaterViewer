/* Recorded projectile sampling and schematic geometry; no ballistic simulation. */
(function (root) {
  'use strict';
  const tint = [1, .76, .24];
  function positionAt(track, clock, order = Infinity, interpolate = true, rate = 60, resolveAttachment = null) {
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
        const halfWidth = s.tracer ? (camera.perspective ? .015 : Math.max(.015, .65/(camera.scale || 10))) : .035;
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
  root.HaloProjectiles = { sample, positionAt, mesh, draw2d };
})(globalThis);
