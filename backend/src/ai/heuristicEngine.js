// Rule-based investigation engine (provider NON_AI_FALLBACK, Blueprint "non-AI fallback scoring").
// Works on live evidence today, so the whole flow (incident -> investigation -> citations -> dry-run
// action -> human approval) runs end to end without Gemini. Member 3's Gemini engine replaces it by
// passing a different investigationEngine to createApp; this one is also the "AI is down" demo path.
//
// How it decides (no model, fully explainable):
//   1. the first ERROR log fixes when the failure started
//   2. a CHANGE is a cause candidate only if it happened BEFORE that first error (rule 4a, CAUSAL_ORDER)
//      and shares vocabulary with the errors / saturated metrics, e.g. pool_max vs "pool_max=2" (rule 4b, NOT_RELEVANT)
//   3. the best candidate is the most relevant one closest before the first error; the rest are listed as rejected citations
//   4. no acceptable candidate -> INSUFFICIENT_EVIDENCE (abstain, no action proposed)
//
// Evidence shape: { id, type: 'LOG'|'METRIC'|'CHANGE', service, timestamp: Date, summary, payload }.
// Pass `verify(evidenceItem, role, ctx)` (returns failed rule codes) to use the real Citation Verifier.

const WINDOW_MS = 5 * 60_000;
const CHANGE_LOOKBACK_MS = 60 * 60_000;
const STOP = new Set(['the', 'and', 'for', 'from', 'after', 'with', 'failed', 'error', 'warn', 'changed', 'reached', 'threshold', 'checkout', 'service']);

const tokens = (text) =>
  new Set(
    String(text)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !/^\d+(ms|%)?$/.test(t) && !STOP.has(t)),
  );
const isError = (e) => e.type === 'LOG' && e.payload?.level === 'ERROR';
const clock = (d) => `${d.toISOString().slice(11, 19)} UTC`;
/** A change that restores an earlier value (sandbox `reset`, or TraceGuard's own approved action) is a fix, not a cause. */
const isRollback = (c) => /restore|rollback/i.test(`${c.payload?.author ?? ''} ${c.payload?.rolloutId ?? ''}`);
const byTime = (a, b) => a.timestamp.getTime() - b.timestamp.getTime();

/** Same checks as the Citation Verifier; used when no `verify` function is supplied. */
function localChecks(e, role, ctx) {
  const failed = [];
  const t = e.timestamp.getTime();
  const earliest = ctx.incidentStart.getTime() - (e.type === 'CHANGE' ? CHANGE_LOOKBACK_MS : WINDOW_MS);
  if (t < earliest) failed.push('OUT_OF_WINDOW');
  if (role === 'CAUSE' && e.type === 'CHANGE' && t > ctx.firstError.getTime()) failed.push('CAUSAL_ORDER');
  if (role === 'CAUSE' && e.type === 'CHANGE' && !ctx.relevant) failed.push('NOT_RELEVANT');
  return failed;
}

/**
 * Pure: evidence in, investigation draft out. Unit-tested without a database.
 */
