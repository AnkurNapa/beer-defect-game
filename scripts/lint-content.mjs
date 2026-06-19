#!/usr/bin/env node
// Pre-event content check. Run before every event:
//   node scripts/lint-content.mjs content/sample-game.json
// Exits non-zero on any problem so it can gate a launch script.

import { readFileSync } from 'node:fs';
import { lintGame } from '../server/content/lint.js';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/lint-content.mjs <game.json>');
  process.exit(2);
}

let content;
try {
  content = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`could not parse ${file}: ${err.message}`);
  process.exit(1);
}

const { ok, errors, rounds } = lintGame(content);
if (!ok) {
  console.error(`✗ ${file} has ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`✓ ${file} is valid: ${rounds.length} rounds`);
for (const r of rounds) {
  const tag = r.isTriangle ? ' [triangle]' : r.isControl ? ' [control]' : '';
  const answer = r.isTriangle ? `odd cup "${r.correctFlavor}"` : `answer "${r.correctFlavor}"`;
  const unit = r.isTriangle ? 'cups' : 'options';
  console.log(`  ${r.orderIndex + 1}. ${r.label}${tag}: ${r.options.length} ${unit}, ${r.durationMs / 1000}s, ${answer}`);
}
