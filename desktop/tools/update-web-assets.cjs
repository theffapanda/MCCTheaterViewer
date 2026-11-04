'use strict';

// Update the reviewed web sources in the build-pinned ZIP without recompressing
// extracted game assets. All other compressed records retain their identity.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {openArchive} = require('./asset-archive.cjs');
const {patchWorkerAppearance} = require('./worker-appearance-patch.cjs');
const {patchWorkerInfiniteAmmo} = require('./worker-infinite-ammo-patch.cjs');
const {patchWorkerRoundTimeLimit} = require('./worker-round-time-limit-patch.cjs');
const {patchWorkerGroundWeapons} = require('./worker-ground-weapons-patch.cjs');
const {patchWorkerVehicles} = require('./worker-vehicles-patch.cjs');
const {patchWorkerCorpseSpin} = require('./worker-corpse-spin-patch.cjs');
const {patchWorkerWeaponSlotState} = require('./worker-weapon-slot-state-patch.cjs');
const {patchWorkerScoreboard} = require('./worker-scoreboard-patch.cjs');
const {patchWorkerNativeDevices} = require('./worker-native-devices-patch.cjs');
const {patchWorkerGameOptions} = require('./worker-game-options-patch.cjs');
const {patchWorkerBlastProfiles} = require('./worker-blast-profiles-patch.cjs');
const {patchWorkerNativeFilm} = require('./worker-native-film-patch.cjs');
const {patchWorkerSceneryLighting} = require('./worker-scenery-lighting-patch.cjs');
const {patchThreeSidePrograms} = require('./patch-three-side-programs.cjs');
const {patchThreeObjectBlocks} = require('./patch-three-object-blocks.cjs');
const {hudAudioAssetNames} = require('./hud-audio-assets.cjs');
const {retiredWebAssets: retiredNames} = require('./retired-web-assets.cjs');

