# Halo 3 interaction mapping

Audit date: 28 October 2026. This inventory maps missing and partially connected interaction paths. The first implementation pass now connects Needler detonation/attachment presentation and support-weapon animation routes; see [implementation and validation status](implementation.md). The inventory does not certify native playback parity.

**Start with [the complete interaction matrix](inventory.md).** [The machine-readable inventory](inventory.json) contains exact map hashes, tag IDs, flags, projectile references, seat definitions, source hashes and film event IDs.

The audit accounts for **130 interaction contracts in 15 families**, all **73 weapon definitions** in the packaged installed-weapon inventory, **58 vehicle definitions**, **60 projectile definitions**, **38 equipment/item definitions**, and **35 film event types**. The weapon inventory spans **40 map/cache identities**; these include the `campaign` and `shared` resource containers. This is exhaustive accounting of the inspected inventories, not proof that every native state or campaign script has been discovered.

## The two reported gaps at the start of this pass

The findings below describe the baseline diagnosis. The implementation report records the changes and remaining limitations, and the generated inventory reflects the current profiles.

### Needler: several independent missing stages

The complete chain is:

```mermaid
flowchart LR
    A[Accepted shot] --> B[Shard model and contrail]
    B --> C[Recorded steering and contact]
    C --> D[Embedded shard follows parent]
    D --> E[Individual delayed detonation]
    D --> F[Accepted super detonation]
    E --> G[Shard removal and effect expiry]
    F --> G
```

The inspected data makes the missing path specific:

- `needler` already has an ordinary weapon/animation profile. That does not supply its projectile lifecycle.
- The barrel references `objects\weapons\pistol\needler\projectiles\needler_shard\needler_shard` and has `TracksFiredProjectile`.
- The shard is present in **36 shot-effect map inventories**, with a model reference, `HasSuperCombiningExplosion`, and one contrail descriptor per map. Its particle-flight entry has **zero particle layers** on all 36. The shard mesh and contrail require their respective consumers; a particle-only implementation cannot cover it.
- None of those 36 map/tag pairs has a `grenades.json.maps` detonation-kind entry. `decoder-worker.js`'s `detonation()` obtains `kind` from that registry and returns `null` without it. This blocks the visible explosion timeline even though the decoder knows the super flag.
- `projectile_supercombine_request` is event **32**. Treat it as a request. The accepted projectile-effect event **4**, its flags and source definition determine the observed explosion. Do not invent an explosion by counting visual hits or hardcoding a needle threshold.
- `MapEffects.cs` already extracts `detonationAirborne`, `detonationGround` and `superDetonation`; `screen-effect-sources.js` already selects the super effect when bit 1 is set. Preserve those routes while connecting model, particle, contrail, light, decal and audio lifecycles.
- `local-projectiles.js` handles Missile Pod, Brute Shot and selected untracked straight-flight light-volume projectiles. Its exclusions do not solve missing local-owner Needler homing/attachment data.

Map these as seven separate contracts: launch, flight, material contact, moving-target embed, individual pop, supercombine, expiry/cleanup. A visible muzzle flash or generic purple blast closes none of the others.

### Turrets: mounted seat and carried weapon are different states

```mermaid
flowchart LR
    A[Mounted turret vehicle] -->|enter| B[Mounted gunner and seat camera]
    B -->|exit| A
    B -->|exit_and_detach| C[Base damage and detached weapon]
    C --> D[Carried support pose and support camera]
    D -->|drop or death| E[World weapon]
    E -->|pickup| D
```

The installed machine gun, plasma cannon, Missile Pod and flamethrower use support weapon handling. At the baseline, only `missile-pod` had `presentation: carried-turret` and a `supportCamera` in `animated/weapons.json`. This pass adds handheld profiles and authored support-camera data for machine gun, plasma cannon and flamethrower. The integrated Missile Pod remains a separate definition; mounted behavior resolves through its vehicle/seat path.

Three real mounted-to-carried relationships are already available in the vehicle sources:

| Family | Source map | Mounted vehicle tag | Integrated weapon tag | Detached weapon tag | Seat |
|---|---|---:|---:|---:|---|
| Machine gun | `010_jungle` | 2905 | 3061 | 2932 | `turret_g` |
| Plasma cannon | `010_jungle` | 2608 | 2694 | 2644 | `turret_g` |
| Missile Pod | `040_voi` | 5511 | 5604 | 5529 | `turret_g` |

These are **map-local examples**, not global IDs. Their full identities and `DetachedWeapon`/`DetachDamage` references are in the JSON. Their seats include `ThirdPersonCamera` and `AllowsExitAndDetach`; the mounted camera track is `camera\turret_d_camera`. Carried support camera data is a separate source.

The Cyberdyne Spartan graph already names the following relevant animations:

