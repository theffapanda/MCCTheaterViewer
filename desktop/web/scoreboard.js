/* Pure cursor sampling: rewinding never accumulates stats a second time. */
(function (root) {
  'use strict';
  const modes = ['Slayer', 'Capture the Flag', 'Assault', 'Oddball', 'King of the Hill', 'Territories', 'Juggernaut', 'Forge', 'Infection', 'VIP', 'Gun Game'];
  const at = (a, clock, order) => a[0] < clock || a[0] === clock && a[1] <= order;
  function latest(rows = [], clock, order) {
    let lo = 0, hi = rows.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (at(rows[m].key || rows[m], clock, order)) lo = m + 1; else hi = m; }
    return rows[lo - 1];
  }
  const shotTimelines = new WeakMap();
  function recordedShots(replay) {
    if (!Array.isArray(replay.shots)) return null;
    if (shotTimelines.has(replay)) return shotTimelines.get(replay);
    const owners = new Map((replay.tracks || []).map(track => [track.lifetime, track.playerId]));
    const byPlayer = new Map();
    for (const shot of replay.shots) {
      const id = owners.get(shot.lifetime);
      if (!id || !Number.isFinite(shot.clock)) continue;
      if (!byPlayer.has(id)) byPlayer.set(id, []);
      byPlayer.get(id).push([shot.clock, shot.order ?? Infinity]);
    }
    for (const keys of byPlayer.values()) keys.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    shotTimelines.set(replay, byPlayer);
    return byPlayer;
  }
  function countAt(keys, clock, order) {
    let lo = 0, hi = keys.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (at(keys[m], clock, order)) lo = m + 1; else hi = m; }
    return lo;
  }
  // CHUD "round start period" is round_time < 5 s (H3EK 1403748A4). The
  // recorded timer is the replicated round clock: with no time limit,
  // 140378638 sends trunc(round_time / tps), so the period is seconds < 5;
  // with a limit, 140378561 sends trunc(time_left / tps), so round_time < 5 s
  // while limit - seconds <= 5. Host rule: playback's one-shot rebuild at
  // 14037D06A (max(1 s) clamp) is not modelled.
  function roundStartPeriod(variant, timer) {
    const limit = variant?.roundTimeLimitMinutes;
    if (!timer || !Number.isInteger(limit)) return null;
    return limit > 0 ? limit * 60 - timer.seconds <= 5 : timer.seconds < 5;
  }
  // Sided intro CHUD roles. Game team word +0x40C (MCC 1802CCDC3..CCE67,
  // H3EK 14094DB3C..DC13): offense/defense from engine vfunc +0x160 = the
  // player's team designator index (MCC 180202928 -> 1800D2C48); designator 0
  // is engine vfunc +0x158 (MCC 1800D2CDA), the defending team: CTF/Assault
  // +F7D8 (18019D564, unless scenario flags bit 1), Territories +E5CC
  // (1801A7868), VIP +E1BC (1801A2E44). Index 0 -> defense (2), else offense (1).
  // The engines record that value as event cause team (+0x14 = field14):
  // CTF/Assault {3,7} (18019E1EA), Territories {9,4} (1801A6B5B, 1801A69D9),
  // VIP {7,4} (1801A3224). A value recorded before the latest general
  // "round over" {0,32} belongs to an earlier round and is not used.
  const defendingEvents = { 1: [3, 7], 9: [3, 7], 8: [9, 4], 6: [7, 4] };
  const defendingTimelines = new WeakMap();
  function defendingTeam(replay, clock, order) {
    const pair = defendingEvents[replay.gameVariant?.engineType];
    if (!pair || !Array.isArray(replay.events)) return null;
    let rows = defendingTimelines.get(replay);
    if (!rows) {
      rows = [];
      for (const e of replay.events) {
        const p = e?.name === 'game_engine' ? e.payload : null;
        if (!p || !Number.isFinite(e.clock)) continue;
        if (p.category === 0 && p.eventId === 32) rows.push({ key: [e.clock, e.order ?? 0], roundOver: true });
        else if (p.category === pair[0] && p.eventId === pair[1] && !p['field14.none'] && Number.isInteger(p.field14)) rows.push({ key: [e.clock, e.order ?? 0], team: p.field14, event: pair.join(':') });
      }
      rows.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1]);
      defendingTimelines.set(replay, rows);
    }
    const row = latest(rows, clock, order);
    return row && !row.roundOver ? { team: row.team, key: row.key, event: row.event, source: 'recorded-engine-event-field14' } : null;
  }
  function sample(replay, clock, order = Infinity) {
    const data = replay.combat?.schema === 'halo3-combat-scoreboard/v1' ? replay.combat : null;
    const shots = recordedShots(replay);
    const timer = latest(data?.timers, clock, order);
    // Replicated engine state (game-mode-state.js) for the CHUD game team word
    // (VIP/Juggernaut special player, Infection zombie role) and the arming meter.
    const engineState = root.HaloGameModeState, modeData = engineState?.forReplay(replay) ?? null, rate = replay.rate?.value;
    // Plain data only: the frame is handed to the preview frame and may be cloned.
    const engineType = replay.gameVariant?.engineType;
    const gameMode = modeData ? { sample: engineState.sample(modeData, clock, order, { ticksPerSecond: rate }),
      designators: engineState.designators(modeData, [clock, order]),
      infection: engineType === 10 ? Array.from({ length: 16 }, (_, slot) => engineState.infectionPlayer(replay, modeData, slot, clock, order)) : null,
      // The carried-bomb and live-weapon inputs are not wired; the result names them.
      armingMeter: engineType === 9 ? Array.from({ length: 9 }, (_, team) => engineState.armingMeter(replay, modeData, { team, clock, order, ticksPerSecond: rate })) : null } : null;
    const players = replay.players.map(p => {
        const row = latest(data?.players[p.identifier], clock, order);
        return { ...p, kills: row?.[2] ?? null, deaths: row?.[3] ?? null, damageDone: row?.[4] ?? null, damageTaken: row?.[5] ?? null, score: row?.[6] ?? null, sourceBit: row?.[7] ?? null,
          shotsFired: shots ? countAt(shots.get(p.identifier) || [], clock, order) : null };
      });
    const teams = Object.entries(data?.teams || {}).map(([team, rows]) => ({ team: Number(team), score: latest(rows, clock, order)?.[2] ?? 0 }));
    const startPeriod = roundStartPeriod(replay.gameVariant, timer);
    if (gameMode) {
      // KotH CHUD possession (engine vtable +0x20 0x1a18c4): team mask 0x1a2424 of the occupancy
      // mask G+E5D8 (replicated KotH group 6; replay.objectives occupancy rows keep the record-time
      // occupant teams). HUD block +0x70 = viewed team bit (misc 0x40 friendly possession),
      // +0x7D = any other team bit (misc 0x80 enemy possession), 0x2cd11f..0x2cd15e.
      if (engineType === 4) {
        const objectives = root.HaloObjectives?.forReplay?.(replay), occupancy = objectives ? latest(objectives.occupancy, clock, order) : null;
        gameMode.kothOccupantTeams = occupancy && !(objectives.finalized && at(objectives.finalized, clock, order))
          ? [...new Set((occupancy.occupants || []).map(p => p.team).filter(t => Number.isInteger(t) && t >= 0 && t <= 15))] : null;
      }
      // Gun game misc custom a/b/c and the U+E470 timer per player slot (game-mode-state.js).
      if (engineType === 12) {
        const teamOf = slot => (replay.tracks || []).find(t => t.slot === slot && at(t.start, clock, order))?.team;
        gameMode.gunGame = Array.from({ length: 16 }, (_, slot) => {
          const player = players.find(p => p.slot === slot), team = teamOf(slot);
          return engineState.gunGameChud(replay, modeData, { slot, playerScore: player?.score ?? null,
            teamScore: Number.isInteger(team) ? teams.find(t => t.team === team)?.score ?? null : null, roundStartPeriod: startPeriod, clock, order });
        });
      }
    }
    return { gameMode, available: !!data, mode: modes[data?.mode] || 'Match', ended: !!data?.finalized && at(data.finalized, clock, order),
      variantName: replay.gameVariant?.name || null, scoreLimit: replay.gameVariant?.scoreLimit ?? null, gameSecondsRemaining: timer?.seconds ?? null, damageUnits: data?.damageUnits, damagePolicy: data?.damagePolicy,
      engineType: replay.gameVariant?.engineType ?? null, teamsEnabled: replay.gameVariant?.teamsEnabled ?? null, roundStartPeriod: startPeriod,
      noSidedRoles: replay.gameVariant?.noSidedRoles ?? null, defendingTeam: defendingTeam(replay, clock, order),
      players, teams };
  }
  function formatRatio(numerator, denominator) {
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return '—';
    if (denominator === 0) return numerator > 0 ? '∞' : '—';
    return (numerator / denominator).toFixed(2);
  }
  root.HaloScoreboard = { sample, latest, formatRatio };
})(globalThis);
