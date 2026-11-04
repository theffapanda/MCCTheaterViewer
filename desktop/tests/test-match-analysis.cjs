'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const data = require('../web/match-analysis-data.js');

function fixture() {
  const a = { playerId: 'a', slot: 0, lifetime: 'life-a', start: [120, 1], end: [240, 2], positions: [[120, 1, 0, 1, 2, 3]] };
  const b = { playerId: 'b', slot: 1, lifetime: 'life-b', start: [100, 1], end: [400, 2], positions: [[100, 1, 0, 4, 5, 6]] };
  const replay = {
    firstClock: 100, lastClock: 600,
    players: [{ identifier: 'a', gamertag: 'Alpha', slot: 0 }, { identifier: 'b', gamertag: 'Bravo', slot: 1 }],
    tracks: [a, b], teamSummary: [{ playerId: 'a', teams: [0] }, { playerId: 'b', teams: [1] }],
    gameVariant: { teamsEnabled: true, name: 'Team Slayer', scoreLimit: 50 },
    combat: {
      schema: 'halo3-combat-scoreboard/v1',
      players: {
        a: [[100, 1, 0, 0, 0, 0, 0], [200, 1, 2, 0, 400, 40, 2], [240, 1, 2, 1, 450, 150, 2],
          [300, 1, 3, 1, 750, 160, 3], [400, 1, 4, 1, 1000, 170, 4], [500, 1, 4, 1, 1000, 170, 3]],
        b: [[100, 1, 0, 0, 0, 0, 0], [240, 6, 1, 0, 150, 450, 1],
          [400, 2, 1, 1, 170, 1000, 1], [500, 1, 1, 1, 170, 1000, 1]]
      },
      teams: { 0: [[100, 1, 0], [200, 1, 1], [350, 1, 2], [400, 1, 3]],
        1: [[100, 1, 0], [300, 1, 2], [400, 1, 2]] }
    },
    shots: [{ clock: 200, order: 1, lifetime: 'life-a' }, { clock: 200, order: 3, lifetime: 'life-a' },
      { clock: 300, order: 1, lifetime: 'life-b' }, { clock: 300, order: 2, lifetime: 'unowned' }]
  };
  const deaths = [
    { playerId: 'a', start: [240, 2], track: a,
      killer: { playerId: 'b', knownAt: [240, 8], evidence: 'Recorded damage and kill/death counters' } },
    { playerId: 'b', start: [400, 2], track: b,
      killer: { playerId: 'a', knownAt: [400, 5], evidence: 'Recorded damage and kill/death counters' } }
  ];
  const medals = [{ playerId: 'a', key: [200, 2] }, { playerId: 'a', key: [300, 2] }, { playerId: 'b', key: [300, 3] }];
  return { replay, deaths, medals };
}

let tests = 0;
function test(name, run) {
  run(); tests++;
  console.log('PASS ' + name);
}

test('compile preserves the existing API and retains score orders and recorded shot keys', () => {
  const input = fixture(), original = JSON.stringify(input);
  const analysis = data.compile(input.replay, input);
  assert.equal(analysis.first, 100);
  assert.equal(analysis.last, 600);
  assert.equal(analysis.rate, 60);
  assert.equal(analysis.teamPlay, true);
  assert.deepEqual(analysis.series[0].rows[1], [200, 1, 1]);
  assert.deepEqual(analysis.series[0].points[1], [200, 1]);
  assert.deepEqual(analysis.players[0].shotKeys, [[200, 1], [200, 3]]);
  assert.equal(analysis.players[0].slot, 0);
  assert.deepEqual(data.latest(analysis.players[0].rows, 200, 0), analysis.players[0].rows[0]);
  assert.deepEqual(data.increments([[0, 0, 10], [1, 0, null], [2, 0, 12], [3, 0, 0], [4, 0, 1]], 2),
    [{ key: [2, 0], count: 2 }, { key: [4, 0], count: 1 }]);
  data.sample(analysis); data.reviewMoments(analysis);
  assert.equal(JSON.stringify(input), original, 'compilation and sampling must not modify replay evidence');
});

test('whole-match damage rows can be ranked without confusing zero with missing values', () => {
  const input = fixture(), analysis = data.compile(input.replay, input);
  const result = data.sampleWindow(analysis, { whole: true, end: 600 });
  assert.deepEqual(result.rows.map(row => row.damageDone), [1000, 170]);
  assert.deepEqual(result.rows.map(row => row.damageTaken), [170, 1000]);
  assert.equal(result.rows.slice().sort((a, b) => b.damageDone - a.damageDone)[0].id, 'a');
  assert.equal(result.rows.slice().sort((a, b) => b.damageTaken - a.damageTaken)[0].id, 'b');
  assert.equal(result.rows[0].score, 3);
  assert.equal('accuracy' in result.rows[0], false);
  assert.equal('assists' in result.rows[0], false);
  assert.deepEqual(data.sample(analysis), data.sampleWindow(analysis, { whole: true, end: Infinity }));
});

