// Diagnostic-only identity marker. It belongs in the SAME WebGL framebuffer as
// the game image, after the final image pass and before the draw-return event.
// No renderer calls, texture allocation, or framebuffer writes occur when off.
export const FRAME_BEACON_COLUMNS = 16;
export const FRAME_BEACON_ROWS = 8;
export const FRAME_BEACON_BYTES = 16;
export const FRAME_BEACON_TICKS_PER_UNIT = 1024;

const MAGIC = [0xa5, 0x5a];
const UINT32_MAX = 0xffffffff;

function uint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= UINT32_MAX;
}

function put32(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 255;
  bytes[offset + 1] = (value >>> 16) & 255;
  bytes[offset + 2] = (value >>> 8) & 255;
  bytes[offset + 3] = value & 255;
}

function get32(bytes, offset) {
  return ((bytes[offset] * 0x1000000) +
    (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0;
}

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000)
      ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function encodeFramePixelBeacon({frameId, requestId, clock}) {
  const fixedClock = Math.round(clock * FRAME_BEACON_TICKS_PER_UNIT);
  if (!uint32(frameId) || !uint32(requestId) || !Number.isFinite(clock) || clock < 0 || !uint32(fixedClock))
    return null;
  const bytes = new Uint8Array(FRAME_BEACON_BYTES);
  bytes.set(MAGIC);
  put32(bytes, 2, frameId);
  put32(bytes, 6, requestId);
  put32(bytes, 10, fixedClock);
  const check = crc16(bytes.subarray(0, 14));
  bytes[14] = check >>> 8;
  bytes[15] = check & 255;
  const rgba = new Uint8Array(FRAME_BEACON_COLUMNS * FRAME_BEACON_ROWS * 4);
  for (let cell = 0; cell < 128; cell++) {
    const value = (bytes[cell >>> 3] >>> (7 - (cell & 7))) & 1 ? 255 : 0;
    const pixel = cell * 4;
    rgba[pixel] = rgba[pixel + 1] = rgba[pixel + 2] = value;
    rgba[pixel + 3] = 255;
  }
  return {bytes, rgba, frameId, requestId, clock: fixedClock / FRAME_BEACON_TICKS_PER_UNIT};
}

export function decodeFramePixelBeacon(rgba, width = FRAME_BEACON_COLUMNS, height = FRAME_BEACON_ROWS) {
  if (!rgba || !Number.isInteger(width) || !Number.isInteger(height) ||
      width < FRAME_BEACON_COLUMNS || height < FRAME_BEACON_ROWS || rgba.length < width * height * 4)
    return null;
  const bytes = new Uint8Array(FRAME_BEACON_BYTES);
  for (let row = 0; row < FRAME_BEACON_ROWS; row++) for (let column = 0; column < FRAME_BEACON_COLUMNS; column++) {
    const x = Math.floor((column + .5) * width / FRAME_BEACON_COLUMNS);
    const y = Math.floor((row + .5) * height / FRAME_BEACON_ROWS);
    const pixel = (y * width + x) * 4;
    const red = rgba[pixel], green = rgba[pixel + 1], blue = rgba[pixel + 2];
    const dark = red <= 48 && green <= 48 && blue <= 48;
    const light = red >= 207 && green >= 207 && blue >= 207;
    if (!dark && !light) return null;
    const cell = row * FRAME_BEACON_COLUMNS + column;
    if (light) bytes[cell >>> 3] |= 1 << (7 - (cell & 7));
  }
  if (bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1]) return null;
  if (((bytes[14] << 8) | bytes[15]) !== crc16(bytes.subarray(0, 14))) return null;
  return {frameId: get32(bytes, 2), requestId: get32(bytes, 6),
    clock: get32(bytes, 10) / FRAME_BEACON_TICKS_PER_UNIT};
}

export function createFramePixelBeacon(three, renderer, {cellPixels = 6} = {}) {
  let scene = null, camera = null, texture = null, disposed = false;
  function ensureResources() {
    if (scene) return;
    texture = new three.DataTexture(new Uint8Array(FRAME_BEACON_COLUMNS * FRAME_BEACON_ROWS * 4),
      FRAME_BEACON_COLUMNS, FRAME_BEACON_ROWS, three.RGBAFormat, three.UnsignedByteType);
    texture.magFilter = texture.minFilter = three.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = three.NoColorSpace;
    texture.flipY = true; // Match the decoder's top-to-bottom row order.
    const material = new three.MeshBasicMaterial({map: texture, depthTest: false,
      depthWrite: false, transparent: false, toneMapped: false});
    scene = new three.Scene();
    scene.add(new three.Mesh(new three.PlaneGeometry(2, 2), material));
    camera = new three.OrthographicCamera(-1, 1, 1, -1, .1, 10);
    camera.position.z = 1;
  }

  function draw({enabled = false, frameId, requestId, clock, width, height} = {}) {
    if (!enabled) return {drawn: false, reason: 'disabled'};
    if (disposed) return {drawn: false, reason: 'disposed'};
    const encoded = encodeFramePixelBeacon({frameId, requestId, clock});
    if (!encoded) return {drawn: false, reason: 'invalid-identity'};
    const pixelRatio = renderer.getPixelRatio();
    const markerWidth = FRAME_BEACON_COLUMNS * cellPixels;
    const markerHeight = FRAME_BEACON_ROWS * cellPixels;
    if (!Number.isInteger(width) || !Number.isInteger(height) || !Number.isFinite(pixelRatio) || pixelRatio <= 0 ||
        width / pixelRatio < markerWidth || height / pixelRatio < markerHeight ||
        !Number.isInteger(cellPixels) || cellPixels < 2 ||
        renderer.getContext?.()?.isContextLost?.())
      return {drawn: false, reason: 'invalid-surface'};
    ensureResources();
    texture.image.data.set(encoded.rgba);
    texture.needsUpdate = true;
    const target = renderer.getRenderTarget();
    const viewport = renderer.getViewport(new three.Vector4());
    const scissor = renderer.getScissor(new three.Vector4());
    const scissorTest = renderer.getScissorTest();
    const clearColor = renderer.getClearColor(new three.Color());
    const clearAlpha = renderer.getClearAlpha();
    const autoClear = renderer.autoClear;
    // Three.js viewport/scissor Y starts at the framebuffer bottom. The marker
    // therefore occupies the top-left pixels in a conventional screen capture.
    const y = height / pixelRatio - markerHeight;
    try {
      renderer.setRenderTarget(null);
      renderer.setViewport(0, y, markerWidth, markerHeight);
      renderer.setScissor(0, y, markerWidth, markerHeight);
      renderer.setScissorTest(true);
      renderer.autoClear = false;
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(target);
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.autoClear = autoClear;
    }
    return {drawn: true, frameId, requestId, clock: encoded.clock,
      rect: {x: 0, y: 0, width: Math.round(markerWidth * pixelRatio),
        height: Math.round(markerHeight * pixelRatio)}};
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const mesh = scene?.children[0];
    mesh?.material?.dispose();
    mesh?.geometry?.dispose();
    texture?.dispose();
    scene = camera = texture = null;
  }

  return {draw, dispose};
}
