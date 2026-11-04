/* Shared free-camera translation. Z stays independent of viewing pitch. */
(function (root) {
  'use strict';
  root.HaloCameraKeys = function ({ azimuth, move }) {
    const held = new Set();
    const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'PageUp', 'PageDown']);
    let frame = 0, previous = 0;
    const editable = target => target?.closest?.('input,select,textarea,[contenteditable]:not([contenteditable="false"])');
    function clear() { held.clear(); if (frame) cancelAnimationFrame(frame); frame = 0; }
    function translate(dt) {
      const a = azimuth(), forward = Number(held.has('KeyW')) - Number(held.has('KeyS'));
      const right = Number(held.has('KeyD')) - Number(held.has('KeyA'));
      const up = Number(held.has('KeyE') || held.has('PageUp')) - Number(held.has('KeyQ') || held.has('PageDown'));
      const length = Math.hypot(forward, right, up);
      if (!length) return;
      const speed = (held.has('ShiftLeft') || held.has('ShiftRight') ? 12 : 4) * dt / length;
      move([(Math.sin(a) * forward + Math.cos(a) * right) * speed,
        (Math.cos(a) * forward - Math.sin(a) * right) * speed, up * speed]);
    }
    function tick(now) {
      frame = 0;
      if (![...held].some(code => movement.has(code))) return;
      translate(Math.min(.05, Math.max(0, (now - previous) / 1000)));
      previous = now; frame = requestAnimationFrame(tick);
    }
    document.addEventListener('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey || editable(event.target)) { clear(); return; }
      const code = event.code;
      if (code === 'ShiftLeft' || code === 'ShiftRight') { held.add(code); return; }
      if (!movement.has(code)) return;
      event.preventDefault();
      if (held.has(code)) return;
      held.add(code);
      if (!frame) {
        // Make a short key tap useful even if keyup arrives before the next frame.
        translate(1 / 60); previous = performance.now(); frame = requestAnimationFrame(tick);
      }
    });
    document.addEventListener('keyup', event => held.delete(event.code));
    document.addEventListener('focusin', event => { if (editable(event.target)) clear(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
    root.addEventListener('blur', clear);
    return { clear };
  };
})(window);
