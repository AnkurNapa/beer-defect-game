// Results export. Runs as a SEPARATE process (scripts/export.mjs), never inside
// the live server, because a full-table join is synchronous and would stall the
// Socket.IO event loop mid-event.
//
// CSV injection safety: a player named "=cmd|'/c calc'!A1" or "+1+1" would be
// executed as a formula by Excel/Sheets on open. Any cell beginning with = + - @
// is prefixed with an apostrophe, and commas/quotes/newlines are quoted.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, checkpoint } from './db/db.js';
import { leaderboard } from './db/repository.js';

const FORMULA_LEAD = /^[=+\-@\t\r]/;

export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (FORMULA_LEAD.test(s)) s = "'" + s; // neutralize spreadsheet formula injection
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return lines.join('\n') + '\n';
}

function answersCsv(sessionId) {
  const rows = db
    .prepare(
      `SELECT r.order_index, r.sample_label, p.name, a.selected_flavor,
              a.is_abstain, a.is_correct, a.response_ms, a.points, a.created_at
       FROM answers a
       JOIN players p ON p.id = a.player_id
       JOIN rounds r ON r.id = a.round_id
       WHERE r.session_id = ?
       ORDER BY r.order_index ASC, p.name ASC`,
    )
    .all(sessionId);
  return toCsv(
    ['sample', 'order', 'player', 'selected', 'abstain', 'correct', 'response_ms', 'points', 'answered_at'],
    rows.map((r) => [r.sample_label, r.order_index + 1, r.name, r.selected_flavor, r.is_abstain, r.is_correct, r.response_ms, r.points, new Date(r.created_at).toISOString()]),
  );
}

function leaderboardCsv(sessionId) {
  const rows = leaderboard(sessionId);
  return toCsv(
    ['rank', 'player', 'points', 'correct', 'total_response_ms'],
    rows.map((r, i) => [i + 1, r.name, r.points, r.correct, r.total_response_ms]),
  );
}

function flavorAccuracyCsv(sessionId) {
  const rows = db
    .prepare(
      `SELECT r.order_index, r.sample_label, r.correct_flavor, r.is_control,
              COUNT(a.id) AS answered, COALESCE(SUM(a.is_correct), 0) AS correct
       FROM rounds r
       LEFT JOIN answers a ON a.round_id = r.id
       WHERE r.session_id = ?
       GROUP BY r.id
       ORDER BY r.order_index ASC`,
    )
    .all(sessionId);
  return toCsv(
    ['sample', 'correct_flavor', 'control', 'answered', 'correct', 'accuracy_pct'],
    rows.map((r) => [r.sample_label, r.correct_flavor, r.is_control, r.answered, r.correct, r.answered ? Math.round((100 * r.correct) / r.answered) : 0]),
  );
}

/** Write all three CSVs into outDir. Returns the file paths. */
export function exportBundle(sessionId, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = {
    answers: join(outDir, 'answers.csv'),
    leaderboard: join(outDir, 'leaderboard.csv'),
    accuracy: join(outDir, 'flavor-accuracy.csv'),
  };
  writeFileSync(files.answers, answersCsv(sessionId));
  writeFileSync(files.leaderboard, leaderboardCsv(sessionId));
  writeFileSync(files.accuracy, flavorAccuracyCsv(sessionId));
  checkpoint(); // ensure the .db is fully written if the host also copies it
  return files;
}
