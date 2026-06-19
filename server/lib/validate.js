// Boundary validation for untrusted client input (spine rule 5).
// Names are rendered on the projector, so they are sanitized here at the door:
// length-capped (a 1MB name would amplify across 50 broadcasts), control chars
// stripped, angle brackets rejected. XSS is also blocked at render time by
// using text nodes, but defense in depth starts here.

export const MAX_NAME_LEN = 24;

// Match ASCII control characters (C0 range plus DEL) without embedding them.
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001F\\u007F]', 'g');

export function validateName(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'name_required' };

  // strip control characters, collapse whitespace
  const cleaned = raw.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim();

  if (cleaned.length === 0) return { ok: false, reason: 'name_empty' };
  if (cleaned.length > MAX_NAME_LEN) return { ok: false, reason: 'name_too_long' };
  if (/[<>]/.test(cleaned)) return { ok: false, reason: 'name_invalid_chars' };

  return { ok: true, name: cleaned };
}
