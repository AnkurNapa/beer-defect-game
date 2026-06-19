-- Schema for the beer off-flavor game.
-- Design rules baked in (see Edge Cases note):
--  * answers has UNIQUE(round_id, player_id): every double-tap / replay / forge
--    / reconnect-resubmit collapses to a no-op INSERT OR IGNORE.
--  * score is NEVER stored as a running total; the leaderboard is derived from
--    SUM(answers.points) at read time, so reveals and reconnect replays are
--    naturally idempotent.
--  * correct_flavor lives only in this table and is never serialized to clients.
--  * sessions carry a generation_id (scopes PIN + localStorage keys), a
--    host_token + host_epoch (per-event host authorization, not a static
--    secret), an is_test flag (dry runs), and a monotonic command_seq.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS sessions (
  id             TEXT PRIMARY KEY,
  generation_id  TEXT NOT NULL,
  join_pin       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'lobby'
                   CHECK (status IN ('lobby', 'active', 'ended')),
  current_round_id TEXT,
  host_token     TEXT NOT NULL,
  host_epoch     INTEGER NOT NULL DEFAULT 1,
  command_seq    INTEGER NOT NULL DEFAULT 0,
  is_test        INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  ended_at       INTEGER
);

CREATE TABLE IF NOT EXISTS players (
  id              TEXT PRIMARY KEY,
  session_id      TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  reconnect_token TEXT NOT NULL,
  joined_at       INTEGER NOT NULL,
  UNIQUE (session_id, reconnect_token)
);
CREATE INDEX IF NOT EXISTS idx_players_session ON players(session_id);

CREATE TABLE IF NOT EXISTS rounds (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  order_index   INTEGER NOT NULL,
  sample_label  TEXT NOT NULL,
  correct_flavor TEXT,                 -- nullable: a clean control round has none
  options       TEXT NOT NULL,         -- JSON array of option strings
  duration_ms   INTEGER NOT NULL CHECK (duration_ms > 0),
  status        TEXT NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'ready', 'open', 'locked', 'revealed', 'void')),
  is_control    INTEGER NOT NULL DEFAULT 0,
  is_triangle   INTEGER NOT NULL DEFAULT 0,   -- odd-one-out round: options are cup codes, correct is the odd cup
  started_at    INTEGER,               -- wall-clock epoch ms, display + resume only
  created_at    INTEGER NOT NULL,
  UNIQUE (session_id, order_index)
);
CREATE INDEX IF NOT EXISTS idx_rounds_session ON rounds(session_id);

CREATE TABLE IF NOT EXISTS answers (
  id             TEXT PRIMARY KEY,
  round_id       TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  player_id      TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  selected_flavor TEXT,
  is_abstain     INTEGER NOT NULL DEFAULT 0,
  is_correct     INTEGER NOT NULL DEFAULT 0,
  response_ms    INTEGER NOT NULL CHECK (response_ms >= 0),
  points         INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  created_at     INTEGER NOT NULL,
  UNIQUE (round_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_answers_round ON answers(round_id);
CREATE INDEX IF NOT EXISTS idx_answers_player ON answers(player_id);

-- Append-only audit log for live diagnosis of a one-shot event.
CREATE TABLE IF NOT EXISTS event_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  seq        INTEGER,
  type       TEXT NOT NULL,
  data       TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_eventlog_session ON event_log(session_id);