// --generated <dir> works on another assets.zip and assets-manifest.json pair, such as a scratch copy.
// --hud-audio updates the shared HUD/audio source catalog and its dependencies.
// --retire-only removes retired entries without publishing working-tree edits.
const argv = process.argv.slice(2), generatedOption = argv.indexOf('--generated');
if (generatedOption >= 0 && !argv[generatedOption + 1]) throw Error('--generated needs a folder');
const root = generatedOption >= 0 ? path.resolve(argv.splice(generatedOption, 2)[1]) : path.resolve(__dirname, '../generated');
const webOption=argv.indexOf('--web-root');
if(webOption>=0&&!argv[webOption+1])throw Error('--web-root needs a folder');
const webRoot=path.resolve(__dirname,'../web');
const webInputRoot=webOption>=0?path.resolve(argv.splice(webOption,2)[1]):webRoot;
const retireOption = argv.indexOf('--retire-only'), retireOnly = retireOption >= 0;
if (retireOnly) argv.splice(retireOption, 1);
if (retireOnly && (argv.length || webOption >= 0)) throw Error('--retire-only cannot be combined with asset updates or --web-root');
const archivePath = path.join(root, 'assets.zip');
const manifestPath = path.join(root, 'assets-manifest.json');
const manifestSource = fs.readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestSource);
const archive = openArchive(archivePath);
// The native-world exporter runs beside the packaged TagTool in extractor/.
// Build it first: dotnet build desktop/native-world-exporter -c Release
const exporterBuild = path.resolve(__dirname, '../native-world-exporter/bin/Release/net9.0-windows');
const exporterNames = ['NativeWorldExporter.dll', 'NativeWorldExporter.runtimeconfig.json', 'NativeWorldExporter.deps.json'].map(name => 'extractor/' + name);
// Opt-in: the physics helper is rebuilt and validated independently of web edits.
const physicsBuild = path.resolve(__dirname, '../native-physics/bin/Release/net9.0-windows');
const physicsNames = ['NativePhysics.dll', 'NativePhysics.exe', 'NativePhysics.runtimeconfig.json', 'NativePhysics.deps.json'].map(name => 'native-physics/' + name);
const names = [
  'event-timeline.js',
  'slice/playback-grounding.js', 'slice/assets/player-grounding.json',
  'slice/body-pose-history.js',
  ...hudAudioAssetNames(webRoot),
  'slice/shared-firing-inputs.js',
  'slice/retained-traversal.js',
  'slice/native-material-functions.js',
  'slice/assault-rifle-compass.js', 'slice/assets/assault-rifle-compass.json',
  ...Array.from({length:8},(_,i)=>`slice/assets/assault-rifle-compass-${i}.png`),
  'slice/player-timeline.js',
  'slice/targeting.js',
  'slice/recorded-motion.js', 'environment.js', 'library.js',
  'audio/footstep-animations.json',
  'slice/assets/spike-rifle-animations.json',
  'map-artwork.js', 'launcher.js',
  ...fs.readdirSync(path.join(webRoot, 'map-artwork')).filter(name => /^[A-Z0-9_]+\.png$/.test(name)).map(name => 'map-artwork/' + name),
  'desktop-optimization.js',
  'notifications.js',
  'objectives.js', 'slice/objective-assets.js', 'slice/death-camera.js', 'slice/death-camera-target.js', 'slice/native-observer-collision.js', 'slice/observer-nameplate.js', 'slice/native-weapon-heat-state.js', 'slice/recorder-fire-simulation.js', 'slice/native-particle-functions.js', 'slice/lens-flares.js',
  'slice/equipment-particles.js', 'slice/native-surface-effects.js', 'slice/native-decals.js', 'slice/native-map-shot-hits.js', 'slice/native-device-motion.js','slice/native-device-effects.js', 'slice/first-person-foreground-pass.js', 'slice/native-first-person-partition.mjs', 'slice/native-first-person-body.js', 'slice/assets/first-person-body-index.json', 'slice/assets/first-person-body-spartan.json', 'slice/assets/first-person-body-elite.json', 'slice/native-depth-surface.mjs', 'slice/native-machine-scene.js',
  'slice/player-emblems.js', 'slice/mcc-emblems.js', 'slice/assets/emblems-index.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^emblems-[a-f0-9]{64}\.png$/.test(name)).map(name=>'slice/assets/'+name),
  'halo3-instance-surface.js', 'halo3-playback-probes.js',
  'slice/support-weapon-camera.js',
  'projectiles.js', 'slice/projectile-detonations.js', 'slice/support-animations.js', 'animated/support-weapon-routes.json',
  'slice/assets/projectile-detonations-index.json', 'slice/assets/support-animations-index.json',
  'slice/assets/machinegun-turret-animations.json', 'slice/assets/plasma-cannon-animations.json', 'slice/assets/flamethrower-animations.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^support-animations-[a-f0-9]{12}\.json$/.test(name)).map(name=>'slice/assets/'+name),
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^projectile-detonations-[a-f0-9]{12}$/.test(name)).flatMap(dir=>fs.readdirSync(path.join(webRoot,'slice/assets',dir)).filter(name=>name==='effects.json'||/^effect-\d+-\d+\.png$/.test(name)).map(name=>'slice/assets/'+dir+'/'+name)),
  'renderer.js', 'bean-fun.js', 'slice/player-capsule.js', 'slice/rendered-camera.mjs', 'dolly-camera.js', 'dolly-camera.css', 'presentation.js',
  'slice/missile-pod-effects.js','slice/assets/missile-pod-effects-index.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^missile-pod-fx-[a-f0-9]{12}$/.test(name)).flatMap(dir=>fs.readdirSync(path.join(webRoot,'slice/assets',dir)).filter(name=>/^(effects\.json|effect-\d+-\d+\.png)$/.test(name)).map(name=>'slice/assets/'+dir+'/'+name)),
  'halo3-player-navpoints.js', 'halo3-objective-navpoints.js', 'player-navpoint-font.js', 'player-navpoint-projection.js', 'player-navpoint-renderer.js', 'slice/player-name-targeting.mjs', 'slice/animated-bounds.js',
  'decoder-worker.js',
  'native-scoreboard.js', 'native-scoreboard-font.js', 'slice/native-scoreboard-screen.js', 'slice/assets/native-scoreboard-screen.json',
  'slice/recorded-scoreboard-emblems.js', 'slice/assets/recorded-scoreboard-emblems.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^scoreboard-[a-z0-9_]+-[a-f0-9]{16}\.png$/.test(name)).map(name=>'slice/assets/'+name),
  'vehicles.js', 'vehicle-playback.js', 'slice/vehicles.js', 'slice/vehicle-deformation.js',
  'slice/assets/vehicle-presentation.json',
  // Native third-person vehicle camera (build-vehicle-camera-assets.cjs output).
  'vehicle-camera.js', 'slice/assets/vehicle-cameras.json',
  // Native vehicle overlays: wheels, steering, suspension (build-vehicle-motion-assets.cjs output).
  'vehicle-motion.js', 'slice/assets/vehicle-motion.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^vehicle-hud-[a-f0-9]{64}\.png$/.test(name)).map(name=>'slice/assets/'+name),
  'home.html', 'home.css', 'home.js', 'map-names.js', 'index.html', 'ui-look.js', 'ui-modern.css', 'toolbar-option-one.css', 'toolbar-option-one.js', 'app.js', 'playback-transport.mjs', 'native-kill-feed.js', 'native-hud-data.js', 'medal-hud.js', 'ground-weapons.js', 'analysis-overlays.js', 'analysis-overlays.css', 'match-analysis-data.js', 'match-analysis.js', 'match-analysis.css','scoreboard.js', 'halo3-postprocess.js', 'halo3-playback-probes.js', 'halo3-spatial.js', 'local-scene.js', 'local-visuals.js', 'surface-texture-prototype.js', 'sentinel-input-state.js',
  'slice/replay-overlays.js', 'slice/ground-weapons.js', 'slice/native-shot-effects.js', 'slice/contrail-shot-cadence.js', 'slice/native-projectile-origin.js','slice/native-beam-effects.js', 'slice/recorded-beam-state.js', 'slice/native-contrail-geometry.js', 'slice/map-raycast.js', 'slice/map-collision.js', 'slice/environment.js', 'slice/environment-collision.js', 'slice/preview.js', 'slice/prototype-character-resources.js', 'slice/frame-pixel-beacon.mjs', 'slice/sentinel-foreground-material-plan.mjs', 'slice/sentinel-foreground-materials.js', 'slice/elite-source-albedo.js', 'slice/equipment-hud.js', 'slice/weapon-viewfinder.js', 'slice/assets/native-model-tangents.json', 'slice/draw-phase-timings.js', 'slice/native-world-pass.js', 'slice/prototype-readiness.js', 'slice/scene-radiance.js', 'slice/native-particle-depth.js', 'slice/particle-batches.js', 'slice/first-person-fov.mjs', 'slice/first-person-eye.mjs', 'slice/native-look-down-shift.mjs', 'slice/assets/biped-camera.json', 'slice/playback-airborne.js', 'slice/elite-body-pose.js', 'slice/elite-map-source.js', 'slice/elite-variant-map-source.js', 'slice/campaign-elite-map-source.js', 'slice/campaign-chief-map-source.js', 'slice/armor.js', 'slice/armor-mesh-selection.js', 'slice/native-object-lighting.js', 'slice/lighting-coverage.js', 'slice/native-object-functions.js', 'slice/assets/native-periodic-functions.json', 'slice/native-shadow-casters.js', 'halo3-shadow-caster-pass.js', 'halo3-shadow-volume-pass.js', 'halo3-shadow-receiver-pass.js', 'slice/native-material-resources.js', 'slice/native-texture-dds.js', 'slice/authored-lighting-playback.js', 'slice/native-dynamic-lights.js', 'slice/viewer-exposure-state.js', 'slice/local-world.js', 'slice/effect-preparation.js',
  'slice/motion-blur-history.mjs', 'slice/chud-simple.mjs', 'slice/score-meter.js', 'slice/assets/native-scoreboard.json', 'slice/hud.js', 'slice/scope-hud.js', 'slice/assets/hud-layout.json', 'slice/assets/hud-shield_flash_bleed-native.png', 'slice/assets/hud-shield_meter-native.png', 'slice/assets/hud-energy_borders-native.png', 'slice/assets/hud-spartan_outerring-mask.png', 'slice/assets/hud-spartan_laser_reticule-mask.png',
  'slice/assets/hud-top_edge-native.png', 'slice/assets/hud-top_middle-native.png', 'slice/assets/hud-bottom_edge-native.png', 'slice/assets/hud-bottom_middle-native.png', 'slice/assets/hud-energy_meter_left-mask.png',
  'slice/assets/hud-species.json', 'slice/assets/hud-elite_corner-native.png', 'slice/assets/hud-elite_middle-native.png', 'slice/assets/hud-elite_shield_meter-native.png', 'slice/assets/hud-elite_shield_border-native.png', 'slice/assets/hud-elite_shield_flash_bleed-native.png',
  'slice/assets/hud-motion_tracker-native.png', 'slice/assets/hud-motion_tracker_meters-native.png', 'slice/motion-sensor.mjs', 'slice/assets/hud-sensor_blips-native.png',
  'slice/assets/multiplayer-intro.json', 'slice/assets/hud-help-native.png', 'slice/assets/hud-help_cap_left-native.png', 'slice/assets/hud-help_cap_right-native.png',
  'slice/assets/hud-objective_help-native.png', 'slice/assets/hud-objective_help_cap_left-native.png', 'slice/assets/hud-objective_help_cap_right-native.png', 'slice/assets/hud-gametypes-native.png',
  'slice/assets/hud-offense-native.png', 'slice/assets/hud-defense-native.png', 'slice/assets/hud-divider-native.png',
  'slice/animations.js', 'slice/native-first-person-motion.js', 'slice/native-crosshair-state.js', 'slice/native-body-evaluator.js', 'slice/actor-animation-clock.js', 'slice/ragdoll.js', 'slice/native-corpse-replay.js', 'slice/corpse-ragdoll-gate.js', 'slice/assets/native-death-animations.json', 'slice/assets/death-ping-damage-effects.json', 'slice/vehicle-seats.js', 'slice/vehicle-grip-diagnostic.mjs', 'slice/native-route-availability.js', 'slice/shield-state.js', 'slice/damage-impact-point.js', 'slice/shield-damage-events.js', 'slice/shield-collapse.js', 'slice/grenade-effects.js', 'slice/native-particle-spawn.js', 'slice/particle-displacement.js', 'slice/native-particle-material.js', 'slice/assets/shield-collapse-index.json', 'slice/assets/shield-collapse-92d261eba365.json',
  'slice/assets/vehicle-seats-index.json',
  'slice/equipment-scene.js', 'slice/equipment-state.js', 'slice/equipment-presentation.js', 'slice/area-screen-effects.js', 'slice/screen-effect-sources.js','slice/object-screen-effects.js','slice/assets/equipment-presentation-index.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^equipment-presentation-[a-f0-9]{12}\.json$/.test(name)).map(name=>'slice/assets/'+name),
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^vehicle-seats-[a-f0-9]{64}\.json$/.test(name)).map(name=>'slice/assets/'+name),
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^vehicle-seats-elite-[a-f0-9]{64}\.json$/.test(name)).map(name=>'slice/assets/'+name),
  'slice/assets/shield-collapse-energy-pulse.png', 'slice/assets/shield-collapse-energy-pulse-gold.png', 'slice/assets/shield-collapse-energy-pulse-blue.png', 'slice/assets/shield-collapse-ring-geometry.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^shield-collapse-[a-f0-9]{12}\.json$/.test(name)&&name!=='shield-collapse-92d261eba365.json').map(name=>'slice/assets/'+name),
  'slice/native-shields.js', 'slice/shield-assets-state.js', 'slice/native-shot-hits.js', 'slice/native-object-hits.js', 'slice/native-object-hit-scene.js', 'slice/native-footsteps.js', 'slice/native-footstep-scene.js', 'slice/assets/biped-collision.json', 'slice/damage-response.js', 'slice/assets/player-effect-tables.json', 'slice/directional-damage-arrows.js', 'slice/assets/directional-damage.json', 'slice/assets/hud-directional_arrow-native.png', 'slice/directional-damage-blobs.js', 'slice/native-impact-effects.js', 'slice/native-impact-scene.js', 'slice/native-firing-effects.js', 'slice/native-firing-scene.js', 'slice/native-device-machines.js', 'slice/armor-spartan-map-source.js', 'halo3-simple-lights.js', 'halo3-decorators.js', 'halo3-patchy-fog.js','slice/native-body-mode.js', 'slice/assets/native-crouch-locomotion.json', 'slice/native-film-accessors.js', 'slice/native-accepted-state.js', 'slice/native-object-update-order.js', 'slice/native-weapon-reload-requests.js', 'slice/native-weapon-magazine-state.js', 'slice/native-film-definitions.js', 'slice/native-film-executor.js', 'slice/native-film-state.js', 'slice/native-graph-transition.js', 'slice/native-channel-revalidate.js','slice/weapon-marker-world.js', 'halo3-projected-shadows.js', 'halo3-shadow-jobs.js', 'halo3-object-lighting.js', 'slice/lighting-minimum.js', 'slice/assets/elite-crouch-poses.json', 'slice/assets/elite-physics.json', 'slice/assets/elite-death-animations.json', 'slice/assets/biped-dead-spheres.json', 'player-navpoint-icon-data.js', 'medal-timeline.js', 'slice/assets/directional-damage-blob.json', 'slice/assets/hud-chud_microtexture-native.png', 'slice/assets/hud-chud__elite_microtexture-native.png', 'hud-projection.js','slice/native-camo.js', 'slice/assets/shield-index.json', 'slice/assets/shield-assets-icebox.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^shield-assets-.*\.json$/.test(name)&&name!=='shield-assets-icebox.json').map(name=>'slice/assets/'+name),
  'slice/assets/shield-noise-9320.png', 'slice/assets/shield-noise-9321.png', 'slice/assets/armor-customization-index.json', 'slice/assets/armor-armory.json', 'slice/assets/armor-cyberdyne.json', 'slice/assets/armor-mesh-index.json', 'slice/assets/armor-armory-gear.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^armor-mp-[A-Za-z0-9_]+\.json$/.test(name)).map(name=>'slice/assets/'+name),
  'slice/assets/elite-model-index.json', 'slice/assets/elite-turret-index.json', 'slice/assets/elite-icebox-turret-poses.json', 'slice/assets/elite-cyberdyne-base.json', 'slice/assets/elite-cyberdyne-poses.json', 'slice/assets/elite-cyberdyne-variants.json', 'slice/assets/elite-mp-observed-variants.json',
  'slice/assets/elite-campaign-model-index.json', 'slice/assets/elite-campaign-base.json', 'slice/assets/elite-campaign-poses.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^elite-campaign-bitmap-\d+\.png$/.test(name)).map(name=>'slice/assets/'+name),
  'slice/assets/chief-campaign-model-index.json', 'slice/assets/chief-campaign-base.json',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^chief-campaign-bitmap-\d+\.png$/.test(name)).map(name=>'slice/assets/'+name),
  'slice/assets/armor-icebox.json', 'slice/assets/elite-icebox-base.json', 'slice/assets/elite-icebox-poses.json', 'slice/assets/elite-icebox-variants.json',
  'slice/assets/elite-icebox-bitmap-16.png', 'slice/assets/elite-icebox-bitmap-17.png', 'slice/assets/elite-icebox-bitmap-51.png',
  'slice/assets/elite-icebox-bitmap-9661.png', 'slice/assets/elite-icebox-bitmap-9662.png', 'slice/assets/elite-icebox-bitmap-9663.png', 'slice/assets/elite-icebox-bitmap-9668.png',
  'slice/assets/elite-icebox-bitmap-9711.png', 'slice/assets/elite-icebox-bitmap-9712.png', 'slice/assets/elite-icebox-bitmap-9713.png',
  'slice/assets/elite-icebox-bitmap-9756.png', 'slice/assets/elite-icebox-bitmap-9766.png', 'slice/assets/elite-icebox-bitmap-9771.png', 'slice/assets/elite-icebox-bitmap-9773.png',
  'slice/assets/elite-icebox-bitmap-9774.png', 'slice/assets/elite-icebox-bitmap-9775.png', 'slice/assets/elite-icebox-bitmap-9788.png', 'slice/assets/elite-icebox-bitmap-9790.png',
  'slice/assets/elite-icebox-bitmap-9792.png', 'slice/assets/elite-icebox-bitmap-9793.png',
  'slice/assets/elite-cyberdyne-bitmap-16.png', 'slice/assets/elite-cyberdyne-bitmap-9106.png', 'slice/assets/elite-cyberdyne-bitmap-9108.png',
  'slice/assets/elite-cyberdyne-bitmap-9156.png', 'slice/assets/elite-cyberdyne-bitmap-9158.png', 'slice/assets/elite-cyberdyne-bitmap-9211.png',
  'slice/assets/elite-cyberdyne-bitmap-9216.png', 'slice/assets/elite-cyberdyne-bitmap-9233.png', 'slice/assets/elite-cyberdyne-bitmap-9235.png',
  'slice/assets/elite-cyberdyne-bitmap-9237.png', 'slice/assets/elite-cyberdyne-bitmap-9238.png',
  'slice/assets/elite-cyberdyne-bitmap-9107.png', 'slice/assets/elite-cyberdyne-bitmap-9113.png', 'slice/assets/elite-cyberdyne-bitmap-9206.png',
  'slice/assets/elite-cyberdyne-bitmap-9207.png', 'slice/assets/elite-cyberdyne-bitmap-9208.png', 'slice/assets/elite-cyberdyne-bitmap-9209.png',
  'slice/assets/elite-cyberdyne-bitmap-9218.png', 'slice/assets/elite-cyberdyne-bitmap-9219.png', 'slice/assets/elite-cyberdyne-bitmap-9220.png',
  'slice/assets/elite-cyberdyne-bitmap-9223.png', 'slice/assets/elite-cyberdyne-bitmap-9224.png', 'slice/assets/elite-cyberdyne-bitmap-9225.png',
  'slice/assets/elite-cyberdyne-bitmap-9226.png', 'weapon-actions.js', 'replay-audio.js', 'recorded-footstep-audio.mjs', 'recorded-vehicle-ground-audio.mjs', 'audio/vehicle-ground-index.json',
  // build-game-start-announcer.cjs output: library index, patched scenes, new sample.
  ...(fs.existsSync(path.join(webRoot,'audio'))?fs.readdirSync(path.join(webRoot,'audio')).filter(name=>name==='index.json'||/^map-[a-f0-9]{64}\.json$/.test(name)||/^sample-[a-f0-9]{12}-[a-f0-9]{1,8}\.ogg$/.test(name)).map(name=>'audio/'+name):[]),
  'interactions.js', 'game-mode-state.js', 'slice/assault-arming-meter.js', 'slice/assets/assault-arming-meter.json', 'slice/assets/hud-arming_meter-native.png', 'spartan-laser-state.js', 'plasma-pistol-state.js', 'animated-beta.js', 'corpse-ahead.mjs',
  'state.js', 'spawn-influence.js', 'spawn-prediction.js',
  'animated/weapons.json', 'animated/action-metadata.json', 'animated/map-weapons.json', 'slice/assets/missile-pod-animations.json', 'slice/local-projectiles.js',
  'slice/projectile-light-volumes.js', 'slice/assets/projectile-light-volumes-index.json',
  'slice/native-dual-wield.js', 'slice/native-dual-hand-actions.js', 'slice/native-graph-entry.mjs', 'slice/assets/native-dual-locomotion.json',
  // Carried (stowed) slot timeline; its slots carry the weapon age for the stowed item imports.
  'slice/carried-slots.mjs',
  'slice/elite-body-actions.js', 'slice/assets/elite-body-actions.json', 'slice/native-locomotion.js', 'slice/native-channel-time.js',
  ...fs.readdirSync(path.join(webRoot,'slice/assets')).filter(name=>/^projectile-light-volumes-[a-f0-9]{12}\.json$/.test(name)||/^light-volume-[a-f0-9]{16}\.png$/.test(name)).map(name=>'slice/assets/'+name),
  'slice/native-captured-poses.js', 'slice/ammo.js',
  // Recorded damage_section_response particles (crate, vehicle and equipment explosions).
  'slice/object-response-effects.js', 'slice/native-object-response-scene.js',
  // Weapon object-attachment effects (energy sword blade particles and ignition burst).
  'slice/native-attachment-effects.js',
  // Native body facing and standing turn-in-place clips (build-turn-locomotion.cjs).
  'slice/native-facing.js', 'slice/assets/native-turn-locomotion.json',
  // Workstream C (now a loose, edited copy) and E (static imports of hud.js, damage-response.js, native-scoreboard-screen.js).
  'halo3-shadow-casters.js', 'slice/chud-pass.js',
  'maps.html', 'maps.css',
  ...exporterNames
];
// Retired 2026-10-30 with film recording: the viewer neither records films nor plays native recordings;
// the recorder and its playback live in the separate MCC Theater Capture project. Every run drops these
// names from assets.zip and assets-manifest.json. A run that finds one writes the archive anew from the
// kept records (compressed bytes unchanged), which also leaves out superseded padding records, so no copy
// stays in the EXE. Never list a retired name above.
const missilePodSources=new Set(['slice/support-weapon-camera.js','animated/weapons.json','animated/action-metadata.json','animated/map-weapons.json','slice/assets/missile-pod-animations.json','slice/assets/elite-turret-index.json','slice/assets/elite-icebox-turret-poses.json','slice/elite-body-pose.js','slice/assets/hud-layout.json','slice/animations.js','slice/preview.js','slice/hud.js','slice/local-projectiles.js','slice/missile-pod-effects.js','slice/replay-overlays.js','slice/assets/missile-pod-effects-index.json']);
const requested = [...new Set(argv.flatMap(name=>name==='--hud-audio'?hudAudioAssetNames(webRoot):name==='--native-physics'?physicsNames:name==='--missile-pod'?names.filter(n=>missilePodSources.has(n)||n.startsWith('slice/assets/missile-pod-fx-')):[name]))];
const catalogName = 'extractor/object-material-catalog.json';
const reviewed = name => names.includes(name) || physicsNames.includes(name) || name === catalogName || name === 'slice/three.module.js';
if (requested.some(name => !reviewed(name))) throw Error('Unknown reviewed asset: ' + requested.find(name => !reviewed(name)));
const updates = new Map((retireOnly ? [] : requested.length ? requested : names).map(name => [name, name==='decoder-worker.js'
  ? Buffer.from(patchWorkerSceneryLighting(patchWorkerNativeFilm(patchWorkerBlastProfiles(patchWorkerGameOptions(patchWorkerScoreboard(patchWorkerWeaponSlotState(patchWorkerCorpseSpin(patchWorkerVehicles(patchWorkerGroundWeapons(patchWorkerRoundTimeLimit(patchWorkerInfiniteAmmo(patchWorkerAppearance(patchWorkerNativeDevices((fs.existsSync(path.join(webRoot, name)) ? fs.readFileSync(path.join(webRoot, name)) : archive.read(name)).toString('utf8')))))))))))))))
  : name === 'slice/three.module.js' ? Buffer.from(patchThreeObjectBlocks(patchThreeSidePrograms(archive.read(name).toString('utf8'))))
  : name === catalogName ? fs.readFileSync(path.join(__dirname, 'armor-object-material-catalog.json'))
  : exporterNames.includes(name) ? fs.readFileSync(path.join(exporterBuild, path.basename(name)))
  : physicsNames.includes(name) ? fs.readFileSync(path.join(physicsBuild, path.basename(name)))
  : fs.readFileSync(path.join(webInputRoot, name))]));
