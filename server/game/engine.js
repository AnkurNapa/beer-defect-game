// Game engine: the in-memory lifecycle of the active round on top of the DB.
// Transport-agnostic — it returns projections and emits lifecycle events; the
// socket layer (Phase 3/4) does the broadcasting and authorization.
//
// Timing discipline: the answer window is judged from a MONOTONIC mark, never
// from the setTimeout firing. The timer only nudges an auto-lock; the monotonic
// check is the authority, so NTP jumps / sleep cannot let a late answer through.
//
// Answer policy: FIRST answer wins (INSERT OR IGNORE). This is simpler than an
// upsert and closes the "tap wrong fast to grab the timestamp, fix it later"
// exploit. The client disables the buttons after the first submit.

import { EventEmitter } from 'node:events';

import { monotonicMs, wallNow, isWithinWindow } from '../lib/clock.js';
import * as repo from '../db/repository.js';
import { assertRoundTransition, canRoundTransition } from './state.js';
import { calculatePoints } from './scoring.js';
import { roundStartedPayload, roundResultPayload, personalResultPayload } from './projections.js';

const GRACE_MS = 750;

export class GameEngine extends EventEmitter {
  constructor(session, { abstainLabel } = {}) {
    super();
    this.session = session;
    this.abstainLabel = abstainLabel || "Not sure / can't detect";
    this.activeRound = null;
    this.startMono = null;
    this.lockTimer = null;
  }

  /** Build an engine for the active session and rehydrate any live round. */
  static loadActive({ abstainLabel } = {}) {
    const session = repo.getActiveSession();
    if (!session) return null;
    const engine = new GameEngine(session, { abstainLabel });
    engine._rehydrate();
    return engine;
  }

  _rehydrate() {
    const rounds = repo.listRounds(this.session.id);
    const live = rounds.find((r) => ['open', 'locked'].includes(r.status));
    if (!live) return;

    if (live.status === 'locked') {
      this.activeRound = live; // awaiting reveal, no timer
      return;
    }
    // open: recompute remaining from the stored wall start
    const elapsed = wallNow() - (live.started_at ?? wallNow());
    if (elapsed >= live.duration_ms) {
      repo.setRoundStatus(live.id, 'locked');
      this.activeRound = repo.getRound(live.id);
      this.emit('round_locked', { roundId: live.id, reason: 'resume_expired' });
      return;
    }
    this.activeRound = live;
    this.startMono = monotonicMs() - elapsed; // anchor monotonic to elapsed wall time
    this._scheduleLock(live.duration_ms - elapsed);
    this.emit('round_resumed', { roundId: live.id, remainingMs: live.duration_ms - elapsed });
  }

  _scheduleLock(ms) {
    this._clearTimer();
    this.lockTimer = setTimeout(() => this._autoLock(), Math.max(0, ms));
  }

  _clearTimer() {
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = null;
  }

  _autoLock() {
    if (this.activeRound && this.activeRound.status === 'open') {
      this.lockRound(this.activeRound.id, 'timer');
    }
  }

  // ---- host operations ----

  /** Open a round for answers. Walks draft -> ready -> open as needed. */
  startRound(roundId) {
    const round = repo.getRound(roundId);
    if (!round) return { ok: false, reason: 'no_such_round' };
    if (this.activeRound && this.activeRound.status === 'open') {
      return { ok: false, reason: 'round_already_open' };
    }

    if (round.status === 'draft') {
      assertRoundTransition('draft', 'ready');
      repo.setRoundStatus(roundId, 'ready');
      round.status = 'ready';
    }
    if (!canRoundTransition(round.status, 'open')) {
      return { ok: false, reason: `cannot_open_from_${round.status}` };
    }

    const startWall = wallNow();
    this.startMono = monotonicMs();
    assertRoundTransition(round.status, 'open');
    repo.setRoundStatus(roundId, 'open', { startedAt: startWall });
    repo.setCurrentRound(this.session.id, roundId);
    if (this.session.status === 'lobby') {
      repo.setSessionStatus(this.session.id, 'active');
      this.session.status = 'active';
    }
    this.activeRound = repo.getRound(roundId);
    this._scheduleLock(this.activeRound.duration_ms);
    repo.logEvent({ sessionId: this.session.id, type: 'round.start', data: { roundId } });

    const payload = roundStartedPayload(this.activeRound, this.abstainLabel);
    this.emit('round_started', payload);
    return { ok: true, payload };
  }

