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

export function submitPrediction(matchId, payload, token) {
  return postJson(`/api/matches/${encodeURIComponent(matchId)}/predictions`, payload, token);
}

export async function fetchLeaderboard(matchId) {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
  if (!res.ok) {
    throw new Error(`Failed to load leaderboard (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.leaderboard) ? data.leaderboard : [];
}

export async function fetchMyPredictions(matchId, token) {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to load predictions (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.predictions) ? data.predictions : [];
}

export async function fetchChats(matchId) {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`);
  if (!res.ok) {
    throw new Error(`Failed to load chat (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.messages) ? data.messages : [];
}

export function postChatMessage(matchId, text, token) {
  return postJson(`/api/matches/${encodeURIComponent(matchId)}/chat`, { text }, token);
}

export function askMatchQuestion(matchId, question, token) {
  return postJson(`/api/matches/${encodeURIComponent(matchId)}/ask`, { question }, token);
}
