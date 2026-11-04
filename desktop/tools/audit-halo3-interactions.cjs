'use strict';

// Read-only source audit. Writes review artifacts, never patches runtime assets.
// Local reviewed sources take precedence over the packaged asset archive.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {openArchive} = require('./asset-archive.cjs');
const {families} = require('./halo3-interaction-catalog.cjs');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'docs/halo3-interactions');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const manifestBytes = fs.readFileSync(path.join(root, 'desktop/generated/assets-manifest.json'));
const manifest = JSON.parse(manifestBytes);
const files = new Map(manifest.files.map(f => [f.name, f]));
const archive = openArchive(path.join(root, 'desktop/generated/assets.zip'));
const inputs = new Map();
function read(name) {
  const local = path.join(root, 'desktop/web', name), entry = files.get(name);
  const localExists = fs.existsSync(local);
  assert(localExists || entry, 'Missing evidence source: ' + name);
  const bytes = localExists ? fs.readFileSync(local) : archive.read(entry.archivePath || name);
  const hash = sha(bytes);
  if (!localExists) assert.equal(hash, entry.sha256, 'Packaged source hash: ' + name);
  inputs.set(name, {name, source: localExists ? 'reviewed-file' : 'asset-archive', sha256: hash,
    packagedSha256: entry?.sha256 ?? null, differsFromPackage: !!entry && hash !== entry.sha256});
  return bytes.toString('utf8');
}
const json = name => JSON.parse(read(name));
const pick = (object, keys) => Object.fromEntries(keys.filter(k => object?.[k] !== undefined).map(k => [k, object[k]]));
const clean = value => String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
const sorted = values => [...values].sort((a, b) => a.localeCompare(b));
function weaponFamilies(w) {
  const p = w.path, id = w.id;
  if (p.startsWith('objects\\characters\\') || p.startsWith('objects\\giants\\')) return ['campaign'];
  if (p.includes('\\autoturret\\')) return ['equipment'];
  if (p.includes('\\vehicles\\') || /behemoth|hornet_lite/.test(p)) return ['vehicle'];
  if (/golf_club|forge_ball/.test(p)) return ['common', 'melee', 'world'];
  if (p.startsWith('objects\\levels\\')) return ['world'];
  if (p.includes('\\weapons\\turret\\')) return ['common', 'support', ...(id === 'flamethrower' ? ['flame'] : []), ...(id.startsWith('missile-pod') ? ['explosive'] : [])];
  if (id === 'needler') return ['common', 'needler'];
  if (id === 'plasma-pistol') return ['common', 'plasma-charge'];
  if (id.startsWith('spartan-laser')) return ['common', 'laser'];
  if (['plasma-rifle', 'plasma-rifle-red', 'beam-rifle', 'sentinel-gun'].includes(id)) return ['common', 'heat-beam'];
  if (['rocket-launcher', 'flak-cannon', 'brute-shot'].includes(id)) return ['common', 'explosive'];
  if (p.includes('\\melee\\') || p.includes('\\multiplayer\\')) return ['common', 'melee', ...(p.includes('\\multiplayer\\') ? ['world'] : [])];
  if (['assault-rifle', 'battle-rifle', 'magnum', 'smg', 'smg-silenced', 'automag', 'shotgun', 'spike-rifle', 'covenant-carbine', 'sniper-rifle', 'excavator'].includes(id)) return ['common', 'ballistic'];
  throw Error('Unclassified weapon definition: ' + p);
}
function refLocations(name, needles) {
  const lines = read(name).split(/\r?\n/);
  return needles.map(needle => {
    const index = lines.findIndex(line => line.includes(needle));
    assert(index >= 0, 'Evidence changed: ' + name + ' / ' + needle);
    return {file: name, line: index + 1, needle};
  });
}

