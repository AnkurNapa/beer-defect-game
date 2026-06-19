#!/usr/bin/env node
// Full-event dry run with the sample content. Spins up the real server, joins a
// roster of named players over sockets, drives the host through every sample,
// has players answer with varying skill and speed, then exports the results.
// This is a simulation of a live night, not a unit test.
import http from 'node:http';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Server as IO } from 'socket.io';
import { io as Client } from 'socket.io-client';
import * as repo from './../server/db/repository.js';
import { loadGame } from './../server/content/load.js';
import { initSockets } from './../server/socket/index.js';
import { loadEngine } from './../server/game/runtime.js';
import { exportBundle } from './../server/export.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ack = (s, e, p) => new Promise((r) => s.emit(e, p, r));
const PORT = 3992;

// roster: name + skill (probability of detecting the defect correctly)
const ROSTER = [
  { name: 'Priya', skill: 0.9 },
  { name: 'Sam', skill: 0.85 },
  { name: 'Mike', skill: 0.75 },
  { name: 'Sara', skill: 0.7 },
  { name: 'Lee', skill: 0.6 },
  { name: 'Jordan', skill: 0.55 },
  { name: 'Alex', skill: 0.45 },
  { name: 'Casey', skill: 0.35 },
];

// ---- boot ----
const content = JSON.parse(readFileSync(new URL('../content/sample-game.json', import.meta.url), 'utf8'));
const session = repo.createSession({ isTest: true });
loadGame(session.id, content);

const srv = http.createServer();
const ioServer = new IO(srv);
initSockets(ioServer);
await new Promise((r) => srv.listen(PORT, r));
const engine = loadEngine({ abstainLabel: content.abstainLabel });
const BASE = `http://localhost:${PORT}`;

console.log(`\n🍺  DRY RUN — "${content.title}"  (PIN ${session.join_pin})\n`);

// ---- players join ----
const players = [];
for (const def of ROSTER) {
  const c = Client(BASE, { transports: ['websocket'], forceNew: true });
  await new Promise((res) => c.on('connect', res));
  // each player answers when a round opens, with skill-based correctness + a speed stagger
  c.on('round_started', (round) => {
    const correct = repo.getRound(round.roundId).correct_flavor;
    let payload;
    const roll = Math.random();
    if (roll < def.skill) payload = { roundId: round.roundId, selectedFlavor: correct };
    else if (roll > 0.9) payload = { roundId: round.roundId, abstain: true };
    else {
      const wrong = round.options.filter((o) => o !== correct);
      payload = { roundId: round.roundId, selectedFlavor: wrong[Math.floor(Math.random() * wrong.length)] };
    }
    // better tasters tend to answer a touch faster; everyone within ~2.5s
    const delay = 300 + (1 - def.skill) * 1500 + Math.random() * 1000;
    setTimeout(() => c.emit('submit_answer', payload, () => {}), delay);
  });
  const j = await ack(c, 'join', { name: def.name, consent: true });
  players.push({ def, client: c, token: j.reconnectToken });
}
console.log(`👥  ${players.length} players joined: ${ROSTER.map((r) => r.name).join(', ')}\n`);

// ---- host drives the night over a socket ----
const host = Client(BASE, { transports: ['websocket'], forceNew: true });
await new Promise((res) => host.on('connect', res));
const hj = await ack(host, 'host_join', { token: session.host_token });
if (!hj.ok) throw new Error('host_join failed: ' + hj.reason);

const rounds = repo.listRounds(session.id);
for (const r of rounds) {
  const res = await ack(host, 'next_round', {});
  if (!res.ok) throw new Error('next_round failed: ' + res.reason);
  const roundId = res.roundId;

  // wait for everyone to answer (or a 4s cap), then reveal
  const t0 = Date.now();
  while (engine.counts(roundId).answered < players.length && Date.now() - t0 < 4000) await sleep(50);
  await ack(host, 'reveal', { roundId });

  const round = repo.getRound(roundId);
  const counts = engine.counts(roundId);
  const board = repo.leaderboard(session.id);
  const tag = round.is_control ? ' (clean control)' : '';
  console.log(`🧪  Sample ${round.sample_label}${tag} — answer: ${round.correct_flavor}`);
  console.log(`    ${counts.correct}/${counts.answered} correct, ${counts.abstain} abstained`);
  console.log(`    leader: ${board[0].name} (${board[0].points} pts)\n`);
}

await ack(host, 'end_game', {});

// ---- final standings + export ----
const final = repo.leaderboard(session.id);
console.log('🏆  FINAL STANDINGS');
final.forEach((row, i) => {
  const medal = ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;
  console.log(`    ${medal} ${row.name.padEnd(8)} ${String(row.points).padStart(5)} pts   (${row.correct}/${rounds.length} correct)`);
});

const outDir = join(process.cwd(), 'exports', `dryrun-${session.join_pin}`);
const files = exportBundle(session.id, outDir);
console.log(`\n📄  Exported:`);
for (const [k, p] of Object.entries(files)) console.log(`    ${k}: ${p}`);

players.forEach((p) => p.client.close());
host.close();
ioServer.close();
srv.close();
console.log('\n✅  Dry run complete.');
process.exit(0);
