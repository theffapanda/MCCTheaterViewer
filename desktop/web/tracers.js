/* Brief, explicitly approximate weapon-fire rays. Not simulated bullets/hit tests. */
(function(root) {
  'use strict';
  const caches = new WeakMap();
  function sample(replay, clock, order, renderer, rate = replay.rate.value) {
    const shots = replay.shots || [], duration = .16 * rate, states = [];
    let lo = 0, hi = shots.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (shots[mid].clock <= clock) lo = mid + 1; else hi = mid; }
    let cache = caches.get(renderer); if (!cache) { cache = new WeakMap(); caches.set(renderer, cache); }
    for (let i = lo - 1; i >= 0 && clock - shots[i].clock < duration; i--) {
      const shot = shots[i];
      if (shot.clock === clock && shot.order > order) continue;
      if (!shot.origin || !shot.direction) continue;
      let end = cache.get(shot);
      if (!end) {
        const distance = renderer.indexCount ? renderer.cameraObstructionDistance(shot.origin, shot.direction, 80) : 80;
        end = shot.origin.map((v,j)=>v + shot.direction[j]*distance); cache.set(shot,end);
      }
      const fade = 1 - (clock - shot.clock) / duration;
      states.push({ tracer: true, shot, position: end, trail: [shot.origin,end], color: [.68*fade,.9*fade,fade] });
    }
    return states;
  }
  // Clip line segments against the visible volume, including height slices.
  function clip(a,b,bounds) {
    let lo = 0, hi = 1;
    for(let i=0;i<3;i++) {
      const d=b[i]-a[i];
      if(Math.abs(d)<1e-9) { if(a[i]<bounds[i][0]||a[i]>bounds[i][1])return null; continue; }
      let x=(bounds[i][0]-a[i])/d,y=(bounds[i][1]-a[i])/d;
      if(x>y)[x,y]=[y,x]; lo=Math.max(lo,x);hi=Math.min(hi,y);if(lo>hi)return null;
    }
    return [a.map((v,i)=>v+(b[i]-v)*lo),a.map((v,i)=>v+(b[i]-v)*hi)];
  }
  function draw2d(ctx,states,camera,width,height,bounds) {
    ctx.save();ctx.lineWidth=1.5;
    for(const s of states) {
      const line=clip(...s.trail,bounds);if(!line)continue;
      const [a,b]=line.map(p=>root.HaloRenderer.project(p,camera,width,height));
      ctx.strokeStyle=`rgb(${s.color.map(v=>Math.round(v*255)).join(',')})`;
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
    }
    ctx.restore();
  }
  root.HaloTracers={sample,clip,draw2d};
})(globalThis);