try {
  const coverage = json('references/installed-weapons/coverage.json');
  const profiles = json('animated/weapons.json').profiles;
  const routes = json('animated/map-weapons.json').maps;
  const registry = json('slice/assets/grenades.json');
  // Include the new consumers and map indexes without treating asset availability as native parity.
  for (const name of ['projectiles.js', 'vehicle-playback.js', 'slice/support-animations.js',
    'slice/projectile-detonations.js', 'animated/support-weapon-routes.json',
    'slice/assets/support-animations-index.json', 'slice/assets/projectile-detonations-index.json']) read(name);
  const graph = json('slice/assets/native-weapon-locomotion.json');
  assert.equal(coverage.schema, 'halo3-all-installed-weapon-resources/v1');
  const graphClips = graph.graph.Animations.map((a, index) => ({index, name: a.Name}));
  const interactions = families.flatMap(f => f.interactions.map(i => ({...i, family: f.id,
    evidence: f.evidence, signals: f.signals, implementationStatus: 'contract-mapped; end-to-end-unverified'})));
  assert.equal(new Set(interactions.map(i => i.id)).size, interactions.length, 'Unique interaction IDs');
  for (const family of families) for (const name of family.evidence) if (!inputs.has(name)) read(name);
  const weapons = coverage.definitions.map(w => {
    const d = w.definition, profile = profiles.find(p => p.tagPath === w.path);
    const occurrences = Object.entries(coverage.maps).flatMap(([mapHash, map]) => Object.entries(map.tags)
      .filter(([, p]) => p === w.path).map(([tag, p]) => ({mapHash, map: map.name, tagIndex: +tag,
        animatedProfile: routes[mapHash]?.tags?.[tag] ?? null})));
    const familyIds = weaponFamilies(w);
    return {id: w.id, path: w.path, families: familyIds,
      scope: /CannotBeUsedByPlayer/.test(d.WeaponFlags?.NewFlagsMCC || '') ? 'AI-only-tag' :
        familyIds.includes('campaign') ? 'campaign' : familyIds.includes('vehicle') ? 'vehicle' : familyIds[0] === 'world' ? 'map-specific' : 'map-dependent',
      canonicalSource: {map: w.sourceMap, mapHash: w.sourceMapHash, tagIndex: w.sourceTag}, occurrences,
      authored: {...pick(d, ['WeaponFlags', 'SecondaryWeaponFlags', 'WeaponClass', 'WeaponName', 'WeaponType', 'Tracking', 'SupportThirdPersonCameraRange', 'MovementPenalized', 'ForwardsMovementPenalty', 'SidewaysMovementPenalty', 'DeployedVehicle', 'DeployedWeapon']),
        triggers: (d.Triggers || []).map(t => pick(t, ['Input', 'Behavior', 'PrimaryBarrel', 'SecondaryBarrel', 'Charging', 'Autofire'])),
        magazines: (d.Magazines || []).map(m => pick(m, ['Flags', 'RoundsTotalInitial', 'RoundsTotalMaximum', 'RoundsLoadedMaximum', 'RoundsReloaded'])),
        barrels: (d.Barrels || []).map(b => pick(b, ['Flags', 'Projectile', 'SecondaryProjectile', 'ProjectilesPerShot', 'MagazineIndex', 'RoundsPerShot', 'HeatGeneratedPerRound', 'AgeGeneratedPerRoundMp', 'AgeGeneratedPerRoundSp']))},
      runtime: {profile: profile?.id ?? null, presentation: profile?.presentation ?? null, supportCamera: !!profile?.supportCamera,
        animationLabels: Object.keys(profile?.thirdPersonAnimations || {}), mappedOccurrences: occurrences.filter(o => o.animatedProfile).length,
        status: profile ? 'profile-present; native-behavior-unverified' : 'no-handheld-profile; inspect-family-consumer'},
      archivedGraphResources: (w.resources?.graphs || []).map(g => ({tag: g.ref, status: g.status, clips: g.clips,
        directory: g.directory, directoryPackaged: [...files.keys()].some(n => n.startsWith(g.directory + '/'))})),
      extractionIssues: (w.unresolved || []).map(u => ({model: u.model, error: String(u.error || '').split(/\r?\n/)[0]}))};
  });
  const knownPaths = new Set(weapons.map(w => w.path));
  for (const map of Object.values(coverage.maps)) for (const p of Object.values(map.tags)) assert(knownPaths.has(p), 'Inventory path lacks definition: ' + p);

  const itemMaps = new Map(), vehicleMaps = new Map();
  const interactionIndex = json('animated/interactions/index.json');
  for (const [mapHash, entry] of Object.entries(interactionIndex.maps)) {
    const doc = json('animated/interactions/' + entry.file);
    assert.equal(doc.mapSha256, mapHash);
    for (const i of doc.items.filter(i => i.group === 'eqip')) {
      if (!itemMaps.has(i.name)) itemMaps.set(i.name, {path: i.name, group: i.group,
        family: i.name.includes('\\grenade\\') ? 'grenade' : 'equipment', occurrences: []});
      itemMaps.get(i.name).occurrences.push({mapHash, map: entry.name, tagIndex: i.id});
    }
  }
  const routeFiles = sorted([...files.keys()].filter(n => /^references\/vehicle-weapon-routes\/[^/]+\.json$/.test(n)));
  for (const file of routeFiles) {
    const doc = json(file);
    for (const t of doc.tags.filter(t => t.group === 'vehi')) {
      if (!vehicleMaps.has(t.name)) vehicleMaps.set(t.name, {path: t.name, occurrences: [], canonical: {
        file, mapHash: doc.sha256, tagIndex: t.id,
        weapons: t.data.Weapons, unitFlags: t.data.UnitFlags, vehicleFlags: t.data.VehicleFlags,
        seats: (t.data.Seats || []).map((s, index) => ({index, ...pick(s, ['Label', 'Flags', 'MarkerName', 'EntryMarkerName', 'BoardingSeat', 'BoardingGrenadeMarker', 'SeatedDetachString', 'BoardingMeleeString', 'BoardingGrenadeString']), camera: s.UnitCamera?.CameraTracks})),
        detachFields: Object.fromEntries(Object.entries(t.data).filter(([key]) => /detach/i.test(key)))}});
      vehicleMaps.get(t.name).occurrences.push({mapHash: doc.sha256, file, tagIndex: t.id});
    }
  }

  const projectiles = new Map(), effectMaps = [], shotIndex = json('slice/assets/native-shot-effects-index.json');
  const particleIndex = json('slice/assets/projectile-particles-index.json');
  for (const [mapHash, entry] of Object.entries(shotIndex.maps)) {
    const doc = json('slice/assets/' + entry.file);
    assert.equal(doc.sourceMapHash, mapHash);
    for (const [p, d] of Object.entries(doc.projectiles)) {
      if (!projectiles.has(p)) projectiles.set(p, {path: p, flags: d.flags, instantaneous: d.instantaneous, occurrences: []});
      const kind = registry.maps?.[mapHash]?.[d.projectileTagIndex] ?? null;
      projectiles.get(p).occurrences.push({mapHash, map: entry.name, tagIndex: d.projectileTagIndex,
        source: entry.file, model: d.model, renderModel: d.renderModel, contrails: d.contrails?.length || 0,
        visibleDetonationKind: kind, registryProjectilePath: registry.projectileMaps?.[mapHash]?.[d.projectileTagIndex] ?? null});
    }
  }
  for (const [mapHash, entry] of Object.entries(particleIndex.maps)) {
    const doc = json('slice/assets/' + entry.file);
    assert.equal(doc.sourceMapHash, mapHash);
    effectMaps.push({mapHash, map: entry.name, source: entry.file, detonationKinds: Object.keys(doc.effects),
      flights: Object.entries(doc.flights).map(([p, d]) => ({path: p, particleLayers: d.layers.length, flags: d.flags})),
      warningCount: doc.warnings?.length || 0});
  }
  const worker = read('decoder-worker.js');
  const eventLine = worker.split(/\r?\n/).find(line => line.startsWith('module.exports={"dllSha256"') && line.includes('projectile_supercombine_request'));
  assert(eventLine, 'Native event definition module must be present');
  const nativeEvents = JSON.parse(eventLine.slice('module.exports='.length).replace(/;\s*$/, ''));
  assert.equal(nativeEvents.definitions.find(e => e.type === 32)?.name, 'projectile_supercombine_request');
  const events = nativeEvents.definitions.map(e => pick(e, ['type', 'name', 'payloadBytes', 'referenceCount', 'applyRva']));
  for (const f of families) for (const signal of f.signals) if (/^[a-z]+_[a-z_]+$/.test(signal))
    assert(events.some(e => e.name === signal), 'Unknown event signal: ' + signal);

  const evidence = [
    ...refLocations('decoder-worker.js', ['function detonation(event,map,key,sourceBit)', "kind=grenadeModels.maps[map.sha256]?.[tag]", "variant:p.flags&2?'super'"]),
    ...refLocations('slice/local-projectiles.js', ['const missile=barrel=>', 'const lightVolume=barrel=>']),
    ...refLocations('slice/vehicle-seats.js', ["const exit=decoded('exit')", 'animation path is untraced']),
    ...refLocations('slice/preview.js', ["data.weaponProfile?.presentation==='carried-turret'"]),
    ...refLocations('slice/screen-effect-sources.js', ['const ref=p.flags&2?row.superDetonation']),
    ...refLocations('slice/replay-overlays.js', ['const kind=this.grenadeTags?.[state.track.tagIndex]||this.projectileTags?.[state.track.tagIndex],template=this.grenadeModels?.[kind]']),
  ];
  const supportWeapons = weapons.filter(w => /SupportWeapon/.test(w.authored.WeaponFlags?.NewFlagsMCC || ''));
  const needleProjectiles = [...projectiles.values()].filter(p => p.path.includes('\\needler\\'));
  const turretClips = graphClips.filter(c => c.name.startsWith('combat:turret:') || c.name.startsWith('turret_g:'));
  const maps = Object.entries(coverage.maps).map(([mapHash, m]) => ({mapHash, name: m.name, weaponTags: Object.keys(m.tags).length,
    cacheRole: ['campaign', 'shared'].includes(m.name) ? 'resource-container' : 'scenario-cache',
    interactionAsset: !!interactionIndex.maps[mapHash], shotEffects: !!shotIndex.maps[mapHash], projectileParticles: !!particleIndex.maps[mapHash]}));
  const report = {schema: 'halo3-interaction-audit/v1', auditDate: '2026-10-28',
    scope: 'Installed Halo 3 MCC inventories represented by the supplied asset package; multiplayer, campaign, Forge and map-specific branches. Exhaustive tag accounting within these sources, not a claim of exhaustive native script/state discovery.',
    assetManifestSha256: sha(manifestBytes), declaredArchiveSha256: manifest.archiveSha256,
    catalogSha256: sha(fs.readFileSync(path.join(__dirname, 'halo3-interaction-catalog.cjs'))),
    nativeEventDllSha256: nativeEvents.dllSha256,
    counts: {mapCacheIdentities: maps.length, weaponDefinitions: weapons.length, animatedProfiles: profiles.length,
      interactionFamilies: families.length, interactionContracts: interactions.length, equipmentItemDefinitions: itemMaps.size,
      vehicleDefinitions: vehicleMaps.size, projectileDefinitions: projectiles.size, eventTypes: events.length,
      interactionMaps: Object.keys(interactionIndex.maps).length, shotEffectMaps: Object.keys(shotIndex.maps).length, particleMaps: effectMaps.length},
    findings: {
      supportWeapons: supportWeapons.map(w => ({id: w.id, path: w.path, flags: w.authored.WeaponFlags.NewFlagsMCC, runtime: w.runtime})),
      needleProjectiles,
      turretGraph: {source: 'slice/assets/native-weapon-locomotion.json', mapHash: graph.mapSha256, clips: turretClips},
      evidence,
      caveats: ['A weapon definition and its archived extraction status do not prove that resource is packaged or routed at runtime.',
        'A profile or clip is source coverage, not an end-to-end playback verification.',
        'Event 32 requests supercombine; accepted event 4 and source effect selection establish visible detonation.',
        'Needler contrails exist separately from zero-layer particle flights; zero particle layers alone does not imply zero possible visuals.',
        'Generic detonation screen-effect and decal dispatch must be retained; the observed missing gate concerns the visible explosion route.',
        'Canonical weapon/vehicle definitions do not certify identical fields on every map. Occurrences preserve exact map hashes and tag IDs.',
        'Equipment item inventory here comes from interaction maps, so campaign-only equipment/scenario scripts still need direct per-map extraction.',
        'Runtime object/effect attachments, hidden AI state, permutations, scripts and unrecorded local-owner behavior require further native tracing/captures.']},
    families: families.map(({interactions, ...f}) => ({...f, interactions: interactions.map(i => i.id)})),
    interactions, weapons, equipmentItems: [...itemMaps.values()], vehicles: [...vehicleMaps.values()],
    projectiles: [...projectiles.values()], particleEffectMaps: effectMaps, maps, events,
    inputs: [...inputs.values()].sort((a, b) => a.name.localeCompare(b.name))};

  const lines = ['# Halo 3 interaction inventory', '',
    'Generated by `node desktop/tools/audit-halo3-interactions.cjs`. Recheck without writing with `--check`.', '',
    'This is a mapping and gap inventory. No interaction is promoted to native-verified by this audit. See [implementation status](implementation.md) for connected consumers and validation, and [mapping notes](README.md) for evidence rules.', '',
    `**${interactions.length} interaction contracts · ${families.length} families · ${weapons.length} weapon definitions · ${vehicleMaps.size} vehicle definitions · ${projectiles.size} projectile definitions · ${maps.length} map/cache identities.**`, '',
    `The equipment/item inventory covers ${Object.keys(interactionIndex.maps).length} interaction maps; projectile effect inventories cover ${effectMaps.length} particle maps and ${Object.keys(shotIndex.maps).length} shot-effect maps. Coverage outside these sources remains explicit work.`, '',
    '## Current support-profile coverage', '', '| Installed definition | Class/type | Handheld profile | Carried camera |', '|---|---|---|---|',
    ...supportWeapons.map(w => `| ${w.id} | ${w.authored.WeaponClass}/${w.authored.WeaponName} | ${w.runtime.profile || 'missing'} | ${w.runtime.supportCamera ? 'present' : 'missing'} |`), '',
    '## Required interaction contracts', ''];
  for (const f of families) {
    lines.push(`### ${f.name}`, '', `Evidence: ${f.evidence.map(e => '`' + e + '`').join(', ')}.`, '',
      `Signals: ${f.signals.join(', ')}. These name possible evidence sources; event payload semantics still need verification for each transition.`, '',
      '| ID | Priority | Interaction | Required mapping / acceptance |', '|---|---|---|---|',
      ...f.interactions.map(i => `| ${i.id} | ${i.priority} | ${clean(i.title)} | ${clean(i.contract)} |`), '');
  }
  lines.push('## Every installed weapon definition', '',
    'A missing handheld profile can be intentional for a vehicle gun, horn, AI weapon or map device. It is not by itself proof that the dedicated consumer is absent. “Mapped” below counts map tag entries in the handheld animation registry.', '',
    '| Definition | Families | Profile | Mapped / occurrences | Canonical tag |', '|---|---|---|---|---|',
    ...weapons.map(w => `| ${w.id} | ${w.families.join(', ')} | ${w.runtime.profile || 'none'} | ${w.runtime.mappedOccurrences}/${w.occurrences.length} | ${w.canonicalSource.map}:${w.canonicalSource.tagIndex} |`), '',
    'Full paths, exact map hashes/tag IDs, weapon flags, barrel projectile references, vehicle seats, equipment items and source hashes are in [inventory.json](inventory.json).', '',
    '## Map coverage', '', '| Cache | Weapon tags | Interaction items | Shot effects | Projectile particles |', '|---|---|---|---|---|',
    ...maps.map(m => `| ${m.name} | ${m.weaponTags} | ${m.interactionAsset ? 'present' : 'absent'} | ${m.shotEffects ? 'present' : 'absent'} | ${m.projectileParticles ? 'present' : 'absent'} |`), '',
    '## Film event dictionary', '', '| Event ID | Name | Payload bytes | References | Native apply RVA |', '|---|---|---|---|---|',
    ...events.map(e => `| ${e.type} | ${e.name} | ${e.payloadBytes} | ${e.referenceCount} | ${e.applyRva} |`), '',
    '## Verified code locations', '', ...evidence.map(e => '- `' + e.file + ':' + e.line + '`: ' + clean(e.needle)), '',
    '## Limits', '', ...report.findings.caveats.map(c => '- ' + c), '');
  const artifacts = new Map([['inventory.json', JSON.stringify(report, null, 2) + '\n'], ['inventory.md', lines.join('\n')]]);
  if (process.argv.includes('--check')) {
    for (const [name, body] of artifacts) {
      const saved = fs.readFileSync(path.join(output, name), 'utf8');
      if (saved !== body) throw Error('Stale generated audit: ' + name + ' (saved ' + sha(saved) + ', current ' + sha(body) + '). Regenerate after source changes.');
    }
  } else {
    fs.mkdirSync(output, {recursive: true});
    for (const [name, body] of artifacts) fs.writeFileSync(path.join(output, name), body);
  }
  console.log(JSON.stringify({status: process.argv.includes('--check') ? 'checked' : 'written', ...report.counts, sourceFilesVerified: inputs.size, output}));
} finally { archive.close(); }
