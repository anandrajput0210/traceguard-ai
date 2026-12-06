import { HttpError } from './errors.mjs';

// Runtime config per service. Every change is recorded as a CHANGE event (the evidence TraceGuard
// uses to explain "what changed just before the errors"). Keys starting with "enable_" are feature flags.
export function createConfig(defaults, telemetry) {
  const values = { ...defaults };
  const listeners = [];

  return {
    get: (key) => values[key],
    all: () => ({ ...values }),
    onChange: (fn) => listeners.push(fn),
    set(key, value, { author, rolloutId } = {}) {
      if (!(key in values)) throw new HttpError(400, `Unknown config key: ${key}`);
      const oldValue = values[key];
      if (typeof value !== typeof oldValue) {
        throw new HttpError(400, `${key} must be a ${typeof oldValue}`);
      }
      if (typeof value === 'number') {
        const min = key.endsWith('_max') ? 1 : 0;
        if (!Number.isFinite(value) || value < min) throw new HttpError(400, `${key} must be a number >= ${min}`);
      }
      if (Object.is(oldValue, value)) return null; // no change, no event
      values[key] = value;
      const event = telemetry.change({
        changeType: key.startsWith('enable_') ? 'feature_flag' : 'config',
        key,
        oldValue,
        newValue: value,
        author: author ?? 'unknown',
        rolloutId: rolloutId ?? null,
      });
      for (const fn of listeners) fn(key, value, oldValue);
      return event;
    },
  };
}