test('interval deltas use the recorded baseline and exclude every event at the start clock', () => {
  const input = fixture(), analysis = data.compile(input.replay, input);
  const result = data.sampleWindow(analysis, { start: 200, end: 400 });
  assert.deepEqual(result.rows.map(row => row.damageDone), [600, 170]);
  assert.deepEqual(result.rows.map(row => row.kills), [2, 1]);
  assert.deepEqual(result.rows.map(row => row.shotsFired), [0, 1]);
  assert.deepEqual(result.rows.map(row => row.medals), [1, 1]);
  assert.deepEqual(result.warnings, []);
  assert.equal(data.sampleWindow(analysis, { start: 400, end: 500 }).rows[0].score, -1,
    'score penalties are legitimate negative changes, not resets');
});

test('same-clock order applies to counters, shots, medals and delayed killer attribution', () => {
  const input = fixture(), analysis = data.compile(input.replay, input);
  const early = data.sampleWindow(analysis, { start: 100, end: 200, order: 1 });
  assert.equal(early.rows[0].kills, 2);
  assert.equal(early.rows[0].shotsFired, 1);
  assert.equal(early.rows[0].medals, 0);
  assert.equal(data.sample(analysis, 200, 2).rows[0].medals, 1);
  const unknown = data.sampleWindow(analysis, { start: 200, end: 240, order: 7 });
  assert.equal(unknown.encounters.length, 1);
  assert.equal(unknown.encounters[0].killerId, null);
  assert.deepEqual(unknown.matrix.unattributed, [1, 0]);
  assert.equal(unknown.matrix.cells[1][0], 0);
  const known = data.sampleWindow(analysis, { start: 200, end: 240, order: 8 });
  assert.equal(known.encounters[0].killerId, 'b');
  assert.deepEqual(known.encounters[0].key, [240, 2]);
  assert.equal(known.encounters[0].clock, 240);
  assert.match(known.encounters[0].evidence, /Recorded damage/);
  assert.equal(known.matrix.cells[1][0], 1);
  assert.deepEqual(known.matrix.unattributed, [0, 0]);
  assert.equal(data.sampleWindow(analysis, { start: 200, end: 240, order: 1 }).encounters.length, 0);
});

test('missing baselines, missing fields and reset counters stay unknown', () => {
  const missing = fixture();
  missing.replay.combat.players.a[0][0] = 110;
  let analysis = data.compile(missing.replay, missing);
  let result = data.sampleWindow(analysis, { start: 100, end: 300 });
  assert.equal(result.rows[0].damageDone, null);
  assert.match(result.warnings.join(' '), /Alpha: damage done has no recorded baseline/);
  assert.equal(data.sample(analysis, 100).rows[0].kills, null);

  const unknown = fixture();
  unknown.replay.combat.players.a[2][4] = null;
  analysis = data.compile(unknown.replay, unknown);
  result = data.sampleWindow(analysis, { start: 200, end: 300 });
  assert.equal(result.rows[0].damageDone, null);
  assert.match(result.warnings.join(' '), /missing counter inside the interval/);
  assert.equal(data.sample(analysis, 240).rows[0].damageDone, null);
  assert.equal(data.sample(analysis, 100).rows[0].damageDone, 0);

  const reset = fixture();
  reset.replay.combat.players.a.splice(3, 0, [250, 1, 0, 0, 0, 0, 2]);
  analysis = data.compile(reset.replay, reset);
  result = data.sampleWindow(analysis, { start: 200, end: 400 });
  for (const field of ['kills', 'deaths', 'damageDone', 'damageTaken']) assert.equal(result.rows[0][field], null);
  assert.match(result.warnings.join(' '), /reset inside the interval/);
  assert.equal(result.rows[0].score, 2);
  assert.equal(data.sample(analysis, 400).rows[0].damageDone, 1000, 'whole mode returns the actual cumulative counter');
});

test('life durations are full completed lives ending in the interval, without negative durations', () => {
  const input = fixture();
  const invalid = { playerId: 'a', slot: 0, lifetime: 'invalid', start: [450, 5], end: [440, 5], positions: [[450, 5, 0, 0, 0, 0]] };
  input.replay.tracks.push(invalid);
  input.deaths.push({ playerId: 'a', start: [440, 5], track: invalid });
  const analysis = data.compile(input.replay, input);
  const row = data.sampleWindow(analysis, { start: 230, end: 500 }).rows[0];
  assert.equal(row.averageLifeTicks, 120, 'life started before the chosen interval');
  assert.equal(row.completedLives, 1);
  assert.equal(data.sampleWindow(analysis, { start: 240, end: 400 }).rows[0].averageLifeTicks, null);
});

