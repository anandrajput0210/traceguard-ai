/**
 * Google Gemini client wrapper for TraceGuard AI.
 *
 * Designed with an injectable SDK client so unit tests run completely offline without
 * requiring `@google/genai` or network access, while remaining directly compatible with
 * the official `@google/genai` `GoogleGenAI` client once installed and approved.
 */
import {
  GEMINI_INVESTIGATION_SCHEMA,
  parseAndValidateInvestigationResponse,
} from './response-schema.js';

export const DEFAULT_GEMINI_CONFIG = Object.freeze({
  model: 'gemini-3.5-flash-lite',
  timeoutMs: 15_000,
  maxRetries: 3,
  baseBackoffMs: 1000,
  maxJitterMs: 250,
  temperature: 0.1,
});

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function scrubSecret(text, apiKey) {
  const str = String(text ?? '');
  if (!apiKey || apiKey.length < 4) return str;
  return str.split(apiKey).join('[REDACTED_API_KEY]');
}

function classifyError(error) {
  const status = Number(error?.status ?? error?.httpStatus ?? error?.code);
  const message = String(error?.message ?? error ?? 'Unknown Gemini error');
  const code = String(error?.code ?? '');

  if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || code === 'TIMEOUT') {
    return { errorCode: 'TIMEOUT', retryable: true, message };
  }
  if (status === 429 || /rate.?limit|quota|resource_exhausted|\b429\b/i.test(message)) {
    return { errorCode: 'RATE_LIMITED', retryable: true, message };
  }
  if (status === 401 || status === 403 || /api.?key|unauthorized|permission_denied/i.test(message)) {
    return { errorCode: 'AUTH_ERROR', retryable: false, message };
  }
  if (status === 400 || /invalid_argument/i.test(message)) {
    return { errorCode: 'BAD_REQUEST', retryable: false, message };
  }
  if ((Number.isFinite(status) && status >= 500 && status < 600) || /unavailable|internal|503|502|500/i.test(message)) {
    return { errorCode: 'UPSTREAM_ERROR', retryable: true, message };
  }
  if (
    ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(code) ||
    /network|fetch failed|econnreset|etimedout|socket/i.test(message)
  ) {
    return { errorCode: 'NETWORK_ERROR', retryable: true, message };
  }
  if (code === 'SDK_NOT_INSTALLED') {
    return { errorCode: 'SDK_NOT_INSTALLED', retryable: false, message };
  }
  return { errorCode: 'GEMINI_ERROR', retryable: false, message };
}

function extractResponseText(response) {
  if (typeof response === 'string') return response;
  if (typeof response?.text === 'string') return response.text;
  if (typeof response?.text === 'function') return response.text();
  const partText = response?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof partText === 'string') return partText;
  return '';
}

function extractTokensUsed(response) {
  const meta = response?.usageMetadata;
  if (!meta || typeof meta !== 'object') return null;
  if (typeof meta.totalTokenCount === 'number' && Number.isFinite(meta.totalTokenCount)) {
    return meta.totalTokenCount;
  }
  const prompt = meta.promptTokenCount;
  const cand = meta.candidatesTokenCount;
  if (
    typeof prompt === 'number' &&
    Number.isFinite(prompt) &&
    typeof cand === 'number' &&
    Number.isFinite(cand)
  ) {
    return prompt + cand;
  }
  return null;
}

async function defaultSdkLoader(apiKey) {
  let mod;
  try {
    mod = await import('@google/genai');
  } catch (err) {
    const wrapped = new Error(
      'Official @google/genai SDK is not installed yet. Inject a client or install @google/genai.',
    );
    wrapped.code = 'SDK_NOT_INSTALLED';
    wrapped.cause = err;
    throw wrapped;
  }
  const GoogleGenAI = mod.GoogleGenAI ?? mod.default?.GoogleGenAI;
  if (typeof GoogleGenAI !== 'function') {
    const wrapped = new Error('Loaded @google/genai module does not export GoogleGenAI');
    wrapped.code = 'SDK_NOT_INSTALLED';
    throw wrapped;
  }
  return new GoogleGenAI({ apiKey });
}

function invokeWithTimeout(fn, timeoutMs) {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`Gemini request timed out after ${timeoutMs}ms`);
      err.code = 'TIMEOUT';
      reject(err);
    }, timeoutMs);

    Promise.resolve()
      .then(() => fn(controller.signal))
      .then(
        (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
  });
}

/**
 * Creates a configured Gemini investigation client with bounded retries, timeout, and validation.
 */
