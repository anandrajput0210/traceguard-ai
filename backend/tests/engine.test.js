import { describe, expect, it, vi } from 'vitest';
import {
  engineModeFromArgs,
  loadInvestigator,
  resolveEngine,
  withFallback,
  withRuleBasedOverride,
  finalizeInvestigation,
} from '../src/engine.js';

const quiet = { warn: vi.fn(), info: vi.fn() };
const missing = () => {
  const err = new Error("Cannot find module '/app/src/ai/investigator.js'");
  err.code = 'ERR_MODULE_NOT_FOUND';
  return Promise.reject(err);
};

describe('loadInvestigator', () => {
  it('returns null quietly when ai/investigator.js does not exist', async () => {
    const log = { warn: vi.fn() };
    expect(await loadInvestigator({}, { load: missing, log })).toBeNull();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('uses the createInvestigator export (named or default)', async () => {
    const engine = async () => {};
    expect(await loadInvestigator({}, { load: async () => ({ createInvestigator: () => engine }), log: quiet })).toBe(engine);
    expect(await loadInvestigator({}, { load: async () => ({ default: () => engine }), log: quiet })).toBe(engine);
  });

  it('warns and returns null when the module is broken or has the wrong shape', async () => {
    const log = { warn: vi.fn() };
    expect(await loadInvestigator({}, { load: () => Promise.reject(new SyntaxError('boom')), log })).toBeNull();
    expect(await loadInvestigator({}, { load: async () => ({}), log })).toBeNull();
    expect(await loadInvestigator({}, { load: async () => ({ createInvestigator: () => 42 }), log })).toBeNull();
    expect(await loadInvestigator({}, { load: async () => ({ createInvestigator: () => { throw new Error('no key'); } }), log })).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(4);
  });
});

describe('withFallback', () => {
  it('runs the primary engine when it works', async () => {
    const primary = vi.fn(async () => {});
    const fallback = vi.fn(async () => {});
    await withFallback(primary, fallback, { log: quiet })('INC-1', {});
    expect(primary).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('falls back when the primary throws', async () => {
    const fallback = vi.fn(async () => {});
    await withFallback(async () => { throw new Error('quota'); }, fallback, { log: quiet })('INC-1', {});
    expect(fallback).toHaveBeenCalledWith('INC-1', {});
  });

  it('goes straight to the fallback when forceFallback is set', async () => {
    const primary = vi.fn(async () => {});
    const fallback = vi.fn(async () => {});
    await withFallback(primary, fallback, { log: quiet })('INC-1', { forceFallback: true });
    expect(primary).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledOnce();
  });
});

describe('withRuleBasedOverride', () => {
  it('runs the heuristic after a NON_AI_FALLBACK primary result', async () => {
    const primaryResult = { source: 'primary' };
    const heuristicResult = { source: 'heuristic' };
    const calls = [];
    const primary = vi.fn(async () => {
      calls.push('primary');
      return primaryResult;
    });
    const heuristic = vi.fn(async () => {
      calls.push('heuristic');
      return heuristicResult;
    });
    const deleteMany = vi.fn(async () => {
      calls.push('delete');
    });
    const prisma = {
      investigation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'INV-1',
          provider: 'NON_AI_FALLBACK',
          status: 'HYPOTHESIS',
          citations: [],
        }),
      },
      evidenceItem: { findMany: vi.fn() },
      action: { deleteMany },
    };
    const log = { info: vi.fn(), warn: vi.fn() };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log })('INC-1', {
      forceFallback: true,
    });

    expect(result).toBe(heuristicResult);
    expect(calls).toEqual(['primary', 'heuristic', 'delete']);
    expect(primary).toHaveBeenCalledOnce();
    expect(heuristic).toHaveBeenCalledOnce();
    expect(log.info).toHaveBeenCalledOnce();
    expect(prisma.evidenceItem.findMany).not.toHaveBeenCalled();
    expect(deleteMany).toHaveBeenCalledOnce();
    expect(deleteMany).toHaveBeenCalledWith({
      where: { incidentId: 'INC-1', investigationId: 'INV-1', approvalStatus: 'PENDING' },
    });
  });

  it('keeps a Gemini hypothesis whose cause citation points to CHANGE evidence', async () => {
    const primaryResult = { source: 'primary' };
    const primary = vi.fn(async () => primaryResult);
    const heuristic = vi.fn();
    const prisma = {
      investigation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'INV-1',
          provider: 'GEMINI',
          status: 'HYPOTHESIS',
          citations: [{ role: 'CAUSE', evidenceId: 'CHANGE-1' }],
        }),
      },
      evidenceItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'CHANGE-1', type: 'CHANGE' }]),
      },
      action: { deleteMany: vi.fn() },
    };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log: quiet })('INC-1');

    expect(result).toBe(primaryResult);
    expect(heuristic).not.toHaveBeenCalled();
    expect(prisma.investigation.findFirst).toHaveBeenCalledWith({
      where: { incidentId: 'INC-1' },
      orderBy: { id: 'desc' },
      select: {
        id: true,
        provider: true,
        status: true,
        citations: { select: { role: true, evidenceId: true } },
      },
    });
    expect(prisma.evidenceItem.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['CHANGE-1'] } },
      select: { id: true, type: true },
    });
    expect(prisma.action.deleteMany).not.toHaveBeenCalled();
  });

  it('overrides a Gemini hypothesis whose cause citations point only to LOG or METRIC evidence', async () => {
    const heuristicResult = { source: 'heuristic' };
    const primary = vi.fn(async () => ({ source: 'primary' }));
    const heuristic = vi.fn(async () => heuristicResult);
    const prisma = {
      investigation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'INV-1',
          provider: 'GEMINI',
          status: 'HYPOTHESIS',
          citations: [
            { role: 'CAUSE', evidenceId: 'LOG-1' },
            { role: 'CAUSE', evidenceId: 'METRIC-1' },
          ],
        }),
      },
      evidenceItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'LOG-1', type: 'LOG' },
          { id: 'METRIC-1', type: 'METRIC' },
        ]),
      },
      action: { deleteMany: vi.fn() },
    };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log: quiet })('INC-1');

    expect(result).toBe(heuristicResult);
    expect(heuristic).toHaveBeenCalledOnce();
    expect(prisma.evidenceItem.findMany).toHaveBeenCalledOnce();
    expect(prisma.action.deleteMany).toHaveBeenCalledWith({
      where: { incidentId: 'INC-1', investigationId: 'INV-1', approvalStatus: 'PENDING' },
    });
  });

  it('does not override an INSUFFICIENT_EVIDENCE result', async () => {
    const primaryResult = { source: 'primary' };
    const primary = vi.fn(async () => primaryResult);
    const heuristic = vi.fn();
    const prisma = {
      investigation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'INV-1',
          provider: 'GEMINI',
          status: 'INSUFFICIENT_EVIDENCE',
          citations: [],
        }),
      },
      evidenceItem: { findMany: vi.fn() },
      action: { deleteMany: vi.fn() },
    };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log: quiet })('INC-1');

    expect(result).toBe(primaryResult);
    expect(heuristic).not.toHaveBeenCalled();
    expect(prisma.evidenceItem.findMany).not.toHaveBeenCalled();
    expect(prisma.action.deleteMany).not.toHaveBeenCalled();
  });

  it('returns the primary result and warns when the Prisma lookup throws', async () => {
    const primaryResult = { source: 'primary' };
    const primary = vi.fn(async () => primaryResult);
    const heuristic = vi.fn();
    const log = { info: vi.fn(), warn: vi.fn() };
    const prisma = {
      investigation: { findFirst: vi.fn().mockRejectedValue(new Error('database unavailable')) },
      evidenceItem: { findMany: vi.fn() },
    };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log })('INC-1');

    expect(result).toBe(primaryResult);
    expect(heuristic).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it('returns the heuristic result and warns when superseded-action cleanup throws', async () => {
    const heuristicResult = { source: 'heuristic' };
    const primary = vi.fn(async () => ({ source: 'primary' }));
    const heuristic = vi.fn(async () => heuristicResult);
    const log = { info: vi.fn(), warn: vi.fn() };
    const prisma = {
      investigation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'INV-1',
          provider: 'NON_AI_FALLBACK',
          status: 'HYPOTHESIS',
          citations: [],
        }),
      },
      evidenceItem: { findMany: vi.fn() },
      action: { deleteMany: vi.fn().mockRejectedValue(new Error('delete unavailable')) },
    };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log })('INC-1');

    expect(result).toBe(heuristicResult);
    expect(heuristic).toHaveBeenCalledOnce();
    expect(prisma.action.deleteMany).toHaveBeenCalledWith({
      where: { incidentId: 'INC-1', investigationId: 'INV-1', approvalStatus: 'PENDING' },
    });
    expect(log.warn).toHaveBeenCalledWith(
      '[engine] could not clear superseded actions for INC-1 (delete unavailable)',
    );
  });

  it('returns the primary result when the heuristic throws', async () => {
    const primaryResult = { source: 'primary' };
    const primary = vi.fn(async () => primaryResult);
    const heuristic = vi.fn().mockRejectedValue(new Error('heuristic failed'));
    const log = { info: vi.fn(), warn: vi.fn() };
    const prisma = {
      investigation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'INV-1',
          provider: 'NON_AI_FALLBACK',
          status: 'HYPOTHESIS',
          citations: [],
        }),
      },
      evidenceItem: { findMany: vi.fn() },
      action: { deleteMany: vi.fn() },
    };

    const result = await withRuleBasedOverride(primary, heuristic, prisma, { log })('INC-1');

    expect(result).toBe(primaryResult);
    expect(heuristic).toHaveBeenCalledOnce();
    expect(prisma.action.deleteMany).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledOnce();
  });
});

