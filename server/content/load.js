// Load validated content into a session. Linting happens first and hard-fails,
// so a session can never hold a misconfigured round.

import { lintGame } from './lint.js';
import { createRound } from '../db/repository.js';

/**
 * Validate content, then insert all rounds for the session.
 * Throws with a readable, aggregated error list if linting fails.
 * Returns the normalized rounds that were inserted.
 */
export function loadGame(sessionId, content) {
  const { ok, errors, rounds } = lintGame(content);
  if (!ok) {
    throw new Error(`content failed lint:\n  - ${errors.join('\n  - ')}`);
  }

  for (const r of rounds) {
    createRound({
      sessionId,
      orderIndex: r.orderIndex,
      sampleLabel: r.label,
      correctFlavor: r.correctFlavor,
      options: r.options,
      durationMs: r.durationMs,
      isControl: r.isControl,
      isTriangle: r.isTriangle,
    });
  }
  return rounds;
}
