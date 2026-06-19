// Outbound serialization discipline (edge-case spine rule 2).
// Clients must only ever receive hand-built projections. The same lazy
// SELECT * / object spread would leak correct_flavor (game over) AND
// reconnect_token (mass identity theft). This module is the tripwire that
// makes such a leak fail loudly in development instead of silently shipping.

// Forbid the RAW DB column names. They only appear in a payload if a DB row was
// spread instead of hand-projected, which is exactly the accidental leak we
// want to catch. The intentional reveal field is the camelCase `correctFlavor`
// in roundResultPayload (a deliberate, audited projection), so it is allowed.
const FORBIDDEN_KEYS = new Set(['correct_flavor', 'reconnect_token', 'host_token']);

const isDev = process.env.NODE_ENV !== 'production';

/**
 * Recursively assert a payload contains no secret keys. Dev-only by default so
 * production never pays the walk cost, but the discipline is enforced in tests
 * and local runs where mistakes are actually made.
 */
export function assertNoSecrets(payload, context = 'payload') {
  if (!isDev) return payload;
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new Error(
          `[redaction-tripwire] secret key "${key}" found at ${path}.${key} in ${context}. ` +
            `Build a hand-projected payload instead of spreading a DB row.`,
        );
      }
      walk(node[key], `${path}.${key}`);
    }
  };
  walk(payload, context);
  return payload;
}

/**
 * Emit an event after running it through the redaction tripwire.
 * target can be a socket, an io namespace, or a room (anything with .emit).
 */
export function emitSafe(target, event, payload) {
  assertNoSecrets(payload, `emit:${event}`);
  target.emit(event, payload);
}
