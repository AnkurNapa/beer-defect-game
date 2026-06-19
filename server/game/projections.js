// Hand-built outbound payloads (spine rule 2). Never spread a DB row to a
// client. round_started in particular MUST NOT carry correct_flavor; that field
// is revealed only at reveal time, in roundResultPayload.

/** Parse the options JSON defensively; a bad row must not throw on the hot path. */
function parseOptions(round) {
  try {
    const parsed = JSON.parse(round.options);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Sent when a round opens. Deliberately excludes correct_flavor. */
export function roundStartedPayload(round, abstainLabel) {
  return {
    roundId: round.id,
    orderIndex: round.order_index,
    sampleLabel: round.sample_label,
    isControl: !!round.is_control,
    isTriangle: !!round.is_triangle,
    options: parseOptions(round),
    abstainLabel,
    durationMs: round.duration_ms,
    startedAt: round.started_at, // wall clock, display only
  };
}

/** Sent at reveal. correct_flavor is allowed here, after the window is closed. */
export function roundResultPayload(round, leaderboard, counts) {
  return {
    roundId: round.id,
    sampleLabel: round.sample_label,
    correctFlavor: round.correct_flavor,
    isControl: !!round.is_control,
    counts,
    leaderboard: leaderboard.map((row, i) => ({
      rank: i + 1,
      playerId: row.player_id,
      name: row.name,
      points: row.points,
      correct: row.correct,
    })),
  };
}

/** A single player's private result for a round. */
export function personalResultPayload(answer, round) {
  if (!answer) {
    return { roundId: round.id, answered: false, isCorrect: false, points: 0 };
  }
  return {
    roundId: round.id,
    answered: true,
    selection: answer.selected_flavor,
    isAbstain: !!answer.is_abstain,
    isCorrect: !!answer.is_correct,
    responseMs: answer.response_ms,
    points: answer.points,
  };
}

/** Lobby list: id + name only, never reconnect_token. */
export function lobbyPayload(players) {
  return { count: players.length, players: players.map((p) => ({ id: p.id, name: p.name })) };
}
