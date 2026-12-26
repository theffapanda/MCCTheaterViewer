/* Hash-bound, ordered objective playback. No score inferred from movement. */
(function (root) {
  'use strict';
  const at = (key, clock, order) => key[0] < clock || key[0] === clock && key[1] <= order;
  function latest(rows, clock, order) {
    let lo = 0, hi = rows.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (at(rows[mid].key || rows[mid], clock, order)) lo = mid + 1; else hi = mid; }
    return rows[lo - 1];
  }
  function forReplay(replay, data = root.HALO_OBJECTIVE_DATA) {
    if (replay.objectives?.schema === 'halo3-replay-objectives/v1') data = replay.objectives;
    return ['halo3-objective-overlay/v1', 'halo3-replay-objectives/v1'].includes(data?.schema) && data.filmHash === replay.film.sha256 && data.mapHash === replay.map.sha256 ? data : null;
  }
  function sample(data, clock, order = Infinity, replay = null, options = {}) {
    if (!data) return null;
    const phase = latest(data.phases, clock, order), score = latest(data.scores, clock, order), occupancy = latest(data.occupancy, clock, order);
    const ended = !!data.finalized && at(data.finalized, clock, order), mask = ended ? null : occupancy?.mask ?? null;
    const timer = latest(data.gameTimers || [], ended ? data.finalized[0] : clock, ended ? data.finalized[1] : order);
    const rosterSource=replay||data, roster=root.HaloRoster?.forReplay(rosterSource);
    const occupants = mask === null ? [] : occupancy.occupants || (roster?.ordered
      ? roster.playersAt(occupancy.key).filter(p=>mask&(1<<p.slot))
      : data.players.filter(p=>mask&(1<<p.slot)));
    // Slot-indexed arrays remain raw evidence for old callers; UI should select
    // points using playerScoresById[identifier], never replay.players' final slot.
    let playerScoresById=score?.playersById;
    if(!playerScoresById){
      playerScoresById={};
      if(replay?.combat?.players){for(const [id,rows]of Object.entries(replay.combat.players)){
        const value=latest(rows,clock,order)?.[6];
        if(value!=null)playerScoresById[id]=value;
      }}else if(score&&roster){for(const p of roster.playersAt(score.key))playerScoresById[p.identifier]=score.players[p.slot];}
    }
    const teams = [...new Set(occupants.map(p => p.team))];
    const hill = ended || !phase ? null : data.hills.find(h => h.hill === phase.hill);
    const markers = !ended && replay ? sampleMarkers(data, replay, clock, order, options) : [];
    const hillTimer = latest(data.hillTimers || [], clock, order);
    // Keep the native world material separate from the analytical HUD palette.
    // FFA hill ownership uses the occupant's ordered primary armor selector.
    const owner = occupants.length === 1 ? occupants[0] : null;
    const ownerTrack = owner && replay?.tracks?.find(t => t.slot >= 0 && t.slot === owner.slot && (owner.identifier == null || t.playerId === owner.identifier)
      && at(t.start, clock, order) && (!t.end || !at(t.end, clock, order)));
    // Recorded selectors are palette index + 1 (halo3.dll encoder 18003DCB8).
    const hillSelector = ownerTrack ? latest(ownerTrack.appearance || [], clock, order)?.channels?.[0] : null;
    const hillPrimaryColor = Number.isInteger(hillSelector) ? hillSelector - 1 : null;
    return { hill, markers, phase, ended, mask, occupants, seconds: clock / (replay?.rate?.value || 60), clock, tickRate: replay?.rate?.value || 60, hillTicksRemaining: hillTimer?.ticks ?? null,
      teamsEnabled: replay?.gameVariant?.teamsEnabled ?? null, hillPrimaryColor,
      gameSecondsRemaining: timer?.seconds ?? null, gameTimerSource: timer?.sourceBit ?? null,
      status: ended ? 'Round complete' : data.mode !== undefined && data.mode !== 4 ? `${markers.length} objective${markers.length === 1 ? '' : 's'} visible` : !hill ? 'Hill location unresolved' : mask === null ? 'Awaiting hill occupancy' : !occupants.length ? 'Hill empty' : teams.length > 1 ? 'Contested' : (['Red','Blue','Green','Yellow','Purple','Orange','Brown','Grey'][teams[0]] || 'Player') + ' in hill',
      color: teams.length > 1 ? [255, 207, 112] : teams.length === 1 ? teams[0] === 0 ? [247, 108, 116] : [112, 173, 255] : [120, 237, 204],
      playerScores: score?.players ?? Array(8).fill(0), playerScoresById, teamScores: score?.teams ?? [0, 0], scoreSource: score?.sourceBit ?? null, occupancySource: occupancy?.sourceBit ?? null };
  }
  function sampleMarkers(data, replay, clock, order, options) {
    const P = root.HaloPlayback, markers = [], live = replay.tracks.filter(t => at(t.start, clock, order) && (!t.end || !at(t.end, clock, order)));
    const sampleTrack = t => P.sampleTrack({ ...t, aims: t.aims || [] }, clock, { rate: replay.rate.value, ...options, order });
    const marker = (kind, position, status, sourceBit, extra = {}) => ({ kind, position, status, sourceBit, label: {flag:'FLAG',ball:'ODDBALL',bomb:'BOMB'}[kind] || kind.toUpperCase(), color: kind === 'flag' ? [120, 237, 204] : [255, 207, 112], ...extra });
    // Owning team of an objective weapon: its replicated objective slot (weapon
    // +0x182, game-mode-state weaponObjectiveSlots) is a team designator slot,
    // and the designator table names the team. A carried weapon is a new
    // object, so a carried marker takes the slot of the item that ended at
    // the pickup.
    const G = root.HaloGameModeState, mode = G?.forReplay?.(replay), designators = mode ? G.designators(mode, [clock, order]) : null;
    const teamOf = datum => {
      const slot = latest(mode?.weaponObjectiveSlots?.[datum] || [], clock, order)?.slot;
      const team = Number.isInteger(slot) && designators && designators.activeMask & (1 << slot) ? designators.teams[slot] : null;
      return Number.isInteger(team) && team >= 0 ? team : null;
    };
    const pickedUp = (kind, key) => {
      let best = null;
      for (const t of data.objects || []) if (t.kind === kind && t.end && t.end[0] <= key[0] + 1 && t.end[0] >= key[0] - 2 && (!best || at(best.end, t.end[0], t.end[1]))) best = t;
      return best ? teamOf(best.datum) : null;
    };
    // Stand-attached item drawn where the engine puts it: parent node 0 transform x the replicated node-local
    // offset and orientation. The stand's own facing comes from its decoded track (map variant, scenario placement or
    // recorded state: every stand kind, ball and bomb spawns and territories included). A replay decoded before those
    // were kept falls back to the goal-area placement yaw (the navpoint attachedPosition rule, pitch/roll < 0.01 rad).
    // Without either the model stays at the schematic marker position, facing +x.
    let boundaryList = null;
    const turn = (basis, v) => [0, 1, 2].map(i => basis.forward[i] * v[0] + basis.left[i] * v[1] + basis.up[i] * v[2]);
    const standModel = (attachment, parent, position) => {
      const facing = parent && latest(parent.orientations || [], clock, order), own = attachment.localOrientation;
      if (attachment.node === 0 && Array.isArray(attachment.local) && facing && position) {
        const offset = turn(facing, attachment.local), basis = own?.forward && own.left && own.up ? { forward: turn(facing, own.forward), left: turn(facing, own.left), up: turn(facing, own.up) } : facing;
        return { position: position.map((v, i) => v + offset[i]), basis };
      }
      if (attachment.node !== 0 || !Array.isArray(attachment.local) || !G?.boundaries || !mode) return null;
      boundaryList ??= G.boundaries(mode, [clock, order]);
      const b = boundaryList.find(x => x.datum === attachment.parent), r = b?.rotation;
      if (!b?.position || !Array.isArray(r) || Math.abs(r[1]) > .01 || Math.abs(r[2]) > .01) return null;
      const c = Math.cos(r[0]), sn = Math.sin(r[0]), [x, y, z] = attachment.local, f = attachment.localOrientation?.forward;
      return { position: [b.position[0] + c * x - sn * y, b.position[1] + sn * x + c * y, b.position[2] + z], yaw: r[0] + (Array.isArray(f) ? Math.atan2(f[1], f[0]) : 0), localOrientation: !!f };
    };
    const carriers = new Set();
    for (const t of live) {
      if (t.slot < 0) continue;
      const row = latest(data.carriers?.[t.datum] || [], clock, order);
      if (!row?.kinds.length) continue;
      const s = sampleTrack(t);
      if (!s?.position) continue;
      for (const kind of row.kinds) {
        carriers.add(t.datum + ':' + kind);
        markers.push(marker(kind, s.position.map((v, i) => v + (i === 2 ? .9 : 0)), 'carried', row.sourceBit, { carrier: t.name, datum: t.datum, carrierDatum: t.datum, team: pickedUp(kind, row.key), stale: s.status === 'stale', positionSourceBit: s.sample[6] }));
      }
    }
    for (const t of data.objects || []) {
      if (!at(t.start, clock, order) || t.end && at(t.end, clock, order)) continue;
      const attachment = latest(t.attachments, clock, order);
      if (attachment?.parent) {
        if (carriers.has(attachment.parent + ':' + t.kind)) continue;
        const unit = live.find(u => u.datum === attachment.parent);
        const parent = unit || data.anchors.find(a => a.datum === attachment.parent && at(a.start, clock, order) && (!a.end || !at(a.end, clock, order)));
        const s = parent && sampleTrack(parent);
        if (!s?.position) continue;
        // carrierDatum / attachment (parent, node, node-local offset) feed the native objective
        // navpoint producers; the drawn marker position stays schematic.
        markers.push(marker(t.kind, s.position.map((v, i) => v + (i === 2 ? unit ? .9 : .2 : 0)), unit ? 'carried' : 'attached', attachment.sourceBit, { datum: t.datum, team: teamOf(t.datum), carrier: unit?.name, carrierDatum: unit?.datum ?? null, stale: !!unit && s.status === 'stale', positionSourceBit: s.sample[6], mapSourceFileOffset: parent.mapSourceFileOffset,
          attachment: { parent: attachment.parent, node: attachment.node ?? null, local: attachment.local ?? null }, model: unit ? null : standModel(attachment, parent, s.position) }));
      } else {
        const s = sampleTrack(t);
        if (!s?.position || attachment && !at(attachment.key, s.sample[0], s.sample[1])) continue;
        // Preserve the last explicitly recorded position of a resting item.
        const facing = latest(t.orientations || [], clock, order);
        markers.push(marker(t.kind, s.position, s.status === 'stale' ? 'last recorded' : s.status, s.sample[6], { datum: t.datum, team: teamOf(t.datum), model: facing ? { position: s.position, basis: facing } : null }));
      }
    }
    return markers;
  }
  function ring(hill, z) {
    const points = hill.shape === 'cylinder' ? Array.from({ length: 64 }, (_, i) => { const a = i * Math.PI / 32; return [Math.cos(a) * hill.radius, Math.sin(a) * hill.radius]; })
      : [[-hill.width / 2, -hill.length / 2], [hill.width / 2, -hill.length / 2], [hill.width / 2, hill.length / 2], [-hill.width / 2, hill.length / 2]];
    const a = hill.rotation[0], c = Math.cos(a), s = Math.sin(a);
    return points.map(([x, y]) => [hill.center[0] + c * x - s * y, hill.center[1] + s * x + c * y, z]);
  }
  function mesh(state, bounds) {
    if (!state || !state.hill && !state.markers?.length) return null;
    if (state.hill && !state.markers?.length && (state.hill.zRange[0] > bounds[2][1] || state.hill.zRange[1] < bounds[2][0])) return null;
    // Both renderers consume original textured assets. Ring remains a volume
    // query for map labels and occupancy; it is no longer drawn as a wire cage.
    return {state,bounds};
  }
  root.HaloObjectives = { forReplay, sample, ring, mesh };
})(globalThis);
