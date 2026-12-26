import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../src/providers/llm.js';

describe('llm provider', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.GEMINI_API_KEY = 'secret-gemini-key';
    process.env.GEMINI_MODEL = 'gemini-3-flash-preview';
    process.env.GROQ_API_KEY = 'secret-groq-key';
    process.env.GROQ_MODEL = 'openai/gpt-oss-20b';
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('sends thinkingLevel MINIMAL without temperature/topP/topK and skips thought parts', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { text: 'internal reasoning', thought: true },
                { text: 'ALLOW' },
                { text: '!' },
              ],
            },
          },
        ],
      }),
    });

    const out = await generate('moderate this');
    expect(out).toBe('ALLOW!');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [_url, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    });
    expect(body.generationConfig.temperature).toBeUndefined();
    expect(body.generationConfig.topP).toBeUndefined();
    expect(body.generationConfig.topK).toBeUndefined();
  });

  it('logs provider, HTTP status, and short message without leaking keys, then falls back to Groq', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => 'Invalid argument in request body',
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'BLOCK' } }],
        }),
      });

    const out = await generate('test');
    expect(out).toBe('BLOCK');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logged = warnSpy.mock.calls[0][0];
    expect(logged).toContain('gemini');
    expect(logged).toContain('HTTP 400');
    expect(logged).toContain('Invalid argument');
    expect(logged).not.toContain('secret-gemini-key');
    expect(logged).not.toContain('secret-groq-key');
  });

  it('logs timeout and returns null when both providers fail', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(timeoutErr)
      .mockRejectedValueOnce(new Error('network down'));

    const out = await generate('test');
    expect(out).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[0][0]).toContain('gemini');
    expect(warnSpy.mock.calls[0][0]).toContain('timeout');
    expect(warnSpy.mock.calls[1][0]).toContain('groq');
    expect(warnSpy.mock.calls[1][0]).toContain('network down');
  });
});
