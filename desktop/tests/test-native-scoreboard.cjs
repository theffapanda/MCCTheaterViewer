'use strict';
// Native end-of-game scoreboard: open timing, row order, places, scores.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const {openArchive} = require('../tools/asset-archive.cjs');
const {patchWorkerScoreboard} = require('../tools/worker-scoreboard-patch.cjs');
const {patchWorkerRoundTimeLimit} = require('../tools/worker-round-time-limit-patch.cjs');
const {patchWorkerInfiniteAmmo} = require('../tools/worker-infinite-ammo-patch.cjs');
const {patchWorkerAppearance} = require('../tools/worker-appearance-patch.cjs');
const N = require('../web/native-scoreboard.js');
const layout = require('../web/slice/assets/native-scoreboard-screen.json');

// statborg row: [clock, order, s0..s10, flag]
const stats = (clock, s0, s1, kills, deaths, flag = 0, s7 = 0) => [clock, 0, s0, s1, kills, deaths, 0, 0, 0, s7, 0, 0, 0, flag];
const replay = teams => ({
  rate: {value: 60},
  gameVariant: {teamsEnabled: teams, roundCount: 1},
  players: [{slot: 0, identifier: 'a', gamertag: 'Alpha', serviceTag: 'AA'}, {slot: 1, identifier: 'b', gamertag: 'Bravo', serviceTag: ''},
    {slot: 2, identifier: 'c', gamertag: 'Charlie', serviceTag: 'CC'}],
  tracks: [
    {playerId: 'a', start: [0, 0], team: 0, appearance: [{key: [0, 0], channels: [4, 1, 2], fields: [12, 3, 1, 4, 1, 2]}]},
    {playerId: 'b', start: [0, 0], team: 1, appearance: [{key: [0, 0], channels: [19, 1, 2]}]},
    {playerId: 'c', start: [0, 0], team: 1, appearance: [{key: [0, 0], channels: [99, 1, 2]}]}],
  combat: {schema: 'halo3-combat-scoreboard/v1', finalized: [500, 0],
    roundStates: [[0, 0, 1, 0], [500, 0, 3, 0]],
    // Round end commits the in-round score into the game total (flag set).
    playerStats: {a: [stats(0, 0, 0, 0, 0), stats(490, 10, 10, 10, 3, 1)], b: [stats(490, 10, 10, 10, 5, 1)], c: [stats(490, 4, 4, 4, 9, 1)]},
    teamStats: {0: [stats(490, 10, 10, 10, 3, 1)], 1: [stats(490, 14, 14, 14, 14, 1)]}}
});

// Opens one game second (60 ticks) after leaving the round, never before.
assert.equal(N.sample(replay(false), 499).visible, false);
assert.equal(N.sample(replay(false), 559).reason, 'out-of-round-timer');
const ffa = N.sample(replay(false), 560);
assert.equal(ffa.visible, true);
assert.equal(ffa.elapsedMs, 0);
// FFA: finished game sorts by total score (stat 1, plus uncommitted stat 0),
// then kills, then fewer deaths; ties share the place text.
assert.deepEqual(ffa.rows.map(r => r.id), ['a', 'b', 'c']);
assert.deepEqual(ffa.rows.map(r => r.placeIndex), [0, 0, 2]);
assert.deepEqual(ffa.rows.map(r => r.score), [10, 10, 4]);
assert.deepEqual(ffa.rows.map(r => r.tint), [{table: 'player', index: 4}, {table: 'player', index: 19}, {table: 'player', index: 99}]);
assert.ok(ffa.rows.every(r => r.placeVisible));
// Player rows carry the recorded emblem info (fg, bg, flags, 3 palette colors).
assert.deepEqual(ffa.rows.map(r => r.emblemFields), [[12, 3, 1, 4, 1, 2], null, null]);
// Team game: team header row first, then its players; places on teams only.
const team = N.sample(replay(true), 600);
assert.deepEqual(team.rows.map(r => r.type + ':' + (r.id ?? r.team)), ['team:1', 'player:b', 'player:c', 'team:0', 'player:a']);
assert.deepEqual(team.rows.filter(r => r.placeVisible).map(r => r.placeIndex), [0, 1]);
assert.deepEqual(team.rows.map(r => r.tint.table), ['team', 'team', 'team', 'team', 'team']);
// Back in round hides it again; round count > 1 selects the round_score group.
const twoRounds = replay(false); twoRounds.gameVariant.roundCount = 3; twoRounds.combat.roundStates.push([700, 0, 1, 0]);
assert.equal(N.sample(twoRounds, 600).group, 'round_score');
assert.equal(N.sample(twoRounds, 700).visible, false);
// Uncommitted stats add the in-round score to the game total.
const open = replay(false); open.combat.playerStats.a.push(stats(495, 10, 25, 10, 3, 0));
assert.equal(N.sample(open, 600).rows.find(r => r.id === 'a').score, 35);

