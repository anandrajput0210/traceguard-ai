import { describe, expect, it, vi } from 'vitest';
import { createGeminiClient } from '../gemini.client.js';

const validJsonText = JSON.stringify({
  status: 'HYPOTHESIS',
  rootCauseService: 'payment-service',
  hypothesis: 'Pool max reduced from 20 to 2 causing connection acquisition timeouts.',
  uncertainty: 'Consistent with telemetry, not proven.',
  citations: [
    {
      evidenceId: 'CHANGE-007',
      role: 'CAUSE',
      claimText: 'payment.db.pool_max changed from 20 to 2 prior to first error.',
    },
  ],
});

const basePrompt = {
  systemInstruction: 'sys',
  userPrompt: 'user',
};

describe('createGeminiClient (injectable SDK, no network calls)', () => {
  it('returns validated investigation, tokensUsed, and latencyMs on success', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: validJsonText,
      usageMetadata: { totalTokenCount: 1540 },
    });

    const client = createGeminiClient({
      apiKey: 'test-key-12345',
      model: 'gemini-3.5-flash-lite',
      client: { models: { generateContent } },
      sleep: vi.fn().mockResolvedValue(undefined),
    });

    const res = await client.generateInvestigation(basePrompt);

    expect(res.ok).toBe(true);
    expect(res.data.rootCauseService).toBe('payment-service');
    expect(res.tokensUsed).toBe(1540);
    expect(res.latencyMs).toBeGreaterThanOrEqual(1);
    expect(res.attempts).toBe(1);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it('fails fast without retrying when GEMINI_API_KEY is missing or auth fails', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const missingKeyClient = createGeminiClient({
      apiKey: '',
      client: { models: { generateContent: vi.fn() } },
      sleep,
    });

    const missingRes = await missingKeyClient.generateInvestigation(basePrompt);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.errorCode).toBe('MISSING_API_KEY');
    expect(missingRes.attempts).toBe(0);
    expect(sleep).not.toHaveBeenCalled();

    const secret = 'AIzaTestSecretKey987654321';
    const authErr = Object.assign(new Error(`Invalid key ${secret}`), { status: 401 });
    const generateContent = vi.fn().mockRejectedValue(authErr);
    const authClient = createGeminiClient({
      apiKey: secret,
      maxRetries: 3,
      client: { models: { generateContent } },
      sleep,
    });

    const authRes = await authClient.generateInvestigation(basePrompt);
    expect(authRes.ok).toBe(false);
    expect(authRes.errorCode).toBe('AUTH_ERROR');
    expect(authRes.attempts).toBe(1);
    expect(authRes.errorMessage).not.toContain(secret);
    expect(authRes.errorMessage).toContain('[REDACTED_API_KEY]');
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries bounded times with exponential backoff on rate limits (429) and recovers', async () => {
    const rateErr = Object.assign(new Error('HTTP 429 resource_exhausted'), { status: 429 });
    const generateContent = vi
      .fn()
      .mockRejectedValueOnce(rateErr)
      .mockRejectedValueOnce(rateErr)
      .mockResolvedValueOnce({
        text: validJsonText,
        usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 220 },
      });
    const sleep = vi.fn().mockResolvedValue(undefined);

    const client = createGeminiClient({
      apiKey: 'test-key-12345',
      maxRetries: 3,
      baseBackoffMs: 1000,
      maxJitterMs: 200,
      random: () => 0.5,
      sleep,
      client: { models: { generateContent } },
    });

    const res = await client.generateInvestigation(basePrompt);

    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(3);
    expect(res.tokensUsed).toBe(1120);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenNthCalledWith(1, 1100);
    expect(sleep).toHaveBeenNthCalledWith(2, 2100);
  });

  it('handles timeouts, network errors, malformed JSON, and retry exhaustion safely', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);

    // 1. Timeout exhaustion
    const hangingClient = createGeminiClient({
      apiKey: 'test-key-12345',
      timeoutMs: 15,
      maxRetries: 1,
      baseBackoffMs: 1,
      maxJitterMs: 0,
      sleep,
      client: {
        models: {
          generateContent: () => new Promise(() => {}),
        },
      },
    });
    const timeoutRes = await hangingClient.generateInvestigation(basePrompt);
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.errorCode).toBe('TIMEOUT');
    expect(timeoutRes.attempts).toBe(2);
    expect(timeoutRes.tokensUsed).toBeNull();

    // 2. Network error exhaustion
    const netErr = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    const netClient = createGeminiClient({
      apiKey: 'test-key-12345',
      maxRetries: 2,
      baseBackoffMs: 1,
      maxJitterMs: 0,
      sleep,
      client: { models: { generateContent: vi.fn().mockRejectedValue(netErr) } },
    });
    const netRes = await netClient.generateInvestigation(basePrompt);
    expect(netRes.ok).toBe(false);
    expect(netRes.errorCode).toBe('NETWORK_ERROR');
    expect(netRes.attempts).toBe(3);

    // 3. Invalid / malformed response exhaustion (HTTP 200 equivalent but invalid payload)
    const badJsonClient = createGeminiClient({
      apiKey: 'test-key-12345',
      maxRetries: 2,
      baseBackoffMs: 1,
      maxJitterMs: 0,
      sleep,
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: '{"status":"HYPOTHESIS","rootCauseService":"unknown-svc"}',
            usageMetadata: { totalTokenCount: 200 },
          }),
        },
      },
    });
    const invalidRes = await badJsonClient.generateInvestigation(basePrompt);
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.errorCode).toBe('INVALID_RESPONSE');
    expect(invalidRes.attempts).toBe(3);
    expect(invalidRes.tokensUsed).toBeNull();
  });

  it('supports injectable sdkLoader for deferred @google/genai binding', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: validJsonText,
      usageMetadata: { totalTokenCount: 800 },
    });
    const sdkLoader = vi.fn().mockResolvedValue({ models: { generateContent } });

    const client = createGeminiClient({
      apiKey: 'test-key-12345',
      sdkLoader,
    });

    const res = await client.generateInvestigation(basePrompt);
    expect(res.ok).toBe(true);
    expect(sdkLoader).toHaveBeenCalledWith('test-key-12345');
  });
});
