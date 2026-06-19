// Timing discipline (edge-case spine rule 4):
// - monotonicMs() is for all DURATION math (round windows, response time).
//   It never jumps backward on NTP correction or sleep/resume.
// - wallNow() is for DISPLAY and storage only (human-readable timestamps).
//
// Never compute a round window or response_ms from wallNow().

import { performance } from 'node:perf_hooks';

/** Monotonic milliseconds since process start. Use for all elapsed-time math. */
export function monotonicMs() {
  return performance.now();
}

/** Wall-clock epoch milliseconds. Display and storage only. */
export function wallNow() {
  return Date.now();
}

/**
 * Whether an answer arriving now is still inside the round window.
 * Computed from a monotonic start mark, never from a setTimeout firing.
 * A small grace covers network/tunnel latency on the final tap.
 */
export function isWithinWindow(startMonotonicMs, durationMs, graceMs = 750) {
  return monotonicMs() - startMonotonicMs <= durationMs + graceMs;
}
