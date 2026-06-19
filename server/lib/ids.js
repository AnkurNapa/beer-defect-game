// Identity + credential generation.
// reconnect_token and host_token are bearer credentials, so they must be
// unguessable (crypto random, not Math.random and not a short id).

import { randomUUID, randomBytes } from 'node:crypto';

/** Opaque primary-key id. */
export function newId() {
  return randomUUID();
}

/** Strong bearer token (players' reconnect token, session host token). */
export function newToken() {
  return randomBytes(24).toString('base64url');
}

/**
 * Human-typeable fallback join code. 6 digits is fine paired with the join
 * rate-limit added in Phase 3; it is a fallback for when the QR will not scan.
 */
export function newJoinPin() {
  // 100000..999999, avoids a leading-zero PIN that is awkward to read aloud.
  return String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));
}
