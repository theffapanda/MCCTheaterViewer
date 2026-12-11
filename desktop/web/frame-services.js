/* Replay services the composer (animated-beta.js) takes through globals, built the way app.js builds
 * them after HaloLibrary.load(): interaction assets, vehicle presentation / cameras / motion assets, the
 * visible-vehicle timeline, retained teams and the objective data. Shared by the isolated 3D frame
 * (frame-boot.js) and its sim worker (frame-sim-worker.js; docs/threading-plan.md, Stage 2), which
 * each hold their own decoded replay and build these from it. Pure data: no DOM, fetch only. */
(function (root) {
  'use strict';
  async function readJson(path, schema, what) {
    const response = await root.fetch(path);
    if (!response.ok) throw Error(what + ' unavailable');
    const data = await response.json();
    if (data.schema !== schema) throw Error('Invalid ' + what.toLowerCase());
    return data;
  }
  // Installs the globals on `root` and returns what the callers keep by name.
  async function install(replay, {fetchJson = readJson} = {}) {
    const mapSha256 = replay.map.sha256;
    root.HaloInteractionAssets = await root.HaloInteractions.load(mapSha256);
    const vehiclePresentation = await fetchJson('slice/assets/vehicle-presentation.json', 'halo3-vehicle-presentation/v1', 'Vehicle presentation assets');
    const supportRoutes = await fetchJson('animated/support-weapon-routes.json', 'halo3-support-weapon-routes/v1', 'Support weapon routes');
    root.HaloVehiclePresentation = {...(vehiclePresentation.maps[mapSha256] ?? null), supportWeapons: supportRoutes.maps[mapSha256]?.vehicles ?? {}};
    const vehicleCameras = await fetchJson('slice/assets/vehicle-cameras.json', 'halo3-vehicle-cameras/v1', 'Vehicle camera assets');
    root.HaloVehicleCameras = vehicleCameras.maps[mapSha256] ?? null;
    const vehicleMotion = await fetchJson('slice/assets/vehicle-motion.json', 'halo3-vehicle-motion/v1', 'Vehicle motion assets');
    const vehicleMotionMap = vehicleMotion.maps[mapSha256];
    root.HaloVehicleMotionAssets = vehicleMotionMap ? {vehicles: vehicleMotionMap.vehicles, graphs: vehicleMotion.graphs, rate: replay.rate?.value ?? 60} : null;
    root.HaloVisibleVehicleTimeline = replay.vehicles && root.HaloInteractionAssets ? root.HaloVehiclePlayback.create(replay.vehicles, root.HaloInteractionAssets, replay.tracks, root.HaloVehiclePresentation, root.HaloVehicleCameras, root.HaloVehicleMotionAssets) : null;
    root.HaloPlayback.retainTeams(replay);
    const objectiveData = root.HaloObjectives.forReplay(replay);
    return {objectiveData, interactionAssets: root.HaloInteractionAssets, visibleVehicleTimeline: root.HaloVisibleVehicleTimeline};
  }
  // The 3D frame, its sim worker and their heaps share one renderer process and one 4 GB V8 pointer cage. A film's
  // unit-physics-input records are nearly all of its native film input records (Sandtrap, 16 players, 9:27: 449,134
  // of 471,243) and nothing in this process reads them: native-film-executor applies that kind as no operation (an
  // empty phase result, so the scheduler's sequence numbers do not change without them) and every other reader
  // looks for other kinds. Deleting only their payloads kept the record objects (an 18 MB saving of a 1,286 MB
  // replay copy, measured headless 11-26); removing the records frees 458 MB of it. The removed count per kind is kept
  // in droppedRecordKinds (sentinel-input-state.js adds it back to its record-kind evidence) and returned.
  function dropPhysicsRecords(replay) {
    const inputs = replay?.nativeFilmInputs, records = inputs?.records;
    if (!Array.isArray(records)) return 0;
    // HaloPrototype.dropPhysicsRecords=false: the earlier behaviour (payloads deleted, records kept), for A/B runs.
    if (root.HaloPrototype?.dropPhysicsRecords === false) { for (const r of records) if (r.kind === 'unit-physics-input') delete r.physicsInput; return 0; }
    const kept = records.filter(r => r.kind !== 'unit-physics-input'), dropped = records.length - kept.length;
    if (dropped > 0) { inputs.records = kept; inputs.droppedRecordKinds = {...(inputs.droppedRecordKinds || {}), 'unit-physics-input': (inputs.droppedRecordKinds?.['unit-physics-input'] || 0) + dropped}; }
    return dropped;
  }
  root.HaloFrameServices = {install, readJson, dropPhysicsRecords};
})(globalThis);
