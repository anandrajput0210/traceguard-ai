/**
 * Deterministic sensitive-data redactor for TraceGuard AI evidence bundles.
 *
 * Scrubs passwords, API keys, authorization tokens, URL credentials, and email addresses
 * before telemetry is sent to Gemini, without mutating original database records or
 * destroying evidence IDs, timestamps, services, or trace relationships.
 */

const SENSITIVE_SINGLE_SEGMENTS = new Set([
  'password',
  'passwd',
  'pwd',
  'secret',
  'apikey',
  'token',
  'authorization',
  'credential',
  'credentials',
  'privatekey',
  'ssn',
  'cvv',
  'cardnumber',
]);

const SENSITIVE_BIGRAMS = new Set([
  'api:key',
  'access:token',
  'refresh:token',
  'id:token',
  'auth:token',
  'client:secret',
  'private:key',
  'card:number',
]);

const SAFE_LOG_LEVELS = new Set(['ERROR', 'WARN', 'INFO', 'DEBUG']);
const SAFE_CHANGE_TYPES = new Set(['config', 'feature_flag', 'deploy']);
const SAFE_TRACE_ID_PATTERN = /^trace-[a-z0-9_-]+$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function splitKeySegments(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Returns true if a key or dot-separated config key name refers to a sensitive credential/secret.
 * Avoids false positives on non-secret terms such as `author` or `tokensUsed`.
 */
export function isSensitiveKeyName(key) {
  if (typeof key !== 'string' || !key) return false;
  const segments = splitKeySegments(key);
  for (let i = 0; i < segments.length; i += 1) {
    if (SENSITIVE_SINGLE_SEGMENTS.has(segments[i])) return true;
    if (i + 1 < segments.length && SENSITIVE_BIGRAMS.has(`${segments[i]}:${segments[i + 1]}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministically redacts secret patterns inside arbitrary string content.
 */
export function redactString(input) {
  if (typeof input !== 'string') return { value: input, changed: false };

  let out = input;

  // 1. Authorization headers / Bearer or Basic tokens
  out = out.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi,
    (_m, scheme) => `${scheme} [REDACTED_TOKEN]`,
  );

  // 2. JWT tokens (header.payload.signature)
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g,
    '[REDACTED_JWT]',
  );

  // 3. Well-known API key prefixes (Google, OpenAI/Stripe-style, GitHub, Slack, AWS)
  out = out.replace(
    /\b(?:AIza[0-9A-Za-z_-]{20,}|sk-(?:proj-|live-|test-)?[0-9A-Za-z_-]{16,}|gh[pousr]_[0-9A-Za-z]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16})\b/g,
    '[REDACTED_KEY]',
  );

  // 4. URL credentials (e.g. postgresql://user:pass@host)
  out = out.replace(
    /((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?|https?):\/\/)([^:\s/@]+):([^@\s/@]+)@/gi,
    '$1[REDACTED]:[REDACTED]@',
  );

  // 5. Inline key=value / key: value credential assignments
  out = out.replace(
    /\b(password|passwd|pwd|secret|api_?key|access_?token|refresh_token|id_token|auth_?token|token|client_secret|private_key)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\])]+)/gi,
    (_m, k, sep) => `${k}${sep}[REDACTED]`,
  );

  // 6. Email addresses
  out = out.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[REDACTED_EMAIL]',
  );

  return { value: out, changed: out !== input };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scrubRawSecretValueFromText(text, rawValue) {
  if (typeof text !== 'string') return text;
  if (typeof rawValue !== 'string' || rawValue.length < 2) return text;
  const escaped = escapeRegExp(rawValue);
  return text.replace(
    new RegExp(`(^|[\\s=:'"(])${escaped}(?=$|[\\s,;:'")])`, 'g'),
    '$1[REDACTED]',
  );
}

function redactRecursive(value, path, ctx) {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    const { value: cleaned, changed } = redactString(value);
    if (changed) ctx.redactedPaths.push(path);
    return cleaned;
  }

  if (typeof value !== 'object') return value;

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (Array.isArray(value)) {
    return value.map((entry, idx) => redactRecursive(entry, `${path}[${idx}]`, ctx));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const childPath = path ? `${path}.${k}` : k;
    if (isSensitiveKeyName(k) && v !== null && v !== undefined) {
      out[k] = '[REDACTED]';
      ctx.redactedPaths.push(childPath);
      continue;
    }
    out[k] = redactRecursive(v, childPath, ctx);
  }
  return out;
}

function redactChangePayload(payload, ctx) {
  const out = {};
  const sensitiveConfigKey = isSensitiveKeyName(payload.key);

  for (const [k, v] of Object.entries(payload)) {
    const childPath = `payload.${k}`;

    if (k === 'changeType' && typeof v === 'string' && SAFE_CHANGE_TYPES.has(v)) {
      out[k] = v;
      continue;
    }
    if (k === 'key' && typeof v === 'string') {
      const { value: cleaned, changed } = redactString(v);
      if (changed) ctx.redactedPaths.push(childPath);
      out[k] = cleaned;
      continue;
    }
    if ((k === 'oldValue' || k === 'newValue') && sensitiveConfigKey && v !== null && v !== undefined) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        ctx.rawSecrets.push(v);
      }
      out[k] = '[REDACTED]';
      ctx.redactedPaths.push(childPath);
      continue;
    }
    if (isSensitiveKeyName(k) && v !== null && v !== undefined) {
      out[k] = '[REDACTED]';
      ctx.redactedPaths.push(childPath);
      continue;
    }
    out[k] = redactRecursive(v, childPath, ctx);
  }

  return out;
}

function redactSeriesArray(series, ctx) {
  return series.map((point, idx) => {
    const pointPath = `payload.series[${idx}]`;
    if (point === null || point === undefined || typeof point !== 'object' || Array.isArray(point)) {
      return redactRecursive(point, pointPath, ctx);
    }
    const outPoint = {};
    for (const [k, v] of Object.entries(point)) {
      const fieldPath = `${pointPath}.${k}`;
      if (k === 't' && typeof v === 'string' && ISO_DATE_PATTERN.test(v)) {
        outPoint[k] = v;
        continue;
      }
      if (k === 'value' && typeof v === 'number' && Number.isFinite(v)) {
        outPoint[k] = v;
        continue;
      }
      if (isSensitiveKeyName(k) && v !== null && v !== undefined) {
        outPoint[k] = '[REDACTED]';
        ctx.redactedPaths.push(fieldPath);
        continue;
      }
      outPoint[k] = redactRecursive(v, fieldPath, ctx);
    }
    return outPoint;
  });
}

function redactPayload(itemType, payload, ctx) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return redactRecursive(payload, 'payload', ctx);
  }

  if (itemType === 'CHANGE') {
    return redactChangePayload(payload, ctx);
  }

  const out = {};
  for (const [k, v] of Object.entries(payload)) {
    const childPath = `payload.${k}`;

    // Preserve strictly typed, non-sensitive telemetry fields without skipping nested structures.
    if (k === 'level' && typeof v === 'string' && SAFE_LOG_LEVELS.has(v.toUpperCase())) {
      out[k] = v;
      continue;
    }
    if (
      (k === 'value' || k === 'threshold' || k === 'occurrences' || k === 'sourceSeq') &&
      typeof v === 'number' &&
      Number.isFinite(v)
    ) {
      out[k] = v;
      continue;
    }
    if (k === 'lastSeenAt' && typeof v === 'string' && ISO_DATE_PATTERN.test(v)) {
      out[k] = v;
      continue;
    }
    if (k === 'traceIds' && Array.isArray(v)) {
      out[k] = v.map((entry, idx) =>
        typeof entry === 'string' && SAFE_TRACE_ID_PATTERN.test(entry)
          ? entry
          : redactRecursive(entry, `${childPath}[${idx}]`, ctx),
      );
      continue;
    }
    if (k === 'series' && Array.isArray(v)) {
      out[k] = redactSeriesArray(v, ctx);
      continue;
    }
    if (isSensitiveKeyName(k) && v !== null && v !== undefined) {
      out[k] = '[REDACTED]';
      ctx.redactedPaths.push(childPath);
      continue;
    }

    out[k] = redactRecursive(v, childPath, ctx);
  }
  return out;
}

