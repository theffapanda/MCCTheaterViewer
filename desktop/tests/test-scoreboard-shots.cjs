'use strict';
const assert = require('node:assert/strict');
require('../web/scoreboard.js');

const replay = {
  players: [{ identifier: 'alice', gamertag: 'Alice' }, { identifier: 'bob', gamertag: 'Bob' }],
  tracks: [
    { lifetime: 'alice-life-1', playerId: 'alice' },
    { lifetime: 'alice-life-2', playerId: 'alice' },
    { lifetime: 'bob-life-1', playerId: 'bob' }
  ],
  shots: [
    { clock: 10, order: 1, lifetime: 'alice-life-1' },
    { clock: 10, order: 3, lifetime: 'bob-life-1' },
    { clock: 10, order: 4, lifetime: 'alice-life-1' },
    { clock: 20, order: 0, lifetime: 'alice-life-2' },
    { clock: 21, order: 0, lifetime: 'unresolved' }
  ],
  combat: { schema: 'halo3-combat-scoreboard/v1', players: {}, teams: {}, timers: [] }
};
const counts = (clock, order) => globalThis.HaloScoreboard.sample(replay, clock, order).players.map(p => p.shotsFired);
assert.deepEqual(counts(10, 2), [1, 0]);
assert.deepEqual(counts(20), [3, 1]);
assert.deepEqual(counts(10, 1), [1, 0], 'rewinding must not accumulate shots twice');
assert.deepEqual(counts(0), [0, 0]);
const withoutShots = globalThis.HaloScoreboard.sample({ players: replay.players, tracks: [] }, 20);
assert.equal(withoutShots.players[0].shotsFired, null);
assert.equal('shotsHit' in withoutShots.players[0], false);
assert.equal('accuracy' in withoutShots.players[0], false);
console.log('Scoreboard shot lower bound and cursor sampling passed.');