  /**
   * Score one player's answer. Server-authoritative: correctness, response time,
   * and points are computed here, never trusted from the client.
   */
  submitAnswer({ playerId, roundId, selectedFlavor = null, abstain = false }) {
    const round = this.activeRound;
    if (!round || round.id !== roundId) return { ok: false, reason: 'stale_round' };
    if (round.status !== 'open') return { ok: false, reason: 'not_open' };
    if (this.startMono == null || !isWithinWindow(this.startMono, round.duration_ms, GRACE_MS)) {
      return { ok: false, reason: 'too_late' };
    }

    const options = safeOptions(round);
    let isCorrect = false;
    let isAbstain = false;
    let selection = null;

    if (abstain) {
      // Triangle (odd-one-out) rounds force a choice: no abstaining.
      if (round.is_triangle) return { ok: false, reason: 'abstain_not_allowed' };
      isAbstain = true;
    } else {
      if (!options.includes(selectedFlavor)) return { ok: false, reason: 'invalid_option' };
      selection = selectedFlavor;
      isCorrect = selectedFlavor === round.correct_flavor;
    }

    const elapsed = monotonicMs() - this.startMono;
    const responseMs = Math.round(Math.min(Math.max(elapsed, 0), round.duration_ms));
    const points = isAbstain ? 0 : calculatePoints(isCorrect, responseMs, round.duration_ms);

    const { inserted, answer } = repo.insertAnswer({
      roundId,
      playerId,
      selectedFlavor: selection,
      isAbstain,
      isCorrect,
      responseMs,
      points,
    });

    return {
      ok: true,
      idempotent: !inserted, // already answered: first answer stands
      result: personalResultPayload(answer, round),
      counts: this.counts(roundId),
    };
  }

  /** Close the answer window. Idempotent if already locked. */
  lockRound(roundId, reason = 'host') {
    const round = repo.getRound(roundId);
    if (!round) return { ok: false, reason: 'no_such_round' };
    if (round.status === 'locked') return { ok: true, already: true };
    if (!canRoundTransition(round.status, 'locked')) {
      return { ok: false, reason: `cannot_lock_from_${round.status}` };
    }
    repo.setRoundStatus(roundId, 'locked');
    this._clearTimer();
    if (this.activeRound && this.activeRound.id === roundId) this.activeRound.status = 'locked';
    repo.logEvent({ sessionId: this.session.id, type: 'round.lock', data: { roundId, reason } });
    this.emit('round_locked', { roundId, reason });
    return { ok: true };
  }

  /** Reveal the answer + standings. Locks first if the host revealed early. */
  reveal(roundId) {
    let round = repo.getRound(roundId);
    if (!round) return { ok: false, reason: 'no_such_round' };
    if (round.status === 'open') {
      this.lockRound(roundId, 'reveal');
      round = repo.getRound(roundId);
    }
    if (round.status === 'revealed') {
      return { ok: true, already: true, payload: this._buildResult(round) };
    }
    if (!canRoundTransition(round.status, 'revealed')) {
      return { ok: false, reason: `cannot_reveal_from_${round.status}` };
    }
    repo.setRoundStatus(roundId, 'revealed');
    round = repo.getRound(roundId);
    if (this.activeRound && this.activeRound.id === roundId) this.activeRound = round;
    repo.logEvent({ sessionId: this.session.id, type: 'round.reveal', data: { roundId } });
    const payload = this._buildResult(round);
    this.emit('round_revealed', payload);
    return { ok: true, payload };
  }

  endGame() {
    this._clearTimer();
    repo.setSessionStatus(this.session.id, 'ended');
    this.session.status = 'ended';
    repo.logEvent({ sessionId: this.session.id, type: 'game.end' });
    const payload = { leaderboard: repo.leaderboard(this.session.id) };
    this.emit('game_ended', payload);
    return { ok: true, payload };
  }

  // ---- read helpers ----

  /** The next round to run: lowest order_index not yet started. */
  nextRound() {
    return repo.listRounds(this.session.id).find((r) => ['draft', 'ready'].includes(r.status)) || null;
  }

  counts(roundId) {
    const answers = repo.listAnswersForRound(roundId);
    return {
      total: repo.countPlayers(this.session.id),
      answered: answers.length,
      correct: answers.filter((a) => a.is_correct).length,
      abstain: answers.filter((a) => a.is_abstain).length,
    };
  }

  personalResult(roundId, playerId) {
    return personalResultPayload(repo.getAnswer(roundId, playerId), repo.getRound(roundId));
  }

  _buildResult(round) {
    return roundResultPayload(round, repo.leaderboard(this.session.id), this.counts(round.id));
  }
}

function safeOptions(round) {
  try {
    const parsed = JSON.parse(round.options);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
