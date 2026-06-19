// SCORING CURVE — this is your design decision to tune.
//
// Trade-off (edge-case: speed-bonus-reflex-not-sensory + responsible service):
//   Off-flavor identification is a SLOW sensory task. You sip, wait for the
//   retronasal aroma, deliberate, then choose. A steep speed bonus turns a
//   tasting into a reflex test and (worse) rewards drinking fast.
//
// The default below is COARSE and CORRECTNESS-DOMINANT:
//   - A wrong answer or an abstain scores 0.
//   - Any correct answer scores at least BASE_CORRECT.
//   - Speed only adds up to SPEED_BONUS_MAX on top, decaying linearly.
// Because BASE_CORRECT (600) > SPEED_BONUS_MAX (400), the slowest correct
// answer (600) still beats the fastest wrong answer (0). Speed only ranks
// people who all got it right. That is the fair semantic for a tasting.
//
// TO TUNE: change the two constants, or replace the body of calculatePoints
// entirely (e.g. flat points for correct, or bucketed speed tiers). Keep it a
// pure function of (isCorrect, responseMs, durationMs).

export const BASE_CORRECT = 600;
export const SPEED_BONUS_MAX = 400;

/**
 * Points for a single answer. Pure and deterministic.
 * @param {boolean} isCorrect
 * @param {number} responseMs  already clamped by the engine to [0, durationMs]
 * @param {number} durationMs  the round window (> 0, guaranteed by the schema)
 * @returns {number} integer points >= 0
 */
export function calculatePoints(isCorrect, responseMs, durationMs) {
  if (!isCorrect) return 0;
  if (!(durationMs > 0)) return BASE_CORRECT; // defensive; schema forbids <= 0

  const fractionUsed = Math.min(Math.max(responseMs, 0), durationMs) / durationMs;
  const speedBonus = Math.round(SPEED_BONUS_MAX * (1 - fractionUsed));
  return BASE_CORRECT + speedBonus;
}