// Layout and strings come from H3EK.
assert.equal(layout.schema, 'halo3-native-scoreboard-screen/v2');
// Sprite frames index bitmaps directly (no sequences, 140A011A0): the row
// hilites use scoreboard_ui bitmap 1, the round_score rows player_ui 1/2.
const skinBitmap = (skin, name) => layout.skins[skin].bitmaps.find(b => b.name === name);
assert.equal(skinBitmap('score', 'top_hilite').frame, 1);
assert.equal(layout.bitmaps[skinBitmap('score', 'top_hilite').bitmap].images.length, 2);
assert.equal(layout.bitmaps['ui\\halox\\scoreboard\\player_ui'].images.map(i => i.width).join(), '352,427,427');
assert.ok(Object.values(layout.bitmaps).every(b => b.sequences === 0));
assert.equal(layout.bitmaps['ui\\halox\\pregame_lobby\\line_ui'].images[0].view, 'srgb');
assert.equal(layout.output.encode, 'srgb');
assert.deepEqual([layout.emblem.count, layout.emblem.width, layout.emblem.view], [80, 64, 'unorm']);
assert.deepEqual(layout.screen.bounds, {top: -293, left: -176, bottom: 280, right: 176});
assert.deepEqual(layout.strings.places.slice(0, 3), ['1', '2', '3']);
assert.equal(layout.strings.teams[0], 'Red Team');
assert.equal(layout.tints.bitmapPlayer.length, 30);
assert.deepEqual(layout.fade.keyframes.map(k => [k.ms, k.argb[0]]), [[0, 0], [125, 0], [250, 1]]);
// Row hilites hold standard_list_bitmaps' ambient-unfocused color (sidebar\invisible).
assert.equal(layout.unfocusedAlpha[skinBitmap('score', 'top_hilite').animation], 0);
assert.equal(layout.unfocusedAlpha[skinBitmap('score', 'base_color').animation], undefined);
// MCC Theater's film title; the dead bitmap draws at its own 26x26 size.
assert.equal(layout.strings.title, 'Players (Film)');
assert.equal(skinBitmap('score', 'dead').flags.includes('scale to fit bounds'), false);
assert.deepEqual(layout.bitmaps[skinBitmap('score', 'dead').bitmap].images.map(i => [i.width, i.height, i.view]), [[26, 26, 'srgb']]);

// The packaged worker keeps engine round state, all statborg channels and
// the variant round count.
const archive = openArchive(path.resolve(__dirname, '../generated/assets.zip'));
let worker;
try { worker = archive.read('decoder-worker.js').toString('utf8'); } finally { archive.close(); }
const patched = patchWorkerScoreboard(patchWorkerRoundTimeLimit(patchWorkerInfiniteAmmo(patchWorkerAppearance(worker))));
assert.equal(patchWorkerScoreboard(patched), patched);
const marker = '"tools/combat-scoreboard.cjs": function(module, exports, require, __dirname) {';
// The packaged worker keeps desktop/web's CRLF line endings.
const source = patched.replaceAll('\r\n', '\n'), start = source.indexOf(marker), end = source.indexOf('\n},\n"', start);
const mod = {exports: {}};
vm.runInNewContext(source.slice(start + marker.length, end), {module: mod, exports: mod.exports});
const board = mod.exports.createScoreboard();
const roster = new Map([[0, {identifier: 'a'}]]);
const channels = n => ({signedChannels: [...Array(11)].map((_, i) => n + i), flag: 1});
board.consume({gameStateEntity: 0, gameState: {2: {value: 1}}, sourceBit: 1}, null, [10, 0], roster, new Map());
board.consume({gameStateEntity: 12, type: 3, gameState: {0: channels(5), 16: channels(7), 24: {flag: 1}}, sourceBit: 2}, null, [20, 0], roster, new Map());
board.consume({gameStateEntity: 0, gameState: {2: {value: 3}}, sourceBit: 3}, null, [30, 0], roster, new Map());
const data = JSON.parse(JSON.stringify(board.data)); // leave the VM realm
assert.deepEqual(data.roundStates, [[10, 0, 1, 1], [30, 0, 3, 3]], 'round state survives statborg finalization');
assert.deepEqual(data.playerStats.a[0], [20, 0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 1]);
assert.deepEqual(data.teamStats[0][0].slice(-2), [17, 1]);
console.log('Native end-of-game scoreboard timing, ordering and worker data passed.');
