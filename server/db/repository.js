// Data access. Thin, prepared, and the single source of truth for derived
// state: the leaderboard is computed from answers, never from a stored total.

import { db } from './db.js';
import { newId, newToken, newJoinPin } from '../lib/ids.js';
import { wallNow } from '../lib/clock.js';

// ---- sessions ----

export function createSession({ isTest = false } = {}) {
  const session = {
    id: newId(),
    generation_id: newId(),
    join_pin: newJoinPin(),
    host_token: newToken(),
    is_test: isTest ? 1 : 0,
    created_at: wallNow(),
  };
  db.prepare(
    `INSERT INTO sessions (id, generation_id, join_pin, host_token, is_test, created_at)
     VALUES (@id, @generation_id, @join_pin, @host_token, @is_test, @created_at)`,
  ).run(session);
  return getSession(session.id);
}

export function getSession(id) {
  return db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id);
}

/** Idempotent boot: the most recent session that has not ended. */
export function getActiveSession() {
  return db
    .prepare(`SELECT * FROM sessions WHERE status != 'ended' ORDER BY created_at DESC LIMIT 1`)
    .get();
}

export function setSessionStatus(id, status) {
  const patch = status === 'ended' ? `, ended_at = ${wallNow()}` : '';
  db.prepare(`UPDATE sessions SET status = ?${patch} WHERE id = ?`).run(status, id);
}

export function setCurrentRound(sessionId, roundId) {
  db.prepare(`UPDATE sessions SET current_round_id = ? WHERE id = ?`).run(roundId, sessionId);
}

/** Atomically increment and return the next command sequence number. */
export function nextCommandSeq(sessionId) {
  const row = db
    .prepare(`UPDATE sessions SET command_seq = command_seq + 1 WHERE id = ? RETURNING command_seq`)
    .get(sessionId);
  return row?.command_seq ?? null;
}

export function bumpHostEpoch(sessionId) {
  const row = db
    .prepare(`UPDATE sessions SET host_epoch = host_epoch + 1 WHERE id = ? RETURNING host_epoch`)
    .get(sessionId);
  return row?.host_epoch ?? null;
}

// ---- players ----

export function createPlayer({ sessionId, name }) {
  const player = {
    id: newId(),
    session_id: sessionId,
    name,
    reconnect_token: newToken(),
    joined_at: wallNow(),
  };
  db.prepare(
    `INSERT INTO players (id, session_id, name, reconnect_token, joined_at)
     VALUES (@id, @session_id, @name, @reconnect_token, @joined_at)`,
  ).run(player);
  return player;
}

export function getPlayerByToken(sessionId, token) {
  return db
    .prepare(`SELECT * FROM players WHERE session_id = ? AND reconnect_token = ?`)
    .get(sessionId, token);
}

export function getPlayer(id) {
  return db.prepare(`SELECT * FROM players WHERE id = ?`).get(id);
}

export function listPlayers(sessionId) {
  return db
    .prepare(`SELECT * FROM players WHERE session_id = ? ORDER BY joined_at ASC`)
    .all(sessionId);
}

export function countPlayers(sessionId) {
  return db.prepare(`SELECT COUNT(*) AS n FROM players WHERE session_id = ?`).get(sessionId).n;
}

// ---- rounds ----

export function createRound({
  sessionId,
  orderIndex,
  sampleLabel,
  correctFlavor = null,
  options,
  durationMs,
  isControl = false,
  isTriangle = false,
}) {
  const round = {
    id: newId(),
    session_id: sessionId,
    order_index: orderIndex,
    sample_label: sampleLabel,
    correct_flavor: correctFlavor,
    options: JSON.stringify(options),
    duration_ms: durationMs,
    is_control: isControl ? 1 : 0,
    is_triangle: isTriangle ? 1 : 0,
    created_at: wallNow(),
  };
  db.prepare(
    `INSERT INTO rounds (id, session_id, order_index, sample_label, correct_flavor,
                         options, duration_ms, is_control, is_triangle, created_at)
     VALUES (@id, @session_id, @order_index, @sample_label, @correct_flavor,
             @options, @duration_ms, @is_control, @is_triangle, @created_at)`,
  ).run(round);
  return getRound(round.id);
}

export function getRound(id) {
  return db.prepare(`SELECT * FROM rounds WHERE id = ?`).get(id);
}

export function listRounds(sessionId) {
  return db
    .prepare(`SELECT * FROM rounds WHERE session_id = ? ORDER BY order_index ASC`)
    .all(sessionId);
}

export function setRoundStatus(id, status, { startedAt } = {}) {
  if (startedAt !== undefined) {
    db.prepare(`UPDATE rounds SET status = ?, started_at = ? WHERE id = ?`).run(status, startedAt, id);
  } else {
    db.prepare(`UPDATE rounds SET status = ? WHERE id = ?`).run(status, id);
  }
}

// ---- answers ----

/**
 * Insert an answer idempotently. The UNIQUE(round_id, player_id) constraint plus
 * INSERT OR IGNORE means a double-tap / replay / forge is a silent no-op rather
 * than a double score. Returns { inserted } and the surviving row.
 */
export function insertAnswer({
  roundId,
  playerId,
  selectedFlavor = null,
  isAbstain = false,
  isCorrect = false,
  responseMs,
  points = 0,
}) {
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO answers
         (id, round_id, player_id, selected_flavor, is_abstain, is_correct, response_ms, points, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(newId(), roundId, playerId, selectedFlavor, isAbstain ? 1 : 0, isCorrect ? 1 : 0, responseMs, points, wallNow());
  return { inserted: info.changes === 1, answer: getAnswer(roundId, playerId) };
}

export function getAnswer(roundId, playerId) {
  return db.prepare(`SELECT * FROM answers WHERE round_id = ? AND player_id = ?`).get(roundId, playerId);
}

export function listAnswersForRound(roundId) {
  return db.prepare(`SELECT * FROM answers WHERE round_id = ?`).all(roundId);
}

// ---- derived leaderboard (never a stored total) ----

export function leaderboard(sessionId) {
  return db
    .prepare(
      `SELECT p.id            AS player_id,
              p.name          AS name,
              COALESCE(SUM(a.points), 0)      AS points,
              COALESCE(SUM(a.is_correct), 0)  AS correct,
              COALESCE(SUM(a.response_ms), 0) AS total_response_ms
       FROM players p
       LEFT JOIN answers a ON a.player_id = p.id
       WHERE p.session_id = ?
       GROUP BY p.id
       ORDER BY points DESC, correct DESC, total_response_ms ASC, p.joined_at ASC`,
    )
    .all(sessionId);
}

// ---- event log ----

export function logEvent({ sessionId = null, seq = null, type, data = null }) {
  db.prepare(
    `INSERT INTO event_log (session_id, seq, type, data, created_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(sessionId, seq, type, data == null ? null : JSON.stringify(data), wallNow());
}

export function recentEvents(sessionId, limit = 40) {
  return db
    .prepare(`SELECT type, data, created_at FROM event_log WHERE session_id = ? ORDER BY id DESC LIMIT ?`)
    .all(sessionId, limit);
}
