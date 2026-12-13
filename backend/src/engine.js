import { createHeuristicEngine } from './ai/heuristicEngine.js';
import { summarizeVerification } from './services/verification.service.js';

/**
 * Investigation engine contract (shared with backend/src/ai/):
 *   engine(incidentId, { forceFallback }) -> Promise<void>
 * It must store the Investigation (with citations and actions) in the DB; the controller reads it back.
 *
 * Member 3's module `backend/src/ai/investigator.js` is picked up automatically when it exists and exports
 * `createInvestigator(prisma)` (named or default export) returning such a function.
 */
const DEFAULT_LOAD = () => import(/* @vite-ignore */ new URL('./ai/investigator.js', import.meta.url).href);

/**
 * Loads Member 3's investigator if present. Returns null when it is absent or unusable (never throws).
 */
export async function loadInvestigator(prisma, { load = DEFAULT_LOAD, log = console } = {}) {
  let mod;
  try {
    mod = await load();
  } catch (err) {
    const absent = err?.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes('investigator.js');
    if (!absent) log.warn(`[engine] ai/investigator.js could not be loaded (${err?.message}); using rule-based engine`);
    return null;
  }
  const factory = mod.createInvestigator ?? mod.default;
  if (typeof factory !== 'function') {
    log.warn('[engine] ai/investigator.js has no createInvestigator(prisma) export; using rule-based engine');
    return null;
  }
  try {
    const engine = factory(prisma);
    if (typeof engine === 'function') return engine;
  } catch (err) {
    log.warn(`[engine] createInvestigator failed (${err?.message}); using rule-based engine`);
    return null;
  }
  log.warn('[engine] createInvestigator(prisma) did not return a function; using rule-based engine');
  return null;
}

/**
 * Wraps a primary engine so any failure (or `forceFallback`) falls back to the rule-based engine.
 */
export function withFallback(primary, fallback, { log = console } = {}) {
  return async (incidentId, options = {}) => {
    if (options.forceFallback) return fallback(incidentId, options);
    try {
      return await primary(incidentId, options);
    } catch (err) {
      log.warn(`[engine] primary engine failed for ${incidentId} (${err?.message}); falling back to rule-based engine`);
      return fallback(incidentId, options);
    }
  };
}

/**
 * Replaces unsupported investigator results with the deterministic rule-based result.
 */
export function withRuleBasedOverride(primary, heuristic, prisma, { log = console } = {}) {
  return async (incidentId, options = {}) => {
    const primaryResult = await primary(incidentId, options);

    try {
      const latest = await prisma.investigation.findFirst({
        where: { incidentId },
        orderBy: { id: 'desc' },
        select: {
          id: true,
          provider: true,
          status: true,
          citations: { select: { role: true, evidenceId: true } },
        },
      });

      let hasCitedChangeCause = false;
      if (latest?.status === 'HYPOTHESIS' && latest.provider !== 'NON_AI_FALLBACK') {
        const causeEvidenceIds = latest.citations
          .filter((citation) => citation.role === 'CAUSE')
          .map((citation) => citation.evidenceId);

        if (causeEvidenceIds.length > 0) {
          const evidence = await prisma.evidenceItem.findMany({
            where: { id: { in: causeEvidenceIds } },
            select: { id: true, type: true },
          });
          hasCitedChangeCause = evidence.some((item) => item.type === 'CHANGE');
        }
      }

      const shouldOverride =
        latest?.provider === 'NON_AI_FALLBACK' ||
        (latest?.status === 'HYPOTHESIS' && !hasCitedChangeCause);
      if (!shouldOverride) return primaryResult;

      log.info(`[engine] overriding unsupported investigation for ${incidentId} with rule-based result`);
      const result = await heuristic(incidentId, options);
      try {
        await prisma.action.deleteMany({
          where: { incidentId, investigationId: latest.id, approvalStatus: 'PENDING' },
        });
      } catch (err) {
        log.warn(`[engine] could not clear superseded actions for ${incidentId} (${err?.message})`);
      }
      return result;
    } catch (err) {
      log.warn(
        `[engine] rule-based override failed for ${incidentId} (${err?.message}); keeping primary result`,
      );
      return primaryResult;
    }
  };
}

/**
 * Runs after any engine stores an investigation: moves an OPEN incident to INVESTIGATING and fills the internal
 * columns modelName / verificationSummary when the engine did not. Never throws: the investigation is already saved.
 */
export async function finalizeInvestigation(prisma, incidentId, { log = console, model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite' } = {}) {
  try {
    await prisma.incident.updateMany({ where: { id: incidentId, status: 'OPEN' }, data: { status: 'INVESTIGATING' } });
    const investigation = await prisma.investigation.findFirst({
      where: { incidentId },
      orderBy: { id: 'desc' },
      include: { citations: true },
    });
    if (!investigation) return;
    const data = {};
    if (investigation.verificationSummary == null) data.verificationSummary = summarizeVerification(investigation.citations);
    if (investigation.modelName == null && investigation.provider === 'GEMINI') data.modelName = model;
    if (Object.keys(data).length > 0) await prisma.investigation.update({ where: { id: investigation.id }, data });
  } catch (err) {
    log.warn(`[engine] could not finalize investigation for ${incidentId}: ${err?.message}`);
  }
}

function withFinalize(prisma, engine, deps) {
  return async (incidentId, options = {}) => {
    const result = await engine(incidentId, options);
    await finalizeInvestigation(prisma, incidentId, deps);
    return result;
  };
}

/**
 * Picks the engine from `--engine=<mode>` / ENGINE:
 *   heuristic       rule-based engine only (default for the live scripts)
 *   auto | gemini   ai/investigator.js when present, with automatic fallback to the rule-based engine
 *   (anything else) no engine: the investigate endpoint replays the stored investigation
 */
export async function resolveEngine(prisma, mode, deps = {}) {
  const log = deps.log ?? console;
  if (mode === 'heuristic') return withFinalize(prisma, createHeuristicEngine(prisma), deps);
  if (mode === 'auto' || mode === 'gemini') {
    const heuristic = createHeuristicEngine(prisma);
    const investigator = await loadInvestigator(prisma, deps);
    if (!investigator) {
      log.info('[engine] ai/investigator.js not available: using rule-based engine');
      return withFinalize(prisma, heuristic, deps);
    }
    log.info('[engine] using ai/investigator.js with rule-based fallback');
    return withFinalize(
      prisma,
      withRuleBasedOverride(withFallback(investigator, heuristic, { log }), heuristic, prisma, { log }),
      deps,
    );
  }
  return undefined;
}

/** Reads the mode from argv (`--engine=x`) or the ENGINE environment variable. */
export function engineModeFromArgs(argv = process.argv, envValue = process.env.ENGINE) {
  const flag = argv.find((a) => a.startsWith('--engine='));
  return flag ? flag.slice('--engine='.length) : envValue;
}
