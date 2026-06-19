# Beer Off-Flavor Tasting Game

A Kahoot-style live game for beer off-flavor training. Guests scan a QR, sign up
with a name, taste numbered samples dosed with flavor-defect capsules, tap the
defect they detect, and a live leaderboard ranks them by correctness and speed.
Runs on your laptop, reachable by up to ~50 phones over a Cloudflare tunnel.

The design rationale and the full 139-item edge-case audit it was built against
live in the Obsidian note `Beer/Off-Flavor Tasting Game/Edge Cases.md`.

## One-time setup

```bash
npm install
brew install cloudflared      # for a public link (optional; LAN fallback works without it)
```

## Author your content

Edit `content/sample-game.json` (or copy it). Each round needs a `label`,
`options` (2+), a `correct` answer that must be one of the options, and a
duration. Keep one clean control round. Then lint it:

```bash
node scripts/lint-content.mjs content/my-game.json
```

The launch script also lints automatically and refuses to start on a bad file.

## Run an event

```bash
scripts/start.sh --new content/my-game.json     # fresh event
# or
scripts/start.sh                                 # resume the current event after a restart
```

The script lints, loads, keeps the laptop awake (`caffeinate`), starts the
server, brings up the tunnel, and prints:

- the **JOIN URL** and a scannable **QR** (guests scan this)
- the **PIN** (typed fallback if a camera will not scan)
- the **HOST** link with the host token

Open the HOST link on the laptop/projector. Guests scan the QR. Then:

1. Wait for players to appear in the lobby.
2. Pour sample, place cups, then click **Start Sample X** and confirm the cup
   matches before the timer starts.
3. Watch the live answered count. Click **Reveal answer** when ready.
4. Repeat. Click **Finish game** at the end.

## Export results

```bash
node scripts/export.mjs        # active session, or pass a sessionId
```

Writes `exports/<pin>-<timestamp>/` with `answers.csv`, `leaderboard.csv`, and
`flavor-accuracy.csv`. Safe against spreadsheet formula injection.

## During the event: diagnostics

`GET /api/diag?token=<host-token>` returns connected client count and the recent
event log for live troubleshooting.

## If something breaks (manual degradation)

The capsules are dosed and the beer is oxidizing, so the tasting must continue
even if the tech fails:

- **A phone cannot join:** have them type the PIN, or switch to mobile data
  (the tunnel URL is public, no shared WiFi needed).
- **The tunnel/server died:** run `scripts/start.sh` again (no `--new`) to
  resume the same session with scores intact. The QR re-renders to the new URL
  automatically; ask the room to re-scan.
- **Unrecoverable:** announce the answers verbally and continue the tasting
  unscored. Scores already recorded are safe in `game.db` and still exportable.

## Pre-event checklist

- [ ] `node scripts/lint-content.mjs <file>` passes
- [ ] Laptop plugged in, `cloudflared` installed
- [ ] Do a dry run with `--new` and a couple of phones before guests arrive
- [ ] Do **not** restart mid-event unless necessary (the URL rotates; the host
      screen recovers, but guests must re-scan)

## Architecture

- `server/` — Express + Socket.IO on one port, SQLite (better-sqlite3), the game
  engine, and the socket protocol.
- `public/` — the phone client (`index.html`) and presenter screen (`host.html`).
- `scripts/` — lint, load, start (tunnel + QR + caffeinate), export, load test.
- Score is always derived from `SUM(answers.points)`; `UNIQUE(round_id, player_id)`
  makes every double-tap/replay idempotent; the answer is never sent to clients
  before reveal; timing uses a monotonic clock.

## Tests

The build was validated phase by phase. Re-run the load test any time:

```bash
N=50 node scripts/loadtest.mjs
```
