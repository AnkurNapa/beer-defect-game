// Socket layer: binds the transport to the engine. Every handler is wrapped in
// safeHandler (a throw is contained, never crashes the loop) and every outbound
// payload goes through emitSafe (the redaction tripwire).

import { safeHandler } from '../lib/safety.js';
import { emitSafe } from '../lib/projection.js';
import { validateName } from '../lib/validate.js';
import * as repo from '../db/repository.js';
import { getEngine, roomFor } from '../game/runtime.js';
import { lobbyPayload } from '../game/projections.js';
import { snapshotForPlayer } from './snapshot.js';
import { buildHostSnapshot } from './hostSnapshot.js';

export const MAX_PLAYERS = 50;

const reply = (ack, obj) => {
  if (typeof ack === 'function') ack(obj);
};

const hostRoom = (sessionId) => `host:${sessionId}`;

function pushHost(io, engine) {
  emitSafe(io.to(hostRoom(engine.session.id)), 'host_state', buildHostSnapshot(engine));
}

function bindSocket(socket, engine, player) {
  socket.data.playerId = player.id;
  socket.data.sessionId = engine.session.id;
  socket.join(roomFor(engine.session.id));
}

function broadcastLobby(io, engine) {
  const players = repo.listPlayers(engine.session.id);
  emitSafe(io.to(roomFor(engine.session.id)), 'lobby_update', lobbyPayload(players));
  pushHost(io, engine); // keep the presenter's player count live
}

async function broadcastReveal(io, engine, payload) {
  const room = roomFor(engine.session.id);
  emitSafe(io.to(room), 'round_revealed', payload);
  // each player gets their own private result
  const sockets = await io.in(room).fetchSockets();
  for (const s of sockets) {
    const pid = s.data?.playerId;
    if (pid) emitSafe(s, 'your_result', engine.personalResult(payload.roundId, pid));
  }
}

/** Wire engine lifecycle events to room broadcasts. Idempotent per engine. */
function attachBroadcasts(io, engine) {
  if (!engine || engine.__wired) return;
  engine.__wired = true;
  const room = roomFor(engine.session.id);
  // Each lifecycle event also refreshes the host's structural view, so the
  // presenter screen stays correct even on a timer-driven auto-lock.
  engine.on('round_started', (p) => { emitSafe(io.to(room), 'round_started', p); pushHost(io, engine); });
  engine.on('round_locked', (e) => { io.to(room).emit('round_locked', e); pushHost(io, engine); });
  engine.on('round_revealed', (p) => { broadcastReveal(io, engine, p); pushHost(io, engine); });
  engine.on('game_ended', (p) => { emitSafe(io.to(room), 'game_ended', p); pushHost(io, engine); });
}

