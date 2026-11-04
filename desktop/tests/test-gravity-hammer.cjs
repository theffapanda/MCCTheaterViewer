'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const web = path.resolve(__dirname, '../web');
const weapons = JSON.parse(fs.readFileSync(path.join(web, 'animated/weapons.json')));
const metadata = JSON.parse(fs.readFileSync(path.join(web, 'animated/action-metadata.json')));
const profile = weapons.profiles.find(p => p.id === 'gravity-hammer');
const actions = metadata.profiles['gravity-hammer'];
assert.equal(profile.ammoMode, 'battery');
assert.equal(actions.ammoMode, 'battery');
assert.equal(actions.actionClips.fire, 'first_person melee_lunge.JMM');
assert.ok(actions.meleeClips.every(clip => actions.clips[clip]));

const sandbox = { HaloRoster: { forReplay: () => ({ atSlot: () => ({ identifier: 1, epoch: 1 }) }) } };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(web, 'weapon-actions.js'), 'utf8'), sandbox);
const timeline = sandbox.HaloWeaponActions;
const registry = { maps: { map: { tags: { 4533: 'gravity-hammer' } } } };
const row = (clock, charge) => ({ key: [clock, 0], primary: 0, weapons: [{ tagIndex: 4533, loaded: 0, reserve: 0, batteryPercent: charge }] });
function replay({ inventory = [row(0, 100)], events = [], inputs = [] } = {}) {
  return { map: { sha256: 'map' }, tracks: [{ id: 1, playerId: 1, slot: 0, datum: 7, lifetime: 'life', start: [0, -1], inventory }], events, playerInputFrames: inputs, combat: { damageEvents: [] } };
}
const fire = { name: 'weapon_fire', clock: 10, order: 0, participants: [{ datum: 7 }], payload: { weaponDefinition: { tagIndex: 4533 } } };
const firedTimeline = timeline.create(replay({ events: [fire] }), registry, metadata);
const fired = firedTimeline.sample(1, 10).action;
assert.equal(fired.kind, 'fire');
assert.equal(fired.clip, 'first_person melee_lunge.JMM');
assert.equal(fired.source, 'event');

const chargeDrop = timeline.create(replay({ inventory: [row(0, 100), row(10, 90)] }), registry, metadata).sample(1, 10).action;
assert.equal(chargeDrop.clip, 'first_person melee_lunge.JMM');
assert.equal(chargeDrop.source, 'battery-decrement');
assert.equal(chargeDrop.reconstructed, true);
assert.equal(timeline.create(replay({ inventory: [row(0, 100), row(10, 90)], events: [fire] }), registry, metadata).all.filter(a => a.kind === 'fire').length, 1);

const melee = { name: 'unit_melee_initiate', clock: 10, order: 0, participants: [{ datum: 7 }], payload: {} };
assert.match(timeline.create(replay({ events: [melee] }), registry, metadata).sample(1, 10).action.clip, /melee_strike_[12]/);
const inputs = [
  { key: [0, 0], update: 1, actions: [{ player: 0, controls: 0, sourceBit: 1 }] },
  { key: [10, 0], update: 2, actions: [{ player: 0, controls: 32, sourceBit: 2 }] }
];
const missed = timeline.create(replay({ inputs }), registry, metadata).sample(1, 10).action;
assert.match(missed.clip, /melee_strike_[12]/);
assert.equal(missed.source, 'recorded-player-control');
assert.equal(missed.reconstructed, true);
assert.equal(missed.sounds.length, 1);
assert.equal(timeline.create(replay({ events: [fire], inputs }), registry, metadata).all.filter(a => a.kind === 'melee').length, 0);

// The installed hammer graph has a body lunge resource without an exported
// body clip. Confirm the renderer can reach that native route.
const archive = require('../tools/asset-archive.cjs').openArchive(path.resolve(__dirname, '../generated/assets.zip'));
let bodyActions, scene, audioIndex, interactionAssets, mapWeapons;
try {
  bodyActions = JSON.parse(archive.read('slice/assets/gravity-hammer-animations.json')).nativeBodyActions;
  scene = JSON.parse(archive.read('audio/map-ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6.json'));
  audioIndex = JSON.parse(archive.read('audio/index.json'));
  interactionAssets = JSON.parse(archive.read('animated/interactions/ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6.json'));
  mapWeapons = JSON.parse(archive.read('animated/map-weapons.json'));
}
finally { archive.close(); }
const interactions = require('../web/interactions.js');
const profileModes = new Map(weapons.profiles.map(p => [p.id, p.ammoMode || 'magazine']));
const ammoModes = Object.fromEntries(Object.entries(mapWeapons.maps[interactionAssets.mapSha256].tags)
  .map(([tag, id]) => [tag, profileModes.get(id) || 'magazine']));
