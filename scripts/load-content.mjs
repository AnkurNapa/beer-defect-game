#!/usr/bin/env node
// Create a fresh session and load a validated game into it:
//   node scripts/load-content.mjs content/sample-game.json [--test]
// Prints the join PIN and host token. Lints first; nothing is written on failure.

import { readFileSync } from 'node:fs';
import { createSession } from '../server/db/repository.js';
import { loadGame } from '../server/content/load.js';

const file = process.argv[2];
const isTest = process.argv.includes('--test');
if (!file) {
  console.error('usage: node scripts/load-content.mjs <game.json> [--test]');
  process.exit(2);
}

let content;
try {
  content = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`could not parse ${file}: ${err.message}`);
  process.exit(1);
}

const session = createSession({ isTest });
let rounds;
try {
  rounds = loadGame(session.id, content);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

console.log(`✓ loaded ${rounds.length} rounds into session ${session.id}`);
console.log(`  join PIN:    ${session.join_pin}`);
console.log(`  host token:  ${session.host_token}`);
console.log(`  is_test:     ${isTest}`);