/**
 * Returns a redacted deep-clone of a single EvidenceItem without mutating the input.
 */
export function redactEvidenceItem(item) {
  if (!item || typeof item !== 'object') {
    throw new TypeError('EvidenceItem object is required');
  }

  const ctx = { redactedPaths: [], rawSecrets: [] };
  const cloned = {
    id: item.id,
    incidentId: item.incidentId ?? null,
    type: item.type,
    service: item.service,
    traceId: item.traceId ?? null,
    timestamp: item.timestamp instanceof Date ? new Date(item.timestamp.getTime()) : item.timestamp,
    summary: item.summary,
    payload: redactPayload(item.type, item.payload ?? {}, ctx),
    redacted: Boolean(item.redacted),
  };

  if (typeof cloned.summary === 'string') {
    let summary = cloned.summary;
    for (const secret of ctx.rawSecrets) {
      const scrubbed = scrubRawSecretValueFromText(summary, secret);
      if (scrubbed !== summary) {
        summary = scrubbed;
        ctx.redactedPaths.push('summary');
      }
    }
    const { value: cleanedSummary, changed } = redactString(summary);
    if (changed && !ctx.redactedPaths.includes('summary')) {
      ctx.redactedPaths.push('summary');
    }
    cloned.summary = cleanedSummary;
  }

  const didRedact = ctx.redactedPaths.length > 0;
  cloned.redacted = Boolean(item.redacted || didRedact);

  return {
    item: cloned,
    didRedact,
    redactedPaths: [...new Set(ctx.redactedPaths)],
  };
}

/**
 * Redacts all EvidenceItems in an array deterministically without mutating inputs.
 */
export function redactEvidenceBundle(items = []) {
  if (!Array.isArray(items)) {
    throw new TypeError('items must be an array');
  }

  const redactedItems = [];
  const redactedIds = [];

  for (const entry of items) {
    const { item, didRedact } = redactEvidenceItem(entry);
    redactedItems.push(item);
    if (didRedact && item.id) {
      redactedIds.push(item.id);
    }
  }

  return {
    items: redactedItems,
    redactionCount: redactedIds.length,
    redactedIds,
  };
}
