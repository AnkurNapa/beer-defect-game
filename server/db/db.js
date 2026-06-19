// SQLite connection. better-sqlite3 is synchronous: every query here is small
// and indexed. Heavy reads (CSV export, full-table scans) must NOT run on the
// hot path during a live round (Phase 7 runs export off-cycle).

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DB_PATH = process.env.DB_PATH || join(__dirname, '..', '..', 'game.db');

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

// Apply schema (idempotent: every statement is CREATE ... IF NOT EXISTS).
const schema = readFileSync(join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Lightweight migrations for columns added after a DB already exists. CREATE
// TABLE IF NOT EXISTS will not add a column to an existing table, so ALTER it
// here and ignore the error if the column is already present.
for (const stmt of ['ALTER TABLE rounds ADD COLUMN is_triangle INTEGER NOT NULL DEFAULT 0']) {
  try {
    db.exec(stmt);
  } catch {
    // column already exists
  }
}

/** Force a WAL checkpoint so the .db file is complete before the host copies it. */
export function checkpoint() {
  db.pragma('wal_checkpoint(TRUNCATE)');
}
