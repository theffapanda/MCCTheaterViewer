import * as T from './three.module.js';

// Native first-person body, retail halo3.dll sha256
// b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63.
// Trace: docs/first-person-body-trace-2026-10-28.md.
//
// Model: globals player representation +0x24 "first person body" (copied per user at
//  1802C4ADE). Representation 0E5ECC: multiplayer species 0 -> 2, 1 -> 3 (Forge monitor 5
//  has none). Assets: tools/build-first-person-body.cjs.
// List entry (1802C0D20 1802C1017..12ED): appended after the hands and weapons, so it is the
//  LAST entry (unsquished, mask 0x200; native-first-person-partition.mjs). Gate: body render
//  model node count (+0x30) and node list checksum (+0x2C) equal the unit's render model,
//  and +0x60 "don't draw over camera cosine angle" is 0 or above the camera value.
// Nodes (2C5A38): the unit's own node matrices, at most 64 (1801846AC supplies MCC's
//  interpolated copy). When the unit's motor program callback +0x38 returns true (38322C;
//  table 180815730: airborne 1, flying 4 and leap 8 return true; ground 0, seat 3 and
//  posture 9 have none) every node is premultiplied by Tr = Q * N0^-1 (120DF8 is out = a*b):
//   N0 = node 0 (pelvis); M = the render camera (286958) with its forward made horizontal
//   (37BE58 -> normalize2d A4164, |xy| < 1e-4 falls back to +x), world up, position N0;
//   R = rotation about +z by 18084762C (-20 degrees, 11F828); P = M * R;
//   Q = {forward P.up, left P.forward, up P.left, position P}: an upright pelvis frame
//   facing 20 degrees right of the camera.
// Permutations (180295680): each region starts at its permutation 0; with the multiplayer
//  customization flag (180A6723D, 28ADDC) the player's customization pairs (384C1C: mulg
//  region order, every variant of each selection) select, per region, the permutation named
//  by the first pair naming that region (295610). An unnamed permutation keeps permutation 0.
const NATIVE_FIRST_PERSON_BODY_YAW_RADIANS = -0.3490658700466156;
const NATIVE_FIRST_PERSON_BODY_MAX_NODES = 64;
const NORMALIZE_EPSILON = 0.0001; // 18084692C
const SPECIES_NAMES = Object.freeze({ 0: 'spartan', 1: 'elite' });

// 384C1C pairs from resolved customization regions (armor.js resolveRecordedAppearance):
// mulg region order, each valid selection's variants in order.
function customizationPairs(regions) {
 if (!Array.isArray(regions)) return null;
 return regions.flatMap(region => region?.selection?.variants ?? []).map(v => [v.region, v.permutation]);
}

// 180295680 + 295610 on a halo3-armor-meshes/v1 export of the body render model.
function firstPersonBodyPermutations(source, pairs) {
 const regions = source.regions.map(region => {
  let permutation = region.permutations[0] ?? null, rule = 'permutation-0';
  const pair = pairs?.find(([name]) => name === region.name);
  if (pair) {
   const named = region.permutations.find(p => p.name === pair[1]);
   if (named) { permutation = named; rule = 'customization'; }
   else rule = 'customization-permutation-absent';
  }
  return { name: region.name, permutation: permutation?.name ?? null, meshIds: permutation?.meshIds ?? [], rule };
 });
 const meshIds = [...new Set(regions.flatMap(r => r.meshIds))];
 return { regions, meshIds, key: regions.map(r => r.name + ':' + r.permutation).join('|') };
}

// 1802C113A..1169. cameraValue is only read when the cosine field is non-zero.
function firstPersonBodyGate({ bodyNodes, bodyChecksum, unitNodes, unitChecksum, dontDrawOverCameraCosine } = {}, cameraValue = null) {
 if (![bodyNodes, bodyChecksum, unitNodes, unitChecksum, dontDrawOverCameraCosine].every(Number.isFinite)) return { included: null, reason: 'body-gate-inputs-missing' };
 if (bodyNodes !== unitNodes || bodyChecksum !== unitChecksum) return { included: false, reason: 'render-model-node-mismatch' };
 if (dontDrawOverCameraCosine === 0) return { included: true, reason: 'cosine-gate-disabled' };
 if (!Number.isFinite(cameraValue)) return { included: null, reason: 'camera-cosine-input-unresolved' };
 return dontDrawOverCameraCosine > cameraValue ? { included: true, reason: 'cosine-gate-open' } : { included: false, reason: 'cosine-gate-closed' };
}

