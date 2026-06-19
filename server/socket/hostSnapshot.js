// Host/presenter view state. Deliberately omits correct_flavor: the host screen
// is PROJECTED, so showing the answer before reveal would leak it to the room.
// The presenter already knows the answers from their content sheet.

import * as repo from '../db/repository.js';

export function buildHostSnapshot(engine) {
  const session = engine.session;
  const active = engine.activeRound;
  const next = engine.nextRound();

  return {
    session: { pin: session.join_pin, status: session.status, isTest: !!session.is_test },
    rounds: repo.listRounds(session.id).map((r) => ({
      roundId: r.id,
      label: r.sample_label,
      orderIndex: r.order_index,
      status: r.status,
      isControl: !!r.is_control,
      durationMs: r.duration_ms,
    })),
    current: active
      ? {
          roundId: active.id,
          label: active.sample_label,
          status: active.status,
          isControl: !!active.is_control,
          durationMs: active.duration_ms,
          startedAt: active.started_at,
        }
      : null,
    next: next ? { roundId: next.id, label: next.sample_label } : null,
    counts: active
      ? engine.counts(active.id)
      : { total: repo.countPlayers(session.id), answered: 0, correct: 0, abstain: 0 },
    leaderboard: repo.leaderboard(session.id),
  };
}
