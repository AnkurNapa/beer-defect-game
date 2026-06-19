#!/usr/bin/env node
// Load test: spin up N socket clients, join them, and drive every round with
// all of them answering. Proves the single Node process holds ~50 concurrent
// phones through real reveals. Runs its own server + engine in-process.
//   N=50 node scripts/loadtest.mjs
import http from 'node:http';
import { Server as IO } from 'socket.io';
import { io as Client } from 'socket.io-client';
import { readFileSync } from 'node:fs';
import * as repo from './../server/db/repository.js';
import { loadGame } from './../server/content/load.js';
import { initSockets } from './../server/socket/index.js';
import { loadEngine } from './../server/game/runtime.js';

const N = Number(process.env.N) || 50;
const PORT = Number(process.env.PORT) || 3993;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ack = (s, e, p) => new Promise((r) => s.emit(e, p, r));

const content = JSON.parse(readFileSync(new URL('../content/sample-game.json', import.meta.url), 'utf8'));
const session = repo.createSession({ isTest: true });
loadGame(session.id, content);

const srv = http.createServer();
const ioServer = new IO(srv);
initSockets(ioServer);
await new Promise((r) => srv.listen(PORT, r));
const engine = loadEngine();
const BASE = `http://localhost:${PORT}`;

console.log(`[loadtest] connecting ${N} clients...`);
const clients = [];
const tConnect = Date.now();
for (let i = 0; i < N; i++) {
  const c = Client(BASE, { transports: ['websocket'], forceNew: true });
  const currentRound = { roundId: null, options: [] };
  c.on('round_started', (r) => { currentRound.roundId = r.roundId; currentRound.options = r.options; });
  c.meta = currentRound;
  clients.push(c);
}
await Promise.all(clients.map((c) => new Promise((res) => c.on('connect', res))));
await Promise.all(clients.map((c, i) => ack(c, 'join', { name: 'p' + i, consent: true })));
console.log(`[loadtest] all ${N} joined in ${Date.now() - tConnect}ms (players in db: ${repo.countPlayers(session.id)})`);

const waitAnswered = async (roundId, target, ms = 8000) => {
  const t = Date.now();
  while (engine.counts(roundId).answered < target && Date.now() - t < ms) await sleep(25);
  return engine.counts(roundId).answered;
};

const rounds = repo.listRounds(session.id);
let allOk = true;
const latencies = [];
for (const r of rounds) {
  const tStart = Date.now();
  engine.startRound(r.id);
  await sleep(60); // let round_started fan out
  // every client answers with a rotating option (mix of correct/wrong)
  await Promise.all(clients.map((c, i) => {
    const opt = c.meta.options[i % c.meta.options.length];
    return ack(c, 'submit_answer', { roundId: r.id, selectedFlavor: opt });
  }));
  const answered = await waitAnswered(r.id, N);
  engine.reveal(r.id);
  const dt = Date.now() - tStart;
  latencies.push(dt);
  const ok = answered === N;
  allOk = allOk && ok;
  console.log(`[loadtest] sample ${r.sample_label}: ${answered}/${N} answered, round cycle ${dt}ms ${ok ? 'OK' : 'INCOMPLETE'}`);
}

engine.endGame();
const lb = repo.leaderboard(session.id);
console.log(`[loadtest] final leaderboard rows: ${lb.length}, top points: ${lb[0]?.points}`);
console.log(`[loadtest] clients connected: ${ioServer.engine.clientsCount}`);
console.log(`[loadtest] avg round cycle: ${Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)}ms`);

clients.forEach((c) => c.close());
ioServer.close();
srv.close();
console.log(allOk ? '\n[loadtest] PASS' : '\n[loadtest] FAIL (some rounds incomplete)');
process.exit(allOk ? 0 : 1);
