const DEFAULT_TIMEOUT_MS = 2500;
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';

function logFailure(provider, reason, detail) {
  const shortDetail = detail ? String(detail).slice(0, 160).replace(/\s+/g, ' ').trim() : '';
  console.warn(
    shortDetail
      ? `[llm:${provider}] failed (${reason}): ${shortDetail}`
      : `[llm:${provider}] failed (${reason})`
  );
}

function classifyError(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return 'timeout';
  }
  return 'error';
}

async function readShortBody(res) {
  try {
    const text = await res.text();
    return text.slice(0, 160).replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

async function callGemini(prompt, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        thinkingConfig: { thinkingLevel: 'MINIMAL' },
      },
    }),
  });

  if (!res.ok) {
    const detail = await readShortBody(res);
    logFailure('gemini', `HTTP ${res.status}`, detail);
    return null;
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .filter((p) => p && !p.thought && typeof p.text === 'string')
        .map((p) => p.text)
        .join('')
        .trim()
    : '';

  if (!text) {
    logFailure('gemini', 'empty', 'No non-thought text parts in first candidate');
    return null;
  }

  return text;
}

async function callGroq(prompt, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2,
      reasoning_effort: 'low',
    }),
  });

  if (!res.ok) {
    const detail = await readShortBody(res);
    logFailure('groq', `HTTP ${res.status}`, detail);
    return null;
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    logFailure('groq', 'empty', 'No content in first choice');
    return null;
  }

  return text;
}

export async function generate(prompt, opts = {}) {
  try {
    const gemini = await callGemini(prompt, opts);
    if (gemini) return gemini;
  } catch (err) {
    logFailure('gemini', classifyError(err), err?.message);
  }

  try {
    const groq = await callGroq(prompt, opts);
    if (groq) return groq;
  } catch (err) {
    logFailure('groq', classifyError(err), err?.message);
  }

  return null;
}
