'use strict';

// Rebind source-verified Spartan seat clips to each installed MCC map's jmad
// indices. A matching animation name alone is insufficient: every copied
// decoded resource must match the map-local compressed bytes by SHA-256.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const auditDir = path.join(root, 'desktop/tools/fixtures/vehicle-seat-audit');
const assetDir = path.join(root, 'desktop/web/slice/assets');
const armoryHash = '326de8512b08f441f795d21d00f450c3c08db99717915153d1a81c7b2c715a4c';
const armoryFile = `vehicle-seats-${armoryHash}.json`;
let baselineBytes = fs.readFileSync(path.join(assetDir, armoryFile));
const baseline = JSON.parse(baselineBytes);
const armoryAudit = JSON.parse(fs.readFileSync(path.join(auditDir, 'armory.json')));
assert.equal(baseline.schema, 'halo3-authored-seat-animations/v1');
assert.equal(baseline.mapSha256, armoryHash);
assert.equal(armoryAudit.mapSha256, armoryHash);
// Seat transition selection (vehicle-seats.js) needs every map-graph clip name,
// including clips that were not decoded; the baseline graph lists only decoded ones.
const armoryNames = armoryAudit.graph.animations.map(a => a.name);
if (JSON.stringify(baseline.graphAnimationNames) !== JSON.stringify(armoryNames)) {
  baseline.graphAnimationNames = armoryNames;
  baselineBytes = Buffer.from(JSON.stringify(baseline));
  fs.writeFileSync(path.join(assetDir, armoryFile), baselineBytes);
}
assert.equal(baseline.source.defaultModel.exactChecksumMatch, true);

// A selected-map export must retain other maps. Runtime selects by the loaded
// map hash; exporting one newly discovered film must not remove prior routes.
const indexPath = path.join(assetDir, 'vehicle-seats-index.json');
const index = fs.existsSync(indexPath)
  ? JSON.parse(fs.readFileSync(indexPath, 'utf8'))
  : {schema: 'halo3-seat-assets-index/v1', maps: {}};
assert.equal(index.schema, 'halo3-seat-assets-index/v1');
for (const [hash, entry] of Object.entries(index.maps)) {
  assert.match(hash, /^[a-f0-9]{64}$/);
  if (hash === armoryHash) continue; // re-registered from the baseline below
  for (const [fileKey, hashKey] of [['file', 'sha256'], ['eliteFile', 'eliteSha256']]) {
    if (!entry[fileKey] && fileKey === 'eliteFile') continue;
    assert.equal(path.basename(entry[fileKey]), entry[fileKey], 'Asset path must remain in the asset directory');
    const bytes = fs.readFileSync(path.join(assetDir, entry[fileKey]));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), entry[hashKey], `Existing ${hash} asset changed`);
    const existing = JSON.parse(bytes);
    assert.equal(fileKey === 'eliteFile' ? existing.sourceMapHash : existing.mapSha256,
      hash, `Existing ${hash} asset belongs to another map`);
  }
}
index.maps[armoryHash] = {file: armoryFile, sha256: crypto.createHash('sha256').update(baselineBytes).digest('hex')};
const fixtureSeats = {
  shrine: [[1529, 0, 243], [1687, 0, 74], [1303, 0, 4791], [2306, 1, 16806]],
  riverworld: [],
  sidewinder: []
};
const fixtureIkMarkers = {
  1529: ['left_hand_wheel_grip_mc', 'right_hand_wheel_grip_mc'],
  1687: ['gunner_left_hand', 'gunner_right_hand', 'gunner_left_foot', 'gunner_right_foot'],
  1303: ['left_hand', 'right_hand', 'left_foot', 'right_foot']
};

function recordFor(audit, animation) {
  const group = audit.graph.resourceGroups[animation.ResourceGroupIndex];
  return group?.members[animation.ResourceGroupMemberIndex];
}
function markerValid(vehicle, name) {
  const group = vehicle.markers[name];
  return Array.isArray(group) && group.length > 0 && group.every(m =>
    Number.isInteger(m.NodeIndex) && m.NodeIndex >= 0 && m.NodeIndex < vehicle.renderNodeCount &&
    m.position.length === 3 && m.position.every(Number.isFinite) &&
    m.rotation.length === 4 && m.rotation.every(Number.isFinite));
}

