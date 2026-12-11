// Command sequencing only. The affine transport still owns elapsed time;
// renderer readiness still owns its existing block decisions.
export function createPlaybackCommands({state, firstClock, lastClock, records, recordIndex,
  startClock, transport, audio, dolly, effects}) {
  const clamp = clock => Math.max(firstClock, Math.min(lastClock, clock));

  function pause() {
    // Repeated pauses intentionally still reset the anchor and stop voices.
    transport.reset();
    state.playing = false;
    audio.stop();
    effects.playLabel(false);
  }
  function play() {
    if (state.playing) return;
    transport.reset();
    // End-of-film restart historically bypasses seek hooks and its epoch bump.
    if (state.clock >= lastClock) state.clock = startClock();
    state.playing = true;
    state.order = Infinity;
    effects.resetFrameTime();
    effects.playLabel(true);
    dolly()?.onPlay();
    effects.invalidate();
  }
  function toggle() {
    if (state.playing) { pause(); effects.invalidate(); }
    else play();
  }
  function seek(clock, {order = Infinity, preservePlaying = false} = {}) {
    // Reject before ending a dolly recording or invalidating any resources.
    if (!Number.isFinite(clock)) return;
    dolly()?.beforeSeek();
    effects.beginSeek();
    if (!preservePlaying) pause();
    audio.discontinuity();
    transport.reset();
    state.clock = clamp(clock);
    state.order = order;
    // Camera path consumers must see the newly committed clock and order.
    dolly()?.onSeek();
    effects.endSeek({clock:state.clock, order:state.order, preservePlaying});
  }
  function step(delta) {
    const index = Math.max(0, Math.min(records.length - 1, recordIndex(state.clock, state.order) + delta));
    const record = records[index];
    seek(record[0], {order:record[2]});
  }
  function start() { seek(startClock()); }
  const commands = Object.freeze({schema:'halo-playback-commands/v1', play, pause, toggle, seek,
    previous:()=>step(-1), next:()=>step(1), start});

  return Object.freeze({commands,
    advance(value) {
      // No seek effects for ordinary transport samples, including the final tick.
      if (state.playing && value !== state.clock) {
        state.clock = clamp(value);
        state.order = Infinity;
        effects.invalidate();
        if (state.clock >= lastClock) pause();
      }
    },
    initializePosition(clock) {
      // Initial placement precedes playback. Preserve its historical fallback
      // and absence of seek/audio/camera side effects.
      state.clock = clock;
      if (!Number.isFinite(state.clock)) state.clock = startClock();
    },
    alignViewStart(clock) {
      // First-person's initial recorded sample is a view alignment, not a seek.
      state.clock = clock;
      state.order = Infinity;
    },
    restore({clock, order, playing}) {
      seek(clock, {order:order === null ? Infinity : order});
      // Recovery must not invoke Play (which can restart at EOF or drive dolly).
      state.playing = playing === true;
      effects.resetFrameTime();
      effects.playLabel(state.playing);
    }
  });
}