export function buildInvestigation(evidence, incident, verify) {
  const sorted = [...evidence].sort(byTime);
  const errors = sorted.filter(isError);
  const changes = sorted.filter((e) => e.type === 'CHANGE');
  const breaches = sorted.filter((e) => e.type === 'METRIC');
  const firstError = errors[0];

  if (!firstError) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      rootCauseService: null,
      hypothesis: null,
      uncertainty: 'No ERROR log is attached to this incident, so there is no failure to explain.',
      citations: [],
      action: null,
    };
  }

  const vocabulary = new Set();
  for (const e of [...errors, ...breaches]) {
    for (const t of tokens(`${e.summary} ${e.payload?.metric ?? ''}`)) vocabulary.add(t);
  }
  const overlap = (c) => [...tokens(c.payload?.key ?? '')].filter((t) => vocabulary.has(t)).length;
  const ctxFor = (c) => ({ incidentStart: incident.startedAt, firstError: firstError.timestamp, relevant: overlap(c) > 0 });

  const ranked = changes
    .map((c) => ({ c, score: overlap(c), before: c.timestamp.getTime() <= firstError.timestamp.getTime() }))
    .filter((x) => x.before && x.score > 0 && !isRollback(x.c))
    .sort((a, b) => b.score - a.score || b.c.timestamp.getTime() - a.c.timestamp.getTime());
  const best = ranked[0]?.c;

  const check = (e, role) => (verify ? verify(e, role, ctxFor(e)) : localChecks(e, role, ctxFor(e)));
  const cite = (e, role, claimText) => {
    const failedRules = check(e, role);
    return { evidenceId: e.id, role, claimText, verified: failedRules.length === 0, failedRules };
  };

  // changes that were considered and rejected stay visible as unverified citations (same as the INC-001 fixture)
  const rejected = changes
    .filter((c) => c !== best)
    .map((c) =>
      isRollback(c) && !verify
        ? {
            evidenceId: c.id,
            role: 'CAUSE',
            claimText: `${c.payload?.key} was restored at ${clock(c.timestamp)}; a rollback is a fix, not a cause.`,
            verified: false,
            failedRules: ['NOT_RELEVANT'],
          }
        : cite(c, 'CAUSE', `${c.payload?.key} changed at ${clock(c.timestamp)}; considered as a cause.`),
    );

  const symptomServices = [...new Set(errors.map((e) => e.service))];
  const firstErrorOf = (service) => errors.find((e) => e.service === service);
  const stripLevel = (e) => e.summary.replace(/^ERROR /, '');

  if (!best) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      rootCauseService: null,
      hypothesis: null,
      uncertainty:
        changes.length === 0
          ? 'Errors are present but no configuration or deploy change is in the evidence, so no cause can be cited.'
          : 'Changes exist, but none happened before the first error and is related to the failures, so none can be cited as the cause.',
      citations: [
        ...symptomServices.map((s) => cite(firstErrorOf(s), 'SYMPTOM', `${s} logged: ${stripLevel(firstErrorOf(s))}`)),
        ...rejected,
      ],
      action: null,
    };
  }

  const root = best.service;
  const rootError = firstErrorOf(root) ?? firstError;
  const keyTokens = tokens(best.payload?.key ?? '');
  const sharesKey = (m) => [...tokens(m.payload?.metric ?? '')].some((t) => keyTokens.has(t));
  const rootBreach = breaches.find((m) => m.service === root && sharesKey(m)) ?? breaches.find((m) => m.service === root) ?? breaches[0];
  const others = symptomServices.filter((s) => s !== rootError.service);
  const key = String(best.payload?.key);
  const oldValue = String(best.payload?.oldValue);
  const newValue = String(best.payload?.newValue);

  const citations = [
    cite(best, 'CAUSE', `${key} changed from ${oldValue} to ${newValue} at ${clock(best.timestamp)}, before the first error.`),
    cite(rootError, 'CAUSE', `${rootError.service} logged an error at ${clock(rootError.timestamp)}: ${stripLevel(rootError)}`),
  ];
  if (rootBreach) citations.push(cite(rootBreach, 'CAUSE', `${rootBreach.summary} at ${clock(rootBreach.timestamp)}.`));
  for (const s of others) {
    const e = firstErrorOf(s);
    citations.push(cite(e, 'SYMPTOM', `${s} logged an error at ${clock(e.timestamp)}: ${stripLevel(e)}`));
  }
  citations.push(...rejected);

  if (!(citations[0].verified && citations[1].verified)) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      rootCauseService: null,
      hypothesis: null,
      uncertainty: 'The best cause candidate failed citation verification, so TraceGuard does not state a cause.',
      citations,
      action: null,
    };
  }

  const cascade = others.length > 0 ? ` The failures then spread to ${others.join(' and ')}.` : '';
  return {
    status: 'HYPOTHESIS',
    rootCauseService: root,
    hypothesis: `${key} on ${root} was changed from ${oldValue} to ${newValue} at ${clock(best.timestamp)}. The first error followed at ${clock(firstError.timestamp)}.${cascade}`,
    uncertainty:
      'Rule-based analysis: consistent with the verified evidence, not proven. Traffic volume and deploy context are not in the evidence slice, so a coincident cause cannot be ruled out.',
    citations,
    action: { title: `Restore ${key} to ${oldValue} (dry run)`, dryRunCommand: `config set ${key} ${oldValue} --service ${root} --dry-run` },
  };
}

/**
 * The investigationEngine used with `--engine=heuristic` (or ENGINE=heuristic). Ignores forceFallback: it is always the fallback.
 */
export function createHeuristicEngine(prisma) {
  return async (incidentId) => {
    const started = Date.now();
    const incident = await prisma.incident.findUniqueOrThrow({ where: { id: incidentId } });
    const rows = await prisma.evidenceItem.findMany({ where: { incidentId }, orderBy: { timestamp: 'asc' } });
    const draft = buildInvestigation(
      rows.map((r) => ({ id: r.id, type: r.type, service: r.service, timestamp: r.timestamp, summary: r.summary, payload: r.payload ?? {} })),
      incident,
    );
    await prisma.$transaction(async (tx) => {
      const inv = await tx.investigation.create({
        data: {
          incidentId,
          provider: 'NON_AI_FALLBACK',
          rootCauseService: draft.rootCauseService,
          hypothesis: draft.hypothesis,
          uncertainty: draft.uncertainty,
          status: draft.status,
          tokensUsed: null,
          latencyMs: Date.now() - started,
          citations: { create: draft.citations },
        },
      });
      if (draft.action) await tx.action.create({ data: { incidentId, investigationId: inv.id, ...draft.action } });
      await tx.incident.update({ where: { id: incidentId }, data: { status: 'INVESTIGATING' } });
    });
  };
}