function buildEliteSeatAsset(audit) {
  const decoded = JSON.parse(fs.readFileSync(path.join(auditDir, 'shrine-elite-mongoose-idle.json')));
  const graph = audit.eliteGraph;
  const model = JSON.parse(fs.readFileSync(path.join(assetDir, 'elite-icebox-base.json')));
  const mode = graph.modes.find(item => item.name === 'mongoose_d');
  const route = mode?.weaponClasses.find(item => item.label === 'any')
    ?.weaponTypes.find(item => item.label === 'any')?.actions.find(item => item.label === 'idle' && item.GraphIndex === -1);
  assert(route, 'Shrine Elite Mongoose driver idle route missing');
  const source = graph.animations[route.Animation], clip = decoded.clips.find(item => item.animationIndex === route.Animation);
  assert(source && clip, 'Shrine Elite Mongoose driver clip missing');
  assert.equal(source.name, 'mongoose_d:any:idle');
  assert.equal(source.animationType, 'Base');
  assert.equal(decoded.schema, 'halo3-decoded-poses/v1');
  assert.equal(decoded.sourceMapHash, audit.mapSha256);
  assert.equal(decoded.graphTagId, graph.tagId);
  assert.equal(clip.graphTagId, graph.tagId);
  assert.equal(clip.name, source.name);
  assert.equal(clip.frameCount, source.frames);
  assert.equal(clip.nodeCount, source.nodes);
  assert.equal(clip.nodeListChecksum, source.NodeListChecksum);
  assert.equal(clip.resourceGroupIndex, source.ResourceGroupIndex);
  assert.equal(clip.resourceGroupMemberIndex, source.ResourceGroupMemberIndex);
  assert.equal(clip.rawSha256, recordFor({graph}, source).sha256);
  assert.equal(clip.rawBytes, recordFor({graph}, source).bytes);
  assert.equal(clip.nodeCount, 55);
  assert.equal(clip.poses.length, clip.frameCount);
  assert.deepEqual(decoded.skeleton.map(node => [node.name, node.parentIndex]),
    graph.skeleton.map(node => [node.name, node.parent]));
  assert.deepEqual(decoded.skeleton.map(node => [node.name, node.parentIndex]),
    model.bones.map(node => [node.name, node.parent]));
  assert.deepEqual(graph.defaultModel.nodes, decoded.skeleton.map(node => node.name));
  const values = new Float32Array(clip.frameCount * clip.nodeCount * 8);
  for (let frame = 0; frame < clip.frameCount; frame++) {
    assert.equal(clip.poses[frame].length, clip.nodeCount);
    for (let bone = 0; bone < clip.nodeCount; bone++) {
      const pose = clip.poses[frame][bone], offset = (frame * clip.nodeCount + bone) * 8;
      assert.equal(pose.t?.length, 3);
      assert.equal(pose.r?.length, 4);
      assert(pose.t.every(Number.isFinite) && pose.r.every(Number.isFinite) && Number.isFinite(pose.s));
      values.set(pose.t.map(value => value * .01), offset);
      values.set(pose.r, offset + 3);
      values[offset + 7] = pose.s;
    }
  }
  const asset = {
    schema: 'halo3-elite-seat-poses/v1', sourceMapHash: audit.mapSha256,
    graphTagId: graph.tagId, graphTag: decoded.graphTag,
    defaultModel: {tagId: graph.defaultModel.tagId, tag: graph.defaultModel.tag,
      checksum: graph.defaultModel.Checksum},
    skeleton: decoded.skeleton.map(node => ({name: node.name, parent: node.parentIndex})),
    routes: [{mode: mode.name, weaponClass: 'any', weaponType: 'any', action: 'idle',
      animationIndex: route.Animation}],
    clips: {[source.name]: {animationIndex: clip.animationIndex, name: clip.name,
      frameCount: clip.frameCount, nodeCount: clip.nodeCount,
      nodeListChecksum: clip.nodeListChecksum, resourceSha256: clip.rawSha256,
      resourceBytes: clip.rawBytes, frameInfoType: clip.frameInfoType,
      staticCodec: clip.staticCodec, animatedCodec: clip.animatedCodec,
      values: Buffer.from(values.buffer).toString('base64')}},
    phase: 'film-clock/30fps-reconstruction', nativeVerified: false,
    limitations: 'Recorded film does not provide the active animation graph phase, transition, seat-dependent IK solve, or final engine bone transforms.'
  };
  const file = `vehicle-seats-elite-${audit.mapSha256}.json`;
  const bytes = Buffer.from(JSON.stringify(asset));
  fs.writeFileSync(path.join(assetDir, file), bytes);
  return {file, sha256: crypto.createHash('sha256').update(bytes).digest('hex')};
}

