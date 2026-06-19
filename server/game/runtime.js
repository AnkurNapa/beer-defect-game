// App-level holder for the single active GameEngine. The server runs one game
// at a time. The engine is (re)built from the active session in the DB, so a
// restart resumes the same game.

import { GameEngine } from './engine.js';
import { getActiveSession } from '../db/repository.js';
import { DEFAULT_ABSTAIN_LABEL } from '../content/lint.js';

let engine = null;

/** The room every player and host socket joins for a session. */
export function roomFor(sessionId) {
  return `session:${sessionId}`;
}

/** Build (or rebuild) the engine from the active session. Returns it or null. */
export function loadEngine({ abstainLabel = DEFAULT_ABSTAIN_LABEL } = {}) {
  engine = GameEngine.loadActive({ abstainLabel });
  return engine;
}

/** Current engine, lazily loaded if a session has appeared since boot. */
export function getEngine() {
  if (!engine && getActiveSession()) loadEngine();
  return engine;
}
