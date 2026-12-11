// Observation only: this module never advances time, starts work, or changes controls.
const finite = value => Number.isFinite(value) ? value : null;
const text = value => typeof value === 'string' && value ? value : null;
const freeze = value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const waitingLabels = {
  'scene-materials': 'Preparing detailed visuals',
  'parent-scene': 'Preparing map view',
  'body-physics': 'Preparing body physics',
  'body-preparation': 'Preparing body physics',
  'film-preparation': 'Preparing replay for seeking',
  'scene-exposure': 'Preparing scene lighting',
  'effect-resources': 'Preparing effects',
  'recorded-state': 'Waiting for recorded player state',
  'recorded-state-unavailable': 'Recorded viewpoint unavailable',
  'renderer-startup': 'Preparing replay view',
  'renderer-error': 'Replay view unavailable',
  'visuals-error': 'Detailed visuals unavailable',
  'preparation-error': 'Playback preparation failed'
};

export function playbackSnapshot(input = {}) {
  const lifecycle = input.lifecycle ?? 'opening';
  const error = text(input.error);
  const recovery = {state: input.recovery?.state ?? 'idle', reason: text(input.recovery?.reason)};
  const recovering = input.graphicsPending === true || input.graphicsPaused === true ||
    ['waiting', 'reloading', 'blocked'].includes(recovery.state);
  const blockers = [];
  if (recovering) blockers.push('graphics-recovery');
  if (error) blockers.push('playback-error');
  if (lifecycle !== 'ready') blockers.push(lifecycle === 'disposed' ? 'disposed' : 'replay-opening');
  if (input.hidden) blockers.push('document-hidden');
  if (input.speed === 0) blockers.push('zero-speed');
  // The existing transport owner is authoritative. Loading alone is not a blocker.
  if (input.blocked === true) blockers.push(text(input.blockReason) ?? 'unknown');
  const intent = input.playing === true ? 'play' : 'pause';
  const state = error ? 'error' : lifecycle !== 'ready' ? lifecycle :
    recovering ? 'held' : intent === 'pause' ? (input.atEnd ? 'ended' : 'paused') :
    blockers.length ? 'held' : 'running';
  const frame = input.presentation ?? {};
  const visible = lifecycle === 'ready' && !error && !recovering && !input.hidden && frame.visible === true;
  const presentation = {
    mode: visible ? frame.mode ?? 'unknown' : 'none',
    state: !visible ? 'unavailable' : frame.retained === true ? 'retained' :
      finite(frame.clock) === null ? 'unknown' : frame.clock === input.clock ? 'current' : 'behind',
    presentedClock: visible ? finite(frame.clock) : null,
    frameId: visible ? finite(frame.frameId) : null
  };
  const job = input.preparation ?? {};
  const preparation = {
    state: job.state ?? 'idle', reason: text(job.reason), scope: text(job.scope),
    nonBlocking: typeof job.nonBlocking === 'boolean' ? job.nonBlocking : null,
    done: finite(job.done), total: finite(job.total), error: text(job.error)
  };
  let code = state, message;
  if (recovering) {
    code = recovery.state === 'blocked' ? 'recovery-blocked' : 'graphics-recovery';
    message = recovery.state === 'blocked' ? 'Graphics recovery failed · reopen the replay' :
      recovery.state === 'reloading' ? 'Restoring replay graphics…' : 'Graphics interrupted · waiting for recovery…';
  } else if (error) message = 'Playback unavailable · see error details';
  else if (lifecycle === 'disposed') message = 'Replay closed';
  else if (lifecycle !== 'ready') message = 'Opening replay…';
  else {
    message = state === 'running' ? 'Playing' : state === 'ended' ? 'End of replay' : state === 'paused' ? 'Paused' :
      blockers[0] === 'document-hidden' ? 'Playback held while window is hidden' :
      blockers[0] === 'zero-speed' ? 'Playback held at zero speed' :
      waitingLabels[/error$/.test(input.viewReason ?? '') ? input.viewReason : input.blockReason] ?? 'Waiting for playback';
    const reason = text(input.viewReason) ?? preparation.reason;
    const detail = waitingLabels[reason];
    if (detail && !message.includes(detail)) message += ' · ' + detail.toLowerCase();
    else if (preparation.state === 'preparing' && !detail) message += preparation.nonBlocking ? ' · preparing body detail in background' : ' · preparing playback';
    else if (preparation.state === 'error' && !detail) message += ' · body detail unavailable';
    if (presentation.state === 'retained' || presentation.state === 'behind') message += ' · showing previous frame';
    else if (presentation.mode === 'fallback') message += ' · showing fallback map';
    if (preparation.state === 'preparing' && preparation.done !== null && preparation.total > 0 && preparation.done >= 0 && preparation.done <= preparation.total)
      message += ` (${preparation.done}/${preparation.total})`;
  }
  // Select/copy only primitives: diagnostics must not freeze or leak renderer objects.
  return freeze({schema: 'halo-playback-status/v1', lifecycle, observedAt: finite(input.observedAt),
    identity: {filmSha256: text(input.filmSha256), mapSha256: text(input.mapSha256),
      seekEpoch: finite(input.seekEpoch), sourceRevision: finite(input.sourceRevision), sourceUrl: text(input.sourceUrl)},
    requestedClock: finite(input.clock), requestedOrder: finite(input.order),
    transport: {intent, state, blocked: input.blocked === true, blockers, speed: finite(input.speed), clockSource: text(input.clockSource)},
    presentation, preparation, recovery, error,
    viewReason: text(input.viewReason), viewError: text(input.viewError), status: {code, message}});
}

export function createPlaybackStatus({historyLimit = 64} = {}) {
  const limit = Math.max(1, Math.min(256, Math.trunc(historyLimit) || 64));
  let snapshot = null, lastKey = null, sequence = 0;
  const history = [];
  const api = Object.freeze({schema: 'halo-playback-status/v1',
    get snapshot() { return snapshot; },
    get history() { return Object.freeze(history.slice()); }
  });
  return {api, update(input) {
    snapshot = playbackSnapshot(input);
    // Clocks, progress counts and current/behind frame cadence are live observations,
    // not lifecycle transitions. Do not fill history on every animation frame.
    const key = JSON.stringify([snapshot.lifecycle, snapshot.identity, snapshot.transport.intent,
      snapshot.transport.state, snapshot.transport.blocked, snapshot.transport.blockers, snapshot.transport.speed, snapshot.transport.clockSource,
      snapshot.presentation.mode, snapshot.presentation.state === 'retained',
      snapshot.preparation.state, snapshot.preparation.reason, snapshot.preparation.nonBlocking,
      snapshot.recovery, snapshot.error, snapshot.viewReason, snapshot.viewError]);
    if (key !== lastKey) {
      lastKey = key;
      history.push(Object.freeze({sequence: ++sequence, snapshot}));
      if (history.length > limit) history.shift();
    }
    return snapshot;
  }};
}
