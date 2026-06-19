// Server-enforced state machines. Every transition is validated, so an
// out-of-order or double-fired command (double-click start, late reveal,
// two host screens) is rejected instead of corrupting a round.

export const ROUND_STATES = ['draft', 'ready', 'open', 'locked', 'revealed', 'void'];
export const SESSION_STATES = ['lobby', 'active', 'ended'];

// from -> allowed next states
const ROUND_TRANSITIONS = {
  draft: ['ready', 'void'],
  ready: ['open', 'void'],
  open: ['locked', 'void'],
  locked: ['revealed', 'void'],
  revealed: [], // terminal
  void: [], // terminal
};

const SESSION_TRANSITIONS = {
  lobby: ['active', 'ended'],
  active: ['ended'],
  ended: [],
};

export function canRoundTransition(from, to) {
  return (ROUND_TRANSITIONS[from] || []).includes(to);
}

export function assertRoundTransition(from, to) {
  if (!canRoundTransition(from, to)) {
    throw new Error(`illegal_round_transition:${from}->${to}`);
  }
}

export function canSessionTransition(from, to) {
  return (SESSION_TRANSITIONS[from] || []).includes(to);
}

export function assertSessionTransition(from, to) {
  if (!canSessionTransition(from, to)) {
    throw new Error(`illegal_session_transition:${from}->${to}`);
  }
}

/** A round accepts answers only while open. */
export function isAnswerable(round) {
  return round?.status === 'open';
}

/** A round is non-terminal (worth resuming after a restart). */
export function isResumable(round) {
  return round && ['ready', 'open', 'locked'].includes(round.status);
}
