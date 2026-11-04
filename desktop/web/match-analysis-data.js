// Pure analysis of recorded film counters and events. Missing evidence stays unknown.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HaloMatchAnalysisData = api;
})(globalThis, function () {
  'use strict';

  const RATE = 60;
  const orderOf = value => typeof value === 'number' && !Number.isNaN(value) ? value : Infinity;
  const validKey = key => Array.isArray(key) && Number.isFinite(key[0]);
  const before = (key, clock, order = Infinity) => validKey(key) &&
    (key[0] < clock || key[0] === clock && orderOf(key[1]) <= order);
  const compare = (a, b) => a[0] - b[0] ||
    (orderOf(a[1]) < orderOf(b[1]) ? -1 : orderOf(a[1]) > orderOf(b[1]) ? 1 : 0);
  const keyOf = key => [key[0], orderOf(key[1])];
  const counterFields = [
    ['kills', 2, 'kills'], ['deaths', 3, 'deaths'],
    ['damageDone', 4, 'damage done'], ['damageTaken', 5, 'damage taken'],
    ['score', 6, 'score']
  ];

  function latest(rows = [], clock = Infinity, order = Infinity) {
    let low = 0, high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (before(rows[middle], clock, order)) low = middle + 1;
      else high = middle;
    }
    return rows[low - 1];
  }

  // Counter rows: [clock, order, kills, deaths, damageDone, damageTaken, score, sourceBit].
  function increments(rows = [], column) {
    const result = [];
    let previous;
    for (const row of rows) {
      const value = row[column];
      if (!Number.isFinite(value)) continue;
      // The first observation is a baseline, and a reset is not an event.
      if (previous !== undefined && value > previous) {
        result.push({ key: keyOf(row), count: value - previous });
      }
      previous = value;
    }
    return result;
  }

  const sortedRows = rows => (Array.isArray(rows) ? rows : [])
    .filter(validKey).map(row => [row[0], orderOf(row[1]), ...row.slice(2)]).sort(compare);

  function compile(replay = {}, { deaths = [], medals = [] } = {}) {
    const combat = replay.combat?.schema === 'halo3-combat-scoreboard/v1' ? replay.combat : null;
    const first = Number.isFinite(replay.firstClock) ? replay.firstClock : 0;
    const last = Math.max(first, Number.isFinite(replay.lastClock) ? replay.lastClock : first);
    const tracks = Array.isArray(replay.tracks) ? replay.tracks : [];
    const recordedDeaths = (Array.isArray(deaths) ? deaths : []).filter(death => validKey(death.start));
    const recordedMedals = (Array.isArray(medals) ? medals : []).filter(medal => validKey(medal.key));
    const shotKeys = Array.isArray(replay.shots) ? new Map() : null;
    if (shotKeys) {
      const owners = new Map(tracks.filter(track => track.lifetime != null)
        .map(track => [track.lifetime, track.playerId]));
      for (const shot of replay.shots) {
        const owner = owners.get(shot.lifetime);
        if (owner == null || !Number.isFinite(shot.clock)) continue;
        if (!shotKeys.has(owner)) shotKeys.set(owner, []);
        shotKeys.get(owner).push([shot.clock, orderOf(shot.order)]);
      }
      for (const keys of shotKeys.values()) keys.sort(compare);
    }
    const teamOf = id => replay.teamSummary?.find(team => team.playerId === id)?.teams?.[0] ?? null;
    const players = (Array.isArray(replay.players) ? replay.players : []).map((player, slot) => {
      const rows = sortedRows(combat?.players?.[player.identifier]);
      const playerDeaths = recordedDeaths.filter(death => death.playerId === player.identifier)
        .slice().sort((a, b) => compare(a.start, b.start));
      const lives = tracks.filter(track => track.slot >= 0 && track.playerId === player.identifier &&
        Array.isArray(track.positions) && track.positions.length && validKey(track.start))
        .slice().sort((a, b) => compare(a.start, b.start)).map(track => ({
          start: keyOf(track.start), end: validKey(track.end) ? keyOf(track.end) : [last, Infinity],
          death: playerDeaths.find(death => death.track === track) || null
        }));
      return {
        id: player.identifier, name: player.gamertag || String(player.identifier ?? 'Player'),
        slot: player.slot ?? slot, team: teamOf(player.identifier), rows, lives,
        kills: increments(rows, 2).filter(event => event.key[0] >= first && event.key[0] <= last),
        deaths: playerDeaths,
        medals: recordedMedals.filter(medal => medal.playerId === player.identifier)
          .slice().sort((a, b) => compare(a.key, b.key)),
        shotKeys: shotKeys ? shotKeys.get(player.identifier) || [] : null
      };
    });
    const teams = Object.entries(combat?.teams || {}).map(([team, rows]) => ({
      team: Number(team), rows: sortedRows(rows)
    })).filter(team => Number.isFinite(team.team));
    const teamPlay = replay.gameVariant?.teamsEnabled === true && teams.length > 1;
    const series = teamPlay ? teams.map(team => ({
      id: 'team:' + team.team, team: team.team, label: null,
      rows: team.rows.filter(row => Number.isFinite(row[2])).map(row => row.slice(0, 3))
    })) : players.map(player => ({
      id: player.id, team: player.team, label: player.name,
      rows: player.rows.filter(row => Number.isFinite(row[6])).map(row => [row[0], row[1], row[6]])
    }));
    for (const item of series) item.points = item.rows.map(row => [row[0], row[2]]);
    return {
      available: !!combat, first, last, rate: RATE, teamPlay, players, series,
      scoreLimit: replay.gameVariant?.scoreLimit ?? null, modeName: replay.gameVariant?.name || null
    };
  }

  function counterDelta(player, column, start, end, order, warnings, label) {
    const baseline = latest(player.rows, start, Infinity);
    const final = latest(player.rows, end, order);
    if (!Number.isFinite(baseline?.[column])) {
      warnings.push(`${player.name}: ${label} has no recorded baseline at the interval start.`);
      return null;
    }
    if (end <= start) return 0;
    if (!Number.isFinite(final?.[column])) {
      warnings.push(`${player.name}: ${label} is unavailable at the interval end.`);
      return null;
    }
    let previous = baseline[column];
    for (const row of player.rows) {
      if (row[0] <= start || !before(row, end, order)) continue;
      if (!Number.isFinite(row[column])) {
        warnings.push(`${player.name}: ${label} has a missing counter inside the interval.`);
        return null;
      }
      // Score penalties are valid negative changes; other counters must be monotonic.
      if (column !== 6 && row[column] < previous) {
        warnings.push(`${player.name}: ${label} reset inside the interval; its total is unknown.`);
        return null;
      }
      previous = row[column];
    }
    return final[column] - baseline[column];
  }

  function sampleWindow(analysis, { start = analysis.first, end = analysis.last, order = Infinity, whole = false } = {}) {
    const startClock = Number.isFinite(start) ? start : analysis.first;
    const endClock = typeof end === 'number' && !Number.isNaN(end) ? end : analysis.last;
    const endOrder = orderOf(order);
    const within = key => before(key, endClock, endOrder) && (whole || key[0] > startClock);
    const warnings = [];
    if (!analysis.available && analysis.players.length) warnings.push('Recorded combat counters are unavailable for this film.');
    const rows = analysis.players.map(player => {
      const result = { id: player.id, name: player.name, team: player.team, slot: player.slot };
      const final = latest(player.rows, endClock, endOrder);
      for (const [field, column, label] of counterFields) {
        if (whole) {
          result[field] = Number.isFinite(final?.[column]) ? final[column] : null;
          if (result[field] === null && analysis.available) warnings.push(`${player.name}: ${label} is not recorded at this cursor.`);
        } else if (!analysis.available) result[field] = null;
        else result[field] = counterDelta(player, column, startClock, endClock, endOrder, warnings, label);
      }
      result.medals = player.medals.filter(medal => within(medal.key)).length;
      result.shotsFired = player.shotKeys === null ? null : player.shotKeys.filter(within).length;
      const durations = player.lives.filter(life => life.death && within(life.death.start) &&
        compare(life.death.start, life.start) >= 0).map(life => life.death.start[0] - life.start[0]);
      result.averageLifeTicks = durations.length ? durations.reduce((sum, ticks) => sum + ticks, 0) / durations.length : null;
      result.completedLives = durations.length;
      return result;
    });
    const ids = analysis.players.map(player => player.id), indices = new Map(ids.map((id, index) => [id, index]));
    const cells = ids.map(() => ids.map(() => 0)), unattributed = ids.map(() => 0), encounters = [];
    for (const player of analysis.players) for (const death of player.deaths) {
      if (!within(death.start)) continue;
      const killer = death.killer && before(death.killer.knownAt, endClock, endOrder) &&
        indices.has(death.killer.playerId) ? death.killer : null;
      const victim = indices.get(player.id);
      if (killer) cells[indices.get(killer.playerId)][victim]++;
      else unattributed[victim]++;
      encounters.push({
        key: keyOf(death.start), clock: death.start[0], victimId: player.id,
        killerId: killer ? killer.playerId : null,
        evidence: killer ? killer.evidence || 'Recorded kill attribution' : 'Killer not recorded at this cursor'
      });
    }
    encounters.sort((a, b) => compare(a.key, b.key));
    return { rows, matrix: { ids, cells, unattributed }, encounters, warnings: [...new Set(warnings)] };
  }

  // Backward-compatible cumulative sampling, without state retained across seeks.
  function sample(analysis, clock = Infinity, order = Infinity) {
    return sampleWindow(analysis, { end: clock, order, whole: true });
  }

  function reviewMoments(analysis) {
    const { first, last, rate = RATE } = analysis;
    if (!analysis.players.length || last <= first) return [];
    const displayTime = ticks => {
      const seconds = Math.max(0, Math.floor(ticks / rate));
      return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    };
    const labelOf = series => series.label || `Team ${series.team}`;
    const leadChanges = [], scores = new Map();
    const changes = analysis.series.flatMap(series => series.rows.map(row => ({ series, row })))
      .sort((a, b) => compare(a.row, b.row));
    let previousLeader = null;
    for (let index = 0; index < changes.length;) {
      const key = changes[index].row;
      // Apply all counters at the same clock/order together, avoiding transient leads.
      do { const change = changes[index++]; scores.set(change.series.id, change.row[2]); }
      while (index < changes.length && compare(changes[index].row, key) === 0);
      if (scores.size !== analysis.series.length || scores.size < 2) continue;
      const ranked = analysis.series.slice().sort((a, b) => scores.get(b.id) - scores.get(a.id));
      if (scores.get(ranked[0].id) === scores.get(ranked[1].id)) continue;
      const leader = ranked[0];
      if (previousLeader !== null && previousLeader !== leader.id && key[0] >= first && key[0] <= last) {
        leadChanges.push({
          id: `lead:${key[0]}:${key[1]}:${leader.id}`, label: `${labelOf(leader)} takes the lead`,
          description: `${labelOf(leader)} moves ahead on the recorded score at ${displayTime(key[0] - first)}.`,
          clock: key[0], start: Math.max(first, key[0] - 10 * rate), end: Math.min(last, key[0] + 10 * rate),
          ...(analysis.teamPlay ? {} : { playerId: leader.id })
        });
      }
      previousLeader = leader.id;
    }
    let burst = null, longest = null;
    for (const player of analysis.players) {
      for (const event of player.kills) {
        const start = Math.max(first, event.key[0] - 20 * rate), end = event.key[0];
        if (end <= start) continue;
        const count = counterDelta(player, 2, start, end, event.key[1], [], 'kills');
        if (count !== null && count >= 3 && (!burst || count > burst.count)) {
          burst = { count, value: {
            id: `burst:${player.id}:${end}`, label: `${player.name}: recorded kill burst`,
            description: `The recorded kill counter rose by ${count} between ${displayTime(start - first)} and ${displayTime(end - first)}.`,
            clock: end, start, end, playerId: player.id
          } };
        }
      }
      for (const life of player.lives) {
        if (!life.death || life.start[0] < first || life.death.start[0] > last || compare(life.death.start, life.start) < 0) continue;
        const duration = life.death.start[0] - life.start[0];
        if (duration > 0 && (!longest || duration > longest.duration)) {
          longest = { duration, value: {
            id: `life:${player.id}:${life.start[0]}`, label: `${player.name}: longest recorded life`,
            description: `${displayTime(duration)} from recorded control to death; completed lives only.`,
            clock: life.death.start[0], start: life.start[0], end: life.death.start[0], playerId: player.id
          } };
        }
      }
    }
    return [...leadChanges.slice(-2), ...(burst ? [burst.value] : []), ...(longest ? [longest.value] : [])]
      .sort((a, b) => a.clock - b.clock).slice(0, 4);
  }

  return { compile, sample, sampleWindow, increments, latest, reviewMoments };
});
