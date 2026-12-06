// Pure helpers (no Prisma/Express imports) so they can be unit-tested without a database.

const MODE_RANK: Record<string, number> = { TRACEGUARD: 0, RAW_LOG_GEMINI: 1, RULE_HEURISTIC: 2 };

/** "S10" -> 10, so S2 sorts before S10 (plain string order would put S10 before S2). */
function scenarioNumber(scenarioId: string): number {
  const n = Number(scenarioId.replace(/^\D+/, ''));
  return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
}

/**
 * Contract order for GET /api/evaluations: scenario number, then mode
 * (TRACEGUARD, RAW_LOG_GEMINI, RULE_HEURISTIC), then runIndex. Returns a new array.
 */
export function sortEvaluationRuns<T extends { scenarioId: string; mode: string; runIndex: number }>(
  runs: readonly T[],
): T[] {
  return [...runs].sort(
    (a, b) =>
      scenarioNumber(a.scenarioId) - scenarioNumber(b.scenarioId) ||
      (MODE_RANK[a.mode] ?? 99) - (MODE_RANK[b.mode] ?? 99) ||
      a.runIndex - b.runIndex,
  );
}

/** Incident ids look like INC-001. Anything else is a 400, not a 404. */
export function isIncidentId(value: string): boolean {
  return /^INC-\d+$/.test(value);
}
