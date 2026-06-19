#!/usr/bin/env node
// Print the active session's join PIN and host token (local terminal only).
import { getActiveSession } from '../server/db/repository.js';

const s = getActiveSession();
if (!s) {
  console.log(JSON.stringify({ ok: false }));
  process.exit(0);
}
console.log(JSON.stringify({ ok: true, pin: s.join_pin, hostToken: s.host_token, status: s.status, isTest: !!s.is_test }));