test('empty windows and rewind are deterministic, with no repeated event accumulation', () => {
  const input = fixture(), analysis = data.compile(input.replay, input);
  const before = data.sampleWindow(analysis, { start: 100, end: 240, order: 7 });
  data.sample(analysis, 600);
  data.sampleWindow(analysis, { start: 200, end: 500 });
  assert.deepEqual(data.sampleWindow(analysis, { start: 100, end: 240, order: 7 }), before);
  const empty = data.sampleWindow(analysis, { start: 510, end: 590 });
  for (const row of empty.rows) {
    for (const field of ['kills', 'deaths', 'damageDone', 'damageTaken', 'score', 'medals', 'shotsFired', 'completedLives']) assert.equal(row[field], 0);
    assert.equal(row.averageLifeTicks, null);
  }
  assert.deepEqual(empty.encounters, []);
  assert.deepEqual(empty.matrix.cells, [[0, 0], [0, 0]]);
  assert.deepEqual(empty.warnings, []);
  assert.equal(data.sampleWindow(analysis, { start: 200, end: 200, order: 0 }).rows[0].kills, 0);
});

test('missing shot data differs from an observed list containing no owned shots', () => {
  const input = fixture();
  delete input.replay.shots;
  assert.equal(data.sample(data.compile(input.replay, input)).rows[0].shotsFired, null);
  input.replay.shots = [{ clock: 200, lifetime: 'unowned' }];
  assert.equal(data.sample(data.compile(input.replay, input)).rows[0].shotsFired, 0);
  input.replay.shots = [{ clock: 200, lifetime: 'life-a' }];
  const analysis = data.compile(input.replay, input);
  assert.equal(data.sample(analysis, 200, 100).rows[0].shotsFired, 0);
  assert.equal(data.sample(analysis, 200).rows[0].shotsFired, 1);
});

test('unrecognized killers remain unattributed and missing combat does not fabricate counters', () => {
  const input = fixture();
  input.deaths[0].killer.playerId = 'not-in-roster';
  delete input.replay.combat;
  const result = data.sample(data.compile(input.replay, input));
  assert.equal(result.rows[0].kills, null);
  assert.equal(result.rows[0].damageDone, null);
  assert.equal(result.rows[0].medals, 2);
  assert.equal(result.rows[0].shotsFired, 2);
  assert.equal(result.encounters[0].killerId, null);
  assert.equal(result.matrix.unattributed[0], 1);
  assert.match(result.warnings.join(' '), /combat counters are unavailable/);
});

test('review candidates use observed scores, counters and completed lives in team and FFA modes', () => {
  const input = fixture(), analysis = data.compile(input.replay, input);
  const moments = data.reviewMoments(analysis);
  assert.equal(moments.length, 4);
  assert.equal(new Set(moments.map(moment => moment.id)).size, moments.length);
  assert.ok(moments.some(moment => moment.id.startsWith('lead:300:')));
  assert.ok(moments.some(moment => moment.id.startsWith('lead:400:')));
  assert.ok(moments.some(moment => moment.id.startsWith('burst:')));
  assert.ok(moments.some(moment => moment.id.startsWith('life:b:')));
  for (const moment of moments) {
    assert.ok(moment.start >= 100 && moment.end <= 600);
    assert.ok(moment.clock >= moment.start && moment.clock <= moment.end);
    assert.equal(typeof moment.label, 'string');
    assert.equal(typeof moment.description, 'string');
  }
  input.replay.gameVariant = { teamsEnabled: false, name: 'Oddball' };
  input.replay.combat.players.a = [[100, 1, 0, 0, 0, 0, 0], [200, 1, 0, 0, 0, 0, 1], [300, 1, 0, 0, 0, 0, 1], [400, 1, 0, 0, 0, 0, 3]];
  input.replay.combat.players.b = [[100, 1, 0, 0, 0, 0, 0], [200, 1, 0, 0, 0, 0, 0], [300, 1, 0, 0, 0, 0, 2], [400, 1, 0, 0, 0, 0, 2]];
  const ffa = data.compile(input.replay, input);
  assert.equal(ffa.teamPlay, false);
  assert.deepEqual(ffa.series[0].rows[1], [200, 1, 1]);
  const lead = data.reviewMoments(ffa).filter(moment => moment.id.startsWith('lead:'));
  assert.deepEqual(lead.map(moment => moment.playerId), ['b', 'a']);
  assert.ok(lead.every(moment => moment.description.includes('recorded score')));
});

test('empty replays and the browser UMD export remain usable', () => {
  const analysis = data.compile();
  assert.deepEqual(data.sample(analysis), { rows: [], matrix: { ids: [], cells: [], unattributed: [] }, encounters: [], warnings: [] });
  assert.deepEqual(data.reviewMoments(analysis), []);
  const context = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/match-analysis-data.js'), 'utf8'), context);
  assert.equal(typeof context.HaloMatchAnalysisData.sampleWindow, 'function');
  assert.equal(typeof context.HaloMatchAnalysisData.reviewMoments, 'function');
});

console.log(`Match analysis: ${tests} focused checks passed.`);