// Tr = Q * N0^-1 as a THREE.Matrix4 (column vectors are Halo forward/left/up/position).
export function firstPersonBodyRebase(pelvisWorld, cameraForward, target = new T.Matrix4()) {
 let fx = cameraForward.x, fy = cameraForward.y;
 const length = Math.hypot(fx, fy);
 if (length < NORMALIZE_EPSILON) { fx = 1; fy = 0; } else { fx /= length; fy /= length; }
 const c = Math.cos(NATIVE_FIRST_PERSON_BODY_YAW_RADIANS), s = Math.sin(NATIVE_FIRST_PERSON_BODY_YAW_RADIANS);
 // P.forward = cos*F + sin*L with L = (-fy, fx); P.left = -sin*F + cos*L.
 const px = c * fx - s * fy, py = c * fy + s * fx;
 const lx = -s * fx - c * fy, ly = -s * fy + c * fx;
 const e = pelvisWorld.elements;
 target.set(
  0, px, lx, e[12],
  0, py, ly, e[13],
  1, 0, 0, e[14],
  0, 0, 0, 1);
 return target.multiply(new T.Matrix4().copy(pelvisWorld).invert());
}

// Halo motor program from the viewer's playback airborne inference (playback-airborne.js);
// the film does not carry the motor program, so this is the presented approximation.
function firstPersonBodyMotorRebases(airborne) {
 return airborne ? { rebase: true, motorProgram: 'airborne', source: 'playback-derived-airborne' } : { rebase: false, motorProgram: 'ground', source: 'playback-derived-airborne' };
}

const defaultFetch = file => fetch('assets/' + file).then(response => { if (!response.ok) throw Error(file + ' ' + response.status); return response.json(); });