export function initSockets(io) {
  attachBroadcasts(io, getEngine());

  io.on('connection', (socket) => {
    console.log(`[socket] connected ${socket.id} via ${socket.conn.transport.name}`);

    // Register a handler with the socket injected as the first arg. Socket.IO
    // calls listeners with (payload, ack); safeHandler expects (socket, ...).
    const on = (event, fn) =>
      socket.on(event, (payload, ack) => safeHandler(event, fn)(socket, payload, ack));

    on('join', (s, payload, ack) => {
        const engine = getEngine();
        if (!engine) return reply(ack, { ok: false, reason: 'no_active_session' });
        attachBroadcasts(io, engine);

        const { name, reconnectToken, consent } = payload || {};

        // Reconnect: a known token restores identity + score, no consent re-prompt.
        if (reconnectToken) {
          const existing = repo.getPlayerByToken(engine.session.id, reconnectToken);
          if (existing) {
            bindSocket(s, engine, existing);
            reply(ack, { ok: true, player: { id: existing.id, name: existing.name }, reconnectToken });
            emitSafe(s, 'snapshot', snapshotForPlayer(engine, existing.id));
            broadcastLobby(io, engine);
            return;
          }
          // unknown token (fresh session / cleared storage): fall through to a new join
        }

        if (consent !== true) return reply(ack, { ok: false, reason: 'consent_required' });
        const v = validateName(name);
        if (!v.ok) return reply(ack, { ok: false, reason: v.reason });
        if (repo.countPlayers(engine.session.id) >= MAX_PLAYERS) {
          return reply(ack, { ok: false, reason: 'room_full' });
        }

        const player = repo.createPlayer({ sessionId: engine.session.id, name: v.name });
        bindSocket(s, engine, player);
        repo.logEvent({ sessionId: engine.session.id, type: 'player.join', data: { playerId: player.id } });
        reply(ack, { ok: true, player: { id: player.id, name: player.name }, reconnectToken: player.reconnect_token });
        emitSafe(s, 'snapshot', snapshotForPlayer(engine, player.id));
        broadcastLobby(io, engine);
    });

    on('submit_answer', (s, payload, ack) => {
        const engine = getEngine();
        const playerId = s.data?.playerId;
        if (!engine || !playerId) return reply(ack, { ok: false, reason: 'not_joined' });

        const { roundId, selectedFlavor = null, abstain = false } = payload || {};
        const res = engine.submitAnswer({ playerId, roundId, selectedFlavor, abstain });

        if (!res.ok) return reply(ack, { ok: false, reason: res.reason });
        reply(ack, { ok: true, idempotent: res.idempotent, result: res.result });
        emitSafe(s, 'answer_result', res.result);
        io.to(roomFor(engine.session.id)).emit('answer_tick', res.counts);
    });

    on('resync', (s, _payload, ack) => {
        const engine = getEngine();
        const playerId = s.data?.playerId;
        if (!engine || !playerId) return reply(ack, { ok: false, reason: 'not_joined' });
        const snap = snapshotForPlayer(engine, playerId);
        reply(ack, { ok: true });
        emitSafe(s, 'snapshot', snap);
    });

    // ---- host / presenter ----
    // Authorized per command via the session host_token + host_epoch (not a
    // static shared secret). The token arrives once at host_join.
    const requireHost = () => {
      const engine = getEngine();
      if (!engine) return { reason: 'no_active_session' };
      if (!socket.data.isHost || socket.data.hostEpoch !== engine.session.host_epoch) {
        return { reason: 'not_host' };
      }
      return { engine };
    };

    on('host_join', (s, payload, ack) => {
      const engine = getEngine();
      if (!engine) return reply(ack, { ok: false, reason: 'no_active_session' });
      attachBroadcasts(io, engine);
      const { token } = payload || {};
      if (!token || token !== engine.session.host_token) {
        return reply(ack, { ok: false, reason: 'bad_host_token' });
      }
      s.data.isHost = true;
      s.data.hostEpoch = engine.session.host_epoch;
      s.join(roomFor(engine.session.id));
      s.join(hostRoom(engine.session.id));
      reply(ack, { ok: true, host: buildHostSnapshot(engine) });
    });

    on('start_round', (s, payload, ack) => {
      const { engine, reason } = requireHost();
      if (!engine) return reply(ack, { ok: false, reason });
      const res = engine.startRound(payload?.roundId);
      reply(ack, res.ok ? { ok: true } : { ok: false, reason: res.reason });
    });

    on('lock_round', (s, payload, ack) => {
      const { engine, reason } = requireHost();
      if (!engine) return reply(ack, { ok: false, reason });
      const res = engine.lockRound(payload?.roundId, 'host');
      reply(ack, res.ok ? { ok: true } : { ok: false, reason: res.reason });
    });

    on('reveal', (s, payload, ack) => {
      const { engine, reason } = requireHost();
      if (!engine) return reply(ack, { ok: false, reason });
      const res = engine.reveal(payload?.roundId);
      reply(ack, res.ok ? { ok: true } : { ok: false, reason: res.reason });
    });

    on('next_round', (s, _payload, ack) => {
      const { engine, reason } = requireHost();
      if (!engine) return reply(ack, { ok: false, reason });
      const next = engine.nextRound();
      if (!next) return reply(ack, { ok: false, reason: 'no_more_rounds' });
      const res = engine.startRound(next.id);
      reply(ack, res.ok ? { ok: true, roundId: next.id } : { ok: false, reason: res.reason });
    });

    on('end_game', (s, _payload, ack) => {
      const { engine, reason } = requireHost();
      if (!engine) return reply(ack, { ok: false, reason });
      engine.endGame();
      reply(ack, { ok: true });
    });

    socket.on('disconnect', (reason) => {
      console.log(`[socket] disconnected ${socket.id}: ${reason}`);
    });
  });
}
