/* Halo 3 end-of-game scoreboard screen (ui\halox\scoreboard), sampled at a
 * replay cursor. Pure: the same cursor always yields the same rows.
 *
 * Native sources (halo3.dll b209d845..., H3EK halo3_tag_test.exe 59a78f2c...):
 * - Open: game engine user update 1800FF720 / 140376A8F. While the engine is
 *   not in round, timer = game time + game_seconds_integer_to_ticks(1) on the
 *   first such tick; show_scoreboard (1802E06E8) once game time >= timer.
 *   game_engine_in_round (1800FC5C0) = engine state word +E118 == 1; the film
 *   replicates that word as engine-globals group 2 (applied at 180203964).
 * - Rows: c_gui_scoreboard_data 14098A720 (team header rows when teams are
 *   enabled; place/score/round score text), sorted by 1409898C0.
 * - Places: standings 140429DA0 / 14042A200 count strictly better entries
 *   over the criteria lists at 141065AF8 (in play) and 141065B00 (finished).
 * - Tints: 14098B320 + 140978060 index ui_shared_globals tint colors by the
 *   row's base color (player appearance color 0) or, with teams, its team.
 * - Emblem: player rows (14098A720 passes player datum +B8 to row +128);
 *   player_emblem is shown while the row's "dead" value is 0 (14098B1C8),
 *   the dead bitmap while it is set (14098B1E2).
 * - Dead (14098A93D..14098A97A): unit +0x28 none, player flags +4 bit 3 clear
 *   (not in the film decode: compared as clear), a game engine, game not
 *   finished (14036A620), 140150C50 false and in round (140375BE0). Only the
 *   respawn-time board opens in round; the native Icebox frame (tick 7214)
 *   shows the dead bitmap there during film playback.
 */
