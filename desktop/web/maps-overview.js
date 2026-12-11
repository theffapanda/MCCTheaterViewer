/* Whole-mission view for the map browser: every prepared section of one campaign scenario drawn
   together in its authored world position. A section's full scene (lighting, effects, sky) is far
   too large to hold several at once, so this view draws only the opaque and cut-out surfaces with
   their base texture at reduced size and one fixed light. It is an overview, not the game's picture;
   open a single section for that. Camera fields match renderer.js. */
(function () {
  const VS = `#version 300 es
layout(location=0)in vec3 position;layout(location=1)in vec3 normal;layout(location=2)in vec2 uv;
uniform vec3 center;uniform mat3 view;uniform vec2 scale;uniform bool perspective;uniform float distance;uniform float tanHalfFov;uniform float aspect;uniform vec2 depthRange;uniform float orthoDepth;
out vec2 UV;out vec3 N;
void main(){vec3 q=view*(position-center);
 if(perspective){float n=depthRange.x,f=depthRange.y,d=distance-q.z;gl_Position=vec4(q.x/(tanHalfFov*aspect),q.y/tanHalfFov,(f+n)/(f-n)*d-2.*f*n/(f-n),d);}
 else gl_Position=vec4(q.xy*scale,clamp(-q.z/orthoDepth,-.99,.99),1.);
 UV=uv;N=normal;}`;
  const FS = `#version 300 es
precision highp float;in vec2 UV;in vec3 N;uniform sampler2D image;uniform vec2 tile;uniform bool cutout;uniform float curve;out vec4 color;
void main(){vec4 t=texture(image,UV*tile);if(cutout&&t.a<.5)discard;
 vec3 n=normalize(N);float lit=.62+.6*max(dot(n,normalize(vec3(.35,.25,.9))),0.)+.12*max(-n.z,0.);
 color=vec4(pow(t.rgb,vec3(curve))*lit,1.);}`;
  function basis(camera) {
    if (camera.mode === '2d') return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const a = camera.azimuth, e = camera.elevation, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
    return [ca, sa * se, -sa * ce, -sa, ca * se, -ca * ce, 0, ce, se];
  }
  const TEXTURE_EDGE = 256;
  class Overview {
    constructor(canvas) {
      const gl = this.gl = canvas.getContext('webgl2', {antialias: true, alpha: false});
      if (!gl) throw Error('This view needs WebGL 2.');
      this.canvas = canvas; this.sections = []; this.textures = new Map(); this.triangles = 0; this.bounds = null;
      const compile = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)); return s; };
      const p = this.program = gl.createProgram(); gl.attachShader(p, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      this.u = {}; for (const name of ['center', 'view', 'scale', 'perspective', 'distance', 'tanHalfFov', 'aspect', 'depthRange', 'orthoDepth', 'image', 'tile', 'cutout', 'curve']) this.u[name] = gl.getUniformLocation(p, name);
      this.s3tc = gl.getExtension('WEBGL_compressed_texture_s3tc');
      this.grey = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.grey); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    }
    // Source DDS (largest level first): upload the levels at or under TEXTURE_EDGE.
    dds(bytes) {
      const gl = this.gl, d = new DataView(bytes);
      if (d.getUint32(0, true) !== 0x20534444 || d.getUint32(4, true) !== 124) throw Error('Not a DDS file');
      let height = d.getUint32(12, true), width = d.getUint32(16, true), mips = Math.max(1, d.getUint32(28, true)), offset = 128;
      const fourCC = d.getUint32(84, true), dx10 = fourCC === 0x30315844, dxgi = dx10 ? d.getUint32(128, true) : 0; if (dx10) offset = 148;
      const s = this.s3tc;
      const format = dx10 ? ({71: s?.COMPRESSED_RGBA_S3TC_DXT1_EXT, 72: s?.COMPRESSED_RGBA_S3TC_DXT1_EXT, 74: s?.COMPRESSED_RGBA_S3TC_DXT3_EXT, 75: s?.COMPRESSED_RGBA_S3TC_DXT3_EXT, 77: s?.COMPRESSED_RGBA_S3TC_DXT5_EXT, 78: s?.COMPRESSED_RGBA_S3TC_DXT5_EXT})[dxgi]
        : ({0x31545844: s?.COMPRESSED_RGBA_S3TC_DXT1_EXT, 0x33545844: s?.COMPRESSED_RGBA_S3TC_DXT3_EXT, 0x35545844: s?.COMPRESSED_RGBA_S3TC_DXT5_EXT})[fourCC];
      const bgra = dx10 ? [87, 88, 91].includes(dxgi) : fourCC === 0 && d.getUint32(88, true) === 32 && d.getUint32(92, true) === 0x00ff0000;
      const rgba = dx10 ? [28, 29].includes(dxgi) : fourCC === 0 && d.getUint32(88, true) === 32 && d.getUint32(92, true) === 0x000000ff;
      if (!format && !bgra && !rgba) throw Error('Unsupported DDS format');
      const blockBytes = format === s?.COMPRESSED_RGBA_S3TC_DXT1_EXT ? 8 : 16;
      const levelBytes = (w, h) => format ? Math.max(1, w + 3 >> 2) * Math.max(1, h + 3 >> 2) * blockBytes : w * h * 4;
      let level = 0;
      while (level < mips - 1 && Math.max(width, height) > TEXTURE_EDGE) { offset += levelBytes(width, height); width = Math.max(1, width >> 1); height = Math.max(1, height >> 1); level++; }
      const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
      if (format) {
        if (width % 4 || height % 4) { gl.deleteTexture(texture); throw Error('Unaligned compressed texture'); }
        let out = 0;
        for (; level < mips && offset + levelBytes(width, height) <= bytes.byteLength; level++, out++) {
          gl.compressedTexImage2D(gl.TEXTURE_2D, out, format, width, height, 0, new Uint8Array(bytes, offset, levelBytes(width, height)));
          offset += levelBytes(width, height); if (width === 1 && height === 1) { out++; break; } width = Math.max(1, width >> 1); height = Math.max(1, height >> 1);
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.max(0, out - 1));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, out > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      } else {
        const pixels = new Uint8Array(bytes.slice(offset, offset + width * height * 4));
        if (bgra) for (let i = 0; i < pixels.length; i += 4) { const b = pixels[i]; pixels[i] = pixels[i + 2]; pixels[i + 2] = b; }
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      return texture;
    }
    async png(bytes) {
      const gl = this.gl, d = new DataView(bytes), width = d.getUint32(16), height = d.getUint32(20), shrink = Math.min(1, TEXTURE_EDGE / Math.max(width, height));
      const options = {premultiplyAlpha: 'none', colorSpaceConversion: 'none'};
      if (shrink < 1) Object.assign(options, {resizeWidth: Math.max(1, Math.round(width * shrink)), resizeHeight: Math.max(1, Math.round(height * shrink)), resizeQuality: 'medium'});
      const image = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), options);
      const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image); image.close();
      gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      return texture;
    }
    // One GL texture per distinct image across all sections (sections of a mission share most).
    texture(sceneUrl, scene, file, signal) {
      const identity = scene.textureIdentities?.[file] || new URL(file, sceneUrl).href;
      if (!this.textures.has(identity)) this.textures.set(identity, (async () => {
        try {
          const response = await fetch(new URL(file, sceneUrl).href, {signal}); if (!response.ok) throw Error('HTTP ' + response.status);
          const bytes = await response.arrayBuffer();
          return file.endsWith('.dds') ? this.dds(bytes) : await this.png(bytes);
        } catch (error) { if (error.name === 'AbortError') throw error; this.textureFailures = (this.textureFailures || 0) + 1; return this.grey; }
      })());
      return this.textures.get(identity);
    }
    async addSection(sceneUrl, label, signal) {
      const gl = this.gl, get = async (file, kind) => { const r = await fetch(new URL(file, sceneUrl).href, {signal}); if (!r.ok) throw Error(file + ' could not be read'); return r[kind](); };
      const scene = await get('scene.json', 'json');
      if (scene.schema !== 'mcc-local-scene/v1' || scene.vertexStride !== 8 || scene.vertices !== 'vertices.bin' || scene.indices !== 'indices.bin') throw Error('Unexpected prepared scene format');
      const [vertexBytes, indexBytes] = await Promise.all([get('vertices.bin', 'arrayBuffer'), get('indices.bin', 'arrayBuffer')]);
      if (vertexBytes.byteLength !== scene.vertexCount * 32) throw Error('Prepared scene vertices are incomplete');
      const source = new Uint32Array(indexBytes);
      // Opaque and cut-out surfaces only, regrouped so each (texture, tiling, cut-out) is one draw.
      const groups = new Map(); let count = 0;
      for (const part of scene.parts) {
        const material = scene.materials[part.material];
        if (part.sky || !material || !material.baseMap?.url || (material.alphaMode !== 'opaque' && material.alphaMode !== 'clip')) continue;
        if (part.start + part.count > source.length) throw Error('Prepared scene indices are incomplete');
        const base = material.baseMap, tile = Array.isArray(base.tiling) ? base.tiling : [1, 1], key = [base.url, tile[0], tile[1], material.alphaMode, base.gamma].join('|');
        if (!groups.has(key)) groups.set(key, {file: base.url, tile, cutout: material.alphaMode === 'clip', curve: 1, ranges: [], count: 0});
        const group = groups.get(key); group.ranges.push(part); group.count += part.count; count += part.count;
      }
      const indices = new Uint32Array(count); let at = 0; const draws = [];
      for (const group of groups.values()) {
        const start = at; for (const part of group.ranges) { indices.set(source.subarray(part.start, part.start + part.count), at); at += part.count; }
        draws.push({start, count: group.count, tile: group.tile, cutout: group.cutout, curve: group.curve, texture: this.grey, file: group.file});
      }
      const vao = gl.createVertexArray(), vertexBuffer = gl.createBuffer(), indexBuffer = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer); gl.bufferData(gl.ARRAY_BUFFER, vertexBytes, gl.STATIC_DRAW);
      for (const [slot, size, offset] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) { gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 32, offset); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW); gl.bindVertexArray(null);
      const section = {label, vao, vertexBuffer, indexBuffer, draws, triangles: count / 3, bounds: scene.bounds};
      this.sections.push(section); this.triangles += section.triangles;
      const valid = Array.isArray(scene.bounds) && scene.bounds.length === 3 && scene.bounds.every(a => Array.isArray(a) && a.every(Number.isFinite) && a[0] < a[1]);
      if (valid) this.bounds = this.bounds ? this.bounds.map((a, i) => [Math.min(a[0], scene.bounds[i][0]), Math.max(a[1], scene.bounds[i][1])]) : scene.bounds.map(a => [...a]);
      // Textures arrive after the geometry is on screen.
      section.texturesReady = Promise.all(draws.map(async draw => { draw.texture = await this.texture(sceneUrl, scene, draw.file, signal); this.onchange?.(); })).catch(() => { });
      return section;
    }
    draw(camera) {
      const gl = this.gl, canvas = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2), width = canvas.clientWidth, height = canvas.clientHeight;
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h); gl.clearColor(.043, .068, .096, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.useProgram(this.program);
      const u = this.u, extent = this.bounds ? Math.hypot(...this.bounds.map(a => a[1] - a[0])) : 1000;
      gl.uniform3fv(u.center, camera.center); gl.uniformMatrix3fv(u.view, false, basis(camera));
      gl.uniform2f(u.scale, camera.scale * 2 / Math.max(width, 1), camera.scale * 2 / Math.max(height, 1));
      gl.uniform1i(u.perspective, camera.perspective ? 1 : 0); gl.uniform1f(u.distance, camera.distance || 1);
      gl.uniform1f(u.tanHalfFov, Math.tan((camera.fov || 1) / 2)); gl.uniform1f(u.aspect, width / Math.max(height, 1));
      gl.uniform2f(u.depthRange, camera.near ?? .1, camera.far ?? 250); gl.uniform1f(u.orthoDepth, Math.max(1500, extent * 1.5));
      gl.activeTexture(gl.TEXTURE0); gl.uniform1i(u.image, 0);
      for (const section of this.sections) {
        gl.bindVertexArray(section.vao);
        for (const draw of section.draws) {
          gl.bindTexture(gl.TEXTURE_2D, draw.texture); gl.uniform2f(u.tile, draw.tile[0], draw.tile[1]); gl.uniform1i(u.cutout, draw.cutout ? 1 : 0); gl.uniform1f(u.curve, draw.curve);
          gl.drawElements(gl.TRIANGLES, draw.count, gl.UNSIGNED_INT, draw.start * 4);
        }
      }
      gl.bindVertexArray(null);
    }
  }
  window.HaloMissionOverview = {create: canvas => new Overview(canvas)};
})();
