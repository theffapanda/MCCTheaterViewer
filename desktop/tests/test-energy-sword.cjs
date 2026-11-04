'use strict';

// Energy sword: native blade power state and melee types (halo3.dll b209d845).
//  Weapon imports 18036177C + turn-on countdown 180362598/18035FA84 (shared-firing-inputs.js
//  weaponItemImports); player control E7EFC 0x1800E83C3..E8738, melee start 0x1803B497C and
//  update 0x1803B51EC (weapon-actions.js lungeWeapons). Film evidence: Construct 93aa65da type-2
//  initiates reach lunge damage 6-13 ticks later; its one type-3 contact lands at +5.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {pathToFileURL} = require('node:url');

const web = path.resolve(__dirname, '../web');
const metadata = JSON.parse(fs.readFileSync(path.join(web, 'animated/action-metadata.json')));
const weapons = JSON.parse(fs.readFileSync(path.join(web, 'animated/weapons.json')));
const SWORD = 3470, LUNGE_DAMAGE = 3575, EMPTY_DAMAGE = 2683;
// Construct's compiled sword definition (prepared scene query-object-bindings.json, tag 3470).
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
// energy_blade shader self_illum_intensity <- blade_activate (same bindings).
const bladeIntensity = [{type: 0, input: 'blade_activate', range: '', period: 1, data: 'CDQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAACQAAAACAAAABAAAP1K4Tj8AAAAAAAAAAAQAAAD//39/2DumQNg7hsA='}];
const illumIntensity = [{type: 0, input: 'blade_activate', range: '', period: 1, data: 'ADQAAAAAAAAAAKBBAAAAAAAAAAAAAAAAAAAAAAAAAAA='}];

