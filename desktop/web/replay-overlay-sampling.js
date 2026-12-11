/* World-overlay sampling shared by the replay page and the isolated 3D frame (docs/threading-plan.md,
 * Stage 1). Both documents hold their own decoded replay; each computes the overlays the 3D frame
 * draws (environment, vehicles, projectiles, blasts, rings, objective mesh) from its own copy with
 * the same library calls app.js render() made before. Two overlays need page-only inputs and are
 * passed in when the caller has them: tracers (the page renderer's obstruction tree sets their
 * length) and vitals (the page's sampled unit snapshot). */
(function (root) {
  'use strict';
  function sample({replay, clock, order = Infinity, rate = replay.rate?.value ?? 60, interpolate = true, samplingOptions = null,
    showSpawnPoints = false, showProjectiles = true, showTracers = false, showBlasts = false, showRanges = false, showVitals = false, showHill = false,
    cleanFeed = false, playerInfo = true, objectiveData = null, objectiveState, environmentState, vehicles, obstruction = null,
    controlled = null, tracers, vitals, detonations} = {}) {
    const E = root.HaloEnvironment, P = root.HaloProjectiles, T = root.HaloTracers, C = root.HaloCombatOverlays, O = root.HaloObjectives;
    const spawnPoints = showSpawnPoints && !cleanFeed;
    const environment = environmentState !== undefined ? environmentState : E?.sample(replay.environment, clock, order, replay.mapVariant, spawnPoints);
    const vehicleFrame = vehicles !== undefined ? vehicles : root.HaloVisibleVehicleTimeline?.sample(clock, order) ?? null;
    const theaterProjectiles = P ? P.sample(replay, clock, order, interpolate, rate) : [];
    const projectiles = showProjectiles ? theaterProjectiles : [];
    const tracerRows = tracers !== undefined ? tracers : showTracers && !cleanFeed && T ? T.sample(replay, clock, order, obstruction, rate) : [];
    const blasts = showBlasts && !cleanFeed && C ? C.blasts(replay, clock, order, rate) : [];
    const rings = C ? C.rings(blasts) : [];
    // objectiveHud: the game's own objective state for the CHUD navpoint producers (slice/preview.js),
    // shipped whatever the Objectives overlay toggle and clean feed say; objective: the world mesh the toggle controls.
    let objective = null, objectiveHud = null;
    if (O && (objectiveState !== undefined || objectiveData)) {
      const state = objectiveState !== undefined ? objectiveState : O.sample(objectiveData, clock, order, replay, samplingOptions ?? {order, rate, interpolate});
      objectiveHud = state ?? null;
      if (showHill && !cleanFeed) objective = O.mesh(state, replay.viewBounds);
    }
    const vitalsShown = showVitals && playerInfo;
    const vitalRows = vitals !== undefined ? vitals : vitalsShown && C ? (controlled ?? []).map(unit => ({trackId: unit.track.id, position: unit.position, value: C.vitality(unit.track, clock, order)})) : [];
    return {environment, vehicles: vehicleFrame, projectiles, theaterProjectiles, detonations: detonations ?? replay.detonations ?? [], tracers: tracerRows, blasts, rings, objective, objectiveHud, vitals: vitalRows,
      showVitals: vitalsShown, showProjectiles, showTracers: showTracers && !cleanFeed, showBlasts: showBlasts && !cleanFeed, showRanges: showRanges && !cleanFeed, showSpawnPoints: spawnPoints,
      // Echoed like the flags above: the page forwards these returned flags as the 3D frame's controls.
      showHill: !!showHill};
  }
  root.HaloReplayOverlaySampling = {sample};
})(window);