| Role | Graph route | Example index |
|---|---|---:|
| Mount | `turret_g:any:enter` | 696 |
| Dismount | `turret_g:any:exit` | 697 |
| Tear off machine gun/shared | `turret_g:any:exit_and_detach` | 698 |
| Mounted fire / idle | `turret_g:any:fire_1` / `turret_g:any:idle` | 699 / 700 |
| Tear off Missile Pod | `turret_g:any:mp:exit_and_detach` | 701 |
| Tear off plasma cannon | `turret_g:any:pgt:exit_and_detach` | 702 |
| Carried grip / idle | `combat:turret:grip` / `combat:turret:idle` | 372 / 373 |
| Flamethrower fire / grip / ready | `combat:turret:ftt:*` | 369–371 |
| Missile Pod fire / ready | `combat:turret:mp:*` | 379 / 380 |
| Plasma cannon ready | `combat:turret:pgt:ready` | 381 |

These indices identify a source graph, not universal runtime indices or proof that clips are loaded. Export and resolve map-local resources, graph inheritance, skeletal compatibility and both Spartan/Elite routes. The generated inventory retains all **41** relevant `combat:turret` and `turret_g` animation names/indices from this graph.

The baseline `vehicle-seats.js` selector covers ordinary `enter`/`exit` and leaves boarding untraced. The new `support-animations.js` route adds turret mount, aim/fire, exit and `exit_and_detach`, with map-specific Spartan/Elite resources. Native captures are still required to verify transition timing and carried animation blending.

Do not generalize tear-off to Warthog/Gauss, Shade or every gunner seat. Resolve `AllowsExitAndDetach`, `DetachedWeapon` and the actual seat route. Also retain campaign `*_undeployed` weapons, which have `DeployedVehicle`/`DeployedWeapon` links and can be AI-only.

## Full interaction scope

The matrix explicitly covers:

1. Inventory ownership, pickup/swap/ammo pickup, draw/stow/drop, dual wield, partial/empty reload, dry fire, scopes, HUD/model functions, locomotion and interruption.
2. Needler shard flight/steering/attachment, individual explosions and supercombine.
3. Mounted and detached machine gun/plasma cannon/Missile Pod, support-camera handling and campaign turret deployment.
4. Flamethrower stream, contact, persistent burning and overheat.
5. Plasma Pistol tap/charge/hold/cancel/discharge, tracking, shield response and vehicle EMP.
6. Spartan Laser targeting trace, charge/cancel, damaging beam and campaign overloaded variant.
7. Plasma/Brute Plasma Rifle heat, Beam Rifle cooling and continuous Sentinel Beam contact.
8. Weapon-specific ballistic handling, bursts, pellets, pumping, shell reload, spikes, precision trails and MCC Automag/silenced SMG variants.
9. Rockets, Brute Shot, Fuel Rod, Missile Pod lock/guidance and blast/chain reactions.
10. Melee, rear kills, Sword ignition/lunge/clash/block, Hammer powered/unpowered attacks, golf club and objective melee.
11. Frag, Plasma, Spike and Firebomb grenade release, bounce/stick, fuse, oriented fragments, child fire effects and expiry.
12. Bubble Shield, Power Drain, Regenerator, Trip Mine, gravity lift, Deployable Cover, Flare, Radar Jammer, Auto-Turret, camouflage, overshield, invincibility and custom powerups.
13. Vehicle seats, entry/exit/ejection/eviction, passenger fire, hijack, tank boarding melee/grenade, flip, boost/tricks, moving assemblies, gun modes, horns and regional destruction.
14. Flag/Oddball/bomb/skull state, game-mode zones/traits, teleporters, man cannons, doors/switches, machinery, glass, explosive scenery, map defenders, water and recorded Forge operations.
15. Campaign AI weapons/trading, Hunters, Flood, Sentinels/Monitors, Scarabs, transports, anti-air Wraith and script-driven interactions.

Halo 3 distinctions are preserved: Needler is not dual-wielded; rear melee is not a later-game cinematic assassination; internal `excavator` means Mauler, `flak_cannon` means Fuel Rod, `claymore` means Spike Grenade, and vehicle `mauler` paths mean Prowler. MCC-added weapons, AI-only tags, mounted weapons and map devices remain distinct. No generic Halo-series weapon behavior is used as a substitute for the installed tags.

## Mapping contract for implementation

Every concrete interaction needs these linked identities and states:

