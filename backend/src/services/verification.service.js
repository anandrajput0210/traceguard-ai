export const VERIFIER_RULES = ['NOT_FOUND', 'OUT_OF_WINDOW', 'OFF_TOPOLOGY', 'CAUSAL_ORDER', 'NOT_RELEVANT'];

/**
 * Summarises citation verification for Investigation.verificationSummary (internal column, not in the API).
 * `citations` need `verified` and `failedRules`. byRule counts how many citations failed each rule.
 */
export function summarizeVerification(citations = []) {
  const byRule = Object.fromEntries(VERIFIER_RULES.map((rule) => [rule, 0]));
  let valid = 0;
  for (const c of citations) {
    if (c.verified) valid += 1;
    for (const rule of c.failedRules ?? []) byRule[rule] = (byRule[rule] ?? 0) + 1;
  }
  return { total: citations.length, valid, invalid: citations.length - valid, byRule };
}