assert.equal(ammoModes[4533], 'battery');
function prompts(primary, secondary) {
  const inventory = { primary: 0, weapons: [primary, secondary] };
  return interactions.sample({ assets: interactionAssets, replay: { map: { sha256: interactionAssets.mapSha256 }, tracks: [] },
    track: { datum: 7 }, position: [0, 0, 0], aim: [1, 0, 0], inventory, ammoModes, clock: 10, order: 0 }).candidates;
}
const hammer = charge => ({ tagIndex: 4533, loaded: 0, reserve: 0, batteryPercent: charge });
const rifle = (loaded, reserve = 0) => ({ tagIndex: 3691, loaded, reserve });
assert.ok(!prompts(hammer(75), rifle(32)).some(p => ['weapon-switch', 'weapons-empty', 'weapon-reload'].includes(p.kind)));
assert.ok(prompts(hammer(0), rifle(32)).some(p => p.kind === 'weapon-switch'));
assert.ok(prompts(rifle(0), hammer(75)).some(p => p.kind === 'weapon-switch' && p.tagIndex === 4533));
assert.ok(prompts(rifle(0), rifle(32)).some(p => p.kind === 'weapon-switch'));
assert.equal(bodyActions.resources[bodyActions.routes.melee_lunge.id].name, bodyActions.routes.melee_lunge.name);
const animationSource = fs.readFileSync(path.join(web, 'slice/animations.js'), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nglobalThis.OriginalAnimations=OriginalAnimations;';
const animationSandbox = { T: { MathUtils: { clamp: (x, min, max) => Math.max(min, Math.min(max, x)) } } };
animationSandbox.globalThis = animationSandbox;
vm.runInNewContext(animationSource, animationSandbox);
const library = Object.create(animationSandbox.OriginalAnimations.prototype);
library.profile = profile;
library.clips = { [fired.clip]: { duration: actions.clips[fired.clip].duration } };
library.nativeActionRoutes = bodyActions.routes;
let route = null;
library.nativeActionEvaluator = { layer: (pose, options) => { route = options; return pose; } };
library.bodyActionPose({ nodes: [], poses: [] }, fired);
assert.equal(route.id, bodyActions.routes.melee_lunge.id);
assert.equal(route.frame, 0);
assert.equal(route.weight, 1);

const audio = require('../web/replay-audio.js');
function audioReplay(input) {
  input.rate = { value: 60 };
  input.lastClock = 180;
  input.tracks[0].positions = [[0, 0, 0, 0, 0, 0, 0]];
  return input;
}
const swingCues = audio.compile(audioReplay(replay({ events: [fire] })), scene, audioIndex, firedTimeline, []).cues
  .filter(cue => cue.soundBindingSource === 'authored-hammer-melee-for-primary-lunge');
assert.equal(swingCues.length, 1);
assert.equal(scene.sounds[swingCues[0].soundTag].name, 'sound\\weapons\\gravity_hammer\\fp_hammer\\hammer_melee');
assert.ok(audioIndex.samples[swingCues[0].sample]);
const fallbackCues = audio.compile(audioReplay(replay({ events: [fire] })), scene, audioIndex, null, []).cues
  .filter(cue => cue.soundBindingSource === 'authored-hammer-melee-for-primary-lunge');
assert.equal(fallbackCues.length, 1);
const strikeCues = audio.compile(audioReplay(replay({ inputs })), scene, audioIndex, timeline.create(replay({ inputs }), registry, metadata), []).cues
  .filter(cue => cue.soundTag === '4561');
assert.equal(strikeCues.length, 1);

console.log('Gravity Hammer charge, prompt, animation and audio routes passed.');
