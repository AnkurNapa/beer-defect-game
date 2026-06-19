// Authoritative snapshot (spine rule 3). On every (re)connect the client learns
// its phase from THIS, never from its own prior screen or a local timer. This
// single payload is what makes the iOS-background / refresh / late-join / resume
// families all resolve correctly.

import * as repo from '../db/repository.js';
import { roundStartedPayload, roundResultPayload, personalResultPayload } from '../game/projections.js';

/**
 * Build the full client state for one player.
 * phase: lobby | question | answered | locked | result | ended
 */
export function snapshotForPlayer(engine, playerId) {
  const player = repo.getPlayer(playerId);
  const base = {
    phase: 'lobby',
    player: player ? { id: player.id, name: player.name } : null,
  };

  if (engine.session.status === 'ended') {
    return { ...base, phase: 'ended', leaderboard: repo.leaderboard(engine.session.id) };
  }

  const round = engine.activeRound;
  if (!round) return base;

  const yourAnswer = repo.getAnswer(round.id, playerId);

  if (round.status === 'revealed') {
    return {
      ...base,
      phase: 'result',
      result: roundResultPayload(round, repo.leaderboard(engine.session.id), engine.counts(round.id)),
      yourResult: personalResultPayload(yourAnswer, round),
    };
  }

  if (round.status === 'locked') {
    return {
      ...base,
      phase: 'locked',
      round: roundStartedPayload(round, engine.abstainLabel),
      yourResult: personalResultPayload(yourAnswer, round),
    };
  }

  // open
  const roundPayload = roundStartedPayload(round, engine.abstainLabel);
  if (yourAnswer) {
    return { ...base, phase: 'answered', round: roundPayload, yourResult: personalResultPayload(yourAnswer, round) };
  }
  return { ...base, phase: 'question', round: roundPayload };
}
