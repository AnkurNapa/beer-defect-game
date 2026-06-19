#!/usr/bin/env node
// Export results for the active (or a given) session to CSV. Run AFTER the
// event, or between rounds, never expected to run on the live event loop since
// this is its own process.
//   node scripts/export.mjs [sessionId]
import { join } from 'node:path';
import { getActiveSession, getSession } from '../server/db/repository.js';
import { exportBundle } from '../server/export.js';

const sessionId = process.argv[2];
const session = sessionId ? getSession(sessionId) : getActiveSession();
if (!session) {
  console.error('no session found' + (sessionId ? ` for id ${sessionId}` : ' (none active)'));
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(process.cwd(), 'exports', `${session.join_pin}-${stamp}`);
const files = exportBundle(session.id, outDir);

console.log(`✓ exported session ${session.id} (pin ${session.join_pin})`);
for (const [name, path] of Object.entries(files)) console.log(`  ${name}: ${path}`);