describe('resolveEngine / engineModeFromArgs', () => {
  it('returns no engine (replay mode) for unknown modes and a function for heuristic and auto', async () => {
    expect(await resolveEngine({}, undefined)).toBeUndefined();
    expect(typeof (await resolveEngine({}, 'heuristic'))).toBe('function');
    expect(typeof (await resolveEngine({}, 'auto', { load: missing, log: quiet }))).toBe('function');
  });

  it('reads --engine= before ENGINE', () => {
    expect(engineModeFromArgs(['node', 'x', '--engine=auto'], 'heuristic')).toBe('auto');
    expect(engineModeFromArgs(['node', 'x'], 'heuristic')).toBe('heuristic');
    expect(engineModeFromArgs(['node', 'x'], undefined)).toBeUndefined();
  });
});

describe('finalizeInvestigation', () => {
  const makePrisma = (investigation) => ({
    incident: { updateMany: vi.fn(async () => ({ count: 1 })) },
    investigation: {
      findFirst: vi.fn(async () => investigation),
      update: vi.fn(async () => ({})),
    },
  });

  it('moves OPEN incidents to INVESTIGATING and fills modelName and verificationSummary for Gemini runs', async () => {
    const prisma = makePrisma({ id: 7, provider: 'GEMINI', modelName: null, verificationSummary: null, citations: [{ verified: true, failedRules: [] }, { verified: false, failedRules: ['NOT_RELEVANT'] }] });
    await finalizeInvestigation(prisma, 'INC-002', { log: quiet, model: 'gemini-test' });
    expect(prisma.incident.updateMany).toHaveBeenCalledWith({ where: { id: 'INC-002', status: 'OPEN' }, data: { status: 'INVESTIGATING' } });
    const { data } = prisma.investigation.update.mock.calls[0][0];
    expect(data.modelName).toBe('gemini-test');
    expect(data.verificationSummary.total).toBe(2);
    expect(data.verificationSummary.byRule.NOT_RELEVANT).toBe(1);
  });

  it('leaves modelName empty for the non-AI fallback and does not overwrite existing values', async () => {
    const fallback = makePrisma({ id: 8, provider: 'NON_AI_FALLBACK', modelName: null, verificationSummary: { total: 0 }, citations: [] });
    await finalizeInvestigation(fallback, 'INC-002', { log: quiet });
    expect(fallback.investigation.update).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    const prisma = { incident: { updateMany: async () => { throw new Error('db down'); } }, investigation: {} };
    const log = { warn: vi.fn() };
    await finalizeInvestigation(prisma, 'INC-002', { log });
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
