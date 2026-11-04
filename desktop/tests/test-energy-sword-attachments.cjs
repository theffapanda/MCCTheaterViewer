'use strict';

// Energy sword object-attachment effects (halo3.dll b209d845), slice/native-attachment-effects.js:
//  0x18034AED8 creates an 'effe' attachment while its primary scale is active and 0x18014E568
//  stops it; 0x180153110 -> 0x180152EC8 loops a function-driven parallel effect; 0x180150118 /
//  0x18014C937 create first-person-only systems on weapons; 0x180222434 / 0x180222874 drop
//  "disabled for debugging" / "don't render system"; 0x180154C18 makes one particle location per
//  marker instance. Fixture: fixtures/energy-sword-attachments-construct.json, cut from Construct's
//  MapEffects.ExportImpactDispatch output (weaponAttachments + definitions).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const web = path.resolve(__dirname, '../web'), slice = path.join(web, 'slice');
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/energy-sword-attachments-construct.json')));
const SWORD = 3470, BLADE_ACTIVATE = 3513, BLADE_ON = 3540, FLARE = 3574;
// Construct's compiled sword functions (as test-energy-sword.cjs).
const swordFunctions = [
  ['alive', 'blade_on', 0, 'AjQAAAAAAAAAAIA/AAAAAAAAAABI4fo+AAAAPwwAAAAEzc3NAAAAAAAAgD8='],
  ['age', 'batter_empty', 728, 'CDQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAABQAAAABAAAABAAAzf//f38AAIC/AACAPw=='],
  ['turned_on', 'blade_activate', 728, 'CDQAAAAAAAAAAIA/AAAAAAAAAABI4fo+AAAAPyQAAAACAAAABAAAAKRwTT8AAAAAAAAAAAQAAAD//39/fAaiQHwGgsA='],
  ['stowed', 'holstered', 0, 'CDQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAABQAAAABAAAABAAAAP//f38AAIC/AACAPw=='],
  ['ready', 'audio_loop', 528, 'AjQAAAAAAAAAAIA/AAAAAAAAAABI4fo+AAAAPwwAAAAEzc3NAAAAAAAAgD8='],
  ['active_camouflage', 'camo', 0, 'CDQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAABQAAAABAAAABAAAzf//f38AAIC/AACAPw=='],
  ['age', 'flare_off', 0, 'CDQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAABQAAAABAAAABAAAzf//f38AAIC/AACAPw=='],
  ['turned_on', 'blade_effects', 728, 'ADQAAAAAAAAAAIA/AAAAAAAAAABI4fo+AAAAPwAAAAA=', 'camo'],
  ['turning_on', 'turning_on_effects', 0, 'ADQAAAAAAAAAAIA/AAAAAAAAAABI4fo+AAAAPwAAAAA=', 'camo']
].map(([input, output, off, data, scale]) => ({Flags: {value: 0}, ImportName: {value: 1, text: input}, ExportName: {value: 2, text: output},
  TurnOffWith: off ? {value: off, text: off === 728 ? 'electrical_power' : 'turned_on'} : {value: 0, text: 'invalid'}, MinimumValue: 0,
  DefaultFunction: {Data: {base64: data}}, ScaleBy: scale ? {value: 5048, text: scale} : {value: 0, text: 'invalid'}}));
const imp = name => import(pathToFileURL(path.join(slice, name)).href);