export function createGeminiClient(options = {}) {
  const apiKey =
    options.apiKey !== undefined ? String(options.apiKey) : String(process.env.GEMINI_API_KEY ?? '');
  const model =
    options.model ?? (process.env.GEMINI_MODEL || DEFAULT_GEMINI_CONFIG.model);
  const timeoutMs =
    Number(options.timeoutMs ?? process.env.GEMINI_TIMEOUT_MS) || DEFAULT_GEMINI_CONFIG.timeoutMs;
  const maxRetries =
    options.maxRetries !== undefined
      ? Number(options.maxRetries)
      : process.env.GEMINI_MAX_RETRIES !== undefined
      ? Number(process.env.GEMINI_MAX_RETRIES)
      : DEFAULT_GEMINI_CONFIG.maxRetries;
  const baseBackoffMs =
    options.baseBackoffMs !== undefined
      ? Number(options.baseBackoffMs)
      : DEFAULT_GEMINI_CONFIG.baseBackoffMs;
  const maxJitterMs =
    options.maxJitterMs !== undefined
      ? Number(options.maxJitterMs)
      : DEFAULT_GEMINI_CONFIG.maxJitterMs;
  const temperature =
    options.temperature !== undefined
      ? Number(options.temperature)
      : DEFAULT_GEMINI_CONFIG.temperature;

  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new RangeError('timeoutMs must be a positive number');
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new RangeError('maxRetries must be a non-negative integer');
  }

  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => performance.now());
  const injectedClient = options.client ?? null;
  const sdkLoader = options.sdkLoader ?? defaultSdkLoader;

  let cachedClient = injectedClient;

  async function resolveClient() {
    if (cachedClient) return cachedClient;
    cachedClient = await sdkLoader(apiKey);
    return cachedClient;
  }

  function computeBackoffDelay(retryAttempt) {
    const exponential = baseBackoffMs * 2 ** retryAttempt;
    const jitter = Math.round(random() * maxJitterMs);
    return exponential + jitter;
  }

  return {
    config: Object.freeze({
      model,
      timeoutMs,
      maxRetries,
      hasApiKey: apiKey.trim().length > 0,
    }),

    /**
     * Sends a structured investigation prompt to Gemini and validates the JSON response.
     * Never throws for API/network/validation failures; returns `{ ok: false, ... }`.
     */
    async generateInvestigation({
      systemInstruction,
      userPrompt,
      responseSchema = GEMINI_INVESTIGATION_SCHEMA,
    }) {
      const started = now();
      const elapsedMs = () => Math.max(1, Math.round(now() - started));

      if (!apiKey.trim()) {
        return {
          ok: false,
          errorCode: 'MISSING_API_KEY',
          errorMessage: 'GEMINI_API_KEY is not configured',
          retryable: false,
          tokensUsed: null,
          latencyMs: elapsedMs(),
          attempts: 0,
          model,
        };
      }

      let sdkClient;
      try {
        sdkClient = await resolveClient();
      } catch (err) {
        const classified = classifyError(err);
        return {
          ok: false,
          errorCode: classified.errorCode,
          errorMessage: scrubSecret(classified.message, apiKey),
          retryable: false,
          tokensUsed: null,
          latencyMs: elapsedMs(),
          attempts: 0,
          model,
        };
      }

      if (typeof sdkClient?.models?.generateContent !== 'function') {
        return {
          ok: false,
          errorCode: 'INVALID_CLIENT',
          errorMessage: 'Injected Gemini client must implement models.generateContent(params)',
          retryable: false,
          tokensUsed: null,
          latencyMs: elapsedMs(),
          attempts: 0,
          model,
        };
      }

      const maxAttempts = maxRetries + 1;
      let lastFailure = null;
      let attempts = 0;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        attempts = attempt + 1;

        try {
          const response = await invokeWithTimeout(
            (abortSignal) =>
              sdkClient.models.generateContent({
                model,
                contents: userPrompt,
                config: {
                  systemInstruction,
                  temperature,
                  responseMimeType: 'application/json',
                  responseSchema,
                  abortSignal,
                },
              }),
            timeoutMs,
          );

          const rawText = extractResponseText(response);
          const tokensUsed = extractTokensUsed(response);
          const validation = parseAndValidateInvestigationResponse(rawText);

          if (validation.valid) {
            return {
              ok: true,
              data: validation.value,
              tokensUsed,
              latencyMs: elapsedMs(),
              attempts,
              model,
            };
          }

          lastFailure = {
            errorCode: 'INVALID_RESPONSE',
            errorMessage: scrubSecret(
              `Gemini returned invalid investigation JSON: ${validation.errors.join('; ')}`,
              apiKey,
            ),
            retryable: true,
          };
        } catch (err) {
          const classified = classifyError(err);
          lastFailure = {
            errorCode: classified.errorCode,
            errorMessage: scrubSecret(classified.message, apiKey),
            retryable: classified.retryable,
          };
        }

        if (!lastFailure.retryable || attempt >= maxAttempts - 1) {
          break;
        }

        await sleep(computeBackoffDelay(attempt));
      }

      return {
        ok: false,
        errorCode: lastFailure?.errorCode ?? 'GEMINI_ERROR',
        errorMessage: lastFailure?.errorMessage ?? 'Gemini request failed',
        retryable: Boolean(lastFailure?.retryable),
        tokensUsed: null,
        latencyMs: elapsedMs(),
        attempts,
        model,
      };
    },
  };
}