// One body rig per species. The body skins against flat proxy bones outside the scene graph
// whose world matrices are written each frame (Three never recomputes them).
export class NativeFirstPersonBody {
 constructor({ createRig, fetchJson = defaultFetch, enabled = true } = {}) {
  this.createRig = createRig; this.fetchJson = fetchJson; this.enabled = enabled !== false;
  this.index = null; this.indexPromise = null; this.sources = new Map(); this.rigs = new Map();
  this.rebase = new T.Matrix4(); this.state = { status: this.enabled ? 'idle' : 'disabled' };
 }
 requestIndex() {
  if (!this.indexPromise) this.indexPromise = this.fetchJson('first-person-body-index.json').then(index => {
   if (index?.schema !== 'halo3-first-person-body-index/v1') throw Error('First-person body index schema mismatch');
   this.index = index;
  }).catch(error => { this.indexError = String(error?.message ?? error); });
  return this.indexPromise;
 }
 requestSource(species, route) {
  const key = route.file;
  let entry = this.sources.get(key);
  if (!entry) {
   entry = { data: null, error: null };
   entry.promise = this.fetchJson(route.file).then(data => {
    if (data?.schema !== 'halo3-armor-meshes/v1' || data.tag !== route.tag) throw Error('First-person body source identity mismatch');
    entry.data = data;
   }).catch(error => { entry.error = String(error?.message ?? error); });
   this.sources.set(key, entry);
  }
  return entry;
 }
 route(mapHash, speciesName) {
  return this.index?.maps?.[mapHash]?.species?.[speciesName] ?? null;
 }
 // Gate inputs for native-first-person-partition: shipped-cache values when routed.
 gateFor(mapHash, species) {
  const route = this.route(mapHash, SPECIES_NAMES[species]);
  return route?.gate ?? null;
 }
 // input: {scene, mapHash, rig (posed third-person rig), species, regions, airborne,
 //  cameraForward (THREE.Vector3), visible}. Returns {root, rig, body (partition input)}.
 update(input) {
  const result = { root: null, rig: null, body: null };
  // A rig not drawn this update stays in the scene hidden; its camo shell (attached by the caller) goes off with it.
  for (const entry of this.rigs.values()) { if (entry.rig.root.visible) entry.rig.armorCamo?.update?.(null, null); entry.rig.root.visible = false; }
  if (!this.enabled) { this.state = { status: 'disabled' }; return result; }
  try { return this.updateUnsafe(input, result); }
  catch (error) { this.state = { status: 'failed', reason: String(error?.message ?? error) }; return { root: null, rig: null, body: null }; }
 }
 // offset: world translation from the position the unit rig was posed at to the position the camera stands on
 // (setFirstPersonBodyOffset in preview.js). halo3.dll takes the camera and the body's nodes from one unit position.
 updateUnsafe({ scene, mapHash, rig, species, regions, airborne, cameraForward, visible, offset = null }, result) {
  const speciesName = SPECIES_NAMES[species];
  if (!speciesName) { this.state = { status: 'species-unresolved' }; return result; }
  if (!this.index) { this.requestIndex(); this.state = { status: this.indexError ? 'index-failed' : 'index-loading', reason: this.indexError ?? null }; return result; }
  const route = this.route(mapHash, speciesName);
  if (!route || route.status !== 'canonical-geometry') { this.state = { status: route?.status ?? 'map-unrouted', species: speciesName }; return result; }
  const gate = firstPersonBodyGate(route.gate);
  result.body = { ...route.gate, included: gate.included, reason: gate.reason };
  if (!visible) { this.state = { status: 'not-first-person', species: speciesName, gate }; return result; }
  if (gate.included !== true) { this.state = { status: 'gate-' + gate.reason, species: speciesName, gate }; return result; }
  const pairs = customizationPairs(regions);
  if (!pairs) { this.state = { status: 'customization-unresolved', species: speciesName, gate }; return result; }
  const source = this.requestSource(speciesName, route);
  if (!source.data) { this.state = { status: source.error ? 'source-failed' : 'source-loading', reason: source.error, species: speciesName, gate }; return result; }
  const data = source.data;
  if (!rig?.bones || rig.bones.length !== data.boneNames.length || rig.bones.some((bone, i) => bone.name !== data.boneNames[i]) || data.boneNames.length > NATIVE_FIRST_PERSON_BODY_MAX_NODES) {
   this.state = { status: 'unit-rig-node-mismatch', species: speciesName, gate }; return result;
  }
  const selection = firstPersonBodyPermutations(data, pairs);
  const entry = this.rigFor(speciesName, route, data, selection);
  if (!entry) { this.state = { status: 'no-selected-meshes', species: speciesName, gate, selection: selection.regions }; return result; }
  if (entry.rig.root.parent !== scene) scene.add(entry.rig.root);
  rig.root.updateMatrixWorld(true);
  const motor = firstPersonBodyMotorRebases(airborne);
  if (motor.rebase) firstPersonBodyRebase(rig.bones[0].matrixWorld, cameraForward, this.rebase);
  for (let i = 0; i < entry.proxies.length; i++) {
   const proxy = entry.proxies[i], node = rig.bones[i].matrixWorld;
   if (motor.rebase) proxy.matrixWorld.multiplyMatrices(this.rebase, node); else proxy.matrixWorld.copy(node);
   if (offset) { const e = proxy.matrixWorld.elements; e[12] += offset[0]; e[13] += offset[1]; e[14] += offset[2]; }
  }
  entry.rig.root.visible = true;
  result.root = entry.rig.root; result.rig = entry.rig; result.body.root = entry.rig.root;
  this.state = { status: 'drawn', species: speciesName, tag: data.tag, gate, motor, selection: selection.regions, meshes: selection.meshIds.length };
  return result;
 }
 // Rigs are kept per species, route file and permutation selection: a multi-view tile follows another player on
 // every draw, and rebuilding the body rig for each player's armor cost more than the tile's own first-person pass.
 // Every rig not drawn this update is hidden with its camo shell off (update()).
 rigFor(speciesName, route, data, selection) {
  const cacheKey = speciesName + '|' + route.file + '|' + selection.key;
  const cached = this.rigs.get(cacheKey);
  if (cached) return cached;
  if (!selection.meshIds.length) return null;
  const meshes = selection.meshIds.map(id => data.meshes[id]);
  if (meshes.some(mesh => !mesh)) throw Error('Selected first-person body mesh is missing');
  // Map-local material tag ids from the audited route (same names as the canonical export).
  const materials = data.materials.map((material, i) => ({ name: material.name, sourceTagId: route.materialTagIds?.[i] ?? material.sourceTagId }));
  const rig = this.createRig({ tag: data.tag, bones: data.bones, markers: [], materials, meshes, armorGeometry: true,
   nativeModelBasis: { sourceMapHash: data.sourceMapHash, sourceSha256: null, meshes: meshes.map(m => ({ tangents: m.tangents, binormals: m.binormals })) } });
  // Flat proxies carry the bind inverses of the authored skeleton (equal to the unit's).
  const proxies = rig.bones.map(bone => { const proxy = new T.Bone(); proxy.name = bone.name; proxy.matrixAutoUpdate = false; proxy.matrixWorldAutoUpdate = false; return proxy; });
  const skeleton = new T.Skeleton(proxies, rig.skeleton.boneInverses.map(m => m.clone()));
  for (const mesh of rig.bodyMeshes) mesh.bind(skeleton, new T.Matrix4());
  for (const bone of rig.bones) if (bone.parent === rig.root) rig.root.remove(bone);
  rig.root.name = 'native-first-person-body:' + speciesName;
  rig.root.visible = false;
  const entry = { rig, proxies, skeleton, key: selection.key, file: route.file };
  this.rigs.set(cacheKey, entry);
  return entry;
 }
 dispose() {
  for (const entry of this.rigs.values()) entry.rig.root.removeFromParent();
  this.rigs.clear();
 }
}
