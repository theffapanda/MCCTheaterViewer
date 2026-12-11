/* Local WebGL2 renderer. Halo coordinates remain X/Y horizontal and Z up. */
(function (root) {
  'use strict';
  function decodeArray(base64, Type) {
    const raw = atob(base64), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Type(bytes.buffer);
  }
  function basis(camera) {
    if (camera.mode === '2d') return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (camera.viewBasis) return camera.viewBasis;
    const a = camera.azimuth, e = camera.elevation, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
    return [ca, sa * se, -sa * ce, -sa, ca * se, -ca * ce, 0, ce, se];
  }
  function project(p, camera, width, height) {
    const m = basis(camera), v = p.map((n, i) => n - camera.center[i]);
    if (camera.perspective) {
      const viewX = m[0] * v[0] + m[3] * v[1] + m[6] * v[2];
      const viewY = m[1] * v[0] + m[4] * v[1] + m[7] * v[2];
      const viewZ = m[2] * v[0] + m[5] * v[1] + m[8] * v[2];
      const depth = (camera.safeDistance ?? camera.distance) - viewZ, focal = height / (2 * Math.tan(camera.fov / 2));
      const divisor = Math.max(.1, depth);
      return { x: width / 2 + viewX * focal / divisor, y: height / 2 - viewY * focal / divisor, depth, visible: depth >= .1 && depth <= 250 };
    }
    return { x: width / 2 + (m[0] * v[0] + m[3] * v[1] + m[6] * v[2]) * camera.scale,
      y: height / 2 - (m[1] * v[0] + m[4] * v[1] + m[7] * v[2]) * camera.scale,
      depth: m[2] * v[0] + m[5] * v[1] + m[8] * v[2] };
  }
  class Renderer {
    constructor(canvas, map) {
      this.canvas = canvas;
      const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
      if (!gl) throw Error('This viewer needs WebGL 2. Open it in a browser with hardware acceleration enabled.');
      import('./slice/objective-assets.js').then(({ObjectiveCanvas})=>{this.nativeObjectives=new ObjectiveCanvas(canvas,gl,()=>root.dispatchEvent(new Event('halo-animated-ready')));}).catch(e=>console.error('Native objectives unavailable',e));
      import('./slice/environment.js').then(({EnvironmentCanvas,nativeEnvironmentState})=>{this.nativeEnvironmentState=nativeEnvironmentState;this.nativeEnvironment=new EnvironmentCanvas(canvas,gl,map.sourceMapHash,()=>root.dispatchEvent(new Event('halo-animated-ready')));}).catch(e=>console.error('Environment unavailable',e));
      import('./slice/ground-weapons.js').then(({GroundWeaponCanvas})=>{this.nativeGroundWeapons=new GroundWeaponCanvas(canvas,gl,()=>root.dispatchEvent(new Event('halo-animated-ready')));}).catch(e=>console.error('Ground weapons unavailable',e));
      import('./slice/vehicles.js').then(({VehicleCanvas})=>{this.visibleVehicles=new VehicleCanvas(canvas,gl,()=>root.dispatchEvent(new Event('halo-animated-ready')));}).catch(e=>console.error('Vehicles unavailable',e));
      const compile = (type, source) => {
        const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        return s;
      };
      const vs = compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec3 aPosition; layout(location=1) in vec4 aColor;
        uniform vec3 uCenter; uniform mat3 uView; uniform vec2 uScale; uniform bool uPerspective;
        uniform float uDistance; uniform float uTanHalfFov; uniform float uAspect; uniform float uPointSize;
        out vec3 vWorld; out vec4 vColor;
        void main(){
          vec3 p=uView*(aPosition-uCenter);
          if(uPerspective){
            float n=.1, f=250.0, depth=uDistance-p.z;
            // Keep homogeneous W: the GPU clips triangles before dividing by W.
            // Moving individual behind-eye vertices breaks floors crossing the near plane.
            gl_Position=vec4(p.x/(uTanHalfFov*uAspect),p.y/uTanHalfFov,
              (f+n)/(f-n)*depth-2.0*f*n/(f-n),depth);
            gl_PointSize=clamp(uPointSize/max(depth,n),1.0,64.0);
          }else{
            gl_Position=vec4(p.xy*uScale,clamp(-p.z/1500.0,-.99,.99),1.0);
            gl_PointSize=clamp(uPointSize,1.0,64.0);
          }
          vWorld=aPosition;vColor=aColor;
        }`);
      const fs = compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        uniform bool uMap; uniform bool uObjective; uniform bool uProjectile; uniform bool uClipGeometry; uniform vec3 uLow; uniform vec3 uHigh;
        uniform bool uHeat; uniform bool uHeatCloud; uniform highp sampler3D uHeatVolume;
        uniform vec3 uHeatOrigin; uniform vec3 uHeatExtent;
        uniform vec2 uHeightRange; out vec4 outColor; in vec3 vWorld; in vec4 vColor;
        vec3 heatColor(float value){
          vec3 a=vec3(43.,93.,204.)/255., b=vec3(28.,196.,199.)/255., c=vec3(250.,220.,88.)/255., d=vec3(250.,121.,48.)/255., e=vec3(235.,48.,67.)/255.;
          float t=clamp(value,0.,1.)*4.;
          return t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):t<3.?mix(c,d,t-2.):mix(d,e,t-3.);
        }
        void main(){
          if(uProjectile){if(uClipGeometry && (any(lessThan(vWorld,uLow)) || any(greaterThan(vWorld,uHigh))))discard;outColor=vColor;return;}
          if(uObjective){outColor=vColor;return;}
          if(((uMap && uClipGeometry) || uHeatCloud) && (any(lessThan(vWorld,uLow)) || any(greaterThan(vWorld,uHigh)))) discard;
          if(uHeatCloud){if(length(gl_PointCoord-vec2(.5))>.5)discard;outColor=vec4(heatColor(vColor.r),1.);return;}
          vec3 n=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
          float light=.38+.62*abs(dot(n,normalize(vec3(.3,-.45,.84))));
          if(uMap){
            float h=clamp((vWorld.z-uHeightRange.x)/max(1.0,uHeightRange.y-uHeightRange.x),0.0,1.0);
            vec3 tint=mix(vec3(.16,.24,.30),vec3(.38,.44,.43),h);
            vec2 fw=max(fwidth(vWorld.xy),vec2(.001));
            vec2 grid=abs(fract(vWorld.xy*.5-.5)-.5)/(fw*.5);
            float line=1.0-min(min(grid.x,grid.y),1.0);
            tint+=line*.023;
            vec3 shaded=tint*light;
            if(uHeat){
              vec3 uv=(vWorld-uHeatOrigin)/uHeatExtent;
              if(all(greaterThanEqual(uv,vec3(0.))) && all(lessThanEqual(uv,vec3(1.)))){
                float density=texture(uHeatVolume,uv).r;
                shaded=mix(shaded,heatColor(density),.88*min(1.,density*8.));
              }
            }
            outColor=vec4(shaded,1.0);
          }else outColor=vec4(vColor.rgb*(.6+.4*light),vColor.a);
        }`);
      this.program = gl.createProgram(); gl.attachShader(this.program, vs); gl.attachShader(this.program, fs); gl.linkProgram(this.program);
      if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(this.program));
      gl.deleteShader(vs); gl.deleteShader(fs);
      this.uniforms = Object.fromEntries(['uCenter', 'uView', 'uScale', 'uPerspective', 'uDistance', 'uTanHalfFov', 'uAspect', 'uMap', 'uObjective', 'uProjectile', 'uClipGeometry', 'uLow', 'uHigh', 'uHeightRange', 'uHeat', 'uHeatCloud', 'uHeatVolume', 'uHeatOrigin', 'uHeatExtent', 'uPointSize'].map(n => [n, gl.getUniformLocation(this.program, n)]));
      this.heatTexture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, this.heatTexture);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
      this.mapData=map;
      this.positions = decodeArray(map.positions, Float32Array);
      this.indices = decodeArray(map.indices, Uint32Array);
      this.cameraBvh = this.buildCameraBvh();
      this.cameraBvhPositions = this.positions; this.cameraBvhIndices = this.indices;
      this.mapVAO = gl.createVertexArray(); gl.bindVertexArray(this.mapVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, this.positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.indices, gl.STATIC_DRAW);
      this.indexCount = map.triangleCount * 3;
      this.unitsVAO = gl.createVertexArray(); gl.bindVertexArray(this.unitsVAO);
      this.unitsBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.unitsBuffer);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      this.capsule = [];
      // Schematic capsule based at the replicated unit origin. Surface audit places
      // these coordinates near the floor; the older live capture sampled a different point.
      const ring = (j, i) => {
        const angle = (j / 10 - .5) * Math.PI, a = i / 12 * Math.PI * 2;
        return [.175 * Math.cos(angle) * Math.cos(a), .175 * Math.cos(angle) * Math.sin(a), .3625 + .175 * Math.sin(angle) + (j < 5 ? -.1875 : .1875)];
      };
      for (let j = 0; j < 10; j++) for (let i = 0; i < 12; i++) this.capsule.push(ring(j, i), ring(j + 1, i), ring(j + 1, i + 1), ring(j, i), ring(j + 1, i + 1), ring(j, i + 1));
    }
    buildCameraBvh() {
      const positions = this.positions, indices = this.indices, count = indices.length / 3;
      const triBounds = new Float32Array(count * 6), centroids = new Float32Array(count * 3), ids = Array.from({ length: count }, (_, i) => i);
      for (let t = 0; t < count; t++) {
        const off = t * 3, b = t * 6, c = t * 3;
        for (let axis = 0; axis < 3; axis++) {
          let lo = Infinity, hi = -Infinity, sum = 0;
          for (let k = 0; k < 3; k++) { const v = positions[indices[off + k] * 3 + axis]; lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v; }
          triBounds[b + axis] = lo; triBounds[b + axis + 3] = hi; centroids[c + axis] = sum / 3;
        }
      }
      const build = (start, end) => {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], cmin = [...min], cmax = [...max];
        for (let i = start; i < end; i++) { const t = ids[i]; for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], triBounds[t * 6 + a]); max[a] = Math.max(max[a], triBounds[t * 6 + a + 3]); cmin[a] = Math.min(cmin[a], centroids[t * 3 + a]); cmax[a] = Math.max(cmax[a], centroids[t * 3 + a]); } }
        const node = { min, max, start, end };
        if (end - start <= 8) return node;
        const ext = cmax.map((v, i) => v - cmin[i]), axis = ext.indexOf(Math.max(...ext)), mid = (start + end) >> 1;
        const sorted = ids.slice(start, end).sort((a, b) => centroids[a * 3 + axis] - centroids[b * 3 + axis]);
        for (let i = 0; i < sorted.length; i++) ids[start + i] = sorted[i];
        node.left = build(start, mid); node.right = build(mid, end); return node;
      };
      this.bvhIds = ids; this.triangleBounds = triBounds;
      return build(0, count);
    }
    prepareCameraBvh() {
      if (!this.cameraBvh || this.cameraBvhPositions !== this.positions || this.cameraBvhIndices !== this.indices) {
        this.cameraBvh = this.buildCameraBvh();
        this.cameraBvhPositions = this.positions; this.cameraBvhIndices = this.indices;
      }
      return this.cameraBvh;
    }
    cameraObstructionDistance(origin, direction, maxDistance) {
      this.prepareCameraBvh();
      this.environmentRanges=root.HaloEnvironment?.ranges(this.mapData,this.nativeEnvironment?.environment.models?.ready?this.environmentState?.replaced:this.environmentState?.removed);
      const positions = this.positions, indices = this.indices, ids = this.bvhIds, bounds = this.triangleBounds;
      let nearest = maxDistance;
      const boxHit = node => {
        let lo = 0, hi = nearest;
        for (let a = 0; a < 3; a++) {
          const d = direction[a];
          if (Math.abs(d) < 1e-8) { if (origin[a] < node.min[a] || origin[a] > node.max[a]) return false; continue; }
          let x = (node.min[a] - origin[a]) / d, y = (node.max[a] - origin[a]) / d;
          if (x > y) [x, y] = [y, x]; lo = Math.max(lo, x); hi = Math.min(hi, y); if (hi < lo) return false;
        }
        return hi >= 0;
      };
      const visit = node => {
        if (!boxHit(node)) return;
        if (node.left) { visit(node.left); visit(node.right); return; }
        for (let i = node.start; i < node.end; i++) {
          const t = ids[i], bo = t * 6;
          if(this.environmentRanges&&!this.environmentRanges.some(r=>t*3>=r.start&&t*3<r.start+r.count))continue;
          if (origin.some((v, a) => v < bounds[bo + a] - nearest || v > bounds[bo + a + 3] + nearest)) continue;
          const io = t * 3, ia = indices[io] * 3, ib = indices[io + 1] * 3, ic = indices[io + 2] * 3;
          const e1x = positions[ib] - positions[ia], e1y = positions[ib + 1] - positions[ia + 1], e1z = positions[ib + 2] - positions[ia + 2];
          const e2x = positions[ic] - positions[ia], e2y = positions[ic + 1] - positions[ia + 1], e2z = positions[ic + 2] - positions[ia + 2];
          const px = direction[1] * e2z - direction[2] * e2y, py = direction[2] * e2x - direction[0] * e2z, pz = direction[0] * e2y - direction[1] * e2x;
          const det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-8) continue;
          const inv = 1 / det, tx = origin[0] - positions[ia], ty = origin[1] - positions[ia + 1], tz = origin[2] - positions[ia + 2];
          const u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const v = (direction[0] * qx + direction[1] * qy + direction[2] * qz) * inv; if (v < 0 || u + v > 1) continue;
          const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (distance > .05 && distance < nearest) nearest = distance;
        }
      };
      visit(this.cameraBvh); return Math.min(nearest,this.nativeEnvironment?.obstructionDistance(origin,direction,maxDistance,this.environmentState)??maxDistance);
    }
    safeCameraDistance(camera, margin = .35) {
      const m = basis(camera), direction = [m[2], m[5], m[8]], hit = this.cameraObstructionDistance(camera.center, direction, camera.distance);
      return hit < camera.distance ? Math.max(.02, hit - margin) : camera.distance;
    }
    cameraCanSee(camera, target) {
      const m = basis(camera);
      if (!camera.perspective) {
        // Orthographic orbit rays are parallel; there is no finite camera.distance.
        const direction = [m[2], m[5], m[8]], distance = 3000;
        return this.cameraObstructionDistance(target, direction, distance) >= distance - .08;
      }
      const distance = camera.safeDistance || camera.distance;
      const eye = camera.center.map((v, i) => v + [m[2], m[5], m[8]][i] * distance);
      const ray = eye.map((v, i) => v - target[i]), length = Math.hypot(...ray);
      if (length < .05) return true;
      const direction = ray.map(v => v / length), hit = this.cameraObstructionDistance(target, direction, length);
      return hit >= length - .08;
    }
    draw(camera, bounds, units, options) {
      options={...options,vehicles:options.vehicles??root.HaloVisibleVehicleFrame};
      if(this.nativeEnvironmentState&&this.localScene)options={...options,environment:this.nativeEnvironmentState(options.environment,this.localScene)};
      const gl = this.gl, dpr = Math.min(devicePixelRatio || 1, 2), width = this.canvas.clientWidth, height = this.canvas.clientHeight;
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
      gl.viewport(0, 0, w, h); gl.clearColor(.043, .068, .096, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.useProgram(this.program);
      const u = this.uniforms;
      gl.uniform1i(u.uObjective, 0);
      gl.uniform1i(u.uClipGeometry, options.clipGeometry === false ? 0 : 1);
      gl.uniform1i(u.uHeatCloud, 0); gl.uniform1f(u.uPointSize, 1);
      const volume = options.heatVolume;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.heatTexture); gl.uniform1i(u.uHeatVolume, 0);
      gl.uniform1i(u.uHeat, volume ? 1 : 0);
      if (volume) {
        if (this.heatVolume !== volume) {
          // Shared-context image uploads may leave pixel-store flags enabled. Typed 3D
          // uploads require both flags false and must establish their own state.
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, ...volume.size, 0, gl.RED, gl.UNSIGNED_BYTE, volume.pixels);
          this.heatVolume = volume;
          if (!this.indexCount) {
            // Films without geometry still show the occupied volume as 3D dots.
            const points = [], [nx, ny] = volume.size;
            for (let i = 0; i < volume.pixels.length; i++) if (volume.pixels[i] >= 3) {
              const cell = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))];
              points.push(...cell.map((v, axis) => volume.origin[axis] + (v + .5) * volume.cell[axis]), volume.pixels[i] / 255, 0, 0, 1);
            }
            this.heatCloud = new Float32Array(points);
          }
        }
        gl.uniform3fv(u.uHeatOrigin, volume.origin); gl.uniform3fv(u.uHeatExtent, volume.size.map((n, i) => n * volume.cell[i]));
      }
      gl.uniform3fv(u.uCenter, camera.center); gl.uniformMatrix3fv(u.uView, false, basis(camera));
      gl.uniform2f(u.uScale, camera.scale * 2 / Math.max(width, 1), camera.scale * 2 / Math.max(height, 1));
      gl.uniform1i(u.uPerspective, camera.perspective ? 1 : 0);
      gl.uniform1f(u.uDistance, camera.safeDistance || camera.distance || 1);
      gl.uniform1f(u.uTanHalfFov, Math.tan((camera.fov || 1) / 2));
      gl.uniform1f(u.uAspect, width / Math.max(height, 1));
      gl.uniform3fv(u.uLow, bounds.map(a => a[0])); gl.uniform3fv(u.uHigh, bounds.map(a => a[1]));
      gl.uniform2fv(u.uHeightRange, options.heightRange); gl.uniform1i(u.uMap, 1);
      if (this.localScene) this.localScene.draw(camera, bounds, {...options,nativeGameMode:2,environment:this.nativeEnvironment?.environment.models?.ready?options.environment:{replaced:options.environment?.removed||[]}});
      else { gl.bindVertexArray(this.mapVAO);const ranges=root.HaloEnvironment?.ranges(this.mapData,this.nativeEnvironment?.environment.models?.ready?options.environment?.replaced:options.environment?.removed)||[{start:0,count:this.indexCount}];for(const range of ranges)gl.drawElements(gl.TRIANGLES,range.count,gl.UNSIGNED_INT,range.start*4); }
      const objective = root.HaloObjectives?.mesh(options.objective, bounds);
      if(objective)objective.xray=!!options.xray;
      // Hill colors use the loaded map's team/player palettes (local-visuals.js mp-palette.json).
      this.nativeObjectives?.objectives.setPalette(this.localSceneSource?.mpPalette);
      if (camera.mode !== '3d') { this.nativeObjectives?.draw(camera,objective);this.nativeGroundWeapons?.draw(camera,options.groundWeapons,bounds);this.nativeEnvironment?.draw(camera,options.environment,bounds);this.visibleVehicles?.draw(camera,options.vehicles,bounds); return; }
      if (volume && !this.indexCount) {
        gl.uniform1i(u.uMap, 0); gl.uniform1i(u.uHeatCloud, 1);
        gl.uniform1f(u.uPointSize, Math.min(...volume.cell) * dpr * (camera.perspective ? height / (2 * Math.tan(camera.fov / 2)) : camera.scale));
        gl.bindVertexArray(this.unitsVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.unitsBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.heatCloud, gl.DYNAMIC_DRAW); gl.drawArrays(gl.POINTS, 0, this.heatCloud.length / 7);
        gl.uniform1i(u.uHeatCloud, 0);
      }
      const data = [];
      for (const s of units) {
        if (!s.position || s.status === 'stale' || options.clipGeometry !== false && (s.position[2] < bounds[2][0] || s.position[2] > bounds[2][1])) continue;
        const rgb = options.color(s.track).map(n => n / 255);
        for (const v of this.capsule) data.push(v[0] + s.position[0], v[1] + s.position[1], v[2] + s.position[2], ...rgb, 1);
        const aim=s.aim?.direction||[1,0,0],angle=Math.atan2(aim[1],aim[0]),c=Math.cos(angle),sn=Math.sin(angle);
        for(const part of root.HaloBeanFunVisible?.(options.beanFun||{},options.deadTracks?.includes(s.track.id))||[]){const vertices=root.HaloBeanFun?.[part]||[],tint=root.HaloBeanFunTint?.[part],tinted=tint&&rgb.map(n=>1-(1-n)*tint);for(let i=0;i<vertices.length;i+=6)data.push(s.position[0]+c*vertices[i]-sn*vertices[i+1],s.position[1]+sn*vertices[i]+c*vertices[i+1],s.position[2]+vertices[i+2],...(tinted||[vertices[i+3],vertices[i+4],vertices[i+5]]),1);}
      }
      if (options.xray) gl.disable(gl.DEPTH_TEST);
      gl.uniform1i(u.uMap, 0); gl.bindVertexArray(this.unitsVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.unitsBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLES, 0, data.length / 7);
      if (options.projectiles?.length) {
        const mesh = root.HaloProjectiles.mesh(options.projectiles, camera);
        // Flat bright markers use the same map clipping/depth as the other objects.
        gl.uniform1i(u.uProjectile, 1);
        gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 7);
        gl.uniform1i(u.uProjectile, 0);
      }
      this.nativeObjectives?.draw(camera,objective);
      this.nativeGroundWeapons?.draw(camera,options.groundWeapons,bounds);
      this.visibleVehicles?.draw(camera,options.vehicles,bounds);
      this.nativeEnvironment?.draw(camera,options.environment,bounds);
    }
  }
  // The detailed orbit view's camera as three.js column-major matrices: the same camera slice/orbit-camera.js applyOrbitCamera
  // builds in the 3D frame (orthographic, 1500 back from the centre, near 0, far 3000). The page streams it to the native view
  // while the orbit camera is dragged (app.js streamOrbitCamera), so a rotation does not wait for a frame presentation.
  function orbitMatrices(camera, width, height) {
    const m = basis(camera), x = [m[0], m[3], m[6]], y = [m[1], m[4], m[7]], z = [m[2], m[5], m[8]];
    const position = camera.center.map((value, i) => value + z[i] * 1500), along = a => a[0] * position[0] + a[1] * position[1] + a[2] * position[2];
    return { view: [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -along(x), -along(y), -along(z), 1],
      projection: [2 * camera.scale / width, 0, 0, 0, 0, 2 * camera.scale / height, 0, 0, 0, 0, -2 / 3000, 0, 0, 0, -1, 1], position };
  }
  root.HaloRenderer = { Renderer, project, basis, orbitMatrices };
})(globalThis);
