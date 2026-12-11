import { describe, expect, it, vi } from 'vitest';
import { engineModeFromArgs, loadInvestigator, resolveEngine, withFallback } from '../src/engine.js';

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
