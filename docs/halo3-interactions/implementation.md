# Halo 3 interaction implementation — 28 October 2026

This records the first implementation pass on 28 October 2026. The full [130-contract inventory](inventory.md) remains the backlog. Connected rendering, automated checks and native gameplay comparison are separate milestones; no contract is promoted to native-verified here.

## Connected in this pass

| Contracts | Implemented behavior | Remaining evidence or scope |
|---|---|---|
| `needle-flight`, `needle-embed`, `needle-expiry` | Existing shard meshes/contrails are retained. Parent-relative projectiles preserve decoded offsets and follow resolvable actor, corpse or vehicle poses; deletion and reverse seeks respect recorded lifetimes. Packed attachment orientation is composed when available. | Unrecorded local-owner homing trajectories are not reconstructed. Missing parents stay unresolved. Event-3-only orientation and attachment across real deaths need captures. |
| `needle-pop`, `needle-supercombine` | Exact map/projectile routes select native air, ground or super-detonation particle definitions from accepted event 4. Request event 32 cannot create a blast. Includes 36 Needler map routes, native particle resources, ordering, duplicate rejection and reverse-seek cleanup. | No visual needle-count threshold is invented. Export warnings retain unsupported light/lens/decal/marker components; not every native component is reproduced. |
| `support-mount`, `support-mounted-aim`, `support-dismount`, `support-tear-off` | Map-local Spartan/Elite turret seat clips drive enter, mounted idle/aim/fire, exit and typed tear-off. Detach classification requires the authored detachable seat/weapon relationship and a recorded parent-clear plus detached-weapon transfer. | Missing exit requests use explicitly reconstructed timing back from transfer. Ordinary exits remain distinct. Native transition synchronization and base/gun destruction need gameplay comparison. |
| `support-identity`, `support-camera`, `support-carry` | Machine gun, plasma cannon and flamethrower gain handheld profiles, authored support cameras and carried body/grip/fire/movement routes. Existing Missile Pod support remains. Resources cover 37 maps and both species where present. | Animation phase/blending is reconstructed. Exact movement restrictions, death/drop/re-pickup and all interruption combinations remain unverified. |
| `support-ammo` | Source CHUD schematic, reticle and loaded-ammo presentation are connected for the new profiles, including native support reticle resources. | Flamethrower heat fill is not inferred from firing. Accepted heat/overheat state is still open. |
| Shared explosive/contact paths | A general projectile detonation renderer consumes exported non-grenade/non-Missile-Pod routes. Existing local ballistic reconstructed impacts feed it, with accepted-event duplicate suppression. Shared attachment handling also benefits recorded sticky projectiles. | This does not close full Rocket/Brute Shot/Fuel Rod/grenade contracts: bounce, guidance, material response, residual fire and chain reactions need individual verification. |

Support exports retain exact map hashes, tag relationships, skeletons and animation resources. The new exporter scripts are `desktop/tools/build-support-weapons.cjs` and `desktop/tools/build-projectile-detonations.cjs`; the C# support resource reader is `desktop/tools/missile-pod-exporter/SupportAnimations.cs`.

## Validation

- `node desktop/tests/test-weapon-interactions.cjs`: 3,552 finite, normalized carried-pose samples; 888 mount/idle/exit/tear-off samples; 36 Needler routes and 17,532 native particle samples. Also checks event acceptance, relative attachment sampling, transfer-vs-exit selection, reconstructed-impact deduplication and backward seeking.
- Current focused vehicle checks are `node desktop/tests/test-vehicle-camera.cjs`, `node desktop/tests/test-vehicle-motion.cjs` and `node desktop/tests/test-vehicle-deformation.mjs`. The former playback/seat-transition scripts have been retired; this historical validation is not a claim that those checks were rerun.
- Framework build: zero warnings and zero errors.
- `desktop/tools/weapon-interactions-smoke.js`: desktop render check using synthetic Needler events and three carried support profiles on recorded Cyberdyne geometry. It checks a visible shard, native detonation particles, third-person camera and hidden first-person rig. This film has no recorded Needler lifecycle, so this is render coverage, not native gameplay validation.

Detailed local render reports are under `.local-smoke/interaction-export/`; the final packaged-build run is `render-smoke4.json`. Mounted clips have automated pose/state coverage, but a rendered mount/tear-off fixture and native action recordings remain outstanding.

The audit can be regenerated with `node desktop/tools/audit-halo3-interactions.cjs` and checked with the same command plus `--check`. Its `contract-mapped; end-to-end-unverified` statuses deliberately remain conservative even where a consumer is now connected.

## Resume here

1. Capture local and remote Needler miss, embed/pop, supercombine, moving target, target death and reverse-seek cases. Determine the missing local-owner trajectory/attachment inputs instead of inventing homing.
2. Compare real machine gun, plasma cannon and Missile Pod mount/fire/ordinary-exit/tear-off against native playback, then carried walk/turn/jump/fire/drop/re-pickup/death for Spartan and Elite. Verify camera and weapon/base synchronization.
3. Implement flamethrower stream/contact/persistent burn, accepted heat and overheat; then Plasma Pistol charge/cancel/EMP, Laser charge/cancel and Missile Pod lock state.
4. Continue through material contact, sticky grenades, melee special cases, equipment, vehicle boarding/destruction, objectives, map devices and campaign branches using the existing inventory order.

Strict animation mode continues to withhold reconstructed presentation. Unsupported native components, hidden AI/script states and missing recording inputs remain explicit gaps.
