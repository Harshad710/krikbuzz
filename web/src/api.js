export const DEMO_MATCH_ID = 'demo';

export async function fetchDemoMatch() {
  const res = await fetch('/api/matches');
  if (!res.ok) {
    throw new Error(`Failed to load match (${res.status})`);
  }
  const data = await res.json();
  return data.matches?.find((m) => m.id === DEMO_MATCH_ID) ?? null;
}

export async function fetchBallsSince(matchId, since) {
  const res = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(since)}`
  );
  if (!res.ok) {
    throw new Error(`Failed to load balls (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.balls) ? data.balls : [];
}

async function postJson(url, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function signupUser(payload) {
  return postJson('/api/auth/signup', payload);
}

export function loginUser(payload) {
  return postJson('/api/auth/login', payload);
}

export function simulateBall(matchId, token) {
  return postJson(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {}, token);
}