(function (root) {
  'use strict';
  const at = (a, clock, order) => a[0] < clock || a[0] === clock && a[1] <= order;
  function latest(rows = [], clock, order) {
    let lo = 0, hi = rows.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (at(rows[m], clock, order)) lo = m + 1; else hi = m; }
    return rows[lo - 1];
  }
  const IN_ROUND = 1;
  // statborg rows: [clock, order, s0..s10, flag]. Entries used natively:
  // 0 in-round score, 1 game total, 2 kills, 3 deaths, 6 assists, 7 rounds won.
  const stat = (row, i) => row ? row[2 + i] : 0;
  const committed = row => !!row?.[13];
  // 140604E20 / 140605210: total = flag ? stat1 : stat1 + stat0.
  const totalScore = row => committed(row) ? stat(row, 1) : stat(row, 1) + stat(row, 0);

  function openState(data, clock, order, rate) {
    const states = data.roundStates;
    if (!Array.isArray(states) || !states.length) return {open: false, reason: 'engine-round-state-unrecorded'};
    let i = -1, lo = 0, hi = states.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (at(states[m], clock, order)) lo = m + 1; else hi = m; }
    i = lo - 1;
    if (i < 0) return {open: false, reason: 'engine-not-started'};
    if (states[i][2] === IN_ROUND) return {open: false, reason: 'in-round'};
    let first = i;
    while (first > 0 && states[first - 1][2] !== IN_ROUND) first--;
    const opensAt = states[first][0] + rate;
    if (clock < opensAt) return {open: false, reason: 'out-of-round-timer', opensAt};
    return {open: true, opensAt, engineState: states[i][2], elapsedMs: (clock - opensAt) * 1000 / rate};
  }

  // Respawn-time trigger, same routine (halo3.dll 1800FF7FB..1800FF873). For the user's
  // player it shows the scoreboard while all hold:
  //   unit == none (+0x28, 1800FF6C3)            -> viewer.dead
  //   +0x1AC respawn seconds <= 1 (1800FF805)     -> trunc((0:21 tick - t) / tps), see
  //                                                  native-kill-feed.js respawnTimerZero
  //   game time > 3 * tps (1800FF6B9, FF828)       -> film clock (unverified alignment)
  //   !(player +4 & 0x2000), player +4 & 1          -> unresolved (not in the film decode)
  //   !out-of-lives (1800FE924)                     -> a recorded respawn exists
  //   playback (1800F01A0 = game options +0x160): the user's director object (tls +0x188
  //   + user*0x180) vfunc 0 == 1 and !180131A98    -> unresolved (viewer camera state)
  // Unresolved conditions keep it closed unless the caller opts in explicitly.
  const RESPAWN_EVENT = '0:21', SCOREBOARD_SPAWN_SECONDS = 1, timerZeros = new WeakMap();
  function respawnState(replay, viewer, clock, order, rate) {
    if (viewer?.cameraMode && !['first', 'death'].includes(viewer.cameraMode)) return {open: false, reason: 'camera-not-player-pov'};
    if (!viewer?.playerId) return {open: false, reason: 'no-viewer-player'};
    if (!viewer.dead) return {open: false, reason: 'viewer-alive'};
    const slot = (replay.players || []).find(p => p.identifier === viewer.playerId)?.slot;
    const start = viewer.deathStart;
    if (!Number.isInteger(slot) || !Array.isArray(start)) return {open: false, reason: 'death-unresolved'};
    // The scan is the same for every frame of one death: kept per (replay, slot, death start). It ran over
    // every film event on each frame of the death camera before.
    let byDeath = timerZeros.get(replay);
    if (!byDeath) timerZeros.set(replay, byDeath = new Map());
    const zeroKey = slot + ':' + start[0];
    let zero = byDeath.get(zeroKey);
    if (zero === undefined) {
      zero = null;
      for (const e of replay.events || []) {
        if (e.name !== 'game_engine' || e.clock < start[0]) continue;
        const p = e.payload || {};
        if (`${p.category}:${p.eventId}` === RESPAWN_EVENT && p.field0c === slot && p.field10 === slot) { zero = e.clock; break; }
      }
      byDeath.set(zeroKey, zero);
    }
    if (zero === null) return {open: false, reason: 'no-recorded-respawn-timer'};
    const tick = Math.floor(clock), seconds = Math.min(1023, Math.max(0, Math.trunc((zero - tick) / rate)));
    if (seconds > SCOREBOARD_SPAWN_SECONDS) return {open: false, reason: 'respawn-seconds', seconds};
    if (!(tick > 3 * rate)) return {open: false, reason: 'game-start-guard'};
    const unresolved = ['player-flags-1-and-0x2000', 'theater-director-object'];
    if (viewer.allowUnresolvedRespawnConditions !== true) return {open: false, reason: 'respawn-trigger-unresolved-inputs', seconds, unresolved};
    // First tick with respawn seconds <= 1: trunc((zero - t) / rate) <= 1. The screen's widgets fade in from there
    // (fade_in_250; engine recording, Assembly asq_descent, timer zero 2229: countdown shows 1 from 2110, board first
    // visible ~2118, full ~2125).
    return {open: true, trigger: 'respawn', seconds, timerZero: zero, opensAt: zero - 2 * rate + 1, unresolved};
  }

  function playerTrack(replay, id, clock, order) {
    let best = null;
    for (const t of replay.tracks || []) if (t.playerId === id && at(t.start, clock, order) && (!best || !at(t.start, best.start[0], best.start[1]))) best = t;
    return best;
  }
  // Unit +0x28 is set while a controlled-unit segment (slot >= 0) covers the
  // cursor; a death is the gap between segments (state.js deaths).
  function hasUnit(replay, id, clock, order) {
    return (replay.tracks || []).some(t => t.playerId === id && t.slot >= 0 && at(t.start, clock, order) && !(Array.isArray(t.end) && at(t.end, clock, order)));
  }
  function appearance(track, clock, order) {
    const states = track?.appearance;
    if (!Array.isArray(states)) return null;
    for (let i = states.length - 1; i >= 0; i--) if (Array.isArray(states[i].key) && at(states[i].key, clock, order)) return states[i];
    return null;
  }

  function sample(replay, clock, order = Infinity, viewer = null) {
    const data = replay.combat?.schema === 'halo3-combat-scoreboard/v1' ? replay.combat : null;
    const rate = replay.rate?.value;
    if (!data) return {visible: false, reason: 'combat-data-unavailable'};
    if (!(rate > 0)) return {visible: false, reason: 'tick-rate-unavailable'};
    let open = openState(data, clock, order, rate);
    if (!open.open && open.reason === 'in-round' && viewer) {
      const respawn = respawnState(replay, viewer, clock, order, rate);
      open = respawn.open ? {...respawn, engineState: 1, elapsedMs: (clock - respawn.opensAt) * 1000 / rate} : {...open, respawn};
    }
    if (!open.open) return {visible: false, ...open};
    if (!data.playerStats || !data.teamStats) return {visible: false, reason: 'statborg-channels-unrecorded'};
    const variant = replay.gameVariant;
    const teams = variant?.teamsEnabled === true;
    const finished = !!data.finalized && at(data.finalized, clock, order);
    const deadGate = open.engineState === IN_ROUND && !finished;
    const players = (replay.players || []).filter(p => p.identifier && data.playerStats[p.identifier]).map(p => {
      const track = playerTrack(replay, p.identifier, clock, order), row = latest(data.playerStats[p.identifier], clock, order);
      const look = appearance(track, clock, order);
      return {type: 'player', id: p.identifier, slot: p.slot, name: p.gamertag, serviceTag: p.serviceTag || '',
        team: Number.isInteger(track?.team) ? track.team : -1, // Recorded selectors are palette index + 1 (halo3.dll encoder 18003DCB8).
        colorIndex: Number.isInteger(look?.channels?.[0]) ? look.channels[0] - 1 : null,
        dead: deadGate && !hasUnit(replay, p.identifier, clock, order),
        // Recorded emblem info (player datum +B8), sampled at this cursor.
        emblemFields: Array.isArray(look?.fields) ? [...look.fields] : null, row};
    });
    const teamRows = !teams ? [] : [...new Set(players.map(p => p.team).filter(t => t >= 0 && t <= 7))].sort((a, b) => a - b)
      .map(team => ({type: 'team', team, row: latest(data.teamStats[team], clock, order)}));
    const teamRow = team => teamRows.find(t => t.team === team)?.row;
    // 140372630 (teams) / 1403723E0 (players), full criteria. Unknown inputs
    // (player flag bit 1, out-of-lives, team active) compare equal.
    const byStats = (a, b, full) => {
      const d = finished ? [stat(b, 7) - stat(a, 7), stat(b, 1) - stat(a, 1)] : [stat(b, 0) - stat(a, 0), stat(b, 7) - stat(a, 7)];
      if (full) d.push(stat(b, 2) - stat(a, 2), stat(a, 3) - stat(b, 3), stat(b, 6) - stat(a, 6));
      return d.find(x => x) || 0;
    };
    const compareTeams = (a, b) => byStats(teamRow(a), teamRow(b), true);
    const comparePlayers = (a, b) => (teams && compareTeams(a.team, b.team)) || byStats(a.row, b.row, true);
    const valid = r => teams && r.team >= 0 && r.team <= 7;
    // 1409898C0.
    const teamOrder = (a, b) => (valid(a) && valid(b) && compareTeams(a.team, b.team)) || a.team - b.team;
    function compareRows(a, b) {
      if (a.type === 'team' && b.type === 'team') return teamOrder(a, b);
      if (a.type === 'team') return a.team === b.team ? -1 : teamOrder(a, b);
      if (b.type === 'team') return a.team === b.team ? 1 : teamOrder(a, b);
      if (teams && a.team !== b.team) return teamOrder(a, b);
      return comparePlayers(a, b) || a.team - b.team || a.slot - b.slot;
    }
    const rows = [...teamRows, ...players].sort(compareRows).slice(0, 18);
    // Standings: place index = number of entries strictly better under the
    // criteria list (team criteria are inert without teams).
    const playerBetter = (q, p) => finished ? (stat(q.row, 1) - stat(p.row, 1) || stat(q.row, 7) - stat(p.row, 7)) > 0 : stat(q.row, 0) - stat(p.row, 0) > 0;
    const teamBetter = (q, p) => finished ? (stat(q.row, 1) - stat(p.row, 1) || stat(q.row, 7) - stat(p.row, 7)) > 0 : stat(q.row, 0) - stat(p.row, 0) > 0;
    for (const r of rows) {
      const pool = r.type === 'team' ? teamRows : players;
      r.placeIndex = pool.filter(q => q !== r && (r.type === 'team' ? teamBetter(q, r) : playerBetter(q, r))).length;
      r.placeVisible = teams ? r.type === 'team' : r.type === 'player';
      r.score = totalScore(r.row);
      r.roundScore = stat(r.row, 0);
      // Team games tint player and team rows from the team lists.
      r.tint = teams ? {table: 'team', index: r.team} : {table: 'player', index: r.colorIndex};
    }
    // Screen message once the game is finished: multiplayer\in_game_multiplayer_messages state_game_over_won_team /
    // _won_ffa ("#winning_team wins!" / "#winning_player wins!"; the _lost_ strings read the same) or state_game_over_tied
    // ("Tie game!"). MCC film playback shows it above the title (Capture recordings: "Blue Team wins!"). The winner is the
    // one entry in first place; several entries in first place are a tie. Other engine states' messages are not reproduced.
    let result = null;
    if (finished) {
      const first = (teams ? teamRows : players).filter(r => r.placeIndex === 0);
      result = first.length !== 1 ? {kind: 'tie'} : teams ? {kind: 'team', team: first[0].team} : {kind: 'player', id: first[0].id, name: first[0].name};
    }
    return {visible: true, ...open, group: variant?.roundCount > 1 ? 'round_score' : 'score', teams, finished, result,
      rows: rows.map(({row, ...r}) => r)};
  }
  root.HaloNativeScoreboard = {sample, openState, respawnState};
  if (typeof module === 'object' && module.exports) module.exports = root.HaloNativeScoreboard;
})(globalThis);