(async () => {
  const T = await imp('three.module.js');
  const P = await imp('equipment-particles.js'), F = globalThis.HaloNativeFunctions;
  const periodic = JSON.parse(fs.readFileSync(path.join(slice, 'assets/native-periodic-functions.json')));
  F.setPeriodicTable(Uint8Array.from(atob(periodic.table), c => c.charCodeAt(0)));
  const A = await imp('native-attachment-effects.js'), {weaponLightingImports} = await imp('shared-firing-inputs.js');
  const definition = id => fixture.definitions.find(d => d.tagIndex === id);

  // 1. Export: the sword's attachment block as H3EK energy_blade.weapon lists it (index, group, marker, scales).
  const table = A.weaponAttachmentTable(fixture);
  assert.deepEqual(table.get(SWORD).map(a => [a.index, a.group, a.marker, a.primary, a.secondary]), [
    [0, 'lsnd', 'fx_bladetip', 'blade_effects', ''], [1, 'effe', 'fx_handle', 'turning_on_effects', ''], [2, 'effe', 'fx_bladebase', 'blade_effects', ''],
    [3, 'ligh', 'fx_bladebase', 'blade_effects', ''], [4, 'lens', 'fx_handleflare', 'camo', 'flare_off']]);
  const on = definition(BLADE_ON), activate = definition(BLADE_ACTIVATE);
  // tool.exe stores the tag's zero event durations as one tick and sets effect flag 0x400.
  assert.ok(on.flags & 2 && on.flags & 0x400, 'blade_on: parallel events, cache flag 0x400');
  const f32 = Math.fround;
  assert.deepEqual(on.events.map(e => f32(e.duration[0])), [f32(1 / 60), f32(1 / 60)]);
  assert.deepEqual(activate.events.map(e => [f32(e.delay[0]), f32(e.duration[0])]), [[f32(.6), f32(1 / 60)], [f32(.65), f32(.5)], [f32(.65), f32(.5)]]);
  assert.deepEqual(on.locations, ['fx_bladeline', 'fx_bladebase', 'fx_bladecurve_front']);
  assert.ok(on.nativeParticles.some(l => /_green$/.test(l.source) && l.systemFlags & 0x80), 'colour variants are "don\'t render system"');
  assert.equal(fixture.weaponLensFlares.find(f => f.tagIndex === FLARE).flags, 8, 'blade_on flare: only render in third person');

  // 2. Scale functions through 0x1803463B0 / 0x180346118 (attachmentScale).
  const weapon = {Functions: swordFunctions, TurnOnTime: .7};
  const scale = (name, input, tick) => A.attachmentScale(weapon, name, {imports: weaponLightingImports(input, {definition: weapon, tick}), gameSeconds: tick / 60});
  const held = (extra = {}) => ({itemState: 'held', equipTick: 0, instantEquip: false, age: 0, active_camouflage: 0, ...extra});
  assert.deepEqual(scale('blade_effects', held(), 600), {value: 1, active: true}, 'lit blade');
  assert.equal(scale('turning_on_effects', held(), 600).active, false);
  assert.equal(scale('blade_effects', held(), 41).active, false, 'turning on (42 ticks)');
  assert.equal(scale('turning_on_effects', held(), 41).active, true);
  assert.equal(scale('blade_effects', held({active_camouflage: 1}), 600).active, false, 'full camouflage');
  const partial = scale('blade_effects', held({active_camouflage: .5}), 600);
  assert.ok(partial.active && partial.value > 0 && partial.value < 1, 'partial camouflage keeps the effect, scaled');
  assert.equal(scale('blade_effects', held({age: 1}), 600).active, false, 'depleted');
  assert.equal(scale('blade_effects', {itemState: 'stowed', age: 0, active_camouflage: 0}, 600).active, false, 'stowed');
  assert.deepEqual(A.attachmentScale(weapon, '', {}), {value: 1, active: true}, 'string id 0 is always active');

  // 3. Runs: created in the first active tick, stopped in the first inactive one.
  const runOf = (bits, tick, options) => A.attachmentRun(t => bits[t] === 1, tick, options);
  const bits = [0, 0, 1, 1, 1, 1, 0, 0, 0, 1, 1];
  assert.deepEqual(runOf(bits, 4, {since: 0}), {start: 2, stop: null});
  assert.deepEqual(runOf(bits, 7, {since: 0, lookback: 3}), {start: 2, stop: 6});
  assert.equal(runOf(bits, 8, {since: 0, lookback: 1}), null, 'stopped beyond the lookback');
  assert.deepEqual(runOf(bits, 10, {since: 0}), {start: 9, stop: null}, 'reactivation is a new effect');
  assert.deepEqual(runOf(bits, 4, {since: 3}), {start: 3, stop: null}, 'not before the hold');

  // 4. Plans: continuous one-tick looping events emit until the stop; blade_activate bursts at 0.65 s.
  const plan = (id, stop) => A.attachmentParticlePlan(definition(id), {key: [1000, 0], stop, rngKey: 'k', scaleA: 1, scaleB: 0});
  const live = plan(BLADE_ON, null);
  assert.deepEqual(live.layers.map(l => [l.source.split('\\').pop(), on.layerRestrictions[l.attachmentLayerIndex][0], l.timed, l.delay]), [
    ['electric_arcs_blue', 1, false, 0], ['energy_pulse', 1, false, 0], ['plasma_wispy', 1, false, 0], ['electric_arcs_blue', 1, false, 0],
    ['electric_arcs_blue', 2, false, 0], ['energy_pulse', 2, false, 0]], 'colour variants dropped; first- and third-person systems live and untimed');
  assert.deepEqual(live.layers[0].effectInputs, {scaleA: 1, scaleB: 0}, 'scale A = blade_effects, scale B = the zeroed datum (no secondary)');
  assert.ok(live.unresolved.some(u => /state-12/.test(u)), 'the untraced game-time input is reported');
  assert.ok(plan(BLADE_ON, 1030).layers.every(l => l.timed && Math.abs(l.duration - .5) < 1e-9), 'stopped: emission ends at the stop');
  const burst = plan(BLADE_ACTIVATE, 1042);
  assert.deepEqual(burst.layers.map(l => [l.attachmentLayerIndex, Math.fround(l.delay), +(l.emissionEnd).toFixed(4)]), [[0, Math.fround(.65), .05], [1, Math.fround(.65), .05], [16, Math.fround(.65), .05], [17, Math.fround(.65), .05]],
    'turning_on_effects stops at 0.7 s: 3 ticks of the 0.5 s event emit');
  assert.equal(plan(BLADE_ACTIVATE, 1030).layers.length, 0, 'stopped before its events start: nothing emits');

  // 5. Evaluator: an emission end shorter than the event keeps the event's system-age normalisation.
  const births = layer => [...P.equipmentLayer(layer).births.values()].pop() ?? [];
  const pulse = {...activate.nativeParticles[1], delay: .65, duration: .5, emissionEnd: .05};
  P.equipmentParticles(pulse, .75, 3);
  assert.ok(births(pulse).length > 0 && births(pulse).every(b => b.born <= .05 + 1e-7), 'births stop at the emission end');
  assert.equal(P.equipmentParticleEndAge(pulse, 3), .65 + births(pulse).end);

  // 6. Scene: presented weapons, marker instances, first/third person, stop, seek.
  const textures = {};
  for (const d of fixture.definitions) for (const l of d.nativeParticles) for (const f of [l.texture, ...(l.shaderTextures || []).map(t => t?.file)]) if (f) textures[f] = new T.Texture();
  const archive = require('../tools/asset-archive.cjs').openArchive(path.resolve(__dirname, '../generated/assets.zip'));
  let model; try { model = JSON.parse(archive.read('slice/assets/native-cyberdyne-3568.json')); } finally { archive.close(); }
  assert.deepEqual(['fx_bladebase', 'fx_bladeline', 'fx_bladecurve_front', 'fx_handle'].map(n => model.markers.find(m => m.name === n).instances.length), [1, 2, 2, 1], 'one location per blade prong');
  const origins = {third: new T.Vector3(10, 0, 1), first: new T.Vector3(0, 0, 0)};
  const markerInstances = (trackId, name, mode) => (model.markers.find(m => m.name === name)?.instances || []).map(i =>
    new T.Matrix4().makeTranslation(origins[mode].x + trackId * 5, origins[mode].y, origins[mode].z).multiply(new T.Matrix4().compose(new T.Vector3(...i.position), new T.Quaternion(...i.rotation).normalize(), new T.Vector3(1, 1, 1))));
  const scene = new T.Scene(), owner = new A.NativeAttachmentEffectScene(scene);
  owner.sync({dispatch: {...fixture, definitions: fixture.definitions}, textures, environmentProfile: {complete: true, allAir: true}}, {tracks: [{inventory: [{weapons: [{tagIndex: SWORD}]}]}]});
  await owner.prepareResources();
  assert.equal(owner.resourcePreparation.status, 'ready'); assert.ok(owner.resourcePreparation.created > 0, 'pools reserved for the film\'s sword');
  const E = 1000;
  const history = (camoFrom = Infinity, ageFrom = Infinity) => ({weaponTagIndex: SWORD, since: E, revision: camoFrom + ':' + ageFrom, ageAt: t => t >= ageFrom ? 1 : 0, camoAt: t => t >= camoFrom ? 1 : 0});
  const context = (tick, {fp = false, camoFrom, ageFrom} = {}) => {
    const input = {weaponTagIndex: SWORD, weaponSlot: 0, itemState: 'held', equipTick: E, instantEquip: false, age: tick >= (ageFrom ?? Infinity) ? 1 : 0, active_camouflage: tick >= (camoFrom ?? Infinity) ? 1 : 0};
    const weapons = [1, 2].map(trackId => ({trackId, mode: 'third', identity: {weaponTagIndex: SWORD, weaponSlot: 0}}));
    if (fp) weapons.unshift({trackId: 1, mode: 'first', identity: {weaponTagIndex: SWORD, weaponSlot: 0}});
    return {weapons, markerInstances: (trackId, name, mode) => fp || mode === 'third' ? markerInstances(trackId, name, mode) : [], weaponInputs: {1: {0: input}, 2: {0: input}},
      powerHistory: {1: {0: history(camoFrom, ageFrom)}, 2: {0: history(camoFrom, ageFrom)}}, weaponDefinitions: new Map([[SWORD, {group: 'weap', data: weapon}]]), firstPersonTrackId: fp ? 1 : null, zoomLevel: -1};
  };
  const sprites = () => { const out = []; scene.updateMatrixWorld(true); scene.traverseVisible(o => { if (o.isSprite || o.isMesh) out.push({name: o.name, first: !!o.userData.nativeFirstPerson, layer: o.userData.layerIndex, position: o.getWorldPosition(new T.Vector3()).toArray().map(v => +v.toFixed(6))}); }); return out; };
  const at = (tick, options) => { const state = owner.update(tick, Infinity, context(tick, options)); return {state, sprites: sprites()}; };

  // Turning on: no blade; the ignition events start 39 ticks (0.65 s) after the equip.
  let frame = at(E + 30);
  assert.equal(frame.state.particles, 0); assert.deepEqual(frame.state.runs.map(r => [r.attachment, r.start, r.stop]), [[1, E, null], [1, E, null]]);
  frame = at(E + 41);
  assert.ok(frame.state.particles > 0, 'ignition burst'); assert.ok(frame.sprites.every(s => /blade_activate|electric_arcs/.test(s.name)));
  // At E + 42 the blade turns on: turning_on_effects stops, blade_effects starts.
  frame = at(E + 42);
  assert.deepEqual(frame.state.runs.map(r => [r.attachment, r.start, r.stop]).sort(), [[1, E, E + 42], [1, E, E + 42], [2, E + 42, null], [2, E + 42, null]]);
  // Lit, third person: both players' third-person systems on both prongs; no colour variant.
  frame = at(E + 300);
  assert.ok(frame.state.particles > 0 && frame.sprites.length === frame.state.particles);
  assert.ok(frame.sprites.every(s => !/_(green|orange|pink|purple|red|white|yellow)$/.test(s.name)), 'no "don\'t render system" layers');
  assert.ok(frame.sprites.every(s => !s.first), 'nobody is viewed in first person');
  assert.equal(frame.state.records, 2 * 2 * 1 + 2 * 2 * 1, 'two players x two marker instances x blade_on (blade_activate retired)');
  // The same frame again, after a forward and a reverse seek: the same particles (pooled sprites
  // re-enter their groups in acquisition order, so compare the set).
  const set = list => list.map(s => s.name + ' ' + s.position.join(',')).sort(), third = set(frame.sprites);
  at(E + 900); at(E + 120);
  assert.deepEqual(set(at(E + 300).sprites), third, 'seek rebuilds the same particles');
  // Player 1 in first person: their first-person systems on the view model, third-person ones for player 2 only.
  frame = at(E + 300, {fp: true});
  const own = frame.sprites.filter(s => s.position[0] < 8), other = frame.sprites.filter(s => s.position[0] >= 8);
  assert.ok(own.length > 0 && own.every(s => s.first), 'the owner sees first-person systems only');
  assert.ok(other.length > 0 && other.every(s => !s.first), 'other players keep third-person systems');
  // Full camouflage from E + 400: emission stops, born particles live out (lifespans <= 0.75 s).
  frame = at(E + 401, {camoFrom: E + 400});
  assert.deepEqual([...new Set(frame.state.runs.map(r => r.stop))], [E + 400]); assert.ok(frame.state.particles > 0, 'dying particles stay');
  frame = at(E + 460, {camoFrom: E + 400});
  assert.equal(frame.state.particles, 0, 'no particles a second after full camouflage');
  // A depleted blade has no effect.
  frame = at(E + 300, {ageFrom: E + 100});
  assert.equal(frame.state.particles, 0);
  owner.dispose();
  console.log(`Energy sword attachments: export rows, scale activity, runs, looping/burst plans, emission-end evaluation, and the scene (prongs, first/third person, camouflage stop, depletion, seek) passed; ${third.length} lit third-person particles.`);
})().catch(error => { console.error(error); process.exit(1); });
