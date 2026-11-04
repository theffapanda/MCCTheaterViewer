'use strict';

// Required interaction contracts, not claims that the viewer implements them.
// The audit attaches installed tag occurrences, event IDs, and code evidence.
const families = [];
function family(id, name, evidence, signals, rows) {
  families.push({id, name, evidence, signals, interactions: rows.map(([id, title, contract, priority = 'P1']) => ({id, title, contract, priority, verification: 'native-comparison-required'}))});
}
family('common', 'Inventory, hands, animation and camera', ['animated/weapons.json', 'animated/map-weapons.json', 'weapon-actions.js', 'slice/native-dual-hand-actions.js', 'slice/native-weapon-magazine-state.js'], ['weapon_pickup', 'weapon_put_away', 'weapon_drop', 'weapon_reload', 'weapon_empty_click', 'weapon_fire', 'inventory/ownership'], [
  ['pickup', 'Ground pickup and swap', 'Match object lifetime, inventory slot and map-local tag; play ready, remove the correct ground object and update HUD.'],
  ['ammo-pickup', 'Ammunition pickup', 'Distinguish acquiring a weapon from replenishing compatible ammunition; preserve the held model and magazine state.'],
  ['switch', 'Ready, lower, holster and switch', 'Resolve source graph, species, weapon class/type, variant and interrupted transition; include empty-weapon lowering.'],
  ['drop', 'Voluntary drop, death drop and repickup', 'Transfer the same weapon between hands and world with ammunition/age retained; handle despawn and ownership changes.'],
  ['dual-pickup', 'Enter and leave dual wield', 'Use weapon tag eligibility; left-hand ready/drop, both models, poses, reticles and separate ammo/heat. Needler is not a Halo 3 dual-wield weapon.'],
  ['dual-fire', 'Independent dual fire and reload', 'Resolve each hand and slot, simultaneous fire, per-hand reload interruption and asymmetric weapon pairs.'],
  ['dual-conflicts', 'Dual wield action conflicts', 'Map offhand drop and input gating on melee, grenade, equipment, weapon switch and support pickup from accepted state; do not animate impossible combinations.'],
  ['reload', 'Partial and empty magazine reload', 'Use ammo transfer and chamber markers, cancel windows and weapon-specific empty/partial clips.'],
  ['empty', 'Empty click, depleted battery and aged weapon', 'Resolve accepted dry fire, no ammunition, exhausted energy and any aged model/effect transition independently.'],
  ['fire-loop', 'Single, automatic, burst and multi-barrel fire', 'Match accepted shots to barrel, muzzle, spin/rate changes, casing ejection, recoil, sound starts/loops/tails.'],
  ['zoom', 'Zoom levels, scope and forced unzoom', 'Map magnification/FOV, scope masks and weapon displays; use recorded zoom and interruptions on fire, damage, reload and switching.'],
  ['locomotion', 'Armed locomotion, airborne and landing', 'Use species and class/type for walk/run/back/strafe, crouch, jump, fall, soft/hard landing and turn/aim overlays; apply support restrictions.'],
  ['aim', 'First-person and third-person aim', 'Map body grip, independent weapon animation, aim screens, aim limits, origin markers and stowed-weapon scale.'],
  ['hud-functions', 'Weapon display and model functions', 'Resolve ammo counters, visible rounds/needles, heat, charge, compass, emissive changes and scope viewfinders from native inputs.'],
  ['action-interrupt', 'Action cancellation and seek boundaries', 'Death, switch, stun, seat entry and ownership changes must terminate loops/attachments; reconstruct the same state on seek and reverse seek.'],
]);
family('needler', 'Needler', ['references/installed-weapons/coverage.json', 'slice/assets/native-shot-effects-index.json', 'slice/assets/projectile-particles-index.json', 'slice/assets/grenades.json', 'decoder-worker.js', 'slice/local-projectiles.js', 'slice/screen-effect-sources.js'], ['weapon_fire', 'projectile entity/transform', 'projectile_attached', 'projectile_effect', 'projectile_supercombine_request', 'damage_aftermath'], [
  ['needle-launch', 'Needle launch and firing acceleration', 'Visible shard model, correct muzzle marker, changing fire cadence and model needle depletion/refill; muzzle effect alone is insufficient.', 'P0'],
  ['needle-flight', 'Needle flight, steering and trail', 'Render shard orientation plus contrail along recorded tracks; local-owner gaps need a separately verified homing path, not a fabricated straight shot.', 'P0'],
  ['needle-contact', 'Needle material response', 'Resolve eligible target embed versus surface/armor/shield response from projectile material definitions; keep hit sparks and persistent shard distinct.', 'P0'],
  ['needle-embed', 'Embedded needles on moving targets', 'Resolve projectile parent, node/marker and relative transform through motion, death and parent destruction; retain individual shard lifetimes.', 'P0'],
  ['needle-pop', 'Individual delayed needle detonation', 'Map accepted detonation to the single-shard effect, delay, sound, damage and removal; do not treat every shard as a supercombine.', 'P0'],
  ['needle-supercombine', 'Needler supercombine', 'Request event 32 is not proof of an accepted explosion. Resolve accepted event 4 super flag, source projectile, position/parent, super effect, lights, sound and shard cleanup.', 'P0'],
  ['needle-expiry', 'Needle miss, expiry and seek cleanup', 'Handle miss/range expiry and simultaneous embedded shards without stale needles or duplicate explosions after seeking.', 'P0'],
]);
family('support', 'Mounted and carried support weapons', ['references/installed-weapons/coverage.json', 'animated/weapons.json', 'slice/assets/native-weapon-locomotion.json', 'slice/assets/vehicle-seats-index.json', 'slice/vehicle-seats.js', 'slice/support-weapon-camera.js', 'slice/preview.js'], ['unit_enter_vehicle', 'unit_exit_vehicle', 'weapon_pickup', 'weapon_drop', 'weapon_fire', 'vehicle parent/seat', 'inventory/ownership'], [
  ['support-mount', 'Mount machine gun, plasma cannon and Missile Pod', 'Grounded vehi seat -> turret_g enter -> mounted idle; attach both hands and select authored third-person seat camera/HUD.', 'P0'],
  ['support-mounted-aim', 'Mounted traverse, elevation and firing', 'Animate turret yaw/pitch and gunner aim/fire together; barrel/muzzle and camera follow the correct articulated nodes.', 'P0'],
  ['support-dismount', 'Ordinary turret dismount', 'Play exit and detach the rider while leaving the mounted weapon/base intact; restore the prior inventory/camera.', 'P0'],
  ['support-tear-off', 'Turret tear-off transition', 'Select exit_and_detach, including mp/pgt variants; synchronize actor, turret assembly break, sound, base state and created carried weapon.', 'P0'],
  ['support-identity', 'Mounted gun to carried weapon identity', 'Map vehi, integrated weap and carried weap separately; preserve ownership/ammo transition and prevent duplicate mounted/carried renderings.', 'P0'],
  ['support-camera', 'Carried third-person camera', 'Use SupportWeapon/ThirdPersonCamera flags and exact support track/marker/range for machine gun, plasma cannon, Missile Pod and flamethrower.', 'P0'],
  ['support-carry', 'Carried support grip and movement', 'Resolve combat:turret shared and mgt/pgt/mp/ftt-specific clips, aim, fire, turn, airborne and landing for Spartan and Elite.', 'P0'],
  ['support-restrictions', 'Support movement and action restrictions', 'Respect PreventsCrouching, movement penalty and accepted grenade/melee/equipment/switch behavior; do not reuse ordinary rifle actions blindly.'],
  ['support-ammo', 'Mounted versus carried ammunition and heat', 'Use each variant definition and recorded state; distinguish mounted sustained firing from finite carried ammunition and weapon-specific cooling.'],
  ['support-drop', 'Drop, depletion, death and pickup of support', 'Return to the prior camera/inventory; keep the detached object and depleted state; handle a support pickup while dual wielding.', 'P0'],
  ['support-deploy', 'Campaign undeployed turret deployment', 'Track undeployed AI weapon -> DeployedVehicle/DeployedWeapon references and assembly/actor animations; CannotBeUsedByPlayer is an authored distinction.'],
]);
family('flame', 'Flamethrower and persistent fire', ['references/installed-weapons/coverage.json', 'slice/assets/native-shot-effects-index.json', 'slice/assets/projectile-particles-index.json', 'slice/local-projectiles.js'], ['weapon_fire', 'projectile_effect', 'damage_aftermath', 'weapon heat/age'], [
  ['flame-stream', 'Flame stream start, sustain and stop', 'Support-camera ftt pose, emitted flame stream, muzzle heat/distortion, fuel use and loop/tail audio.', 'P0'],
  ['flame-impact', 'Flame contact and persistent burning', 'Map stream impact, flame child projectiles/effects, burning surfaces and target attachments, damage-over-time and expiry; confirm each branch from tags.'],
  ['flame-overheat', 'Flamethrower overheat and recovery', 'Resolve accepted heat gate, stop emission, cooling/vent state and return to usable/depleted support weapon.'],
]);
family('plasma-charge', 'Plasma Pistol charge and EMP', ['references/installed-weapons/coverage.json', 'slice/recorder-fire-simulation.js', 'slice/native-weapon-heat-state.js', 'slice/native-projectile-origin.js'], ['weapon_fire', 'weapon_effect', 'projectile_effect', 'damage_aftermath', 'trigger input', 'vehicle state'], [
  ['plasma-tap', 'Plasma Pistol uncharged bolt', 'Keep normal and charged barrels/projectiles, muzzle effects, sound and impact routes distinct.'],
  ['plasma-charge', 'Charge, hold, cancel and discharge', 'Charging effect/pose/audio, held-charge drain, trigger release, cancellation and recovery must follow accepted state.'],
  ['plasma-homing', 'Charged bolt tracking and shield impact', 'Track the charged projectile and target; distinguish shield collapse from hull/flesh impact and area response.'],
  ['plasma-emp', 'Charged Plasma Pistol vehicle EMP', 'Map accepted hit -> disabled vehicle and electrical effects -> recovery, including driver/passenger effects and engine audio.', 'P0'],
]);
family('laser', 'Spartan Laser', ['references/installed-weapons/coverage.json', 'slice/recorder-fire-simulation.js', 'slice/assets/native-shot-effects-index.json'], ['trigger input', 'weapon_fire', 'weapon_effect', 'projectile_effect'], [
  ['laser-charge', 'Laser aiming trace and charge', 'Map pre-fire targeting trace, charge stages, growing emissive/muzzle cue and charge audio; distinguish from damage beam.'],
  ['laser-cancel', 'Laser charge cancellation', 'Release/switch/interrupt before accepted discharge must stop the charge and avoid inventing a beam or ammo decrement.'],
  ['laser-fire', 'Laser beam, penetration and recovery', 'Accepted discharge with native beam anchors, hit chain, material effects, energy consumption and recovery pose.'],
  ['laser-overloaded', 'Campaign overloaded Laser variant', 'Use the separate spartan_laser_overloaded definition and its own age/ammo behavior; do not silently alias all state to the ordinary Laser.'],
]);
family('heat-beam', 'Heat weapons and continuous beams', ['references/installed-weapons/coverage.json', 'slice/native-weapon-heat-state.js', 'slice/recorder-fire-simulation.js', 'slice/native-firing-scene.js'], ['weapon_fire', 'weapon_effect', 'trigger input', 'accepted heat/age'], [
  ['plasma-rifles', 'Plasma Rifle and Brute Plasma Rifle', 'Per-variant bolt, rate/heat, dual hands, glow and sound; battery depletion is separate from heat.'],
  ['heat-cycle', 'Heat rise, vent, lockout and recovery', 'Map overheating -> overheated -> o_h_exit and held-trigger behavior using accepted heat; estimates cannot certify native overheat.'],
  ['beam-rifle', 'Beam Rifle precision shot and cooling', 'Beam/trail endpoints, scope, material impact, battery drain and rapid-shot overheat.'],
  ['sentinel-beam', 'Sentinel Beam continuous contact', 'Start/sustain/stop, moving endpoint, contact effect, loop/tail audio, battery drain and accepted overheat; do not substitute isolated generic bullets.'],
]);
family('ballistic', 'Ballistic weapon-specific behavior', ['references/installed-weapons/coverage.json', 'weapon-actions.js', 'slice/native-weapon-magazine-state.js', 'slice/assets/native-shot-effects-index.json'], ['weapon_fire', 'weapon_reload', 'weapon_empty_click', 'projectile_impact_effect', 'projectile_object_impact_effect'], [
  ['ar', 'Assault Rifle', 'Automatic burst start/stop, recoil, ejection, ammo display and compass.'],
  ['br', 'Battle Rifle burst', 'Separate trigger request from all accepted rounds in the burst; preserve muzzle/recoil/audio cadence and cancellation gates.'],
  ['magnum', 'Magnum', 'Single shot, slide/reload/empty state, dual-wield eligibility and per-hand HUD.'],
  ['smg', 'SMG', 'Automatic fire, magazine changes and independent dual poses/reloads.'],
  ['mauler', 'Mauler (excavator)', 'Multi-projectile shot, shell effects, recoil and dual-hand handling; internal excavator is the Mauler.'],
  ['shotgun-pellets', 'Shotgun pellet spread and pump', 'Multiple hit responses for one shot plus pump/chamber action at the authored marker.'],
  ['shotgun-reload', 'Shotgun shell-by-shell reload', 'Enter -> repeated shell insertion -> exit, partial reload, interruption to fire and correct chamber state.'],
  ['spiker', 'Spiker', 'Visible spikes, trail/impact and material-dependent embed/deflect behavior; dual hands and spike-shaped melee model.'],
  ['carbine', 'Covenant Carbine', 'Single slug, magazine/casing ejection, scope, emissive state and native impact/penetration behavior.'],
  ['sniper', 'Sniper Rifle', 'Scope levels/viewfinder, tracer, penetration/ricochet material branches, reload and bolt/ejection.'],
  ['mcc-odst-weapons', 'MCC Automag and silenced SMG additions', 'Treat installed H3 map variants explicitly: their own scope, sound, muzzle, magazine and graph routes; do not imply stock 2007 placement.'],
]);
family('explosive', 'Explosive and tracking launchers', ['references/installed-weapons/coverage.json', 'slice/assets/native-shot-effects-index.json', 'slice/local-projectiles.js', 'slice/missile-pod-effects.js'], ['weapon_fire', 'projectile entity/transform', 'projectile_effect', 'projectile_impact_effect', 'damage_aftermath'], [
  ['rocket-launcher', 'Rocket Launcher', 'Alternating tubes, rocket model/trail, impact versus expiry, blast/light/smoke/debris, two-round reload; use the installed tracking definition.'],
  ['brute-shot', 'Brute Shot', 'Grenade flight with gravity, installed material response and detonation; blade melee is a separate action.'],
  ['fuel-rod', 'Fuel Rod Gun (flak cannon)', 'Bolts, arming/bounce/detonation material branches, five-round magazine presentation and reload; resolve exact rules from installed projectile tags.'],
  ['missile-lock', 'Missile Pod target acquisition and lock', 'Acquire/hold/lose target, reticle/audio and target restrictions from tracking definitions; lock state must not be inferred merely from aim.'],
  ['missile-flight', 'Missile Pod guided flight and impact', 'Recorded missile steering, trail/contrail, impact and target hit; current local unguided reconstruction is a fidelity gap.'],
  ['blast-reaction', 'Blast impulse and chain reactions', 'Map radial response to actors, loose weapons, equipment, vehicles and explosive scenery with correct secondary explosions and lifetimes.'],
]);
family('melee', 'Melee, Sword, Hammer and objective weapons', ['references/installed-weapons/coverage.json', 'weapon-actions.js', 'slice/assets/native-weapon-locomotion.json'], ['unit_melee_initiate', 'unit_melee_damage', 'unit_melee_clang', 'damage_aftermath', 'weapon age'], [
  ['melee-hit', 'Ordinary melee windup, hit and recovery', 'Resolve weapon/species strike variants, authored hit frames, lunge movement, misses and damage confirmation.'],
  ['back-melee', 'Rear instant-kill melee', 'Map rear-hit damage/death; Halo 3 does not use later-game cinematic assassination takedowns.'],
  ['sword-draw', 'Sword ignition, stow and empty blade', 'Blade activation/deactivation, hum, energy use and depleted hilt rendering.'],
  ['sword-lunge', 'Sword lunge versus short melee', 'Different input/action paths, target acquisition, attacker movement, contact/miss and energy decrement.'],
  ['sword-clang', 'Sword clash and melee blocking', 'Resolve unit_melee_clang, both participants, synchronized reactions, sparks/sound and recoil; distinguish Sword/Sword and eligible melee blocks.', 'P0'],
  ['hammer-blast', 'Gravity Hammer powered swing', 'Authored windup/contact/recovery plus blast, sound, energy use and impulse to nearby targets/physics objects.'],
  ['hammer-empty', 'Hammer ordinary melee and depleted swing', 'Distinguish accepted powered attack, unpowered melee and empty-energy animation/effects.'],
  ['golf', 'Golf club and golf/Forge ball', 'Separate tags, grip, swing, impulse and object collision; do not treat the ball as a firearm.'],
  ['objective-melee', 'Flag, Oddball, bomb and skull melee', 'Unique carry/grip/strike, weapon restrictions and mode-specific damage/energy rules.'],
]);
family('grenade', 'All four grenade types', ['slice/assets/grenades.json', 'slice/assets/projectile-particles-index.json', 'decoder-worker.js', 'slice/replay-overlays.js'], ['unit_throw_initiate', 'unit_throw_release', 'projectile_attached', 'projectile_effect', 'projectile_impact_effect', 'damage_aftermath'], [
  ['grenade-release', 'Grenade selection, windup and release', 'Selected type/count, species/hand throw clip, release marker and projectile ownership; local and remote film paths differ.'],
  ['frag', 'Frag bounce, fuse and explosion', 'Recorded ballistic path, surface bounce/audio, arming/fuse and airborne/ground detonation.'],
  ['plasma-stick', 'Plasma Grenade stick and fuse', 'Flight glow, eligible body/vehicle attachment, local transform, fuse audio, explosion and cleanup when parent dies.'],
  ['spike-stick', 'Spike Grenade stick and oriented fragmentation', 'claymore tag family: surface orientation, sticking, detonation and individually oriented spawned fragment effects; not a frag sphere.'],
  ['firebomb', 'Firebomb impact and residual fire', 'Impact ignition, primary/secondary/tertiary child effects/projectiles, burning area/targets and expiry.'],
  ['grenade-world', 'Grenade interactions with shields and world', 'Bubble shield/deployable cover contact, water/material response, physics objects and explosions must use authored collision rules.'],
]);
family('equipment', 'Equipment, deployables and powerups', ['animated/interactions/index.json', 'slice/equipment-state.js', 'slice/equipment-scene.js', 'slice/assets/equipment-presentation-index.json'], ['unit_equipment_pickup', 'unit_equipment_use', 'unit_pickup', 'equipment entity/state', 'damage_aftermath'], [
  ['equipment-life', 'Pickup, swap, deploy and destruction', 'Differentiate inventory equipment tag from deployed object; own throw/deploy animation, activation, idle, expiry and destruction.'],
  ['bubble', 'Bubble Shield', 'Generator deployment, expanding barrier, projectile boundary collisions, actors/vehicles crossing and shutdown/destruction.'],
  ['drain', 'Power Drain', 'Deployment, active electrical volume, shield drain, vehicle disable/recovery and terminal burst/despawn.'],
  ['regen', 'Regenerator', 'Deploy/active/expiry effects, shield restoration, overlapping damage and native light/screen effects.'],
  ['tripmine', 'Trip Mine', 'Deploy, arm, warning, proximity/contact or damage trigger, explosion and physics displacement/chain detonation.'],
  ['gravlift', 'Portable and permanent gravity lifts', 'Activation, column effect, actor/vehicle/object launch, destruction/expiry; permanent map variant has a distinct lifecycle.'],
  ['cover', 'Deployable Cover', 'Assembly, directional collision/material response, damage, break and expiry; campaign and multiplayer tags differ.'],
  ['flare', 'Flare', 'Throw, ignition, view-dependent glare/blindness, emissive object and timed expiry.'],
  ['jammer', 'Radar Jammer', 'Deploy/active/expiry, range and false motion-sensor contacts, plus damage/destruction.'],
  ['autoturret', 'Auto-Turret', 'Deploy/spawn, target acquisition, articulated aim, beam fire/contact, allegiance and destruction; this is equipment, not a carried turret.'],
  ['camo', 'Active camouflage pickup and campaign equipment', 'Activation, fade, distortion, firing/damage disruption, regrowth and expiry for body, held weapon and first-person arms.'],
  ['overshield', 'Overshield', 'Pickup, shield charge/overshield layers, depletion and display; distinguish from ordinary regeneration.'],
  ['invincible', 'Campaign invincibility', 'Activation, coating/shield effects, damage response and expiry.'],
  ['custom-powerup', 'Custom powerup and trait changes', 'Use game-variant settings for speed, gravity, damage, shields and appearance; color/name alone does not define behavior.'],
]);
family('vehicle', 'Vehicles, seats and boarding', ['slice/assets/vehicle-seats-index.json', 'slice/vehicle-seats.js', 'slice/vehicles.js', 'vehicle-playback.js', 'references/vehicle-weapon-routes/cyberdyne.json'], ['unit_enter_vehicle', 'unit_exit_vehicle', 'unit_board_vehicle', 'vehicle_flip', 'vehicle_trick', 'weapon_fire', 'vehicle parent/seat', 'damage_section_response'], [
  ['seat-enter', 'Driver, passenger and gunner entry', 'Resolve vehicle/seat/species/class variants and authored entry start position, actor parent, camera and weapon stow.'],
  ['seat-exit', 'Seat exit, ejection and eviction', 'Normal exit, forced ejection, death and rollover use distinct transitions and parent detach timing.'],
  ['seat-passenger', 'Passenger weapon use', 'Held-weapon fire/reload/grenade/aim from a seat, with seat-specific allowed actions and camera.'],
  ['boarding', 'Hijack and boarding struggle', 'Board action, attacker/victim poses, seat transfer, eviction, camera and interrupted/failed board.'],
  ['boarding-tank', 'Tank boarding melee and planted grenade', 'Boarding-seat strike loops, hatch/armor state, grenade placement, exit and internal explosion; map each vehicle seat definition.'],
  ['vehicle-flip', 'Flip overturned vehicle', 'Interaction prompt, accepted flip event, actor action and recorded vehicle motion.'],
  ['vehicle-boost', 'Boost, braking and vehicle tricks', 'Ghost/Chopper/Wraith/Banshee boost, brake and Banshee tricks; exhaust, control surfaces, sound and rider reaction.'],
  ['vehicle-drive', 'Driving and moving assemblies', 'Steering wheels, tires/treads/suspension, rotors/fans/wings, anti-gravity motion and seat acceleration overlays.'],
  ['warthog-guns', 'Warthog machine gun and Gauss turret', 'Child turret articulation, mounted gunner pose, machine-gun spin/fire versus Gauss charge/recoil/beam, muzzle markers and audio.'],
  ['tank-guns', 'Scorpion and Wraith weapons', 'Main cannon/mortar versus secondary anti-infantry guns, separate gunners, recoil, projectile arcs and blast.'],
  ['air-guns', 'Banshee and Hornet weapon modes', 'Primary bolts/guns versus bombs/missiles, tracking, alternating mounts and Hornet transport/lite variant restrictions.'],
  ['ground-guns', 'Ghost, Chopper and Prowler guns', 'Paired/alternating muzzles, projectile routes, recoil and gunner/driver control; Prowler uses internal vehicle mauler path.'],
  ['shade', 'Shade and fixed plasma emplacements', 'Seat entry/exit, stationary traverse, gunner pose and bolts; do not assume these can be torn off.'],
  ['horns', 'Vehicle horns', 'Warthog, Mongoose and Elephant horns are weapon definitions with audio behavior, not projectile shots.'],
  ['vehicle-damage', 'Vehicle damage and destruction', 'Regional deformation, smoke/fire, detached parts, tire/turret breakage, explosion, occupants and wreck persistence.'],
  ['vehicle-ram', 'Ramming, splatter and environmental collisions', 'Contact damage, vehicle motion, target reactions, physics props and destruction without replacing recorded movement.'],
]);
family('world', 'Objectives and environmental interactions', ['objectives.js', 'interactions.js', 'animated/environment.json', 'decoder-worker.js'], ['game_engine', 'device_touch', 'hs_script_wake', 'breakable_surface_damage', 'damage_section_response', 'object entity/state'], [
  ['flag-life', 'Flag pickup, carry, drop, return and capture', 'Track objective ownership, carry/melee, flag cloth, team material, waypoints and mode events.'],
  ['ball-life', 'Oddball and skull pickup/carry/drop', 'Separate gameplay objective, campaign skull and Forge ball identities; preserve carrier pose, scoring and reset.'],
  ['bomb-life', 'Assault bomb pickup, plant, arm, disarm and explode', 'Carry -> plant progress/cancel -> armed object -> disarm/explosion; retain HUD meter, sound and objective identity.'],
  ['zone-life', 'Hill, territory, VIP and Juggernaut state', 'Variant-specific zone control, color, waypoint, scoring and trait effects; requires game-engine event interpretation.'],
  ['teleport', 'Teleporters', 'Sender/receiver linkage, entry/exit effects, instantaneous relocation and attached objects; avoid interpolation across teleport.'],
  ['map-launch', 'Man cannons and map gravity lifts', 'Actor/vehicle/object launch, orientation, sound and landing; separate map machine from portable equipment.'],
  ['devices', 'Doors, switches, gates, elevators and bridges', 'device_touch/script plus device position/power/animation; inspect per-map controls including campaign objectives.'],
  ['destruction', 'Glass, shields, explosives and scenery breakage', 'Breakable surface and damage section events; glass/fragments, fusion-coil/propane/plasma battery chains, debris and persistent changed state.'],
  ['map-machinery', 'Map-specific moving machinery and hazards', 'Enumerate scenario tags and scripts for wheels/fans, platforms, shield doors and lethal boundaries; do not call a generic map mesh sufficient.'],
  ['map-defenders', 'Map defense guns and security devices', 'Snowbound/Sandbox/Sandtrap/Cold Storage defenders and Cyberdyne security-camera definitions require map-specific targeting, warning and firing behavior.'],
  ['water', 'Water and material transitions', 'Projectile water entry/exit, splashes, changed motion/material effects; actor/vehicle wakes and footsteps.'],
  ['forge', 'Recorded Forge editor interactions', 'Monitor/player switch, object spawn/delete/move/rotate and physics release when present in a film; separate editor-only tags from gameplay objects.', 'P2'],
]);
family('campaign', 'Campaign-only actors and weapon systems', ['references/installed-weapons/coverage.json', 'references/vehicle-weapon-routes/010_jungle.json', 'decoder-worker.js'], ['weapon_fire', 'projectile_effect', 'damage_aftermath', 'hs_script_wake', 'actor/object state'], [
  ['ai-weapons', 'AI weapon scale, trade and use', 'Species-specific holding/stowing, weapon exchange, AI-only firing/charge patterns, berserk and deployed turret handling.'],
  ['hunter', 'Hunter cannon and shield response', 'Charge/fire beam or projectile routes, armored/shield versus weak-point response and actor reactions.'],
  ['flood', 'Flood ranged attacks and transformations', 'Ranged weapon projectiles plus combat-form melee, infection, transformation, reanimation, dismemberment and burning require actor-state routes.'],
  ['sentinel-monitor', 'Sentinel and Monitor beams/welders', 'Beam endpoints/contact, charging/firing/stop and campaign-script allegiance; distinguish player Sentinel Beam.'],
  ['scarab', 'Scarab guns, legs, core and destruction', 'Main/head turret weapon families, articulation, leg disable, boarding, exposed core and staged explosion.'],
  ['transports', 'Phantom and Pelican systems', 'Plasma turrets/rocket pods, passenger drops, transport movement, damage and scripted destruction.'],
  ['aa-wraith', 'Anti-air Wraith', 'Separate anti-air turret/projectiles and vehicle state; do not alias to ordinary Wraith mortar.'],
  ['campaign-scripts', 'Scripted interactions, terminals and pickups', 'Level switches, terminals, skulls, rescue/trade, checkpoints and scripted animation/effects need per-scenario discovery; inventory existence alone is not script coverage.', 'P2'],
]);
module.exports = {families};