for (const map of process.argv.slice(2).length ? process.argv.slice(2) : ['shrine', 'riverworld', 'sidewinder']) {
  assert(/^[A-Za-z0-9_]+$/.test(map), `Unsafe map name ${map}`);
  const audit = JSON.parse(fs.readFileSync(path.join(auditDir, `${map}.json`)));
  assert.equal(audit.schema, 'halo3-vehicle-seat-source-audit/v1');
  assert.equal(audit.map, `${map}.map`);
  assert.match(audit.mapSha256, /^[a-f0-9]{64}$/);
  assert.equal(audit.graph.defaultModel.tag, baseline.source.defaultModel.name);
  assert.equal(audit.graph.defaultModel.Checksum, armoryAudit.graph.defaultModel.Checksum);
  assert.deepEqual(audit.graph.defaultModel.nodes, armoryAudit.graph.defaultModel.nodes);
  assert.deepEqual(audit.graph.skeleton.map(n => [n.name, n.parent]),
    baseline.graph.SkeletonNodes.map(n => [n.Name, n.ParentNodeIndex]));

  const localAnimations = new Map(audit.graph.animations.map(a => [a.name, a]));
  assert.equal(localAnimations.size, audit.graph.animations.length, 'Duplicate source animation name');
  let verifiedRawClips = 0;
  const verifiedNames = new Set(), unavailableClips = [];
  for (const record of baseline.source.records) {
    assert.equal(record.status, 'decoded');
    const local = localAnimations.get(record.name);
    const member = local && recordFor(audit, local);
    const reason = !local ? 'absent-from-map-graph' : !member ? 'map-resource-unavailable'
      : member.sha256 !== record.sha256 || member.bytes !== record.bytes
        || local.frames !== record.frames || local.nodes !== record.nodes || local.animationType !== record.animationType
        ? 'map-resource-requires-independent-decode' : null;
    if (reason) { unavailableClips.push({name: record.name, reason}); continue; }
    verifiedNames.add(record.name);
    verifiedRawClips++;
  }

  const modes = structuredClone(baseline.graph.Modes).filter(mode => audit.graph.modes.some(m => m.name === mode.Name));
  let checkedRoutes = 0;
  for (const mode of modes) {
    const localMode = audit.graph.modes.find(m => m.name === mode.Name);
    assert(localMode, `Missing map-local seat mode ${mode.Name}`);
    for (const weaponClass of mode.WeaponClass) for (const weaponType of weaponClass.WeaponType) {
      weaponType.Set.Actions = weaponType.Set.Actions.filter(action => {
        const canonicalName = baseline.source.records.find(r => r.index === action.Animation)?.name;
        if (!verifiedNames.has(canonicalName)) return false;
        const localAction = localMode.weaponClasses.find(c => c.label === weaponClass.Label)
          ?.weaponTypes.find(t => t.label === weaponType.Label)
          ?.actions.find(a => a.label === action.Label && a.GraphIndex === action.GraphIndex);
        if (!localAction || audit.graph.animations[localAction.Animation]?.name !== canonicalName) return false;
        action.Animation = localAction.Animation;
        checkedRoutes++;
        return true;
      });
    }
  }

  const resources = {};
  for (const decoded of Object.values(baseline.resources)) {
    if (!verifiedNames.has(decoded.name)) continue;
    const local = localAnimations.get(decoded.name);
    assert(local, `Missing decoded clip ${decoded.name}`);
    assert.equal(recordFor(audit, local).sha256,
      baseline.source.records.find(r => r.name === decoded.name)?.sha256);
    resources[local.index] = {...decoded, index: local.index};
  }

  // Armory has no Elephant. Shrine's behemoth seat clips are decoded from the
  // map itself and must match the map-local raw member bytes, like the above.
  // Map-local seat clips the Armory baseline cannot supply (Shrine's pinned
  // Elephant export, or export-vehicle-seat-local-clips.cjs for other maps).
  const localRecords = [];
  const localPath = path.join(auditDir, map === 'shrine' ? `${map}-elephant-seat-resources.json` : `${map}-seat-resources.json`);
  if (map === 'shrine') assert(fs.existsSync(localPath), 'Shrine Elephant seat resources missing');
  if (fs.existsSync(localPath)) {
    const local = JSON.parse(fs.readFileSync(localPath));
    assert.equal(local.schema, 'installed-animation-seat-resources/v1');
    assert.equal(local.mapSha256, audit.mapSha256);
    assert.equal(local.graphTagId, audit.graph.tagId);
    const touchedModes = new Set();
    for (const record of local.records) {
      const animation = audit.graph.animations[record.index];
      const member = animation && recordFor(audit, animation);
      assert.equal(animation?.name, record.name);
      assert.equal(record.status, 'decoded');
      assert(member && member.sha256 === record.sha256 && member.bytes === record.bytes, `Map-local bytes differ for ${record.name}`);
      assert(animation.frames === record.frames && animation.nodes === record.nodes && animation.animationType === record.animationType);
      const resource = local.resources[record.index];
      assert(resource?.name === record.name && resource.index === record.index && resource.frames === record.frames && resource.nodes === record.nodes);
      if (resources[record.index]) { assert.equal(resources[record.index].name, record.name); continue; }
      resources[record.index] = resource;
      localRecords.push({...record, source: 'map-local-independent-decode'});
      for (const m of audit.graph.modes) if (m.weaponClasses.some(c => c.weaponTypes.some(t => t.actions.some(a => a.Animation === record.index)))) touchedModes.add(m.name);
    }
    const decodedAction = a => resources[a.Animation]?.name === audit.graph.animations[a.Animation]?.name;
    for (const name of touchedModes) {
      const localMode = audit.graph.modes.find(m => m.name === name);
      let mode = modes.find(m => m.Name === name);
      if (!mode) { mode = {Name: name, WeaponClass: []}; modes.push(mode); }
      for (const c of localMode.weaponClasses) {
        let weaponClass = mode.WeaponClass.find(x => x.Label === c.label);
        if (!weaponClass) { weaponClass = {Label: c.label, WeaponType: []}; mode.WeaponClass.push(weaponClass); }
        for (const t of c.weaponTypes) {
          let weaponType = weaponClass.WeaponType.find(x => x.Label === t.label);
          if (!weaponType) { weaponType = {Label: t.label, Set: {Actions: []}}; weaponClass.WeaponType.push(weaponType); }
          for (const a of t.actions.filter(decodedAction)) {
            if (weaponType.Set.Actions.some(x => x.Label === a.label && x.GraphIndex === a.GraphIndex)) continue;
            weaponType.Set.Actions.push({Label: a.label, GraphIndex: a.GraphIndex, Animation: a.Animation});
            checkedRoutes++;
          }
        }
      }
    }
  }

  const source = structuredClone(baseline.source);
  source.file = path.join('C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps', `${map}.map`);
  source.mapSha256 = audit.mapSha256;
  source.graphIndex = audit.graph.tagId;
  source.defaultModel.index = audit.graph.defaultModel.tagId;
  source.records = source.records.filter(record => verifiedNames.has(record.name)).map(record => {
    const local = localAnimations.get(record.name);
    return {...record, index: local.index, resourceGroup: local.ResourceGroupIndex,
      member: local.ResourceGroupMemberIndex};
  }).concat(localRecords);
  const graph = {...baseline.graph,
    SkeletonNodes: baseline.graph.SkeletonNodes,
    Animations: audit.graph.animations.map(a => ({Name: a.name,
      AnimationData: {FrameCount: a.frames, NodeCount: a.nodes, AnimationType: a.animationType}})),
    Modes: modes};

  const seatDiagnostics = audit.vehicles.flatMap(vehicle => vehicle.seats.map(seat => {
    const mode = modes.find(m => m.Name === seat.label);
    const actions = mode?.WeaponClass.find(c => c.Label === 'any')
      ?.WeaponType.find(t => t.Label === 'any')?.Set.Actions ?? [];
    const playbackAction = actions.find(a => a.Label === 'idle' && a.GraphIndex === -1)
      ?? actions.find(a => a.Label === 'enter' && a.GraphIndex === -1);
    const decoded = resources[playbackAction?.Animation];
    return {tagId: vehicle.tagId, vehicleTag: vehicle.tag, seatIndex: seat.index, label: seat.label,
      marker: seat.marker, entryMarker: seat.entryMarker,
      markerValid: markerValid(vehicle, seat.marker), entryMarkerValid: markerValid(vehicle, seat.entryMarker),
      markerNodes: (vehicle.markers[seat.marker] ?? []).map(m => m.NodeIndex),
      entryMarkerNodes: (vehicle.markers[seat.entryMarker] ?? []).map(m => m.NodeIndex),
      playbackRoute: playbackAction?.Label ?? null,
      clip: decoded?.name ?? null,
      supported: Boolean(decoded && markerValid(vehicle, seat.marker))};
  }));
  const fixtures = (fixtureSeats[map] ?? []).map(([tagId, seatIndex, tick]) => {
    const vehicle = audit.vehicles.find(v => v.tagId === tagId);
    const seat = seatDiagnostics.find(s => s.tagId === tagId && s.seatIndex === seatIndex);
    assert(vehicle && seat, `Missing QA seat ${tagId}:${seatIndex}`);
    const ikMarkers = (fixtureIkMarkers[tagId] ?? []).map(name => ({
      name, valid: markerValid(vehicle, name), transforms: vehicle.markers[name] ?? []
    }));
    assert(ikMarkers.every(marker => marker.valid), `Missing authored hand/foot target on ${tagId}`);
    return {...seat, tick,
      markerTransforms: vehicle.markers[seat.marker], entryMarkerTransforms: vehicle.markers[seat.entryMarker],
      ikMarkers};
  });
  const coverage = {schema: 'halo3-vehicle-seat-coverage/v1', map, mapSha256: audit.mapSha256,
    graphTagId: audit.graph.tagId, defaultModelTagId: audit.graph.defaultModel.tagId,
    sourceVehicleTags: audit.vehicles.length, verifiedRawClips, decodedClips: Object.keys(resources).length,
    checkedRoutes, supportedSeatDefinitions: seatDiagnostics.filter(s => s.supported).length,
    unavailableClips,
    seatDefinitions: seatDiagnostics,
    fixtures,
    limitations: [
      'The catalog selects authored idle or enter clips; film-frame seat animation phase, transition, IK and runtime final node pose are not captured.',
      'Authored hand/foot target marker groups are present for the Warthog and Mongoose fixtures, but the film-frame vehicle node pose, target selection and native vehicle-dependent IK solve are not captured.',
      map === 'shrine'
        ? 'The Shrine Elite Mongoose driver has one decoded authored idle clip with reconstructed phase; other Elite seats and passenger routes remain unsupported without matching decoded Elite clips.'
        : 'Elite seat clips have not been decoded for this map; the supported seat count describes Spartan resources only.',
      'An ordinary Warthog or Mongoose passenger has no confirmed recorded occupancy in the inspected Shrine and Riverworld films.'
    ]};
  const asset = {...baseline, mapSha256: audit.mapSha256, source, graph, resources,
    graphAnimationNames: audit.graph.animations.map(a => a.name),
    limitations: `${baseline.limitations} Map-local animation indices and raw bytes verified; runtime seat phase, transition and IK remain unverified.`};
  const file = `vehicle-seats-${audit.mapSha256}.json`;
  const bytes = Buffer.from(JSON.stringify(asset));
  fs.writeFileSync(path.join(assetDir, file), bytes);
  index.maps[audit.mapSha256] = {...index.maps[audit.mapSha256], file, sha256: crypto.createHash('sha256').update(bytes).digest('hex')};
  if (map === 'shrine') {
    const elite = buildEliteSeatAsset(audit);
    index.maps[audit.mapSha256].eliteFile = elite.file;
    index.maps[audit.mapSha256].eliteSha256 = elite.sha256;
    coverage.eliteMongooseDriver = {seatTagId: 1303, mode: 'mongoose_d',
      animationIndex: 1075, graphTagId: audit.eliteGraph.tagId,
      skeletonNodes: audit.eliteGraph.skeleton.length, asset: elite.file,
      status: 'source-backed-pose/reconstructed-phase'};
  }
  fs.writeFileSync(path.join(assetDir, `vehicle-seats-coverage-${map}.json`),
    JSON.stringify(coverage, null, 2) + '\n');
  console.log(`${map}: ${verifiedRawClips} raw clips, ${Object.keys(resources).length} usable clips, ${checkedRoutes} routes, ${coverage.supportedSeatDefinitions}/${seatDiagnostics.length} supported seat definitions`);
}

fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
console.log(`Seat asset index: ${Object.keys(index.maps).length} map hashes.`);