| Layer | Required mapping |
|---|---|
| Source identity | Map SHA-256, tag group/index/path, graph/resource identity and scenario/game-variant scope |
| Trigger | Film clock **and order**, source bit, event type/payload, accepted state or explicitly labeled reconstruction |
| Ownership | Actor/object lifetime, inventory slot/hand/barrel, seat/parent and node-relative attachment |
| State machine | Entry, active/loop, interruption, exit and cleanup; resolve transition variants and graph inheritance |
| Visuals | Actor and weapon poses, projectile/model permutations, markers, particles, contrails, beams, lights, decals, screen effects |
| Presentation | First-person/seat/support camera, FOV, HUD/reticle, sound start/loop/tail and model function inputs |
| Side effects | Observed damage, shield/heat/age, EMP, equipment/object state and physical response |
| Evidence status | Tag present, resource available, film semantics decoded, consumer connected, native comparison passed—separate fields |
| Verification | Local owner and remote player; Spartan and Elite where applicable; forward playback, pause, seek into middle, seek backward, death/drop/interruption |

A request event must not become an accepted action automatically. A tag reference must not become a loaded resource automatically. A loaded clip must not become a correct state transition automatically. A missing film field should remain an explicit unresolved input.

For parent-relative projectiles, retain the attachment through actor motion and corpse transitions. This pass preserves decoded parent/offset metadata and resolves relative samples against available actor, corpse or vehicle poses. Unresolved parents remain hidden; event-3-only attachment orientation and unrecorded local-owner trajectories remain open work.

## Implementation order and native capture cases

| Order | Work | Minimum comparison cases |
|---|---|---|
| 1 | Needler lifecycle and general projectile-to-detonation dispatch | Single needle miss; embed/pop; supercombine; moving target; target dies before pop; local/remote shooter; seek while embedded |
| 2 | Turret mount/aim/fire/exit/tear-off and carried profiles | Machine gun/plasma cannon/Missile Pod mount, fire, ordinary exit, tear-off, walk/turn/jump/fire/drop/re-pickup/death; both species |
| 3 | Flamethrower, charge, lock and heat state | Stream start/stop and burning target; Plasma Pistol charge/cancel and vehicle EMP; Laser charge/cancel/fire; Missile Pod acquire/lose lock; accepted overheat |
| 4 | Contact-dependent projectile and melee branches | Plasma/Spike stick to moving targets; Firebomb residual effects; material-specific Fuel Rod response; Sword clash/block; Hammer impulse |
| 5 | Equipment and vehicle state transitions | Equipment deploy/damage/expiry; shield boundary crossings; drain/regen overlap; hijack/eviction; tank grenade; passenger fire; vehicle regional destruction |
| 6 | Objectives, map devices, campaign and Forge | Bomb arm/cancel/disarm/explode; teleport; moving map machine; explosive chain; map defender; AI turret deployment; campaign actor/script branches |

Run the same fixture both uninterrupted and after seeking to the active stage. Compare the animation selection, phase, parent transform, projectile count, effect count, camera and cleanup against native playback. Do not call a weapon complete because its idle/fire/reload clips work.

## Reproduce and maintain the inventory

From the repository root:

```powershell
node desktop/tools/audit-halo3-interactions.cjs
node desktop/tools/audit-halo3-interactions.cjs --check
```

The audit reads reviewed files first and falls back to `desktop/generated/assets.zip` using manifest aliases. It verifies the SHA-256 of every packaged input it reads, reports reviewed-source/package drift, validates unique interaction IDs and event names, and fails if any inventoried weapon has no family mapping. It does not rebuild or modify the application archive or executable.

Edit the contracts in `desktop/tools/halo3-interaction-catalog.cjs`, then regenerate. The checked-in JSON is a compact metadata inventory; it excludes binary models, animation poses, particle samples and recordings. Historical extraction-directory references are labeled for actual package presence instead of being assumed available.

## Evidence limits and remaining discovery

- The weapon source is the packaged installed-weapon coverage manifest, not a fresh binary rescan of the user's entire current game installation. Source hashes and map identities are retained so later rescans can detect changes.
- The 27 interaction-map exports supply the equipment/item inventory. Shot effects and particle indexes have 38 entries each, but campaign equipment, AI behavior and all scenario scripts still need direct per-map audits.
- Canonical weapon/vehicle definitions are examples. Cross-map occurrences do not establish field-for-field equality. Resolve the active map's definitions at runtime.
- Every contract is currently `native-comparison-required`. The audit demonstrates inventory completeness within its inputs and specific code gaps; it does not establish frame-accurate rendering.
- Some generic paths already exist, including super-detonation screen-effect selection. Keep those partial implementations when filling the missing presentation layers.

The installed tag exports and viewer code are the implementation evidence. Microsoft's [Halo 3 weapon authoring reference](https://learn.microsoft.com/en-us/halo-master-chief-collection/h3/individual/weaponhome) additionally documents actor/ground/stowed scaling; use the installed tags for numerical gameplay values. The publisher's [Halo 3 guide sample](https://www.piggyback.com/en/wp-content/uploads/sites/7/2020/04/H3_E_SamplePages.pdf) confirms separate primary/offhand HUD, heat, equipment and interaction displays; it is a presentation cross-check, not a substitute for native state tracing.