(async () => {
  // Profile wiring: one model is both the world and first-person sword; every map's tag routes to it.
  const profile = weapons.profiles.find(p => p.id === 'energy-blade');
  assert.equal(profile.assets.world, profile.assets.firstPerson, 'energy_blade.model renders fp_energy_blade');
  const mapWeapons = JSON.parse(fs.readFileSync(path.join(web, 'animated/map-weapons.json')));
  const swordMaps = Object.values(mapWeapons.maps).filter(m => Object.values(m.tags).includes('energy-blade'));
  assert.ok(swordMaps.length >= 36, 'energy-blade profile is mapped on every installed map that places a sword');

  // 1. Weapon item/power imports.
  const firing = await import(pathToFileURL(path.join(web, 'slice/shared-firing-inputs.js')).href);
  const turnOn = firing.weaponTurnOnTicks({TurnOnTime: 0.7});
  assert.equal(turnOn, 42, '0.7 s turn on time is 42 ticks (1800F3A88)');
  assert.equal(firing.weaponTurnOnTicks({TurnOnTime: 9}), 255, '+0x186 is a byte');
  const held = (tick, extra = {}) => firing.weaponItemImports({itemState: 'held', equipTick: 1000, age: 0, ...extra}, {definition: {TurnOnTime: 0.7}, tick});
  assert.deepEqual([held(1000).turning_on, held(1000).turned_on], [1, 0], 'equip tick: turning on');
  assert.deepEqual([held(1041).turning_on, held(1041).turned_on], [1, 0], 'last turning-on tick (E + N - 1)');
  assert.deepEqual([held(1042).turning_on, held(1042).turned_on], [0, 1], 'bit 5 set in tick E + N');
  assert.deepEqual([held(1000, {instantEquip: true}).turning_on, held(1000, {instantEquip: true}).turned_on], [0, 1], 'skip argument: on at once');
  assert.deepEqual([held(2000, {age: 1}).turned_on, held(2000, {age: 1}).turning_on, held(2000, {age: 1}).weapon_battery_empty], [0, 0, 1], 'depleted blade is off');
  assert.equal(held(1000).ready, 1); assert.equal(held(1000).stowed, 0);
  const stowed = firing.weaponItemImports({itemState: 'stowed', age: .3});
  assert.deepEqual([stowed.ready, stowed.stowed, stowed.turned_on, stowed.turning_on, stowed.age], [0, 1, 0, 0, .3]);
  const ground = firing.weaponItemImports({itemState: 'ground', age: .5});
  assert.deepEqual([ground.ready, ground.stowed, ground.turned_on], [0, 0, 1], 'a dropped charged sword stays lit');
  assert.ok(held(1000, {equipTick: undefined}).unresolved.includes('weapon-equip-tick'));
  assert.ok(firing.weaponItemImports({itemState: 'held', equipTick: 1}, {tick: 5}).unresolved.includes('weapon-turn-on-time'));
  const imports = firing.weaponLightingImports({itemState: 'held', equipTick: 1000, age: 0, active_camouflage: 0}, {definition: {TurnOnTime: 0.7}, tick: 1100});
  for (const [name, value] of [['turned_on', 1], ['turning_on', 0], ['ready', 1], ['stowed', 0], ['weapon_battery_empty', 0], ['electrical_power', 1], ['active_camouflage', 0]])
    assert.equal(imports.get(name), value, name);
  assert.equal(firing.weaponLightingImports({heat: .5}).has('turned_on'), false, 'weapons without item state keep their previous imports');

  // 2. The sword's compiled functions and blade emission follow those imports.
  require(path.join(web, 'slice/native-particle-functions.js'));
  const {evaluateObjectFunction} = await import(pathToFileURL(path.join(web, 'slice/native-object-functions.js')).href);
  const {animatedMaterialParameter} = await import(pathToFileURL(path.join(web, 'slice/native-material-functions.js')).href);
  const F = globalThis.HaloNativeFunctions, curve = (data, x) => F.evaluateTagProperty({Function: {Data: data}}, [x]);
  const exportsFor = (state, camo = 0) => {
    const m = firing.weaponLightingImports({...state, active_camouflage: camo}, {definition: {TurnOnTime: 0.7}, tick: state.tick});
    const out = name => evaluateObjectFunction(swordFunctions, name, {imports: m, gameSeconds: 10, curve}).value;
    const intensity = fns => animatedMaterialParameter([0, 0, 0, 0], fns, {gameSeconds: 10, objectInput: out})[0];
    return {blade_activate: out('blade_activate'), blade_effects: out('blade_effects'), turning_on_effects: out('turning_on_effects'), plasma: intensity(bladeIntensity), illum: intensity(illumIntensity)};
  };
  const on = exportsFor({itemState: 'held', equipTick: 0, age: 0, tick: 600});
  assert.deepEqual([on.blade_activate, on.blade_effects, on.turning_on_effects], [1, 1, 0]);
  assert.ok(on.plasma > 0.9 && on.illum === 20, `lit blade emits (plasma ${on.plasma}, illum ${on.illum})`);
  const igniting = exportsFor({itemState: 'held', equipTick: 590, age: 0, tick: 600});
  assert.deepEqual([igniting.blade_activate, igniting.blade_effects, igniting.turning_on_effects, igniting.illum], [0, 0, 1, 0], 'turning on: dark blade, activate effect');
  const holstered = exportsFor({itemState: 'stowed', age: 0});
  assert.deepEqual([holstered.blade_activate, holstered.plasma, holstered.illum], [0, 0, 0], 'stowed hilt has no blade');
  assert.equal(exportsFor({itemState: 'held', equipTick: 0, age: 0, tick: 600}, 1).blade_effects, 0, 'active camouflage scales the blade effects away');

  // The blade_on attachment light (fx_bladebase, primary scale blade_effects) joins the native light list.
  const periodic = JSON.parse(fs.readFileSync(path.join(web, 'slice/assets/native-periodic-functions.json')));
  F.setPeriodicTable(Uint8Array.from(atob(periodic.table), c => c.charCodeAt(0)));
  const L = await import(pathToFileURL(path.join(web, 'slice/native-dynamic-lights.js')).href);
  const fn = base64 => ({InputVariable: {value: 0, text: 'invalid'}, RangeVariable: {value: 0, text: 'invalid'}, OutputModifier: {value: 0}, Function: {Data: {base64}}});
  const bladeOnLight = {tagId: 3573, tag: 'objects\\weapons\\melee\\energy_blade\\fx\\blade_on', data: {Flags: {value: 0}, Type: {value: 0}, MaximumDistance: 1, FrustumFieldOfView: 1.5707964,
    Color: fn('CDACAP+GfgAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAABAAAABAAAzf//f38AAIC/AACAPw=='), Intensity: fn('AzQAAAAAAD8AAMA/AAAAAAAAAAAAAAAAAAAAABQAAAAKzc3NAACAPwAAAAAAAAAAAACAPw=='),
    DistanceDiffusion: 3, AngularSmoothness: 4, NearPriority: {value: 0}, FarPriority: {value: 0}, TransitionDistance: {value: 0}}};
  const definition = {group: 'weap', data: {Functions: swordFunctions, Barrels: [], Triggers: [], HeatIllumination: 0, TurnOnTime: 0.7,
    Attachments: [{Type: {id: 3573, group: 'ligh'}, Marker: {text: 'fx_bladebase'}, ChangeColor: {value: 0}, PrimaryScale: {text: 'blade_effects'}}]}};
  const lightCount = input => {
    const d = new L.NativeDynamicLights();
    d.update({queries: {lights: new Map([[3573, bladeOnLight]]), objectsById: new Map([[SWORD, definition]])}, throttle: {maxGpuDynamicLights: 6}, clock: 1000, eye: [0, 0, 1.5], viewScale: 1,
      weapons: [{trackId: 1, mode: 'third', identity: {weaponTagIndex: SWORD, weaponSlot: 0}}], markerWorld: () => ({elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, .5, 0, 1.2, 1]}),
      shots: [], tracks: [], weaponInputs: {1: {0: {weaponTagIndex: SWORD, weaponSlot: 0, ...input}}}, mccSettings: {available: true, lightingQuality: 1}});
    return d.count;
  };
  assert.equal(lightCount({itemState: 'held', equipTick: 0, age: 0, active_camouflage: 0}), 1, 'lit blade casts its light');
  assert.equal(lightCount({itemState: 'held', equipTick: 990, age: 0, active_camouflage: 0}), 0, 'no blade light while turning on');
  assert.equal(lightCount({itemState: 'held', equipTick: 0, age: 0, active_camouflage: 1}), 0, 'camouflage hides the blade light');
  assert.equal(lightCount({itemState: 'held', equipTick: 0, age: 1, active_camouflage: 0}), 0, 'depleted blade casts no light');

  // 3. Melee types.
  const sandbox = {HaloRoster: {forReplay: () => ({atSlot: () => ({identifier: 1, epoch: 1})})}};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(web, 'weapon-actions.js'), 'utf8'), sandbox);
  const actions = sandbox.HaloWeaponActions;
  const registry = {maps: {map: {tags: {[SWORD]: 'energy-blade'}}}};
  const weaponState = {schema: 'mcc-weapon-state-assets/v1', sourceMapHash: 'map', weapons: {[SWORD]: {fire: {flags: 5521472, triggers: []}, melee: {
    FirstHitMeleeDamage: {tagIndex: LUNGE_DAMAGE, group: 'jpt!'}, LungeMeleeDamage: {tagIndex: LUNGE_DAMAGE, group: 'jpt!'}, EmptyMeleeDamage: {tagIndex: EMPTY_DAMAGE, group: 'jpt!'}}}}};
  const row = (clock, age = 0) => ({key: [clock, -1], primary: 0, weapons: [{tagIndex: SWORD, loaded: 0, reserve: 0, age, batteryPercent: Math.round((1 - age) * 100)}]});
  const hit = clock => ({attacker: 1, victim: 2, key: [clock, 0], ownerSlot: 0, damageTagIndex: LUNGE_DAMAGE, body: 1, shield: 1, sourceBit: clock * 8});
  const initiate = (clock, type, target = null) => ({name: 'unit_melee_initiate', type: 17, clock, order: 0, participants: [{datum: 7}, target ? {datum: target} : null], payload: {field00: type, field02: 2}});
  const input = (update, controls) => ({key: [update, 0], update, actions: [{player: 0, controls, actionFlags: 0, sourceBit: update}]});
  const edges = clocks => clocks.flatMap(c => [input(c - 1, 0), input(c, 0x80040), input(c + 1, 0)]);
  function film({events = [], hits = [], inputs = [], age = 0, extraTracks = []} = {}) {
    return {map: {sha256: 'map'}, gameOptions: {gameMode: 2, gameSimulation: 4, localMachineIdentifier: 'local', players: [{index: 0, machineIdentifier: 'local'}]},
      tracks: [{id: 1, playerId: 1, slot: 0, datum: 7, lifetime: 'life', start: [0, -1], inventory: [row(0, age)]}, ...extraTracks],
      events, playerInputFrames: inputs, combat: {damageEvents: hits}};
  }
  // Actions come from the vm realm: compare plain copies.
  const melee = (replay) => JSON.parse(JSON.stringify(actions.create(replay, registry, metadata, {weaponState, nativeRecorderActions: true}).all.filter(a => a.kind === 'melee')));
  const clipOf = a => a.clip.replace('first_person ', '').replace('.JMM', '');

  // Remote type 2: dash until the recorded contact less 5 ticks (attack 4, plus the update that
  // restarted the dash as the lunge), then the lunge.
  let list = melee(film({events: [initiate(10146, 2, 99)], hits: [hit(10158)]}));
  assert.deepEqual(list.map(clipOf), ['melee_dash', 'melee_lunge']);
  assert.deepEqual([list[0].start[0], list[0].end[0], list[1].start[0]], [10146, 10153, 10153]);
  assert.equal(list[1].attackTicks, 5); assert.deepEqual(list[1].contactKey, [10158, 0]); assert.equal(list[1].lungeStartSource, 'recorded-lunge-damage');
  assert.equal(list[1].previousId, list[0].id, 'the lunge chains from the dash (native 8/30 s first-person blend)');
  // Remote type 3: unaimed lunge; a contact exactly 5 ticks in belongs to it.
  list = melee(film({events: [initiate(11402, 3)], hits: [hit(11407)]}));
  assert.deepEqual(list.map(clipOf), ['melee_lunge_unaimed']); assert.deepEqual(list[0].contactKey, [11407, 0]);
  list = melee(film({events: [initiate(6492, 3)]}));
  assert.deepEqual(list.map(clipOf), ['melee_lunge_unaimed']); assert.equal(list[0].start[0], 6492);
  // Type 2 without contact: the lock target's death ends the dash, else the 2 s cap.
  list = melee(film({events: [initiate(7424, 2, 99)], extraTracks: [{id: 2, playerId: 2, slot: 1, datum: 99, lifetime: 'target', start: [0, -1], end: [7450, 0], inventory: []}]}));
  assert.deepEqual([list[0].end[0], list[1].start[0], list[1].lungeStartSource], [7450, 7450, 'lock-target-lifetime-end']);
  list = melee(film({events: [initiate(7424, 2, 99)]}));
  assert.deepEqual([list[1].start[0], list[1].lungeStartSource], [7543, 'native-dash-cap-2s']);
  assert.ok(list[1].unresolved.some(u => /0x18037C2E8/.test(u)));
  // Type 1 stays an authored strike.
  assert.match(clipOf(melee(film({events: [initiate(500, 1)]}))[0]), /^melee_strike_[12]$/);

  // Recorder (control bit 6) lunges, no initiate events. Construct asq_constru_38FB9233 cases:
  list = melee(film({inputs: edges([13449]), hits: [hit(13466)]}));
  assert.deepEqual(list.map(clipOf), ['melee_dash', 'melee_lunge']); assert.equal(list[1].start[0], 13461);
  // An edge whose unaimed swing ends before a later edge leaves the contact to that edge.
  list = melee(film({inputs: edges([25650, 25753]), hits: [hit(25767)]}));
  assert.deepEqual(list.map(a => [clipOf(a), a.start[0]]), [['melee_lunge_unaimed', 25650], ['melee_dash', 25753], ['melee_lunge', 25762]]);
  // A second edge inside the running lunge is refused (priority, allow_interruption, 1.1 s cooldown).
  list = melee(film({inputs: edges([15248, 15270]), hits: [hit(15277)]}));
  assert.deepEqual(list.map(a => [clipOf(a), a.start[0]]), [['melee_dash', 15248], ['melee_lunge', 15272]]);
  // No contact: presented as the unaimed lunge and labelled.
  list = melee(film({inputs: edges([8831])}));
  assert.deepEqual(list.map(clipOf), ['melee_lunge_unaimed']); assert.ok(list[0].unresolved.some(u => /lock target/.test(u)));
  // An empty sword turns bit 6 into a strike (E7EFC 0x1800E84ED).
  list = melee(film({inputs: edges([900]), age: 1}));
  assert.equal(list.length, 1); assert.match(clipOf(list[0]), /^melee_strike_[12]$/);
  // Other players' bit 6 is not a recorder request.
  assert.equal(melee({...film({inputs: edges([13449]), hits: []}), gameOptions: {gameMode: 2, gameSimulation: 4, localMachineIdentifier: 'local', players: [{index: 0, machineIdentifier: 'remote'}]}}).length, 0);

  // Audio: a lunge plays its own graph sound events (the map exports lunge cloth, not the hum); the
  // silent dash keeps the initiate event from falling back to a strike sound.
  const CONSTRUCT = '94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd';
  const archive = require('../tools/asset-archive.cjs').openArchive(path.resolve(__dirname, '../generated/assets.zip'));
  let scene, audioIndex;
  try { scene = JSON.parse(archive.read(`audio/map-${CONSTRUCT}.json`)); audioIndex = JSON.parse(archive.read('audio/index.json')); } finally { archive.close(); }
  const audio = require('../web/replay-audio.js');
  const constructFilm = film({events: [initiate(100, 2, 99)], hits: [hit(112)]});
  Object.assign(constructFilm, {map: {sha256: CONSTRUCT}, rate: {value: 60}, lastClock: 400});
  constructFilm.tracks[0].positions = [[0, 0, 0, 0, 0, 0, 0]];
  const constructTimeline = actions.create(constructFilm, {maps: {[CONSTRUCT]: {tags: {[SWORD]: 'energy-blade'}}}}, metadata, {weaponState: {...weaponState, sourceMapHash: CONSTRUCT}, nativeRecorderActions: true});
  const compiled = audio.compile(constructFilm, scene, audioIndex, constructTimeline, []);
  const swordCues = compiled.cues.filter(c => ['3587', '3588', '3591'].includes(String(c.soundTag)));
  assert.deepEqual(swordCues.map(c => [String(c.soundTag), c.start]), [['3591', 107]], 'lunge cloth at the lunge start, no strike sound at the dash');
  assert.equal(scene.sounds['3591'].name, 'sound\\weapons\\energy_sword\\energy_sword_lunge_cloth');
  assert.ok(compiled.stats.unexportedLungeSounds >= 1, 'the unexported lunge hum is counted');

  // 4. Third-person labels select the sword's native body routes.
  const animationSource = fs.readFileSync(path.join(web, 'slice/animations.js'), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/\bexport /g, '');
  const context = {};
  vm.runInNewContext(animationSource + '\nthis.bodyActionLabel=bodyActionLabel;', context, {filename: 'animations.js'});
  const label = (kind, clip) => context.bodyActionLabel({kind, clip});
  assert.equal(label('melee', 'first_person melee_dash.JMM'), 'melee_dash');
  assert.equal(label('melee', 'first_person melee_lunge.JMM'), 'melee_lunge');
  assert.equal(label('melee', 'first_person melee_lunge_unaimed.JMM'), 'melee_lunge_unaimed');
  assert.equal(label('melee', 'first_person melee_lunge_unaimed_airborne.JMM'), 'melee_lunge_unaimed_airborne');
  assert.equal(label('melee', 'first_person melee_strike_2.JMM'), 'melee_strike_2');
  assert.equal(label('fire', 'first_person melee_lunge.JMM'), 'melee_lunge', 'hammer primary route unchanged');
  // Spartan routes come from the installed graph; the Elite (dervish) bundle carries the same labels on every Elite map.
  const spartan = metadata.profiles['energy-blade'];
  assert.ok(['first_person melee_dash.JMM', 'first_person melee_lunge.JMM', 'first_person melee_lunge_unaimed.JMM'].every(c => spartan.clips[c]), 'first-person lunge clips');
  const elite = JSON.parse(fs.readFileSync(path.join(web, 'slice/assets/elite-body-actions.json')));
  for (const mode of ['combat', 'crouch']) for (const l of ['melee_dash', 'melee_dash_airborne', 'melee_lunge', 'melee_lunge_airborne', 'melee_lunge_unaimed', 'melee_lunge_unaimed_airborne'])
    assert.ok(elite.clips[elite.routes['energy-blade'][mode][l]], `Elite sword ${mode} ${l}`);
  assert.equal(elite.clips[elite.routes['energy-blade'].combat.melee_dash].name, 'combat:sword:melee_dash');
  assert.ok(Object.values(elite.mapAudit).every(v => v === 'same' || v === 'source'), 'Elite routes audited on every Elite map');
  console.log('Energy sword: blade power imports, compiled blade functions, emission and light, remote and recorder melee types, lunge audio, and Spartan/Elite body routes passed.');
})().catch(error => { console.error(error); process.exit(1); });