if (!retireOnly && !requested.length) updates.set('extractor/object-material-catalog.json', fs.readFileSync(path.join(__dirname, 'armor-object-material-catalog.json')));
if (!retireOnly && !requested.length) updates.set('slice/three.module.js',Buffer.from(patchThreeObjectBlocks(patchThreeSidePrograms(archive.read('slice/three.module.js').toString('utf8')))));
// Physical entries to drop: the retired names, and any stored copy that only retired rows use.
const storedAs = new Map(manifest.files.filter(file => !retiredNames.includes(file.name)).map(file => [file.name, file.archivePath ?? file.name]));
const keptStored = new Set(storedAs.values());
for (const name of retiredNames) if (keptStored.has(name)) throw Error('Retired asset is the stored copy of a kept asset: ' + name);
const dropped = new Set([...retiredNames, ...manifest.files.filter(file => retiredNames.includes(file.name)).map(file => file.archivePath ?? file.name)].filter(name => !keptStored.has(name)));
for (const name of updates.keys()) if (dropped.has(name)) throw Error('Reviewed asset is retired: ' + name);
const retiring = manifest.files.some(file => retiredNames.includes(file.name)) || [...dropped].some(name => archive.entries.has(name));
let changed = retiring;
try {
  // A page or module that still loads a retired name would fail in the viewer; package its edited copy in the same run.
  if (retiring) for (const name of new Set([...storedAs.keys(), ...updates.keys()])) if (/\.(m?js|html)$/.test(name)) {
    for (const [, reference] of (updates.get(name) ?? archive.read(storedAs.get(name))).toString('utf8').matchAll(/['"]([^'"\s]+\.m?js)['"]/g)) {
      const target = path.posix.normalize(reference.startsWith('/') ? reference.slice(1) : path.posix.join(path.posix.dirname(name), reference));
      if (dropped.has(target)) throw Error(`${name} still loads retired ${target}; package its edited copy in the same run`);
    }
  }
  for (const [name, bytes] of updates) {
    if (!archive.entries.has(name) || !archive.read(name).equals(bytes)) changed = true;
  }
} finally { archive.close(); }
if (!changed) {
  console.log('Reviewed web assets already match the archive.');
  process.exit(0);
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

// Each central-directory entry can point to a new local record. Old local
// records become harmless padding; every other compressed asset stays intact.
const sourceFd = fs.openSync(archivePath, 'r');
const archiveBytes = fs.fstatSync(sourceFd).size;
const tail = Buffer.alloc(22);
fs.readSync(sourceFd, tail, 0, 22, archiveBytes - 22);
if (tail.readUInt32LE(0) !== 0x06054b50 || tail.readUInt16LE(20) !== 0) throw Error('Expected a standard ZIP with no comment');
const directoryBytes = tail.readUInt32LE(12);
const directoryOffset = tail.readUInt32LE(16);
if (directoryOffset + directoryBytes !== archiveBytes - 22) throw Error('Unexpected ZIP directory layout');
const directory = Buffer.alloc(directoryBytes);
fs.readSync(sourceFd, directory, 0, directoryBytes, directoryOffset);
fs.closeSync(sourceFd);

const temporaryArchive = archivePath + '.web.tmp';
const temporaryManifest = manifestPath + '.web.tmp';
const backupArchive = archivePath + '.web.bak';
if (fs.existsSync(temporaryArchive) || fs.existsSync(temporaryManifest) || fs.existsSync(backupArchive)) throw Error('An unfinished archive update exists');
let output, source;
try {
  // A retiring run writes a new file from the kept records; any other run appends to a copy.
  if (retiring) { output = fs.openSync(temporaryArchive, 'wx'); source = fs.openSync(archivePath, 'r'); }
  else { fs.copyFileSync(archivePath, temporaryArchive); output = fs.openSync(temporaryArchive, 'r+'); fs.ftruncateSync(output, directoryOffset); }
  let offset = retiring ? 0 : directoryOffset;
  let count = 0, parsed = 0, retired = 0;
  const records = [];
  const archivedNames = new Set();
  const buffer = Buffer.alloc(4 * 1024 * 1024);
  for (let p = 0; p < directory.length;) {
    if (directory.readUInt32LE(p) !== 0x02014b50) throw Error('Invalid ZIP central directory');
    const nameBytes = directory.readUInt16LE(p + 28);
    const length = 46 + nameBytes + directory.readUInt16LE(p + 30) + directory.readUInt16LE(p + 32);
    const record = Buffer.from(directory.subarray(p, p + length));
    const name = record.toString('utf8', 46, 46 + nameBytes);
    p += length; parsed++;
    if (dropped.has(name)) { retired++; continue; }
    archivedNames.add(name);
    const bytes = updates.get(name);
    if (bytes) {
      const packed = zlib.deflateRawSync(bytes);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(8, 8);
      local.writeUInt32LE(crc32(bytes), 14);
      local.writeUInt32LE(packed.length, 18);
      local.writeUInt32LE(bytes.length, 22);
      local.writeUInt16LE(nameBytes, 26);
      fs.writeSync(output, local, 0, local.length, offset); offset += local.length;
      fs.writeSync(output, record.subarray(46, 46 + nameBytes), 0, nameBytes, offset); offset += nameBytes;
      fs.writeSync(output, packed, 0, packed.length, offset); offset += packed.length;
      record.writeUInt16LE(0, 8);
      record.writeUInt16LE(8, 10);
      record.writeUInt32LE(local.readUInt32LE(14), 16);
      record.writeUInt32LE(packed.length, 20);
      record.writeUInt32LE(bytes.length, 24);
      record.writeUInt32LE(offset - packed.length - nameBytes - local.length, 42);
      count++;
    } else if (retiring) {
      // Copy the local record byte for byte; only its directory offset moves.
      const from = record.readUInt32LE(42), header = Buffer.alloc(30);
      if (fs.readSync(source, header, 0, 30, from) !== 30 || header.readUInt32LE(0) !== 0x04034b50 || (record.readUInt16LE(8) & 8)) throw Error('Unsupported ZIP record: ' + name);
      const size = 30 + header.readUInt16LE(26) + header.readUInt16LE(28) + record.readUInt32LE(20);
      record.writeUInt32LE(offset, 42);
      for (let copied = 0; copied < size;) {
        const n = fs.readSync(source, buffer, 0, Math.min(buffer.length, size - copied), from + copied);
        if (!n) throw Error('Truncated ZIP record: ' + name);
        fs.writeSync(output, buffer, 0, n, offset); offset += n; copied += n;
      }
    }
    records.push(record);
  }
  if (parsed !== tail.readUInt16LE(10)) throw Error('Invalid ZIP entry count');
  if (source !== undefined) { fs.closeSync(source); source = undefined; }
  for (const [name, bytes] of updates) if (!archivedNames.has(name)) {
    const encoded = Buffer.from(name, 'utf8'), packed = zlib.deflateRawSync(bytes);
    if (encoded.length > 65535) throw Error('ZIP asset name too long: ' + name);
    const local = Buffer.alloc(30), record = Buffer.alloc(46 + encoded.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(encoded.length, 26);
    const start = offset;
    fs.writeSync(output, local, 0, local.length, offset); offset += local.length;
    fs.writeSync(output, encoded, 0, encoded.length, offset); offset += encoded.length;
    fs.writeSync(output, packed, 0, packed.length, offset); offset += packed.length;
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(8, 10);
    record.writeUInt32LE(local.readUInt32LE(14), 16);
    record.writeUInt32LE(packed.length, 20);
    record.writeUInt32LE(bytes.length, 24);
    record.writeUInt16LE(encoded.length, 28);
    record.writeUInt32LE(start, 42);
    encoded.copy(record, 46);
    records.push(record); count++;
  }
  if (count !== updates.size || records.length > 65535) throw Error('ZIP asset update count mismatch');
  const newDirectoryOffset = offset;
  for (const record of records) { fs.writeSync(output, record, 0, record.length, offset); offset += record.length; }
  const end = Buffer.from(tail);
  end.writeUInt16LE(records.length, 8);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(offset - newDirectoryOffset, 12);
  end.writeUInt32LE(newDirectoryOffset, 16);
  fs.writeSync(output, end, 0, end.length, offset); offset += end.length;
  fs.ftruncateSync(output, offset);
  fs.closeSync(output); output = null;

  const check = openArchive(temporaryArchive);
  try {
    for (const [name, bytes] of updates) if (!check.read(name).equals(bytes)) throw Error('Updated ZIP asset did not round trip: ' + name);
    for (const name of dropped) if (check.entries.has(name)) throw Error('Retired ZIP asset survived: ' + name);
  } finally { check.close(); }
  // Every moved record must start where the new directory points.
  if (retiring) {
    const moved = fs.openSync(temporaryArchive, 'r');
    try {
      for (const record of records) {
        const n = record.readUInt16LE(28), header = Buffer.alloc(30 + n);
        fs.readSync(moved, header, 0, header.length, record.readUInt32LE(42));
        if (header.readUInt32LE(0) !== 0x04034b50 || header.readUInt32LE(14) !== record.readUInt32LE(16) || header.readUInt32LE(18) !== record.readUInt32LE(20) || !header.subarray(30).equals(record.subarray(46, 46 + n))) throw Error('Moved ZIP record is misplaced: ' + record.toString('utf8', 46, 46 + n));
      }
    } finally { fs.closeSync(moved); }
  }
  const rows = manifest.files.length;
  if (retiring) manifest.files = manifest.files.filter(file => !retiredNames.includes(file.name));
  const retiredRows = rows - manifest.files.length;
  for (const entry of manifest.files) if (updates.has(entry.name)) {
    const bytes = updates.get(entry.name);
    entry.bytes = bytes.length;
    entry.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  }
  const indexed = new Set(manifest.files.map(entry => entry.name));
  for (const [name, bytes] of updates) if (!indexed.has(name)) manifest.files.push({
    name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), archivePath: name
  });
  manifest.archiveBytes = offset;
  const hash = crypto.createHash('sha256');
  const input = fs.openSync(temporaryArchive, 'r');
  try {
    const chunk = Buffer.alloc(4 * 1024 * 1024);
    for (let at = 0; at < offset;) {
      const n = fs.readSync(input, chunk, 0, Math.min(chunk.length, offset - at), at);
      if (!n) throw Error('Truncated updated archive');
      hash.update(chunk.subarray(0, n)); at += n;
    }
  } finally { fs.closeSync(input); }
  manifest.archiveSha256 = hash.digest('hex');
  const eol = manifestSource.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(temporaryManifest, JSON.stringify(manifest, null, 2).replaceAll('\n', eol) + (manifestSource.endsWith('\n') ? eol : ''));
  fs.renameSync(archivePath, backupArchive);
  try {
    fs.renameSync(temporaryArchive, archivePath);
    fs.renameSync(temporaryManifest, manifestPath);
  } catch (error) {
    if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath);
    fs.renameSync(backupArchive, archivePath);
    throw error;
  }
  fs.unlinkSync(backupArchive);
  console.log('Updated reviewed web assets in the packaged UI.');
  if (retiring) console.log(`Retired ${retired} archive entries and ${retiredRows} manifest rows; the archive went from ${archiveBytes} to ${offset} bytes.`);
} catch (error) {
  if (output !== null && output !== undefined) fs.closeSync(output);
  if (source !== undefined) fs.closeSync(source);
  if (fs.existsSync(temporaryArchive)) fs.unlinkSync(temporaryArchive);
  if (fs.existsSync(temporaryManifest)) fs.unlinkSync(temporaryManifest);
  throw error;
}
