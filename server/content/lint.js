// Content linter (edge-case: "most misconfigured-round bugs trace to hand-edited
// content the morning of"). This makes the failure modes IMPOSSIBLE to load
// rather than caught at runtime in front of guests:
//   - missing/blank sample label, duplicate labels
//   - fewer than 2 options, duplicate options
//   - correct answer not present in options
//   - duration absent or <= 0
//   - bad JSON shape
//
// A game file is:
// {
//   "title": "Off-Flavor Night",
//   "defaultDurationMs": 45000,
//   "abstainLabel": "Not sure / can't detect",   // optional, engine-added button
//   "rounds": [
//     { "label": "A", "correct": "Diacetyl (butterscotch)",
//       "options": ["Diacetyl (butterscotch)", "DMS (cooked corn)", "..."],
//       "durationMs": 45000, "control": false }
//   ]
// }

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isPositiveInt = (v) => Number.isInteger(v) && v > 0;

export const DEFAULT_ABSTAIN_LABEL = "Not sure / can't detect";

/**
 * Validate and normalize a game content object.
 * Returns { ok, errors: string[], rounds: NormalizedRound[] }.
 * rounds is only meaningful when ok === true.
 */
export function lintGame(content) {
  const errors = [];

  if (content === null || typeof content !== 'object' || Array.isArray(content)) {
    return { ok: false, errors: ['content must be a JSON object'], rounds: [] };
  }

  if (content.title !== undefined && !isNonEmptyString(content.title)) {
    errors.push('title, if present, must be a non-empty string');
  }
  if (content.defaultDurationMs !== undefined && !isPositiveInt(content.defaultDurationMs)) {
    errors.push('defaultDurationMs, if present, must be a positive integer (ms)');
  }
  const abstainLabel = content.abstainLabel ?? DEFAULT_ABSTAIN_LABEL;
  if (!isNonEmptyString(abstainLabel)) {
    errors.push('abstainLabel, if present, must be a non-empty string');
  }

  if (!Array.isArray(content.rounds) || content.rounds.length === 0) {
    errors.push('rounds must be a non-empty array');
    return { ok: false, errors, rounds: [] };
  }

  const seenLabels = new Set();
  const normalized = [];

  content.rounds.forEach((round, i) => {
    const at = `round[${i}]`;

    if (round === null || typeof round !== 'object' || Array.isArray(round)) {
      errors.push(`${at}: must be an object`);
      return;
    }

    const type = round.type ?? 'flavor';
    if (type !== 'flavor' && type !== 'triangle') {
      errors.push(`${at}: type must be "flavor" or "triangle"`);
    }

    // label (shared by both types)
    if (!isNonEmptyString(round.label)) {
      errors.push(`${at}: label is required and must be a non-empty string`);
    } else {
      const key = round.label.trim().toLowerCase();
      if (seenLabels.has(key)) errors.push(`${at}: duplicate label "${round.label}"`);
      seenLabels.add(key);
    }

    // duration (shared)
    const durationMs = round.durationMs ?? content.defaultDurationMs;
    if (!isPositiveInt(durationMs)) {
      errors.push(`${at}: durationMs missing or not a positive integer (and no valid defaultDurationMs)`);
    }

    let options = [];
    let correctFlavor = '';
    let isControl = false;
    let isTriangle = false;

    if (type === 'triangle') {
      // Odd-one-out: 3 distinct cup codes, "odd" names the different one.
      isTriangle = true;
      if (!Array.isArray(round.cups) || round.cups.length !== 3 || !round.cups.every(isNonEmptyString)) {
        errors.push(`${at}: triangle round needs "cups": an array of exactly 3 non-empty sample codes`);
      } else {
        options = round.cups.map((c) => c.trim());
        const dupes = options.filter((o, idx) => options.indexOf(o) !== idx);
        if (dupes.length) errors.push(`${at}: triangle cups must be distinct (${JSON.stringify([...new Set(dupes)])} repeated)`);
      }
      if (!isNonEmptyString(round.odd)) {
        errors.push(`${at}: triangle round needs "odd": which cup is the different one`);
      } else if (options.length && !options.includes(round.odd.trim())) {
        errors.push(`${at}: "odd" (${round.odd}) must be one of cups`);
      } else if (isNonEmptyString(round.odd)) {
        correctFlavor = round.odd.trim();
      }
    } else {
      // Flavor round (default): name the off-flavor from a list.
      if (!Array.isArray(round.options) || round.options.length < 2) {
        errors.push(`${at}: options must be an array of at least 2 choices`);
      } else if (!round.options.every(isNonEmptyString)) {
        errors.push(`${at}: every option must be a non-empty string`);
      } else {
        options = round.options.map((o) => o.trim());
        const dupes = options.filter((o, idx) => options.indexOf(o) !== idx);
        if (dupes.length) errors.push(`${at}: duplicate options ${JSON.stringify([...new Set(dupes)])}`);
        if (options.includes(abstainLabel.trim())) {
          errors.push(`${at}: options must not include the abstain label (the engine adds it)`);
        }
      }
      if (!isNonEmptyString(round.correct)) {
        errors.push(`${at}: correct is required (for a clean control, set it to the "no defect" option)`);
      } else if (options.length && !options.includes(round.correct.trim())) {
        errors.push(`${at}: correct "${round.correct}" is not one of options`);
      } else if (isNonEmptyString(round.correct)) {
        correctFlavor = round.correct.trim();
      }
      if (round.control !== undefined && typeof round.control !== 'boolean') {
        errors.push(`${at}: control, if present, must be a boolean`);
      }
      isControl = round.control === true;
    }

    normalized.push({
      orderIndex: i,
      label: isNonEmptyString(round.label) ? round.label.trim() : '',
      correctFlavor,
      options,
      durationMs: isPositiveInt(durationMs) ? durationMs : 0,
      isControl,
      isTriangle,
    });
  });

  return { ok: errors.length === 0, errors, rounds: errors.length ? [] : normalized, abstainLabel };
}
