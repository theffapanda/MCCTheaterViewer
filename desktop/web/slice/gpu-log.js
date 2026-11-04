/**
 * Lightweight GPU diagnostic logger for the Evidence & Limitations panel.
 *
 * Writes timestamped entries to #gpuLog in the inspector aside.
 * Entries are capped at MAX_ENTRIES to avoid DOM bloat during long sessions.
 *
 * Usage:
 *   import { gpuLog } from './gpu-log.js';
 *   gpuLog('info', 'World shader preparation starting');
 *   gpuLog('warn', 'Generation mismatch: expected 3, got 4');
 *   gpuLog('error', 'Terrain array upload failed (1281)');
 *   gpuLog('success', 'Context programs disposed cleanly');
 */

const MAX_ENTRIES = 200;
const container = () => document.getElementById('gpuLog');
const summary = () => document.getElementById('gpuLogSummary');

let counts = { info: 0, warn: 0, error: 0, success: 0 };
let totalLogged = 0;

function formatTime() {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

function trim() {
  const el = container();
  if (!el) return;
  while (el.children.length >= MAX_ENTRIES) {
    el.removeChild(el.firstChild);
  }
}

function updateSummary() {
  if (!summary()) return;
  const parts = [];
  if (counts.error) parts.push(`${counts.error} error${counts.error > 1 ? 's' : ''}`);
  if (counts.warn) parts.push(`${counts.warn} warning${counts.warn > 1 ? 's' : ''}`);
  if (counts.success) parts.push(`${counts.success} success`);
  if (counts.info) parts.push(`${counts.info} info`);
  summary().textContent = parts.length ? parts.join(' · ') : 'No GPU events yet';
}

export function gpuLog(level, message, context = '') {
  const el = container();
  if (!el) return;

  counts[level] = (counts[level] || 0) + 1;
  totalLogged++;

  const entry = document.createElement('div');
  entry.className = `gpu-log-entry ${level}`;

  const time = document.createElement('span');
  time.className = 'gpu-log-time';
  time.textContent = formatTime();

  const msg = document.createElement('span');
  msg.className = 'gpu-log-msg';
  msg.textContent = message;

  entry.appendChild(time);
  entry.appendChild(msg);

  if (context) {
    const ctx = document.createElement('span');
    ctx.className = 'gpu-log-msg';
    ctx.style.color = 'var(--muted)';
    ctx.style.fontSize = '9px';
    ctx.textContent = context;
    entry.appendChild(ctx);
  }

  el.appendChild(entry);
  trim();
  updateSummary();

  // Auto-scroll to bottom
  el.scrollTop = el.scrollHeight;
}

// Expose a flush helper for testing / cleanup
gpuLog.reset = function () {
  counts = { info: 0, warn: 0, error: 0, success: 0 };
  totalLogged = 0;
  const el = container();
  if (el) el.innerHTML = '';
  updateSummary();
};

export function getGpuLogCounts() {
  return { ...counts, total: totalLogged };
}
