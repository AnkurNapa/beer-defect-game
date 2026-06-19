// Phase 0: one-port server (HTTP + Socket.IO) with the resilience spine.
// Express serves the client AND the WebSocket on the same origin, so a single
// tunnel exposes everything with no CORS and no mixed-content.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import express from 'express';
import { Server as SocketServer } from 'socket.io';
import QRCode from 'qrcode';

import { config } from './config.js';
import { installCrashGuards } from './lib/safety.js';
import { monotonicMs, wallNow } from './lib/clock.js';
import { getActiveSession, listRounds, logEvent, recentEvents } from './db/repository.js';
import { initSockets } from './socket/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

installCrashGuards();

const app = express();

// Static client (a real Vite build replaces public/ in Phase 3).
app.use(express.static(join(__dirname, '..', 'public')));

// Health check used by the launch script before showing the QR (Phase 6).
app.get('/healthz', (_req, res) => {
  res.json({ ok: true, uptimeMs: Math.round(monotonicMs()), wall: wallNow() });
});

// The public join URL is written here by the launch script once the tunnel URL
// is known. The host page polls /api/join-url so the QR appears only WHEN READY
// and always reflects the current (rotating) tunnel URL, even across restarts.
const PUBLIC_URL_FILE = join(__dirname, '..', 'runtime', 'public-url.txt');

app.get('/api/join-url', (_req, res) => {
  try {
    if (existsSync(PUBLIC_URL_FILE)) {
      const url = readFileSync(PUBLIC_URL_FILE, 'utf8').trim();
      if (url) return res.json({ ready: true, url });
    }
  } catch {
    // fall through to not-ready
  }
  res.json({ ready: false });
});

// QR for the join URL, rendered server-side as SVG. The host page asks for a QR
// of its own origin, which through the tunnel is the public URL guests scan.
app.get('/api/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 512);
  if (!text) return res.status(400).send('missing text');
  try {
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').send(svg);
  } catch {
    res.status(500).send('qr_failed');
  }
});

const server = http.createServer(app);

// Prefer a real WebSocket; surface the transport so we can see polling fallback
// through the tunnel (a known fairness risk for speed scoring).
const io = new SocketServer(server, {
  transports: ['websocket', 'polling'],
  pingTimeout: 20000,
  maxHttpBufferSize: 64 * 1024, // cap payloads: a 1MB name would amplify across 50 fans
});

// Player + host protocol.
initSockets(io);

// Host observability: live diagnostics for a one-shot event. Gated by the host
// token so it is not public. Shows connected clients + the recent audit trail.
app.get('/api/diag', (req, res) => {
  const session = getActiveSession();
  if (!session) return res.status(404).json({ error: 'no_active_session' });
  if (req.query.token !== session.host_token) return res.status(403).json({ error: 'forbidden' });
  res.json({
    clients: io.engine.clientsCount,
    session: { pin: session.join_pin, status: session.status, isTest: !!session.is_test },
    recent: recentEvents(session.id, 40),
  });
});

// Idempotent boot: resume the most recent non-ended session so a crash, sleep,
// or restart does not strand the room. The live round timer is rehydrated by
// the game engine in Phase 2; here we just recover and announce the session.
function boot() {
  const session = getActiveSession();
  if (!session) {
    console.log('[boot] no active session to resume');
    return;
  }
  const rounds = listRounds(session.id);
  console.log(
    `[boot] resumed session ${session.id} (status=${session.status}, pin=${session.join_pin}, ` +
      `rounds=${rounds.length}, cmdSeq=${session.command_seq})`,
  );
  logEvent({ sessionId: session.id, type: 'boot.resume', data: { status: session.status } });
}

boot();
server.listen(config.port, () => {
  console.log(`[server] listening on http://localhost:${config.port} (dev=${config.isDev})`);
});
